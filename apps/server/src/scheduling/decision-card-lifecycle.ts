import type Database from "better-sqlite3";

interface PendingDecisionRow {
  _rowid: number;
  id: string;
  project_id: string;
  payload_json: string;
  created_at: number;
}

function parsePayloadSafe(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function extractDecisionTicketId(
  payload: Record<string, unknown>,
): string | null {
  const candidate =
    typeof payload.ticketId === "string"
      ? payload.ticketId.trim()
      : typeof payload.workerJobId === "string"
        ? payload.workerJobId.trim()
        : "";
  return candidate.length > 0 ? candidate : null;
}

export function isMergeQueueDecisionPayload(
  payload: Record<string, unknown>,
): boolean {
  return payload.mergeQueueDecision === true;
}

export function isDependencyDecisionPayload(
  payload: Record<string, unknown>,
): boolean {
  return payload.dependencyDecision === true;
}

function markCardSupersededStmt(
  db: Database.Database,
  row: { id: string; payload_json: string },
  reason: string,
  now: number,
  supersededBy?: string,
): void {
  const payload = parsePayloadSafe(row.payload_json);
  const nextPayload: Record<string, unknown> = {
    ...payload,
    supersededReason: reason,
    supersededAt: now,
    ...(supersededBy ? { supersededBy } : {}),
  };
  db.prepare(
    `UPDATE dispatch_messages
     SET status = 'superseded',
         payload_json = ?,
         resolved_at = COALESCE(resolved_at, ?)
     WHERE id = ? AND status = 'pending_decision'`,
  ).run(JSON.stringify(nextPayload), now, row.id);
}

export function supersedePendingDecisionCards(
  db: Database.Database,
  projectId: string,
  opts: {
    reason: string;
    ticketId?: string;
    onlyCoordinatorCards?: boolean;
    excludeMessageIds?: ReadonlySet<string>;
    supersededBy?: string;
    now?: number;
  },
): number {
  const rows = db
    .prepare(
      `SELECT rowid AS _rowid, id, project_id, payload_json, created_at
       FROM dispatch_messages
       WHERE project_id = ? AND kind = 'decision_card' AND status = 'pending_decision'
       ORDER BY created_at ASC, rowid ASC`,
    )
    .all(projectId) as PendingDecisionRow[];

  if (rows.length === 0) {
    return 0;
  }

  const now = opts.now ?? Date.now();
  let updatedCount = 0;

  db.transaction(() => {
    for (const row of rows) {
      if (opts.excludeMessageIds?.has(row.id)) {
        continue;
      }
      const payload = parsePayloadSafe(row.payload_json);
      const cardTicketId = extractDecisionTicketId(payload);

      if (opts.ticketId) {
        if (cardTicketId !== opts.ticketId) {
          continue;
        }
      } else if (opts.onlyCoordinatorCards) {
        if (cardTicketId !== null) {
          continue;
        }
      }

      markCardSupersededStmt(db, row, opts.reason, now, opts.supersededBy);
      updatedCount += 1;
    }
  })();

  return updatedCount;
}

/**
 * Reconciles stale or orphaned `pending_decision` cards so already-handled,
 * superseded, or ticket-ended cards cannot linger in UI / overview queues.
 *
 * Uses the partial index `WHERE status = 'pending_decision'`, so it is O(1)
 * when no pending decision cards exist.
 */
export function reconcileStaleDecisionCards(
  db: Database.Database,
  projectId?: string,
): { reconciledCount: number; affectedProjectIds: string[] } {
  const rows = (
    projectId
      ? db
          .prepare(
            `SELECT rowid AS _rowid, id, project_id, payload_json, created_at
             FROM dispatch_messages
             WHERE project_id = ? AND kind = 'decision_card' AND status = 'pending_decision'
             ORDER BY created_at DESC, rowid DESC`,
          )
          .all(projectId)
      : db
          .prepare(
            `SELECT rowid AS _rowid, id, project_id, payload_json, created_at
             FROM dispatch_messages
             WHERE kind = 'decision_card' AND status = 'pending_decision'
             ORDER BY created_at DESC, rowid DESC`,
          )
          .all()
  ) as PendingDecisionRow[];

  if (rows.length === 0) {
    return { reconciledCount: 0, affectedProjectIds: [] };
  }

  const now = Date.now();
  const staleUpdates: Array<{ row: PendingDecisionRow; reason: string }> = [];
  const seenLatestTicketKey = new Set<string>();
  const seenLatestCoordProject = new Set<string>();

  const getTicketStmt = db.prepare(
    `SELECT status, archived_at, ended_at, dependency_blocked_json FROM scheduling_tickets WHERE id = ? LIMIT 1`,
  );
  const getJobStmt = db.prepare(
    `SELECT status, archived_at FROM orca_worker_jobs WHERE id = ? LIMIT 1`,
  );
  const getNextUserMsgStmt = db.prepare(
    `SELECT rowid AS _rowid, created_at
     FROM dispatch_messages
     WHERE project_id = ?
       AND role = 'user'
       AND (created_at > ? OR (created_at = ? AND rowid > ?))
     ORDER BY created_at ASC, rowid ASC
     LIMIT 1`,
  );
  const getDispatcherAfterUserStmt = db.prepare(
    `SELECT id, payload_json
     FROM dispatch_messages
     WHERE project_id = ?
       AND role = 'dispatcher'
       AND kind IN ('text', 'progress_capsule', 'outcome_card', 'decision_card')
       AND (created_at > ? OR (created_at = ? AND rowid > ?))
     ORDER BY created_at ASC, rowid ASC`,
  );

  for (const row of rows) {
    const payload = parsePayloadSafe(row.payload_json);
    const ticketId = extractDecisionTicketId(payload);

    if (ticketId) {
      const isMerge = isMergeQueueDecisionPayload(payload);
      const isDep = isDependencyDecisionPayload(payload);
      const ticket = getTicketStmt.get(ticketId) as
        | {
            status: string;
            archived_at: number | null;
            ended_at: number | null;
            dependency_blocked_json: string | null;
          }
        | undefined;

      let staleReason: string | null = null;
      if (ticket) {
        if (ticket.archived_at !== null) {
          staleReason = "关联工单已归档";
        } else if (isMerge) {
          if (ticket.status !== "merge_blocked") {
            staleReason = "合并决策已处理或工单已结束";
          }
        } else if (isDep) {
          if (
            ticket.status !== "waiting_deps" ||
            !ticket.dependency_blocked_json
          ) {
            staleReason = "前置依赖已恢复或已处理";
          }
        } else if (ticket.status !== "waiting_human") {
          staleReason = "关联工单已继续或结束";
        }
      } else {
        const job = getJobStmt.get(ticketId) as
          | { status: string; archived_at: number | null }
          | undefined;
        if (job) {
          if (job.archived_at !== null) {
            staleReason = "关联工单已归档";
          } else if (isDep) {
            staleReason = "前置依赖已恢复或已处理";
          } else if (job.status !== "needs_input") {
            staleReason = "关联工单已继续或结束";
          }
        } else {
          staleReason = "关联工单已删除";
        }
      }

      if (staleReason) {
        staleUpdates.push({ row, reason: staleReason });
        continue;
      }

      const dedupeKey = `${row.project_id}:${ticketId}:${isMerge ? "merge" : isDep ? "dependency" : "worker"}`;
      if (seenLatestTicketKey.has(dedupeKey)) {
        staleUpdates.push({ row, reason: "已被更新的工单确认替代" });
        continue;
      }
      seenLatestTicketKey.add(dedupeKey);
      continue;
    }

    // Coordinator-level decision card (no ticketId/workerJobId)
    if (seenLatestCoordProject.has(row.project_id)) {
      staleUpdates.push({ row, reason: "已被更新的总控确认替代" });
      continue;
    }

    const nextUser = getNextUserMsgStmt.get(
      row.project_id,
      row.created_at,
      row.created_at,
      row._rowid,
    ) as { _rowid: number; created_at: number } | undefined;

    let supersededByLaterTurn = false;
    if (nextUser) {
      const laterDispatcherMsgs = getDispatcherAfterUserStmt.all(
        row.project_id,
        nextUser.created_at,
        nextUser.created_at,
        nextUser._rowid,
      ) as Array<{ id: string; payload_json: string }>;

      for (const dm of laterDispatcherMsgs) {
        if (dm.id === row.id) continue;
        const dmPayload = parsePayloadSafe(dm.payload_json);
        if (dmPayload.fastPath === true) {
          continue;
        }
        supersededByLaterTurn = true;
        break;
      }
    }

    if (supersededByLaterTurn) {
      staleUpdates.push({ row, reason: "已由后续对话处理" });
      continue;
    }

    seenLatestCoordProject.add(row.project_id);
  }

  if (staleUpdates.length === 0) {
    return { reconciledCount: 0, affectedProjectIds: [] };
  }

  const affected = new Set<string>();
  db.transaction(() => {
    for (const item of staleUpdates) {
      markCardSupersededStmt(db, item.row, item.reason, now);
      affected.add(item.row.project_id);
    }
  })();

  return {
    reconciledCount: staleUpdates.length,
    affectedProjectIds: Array.from(affected),
  };
}
