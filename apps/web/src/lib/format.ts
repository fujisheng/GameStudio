import type {
  BlockerCategory,
  CapabilityCategory,
  DiscussionMode,
  DiscussionStatus,
  GateStatus,
  GateType,
  ProjectEngineType,
  ProjectStatus,
  RunStatus,
  RunnerStatus,
  TaskPriority,
  TaskStatus,
  TaskType,
  UserPermission,
  WorkflowRunStatus,
} from "@gamestudio/protocol";
import { getStatusBadgeClass } from "./theme-tokens";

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
    case "in_progress":
      return getStatusBadgeClass("success");
    case "in_review":
      return getStatusBadgeClass("warning");
    case "blocked":
    case "changes_requested":
      return getStatusBadgeClass("danger");
    case "done":
    case "queued":
    case "ready":
    case "cancelled":
    case "backlog":
    default:
      return getStatusBadgeClass("neutral");
  }
}

export function priorityBadgeClass(priority: TaskPriority): string {
  switch (priority) {
    case "p0":
      return getStatusBadgeClass("danger");
    case "p1":
      return getStatusBadgeClass("warning");
    case "p2":
    case "p3":
    default:
      return getStatusBadgeClass("neutral");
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

export const CAPABILITY_CATEGORY_LABELS: Readonly<
  Record<CapabilityCategory, string>
> = {
  design: "游戏设计",
  config: "配表/数值",
  engineering: "工程代码",
  art: "UI / 美术",
  qa: "测试 / 模拟",
  workflow: "流程编排",
  general: "通用能力",
};

export const DISCUSSION_MODE_LABELS: Readonly<Record<DiscussionMode, string>> = {
  readonly_plan: "只读方案模式",
  editable: "允许直接修改",
};

export const DISCUSSION_STATUS_LABELS: Readonly<
  Record<DiscussionStatus, string>
> = {
  open: "讨论中",
  decided: "已定稿转化",
  archived: "已归档",
};

export const WORKFLOW_RUN_STATUS_LABELS: Readonly<
  Record<WorkflowRunStatus, string>
> = {
  active: "推进中",
  completed: "已完成",
  cancelled: "已取消",
  failed: "有阻塞",
};

export const PERMISSION_LABELS: Readonly<
  Record<UserPermission, { label: string; desc: string }>
> = {
  view: { label: "查看工作区", desc: "查看授权项目、看板、产物与历史对话" },
  discuss: { label: "发起方案讨论", desc: "在讨论室及任务中与 AI 实时对话" },
  task_manage: { label: "任务与工作流", desc: "创建/派发/取消任务及启动工作流" },
  review_approve: { label: "审批拍板", desc: "审批验收闸门(Gate)及解决卡点" },
  capability_manage: {
    label: "管理能力包/工作流",
    desc: "编辑能力包、同步本地 Skill 与工作流模板",
  },
  project_manage: {
    label: "项目管理",
    desc: "新建/编辑/暂停项目及绑定执行机路径",
  },
  governance_manage: {
    label: "节点与系统治理",
    desc: "管理 Runner 令牌、强制释锁与全局配置",
  },
  user_manage: {
    label: "账号与权限中心",
    desc: "增删改系统账号、重置密码与分配项目范围",
  },
};
