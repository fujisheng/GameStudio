import { useMemo, useRef, useState } from "react";
import type { WorkspaceMode } from "../../../lib/v3/workspace-state";
import { isMobileListOnlyDomainView } from "../../../lib/domains/domain-registry";
import { triggerHapticFeedback } from "../../../lib/runtime";
import {
  useOptionalStudioDataCaches,
  useOptionalStudioNavigation,
  useOptionalStudioRightDock,
} from "../../../lib/stores/contexts";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import type { WsConnectionStatus } from "../../../lib/ws";
import { StudioIcon } from "../../icons";
import { Menu, type MenuItem } from "../../ui/Menu";
import {
  getMobileProjectBadgeTone,
  getMobileProjectInitial,
} from "./MobileProjectSwitcherSheet";
import "../../../styles/mobile-v2.css";

export interface MobileProjectHeaderProps {
  projectId?: string | null;
  projectName: string;
  subtitle?: string;
  viewLabel?: string | null;
  headerMode?: "scope" | "title";
  headerTitle?: string | null;
  plusMenuItems?: ReadonlyArray<MenuItem>;
  mode: WorkspaceMode;
  onModeChange: (next: WorkspaceMode) => void;
  onOpenDrawer: () => void;
  onCreateWorkItem?: () => void;
  createActionLabel?: string;
  dockStackDepth?: number;
  onToggleInspector?: () => void;
  onOpenSearch?: () => void;
  canGoBack?: boolean;
  backLabel?: string | null;
  onNavigateBack?: () => void;
  hasOtherProjectPending?: boolean;
  mobileDrawerOpen?: boolean;
  executionDrawerOpen?: boolean;
  triageCount?: number;
  activeWorkersCount?: number;
  wsStatus?: WsConnectionStatus;
  showModeSwitcher?: boolean;
  commUnread?: boolean;
}

/**
 * Mobile v9.0 48px single-line root header:
 * - `headerMode="scope"` (`沟通` / `收件箱`): circular-badge scope pill `[全部项目 / 项目名 ▾]`
 * - `headerMode="title"` (`项目` / `我`): clean root title + optional search / `+` action menu
 */
export function MobileProjectHeader({
  projectId = null,
  projectName,
  viewLabel = null,
  headerMode = "scope",
  headerTitle = null,
  plusMenuItems,
  onOpenDrawer,
  onCreateWorkItem,
  createActionLabel = "新建任务",
  dockStackDepth,
  onToggleInspector,
  onOpenSearch,
  canGoBack = false,
  backLabel = null,
  onNavigateBack,
  hasOtherProjectPending,
  mobileDrawerOpen = false,
  executionDrawerOpen = false,
  activeWorkersCount = 0,
  wsStatus,
}: MobileProjectHeaderProps) {
  const nav = useOptionalStudioNavigation();
  const data = useOptionalStudioDataCaches();
  const dock = useOptionalStudioRightDock();
  const v3 = useOptionalWorkspaceV3();
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const plusTriggerRef = useRef<HTMLButtonElement | null>(null);

  const resolvedProject = useMemo(() => {
    if (!data || !nav) return null;
    if (projectId) {
      return data.projects.find((p) => p.id === projectId) ?? null;
    }
    if (nav.selectedProjectId && nav.selectedProjectId !== "all") {
      return data.projects.find((p) => p.id === nav.selectedProjectId) ?? null;
    }
    return data.projects[0] ?? null;
  }, [data, nav, projectId]);

  const isAllScope =
    Boolean(v3?.isAllProjectsScope) || v3?.activeDomain === "studio";

  const effectiveProjectId = isAllScope
    ? null
    : (projectId ?? resolvedProject?.id ?? null);
  const displayProjectName = isAllScope
    ? "全部项目"
    : projectName.trim() || resolvedProject?.name || "全部项目";

  const resolvedOtherProjectPending = useMemo(() => {
    if (isAllScope) return false;
    if (typeof hasOtherProjectPending === "boolean") {
      return hasOtherProjectPending;
    }
    if (!data) return false;
    const pulseById = new Map(
      (data.dispatchOverview?.projects ?? []).map((p) => [p.projectId, p]),
    );
    return data.projects.some((p) => {
      if (effectiveProjectId && p.id === effectiveProjectId) return false;
      const attnCount = v3?.projectAttentionById?.[p.id]?.needsYouCount ?? 0;
      const dispatchCount = pulseById.get(p.id)?.pendingDecisionCount ?? 0;
      return Math.max(attnCount, dispatchCount) > 0;
    });
  }, [data, effectiveProjectId, hasOtherProjectPending, isAllScope, v3?.projectAttentionById]);

  const showConnectionDot =
    wsStatus === "connecting" || wsStatus === "disconnected";
  const showBackButton = Boolean(canGoBack && onNavigateBack);
  const resolvedDockStackDepth =
    typeof dockStackDepth === "number"
      ? Math.max(0, dockStackDepth)
      : (dock?.rightDockTabs?.length ?? 0);
  const isMobileListOnlyView = isMobileListOnlyDomainView({
    activeTab: nav?.activeTab,
    projectViewMode: nav?.projectViewMode,
    viewLabel,
  });
  const showInspectorButton = Boolean(
    onToggleInspector &&
      (!isMobileListOnlyView ||
        resolvedDockStackDepth > 0 ||
        executionDrawerOpen),
  );
  const effectiveViewLabel =
    isAllScope && viewLabel === "全部项目" ? null : viewLabel;
  const handleSearch =
    onOpenSearch ?? (v3 ? () => v3.setCommandPaletteOpen(true) : undefined);
  const isMobileCommListView = Boolean(
    !showBackButton &&
      ((nav?.activeTab === "chat" &&
        (nav.projectViewMode === "comm" || nav.projectViewMode === "chat")) ||
        viewLabel === "会话"),
  );
  const showSearchButton = Boolean(handleSearch && !isMobileCommListView);

  const badgeInitial = resolvedProject
    ? getMobileProjectInitial(resolvedProject)
    : (displayProjectName.trim()[0] || "G").toUpperCase();

  return (
    <header
      data-testid="mobile-project-header"
      data-multica-v2="true"
      className="gs-v3-mobile-project-header gs-mob-head shrink-0 lg:hidden"
    >
      <div className="gs-mob-head-row">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
          {showBackButton ? (
            <button
              type="button"
              data-testid="mobile-header-back"
              aria-label={backLabel ? `返回 ${backLabel}` : "返回上一页"}
              onClick={() => {
                void triggerHapticFeedback("light");
                onNavigateBack?.();
              }}
              className="gs-mob-icon-btn"
            >
              <StudioIcon name="arrow-left" size="sm" />
            </button>
          ) : null}

          {headerMode === "title" ? (
            <h1
              data-testid="mobile-header-title"
              className="truncate text-[16px] font-semibold leading-6 text-[var(--foreground,var(--gs-text-strong))]"
            >
              {headerTitle || displayProjectName}
            </h1>
          ) : (
            <>
              <button
                type="button"
                data-testid="mobile-project-pill"
                aria-label={`切换项目，当前为 ${displayProjectName}`}
                aria-haspopup="dialog"
                aria-expanded={mobileDrawerOpen}
                onClick={() => {
                  void triggerHapticFeedback("light");
                  onOpenDrawer();
                }}
                className="gs-mob-proj-pill"
              >
                <span
                  data-testid="mobile-project-pill-badge"
                  data-avatar-shape="circle"
                  aria-hidden="true"
                  className={`gs-mob-proj-badge rounded-full ${
                    effectiveProjectId
                      ? getMobileProjectBadgeTone(effectiveProjectId)
                      : "gs-mob-badge-brand"
                  }`}
                >
                  {isAllScope ? (
                    <StudioIcon name="layers" size={14} weight="bold" />
                  ) : effectiveProjectId ? (
                    badgeInitial
                  ) : (
                    <StudioIcon name="brand-mark" size={14} weight="bold" />
                  )}
                </span>
                <span
                  data-testid="mobile-header-context"
                  title={displayProjectName}
                  className="min-w-0 truncate"
                >
                  {displayProjectName}
                </span>
                {resolvedOtherProjectPending ? (
                  <span
                    data-testid="mobile-project-other-pending-dot"
                    aria-label="其他项目有待处理事项"
                    className="gs-mob-other-dot"
                  />
                ) : null}
                <StudioIcon
                  name="chevron-down"
                  size="xs"
                  className="shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))]"
                />
              </button>

              {effectiveViewLabel ? (
                <span
                  data-testid="mobile-header-view-label"
                  className="gs-mob-view-label truncate"
                >
                  / {effectiveViewLabel}
                </span>
              ) : null}
            </>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {showConnectionDot ? (
            <span
              data-testid="mobile-header-connection-dot"
              title={wsStatus === "connecting" ? "重连中" : "已断开"}
              aria-label={wsStatus === "connecting" ? "重连中" : "已断开"}
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                wsStatus === "connecting"
                  ? "gs-dot gs-dot-warning gs-dot-breathe"
                  : "gs-dot gs-dot-danger"
              }`}
            />
          ) : null}

          {showSearchButton ? (
            <button
              type="button"
              data-testid="mobile-header-search-btn"
              aria-label="搜索"
              title="搜索"
              onClick={() => {
                void triggerHapticFeedback("light");
                handleSearch?.();
              }}
              className="gs-mob-icon-btn"
            >
              <StudioIcon name="search" size="sm" strokeWidth={1.6} />
            </button>
          ) : null}

          {plusMenuItems && plusMenuItems.length > 0 ? (
            <>
              <button
                ref={plusTriggerRef}
                type="button"
                data-testid="mobile-header-create-work-item"
                aria-label={createActionLabel}
                aria-haspopup="menu"
                aria-expanded={plusMenuOpen}
                title={createActionLabel}
                onClick={() => {
                  void triggerHapticFeedback("light");
                  setPlusMenuOpen((prev) => !prev);
                }}
                className="gs-mob-icon-btn"
              >
                <StudioIcon name="plus" size="sm" strokeWidth={1.6} />
              </button>
              <Menu
                open={plusMenuOpen}
                items={plusMenuItems}
                anchorRef={plusTriggerRef}
                ignoreOutsideRefs={[plusTriggerRef]}
                align="end"
                ariaLabel={createActionLabel}
                testId="mobile-header-plus-menu"
                onClose={() => setPlusMenuOpen(false)}
              />
            </>
          ) : onCreateWorkItem ? (
            <button
              type="button"
              data-testid="mobile-header-create-work-item"
              aria-label={createActionLabel}
              title={createActionLabel}
              onClick={() => {
                void triggerHapticFeedback("light");
                onCreateWorkItem();
              }}
              className="gs-mob-icon-btn"
            >
              <StudioIcon name="plus" size="sm" strokeWidth={1.6} />
            </button>
          ) : null}

          {showInspectorButton ? (
            <button
              type="button"
              data-testid="mobile-open-inspector-button"
              aria-label={
                resolvedDockStackDepth > 0
                  ? `打开查看器栈（${resolvedDockStackDepth} 项）`
                  : executionDrawerOpen
                    ? "收起执行详情"
                    : "查看后台执行详情"
              }
              aria-expanded={executionDrawerOpen}
              aria-controls="execution-inspector-drawer"
              onClick={() => {
                void triggerHapticFeedback("light");
                onToggleInspector?.();
              }}
              className={
                resolvedDockStackDepth > 0
                  ? "gs-mob-icon-btn gs-mob-stack-btn"
                  : "gs-mob-icon-btn"
              }
            >
              <StudioIcon
                name={executionDrawerOpen ? "panel-right-close" : "panel-right-open"}
                size="sm"
                strokeWidth={1.6}
              />
              {resolvedDockStackDepth > 0 ? (
                <span
                  data-testid="mobile-header-dock-stack-count"
                  data-dock-stack-count={resolvedDockStackDepth}
                  className="gs-mob-stack-count tabular-nums"
                >
                  {resolvedDockStackDepth}
                </span>
              ) : activeWorkersCount > 0 ? (
                <span
                  aria-label="后台 Worker 运行中"
                  className="gs-mobile-trigger-dot gs-dot-success gs-dot-breathe"
                />
              ) : null}
            </button>
          ) : null}
        </div>
      </div>
    </header>
  );
}
