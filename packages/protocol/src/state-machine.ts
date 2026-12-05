import type { TaskStatus } from "./enums.js";

/**
 * 任务合法状态流转邻接表（单一真相源）。
 * 终态 done 与 cancelled 不允许再向任何其他状态跃迁。
 */
export const TASK_TRANSITIONS: Readonly<Record<TaskStatus, readonly TaskStatus[]>> =
  {
    backlog: ["ready", "cancelled"],
    ready: ["queued", "in_progress", "blocked", "cancelled"],
    queued: ["in_progress", "ready", "blocked", "cancelled"],
    in_progress: ["blocked", "in_review", "done", "cancelled"],
    blocked: ["ready", "in_progress", "cancelled"],
    in_review: [
      "done",
      "changes_requested",
      "in_progress",
      "blocked",
      "cancelled",
    ],
    changes_requested: ["ready", "queued", "in_progress", "cancelled"],
    done: [],
    cancelled: [],
  };

/** 判断任务状态从 `from` 到 `to` 是否为合法跃迁 */
export function canTransitionTask(from: TaskStatus, to: TaskStatus): boolean {
  return TASK_TRANSITIONS[from].includes(to);
}

/** 校验任务状态跃迁合法性，非法跃迁直接抛出异常 */
export function assertTaskTransition(from: TaskStatus, to: TaskStatus): void {
  if (!canTransitionTask(from, to)) {
    throw new Error(`Illegal task transition: ${from} -> ${to}`);
  }
}
