import type { ChatQuote } from "../../lib/api";
import {
  CHAT_QUOTE_INTENT_META,
  cycleChatQuoteIntent,
  formatChatQuoteHeader,
} from "../../lib/chat-quotes-ui";
import { StudioIcon } from "../icons";

export interface ComposerPendingQuotesBarProps {
  quotes: ReadonlyArray<ChatQuote>;
  onUpdateQuote: (quoteId: string, patch: Partial<ChatQuote>) => void;
  onRemoveQuote: (quoteId: string) => void;
  onClearAll?: () => void;
  onLocateSource?: (quote: ChatQuote) => void;
  testId?: string;
}

/**
 * 输入框顶部的待发送引用队列（Codex 式左竖线引用卡片）：
 * 支持切换处理意图（引用 / 转任务 / 注释）、一键回跳原文位置、单条移除与清空。
 */
export function ComposerPendingQuotesBar({
  quotes,
  onUpdateQuote,
  onRemoveQuote,
  onClearAll,
  onLocateSource,
  testId = "dispatch-pending-quotes",
}: ComposerPendingQuotesBarProps) {
  if (quotes.length === 0) {
    return null;
  }

  return (
    <div
      data-testid={testId}
      data-quote-ignore-selection="true"
      className="mb-2 flex flex-col gap-1.5 min-w-0"
    >
      {quotes.length > 1 && onClearAll && (
        <div className="flex items-center justify-between px-0.5 text-[11px] gs-text-muted">
          <span className="tabular-nums">已引用 {quotes.length} 项</span>
          <button
            type="button"
            data-testid="clear-all-pending-quotes"
            onClick={onClearAll}
            className="hover:text-[var(--gs-text)] transition"
          >
            清空全部
          </button>
        </div>
      )}

      {quotes.map((quote) => {
        const intentMeta =
          CHAT_QUOTE_INTENT_META[quote.intent ?? "default"] ??
          CHAT_QUOTE_INTENT_META.default;
        const headerText = formatChatQuoteHeader(quote);

        return (
          <div
            key={quote.id}
            data-testid="pending-quote-item"
            data-quote-item-id={quote.id}
            className="group relative flex items-start justify-between gap-2 rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2.5 py-1.5 text-[11px] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] min-w-0"
          >
            <div className="min-w-0 flex-1 flex flex-col gap-0.5">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <StudioIcon
                  name="quote"
                  size="xs"
                  tone="muted"
                  className="shrink-0"
                />
                <span className="font-semibold text-[var(--gs-text-strong)] truncate max-w-[220px]">
                  {headerText}
                </span>
                <button
                  type="button"
                  data-testid="pending-quote-intent-btn"
                  data-intent={quote.intent ?? "default"}
                  title={`${intentMeta.hint}（点击切换）`}
                  onClick={() =>
                    onUpdateQuote(quote.id, {
                      intent: cycleChatQuoteIntent(quote.intent ?? "default"),
                    })
                  }
                  className={`inline-flex h-[20px] items-center rounded-[4px] px-1.5 text-[11px] font-medium shrink-0 transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] ${
                    (quote.intent ?? "default") === "task"
                      ? "text-[var(--warning,var(--gs-warning))]"
                      : "text-[var(--muted-foreground,var(--gs-text-muted))] hover:text-[var(--foreground,var(--gs-text))]"
                  }`}
                >
                  {intentMeta.shortLabel}
                </button>
              </div>

              <div className="text-[var(--gs-text-secondary)] truncate">
                「{quote.quoteText}」
              </div>

              {quote.note?.trim() && (
                <div className="text-[11px] text-[var(--gs-text)] font-medium truncate">
                  批注：{quote.note.trim()}
                </div>
              )}
            </div>

            <div className="flex items-center gap-0.5 shrink-0">
              {onLocateSource && (
                <button
                  type="button"
                  data-testid="pending-quote-locate-btn"
                  aria-label={`定位引用来源 ${headerText}`}
                  title="定位到原文位置"
                  onClick={() => onLocateSource(quote)}
                  className="gs-icon-btn inline-flex h-5 w-5 items-center justify-center rounded text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
                >
                  <StudioIcon name="arrow-up-right" size="xs" />
                </button>
              )}
              <button
                type="button"
                data-testid="pending-quote-remove-btn"
                aria-label={`移除引用 ${headerText}`}
                title="移除引用"
                onClick={() => onRemoveQuote(quote.id)}
                className="gs-icon-btn inline-flex h-5 w-5 items-center justify-center rounded text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
              >
                <StudioIcon name="close" size="xs" />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
