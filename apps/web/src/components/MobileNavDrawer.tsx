import { useEffect, useMemo, useRef, useState } from "react";
import { StudioIcon } from "./icons";
import { UserAvatar } from "./UserAvatar";
import type { Project, ProjectOrgMember, SubscriptionUsageSummary } from "@gamestudio/protocol";
import type { DispatchProjectOverviewItem } from "../lib/api";
import { MOTION_DURATIONS, useAnimatedPresence } from "../lib/motion";
import { triggerHapticFeedback } from "../lib/runtime";
import { useScrollFeather } from "../lib/use-scroll-feather";
import { useOptionalWorkspaceV3 } from "../lib/v3/workspace-context";
import type {
  ProjectDagState,
  ProjectViewMode,
  SettingsSection,
  StudioTab,
} from "../lib/store";

const ENGINE_LABELS: Record<string, string> = {
  unity: "Unity",
  godot: "Godot",
  unreal: "Unreal",
  web: "Web",
  custom: "自定义",
};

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

/**
 * UI v3 移动端精简项目切换抽屉（对齐 core-mobile-project-switcher.svg / ext-m-nav-drawer.svg）：
 * 全局总览 + 项目切换（当前项目提供「项目看板 / 沟通」快捷入口）+ 成员模板 + 全局设置 + Codex 极简账户页脚。
 */
export function MobileNavDrawer({
  open,
  onClose,
  activeTab,
  projectViewMode,
  effectiveProjectId,
  projects,
  overviewByProjectId,
  dagByProject,
  triageCount,
  globalRunningCount = 0,
  connectionLabel,
  canManageProjects,
  refreshingRuntime,
  markProjectOutcomeSeen,
  markProjectSubviewSeen,
  onOpenGlobalHome,
  onOpenMemberTemplates,
  onSelectGlobalTab,
  showMemberTemplates = false,
  onSelectProjectChat,
  onOpenProjectView,
  onRefreshRuntime,
  onCreateProject,
  displayName,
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
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const footerRef = useRef<HTMLDivElement | null>(null);
  const { scrollRef: drawerNavScrollRef } = useScrollFeather<HTMLElement>();
  const v3 = useOptionalWorkspaceV3();

  useEffect(() => {
    if (!open) {
      setSearchQuery("");
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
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
  }, [open, accountMenuOpen, quotaPopoverOpen, onAccountMenuOpenChange, onClose]);

  useEffect(() => {
    if (!accountMenuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (footerRef.current && !footerRef.current.contains(event.target as Node)) {
        onAccountMenuOpenChange(false);
      }
    };
    window.addEventListener("mousedown", handlePointerDown);
    return () => window.removeEventListener("mousedown", handlePointerDown);
  }, [accountMenuOpen, onAccountMenuOpenChange]);

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return projects;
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

  const inGlobalHome = activeTab === "global_home" || activeTab === "global_board";
  const inProjectScope = activeTab === "chat";
  const isCommMode = projectViewMode === "comm" || projectViewMode === "chat";
  const showSearch = projects.length >= 6;
  const hasTemplatesEntry = showMemberTemplates || Boolean(onOpenMemberTemplates);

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
        aria-label="切换项目"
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
        <div className="flex h-[52px] shrink-0 items-center justify-between gap-2 border-b border-[var(--gs-hairline)] pl-3.5 pr-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="gs-brand-mark h-6 w-6 shrink-0" aria-hidden="true">
              <StudioIcon name="brand-mark" size="lg" weight="bold" />
            </span>
            <span className="truncate text-[14px] font-semibold tracking-[-0.02em] text-[var(--gs-text-strong)]">
              切换项目
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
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

        {/* Scrollable Content */}
        <nav
          ref={drawerNavScrollRef}
          aria-label="项目与全局导航"
          className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane gs-scroll-feather px-3 py-3 space-y-3 text-[13px]"
        >
          {/* Global Overview Entry */}
          <div data-testid="drawer-global-section">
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
              className={`flex w-full items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 text-left transition ${
                inGlobalHome
                  ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)] text-[var(--gs-text-strong)]"
                  : "border-[var(--gs-border)] bg-[var(--gs-surface)] text-[var(--gs-text)] hover:bg-[var(--gs-surface-hover)]"
              }`}
            >
              <span className="flex min-w-0 flex-1 items-center gap-2.5">
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)]">
                  <StudioIcon
                    name="grid-overview"
                    size="md"
                    weight={inGlobalHome ? "duotone" : "regular"}
                    tone={inGlobalHome ? "primary" : "muted"}
                  />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-semibold leading-tight">
                    全局总览
                  </span>
                  <span className="block truncate text-[11px] gs-text-muted leading-tight mt-0.5 tabular-nums">
                    {projects.length} 个项目
                    {globalRunningCount > 0 ? ` · ${globalRunningCount} 运行中` : ""}
                  </span>
                </span>
              </span>
              {triageCount > 0 ? (
                <span
                  data-testid="drawer-global-needs-you-badge"
                  className="gs-badge gs-badge-warning px-2 py-0.5 text-[10.5px] font-semibold shrink-0 tabular-nums"
                >
                  {triageCount}
                </span>
              ) : null}
            </button>
          </div>

          {/* Projects Section */}
          <div data-testid="drawer-projects-section" className="space-y-2">
            <div className="flex items-center justify-between gap-1 px-1">
              <span className="gs-section-label">我的项目 ({projects.length})</span>
              {canManageProjects ? (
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
                  className="gs-icon-btn gs-nav-item inline-flex h-7 w-7 items-center justify-center rounded-lg gs-text-muted transition disabled:opacity-50"
                >
                  <StudioIcon name="refresh" size="md" spin={refreshingRuntime} />
                </button>
              ) : null}
            </div>

            {showSearch ? (
              <div className="gs-wiki-search-shell relative flex items-center rounded-lg px-2.5">
                <StudioIcon name="search" size="xs" tone="muted" className="shrink-0" />
                <input
                  type="text"
                  data-testid="mobile-drawer-project-search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="筛选项目…"
                  className="w-full bg-transparent px-1.5 py-1.5 text-base sm:text-xs text-[var(--gs-text)] placeholder:text-[var(--gs-text-muted)] focus:outline-none"
                />
                {searchQuery ? (
                  <button
                    type="button"
                    aria-label="清空项目筛选"
                    onClick={() => setSearchQuery("")}
                    className="gs-text-muted hover:text-[var(--gs-text)]"
                  >
                    <StudioIcon name="close" size="xs" />
                  </button>
                ) : null}
              </div>
            ) : null}

            {projects.length === 0 ? null : filteredProjects.length === 0 ? (
              <div className="rounded-xl border border-[var(--gs-hairline)] bg-[var(--gs-surface-subtle)] px-3 py-4 text-center text-xs gs-text-muted">
                未找到匹配项目
              </div>
            ) : (
              <div className="space-y-1.5">
                {filteredProjects.map((p) => {
                  const isCurrentProject = inProjectScope && effectiveProjectId === p.id;
                  const overview = overviewByProjectId.get(p.id);
                  const attn = v3?.projectAttentionById?.[p.id];
                  const projectDags = dagByProject[p.id]?.tasks ?? [];
                  const runningCount = Math.max(
                    (overview?.runningCount ?? overview?.activeWorkersCount ?? 0) +
                      projectDags.filter((t) => t.status === "in_progress").length,
                    attn?.runningCount ?? 0,
                  );
                  const pendingCount = Math.max(
                    overview?.pendingDecisionCount ?? 0,
                    attn?.needsYouCount ?? 0,
                  );
                  const initial = (p.name.trim()[0] || p.slug[0] || "P").toUpperCase();
                  const engineLabel = ENGINE_LABELS[p.engineType] ?? p.engineType;
                  const statusText =
                    p.status === "paused"
                      ? "已暂停"
                      : runningCount > 0
                        ? `${runningCount} 运行中`
                        : "进行中";

                  return (
                    <div
                      key={p.id}
                      data-testid={`drawer-project-group-${p.slug}`}
                      className={`rounded-xl border transition ${
                        isCurrentProject
                          ? "border-[var(--gs-border-strong)] bg-[var(--gs-surface)]"
                          : "border-transparent hover:bg-[var(--gs-surface-hover)]"
                      }`}
                    >
                      <button
                        type="button"
                        data-testid={`drawer-project-${p.slug}`}
                        data-active={isCurrentProject ? "true" : "false"}
                        onClick={() => {
                          void triggerHapticFeedback("selection");
                          markProjectOutcomeSeen?.(p.id);
                          onSelectProjectChat(p.id);
                          onAccountMenuOpenChange(false);
                          onClose();
                        }}
                        className="flex w-full items-center gap-2.5 px-2.5 py-2 text-left"
                      >
                        <span className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--gs-border)] bg-[var(--gs-card,var(--gs-surface-elevated))] text-[13px] font-semibold text-[var(--gs-text-strong)]">
                          <span>{initial}</span>
                          {pendingCount > 0 || runningCount > 0 ? (
                            <span
                              aria-hidden="true"
                              className={`absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full ring-2 ring-[var(--gs-sidebar)] ${
                                pendingCount > 0 ? "gs-dot-warning" : "gs-dot-success gs-dot-breathe"
                              }`}
                            />
                          ) : null}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-semibold text-[var(--gs-text-strong)]">
                            {p.name}
                          </span>
                          <span className="block truncate text-[11px] gs-text-muted">
                            {engineLabel} · {statusText}
                          </span>
                        </span>
                        {p.status === "paused" ? (
                          <span className="gs-badge gs-badge-neutral px-1.5 py-0.5 text-[10px] shrink-0">
                            暂停
                          </span>
                        ) : null}
                        {pendingCount > 0 ? (
                          <span className="gs-badge gs-badge-warning px-1.5 py-0.5 text-[10px] font-semibold shrink-0 tabular-nums">
                            {pendingCount}
                          </span>
                        ) : null}
                      </button>

                      {isCurrentProject ? (
                        <div className="grid grid-cols-2 gap-1.5 px-2.5 pb-2.5 pt-0.5">
                          <button
                            type="button"
                            data-testid={`drawer-project-${p.slug}-board`}
                            data-active={!isCommMode ? "true" : "false"}
                            onClick={() => {
                              void triggerHapticFeedback("selection");
                              markProjectOutcomeSeen?.(p.id);
                              markProjectSubviewSeen(p.id, "overview");
                              onOpenProjectView(p.id, "overview");
                              onAccountMenuOpenChange(false);
                              onClose();
                            }}
                            className={`flex h-8 items-center justify-center gap-1.5 rounded-lg border text-[12px] font-medium transition ${
                              !isCommMode
                                ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)] text-[var(--gs-text-strong)]"
                                : "border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] text-[var(--gs-text-muted)]"
                            }`}
                          >
                            <StudioIcon name="kanban" size="xs" />
                            <span>项目看板</span>
                          </button>
                          <button
                            type="button"
                            data-testid={`drawer-project-${p.slug}-comm`}
                            data-active={isCommMode ? "true" : "false"}
                            onClick={() => {
                              void triggerHapticFeedback("selection");
                              markProjectOutcomeSeen?.(p.id);
                              markProjectSubviewSeen(p.id, "comm");
                              onOpenProjectView(p.id, "comm");
                              onAccountMenuOpenChange(false);
                              onClose();
                            }}
                            className={`flex h-8 items-center justify-center gap-1.5 rounded-lg border text-[12px] font-medium transition ${
                              isCommMode
                                ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)] text-[var(--gs-text-strong)]"
                                : "border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] text-[var(--gs-text-muted)]"
                            }`}
                          >
                            <StudioIcon name="message" size="xs" />
                            <span>沟通</span>
                          </button>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}

            {canManageProjects ? (
              <button
                type="button"
                data-testid="drawer-new-project-button"
                title="新建或导入项目"
                aria-label="新建或导入项目"
                onClick={() => {
                  void triggerHapticFeedback("light");
                  onClose();
                  onCreateProject();
                }}
                className="flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-[var(--gs-border-strong)] bg-transparent text-[12.5px] font-medium text-[var(--gs-text-muted)] transition hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text-strong)]"
              >
                <StudioIcon name="plus" size="sm" />
                <span>新建 / 导入项目</span>
              </button>
            ) : null}
          </div>

          <div className="gs-sidebar-divider mx-1" aria-hidden="true" />

          {/* Secondary Links */}
          <div className="space-y-1">
            {hasTemplatesEntry ? (
              <button
                type="button"
                data-testid="drawer-global-member-templates"
                data-active={activeTab === "member_templates" ? "true" : "false"}
                onClick={() => {
                  void triggerHapticFeedback("selection");
                  if (onOpenMemberTemplates) {
                    onOpenMemberTemplates();
                  } else if (onSelectGlobalTab) {
                    onSelectGlobalTab("member_templates");
                  }
                  onAccountMenuOpenChange(false);
                  onClose();
                }}
                className="gs-sidebar-leaf flex min-h-[38px] w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] transition"
              >
                <StudioIcon
                  name="blocks"
                  size="md"
                  weight={activeTab === "member_templates" ? "duotone" : "regular"}
                  tone={activeTab === "member_templates" ? "primary" : "muted"}
                />
                <span className="truncate">成员模板</span>
              </button>
            ) : null}
            <button
              type="button"
              data-testid="drawer-global-settings"
              data-active={activeTab === "settings" ? "true" : "false"}
              onClick={() => {
                void triggerHapticFeedback("selection");
                onAccountMenuOpenChange(false);
                onClose();
                onOpenSettings("general");
              }}
              className="gs-sidebar-leaf flex min-h-[38px] w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] transition"
            >
              <StudioIcon
                name="settings"
                size="md"
                weight={activeTab === "settings" ? "duotone" : "regular"}
                tone={activeTab === "settings" ? "primary" : "muted"}
              />
              <span className="truncate">全局设置</span>
            </button>
          </div>
        </nav>

        {/* Codex Minimalist Drawer Footer: ONLY Account Trigger + Popover Menu */}
        <div
          ref={footerRef}
          data-testid="mobile-drawer-footer"
          className="relative shrink-0 border-t border-[var(--gs-hairline)] p-2 pb-safe bg-[var(--gs-sidebar)]"
        >
          {accountMenuPresence.mounted ? (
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
                <StudioIcon name="refresh" size="md" tone="muted" spin={loadingData} />
                <span>刷新全部数据</span>
              </button>

              {onReloadClientUi ? (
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
              ) : null}

              {onRestartServer ? (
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
                  <StudioIcon name="refresh" size="md" tone="muted" spin={restartingServer} />
                  <span>{restartingServer ? "正在重启服务端..." : "重启服务端"}</span>
                </button>
              ) : null}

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
          ) : null}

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
                  {mustChangePassword ? (
                    <span className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full gs-dot-warning ring-2 ring-[var(--gs-sidebar)]" />
                  ) : null}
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
