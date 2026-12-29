import { useEffect, useSyncExternalStore, type RefObject } from "react";
import type { StudioIconName } from "../components/icons";
import type { GlobalTeamToolId, MobilePrimaryTabId } from "./domains/domain-registry";
import { DEFAULT_MOBILE_PRIMARY_TAB } from "./domains/domain-registry";
import type { ConnectionChannel } from "./lan-discovery";
import { isCapacitorRuntime } from "./runtime";
import { SETTINGS_SECTION_LABELS, type SettingsSection } from "./settings-catalog";
import type { ProjectViewMode, StudioTab } from "./stores/types";
import type { WsConnectionStatus } from "./ws";

export const MOBILE_HOME_MIGRATION_KEY = "gamestudio_mobile_home_v9_init";

/**
 * Mobile v9.0 exact 4-Tab root architecture:
 * `沟通` (comm, cold-start default) · `收件箱` (inbox) · `项目` (projects) · `我` (me).
 */
export type MobileRootTab = MobilePrimaryTabId;

export type MobileProjectWorkbenchSubTab =
  | "tasks"
  | "board"
  | "docs"
  | "preview"
  | "team";

export type MobileStudioPageId = GlobalTeamToolId | "creator_studio";

export interface MobileNavStackState {
  activeMobileTab: MobileRootTab;
  commDetailOpen: boolean;
  workerSessionOpen: boolean;
  inboxDetailOpen: boolean;
  projectWorkbenchId: string | null;
  projectWorkbenchSubTab: MobileProjectWorkbenchSubTab;
  projectDetailOpen: boolean;
  meSettingsSection: SettingsSection | null;
  meGovernanceListOpen: boolean;
  meStudioPage: MobileStudioPageId | null;
  hyperlinkSheetOpen: boolean;
  keyboardOpen: boolean;
}

export type MobileNavStackStoreState = Omit<
  MobileNavStackState,
  "hyperlinkSheetOpen" | "keyboardOpen"
>;

const INITIAL_MOBILE_NAV_STACK: MobileNavStackStoreState = Object.freeze({
  activeMobileTab: DEFAULT_MOBILE_PRIMARY_TAB,
  commDetailOpen: false,
  workerSessionOpen: false,
  inboxDetailOpen: false,
  projectWorkbenchId: null,
  projectWorkbenchSubTab: "tasks",
  projectDetailOpen: false,
  meSettingsSection: null,
  meGovernanceListOpen: false,
  meStudioPage: null,
});

let mobileNavStackState: MobileNavStackStoreState = { ...INITIAL_MOBILE_NAV_STACK };
const mobileNavStackListeners = new Set<() => void>();
const mobileTabScrollPositions: Record<MobileRootTab, number> = {
  comm: 0,
  inbox: 0,
  projects: 0,
  me: 0,
};

function emitMobileNavStack(): void {
  for (const listener of mobileNavStackListeners) {
    listener();
  }
}

function updateMobileNavStack(
  updater: (prev: MobileNavStackStoreState) => MobileNavStackStoreState,
): void {
  const next = updater(mobileNavStackState);
  if (
    next.activeMobileTab === mobileNavStackState.activeMobileTab &&
    next.commDetailOpen === mobileNavStackState.commDetailOpen &&
    next.workerSessionOpen === mobileNavStackState.workerSessionOpen &&
    next.inboxDetailOpen === mobileNavStackState.inboxDetailOpen &&
    next.projectWorkbenchId === mobileNavStackState.projectWorkbenchId &&
    next.projectWorkbenchSubTab === mobileNavStackState.projectWorkbenchSubTab &&
    next.projectDetailOpen === mobileNavStackState.projectDetailOpen &&
    next.meSettingsSection === mobileNavStackState.meSettingsSection &&
    next.meGovernanceListOpen === mobileNavStackState.meGovernanceListOpen &&
    next.meStudioPage === mobileNavStackState.meStudioPage
  ) {
    return;
  }
  mobileNavStackState = next;
  emitMobileNavStack();
}

export function getMobileNavStackSnapshot(): MobileNavStackStoreState {
  return mobileNavStackState;
}

function subscribeMobileNavStack(listener: () => void): () => void {
  mobileNavStackListeners.add(listener);
  return () => {
    mobileNavStackListeners.delete(listener);
  };
}

/** Reactive subscription to the unified mobile v9.0 4-Tab + Push-Detail stack. */
export function useMobileNavStack(): MobileNavStackStoreState {
  return useSyncExternalStore(
    subscribeMobileNavStack,
    getMobileNavStackSnapshot,
    () => INITIAL_MOBILE_NAV_STACK,
  );
}

/**
 * Shared mutation contract consumed by Phase A shell, Phase B `沟通`,
 * and Phase C `收件箱` / `项目` workbench without prop-drilling through `AppShell`.
 */
export const mobileNavStackActions = {
  selectRootTab(tab: MobileRootTab): void {
    updateMobileNavStack(() => ({
      ...INITIAL_MOBILE_NAV_STACK,
      activeMobileTab: tab,
    }));
  },
  setCommDetailOpen(open: boolean): void {
    updateMobileNavStack((prev) => ({
      ...prev,
      commDetailOpen: open,
    }));
  },
  setWorkerSessionOpen(open: boolean): void {
    updateMobileNavStack((prev) => ({
      ...prev,
      workerSessionOpen: open,
    }));
  },
  setInboxDetailOpen(open: boolean): void {
    updateMobileNavStack((prev) => ({
      ...prev,
      inboxDetailOpen: open,
    }));
  },
  openProjectWorkbench(
    projectId: string,
    subTab: MobileProjectWorkbenchSubTab = "tasks",
  ): void {
    updateMobileNavStack((prev) => ({
      ...prev,
      activeMobileTab: "projects",
      projectWorkbenchId: projectId,
      projectWorkbenchSubTab: subTab,
      projectDetailOpen: false,
      commDetailOpen: false,
      inboxDetailOpen: false,
      meSettingsSection: null,
      meGovernanceListOpen: false,
      meStudioPage: null,
    }));
  },
  setProjectWorkbenchSubTab(subTab: MobileProjectWorkbenchSubTab): void {
    updateMobileNavStack((prev) => ({
      ...prev,
      projectWorkbenchSubTab: subTab,
      projectDetailOpen: false,
    }));
  },
  closeProjectWorkbench(): void {
    updateMobileNavStack((prev) => ({
      ...prev,
      projectWorkbenchId: null,
      projectDetailOpen: false,
    }));
  },
  setProjectDetailOpen(open: boolean): void {
    updateMobileNavStack((prev) => ({
      ...prev,
      projectDetailOpen: open,
    }));
  },
  openMeSettingsSection(section: SettingsSection): void {
    updateMobileNavStack((prev) => ({
      ...prev,
      activeMobileTab: "me",
      meSettingsSection: section,
      meGovernanceListOpen: false,
      meStudioPage: null,
    }));
  },
  closeMeSettingsSection(): void {
    updateMobileNavStack((prev) => ({
      ...prev,
      meSettingsSection: null,
    }));
  },
  openMeGovernanceList(): void {
    updateMobileNavStack((prev) => ({
      ...prev,
      activeMobileTab: "me",
      meGovernanceListOpen: true,
      meSettingsSection: null,
      meStudioPage: null,
    }));
  },
  closeMeGovernanceList(): void {
    updateMobileNavStack((prev) => ({
      ...prev,
      meGovernanceListOpen: false,
    }));
  },
  openMeStudioPage(page: MobileStudioPageId): void {
    updateMobileNavStack((prev) => ({
      ...prev,
      activeMobileTab: "me",
      meStudioPage: page,
      meSettingsSection: null,
    }));
  },
  closeMeStudioPage(): void {
    updateMobileNavStack((prev) => ({
      ...prev,
      meStudioPage: null,
    }));
  },
  resetAll(): void {
    updateMobileNavStack(() => ({ ...INITIAL_MOBILE_NAV_STACK }));
  },
};

/**
 * Single canonical visibility guard for the mobile bottom tab bar.
 * Returns `true` whenever the user is inside any pushed detail screen,
 * full-screen chat, worker session, single-project workbench, settings subpage,
 * studio governance page, `MobileHyperlinkSheet`, or when the virtual keyboard is open.
 */
export function shouldHideMobileTabBar(
  state: Partial<MobileNavStackState>,
): boolean {
  return Boolean(
    state.keyboardOpen ||
      state.hyperlinkSheetOpen ||
      state.workerSessionOpen ||
      state.commDetailOpen ||
      state.inboxDetailOpen ||
      state.projectWorkbenchId != null ||
      state.projectDetailOpen ||
      state.meSettingsSection != null ||
      state.meStudioPage != null ||
      state.meGovernanceListOpen,
  );
}

/** Saves a root tab's vertical scroll offset before pushing a detail view. */
export function saveMobileTabScroll(tab: MobileRootTab, scrollTop: number): void {
  mobileTabScrollPositions[tab] = Number.isFinite(scrollTop)
    ? Math.max(0, Math.round(scrollTop))
    : 0;
}

/** Returns the previously saved scroll offset for a root tab. */
export function getMobileTabScroll(tab: MobileRootTab): number {
  return mobileTabScrollPositions[tab] ?? 0;
}

/**
 * Restores and tracks scroll offset for a mobile root tab container so popping
 * detail screens always returns to the exact scroll position.
 */
export function useMobileTabScrollRestore(
  tab: MobileRootTab,
  containerRef: RefObject<HTMLElement | null>,
  active = true,
): void {
  useEffect(() => {
    if (!active) return;
    const el = containerRef.current;
    if (!el) return;
    const saved = getMobileTabScroll(tab);
    if (saved > 0) {
      el.scrollTop = saved;
    }
    const handleScroll = () => {
      saveMobileTabScroll(tab, el.scrollTop);
    };
    el.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      saveMobileTabScroll(tab, el.scrollTop);
      el.removeEventListener("scroll", handleScroll);
    };
  }, [active, containerRef, tab]);
}

export function resolveMobileRootTab(
  activeTab: StudioTab,
  mobileMeOpen: boolean,
  navStack?: Partial<MobileNavStackStoreState>,
  projectViewMode?: ProjectViewMode,
): MobileRootTab {
  if (
    mobileMeOpen ||
    activeTab === "settings" ||
    activeTab === "member_templates" ||
    activeTab === "capabilities" ||
    activeTab === "workflows" ||
    activeTab === "nodes" ||
    activeTab === "users" ||
    navStack?.meSettingsSection != null ||
    navStack?.meGovernanceListOpen ||
    navStack?.meStudioPage != null
  ) {
    return "me";
  }
  if (activeTab === "triage" || activeTab === "inbox") {
    return "inbox";
  }
  if (
    navStack?.projectWorkbenchId != null ||
    activeTab === "global_board" ||
    activeTab === "global_home" ||
    activeTab === "board" ||
    activeTab === "dashboard" ||
    activeTab === "studio" ||
    (activeTab === "chat" &&
      projectViewMode != null &&
      projectViewMode !== "comm" &&
      projectViewMode !== "chat")
  ) {
    return "projects";
  }
  return "comm";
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
  global_home: "项目",
  global_board: "项目",
  global_chat: "沟通",
  triage: "收件箱",
  inbox: "收件箱",
  capabilities: "通用能力库",
  member_templates: "角色模板库",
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
  const { savedTab, isMobile, startupPref, hasSavedProject } = options;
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
    savedTab === "capabilities" ||
    (isMobile && (savedTab === "triage" || savedTab === "inbox"))
  ) {
    return savedTab;
  }
  if (savedTab === "global_home") {
    return isMobile ? "global_chat" : "global_board";
  }
  if (hasSavedProject) {
    return "chat";
  }
  return isMobile ? "global_chat" : "global_board";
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
      secondary: "我",
      isGlobalHome: false,
      showInspectorTrigger: false,
      showTopAccountTrigger: false,
      connectionLabel,
    };
  }

  if (input.activeTab === "settings") {
    return {
      primary: "设置",
      secondary: SETTINGS_SECTION_LABELS[input.settingsSection] ?? "通用",
      isGlobalHome: false,
      showInspectorTrigger: false,
      showTopAccountTrigger: false,
      connectionLabel,
    };
  }

  if (input.activeTab === "global_home") {
    return {
      primary: "GameStudio",
      secondary: "项目",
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
    const baseSubLabel = PROJECT_VIEW_LABELS[input.projectViewMode] ?? "沟通";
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

/**
 * Simplified Mobile v9.0 explicit single-stack back state.
 */
export interface MobileBackState {
  hasActiveOverlay?: boolean;
  mobileDrawerOpen?: boolean;
  hyperlinkSheetOpen?: boolean;
  executionDrawerOpen?: boolean;
  workerSessionOpen?: boolean;
  focusedWorkerSessionJobId?: string | null;
  projectDetailOpen?: boolean;
  activeMobileSubPane?: "list" | "reader";
  commDetailOpen?: boolean;
  mobileCommInDetail?: boolean;
  inboxDetailOpen?: boolean;
  meSettingsSection?: SettingsSection | null;
  meStudioPage?: MobileStudioPageId | null;
  meGovernanceListOpen?: boolean;
  projectWorkbenchId?: string | null;
  activeMobileTab?: MobileRootTab;
  activeTab: StudioTab;
  projectViewMode: ProjectViewMode;
}

export type MobileBackAction =
  | "close_active_overlay"
  | "close_mobile_drawer"
  | "close_hyperlink_sheet"
  | "close_worker_live_session"
  | "exit_project_detail"
  | "exit_comm_detail"
  | "exit_inbox_detail"
  | "exit_me_settings"
  | "exit_me_studio_page"
  | "exit_me_governance"
  | "exit_project_workbench"
  | "return_comm_root"
  | "none";

/**
 * Deterministic single-stack LIFO back unwind resolver for Mobile v9.0.
 * Never double-jumps or traps users in nested sidebars.
 */
export function resolveMobileBackAction(
  state: MobileBackState,
): MobileBackAction {
  if (state.hasActiveOverlay) return "close_active_overlay";
  if (state.mobileDrawerOpen) return "close_mobile_drawer";
  if (state.hyperlinkSheetOpen || state.executionDrawerOpen) {
    return "close_hyperlink_sheet";
  }
  if (state.workerSessionOpen || state.focusedWorkerSessionJobId) {
    return "close_worker_live_session";
  }
  if (state.projectDetailOpen || state.activeMobileSubPane === "reader") {
    return "exit_project_detail";
  }
  if (state.commDetailOpen || state.mobileCommInDetail) {
    return "exit_comm_detail";
  }
  if (state.inboxDetailOpen) {
    return "exit_inbox_detail";
  }
  if (state.meSettingsSection != null || state.activeTab === "settings") {
    return "exit_me_settings";
  }
  if (state.meStudioPage != null) {
    return "exit_me_studio_page";
  }
  if (state.meGovernanceListOpen) {
    return "exit_me_governance";
  }
  if (state.projectWorkbenchId != null) {
    return "exit_project_workbench";
  }
  const effectiveRoot =
    state.activeMobileTab ??
    resolveMobileRootTab(state.activeTab, false, undefined, state.projectViewMode);
  if (effectiveRoot !== "comm") {
    return "return_comm_root";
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

export function resetMobileNavStackForTests(): void {
  mobileNavStackState = { ...INITIAL_MOBILE_NAV_STACK };
  mobileTabScrollPositions.comm = 0;
  mobileTabScrollPositions.inbox = 0;
  mobileTabScrollPositions.projects = 0;
  mobileTabScrollPositions.me = 0;
  emitMobileNavStack();
}

export function resetMobileOverlaysForTests(): void {
  resetMobileNavStackForTests();
}
