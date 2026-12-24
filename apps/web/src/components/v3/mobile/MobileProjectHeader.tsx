import type { WorkspaceMode } from "../../../lib/v3/workspace-state";
import type { WsConnectionStatus } from "../../../lib/ws";
import { triggerHapticFeedback } from "../../../lib/runtime";
import { StudioIcon } from "../../icons";
import { SegmentedControl } from "../../ui/SegmentedControl";

export interface MobileProjectHeaderProps {
  projectName: string;
  subtitle?: string;
  mode: WorkspaceMode;
  onModeChange: (next: WorkspaceMode) => void;
  onOpenDrawer: () => void;
  onCreateWorkItem?: () => void;
  onToggleInspector?: () => void;
  mobileDrawerOpen?: boolean;
  executionDrawerOpen?: boolean;
  triageCount?: number;
  activeWorkersCount?: number;
  wsStatus?: WsConnectionStatus;
  showModeSwitcher?: boolean;
  commUnread?: boolean;
}

/**
 * UI v3 移动端项目顶栏：汉堡菜单 + 项目名/副标题 + 快捷动作 + P-B 50/50 分段控件（358×32）。
 */
export function MobileProjectHeader({
  projectName,
  subtitle,
  mode,
  onModeChange,
  onOpenDrawer,
  onCreateWorkItem,
  onToggleInspector,
  mobileDrawerOpen = false,
  executionDrawerOpen = false,
  triageCount = 0,
  activeWorkersCount = 0,
  wsStatus,
  showModeSwitcher = true,
  commUnread = false,
}: MobileProjectHeaderProps) {
  const showConnectionDot =
    wsStatus === "connecting" || wsStatus === "disconnected";

  return (
    <header
      data-testid="mobile-project-header"
      className="gs-v3-mobile-project-header shrink-0 border-b border-[var(--gs-border)] bg-[var(--gs-bg)] pt-safe lg:hidden"
    >
      <div className="flex h-[48px] items-center justify-between gap-2 px-2.5">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
          <button
            type="button"
            data-testid="mobile-drawer-trigger"
            aria-label="打开项目导航抽屉"
            aria-haspopup="dialog"
            aria-expanded={mobileDrawerOpen}
            onClick={() => {
              void triggerHapticFeedback("light");
              onOpenDrawer();
            }}
            className="gs-icon-btn relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] text-[var(--gs-text-secondary)] transition hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text)] active:scale-95"
          >
            <StudioIcon name="panel-left-open" size="lg" weight="duotone" />
            {triageCount > 0 ? (
              <span
                data-testid="mobile-drawer-attention-dot"
                aria-label="有待拍板事项"
                className="gs-mobile-trigger-dot gs-dot-warning"
              />
            ) : null}
          </button>

          <div
            data-testid="mobile-header-context"
            className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden"
          >
            <span
              title={projectName}
              className="min-w-0 truncate text-[14.5px] font-semibold tracking-[-0.02em] text-[var(--gs-text-strong)]"
            >
              {projectName}
            </span>
            {subtitle ? (
              <>
                <span
                  aria-hidden="true"
                  className="shrink-0 text-xs text-[var(--gs-border-strong)]"
                >
                  /
                </span>
                <span
                  title={subtitle}
                  className="min-w-0 truncate text-[12px] font-medium text-[var(--gs-text-muted)]"
                >
                  {subtitle}
                </span>
              </>
            ) : null}
            {showConnectionDot ? (
              <span
                data-testid="mobile-header-connection-dot"
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  wsStatus === "connecting"
                    ? "gs-dot gs-dot-warning gs-dot-breathe"
                    : "gs-dot gs-dot-danger"
                }`}
              />
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {mode === "board" && onCreateWorkItem ? (
            <button
              type="button"
              data-testid="mobile-header-create-work-item"
              aria-label="新建工作项"
              title="新建工作项"
              onClick={() => {
                void triggerHapticFeedback("light");
                onCreateWorkItem();
              }}
              className="gs-icon-btn inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] text-[var(--gs-text-secondary)] transition hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text-strong)] active:scale-95"
            >
              <StudioIcon name="plus" size="md" />
            </button>
          ) : null}

          {onToggleInspector ? (
            <button
              type="button"
              data-testid="mobile-open-inspector-button"
              aria-label={executionDrawerOpen ? "收起执行详情" : "查看后台执行详情"}
              aria-expanded={executionDrawerOpen}
              aria-controls="execution-inspector-drawer"
              onClick={() => {
                void triggerHapticFeedback("light");
                onToggleInspector();
              }}
              className={`gs-icon-btn relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] transition active:scale-95 ${
                executionDrawerOpen
                  ? "bg-[var(--gs-surface-hover)] text-[var(--gs-text)]"
                  : "text-[var(--gs-text-secondary)] hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text)]"
              }`}
            >
              <StudioIcon
                name={executionDrawerOpen ? "panel-right-close" : "panel-right-open"}
                size="lg"
                weight="duotone"
              />
              {activeWorkersCount > 0 ? (
                <span
                  aria-label="后台 Worker 运行中"
                  className="gs-mobile-trigger-dot gs-dot-success gs-dot-breathe"
                />
              ) : null}
            </button>
          ) : null}
        </div>
      </div>

      {showModeSwitcher ? (
        <div className="gs-v3-mobile-mode-switcher-wrap">
          <SegmentedControl<WorkspaceMode>
            options={[
              { value: "board", label: "看板", testId: "mode-switcher-board" },
              {
                value: "comm",
                label: "沟通",
                testId: "mode-switcher-comm",
                indicator: commUnread ? "warning" : undefined,
              },
            ]}
            value={mode}
            onChange={onModeChange}
            ariaLabel="项目工作区模式"
            size="lg"
            testId="workspace-mode-switcher"
          />
        </div>
      ) : null}
    </header>
  );
}
