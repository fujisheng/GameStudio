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
import type {
  ReportAnnotation,
  ReportAnnotationAnchor,
  ReportAnnotationKind,
} from "../lib/api";
import {
  clientRectsToRelative,
  findSectionElement,
  hitTestAnnotationAtPoint,
  isNodeInsideAnnotationUi,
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
import type { TargetReportAnnotationsController } from "../lib/use-target-report-annotations";
import { StudioIcon } from "./icons";

export interface PendingSectionAnnotationDraft {
  sectionKey: string;
  sectionLabel: string;
  nonce: number;
}

export interface ReportInlineAnnotationLayerProps {
  containerRef: RefObject<HTMLElement | null>;
  active: boolean;
  controller: TargetReportAnnotationsController;
  hoveredAnnotationId?: string | null;
  flashedAnnotationId?: string | null;
  onHoverAnnotation?: (id: string | null) => void;
  pendingSectionDraft?: PendingSectionAnnotationDraft | null;
  onClearPendingSectionDraft?: () => void;
  onRequestConvertInDrawer?: (annotationId: string) => void;
}

interface InlineDraftState {
  anchor: ReportAnnotationAnchor;
  rects: RelativeRect[];
  top: number;
  left: number;
  autoFocus: boolean;
  source: "selection" | "section";
}

interface SectionRailRect {
  key: string;
  top: number;
  height: number;
  annotationIds: string[];
}

function clampCardLeft(
  preferredLeft: number,
  cardWidth: number,
  containerWidth: number,
): number {
  const safeRightMargin = 42; // 预留右侧序号边注通道宽度
  const maxLeft = Math.max(8, containerWidth - cardWidth - safeRightMargin);
  return Math.max(8, Math.min(preferredLeft, maxLeft));
}

function formatShortTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  } catch {
    return "";
  }
}

export function ReportInlineAnnotationLayer({
  containerRef,
  active,
  controller,
  hoveredAnnotationId = null,
  flashedAnnotationId = null,
  onHoverAnnotation,
  pendingSectionDraft = null,
  onClearPendingSectionDraft,
  onRequestConvertInDrawer,
}: ReportInlineAnnotationLayerProps) {
  const [layouts, setLayouts] = useState<ResolvedAnnotationLayout[]>([]);
  const [sectionRails, setSectionRails] = useState<SectionRailRect[]>([]);
  const [containerWidth, setContainerWidth] = useState(760);

  // 内联划词 / 区块批注草稿框状态
  const [draft, setDraft] = useState<InlineDraftState | null>(null);
  const [draftKind, setDraftKind] = useState<ReportAnnotationKind>("issue");
  const [draftComment, setDraftComment] = useState("");
  const [submittingDraft, setSubmittingDraft] = useState(false);

  // 已批注内容点击弹出查看 / 就地编辑浮卡状态
  const [activePopoverId, setActivePopoverId] = useState<string | null>(null);
  const [popoverEditing, setPopoverEditing] = useState(false);
  const [popoverEditKind, setPopoverEditKind] =
    useState<ReportAnnotationKind>("issue");
  const [popoverEditText, setPopoverEditText] = useState("");
  const [savingPopoverEdit, setSavingPopoverEdit] = useState(false);

  const composerRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const draftInputRef = useRef<HTMLTextAreaElement | null>(null);
  const draftRef = useRef<InlineDraftState | null>(null);
  draftRef.current = draft;
  const draftCommentRef = useRef("");
  draftCommentRef.current = draftComment;
  const draftLockedRef = useRef(false);
  const rafRef = useRef<number | null>(null);

  const recomputeLayouts = useCallback(() => {
    const container = containerRef.current;
    if (!active || !container) {
      setLayouts([]);
      setSectionRails([]);
      return;
    }
    const cRect = container.getBoundingClientRect();
    if (cRect.width > 0) {
      setContainerWidth(cRect.width);
    }
    const nextLayouts = resolveAnnotationLayouts(
      container,
      controller.annotations,
    );
    setLayouts(nextLayouts);

    // 提取仅包含区块级批注（无划词矩形）的区块引用竖线轨道
    const railMap = new Map<string, SectionRailRect>();
    for (const layout of nextLayouts) {
      const secKey = layout.annotation.anchor.sectionKey;
      if (!secKey || !layout.sectionEl || layout.rects.length > 0) continue;
      const secRect = layout.sectionEl.getBoundingClientRect();
      if (secRect.height <= 1) continue;
      const existing = railMap.get(secKey);
      if (existing) {
        existing.annotationIds.push(layout.annotation.id);
      } else {
        railMap.set(secKey, {
          key: secKey,
          top: Math.max(0, secRect.top - cRect.top),
          height: secRect.height,
          annotationIds: [layout.annotation.id],
        });
      }
    }
    setSectionRails(Array.from(railMap.values()));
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

    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => scheduleRecompute())
        : null;
    resizeObserver?.observe(container);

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

    const handleResize = () => scheduleRecompute();
    window.addEventListener("resize", handleResize);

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
    };
  }, [active, containerRef, scheduleRecompute]);

  // 关闭不可用的浮卡
  useEffect(() => {
    if (!active) {
      setDraft(null);
      setActivePopoverId(null);
      draftLockedRef.current = false;
      return;
    }
    if (
      activePopoverId &&
      !controller.annotations.some((a) => a.id === activePopoverId)
    ) {
      setActivePopoverId(null);
      setPopoverEditing(false);
    }
  }, [active, activePopoverId, controller.annotations]);

  // 响应区块「批注此段」按钮触发的内联 Codex 引用批注框
  useEffect(() => {
    if (!active || !pendingSectionDraft) return;
    const container = containerRef.current;
    if (!container) return;

    const cRect = container.getBoundingClientRect();
    const width = cRect.width > 0 ? cRect.width : 760;
    const secEl = findSectionElement(container, pendingSectionDraft.sectionKey);
    const secRect = secEl?.getBoundingClientRect();
    const top =
      secRect && secRect.height > 0.5
        ? Math.max(12, secRect.top - cRect.top + 32)
        : 36;

    draftLockedRef.current = true;
    setActivePopoverId(null);
    setPopoverEditing(false);
    setDraftKind("issue");
    setDraftComment("");
    setDraft({
      anchor: {
        sectionKey: pendingSectionDraft.sectionKey,
        sectionLabel: pendingSectionDraft.sectionLabel,
      },
      rects: [],
      top,
      left: clampCardLeft(12, Math.min(380, Math.max(260, width - 48)), width),
      autoFocus: true,
      source: "section",
    });
  }, [active, containerRef, pendingSectionDraft]);

  useEffect(() => {
    if (draft?.autoFocus && draftInputRef.current) {
      draftInputRef.current.focus();
    }
  }, [draft]);

  // 监听正文的划词选中，实时在选区旁内联出现 Codex 引用批注框
  useEffect(() => {
    if (!active) return;

    const syncSelectionDraft = (forceCapture: boolean) => {
      const container = containerRef.current;
      if (!container) return;
      const sel = typeof window !== "undefined" ? window.getSelection() : null;
      const activeEl =
        typeof document !== "undefined" ? document.activeElement : null;

      // 若正在填写批注框（已锁定或焦点在批注组件内部），绝不覆盖或关闭现有草稿
      if (
        draftLockedRef.current ||
        (activeEl && isNodeInsideAnnotationUi(activeEl)) ||
        draftCommentRef.current.trim().length > 0
      ) {
        return;
      }

      const anchor = extractSelectionAnchorFromContainer(container, sel);
      if (!anchor || !sel || sel.rangeCount === 0) {
        if (draftRef.current?.source === "selection") {
          setDraft(null);
        }
        return;
      }

      if (!forceCapture && !draftRef.current) {
        // selectionchange 仅当已经开启划词框或者用户在拖动结束时才触发，mouseup/keyup 负责首次创建
        return;
      }

      const range = sel.getRangeAt(0);
      const cRect = container.getBoundingClientRect();
      const width = cRect.width > 0 ? cRect.width : 760;
      const rawRects = Array.from(range.getClientRects?.() ?? []);
      let relRects = clientRectsToRelative(rawRects, cRect);
      if (relRects.length === 0) {
        const bound = range.getBoundingClientRect?.();
        if (bound && (bound.width > 0.5 || bound.height > 0.5)) {
          relRects = clientRectsToRelative([bound], cRect);
        }
      }
      if (relRects.length === 0) {
        return;
      }

      const firstRect = relRects[0]!;
      const lastRect = relRects[relRects.length - 1]!;
      const cardWidth = Math.min(380, Math.max(260, width - 48));
      const preferredLeft =
        firstRect.left + firstRect.width / 2 - cardWidth / 2;

      setActivePopoverId(null);
      setPopoverEditing(false);
      setDraftKind("issue");
      setDraftComment("");
      setDraft({
        anchor,
        rects: relRects,
        top: Math.max(8, lastRect.top + lastRect.height + 10),
        left: clampCardLeft(preferredLeft, cardWidth, width),
        autoFocus: false,
        source: "selection",
      });
    };

    const handlePointerOrKeyEnd = (evt: Event) => {
      const target = evt.target as Node | null;
      if (isNodeInsideAnnotationUi(target)) return;
      // 如果用户刚从已有草稿外面重新划选，允许解锁并替换成新划选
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
      }
      syncSelectionDraft(true);
    };

    const handleSelectionChange = () => {
      syncSelectionDraft(false);
    };

    document.addEventListener("mouseup", handlePointerOrKeyEnd);
    document.addEventListener("keyup", handlePointerOrKeyEnd);
    document.addEventListener("selectionchange", handleSelectionChange);

    return () => {
      document.removeEventListener("mouseup", handlePointerOrKeyEnd);
      document.removeEventListener("keyup", handlePointerOrKeyEnd);
      document.removeEventListener("selectionchange", handleSelectionChange);
    };
  }, [active, containerRef]);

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
        onClearPendingSectionDraft?.();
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
  }, [active, containerRef, layouts, activePopoverId, onClearPendingSectionDraft]);

  const dismissDraft = useCallback(() => {
    draftLockedRef.current = false;
    setDraft(null);
    setDraftComment("");
    onClearPendingSectionDraft?.();
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      // ignore jsdom selection clear limits
    }
  }, [onClearPendingSectionDraft]);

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
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      void handleSubmitDraft();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      dismissDraft();
    }
  };

  const openPopoverForLayout = (layout: ResolvedAnnotationLayout) => {
    setActivePopoverId((prev) =>
      prev === layout.annotation.id ? null : layout.annotation.id,
    );
    setPopoverEditing(false);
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

  if (!active) {
    return null;
  }

  const cardWidth = Math.min(380, Math.max(260, containerWidth - 48));

  return (
    <div
      data-annotation-overlay="true"
      data-annotation-ui="true"
      className="pointer-events-none absolute inset-0 z-10 overflow-visible"
    >
      {/* 1. 区块级无划词批注的柔和左虚线引用轨道 */}
      {sectionRails.map((rail) => {
        const isRailActive = rail.annotationIds.some(
          (id) =>
            hoveredAnnotationId === id ||
            flashedAnnotationId === id ||
            activePopoverId === id,
        );
        return (
          <div
            key={rail.key}
            aria-hidden="true"
            data-active={isRailActive ? "true" : "false"}
            className="gs-annotation-section-rail pointer-events-none absolute left-0"
            style={{
              top: `${rail.top}px`,
              height: `${rail.height}px`,
            }}
          />
        );
      })}

      {/* 2. 正文已批注内容的引用态虚下划线高亮矩形 */}
      {layouts.map((layout) => {
        const { annotation: ann, rects, hasRangeMatch, desiredTop } = layout;
        const isHighlighted =
          hoveredAnnotationId === ann.id ||
          flashedAnnotationId === ann.id ||
          activePopoverId === ann.id;

        if (rects.length > 0) {
          return rects.map((rect, idx) => (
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
              className="gs-annotation-underline-rect pointer-events-none absolute"
              style={{
                left: `${rect.left}px`,
                top: `${rect.top}px`,
                width: `${rect.width}px`,
                height: `${rect.height}px`,
              }}
            />
          ));
        }

        if (hasRangeMatch) {
          return (
            <span
              key={`${ann.id}-fallback-underline`}
              data-testid={`annotation-quote-underline-${ann.id}`}
              data-annotation-id={ann.id}
              data-status={ann.status}
              data-active={isHighlighted ? "true" : "false"}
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

      {/* 3. 正在撰写中的划词临时引用虚下划线 */}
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

      {/* 4. 右侧边注轨：清晰序号图标 1 / 2 / 3 / 4（防碰撞排布） */}
      <div className="pointer-events-none absolute top-0 right-0 bottom-0 w-8">
        {layouts.map((layout) => {
          const { annotation: ann, indexNumber, pinTop } = layout;
          const isHighlighted =
            hoveredAnnotationId === ann.id ||
            flashedAnnotationId === ann.id ||
            activePopoverId === ann.id;
          return (
            <button
              key={`pin-${ann.id}`}
              type="button"
              data-testid={`annotation-margin-pin-${ann.id}`}
              data-annotation-id={ann.id}
              data-annotation-index={indexNumber}
              data-status={ann.status}
              data-active={isHighlighted ? "true" : "false"}
              style={{ top: `${pinTop}px`, right: "2px" }}
              title={`批注 #${indexNumber} · ${ANNOTATION_KIND_META[ann.kind].label}`}
              aria-label={`查看批注 #${indexNumber}：${ann.commentMd.slice(0, 40)}`}
              onMouseEnter={() => onHoverAnnotation?.(ann.id)}
              onMouseLeave={() => onHoverAnnotation?.(null)}
              onClick={(e) => {
                e.stopPropagation();
                openPopoverForLayout(layout);
              }}
              className="gs-annotation-index-pin pointer-events-auto absolute"
            >
              {indexNumber}
            </button>
          );
        })}
      </div>

      {/* 5. Codex 引用风格内联批注输入框 */}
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
          className="gs-annotation-inline-composer pointer-events-auto absolute z-30 rounded-xl border p-3 flex flex-col gap-2.5"
        >
          <div className="gs-annotation-quote rounded-lg px-2.5 py-1.5 text-[11px] flex items-start justify-between gap-2 min-w-0">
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
              className="gs-icon-btn shrink-0 rounded p-0.5 gs-text-muted hover:text-[var(--gs-text)]"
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
            }}
            onKeyDown={handleDraftTextareaKeyDown}
            placeholder="写下批注或待修改意见…（仅作注释或后续集中转任务，⌘/Ctrl+Enter 保存）"
            className="gs-input w-full rounded-lg border px-2.5 py-1.5 text-xs leading-relaxed resize-y"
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
                    className={`gs-wiki-pill rounded-md px-1.5 py-0.5 text-[10px] font-medium ${
                      isKindActive ? "gs-wiki-pill-accent" : ""
                    }`}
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
                className="gs-btn-ghost rounded-lg px-2 py-1 text-[11px]"
              >
                取消
              </button>
              <button
                type="button"
                data-testid="inline-annotation-submit-btn"
                disabled={!draftComment.trim() || submittingDraft}
                onClick={() => void handleSubmitDraft()}
                className="gs-btn-primary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold disabled:opacity-45"
              >
                <StudioIcon name="check" size="xs" />
                <span>{submittingDraft ? "保存中…" : "保存批注"}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 6. 点击序号图标或虚下划线弹出的内联批注查看/编辑浮卡 */}
      {activePopoverLayout && (() => {
        const ann = activePopoverLayout.annotation;
        const kindMeta = ANNOTATION_KIND_META[ann.kind];
        const statusMeta = ANNOTATION_STATUS_META[ann.status];
        const popoverTop = Math.max(8, activePopoverLayout.pinTop + 28);
        const popoverLeft = clampCardLeft(
          containerWidth - cardWidth - 44,
          cardWidth,
          containerWidth,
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
            className="gs-annotation-inline-popover pointer-events-auto absolute z-30 rounded-xl border p-3 flex flex-col gap-2.5"
          >
            <div className="flex items-center justify-between gap-2 min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <span className="gs-annotation-index-badge">
                  {activePopoverLayout.indexNumber}
                </span>
                <span
                  className={`${kindMeta.badgeClass} px-1.5 py-0 text-[10px]`}
                >
                  {kindMeta.label}
                </span>
                <span
                  className={`${statusMeta.badgeClass} px-1.5 py-0 text-[10px]`}
                >
                  {statusMeta.label}
                </span>
                <span className="text-[10px] gs-text-muted tabular-nums">
                  {formatShortTime(ann.updatedAt)}
                </span>
              </div>
              <button
                type="button"
                aria-label="关闭批注详情"
                onClick={() => {
                  setActivePopoverId(null);
                  setPopoverEditing(false);
                }}
                className="gs-icon-btn rounded p-0.5 gs-text-muted hover:text-[var(--gs-text)] shrink-0"
              >
                <StudioIcon name="close" size="xs" />
              </button>
            </div>

            {(ann.anchor.sectionLabel || ann.anchor.quoteText) && (
              <div className="gs-annotation-quote rounded-lg px-2 py-1.5 text-[11px] flex flex-col gap-0.5 min-w-0">
                {ann.anchor.sectionLabel && (
                  <span className="font-medium text-[var(--gs-text)] truncate">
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
                      className={`gs-wiki-pill rounded-md px-1.5 py-0.5 text-[10px] font-medium ${
                        popoverEditKind === k ? "gs-wiki-pill-accent" : ""
                      }`}
                    >
                      {ANNOTATION_KIND_META[k].label}
                    </button>
                  ))}
                </div>
                <textarea
                  rows={2}
                  data-testid="inline-popover-edit-input"
                  value={popoverEditText}
                  onChange={(e) => setPopoverEditText(e.target.value)}
                  className="gs-input w-full rounded-lg border px-2 py-1.5 text-xs"
                />
                <div className="flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPopoverEditing(false)}
                    className="gs-btn-ghost rounded-lg border px-2 py-0.5 text-[11px]"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    data-testid="inline-popover-save-btn"
                    disabled={!popoverEditText.trim() || savingPopoverEdit}
                    onClick={() => void handleSavePopoverEdit()}
                    className="gs-btn-primary rounded-lg px-2.5 py-0.5 text-[11px] font-semibold disabled:opacity-50"
                  >
                    {savingPopoverEdit ? "保存中…" : "保存"}
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-xs text-[var(--gs-text)] leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                {ann.commentMd}
              </p>
            )}

            {!popoverEditing && (
              <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1.5 border-t border-[var(--gs-hairline)]">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    data-testid="inline-popover-edit-btn"
                    onClick={() => startPopoverEdit(ann)}
                    className="gs-btn-ghost rounded-md px-1.5 py-0.5 text-[10.5px] font-medium gs-text-muted hover:text-[var(--gs-text)]"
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
                    className="gs-btn-ghost rounded-md px-1.5 py-0.5 text-[10.5px] font-medium gs-text-muted hover:text-[var(--gs-text)]"
                  >
                    {ann.status === "resolved" ? "重新打开" : "标为已解决"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void controller.deleteAnnotation(ann.id).then((ok) => {
                        if (ok) setActivePopoverId(null);
                      });
                    }}
                    className="gs-btn-ghost rounded-md px-1.5 py-0.5 text-[10.5px] font-medium gs-text-muted hover:text-[var(--gs-danger)]"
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
                    className="gs-btn-primary inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px] font-medium"
                  >
                    <span>去转任务</span>
                    <StudioIcon name="arrow-right" size="xs" />
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );
}
