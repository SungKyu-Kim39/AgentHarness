import { z } from "zod";
const endpoint = z.string().trim().url().superRefine((value, ctx) => {
  let url: URL; try { url = new URL(value); } catch { return; }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || /\/(?:embeddings|chat\/completions)\/?$/.test(url.pathname)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: '인증 정보 없이 API 기준 경로(/v1 등)를 지정하세요.' });
  }
});
export const openVikingMemorySchema = z.object({
  enabled: z.boolean().default(true),
  autoRecall: z.boolean().default(true),
  commitEveryTurns: z.number().int().min(1).max(50).default(6),
}).strict();
export const openVikingSchema = z.object({
  enabled: z.boolean().default(true),
  embedding: z.object({ baseUrl: endpoint, apiKey: z.string().trim().min(1).max(8192), id: z.string().trim().min(1).max(256), dimension: z.number().int().min(1).max(65536) }).strict(),
  vlm: z.object({ baseUrl: endpoint, apiKey: z.string().trim().min(1).max(8192), id: z.string().trim().min(1).max(256) }).strict().optional(),
  memory: openVikingMemorySchema.optional(),
}).strict();
const modelSchema = z.object({ baseUrl: endpoint, apiKey: z.string().trim().min(1).max(8192), id: z.string().trim().min(1).max(256) }).strict();
const namedModelSchema = modelSchema.extend({ name: z.string().trim().min(1).max(128), providerID: z.string().optional(), modelKey: z.string().optional() }).strict();
const providerSettings = z.object({
  baseURL: endpoint, apiKey: z.string().trim().min(1).max(8192).optional(), APIKey: z.string().trim().min(1).max(8192).optional(),
}).passthrough().superRefine((data, ctx) => {
  if (!data.apiKey && !data.APIKey) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['apiKey'], message: 'settings.apiKey 또는 APIKey를 입력하세요.' });
  if (data.apiKey && data.APIKey && data.apiKey !== data.APIKey) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['APIKey'], message: 'apiKey와 APIKey의 값이 다릅니다.' });
});
// Older OpenCode JSON uses options and a variant map. Normalize once at import.
const overlayFields = {
  settings: z.record(z.unknown()).optional(), body: z.record(z.unknown()).optional(),
  options: z.record(z.unknown()).optional(),
};
function normalizeOverlay<T extends { settings?: Record<string, unknown>; body?: Record<string, unknown>; options?: Record<string, unknown> }>(value: T): T {
  const { options } = value;
  if (!options) return value;
  const { chat_template_kwargs, extraBody, ...settings } = options;
  return { ...value, options: undefined, settings: { ...settings, ...value.settings },
    body: { ...(extraBody && typeof extraBody === 'object' && !Array.isArray(extraBody) ? extraBody : {}),
      ...(chat_template_kwargs === undefined ? {} : { chat_template_kwargs }), ...value.body } };
}
const variantID = z.string().trim().min(1).max(128);
const variantOverlay = z.object({ ...overlayFields, headers: z.record(z.string()).optional() }).passthrough().transform(({ settings, body, options, headers, ...legacy }) => normalizeOverlay({ settings, body, headers, options: { ...legacy, ...options } }));
const variantsSchema = z.union([
  z.array(z.object({ id: variantID, ...overlayFields, headers: z.record(z.string()).optional() }).strict().transform(normalizeOverlay)).max(32),
  z.record(variantID, variantOverlay).transform(value => Object.entries(value).map(([id, overlay]) => ({ id, ...overlay }))),
]).superRefine((value, ctx) => {
  if (value.length > 32 || new Set(value.map(v => v.id)).size !== value.length)
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'variant ID는 고유해야 하며 32개 이하로 지정하세요.' });
});
const providerModel = z.object({
  name: z.string().min(1).max(128).optional(), modelID: z.string().min(1).max(256).optional(),
  capabilities: z.object({ tools: z.boolean().optional(), input: z.array(z.enum(['text', 'image', 'audio', 'video', 'pdf'])).optional(), output: z.array(z.enum(['text', 'image', 'audio', 'video', 'pdf'])).optional() }).passthrough().optional(),
  cost: z.object({ input: z.number().nonnegative(), output: z.number().nonnegative(), cache: z.object({ read: z.number().nonnegative(), write: z.number().nonnegative() }).optional() }).optional(),
  limit: z.object({ context: z.number().int().positive().optional(), input: z.number().int().positive().optional(), output: z.number().int().positive().optional() }).optional(),
  ...overlayFields, variants: variantsSchema.optional(),
}).passthrough().transform(normalizeOverlay);
const providerSchema = z.object({
  name: z.string().min(1).max(128).optional(), package: z.literal('@opencode/ai/providers/openai-compatible').default('@opencode/ai/providers/openai-compatible'),
  env: z.array(z.string().min(1).max(128)).max(32).optional(), settings: providerSettings,
  models: z.record(z.string().min(1).max(256).refine(value => !value.includes('#')), providerModel).refine(value => Object.keys(value).length > 0 && Object.keys(value).length <= 32),
}).strict();
const selectionSchema = z.union([z.string().min(3), z.object({ providerID: z.string().min(1), model: z.string().min(1), variant: z.string().optional() }).strict()]);
export const pythonConfigSchema = z.object({
  respectSystemPipConfig: z.boolean().default(false),
  indexUrl: endpoint.optional(),
  extraIndexUrls: z.array(endpoint).max(8).optional(),
  wheelDownloadOrigins: z.array(endpoint.refine(value => {
    try { const url = new URL(value); return url.protocol === 'https:' && url.pathname === '/'; }
    catch { return false; }
  }, 'wheel 서버는 HTTPS 출처(호스트와 포트)만 지정하세요.')).max(8).optional(),
  trustedHosts: z.array(z.string().trim().regex(/^[a-zA-Z0-9.-]+(?::\d{1,5})?$/)).max(16).optional(),
  allowPackageInstall: z.boolean().default(false),
}).strict();
export type PythonConfig = z.infer<typeof pythonConfigSchema>;
const modelReferenceSchema = z.string().trim().min(1).max(256);
export const subagentsConfigSchema = z.object({
  roles: z.object({
    research: modelReferenceSchema.optional(),
    worker: modelReferenceSchema.optional(),
    goldfish: modelReferenceSchema.optional(),
    verifier: modelReferenceSchema.optional(),
  }).strict().optional(),
}).strict();
export type SubagentsConfig = z.infer<typeof subagentsConfigSchema>;
const rawConfigSchema = z.object({
  schemaVersion: z.union([z.literal(1), z.literal(2)]).default(2), model: z.union([modelSchema, selectionSchema]).optional(),
  providers: z.record(z.string().min(1).max(128).refine(value => !/[\/#]/.test(value)), providerSchema).optional(),
  models: z.array(namedModelSchema).min(1).max(32).optional(), defaultModel: z.string().max(128).optional(), defaultVariant: variantID.optional(), openViking: openVikingSchema.optional(),
  compaction: z.object({ maxOutputTokens: z.number().int().min(256).max(65536).default(8192), retryOnLength: z.boolean().default(true), disableQwenThinking: z.boolean().default(true), model: modelReferenceSchema.optional() }).strict().optional(),
  subagents: subagentsConfigSchema.optional(),
  python: pythonConfigSchema.optional(),
}).strict();
type RawConfig = z.infer<typeof rawConfigSchema>;
type ConfiguredModel = z.infer<typeof namedModelSchema>;
export type AgentConfig = Omit<RawConfig, 'model' | 'models'> & { model: z.infer<typeof modelSchema>; models?: ConfiguredModel[] };
export interface ResolvedConfiguredModel {
  name: string;
  providerID?: string;
  modelKey?: string;
  baseUrl: string;
  apiKey: string;
  id: string;
  outputLimit?: number;
  contextLimit?: number;
}
function buildProviderModels(providers: NonNullable<RawConfig['providers']>) {
  const raw = Object.entries(providers).flatMap(([providerID, provider]) =>
    Object.entries(provider.models).map(([modelKey, definition]) => {
      const baseName = `${provider.name ?? providerID} · ${definition.name ?? modelKey}`.slice(0, 128);
      return {
        baseName,
        rawModelName: definition.name,
        name: baseName,
        providerID,
        modelKey,
        baseUrl: provider.settings.baseURL,
        apiKey: (provider.settings.apiKey ?? provider.settings.APIKey)!,
        id: definition.modelID ?? modelKey,
        outputLimit: definition.limit?.output,
        contextLimit: definition.limit?.context,
      };
    }),
  );
  return raw.map((m, index) => ({ ...m, name: `${m.baseName.slice(0, 119)} [${index + 1}]` }));
}
function matchProviderModel<T extends { name: string; baseName: string; rawModelName?: string; providerID: string; modelKey: string; id?: string }>(entries: readonly T[], target: string): T | undefined {
  const exact = entries.find(m => m.name === target || `${m.providerID}/${m.modelKey}` === target);
  if (exact) return exact;
  const byBase = entries.filter(m => m.baseName === target);
  if (byBase.length === 1) return byBase[0];
  const byKey = entries.filter(m => m.modelKey === target || m.rawModelName === target || (m.id !== undefined && m.id === target));
  if (byKey.length === 1) return byKey[0];
  return undefined;
}
function matchConfiguredModel(
  providerEntries: ReturnType<typeof buildProviderModels>,
  models: ConfiguredModel[] | undefined,
  singleModel: z.infer<typeof modelSchema> | undefined,
  target: string,
): ResolvedConfiguredModel | undefined {
  if (providerEntries.length) {
    const matched = matchProviderModel(providerEntries, target);
    return matched ? {
      name: matched.name,
      providerID: matched.providerID,
      modelKey: matched.modelKey,
      baseUrl: matched.baseUrl,
      apiKey: matched.apiKey,
      id: matched.id,
      outputLimit: matched.outputLimit,
      contextLimit: matched.contextLimit,
    } : undefined;
  }
  if (models?.length) {
    const byName = models.find(m => m.name === target);
    if (byName) return { ...byName };
    const byId = models.filter(m => m.id === target);
    if (byId.length === 1) return { ...byId[0] };
    return undefined;
  }
  if (singleModel && singleModel.id === target) {
    return { ...singleModel, name: singleModel.id };
  }
  return undefined;
}
export function resolveConfiguredModel(config: AgentConfig, selector?: string): ResolvedConfiguredModel | undefined {
  if (!selector) return undefined;
  const providerEntries = config.providers ? buildProviderModels(config.providers) : [];
  return matchConfiguredModel(providerEntries, config.models, config.model, selector);
}
export const configSchema = rawConfigSchema.superRefine((data, ctx) => {
  if (!data.model && !data.models?.length && !Object.keys(data.providers ?? {}).length) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['providers'], message: 'LLM 모델을 한 개 이상 등록하세요.' });
  if (data.models && new Set(data.models.map(m => m.name)).size !== data.models.length) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['models'], message: 'LLM 표시 이름은 고유해야 합니다.' });
  const providerEntries = data.providers ? buildProviderModels(data.providers) : [];
  const legacySingleModel = data.model && typeof data.model === 'object' && 'baseUrl' in data.model ? data.model : undefined;
  if (data.defaultModel) {
    const matched = providerEntries.length
      ? !!matchProviderModel(providerEntries, data.defaultModel)
      : !!data.models?.some(m => m.name === data.defaultModel);
    if (!matched) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['defaultModel'], message: '등록된 모델 이름을 선택하세요.' });
  }
  if (data.compaction?.model && !matchConfiguredModel(providerEntries, data.models, legacySingleModel, data.compaction.model)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['compaction', 'model'], message: 'compaction.model에는 등록된 모델(예: providerID/modelKey 또는 모델 표시 이름)을 지정하세요.' });
  }
  if (data.subagents?.roles) {
    for (const role of ['research', 'worker', 'goldfish', 'verifier'] as const) {
      const target = data.subagents.roles[role];
      if (target && !matchConfiguredModel(providerEntries, data.models, legacySingleModel, target)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['subagents', 'roles', role], message: `subagents.roles.${role}에는 등록된 모델(예: providerID/modelKey 또는 모델 표시 이름)을 지정하세요.` });
      }
    }
  }
  let selectedDefinition: z.infer<typeof providerModel> | undefined;
  if (data.model && (typeof data.model === 'string' || 'providerID' in data.model)) {
    const selection = typeof data.model === 'string' ? { providerID: data.model.split('/')[0], model: data.model.slice(data.model.indexOf('/') + 1) } : data.model;
    const definition = data.providers?.[selection.providerID]?.models[selection.model];
    selectedDefinition = definition;
    if ('variant' in selection && selection.variant && definition?.variants && !definition.variants.some(v => v.id === selection.variant)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['model', 'variant'], message: '등록된 variant ID를 지정하세요.' });
    if (!definition) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['model'], message: '등록된 providers와 models의 별칭을 지정하세요.' });
  } else if (providerEntries.length) {
    const picked = (data.defaultModel ? matchProviderModel(providerEntries, data.defaultModel) : undefined) ?? providerEntries[0];
    selectedDefinition = picked ? data.providers?.[picked.providerID]?.models[picked.modelKey] : undefined;
  }
  if (data.defaultVariant && selectedDefinition?.variants && !selectedDefinition.variants.some(v => v.id === data.defaultVariant)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['defaultVariant'], message: '등록된 variant ID를 지정하세요.' });
  }
}).transform((data): AgentConfig => {
  const providerEntries = data.providers ? buildProviderModels(data.providers) : [];
  const models: ConfiguredModel[] | undefined = providerEntries.length
    ? providerEntries.map(({ name, providerID, modelKey, baseUrl, apiKey, id }) => ({ name, providerID, modelKey, baseUrl, apiKey, id }))
    : data.models;
  const selection = typeof data.model === 'string' ? { providerID: data.model.split('/')[0], model: data.model.slice(data.model.indexOf('/') + 1) } : data.model && 'providerID' in data.model ? data.model : undefined;
  const matchedProviderEntry = !selection && data.defaultModel && providerEntries.length ? matchProviderModel(providerEntries, data.defaultModel) : undefined;
  const model = selection
    ? models?.find(m => m.providerID === selection.providerID && m.modelKey === selection.model)
    : matchedProviderEntry
      ? models?.find(m => m.name === matchedProviderEntry.name)
      : models?.find(m => m.name === data.defaultModel) ?? models?.[0] ?? (data.model as z.infer<typeof modelSchema>);
  const resolved = model ?? models?.[0] ?? (data.model as z.infer<typeof modelSchema>);
  return { ...data, ...(selection && 'variant' in selection && selection.variant ? { defaultVariant: selection.variant } : {}), ...(models ? { models, defaultModel: models.find(m => m === resolved)?.name ?? data.defaultModel } : {}), model: { baseUrl: resolved.baseUrl, apiKey: resolved.apiKey, id: resolved.id } };
});
export type Phase =
  | "idle"
  | "running"
  | "stopping"
  | "stopped"
  | "unconfirmed"
  | "replaying";
export type ToolStatus =
  | "waiting"
  | "approval"
  | "running"
  | "success"
  | "failed";
export interface Message {
  id: string;
  role: "user" | "assistant";
  text: string;
  at: string;
  replay?: boolean;
}
export interface ToolEvent {
  id: string;
  tool: string;
  target: string;
  status: ToolStatus;
  result?: string;
  at: string;
}
export interface Proposal {
  id: string;
  callId: string;
  path: string;
  operation?: "write" | "delete";
  before: string;
  after: string;
  baseHash: string;
  status: "pending" | "applied" | "rejected" | "conflict";
  result?: string;
}
export interface Project {
  id: string;
  name: string;
  path: string;
}
export interface Session {
  id: string;
  title: string;
  projectId: string;
  at: string;
  messages: Message[];
  tools: ToolEvent[];
  proposals: Proposal[];
}
export interface AppState {
  phase: Phase;
  projects: Project[];
  sessions: Session[];
  activeSessionId?: string;
  files: string[];
  model?: { name?: string; baseUrl: string; id: string };
  models?: Array<{ name: string; baseUrl: string; id: string }>;
  configError?: string;
  engine: "offline" | "starting" | "ready" | "error";
  notice?: string;
  sessionApproval: boolean;
  capabilities: { commands: false; serena: boolean; snapshots: true };
  knowledge?: { status: 'unconfigured' | 'disabled' | 'starting' | 'ready' | 'stopping' | 'error'; message?: string; embedding?: { baseUrl: string; id: string; dimension: number }; indexedFiles: number };
  skills?: Array<{ id: string; name: string; description: string }>;
}
export const requestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("state") }).strict(),
  z
    .object({ action: z.literal("importConfig"), replace: z.boolean() })
    .strict(),
  z.object({ action: z.literal("openProject") }).strict(),
  z
    .object({ action: z.literal("newSession"), projectId: z.string().max(128) })
    .strict(),
  z
    .object({
      action: z.literal("selectSession"),
      sessionId: z.string().max(128),
    })
    .strict(),
  z
    .object({
      action: z.literal("send"),
      text: z.string().trim().min(1).max(32000),
    })
    .strict(),
  z.object({ action: z.literal("stop") }).strict(),
  z.object({ action: z.literal("replay") }).strict(),
  z
    .object({
      action: z.literal("approve"),
      proposalId: z.string().max(128),
      decision: z.enum(["once", "session", "reject"]),
    })
    .strict(),
  z.object({ action: z.literal("resetApproval") }).strict(),
  z.object({ action: z.literal("selectModel"), name: z.string().min(1).max(128) }).strict(),
  z.object({ action: z.literal('indexKnowledge'), path: z.string().min(1).max(4096) }).strict(),
  z
    .object({ action: z.literal("readFile"), path: z.string().max(4096) })
    .strict(),
]);
export type Request = z.infer<typeof requestSchema>;
export interface Reply {
  ok: boolean;
  error?: string;
  content?: string;
}
export interface VibeAPI {
  invoke(request: Request): Promise<Reply & { state?: AppState }>;
  subscribe(listener: (state: AppState) => void): () => void;
}
declare global {
  interface Window {
    vibe?: VibeAPI;
  }
}
