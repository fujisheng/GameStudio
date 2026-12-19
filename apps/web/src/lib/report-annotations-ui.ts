import { useEffect, useState } from "react";
import type {
  ReportAnnotationAnchor,
  ReportAnnotationConversionDispatchState,
  ReportAnnotationKind,
  ReportAnnotationSplitStrategy,
  ReportAnnotationStatus,
  ReportAnnotationTargetKind,
} from "../lib/api";
import { isNodeInsideAnnotationUi } from "./report-annotation-dom";

export const ANNOTATION_KIND_ORDER: ReadonlyArray<ReportAnnotationKind> = [
  "issue",
  "suggestion",
  "question",
  "followup",
];

export const ANNOTATION_KIND_META: Readonly<
  Record<ReportAnnotationKind, { label: string; badgeClass: string }>
> = {
  issue: {
    label: "问题待改",
    badgeClass: "gs-badge gs-badge-warning",
  },
  suggestion: {
    label: "优化建议",
    badgeClass: "gs-badge gs-badge-neutral",
  },
  question: {
    label: "疑问核实",
    badgeClass: "gs-badge gs-badge-neutral",
  },
  followup: {
    label: "延伸任务",
    badgeClass: "gs-badge gs-badge-neutral",
  },
};

export const ANNOTATION_STATUS_META: Readonly<
  Record<ReportAnnotationStatus, { label: string; badgeClass: string }>
> = {
  open: {
    label: "待处理",
    badgeClass: "gs-badge gs-badge-neutral",
  },
  converted: {
    label: "已转总控",
    badgeClass: "gs-badge gs-badge-neutral",
  },
  resolved: {
    label: "已解决",
    badgeClass: "gs-badge gs-badge-neutral",
  },
};

export const SPLIT_STRATEGY_OPTIONS: ReadonlyArray<{
  key: ReportAnnotationSplitStrategy;
  label: string;
  hint: string;
}> = [
  {
    key: "auto",
    label: "总控智能拆单",
    hint: "由总控结合批注主题与耦合度自动决定合并或拆为多单",
  },
  {
    key: "single",
    label: "合为 1 个任务",
    hint: "把所选批注合并为单个任务集中处理",
  },
  {
    key: "multiple",
    label: "拆分多个任务",
    hint: "按批注独立事项拆分为多个工单分别派发",
  },
];

export const CONVERSION_STATE_META: Readonly<
  Record<
    ReportAnnotationConversionDispatchState,
    { label: string; badgeClass: string }
  >
> = {
  dispatching: {
    label: "总控调度中",
    badgeClass: "gs-badge gs-badge-warning",
  },
  assigned: {
    label: "已派发工单",
    badgeClass: "gs-badge gs-badge-neutral",
  },
  completed: {
    label: "已全部完成",
    badgeClass: "gs-badge gs-badge-success",
  },
  attention: {
    label: "需关注",
    badgeClass: "gs-badge gs-badge-danger",
  },
};

export const TICKET_STATUS_SHORT_LABEL: Readonly<Record<string, string>> = {
  queued: "排队中",
  running: "执行中",
  waiting_human: "待拍板",
  ready_to_merge: "待合入",
  merging: "合入中",
  merge_blocked: "合入受阻",
  merged: "已完成",
  blocked: "阻塞",
  failed: "失败",
  stopped: "已停止",
};

export function makeAnnotationCountKey(
  targetKind: ReportAnnotationTargetKind,
  targetKey: string,
): string {
  return `${targetKind}::${targetKey}`;
}

/** 检测是否处于 >= 1280px 桌面宽屏（用于单一实例决定批注栏停靠右侧或内联呈现） */
export function useIsXlDesktop(): boolean {
  const [isXl, setIsXl] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1280 : true,
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const sync = () => setIsXl(window.innerWidth >= 1280);
    sync();
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, []);

  return isXl;
}

/** 检测是否处于 >= 1024px 桌面分栏（用于决定左侧按需批注栏停靠左栏或移动端左滑覆盖） */
export function useIsLgDesktop(): boolean {
  const [isLg, setIsLg] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1024 : true,
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const sync = () => setIsLg(window.innerWidth >= 1024);
    sync();
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, []);

  return isLg;
}

function getElementFromNode(node: Node | null): Element | null {
  if (!node) return null;
  if (node.nodeType === Node.ELEMENT_NODE) return node as Element;
  return node.parentElement;
}

function findNearestHeadingText(
  container: HTMLElement,
  anchorNode: Node,
): string | null {
  const headings = Array.from(
    container.querySelectorAll("h1, h2, h3, h4"),
  ) as HTMLElement[];
  let latest: string | null = null;
  for (const heading of headings) {
    const pos = heading.compareDocumentPosition(anchorNode);
    const isBeforeOrContains =
      Boolean(pos & Node.DOCUMENT_POSITION_FOLLOWING) ||
      Boolean(pos & Node.DOCUMENT_POSITION_CONTAINED_BY) ||
      heading === anchorNode;
    if (isBeforeOrContains) {
      const txt = heading.textContent?.trim();
      if (txt) latest = txt.slice(0, 180);
    }
  }
  return latest;
}

/**
 * 从当前浏览器划词 Selection 提取所属报告区块/Markdown 标题、引用文本及前后语境指纹。
 */
export function extractSelectionAnchorFromContainer(
  container: HTMLElement | null,
  selection: Selection | null,
): ReportAnnotationAnchor | null {
  if (!container || !selection || selection.rangeCount === 0 || selection.isCollapsed) {
    return null;
  }
  const range = selection.getRangeAt(0);
  if (
    !container.contains(range.startContainer) ||
    !container.contains(range.endContainer)
  ) {
    return null;
  }
  if (
    isNodeInsideAnnotationUi(range.startContainer) ||
    isNodeInsideAnnotationUi(range.endContainer) ||
    isNodeInsideAnnotationUi(range.commonAncestorContainer)
  ) {
    return null;
  }
  const startEl = getElementFromNode(range.startContainer);
  const endEl = getElementFromNode(range.endContainer);
  const startNested = startEl?.closest('[data-annotation-nested-root="true"]');
  const endNested = endEl?.closest('[data-annotation-nested-root="true"]');
  if (
    (startNested && startNested !== container) ||
    (endNested && endNested !== container)
  ) {
    return null;
  }
  const rawQuote = selection.toString().replace(/\s+/g, " ").trim();
  if (!rawQuote || rawQuote.length < 2) {
    return null;
  }
  const quoteText =
    rawQuote.length > 600 ? `${rawQuote.slice(0, 599)}…` : rawQuote;

  const sectionEl = startEl?.closest("[data-annotation-section-key]") as HTMLElement | null;
  let sectionKey = sectionEl?.getAttribute("data-annotation-section-key")?.trim() || undefined;
  let sectionLabel =
    sectionEl?.getAttribute("data-annotation-section-label")?.trim() || undefined;

  if (!sectionLabel) {
    const heading = findNearestHeadingText(container, range.startContainer);
    if (heading) {
      sectionLabel = heading;
      if (!sectionKey) {
        sectionKey = heading.slice(0, 100);
      }
    }
  }

  let prefixText: string | undefined;
  let suffixText: string | undefined;
  try {
    const contextRoot = sectionEl ?? container;
    const preRange = document.createRange();
    preRange.selectNodeContents(contextRoot);
    preRange.setEnd(range.startContainer, range.startOffset);
    const preRaw = preRange.toString().replace(/\s+/g, " ").trim();
    if (preRaw) {
      prefixText = preRaw.slice(-36);
    }

    const postRange = document.createRange();
    postRange.selectNodeContents(contextRoot);
    postRange.setStart(range.endContainer, range.endOffset);
    const postRaw = postRange.toString().replace(/\s+/g, " ").trim();
    if (postRaw) {
      suffixText = postRaw.slice(0, 36);
    }
  } catch {
    // 部分跨节点 DOM 边界提取前后文失败时安全忽略
  }

  return {
    ...(sectionKey ? { sectionKey } : {}),
    ...(sectionLabel ? { sectionLabel } : {}),
    quoteText,
    ...(prefixText ? { prefixText } : {}),
    ...(suffixText ? { suffixText } : {}),
  };
}
