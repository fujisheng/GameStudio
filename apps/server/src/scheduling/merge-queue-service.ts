import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import type { ProjectEngineType } from "@gamestudio/protocol";
import { isGamestudioRuntimeRelPath } from "../services/gamestudio-paths.js";
import { runDeterministicPostGateAsync, type GateReport } from "../services/durable-execution-service.js";
import {
  isParallelResearchTicket,
  isSafeResearchDocPath,
  isStrictReadOnlyResearchTicket,
} from "./concurrency-policy.js";
import { EffectLaterError } from "./effects-queue.js";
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
  created_at: number;
  updated_at: number;
  merged_at: number | null;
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
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    mergedAt: row.merged_at,
  };
}

export interface IntegratorContext {
  ticket: SchedulingTicket;
  worktreePath: string;
  targetBranch: string;
  conflictingFiles: string[];
  conflictError: string;
  attempt: number;
}

export interface IntegratorResult {
  resolved: boolean;
  summary?: string;
}

export type IntegratorCallback = (
  ctx: IntegratorContext,
) => Promise<IntegratorResult>;

export interface MergeStageProgressEvent {
  stage: "rebasing" | "gate_checking" | "integrating";
  tier: MergeTier;
  conflictingFiles: string[];
  attempt?: number;
  detail: string;
}

export interface MergeProcessContext {
  projectRoot: string;
  engineType?: ProjectEngineType;
  runIntegrator?: IntegratorCallback;
  maxIntegratorAttempts?: number;
  isMainWorkspaceBusy?: () => boolean;
  producerApproved?: boolean;
  onMergeStageChange?: (event: MergeStageProgressEvent) => void;
}

/**
 * Serial per-project 3-tier merge funnel:
 *   L0: Zero-token deterministic rebase + gate check + --no-ff (or squash) merge + auto-cleanup
 *   L1: Dedicated Integrator Worker spawned only on git conflicts or gate failure
 *   L2: Producer decision card fallback preserving the unmerged worktree
 */
export class MergeQueueService {
  private readonly projectChains = new Map<string, Promise<unknown>>();

  constructor(
    private readonly db: Database.Database,
    private readonly engine: SchedulingEngine,
    private readonly worktrees: WorktreeManager,
  ) {}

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
           last_error = NULL,
           updated_at = excluded.updated_at`,
      )
      .run(id, ticket.projectId, ticket.id, strategy, requireApproval, now, now);

    return this.getItem(ticketId)!;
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
         SET require_approval = 0, status = 'queued', updated_at = ?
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
      this.db
        .prepare(
          `UPDATE scheduling_merge_queue
           SET status = 'discarded', updated_at = ?
           WHERE ticket_id = ?`,
        )
        .run(now, ticketId);

      await this.worktrees.removeWorktree({
        projectRoot: context.projectRoot,
        worktreePath: ticket.worktreePath,
        branchName: ticket.branchName,
        forceDeleteBranch: true,
      });
      this.engine.stopTicket(ticketId, "discarded_by_user");
      this.engine.markWorktreeCleaned(ticketId);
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

    sets.push("updated_at = ?");
    params.push(Date.now());
    params.push(ticketId);

    this.db
      .prepare(`UPDATE scheduling_merge_queue SET ${sets.join(", ")} WHERE ticket_id = ?`)
      .run(...params);
  }

  private escalateToL2(
    ticketId: string,
    reason: string,
    conflictingFiles: string[] = [],
    gateReport?: GateReport | null,
  ): MergeQueueItem {
    this.updateQueueRow(ticketId, {
      status: "needs_human",
      tier: "L2",
      conflictingFiles,
      ...(gateReport !== undefined ? { gateReport } : {}),
      lastError: reason,
    });
    this.engine.markTicketMergeBlocked(ticketId, reason);
    return this.getItem(ticketId)!;
  }

  private async invokeIntegratorSafe(
    ticketId: string,
    context: MergeProcessContext,
    params: {
      ticket: SchedulingTicket;
      worktreePath: string;
      targetBranch: string;
      conflictingFiles: string[];
      conflictError: string;
      attempt: number;
    },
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
      return { resolved: false };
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

    if (!ticket.worktreePath || !ticket.branchName || !fs.existsSync(ticket.worktreePath)) {
      return this.escalateToL2(
        ticketId,
        "Worktree 目录或分支缺失，需要人工检视确认",
      );
    }

    const rootReal = fs.realpathSync(context.projectRoot);
    const wtReal = fs.realpathSync(ticket.worktreePath);
    const targetBranch = ticket.targetBranch || "main";
    const maxAttempts = context.maxIntegratorAttempts ?? 2;

    await this.worktrees.ensureGitExclude(rootReal);

    this.engine.markTicketMerging(ticketId);
    this.updateQueueRow(ticketId, {
      status: "rebasing",
      tier: "L0",
      lastError: null,
    });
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
      this.updateQueueRow(ticketId, {
        status: "merged",
        mergedCommitSha: targetHead,
        mergedAt: Date.now(),
        lastError: null,
      });
      this.engine.markTicketMerged(ticketId, targetHead);
      await this.worktrees.removeWorktree({
        projectRoot: rootReal,
        worktreePath: wtReal,
        branchName: ticket.branchName,
        forceDeleteBranch: true,
      });
      this.engine.markWorktreeCleaned(ticketId);
      return this.getItem(ticketId)!;
    }

    const preMainStatus = await runGitExec(rootReal, ["status", "--porcelain"], {
      throwOnError: false,
    });
    const mainInitiallyDirty = preMainStatus.stdout.length > 0;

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
        this.updateQueueRow(ticketId, {
          status: "merged",
          mergedCommitSha: newDocDelivery.commitSha,
          mergedAt: Date.now(),
          lastError: null,
        });
        this.engine.markTicketMerged(ticketId, newDocDelivery.commitSha);
        await this.worktrees.removeWorktree({
          projectRoot: rootReal,
          worktreePath: wtReal,
          branchName: ticket.branchName,
          forceDeleteBranch: true,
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

    // Commit any remaining uncommitted changes in the worktree (excluding hydrated node_modules symlink)
    // before entering dirty-main 3-way merge or clean-main rebase.
    if (wtHasUncommitted) {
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
        await this.commitWorktreeWithFallback(wtReal, [
          "commit",
          "-m",
          `chore(${ticket.id}): commit pending worktree changes before merge`,
        ]);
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
    // For dirty-snapshot branches (now merging onto clean/checkpointed main), replay ONLY baseGitRef..HEAD.
    const rebaseArgs =
      isSnapshotBase && ticket.baseGitRef
        ? ["rebase", "--onto", targetBranch, ticket.baseGitRef]
        : ["rebase", targetBranch];
    const rebaseRes = await runGitExec(wtReal, rebaseArgs, {
      throwOnError: false,
    });

    let currentIntegratorAttempts = queueItem.integratorAttempts;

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
        );
      }

      if (!context.runIntegrator || currentIntegratorAttempts >= maxAttempts) {
        return this.escalateToL2(
          ticketId,
          `自动变基冲突 (${conflictingFiles.join(", ") || rebaseRes.stderr})`,
          conflictingFiles,
        );
      }

      const loopRes = await this.runConflictResolutionLoop({
        ticketId,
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
        return this.escalateToL2(
          ticketId,
          `L1 Integrator 在 ${currentIntegratorAttempts} 轮内未能解决冲突 (${loopRes.conflictingFiles.join(", ")})`,
          loopRes.conflictingFiles,
        );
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
    );
    const gateReport = gateRes.gateReport;
    currentIntegratorAttempts = gateRes.attempts;

    if (gateReport.status === "failed") {
      return this.escalateToL2(
        ticketId,
        "合入门禁（gate.json / 校验）未通过，需人工检查",
        [],
        gateReport,
      );
    }

    // Step 3: Optional producer approval toggle before pushing to main
    const latestQueue = this.getItem(ticketId)!;
    if (latestQueue.requireApproval) {
      this.updateQueueRow(ticketId, {
        status: "needs_human",
        tier: "L0",
        gateReport,
      });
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
    if (mainStatus.stdout.length > 0) {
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

    const currentMainBranch = (
      await runGitExec(rootReal, ["rev-parse", "--abbrev-ref", "HEAD"])
    ).stdout;
    if (currentMainBranch !== targetBranch) {
      await runGitExec(rootReal, ["checkout", targetBranch]);
    }

    // Step 5: Merge into target branch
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

    const mergedCommitSha = (
      await runGitExec(rootReal, ["rev-parse", "HEAD"])
    ).stdout;

    this.updateQueueRow(ticketId, {
      status: "merged",
      mergedCommitSha,
      mergedAt: Date.now(),
      lastError: null,
    });
    this.engine.markTicketMerged(ticketId, mergedCommitSha);

    // Step 6: Automatic safe cleanup only AFTER verified merge commit
    await this.worktrees.removeWorktree({
      projectRoot: rootReal,
      worktreePath: wtReal,
      branchName: ticket.branchName,
      forceDeleteBranch: latestQueue.mergeStrategy === "squash",
    });
    this.engine.markWorktreeCleaned(ticketId);

    return this.getItem(ticketId)!;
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

  private isHydratedNodeModulesBlobEntry(
    rootReal: string,
    wtReal: string,
    entry: { status: string; newMode: string; newSha: string; relPath: string },
  ): boolean {
    const norm = entry.relPath.replace(/\\/g, "/").replace(/\/+$/, "");
    if (norm !== "node_modules" || entry.newMode !== "120000" || entry.status !== "A") {
      return false;
    }
    try {
      const targetRaw = execFileSync("git", ["cat-file", "blob", entry.newSha], {
        cwd: wtReal,
        encoding: "utf8",
        windowsHide: true,
      }).trim();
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

  private async commitWorktreeWithFallback(
    wtReal: string,
    args: string[],
  ): Promise<void> {
    const res = await runGitExec(wtReal, args, { throwOnError: false });
    if (res.exitCode === 0) return;
    await runGitExec(
      wtReal,
      ["-c", "user.name=GameStudio Merge", "-c", "user.email=merge@gamestudio.local", ...args],
      { throwOnError: false },
    );
  }

  private async runConflictResolutionLoop(params: {
    ticketId: string;
    wtReal: string;
    context: MergeProcessContext;
    mergeTarget: string;
    alreadyInMergeConflict: boolean;
    initialConflictingFiles: string[];
    initialError: string;
    priorAttempts: number;
    maxAttempts: number;
  }): Promise<{ resolved: boolean; attempts: number; conflictingFiles: string[] }> {
    let attempts = params.priorAttempts;
    let conflictingFiles = [...params.initialConflictingFiles];
    let resolved = false;
    let firstIteration = true;

    while (attempts < params.maxAttempts && !resolved) {
      attempts += 1;
      this.updateQueueRow(params.ticketId, {
        status: "integrating",
        tier: "L1",
        conflictingFiles,
        integratorAttempts: attempts,
      });

      if (!(firstIteration && params.alreadyInMergeConflict)) {
        await runGitExec(
          params.wtReal,
          ["merge", "--no-commit", "--no-ff", params.mergeTarget],
          { throwOnError: false },
        );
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
        detail:
          activeConflicts.length > 0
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
          conflictingFiles: conflictList.length > 0 ? conflictList : conflictingFiles,
          conflictError: params.initialError,
          attempt: attempts,
        },
        params.wtReal,
        attempts - 1,
        true,
      );

      const stillUnmerged = await runGitExec(
        params.wtReal,
        ["diff", "--name-only", "--diff-filter=U"],
        { throwOnError: false },
      );
      const isConflictRemaining = stillUnmerged.stdout.trim().length > 0;
      const gitDirRaw = (
        await runGitExec(params.wtReal, ["rev-parse", "--git-dir"])
      ).stdout.trim();
      const absGitDir = path.isAbsolute(gitDirRaw)
        ? gitDirRaw
        : path.resolve(params.wtReal, gitDirRaw);
      const mergeHeadExists = fs.existsSync(path.join(absGitDir, "MERGE_HEAD"));

      if (res.resolved && !isConflictRemaining) {
        if (mergeHeadExists) {
          await this.commitWorktreeWithFallback(params.wtReal, [
            "commit",
            "--no-edit",
            "-m",
            `Merge ${params.mergeTarget} for ${params.ticketId}`,
          ]);
        }
        resolved = true;
      } else {
        await runGitExec(params.wtReal, ["merge", "--abort"], { throwOnError: false });
      }
    }

    return { resolved, attempts, conflictingFiles };
  }

  private async runGateWithIntegratorLoop(
    ticketId: string,
    wtReal: string,
    ticket: SchedulingTicket,
    context: MergeProcessContext,
    priorAttempts: number,
    maxAttempts: number,
  ): Promise<{ gateReport: GateReport; attempts: number }> {
    const rootReal = fs.realpathSync(context.projectRoot);
    this.updateQueueRow(ticketId, { status: "gate_checking" });
    let attempts = priorAttempts;
    context.onMergeStageChange?.({
      stage: "gate_checking",
      tier: priorAttempts > 0 ? "L1" : "L0",
      conflictingFiles: [],
      detail: "正在执行项目确定性门禁校验（构建 / 类型检查）",
    });
    let gateReport = await this.runWorktreeGate(wtReal, rootReal, ticket, context.engineType ?? "web");

    while (
      gateReport.status === "failed" &&
      context.runIntegrator &&
      attempts < maxAttempts
    ) {
      attempts += 1;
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
        detail: `门禁未通过，正在由 L1 整合修复（第 ${attempts} 轮）：${failDetails.slice(0, 180)}`,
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
        },
        wtReal,
        attempts - 1,
        false,
      );
      if (!res.resolved) break;
      const st = await runGitExec(wtReal, ["status", "--porcelain"], {
        throwOnError: false,
      });
      if (st.stdout.trim().length > 0) {
        await runGitExec(wtReal, ["add", "-A"], { throwOnError: false });
        await this.commitWorktreeWithFallback(wtReal, [
          "commit",
          "-m",
          `chore(${ticketId}): apply L1 gate fix`,
        ]);
      }
      gateReport = await this.runWorktreeGate(wtReal, rootReal, ticket, context.engineType ?? "web");
    }

    return { gateReport, attempts };
  }

  private computeTreeDeltaEntries(
    wtReal: string,
    baseCommit: string,
    targetCommit: string,
  ): Array<{ oldMode: string; newMode: string; oldSha: string; newSha: string; status: string; relPath: string }> {
    const diffBuf = execFileSync(
      "git",
      ["diff", "--raw", "--no-abbrev", "-z", "--no-renames", baseCommit, targetCommit],
      { cwd: wtReal, maxBuffer: 64 * 1024 * 1024, windowsHide: true },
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

  private getWorkingTreeObjectHash(
    rootReal: string,
    absPath: string,
  ): { exists: boolean; isSymlink: boolean; hash: string | null } {
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(absPath);
    } catch {
      return { exists: false, isSymlink: false, hash: null };
    }
    if (stat.isSymbolicLink()) {
      const linkTarget = fs.readlinkSync(absPath);
      const hash = execFileSync("git", ["hash-object", "--stdin"], {
        cwd: rootReal,
        input: linkTarget,
        encoding: "utf8",
        windowsHide: true,
      }).trim();
      return { exists: true, isSymlink: true, hash };
    }
    if (stat.isFile()) {
      const hash = execFileSync("git", ["hash-object", "--", absPath], {
        cwd: rootReal,
        encoding: "utf8",
        windowsHide: true,
      }).trim();
      return { exists: true, isSymlink: false, hash };
    }
    return { exists: true, isSymlink: false, hash: null };
  }

  private materializeTreeDelta(
    rootReal: string,
    wtReal: string,
    entries: Array<{ oldMode: string; newMode: string; oldSha: string; newSha: string; status: string; relPath: string }>,
  ): { applied: boolean; driftMessage?: string } {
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

      const cur = this.getWorkingTreeObjectHash(rootReal, dstPath);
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
        const blobBuf = execFileSync("git", ["cat-file", "blob", entry.newSha], {
          cwd: wtReal,
          maxBuffer: 64 * 1024 * 1024,
          windowsHide: true,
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
          );
        }

        if (
          conflictingFiles.length === 0 ||
          !context.runIntegrator ||
          currentAttempts >= maxAttempts
        ) {
          await restoreWorktree();
          return this.escalateToL2(
            ticketId,
            `自动三方合并冲突 (${conflictingFiles.join(", ") || mergeRes.stderr})`,
            conflictingFiles,
          );
        }

        const loopRes = await this.runConflictResolutionLoop({
          ticketId,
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
          return this.escalateToL2(
            ticketId,
            `L1 Integrator 在 ${currentAttempts} 轮内未能解决冲突 (${loopRes.conflictingFiles.join(", ")})`,
            loopRes.conflictingFiles,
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
      );
      const gateReport = gateRes.gateReport;
      currentAttempts = gateRes.attempts;
      this.updateQueueRow(ticketId, { gateReport });

      if (gateReport.status === "failed") {
        await restoreWorktree();
        return this.escalateToL2(
          ticketId,
          "合入门禁（gate.json / 校验）未通过，需人工检查",
          [],
          gateReport,
        );
      }

      const freshQueue = this.getItem(ticketId) ?? latestQueue;
      if (freshQueue.requireApproval) {
        await restoreWorktree();
        this.updateQueueRow(ticketId, {
          status: "needs_human",
          tier: currentAttempts > 0 ? "L1" : "L0",
          gateReport,
        });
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
      const deltaEntries = this.computeTreeDeltaEntries(
        wtReal,
        liveMainSnap.commitSha,
        mergedWtHead,
      ).filter((e) => !this.isHydratedNodeModulesBlobEntry(rootReal, wtReal, e));
      const materialized = this.materializeTreeDelta(rootReal, wtReal, deltaEntries);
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
      this.updateQueueRow(ticketId, {
        status: "merged",
        tier: usedTier,
        mergedCommitSha: mergedWtHead,
        mergedAt: Date.now(),
        lastError: null,
      });
      this.engine.markTicketMerged(ticketId, mergedWtHead);

      await this.worktrees.removeWorktree({
        projectRoot: rootReal,
        worktreePath: wtReal,
        branchName: ticket.branchName,
        forceDeleteBranch: true,
      });
      this.engine.markWorktreeCleaned(ticketId);
      return this.getItem(ticketId)!;
    } catch (err) {
      if (err instanceof EffectLaterError) {
        throw err;
      }
      await restoreWorktree();
      throw err;
    }
  }
}
