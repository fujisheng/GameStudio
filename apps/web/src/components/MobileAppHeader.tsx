import { useEffect, useRef } from "react";
import { StudioIcon } from "./icons";
import "../styles/mobile-app.css";
import type { ProjectOrgMember, SubscriptionUsageSummary } from "@gamestudio/protocol";
import { triggerHapticFeedback } from "../lib/runtime";
import type { ConnectionChannel } from "../lib/lan-discovery";
import type {
  ProjectViewMode,
  SettingsSection,
  StudioTab,
} from "../lib/store";
import type { WsConnectionStatus } from "../lib/ws";
import { MOTION_DURATIONS, useAnimatedPresence } from "../lib/motion";
import { getMobileHeaderContext } from "../lib/mobile-navigation";
import { UserAvatar } from "./UserAvatar";
import { MemberAvatar } from "./MemberAvatar";

export interface MobileAppHeaderProps {
  activeTab: StudioTab;
  projectViewMode: ProjectViewMode;
  settingsSection: SettingsSection;
  projectName: string | null;
  connectionChannel: ConnectionChannel;
  wsStatus: WsConnectionStatus;
  triageCount: number;
  activeWorkersCount: number;
  mobileDrawerOpen: boolean;
  onOpenDrawer: () => void;
  executionDrawerOpen: boolean;
  onToggleExecutionDrawer: () => void;
  subscriptionUsage?: SubscriptionUsageSummary | null;
  subscriptionUsageLoading?: boolean;
  subscriptionUsageError?: string | null;
  mobileQuotaPopoverOpen?: boolean;
  onMobileQuotaOpenChange?: (open: boolean) => void;
  onRefreshSubscriptionUsage?: (forceRefresh?: boolean) => Promise<void> | void;
  onClearQuotaCooldown?: (poolKey: string) => Promise<void> | void;
  onOpenSettings: (section: SettingsSection, anchorId?: string | null) => void;
  displayName: string;
  displayInitial?: string;
  avatarId?: string | null;
  avatarUrl?: string | null;
  username: string;
  roleLabel: string;
  mustChangePassword: boolean;
  loadingData: boolean;
  topAccountMenuOpen: boolean;
  onTopAccountMenuOpenChange: (open: boolean) => void;
  onOpenAccountModal: () => void;
  onRefreshAll: () => void;
  onLogout: () => void;
  canGoBack?: boolean;
  backLabel?: string | null;
  onNavigateBack?: () => void;
  onReturnGlobalHome?: () => void;
  inWorkerLiveSession?: boolean;
  workerRoleLabel?: string | null;
  workerTaskTitle?: string | null;
  mobileSubPane?: "list" | "reader";
  activeDocumentTitle?: string | null;
  directorMember?: ProjectOrgMember | null;
  onOpenDirectorProfile?: () => void;
  onOpenAddMember?: () => void;
  showPreviewButton?: boolean;
  previewActive?: boolean;
  onOpenPreview?: () => void;
  mobileMeOpen?: boolean;
}

export function MobileAppHeader({
  activeTab,
  projectViewMode,
  settingsSection,
  projectName,
  connectionChannel,
  wsStatus,
  triageCount,
  activeWorkersCount,
  mobileDrawerOpen,
  onOpenDrawer,
  executionDrawerOpen,
  onToggleExecutionDrawer,
  subscriptionUsage: _subscriptionUsage,
  subscriptionUsageLoading: _subscriptionUsageLoading,
  subscriptionUsageError: _subscriptionUsageError,
  mobileQuotaPopoverOpen: _mobileQuotaPopoverOpen,
  onMobileQuotaOpenChange,
  onRefreshSubscriptionUsage: _onRefreshSubscriptionUsage,
  onClearQuotaCooldown: _onClearQuotaCooldown,
  onOpenSettings,
  displayName,
  displayInitial: _displayInitial,
  avatarId,
  avatarUrl,
  username,
  roleLabel,
  mustChangePassword,
  loadingData,
  topAccountMenuOpen,
  onTopAccountMenuOpenChange,
  onOpenAccountModal,
  onRefreshAll,
  onLogout,
  canGoBack = false,
  backLabel = null,
  onNavigateBack,
  onReturnGlobalHome,
  inWorkerLiveSession = false,
  workerRoleLabel = null,
  workerTaskTitle = null,
  mobileSubPane = "list",
  activeDocumentTitle = null,
  directorMember = null,
  onOpenDirectorProfile,
  onOpenAddMember,
  showPreviewButton = false,
  previewActive = false,
  onOpenPreview,
  mobileMeOpen = false,
}: MobileAppHeaderProps) {
  const ctx = getMobileHeaderContext({
    activeTab,
    projectViewMode,
    settingsSection,
    projectName,
    connectionChannel,
    wsStatus,
    inWorkerLiveSession,
    workerRoleLabel,
    workerTaskTitle,
    mobileSubPane,
    activeDocumentTitle,
    mobileMeOpen,
  });

  const menuRef = useRef<HTMLDivElement | null>(null);
  const topAccountPresence = useAnimatedPresence(
    topAccountMenuOpen,
    MOTION_DURATIONS.fast,
  );

  useEffect(() => {
    if (!topAccountMenuOpen) {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        onTopAccountMenuOpenChange(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onTopAccountMenuOpenChange(false);
      }
    };
    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [topAccountMenuOpen, onTopAccountMenuOpenChange]);

  const showInspectorButton =
    ctx.showInspectorTrigger || executionDrawerOpen;
  const showBackButton = Boolean(
    (onNavigateBack && canGoBack) ||
      (onReturnGlobalHome &&
        !ctx.isGlobalHome &&
        activeTab !== "chat" &&
        activeTab !== "global_board"),
  );
  const backButtonLabel =
    onNavigateBack && canGoBack
      ? backLabel
        ? `返回 ${backLabel}`
        : "返回上一页"
      : "返回全局中心";
  const showConnectionDot =
    wsStatus === "connecting" || wsStatus === "disconnected";

  return (
    <header
      data-testid="mobile-app-header"
      className="gs-mobile-header gs-chrome relative shrink-0 border-b pt-safe lg:hidden"
    >
      <div className="flex h-[48px] items-center justify-between gap-2 px-2.5">
        {/* Left: Drawer Trigger + Unified Smart Back + Minimalist Plain Text Breadcrumb */}
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
          <button
            type="button"
            data-testid="mobile-drawer-trigger"
            aria-label="打开项目导航抽屉"
            aria-haspopup="dialog"
            aria-expanded={mobileDrawerOpen}
            data-active={mobileDrawerOpen ? "true" : "false"}
            onClick={() => {
              void triggerHapticFeedback("light");
              onTopAccountMenuOpenChange(false);
              onMobileQuotaOpenChange?.(false);
              onOpenDrawer();
            }}
            className="gs-icon-btn relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] text-[var(--gs-text-secondary)] transition hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text)] active:scale-95"
          >
            <StudioIcon name="panel-left-open" size="lg" weight="duotone" />
            {triageCount > 0 && (
              <span
                data-testid="mobile-drawer-attention-dot"
                aria-label="有待拍板事项"
                className="gs-mobile-trigger-dot gs-dot-warning"
              />
            )}
          </button>

          {showBackButton && (
            <button
              type="button"
              data-testid="mobile-header-back"
              title={backButtonLabel}
              aria-label={backButtonLabel}
              onClick={() => {
                void triggerHapticFeedback("light");
                if (onNavigateBack && canGoBack) {
                  onNavigateBack();
                } else {
                  onReturnGlobalHome?.();
                }
              }}
              className="gs-icon-btn inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] text-[var(--gs-text-secondary)] transition hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text)] active:scale-95"
            >
              <StudioIcon name="chevron-left" size="md" />
            </button>
          )}

          <div
            data-testid="mobile-header-context"
            className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden pl-0.5"
          >
            <span
              title={ctx.primary}
              className="min-w-0 truncate text-[14.5px] font-semibold tracking-[-0.02em] text-[var(--gs-text)]"
            >
              {ctx.primary}
            </span>
            {ctx.secondary && (
              <>
                <span
                  aria-hidden="true"
                  className="shrink-0 text-xs text-[var(--gs-border-strong)]"
                >
                  /
                </span>
                <span
                  title={ctx.secondary}
                  className="min-w-0 truncate text-[12.5px] font-medium gs-text-muted"
                >
                  {ctx.secondary}
                </span>
              </>
            )}
            {showConnectionDot && (
              <span
                data-testid="mobile-header-connection-dot"
                title={ctx.connectionLabel}
                aria-label={ctx.connectionLabel}
                className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                  wsStatus === "connecting"
                    ? "gs-dot gs-dot-warning gs-dot-breathe"
                    : "gs-dot gs-dot-danger"
                }`}
              />
            )}
          </div>
        </div>

        {/* Right: Director Avatar / Add Bot (in chat/team) + Inspector or Account Menu (quota unified in BottomStatusBar) */}
        <div ref={menuRef} className="relative flex shrink-0 items-center gap-1">
          {!inWorkerLiveSession &&
            activeTab === "chat" &&
            (projectViewMode === "chat" || projectViewMode === "team") && (
              <>
                {directorMember && onOpenDirectorProfile && (
                  <button
                    type="button"
                    data-testid="mobile-header-director-trigger"
                    aria-label={`查看并设置 ${directorMember.displayName}`}
                    title={`查看并设置 ${directorMember.displayName}`}
                    onClick={() => {
                      void triggerHapticFeedback("light");
                      onOpenDirectorProfile();
                    }}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] hover:bg-[var(--gs-surface-hover)] active:scale-95 transition"
                  >
                    <MemberAvatar
                      kind={directorMember.kind}
                      avatar={directorMember.avatar}
                      displayName={directorMember.displayName}
                      size="sm"
                    />
                  </button>
                )}
                {onOpenAddMember && (
                  <button
                    type="button"
                    data-testid="mobile-header-add-bot-btn"
                    aria-label="添加机器人或成员"
                    title="添加机器人或成员"
                    onClick={() => {
                      void triggerHapticFeedback("light");
                      onOpenAddMember();
                    }}
                    className="gs-icon-btn inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] text-[var(--gs-text-secondary)] hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text)] active:scale-95 transition"
                  >
                    <StudioIcon name="plus" size="md" />
                  </button>
                )}
              </>
            )}

          {showPreviewButton && onOpenPreview && (
            <button
              type="button"
              data-testid="mobile-open-preview-button"
              aria-label="预览"
              aria-pressed={previewActive}
              title="预览"
              onClick={() => {
                void triggerHapticFeedback("light");
                onOpenPreview();
              }}
              className={`gs-icon-btn relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] transition active:scale-95 ${
                previewActive
                  ? "bg-[var(--gs-surface-hover)] text-[var(--gs-text)]"
                  : "text-[var(--gs-text-secondary)] hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text)]"
              }`}
            >
              <StudioIcon
                name="gamepad"
                size="lg"
                weight={previewActive ? "bold" : "regular"}
              />
            </button>
          )}

          {showInspectorButton ? (
            <button
              type="button"
              data-testid="mobile-open-inspector-button"
              aria-label={
                executionDrawerOpen ? "收起执行详情" : "查看后台执行详情"
              }
              aria-expanded={executionDrawerOpen}
              aria-controls="execution-inspector-drawer"
              onClick={() => {
                void triggerHapticFeedback("light");
                onToggleExecutionDrawer();
              }}
              className={`gs-icon-btn relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] transition active:scale-95 ${
                executionDrawerOpen
                  ? "bg-[var(--gs-surface-hover)] text-[var(--gs-text)]"
                  : "text-[var(--gs-text-secondary)] hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text)]"
              }`}
            >
              {executionDrawerOpen ? (
                <StudioIcon name="panel-right-close" size="lg" weight="duotone" />
              ) : (
                <StudioIcon name="panel-right-open" size="lg" weight="duotone" />
              )}
              {activeWorkersCount > 0 && (
                <span
                  aria-label="后台 Worker 运行中"
                  className="gs-mobile-trigger-dot gs-dot-success gs-dot-breathe"
                />
              )}
            </button>
          ) : (
            <button
              type="button"
              data-testid="mobile-top-account-trigger"
              aria-haspopup="menu"
              aria-expanded={topAccountMenuOpen}
              aria-label="账户与设置菜单"
              onClick={() => {
                void triggerHapticFeedback("light");
                onMobileQuotaOpenChange?.(false);
                onTopAccountMenuOpenChange(!topAccountMenuOpen);
              }}
              className={`gs-mobile-avatar-btn relative flex h-8 w-8 items-center justify-center rounded-full border p-0.5 text-[11px] font-semibold text-[var(--gs-text)] transition active:scale-95 ${
                topAccountMenuOpen
                  ? "bg-[var(--gs-surface-hover)] border-[var(--gs-border-strong)]"
                  : "bg-[var(--gs-surface-subtle)] border-[var(--gs-border)]"
              }`}
            >
              <UserAvatar
                avatarId={avatarId}
                avatarUrl={avatarUrl}
                displayName={displayName}
                size="md"
                testId="mobile-header-user-avatar"
              />
              {mustChangePassword && (
                <span className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full gs-dot-warning ring-2 ring-[var(--gs-bg)]" />
              )}
            </button>
          )}

          {topAccountMenuOpen && (
            <div
              data-testid="mobile-top-account-backdrop"
              onClick={() => onTopAccountMenuOpenChange(false)}
              className="fixed inset-0 z-30"
            />
          )}
          {topAccountPresence.mounted && (
            <div
              data-testid="mobile-top-account-popover"
              data-motion-state={topAccountPresence.phase}
              role="menu"
              aria-label="账户与设置菜单"
              className="gs-surface-elevated gs-popover origin-top-right absolute right-0 top-[calc(100%+6px)] z-40 w-[248px] rounded-[12px] border border-[var(--gs-border-strong)] p-1.5 text-xs space-y-0.5"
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
                      @{username} · {ctx.connectionLabel}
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
                  data-testid="mobile-top-nav-settings"
                  onClick={() => {
                    onTopAccountMenuOpenChange(false);
                    onOpenSettings("general");
                  }}
                  className="gs-nav-item flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition"
                >
                  <StudioIcon name="settings" size="md" tone="muted" />
                  <span>设置</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  data-testid="mobile-top-account-security"
                  onClick={() => {
                    onTopAccountMenuOpenChange(false);
                    onOpenAccountModal();
                  }}
                  className="gs-nav-item flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition"
                >
                  <StudioIcon name="user-cog" size="md" tone="muted" />
                  <span>账户与安全</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  data-testid="mobile-top-refresh-all"
                  disabled={loadingData}
                  onClick={() => {
                    onTopAccountMenuOpenChange(false);
                    onRefreshAll();
                  }}
                  className="gs-nav-item flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition disabled:opacity-50"
                >
                  <StudioIcon
                    name="refresh"
                    size="md"
                    tone="muted"
                    spin={loadingData}
                  />
                  <span>刷新全部数据</span>
                </button>

                <div className="my-1 border-t border-[var(--gs-hairline)]" />

                <button
                  type="button"
                  role="menuitem"
                  data-testid="mobile-top-logout"
                  onClick={() => {
                    onTopAccountMenuOpenChange(false);
                    onLogout();
                  }}
                  className="gs-nav-item flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left hover:text-[var(--gs-danger)] transition"
                >
                  <StudioIcon name="logout" size="md" />
                  <span>退出登录</span>
                </button>
              </div>
          )}
        </div>
      </div>
    </header>
  );
}
