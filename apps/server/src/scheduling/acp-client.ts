import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { redactSensitiveText, redactSensitiveUnknown } from "@gamestudio/protocol";
import {
  killWindowsProcessTree,
  resolvePlatformSpawnSpec,
} from "./process-spawn.js";
import type { PromptImageInput, SandboxPolicy } from "./runtime-driver.js";

/**
 * Structured JSON-RPC error returned by an ACP subprocess.
 * Preserves numeric `code` and recursively redacted `data` so callers
 * (e.g. auth/quota classifiers) never lose `-32000` diagnostic payloads.
 */
export class AcpRpcError extends Error {
  readonly code: number;
  readonly data?: unknown;

  constructor(code: number, message: string, data?: unknown) {
    const safeMsg = redactSensitiveText(message);
    super(`ACP error (${code}): ${safeMsg}`);
    this.name = "AcpRpcError";
    this.code = code;
    if (data !== undefined) {
      this.data = redactSensitiveUnknown(data);
    }
  }
}

export const DEFAULT_ACP_INITIALIZE_TIMEOUT_MS_POSIX = 15_000;
export const DEFAULT_ACP_INITIALIZE_TIMEOUT_MS_WIN32 = 25_000;
export const DEFAULT_ACP_SESSION_TIMEOUT_MS_POSIX = 20_000;
export const DEFAULT_ACP_SESSION_TIMEOUT_MS_WIN32 = 30_000;
export const DEFAULT_ACP_MAX_PROMPT_CHARS = 2 * 1024 * 1024;
const MIN_ACP_ENV_TIMEOUT_MS = 1_000;
const MAX_ACP_ENV_TIMEOUT_MS = 180_000;

export function resolveAcpMaxPromptChars(opts?: {
  explicitChars?: number;
  env?: NodeJS.ProcessEnv;
}): number {
  if (
    typeof opts?.explicitChars === "number" &&
    Number.isFinite(opts.explicitChars) &&
    opts.explicitChars > 0
  ) {
    return Math.max(64, Math.floor(opts.explicitChars));
  }
  const raw = (opts?.env ?? process.env).STUDIO_ACP_MAX_PROMPT_CHARS;
  if (raw?.trim()) {
    const parsed = Number(raw.trim());
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.max(1_024, Math.floor(parsed));
    }
  }
  return DEFAULT_ACP_MAX_PROMPT_CHARS;
}

function parseEnvTimeoutMs(raw: string | undefined): number | null {
  if (!raw?.trim()) return null;
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.max(MIN_ACP_ENV_TIMEOUT_MS, Math.min(MAX_ACP_ENV_TIMEOUT_MS, Math.round(parsed)));
}

export function resolveAcpInitializeTimeoutMs(opts?: {
  explicitMs?: number;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
}): number {
  if (
    typeof opts?.explicitMs === "number" &&
    Number.isFinite(opts.explicitMs) &&
    opts.explicitMs > 0
  ) {
    return Math.round(opts.explicitMs);
  }
  const envVal = parseEnvTimeoutMs(
    (opts?.env ?? process.env).STUDIO_ACP_INITIALIZE_TIMEOUT_MS,
  );
  if (envVal !== null) return envVal;
  return (opts?.platform ?? process.platform) === "win32"
    ? DEFAULT_ACP_INITIALIZE_TIMEOUT_MS_WIN32
    : DEFAULT_ACP_INITIALIZE_TIMEOUT_MS_POSIX;
}

export function resolveAcpSessionTimeoutMs(opts?: {
  explicitMs?: number;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
}): number {
  if (
    typeof opts?.explicitMs === "number" &&
    Number.isFinite(opts.explicitMs) &&
    opts.explicitMs > 0
  ) {
    return Math.round(opts.explicitMs);
  }
  const envVal = parseEnvTimeoutMs(
    (opts?.env ?? process.env).STUDIO_ACP_SESSION_TIMEOUT_MS,
  );
  if (envVal !== null) return envVal;
  return (opts?.platform ?? process.platform) === "win32"
    ? DEFAULT_ACP_SESSION_TIMEOUT_MS_WIN32
    : DEFAULT_ACP_SESSION_TIMEOUT_MS_POSIX;
}

export function isAcpInitializeTimeoutError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return (
    /ACP request 'initialize' timed out/i.test(msg) ||
    /ACP subprocess exited .* while awaiting response/i.test(msg) ||
    /ACP stdin unavailable \(initialize\)/i.test(msg)
  );
}

const STRIPPED_HOST_ENV_KEYS = [
  "ORCA_AGENT_SESSION_ID",
  "ORCA_AGENT_SESSION_SPAWN_TOKEN",
  "ORCA_STRUCTURED_SESSION",
  "ORCA_PROVIDER_TREE",
  "ORCA_CHAT_SCRATCH_DIR",
  "ANTIGRAVITY_SOURCE_METADATA",
  "ANTIGRAVITY_APP_DATA_DIR",
  "STUDIO_PORT",
  "GAMESTUDIO_PORT",
  "STUDIO_HOST",
  "STUDIO_LOCAL_AUTO_AUTH",
  "STUDIO_LOCAL_AUTH_DIR",
  "STUDIO_ADMIN_PASSWORD",
  "STUDIO_TOKEN_SECRET",
] as const;

const STRIPPED_HOST_ENV_KEYS_LOWER = new Set(
  STRIPPED_HOST_ENV_KEYS.map((k) => k.toLowerCase()),
);

function deleteEnvKeyCaseInsensitive(env: NodeJS.ProcessEnv, targetKey: string): void {
  const lower = targetKey.toLowerCase();
  for (const existingKey of Object.keys(env)) {
    if (existingKey.toLowerCase() === lower) {
      delete env[existingKey];
    }
  }
}

export function buildSanitizedAcpEnv(
  sourceEnv: NodeJS.ProcessEnv = process.env,
  extraEnv?: Record<string, string | undefined>,
  platform: NodeJS.Platform = process.platform,
): NodeJS.ProcessEnv {
  if (platform === "win32") {
    const clean: NodeJS.ProcessEnv = {};
    for (const [k, v] of Object.entries(sourceEnv)) {
      if (STRIPPED_HOST_ENV_KEYS_LOWER.has(k.toLowerCase())) {
        continue;
      }
      clean[k] = v;
    }
    if (extraEnv) {
      for (const [k, v] of Object.entries(extraEnv)) {
        if (STRIPPED_HOST_ENV_KEYS_LOWER.has(k.toLowerCase())) {
          continue;
        }
        deleteEnvKeyCaseInsensitive(clean, k);
        if (v !== undefined) {
          clean[k] = v;
        }
      }
    }
    return clean;
  }

  const clean: NodeJS.ProcessEnv = { ...sourceEnv };
  for (const key of STRIPPED_HOST_ENV_KEYS) {
    delete clean[key];
  }
  if (extraEnv) {
    for (const [k, v] of Object.entries(extraEnv)) {
      if (STRIPPED_HOST_ENV_KEYS.includes(k as (typeof STRIPPED_HOST_ENV_KEYS)[number])) {
        continue;
      }
      if (v === undefined) {
        delete clean[k];
      } else {
        clean[k] = v;
      }
    }
  }
  return clean;
}

/**
 * Strips host control-plane ports, credentials, and internal session variables
 * before spawning project setup hooks, gate checks, or worker subprocesses.
 */
export function buildSanitizedSubprocessEnv(
  sourceEnv: NodeJS.ProcessEnv = process.env,
  extraEnv?: Record<string, string | undefined>,
  platform: NodeJS.Platform = process.platform,
): NodeJS.ProcessEnv {
  return buildSanitizedAcpEnv(sourceEnv, extraEnv, platform);
}

export interface AcpPermissionOption {
  optionId?: string;
  id?: string;
  kind?: string;
  name?: string;
}

export interface AcpPermissionDecision {
  allowed: boolean;
  optionId: string | null;
  reason: string;
}

export interface AcpPromptUsage {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number;
  usageSource: "provider_actual";
}

function readFiniteNonNegativeNumber(
  obj: Record<string, unknown>,
  keys: ReadonlyArray<string>,
): number | undefined {
  for (const key of keys) {
    const raw = obj[key];
    if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) {
      return raw;
    }
    if (typeof raw === "string" && raw.trim() !== "") {
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed >= 0) {
        return parsed;
      }
    }
  }
  return undefined;
}

function readCostUsd(obj: Record<string, unknown>): number | undefined {
  const direct = readFiniteNonNegativeNumber(obj, [
    "costUsd",
    "cost_usd",
    "totalCostUsd",
    "total_cost_usd",
    "cost",
  ]);
  if (direct !== undefined) return direct;
  const costObj = obj.cost;
  if (costObj && typeof costObj === "object" && !Array.isArray(costObj)) {
    return readFiniteNonNegativeNumber(costObj as Record<string, unknown>, [
      "amount",
      "usd",
      "value",
    ]);
  }
  return undefined;
}

interface ParsedPartialUsage {
  inputTokens?: number;
  cachedInputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  costUsd?: number;
}

function parseUsageRecord(obj: Record<string, unknown>): ParsedPartialUsage | null {
  const inputTokens = readFiniteNonNegativeNumber(obj, [
    "inputTokens",
    "input_tokens",
    "promptTokens",
    "prompt_tokens",
    "input",
  ]);
  let cachedInputTokens = readFiniteNonNegativeNumber(obj, [
    "cachedInputTokens",
    "cached_input_tokens",
    "cacheReadInputTokens",
    "cache_read_input_tokens",
    "cachedContentTokenCount",
    "cached_content_token_count",
    "cachedReadTokens",
    "cached_read_tokens",
    "cachedTokens",
    "cached_tokens",
    "cacheReadTokens",
    "cache_read_tokens",
  ]);
  if (cachedInputTokens === undefined) {
    const nestedSources = [
      obj.inputTokensDetails,
      obj.input_tokens_details,
      obj.promptTokensDetails,
      obj.prompt_tokens_details,
      obj.cache,
    ];
    for (const src of nestedSources) {
      if (src && typeof src === "object" && !Array.isArray(src)) {
        const nested = readFiniteNonNegativeNumber(src as Record<string, unknown>, [
          "cachedTokens",
          "cached_tokens",
          "read",
          "readTokens",
          "read_tokens",
        ]);
        if (nested !== undefined) {
          cachedInputTokens = nested;
          break;
        }
      }
    }
  }
  const outputTokens = readFiniteNonNegativeNumber(obj, [
    "outputTokens",
    "output_tokens",
    "completionTokens",
    "completion_tokens",
    "output",
  ]);
  const totalTokens = readFiniteNonNegativeNumber(obj, [
    "totalTokens",
    "total_tokens",
    "total",
  ]);
  const costUsd = readCostUsd(obj);

  const hasAnyTokenField =
    inputTokens !== undefined ||
    cachedInputTokens !== undefined ||
    outputTokens !== undefined ||
    totalTokens !== undefined;
  if (!hasAnyTokenField) {
    return null;
  }
  return {
    inputTokens,
    cachedInputTokens,
    outputTokens,
    totalTokens,
    costUsd,
  };
}

function parseSingleUsageObject(raw: unknown): ParsedPartialUsage | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const rec = raw as Record<string, unknown>;
  const directCandidates: unknown[] = [
    rec.usage,
    rec.tokenUsage,
    rec.token_usage,
    rec.metrics && typeof rec.metrics === "object"
      ? (rec.metrics as Record<string, unknown>).usage
      : undefined,
    rec.meta && typeof rec.meta === "object"
      ? (rec.meta as Record<string, unknown>).usage
      : undefined,
    rec._meta && typeof rec._meta === "object"
      ? (rec._meta as Record<string, unknown>).usage
      : undefined,
    rec.update,
    rec.update && typeof rec.update === "object"
      ? (rec.update as Record<string, unknown>).usage
      : undefined,
    rec.params && typeof rec.params === "object"
      ? (rec.params as Record<string, unknown>).update
      : undefined,
    rec,
  ];
  for (const cand of directCandidates) {
    if (!cand || typeof cand !== "object" || Array.isArray(cand)) continue;
    const candRec = cand as Record<string, unknown>;
    const parsed = parseUsageRecord(candRec);
    if (parsed) {
      if (parsed.costUsd === undefined) {
        const parentCost = readCostUsd(rec);
        if (parentCost !== undefined) {
          parsed.costUsd = parentCost;
        }
      }
      return parsed;
    }
    if (candRec.usage && typeof candRec.usage === "object" && !Array.isArray(candRec.usage)) {
      const nestedParsed = parseUsageRecord(candRec.usage as Record<string, unknown>);
      if (nestedParsed) {
        if (nestedParsed.costUsd === undefined) {
          const parentCost = readCostUsd(candRec) ?? readCostUsd(rec);
          if (parentCost !== undefined) {
            nestedParsed.costUsd = parentCost;
          }
        }
        return nestedParsed;
      }
    }
  }
  return null;
}

/**
 * Extracts normalized provider-reported token/cost usage from an ACP `session/prompt`
 * result and/or `session/update` notifications. Returns `null` when the provider did
 * not report real token usage (callers must NEVER fabricate `provider_actual`).
 */
export function extractAcpUsageMetrics(
  rawResult: unknown,
  updateUsageCandidates?: ReadonlyArray<unknown>,
): AcpPromptUsage | null {
  const fromResult = parseSingleUsageObject(rawResult);
  let fromUpdates: ParsedPartialUsage | null = null;
  if (Array.isArray(updateUsageCandidates)) {
    const merged: ParsedPartialUsage = {};
    for (let i = 0; i < updateUsageCandidates.length; i += 1) {
      const parsed = parseSingleUsageObject(updateUsageCandidates[i]);
      if (!parsed) continue;
      if (parsed.inputTokens !== undefined) merged.inputTokens = parsed.inputTokens;
      if (parsed.cachedInputTokens !== undefined) {
        merged.cachedInputTokens = parsed.cachedInputTokens;
      }
      if (parsed.outputTokens !== undefined) merged.outputTokens = parsed.outputTokens;
      if (parsed.totalTokens !== undefined) merged.totalTokens = parsed.totalTokens;
      if (parsed.costUsd !== undefined) merged.costUsd = parsed.costUsd;
    }
    if (
      merged.inputTokens !== undefined ||
      merged.cachedInputTokens !== undefined ||
      merged.outputTokens !== undefined ||
      merged.totalTokens !== undefined ||
      merged.costUsd !== undefined
    ) {
      fromUpdates = merged;
    }
  }
  const primary = fromResult ?? fromUpdates;
  if (!primary) return null;

  const inputTokens = Math.max(0, Math.floor(primary.inputTokens ?? fromUpdates?.inputTokens ?? 0));
  const cachedInputTokens = Math.max(
    0,
    Math.floor(primary.cachedInputTokens ?? fromUpdates?.cachedInputTokens ?? 0),
  );
  const outputTokens = Math.max(
    0,
    Math.floor(primary.outputTokens ?? fromUpdates?.outputTokens ?? 0),
  );
  const explicitTotal = primary.totalTokens ?? fromUpdates?.totalTokens;
  const computedTotal =
    explicitTotal !== undefined
      ? Math.max(0, Math.floor(explicitTotal))
      : inputTokens > 0
        ? inputTokens + outputTokens
        : cachedInputTokens + outputTokens;
  const rawCost = primary.costUsd ?? fromUpdates?.costUsd ?? 0;

  return {
    inputTokens,
    cachedInputTokens,
    outputTokens,
    totalTokens: computedTotal,
    costUsd: Number(Math.max(0, rawCost).toFixed(6)),
    usageSource: "provider_actual",
  };
}

const READ_KINDS = new Set(["read", "glob", "grep", "ls", "list_dir", "search"]);
const WRITE_KINDS = new Set(["write", "edit", "patch", "apply_patch", "delete", "remove"]);
const SHELL_KINDS = new Set(["execute", "bash", "shell", "terminal", "command", "run_command"]);
const WEB_KINDS = new Set(["web", "webfetch", "web_search", "browser", "fetch"]);
const SUBAGENT_KINDS = new Set(["subagent", "task", "delegate"]);

const READONLY_SECRET_PATH_PATTERNS: ReadonlyArray<RegExp> = [
  /(?:^|[\\/])\.env(?:\..+)?$/i,
  /\.pem$/i,
  /\.key$/i,
  /\.p12$/i,
  /\.pfx$/i,
  /id_rsa|id_ed25519/i,
  /credentials?\.json$/i,
  /secrets?\.(?:json|ya?ml|toml|env|txt)$/i,
  /(?:^|[\\/])\.git(?:[\\/]|$)/i,
];

const READONLY_MCP_EXACT_ALLOWLIST = new Set([
  "worker_report",
  "worker_check_inputs",
  "worker_handback",
  "workspace_list_repo_tree",
  "workspace_read_repo_file",
  "workspace_search_repo",
  "workspace_git_info",
  "workspace_request_upgrade",
]);

const READONLY_MCP_PREFIX_ALLOWLIST = [
  "worker_read_",
  "worker_search_",
] as const;

function extractNormalizedMcpToolName(name: string, title: string): string {
  for (const raw of [name, title]) {
    const clean = raw.toLowerCase().trim();
    if (!clean) continue;
    const mcpStripped = clean
      .replace(/^mcp__[^_]+(?:-[^_]+)*__/, "")
      .replace(/^[a-z0-9_-]+[:/]/, "");
    if (
      READONLY_MCP_EXACT_ALLOWLIST.has(mcpStripped) ||
      READONLY_MCP_PREFIX_ALLOWLIST.some((p) => mcpStripped.startsWith(p))
    ) {
      return mcpStripped;
    }
    if (
      READONLY_MCP_EXACT_ALLOWLIST.has(clean) ||
      READONLY_MCP_PREFIX_ALLOWLIST.some((p) => clean.startsWith(p))
    ) {
      return clean;
    }
  }
  return "";
}

function isSecretOrGitPath(rawPath: string): boolean {
  const normalized = rawPath.replace(/\\/g, "/").trim();
  return READONLY_SECRET_PATH_PATTERNS.some((pat) => pat.test(normalized));
}

function pickOptionId(
  options: AcpPermissionOption[],
  wantAllow: boolean,
): string | null {
  const desired = wantAllow
    ? ["allow_once", "allow_always", "allow"]
    : ["reject_once", "reject_always", "reject", "deny"];
  for (const kind of desired) {
    const match = options.find((o) => o.kind?.toLowerCase() === kind);
    if (match) {
      return match.optionId ?? match.id ?? kind;
    }
  }
  return null;
}

function collectCandidatePaths(rawInput: unknown): string[] {
  if (!rawInput || typeof rawInput !== "object") return [];
  const obj = rawInput as Record<string, unknown>;
  const keys = [
    "path",
    "filePath",
    "file_path",
    "target_file",
    "targetFile",
    "cwd",
    "directory",
    "dir",
  ];
  const out: string[] = [];
  for (const k of keys) {
    const val = obj[k];
    if (typeof val === "string" && val.trim()) {
      out.push(val.trim());
    }
  }
  return out;
}

function resolveNearestReal(targetAbs: string): string {
  if (fs.existsSync(targetAbs)) {
    return fs.realpathSync(targetAbs);
  }
  const relSegments: string[] = [];
  let cursor = targetAbs;
  while (!fs.existsSync(cursor)) {
    const parent = path.dirname(cursor);
    if (parent === cursor) {
      return targetAbs;
    }
    relSegments.unshift(path.basename(cursor));
    cursor = parent;
  }
  return path.join(fs.realpathSync(cursor), ...relSegments);
}

const policyResolvedRootsCache = new WeakMap<
  SandboxPolicy,
  { rootReal: string; allowedReadOnlyRealPaths: Set<string> | null }
>();

function getResolvedPolicyRoots(policy: SandboxPolicy): {
  rootReal: string;
  allowedReadOnlyRealPaths: Set<string> | null;
} {
  const cached = policyResolvedRootsCache.get(policy);
  if (cached) return cached;
  const rootReal =
    policy.allowedWorkspaceRoot && fs.existsSync(policy.allowedWorkspaceRoot)
      ? fs.realpathSync(policy.allowedWorkspaceRoot)
      : path.resolve(policy.allowedWorkspaceRoot ?? "");
  const allowedReadOnlyRealPaths =
    policy.allowFileReads && policy.allowedReadOnlyPaths?.length
      ? new Set(
          policy.allowedReadOnlyPaths.map((p) =>
            resolveNearestReal(path.resolve(p)),
          ),
        )
      : null;
  const entry = { rootReal, allowedReadOnlyRealPaths };
  policyResolvedRootsCache.set(policy, entry);
  return entry;
}

function resolveContained(
  rootReal: string,
  rawPath: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const candidateAbs = path.isAbsolute(rawPath)
    ? path.resolve(rawPath)
    : path.resolve(rootReal, rawPath);
  const resolved = resolveNearestReal(candidateAbs);
  if (platform === "win32") {
    const rootNorm = rootReal.toLowerCase().replace(/[\\/]+$/, "");
    const resNorm = resolved.toLowerCase();
    return (
      resNorm === rootNorm ||
      resNorm.startsWith(`${rootNorm}${path.sep}`) ||
      resNorm.startsWith(`${rootNorm}\\`) ||
      resNorm.startsWith(`${rootNorm}/`)
    );
  }
  return resolved === rootReal || resolved.startsWith(rootReal + path.sep);
}

/**
 * Protocol-level tool sandbox enforced inside ACP `session/request_permission`.
 * Guarantees coordinator sessions cannot invoke code/shell tools regardless of prompts,
 * and workers cannot escape their assigned worktree root.
 */
export function evaluatePermissionRequest(
  policy: SandboxPolicy,
  params: Record<string, unknown>,
  platform: NodeJS.Platform = process.platform,
): AcpPermissionDecision {
  const toolCall = (params.toolCall ?? {}) as Record<string, unknown>;
  const options = Array.isArray(params.options)
    ? (params.options as AcpPermissionOption[])
    : [];

  const kind = String(toolCall.kind ?? "").toLowerCase().trim();
  const name = String(toolCall.name ?? "").toLowerCase().trim();
  const title = String(toolCall.title ?? "").toLowerCase().trim();

  const matchesMcpWhitelist = policy.allowedMcpPrefixes.some((prefix) => {
    const p = prefix.toLowerCase();
    return (
      name.startsWith(p) ||
      title.startsWith(p) ||
      title.includes(`:${p}`) ||
      name.includes(p)
    );
  });

  if (
    policy.role === "coordinator" ||
    policy.role === "global_coordinator" ||
    policy.role === "bot"
  ) {
    const isBot = policy.role === "bot";
    const isCodeModeWrapper = kind === "other" && name === "execute";
    if (
      (matchesMcpWhitelist || isCodeModeWrapper) &&
      !READ_KINDS.has(kind) &&
      !SHELL_KINDS.has(kind) &&
      !WRITE_KINDS.has(kind) &&
      !WEB_KINDS.has(kind) &&
      !SUBAGENT_KINDS.has(kind)
    ) {
      return {
        allowed: true,
        optionId: pickOptionId(options, true),
        reason: isBot
          ? isCodeModeWrapper
            ? "Allowed bot MCP Code-Mode wrapper"
            : "Allowed bot gsorg MCP tool"
          : isCodeModeWrapper
            ? "Allowed coordinator MCP Code-Mode wrapper"
            : "Allowed coordinator scheduling MCP tool",
      };
    }
    return {
      allowed: false,
      optionId: pickOptionId(options, false),
      reason: isBot
        ? `Bot sandbox denies tool '${kind || name || title || "unknown"}'`
        : `Coordinator sandbox denies tool '${kind || name || title || "unknown"}'`,
    };
  }

  // Layer 2: Strict Default-Deny Allowlist for read-only workers
  if (policy.accessMode === "readonly") {
    if (
      WRITE_KINDS.has(kind) ||
      SHELL_KINDS.has(kind) ||
      WEB_KINDS.has(kind) ||
      SUBAGENT_KINDS.has(kind)
    ) {
      return {
        allowed: false,
        optionId: pickOptionId(options, false),
        reason: `Read-only sandbox denies '${kind || name || title || "unknown"}'`,
      };
    }

    const isCodeModeWrapper = kind === "other" && name === "execute";
    const allowedMcpName = extractNormalizedMcpToolName(name, title);
    if (allowedMcpName || isCodeModeWrapper) {
      return {
        allowed: true,
        optionId: pickOptionId(options, true),
        reason: isCodeModeWrapper
          ? "Allowed read-only worker MCP Code-Mode wrapper"
          : `Allowed read-only MCP tool '${allowedMcpName}'`,
      };
    }

    if (policy.allowFileReads && READ_KINDS.has(kind)) {
      const paths = collectCandidatePaths(toolCall.rawInput);
      const { rootReal, allowedReadOnlyRealPaths } = getResolvedPolicyRoots(policy);
      for (const candidate of paths) {
        if (policy.denySecretPaths !== false && isSecretOrGitPath(candidate)) {
          return {
            allowed: false,
            optionId: pickOptionId(options, false),
            reason: `Read-only sandbox blocks sensitive/git path '${candidate}'`,
          };
        }
        if (policy.allowedWorkspaceRoot) {
          const containedInRoot = resolveContained(rootReal, candidate, platform);
          if (!containedInRoot) {
            const candidateAbs = path.isAbsolute(candidate)
              ? path.resolve(candidate)
              : path.resolve(rootReal, candidate);
            const candidateReal = resolveNearestReal(candidateAbs);
            const allowedExtra =
              allowedReadOnlyRealPaths !== null &&
              Array.from(allowedReadOnlyRealPaths).some((allowedBase) =>
                resolveContained(allowedBase, candidateReal, platform),
              );
            if (!allowedExtra) {
              return {
                allowed: false,
                optionId: pickOptionId(options, false),
                reason: `Path '${candidate}' escapes read-only workspace '${rootReal}'`,
              };
            }
          }
          if (policy.denySecretPaths !== false) {
            const candidateAbs = path.isAbsolute(candidate)
              ? path.resolve(candidate)
              : path.resolve(rootReal, candidate);
            const candidateReal = resolveNearestReal(candidateAbs);
            if (isSecretOrGitPath(candidateReal)) {
              return {
                allowed: false,
                optionId: pickOptionId(options, false),
                reason: `Read-only sandbox blocks resolved sensitive/git path '${candidate}'`,
              };
            }
          }
        }
      }
      return {
        allowed: true,
        optionId: pickOptionId(options, true),
        reason: "Allowed read-only file inspection",
      };
    }

    return {
      allowed: false,
      optionId: pickOptionId(options, false),
      reason: `Read-only sandbox default-denies unknown tool '${kind || name || title || "unknown"}'`,
    };
  }

  if (SUBAGENT_KINDS.has(kind) && policy.role !== "worker") {
    return {
      allowed: false,
      optionId: pickOptionId(options, false),
      reason: `Role '${policy.role}' disallows '${kind}'`,
    };
  }
  if (!policy.allowFileReads && READ_KINDS.has(kind)) {
    return {
      allowed: false,
      optionId: pickOptionId(options, false),
      reason: "File reads denied by sandbox policy",
    };
  }
  if (!policy.allowFileWrites && WRITE_KINDS.has(kind)) {
    return {
      allowed: false,
      optionId: pickOptionId(options, false),
      reason: "File writes denied by sandbox policy",
    };
  }
  if (!policy.allowShell && SHELL_KINDS.has(kind)) {
    return {
      allowed: false,
      optionId: pickOptionId(options, false),
      reason: "Shell execution denied by sandbox policy",
    };
  }
  if (!policy.allowWeb && WEB_KINDS.has(kind)) {
    return {
      allowed: false,
      optionId: pickOptionId(options, false),
      reason: "Web access denied by sandbox policy",
    };
  }

  if (policy.allowedWorkspaceRoot) {
    const { rootReal, allowedReadOnlyRealPaths: cachedReadOnly } =
      getResolvedPolicyRoots(policy);
    const allowedReadOnlyRealPaths =
      READ_KINDS.has(kind) && policy.allowFileReads ? cachedReadOnly : null;
    const paths = collectCandidatePaths(toolCall.rawInput);
    for (const candidate of paths) {
      if (!resolveContained(rootReal, candidate, platform)) {
        const candidateAbs = path.isAbsolute(candidate)
          ? path.resolve(candidate)
          : path.resolve(rootReal, candidate);
        const candidateReal = resolveNearestReal(candidateAbs);
        if (allowedReadOnlyRealPaths?.has(candidateReal)) {
          continue;
        }
        return {
          allowed: false,
          optionId: pickOptionId(options, false),
          reason: `Path '${candidate}' escapes assigned workspace '${rootReal}'`,
        };
      }
    }
  }

  return {
    allowed: true,
    optionId: pickOptionId(options, true),
    reason: "Allowed within sandbox policy",
  };
}

export interface AcpInitializeResult {
  protocolVersion: number;
  supportsHttpMcp: boolean;
  supportsLoadSession: boolean;
  supportsImagePrompt: boolean;
  supportsNativeImageGen?: boolean;
  supportsNativeVideoGen?: boolean;
  agentInfo?: { name?: string; version?: string };
  modes?: string[];
  raw: Record<string, unknown>;
}

export interface AcpAvailableModelMeta {
  id?: string;
  modelId?: string;
  name?: string;
  capabilities?: string[];
  modalities?: string[] | { input?: string[]; output?: string[] };
  contextWindow?: number;
  contextWindowK?: number;
  supportsVision?: boolean;
  supportsImageGeneration?: boolean;
  supportsVideoGeneration?: boolean;
}

export interface AcpConfigOptionEntry {
  value?: string;
  name?: string;
  group?: string;
  options?: Array<{ value?: string; name?: string }>;
}

export interface AcpNewSessionResult {
  sessionId: string;
  configOptions: Array<{
    id: string;
    category?: string;
    currentValue?: string;
    options?: AcpConfigOptionEntry[];
  }>;
  models?: {
    currentModelId?: string;
    availableModels?: AcpAvailableModelMeta[];
  };
  raw: Record<string, unknown>;
}

export type AcpProviderErrorCategory =
  | "free_quota_exhausted"
  | "quota_exhausted"
  | "fatal_auth"
  | "rate_limited";

export type AcpProviderErrorSource = "stderr" | "session_update" | "provider_log";

export interface ParsedAcpProviderError {
  category: AcpProviderErrorCategory;
  rawMessage: string;
  providerId: string | null;
  modelId: string | null;
  source: AcpProviderErrorSource;
}

export class AcpProviderStreamError extends Error {
  readonly category: AcpProviderErrorCategory;
  readonly rawMessage: string;
  readonly providerId: string | null;
  readonly modelId: string | null;
  readonly source: AcpProviderErrorSource;

  constructor(info: ParsedAcpProviderError) {
    const safeRaw = redactSensitiveText(info.rawMessage);
    const label = info.modelId ? ` [${info.modelId}]` : "";
    super(`ACP provider error (${info.category})${label}: ${safeRaw}`);
    this.name = "AcpProviderStreamError";
    this.category = info.category;
    this.rawMessage = safeRaw;
    this.providerId = info.providerId;
    this.modelId = info.modelId;
    this.source = info.source;
  }
}

export interface AcpSessionLogWatchOptions {
  logDirs?: string[];
  logFiles?: string[];
  pollIntervalMs?: number;
}

const MAX_LOG_POLL_READ_BYTES = 65_536;
const DEFAULT_FAIL_FAST_GRACE_MS = 1_500;
const DEFAULT_RATE_LIMIT_FAIL_FAST_GRACE_MS = 3_000;
const API_ERROR_CONTEXT_RE =
  /(?:AI_APICallError|APICallError|AI_RetryError|level=ERROR|level=FATAL|stream\s+error|ACP\s+error)/i;

function unescapeLogQuotedValue(val: string): string {
  return val.replace(/\\(["\\])/g, "$1").trim();
}

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Detects fatal provider quota/auth/rate-limit errors from stderr, explicit session/update error
 * payloads, or session-scoped OpenCode log lines without matching normal assistant/tool text.
 */
export function detectAcpFatalProviderError(
  rawText: string,
  options?: {
    requireSessionId?: string;
    source?: AcpProviderErrorSource;
  },
): ParsedAcpProviderError | null {
  const line = String(rawText ?? "").trim();
  if (!line) return null;
  const source: AcpProviderErrorSource = options?.source ?? "stderr";

  if (options?.requireSessionId) {
    const sid = options.requireSessionId.trim();
    if (!sid) return null;
    const escapedSid = escapeRegExp(sid);
    const hasSessionMatch = new RegExp(
      `(?:session\\.id=${escapedSid}|sessionId=${escapedSid}|"sessionId"\\s*:\\s*"${escapedSid}")(?![A-Za-z0-9_-])`,
    ).test(line);
    if (!hasSessionMatch) return null;
    if (/\bsmall=true\b/i.test(line) || /\bagent=title\b/i.test(line)) {
      return null;
    }
  }

  if (
    source === "provider_log" &&
    !/level=(?:ERROR|FATAL)\b|AI_APICallError|APICallError|message="stream error"/i.test(
      line,
    )
  ) {
    return null;
  }

  const providerMatch = /\bproviderID=([^\s"]+)/.exec(line);
  const modelMatch = /\bmodelID=([^\s"]+)/.exec(line);
  const providerId = providerMatch?.[1]?.trim() || null;
  const rawModelSlug = modelMatch?.[1]?.trim() || null;
  const modelId =
    providerId && rawModelSlug
      ? rawModelSlug.includes("/")
        ? rawModelSlug
        : `${providerId}/${rawModelSlug}`
      : rawModelSlug;

  const errorFieldMatch = /error\.error="((?:[^"\\]|\\.)*)"/.exec(line);
  const extractedMessage = redactSensitiveText(
    errorFieldMatch?.[1] ? unescapeLogQuotedValue(errorFieldMatch[1]) : line,
  )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 400);

  const matchTarget = extractedMessage || line;
  const hasApiErrorContext =
    API_ERROR_CONTEXT_RE.test(line) || API_ERROR_CONTEXT_RE.test(matchTarget);

  let category: AcpProviderErrorCategory | null = null;
  if (
    /free\s+(?:usage\s+)?limit\s+(?:reached|exceeded)/i.test(matchTarget) ||
    /utm_campaign=free-limit|subscribe\s+to\s+opencode\s+go/i.test(matchTarget) ||
    (hasApiErrorContext && /free\s+models?\s+work\s+in\s+opencode/i.test(matchTarget))
  ) {
    category = "free_quota_exhausted";
  } else if (
    /\b(?:insufficient_quota|quota_exceeded|resource_exhausted|billing_hard_limit)\b/i.test(
      matchTarget,
    ) ||
    /\b(?:usage\s+limit|monthly\s+limit|weekly\s+limit|daily\s+limit|plan\s+limit|spending\s+limit|credit\s+balance)\b.*(?:reached|exceeded|exhausted|depleted|too\s+low)/i.test(
      matchTarget,
    ) ||
    /out\s+of\s+(?:credits|quota|usage)|insufficient\s+(?:balance|credits?|funds)/i.test(
      matchTarget,
    ) ||
    (hasApiErrorContext &&
      /\b(?:http\s*)?402\b|status(?:code)?\s*[:=]\s*402|payment\s+required/i.test(
        matchTarget,
      ))
  ) {
    category = "quota_exhausted";
  } else if (
    /\b(?:invalid_api_key|invalid_grant|authentication_error)\b/i.test(matchTarget) ||
    /invalid\s+(?:x-)?api[- ]?key|incorrect\s+api[- ]?key|api\s+key\s+not\s+valid|expired\s+(?:api[- ]?key|token)/i.test(
      matchTarget,
    ) ||
    (hasApiErrorContext &&
      /\b(?:http\s*)?401\b|status(?:code)?\s*[:=]\s*401|\bunauthorized\b|authentication\s+required|\bauth_required\b/i.test(
        matchTarget,
      ))
  ) {
    category = "fatal_auth";
  } else if (
    hasApiErrorContext &&
    /\b(?:http\s*)?429\b|status(?:code)?\s*[:=]\s*429|too\s+many\s+requests|rate[_ ]?limit(?:ed|\s+exceeded|\s+reached)?/i.test(
      matchTarget,
    )
  ) {
    category = "rate_limited";
  }

  if (!category) return null;
  return {
    category,
    rawMessage: extractedMessage || line.slice(0, 400),
    providerId,
    modelId,
    source,
  };
}

export interface AcpPromptOptions {
  timeoutMs?: number;
  idleTimeoutMs?: number;
  sessionLogWatch?: AcpSessionLogWatchOptions;
  failFastGraceMs?: number;
  maxOutputChars?: number;
}

export interface AcpClientOptions {
  command: string;
  args: string[];
  cwd: string;
  sandboxPolicy: SandboxPolicy;
  extraEnv?: Record<string, string | undefined>;
  defaultRequestTimeoutMs?: number;
  sessionLogWatch?: AcpSessionLogWatchOptions;
  failFastGraceMs?: number;
  maxOutputChars?: number;
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout> | null;
  cleanup?: () => void;
}

/**
 * POSIX 下向独立进程组（-pid）发送信号，确保 CLI 派生的测试/构建/子服务孙进程一并退出，
 * 避免服务端重启后留下占端口/占锁的僵尸子进程；若进程组已不存在（ESRCH），则回退至单 PID。
 */
export function killPosixProcessTree(
  pid: number,
  signal: NodeJS.Signals = "SIGTERM",
): boolean {
  if (process.platform === "win32" || !Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(-pid, signal);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "ESRCH") {
      try {
        process.kill(pid, signal);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }
}

/**
 * Lightweight NDJSON JSON-RPC 2.0 ACP (Agent Client Protocol v1) client.
 * Manages subprocess stdio, strict host env sanitization, permission sandboxing, and streaming updates.
 */
export class AcpClient {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly pending = new Map<string | number, PendingRpc>();
  private readonly updateListeners = new Set<(event: Record<string, unknown>) => void>();
  private readonly closeListeners = new Set<(code: number | null) => void>();
  private readonly activityListeners = new Set<() => void>();
  private readonly providerErrorListeners = new Set<(err: AcpProviderStreamError) => void>();
  private readonly defaultTimeoutMs: number;
  private readonly usesCmdWrapper: boolean;
  private readonly stdoutDecoder = new StringDecoder("utf8");
  private readonly stderrDecoder = new StringDecoder("utf8");
  private stdoutBuf = "";
  private stdoutSearchOffset = 0;
  private stderrTail = "";
  private stderrLineBuf = "";
  private stderrNoNewlineTimer: ReturnType<typeof setTimeout> | null = null;
  private nextId = 1;
  private exited = false;
  private supportsImagePrompt = false;

  constructor(private readonly options: AcpClientOptions) {
    this.options = {
      ...options,
      sandboxPolicy: options.sandboxPolicy
        ? {
            ...options.sandboxPolicy,
            allowedReadOnlyPaths: options.sandboxPolicy.allowedReadOnlyPaths
              ? [...options.sandboxPolicy.allowedReadOnlyPaths]
              : undefined,
          }
        : options.sandboxPolicy,
    };
    this.defaultTimeoutMs = options.defaultRequestTimeoutMs ?? 30_000;
    const env = buildSanitizedAcpEnv(process.env, options.extraEnv);
    const spawnSpec = resolvePlatformSpawnSpec(options.command, options.args, { env });
    this.usesCmdWrapper = spawnSpec.usesCmdWrapper;
    this.child = spawn(spawnSpec.command, spawnSpec.args, {
      cwd: options.cwd,
      env,
      detached: process.platform !== "win32",
      windowsHide: spawnSpec.windowsHide,
      windowsVerbatimArguments: spawnSpec.windowsVerbatimArguments,
      stdio: ["pipe", "pipe", "pipe"],
    });

    this.child.stdout.on("data", (chunk: Buffer) => {
      this.handleStdoutChunk(this.stdoutDecoder.write(chunk));
    });
    this.child.stdout.on("end", () => {
      const tail = this.stdoutDecoder.end();
      if (tail) this.handleStdoutChunk(tail);
    });
    this.child.stderr.on("data", (chunk: Buffer) => {
      this.handleStderrChunk(this.stderrDecoder.write(chunk));
    });
    this.child.stderr.on("end", () => {
      const tail = this.stderrDecoder.end();
      if (tail) this.handleStderrChunk(tail);
      this.flushStderrLineBuffer();
    });
    this.child.stdin.on("error", () => {
      // Ignore EPIPE when child exits concurrently with a write
    });
    this.child.on("error", (err) => {
      this.exited = true;
      const errMsg = redactSensitiveText(
        err instanceof Error ? err.message : String(err),
      );
      this.rejectAllPending(
        new Error(`ACP subprocess error: ${errMsg}`.trim()),
      );
      this.emitClose(null);
    });
    this.child.on("close", (code) => {
      this.exited = true;
      this.flushStderrLineBuffer();
      const tail = redactSensitiveText(this.stderrTail);
      this.rejectAllPending(
        new Error(
          `ACP subprocess exited (code ${code ?? "null"}) while awaiting response. ${tail}`.trim(),
        ),
      );
      this.emitClose(code);
    });
  }

  private emitClose(code: number | null): void {
    for (const listener of Array.from(this.closeListeners)) {
      try {
        listener(code);
      } catch (err) {
        console.warn(
          "[acp-client] close listener error:",
          redactSensitiveText(err instanceof Error ? err.message : String(err)),
        );
      }
    }
  }

  private emitProviderError(parsed: ParsedAcpProviderError): void {
    const err = new AcpProviderStreamError(parsed);
    for (const listener of Array.from(this.providerErrorListeners)) {
      try {
        listener(err);
      } catch (listenerErr) {
        console.warn(
          "[acp-client] providerError listener error:",
          redactSensitiveText(
            listenerErr instanceof Error ? listenerErr.message : String(listenerErr),
          ),
        );
      }
    }
  }

  private handleStderrChunk(text: string): void {
    if (!text) return;
    this.stderrTail = redactSensitiveText(this.stderrTail + text).slice(-2000);
    if (this.stderrNoNewlineTimer) {
      clearTimeout(this.stderrNoNewlineTimer);
      this.stderrNoNewlineTimer = null;
    }
    this.stderrLineBuf += text;
    if (this.stderrLineBuf.length > 16_384) {
      this.stderrLineBuf = this.stderrLineBuf.slice(-16_384);
    }
    const parts = this.stderrLineBuf.split(/\r?\n/);
    this.stderrLineBuf = parts.pop() ?? "";
    for (const line of parts) {
      const parsed = detectAcpFatalProviderError(line, { source: "stderr" });
      if (parsed) {
        this.emitProviderError(parsed);
      }
    }
    if (this.stderrLineBuf.trim()) {
      this.stderrNoNewlineTimer = setTimeout(() => {
        this.stderrNoNewlineTimer = null;
        this.flushStderrLineBuffer();
      }, 150);
      this.stderrNoNewlineTimer.unref?.();
    }
  }

  private flushStderrLineBuffer(): void {
    if (this.stderrNoNewlineTimer) {
      clearTimeout(this.stderrNoNewlineTimer);
      this.stderrNoNewlineTimer = null;
    }
    const remainder = this.stderrLineBuf.trim();
    this.stderrLineBuf = "";
    if (!remainder) return;
    const parsed = detectAcpFatalProviderError(remainder, { source: "stderr" });
    if (parsed) {
      this.emitProviderError(parsed);
    }
  }

  private async discoverLogFilesAsync(
    logDirs: string[],
    explicitFiles: string[],
  ): Promise<string[]> {
    const out = new Set<string>(explicitFiles);
    for (const dir of logDirs) {
      try {
        const entries = await fs.promises.readdir(dir);
        const logEntries: Array<{ filePath: string; mtimeMs: number; isPrimary: boolean }> = [];
        for (const entry of entries) {
          if (!entry.endsWith(".log")) continue;
          const filePath = path.join(dir, entry);
          try {
            const st = await fs.promises.stat(filePath);
            if (!st.isFile()) continue;
            logEntries.push({
              filePath,
              mtimeMs: st.mtimeMs,
              isPrimary: entry.toLowerCase() === "opencode.log",
            });
          } catch {
            continue;
          }
        }
        logEntries.sort((a, b) => {
          if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
          return b.mtimeMs - a.mtimeMs;
        });
        for (const item of logEntries.slice(0, 3)) {
          out.add(item.filePath);
        }
      } catch {
        continue;
      }
    }
    return Array.from(out);
  }

  private async snapshotInitialLogOffsetsAsync(
    watch: AcpSessionLogWatchOptions,
  ): Promise<{ offsets: Map<string, number>; knownDirFiles: Set<string> }> {
    const logDirs = (watch.logDirs ?? []).filter((d) => Boolean(d?.trim()));
    const explicitFiles = (watch.logFiles ?? []).filter((f) => Boolean(f?.trim()));
    const offsets = new Map<string, number>();
    const knownDirFiles = new Set<string>();
    if (logDirs.length === 0 && explicitFiles.length === 0) {
      return { offsets, knownDirFiles };
    }
    const files = await this.discoverLogFilesAsync(logDirs, explicitFiles);
    for (const filePath of files) {
      knownDirFiles.add(filePath);
      try {
        const st = await fs.promises.stat(filePath);
        offsets.set(filePath, st.size);
      } catch {
        offsets.set(filePath, 0);
      }
    }
    return { offsets, knownDirFiles };
  }

  private startSessionLogTailer(
    sessionId: string,
    watch: AcpSessionLogWatchOptions,
    onError: (parsed: ParsedAcpProviderError) => void,
    initialSnapshot?: { offsets: Map<string, number>; knownDirFiles: Set<string> },
  ): () => void {
    const logDirs = (watch.logDirs ?? []).filter((d) => Boolean(d?.trim()));
    const explicitFiles = (watch.logFiles ?? []).filter((f) => Boolean(f?.trim()));
    if (logDirs.length === 0 && explicitFiles.length === 0) {
      return () => undefined;
    }
    const pollMs = Math.max(20, watch.pollIntervalMs ?? 500);
    const offsets = new Map<string, number>(initialSnapshot?.offsets ?? []);
    const remainders = new Map<string, string>();
    const knownDirFiles = new Set<string>(initialSnapshot?.knownDirFiles ?? []);

    let stopped = false;
    let inFlight = false;
    const pollOnce = async () => {
      if (stopped || this.exited || inFlight) return;
      inFlight = true;
      try {
        const files = await this.discoverLogFilesAsync(logDirs, explicitFiles);
        if (stopped || this.exited) return;
        for (const filePath of files) {
          if (stopped || this.exited) return;
          if (!knownDirFiles.has(filePath)) {
            // Newly created log file after prompt started: read from byte 0
            knownDirFiles.add(filePath);
            offsets.set(filePath, 0);
          }
          let stat: fs.Stats;
          try {
            stat = await fs.promises.stat(filePath);
          } catch {
            continue;
          }
          let prevOffset = offsets.get(filePath) ?? 0;
          if (stat.size < prevOffset) {
            prevOffset = 0;
            remainders.set(filePath, "");
          }
          if (stat.size <= prevOffset) continue;
          const startOffset =
            stat.size - prevOffset > MAX_LOG_POLL_READ_BYTES
              ? stat.size - MAX_LOG_POLL_READ_BYTES
              : prevOffset;
          const bytesToRead = stat.size - startOffset;
          let fh: fs.promises.FileHandle | null = null;
          try {
            fh = await fs.promises.open(filePath, "r");
            const buf = Buffer.alloc(bytesToRead);
            const { bytesRead } = await fh.read(buf, 0, bytesToRead, startOffset);
            if (stopped || this.exited) return;
            offsets.set(filePath, startOffset + bytesRead);
            if (bytesRead <= 0) continue;
            const chunk =
              (remainders.get(filePath) ?? "") + buf.subarray(0, bytesRead).toString("utf8");
            const parts = chunk.split(/\r?\n/);
            remainders.set(filePath, parts.pop() ?? "");
            for (const line of parts) {
              const parsed = detectAcpFatalProviderError(line, {
                requireSessionId: sessionId,
                source: "provider_log",
              });
              if (parsed) {
                onError(parsed);
                return;
              }
            }
          } catch {
            continue;
          } finally {
            if (fh !== null) {
              await fh.close().catch(() => undefined);
            }
          }
        }
      } finally {
        inFlight = false;
      }
    };

    const timer = setInterval(() => {
      void pollOnce();
    }, pollMs);
    timer.unref?.();
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }

  private rejectAllPending(err: Error): void {
    for (const [, p] of this.pending.entries()) {
      p.cleanup?.();
      if (p.timer) clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
  }

  isAlive(): boolean {
    return !this.exited && !this.child.killed;
  }

  onUpdate(listener: (event: Record<string, unknown>) => void): () => void {
    this.updateListeners.add(listener);
    return () => this.updateListeners.delete(listener);
  }

  onClose(listener: (code: number | null) => void): () => void {
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  async initialize(
    timeoutMs = resolveAcpInitializeTimeoutMs(),
  ): Promise<AcpInitializeResult> {
    const isReadOnlyMode = this.options.sandboxPolicy.accessMode === "readonly";
    const raw = (await this.request(
      "initialize",
      {
        protocolVersion: 1,
        clientCapabilities: {
          fs: {
            readTextFile: this.options.sandboxPolicy.allowFileReads,
            writeTextFile: isReadOnlyMode
              ? false
              : this.options.sandboxPolicy.allowFileWrites,
          },
          terminal: isReadOnlyMode
            ? false
            : this.options.sandboxPolicy.allowShell,
        },
        clientInfo: { name: "gamestudio-acp", version: "3.0.0" },
      },
      timeoutMs,
    )) as Record<string, unknown>;

    const caps = (raw.agentCapabilities ?? {}) as Record<string, unknown>;
    const mcpCaps = (caps.mcpCapabilities ?? {}) as Record<string, unknown>;
    const promptCaps = (caps.promptCapabilities ?? {}) as Record<string, unknown>;
    const toolsCaps = (caps.tools ?? {}) as Record<string, unknown>;
    const rawCapsList = Array.isArray(caps.capabilities) ? caps.capabilities : [];
    const hasNativeImageGenCapToken = rawCapsList.some(
      (tok) =>
        typeof tok === "string" &&
        ["image_generation", "native_image_gen", "imagegen"].includes(
          tok.trim().toLowerCase(),
        ),
    );
    this.supportsImagePrompt = promptCaps.image === true;
    const supportsNativeImageGen =
      caps.imageGeneration === true ||
      caps.nativeImageGen === true ||
      caps.image_generation === true ||
      promptCaps.imageGeneration === true ||
      toolsCaps.imageGeneration === true ||
      toolsCaps.generateImage === true ||
      hasNativeImageGenCapToken;
    const hasNativeVideoGenCapToken = rawCapsList.some(
      (tok) =>
        typeof tok === "string" &&
        ["video_generation", "native_video_gen", "videogen"].includes(
          tok.trim().toLowerCase(),
        ),
    );
    const supportsNativeVideoGen =
      caps.videoGeneration === true ||
      caps.nativeVideoGen === true ||
      caps.video_generation === true ||
      promptCaps.videoGeneration === true ||
      toolsCaps.videoGeneration === true ||
      toolsCaps.generateVideo === true ||
      hasNativeVideoGenCapToken;
    return {
      protocolVersion: Number(raw.protocolVersion ?? 1),
      supportsHttpMcp: mcpCaps.http === true,
      supportsLoadSession: caps.loadSession === true,
      supportsImagePrompt: this.supportsImagePrompt,
      ...(supportsNativeImageGen ? { supportsNativeImageGen: true } : {}),
      ...(supportsNativeVideoGen ? { supportsNativeVideoGen: true } : {}),
      agentInfo: raw.agentInfo as { name?: string; version?: string } | undefined,
      raw,
    };
  }

  async newSession(
    params: {
      cwd: string;
      mcpServers: Array<Record<string, unknown>>;
    },
    timeoutMs = resolveAcpSessionTimeoutMs(),
  ): Promise<AcpNewSessionResult> {
    const raw = (await this.request(
      "session/new",
      {
        cwd: params.cwd,
        mcpServers: params.mcpServers,
      },
      timeoutMs,
    )) as Record<string, unknown>;
    return {
      sessionId: String(raw.sessionId ?? ""),
      configOptions: Array.isArray(raw.configOptions)
        ? (raw.configOptions as AcpNewSessionResult["configOptions"])
        : [],
      models: raw.models as AcpNewSessionResult["models"],
      raw,
    };
  }

  async loadSession(
    params: {
      sessionId: string;
      cwd: string;
      mcpServers: Array<Record<string, unknown>>;
    },
    timeoutMs = resolveAcpSessionTimeoutMs(),
  ): Promise<AcpNewSessionResult> {
    const raw = (await this.request(
      "session/load",
      {
        sessionId: params.sessionId,
        cwd: params.cwd,
        mcpServers: params.mcpServers,
      },
      timeoutMs,
    )) as Record<string, unknown>;
    return {
      sessionId: String(raw.sessionId ?? params.sessionId),
      configOptions: Array.isArray(raw.configOptions)
        ? (raw.configOptions as AcpNewSessionResult["configOptions"])
        : [],
      models: raw.models as AcpNewSessionResult["models"],
      raw,
    };
  }

  async setConfigOption(
    sessionId: string,
    configId: string,
    value: string,
    timeoutMs = 10_000,
  ): Promise<AcpNewSessionResult["configOptions"]> {
    const raw = (await this.request(
      "session/set_config_option",
      { sessionId, configId, value },
      timeoutMs,
    )) as Record<string, unknown> | null | undefined;
    return Array.isArray(raw?.configOptions)
      ? (raw.configOptions as AcpNewSessionResult["configOptions"])
      : [];
  }

  async setModel(sessionId: string, modelId: string): Promise<void> {
    await this.request(
      "session/set_model",
      { sessionId, modelId },
      10_000,
    );
  }

  /** 动态追加本次消息附带图片的只读白名单路径，避免运行中追发图片被沙箱拦截 */
  addAllowedReadOnlyPaths(paths: ReadonlyArray<string>): void {
    const cleanPaths = paths.map((p) => p.trim()).filter(Boolean);
    if (cleanPaths.length === 0) return;
    const existing = new Set(this.options.sandboxPolicy.allowedReadOnlyPaths ?? []);
    for (const p of cleanPaths) {
      existing.add(p);
    }
    this.options.sandboxPolicy.allowedReadOnlyPaths = Array.from(existing);
  }

  async prompt(
    sessionId: string,
    text: string,
    timeoutOrOptions: number | AcpPromptOptions = 0,
    images?: PromptImageInput[],
  ): Promise<{
    text: string;
    stopReason?: string;
    usage?: AcpPromptUsage | null;
    raw: Record<string, unknown>;
  }> {
    const promptOpts: AcpPromptOptions =
      typeof timeoutOrOptions === "number"
        ? { timeoutMs: timeoutOrOptions, idleTimeoutMs: 0 }
        : {
            timeoutMs: timeoutOrOptions.timeoutMs ?? 0,
            idleTimeoutMs: timeoutOrOptions.idleTimeoutMs ?? 0,
            sessionLogWatch: timeoutOrOptions.sessionLogWatch,
            failFastGraceMs: timeoutOrOptions.failFastGraceMs,
            maxOutputChars: timeoutOrOptions.maxOutputChars,
          };
    const maxOutputChars = resolveAcpMaxPromptChars({
      explicitChars: promptOpts.maxOutputChars ?? this.options.maxOutputChars,
    });
    const promptBlocks: Array<Record<string, unknown>> = [{ type: "text", text }];
    if (this.supportsImagePrompt && images && images.length > 0) {
      for (const img of images) {
        if (img.dataBase64 && img.mimeType) {
          promptBlocks.push({
            type: "image",
            data: img.dataBase64,
            mimeType: img.mimeType,
          });
        }
      }
    }
    const chunks: string[] = [];
    const updateUsageCandidates: unknown[] = [];
    let totalChars = 0;
    let outputTruncated = false;
    const unsubscribe = this.onUpdate((event) => {
      if (event.sessionId && event.sessionId !== sessionId) return;
      const update = (event.update ?? {}) as Record<string, unknown>;
      const sessionUpdate = String(update.sessionUpdate ?? "");
      if (
        sessionUpdate === "usage_update" ||
        sessionUpdate === "usage" ||
        update.usage !== undefined ||
        update.tokenUsage !== undefined ||
        update.token_usage !== undefined ||
        event.usage !== undefined
      ) {
        updateUsageCandidates.push(event);
      }
      if (
        (sessionUpdate === "agent_message_chunk" ||
          sessionUpdate === "agent_thought_chunk") &&
        update.content &&
        typeof update.content === "object"
      ) {
        const content = update.content as { type?: string; text?: string };
        if (
          sessionUpdate === "agent_message_chunk" &&
          typeof content.text === "string" &&
          !outputTruncated
        ) {
          const remaining = maxOutputChars - totalChars;
          if (remaining <= 0) {
            outputTruncated = true;
            chunks.push(`\n[...output truncated at ${maxOutputChars} chars...]`);
          } else if (content.text.length > remaining) {
            chunks.push(content.text.slice(0, remaining));
            chunks.push(`\n[...output truncated at ${maxOutputChars} chars...]`);
            totalChars = maxOutputChars;
            outputTruncated = true;
          } else {
            chunks.push(content.text);
            totalChars += content.text.length;
          }
        }
      }
    });

    try {
      const logWatch = promptOpts.sessionLogWatch ?? this.options.sessionLogWatch;
      const initialLogSnapshot = logWatch
        ? await this.snapshotInitialLogOffsetsAsync(logWatch)
        : undefined;
      const explicitGraceMs = promptOpts.failFastGraceMs ?? this.options.failFastGraceMs;
      let detachFailFast: (() => void) | null = null;
      const raw = (await this.requestInternal(
        "session/prompt",
        {
          sessionId,
          prompt: promptBlocks,
        },
        promptOpts,
        (abortRpc) => {
          let graceTimer: ReturnType<typeof setTimeout> | null = null;
          let pendingFatal: AcpProviderStreamError | null = null;
          let disposed = false;

          const clearGrace = () => {
            if (graceTimer) {
              clearTimeout(graceTimer);
              graceTimer = null;
            }
            pendingFatal = null;
          };

          const scheduleAbort = (err: AcpProviderStreamError) => {
            if (disposed) return;
            if (pendingFatal && pendingFatal.category !== "rate_limited") {
              return;
            }
            clearGrace();
            pendingFatal = err;
            const graceMs =
              explicitGraceMs !== undefined
                ? Math.max(0, explicitGraceMs)
                : err.category === "rate_limited"
                  ? DEFAULT_RATE_LIMIT_FAIL_FAST_GRACE_MS
                  : DEFAULT_FAIL_FAST_GRACE_MS;
            if (graceMs === 0) {
              const target = pendingFatal;
              clearGrace();
              void this.cancel(sessionId);
              abortRpc(target);
              return;
            }
            graceTimer = setTimeout(() => {
              graceTimer = null;
              if (disposed || !pendingFatal) return;
              const target = pendingFatal;
              pendingFatal = null;
              void this.cancel(sessionId);
              abortRpc(target);
            }, graceMs);
            graceTimer.unref?.();
          };

          const onProviderErr = (err: AcpProviderStreamError) => {
            scheduleAbort(err);
          };
          const onHealthyActivity = () => {
            if (pendingFatal) {
              clearGrace();
            }
          };

          this.providerErrorListeners.add(onProviderErr);
          this.activityListeners.add(onHealthyActivity);
          const stopLogTailer = logWatch
            ? this.startSessionLogTailer(
                sessionId,
                logWatch,
                (parsed) => {
                  scheduleAbort(new AcpProviderStreamError(parsed));
                },
                initialLogSnapshot,
              )
            : () => undefined;

          detachFailFast = () => {
            disposed = true;
            clearGrace();
            this.providerErrorListeners.delete(onProviderErr);
            this.activityListeners.delete(onHealthyActivity);
            stopLogTailer();
          };
          return detachFailFast;
        },
      )) as Record<string, unknown>;
      return {
        text: chunks.join(""),
        stopReason:
          typeof raw.stopReason === "string" ? raw.stopReason : undefined,
        usage: extractAcpUsageMetrics(raw, updateUsageCandidates),
        raw,
      };
    } finally {
      unsubscribe();
    }
  }

  notify(method: string, params: Record<string, unknown>): void {
    if (!this.isAlive() || this.child.stdin.destroyed) return;
    const payload = JSON.stringify({ jsonrpc: "2.0", method, params });
    this.child.stdin.write(`${payload}\n`);
  }

  async cancel(sessionId: string): Promise<void> {
    if (!this.isAlive()) return;
    // ACP defines session/cancel as a JSON-RPC notification (no id/response expected)
    this.notify("session/cancel", { sessionId });
  }

  async close(): Promise<void> {
    if (this.stderrNoNewlineTimer) {
      clearTimeout(this.stderrNoNewlineTimer);
      this.stderrNoNewlineTimer = null;
    }
    if (this.exited) {
      return;
    }
    try {
      this.child.stdin.end();
    } catch {}

    if (process.platform === "win32") {
      const waitClosed = (ms: number) =>
        new Promise<boolean>((resolve) => {
          if (this.exited) return resolve(true);
          const onClose = () => {
            clearTimeout(timer);
            resolve(true);
          };
          const timer = setTimeout(() => {
            this.child.removeListener("close", onClose);
            resolve(this.exited);
          }, ms);
          timer.unref?.();
          this.child.once("close", onClose);
        });

      const closedGracefully = await waitClosed(this.usesCmdWrapper ? 200 : 300);
      if (!closedGracefully && !this.exited) {
        if (this.child.pid) {
          await killWindowsProcessTree(this.child.pid);
        }
        if (!this.exited) {
          try {
            this.child.kill();
          } catch {}
          await waitClosed(1000);
        }
      }
      return;
    }

    const childPid = this.child.pid;
    if (!childPid || !killPosixProcessTree(childPid, "SIGTERM")) {
      try {
        this.child.kill("SIGTERM");
      } catch {}
    }
    await new Promise<void>((resolve) => {
      if (this.exited) return resolve();
      const t = setTimeout(() => {
        if (!this.exited) {
          if (!childPid || !killPosixProcessTree(childPid, "SIGKILL")) {
            try {
              this.child.kill("SIGKILL");
            } catch {}
          }
        }
        resolve();
      }, 1200);
      t.unref?.();
      this.child.once("close", () => {
        clearTimeout(t);
        resolve();
      });
    });
  }

  request(
    method: string,
    params: Record<string, unknown>,
    timeoutOrOptions: number | AcpPromptOptions = this.defaultTimeoutMs,
  ): Promise<unknown> {
    return this.requestInternal(method, params, timeoutOrOptions);
  }

  private requestInternal(
    method: string,
    params: Record<string, unknown>,
    timeoutOrOptions: number | AcpPromptOptions = this.defaultTimeoutMs,
    attachAbort?: (abort: (err: Error) => void) => () => void,
  ): Promise<unknown> {
    if (!this.isAlive()) {
      return Promise.reject(new Error(`ACP process is not running (${method})`));
    }
    const timeoutMs =
      typeof timeoutOrOptions === "number"
        ? timeoutOrOptions
        : (timeoutOrOptions.timeoutMs ?? this.defaultTimeoutMs);
    const idleTimeoutMs =
      typeof timeoutOrOptions === "number"
        ? 0
        : (timeoutOrOptions.idleTimeoutMs ?? 0);

    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      let idleTimer: ReturnType<typeof setTimeout> | null = null;
      let timer: ReturnType<typeof setTimeout> | null = null;
      let lastActivityAt = Date.now();

      const onActivity = () => {
        lastActivityAt = Date.now();
      };

      const scheduleIdleCheck = (delayMs: number) => {
        if (idleTimeoutMs <= 0) return;
        idleTimer = setTimeout(() => {
          idleTimer = null;
          const cur = this.pending.get(id);
          if (!cur) return;
          const elapsed = Date.now() - lastActivityAt;
          if (elapsed < idleTimeoutMs) {
            scheduleIdleCheck(Math.max(10, idleTimeoutMs - elapsed));
            return;
          }
          this.pending.delete(id);
          cur.cleanup?.();
          if (cur.timer) clearTimeout(cur.timer);
          const stderrHint = redactSensitiveText(
            this.stderrTail.replace(/\s+/g, " ").trim().slice(-300),
          );
          cur.reject(
            new Error(
              stderrHint
                ? `ACP request '${method}' idle for ${idleTimeoutMs}ms without any activity (stderr: ${stderrHint})`
                : `ACP request '${method}' idle for ${idleTimeoutMs}ms without any activity`,
            ),
          );
        }, delayMs);
        idleTimer.unref?.();
      };

      let detachAbort: (() => void) | null = null;
      const cleanup = () => {
        this.activityListeners.delete(onActivity);
        if (idleTimer) {
          clearTimeout(idleTimer);
          idleTimer = null;
        }
        if (detachAbort) {
          const fn = detachAbort;
          detachAbort = null;
          fn();
        }
      };

      const abortPending = (err: Error) => {
        const cur = this.pending.get(id);
        if (!cur) return;
        this.pending.delete(id);
        cur.cleanup?.();
        if (cur.timer) clearTimeout(cur.timer);
        cur.reject(err);
      };

      if (attachAbort) {
        detachAbort = attachAbort(abortPending);
      }

      timer =
        timeoutMs > 0
          ? setTimeout(() => {
              const cur = this.pending.get(id);
              if (!cur) return;
              this.pending.delete(id);
              cur.cleanup?.();
              const stderrHint = redactSensitiveText(
                this.stderrTail.replace(/\s+/g, " ").trim().slice(-300),
              );
              const timeoutMsg = stderrHint
                ? `ACP request '${method}' timed out after ${timeoutMs}ms (stderr: ${stderrHint})`
                : `ACP request '${method}' timed out after ${timeoutMs}ms`;
              cur.reject(new Error(timeoutMsg));
            }, timeoutMs)
          : null;
      timer?.unref?.();

      if (idleTimeoutMs > 0) {
        this.activityListeners.add(onActivity);
        scheduleIdleCheck(idleTimeoutMs);
      }

      this.pending.set(id, { resolve, reject, timer, cleanup });
      if (
        !this.isAlive() ||
        !this.child.stdin ||
        this.child.stdin.destroyed ||
        this.child.stdin.writableEnded ||
        !this.child.stdin.writable
      ) {
        this.pending.delete(id);
        cleanup();
        if (timer) clearTimeout(timer);
        const endedErr = new Error(`ACP stdin unavailable (${method})`) as Error & {
          code?: string;
        };
        endedErr.code = "ACP_SESSION_ENDED";
        reject(endedErr);
        return;
      }
      const payload = JSON.stringify({ jsonrpc: "2.0", id, method, params });
      try {
        this.child.stdin.write(`${payload}\n`, (writeErr) => {
          if (writeErr) {
            const cur = this.pending.get(id);
            if (cur) {
              this.pending.delete(id);
              cur.cleanup?.();
              if (cur.timer) clearTimeout(cur.timer);
              cur.reject(writeErr);
            }
          }
        });
      } catch (syncWriteErr) {
        const cur = this.pending.get(id);
        if (cur) {
          this.pending.delete(id);
          cur.cleanup?.();
          if (cur.timer) clearTimeout(cur.timer);
          const wrapped =
            syncWriteErr instanceof Error
              ? (syncWriteErr as Error & { code?: string })
              : (new Error(String(syncWriteErr)) as Error & { code?: string });
          if (!wrapped.code) wrapped.code = "ACP_SESSION_ENDED";
          cur.reject(wrapped);
        }
      }
    });
  }

  private emitActivity(): void {
    for (const listener of Array.from(this.activityListeners)) {
      try {
        listener();
      } catch (err) {
        console.warn(
          "[acp-client] activity listener error:",
          redactSensitiveText(err instanceof Error ? err.message : String(err)),
        );
      }
    }
  }

  private handleStdoutChunk(chunk: string): void {
    if (!chunk) return;
    this.stdoutBuf += chunk;
    let lineStart = 0;
    let searchFrom = this.stdoutSearchOffset;
    for (;;) {
      const idx = this.stdoutBuf.indexOf("\n", searchFrom);
      if (idx === -1) break;
      const rawLine = this.stdoutBuf.slice(lineStart, idx);
      lineStart = idx + 1;
      searchFrom = lineStart;
      const line = rawLine.replace(/^\uFEFF/, "").trim();
      if (!line) continue;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }
      try {
        this.dispatchIncomingMessage(msg);
      } catch (err) {
        console.warn(
          "[acp-client] dispatchIncomingMessage error:",
          redactSensitiveText(err instanceof Error ? err.message : String(err)),
        );
      }
    }
    if (lineStart > 0) {
      this.stdoutBuf = this.stdoutBuf.slice(lineStart);
      this.stdoutSearchOffset = this.stdoutBuf.length;
    } else {
      this.stdoutSearchOffset = this.stdoutBuf.length;
    }
  }

  private dispatchIncomingMessage(msg: Record<string, unknown>): void {
    // Inbound request from Agent to Client (has both method and id)
    if (typeof msg.method === "string" && msg.id !== undefined) {
      this.emitActivity();
      try {
        this.handleAgentRequest(
          msg.id as string | number,
          msg.method,
          (msg.params ?? {}) as Record<string, unknown>,
        );
      } catch (err) {
        console.warn(
          "[acp-client] handleAgentRequest error:",
          redactSensitiveText(err instanceof Error ? err.message : String(err)),
        );
      }
      return;
    }

    // Notification from Agent
    if (typeof msg.method === "string") {
      if (msg.method === "session/update") {
        const params = (msg.params ?? {}) as Record<string, unknown>;
        const update = (params.update ?? {}) as Record<string, unknown>;
        const sessionUpdate = String(update.sessionUpdate ?? "");
        const isExplicitErrorUpdate =
          sessionUpdate === "error" ||
          sessionUpdate === "session_error" ||
          sessionUpdate === "turn_error" ||
          (update.error !== undefined && update.error !== null);
        if (isExplicitErrorUpdate) {
          const rawErr = update.error;
          const errText =
            typeof rawErr === "string"
              ? rawErr
              : rawErr &&
                  typeof rawErr === "object" &&
                  typeof (rawErr as { message?: unknown }).message === "string"
                ? String((rawErr as { message: string }).message)
                : typeof update.message === "string"
                  ? update.message
                  : JSON.stringify(rawErr ?? "");
          const parsedErr = detectAcpFatalProviderError(errText, {
            source: "session_update",
          });
          if (parsedErr) {
            this.emitProviderError(parsedErr);
            return;
          }
        }
        this.emitActivity();
        for (const listener of Array.from(this.updateListeners)) {
          try {
            listener(params);
          } catch (err) {
            console.warn(
              "[acp-client] update listener error:",
              redactSensitiveText(err instanceof Error ? err.message : String(err)),
            );
          }
        }
      }
      return;
    }

    // Response to our outbound request
    if (msg.id !== undefined) {
      const idKey = msg.id as string | number;
      const pending = this.pending.get(idKey);
      if (!pending) return;
      this.pending.delete(idKey);
      pending.cleanup?.();
      if (pending.timer) clearTimeout(pending.timer);

      if (msg.error && typeof msg.error === "object") {
        const errObj = msg.error as {
          code?: number;
          message?: string;
          data?: unknown;
        };
        const code = typeof errObj.code === "number" ? errObj.code : -32000;
        const message =
          typeof errObj.message === "string"
            ? errObj.message
            : JSON.stringify(redactSensitiveUnknown(msg.error));
        pending.reject(new AcpRpcError(code, message, errObj.data));
      } else {
        pending.resolve(msg.result);
      }
    }
  }

  private handleAgentRequest(
    id: string | number,
    method: string,
    params: Record<string, unknown>,
  ): void {
    if (method === "session/request_permission") {
      const decision = evaluatePermissionRequest(this.options.sandboxPolicy, params);
      const result =
        decision.allowed && decision.optionId
          ? { outcome: { outcome: "selected", optionId: decision.optionId } }
          : decision.optionId
            ? { outcome: { outcome: "selected", optionId: decision.optionId } }
            : { outcome: { outcome: "cancelled" } };
      if (this.isAlive() && !this.child.stdin.destroyed) {
        this.child.stdin.write(
          `${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`,
        );
      }
      return;
    }

    // Fallback for client capability methods not enabled by sandbox
    if (this.isAlive() && !this.child.stdin.destroyed) {
      this.child.stdin.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: `Method '${method}' disabled by sandbox` },
        })}\n`,
      );
    }
  }
}
