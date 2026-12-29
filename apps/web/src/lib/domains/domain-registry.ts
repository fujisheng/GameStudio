import type { ReactNode } from "react";
import type { StudioIconName } from "../../components/icons";
import type { ProjectViewMode, StudioTab } from "../stores/types";
import type { GlobalTeamSubView } from "../v3/workspace-scope";

export type RailDomainId =
  | "inbox"
  | "comm"
  | "tasks"
  | "board"
  | "docs"
  | "team"
  | "preview";

export type ActiveDomainV5 =
  | RailDomainId
  | "work"
  | "studio"
  | "settings";

export type DomainCol2Mode = "hosted" | "none" | "desktop-only";

export type GlobalTeamToolId =
  | "member_templates"
  | "capabilities"
  | "workflows"
  | "nodes"
  | "users";

export interface GlobalTeamToolSpec {
  id: GlobalTeamToolId;
  label: string;
  mobileLabel: string;
  desc: string;
  mobileDesc: string;
  icon: StudioIconName;
  mobileIcon: StudioIconName;
  requiresUserManage?: boolean;
}

export interface GlobalCollabStudioEntrySpec {
  id: "global_board" | "global_chat" | "studio";
  label: string;
  description: string;
  icon: StudioIconName;
}

export interface RailDomainSpec {
  id: RailDomainId;
  label: string;
  tooltip: string;
  shortcutKey: string;
  icon: StudioIconName;
  railTestId: string;
  dotTestId?: string;
  col2Mode: DomainCol2Mode;
  hideCol2InSingleProject: boolean;
  supportsAllProjectsScope: boolean;
  mobilePlacement: "primary" | "more";
  mobileMoreLabel?: string;
  mobileTestId?: string;
  renderAllProjectsMain?: () => ReactNode;
  renderProjectMain?: () => ReactNode;
  renderCol2?: () => ReactNode;
}

export const RAIL_DOMAINS: ReadonlyArray<RailDomainSpec> = [
  {
    id: "inbox",
    label: "收件箱",
    tooltip: "收件箱",
    shortcutKey: "1",
    icon: "inbox",
    railTestId: "v1-nav-inbox",
    col2Mode: "hosted",
    hideCol2InSingleProject: false,
    supportsAllProjectsScope: true,
    mobilePlacement: "primary",
    mobileTestId: "mobile-tab-inbox",
  },
  {
    id: "comm",
    label: "会话",
    tooltip: "会话",
    shortcutKey: "2",
    icon: "message",
    railTestId: "rail-nav-comm",
    dotTestId: "rail-nav-comm-dot",
    col2Mode: "hosted",
    hideCol2InSingleProject: false,
    supportsAllProjectsScope: true,
    mobilePlacement: "primary",
    mobileTestId: "mobile-tab-comm",
  },
  {
    id: "tasks",
    label: "任务",
    tooltip: "任务",
    shortcutKey: "3",
    icon: "clipboard-check",
    railTestId: "rail-nav-tasks",
    dotTestId: "project-view-unread-overview",
    col2Mode: "hosted",
    hideCol2InSingleProject: false,
    supportsAllProjectsScope: true,
    mobilePlacement: "primary",
    mobileTestId: "mobile-tab-tasks",
  },
  {
    id: "board",
    label: "看板",
    tooltip: "看板",
    shortcutKey: "4",
    icon: "kanban",
    railTestId: "project-view-tab-board",
    col2Mode: "desktop-only",
    hideCol2InSingleProject: true,
    supportsAllProjectsScope: true,
    mobilePlacement: "more",
    mobileMoreLabel: "任务看板",
  },
  {
    id: "docs",
    label: "文档",
    tooltip: "文档",
    shortcutKey: "5",
    icon: "book-open",
    railTestId: "rail-nav-docs",
    dotTestId: "rail-nav-docs-dot",
    col2Mode: "hosted",
    hideCol2InSingleProject: false,
    supportsAllProjectsScope: true,
    mobilePlacement: "more",
    mobileMoreLabel: "文档",
  },
  {
    id: "team",
    label: "团队",
    tooltip: "团队与治理",
    shortcutKey: "6",
    icon: "users",
    railTestId: "project-view-tab-team",
    dotTestId: "rail-nav-team-dot",
    col2Mode: "hosted",
    hideCol2InSingleProject: false,
    supportsAllProjectsScope: true,
    mobilePlacement: "more",
    mobileMoreLabel: "团队与治理",
  },
  {
    id: "preview",
    label: "预览",
    tooltip: "游戏预览",
    shortcutKey: "7",
    icon: "gamepad",
    railTestId: "v1-nav-preview",
    dotTestId: "rail-nav-preview-dot",
    col2Mode: "hosted",
    hideCol2InSingleProject: false,
    supportsAllProjectsScope: true,
    mobilePlacement: "primary",
    mobileTestId: "mobile-tab-preview",
  },
];

export const RAIL_DOMAIN_MAP: Readonly<Record<RailDomainId, RailDomainSpec>> =
  Object.freeze(
    RAIL_DOMAINS.reduce<Record<RailDomainId, RailDomainSpec>>(
      (acc, spec) => {
        acc[spec.id] = spec;
        return acc;
      },
      {} as Record<RailDomainId, RailDomainSpec>,
    ),
  );

export type MobilePrimaryTabId = "comm" | "inbox" | "projects" | "me";

export interface MobilePrimaryTabSpec {
  id: MobilePrimaryTabId;
  label: string;
  icon: StudioIconName;
  testId: string;
  badgeTestId?: string;
  isDefault?: boolean;
}

export const DEFAULT_MOBILE_PRIMARY_TAB: MobilePrimaryTabId = "comm";

export const MOBILE_PRIMARY_TABS: ReadonlyArray<MobilePrimaryTabSpec> = Object.freeze([
  {
    id: "comm",
    label: "沟通",
    icon: "message",
    testId: "mobile-tab-comm",
    isDefault: true,
  },
  {
    id: "inbox",
    label: "收件箱",
    icon: "inbox",
    testId: "mobile-tab-inbox",
    badgeTestId: "mobile-tab-inbox-badge",
  },
  {
    id: "projects",
    label: "项目",
    icon: "folder-kanban",
    testId: "mobile-tab-projects",
  },
  {
    id: "me",
    label: "我",
    icon: "user",
    testId: "mobile-tab-me",
  },
]);

export interface RailDomainRegistry {
  list: () => ReadonlyArray<RailDomainSpec>;
  get: (id: RailDomainId) => RailDomainSpec;
  getMobilePrimaryDomains: () => ReadonlyArray<RailDomainSpec>;
  getMobileMoreProjectDomains: () => ReadonlyArray<RailDomainSpec>;
  getMobilePrimaryTabs: () => ReadonlyArray<MobilePrimaryTabSpec>;
}

export function createRailDomainRegistry(
  domains: ReadonlyArray<RailDomainSpec> = RAIL_DOMAINS,
): RailDomainRegistry {
  const map = new Map<RailDomainId, RailDomainSpec>();
  for (const spec of domains) {
    map.set(spec.id, spec);
  }
  const primary = domains.filter((d) => d.mobilePlacement === "primary");
  const moreProject = domains.filter((d) => d.mobilePlacement === "more");
  return {
    list: () => domains,
    get: (id: RailDomainId) => map.get(id) ?? RAIL_DOMAIN_MAP[id],
    getMobilePrimaryDomains: () => primary,
    getMobileMoreProjectDomains: () => moreProject,
    getMobilePrimaryTabs: () => MOBILE_PRIMARY_TABS,
  };
}

export const defaultRailDomainRegistry = createRailDomainRegistry();

export const GLOBAL_TEAM_TOOLS: ReadonlyArray<GlobalTeamToolSpec> = [
  {
    id: "member_templates",
    label: "角色模板库",
    mobileLabel: "角色模板",
    desc: "机器人岗位模板",
    mobileDesc: "可复用的 Bot 与成员人设模板",
    icon: "users",
    mobileIcon: "bot",
  },
  {
    id: "capabilities",
    label: "通用能力库",
    mobileLabel: "通用能力库",
    desc: "全局 Skills 与工具包",
    mobileDesc: "跨项目共享 Skills、MCP 与内置工具包",
    icon: "blocks",
    mobileIcon: "blocks",
  },
  {
    id: "workflows",
    label: "工作流编排",
    mobileLabel: "工作流编排",
    desc: "自动化研发流程",
    mobileDesc: "多阶段自动化流水线与触发记录",
    icon: "git-branch",
    mobileIcon: "git-branch",
  },
  {
    id: "nodes",
    label: "节点与治理",
    mobileLabel: "节点与治理",
    desc: "Runner 与算力节点",
    mobileDesc: "执行器节点、资源锁与配额治理",
    icon: "server",
    mobileIcon: "server",
  },
  {
    id: "users",
    label: "用户与权限",
    mobileLabel: "用户与权限",
    desc: "RBAC 访问控制",
    mobileDesc: "账号、角色与访问控制管理",
    icon: "shield",
    mobileIcon: "shield-check",
    requiresUserManage: true,
  },
];

export const GLOBAL_COLLAB_STUDIO_ENTRIES: ReadonlyArray<GlobalCollabStudioEntrySpec> =
  [
    {
      id: "global_board",
      label: "全部项目总览",
      description: "跨项目脉冲卡片、活跃进度与全局概览",
      icon: "grid-overview",
    },
    {
      id: "global_chat",
      label: "全局调度",
      description: "跨项目 AI 总调度与全局任务统筹",
      icon: "message",
    },
    {
      id: "studio",
      label: "创意工作室",
      description: "从灵感到玩法蓝图与试玩制作流程",
      icon: "sparkles",
    },
  ];

export function getVisibleGlobalTeamTools(
  canManageUsers: boolean,
): ReadonlyArray<GlobalTeamToolSpec> {
  return GLOBAL_TEAM_TOOLS.filter(
    (tool) => !tool.requiresUserManage || canManageUsers,
  );
}

export function isGlobalTeamTab(tab: string): tab is GlobalTeamToolId {
  return GLOBAL_TEAM_TOOLS.some((tool) => tool.id === tab);
}

export function resolveActiveGlobalTeamTool(
  teamSubView: GlobalTeamSubView | string,
  canManageUsers: boolean,
): GlobalTeamToolId {
  const matched = GLOBAL_TEAM_TOOLS.find(
    (tool) =>
      tool.id === teamSubView && (!tool.requiresUserManage || canManageUsers),
  );
  return matched?.id ?? "member_templates";
}

export const PROJECT_ENGINE_LABELS: Readonly<Record<string, string>> = {
  unity: "Unity",
  godot: "Godot",
  unreal: "Unreal",
  web: "Web",
  custom: "工具",
};

export function deriveActiveDomainFromRoute(
  activeTab: StudioTab,
  projectViewMode: ProjectViewMode,
  workDomainMode: "work" | "tasks" | "board" = "work",
): ActiveDomainV5 {
  if (activeTab === "triage" || activeTab === "inbox") return "inbox";
  if (activeTab === "settings") return "settings";
  if (
    activeTab === "global_home" ||
    activeTab === "global_board" ||
    activeTab === "global_chat" ||
    activeTab === "studio" ||
    activeTab === "discussions" ||
    activeTab === "workflows" ||
    activeTab === "capabilities" ||
    activeTab === "member_templates" ||
    activeTab === "nodes" ||
    activeTab === "users" ||
    activeTab === "dashboard"
  ) {
    return "studio";
  }
  if (activeTab === "chats") return "comm";
  if (activeTab === "board") return workDomainMode;
  if (projectViewMode === "comm" || projectViewMode === "chat") return "comm";
  if (projectViewMode === "knowledge") return "docs";
  if (projectViewMode === "team" || projectViewMode === "skills") return "team";
  if (projectViewMode === "preview") return "preview";
  return workDomainMode;
}

export function resolveRailDomainFromRoute(
  activeDomain: ActiveDomainV5,
  activeTab: StudioTab,
): Exclude<ActiveDomainV5, "work" | "studio"> {
  if (activeDomain === "work") return "tasks";
  if (activeDomain === "studio") {
    if (activeTab === "global_chat" || activeTab === "discussions") {
      return "comm";
    }
    if (isGlobalTeamTab(activeTab)) {
      return "team";
    }
    return "board";
  }
  return activeDomain;
}

export function isFullWidthNoCol2Route(params: {
  creatorStudioOpen: boolean;
  activeTab: StudioTab;
  isAllScope: boolean;
  activeDomain: ActiveDomainV5;
}): boolean {
  if (params.creatorStudioOpen || params.activeTab === "studio") {
    return true;
  }
  if (
    params.activeDomain !== "work" &&
    params.activeDomain !== "studio" &&
    params.activeDomain !== "settings"
  ) {
    const spec = defaultRailDomainRegistry.get(params.activeDomain);
    if (!params.isAllScope && spec.hideCol2InSingleProject) {
      return true;
    }
  }
  return false;
}

export interface RailNavigationContext {
  isAllScope: boolean;
  needsScopeSync?: boolean;
  projectId: string | null;
  allProjectsTeamSubView?: GlobalTeamSubView;
  canManageUsers?: boolean;
  ensureAllProjectsScope?: () => void;
  setActiveTab: (
    tab: StudioTab,
    options?: { navigationMode?: "peer" | "drill" },
  ) => void;
  setActiveDomain: (
    domain: ActiveDomainV5,
    options?: { projectId?: string },
  ) => void;
  openSettings: () => void;
  openProjectView: (
    projectId: string,
    mode: ProjectViewMode,
    options?: { navigationMode?: "peer" | "drill" },
  ) => void;
  enterProjectTasks?: (
    projectId: string,
    options?: { navigationMode?: "peer" | "drill" },
  ) => void;
  enterProjectBoard?: (
    projectId: string,
    options?: { navigationMode?: "peer" | "drill"; autoCollapseCol2?: boolean },
  ) => void;
  enterProjectComm?: (
    projectId: string,
    options?: { navigationMode?: "peer" | "drill" },
  ) => void;
}

export function navigateToRailDomain(
  domain: ActiveDomainV5,
  ctx: RailNavigationContext,
): void {
  const pid = ctx.projectId || null;
  if (ctx.isAllScope) {
    if (ctx.needsScopeSync) {
      ctx.ensureAllProjectsScope?.();
    }
    if (domain === "inbox") {
      ctx.setActiveTab("triage", { navigationMode: "peer" });
      return;
    }
    if (domain === "settings") {
      ctx.openSettings();
      return;
    }
    if (domain === "comm") {
      ctx.setActiveTab("global_chat", { navigationMode: "peer" });
      return;
    }
    if (domain === "tasks") {
      if (ctx.enterProjectTasks && pid) {
        ctx.enterProjectTasks(pid, { navigationMode: "peer" });
      } else {
        ctx.setActiveDomain("tasks", { projectId: pid ?? undefined });
      }
      return;
    }
    if (domain === "board") {
      ctx.setActiveTab("global_board", { navigationMode: "peer" });
      return;
    }
    if (domain === "team") {
      const teamTab = resolveActiveGlobalTeamTool(
        ctx.allProjectsTeamSubView ?? "member_templates",
        ctx.canManageUsers ?? true,
      );
      ctx.setActiveTab(teamTab, { navigationMode: "peer" });
      return;
    }
    ctx.setActiveDomain(domain, { projectId: pid ?? undefined });
    return;
  }

  if (domain === "tasks" && ctx.enterProjectTasks && pid) {
    ctx.enterProjectTasks(pid, { navigationMode: "peer" });
    return;
  }
  if (domain === "board" && ctx.enterProjectBoard && pid) {
    ctx.enterProjectBoard(pid, {
      navigationMode: "peer",
      autoCollapseCol2: true,
    });
    return;
  }
  if (domain === "comm" && ctx.enterProjectComm && pid) {
    ctx.enterProjectComm(pid, { navigationMode: "peer" });
    return;
  }
  if (domain === "inbox") {
    ctx.setActiveTab("triage", { navigationMode: "peer" });
    return;
  }
  if (domain === "settings") {
    ctx.openSettings();
    return;
  }
  if (domain === "preview" && pid) {
    // Strict C1: center preview only, never opens RightDock
    ctx.openProjectView(pid, "preview", { navigationMode: "peer" });
    return;
  }
  if (domain === "docs" && pid) {
    ctx.openProjectView(pid, "knowledge", { navigationMode: "peer" });
    return;
  }
  if (domain === "team" && pid) {
    ctx.openProjectView(pid, "team", { navigationMode: "peer" });
    return;
  }
  if (domain === "comm" && pid) {
    ctx.openProjectView(pid, "comm", { navigationMode: "peer" });
    return;
  }
  if ((domain === "work" || domain === "tasks" || domain === "board") && pid) {
    ctx.openProjectView(pid, "board", { navigationMode: "peer" });
    return;
  }
  if (domain === "studio") {
    ctx.setActiveTab("global_board", { navigationMode: "peer" });
    return;
  }
  ctx.setActiveDomain(domain, { projectId: pid ?? undefined });
}

export function resolveMobileViewLabelFromRoute(params: {
  activeTab: StudioTab;
  projectViewMode?: ProjectViewMode;
  mobileMeOpen?: boolean;
}): string | null {
  if (params.mobileMeOpen || params.activeTab === "settings") {
    return "我";
  }
  if (params.activeTab === "triage" || params.activeTab === "inbox") {
    return "收件箱";
  }
  if (
    params.activeTab === "global_board" ||
    params.activeTab === "global_home"
  ) {
    return "项目";
  }
  if (params.activeTab === "chat") {
    switch (params.projectViewMode) {
      case "comm":
      case "chat":
        return "沟通";
      case "reports":
        return "工作";
      case "knowledge":
        return "Wiki";
      case "team":
        return "团队";
      case "skills":
        return "能力";
      case "preview":
        return "预览";
      default:
        return null;
    }
  }
  const tabLabels: Partial<Record<StudioTab, string>> = {
    global_chat: "沟通",
    workflows: "工作流",
    studio: "创意",
    nodes: "节点",
    member_templates: "模板",
    capabilities: "能力库",
    users: "成员",
    dashboard: "大厅",
    board: "看板",
    chats: "沟通",
  };
  return tabLabels[params.activeTab] ?? null;
}

export function isMobileListOnlyDomainView(params: {
  activeTab?: StudioTab;
  projectViewMode?: ProjectViewMode;
  viewLabel?: string | null;
}): boolean {
  if (
    params.activeTab === "chat" &&
    (params.projectViewMode === "knowledge" ||
      params.projectViewMode === "board" ||
      params.projectViewMode === "team" ||
      params.projectViewMode === "skills" ||
      params.projectViewMode === "preview")
  ) {
    return true;
  }
  return (
    params.viewLabel === "Wiki" ||
    params.viewLabel === "文档" ||
    params.viewLabel === "任务" ||
    params.viewLabel === "团队" ||
    params.viewLabel === "能力" ||
    params.viewLabel === "预览"
  );
}
