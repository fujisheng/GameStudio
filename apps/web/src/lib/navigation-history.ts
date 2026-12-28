import type { ExecutionDrawerScope, ExecutionDrawerTab } from "./execution-drawer-state";
import type { SettingsSection } from "./settings-catalog";
import type {
  MobileSubPane,
  NavigationTrigger,
  ProjectViewMode,
  StudioTab,
} from "./stores/types";
import type { BoardView, CommSelection } from "./v3/workspace-state";

export type { MobileSubPane, NavigationTrigger };

/** @deprecated Legacy single-drawer snapshot preserved only for backwards type compatibility. */
export interface NavigationDrawerSnapshot {
  open: boolean;
  tab: ExecutionDrawerTab;
  selectedJobId?: string | null;
  selectedCapsuleId?: string | null;
  selectedProjectId?: string | null;
  scope?: ExecutionDrawerScope;
  selectedDiffFilePath?: string | null;
}

export interface NavigationSnapshot {
  id: string;
  activeTab: StudioTab;
  projectId: "all" | string;
  projectViewMode: ProjectViewMode;
  boardView?: BoardView;
  commSelection?: CommSelection;
  focusedWorkerSessionJobId?: string | null;
  workerSessionReturnView?: ProjectViewMode | null;
  selectedKnowledgePath?: string | null;
  knowledgeMobilePane?: MobileSubPane;
  selectedTaskReportId?: string | null;
  reportsMobilePane?: MobileSubPane;
  selectedCapabilityId?: string | null;
  capabilitiesMobilePane?: MobileSubPane;
  settingsSection?: SettingsSection;
  governanceSection?: string;
  drawerSnapshot?: NavigationDrawerSnapshot | null;
  // Legacy flat fields preserved for backwards compatibility
  executionDrawerOpen?: boolean;
  executionDrawerTab?: ExecutionDrawerTab;
  selectedExecutionJobId?: string | null;
  selectedExecutionCapsuleId?: string | null;
  selectedExecutionProjectId?: string | null;
  executionDrawerScope?: ExecutionDrawerScope;
  selectedExecutionDiffFilePath?: string | null;
  trigger: NavigationTrigger;
  label: string;
}

export type NavigationLocation = NavigationSnapshot;

export interface NavigationHistoryState {
  backStack: NavigationSnapshot[];
  forwardStack: NavigationSnapshot[];
}

const MAX_NAV_HISTORY = 30;
let snapshotSeq = 1;

export function createNavigationSnapshotId(): string {
  snapshotSeq += 1;
  return `nav-${snapshotSeq}`;
}

export function createInitialNavigationHistoryState(): NavigationHistoryState {
  return {
    backStack: [],
    forwardStack: [],
  };
}

const SUBVIEW_SHORT_LABEL: Readonly<Record<ProjectViewMode, string>> = {
  overview: "项目概览",
  comm: "沟通",
  chat: "总控对话",
  board: "任务看板",
  reports: "任务报告",
  knowledge: "Wiki",
  skills: "项目能力",
  preview: "预览",
  team: "成员与权限",
};

const TAB_SHORT_LABEL: Readonly<Record<StudioTab, string>> = {
  chat: "工作区",
  global_home: "全局中心",
  global_board: "项目总览",
  global_chat: "通用调度",
  triage: "待我拍板",
  settings: "设置中心",
  dashboard: "游戏大厅",
  studio: "创作工作台",
  inbox: "待我拍板",
  discussions: "全局调度",
  board: "研发看板",
  chats: "AI 会话",
  capabilities: "通用能力库",
  member_templates: "成员模板",
  workflows: "工作流编排",
  users: "账号权限",
  nodes: "算力治理",
};

export function formatNavigationLocationLabel(params: {
  activeTab: StudioTab;
  projectName?: string | null;
  projectViewMode: ProjectViewMode;
  focusedWorkerSessionJobId?: string | null;
  knowledgeMobilePane?: MobileSubPane;
  reportsMobilePane?: MobileSubPane;
  capabilitiesMobilePane?: MobileSubPane;
  selectedKnowledgePath?: string | null;
  selectedTaskReportId?: string | null;
}): string {
  if (params.activeTab === "chat") {
    if (params.focusedWorkerSessionJobId) {
      return params.projectName
        ? `${params.projectName} · Worker 会话`
        : "Worker 会话";
    }
    if (params.projectViewMode === "reports" && params.selectedTaskReportId) {
      return params.projectName
        ? `${params.projectName} · 任务报告详情`
        : "任务报告详情";
    }
    if (params.projectViewMode === "knowledge" && params.selectedKnowledgePath) {
      const fileName = params.selectedKnowledgePath.split("/").pop() || "文档";
      return params.projectName ? `${params.projectName} · ${fileName}` : fileName;
    }
    const sub = SUBVIEW_SHORT_LABEL[params.projectViewMode] ?? "工作区";
    if (params.projectName) {
      return `${params.projectName} · ${sub}`;
    }
    return sub;
  }
  return TAB_SHORT_LABEL[params.activeTab] ?? "上一页";
}

export function isSameNavigationSnapshot(
  a: Pick<
    NavigationSnapshot,
    | "activeTab"
    | "projectId"
    | "projectViewMode"
    | "boardView"
    | "commSelection"
    | "focusedWorkerSessionJobId"
    | "selectedKnowledgePath"
    | "knowledgeMobilePane"
    | "selectedTaskReportId"
    | "reportsMobilePane"
    | "selectedCapabilityId"
    | "capabilitiesMobilePane"
  >,
  b: Pick<
    NavigationSnapshot,
    | "activeTab"
    | "projectId"
    | "projectViewMode"
    | "boardView"
    | "commSelection"
    | "focusedWorkerSessionJobId"
    | "selectedKnowledgePath"
    | "knowledgeMobilePane"
    | "selectedTaskReportId"
    | "reportsMobilePane"
    | "selectedCapabilityId"
    | "capabilitiesMobilePane"
  >,
): boolean {
  if (a.activeTab !== b.activeTab) return false;
  if (a.activeTab === "settings") return true;
  if (a.activeTab === "capabilities") {
    return (
      (a.selectedCapabilityId ?? null) === (b.selectedCapabilityId ?? null) &&
      (a.capabilitiesMobilePane ?? "list") === (b.capabilitiesMobilePane ?? "list")
    );
  }
  if (a.activeTab !== "chat") return true;
  if (a.projectId !== b.projectId) return false;
  if ((a.focusedWorkerSessionJobId ?? null) !== (b.focusedWorkerSessionJobId ?? null)) {
    return false;
  }
  if (a.focusedWorkerSessionJobId) {
    return true;
  }
  const normView = (m: ProjectViewMode) => (m === "chat" ? "comm" : m);
  if (normView(a.projectViewMode) !== normView(b.projectViewMode)) return false;
  if (a.boardView !== b.boardView) return false;
  if (JSON.stringify(a.commSelection ?? null) !== JSON.stringify(b.commSelection ?? null)) {
    return false;
  }
  if (a.projectViewMode === "knowledge") {
    return (
      (a.selectedKnowledgePath ?? null) === (b.selectedKnowledgePath ?? null) &&
      (a.knowledgeMobilePane ?? "list") === (b.knowledgeMobilePane ?? "list")
    );
  }
  if (a.projectViewMode === "reports") {
    return (
      (a.selectedTaskReportId ?? null) === (b.selectedTaskReportId ?? null) &&
      (a.reportsMobilePane ?? "list") === (b.reportsMobilePane ?? "list")
    );
  }
  if (a.projectViewMode === "skills") {
    return (
      (a.selectedCapabilityId ?? null) === (b.selectedCapabilityId ?? null) &&
      (a.capabilitiesMobilePane ?? "list") === (b.capabilitiesMobilePane ?? "list")
    );
  }
  return true;
}

export const isSameNavigationLocation = isSameNavigationSnapshot;

export function pushNavigationSnapshot(
  state: NavigationHistoryState,
  entry: NavigationSnapshot,
): NavigationHistoryState {
  const top = state.backStack[state.backStack.length - 1];
  if (top && isSameNavigationSnapshot(top, entry)) {
    const merged: NavigationSnapshot = {
      ...entry,
      trigger: top.trigger === "drill" || entry.trigger === "drill" ? "drill" : "peer",
    };
    return {
      backStack: [...state.backStack.slice(0, -1), merged].slice(-MAX_NAV_HISTORY),
      forwardStack: [],
    };
  }
  return {
    backStack: [...state.backStack, entry].slice(-MAX_NAV_HISTORY),
    forwardStack: [],
  };
}

export function goBackInHistory(
  state: NavigationHistoryState,
  currentSnapshot: NavigationSnapshot,
): { state: NavigationHistoryState; target: NavigationSnapshot | null } {
  if (state.backStack.length === 0) {
    return { state, target: null };
  }
  const target = state.backStack[state.backStack.length - 1]!;
  const rest = state.backStack.slice(0, -1);
  const forwardEntry: NavigationSnapshot = {
    ...currentSnapshot,
    trigger: target.trigger,
  };
  return {
    state: {
      backStack: rest,
      forwardStack: [...state.forwardStack, forwardEntry].slice(-MAX_NAV_HISTORY),
    },
    target,
  };
}

export function goForwardInHistory(
  state: NavigationHistoryState,
  currentSnapshot: NavigationSnapshot,
): { state: NavigationHistoryState; target: NavigationSnapshot | null } {
  if (state.forwardStack.length === 0) {
    return { state, target: null };
  }
  const target = state.forwardStack[state.forwardStack.length - 1]!;
  const rest = state.forwardStack.slice(0, -1);
  const backEntry: NavigationSnapshot = {
    ...currentSnapshot,
    trigger: target.trigger,
  };
  return {
    state: {
      backStack: [...state.backStack, backEntry].slice(-MAX_NAV_HISTORY),
      forwardStack: rest,
    },
    target,
  };
}

/** Returns the top back target ONLY when the current page was entered via contextual drill-down. */
export function getTopbarDrillBackTarget(
  state: NavigationHistoryState,
): NavigationSnapshot | null {
  if (state.backStack.length === 0) {
    return null;
  }
  const top = state.backStack[state.backStack.length - 1]!;
  return top.trigger === "drill" ? top : null;
}

/** Returns the top back target regardless of whether the jump was peer or drill-down. */
export function getAnyBackTarget(
  state: NavigationHistoryState,
): NavigationSnapshot | null {
  if (state.backStack.length === 0) {
    return null;
  }
  return state.backStack[state.backStack.length - 1]!;
}

/** Legacy compatibility helper for array-based history callers. */
export function pushNavigationHistory(
  stack: ReadonlyArray<NavigationSnapshot>,
  entry: NavigationSnapshot,
): NavigationSnapshot[] {
  return pushNavigationSnapshot({ backStack: [...stack], forwardStack: [] }, entry)
    .backStack;
}
