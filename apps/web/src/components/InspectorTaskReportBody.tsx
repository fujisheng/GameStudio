import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { parseFidelityMandate, type ChatQuote } from "@gamestudio/protocol";
import { FidelityMandateView } from "./FidelityMandateView";
import { EmbeddedScrollRegion } from "./ui/EmbeddedScrollRegion";
import { StudioIcon } from "./icons";
import {
  api,
  type GateReport,
  type ReportAnnotation,
  type ReportAnnotationAnchor,
  type TaskReportDiffFileSummary,
  type TaskReportRecord,
  type TaskReportSource,
  type WorkerJob,
} from "../lib/api";
import { reconcileReportChangedFiles } from "../lib/report-diff-utils";
import { formatLiveActivityHeadline } from "../lib/worker-stream-presenter";
import { mergeTaskDeliverables } from "../lib/inspector-focus";
import {
  getClientTypedData,
  getQaVerdictBorderColor,
  getQaVerdictMeta,
  getQaVerdictTextClass,
  getReportDimensionLabel,
  getReportTypeIcon,
  getTaskReportTypeSpec,
  parseReportMetricParts,
  resolveClientReportType,
  sanitizeReportMarkdown,
} from "../lib/task-report-presentation";
import type { MediaLightboxItem } from "../lib/media-viewer";
import { resolveMediaUrl } from "../lib/runtime";
import { buildGamePreviewHref } from "../lib/plugins";
import { useOptionalRightDockActions } from "../lib/right-dock/context";
import { InlineMediaThumbnail, MediaLightbox } from "./media";
import { MarkdownContent } from "./MarkdownContent";
import { TaskReportChangedFilesList } from "./TaskReportChangedFilesList";
import { useScrollFeather } from "../lib/use-scroll-feather";
import type { WorkerLiveActivity } from "../lib/api";
import { ReportAnnotationsPanel } from "./ReportAnnotationsPanel";
import { ReportInlineAnnotationLayer } from "./ReportInlineAnnotationLayer";
import {
  findQuoteRangeInContainer,
  findSectionElement,
} from "../lib/report-annotation-dom";
import { useTargetReportAnnotations } from "../lib/use-target-report-annotations";
import {
  QuoteContextMenu,
  copyTextSafely,
  useQuoteContextMenu,
  type QuoteContextMenuItem,
} from "./quotes";
import {
  buildTaskReportCardQuote,
  buildTaskReportSelectionQuote,
  isEditableEventTarget,
} from "../lib/chat-quotes-ui";
import { preserveIfUnchanged } from "../lib/stable-refresh";

type DimensionKey =
  | "decisions"
  | "technicalChoices"
  | "architecture"
  | "implementation";

const SOURCE_META: Readonly<
  Record<TaskReportSource, { label: string; badgeClass: string }>
> = {
  structured: {
    label: "结构化提交",
    badgeClass: "gs-badge gs-badge-neutral",
  },
  manual: {
    label: "人工修订",
    badgeClass: "gs-badge gs-badge-neutral",
  },
  synthesized: {
    label: "自动合成",
    badgeClass: "gs-badge gs-badge-neutral",
  },
};

const OWNER_LABEL_MAP: Readonly<Record<string, string>> = {
  producer: "制作人拍板",
  worker: "Worker 自主",
  constraint: "硬约束锁定",
  team: "团队共识",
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
  const [implFilesExpanded, setImplFilesExpanded] = useState(false);
  const implFilesPanelId = useId();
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

  const populatedDimensions = useMemo<DimensionKey[]>(() => {
    if (!structuredReport) return [];
    const list: DimensionKey[] = [];
    if (structuredReport.decisions.length > 0) list.push("decisions");
    if (structuredReport.technicalChoices.length > 0) {
      list.push("technicalChoices");
    }
    const arch = structuredReport.architecture;
    if (
      arch.overview.trim() ||
      arch.modules.length > 0 ||
      arch.dataFlow.trim() ||
      arch.boundaries.length > 0
    ) {
      list.push("architecture");
    }
    const impl = structuredReport.implementation;
    if (
      impl.approach.trim() ||
      impl.steps.length > 0 ||
      impl.changedFiles.length > 0
    ) {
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

  // Reset local disclosure state when switching tasks
  useEffect(() => {
    setSelectedReportDocPath(null);
    setSpecExpanded(false);
    setCopiedSummary(false);
    setExpandedDims({});
    setImplFilesExpanded(false);
    setLightboxIdx(null);
    setAnnotationsExpanded(false);
    setDrawerFocusAnnotationId(null);
    setHoveredAnnotationId(null);
    setFlashedAnnotationId(null);
    clearSelection();
    closeContextMenu();
  }, [clearSelection, closeContextMenu, taskId]);

  // Smart default: auto-open the first populated structured dimension once report loads
  useEffect(() => {
    if (populatedDimensions.length === 0) return;
    setExpandedDims((prev) => {
      if (Object.keys(prev).length > 0) return prev;
      return { [populatedDimensions[0]!]: true };
    });
  }, [populatedDimensions]);

  const loadedReportDocKeyRef = useRef<string | null>(null);
  const reportDocSeqRef = useRef(0);

  // Load inline preview for selected deliverable doc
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
  const gateChecks = effectiveGateReport?.checks ?? [];
  const passedGateCount = gateChecks.filter((c) => c.ok).length;

  const outcome = structuredReport?.outcome ?? null;
  const hasDistinctAchieved = Boolean(
    outcome?.achieved?.trim() &&
      outcome.achieved.trim() !== effectiveSummary.trim(),
  );
  const hasOutcomeDetails = Boolean(
    hasDistinctAchieved ||
      (outcome?.metrics.length ?? 0) > 0 ||
      outcome?.verification?.trim() ||
      (outcome?.risksOrFollowups.length ?? 0) > 0,
  );

  const hasArtifacts =
    mergedDeliverables.wikiDocs.length > 0 ||
    mergedDeliverables.textDocs.length > 0 ||
    mergedDeliverables.imageDocs.length > 0;
  const totalArtifactsCount =
    mergedDeliverables.wikiDocs.length +
    mergedDeliverables.textDocs.length +
    mergedDeliverables.imageDocs.length;

  const referencedDocs = job?.referencedDocs ?? [];
  const parsedJobSpec = useMemo(
    () => (job?.specMd ? parseFidelityMandate(job.specMd) : null),
    [job?.specMd],
  );
  const hasAnchoredVerbatim = Boolean(
    job?.producerVerbatim?.trim() || parsedJobSpec?.producerVerbatim,
  );
  const hasSpecSection = referencedDocs.length > 0 || Boolean(job?.specMd?.trim());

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
  const hasTypedHighlight = (() => {
    if (activeReportType === "art_asset") {
      return isVisualFirstType || Boolean(structuredReport && typedData.artAudio?.creativeDirection);
    }
    if (activeReportType === "ui_ux_craft") {
      return isVisualFirstType || Boolean(structuredReport && typedData.uiUx?.visualDirection);
    }
    if (!structuredReport) return false;
    if (activeReportType === "bugfix_investigation") {
      return Boolean(typedData.bugfix?.rootCause || typedData.bugfix?.fixStrategy);
    }
    if (activeReportType === "qa_verification") {
      return Boolean(typedData.qa);
    }
    if (activeReportType === "research_evaluation") {
      return Boolean(
        typedData.research?.recommendation ||
          (typedData.research?.optionsComparison.length ?? 0) > 0,
      );
    }
    if (activeReportType === "game_design") {
      return Boolean(
        typedData.design?.coreMechanics ||
          (typedData.design?.designGoals.length ?? 0) > 0 ||
          (typedData.design?.requirementStates.length ?? 0) > 0,
      );
    }
    if (activeReportType === "release_ops") {
      return Boolean(typedData.releaseOps?.releaseScope || typedData.releaseOps?.rollbackPlan);
    }
    return false;
  })();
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
      {/* ============ 1. 核心结论与达成效果（最高优先级） ============ */}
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
          <div className="gs-v3-compare-bar py-1 text-[12px] leading-[1.6] text-[var(--destructive,var(--gs-danger))]">
            {job.lastError}
          </div>
        )}

        {isRunning && (
          <div className="gs-doc-entry space-y-2 py-1">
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
            {!effectiveSummary && (
              <p className="text-[12px] gs-text-muted leading-relaxed">
                任务完成后自动汇总五维结论；可在实时会话查看输出。
              </p>
            )}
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
          <div className="gs-report-lead">
            <MarkdownContent
              content={sanitizeReportMarkdown(
                effectiveSummary,
                structuredReport?.title || job?.taskTitle,
              )}
              className="gs-report-dock-prose"
              context={{ surface: "report", projectId, onOpenKnowledgeDoc }}
            />
          </div>
        ) : !isRunning ? (
          <p className="text-xs gs-text-muted leading-relaxed">
            暂无执行汇报正文。
          </p>
        ) : null}

        {/* 达成效果、量化指标、验收证据与遗留风险 */}
        {hasOutcomeDetails && outcome && (
          <div className="space-y-3 pt-2.5 border-t border-[var(--border,var(--gs-hairline))]">
            {hasDistinctAchieved && (
              <div className="space-y-1">
                <div className="text-[11px] font-medium gs-text-muted">
                  达成效果
                </div>
                <MarkdownContent
                  content={sanitizeReportMarkdown(
                    outcome.achieved,
                    structuredReport?.title || job?.taskTitle,
                  )}
                  className="gs-report-dock-prose"
                  context={{ surface: "report", projectId, onOpenKnowledgeDoc }}
                />
              </div>
            )}

            {outcome.metrics.length > 0 && (
              <div className="gs-report-metric-strip">
                {outcome.metrics.map((metric, idx) => {
                  const parts = parseReportMetricParts(metric);
                  return parts ? (
                    <div key={idx} className="flex flex-col gap-0.5 min-w-0">
                      <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                        {parts.label}
                      </span>
                      <div className="flex flex-wrap items-baseline gap-1.5 tabular-nums">
                        <span className="text-[15px] leading-[20px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                          {parts.value}
                        </span>
                        {parts.delta && (
                          <span className="text-[11px] gs-text-muted">
                            {parts.delta}
                          </span>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div
                      key={idx}
                      className="text-[12px] font-medium text-[var(--foreground,var(--gs-text))] tabular-nums break-words"
                    >
                      {metric}
                    </div>
                  );
                })}
              </div>
            )}

            {outcome.verification?.trim() && (
              <div className="gs-doc-entry space-y-1 py-0.5">
                <div className="inline-flex items-center gap-1 text-[11px] font-medium gs-text-muted">
                  <StudioIcon name="shield-check" size="xs" tone="muted" />
                  <span>验收证据</span>
                </div>
                <MarkdownContent
                  content={sanitizeReportMarkdown(
                    outcome.verification,
                    structuredReport?.title || job?.taskTitle,
                  )}
                  className="gs-report-dock-prose"
                  context={{ surface: "report", projectId, onOpenKnowledgeDoc }}
                />
              </div>
            )}

            {outcome.risksOrFollowups.length > 0 && (
              <div className="gs-v3-compare-bar py-1 space-y-1 text-[12px]">
                <div className="font-semibold text-[var(--warning,var(--gs-warning))]">
                  遗留风险 / 后续关注
                </div>
                <ul className="list-disc pl-4 space-y-0.5 leading-[1.6] gs-text-secondary">
                  {outcome.risksOrFollowups.map((risk, idx) => (
                    <li key={idx}>{risk}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>

      {/* ============ 1.2 类型专属首屏高亮（按任务类型直达核心看点） ============ */}
      {hasTypedHighlight && (
          <section
            data-testid="drawer-typed-highlight"
            style={
              activeReportType === "qa_verification" && typedData.qa
                ? { borderLeftColor: getQaVerdictBorderColor(typedData.qa.verdict) }
                : undefined
            }
            className="gs-v3-compare-bar-accent space-y-2 py-0.5"
          >
            {(activeReportType === "art_asset" || activeReportType === "ui_ux_craft") && (
              <>
                <div className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[var(--gs-text-strong)]">
                  <StudioIcon name={activeTypeIcon} size="xs" tone="muted" />
                  <span>
                    {activeReportType === "art_asset" ? "视听方向与成品预览" : "视觉方向与交互效果"}
                  </span>
                </div>
                {(typedData.artAudio?.creativeDirection || typedData.uiUx?.visualDirection) && (
                  <p className="text-[12px] text-[var(--gs-text)] leading-[1.6] break-words [overflow-wrap:anywhere]">
                    {typedData.artAudio?.creativeDirection || typedData.uiUx?.visualDirection}
                  </p>
                )}
                {isVisualFirstType && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {imageLightboxItems.map((imgItem, idx) => (
                      <InlineMediaThumbnail
                        key={imgItem.id}
                        item={imgItem}
                        variant="grid"
                        buttonTestId={`inspector-visual-shot-${imgItem.sourcePath ?? imgItem.id}`}
                        onOpen={() => handleOpenImage(idx)}
                      />
                    ))}
                  </div>
                )}
              </>
            )}

            {activeReportType === "bugfix_investigation" && typedData.bugfix && (
              <>
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--gs-text-strong)]">
                  <StudioIcon name="wrench" size="sm" tone="muted" />
                  <span>根因与修复诊断</span>
                </div>
                {typedData.bugfix.rootCause && (
                  <div className="text-[12px] text-[var(--gs-text)] leading-relaxed break-words [overflow-wrap:anywhere]">
                    <span className="font-semibold text-[var(--gs-text-strong)]">根因：</span>
                    {typedData.bugfix.rootCause}
                  </div>
                )}
                {typedData.bugfix.fixStrategy && (
                  <div className="text-[12px] gs-text-secondary leading-relaxed break-words [overflow-wrap:anywhere]">
                    <span className="font-semibold text-[var(--gs-text-strong)]">修复：</span>
                    {typedData.bugfix.fixStrategy}
                  </div>
                )}
              </>
            )}

            {activeReportType === "qa_verification" && typedData.qa && (() => {
              const qMeta = getQaVerdictMeta(typedData.qa.verdict);
              return (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[var(--gs-text-strong)]">
                      <StudioIcon name={qMeta.icon} size="xs" tone="muted" />
                      <span>QA 质量门禁结论</span>
                    </span>
                    <span className={`text-[12px] font-semibold ${getQaVerdictTextClass(typedData.qa.verdict)}`}>
                      {qMeta.label}
                    </span>
                  </div>
                  {typedData.qa.testScope && (
                    <p className="text-[12px] text-[var(--gs-text)] break-words">
                      {typedData.qa.testScope}
                    </p>
                  )}
                  {typedData.qa.defects.length > 0 && (
                    <div className="text-[11px] gs-text-muted">
                      缺陷总数 {typedData.qa.defects.length} 项
                    </div>
                  )}
                </>
              );
            })()}

            {activeReportType === "research_evaluation" && typedData.research && (
              <>
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--gs-text-strong)]">
                  <StudioIcon name="search-check" size="sm" tone="muted" />
                  <span>推荐结论</span>
                </div>
                {typedData.research.recommendation && (
                  <p className="text-[12px] text-[var(--gs-text)] leading-relaxed break-words">
                    {typedData.research.recommendation}
                  </p>
                )}
                {typedData.research.optionsComparison.length > 0 && (
                  <div className="text-[11px] gs-text-muted">
                    已横向对比 {typedData.research.optionsComparison.length} 个候选方案
                  </div>
                )}
              </>
            )}

            {activeReportType === "game_design" && typedData.design && (
              <>
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--gs-text-strong)]">
                  <StudioIcon name="lightbulb" size="sm" tone="muted" />
                  <span>策划核心与需求锁定</span>
                </div>
                {typedData.design.designGoals[0] && (
                  <p className="text-[12px] text-[var(--gs-text)] break-words">
                    {typedData.design.designGoals[0]}
                  </p>
                )}
                {typedData.design.requirementStates.length > 0 && (
                  <div className="text-[11px] gs-text-muted">
                    已锁定 {typedData.design.requirementStates.filter((r) => r.state === "locked").length} / 共 {typedData.design.requirementStates.length} 项需求
                  </div>
                )}
              </>
            )}

            {activeReportType === "release_ops" && typedData.releaseOps && (
              <>
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--gs-text-strong)]">
                  <StudioIcon name="rocket" size="sm" tone="muted" />
                  <span>发布范围与回滚预案</span>
                </div>
                {typedData.releaseOps.releaseScope && (
                  <p className="text-[12px] text-[var(--gs-text)] break-words">
                    {typedData.releaseOps.releaseScope}
                  </p>
                )}
                {typedData.releaseOps.rollbackPlan && (
                  <p className="text-[11px] gs-text-muted break-words">
                    回滚：{typedData.releaseOps.rollbackPlan}
                  </p>
                )}
              </>
            )}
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

      {/* ============ 1.5 轻量任务契约与边界保护（Sprint Contract） ============ */}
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
                  <span
                    key={p}
                    className="text-[11px] gs-text-secondary break-all"
                  >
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

      {/* ============ 2. 0-Token 确定性门禁校验 ============ */}
      {gateChecks.length > 0 && effectiveGateReport && (
        <section data-testid="drawer-gate-report-card">
          <details
            className="gs-report-disclosure"
            open={effectiveGateReport.status === "failed"}
          >
            <summary>
              <span className="inline-flex items-center gap-1.5 min-w-0">
                <StudioIcon
                  name={effectiveGateReport.status === "failed" ? "alert-triangle" : "shield-check"}
                  size="xs"
                  tone={effectiveGateReport.status === "failed" ? "danger" : "success"}
                />
                <span className="text-[var(--foreground,var(--gs-text-strong))]">确定性门禁校验</span>
                <span
                  className={`font-mono text-[11px] tabular-nums ${
                    effectiveGateReport.status === "failed"
                      ? "text-[var(--destructive,var(--gs-danger))]"
                      : "text-[var(--success,var(--gs-success))]"
                  }`}
                >
                  {passedGateCount}/{gateChecks.length} 通过
                </span>
              </span>
              <StudioIcon name="chevron-right" size="xs" className="gs-disclosure-chevron shrink-0" />
            </summary>
            <div className="gs-report-disclosure-body divide-y divide-[var(--border,var(--gs-hairline))]">
              {gateChecks.map((chk) => (
                <div
                  key={chk.name}
                  className="flex flex-wrap items-start justify-between gap-2 sm:gap-3 py-2 first:pt-1 last:pb-1 text-[12px] min-w-0"
                >
                  <span className="inline-flex items-center gap-2 font-mono text-[var(--gs-text)] min-w-0">
                    <StudioIcon
                      name={chk.ok ? "check-circle" : "alert-triangle"}
                      size="xs"
                      tone={chk.ok ? "success" : "danger"}
                    />
                    <span className="truncate">{chk.name}</span>
                  </span>
                  <span
                    className={`min-w-0 max-w-[55%] break-words [overflow-wrap:anywhere] text-right ${
                      chk.ok
                        ? "gs-text-muted"
                        : chk.severity === "hard"
                          ? "gs-status-text-danger font-medium"
                          : "gs-status-text-warning font-medium"
                    }`}
                  >
                    {chk.detail}
                  </span>
                </div>
              ))}
            </div>
          </details>
        </section>
      )}

      {/* ============ 2B. 改动文件（点击查看代码 Diff） ============ */}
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

      {/* ============ 3. 五维结构化报告维度（按需折叠，零噪音） ============ */}
      {structuredReport && populatedDimensions.length > 0 && (
        <section
          data-testid="drawer-structured-report-dimensions"
          className="gs-doc-section overflow-hidden divide-y divide-[var(--gs-hairline)]"
        >
          {/* 关键决策 */}
          {structuredReport.decisions.length > 0 && (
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
              <div
                className="gs-collapse"
                data-open={expandedDims.decisions ? "true" : "false"}
              >
                <div className="gs-collapse-inner">
                  <div className="gs-doc-entry-list px-2 pb-3 space-y-2.5">
                    {structuredReport.decisions.map((d, idx) => (
                      <div key={idx} className="gs-doc-entry py-0.5 space-y-1 min-w-0">
                        <div className="flex flex-wrap items-baseline justify-between gap-1.5 min-w-0">
                          <span className="min-w-0 max-w-full text-[13px] font-semibold text-[var(--gs-text)] break-words [overflow-wrap:anywhere]">
                            {d.title}
                          </span>
                          <span className="shrink-0 text-[11px] gs-text-muted">
                            {OWNER_LABEL_MAP[d.owner] ?? d.owner}
                          </span>
                        </div>
                        <p className="text-[12px] text-[var(--gs-text)] leading-relaxed break-words [overflow-wrap:anywhere]">
                          {d.decision}
                        </p>
                        {d.rationale && (
                          <p className="text-[11px] gs-text-muted leading-relaxed break-words [overflow-wrap:anywhere]">
                            依据：{d.rationale}
                          </p>
                        )}
                        {d.alternatives.length > 0 && (
                          <p className="text-[11px] gs-text-muted">
                            未采纳备选：{d.alternatives.join("；")}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 技术方案与选型 */}
          {structuredReport.technicalChoices.length > 0 && (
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
              <div
                className="gs-collapse"
                data-open={expandedDims.technicalChoices ? "true" : "false"}
              >
                <div className="gs-collapse-inner">
                  <div className="gs-doc-entry-list px-2 pb-3 space-y-2.5">
                    {structuredReport.technicalChoices.map((tc, idx) => (
                      <div key={idx} className="gs-doc-entry py-0.5 space-y-1 min-w-0">
                        <div className="flex flex-wrap items-baseline justify-between gap-1.5 min-w-0">
                          <span className="min-w-0 max-w-full text-[13px] font-semibold text-[var(--gs-text)] break-words [overflow-wrap:anywhere]">
                            {tc.topic}
                          </span>
                        </div>
                        <p className="text-[12px] font-medium text-[var(--gs-text)] break-words [overflow-wrap:anywhere]">
                          {tc.chosen}
                        </p>
                        {tc.rationale && (
                          <p className="text-[11px] gs-text-secondary leading-relaxed break-words [overflow-wrap:anywhere]">
                            选型理由：{tc.rationale}
                          </p>
                        )}
                        {tc.alternatives.length > 0 && (
                          <p className="text-[11px] gs-text-muted">
                            备选对比：{tc.alternatives.join(" / ")}
                          </p>
                        )}
                        {tc.tradeoffs && (
                          <p className="text-[11px] gs-text-muted">
                            权衡取舍：{tc.tradeoffs}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 整体架构设计 */}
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
              <div
                className="gs-collapse"
                data-open={expandedDims.architecture ? "true" : "false"}
              >
                <div className="gs-collapse-inner">
                  <div className="px-2 pb-3 space-y-2 text-[12px]">
                    {structuredReport.architecture.overview && (
                      <MarkdownContent
                        content={sanitizeReportMarkdown(
                          structuredReport.architecture.overview,
                          structuredReport.title,
                        )}
                        className="gs-report-dock-prose"
                        context={{ surface: "report", projectId, onOpenKnowledgeDoc }}
                      />
                    )}
                    {structuredReport.architecture.dataFlow && (
                      <div className="gs-doc-entry py-0.5 font-mono text-[11px] text-[var(--gs-text-secondary)] break-words">
                        数据流：{structuredReport.architecture.dataFlow}
                      </div>
                    )}
                    {structuredReport.architecture.modules.length > 0 && (
                      <div className="space-y-2">
                        {structuredReport.architecture.modules.map((mod, idx) => (
                          <div
                            key={idx}
                            className="gs-doc-entry py-0.5 space-y-0.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-1 min-w-0">
                              <span className="min-w-0 max-w-full font-semibold text-[var(--gs-text)] break-words [overflow-wrap:anywhere]">
                                {mod.name}
                              </span>
                              {mod.paths.length > 0 && (
                                <span className="font-mono text-[11px] gs-text-muted truncate max-w-full">
                                  {mod.paths.join(", ")}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] gs-text-secondary leading-relaxed">
                              {mod.responsibility}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                    {structuredReport.architecture.boundaries.length > 0 && (
                      <ul className="list-disc pl-4 space-y-0.5 text-[11px] gs-text-muted leading-relaxed">
                        {structuredReport.architecture.boundaries.map(
                          (b, idx) => (
                            <li key={idx}>{b}</li>
                          ),
                        )}
                      </ul>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 实施方案 */}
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
                  {structuredReport.implementation.changedFiles.length > 0 && (
                    <span className="font-mono text-[11px] font-normal tabular-nums gs-text-muted">
                      {structuredReport.implementation.changedFiles.length} 文件
                    </span>
                  )}
                </span>
                <StudioIcon
                  name="chevron-right"
                  size="sm"
                  tone="muted"
                  className="gs-chevron"
                  data-open={expandedDims.implementation ? "true" : "false"}
                />
              </button>
              <div
                className="gs-collapse"
                data-open={expandedDims.implementation ? "true" : "false"}
              >
                <div className="gs-collapse-inner">
                  <div className="px-2 pb-3 space-y-2 text-[12px]">
                    {structuredReport.implementation.approach && (
                      <MarkdownContent
                        content={sanitizeReportMarkdown(
                          structuredReport.implementation.approach,
                          structuredReport.title,
                        )}
                        className="gs-report-dock-prose"
                        context={{ surface: "report", projectId, onOpenKnowledgeDoc }}
                      />
                    )}
                    {structuredReport.implementation.steps.length > 0 && (
                      <ol className="list-decimal pl-4 space-y-1 text-[var(--gs-text-secondary)] leading-relaxed">
                        {structuredReport.implementation.steps.map(
                          (step, idx) => (
                            <li key={idx}>{step}</li>
                          ),
                        )}
                      </ol>
                    )}
                    {structuredReport.implementation.changedFiles.length > 0 && (
                      <div className="flex flex-col gap-1.5 pt-0.5">
                        <button
                          type="button"
                          data-testid="inspector-impl-changed-files-toggle"
                          aria-expanded={implFilesExpanded}
                          aria-controls={implFilesPanelId}
                          data-open={implFilesExpanded ? "true" : "false"}
                          onClick={() => setImplFilesExpanded((v) => !v)}
                          className="gs-changed-files-toggle py-1.5 px-2.5"
                        >
                          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--gs-text-strong)]">
                            <StudioIcon
                              name="file-code"
                              size="xs"
                              tone="muted"
                              className="shrink-0"
                            />
                            <span>
                              改动文件 (
                              {structuredReport.implementation.changedFiles.length}
                              )
                            </span>
                          </span>
                          <span className="inline-flex items-center gap-1.5 shrink-0">
                            <span className="text-[11px] font-medium gs-text-muted">
                              {implFilesExpanded ? "折叠" : "展开"}
                            </span>
                            <StudioIcon
                              name="chevron-right"
                              size="xs"
                              tone="muted"
                              className="gs-chevron shrink-0"
                              data-open={implFilesExpanded ? "true" : "false"}
                            />
                          </span>
                        </button>
                        {implFilesExpanded && (
                          <div
                            id={implFilesPanelId}
                            data-testid="inspector-impl-changed-files-panel"
                            className="flex flex-col gap-0.5 pt-0.5"
                          >
                            {structuredReport.implementation.changedFiles.map(
                              (filePath) => (
                                <button
                                  key={filePath}
                                  type="button"
                                  onClick={() => {
                                    const matched =
                                      effectiveDiffFiles.find(
                                        (f) => f.path === filePath,
                                      ) ??
                                      ({
                                        path: filePath,
                                        status: "modified",
                                        additions: 0,
                                        deletions: 0,
                                        isBinary: false,
                                        isImage: false,
                                        inReport: true,
                                        inGit: false,
                                      } satisfies TaskReportDiffFileSummary);
                                    onOpenFileDiff?.(matched);
                                  }}
                                  title={`点击查看 ${filePath} 的 Diff`}
                                  className="gs-v2-changed-file-row"
                                >
                                  <StudioIcon
                                    name="file-code"
                                    size="xs"
                                    tone="muted"
                                    className="shrink-0"
                                  />
                                  <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-[var(--foreground,var(--gs-text))]">
                                    {filePath}
                                  </span>
                                </button>
                              ),
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 缺失维度轻提示 */}
          {structuredReport.completeness.missingSections.length > 0 &&
            projectId &&
            onOpenFullTaskReport && (
              <div className="flex items-center justify-between gap-2 bg-[var(--gs-inspector-band-bg)] px-3.5 py-2 text-[11px] gs-text-muted">
                <span className="truncate">
                  待补充：
                  {structuredReport.completeness.missingSections
                    .map((s) => getReportDimensionLabel(activeReportType, s))
                    .join("、")}
                </span>
                <button
                  type="button"
                  onClick={() => onOpenFullTaskReport(taskId, projectId)}
                  className="shrink-0 font-medium text-[var(--gs-text)] hover:underline"
                >
                  补充维度
                </button>
              </div>
            )}
        </section>
      )}

      {/* ============ 4. 本任务交付文档与产出 ============ */}
      {hasArtifacts && (
        <section className="gs-doc-section space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--gs-text-strong)]">
              <StudioIcon name="book-open" size="sm" tone="secondary" />
              <span>本任务交付与产出 ({totalArtifactsCount})</span>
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

          {imageLightboxItems.length > 0 && !isVisualFirstType && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-medium gs-text-muted">
                <StudioIcon name="image" size="sm" />
                <span>视觉产出与截图 ({imageLightboxItems.length})</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {imageLightboxItems.map((imgItem, idx) => (
                  <InlineMediaThumbnail
                    key={imgItem.id}
                    item={imgItem}
                    variant="grid"
                    buttonTestId={`inspector-visual-shot-${imgItem.sourcePath ?? imgItem.id}`}
                    onOpen={() => handleOpenImage(idx)}
                  />
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* ============ 5. 参考依据与可折叠任务书（低权重收口） ============ */}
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

          {job?.specMd?.trim() && (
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
                  <span className="rounded border border-[var(--gs-hairline)] bg-[var(--gs-surface-subtle)] px-1.5 py-0.5 text-[11px] font-normal text-[var(--gs-text-muted)]">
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
                      className="gs-doc-entry mt-2"
                    >
                      <FidelityMandateView
                        rawText={job.specMd}
                        producerVerbatim={job.producerVerbatim}
                        coordinatorSummary={job.coordinatorSummary}
                        mandateFidelity={job.mandateFidelity}
                        variant="inspector"
                        projectId={projectId}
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
              className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium"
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
