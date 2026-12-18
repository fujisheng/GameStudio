import { useEffect, type RefObject } from "react";
import type { ChatQuote } from "../../lib/api";
import { findQuoteRangesInElement } from "../../lib/chat-quotes-ui";

function escapeCssAttributeValue(raw: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(raw);
  }
  return raw.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

type HighlightRegistryLike = Map<string, Set<Range>> & {
  set: (key: string, value: unknown) => unknown;
  delete: (key: string) => boolean;
};

/**
 * 使用浏览器原生 CSS Custom Highlight API 在原文节点上无侵入渲染划词引用底色高亮，
 * 完全不修改 React 托管的 DOM 结构，卸载时自动清理；低版本浏览器安全降级。
 */
export function useChatQuoteHighlights(
  containerRef: RefObject<HTMLElement | null>,
  draftQuotes: ReadonlyArray<ChatQuote>,
  referencedQuotes: ReadonlyArray<ChatQuote>,
  renderKey: string | number,
) {
  useEffect(() => {
    if (typeof window === "undefined") return;
    const cssObj = (window as unknown as {
      CSS?: { highlights?: HighlightRegistryLike };
    }).CSS;
    const HighlightCtor = (window as unknown as {
      Highlight?: new (...ranges: Range[]) => unknown;
    }).Highlight;

    if (!cssObj?.highlights || typeof HighlightCtor !== "function") {
      return;
    }

    const container = containerRef.current;
    if (!container) return;

    const collectRanges = (quotes: ReadonlyArray<ChatQuote>): Range[] => {
      const ranges: Range[] = [];
      for (const q of quotes) {
        if (q.scope !== "selection") continue;
        const target = container.querySelector(
          `[data-quote-target-id="${escapeCssAttributeValue(q.targetId)}"]`,
        ) as HTMLElement | null;
        if (!target) continue;
        const matched = findQuoteRangesInElement(
          target,
          q.quoteText,
          q.prefixText,
          q.suffixText,
        );
        for (const r of matched) {
          ranges.push(r);
        }
      }
      return ranges;
    };

    try {
      const draftRanges = collectRanges(draftQuotes);
      const refRanges = collectRanges(referencedQuotes);

      if (draftRanges.length > 0) {
        cssObj.highlights.set(
          "gs-quote-draft",
          new HighlightCtor(...draftRanges),
        );
      } else {
        cssObj.highlights.delete("gs-quote-draft");
      }

      if (refRanges.length > 0) {
        cssObj.highlights.set(
          "gs-quote-referenced",
          new HighlightCtor(...refRanges),
        );
      } else {
        cssObj.highlights.delete("gs-quote-referenced");
      }
    } catch {
      // 忽略异常 Range 或未支持环境
    }

    return () => {
      try {
        cssObj.highlights?.delete("gs-quote-draft");
        cssObj.highlights?.delete("gs-quote-referenced");
      } catch {
        // ignore cleanup errors
      }
    };
  }, [containerRef, draftQuotes, referencedQuotes, renderKey]);
}
