import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import { NeedsYouQueuePane } from "../global/NeedsYouQueuePane";

/**
 * UI v3 移动端「拍板」Tab 全屏页：直接复用跨项目 NeedsYouQueuePane。
 */
export function MobileNeedsYouPage() {
  const v3 = useOptionalWorkspaceV3();

  return (
    <div
      data-testid="mobile-needs-you-page"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-bg))]"
    >
      {v3?.overviewError && v3.needsYouItems.length === 0 ? (
        <div
          role="alert"
          className="m-4 rounded-[10px] border border-[var(--destructive,var(--gs-danger))] bg-[var(--destructive-soft,var(--gs-danger-soft))] px-3.5 py-2.5 text-[12px] text-[var(--foreground,var(--gs-text-strong))]"
        >
          拉取跨项目待拍板列表失败：{v3.overviewError}
        </div>
      ) : null}
      <NeedsYouQueuePane />
    </div>
  );
}
