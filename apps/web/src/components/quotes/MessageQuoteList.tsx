import type { ChatQuote } from "../../lib/api";
import {
  CHAT_QUOTE_INTENT_META,
  formatChatQuoteHeader,
} from "../../lib/chat-quotes-ui";
import { StudioIcon } from "../icons";

export interface MessageQuoteListProps {
  quotes: ReadonlyArray<ChatQuote>;
  onJumpToSource?: (quote: ChatQuote) => void;
  compact?: boolean;
}

/**
 * 渲染在已发送用户消息气泡顶部的结构化引用块：
 * 清晰展示来源类型、卡片标题、逐字引文、批注与意图标记，点击直接定位回原文并高亮。
 */
export function MessageQuoteList({
  quotes,
  onJumpToSource,
  compact = false,
}: MessageQuoteListProps) {
  if (!quotes || quotes.length === 0) {
    return null;
  }

  return (
    <div
      data-testid="message-quote-list"
      data-quote-ignore-selection="true"
      className={`flex flex-col gap-1.5 min-w-0 ${compact ? "mb-1.5" : "mb-2"}`}
    >
      {quotes.map((quote) => {
        const intent = quote.intent ?? "default";
        const intentMeta =
          CHAT_QUOTE_INTENT_META[intent] ?? CHAT_QUOTE_INTENT_META.default;
        const headerText = formatChatQuoteHeader(quote);

        return (
          <button
            key={quote.id}
            type="button"
            data-testid={`message-quote-card-${quote.id}`}
            onClick={() => onJumpToSource?.(quote)}
            title={onJumpToSource ? "点击定位到被引用的原文位置" : undefined}
            className="gs-quote-sent-card w-full text-left rounded-lg border py-1.5 pl-2.5 pr-2 transition flex flex-col items-stretch overflow-hidden gap-0.5 min-w-0"
          >
            <div className="flex items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <StudioIcon
                  name="quote"
                  size="xs"
                  tone="muted"
                  className="shrink-0"
                />
                <span className="text-[10.5px] font-semibold text-[var(--gs-text-strong)] truncate">
                  {headerText}
                </span>
                {intent !== "default" && (
                  <span
                    className={`gs-badge px-1.5 py-0 text-[9.5px] shrink-0 ${
                      intent === "task" ? "gs-badge-warning" : "gs-badge-neutral"
                    }`}
                  >
                    {intentMeta.label}
                  </span>
                )}
              </div>
              {onJumpToSource && (
                <StudioIcon
                  name="arrow-up-right"
                  size="xs"
                  tone="muted"
                  className="shrink-0 opacity-75"
                />
              )}
            </div>

            <div className="text-[11px] text-[var(--gs-text-secondary)] leading-snug line-clamp-2 break-words [overflow-wrap:anywhere]">
              「{quote.quoteText}」
            </div>

            {quote.note?.trim() && (
              <div className="text-[11px] text-[var(--gs-text)] font-medium leading-snug break-words [overflow-wrap:anywhere]">
                批注：{quote.note.trim()}
              </div>
            )}
          </button>
        );
      })}
    </div>
  );
}
