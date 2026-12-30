import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import type { MergeConflictBrief } from "@gamestudio/protocol";
import type { SchedulingEngine } from "./scheduling-engine.js";
import type { SchedulingTicket, TicketRecoveryInfo, TicketStatus, WorkerLiveActivity } from "./types.js";
import type { WorkerActivityTracker } from "./worker-activity-tracker.js";
import type { RecoveryTracker } from "./failure-recovery.js";
import { countLogicalAssignmentAttempts } from "./worker-session-consolidation.js";
import { resolveLedgerFileCandidates } from "../services/gamestudio-paths.js";

function shortGlobalId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 10)}`;
}

function parseJsonObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function mapTicketStatusToJobStatus(
  status: TicketStatus,
): "queued" | "starting" | "running" | "needs_input" | "done" | "failed" | "stopped" {
  switch (status) {
    case "waiting_deps":
    case "queued":
      return "queued";
    case "running":
    case "ready_to_merge":
    case "merging":
      return "running";
    case "waiting_human":
    case "merge_blocked":
      return "needs_input";
    case "merged":
      return "done";
    case "blocked":
    case "failed":
      return "failed";
    case "stopped":
      return "stopped";
  }
}

export interface ProjectMentionCandidate {
  id: string;
  name: string;
  slug: string;
}

/**
 * Matches explicit `@` project IDs plus projects mentioned by name/slug in natural language
 * so global coordinator can pre-load read-only ledgers in a single LLM turn.
 */
export function matchMentionedProjectsInText<T extends ProjectMentionCandidate>(
  text: string,
  projects: readonly T[],
  explicitTargetIds: readonly string[] = [],
  maxInferredMatches = 2,
): {
  explicitProjects: T[];
  inferredProjects: T[];
} {
  const byId = new Map(projects.map((p) => [p.id, p]));
  const explicitSet = new Set<string>();
  const explicitProjects: T[] = [];
  for (const id of explicitTargetIds) {
    const proj = byId.get(id);
    if (proj && !explicitSet.has(id)) {
      explicitSet.add(id);
      explicitProjects.push(proj);
    }
  }

  const normalize = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, "");
  const normalizedText = normalize(text);
  if (!normalizedText || maxInferredMatches <= 0) {
    return { explicitProjects, inferredProjects: [] };
  }

  const scored: Array<{ proj: T; matchLen: number }> = [];
  for (const proj of projects) {
    if (explicitSet.has(proj.id)) continue;
    const normName = normalize(proj.name);
    const normSlug = normalize(proj.slug);
    let bestLen = 0;
    if (normName.length >= 3 && normalizedText.includes(normName)) {
      bestLen = Math.max(bestLen, normName.length);
    }
    if (normSlug.length >= 3 && normalizedText.includes(normSlug)) {
      bestLen = Math.max(bestLen, normSlug.length);
    }
    if (bestLen > 0) {
      scored.push({ proj, matchLen: bestLen });
    }
  }

  scored.sort((a, b) => b.matchLen - a.matchLen);
  return {
    explicitProjects,
    inferredProjects: scored.slice(0, maxInferredMatches).map((s) => s.proj),
  };
}

/** Pure read-only ledger excerpt for global coordinator (never reads source code). */
export function readLedgerExcerptReadOnly(
  projectRoot: string | null,
  fileName: "CONSTRAINTS.md" | "STATE_DIGEST.md",
  maxChars = 2400,
): string {
  if (!projectRoot || !fs.existsSync(projectRoot)) return "";
  const candidates = resolveLedgerFileCandidates(projectRoot, fileName);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      try {
        return fs.readFileSync(candidate, "utf8").slice(0, maxChars);
      } catch {
        return "";
      }
    }
  }
  return "";
}

export function ensureGlobalThreadRow(db: Database.Database): void {
  const existing = db
    .prepare("SELECT id FROM studio_dispatch_threads WHERE id = 'global'")
    .get();
  if (!existing) {
    const now = Date.now();
    db.prepare(
      `INSERT INTO studio_dispatch_threads (
         id, dispatcher_agent, dispatcher_model, status, active_goal, latest_digest, created_at, updated_at
       ) VALUES ('global', NULL, NULL, 'idle', '', '', ?, ?)`,
    ).run(now, now);
  }
}

export function insertGlobalDispatchMessage(
  db: Database.Database,
  msg: {
    role: "user" | "dispatcher" | "system";
    kind: "text" | "progress_capsule" | "decision_card" | "outcome_card" | "error";
    contentMd: string;
    status: "sent" | "pending_decision" | "resolved" | "superseded";
    payload: Record<string, unknown>;
    targetProjectIds?: string[];
    linkedProjectId?: string | null;
    linkedProjectMessageId?: string | null;
    authorUserId?: string | null;
  },
): string {
  ensureGlobalThreadRow(db);
  const id = shortGlobalId("gmsg");
  const now = Date.now();
  db.prepare(
    `INSERT INTO studio_dispatch_messages (
       id, role, kind, content_md, payload_json, target_project_ids_json,
       linked_project_id, linked_project_message_id, author_user_id, status, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    msg.role,
    msg.kind,
    msg.contentMd,
    JSON.stringify(msg.payload),
    JSON.stringify(msg.targetProjectIds ?? []),
    msg.linkedProjectId ?? null,
    msg.linkedProjectMessageId ?? null,
    msg.authorUserId ?? null,
    msg.status,
    now,
  );
  return id;
}

export function supersedePendingGlobalDecisionCards(
  db: Database.Database,
  opts: {
    reason: string;
    ticketId?: string;
    onlyStandaloneCoordinatorCards?: boolean;
    excludeMessageIds?: ReadonlySet<string>;
    now?: number;
  },
): number {
  const rows = db
    .prepare(
      `SELECT id, payload_json, linked_project_message_id
       FROM studio_dispatch_messages
       WHERE kind = 'decision_card' AND status = 'pending_decision'
       ORDER BY created_at ASC, rowid ASC`,
    )
    .all() as Array<{
      id: string;
      payload_json: string;
      linked_project_message_id: string | null;
    }>;
  if (rows.length === 0) return 0;

  const now = opts.now ?? Date.now();
  let updated = 0;
  const stmt = db.prepare(
    `UPDATE studio_dispatch_messages
     SET status = 'superseded',
         payload_json = ?,
         resolved_at = COALESCE(resolved_at, ?)
     WHERE id = ? AND status = 'pending_decision'`,
  );

  db.transaction(() => {
    for (const row of rows) {
      if (opts.excludeMessageIds?.has(row.id)) continue;
      const payload = parseJsonObject(row.payload_json);
      const cardTicketId =
        typeof payload.ticketId === "string" && payload.ticketId.trim()
          ? payload.ticketId.trim()
          : null;
      if (opts.ticketId) {
        if (cardTicketId !== opts.ticketId) continue;
      } else if (opts.onlyStandaloneCoordinatorCards) {
        if (row.linked_project_message_id || cardTicketId !== null) continue;
      }
      const nextPayload = {
        ...payload,
        supersededReason: opts.reason,
        supersededAt: now,
      };
      stmt.run(JSON.stringify(nextPayload), now, row.id);
      updated += 1;
    }
  })();

  return updated;
}

/** Synchronizes global decision cards linked to project decision cards or tickets. */
export function reconcileGlobalDecisionCards(db: Database.Database): number {
  const rows = db
    .prepare(
      `SELECT id, payload_json, linked_project_message_id
       FROM studio_dispatch_messages
       WHERE kind = 'decision_card' AND status = 'pending_decision'`,
    )
    .all() as Array<{
      id: string;
      payload_json: string;
      linked_project_message_id: string | null;
    }>;
  if (rows.length === 0) return 0;

  const getProjMsgStmt = db.prepare(
    `SELECT status, decision_choice, resolved_at, payload_json
     FROM dispatch_messages WHERE id = ? LIMIT 1`,
  );
  const getTicketStmt = db.prepare(
    `SELECT status, archived_at, dependency_blocked_json FROM scheduling_tickets WHERE id = ? LIMIT 1`,
  );
  const now = Date.now();
  let changed = 0;

  db.transaction(() => {
    for (const row of rows) {
      const payload = parseJsonObject(row.payload_json);
      if (row.linked_project_message_id) {
        const projMsg = getProjMsgStmt.get(row.linked_project_message_id) as
          | {
              status: string;
              decision_choice: string | null;
              resolved_at: number | null;
              payload_json: string;
            }
          | undefined;
        if (!projMsg) {
          db.prepare(
            `UPDATE studio_dispatch_messages
             SET status = 'superseded', resolved_at = COALESCE(resolved_at, ?)
             WHERE id = ?`,
          ).run(now, row.id);
          changed += 1;
          continue;
        }
        if (projMsg.status === "resolved" || projMsg.status === "superseded") {
          const projPayload = parseJsonObject(projMsg.payload_json);
          const mergedPayload = {
            ...payload,
            ...(projPayload.resolution ? { resolution: projPayload.resolution } : {}),
            ...(projPayload.supersededReason
              ? { supersededReason: projPayload.supersededReason }
              : {}),
          };
          db.prepare(
            `UPDATE studio_dispatch_messages
             SET status = ?, decision_choice = COALESCE(?, decision_choice),
                 payload_json = ?, resolved_at = COALESCE(?, ?)
             WHERE id = ?`,
          ).run(
            projMsg.status,
            projMsg.decision_choice,
            JSON.stringify(mergedPayload),
            projMsg.resolved_at,
            now,
            row.id,
          );
          changed += 1;
          continue;
        }
      }

      const ticketId =
        typeof payload.ticketId === "string" && payload.ticketId.trim()
          ? payload.ticketId.trim()
          : null;
      if (ticketId) {
        const ticket = getTicketStmt.get(ticketId) as
          | {
              status: string;
              archived_at: number | null;
              dependency_blocked_json: string | null;
            }
          | undefined;
        const isMerge = payload.mergeQueueDecision === true;
        const isDep = payload.dependencyDecision === true;
        const stillValid =
          ticket &&
          ticket.archived_at === null &&
          (isMerge
            ? ticket.status === "merge_blocked"
            : isDep
              ? ticket.status === "waiting_deps" && Boolean(ticket.dependency_blocked_json)
              : ticket.status === "waiting_human");
        if (!stillValid) {
          const nextPayload = {
            ...payload,
            supersededReason: "关联工单状态已推进或已归档",
            supersededAt: now,
          };
          db.prepare(
            `UPDATE studio_dispatch_messages
             SET status = 'superseded', payload_json = ?, resolved_at = COALESCE(resolved_at, ?)
             WHERE id = ?`,
          ).run(JSON.stringify(nextPayload), now, row.id);
          changed += 1;
        }
      }
    }
  })();

  return changed;
}

export function mirrorProjectDecisionCardToGlobal(
  db: Database.Database,
  opts: {
    projectId: string;
    projectName: string;
    projectMessageId: string;
    ticketId: string;
    title: string;
    question: string;
    options: Array<{ id: string; label: string; description?: string }>;
    isMergeDecision?: boolean;
    isDependencyDecision?: boolean;
    abnormalUpstreams?: Array<{
      ticketId: string;
      title: string;
      status: string;
      reason?: string;
    }>;
    conflictingFiles?: string[];
    worktreePath?: string | null;
    mergeConflictBrief?: MergeConflictBrief | null;
  },
): string {
  supersedePendingGlobalDecisionCards(db, {
    ticketId: opts.ticketId,
    reason: "已被更新的工单确认替代",
  });
  return insertGlobalDispatchMessage(db, {
    role: "dispatcher",
    kind: "decision_card",
    contentMd: opts.question,
    status: "pending_decision",
    linkedProjectId: opts.projectId,
    linkedProjectMessageId: opts.projectMessageId,
    targetProjectIds: [opts.projectId],
    payload: {
      decisionKind: opts.isMergeDecision
        ? "merge_decision"
        : opts.isDependencyDecision
          ? "dependency_decision"
          : "ticket_human_action",
      projectId: opts.projectId,
      projectName: opts.projectName,
      ticketId: opts.ticketId,
      workerJobId: opts.ticketId,
      mergeQueueDecision: opts.isMergeDecision === true,
      ...(opts.isDependencyDecision ? { dependencyDecision: true } : {}),
      ...(opts.abnormalUpstreams ? { abnormalUpstreams: opts.abnormalUpstreams } : {}),
      ...(opts.conflictingFiles ? { conflictingFiles: opts.conflictingFiles } : {}),
      ...(opts.worktreePath !== undefined ? { worktreePath: opts.worktreePath } : {}),
      ...(opts.mergeConflictBrief ? { mergeConflictBrief: opts.mergeConflictBrief } : {}),
      title: opts.title,
      question: opts.question,
      options: opts.options,
    },
  });
}

export function syncGlobalThreadState(
  db: Database.Database,
  opts: {
    isGlobalCoordRunning: boolean;
    liveDigest?: string | null;
    waitingNetworkReason?: string | null;
  },
): void {
  ensureGlobalThreadRow(db);
  reconcileGlobalDecisionCards(db);

  const hasPendingDecision = Boolean(
    db
      .prepare(
        `SELECT 1 FROM studio_dispatch_messages
         WHERE kind = 'decision_card' AND status = 'pending_decision'
         LIMIT 1`,
      )
      .get(),
  );

  const globalTickets = db
    .prepare(
      `SELECT status FROM scheduling_tickets
       WHERE origin_scope = 'studio_global' AND archived_at IS NULL`,
    )
    .all() as Array<{ status: TicketStatus }>;

  let status: "idle" | "planning" | "working" | "needs_you" | "new_outcome" | "error" =
    "idle";
  let digest = "";

  if (opts.isGlobalCoordRunning) {
    status = "planning";
    digest = opts.liveDigest?.trim() || "通用总控正在跨项目评估与调度";
  } else if (
    hasPendingDecision ||
    globalTickets.some(
      (t) => t.status === "waiting_human" || t.status === "merge_blocked",
    )
  ) {
    status = "needs_you";
    digest = "有跨项目调度或工单需要你的确认";
  } else if (
    globalTickets.some((t) =>
      ["waiting_deps", "queued", "running", "ready_to_merge", "merging"].includes(t.status),
    )
  ) {
    status = "working";
    const waitingDepsCount = globalTickets.filter(
      (t) => t.status === "waiting_deps",
    ).length;
    const activeCount = globalTickets.filter((t) =>
      ["queued", "running", "ready_to_merge", "merging"].includes(t.status),
    ).length;
    digest =
      activeCount > 0
        ? `${activeCount} 项跨项目工单正在后台推进${waitingDepsCount > 0 ? `（${waitingDepsCount} 项等待前置）` : ""}`
        : `${waitingDepsCount} 项跨项目工单等待前置完成`;
  } else if (opts.waitingNetworkReason) {
    status = "working";
    digest = "网络中断，通用总控等待恢复后自动继续";
  } else if (
    globalTickets.some((t) => t.status === "failed" || t.status === "blocked")
  ) {
    status = "error";
    digest = "部分跨项目工单受阻，请查看详情或重试";
  } else if (globalTickets.some((t) => t.status === "merged")) {
    status = "new_outcome";
    digest = "跨项目调度工单已交付合入";
  }

  db.prepare(
    `UPDATE studio_dispatch_threads
     SET status = ?,
         latest_digest = CASE WHEN ? <> '' THEN ? ELSE latest_digest END,
         updated_at = ?
     WHERE id = 'global'`,
  ).run(status, digest, digest, Date.now());
}

export function buildGlobalCapsuleJobsPayload(
  db: Database.Database,
  engine: SchedulingEngine,
  activityTracker: WorkerActivityTracker,
  recoveryTracker: RecoveryTracker,
  projectNameById: ReadonlyMap<string, string>,
  tickets: SchedulingTicket[],
): Array<Record<string, unknown>> {
  const reportIds = new Set<string>();
  if (tickets.length > 0) {
    const placeholders = tickets.map(() => "?").join(", ");
    const reportRows = db
      .prepare(
        `SELECT task_id FROM task_reports WHERE task_id IN (${placeholders})`,
      )
      .all(...tickets.map((t) => t.id)) as Array<{ task_id: string }>;
    for (const r of reportRows) {
      reportIds.add(r.task_id);
    }
  }

  return tickets.map((t) => {
    const asgs = engine.listAssignments(t.id);
    const latestAsg = asgs[asgs.length - 1];
    const recovery: TicketRecoveryInfo | null = recoveryTracker.get(t.id);
    const liveActivity: WorkerLiveActivity | null = activityTracker.get(t.id);
    return {
      id: t.id,
      projectId: t.projectId,
      projectName: projectNameById.get(t.projectId) ?? t.projectId,
      taskTitle: t.title,
      roleLabel: t.roleLabel,
      status: mapTicketStatusToJobStatus(t.status),
      ticketStatus: t.status,
      attemptNo: countLogicalAssignmentAttempts(asgs),
      agentId: t.providerId,
      modelId: t.modelId,
      effectiveModelLabel: t.modelId || "默认模型",
      worktreeMode: t.worktreePath ? `path:${t.worktreePath}` : t.workspaceMode,
      dependsOnJobIds: t.dependsOn,
      dependencySpec: t.dependencySpec ?? null,
      dependencyBlocked: t.dependencyBlocked ?? null,
      dependencyProgress: engine.getTicketDependencyProgress(t.id),
      lastError: t.retainedReason ?? latestAsg?.lastError ?? null,
      resultSummary: t.latestReport?.summary ?? null,
      liveActivity,
      recoveryState: recovery?.state ?? null,
      nextRetryAt: recovery?.nextRetryAt ?? null,
      archived: t.archivedAt !== null && t.archivedAt !== undefined,
      hasReport: reportIds.has(t.id) || Boolean(t.latestReport?.taskReport),
    };
  });
}

export function refreshGlobalCapsuleMessage(
  db: Database.Database,
  engine: SchedulingEngine,
  activityTracker: WorkerActivityTracker,
  recoveryTracker: RecoveryTracker,
  projectNameById: ReadonlyMap<string, string>,
  globalCapsuleId: string,
): SchedulingTicket[] {
  const row = db
    .prepare(
      "SELECT payload_json FROM studio_dispatch_messages WHERE id = ? LIMIT 1",
    )
    .get(globalCapsuleId) as { payload_json: string } | undefined;
  if (!row) return [];

  const tickets = engine.listTicketsByGlobalCapsule(globalCapsuleId);
  if (tickets.length === 0) return [];

  const payload = parseJsonObject(row.payload_json);
  const jobs = buildGlobalCapsuleJobsPayload(
    db,
    engine,
    activityTracker,
    recoveryTracker,
    projectNameById,
    tickets,
  );
  payload.jobs = jobs;
  const activeTickets = tickets.filter((t) => t.archivedAt == null);
  const doneCount = activeTickets.filter((t) => t.status === "merged").length;
  const contentMd =
    activeTickets.length === 0
      ? "跨项目关联工单均已归档"
      : `跨项目调度进度：${doneCount}/${activeTickets.length} 已完成`;

  db.prepare(
    `UPDATE studio_dispatch_messages SET content_md = ?, payload_json = ? WHERE id = ?`,
  ).run(contentMd, JSON.stringify(payload), globalCapsuleId);

  return tickets;
}

export function maybeSynthesizeGlobalOutcomeCard(
  db: Database.Database,
  engine: SchedulingEngine,
  projectNameById: ReadonlyMap<string, string>,
  globalCapsuleId: string,
): string | null {
  const tickets = engine.listTicketsByGlobalCapsule(globalCapsuleId);
  const nonArchived = tickets.filter((t) => t.archivedAt == null);
  if (nonArchived.length === 0) return null;

  const allTerminal = nonArchived.every(
    (t) => t.status === "merged" || t.status === "failed" || t.status === "stopped",
  );
  if (!allTerminal) return null;

  const existingOutcomes = db
    .prepare(
      `SELECT id, payload_json FROM studio_dispatch_messages
       WHERE kind = 'outcome_card'`,
    )
    .all() as Array<{ id: string; payload_json: string }>;
  const alreadySynthesized = existingOutcomes.some((row) => {
    const p = parseJsonObject(row.payload_json);
    return p.globalCapsuleMessageId === globalCapsuleId;
  });
  if (alreadySynthesized) return null;

  const reportMap = new Map<string, string>();
  const placeholders = nonArchived.map(() => "?").join(", ");
  const reportRows = db
    .prepare(
      `SELECT task_id, executive_summary FROM task_reports WHERE task_id IN (${placeholders})`,
    )
    .all(...nonArchived.map((t) => t.id)) as Array<{
      task_id: string;
      executive_summary: string;
    }>;
  for (const r of reportRows) {
    if (r.executive_summary?.trim()) {
      reportMap.set(r.task_id, r.executive_summary.trim());
    }
  }

  const lines = nonArchived.map((t) => {
    const projName = projectNameById.get(t.projectId) ?? t.projectId;
    const statusLabel =
      t.status === "merged" ? "已完成" : t.status === "failed" ? "失败" : "已停止";
    const summary =
      reportMap.get(t.id) ||
      t.latestReport?.summary?.trim() ||
      t.retainedReason?.trim() ||
      "";
    return `- **${projName}** · ${t.title}（${statusLabel}）${summary ? `：${summary}` : ""}`;
  });

  const mergedCount = nonArchived.filter((t) => t.status === "merged").length;
  const projectIds = Array.from(new Set(nonArchived.map((t) => t.projectId)));

  return insertGlobalDispatchMessage(db, {
    role: "dispatcher",
    kind: "outcome_card",
    contentMd: `本轮跨项目调度已收敛（${mergedCount}/${nonArchived.length} 已完成）：\n${lines.join("\n")}`,
    status: "sent",
    targetProjectIds: projectIds,
    payload: {
      globalCapsuleMessageId: globalCapsuleId,
      items: nonArchived.map((t) => ({
        ticketId: t.id,
        projectId: t.projectId,
        projectName: projectNameById.get(t.projectId) ?? t.projectId,
        title: t.title,
        status: t.status,
        hasReport: reportMap.has(t.id) || Boolean(t.latestReport?.taskReport),
        summary:
          reportMap.get(t.id) ||
          t.latestReport?.summary?.trim() ||
          t.retainedReason?.trim() ||
          null,
      })),
    },
  });
}
