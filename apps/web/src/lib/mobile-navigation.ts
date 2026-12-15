import type { StudioIconName } from "../components/icons";
import type { ConnectionChannel } from "./lan-discovery";
import { isCapacitorRuntime } from "./runtime";
import type { ProjectViewMode, SettingsSection, StudioTab } from "./store";
import type { WsConnectionStatus } from "./ws";

export const MOBILE_HOME_MIGRATION_KEY = "gamestudio_mobile_home_v3_init";

export interface MobileProjectSubviewSpec {
  id: ProjectViewMode;
  testIdSuffix: string;
  label: string;
  icon: StudioIconName;
  dividerAfter: boolean;
}

export const MOBILE_PROJECT_SUBVIEWS: ReadonlyArray<MobileProjectSubviewSpec> = [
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
];

const PROJECT_VIEW_LABELS: Readonly<Record<ProjectViewMode, string>> = {
  chat: "总控对话",
  board: "任务看板",
  reports: "任务报告",
  knowledge: "Wiki",
  skills: "项目能力",
  preview: "预览",
};

const SETTINGS_SECTION_LABELS: Readonly<Record<SettingsSection, string>> = {
  general: "常规与外观",
  dispatch: "总控与 Agent",
  efficiency: "效能与自进化",
  network: "多端与远程",
  account: "账户与安全",
};

const GLOBAL_TAB_LABELS: Partial<Record<StudioTab, string>> = {
  global_home: "全局中心",
  global_board: "全局任务总览",
  global_chat: "全局调度对话",
  triage: "待我拍板",
  inbox: "待我拍板",
  capabilities: "通用能力库",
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
}): StudioTab {
  const { savedTab, isMobile, mobileHomeMigrated } = options;
  if (!isMobile) {
    if (savedTab === "global_board" || savedTab === "global_chat" || savedTab === "chat") {
      return savedTab;
    }
    return "chat";
  }

  if (!mobileHomeMigrated) {
    return "global_home";
  }

  if (
    savedTab === "global_home" ||
    savedTab === "chat" ||
    savedTab === "global_board" ||
    savedTab === "global_chat"
  ) {
    return savedTab;
  }
  return "global_home";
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

  if (input.activeTab === "settings") {
    return {
      primary: "设置中心",
      secondary: SETTINGS_SECTION_LABELS[input.settingsSection] ?? "常规与外观",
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
    return {
      primary: projectPrimary,
      secondary: PROJECT_VIEW_LABELS[input.projectViewMode] ?? "总控对话",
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
  mobileQuotaPopoverOpen: boolean;
  mobileTopAccountMenuOpen: boolean;
  mobileDrawerAccountMenuOpen: boolean;
  mobileDrawerOpen: boolean;
  quotaPopoverOpen: boolean;
  accountMenuOpen: boolean;
  executionDrawerOpen: boolean;
  activeInspectorTaskId: string | null;
  createProjectModalOpen: boolean;
  accountModalOpen: boolean;
  activeTab: StudioTab;
  projectViewMode: ProjectViewMode;
}

export type MobileBackAction =
  | "close_mobile_quota_popover"
  | "close_mobile_top_account_menu"
  | "close_mobile_drawer_account_menu"
  | "close_mobile_drawer"
  | "close_quota_popover"
  | "close_account_menu"
  | "close_execution_drawer"
  | "close_task_inspector"
  | "close_create_project_modal"
  | "close_account_modal"
  | "return_chat_view"
  | "return_global_home"
  | "none";

export function resolveMobileBackAction(
  state: MobileBackState,
): MobileBackAction {
  if (state.mobileQuotaPopoverOpen) return "close_mobile_quota_popover";
  if (state.mobileTopAccountMenuOpen) return "close_mobile_top_account_menu";
  if (state.mobileDrawerAccountMenuOpen) return "close_mobile_drawer_account_menu";
  if (state.mobileDrawerOpen) return "close_mobile_drawer";
  if (state.quotaPopoverOpen) return "close_quota_popover";
  if (state.accountMenuOpen) return "close_account_menu";
  if (state.executionDrawerOpen) return "close_execution_drawer";
  if (state.activeInspectorTaskId) return "close_task_inspector";
  if (state.createProjectModalOpen) return "close_create_project_modal";
  if (state.accountModalOpen) return "close_account_modal";
  if (state.activeTab === "chat" && state.projectViewMode !== "chat") {
    return "return_chat_view";
  }
  if (state.activeTab !== "global_home") {
    return "return_global_home";
  }
  return "none";
}
