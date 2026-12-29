import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import {
  BUILTIN_MODEL_CAPABILITIES,
  EXT_CAPABILITY_RE,
  isModelFreeTier,
  normalizeCanonicalModelId,
  parseModelDisplayMeta,
  type DiscoveredModelEffortOption,
  type ModelCapabilityId,
  type ProviderCapabilityId,
  type ReadOnlySandboxLevel,
} from "@gamestudio/protocol";
import {
  AcpClient,
  resolveAcpInitializeTimeoutMs,
  resolveAcpSessionTimeoutMs,
  type AcpAvailableModelMeta,
  type AcpNewSessionResult,
} from "./acp-client.js";
import { getEnvValueCaseInsensitive } from "./process-spawn.js";
import {
  COORDINATOR_SANDBOX_POLICY,
  type DiscoveredProviderInfo,
  type DiscoveredProviderModel,
} from "./runtime-driver.js";

/** Declarative quota-pool & model-normalization profile for each ACP provider plugin */
export interface ProviderFailoverProfile {
  supportsInSessionModelSwitch: boolean;
  extractPoolId: (
    modelId: string | null | undefined,
    errorText?: string | null,
  ) => string;
  extractCanonicalModelId: (modelId: string) => string;
  mapUsageWindowToPoolId?: (
    windowId: string,
    modelId?: string | null,
  ) => string | null;
}

export interface AcpProviderDescriptor {
  id: string;
  displayName: string;
  command: string;
  args: string[];
  candidatePaths?: string[];
  extraEnv?: Record<string, string | undefined>;
  probeTimeoutMs?: number;
  initializeTimeoutMs?: number;
  coordinatorModeId?: string;
  preferredMcpTransport?: "auto" | "http" | "stdio";
  readOnlySandboxLevel?: ReadOnlySandboxLevel;
  readOnlyModeId?: string;
  supportsWorkspaceEdit?: boolean;
  supportsNativeImageGen?: boolean;
  supportsNativeVideoGen?: boolean;
  extraCapabilities?: ProviderCapabilityId[];
  failoverProfile?: ProviderFailoverProfile;
  configureCoordinatorWorkspace?: (
    coordDir: string,
    allowedMcpPrefix: string,
  ) => void | { extraEnv?: Record<string, string> };
  configureReadOnlyWorkerWorkspace?: (
    configDir: string,
    allowedMcpPrefix?: string,
  ) => void | { extraEnv?: Record<string, string>; modeId?: string };
}

export function resolveProviderReadOnlySandboxLevel(
  desc?: Pick<AcpProviderDescriptor, "readOnlySandboxLevel"> | null,
): ReadOnlySandboxLevel {
  return desc?.readOnlySandboxLevel ?? "unverified";
}

/** 运行时扩展的 CLI 能力发现钩子（由插件或外部探测器动态补充 ProviderCapabilityId） */
export type ProviderCapabilityDiscoveryHook = (ctx: {
  descriptor: AcpProviderDescriptor;
  resolvedPath: string;
  init?: {
    supportsImagePrompt?: boolean;
    supportsNativeImageGen?: boolean;
    raw?: Record<string, unknown>;
  };
  models?: ReadonlyArray<DiscoveredProviderModel>;
}) => ProviderCapabilityId[] | void;

const OPENCODE_FAILOVER_PROFILE: ProviderFailoverProfile = {
  supportsInSessionModelSwitch: true,
  extractPoolId: (modelId, errorText) => {
    const trimmed = (modelId ?? "").trim();
    const slashIdx = trimmed.indexOf("/");
    if (slashIdx > 0) {
      return trimmed.slice(0, slashIdx).toLowerCase();
    }
    const err = errorText ?? "";
    if (/google\s+ai|aistudio\.google\.com|gemini\s+api\s+key/i.test(err)) {
      return "google-ai-plan";
    }
    if (/opencode[- ]go/i.test(err)) {
      return "opencode-go";
    }
    return "default";
  },
  extractCanonicalModelId: (modelId) => normalizeCanonicalModelId(modelId),
  mapUsageWindowToPoolId: (windowId) => {
    const lower = windowId.trim().toLowerCase();
    if (
      lower.includes("rolling") ||
      lower.includes("5h") ||
      lower.includes("weekly") ||
      lower.includes("monthly")
    ) {
      return "opencode-go";
    }
    return null;
  },
};

const ANTIGRAVITY_FAILOVER_PROFILE: ProviderFailoverProfile = {
  supportsInSessionModelSwitch: true,
  extractPoolId: (modelId) => {
    const trimmed = (modelId ?? "").trim().toLowerCase();
    if (!trimmed) return "gemini";
    if (/(?:claude|anthropic|gpt|openai|oss|3p)/i.test(trimmed)) {
      return "3p";
    }
    return "gemini";
  },
  extractCanonicalModelId: (modelId) => normalizeCanonicalModelId(modelId),
  mapUsageWindowToPoolId: (windowId) => {
    const lower = windowId.trim().toLowerCase();
    if (lower.startsWith("gemini")) return "gemini";
    if (lower.startsWith("3p")) return "3p";
    return null;
  },
};

const GENERIC_FAILOVER_PROFILE: ProviderFailoverProfile = {
  supportsInSessionModelSwitch: false,
  extractPoolId: (modelId) => {
    const trimmed = (modelId ?? "").trim();
    const slashIdx = trimmed.indexOf("/");
    return slashIdx > 0 ? trimmed.slice(0, slashIdx).toLowerCase() : "default";
  },
  extractCanonicalModelId: (modelId) => normalizeCanonicalModelId(modelId),
};

export function resolveProviderFailoverProfile(
  descriptor?: { id?: string; failoverProfile?: ProviderFailoverProfile } | null,
  providerId?: string | null,
): ProviderFailoverProfile {
  if (descriptor?.failoverProfile) {
    return descriptor.failoverProfile;
  }
  const id = (descriptor?.id ?? providerId ?? "").trim().toLowerCase();
  if (id === "opencode2" || id === "opencode") {
    return OPENCODE_FAILOVER_PROFILE;
  }
  if (id === "antigravity" || id === "agy") {
    return ANTIGRAVITY_FAILOVER_PROFILE;
  }
  return GENERIC_FAILOVER_PROFILE;
}

const VALID_BUILTIN_MODEL_CAP_SET = new Set<string>(BUILTIN_MODEL_CAPABILITIES);

export function normalizeProbedModelCapabilityToken(raw: string): ModelCapabilityId | null {
  const token = raw.trim().toLowerCase();
  if (!token) return null;
  if (VALID_BUILTIN_MODEL_CAP_SET.has(token)) {
    return token as ModelCapabilityId;
  }
  if (EXT_CAPABILITY_RE.test(token)) {
    return token as ModelCapabilityId;
  }
  if (token === "image" || token === "images" || token === "image_input" || token === "multimodal") {
    return "vision";
  }
  if (token === "image_gen" || token === "image-generation" || token === "imagegen") {
    return "image_generation";
  }
  if (
    token === "video" ||
    token === "video_gen" ||
    token === "video_generation" ||
    token === "video-generation"
  ) {
    return "video_generation";
  }
  if (token === "tools" || token === "tool_use" || token === "function_calling") {
    return "tool_calling";
  }
  if (token === "code") {
    return "coding";
  }
  if (token === "thinking" || token === "reasoning_effort") {
    return "reasoning";
  }
  return null;
}

function parseAvailableModelProbedMeta(
  entry: AcpAvailableModelMeta | undefined,
): { probedCapabilities?: ModelCapabilityId[]; contextWindowK?: number } {
  if (!entry) return {};
  const caps = new Set<ModelCapabilityId>();
  if (entry.supportsVision === true) {
    caps.add("vision");
  }
  if (entry.supportsImageGeneration === true) {
    caps.add("image_generation");
  }
  if (entry.supportsVideoGeneration === true) {
    caps.add("video_generation");
  }
  if (Array.isArray(entry.capabilities)) {
    for (const rawCap of entry.capabilities) {
      if (typeof rawCap === "string") {
        const mapped = normalizeProbedModelCapabilityToken(rawCap);
        if (mapped) caps.add(mapped);
      }
    }
  }
  if (Array.isArray(entry.modalities)) {
    for (const mod of entry.modalities) {
      if (typeof mod === "string") {
        const mapped = normalizeProbedModelCapabilityToken(mod);
        if (mapped) caps.add(mapped);
      }
    }
  } else if (entry.modalities && typeof entry.modalities === "object") {
    for (const inp of entry.modalities.input ?? []) {
      if (typeof inp === "string" && inp.toLowerCase().includes("image")) {
        caps.add("vision");
      }
    }
    for (const out of entry.modalities.output ?? []) {
      if (typeof out === "string") {
        const lowerOut = out.toLowerCase();
        if (lowerOut.includes("image")) {
          caps.add("image_generation");
        }
        if (lowerOut.includes("video")) {
          caps.add("video_generation");
        }
      }
    }
  }

  let contextWindowK: number | undefined;
  if (
    typeof entry.contextWindowK === "number" &&
    Number.isFinite(entry.contextWindowK) &&
    entry.contextWindowK >= 1
  ) {
    contextWindowK = Math.round(entry.contextWindowK);
  } else if (
    typeof entry.contextWindow === "number" &&
    Number.isFinite(entry.contextWindow) &&
    entry.contextWindow >= 1000
  ) {
    contextWindowK = Math.max(1, Math.round(entry.contextWindow / 1000));
  }
  if (contextWindowK !== undefined && contextWindowK >= 200) {
    caps.add("long_context");
  }

  const result: { probedCapabilities?: ModelCapabilityId[]; contextWindowK?: number } = {};
  if (caps.size > 0) {
    result.probedCapabilities = Array.from(caps);
  }
  if (contextWindowK !== undefined) {
    result.contextWindowK = contextWindowK;
  }
  return result;
}

/** 根据 ACP 探测结果、FailoverProfile 与 Descriptor 推导 CLI 级能力集合 */
export function deriveProviderCapabilities(input: {
  id: string;
  supportsHttpMcp: boolean;
  supportsStdioMcp: boolean;
  supportsImagePrompt?: boolean;
  supportsEffort?: boolean;
  supportsNativeImageGen?: boolean;
  supportsNativeVideoGen?: boolean;
  models?: ReadonlyArray<DiscoveredProviderModel>;
  failoverProfile?: ProviderFailoverProfile | null;
  descriptor?: Pick<
    AcpProviderDescriptor,
    | "supportsWorkspaceEdit"
    | "supportsNativeImageGen"
    | "supportsNativeVideoGen"
    | "extraCapabilities"
    | "failoverProfile"
  > | null;
}): ProviderCapabilityId[] {
  const caps = new Set<ProviderCapabilityId>();
  if (input.descriptor?.supportsWorkspaceEdit !== false) {
    caps.add("workspace_edit");
  }
  if (input.supportsHttpMcp || input.supportsStdioMcp) {
    caps.add("mcp_tools");
  }
  if (input.supportsImagePrompt === true) {
    caps.add("acp_image_input");
  }
  if (
    input.supportsEffort === true ||
    input.models?.some((m) => (m.supportedEfforts?.length ?? 0) > 0)
  ) {
    caps.add("effort_control");
  }
  const profile =
    input.failoverProfile ??
    resolveProviderFailoverProfile(
      input.descriptor ? { id: input.id, failoverProfile: input.descriptor.failoverProfile } : { id: input.id },
      input.id,
    );
  if (profile.supportsInSessionModelSwitch) {
    caps.add("in_session_switch");
  }
  const poolSet = new Set<string>();
  for (const m of input.models ?? []) {
    poolSet.add(profile.extractPoolId(m.id));
  }
  if (poolSet.size > 1 || input.id === "opencode2" || input.id === "antigravity") {
    caps.add("multi_pool_quota");
  }
  if (input.supportsNativeImageGen === true || input.descriptor?.supportsNativeImageGen === true) {
    caps.add("native_image_gen");
  }
  if (input.supportsNativeVideoGen === true || input.descriptor?.supportsNativeVideoGen === true) {
    caps.add("native_video_gen");
  }
  for (const extra of input.descriptor?.extraCapabilities ?? []) {
    caps.add(extra);
  }
  return Array.from(caps);
}

/**
 * Extracts ONLY custom `provider` definitions from user-level OpenCode configs
 * (never leaking plugins, LSP, MCP, agents, permissions, or project configs)
 * so isolated Probe / Supervisor / Worker sessions share symmetric auth & endpoints.
 */
export function extractUserOpenCodeProviderConfig(
  options: BuiltinCandidatePathOptions & { configPaths?: string[] } = {},
): Record<string, unknown> | null {
  const configPaths =
    options.configPaths ??
    getOpenCodeUserConfigPaths({
      platform: options.platform ?? process.platform,
      env: options.env ?? process.env,
      homeDir: options.homeDir,
    });
  const merged: Record<string, unknown> = {};
  for (const cfgPath of configPaths) {
    try {
      if (!fs.existsSync(cfgPath)) continue;
      const stat = fs.statSync(cfgPath);
      if (!stat.isFile() || stat.size === 0 || stat.size > MAX_OPENCODE_AUTH_JSON_BYTES) {
        continue;
      }
      const parsed = JSON.parse(fs.readFileSync(cfgPath, "utf8")) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      const prov = (parsed as Record<string, unknown>).provider;
      if (!prov || typeof prov !== "object" || Array.isArray(prov)) continue;
      for (const [key, val] of Object.entries(prov as Record<string, unknown>)) {
        if (!key.trim() || !val || typeof val !== "object" || Array.isArray(val)) continue;
        if (!(key in merged)) {
          merged[key] = val;
        }
      }
    } catch {
      // Ignore unreadable user config files
    }
  }
  return Object.keys(merged).length > 0 ? merged : null;
}

export function writeOpenCodeCoordinatorConfig(
  coordDir: string,
  allowedMcpPrefix = "gs-coord",
  options?: BuiltinCandidatePathOptions & { configPaths?: string[] },
): { extraEnv: Record<string, string> } {
  fs.mkdirSync(coordDir, { recursive: true });
  // OpenCode loads project opencode.json cleanly when inside a git root
  if (!fs.existsSync(path.join(coordDir, ".git"))) {
    try {
      execFileSync("git", ["init", "-q"], {
        cwd: coordDir,
        stdio: ["ignore", "ignore", "ignore"],
        timeout: 4000,
        windowsHide: true,
      });
    } catch {
      // Ignore git init error in constrained environments
    }
  }

  // Isolate XDG_CONFIG_HOME so global user plugins/LSP (e.g. superpowers, csharp-ls) do not bloat Coordinator sessions
  const xdgConfigHome = path.join(coordDir, ".xdg-config");
  const xdgOpenCodeDir = path.join(xdgConfigHome, "opencode");
  fs.mkdirSync(xdgOpenCodeDir, { recursive: true });
  fs.writeFileSync(
    path.join(xdgOpenCodeDir, "opencode.json"),
    `${JSON.stringify({ plugin: [], plugins: [], lsp: false, mcp: {} }, null, 2)}\n`,
    "utf8",
  );

  const isGlobalCoordinator =
    allowedMcpPrefix === "gsglobal" || allowedMcpPrefix.includes("global");
  const agentDescription = isGlobalCoordinator
    ? "GameStudio Global Superintend Coordinator (cross-project scheduling, project lifecycle & status relay only; MCP global_coord_* tools only; no solution or architecture design)"
    : "GameStudio Superintend Coordinator (scheduling & status relay only; MCP coord_* tools only; no solution or architecture design)";

  const userProviders = extractUserOpenCodeProviderConfig(options);
  const configPath = path.join(coordDir, "opencode.json");
  const payload: Record<string, unknown> = {
    plugin: [],
    plugins: [],
    lsp: false,
    mcp: {},
    ...(userProviders ? { provider: userProviders } : {}),
    agent: {
      "gs-coordinator": {
        description: agentDescription,
        mode: "primary",
        permission: {
          read: "deny",
          edit: "deny",
          write: "deny",
          patch: "deny",
          bash: "deny",
          shell: "deny",
          glob: "deny",
          grep: "deny",
          list: "deny",
          webfetch: "deny",
          websearch: "deny",
          task: "deny",
          subagent: "deny",
          skill: "deny",
          question: "deny",
          worktree: "deny",
          todowrite: "deny",
          todoread: "deny",
          external_directory: "deny",
          execute: "allow",
        },
      },
    },
  };
  const payloadJson = JSON.stringify(payload, null, 2);
  fs.writeFileSync(configPath, `${payloadJson}\n`, "utf8");
  return {
    extraEnv: {
      XDG_CONFIG_HOME: xdgConfigHome,
      OPENCODE_CONFIG: configPath,
      OPENCODE_CONFIG_CONTENT: JSON.stringify(payload),
      OPENCODE_DISABLE_PROJECT_CONFIG: "true",
      OPENCODE_DISABLE_DEFAULT_PLUGINS: "true",
      OPENCODE_DISABLE_LSP_DOWNLOAD: "true",
      OPENCODE_DISABLE_AUTOUPDATE: "true",
    },
  };
}

/**
 * Generates an isolated read-only OpenCode worker config (`gs-readonly-worker` agent)
 * denying edit/write/patch/bash/shell/webfetch/websearch/task/subagent/worktree/external_directory
 * while preserving user custom `provider` definitions (excluding plugins/LSP/MCP/project configs).
 */
export function writeOpenCodeReadOnlyWorkerConfig(
  configDir: string,
  _allowedMcpPrefix = "gs-worker",
  options?: BuiltinCandidatePathOptions & { configPaths?: string[] },
): { extraEnv: Record<string, string>; modeId: string } {
  fs.mkdirSync(configDir, { recursive: true });
  const xdgConfigHome = path.join(configDir, ".xdg-config");
  const xdgOpenCodeDir = path.join(xdgConfigHome, "opencode");
  fs.mkdirSync(xdgOpenCodeDir, { recursive: true });
  fs.writeFileSync(
    path.join(xdgOpenCodeDir, "opencode.json"),
    `${JSON.stringify({ plugin: [], plugins: [], lsp: false, mcp: {} }, null, 2)}\n`,
    "utf8",
  );

  const userProviders = extractUserOpenCodeProviderConfig(options);
  const configPath = path.join(configDir, "opencode.json");
  const payload: Record<string, unknown> = {
    plugin: [],
    plugins: [],
    lsp: false,
    mcp: {},
    ...(userProviders ? { provider: userProviders } : {}),
    agent: {
      "gs-readonly-worker": {
        description:
          "GameStudio strictly read-only analysis worker (read/glob/grep/list + read-only MCP only; zero file writes, shell, web, or worktree mutations)",
        mode: "primary",
        permission: {
          read: "allow",
          glob: "allow",
          grep: "allow",
          list: "allow",
          execute: "allow",
          edit: "deny",
          write: "deny",
          patch: "deny",
          bash: "deny",
          shell: "deny",
          webfetch: "deny",
          websearch: "deny",
          task: "deny",
          subagent: "deny",
          worktree: "deny",
          todowrite: "deny",
          external_directory: "deny",
        },
      },
    },
  };
  fs.writeFileSync(configPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  return {
    modeId: "gs-readonly-worker",
    extraEnv: {
      XDG_CONFIG_HOME: xdgConfigHome,
      OPENCODE_CONFIG: configPath,
      OPENCODE_CONFIG_CONTENT: JSON.stringify(payload),
      OPENCODE_DISABLE_PROJECT_CONFIG: "true",
      OPENCODE_DISABLE_DEFAULT_PLUGINS: "true",
      OPENCODE_DISABLE_LSP_DOWNLOAD: "true",
      OPENCODE_DISABLE_AUTOUPDATE: "true",
    },
  };
}

/**
 * Generates isolated OpenCode config for writable workers preserving user custom `provider`
 * definitions symmetrically with Probe & Supervisor without loading plugins/LSP/project overrides.
 */
export function writeOpenCodeIsolatedWorkerConfig(
  configDir: string,
  options?: BuiltinCandidatePathOptions & { configPaths?: string[] },
): { extraEnv: Record<string, string> } {
  fs.mkdirSync(configDir, { recursive: true });
  const xdgConfigHome = path.join(configDir, ".xdg-config");
  const xdgOpenCodeDir = path.join(xdgConfigHome, "opencode");
  fs.mkdirSync(xdgOpenCodeDir, { recursive: true });
  fs.writeFileSync(
    path.join(xdgOpenCodeDir, "opencode.json"),
    `${JSON.stringify({ plugin: [], plugins: [], lsp: false, mcp: {} }, null, 2)}\n`,
    "utf8",
  );
  const userProviders = extractUserOpenCodeProviderConfig(options);
  const configPath = path.join(configDir, "opencode.json");
  const payload: Record<string, unknown> = {
    plugin: [],
    plugins: [],
    lsp: false,
    mcp: {},
    ...(userProviders ? { provider: userProviders } : {}),
  };
  fs.writeFileSync(configPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  return {
    extraEnv: {
      XDG_CONFIG_HOME: xdgConfigHome,
      OPENCODE_CONFIG: configPath,
      OPENCODE_CONFIG_CONTENT: JSON.stringify(payload),
      OPENCODE_DISABLE_PROJECT_CONFIG: "true",
      OPENCODE_DISABLE_DEFAULT_PLUGINS: "true",
      OPENCODE_DISABLE_LSP_DOWNLOAD: "true",
      OPENCODE_DISABLE_AUTOUPDATE: "true",
    },
  };
}

const PREFERRED_SUBSCRIPTION_MODELS = [
  "opencode-go/glm-5.3-flash",
  "opencode-go/qwen3.8-flash",
  "opencode-go/deepseek-v4.1-flash",
  "opencode-go/deepseek-v4.1-flash-fast",
  "opencode-go/qwen3.8-max",
  "opencode-go/minimax-m3.1-flash",
  "opencode-go/kimi-k3.2-flash",
  "opencode-go/claude-haiku-5-5",
] as const;

const MAX_OPENCODE_AUTH_JSON_BYTES = 1024 * 1024;
const FREE_NAME_HINT_RE = /(?:^|[\s([{-])free(?:$|[\s)\]}:-])|免费/i;
const PREVIEW_OR_EXPERIMENTAL_MODEL_RE = /(?:^|[-_/:])(?:preview|experimental|exp|contributor|nightly|alpha|beta)(?:$|[-_/:])/i;
const STABLE_WORKHORSE_MODEL_RE = /(?:flash|fast|sonnet|pro|max|gpt|deepseek|qwen|glm|kimi|minimax)/i;

const ENV_KEY_TO_OPENCODE_PROVIDERS: ReadonlyArray<{
  envKeys: ReadonlyArray<string>;
  providers: ReadonlyArray<string>;
}> = [
  { envKeys: ["OPENCODE_API_KEY"], providers: ["opencode"] },
  { envKeys: ["ANTHROPIC_API_KEY"], providers: ["anthropic"] },
  { envKeys: ["OPENAI_API_KEY"], providers: ["openai"] },
  {
    envKeys: ["GEMINI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "GOOGLE_API_KEY"],
    providers: ["google"],
  },
  { envKeys: ["DEEPSEEK_API_KEY"], providers: ["deepseek"] },
  { envKeys: ["OPENROUTER_API_KEY"], providers: ["openrouter"] },
  {
    envKeys: ["ZHIPU_API_KEY", "ZHIPUAI_API_KEY"],
    providers: ["zhipuai", "zhipuai-coding-plan"],
  },
  { envKeys: ["MINIMAX_API_KEY"], providers: ["minimax"] },
  { envKeys: ["DASHSCOPE_API_KEY"], providers: ["dashscope"] },
  { envKeys: ["XAI_API_KEY"], providers: ["xai"] },
  { envKeys: ["GROQ_API_KEY"], providers: ["groq"] },
  { envKeys: ["MISTRAL_API_KEY"], providers: ["mistral"] },
];

export interface OpenCodeLocalAuthConfig {
  authenticatedProviders: Set<string>;
  userConfiguredModel: string | null;
}

export interface PreferredModelSelectionContext {
  providerId?: string;
  authenticatedProviders?: ReadonlySet<string> | ReadonlyArray<string>;
  userConfiguredModel?: string | null;
  cooledPools?: ReadonlySet<string>;
}

export interface DefaultModelSelectionResult {
  modelId: string | null;
  switched: boolean;
  isFreeFallback: boolean;
  reason:
    | "kept_current"
    | "user_config"
    | "preferred_authenticated"
    | "authenticated_provider"
    | "non_free_fallback"
    | "free_only_fallback"
    | "no_authenticated_model";
}

function hasNonEmptyCredentialValue(entry: unknown): boolean {
  if (typeof entry === "string") {
    return entry.trim().length > 0;
  }
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    return false;
  }
  const rec = entry as Record<string, unknown>;
  const fields = [
    "key",
    "apiKey",
    "api_key",
    "access",
    "token",
    "refresh",
    "accessToken",
    "access_token",
  ];
  for (const field of fields) {
    const val = rec[field];
    if (typeof val === "string" && val.trim().length > 0) {
      return true;
    }
  }
  return false;
}

function dedupePathsCaseAware(paths: Array<string | null | undefined>, platform: NodeJS.Platform): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of paths) {
    const cleaned = raw?.trim();
    if (!cleaned) continue;
    const key = platform === "win32" ? cleaned.toLowerCase() : cleaned;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

/** Resolves the effective home directory for OpenCode configs/auth/logs across POSIX & Windows. */
export function resolveOpenCodeHomeDir(options: BuiltinCandidatePathOptions = {}): string {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const explicit = options.homeDir?.trim();
  if (explicit) return explicit;
  if (platform === "win32") {
    return (
      getEnvValueCaseInsensitive(env, "USERPROFILE")?.trim() ||
      getEnvValueCaseInsensitive(env, "HOME")?.trim() ||
      os.homedir()
    );
  }
  return getEnvValueCaseInsensitive(env, "HOME")?.trim() || os.homedir();
}

/** Returns candidate OpenCode data directories (auth.json / opencode.db / log/). Zero subprocess spawns. */
export function getOpenCodeDataDirs(options: BuiltinCandidatePathOptions = {}): string[] {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const home = resolveOpenCodeHomeDir({ platform, env, homeDir: options.homeDir });
  const xdgDataHome = getEnvValueCaseInsensitive(env, "XDG_DATA_HOME")?.trim();
  const candidates: Array<string | null> = [
    xdgDataHome ? path.join(xdgDataHome, "opencode") : null,
    path.join(home, ".local", "share", "opencode"),
  ];
  if (platform === "win32") {
    const localAppData = getEnvValueCaseInsensitive(env, "LOCALAPPDATA")?.trim();
    const appData = getEnvValueCaseInsensitive(env, "APPDATA")?.trim();
    candidates.push(
      localAppData ? path.join(localAppData, "opencode") : null,
      appData ? path.join(appData, "opencode") : null,
    );
  }
  return dedupePathsCaseAware(candidates, platform);
}

/** Returns candidate OpenCode log directories aligned with data directory resolution. */
export function getOpenCodeLogDirs(options: BuiltinCandidatePathOptions = {}): string[] {
  return getOpenCodeDataDirs(options).map((dir) => path.join(dir, "log"));
}

/** Returns user-level OpenCode config file paths, excluding GameStudio's isolated coordinator XDG dir. */
export function getOpenCodeUserConfigPaths(options: BuiltinCandidatePathOptions = {}): string[] {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const home = resolveOpenCodeHomeDir({ platform, env, homeDir: options.homeDir });
  const xdgConfigHome = getEnvValueCaseInsensitive(env, "XDG_CONFIG_HOME")?.trim();
  const candidates: Array<string | null> = [];
  if (xdgConfigHome && !xdgConfigHome.toLowerCase().includes(".gamestudio")) {
    candidates.push(
      path.join(xdgConfigHome, "opencode", "opencode.json"),
      path.join(xdgConfigHome, "opencode", "config.json"),
    );
  }
  candidates.push(
    path.join(home, ".config", "opencode", "opencode.json"),
    path.join(home, ".config", "opencode", "config.json"),
    path.join(home, ".opencode", "opencode.json"),
  );
  if (platform === "win32") {
    const appData = getEnvValueCaseInsensitive(env, "APPDATA")?.trim();
    const localAppData = getEnvValueCaseInsensitive(env, "LOCALAPPDATA")?.trim();
    if (appData) candidates.push(path.join(appData, "opencode", "opencode.json"));
    if (localAppData) candidates.push(path.join(localAppData, "opencode", "opencode.json"));
  }
  return dedupePathsCaseAware(candidates, platform);
}

/**
 * Pure read-only detection of locally authenticated OpenCode providers and user-configured default model.
 * Never spawns subprocesses and never logs or returns secret credential values.
 */
export function detectOpenCodeLocalAuthAndConfig(
  options: BuiltinCandidatePathOptions & {
    authJsonPaths?: string[];
    dbPaths?: string[];
    configPaths?: string[];
  } = {},
): OpenCodeLocalAuthConfig {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const authenticatedProviders = new Set<string>();
  let userConfiguredModel: string | null = null;

  const home = resolveOpenCodeHomeDir({ platform, env, homeDir: options.homeDir });
  const dataDirs = getOpenCodeDataDirs({ platform, env, homeDir: options.homeDir });
  const authJsonPaths =
    options.authJsonPaths ??
    dedupePathsCaseAware(
      [
        ...dataDirs.map((dir) => path.join(dir, "auth.json")),
        path.join(home, ".opencode", "auth.json"),
      ],
      platform,
    );
  for (const authPath of authJsonPaths) {
    try {
      if (!fs.existsSync(authPath)) continue;
      const stat = fs.statSync(authPath);
      if (!stat.isFile() || stat.size === 0 || stat.size > MAX_OPENCODE_AUTH_JSON_BYTES) {
        continue;
      }
      const parsed = JSON.parse(fs.readFileSync(authPath, "utf8")) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      for (const [providerKey, entry] of Object.entries(parsed as Record<string, unknown>)) {
        const normalizedKey = providerKey.trim().toLowerCase();
        if (!normalizedKey) continue;
        if (hasNonEmptyCredentialValue(entry)) {
          authenticatedProviders.add(normalizedKey);
        }
      }
    } catch {
      // Best-effort read-only inspection
    }
  }

  const dbPaths =
    options.dbPaths ??
    dedupePathsCaseAware(
      [
        getEnvValueCaseInsensitive(env, "OPENCODE_DB"),
        ...dataDirs.map((dir) => path.join(dir, "opencode.db")),
      ],
      platform,
    );
  for (const dbPath of dbPaths) {
    let db: Database.Database | null = null;
    try {
      if (!fs.existsSync(dbPath)) continue;
      db = new Database(dbPath, {
        readonly: true,
        fileMustExist: true,
        timeout: 500,
      });
      const tableExists = db
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'credential' LIMIT 1",
        )
        .get();
      if (!tableExists) continue;
      const rows = db
        .prepare("SELECT integration_id, value FROM credential LIMIT 64")
        .all() as Array<{ integration_id?: unknown; value?: unknown }>;
      for (const row of rows) {
        const integrationId =
          typeof row.integration_id === "string"
            ? row.integration_id.trim().toLowerCase()
            : "";
        if (!integrationId || typeof row.value !== "string") continue;
        try {
          const parsed = JSON.parse(row.value) as unknown;
          if (hasNonEmptyCredentialValue(parsed)) {
            authenticatedProviders.add(integrationId);
          }
        } catch {
          // Ignore malformed row values
        }
      }
    } catch {
      // Ignore locked/incompatible DB files gracefully
    } finally {
      try {
        if (db?.open) db.close();
      } catch {
        // ignore close errors
      }
    }
  }

  const configPaths =
    options.configPaths ??
    getOpenCodeUserConfigPaths({ platform, env, homeDir: options.homeDir });
  for (const cfgPath of configPaths) {
    try {
      if (!fs.existsSync(cfgPath)) continue;
      const stat = fs.statSync(cfgPath);
      if (!stat.isFile() || stat.size === 0 || stat.size > MAX_OPENCODE_AUTH_JSON_BYTES) {
        continue;
      }
      const parsed = JSON.parse(fs.readFileSync(cfgPath, "utf8")) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      const rec = parsed as Record<string, unknown>;
      if (
        !userConfiguredModel &&
        typeof rec.model === "string" &&
        rec.model.trim().length > 0
      ) {
        userConfiguredModel = rec.model.trim();
      }
      if (rec.provider && typeof rec.provider === "object" && !Array.isArray(rec.provider)) {
        for (const [provKey, provCfg] of Object.entries(rec.provider as Record<string, unknown>)) {
          const normalized = provKey.trim().toLowerCase();
          if (!normalized || !provCfg || typeof provCfg !== "object" || Array.isArray(provCfg)) {
            continue;
          }
          const provRec = provCfg as Record<string, unknown>;
          const optsRec =
            provRec.options && typeof provRec.options === "object" && !Array.isArray(provRec.options)
              ? (provRec.options as Record<string, unknown>)
              : null;
          if (
            (typeof optsRec?.apiKey === "string" && optsRec.apiKey.trim().length > 0) ||
            (typeof provRec.apiKey === "string" && provRec.apiKey.trim().length > 0)
          ) {
            authenticatedProviders.add(normalized);
          }
        }
      }
    } catch {
      // Ignore unreadable user config files
    }
  }

  for (const mapping of ENV_KEY_TO_OPENCODE_PROVIDERS) {
    if (mapping.envKeys.some((k) => Boolean(getEnvValueCaseInsensitive(env, k)?.trim()))) {
      for (const p of mapping.providers) {
        authenticatedProviders.add(p);
      }
    }
  }

  return { authenticatedProviders, userConfiguredModel };
}

export interface ExtractedThoughtLevelConfig {
  configOptionId: string;
  currentValue: string | null;
  defaultEffort: string | null;
  hasDefaultOption: boolean;
  options: DiscoveredModelEffortOption[];
}

export interface ExtractedSessionModels {
  configOptionId: string | null;
  currentModelId: string | null;
  thoughtConfigOptionId: string | null;
  initialThoughtLevel: ExtractedThoughtLevelConfig | null;
  models: DiscoveredProviderModel[];
}

const KNOWN_EFFORT_SUFFIX_RE = /^(none|off|minimal|low|medium|med|balanced|high|xhigh|extra|max)$/i;

/** 从 ACP configOptions 中提取推理档位（thought_level / effort / reasoning_effort）定义 */
export function extractThoughtLevelConfig(
  configOptions: AcpNewSessionResult["configOptions"],
): ExtractedThoughtLevelConfig | null {
  const thoughtOpt = configOptions.find(
    (c) =>
      c.category === "thought_level" ||
      c.id === "thought_level" ||
      c.id === "effort" ||
      c.id === "reasoning_effort",
  );
  if (!thoughtOpt) return null;

  const seen = new Set<string>();
  const options: DiscoveredModelEffortOption[] = [];
  let hasDefaultOption = false;

  const pushOption = (valueRaw: unknown, nameRaw: unknown) => {
    const value = typeof valueRaw === "string" ? valueRaw.trim() : "";
    if (!value) return;
    if (value.toLowerCase() === "default") {
      hasDefaultOption = true;
      return;
    }
    const key = value.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    const name =
      typeof nameRaw === "string" && nameRaw.trim() ? nameRaw.trim() : value;
    options.push({ value, name });
  };

  if (Array.isArray(thoughtOpt.options)) {
    for (const opt of thoughtOpt.options) {
      if (typeof opt.value === "string") {
        pushOption(opt.value, opt.name);
      }
      if (Array.isArray(opt.options)) {
        for (const sub of opt.options) {
          if (typeof sub.value === "string") {
            pushOption(sub.value, sub.name);
          }
        }
      }
    }
  }

  const rawCurrent =
    typeof thoughtOpt.currentValue === "string"
      ? thoughtOpt.currentValue.trim()
      : "";
  const defaultEffort =
    rawCurrent && rawCurrent.toLowerCase() !== "default" ? rawCurrent : null;

  return {
    configOptionId: thoughtOpt.id,
    currentValue: rawCurrent || null,
    defaultEffort,
    hasDefaultOption,
    options,
  };
}

function attachStaticVariantsAsFallbackEfforts(
  baseModels: DiscoveredProviderModel[],
  availableModels: NonNullable<AcpNewSessionResult["models"]>["availableModels"],
): void {
  if (!Array.isArray(availableModels) || availableModels.length === 0) return;
  for (const base of baseModels) {
    if (base.supportedEfforts && base.supportedEfforts.length > 0) continue;
    const prefixLower = `${base.id.toLowerCase()}-`;
    const variants: DiscoveredModelEffortOption[] = [];
    const seen = new Set<string>();
    for (const entry of availableModels) {
      const vid = (entry.modelId ?? entry.id ?? "").trim();
      if (!vid) continue;
      if (!vid.toLowerCase().startsWith(prefixLower)) continue;
      const suffix = vid.slice(prefixLower.length).trim();
      if (!KNOWN_EFFORT_SUFFIX_RE.test(suffix)) continue;
      const key = suffix.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const rawName = (entry.name ?? "").trim();
      const parenMatch = /\(([^)]+)\)\s*$/.exec(rawName);
      const displayLabel = parenMatch?.[1]?.trim() || suffix.charAt(0).toUpperCase() + suffix.slice(1);
      variants.push({ value: suffix.toLowerCase(), name: displayLabel });
    }
    if (variants.length > 0) {
      base.supportedEfforts = variants;
    }
  }
}

/**
 * Extracts clean base models from ACP `configOptions[category="model"]` (preferred)
 * and falls back to `models.availableModels` ONLY when `configOptions[model]` is empty,
 * preventing legacy cartesian product variants like `Gemini Neon (High)` from polluting the list.
 */
/**
 * Annotates discovered models with local authStatus.
 * Only OpenCode supports local read-only credential detection in v3.1; all other CLIs return "unknown".
 */
export function annotateProviderModelsAuthStatus(
  providerId: string,
  models: ReadonlyArray<DiscoveredProviderModel>,
  authContext?: PreferredModelSelectionContext,
): DiscoveredProviderModel[] {
  const isOpenCode = providerId.trim().toLowerCase() === "opencode2";
  if (!isOpenCode) {
    return models.map((m) => ({
      ...m,
      authStatus: m.authStatus ?? "unknown",
    }));
  }
  const authSet = new Set<string>();
  if (authContext?.authenticatedProviders) {
    for (const raw of authContext.authenticatedProviders) {
      const norm = raw.trim().toLowerCase();
      if (norm) authSet.add(norm);
    }
  }
  const hasAuthContext = authContext?.authenticatedProviders !== undefined;
  return models.map((m) => {
    const prefix = extractModelPrefix(m.id);
    let authStatus: "authenticated" | "unauthenticated" | "unknown" = "unknown";
    if (isModelFreeTier(m.id)) {
      authStatus = "authenticated";
    } else if (hasAuthContext || authSet.size > 0) {
      authStatus = prefix && authSet.has(prefix) ? "authenticated" : "unauthenticated";
    }
    return { ...m, authStatus };
  });
}

export function extractSessionModels(
  sess: Pick<AcpNewSessionResult, "configOptions" | "models">,
): ExtractedSessionModels {
  const modelOpt = sess.configOptions.find(
    (c) => c.id === "model" || c.category === "model",
  );
  const initialThoughtLevel = extractThoughtLevelConfig(sess.configOptions);
  const seen = new Set<string>();
  const models: DiscoveredProviderModel[] = [];

  const pushModel = (
    idRaw: unknown,
    nameRaw: unknown,
    fromConfigOptions: boolean,
    rawMeta?: AcpAvailableModelMeta,
  ) => {
    const id = typeof idRaw === "string" ? idRaw.trim() : "";
    if (!id || seen.has(id)) return;
    seen.add(id);
    const name =
      typeof nameRaw === "string" && nameRaw.trim() ? nameRaw.trim() : id;
    const entry: DiscoveredProviderModel = { id, name };
    if (fromConfigOptions) {
      const meta = parseModelDisplayMeta(id, name);
      if (meta.group) {
        entry.group = meta.group;
      }
      if (meta.displayName && meta.displayName !== name) {
        entry.displayName = meta.displayName;
      }
    }
    const probed = parseAvailableModelProbedMeta(rawMeta);
    if (probed.probedCapabilities && probed.probedCapabilities.length > 0) {
      entry.probedCapabilities = probed.probedCapabilities;
    }
    if (probed.contextWindowK !== undefined) {
      entry.contextWindowK = probed.contextWindowK;
    }
    models.push(entry);
  };

  if (modelOpt?.options) {
    for (const opt of modelOpt.options) {
      if (typeof opt.value === "string") {
        pushModel(opt.value, opt.name, true);
      }
      if (Array.isArray(opt.options)) {
        for (const sub of opt.options) {
          if (typeof sub.value === "string") {
            pushModel(sub.value, sub.name, true);
          }
        }
      }
    }
  }

  if (models.length === 0 && Array.isArray(sess.models?.availableModels)) {
    for (const entry of sess.models.availableModels) {
      pushModel(
        entry.modelId ?? entry.id,
        entry.name ?? entry.modelId ?? entry.id,
        false,
        entry,
      );
    }
  } else if (models.length > 0 && Array.isArray(sess.models?.availableModels)) {
    // 静态兼容兜底：当主动探测无法切换模型时，仍可从旧版变体中提取档位候选
    attachStaticVariantsAsFallbackEfforts(models, sess.models.availableModels);
    // 合并 availableModels 中可选附带的 probedCapabilities / contextWindowK
    const metaById = new Map<string, AcpAvailableModelMeta>();
    for (const rawEntry of sess.models.availableModels) {
      const rawId = (rawEntry.modelId ?? rawEntry.id ?? "").trim();
      if (rawId) metaById.set(rawId.toLowerCase(), rawEntry);
    }
    for (const model of models) {
      const probed = parseAvailableModelProbedMeta(metaById.get(model.id.toLowerCase()));
      if (probed.probedCapabilities && probed.probedCapabilities.length > 0) {
        model.probedCapabilities = Array.from(
          new Set([...(model.probedCapabilities ?? []), ...probed.probedCapabilities]),
        );
      }
      if (probed.contextWindowK !== undefined && model.contextWindowK === undefined) {
        model.contextWindowK = probed.contextWindowK;
      }
    }
  }

  const currentModelId =
    modelOpt?.currentValue?.trim() ||
    sess.models?.currentModelId?.trim() ||
    null;

  return {
    configOptionId: modelOpt?.id ?? null,
    currentModelId,
    thoughtConfigOptionId: initialThoughtLevel?.configOptionId ?? null,
    initialThoughtLevel,
    models,
  };
}

function extractModelPrefix(modelId: string): string {
  const trimmed = modelId.trim().toLowerCase();
  const slashIdx = trimmed.indexOf("/");
  return slashIdx > 0 ? trimmed.slice(0, slashIdx) : "";
}

/**
 * Selects a reliable non-free / authenticated default model when an ACP provider defaults
 * to empty or a rate-limited free-tier model (e.g. `opencode/big-pickle`, `*-free`, `*:free`).
 * Returns `modelId: null` when the current default should be kept as-is.
 */
export function selectPreferredDefaultModel(
  currentValue: string | undefined,
  options: ReadonlyArray<{
    value?: string;
    name?: string;
    authStatus?: "authenticated" | "unauthenticated" | "unknown";
  }>,
  context?: PreferredModelSelectionContext,
): DefaultModelSelectionResult {
  const cur = (currentValue ?? "").trim();
  const providerId = (context?.providerId ?? "opencode2").trim();
  const hasExplicitAuthList = context?.authenticatedProviders !== undefined;
  const authSet = new Set<string>();
  if (context?.authenticatedProviders) {
    for (const raw of context.authenticatedProviders) {
      const normalized = raw.trim().toLowerCase();
      if (normalized) authSet.add(normalized);
    }
  }
  const cooledSet = new Set<string>();
  if (context?.cooledPools) {
    for (const raw of context.cooledPools) {
      const normalized = raw.trim().toLowerCase();
      if (normalized) cooledSet.add(normalized);
    }
  }

  const deduped = new Map<
    string,
    {
      value: string;
      name?: string;
      authStatus?: "authenticated" | "unauthenticated" | "unknown";
    }
  >();
  for (const opt of options) {
    const val = opt.value?.trim();
    if (!val || deduped.has(val)) continue;
    deduped.set(val, { value: val, name: opt.name, authStatus: opt.authStatus });
  }
  const allOptions = Array.from(deduped.values());

  const isOptionFree = (id: string, name?: string): boolean => {
    if (isModelFreeTier(id)) return true;
    if (name && FREE_NAME_HINT_RE.test(name)) return true;
    const prefix = extractModelPrefix(id);
    if (prefix === "opencode" && authSet.size > 0 && !authSet.has("opencode")) {
      return true;
    }
    return false;
  };

  const isOptionAuthenticated = (id: string): boolean => {
    if (authSet.size === 0) return false;
    const prefix = extractModelPrefix(id);
    return prefix !== "" && authSet.has(prefix);
  };

  const isOptionExplicitlyUnauthenticated = (opt?: {
    value: string;
    name?: string;
    authStatus?: "authenticated" | "unauthenticated" | "unknown";
  }): boolean => {
    if (!opt) return false;
    if (isOptionFree(opt.value, opt.name)) return false;
    if (opt.authStatus === "unauthenticated") return true;
    if ((hasExplicitAuthList || authSet.size > 0) && !isOptionAuthenticated(opt.value)) {
      return true;
    }
    return false;
  };

  const isOptionCooled = (id: string): boolean => {
    if (cooledSet.size === 0) return false;
    const prefix = extractModelPrefix(id) || "default";
    return (
      cooledSet.has(`${providerId}:${prefix}`.toLowerCase()) ||
      cooledSet.has(prefix.toLowerCase())
    );
  };

  const candidates = allOptions.filter((c) => !isOptionCooled(c.value));
  const curOpt = deduped.get(cur);
  const userConfiguredModel = context?.userConfiguredModel?.trim() || null;

  const hasAuthenticatedNonFree = candidates.some(
    (c) =>
      (isOptionAuthenticated(c.value) || c.authStatus === "authenticated") &&
      !isOptionFree(c.value, c.name),
  );

  const shouldKeepCurrent =
    Boolean(cur) &&
    !isOptionFree(cur, curOpt?.name) &&
    !isOptionCooled(cur) &&
    !isOptionExplicitlyUnauthenticated(curOpt) &&
    ((!hasExplicitAuthList && authSet.size === 0) ||
      isOptionAuthenticated(cur) ||
      curOpt?.authStatus === "authenticated");

  if (shouldKeepCurrent) {
    return {
      modelId: null,
      switched: false,
      isFreeFallback: false,
      reason: "kept_current",
    };
  }

  if (candidates.length === 0) {
    return {
      modelId: null,
      switched: false,
      isFreeFallback: Boolean(cur && isOptionFree(cur, curOpt?.name)),
      reason: Boolean(cur && isOptionFree(cur, curOpt?.name))
        ? "free_only_fallback"
        : "kept_current",
    };
  }

  // 1. User's explicit OpenCode config model (when non-free & authenticated if auth info exists)
  if (userConfiguredModel) {
    const matchedUser = candidates.find(
      (c) => c.value === userConfiguredModel || c.value.toLowerCase() === userConfiguredModel.toLowerCase(),
    );
    if (
      matchedUser &&
      !isOptionFree(matchedUser.value, matchedUser.name) &&
      (authSet.size === 0 || isOptionAuthenticated(matchedUser.value))
    ) {
      return {
        modelId: matchedUser.value,
        switched: matchedUser.value !== cur,
        isFreeFallback: false,
        reason: "user_config",
      };
    }
  }

  const pickBestFromPool = (pool: ReadonlyArray<{ value: string; name?: string }>): string | null => {
    if (pool.length === 0) return null;
    const poolValues = new Set(pool.map((c) => c.value));
    for (const preferred of PREFERRED_SUBSCRIPTION_MODELS) {
      if (poolValues.has(preferred)) {
        return preferred;
      }
    }
    const opencodeGoModels = pool.filter((c) =>
      c.value.toLowerCase().startsWith("opencode-go/"),
    );
    const stableGo = opencodeGoModels.find(
      (c) => !PREVIEW_OR_EXPERIMENTAL_MODEL_RE.test(c.value),
    );
    if (stableGo) return stableGo.value;
    if (opencodeGoModels.length > 0) return opencodeGoModels[0]!.value;

    const nonGatewayModels = pool.filter(
      (c) => extractModelPrefix(c.value) !== "opencode",
    );
    const stableNonGateway = nonGatewayModels.filter(
      (c) => !PREVIEW_OR_EXPERIMENTAL_MODEL_RE.test(c.value),
    );
    const workhorseNonGateway = stableNonGateway.find((c) =>
      STABLE_WORKHORSE_MODEL_RE.test(c.value),
    );
    if (workhorseNonGateway) return workhorseNonGateway.value;
    if (stableNonGateway.length > 0) return stableNonGateway[0]!.value;
    if (nonGatewayModels.length > 0) return nonGatewayModels[0]!.value;

    return pool[0]!.value;
  };

  const nonFreeCandidates = candidates.filter((c) => !isOptionFree(c.value, c.name));
  if (hasAuthenticatedNonFree) {
    const authNonFreePool = nonFreeCandidates.filter(
      (c) => isOptionAuthenticated(c.value) || c.authStatus === "authenticated",
    );
    const picked = pickBestFromPool(authNonFreePool);
    if (picked) {
      const isPreferred = (PREFERRED_SUBSCRIPTION_MODELS as ReadonlyArray<string>).includes(picked);
      return {
        modelId: picked,
        switched: picked !== cur,
        isFreeFallback: false,
        reason: isPreferred ? "preferred_authenticated" : "authenticated_provider",
      };
    }
  }

  if (nonFreeCandidates.length > 0) {
    // NEVER return an unauthenticated paid/non-free fallback when auth status is known
    const allowedFallbackPool =
      hasExplicitAuthList || authSet.size > 0
        ? []
        : nonFreeCandidates.filter((c) => c.authStatus !== "unauthenticated");
    if (allowedFallbackPool.length === 0) {
      return {
        modelId: null,
        switched: false,
        isFreeFallback: false,
        reason: "no_authenticated_model",
      };
    }
    const picked = pickBestFromPool(allowedFallbackPool);
    if (picked) {
      return {
        modelId: picked,
        switched: picked !== cur,
        isFreeFallback: false,
        reason: "non_free_fallback",
      };
    }
  }

  // Only free models remain
  const fallback = cur ? null : (candidates[0]?.value ?? null);
  return {
    modelId: fallback,
    switched: Boolean(fallback),
    isFreeFallback: true,
    reason: "free_only_fallback",
  };
}

/**
 * Picks a paid/subscription model when an ACP provider defaults to a rate-limited free-tier model.
 * Returns null if the current default is already a non-free model.
 */
export function pickPreferredSubscriptionModel(
  currentValue: string | undefined,
  options: ReadonlyArray<{ value?: string; name?: string }>,
  context?: PreferredModelSelectionContext,
): string | null {
  return selectPreferredDefaultModel(currentValue, options, context).modelId;
}

export interface BuiltinCandidatePathOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
}

/**
 * Returns platform-specific candidate binary paths for built-in ACP providers so
 * packaged desktop launchers and servers find CLIs even with minimal PATH.
 */
export function getBuiltinProviderCandidatePaths(
  command: string,
  options: BuiltinCandidatePathOptions = {},
): string[] {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const home =
    options.homeDir?.trim() ||
    (platform === "win32"
      ? getEnvValueCaseInsensitive(env, "USERPROFILE")?.trim() ||
        getEnvValueCaseInsensitive(env, "HOME")?.trim()
      : getEnvValueCaseInsensitive(env, "HOME")?.trim()) ||
    os.homedir();

  if (platform !== "win32") {
    return [
      path.join(home, ".local/bin", command),
      `/opt/homebrew/bin/${command}`,
      `/usr/local/bin/${command}`,
    ];
  }

  const appData = getEnvValueCaseInsensitive(env, "APPDATA")?.trim();
  const localAppData = getEnvValueCaseInsensitive(env, "LOCALAPPDATA")?.trim();
  const programFiles = getEnvValueCaseInsensitive(env, "ProgramFiles")?.trim();
  const programFilesX86 = getEnvValueCaseInsensitive(env, "ProgramFiles(x86)")?.trim();
  const scoop = getEnvValueCaseInsensitive(env, "SCOOP")?.trim();
  const bunInstall = getEnvValueCaseInsensitive(env, "BUN_INSTALL")?.trim();
  const pnpmHome = getEnvValueCaseInsensitive(env, "PNPM_HOME")?.trim();
  const voltaHome = getEnvValueCaseInsensitive(env, "VOLTA_HOME")?.trim();
  const choco = getEnvValueCaseInsensitive(env, "ChocolateyInstall")?.trim();

  const joinWin = path.join;
  const raw: Array<string | null> = [];
  if (command === "opencode") {
    const winArchPackages = [
      "opencode-windows-x64",
      "opencode-windows-x64-avx2",
      "opencode-windows-x64-baseline",
      "opencode-windows-arm64",
    ] as const;
    const expandNativeBins = (nodeModulesDir: string): string[] => {
      const out: string[] = [];
      for (const pkg of winArchPackages) {
        out.push(
          joinWin(nodeModulesDir, "opencode-ai", "node_modules", pkg, "bin", "opencode.exe"),
        );
      }
      for (const scope of ["@opencode", "@opencode-ai"] as const) {
        for (const pkg of winArchPackages) {
          out.push(
            joinWin(nodeModulesDir, scope, "cli", "node_modules", pkg, "bin", "opencode.exe"),
          );
        }
      }
      for (const pkg of winArchPackages) {
        out.push(joinWin(nodeModulesDir, pkg, "bin", "opencode.exe"));
      }
      return out;
    };
    raw.push(
      joinWin(home, ".opencode", "bin", "opencode"),
      joinWin(home, ".local", "bin", "opencode"),
      ...(appData ? expandNativeBins(joinWin(appData, "npm", "node_modules")) : []),
      ...(bunInstall
        ? expandNativeBins(joinWin(bunInstall, "install", "global", "node_modules"))
        : []),
      ...expandNativeBins(joinWin(home, ".bun", "install", "global", "node_modules")),
      ...(pnpmHome
        ? expandNativeBins(joinWin(pnpmHome, "global", "5", "node_modules"))
        : []),
      ...(localAppData
        ? expandNativeBins(joinWin(localAppData, "pnpm", "global", "5", "node_modules"))
        : []),
      appData ? joinWin(appData, "npm", "opencode") : null,
      pnpmHome ? joinWin(pnpmHome, "opencode") : null,
      localAppData ? joinWin(localAppData, "pnpm", "opencode") : null,
      bunInstall ? joinWin(bunInstall, "bin", "opencode") : null,
      joinWin(home, ".bun", "bin", "opencode"),
      scoop ? joinWin(scoop, "shims", "opencode") : null,
      joinWin(home, "scoop", "shims", "opencode"),
      localAppData ? joinWin(localAppData, "Programs", "opencode", "bin", "opencode") : null,
      localAppData ? joinWin(localAppData, "opencode", "bin", "opencode") : null,
      programFiles ? joinWin(programFiles, "opencode", "bin", "opencode") : null,
      voltaHome ? joinWin(voltaHome, "bin", "opencode") : null,
      choco ? joinWin(choco, "bin", "opencode") : null,
      "C:\\ProgramData\\chocolatey\\bin\\opencode",
      joinWin(home, ".cargo", "bin", "opencode"),
      joinWin(home, "go", "bin", "opencode"),
    );
  } else if (command === "agy") {
    raw.push(
      joinWin(home, ".antigravity", "bin", "agy"),
      joinWin(home, ".gemini", "antigravity-cli", "bin", "agy"),
      joinWin(home, ".local", "bin", "agy"),
      localAppData ? joinWin(localAppData, "Programs", "Antigravity", "bin", "agy") : null,
      localAppData ? joinWin(localAppData, "Programs", "antigravity", "bin", "agy") : null,
      localAppData ? joinWin(localAppData, "Antigravity", "bin", "agy") : null,
      programFiles ? joinWin(programFiles, "Antigravity", "bin", "agy") : null,
      programFilesX86 ? joinWin(programFilesX86, "Antigravity", "bin", "agy") : null,
      appData ? joinWin(appData, "npm", "agy") : null,
      pnpmHome ? joinWin(pnpmHome, "agy") : null,
      localAppData ? joinWin(localAppData, "pnpm", "agy") : null,
      bunInstall ? joinWin(bunInstall, "bin", "agy") : null,
      joinWin(home, ".bun", "bin", "agy"),
      scoop ? joinWin(scoop, "shims", "agy") : null,
      joinWin(home, "scoop", "shims", "agy"),
      voltaHome ? joinWin(voltaHome, "bin", "agy") : null,
      choco ? joinWin(choco, "bin", "agy") : null,
      "C:\\ProgramData\\chocolatey\\bin\\agy",
    );
  } else {
    raw.push(
      joinWin(home, ".local", "bin", command),
      appData ? joinWin(appData, "npm", command) : null,
      localAppData ? joinWin(localAppData, "pnpm", command) : null,
      joinWin(home, "scoop", "shims", command),
    );
  }

  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (!item) continue;
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function defaultBuiltinProviders(
  options: BuiltinCandidatePathOptions = {},
): AcpProviderDescriptor[] {
  return [
    {
      id: "opencode2",
      displayName: "OpenCode ACP",
      command: "opencode",
      args: ["acp"],
      candidatePaths: getBuiltinProviderCandidatePaths("opencode", options),
      coordinatorModeId: "gs-coordinator",
      readOnlySandboxLevel: "strict",
      readOnlyModeId: "gs-readonly-worker",
      preferredMcpTransport: "auto",
      failoverProfile: OPENCODE_FAILOVER_PROFILE,
      configureCoordinatorWorkspace: writeOpenCodeCoordinatorConfig,
      configureReadOnlyWorkerWorkspace: writeOpenCodeReadOnlyWorkerConfig,
    },
    {
      id: "antigravity",
      displayName: "Antigravity ACP",
      command: "agy",
      args: ["acp"],
      candidatePaths: getBuiltinProviderCandidatePaths("agy", options),
      readOnlySandboxLevel: "acp_permission_only",
      preferredMcpTransport: "stdio",
      supportsNativeImageGen: true,
      failoverProfile: ANTIGRAVITY_FAILOVER_PROFILE,
    },
  ];
}

const WINDOWS_NATIVE_EXTS = [".exe", ".com"] as const;
const WINDOWS_BATCH_EXTS = [".cmd", ".bat"] as const;
const WINDOWS_RUNNABLE_EXTS = new Set<string>([
  ...WINDOWS_NATIVE_EXTS,
  ...WINDOWS_BATCH_EXTS,
]);

function isWindowsRunnableExtension(ext: string): boolean {
  return WINDOWS_RUNNABLE_EXTS.has(ext.toLowerCase());
}

const PE_SUBSYSTEM_WINDOWS_GUI = 2;

/**
 * Inspects a Windows PE header (`MZ` -> `e_lfanew` -> `PE\0\0` -> OptionalHeader.Subsystem).
 * Returns:
 * - `{ isPe: false, subsystem: null }` if not a PE file (e.g. POSIX `#!/bin/sh` shim);
 * - `{ isPe: true, subsystem }` where `2` = Windows GUI desktop app and `3` = Windows CUI console CLI.
 */
function inspectPeHeader(filePath: string): { isPe: boolean; subsystem: number | null } {
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, "r");
    const dosHeader = Buffer.alloc(64);
    const dosRead = fs.readSync(fd, dosHeader, 0, 64, 0);
    if (dosRead < 2 || dosHeader[0] !== 0x4d || dosHeader[1] !== 0x5a) {
      return { isPe: false, subsystem: null };
    }
    if (dosRead < 64) {
      return { isPe: true, subsystem: null };
    }
    const peOffset = dosHeader.readUInt32LE(0x3c);
    if (peOffset < 0x40 || peOffset > 1024 * 1024) {
      return { isPe: true, subsystem: null };
    }
    const peBuf = Buffer.alloc(0x60);
    const peRead = fs.readSync(fd, peBuf, 0, peBuf.length, peOffset);
    if (
      peRead < 0x5e ||
      peBuf[0] !== 0x50 ||
      peBuf[1] !== 0x45 ||
      peBuf[2] !== 0x00 ||
      peBuf[3] !== 0x00
    ) {
      return { isPe: true, subsystem: null };
    }
    const optHeaderMagic = peBuf.readUInt16LE(24);
    // PE32 (0x10b) and PE32+ (0x20b) both store Subsystem at OptionalHeader + 68 (0x44) -> peBuf + 24 + 68 = 92 (0x5c)
    if (optHeaderMagic === 0x010b || optHeaderMagic === 0x020b) {
      return { isPe: true, subsystem: peBuf.readUInt16LE(24 + 68) };
    }
    return { isPe: true, subsystem: null };
  } catch {
    return { isPe: false, subsystem: null };
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
  }
}

function isPeBinary(filePath: string): boolean {
  const info = inspectPeHeader(filePath);
  return info.isPe && info.subsystem !== PE_SUBSYSTEM_WINDOWS_GUI;
}

function getWindowsExtensions(env: NodeJS.ProcessEnv): string[] {
  const raw = getEnvValueCaseInsensitive(env, "PATHEXT") ?? ".COM;.EXE;.BAT;.CMD";
  const parsed = raw
    .split(";")
    .map((e) => e.trim().toLowerCase())
    .filter((e) => isWindowsRunnableExtension(e));

  const nativeOrder: string[] = [];
  const batchOrder: string[] = [];
  for (const ext of parsed) {
    if ((WINDOWS_NATIVE_EXTS as readonly string[]).includes(ext)) {
      if (!nativeOrder.includes(ext)) nativeOrder.push(ext);
    } else if (!batchOrder.includes(ext)) {
      batchOrder.push(ext);
    }
  }
  for (const ext of WINDOWS_NATIVE_EXTS) {
    if (!nativeOrder.includes(ext)) nativeOrder.push(ext);
  }
  for (const ext of WINDOWS_BATCH_EXTS) {
    if (!batchOrder.includes(ext)) batchOrder.push(ext);
  }
  return [...nativeOrder, ...batchOrder];
}

function readScoopShimInfo(
  exePath: string,
): { targetPath: string; hasArgs: boolean } | null {
  const dir = path.dirname(exePath);
  const stem = path.basename(exePath, path.extname(exePath));
  const shimPath = path.join(dir, `${stem}.shim`);
  if (!fs.existsSync(shimPath)) {
    return null;
  }
  try {
    const content = fs.readFileSync(shimPath, "utf8");
    const pathMatch = /^\s*path\s*=\s*"?([^"\r\n]+)"?\s*$/im.exec(content);
    if (!pathMatch?.[1]) {
      return null;
    }
    const rawTarget = pathMatch[1].trim();
    const targetPath =
      path.isAbsolute(rawTarget) || /^[A-Za-z]:[\\/]/.test(rawTarget)
        ? rawTarget
        : path.resolve(dir, rawTarget);
    const argsMatch = /^\s*args\s*=\s*(.+)$/im.exec(content);
    const hasArgs = Boolean(argsMatch?.[1]?.trim().replace(/^""$/, ""));
    return { targetPath, hasArgs };
  } catch {
    return null;
  }
}

const BATCH_WRAPPER_RUNTIME_EXES = new Set([
  "node.exe",
  "cmd.exe",
  "powershell.exe",
  "pwsh.exe",
  "wscript.exe",
  "cscript.exe",
  "sh.exe",
  "bash.exe",
  "env.exe",
]);

const NPM_OPENCODE_NATIVE_EXE_RELS = [
  ["node_modules", "opencode-ai", "node_modules", "opencode-windows-x64", "bin", "opencode.exe"],
  ["node_modules", "opencode-ai", "node_modules", "opencode-windows-x64-avx2", "bin", "opencode.exe"],
  ["node_modules", "opencode-ai", "node_modules", "opencode-windows-x64-baseline", "bin", "opencode.exe"],
  ["node_modules", "opencode-ai", "node_modules", "opencode-windows-arm64", "bin", "opencode.exe"],
  ["node_modules", "@opencode", "cli", "node_modules", "opencode-windows-x64", "bin", "opencode.exe"],
  ["node_modules", "@opencode", "cli", "node_modules", "opencode-windows-x64-avx2", "bin", "opencode.exe"],
  ["node_modules", "@opencode", "cli", "node_modules", "opencode-windows-x64-baseline", "bin", "opencode.exe"],
  ["node_modules", "@opencode", "cli", "node_modules", "opencode-windows-arm64", "bin", "opencode.exe"],
  ["node_modules", "@opencode-ai", "cli", "node_modules", "opencode-windows-x64", "bin", "opencode.exe"],
  ["node_modules", "@opencode-ai", "cli", "node_modules", "opencode-windows-x64-avx2", "bin", "opencode.exe"],
  ["node_modules", "@opencode-ai", "cli", "node_modules", "opencode-windows-x64-baseline", "bin", "opencode.exe"],
  ["node_modules", "@opencode-ai", "cli", "node_modules", "opencode-windows-arm64", "bin", "opencode.exe"],
  ["node_modules", "opencode-windows-x64", "bin", "opencode.exe"],
  ["node_modules", "opencode-windows-x64-avx2", "bin", "opencode.exe"],
  ["node_modules", "opencode-windows-x64-baseline", "bin", "opencode.exe"],
  ["node_modules", "opencode-windows-arm64", "bin", "opencode.exe"],
  ["node_modules", "opencode-ai", "bin", "opencode.exe"],
  ["global", "5", "node_modules", "opencode-ai", "node_modules", "opencode-windows-x64", "bin", "opencode.exe"],
  ["global", "5", "node_modules", "opencode-ai", "node_modules", "opencode-windows-x64-avx2", "bin", "opencode.exe"],
  ["global", "5", "node_modules", "opencode-ai", "node_modules", "opencode-windows-x64-baseline", "bin", "opencode.exe"],
  ["global", "5", "node_modules", "opencode-ai", "node_modules", "opencode-windows-arm64", "bin", "opencode.exe"],
  ["global", "5", "node_modules", "opencode-windows-x64", "bin", "opencode.exe"],
  ["global", "5", "node_modules", "opencode-windows-x64-avx2", "bin", "opencode.exe"],
  ["global", "5", "node_modules", "opencode-windows-x64-baseline", "bin", "opencode.exe"],
  ["global", "5", "node_modules", "opencode-windows-arm64", "bin", "opencode.exe"],
  ["..", "install", "global", "node_modules", "opencode-ai", "node_modules", "opencode-windows-x64", "bin", "opencode.exe"],
  ["..", "install", "global", "node_modules", "opencode-ai", "node_modules", "opencode-windows-x64-avx2", "bin", "opencode.exe"],
  ["..", "install", "global", "node_modules", "opencode-ai", "node_modules", "opencode-windows-x64-baseline", "bin", "opencode.exe"],
  ["..", "install", "global", "node_modules", "opencode-ai", "node_modules", "opencode-windows-arm64", "bin", "opencode.exe"],
  ["..", "install", "global", "node_modules", "opencode-windows-x64", "bin", "opencode.exe"],
  ["..", "install", "global", "node_modules", "opencode-windows-x64-avx2", "bin", "opencode.exe"],
  ["..", "install", "global", "node_modules", "opencode-windows-x64-baseline", "bin", "opencode.exe"],
  ["..", "install", "global", "node_modules", "opencode-windows-arm64", "bin", "opencode.exe"],
] as const;

function inspectWindowsBatchShim(
  batchPath: string,
): { rejected: boolean; unwrappedExe: string | null } {
  let content = "";
  let fd: number | null = null;
  try {
    fd = fs.openSync(batchPath, "r");
    const buf = Buffer.alloc(8192);
    const read = fs.readSync(fd, buf, 0, buf.length, 0);
    content = buf.subarray(0, read).toString("utf8");
  } catch {
    return { rejected: false, unwrappedExe: null };
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
  }

  // Reject batch wrappers that explicitly launch detached visible windows via `start` or `Start-Process`
  if (
    /^\s*(?:call\s+)?start\b/im.test(content) ||
    /\bcmd(?:\.exe)?\s+[^\r\n]*\/c\s+start\b/i.test(content)
  ) {
    return { rejected: true, unwrappedExe: null };
  }
  for (const line of content.split(/\r?\n/)) {
    if (
      /\bstart-process\b/i.test(line) &&
      !/-nonewwindow\b/i.test(line) &&
      !/-windowstyle\s+["']?hidden\b/i.test(line)
    ) {
      return { rejected: true, unwrappedExe: null };
    }
  }

  const batchDir = path.dirname(batchPath);
  const directExeRefs: string[] = [];
  const dp0ExeRe = /(?:%~dp0|%dp0%)[\\/]*([^"'\r\n]+?\.exe)/gi;
  let m: RegExpExecArray | null;
  while ((m = dp0ExeRe.exec(content)) !== null) {
    if (m[1]) {
      const rel = m[1].replace(/[\\/]+/g, path.sep);
      const baseName = path.basename(rel).toLowerCase();
      if (BATCH_WRAPPER_RUNTIME_EXES.has(baseName)) {
        continue;
      }
      directExeRefs.push(path.join(batchDir, rel));
    }
  }
  for (const exeRef of directExeRefs) {
    if (!fs.existsSync(exeRef)) continue;
    const pe = inspectPeHeader(exeRef);
    if (pe.isPe && pe.subsystem === PE_SUBSYSTEM_WINDOWS_GUI) {
      return { rejected: true, unwrappedExe: null };
    }
    if (pe.isPe && pe.subsystem !== PE_SUBSYSTEM_WINDOWS_GUI) {
      return { rejected: false, unwrappedExe: exeRef };
    }
  }

  const stem = path.basename(batchPath, path.extname(batchPath)).toLowerCase();
  if (stem === "opencode") {
    for (const relSegs of NPM_OPENCODE_NATIVE_EXE_RELS) {
      const candidate = path.join(batchDir, ...relSegs);
      if (!fs.existsSync(candidate)) continue;
      try {
        const stat = fs.statSync(candidate);
        if (!stat.isFile() || stat.size === 0) continue;
        const pe = inspectPeHeader(candidate);
        if (pe.isPe && pe.subsystem !== PE_SUBSYSTEM_WINDOWS_GUI) {
          return { rejected: false, unwrappedExe: candidate };
        }
      } catch {
        continue;
      }
    }
  }

  return { rejected: false, unwrappedExe: null };
}

function isExecutable(filePath: string, isWin = process.platform === "win32"): boolean {
  try {
    if (!isWin) {
      fs.accessSync(filePath, fs.constants.X_OK);
      return fs.statSync(filePath).isFile();
    }
    fs.accessSync(filePath, fs.constants.F_OK);
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) {
      return false;
    }
    const ext = path.extname(filePath).toLowerCase();
    if (ext === ".exe") {
      // Reject 0-byte / non-MZ App Execution Aliases (WindowsApps) and GUI desktop executables
      // (IMAGE_SUBSYSTEM_WINDOWS_GUI = 2) so probing never launches GUI windows.
      if (stat.size === 0) {
        return false;
      }
      const pe = inspectPeHeader(filePath);
      if (!pe.isPe || pe.subsystem === PE_SUBSYSTEM_WINDOWS_GUI) {
        return false;
      }
      const shim = readScoopShimInfo(filePath);
      if (shim && fs.existsSync(shim.targetPath)) {
        const targetPe = inspectPeHeader(shim.targetPath);
        if (targetPe.isPe && targetPe.subsystem === PE_SUBSYSTEM_WINDOWS_GUI) {
          return false;
        }
      }
      return true;
    }
    if (isWindowsRunnableExtension(ext)) {
      return true;
    }
    if (ext === "") {
      // Only allow extensionless files on Windows if they are genuine non-GUI PE ("MZ") binaries,
      // skipping POSIX `#!/bin/sh` shims created by npm/pnpm/Antigravity.
      return isPeBinary(filePath);
    }
    return false;
  } catch {
    return false;
  }
}

function unwrapWindowsRunnableCandidate(candidatePath: string): string | null {
  const ext = path.extname(candidatePath).toLowerCase();
  if (ext === ".cmd" || ext === ".bat") {
    const inspected = inspectWindowsBatchShim(candidatePath);
    if (inspected.rejected) {
      return null;
    }
    return inspected.unwrappedExe ?? candidatePath;
  }
  if (ext === ".exe") {
    const shim = readScoopShimInfo(candidatePath);
    if (shim && !shim.hasArgs && fs.existsSync(shim.targetPath)) {
      try {
        const st = fs.statSync(shim.targetPath);
        if (st.isFile() && st.size > 0) {
          const targetPe = inspectPeHeader(shim.targetPath);
          if (targetPe.isPe && targetPe.subsystem !== PE_SUBSYSTEM_WINDOWS_GUI) {
            return shim.targetPath;
          }
        }
      } catch {
        // fall through to shim exe
      }
    }
  }
  return candidatePath;
}

function resolveCandidateWithWinExts(
  basePath: string,
  isWin: boolean,
  winExts: readonly string[],
): string | null {
  if (!isWin) {
    return isExecutable(basePath, false) ? basePath : null;
  }
  const ext = path.extname(basePath).toLowerCase();
  if (isWindowsRunnableExtension(ext)) {
    return isExecutable(basePath, true)
      ? unwrapWindowsRunnableCandidate(basePath)
      : null;
  }
  if (ext !== "") {
    return null;
  }
  for (const winExt of winExts) {
    const lowerCandidate = `${basePath}${winExt}`;
    if (isExecutable(lowerCandidate, true)) {
      const unwrapped = unwrapWindowsRunnableCandidate(lowerCandidate);
      if (unwrapped) return unwrapped;
    }
    if (process.platform !== "win32") {
      const upperCandidate = `${basePath}${winExt.toUpperCase()}`;
      if (isExecutable(upperCandidate, true)) {
        const unwrapped = unwrapWindowsRunnableCandidate(upperCandidate);
        if (unwrapped) return unwrapped;
      }
    }
  }
  if (isExecutable(basePath, true)) {
    return basePath;
  }
  return null;
}

function runWindowsWhereFallback(command: string): string[] {
  if (process.platform !== "win32") {
    return [];
  }
  try {
    const out = execFileSync("where.exe", [command], {
      encoding: "utf8",
      timeout: 2000,
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return out.split(/\r?\n/);
  } catch {
    return [];
  }
}

function rankWindowsExecutableTier(filePath: string): number {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".exe") return 0;
  if (ext === ".com") return 1;
  if (ext === ".cmd") return 2;
  if (ext === ".bat") return 3;
  return 4;
}

export interface ResolveExecutableOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  pathDelimiter?: string;
  whereFallback?: (command: string) => string[];
}

export function resolveExecutablePath(
  command: string,
  candidatePaths: string[] = [],
  pathEnv?: string,
  options: ResolveExecutableOptions = {},
): string | null {
  const platform = options.platform ?? process.platform;
  const isWin = platform === "win32";
  const env = options.env ?? process.env;
  const winExts = isWin ? getWindowsExtensions(env) : [];
  const trimmedCmd = command.trim().replace(/^"+|"+$/g, "");
  if (!trimmedCmd) {
    return null;
  }

  const isPathLike =
    path.isAbsolute(trimmedCmd) ||
    /^[A-Za-z]:[\\/]/.test(trimmedCmd) ||
    trimmedCmd.includes("/") ||
    trimmedCmd.includes("\\");
  if (isPathLike) {
    return resolveCandidateWithWinExts(trimmedCmd, isWin, winExts);
  }

  const rawPath =
    pathEnv !== undefined
      ? pathEnv
      : (getEnvValueCaseInsensitive(env, "PATH") ?? "");
  const delimiter = options.pathDelimiter ?? (isWin ? ";" : path.delimiter);
  const pathDirs = rawPath
    .split(delimiter)
    .map((d) => d.trim().replace(/^"+|"+$/g, "").trim())
    .filter(Boolean);

  for (const dir of pathDirs) {
    const match = resolveCandidateWithWinExts(
      path.join(dir, trimmedCmd),
      isWin,
      winExts,
    );
    if (match) {
      return match;
    }
  }

  for (const candidate of candidatePaths) {
    const cleaned = candidate.trim().replace(/^"+|"+$/g, "");
    if (!cleaned) continue;
    const match = resolveCandidateWithWinExts(cleaned, isWin, winExts);
    if (match) {
      return match;
    }
  }

  if (isWin) {
    const whereLines = options.whereFallback
      ? options.whereFallback(trimmedCmd)
      : runWindowsWhereFallback(trimmedCmd);
    const runnableHits = whereLines
      .map((line) => line.trim().replace(/^"+|"+$/g, ""))
      .filter((line) => line.length > 0 && isExecutable(line, true))
      .map((line) => unwrapWindowsRunnableCandidate(line))
      .filter((line): line is string => Boolean(line));
    if (runnableHits.length > 0) {
      runnableHits.sort(
        (a, b) => rankWindowsExecutableTier(a) - rankWindowsExecutableTier(b),
      );
      return runnableHits[0]!;
    }
  }

  return null;
}

export function shouldDeferLiveAcpProbeOnPassiveDiscovery(
  opts: {
    explicit?: boolean;
    platform?: NodeJS.Platform;
    env?: NodeJS.ProcessEnv;
  } = {},
): boolean {
  if (opts.explicit !== undefined) {
    return Boolean(opts.explicit);
  }
  const platform = opts.platform ?? process.platform;
  const env = opts.env ?? process.env;
  if (platform === "win32") {
    return (
      env.STUDIO_ENABLE_PASSIVE_ACP_PROBE !== "1" &&
      env.STUDIO_ENABLE_STARTUP_WARMUP !== "1"
    );
  }
  return env.STUDIO_DEFER_PASSIVE_ACP_PROBE === "1";
}

export interface AcpProviderRegistryOptions {
  skipDefaultBuiltins?: boolean;
  cacheTtlMs?: number;
  failureCacheTtlMs?: number;
  maxFailureBackoffMs?: number;
  now?: () => number;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
}

/**
 * Extensible ACP provider registry with binary resolution, capability auto-discovery,
 * TTL caching, exponential failure backoff, and runtime registration for future CLIs.
 */
export class AcpProviderRegistry {
  private readonly descriptors = new Map<string, AcpProviderDescriptor>();
  private readonly capabilityDiscoveryHooks = new Set<ProviderCapabilityDiscoveryHook>();
  private readonly cacheTtlMs: number;
  private readonly failureCacheTtlMs: number;
  private readonly maxFailureBackoffMs: number;
  private readonly nowFn: () => number;
  private readonly platform: NodeJS.Platform;
  private readonly env: NodeJS.ProcessEnv;
  private readonly homeDir?: string;
  private readonly degradedModelProbeIds = new Set<string>();
  private readonly lastLiveDiscoveryById = new Map<string, DiscoveredProviderInfo>();
  private consecutiveFailureCount = 0;
  private cachedAt = 0;
  private cacheExpiresAt = 0;
  private cachedList: DiscoveredProviderInfo[] | null = null;
  private cachedListIsLive = false;
  private inFlightDiscover: Promise<DiscoveredProviderInfo[]> | null = null;

  constructor(options: AcpProviderRegistryOptions = {}) {
    this.platform = options.platform ?? process.platform;
    this.cacheTtlMs = options.cacheTtlMs ?? 300_000;
    this.failureCacheTtlMs =
      options.failureCacheTtlMs ?? (this.platform === "win32" ? 30_000 : 15_000);
    this.maxFailureBackoffMs = options.maxFailureBackoffMs ?? 15 * 60_000;
    this.nowFn = options.now ?? (() => Date.now());
    this.env = options.env ?? process.env;
    this.homeDir = options.homeDir;
    if (!options.skipDefaultBuiltins) {
      for (const desc of defaultBuiltinProviders({
        platform: this.platform,
        env: this.env,
        homeDir: options.homeDir,
      })) {
        this.registerProvider(desc);
      }
    }
  }

  registerProvider(descriptor: AcpProviderDescriptor): void {
    this.descriptors.set(descriptor.id, descriptor);
    this.cachedList = null;
    this.cachedListIsLive = false;
    this.cachedAt = 0;
    this.cacheExpiresAt = 0;
    this.degradedModelProbeIds.delete(descriptor.id);
    this.lastLiveDiscoveryById.delete(descriptor.id);
  }

  unregisterProvider(id: string): boolean {
    const removed = this.descriptors.delete(id);
    if (removed) {
      this.cachedList = null;
      this.cachedListIsLive = false;
      this.cachedAt = 0;
      this.cacheExpiresAt = 0;
      this.degradedModelProbeIds.delete(id);
      this.lastLiveDiscoveryById.delete(id);
    }
    return removed;
  }

  /** 注册运行时 Provider 能力探测钩子（注册/注销会自动失效探测缓存） */
  registerCapabilityDiscoveryHook(
    hook: ProviderCapabilityDiscoveryHook,
  ): () => void {
    this.capabilityDiscoveryHooks.add(hook);
    this.cachedList = null;
    this.cachedListIsLive = false;
    this.cachedAt = 0;
    this.cacheExpiresAt = 0;
    return () => {
      if (this.capabilityDiscoveryHooks.delete(hook)) {
        this.cachedList = null;
        this.cachedListIsLive = false;
        this.cachedAt = 0;
        this.cacheExpiresAt = 0;
      }
    };
  }

  private pathsMatch(
    a: string | null | undefined,
    b: string | null | undefined,
  ): boolean {
    if (!a || !b) return false;
    return this.platform === "win32"
      ? a.toLowerCase() === b.toLowerCase()
      : a === b;
  }

  /**
   * Backfills live provider metadata (version/models/capabilities) learned during an
   * on-demand real ACP session so passive status reads stay rich without spawning probes.
   */
  recordLiveDiscovery(
    providerId: string,
    live: {
      resolvedPath?: string | null;
      version?: string | null;
      supportsHttpMcp?: boolean;
      supportsImagePrompt?: boolean;
      supportsEffort?: boolean;
      thoughtConfigOptionId?: string | null;
      defaultModelId?: string | null;
      modes?: string[];
      models?: DiscoveredProviderModel[];
    },
  ): void {
    const desc = this.descriptors.get(providerId);
    if (!desc) return;
    const prev = this.lastLiveDiscoveryById.get(providerId);
    const sameBin =
      !prev ||
      !live.resolvedPath ||
      !prev.resolvedPath ||
      this.pathsMatch(prev.resolvedPath, live.resolvedPath);
    const base = sameBin ? prev : undefined;
    const resolvedPath =
      live.resolvedPath ?? base?.resolvedPath ?? this.resolveProviderBinary(desc);
    const models =
      live.models && live.models.length > 0 ? live.models : base?.models;
    const modes =
      live.modes && live.modes.length > 0 ? live.modes : base?.modes;
    const supportsHttpMcp =
      live.supportsHttpMcp ??
      base?.supportsHttpMcp ??
      desc.preferredMcpTransport === "http";
    const supportsImagePrompt =
      live.supportsImagePrompt ?? base?.supportsImagePrompt;
    const supportsEffort =
      live.supportsEffort ??
      base?.supportsEffort ??
      (models?.some((m) => (m.supportedEfforts?.length ?? 0) > 0)
        ? true
        : undefined);
    const thoughtConfigOptionId =
      live.thoughtConfigOptionId !== undefined
        ? live.thoughtConfigOptionId
        : base?.thoughtConfigOptionId;
    const defaultModelId =
      live.defaultModelId ?? base?.defaultModelId ?? null;
    const version = live.version ?? base?.version ?? null;
    const hookCaps = resolvedPath
      ? this.runCapabilityDiscoveryHooks({
          descriptor: desc,
          resolvedPath,
          init: {
            supportsImagePrompt,
            supportsNativeImageGen: desc.supportsNativeImageGen,
          },
          models,
        })
      : [];
    const merged: DiscoveredProviderInfo = {
      id: desc.id,
      displayName: desc.displayName,
      available: true,
      resolvedPath: resolvedPath ?? null,
      version,
      supportsHttpMcp,
      supportsStdioMcp: true,
      ...(supportsImagePrompt !== undefined ? { supportsImagePrompt } : {}),
      capabilities: deriveProviderCapabilities({
        id: desc.id,
        supportsHttpMcp,
        supportsStdioMcp: true,
        supportsImagePrompt,
        supportsEffort,
        supportsNativeImageGen: desc.supportsNativeImageGen,
        models,
        descriptor:
          hookCaps.length > 0
            ? {
                ...desc,
                extraCapabilities: [
                  ...(desc.extraCapabilities ?? []),
                  ...hookCaps,
                ],
              }
            : desc,
      }),
      ...(modes !== undefined ? { modes } : {}),
      defaultModelId,
      ...(thoughtConfigOptionId !== undefined ? { thoughtConfigOptionId } : {}),
      ...(supportsEffort !== undefined ? { supportsEffort } : {}),
      ...(models !== undefined ? { models } : {}),
    };
    this.lastLiveDiscoveryById.set(providerId, merged);
    if (this.cachedList) {
      const idx = this.cachedList.findIndex((p) => p.id === providerId);
      if (idx >= 0) {
        const next = this.cachedList.slice();
        next[idx] = merged;
        this.cachedList = next;
      }
    }
  }

  private runCapabilityDiscoveryHooks(ctx: {
    descriptor: AcpProviderDescriptor;
    resolvedPath: string;
    init?: {
      supportsImagePrompt?: boolean;
      supportsNativeImageGen?: boolean;
      raw?: Record<string, unknown>;
    };
    models?: ReadonlyArray<DiscoveredProviderModel>;
  }): ProviderCapabilityId[] {
    if (this.capabilityDiscoveryHooks.size === 0) return [];
    const extra = new Set<ProviderCapabilityId>();
    for (const hook of this.capabilityDiscoveryHooks) {
      try {
        const res = hook(ctx);
        if (Array.isArray(res)) {
          for (const cap of res) {
            extra.add(cap);
          }
        }
      } catch {
        // 单个探测钩子异常不得阻断其他 CLI 能力探测
      }
    }
    return Array.from(extra);
  }

  getOpenCodeAuthContext(): PreferredModelSelectionContext {
    const detected = detectOpenCodeLocalAuthAndConfig({
      platform: this.platform,
      env: this.env,
      homeDir: this.homeDir,
    });
    return {
      providerId: "opencode2",
      authenticatedProviders: detected.authenticatedProviders,
      userConfiguredModel: detected.userConfiguredModel,
    };
  }

  resolveProviderBinary(desc: AcpProviderDescriptor): string | null {
    return resolveExecutablePath(desc.command, desc.candidatePaths, undefined, {
      platform: this.platform,
      env: this.env,
    });
  }

  getProvider(id: string): AcpProviderDescriptor | null {
    return this.descriptors.get(id) ?? null;
  }

  listDescriptors(): AcpProviderDescriptor[] {
    return Array.from(this.descriptors.values());
  }

  /**
   * Synchronous non-blocking provider lookup for coordinator/worker hot paths.
   * Returns cached provider metadata immediately and refreshes asynchronously if missing/stale.
   */
  getCachedProviders(
    options: { triggerBackgroundRefresh?: boolean } = {},
  ): DiscoveredProviderInfo[] | null {
    const shouldRefresh = options.triggerBackgroundRefresh !== false;
    if (this.cachedList) {
      if (shouldRefresh && this.nowFn() >= this.cacheExpiresAt) {
        void this.discoverAll({ forceRefresh: false }).catch(() => undefined);
      }
      return this.cachedList;
    }
    if (shouldRefresh) {
      void this.discoverAll({ forceRefresh: false }).catch(() => undefined);
    }
    return null;
  }

  async discoverAll(
    options: { forceRefresh?: boolean; skipLiveProbe?: boolean; probeModels?: boolean } = {},
  ): Promise<DiscoveredProviderInfo[]> {
    const now = this.nowFn();
    if (options.forceRefresh) {
      this.consecutiveFailureCount = 0;
    }
    if (
      !options.forceRefresh &&
      this.cachedList &&
      now < this.cacheExpiresAt &&
      (options.skipLiveProbe === true || this.cachedListIsLive)
    ) {
      return this.cachedList;
    }

    const probeModels = options.probeModels ?? !options.skipLiveProbe;
    const canDeduplicate =
      !options.forceRefresh && !options.skipLiveProbe && probeModels;
    if (canDeduplicate && this.inFlightDiscover) {
      return this.inFlightDiscover;
    }

    const descriptors = this.listDescriptors();
    const runDiscover = Promise.all(
      descriptors.map((desc) =>
        this.probeOne(desc, {
          skipLiveProbe: options.skipLiveProbe === true,
          probeModels,
        }),
      ),
    ).then((results) => {
      const hasProbeFailure =
        results.some((r) => r.resolvedPath !== null && !r.available) ||
        (probeModels &&
          results.some(
            (r) => r.available && this.degradedModelProbeIds.has(r.id),
          ));
      const allUnavailable = results.every((r) => !r.available);
      const useShortTtl = allUnavailable || hasProbeFailure;

      let nextTtlMs = this.cacheTtlMs;
      if (useShortTtl) {
        this.consecutiveFailureCount += 1;
        // Exponential backoff (1x -> 4x -> 16x -> capped at maxFailureBackoffMs) so 10s UI polling
        // never triggers repeated CLI probe storms on broken/uninstalled providers.
        const multiplier = Math.pow(4, Math.max(0, this.consecutiveFailureCount - 1));
        nextTtlMs = Math.min(
          this.maxFailureBackoffMs,
          Math.max(this.failureCacheTtlMs, Math.round(this.failureCacheTtlMs * multiplier)),
        );
      } else {
        this.consecutiveFailureCount = 0;
      }

      const completedAt = this.nowFn();
      if (options.skipLiveProbe !== true) {
        for (const item of results) {
          if (item.available) {
            this.lastLiveDiscoveryById.set(item.id, item);
          }
        }
        this.cachedAt = completedAt;
        this.cacheExpiresAt = this.cachedAt + nextTtlMs;
        this.cachedList = results;
        this.cachedListIsLive = true;
      } else if (!this.cachedListIsLive || completedAt >= this.cacheExpiresAt) {
        this.cachedAt = completedAt;
        this.cacheExpiresAt = this.cachedAt + nextTtlMs;
        this.cachedList = results;
        this.cachedListIsLive = false;
      }
      return results;
    });

    if (!canDeduplicate) {
      return runDiscover;
    }

    const tracked = runDiscover.finally(() => {
      if (this.inFlightDiscover === tracked) {
        this.inFlightDiscover = null;
      }
    });
    this.inFlightDiscover = tracked;
    return tracked;
  }

  private async probeOne(
    desc: AcpProviderDescriptor,
    opts: { skipLiveProbe: boolean; probeModels: boolean },
  ): Promise<DiscoveredProviderInfo> {
    this.degradedModelProbeIds.delete(desc.id);
    const resolvedPath = this.resolveProviderBinary(desc);
    if (!resolvedPath) {
      return {
        id: desc.id,
        displayName: desc.displayName,
        available: false,
        resolvedPath: null,
        version: null,
        supportsHttpMcp: false,
        supportsStdioMcp: true,
        error: `Executable '${desc.command}' not found`,
      };
    }

    if (opts.skipLiveProbe) {
      const remembered = this.lastLiveDiscoveryById.get(desc.id);
      const hasRemembered =
        remembered &&
        remembered.available &&
        this.pathsMatch(remembered.resolvedPath, resolvedPath);
      const supportsHttpMcp = hasRemembered
        ? remembered.supportsHttpMcp
        : desc.preferredMcpTransport === "http";
      const supportsImagePrompt = hasRemembered
        ? remembered.supportsImagePrompt
        : undefined;
      const supportsEffort = hasRemembered
        ? remembered.supportsEffort
        : undefined;
      const models = hasRemembered ? remembered.models : undefined;
      const modes = hasRemembered ? remembered.modes : undefined;
      const version = hasRemembered ? (remembered.version ?? null) : null;
      const defaultModelId = hasRemembered
        ? (remembered.defaultModelId ?? null)
        : undefined;
      const thoughtConfigOptionId = hasRemembered
        ? remembered.thoughtConfigOptionId
        : undefined;
      const hookCaps = this.runCapabilityDiscoveryHooks({
        descriptor: desc,
        resolvedPath,
        ...(hasRemembered
          ? {
              init: {
                supportsImagePrompt,
                supportsNativeImageGen: desc.supportsNativeImageGen,
              },
            }
          : {}),
        models,
      });
      return {
        id: desc.id,
        displayName: desc.displayName,
        available: true,
        resolvedPath,
        version,
        supportsHttpMcp,
        supportsStdioMcp: true,
        ...(supportsImagePrompt !== undefined ? { supportsImagePrompt } : {}),
        capabilities: deriveProviderCapabilities({
          id: desc.id,
          supportsHttpMcp,
          supportsStdioMcp: true,
          supportsImagePrompt,
          supportsEffort,
          supportsNativeImageGen: desc.supportsNativeImageGen,
          models,
          descriptor:
            hookCaps.length > 0
              ? {
                  ...desc,
                  extraCapabilities: [
                    ...(desc.extraCapabilities ?? []),
                    ...hookCaps,
                  ],
                }
              : desc,
        }),
        ...(modes !== undefined ? { modes } : {}),
        ...(defaultModelId !== undefined ? { defaultModelId } : {}),
        ...(thoughtConfigOptionId !== undefined ? { thoughtConfigOptionId } : {}),
        ...(supportsEffort !== undefined ? { supportsEffort } : {}),
        ...(models !== undefined ? { models } : {}),
      };
    }

    const tempRoot = fs.existsSync(os.tmpdir()) ? os.tmpdir() : process.cwd();
    const initTimeoutMs = resolveAcpInitializeTimeoutMs({
      explicitMs: desc.probeTimeoutMs ?? desc.initializeTimeoutMs,
      platform: this.platform,
      env: this.env,
    });
    const sessionTimeoutMs = resolveAcpSessionTimeoutMs({
      explicitMs: desc.probeTimeoutMs,
      platform: this.platform,
      env: this.env,
    });
    let probeWorkDir: string | null = null;
    let probeXdgDir: string | null = null;
    let client: AcpClient | null = null;

    try {
      try {
        probeWorkDir = fs.mkdtempSync(path.join(tempRoot, "gs-acp-probe-cwd-"));
      } catch {
        probeWorkDir = null;
      }
      const cwd = probeWorkDir ?? tempRoot;

      let probeExtraEnv = desc.extraEnv;
      if (desc.id === "opencode2") {
        try {
          probeXdgDir = fs.mkdtempSync(path.join(tempRoot, "gs-oc-probe-xdg-"));
          const xdgOpenCode = path.join(probeXdgDir, "opencode");
          fs.mkdirSync(xdgOpenCode, { recursive: true });
          const isolatedConfigPath = path.join(xdgOpenCode, "opencode.json");
          const userProviders = extractUserOpenCodeProviderConfig({
            platform: this.platform,
            env: this.env,
            homeDir: this.homeDir,
          });
          const isolatedConfigJson = JSON.stringify({
            plugin: [],
            plugins: [],
            lsp: false,
            mcp: {},
            ...(userProviders ? { provider: userProviders } : {}),
          });
          fs.writeFileSync(isolatedConfigPath, isolatedConfigJson, "utf8");
          probeExtraEnv = {
            ...desc.extraEnv,
            XDG_CONFIG_HOME: probeXdgDir,
            OPENCODE_CONFIG: isolatedConfigPath,
            OPENCODE_CONFIG_CONTENT: isolatedConfigJson,
            OPENCODE_DISABLE_PROJECT_CONFIG: "true",
            OPENCODE_DISABLE_DEFAULT_PLUGINS: "true",
            OPENCODE_DISABLE_LSP_DOWNLOAD: "true",
            OPENCODE_DISABLE_AUTOUPDATE: "true",
          };
        } catch {
          probeXdgDir = null;
        }
      }

      client = new AcpClient({
        command: resolvedPath,
        args: desc.args,
        cwd,
        sandboxPolicy: COORDINATOR_SANDBOX_POLICY,
        extraEnv: probeExtraEnv,
        defaultRequestTimeoutMs: initTimeoutMs,
      });

      const init = await client.initialize(initTimeoutMs);
      let models: DiscoveredProviderModel[] | undefined;
      let modes: string[] | undefined;
      let defaultModelId: string | null = null;
      let thoughtConfigOptionId: string | null | undefined;
      let supportsEffort: boolean | undefined;

      if (opts.probeModels) {
        try {
          const sess = await client.newSession(
            { cwd, mcpServers: [] },
            sessionTimeoutMs,
          );
          const extracted = extractSessionModels(sess);
          if (extracted.models.length > 0) {
            models = extracted.models;
          }
          thoughtConfigOptionId = extracted.thoughtConfigOptionId ?? undefined;

          const shouldProbeEfforts = Boolean(
            extracted.configOptionId &&
              models &&
              models.length > 0 &&
              (extracted.thoughtConfigOptionId !== null ||
                desc.id === "opencode2" ||
                desc.id === "antigravity"),
          );

          if (shouldProbeEfforts && models && extracted.configOptionId) {
            const deadline = this.nowFn() + 3_000;
            const initialModelId = extracted.currentModelId;
            for (const model of models.slice(0, 80)) {
              if (this.nowFn() >= deadline) break;
              let thoughtCfg =
                model.id === initialModelId
                  ? extracted.initialThoughtLevel
                  : null;
              if (model.id !== initialModelId) {
                try {
                  const updatedOpts = await client.setConfigOption(
                    sess.sessionId,
                    extracted.configOptionId,
                    model.id,
                    1_200,
                  );
                  if (updatedOpts.length === 0) {
                    // 子进程未返回 configOptions，保留静态兜底并终止继续扫描
                    break;
                  }
                  thoughtCfg = extractThoughtLevelConfig(updatedOpts);
                } catch {
                  // 首个超时或不支持切换时立即降级中止，不影响可用性判定
                  break;
                }
              }
              if (thoughtCfg && thoughtCfg.options.length > 0) {
                model.effortConfigId = thoughtCfg.configOptionId;
                model.defaultEffort = thoughtCfg.defaultEffort;
                model.supportedEfforts = thoughtCfg.options;
                if (!thoughtConfigOptionId) {
                  thoughtConfigOptionId = thoughtCfg.configOptionId;
                }
              } else {
                // 明确返回不含 thought_level：清除静态兜底，标记为无档位模型
                delete model.effortConfigId;
                delete model.defaultEffort;
                delete model.supportedEfforts;
              }
            }
          }

          if (models?.some((m) => (m.supportedEfforts?.length ?? 0) > 0)) {
            supportsEffort = true;
          }

          const preferredDefault = pickPreferredSubscriptionModel(
            extracted.currentModelId ?? undefined,
            extracted.models.map((m) => ({ value: m.id, name: m.name })),
            desc.id === "opencode2"
              ? this.getOpenCodeAuthContext()
              : { providerId: desc.id },
          );
          defaultModelId = preferredDefault ?? extracted.currentModelId ?? null;
          const modeOpt = sess.configOptions.find(
            (c) => c.id === "mode" || c.category === "mode",
          );
          if (modeOpt?.options) {
            modes = modeOpt.options
              .map((o) => o.value)
              .filter((v): v is string => typeof v === "string");
          }
        } catch {
          // initialize() already succeeded so ACP is ready; only optional model discovery degraded
          this.degradedModelProbeIds.add(desc.id);
        }
      }

      if (models && models.length > 0) {
        models = annotateProviderModelsAuthStatus(
          desc.id,
          models,
          desc.id === "opencode2" ? this.getOpenCodeAuthContext() : undefined,
        );
      }
      const hookCaps = this.runCapabilityDiscoveryHooks({
        descriptor: desc,
        resolvedPath,
        init: {
          supportsImagePrompt: init.supportsImagePrompt,
          supportsNativeImageGen: init.supportsNativeImageGen,
          raw: init.raw,
        },
        models,
      });
      return {
        id: desc.id,
        displayName: desc.displayName,
        available: true,
        resolvedPath,
        version: init.agentInfo?.version ?? null,
        supportsHttpMcp: init.supportsHttpMcp,
        supportsStdioMcp: true,
        supportsImagePrompt: init.supportsImagePrompt,
        readOnlySandboxLevel: resolveProviderReadOnlySandboxLevel(desc),
        capabilities: deriveProviderCapabilities({
          id: desc.id,
          supportsHttpMcp: init.supportsHttpMcp,
          supportsStdioMcp: true,
          supportsImagePrompt: init.supportsImagePrompt,
          supportsEffort,
          supportsNativeImageGen: init.supportsNativeImageGen,
          supportsNativeVideoGen: init.supportsNativeVideoGen,
          models,
          descriptor:
            hookCaps.length > 0
              ? {
                  ...desc,
                  extraCapabilities: [
                    ...(desc.extraCapabilities ?? []),
                    ...hookCaps,
                  ],
                }
              : desc,
        }),
        modes,
        defaultModelId,
        ...(thoughtConfigOptionId !== undefined ? { thoughtConfigOptionId } : {}),
        ...(supportsEffort !== undefined ? { supportsEffort } : {}),
        models,
      };
    } catch (err) {
      return {
        id: desc.id,
        displayName: desc.displayName,
        available: false,
        resolvedPath,
        version: null,
        supportsHttpMcp: false,
        supportsStdioMcp: false,
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      if (client) {
        await client.close().catch(() => undefined);
      }
      if (probeXdgDir) {
        try {
          fs.rmSync(probeXdgDir, { recursive: true, force: true });
        } catch {}
      }
      if (probeWorkDir) {
        try {
          fs.rmSync(probeWorkDir, { recursive: true, force: true });
        } catch {}
      }
    }
  }
}
