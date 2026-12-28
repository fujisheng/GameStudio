import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import type { StructuredMention } from "@gamestudio/protocol";
import {
  api,
  type ReportAnnotation,
  type ReportAnnotationAnchor,
  type ReportAnnotationKind,
} from "../lib/api";
import { createOrgMentionAdapter } from "../lib/mentions/parser";
import type { MentionMemberLike } from "../lib/mentions/types";
import { useMentionAutocomplete } from "../lib/mentions/use-mention-autocomplete";
import {
  ANNOTATION_UNDERLINE_BOTTOM_OFFSET_PX,
  buildAnnotatableTextIndex,
  clientRectsToRelative,
  deduplicateOverlappingAnnotationRects,
  findSectionElement,
  hitTestAnnotationAtPoint,
  isNodeInsideAnnotationUi,
  layoutMarginPins,
  resolveAnnotationLayouts,
  type RelativeRect,
  type ResolvedAnnotationLayout,
} from "../lib/report-annotation-dom";
import {
  ANNOTATION_KIND_META,
  ANNOTATION_KIND_ORDER,
  ANNOTATION_STATUS_META,
  extractSelectionAnchorFromContainer,
} from "../lib/report-annotations-ui";
import { useOptionalRightDockActions } from "../lib/right-dock/context";
import { useOptionalStudio } from "../lib/store";
import type { TargetReportAnnotationsController } from "../lib/use-target-report-annotations";
import { MentionPopover } from "./chat/MentionPopover";
import { StudioIcon } from "./icons";
import { ChatAutolinkText } from "./right-dock/ChatAutolinkText";
import { formatSendShortcutLabel } from "../lib/platform-shortcuts";
import {
  copyTextSafely,
  QuoteContextMenu,
  useQuoteContextMenu,
} from "./quotes";

export interface ReportInlineAnnotationLayerProps {
  containerRef: RefObject<HTMLElement | null>;
  active: boolean;
  controller: TargetReportAnnotationsController;
  projectId?: string | null;
  members?: ReadonlyArray<MentionMemberLike>;
  hoveredAnnotationId?: string | null;
  flashedAnnotationId?: string | null;
  onHoverAnnotation?: (id: string | null) => void;
  onRequestConvertInDrawer?: (annotationId: string) => void;
  onOpenAnnotationsDrawer?: (annotationId?: string) => void;
  convertActionLabel?: string;
  readOnly?: boolean;
  onQuoteSelection?: (anchor: ReportAnnotationAnchor) => void;
  quoteActionLabel?: string;
  suppressedToolbar?: boolean;
}

interface SelectionToolbarState {
  anchor: ReportAnnotationAnchor;
  rects: RelativeRect[];
  toolbarTop: number;
  toolbarLeft: number;
  composerTop: number;
  composerLeft: number;
}

interface InlineDraftState {
  anchor: ReportAnnotationAnchor;
  rects: RelativeRect[];
  top: number;
  left: number;
  autoFocus: boolean;
}

function clampCardLeft(
  preferredLeft: number,
  cardWidth: number,
  containerWidth: number,
  safeRightMargin = 8,
): number {
  const maxLeft = Math.max(8, containerWidth - cardWidth - safeRightMargin);
  return Math.max(8, Math.min(preferredLeft, maxLeft));
}

const COMPACT_STRIP_RE = /[\s,，.。;；:：!！?？()（）【】[\]「」""''\-—–·]/g;

function makeRangeFromIndexedSpan(
  doc: Document,
  chars: ReturnType<typeof buildAnnotatableTextIndex>["chars"],
  startIdx: number,
  endIdxExclusive: number,
): Range | null {
  const startEntry = chars[startIdx];
  const endEntry = chars[endIdxExclusive - 1];
  if (!startEntry || !endEntry) return null;
  try {
    const range = doc.createRange();
    range.setStart(startEntry.start.node, startEntry.start.offset);
    range.setEnd(endEntry.end.node, endEntry.end.offset);
    return range;
  } catch {
    return null;
  }
}

function resolveFuzzyQuoteRange(
  root: HTMLElement,
  quoteText: string,
): Range | null {
  const cleanQuote = quoteText.replace(/\s+/g, " ").trim();
  if (!cleanQuote) return null;
  const index = buildAnnotatableTextIndex(root);
  if (!index.text || index.chars.length === 0) return null;
  const doc = root.ownerDocument || document;
  const qLen = cleanQuote.length;
  const minAnchor = Math.min(6, Math.max(4, Math.ceil(qLen * 0.35)));
  const maxGap = 16;

  // Tier 1a: longest matching suffix + nearby remaining prefix (handles small missing/inserted words)
  let bestSpan: { start: number; end: number; score: number } | null = null;
  for (let sufLen = qLen - 1; sufLen >= minAnchor; sufLen -= 1) {
    const suffix = cleanQuote.slice(qLen - sufLen);
    const sufPos = index.text.indexOf(suffix);
    if (sufPos === -1) continue;
    const remPrefix = cleanQuote.slice(0, qLen - sufLen).trim();
    let candidate: { start: number; end: number; score: number } | null = null;
    if (remPrefix.length >= 2) {
      const winStart = Math.max(0, sufPos - remPrefix.length - maxGap);
      const windowText = index.text.slice(winStart, sufPos);
      const preExact = windowText.lastIndexOf(remPrefix);
      if (preExact !== -1) {
        candidate = {
          start: winStart + preExact,
          end: sufPos + sufLen,
          score: remPrefix.length + sufLen,
        };
      } else {
        const probeLen = Math.min(remPrefix.length, 3);
        for (let len = remPrefix.length - 1; len >= probeLen; len -= 1) {
          const sub = remPrefix.slice(0, len);
          const subIdx = windowText.lastIndexOf(sub);
          if (subIdx !== -1) {
            candidate = {
              start: winStart + subIdx,
              end: sufPos + sufLen,
              score: len + sufLen,
            };
            break;
          }
        }
      }
    }
    bestSpan = candidate ?? { start: sufPos, end: sufPos + sufLen, score: sufLen };
    break;
  }

  // Tier 1b: longest matching prefix + nearby remaining suffix
  if (!bestSpan || bestSpan.score < qLen - 2) {
    for (let preLen = qLen - 1; preLen >= minAnchor; preLen -= 1) {
      const prefix = cleanQuote.slice(0, preLen);
      const prePos = index.text.indexOf(prefix);
      if (prePos === -1) continue;
      const remSuffix = cleanQuote.slice(preLen).trim();
      if (remSuffix.length >= 2) {
        const winStart = prePos + preLen;
        const winEnd = Math.min(
          index.text.length,
          winStart + remSuffix.length + maxGap,
        );
        const windowText = index.text.slice(winStart, winEnd);
        const sufExact = windowText.indexOf(remSuffix);
        if (sufExact !== -1) {
          const score = preLen + remSuffix.length;
          if (!bestSpan || score > bestSpan.score) {
            bestSpan = {
              start: prePos,
              end: winStart + sufExact + remSuffix.length,
              score,
            };
          }
          break;
        }
      }
      if (!bestSpan || preLen > bestSpan.score) {
        bestSpan = { start: prePos, end: prePos + preLen, score: preLen };
      }
      break;
    }
  }

  if (bestSpan) {
    const ranged = makeRangeFromIndexedSpan(
      doc,
      index.chars,
      bestSpan.start,
      bestSpan.end,
    );
    if (ranged) return ranged;
  }

  // Tier 1c: longest contiguous substring (>= 40% length)
  const minSub = Math.min(6, Math.max(4, Math.ceil(qLen * 0.4)));
  for (let len = qLen - 1; len >= minSub; len -= 1) {
    for (let start = 0; start <= qLen - len; start += 1) {
      const slice = cleanQuote.slice(start, start + len).trim();
      if (slice.length < minSub) continue;
      const pos = index.text.indexOf(slice);
      if (pos !== -1) {
        const ranged = makeRangeFromIndexedSpan(
          doc,
          index.chars,
          pos,
          pos + slice.length,
        );
        if (ranged) return ranged;
      }
    }
  }

  // Tier 2: compact match stripping whitespace and punctuation
  const compactQuote = cleanQuote.replace(COMPACT_STRIP_RE, "");
  if (compactQuote.length >= 4) {
    let compactText = "";
    const origMap: number[] = [];
    for (let i = 0; i < index.text.length; i += 1) {
      const ch = index.text[i]!;
      if (!COMPACT_STRIP_RE.test(ch)) {
        compactText += ch;
        origMap.push(i);
      }
      COMPACT_STRIP_RE.lastIndex = 0;
    }
    const cPos = compactText.indexOf(compactQuote);
    if (cPos !== -1) {
      const startOrig = origMap[cPos]!;
      const endOrig = origMap[cPos + compactQuote.length - 1]! + 1;
      const ranged = makeRangeFromIndexedSpan(doc, index.chars, startOrig, endOrig);
      if (ranged) return ranged;
    }
  }

  return null;
}

function resolveSectionAnchorRange(sectionEl: HTMLElement): Range | null {
  const target =
    sectionEl.querySelector("h1, h2, h3, h4, p, li") ?? sectionEl;
  if (!target.textContent?.trim()) return null;
  try {
    const doc = sectionEl.ownerDocument || document;
    const range = doc.createRange();
    range.selectNodeContents(target);
    return range;
  } catch {
    return null;
  }
}

function extractRangeRelativeRects(
  range: Range,
  containerRect: DOMRect,
  firstLineOnly = false,
): RelativeRect[] {
  try {
    const rawRects = Array.from(range.getClientRects?.() ?? []);
    let rects = clientRectsToRelative(rawRects, containerRect);
    if (rects.length === 0) {
      const bound = range.getBoundingClientRect?.();
      if (bound && bound.width > 0.5 && bound.height > 0.5) {
        rects = clientRectsToRelative([bound], containerRect);
      }
    }
    return firstLineOnly ? rects.slice(0, 1) : rects;
  } catch {
    return [];
  }
}

function formatShortTime(ts: number): string {
  try {
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return "";
    const p = (n: number) => String(n).padStart(2, "0");
    return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  } catch {
    return "";
  }
}

export function ReportInlineAnnotationLayer({
  containerRef,
  active,
  controller,
  projectId: projectIdProp,
  members: membersProp,
  hoveredAnnotationId = null,
  flashedAnnotationId = null,
  onHoverAnnotation,
  onRequestConvertInDrawer,
  onOpenAnnotationsDrawer,
  convertActionLabel = "去转任务",
  readOnly = false,
  onQuoteSelection,
  quoteActionLabel = "引用",
  suppressedToolbar = false,
}: ReportInlineAnnotationLayerProps) {
  const [layouts, setLayouts] = useState<ResolvedAnnotationLayout[]>([]);
  const [containerWidth, setContainerWidth] = useState(760);
  const [hasOuterMargin, setHasOuterMargin] = useState(true);

  // 两步式划词交互：先弹出轻量浮动胶囊条 [引用] + [批注]，点击「批注」再展开内联输入卡
  const [selectionBar, setSelectionBar] =
    useState<SelectionToolbarState | null>(null);
  const [draft, setDraft] = useState<InlineDraftState | null>(null);
  const [draftKind, setDraftKind] = useState<ReportAnnotationKind>("issue");
  const [draftComment, setDraftComment] = useState("");
  const [submittingDraft, setSubmittingDraft] = useState(false);

  // 已批注内容点击弹出查看 / 就地编辑 / 快捷回复浮卡状态
  const [activePopoverId, setActivePopoverId] = useState<string | null>(null);
  const [popoverClusterIds, setPopoverClusterIds] = useState<string[]>([]);
  const [popoverEditing, setPopoverEditing] = useState(false);
  const [popoverEditKind, setPopoverEditKind] =
    useState<ReportAnnotationKind>("issue");
  const [popoverEditText, setPopoverEditText] = useState("");
  const [savingPopoverEdit, setSavingPopoverEdit] = useState(false);
  const [quickReplyText, setQuickReplyText] = useState("");
  const [savingQuickReply, setSavingQuickReply] = useState(false);

  const { contextMenu, openContextMenu, closeContextMenu } =
    useQuoteContextMenu();

  const studio = useOptionalStudio();
  const rightDock = useOptionalRightDockActions();
  const [loadedOrgMembers, setLoadedOrgMembers] = useState<MentionMemberLike[]>([]);

  const composerRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const draftInputRef = useRef<HTMLTextAreaElement | null>(null);
  const popoverEditInputRef = useRef<HTMLTextAreaElement | null>(null);
  const draftRef = useRef<InlineDraftState | null>(null);
  draftRef.current = draft;
  const draftCommentRef = useRef("");
  draftCommentRef.current = draftComment;
  const draftLockedRef = useRef(false);
  const rafRef = useRef<number | null>(null);

  const effectiveProjectId =
    projectIdProp ??
    controller.annotations[0]?.projectId ??
    (studio?.selectedProjectId && studio.selectedProjectId !== "all"
      ? studio.selectedProjectId
      : null);

  const needsMembers =
    !membersProp &&
    Boolean(effectiveProjectId) &&
    (draft !== null ||
      popoverEditing ||
      controller.annotations.some((a) => a.commentMd.includes("@")));

  useEffect(() => {
    if (
      !needsMembers ||
      !effectiveProjectId ||
      typeof api.listProjectOrgMembers !== "function"
    ) {
      return;
    }
    let cancelled = false;
    void api
      .listProjectOrgMembers(effectiveProjectId)
      .then((res) => {
        if (!cancelled && Array.isArray(res?.members)) {
          setLoadedOrgMembers(res.members);
        }
      })
      .catch(() => {
        // Fallback to studio.members silently
      });
    return () => {
      cancelled = true;
    };
  }, [effectiveProjectId, needsMembers]);

  const resolvedMembers = useMemo<ReadonlyArray<MentionMemberLike>>(() => {
    if (membersProp) return membersProp;
    if (loadedOrgMembers.length > 0) return loadedOrgMembers;
    return studio?.members ?? [];
  }, [loadedOrgMembers, membersProp, studio?.members]);

  const mentionAdapter = useMemo(
    () =>
      createOrgMentionAdapter({
        members: resolvedMembers,
        includeAll: true,
        includeRoles: true,
      }),
    [resolvedMembers],
  );

  const draftMention = useMentionAutocomplete({
    value: draftComment,
    onChange: (next) => {
      draftLockedRef.current = true;
      setDraftComment(next);
    },
    textareaRef: draftInputRef,
    adapter: mentionAdapter,
    enabled: draft !== null,
  });

  const popoverEditMention = useMentionAutocomplete({
    value: popoverEditText,
    onChange: setPopoverEditText,
    textareaRef: popoverEditInputRef,
    adapter: mentionAdapter,
    enabled: popoverEditing,
  });

  const handleMentionClick = useCallback(
    (mention: StructuredMention) => {
      if (!effectiveProjectId) return;
      if (mention.kind === "member") {
        rightDock?.openRightDockPane({
          kind: "member_profile",
          title: mention.displayLabel ? `${mention.displayLabel} · 档案与设置` : "成员资料",
          payload: {
            projectId: effectiveProjectId,
            memberId: mention.id,
            initialTab: "profile",
          },
        });
      } else if (mention.kind === "task") {
        rightDock?.openRightDockPane({
          kind: "work_item",
          payload: { projectId: effectiveProjectId, itemId: mention.id },
        });
      } else if (mention.kind === "doc") {
        rightDock?.openRightDockPane({
          kind: "knowledge_doc",
          payload: {
            projectId: effectiveProjectId,
            path: mention.id,
            title: mention.displayLabel || mention.id.split("/").pop() || mention.id,
          },
        });
      }
    },
    [effectiveProjectId, rightDock],
  );

  const recomputeLayouts = useCallback(() => {
    const container = containerRef.current;
    if (!active || !container) {
      setLayouts([]);
      return;
    }
    const cRect = container.getBoundingClientRect();
    if (cRect.width > 0) {
      setContainerWidth(cRect.width);
      const parentEl = container.parentElement;
      const parentRect = parentEl?.getBoundingClientRect();
      const scrollbarW = parentEl
        ? Math.max(0, parentEl.offsetWidth - parentEl.clientWidth)
        : 0;
      const rightRoom = parentRect ? parentRect.right - scrollbarW - cRect.right : 0;
      setHasOuterMargin(rightRoom >= 56);
    }
    const baseLayouts = resolveAnnotationLayouts(
      container,
      controller.annotations,
    );
    let desiredTopChanged = false;

    const recovered = baseLayouts.map((layout) => {
      if (layout.hasRangeMatch || layout.rects.length > 0) {
        return layout;
      }
      const quote = layout.annotation.anchor.quoteText?.trim() ?? "";
      const sectionEl =
        layout.sectionEl ??
        findSectionElement(container, layout.annotation.anchor.sectionKey);

      let matchedRange: Range | null = null;
      let firstLineOnly = false;
      if (quote) {
        matchedRange =
          (sectionEl ? resolveFuzzyQuoteRange(sectionEl, quote) : null) ??
          resolveFuzzyQuoteRange(container, quote);
      }
      if (!matchedRange && sectionEl) {
        matchedRange = resolveSectionAnchorRange(sectionEl);
        firstLineOnly = true;
      }
      if (!matchedRange) {
        return layout;
      }
      const fallbackRects = extractRangeRelativeRects(
        matchedRange,
        cRect,
        firstLineOnly,
      );
      const nextDesiredTop =
        fallbackRects.length > 0
          ? Math.max(4, fallbackRects[0]!.top)
          : layout.desiredTop;
      if (nextDesiredTop !== layout.desiredTop) {
        desiredTopChanged = true;
      }
      return {
        ...layout,
        rects: fallbackRects,
        hasRangeMatch: true,
        desiredTop: nextDesiredTop,
        sectionEl,
      };
    });

    if (desiredTopChanged) {
      const pinMap = layoutMarginPins(
        recovered.map((item) => ({
          id: item.annotation.id,
          desiredTop: item.desiredTop,
        })),
        { pinHeight: 24, gap: 6, minTop: 4 },
      );
      setLayouts(
        recovered.map((item) => ({
          ...item,
          pinTop: pinMap.get(item.annotation.id) ?? item.desiredTop,
        })),
      );
    } else {
      setLayouts(recovered);
    }
  }, [active, containerRef, controller.annotations]);

  const scheduleRecompute = useCallback(() => {
    if (typeof window === "undefined") return;
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
    }
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      recomputeLayouts();
    });
  }, [recomputeLayouts]);

  useLayoutEffect(() => {
    recomputeLayouts();
  }, [recomputeLayouts]);

  useEffect(() => {
    const container = containerRef.current;
    if (!active || !container) return;

    recomputeLayouts();

    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => scheduleRecompute())
        : null;
    resizeObserver?.observe(container);
    if (container.parentElement) {
      resizeObserver?.observe(container.parentElement);
    }

    const mutationObserver =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver((mutations) => {
            const hasExternalContentChange = mutations.some((m) => {
              const target = m.target as Node | null;
              return !isNodeInsideAnnotationUi(target);
            });
            if (hasExternalContentChange) {
              scheduleRecompute();
            }
          })
        : null;
    mutationObserver?.observe(container, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    const COSMETIC_TRANSITION_PROPS = new Set([
      "color",
      "background-color",
      "border-color",
      "outline-color",
      "opacity",
      "box-shadow",
      "fill",
      "stroke",
      "text-decoration-color",
    ]);
    const handleTransitionEnd = (event: Event) => {
      const prop = (event as TransitionEvent).propertyName;
      if (prop && COSMETIC_TRANSITION_PROPS.has(prop)) {
        return;
      }
      const target = event.target as Node | null;
      if (
        target &&
        target !== container &&
        !container.contains(target) &&
        !(target instanceof Node && target.contains(container))
      ) {
        return;
      }
      scheduleRecompute();
    };
    const handleResize = () => scheduleRecompute();
    window.addEventListener("resize", handleResize);
    window.addEventListener("transitionend", handleTransitionEnd, true);
    container.addEventListener("animationend", scheduleRecompute);

    const fontSet = typeof document !== "undefined" ? document.fonts : undefined;
    void fontSet?.ready?.then(() => scheduleRecompute());

    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("transitionend", handleTransitionEnd, true);
      container.removeEventListener("animationend", scheduleRecompute);
    };
  }, [active, containerRef, recomputeLayouts, scheduleRecompute]);

  // 关闭不可用的浮卡
  useEffect(() => {
    if (!active) {
      setSelectionBar(null);
      setDraft(null);
      setActivePopoverId(null);
      draftLockedRef.current = false;
      closeContextMenu();
      return;
    }
    if (
      activePopoverId &&
      !controller.annotations.some((a) => a.id === activePopoverId)
    ) {
      setActivePopoverId(null);
      setPopoverEditing(false);
    }
  }, [active, activePopoverId, closeContextMenu, controller.annotations]);

  useEffect(() => {
    if (draft?.autoFocus && draftInputRef.current) {
      draftInputRef.current.focus();
    }
  }, [draft]);

  const clearNativeSelection = useCallback(() => {
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      // ignore selection clear limits
    }
  }, []);

  const openDraftFromSelection = useCallback(
    (selState: {
      anchor: ReportAnnotationAnchor;
      rects: RelativeRect[];
      composerTop: number;
      composerLeft: number;
    }) => {
      setSelectionBar(null);
      clearNativeSelection();
      draftLockedRef.current = true;
      setActivePopoverId(null);
      setPopoverEditing(false);
      setDraftKind("issue");
      setDraftComment("");
      setDraft({
        anchor: selState.anchor,
        rects: selState.rects,
        top: selState.composerTop,
        left: selState.composerLeft,
        autoFocus: true,
      });
    },
    [clearNativeSelection],
  );

  // 从当前浏览器选区提取几何信息（复用在划词胶囊与选区右键菜单）
  const resolveSelectionGeometry = useCallback((): SelectionToolbarState | null => {
    const container = containerRef.current;
    if (!container) return null;
    const sel = typeof window !== "undefined" ? window.getSelection() : null;
    const anchor = extractSelectionAnchorFromContainer(container, sel);
    if (!anchor || !sel || sel.rangeCount === 0) {
      return null;
    }
    const range = sel.getRangeAt(0);
    const cRect = container.getBoundingClientRect();
    const width = cRect.width > 0 ? cRect.width : 760;
    const rawRects = Array.from(range.getClientRects?.() ?? []);
    let relRects = clientRectsToRelative(rawRects, cRect);
    const bound = range.getBoundingClientRect?.();
    if (relRects.length === 0 && bound && (bound.width > 0.5 || bound.height > 0.5)) {
      relRects = clientRectsToRelative([bound], cRect);
    }
    if (relRects.length === 0) {
      return null;
    }

    const firstRect = relRects[0]!;
    const lastRect = relRects[relRects.length - 1]!;
    const cardWidth = Math.min(380, Math.max(260, width - 48));
    const preferredLeft =
      firstRect.left + firstRect.width / 2 - cardWidth / 2;

    const anchorBox = bound && (bound.width > 0.5 || bound.height > 0.5)
      ? bound
      : {
          top: cRect.top + firstRect.top,
          bottom: cRect.top + lastRect.top + lastRect.height,
          left: cRect.left + firstRect.left,
          width: firstRect.width,
        };
    const vw = typeof window !== "undefined" ? window.innerWidth : 1360;
    const preferAbove = anchorBox.top > 56;
    const toolbarTop = preferAbove
      ? Math.max(12, anchorBox.top - 42)
      : anchorBox.bottom + 8;
    const toolbarWidth = onQuoteSelection ? 160 : 96;
    const toolbarLeft = Math.min(
      Math.max(12, anchorBox.left + anchorBox.width / 2 - toolbarWidth / 2),
      vw - toolbarWidth - 16,
    );

    return {
      anchor,
      rects: relRects,
      toolbarTop,
      toolbarLeft,
      composerTop: Math.max(8, lastRect.top + lastRect.height + 10),
      composerLeft: clampCardLeft(preferredLeft, cardWidth, width),
    };
  }, [containerRef, onQuoteSelection]);

  // 监听正文的划词选中，实时在选区上方出现轻量浮动胶囊条 [引用] + [批注]
  useEffect(() => {
    if (!active || readOnly || suppressedToolbar || contextMenu?.open) {
      setSelectionBar(null);
      return;
    }

    const container = containerRef.current;
    let syncRafId: number | null = null;

    const syncSelectionToolbar = () => {
      const activeEl =
        typeof document !== "undefined" ? document.activeElement : null;
      if (
        draftLockedRef.current ||
        (activeEl && isNodeInsideAnnotationUi(activeEl))
      ) {
        return;
      }

      const nextBar = resolveSelectionGeometry();
      if (!nextBar) {
        setSelectionBar(null);
        return;
      }
      setSelectionBar(nextBar);
    };

    const scheduleSyncSelection = () => {
      if (typeof window === "undefined") return;
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) return;
      if (syncRafId !== null) {
        window.cancelAnimationFrame(syncRafId);
      }
      syncRafId = window.requestAnimationFrame(() => {
        syncRafId = null;
        const currentSel = window.getSelection();
        if (!currentSel || currentSel.isCollapsed) {
          setSelectionBar(null);
          return;
        }
        syncSelectionToolbar();
      });
    };

    const handlePointerOrKeyEnd = (evt: Event) => {
      const target = evt.target as Node | null;
      if (isNodeInsideAnnotationUi(target)) return;
      if (
        draftRef.current &&
        draftCommentRef.current.trim().length === 0 &&
        !(
          typeof document !== "undefined" &&
          document.activeElement &&
          isNodeInsideAnnotationUi(document.activeElement)
        )
      ) {
        draftLockedRef.current = false;
        setDraft(null);
      }
      syncSelectionToolbar();
    };

    const handleSelectionChange = () => {
      const sel = typeof window !== "undefined" ? window.getSelection() : null;
      if (!sel || sel.isCollapsed) {
        setSelectionBar(null);
        return;
      }
      syncSelectionToolbar();
    };

    const handleScroll = (evt: Event) => {
      const target = evt.target;
      if (target instanceof Node && isNodeInsideAnnotationUi(target)) {
        return;
      }
      setSelectionBar(null);
    };

    const resizeObserver =
      typeof ResizeObserver !== "undefined" && container
        ? new ResizeObserver(() => scheduleSyncSelection())
        : null;
    if (resizeObserver && container) {
      resizeObserver.observe(container);
      if (container.parentElement) {
        resizeObserver.observe(container.parentElement);
      }
    }

    document.addEventListener("mouseup", handlePointerOrKeyEnd);
    document.addEventListener("keyup", handlePointerOrKeyEnd);
    document.addEventListener("selectionchange", handleSelectionChange);
    window.addEventListener("scroll", handleScroll, true);
    window.addEventListener("resize", scheduleSyncSelection);
    window.addEventListener("transitionend", scheduleSyncSelection, true);
    container?.addEventListener("animationend", scheduleSyncSelection);

    return () => {
      if (syncRafId !== null && typeof window !== "undefined") {
        window.cancelAnimationFrame(syncRafId);
        syncRafId = null;
      }
      resizeObserver?.disconnect();
      document.removeEventListener("mouseup", handlePointerOrKeyEnd);
      document.removeEventListener("keyup", handlePointerOrKeyEnd);
      document.removeEventListener("selectionchange", handleSelectionChange);
      window.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("resize", scheduleSyncSelection);
      window.removeEventListener("transitionend", scheduleSyncSelection, true);
      container?.removeEventListener("animationend", scheduleSyncSelection);
    };
  }, [active, containerRef, contextMenu?.open, readOnly, resolveSelectionGeometry, suppressedToolbar]);

  // 监听选区上鼠标右键：弹出含「引用选中内容」「划词批注」「复制选中文本」的上下文菜单；无选区则放行给宿主
  useEffect(() => {
    const container = containerRef.current;
    if (!active || !container) return;

    const handleContextMenu = (evt: MouseEvent) => {
      const target = evt.target as Node | null;
      if (isNodeInsideAnnotationUi(target)) return;
      const selState = resolveSelectionGeometry();
      if (!selState || !selState.anchor.quoteText) {
        return;
      }
      evt.preventDefault();
      evt.stopPropagation();
      setSelectionBar(null);

      openContextMenu(
        evt.clientX,
        evt.clientY,
        [
          ...(onQuoteSelection
            ? [
                {
                  id: "quote",
                  label: "引用选中内容",
                  icon: "quote" as const,
                  onSelect: () => {
                    clearNativeSelection();
                    onQuoteSelection(selState.anchor);
                  },
                },
              ]
            : []),
          ...(!readOnly
            ? [
                {
                  id: "annotate",
                  label: "划词批注",
                  icon: "annotate" as const,
                  onSelect: () => openDraftFromSelection(selState),
                },
              ]
            : []),
          {
            id: "copy",
            label: "复制选中文本",
            icon: "copy",
            dividerBefore: true,
            onSelect: () =>
              void copyTextSafely(selState.anchor.quoteText ?? ""),
          },
        ],
        {
          headerLabel: selState.anchor.sectionLabel
            ? `划词 · ${selState.anchor.sectionLabel}`
            : "选中内容",
        },
      );
    };

    container.addEventListener("contextmenu", handleContextMenu);
    return () => {
      container.removeEventListener("contextmenu", handleContextMenu);
    };
  }, [
    active,
    clearNativeSelection,
    containerRef,
    onQuoteSelection,
    openContextMenu,
    openDraftFromSelection,
    readOnly,
    resolveSelectionGeometry,
  ]);

  // 正文点击虚下划线命中测试 + 外部点击/Escape 收起浮卡
  useEffect(() => {
    const container = containerRef.current;
    if (!active || !container) return;

    const handleContainerClick = (evt: MouseEvent) => {
      const target = evt.target as Element | null;
      if (!target) return;
      if (
        isNodeInsideAnnotationUi(target) ||
        target.closest("a, button, input, textarea, select")
      ) {
        return;
      }
      const sel = typeof window !== "undefined" ? window.getSelection() : null;
      if (sel && !sel.isCollapsed && sel.toString().trim().length >= 2) {
        return;
      }
      const cRect = container.getBoundingClientRect();
      const hitId = hitTestAnnotationAtPoint(
        { x: evt.clientX - cRect.left, y: evt.clientY - cRect.top },
        layouts,
      );
      if (hitId) {
        setActivePopoverId((prev) => (prev === hitId ? null : hitId));
        setPopoverEditing(false);
      } else if (activePopoverId) {
        setActivePopoverId(null);
        setPopoverEditing(false);
      }
    };

    const handleDocMouseDown = (evt: MouseEvent) => {
      const target = evt.target as Node | null;
      if (isNodeInsideAnnotationUi(target)) return;
      if (activePopoverId) {
        setActivePopoverId(null);
        setPopoverEditing(false);
      }
    };

    const handleKeyDown = (evt: globalThis.KeyboardEvent) => {
      if (evt.key !== "Escape") return;
      if (activePopoverId) {
        evt.stopPropagation();
        setActivePopoverId(null);
        setPopoverEditing(false);
      } else if (draftRef.current) {
        evt.stopPropagation();
        draftLockedRef.current = false;
        setDraft(null);
        setDraftComment("");
      }
    };

    container.addEventListener("click", handleContainerClick);
    document.addEventListener("mousedown", handleDocMouseDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      container.removeEventListener("click", handleContainerClick);
      document.removeEventListener("mousedown", handleDocMouseDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [active, containerRef, layouts, activePopoverId]);

  const dismissDraft = useCallback(() => {
    draftLockedRef.current = false;
    setDraft(null);
    setDraftComment("");
    clearNativeSelection();
  }, [clearNativeSelection]);

  const handleSubmitDraft = useCallback(async () => {
    const clean = draftComment.trim();
    if (!clean || submittingDraft || !draft) return;
    setSubmittingDraft(true);
    try {
      const created = await controller.createAnnotation({
        kind: draftKind,
        anchor: draft.anchor,
        commentMd: clean,
      });
      if (created) {
        dismissDraft();
      }
    } finally {
      setSubmittingDraft(false);
    }
  }, [
    draftComment,
    submittingDraft,
    draft,
    controller,
    draftKind,
    dismissDraft,
  ]);

  const handleDraftTextareaKeyDown = (
    e: KeyboardEvent<HTMLTextAreaElement>,
  ) => {
    if (draftMention.handleKeyDown(e)) {
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      void handleSubmitDraft();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      dismissDraft();
    }
  };

  const openPopoverForLayout = (
    layout: ResolvedAnnotationLayout,
    clusterIds?: string[],
  ) => {
    setActivePopoverId((prev) =>
      prev === layout.annotation.id ? null : layout.annotation.id,
    );
    setPopoverClusterIds(clusterIds ?? [layout.annotation.id]);
    setPopoverEditing(false);
    setQuickReplyText("");
  };

  const handleSaveQuickReply = async () => {
    if (!activePopoverLayout || savingQuickReply) return;
    const reply = quickReplyText.trim();
    if (!reply) return;
    setSavingQuickReply(true);
    try {
      const ann = activePopoverLayout.annotation;
      const stamp = formatShortTime(Date.now());
      const nextComment = `${ann.commentMd.trim()}\n\n> 追评 (${stamp})：${reply}`;
      const updated = await controller.updateAnnotation(ann.id, {
        commentMd: nextComment,
      });
      if (updated) {
        setQuickReplyText("");
      }
    } finally {
      setSavingQuickReply(false);
    }
  };

  const activePopoverLayout = useMemo(
    () =>
      activePopoverId
        ? layouts.find((l) => l.annotation.id === activePopoverId) ?? null
        : null,
    [activePopoverId, layouts],
  );

  const startPopoverEdit = (ann: ReportAnnotation) => {
    setPopoverEditing(true);
    setPopoverEditKind(ann.kind);
    setPopoverEditText(ann.commentMd);
  };

  const handleSavePopoverEdit = async () => {
    if (!activePopoverLayout || savingPopoverEdit) return;
    const clean = popoverEditText.trim();
    if (!clean) return;
    setSavingPopoverEdit(true);
    try {
      const updated = await controller.updateAnnotation(
        activePopoverLayout.annotation.id,
        {
          kind: popoverEditKind,
          commentMd: clean,
        },
      );
      if (updated) {
        setPopoverEditing(false);
      }
    } finally {
      setSavingPopoverEdit(false);
    }
  };

  const suppressedRectMap = useMemo(
    () =>
      deduplicateOverlappingAnnotationRects(
        layouts.map((layout) => ({
          annotationId: layout.annotation.id,
          status: layout.annotation.status,
          active:
            hoveredAnnotationId === layout.annotation.id ||
            flashedAnnotationId === layout.annotation.id ||
            activePopoverId === layout.annotation.id,
          rects: layout.rects,
        })),
      ),
    [layouts, hoveredAnnotationId, flashedAnnotationId, activePopoverId],
  );

  // IssueStudio-style paragraph-right quiet clusters (💬 N)
  const annotationClusters = useMemo(() => {
    if (layouts.length === 0) return [];
    const sorted = [...layouts].sort(
      (a, b) => a.desiredTop - b.desiredTop || a.indexNumber - b.indexNumber,
    );
    const groups: Array<{
      key: string;
      sectionKey: string;
      anchorTop: number;
      items: ResolvedAnnotationLayout[];
    }> = [];
    for (const layout of sorted) {
      const secKey = layout.annotation.anchor.sectionKey ?? "";
      const prev = groups[groups.length - 1];
      if (
        prev &&
        prev.sectionKey === secKey &&
        Math.abs(layout.desiredTop - prev.anchorTop) <= 36
      ) {
        prev.items.push(layout);
      } else {
        groups.push({
          key: layout.annotation.id,
          sectionKey: secKey,
          anchorTop: layout.desiredTop,
          items: [layout],
        });
      }
    }
    return groups.map((g) => {
      const firstOpen = g.items.find((i) => i.annotation.status === "open");
      const primary = firstOpen ?? g.items[0]!;
      const openCount = g.items.filter((i) => i.annotation.status === "open").length;
      const clusterTop = Math.min(...g.items.map((i) => i.pinTop));
      return {
        key: g.key,
        primary,
        items: g.items,
        openCount,
        top: clusterTop,
      };
    });
  }, [layouts]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    if (active && !hasOuterMargin && annotationClusters.length > 0) {
      container.dataset.annotationsInset = "true";
    } else {
      delete container.dataset.annotationsInset;
    }
    return () => {
      delete container.dataset.annotationsInset;
    };
  }, [active, annotationClusters.length, containerRef, hasOuterMargin]);

  if (!active) {
    return null;
  }

  const cardWidth = Math.min(340, Math.max(248, containerWidth - 24));

  return (
    <div
      data-annotation-overlay="true"
      data-annotation-ui="true"
      className="pointer-events-none absolute inset-0 z-10 overflow-visible"
    >
      {/* 1. 正文已批注内容的引用态虚下划线高亮矩形 */}
      {layouts.map((layout) => {
        const { annotation: ann, rects, hasRangeMatch, desiredTop } = layout;
        const isHighlighted =
          hoveredAnnotationId === ann.id ||
          flashedAnnotationId === ann.id ||
          activePopoverId === ann.id;

        if (rects.length > 0) {
          const suppressedIndices = suppressedRectMap.get(ann.id);
          return (
            <span key={`${ann.id}-group`} className="contents">
              {rects.map((rect, idx) => {
                const isSuppressed = suppressedIndices?.has(idx) ?? false;
                return (
                  <span
                    key={`${ann.id}-rect-${idx}`}
                    data-testid={
                      idx === 0
                        ? `annotation-quote-underline-${ann.id}`
                        : undefined
                    }
                    data-annotation-id={ann.id}
                    data-status={ann.status}
                    data-active={isHighlighted ? "true" : "false"}
                    data-overlap-suppressed={isSuppressed ? "true" : "false"}
                    className="gs-annotation-underline-rect pointer-events-none absolute"
                    style={{
                      left: `${rect.left}px`,
                      top: `${rect.top}px`,
                      width: `${rect.width}px`,
                      height: `${rect.height + ANNOTATION_UNDERLINE_BOTTOM_OFFSET_PX}px`,
                    }}
                  />
                );
              })}
            </span>
          );
        }

        if (hasRangeMatch) {
          return (
            <span
              key={`${ann.id}-fallback-underline`}
              data-testid={`annotation-quote-underline-${ann.id}`}
              data-annotation-id={ann.id}
              data-status={ann.status}
              data-active={isHighlighted ? "true" : "false"}
              data-overlap-suppressed="false"
              className="gs-annotation-underline-rect pointer-events-none absolute"
              style={{
                left: "0px",
                top: `${desiredTop}px`,
                width: "120px",
                height: "18px",
              }}
            />
          );
        }

        return null;
      })}

      {/* 2. 正在撰写中的划词临时引用虚下划线 */}
      {draft?.rects.map((rect, idx) => (
        <span
          key={`draft-rect-${idx}`}
          data-testid={idx === 0 ? "annotation-draft-underline" : undefined}
          className="gs-annotation-draft-rect pointer-events-none absolute"
          style={{
            left: `${rect.left}px`,
            top: `${rect.top}px`,
            width: `${rect.width}px`,
            height: `${rect.height}px`,
          }}
        />
      ))}

      {/* 3. 右侧安静段落计数（IssueStudio 风格：💬 N，点击直接打开轻浮卡，支持追评与 1 键转总控） */}
      <div
        className={`pointer-events-none absolute top-0 bottom-0 w-10 ${
          hasOuterMargin ? "-right-11" : "right-0"
        }`}
      >
        {annotationClusters.map((cluster) => {
          const isHighlighted = cluster.items.some(
            (l) =>
              hoveredAnnotationId === l.annotation.id ||
              flashedAnnotationId === l.annotation.id ||
              activePopoverId === l.annotation.id,
          );
          const targetId = cluster.primary.annotation.id;
          const count = cluster.items.length;
          const clusterIds = cluster.items.map((l) => l.annotation.id);
          const primaryIdx = controller.annotations.findIndex((a) => a.id === targetId);
          const primaryIndex = primaryIdx >= 0 ? primaryIdx + 1 : 1;
          const pinLabel = count > 1 ? `#${primaryIndex} (${count})` : `#${primaryIndex}`;
          return (
            <button
              key={`cluster-${cluster.key}`}
              type="button"
              data-testid={`annotation-margin-pin-${targetId}`}
              data-annotation-cluster="true"
              data-annotation-index={String(primaryIndex)}
              data-cluster-count={String(count)}
              data-annotation-ids={clusterIds.join(",")}
              data-annotation-id={targetId}
              data-has-open={cluster.openCount > 0 ? "true" : "false"}
              data-active={isHighlighted ? "true" : "false"}
              data-inset={!hasOuterMargin ? "true" : "false"}
              style={{ top: `${cluster.top}px`, right: "0px" }}
              title={
                cluster.openCount > 0
                  ? `${count > 1 ? `${count} 条批注` : `批注 #${primaryIndex}`}（${cluster.openCount} 待处理）· 点击查看`
                  : `${count > 1 ? `${count} 条批注` : `批注 #${primaryIndex}`} · 点击查看`
              }
              aria-label={`查看段落批注（#${primaryIndex}，共 ${count} 条，待处理 ${cluster.openCount} 条）`}
              onMouseEnter={() => onHoverAnnotation?.(targetId)}
              onMouseLeave={() => onHoverAnnotation?.(null)}
              onClick={(e) => {
                e.stopPropagation();
                openPopoverForLayout(cluster.primary, clusterIds);
              }}
              className="gs-v3-annotation-cluster-btn pointer-events-auto absolute z-20"
            >
              <StudioIcon name="annotate" size="xs" strokeWidth={1.6} aria-hidden />
              <span className="tabular-nums">{pinLabel}</span>
            </button>
          );
        })}
      </div>

      {/* 4. 划词轻量浮动胶囊条：[引用] + [批注]（Portal 至 body 避开父级层叠与裁剪） */}
      {selectionBar &&
        !readOnly &&
        !suppressedToolbar &&
        !contextMenu?.open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            data-testid="report-selection-toolbar"
            data-annotation-ui="true"
            data-quote-ignore-selection="true"
            style={{
              position: "fixed",
              top: `${selectionBar.toolbarTop}px`,
              left: `${selectionBar.toolbarLeft}px`,
              zIndex: 85,
            }}
            className="gs-annotation-selection-bar gs-ring-hairline-menu pointer-events-auto rounded-full border-0 p-1 flex items-center gap-1"
          >
            {onQuoteSelection && (
              <button
                type="button"
                data-testid="report-selection-quote-btn"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  const picked = selectionBar.anchor;
                  setSelectionBar(null);
                  clearNativeSelection();
                  onQuoteSelection(picked);
                }}
                className="gs-btn-primary inline-flex h-[24px] items-center gap-1.5 rounded-full border-0 px-3 text-[11px] font-semibold"
              >
                <StudioIcon name="quote" size="xs" />
                <span>{quoteActionLabel}</span>
              </button>
            )}
            <button
              type="button"
              data-testid="report-selection-annotate-btn"
              title="对选中文字添加划词批注"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => openDraftFromSelection(selectionBar)}
              className="gs-btn-ghost inline-flex h-[24px] items-center gap-1 rounded-full border-0 px-2.5 text-[11px] font-medium text-[var(--gs-text)]"
            >
              <StudioIcon name="annotate" size="xs" />
              <span>批注</span>
            </button>
          </div>,
          document.body,
        )}

      {/* 5. Codex 引用风格内联划词批注输入框 */}
      {draft && (
        <div
          ref={composerRef}
          data-testid="inline-annotation-composer"
          data-annotation-ui="true"
          style={{
            top: `${draft.top}px`,
            left: `${draft.left}px`,
            width: `${cardWidth}px`,
          }}
          onMouseDown={(e) => {
            e.stopPropagation();
            draftLockedRef.current = true;
          }}
          onFocusCapture={() => {
            draftLockedRef.current = true;
          }}
          className="gs-annotation-inline-composer gs-ring-hairline-menu gs-squircle bg-[var(--surface-raised,var(--gs-surface-elevated))] pointer-events-auto absolute z-30 rounded-xl border-0 p-3 flex flex-col gap-2.5"
        >
          <div className="rounded-[6px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2.5 py-1.5 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] flex items-start justify-between gap-2 min-w-0">
            <div className="flex flex-col gap-0.5 min-w-0">
              {draft.anchor.sectionLabel && (
                <span className="font-semibold text-[var(--gs-text-strong)] truncate">
                  {draft.anchor.sectionLabel}
                </span>
              )}
              {draft.anchor.quoteText && (
                <span className="italic break-words [overflow-wrap:anywhere] line-clamp-2">
                  「{draft.anchor.quoteText}」
                </span>
              )}
            </div>
            <button
              type="button"
              aria-label="关闭内联批注框"
              onClick={dismissDraft}
              className="gs-icon-btn inline-flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded gs-text-muted hover:text-[var(--gs-text)]"
            >
              <StudioIcon name="close" size="xs" />
            </button>
          </div>

          <textarea
            ref={draftInputRef}
            rows={2}
            data-testid="inline-annotation-input"
            value={draftComment}
            onChange={(e) => {
              draftLockedRef.current = true;
              setDraftComment(e.target.value);
              draftMention.syncFromTextarea(e.currentTarget);
            }}
            onSelect={(e) => draftMention.syncFromTextarea(e.currentTarget)}
            onClick={(e) => draftMention.syncFromTextarea(e.currentTarget)}
            onKeyUp={(e) => draftMention.syncFromTextarea(e.currentTarget)}
            onKeyDown={handleDraftTextareaKeyDown}
            placeholder={`写下针对选中文字的批注…（可 @ 提及成员，${formatSendShortcutLabel()} 保存）`}
            className="gs-input w-full rounded-lg border px-2.5 py-1.5 text-xs leading-relaxed resize-y"
          />
          <MentionPopover
            controller={draftMention}
            anchorRef={draftInputRef}
            testId="inline-annotation-mention-autocomplete"
            insideAnnotationUi
          />

          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex flex-wrap items-center gap-1">
              {ANNOTATION_KIND_ORDER.map((kindKey) => {
                const isKindActive = draftKind === kindKey;
                return (
                  <button
                    key={kindKey}
                    type="button"
                    data-testid={`inline-annotation-kind-${kindKey}`}
                    data-active={isKindActive ? "true" : "false"}
                    onClick={() => setDraftKind(kindKey)}
                    className="gs-v3-popover-option inline-flex h-[24px] items-center rounded-[6px] px-2 text-[11px] font-medium"
                  >
                    {ANNOTATION_KIND_META[kindKey].label}
                  </button>
                );
              })}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={dismissDraft}
                className="gs-btn-ghost inline-flex h-[24px] items-center rounded-lg px-2 text-[11px]"
              >
                取消
              </button>
              <button
                type="button"
                data-testid="inline-annotation-submit-btn"
                disabled={!draftComment.trim() || submittingDraft}
                onClick={() => void handleSubmitDraft()}
                className="gs-btn-primary inline-flex h-[24px] items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold disabled:opacity-45"
              >
                <StudioIcon name="check" size="xs" />
                <span>{submittingDraft ? "保存中…" : "保存批注"}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 6. 点击序号图标或虚下划线弹出的内联批注查看/编辑/追评浮卡 */}
      {activePopoverLayout && (() => {
        const ann = activePopoverLayout.annotation;
        const kindMeta = ANNOTATION_KIND_META[ann.kind];
        const statusMeta = ANNOTATION_STATUS_META[ann.status];
        const clusterLayouts = popoverClusterIds
          .map((id) => layouts.find((l) => l.annotation.id === id))
          .filter((l): l is ResolvedAnnotationLayout => Boolean(l));
        const popoverTop = Math.max(8, activePopoverLayout.pinTop + 28);
        const popoverLeft = clampCardLeft(
          hasOuterMargin
            ? containerWidth - cardWidth
            : containerWidth - cardWidth - 8,
          cardWidth,
          containerWidth,
          hasOuterMargin ? 8 : 8,
        );

        return (
          <div
            ref={popoverRef}
            data-testid="inline-annotation-popover"
            data-annotation-ui="true"
            style={{
              top: `${popoverTop}px`,
              left: `${popoverLeft}px`,
              width: `${cardWidth}px`,
            }}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className="gs-annotation-inline-popover gs-ring-hairline-menu gs-squircle bg-[var(--surface-raised,var(--gs-surface-elevated))] pointer-events-auto absolute z-30 rounded-xl border-0 p-3 flex flex-col gap-2.5"
          >
            <div className="flex items-center justify-between gap-2 min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <span className="text-[11px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                  {kindMeta.label}
                </span>
                <span aria-hidden="true" className="text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
                  ·
                </span>
                <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                  {statusMeta.label}
                </span>
                <span aria-hidden="true" className="text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
                  ·
                </span>
                <span className="text-[11px] gs-text-muted tabular-nums">
                  {formatShortTime(ann.updatedAt)}
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {onOpenAnnotationsDrawer && (
                  <button
                    type="button"
                    data-testid="inline-popover-open-all-btn"
                    onClick={() => {
                      setActivePopoverId(null);
                      setPopoverEditing(false);
                      onOpenAnnotationsDrawer(ann.id);
                    }}
                    className="inline-flex h-[24px] items-center rounded-[6px] border-0 bg-transparent px-1.5 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                  >
                    全部批注
                  </button>
                )}
                <button
                  type="button"
                  aria-label="关闭批注详情"
                  onClick={() => {
                    setActivePopoverId(null);
                    setPopoverEditing(false);
                  }}
                  className="gs-icon-btn inline-flex h-[24px] w-[24px] items-center justify-center rounded-[6px] gs-text-muted hover:text-[var(--gs-text)] shrink-0"
                >
                  <StudioIcon name="close" size="xs" />
                </button>
              </div>
            </div>

            {clusterLayouts.length > 1 && (
              <div className="flex items-center gap-1 border-b border-[var(--border,var(--gs-hairline))] pb-1.5">
                {clusterLayouts.map((cl, idx) => {
                  const activeItem = cl.annotation.id === ann.id;
                  return (
                    <button
                      key={cl.annotation.id}
                      type="button"
                      data-active={activeItem ? "true" : "false"}
                      onClick={() => {
                        setActivePopoverId(cl.annotation.id);
                        setPopoverEditing(false);
                        setQuickReplyText("");
                      }}
                      className={`inline-flex h-[24px] items-center rounded-[6px] border-0 px-2 text-[11px] font-medium transition ${
                        activeItem
                          ? "bg-[var(--surface-selected,var(--gs-surface-hover))] text-[var(--foreground,var(--gs-text-strong))]"
                          : "bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                      }`}
                    >
                      #{idx + 1}
                    </button>
                  );
                })}
              </div>
            )}

            {(ann.anchor.sectionLabel || ann.anchor.quoteText) && (
              <div className="rounded-[6px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2.5 py-1.5 text-[11px] flex flex-col gap-0.5 min-w-0 text-[var(--muted-foreground,var(--gs-text-muted))]">
                {ann.anchor.sectionLabel && (
                  <span className="font-medium text-[var(--foreground,var(--gs-text))] truncate">
                    {ann.anchor.sectionLabel}
                  </span>
                )}
                {ann.anchor.quoteText && (
                  <span className="italic break-words [overflow-wrap:anywhere] line-clamp-2">
                    「{ann.anchor.quoteText}」
                  </span>
                )}
              </div>
            )}

            {popoverEditing ? (
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap gap-1">
                  {ANNOTATION_KIND_ORDER.map((k) => (
                    <button
                      key={k}
                      type="button"
                      data-active={popoverEditKind === k ? "true" : "false"}
                      onClick={() => setPopoverEditKind(k)}
                      className={`gs-v3-popover-option min-h-0 h-[24px] px-2 text-[11px] font-medium`}
                    >
                      {ANNOTATION_KIND_META[k].label}
                    </button>
                  ))}
                </div>
                <textarea
                  ref={popoverEditInputRef}
                  rows={2}
                  data-testid="inline-popover-edit-input"
                  value={popoverEditText}
                  onChange={(e) => {
                    setPopoverEditText(e.target.value);
                    popoverEditMention.syncFromTextarea(e.currentTarget);
                  }}
                  onSelect={(e) => popoverEditMention.syncFromTextarea(e.currentTarget)}
                  onClick={(e) => popoverEditMention.syncFromTextarea(e.currentTarget)}
                  onKeyUp={(e) => popoverEditMention.syncFromTextarea(e.currentTarget)}
                  onKeyDown={(e) => {
                    popoverEditMention.handleKeyDown(e);
                  }}
                  className="gs-input w-full rounded-lg border px-2 py-1.5 text-[12px]"
                />
                <MentionPopover
                  controller={popoverEditMention}
                  anchorRef={popoverEditInputRef}
                  testId="inline-annotation-edit-mention-autocomplete"
                  insideAnnotationUi
                />
                <div className="flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPopoverEditing(false)}
                    className="gs-btn-ghost inline-flex h-[24px] items-center rounded-[6px] border-0 px-2 text-[11px]"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    data-testid="inline-popover-save-btn"
                    disabled={!popoverEditText.trim() || savingPopoverEdit}
                    onClick={() => void handleSavePopoverEdit()}
                    className="gs-btn-primary inline-flex h-[24px] items-center rounded-[6px] px-2.5 text-[11px] font-medium disabled:opacity-50"
                  >
                    {savingPopoverEdit ? "保存中…" : "保存"}
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-[13px] text-[var(--foreground,var(--gs-text))] leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                <ChatAutolinkText
                  text={ann.commentMd}
                  members={resolvedMembers}
                  onMentionClick={handleMentionClick}
                />
              </p>
            )}

            {!popoverEditing && !readOnly && (
              <>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    data-testid="inline-popover-quick-reply-input"
                    value={quickReplyText}
                    onChange={(e) => setQuickReplyText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        void handleSaveQuickReply();
                      }
                    }}
                    placeholder="快捷追评或补充说明…"
                    className="gs-input min-w-0 flex-1 h-[28px] rounded-[6px] border px-2 text-[12px]"
                  />
                  <button
                    type="button"
                    data-testid="inline-popover-quick-reply-btn"
                    disabled={!quickReplyText.trim() || savingQuickReply}
                    onClick={() => void handleSaveQuickReply()}
                    className="gs-btn-ghost inline-flex h-[28px] shrink-0 items-center rounded-[6px] border-0 px-2 text-[11px] font-medium disabled:opacity-40"
                  >
                    {savingQuickReply ? "发送中" : "回复"}
                  </button>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1.5 border-t border-[var(--border,var(--gs-hairline))]">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      data-testid="inline-popover-edit-btn"
                      onClick={() => startPopoverEdit(ann)}
                      className="gs-btn-ghost inline-flex h-[24px] items-center rounded-[6px] border-0 px-1.5 text-[11px] font-medium gs-text-muted hover:text-[var(--gs-text)]"
                    >
                      编辑
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void controller.updateAnnotation(ann.id, {
                          status:
                            ann.status === "resolved" ? "open" : "resolved",
                        })
                      }
                      className="gs-btn-ghost inline-flex h-[24px] items-center rounded-[6px] border-0 px-1.5 text-[11px] font-medium gs-text-muted hover:text-[var(--gs-text)]"
                    >
                      {ann.status === "resolved" ? "重开" : "已解决"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void controller.deleteAnnotation(ann.id).then((ok) => {
                          if (ok) setActivePopoverId(null);
                        });
                      }}
                      className="gs-btn-ghost inline-flex h-[24px] items-center rounded-[6px] border-0 px-1.5 text-[11px] font-medium gs-text-muted hover:text-[var(--gs-danger)]"
                    >
                      删除
                    </button>
                  </div>
                  {ann.status === "open" && onRequestConvertInDrawer && (
                    <button
                      type="button"
                      data-testid="inline-popover-goto-convert-btn"
                      onClick={() => {
                        setActivePopoverId(null);
                        onRequestConvertInDrawer(ann.id);
                      }}
                      className="gs-btn-primary inline-flex h-[24px] items-center gap-1 rounded-[6px] px-2 text-[11px] font-medium"
                    >
                      <span>{convertActionLabel}</span>
                      <StudioIcon name="arrow-right" size="xs" />
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        );
      })()}

      {/* 7. 划词选区右键菜单 */}
      <QuoteContextMenu
        open={Boolean(contextMenu?.open)}
        x={contextMenu?.x ?? 0}
        y={contextMenu?.y ?? 0}
        headerLabel={contextMenu?.headerLabel}
        items={contextMenu?.items ?? []}
        onClose={closeContextMenu}
      />
    </div>
  );
}
