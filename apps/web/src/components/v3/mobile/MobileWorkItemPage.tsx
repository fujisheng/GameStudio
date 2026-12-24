import { Suspense, lazy, useState } from "react";
import { triggerHapticFeedback } from "../../../lib/runtime";
import { StudioIcon } from "../../icons";

const LazyWorkItemDetailBody = lazy(() =>
  import("../../right-dock/WorkItemRightDockPane").then((m) => ({
    default: m.WorkItemDetailBody,
  })),
);

export interface MobileWorkItemPageProps {
  projectId: string;
  itemId: string;
  initialTitle?: string;
  onClose: () => void;
  onOpenTicket?: (jobId: string) => void;
  onOpenWorkItem?: (nextItemId: string) => void;
}

/**
 * UI v3 移动端任务详情全屏页：直接复用 WorkItemDetailBody (layout="page")，零业务逻辑复制。
 */
export function MobileWorkItemPage({
  projectId,
  itemId,
  initialTitle,
  onClose,
  onOpenTicket,
  onOpenWorkItem,
}: MobileWorkItemPageProps) {
  const [title, setTitle] = useState(initialTitle ?? "任务详情");

  return (
    <div
      data-testid="mobile-work-item-page"
      className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-[var(--gs-bg)] pt-safe pb-safe-flush"
    >
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[var(--gs-border)] bg-[var(--gs-bg)] px-2.5">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <button
            type="button"
            data-testid="mobile-work-item-back"
            aria-label="返回"
            onClick={() => {
              void triggerHapticFeedback("light");
              onClose();
            }}
            className="gs-icon-btn inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] text-[var(--gs-text-secondary)] hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text-strong)]"
          >
            <StudioIcon name="arrow-left" size="md" />
          </button>
          <span className="truncate text-[14px] font-semibold text-[var(--gs-text-strong)]">
            {title}
          </span>
        </div>

        <button
          type="button"
          data-testid="execution-drawer-mobile-close"
          aria-label="关闭任务详情"
          onClick={() => {
            void triggerHapticFeedback("light");
            onClose();
          }}
          className="gs-icon-btn inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] text-[var(--gs-text-secondary)] hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text-strong)]"
        >
          <StudioIcon name="close" size="sm" />
        </button>
      </header>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden">
        <Suspense
          fallback={
            <div className="p-4 text-xs text-[var(--gs-text-muted)]">正在加载任务详情…</div>
          }
        >
          <LazyWorkItemDetailBody
            projectId={projectId}
            itemId={itemId}
            layout="page"
            onOpenTicket={onOpenTicket}
            onOpenWorkItem={onOpenWorkItem}
            onTitleChange={(next) => {
              if (next.trim()) setTitle(next.trim());
            }}
            onClosed={onClose}
          />
        </Suspense>
      </div>
    </div>
  );
}
