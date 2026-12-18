import {
  useCallback,
  useEffect,
  useMemo,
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
  pendingAnchor?: ReportAnnotationAnchor | null;
  onClearPendingAnchor?: () => void;
  onLocateAnchor?: (anchor: ReportAnnotationAnchor) => void;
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
  pendingAnchor,
  onClearPendingAnchor,
  onLocateAnchor,
  onOpenCoordinatorChat,
  onOpenTaskReport,
  onOpenWorkerSession,
  onAnnotationsChanged,
  onClose,
  refreshTrigger = 0,
}: ReportAnnotationsPanelProps) {
  const [annotations, setAnnotations] = useState<ReportAnnotation[]>([]);
  const [conversions, setConversions] = useState<ReportAnnotationConversion[]>(
    [],
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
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

  const loadAnnotations = useCallback(async () => {
    if (
      !projectId ||
      !targetKey ||
      typeof api.listReportAnnotations !== "function"
    ) {
      setAnnotations([]);
      setConversions([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await api.listReportAnnotations(projectId, {
        targetKind,
        targetKey,
      });
      const list = Array.isArray(res?.annotations) ? res.annotations : [];
      const convList = Array.isArray(res?.conversions) ? res.conversions : [];
      setAnnotations(list);
      setConversions(convList);
      setSelectedIds((prev) => {
        const next = new Set<string>();
        const openIds = new Set(
          list.filter((a) => a.status === "open").map((a) => a.id),
        );
        for (const id of prev) {
          if (openIds.has(id)) next.add(id);
        }
        if (next.size === 0) {
          for (const id of openIds) next.add(id);
        }
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载报告批注失败");
    } finally {
      setLoading(false);
    }
  }, [projectId, targetKind, targetKey]);

  useEffect(() => {
    void loadAnnotations();
  }, [loadAnnotations, refreshTrigger]);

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
    if (!clean || submittingNew || typeof api.createReportAnnotation !== "function") {
      return;
    }
    setSubmittingNew(true);
    setError(null);
    setConvertFeedback(null);
    try {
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
      setAnnotations((prev) => [...prev, res.annotation]);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.add(res.annotation.id);
        return next;
      });
      onAnnotationsChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "提交批注失败");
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
    if (typeof api.updateReportAnnotation !== "function") return;
    const nextStatus: ReportAnnotationStatus =
      ann.status === "resolved" ? "open" : "resolved";
    try {
      const res = await api.updateReportAnnotation(projectId, ann.id, {
        status: nextStatus,
      });
      setAnnotations((prev) =>
        prev.map((a) => (a.id === ann.id ? res.annotation : a)),
      );
      if (nextStatus === "open") {
        setSelectedIds((prev) => new Set(prev).add(ann.id));
      } else {
        setSelectedIds((prev) => {
          const next = new Set(prev);
          next.delete(ann.id);
          return next;
        });
      }
      onAnnotationsChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新批注状态失败");
    }
  };

  const handleSaveEdit = async (annId: string) => {
    const clean = editingText.trim();
    if (!clean || savingEdit || typeof api.updateReportAnnotation !== "function") {
      return;
    }
    setSavingEdit(true);
    try {
      const res = await api.updateReportAnnotation(projectId, annId, {
        kind: editingKind,
        commentMd: clean,
      });
      setAnnotations((prev) =>
        prev.map((a) => (a.id === annId ? res.annotation : a)),
      );
      setEditingId(null);
      onAnnotationsChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存批注修改失败");
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async (annId: string) => {
    if (typeof api.deleteReportAnnotation !== "function") return;
    try {
      await api.deleteReportAnnotation(projectId, annId);
      setAnnotations((prev) => prev.filter((a) => a.id !== annId));
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(annId);
        return next;
      });
      onAnnotationsChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除批注失败");
    }
  };

  const handleConvertIds = async (idsToConvert: string[]) => {
    if (
      idsToConvert.length === 0 ||
      converting ||
      typeof api.convertReportAnnotations !== "function"
    ) {
      return;
    }
    setConverting(true);
    setError(null);
    setConvertFeedback(null);
    try {
      const res = await api.convertReportAnnotations(projectId, {
        targetKind,
        targetKey,
        targetTitle,
        sourceTaskId: sourceTaskId ?? null,
        annotationIds: idsToConvert,
        splitStrategy,
        producerNote: producerNote.trim(),
      });
      setProducerNote("");
      setConvertFeedback(
        `已把 ${idsToConvert.length} 条批注提交给项目总控，总控将按偏好拆分并派发工单。`,
      );
      const updatedMap = new Map(
        res.updatedAnnotations.map((a) => [a.id, a]),
      );
      setAnnotations((prev) =>
        prev.map((a) => updatedMap.get(a.id) ?? a),
      );
      setConversions((prev) => [res.conversion, ...prev]);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of idsToConvert) next.delete(id);
        return next;
      });
      onAnnotationsChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "批注转任务失败");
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
    layout === "compact"
      ? "flex flex-col gap-3 pt-2 min-w-0"
      : layout === "inline"
        ? "gs-wiki-paper rounded-2xl p-4 sm:p-5 flex flex-col gap-4 min-w-0"
        : "flex flex-col flex-1 min-h-0 min-w-0 bg-[var(--gs-sidebar)]";

  return (
    <div data-testid="report-annotations-panel" className={containerClass}>
      {/* 头部标题与筛选 */}
      <div
        className={`flex flex-col gap-2.5 min-w-0 ${
          layout === "sidebar"
            ? "px-4 pt-4 pb-3 border-b border-[var(--gs-wiki-hairline)] shrink-0"
            : "pb-2 border-b border-[var(--gs-wiki-hairline)]"
        }`}
      >
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <StudioIcon name="edit" size="sm" tone="muted" className="shrink-0" />
            <span className="text-[13px] font-semibold text-[var(--gs-text-strong)] truncate">
              评论与批注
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
              aria-label="收起批注栏"
              onClick={onClose}
              className="gs-icon-btn rounded-lg p-1 gs-text-muted hover:text-[var(--gs-text)] shrink-0"
            >
              <StudioIcon name="close" size="xs" />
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

      {/* 主体内容（侧栏独立滚动，内联/紧凑顺流排布） */}
      <div
        className={
          layout === "sidebar"
            ? "flex-1 min-h-0 overflow-y-auto overflow-x-hidden gs-scroll-pane px-3.5 py-3 flex flex-col gap-3.5"
            : "flex flex-col gap-3.5 min-w-0"
        }
      >
        {error && (
          <div className="gs-callout gs-callout-danger rounded-xl px-3 py-2 text-[11.5px] flex items-center justify-between gap-2">
            <span className="break-words">{error}</span>
            <button
              type="button"
              onClick={() => setError(null)}
              className="gs-icon-btn shrink-0 p-0.5"
            >
              <StudioIcon name="close" size="xs" />
            </button>
          </div>
        )}

        {/* 新建批注录入表单 */}
        <form
          onSubmit={handleNewFormSubmit}
          className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-3 flex flex-col gap-2.5 min-w-0"
        >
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
            rows={layout === "compact" ? 2 : 3}
            data-testid="report-annotation-input"
            value={newComment}
            onChange={(e) => setNewComment(e.target.value)}
            onKeyDown={handleTextareaKeyDown}
            placeholder="写下不满意的地方、修改意见或需延伸跟进的问题…（⌘/Ctrl + Enter 提交）"
            className="gs-input w-full rounded-xl border px-2.5 py-2 text-xs leading-relaxed resize-y"
          />

          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] gs-text-muted truncate">
              {pendingAnchor?.quoteText
                ? "已锚定划词片段"
                : pendingAnchor?.sectionLabel
                  ? "已锚定区块"
                  : "划词正文或点区块图标可精准定位"}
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

        {/* 批注条目清单 */}
        <div className="flex flex-col gap-2 min-w-0">
          {openAnnotations.length > 0 && (
            <div className="flex items-center justify-between gap-2 px-0.5 text-[11px] gs-text-muted">
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={allOpenSelected}
                  onChange={toggleSelectAllOpen}
                  className="h-3.5 w-3.5 accent-[var(--gs-accent)]"
                />
                <span>
                  全选待处理批注 ({selectedOpenIds.length}/{openAnnotations.length})
                </span>
              </label>
            </div>
          )}

          {loading && annotations.length === 0 ? (
            <div className="py-4 text-center text-xs gs-text-muted">
              正在加载批注记录…
            </div>
          ) : visibleAnnotations.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--gs-border)] px-3 py-5 text-center text-[11.5px] gs-text-muted">
              {annotations.length === 0
                ? "暂无批注。在报告正文划词、点击区块批注或直接在上方输入即可记录。"
                : "当前筛选下暂无批注。"}
            </div>
          ) : (
            <div className="flex flex-col gap-2 min-w-0">
              {visibleAnnotations.map((ann) => {
                const kindMeta = ANNOTATION_KIND_META[ann.kind];
                const statusMeta = ANNOTATION_STATUS_META[ann.status];
                const isSelected = selectedIds.has(ann.id);
                const isEditing = editingId === ann.id;
                const hasAnchor = Boolean(
                  ann.anchor.sectionLabel || ann.anchor.quoteText,
                );
                return (
                  <div
                    key={ann.id}
                    data-testid={`report-annotation-item-${ann.id}`}
                    data-selected={isSelected && ann.status === "open" ? "true" : "false"}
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
                            className="h-3.5 w-3.5 shrink-0 accent-[var(--gs-accent)]"
                          />
                        )}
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
                          {onLocateAnchor && ann.anchor.sectionKey && (
                            <button
                              type="button"
                              onClick={() => onLocateAnchor(ann.anchor)}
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

        {/* 一键经由总控转任务操作台 */}
        {(openAnnotations.length > 0 || convertFeedback) && (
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
        )}

        {/* 总控转任务与派生多工单状态追踪 */}
        {conversions.length > 0 && (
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
                  SPLIT_STRATEGY_OPTIONS.find(
                    (o) => o.key === conv.splitStrategy,
                  )?.label ?? conv.splitStrategy;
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
        )}
      </div>
    </div>
  );
}
