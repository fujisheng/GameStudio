import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_WORKSPACE_POLICY_CONFIG,
  SCHEDULING_ERROR_META,
  isReadOnlyAnalysisRequest,
  redactSensitiveText,
  type FileAccessMode,
  type ModelDegradationNotice,
  type ReadOnlySandboxLevel,
  type SchedulingErrorCategory,
  type WorkspaceModeV2,
  type WorkspacePolicyConfig,
} from "@gamestudio/protocol";
import {
  detectOpenCodeLocalAuthAndConfig,
  getOpenCodeDataDirs,
  getOpenCodeUserConfigPaths,
  resolveOpenCodeHomeDir,
  resolveProviderReadOnlySandboxLevel,
} from "./acp-provider-registry.js";
import { AcpRuntimeDriver } from "./acp-runtime-driver.js";
import { isParallelResearchTicket } from "./concurrency-policy.js";
import { classifyFailure } from "./failure-recovery.js";
import type { QuotaCooldownRegistry } from "./model-failover.js";
import type { AgentRuntimeDriver, DiscoveredProviderInfo } from "./runtime-driver.js";
import type { SchedulingTicket } from "./types.js";
import { checkFreeDiskSpace, type StatfsFn } from "./workspace/disk-and-locks.js";
import type { WorkspaceManager } from "./workspace/workspace-manager.js";
import { ServiceError } from "../services/json-helpers.js";
import {
  resolveWorkerRouting,
  type WorkerRoutingSettingsLike,
} from "../services/routing-and-skills-service.js";
import type { ProviderFailoverProfile } from "./acp-provider-registry.js";

const DEFAULT_CLI_CACHE_TTL_MS = 120_000;
const DEFAULT_AUTH_CACHE_TTL_MS = 30_000;
const DEFAULT_DISK_CACHE_TTL_MS = 30_000;

const SHARED_MIN_FREE_BYTES = 100 * 1024 * 1024;
const ISOLATED_MIN_FREE_BYTES = 512 * 1024 * 1024;

interface CliBinaryCacheEntry {
  ok: boolean;
  resolvedPath: string | null;
  reason?: string;
  expiresAt: number;
}

interface AuthReadinessCacheEntry {
  ok: boolean;
  category?: "auth_failed" | "credential_expired";
  reason?: string;
  expiresAt: number;
}

interface DirtyAuthEntry {
  category: "auth_failed" | "credential_expired";
  reason: string;
  markedAt: number;
}

interface DiskSpaceCacheEntry {
  freeBytes: number;
  expiresAt: number;
}

const cliBinaryCache = new Map<string, CliBinaryCacheEntry>();
const authReadinessCache = new Map<string, AuthReadinessCacheEntry>();
const dirtyAuthCache = new Map<string, DirtyAuthEntry>();
const diskSpaceCache = new Map<string, DiskSpaceCacheEntry>();

/**
 * Invalidates cached pre-flight checks for a single provider (or all providers
 * and mount roots when `providerId` is omitted).
 */
export function invalidatePreflightCache(providerId?: string): void {
  const target = providerId?.trim();
  if (!target) {
    cliBinaryCache.clear();
    authReadinessCache.clear();
    dirtyAuthCache.clear();
    diskSpaceCache.clear();
    return;
  }
  dirtyAuthCache.delete(target);
  const prefix = `${target}:`;
  for (const key of Array.from(cliBinaryCache.keys())) {
    if (key === target || key.startsWith(prefix)) {
      cliBinaryCache.delete(key);
    }
  }
  for (const key of Array.from(authReadinessCache.keys())) {
    if (key === target || key.startsWith(prefix)) {
      authReadinessCache.delete(key);
    }
  }
}

/**
 * Records a negative auth marker immediately after a runtime `auth_failed` or
 * `credential_expired` failure so subsequent launches fail fast in pre-flight
 * without creating worktrees or spawning doomed CLI processes.
 */
export function markProviderAuthDirty(
  providerId: string,
  reason: string,
  category: "auth_failed" | "credential_expired" = "auth_failed",
): void {
  const key = providerId.trim();
  if (!key) return;
  dirtyAuthCache.set(key, {
    category,
    reason: redactSensitiveText(reason).slice(0, 500) || SCHEDULING_ERROR_META[category].labelZh,
    markedAt: Date.now(),
  });
  const prefix = `${key}:`;
  for (const cacheKey of Array.from(authReadinessCache.keys())) {
    if (cacheKey === key || cacheKey.startsWith(prefix)) {
      authReadinessCache.delete(cacheKey);
    }
  }
}

/** Returns whether a provider currently holds a dirty auth negative-cache marker. */
export function getProviderDirtyAuthMarker(providerId: string): DirtyAuthEntry | null {
  return dirtyAuthCache.get(providerId.trim()) ?? null;
}

/**
 * Resolves a provider's read-only sandbox capability level without forcing
 * Layer 5 fallback on mock/test drivers or known built-in CLIs.
 */
export function resolveBuiltinProviderSandboxLevel(
  providerId: string,
  driver?: AgentRuntimeDriver,
  providerInfo?: DiscoveredProviderInfo | null,
): ReadOnlySandboxLevel {
  const desc = driver?.getProviderDescriptor?.(providerId);
  if (desc) {
    return resolveProviderReadOnlySandboxLevel(desc);
  }
  if (providerInfo?.readOnlySandboxLevel) {
    return providerInfo.readOnlySandboxLevel;
  }
  const normalized = providerId.trim().toLowerCase();
  if (normalized === "opencode2" || normalized === "opencode") {
    return "strict";
  }
  if (
    normalized === "antigravity" ||
    normalized === "codex" ||
    normalized === "claude-code" ||
    normalized === "claude"
  ) {
    return "acp_permission_only";
  }
  return "unverified";
}

function computeAuthFileFingerprint(providerId: string): string {
  const normalized = providerId.trim().toLowerCase();
  const candidates: string[] = [];
  if (normalized === "opencode2" || normalized === "opencode") {
    const home = resolveOpenCodeHomeDir();
    candidates.push(path.join(home, ".opencode", "auth.json"));
    for (const dir of getOpenCodeDataDirs()) {
      candidates.push(path.join(dir, "auth.json"));
      candidates.push(path.join(dir, "opencode.db"));
    }
    for (const cfg of getOpenCodeUserConfigPaths()) {
      candidates.push(cfg);
    }
  }
  const parts: string[] = [];
  for (const filePath of candidates) {
    try {
      const st = fs.statSync(filePath);
      parts.push(`${filePath}:${st.size}:${Math.trunc(st.mtimeMs)}`);
    } catch {
      parts.push(`${filePath}:missing`);
    }
  }
  return parts.join("|");
}

function isExecutableAvailable(filePath: string): boolean {
  try {
    if (!fs.existsSync(filePath)) return false;
    if (process.platform !== "win32") {
      fs.accessSync(filePath, fs.constants.X_OK);
    }
    return true;
  } catch {
    return false;
  }
}

export interface PreflightCliCheckResult {
  ok: boolean;
  path?: string | null;
  reason?: string;
}

export interface PreflightAuthCheckResult {
  ok: boolean;
  category?: "auth_failed" | "credential_expired";
  reason?: string;
}

export interface PreflightCheckerOptions {
  driver: AgentRuntimeDriver;
  workspaceManager?: WorkspaceManager;
  statfs?: StatfsFn;
  resolveCliBinary?: (
    providerId: string,
  ) => Promise<PreflightCliCheckResult> | PreflightCliCheckResult;
  checkAuthReadiness?: (input: {
    providerId: string;
    modelId: string | null;
  }) => Promise<PreflightAuthCheckResult> | PreflightAuthCheckResult;
  cliCacheTtlMs?: number;
  authCacheTtlMs?: number;
  diskCacheTtlMs?: number;
  now?: () => number;
}

export interface PreflightRunInput {
  ticket: SchedulingTicket;
  projectRoot: string | null;
  dataDir: string;
  settings: WorkerRoutingSettingsLike;
  providers: ReadonlyArray<DiscoveredProviderInfo>;
  profilesByProvider?: ReadonlyMap<string, ProviderFailoverProfile>;
  cooldowns?: QuotaCooldownRegistry;
  hasImages?: boolean;
  targetWorkspaceMode?: WorkspaceModeV2 | null;
  effectiveModelId?: string | null;
  attemptNo?: number;
}

export type PreflightRunResult =
  | {
      ok: true;
      providerId: string;
      modelId: string | null;
      modelEffort: string | null;
      estimatedWorkspaceMode: WorkspaceModeV2;
      estimatedAccessMode: FileAccessMode;
      readOnlySandboxLevel: ReadOnlySandboxLevel;
      isReadOnlyIntent: boolean;
      resolvedCliPath: string | null;
      degradedFrom: ModelDegradationNotice | null;
      freeDiskBytes: number;
      requiredDiskBytes: number;
    }
  | {
      ok: false;
      failedStep: 1 | 2 | 3 | 4 | 5 | 6;
      category: SchedulingErrorCategory;
      retryable: false;
      requiresUserAction: true;
      summary: string;
      recoveryHint: string;
      estimatedWorkspaceMode?: WorkspaceModeV2;
      estimatedAccessMode?: FileAccessMode;
    };

function buildFailure(
  failedStep: 1 | 2 | 3 | 4 | 5 | 6,
  category: SchedulingErrorCategory,
  summary: string,
  extra?: {
    estimatedWorkspaceMode?: WorkspaceModeV2;
    estimatedAccessMode?: FileAccessMode;
  },
): PreflightRunResult {
  const meta = SCHEDULING_ERROR_META[category];
  return {
    ok: false,
    failedStep,
    category,
    retryable: false,
    requiresUserAction: true,
    summary: redactSensitiveText(summary).replace(/\s+/g, " ").trim().slice(0, 500) || meta.labelZh,
    recoveryHint: meta.defaultRecoveryHintZh,
    ...extra,
  };
}

function isFreeModelIdSimple(modelId: string | null | undefined): boolean {
  if (!modelId) return false;
  const lower = modelId.trim().toLowerCase();
  return lower.endsWith("-free") || lower.includes(":free") || lower === "opencode/big-pickle";
}

/**
 * Lightweight 0-LLM-token Pre-Flight checker executed BEFORE any worktree creation,
 * sparse checkout, or dirty git snapshot commit.
 */
export class PreflightChecker {
  private readonly cliCacheTtlMs: number;
  private readonly authCacheTtlMs: number;
  private readonly diskCacheTtlMs: number;
  private readonly now: () => number;

  constructor(private readonly options: PreflightCheckerOptions) {
    this.cliCacheTtlMs = options.cliCacheTtlMs ?? DEFAULT_CLI_CACHE_TTL_MS;
    this.authCacheTtlMs = options.authCacheTtlMs ?? DEFAULT_AUTH_CACHE_TTL_MS;
    this.diskCacheTtlMs = options.diskCacheTtlMs ?? DEFAULT_DISK_CACHE_TTL_MS;
    this.now = options.now ?? (() => Date.now());
  }

  async run(input: PreflightRunInput): Promise<PreflightRunResult> {
    const nowMs = this.now();
    const { ticket, settings, providers } = input;
    const combinedText = `${ticket.title ?? ""}\n${ticket.mandate ?? ""}`;
    const explicitWritableMode =
      ticket.requestedWorkspaceMode === "sparse_worktree" ||
      ticket.requestedWorkspaceMode === "adaptive_worktree" ||
      ticket.requestedWorkspaceMode === "full_worktree" ||
      ticket.accessMode === "scoped_write" ||
      ticket.accessMode === "full_write";
    const isReadOnlyIntent =
      input.targetWorkspaceMode === "shared_readonly" ||
      ticket.accessMode === "readonly" ||
      ticket.requestedWorkspaceMode === "shared_readonly" ||
      (!explicitWritableMode &&
        (isReadOnlyAnalysisRequest(combinedText) ||
          isParallelResearchTicket(ticket)));

    // Step 1: Intent & permission check (validates read-only vs write access + media cap presence)
    let providerId = ticket.providerId.trim();
    let modelId =
      input.effectiveModelId !== undefined
        ? input.effectiveModelId?.trim() || null
        : ticket.modelId?.trim() || null;
    let modelEffort = ticket.modelEffort?.trim() || null;
    let degradedFrom: ModelDegradationNotice | null =
      ticket.dispatchDecision?.degradedFrom ?? null;

    if (!providerId) {
      return buildFailure(
        1,
        "cli_not_installed",
        "未配置有效执行器 providerId，无法启动任务。",
      );
    }

    // Step 2: Executor & model routing resolution (catches v3.1 mismatches BEFORE worktree!)
    const needsV3RouteCheck =
      settings.dispatchSchemaVersion === 3 &&
      (ticket.dispatchDecision?.resolved === false ||
        (!modelId && ticket.modelSource !== "explicit"));
    if (needsV3RouteCheck) {
      const routing = resolveWorkerRouting({
        explicitTaskType: ticket.taskType,
        explicitActivity: ticket.activityId ?? null,
        explicitDifficulty: ticket.taskDifficulty ?? null,
        requiredCapabilities: ticket.requiredCapabilities ?? null,
        hasImages: input.hasImages === true,
        roleLabel: ticket.roleLabel,
        taskTitle: ticket.title,
        goalMd: ticket.mandate,
        attemptNo: input.attemptNo ?? 1,
        currentProviderId: ticket.providerId,
        currentModelId: ticket.modelId,
        currentEffort: ticket.modelEffort ?? null,
        explicitProviderId:
          ticket.modelSource === "explicit" ? ticket.providerId : undefined,
        explicitModelId:
          ticket.modelSource === "explicit" ? ticket.modelId : undefined,
        allowDifficultyDowngradeInPool: ticket.modelSource !== "explicit",
        allowSoftCapabilityFallbackInPool: ticket.modelSource !== "explicit",
        settings,
        providers,
        profilesByProvider: input.profilesByProvider,
        cooldowns: input.cooldowns,
      });
      if (routing.resolved === false) {
        return buildFailure(
          2,
          routing.errorCategory ?? "model_capability_mismatch",
          routing.reasonSummary ||
            ticket.dispatchDecision?.reasonSummary ||
            "模型池中无满足任务能力要求的可用模型。",
        );
      }
      providerId = routing.providerId;
      modelId = routing.modelId;
      modelEffort = routing.modelEffort ?? modelEffort;
      degradedFrom = routing.degradedFrom ?? degradedFrom;
    }

    const providerInfo = providers.find((p) => p.id === providerId) ?? null;

    // Hard media capability guard against selected model if probed catalog exists
    if (
      providerInfo &&
      Array.isArray(providerInfo.models) &&
      providerInfo.models.length > 0 &&
      modelId
    ) {
      const modelEntry = providerInfo.models.find((m) => m.id === modelId);
      if (
        modelEntry &&
        Array.isArray(modelEntry.probedCapabilities) &&
        modelEntry.probedCapabilities.length > 0
      ) {
        if (
          ticket.requiredCapabilities?.includes("image_generation") &&
          !modelEntry.probedCapabilities.includes("image_generation") &&
          !providerInfo.capabilities?.includes("native_image_gen")
        ) {
          return buildFailure(
            2,
            "model_capability_mismatch",
            `模型 '${providerId}/${modelId}' 不支持 image_generation 能力。`,
          );
        }
        if (
          ticket.requiredCapabilities?.includes("video_generation") &&
          !modelEntry.probedCapabilities.includes("video_generation") &&
          !providerInfo.capabilities?.includes("native_video_gen")
        ) {
          return buildFailure(
            2,
            "model_capability_mismatch",
            `模型 '${providerId}/${modelId}' 不支持 video_generation 能力。`,
          );
        }
      }
    }

    // Step 3: CLI binary availability check (120s TTL cache)
    const binHint = providerInfo?.resolvedPath ?? "";
    const cliCacheKey = `${providerId}:${binHint}`;
    let cliCheck = cliBinaryCache.get(cliCacheKey);
    if (!cliCheck || cliCheck.expiresAt <= nowMs) {
      let ok = true;
      let resolvedPath: string | null = providerInfo?.resolvedPath ?? null;
      let reason: string | undefined;

      if (this.options.resolveCliBinary) {
        const res = await this.options.resolveCliBinary(providerId);
        ok = res.ok;
        resolvedPath = res.path ?? null;
        reason = res.reason;
      } else if (this.options.driver instanceof AcpRuntimeDriver) {
        const desc = this.options.driver.getProviderDescriptor(providerId);
        if (!desc) {
          ok = false;
          reason = `ACP provider '${providerId}' is not registered`;
        } else {
          const bin = this.options.driver.getRegistry().resolveProviderBinary(desc);
          if (!bin || !isExecutableAvailable(bin)) {
            ok = false;
            reason = `ACP executable for provider '${providerId}' not found or not executable`;
          } else {
            resolvedPath = bin;
          }
        }
      } else if (providerInfo && providerInfo.available === false) {
        ok = false;
        reason =
          providerInfo.error?.trim() ||
          `CLI provider '${providerId}' is unavailable`;
      }

      cliCheck = {
        ok,
        resolvedPath,
        ...(reason ? { reason: redactSensitiveText(reason) } : {}),
        expiresAt: nowMs + this.cliCacheTtlMs,
      };
      cliBinaryCache.set(cliCacheKey, cliCheck);
    }
    if (!cliCheck.ok) {
      return buildFailure(
        3,
        "cli_not_installed",
        cliCheck.reason || `未检测到执行器 '${providerId}' 的 CLI 可执行文件。`,
      );
    }

    // Step 4: Model & auth credential readiness check (30s TTL cache + dirty negative cache)
    const dirtyAuth = dirtyAuthCache.get(providerId);
    if (dirtyAuth) {
      return buildFailure(4, dirtyAuth.category, dirtyAuth.reason);
    }

    const authFingerprint = computeAuthFileFingerprint(providerId);
    const authCacheKey = `${providerId}:${modelId ?? ""}:${authFingerprint}`;
    let authCheck = authReadinessCache.get(authCacheKey);
    if (!authCheck || authCheck.expiresAt <= nowMs) {
      let ok = true;
      let category: "auth_failed" | "credential_expired" | undefined;
      let reason: string | undefined;

      if (this.options.checkAuthReadiness) {
        const res = await this.options.checkAuthReadiness({
          providerId,
          modelId,
        });
        ok = res.ok;
        category = res.category ?? (res.ok ? undefined : "auth_failed");
        reason = res.reason;
      } else {
        if (providerInfo?.error) {
          const fk = classifyFailure(providerInfo.error);
          if (fk === "fatal_auth") {
            ok = false;
            category = /expired|invalid_grant/i.test(providerInfo.error)
              ? "credential_expired"
              : "auth_failed";
            reason = providerInfo.error;
          }
        }
        if (ok && providerInfo?.models && modelId) {
          const matchedModel = providerInfo.models.find((m) => m.id === modelId);
          if (matchedModel?.authStatus === "unauthenticated") {
            ok = false;
            category = "auth_failed";
            reason = `模型 '${providerId}/${modelId}' 当前未登录或认证无效 (unauthenticated)。`;
          }
        }
        if (
          ok &&
          this.options.driver instanceof AcpRuntimeDriver &&
          (providerId === "opencode2" || providerId === "opencode")
        ) {
          const authState = detectOpenCodeLocalAuthAndConfig();
          const modelPrefix = modelId?.includes("/")
            ? modelId.split("/")[0]!.trim().toLowerCase()
            : "";
          const modelMarkedAuthed = Boolean(
            modelId &&
              providerInfo?.models?.some(
                (m) => m.id === modelId && m.authStatus === "authenticated",
              ),
          );
          if (modelId) {
            if (
              !isFreeModelIdSimple(modelId) &&
              !modelMarkedAuthed &&
              modelPrefix &&
              !authState.authenticatedProviders.has(modelPrefix)
            ) {
              ok = false;
              category = "auth_failed";
              reason = `OpenCode 模型 '${modelId}' 所属 provider '${modelPrefix}' 未完成认证。`;
            }
          } else if (authState.authenticatedProviders.size === 0) {
            const hasFreeModel = Boolean(
              providerInfo?.models?.some(
                (m) => m.authStatus === "authenticated" || isFreeModelIdSimple(m.id),
              ),
            );
            if (!hasFreeModel) {
              ok = false;
              category = "auth_failed";
              reason = "OpenCode 未检测到任何已认证的模型凭证 (auth.json / opencode.db)。";
            }
          }
        }
      }

      authCheck = {
        ok,
        ...(category ? { category } : {}),
        ...(reason ? { reason: redactSensitiveText(reason) } : {}),
        expiresAt: nowMs + this.authCacheTtlMs,
      };
      authReadinessCache.set(authCacheKey, authCheck);
    }

    if (!authCheck.ok) {
      return buildFailure(
        4,
        authCheck.category ?? "auth_failed",
        authCheck.reason || `执行器 '${providerId}' 尚未完成认证或凭证已失效。`,
      );
    }

    // Step 5: Read-only workspace mode & target scope estimation (ZERO git writes/snapshots!)
    const policy: WorkspacePolicyConfig =
      this.options.workspaceManager?.getProjectWorkspacePolicy(ticket.projectId) ??
      DEFAULT_WORKSPACE_POLICY_CONFIG;
    const readOnlySandboxLevel = resolveBuiltinProviderSandboxLevel(
      providerId,
      this.options.driver,
      providerInfo,
    );

    let estimatedWorkspaceMode: WorkspaceModeV2;
    let estimatedAccessMode: FileAccessMode;
    if (input.targetWorkspaceMode) {
      estimatedWorkspaceMode = input.targetWorkspaceMode;
      estimatedAccessMode =
        estimatedWorkspaceMode === "shared_readonly"
          ? "readonly"
          : estimatedWorkspaceMode === "full_worktree"
            ? "full_write"
            : "scoped_write";
    } else if (ticket.requestedWorkspaceMode) {
      estimatedWorkspaceMode = ticket.requestedWorkspaceMode;
      estimatedAccessMode =
        ticket.accessMode ??
        (estimatedWorkspaceMode === "shared_readonly"
          ? "readonly"
          : estimatedWorkspaceMode === "full_worktree"
            ? "full_write"
            : "scoped_write");
    } else if (isReadOnlyIntent) {
      estimatedWorkspaceMode = policy.readonlyMode;
      estimatedAccessMode = "readonly";
    } else if (ticket.workspaceMode === "serial_shared") {
      estimatedWorkspaceMode = "shared_readonly";
      estimatedAccessMode = "scoped_write";
    } else {
      estimatedWorkspaceMode = policy.defaultMode;
      estimatedAccessMode =
        estimatedWorkspaceMode === "full_worktree" ? "full_write" : "scoped_write";
    }

    // Step 6: Disk space check (30s TTL cache per mount root)
    const diskTargetDir =
      input.projectRoot && fs.existsSync(input.projectRoot)
        ? input.projectRoot
        : input.dataDir;
    const requiredDiskBytes =
      estimatedWorkspaceMode === "shared_readonly"
        ? SHARED_MIN_FREE_BYTES
        : ISOLATED_MIN_FREE_BYTES;
    let freeDiskBytes = 0;
    const canUseDiskCache = !this.options.statfs;
    const diskCacheKey = path.resolve(diskTargetDir);
    const cachedDisk = canUseDiskCache ? diskSpaceCache.get(diskCacheKey) : undefined;
    if (cachedDisk && cachedDisk.expiresAt > nowMs) {
      freeDiskBytes = cachedDisk.freeBytes;
      if (freeDiskBytes < requiredDiskBytes) {
        return buildFailure(
          6,
          "disk_space_low",
          `目标磁盘剩余空间不足（当前 ${Math.round(freeDiskBytes / (1024 * 1024))}MB，需要至少 ${Math.round(requiredDiskBytes / (1024 * 1024))}MB）。`,
          { estimatedWorkspaceMode, estimatedAccessMode },
        );
      }
    } else {
      try {
        const diskRes = await checkFreeDiskSpace(diskTargetDir, 0, 0, {
          statfs: this.options.statfs,
          minFreeBytesOverride: requiredDiskBytes,
        });
        freeDiskBytes = diskRes.freeBytes;
        if (canUseDiskCache) {
          diskSpaceCache.set(diskCacheKey, {
            freeBytes: freeDiskBytes,
            expiresAt: nowMs + this.diskCacheTtlMs,
          });
        }
      } catch (err) {
        if (err instanceof ServiceError && err.code === "INSUFFICIENT_DISK_SPACE") {
          return buildFailure(6, "disk_space_low", err.message, {
            estimatedWorkspaceMode,
            estimatedAccessMode,
          });
        }
        // Non-statfs filesystem issues should not falsely block pre-flight
        freeDiskBytes = requiredDiskBytes;
      }
    }

    return {
      ok: true,
      providerId,
      modelId,
      modelEffort,
      estimatedWorkspaceMode,
      estimatedAccessMode,
      readOnlySandboxLevel,
      isReadOnlyIntent,
      resolvedCliPath: cliCheck.resolvedPath,
      degradedFrom,
      freeDiskBytes,
      requiredDiskBytes,
    };
  }
}
