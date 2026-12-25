import { Suspense, lazy, useState } from "react";
import { useBackOverlay } from "../../../lib/back-overlay-registry";
import { triggerHapticFeedback } from "../../../lib/runtime";
import { useOptionalStudio } from "../../../lib/store";
import { StudioIcon } from "../../icons";
import { isMobileHyperlinkSheetActive } from "./MobileHyperlinkSheet";
import "../../../styles/mobile-v2.css";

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
  const studio = useOptionalStudio();
  const [title, setTitle] = useState(initialTitle ?? "任务详情");
  const yieldedToHyperlinkSheet = isMobileHyperlinkSheetActive();
  const handleBack = () => {
    const tabs = studio?.rightDockTabs ?? [];
    if (tabs.length > 1 && studio?.activeRightDockTabId) {
      studio.closeRightDockTab(studio.activeRightDockTabId);
      return;
    }
    onClose();
  };
  useBackOverlay(!yieldedToHyperlinkSheet, handleBack, "mobile-work-item-sheet");

  if (yieldedToHyperlinkSheet) {
    return null;
  }

  return (
    <div
      data-testid="mobile-work-item-page"
      data-presentation="sheet"
      data-sheet-variant="fullscreen"
      className="gs-mob-fullscreen-sheet flex h-full min-h-0 w-full flex-col overflow-hidden pt-safe pb-safe-flush"
    >
      <header className="gs-mob-sheet-head">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <button
            type="button"
            data-testid="mobile-work-item-back"
            aria-label="返回"
            onClick={() => {
              void triggerHapticFeedback("light");
              handleBack();
            }}
            className="gs-mob-icon-btn"
          >
            <StudioIcon name="arrow-left" size="sm" />
          </button>
          <span className="truncate text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))]">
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
          className="gs-mob-icon-btn"
        >
          <StudioIcon name="close" size="sm" />
        </button>
      </header>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden">
        <Suspense
          fallback={
            <div className="p-4 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">正在加载任务详情…</div>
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
