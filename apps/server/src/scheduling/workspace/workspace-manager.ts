import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import {
  DEFAULT_WORKSPACE_POLICY_CONFIG,
  FullCheckoutReasonCodeSchema,
  normalizeWorkspacePolicyConfig,
  redactSensitiveText,
  type CheckoutProgress,
  type ExecutionPhase,
  type FileAccessMode,
  type FullCheckoutReasonCode,
  type ReadOnlySandboxLevel,
  type ReadonlyAnalysisTargetMode,
  type WorkspaceDiffTransferMethod,
  type WorkspaceLeaseStatus,
  type WorkspaceLeaseSummary,
  type WorkspaceLfsMode,
  type WorkspaceModeV2,
  type WorkspacePolicyConfig,
  type WorkspaceSetupPolicy,
  type WorkspaceUpgradeEvent,
  type WorkspaceUpgradeTriggerSource,
} from "@gamestudio/protocol";
import { logRuntimeEvent } from "../../lib/runtime-log.js";
import { ServiceError } from "../../services/json-helpers.js";
import { runProjectWorktreeSetupHooks } from "./worktree-setup-hooks.js";
import {
  extractShortTicketId,
  resolveNodeModulesSymlinkType,
  runGitExec,
  WorktreeManager,
} from "../worktree-manager.js";
import {
  checkFreeDiskSpace,
  WorkspacePrepSemaphorePool,
  WorkspaceWriteLock,
  type StatfsFn,
} from "./disk-and-locks.js";
import {
  canSafelyDeleteWorkspace,
  captureWorkspaceIntegritySnapshot,
  verifyReadOnlyIntegrity,
  type SafeDeleteWorkspaceDeps,
  type WorkspaceIntegritySnapshot,
} from "./integrity-guard.js";
import {
  computeAlwaysIncludeForProfile,
  detectProjectWorkspaceProfile,
  lfsPatternMatchesPath,
  UnityAsmdefGraphResolver,
  UnityMetaCompanionResolver,
  type ProjectWorkspaceProfile,
} from "./unity-workspace-analyzer.js";

const FORBIDDEN_SECRET_PATH_PATTERNS: ReadonlyArray<RegExp> = [
  /(?:^|\/)\.env(?:\..+)?$/i,
  /\.pem$/i,
  /\.key$/i,
  /\.p12$/i,
  /\.pfx$/i,
  /id_rsa|id_ed25519/i,
  /credentials?\.json$/i,
  /secrets?\.(?:json|ya?ml|toml|env|txt)$/i,
  /(?:^|\/)\.git(?:\/|$)/i,
];

const WORKSPACE_MODE_RANK: Readonly<Record<WorkspaceModeV2, number>> = {
  shared_readonly: 0,
  sparse_worktree: 1,
  adaptive_worktree: 2,
  full_worktree: 3,
};

const MAX_READ_REPO_FILE_BYTES = 128 * 1024;

export function isForbiddenSecretPath(relPosix: string): boolean {
  const clean = relPosix.replace(/\\/g, "/").replace(/^\.\//, "");
  return FORBIDDEN_SECRET_PATH_PATTERNS.some((pat) => pat.test(clean));
}

export function normalizeRepoRelPath(raw: string): string {
  return raw
    .replace(/\\/g, "/")
    .trim()
    .replace(/^\.\//, "")
    .replace(/\/+/g, "/")
    .replace(/\/$/, "");
}

export function assertSafeRepoRelPath(
  raw: string,
  options: { allowDot?: boolean; allowSecret?: boolean } = {},
): string {
  const cleaned = normalizeRepoRelPath(raw);
  if (cleaned === "" || cleaned === ".") {
    if (options.allowDot) return "";
    throw new ServiceError("不允许为空路径或根目录路径", 403, "READ_PATH_FORBIDDEN");
  }
  if (
    cleaned.startsWith("/") ||
    /^[a-zA-Z]:/.test(cleaned) ||
    cleaned.includes("\0")
  ) {
    throw new ServiceError("不允许访问绝对路径或非法路径", 403, "READ_PATH_FORBIDDEN");
  }
  const segments = cleaned.split("/");
  if (segments.some((s) => s === "..")) {
    throw new ServiceError("不允许路径穿越 (..)", 403, "READ_PATH_FORBIDDEN");
  }
  if (!options.allowSecret && isForbiddenSecretPath(cleaned)) {
    throw new ServiceError("禁止访问密钥或敏感配置文件", 403, "READ_SECRET_PATH_FORBIDDEN");
  }
  return cleaned;
}

function sanitizeSegment(raw: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9._-]/g, "_");
  return cleaned.slice(0, 120) || "default";
}

function sanitizeSlug(raw: string | undefined): string {
  const cleaned = (raw ?? "task")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return cleaned || "task";
}

function isContainedPath(rootReal: string, candidateReal: string): boolean {
  const r = process.platform === "win32" ? rootReal.toLowerCase() : rootReal;
  const c = process.platform === "win32" ? candidateReal.toLowerCase() : candidateReal;
  return c === r || c.startsWith(r + path.sep);
}

function toPosixDirOrPattern(p: string): string {
  return normalizeRepoRelPath(p).replace(/^\//, "");
}

function isPathCoveredBySparsePatterns(
  relPosix: string,
  sparsePatterns: ReadonlyArray<string>,
  useNoCone: boolean,
): boolean {
  const clean = normalizeRepoRelPath(relPosix);
  if (!clean) return false;
  if (!useNoCone) {
    // Cone mode always includes root-level files and direct files of ancestor dirs of selected dirs
    if (!clean.includes("/")) return true;
    const parentDir = path.posix.dirname(clean);
    for (const rawPat of sparsePatterns) {
      const pat = normalizeRepoRelPath(rawPat);
      if (!pat) continue;
      if (clean === pat || clean.startsWith(`${pat}/`)) return true;
      if (pat === parentDir || pat.startsWith(`${parentDir}/`)) return true;
    }
    return false;
  }
  for (const rawPat of sparsePatterns) {
    const pat = rawPat.trim();
    if (!pat || pat.startsWith("!")) continue;
    const norm = normalizeRepoRelPath(pat.replace(/^\/+/, ""));
    if (!norm) continue;
    if (clean === norm || clean.startsWith(`${norm}/`) || lfsPatternMatchesPath(norm, clean)) {
      return true;
    }
  }
  return false;
}

export interface WorkerRuntimeEnv {
  runtimeRoot: string;
  logsDir: string;
  tmpDir: string;
  cacheDir: string;
  reportsDir: string;
  skillsDir: string;
  configDir: string;
}

export interface GitCapabilitiesInfo {
  available: boolean;
  version: string;
  major: number;
  minor: number;
  patch: number;
  supportsSparseCheckout: boolean;
  supportsSparseIndex: boolean;
  supportsWorktreeConfig: boolean;
}

export interface WorkspaceProgressEvent {
  phase: ExecutionPhase;
  workspaceId: string;
  mode: WorkspaceModeV2;
  progress?: CheckoutProgress;
  detail?: string;
}

export interface WorkspaceLeaseRecord extends WorkspaceLeaseSummary {
  runtimeEnv: WorkerRuntimeEnv;
  integrityBefore?: WorkspaceIntegritySnapshot | null;
}

export interface PrepareWorkspaceParams {
  projectId: string;
  projectRoot: string;
  ticketId: string;
  attemptNo?: number;
  requestedMode: WorkspaceModeV2;
  accessMode?: FileAccessMode;
  targetPaths?: string[];
  targetBranch?: string | null;
  baseCommitSha?: string | null;
  slug?: string;
  analysisTargetMode?: ReadonlyAnalysisTargetMode;
  readOnlySandboxLevel?: ReadOnlySandboxLevel;
  userAuthorizedWrite?: boolean;
  fullCheckoutReason?: FullCheckoutReasonCode | string | null;
  fullCheckoutDetail?: string | null;
  lfsMode?: WorkspaceLfsMode;
  lfsIncludePaths?: string[];
  useNoCone?: boolean;
  skipSubmodules?: boolean;
  setupPolicy?: WorkspaceSetupPolicy;
  userExplicitFullCheckout?: boolean;
  onProgress?: (event: WorkspaceProgressEvent) => void;
}

export interface ExpandWorkspacePathsOptions {
  includeMeta?: boolean;
  resolveAsmdef?: boolean;
  pullLfs?: boolean;
  reason?: string;
}

export interface ExpandWorkspacePathsResult {
  ok: boolean;
  errorCode?: "EXPANSION_BUDGET_EXCEEDED" | "WORKSPACE_NOT_EXPANDABLE";
  message?: string;
  addedPaths: string[];
  sparsePaths: string[];
  expandedPaths: string[];
  pulledLfsPaths: string[];
  estimatedBytes: number;
  maxAllowedBytes: number;
}

export interface UpgradeWorkspaceParams {
  workspaceId: string;
  targetMode: WorkspaceModeV2;
  reason: string;
  targetPaths?: string[];
  fullCheckoutReason?: FullCheckoutReasonCode | string | null;
  userAuthorizedWrite?: boolean;
  approvedByUserId?: string | null;
  userExplicitFullCheckout?: boolean;
  forcePatchTransfer?: boolean;
  lfsMode?: WorkspaceLfsMode;
  onProgress?: (event: WorkspaceProgressEvent) => void;
}

export type UpgradeWorkspaceResult =
  | {
      status: "approval_required";
      upgradeEventId: string;
      fromWorkspaceId: string;
      fromMode: WorkspaceModeV2;
      toMode: WorkspaceModeV2;
      estimatedDeltaBytes: number;
      estimatedDeltaFiles: number;
      reason: string;
      fullCheckoutReason: string | null;
    }
  | {
      status: "completed";
      upgradeEventId: string;
      fromWorkspaceId: string;
      toWorkspaceId: string;
      fromMode: WorkspaceModeV2;
      toMode: WorkspaceModeV2;
      diffTransferMethod: WorkspaceDiffTransferMethod;
      lease: WorkspaceLeaseRecord;
    };

export interface WorkspaceManagerOptions {
  db: Database.Database;
  dataDir: string;
  worktrees?: WorktreeManager;
  statfs?: StatfsFn;
  hasGitLfsOverride?: () => Promise<boolean>;
  isUnityEditorLockActive?: (unityProjectPath: string) => Promise<boolean>;
  minFreeDiskGbOverride?: number;
  defaultPrepConcurrencyOverride?: number;
}

interface WorkspaceLeaseRow {
  workspace_id: string;
  project_id: string;
  ticket_id: string | null;
  parent_workspace_id: string | null;
  mode: WorkspaceModeV2;
  access_mode: FileAccessMode;
  root_path: string;
  runtime_dir: string;
  branch_name: string | null;
  base_commit_sha: string | null;
  target_branch: string | null;
  analysis_target_mode: ReadonlyAnalysisTargetMode | null;
  dirty_at_start: number;
  sparse_paths_json: string;
  expanded_paths_json: string;
  lfs_mode: WorkspaceLfsMode;
  pulled_lfs_json: string;
  full_checkout_reason: string | null;
  user_authorized_write: number;
  fallback_reason: string | null;
  lock_mode: "shared_read" | "exclusive_write";
  lock_holder_id: string | null;
  estimated_bytes: number;
  actual_disk_bytes: number;
  checked_out_files: number;
  prep_duration_ms: number;
  status: WorkspaceLeaseStatus;
  gc_after: number | null;
  gc_blocked_reason: string | null;
  created_at: number;
  updated_at: number;
  cleaned_at: number | null;
}

interface WorkspaceUpgradeEventRow {
  id: string;
  project_id: string;
  ticket_id: string | null;
  from_workspace_id: string | null;
  to_workspace_id: string | null;
  from_mode: WorkspaceModeV2;
  to_mode: WorkspaceModeV2;
  trigger_source: WorkspaceUpgradeTriggerSource;
  approved_by_user_id: string | null;
  reason: string;
  full_checkout_reason: string | null;
  diff_transfer_method: WorkspaceDiffTransferMethod | null;
  added_paths_json: string;
  estimated_delta_bytes: number;
  status: WorkspaceUpgradeEvent["status"];
  error_text: string | null;
  created_at: number;
  resolved_at: number | null;
}

function parseJsonArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === "string")
      : [];
  } catch {
    return [];
  }
}

function buildRuntimeEnvFromRoot(runtimeRoot: string): WorkerRuntimeEnv {
  return {
    runtimeRoot,
    logsDir: path.join(runtimeRoot, "logs"),
    tmpDir: path.join(runtimeRoot, "tmp"),
    cacheDir: path.join(runtimeRoot, "cache"),
    reportsDir: path.join(runtimeRoot, "reports"),
    skillsDir: path.join(runtimeRoot, "skills"),
    configDir: path.join(runtimeRoot, "config"),
  };
}

function ensureRuntimeEnvDirs(env: WorkerRuntimeEnv): WorkerRuntimeEnv {
  for (const dir of [
    env.runtimeRoot,
    env.logsDir,
    env.tmpDir,
    env.cacheDir,
    env.reportsDir,
    env.skillsDir,
    env.configDir,
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return env;
}

function rowToLease(row: WorkspaceLeaseRow): WorkspaceLeaseRecord {
  return {
    workspaceId: row.workspace_id,
    projectId: row.project_id,
    ticketId: row.ticket_id,
    parentWorkspaceId: row.parent_workspace_id,
    mode: row.mode,
    accessMode: row.access_mode,
    rootPath: row.root_path,
    runtimeDir: row.runtime_dir,
    runtimeEnv: buildRuntimeEnvFromRoot(row.runtime_dir),
    branchName: row.branch_name,
    baseCommitSha: row.base_commit_sha,
    targetBranch: row.target_branch,
    analysisTargetMode: row.analysis_target_mode,
    dirtyAtStart: row.dirty_at_start === 1,
    sparsePaths: parseJsonArray(row.sparse_paths_json),
    expandedPaths: parseJsonArray(row.expanded_paths_json),
    lfsMode: row.lfs_mode,
    pulledLfsPaths: parseJsonArray(row.pulled_lfs_json),
    fullCheckoutReason: row.full_checkout_reason,
    userAuthorizedWrite: row.user_authorized_write === 1,
    fallbackReason: row.fallback_reason,
    lockMode: row.lock_mode,
    lockHolderId: row.lock_holder_id,
    estimatedBytes: row.estimated_bytes,
    actualDiskBytes: row.actual_disk_bytes,
    checkedOutFiles: row.checked_out_files,
    prepDurationMs: row.prep_duration_ms,
    status: row.status,
    gcAfter: row.gc_after,
    gcBlockedReason: row.gc_blocked_reason,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    cleanedAt: row.cleaned_at,
  };
}

function rowToUpgradeEvent(row: WorkspaceUpgradeEventRow): WorkspaceUpgradeEvent {
  return {
    id: row.id,
    projectId: row.project_id,
    ticketId: row.ticket_id,
    fromWorkspaceId: row.from_workspace_id,
    toWorkspaceId: row.to_workspace_id,
    fromMode: row.from_mode,
    toMode: row.to_mode,
    triggerSource: row.trigger_source,
    approvedByUserId: row.approved_by_user_id,
    reason: row.reason,
    fullCheckoutReason: row.full_checkout_reason,
    diffTransferMethod: row.diff_transfer_method,
    addedPaths: parseJsonArray(row.added_paths_json),
    estimatedDeltaBytes: row.estimated_delta_bytes,
    status: row.status,
    errorText: row.error_text,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
  };
}

function formatFullCheckoutReason(
  codeRaw: FullCheckoutReasonCode | string | null | undefined,
  detail?: string | null,
  options?: { allowDefault?: boolean },
): string {
  const allowDefault = options?.allowDefault !== false;
  const trimmed = (codeRaw ?? "").trim() || (allowDefault ? "default_full_worktree" : "");
  const parsed = FullCheckoutReasonCodeSchema.safeParse(trimmed);
  if (!parsed.success) {
    throw new ServiceError(
      `full_worktree 必须提供有效的结构化 fullCheckoutReason（合法枚举：${FullCheckoutReasonCodeSchema.options.join(" | ")}）`,
      400,
      "FULL_CHECKOUT_REASON_REQUIRED",
    );
  }
  const cleanDetail = detail?.trim();
  return cleanDetail ? `${parsed.data}: ${cleanDetail}` : parsed.data;
}

function computeDirSizeStats(rootDir: string): { files: number; bytes: number } {
  let files = 0;
  let bytes = 0;
  if (!fs.existsSync(rootDir)) return { files, bytes };

  const stack = [rootDir];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name === ".git" || entry.name === "node_modules") continue;
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        try {
          const st = fs.statSync(full);
          files += 1;
          bytes += st.size;
        } catch {
          // ignore race
        }
      }
    }
  }
  return { files, bytes };
}

function detectGitSparseCheckoutEnabled(dirPath: string): boolean {
  try {
    const dotGit = path.join(dirPath, ".git");
    if (!fs.existsSync(dotGit)) return false;
    const stat = fs.lstatSync(dotGit);
    let gitDir = dotGit;
    if (stat.isFile()) {
      const text = fs.readFileSync(dotGit, "utf8");
      const m = /^gitdir:\s*(.+?)\s*$/m.exec(text);
      if (!m?.[1]) return false;
      gitDir = path.isAbsolute(m[1])
        ? m[1]
        : path.resolve(dirPath, m[1]);
    }
    for (const cfgName of ["config.worktree", "config"]) {
      const cfgPath = path.join(gitDir, cfgName);
      if (!fs.existsSync(cfgPath)) continue;
      const raw = fs.readFileSync(cfgPath, "utf8");
      if (/sparseCheckout\s*=\s*true/i.test(raw)) {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Synchronous DB + disk Unity workspace safety check usable directly from
 * `UnityPreviewService`, `UnityLiveStreamService`, and `UnityGamePreviewProvider`
 * even before Wave 3 wires the full `WorkspaceManager` singleton into `app.ts`.
 */
export function assertUnityWorkspaceSafetyFromDb(
  db: Database.Database,
  projectId: string,
  targetDir: string,
  options: { operation?: "modify_manifest" | "launch_editor" | "both" } = {},
): void {
  const op = options.operation ?? "both";
  let targetReal: string;
  try {
    targetReal = fs.existsSync(targetDir)
      ? fs.realpathSync(targetDir)
      : path.resolve(targetDir);
  } catch {
    targetReal = path.resolve(targetDir);
  }
  const normTarget = process.platform === "win32" ? targetReal.toLowerCase() : targetReal;

  try {
    const hasTable = db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'workspace_leases' LIMIT 1",
      )
      .get();
    if (hasTable) {
      const rows = db
        .prepare(
          `SELECT workspace_id, mode, access_mode, root_path, status
           FROM workspace_leases
           WHERE project_id = ?
             AND status IN ('preparing', 'active', 'upgrading', 'preserved_dirty')`,
        )
        .all(projectId) as Array<{
        workspace_id: string;
        mode: WorkspaceModeV2;
        access_mode: FileAccessMode;
        root_path: string;
        status: WorkspaceLeaseStatus;
      }>;

      // Match the most specific enclosing lease (longest root_path first) so a
      // sparse/full worktree under `<repoDir>/.gamestudio/worktrees/` is not shadowed
      // by a `shared_readonly` lease on `<repoDir>`.
      const matchingLeases = rows
        .map((row) => {
          const leaseRoot = fs.existsSync(row.root_path)
            ? fs.realpathSync(row.root_path)
            : path.resolve(row.root_path);
          const normLease =
            process.platform === "win32" ? leaseRoot.toLowerCase() : leaseRoot;
          return { row, normLease };
        })
        .filter(
          ({ normLease }) =>
            normTarget === normLease || normTarget.startsWith(normLease + path.sep),
        )
        .sort((a, b) => b.normLease.length - a.normLease.length);

      const bestMatch = matchingLeases[0]?.row;
      if (bestMatch) {
        if (
          (op === "launch_editor" || op === "both") &&
          (bestMatch.mode === "sparse_worktree" || bestMatch.mode === "adaptive_worktree")
        ) {
          throw new ServiceError(
            `当前工作区为稀疏检出模式（${bestMatch.mode}），禁止直接启动 Unity Editor；请先升级为 full_worktree。`,
            409,
            "UNITY_EDITOR_REQUIRES_FULL_WORKSPACE",
          );
        }
        if (
          (op === "modify_manifest" || op === "both") &&
          (bestMatch.mode === "shared_readonly" || bestMatch.access_mode === "readonly")
        ) {
          throw new ServiceError(
            `当前工作区为只读租约（${bestMatch.workspace_id}），禁止修改 Packages/manifest.json 或安装/变更 UPM Bridge。`,
            403,
            "READONLY_WORKSPACE_MODIFICATION_DENIED",
          );
        }
      }
    }
  } catch (err) {
    if (err instanceof ServiceError) {
      throw err;
    }
  }

  // Fallback on-disk sparse-checkout detection even when no lease row exists
  if (op === "launch_editor" || op === "both") {
    let cursor = targetReal;
    for (let depth = 0; depth < 3; depth++) {
      if (detectGitSparseCheckoutEnabled(cursor)) {
        throw new ServiceError(
          `检测到目标目录启用了 Git sparse-checkout（${cursor}），禁止直接启动 Unity Editor；请先升级为 full_worktree。`,
          409,
          "UNITY_EDITOR_REQUIRES_FULL_WORKSPACE",
        );
      }
      const parent = path.dirname(cursor);
      if (parent === cursor) break;
      cursor = parent;
    }
  }
}

let cachedGitCapabilities: GitCapabilitiesInfo | null = null;
let cachedHasGitLfs: boolean | null = null;

export function clearGitCapabilityCache(): void {
  cachedGitCapabilities = null;
  cachedHasGitLfs = null;
}

export async function ensureGitCapabilities(
  cwd?: string,
  options: { bypassCache?: boolean } = {},
): Promise<GitCapabilitiesInfo> {
  if (cachedGitCapabilities && !options.bypassCache) {
    return cachedGitCapabilities;
  }
  const baseDir = cwd && fs.existsSync(cwd) ? cwd : process.cwd();
  const res = await runGitExec(baseDir, ["--version"], { throwOnError: false });
  if (res.exitCode !== 0) {
    throw new ServiceError(
      "未检测到可用的 Git 可执行文件",
      500,
      "GIT_NOT_AVAILABLE",
    );
  }
  const m = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(res.stdout);
  const major = m ? Number.parseInt(m[1]!, 10) : 0;
  const minor = m ? Number.parseInt(m[2]!, 10) : 0;
  const patch = m?.[3] ? Number.parseInt(m[3]!, 10) : 0;
  const supportsSparseCheckout = major > 2 || (major === 2 && minor >= 25);
  const supportsSparseIndex = major > 2 || (major === 2 && minor >= 37);
  const supportsWorktreeConfig = major > 2 || (major === 2 && minor >= 20);
  if (!supportsSparseCheckout) {
    throw new ServiceError(
      `当前 Git 版本 ${res.stdout} 低于 2.25，不支持 worktree sparse-checkout 隔离`,
      400,
      "GIT_VERSION_TOO_OLD",
    );
  }
  const info: GitCapabilitiesInfo = {
    available: true,
    version: `${major}.${minor}.${patch}`,
    major,
    minor,
    patch,
    supportsSparseCheckout,
    supportsSparseIndex,
    supportsWorktreeConfig,
  };
  cachedGitCapabilities = info;
  return info;
}

export async function detectGitLfsAvailable(
  cwd?: string,
  options: { bypassCache?: boolean } = {},
): Promise<boolean> {
  if (cachedHasGitLfs !== null && !options.bypassCache) {
    return cachedHasGitLfs;
  }
  const baseDir = cwd && fs.existsSync(cwd) ? cwd : process.cwd();
  const res = await runGitExec(baseDir, ["lfs", "version"], {
    throwOnError: false,
  });
  const ok = res.exitCode === 0 && /git-lfs/i.test(res.stdout);
  cachedHasGitLfs = ok;
  return ok;
}

/**
 * Decoupled 4-mode `WorkspaceManager` implementing:
 * - `shared_readonly` (0 worktrees, 0 branches, 0 LFS smudge, integrity fingerprint, Layer 5 fallback)
 * - `sparse_worktree` (`--no-checkout`, per-worktree `extensions.worktreeConfig`, `--cone` / `--no-cone --stdin`)
 * - `adaptive_worktree` (read-only `.asmdef`/tree discovery + incremental `expandPaths`)
 * - `full_worktree` (explicit `fullCheckoutReason`, `statfs` + prep concurrency guard)
 * - Lossless dynamic upgrades (`shared_readonly -> writable` with hard approval gate,
 *   `sparse/adaptive -> full` with in-place lossless expansion + `patch_transfer` fallback)
 */
export class WorkspaceManager {
  readonly db: Database.Database;
  readonly dataDir: string;
  readonly worktrees: WorktreeManager;
  readonly writeLock = new WorkspaceWriteLock();
  readonly prepPool = new WorkspacePrepSemaphorePool();
  readonly metaResolver = new UnityMetaCompanionResolver();
  readonly asmdefResolver = new UnityAsmdefGraphResolver();

  private readonly statfsFn?: StatfsFn;
  private readonly hasGitLfsOverride?: () => Promise<boolean>;
  private readonly isUnityEditorLockActive?: (unityProjectPath: string) => Promise<boolean>;
  private readonly minFreeDiskGbOverride?: number;
  private readonly defaultPrepConcurrencyOverride?: number;
  private readonly activeLockReleasers = new Map<string, () => void>();
  private readonly integritySnapshots = new Map<string, WorkspaceIntegritySnapshot>();

  constructor(options: WorkspaceManagerOptions) {
    this.db = options.db;
    this.dataDir = path.resolve(options.dataDir);
    this.worktrees = options.worktrees ?? new WorktreeManager();
    this.statfsFn = options.statfs;
    this.hasGitLfsOverride = options.hasGitLfsOverride;
    this.isUnityEditorLockActive = options.isUnityEditorLockActive;
    this.minFreeDiskGbOverride = options.minFreeDiskGbOverride;
    this.defaultPrepConcurrencyOverride = options.defaultPrepConcurrencyOverride;
  }

  private hasGitLfs(cwd?: string): Promise<boolean> {
    if (this.hasGitLfsOverride) return this.hasGitLfsOverride();
    return detectGitLfsAvailable(cwd);
  }

  private getSafeDeleteDeps(): SafeDeleteWorkspaceDeps {
    return {
      hasActiveWriteLock: (key) => this.writeLock.hasExclusiveWriteLock(key),
      ...(this.isUnityEditorLockActive
        ? { isUnityEditorLockActive: this.isUnityEditorLockActive }
        : {}),
    };
  }

  resolveWorkerRuntimeEnv(
    projectId: string,
    ticketId: string,
    attemptNo = 1,
  ): WorkerRuntimeEnv {
    const safeProject = sanitizeSegment(projectId);
    const safeTicket = sanitizeSegment(ticketId);
    const safeAttempt = Math.max(1, Math.floor(attemptNo));
    const runtimeRoot = path.join(
      this.dataDir,
      "worker-runtime",
      safeProject,
      safeTicket,
      `attempt-${safeAttempt}`,
    );
    return ensureRuntimeEnvDirs(buildRuntimeEnvFromRoot(runtimeRoot));
  }

  getProjectWorkspacePolicy(projectId: string): WorkspacePolicyConfig {
    try {
      const row = this.db
        .prepare(
          "SELECT workspace_policy_json FROM project_org_configs WHERE project_id = ? LIMIT 1",
        )
        .get(projectId) as { workspace_policy_json?: string | null } | undefined;
      if (!row?.workspace_policy_json) {
        return { ...DEFAULT_WORKSPACE_POLICY_CONFIG };
      }
      return normalizeWorkspacePolicyConfig(JSON.parse(row.workspace_policy_json));
    } catch {
      return { ...DEFAULT_WORKSPACE_POLICY_CONFIG };
    }
  }

  getLease(workspaceId: string): WorkspaceLeaseRecord | null {
    const row = this.db
      .prepare("SELECT * FROM workspace_leases WHERE workspace_id = ? LIMIT 1")
      .get(workspaceId) as WorkspaceLeaseRow | undefined;
    if (!row) return null;
    const rec = rowToLease(row);
    rec.integrityBefore = this.integritySnapshots.get(workspaceId) ?? null;
    return rec;
  }

  getActiveLeaseForTicket(ticketId: string): WorkspaceLeaseRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM workspace_leases
         WHERE ticket_id = ? AND status IN ('preparing', 'active', 'upgrading', 'preserved_dirty')
         ORDER BY updated_at DESC
         LIMIT 1`,
      )
      .get(ticketId) as WorkspaceLeaseRow | undefined;
    if (!row) return null;
    const rec = rowToLease(row);
    rec.integrityBefore = this.integritySnapshots.get(row.workspace_id) ?? null;
    return rec;
  }

  listProjectLeases(
    projectId: string,
    options: { statuses?: WorkspaceLeaseStatus[] } = {},
  ): WorkspaceLeaseRecord[] {
    let rows: WorkspaceLeaseRow[];
    if (options.statuses && options.statuses.length > 0) {
      const placeholders = options.statuses.map(() => "?").join(", ");
      rows = this.db
        .prepare(
          `SELECT * FROM workspace_leases
           WHERE project_id = ? AND status IN (${placeholders})
           ORDER BY updated_at DESC`,
        )
        .all(projectId, ...options.statuses) as WorkspaceLeaseRow[];
    } else {
      rows = this.db
        .prepare(
          `SELECT * FROM workspace_leases
           WHERE project_id = ?
           ORDER BY updated_at DESC`,
        )
        .all(projectId) as WorkspaceLeaseRow[];
    }
    return rows.map((row) => {
      const rec = rowToLease(row);
      rec.integrityBefore = this.integritySnapshots.get(row.workspace_id) ?? null;
      return rec;
    });
  }

  listUpgradeEvents(
    projectId: string,
    ticketId?: string,
  ): WorkspaceUpgradeEvent[] {
    const rows = ticketId
      ? (this.db
          .prepare(
            `SELECT * FROM workspace_upgrade_events
             WHERE project_id = ? AND ticket_id = ?
             ORDER BY created_at DESC`,
          )
          .all(projectId, ticketId) as WorkspaceUpgradeEventRow[])
      : (this.db
          .prepare(
            `SELECT * FROM workspace_upgrade_events
             WHERE project_id = ?
             ORDER BY created_at DESC`,
          )
          .all(projectId) as WorkspaceUpgradeEventRow[]);
    return rows.map(rowToUpgradeEvent);
  }

  releaseLeaseLock(workspaceId: string): void {
    const release = this.activeLockReleasers.get(workspaceId);
    if (release) {
      this.activeLockReleasers.delete(workspaceId);
      release();
    }
  }

  async verifyReadOnlyLeaseIntegrity(workspaceId: string) {
    const before = this.integritySnapshots.get(workspaceId);
    const lease = this.getLease(workspaceId);
    if (!before || !lease) {
      return { ok: true, violations: [] as const };
    }
    const after = await captureWorkspaceIntegritySnapshot(lease.rootPath);
    return verifyReadOnlyIntegrity(before, after);
  }

  private async resolveTargetBranchAndBaseSha(
    rootReal: string,
    targetBranchOpt?: string | null,
    baseCommitOpt?: string | null,
  ): Promise<{ targetBranch: string; baseCommitSha: string; isDirty: boolean }> {
    let targetBranch = targetBranchOpt?.trim() || "";
    if (!targetBranch) {
      const br = await runGitExec(
        rootReal,
        ["rev-parse", "--abbrev-ref", "HEAD"],
        { throwOnError: false },
      );
      targetBranch =
        br.exitCode === 0 && br.stdout && br.stdout !== "HEAD" ? br.stdout : "main";
    }

    let baseCommitSha = baseCommitOpt?.trim() || "";
    if (!baseCommitSha) {
      const refSha = await runGitExec(rootReal, ["rev-parse", targetBranch], {
        throwOnError: false,
      });
      baseCommitSha =
        refSha.exitCode === 0 && refSha.stdout
          ? refSha.stdout.trim()
          : (await runGitExec(rootReal, ["rev-parse", "HEAD"])).stdout.trim();
    }

    const statusRes = await runGitExec(rootReal, ["--no-optional-locks", "status", "--porcelain=v1"], {
      throwOnError: false,
    });
    return {
      targetBranch,
      baseCommitSha,
      isDirty: statusRes.exitCode === 0 && statusRes.stdout.length > 0,
    };
  }

  private async getMainGitConfigSparseCheckoutFlag(
    rootReal: string,
  ): Promise<boolean> {
    const res = await runGitExec(
      rootReal,
      ["config", "--local", "--get", "core.sparseCheckout"],
      { throwOnError: false },
    );
    return res.exitCode === 0 && res.stdout.trim().toLowerCase() === "true";
  }

  private async estimatePathsCheckoutBytes(
    rootReal: string,
    ref: string,
    paths: ReadonlyArray<string>,
    profile: ProjectWorkspaceProfile,
    lfsMode: WorkspaceLfsMode,
  ): Promise<{ bytes: number; files: number; dirSizes: Map<string, number> }> {
    const args =
      paths.length > 0
        ? ["ls-tree", "-r", "-l", ref, "--", ...paths]
        : ["ls-tree", "-r", "-l", "--full-tree", ref];
    const ls = await runGitExec(rootReal, args, { throwOnError: false });
    let bytes = 0;
    let files = 0;
    const dirSizes = new Map<string, number>();

    if (ls.exitCode === 0 && ls.stdout) {
      for (const line of ls.stdout.split(/\r?\n/)) {
        if (!line) continue;
        const tabIdx = line.indexOf("\t");
        if (tabIdx <= 0) continue;
        const meta = line.slice(0, tabIdx).trim().split(/\s+/);
        if (meta[1] === "commit") continue;
        const relPath = normalizeRepoRelPath(line.slice(tabIdx + 1));
        if (!relPath) continue;
        files += 1;
        const isLfs =
          profile.usesGitLfs &&
          profile.lfsPatterns.some((pat) => lfsPatternMatchesPath(pat, relPath));
        const rawSize =
          meta[3] === "-" ? 0 : Number.parseInt(meta[3] ?? "0", 10) || 0;
        const effectiveSize =
          isLfs && lfsMode === "skip" ? Math.min(rawSize, 130) : rawSize;
        bytes += effectiveSize;
        const dir = normalizeRepoRelPath(path.posix.dirname(relPath));
        if (dir && dir !== ".") {
          dirSizes.set(dir, (dirSizes.get(dir) ?? 0) + effectiveSize);
        }
      }
    }
    return { bytes, files, dirSizes };
  }

  private async ensureWorktreeConfigIsolation(rootReal: string): Promise<void> {
    const fmtRes = await runGitExec(
      rootReal,
      ["config", "--local", "--get", "core.repositoryformatversion"],
      { throwOnError: false },
    );
    const fmtVer = Number.parseInt(fmtRes.stdout || "0", 10) || 0;
    if (fmtVer < 1) {
      await runGitExec(rootReal, [
        "config",
        "--local",
        "core.repositoryformatversion",
        "1",
      ]);
    }
    const wtCfgRes = await runGitExec(
      rootReal,
      ["config", "--local", "--get", "extensions.worktreeConfig"],
      { throwOnError: false },
    );
    if (wtCfgRes.stdout.trim().toLowerCase() !== "true") {
      await runGitExec(rootReal, [
        "config",
        "--local",
        "extensions.worktreeConfig",
        "true",
      ]);
    }
  }

  private async assertMainRepoConfigNotPolluted(rootReal: string): Promise<void> {
    const polluted = await this.getMainGitConfigSparseCheckoutFlag(rootReal);
    if (polluted) {
      throw new ServiceError(
        "检测到主仓库 .git/config 被意外写入 core.sparseCheckout=true，已中止操作以保护主工作区。",
        500,
        "MAIN_GIT_CONFIG_POLLUTED",
      );
    }
  }

  private async configureWorktreeLfsSkip(
    wtReal: string,
    profile: ProjectWorkspaceProfile,
    lfsMode: WorkspaceLfsMode,
  ): Promise<void> {
    if (lfsMode === "full" || !profile.usesGitLfs) return;
    if (!(await this.hasGitLfs(wtReal))) return;
    await runGitExec(
      wtReal,
      ["config", "--worktree", "filter.lfs.smudge", "git-lfs smudge --skip -- %f"],
      { throwOnError: false },
    );
    await runGitExec(
      wtReal,
      ["config", "--worktree", "filter.lfs.process", "git-lfs filter-process --skip"],
      { throwOnError: false },
    );
  }

  private async selectivePullLfs(
    wtReal: string,
    paths: ReadonlyArray<string>,
    policy: WorkspacePolicyConfig,
  ): Promise<string[]> {
    const filtered = paths
      .map(normalizeRepoRelPath)
      .filter((p) => {
        if (!p) return false;
        const ext = path.posix.extname(p).toLowerCase();
        return !policy.gitLfs.neverAutoPullExtensions.some(
          (never) => never.toLowerCase() === ext,
        );
      });
    if (filtered.length === 0) return [];
    if (!(await this.hasGitLfs(wtReal))) return [];
    const includeSpec = filtered.join(",");
    await runGitExec(
      wtReal,
      ["lfs", "pull", `--include=${includeSpec}`, "--exclude="],
      { throwOnError: false },
    );
    return filtered;
  }

  private async initMatchingSubmodules(
    wtReal: string,
    profile: ProjectWorkspaceProfile,
    sparsePaths: ReadonlyArray<string>,
    policy: WorkspacePolicyConfig,
    skipSubmodules?: boolean,
  ): Promise<void> {
    if (skipSubmodules || policy.submodules.mode === "skip") return;
    if (profile.submodules.length === 0) return;
    const allowed = new Set(policy.submodules.allowedPaths.map(normalizeRepoRelPath));
    for (const subPath of profile.submodules) {
      if (allowed.size > 0 && !allowed.has(subPath)) continue;
      const shouldInit =
        policy.submodules.mode === "all" ||
        sparsePaths.some(
          (sp) =>
            sp === subPath ||
            subPath.startsWith(`${sp}/`) ||
            sp.startsWith(`${subPath}/`),
        );
      if (shouldInit) {
        await runGitExec(
          wtReal,
          ["submodule", "update", "--init", "--depth", "1", "--", subPath],
          { throwOnError: false, env: { GIT_LFS_SKIP_SMUDGE: "1" } },
        );
      }
    }
  }

  private async hydrateNodeModulesSafe(
    rootReal: string,
    wtReal: string,
  ): Promise<void> {
    const srcNm = path.join(rootReal, "node_modules");
    const dstNm = path.join(wtReal, "node_modules");
    if (!fs.existsSync(srcNm) || fs.existsSync(dstNm)) return;
    const ignored =
      (
        await runGitExec(rootReal, ["check-ignore", "-q", "node_modules"], {
          throwOnError: false,
        })
      ).exitCode === 0 ||
      (
        await runGitExec(rootReal, ["check-ignore", "-q", "node_modules/"], {
          throwOnError: false,
        })
      ).exitCode === 0;
    if (!ignored) return;
    fs.symlinkSync(srcNm, dstNm, resolveNodeModulesSymlinkType());
  }

  private insertLeaseRow(params: {
    workspaceId: string;
    projectId: string;
    ticketId: string | null;
    parentWorkspaceId?: string | null;
    mode: WorkspaceModeV2;
    accessMode: FileAccessMode;
    rootPath: string;
    runtimeDir: string;
    branchName: string | null;
    baseCommitSha: string | null;
    targetBranch: string | null;
    analysisTargetMode: ReadonlyAnalysisTargetMode | null;
    dirtyAtStart: boolean;
    sparsePaths: string[];
    expandedPaths: string[];
    lfsMode: WorkspaceLfsMode;
    pulledLfsPaths: string[];
    fullCheckoutReason: string | null;
    userAuthorizedWrite: boolean;
    fallbackReason: string | null;
    lockMode: "shared_read" | "exclusive_write";
    lockHolderId: string | null;
    estimatedBytes: number;
    actualDiskBytes: number;
    checkedOutFiles: number;
    prepDurationMs: number;
    status: WorkspaceLeaseStatus;
  }): WorkspaceLeaseRecord {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO workspace_leases (
           workspace_id, project_id, ticket_id, parent_workspace_id,
           mode, access_mode, root_path, runtime_dir,
           branch_name, base_commit_sha, target_branch,
           analysis_target_mode, dirty_at_start,
           sparse_paths_json, expanded_paths_json,
           lfs_mode, pulled_lfs_json,
           full_checkout_reason, user_authorized_write, fallback_reason,
           lock_mode, lock_holder_id,
           estimated_bytes, actual_disk_bytes, checked_out_files, prep_duration_ms,
           status, gc_after, gc_blocked_reason, created_at, updated_at, cleaned_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, NULL)`,
      )
      .run(
        params.workspaceId,
        params.projectId,
        params.ticketId,
        params.parentWorkspaceId ?? null,
        params.mode,
        params.accessMode,
        params.rootPath,
        params.runtimeDir,
        params.branchName,
        params.baseCommitSha,
        params.targetBranch,
        params.analysisTargetMode,
        params.dirtyAtStart ? 1 : 0,
        JSON.stringify(params.sparsePaths),
        JSON.stringify(params.expandedPaths),
        params.lfsMode,
        JSON.stringify(params.pulledLfsPaths),
        params.fullCheckoutReason,
        params.userAuthorizedWrite ? 1 : 0,
        params.fallbackReason,
        params.lockMode,
        params.lockHolderId,
        Math.max(0, Math.round(params.estimatedBytes)),
        Math.max(0, Math.round(params.actualDiskBytes)),
        Math.max(0, Math.round(params.checkedOutFiles)),
        Math.max(0, Math.round(params.prepDurationMs)),
        params.status,
        now,
        now,
      );
    return this.getLease(params.workspaceId)!;
  }

  private getPrepConcurrency(
    profile: ProjectWorkspaceProfile,
    policy: WorkspacePolicyConfig,
  ): number {
    if (this.defaultPrepConcurrencyOverride !== undefined) {
      return Math.max(1, Math.floor(this.defaultPrepConcurrencyOverride));
    }
    return Math.min(
      Math.max(1, policy.resourcePolicy.workspacePrepConcurrency),
      profile.recommendedPrepConcurrency,
    );
  }

  private getMinFreeDiskGb(policy: WorkspacePolicyConfig): number {
    if (this.minFreeDiskGbOverride !== undefined) {
      return Math.max(0, this.minFreeDiskGbOverride);
    }
    return policy.resourcePolicy.minFreeDiskGb;
  }

  private async resolveSparsePatternsForCheckout(
    rootReal: string,
    baseCommitSha: string,
    profile: ProjectWorkspaceProfile,
    policy: WorkspacePolicyConfig,
    requestedTargets: ReadonlyArray<string>,
    useNoCone: boolean,
  ): Promise<{ sparsePatterns: string[]; rawDirs: string[] }> {
    const cleanedTargets = requestedTargets
      .map((p) => normalizeRepoRelPath(p))
      .filter((p) => Boolean(p) && p !== ".");
    const alwaysInclude = computeAlwaysIncludeForProfile(profile, policy, {
      hasExplicitTargets: cleanedTargets.length > 0,
    });

    const combined = new Set<string>([...alwaysInclude, ...cleanedTargets]);

    // Filter always-include paths down to those actually present in HEAD tree so cone mode stays minimal
    const treeRes = await runGitExec(
      rootReal,
      ["ls-tree", "-r", "--name-only", baseCommitSha],
      { throwOnError: false },
    );
    const allTreeFiles =
      treeRes.exitCode === 0 && treeRes.stdout
        ? treeRes.stdout
            .split(/\r?\n/)
            .map(normalizeRepoRelPath)
            .filter(Boolean)
        : [];
    const treeSet = new Set(allTreeFiles);
    const dirSet = new Set<string>();
    for (const f of allTreeFiles) {
      let d = normalizeRepoRelPath(path.posix.dirname(f));
      while (d && d !== ".") {
        dirSet.add(d);
        const next = normalizeRepoRelPath(path.posix.dirname(d));
        if (next === d) break;
        d = next;
      }
    }

    // Unity .asmdef GUID transitive dependency resolution (zero checkout!)
    if (profile.isUnityProject && policy.unity.autoResolveAsmdefRefs && cleanedTargets.length > 0) {
      const asmRes = await this.asmdefResolver.resolveTransitiveDependencies(
        rootReal,
        baseCommitSha,
        cleanedTargets,
        {
          maxHops: 3,
          maxSparseCheckoutMb: policy.resourcePolicy.maxSparseCheckoutMb,
        },
      );
      for (const dir of asmRes.resolvedDirs) {
        combined.add(dir);
      }
    }

    const existingItems = new Set<string>();
    for (const raw of combined) {
      const clean = normalizeRepoRelPath(raw);
      if (!clean) continue;
      if (treeSet.has(clean) || dirSet.has(clean)) {
        existingItems.add(clean);
      }
    }
    const explicitTargetSet = new Set(cleanedTargets);
    for (const target of cleanedTargets) {
      existingItems.add(target);
    }

    if (useNoCone) {
      const expanded = policy.unity.autoIncludeMetaCompanions
        ? this.metaResolver.expandWithMetaCompanions(
            Array.from(existingItems),
            treeSet,
          )
        : Array.from(existingItems);
      const patterns = expanded.map((p) => (dirSet.has(p) ? `/${p}/**` : `/${p}`));
      return {
        sparsePatterns: patterns.length > 0 ? patterns : ["/*"],
        rawDirs: Array.from(existingItems),
      };
    }

    // Cone mode only accepts directories (root files are automatically included by Git)
    const coneDirs = new Set<string>();
    for (const item of existingItems) {
      if (dirSet.has(item)) {
        coneDirs.add(item);
      } else if (
        treeSet.has(item) ||
        (explicitTargetSet.has(item) && /\.[A-Za-z0-9]{1,10}$/.test(path.posix.basename(item)))
      ) {
        const parent = normalizeRepoRelPath(path.posix.dirname(item));
        if (parent && parent !== ".") {
          coneDirs.add(parent);
        }
      } else if (explicitTargetSet.has(item)) {
        coneDirs.add(item);
      } else {
        const parent = normalizeRepoRelPath(path.posix.dirname(item));
        if (parent && parent !== ".") {
          coneDirs.add(parent);
        }
      }
    }
    return {
      sparsePatterns: Array.from(coneDirs),
      rawDirs: Array.from(coneDirs),
    };
  }

  private async prepareWorktreeInternal(params: {
    workspaceId: string;
    projectId: string;
    rootReal: string;
    ticketId: string;
    parentWorkspaceId?: string | null;
    mode: "sparse_worktree" | "adaptive_worktree" | "full_worktree";
    accessMode: FileAccessMode;
    runtimeEnv: WorkerRuntimeEnv;
    slug?: string;
    targetBranch: string;
    baseCommitSha: string;
    dirtyAtStart: boolean;
    profile: ProjectWorkspaceProfile;
    policy: WorkspacePolicyConfig;
    requestedTargets: string[];
    lfsMode: WorkspaceLfsMode;
    lfsIncludePaths: string[];
    useNoCone: boolean;
    fullCheckoutReason: string | null;
    userAuthorizedWrite: boolean;
    fallbackReason: string | null;
    skipSubmodules?: boolean;
    setupPolicy?: WorkspaceSetupPolicy;
    onProgress?: (event: WorkspaceProgressEvent) => void;
  }): Promise<WorkspaceLeaseRecord> {
    const startMs = Date.now();
    await ensureGitCapabilities(params.rootReal);
    const gitCaps = await ensureGitCapabilities(params.rootReal);

    const wtBase = path.join(params.rootReal, ".gamestudio", "worktrees");
    fs.mkdirSync(wtBase, { recursive: true });
    const wtBaseReal = fs.realpathSync(wtBase);
    if (!isContainedPath(params.rootReal, wtBaseReal)) {
      throw new ServiceError(
        `Worktree base escapes project root: ${wtBaseReal}`,
        400,
        "WORKTREE_ESCAPE",
      );
    }

    // Standard full Git worktree is the default for writable tasks; sparse checkout
    // runs ONLY when explicitly requested via sparse_worktree / adaptive_worktree.
    const shouldApplyGitSparseCheckout =
      params.mode === "sparse_worktree" || params.mode === "adaptive_worktree";
    let sparsePatterns: string[] = [];
    let rawDirs: string[] = [];
    if (shouldApplyGitSparseCheckout) {
      params.onProgress?.({
        phase: "analyzing_scope",
        workspaceId: params.workspaceId,
        mode: params.mode,
        detail: "正在只读分析目标目录与依赖关系",
      });
      const resolved = await this.resolveSparsePatternsForCheckout(
        params.rootReal,
        params.baseCommitSha,
        params.profile,
        params.policy,
        params.requestedTargets,
        params.useNoCone,
      );
      sparsePatterns = resolved.sparsePatterns;
      rawDirs = resolved.rawDirs;
    }

    const estimate = await this.estimatePathsCheckoutBytes(
      params.rootReal,
      params.baseCommitSha,
      shouldApplyGitSparseCheckout ? rawDirs : [],
      params.profile,
      params.lfsMode,
    );

    await checkFreeDiskSpace(
      wtBaseReal,
      estimate.bytes,
      this.getMinFreeDiskGb(params.policy),
      { statfs: this.statfsFn },
    );

    const shortId = extractShortTicketId(params.ticketId);
    const safeSlug = sanitizeSlug(params.slug);
    const suffix = params.workspaceId.slice(-6).replace(/[^a-zA-Z0-9]/g, "");
    const dirName = `${shortId}-${safeSlug}`;
    let wtPath = path.join(wtBaseReal, dirName);
    let branchName = `gs/ticket/${dirName}`;
    if (fs.existsSync(wtPath)) {
      const altName = `${shortId}-${safeSlug}-${suffix}`;
      wtPath = path.join(wtBaseReal, altName);
      branchName = `gs/ticket/${altName}`;
    }

    const prepConcurrency = this.getPrepConcurrency(params.profile, params.policy);

    return this.prepPool.run(params.rootReal, prepConcurrency, async () => {
      params.onProgress?.({
        phase: "preparing_workspace",
        workspaceId: params.workspaceId,
        mode: params.mode,
        progress: {
          checkedOutFiles: 0,
          totalFiles: estimate.files,
          bytesProcessed: 0,
          totalBytes: estimate.bytes,
          lfsFilesDownloaded: 0,
          lfsTotalFiles: null,
          percent: 0,
        },
        detail: `正在创建 ${params.mode} 工作树`,
      });

      // Short millisecond gitAdminLock around metadata mutation + worktree add --no-checkout
      await this.worktrees.runInAdminLock(params.rootReal, async () => {
        await this.worktrees.ensureGitExclude(params.rootReal);
        if (
          shouldApplyGitSparseCheckout ||
          (params.profile.usesGitLfs && params.lfsMode !== "full")
        ) {
          await this.ensureWorktreeConfigIsolation(params.rootReal);
        }
        await runGitExec(params.rootReal, ["worktree", "prune"], {
          throwOnError: false,
        });
        const existingBranch = await runGitExec(
          params.rootReal,
          ["show-ref", "--verify", "--quiet", `refs/heads/${branchName}`],
          { throwOnError: false },
        );
        if (existingBranch.exitCode === 0) {
          branchName = `${branchName}-${Date.now().toString(36).slice(-4)}`;
        }
        await runGitExec(
          params.rootReal,
          [
            "worktree",
            "add",
            "--no-checkout",
            "-b",
            branchName,
            wtPath,
            params.baseCommitSha,
          ],
          { env: { GIT_LFS_SKIP_SMUDGE: "1" } },
        );
      });

      const wtReal = fs.realpathSync(wtPath);
      if (!isContainedPath(wtBaseReal, wtReal)) {
        await this.worktrees.removeWorktree({
          projectRoot: params.rootReal,
          worktreePath: wtReal,
          branchName,
          forceDeleteBranch: true,
          forceUserDiscard: true,
        });
        throw new ServiceError(
          `Created worktree escapes .gamestudio/worktrees: ${wtReal}`,
          400,
          "WORKTREE_ESCAPE",
        );
      }

      let pulledLfsPaths: string[] = [];
      try {
        await this.configureWorktreeLfsSkip(wtReal, params.profile, params.lfsMode);

        params.onProgress?.({
          phase: "checking_out_files",
          workspaceId: params.workspaceId,
          mode: params.mode,
          progress: {
            checkedOutFiles: 0,
            totalFiles: estimate.files,
            bytesProcessed: 0,
            totalBytes: estimate.bytes,
            lfsFilesDownloaded: 0,
            lfsTotalFiles: null,
            percent: 25,
          },
          detail: shouldApplyGitSparseCheckout
            ? "正在执行稀疏检出"
            : "正在检出工作树文件",
        });

        const checkoutEnv =
          params.lfsMode === "full" ? undefined : { GIT_LFS_SKIP_SMUDGE: "1" };

        if (shouldApplyGitSparseCheckout) {
          const initArgs = ["sparse-checkout", "init"];
          if (params.useNoCone) {
            initArgs.push("--no-cone");
          } else {
            initArgs.push("--cone");
            if (gitCaps.supportsSparseIndex && params.profile.submodules.length === 0) {
              initArgs.push("--sparse-index");
            }
          }
          await runGitExec(wtReal, initArgs, { env: checkoutEnv });
          const stdinPayload =
            sparsePatterns.length > 0 ? `${sparsePatterns.join("\n")}\n` : "";
          if (stdinPayload) {
            await runGitExec(
              wtReal,
              ["sparse-checkout", "set", "--stdin"],
              { stdin: stdinPayload, env: checkoutEnv },
            );
          }
          await runGitExec(wtReal, ["checkout"], { env: checkoutEnv });
        } else {
          await runGitExec(wtReal, ["checkout", "-f", branchName], {
            env: checkoutEnv,
          });
        }

        await this.assertMainRepoConfigNotPolluted(params.rootReal);

        if (params.lfsMode === "on_demand" && params.lfsIncludePaths.length > 0) {
          params.onProgress?.({
            phase: "downloading_lfs",
            workspaceId: params.workspaceId,
            mode: params.mode,
            detail: `按需拉取 ${params.lfsIncludePaths.length} 项 LFS 资源`,
          });
          pulledLfsPaths = await this.selectivePullLfs(
            wtReal,
            params.lfsIncludePaths,
            params.policy,
          );
        }

        await this.initMatchingSubmodules(
          wtReal,
          params.profile,
          shouldApplyGitSparseCheckout ? rawDirs : params.profile.submodules,
          params.policy,
          params.skipSubmodules,
        );

        await this.hydrateNodeModulesSafe(params.rootReal, wtReal);
        await runProjectWorktreeSetupHooks({
          projectRoot: params.rootReal,
          worktreePath: wtReal,
          branchName,
          baseCommitSha: params.baseCommitSha,
          targetBranch: params.targetBranch,
          runtimeTmpDir: params.runtimeEnv.tmpDir,
          setupPolicy: params.setupPolicy,
          policyDefault: params.policy.setupPolicy,
          timeoutSec: params.policy.setupTimeoutSec,
        });
        logRuntimeEvent("info", "workspace.manager", "worktree_prepared", {
          projectId: params.projectId,
          ticketId: params.ticketId,
          durationMs: Math.max(0, Date.now() - startMs),
          mode: params.mode,
          branchName,
          sparseCheckout: shouldApplyGitSparseCheckout,
          message: `Worktree prepared (${params.mode})`,
        });
      } catch (err) {
        await this.worktrees
          .removeWorktree({
            projectRoot: params.rootReal,
            worktreePath: wtReal,
            branchName,
            forceDeleteBranch: true,
            forceUserDiscard: true,
          })
          .catch(() => undefined);
        throw err;
      }

      const actual = computeDirSizeStats(wtReal);
      const prepDurationMs = Date.now() - startMs;

      params.onProgress?.({
        phase: "checking_out_files",
        workspaceId: params.workspaceId,
        mode: params.mode,
        progress: {
          checkedOutFiles: actual.files,
          totalFiles: actual.files,
          bytesProcessed: actual.bytes,
          totalBytes: actual.bytes,
          lfsFilesDownloaded: pulledLfsPaths.length,
          lfsTotalFiles: pulledLfsPaths.length,
          percent: 100,
        },
        detail: "工作区准备完成",
      });

      const releaseWriteLock = await this.writeLock.acquireExclusiveWrite(
        params.workspaceId,
        params.ticketId,
      );
      this.activeLockReleasers.set(params.workspaceId, releaseWriteLock);

      return this.insertLeaseRow({
        workspaceId: params.workspaceId,
        projectId: params.projectId,
        ticketId: params.ticketId,
        parentWorkspaceId: params.parentWorkspaceId ?? null,
        mode: params.mode,
        accessMode: params.accessMode,
        rootPath: wtReal,
        runtimeDir: params.runtimeEnv.runtimeRoot,
        branchName,
        baseCommitSha: params.baseCommitSha,
        targetBranch: params.targetBranch,
        analysisTargetMode: null,
        dirtyAtStart: params.dirtyAtStart,
        sparsePaths: shouldApplyGitSparseCheckout ? sparsePatterns : [],
        expandedPaths: [],
        lfsMode: params.lfsMode,
        pulledLfsPaths,
        fullCheckoutReason: params.fullCheckoutReason,
        userAuthorizedWrite: params.userAuthorizedWrite,
        fallbackReason: params.fallbackReason,
        lockMode: "exclusive_write",
        lockHolderId: params.ticketId,
        estimatedBytes: estimate.bytes,
        actualDiskBytes: actual.bytes,
        checkedOutFiles: actual.files,
        prepDurationMs,
        status: "active",
      });
    });
  }

  /**
   * Provisions a decoupled `WorkspaceLease` across all 4 modes:
   * `shared_readonly`, `sparse_worktree`, `adaptive_worktree`, `full_worktree`.
   */
  async prepareWorkspace(
    params: PrepareWorkspaceParams,
  ): Promise<WorkspaceLeaseRecord> {
    if (!params.projectRoot || !fs.existsSync(params.projectRoot)) {
      throw new ServiceError(
        `Project root does not exist: ${params.projectRoot}`,
        400,
        "PROJECT_ROOT_MISSING",
      );
    }
    const rootReal = fs.realpathSync(params.projectRoot);
    const policy = this.getProjectWorkspacePolicy(params.projectId);
    const runtimeEnv = this.resolveWorkerRuntimeEnv(
      params.projectId,
      params.ticketId,
      params.attemptNo ?? 1,
    );
    const workspaceId = `ws-${crypto.randomUUID().slice(0, 12)}`;
    const profile = await detectProjectWorkspaceProfile(rootReal);
    const { targetBranch, baseCommitSha, isDirty } =
      await this.resolveTargetBranchAndBaseSha(
        rootReal,
        params.targetBranch,
        params.baseCommitSha,
      );

    // Mode 1: shared_readonly (zero worktree, zero branch, zero smudge)
    if (params.requestedMode === "shared_readonly") {
      if (params.readOnlySandboxLevel === "unverified") {
        // Layer 5: auto-fallback to minimal sparse_worktree with zero LFS smudge
        return this.prepareWorktreeInternal({
          workspaceId,
          projectId: params.projectId,
          rootReal,
          ticketId: params.ticketId,
          mode: "sparse_worktree",
          accessMode: "readonly",
          runtimeEnv,
          slug: params.slug ?? "readonly-fallback",
          targetBranch,
          baseCommitSha,
          dirtyAtStart: isDirty,
          profile,
          policy,
          requestedTargets: params.targetPaths ?? [],
          lfsMode: "skip",
          lfsIncludePaths: [],
          useNoCone: false,
          fullCheckoutReason: null,
          userAuthorizedWrite: false,
          fallbackReason: "provider_readonly_unverified",
          skipSubmodules: true,
          onProgress: params.onProgress,
        });
      }

      const startMs = Date.now();
      const integrity = await captureWorkspaceIntegritySnapshot(rootReal);
      this.integritySnapshots.set(workspaceId, integrity);
      const releaseReadLock = await this.writeLock.acquireSharedRead(
        rootReal,
        workspaceId,
      );
      this.activeLockReleasers.set(workspaceId, releaseReadLock);

      const lease = this.insertLeaseRow({
        workspaceId,
        projectId: params.projectId,
        ticketId: params.ticketId,
        mode: "shared_readonly",
        accessMode: "readonly",
        rootPath: rootReal,
        runtimeDir: runtimeEnv.runtimeRoot,
        branchName: null,
        baseCommitSha,
        targetBranch,
        analysisTargetMode: params.analysisTargetMode ?? policy.readonlyTarget,
        dirtyAtStart: isDirty,
        sparsePaths: [],
        expandedPaths: [],
        lfsMode: "skip",
        pulledLfsPaths: [],
        fullCheckoutReason: null,
        userAuthorizedWrite: false,
        fallbackReason: null,
        lockMode: "shared_read",
        lockHolderId: params.ticketId,
        estimatedBytes: 0,
        actualDiskBytes: 0,
        checkedOutFiles: 0,
        prepDurationMs: Date.now() - startMs,
        status: "active",
      });
      lease.integrityBefore = integrity;
      return lease;
    }

    // Mode 4: full_worktree (requires explicit reason code + policy allowance)
    if (params.requestedMode === "full_worktree") {
      if (!policy.resourcePolicy.allowFullCheckout) {
        throw new ServiceError(
          "当前项目策略禁止 full_worktree 全量检出。",
          403,
          "FULL_CHECKOUT_DISABLED_BY_POLICY",
        );
      }
      const formattedReason = formatFullCheckoutReason(
        params.fullCheckoutReason,
        params.fullCheckoutDetail,
      );
      return this.prepareWorktreeInternal({
        workspaceId,
        projectId: params.projectId,
        rootReal,
        ticketId: params.ticketId,
        mode: "full_worktree",
        accessMode: params.accessMode ?? "full_write",
        runtimeEnv,
        slug: params.slug,
        targetBranch,
        baseCommitSha,
        dirtyAtStart: isDirty,
        profile,
        policy,
        requestedTargets: [],
        lfsMode: params.lfsMode ?? policy.gitLfs.mode,
        lfsIncludePaths: params.lfsIncludePaths ?? [],
        useNoCone: false,
        fullCheckoutReason: formattedReason,
        userAuthorizedWrite: params.userAuthorizedWrite ?? true,
        fallbackReason: null,
        skipSubmodules: params.skipSubmodules,
        setupPolicy: params.setupPolicy,
        onProgress: params.onProgress,
      });
    }

    // Mode 2 & 3: sparse_worktree / adaptive_worktree
    return this.prepareWorktreeInternal({
      workspaceId,
      projectId: params.projectId,
      rootReal,
      ticketId: params.ticketId,
      mode: params.requestedMode,
      accessMode: params.accessMode ?? "scoped_write",
      runtimeEnv,
      slug: params.slug,
      targetBranch,
      baseCommitSha,
      dirtyAtStart: isDirty,
      profile,
      policy,
      requestedTargets: params.targetPaths ?? [],
      lfsMode: params.lfsMode ?? policy.gitLfs.mode,
      lfsIncludePaths: params.lfsIncludePaths ?? [],
      useNoCone: params.useNoCone ?? false,
      fullCheckoutReason: null,
      userAuthorizedWrite: params.userAuthorizedWrite ?? true,
      fallbackReason: null,
      skipSubmodules: params.skipSubmodules,
      setupPolicy: params.setupPolicy,
      onProgress: params.onProgress,
    });
  }

  /**
   * Incrementally expands a `sparse_worktree` or `adaptive_worktree` while
   * enforcing `maxSparseCheckoutMb` budget and preserving Unity `.meta` pairs.
   */
  async expandPaths(
    workspaceId: string,
    rawPaths: ReadonlyArray<string>,
    options: ExpandWorkspacePathsOptions = {},
  ): Promise<ExpandWorkspacePathsResult> {
    const lease = this.getLease(workspaceId);
    if (!lease) {
      throw new ServiceError(`Workspace lease '${workspaceId}' not found`, 404, "WORKSPACE_NOT_FOUND");
    }
    if (
      lease.mode !== "sparse_worktree" &&
      lease.mode !== "adaptive_worktree"
    ) {
      return {
        ok: false,
        errorCode: "WORKSPACE_NOT_EXPANDABLE",
        message: `工作区模式 '${lease.mode}' 不支持 sparse expandPaths`,
        addedPaths: [],
        sparsePaths: lease.sparsePaths,
        expandedPaths: lease.expandedPaths,
        pulledLfsPaths: lease.pulledLfsPaths,
        estimatedBytes: lease.actualDiskBytes,
        maxAllowedBytes: 0,
      };
    }
    if (lease.accessMode === "readonly") {
      throw new ServiceError(
        "只读工作区禁止调用 workspace_expand_paths",
        403,
        "READONLY_WORKSPACE_MODIFICATION_DENIED",
      );
    }

    const safePaths = rawPaths.map((p) => assertSafeRepoRelPath(p));
    const policy = this.getProjectWorkspacePolicy(lease.projectId);
    const profile = await detectProjectWorkspaceProfile(lease.rootPath);
    const maxAllowedBytes = policy.resourcePolicy.maxSparseCheckoutMb * 1024 * 1024;
    const includeMeta = options.includeMeta !== false;
    const useNoCone = lease.sparsePaths.some(
      (p) => p.includes("*") || p.startsWith("/"),
    );

    const ref = lease.baseCommitSha ?? "HEAD";
    const resolvedDirs = new Set<string>(safePaths);
    if (
      options.resolveAsmdef !== false &&
      profile.isUnityProject &&
      policy.unity.autoResolveAsmdefRefs
    ) {
      const asm = await this.asmdefResolver.resolveTransitiveDependencies(
        lease.rootPath,
        ref,
        safePaths,
        {
          maxHops: 3,
          maxSparseCheckoutMb: policy.resourcePolicy.maxSparseCheckoutMb,
        },
      );
      for (const d of asm.resolvedDirs) resolvedDirs.add(d);
    }

    const candidateList = Array.from(resolvedDirs);
    const metaExpanded = includeMeta
      ? await this.metaResolver.resolveFromRepo(lease.rootPath, ref, candidateList)
      : candidateList;

    const estimate = await this.estimatePathsCheckoutBytes(
      lease.rootPath,
      ref,
      metaExpanded,
      profile,
      options.pullLfs ? "on_demand" : "skip",
    );

    if (lease.actualDiskBytes + estimate.bytes > maxAllowedBytes) {
      return {
        ok: false,
        errorCode: "EXPANSION_BUDGET_EXCEEDED",
        message: `扩展路径预计新增 ${(estimate.bytes / 1024 ** 2).toFixed(1)} MB，超出稀疏检出预算 (${policy.resourcePolicy.maxSparseCheckoutMb} MB)；请申请升级为 full_worktree。`,
        addedPaths: [],
        sparsePaths: lease.sparsePaths,
        expandedPaths: lease.expandedPaths,
        pulledLfsPaths: lease.pulledLfsPaths,
        estimatedBytes: lease.actualDiskBytes + estimate.bytes,
        maxAllowedBytes,
      };
    }

    const toAdd = useNoCone
      ? metaExpanded.map((p) => (p.startsWith("/") ? p : `/${p}`))
      : Array.from(
          new Set(
            candidateList.map((item) => {
              const abs = path.join(lease.rootPath, item);
              if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
                const parent = normalizeRepoRelPath(path.posix.dirname(item));
                return parent === "." ? "" : parent;
              }
              return item;
            }),
          ),
        ).filter(Boolean);

    if (toAdd.length > 0) {
      const sparseCfg = await runGitExec(
        lease.rootPath,
        ["config", "--get", "core.sparseCheckout"],
        { throwOnError: false },
      );
      if (sparseCfg.exitCode === 0 && sparseCfg.stdout.trim() === "true") {
        await runGitExec(
          lease.rootPath,
          ["sparse-checkout", "add", "--stdin"],
          {
            stdin: `${toAdd.join("\n")}\n`,
            env: { GIT_LFS_SKIP_SMUDGE: "1" },
          },
        );
      }
    }

    let newlyPulledLfs: string[] = [];
    if (options.pullLfs && policy.gitLfs.mode !== "skip") {
      newlyPulledLfs = await this.selectivePullLfs(
        lease.rootPath,
        safePaths,
        policy,
      );
    }

    const mergedSparse = Array.from(new Set([...lease.sparsePaths, ...toAdd]));
    const mergedExpanded = Array.from(
      new Set([...lease.expandedPaths, ...safePaths]),
    );
    const mergedLfs = Array.from(
      new Set([...lease.pulledLfsPaths, ...newlyPulledLfs]),
    );
    const actual = computeDirSizeStats(lease.rootPath);

    this.db
      .prepare(
        `UPDATE workspace_leases
         SET sparse_paths_json = ?, expanded_paths_json = ?, pulled_lfs_json = ?,
             actual_disk_bytes = ?, checked_out_files = ?, updated_at = ?
         WHERE workspace_id = ?`,
      )
      .run(
        JSON.stringify(mergedSparse),
        JSON.stringify(mergedExpanded),
        JSON.stringify(mergedLfs),
        actual.bytes,
        actual.files,
        Date.now(),
        workspaceId,
      );

    return {
      ok: true,
      addedPaths: toAdd,
      sparsePaths: mergedSparse,
      expandedPaths: mergedExpanded,
      pulledLfsPaths: mergedLfs,
      estimatedBytes: actual.bytes,
      maxAllowedBytes,
    };
  }

  /**
   * Monotonic lossless dynamic upgrade pipeline with strict anti-self-escalation
   * approval gate for `shared_readonly -> writable` and in-place `sparse/adaptive -> full`.
   */
  async upgradeWorkspace(
    params: UpgradeWorkspaceParams,
  ): Promise<UpgradeWorkspaceResult> {
    const lease = this.getLease(params.workspaceId);
    if (!lease) {
      throw new ServiceError(
        `Workspace lease '${params.workspaceId}' not found`,
        404,
        "WORKSPACE_NOT_FOUND",
      );
    }

    const fromRank = WORKSPACE_MODE_RANK[lease.mode];
    const toRank = WORKSPACE_MODE_RANK[params.targetMode];
    if (toRank <= fromRank) {
      throw new ServiceError(
        `禁止工作区模式降级或同级升级 (${lease.mode} -> ${params.targetMode})`,
        400,
        "WORKSPACE_DOWNGRADE_FORBIDDEN",
      );
    }

    const policy = this.getProjectWorkspacePolicy(lease.projectId);
    let formattedFullReason: string | null = null;
    if (params.targetMode === "full_worktree") {
      if (!policy.resourcePolicy.allowFullCheckout) {
        throw new ServiceError(
          "当前项目策略禁止升级至 full_worktree。",
          403,
          "FULL_CHECKOUT_DISABLED_BY_POLICY",
        );
      }
      formattedFullReason = formatFullCheckoutReason(params.fullCheckoutReason, null, {
        allowDefault: false,
      });
    }

    const eventId = `wsu-${crypto.randomUUID().slice(0, 12)}`;
    const now = Date.now();
    const profile = await detectProjectWorkspaceProfile(lease.rootPath);
    const ref = lease.baseCommitSha ?? "HEAD";
    const estimate = await this.estimatePathsCheckoutBytes(
      lease.rootPath,
      ref,
      params.targetMode === "full_worktree" ? [] : params.targetPaths ?? [],
      profile,
      params.lfsMode ?? policy.gitLfs.mode,
    );
    const deltaBytes = Math.max(0, estimate.bytes - lease.actualDiskBytes);

    const hasWriteAuth =
      params.userAuthorizedWrite === true ||
      lease.userAuthorizedWrite ||
      Boolean(params.approvedByUserId?.trim());

    // Hard anti-self-escalation gate: shared_readonly -> writable REQUIRES explicit authorization
    if (lease.mode === "shared_readonly" && !hasWriteAuth) {
      this.db
        .prepare(
          `INSERT INTO workspace_upgrade_events (
             id, project_id, ticket_id, from_workspace_id, to_workspace_id,
             from_mode, to_mode, trigger_source, approved_by_user_id, reason,
             full_checkout_reason, diff_transfer_method, added_paths_json,
             estimated_delta_bytes, status, error_text, created_at, resolved_at
           ) VALUES (?, ?, ?, ?, NULL, ?, ?, 'agent_within_auth', NULL, ?, ?, 'none', ?, ?, 'pending_approval', NULL, ?, NULL)`,
        )
        .run(
          eventId,
          lease.projectId,
          lease.ticketId,
          lease.workspaceId,
          lease.mode,
          params.targetMode,
          params.reason,
          formattedFullReason,
          JSON.stringify(params.targetPaths ?? []),
          deltaBytes,
          now,
        );
      return {
        status: "approval_required",
        upgradeEventId: eventId,
        fromWorkspaceId: lease.workspaceId,
        fromMode: lease.mode,
        toMode: params.targetMode,
        estimatedDeltaBytes: deltaBytes,
        estimatedDeltaFiles: estimate.files,
        reason: params.reason,
        fullCheckoutReason: formattedFullReason,
      };
    }

    // Large full_worktree confirmation threshold gate
    const confirmThresholdBytes =
      policy.resourcePolicy.confirmFullCheckoutOverMb * 1024 * 1024;
    if (
      params.targetMode === "full_worktree" &&
      !params.approvedByUserId?.trim() &&
      !params.userExplicitFullCheckout &&
      confirmThresholdBytes > 0 &&
      deltaBytes > confirmThresholdBytes
    ) {
      this.db
        .prepare(
          `INSERT INTO workspace_upgrade_events (
             id, project_id, ticket_id, from_workspace_id, to_workspace_id,
             from_mode, to_mode, trigger_source, approved_by_user_id, reason,
             full_checkout_reason, diff_transfer_method, added_paths_json,
             estimated_delta_bytes, status, error_text, created_at, resolved_at
           ) VALUES (?, ?, ?, ?, NULL, ?, ?, 'auto_policy', NULL, ?, ?, NULL, ?, ?, 'pending_approval', NULL, ?, NULL)`,
        )
        .run(
          eventId,
          lease.projectId,
          lease.ticketId,
          lease.workspaceId,
          lease.mode,
          params.targetMode,
          params.reason,
          formattedFullReason,
          JSON.stringify(params.targetPaths ?? []),
          deltaBytes,
          now,
        );
      return {
        status: "approval_required",
        upgradeEventId: eventId,
        fromWorkspaceId: lease.workspaceId,
        fromMode: lease.mode,
        toMode: params.targetMode,
        estimatedDeltaBytes: deltaBytes,
        estimatedDeltaFiles: estimate.files,
        reason: params.reason,
        fullCheckoutReason: formattedFullReason,
      };
    }

    const triggerSource: WorkspaceUpgradeTriggerSource =
      params.approvedByUserId?.trim() ? "user_approved" : "agent_within_auth";

    // Case A: shared_readonly -> writable mode (linked new lease preserving runtimeEnv)
    if (lease.mode === "shared_readonly" && params.targetMode !== "shared_readonly") {
      const targetWritableMode = params.targetMode;
      const newWorkspaceId = `ws-${crypto.randomUUID().slice(0, 12)}`;
      const rootReal = fs.realpathSync(lease.rootPath);
      const { targetBranch, baseCommitSha, isDirty } =
        await this.resolveTargetBranchAndBaseSha(
          rootReal,
          lease.targetBranch,
          lease.baseCommitSha,
        );
      const newLease = await this.prepareWorktreeInternal({
        workspaceId: newWorkspaceId,
        projectId: lease.projectId,
        rootReal,
        ticketId: lease.ticketId ?? newWorkspaceId,
        parentWorkspaceId: lease.workspaceId,
        mode: targetWritableMode,
        accessMode:
          targetWritableMode === "full_worktree" ? "full_write" : "scoped_write",
        runtimeEnv: ensureRuntimeEnvDirs(lease.runtimeEnv),
        targetBranch,
        baseCommitSha,
        dirtyAtStart: isDirty,
        profile,
        policy,
        requestedTargets: params.targetPaths ?? [],
        lfsMode: params.lfsMode ?? policy.gitLfs.mode,
        lfsIncludePaths: [],
        useNoCone: false,
        fullCheckoutReason: formattedFullReason,
        userAuthorizedWrite: true,
        fallbackReason: null,
        onProgress: params.onProgress,
      });

      this.releaseLeaseLock(lease.workspaceId);
      const doneAt = Date.now();
      this.db
        .prepare(
          `UPDATE workspace_leases SET status = 'cleaned', cleaned_at = ?, updated_at = ?
           WHERE workspace_id = ?`,
        )
        .run(doneAt, doneAt, lease.workspaceId);
      this.db
        .prepare(
          `INSERT INTO workspace_upgrade_events (
             id, project_id, ticket_id, from_workspace_id, to_workspace_id,
             from_mode, to_mode, trigger_source, approved_by_user_id, reason,
             full_checkout_reason, diff_transfer_method, added_paths_json,
             estimated_delta_bytes, status, error_text, created_at, resolved_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'none', ?, ?, 'completed', NULL, ?, ?)`,
        )
        .run(
          eventId,
          lease.projectId,
          lease.ticketId,
          lease.workspaceId,
          newLease.workspaceId,
          lease.mode,
          params.targetMode,
          triggerSource,
          params.approvedByUserId ?? null,
          params.reason,
          formattedFullReason,
          JSON.stringify(params.targetPaths ?? []),
          deltaBytes,
          now,
          doneAt,
        );
      return {
        status: "completed",
        upgradeEventId: eventId,
        fromWorkspaceId: lease.workspaceId,
        toWorkspaceId: newLease.workspaceId,
        fromMode: lease.mode,
        toMode: params.targetMode,
        diffTransferMethod: "none",
        lease: newLease,
      };
    }

    // Case B: sparse_worktree -> adaptive_worktree (metadata promotion in place)
    if (
      lease.mode === "sparse_worktree" &&
      params.targetMode === "adaptive_worktree"
    ) {
      const doneAt = Date.now();
      this.db
        .prepare(
          `UPDATE workspace_leases SET mode = 'adaptive_worktree', updated_at = ?
           WHERE workspace_id = ?`,
        )
        .run(doneAt, lease.workspaceId);
      this.db
        .prepare(
          `INSERT INTO workspace_upgrade_events (
             id, project_id, ticket_id, from_workspace_id, to_workspace_id,
             from_mode, to_mode, trigger_source, approved_by_user_id, reason,
             full_checkout_reason, diff_transfer_method, added_paths_json,
             estimated_delta_bytes, status, error_text, created_at, resolved_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'in_place_expand', ?, ?, 'completed', NULL, ?, ?)`,
        )
        .run(
          eventId,
          lease.projectId,
          lease.ticketId,
          lease.workspaceId,
          lease.workspaceId,
          lease.mode,
          params.targetMode,
          triggerSource,
          params.approvedByUserId ?? null,
          params.reason,
          JSON.stringify(params.targetPaths ?? []),
          deltaBytes,
          now,
          doneAt,
        );
      return {
        status: "completed",
        upgradeEventId: eventId,
        fromWorkspaceId: lease.workspaceId,
        toWorkspaceId: lease.workspaceId,
        fromMode: lease.mode,
        toMode: params.targetMode,
        diffTransferMethod: "in_place_expand",
        lease: this.getLease(lease.workspaceId)!,
      };
    }

    // Case C: sparse/adaptive -> full_worktree (in-place lossless expand, patch_transfer fallback)
    await checkFreeDiskSpace(
      lease.rootPath,
      deltaBytes,
      this.getMinFreeDiskGb(policy),
      { statfs: this.statfsFn },
    );

    const backupDir = path.join(lease.runtimeEnv.tmpDir, `upgrade-backup-${eventId}`);
    fs.mkdirSync(backupDir, { recursive: true });
    const headPatchPath = path.join(backupDir, "upgrade-head.patch");
    const stagedPatchPath = path.join(backupDir, "upgrade-staged.patch");
    const untrackedListPath = path.join(backupDir, "untracked.list");

    const headDiff = await runGitExec(
      lease.rootPath,
      ["diff", "--binary", "HEAD"],
      { throwOnError: false },
    );
    fs.writeFileSync(headPatchPath, headDiff.stdout, "utf8");
    const stagedDiff = await runGitExec(
      lease.rootPath,
      ["diff", "--cached", "--binary"],
      { throwOnError: false },
    );
    fs.writeFileSync(stagedPatchPath, stagedDiff.stdout, "utf8");
    const untrackedRes = await runGitExec(
      lease.rootPath,
      ["ls-files", "--others", "--exclude-standard"],
      { throwOnError: false },
    );
    const untrackedFiles = untrackedRes.stdout
      ? untrackedRes.stdout.split(/\r?\n/).filter(Boolean)
      : [];
    fs.writeFileSync(untrackedListPath, untrackedFiles.join("\n"), "utf8");

    const prepConcurrency = this.getPrepConcurrency(profile, policy);
    let diffTransferMethod: WorkspaceDiffTransferMethod = "in_place_expand";

    const tryInPlaceExpand = async (): Promise<void> => {
      await this.prepPool.run(lease.rootPath, prepConcurrency, async () => {
        params.onProgress?.({
          phase: "checking_out_files",
          workspaceId: lease.workspaceId,
          mode: "full_worktree",
          detail: "正在原地无损展开全量工作树",
        });
        await runGitExec(
          lease.rootPath,
          ["sparse-checkout", "disable"],
          {
            env:
              params.lfsMode === "full"
                ? undefined
                : { GIT_LFS_SKIP_SMUDGE: "1" },
          },
        );
      });
    };

    if (!params.forcePatchTransfer) {
      try {
        await tryInPlaceExpand();
      } catch {
        diffTransferMethod = "patch_transfer";
      }
    } else {
      diffTransferMethod = "patch_transfer";
    }

    if (diffTransferMethod === "in_place_expand") {
      const actual = computeDirSizeStats(lease.rootPath);
      const doneAt = Date.now();
      this.db
        .prepare(
          `UPDATE workspace_leases
           SET mode = 'full_worktree', access_mode = 'full_write',
               sparse_paths_json = '[]', full_checkout_reason = ?,
               actual_disk_bytes = ?, checked_out_files = ?, updated_at = ?
           WHERE workspace_id = ?`,
        )
        .run(formattedFullReason, actual.bytes, actual.files, doneAt, lease.workspaceId);
      this.db
        .prepare(
          `INSERT INTO workspace_upgrade_events (
             id, project_id, ticket_id, from_workspace_id, to_workspace_id,
             from_mode, to_mode, trigger_source, approved_by_user_id, reason,
             full_checkout_reason, diff_transfer_method, added_paths_json,
             estimated_delta_bytes, status, error_text, created_at, resolved_at
           ) VALUES (?, ?, ?, ?, ?, ?, 'full_worktree', ?, ?, ?, ?, 'in_place_expand', '[]', ?, 'completed', NULL, ?, ?)`,
        )
        .run(
          eventId,
          lease.projectId,
          lease.ticketId,
          lease.workspaceId,
          lease.workspaceId,
          lease.mode,
          triggerSource,
          params.approvedByUserId ?? null,
          params.reason,
          formattedFullReason,
          deltaBytes,
          now,
          doneAt,
        );
      return {
        status: "completed",
        upgradeEventId: eventId,
        fromWorkspaceId: lease.workspaceId,
        toWorkspaceId: lease.workspaceId,
        fromMode: lease.mode,
        toMode: "full_worktree",
        diffTransferMethod: "in_place_expand",
        lease: this.getLease(lease.workspaceId)!,
      };
    }

    // Fallback: patch_transfer to a brand-new full_worktree
    const marker = `${path.sep}.gamestudio${path.sep}worktrees${path.sep}`;
    const idx = lease.rootPath.lastIndexOf(marker);
    const projectRootReal = idx > 0 ? lease.rootPath.slice(0, idx) : lease.rootPath;
    const newWorkspaceId = `ws-${crypto.randomUUID().slice(0, 12)}`;
    const newLease = await this.prepareWorktreeInternal({
      workspaceId: newWorkspaceId,
      projectId: lease.projectId,
      rootReal: projectRootReal,
      ticketId: lease.ticketId ?? newWorkspaceId,
      parentWorkspaceId: lease.workspaceId,
      mode: "full_worktree",
      accessMode: "full_write",
      runtimeEnv: ensureRuntimeEnvDirs(lease.runtimeEnv),
      slug: "full-transfer",
      targetBranch: lease.targetBranch ?? "main",
      baseCommitSha: lease.baseCommitSha ?? "HEAD",
      dirtyAtStart: lease.dirtyAtStart,
      profile,
      policy,
      requestedTargets: [],
      lfsMode: params.lfsMode ?? policy.gitLfs.mode,
      lfsIncludePaths: [],
      useNoCone: false,
      fullCheckoutReason: formattedFullReason,
      userAuthorizedWrite: true,
      fallbackReason: null,
      onProgress: params.onProgress,
    });

    // Replay committed patches from old branch onto new worktree
    if (lease.baseCommitSha && lease.branchName) {
      const patchDir = path.join(backupDir, "commits");
      fs.mkdirSync(patchDir, { recursive: true });
      const fmtRes = await runGitExec(
        lease.rootPath,
        ["format-patch", "-o", patchDir, `${lease.baseCommitSha}..HEAD`],
        { throwOnError: false },
      );
      if (fmtRes.exitCode === 0) {
        const patchFiles = fs
          .readdirSync(patchDir)
          .filter((f) => f.endsWith(".patch"))
          .sort()
          .map((f) => path.join(patchDir, f));
        if (patchFiles.length > 0) {
          await runGitExec(newLease.rootPath, ["am", "--3way", ...patchFiles], {
            throwOnError: false,
          });
        }
      }
    }

    if (fs.existsSync(headPatchPath) && fs.statSync(headPatchPath).size > 0) {
      await runGitExec(newLease.rootPath, ["apply", "--binary", headPatchPath], {
        throwOnError: false,
      });
    }
    for (const rel of untrackedFiles) {
      if (rel === "node_modules") continue;
      const src = path.join(lease.rootPath, rel);
      const dst = path.join(newLease.rootPath, rel);
      if (fs.existsSync(src)) {
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.copyFileSync(src, dst);
      }
    }

    const doneAt = Date.now();
    this.releaseLeaseLock(lease.workspaceId);
    this.db
      .prepare(
        `UPDATE workspace_leases SET status = 'cleaned', cleaned_at = ?, updated_at = ?
         WHERE workspace_id = ?`,
      )
      .run(doneAt, doneAt, lease.workspaceId);
    this.db
      .prepare(
        `INSERT INTO workspace_upgrade_events (
           id, project_id, ticket_id, from_workspace_id, to_workspace_id,
           from_mode, to_mode, trigger_source, approved_by_user_id, reason,
           full_checkout_reason, diff_transfer_method, added_paths_json,
           estimated_delta_bytes, status, error_text, created_at, resolved_at
         ) VALUES (?, ?, ?, ?, ?, ?, 'full_worktree', ?, ?, ?, ?, 'patch_transfer', '[]', ?, 'completed', NULL, ?, ?)`,
      )
      .run(
        eventId,
        lease.projectId,
        lease.ticketId,
        lease.workspaceId,
        newLease.workspaceId,
        lease.mode,
        triggerSource,
        params.approvedByUserId ?? null,
        params.reason,
        formattedFullReason,
        deltaBytes,
        now,
        doneAt,
      );

    return {
      status: "completed",
      upgradeEventId: eventId,
      fromWorkspaceId: lease.workspaceId,
      toWorkspaceId: newLease.workspaceId,
      fromMode: lease.mode,
      toMode: "full_worktree",
      diffTransferMethod: "patch_transfer",
      lease: newLease,
    };
  }

  // ==================== Read-Only Workspace Inspection Tools ====================

  async listRepoTree(params: {
    workspaceId?: string;
    repoRoot?: string;
    prefix?: string;
    maxDepth?: number;
    includeMeta?: boolean;
    limit?: number;
  }): Promise<{
    entries: Array<{
      path: string;
      checkedOut: boolean;
      isLfs: boolean;
      sizeBytes: number;
    }>;
    totalMatched: number;
    truncated: boolean;
  }> {
    const lease = params.workspaceId ? this.getLease(params.workspaceId) : null;
    const repoRoot = lease?.rootPath ?? params.repoRoot;
    if (!repoRoot || !fs.existsSync(repoRoot)) {
      throw new ServiceError("项目工作区目录不可用", 404, "WORKSPACE_UNAVAILABLE");
    }
    const safePrefix = params.prefix
      ? assertSafeRepoRelPath(params.prefix, { allowDot: true })
      : "";
    const includeMeta = params.includeMeta !== false;
    const limit = Math.min(Math.max(1, params.limit ?? 200), 1000);
    const maxDepth = params.maxDepth && params.maxDepth > 0 ? params.maxDepth : null;
    const ref = lease?.baseCommitSha ?? "HEAD";
    const profile = await detectProjectWorkspaceProfile(repoRoot, ref);
    const isSparse =
      lease?.mode === "sparse_worktree" || lease?.mode === "adaptive_worktree";
    const useNoCone = Boolean(
      lease?.sparsePaths.some((p) => p.includes("*") || p.startsWith("/")),
    );

    const lsArgs = safePrefix
      ? ["ls-tree", "-r", "-l", ref, "--", safePrefix]
      : ["ls-tree", "-r", "-l", "--full-tree", ref];
    const ls = await runGitExec(repoRoot, lsArgs, { throwOnError: false });
    const entries: Array<{
      path: string;
      checkedOut: boolean;
      isLfs: boolean;
      sizeBytes: number;
    }> = [];
    let totalMatched = 0;

    if (ls.exitCode === 0 && ls.stdout) {
      for (const line of ls.stdout.split(/\r?\n/)) {
        if (!line) continue;
        const tabIdx = line.indexOf("\t");
        if (tabIdx <= 0) continue;
        const meta = line.slice(0, tabIdx).trim().split(/\s+/);
        if (meta[1] === "commit") continue;
        const relPath = normalizeRepoRelPath(line.slice(tabIdx + 1));
        if (!relPath || isForbiddenSecretPath(relPath)) continue;
        if (!includeMeta && relPath.toLowerCase().endsWith(".meta")) continue;
        if (maxDepth !== null) {
          const relFromPrefix = safePrefix
            ? relPath.slice(safePrefix.length).replace(/^\/+/, "")
            : relPath;
          const depth = relFromPrefix.split("/").length;
          if (depth > maxDepth) continue;
        }
        totalMatched += 1;
        if (entries.length >= limit) continue;

        const sizeBytes =
          meta[3] === "-" ? 0 : Number.parseInt(meta[3] ?? "0", 10) || 0;
        const isLfs =
          profile.usesGitLfs &&
          profile.lfsPatterns.some((pat) => lfsPatternMatchesPath(pat, relPath));
        const checkedOut = isSparse
          ? isPathCoveredBySparsePatterns(relPath, lease!.sparsePaths, useNoCone) &&
            fs.existsSync(path.join(repoRoot, relPath))
          : fs.existsSync(path.join(repoRoot, relPath));

        entries.push({ path: relPath, checkedOut, isLfs, sizeBytes });
      }
    }

    return {
      entries,
      totalMatched,
      truncated: totalMatched > entries.length,
    };
  }

  async readRepoFile(params: {
    workspaceId?: string;
    repoRoot?: string;
    path: string;
    startLine?: number;
    endLine?: number;
  }): Promise<{
    path: string;
    source: "working_tree" | "git_object";
    checkedOut: boolean;
    content: string;
    totalLines: number;
    truncated: boolean;
  }> {
    const safeRel = assertSafeRepoRelPath(params.path);
    const lease = params.workspaceId ? this.getLease(params.workspaceId) : null;
    const repoRoot = lease?.rootPath ?? params.repoRoot;
    if (!repoRoot || !fs.existsSync(repoRoot)) {
      throw new ServiceError("项目工作区目录不可用", 404, "WORKSPACE_UNAVAILABLE");
    }
    const rootReal = fs.realpathSync(repoRoot);
    const usePinnedCommit = lease?.analysisTargetMode === "pinned_commit";
    const absCandidate = path.resolve(rootReal, safeRel);

    let rawContent: string | null = null;
    let source: "working_tree" | "git_object" = "git_object";
    let checkedOut = false;

    if (!usePinnedCommit && fs.existsSync(absCandidate)) {
      const realTarget = fs.realpathSync(absCandidate);
      if (!isContainedPath(rootReal, realTarget)) {
        throw new ServiceError("检测到符号链接逃逸，已拒绝读取", 403, "READ_SYMLINK_ESCAPE");
      }
      const realRel = normalizeRepoRelPath(path.relative(rootReal, realTarget));
      if (isForbiddenSecretPath(realRel)) {
        throw new ServiceError("禁止读取密钥或敏感配置文件", 403, "READ_SECRET_PATH_FORBIDDEN");
      }
      const st = fs.statSync(realTarget);
      if (st.isFile()) {
        rawContent = fs.readFileSync(realTarget, "utf8");
        source = "working_tree";
        checkedOut = true;
      }
    }

    if (rawContent === null) {
      const ref = lease?.baseCommitSha ?? "HEAD";
      const showRes = await runGitExec(rootReal, ["show", `${ref}:${safeRel}`], {
        throwOnError: false,
      });
      if (showRes.exitCode !== 0) {
        throw new ServiceError(`文件不存在: ${safeRel}`, 404, "FILE_NOT_FOUND");
      }
      rawContent = showRes.stdout;
      source = "git_object";
      checkedOut = fs.existsSync(absCandidate);
    }

    const lines = rawContent.split(/\r?\n/);
    const totalLines = lines.length;
    const startLine = Math.max(1, params.startLine ?? 1);
    const endLine = params.endLine ? Math.min(totalLines, Math.max(startLine, params.endLine)) : totalLines;
    const sliced =
      params.startLine !== undefined || params.endLine !== undefined
        ? lines.slice(startLine - 1, endLine).join("\n")
        : rawContent;

    const redacted = redactSensitiveText(sliced);
    const buf = Buffer.from(redacted, "utf8");
    const truncated = buf.length > MAX_READ_REPO_FILE_BYTES;
    const content = truncated
      ? `${buf.subarray(0, MAX_READ_REPO_FILE_BYTES).toString("utf8")}\n…[truncated at 128KB]`
      : redacted;

    return {
      path: safeRel,
      source,
      checkedOut,
      content,
      totalLines,
      truncated,
    };
  }

  async searchRepo(params: {
    workspaceId?: string;
    repoRoot?: string;
    query: string;
    pathPrefix?: string;
    caseSensitive?: boolean;
    limit?: number;
  }): Promise<{
    matches: Array<{ path: string; line: number; text: string }>;
    truncated: boolean;
  }> {
    const query = params.query.trim();
    if (!query) {
      throw new ServiceError("搜索关键词不能为空", 400, "INVALID_QUERY");
    }
    const lease = params.workspaceId ? this.getLease(params.workspaceId) : null;
    const repoRoot = lease?.rootPath ?? params.repoRoot;
    if (!repoRoot || !fs.existsSync(repoRoot)) {
      throw new ServiceError("项目工作区目录不可用", 404, "WORKSPACE_UNAVAILABLE");
    }
    const safePrefix = params.pathPrefix
      ? assertSafeRepoRelPath(params.pathPrefix, { allowDot: true })
      : "";
    const limit = Math.min(Math.max(1, params.limit ?? 50), 200);
    const ref = lease?.baseCommitSha ?? "HEAD";
    const args = ["grep", "-n", "-I", "-F"];
    if (!params.caseSensitive) args.push("-i");
    args.push("-e", query, ref);
    if (safePrefix) {
      args.push("--", safePrefix);
    }
    const res = await runGitExec(repoRoot, args, { throwOnError: false });
    const matches: Array<{ path: string; line: number; text: string }> = [];
    let truncated = false;
    if (res.exitCode === 0 && res.stdout) {
      const refPrefix = `${ref}:`;
      for (const rawLine of res.stdout.split(/\r?\n/)) {
        if (!rawLine) continue;
        const withoutRef = rawLine.startsWith(refPrefix)
          ? rawLine.slice(refPrefix.length)
          : rawLine;
        const firstColon = withoutRef.indexOf(":");
        const secondColon =
          firstColon > 0 ? withoutRef.indexOf(":", firstColon + 1) : -1;
        if (firstColon <= 0 || secondColon <= firstColon) continue;
        const relPath = normalizeRepoRelPath(withoutRef.slice(0, firstColon));
        if (isForbiddenSecretPath(relPath)) continue;
        const lineNo = Number.parseInt(
          withoutRef.slice(firstColon + 1, secondColon),
          10,
        );
        const text = redactSensitiveText(withoutRef.slice(secondColon + 1)).slice(0, 400);
        if (matches.length >= limit) {
          truncated = true;
          break;
        }
        matches.push({
          path: relPath,
          line: Number.isFinite(lineNo) ? lineNo : 0,
          text,
        });
      }
    }
    return { matches, truncated };
  }

  async getGitInfo(params: {
    workspaceId?: string;
    repoRoot?: string;
  }): Promise<{
    branch: string | null;
    headSha: string | null;
    isDirty: boolean;
    mode: WorkspaceModeV2 | null;
    accessMode: FileAccessMode | null;
    analysisTargetMode: ReadonlyAnalysisTargetMode | null;
    sparsePaths: string[];
    expandedPaths: string[];
    isUnityProject: boolean;
    usesGitLfs: boolean;
    submodules: string[];
  }> {
    const lease = params.workspaceId ? this.getLease(params.workspaceId) : null;
    const repoRoot = lease?.rootPath ?? params.repoRoot;
    if (!repoRoot || !fs.existsSync(repoRoot)) {
      throw new ServiceError("项目工作区目录不可用", 404, "WORKSPACE_UNAVAILABLE");
    }
    const [headRes, brRes, statusRes, profile] = await Promise.all([
      runGitExec(repoRoot, ["rev-parse", "HEAD"], { throwOnError: false }),
      runGitExec(repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"], {
        throwOnError: false,
      }),
      runGitExec(repoRoot, ["--no-optional-locks", "status", "--porcelain=v1"], {
        throwOnError: false,
      }),
      detectProjectWorkspaceProfile(repoRoot),
    ]);
    return {
      branch:
        brRes.exitCode === 0 && brRes.stdout && brRes.stdout !== "HEAD"
          ? brRes.stdout
          : lease?.targetBranch ?? null,
      headSha: headRes.exitCode === 0 ? headRes.stdout.trim() : null,
      isDirty: statusRes.exitCode === 0 && statusRes.stdout.length > 0,
      mode: lease?.mode ?? null,
      accessMode: lease?.accessMode ?? null,
      analysisTargetMode: lease?.analysisTargetMode ?? null,
      sparsePaths: lease?.sparsePaths ?? [],
      expandedPaths: lease?.expandedPaths ?? [],
      isUnityProject: profile.isUnityProject,
      usesGitLfs: profile.usesGitLfs,
      submodules: profile.submodules,
    };
  }

  // ==================== Lifecycle, Orphan Reconciliation & 5-Gate GC ====================

  reconcileOrphanWorktrees(
    projectId: string,
    projectRoot: string,
  ): {
    markedMissingIds: string[];
    unknownDiskDirs: string[];
  } {
    const markedMissingIds: string[] = [];
    const unknownDiskDirs: string[] = [];
    const leases = this.listProjectLeases(projectId, {
      statuses: ["preparing", "active", "upgrading", "preserved_dirty", "failed"],
    });
    const knownPaths = new Set<string>();
    const now = Date.now();

    for (const lease of leases) {
      if (lease.mode === "shared_readonly") continue;
      if (!fs.existsSync(lease.rootPath)) {
        this.db
          .prepare(
            `UPDATE workspace_leases
             SET status = 'cleaned', gc_blocked_reason = 'missing_on_disk',
                 cleaned_at = ?, updated_at = ?
             WHERE workspace_id = ?`,
          )
          .run(now, now, lease.workspaceId);
        markedMissingIds.push(lease.workspaceId);
      } else {
        knownPaths.add(fs.realpathSync(lease.rootPath));
      }
    }

    if (fs.existsSync(projectRoot)) {
      const wtBase = path.join(fs.realpathSync(projectRoot), ".gamestudio", "worktrees");
      if (fs.existsSync(wtBase)) {
        for (const entry of fs.readdirSync(wtBase, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          const fullReal = fs.realpathSync(path.join(wtBase, entry.name));
          if (!knownPaths.has(fullReal)) {
            // NEVER auto-delete unknown disk dirs
            unknownDiskDirs.push(fullReal);
          }
        }
      }
    }

    return { markedMissingIds, unknownDiskDirs };
  }

  async gcExpiredLeases(
    projectId: string,
    projectRoot: string,
    now = Date.now(),
  ): Promise<{
    cleanedIds: string[];
    preservedDirty: Array<{ workspaceId: string; reason: string }>;
  }> {
    const cleanedIds: string[] = [];
    const preservedDirty: Array<{ workspaceId: string; reason: string }> = [];
    if (!fs.existsSync(projectRoot)) {
      return { cleanedIds, preservedDirty };
    }
    const rootReal = fs.realpathSync(projectRoot);
    const rows = this.db
      .prepare(
        `SELECT * FROM workspace_leases
         WHERE project_id = ?
           AND gc_after IS NOT NULL
           AND gc_after <= ?
           AND status IN ('active', 'preserved_dirty', 'failed')`,
      )
      .all(projectId, now) as WorkspaceLeaseRow[];

    for (const row of rows) {
      if (row.mode === "shared_readonly") {
        this.releaseLeaseLock(row.workspace_id);
        this.db
          .prepare(
            `UPDATE workspace_leases SET status = 'cleaned', cleaned_at = ?, updated_at = ?
             WHERE workspace_id = ?`,
          )
          .run(now, now, row.workspace_id);
        cleanedIds.push(row.workspace_id);
        continue;
      }

      const safety = await canSafelyDeleteWorkspace(this.getSafeDeleteDeps(), {
        projectRoot: rootReal,
        worktreePath: row.root_path,
        workspaceId: row.workspace_id,
        branchName: row.branch_name,
        targetBranch: row.target_branch,
      });

      if (!safety.safe) {
        const reason = safety.blockedReason ?? "unsafe_to_delete";
        this.db
          .prepare(
            `UPDATE workspace_leases
             SET status = 'preserved_dirty', gc_blocked_reason = ?, updated_at = ?
             WHERE workspace_id = ?`,
          )
          .run(reason, now, row.workspace_id);
        preservedDirty.push({ workspaceId: row.workspace_id, reason });
        continue;
      }

      this.releaseLeaseLock(row.workspace_id);
      await this.worktrees.removeWorktree({
        projectRoot: rootReal,
        worktreePath: row.root_path,
        branchName: row.branch_name,
        forceDeleteBranch: true,
        forceUserDiscard: true,
      });
      this.db
        .prepare(
          `UPDATE workspace_leases
           SET status = 'cleaned', gc_blocked_reason = NULL, cleaned_at = ?, updated_at = ?
           WHERE workspace_id = ?`,
        )
        .run(now, now, row.workspace_id);
      cleanedIds.push(row.workspace_id);
    }

    return { cleanedIds, preservedDirty };
  }

  assertUnityEditorSafe(
    projectId: string,
    targetDir: string,
    options: { operation?: "modify_manifest" | "launch_editor" | "both" } = {},
  ): void {
    assertUnityWorkspaceSafetyFromDb(this.db, projectId, targetDir, options);
  }
}
