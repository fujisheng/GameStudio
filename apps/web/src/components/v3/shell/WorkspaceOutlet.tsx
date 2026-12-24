import type { ReactNode } from "react";
import { Button, IconButton } from "../../ui/Button";

export interface WorkspaceOutletProps {
  title: string;
  subtitle?: string;
  /** 可选前导槽位（例如下钻返回按钮）。 */
  leading?: ReactNode;
  /** 可选自定义标题槽位（例如 WorkerSessionBreadcrumb 或可点击项目标题）。 */
  titleSlot?: ReactNode;
  /** 最多 3 个动作，禁止在标题行渲染项目应用 Tab、计数芯片或"项目总管/添加"胶囊。 */
  actions?: ReactNode;
  showBackToGlobal?: boolean;
  onBackToGlobal?: () => void;
  showExpandSidebar?: boolean;
  onExpandSidebar?: () => void;
  /** 当业务视图自带完整内容页头时隐藏通用 outlet header，防止双/三层头堆叠。 */
  hideHeader?: boolean;
  children: ReactNode;
}

/**
 * UI v3 主工作区容器：极简标题行（标题 + 副标题 + ≤3 动作）+ 可滚动业务出口。
 */
export function WorkspaceOutlet({
  title,
  subtitle,
  leading,
  titleSlot,
  actions,
  showBackToGlobal = false,
  onBackToGlobal,
  showExpandSidebar = false,
  onExpandSidebar,
  hideHeader = false,
  children,
}: WorkspaceOutletProps) {
  return (
    <div
      data-testid="workspace-outlet"
      className="gs-v3-outlet flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      {!hideHeader ? (
        <header
          data-testid="workspace-outlet-header"
          data-v3-title-row="true"
          className="hidden lg:flex h-11 shrink-0 items-center justify-between gap-3 border-b border-[var(--gs-border)] bg-[var(--gs-surface)] px-4"
        >
        <div className="flex min-w-0 items-center gap-2">
          {showExpandSidebar && onExpandSidebar ? (
            <IconButton
              icon="panel-left-open"
              label="展开侧边栏"
              size="sm"
              onClick={onExpandSidebar}
              testId="workspace-expand-sidebar"
            />
          ) : null}
          {leading}
          {showBackToGlobal && onBackToGlobal ? (
            <Button
              variant="ghost"
              size="sm"
              leadingIcon="arrow-left"
              onClick={onBackToGlobal}
              testId="workspace-back-to-global"
            >
              全局总览
            </Button>
          ) : null}
          {titleSlot ?? (
            <div className="min-w-0">
              <h1 className="truncate text-[14px] font-semibold leading-5 text-[var(--gs-text-strong)]">
                {title}
              </h1>
              {subtitle ? (
                <p className="truncate text-[11px] leading-4 text-[var(--gs-text-muted)]">
                  {subtitle}
                </p>
              ) : null}
            </div>
          )}
        </div>
        {actions ? (
          <div className="flex shrink-0 items-center gap-1.5">{actions}</div>
        ) : null}
        </header>
      ) : null}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {children}
      </div>
    </div>
  );
}
