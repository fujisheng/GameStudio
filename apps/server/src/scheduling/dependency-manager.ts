import crypto from "node:crypto";
import type Database from "better-sqlite3";
import {
  DEFAULT_TICKET_DEPENDENCY_SPEC,
  TicketDependencyBlockedStateSchema,
  TicketDependencySpecSchema,
  type DependencyBarrierScope,
  type DependencyBlockedUpstream,
  type DependencyCondition,
  type DependencyEdgeResolution,
  type DependencyFailurePolicy,
  type TicketDependencyBlockedState,
  type TicketDependencyEdge,
  type TicketDependencyProgress,
  type TicketDependencyProgressItem,
  type TicketDependencySpec,
} from "@gamestudio/protocol";
import { isParallelResearchTicket } from "./concurrency-policy.js";
import type { EffectsQueue } from "./effects-queue.js";
import type { TicketStatus } from "./types.js";

export type DependencyEvalAction =
  | {
      kind: "released_to_queued";
      ticketId: string;
      projectId: string;
      assignmentId: string;
    }
  | {
      kind: "demoted_to_waiting_deps";
      ticketId: string;
      projectId: string;
    }
  | {
      kind: "needs_decision";
      ticketId: string;
      projectId: string;
      abnormalUpstreams: DependencyBlockedUpstream[];
    }
  | {
      kind: "cleared_block";
      ticketId: string;
      projectId: string;
    }
  | {
      kind: "failed_fast";
      ticketId: string;
      projectId: string;
      reason: string;
    }
  | {
      kind: "drain_deferred";
      ticketId: string;
      projectId: string;
      addedUpstreamIds: string[];
      drainDeferCount: number;
    };

export interface DependencyEdgeRow {
  ticket_id: string;
  depends_on_ticket_id: string;
  condition: DependencyCondition;
  on_failure: DependencyFailurePolicy;
  resolution: DependencyEdgeResolution;
  satisfied_at: number | null;
  created_at: number;
  updated_at: number;
}

interface MinimalTicketRow {
  id: string;
  project_id: string;
  title: string;
  mandate: string;
  role_label: string;
  task_type: string | null;
  status: TicketStatus;
  retained_reason: string | null;
  provider_id: string;
  model_id: string | null;
  active_assignment_id: string | null;
  archived_at: number | null;
  ended_at: number | null;
  dependency_spec_json: string | null;
  dependency_blocked_json: string | null;
  drain_defer_count: number | null;
}

const ACTIVE_BARRIER_STATUSES = [
  "waiting_deps",
  "queued",
  "running",
  "waiting_human",
  "ready_to_merge",
  "merging",
  "merge_blocked",
  "blocked",
] as const;

const ABNORMAL_UPSTREAM_STATUSES = new Set<string>([
  "failed",
  "stopped",
  "merge_blocked",
  "blocked",
  "archived",
  "deleted",
]);

function shortId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

export function parseDependencySpec(
  raw: string | null | undefined,
): TicketDependencySpec {
  if (!raw) return { ...DEFAULT_TICKET_DEPENDENCY_SPEC };
  try {
    const parsed = JSON.parse(raw);
    const res = TicketDependencySpecSchema.safeParse(parsed);
    return res.success ? res.data : { ...DEFAULT_TICKET_DEPENDENCY_SPEC };
  } catch {
    return { ...DEFAULT_TICKET_DEPENDENCY_SPEC };
  }
}

export function parseDependencyBlocked(
  raw: string | null | undefined,
): TicketDependencyBlockedState | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    const res = TicketDependencyBlockedStateSchema.safeParse(parsed);
    return res.success ? res.data : null;
  } catch {
    return null;
  }
}

export function listTicketDependencyEdges(
  db: Database.Database,
  ticketId: string,
): TicketDependencyEdge[] {
  const rows = db
    .prepare(
      `SELECT ticket_id, depends_on_ticket_id, condition, on_failure, resolution, satisfied_at, created_at, updated_at
       FROM scheduling_ticket_dependencies
       WHERE ticket_id = ?
       ORDER BY created_at ASC, depends_on_ticket_id ASC`,
    )
    .all(ticketId) as DependencyEdgeRow[];
  return rows.map((r) => ({
    ticketId: r.ticket_id,
    dependsOnTicketId: r.depends_on_ticket_id,
    condition: r.condition,
    onFailure: r.on_failure,
    resolution: r.resolution,
    satisfiedAt: r.satisfied_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export function getTicketDependencyProgress(
  db: Database.Database,
  ticketId: string,
): TicketDependencyProgress | null {
  const rows = db
    .prepare(
      `SELECT d.ticket_id, d.depends_on_ticket_id, d.condition, d.on_failure, d.resolution,
              u.title AS u_title, u.status AS u_status, u.archived_at AS u_archived_at
       FROM scheduling_ticket_dependencies d
       LEFT JOIN scheduling_tickets u ON u.id = d.depends_on_ticket_id
       WHERE d.ticket_id = ?
       ORDER BY d.created_at ASC, d.depends_on_ticket_id ASC`,
    )
    .all(ticketId) as Array<{
    ticket_id: string;
    depends_on_ticket_id: string;
    condition: DependencyCondition;
    on_failure: DependencyFailurePolicy;
    resolution: DependencyEdgeResolution;
    u_title: string | null;
    u_status: string | null;
    u_archived_at: number | null;
  }>;

  if (rows.length === 0) {
    return null;
  }

  let satisfied = 0;
  let pending = 0;
  let failed = 0;
  let skipped = 0;
  const items: TicketDependencyProgressItem[] = rows.map((r) => {
    if (r.resolution === "satisfied") satisfied += 1;
    else if (r.resolution === "pending") pending += 1;
    else if (r.resolution === "failed") failed += 1;
    else if (r.resolution === "skipped") skipped += 1;

    const status = !r.u_status
      ? "deleted"
      : r.u_archived_at != null
        ? "archived"
        : r.u_status;
    return {
      ticketId: r.depends_on_ticket_id,
      title: r.u_title ?? r.depends_on_ticket_id,
      status,
      resolution: r.resolution,
      condition: r.condition,
      onFailure: r.on_failure,
    };
  });

  return {
    total: rows.length,
    satisfied,
    pending,
    failed,
    skipped,
    items,
  };
}

/** 将非 skipped 的有效依赖边镜像同步至 scheduling_tickets.depends_on_json 以保持兼容 */
export function syncDependsOnJsonMirror(
  db: Database.Database,
  ticketId: string,
): string[] {
  const rows = db
    .prepare(
      `SELECT depends_on_ticket_id
       FROM scheduling_ticket_dependencies
       WHERE ticket_id = ? AND resolution != 'skipped'
       ORDER BY created_at ASC, depends_on_ticket_id ASC`,
    )
    .all(ticketId) as Array<{ depends_on_ticket_id: string }>;
  const ids = rows.map((r) => r.depends_on_ticket_id);
  db.prepare(
    `UPDATE scheduling_tickets SET depends_on_json = ? WHERE id = ?`,
  ).run(JSON.stringify(ids), ticketId);
  return ids;
}

/** 查询当前项目内需要被汇聚屏障锁定的活跃工单 ID（write_tickets 默认排除纯调研只读单） */
export function findActiveBarrierTargets(
  db: Database.Database,
  projectId: string,
  scope: DependencyBarrierScope,
  excludeIds: ReadonlySet<string> = new Set(),
): string[] {
  const placeholders = ACTIVE_BARRIER_STATUSES.map(() => "?").join(", ");
  const rows = db
    .prepare(
      `SELECT id, title, mandate, role_label, task_type
       FROM scheduling_tickets
       WHERE project_id = ?
         AND archived_at IS NULL
         AND ended_at IS NULL
         AND status IN (${placeholders})
       ORDER BY created_at ASC, rowid ASC`,
    )
    .all(projectId, ...ACTIVE_BARRIER_STATUSES) as Array<{
    id: string;
    title: string;
    mandate: string;
    role_label: string;
    task_type: string | null;
  }>;

  const matched: string[] = [];
  for (const r of rows) {
    if (excludeIds.has(r.id)) continue;
    if (
      scope === "write_tickets" &&
      isParallelResearchTicket({
        title: r.title,
        mandate: r.mandate,
        roleLabel: r.role_label,
        taskType: (r.task_type as "coding" | undefined) ?? "coding",
      })
    ) {
      continue;
    }
    matched.push(r.id);
  }
  return matched;
}

export function isUpstreamEdgeSatisfied(
  condition: DependencyCondition,
  upstream: MinimalTicketRow | undefined,
): boolean {
  if (!upstream || upstream.archived_at != null) {
    return false;
  }
  if (condition === "settled") {
    return (
      upstream.status === "merged" ||
      upstream.status === "failed" ||
      upstream.status === "stopped"
    );
  }
  if (condition === "artifact_ready") {
    return (
      upstream.status === "ready_to_merge" ||
      upstream.status === "merging" ||
      upstream.status === "merged"
    );
  }
  // default: merged
  return upstream.status === "merged";
}

export interface DependencyValidationResult {
  valid: boolean;
  code?:
    | "SELF_DEPENDENCY"
    | "DEPENDENCY_NOT_FOUND"
    | "CROSS_PROJECT_DEPENDENCY_FORBIDDEN"
    | "CYCLIC_DEPENDENCY";
  reason?: string;
}

/** 静态依赖图安全校验器：自环、存在性、跨项目隔离与全图 DFS 环检测 */
export function validateNewDependencyEdges(
  db: Database.Database,
  params: {
    projectId: string;
    ticketId: string;
    dependsOnIds: readonly string[];
    pendingBatchTicketIds?: ReadonlySet<string>;
    pendingBatchEdges?: ReadonlyMap<string, readonly string[]>;
  },
): DependencyValidationResult {
  const uniqueIds = Array.from(
    new Set(params.dependsOnIds.map((id) => id.trim()).filter(Boolean)),
  );
  if (uniqueIds.length === 0) {
    return { valid: true };
  }

  for (const depId of uniqueIds) {
    if (depId === params.ticketId) {
      return {
        valid: false,
        code: "SELF_DEPENDENCY",
        reason: `SELF_DEPENDENCY: 工单 '${params.ticketId}' 不能依赖自身`,
      };
    }
    if (params.pendingBatchTicketIds?.has(depId)) {
      continue;
    }
    const depRow = db
      .prepare(
        `SELECT id, project_id, archived_at FROM scheduling_tickets WHERE id = ?`,
      )
      .get(depId) as
      | { id: string; project_id: string; archived_at: number | null }
      | undefined;
    if (!depRow || depRow.archived_at != null) {
      return {
        valid: false,
        code: "DEPENDENCY_NOT_FOUND",
        reason: `DEPENDENCY_NOT_FOUND: 前置工单 '${depId}' 不存在或已归档`,
      };
    }
    if (depRow.project_id !== params.projectId) {
      return {
        valid: false,
        code: "CROSS_PROJECT_DEPENDENCY_FORBIDDEN",
        reason: `CROSS_PROJECT_DEPENDENCY_FORBIDDEN: 前置工单 '${depId}' 不属于当前项目 '${params.projectId}'`,
      };
    }
  }

  // 构建当前项目未归档工单的依赖邻接表（ticket -> dependsOn[]）
  const adj = new Map<string, string[]>();
  const existingEdges = db
    .prepare(
      `SELECT d.ticket_id, d.depends_on_ticket_id
       FROM scheduling_ticket_dependencies d
       JOIN scheduling_tickets t ON t.id = d.ticket_id
       WHERE t.project_id = ?
         AND t.archived_at IS NULL
         AND d.resolution != 'skipped'`,
    )
    .all(params.projectId) as Array<{
    ticket_id: string;
    depends_on_ticket_id: string;
  }>;
  for (const e of existingEdges) {
    const list = adj.get(e.ticket_id) ?? [];
    list.push(e.depends_on_ticket_id);
    adj.set(e.ticket_id, list);
  }
  if (params.pendingBatchEdges) {
    for (const [tid, deps] of params.pendingBatchEdges.entries()) {
      const list = adj.get(tid) ?? [];
      for (const d of deps) {
        if (!list.includes(d)) list.push(d);
      }
      adj.set(tid, list);
    }
  }
  const curList = adj.get(params.ticketId) ?? [];
  for (const depId of uniqueIds) {
    if (!curList.includes(depId)) curList.push(depId);
  }
  adj.set(params.ticketId, curList);

  // DFS 检查从 params.ticketId 出发是否能回到自身形成环路
  const visited = new Set<string>();
  const path: string[] = [params.ticketId];
  const findCycle = (node: string): string[] | null => {
    const nexts = adj.get(node) ?? [];
    for (const next of nexts) {
      if (next === params.ticketId) {
        return [...path, next];
      }
      if (visited.has(next)) continue;
      visited.add(next);
      path.push(next);
      const found = findCycle(next);
      if (found) return found;
      path.pop();
    }
    return null;
  };
  const cycle = findCycle(params.ticketId);
  if (cycle) {
    return {
      valid: false,
      code: "CYCLIC_DEPENDENCY",
      reason: `CYCLIC_DEPENDENCY: 检测到循环依赖环路 (${cycle.join(" -> ")})`,
    };
  }

  return { valid: true };
}

/** 关键路径优先级得分：人类直达 > 阻塞汇聚屏障的上游 > 扇出下游数多的上游 */
export function computeCriticalPathLaunchScore(
  db: Database.Database,
  ticketId: string,
  priorityHuman: boolean,
): number {
  const rows = db
    .prepare(
      `SELECT t.dependency_spec_json
       FROM scheduling_ticket_dependencies d
       JOIN scheduling_tickets t ON t.id = d.ticket_id
       WHERE d.depends_on_ticket_id = ?
         AND d.resolution IN ('pending', 'failed')
         AND t.archived_at IS NULL
         AND t.ended_at IS NULL`,
    )
    .all(ticketId) as Array<{ dependency_spec_json: string | null }>;

  let blocksBarrier = false;
  for (const r of rows) {
    const spec = parseDependencySpec(r.dependency_spec_json);
    if (spec.barrier !== "none") {
      blocksBarrier = true;
      break;
    }
  }
  return (
    (priorityHuman ? 1000 : 0) +
    (blocksBarrier ? 500 : 0) +
    Math.min(400, rows.length * 100)
  );
}

export function computeAbnormalSignature(
  upstreams: readonly DependencyBlockedUpstream[],
): string {
  return [...upstreams]
    .sort((a, b) => a.ticketId.localeCompare(b.ticketId))
    .map((u) => `${u.ticketId}:${u.status}`)
    .join("|");
}

function getMinimalTicket(
  db: Database.Database,
  ticketId: string,
): MinimalTicketRow | undefined {
  return db
    .prepare(
      `SELECT id, project_id, title, mandate, role_label, task_type, status, retained_reason,
              provider_id, model_id, active_assignment_id, archived_at, ended_at,
              dependency_spec_json, dependency_blocked_json, drain_defer_count
       FROM scheduling_tickets
       WHERE id = ?`,
    )
    .get(ticketId) as MinimalTicketRow | undefined;
}

/** 写入或更新工单依赖边（事务内调用） */
export function upsertDependencyEdges(
  db: Database.Database,
  ticketId: string,
  dependsOnIds: readonly string[],
  spec: TicketDependencySpec,
  now: number,
  pendingBatchTicketIds?: ReadonlySet<string>,
): void {
  const stmt = db.prepare(
    `INSERT INTO scheduling_ticket_dependencies (
       ticket_id, depends_on_ticket_id, condition, on_failure, resolution, satisfied_at, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(ticket_id, depends_on_ticket_id) DO UPDATE SET
       condition = excluded.condition,
       on_failure = excluded.on_failure,
       resolution = CASE
         WHEN scheduling_ticket_dependencies.resolution = 'skipped' THEN 'pending'
         ELSE excluded.resolution
       END,
       satisfied_at = excluded.satisfied_at,
       updated_at = excluded.updated_at`,
  );

  for (const rawId of dependsOnIds) {
    const depId = rawId.trim();
    if (!depId || depId === ticketId) continue;
    const upstream = getMinimalTicket(db, depId);
    if (!upstream && pendingBatchTicketIds?.has(depId)) {
      stmt.run(ticketId, depId, spec.condition, spec.onFailure, "pending", null, now, now);
      continue;
    }
    const satisfied = isUpstreamEdgeSatisfied(spec.condition, upstream);
    let resolution: DependencyEdgeResolution = satisfied ? "satisfied" : "pending";
    if (
      !satisfied &&
      (!upstream ||
        upstream.archived_at != null ||
        ABNORMAL_UPSTREAM_STATUSES.has(upstream.status))
    ) {
      resolution = "failed";
    }
    stmt.run(
      ticketId,
      depId,
      spec.condition,
      spec.onFailure,
      resolution,
      satisfied ? now : null,
      now,
      now,
    );
  }
  syncDependsOnJsonMirror(db, ticketId);
}

/**
 * 纯事件驱动依赖评估器：
 * 必须在 SQLite 事务内调用；不写任何 3s/30s 轮询 Effect，返回确定性动作列表由编排器执行决策卡/广播副作用。
 */
export function evaluateTicketDependencies(
  db: Database.Database,
  effects: EffectsQueue,
  ticketId: string,
  now = Date.now(),
  visited: Set<string> = new Set(),
): DependencyEvalAction[] {
  if (visited.has(ticketId)) return [];
  visited.add(ticketId);

  const ticket = getMinimalTicket(db, ticketId);
  if (!ticket || ticket.archived_at != null || ticket.ended_at != null) {
    return [];
  }
  // 仅评估尚未开始执行的前置等待/排队工单
  if (ticket.status !== "waiting_deps" && ticket.status !== "queued") {
    return [];
  }

  const spec = parseDependencySpec(ticket.dependency_spec_json);
  const prevBlocked = parseDependencyBlocked(ticket.dependency_blocked_json);
  const edges = listTicketDependencyEdges(db, ticketId);
  const actions: DependencyEvalAction[] = [];

  const updateEdgeStmt = db.prepare(
    `UPDATE scheduling_ticket_dependencies
     SET resolution = ?, satisfied_at = ?, updated_at = ?
     WHERE ticket_id = ? AND depends_on_ticket_id = ?`,
  );

  const abnormalUpstreams: DependencyBlockedUpstream[] = [];
  let hasPendingEdge = false;
  let edgesMutated = false;

  for (const edge of edges) {
    if (edge.resolution === "skipped") {
      continue;
    }
    const upstream = getMinimalTicket(db, edge.dependsOnTicketId);
    const cond = edge.condition || spec.condition;
    const failPolicy = edge.onFailure || spec.onFailure;

    if (isUpstreamEdgeSatisfied(cond, upstream)) {
      if (edge.resolution !== "satisfied") {
        updateEdgeStmt.run("satisfied", now, now, ticketId, edge.dependsOnTicketId);
        edgesMutated = true;
      }
      continue;
    }

    const upstreamStatus = !upstream
      ? "deleted"
      : upstream.archived_at != null
        ? "archived"
        : upstream.status;

    const isAbnormal = ABNORMAL_UPSTREAM_STATUSES.has(upstreamStatus);
    if (isAbnormal) {
      const isSettledTerminal =
        upstreamStatus === "failed" ||
        upstreamStatus === "stopped" ||
        upstreamStatus === "archived" ||
        upstreamStatus === "deleted";
      if (
        (failPolicy === "proceed_on_settled" || spec.onFailure === "proceed_on_settled") &&
        isSettledTerminal
      ) {
        updateEdgeStmt.run("skipped", now, now, ticketId, edge.dependsOnTicketId);
        edgesMutated = true;
        continue;
      }
      if (edge.resolution !== "failed") {
        updateEdgeStmt.run("failed", null, now, ticketId, edge.dependsOnTicketId);
        edgesMutated = true;
      }
      abnormalUpstreams.push({
        ticketId: edge.dependsOnTicketId,
        title: upstream?.title ?? edge.dependsOnTicketId,
        status: upstreamStatus,
        reason:
          upstreamStatus === "deleted"
            ? "前置工单已被删除"
            : upstreamStatus === "archived"
              ? "前置工单已被归档"
              : upstream?.retained_reason?.trim() || undefined,
      });
      continue;
    }

    // 上游仍处于活跃态（如 failed 后被 retry 恢复）
    if (edge.resolution !== "pending") {
      updateEdgeStmt.run("pending", null, now, ticketId, edge.dependsOnTicketId);
      edgesMutated = true;
    }
    hasPendingEdge = true;
  }

  if (edgesMutated) {
    syncDependsOnJsonMirror(db, ticketId);
  }

  // 存在异常上游时按策略处理
  if (abnormalUpstreams.length > 0) {
    if (spec.onFailure === "fail_fast") {
      const reason = `dependency_failed_fast:${abnormalUpstreams.map((u) => `${u.ticketId}(${u.status})`).join(",")}`;
      db.prepare(
        `UPDATE scheduling_tickets
         SET status = 'stopped', retained_reason = ?, dependency_blocked_json = NULL,
             active_assignment_id = NULL, ended_at = COALESCE(ended_at, ?), updated_at = ?
         WHERE id = ?`,
      ).run(reason.slice(0, 300), now, now, ticketId);
      db.prepare(
        `DELETE FROM scheduling_effects WHERE kind = 'launch_assignment' AND effect_key = ?`,
      ).run(ticketId);
      actions.push({
        kind: "failed_fast",
        ticketId,
        projectId: ticket.project_id,
        reason,
      });
      // 递归级联评估更下游工单
      actions.push(
        ...evaluateDependentsOfUpstream(
          db,
          effects,
          ticketId,
          ticket.project_id,
          now,
          visited,
        ),
      );
      return actions;
    }

    // 默认策略：hold_and_ask（保持 waiting_deps、零轮询、去重推送 3 选 1 决策卡）
    const signature = computeAbnormalSignature(abnormalUpstreams);
    const sameAlreadyWaitingFix =
      prevBlocked?.waitingForFix === true && prevBlocked.signature === signature;
    const nextBlocked: TicketDependencyBlockedState = {
      abnormalUpstreams,
      waitingForFix: sameAlreadyWaitingFix,
      signature,
      updatedAt: now,
    };

    const demoted = ticket.status === "queued";
    db.prepare(
      `UPDATE scheduling_tickets
       SET status = 'waiting_deps',
           active_assignment_id = NULL,
           dependency_blocked_json = ?,
           updated_at = ?
       WHERE id = ?`,
    ).run(JSON.stringify(nextBlocked), now, ticketId);
    if (demoted) {
      db.prepare(
        `UPDATE scheduling_assignments
         SET status = 'stopped', ended_at = COALESCE(ended_at, ?),
             last_error = COALESCE(last_error, 'Demoted to waiting_deps due to blocked dependency')
         WHERE ticket_id = ? AND status = 'pending'`,
      ).run(now, ticketId);
      db.prepare(
        `DELETE FROM scheduling_effects WHERE kind = 'launch_assignment' AND effect_key = ?`,
      ).run(ticketId);
      actions.push({
        kind: "demoted_to_waiting_deps",
        ticketId,
        projectId: ticket.project_id,
      });
    }

    if (!sameAlreadyWaitingFix) {
      actions.push({
        kind: "needs_decision",
        ticketId,
        projectId: ticket.project_id,
        abnormalUpstreams,
      });
    }
    return actions;
  }

  // 没有异常上游了：若曾处于 blocked 状态，清除阻塞标记
  if (prevBlocked) {
    db.prepare(
      `UPDATE scheduling_tickets SET dependency_blocked_json = NULL, updated_at = ? WHERE id = ?`,
    ).run(now, ticketId);
    actions.push({
      kind: "cleared_block",
      ticketId,
      projectId: ticket.project_id,
    });
  }

  // 仍有活跃未满足前置：确保处于 waiting_deps 且不占用 EffectsQueue
  if (hasPendingEdge) {
    if (ticket.status === "queued") {
      db.prepare(
        `UPDATE scheduling_tickets
         SET status = 'waiting_deps', active_assignment_id = NULL, updated_at = ?
         WHERE id = ?`,
      ).run(now, ticketId);
      db.prepare(
        `UPDATE scheduling_assignments
         SET status = 'stopped', ended_at = COALESCE(ended_at, ?),
             last_error = COALESCE(last_error, 'Demoted to waiting_deps while waiting for dependency')
         WHERE ticket_id = ? AND status = 'pending'`,
      ).run(now, ticketId);
      db.prepare(
        `DELETE FROM scheduling_effects WHERE kind = 'launch_assignment' AND effect_key = ?`,
      ).run(ticketId);
      actions.push({
        kind: "demoted_to_waiting_deps",
        ticketId,
        projectId: ticket.project_id,
      });
    }
    return actions;
  }

  // 所有显式边均已满足：若开启 drain_writes 动态排空屏障且未超过最大顺延次数，则实时重扫新写工单
  const currentDeferCount = ticket.drain_defer_count ?? 0;
  if (
    spec.barrier === "drain_writes" &&
    currentDeferCount < spec.maxDrainDefers
  ) {
    const existingEdgeIds = new Set(edges.map((e) => e.dependsOnTicketId));
    existingEdgeIds.add(ticketId);
    const activeCandidates = findActiveBarrierTargets(
      db,
      ticket.project_id,
      spec.barrierScope,
      existingEdgeIds,
    );
    const addedIds: string[] = [];
    for (const candidateId of activeCandidates) {
      const check = validateNewDependencyEdges(db, {
        projectId: ticket.project_id,
        ticketId,
        dependsOnIds: [candidateId],
      });
      if (check.valid) {
        addedIds.push(candidateId);
      }
    }
    if (addedIds.length > 0) {
      upsertDependencyEdges(db, ticketId, addedIds, spec, now);
      const nextDeferCount = currentDeferCount + 1;
      db.prepare(
        `UPDATE scheduling_tickets
         SET status = 'waiting_deps',
             active_assignment_id = NULL,
             drain_defer_count = ?,
             updated_at = ?
         WHERE id = ?`,
      ).run(nextDeferCount, now, ticketId);
      db.prepare(
        `DELETE FROM scheduling_effects WHERE kind = 'launch_assignment' AND effect_key = ?`,
      ).run(ticketId);
      actions.push({
        kind: "drain_deferred",
        ticketId,
        projectId: ticket.project_id,
        addedUpstreamIds: addedIds,
        drainDeferCount: nextDeferCount,
      });
      return actions;
    }
  }

  // 全部前置满足且无新增 drain 阻塞：若为 waiting_deps，原子释放为 queued 并创建首个 pending assignment
  if (ticket.status === "waiting_deps") {
    const maxRow = db
      .prepare(
        `SELECT COALESCE(MAX(attempt_no), 0) AS max_attempt
         FROM scheduling_assignments WHERE ticket_id = ?`,
      )
      .get(ticketId) as { max_attempt: number };
    const assignmentId = shortId("asg");
    db.prepare(
      `INSERT INTO scheduling_assignments (
         id, ticket_id, attempt_no, role, provider_id, model_id, status, created_at
       ) VALUES (?, ?, ?, 'worker', ?, ?, 'pending', ?)`,
    ).run(
      assignmentId,
      ticketId,
      maxRow.max_attempt + 1,
      ticket.provider_id,
      ticket.model_id,
      now,
    );
    db.prepare(
      `UPDATE scheduling_tickets
       SET status = 'queued', active_assignment_id = ?, dependency_blocked_json = NULL, updated_at = ?
       WHERE id = ?`,
    ).run(assignmentId, now, ticketId);
    effects.enqueue("launch_assignment", ticketId, {
      projectId: ticket.project_id,
      ticketId,
      assignmentId,
      priorityHuman: false,
    });
    actions.push({
      kind: "released_to_queued",
      ticketId,
      projectId: ticket.project_id,
      assignmentId,
    });
  }

  return actions;
}

/** 根据上游状态变更查找并评估全部直接下游工单（含 drain_writes 屏障监听单） */
export function evaluateDependentsOfUpstream(
  db: Database.Database,
  effects: EffectsQueue,
  upstreamTicketId: string,
  projectId: string,
  now = Date.now(),
  visited: Set<string> = new Set(),
): DependencyEvalAction[] {
  const dependentRows = db
    .prepare(
      `SELECT DISTINCT d.ticket_id
       FROM scheduling_ticket_dependencies d
       JOIN scheduling_tickets t ON t.id = d.ticket_id
       WHERE d.depends_on_ticket_id = ?
         AND t.archived_at IS NULL
         AND t.ended_at IS NULL
         AND t.status IN ('waiting_deps', 'queued')`,
    )
    .all(upstreamTicketId) as Array<{ ticket_id: string }>;

  const drainRows = db
    .prepare(
      `SELECT id, dependency_spec_json
       FROM scheduling_tickets
       WHERE project_id = ?
         AND archived_at IS NULL
         AND ended_at IS NULL
         AND status = 'waiting_deps'
         AND dependency_spec_json IS NOT NULL`,
    )
    .all(projectId) as Array<{ id: string; dependency_spec_json: string }>;

  const candidateIds = new Set<string>(dependentRows.map((r) => r.ticket_id));
  for (const r of drainRows) {
    if (r.id === upstreamTicketId) continue;
    const spec = parseDependencySpec(r.dependency_spec_json);
    if (spec.barrier === "drain_writes") {
      candidateIds.add(r.id);
    }
  }

  const actions: DependencyEvalAction[] = [];
  for (const depTicketId of candidateIds) {
    actions.push(
      ...evaluateTicketDependencies(db, effects, depTicketId, now, visited),
    );
  }
  return actions;
}

/** 扫描并评估所有处于 waiting_deps 的工单（启动恢复时使用） */
export function evaluateAllWaitingDeps(
  db: Database.Database,
  effects: EffectsQueue,
  projectId?: string,
  now = Date.now(),
): DependencyEvalAction[] {
  const rows = (
    projectId
      ? db
          .prepare(
            `SELECT id FROM scheduling_tickets
             WHERE project_id = ? AND status = 'waiting_deps'
               AND archived_at IS NULL AND ended_at IS NULL
             ORDER BY created_at ASC`,
          )
          .all(projectId)
      : db
          .prepare(
            `SELECT id FROM scheduling_tickets
             WHERE status = 'waiting_deps'
               AND archived_at IS NULL AND ended_at IS NULL
             ORDER BY created_at ASC`,
          )
          .all()
  ) as Array<{ id: string }>;

  const actions: DependencyEvalAction[] = [];
  for (const r of rows) {
    actions.push(...evaluateTicketDependencies(db, effects, r.id, now));
  }
  return actions;
}
