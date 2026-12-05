import crypto from "node:crypto";
import type Database from "better-sqlite3";
import {
  LockScopeSchema,
  LockWaitStatusSchema,
  TaskPrioritySchema,
  type LockScope,
  type LockWaitQueueItem,
  type ResourceLock,
  type TaskPriority,
} from "@gamestudio/protocol";
import type { ServerConfig } from "../config.js";
import {
  ServiceError,
  assertFound,
  ensureRowExists,
  parseJson,
  runSqliteWrite,
} from "./json-helpers.js";
import { TERMINAL_RUN_STATUSES } from "./task-service.js";

const TASK_PRIORITY_RANK: Readonly<Record<TaskPriority, number>> = {
  p0: 0,
  p1: 1,
  p2: 2,
  p3: 3,
};

export interface ParsedLockKey {
  runnerId: string;
  scope: LockScope;
  projectId: string | null;
  resourceName: string;
}

export type LockPriorityInput =
  | TaskPriority
  | number
  | {
      projectPriority?: number;
      taskPriority?: TaskPriority;
    };

export interface AcquireLockRequest {
  runnerId: string;
  projectId: string;
  taskId: string;
  runId: string;
  scope: LockScope;
  resourceName: string;
  reason?: string;
  priority?: LockPriorityInput;
  projectPriority?: number;
  taskPriority?: TaskPriority;
  nowMs?: number;
}

export type AcquireLockResult =
  | {
      status: "acquired";
      lockKey: string;
      leaseToken: string;
      leaseExpiresAt: number;
    }
  | {
      status: "queued";
      lockKey: string;
      ticketId: string;
      position: number;
    };

export interface ReleasedGrant {
  lockKey: string;
  runnerId: string;
  scope: LockScope;
  projectId: string;
  taskId: string;
  runId: string;
  ticketId: string;
  leaseToken: string;
  leaseExpiresAt: number;
}

export interface RevokedLockInfo {
  lockKey: string;
  runnerId: string;
  scope: LockScope;
  projectId: string | null;
  resourceName: string;
  runId: string;
  taskId: string;
  reason: string;
}

export interface LockSnapshot {
  locks: ResourceLock[];
  waitQueue: LockWaitQueueItem[];
}

export interface LockServiceOptions {
  config?: Pick<ServerConfig, "leaseSec" | "disconnectGraceSec">;
  leaseSec?: number;
  disconnectGraceSec?: number;
  onLockRevoked?: (revoked: RevokedLockInfo) => void;
}

interface ResourceLockRow {
  id: string;
  lock_key: string;
  runner_id: string;
  scope: string;
  project_id: string | null;
  resource_name: string;
  holder_run_id: string;
  holder_task_id: string;
  lease_token: string;
  lease_expires_at: number;
  acquired_at: number;
}

interface LockWaitQueueRow {
  id: string;
  lock_key: string;
  runner_id: string;
  project_id: string;
  task_id: string;
  run_id: string;
  project_priority: number;
  task_priority_rank: number;
  status: string;
  requested_at: number;
}

interface LockWaitCandidateRow extends LockWaitQueueRow {
  task_status: string;
  run_status: string;
}

function normalizeResourceName(scope: LockScope, rawName: string): string {
  const trimmed = rawName.trim();
  const prefix = `${scope}:`;
  const normalized = trimmed.startsWith(prefix)
    ? trimmed.slice(prefix.length).trim()
    : trimmed;

  if (!normalized) {
    throw new ServiceError(
      "Lock resourceName must be a non-empty string",
      400,
      "INVALID_RESOURCE_NAME",
    );
  }
  return normalized;
}

function validateScope(scope: unknown): LockScope {
  const parsed = LockScopeSchema.safeParse(scope);
  if (!parsed.success) {
    throw new ServiceError(
      `Invalid lock scope '${String(scope)}'`,
      400,
      "INVALID_LOCK_SCOPE",
    );
  }
  return parsed.data;
}

/** 构造规范化的两级资源锁键名（项目级独占 / 主机级池化） */
export function buildLockKey(
  runnerId: string,
  scope: LockScope,
  resourceName: string,
  projectId?: string,
): string {
  const validScope = validateScope(scope);
  const cleanRunnerId = runnerId.trim();
  if (!cleanRunnerId) {
    throw new ServiceError(
      "runnerId must be a non-empty string",
      400,
      "INVALID_RUNNER_ID",
    );
  }

  const normalizedResource = normalizeResourceName(validScope, resourceName);

  if (validScope === "project") {
    const cleanProjectId = projectId?.trim();
    if (!cleanProjectId) {
      throw new ServiceError(
        "projectId is required for project-scoped lock",
        400,
        "MISSING_PROJECT_ID",
      );
    }
    return `runner:${cleanRunnerId}:project:${cleanProjectId}:${normalizedResource}`;
  }

  return `runner:${cleanRunnerId}:host:${normalizedResource}`;
}

/** 反解两级资源锁键名 */
export function parseLockKey(lockKey: string): ParsedLockKey {
  const parts = lockKey.split(":");
  if (parts[0] !== "runner" || !parts[1]) {
    throw new ServiceError(
      `Invalid lockKey '${lockKey}'`,
      400,
      "INVALID_LOCK_KEY",
    );
  }

  const runnerId = parts[1];
  if (parts[2] === "project" && parts.length >= 5 && parts[3]) {
    const resourceName = parts.slice(4).join(":");
    if (resourceName) {
      return {
        runnerId,
        scope: "project",
        projectId: parts[3],
        resourceName,
      };
    }
  }

  if (parts[2] === "host" && parts.length >= 4) {
    const resourceName = parts.slice(3).join(":");
    if (resourceName) {
      return {
        runnerId,
        scope: "host",
        projectId: null,
        resourceName,
      };
    }
  }

  throw new ServiceError(
    `Invalid lockKey '${lockKey}'`,
    400,
    "INVALID_LOCK_KEY",
  );
}

function mapResourceLockRow(row: ResourceLockRow): ResourceLock {
  return {
    id: row.id,
    lockKey: row.lock_key,
    runnerId: row.runner_id,
    scope: LockScopeSchema.parse(row.scope),
    projectId: row.project_id,
    resourceName: row.resource_name,
    holderRunId: row.holder_run_id,
    holderTaskId: row.holder_task_id,
    leaseToken: row.lease_token,
    leaseExpiresAt: row.lease_expires_at,
    acquiredAt: row.acquired_at,
  };
}

function mapLockWaitQueueRow(row: LockWaitQueueRow): LockWaitQueueItem {
  return {
    id: row.id,
    lockKey: row.lock_key,
    runnerId: row.runner_id,
    projectId: row.project_id,
    taskId: row.task_id,
    runId: row.run_id,
    projectPriority: row.project_priority,
    taskPriorityRank: row.task_priority_rank,
    status: LockWaitStatusSchema.parse(row.status),
    requestedAt: row.requested_at,
  };
}

function assertFiniteTimestamp(ts: number, fieldName: string): number {
  if (!Number.isFinite(ts)) {
    throw new ServiceError(
      `${fieldName} must be a finite timestamp`,
      400,
      "INVALID_TIMESTAMP",
    );
  }
  return Math.trunc(ts);
}

/** 两级资源锁（项目级独占 + 主机级池化）、300s 租约续期、90s 掉线宽限回收与优先级等待队列引擎 */
export class LockService {
  private readonly leaseSec: number;
  private readonly disconnectGraceSec: number;
  private readonly onLockRevoked?: LockServiceOptions["onLockRevoked"];
  private readonly disconnectedAtByRunner = new Map<string, number>();

  constructor(
    private readonly db: Database.Database,
    options: LockServiceOptions = {},
  ) {
    this.leaseSec = options.leaseSec ?? options.config?.leaseSec ?? 300;
    this.disconnectGraceSec =
      options.disconnectGraceSec ?? options.config?.disconnectGraceSec ?? 90;
    this.onLockRevoked = options.onLockRevoked;

    if (!Number.isFinite(this.leaseSec) || this.leaseSec <= 0) {
      throw new ServiceError(
        "leaseSec must be a positive number",
        400,
        "INVALID_LOCK_CONFIG",
      );
    }
    if (!Number.isFinite(this.disconnectGraceSec) || this.disconnectGraceSec < 0) {
      throw new ServiceError(
        "disconnectGraceSec must be a non-negative number",
        400,
        "INVALID_LOCK_CONFIG",
      );
    }
  }

  /**
   * 原子申请资源锁：
   * - 同 Run 重复申请已持有的锁时，幂等刷新并返回现有 leaseToken（不重复占用池容量）
   * - 同 Run 已在等待队列中时，幂等返回现有 ticketId 与当前优先级排队位次
   * - 有剩余容量且无有效等待者抢先时立即授予租约；否则按项目/任务优先级写入 lock_wait_queue
   */
  acquireLock(req: AcquireLockRequest): AcquireLockResult {
    const scope = validateScope(req.scope);
    const lockKey = buildLockKey(
      req.runnerId,
      scope,
      req.resourceName,
      req.projectId,
    );
    const parsedKey = parseLockKey(lockKey);
    const nowMs = assertFiniteTimestamp(req.nowMs ?? Date.now(), "nowMs");
    const leaseExpiresAt = nowMs + this.leaseSec * 1000;

    return this.db.transaction((): AcquireLockResult => {
      const runnerRow = assertFound(
        this.db
          .prepare("SELECT id, resource_pools_json FROM runners WHERE id = ? LIMIT 1")
          .get(parsedKey.runnerId) as
          | { id: string; resource_pools_json: string }
          | undefined,
        `Runner '${parsedKey.runnerId}' not found`,
        "RUNNER_NOT_FOUND",
      );

      const projectRow = assertFound(
        this.db
          .prepare("SELECT id, priority FROM projects WHERE id = ? LIMIT 1")
          .get(req.projectId) as { id: string; priority: number } | undefined,
        `Project '${req.projectId}' not found`,
        "PROJECT_NOT_FOUND",
      );

      const taskRow = assertFound(
        this.db
          .prepare("SELECT id, project_id, priority FROM tasks WHERE id = ? LIMIT 1")
          .get(req.taskId) as
          | { id: string; project_id: string; priority: string }
          | undefined,
        `Task '${req.taskId}' not found`,
        "TASK_NOT_FOUND",
      );
      if (taskRow.project_id !== req.projectId) {
        throw new ServiceError(
          `Task '${req.taskId}' does not belong to project '${req.projectId}'`,
          403,
          "CROSS_PROJECT_FORBIDDEN",
        );
      }

      const runRow = assertFound(
        this.db
          .prepare(
            "SELECT id, project_id, task_id, status FROM task_runs WHERE id = ? LIMIT 1",
          )
          .get(req.runId) as
          | { id: string; project_id: string; task_id: string; status: string }
          | undefined,
        `Task run '${req.runId}' not found`,
        "RUN_NOT_FOUND",
      );
      if (runRow.project_id !== req.projectId) {
        throw new ServiceError(
          `Task run '${req.runId}' does not belong to project '${req.projectId}'`,
          403,
          "CROSS_PROJECT_FORBIDDEN",
        );
      }
      if (runRow.task_id !== req.taskId) {
        throw new ServiceError(
          `Task run '${req.runId}' does not belong to task '${req.taskId}'`,
          400,
          "RUN_TASK_MISMATCH",
        );
      }
      if (TERMINAL_RUN_STATUSES.has(runRow.status as never)) {
        throw new ServiceError(
          `Task run '${req.runId}' is already in terminal status '${runRow.status}'`,
          409,
          "RUN_ALREADY_TERMINAL",
        );
      }

      // Idempotency #1: same runId already holds this lockKey
      const existingLock = this.db
        .prepare(
          "SELECT id, lease_token FROM resource_locks WHERE lock_key = ? AND holder_run_id = ? LIMIT 1",
        )
        .get(lockKey, req.runId) as { id: string; lease_token: string } | undefined;

      if (existingLock) {
        this.db
          .prepare("UPDATE resource_locks SET lease_expires_at = ? WHERE id = ?")
          .run(leaseExpiresAt, existingLock.id);

        return {
          status: "acquired",
          lockKey,
          leaseToken: existingLock.lease_token,
          leaseExpiresAt,
        };
      }

      // Idempotency #2: same runId is already waiting on this lockKey
      const existingTicket = this.db
        .prepare(
          "SELECT id FROM lock_wait_queue WHERE lock_key = ? AND run_id = ? AND status = 'waiting' LIMIT 1",
        )
        .get(lockKey, req.runId) as { id: string } | undefined;

      if (existingTicket) {
        return {
          status: "queued",
          lockKey,
          ticketId: existingTicket.id,
          position: this.computeQueuePosition(lockKey, existingTicket.id),
        };
      }

      const capacity = this.resolveCapacity(
        scope,
        parsedKey.resourceName,
        runnerRow.resource_pools_json,
      );
      const activeCount = this.countActiveHolders(lockKey);
      const liveWaitingCount = this.countLiveWaiters(lockKey);

      if (activeCount < capacity && liveWaitingCount === 0) {
        const leaseToken = crypto.randomUUID();
        this.insertResourceLock({
          lockKey,
          runnerId: parsedKey.runnerId,
          scope,
          projectId: scope === "project" ? req.projectId : null,
          resourceName: parsedKey.resourceName,
          holderRunId: req.runId,
          holderTaskId: req.taskId,
          leaseToken,
          leaseExpiresAt,
          acquiredAt: nowMs,
        });

        return {
          status: "acquired",
          lockKey,
          leaseToken,
          leaseExpiresAt,
        };
      }

      const { projectPriority, taskPriorityRank } = this.resolvePriorities(
        req,
        projectRow.priority,
        taskRow.priority,
      );
      const ticketId = crypto.randomUUID();
      runSqliteWrite(() => {
        this.db
          .prepare(
            `INSERT INTO lock_wait_queue (
               id, lock_key, runner_id, project_id, task_id, run_id,
               project_priority, task_priority_rank, status, requested_at
             )
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'waiting', ?)`,
          )
          .run(
            ticketId,
            lockKey,
            parsedKey.runnerId,
            req.projectId,
            req.taskId,
            req.runId,
            projectPriority,
            taskPriorityRank,
            nowMs,
          );
      });

      return {
        status: "queued",
        lockKey,
        ticketId,
        position: this.computeQueuePosition(lockKey, ticketId),
      };
    })();
  }

  /** 持锁 Run 显式释放指定锁，立即按优先级队列顺序授予下一位等待者 */
  releaseLock(
    lockKey: string,
    runId: string,
    leaseToken?: string,
    nowMs = Date.now(),
  ): ReleasedGrant[] {
    parseLockKey(lockKey);
    const ts = assertFiniteTimestamp(nowMs, "nowMs");

    return this.db.transaction((): ReleasedGrant[] => {
      const lockRow = assertFound(
        this.db
          .prepare(
            "SELECT * FROM resource_locks WHERE lock_key = ? AND holder_run_id = ? LIMIT 1",
          )
          .get(lockKey, runId) as ResourceLockRow | undefined,
        `Run '${runId}' does not hold lock '${lockKey}'`,
        "LOCK_NOT_HELD",
      );

      if (leaseToken !== undefined && lockRow.lease_token !== leaseToken) {
        throw new ServiceError(
          `Invalid leaseToken for lock '${lockKey}'`,
          403,
          "INVALID_LEASE_TOKEN",
        );
      }

      this.db.prepare("DELETE FROM resource_locks WHERE id = ?").run(lockRow.id);
      return this.promoteWaitersForLockKey(lockKey, ts);
    })();
  }

  /** 释放指定 Run 持有的全部资源锁并取消其尚未获批的排队条目，同时唤醒后续等待者 */
  releaseLocksForRun(runId: string, nowMs = Date.now()): ReleasedGrant[] {
    const ts = assertFiniteTimestamp(nowMs, "nowMs");

    return this.db.transaction((): ReleasedGrant[] => {
      this.db
        .prepare(
          "UPDATE lock_wait_queue SET status = 'cancelled' WHERE run_id = ? AND status = 'waiting'",
        )
        .run(runId);

      const heldRows = this.db
        .prepare(
          "SELECT id, lock_key FROM resource_locks WHERE holder_run_id = ? ORDER BY acquired_at ASC, id ASC",
        )
        .all(runId) as Array<{ id: string; lock_key: string }>;

      if (heldRows.length === 0) {
        return [];
      }

      this.db
        .prepare("DELETE FROM resource_locks WHERE holder_run_id = ?")
        .run(runId);

      const affectedKeys = [...new Set(heldRows.map((row) => row.lock_key))];
      const grants: ReleasedGrant[] = [];
      for (const lockKey of affectedKeys) {
        grants.push(...this.promoteWaitersForLockKey(lockKey, ts));
      }
      return grants;
    })();
  }

  /** 根据 Runner 心跳上报的活跃 Run 列表批量续期 300s 租约，并清除失联宽限标记 */
  renewLeasesForRunner(
    runnerId: string,
    activeRunIds: string[],
    nowMs = Date.now(),
  ): number {
    ensureRowExists(
      this.db,
      "runners",
      runnerId,
      `Runner '${runnerId}' not found`,
      "RUNNER_NOT_FOUND",
    );
    const ts = assertFiniteTimestamp(nowMs, "nowMs");

    const uniqueRunIds = [...new Set(activeRunIds)].filter((id) => id.length > 0);
    if (uniqueRunIds.length === 0) {
      this.disconnectedAtByRunner.delete(runnerId);
      return 0;
    }

    const newExpiresAt = ts + this.leaseSec * 1000;
    const placeholders = uniqueRunIds.map(() => "?").join(", ");
    const result = this.db
      .prepare(
        `UPDATE resource_locks
         SET lease_expires_at = ?
         WHERE runner_id = ?
           AND holder_run_id IN (${placeholders})`,
      )
      .run(newExpiresAt, runnerId, ...uniqueRunIds);

    this.disconnectedAtByRunner.delete(runnerId);
    return result.changes;
  }

  /** 管理员强制清空指定锁上的全部持有租约，并立即按优先级唤醒队列中的下一批等待者 */
  forceReleaseLock(
    lockKey: string,
    adminReason?: string,
    nowMs = Date.now(),
  ): ReleasedGrant[] {
    parseLockKey(lockKey);
    const ts = assertFiniteTimestamp(nowMs, "nowMs");
    const reason = adminReason?.trim() || "Force-released by administrator";

    const { revoked, grants } = this.db.transaction(() => {
      const heldRows = this.db
        .prepare(
          "SELECT * FROM resource_locks WHERE lock_key = ? ORDER BY acquired_at ASC, id ASC",
        )
        .all(lockKey) as ResourceLockRow[];

      if (heldRows.length > 0) {
        this.db
          .prepare("DELETE FROM resource_locks WHERE lock_key = ?")
          .run(lockKey);
      }

      const revokedList: RevokedLockInfo[] = heldRows.map((row) => ({
        lockKey: row.lock_key,
        runnerId: row.runner_id,
        scope: LockScopeSchema.parse(row.scope),
        projectId: row.project_id,
        resourceName: row.resource_name,
        runId: row.holder_run_id,
        taskId: row.holder_task_id,
        reason,
      }));

      const promoted = this.promoteWaitersForLockKey(lockKey, ts);
      return { revoked: revokedList, grants: promoted };
    })();

    for (const info of revoked) {
      this.onLockRevoked?.(info);
    }

    return grants;
  }

  /** 记录 Runner 失联起始时刻（保持首报失联时间，直至心跳恢复才清除） */
  handleRunnerDisconnect(
    runnerId: string,
    disconnectedAtMs = Date.now(),
  ): void {
    ensureRowExists(
      this.db,
      "runners",
      runnerId,
      `Runner '${runnerId}' not found`,
      "RUNNER_NOT_FOUND",
    );
    const ts = assertFiniteTimestamp(disconnectedAtMs, "disconnectedAtMs");
    if (!this.disconnectedAtByRunner.has(runnerId)) {
      this.disconnectedAtByRunner.set(runnerId, ts);
    }
  }

  /** Runner 重新连入注册时立即清除失联宽限计时器，避免首轮心跳前误回收已持锁 */
  handleRunnerReconnect(runnerId: string): void {
    this.disconnectedAtByRunner.delete(runnerId);
  }

  /** 扫描并回收已超 300s 租约或超过 90s 掉线宽限期的锁，并将释放容量按优先级授给等待队列 */
  reclaimExpiredLeases(nowMs = Date.now()): ReleasedGrant[] {
    const ts = assertFiniteTimestamp(nowMs, "nowMs");
    const graceMs = this.disconnectGraceSec * 1000;

    const { revoked, grants, expiredDisconnectRunners } = this.db.transaction(() => {
      const allLocks = this.db
        .prepare("SELECT * FROM resource_locks ORDER BY acquired_at ASC, id ASC")
        .all() as ResourceLockRow[];

      const revokedList: RevokedLockInfo[] = [];
      const affectedKeys = new Set<string>();
      const deleteStmt = this.db.prepare("DELETE FROM resource_locks WHERE id = ?");

      for (const row of allLocks) {
        const leaseExpired = row.lease_expires_at <= ts;
        const disconnectedAt = this.disconnectedAtByRunner.get(row.runner_id);
        const disconnectExpired =
          disconnectedAt !== undefined &&
          row.acquired_at <= disconnectedAt &&
          ts >= disconnectedAt + graceMs;

        if (!leaseExpired && !disconnectExpired) {
          continue;
        }

        deleteStmt.run(row.id);
        affectedKeys.add(row.lock_key);
        revokedList.push({
          lockKey: row.lock_key,
          runnerId: row.runner_id,
          scope: LockScopeSchema.parse(row.scope),
          projectId: row.project_id,
          resourceName: row.resource_name,
          runId: row.holder_run_id,
          taskId: row.holder_task_id,
          reason: disconnectExpired
            ? "Runner disconnected beyond grace period"
            : "Lock lease expired",
        });
      }

      const promoted: ReleasedGrant[] = [];
      for (const lockKey of affectedKeys) {
        promoted.push(...this.promoteWaitersForLockKey(lockKey, ts));
      }

      const expiredRunnerIds: string[] = [];
      for (const [runnerId, disconnectedAt] of this.disconnectedAtByRunner) {
        if (ts >= disconnectedAt + graceMs) {
          expiredRunnerIds.push(runnerId);
        }
      }

      return {
        revoked: revokedList,
        grants: promoted,
        expiredDisconnectRunners: expiredRunnerIds,
      };
    })();

    for (const runnerId of expiredDisconnectRunners) {
      this.disconnectedAtByRunner.delete(runnerId);
    }

    for (const info of revoked) {
      this.onLockRevoked?.(info);
    }

    return grants;
  }

  /** 查询当前全部（或指定 Runner 上）活跃资源锁及等待队列快照 */
  listActiveLocksAndQueue(runnerId?: string): LockSnapshot {
    const lockRows = (runnerId
      ? this.db
          .prepare(
            "SELECT * FROM resource_locks WHERE runner_id = ? ORDER BY acquired_at ASC, id ASC",
          )
          .all(runnerId)
      : this.db
          .prepare("SELECT * FROM resource_locks ORDER BY acquired_at ASC, id ASC")
          .all()) as ResourceLockRow[];

    const queueRows = (runnerId
      ? this.db
          .prepare(
            `SELECT * FROM lock_wait_queue
             WHERE runner_id = ? AND status = 'waiting'
             ORDER BY lock_key ASC, project_priority DESC, task_priority_rank ASC, requested_at ASC, rowid ASC`,
          )
          .all(runnerId)
      : this.db
          .prepare(
            `SELECT * FROM lock_wait_queue
             WHERE status = 'waiting'
             ORDER BY lock_key ASC, project_priority DESC, task_priority_rank ASC, requested_at ASC, rowid ASC`,
          )
          .all()) as LockWaitQueueRow[];

    return {
      locks: lockRows.map(mapResourceLockRow),
      waitQueue: queueRows.map(mapLockWaitQueueRow),
    };
  }

  private resolveCapacity(
    scope: LockScope,
    resourceName: string,
    resourcePoolsJson: string,
  ): number {
    if (scope === "project") {
      return 1;
    }
    const pools = parseJson<Record<string, number>>(resourcePoolsJson, {});
    const rawCap = pools[`host:${resourceName}`] ?? pools[resourceName];
    if (typeof rawCap === "number" && Number.isFinite(rawCap)) {
      return Math.max(0, Math.trunc(rawCap));
    }
    return 1;
  }

  private resolvePriorities(
    req: AcquireLockRequest,
    defaultProjectPriority: number,
    defaultTaskPriority: string,
  ): { projectPriority: number; taskPriorityRank: number } {
    let projectPriority = defaultProjectPriority;
    let taskPriority = TaskPrioritySchema.parse(defaultTaskPriority);

    if (req.projectPriority !== undefined) {
      projectPriority = req.projectPriority;
    }
    if (req.taskPriority !== undefined) {
      taskPriority = TaskPrioritySchema.parse(req.taskPriority);
    }

    if (req.priority !== undefined) {
      if (typeof req.priority === "number") {
        projectPriority = req.priority;
      } else if (typeof req.priority === "string") {
        taskPriority = TaskPrioritySchema.parse(req.priority);
      } else {
        if (req.priority.projectPriority !== undefined) {
          projectPriority = req.priority.projectPriority;
        }
        if (req.priority.taskPriority !== undefined) {
          taskPriority = TaskPrioritySchema.parse(req.priority.taskPriority);
        }
      }
    }

    if (!Number.isFinite(projectPriority)) {
      throw new ServiceError(
        "projectPriority must be a finite number",
        400,
        "INVALID_PRIORITY",
      );
    }

    return {
      projectPriority: Math.trunc(projectPriority),
      taskPriorityRank: TASK_PRIORITY_RANK[taskPriority],
    };
  }

  private countActiveHolders(lockKey: string): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS count FROM resource_locks WHERE lock_key = ?")
      .get(lockKey) as { count: number };
    return row.count;
  }

  private countLiveWaiters(lockKey: string): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM lock_wait_queue q
         INNER JOIN tasks t ON t.id = q.task_id
         INNER JOIN task_runs r ON r.id = q.run_id
         WHERE q.lock_key = ?
           AND q.status = 'waiting'
           AND t.status NOT IN ('done', 'cancelled')
           AND r.status NOT IN ('succeeded', 'failed', 'cancelled', 'lost')`,
      )
      .get(lockKey) as { count: number };
    return row.count;
  }

  private computeQueuePosition(lockKey: string, ticketId: string): number {
    const rows = this.db
      .prepare(
        `SELECT id FROM lock_wait_queue
         WHERE lock_key = ? AND status = 'waiting'
         ORDER BY project_priority DESC, task_priority_rank ASC, requested_at ASC, rowid ASC`,
      )
      .all(lockKey) as Array<{ id: string }>;

    const index = rows.findIndex((row) => row.id === ticketId);
    return index >= 0 ? index + 1 : rows.length + 1;
  }

  private promoteWaitersForLockKey(
    lockKey: string,
    nowMs: number,
  ): ReleasedGrant[] {
    const parsedKey = parseLockKey(lockKey);
    const runnerRow = this.db
      .prepare("SELECT resource_pools_json FROM runners WHERE id = ? LIMIT 1")
      .get(parsedKey.runnerId) as { resource_pools_json: string } | undefined;

    if (!runnerRow) {
      return [];
    }

    const capacity = this.resolveCapacity(
      parsedKey.scope,
      parsedKey.resourceName,
      runnerRow.resource_pools_json,
    );
    const activeCount = this.countActiveHolders(lockKey);
    const availableSlots = capacity - activeCount;
    if (availableSlots <= 0) {
      return [];
    }

    const candidates = this.db
      .prepare(
        `SELECT q.*, t.status AS task_status, r.status AS run_status
         FROM lock_wait_queue q
         INNER JOIN tasks t ON t.id = q.task_id
         INNER JOIN task_runs r ON r.id = q.run_id
         WHERE q.lock_key = ? AND q.status = 'waiting'
         ORDER BY q.project_priority DESC, q.task_priority_rank ASC, q.requested_at ASC, q.rowid ASC`,
      )
      .all(lockKey) as LockWaitCandidateRow[];

    const grants: ReleasedGrant[] = [];
    const leaseExpiresAt = nowMs + this.leaseSec * 1000;
    const cancelQueueStmt = this.db.prepare(
      "UPDATE lock_wait_queue SET status = 'cancelled' WHERE id = ?",
    );
    const grantQueueStmt = this.db.prepare(
      "UPDATE lock_wait_queue SET status = 'granted' WHERE id = ?",
    );
    const hasHolderStmt = this.db.prepare(
      "SELECT 1 FROM resource_locks WHERE lock_key = ? AND holder_run_id = ? LIMIT 1",
    );

    for (const candidate of candidates) {
      if (grants.length >= availableSlots) {
        break;
      }

      if (
        TERMINAL_RUN_STATUSES.has(candidate.run_status as never) ||
        candidate.task_status === "done" ||
        candidate.task_status === "cancelled"
      ) {
        cancelQueueStmt.run(candidate.id);
        continue;
      }

      if (hasHolderStmt.get(lockKey, candidate.run_id)) {
        grantQueueStmt.run(candidate.id);
        continue;
      }

      const leaseToken = crypto.randomUUID();

      runSqliteWrite(() => {
        this.insertResourceLock({
          lockKey,
          runnerId: parsedKey.runnerId,
          scope: parsedKey.scope,
          projectId: parsedKey.scope === "project" ? candidate.project_id : null,
          resourceName: parsedKey.resourceName,
          holderRunId: candidate.run_id,
          holderTaskId: candidate.task_id,
          leaseToken,
          leaseExpiresAt,
          acquiredAt: nowMs,
        });
        grantQueueStmt.run(candidate.id);
      });

      grants.push({
        lockKey,
        runnerId: parsedKey.runnerId,
        scope: parsedKey.scope,
        projectId: candidate.project_id,
        taskId: candidate.task_id,
        runId: candidate.run_id,
        ticketId: candidate.id,
        leaseToken,
        leaseExpiresAt,
      });
    }

    return grants;
  }

  private insertResourceLock(params: {
    lockKey: string;
    runnerId: string;
    scope: LockScope;
    projectId: string | null;
    resourceName: string;
    holderRunId: string;
    holderTaskId: string;
    leaseToken: string;
    leaseExpiresAt: number;
    acquiredAt: number;
  }): void {
    const lockId = crypto.randomUUID();
    runSqliteWrite(() => {
      this.db
        .prepare(
          `INSERT INTO resource_locks (
             id, lock_key, runner_id, scope, project_id, resource_name,
             holder_run_id, holder_task_id, lease_token, lease_expires_at, acquired_at
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          lockId,
          params.lockKey,
          params.runnerId,
          params.scope,
          params.projectId,
          params.resourceName,
          params.holderRunId,
          params.holderTaskId,
          params.leaseToken,
          params.leaseExpiresAt,
          params.acquiredAt,
        );
    });
  }
}
