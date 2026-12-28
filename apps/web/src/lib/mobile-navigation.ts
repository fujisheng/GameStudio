import { useSyncExternalStore } from "react";
import type { StudioIconName } from "../components/icons";
import type { ConnectionChannel } from "./lan-discovery";
import { isCapacitorRuntime } from "./runtime";
import { SETTINGS_SECTION_LABELS, type SettingsSection } from "./settings-catalog";
import type { ProjectViewMode, StudioTab } from "./stores/types";
import type { WsConnectionStatus } from "./ws";

export const MOBILE_HOME_MIGRATION_KEY = "gamestudio_mobile_home_v4_init";

export type MobileRootTab = "overview" | "project" | "triage" | "me";

export function resolveMobileRootTab(
  activeTab: StudioTab,
  mobileMeOpen: boolean,
): MobileRootTab {
  if (mobileMeOpen || activeTab === "settings" || activeTab === "member_templates") {
    return "me";
  }
  if (activeTab === "triage" || activeTab === "inbox") {
    return "triage";
  }
  if (activeTab === "chat") {
    return "project";
  }
  return "overview";
}

export interface MobileProjectSubviewSpec {
  id: ProjectViewMode;
  testIdSuffix: string;
  label: string;
  icon: StudioIconName;
  dividerAfter: boolean;
}

export const MOBILE_PROJECT_SUBVIEWS: ReadonlyArray<MobileProjectSubviewSpec> = [
  {
    id: "overview",
    testIdSuffix: "overview",
    label: "项目概览",
    icon: "grid-overview",
    dividerAfter: false,
  },
  {
    id: "comm",
    testIdSuffix: "comm",
    label: "沟通",
    icon: "message",
    dividerAfter: false,
  },
  {
    id: "chat",
    testIdSuffix: "chat",
    label: "总控对话",
    icon: "message",
    dividerAfter: false,
  },
  {
    id: "board",
    testIdSuffix: "board",
    label: "任务看板",
    icon: "kanban",
    dividerAfter: false,
  },
  {
    id: "reports",
    testIdSuffix: "reports",
    label: "任务报告",
    icon: "file-text",
    dividerAfter: true,
  },
  {
    id: "knowledge",
    testIdSuffix: "kb",
    label: "Wiki",
    icon: "book-open",
    dividerAfter: false,
  },
  {
    id: "skills",
    testIdSuffix: "skills",
    label: "项目能力",
    icon: "sliders",
    dividerAfter: false,
  },
  {
    id: "preview",
    testIdSuffix: "preview",
    label: "预览",
    icon: "gamepad",
    dividerAfter: false,
  },
  {
    id: "team",
    testIdSuffix: "team",
    label: "成员与权限",
    icon: "users",
    dividerAfter: false,
  },
];

const PROJECT_VIEW_LABELS: Readonly<Record<ProjectViewMode, string>> = {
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

const GLOBAL_TAB_LABELS: Partial<Record<StudioTab, string>> = {
  global_home: "全局中心",
  global_board: "全局任务总览",
  global_chat: "全局调度对话",
  triage: "待我拍板",
  inbox: "待我拍板",
  capabilities: "通用能力库",
  member_templates: "机器人模板",
};

export function isMobileLandingContext(): boolean {
  if (isCapacitorRuntime()) {
    return true;
  }
  if (typeof window !== "undefined") {
    return window.innerWidth > 0 && window.innerWidth < 1024;
  }
  return false;
}

export function resolveInitialStudioTab(options: {
  savedTab?: string | null;
  isMobile: boolean;
  mobileHomeMigrated: boolean;
  startupPref?: string | null;
  hasSavedProject?: boolean;
}): StudioTab {
  const { savedTab, startupPref, hasSavedProject } = options;
  if (startupPref === "global_overview") {
    return "global_board";
  }
  if (savedTab === "discussions" || savedTab === "global_discussions") {
    return "global_chat";
  }
  if (
    savedTab === "global_board" ||
    savedTab === "global_chat" ||
    savedTab === "chat" ||
    savedTab === "capabilities"
  ) {
    return savedTab;
  }
  if (savedTab === "global_home") {
    return "global_board";
  }
  if (hasSavedProject) {
    return "chat";
  }
  return "global_board";
}

export function formatMobileConnectionLabel(
  connectionChannel: ConnectionChannel,
  wsStatus: WsConnectionStatus,
): string {
  if (wsStatus === "connecting") {
    return "重连中";
  }
  if (wsStatus === "disconnected") {
    return "已断开";
  }
  if (connectionChannel === "lan_direct") {
    return "内网 · 在线";
  }
  if (connectionChannel === "relay") {
    return "中转 · 在线";
  }
  return "在线";
}

export interface MobileHeaderContextInput {
  activeTab: StudioTab;
  projectViewMode: ProjectViewMode;
  settingsSection: SettingsSection;
  projectName: string | null;
  connectionChannel: ConnectionChannel;
  wsStatus: WsConnectionStatus;
  inWorkerLiveSession?: boolean;
  workerRoleLabel?: string | null;
  workerTaskTitle?: string | null;
  mobileSubPane?: "list" | "reader";
  activeDocumentTitle?: string | null;
  mobileMeOpen?: boolean;
}

export interface MobileHeaderContext {
  primary: string;
  secondary: string;
  isGlobalHome: boolean;
  showInspectorTrigger: boolean;
  showTopAccountTrigger: boolean;
  connectionLabel: string;
}

export function getMobileHeaderContext(
  input: MobileHeaderContextInput,
): MobileHeaderContext {
  const connectionLabel = formatMobileConnectionLabel(
    input.connectionChannel,
    input.wsStatus,
  );

  if (input.mobileMeOpen) {
    return {
      primary: "GameStudio",
      secondary: "我的",
      isGlobalHome: false,
      showInspectorTrigger: false,
      showTopAccountTrigger: false,
      connectionLabel,
    };
  }

  if (input.activeTab === "settings") {
    return {
      primary: "设置中心",
      secondary: SETTINGS_SECTION_LABELS[input.settingsSection] ?? "常规",
      isGlobalHome: false,
      showInspectorTrigger: false,
      showTopAccountTrigger: true,
      connectionLabel,
    };
  }

  if (input.activeTab === "global_home") {
    return {
      primary: "GameStudio",
      secondary: "全局中心",
      isGlobalHome: true,
      showInspectorTrigger: false,
      showTopAccountTrigger: true,
      connectionLabel,
    };
  }

  const globalSecondary = GLOBAL_TAB_LABELS[input.activeTab];
  if (globalSecondary) {
    return {
      primary: "GameStudio",
      secondary: globalSecondary,
      isGlobalHome: false,
      showInspectorTrigger:
        input.activeTab === "global_board" || input.activeTab === "global_chat",
      showTopAccountTrigger:
        input.activeTab !== "global_board" && input.activeTab !== "global_chat",
      connectionLabel,
    };
  }

  const projectPrimary = input.projectName ?? "GameStudio";
  if (input.activeTab === "chat") {
    if (input.inWorkerLiveSession) {
      return {
        primary: projectPrimary,
        secondary: input.workerRoleLabel?.trim() || "Worker 会话",
        isGlobalHome: false,
        showInspectorTrigger: Boolean(input.projectName),
        showTopAccountTrigger: !input.projectName,
        connectionLabel,
      };
    }
    const baseSubLabel = PROJECT_VIEW_LABELS[input.projectViewMode] ?? "总控对话";
    const readerLabel =
      input.mobileSubPane === "reader" && input.activeDocumentTitle?.trim()
        ? input.activeDocumentTitle.trim()
        : baseSubLabel;
    return {
      primary: projectPrimary,
      secondary: readerLabel,
      isGlobalHome: false,
      showInspectorTrigger: Boolean(input.projectName),
      showTopAccountTrigger: !input.projectName,
      connectionLabel,
    };
  }

  return {
    primary: projectPrimary,
    secondary: "工作区",
    isGlobalHome: false,
    showInspectorTrigger: Boolean(input.projectName),
    showTopAccountTrigger: !input.projectName,
    connectionLabel,
  };
}

export interface MobileBackState {
  hasActiveOverlay?: boolean;
  mobileQuotaPopoverOpen: boolean;
  mobileTopAccountMenuOpen: boolean;
  mobileDrawerAccountMenuOpen: boolean;
  mobileDrawerOpen: boolean;
  quotaPopoverOpen: boolean;
  accountMenuOpen: boolean;
  executionDrawerOpen: boolean;
  executionDiffOpen?: boolean;
  activeInspectorTaskId: string | null;
  createProjectModalOpen: boolean;
  accountModalOpen: boolean;
  launchWorkflowModalOpen?: boolean;
  focusedWorkerSessionJobId?: string | null;
  activeMobileSubPane?: "list" | "reader";
  mobileCommInDetail?: boolean;
  mobileMeOpen?: boolean;
  mobileStudioPagesOpen?: boolean;
  canGoBackNavigation?: boolean;
  activeTab: StudioTab;
  projectViewMode: ProjectViewMode;
}

export type MobileBackAction =
  | "close_active_overlay"
  | "close_mobile_quota_popover"
  | "close_mobile_top_account_menu"
  | "close_mobile_drawer_account_menu"
  | "close_mobile_drawer"
  | "close_quota_popover"
  | "close_account_menu"
  | "close_execution_diff"
  | "close_execution_drawer"
  | "close_task_inspector"
  | "close_create_project_modal"
  | "close_account_modal"
  | "close_launch_workflow_modal"
  | "navigate_history_back"
  | "close_worker_live_session"
  | "exit_mobile_sub_pane"
  | "exit_mobile_comm_detail"
  | "return_chat_view"
  | "close_mobile_me"
  | "return_global_home"
  | "none";

export function resolveMobileBackAction(
  state: MobileBackState,
): MobileBackAction {
  if (state.hasActiveOverlay) return "close_active_overlay";
  if (state.mobileQuotaPopoverOpen) return "close_mobile_quota_popover";
  if (state.mobileTopAccountMenuOpen) return "close_mobile_top_account_menu";
  if (state.mobileDrawerAccountMenuOpen) return "close_mobile_drawer_account_menu";
  if (state.mobileDrawerOpen) return "close_mobile_drawer";
  if (state.quotaPopoverOpen) return "close_quota_popover";
  if (state.accountMenuOpen) return "close_account_menu";
  if (state.executionDrawerOpen && state.executionDiffOpen) return "close_execution_diff";
  if (state.executionDrawerOpen) return "close_execution_drawer";
  if (state.activeInspectorTaskId) return "close_task_inspector";
  if (state.createProjectModalOpen) return "close_create_project_modal";
  if (state.accountModalOpen) return "close_account_modal";
  if (state.launchWorkflowModalOpen) return "close_launch_workflow_modal";
  if (state.canGoBackNavigation) return "navigate_history_back";
  if (state.focusedWorkerSessionJobId) return "close_worker_live_session";
  if (state.activeMobileSubPane === "reader") return "exit_mobile_sub_pane";
  if (state.mobileCommInDetail) return "exit_mobile_comm_detail";
  if (
    state.activeTab === "chat" &&
    state.projectViewMode !== "chat" &&
    state.projectViewMode !== "overview" &&
    state.projectViewMode !== "comm"
  ) {
    return "return_chat_view";
  }
  if (state.mobileMeOpen) return "close_mobile_me";
  if (state.activeTab !== "global_home" && state.activeTab !== "global_board") {
    return "return_global_home";
  }
  return "none";
}

export interface MobileSheetStackInfo<
  T extends { id: string; parentTabId?: string | null } = {
    id: string;
    parentTabId?: string | null;
  },
> {
  stackTabs: ReadonlyArray<T>;
  activeIndex: number;
  activeTab: T | null;
  parentTab: T | null;
  depth: number;
  position: number;
}

/**
 * Pure LIFO stack resolver for `MobileHyperlinkSheet`.
 * Maps desktop right-dock tabs `[tab_0, ..., tab_k]` into a single unified
 * fullscreen stack with precise parent unwind order.
 */
export function resolveMobileSheetStack<
  T extends { id: string; parentTabId?: string | null },
>(tabs: ReadonlyArray<T>, activeTabId: string | null): MobileSheetStackInfo<T> {
  const depth = tabs.length;
  if (depth === 0) {
    return {
      stackTabs: [],
      activeIndex: -1,
      activeTab: null,
      parentTab: null,
      depth: 0,
      position: 0,
    };
  }
  const matchedIndex = activeTabId
    ? tabs.findIndex((t) => t.id === activeTabId)
    : -1;
  const activeIndex = matchedIndex >= 0 ? matchedIndex : depth - 1;
  const activeTab = tabs[activeIndex]!;
  const explicitParent =
    activeTab.parentTabId && activeTab.parentTabId !== activeTab.id
      ? tabs.find((t) => t.id === activeTab.parentTabId) ?? null
      : null;
  const parentTab =
    explicitParent ?? (activeIndex > 0 ? tabs[activeIndex - 1]! : null);
  return {
    stackTabs: tabs,
    activeIndex,
    activeTab,
    parentTab,
    depth,
    position: activeIndex + 1,
  };
}

let mobileStudioPagesOverlayOpen = false;
const mobileStudioPagesListeners = new Set<() => void>();

function emitMobileStudioPagesOverlay(): void {
  for (const listener of mobileStudioPagesListeners) {
    listener();
  }
}

export function openMobileStudioPagesOverlay(): void {
  if (mobileStudioPagesOverlayOpen) return;
  mobileStudioPagesOverlayOpen = true;
  emitMobileStudioPagesOverlay();
}

export function closeMobileStudioPagesOverlay(): void {
  if (!mobileStudioPagesOverlayOpen) return;
  mobileStudioPagesOverlayOpen = false;
  emitMobileStudioPagesOverlay();
}

function subscribeMobileStudioPagesOverlay(listener: () => void): () => void {
  mobileStudioPagesListeners.add(listener);
  return () => {
    mobileStudioPagesListeners.delete(listener);
  };
}

function getMobileStudioPagesOverlaySnapshot(): boolean {
  return mobileStudioPagesOverlayOpen;
}

export function useMobileStudioPagesOverlayOpen(): boolean {
  return useSyncExternalStore(
    subscribeMobileStudioPagesOverlay,
    getMobileStudioPagesOverlaySnapshot,
    () => false,
  );
}

export function resetMobileOverlaysForTests(): void {
  if (mobileStudioPagesOverlayOpen) {
    mobileStudioPagesOverlayOpen = false;
    emitMobileStudioPagesOverlay();
  }
}
