import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { ChatQuote, ChatQuoteIntent } from "../../lib/api";
import { formatChatQuoteHeader } from "../../lib/chat-quotes-ui";
import { StudioIcon } from "../icons";
import { formatSendShortcutLabel } from "../../lib/platform-shortcuts";

export interface ChatInlineQuoteComposerProps {
  quote: ChatQuote;
  sessionKind: "coordinator" | "worker";
  submitting?: boolean;
  onStageToComposer: (updatedQuote: ChatQuote) => void;
  onSendImmediately: (updatedQuote: ChatQuote) => Promise<void> | void;
  onCancel: () => void;
}

/**
 * 文档流划词内联批注框（仅用于局部划词批注，严禁使用遮罩浮层）：
 * 紧跟在被划词消息下方顺流展开，支持切换「转为任务 / 仅作注释」并一键入栏或直发。
 */
export function ChatInlineQuoteComposer({
  quote,
  sessionKind,
  submitting = false,
  onStageToComposer,
  onSendImmediately,
  onCancel,
}: ChatInlineQuoteComposerProps) {
  const [intent, setIntent] = useState<ChatQuoteIntent>(
    quote.intent === "note" ? "note" : "task",
  );
  const [note, setNote] = useState(quote.note ?? "");
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    setIntent(quote.intent === "note" ? "note" : "task");
    setNote(quote.note ?? "");
    const timer = setTimeout(() => {
      inputRef.current?.focus();
    }, 20);
    return () => clearTimeout(timer);
  }, [quote.id, quote.intent, quote.note]);

  const buildUpdatedQuote = (): ChatQuote => ({
    ...quote,
    intent,
    note: note.trim() ? note.trim() : undefined,
  });

  const canSendNow = Boolean(note.trim()) && !submitting;

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onCancel();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && canSendNow) {
      e.preventDefault();
      void onSendImmediately(buildUpdatedQuote());
    }
  };

  const taskLabel = sessionKind === "coordinator" ? "转为任务" : "定向指令";
  const noteLabel = sessionKind === "coordinator" ? "仅作注释" : "补充说明";

  return (
    <div
      data-testid="chat-inline-quote-composer"
      data-quote-ignore-selection="true"
      className="gs-quote-inline-composer gs-stream-reveal mt-2 w-full rounded-xl border p-3 flex flex-col gap-2 min-w-0"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <StudioIcon
            name="quote"
            size="xs"
            tone="secondary"
            className="shrink-0"
          />
          <span className="text-[11px] font-semibold text-[var(--gs-text-strong)] truncate">
            划词批注 · {formatChatQuoteHeader(quote)}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            data-testid="inline-quote-intent-task"
            data-active={intent === "task" ? "true" : "false"}
            onClick={() => setIntent("task")}
            className={`gs-wiki-pill inline-flex items-center rounded-md px-2 py-0.5 text-[10.5px] font-medium ${
              intent === "task" ? "gs-wiki-pill-accent" : ""
            }`}
          >
            {taskLabel}
          </button>
          <button
            type="button"
            data-testid="inline-quote-intent-note"
            data-active={intent === "note" ? "true" : "false"}
            onClick={() => setIntent("note")}
            className={`gs-wiki-pill inline-flex items-center rounded-md px-2 py-0.5 text-[10.5px] font-medium ${
              intent === "note" ? "gs-wiki-pill-accent" : ""
            }`}
          >
            {noteLabel}
          </button>
        </div>
      </div>

      <div className="gs-annotation-quote rounded-lg px-2.5 py-1.5 text-[11px] italic line-clamp-2 break-words [overflow-wrap:anywhere]">
        「{quote.quoteText}」
      </div>

      <textarea
        ref={inputRef}
        rows={2}
        data-testid="inline-quote-note-input"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={
          intent === "note"
            ? `写下注释、讨论问题或注意事项…（${formatSendShortcutLabel()} 发送）`
            : `写下基于该引用的调整指令或新任务要求…（${formatSendShortcutLabel()} 发送）`
        }
        className="gs-input w-full rounded-lg border px-2.5 py-1.5 text-xs leading-relaxed resize-y"
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[10.5px] gs-text-muted">
          {intent === "note" && sessionKind === "coordinator"
            ? "将附带引用上下文进入只读探讨，不直接改动代码"
            : "随消息附带引用定位一并送达"}
        </span>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            data-testid="inline-quote-cancel-btn"
            onClick={onCancel}
            className="gs-btn-ghost rounded-lg border px-2 py-1 text-[11px] font-medium"
          >
            取消
          </button>
          <button
            type="button"
            data-testid="inline-quote-stage-btn"
            onClick={() => onStageToComposer(buildUpdatedQuote())}
            className="gs-btn-ghost rounded-lg border px-2.5 py-1 text-[11px] font-medium text-[var(--gs-text)]"
          >
            加入引用栏
          </button>
          <button
            type="button"
            data-testid="inline-quote-send-btn"
            disabled={!canSendNow}
            onClick={() => void onSendImmediately(buildUpdatedQuote())}
            className="gs-btn-primary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold disabled:opacity-45"
          >
            <StudioIcon name="send" size="xs" />
            <span>{submitting ? "发送中…" : "立即发送"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
