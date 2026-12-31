import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { parseFidelityMandate, type ChatQuote } from "@gamestudio/protocol";
import {
  api,
  type GateReport,
  type ReportAnnotation,
  type ReportAnnotationAnchor,
  type TaskReportDiffFileSummary,
  type TaskReportRecord,
  type TaskReportSource,
  type WorkerJob,
  type WorkerLiveActivity,
} from "../lib/api";
import {
  buildTaskReportCardQuote,
  buildTaskReportSelectionQuote,
  isEditableEventTarget,
} from "../lib/chat-quotes-ui";
import { mergeTaskDeliverables } from "../lib/inspector-focus";
import { extractHumanReadableMandate } from "../lib/mandate-sanitizer";
import type { MediaLightboxItem } from "../lib/media-viewer";
import { buildGamePreviewHref } from "../lib/plugins";
import {
  findQuoteRangeInContainer,
  findSectionElement,
} from "../lib/report-annotation-dom";
import { reconcileReportChangedFiles } from "../lib/report-diff-utils";
import { useOptionalRightDockActions } from "../lib/right-dock/context";
import { resolveMediaUrl } from "../lib/runtime";
import { preserveIfUnchanged } from "../lib/stable-refresh";
import {
  getClientTypedData,
  getReportTypeIcon,
  getTaskReportTypeSpec,
  resolveClientReportType,
  sanitizeReportMarkdown,
} from "../lib/task-report-presentation";
import { useScrollFeather } from "../lib/use-scroll-feather";
import { useTargetReportAnnotations } from "../lib/use-target-report-annotations";
import { formatLiveActivityHeadline } from "../lib/worker-stream-presenter";
import { FidelityMandateView } from "./FidelityMandateView";
import { StudioIcon } from "./icons";
import { MarkdownContent } from "./MarkdownContent";
import { MediaLightbox } from "./media";
import {
  QuoteContextMenu,
  copyTextSafely,
  useQuoteContextMenu,
  type QuoteContextMenuItem,
} from "./quotes";
import { ReportAnnotationsPanel } from "./ReportAnnotationsPanel";
import { ReportInlineAnnotationLayer } from "./ReportInlineAnnotationLayer";
import {
  ReportArchitectureDetails,
  ReportDecisionsList,
  ReportGateChecksDisclosure,
  ReportImplementationDetails,
  ReportOutcomeDetails,
  ReportTechChoicesList,
  ReportTypedHighlightSection,
  ReportVisualMediaGallery,
  hasArchitectureContent,
} from "./reports/UnifiedTaskReportSections";
import { TaskReportChangedFilesList } from "./TaskReportChangedFilesList";
import { EmbeddedScrollRegion } from "./ui/EmbeddedScrollRegion";

type DimensionKey =
  | "decisions"
  | "technicalChoices"
  | "architecture"
  | "implementation";

const SOURCE_META: Readonly<Record<TaskReportSource, { label: string }>> = {
  structured: { label: "结构化提交" },
  manual: { label: "人工修订" },
  synthesized: { label: "自动合成" },
};

export interface InspectorTaskReportBodyProps {
  projectId: string | null;
  taskId: string;
  job: WorkerJob | null;
  structuredReport: TaskReportRecord | null;
  loadingStructuredReport: boolean;
  liveActivity?: WorkerLiveActivity | null;
  diffFiles?: ReadonlyArray<TaskReportDiffFileSummary>;
  diffTotals?: { files: number; additions: number; deletions: number } | null;
  diffUnavailableReason?: string | null;
  loadingDiffFiles?: boolean;
  activeDiffFilePath?: string | null;
  onOpenFileDiff?: (file: TaskReportDiffFileSummary) => void;
  onOpenLiveSession?: () => void;
  onOpenFullTaskReport?: (taskId: string, projectId: string) => void;
  onOpenRelatedTaskReport?: (taskId: string) => void;
  onOpenKnowledgeDoc: (path: string) => void;
  onOpenCoordinatorChat?: () => void;
  onOpenWorkerSession?: (taskId: string) => void;
  onQuoteToChat?: (quote: ChatQuote) => void;
  onOpenPreview?: () => void;
  inRightDock?: boolean;
  onOpenImage?: (
    item: MediaLightboxItem,
    gallery: MediaLightboxItem[],
    idx: number,
  ) => void;
}

/**
 * 辅助面板紧凑密度报告渲染器（density="compact"）：
 * 共享 UnifiedTaskReportSections 单一权威核心；
 * - 改动文件清单全局仅在 Section 2B 挂载一次（彻底移除重复折叠条）；
 * - 严格零空壳占位与零原始 specMd 内部调度指令泄漏；
 * - 混合任务美术/视觉产出在首屏区域一等公民画廊呈现。
 */
export function InspectorTaskReportBody({
  projectId,
  taskId,
  job,
  structuredReport,
  loadingStructuredReport,
  liveActivity,
  diffFiles,
  diffTotals,
  diffUnavailableReason,
  loadingDiffFiles = false,
  activeDiffFilePath,
  onOpenFileDiff,
  onOpenLiveSession,
  onOpenFullTaskReport,
  onOpenRelatedTaskReport,
  onOpenKnowledgeDoc,
  onOpenCoordinatorChat,
  onOpenWorkerSession,
  onQuoteToChat,
  onOpenPreview,
  inRightDock = false,
  onOpenImage,
}: InspectorTaskReportBodyProps) {
  const rightDockActions = useOptionalRightDockActions();
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [annotationsExpanded, setAnnotationsExpanded] = useState(false);
  const [annotationRefreshNonce, setAnnotationRefreshNonce] = useState(0);
  const [hoveredAnnotationId, setHoveredAnnotationId] = useState<string | null>(
    null,
  );
  const [flashedAnnotationId, setFlashedAnnotationId] = useState<string | null>(
    null,
  );
  const [drawerFocusAnnotationId, setDrawerFocusAnnotationId] = useState<
    string | null
  >(null);
  const reportBodyRef = useRef<HTMLDivElement | null>(null);
  const {
    selectedCardId,
    clearSelection,
    contextMenu,
    openContextMenu,
    closeContextMenu,
  } = useQuoteContextMenu();
  const [selectedReportDocPath, setSelectedReportDocPath] = useState<
    string | null
  >(null);
  const [reportDocContent, setReportDocContent] = useState<string | null>(null);
  const [reportDocKind, setReportDocKind] = useState<
    "markdown" | "json" | "text" | null
  >(null);
  const [loadingReportDoc, setLoadingReportDoc] = useState(false);
  const [specExpanded, setSpecExpanded] = useState(false);
  const [expandedDims, setExpandedDims] = useState<
    Partial<Record<DimensionKey, boolean>>
  >({});
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  const mergedDeliverables = useMemo(
    () => mergeTaskDeliverables(job, structuredReport),
    [job, structuredReport],
  );

  const effectiveDiffFiles = useMemo(() => {
    if (diffFiles && diffFiles.length > 0) {
      return [...diffFiles];
    }
    return reconcileReportChangedFiles(
      structuredReport?.implementation.changedFiles ?? [],
      null,
    );
  }, [diffFiles, structuredReport]);

  const imageLightboxItems = useMemo<MediaLightboxItem[]>(
    () =>
      mergedDeliverables.imageDocs.map((img) => {
        const rawPath = img.rawUrl
          ? img.rawUrl
          : projectId
            ? `/api/projects/${encodeURIComponent(projectId)}/knowledge/raw?path=${encodeURIComponent(img.path)}`
            : img.path;
        return {
          id: `inspector-shot:${img.path}`,
          src: resolveMediaUrl(rawPath),
          alt: img.title || img.name,
          title: img.name,
          sourcePath: img.path,
          sourceLabel: "任务视觉产出",
          wikiPath: img.path,
        };
      }),
    [mergedDeliverables.imageDocs, projectId],
  );

  const effectiveReportDoc = useMemo(
    () =>
      mergedDeliverables.textDocs.find(
        (d) => d.path === selectedReportDocPath,
      ) ??
      mergedDeliverables.textDocs.find((d) => d.kind === "markdown") ??
      mergedDeliverables.textDocs[0] ??
      null,
    [mergedDeliverables.textDocs, selectedReportDocPath],
  );

  // Only include dimensions that actually hold narrative content (never duplicate changedFiles here)
  const populatedDimensions = useMemo<DimensionKey[]>(() => {
    if (!structuredReport) return [];
    const list: DimensionKey[] = [];
    if (structuredReport.decisions.length > 0) list.push("decisions");
    if (structuredReport.technicalChoices.length > 0) {
      list.push("technicalChoices");
    }
    if (hasArchitectureContent(structuredReport.architecture)) {
      list.push("architecture");
    }
    const impl = structuredReport.implementation;
    if (impl.approach.trim() || impl.steps.length > 0) {
      list.push("implementation");
    }
    return list;
  }, [structuredReport]);

  const annotationTarget = useMemo(
    () =>
      projectId && taskId
        ? {
            targetKind: "task_report" as const,
            targetKey: taskId,
            targetTitle: structuredReport?.title || job?.taskTitle || taskId,
            sourceTaskId: taskId,
          }
        : null,
    [projectId, taskId, structuredReport?.title, job?.taskTitle],
  );

  const annotationsController = useTargetReportAnnotations({
    projectId: projectId ?? "",
    target: annotationTarget,
    refreshTrigger: annotationRefreshNonce,
  });

  const openAnnotationCount = annotationsController.annotations.filter(
    (a) => a.status === "open",
  ).length;

  useEffect(() => {
    setSelectedReportDocPath(null);
    setSpecExpanded(false);
    setCopiedSummary(false);
    setExpandedDims({});
    setLightboxIdx(null);
    setAnnotationsExpanded(false);
    setDrawerFocusAnnotationId(null);
    setHoveredAnnotationId(null);
    setFlashedAnnotationId(null);
    clearSelection();
    closeContextMenu();
  }, [clearSelection, closeContextMenu, taskId]);

  useEffect(() => {
    if (populatedDimensions.length === 0) return;
    setExpandedDims((prev) => {
      if (Object.keys(prev).length > 0) return prev;
      return { [populatedDimensions[0]!]: true };
    });
  }, [populatedDimensions]);

  const loadedReportDocKeyRef = useRef<string | null>(null);
  const reportDocSeqRef = useRef(0);

  useEffect(() => {
    const docKey =
      projectId && effectiveReportDoc?.path
        ? `${projectId}::${effectiveReportDoc.path}`
        : null;
    if (!projectId || !effectiveReportDoc || !docKey) {
      loadedReportDocKeyRef.current = null;
      reportDocSeqRef.current += 1;
      setReportDocContent(null);
      setReportDocKind(null);
      setLoadingReportDoc(false);
      return;
    }
    const isSameDoc = loadedReportDocKeyRef.current === docKey;
    const reqSeq = ++reportDocSeqRef.current;
    let cancelled = false;
    if (!isSameDoc) {
      setLoadingReportDoc(true);
    }
    void api
      .getProjectKnowledgeFile(projectId, effectiveReportDoc.path)
      .then((res) => {
        if (!cancelled && reportDocSeqRef.current === reqSeq) {
          loadedReportDocKeyRef.current = docKey;
          setReportDocContent((prev) =>
            preserveIfUnchanged(prev, res.content),
          );
          setReportDocKind(
            res.item.kind === "markdown" || res.item.kind === "json"
              ? res.item.kind
              : "text",
          );
        }
      })
      .catch(() => {
        if (!cancelled && reportDocSeqRef.current === reqSeq && !isSameDoc) {
          setReportDocContent(null);
          setReportDocKind(null);
        }
      })
      .finally(() => {
        if (!cancelled && reportDocSeqRef.current === reqSeq) {
          setLoadingReportDoc(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, effectiveReportDoc?.path]);

  const { scrollRef: inlineDocScrollRef } = useScrollFeather<HTMLDivElement>();

  const effectiveSummary =
    structuredReport?.executiveSummary?.trim() ||
    job?.resultSummary?.trim() ||
    "";
  const effectiveGateReport: GateReport | null =
    structuredReport?.gateReport ?? job?.gateReport ?? null;

  const outcome = structuredReport?.outcome ?? null;
  const hasDocArtifacts =
    mergedDeliverables.wikiDocs.length > 0 ||
    mergedDeliverables.textDocs.length > 0;
  const totalDocArtifactsCount =
    mergedDeliverables.wikiDocs.length + mergedDeliverables.textDocs.length;

  const referencedDocs = job?.referencedDocs ?? [];
  const parsedJobSpec = useMemo(
    () => (job?.specMd ? parseFidelityMandate(job.specMd) : null),
    [job?.specMd],
  );
  const hasAnchoredVerbatim = Boolean(
    job?.producerVerbatim?.trim() || parsedJobSpec?.producerVerbatim,
  );
  const cleanedSpecText = useMemo(
    () =>
      extractHumanReadableMandate(job?.specMd, {
        excludeText: effectiveSummary || null,
      }),
    [effectiveSummary, job?.specMd],
  );
  const hasVisibleMandate = hasAnchoredVerbatim || Boolean(cleanedSpecText);
  const hasSpecSection = referencedDocs.length > 0 || hasVisibleMandate;

  const status = job?.status ?? structuredReport?.status ?? "done";
  const resolvedTypeInfo = useMemo(() => {
    if (structuredReport) {
      return resolveClientReportType(structuredReport);
    }
    return resolveClientReportType({
      reportType: undefined,
      reportTypeInferred: true,
      typedData: undefined,
      taskType: job?.taskType,
      roleLabel: job?.roleLabel ?? "开发",
      title: job?.taskTitle ?? taskId,
      processArtifacts: [],
    });
  }, [structuredReport, job, taskId]);
  const activeReportType = resolvedTypeInfo.reportType;
  const activeTypeSpec = getTaskReportTypeSpec(activeReportType);
  const activeTypeIcon = getReportTypeIcon(activeReportType);
  const typedData = useMemo(
    () => (structuredReport ? getClientTypedData(structuredReport) : {}),
    [structuredReport],
  );
  const isVisualFirstType =
    (activeReportType === "art_asset" || activeReportType === "ui_ux_craft") &&
    imageLightboxItems.length > 0;
  const isRunning =
    status === "running" ||
    status === "starting" ||
    status === "queued" ||
    status === "needs_input";
  const livePhaseHeadline = formatLiveActivityHeadline(
    liveActivity ?? job?.liveActivity,
  );

  const handleCopySummary = async () => {
    const text = effectiveSummary || structuredReport?.markdownContent || "";
    if (!text) return;
    try {
      await navigator.clipboard?.writeText(text);
      setCopiedSummary(true);
      setTimeout(() => setCopiedSummary(false), 1800);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const handleOpenImage = (idx: number) => {
    const item = imageLightboxItems[idx];
    if (!item) return;
    if (onOpenImage) {
      onOpenImage(item, imageLightboxItems, idx);
      return;
    }
    setLightboxIdx(idx);
  };

  const toggleDimension = (key: DimensionKey) => {
    setExpandedDims((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleOpenReportContextMenu = (
    e: ReactMouseEvent<HTMLElement>,
    cardId?: string,
  ) => {
    if (isEditableEventTarget(e.target)) return;
    const sel = typeof window !== "undefined" ? window.getSelection() : null;
    if (sel && !sel.isCollapsed && sel.toString().trim().length >= 2) {
      return;
    }
    if (!onQuoteToChat && !effectiveSummary) return;
    e.preventDefault();
    e.stopPropagation();
    const reportTitle = structuredReport?.title || job?.taskTitle || taskId;
    const items: QuoteContextMenuItem[] = [
      ...(onQuoteToChat
        ? [
            {
              id: "quote",
              label: "引用此报告到总控对话",
              icon: "quote" as const,
              onSelect: () =>
                onQuoteToChat(
                  buildTaskReportCardQuote({
                    taskId,
                    title: reportTitle,
                    roleLabel: structuredReport?.roleLabel || job?.roleLabel,
                    summary: effectiveSummary,
                    projectId,
                  }),
                ),
            },
          ]
        : []),
      {
        id: "copy",
        label: effectiveSummary ? "复制核心结论" : "复制报告标题",
        icon: "copy" as const,
        dividerBefore: Boolean(onQuoteToChat),
        onSelect: () => void copyTextSafely(effectiveSummary || reportTitle),
      },
    ];
    openContextMenu(e.clientX, e.clientY, items, {
      ...(cardId ? { cardId } : {}),
      headerLabel: `任务报告 · ${reportTitle}`,
    });
  };

  const handleLocateAnnotation = (ann: ReportAnnotation) => {
    const container = reportBodyRef.current;
    if (!container) return;
    let scrolled = false;
    if (ann.anchor.quoteText) {
      const range = findQuoteRangeInContainer(container, ann.anchor);
      if (range) {
        const el =
          range.startContainer.nodeType === Node.ELEMENT_NODE
            ? (range.startContainer as HTMLElement)
            : range.startContainer.parentElement;
        if (el) {
          el.scrollIntoView?.({ behavior: "smooth", block: "center" });
          scrolled = true;
        }
      }
    }
    if (!scrolled && ann.anchor.sectionKey) {
      const secEl = findSectionElement(container, ann.anchor.sectionKey);
      secEl?.scrollIntoView?.({ behavior: "smooth", block: "center" });
    }
    setFlashedAnnotationId(ann.id);
    setTimeout(() => {
      setFlashedAnnotationId((cur) => (cur === ann.id ? null : cur));
    }, 1600);
  };

  const handleQuoteSelectionFromLayer = (anchor: ReportAnnotationAnchor) => {
    if (!onQuoteToChat) return;
    const reportTitle = structuredReport?.title || job?.taskTitle || taskId;
    onQuoteToChat(
      buildTaskReportSelectionQuote({
        taskId,
        reportTitle,
        quoteText: anchor.quoteText ?? "",
        sectionKey: anchor.sectionKey,
        sectionLabel: anchor.sectionLabel,
        prefixText: anchor.prefixText,
        suffixText: anchor.suffixText,
        projectId,
      }),
    );
  };

  return (
    <div
      ref={reportBodyRef}
      data-testid="drawer-task-report-view"
      onContextMenu={(e) => handleOpenReportContextMenu(e)}
      className="gs-report-annotation-scope relative gs-stack-section min-w-0"
    >
      {/* ============ 1. 核心结论与达成效果 ============ */}
      <section
        data-testid="drawer-report-summary-section"
        data-annotation-section-key="executiveSummary"
        data-annotation-section-label="核心结论与验收"
        data-card-selected={
          selectedCardId === `drawer-report:${taskId}` ? "true" : "false"
        }
        onContextMenu={(e) =>
          handleOpenReportContextMenu(e, `drawer-report:${taskId}`)
        }
        className={`gs-doc-surface space-y-3 rounded-xl ${
          selectedCardId === `drawer-report:${taskId}`
            ? "gs-quote-card-selected"
            : ""
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 min-w-0 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
            <span className="font-medium text-[var(--foreground,var(--gs-text-strong))]">
              核心结论与验收
            </span>
            {structuredReport && (
              <>
                <span aria-hidden="true" className="opacity-50">·</span>
                <span
                  data-testid="drawer-report-type-badge"
                  className="inline-flex items-center gap-1"
                >
                  <StudioIcon name={activeTypeIcon} size="xs" />
                  <span>{activeTypeSpec.shortLabel}</span>
                </span>
                <span aria-hidden="true" className="hidden sm:inline opacity-50">·</span>
                <span className="hidden sm:inline">
                  {SOURCE_META[structuredReport.source].label}
                </span>
                <span aria-hidden="true" className="hidden sm:inline opacity-50">·</span>
                <span className="hidden sm:inline font-mono text-[11px] tabular-nums whitespace-nowrap">
                  完整度 {structuredReport.completeness.score}/
                  {structuredReport.completeness.total}
                </span>
              </>
            )}
            {loadingStructuredReport && !structuredReport && (
              <StudioIcon name="loader" size="xs" spin tone="muted" />
            )}
          </div>

          {!inRightDock && (
            <div className="flex items-center gap-1 shrink-0">
              {effectiveSummary && (
                <button
                  type="button"
                  onClick={() => void handleCopySummary()}
                  className="gs-btn-ghost inline-flex h-[24px] items-center gap-1 rounded-[6px] border-0 px-2 text-[11px] font-medium"
                >
                  <StudioIcon
                    name={copiedSummary ? "check" : "copy"}
                    size="xs"
                  />
                  <span>{copiedSummary ? "已复制" : "复制"}</span>
                </button>
              )}
              {projectId && onOpenFullTaskReport && (
                <button
                  type="button"
                  data-testid="drawer-open-full-task-report"
                  onClick={() => onOpenFullTaskReport(taskId, projectId)}
                  className="gs-btn-ghost inline-flex h-[24px] items-center gap-1 rounded-[6px] border-0 px-2 text-[11px] font-medium"
                >
                  <StudioIcon name="external-link" size="xs" />
                  <span>完整报告</span>
                </button>
              )}
            </div>
          )}
        </div>

        {job?.lastError && (
          <div className="border-t border-[var(--border,var(--gs-hairline))] pt-2 py-1 text-[12px] leading-[1.6] text-[var(--destructive,var(--gs-danger))]">
            {job.lastError}
          </div>
        )}

        {isRunning && (
          <div className="border-t border-[var(--border,var(--gs-hairline))] pt-2 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-medium text-[var(--gs-text)]">
                <StudioIcon name="loader" size="xs" spin />
                <span>{livePhaseHeadline ?? "任务正在实时执行中"}</span>
              </span>
              {(liveActivity?.toolCallCount ?? job?.liveActivity?.toolCallCount ?? 0) > 0 && (
                <span className="font-mono text-[11px] gs-text-muted">
                  已调用 {liveActivity?.toolCallCount ?? job?.liveActivity?.toolCallCount} 次工具
                </span>
              )}
            </div>
            {onOpenLiveSession && (
              <button
                type="button"
                data-testid="report-jump-live-worker-chat"
                onClick={onOpenLiveSession}
                className="gs-btn-primary inline-flex h-[28px] items-center gap-1.5 rounded-[7px] px-2.5 text-[12px] font-semibold"
              >
                <StudioIcon name="message" size="xs" />
                <span>进入实时会话</span>
              </button>
            )}
          </div>
        )}

        {effectiveSummary ? (
          <div className="border-b border-[var(--border,var(--gs-border))] pb-3 pt-0.5">
            <MarkdownContent
              content={sanitizeReportMarkdown(
                effectiveSummary,
                structuredReport?.title || job?.taskTitle,
              )}
              className="gs-report-dock-prose"
              context={{ surface: "report", projectId, onOpenKnowledgeDoc }}
            />
          </div>
        ) : null}

        {outcome && (
          <ReportOutcomeDetails
            outcome={outcome}
            reportTitle={structuredReport?.title || job?.taskTitle}
            projectId={projectId}
            density="compact"
            excludeSummaryText={effectiveSummary}
            includeGateChecks={false}
            onOpenKnowledgeDoc={onOpenKnowledgeDoc}
          />
        )}
      </section>

      {/* ============ 1.2 类型专属首屏高亮（共享核心） ============ */}
      <ReportTypedHighlightSection
        reportType={activeReportType}
        typedData={typedData}
        imageLightboxItems={imageLightboxItems}
        activeTypeIcon={activeTypeIcon}
        onOpenImage={handleOpenImage}
      />

      {/* ============ 1.25 混合任务视觉与美术产出画廊置顶 ============ */}
      {imageLightboxItems.length > 0 && !isVisualFirstType && (
        <section
          data-testid="inspector-mixed-media-gallery"
          className="gs-doc-section"
        >
          <ReportVisualMediaGallery
            imageLightboxItems={imageLightboxItems}
            titleLabel="视觉产出与截图"
            density="compact"
            buttonTestIdPrefix="inspector-visual-shot-"
            onOpenImage={handleOpenImage}
          />
        </section>
      )}

      {/* ============ 1.3 快速评论批注与一键转总控任务 ============ */}
      {projectId && (
        <section
          data-testid="drawer-report-annotations-section"
          className="gs-doc-section space-y-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              data-testid="inspector-annotations-toggle"
              aria-expanded={annotationsExpanded}
              onClick={() => setAnnotationsExpanded((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--gs-text-strong)] hover:text-[var(--gs-text)]"
            >
              <StudioIcon
                name="chevron-right"
                size="sm"
                className="gs-chevron"
                data-open={annotationsExpanded ? "true" : "false"}
              />
              <span>报告批注与转任务</span>
              {openAnnotationCount > 0 && (
                <span className="font-mono text-[11px] font-semibold text-[var(--warning,var(--gs-warning))] tabular-nums">
                  {openAnnotationCount}
                </span>
              )}
            </button>
          </div>

          {annotationsExpanded && (
            <ReportAnnotationsPanel
              projectId={projectId}
              targetKind="task_report"
              targetKey={taskId}
              targetTitle={
                structuredReport?.title || job?.taskTitle || taskId
              }
              sourceTaskId={taskId}
              layout="compact"
              controller={annotationsController}
              hoveredAnnotationId={hoveredAnnotationId}
              onHoverAnnotation={setHoveredAnnotationId}
              focusAnnotationId={drawerFocusAnnotationId}
              onLocateAnnotation={handleLocateAnnotation}
              onOpenCoordinatorChat={onOpenCoordinatorChat}
              onOpenTaskReport={
                onOpenRelatedTaskReport ??
                (onOpenFullTaskReport
                  ? (tid) => onOpenFullTaskReport(tid, projectId)
                  : undefined)
              }
              onOpenWorkerSession={onOpenWorkerSession}
              onAnnotationsChanged={() =>
                setAnnotationRefreshNonce((n) => n + 1)
              }
            />
          )}
        </section>
      )}

      {/* ============ 1.5 轻量任务契约与边界保护 ============ */}
      {job?.sprintContract && (
        <section
          data-testid="drawer-sprint-contract-card"
          className="gs-doc-section space-y-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--gs-text-strong)]">
              <StudioIcon name="layers" size="sm" tone="muted" />
              <span>执行契约与边界（Sprint Contract）</span>
            </span>
            <span className="text-[11px] font-mono gs-text-muted">
              {job.sprintContract.lane}
            </span>
          </div>
          {job.sprintContract.goals.length > 0 && (
            <div className="text-[12px] space-y-0.5">
              <div className="gs-text-muted text-[11px]">目标</div>
              <ul className="list-disc pl-4 space-y-0.5 text-[var(--gs-text)]">
                {job.sprintContract.goals.map((g, idx) => (
                  <li key={idx}>{g}</li>
                ))}
              </ul>
            </div>
          )}
          {job.sprintContract.nonGoalsAndProtectedInvariants.length > 0 && (
            <div className="text-[12px] space-y-0.5">
              <div className="gs-text-muted text-[11px]">保护不变量（Non-Goals）</div>
              <ul className="list-disc pl-4 space-y-0.5 gs-text-secondary">
                {job.sprintContract.nonGoalsAndProtectedInvariants.map((n, idx) => (
                  <li key={idx}>{n}</li>
                ))}
              </ul>
            </div>
          )}
          {job.sprintContract.protectedPaths.length > 0 && (
            <div className="text-[11px] space-y-0.5">
              <div className="gs-text-muted text-[11px]">受保护路径（只读锁定）</div>
              <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 font-mono">
                {job.sprintContract.protectedPaths.map((p) => (
                  <span key={p} className="text-[11px] gs-text-secondary break-all">
                    {p}
                  </span>
                ))}
              </div>
            </div>
          )}
          {job.sprintContract.acceptanceCriteria.length > 0 && (
            <div className="text-[12px] space-y-0.5">
              <div className="gs-text-muted text-[11px]">验收准则</div>
              <ul className="list-disc pl-4 space-y-0.5 gs-text-secondary">
                {job.sprintContract.acceptanceCriteria.map((c, idx) => (
                  <li key={idx}>{c}</li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* ============ 2. 0-Token 确定性门禁校验（共享核心） ============ */}
      <ReportGateChecksDisclosure
        gateReport={effectiveGateReport}
        density="compact"
        testId="drawer-gate-report-card"
      />

      {/* ============ 2B. 单一改动文件清单（点击查看 Diff） ============ */}
      {effectiveDiffFiles.length > 0 && (
        <section
          data-testid="drawer-report-changed-files-section"
          className="gs-doc-section"
        >
          <TaskReportChangedFilesList
            compact
            files={effectiveDiffFiles}
            activeFilePath={activeDiffFilePath}
            loading={loadingDiffFiles}
            totals={diffTotals}
            unavailableReason={diffUnavailableReason}
            resetKey={taskId}
            onSelectFile={(file) => onOpenFileDiff?.(file)}
          />
        </section>
      )}

      {/* ============ 3. 结构化报告维度（共享核心，按需折叠，无空壳与重复文件列表） ============ */}
      {structuredReport && populatedDimensions.length > 0 && (
        <section
          data-testid="drawer-structured-report-dimensions"
          className="gs-doc-section overflow-hidden divide-y divide-[var(--gs-hairline)]"
        >
          {populatedDimensions.includes("decisions") && (
            <div>
              <button
                type="button"
                aria-expanded={Boolean(expandedDims.decisions)}
                onClick={() => toggleDimension("decisions")}
                className="gs-inspector-dim-trigger"
              >
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--gs-text-strong)]">
                  <StudioIcon name="shield-check" size="sm" tone="muted" />
                  <span>关键决策</span>
                  <span className="font-mono text-[11px] font-normal tabular-nums gs-text-muted">
                    {structuredReport.decisions.length}
                  </span>
                </span>
                <StudioIcon
                  name="chevron-right"
                  size="sm"
                  tone="muted"
                  className="gs-chevron"
                  data-open={expandedDims.decisions ? "true" : "false"}
                />
              </button>
              <div className="gs-collapse" data-open={expandedDims.decisions ? "true" : "false"}>
                <div className="gs-collapse-inner">
                  <div className="px-2 pb-3">
                    <ReportDecisionsList
                      decisions={structuredReport.decisions}
                      density="compact"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {populatedDimensions.includes("technicalChoices") && (
            <div>
              <button
                type="button"
                aria-expanded={Boolean(expandedDims.technicalChoices)}
                onClick={() => toggleDimension("technicalChoices")}
                className="gs-inspector-dim-trigger"
              >
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--gs-text-strong)]">
                  <StudioIcon name="cpu" size="sm" tone="muted" />
                  <span>技术方案与选型</span>
                  <span className="font-mono text-[11px] font-normal tabular-nums gs-text-muted">
                    {structuredReport.technicalChoices.length}
                  </span>
                </span>
                <StudioIcon
                  name="chevron-right"
                  size="sm"
                  tone="muted"
                  className="gs-chevron"
                  data-open={expandedDims.technicalChoices ? "true" : "false"}
                />
              </button>
              <div className="gs-collapse" data-open={expandedDims.technicalChoices ? "true" : "false"}>
                <div className="gs-collapse-inner">
                  <div className="px-2 pb-3">
                    <ReportTechChoicesList
                      technicalChoices={structuredReport.technicalChoices}
                      density="compact"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {populatedDimensions.includes("architecture") && (
            <div>
              <button
                type="button"
                aria-expanded={Boolean(expandedDims.architecture)}
                onClick={() => toggleDimension("architecture")}
                className="gs-inspector-dim-trigger"
              >
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--gs-text-strong)]">
                  <StudioIcon name="layers" size="sm" tone="muted" />
                  <span>整体架构设计</span>
                  {structuredReport.architecture.modules.length > 0 && (
                    <span className="font-mono text-[11px] font-normal tabular-nums gs-text-muted">
                      {structuredReport.architecture.modules.length} 模块
                    </span>
                  )}
                </span>
                <StudioIcon
                  name="chevron-right"
                  size="sm"
                  tone="muted"
                  className="gs-chevron"
                  data-open={expandedDims.architecture ? "true" : "false"}
                />
              </button>
              <div className="gs-collapse" data-open={expandedDims.architecture ? "true" : "false"}>
                <div className="gs-collapse-inner">
                  <div className="px-2 pb-3">
                    <ReportArchitectureDetails
                      architecture={structuredReport.architecture}
                      reportTitle={structuredReport.title}
                      projectId={projectId}
                      density="compact"
                      onOpenKnowledgeDoc={onOpenKnowledgeDoc}
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {populatedDimensions.includes("implementation") && (
            <div>
              <button
                type="button"
                aria-expanded={Boolean(expandedDims.implementation)}
                onClick={() => toggleDimension("implementation")}
                className="gs-inspector-dim-trigger"
              >
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--gs-text-strong)]">
                  <StudioIcon name="git-branch" size="sm" tone="muted" />
                  <span>实施方案</span>
                </span>
                <StudioIcon
                  name="chevron-right"
                  size="sm"
                  tone="muted"
                  className="gs-chevron"
                  data-open={expandedDims.implementation ? "true" : "false"}
                />
              </button>
              <div className="gs-collapse" data-open={expandedDims.implementation ? "true" : "false"}>
                <div className="gs-collapse-inner">
                  <div className="px-2 pb-3">
                    <ReportImplementationDetails
                      implementation={structuredReport.implementation}
                      reportTitle={structuredReport.title}
                      projectId={projectId}
                      density="compact"
                      onOpenKnowledgeDoc={onOpenKnowledgeDoc}
                    />
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {/* ============ 4. 本任务交付文档与 Wiki ============ */}
      {hasDocArtifacts && (
        <section className="gs-doc-section space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--gs-text-strong)]">
              <StudioIcon name="book-open" size="sm" tone="secondary" />
              <span>本任务交付文档 ({totalDocArtifactsCount})</span>
            </div>
            {effectiveReportDoc && (
              <button
                type="button"
                onClick={() => onOpenKnowledgeDoc(effectiveReportDoc.path)}
                className="gs-btn-ghost inline-flex h-[28px] items-center gap-1 rounded-[6px] border-0 px-2 text-[12px] font-medium"
              >
                <StudioIcon name="external-link" size="xs" />
                <span>在 Wiki 中打开</span>
              </button>
            )}
          </div>

          {mergedDeliverables.wikiDocs.length > 0 && (
            <div className="space-y-1">
              <div className="text-[11px] font-medium gs-text-muted">
                同步固化的 Wiki 文档
              </div>
              <div className="flex flex-col gap-0.5 min-w-0">
                {mergedDeliverables.wikiDocs.map((doc) => (
                  <button
                    key={doc.path}
                    type="button"
                    title={doc.path}
                    onClick={() => onOpenKnowledgeDoc(doc.path)}
                    className="gs-btn-ghost inline-flex h-[28px] max-w-full min-w-0 items-center gap-1.5 rounded-[6px] border-0 px-2 text-left text-[12px]"
                  >
                    <StudioIcon name="book-open" size="xs" tone="muted" className="shrink-0" />
                    <span className="min-w-0 truncate font-mono">{doc.path}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {mergedDeliverables.textDocs.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex flex-col gap-0.5 min-w-0">
                {mergedDeliverables.textDocs.map((doc) => {
                  const activeDoc = effectiveReportDoc?.path === doc.path;
                  return (
                    <button
                      key={doc.path}
                      type="button"
                      title={doc.path}
                      data-active={activeDoc ? "true" : "false"}
                      onClick={() => setSelectedReportDocPath(doc.path)}
                      className={`inline-flex h-[28px] max-w-full min-w-0 items-center gap-1.5 rounded-[6px] border-0 px-2 text-left text-[12px] transition ${
                        activeDoc
                          ? "bg-[var(--surface-selected,var(--gs-surface-active))] text-[var(--foreground,var(--gs-text-strong))]"
                          : "bg-transparent text-[var(--muted-foreground,var(--gs-text-secondary))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
                      }`}
                    >
                      <StudioIcon name="file-text" size="xs" className="shrink-0" />
                      <span className="min-w-0 truncate font-mono">{doc.path}</span>
                    </button>
                  );
                })}
              </div>

              {effectiveReportDoc && (
                <div
                  data-testid="drawer-inline-report-content"
                  className="border-t border-[var(--gs-hairline)] pt-2"
                >
                  <div className="flex items-center justify-between gap-2 min-w-0 py-1 text-[11px] font-mono gs-text-muted">
                    <span className="truncate">{effectiveReportDoc.path}</span>
                    <span className="uppercase shrink-0">
                      {reportDocKind ?? effectiveReportDoc.kind}
                    </span>
                  </div>
                  <EmbeddedScrollRegion
                    axes="vertical"
                    maxHeightClassName="max-h-80"
                    viewportRef={inlineDocScrollRef}
                    ariaLabel="报告详情正文"
                    viewportClassName="pt-2"
                  >
                    {loadingReportDoc ? (
                      <div className="flex items-center gap-2 text-xs gs-text-muted py-4 justify-center">
                        <StudioIcon name="loader" size="sm" spin />
                        <span>加载文档正文中…</span>
                      </div>
                    ) : reportDocKind === "markdown" ? (
                      <MarkdownContent
                        content={sanitizeReportMarkdown(
                          reportDocContent ?? "",
                          effectiveReportDoc.title || effectiveReportDoc.name,
                        )}
                        className="gs-report-dock-prose"
                        context={{
                          surface: "report",
                          projectId,
                          docPath: effectiveReportDoc.path,
                          onOpenKnowledgeDoc,
                        }}
                      />
                    ) : (
                      <pre className="font-mono text-[11px] whitespace-pre-wrap break-words [overflow-wrap:anywhere] leading-relaxed text-[var(--gs-text-secondary)]">
                        {reportDocContent ?? ""}
                      </pre>
                    )}
                  </EmbeddedScrollRegion>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* ============ 5. 参考依据与去噪后任务书（绝不泄漏原始 specMd 提示词） ============ */}
      {hasSpecSection && (
        <section
          data-testid="drawer-task-spec-section"
          className="gs-doc-section space-y-2.5"
        >
          <div className="text-xs font-semibold text-[var(--gs-text-strong)]">
            参考依据与任务书 ({referencedDocs.length})
          </div>
          {referencedDocs.length > 0 && (
            <div className="flex flex-col gap-0.5 min-w-0">
              {referencedDocs.map((doc) => (
                <button
                  key={doc.path}
                  type="button"
                  title={doc.path}
                  onClick={() => onOpenKnowledgeDoc(doc.path)}
                  className="gs-btn-ghost inline-flex h-[28px] max-w-full min-w-0 items-center gap-1.5 rounded-[6px] border-0 px-2 text-left text-[12px]"
                >
                  <StudioIcon name="book-open" size="xs" tone="muted" className="shrink-0" />
                  <span className="min-w-0 truncate font-mono">{doc.path}</span>
                </button>
              ))}
            </div>
          )}

          {hasVisibleMandate && job?.specMd && (
            <>
              <button
                type="button"
                aria-expanded={specExpanded}
                onClick={() => setSpecExpanded((v) => !v)}
                className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--gs-text-secondary)] hover:text-[var(--gs-text)] transition pt-0.5"
              >
                <StudioIcon
                  name="chevron-right"
                  size="sm"
                  className="gs-chevron"
                  data-open={specExpanded ? "true" : "false"}
                />
                <span>派单任务书</span>
                {hasAnchoredVerbatim && (
                  <span className="text-[11px] font-normal text-[var(--muted-foreground,var(--gs-text-muted))]">
                    原话已锚定
                  </span>
                )}
              </button>

              <div
                className="gs-collapse"
                data-open={specExpanded ? "true" : "false"}
              >
                <div className="gs-collapse-inner">
                  {specExpanded && (
                    <EmbeddedScrollRegion
                      axes="vertical"
                      maxHeightClassName="max-h-72"
                      ariaLabel="派单任务书"
                      className="mt-2"
                    >
                      <FidelityMandateView
                        rawText={job.specMd}
                        producerVerbatim={job.producerVerbatim}
                        coordinatorSummary={job.coordinatorSummary}
                        mandateFidelity={job.mandateFidelity}
                        variant="inspector"
                        projectId={projectId}
                        excludeText={effectiveSummary || null}
                      />
                    </EmbeddedScrollRegion>
                  )}
                </div>
              </div>
            </>
          )}
        </section>
      )}

      {projectId && job?.previewUrl && (
        <div
          data-testid="report-footer-preview-bar"
          className="gs-doc-section flex items-center justify-end pt-2"
        >
          <a
            href={buildGamePreviewHref(projectId)}
            data-testid="report-footer-preview-link"
            data-right-dock-preview-link="true"
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
                return;
              }
              e.preventDefault();
              const href = buildGamePreviewHref(projectId);
              if (rightDockActions?.openExternalLink?.(href, "report")) {
                return;
              }
              onOpenPreview?.();
            }}
            className="gs-btn-ghost inline-flex h-[28px] items-center gap-1.5 rounded-[7px] border-0 px-2.5 text-[12px] font-medium transition"
          >
            <StudioIcon name="gamepad" size="xs" />
            <span>试玩预览</span>
            <StudioIcon name="arrow-up-right" size="xs" />
          </a>
        </div>
      )}

      <MediaLightbox
        testId="inspector-image-lightbox"
        open={lightboxIdx !== null && imageLightboxItems.length > 0}
        items={imageLightboxItems}
        index={lightboxIdx ?? 0}
        onIndexChange={(next) => setLightboxIdx(next)}
        onClose={() => setLightboxIdx(null)}
        extraActions={(item) =>
          item.wikiPath ? (
            <button
              type="button"
              onClick={() => {
                const targetPath = item.wikiPath!;
                setLightboxIdx(null);
                onOpenKnowledgeDoc(targetPath);
              }}
              className="gs-btn-ghost inline-flex h-[28px] items-center gap-1 rounded-[6px] border-0 px-2 text-[11px] font-medium"
            >
              <StudioIcon name="external-link" size="xs" />
              <span>在 Wiki 中查看</span>
            </button>
          ) : null
        }
      />

      {projectId && (
        <ReportInlineAnnotationLayer
          key={`inspector:${projectId}:${taskId}`}
          containerRef={reportBodyRef}
          active={Boolean(projectId && (structuredReport || job))}
          controller={annotationsController}
          hoveredAnnotationId={hoveredAnnotationId}
          flashedAnnotationId={flashedAnnotationId}
          onHoverAnnotation={setHoveredAnnotationId}
          onRequestConvertInDrawer={(annId) => {
            setDrawerFocusAnnotationId(annId);
            setAnnotationsExpanded(true);
          }}
          onQuoteSelection={
            onQuoteToChat ? handleQuoteSelectionFromLayer : undefined
          }
          quoteActionLabel="引用"
          convertActionLabel="转总控"
          suppressedToolbar={Boolean(contextMenu?.open)}
        />
      )}

      <QuoteContextMenu
        open={Boolean(contextMenu?.open)}
        x={contextMenu?.x ?? 0}
        y={contextMenu?.y ?? 0}
        headerLabel={contextMenu?.headerLabel}
        items={contextMenu?.items ?? []}
        onClose={() => {
          closeContextMenu();
          clearSelection();
        }}
      />
    </div>
  );
}
