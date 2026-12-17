// Official pinned OpenCode ACP adapter, attached to the existing Ned-owned engine.
import { ACP } from '@ned/acp';
import { OpenCode } from '@opencode/client/effect';
import { Effect, Logger, Schedule, Stream } from 'effect';
import { FetchHttpClient, HttpClient, HttpClientRequest } from 'effect/http';
import { ndJsonStream, methods } from '@agentclientprotocol/sdk';
import { Readable, Writable } from 'node:stream';
import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { connect } from 'node:net';
import { Peer } from './rpc';
import { MessageDelivery } from './message-delivery';
import { isChildSessionUpdate } from './acp-filter';
import { localStreamFetch } from '../../src/main/local-stream-fetch';
import { permissionMode, permissionOption, permissionConfigId, type PermissionMode } from './permission-policy';
import { runAcpBufferCheck } from './buffer-check';
import { extractModeFromConfigOptions, formatModeConfigOptions } from '../../src/main/skill-routing';
import { mcpPromptWithTicket, userMcpCommandPattern } from '../../src/shared/user-mcp';
import { ORCA_SHARED_SKILL_IDS } from './cli-policy';

const ORCA_DIRECT_SKILL_PATTERN = new RegExp('^\\s*\\/(' + ORCA_SHARED_SKILL_IDS.join('|') + ')(?:\\s|$)');

async function readOrcaStandingInstructions(env: NodeJS.ProcessEnv): Promise<string | undefined> {
  const dir = env.OPENCODE_CONFIG_DIR?.trim();
  if (!dir || !path.isAbsolute(dir)) return undefined;
  const normalized = dir.replace(/[\\/]+/g, '/').toLowerCase();
  if (normalized.includes('/ned/runtime/cli-tui/')) return undefined;
  const candidate = path.join(dir, 'AGENTS.md');
  try {
    const info = await lstat(candidate);
    if (!info.isFile() || info.isSymbolicLink() || info.size <= 0 || info.size > 65536) return undefined;
    const text = (await readFile(candidate, 'utf8')).trim();
    return text ? text.slice(0, 65536) : undefined;
  } catch {
    return undefined;
  }
}

async function main() {
  const descriptor = JSON.parse(await readFile(process.argv[2], 'utf8'));
  if (descriptor.schemaVersion !== 1 || typeof descriptor.socket !== 'string' || typeof descriptor.token !== 'string') throw new Error('Invalid Ned descriptor');
  const socket = connect(descriptor.socket);
  let acp: any;
  let canRead = false;
  const sessions = new Set<string>();
  const delivered = new MessageDelivery();
  const replaying = new Set<string>();
  const sessionOptions = new Map<string, any[]>();
  const MAX_TRACKED_SESSIONS = 64;
  const trackSession = (sessionId: string) => {
    sessions.delete(sessionId);
    sessions.add(sessionId);
    while (sessions.size > MAX_TRACKED_SESSIONS) {
      const oldest = sessions.values().next().value;
      if (oldest === undefined) break;
      sessions.delete(oldest);
      sessionOptions.delete(oldest);
      replaying.delete(oldest);
    }
  };
  let mode: PermissionMode = 'ask';
  let revision = 0;
  const state = (value: any) => {
    const next = permissionMode(value?.mode);
    if (!Number.isSafeInteger(value.revision) || value.revision < 0) throw new Error('Invalid permission revision');
    if (value.revision < revision) return;
    mode = next;
    revision = value.revision;
  };
  let editorWriter: WritableStreamDefaultWriter<any> | undefined;
  const options = (session: string, original?: any[]) => {
    if (original) sessionOptions.set(session, formatModeConfigOptions(original.filter(option => option.id !== permissionConfigId && !option.id.startsWith(permissionConfigId + '.'))));
    return [...(sessionOptions.get(session) ?? []), permissionOption(mode, revision)];
  };
  const cliToken = process.env.NED_ACP_CLI_TOKEN;
  const peer = new Peer(socket, async (method, params) => {
    if (method === 'permissionsChanged') {
      state(params);
      for (const sessionId of sessions) if (editorWriter) await editorWriter.write({ jsonrpc: '2.0', method: 'session/update', params: {
        sessionId, update: { sessionUpdate: 'config_option_update', configOptions: options(sessionId) },
      } });
      return {};
    }
    if (method === 'mcpChanged') {
      if (editorWriter) await Promise.all([...sessions].map(publishCommands));
      return {};
    }
    if (method !== 'checkBuffer') throw new Error('Editor buffer check unavailable');
    return runAcpBufferCheck(
      {
        hasSession: sessions.has(params?.session),
        hasAcp: Boolean(acp),
        canRead,
        externalAcp: Boolean(cliToken),
      },
      () => acp.client.request(methods.client.fs.readTextFile, { sessionId: params.session, path: params.path },
        { cancellationSignal: AbortSignal.timeout(12000) }),
      { before: params.before, missing: params.missing },
    );
  });
  let exitFailsafe: NodeJS.Timeout | undefined;
  const armExitFailsafe = (code: number, delayMs: number) => {
    if (exitFailsafe) return;
    exitFailsafe = setTimeout(() => {
      peer.close();
      process.exit(typeof process.exitCode === 'number' ? process.exitCode : code);
    }, delayMs);
    exitFailsafe.unref?.();
  };
  peer.onClose(() => { process.exitCode = 1; process.stdin.destroy(); armExitFailsafe(1, 2000); });
  process.stdin.once('end', () => armExitFailsafe(0, 3000));
  process.stdin.once('close', () => armExitFailsafe(0, 3000));
  process.stdin.once('error', () => armExitFailsafe(1, 2000));
  process.once('SIGTERM', () => { process.stdin.destroy(); armExitFailsafe(0, 2000); });
  process.once('SIGHUP', () => { process.stdin.destroy(); armExitFailsafe(0, 2000); });
  const orcaStandingInstructions = cliToken ? await readOrcaStandingInstructions(process.env) : undefined;
  const deliveredStandingInstructions = new Set<string>();
  const endpoint = await peer.call('hello', { token: descriptor.token, ...(cliToken ? { cliToken } : {}) });
  state(await peer.call('permissions/get'));
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(endpoint.url) || typeof endpoint.password !== 'string') throw new Error('Invalid managed engine endpoint');
  const stream = ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin));
  const writer = stream.writable.getWriter();
  editorWriter = writer;
  const commandUpdates = new Map<string, symbol>();
  const publishCommands = async (sessionId: string) => {
    const update = Symbol(); commandUpdates.set(sessionId, update);
    const [skills, mcp] = await Promise.all([
      peer.call('skills/list', { session: sessionId }).catch(() => []),
      peer.call('mcp/commands', { session: sessionId }).catch(() => []),
    ]);
    if (commandUpdates.get(sessionId) !== update) return;
    commandUpdates.delete(sessionId);
    if (!sessions.has(sessionId)) return;
    const availableCommands = [
      { name: 'compact', description: '대화 요약' },
      ...skills.map((command: { name: string; description: string }) => ({ ...command, _meta: { command_category: 'skill' } })),
      ...mcp.map((command: { name: string; description: string }) => ({ ...command, _meta: { command_category: 'mcp' } })),
    ];
    await writer.write({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update: {
      sessionUpdate: 'available_commands_update', availableCommands,
    } } });
  };
  const pending = new Map<string | number, { method: string; cwd?: string; session?: string; mode?: string; mcpTicket?: string }>();
  const output = new WritableStream<any>({
    async write(message) {
      let attachedSession: string | undefined;
      let completedPromptSession: string | undefined;
      if (!message.method && pending.has(message.id)) {
        const request = pending.get(message.id)!; pending.delete(message.id);
        if (request.mcpTicket && request.session) await peer.call('mcp/finish', { session: request.session, ticket: request.mcpTicket }).catch(() => {});
        if(['session/load','session/resume'].includes(request.method)&&request.session)replaying.delete(request.session);
        if (message.result && ['session/new', 'session/load', 'session/resume', 'session/fork'].includes(request.method)) {
          const session = message.result.sessionId ?? request.session;
          const sessionMode = extractModeFromConfigOptions(message.result.configOptions)
            ?? (typeof message.result.modes?.currentModeId === 'string' ? message.result.modes.currentModeId : undefined);
          try { await peer.call('bind', { session, ...(sessionMode ? { mode: sessionMode } : {}) }); trackSession(session); attachedSession = session; }
          catch { message = { jsonrpc: '2.0', id: message.id, error: { code: cliToken ? -32603 : -32000, message: 'Ned session scope could not be verified' } }; }
        }
        if (!message.error && request.session && ['session/close', 'session/delete'].includes(request.method)) {
          const session = request.session;
          try { await peer.call('session/release', { session, deleted: request.method === 'session/delete' }); }
          catch { message = { jsonrpc: '2.0', id: message.id, error: { code: cliToken ? -32603 : -32000, message: '대화는 종료됐으나 Ned 작업 정리를 확인하지 못했습니다.' } }; }
          sessions.delete(session);
          sessionOptions.delete(session);
          replaying.delete(session);
          delivered.reset(session);
          deliveredStandingInstructions.delete(session);
        }
        if (request.method === 'session/prompt' && !message.error && request.session && sessions.has(request.session)) {
          completedPromptSession = request.session;
        }
        if (request.method === 'initialize' && message.result) {
          message.result.agentInfo = { name: 'Ned', version: NED_VERSION, title: 'Ned' };
          message.result.authMethods = [];
        }
        const session = message.result?.sessionId ?? request.session;
        if (!message.error && session && sessions.has(session)) {
          if ((request.method === 'session/set_mode' || request.method === 'session/set_config_option') && request.mode) {
            try { await peer.call('session/mode', { session, mode: request.mode }); }
            catch { message = { jsonrpc: '2.0', id: message.id, error: { code: cliToken ? -32603 : -32000, message: 'Ned 대화 모드를 확인하지 못했습니다. 모드를 다시 선택하세요.' } }; }
          }
        }
        if (message.result?.configOptions && session && sessions.has(session)) {
          state(await peer.call('permissions/get'));
          message.result.configOptions = options(session, message.result.configOptions);
        }
      }
      if (isChildSessionUpdate(message)) return;
      const update=message.method==='session/update'?message.params?.update:undefined;
      if (update?.sessionUpdate === 'available_commands_update') {
        if (sessions.has(message.params.sessionId)) await publishCommands(message.params.sessionId);
        return;
      }
      if(update?.sessionUpdate==='agent_message_chunk'&&typeof update.messageId==='string'&&update.content?.type==='text'){
        if(replaying.has(message.params.sessionId))delivered.ignore(message.params.sessionId,update.messageId);
        const text=delivered.chunk(message.params.sessionId,update.messageId,update.content.text,'acp');
        if(!text)return;
        message={...message,params:{...message.params,update:{...update,content:{...update.content,text}}}};
      }
      if (update?.sessionUpdate === 'current_mode_update' && typeof update.currentModeId === 'string' && sessions.has(message.params.sessionId)) {
        await peer.call('session/mode', { session: message.params.sessionId, mode: update.currentModeId }).catch(() => {});
      }
      if (message.method === 'session/update' && message.params?.update?.sessionUpdate === 'config_option_update') {
        const nextMode = extractModeFromConfigOptions(message.params.update.configOptions);
        if (nextMode && sessions.has(message.params.sessionId)) {
          await peer.call('session/mode', { session: message.params.sessionId, mode: nextMode }).catch(() => {});
        }
        message.params.update.configOptions = options(message.params.sessionId, message.params.update.configOptions);
      }
      await writer.write(message);
      if (attachedSession) await publishCommands(attachedSession);
      if (completedPromptSession) void peer.call('turn/complete', { session: completedPromptSession }).catch(() => {});
    },
    close: () => writer.close(), abort: reason => writer.abort(reason),
  });
  const input = stream.readable.pipeThrough(new TransformStream<any, any>({
    async transform(message, controller) {
      let mcpTicket: string | undefined;
      try {
        if (message.method === 'initialize') canRead = message.params?.clientCapabilities?.fs?.readTextFile === true;
        if (message.method?.startsWith('session/')) {
          if (message.params?.mcpServers?.length || message.params?.additionalDirectories?.length) {
            if (cliToken) {
              // External ACP hosts (e.g. Orca Native Chat) may attach host MCP servers or extra dirs;
              // strip them so Ned still enforces Ned-managed tools and single-project isolation without aborting session/new.
              message.params.mcpServers = [];
              delete message.params.additionalDirectories;
            } else {
              throw new Error('Only Ned-managed tools and one selected project are allowed');
            }
          }
          if (['session/new', 'session/load', 'session/resume', 'session/fork'].includes(message.method)) {
            const checked = await peer.call('authorize', { cwd: message.params.cwd });
            message.params.cwd = checked.cwd; message.params.mcpServers = [];
            delete message.params.additionalDirectories;
          } else if (message.params?.sessionId && !sessions.has(message.params.sessionId)) throw new Error('Session not attached');
          if (message.method === 'session/set_config_option' && typeof message.params.configId === 'string' && (message.params.configId === permissionConfigId || message.params.configId.startsWith(permissionConfigId + '.'))) {
            if (!sessions.has(message.params.sessionId) || message.id === undefined) throw new Error('Session not attached');
            state(await peer.call('permissions/get'));
            if (message.params.configId !== permissionOption(mode, revision).id) throw new Error('권한 설정이 변경되었습니다. 최신 메뉴에서 다시 선택하세요.');
            state(await peer.call('permissions/set', { session: message.params.sessionId, revision, mode: permissionMode(message.params.value) }));
            await writer.write({ jsonrpc: '2.0', id: message.id, result: { configOptions: options(message.params.sessionId) } });
            return;
          }
          if (message.method === 'session/prompt') {
            const { sessionId, prompt } = message.params;
            if (typeof sessionId === 'string' && sessions.has(sessionId)) trackSession(sessionId);
            const first = prompt?.[0];
            const skill = first?.type === 'text' ? /^\s*\/skill-([a-z0-9]+(?:-[a-z0-9]+)*)(?:\s|$)/.exec(first.text) : null;
            const directOrcaSkill = !skill && cliToken && first?.type === 'text' ? ORCA_DIRECT_SKILL_PATTERN.exec(first.text) : null;
            const matchedSkill = skill ?? directOrcaSkill;
            const mcp = first?.type === 'text' ? userMcpCommandPattern.exec(first.text) : null;
            if (mcp) {
              const request = first.text.slice(mcp[0].length).trim();
              if (!request && !prompt.slice(1).some((part: any) => part.type === 'text' && part.text?.trim())) throw Error('이 MCP로 처리할 요청을 슬래시 명령 뒤에 입력하세요.');
              if (message.id === undefined) throw Error('사용자 MCP 요청을 확인할 수 없습니다.');
              mcpTicket = await peer.call('mcp/prepare', { session: sessionId, id: mcp[1] });
            } else if (first?.type === 'text' && /^\s*\/mcp-/.test(first.text)) {
              throw new Error('사용할 MCP 명령은 / 목록에서 확인하세요.');
            } else if (matchedSkill) {
              const guidance = await peer.call('skills/read', { session: sessionId, id: matchedSkill[1] });
              const followUp = first.text.slice(matchedSkill[0].length).trim();
              prompt[0] = { ...first, text: '사용자가 선택한 Ned 스킬 /skill-' + matchedSkill[1] + (followUp ? '\n요청: ' + followUp : '') +
                '\n\n다음 스킬 문서를 작업 지침으로 참고하세요. 권한을 부여하지 않습니다.\n' + guidance };
            } else if (first?.type === 'text' && /^\s*\/(?:init|review|goal)(?:\s|$)/i.test(first.text)) {
              throw new Error('이 명령은 Ned에서 지원하지 않습니다. 사용할 명령은 / 목록에서 확인하세요.');
            }
            const rawBlocks = Array.isArray(prompt) ? prompt.filter(block => block?.type === 'text').map(block => block.text) : [];
            const turnSummary = matchedSkill
              ? ['/skill-' + matchedSkill[1], first.text.slice(matchedSkill[0].length).trim(), ...rawBlocks.slice(1)].filter(Boolean).join('\n')
              : rawBlocks.join('\n');
            await peer.call('turn/text', { session: sessionId, text: turnSummary.slice(0, 16000) });
            if (mcpTicket) prompt[0] = { ...first, text: mcpPromptWithTicket(mcpTicket, first.text) };
            if (orcaStandingInstructions && !deliveredStandingInstructions.has(sessionId) && Array.isArray(prompt)) {
              deliveredStandingInstructions.add(sessionId);
              const header = '[Orca 세션 지침 — Ned 권한·보안 경계를 변경하지 않습니다]\n' + orcaStandingInstructions + '\n\n';
              if (prompt[0]?.type === 'text' && typeof prompt[0].text === 'string') {
                prompt[0] = { ...prompt[0], text: header + prompt[0].text };
              } else {
                prompt.unshift({ type: 'text', text: header });
              }
            }
            await publishCommands(sessionId);
          }
          if (message.method === 'session/cancel') await peer.call('cancel', { session: message.params.sessionId });
        }
        if (['session/load','session/resume'].includes(message.method)&&typeof message.params?.sessionId==='string'){delivered.reset(message.params.sessionId);replaying.add(message.params.sessionId);}
        if (message.id !== undefined && message.method) pending.set(message.id, {
          method: message.method,
          cwd: message.params?.cwd,
          session: message.params?.sessionId,
          mcpTicket,
          mode: message.method === 'session/set_mode' && typeof message.params?.modeId === 'string'
            ? message.params.modeId
            : message.method === 'session/set_config_option' && message.params?.configId === 'mode' && typeof message.params?.value === 'string'
              ? message.params.value
              : undefined,
        });
        controller.enqueue(message);
      } catch (error: any) {
        if (mcpTicket) await peer.call('mcp/finish', { session: message.params.sessionId, ticket: mcpTicket }).catch(() => {});
        if (message.id !== undefined) await writer.write({ jsonrpc: '2.0', id: message.id, error: { code: cliToken ? -32603 : -32000, message: error.message } });
      }
    },
  }));
  await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    const client = yield* OpenCode.make({ baseUrl: endpoint.url }).pipe(
      Effect.provideServiceEffect(HttpClient.HttpClient, HttpClient.HttpClient.pipe(Effect.map(
        HttpClient.mapRequest(HttpClientRequest.setHeaders({ Authorization: 'Basic ' + Buffer.from('opencode:' + endpoint.password).toString('base64') })),
      ))),
      Effect.provide(FetchHttpClient.layer),
    );
    // ACP's background turn follows child events but stops forwarding parent text
    // after the initial turn ends. Follow the shared authenticated feed as well;
    // message offsets merge both paths without re-prompting or new model calls.
    yield* client.event.subscribe({types:['session.text.delta']}).pipe(
      Stream.runForEach(event=>Effect.promise(async()=>{
        if(event.type!=='session.text.delta'||!sessions.has(event.data.sessionID)||replaying.has(event.data.sessionID))return;
        const text=delivered.chunk(event.data.sessionID,event.data.assistantMessageID,event.data.delta,'event');
        if(text)await writer.write({jsonrpc:'2.0',method:'session/update',params:{sessionId:event.data.sessionID,update:{sessionUpdate:'agent_message_chunk',messageId:event.data.assistantMessageID,content:{type:'text',text}}}});
      })),
      Effect.retry(Schedule.spaced('1 seconds')),
      Effect.catchCause(() => Effect.void),
      Effect.forkScoped,
    );
    acp = yield* ACP.connect(client, { readable: input, writable: output });
    yield* Effect.promise(() => acp.closed);
  })).pipe(Effect.provide(Logger.layer([])), Effect.provideService(FetchHttpClient.Fetch, localStreamFetch(endpoint.url))));
  peer.close();
  if (exitFailsafe) clearTimeout(exitFailsafe);
  await new Promise<void>(resolve => {
    if (process.stdout.writableEnded || process.stdout.destroyed) { resolve(); return; }
    process.stdout.write('', () => resolve());
  });
  process.exit(typeof process.exitCode === 'number' ? process.exitCode : 0);
}
declare const NED_VERSION: string;
main().catch(() => {
  process.stderr.write('Ned agent connection failed. Restart Ned or check the local service status.\n');
  process.exitCode = 1;
  process.stdin.destroy();
  process.exit(1);
});
