import type { QuotedTargetSummary } from "../../lib/chat-quotes-ui";
import { StudioIcon } from "../icons";

export interface QuoteSourceBadgeProps {
  targetId: string;
  summary: QuotedTargetSummary;
  onJumpToReference?: () => void;
}

/**
 * 原消息与卡片上的纯只读引用态标识：
 * 仅在当前内容处于待发送引用队列（draft）或已被历史消息引用（referenced）时展示状态角标，
 * 点击可回跳到对应输入框或引用消息；不再在卡片/消息上堆叠任何操作按钮。
 */
export function QuoteSourceBadge({
  targetId,
  summary,
  onJumpToReference,
}: QuoteSourceBadgeProps) {
  if (summary.state === "none") {
    return null;
  }

  const badgeLabel =
    summary.state === "draft"
      ? summary.draftCount > 1
        ? `引用中 · ${summary.draftCount}`
        : "引用中"
      : summary.referencedCount > 1
        ? `被引用 ${summary.referencedCount} 次`
        : "已被引用";

  return (
    <div
      data-quote-ignore-selection="true"
      className="inline-flex items-center gap-1 shrink-0"
    >
      <button
        type="button"
        data-testid={`quote-source-badge-${targetId}`}
        data-quote-badge-state={summary.state}
        onClick={onJumpToReference}
        title={
          summary.state === "draft"
            ? "已加入当前待发送引用队列"
            : "点击跳转到引用此内容的后续消息"
        }
        className={`inline-flex h-[20px] items-center gap-1 rounded-[5px] px-1.5 text-[11px] font-medium transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] ${
          summary.state === "draft"
            ? "text-[var(--warning,var(--gs-warning))]"
            : "text-[var(--muted-foreground,var(--gs-text-muted))] hover:text-[var(--foreground,var(--gs-text))]"
        }`}
      >
        <StudioIcon name="quote" size="xs" />
        <span>{badgeLabel}</span>
      </button>
    </div>
  );
}
