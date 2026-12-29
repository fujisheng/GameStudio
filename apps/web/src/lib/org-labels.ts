import {
  mapLegacyWorkspaceMode,
  type OrgProjectPermissionsMap,
} from "@gamestudio/protocol";

export const ORG_ROLE_LABELS: Readonly<Record<string, string>> = {
  owner: "项目拥有者",
  director: "总控",
  lead: "负责人",
  member: "成员",
  reviewer: "评审",
  observer: "观察者",
};

export function formatOrgRoleLabel(role: string | null | undefined): string {
  const key = (role ?? "").trim().toLowerCase();
  if (!key) return "成员";
  return ORG_ROLE_LABELS[key] ?? role!;
}

export const BEHAVIOR_PROFILE_LABELS: Readonly<Record<string, string>> = {
  coordinator: "总控协调",
  specialist: "专业执行",
  reviewer: "评审审查",
  contributor: "协同贡献",
  observer: "观察记录",
};

export function formatBehaviorProfileLabel(profile: string | null | undefined): string {
  const key = (profile ?? "").trim().toLowerCase();
  return BEHAVIOR_PROFILE_LABELS[key] ?? "专业执行";
}

export const AUTONOMY_LABELS: Readonly<Record<string, string>> = {
  read_only: "只读观察",
  confirm_every_step: "每步均确认",
  key_decisions: "关键决策确认",
  full_auto: "全自动执行",
};

export function formatAutonomyLabel(autonomy: string | null | undefined): string {
  const key = (autonomy ?? "").trim().toLowerCase();
  return AUTONOMY_LABELS[key] ?? "关键决策确认";
}

export const READ_SCOPE_LABELS: Readonly<Record<string, string>> = {
  R0: "基础上下文（仅公开任务）",
  R1: "文档与规范（含 docs/）",
  R2: "全仓库代码只读",
};

export const READ_SCOPE_SHORT_LABELS: Readonly<Record<string, string>> = {
  R0: "仅公开任务",
  R1: "含文档规范",
  R2: "全仓只读",
};

export function formatReadScopeLabel(tier: string | null | undefined, compact = false): string {
  const key = (tier ?? "R0").trim().toUpperCase();
  return compact
    ? (READ_SCOPE_SHORT_LABELS[key] ?? key)
    : (READ_SCOPE_LABELS[key] ?? READ_SCOPE_LABELS.R0);
}

export const TEMPLATE_CATEGORY_LABELS: Readonly<Record<string, string>> = {
  general: "通用",
  coordination: "总控协调",
  management: "项目统筹",
  design: "游戏策划",
  narrative: "叙事文案",
  art: "美术视觉",
  ui: "界面交互",
  audio: "音频音效",
  engineering: "程序开发",
  dev: "程序开发",
  qa: "测试品控",
  review: "代码评审",
  ops: "运维发布",
  research: "市场调研",
  custom: "自定义",
};

export function formatTemplateCategoryLabel(category: string | null | undefined): string {
  const key = (category ?? "").trim().toLowerCase();
  if (!key) return "通用";
  return TEMPLATE_CATEGORY_LABELS[key] ?? category!;
}

export const ORG_PERMISSION_LABELS: Readonly<Record<keyof OrgProjectPermissionsMap, string>> = {
  message: "发起对话与 @ 提及",
  create_group: "发起动态协作群聊",
  edit_items: "创建与编辑工作项",
  claim: "认领工作项",
  plan_schedule: "规划排期",
  manage_timeline: "管理甘特时间线",
  assign: "指派工作项",
  dispatch: "派发后台执行工单",
  approve_merge: "审批代码合入",
  approve_gate: "审批质量门禁",
  manage_org: "管理团队与成员",
  edit_charter: "编辑机器人人设与策略",
  memory_review: "复核机器人记忆",
  memory_admin: "管理与清理记忆",
  budget: "调整预算护栏",
  template_manage: "创建与管理模板",
  template_use: "使用模板添加成员",
};

export const MEMORY_FRESHNESS_LABELS: Readonly<Record<string, string>> = {
  fresh: "新鲜",
  warm: "常用",
  stale: "待刷新",
  forgotten: "已遗忘",
  superseded: "已替代",
  pinned: "已置顶",
  archived: "已归档",
};

export function formatMemoryFreshnessLabel(state: string | null | undefined): string {
  const key = (state ?? "").trim().toLowerCase();
  return MEMORY_FRESHNESS_LABELS[key] ?? "正常";
}

export const TURN_TRIGGER_LABELS: Readonly<Record<string, string>> = {
  mention: "对话提及",
  direct_message: "私信对话",
  item_assigned: "任务指派",
  item_updated: "任务更新",
  automation: "定时/事件触发",
  digest: "日报汇总",
  manual: "手动触发",
  handoff: "任务交接",
  reply: "回复追问",
};

export function formatTurnTriggerLabel(trigger: string | null | undefined): string {
  const key = (trigger ?? "").trim().toLowerCase();
  return TURN_TRIGGER_LABELS[key] ?? "协作触发";
}

export const TURN_STATUS_LABELS: Readonly<Record<string, string>> = {
  queued: "排队中",
  running: "运行中",
  completed: "已完成",
  succeeded: "已完成",
  done: "已完成",
  noop: "无需回复",
  held: "已挂起",
  failed: "执行失败",
  canceled: "已取消",
  cancelled: "已取消",
  skipped: "已跳过",
  paused: "已暂停",
};

export function formatTurnStatusLabel(status: string | null | undefined): string {
  const key = (status ?? "").trim().toLowerCase();
  return TURN_STATUS_LABELS[key] ?? "未知状态";
}

export const TURN_OUTCOME_LABELS: Readonly<Record<string, string>> = {
  pending: "等待处理",
  acted: "已处理",
  no_reply: "无需回复",
  held: "已挂起",
  failed: "执行失败",
  canceled: "已取消",
  empty_turn: "空回合",
  // Legacy aliases kept for historical rows
  replied: "已回复",
  delegated: "已委派",
  dispatched: "已派单",
  escalated: "已升级",
  no_action: "无需动作",
  blocked: "已阻塞",
  budget_exceeded: "超出预算",
  rate_limited: "已限流",
};

export function formatTurnOutcomeLabel(outcome: string | null | undefined): string {
  const key = (outcome ?? "").trim().toLowerCase();
  return TURN_OUTCOME_LABELS[key] ?? (outcome ? "已处理" : "—");
}

export const WORKSPACE_MODE_V2_LABELS: Readonly<Record<string, string>> = {
  shared_readonly: "共享只读",
  sparse_worktree: "稀疏隔离",
  adaptive_worktree: "自适应工作区",
  full_worktree: "完整工作区",
};

export const WORKSPACE_MODE_V2_SHORT_LABELS: Readonly<Record<string, string>> = {
  shared_readonly: "共享只读",
  sparse_worktree: "稀疏隔离",
  adaptive_worktree: "自适应",
  full_worktree: "完整",
};

export function formatWorkspaceModeLabel(
  mode: string | null | undefined,
  compact = false,
): string {
  const mapped = mapLegacyWorkspaceMode(mode) ?? (mode ?? "").trim().toLowerCase();
  if (!mapped) return "";
  const table = compact ? WORKSPACE_MODE_V2_SHORT_LABELS : WORKSPACE_MODE_V2_LABELS;
  return table[mapped] ?? (mode ?? "").trim();
}

export const WORKSPACE_LFS_MODE_LABELS: Readonly<Record<string, string>> = {
  skip: "跳过大文件",
  on_demand: "按需拉取",
  full: "全量拉取",
};

export const WORKSPACE_LFS_MODE_SHORT_LABELS: Readonly<Record<string, string>> = {
  skip: "跳过 LFS",
  on_demand: "按需 LFS",
  full: "全量 LFS",
};

export function formatWorkspaceLfsModeLabel(
  mode: string | null | undefined,
  compact = false,
): string {
  const key = (mode ?? "").trim().toLowerCase();
  if (!key) return "";
  const table = compact ? WORKSPACE_LFS_MODE_SHORT_LABELS : WORKSPACE_LFS_MODE_LABELS;
  return table[key] ?? (mode ?? "").trim();
}

export const MEMORY_AUDIT_ACTION_LABELS: Readonly<Record<string, string>> = {
  create: "新增记忆",
  update: "更新记忆",
  delete: "删除记忆",
  forget: "遗忘记忆",
  pin: "置顶记忆",
  unpin: "取消置顶",
  supersede: "替换旧记忆",
  compact: "自动精简",
  sweep: "过期清理",
  refresh: "刷新活跃度",
  verify: "人工核验",
};

export function formatMemoryAuditActionLabel(action: string | null | undefined): string {
  const key = (action ?? "").trim().toLowerCase();
  return MEMORY_AUDIT_ACTION_LABELS[key] ?? "记录变更";
}

export const TEMPLATE_SOURCE_LABELS: Readonly<Record<string, string>> = {
  system: "内置",
  studio: "工作室",
  project: "项目专属",
  imported: "导入",
  user: "自定义",
  plugin: "插件",
};

export function formatTemplateSourceLabel(source: string | null | undefined): string {
  const key = (source ?? "").trim().toLowerCase();
  return TEMPLATE_SOURCE_LABELS[key] ?? "自定义";
}

export const TASK_TYPE_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "", label: "自动判断" },
  { value: "design", label: "策划分析" },
  { value: "code", label: "程序开发" },
  { value: "art", label: "美术制作" },
  { value: "qa", label: "测试评审" },
  { value: "docs", label: "文档写作" },
  { value: "ops", label: "构建发布" },
];

export function formatCharterPreview(
  charterMd: string | null | undefined,
  fallback = "点击头像或「设置人设」来完善这位机器人的职责与沟通风格。",
  maxChars = 110,
  vars?: {
    projectName?: string | null;
    memberName?: string | null;
    ownerName?: string | null;
  },
): string {
  let raw = charterMd ?? "";
  if (vars?.projectName) {
    raw = raw.replace(/\{\{\s*project[_\s-]*name\s*\}\}/gi, vars.projectName);
  }
  if (vars?.memberName) {
    raw = raw.replace(/\{\{\s*member[_\s-]*name\s*\}\}/gi, vars.memberName);
  }
  if (vars?.ownerName) {
    raw = raw.replace(/\{\{\s*owner[_\s-]*name\s*\}\}/gi, vars.ownerName);
  }
  raw = raw
    .replace(/\{\{[^}]*\}\}/g, "")
    .replace(/^#+\s+/gm, "")
    .replace(/[*_`>-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!raw) return fallback;
  return raw.length > maxChars ? `${raw.slice(0, maxChars).trim()}…` : raw;
}
