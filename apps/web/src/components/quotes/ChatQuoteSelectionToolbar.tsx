import { useEffect, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { ChatQuote, ChatQuoteSourceSession } from "../../lib/api";
import { extractChatSelectionQuote } from "../../lib/chat-quotes-ui";
import { StudioIcon } from "../icons";

export interface ChatQuoteSelectionToolbarProps {
  containerRef: RefObject<HTMLElement | null>;
  sourceSession: ChatQuoteSourceSession;
  active: boolean;
  suppressed?: boolean;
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
 * Codex 式会话划词引用浮动胶囊条：在被选文本上方就近展示「引用」与「批注」。
 * 仅在选区位于带有 data-quote-target-id 的会话条目内部且未被右键菜单抑制时激活。
 */
export function ChatQuoteSelectionToolbar({
  containerRef,
  sourceSession,
  active,
  suppressed = false,
  onQuoteSelection,
  onAnnotateSelection,
  testId = "chat-quote-selection-toolbar",
}: ChatQuoteSelectionToolbarProps) {
  const [floating, setFloating] = useState<FloatingQuoteToolbarState | null>(
    null,
  );

  useEffect(() => {
    if (!active || suppressed) {
      setFloating(null);
      return;
    }

    const container = containerRef.current;
    let syncRafId: number | null = null;

    const syncSelection = () => {
      const curContainer = containerRef.current;
      const sel =
        typeof window !== "undefined" ? window.getSelection() : null;
      const quote = extractChatSelectionQuote(curContainer, sel, sourceSession);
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

    const scheduleSync = () => {
      if (typeof window === "undefined") return;
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) return;
      if (syncRafId !== null) {
        window.cancelAnimationFrame(syncRafId);
      }
      syncRafId = window.requestAnimationFrame(() => {
        syncRafId = null;
        syncSelection();
      });
    };

    const handleClear = () => {
      setFloating(null);
    };

    const resizeObserver =
      typeof ResizeObserver !== "undefined" && container
        ? new ResizeObserver(() => scheduleSync())
        : null;
    if (resizeObserver && container) {
      resizeObserver.observe(container);
      if (container.parentElement) {
        resizeObserver.observe(container.parentElement);
      }
    }

    document.addEventListener("selectionchange", syncSelection);
    document.addEventListener("mouseup", syncSelection);
    document.addEventListener("keyup", syncSelection);
    window.addEventListener("scroll", handleClear, true);
    window.addEventListener("resize", scheduleSync);
    window.addEventListener("transitionend", scheduleSync, true);
    container?.addEventListener("animationend", scheduleSync);

    return () => {
      if (syncRafId !== null && typeof window !== "undefined") {
        window.cancelAnimationFrame(syncRafId);
        syncRafId = null;
      }
      resizeObserver?.disconnect();
      document.removeEventListener("selectionchange", syncSelection);
      document.removeEventListener("mouseup", syncSelection);
      document.removeEventListener("keyup", syncSelection);
      window.removeEventListener("scroll", handleClear, true);
      window.removeEventListener("resize", scheduleSync);
      window.removeEventListener("transitionend", scheduleSync, true);
      container?.removeEventListener("animationend", scheduleSync);
    };
  }, [active, suppressed, containerRef, sourceSession]);

  if (!active || suppressed || !floating || typeof document === "undefined") {
    return null;
  }

  const clearSelection = () => {
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      // ignore selection clear errors in jsdom
    }
  };

  return createPortal(
    <div
      data-testid={testId}
      data-quote-ignore-selection="true"
      style={{
        position: "fixed",
        top: `${floating.top}px`,
        left: `${floating.left}px`,
        zIndex: 85,
      }}
      className="gs-annotation-selection-bar gs-ring-hairline-menu rounded-[10px] p-1 flex items-center gap-1"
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
        className="gs-btn-primary inline-flex h-[24px] items-center gap-1.5 rounded-[6px] px-3 text-[11px] font-semibold"
      >
        <StudioIcon name="quote" size="xs" />
        <span>引用</span>
      </button>
      <button
        type="button"
        data-testid="chat-quote-selection-annotate-btn"
        title="对选中文字添加划词批注"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          const picked = floating.quote;
          setFloating(null);
          clearSelection();
          onAnnotateSelection(picked);
        }}
        className="gs-btn-ghost inline-flex h-[24px] items-center gap-1 rounded-[6px] px-2.5 text-[11px] font-medium text-[var(--foreground,var(--gs-text))]"
      >
        <StudioIcon name="edit" size="xs" />
        <span>批注</span>
      </button>
    </div>,
    document.body,
  );
}
