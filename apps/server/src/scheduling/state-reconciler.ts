import type Database from "better-sqlite3";
import {
  EXECUTION_PHASE_META,
  ExecutionTelemetrySchema,
  countExecutionBuckets,
  deriveExecutionPhaseFromLegacy,
  projectMissionOperationalStatus,
  type ExecutionPhase,
} from "@gamestudio/protocol";
import type { ExecutionTelemetryTracker } from "./execution-telemetry-tracker.js";

export interface StateReconciliationResult {
  repairedTicketIds: string[];
  repairedDispatchProjectIds: string[];
  repairedRequesterItemIds: string[];
  repairedProgressItemIds: string[];
  repairedMissionIds: string[];
  totalRepairedCount: number;
}

export interface ReconcileChatAndTaskRuntimeStateDeps {
  db: Database.Database;
  telemetryTracker?: Pick<ExecutionTelemetryTracker, "clear">;
  syncProjectThreadState?: (projectId: string) => void;
  syncGlobalThreadState?: () => void;
  now?: number;
}

function mapTerminalTicketStatus(status: string | null | undefined): ExecutionPhase | null {
  const s = (status ?? "").trim().toLowerCase();
  if (s === "merged") return "completed";
  if (s === "failed") return "failed";
  if (s === "stopped" || s === "canceled" || s === "cancelled") return "canceled";
  return null;
}

function tableExists(db: Database.Database, name: string): boolean {
  try {
    const row = db
      .prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1")
      .get(name) as { ok?: number } | undefined;
    return row?.ok === 1;
  } catch {
    return false;
  }
}

function resolveHumanRequesterForOriginMessage(
  db: Database.Database,
  projectId: string,
  originMessageId: string,
): string | null {
  const isExistingHuman = (memberId: string | null | undefined): string | null => {
    const trimmed = memberId?.trim();
    if (!trimmed) return null;
    try {
      const row = db
        .prepare("SELECT id, kind FROM members WHERE id = ? LIMIT 1")
        .get(trimmed) as { id: string; kind: string } | undefined;
      return row && row.kind === "human" ? row.id : null;
    } catch {
      return null;
    }
  };

  if (tableExists(db, "org_messages")) {
    try {
      const msg = db
        .prepare(
          `SELECT author_member_id, author_user_id FROM org_messages
           WHERE id = ? OR source_dispatch_message_id = ?
           LIMIT 1`,
        )
        .get(originMessageId, originMessageId) as
        | { author_member_id?: string | null; author_user_id?: string | null }
        | undefined;
      const fromMember = isExistingHuman(msg?.author_member_id);
      if (fromMember) return fromMember;
      if (msg?.author_user_id?.trim()) {
        const userMember = db
          .prepare("SELECT id FROM members WHERE user_id = ? AND kind = 'human' LIMIT 1")
          .get(msg.author_user_id.trim()) as { id?: string } | undefined;
        if (userMember?.id) return userMember.id;
      }
    } catch {
      // ignore stripped schemas
    }
  }

  if (tableExists(db, "studio_global_org_messages")) {
    try {
      const msg = db
        .prepare(
          `SELECT author_member_id, author_user_id FROM studio_global_org_messages
           WHERE id = ?
           LIMIT 1`,
        )
        .get(originMessageId) as
        | { author_member_id?: string | null; author_user_id?: string | null }
        | undefined;
      const fromMember = isExistingHuman(msg?.author_member_id);
      if (fromMember) return fromMember;
      if (msg?.author_user_id?.trim()) {
        const userMember = db
          .prepare("SELECT id FROM members WHERE user_id = ? AND kind = 'human' LIMIT 1")
          .get(msg.author_user_id.trim()) as { id?: string } | undefined;
        if (userMember?.id) return userMember.id;
      }
    } catch {
      // ignore stripped schemas
    }
  }

  if (tableExists(db, "dispatch_messages")) {
    try {
      const msg = db
        .prepare(
          `SELECT role FROM dispatch_messages
           WHERE id = ?
           LIMIT 1`,
        )
        .get(originMessageId) as { role?: string | null } | undefined;
      if (msg?.role === "user") {
        const ownerRow = db
          .prepare(
            `SELECT pm.member_id FROM project_members pm
             JOIN members m ON m.id = pm.member_id
             WHERE pm.project_id = ? AND m.kind = 'human'
             ORDER BY CASE WHEN pm.org_role = 'owner' THEN 0 ELSE 1 END, pm.joined_at ASC, pm.id ASC
             LIMIT 1`,
          )
          .get(projectId) as { member_id?: string } | undefined;
        if (ownerRow?.member_id) return ownerRow.member_id;
      }
    } catch {
      // ignore stripped schemas
    }
  }

  return null;
}

function fallbackSyncProjectThreadState(db: Database.Database, projectId: string, now: number): void {
  const rows = db
    .prepare(
      `SELECT status, execution_phase, execution_telemetry_json, error_category, retained_reason, worktree_path
       FROM scheduling_tickets
       WHERE project_id = ? AND archived_at IS NULL`,
    )
    .all(projectId) as Array<{
    status: string;
    execution_phase: string | null;
    execution_telemetry_json: string | null;
    error_category: string | null;
    retained_reason: string | null;
    worktree_path: string | null;
  }>;

  const phases = rows.map((row) => {
    let parsedPhase: string | null = row.execution_phase;
    if (row.execution_telemetry_json) {
      try {
        const obj = JSON.parse(row.execution_telemetry_json) as { phase?: unknown };
        if (typeof obj.phase === "string") parsedPhase = obj.phase;
      } catch {
        // ignore invalid json
      }
    }
    return deriveExecutionPhaseFromLegacy({
      telemetryPhase: parsedPhase,
      ticketStatus: row.status,
      errorCategory: row.error_category,
      retainedReason: row.retained_reason,
    });
  });

  const buckets = countExecutionBuckets(phases);
  let status = "idle";
  let digest = "";
  if (buckets.waitingApproval > 0 || buckets.waitingAuth > 0) {
    status = "needs_you";
    digest =
      buckets.waitingAuth > 0
        ? `${buckets.waitingAuth} 个工单等待认证恢复`
        : "有工单或合入需要你的确认";
  } else if (buckets.running > 0) {
    status = "working";
    digest = `${buckets.running} 个工单正在后台推进`;
  } else if (buckets.failed > 0) {
    status = "error";
    const hasRetainedWorktree = rows.some(
      (r) =>
        Boolean(r.worktree_path?.trim()) &&
        ["failed", "blocked", "merge_blocked"].includes(String(r.status).toLowerCase()),
    );
    digest = hasRetainedWorktree
      ? "部分工单受阻，已保留现场工作区"
      : "工单执行失败，等待调整模型或重试";
  } else if (buckets.queued > 0 || buckets.retrying > 0) {
    status = "idle";
    digest = `${buckets.queued + buckets.retrying} 个工单等待调度/重试`;
  } else if (buckets.completed > 0) {
    status = "new_outcome";
    digest = "工单已完成并合入主干";
  }

  db.prepare(
    `UPDATE project_dispatch_threads
     SET status = ?, latest_digest = CASE WHEN ? <> '' THEN ? ELSE latest_digest END, updated_at = ?
     WHERE project_id = ?`,
  ).run(status, digest, digest, now, projectId);
}

/**
 * Pure zero-migration, 100% idempotent startup and periodic self-healing reconciler
 * for inverted terminal ticket telemetry, stuck dispatch thread statuses, bot-attributed
 * human work item requesters, and active work items stalled at 0% manual progress.
 */
export function reconcileChatAndTaskRuntimeState(
  deps: ReconcileChatAndTaskRuntimeStateDeps,
): StateReconciliationResult {
  const result: StateReconciliationResult = {
    repairedTicketIds: [],
    repairedDispatchProjectIds: [],
    repairedRequesterItemIds: [],
    repairedProgressItemIds: [],
    repairedMissionIds: [],
    totalRepairedCount: 0,
  };
  const { db } = deps;
  if (!db.open) return result;
  const now = typeof deps.now === "number" ? deps.now : Date.now();
  const affectedDispatchProjects = new Set<string>();

  // 1. Repair terminal scheduling_tickets whose execution_phase or telemetry JSON stayed non-terminal
  if (tableExists(db, "scheduling_tickets")) {
    try {
      const staleTerminalTickets = db
        .prepare(
          `SELECT id, project_id, status, execution_phase, execution_telemetry_json,
                  created_at, updated_at, ended_at
           FROM scheduling_tickets
           WHERE LOWER(status) IN ('merged', 'failed', 'stopped', 'canceled', 'cancelled')
             AND (
               (execution_phase IS NOT NULL AND execution_phase NOT IN ('completed', 'failed', 'canceled'))
               OR (
                 execution_telemetry_json IS NOT NULL
                 AND json_valid(execution_telemetry_json)
                 AND json_extract(execution_telemetry_json, '$.phase') IS NOT NULL
                 AND json_extract(execution_telemetry_json, '$.phase') NOT IN ('completed', 'failed', 'canceled')
               )
             )`,
        )
        .all() as Array<{
        id: string;
        project_id: string;
        status: string;
        execution_phase: string | null;
        execution_telemetry_json: string | null;
        created_at: number;
        updated_at: number;
        ended_at: number | null;
      }>;

      const updateTicketStmt = db.prepare(
        `UPDATE scheduling_tickets
         SET execution_phase = ?, execution_telemetry_json = ?
         WHERE id = ?`,
      );

      db.transaction(() => {
        for (const row of staleTerminalTickets) {
          const targetPhase = mapTerminalTicketStatus(row.status);
          if (!targetPhase) continue;
          const freezeTs = row.ended_at ?? row.updated_at ?? now;
          let nextTelemetryJson = row.execution_telemetry_json;
          if (row.execution_telemetry_json) {
            try {
              const rawObj = JSON.parse(row.execution_telemetry_json) as Record<string, unknown>;
              const startedAt =
                typeof rawObj.startedAt === "number" && Number.isFinite(rawObj.startedAt)
                  ? rawObj.startedAt
                  : null;
              const frozenElapsedMs =
                startedAt !== null
                  ? Math.max(0, Math.trunc(freezeTs - startedAt))
                  : typeof rawObj.elapsedMs === "number" && Number.isFinite(rawObj.elapsedMs)
                    ? Math.max(0, Math.trunc(rawObj.elapsedMs))
                    : 0;
              const patched: Record<string, unknown> = {
                ...rawObj,
                phase: targetPhase,
                lastActivitySummary: EXECUTION_PHASE_META[targetPhase].labelZh,
                waitingReason: null,
                nextRetryAt: null,
                elapsedMs: frozenElapsedMs,
                updatedAt: freezeTs,
                ...(targetPhase !== "failed"
                  ? {
                      errorCategory: null,
                      errorSummary: null,
                      recoveryActions: [],
                    }
                  : {}),
              };
              const parsed = ExecutionTelemetrySchema.safeParse(patched);
              nextTelemetryJson = JSON.stringify(parsed.success ? parsed.data : patched);
            } catch {
              // Keep existing JSON untouched if corrupt; execution_phase still heals
            }
          }
          const needsPhaseFix =
            row.execution_phase !== null && row.execution_phase !== targetPhase;
          const needsJsonFix = nextTelemetryJson !== row.execution_telemetry_json;
          if (!needsPhaseFix && !needsJsonFix) {
            continue;
          }
          updateTicketStmt.run(targetPhase, nextTelemetryJson, row.id);
          deps.telemetryTracker?.clear(row.id);
          result.repairedTicketIds.push(row.id);
          affectedDispatchProjects.add(row.project_id);
        }
      })();
    } catch {
      // ignore if schema lacks telemetry columns in stripped test DBs
    }
  }

  // 2. Reconcile affected projects + any project_dispatch_threads stuck in 'working'
  if (tableExists(db, "project_dispatch_threads")) {
    try {
      const stuckRows = db
        .prepare("SELECT project_id FROM project_dispatch_threads WHERE status = 'working'")
        .all() as Array<{ project_id: string }>;
      for (const row of stuckRows) {
        affectedDispatchProjects.add(row.project_id);
      }

      const readStatusStmt = db.prepare(
        "SELECT status FROM project_dispatch_threads WHERE project_id = ? LIMIT 1",
      );
      for (const projectId of affectedDispatchProjects) {
        const beforeRow = readStatusStmt.get(projectId) as { status: string } | undefined;
        if (!beforeRow) continue;
        if (deps.syncProjectThreadState) {
          deps.syncProjectThreadState(projectId);
        } else if (tableExists(db, "scheduling_tickets")) {
          fallbackSyncProjectThreadState(db, projectId, now);
        }
        const afterRow = readStatusStmt.get(projectId) as { status: string } | undefined;
        if (afterRow && afterRow.status !== beforeRow.status) {
          result.repairedDispatchProjectIds.push(projectId);
        }
      }
      if (result.repairedDispatchProjectIds.length > 0) {
        deps.syncGlobalThreadState?.();
      }
    } catch {
      // non-fatal
    }
  }

  // 3. Repair active work items whose requester_member_id is non-human while origin_message_id is human
  if (tableExists(db, "work_items") && tableExists(db, "members")) {
    try {
      const botRequesterItems = db
        .prepare(
          `SELECT w.id, w.project_id, w.requester_member_id, w.origin_message_id
           FROM work_items w
           JOIN members m ON m.id = w.requester_member_id
           WHERE w.archived_at IS NULL
             AND w.status NOT IN ('done', 'canceled')
             AND m.kind <> 'human'
             AND w.origin_message_id IS NOT NULL
             AND TRIM(w.origin_message_id) <> ''`,
        )
        .all() as Array<{
        id: string;
        project_id: string;
        requester_member_id: string;
        origin_message_id: string;
      }>;

      const updateRequesterStmt = db.prepare(
        `UPDATE work_items
         SET requester_member_id = ?, version = version + 1, updated_at = ?
         WHERE id = ? AND project_id = ? AND requester_member_id <> ?`,
      );

      db.transaction(() => {
        for (const item of botRequesterItems) {
          const humanMemberId = resolveHumanRequesterForOriginMessage(
            db,
            item.project_id,
            item.origin_message_id.trim(),
          );
          if (!humanMemberId || humanMemberId === item.requester_member_id) continue;
          const info = updateRequesterStmt.run(
            humanMemberId,
            now,
            item.id,
            item.project_id,
            humanMemberId,
          );
          if (info.changes > 0) {
            result.repairedRequesterItemIds.push(item.id);
          }
        }
      })();
    } catch {
      // ignore stripped schemas
    }
  }

  // 4. Repair active in_progress work items stuck at progress_pct=0, progress_mode='manual' with active tickets
  if (tableExists(db, "work_items") && tableExists(db, "scheduling_tickets")) {
    try {
      const hasLinksTable = tableExists(db, "work_item_links");
      const activeTicketMatchSql = hasLinksTable
        ? `EXISTS (
             SELECT 1 FROM scheduling_tickets t
             WHERE t.project_id = w.project_id
               AND t.archived_at IS NULL
               AND LOWER(t.status) IN ('queued', 'starting', 'running', 'ready_to_merge', 'merging', 'waiting_deps', 'waiting_human')
               AND (
                 t.item_id = w.id
                 OR EXISTS (
                   SELECT 1 FROM work_item_links wil
                   WHERE wil.item_id = w.id AND wil.kind = 'ticket' AND wil.ref = t.id
                 )
               )
           )`
        : `EXISTS (
             SELECT 1 FROM scheduling_tickets t
             WHERE t.item_id = w.id
               AND t.project_id = w.project_id
               AND t.archived_at IS NULL
               AND LOWER(t.status) IN ('queued', 'starting', 'running', 'ready_to_merge', 'merging', 'waiting_deps', 'waiting_human')
           )`;
      const stalledItems = db
        .prepare(
          `SELECT w.id, w.project_id
           FROM work_items w
           WHERE w.archived_at IS NULL
             AND w.status = 'in_progress'
             AND w.progress_pct = 0
             AND w.progress_mode = 'manual'
             AND ${activeTicketMatchSql}`,
        )
        .all() as Array<{ id: string; project_id: string }>;

      const updateProgressStmt = db.prepare(
        `UPDATE work_items
         SET progress_pct = 10,
             progress_mode = 'auto_tickets',
             version = version + 1,
             updated_at = ?
         WHERE id = ? AND project_id = ? AND progress_pct = 0 AND progress_mode = 'manual'`,
      );

      db.transaction(() => {
        for (const item of stalledItems) {
          const info = updateProgressStmt.run(now, item.id, item.project_id);
          if (info.changes > 0) {
            result.repairedProgressItemIds.push(item.id);
          }
        }
      })();
    } catch {
      // ignore stripped schemas
    }
  }

  // 5. Repair supervisor_missions whose operational status drifted from linked tickets
  if (tableExists(db, "supervisor_missions") && tableExists(db, "scheduling_tickets")) {
    try {
      const candidateMissions = db
        .prepare(
          `SELECT id, status FROM supervisor_missions
           WHERE status IN ('open', 'in_progress', 'blocked')`,
        )
        .all() as Array<{ id: string; status: string }>;
      const selectMissionTickets = db.prepare(
        `SELECT status FROM scheduling_tickets
         WHERE mission_id = ? AND archived_at IS NULL`,
      );
      const hasWorkItemsTable = tableExists(db, "work_items");
      const selectMissionWorkItems = hasWorkItemsTable
        ? db.prepare(
            `SELECT status, lifecycle_stage FROM work_items
             WHERE mission_id = ? AND archived_at IS NULL`,
          )
        : null;
      const updateMissionStmt = db.prepare(
        `UPDATE supervisor_missions
         SET status = ?,
             completed_at = CASE WHEN ? = 'completed' THEN COALESCE(completed_at, ?) ELSE completed_at END,
             updated_at = ?
         WHERE id = ? AND status = ?`,
      );
      db.transaction(() => {
        for (const m of candidateMissions) {
          const tickets = selectMissionTickets.all(m.id) as Array<{ status: string }>;
          const workItems = selectMissionWorkItems
            ? (
                selectMissionWorkItems.all(m.id) as Array<{
                  status: string;
                  lifecycle_stage?: string | null;
                }>
              ).map((w) => ({
                status: w.status,
                lifecycleStage: w.lifecycle_stage ?? null,
              }))
            : [];
          if (tickets.length === 0 && workItems.length === 0) continue;
          const nextStatus = projectMissionOperationalStatus({
            currentStatus: m.status,
            tickets,
            workItems,
            hasRunningBotTurn: false,
          });
          if (nextStatus !== m.status) {
            const info = updateMissionStmt.run(nextStatus, nextStatus, now, now, m.id, m.status);
            if (info.changes > 0) {
              result.repairedMissionIds.push(m.id);
            }
          }
        }
      })();
    } catch {
      // ignore stripped schemas
    }
  }

  result.totalRepairedCount =
    result.repairedTicketIds.length +
    result.repairedDispatchProjectIds.length +
    result.repairedRequesterItemIds.length +
    result.repairedProgressItemIds.length +
    result.repairedMissionIds.length;
  return result;
}
