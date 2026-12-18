import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  api,
  type ReportAnnotation,
  type ReportAnnotationAnchor,
  type ReportAnnotationConversion,
  type ReportAnnotationKind,
  type ReportAnnotationSplitStrategy,
  type ReportAnnotationStatus,
  type ReportAnnotationTargetKind,
} from "../lib/api";
import {
  ANNOTATION_KIND_META,
  ANNOTATION_KIND_ORDER,
  ANNOTATION_STATUS_META,
  CONVERSION_STATE_META,
  SPLIT_STRATEGY_OPTIONS,
  TICKET_STATUS_SHORT_LABEL,
} from "../lib/report-annotations-ui";
import type { TargetReportAnnotationsController } from "../lib/use-target-report-annotations";
import { UI_HELP_COPY } from "../lib/ui-help-copy";
import { StudioIcon } from "./icons";
import { StudioHelpTip } from "./ui/StudioHelpTip";

export interface ReportAnnotationsPanelProps {
  projectId: string;
  targetKind: ReportAnnotationTargetKind;
  targetKey: string;
  targetTitle: string;
  sourceTaskId?: string | null;
  layout?: "sidebar" | "inline" | "compact";
  placement?: "left" | "compact";
  controller?: TargetReportAnnotationsController;
  hoveredAnnotationId?: string | null;
  onHoverAnnotation?: (id: string | null) => void;
  focusAnnotationId?: string | null;
  pendingAnchor?: ReportAnnotationAnchor | null;
  onClearPendingAnchor?: () => void;
  onLocateAnchor?: (anchor: ReportAnnotationAnchor) => void;
  onLocateAnnotation?: (annotation: ReportAnnotation) => void;
  onOpenCoordinatorChat?: () => void;
  onOpenTaskReport?: (taskId: string) => void;
  onOpenWorkerSession?: (taskId: string) => void;
  onAnnotationsChanged?: () => void;
  onClose?: () => void;
  refreshTrigger?: number;
}

type StatusFilter = "all" | ReportAnnotationStatus;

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

export function ReportAnnotationsPanel({
  projectId,
  targetKind,
  targetKey,
  targetTitle,
  sourceTaskId,
  layout = "sidebar",
  placement,
  controller,
  hoveredAnnotationId = null,
  onHoverAnnotation,
  focusAnnotationId = null,
  pendingAnchor,
  onClearPendingAnchor,
  onLocateAnchor,
  onLocateAnnotation,
  onOpenCoordinatorChat,
  onOpenTaskReport,
  onOpenWorkerSession,
  onAnnotationsChanged,
  onClose,
  refreshTrigger = 0,
}: ReportAnnotationsPanelProps) {
  const effectivePlacement: "left" | "compact" =
    placement ?? (layout === "compact" ? "compact" : "left");

  // 独立状态模式（兼容 InspectorTaskReportBody 等未传入共享 controller 的宿主）
  const [localAnnotations, setLocalAnnotations] = useState<ReportAnnotation[]>(
    [],
  );
  const [localConversions, setLocalConversions] = useState<
    ReportAnnotationConversion[]
  >([]);
  const [localLoading, setLocalLoading] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const annotations = controller ? controller.annotations : localAnnotations;
  const conversions = controller ? controller.conversions : localConversions;
  const loading = controller ? controller.loading : localLoading;
  const error = controller ? controller.error : localError;
  const clearError = () => {
    if (controller) controller.clearError();
    else setLocalError(null);
  };

  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");

  // 新建批注状态
  const [newKind, setNewKind] = useState<ReportAnnotationKind>("issue");
  const [newComment, setNewComment] = useState("");
  const [submittingNew, setSubmittingNew] = useState(false);

  // 编辑既有批注状态
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const [editingKind, setEditingKind] = useState<ReportAnnotationKind>("issue");
  const [savingEdit, setSavingEdit] = useState(false);

  // 批注勾选与总控转任务状态
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [splitStrategy, setSplitStrategy] =
    useState<ReportAnnotationSplitStrategy>("auto");
  const [producerNote, setProducerNote] = useState("");
  const [converting, setConverting] = useState(false);
  const [convertFeedback, setConvertFeedback] = useState<string | null>(null);

  const itemRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const prevOpenIdsRef = useRef<Set<string>>(new Set());

  const loadLocalAnnotations = useCallback(async () => {
    if (controller) return;
    if (
      !projectId ||
      !targetKey ||
      typeof api.listReportAnnotations !== "function"
    ) {
      setLocalAnnotations([]);
      setLocalConversions([]);
      return;
    }
    setLocalLoading(true);
    setLocalError(null);
    try {
      const res = await api.listReportAnnotations(projectId, {
        targetKind,
        targetKey,
      });
      const list = Array.isArray(res?.annotations) ? res.annotations : [];
      const convList = Array.isArray(res?.conversions) ? res.conversions : [];
      setLocalAnnotations(list);
      setLocalConversions(convList);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "加载报告批注失败");
    } finally {
      setLocalLoading(false);
    }
  }, [controller, projectId, targetKind, targetKey]);

  useEffect(() => {
    if (!controller) {
      void loadLocalAnnotations();
    }
  }, [controller, loadLocalAnnotations, refreshTrigger]);

  // 同步待处理批注的默认勾选：新增的 open 批注自动勾选，同时尊重用户主动取消勾选
  useEffect(() => {
    const openIds = annotations
      .filter((a) => a.status === "open")
      .map((a) => a.id);
    const openSet = new Set(openIds);
    const prevKnown = prevOpenIdsRef.current;
    const newlyOpened = new Set(openIds.filter((id) => !prevKnown.has(id)));
    prevOpenIdsRef.current = openSet;

    setSelectedIds((prev) => {
      const next = new Set<string>();
      for (const id of openIds) {
        if (prev.has(id) || newlyOpened.has(id)) {
          next.add(id);
        }
      }
      return next;
    });
  }, [annotations]);

  // 当从正文浮卡点击「去转任务」进入时，确保该批注已勾选且滚动可见
  useEffect(() => {
    if (!focusAnnotationId) return;
    const matched = annotations.find((a) => a.id === focusAnnotationId);
    if (matched && matched.status === "open") {
      setSelectedIds((prev) => new Set(prev).add(focusAnnotationId));
    }
    const el = itemRefs.current.get(focusAnnotationId);
    el?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
  }, [focusAnnotationId, annotations]);

  const indexById = useMemo(() => {
    const map = new Map<string, number>();
    annotations.forEach((ann, idx) => {
      map.set(ann.id, idx + 1);
    });
    return map;
  }, [annotations]);

  const openAnnotations = useMemo(
    () => annotations.filter((a) => a.status === "open"),
    [annotations],
  );

  const visibleAnnotations = useMemo(() => {
    if (statusFilter === "all") return annotations;
    return annotations.filter((a) => a.status === statusFilter);
  }, [annotations, statusFilter]);

  const selectedOpenIds = useMemo(
    () => openAnnotations.filter((a) => selectedIds.has(a.id)).map((a) => a.id),
    [openAnnotations, selectedIds],
  );

  const submitNewAnnotation = async () => {
    const clean = newComment.trim();
    if (!clean || submittingNew) return;
    setSubmittingNew(true);
    clearError();
    setConvertFeedback(null);
    try {
      if (controller) {
        const created = await controller.createAnnotation({
          kind: newKind,
          anchor: pendingAnchor ?? {},
          commentMd: clean,
        });
        if (created) {
          setNewComment("");
          onClearPendingAnchor?.();
          setSelectedIds((prev) => new Set(prev).add(created.id));
        }
      } else if (typeof api.createReportAnnotation === "function") {
        const res = await api.createReportAnnotation(projectId, {
          targetKind,
          targetKey,
          targetTitle,
          sourceTaskId: sourceTaskId ?? null,
          kind: newKind,
          anchor: pendingAnchor ?? {},
          commentMd: clean,
        });
        setNewComment("");
        onClearPendingAnchor?.();
        setLocalAnnotations((prev) => [...prev, res.annotation]);
        setSelectedIds((prev) => new Set(prev).add(res.annotation.id));
        onAnnotationsChanged?.();
      }
    } catch (err) {
      if (!controller) {
        setLocalError(err instanceof Error ? err.message : "提交批注失败");
      }
    } finally {
      setSubmittingNew(false);
    }
  };

  const handleNewFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitNewAnnotation();
  };

  const handleTextareaKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      void submitNewAnnotation();
    }
  };

  const handleToggleStatus = async (ann: ReportAnnotation) => {
    const nextStatus: ReportAnnotationStatus =
      ann.status === "resolved" ? "open" : "resolved";
    try {
      const updated = controller
        ? await controller.updateAnnotation(ann.id, { status: nextStatus })
        : typeof api.updateReportAnnotation === "function"
          ? (
              await api.updateReportAnnotation(projectId, ann.id, {
                status: nextStatus,
              })
            ).annotation
          : null;
      if (!updated) return;
      if (!controller) {
        setLocalAnnotations((prev) =>
          prev.map((a) => (a.id === ann.id ? updated : a)),
        );
        onAnnotationsChanged?.();
      }
      if (nextStatus === "open") {
        setSelectedIds((prev) => new Set(prev).add(ann.id));
      } else {
        setSelectedIds((prev) => {
          const next = new Set(prev);
          next.delete(ann.id);
          return next;
        });
      }
    } catch (err) {
      if (!controller) {
        setLocalError(err instanceof Error ? err.message : "更新批注状态失败");
      }
    }
  };

  const handleSaveEdit = async (annId: string) => {
    const clean = editingText.trim();
    if (!clean || savingEdit) return;
    setSavingEdit(true);
    try {
      const updated = controller
        ? await controller.updateAnnotation(annId, {
            kind: editingKind,
            commentMd: clean,
          })
        : typeof api.updateReportAnnotation === "function"
          ? (
              await api.updateReportAnnotation(projectId, annId, {
                kind: editingKind,
                commentMd: clean,
              })
            ).annotation
          : null;
      if (!updated) return;
      if (!controller) {
        setLocalAnnotations((prev) =>
          prev.map((a) => (a.id === annId ? updated : a)),
        );
        onAnnotationsChanged?.();
      }
      setEditingId(null);
    } catch (err) {
      if (!controller) {
        setLocalError(err instanceof Error ? err.message : "保存批注修改失败");
      }
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async (annId: string) => {
    try {
      if (controller) {
        const ok = await controller.deleteAnnotation(annId);
        if (!ok) return;
      } else if (typeof api.deleteReportAnnotation === "function") {
        await api.deleteReportAnnotation(projectId, annId);
        setLocalAnnotations((prev) => prev.filter((a) => a.id !== annId));
        onAnnotationsChanged?.();
      }
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(annId);
        return next;
      });
    } catch (err) {
      if (!controller) {
        setLocalError(err instanceof Error ? err.message : "删除批注失败");
      }
    }
  };

  const handleConvertIds = async (idsToConvert: string[]) => {
    if (idsToConvert.length === 0 || converting) return;
    setConverting(true);
    clearError();
    setConvertFeedback(null);
    try {
      if (controller) {
        const conv = await controller.convertAnnotations({
          annotationIds: idsToConvert,
          splitStrategy,
          producerNote: producerNote.trim(),
        });
        if (!conv) return;
      } else if (typeof api.convertReportAnnotations === "function") {
        const res = await api.convertReportAnnotations(projectId, {
          targetKind,
          targetKey,
          targetTitle,
          sourceTaskId: sourceTaskId ?? null,
          annotationIds: idsToConvert,
          splitStrategy,
          producerNote: producerNote.trim(),
        });
        const updatedMap = new Map(
          res.updatedAnnotations.map((a) => [a.id, a]),
        );
        setLocalAnnotations((prev) =>
          prev.map((a) => updatedMap.get(a.id) ?? a),
        );
        setLocalConversions((prev) => [res.conversion, ...prev]);
        onAnnotationsChanged?.();
      } else {
        return;
      }

      setProducerNote("");
      setConvertFeedback(
        `已把 ${idsToConvert.length} 条批注提交给项目总控，总控将按偏好拆分并派发工单。`,
      );
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of idsToConvert) next.delete(id);
        return next;
      });
    } catch (err) {
      if (!controller) {
        setLocalError(err instanceof Error ? err.message : "批注转任务失败");
      }
    } finally {
      setConverting(false);
    }
  };

  const toggleSelection = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allOpenSelected =
    openAnnotations.length > 0 &&
    selectedOpenIds.length === openAnnotations.length;

  const toggleSelectAllOpen = () => {
    if (allOpenSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(openAnnotations.map((a) => a.id)));
    }
  };

  const containerClass =
    effectivePlacement === "compact"
      ? "flex flex-col gap-3 pt-2 min-w-0"
      : "flex flex-col flex-1 min-h-0 min-w-0 bg-[var(--gs-sidebar)]";

  const renderNewAnnotationForm = (compactStyle = false) => (
    <form
      onSubmit={handleNewFormSubmit}
      className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-3 flex flex-col gap-2 min-w-0"
    >
      {compactStyle && (
        <div className="text-[11px] font-medium gs-text-muted">
          补充整篇批注（正文可直接划词或点击区块图标内联批注）
        </div>
      )}
      {pendingAnchor &&
        (pendingAnchor.sectionLabel || pendingAnchor.quoteText) && (
          <div
            data-testid="report-annotation-pending-anchor"
            className="gs-annotation-quote rounded-lg px-2.5 py-2 text-[11px] flex items-start justify-between gap-2 min-w-0"
          >
            <div className="flex flex-col gap-1 min-w-0">
              {pendingAnchor.sectionLabel && (
                <span className="font-semibold text-[var(--gs-text)] truncate">
                  定位：{pendingAnchor.sectionLabel}
                </span>
              )}
              {pendingAnchor.quoteText && (
                <span className="italic break-words [overflow-wrap:anywhere] line-clamp-3">
                  「{pendingAnchor.quoteText}」
                </span>
              )}
            </div>
            {onClearPendingAnchor && (
              <button
                type="button"
                aria-label="清除引用定位"
                onClick={onClearPendingAnchor}
                className="gs-icon-btn shrink-0 rounded p-0.5 gs-text-muted"
              >
                <StudioIcon name="close" size="xs" />
              </button>
            )}
          </div>
        )}

      <div className="flex flex-wrap items-center gap-1">
        {ANNOTATION_KIND_ORDER.map((kindKey) => {
          const active = newKind === kindKey;
          return (
            <button
              key={kindKey}
              type="button"
              data-testid={`annotation-kind-${kindKey}`}
              data-active={active ? "true" : "false"}
              onClick={() => setNewKind(kindKey)}
              className={`gs-wiki-pill inline-flex items-center rounded-md px-2 py-0.5 text-[10.5px] font-medium ${
                active ? "gs-wiki-pill-accent" : ""
              }`}
            >
              {ANNOTATION_KIND_META[kindKey].label}
            </button>
          );
        })}
      </div>

      <textarea
        rows={effectivePlacement === "compact" ? 2 : 2}
        data-testid="report-annotation-input"
        value={newComment}
        onChange={(e) => setNewComment(e.target.value)}
        onKeyDown={handleTextareaKeyDown}
        placeholder="写下整篇级补充批注…（⌘/Ctrl + Enter 保存）"
        className="gs-input w-full rounded-xl border px-2.5 py-2 text-xs leading-relaxed resize-y"
      />

      <div className="flex items-center justify-between gap-2">
        <span className="text-[10.5px] gs-text-muted truncate">
          {pendingAnchor?.quoteText
            ? "已锚定划词片段"
            : pendingAnchor?.sectionLabel
              ? "已锚定区块"
              : "仅作整篇补充注释或参与转任务"}
        </span>
        <button
          type="submit"
          data-testid="report-annotation-submit-btn"
          disabled={!newComment.trim() || submittingNew}
          className="gs-btn-primary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold disabled:opacity-45 shrink-0"
        >
          <StudioIcon name="plus" size="xs" />
          <span>{submittingNew ? "保存中…" : "添加批注"}</span>
        </button>
      </div>
    </form>
  );

  const renderAnnotationList = () => (
    <div className="flex flex-col gap-2 min-w-0">
      {openAnnotations.length > 0 && (
        <div className="flex items-center justify-between gap-2 px-0.5 text-[11px] gs-text-muted">
          <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={allOpenSelected}
              onChange={toggleSelectAllOpen}
              className="gs-checkbox h-3.5 w-3.5"
            />
            <span>
              勾选转任务 ({selectedOpenIds.length}/{openAnnotations.length})
            </span>
          </label>
          <span className="text-[10px] gs-text-subtle">
            未勾选条目保留为纯注释
          </span>
        </div>
      )}

      {loading && annotations.length === 0 ? (
        <div className="py-4 text-center text-xs gs-text-muted">
          正在加载批注记录…
        </div>
      ) : visibleAnnotations.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--gs-border)] px-3 py-5 text-center text-[11.5px] gs-text-muted">
          {annotations.length === 0
            ? "暂无批注。直接在右侧报告正文划词即可内联添加批注。"
            : "当前筛选下暂无批注。"}
        </div>
      ) : (
        <div className="flex flex-col gap-2 min-w-0">
          {visibleAnnotations.map((ann) => {
            const indexNumber = indexById.get(ann.id) ?? 1;
            const kindMeta = ANNOTATION_KIND_META[ann.kind];
            const statusMeta = ANNOTATION_STATUS_META[ann.status];
            const isSelected = selectedIds.has(ann.id);
            const isHovered = hoveredAnnotationId === ann.id;
            const isEditing = editingId === ann.id;
            const hasAnchor = Boolean(
              ann.anchor.sectionLabel || ann.anchor.quoteText,
            );
            return (
              <div
                key={ann.id}
                ref={(node) => {
                  if (node) itemRefs.current.set(ann.id, node);
                  else itemRefs.current.delete(ann.id);
                }}
                data-testid={`report-annotation-item-${ann.id}`}
                data-selected={
                  isSelected && ann.status === "open" ? "true" : "false"
                }
                data-hovered={isHovered ? "true" : "false"}
                onMouseEnter={() => onHoverAnnotation?.(ann.id)}
                onMouseLeave={() => onHoverAnnotation?.(null)}
                className="gs-annotation-card rounded-xl border p-3 flex flex-col gap-2 min-w-0"
              >
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    {ann.status === "open" && (
                      <input
                        type="checkbox"
                        aria-label={`勾选批注 ${ann.id}`}
                        checked={isSelected}
                        onChange={() => toggleSelection(ann.id)}
                        className="gs-checkbox h-3.5 w-3.5 shrink-0"
                      />
                    )}
                    <span className="gs-annotation-index-badge">
                      {indexNumber}
                    </span>
                    <span
                      className={`${kindMeta.badgeClass} px-1.5 py-0 text-[10px] shrink-0`}
                    >
                      {kindMeta.label}
                    </span>
                    <span
                      className={`${statusMeta.badgeClass} px-1.5 py-0 text-[10px] shrink-0`}
                    >
                      {statusMeta.label}
                    </span>
                  </div>
                  <span className="text-[10px] gs-text-muted tabular-nums shrink-0">
                    {formatShortTime(ann.updatedAt)}
                  </span>
                </div>

                {hasAnchor && (
                  <div className="gs-annotation-quote rounded-lg px-2 py-1.5 text-[11px] flex flex-col gap-0.5 min-w-0">
                    <div className="flex items-center justify-between gap-1.5 min-w-0">
                      {ann.anchor.sectionLabel && (
                        <span className="font-medium text-[var(--gs-text)] truncate">
                          {ann.anchor.sectionLabel}
                        </span>
                      )}
                      {(onLocateAnnotation ||
                        (onLocateAnchor && ann.anchor.sectionKey)) && (
                        <button
                          type="button"
                          onClick={() =>
                            onLocateAnnotation
                              ? onLocateAnnotation(ann)
                              : onLocateAnchor?.(ann.anchor)
                          }
                          className="gs-btn-ghost shrink-0 rounded px-1.5 py-0 text-[10px] font-medium"
                        >
                          定位
                        </button>
                      )}
                    </div>
                    {ann.anchor.quoteText && (
                      <div className="italic break-words [overflow-wrap:anywhere] line-clamp-2">
                        「{ann.anchor.quoteText}」
                      </div>
                    )}
                  </div>
                )}

                {isEditing ? (
                  <div className="flex flex-col gap-2">
                    <div className="flex flex-wrap gap-1">
                      {ANNOTATION_KIND_ORDER.map((k) => (
                        <button
                          key={k}
                          type="button"
                          data-active={editingKind === k ? "true" : "false"}
                          onClick={() => setEditingKind(k)}
                          className={`gs-wiki-pill rounded-md px-2 py-0.5 text-[10px] font-medium ${
                            editingKind === k ? "gs-wiki-pill-accent" : ""
                          }`}
                        >
                          {ANNOTATION_KIND_META[k].label}
                        </button>
                      ))}
                    </div>
                    <textarea
                      rows={2}
                      value={editingText}
                      onChange={(e) => setEditingText(e.target.value)}
                      className="gs-input w-full rounded-lg border px-2 py-1.5 text-xs"
                    />
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="gs-btn-ghost rounded-lg border px-2 py-0.5 text-[11px]"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        disabled={!editingText.trim() || savingEdit}
                        onClick={() => void handleSaveEdit(ann.id)}
                        className="gs-btn-primary rounded-lg px-2.5 py-0.5 text-[11px] font-semibold disabled:opacity-50"
                      >
                        保存
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-[var(--gs-text)] leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                    {ann.commentMd}
                  </p>
                )}

                {!isEditing && (
                  <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 border-t border-[var(--gs-hairline)]">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(ann.id);
                          setEditingText(ann.commentMd);
                          setEditingKind(ann.kind);
                        }}
                        className="gs-btn-ghost rounded-md px-1.5 py-0.5 text-[10.5px] font-medium gs-text-muted hover:text-[var(--gs-text)]"
                      >
                        编辑
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleStatus(ann)}
                        className="gs-btn-ghost rounded-md px-1.5 py-0.5 text-[10.5px] font-medium gs-text-muted hover:text-[var(--gs-text)]"
                      >
                        {ann.status === "resolved" ? "重新打开" : "标为已解决"}
                      </button>
                      <button
                        type="button"
                        aria-label="删除批注"
                        onClick={() => void handleDelete(ann.id)}
                        className="gs-btn-ghost rounded-md px-1.5 py-0.5 text-[10.5px] font-medium gs-text-muted hover:text-[var(--gs-danger)]"
                      >
                        删除
                      </button>
                    </div>
                    {ann.status === "open" && (
                      <button
                        type="button"
                        disabled={converting}
                        onClick={() => void handleConvertIds([ann.id])}
                        className="gs-btn-ghost inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-medium disabled:opacity-45"
                      >
                        <StudioIcon name="send" size="xs" />
                        <span>单条转任务</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  const renderConvertConsole = () =>
    (openAnnotations.length > 0 || convertFeedback) && (
      <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-3 flex flex-col gap-2.5 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--gs-text-strong)]">
            <StudioIcon name="bot" size="xs" tone="muted" />
            <span>交由总控转为执行任务</span>
          </span>
          {selectedOpenIds.length > 0 && (
            <span className="text-[10.5px] gs-text-muted tabular-nums">
              已选 {selectedOpenIds.length} 条
            </span>
          )}
        </div>

        {openAnnotations.length > 0 && (
          <>
            <div className="grid grid-cols-3 gap-1">
              {SPLIT_STRATEGY_OPTIONS.map((opt) => {
                const active = splitStrategy === opt.key;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    data-testid={`annotation-split-${opt.key}`}
                    data-active={active ? "true" : "false"}
                    title={opt.hint}
                    onClick={() => setSplitStrategy(opt.key)}
                    className={`gs-wiki-pill rounded-lg px-2 py-1 text-[10.5px] font-medium text-center truncate ${
                      active ? "gs-wiki-pill-accent" : ""
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <p className="text-[10.5px] gs-text-muted leading-relaxed">
              {
                SPLIT_STRATEGY_OPTIONS.find((o) => o.key === splitStrategy)
                  ?.hint
              }
            </p>
            <input
              type="text"
              data-testid="annotation-convert-note-input"
              value={producerNote}
              onChange={(e) => setProducerNote(e.target.value)}
              placeholder="可选：给总控的补充拆分要求或优先级说明…"
              className="gs-input w-full rounded-lg border px-2.5 py-1.5 text-[11.5px]"
            />
            <button
              type="button"
              data-testid="annotation-convert-submit-btn"
              disabled={selectedOpenIds.length === 0 || converting}
              onClick={() => void handleConvertIds(selectedOpenIds)}
              className="gs-btn-primary inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold disabled:opacity-45"
            >
              <StudioIcon name="send" size="xs" />
              <span>
                {converting
                  ? "正在提交总控…"
                  : `交由总控转任务（${selectedOpenIds.length} 条）`}
              </span>
            </button>
          </>
        )}

        {convertFeedback && (
          <div className="gs-callout rounded-xl px-3 py-2 text-[11px] flex items-center justify-between gap-2">
            <span className="leading-relaxed">{convertFeedback}</span>
          </div>
        )}
      </div>
    );

  const renderConversionsHistory = () =>
    conversions.length > 0 && (
      <section
        data-testid="annotation-conversions-history"
        className="flex flex-col gap-2 pt-2 border-t border-[var(--gs-wiki-hairline)] min-w-0"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="gs-section-label">
            总控转任务追踪 ({conversions.length})
          </span>
          {onOpenCoordinatorChat && (
            <button
              type="button"
              data-testid="annotation-goto-coordinator-btn"
              onClick={onOpenCoordinatorChat}
              className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10.5px] font-medium"
            >
              <StudioIcon name="message" size="xs" />
              <span>前往总控对话</span>
            </button>
          )}
        </div>

        <div className="flex flex-col gap-2 min-w-0">
          {conversions.map((conv) => {
            const stateMeta = CONVERSION_STATE_META[conv.dispatchState];
            const splitLabel =
              SPLIT_STRATEGY_OPTIONS.find((o) => o.key === conv.splitStrategy)
                ?.label ?? conv.splitStrategy;
            return (
              <div
                key={conv.id}
                data-testid={`annotation-conversion-card-${conv.id}`}
                className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-2.5 flex flex-col gap-2 min-w-0"
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <span
                      className={`${stateMeta.badgeClass} px-1.5 py-0 text-[10px]`}
                    >
                      {stateMeta.label}
                    </span>
                    <span className="text-[10.5px] gs-text-muted">
                      {conv.annotationIds.length} 条批注 · {splitLabel}
                    </span>
                  </div>
                  <span className="text-[10px] gs-text-muted tabular-nums">
                    {formatShortTime(conv.createdAt)}
                  </span>
                </div>

                {conv.derivedTickets.length === 0 ? (
                  <p className="text-[11px] gs-text-muted">
                    已送达总控调度队列，等待总控拆单派发工单…
                  </p>
                ) : (
                  <div className="flex flex-col gap-1 min-w-0">
                    {conv.derivedTickets.map((ticket) => (
                      <div
                        key={ticket.id}
                        className="flex items-center justify-between gap-2 rounded-lg bg-[var(--gs-surface-subtle)] px-2 py-1.5 text-[11px] min-w-0"
                      >
                        <div className="min-w-0 flex-1 flex flex-col">
                          <span className="font-medium text-[var(--gs-text-strong)] truncate">
                            {ticket.title}
                          </span>
                          <span className="text-[10px] gs-text-muted truncate">
                            {ticket.roleLabel} ·{" "}
                            {ticket.linkKind === "attached"
                              ? "并入在跑工单"
                              : "新派发工单"}{" "}
                            ·{" "}
                            {TICKET_STATUS_SHORT_LABEL[ticket.status] ??
                              ticket.status}
                          </span>
                        </div>
                        {(onOpenWorkerSession || onOpenTaskReport) && (
                          <button
                            type="button"
                            onClick={() =>
                              onOpenWorkerSession
                                ? onOpenWorkerSession(ticket.id)
                                : onOpenTaskReport?.(ticket.id)
                            }
                            className="gs-btn-ghost shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-medium"
                          >
                            查看
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    );

  return (
    <div data-testid="report-annotations-panel" className={containerClass}>
      {/* 头部标题与筛选 */}
      <div
        className={`flex flex-col gap-2.5 min-w-0 ${
          effectivePlacement === "left"
            ? "px-4 pt-4 pb-3 border-b border-[var(--gs-wiki-hairline)] shrink-0"
            : "pb-2 border-b border-[var(--gs-wiki-hairline)]"
        }`}
      >
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <StudioIcon
              name="edit"
              size="sm"
              tone="muted"
              className="shrink-0"
            />
            <span className="text-[13px] font-semibold text-[var(--gs-text-strong)] truncate">
              批注与转任务
            </span>
            <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px] tabular-nums shrink-0">
              待处理 {openAnnotations.length} / {annotations.length}
            </span>
            <StudioHelpTip
              testId="report-annotations-help"
              title={UI_HELP_COPY.reportAnnotations.title}
              content={UI_HELP_COPY.reportAnnotations.body}
            />
          </div>
          {onClose && (
            <button
              type="button"
              data-testid="close-left-annotations-drawer"
              aria-label="收起批注栏"
              onClick={onClose}
              className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10.5px] font-medium shrink-0"
            >
              <StudioIcon name="arrow-left" size="xs" />
              <span>返回列表</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              { key: "all", label: `全部 (${annotations.length})` },
              { key: "open", label: `待处理 (${openAnnotations.length})` },
              {
                key: "converted",
                label: `已转总控 (${annotations.filter((a) => a.status === "converted").length})`,
              },
              {
                key: "resolved",
                label: `已解决 (${annotations.filter((a) => a.status === "resolved").length})`,
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              data-active={statusFilter === tab.key ? "true" : "false"}
              onClick={() => setStatusFilter(tab.key)}
              className="gs-wiki-pill inline-flex items-center rounded-md px-2 py-0.5 text-[10.5px] font-medium"
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* 主体内容（左侧抽屉独立滚动，紧凑模式顺流排布） */}
      <div
        className={
          effectivePlacement === "left"
            ? "flex-1 min-h-0 overflow-y-auto overflow-x-hidden gs-scroll-pane px-3.5 py-3 flex flex-col gap-3.5"
            : "flex flex-col gap-3.5 min-w-0"
        }
      >
        {error && (
          <div className="gs-callout gs-callout-danger rounded-xl px-3 py-2 text-[11.5px] flex items-center justify-between gap-2">
            <span className="break-words">{error}</span>
            <button
              type="button"
              onClick={clearError}
              className="gs-icon-btn shrink-0 p-0.5"
            >
              <StudioIcon name="close" size="xs" />
            </button>
          </div>
        )}

        {effectivePlacement === "left" ? (
          <>
            {renderAnnotationList()}
            {renderConvertConsole()}
            {renderNewAnnotationForm(true)}
            {renderConversionsHistory()}
          </>
        ) : (
          <>
            {renderNewAnnotationForm(false)}
            {renderAnnotationList()}
            {renderConvertConsole()}
            {renderConversionsHistory()}
          </>
        )}
      </div>
    </div>
  );
}
