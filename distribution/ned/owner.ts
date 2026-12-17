import { createServer, type Server } from 'node:net';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { chmod, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { Peer } from './rpc';
import { atomicJSON } from '../../src/main/config';
import type { NativeRuntime, Credentials } from '../native-control';
import type { Proposal } from '../../src/shared/contracts';
import { permissionMode } from './permission-policy';
import { sanitizeOrcaEnv, sanitizeOrcaPathEntries, type CliAttachParams, type CliAttachResult, type CliClientContext, type CliHostStatus, type SessionExecutionPolicy } from './cli-policy';

export interface AgentOwnerOptions {
  onCliPeersChange?: (count: number) => void;
  getHostStatus?: () => CliHostStatus;
  requestHostStop?: (force?: boolean) => Promise<{ stopped: boolean; message?: string }>;
  acpHandoffTimeoutMs?: number;
}

interface CliPeerEntry {
  peer?: Peer;
  context: CliClientContext;
  handoff: boolean;
  claimed: boolean;
  handoffTimer?: NodeJS.Timeout;
}

export class AgentOwner {
  private token = randomBytes(32).toString('hex');
  private server?: Server;
  private peers = new Set<Peer>();
  private peerAuthorized = new Map<Peer, Set<string>>();
  private sessions = new Map<string, Peer>();
  private cliPeers = new Map<string, CliPeerEntry>();
  private peerCliClient = new Map<Peer, string>();
  private pendingBinds = new Set<string>();
  readonly descriptor: string;
  private endpoint = '';
  private stopping = false;
  private cancelled = new Set<Promise<void>>();
  private releases = new Map<string, Promise<void>>();
  private unwatchPermissions?: () => void;
  private unwatchMcp?: () => void;
  constructor(
    private root: string,
    private runtime: NativeRuntime,
    private connection: Credentials,
    private selectProject: (directory: string) => Promise<boolean>,
    private options?: AgentOwnerOptions,
  ) {
    this.descriptor = path.join(root, 'runtime', 'ned-agent.json');
  }
  clearAuthorized() {
    for (const set of this.peerAuthorized.values()) set.clear();
  }
  cliPeerCount() {
    return this.cliPeers.size;
  }
  private detachCliClient(clientId: string, interruptSessions: boolean) {
    const entry = this.cliPeers.get(clientId);
    if (!entry) return;
    if (entry.handoffTimer) {
      clearTimeout(entry.handoffTimer);
      entry.handoffTimer = undefined;
    }
    this.cliPeers.delete(clientId);
    if (entry.peer) this.peerCliClient.delete(entry.peer);
    const ownedSessions = [...entry.context.sessions];
    this.runtime.unregisterCliClient(clientId);
    for (const session of ownedSessions) {
      this.runtime.onSessionDisconnected(session);
      if (interruptSessions) {
        const work = this.runtime.interruptSession(session).catch(() => {});
        this.cancelled.add(work);
        void work.finally(() => this.cancelled.delete(work));
      }
    }
    this.options?.onCliPeersChange?.(this.cliPeers.size);
  }
  async start() {
    await mkdir(path.dirname(this.descriptor), { recursive: true, mode: 0o700 });
    this.endpoint = process.platform === 'win32'
      ? '\\\\.\\pipe\\ned-' + this.token
      : path.join(this.root, 'runtime', 'agent-' + this.token.slice(0, 12) + '.sock');
    this.server = createServer(socket => {
      let authenticated = false;
      let acpCliClientId: string | undefined;
      const authorized = new Set<string>();
      const ephemeralDirs = new Set<string>();
      const attached = new Set<string>();
      const peer = new Peer(socket, async (method, params) => {
        if (!authenticated) {
          const offered = Buffer.from(String(params?.token ?? ''));
          const expected = Buffer.from(this.token);
          if (method !== 'hello' || offered.length !== expected.length || !timingSafeEqual(offered, expected)) {
            socket.destroy(); throw new Error('Unauthorized');
          }
          if (typeof params?.cliToken === 'string' && params.cliToken) {
            const matched = this.runtime.getCliClientByToken(params.cliToken);
            const entry = matched ? this.cliPeers.get(matched.clientId) : undefined;
            if (!matched || !entry) {
              socket.destroy(); throw new Error('Invalid CLI ACP token');
            }
            if (entry.handoff) {
              if (entry.claimed) {
                socket.destroy(); throw new Error('CLI ACP token already claimed');
              }
              if (entry.handoffTimer) {
                clearTimeout(entry.handoffTimer);
                entry.handoffTimer = undefined;
              }
              entry.claimed = true;
              entry.peer = peer;
              this.peerCliClient.set(peer, matched.clientId);
            }
            acpCliClientId = matched.clientId;
          }
          authenticated = true; return this.connection;
        }
        if (this.stopping) throw new Error('Ned is stopping');
        if (method === 'permissions/get') return this.runtime.permissionStatus();
        if (method === 'cli/models') return this.runtime.listCliModels();
        if (method === 'cli/status') {
          if (this.options?.getHostStatus) return this.options.getHostStatus();
          const st = this.runtime.status();
          return {
            mode: 'headless',
            version: '0.6.1',
            editorRunning: false,
            cliPeers: this.cliPeers.size,
            cliSessions: this.runtime.cliSessionCount(),
            permissionMode: this.runtime.permissionStatus().mode,
            knowledgeStatus: st.knowledge?.status ?? 'unconfigured',
            memoryEnabled: Boolean(st.memory?.enabled),
          } satisfies CliHostStatus;
        }
        if (method === 'cli/stop') {
          if (!this.options?.requestHostStop) {
            return { stopped: false, message: '현재 호스트는 원격 종료를 지원하지 않습니다.' };
          }
          return this.options.requestHostStop(params?.force === true);
        }
        if (method === 'cli/attach') {
          const req = params as CliAttachParams | undefined;
          if (!req || typeof req.cwd !== 'string' || !path.isAbsolute(req.cwd)) {
            throw new Error('Absolute working directory required');
          }
          if (this.peerCliClient.has(peer)) {
            throw new Error('CLI client already attached on this connection');
          }
          const cwd = await this.runtime.canonicalProject(req.cwd);
          const override = req.permissionOverride !== undefined ? permissionMode(req.permissionOverride) : undefined;
          const clientId = randomUUID();
          const clientToken = randomBytes(32).toString('hex');
          const orcaEnv = sanitizeOrcaEnv(req.orcaEnv);
          const orcaPathEntries = sanitizeOrcaPathEntries(req.orcaPathEntries);
          const orcaContext = req.orcaContext === true || Boolean(orcaEnv);
          const clientKind = req.clientKind === 'run' ? 'run' : req.clientKind === 'acp' ? 'acp' : 'tui';
          const handoff = clientKind === 'acp' && req.handoff === true;
          const policy: SessionExecutionPolicy = {
            origin: clientKind === 'acp' ? 'acp' : 'cli',
            clientId,
            projectName: path.basename(cwd),
            ...(override ? { permissionMode: override } : {}),
            readOnly: req.readOnly === true,
            disableSubagents: req.disableSubagents === true,
            disableMemory: req.disableMemory === true,
            nonInteractive: req.nonInteractive === true,
            ...(orcaContext ? { orcaContext: true } : {}),
            ...(orcaEnv ? { orcaEnv } : {}),
            ...(orcaPathEntries ? { orcaPathEntries } : {}),
          };
          const context: CliClientContext = {
            clientId,
            clientToken,
            cwd,
            pid: typeof req.pid === 'number' && Number.isSafeInteger(req.pid) ? req.pid : 0,
            clientKind,
            policy,
            sessions: new Set<string>(),
          };
          const entry: CliPeerEntry = {
            ...(handoff ? {} : { peer }),
            context,
            handoff,
            claimed: !handoff,
          };
          if (handoff) {
            const timeoutMs = this.options?.acpHandoffTimeoutMs ?? 30_000;
            entry.handoffTimer = setTimeout(() => {
              if (!entry.claimed) this.detachCliClient(clientId, true);
            }, timeoutMs);
            entry.handoffTimer.unref?.();
          } else {
            this.peerCliClient.set(peer, clientId);
          }
          this.cliPeers.set(clientId, entry);
          this.runtime.registerCliClient(context);
          this.options?.onCliPeersChange?.(this.cliPeers.size);
          return {
            clientId,
            clientToken,
            cwd,
            sidecarUrl: this.connection.url,
            sidecarPassword: this.connection.password,
            effectivePermission: override ?? this.runtime.permissionStatus().mode,
          } satisfies CliAttachResult;
        }
        if (method === 'cli/detach') {
          const clientId = this.peerCliClient.get(peer);
          if (clientId) this.detachCliClient(clientId, true);
          return {};
        }
        const owns = (session: unknown): session is string => typeof session === 'string' && attached.has(session) && this.sessions.get(session) === peer;
        if (method === 'permissions/set') {
          if (!owns(params?.session)) throw new Error('Session not attached');
          if (!Number.isSafeInteger(params.revision) || params.revision < 0) throw new Error('Permission revision required');
          await this.runtime.setPermissionMode(params.mode, params.revision); return this.runtime.permissionStatus();
        }
        if (method === 'authorize') {
          if (typeof params?.cwd !== 'string' || !path.isAbsolute(params.cwd)) throw new Error('Absolute project directory required');
          const directory = await this.runtime.canonicalProject(params.cwd);
          if (!authorized.has(directory)) {
            if (acpCliClientId && this.cliPeers.has(acpCliClientId)) {
              if (!ephemeralDirs.has(directory)) {
                this.runtime.acquireEphemeralProject(directory);
                ephemeralDirs.add(directory);
              }
              authorized.add(directory);
            } else {
              if (!await this.selectProject(directory)) throw new Error('프로젝트 접근이 거절되었습니다.');
              await this.runtime.authorizeProject(directory); authorized.add(directory);
            }
          }
          return { cwd: directory };
        }
        if (method === 'bind') {
          if (typeof params?.session !== 'string') throw new Error('Session required');
          while (this.releases.has(params.session)) await this.releases.get(params.session);
          if (!this.peers.has(peer)) throw new Error('클라이언트 연결이 종료되었습니다.');
          const previous = this.sessions.get(params.session);
          if ((previous && previous !== peer) || this.pendingBinds.has(params.session)) {
            throw new Error('다른 클라이언트에서 사용 중인 세션입니다.');
          }
          const alreadyOwned = previous === peer;
          this.sessions.set(params.session, peer);
          this.pendingBinds.add(params.session);
          try {
            const binding = await this.runtime.sessionBindingFor(params.session);
            if (!authorized.has(binding.project)) throw new Error('프로젝트 범위가 확인되지 않았습니다.');
            const acpCliEntry = acpCliClientId ? this.cliPeers.get(acpCliClientId) : undefined;
            if (acpCliEntry) {
              this.runtime.bindCliSession(params.session, acpCliEntry.context, typeof params.mode === 'string' ? params.mode : binding.mode, binding.project);
            }
            await this.runtime.activateEditScope(params.session);
            if (!this.peers.has(peer)) throw new Error('클라이언트 연결이 종료되었습니다.');
            attached.add(params.session);
            this.runtime.onSessionActivated(params.session, binding.project, binding.mode);
            return {};
          } catch (error) {
            if (!alreadyOwned && this.sessions.get(params.session) === peer) {
              this.sessions.delete(params.session);
              attached.delete(params.session);
            }
            throw error;
          } finally {
            this.pendingBinds.delete(params.session);
          }
        }
        if (method === 'session/mode') {
          if (!owns(params?.session) || typeof params?.mode !== 'string') throw new Error('Session not attached');
          await this.runtime.refreshSessionMode(params.session, params.mode);
          return {};
        }
        if (method === 'turn/text') {
          if (!owns(params?.session) || typeof params?.text !== 'string') throw new Error('Session not attached');
          await this.runtime.setTurnText(params.session, params.text);
          return {};
        }
        if (method === 'turn/complete') {
          if (!owns(params?.session)) throw new Error('Session not attached');
          this.runtime.onTurnComplete(params.session);
          return {};
        }
        if (method === 'skills/list' || method === 'skills/read') {
          if (!owns(params?.session)) throw new Error('Session not attached');
          return method === 'skills/list' ? this.runtime.skillCommands(params.session) : this.runtime.slashSkill(params.session, params.id);
        }
        if (method === 'mcp/commands' || method === 'mcp/prepare' || method === 'mcp/finish') {
          if (!owns(params?.session)) throw new Error('Session not attached');
          if (method === 'mcp/commands') return this.runtime.userMcp.commands();
          if (method === 'mcp/prepare') return this.runtime.userMcp.prepare(params.session, params.id);
          if (typeof params.ticket !== 'string') throw new Error('MCP request ticket required');
          this.runtime.userMcp.finish(params.session, params.ticket);
          return {};
        }
        if (method === 'session/release') {
          if (!owns(params?.session)) throw new Error('Session not attached');
          attached.delete(params.session);
          this.sessions.delete(params.session);
          const release = this.runtime.releaseSession(params.session, params.deleted === true);
          this.releases.set(params.session, release);
          try { await release; }
          finally { this.releases.delete(params.session); }
          return {};
        }
        if (method === 'cancel') {
          if (!owns(params?.session)) throw new Error('Session not attached');
          await this.runtime.interruptSession(params.session); return {};
        }
        throw new Error('Unsupported owner request');
      });
      this.peers.add(peer);
      this.peerAuthorized.set(peer, authorized);
      const authenticationTimer = setTimeout(() => { if (!authenticated) peer.close(); }, 10000);
      peer.onClose(() => {
        clearTimeout(authenticationTimer); this.peers.delete(peer); this.peerAuthorized.delete(peer);
        for (const dir of ephemeralDirs) this.runtime.releaseEphemeralProject(dir);
        ephemeralDirs.clear();
        const cliClientId = this.peerCliClient.get(peer);
        if (cliClientId) this.detachCliClient(cliClientId, true);
        for (const [session, owner] of [...this.sessions.entries()]) if (owner === peer) {
          this.sessions.delete(session);
          if (attached.has(session)) {
            this.runtime.onSessionDisconnected(session);
            const work = this.runtime.interruptSession(session).catch(() => {});
            this.cancelled.add(work); void work.finally(() => this.cancelled.delete(work));
          }
        }
      });
    });
    await new Promise<void>((resolve, reject) => { this.server!.once('error', reject); this.server!.listen(this.endpoint, resolve); });
    if (process.platform !== 'win32') await chmod(this.endpoint, 0o600);
    this.unwatchPermissions = this.runtime.onPermissionChange(() => {
      for (const peer of new Set(this.sessions.values())) void peer.call('permissionsChanged', this.runtime.permissionStatus()).catch(() => {});
    });
    this.unwatchMcp = this.runtime.userMcp.onChange(() => {
      for (const peer of new Set(this.sessions.values())) void peer.call('mcpChanged').catch(() => {});
    });
    await atomicJSON(this.descriptor, { schemaVersion: 1, socket: this.endpoint, token: this.token });
    return this.descriptor;
  }
  private bufferMismatchEvents: Array<{ recordedAt: string; attempts?: number; editorLength?: number; diskLength?: number; diskHasBom?: boolean; diskHasStandaloneCr?: boolean }> = [];
  async checkBuffer(session: string, project: string, proposal: Proposal, signal?: AbortSignal) {
    const policy = this.runtime.getSessionPolicy(session);
    if (policy?.origin === 'cli') {
      if (!policy.clientId || !this.cliPeers.has(policy.clientId)) {
        throw new Error('CLI 연결이 종료되어 파일 수정을 보류합니다.');
      }
      return;
    }
    if (policy?.origin === 'acp' && (!policy.clientId || !this.cliPeers.has(policy.clientId))) {
      throw new Error('ACP 클라이언트 연결이 종료되어 파일 수정을 보류합니다.');
    }
    const peer = this.sessions.get(session);
    if (!peer) throw new Error('편집기 연결이 없어 파일 수정을 보류합니다.');
    const response = await peer.call('checkBuffer', {
      session, path: path.join(project, proposal.path), before: proposal.before,
      missing: proposal.baseHash.startsWith('missing:'),
    }, signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000));
    if (response?.matches !== true) {
      this.bufferMismatchEvents.push({
        recordedAt: new Date().toISOString(),
        ...(typeof response?.attempts === 'number' ? { attempts: response.attempts } : {}),
        ...(typeof response?.editorLength === 'number' ? { editorLength: response.editorLength } : {}),
        ...(typeof response?.diskLength === 'number' ? { diskLength: response.diskLength } : {}),
        ...(typeof response?.diskHasBom === 'boolean' ? { diskHasBom: response.diskHasBom } : {}),
        ...(typeof response?.diskHasStandaloneCr === 'boolean' ? { diskHasStandaloneCr: response.diskHasStandaloneCr } : {}),
      });
      this.bufferMismatchEvents = this.bufferMismatchEvents.slice(-10);
      void atomicJSON(path.join(this.root, 'buffer-check-diagnostics.json'), { schemaVersion: 1, events: structuredClone(this.bufferMismatchEvents) }).catch(() => {});
      throw new Error('저장하지 않은 편집기 변경이 있습니다. 열려 있는 탭에서 Ctrl+S로 저장하거나, Zed 기본 Agent 패널에 보류 중인 변경(Keep/Reject)이 남아 있으면 처리한 뒤 다시 요청하세요.');
    }
  }
  async close() {
    this.unwatchPermissions?.();
    this.unwatchMcp?.();
    this.stopping = true; await rm(this.descriptor, { force: true });
    for (const entry of this.cliPeers.values()) {
      if (entry.handoffTimer) {
        clearTimeout(entry.handoffTimer);
        entry.handoffTimer = undefined;
      }
    }
    for (const peer of this.peers) peer.close();
    await new Promise<void>(resolve => { if (!this.server?.listening) resolve(); else this.server.close(() => resolve()); });
    await Promise.allSettled([...this.cancelled, ...this.releases.values()]);
    if (process.platform !== 'win32' && this.endpoint) await rm(this.endpoint, { force: true });
  }
}
