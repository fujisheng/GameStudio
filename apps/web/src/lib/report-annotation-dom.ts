import type { ReportAnnotation, ReportAnnotationAnchor } from "./api";

export interface RelativeRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface TextCharPointer {
  node: Text;
  offset: number;
}

export interface IndexedChar {
  char: string;
  start: TextCharPointer;
  end: TextCharPointer;
}

export interface AnnotatableTextIndex {
  text: string;
  chars: IndexedChar[];
}

export interface ResolvedAnnotationLayout {
  annotation: ReportAnnotation;
  indexNumber: number;
  rects: RelativeRect[];
  desiredTop: number;
  pinTop: number;
  hasRangeMatch: boolean;
  sectionEl: HTMLElement | null;
}

/** 虚下划线相对文字选区矩形底边的留白偏移（px），避免紧贴字体基线压低可读性 */
export const ANNOTATION_UNDERLINE_BOTTOM_OFFSET_PX = 2;

const ANNOTATION_OVERLAP_TOLERANCE_PX = 2;

const ANNOTATION_STATUS_PRIORITY: Readonly<
  Record<ReportAnnotation["status"], number>
> = {
  open: 3,
  converted: 2,
  resolved: 1,
};

function rectsNearlyEqual(a: RelativeRect, b: RelativeRect): boolean {
  return (
    Math.abs(a.left - b.left) <= ANNOTATION_OVERLAP_TOLERANCE_PX &&
    Math.abs(a.top - b.top) <= ANNOTATION_OVERLAP_TOLERANCE_PX &&
    Math.abs(a.width - b.width) <= ANNOTATION_OVERLAP_TOLERANCE_PX &&
    Math.abs(a.height - b.height) <= ANNOTATION_OVERLAP_TOLERANCE_PX
  );
}

/**
 * 对同一正文区域重合的多条批注高亮矩形去重，仅保留最高优先级的一层可见渲染，
 * 避免半透明底色在 z-10 上层多次叠加导致正文发暗发糊。
 * 优先级：active > open(3) > converted(2) > resolved(1) > 输入顺序。
 */
export function deduplicateOverlappingAnnotationRects(
  items: ReadonlyArray<{
    annotationId: string;
    status: ReportAnnotation["status"];
    active: boolean;
    rects: ReadonlyArray<RelativeRect>;
  }>,
): Map<string, Set<number>> {
  const flattened: Array<{
    annotationId: string;
    rectIndex: number;
    rect: RelativeRect;
    activeRank: number;
    statusRank: number;
    order: number;
  }> = [];

  items.forEach((item, order) => {
    const activeRank = item.active ? 1 : 0;
    const statusRank = ANNOTATION_STATUS_PRIORITY[item.status] ?? 0;
    item.rects.forEach((rect, rectIndex) => {
      flattened.push({
        annotationId: item.annotationId,
        rectIndex,
        rect,
        activeRank,
        statusRank,
        order,
      });
    });
  });

  flattened.sort((a, b) => {
    if (a.activeRank !== b.activeRank) return b.activeRank - a.activeRank;
    if (a.statusRank !== b.statusRank) return b.statusRank - a.statusRank;
    if (a.order !== b.order) return a.order - b.order;
    return a.rectIndex - b.rectIndex;
  });

  const keptRects: RelativeRect[] = [];
  const suppressed = new Map<string, Set<number>>();

  for (const entry of flattened) {
    const overlapsExisting = keptRects.some((kept) =>
      rectsNearlyEqual(kept, entry.rect),
    );
    if (overlapsExisting) {
      let indices = suppressed.get(entry.annotationId);
      if (!indices) {
        indices = new Set<number>();
        suppressed.set(entry.annotationId, indices);
      }
      indices.add(entry.rectIndex);
    } else {
      keptRects.push(entry.rect);
    }
  }

  return suppressed;
}

const BLOCK_TAGS = new Set([
  "ADDRESS",
  "ARTICLE",
  "ASIDE",
  "BLOCKQUOTE",
  "DD",
  "DETAILS",
  "DIALOG",
  "DIV",
  "DL",
  "DT",
  "FIELDSET",
  "FIGCAPTION",
  "FIGURE",
  "FOOTER",
  "FORM",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "HEADER",
  "HGROUP",
  "HR",
  "LI",
  "MAIN",
  "NAV",
  "OL",
  "P",
  "PRE",
  "SECTION",
  "TABLE",
  "TBODY",
  "TD",
  "TFOOT",
  "TH",
  "THEAD",
  "TR",
  "UL",
]);

function asElement(node: Node | null): Element | null {
  if (!node) return null;
  if (node.nodeType === Node.ELEMENT_NODE) return node as Element;
  return node.parentElement;
}

/**
 * 判断节点是否位于批注浮层、交互输入框或可编辑控件内部，避免划词监听误触发。
 */
export function isNodeInsideAnnotationUi(node: Node | null): boolean {
  const el = asElement(node);
  if (!el) return false;
  return Boolean(
    el.closest(
      '[data-annotation-ui="true"], [data-annotation-overlay="true"], input, textarea, select, [contenteditable="true"], [contenteditable=""]',
    ),
  );
}

function findNearestBlockElement(
  node: Node,
  root: HTMLElement,
): Element | null {
  let cur: Element | null = asElement(node);
  while (cur && cur !== root) {
    if (BLOCK_TAGS.has(cur.tagName)) {
      return cur;
    }
    cur = cur.parentElement;
  }
  return root;
}

function shouldIgnoreTextNode(node: Text, root: HTMLElement): boolean {
  if (!node.nodeValue || node.nodeValue.length === 0) return true;
  const el = node.parentElement;
  if (!el) return true;
  if (isNodeInsideAnnotationUi(el)) return true;
  const nestedRoot = el.closest('[data-annotation-nested-root="true"]');
  if (nestedRoot && nestedRoot !== root) {
    return true;
  }
  if (el.closest('script, style, noscript, [aria-hidden="true"]')) {
    return true;
  }
  return false;
}

/**
 * 为容器构建折叠空白后的归一化文本索引，精确记录每个字符起止的 Text 节点偏移。
 */
export function buildAnnotatableTextIndex(
  root: HTMLElement,
): AnnotatableTextIndex {
  const doc = root.ownerDocument || document;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const chars: IndexedChar[] = [];
  let text = "";
  let prevBlock: Element | null = null;
  let lastWasSpace = true;

  let current = walker.nextNode();
  while (current) {
    const textNode = current as Text;
    if (!shouldIgnoreTextNode(textNode, root)) {
      const block = findNearestBlockElement(textNode, root);
      const raw = textNode.nodeValue ?? "";

      if (prevBlock && block !== prevBlock && !lastWasSpace && chars.length > 0) {
        const lastChar = chars[chars.length - 1]!;
        text += " ";
        chars.push({
          char: " ",
          start: lastChar.end,
          end: { node: textNode, offset: 0 },
        });
        lastWasSpace = true;
      }
      prevBlock = block;

      for (let i = 0; i < raw.length; i += 1) {
        const ch = raw[i]!;
        const isSpace = /\s/.test(ch);
        if (isSpace) {
          if (!lastWasSpace) {
            text += " ";
            chars.push({
              char: " ",
              start: { node: textNode, offset: i },
              end: { node: textNode, offset: i + 1 },
            });
            lastWasSpace = true;
          } else if (chars.length > 0) {
            chars[chars.length - 1]!.end = { node: textNode, offset: i + 1 };
          }
        } else {
          text += ch;
          chars.push({
            char: ch,
            start: { node: textNode, offset: i },
            end: { node: textNode, offset: i + 1 },
          });
          lastWasSpace = false;
        }
      }
    }
    current = walker.nextNode();
  }

  // 裁剪尾部多余空白
  while (chars.length > 0 && chars[chars.length - 1]!.char === " ") {
    chars.pop();
    text = text.slice(0, -1);
  }

  return { text, chars };
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function commonSuffixLength(a: string, b: string): number {
  const maxLen = Math.min(a.length, b.length);
  let matched = 0;
  for (let i = 1; i <= maxLen; i += 1) {
    if (a[a.length - i] === b[b.length - i]) matched += 1;
    else break;
  }
  return matched;
}

function commonPrefixLength(a: string, b: string): number {
  const maxLen = Math.min(a.length, b.length);
  let matched = 0;
  for (let i = 0; i < maxLen; i += 1) {
    if (a[i] === b[i]) matched += 1;
    else break;
  }
  return matched;
}

function findBestMatchInRoot(
  root: HTMLElement,
  quote: string,
  prefix?: string | null,
  suffix?: string | null,
  indexCache?: WeakMap<HTMLElement, AnnotatableTextIndex>,
): Range | null {
  const cleanQuote = normalizeWhitespace(quote);
  if (!cleanQuote) return null;

  let index = indexCache?.get(root);
  if (!index) {
    index = buildAnnotatableTextIndex(root);
    indexCache?.set(root, index);
  }
  if (!index.text) return null;

  const candidates: string[] = [cleanQuote];
  if (cleanQuote.endsWith("…") && cleanQuote.length > 6) {
    candidates.push(cleanQuote.slice(0, -1).trim());
  }

  let needle = "";
  const matchPositions: number[] = [];
  for (const cand of candidates) {
    if (!cand) continue;
    let pos = index.text.indexOf(cand);
    while (pos !== -1) {
      matchPositions.push(pos);
      pos = index.text.indexOf(cand, pos + 1);
    }
    if (matchPositions.length > 0) {
      needle = cand;
      break;
    }
  }

  if (matchPositions.length === 0 || !needle) {
    return null;
  }

  const normPrefix = prefix ? normalizeWhitespace(prefix) : "";
  const normSuffix = suffix ? normalizeWhitespace(suffix) : "";

  let bestPos = matchPositions[0]!;
  if (matchPositions.length > 1 && (normPrefix || normSuffix)) {
    let bestScore = -1;
    for (const pos of matchPositions) {
      let score = 0;
      if (normPrefix) {
        const before = index.text.slice(
          Math.max(0, pos - normPrefix.length - 8),
          pos,
        );
        score += commonSuffixLength(before.trimEnd(), normPrefix);
      }
      if (normSuffix) {
        const afterStart = pos + needle.length;
        const after = index.text.slice(
          afterStart,
          afterStart + normSuffix.length + 8,
        );
        score += commonPrefixLength(after.trimStart(), normSuffix);
      }
      if (score > bestScore) {
        bestScore = score;
        bestPos = pos;
      }
    }
  }

  const startEntry = index.chars[bestPos];
  const endEntry = index.chars[bestPos + needle.length - 1];
  if (!startEntry || !endEntry) return null;

  try {
    const doc = root.ownerDocument || document;
    const range = doc.createRange();
    range.setStart(startEntry.start.node, startEntry.start.offset);
    range.setEnd(endEntry.end.node, endEntry.end.offset);
    return range;
  } catch {
    return null;
  }
}

export function findSectionElement(
  container: HTMLElement,
  sectionKey?: string | null,
): HTMLElement | null {
  const cleanKey = sectionKey?.trim();
  if (!cleanKey) return null;
  const sections = Array.from(
    container.querySelectorAll("[data-annotation-section-key]"),
  ) as HTMLElement[];
  return (
    sections.find(
      (el) => el.getAttribute("data-annotation-section-key")?.trim() === cleanKey,
    ) ?? null
  );
}

/**
 * 根据批注锚点（所属区块 + 原文引用 + 前后语境）在容器内定位精确 DOM Range。
 */
export function findQuoteRangeInContainer(
  container: HTMLElement,
  anchor: ReportAnnotationAnchor,
  indexCache?: WeakMap<HTMLElement, AnnotatableTextIndex>,
): Range | null {
  const quote = anchor.quoteText?.trim();
  if (!quote) return null;

  const sectionEl = findSectionElement(container, anchor.sectionKey);
  if (sectionEl) {
    const inSection = findBestMatchInRoot(
      sectionEl,
      quote,
      anchor.prefixText,
      anchor.suffixText,
      indexCache,
    );
    if (inSection) return inSection;
  }

  return findBestMatchInRoot(
    container,
    quote,
    anchor.prefixText,
    anchor.suffixText,
    indexCache,
  );
}

/**
 * 过滤零面积矩形并按行合并碎片 DOMRect，避免 Inline 行内拆段导致的重叠或断裂。
 */
export function mergeLineRects(
  rects: ReadonlyArray<RelativeRect>,
): RelativeRect[] {
  const valid = rects.filter((r) => r.width > 0.5 && r.height > 0.5);
  if (valid.length === 0) return [];

  const sorted = [...valid].sort((a, b) =>
    Math.abs(a.top - b.top) <= 3 ? a.left - b.left : a.top - b.top,
  );

  const merged: RelativeRect[] = [];
  for (const cur of sorted) {
    const last = merged[merged.length - 1];
    if (!last) {
      merged.push({ ...cur });
      continue;
    }
    const lastBottom = last.top + last.height;
    const curBottom = cur.top + cur.height;
    const sameLine =
      Math.abs(cur.top - last.top) <= 4 &&
      Math.abs(curBottom - lastBottom) <= 4 &&
      cur.left <= last.left + last.width + 3;

    if (sameLine) {
      const nextLeft = Math.min(last.left, cur.left);
      const nextTop = Math.min(last.top, cur.top);
      const nextRight = Math.max(last.left + last.width, cur.left + cur.width);
      const nextBottom = Math.max(lastBottom, curBottom);
      last.left = nextLeft;
      last.top = nextTop;
      last.width = nextRight - nextLeft;
      last.height = nextBottom - nextTop;
    } else {
      merged.push({ ...cur });
    }
  }

  return merged;
}

/**
 * 对右侧边注序号图标进行纵轴防碰撞排布，保证批注密集时不互相重叠。
 */
export function layoutMarginPins(
  items: ReadonlyArray<{ id: string; desiredTop: number }>,
  options: { pinHeight?: number; gap?: number; minTop?: number } = {},
): Map<string, number> {
  const pinHeight = options.pinHeight ?? 24;
  const gap = options.gap ?? 6;
  const minTop = options.minTop ?? 4;

  const sorted = items
    .map((item, order) => ({ ...item, order }))
    .sort((a, b) =>
      a.desiredTop !== b.desiredTop
        ? a.desiredTop - b.desiredTop
        : a.order - b.order,
    );

  const result = new Map<string, number>();
  let nextTop = minTop;
  for (const item of sorted) {
    const placed = Math.max(item.desiredTop, nextTop);
    result.set(item.id, placed);
    nextTop = placed + pinHeight + gap;
  }
  return result;
}

/**
 * 根据容器相对坐标命中测试，返回点击位置命中的批注 ID。
 */
export function hitTestAnnotationAtPoint(
  point: { x: number; y: number },
  layouts: ReadonlyArray<ResolvedAnnotationLayout>,
): string | null {
  for (const layout of layouts) {
    for (const rect of layout.rects) {
      const withinX =
        point.x >= rect.left - 2 && point.x <= rect.left + rect.width + 2;
      const withinY =
        point.y >= rect.top - 3 && point.y <= rect.top + rect.height + 3;
      if (withinX && withinY) {
        return layout.annotation.id;
      }
    }
  }
  return null;
}

export function clientRectsToRelative(
  clientRects: ReadonlyArray<DOMRect>,
  containerRect: DOMRect,
): RelativeRect[] {
  const out: RelativeRect[] = [];
  for (const r of clientRects) {
    if (r.width <= 0.5 || r.height <= 0.5) continue;
    out.push({
      left: r.left - containerRect.left,
      top: r.top - containerRect.top,
      width: r.width,
      height: r.height,
    });
  }
  return mergeLineRects(out);
}

/**
 * 解析当前容器内所有批注的正文虚下划线矩形、锚定区块与防碰撞右侧序号坐标。
 */
export function resolveAnnotationLayouts(
  container: HTMLElement,
  annotations: ReadonlyArray<ReportAnnotation>,
): ResolvedAnnotationLayout[] {
  const containerRect = container.getBoundingClientRect();
  const textIndexCache = new WeakMap<HTMLElement, AnnotatableTextIndex>();

  const preliminary = annotations.map((ann, idx) => {
    const indexNumber = idx + 1;
    const sectionEl = findSectionElement(container, ann.anchor.sectionKey);
    const range = ann.anchor.quoteText
      ? findQuoteRangeInContainer(container, ann.anchor, textIndexCache)
      : null;

    let rects: RelativeRect[] = [];
    let desiredTop = 4 + idx * 30;
    const hasRangeMatch = Boolean(range);

    if (range) {
      try {
        const rawRects = Array.from(range.getClientRects?.() ?? []);
        rects = clientRectsToRelative(rawRects, containerRect);
        if (rects.length === 0) {
          const bound = range.getBoundingClientRect?.();
          if (bound && bound.width > 0.5 && bound.height > 0.5) {
            rects = clientRectsToRelative([bound], containerRect);
          }
        }
      } catch {
        rects = [];
      }

      if (rects.length > 0) {
        desiredTop = Math.max(4, rects[0]!.top);
      } else {
        const fallbackEl =
          asElement(range.startContainer) ?? sectionEl;
        const elRect = fallbackEl?.getBoundingClientRect?.();
        if (elRect && elRect.height > 0.5) {
          desiredTop = Math.max(4, elRect.top - containerRect.top);
        }
      }
    } else if (sectionEl) {
      const secRect = sectionEl.getBoundingClientRect?.();
      if (secRect && secRect.height > 0.5) {
        desiredTop = Math.max(4, secRect.top - containerRect.top + 4);
      }
    }

    return {
      annotation: ann,
      indexNumber,
      rects,
      desiredTop,
      hasRangeMatch,
      sectionEl,
    };
  });

  const pinMap = layoutMarginPins(
    preliminary.map((item) => ({
      id: item.annotation.id,
      desiredTop: item.desiredTop,
    })),
    { pinHeight: 24, gap: 6, minTop: 4 },
  );

  return preliminary.map((item) => ({
    ...item,
    pinTop: pinMap.get(item.annotation.id) ?? item.desiredTop,
  }));
}
