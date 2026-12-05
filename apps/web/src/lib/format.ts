import type {
  BlockerCategory,
  GateStatus,
  GateType,
  ProjectEngineType,
  ProjectStatus,
  RunStatus,
  RunnerStatus,
  TaskPriority,
  TaskStatus,
  TaskType,
} from "@gamestudio/protocol";

export const TASK_STATUS_LABELS: Readonly<Record<TaskStatus, string>> = {
  backlog: "待整理",
  ready: "就绪",
  queued: "排队中",
  in_progress: "进行中",
  blocked: "阻塞中",
  in_review: "待验收",
  changes_requested: "待修改",
  done: "已完成",
  cancelled: "已取消",
};

export const TASK_TYPE_LABELS: Readonly<Record<TaskType, string>> = {
  epic: "Epic 总控",
  design: "策划",
  art: "美术",
  code: "程序",
  config: "配置",
  qa: "QA 测试",
  ops: "运维",
};

export const TASK_PRIORITY_LABELS: Readonly<Record<TaskPriority, string>> = {
  p0: "P0 紧急",
  p1: "P1 高优",
  p2: "P2 常规",
  p3: "P3 低优",
};

export const RUN_STATUS_LABELS: Readonly<Record<RunStatus, string>> = {
  starting: "启动中",
  running: "运行中",
  waiting_lock: "等待锁",
  waiting_reply: "等待回复",
  waiting_input: "等待输入",
  paused_gate: "闸门挂起",
  succeeded: "已成功",
  failed: "失败",
  cancelled: "已取消",
  lost: "失联",
};

export const BLOCKER_CATEGORY_LABELS: Readonly<Record<BlockerCategory, string>> = {
  human_decision: "人工决策",
  missing_asset: "缺失资源",
  dependency_blocked: "依赖阻塞",
  tool_or_env_error: "工具/环境错误",
  lock_timeout: "锁超时",
  spec_conflict: "规范冲突",
};

export const GATE_TYPE_LABELS: Readonly<Record<GateType, string>> = {
  design_approval: "设计定稿",
  art_style_review: "美术风格",
  interactive_review: "交互审阅",
  playable_qa_review: "可玩性 QA",
  release_approval: "发布审批",
  custom: "自定义审批",
};

export const GATE_STATUS_LABELS: Readonly<Record<GateStatus, string>> = {
  pending: "待裁决",
  approved: "已通过",
  changes_requested: "打回修改",
  rejected: "已拒绝",
};

export const ENGINE_TYPE_LABELS: Readonly<Record<ProjectEngineType, string>> = {
  unity: "Unity",
  unreal: "Unreal",
  godot: "Godot",
  web: "Web",
  custom: "自定义",
};

export const PROJECT_STATUS_LABELS: Readonly<Record<ProjectStatus, string>> = {
  active: "活跃",
  paused: "暂停",
  archived: "已归档",
};

export const RUNNER_STATUS_LABELS: Readonly<Record<RunnerStatus, string>> = {
  online: "在线",
  degraded: "降级",
  offline: "离线",
};

export function taskStatusBadgeClass(status: TaskStatus): string {
  switch (status) {
    case "done":
      return "bg-emerald-500/15 text-emerald-300 border-emerald-500/30";
    case "in_progress":
    case "queued":
      return "bg-cyan-500/15 text-cyan-300 border-cyan-500/30";
    case "in_review":
      return "bg-amber-500/15 text-amber-300 border-amber-500/30";
    case "blocked":
    case "changes_requested":
      return "bg-rose-500/15 text-rose-300 border-rose-500/30";
    case "ready":
      return "bg-indigo-500/15 text-indigo-300 border-indigo-500/30";
    case "cancelled":
    case "backlog":
    default:
      return "bg-slate-700/40 text-slate-300 border-slate-600/40";
  }
}

export function priorityBadgeClass(priority: TaskPriority): string {
  switch (priority) {
    case "p0":
      return "bg-rose-500/20 text-rose-300 border-rose-500/40";
    case "p1":
      return "bg-amber-500/20 text-amber-300 border-amber-500/40";
    case "p2":
      return "bg-sky-500/15 text-sky-300 border-sky-500/30";
    case "p3":
    default:
      return "bg-slate-700/40 text-slate-300 border-slate-600/40";
  }
}

export function formatTimeShort(ts: number | null | undefined): string {
  if (!ts) {
    return "—";
  }
  try {
    const d = new Date(ts);
    return d.toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
  } catch {
    return String(ts);
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return "0 B";
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
