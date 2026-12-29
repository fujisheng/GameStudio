import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import { TurnBasedInboxView } from "../inbox/TurnBasedInboxView";
import "../../../styles/v3/mobile-workbench.css";

/**
 * Mobile v9.0 Tab 2 — 「收件箱」 Inbox Zero 全屏页。
 * 单顶栏由 AppShell 的 MobileShellHeader 提供；此处启用 TurnBasedInboxView 的 mobileMode，
 * 避免叠加双层 44+48 顶栏并提供 >=44px 一键拍板、撤销 Toast 与全屏交付报告压栈。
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
          className="m-3 rounded-[10px] border border-[var(--destructive,var(--gs-danger))] bg-[var(--destructive-soft,var(--gs-danger-soft))] px-3.5 py-2.5 text-[12px] text-[var(--foreground,var(--gs-text-strong))]"
        >
          拉取跨项目待拍板列表失败：{v3.overviewError}
        </div>
      ) : null}
      <TurnBasedInboxView mobileMode />
    </div>
  );
}
