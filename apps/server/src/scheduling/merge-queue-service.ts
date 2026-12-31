import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

function execGitBuffer(
  cwd: string,
  args: string[],
  opts?: { maxBuffer?: number; input?: string },
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      "git",
      args,
      {
        cwd,
        encoding: "buffer",
        maxBuffer: opts?.maxBuffer ?? 16 * 1024 * 1024,
        windowsHide: true,
      },
      (err, stdout) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(stdout);
      },
    );
    if (opts?.input !== undefined) {
      child.stdin?.end(opts.input, "utf8");
    }
  });
}

async function execGitText(
  cwd: string,
  args: string[],
  opts?: { maxBuffer?: number; input?: string },
): Promise<string> {
  const buf = await execGitBuffer(cwd, args, opts);
  return buf.toString("utf8");
}
import type Database from "better-sqlite3";
import type {
  FunctionalConflictPoint,
  MergeConflictCategory,
  MergeEscalationDecision,
  MergeResolutionAttemptRecord,
  ProjectEngineType,
} from "@gamestudio/protocol";
import { isGamestudioRuntimeRelPath } from "../services/gamestudio-paths.js";
import { runDeterministicPostGateAsync, type GateReport } from "../services/durable-execution-service.js";
import {
  isParallelResearchTicket,
  isSafeResearchDocPath,
  isStrictReadOnlyResearchTicket,
} from "./concurrency-policy.js";
import { EffectLaterError, EffectShutdownAbortError } from "./effects-queue.js";
import {
  detectAndResolveMigrationPrefixCollision,
  findFilesWithConflictMarkers,
  tryDeterministicConflictResolution,
  type MigrationRenameHint,
} from "./merge-deterministic-resolver.js";
import type { SchedulingEngine } from "./scheduling-engine.js";
import type { MergeQueueItem, MergeQueueStatus, MergeStrategy, MergeTier, SchedulingTicket } from "./types.js";
import { WorktreeManager, runGitExec } from "./worktree-manager.js";

const PROTECTED_CONSTRAINT_PATHS = [
  ".gamestudio/ledger/constraints.md",
  "docs/_ledger/constraints.md",
  ".gamestudio/constraints.md",
];

function isConstraintConflict(files: string[]): boolean {
  return files.some((f) => {
    const norm = f.replace(/\\/g, "/").toLowerCase();
    return PROTECTED_CONSTRAINT_PATHS.some((p) => norm === p || norm.endsWith(`/${p}`));
  });
}

interface MergeQueueRow {
  id: string;
  project_id: string;
  ticket_id: string;
  status: MergeQueueStatus;
  tier: MergeTier;
  merge_strategy: MergeStrategy;
  require_approval: number;
  conflicting_files_json: string;
  gate_report_json: string | null;
  integrator_attempts: number;
  merged_commit_sha: string | null;
  last_error: string | null;
  conflict_classification?: MergeConflictCategory | null;
  escalation_reason?: MergeEscalationDecision | null;
  resolution_audit_json?: string | null;
  created_at: number;
  updated_at: number;
  merged_at: number | null;
}

const RUNTIME_AUTO_LEDGER_PATHS = new Set([
  "docs/_ledger/STATE_DIGEST.md",
  "docs/_ledger/REPO_MAP.md",
  ".gamestudio/_ledger/STATE_DIGEST.md",
  ".gamestudio/_ledger/REPO_MAP.md",
]);

async function inspectRuntimeAutoLedgerOnlyDirty(rootReal: string): Promise<{
  tracked: string[];
  untracked: string[];
} | null> {
  const [stagedRes, deletedRes, modifiedRes, untrackedRes] = await Promise.all([
    runGitExec(rootReal, ["diff", "--cached", "--name-only"], { throwOnError: false }),
    runGitExec(rootReal, ["diff", "--name-only", "--diff-filter=D"], { throwOnError: false }),
    runGitExec(rootReal, ["diff", "--name-only"], { throwOnError: false }),
    runGitExec(rootReal, ["ls-files", "--others", "--exclude-standard"], {
      throwOnError: false,
    }),
  ]);
  if (
    stagedRes.exitCode !== 0 ||
    deletedRes.exitCode !== 0 ||
    modifiedRes.exitCode !== 0 ||
    untrackedRes.exitCode !== 0
  ) {
    return null;
  }
  if (stagedRes.stdout.length > 0 || deletedRes.stdout.length > 0) {
    return null;
  }
  const tracked = modifiedRes.stdout
    .split(/\r?\n/)
    .map((s) => s.trim().replace(/\\/g, "/"))
    .filter(Boolean);
  const untracked = untrackedRes.stdout
    .split(/\r?\n/)
    .map((s) => s.trim().replace(/\\/g, "/"))
    .filter(Boolean);
  const all = [...tracked, ...untracked];
  if (all.length === 0) {
    return { tracked: [], untracked: [] };
  }
  if (!all.every((p) => RUNTIME_AUTO_LEDGER_PATHS.has(p))) {
    return null;
  }
  return { tracked, untracked };
}

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapMergeRow(row: MergeQueueRow): MergeQueueItem {
  return {
    id: row.id,
    projectId: row.project_id,
    ticketId: row.ticket_id,
    status: row.status,
    tier: row.tier,
    mergeStrategy: row.merge_strategy,
    requireApproval: row.require_approval === 1,
    conflictingFiles: parseJsonSafe<string[]>(row.conflicting_files_json, []),
    gateReport: parseJsonSafe<Record<string, unknown> | null>(row.gate_report_json, null),
    integratorAttempts: row.integrator_attempts,
    mergedCommitSha: row.merged_commit_sha,
    lastError: row.last_error,
    conflictClassification: row.conflict_classification ?? null,
    escalationReason: row.escalation_reason ?? null,
    resolutionAudit: parseJsonSafe<MergeResolutionAttemptRecord[]>(
      row.resolution_audit_json,
      [],
    ),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    mergedAt: row.merged_at,
  };
}

export interface IntegratorModelInfo {
  providerId: string;
  modelId: string | null;
  modelEffort: string | null;
  modelTier: "t1" | "t2" | "t3";
  escalationBasis?: string | null;
}

export interface IntegratorContext {
  ticket: SchedulingTicket;
  worktreePath: string;
  targetBranch: string;
  conflictingFiles: string[];
  conflictError: string;
  attempt: number;
  stage?: "conflict" | "gate_fix";
  escalated?: boolean;
  escalationBasis?: string | null;
  previousAttemptSummary?: string | null;
  previousAttemptModel?: string | null;
  producerGuidance?: string | null;
  migrationRenameHints?: MigrationRenameHint[];
}

export interface IntegratorResult {
  resolved: boolean;
  summary?: string;
  conflictType?:
    | "non_functional"
    | "functional_conflict"
    | "needs_escalation"
    | "technical_unresolved";
  functionalConflictPoints?: FunctionalConflictPoint[];
  attemptedSteps?: string;
  recommendedAction?: string;
  exitedWithoutToolCall?: boolean;
  modelInfo?: IntegratorModelInfo;
}

export type IntegratorCallback = (
  ctx: IntegratorContext,
) => Promise<IntegratorResult>;

export interface MergeStageProgressEvent {
  stage: "rebasing" | "gate_checking" | "integrating";
  tier: MergeTier;
  conflictingFiles: string[];
  attempt?: number;
  escalated?: boolean;
  escalationBasis?: string | null;
  modelLabel?: string | null;
  detail: string;
}

export interface MergeProcessContext {
  projectRoot: string;
  engineType?: ProjectEngineType;
  runIntegrator?: IntegratorCallback;
  maxIntegratorAttempts?: number;
  isMainWorkspaceBusy?: () => boolean;
  producerApproved?: boolean;
  producerGuidance?: string | null;
  forceEscalated?: boolean;
  onMergeStageChange?: (event: MergeStageProgressEvent) => void;
}

/**
 * Serial per-project 3-tier merge funnel:
 *   L0: Zero-token deterministic rebase + gate check + --no-ff (or squash) merge + auto-cleanup
 *   L1: Dedicated Integrator Worker spawned only on git conflicts or gate failure
 *   L2: Producer decision card fallback preserving the unmerged worktree
 */
import { lfsPatternMatchesPath } from "./workspace/index.js";

export interface SpuriousSparseDeletionCheckResult {
  ok: boolean;
  spuriousDeletions: string[];
}

export interface UnityMetaIntegrityCheckResult {
  ok: boolean;
  missingMetaForAssets: string[];
  orphanedMetaDeletions: string[];
}

function normalizePosixMergePath(raw: string): string {
  return raw
    .replace(/\\/g, "/")
    .trim()
    .replace(/^\.\//, "")
    .replace(/\/+/g, "/")
    .replace(/\/$/, "");
}

function isInsideSparsePatterns(
  relPath: string,
  sparsePaths: ReadonlyArray<string>,
  useNoCone: boolean,
): boolean {
  const clean = normalizePosixMergePath(relPath);
  if (!clean) return false;
  if (!useNoCone) {
    if (!clean.includes("/")) return true;
    const parent = path.posix.dirname(clean);
    for (const rawPat of sparsePaths) {
      const pat = normalizePosixMergePath(rawPat);
      if (!pat) continue;
      if (clean === pat || clean.startsWith(`${pat}/`)) return true;
      if (pat === parent || pat.startsWith(`${parent}/`)) return true;
    }
    return false;
  }
  for (const rawPat of sparsePaths) {
    const pat = rawPat.trim();
    if (!pat || pat.startsWith("!")) continue;
    const norm = normalizePosixMergePath(pat.replace(/^\/+/, ""));
    if (!norm) continue;
    if (clean === norm || clean.startsWith(`${norm}/`) || lfsPatternMatchesPath(norm, clean)) {
      return true;
    }
  }
  return false;
}

/**
 * Checks both staged changes and `<baseRef>..HEAD` for files marked `D` (deleted)
 * outside active sparse-checkout patterns (never treating `S` skip-worktree entries as deletions).
 */
export async function checkSpuriousSparseDeletions(
  wtReal: string,
  sparsePaths: ReadonlyArray<string>,
  options: { baseRef?: string | null; useNoCone?: boolean } = {},
): Promise<SpuriousSparseDeletionCheckResult> {
  if (sparsePaths.length === 0) {
    return { ok: true, spuriousDeletions: [] };
  }
  const useNoCone =
    options.useNoCone ??
    sparsePaths.some((p) => p.includes("*") || p.startsWith("/"));

  const lsTypes = await runGitExec(wtReal, ["ls-files", "-t"], {
    throwOnError: false,
  });
  const skipWorktreeSet = new Set<string>();
  if (lsTypes.exitCode === 0 && lsTypes.stdout) {
    for (const line of lsTypes.stdout.split(/\r?\n/)) {
      if (!line.startsWith("S ")) continue;
      const rel = normalizePosixMergePath(line.slice(2));
      if (rel) skipWorktreeSet.add(rel);
    }
  }

  const deletedSet = new Set<string>();
  const collectDeletions = (stdout: string) => {
    for (const raw of stdout.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      const parts = line.split("\t");
      if (parts[0]?.startsWith("D") && parts[1]) {
        const rel = normalizePosixMergePath(parts[1]);
        if (rel) deletedSet.add(rel);
      }
    }
  };

  const cachedDiff = await runGitExec(
    wtReal,
    ["diff", "--cached", "--name-status"],
    { throwOnError: false },
  );
  if (cachedDiff.exitCode === 0 && cachedDiff.stdout) {
    collectDeletions(cachedDiff.stdout);
  }
  if (options.baseRef) {
    const commitDiff = await runGitExec(
      wtReal,
      ["diff", "--name-status", `${options.baseRef}..HEAD`],
      { throwOnError: false },
    );
    if (commitDiff.exitCode === 0 && commitDiff.stdout) {
      collectDeletions(commitDiff.stdout);
    }
  }

  const spuriousDeletions: string[] = [];
  for (const rel of deletedSet) {
    if (
      skipWorktreeSet.has(rel) ||
      !isInsideSparsePatterns(rel, sparsePaths, useNoCone)
    ) {
      spuriousDeletions.push(rel);
    }
  }
  return {
    ok: spuriousDeletions.length === 0,
    spuriousDeletions,
  };
}

export async function assertNoSpuriousSparseDeletions(
  wtReal: string,
  sparsePaths: ReadonlyArray<string>,
  options: { baseRef?: string | null; useNoCone?: boolean } = {},
): Promise<void> {
  const res = await checkSpuriousSparseDeletions(wtReal, sparsePaths, options);
  if (!res.ok) {
    throw new Error(
      `SPURIOUS_SPARSE_DELETION_DETECTED: refused to merge deletion of sparse-omitted file(s): ${res.spuriousDeletions.join(", ")}`,
    );
  }
}

/**
 * Unity `.meta` companion merge guard: detects newly added Assets files lacking `.meta`
 * companions and deleted `.meta` files whose owning asset still exists.
 */
export async function checkUnityMetaCompanionIntegrity(
  wtReal: string,
  baseRef: string,
): Promise<UnityMetaIntegrityCheckResult> {
  const isUnity =
    fs.existsSync(path.join(wtReal, "ProjectSettings", "ProjectVersion.txt")) &&
    fs.existsSync(path.join(wtReal, "Packages", "manifest.json"));
  if (!isUnity) {
    return { ok: true, missingMetaForAssets: [], orphanedMetaDeletions: [] };
  }

  const diffRes = await runGitExec(
    wtReal,
    ["diff", "--name-status", `${baseRef}..HEAD`],
    { throwOnError: false },
  );
  const addedAssets = new Set<string>();
  const addedMetas = new Set<string>();
  const deletedAssets = new Set<string>();
  const deletedMetas = new Set<string>();

  if (diffRes.exitCode === 0 && diffRes.stdout) {
    for (const raw of diffRes.stdout.split(/\r?\n/)) {
      const parts = raw.trim().split("\t");
      const status = parts[0] ?? "";
      const rel = parts[1] ? normalizePosixMergePath(parts[1]) : "";
      if (!rel || !rel.startsWith("Assets/")) continue;
      if (status.startsWith("A")) {
        if (rel.toLowerCase().endsWith(".meta")) addedMetas.add(rel);
        else addedAssets.add(rel);
      } else if (status.startsWith("D")) {
        if (rel.toLowerCase().endsWith(".meta")) deletedMetas.add(rel);
        else deletedAssets.add(rel);
      }
    }
  }

  const missingMetaForAssets: string[] = [];
  for (const asset of addedAssets) {
    const metaRel = `${asset}.meta`;
    if (!addedMetas.has(metaRel) && !fs.existsSync(path.join(wtReal, metaRel))) {
      missingMetaForAssets.push(asset);
    }
  }

  const orphanedMetaDeletions: string[] = [];
  for (const metaRel of deletedMetas) {
    const assetRel = metaRel.slice(0, -5);
    if (!deletedAssets.has(assetRel) && fs.existsSync(path.join(wtReal, assetRel))) {
      orphanedMetaDeletions.push(metaRel);
    }
  }

  return {
    ok: missingMetaForAssets.length === 0 && orphanedMetaDeletions.length === 0,
    missingMetaForAssets,
    orphanedMetaDeletions,
  };
}

function readActiveSparsePaths(wtReal: string): string[] {
  try {
    const dotGit = path.join(wtReal, ".git");
    if (!fs.existsSync(dotGit)) return [];
    let gitDir = dotGit;
    if (fs.lstatSync(dotGit).isFile()) {
      const text = fs.readFileSync(dotGit, "utf8");
      const m = /^gitdir:\s*(.+?)\s*$/m.exec(text);
      if (!m?.[1]) return [];
      gitDir = path.isAbsolute(m[1]) ? m[1] : path.resolve(wtReal, m[1]);
    }
    const cfgCandidates = [path.join(gitDir, "config.worktree"), path.join(gitDir, "config")];
    const enabled = cfgCandidates.some(
      (p) => fs.existsSync(p) && /sparseCheckout\s*=\s*true/i.test(fs.readFileSync(p, "utf8")),
    );
    if (!enabled) return [];
    const scPath = path.join(gitDir, "info", "sparse-checkout");
    if (!fs.existsSync(scPath)) return [];
    return fs
      .readFileSync(scPath, "utf8")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => Boolean(l) && !l.startsWith("#"));
  } catch {
    return [];
  }
}

export interface MergeQueueServiceOptions {
  onBeforeRemoveWorktree?: (info: {
    projectId: string;
    ticketId: string;
    worktreePath: string;
    workspaceRoot: string;
  }) => void;
}

export class MergeQueueService {
  private readonly projectChains = new Map<string, Promise<unknown>>();
  private readonly options: MergeQueueServiceOptions;

  constructor(
    private readonly db: Database.Database,
    private readonly engine: SchedulingEngine,
    private readonly worktrees: WorktreeManager,
    options?: MergeQueueServiceOptions,
  ) {
    this.options = options ?? {};
  }

  private persistMediaBeforeWorktreeRemoval(
    projectId: string,
    ticketId: string,
    worktreePath: string | null | undefined,
    workspaceRoot: string | null | undefined,
  ): void {
    if (!this.options.onBeforeRemoveWorktree || !worktreePath || !workspaceRoot) return;
    try {
      this.options.onBeforeRemoveWorktree({
        projectId,
        ticketId,
        worktreePath,
        workspaceRoot,
      });
    } catch {
      // Non-fatal: media archiving must never block worktree cleanup
    }
  }

  getItem(ticketId: string): MergeQueueItem | null {
    const row = this.db
      .prepare("SELECT * FROM scheduling_merge_queue WHERE ticket_id = ?")
      .get(ticketId) as MergeQueueRow | undefined;
    return row ? mapMergeRow(row) : null;
  }

  listProjectQueue(projectId: string): MergeQueueItem[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM scheduling_merge_queue WHERE project_id = ? ORDER BY created_at ASC",
      )
      .all(projectId) as MergeQueueRow[];
    return rows.map(mapMergeRow);
  }

  enqueueMerge(
    ticketId: string,
    options: { requireApproval?: boolean; strategy?: MergeStrategy } = {},
  ): MergeQueueItem {
    const ticket = this.engine.getTicket(ticketId);
    if (!ticket) {
      throw new Error(`Ticket '${ticketId}' not found`);
    }
    const now = Date.now();
    const id = `mq-${crypto.randomUUID().slice(0, 8)}`;
    const strategy: MergeStrategy = options.strategy ?? "no_ff";
    const requireApproval = options.requireApproval ? 1 : 0;

    this.db
      .prepare(
        `INSERT INTO scheduling_merge_queue (
           id, project_id, ticket_id, status, tier, merge_strategy, require_approval,
           created_at, updated_at
         ) VALUES (?, ?, ?, 'queued', 'L0', ?, ?, ?, ?)
         ON CONFLICT(ticket_id) DO UPDATE SET
           status = 'queued',
           tier = 'L0',
           merge_strategy = excluded.merge_strategy,
           require_approval = excluded.require_approval,
           conflicting_files_json = '[]',
           integrator_attempts = 0,
           conflict_classification = NULL,
           escalation_reason = NULL,
           resolution_audit_json = '[]',
           merged_commit_sha = NULL,
           merged_at = NULL,
           last_error = NULL,
           updated_at = excluded.updated_at`,
      )
      .run(id, ticket.projectId, ticket.id, strategy, requireApproval, now, now);

    return this.getItem(ticketId)!;
  }

  /** 用户从实时会话唤醒 merge_blocked 工单时，仅清零重试计数并保留历史冲突诊断供 Worker 阅读 */
  resetForUserResume(ticketId: string): MergeQueueItem | null {
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE scheduling_merge_queue
         SET status = 'queued',
             integrator_attempts = 0,
             merged_commit_sha = NULL,
             merged_at = NULL,
             last_error = NULL,
             updated_at = ?
         WHERE ticket_id = ?`,
      )
      .run(now, ticketId);
    return this.getItem(ticketId);
  }

  /**
   * 探测隔离分支是否已在 GameStudio 之外被人工/终端/其他代理合入目标主干：
   * 1. 分支仍在且已是 targetBranch 的祖先提交（常规 merge / ff）
   * 2. 分支仍在且 `git cherry <target> <branch>` 全部补丁均已等价合入（squash / cherry-pick / rebase）
   * 3. 分支/Worktree 已被外部删除，但 targetBranch 近期提交日志包含该 ticketId
   */
  async detectExternalGitMerge(
    projectRoot: string,
    ticket: SchedulingTicket,
  ): Promise<{
    merged: boolean;
    commitSha: string | null;
    method: "ancestor" | "patch_equivalent" | "commit_log_match" | null;
  }> {
    if (!projectRoot || !fs.existsSync(projectRoot)) {
      return { merged: false, commitSha: null, method: null };
    }
    const rootReal = fs.realpathSync(projectRoot);
    const targetBranch = ticket.targetBranch || "main";
    const targetHeadRes = await runGitExec(rootReal, ["rev-parse", targetBranch], {
      throwOnError: false,
    });
    if (targetHeadRes.exitCode !== 0 || !targetHeadRes.stdout.trim()) {
      return { merged: false, commitSha: null, method: null };
    }
    const targetHeadSha = targetHeadRes.stdout.trim();

    if (ticket.branchName) {
      const branchRefRes = await runGitExec(
        rootReal,
        ["rev-parse", "--verify", `refs/heads/${ticket.branchName}`],
        { throwOnError: false },
      );
      if (branchRefRes.exitCode === 0 && branchRefRes.stdout.trim()) {
        const branchSha = branchRefRes.stdout.trim();
        const hasOwnCommit =
          !ticket.baseGitRef || branchSha !== ticket.baseGitRef.trim();

        // Check uncommitted edits inside worktree if it still exists
        let wtHasDirty = false;
        if (ticket.worktreePath && fs.existsSync(ticket.worktreePath)) {
          const wtReal = fs.realpathSync(ticket.worktreePath);
          const wtSt = await runGitExec(wtReal, ["status", "--porcelain"], {
            throwOnError: false,
          });
          wtHasDirty = wtSt.stdout
            .split(/\r?\n/)
            .filter(Boolean)
            .filter((line) => !this.isHydratedNodeModulesStatusLine(rootReal, wtReal, line))
            .length > 0;
        }

        if (hasOwnCommit && !wtHasDirty) {
          const ancestorRes = await runGitExec(
            rootReal,
            ["merge-base", "--is-ancestor", branchSha, targetHeadSha],
            { throwOnError: false },
          );
          if (ancestorRes.exitCode === 0) {
            return { merged: true, commitSha: targetHeadSha, method: "ancestor" };
          }

          const cherryRes = await runGitExec(
            rootReal,
            ["cherry", targetHeadSha, branchSha],
            { throwOnError: false },
          );
          if (cherryRes.exitCode === 0 && cherryRes.stdout.trim().length > 0) {
            const lines = cherryRes.stdout
              .split(/\r?\n/)
              .map((l) => l.trim())
              .filter(Boolean);
            const hasApplied = lines.some((l) => l.startsWith("- "));
            const hasUnapplied = lines.some((l) => l.startsWith("+ "));
            if (hasApplied && !hasUnapplied) {
              return {
                merged: true,
                commitSha: targetHeadSha,
                method: "patch_equivalent",
              };
            }
          }
        }
      }
    }

    // Fallback when branch/worktree was externally removed (or squashed with ticketId in commit log)
    const logRes = await runGitExec(
      rootReal,
      [
        "log",
        "-n",
        "80",
        "--fixed-strings",
        `--grep=${ticket.id}`,
        "--format=%H",
        targetHeadSha,
      ],
      { throwOnError: false },
    );
    if (logRes.exitCode === 0 && logRes.stdout.trim().length > 0) {
      const matchedSha = logRes.stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
      if (matchedSha) {
        return {
          merged: true,
          commitSha: matchedSha,
          method: "commit_log_match",
        };
      }
    }

    return { merged: false, commitSha: null, method: null };
  }

  /** 将已在外部合入主干的工单收口为 merged 并清理残留 Worktree/分支 */
  async reconcileExternalMerge(
    ticketId: string,
    options: {
      projectRoot: string;
      forceManualConfirm?: boolean;
      mergedCommitSha?: string;
    },
  ): Promise<{
    reconciled: boolean;
    method: "ancestor" | "patch_equivalent" | "commit_log_match" | "manual_confirm" | null;
    commitSha: string | null;
    item: MergeQueueItem | null;
  }> {
    const ticket = this.engine.getTicket(ticketId);
    if (!ticket) {
      return { reconciled: false, method: null, commitSha: null, item: null };
    }
    if (ticket.status === "merged") {
      return {
        reconciled: true,
        method: null,
        commitSha: ticket.mergeCommitSha,
        item: this.getItem(ticketId),
      };
    }

    const detected = await this.detectExternalGitMerge(options.projectRoot, ticket);
    if (!detected.merged && !options.forceManualConfirm) {
      return {
        reconciled: false,
        method: null,
        commitSha: null,
        item: this.getItem(ticketId),
      };
    }

    let commitSha = options.mergedCommitSha?.trim() || detected.commitSha || null;
    if (!commitSha && options.projectRoot && fs.existsSync(options.projectRoot)) {
      const rootReal = fs.realpathSync(options.projectRoot);
      const targetBranch = ticket.targetBranch || "main";
      const headRes = await runGitExec(rootReal, ["rev-parse", targetBranch], {
        throwOnError: false,
      });
      if (headRes.exitCode === 0 && headRes.stdout.trim()) {
        commitSha = headRes.stdout.trim();
      }
    }
    const finalSha = commitSha || "external_merged";
    const now = Date.now();

    this.db.transaction(() => {
      if (!this.getItem(ticketId)) {
        this.enqueueMerge(ticketId);
      }
      this.updateQueueRow(ticketId, {
        status: "merged",
        mergedCommitSha: finalSha,
        mergedAt: now,
        lastError: null,
        conflictingFiles: [],
        escalationReason: null,
      });
      this.engine.markTicketMerged(ticketId, finalSha);
    })();

    if (
      options.projectRoot &&
      fs.existsSync(options.projectRoot) &&
      (ticket.worktreePath || ticket.branchName)
    ) {
      try {
        const realRoot = fs.realpathSync(options.projectRoot);
        this.persistMediaBeforeWorktreeRemoval(
          ticket.projectId,
          ticketId,
          ticket.worktreePath,
          realRoot,
        );
        await this.worktrees.removeWorktree({
          projectRoot: realRoot,
          worktreePath: ticket.worktreePath,
          branchName: ticket.branchName,
          forceDeleteBranch: true,
          forceUserDiscard: true,
        });
      } catch {
        // Non-fatal if already removed externally
      }
      this.engine.markWorktreeCleaned(ticketId);
    }

    return {
      reconciled: true,
      method: detected.merged ? detected.method : "manual_confirm",
      commitSha: finalSha,
      item: this.getItem(ticketId),
    };
  }

  /** 手动停止工单时同步收敛未终结的合并队列项，避免残留僵尸 needs_human 记录 */
  discardPendingForStoppedTicket(ticketId: string): boolean {
    const res = this.db
      .prepare(
        `UPDATE scheduling_merge_queue
         SET status = 'discarded', last_error = NULL, updated_at = ?
         WHERE ticket_id = ? AND status NOT IN ('merged', 'discarded')`,
      )
      .run(Date.now(), ticketId);
    return res.changes > 0;
  }

  private async branchTouchesAnyPath(
    cwd: string,
    baseRef: string,
    headRef: string,
    paths: string[],
    wtStatusLines: string[] = [],
  ): Promise<boolean> {
    if (paths.length === 0) return false;
    const pathSet = new Set(paths);
    for (const line of wtStatusLines) {
      const normalized = line.replace(/\\/g, "/");
      for (const target of pathSet) {
        if (normalized.endsWith(target)) return true;
      }
    }
    const diffRes = await runGitExec(
      cwd,
      ["diff", "--name-only", `${baseRef}...${headRef}`, "--", ...paths],
      { throwOnError: false },
    );
    if (diffRes.exitCode !== 0) {
      return true;
    }
    return diffRes.stdout.trim().length > 0;
  }

  async processTicketMerge(
    ticketId: string,
    context: MergeProcessContext,
  ): Promise<MergeQueueItem> {
    const ticket = this.engine.getTicket(ticketId);
    if (!ticket) {
      throw new Error(`Ticket '${ticketId}' not found`);
    }
    if (!this.getItem(ticketId)) {
      this.enqueueMerge(ticketId);
    }

    return this.runSerialized(ticket.projectId, () =>
      this.executeMergePipeline(ticketId, context),
    );
  }

  async approveMerge(
    ticketId: string,
    context: MergeProcessContext,
  ): Promise<MergeQueueItem> {
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE scheduling_merge_queue
         SET require_approval = 0, status = 'queued', integrator_attempts = 0,
             last_error = NULL, updated_at = ?
         WHERE ticket_id = ?`,
      )
      .run(now, ticketId);
    return this.processTicketMerge(ticketId, {
      ...context,
      producerApproved: true,
    });
  }

  async discardMerge(
    ticketId: string,
    context: { projectRoot: string },
  ): Promise<MergeQueueItem | null> {
    const ticket = this.engine.getTicket(ticketId);
    if (!ticket) {
      throw new Error(`Ticket '${ticketId}' not found`);
    }
    return this.runSerialized(ticket.projectId, async () => {
      const now = Date.now();
      this.persistMediaBeforeWorktreeRemoval(
        ticket.projectId,
        ticketId,
        ticket.worktreePath,
        context.projectRoot,
      );
      await this.worktrees.removeWorktree({
        projectRoot: context.projectRoot,
        worktreePath: ticket.worktreePath,
        branchName: ticket.branchName,
        forceDeleteBranch: true,
        forceUserDiscard: true,
      });
      this.db.transaction(() => {
        this.db
          .prepare(
            `UPDATE scheduling_merge_queue
             SET status = 'discarded', updated_at = ?
             WHERE ticket_id = ?`,
          )
          .run(now, ticketId);
        this.engine.stopTicket(ticketId, "discarded_by_user");
        this.engine.markWorktreeCleaned(ticketId);
      })();
      return this.getItem(ticketId);
    });
  }

  private runSerialized<T>(
    projectId: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    const prev = this.projectChains.get(projectId) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    const tail = next.then(
      () => undefined,
      () => undefined,
    );
    this.projectChains.set(projectId, tail);
    return next.finally(() => {
      if (this.projectChains.get(projectId) === tail) {
        this.projectChains.delete(projectId);
      }
    });
  }

  private updateQueueRow(
    ticketId: string,
    patch: {
      status?: MergeQueueStatus;
      tier?: MergeTier;
      conflictingFiles?: string[];
      gateReport?: GateReport | null;
      integratorAttempts?: number;
      mergedCommitSha?: string | null;
      lastError?: string | null;
      mergedAt?: number | null;
      conflictClassification?: MergeConflictCategory | null;
      escalationReason?: MergeEscalationDecision | null;
      resolutionAudit?: MergeResolutionAttemptRecord[];
    },
  ): void {
    const sets: string[] = [];
    const params: unknown[] = [];

    if (patch.status !== undefined) {
      sets.push("status = ?");
      params.push(patch.status);
    }
    if (patch.tier !== undefined) {
      sets.push("tier = ?");
      params.push(patch.tier);
    }
    if (patch.conflictingFiles !== undefined) {
      sets.push("conflicting_files_json = ?");
      params.push(JSON.stringify(patch.conflictingFiles));
    }
    if (patch.gateReport !== undefined) {
      sets.push("gate_report_json = ?");
      params.push(patch.gateReport ? JSON.stringify(patch.gateReport) : null);
    }
    if (patch.integratorAttempts !== undefined) {
      sets.push("integrator_attempts = ?");
      params.push(patch.integratorAttempts);
    }
    if (patch.mergedCommitSha !== undefined) {
      sets.push("merged_commit_sha = ?");
      params.push(patch.mergedCommitSha);
    }
    if (patch.lastError !== undefined) {
      sets.push("last_error = ?");
      params.push(patch.lastError);
    }
    if (patch.mergedAt !== undefined) {
      sets.push("merged_at = ?");
      params.push(patch.mergedAt);
    }
    if (patch.conflictClassification !== undefined) {
      sets.push("conflict_classification = ?");
      params.push(patch.conflictClassification);
    }
    if (patch.escalationReason !== undefined) {
      sets.push("escalation_reason = ?");
      params.push(patch.escalationReason);
    }
    if (patch.resolutionAudit !== undefined) {
      sets.push("resolution_audit_json = ?");
      params.push(JSON.stringify(patch.resolutionAudit));
    }

    sets.push("updated_at = ?");
    params.push(Date.now());
    params.push(ticketId);

    this.db
      .prepare(`UPDATE scheduling_merge_queue SET ${sets.join(", ")} WHERE ticket_id = ?`)
      .run(...params);
  }

  private appendAuditRecord(
    ticketId: string,
    record: MergeResolutionAttemptRecord,
  ): MergeResolutionAttemptRecord[] {
    const existing = this.getItem(ticketId)?.resolutionAudit ?? [];
    const next = [...existing, record];
    this.updateQueueRow(ticketId, { resolutionAudit: next });
    return next;
  }

  private formatModelLabel(info?: IntegratorModelInfo | null): string | null {
    if (!info) return null;
    const base = info.modelId
      ? `${info.providerId}/${info.modelId}`
      : info.providerId;
    return info.modelEffort ? `${base} · ${info.modelEffort}` : base;
  }

  private isImplicitFunctionalConflict(summary?: string | null): boolean {
    if (!summary) return false;
    return /功能冲突|需求冲突|互斥|覆盖主干已有功能|同主题重复工单|需要制作人拍板取舍/i.test(
      summary,
    );
  }

  private escalateToL2(
    ticketId: string,
    reason: string,
    conflictingFiles: string[] = [],
    gateReport?: GateReport | null,
    meta?: {
      conflictClassification?: MergeConflictCategory | null;
      escalationReason?: MergeEscalationDecision | null;
    },
  ): MergeQueueItem {
    this.db.transaction(() => {
      this.updateQueueRow(ticketId, {
        status: "needs_human",
        tier: "L2",
        conflictingFiles,
        ...(gateReport !== undefined ? { gateReport } : {}),
        ...(meta?.conflictClassification !== undefined
          ? { conflictClassification: meta.conflictClassification }
          : {}),
        ...(meta?.escalationReason !== undefined
          ? { escalationReason: meta.escalationReason }
          : {}),
        lastError: reason,
      });
      this.engine.markTicketMergeBlocked(ticketId, reason);
    })();
    return this.getItem(ticketId)!;
  }

  private async invokeIntegratorSafe(
    ticketId: string,
    context: MergeProcessContext,
    params: IntegratorContext,
    wtReal: string,
    priorAttempts: number,
    abortMergeOnDefer: boolean,
  ): Promise<IntegratorResult> {
    if (!context.runIntegrator) {
      return { resolved: false };
    }
    try {
      return await context.runIntegrator(params);
    } catch (err) {
      if (err instanceof EffectShutdownAbortError) {
        if (abortMergeOnDefer) {
          await runGitExec(wtReal, ["merge", "--abort"], { throwOnError: false });
        }
        throw err;
      }
      if (err instanceof EffectLaterError) {
        if (abortMergeOnDefer) {
          await runGitExec(wtReal, ["merge", "--abort"], { throwOnError: false });
        }
        this.updateQueueRow(ticketId, {
          status: "queued",
          integratorAttempts: Math.max(0, priorAttempts),
          lastError: err.message,
        });
        throw err;
      }
      return {
        resolved: false,
        conflictType: "technical_unresolved",
        summary: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private async executeMergePipeline(
    ticketId: string,
    context: MergeProcessContext,
  ): Promise<MergeQueueItem> {
    const ticket = this.engine.getTicket(ticketId);
    const queueItem = this.getItem(ticketId);
    if (!ticket || !queueItem) {
      throw new Error(`Missing ticket or merge queue item for ${ticketId}`);
    }
    if (queueItem.status === "merged" || queueItem.status === "discarded") {
      return queueItem;
    }

    // Before failing on missing worktree or re-running rebase, check if the branch was already merged externally!
    const externalReconciled = await this.reconcileExternalMerge(ticketId, {
      projectRoot: context.projectRoot,
    });
    if (externalReconciled.reconciled && externalReconciled.item) {
      return externalReconciled.item;
    }

    if (!ticket.worktreePath || !ticket.branchName || !fs.existsSync(ticket.worktreePath)) {
      return this.escalateToL2(
        ticketId,
        "Worktree 目录或分支缺失，需要人工检视确认",
        [],
        undefined,
        {
          conflictClassification: "environment_or_policy",
          escalationReason: "environment_blocked",
        },
      );
    }

    const rootReal = fs.realpathSync(context.projectRoot);
    const wtReal = fs.realpathSync(ticket.worktreePath);
    const targetBranch = ticket.targetBranch || "main";
    const maxAttempts = context.maxIntegratorAttempts ?? 2;

    await this.worktrees.ensureGitExclude(rootReal);

    this.db.transaction(() => {
      this.engine.markTicketMerging(ticketId);
      this.updateQueueRow(ticketId, {
        status: "rebasing",
        tier: "L0",
        lastError: null,
      });
    })();
    context.onMergeStageChange?.({
      stage: "rebasing",
      tier: "L0",
      conflictingFiles: [],
      detail: "正在同步主干分支并尝试 L0 自动合入",
    });

    const isSnapshotBase = await this.isSnapshotBaseRef(
      wtReal,
      ticket.baseGitRef,
      targetBranch,
    );
    const diffBase = isSnapshotBase && ticket.baseGitRef ? ticket.baseGitRef : targetBranch;
    const commitsAheadRes = await runGitExec(
      wtReal,
      ["rev-list", "--count", `${diffBase}..HEAD`],
      { throwOnError: false },
    );
    const commitsAhead =
      commitsAheadRes.exitCode === 0
        ? Math.max(0, Number.parseInt(commitsAheadRes.stdout, 10) || 0)
        : 1;
    const wtStatusRes = await runGitExec(wtReal, ["status", "--porcelain", "-uall"], {
      throwOnError: false,
    });
    const wtStatusLines = wtStatusRes.stdout
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter((line) => {
        if (!line) return false;
        if (line.startsWith("?? ")) {
          const rel = line.slice(3).trim().replace(/^"(.*)"$/, "$1");
          if (this.isHydratedNodeModulesSymlink(rootReal, wtReal, rel)) {
            return false;
          }
        }
        return true;
      });
    const wtHasUncommitted = wtStatusLines.length > 0;

    // Fast-path 0A: Zero commits ahead and clean worktree (e.g., pure analysis/research reported via MCP)
    if (commitsAhead === 0 && !wtHasUncommitted) {
      const targetHead =
        (
          await runGitExec(rootReal, ["rev-parse", targetBranch], {
            throwOnError: false,
          })
        ).stdout ||
        (await runGitExec(rootReal, ["rev-parse", "HEAD"], { throwOnError: false }))
          .stdout ||
        "noop";
      this.db.transaction(() => {
        this.updateQueueRow(ticketId, {
          status: "merged",
          mergedCommitSha: targetHead,
          mergedAt: Date.now(),
          lastError: null,
        });
        this.engine.markTicketMerged(ticketId, targetHead);
      })();
      this.persistMediaBeforeWorktreeRemoval(
        ticket.projectId,
        ticketId,
        wtReal,
        rootReal,
      );
      await this.worktrees.removeWorktree({
        projectRoot: rootReal,
        worktreePath: wtReal,
        branchName: ticket.branchName,
        forceDeleteBranch: true,
        forceUserDiscard: true,
      });
      this.engine.markWorktreeCleaned(ticketId);
      return this.getItem(ticketId)!;
    }

    const preMainStatus = await runGitExec(rootReal, ["status", "--porcelain"], {
      throwOnError: false,
    });
    let mainInitiallyDirty = preMainStatus.stdout.length > 0;
    if (mainInitiallyDirty) {
      const onlyRuntimeLedgers = await inspectRuntimeAutoLedgerOnlyDirty(rootReal);
      if (onlyRuntimeLedgers) {
        const ledgerPaths = [
          ...onlyRuntimeLedgers.tracked,
          ...onlyRuntimeLedgers.untracked,
        ];
        const ticketTouchesLedger = await this.branchTouchesAnyPath(
          wtReal,
          diffBase,
          "HEAD",
          ledgerPaths,
          wtStatusLines,
        );
        if (!ticketTouchesLedger) {
          mainInitiallyDirty = false;
        }
      }
    }

    // Fast-path 0B: Pure research ticket with ONLY brand-new non-overlapping Markdown docs
    if (isParallelResearchTicket(ticket)) {
      const newDocDelivery = await this.tryDeliverDisjointResearchDocs({
        ticket,
        rootReal,
        wtReal,
        diffBase,
        targetBranch,
        commitsAhead,
        wtStatusLines,
        mainDirty: mainInitiallyDirty,
      });
      if (newDocDelivery.delivered) {
        this.db.transaction(() => {
          this.updateQueueRow(ticketId, {
            status: "merged",
            mergedCommitSha: newDocDelivery.commitSha,
            mergedAt: Date.now(),
            lastError: null,
          });
          this.engine.markTicketMerged(ticketId, newDocDelivery.commitSha);
        })();
        this.persistMediaBeforeWorktreeRemoval(
          ticket.projectId,
          ticketId,
          wtReal,
          rootReal,
        );
        await this.worktrees.removeWorktree({
          projectRoot: rootReal,
          worktreePath: wtReal,
          branchName: ticket.branchName,
          forceDeleteBranch: true,
          forceUserDiscard: true,
        });
        this.engine.markWorktreeCleaned(ticketId);
        return this.getItem(ticketId)!;
      }
      if (
        !context.producerApproved &&
        mainInitiallyDirty &&
        isStrictReadOnlyResearchTicket(ticket)
      ) {
        return this.escalateToL2(
          ticketId,
          "纯调研工单尝试修改已有文件或非白名单文档，已阻断合入并保留现场供制作人确认",
        );
      }
    }

    // Guard against unfinished merge/rebase/cherry-pick state or raw conflict markers BEFORE any auto-commit!
    // Never run `git add -A && git commit` on a conflicted worktree (which would bake `<<<<<<< HEAD` markers into git history).
    const wtConflictBeforeCommit = await this.inspectWorktreeConflictState(wtReal);
    if (wtConflictBeforeCommit.hasInProgressOp) {
      await runGitExec(wtReal, ["merge", "--abort"], { throwOnError: false });
      await runGitExec(wtReal, ["rebase", "--abort"], { throwOnError: false });
      await runGitExec(wtReal, ["cherry-pick", "--abort"], { throwOnError: false });
    }
    const postAbortConflictCheck = await this.inspectWorktreeConflictState(wtReal);
    if (
      postAbortConflictCheck.unmergedFiles.length > 0 ||
      postAbortConflictCheck.filesWithMarkers.length > 0
    ) {
      const badFiles = Array.from(
        new Set([
          ...postAbortConflictCheck.unmergedFiles,
          ...postAbortConflictCheck.filesWithMarkers,
        ]),
      );
      return this.escalateToL2(
        ticketId,
        `检测到 Worktree 存在未解决的冲突标记 (${badFiles.join(", ")})，已阻止自动提交`,
        badFiles,
        undefined,
        {
          conflictClassification: "functional_conflict",
          escalationReason: "functional_conflict",
        },
      );
    }

    // Re-check dirty status after safely aborting any leftover in-progress merge/rebase
    const wtHasUncommittedAfterGuard = wtConflictBeforeCommit.hasInProgressOp
      ? (await runGitExec(wtReal, ["status", "--porcelain"], { throwOnError: false })).stdout
          .split(/\r?\n/)
          .filter(Boolean)
          .filter(
            (line) =>
              !this.isHydratedNodeModulesStatusLine(rootReal, wtReal, line),
          ).length > 0
      : wtHasUncommitted;

    // Commit any remaining uncommitted changes in the worktree (excluding hydrated node_modules symlink)
    // before entering dirty-main 3-way merge or clean-main rebase.
    if (wtHasUncommittedAfterGuard) {
      const stageRes = await runGitExec(wtReal, ["add", "-A"], { throwOnError: false });
      if (stageRes.exitCode === 0 && this.isHydratedNodeModulesSymlink(rootReal, wtReal, "node_modules")) {
        const inHead = await runGitExec(wtReal, ["ls-tree", "HEAD", "--", "node_modules"], {
          throwOnError: false,
        });
        if (!inHead.stdout.trim()) {
          await runGitExec(wtReal, ["reset", "-q", "HEAD", "--", "node_modules"], {
            throwOnError: false,
          });
        }
      }
      const stagedCheck = await runGitExec(wtReal, ["diff", "--cached", "--name-only"], {
        throwOnError: false,
      });
      if (stagedCheck.stdout.trim().length > 0) {
        const commitRes = await this.commitWorktreeWithFallback(wtReal, [
          "commit",
          "-m",
          `chore(${ticket.id}): commit pending worktree changes before merge`,
        ]);
        if (!commitRes.ok) {
          return this.escalateToL2(
            ticketId,
            `提交 Worktree 未提交改动失败 (${commitRes.stderr || "git commit failed"})`,
            [],
            undefined,
            {
              conflictClassification: "environment_or_policy",
              escalationReason: "environment_blocked",
            },
          );
        }
      }
    }

    // Guard against spurious sparse-checkout deletions and broken Unity .meta companions before rebase/merge
    const activeSparsePaths = readActiveSparsePaths(wtReal);
    if (activeSparsePaths.length > 0) {
      const sparseCheck = await checkSpuriousSparseDeletions(wtReal, activeSparsePaths, {
        baseRef: diffBase,
      });
      if (!sparseCheck.ok) {
        return this.escalateToL2(
          ticketId,
          `检测到稀疏检出范围外的文件被异常标记为删除 (${sparseCheck.spuriousDeletions.join(", ")})，已阻断合入`,
          sparseCheck.spuriousDeletions,
          undefined,
          {
            conflictClassification: "environment_or_policy",
            escalationReason: "environment_blocked",
          },
        );
      }
    }

    if (!context.producerApproved) {
      const metaCheck = await checkUnityMetaCompanionIntegrity(wtReal, diffBase);
      if (!metaCheck.ok) {
        const offending = [
          ...metaCheck.missingMetaForAssets,
          ...metaCheck.orphanedMetaDeletions,
        ];
        const parts: string[] = [];
        if (metaCheck.missingMetaForAssets.length > 0) {
          parts.push(`缺少 .meta: ${metaCheck.missingMetaForAssets.join(", ")}`);
        }
        if (metaCheck.orphanedMetaDeletions.length > 0) {
          parts.push(`孤立删除 .meta: ${metaCheck.orphanedMetaDeletions.join(", ")}`);
        }
        return this.escalateToL2(
          ticketId,
          `Unity .meta 伴生校验未通过（${parts.join("；")}），已阻断合入以防 GUID 损坏`,
          offending,
          undefined,
          {
            conflictClassification: "environment_or_policy",
            escalationReason: "environment_blocked",
          },
        );
      }
    }

    if (mainInitiallyDirty) {
      return this.executeDirtyMainMerge(
        ticketId,
        ticket,
        queueItem,
        context,
        rootReal,
        wtReal,
        targetBranch,
        queueItem.integratorAttempts,
        maxAttempts,
      );
    }

    // Step 1: L0 deterministic rebase onto latest targetBranch
    // 若非快照分支且分支已通过 git merge 包含最新 targetBranch（如会话中解决完冲突后重新提交），跳过无效 rebase 避免重放旧冲突。
    let currentIntegratorAttempts = queueItem.integratorAttempts;
    let skipRebase = false;
    if (!isSnapshotBase) {
      const ancestorCheck = await runGitExec(
        wtReal,
        ["merge-base", "--is-ancestor", targetBranch, "HEAD"],
        { throwOnError: false },
      );
      if (ancestorCheck.exitCode === 0) {
        skipRebase = true;
      }
    }

    const rebaseArgs =
      isSnapshotBase && ticket.baseGitRef
        ? ["rebase", "--onto", targetBranch, ticket.baseGitRef]
        : ["rebase", targetBranch];
    const rebaseRes = skipRebase
      ? { exitCode: 0, stdout: "", stderr: "" }
      : await runGitExec(wtReal, rebaseArgs, {
          throwOnError: false,
        });

    if (rebaseRes.exitCode !== 0) {
      const unmerged = await runGitExec(
        wtReal,
        ["diff", "--name-only", "--diff-filter=U"],
        { throwOnError: false },
      );
      const conflictingFiles = unmerged.stdout
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);

      await runGitExec(wtReal, ["rebase", "--abort"], { throwOnError: false });

      // Protected architectural ledger files bypass L1 straight to L2
      if (isConstraintConflict(conflictingFiles)) {
        return this.escalateToL2(
          ticketId,
          `冲突涉及锁定约束文件 (${conflictingFiles.join(", ")})，需制作人裁决`,
          conflictingFiles,
          undefined,
          {
            conflictClassification: "functional_conflict",
            escalationReason: "locked_constraint_conflict",
          },
        );
      }

      const loopRes = await this.runConflictResolutionLoop({
        ticketId,
        rootReal,
        wtReal,
        context,
        mergeTarget: targetBranch,
        alreadyInMergeConflict: false,
        initialConflictingFiles: conflictingFiles,
        initialError: rebaseRes.stderr || "Git conflict on rebase",
        priorAttempts: currentIntegratorAttempts,
        maxAttempts,
      });
      currentIntegratorAttempts = loopRes.attempts;

      if (!loopRes.resolved) {
        if (loopRes.resolvedByDeterministic) {
          // handled
        } else if (loopRes.escalationReason === "functional_conflict") {
          return this.escalateToL2(
            ticketId,
            loopRes.failureSummary ||
              `检测到功能冲突，需制作人拍板取舍 (${loopRes.conflictingFiles.join(", ")})`,
            loopRes.conflictingFiles,
            undefined,
            {
              conflictClassification: "functional_conflict",
              escalationReason: "functional_conflict",
            },
          );
        } else if (!context.runIntegrator) {
          return this.escalateToL2(
            ticketId,
            `自动变基冲突 (${loopRes.conflictingFiles.join(", ") || rebaseRes.stderr})`,
            loopRes.conflictingFiles,
            undefined,
            {
              conflictClassification: "non_functional",
              escalationReason: "unresolved_after_escalation",
            },
          );
        } else {
          return this.escalateToL2(
            ticketId,
            loopRes.failureSummary ||
              `L1 升档后仍未能解决冲突 (${loopRes.conflictingFiles.join(", ")})`,
            loopRes.conflictingFiles,
            undefined,
            {
              conflictClassification: "non_functional",
              escalationReason: "unresolved_after_escalation",
            },
          );
        }
      }
    }

    // Step 2: Run deterministic gate inside worktree (L0 or post-L1 verification)
    const gateRes = await this.runGateWithIntegratorLoop(
      ticketId,
      wtReal,
      ticket,
      context,
      currentIntegratorAttempts,
      maxAttempts,
      Boolean(context.forceEscalated || currentIntegratorAttempts >= 2),
      diffBase,
    );
    const gateReport = gateRes.gateReport;
    currentIntegratorAttempts = gateRes.attempts;

    if (gateReport.status === "failed") {
      return this.escalateToL2(
        ticketId,
        gateRes.failureSummary ||
          "合入自动化门禁校验未通过，需人工检查",
        [],
        gateReport,
        {
          conflictClassification:
            gateRes.escalationReason === "functional_conflict"
              ? "functional_conflict"
              : "gate_failure",
          escalationReason:
            gateRes.escalationReason ?? "unresolved_after_escalation",
        },
      );
    }

    // Step 3: Optional producer approval toggle before pushing to main
    const latestQueue = this.getItem(ticketId)!;
    if (latestQueue.requireApproval) {
      this.db.transaction(() => {
        this.updateQueueRow(ticketId, {
          status: "needs_human",
          tier: currentIntegratorAttempts > 0 ? "L1" : "L0",
          gateReport,
          conflictClassification: "environment_or_policy",
          escalationReason: "producer_approval_required",
        });
        this.engine.markTicketMergeBlocked(
          ticketId,
          "已通过门禁验证，等待制作人审批合入主干",
        );
      })();
      return this.getItem(ticketId)!;
    }

    // Step 4: Active serial_shared writer & dirty main guards (never run git stash or overwrite uncommitted edits)
    if (context.isMainWorkspaceBusy?.()) {
      const waitMsg = "Waiting for active serial_shared worker to finish before merging to main";
      this.updateQueueRow(ticketId, {
        status: "queued",
        gateReport,
        lastError: waitMsg,
      });
      throw new EffectLaterError(500, waitMsg);
    }

    const mainStatus = await runGitExec(rootReal, ["status", "--porcelain"], {
      throwOnError: false,
    });
    let parkedRuntimeLedgers: Array<{
      relPath: string;
      absPath: string;
      wasUntracked: boolean;
      content: Buffer;
    }> = [];
    if (mainStatus.stdout.length > 0) {
      const onlyRuntimeLedgers = await inspectRuntimeAutoLedgerOnlyDirty(rootReal);
      const ledgerPaths = onlyRuntimeLedgers
        ? [...onlyRuntimeLedgers.tracked, ...onlyRuntimeLedgers.untracked]
        : [];
      const incomingTouchesLedger =
        onlyRuntimeLedgers && ledgerPaths.length > 0
          ? await this.branchTouchesAnyPath(
              rootReal,
              targetBranch,
              ticket.branchName,
              ledgerPaths,
            )
          : false;
      if (!onlyRuntimeLedgers || incomingTouchesLedger) {
        return this.executeDirtyMainMerge(
          ticketId,
          ticket,
          latestQueue,
          context,
          rootReal,
          wtReal,
          targetBranch,
          currentIntegratorAttempts,
          maxAttempts,
        );
      }
      for (const relPath of onlyRuntimeLedgers.tracked) {
        const absPath = path.join(rootReal, relPath);
        if (fs.existsSync(absPath)) {
          parkedRuntimeLedgers.push({
            relPath,
            absPath,
            wasUntracked: false,
            content: fs.readFileSync(absPath),
          });
        }
      }
      for (const relPath of onlyRuntimeLedgers.untracked) {
        const absPath = path.join(rootReal, relPath);
        if (fs.existsSync(absPath)) {
          parkedRuntimeLedgers.push({
            relPath,
            absPath,
            wasUntracked: true,
            content: fs.readFileSync(absPath),
          });
        }
      }
    }

    const restoreParkedRuntimeLedgers = () => {
      for (const parked of parkedRuntimeLedgers) {
        try {
          fs.mkdirSync(path.dirname(parked.absPath), { recursive: true });
          fs.writeFileSync(parked.absPath, parked.content);
        } catch {}
      }
      parkedRuntimeLedgers = [];
    };

    let branchCommitSha: string | null = null;
    try {
      const trackedToReset = parkedRuntimeLedgers
        .filter((p) => !p.wasUntracked)
        .map((p) => p.relPath);
      if (trackedToReset.length > 0) {
        await runGitExec(rootReal, ["checkout", "--", ...trackedToReset]);
      }
      for (const untracked of parkedRuntimeLedgers.filter((p) => p.wasUntracked)) {
        fs.rmSync(untracked.absPath, { force: true });
      }

      const currentMainBranch = (
        await runGitExec(rootReal, ["rev-parse", "--abbrev-ref", "HEAD"])
      ).stdout;
      if (currentMainBranch !== targetBranch) {
        await runGitExec(rootReal, ["checkout", targetBranch]);
      }

      // Step 5: Merge into target branch (abort cleanly on failure so main is never left half-merged!)
      const brHead = await runGitExec(wtReal, ["rev-parse", "HEAD"], { throwOnError: false });
      if (brHead.exitCode === 0 && brHead.stdout.trim()) {
        branchCommitSha = brHead.stdout.trim();
      }
      try {
        if (latestQueue.mergeStrategy === "squash") {
          await runGitExec(rootReal, ["merge", "--squash", ticket.branchName]);
          const staged = await runGitExec(rootReal, ["diff", "--cached", "--name-only"], {
            throwOnError: false,
          });
          if (staged.stdout.length > 0) {
            await runGitExec(rootReal, [
              "commit",
              "-m",
              `feat(${ticket.id}): ${ticket.title}`,
            ]);
          }
        } else {
          await runGitExec(rootReal, [
            "merge",
            "--no-ff",
            "-m",
            `Merge ticket ${ticket.id}: ${ticket.title}`,
            ticket.branchName,
          ]);
        }
      } catch (mergeErr) {
        await runGitExec(rootReal, ["merge", "--abort"], { throwOnError: false });
        await runGitExec(rootReal, ["reset", "--merge"], { throwOnError: false });
        throw mergeErr;
      }
    } finally {
      restoreParkedRuntimeLedgers();
    }

    const mergedCommitSha = (
      await runGitExec(rootReal, ["rev-parse", "HEAD"])
    ).stdout;

    this.db.transaction(() => {
      this.updateQueueRow(ticketId, {
        status: "merged",
        mergedCommitSha,
        mergedAt: Date.now(),
        lastError: null,
      });
      this.engine.markTicketMerged(ticketId, mergedCommitSha);
    })();

    // Step 6: Automatic safe cleanup only AFTER verified merge commit
    this.persistMediaBeforeWorktreeRemoval(
      ticket.projectId,
      ticketId,
      wtReal,
      rootReal,
    );
    await this.worktrees.removeWorktree({
      projectRoot: rootReal,
      worktreePath: wtReal,
      branchName: ticket.branchName,
      forceDeleteBranch: latestQueue.mergeStrategy === "squash",
      forceUserDiscard: true,
    });
    this.engine.markWorktreeCleaned(ticketId);

    const mergedItem = this.getItem(ticketId)!;
    return {
      ...mergedItem,
      branchCommitSha: branchCommitSha ?? null,
    };
  }

  private async isSnapshotBaseRef(
    wtReal: string,
    baseGitRef: string | null,
    targetBranch: string,
  ): Promise<boolean> {
    if (!baseGitRef?.trim()) return false;
    const check = await runGitExec(
      wtReal,
      ["merge-base", "--is-ancestor", baseGitRef.trim(), targetBranch],
      { throwOnError: false },
    );
    return check.exitCode !== 0;
  }

  private isHydratedNodeModulesStatusLine(
    rootReal: string,
    wtReal: string,
    statusLine: string,
  ): boolean {
    const rawPath = statusLine.slice(3).trim();
    const cleanPath = rawPath.includes(" -> ")
      ? rawPath.split(" -> ").pop()!.trim()
      : rawPath;
    return this.isHydratedNodeModulesSymlink(
      rootReal,
      wtReal,
      cleanPath.replace(/^"|"$/g, ""),
    );
  }

  private isHydratedNodeModulesSymlink(
    rootReal: string,
    wtReal: string,
    relPath: string,
  ): boolean {
    const norm = relPath.replace(/\\/g, "/").replace(/\/+$/, "").trim();
    if (norm !== "node_modules") return false;
    const wtNm = path.join(wtReal, "node_modules");
    const rootNm = path.join(rootReal, "node_modules");
    try {
      const st = fs.lstatSync(wtNm);
      if (!st.isSymbolicLink()) return false;
      const resolvedTarget = path.resolve(wtReal, fs.readlinkSync(wtNm));
      if (resolvedTarget === rootNm) return true;
      if (fs.existsSync(rootNm) && fs.existsSync(wtNm)) {
        return fs.realpathSync(wtNm) === fs.realpathSync(rootNm);
      }
    } catch {
      return false;
    }
    return false;
  }

  private async isHydratedNodeModulesBlobEntry(
    rootReal: string,
    wtReal: string,
    entry: { status: string; newMode: string; newSha: string; relPath: string },
  ): Promise<boolean> {
    const norm = entry.relPath.replace(/\\/g, "/").replace(/\/+$/, "");
    if (norm !== "node_modules" || entry.newMode !== "120000" || entry.status !== "A") {
      return false;
    }
    try {
      const targetRaw = (await execGitText(wtReal, ["cat-file", "blob", entry.newSha])).trim();
      const resolvedTarget = path.resolve(wtReal, targetRaw);
      const rootNm = path.join(rootReal, "node_modules");
      if (resolvedTarget === rootNm) return true;
      if (fs.existsSync(rootNm) && fs.existsSync(resolvedTarget)) {
        return fs.realpathSync(resolvedTarget) === fs.realpathSync(rootNm);
      }
    } catch {
      return false;
    }
    return false;
  }

  /**
   * Handles pure-research worktrees that only added brand-new Markdown documents.
   * - On clean main with uncommitted new docs: commits them in the worktree so normal L0 merge runs.
   * - On dirty main: verifies every deliverable is strictly a brand-new safe doc path not existing
   *   in rootReal, then materializes them with exclusive-create (`wx`) without touching git index.
   */
  private async tryDeliverDisjointResearchDocs(params: {
    ticket: SchedulingTicket;
    rootReal: string;
    wtReal: string;
    diffBase: string;
    targetBranch: string;
    commitsAhead: number;
    wtStatusLines: string[];
    mainDirty: boolean;
  }): Promise<{ delivered: boolean; commitSha: string }> {
    const candidateSet = new Set<string>();

    if (!params.mainDirty) {
      if (params.commitsAhead === 0 && params.wtStatusLines.length > 0) {
        for (const line of params.wtStatusLines) {
          if (!line.startsWith("?? ")) {
            return { delivered: false, commitSha: "" };
          }
          const rel = line.slice(3).trim().replace(/^"(.*)"$/, "$1");
          if (!isSafeResearchDocPath(rel)) {
            return { delivered: false, commitSha: "" };
          }
          const absSrc = path.resolve(params.wtReal, rel);
          if (!fs.existsSync(absSrc) || !fs.statSync(absSrc).isFile()) {
            return { delivered: false, commitSha: "" };
          }
          candidateSet.add(rel);
        }
        const toCommit = [...candidateSet];
        if (toCommit.length > 0) {
          await runGitExec(params.wtReal, ["add", "--", ...toCommit], {
            throwOnError: false,
          });
          await runGitExec(
            params.wtReal,
            ["commit", "-q", "-m", `docs(${params.ticket.id}): ${params.ticket.title}`],
            { throwOnError: false },
          );
        }
      }
      return { delivered: false, commitSha: "" };
    }

    if (params.commitsAhead > 0) {
      const diffRes = await runGitExec(
        params.wtReal,
        ["diff", "--name-status", `${params.diffBase}..HEAD`],
        { throwOnError: false },
      );
      if (diffRes.exitCode !== 0 || !diffRes.stdout) {
        return { delivered: false, commitSha: "" };
      }
      const lines = diffRes.stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      for (const line of lines) {
        const [status, ...rest] = line.split("\t");
        const rel = rest.join("\t").trim();
        if (
          status === "A" &&
          rel.replace(/\\/g, "/") === "node_modules" &&
          this.isHydratedNodeModulesSymlink(params.rootReal, params.wtReal, rel)
        ) {
          continue;
        }
        if (status !== "A" || !isSafeResearchDocPath(rel)) {
          return { delivered: false, commitSha: "" };
        }
        candidateSet.add(rel);
      }
    }

    if (params.wtStatusLines.length > 0) {
      for (const line of params.wtStatusLines) {
        if (!line.startsWith("?? ")) {
          return { delivered: false, commitSha: "" };
        }
        const rel = line.slice(3).trim().replace(/^"(.*)"$/, "$1");
        if (!isSafeResearchDocPath(rel)) {
          return { delivered: false, commitSha: "" };
        }
        const absSrc = path.resolve(params.wtReal, rel);
        if (!fs.existsSync(absSrc) || !fs.statSync(absSrc).isFile()) {
          return { delivered: false, commitSha: "" };
        }
        candidateSet.add(rel);
      }
    }

    const candidateFiles = [...candidateSet];
    if (candidateFiles.length === 0) {
      return { delivered: false, commitSha: "" };
    }

    // Verify zero overlap with rootReal before writing anything
    for (const rel of candidateFiles) {
      const srcPath = path.resolve(params.wtReal, rel);
      const dstPath = path.resolve(params.rootReal, rel);
      if (
        !srcPath.startsWith(params.wtReal + path.sep) ||
        !dstPath.startsWith(params.rootReal + path.sep)
      ) {
        return { delivered: false, commitSha: "" };
      }
      if (!fs.existsSync(srcPath) || !fs.statSync(srcPath).isFile()) {
        return { delivered: false, commitSha: "" };
      }
      if (fs.existsSync(dstPath)) {
        return { delivered: false, commitSha: "" };
      }
    }

    const writtenPaths: string[] = [];
    try {
      for (const rel of candidateFiles) {
        const srcPath = path.resolve(params.wtReal, rel);
        const dstPath = path.resolve(params.rootReal, rel);
        fs.mkdirSync(path.dirname(dstPath), { recursive: true });
        const content = fs.readFileSync(srcPath);
        fs.writeFileSync(dstPath, content, { flag: "wx" });
        writtenPaths.push(dstPath);
      }
    } catch {
      for (const p of writtenPaths) {
        fs.rmSync(p, { force: true });
      }
      return { delivered: false, commitSha: "" };
    }

    const headSha =
      (
        await runGitExec(params.wtReal, ["rev-parse", "HEAD"], {
          throwOnError: false,
        })
      ).stdout ||
      (
        await runGitExec(params.rootReal, ["rev-parse", params.targetBranch], {
          throwOnError: false,
        })
      ).stdout ||
      "research-doc";
    return { delivered: true, commitSha: headSha };
  }

  private async runWorktreeGate(
    wtReal: string,
    rootReal: string,
    ticket: SchedulingTicket,
    engineType: ProjectEngineType,
  ): Promise<GateReport> {
    return runDeterministicPostGateAsync({
      workspaceRoot: wtReal,
      gateConfigRoot: rootReal,
      engineType,
      protectedPaths: ticket.sprintContract?.protectedPaths,
      baseGitRef: ticket.baseGitRef,
      jobStartedAt: ticket.createdAt,
      jobCreatedAt: ticket.createdAt,
      roleLabel: "code",
      deliverablesCount: 1,
    });
  }

  private async inspectWorktreeConflictState(wtReal: string): Promise<{
    hasInProgressOp: boolean;
    unmergedFiles: string[];
    filesWithMarkers: string[];
  }> {
    let hasInProgressOp = false;
    try {
      const gitDirRaw = (
        await runGitExec(wtReal, ["rev-parse", "--git-dir"], { throwOnError: false })
      ).stdout.trim();
      if (gitDirRaw) {
        const absGitDir = path.isAbsolute(gitDirRaw)
          ? gitDirRaw
          : path.resolve(wtReal, gitDirRaw);
        hasInProgressOp =
          fs.existsSync(path.join(absGitDir, "MERGE_HEAD")) ||
          fs.existsSync(path.join(absGitDir, "REBASE_HEAD")) ||
          fs.existsSync(path.join(absGitDir, "CHERRY_PICK_HEAD")) ||
          fs.existsSync(path.join(absGitDir, "rebase-merge")) ||
          fs.existsSync(path.join(absGitDir, "rebase-apply"));
      }
    } catch {}

    const unmergedRes = await runGitExec(
      wtReal,
      ["diff", "--name-only", "--diff-filter=U"],
      { throwOnError: false },
    );
    const unmergedFiles = unmergedRes.stdout
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);

    const [modifiedRes, stagedRes, untrackedRes] = await Promise.all([
      runGitExec(wtReal, ["diff", "--name-only"], { throwOnError: false }),
      runGitExec(wtReal, ["diff", "--cached", "--name-only"], { throwOnError: false }),
      runGitExec(wtReal, ["ls-files", "--others", "--exclude-standard"], {
        throwOnError: false,
      }),
    ]);
    const candidateFiles = Array.from(
      new Set(
        [
          ...unmergedFiles,
          ...modifiedRes.stdout.split(/\r?\n/),
          ...stagedRes.stdout.split(/\r?\n/),
          ...untrackedRes.stdout.split(/\r?\n/),
        ]
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    );
    const filesWithMarkers =
      candidateFiles.length > 0
        ? findFilesWithConflictMarkers(wtReal, candidateFiles)
        : [];
    return { hasInProgressOp, unmergedFiles, filesWithMarkers };
  }

  private async commitWorktreeWithFallback(
    wtReal: string,
    args: string[],
  ): Promise<{ ok: boolean; stderr: string }> {
    const res = await runGitExec(wtReal, args, { throwOnError: false });
    if (res.exitCode === 0) return { ok: true, stderr: "" };
    const fallback = await runGitExec(
      wtReal,
      ["-c", "user.name=GameStudio Merge", "-c", "user.email=merge@gamestudio.local", ...args],
      { throwOnError: false },
    );
    return { ok: fallback.exitCode === 0, stderr: fallback.stderr || res.stderr };
  }

  private async runConflictResolutionLoop(params: {
    ticketId: string;
    rootReal: string;
    wtReal: string;
    context: MergeProcessContext;
    mergeTarget: string;
    alreadyInMergeConflict: boolean;
    initialConflictingFiles: string[];
    initialError: string;
    priorAttempts: number;
    maxAttempts: number;
  }): Promise<{
    resolved: boolean;
    resolvedByDeterministic?: boolean;
    attempts: number;
    conflictingFiles: string[];
    escalationReason?: MergeEscalationDecision;
    failureSummary?: string;
    didEscalate?: boolean;
  }> {
    let attempts = params.priorAttempts;
    let conflictingFiles = [...params.initialConflictingFiles];
    let resolved = false;
    let resolvedByDeterministic = false;
    let firstIteration = true;
    let didEscalate = Boolean(params.context.forceEscalated);
    let previousAttemptSummary: string | null = null;
    let previousAttemptModel: string | null = null;
    let escalationReason: MergeEscalationDecision | undefined;
    let failureSummary: string | undefined;

    if (!params.alreadyInMergeConflict) {
      await runGitExec(
        params.wtReal,
        ["merge", "--no-commit", "--no-ff", params.mergeTarget],
        { throwOnError: false },
      );
      const liveAfterStart = await runGitExec(
        params.wtReal,
        ["diff", "--name-only", "--diff-filter=U"],
        { throwOnError: false },
      );
      const liveList = liveAfterStart.stdout
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (liveList.length > 0) {
        conflictingFiles = liveList;
      }
      firstIteration = false;
    }

    // Stage 0: L0 确定性非功能冲突消解（JSON 非重叠键 AST 合并、TS/JS import 并集）
    if (conflictingFiles.length > 0 && !isConstraintConflict(conflictingFiles)) {
      const detRes = await tryDeterministicConflictResolution({
        wtReal: params.wtReal,
        rootReal: params.rootReal,
        conflictingFiles,
      });
      if (detRes.resolvedFiles.length > 0) {
        const leftMarkers = findFilesWithConflictMarkers(
          params.wtReal,
          detRes.remainingFiles,
        );
        const liveUnmerged = await runGitExec(
          params.wtReal,
          ["diff", "--name-only", "--diff-filter=U"],
          { throwOnError: false },
        );
        const remainingUnmerged = liveUnmerged.stdout
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
        const trulyRemaining = Array.from(
          new Set([...remainingUnmerged, ...leftMarkers]),
        );

        if (trulyRemaining.length === 0) {
          await this.commitWorktreeWithFallback(params.wtReal, [
            "commit",
            "--no-edit",
            "-m",
            `Merge ${params.mergeTarget} for ${params.ticketId} (L0 deterministic)`,
          ]);
          this.appendAuditRecord(params.ticketId, {
            attempt: 0,
            stage: "l0_deterministic",
            escalated: false,
            classification: "non_functional",
            outcome: "resolved",
            summary: detRes.summary,
            conflictingFiles: detRes.resolvedFiles,
            createdAt: Date.now(),
          });
          this.updateQueueRow(params.ticketId, {
            tier: "L0",
            conflictClassification: "non_functional",
            conflictingFiles: [],
          });
          params.context.onMergeStageChange?.({
            stage: "rebasing",
            tier: "L0",
            conflictingFiles: [],
            detail: `${detRes.summary}，已自动完成合并进入门禁校验`,
          });
          return {
            resolved: true,
            resolvedByDeterministic: true,
            attempts,
            conflictingFiles: [],
            didEscalate: false,
          };
        }

        conflictingFiles = trulyRemaining;
        this.appendAuditRecord(params.ticketId, {
          attempt: 0,
          stage: "l0_deterministic",
          escalated: false,
          classification: "non_functional",
          outcome: "needs_escalation",
          summary: detRes.summary,
          conflictingFiles: trulyRemaining,
          createdAt: Date.now(),
        });
        this.updateQueueRow(params.ticketId, { conflictingFiles });
      }
    }

    if (!params.context.runIntegrator || attempts >= params.maxAttempts) {
      await runGitExec(params.wtReal, ["merge", "--abort"], { throwOnError: false });
      return {
        resolved: false,
        attempts,
        conflictingFiles,
        escalationReason: "unresolved_after_escalation",
        failureSummary: `自动合并冲突 (${conflictingFiles.join(", ") || params.initialError})`,
        didEscalate,
      };
    }

    let roundInConflict = 0;
    while (attempts < params.maxAttempts && !resolved) {
      roundInConflict += 1;
      attempts += 1;
      const isEscalatedRound = Boolean(
        params.context.forceEscalated || roundInConflict >= 2 || attempts >= 2,
      );
      if (isEscalatedRound) didEscalate = true;

      this.updateQueueRow(params.ticketId, {
        status: "integrating",
        tier: "L1",
        conflictingFiles,
        integratorAttempts: attempts,
      });

      if (!(firstIteration && params.alreadyInMergeConflict)) {
        if (roundInConflict > 1) {
          await runGitExec(
            params.wtReal,
            ["merge", "--no-commit", "--no-ff", params.mergeTarget],
            { throwOnError: false },
          );
          const roundUnmerged = await runGitExec(
            params.wtReal,
            ["diff", "--name-only", "--diff-filter=U"],
            { throwOnError: false },
          );
          const roundConflictFiles = roundUnmerged.stdout
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean);
          const detCandidates =
            roundConflictFiles.length > 0 ? roundConflictFiles : conflictingFiles;
          if (detCandidates.length > 0 && !isConstraintConflict(detCandidates)) {
            await tryDeterministicConflictResolution({
              wtReal: params.wtReal,
              rootReal: params.rootReal,
              conflictingFiles: detCandidates,
            });
          }
        }
      }
      firstIteration = false;

      const liveUnmerged = await runGitExec(
        params.wtReal,
        ["diff", "--name-only", "--diff-filter=U"],
        { throwOnError: false },
      );
      const conflictList = liveUnmerged.stdout
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (conflictList.length > 0) {
        conflictingFiles = conflictList;
        this.updateQueueRow(params.ticketId, {
          conflictingFiles,
        });
      }
      const activeConflicts = conflictList.length > 0 ? conflictList : conflictingFiles;
      params.context.onMergeStageChange?.({
        stage: "integrating",
        tier: "L1",
        conflictingFiles: activeConflicts,
        attempt: attempts,
        escalated: isEscalatedRound,
        detail: isEscalatedRound
          ? activeConflicts.length > 0
            ? `上一轮未解决，已触发 L1 能力升档消解 ${activeConflicts.length} 个冲突文件（第 ${attempts} 轮）`
            : `已触发 L1 能力升档整合（第 ${attempts} 轮）`
          : activeConflicts.length > 0
            ? `发现 ${activeConflicts.length} 个冲突文件，已启动 L1 合并整合（第 ${attempts} 轮）`
            : `已启动 L1 合并整合（第 ${attempts} 轮）`,
      });

      const res = await this.invokeIntegratorSafe(
        params.ticketId,
        params.context,
        {
          ticket: this.engine.getTicket(params.ticketId)!,
          worktreePath: params.wtReal,
          targetBranch: params.mergeTarget,
          conflictingFiles: activeConflicts,
          conflictError: params.initialError,
          attempt: attempts,
          stage: "conflict",
          escalated: isEscalatedRound,
          previousAttemptSummary,
          previousAttemptModel,
          producerGuidance: params.context.producerGuidance ?? null,
        },
        params.wtReal,
        attempts - 1,
        true,
      );

      const modelLabel = this.formatModelLabel(res.modelInfo);
      const stageTag = isEscalatedRound ? "l1_escalated" : "l1_standard";

      // 判定 1：显式或语义判定为功能冲突 → 立即停止升档，直报制作人拍板！
      const isFunctionalConflict =
        res.conflictType === "functional_conflict" ||
        (!res.resolved &&
          !res.conflictType &&
          this.isImplicitFunctionalConflict(res.summary));

      if (isFunctionalConflict) {
        await runGitExec(params.wtReal, ["merge", "--abort"], { throwOnError: false });
        const summaryText =
          res.summary ||
          `检测到功能冲突，需制作人拍板取舍 (${activeConflicts.join(", ")})`;
        this.appendAuditRecord(params.ticketId, {
          attempt: attempts,
          stage: stageTag,
          escalated: isEscalatedRound,
          providerId: res.modelInfo?.providerId ?? null,
          modelId: res.modelInfo?.modelId ?? null,
          modelEffort: res.modelInfo?.modelEffort ?? null,
          modelTier: res.modelInfo?.modelTier ?? null,
          escalationBasis: res.modelInfo?.escalationBasis ?? null,
          classification: "functional_conflict",
          outcome: "functional_conflict",
          summary: summaryText,
          conflictingFiles: activeConflicts,
          attemptedSteps: res.attemptedSteps,
          recommendedAction: res.recommendedAction,
          functionalConflictPoints: res.functionalConflictPoints,
          createdAt: Date.now(),
        });
        escalationReason = "functional_conflict";
        failureSummary = summaryText;
        break;
      }

      const stillUnmerged = await runGitExec(
        params.wtReal,
        ["diff", "--name-only", "--diff-filter=U"],
        { throwOnError: false },
      );
      let remainingUnmergedFiles = stillUnmerged.stdout
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      const filesWithMarkers = findFilesWithConflictMarkers(
        params.wtReal,
        Array.from(new Set([...activeConflicts, ...remainingUnmergedFiles])),
      );

      // 安全收口：若 Integrator 已将冲突文件写干净且无冲突标记，只是忘了执行 git add，则自动补 stage 并复查 unmerged
      if (
        (res.resolved || res.exitedWithoutToolCall === true) &&
        filesWithMarkers.length === 0 &&
        remainingUnmergedFiles.length > 0
      ) {
        const allExistOnDisk = remainingUnmergedFiles.every((rel) => {
          const abs = path.resolve(params.wtReal, rel);
          return abs.startsWith(params.wtReal + path.sep) && fs.existsSync(abs);
        });
        if (allExistOnDisk) {
          await runGitExec(params.wtReal, ["add", "--", ...remainingUnmergedFiles], {
            throwOnError: false,
          });
          const refreshedUnmerged = await runGitExec(
            params.wtReal,
            ["diff", "--name-only", "--diff-filter=U"],
            { throwOnError: false },
          );
          remainingUnmergedFiles = refreshedUnmerged.stdout
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean);
        }
      }

      const gitDirRaw = (
        await runGitExec(params.wtReal, ["rev-parse", "--git-dir"])
      ).stdout.trim();
      const absGitDir = path.isAbsolute(gitDirRaw)
        ? gitDirRaw
        : path.resolve(params.wtReal, gitDirRaw);
      const mergeHeadExists = fs.existsSync(path.join(absGitDir, "MERGE_HEAD"));

      const wtDirtyCheck = await runGitExec(params.wtReal, ["status", "--porcelain"], {
        throwOnError: false,
      });
      let targetMergedIntoHead = false;
      if (!mergeHeadExists) {
        const ancestorCheck = await runGitExec(
          params.wtReal,
          ["merge-base", "--is-ancestor", params.mergeTarget, "HEAD"],
          { throwOnError: false },
        );
        targetMergedIntoHead = ancestorCheck.exitCode === 0;
      }

      const resolvedSilently =
        !res.resolved &&
        res.exitedWithoutToolCall === true &&
        remainingUnmergedFiles.length === 0 &&
        filesWithMarkers.length === 0 &&
        (mergeHeadExists || targetMergedIntoHead);

      if (
        (res.resolved || resolvedSilently) &&
        remainingUnmergedFiles.length === 0 &&
        filesWithMarkers.length === 0 &&
        (mergeHeadExists || targetMergedIntoHead)
      ) {
        if (mergeHeadExists) {
          if (wtDirtyCheck.stdout.trim().length > 0) {
            await runGitExec(params.wtReal, ["add", "-A"], { throwOnError: false });
          }
          const commitRes = await this.commitWorktreeWithFallback(params.wtReal, [
            "commit",
            "--no-edit",
            "-m",
            `Merge ${params.mergeTarget} for ${params.ticketId}`,
          ]);
          if (!commitRes.ok) {
            failureSummary = `L1 提交合并结果失败: ${commitRes.stderr || "git commit failed"}`;
            continue;
          }
        }
        this.appendAuditRecord(params.ticketId, {
          attempt: attempts,
          stage: stageTag,
          escalated: isEscalatedRound,
          providerId: res.modelInfo?.providerId ?? null,
          modelId: res.modelInfo?.modelId ?? null,
          modelEffort: res.modelInfo?.modelEffort ?? null,
          modelTier: res.modelInfo?.modelTier ?? null,
          escalationBasis: res.modelInfo?.escalationBasis ?? null,
          classification: "non_functional",
          outcome: "resolved",
          summary:
            res.summary ||
            (isEscalatedRound
              ? "L1 升档已自动解决非功能冲突"
              : "L1 标准档已自动解决非功能冲突"),
          conflictingFiles: activeConflicts,
          createdAt: Date.now(),
        });
        this.updateQueueRow(params.ticketId, {
          conflictClassification: "non_functional",
          escalationReason: null,
          conflictingFiles: [],
        });
        resolved = true;
      } else {
        const nextRemaining = Array.from(
          new Set([...remainingUnmergedFiles, ...filesWithMarkers]),
        );
        if (nextRemaining.length > 0) {
          conflictingFiles = nextRemaining;
        }
        const summaryText =
          res.summary ||
          (filesWithMarkers.length > 0
            ? `仍残留冲突标记：${filesWithMarkers.join(", ")}`
            : "未能完成非功能冲突自动整合");
        this.appendAuditRecord(params.ticketId, {
          attempt: attempts,
          stage: stageTag,
          escalated: isEscalatedRound,
          providerId: res.modelInfo?.providerId ?? null,
          modelId: res.modelInfo?.modelId ?? null,
          modelEffort: res.modelInfo?.modelEffort ?? null,
          modelTier: res.modelInfo?.modelTier ?? null,
          escalationBasis: res.modelInfo?.escalationBasis ?? null,
          classification: "non_functional",
          outcome:
            attempts < params.maxAttempts ? "needs_escalation" : "unresolved",
          summary: summaryText,
          conflictingFiles,
          attemptedSteps: res.attemptedSteps,
          recommendedAction: res.recommendedAction,
          createdAt: Date.now(),
        });
        previousAttemptSummary = summaryText;
        previousAttemptModel = modelLabel;
        failureSummary = isEscalatedRound
          ? `L1 升档后仍未能解决冲突 (${conflictingFiles.join(", ")})：${summaryText}`
          : `L1 Integrator 在 ${attempts} 轮内未能解决冲突 (${conflictingFiles.join(", ")})`;
        escalationReason = "unresolved_after_escalation";
        await runGitExec(params.wtReal, ["merge", "--abort"], { throwOnError: false });
      }
    }

    return {
      resolved,
      attempts,
      conflictingFiles,
      escalationReason,
      failureSummary,
      didEscalate,
    };
  }

  private async runGateWithIntegratorLoop(
    ticketId: string,
    wtReal: string,
    ticket: SchedulingTicket,
    context: MergeProcessContext,
    priorAttempts: number,
    maxAttempts: number,
    startEscalated = false,
    mergeBaseSha = "",
  ): Promise<{
    gateReport: GateReport;
    attempts: number;
    escalationReason?: MergeEscalationDecision;
    failureSummary?: string;
  }> {
    const rootReal = fs.realpathSync(context.projectRoot);
    this.updateQueueRow(ticketId, { status: "gate_checking" });
    let attempts = priorAttempts;
    context.onMergeStageChange?.({
      stage: "gate_checking",
      tier: priorAttempts > 0 ? "L1" : "L0",
      conflictingFiles: [],
      escalated: startEscalated,
      detail: "正在执行项目确定性门禁校验（构建 / 类型检查）",
    });
    let gateReport = await this.runWorktreeGate(
      wtReal,
      rootReal,
      ticket,
      context.engineType ?? "web",
    );

    if (gateReport.status === "failed") {
      // L0 迁移号前缀撞车自动修复检查（0 Token 秒过）
      const migCheck = await detectAndResolveMigrationPrefixCollision({
        wtReal,
        mergeBase: mergeBaseSha || ticket.baseGitRef || ticket.targetBranch || "main",
        targetBranch: ticket.targetBranch || "main",
      });
      if (migCheck.detected && migCheck.resolved) {
        this.appendAuditRecord(ticketId, {
          attempt: 0,
          stage: "l0_deterministic",
          escalated: false,
          classification: "gate_failure",
          outcome: "resolved",
          summary: migCheck.summary,
          createdAt: Date.now(),
        });
        gateReport = await this.runWorktreeGate(
          wtReal,
          rootReal,
          ticket,
          context.engineType ?? "web",
        );
      }

      if (gateReport.status === "failed" && context.runIntegrator) {
        // 门禁修复享有独立于文本冲突的 2 阶预算（标准档 1 轮 + 升档 1 轮）
        const gateBudget = Math.min(2, Math.max(1, maxAttempts));
        let gateRound = 0;
        let previousAttemptSummary: string | null = null;
        let previousAttemptModel: string | null = null;
        let migrationRenameHints: MigrationRenameHint[] =
          migCheck.blockedByReferences;

        while (gateReport.status === "failed" && gateRound < gateBudget) {
          gateRound += 1;
          attempts += 1;
          const isEscalatedRound = Boolean(startEscalated || gateRound >= 2);
          this.updateQueueRow(ticketId, {
            status: "integrating",
            tier: "L1",
            gateReport,
            integratorAttempts: attempts,
          });
          const failDetails = gateReport.checks
            .filter((c) => !c.ok)
            .map((c) => `${c.name}: ${c.detail}`)
            .join("; ");
          context.onMergeStageChange?.({
            stage: "integrating",
            tier: "L1",
            conflictingFiles: [],
            attempt: attempts,
            escalated: isEscalatedRound,
            detail: isEscalatedRound
              ? `门禁仍未通过，已触发 L1 能力升档修复（第 ${attempts} 轮）：${failDetails.slice(0, 160)}`
              : `门禁未通过，正在由 L1 整合修复（第 ${attempts} 轮）：${failDetails.slice(0, 180)}`,
          });
          const res = await this.invokeIntegratorSafe(
            ticketId,
            context,
            {
              ticket: this.engine.getTicket(ticketId)!,
              worktreePath: wtReal,
              targetBranch: ticket.targetBranch || "main",
              conflictingFiles: [],
              conflictError: `Gate failed: ${failDetails}`,
              attempt: attempts,
              stage: "gate_fix",
              escalated: isEscalatedRound,
              previousAttemptSummary,
              previousAttemptModel,
              producerGuidance: context.producerGuidance ?? null,
              migrationRenameHints,
            },
            wtReal,
            attempts - 1,
            false,
          );
          const stageTag = isEscalatedRound
            ? "gate_fix_escalated"
            : "gate_fix_standard";

          if (res.conflictType === "functional_conflict") {
            this.appendAuditRecord(ticketId, {
              attempt: attempts,
              stage: stageTag,
              escalated: isEscalatedRound,
              providerId: res.modelInfo?.providerId ?? null,
              modelId: res.modelInfo?.modelId ?? null,
              modelEffort: res.modelInfo?.modelEffort ?? null,
              modelTier: res.modelInfo?.modelTier ?? null,
              escalationBasis: res.modelInfo?.escalationBasis ?? null,
              classification: "functional_conflict",
              outcome: "functional_conflict",
              summary: res.summary || failDetails,
              functionalConflictPoints: res.functionalConflictPoints,
              attemptedSteps: res.attemptedSteps,
              recommendedAction: res.recommendedAction,
              createdAt: Date.now(),
            });
            return {
              gateReport,
              attempts,
              escalationReason: "functional_conflict",
              failureSummary: res.summary || failDetails,
            };
          }

          if (res.resolved) {
            const gateConflictCheck = await this.inspectWorktreeConflictState(wtReal);
            if (
              gateConflictCheck.hasInProgressOp ||
              gateConflictCheck.unmergedFiles.length > 0 ||
              gateConflictCheck.filesWithMarkers.length > 0
            ) {
              return {
                gateReport,
                attempts,
                escalationReason: "functional_conflict",
                failureSummary: "L1 门禁修复后工作区仍残留未解决冲突标记",
              };
            } else {
              const st = await runGitExec(wtReal, ["status", "--porcelain"], {
                throwOnError: false,
              });
              if (st.stdout.trim().length > 0) {
                await runGitExec(wtReal, ["add", "-A"], { throwOnError: false });
                if (this.isHydratedNodeModulesSymlink(rootReal, wtReal, "node_modules")) {
                  const inHead = await runGitExec(wtReal, ["ls-tree", "HEAD", "--", "node_modules"], {
                    throwOnError: false,
                  });
                  if (!inHead.stdout.trim()) {
                    await runGitExec(wtReal, ["reset", "-q", "HEAD", "--", "node_modules"], {
                      throwOnError: false,
                    });
                  }
                }
                await this.commitWorktreeWithFallback(wtReal, [
                  "commit",
                  "-m",
                  `chore(${ticketId}): apply L1 gate fix`,
                ]);
              }
            }
            gateReport = await this.runWorktreeGate(
              wtReal,
              rootReal,
              ticket,
              context.engineType ?? "web",
            );
            this.appendAuditRecord(ticketId, {
              attempt: attempts,
              stage: stageTag,
              escalated: isEscalatedRound,
              providerId: res.modelInfo?.providerId ?? null,
              modelId: res.modelInfo?.modelId ?? null,
              modelEffort: res.modelInfo?.modelEffort ?? null,
              modelTier: res.modelInfo?.modelTier ?? null,
              escalationBasis: res.modelInfo?.escalationBasis ?? null,
              classification: "gate_failure",
              outcome:
                gateReport.status === "failed"
                  ? gateRound < gateBudget
                    ? "needs_escalation"
                    : "gate_failed"
                  : "resolved",
              summary:
                res.summary ||
                (gateReport.status === "failed"
                  ? "修复后重跑门禁仍未通过"
                  : "已修复并通过门禁校验"),
              createdAt: Date.now(),
            });
          } else {
            this.appendAuditRecord(ticketId, {
              attempt: attempts,
              stage: stageTag,
              escalated: isEscalatedRound,
              providerId: res.modelInfo?.providerId ?? null,
              modelId: res.modelInfo?.modelId ?? null,
              modelEffort: res.modelInfo?.modelEffort ?? null,
              modelTier: res.modelInfo?.modelTier ?? null,
              escalationBasis: res.modelInfo?.escalationBasis ?? null,
              classification: "gate_failure",
              outcome: gateRound < gateBudget ? "needs_escalation" : "gate_failed",
              summary: res.summary || failDetails,
              attemptedSteps: res.attemptedSteps,
              recommendedAction: res.recommendedAction,
              createdAt: Date.now(),
            });
          }

          previousAttemptSummary = res.summary || failDetails;
          previousAttemptModel = this.formatModelLabel(res.modelInfo);
          migrationRenameHints = [];
        }
      }
    }

    return {
      gateReport,
      attempts,
      ...(gateReport.status === "failed"
        ? {
            escalationReason: "unresolved_after_escalation" as const,
            failureSummary: "合入门禁在自动修复与升档后仍未通过，需人工检查",
          }
        : {}),
    };
  }

  private async computeTreeDeltaEntries(
    wtReal: string,
    baseCommit: string,
    targetCommit: string,
  ): Promise<Array<{ oldMode: string; newMode: string; oldSha: string; newSha: string; status: string; relPath: string }>> {
    const diffBuf = await execGitBuffer(
      wtReal,
      ["diff", "--raw", "--no-abbrev", "-z", "--no-renames", baseCommit, targetCommit],
      { maxBuffer: 64 * 1024 * 1024 },
    );
    const tokens = diffBuf.toString("utf8").split("\0");
    const entries: Array<{
      oldMode: string;
      newMode: string;
      oldSha: string;
      newSha: string;
      status: string;
      relPath: string;
    }> = [];

    for (let i = 0; i + 1 < tokens.length; i += 2) {
      const meta = tokens[i];
      const relPath = tokens[i + 1];
      if (!meta || !meta.startsWith(":") || !relPath) continue;
      const parts = meta.slice(1).trim().split(/\s+/);
      if (parts.length < 5) continue;
      entries.push({
        oldMode: parts[0]!,
        newMode: parts[1]!,
        oldSha: parts[2]!,
        newSha: parts[3]!,
        status: parts[4]!.slice(0, 1),
        relPath,
      });
    }
    return entries;
  }

  private async getWorkingTreeObjectHash(
    rootReal: string,
    absPath: string,
  ): Promise<{ exists: boolean; isSymlink: boolean; hash: string | null }> {
    let stat: fs.Stats;
    try {
      stat = await fs.promises.lstat(absPath);
    } catch {
      return { exists: false, isSymlink: false, hash: null };
    }
    if (stat.isSymbolicLink()) {
      const linkTarget = await fs.promises.readlink(absPath);
      const hash = (
        await execGitText(rootReal, ["hash-object", "--stdin"], {
          input: linkTarget,
        })
      ).trim();
      return { exists: true, isSymlink: true, hash };
    }
    if (stat.isFile()) {
      const hash = (
        await execGitText(rootReal, ["hash-object", "--", absPath])
      ).trim();
      return { exists: true, isSymlink: false, hash };
    }
    return { exists: true, isSymlink: false, hash: null };
  }

  private async materializeTreeDelta(
    rootReal: string,
    wtReal: string,
    entries: Array<{ oldMode: string; newMode: string; oldSha: string; newSha: string; status: string; relPath: string }>,
  ): Promise<{ applied: boolean; driftMessage?: string }> {
    const resolvedOps: Array<{
      dstPath: string;
      status: string;
      newMode: string;
      blobBuf?: Buffer;
    }> = [];

    for (const entry of entries) {
      const cleanRel = entry.relPath.replace(/\\/g, "/");
      if (
        !cleanRel ||
        path.isAbsolute(cleanRel) ||
        cleanRel === ".git" ||
        cleanRel.startsWith(".git/") ||
        isGamestudioRuntimeRelPath(cleanRel)
      ) {
        return { applied: false, driftMessage: `Unsafe path in merge delta: ${cleanRel}` };
      }
      const dstPath = path.resolve(rootReal, cleanRel);
      if (!dstPath.startsWith(rootReal + path.sep)) {
        return { applied: false, driftMessage: `Path escapes repository root: ${cleanRel}` };
      }

      const cur = await this.getWorkingTreeObjectHash(rootReal, dstPath);
      if (entry.status === "A") {
        if (cur.exists) {
          if (cur.hash === entry.newSha) {
            continue;
          }
          return {
            applied: false,
            driftMessage: `Main workspace created ${cleanRel} concurrently during merge`,
          };
        }
      } else {
        if (!cur.exists || cur.hash !== entry.oldSha) {
          return {
            applied: false,
            driftMessage: `Main workspace modified ${cleanRel} concurrently during merge`,
          };
        }
      }

      if (entry.status === "D") {
        resolvedOps.push({ dstPath, status: "D", newMode: entry.newMode });
      } else {
        const blobBuf = await execGitBuffer(wtReal, ["cat-file", "blob", entry.newSha], {
          maxBuffer: 64 * 1024 * 1024,
        });
        resolvedOps.push({ dstPath, status: entry.status, newMode: entry.newMode, blobBuf });
      }
    }

    const backups: Array<{
      dstPath: string;
      existed: boolean;
      isSymlink: boolean;
      content?: Buffer;
      linkTarget?: string;
      mode?: number;
    }> = [];

    try {
      for (const op of resolvedOps) {
        let stat: fs.Stats | null = null;
        try {
          stat = fs.lstatSync(op.dstPath);
        } catch {
          stat = null;
        }
        if (stat?.isSymbolicLink()) {
          backups.push({
            dstPath: op.dstPath,
            existed: true,
            isSymlink: true,
            linkTarget: fs.readlinkSync(op.dstPath),
          });
        } else if (stat?.isFile()) {
          backups.push({
            dstPath: op.dstPath,
            existed: true,
            isSymlink: false,
            content: fs.readFileSync(op.dstPath),
            mode: stat.mode,
          });
        } else {
          backups.push({ dstPath: op.dstPath, existed: false, isSymlink: false });
        }

        if (op.status === "D") {
          fs.rmSync(op.dstPath, { force: true });
          continue;
        }

        const dir = path.dirname(op.dstPath);
        fs.mkdirSync(dir, { recursive: true });
        if (op.newMode === "120000") {
          fs.rmSync(op.dstPath, { force: true });
          fs.symlinkSync(op.blobBuf!.toString("utf8"), op.dstPath);
        } else {
          const tmpFile = path.join(
            dir,
            `.gs-merge-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          );
          fs.writeFileSync(tmpFile, op.blobBuf!);
          if (op.newMode === "100755") {
            fs.chmodSync(tmpFile, 0o755);
          } else {
            fs.chmodSync(tmpFile, 0o644);
          }
          fs.renameSync(tmpFile, op.dstPath);
        }
      }
      return { applied: true };
    } catch (err) {
      for (let i = backups.length - 1; i >= 0; i -= 1) {
        const b = backups[i]!;
        try {
          if (!b.existed) {
            fs.rmSync(b.dstPath, { force: true });
          } else if (b.isSymlink && b.linkTarget !== undefined) {
            fs.rmSync(b.dstPath, { force: true });
            fs.symlinkSync(b.linkTarget, b.dstPath);
          } else if (b.content) {
            fs.mkdirSync(path.dirname(b.dstPath), { recursive: true });
            fs.writeFileSync(b.dstPath, b.content);
            if (b.mode !== undefined) fs.chmodSync(b.dstPath, b.mode);
          }
        } catch {}
      }
      throw err;
    }
  }

  private async executeDirtyMainMerge(
    ticketId: string,
    ticket: SchedulingTicket,
    latestQueue: MergeQueueItem,
    context: MergeProcessContext,
    rootReal: string,
    wtReal: string,
    targetBranch: string,
    startingAttempts: number,
    maxAttempts: number,
  ): Promise<MergeQueueItem> {
    if (context.isMainWorkspaceBusy?.()) {
      const waitMsg = "Waiting for active serial_shared worker to finish before merging to main";
      this.updateQueueRow(ticketId, {
        status: "queued",
        lastError: waitMsg,
      });
      throw new EffectLaterError(500, waitMsg);
    }

    await runGitExec(wtReal, ["merge", "--abort"], { throwOnError: false });
    await runGitExec(wtReal, ["rebase", "--abort"], { throwOnError: false });
    const originalWtHead = (await runGitExec(wtReal, ["rev-parse", "HEAD"])).stdout.trim();

    const restoreWorktree = async () => {
      await runGitExec(wtReal, ["merge", "--abort"], { throwOnError: false });
      await runGitExec(wtReal, ["rebase", "--abort"], { throwOnError: false });
      await runGitExec(wtReal, ["reset", "--hard", originalWtHead], {
        throwOnError: false,
      });
    };

    try {
      let mergeBaseSha = "";
      if (ticket.baseGitRef?.trim()) {
        const anc = await runGitExec(
          wtReal,
          ["merge-base", "--is-ancestor", ticket.baseGitRef.trim(), "HEAD"],
          { throwOnError: false },
        );
        if (anc.exitCode === 0) {
          mergeBaseSha = ticket.baseGitRef.trim();
        }
      }
      if (!mergeBaseSha) {
        const mb = await runGitExec(
          wtReal,
          ["merge-base", "HEAD", targetBranch],
          { throwOnError: false },
        );
        mergeBaseSha =
          mb.exitCode === 0 && mb.stdout.trim() ? mb.stdout.trim() : originalWtHead;
      }

      const liveMainSnap = await this.worktrees.createWorkspaceSnapshotCommit(
        rootReal,
        { parentSha: mergeBaseSha },
      );

      let currentAttempts = startingAttempts;
      const mergeRes = await runGitExec(
        wtReal,
        ["merge", "--no-commit", "--no-ff", liveMainSnap.commitSha],
        { throwOnError: false },
      );

      if (mergeRes.exitCode === 0) {
        const gitDirRaw = (
          await runGitExec(wtReal, ["rev-parse", "--git-dir"])
        ).stdout.trim();
        const absGitDir = path.isAbsolute(gitDirRaw)
          ? gitDirRaw
          : path.resolve(wtReal, gitDirRaw);
        if (fs.existsSync(path.join(absGitDir, "MERGE_HEAD"))) {
          await this.commitWorktreeWithFallback(wtReal, [
            "commit",
            "--no-edit",
            "-m",
            `Merge live workspace snapshot into ${ticket.branchName}`,
          ]);
        }
      } else {
        const unmerged = await runGitExec(
          wtReal,
          ["diff", "--name-only", "--diff-filter=U"],
          { throwOnError: false },
        );
        const conflictingFiles = unmerged.stdout
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);

        if (isConstraintConflict(conflictingFiles)) {
          await restoreWorktree();
          return this.escalateToL2(
            ticketId,
            `冲突涉及锁定约束文件 (${conflictingFiles.join(", ")})，需制作人裁决`,
            conflictingFiles,
            undefined,
            {
              conflictClassification: "functional_conflict",
              escalationReason: "locked_constraint_conflict",
            },
          );
        }

        if (conflictingFiles.length === 0) {
          await restoreWorktree();
          return this.escalateToL2(
            ticketId,
            `自动三方合并冲突 (${mergeRes.stderr})`,
            conflictingFiles,
            undefined,
            {
              conflictClassification: "environment_or_policy",
              escalationReason: "environment_blocked",
            },
          );
        }

        const loopRes = await this.runConflictResolutionLoop({
          ticketId,
          rootReal,
          wtReal,
          context,
          mergeTarget: liveMainSnap.commitSha,
          alreadyInMergeConflict: true,
          initialConflictingFiles: conflictingFiles,
          initialError: mergeRes.stderr || "Git 3-way merge conflict with dirty main",
          priorAttempts: currentAttempts,
          maxAttempts,
        });
        currentAttempts = loopRes.attempts;

        if (!loopRes.resolved) {
          await restoreWorktree();
          if (loopRes.escalationReason === "functional_conflict") {
            return this.escalateToL2(
              ticketId,
              loopRes.failureSummary ||
                `检测到功能冲突，需制作人拍板取舍 (${loopRes.conflictingFiles.join(", ")})`,
              loopRes.conflictingFiles,
              undefined,
              {
                conflictClassification: "functional_conflict",
                escalationReason: "functional_conflict",
              },
            );
          }
          return this.escalateToL2(
            ticketId,
            loopRes.failureSummary ||
              `L1 升档后仍未能解决冲突 (${loopRes.conflictingFiles.join(", ")})`,
            loopRes.conflictingFiles,
            undefined,
            {
              conflictClassification: "non_functional",
              escalationReason: "unresolved_after_escalation",
            },
          );
        }
      }

      // Run deterministic gate ON THE COMBINED TREE inside worktree before touching main!
      const gateRes = await this.runGateWithIntegratorLoop(
        ticketId,
        wtReal,
        ticket,
        context,
        currentAttempts,
        maxAttempts,
        Boolean(context.forceEscalated || currentAttempts >= 2),
        mergeBaseSha,
      );
      const gateReport = gateRes.gateReport;
      currentAttempts = gateRes.attempts;
      this.updateQueueRow(ticketId, { gateReport });

      if (gateReport.status === "failed") {
        await restoreWorktree();
        return this.escalateToL2(
          ticketId,
          gateRes.failureSummary ||
            "合入自动化门禁校验未通过，需人工检查",
          [],
          gateReport,
          {
            conflictClassification:
              gateRes.escalationReason === "functional_conflict"
                ? "functional_conflict"
                : "gate_failure",
            escalationReason:
              gateRes.escalationReason ?? "unresolved_after_escalation",
          },
        );
      }

      const freshQueue = this.getItem(ticketId) ?? latestQueue;
      if (freshQueue.requireApproval) {
        await restoreWorktree();
        this.db.transaction(() => {
          this.updateQueueRow(ticketId, {
            status: "needs_human",
            tier: currentAttempts > 0 ? "L1" : "L0",
            gateReport,
            conflictClassification: "environment_or_policy",
            escalationReason: "producer_approval_required",
          });
          this.engine.markTicketMergeBlocked(
            ticketId,
            "已通过门禁验证，等待制作人审批合入主干",
          );
        })();
        return this.getItem(ticketId)!;
      }

      if (context.isMainWorkspaceBusy?.()) {
        await restoreWorktree();
        const waitMsg = "Waiting for active serial_shared worker to finish before merging to main";
        this.updateQueueRow(ticketId, {
          status: "queued",
          gateReport,
          lastError: waitMsg,
        });
        throw new EffectLaterError(500, waitMsg);
      }

      const mergedWtHead = (await runGitExec(wtReal, ["rev-parse", "HEAD"])).stdout.trim();
      const rawDeltaEntries = await this.computeTreeDeltaEntries(
        wtReal,
        liveMainSnap.commitSha,
        mergedWtHead,
      );
      const deltaEntries: typeof rawDeltaEntries = [];
      for (const e of rawDeltaEntries) {
        if (!(await this.isHydratedNodeModulesBlobEntry(rootReal, wtReal, e))) {
          deltaEntries.push(e);
        }
      }
      const materialized = await this.materializeTreeDelta(rootReal, wtReal, deltaEntries);
      if (!materialized.applied) {
        await restoreWorktree();
        const msg = materialized.driftMessage || "Main workspace modified during merge";
        this.updateQueueRow(ticketId, {
          status: "queued",
          gateReport,
          lastError: msg,
        });
        throw new EffectLaterError(300, msg);
      }

      const usedTier: MergeTier = currentAttempts > 0 ? "L1" : "L0";
      this.db.transaction(() => {
        this.updateQueueRow(ticketId, {
          status: "merged",
          tier: usedTier,
          mergedCommitSha: mergedWtHead,
          mergedAt: Date.now(),
          lastError: null,
        });
        this.engine.markTicketMerged(ticketId, mergedWtHead);
      })();

      this.persistMediaBeforeWorktreeRemoval(
        ticket.projectId,
        ticketId,
        wtReal,
        rootReal,
      );
      await this.worktrees.removeWorktree({
        projectRoot: rootReal,
        worktreePath: wtReal,
        branchName: ticket.branchName,
        forceDeleteBranch: true,
        forceUserDiscard: true,
      });
      this.engine.markWorktreeCleaned(ticketId);
      const dirtyMergedItem = this.getItem(ticketId)!;
      return {
        ...dirtyMergedItem,
        branchCommitSha: mergedWtHead,
      };
    } catch (err) {
      if (err instanceof EffectLaterError) {
        throw err;
      }
      await restoreWorktree();
      throw err;
    }
  }
}
