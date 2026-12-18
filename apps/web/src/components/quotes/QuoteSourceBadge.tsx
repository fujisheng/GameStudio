import type { QuotedTargetSummary } from "../../lib/chat-quotes-ui";
import { StudioIcon } from "../icons";

export interface QuoteSourceBadgeProps {
  targetId: string;
  summary: QuotedTargetSummary;
  variant?: "card" | "message";
  canQuote?: boolean;
  onQuote?: () => void;
  onInlineAnnotate?: () => void;
  onJumpToReference?: () => void;
}

/**
 * 原消息与卡片上的引用态标识与快捷触发器：
 * - 被引用状态始终清晰可见：「引用中」（草稿态）/「已被引用」（历史已引用，多次时显示次数）；
 * - 操作按钮：卡片展现「引用此卡」+ 紧凑批注钮；普通消息默认克制渐显（hover/focus-within 或触屏显示）。
 */
export function QuoteSourceBadge({
  targetId,
  summary,
  variant = "message",
  canQuote = true,
  onQuote,
  onInlineAnnotate,
  onJumpToReference,
}: QuoteSourceBadgeProps) {
  const showStateBadge = summary.state !== "none";
  if (!showStateBadge && !canQuote) {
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
      {showStateBadge && (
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
          className={`gs-quote-source-badge inline-flex items-center gap-1 rounded-full border px-1.5 py-0 text-[10px] font-medium transition ${
            summary.state === "draft"
              ? "gs-quote-source-badge-draft"
              : "gs-quote-source-badge-referenced"
          }`}
        >
          <StudioIcon name="quote" size="xs" />
          <span>{badgeLabel}</span>
        </button>
      )}

      {canQuote && (onQuote || onInlineAnnotate) && (
        <div
          className={`inline-flex items-center gap-0.5 ${
            variant === "message" ? "gs-quote-actions-reveal" : ""
          }`}
        >
          {onQuote && (
            <button
              type="button"
              data-testid={`quote-trigger-${targetId}`}
              onClick={onQuote}
              title={
                variant === "card"
                  ? "引用整张卡片作为上下文"
                  : "引用整条消息作为上下文"
              }
              className={
                variant === "card"
                  ? "gs-btn-ghost inline-flex items-center gap-1 rounded-lg border border-[var(--gs-border)] px-2 py-0.5 text-[10.5px] font-medium gs-text-secondary hover:text-[var(--gs-text)] transition"
                  : "gs-btn-ghost inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium gs-text-muted hover:text-[var(--gs-text)] transition"
              }
            >
              <StudioIcon name="quote" size="xs" />
              <span>{variant === "card" ? "引用此卡" : "引用"}</span>
            </button>
          )}
          {onInlineAnnotate && (
            <button
              type="button"
              data-testid={`quote-annotate-trigger-${targetId}`}
              aria-label="就地批注此条内容"
              title="在下方就地批注并选择转为任务或仅作注释"
              onClick={onInlineAnnotate}
              className={
                variant === "card"
                  ? "gs-btn-ghost inline-flex items-center gap-1 rounded-lg border border-[var(--gs-border)] px-1.5 py-0.5 text-[10.5px] font-medium gs-text-muted hover:text-[var(--gs-text)] transition"
                  : "gs-btn-ghost inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium gs-text-muted hover:text-[var(--gs-text)] transition"
              }
            >
              <StudioIcon name="edit" size="xs" />
              {variant === "card" && <span>批注</span>}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
