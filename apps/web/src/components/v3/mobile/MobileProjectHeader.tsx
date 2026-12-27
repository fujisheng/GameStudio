import { useMemo } from "react";
import type { WorkspaceMode } from "../../../lib/v3/workspace-state";
import { triggerHapticFeedback } from "../../../lib/runtime";
import { useOptionalStudio } from "../../../lib/store";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import type { WsConnectionStatus } from "../../../lib/ws";
import { StudioIcon } from "../../icons";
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
 * Multica UI v2 移动端 44px 单行顶栏：
 * 左侧可点击 `[◈ <项目名> ▾]` 胶囊（其他项目有待拍板事项时亮克制琥珀小点）弹出 Bottom-Sheet 项目切换器；
 * 右侧仅保留必要快捷动作（连接降级点 / 新建任务 / 搜索 / 运行态详情），不再渲染旧 P-B 分段器。
 */
export function MobileProjectHeader({
  projectId = null,
  projectName,
  viewLabel = null,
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
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();

  const resolvedProject = useMemo(() => {
    if (!studio) return null;
    if (projectId) {
      return studio.projects.find((p) => p.id === projectId) ?? null;
    }
    if (studio.selectedProjectId && studio.selectedProjectId !== "all") {
      return studio.projects.find((p) => p.id === studio.selectedProjectId) ?? null;
    }
    return studio.projects[0] ?? null;
  }, [projectId, studio]);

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
    if (!studio) return false;
    const pulseById = new Map(
      (studio.dispatchOverview?.projects ?? []).map((p) => [p.projectId, p]),
    );
    return studio.projects.some((p) => {
      if (effectiveProjectId && p.id === effectiveProjectId) return false;
      const attnCount = v3?.projectAttentionById?.[p.id]?.needsYouCount ?? 0;
      const dispatchCount = pulseById.get(p.id)?.pendingDecisionCount ?? 0;
      return Math.max(attnCount, dispatchCount) > 0;
    });
  }, [effectiveProjectId, hasOtherProjectPending, isAllScope, studio, v3?.projectAttentionById]);

  const showConnectionDot =
    wsStatus === "connecting" || wsStatus === "disconnected";
  const showBackButton = Boolean(canGoBack && onNavigateBack);
  const resolvedDockStackDepth =
    typeof dockStackDepth === "number"
      ? Math.max(0, dockStackDepth)
      : (studio?.rightDockTabs?.length ?? 0);
  const isMobileListOnlyView = Boolean(
    (studio?.activeTab === "chat" &&
      (studio.projectViewMode === "knowledge" ||
        studio.projectViewMode === "board" ||
        studio.projectViewMode === "team" ||
        studio.projectViewMode === "skills" ||
        studio.projectViewMode === "preview")) ||
      viewLabel === "Wiki" ||
      viewLabel === "文档" ||
      viewLabel === "任务" ||
      viewLabel === "团队" ||
      viewLabel === "能力" ||
      viewLabel === "预览",
  );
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
      ((studio?.activeTab === "chat" &&
        (studio.projectViewMode === "comm" || studio.projectViewMode === "chat")) ||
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

          {onCreateWorkItem ? (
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
