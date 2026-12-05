import crypto from "node:crypto";
import type Database from "better-sqlite3";
import {
  TaskDependencyConditionSchema,
  TaskStatusSchema,
  assertTaskTransition,
  type TaskDependency,
  type TaskDependencyCondition,
  type TaskStatus,
} from "@gamestudio/protocol";
import {
  ServiceError,
  assertFound,
  ensureRowExists,
  parseWithSchema,
  runSqliteWrite,
} from "./json-helpers.js";

export type EpicRollupAction = "none" | "auto_done" | "create_final_gate";

export interface EpicRollupResult {
  action: EpicRollupAction;
  childIds: string[];
}

interface TaskDagNodeRow {
  id: string;
  project_id: string;
  status: string;
  active_run_id: string | null;
  require_final_gate: number;
}

interface DependencyEdgeRow {
  task_id: string;
  depends_on_task_id: string;
}

interface StoredDependencyRow {
  id: string;
  project_id: string;
  task_id: string;
  depends_on_task_id: string;
  condition: string;
}

interface DependencyCheckRow {
  task_id: string;
  condition: string;
  upstream_status: string;
  artifact_count: number;
}

interface ChildTaskStatusRow {
  id: string;
  status: string;
}

const DEPENDENCY_LOCKED_STATUSES = new Set<TaskStatus>([
  "queued",
  "in_progress",
  "blocked",
  "in_review",
  "changes_requested",
  "done",
  "cancelled",
]);

/** 判断单条上游依赖边是否已满足就绪条件 */
export function isDependencySatisfied(
  condition: TaskDependencyCondition,
  upstreamStatus: TaskStatus,
  artifactCount: number,
): boolean {
  if (condition === "done") {
    return upstreamStatus === "done";
  }
  return (
    upstreamStatus === "done" ||
    (upstreamStatus !== "cancelled" && artifactCount > 0)
  );
}

/** 任务 DAG 依赖图、DFS 环检测、就绪推进与 Epic 自动汇总引擎 */
export class DagService {
  constructor(private readonly db: Database.Database) {}

  addDependency(
    projectId: string,
    taskId: string,
    dependsOnTaskId: string,
    condition: TaskDependencyCondition = "done",
  ): TaskDependency {
    const parsedCondition = parseWithSchema(
      TaskDependencyConditionSchema,
      condition,
      "INVALID_DEPENDENCY_CONDITION",
    );

    ensureRowExists(
      this.db,
      "projects",
      projectId,
      `Project '${projectId}' not found`,
      "PROJECT_NOT_FOUND",
    );

    if (taskId === dependsOnTaskId) {
      throw new ServiceError(
        `Task '${taskId}' cannot depend on itself`,
        400,
        "CYCLIC_DEPENDENCY",
      );
    }

    const taskRow = this.requireTaskNode(taskId);
    const depRow = this.requireTaskNode(dependsOnTaskId);

    if (taskRow.project_id !== projectId || depRow.project_id !== projectId) {
      throw new ServiceError(
        `Cross-project dependency between '${taskId}' and '${dependsOnTaskId}' is forbidden`,
        400,
        "CROSS_PROJECT_DEPENDENCY",
      );
    }

    const taskStatus = TaskStatusSchema.parse(taskRow.status);
    if (DEPENDENCY_LOCKED_STATUSES.has(taskStatus)) {
      throw new ServiceError(
        `Cannot add dependency to task '${taskId}' in '${taskStatus}' status`,
        409,
        "INVALID_TASK_STATE",
      );
    }

    const depId = crypto.randomUUID();
    const depStatus = TaskStatusSchema.parse(depRow.status);

    this.db.transaction(() => {
      if (taskStatus === "ready") {
        const artifactCount =
          parsedCondition === "artifact_ready"
            ? (
                this.db
                  .prepare(
                    "SELECT COUNT(*) AS count FROM artifacts WHERE task_id = ?",
                  )
                  .get(dependsOnTaskId) as { count: number }
              ).count
            : 0;

        if (!isDependencySatisfied(parsedCondition, depStatus, artifactCount)) {
          throw new ServiceError(
            `Cannot add unsatisfied dependency '${dependsOnTaskId}' to task '${taskId}' in 'ready' status`,
            409,
            "INVALID_TASK_STATE",
          );
        }
      }

      const existingEdges = this.db
        .prepare(
          "SELECT task_id, depends_on_task_id FROM task_dependencies WHERE project_id = ?",
        )
        .all(projectId) as DependencyEdgeRow[];

      const upstreamMap = new Map<string, string[]>();
      for (const edge of existingEdges) {
        const list = upstreamMap.get(edge.task_id);
        if (list) {
          list.push(edge.depends_on_task_id);
        } else {
          upstreamMap.set(edge.task_id, [edge.depends_on_task_id]);
        }
      }

      if (this.hasUpstreamPath(upstreamMap, dependsOnTaskId, taskId)) {
        throw new ServiceError(
          `Adding dependency '${taskId}' -> '${dependsOnTaskId}' introduces a cycle`,
          400,
          "CYCLIC_DEPENDENCY",
        );
      }

      runSqliteWrite(
        () => {
          this.db
            .prepare(
              `INSERT INTO task_dependencies (id, project_id, task_id, depends_on_task_id, condition)
               VALUES (?, ?, ?, ?, ?)`,
            )
            .run(depId, projectId, taskId, dependsOnTaskId, parsedCondition);
        },
        {
          uniqueMessage: `Dependency '${taskId}' -> '${dependsOnTaskId}' already exists`,
          uniqueCode: "DEPENDENCY_ALREADY_EXISTS",
        },
      );
    })();

    return {
      id: depId,
      projectId,
      taskId,
      dependsOnTaskId,
      condition: parsedCondition,
    };
  }

  /** 按写入顺序返回指定项目的全部 DAG 依赖边 */
  listDependencies(projectId: string): TaskDependency[] {
    ensureRowExists(
      this.db,
      "projects",
      projectId,
      `Project '${projectId}' not found`,
      "PROJECT_NOT_FOUND",
    );

    const rows = this.db
      .prepare(
        `SELECT id, project_id, task_id, depends_on_task_id, condition
         FROM task_dependencies
         WHERE project_id = ?
         ORDER BY rowid ASC, id ASC`,
      )
      .all(projectId) as StoredDependencyRow[];

    return rows.map((row) => ({
      id: row.id,
      projectId: row.project_id,
      taskId: row.task_id,
      dependsOnTaskId: row.depends_on_task_id,
      condition: TaskDependencyConditionSchema.parse(row.condition),
    }));
  }

  /** 检查单任务的所有显式前置依赖是否已全部满足 */
  areDependenciesSatisfied(taskId: string): boolean {
    const rows = this.db
      .prepare(
        `SELECT td.task_id, td.condition, up.status AS upstream_status,
                (SELECT COUNT(*) FROM artifacts a WHERE a.task_id = up.id) AS artifact_count
         FROM task_dependencies td
         INNER JOIN tasks up ON up.id = td.depends_on_task_id
         WHERE td.task_id = ?`,
      )
      .all(taskId) as DependencyCheckRow[];

    for (const row of rows) {
      const cond = TaskDependencyConditionSchema.parse(row.condition);
      const upStatus = TaskStatusSchema.parse(row.upstream_status);
      if (!isDependencySatisfied(cond, upStatus, row.artifact_count)) {
        return false;
      }
    }
    return true;
  }

  /** 扫描项目内带前置依赖的 backlog 任务，前置全部满足时推进至 ready */
  evaluateReadyTasks(projectId: string): string[] {
    ensureRowExists(
      this.db,
      "projects",
      projectId,
      `Project '${projectId}' not found`,
      "PROJECT_NOT_FOUND",
    );

    return this.db.transaction((): string[] => {
      const rows = this.db
        .prepare(
          `SELECT td.task_id, td.condition, up.status AS upstream_status,
                  (SELECT COUNT(*) FROM artifacts a WHERE a.task_id = up.id) AS artifact_count
           FROM task_dependencies td
           INNER JOIN tasks t ON t.id = td.task_id
           INNER JOIN tasks up ON up.id = td.depends_on_task_id
           WHERE td.project_id = ? AND t.status = 'backlog'
           ORDER BY t.created_at ASC, td.task_id ASC`,
        )
        .all(projectId) as DependencyCheckRow[];

      const readiness = new Map<string, boolean>();
      const orderedIds: string[] = [];

      for (const row of rows) {
        if (!readiness.has(row.task_id)) {
          readiness.set(row.task_id, true);
          orderedIds.push(row.task_id);
        }
        if (!readiness.get(row.task_id)) {
          continue;
        }
        const cond = TaskDependencyConditionSchema.parse(row.condition);
        const upStatus = TaskStatusSchema.parse(row.upstream_status);
        if (!isDependencySatisfied(cond, upStatus, row.artifact_count)) {
          readiness.set(row.task_id, false);
        }
      }

      const promotedIds: string[] = [];
      const now = Date.now();
      const updateStmt = this.db.prepare(
        "UPDATE tasks SET status = 'ready', updated_at = ? WHERE id = ?",
      );

      for (const taskId of orderedIds) {
        if (readiness.get(taskId)) {
          assertTaskTransition("backlog", "ready");
          updateStmt.run(now, taskId);
          promotedIds.push(taskId);
        }
      }

      return promotedIds;
    })();
  }

  /**
   * 评估父任务（Epic / Feature）是否满足自动汇总条件：
   * 父任务处于 in_progress 且拆解 Run 已结束，全部非 cancelled 子任务均为 done（至少 1 个 done）时推进状态。
   */
  checkEpicRollup(parentTaskId: string): EpicRollupResult {
    return this.db.transaction((): EpicRollupResult => {
      const parent = this.requireTaskNode(parentTaskId);
      const parentStatus = TaskStatusSchema.parse(parent.status);

      if (parentStatus !== "in_progress" || parent.active_run_id !== null) {
        return { action: "none", childIds: [] };
      }

      const children = this.db
        .prepare(
          "SELECT id, status FROM tasks WHERE parent_task_id = ? ORDER BY created_at ASC, id ASC",
        )
        .all(parentTaskId) as ChildTaskStatusRow[];

      if (children.length === 0) {
        return { action: "none", childIds: [] };
      }

      const nonCancelled = children.filter((child) => child.status !== "cancelled");
      if (nonCancelled.length === 0) {
        return { action: "none", childIds: [] };
      }

      if (nonCancelled.some((child) => child.status !== "done")) {
        return { action: "none", childIds: [] };
      }

      const childIds = nonCancelled.map((child) => child.id);
      const now = Date.now();

      if (parent.require_final_gate === 0) {
        assertTaskTransition(parentStatus, "done");
        this.db
          .prepare(
            "UPDATE tasks SET status = 'done', progress_pct = 100, updated_at = ? WHERE id = ?",
          )
          .run(now, parentTaskId);
        return { action: "auto_done", childIds };
      }

      assertTaskTransition(parentStatus, "in_review");
      this.db
        .prepare("UPDATE tasks SET status = 'in_review', updated_at = ? WHERE id = ?")
        .run(now, parentTaskId);
      return { action: "create_final_gate", childIds };
    })();
  }

  private hasUpstreamPath(
    upstreamMap: Map<string, string[]>,
    startId: string,
    targetId: string,
  ): boolean {
    const stack = [startId];
    const visited = new Set<string>();

    while (stack.length > 0) {
      const current = stack.pop()!;
      if (current === targetId) {
        return true;
      }
      if (visited.has(current)) {
        continue;
      }
      visited.add(current);
      const nextNodes = upstreamMap.get(current);
      if (nextNodes) {
        for (const next of nextNodes) {
          if (!visited.has(next)) {
            stack.push(next);
          }
        }
      }
    }

    return false;
  }

  private requireTaskNode(taskId: string): TaskDagNodeRow {
    const row = this.db
      .prepare(
        "SELECT id, project_id, status, active_run_id, require_final_gate FROM tasks WHERE id = ? LIMIT 1",
      )
      .get(taskId) as TaskDagNodeRow | undefined;
    return assertFound(row, `Task '${taskId}' not found`, "TASK_NOT_FOUND");
  }
}
