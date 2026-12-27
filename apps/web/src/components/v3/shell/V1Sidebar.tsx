import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";
import {
  isBotMemberKind,
  type ProjectOrgMember,
  type SubscriptionUsageSummary,
} from "@gamestudio/protocol";
import { api } from "../../../lib/api";
import {
  listThreads,
  subscribeCommThreadsChanged,
  type OrgThreadV3,
} from "../../../lib/api-v3/threads";
import {
  DEFAULT_LEFT_SIDEBAR_WIDTH,
  MIN_LEFT_SIDEBAR_WIDTH,
  useOptionalStudio,
} from "../../../lib/store";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import type { ProjectAttentionSummary } from "../../../lib/v3/needs-you";
import { isMacDesktopPlatform } from "../../../lib/runtime";
import { formatModKey } from "../../../lib/platform-shortcuts";
import { useAnimatedPresence } from "../../../lib/motion";
import { StudioIcon } from "../../icons";
import { MemberAvatar } from "../../MemberAvatar";
import { SubscriptionQuotaEntry } from "../../SubscriptionQuotaEntry";
import { UserAvatar } from "../../UserAvatar";
import { IconActionButton } from "../../ui/IconActionButton";
import { PanelResizeHandle } from "../../ui/PanelResizeHandle";
import { StatusDot } from "../../ui/StatusDot";
import {
  ProjectSwitcherPopover,
  getProjectBadgeToneClass,
  getProjectInitial,
} from "./ProjectSwitcherPopover";
import { V1SettingsSidebar } from "./V1SettingsSidebar";
import { DeleteProjectConfirmDialog } from "../projects/DeleteProjectConfirmDialog";
import { openProjectScopedSettings } from "../settings/SettingsProjectAutomationsSection";

const LazyCreateGroupModal = lazy(() =>
  import("../comm/CreateGroupModal").then((mod) => ({
    default: mod.CreateGroupModal,
  })),
);

const SIDEBAR_SECTIONS_KEY = "gamestudio_v2_sidebar_sections";

interface SidebarSectionPrefs {
  workspace: boolean;
  sessions: boolean;
  bots: boolean;
}

const DEFAULT_SECTION_PREFS: SidebarSectionPrefs = {
  workspace: true,
  sessions: true,
  bots: false,
};

function readSectionPrefs(): SidebarSectionPrefs {
  if (typeof window === "undefined") return DEFAULT_SECTION_PREFS;
  try {
    const raw = window.localStorage.getItem(SIDEBAR_SECTIONS_KEY);
    if (!raw) return DEFAULT_SECTION_PREFS;
    const parsed = JSON.parse(raw) as Partial<SidebarSectionPrefs>;
    return {
      workspace: typeof parsed.workspace === "boolean" ? parsed.workspace : true,
      sessions: typeof parsed.sessions === "boolean" ? parsed.sessions : true,
      bots: typeof parsed.bots === "boolean" ? parsed.bots : false,
    };
  } catch {
    return DEFAULT_SECTION_PREFS;
  }
}

function writeSectionPrefs(prefs: SidebarSectionPrefs): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SIDEBAR_SECTIONS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

export interface V1SidebarProps {
  onOpenCommandPalette: () => void;
  onOpenNotifications?: () => void;
  unreadNotificationsCount?: number;
  notificationAnchorRef?: RefObject<HTMLButtonElement | null>;
  accountMenuOpen: boolean;
  setAccountMenuOpen: (next: boolean | ((prev: boolean) => boolean)) => void;
  accountMenuRef: RefObject<HTMLDivElement | null>;
  quotaPopoverOpen: boolean;
  setQuotaPopoverOpen: (open: boolean) => void;
  subscriptionUsage: SubscriptionUsageSummary | null;
  subscriptionUsageLoading: boolean;
  subscriptionUsageError: string | null;
  onRefreshSubscriptionUsage: (forceRefresh?: boolean) => Promise<void> | void;
  onClearQuotaCooldown?: (poolKey: string) => Promise<void> | void;
  roleLabel: string;
  dismissedDefaultPwdNotice: boolean;
  setDismissedDefaultPwdNotice: (dismissed: boolean) => void;
  hasRuntimeDrift: boolean;
  needsRepoRebuild: boolean;
  needsServerRestart: boolean;
  canSelfRebuild: boolean;
  rebuildingBackendServer: boolean;
  restartingBackendServer: boolean;
  reloadingLatestWeb: boolean;
  isNativeApp: boolean;
  isLocalDesktopServer: boolean;
  clientBundleStale: boolean;
  serverWebBuildMismatch: boolean;
  pendingMigrationsCount: number;
  onSelfRebuildFromMenu: () => void;
  onRestartServerFromMenu: () => void;
  onReloadLatestWeb: () => void;
  settingsSearchQuery: string;
  onSettingsSearchQueryChange: (next: string) => void;
  onResizeStart: () => void;
  onResizeEnd: () => void;
  isResizing?: boolean;
}

/**
 * Multica UI v2 单一左侧栏（V1Sidebar，默认 246px / 折叠 52px 纯图标轨）：
 * - 取消旧 TitleBar 32 + ProjectRail 56 + P-B 50/50 割裂；
 * - Zone 1：顶部 Project Switcher Popover（他项待办小琥珀点）+ 平台感知搜索按钮 + 收起；
 * - Zone 2：2 行全局入口（收件箱［唯一核心数字角标］+ 全部项目）；
 * - Zone 3：单项目扁平可折展分区（工作区 ▾ / 会话 ▾ / 机器人 ▸ 默认折叠）；
 * - Zone 4：安静单行底部（运行脉搏 + 紧凑额度/消耗摘要 · 设置 · 主题切换 · Owner 头像菜单）；
 * - 设置态平滑切换为 V1SettingsSidebar（绝不出现双层侧栏）。
 */
export function V1Sidebar({
  onOpenCommandPalette,
  onOpenNotifications,
  unreadNotificationsCount = 0,
  notificationAnchorRef,
  accountMenuOpen,
  setAccountMenuOpen,
  accountMenuRef,
  quotaPopoverOpen,
  setQuotaPopoverOpen,
  subscriptionUsage,
  subscriptionUsageLoading,
  subscriptionUsageError,
  onRefreshSubscriptionUsage,
  onClearQuotaCooldown,
  roleLabel,
  dismissedDefaultPwdNotice,
  setDismissedDefaultPwdNotice,
  hasRuntimeDrift,
  needsRepoRebuild,
  needsServerRestart,
  canSelfRebuild,
  rebuildingBackendServer,
  restartingBackendServer,
  reloadingLatestWeb,
  isNativeApp,
  isLocalDesktopServer,
  clientBundleStale,
  serverWebBuildMismatch,
  pendingMigrationsCount,
  onSelfRebuildFromMenu,
  onRestartServerFromMenu,
  onReloadLatestWeb,
  settingsSearchQuery,
  onSettingsSearchQueryChange,
  onResizeStart,
  onResizeEnd,
  isResizing = false,
}: V1SidebarProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [sections, setSections] = useState<SidebarSectionPrefs>(() =>
    readSectionPrefs(),
  );
  const [members, setMembers] = useState<ProjectOrgMember[]>([]);
  const [threads, setThreads] = useState<OrgThreadV3[]>([]);
  const [createGroupOpen, setCreateGroupOpen] = useState(false);
  const switcherTriggerRef = useRef<HTMLButtonElement | null>(null);
  const projectMenuRef = useRef<HTMLDivElement | null>(null);
  const localAccountRef = useRef<HTMLDivElement | null>(null);
  const accountContainerRef = accountMenuRef ?? localAccountRef;
  const accountMenuPresence = useAnimatedPresence(accountMenuOpen);

  const isMacDesktop = isMacDesktopPlatform();

  const projects = studio?.projects ?? [];
  const selectedProjectId = studio?.selectedProjectId ?? "all";
  const activeTab = studio?.activeTab ?? "global_board";

  const sidebarProject = useMemo(() => {
    if (selectedProjectId && selectedProjectId !== "all") {
      const exact = projects.find((p) => p.id === selectedProjectId);
      if (exact) return exact;
    }
    return projects[0] ?? null;
  }, [projects, selectedProjectId]);

  const sidebarProjectId = sidebarProject?.id ?? null;
  const membersVersion = sidebarProjectId
    ? studio?.orgMembersVersionByProject?.[sidebarProjectId] ?? 0
    : 0;
  const messagesVersion = sidebarProjectId
    ? studio?.orgMessagesVersionByProject?.[sidebarProjectId] ?? 0
    : 0;

  const loadProjectSidebarData = useCallback(async () => {
    if (!sidebarProjectId) {
      setMembers([]);
      setThreads([]);
      return;
    }
    try {
      const [memRes, threadList] = await Promise.all([
        typeof api.listProjectOrgMembers === "function"
          ? api.listProjectOrgMembers(sidebarProjectId).catch(() => ({
              members: [] as ProjectOrgMember[],
            }))
          : Promise.resolve({ members: [] as ProjectOrgMember[] }),
        listThreads(sidebarProjectId).catch(() => [] as OrgThreadV3[]),
      ]);
      setMembers(memRes.members ?? []);
      setThreads(threadList);
    } catch {
      // ignore transient errors; keep previous sidebar data
    }
  }, [sidebarProjectId]);

  useEffect(() => {
    void loadProjectSidebarData();
  }, [loadProjectSidebarData, membersVersion, messagesVersion]);

  useEffect(() => {
    if (!sidebarProjectId) return;
    return subscribeCommThreadsChanged((changedId) => {
      if (changedId === sidebarProjectId) {
        void loadProjectSidebarData();
      }
    });
  }, [loadProjectSidebarData, sidebarProjectId]);

  useEffect(() => {
    if (!projectMenuOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (projectMenuRef.current && !projectMenuRef.current.contains(ev.target as Node)) {
        setProjectMenuOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        setProjectMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [projectMenuOpen]);

  useEffect(() => {
    if (!accountMenuOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (
        accountContainerRef.current &&
        !accountContainerRef.current.contains(ev.target as Node)
      ) {
        setAccountMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    return () => window.removeEventListener("mousedown", onPointerDown);
  }, [accountContainerRef, accountMenuOpen, setAccountMenuOpen]);

  const toggleSection = (key: keyof SidebarSectionPrefs) => {
    setSections((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      writeSectionPrefs(next);
      return next;
    });
  };

  const pulseById = useMemo(
    () =>
      new Map(
        (studio?.dispatchOverview.projects ?? []).map((p) => [p.projectId, p]),
      ),
    [studio?.dispatchOverview.projects],
  );

  const runningCountById = useMemo(() => {
    const out: Record<string, number> = {};
    for (const p of projects) {
      const dp = pulseById.get(p.id);
      const count = dp?.runningCount ?? dp?.activeWorkersCount ?? 0;
      if (count > 0) out[p.id] = count;
    }
    return out;
  }, [projects, pulseById]);

  const attentionById = useMemo(() => {
    const out: Record<string, ProjectAttentionSummary> = {};
    for (const p of projects) {
      const attn = v3?.projectAttentionById?.[p.id];
      const dp = pulseById.get(p.id);
      const needsYouCount = attn
        ? attn.needsYouCount
        : (dp?.pendingDecisionCount ?? 0);
      const runningCount = attn
        ? attn.runningCount
        : (dp?.runningCount ?? dp?.activeWorkersCount ?? 0);
      const isRunning = attn ? attn.isRunning : runningCount > 0;
      const hasNeedsYou = needsYouCount > 0;
      out[p.id] = {
        projectId: p.id,
        needsYouCount,
        hasNeedsYou,
        isRunning,
        runningCount,
        signal: hasNeedsYou ? "waiting_for_user" : isRunning ? "running" : "idle",
      };
    }
    return out;
  }, [projects, pulseById, v3?.projectAttentionById]);

  const hasOtherProjectPending = useMemo(() => {
    if (!sidebarProjectId) return false;
    return projects.some(
      (p) =>
        p.id !== sidebarProjectId &&
        (attentionById[p.id]?.needsYouCount ?? 0) > 0,
    );
  }, [attentionById, projects, sidebarProjectId]);

  const totalNeedsYouCount =
    v3?.needsYouCount ??
    ((studio?.dispatchOverview.pendingDecisions.length ?? 0) +
      (studio?.dispatchOverview.pendingEvolutionCount ?? 0) +
      (studio?.inbox.blockers.length ?? 0) +
      (studio?.inbox.gates.length ?? 0));

  const enabledMembers = useMemo(
    () => members.filter((m) => m.enabled),
    [members],
  );
  const directorMember = useMemo(
    () =>
      enabledMembers.find(
        (m) => m.orgRole === "director" && isBotMemberKind(m.kind),
      ) ??
      enabledMembers.find((m) => isBotMemberKind(m.kind)) ??
      null,
    [enabledMembers],
  );
  const directorName = directorMember?.displayName?.trim() || "";
  const supervisorLabel =
    directorName && directorName !== "主管"
      ? `主管 · ${directorName}`
      : "项目主管";

  const currentMemberId = studio?.currentMemberId ?? null;
  const currentUserId = studio?.user?.id ?? null;
  const botMembers = useMemo(
    () =>
      enabledMembers.filter((m) => {
        const isSelf =
          (currentMemberId && m.memberId === currentMemberId) ||
          (currentUserId && m.userId === currentUserId);
        return !isSelf && (!directorMember || m.memberId !== directorMember.memberId);
      }),
    [currentMemberId, currentUserId, directorMember, enabledMembers],
  );

  const groupThreads = useMemo(
    () => threads.filter((t) => t.kind === "channel" && t.archivedAt == null),
    [threads],
  );

  if (!studio) return null;

  const {
    projectViewMode,
    leftSidebarCollapsed,
    setLeftSidebarCollapsed,
    effectiveLeftSidebarWidth,
    leftSidebarMaxAllowed,
    setLeftSidebarWidth,
    resetLeftSidebarWidth,
    openProjectView,
    openCreateProjectModal,
    openSettings,
    setActiveTab,
    setAccountModalOpen,
    toggleTheme,
    theme,
    user,
    refreshAll,
    refreshRuntimeAndDispatch,
    loadingData,
    logout,
    can,
    serverRestartState,
    wsStatus,
    isProjectSubviewUnread,
  } = studio;

  const commSelection = v3?.commSelection ?? { kind: "supervisor" as const };
  const isInboxActive = activeTab === "triage" || activeTab === "inbox";
  const isAllProjectsActive =
    activeTab === "global_board" || activeTab === "global_home";
  const isGlobalToolParentActive =
    activeTab === "global_chat" ||
    activeTab === "discussions" ||
    activeTab === "workflows" ||
    activeTab === "studio" ||
    activeTab === "users" ||
    activeTab === "nodes" ||
    activeTab === "member_templates" ||
    activeTab === "capabilities";
  const isCurrentProjectTab =
    activeTab === "chat" &&
    Boolean(sidebarProject) &&
    (selectedProjectId === sidebarProject!.id || selectedProjectId === "all");

  const isBoardActive =
    isCurrentProjectTab &&
    (projectViewMode === "overview" || projectViewMode === "board");
  const isReportsActive = isCurrentProjectTab && projectViewMode === "reports";
  const isWikiActive = isCurrentProjectTab && projectViewMode === "knowledge";
  const isPreviewActive = isCurrentProjectTab && projectViewMode === "preview";
  const isSupervisorActive =
    isCurrentProjectTab &&
    (projectViewMode === "comm" || projectViewMode === "chat") &&
    commSelection.kind === "supervisor";
  const isTeamActive = isCurrentProjectTab && projectViewMode === "team";
  const isSkillsActive = isCurrentProjectTab && projectViewMode === "skills";

  const activeProjRunning = sidebarProject
    ? (runningCountById[sidebarProject.id] ?? 0)
    : 0;
  const boardUnread = sidebarProject
    ? isProjectSubviewUnread(sidebarProject.id, "overview")
    : false;
  const reportsUnread = sidebarProject
    ? isProjectSubviewUnread(sidebarProject.id, "reports")
    : false;
  const kbUnread = sidebarProject
    ? isProjectSubviewUnread(sidebarProject.id, "knowledge")
    : false;
  const skillsUnread = sidebarProject
    ? isProjectSubviewUnread(sidebarProject.id, "skills")
    : false;
  const botsSummary =
    activeProjRunning > 0
      ? `${botMembers.length} · ${activeProjRunning} 运行中`
      : `${botMembers.length}`;

  const searchModHint = formatModKey("K");
  const collapseModHint = formatModKey("B");

  const handleOpenBoard = (projectId: string) => {
    if (v3) {
      v3.enterProjectBoard(projectId, { navigationMode: "peer" });
    } else {
      openProjectView(projectId, "overview", { navigationMode: "peer" });
    }
  };

  const handleSelectProject = (projectId: string) => {
    if (v3?.switchProjectPreservingView) {
      v3.switchProjectPreservingView(projectId);
      return;
    }
    if (studio.switchProjectPreservingView) {
      studio.switchProjectPreservingView(projectId, { navigationMode: "peer" });
      return;
    }
    if (activeTab === "chat" && (projectViewMode === "comm" || projectViewMode === "chat")) {
      if (v3) {
        v3.enterProjectComm(projectId, {
          navigationMode: "peer",
          selection: { kind: "supervisor" },
        });
      } else {
        openProjectView(projectId, "comm", { navigationMode: "peer" });
      }
      return;
    }
    handleOpenBoard(projectId);
  };

  const handleOpenNotifications = () => {
    if (onOpenNotifications) {
      onOpenNotifications();
      return;
    }
    v3?.setNotificationCenterOpen(true);
  };

  const hasUnreadNotifications = unreadNotificationsCount > 0;

  const handleOpenAllProjects = () => {
    if (v3) {
      v3.openGlobalOverview("all");
    } else {
      setActiveTab("global_board", { navigationMode: "peer" });
    }
  };

  const handleOpenProjectSettings = (projectId: string) => {
    setProjectMenuOpen(false);
    setSwitcherOpen(false);
    openProjectScopedSettings(projectId, openSettings);
  };

  const handleOpenPreview = () => {
    if (!sidebarProject) return;
    openProjectView(sidebarProject.id, "preview", { navigationMode: "peer" });
  };

  const handleOpenSupervisor = () => {
    if (!sidebarProject) return;
    if (v3) {
      v3.enterProjectComm(sidebarProject.id, {
        navigationMode: "peer",
        selection: { kind: "supervisor" },
      });
    } else {
      openProjectView(sidebarProject.id, "comm", { navigationMode: "peer" });
    }
  };

  const handleOpenGroup = (threadId: string) => {
    if (!sidebarProject) return;
    if (v3) {
      v3.enterProjectComm(sidebarProject.id, {
        navigationMode: "peer",
        selection: { kind: "group", threadId },
      });
    } else {
      openProjectView(sidebarProject.id, "comm", { navigationMode: "peer" });
    }
  };

  const handleOpenBot = (memberId: string) => {
    if (!sidebarProject) return;
    if (v3) {
      v3.enterProjectComm(sidebarProject.id, {
        navigationMode: "peer",
        selection: { kind: "member", memberId },
      });
    } else {
      openProjectView(sidebarProject.id, "comm", { navigationMode: "peer" });
    }
  };

  const accountPopover = accountMenuPresence.mounted ? (
    <div
      data-testid="account-menu-popover"
      data-motion-state={accountMenuPresence.phase}
      role="menu"
      aria-label="账户与设置菜单"
      className={`gs-popover gs-squircle fixed bottom-12 z-[70] w-[248px] space-y-0.5 rounded-[12px] bg-[var(--surface-raised)] p-1.5 text-xs gs-ring-hairline-menu ${
        leftSidebarCollapsed ? "left-[56px]" : "left-3"
      }`}
    >
      <div className="mb-1 flex items-center justify-between gap-2 gs-hairline-b px-2.5 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <UserAvatar user={user} size="md" />
          <div className="min-w-0">
            <div className="truncate font-semibold text-[var(--foreground)]">
              {user?.displayName ?? "创作者"}
            </div>
            <div className="truncate font-mono text-[11px] text-[var(--muted-foreground)]">
              @{user?.username ?? "admin"}
            </div>
          </div>
        </div>
        <span className="shrink-0 rounded-md bg-[var(--muted-fill)] px-1.5 py-0.5 text-[11px] text-[var(--muted-foreground)]">
          {roleLabel}
        </span>
      </div>

      {user?.mustChangePassword && !dismissedDefaultPwdNotice ? (
        <div
          data-testid="default-password-banner"
          className="gs-callout gs-callout-warning mx-0.5 mb-1 flex items-center justify-between gap-1.5 rounded-lg px-2 py-1.5 text-[11px]"
        >
          <button
            type="button"
            data-testid="banner-change-password-button"
            onClick={() => {
              setAccountMenuOpen(false);
              setAccountModalOpen(true);
            }}
            className="inline-flex min-w-0 items-center gap-1.5 text-left text-[var(--gs-text-secondary)] transition hover:text-[var(--foreground)]"
          >
            <StudioIcon name="key" size="xs" tone="warning" className="shrink-0" />
            <span className="truncate font-medium">修改默认管理员密码</span>
          </button>
          <button
            type="button"
            aria-label="暂不提醒修改默认密码"
            onClick={() => setDismissedDefaultPwdNotice(true)}
            className="gs-icon-btn shrink-0 rounded p-0.5 text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          >
            <StudioIcon name="close" size="xs" />
          </button>
        </div>
      ) : null}

      {hasRuntimeDrift ? (
        <div
          data-testid="server-stale-warning"
          className="gs-callout gs-callout-warning mx-0.5 mb-1 space-y-1.5 rounded-lg p-2"
        >
          <div className="flex items-start gap-1.5 text-[11px] leading-snug text-[var(--gs-text-secondary)]">
            <StudioIcon name="shield-alert" size="sm" tone="warning" className="mt-0.5" />
            <span>
              {needsRepoRebuild
                ? `检测到源码存在未构建改动，需先构建再重启服务端生效${
                    pendingMigrationsCount ? `（含待执行迁移 ${pendingMigrationsCount} 项）` : ""
                  }`
                : needsServerRestart
                  ? `服务版本与前端/迁移存在滞后，建议重启服务端使新版本生效${
                      pendingMigrationsCount ? `（待执行迁移 ${pendingMigrationsCount} 项）` : ""
                    }`
                  : "检测到网页端已有新版本构建，刷新页面即可加载最新界面与图标"}
            </span>
          </div>
          {canSelfRebuild ? (
            <button
              type="button"
              data-testid="menu-self-rebuild-restart-button"
              disabled={rebuildingBackendServer}
              onClick={onSelfRebuildFromMenu}
              className="gs-btn-primary inline-flex w-full items-center justify-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition disabled:opacity-60"
            >
              <StudioIcon name="refresh" size="xs" spin={rebuildingBackendServer} />
              <span>{rebuildingBackendServer ? "正在构建并重启..." : "一键构建并重启"}</span>
            </button>
          ) : null}
          {needsServerRestart && !canSelfRebuild && (isLocalDesktopServer || can("governance_manage")) ? (
            <button
              type="button"
              data-testid="restart-server-from-menu-button"
              disabled={restartingBackendServer}
              onClick={onRestartServerFromMenu}
              className="gs-btn-primary inline-flex w-full items-center justify-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition disabled:opacity-60"
            >
              <StudioIcon name="refresh" size="xs" spin={restartingBackendServer} />
              <span>
                {restartingBackendServer
                  ? "正在重启服务端..."
                  : isLocalDesktopServer
                    ? "立即重启本地服务端"
                    : "立即重启服务端"}
              </span>
            </button>
          ) : null}
          {!isNativeApp && (clientBundleStale || serverWebBuildMismatch) ? (
            <button
              type="button"
              data-testid="reload-latest-web-button"
              disabled={reloadingLatestWeb}
              onClick={() => {
                setAccountMenuOpen(false);
                onReloadLatestWeb();
              }}
              className="gs-btn-ghost inline-flex h-[28px] w-full items-center justify-center gap-1 rounded-[6px] px-2 text-[11px] font-medium transition-colors disabled:opacity-60"
            >
              <StudioIcon name="refresh" size="xs" spin={reloadingLatestWeb} />
              <span>{reloadingLatestWeb ? "正在清理缓存并刷新..." : "立即刷新加载新版页面"}</span>
            </button>
          ) : null}
        </div>
      ) : null}

      <button
        type="button"
        role="menuitem"
        data-testid="nav-settings"
        onClick={() => {
          setAccountMenuOpen(false);
          openSettings("general");
        }}
        className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition ${
          activeTab === "settings" ? "gs-nav-item-active" : "gs-nav-item"
        }`}
      >
        <StudioIcon name="settings" size="sm" tone="muted" />
        <span>设置中心</span>
      </button>

      <button
        type="button"
        role="menuitem"
        data-testid="menu-theme-toggle-button"
        onClick={() => toggleTheme()}
        className="gs-nav-item flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition"
      >
        <span className="flex items-center gap-2">
          <StudioIcon name={theme === "dark" ? "sun" : "moon"} size="sm" tone="muted" />
          <span>外观主题</span>
        </span>
        <span className="text-[11px] text-[var(--muted-foreground)]">
          {theme === "dark" ? "深色" : "浅色"}
        </span>
      </button>

      <button
        type="button"
        role="menuitem"
        data-testid="open-account-modal-button"
        onClick={() => {
          setAccountMenuOpen(false);
          setAccountModalOpen(true);
        }}
        className="gs-nav-item flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition"
      >
        <StudioIcon name="user-cog" size="sm" tone="muted" />
        <span>账户与安全</span>
      </button>

      <button
        type="button"
        role="menuitem"
        data-testid="menu-refresh-all-button"
        onClick={() => {
          setAccountMenuOpen(false);
          void refreshRuntimeAndDispatch({ forceRefreshRuntime: true });
          void refreshAll();
        }}
        className="gs-nav-item flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition"
      >
        <StudioIcon name="refresh" size="sm" tone="muted" spin={loadingData} />
        <span>刷新全部数据</span>
      </button>

      <button
        type="button"
        role="menuitem"
        data-testid="menu-reload-client-ui-button"
        disabled={reloadingLatestWeb}
        onClick={() => {
          setAccountMenuOpen(false);
          onReloadLatestWeb();
        }}
        className="gs-nav-item flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition disabled:opacity-60"
      >
        <StudioIcon name="refresh" size="sm" tone="muted" spin={reloadingLatestWeb} />
        <span>{reloadingLatestWeb ? "正在刷新界面..." : "刷新客户端界面"}</span>
      </button>

      {isLocalDesktopServer || can("governance_manage") ? (
        <button
          type="button"
          role="menuitem"
          data-testid="menu-restart-server-button"
          disabled={restartingBackendServer || serverRestartState.phase === "restarting"}
          onClick={onRestartServerFromMenu}
          className="gs-nav-item flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition disabled:opacity-60"
        >
          <StudioIcon
            name="refresh"
            size="sm"
            tone="muted"
            spin={restartingBackendServer || serverRestartState.phase === "restarting"}
          />
          <span>
            {restartingBackendServer || serverRestartState.phase === "restarting"
              ? "正在重启服务端..."
              : isLocalDesktopServer
                ? "重启本地服务端"
                : "重启服务端"}
          </span>
        </button>
      ) : null}

      <div className="my-1 gs-hairline-t" />

      <button
        type="button"
        role="menuitem"
        data-testid="menu-logout-button"
        onClick={() => {
          setAccountMenuOpen(false);
          void logout();
        }}
        className="gs-nav-item flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition hover:text-[var(--destructive)]"
      >
        <StudioIcon name="logout" size="sm" />
        <span>退出登录</span>
      </button>
    </div>
  ) : null;

  return (
    <aside
      data-testid="desktop-sidebar"
      data-v2-sidebar="true"
      aria-label="主导航侧边栏"
      data-collapsed={leftSidebarCollapsed ? "true" : "false"}
      data-mac-inset={isMacDesktop ? "true" : "false"}
      data-resizing={isResizing ? "true" : "false"}
      style={
        {
          "--gs-left-sidebar-w": `${effectiveLeftSidebarWidth}px`,
        } as CSSProperties
      }
      className={`gs-v2-sidebar relative hidden lg:flex shrink-0 flex-col min-h-0 select-none ${
        leftSidebarCollapsed
          ? "w-[52px]"
          : "lg:w-[var(--gs-left-sidebar-w)]"
      }`}
    >
      {/* macOS Electron native traffic light safe area (replaces full-width TitleBar) */}
      {isMacDesktop ? (
        <div
          data-testid="mac-traffic-light-inset"
          data-tauri-drag-region
          className="h-[36px] w-full shrink-0"
        />
      ) : null}

      {activeTab === "settings" ? (
        <V1SettingsSidebar
          collapsed={leftSidebarCollapsed}
          searchQuery={settingsSearchQuery}
          onSearchQueryChange={onSettingsSearchQueryChange}
          onExpandSidebar={() => setLeftSidebarCollapsed(false)}
          onCollapseSidebar={() => setLeftSidebarCollapsed(true)}
        />
      ) : leftSidebarCollapsed ? (
        /* Collapsed 52px pure icon rail */
        <div className="flex min-h-0 flex-1 flex-col items-center justify-between py-2">
          <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-1.5 overflow-y-auto gs-v2-sb-scroll px-1.5">
            <button
              type="button"
              data-testid="workspace-expand-sidebar"
              aria-label="展开侧边栏"
              title={`展开侧边栏 (${collapseModHint})`}
              onClick={() => setLeftSidebarCollapsed(false)}
              className="gs-v2-rail-btn"
            >
              <StudioIcon name="panel-left-open" size="sm" />
            </button>
            <div className="relative">
              <button
                ref={switcherTriggerRef}
                type="button"
                data-testid="project-switcher-trigger"
                aria-label={sidebarProject ? `切换项目：${sidebarProject.name}` : "切换项目"}
                aria-haspopup="menu"
                aria-expanded={switcherOpen}
                title={sidebarProject ? sidebarProject.name : "选择项目"}
                onClick={() => setSwitcherOpen((prev) => !prev)}
                className="gs-v2-rail-btn"
              >
                <span
                  aria-hidden="true"
                  data-initial={sidebarProject ? getProjectInitial(sidebarProject) : "G"}
                  data-avatar-shape="circle"
                  className={`gs-v2-proj-badge rounded-full ${
                    sidebarProject ? getProjectBadgeToneClass(sidebarProject.id) : "gs-v2-proj-badge-brand"
                  }`}
                />
                {hasOtherProjectPending ? (
                  <span
                    data-testid="project-switcher-other-pending-dot"
                    className="gs-v2-rail-dot-warn"
                  />
                ) : null}
              </button>
            </div>
            <button
              type="button"
              data-testid="v1-sidebar-search-trigger"
              aria-label={`搜索或快速跳转 (${searchModHint})`}
              title={`搜索或快速跳转 (${searchModHint})`}
              onClick={onOpenCommandPalette}
              className="gs-v2-rail-btn"
            >
              <StudioIcon name="search" size="sm" />
            </button>
            <div className="gs-v2-rail-sep" aria-hidden="true" />
            <button
              type="button"
              data-testid="v1-nav-inbox"
              data-active={isInboxActive ? "true" : "false"}
              aria-label="收件箱"
              title={totalNeedsYouCount > 0 ? `收件箱 (${totalNeedsYouCount})` : "收件箱"}
              onClick={() => setActiveTab("triage", { navigationMode: "peer" })}
              className="gs-v2-rail-btn"
            >
              <StudioIcon name="inbox" size="sm" />
              {totalNeedsYouCount > 0 ? (
                <span className="gs-v2-rail-dot" aria-hidden="true" />
              ) : null}
            </button>
            <button
              type="button"
              data-testid="v1-nav-all-projects"
              data-active={isAllProjectsActive ? "true" : "false"}
              data-parent-active={isGlobalToolParentActive ? "true" : undefined}
              aria-label="全部项目"
              title="全部项目"
              onClick={handleOpenAllProjects}
              className="gs-v2-rail-btn"
            >
              <StudioIcon name="grid-overview" size="sm" />
            </button>
            {sidebarProject ? (
              <>
                <div className="gs-v2-rail-sep" aria-hidden="true" />
                <button
                  type="button"
                  data-testid="project-view-tab-board"
                  data-active={isBoardActive ? "true" : "false"}
                  aria-label="任务看板"
                  title="任务看板"
                  onClick={() => handleOpenBoard(sidebarProject.id)}
                  className="gs-v2-rail-btn"
                >
                  <StudioIcon name="kanban" size="sm" />
                </button>
                <button
                  type="button"
                  data-testid="project-view-tab-reports"
                  data-active={isReportsActive ? "true" : "false"}
                  aria-label="任务报告"
                  title="任务报告"
                  onClick={() =>
                    openProjectView(sidebarProject.id, "reports", { navigationMode: "peer" })
                  }
                  className="gs-v2-rail-btn"
                >
                  <StudioIcon name="file-text" size="sm" />
                </button>
                <button
                  type="button"
                  data-testid="project-view-tab-kb"
                  data-active={isWikiActive ? "true" : "false"}
                  aria-label="Wiki 文档"
                  title="Wiki 文档"
                  onClick={() =>
                    openProjectView(sidebarProject.id, "knowledge", { navigationMode: "peer" })
                  }
                  className="gs-v2-rail-btn"
                >
                  <StudioIcon name="book-open" size="sm" />
                </button>
                <button
                  type="button"
                  data-testid="v1-nav-preview"
                  data-active={isPreviewActive ? "true" : "false"}
                  aria-current={isPreviewActive ? "page" : undefined}
                  aria-label="游戏预览"
                  title="游戏预览"
                  onClick={handleOpenPreview}
                  className="gs-v2-rail-btn"
                >
                  <StudioIcon name="play" size="sm" />
                </button>
                <button
                  type="button"
                  data-testid="v1-nav-supervisor"
                  data-active={isSupervisorActive ? "true" : "false"}
                  aria-label={supervisorLabel}
                  title={supervisorLabel}
                  onClick={handleOpenSupervisor}
                  className="gs-v2-rail-btn"
                >
                  <StudioIcon name="message" size="sm" />
                </button>
                <button
                  type="button"
                  data-testid="project-view-tab-team"
                  data-active={isTeamActive ? "true" : "false"}
                  aria-label="团队 · 模板与排班"
                  title="团队 · 模板与排班"
                  onClick={() =>
                    openProjectView(sidebarProject.id, "team", { navigationMode: "peer" })
                  }
                  className="gs-v2-rail-btn"
                >
                  <StudioIcon name="users" size="sm" />
                </button>
                <button
                  type="button"
                  data-testid="project-view-tab-skills"
                  data-active={isSkillsActive ? "true" : "false"}
                  aria-label="项目能力与插件"
                  title="项目能力与插件"
                  onClick={() =>
                    openProjectView(sidebarProject.id, "skills", { navigationMode: "peer" })
                  }
                  className="gs-v2-rail-btn"
                >
                  <StudioIcon name="sliders" size="sm" />
                </button>
              </>
            ) : null}
          </div>

          <div
            data-testid="v1-sidebar-footer"
            className="gs-v2-sb-footer gs-v2-sb-footer-collapsed"
          >
            <IconActionButton
              ref={notificationAnchorRef}
              icon="bell"
              label="通知中心"
              testId="v1-footer-notifications-btn"
              tooltipPlacement="right"
              dotTone={hasUnreadNotifications ? "brand" : null}
              dotTestId="v1-footer-notifications-dot"
              onClick={handleOpenNotifications}
            />
            <button
              type="button"
              data-testid="v1-footer-settings-btn"
              aria-label="设置中心"
              title="设置中心"
              onClick={() => openSettings("general")}
              className="gs-v2-dock-btn"
            >
              <StudioIcon name="settings" size="sm" />
            </button>
            <button
              type="button"
              data-testid="v1-footer-theme-toggle"
              aria-label={theme === "dark" ? "切换浅色主题" : "切换深色主题"}
              title={theme === "dark" ? "切换浅色主题" : "切换深色主题"}
              onClick={() => toggleTheme()}
              className="gs-v2-dock-btn"
            >
              <StudioIcon name={theme === "dark" ? "sun" : "moon"} size="sm" />
            </button>
            <div ref={accountContainerRef} className="relative flex items-center justify-center">
              {accountPopover}
              <button
                type="button"
                data-testid="account-menu-trigger"
                aria-label="账户与设置菜单"
                aria-haspopup="menu"
                aria-expanded={accountMenuOpen}
                onClick={() => {
                  setQuotaPopoverOpen(false);
                  setAccountMenuOpen((prev) => !prev);
                }}
                className="relative flex h-7 w-7 items-center justify-center rounded-full transition-colors hover:bg-[var(--sidebar-accent)]"
              >
                <UserAvatar user={user} size="sm" testId="sidebar-user-avatar" />
                {user?.mustChangePassword || hasRuntimeDrift ? (
                  <span
                    data-testid="avatar-security-dot"
                    className="absolute top-0 right-0 h-2 w-2 rounded-full bg-[var(--warning)]"
                  />
                ) : null}
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* Expanded 246px flat single-project sidebar */
        <>
          {/* Zone 1: Top Project Switcher + Search + Collapse */}
          <div className="gs-v2-sb-top-bar">
            <button
              ref={switcherTriggerRef}
              type="button"
              data-testid="project-switcher-trigger"
              aria-haspopup="menu"
              aria-expanded={switcherOpen}
              aria-label={
                sidebarProject ? `切换项目：${sidebarProject.name}` : "选择或新建项目"
              }
              onClick={() => setSwitcherOpen((prev) => !prev)}
              className="gs-v2-switcher-btn"
            >
              <span
                aria-hidden="true"
                data-initial={sidebarProject ? getProjectInitial(sidebarProject) : "G"}
                data-avatar-shape="circle"
                className={`gs-v2-proj-badge rounded-full ${
                  sidebarProject ? getProjectBadgeToneClass(sidebarProject.id) : "gs-v2-proj-badge-brand"
                }`}
              />
              <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-[var(--foreground)]">
                {sidebarProject?.name ?? "暂无项目"}
              </span>
              {hasOtherProjectPending ? (
                <span
                  data-testid="project-switcher-other-pending-dot"
                  title="其他项目有待你拍板事项"
                  className="gs-v2-other-proj-dot"
                />
              ) : null}
              <StudioIcon
                name="chevron-down"
                size="xs"
                className="shrink-0 text-[var(--faint-foreground)]"
              />
            </button>

            <button
              type="button"
              data-testid="v1-sidebar-search-trigger"
              aria-label={`搜索或快速跳转 (${searchModHint})`}
              title={`搜索或快速跳转 (${searchModHint})`}
              onClick={onOpenCommandPalette}
              className="gs-v2-sb-icon-btn"
            >
              <StudioIcon name="search" size="xs" />
            </button>
            <button
              type="button"
              data-testid="sidebar-collapse-button"
              aria-label="收起侧边栏"
              title={`收起侧边栏 (${collapseModHint})`}
              onClick={() => setLeftSidebarCollapsed(true)}
              className="gs-v2-sb-icon-btn"
            >
              <StudioIcon name="panel-left-close" size="xs" />
            </button>
          </div>

          {/* Scrollable Zones 2 + 3 */}
          <div className="gs-v2-sb-scroll flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden px-3 pb-3">
            {/* Zone 2: Compact 2-row global quick links */}
            <nav aria-label="全局入口" className="flex flex-col gap-0.5">
              <button
                type="button"
                data-testid="v1-nav-inbox"
                data-active={isInboxActive ? "true" : "false"}
                aria-current={isInboxActive ? "page" : undefined}
                onClick={() => setActiveTab("triage", { navigationMode: "peer" })}
                className="gs-v2-sb-item"
              >
                <StudioIcon name="inbox" size="sm" className="gs-v2-sb-item-icon shrink-0" />
                <span className="min-w-0 flex-1 truncate">收件箱</span>
                {totalNeedsYouCount > 0 ? (
                  <span
                    data-testid="v1-nav-inbox-badge"
                    className="gs-v2-sb-badge tabular-nums"
                  >
                    {totalNeedsYouCount}
                  </span>
                ) : null}
              </button>

              <button
                type="button"
                data-testid="v1-nav-all-projects"
                data-active={isAllProjectsActive ? "true" : "false"}
                data-parent-active={isGlobalToolParentActive ? "true" : undefined}
                aria-current={isAllProjectsActive ? "page" : undefined}
                onClick={handleOpenAllProjects}
                className="gs-v2-sb-item"
              >
                <StudioIcon
                  name="grid-overview"
                  size="sm"
                  className="gs-v2-sb-item-icon shrink-0"
                />
                <span className="min-w-0 flex-1 truncate">全部项目</span>
              </button>
            </nav>

            <hr className="gs-v2-sb-hr" />

            {/* Zone 3: Flat single-project collapsible sections */}
            {!sidebarProject ? (
              <div className="mt-4 rounded-[10px] bg-[var(--surface-hover)] p-3 text-center">
                <div className="text-[12px] text-[var(--muted-foreground)]">
                  尚未创建项目
                </div>
                <button
                  type="button"
                  data-testid="v1-empty-create-project"
                  onClick={() => openCreateProjectModal("idea")}
                  className="mt-2 inline-flex h-7 items-center gap-1 rounded-[6px] bg-[var(--primary)] px-2.5 text-[12px] font-medium text-[var(--primary-foreground)] transition hover:opacity-90"
                >
                  <StudioIcon name="plus" size="xs" />
                  <span>新建项目</span>
                </button>
              </div>
            ) : (
              <>
                {/* Section 1: 工作区 (default open) */}
                <section className="gs-v2-sb-sec" aria-label="工作区">
                  <div className="gs-v2-sb-sec-head">
                    <button
                      type="button"
                      data-testid="v1-section-workspace-toggle"
                      aria-expanded={sections.workspace}
                      onClick={() => toggleSection("workspace")}
                      className="gs-v2-sb-sec-btn"
                    >
                      <StudioIcon
                        name="chevron-right"
                        size="xs"
                        className={`gs-v2-sb-chev ${sections.workspace ? "gs-v2-sb-chev-open" : ""}`}
                      />
                      <span>工作区</span>
                    </button>
                    <div ref={projectMenuRef} className="relative shrink-0">
                      <button
                        type="button"
                        data-testid="project-sidebar-menu-trigger"
                        aria-label="项目操作菜单"
                        aria-haspopup="menu"
                        aria-expanded={projectMenuOpen}
                        title={`项目「${sidebarProject.name}」操作`}
                        onClick={() => setProjectMenuOpen((prev) => !prev)}
                        className="gs-v2-sb-icon-btn h-5 w-5"
                      >
                        <StudioIcon name="more-horizontal" size="xs" />
                      </button>
                      {projectMenuOpen ? (
                        <div
                          data-testid="project-sidebar-menu-popover"
                          role="menu"
                          aria-label="项目操作"
                          className="gs-v2-proj-menu-pop gs-squircle"
                        >
                          {v3 ? (
                            <button
                              type="button"
                              role="menuitem"
                              data-testid="project-sidebar-pin-action"
                              onClick={() => {
                                setProjectMenuOpen(false);
                                v3.togglePinnedProject(sidebarProject.id);
                              }}
                              className="gs-v2-switcher-action"
                            >
                              <StudioIcon
                                name="pin"
                                size="xs"
                                className="shrink-0 text-[var(--muted-foreground)]"
                              />
                              <span>
                                {v3.pinnedProjectIds.includes(sidebarProject.id)
                                  ? "取消置顶"
                                  : "置顶项目"}
                              </span>
                            </button>
                          ) : null}
                          <button
                            type="button"
                            role="menuitem"
                            data-testid="sidebar-project-settings"
                            onClick={() => handleOpenProjectSettings(sidebarProject.id)}
                            className="gs-v2-switcher-action"
                          >
                            <StudioIcon
                              name="settings"
                              size="xs"
                              className="shrink-0 text-[var(--muted-foreground)]"
                            />
                            <span>项目设置</span>
                          </button>
                          {can("project_manage") || can("governance_manage") ? (
                            <>
                              <div className="gs-v2-switcher-sep" aria-hidden="true" />
                              <button
                                type="button"
                                role="menuitem"
                                data-testid="project-sidebar-delete-action"
                                onClick={() => {
                                  setProjectMenuOpen(false);
                                  setDeleteDialogOpen(true);
                                }}
                                className="flex h-[30px] w-full items-center gap-2 rounded-[7px] px-2 text-left text-[12px] font-medium text-[var(--destructive,var(--gs-danger))] transition-colors hover:bg-[var(--destructive-soft,var(--gs-danger-soft))]"
                              >
                                <StudioIcon name="trash" size="xs" />
                                <span>删除项目…</span>
                              </button>
                            </>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </div>
                  {sections.workspace ? (
                    <div className="flex flex-col gap-0.5">
                      <button
                        type="button"
                        data-testid="project-view-tab-board"
                        data-active={isBoardActive ? "true" : "false"}
                        data-unread={boardUnread ? "true" : "false"}
                        aria-current={isBoardActive ? "page" : undefined}
                        onClick={() => handleOpenBoard(sidebarProject.id)}
                        className="gs-v2-sb-item"
                      >
                        <StudioIcon name="kanban" size="sm" className="gs-v2-sb-item-icon shrink-0" />
                        <span className="min-w-0 flex-1 truncate">任务看板</span>
                        {boardUnread ? (
                          <span
                            data-testid="project-view-unread-overview"
                            className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--brand)]"
                          />
                        ) : null}
                      </button>

                      <button
                        type="button"
                        data-testid="project-view-tab-reports"
                        data-active={isReportsActive ? "true" : "false"}
                        data-unread={reportsUnread ? "true" : "false"}
                        aria-current={isReportsActive ? "page" : undefined}
                        onClick={() =>
                          openProjectView(sidebarProject.id, "reports", {
                            navigationMode: "peer",
                          })
                        }
                        className="gs-v2-sb-item"
                      >
                        <StudioIcon name="file-text" size="sm" className="gs-v2-sb-item-icon shrink-0" />
                        <span className="min-w-0 flex-1 truncate">任务报告</span>
                        {reportsUnread ? (
                          <span
                            data-testid="project-view-unread-reports"
                            className="gs-v2-sb-faint-cnt"
                          >
                            新
                          </span>
                        ) : null}
                      </button>

                      <button
                        type="button"
                        data-testid="project-view-tab-kb"
                        data-active={isWikiActive ? "true" : "false"}
                        data-unread={kbUnread ? "true" : "false"}
                        aria-current={isWikiActive ? "page" : undefined}
                        onClick={() =>
                          openProjectView(sidebarProject.id, "knowledge", {
                            navigationMode: "peer",
                          })
                        }
                        className="gs-v2-sb-item"
                      >
                        <StudioIcon name="book-open" size="sm" className="gs-v2-sb-item-icon shrink-0" />
                        <span className="min-w-0 flex-1 truncate">Wiki 文档</span>
                        {kbUnread ? (
                          <span
                            data-testid="project-view-unread-knowledge"
                            className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--brand)]"
                          />
                        ) : null}
                      </button>

                      <button
                        type="button"
                        data-testid="v1-nav-preview"
                        data-active={isPreviewActive ? "true" : "false"}
                        aria-current={isPreviewActive ? "page" : undefined}
                        onClick={handleOpenPreview}
                        className="gs-v2-sb-item"
                      >
                        <StudioIcon name="play" size="sm" className="gs-v2-sb-item-icon shrink-0" />
                        <span className="min-w-0 flex-1 truncate">游戏预览</span>
                        {isPreviewActive ? (
                          <StatusDot tone="success" size={6} pulse />
                        ) : null}
                      </button>
                    </div>
                  ) : null}
                </section>

                {/* Section 2: 会话 (default open) */}
                <section className="gs-v2-sb-sec" aria-label="会话">
                  <div className="gs-v2-sb-sec-head">
                    <button
                      type="button"
                      data-testid="v1-section-sessions-toggle"
                      aria-expanded={sections.sessions}
                      onClick={() => toggleSection("sessions")}
                      className="gs-v2-sb-sec-btn"
                    >
                      <StudioIcon
                        name="chevron-right"
                        size="xs"
                        className={`gs-v2-sb-chev ${sections.sessions ? "gs-v2-sb-chev-open" : ""}`}
                      />
                      <span>会话</span>
                    </button>
                    <button
                      type="button"
                      data-testid="v1-sessions-create-group"
                      aria-label="新建群聊"
                      title="新建群聊"
                      onClick={() => setCreateGroupOpen(true)}
                      className="gs-v2-sb-icon-btn h-5 w-5"
                    >
                      <StudioIcon name="plus" size="xs" />
                    </button>
                  </div>
                  {sections.sessions ? (
                    <div className="flex flex-col gap-0.5">
                      <button
                        type="button"
                        data-testid="v1-nav-supervisor"
                        data-active={isSupervisorActive ? "true" : "false"}
                        aria-current={isSupervisorActive ? "page" : undefined}
                        onClick={handleOpenSupervisor}
                        className="gs-v2-sb-item"
                      >
                        <StudioIcon name="message" size="sm" className="gs-v2-sb-item-icon shrink-0" />
                        <span className="min-w-0 flex-1 truncate">
                          {supervisorLabel}
                        </span>
                        {activeProjRunning > 0 ? (
                          <StatusDot tone="success" size={6} pulse />
                        ) : null}
                      </button>

                      {groupThreads.map((group) => {
                        const groupActive =
                          isCurrentProjectTab &&
                          (projectViewMode === "comm" || projectViewMode === "chat") &&
                          commSelection.kind === "group" &&
                          commSelection.threadId === group.id;
                        return (
                          <button
                            key={group.id}
                            type="button"
                            data-testid={`v1-nav-group-${group.id}`}
                            data-active={groupActive ? "true" : "false"}
                            aria-current={groupActive ? "page" : undefined}
                            onClick={() => handleOpenGroup(group.id)}
                            className="gs-v2-sb-item"
                          >
                            <span
                              aria-hidden="true"
                              data-avatar-shape="circle"
                              className="gs-v2-sb-item-icon inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-[var(--muted-fill,var(--gs-surface-elevated))] text-[11px] font-semibold"
                            >
                              #
                            </span>
                            <span className="min-w-0 flex-1 truncate">
                              {group.title || "未命名群聊"}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                </section>

                {/* Section 3: 机器人 (default collapsed) */}
                <section className="gs-v2-sb-sec" aria-label="机器人">
                  <div className="gs-v2-sb-sec-head">
                    <button
                      type="button"
                      data-testid="v1-section-bots-toggle"
                      aria-expanded={sections.bots}
                      onClick={() => toggleSection("bots")}
                      className="gs-v2-sb-sec-btn"
                    >
                      <StudioIcon
                        name="chevron-right"
                        size="xs"
                        className={`gs-v2-sb-chev ${sections.bots ? "gs-v2-sb-chev-open" : ""}`}
                      />
                      <span>机器人</span>
                      <span
                        data-testid="v1-section-bots-meta"
                        className="gs-v2-sb-sec-meta tabular-nums"
                      >
                        {botsSummary}
                      </span>
                    </button>
                  </div>
                  {sections.bots ? (
                    <div className="flex flex-col gap-0.5 pt-0.5">
                      {botMembers.map((m) => {
                        const botActive =
                          isCurrentProjectTab &&
                          (projectViewMode === "comm" || projectViewMode === "chat") &&
                          commSelection.kind === "member" &&
                          commSelection.memberId === m.memberId;
                        return (
                          <button
                            key={m.memberId}
                            type="button"
                            data-testid={`v1-nav-bot-${m.memberId}`}
                            data-active={botActive ? "true" : "false"}
                            onClick={() => handleOpenBot(m.memberId)}
                            className="gs-v2-sb-bot-row"
                          >
                            <MemberAvatar
                              kind={m.kind}
                              avatar={m.avatar}
                              displayName={m.displayName}
                              size="xs"
                            />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[12px] font-medium leading-4 text-[var(--foreground)]">
                                {m.displayName}
                              </span>
                              <span className="block truncate text-[11px] leading-[14px] text-[var(--faint-foreground)]">
                                {m.title || (isBotMemberKind(m.kind) ? "协作机器人" : "协作成员")}
                              </span>
                            </span>
                          </button>
                        );
                      })}

                      <button
                        type="button"
                        data-testid="project-view-tab-team"
                        data-active={isTeamActive ? "true" : "false"}
                        onClick={() =>
                          openProjectView(sidebarProject.id, "team", {
                            navigationMode: "peer",
                          })
                        }
                        className="gs-v2-sb-item mt-0.5"
                      >
                        <StudioIcon name="users" size="sm" className="gs-v2-sb-item-icon shrink-0" />
                        <span className="min-w-0 flex-1 truncate">
                          团队 · 模板与排班
                        </span>
                      </button>

                      <button
                        type="button"
                        data-testid="project-view-tab-skills"
                        data-active={isSkillsActive ? "true" : "false"}
                        data-unread={skillsUnread ? "true" : "false"}
                        onClick={() =>
                          openProjectView(sidebarProject.id, "skills", {
                            navigationMode: "peer",
                          })
                        }
                        className="gs-v2-sb-item"
                      >
                        <StudioIcon name="sliders" size="sm" className="gs-v2-sb-item-icon shrink-0" />
                        <span className="min-w-0 flex-1 truncate">
                          项目能力与插件
                        </span>
                        {skillsUnread ? (
                          <span
                            data-testid="project-view-unread-skills"
                            className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--brand)]"
                          />
                        ) : null}
                      </button>
                    </div>
                  ) : null}
                </section>
              </>
            )}
          </div>

          {/* Zone 4: Quiet single-row footer */}
          <div data-testid="v1-sidebar-footer" className="gs-v2-sb-footer">
            <SubscriptionQuotaEntry
              variant="sidebar-footer"
              testIdPrefix="subscription-quota"
              wsStatus={wsStatus}
              usage={subscriptionUsage}
              loading={subscriptionUsageLoading}
              error={subscriptionUsageError}
              open={quotaPopoverOpen}
              suppressHover={accountMenuOpen}
              onOpenChange={(nextOpen) => {
                if (nextOpen) {
                  setAccountMenuOpen(false);
                  if (!subscriptionUsage && !subscriptionUsageLoading) {
                    void onRefreshSubscriptionUsage(false);
                  }
                }
                setQuotaPopoverOpen(nextOpen);
              }}
              onRefresh={onRefreshSubscriptionUsage}
              onClearCooldown={onClearQuotaCooldown}
              onOpenQuotaSettings={() =>
                openSettings("quotas", "subscription-quota-config")
              }
            />

            <div className="flex shrink-0 items-center gap-0.5">
              <IconActionButton
                ref={notificationAnchorRef}
                icon="bell"
                label="通知中心"
                testId="v1-footer-notifications-btn"
                tooltipPlacement="top"
                dotTone={hasUnreadNotifications ? "brand" : null}
                dotTestId="v1-footer-notifications-dot"
                onClick={handleOpenNotifications}
              />
              <button
                type="button"
                data-testid="v1-footer-settings-btn"
                aria-label="设置中心"
                title="设置中心"
                onClick={() => openSettings("general")}
                className="gs-v2-dock-btn"
              >
                <StudioIcon name="settings" size="sm" />
              </button>
              <button
                type="button"
                data-testid="v1-footer-theme-toggle"
                aria-label={theme === "dark" ? "切换浅色主题" : "切换深色主题"}
                title={theme === "dark" ? "切换浅色主题" : "切换深色主题"}
                onClick={() => toggleTheme()}
                className="gs-v2-dock-btn"
              >
                <StudioIcon name={theme === "dark" ? "sun" : "moon"} size="sm" />
              </button>
              <div ref={accountContainerRef} className="relative flex items-center pl-0.5">
                {accountPopover}
                <button
                  type="button"
                  data-testid="account-menu-trigger"
                  aria-label="账户与设置菜单"
                  aria-haspopup="menu"
                  aria-expanded={accountMenuOpen}
                  onClick={() => {
                    setQuotaPopoverOpen(false);
                    setAccountMenuOpen((prev) => !prev);
                  }}
                  className={`relative flex h-7 w-7 items-center justify-center rounded-full transition-colors ${
                    accountMenuOpen
                      ? "ring-2 ring-[var(--brand)]"
                      : "hover:bg-[var(--sidebar-accent)]"
                  }`}
                >
                  <UserAvatar user={user} size="sm" testId="sidebar-user-avatar" />
                  {user?.mustChangePassword || hasRuntimeDrift ? (
                    <span
                      data-testid="avatar-security-dot"
                      className="absolute top-0 right-0 h-2 w-2 rounded-full bg-[var(--warning)]"
                    />
                  ) : null}
                </button>
              </div>
            </div>
          </div>
        </>
      )}

      {activeTab !== "settings" ? (
        <ProjectSwitcherPopover
          open={switcherOpen}
          projects={projects}
          activeProjectId={sidebarProjectId}
          pinnedProjectIds={v3?.pinnedProjectIds ?? []}
          attentionById={attentionById}
          runningCountById={runningCountById}
          onSelectProject={handleSelectProject}
          onOpenAllProjects={handleOpenAllProjects}
          onOpenProjectSettings={handleOpenProjectSettings}
          onCreateProject={() => openCreateProjectModal("idea")}
          onClose={() => setSwitcherOpen(false)}
          anchorRef={switcherTriggerRef}
        />
      ) : null}

      {!leftSidebarCollapsed ? (
        <PanelResizeHandle
          side="left"
          testId="left-sidebar-resize-handle"
          ariaLabel="调整左侧栏宽度"
          width={effectiveLeftSidebarWidth}
          minWidth={MIN_LEFT_SIDEBAR_WIDTH}
          maxWidth={leftSidebarMaxAllowed}
          defaultWidth={DEFAULT_LEFT_SIDEBAR_WIDTH}
          onWidthChange={setLeftSidebarWidth}
          onReset={resetLeftSidebarWidth}
          onResizeStart={onResizeStart}
          onResizeEnd={onResizeEnd}
        />
      ) : null}

      {createGroupOpen && sidebarProject ? (
        <Suspense fallback={null}>
          <LazyCreateGroupModal
            open={createGroupOpen}
            projectId={sidebarProject.id}
            members={enabledMembers}
            onClose={() => setCreateGroupOpen(false)}
            onCreated={(thread) => {
              setThreads((prev) => [
                thread,
                ...prev.filter((t) => t.id !== thread.id),
              ]);
              handleOpenGroup(thread.id);
            }}
          />
        </Suspense>
      ) : null}

      <DeleteProjectConfirmDialog
        open={deleteDialogOpen}
        project={sidebarProject}
        onCancel={() => setDeleteDialogOpen(false)}
      />
    </aside>
  );
}
