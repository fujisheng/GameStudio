import { useEffect, useMemo, useRef, useState } from "react";
import { StudioIcon } from "./icons";
import { StatusSignalIndicator } from "./ui/StatusSignalIndicator";
import { UserAvatar } from "./UserAvatar";
import { MemberAvatar } from "./MemberAvatar";
import type { Project, ProjectOrgMember, SubscriptionUsageSummary } from "@gamestudio/protocol";
import type { DispatchProjectOverviewItem } from "../lib/api";
import { MOTION_DURATIONS, useAnimatedPresence } from "../lib/motion";
import { MOBILE_PROJECT_SUBVIEWS } from "../lib/mobile-navigation";
import { buildProjectDrawerCompactMeta } from "../lib/mobile-home-presenter";
import { triggerHapticFeedback } from "../lib/runtime";
import { resolveProjectDispatchSignal } from "../lib/status-signals";
import { useScrollFeather } from "../lib/use-scroll-feather";
import type {
  ProjectDagState,
  ProjectViewMode,
  SettingsSection,
  StudioTab,
} from "../lib/store";

export interface MobileNavDrawerProps {
  open: boolean;
  onClose: () => void;
  activeTab: StudioTab;
  projectViewMode: ProjectViewMode;
  effectiveProjectId: string | null;
  projects: Project[];
  overviewByProjectId: Map<string, DispatchProjectOverviewItem>;
  dagByProject: Record<string, ProjectDagState>;
  knowledgeCountByProject: Record<string, number>;
  triageCount: number;
  globalRunningCount?: number;
  connectionLabel: string;
  canManageProjects: boolean;
  refreshingRuntime: boolean;
  isProjectOutcomeUnread?: (projectId: string) => boolean;
  isProjectSubviewUnread: (projectId: string, mode: ProjectViewMode) => boolean;
  markProjectOutcomeSeen?: (projectId: string) => void;
  markProjectSubviewSeen: (projectId: string, mode: ProjectViewMode) => void;
  onOpenGlobalHome: () => void;
  onOpenMemberTemplates?: () => void;
  orgSummaryByProject?: Record<string, { count: number; director: ProjectOrgMember | null }>;
  onSelectGlobalTab?: (tab: StudioTab) => void;
  showMemberTemplates?: boolean;
  teamVisibleByProject?: Record<string, boolean>;
  onSelectProjectChat: (projectId: string) => void;
  onOpenProjectView: (projectId: string, mode: ProjectViewMode) => void;
  onRefreshRuntime: () => void;
  onCreateProject: () => void;
  displayName: string;
  displayInitial?: string;
  avatarId?: string | null;
  avatarUrl?: string | null;
  username: string;
  roleLabel: string;
  mustChangePassword: boolean;
  loadingData: boolean;
  accountMenuOpen: boolean;
  onAccountMenuOpenChange: (open: boolean) => void;
  quotaPopoverOpen?: boolean;
  onQuotaPopoverOpenChange?: (open: boolean) => void;
  subscriptionUsage?: SubscriptionUsageSummary | null;
  subscriptionUsageLoading?: boolean;
  subscriptionUsageError?: string | null;
  onRefreshSubscriptionUsage?: (forceRefresh?: boolean) => Promise<void> | void;
  onClearQuotaCooldown?: (poolKey: string) => Promise<void> | void;
  onOpenSettings: (section: SettingsSection, anchorId?: string | null) => void;
  onOpenAccountModal: () => void;
  onRefreshAll: () => void;
  onReloadClientUi?: () => void;
  onRestartServer?: () => void;
  restartingServer?: boolean;
  onLogout: () => void;
}

export function MobileNavDrawer({
  open,
  onClose,
  activeTab,
  projectViewMode,
  effectiveProjectId,
  projects,
  overviewByProjectId,
  dagByProject,
  knowledgeCountByProject,
  triageCount,
  globalRunningCount = 0,
  connectionLabel,
  canManageProjects,
  refreshingRuntime,
  isProjectOutcomeUnread,
  isProjectSubviewUnread,
  markProjectOutcomeSeen,
  markProjectSubviewSeen,
  onOpenGlobalHome,
  onOpenMemberTemplates,
  orgSummaryByProject,
  onSelectGlobalTab,
  showMemberTemplates = false,
  teamVisibleByProject,
  onSelectProjectChat,
  onOpenProjectView,
  onRefreshRuntime,
  onCreateProject,
  displayName,
  displayInitial: _displayInitial,
  avatarId,
  avatarUrl,
  username,
  roleLabel,
  mustChangePassword,
  loadingData,
  accountMenuOpen,
  onAccountMenuOpenChange,
  quotaPopoverOpen = false,
  onQuotaPopoverOpenChange,
  subscriptionUsage: _subscriptionUsage,
  subscriptionUsageLoading: _subscriptionUsageLoading,
  subscriptionUsageError: _subscriptionUsageError,
  onRefreshSubscriptionUsage: _onRefreshSubscriptionUsage,
  onClearQuotaCooldown: _onClearQuotaCooldown,
  onOpenSettings,
  onOpenAccountModal,
  onRefreshAll,
  onReloadClientUi,
  onRestartServer,
  restartingServer = false,
  onLogout,
}: MobileNavDrawerProps) {
  const presence = useAnimatedPresence(open, MOTION_DURATIONS.panel);
  const accountMenuPresence = useAnimatedPresence(
    open && accountMenuOpen,
    MOTION_DURATIONS.fast,
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedProjects, setExpandedProjects] = useState<
    Record<string, boolean>
  >({});
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const footerRef = useRef<HTMLDivElement | null>(null);
  const { scrollRef: drawerNavScrollRef } = useScrollFeather<HTMLElement>();

  useEffect(() => {
    if (!open) {
      setSearchQuery("");
    }
  }, [open]);

  useEffect(() => {
    const defaultId = effectiveProjectId ?? projects[0]?.id ?? null;
    if (!defaultId) {
      return;
    }
    setExpandedProjects((prev) => {
      if (Object.keys(prev).length === 0) {
        return { [defaultId]: true };
      }
      return prev;
    });
  }, [effectiveProjectId, projects]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !quotaPopoverOpen) {
        if (accountMenuOpen) {
          onAccountMenuOpenChange(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    open,
    accountMenuOpen,
    quotaPopoverOpen,
    onAccountMenuOpenChange,
    onClose,
  ]);

  useEffect(() => {
    if (!accountMenuOpen) {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      if (
        footerRef.current &&
        !footerRef.current.contains(event.target as Node)
      ) {
        onAccountMenuOpenChange(false);
      }
    };
    window.addEventListener("mousedown", handlePointerDown);
    return () => window.removeEventListener("mousedown", handlePointerDown);
  }, [accountMenuOpen, onAccountMenuOpenChange]);

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      return projects;
    }
    return projects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.slug.toLowerCase().includes(q) ||
        p.engineType.toLowerCase().includes(q),
    );
  }, [projects, searchQuery]);

  if (!presence.mounted) {
    return null;
  }

  const inGlobalHome = activeTab === "global_home";
  const inProjectScope = activeTab === "chat";
  const showSearch = projects.length >= 6;

  return (
    <div className="fixed inset-0 z-40 flex lg:hidden">
      <div
        data-testid="mobile-drawer-scrim"
        data-motion-state={presence.phase}
        onClick={() => {
          void triggerHapticFeedback("light");
          onAccountMenuOpenChange(false);
          onClose();
        }}
        className="gs-sheet-backdrop gs-modal-scrim fixed inset-0"
      />

      <aside
        data-testid="mobile-nav-drawer"
        data-motion-state={presence.phase}
        role="dialog"
        aria-modal="true"
        aria-label="项目维度导航抽屉"
        onTouchStart={(e) => {
          const t = e.touches[0];
          if (t) {
            touchStartRef.current = { x: t.clientX, y: t.clientY };
          }
        }}
        onTouchEnd={(e) => {
          const start = touchStartRef.current;
          const end = e.changedTouches[0];
          touchStartRef.current = null;
          if (!start || !end) return;
          const dx = end.clientX - start.x;
          const dy = Math.abs(end.clientY - start.y);
          if (dy < 48 && dx < -52) {
            void triggerHapticFeedback("light");
            onAccountMenuOpenChange(false);
            onClose();
          }
        }}
        className="gs-mobile-drawer-panel gs-sidebar relative z-10 flex h-full w-[304px] max-w-[84vw] flex-col overflow-hidden border-r border-[var(--gs-border)] pt-safe"
      >
        {/* Drawer Header */}
        <div className="flex h-[48px] shrink-0 items-center justify-between gap-2 border-b border-[var(--gs-hairline)] pl-3.5 pr-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <span className="gs-brand-mark h-6 w-6 shrink-0" aria-hidden="true">
              <StudioIcon name="brand-mark" size="lg" weight="bold" />
            </span>
            <span className="truncate text-[13.5px] font-semibold tracking-[-0.02em] text-[var(--gs-text)]">
              GameStudio
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <span
              data-testid="mobile-drawer-connection-pill"
              className="gs-badge gs-badge-neutral px-2 py-0.5 text-[10.5px]"
            >
              {connectionLabel}
            </span>
            <button
              type="button"
              data-testid="mobile-drawer-close"
              title="收起导航抽屉"
              aria-label="收起导航抽屉"
              onClick={() => {
                void triggerHapticFeedback("light");
                onAccountMenuOpenChange(false);
                onClose();
              }}
              className="gs-icon-btn inline-flex h-8 w-8 items-center justify-center rounded-lg gs-text-muted hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text)] transition active:scale-95"
            >
              <StudioIcon name="close" size="md" />
            </button>
          </div>
        </div>

        {/* Scrollable Nav: Global Home Link + Collapsible Project Tree */}
        <nav
          ref={drawerNavScrollRef}
          aria-label="项目与全局导航树"
          className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane gs-scroll-feather px-2.5 py-2.5 space-y-2.5 text-[13px]"
        >
          <div data-testid="drawer-global-section" className="space-y-0.5">
            <button
              type="button"
              data-testid="drawer-global-home"
              data-active={inGlobalHome ? "true" : "false"}
              onClick={() => {
                void triggerHapticFeedback("selection");
                onOpenGlobalHome();
                onAccountMenuOpenChange(false);
                onClose();
              }}
              className="gs-sidebar-leaf flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-[13px] transition"
            >
              <span className="inline-flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
                <StudioIcon
                  name="home"
                  size="md"
                  weight={inGlobalHome ? "duotone" : "regular"}
                  tone={inGlobalHome ? "primary" : "muted"}
                />
                <span className="truncate">全局中心</span>
              </span>
              <span className="flex shrink-0 items-center gap-1.5">
                {globalRunningCount > 0 && (
                  <span className="inline-flex items-center gap-1 text-[11px] gs-text-muted tabular-nums">
                    <span className="gs-dot gs-dot-success gs-dot-breathe h-1.5 w-1.5" />
                    <span>{globalRunningCount}</span>
                  </span>
                )}
                {triageCount > 0 && (
                  <span className="gs-badge gs-badge-warning px-1.5 py-0.5 text-[10px] font-semibold shrink-0 tabular-nums">
                    {triageCount}
                  </span>
                )}
              </span>
            </button>
            {onSelectGlobalTab ? (
              <div className="pt-0.5 space-y-0.5">
                {(
                  [
                    { tab: "global_board", label: "项目总览", icon: "layers" },
                    { tab: "global_chat", label: "通用调度", icon: "sparkles" },
                    { tab: "triage", label: "待我拍板", icon: "zap" },
                    { tab: "capabilities", label: "通用能力库", icon: "blocks" },
                    ...(showMemberTemplates || Boolean(onOpenMemberTemplates)
                      ? ([{ tab: "member_templates", label: "机器人模板", icon: "users" }] as const)
                      : []),
                  ] as const
                ).map((item) => {
                  const isItemActive =
                    item.tab === "triage"
                      ? activeTab === "triage" || activeTab === "inbox"
                      : activeTab === item.tab;
                  return (
                    <button
                      key={item.tab}
                      type="button"
                      data-testid={`mobile-drawer-nav-${item.tab}`}
                      data-active={isItemActive ? "true" : "false"}
                      onClick={() => {
                        void triggerHapticFeedback("selection");
                        if (item.tab === "member_templates" && onOpenMemberTemplates) {
                          onOpenMemberTemplates();
                        } else {
                          onSelectGlobalTab(item.tab);
                        }
                        onAccountMenuOpenChange(false);
                        onClose();
                      }}
                      className="gs-sidebar-leaf flex min-h-[34px] w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-[12.5px] transition"
                    >
                      <span className="inline-flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
                        <StudioIcon
                          name={item.icon}
                          size="md"
                          weight={isItemActive ? "duotone" : "regular"}
                          tone={
                            item.tab === "triage" && triageCount > 0
                              ? "warning"
                              : isItemActive
                                ? "primary"
                                : "muted"
                          }
                        />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {item.tab === "triage" && triageCount > 0 && (
                        <span className="gs-badge gs-badge-warning px-1.5 py-0 text-[10px] font-semibold shrink-0 tabular-nums">
                          {triageCount}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ) : onOpenMemberTemplates ? (
              <button
                type="button"
                data-testid="drawer-global-member-templates"
                data-active={activeTab === "member_templates" ? "true" : "false"}
                onClick={() => {
                  void triggerHapticFeedback("selection");
                  onOpenMemberTemplates();
                  onAccountMenuOpenChange(false);
                  onClose();
                }}
                className="gs-sidebar-leaf mt-0.5 flex min-h-[38px] w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-[13px] transition"
              >
                <span className="inline-flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
                  <StudioIcon
                    name="users"
                    size="md"
                    weight={activeTab === "member_templates" ? "duotone" : "regular"}
                    tone={activeTab === "member_templates" ? "primary" : "muted"}
                  />
                  <span className="truncate">机器人模板</span>
                </span>
              </button>
            ) : null}
          </div>

          <div className="gs-sidebar-divider mx-1" aria-hidden="true" />

          <div data-testid="drawer-projects-section" className="space-y-1.5">
            <div className="flex items-center justify-between gap-1 px-2">
              <span className="gs-section-label">
                我的项目 ({projects.length})
              </span>
              {canManageProjects && (
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    data-testid="drawer-refresh-runtime-button"
                    title="刷新项目状态"
                    aria-label="刷新项目状态"
                    disabled={refreshingRuntime}
                    onClick={() => {
                      void triggerHapticFeedback("light");
                      onRefreshRuntime();
                    }}
                    className="gs-icon-btn gs-nav-item inline-flex h-8 w-8 items-center justify-center rounded-lg gs-text-muted transition disabled:opacity-50"
                  >
                    <StudioIcon
                      name="refresh"
                      size="md"
                      spin={refreshingRuntime}
                    />
                  </button>
                  <button
                    type="button"
                    data-testid="drawer-new-project-button"
                    title="新建项目"
                    aria-label="新建项目"
                    onClick={() => {
                      void triggerHapticFeedback("light");
                      onClose();
                      onCreateProject();
                    }}
                    className="gs-icon-btn gs-nav-item inline-flex h-8 w-8 items-center justify-center rounded-lg gs-text-muted transition"
                  >
                    <StudioIcon name="plus" size="md" />
                  </button>
                </div>
              )}
            </div>

            {showSearch && (
              <div className="px-1">
                <div className="gs-wiki-search-shell relative flex items-center rounded-lg px-2.5">
                  <StudioIcon
                    name="search"
                    size="xs"
                    tone="muted"
                    className="shrink-0"
                  />
                  <input
                    type="text"
                    data-testid="mobile-drawer-project-search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="筛选项目…"
                    className="w-full bg-transparent px-1.5 py-1.5 text-base sm:text-xs text-[var(--gs-text)] placeholder:text-[var(--gs-text-muted)] focus:outline-none"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      aria-label="清空项目筛选"
                      onClick={() => setSearchQuery("")}
                      className="gs-text-muted hover:text-[var(--gs-text)]"
                    >
                      <StudioIcon name="close" size="xs" />
                    </button>
                  )}
                </div>
              </div>
            )}

            {projects.length === 0 ? null : filteredProjects.length === 0 ? (
              <div className="rounded-xl border border-[var(--gs-hairline)] bg-[var(--gs-surface-subtle)] px-3 py-4 text-center text-xs gs-text-muted">
                未找到匹配项目
              </div>
            ) : (
              <div className="space-y-1">
                {filteredProjects.map((p) => {
                  const isCurrentProject =
                    inProjectScope && effectiveProjectId === p.id;
                  const isExpanded = Boolean(expandedProjects[p.id]);
                  const overview = overviewByProjectId.get(p.id);
                  const projectDags = dagByProject[p.id]?.tasks ?? [];
                  const totalTasks =
                    (overview?.totalJobsCount ?? 0) + projectDags.length;
                  const doneTasks =
                    (overview?.doneJobsCount ?? 0) +
                    projectDags.filter(
                      (t) => t.status === "done" || t.status === "cancelled",
                    ).length;
                  const activeCount =
                    (overview?.activeWorkersCount ?? 0) +
                    projectDags.filter(
                      (t) => t.status === "in_progress" || t.status === "queued",
                    ).length;
                  const wikiCount = knowledgeCountByProject[p.id];
                  const compactMeta = buildProjectDrawerCompactMeta({
                    runningCount: overview?.runningCount ?? activeCount,
                    pendingDecisionCount: overview?.pendingDecisionCount ?? 0,
                    projectStatus: p.status,
                  });
                  const projSignal = resolveProjectDispatchSignal({
                    threadStatus: overview?.status,
                    projectStatus: p.status,
                    pendingDecisionCount: overview?.pendingDecisionCount,
                    hasUnreadCompletion: isProjectOutcomeUnread?.(p.id) ?? false,
                  });

                  return (
                    <div
                      key={p.id}
                      data-testid={`drawer-project-group-${p.slug}`}
                      className="space-y-0.5"
                    >
                      <div
                        className={`flex min-h-[38px] min-w-0 items-center gap-1 rounded-[9px] px-1 py-0.5 transition ${
                          isCurrentProject
                            ? "font-semibold text-[var(--gs-text)] hover:bg-[var(--gs-accent-soft)]"
                            : "gs-nav-item"
                        }`}
                      >
                        <button
                          type="button"
                          data-testid={`drawer-project-toggle-${p.slug}`}
                          aria-label={
                            isExpanded ? `折叠 ${p.name}` : `展开 ${p.name}`
                          }
                          aria-expanded={isExpanded}
                          onClick={() => {
                            void triggerHapticFeedback("selection");
                            setExpandedProjects((prev) => ({
                              ...prev,
                              [p.id]: !prev[p.id],
                            }));
                          }}
                          className="gs-icon-btn inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md gs-text-muted hover:text-[var(--gs-text)] transition"
                        >
                          <StudioIcon
                            name="chevron-right"
                            size="xs"
                            className="gs-chevron"
                            data-open={isExpanded ? "true" : "false"}
                          />
                        </button>

                        <button
                          type="button"
                          data-testid={`drawer-project-${p.slug}`}
                          title={p.name}
                          onClick={() => {
                            void triggerHapticFeedback("selection");
                            setExpandedProjects((prev) => ({
                              ...prev,
                              [p.id]: true,
                            }));
                            markProjectOutcomeSeen?.(p.id);
                            onSelectProjectChat(p.id);
                            onAccountMenuOpenChange(false);
                            onClose();
                          }}
                          className="flex flex-1 min-w-0 items-center justify-between gap-1.5 py-1 pr-1.5 text-left"
                        >
                          <span className="min-w-0 truncate text-[13px]">
                            {p.name}
                          </span>
                          <span className="flex shrink-0 items-center gap-1.5 text-[11px] tabular-nums">
                            {compactMeta && (
                              <span
                                className={
                                  compactMeta.tone === "warning"
                                    ? "gs-status-text-warning font-medium"
                                    : "gs-text-muted font-medium"
                                }
                              >
                                {compactMeta.count}
                              </span>
                            )}
                            <StatusSignalIndicator signal={projSignal} />
                            {p.status === "paused" && (
                              <span className="gs-badge gs-badge-neutral px-1.5 py-0.5 text-[10px]">
                                暂停
                              </span>
                            )}
                          </span>
                        </button>
                      </div>

                      {isExpanded && (
                        <div
                          data-testid={`drawer-project-tree-${p.slug}`}
                          className="ml-3.5 border-l border-[var(--gs-hairline)] pl-2.5 py-0.5 space-y-0.5"
                        >
                          {MOBILE_PROJECT_SUBVIEWS.filter(
                            (sub) =>
                              sub.id !== "team" ||
                              teamVisibleByProject === undefined ||
                              Boolean(teamVisibleByProject[p.id]),
                          ).map((sub) => {
                            const leafActive =
                              isCurrentProject && projectViewMode === sub.id;
                            const isUnread = isProjectSubviewUnread(
                              p.id,
                              sub.id,
                            );
                            const orgSummary = orgSummaryByProject?.[p.id];
                            const director = sub.id === "chat" ? orgSummary?.director : null;
                            const leafLabel =
                              sub.id === "chat" && director?.displayName
                                ? director.displayName
                                : sub.label;

                            return (
                              <div key={sub.id}>
                                <button
                                  type="button"
                                  data-testid={`drawer-project-${p.slug}-${sub.testIdSuffix}`}
                                  data-active={leafActive ? "true" : "false"}
                                  data-unread={isUnread ? "true" : "false"}
                                  onClick={() => {
                                    void triggerHapticFeedback("selection");
                                    markProjectOutcomeSeen?.(p.id);
                                    markProjectSubviewSeen(p.id, sub.id);
                                    onOpenProjectView(p.id, sub.id);
                                    onAccountMenuOpenChange(false);
                                    onClose();
                                  }}
                                  className="gs-sidebar-leaf flex min-h-[38px] w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-[12.5px] transition"
                                >
                                  <span className="inline-flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
                                    {director ? (
                                      <MemberAvatar
                                        kind={director.kind}
                                        avatar={director.avatar}
                                        displayName={director.displayName}
                                        size="xs"
                                        className="!h-[18px] !w-[18px] shrink-0"
                                      />
                                    ) : (
                                      <StudioIcon
                                        name={sub.icon}
                                        size="md"
                                        weight={leafActive ? "duotone" : "regular"}
                                        tone={leafActive ? "primary" : "muted"}
                                      />
                                    )}
                                    <span className="truncate">{leafLabel}</span>
                                  </span>

                                  {sub.id === "board" && totalTasks > 0 ? (
                                    <span className="text-[10.5px] gs-text-muted tabular-nums shrink-0">
                                      {doneTasks}/{totalTasks}
                                    </span>
                                  ) : sub.id === "team" && orgSummary && orgSummary.count > 0 ? (
                                    <span className="text-[10.5px] gs-text-muted tabular-nums shrink-0">
                                      {orgSummary.count}
                                    </span>
                                  ) : sub.id === "knowledge" &&
                                    typeof wikiCount === "number" &&
                                    wikiCount > 0 ? (
                                    <span className="text-[10.5px] gs-text-muted tabular-nums shrink-0">
                                      {wikiCount}
                                    </span>
                                  ) : isUnread ? (
                                    <span
                                      aria-label="有新动态"
                                      className="gs-sidebar-unread-dot shrink-0"
                                    />
                                  ) : null}
                                </button>
                                {sub.dividerAfter && (
                                  <div
                                    className="my-1 border-t border-[var(--gs-hairline)] opacity-70"
                                    aria-hidden="true"
                                  />
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </nav>

        {/* Codex Minimalist Drawer Footer: ONLY Account Trigger + Subscription Quota Dial */}
        <div
          ref={footerRef}
          data-testid="mobile-drawer-footer"
          className="relative shrink-0 border-t border-[var(--gs-hairline)] p-2 pb-safe bg-[var(--gs-sidebar)]"
        >
          {accountMenuPresence.mounted && (
            <div
              data-testid="mobile-drawer-account-popover"
              data-motion-state={accountMenuPresence.phase}
              role="menu"
              aria-label="账户与设置菜单"
              className="gs-surface-elevated gs-popover absolute bottom-[calc(100%+6px)] left-2 right-2 z-50 rounded-[12px] border border-[var(--gs-border-strong)] p-1.5 text-xs space-y-0.5"
            >
              <div className="flex items-center justify-between gap-2 px-2.5 py-2 border-b border-[var(--gs-hairline)] mb-1">
                <div className="flex items-center gap-2 min-w-0">
                  <UserAvatar
                    avatarId={avatarId}
                    avatarUrl={avatarUrl}
                    displayName={displayName}
                    size="md"
                  />
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-[var(--gs-text)]">
                      {displayName}
                    </div>
                    <div className="truncate text-[10.5px] gs-text-muted font-mono">
                      @{username}
                    </div>
                  </div>
                </div>
                <span className="gs-badge gs-badge-neutral px-1.5 py-0.5 text-[10px] shrink-0">
                  {roleLabel}
                </span>
              </div>

              <button
                type="button"
                role="menuitem"
                data-testid="mobile-drawer-nav-settings"
                onClick={() => {
                  onAccountMenuOpenChange(false);
                  onClose();
                  onOpenSettings("general");
                }}
                className="gs-nav-item flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition"
              >
                <StudioIcon name="settings" size="md" tone="muted" />
                <span>设置</span>
              </button>

              <button
                type="button"
                role="menuitem"
                data-testid="mobile-drawer-account-security"
                onClick={() => {
                  onAccountMenuOpenChange(false);
                  onClose();
                  onOpenAccountModal();
                }}
                className="gs-nav-item flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition"
              >
                <StudioIcon name="user-cog" size="md" tone="muted" />
                <span>账户与安全</span>
              </button>

              <button
                type="button"
                role="menuitem"
                data-testid="mobile-drawer-refresh-all"
                disabled={loadingData}
                onClick={() => {
                  onAccountMenuOpenChange(false);
                  onClose();
                  onRefreshAll();
                }}
                className="gs-nav-item flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition disabled:opacity-50"
              >
                <StudioIcon
                  name="refresh"
                  size="md"
                  tone="muted"
                  spin={loadingData}
                />
                <span>刷新全部数据</span>
              </button>

              {onReloadClientUi && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="mobile-drawer-reload-client-ui"
                  onClick={() => {
                    onAccountMenuOpenChange(false);
                    onClose();
                    onReloadClientUi();
                  }}
                  className="gs-nav-item flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition"
                >
                  <StudioIcon name="refresh" size="md" tone="muted" />
                  <span>刷新客户端界面</span>
                </button>
              )}

              {onRestartServer && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="mobile-drawer-restart-server"
                  disabled={restartingServer}
                  onClick={() => {
                    onAccountMenuOpenChange(false);
                    onClose();
                    onRestartServer();
                  }}
                  className="gs-nav-item flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition disabled:opacity-50"
                >
                  <StudioIcon
                    name="refresh"
                    size="md"
                    tone="muted"
                    spin={restartingServer}
                  />
                  <span>{restartingServer ? "正在重启服务端..." : "重启服务端"}</span>
                </button>
              )}

              <div className="my-1 border-t border-[var(--gs-hairline)]" />

              <button
                type="button"
                role="menuitem"
                data-testid="mobile-drawer-logout"
                onClick={() => {
                  onAccountMenuOpenChange(false);
                  onClose();
                  onLogout();
                }}
                className="gs-nav-item flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:text-[var(--gs-danger)] transition"
              >
                <StudioIcon name="logout" size="md" />
                <span>退出登录</span>
              </button>
            </div>
          )}

          <div className="flex items-center gap-1 min-w-0">
            <button
              type="button"
              data-testid="mobile-drawer-account-trigger"
              aria-haspopup="menu"
              aria-expanded={accountMenuOpen}
              onClick={() => {
                void triggerHapticFeedback("light");
                onQuotaPopoverOpenChange?.(false);
                onAccountMenuOpenChange(!accountMenuOpen);
              }}
              className={`flex flex-1 min-w-0 overflow-hidden items-center justify-between gap-2 rounded-[10px] px-2 py-1.5 text-left transition ${
                accountMenuOpen ? "gs-nav-item-active" : "gs-nav-item"
              }`}
            >
              <span className="flex flex-1 items-center gap-2.5 min-w-0 overflow-hidden">
                <span className="relative inline-flex shrink-0">
                  <UserAvatar
                    avatarId={avatarId}
                    avatarUrl={avatarUrl}
                    displayName={displayName}
                    size="md"
                    testId="mobile-drawer-user-avatar"
                  />
                  {mustChangePassword && (
                    <span className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full gs-dot-warning ring-2 ring-[var(--gs-sidebar)]" />
                  )}
                </span>
                <span className="min-w-0 flex-1 overflow-hidden">
                  <span
                    title={displayName}
                    className="block truncate text-xs font-medium leading-tight text-[var(--gs-text)]"
                  >
                    {displayName}
                  </span>
                  <span
                    title={`@${username}`}
                    className="block truncate text-[10px] gs-text-muted font-mono leading-tight mt-0.5"
                  >
                    @{username}
                  </span>
                </span>
              </span>
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
}
