import { useEffect, useState, type RefObject } from "react";
import type { ChatQuote, ChatQuoteSourceSession } from "../../lib/api";
import { extractChatSelectionQuote } from "../../lib/chat-quotes-ui";
import { StudioIcon } from "../icons";

export interface ChatQuoteSelectionToolbarProps {
  containerRef: RefObject<HTMLElement | null>;
  sourceSession: ChatQuoteSourceSession;
  active: boolean;
  onQuoteSelection: (quote: ChatQuote) => void;
  onAnnotateSelection: (quote: ChatQuote) => void;
  testId?: string;
}

interface FloatingQuoteToolbarState {
  quote: ChatQuote;
  top: number;
  left: number;
}

/**
 * Codex 式会话划词引用浮动胶囊条：在被选文本上方就近展示「引用」与「就地批注」。
 * 仅在选区位于带有 data-quote-target-id 的会话条目内部时激活，滚动时自动隐藏。
 */
export function ChatQuoteSelectionToolbar({
  containerRef,
  sourceSession,
  active,
  onQuoteSelection,
  onAnnotateSelection,
  testId = "chat-quote-selection-toolbar",
}: ChatQuoteSelectionToolbarProps) {
  const [floating, setFloating] = useState<FloatingQuoteToolbarState | null>(
    null,
  );

  useEffect(() => {
    if (!active) {
      setFloating(null);
      return;
    }

    const syncSelection = () => {
      const container = containerRef.current;
      const sel =
        typeof window !== "undefined" ? window.getSelection() : null;
      const quote = extractChatSelectionQuote(container, sel, sourceSession);
      if (!quote || !sel || sel.rangeCount === 0) {
        setFloating(null);
        return;
      }
      const range = sel.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        setFloating(null);
        return;
      }
      const vw = typeof window !== "undefined" ? window.innerWidth : 1360;
      const top = Math.max(12, rect.top - 42);
      const left = Math.min(
        Math.max(16, rect.left + rect.width / 2 - 96),
        vw - 220,
      );
      setFloating({ quote, top, left });
    };

    const handleClear = () => {
      setFloating(null);
    };

    document.addEventListener("selectionchange", syncSelection);
    document.addEventListener("mouseup", syncSelection);
    document.addEventListener("keyup", syncSelection);
    window.addEventListener("scroll", handleClear, true);

    return () => {
      document.removeEventListener("selectionchange", syncSelection);
      document.removeEventListener("mouseup", syncSelection);
      document.removeEventListener("keyup", syncSelection);
      window.removeEventListener("scroll", handleClear, true);
    };
  }, [active, containerRef, sourceSession]);

  if (!active || !floating) {
    return null;
  }

  const clearSelection = () => {
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      // ignore selection clear errors in jsdom
    }
  };

  return (
    <div
      data-testid={testId}
      data-quote-ignore-selection="true"
      style={{
        position: "fixed",
        top: `${floating.top}px`,
        left: `${floating.left}px`,
        zIndex: 60,
      }}
      className="gs-annotation-selection-bar rounded-full border p-1 flex items-center gap-1"
    >
      <button
        type="button"
        data-testid="chat-quote-selection-add-btn"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          const picked = floating.quote;
          setFloating(null);
          clearSelection();
          onQuoteSelection(picked);
        }}
        className="gs-btn-primary inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold"
      >
        <StudioIcon name="quote" size="xs" />
        <span>引用</span>
      </button>
      <button
        type="button"
        data-testid="chat-quote-selection-annotate-btn"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          const picked = floating.quote;
          setFloating(null);
          clearSelection();
          onAnnotateSelection(picked);
        }}
        className="gs-btn-ghost inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium text-[var(--gs-text)]"
      >
        <StudioIcon name="edit" size="xs" />
        <span>就地批注</span>
      </button>
    </div>
  );
}
