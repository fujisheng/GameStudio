import type { ExecutionDrawerScope, ExecutionDrawerTab } from "./execution-drawer-state";
import type { ProjectViewMode, StudioTab } from "./store";

export interface NavigationLocation {
  activeTab: StudioTab;
  projectId: "all" | string;
  projectViewMode: ProjectViewMode;
  executionDrawerOpen?: boolean;
  executionDrawerTab?: ExecutionDrawerTab;
  selectedExecutionJobId?: string | null;
  selectedExecutionCapsuleId?: string | null;
  selectedExecutionProjectId?: string | null;
  executionDrawerScope?: ExecutionDrawerScope;
  selectedExecutionDiffFilePath?: string | null;
  label: string;
}

const MAX_NAV_HISTORY = 12;

const SUBVIEW_SHORT_LABEL: Readonly<Record<ProjectViewMode, string>> = {
  chat: "对话",
  board: "看板",
  reports: "报告",
  knowledge: "Wiki",
  skills: "能力",
  preview: "预览",
};

const TAB_SHORT_LABEL: Readonly<Record<StudioTab, string>> = {
  chat: "工作区",
  global_home: "全局中心",
  global_board: "项目总览",
  global_chat: "通用调度",
  triage: "待我拍板",
  settings: "设置",
  dashboard: "游戏大厅",
  studio: "创作工作台",
  inbox: "待我拍板",
  discussions: "方案讨论室",
  board: "研发看板",
  chats: "AI 会话",
  capabilities: "通用能力库",
  workflows: "工作流编排",
  users: "账号权限",
  nodes: "算力治理",
};

export function formatNavigationLocationLabel(params: {
  activeTab: StudioTab;
  projectName?: string | null;
  projectViewMode: ProjectViewMode;
}): string {
  if (params.activeTab === "chat") {
    const sub = SUBVIEW_SHORT_LABEL[params.projectViewMode] ?? "工作区";
    if (params.projectName) {
      return `${params.projectName} · ${sub}`;
    }
    return sub;
  }
  return TAB_SHORT_LABEL[params.activeTab] ?? "上一步";
}

export function isSameNavigationLocation(
  a: Pick<NavigationLocation, "activeTab" | "projectId" | "projectViewMode">,
  b: Pick<NavigationLocation, "activeTab" | "projectId" | "projectViewMode">,
): boolean {
  if (a.activeTab !== b.activeTab) return false;
  if (a.activeTab !== "chat") return true;
  return a.projectId === b.projectId && a.projectViewMode === b.projectViewMode;
}

export function pushNavigationHistory(
  stack: ReadonlyArray<NavigationLocation>,
  entry: NavigationLocation,
): NavigationLocation[] {
  const top = stack[stack.length - 1];
  if (top && isSameNavigationLocation(top, entry)) {
    const next = [...stack.slice(0, -1), entry];
    return next.slice(-MAX_NAV_HISTORY);
  }
  return [...stack, entry].slice(-MAX_NAV_HISTORY);
}
