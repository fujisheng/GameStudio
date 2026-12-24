import { useEffect, useMemo, useRef, type RefObject } from "react";
import {
  deriveWorkspaceMode,
  readBoardLastSubview,
} from "../../../lib/v3/workspace-state";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import { useOptionalStudio } from "../../../lib/store";
import { useAnimatedPresence } from "../../../lib/motion";
import { StudioIcon } from "../../icons";
import { UserAvatar } from "../../UserAvatar";
import { CountBadge } from "../../ui/Badge";
import { StatusDot } from "../../ui/StatusDot";

export interface ProjectRailProps {
  accountMenuOpen: boolean;
  setAccountMenuOpen: (next: boolean | ((prev: boolean) => boolean)) => void;
  accountMenuRef: RefObject<HTMLDivElement | null>;
  setQuotaPopoverOpen: (open: boolean) => void;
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
}

/**
 * UI v3 桌面左侧 56px 项目导航栏（ProjectRail）：
 * - 顶部固定「全局总览」+ 跨项目待拍板琥珀角标
 * - 项目图标（置顶在前）+ 3px 钢蓝激活条 + 状态点
 * - 虚线「+」新建项目
 * - 底部：模板库 / 帮助 / 账户头像（account-menu-trigger + account-menu-popover）
 */
export function ProjectRail({
  accountMenuOpen,
  setAccountMenuOpen,
  accountMenuRef,
  setQuotaPopoverOpen,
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
}: ProjectRailProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const accountMenuPresence = useAnimatedPresence(accountMenuOpen);
  const localRef = useRef<HTMLDivElement | null>(null);
  const containerRef = accountMenuRef ?? localRef;

  useEffect(() => {
    if (!accountMenuOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(ev.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    return () => window.removeEventListener("mousedown", onPointerDown);
  }, [accountMenuOpen, containerRef, setAccountMenuOpen]);

  const sortedProjects = useMemo(() => {
    const projects = studio?.projects ?? [];
    const pinnedSet = new Set(v3?.pinnedProjectIds ?? []);
    return [...projects].sort((a, b) => {
      const pa = pinnedSet.has(a.id) ? 0 : 1;
      const pb = pinnedSet.has(b.id) ? 0 : 1;
      if (pa !== pb) return pa - pb;
      return b.priority - a.priority;
    });
  }, [studio?.projects, v3?.pinnedProjectIds]);

  const pulseById = useMemo(() => {
    return new Map(
      (studio?.dispatchOverview.projects ?? []).map((p) => [p.projectId, p]),
    );
  }, [studio?.dispatchOverview.projects]);

  if (!studio) return null;

  const {
    activeTab,
    selectedProjectId,
    projectViewMode,
    user,
    theme,
    toggleTheme,
    openSettings,
    setAccountModalOpen,
    setActiveTab,
    openProjectView,
    openCreateProjectModal,
    refreshAll,
    refreshRuntimeAndDispatch,
    loadingData,
    logout,
    can,
    serverRestartState,
    reopenOnboarding,
  } = studio;

  const isGlobalActive = activeTab !== "chat";
  const needsYouCount = v3?.needsYouCount ?? 0;

  return (
    <aside
      data-testid="project-rail"
      aria-label="项目导航栏"
      className="gs-v3-rail hidden lg:flex w-[56px] shrink-0 flex-col items-center justify-between py-2.5 select-none"
    >
      {/* Top: Global overview + project tiles */}
      <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-2 overflow-hidden">
        <button
          type="button"
          data-testid="project-rail-global"
          aria-label="全局总览"
          title="全局总览"
          aria-current={isGlobalActive ? "page" : undefined}
          onClick={() => {
            if (v3) {
              v3.openGlobalOverview();
            } else {
              setActiveTab("global_board");
            }
          }}
          className={`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] transition-colors ${
            isGlobalActive
              ? "bg-[var(--gs-sidebar-active)] text-[var(--gs-text-strong)]"
              : "bg-transparent text-[var(--gs-text-muted)] hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text-strong)]"
          }`}
        >
          {isGlobalActive ? (
            <span className="gs-v3-rail-active-bar" aria-hidden="true" />
          ) : null}
          <StudioIcon name="grid-overview" size="md" />
          {needsYouCount > 0 ? (
            <span className="pointer-events-none absolute -top-1 -right-1">
              <CountBadge
                count={needsYouCount}
                tone="warning"
                size="sm"
                label="待我拍板"
                testId="project-rail-needs-you-badge"
              />
            </span>
          ) : null}
        </button>

        <div className="h-px w-7 shrink-0 bg-[var(--gs-border)]" aria-hidden="true" />

        <nav
          aria-label="项目列表"
          className="flex min-h-0 w-full flex-1 flex-col items-center gap-2 overflow-y-auto px-2 py-0.5"
        >
          {sortedProjects.map((proj) => {
            const active = activeTab === "chat" && selectedProjectId === proj.id;
            const attn = v3?.projectAttentionById?.[proj.id];
            const dp = pulseById.get(proj.id);
            const projectNeedsYouCount = attn
              ? attn.needsYouCount
              : (dp?.pendingDecisionCount ?? 0);
            const hasNeedsYou = attn ? attn.hasNeedsYou : projectNeedsYouCount > 0;
            const isRunning = attn
              ? attn.isRunning
              : (dp?.runningCount ?? dp?.activeWorkersCount ?? 0) > 0;
            const initial = (proj.name.trim()[0] || proj.slug[0] || "P").toUpperCase();

            return (
              <button
                key={proj.id}
                type="button"
                data-testid={`project-rail-item-${proj.id}`}
                data-status-signal={hasNeedsYou ? "waiting_for_user" : isRunning ? "running" : "idle"}
                data-needs-you-count={String(projectNeedsYouCount)}
                aria-label={proj.name}
                title={
                  hasNeedsYou
                    ? `${proj.name}（${projectNeedsYouCount} 项待拍板）`
                    : proj.name
                }
                aria-current={active ? "page" : undefined}
                onClick={() => {
                  const targetView =
                    activeTab === "chat" &&
                    (projectViewMode === "knowledge" ||
                      projectViewMode === "reports" ||
                      projectViewMode === "skills" ||
                      projectViewMode === "team" ||
                      projectViewMode === "board")
                      ? projectViewMode
                      : activeTab === "chat" && deriveWorkspaceMode(projectViewMode) === "comm"
                        ? "comm"
                        : readBoardLastSubview(proj.id) || "overview";
                  openProjectView(proj.id, targetView, { navigationMode: "peer" });
                }}
                className={`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border text-[13px] font-semibold transition-colors ${
                  active
                    ? "border-[var(--gs-border-strong)] bg-[var(--gs-sidebar-active)] text-[var(--gs-text-strong)]"
                    : "border-[var(--gs-border)] bg-[var(--gs-card)] text-[var(--gs-text)] hover:border-[var(--gs-border-strong)] hover:bg-[var(--gs-surface-hover)]"
                }`}
              >
                {active ? (
                  <span className="gs-v3-rail-active-bar" aria-hidden="true" />
                ) : null}
                <span>{initial}</span>
                {hasNeedsYou || isRunning ? (
                  <span
                    data-status-signal={hasNeedsYou ? "attention" : "in_progress"}
                    className="pointer-events-none absolute -top-0.5 -right-0.5 flex"
                  >
                    <StatusDot
                      tone={hasNeedsYou ? "warning" : "success"}
                      size={7}
                      pulse={isRunning}
                      ring
                    />
                  </span>
                ) : null}
              </button>
            );
          })}

          <button
            type="button"
            data-testid="project-rail-create"
            aria-label="新建项目"
            title="新建项目"
            onClick={() => openCreateProjectModal("idea")}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-dashed border-[var(--gs-border-strong)] bg-transparent text-[var(--gs-text-muted)] transition-colors hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text-strong)]"
          >
            <StudioIcon name="plus" size="sm" />
          </button>
        </nav>
      </div>

      {/* Bottom: templates, help, account avatar */}
      <div className="flex w-full shrink-0 flex-col items-center gap-1.5 pt-2">
        <div className="mb-1 h-px w-7 bg-[var(--gs-border)]" aria-hidden="true" />

        <button
          type="button"
          data-testid="project-rail-templates"
          aria-label="成员模板与能力"
          title="成员模板与能力"
          onClick={() => setActiveTab("member_templates")}
          className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
            activeTab === "member_templates" || activeTab === "capabilities"
              ? "bg-[var(--gs-sidebar-active)] text-[var(--gs-text-strong)]"
              : "bg-transparent text-[var(--gs-text-muted)] hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text-strong)]"
          }`}
        >
          <StudioIcon name="blocks" size="sm" />
        </button>

        <button
          type="button"
          data-testid="project-rail-help"
          aria-label="引导与帮助"
          title="引导与帮助"
          onClick={() => {
            if (reopenOnboarding) {
              void reopenOnboarding();
            } else {
              openSettings("general");
            }
          }}
          className="flex h-8 w-8 items-center justify-center rounded-lg bg-transparent text-[var(--gs-text-muted)] transition-colors hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text-strong)]"
        >
          <StudioIcon name="help-circle" size="sm" />
        </button>

        <div ref={containerRef} className="relative flex items-center justify-center pt-1">
          {accountMenuPresence.mounted ? (
            <div
              data-testid="account-menu-popover"
              data-motion-state={accountMenuPresence.phase}
              role="menu"
              aria-label="账户与设置菜单"
              className="gs-popover fixed bottom-10 left-[60px] z-50 w-[248px] space-y-0.5 rounded-[12px] border border-[var(--gs-border-strong)] bg-[var(--gs-surface-elevated)] p-1.5 text-xs"
            >
              <div className="mb-1 flex items-center justify-between gap-2 border-b border-[var(--gs-border)] px-2.5 py-2">
                <div className="flex min-w-0 items-center gap-2">
                  <UserAvatar user={user} size="md" />
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-[var(--gs-text-strong)]">
                      {user?.displayName ?? "创作者"}
                    </div>
                    <div className="truncate font-mono text-[11px] text-[var(--gs-text-muted)]">
                      @{user?.username ?? "admin"}
                    </div>
                  </div>
                </div>
                <span className="shrink-0 rounded-md bg-[var(--gs-surface-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--gs-text-muted)]">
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
                    className="inline-flex min-w-0 items-center gap-1.5 text-left text-[var(--gs-text-secondary)] transition hover:text-[var(--gs-text)]"
                  >
                    <StudioIcon name="key" size="xs" tone="warning" className="shrink-0" />
                    <span className="truncate font-medium">修改默认管理员密码</span>
                  </button>
                  <button
                    type="button"
                    aria-label="暂不提醒修改默认密码"
                    onClick={() => setDismissedDefaultPwdNotice(true)}
                    className="gs-icon-btn shrink-0 rounded p-0.5 text-[var(--gs-text-muted)] hover:text-[var(--gs-text)]"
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
                            pendingMigrationsCount
                              ? `（含待执行迁移 ${pendingMigrationsCount} 项）`
                              : ""
                          }`
                        : needsServerRestart
                          ? `服务版本与前端/迁移存在滞后，建议重启服务端使新版本生效${
                              pendingMigrationsCount
                                ? `（待执行迁移 ${pendingMigrationsCount} 项）`
                                : ""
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
                      <span>
                        {rebuildingBackendServer ? "正在构建并重启..." : "一键构建并重启"}
                      </span>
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
                        {restartingBackendServer ? "正在重启服务端..." : isLocalDesktopServer ? "立即重启本地服务端" : "立即重启服务端"}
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
                      className="gs-btn-ghost inline-flex w-full items-center justify-center gap-1 rounded-md border border-[var(--gs-border-strong)] px-2 py-1 text-[11px] font-medium transition disabled:opacity-60"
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
                <StudioIcon name="settings" size="md" tone="muted" />
                <span>设置中心</span>
              </button>

              <button
                type="button"
                role="menuitem"
                data-testid="menu-theme-toggle-button"
                onClick={() => {
                  toggleTheme();
                }}
                className="gs-nav-item flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition"
              >
                <span className="flex items-center gap-2">
                  <StudioIcon name={theme === "dark" ? "sun" : "moon"} size="md" tone="muted" />
                  <span>外观主题</span>
                </span>
                <span className="text-[11px] text-[var(--gs-text-muted)]">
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
                <StudioIcon name="user-cog" size="md" tone="muted" />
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
                <StudioIcon name="refresh" size="md" tone="muted" spin={loadingData} />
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
                <StudioIcon name="refresh" size="md" tone="muted" spin={reloadingLatestWeb} />
                <span>{reloadingLatestWeb ? "正在刷新界面..." : "刷新客户端界面"}</span>
              </button>

              {(isLocalDesktopServer || can("governance_manage")) ? (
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
                    size="md"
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

              <div className="my-1 border-t border-[var(--gs-border)]" />

              <button
                type="button"
                role="menuitem"
                data-testid="menu-logout-button"
                onClick={() => {
                  setAccountMenuOpen(false);
                  void logout();
                }}
                className="gs-nav-item flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition hover:text-[var(--gs-danger)]"
              >
                <StudioIcon name="logout" size="md" />
                <span>退出登录</span>
              </button>
            </div>
          ) : null}

          <button
            type="button"
            data-testid="account-menu-trigger"
            aria-label="账户与设置菜单"
            aria-haspopup="menu"
            aria-expanded={accountMenuOpen}
            onClick={() => {
              setQuotaPopoverOpen(false);
              setAccountMenuOpen((v) => !v);
            }}
            className={`relative flex h-9 w-9 items-center justify-center rounded-full transition-colors ${
              accountMenuOpen ? "ring-2 ring-[var(--gs-accent)]" : "hover:bg-[var(--gs-surface-hover)]"
            }`}
          >
            <UserAvatar user={user} size="md" testId="sidebar-user-avatar" />
            {(user?.mustChangePassword || hasRuntimeDrift) ? (
              <span
                data-testid="avatar-security-dot"
                title={
                  user?.mustChangePassword
                    ? "建议修改默认密码"
                    : "服务端需要重启以同步最新构建或迁移"
                }
                className="absolute top-0 right-0 h-2 w-2 rounded-full bg-[var(--gs-warning)]"
              />
            ) : null}
          </button>
        </div>
      </div>
    </aside>
  );
}
