import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { isExplorePlanConverted, type ChatQuote, type ExplorePlan } from "@gamestudio/protocol";
import { StudioIcon } from "./icons";
import { StatusSignalIndicator } from "./ui/StatusSignalIndicator";
import { EmbeddedScrollRegion } from "./ui/EmbeddedScrollRegion";
import { EmptyState } from "./ui/EmptyState";
import { ErrorState } from "./ui/ErrorState";
import "../styles/v3/pages.css";
import "../styles/v3/reports-wiki-v2.css";
import { resolveWorkerJobSignal } from "../lib/status-signals";
import {
  api,
  ApiError,
  type ExcludedKnowledgeCandidate,
  type KnowledgeExclusionReason,
  type ProjectTaskReportsResponse,
  type ReportAnnotation,
  type ReportAnnotationCountEntry,
  type TaskReportDiffFileSummary,
  type TaskReportDiffFilesResponse,
  type TaskReportRecord,
  type TaskReportSource,
  type TaskReportType,
  type UpsertTaskReportInput,
} from "../lib/api";
import {
  createCoalescedRefresher,
  preserveIfUnchanged,
  type CoalescedRefresher,
} from "../lib/stable-refresh";
import {
  makeAnnotationCountKey,
  useIsLgDesktop,
} from "../lib/report-annotations-ui";
import {
  findQuoteRangeInContainer,
  findSectionElement,
} from "../lib/report-annotation-dom";
import {
  useTargetReportAnnotations,
  type ReportAnnotationTargetDescriptor,
} from "../lib/use-target-report-annotations";
import { ReportAnnotationsPanel } from "./ReportAnnotationsPanel";
import { ReportInlineAnnotationLayer } from "./ReportInlineAnnotationLayer";
import { useOptionalRightDockActions } from "../lib/right-dock";
import type { ExplorePlanExpandedTicketSummary } from "./ExplorePlanPanel";
import { lazyWithRetry } from "../lib/lazy-with-retry";

const LazyExplorePlanPanel = lazyWithRetry(() =>
  import("./ExplorePlanPanel").then((m) => ({ default: m.ExplorePlanPanel })),
);
import {
  QuoteContextMenu,
  copyTextSafely,
  useQuoteContextMenu,
  type QuoteContextMenuItem,
} from "./quotes";
import {
  buildTaskReportCardQuote,
  buildTaskReportSelectionQuote,
  buildWikiDocCardQuote,
  buildWikiDocSelectionQuote,
  isEditableEventTarget,
  shouldIgnoreCardSelectClick,
} from "../lib/chat-quotes-ui";
import { reconcileReportChangedFiles } from "../lib/report-diff-utils";
import { AudioMediaCard, VideoMediaCard } from "../lib/markdown-plugins";
import { isImagePath, type MediaLightboxItem } from "../lib/media-viewer";
import { resolveMediaUrl } from "../lib/runtime";
import * as studioStore from "../lib/store";
import { useStudio } from "../lib/store";
import { useBackOverlay } from "../lib/back-overlay-registry";
import { computeTaskReportsSignature } from "../lib/sidebar-unread";
import {
  formatRelativeReportTime,
  formatReportShortRef,
  getReportDimensionLabel,
  getReportTypeIcon,
  getTaskReportTypeSpec,
  resolveClientReportType,
  sanitizeReportMarkdown,
  stripMarkdownForPreview,
} from "../lib/task-report-presentation";
import { InlineMediaThumbnail, MediaLightbox } from "./media";
import { MarkdownContent } from "./MarkdownContent";
import { TaskReportTypedBody } from "./TaskReportTypedBody";
const LazyTaskReportTypedEditor = lazyWithRetry(() =>
  import("./TaskReportTypedEditor").then((m) => ({
    default: m.TaskReportTypedEditor,
  })),
);
import { ReportsFilterPopover, type ReportsSortKey } from "./ReportsFilterPopover";
import { RightDockUtilityCluster } from "./right-dock";
import { Col2RestoreTrigger } from "./v3/shell/Col2DomainHost";
import {
  bumpDocsDataVersion,
  resetDocsReportFilters,
  setDocsReportSortBy,
  setDocsReportSourceFilter,
  setDocsReportStatusFilter,
  setDocsReportTypeFilter,
  setDocsSearchQuery,
  syncDocsReportTargetFromCol3,
  useDocsCol2State,
} from "../lib/v3/docs-col2-store";
import { Button } from "./ui/Button";
import { IconActionButton } from "./ui/IconActionButton";
import { Menu, type MenuItem } from "./ui/Menu";
import { StudioHelpTip } from "./ui/StudioHelpTip";
import { MobileActionOverflowMenu } from "./ui/MobileActionOverflowMenu";
import { UI_HELP_COPY } from "../lib/ui-help-copy";
import { useScrollFeather } from "../lib/use-scroll-feather";
import {
  getCachedReportAnnotationCounts,
  getCachedTaskReports,
  setCachedReportAnnotationCounts,
  setCachedTaskReports,
} from "../lib/view-cache";

interface ProjectTaskReportsViewProps {
  projectId: string;
  projectName: string;
}

type StatusFilterKey = "all" | "done" | "active" | "attention";
type SourceFilterKey = "all" | TaskReportSource;
type ReportTypeFilterKey = "all" | TaskReportType;
type ActivePaneTarget =
  | { kind: "rollup" }
  | { kind: "task"; taskId: string }
  | { kind: "legacy_artifact"; path: string }
  | { kind: "creative_plan"; planId: string };

const STATUS_SHORT_LABELS: Readonly<Record<StatusFilterKey, string>> = {
  all: "全部状态",
  done: "已完成",
  active: "进行中",
  attention: "待关注",
};

const SOURCE_SHORT_LABELS: Readonly<Record<SourceFilterKey, string>> = {
  all: "全部来源",
  structured: "结构化",
  manual: "人工修订",
  synthesized: "自动合成",
};

const SORT_LABELS: Readonly<Record<ReportsSortKey, string>> = {
  updated_desc: "最近更新 ↓",
  updated_asc: "最早更新 ↑",
  completeness_desc: "完整度 ↓",
};

const SORT_CYCLE_ORDER: ReadonlyArray<ReportsSortKey> = [
  "updated_desc",
  "updated_asc",
  "completeness_desc",
];

const SOURCE_META: Readonly<
  Record<TaskReportSource, { label: string }>
> = {
  structured: {
    label: "结构化提交",
  },
  manual: {
    label: "人工修订",
  },
  synthesized: {
    label: "自动合成",
  },
};

function getRollupQaBadgeTextClass(label: string): string {
  if (/拦截|退回|hard\s*fail|失败/i.test(label)) {
    return "text-[var(--destructive,var(--gs-danger))]";
  }
  if (/有条件|警告|p1|待处理/i.test(label)) {
    return "text-[var(--warning,var(--gs-warning))]";
  }
  if (/通过|已修复|达标/i.test(label)) {
    return "text-[var(--success,var(--gs-success))]";
  }
  return "text-[var(--muted-foreground,var(--gs-text-muted))]";
}

const EXCLUSION_REASON_LABELS: Readonly<
  Record<KnowledgeExclusionReason, string>
> = {
  excluded_directory: "过程目录",
  task_report_pattern: "任务报告",
  process_artifact_pattern: "过程产物",
  explicit_frontmatter: "显式排除",
  non_core_asset: "过程截图",
  legacy_unstandardized: "老旧未规范",
};

const OWNER_LABEL_MAP: Readonly<Record<string, string>> = {
  producer: "制作人拍板",
  worker: "Worker 自主",
  constraint: "硬约束锁定",
  team: "团队共识",
};

function getStatusMeta(
  status: string,
  unreadCompletion = false,
): {
  label: string;
  badgeClass: string;
  dotClass: string;
  signal: ReturnType<typeof resolveWorkerJobSignal>;
} {
  const signal = resolveWorkerJobSignal(status, { unreadCompletion });
  return {
    label: signal.label,
    badgeClass: signal.badgeClass,
    dotClass: signal.dotClass,
    signal,
  };
}

function formatDurationMs(ms: number | null): string {
  if (ms === null || ms < 0) return "";
  const sec = Math.round(ms / 1000);
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min >= 60) {
    const h = Math.floor(min / 60);
    const remM = min % 60;
    return remM > 0 ? `${h}h ${remM}m` : `${h}h`;
  }
  const rem = sec % 60;
  return rem > 0 ? `${min}m ${rem}s` : `${min}m`;
}

function formatTaskReportsError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  const trimmed = raw.trim();
  if (!trimmed) return "加载任务报告失败，请稍后重试。";
  if (/string must contain at most|too_big|zod|validation/i.test(trimmed)) {
    return "部分历史任务报告格式超出校验限制，已触发容错保护，请点击重试或刷新服务端。";
  }
  if (/failed to fetch|networkerror|load failed/i.test(trimmed)) {
    return "无法连接控制面服务端，请检查服务是否在线后重试。";
  }
  if (/^[\x00-\x7F]+$/.test(trimmed)) {
    return "加载任务报告时服务返回异常，请稍后重试。";
  }
  return trimmed;
}

export function ProjectTaskReportsView({
  projectId,
  projectName,
}: ProjectTaskReportsViewProps) {
  const {
    selectedTaskReportId,
    setSelectedTaskReportId,
    selectedCreativePlanId,
    setSelectedCreativePlanId,
    creativeReportsNavNonce,
    reportsMobilePane,
    setReportsMobilePane,
    reportsNavNonce,
    enterMobileSubPane,
    exitMobileSubPane,
    openKnowledgeDoc,
    openRightDockPane,
    openExecutionDrawer,
    openReportFileDiff,
    executionDrawerOpen,
    selectedExecutionJobId,
    selectedExecutionDiffFilePath,
    openWorkerLiveSession,
    openProjectView,
    dispatchVersionByProject,
    reportProjectSubviewSignals,
    reportCompletedJobsSnapshot,
    isCompletedJobUnread,
    markCompletedJobSeen,
    stageQuoteToProjectChat,
  } = useStudio();

  const dispatchVersion = dispatchVersionByProject[projectId] ?? 0;
  const activeProjectIdRef = useRef(projectId);
  activeProjectIdRef.current = projectId;
  const selectedTaskReportIdRef = useRef(selectedTaskReportId);
  selectedTaskReportIdRef.current = selectedTaskReportId;

  const initialCachedReports = getCachedTaskReports(projectId);
  const [data, setData] = useState<ProjectTaskReportsResponse | null>(
    () => initialCachedReports,
  );
  const dataRef = useRef<ProjectTaskReportsResponse | null>(null);
  dataRef.current = data;
  const loadedReportsProjectRef = useRef<string | null>(
    initialCachedReports ? projectId : null,
  );
  const reportsReqSeqRef = useRef(0);
  const countsReqSeqRef = useRef(0);
  const [loading, setLoading] = useState(false);
  const [lastSelectedDiffFile, setLastSelectedDiffFile] = useState<{
    taskId: string;
    filePath: string;
  } | null>(null);

  useEffect(() => {
    setLastSelectedDiffFile(null);
  }, [projectId]);
  const [error, setError] = useState<string | null>(null);

  const docsState = useDocsCol2State(projectId);
  const isLgDesktop = useIsLgDesktop();
  const statusFilter: StatusFilterKey = docsState.reportStatusFilter;
  const sourceFilter: SourceFilterKey = docsState.reportSourceFilter;
  const reportTypeFilter: ReportTypeFilterKey = docsState.reportTypeFilter;
  const sortBy: ReportsSortKey = docsState.reportSortBy;
  const query = docsState.searchQuery;
  const setStatusFilter = useCallback(
    (next: StatusFilterKey) => setDocsReportStatusFilter(projectId, next),
    [projectId],
  );
  const setSourceFilter = useCallback(
    (next: SourceFilterKey) => setDocsReportSourceFilter(projectId, next),
    [projectId],
  );
  const setReportTypeFilter = useCallback(
    (next: ReportTypeFilterKey) => setDocsReportTypeFilter(projectId, next),
    [projectId],
  );
  const setSortBy = useCallback(
    (next: ReportsSortKey | ((cur: ReportsSortKey) => ReportsSortKey)) => {
      const resolved =
        typeof next === "function" ? next(docsState.reportSortBy) : next;
      setDocsReportSortBy(projectId, resolved);
    },
    [docsState.reportSortBy, projectId],
  );
  const setQuery = useCallback(
    (next: string) => setDocsSearchQuery(projectId, next),
    [projectId],
  );
  const [filterPopoverOpen, setFilterPopoverOpen] = useState(false);
  const [headerMoreOpen, setHeaderMoreOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const filterBtnRef = useRef<HTMLButtonElement | null>(null);
  const headerMoreBtnRef = useRef<HTMLButtonElement | null>(null);
  const [mobileMetaExpanded, setMobileMetaExpanded] = useState(false);
  const [localMobilePane, setLocalMobilePane] = useState<"list" | "reader">(
    "list",
  );
  const mobilePane =
    typeof setReportsMobilePane === "function"
      ? (reportsMobilePane ?? "list")
      : localMobilePane;
  const setMobilePane = useCallback(
    (pane: "list" | "reader") => {
      if (typeof setReportsMobilePane === "function") {
        setReportsMobilePane(pane);
      } else {
        setLocalMobilePane(pane);
      }
    },
    [setReportsMobilePane],
  );
  const safeReportsNavNonce = reportsNavNonce ?? 0;
  const prevProjectIdRef = useRef(projectId);
  const lastHandledReportsNonceRef = useRef(safeReportsNavNonce);

  const [target, setTarget] = useState<ActivePaneTarget>(() =>
    selectedCreativePlanId
      ? { kind: "creative_plan", planId: selectedCreativePlanId }
      : selectedTaskReportId
        ? { kind: "task", taskId: selectedTaskReportId }
        : docsState.reportsSelectionNonce > 0
          ? docsState.reportsTarget
          : { kind: "rollup" },
  );
  const lastHandledCol2SelectionNonceRef = useRef(docsState.reportsSelectionNonce);
  const lastSeenDataVersionRef = useRef(docsState.dataVersion);
  const [creativePlans, setCreativePlans] = useState<ExplorePlan[]>([]);
  const [expandedTicketsByPlanId, setExpandedTicketsByPlanId] = useState<
    Record<string, ExplorePlanExpandedTicketSummary[]>
  >({});
  const [creativePlanBusy, setCreativePlanBusy] = useState(false);
  const lastHandledCreativeNonceRef = useRef(creativeReportsNavNonce ?? 0);

  // 编辑结构化任务报告状态
  const [editing, setEditing] = useState(false);
  useBackOverlay(
    editing,
    () => {
      setEditing(false);
      setSaveError(null);
    },
    "report-edit",
  );
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [copiedMarkdown, setCopiedMarkdown] = useState(false);

  // 内联过程产物阅读状态（单任务关联产物 + 历史遗留过程产物）
  const [previewArtifactPath, setPreviewArtifactPath] = useState<string | null>(
    null,
  );
  const [previewArtifactContent, setPreviewArtifactContent] = useState<
    string | null
  >(null);
  const [previewArtifactKind, setPreviewArtifactKind] = useState<string>("markdown");
  const [loadingArtifact, setLoadingArtifact] = useState(false);
  const [artifactError, setArtifactError] = useState<string | null>(null);
  const [promotingPath, setPromotingPath] = useState<string | null>(null);
  const [diffManifest, setDiffManifest] =
    useState<TaskReportDiffFilesResponse | null>(null);
  const [loadingDiffManifest, setLoadingDiffManifest] = useState(false);
  const [lightboxState, setLightboxState] = useState<{
    items: MediaLightboxItem[];
    index: number;
  } | null>(null);

  // 报告与过程文档批注状态
  const [annotationsOpen, setAnnotationsOpen] = useState(false);
  const [annotatingArtifactPath, setAnnotatingArtifactPath] = useState<
    string | null
  >(null);
  const [hoveredAnnotationId, setHoveredAnnotationId] = useState<string | null>(
    null,
  );
  const [flashedAnnotationId, setFlashedAnnotationId] = useState<string | null>(
    null,
  );
  const [drawerFocusAnnotationId, setDrawerFocusAnnotationId] = useState<
    string | null
  >(null);
  const [annotationCountsMap, setAnnotationCountsMap] = useState<
    Record<string, ReportAnnotationCountEntry>
  >(() => getCachedReportAnnotationCounts(projectId) ?? {});
  const [flashedSectionKey, setFlashedSectionKey] = useState<string | null>(
    null,
  );
  const {
    selectedCardId,
    setSelectedCardId,
    clearSelection,
    contextMenu,
    openContextMenu,
    closeContextMenu,
  } = useQuoteContextMenu();
  const { scrollRef: listScrollRef } = useScrollFeather<HTMLDivElement>();
  const { scrollRef: mainScrollRef } = useScrollFeather<HTMLElement>();
  const mainContainerRef = useRef<HTMLElement | null>(null);
  const articleRef = useRef<HTMLElement | null>(null);
  const attachMainRef = useCallback(
    (node: HTMLElement | null) => {
      mainContainerRef.current = node;
      mainScrollRef(node);
    },
    [mainScrollRef],
  );

  const resolveArtifactMediaUrl = useCallback(
    (artPath: string, rawUrl?: string | null) =>
      resolveMediaUrl(
        rawUrl ||
          `/api/projects/${encodeURIComponent(projectId)}/knowledge/raw?path=${encodeURIComponent(artPath)}`,
      ),
    [projectId],
  );

  const loadReports = useCallback(
    async (opts?: { showLoading?: boolean }) => {
      const pid = activeProjectIdRef.current;
      const isProjectLoaded =
        loadedReportsProjectRef.current === pid && dataRef.current !== null;
      const showSpinner = opts?.showLoading === true || !isProjectLoaded;
      const reqSeq = ++reportsReqSeqRef.current;
      if (showSpinner) {
        setLoading(true);
      }
      if (!isProjectLoaded || opts?.showLoading) {
        setError(null);
      }
      try {
        const res = await api.listProjectTaskReports(pid);
        if (
          activeProjectIdRef.current !== pid ||
          reportsReqSeqRef.current !== reqSeq
        ) {
          return;
        }
        loadedReportsProjectRef.current = pid;
        setCachedTaskReports(pid, res);
        setData((prev) => preserveIfUnchanged(prev, res));
        setError(null);
        reportProjectSubviewSignals?.(pid, {
          reports: { reportsList: computeTaskReportsSignature(res.reports) },
        });
        reportCompletedJobsSnapshot?.(
          pid,
          res.reports.map((r) => ({
            id: r.taskId,
            status: r.status,
            finishedAt: r.finishedAt,
            updatedAt: r.updatedAt,
          })),
          selectedTaskReportIdRef.current,
        );
      } catch (err) {
        if (
          activeProjectIdRef.current === pid &&
          reportsReqSeqRef.current === reqSeq &&
          (!isProjectLoaded || opts?.showLoading)
        ) {
          setError(formatTaskReportsError(err));
        }
      } finally {
        if (
          activeProjectIdRef.current === pid &&
          reportsReqSeqRef.current === reqSeq
        ) {
          setLoading(false);
        }
      }
    },
    [reportProjectSubviewSignals, reportCompletedJobsSnapshot],
  );

  const loadReportsRef = useRef(loadReports);
  loadReportsRef.current = loadReports;
  const reportsRefresherRef = useRef<CoalescedRefresher | null>(null);
  const getReportsRefresher = useCallback(() => {
    if (!reportsRefresherRef.current) {
      reportsRefresherRef.current = createCoalescedRefresher(
        () => loadReportsRef.current({ showLoading: false }),
        { minIntervalMs: 350 },
      );
    }
    return reportsRefresherRef.current;
  }, []);

  useEffect(() => {
    return () => {
      reportsRefresherRef.current?.dispose();
      reportsRefresherRef.current = null;
    };
  }, []);

  const loadAnnotationCounts = useCallback(async () => {
    if (typeof api.getProjectReportAnnotationCounts !== "function") {
      return;
    }
    const pid = activeProjectIdRef.current;
    const reqSeq = ++countsReqSeqRef.current;
    try {
      const res = await api.getProjectReportAnnotationCounts(pid);
      if (
        activeProjectIdRef.current !== pid ||
        countsReqSeqRef.current !== reqSeq
      ) {
        return;
      }
      const map: Record<string, ReportAnnotationCountEntry> = {};
      for (const entry of res?.counts ?? []) {
        map[makeAnnotationCountKey(entry.targetKind, entry.targetKey)] = entry;
      }
      setCachedReportAnnotationCounts(pid, map);
      setAnnotationCountsMap((prev) => preserveIfUnchanged(prev, map));
    } catch {
      // 忽略批注计数加载失败以保证主报告流不受阻
    }
  }, []);

  const loadAnnotationCountsRef = useRef(loadAnnotationCounts);
  loadAnnotationCountsRef.current = loadAnnotationCounts;
  const countsRefresherRef = useRef<CoalescedRefresher | null>(null);
  const getCountsRefresher = useCallback(() => {
    if (!countsRefresherRef.current) {
      countsRefresherRef.current = createCoalescedRefresher(
        () => loadAnnotationCountsRef.current(),
        { minIntervalMs: 350 },
      );
    }
    return countsRefresherRef.current;
  }, []);

  useEffect(() => {
    return () => {
      countsRefresherRef.current?.dispose();
      countsRefresherRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (prevProjectIdRef.current !== projectId) {
      prevProjectIdRef.current = projectId;
      const cachedNext = getCachedTaskReports(projectId);
      loadedReportsProjectRef.current = cachedNext ? projectId : null;
      reportsReqSeqRef.current += 1;
      countsReqSeqRef.current += 1;
      setData(cachedNext);
      setAnnotationCountsMap(getCachedReportAnnotationCounts(projectId) ?? {});
      setEditing(false);
      setPreviewArtifactPath(null);
      setAnnotatingArtifactPath(null);
      setDrawerFocusAnnotationId(null);
      setAnnotationsOpen(false);
      clearSelection();
      closeContextMenu();
      setDiffManifest(null);
      lastHandledCol2SelectionNonceRef.current = docsState.reportsSelectionNonce;
      lastSeenDataVersionRef.current = docsState.dataVersion;
      setTarget(
        selectedCreativePlanId
          ? { kind: "creative_plan", planId: selectedCreativePlanId }
          : selectedTaskReportId
            ? { kind: "task", taskId: selectedTaskReportId }
            : docsState.reportsSelectionNonce > 0
              ? docsState.reportsTarget
              : { kind: "rollup" },
      );
      if (!selectedTaskReportId && !selectedCreativePlanId) {
        setMobilePane("list");
      }
    }
  }, [
    projectId,
    selectedTaskReportId,
    selectedCreativePlanId,
    setMobilePane,
    docsState.reportsSelectionNonce,
    docsState.reportsTarget,
    docsState.dataVersion,
  ]);

  useEffect(() => {
    if (typeof api.getProjectHarnessState !== "function") {
      setCreativePlans([]);
      setExpandedTicketsByPlanId({});
      return;
    }
    let cancelled = false;
    void api
      .getProjectHarnessState(projectId)
      .then((res) => {
        if (cancelled) return;
        setCreativePlans((prev) =>
          preserveIfUnchanged(prev, Array.isArray(res?.plans) ? res.plans : []),
        );
        setExpandedTicketsByPlanId((prev) =>
          preserveIfUnchanged(prev, res?.expandedTicketsByPlanId ?? {}),
        );
      })
      .catch(() => {
        if (!cancelled) {
          setCreativePlans([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, dispatchVersion, docsState.dataVersion]);

  useEffect(() => {
    const safeCreativeNonce = creativeReportsNavNonce ?? 0;
    const nonceChanged = safeCreativeNonce !== lastHandledCreativeNonceRef.current;
    lastHandledCreativeNonceRef.current = safeCreativeNonce;
    if (selectedCreativePlanId && (nonceChanged || target.kind !== "creative_plan")) {
      setTarget({ kind: "creative_plan", planId: selectedCreativePlanId });
      setEditing(false);
      if (
        nonceChanged ||
        (typeof window !== "undefined" && window.innerWidth < 1024)
      ) {
        setMobilePane("reader");
      }
    }
  }, [selectedCreativePlanId, creativeReportsNavNonce, setMobilePane, target.kind]);

  const reportsEffectProjectRef = useRef<string | null>(null);
  useEffect(() => {
    const refresher = getReportsRefresher();
    if (reportsEffectProjectRef.current !== projectId) {
      reportsEffectProjectRef.current = projectId;
      refresher.reset();
      refresher.trigger({ immediate: true });
      return;
    }
    refresher.trigger();
  }, [projectId, dispatchVersion, getReportsRefresher]);

  const countsEffectProjectRef = useRef<string | null>(null);
  useEffect(() => {
    const refresher = getCountsRefresher();
    if (countsEffectProjectRef.current !== projectId) {
      countsEffectProjectRef.current = projectId;
      refresher.reset();
      refresher.trigger({ immediate: true });
      return;
    }
    refresher.trigger();
  }, [projectId, dispatchVersion, getCountsRefresher]);

  useEffect(() => {
    const nonceChanged =
      safeReportsNavNonce !== lastHandledReportsNonceRef.current;
    lastHandledReportsNonceRef.current = safeReportsNavNonce;
    if (selectedTaskReportId) {
      setTarget({ kind: "task", taskId: selectedTaskReportId });
      setEditing(false);
      if (
        nonceChanged ||
        (typeof window !== "undefined" && window.innerWidth < 1024)
      ) {
        setMobilePane("reader");
      }
    } else if (nonceChanged && !selectedCreativePlanId) {
      setTarget({ kind: "rollup" });
      setEditing(false);
    }
  }, [selectedTaskReportId, selectedCreativePlanId, safeReportsNavNonce, setMobilePane]);

  const reports = useMemo(() => data?.reports ?? [], [data]);
  const unlinkedArtifacts = useMemo(
    () => data?.unlinkedProcessArtifacts ?? [],
    [data],
  );

  const reportTypeCounts = useMemo(() => {
    const counts: Record<TaskReportType, number> = {
      engineering_feature: 0,
      bugfix_investigation: 0,
      ui_ux_craft: 0,
      art_asset: 0,
      game_design: 0,
      research_evaluation: 0,
      qa_verification: 0,
      release_ops: 0,
    };
    for (const rep of reports) {
      const { reportType } = resolveClientReportType(rep);
      counts[reportType] += 1;
    }
    return counts;
  }, [reports]);

  // Refresh creative plans & reports when Col 2 / Wiki triggers a data change
  useEffect(() => {
    if (docsState.dataVersion === lastSeenDataVersionRef.current) {
      return;
    }
    lastSeenDataVersionRef.current = docsState.dataVersion;
    getReportsRefresher().trigger();
    getCountsRefresher().trigger();
  }, [docsState.dataVersion, getReportsRefresher, getCountsRefresher]);

  // Sync Col 3 target changes back to Col 2 store (without bumping selection nonce)
  useEffect(() => {
    syncDocsReportTargetFromCol3(projectId, target);
  }, [projectId, target]);

  // Apply explicit selections initiated from Col 2 DocsCol2Panel
  useEffect(() => {
    if (
      docsState.reportsSelectionNonce ===
      lastHandledCol2SelectionNonceRef.current
    ) {
      return;
    }
    lastHandledCol2SelectionNonceRef.current = docsState.reportsSelectionNonce;
    const nextTarget = docsState.reportsTarget;
    if (nextTarget.kind === "task") {
      const matched = dataRef.current?.reports.find(
        (r) => r.taskId === nextTarget.taskId,
      );
      if (matched) {
        markCompletedJobSeen?.(projectId, {
          id: matched.taskId,
          status: matched.status,
          finishedAt: matched.finishedAt,
          updatedAt: matched.updatedAt,
        });
      }
    }
    setTarget(nextTarget);
    setEditing(false);
    setMobileMetaExpanded(false);
    setPreviewArtifactPath(null);
    setAnnotatingArtifactPath(null);
    setDrawerFocusAnnotationId(null);
    clearSelection();
    closeContextMenu();
  }, [
    clearSelection,
    closeContextMenu,
    docsState.reportsSelectionNonce,
    docsState.reportsTarget,
    markCompletedJobSeen,
    projectId,
  ]);

  // "/" 快捷聚焦任务报告搜索框（桌面 >=1024px 由 Col 2 DocsCol2Panel 统一接管）
  useEffect(() => {
    if (isLgDesktop) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      const targetEl = event.target as HTMLElement | null;
      if (
        targetEl &&
        (targetEl.tagName === "INPUT" ||
          targetEl.tagName === "TEXTAREA" ||
          targetEl.tagName === "SELECT" ||
          targetEl.isContentEditable)
      ) {
        return;
      }
      if (searchInputRef.current) {
        event.preventDefault();
        searchInputRef.current.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isLgDesktop]);

  const filteredReports = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matched = reports.filter((rep) => {
      if (statusFilter === "done" && rep.status !== "done") return false;
      if (
        statusFilter === "active" &&
        rep.status !== "running" &&
        rep.status !== "starting" &&
        rep.status !== "queued"
      ) {
        return false;
      }
      if (
        statusFilter === "attention" &&
        rep.status !== "failed" &&
        rep.status !== "stopped" &&
        rep.status !== "needs_input"
      ) {
        return false;
      }
      if (sourceFilter !== "all" && rep.source !== sourceFilter) return false;
      const { reportType } = resolveClientReportType(rep);
      if (reportTypeFilter !== "all" && reportType !== reportTypeFilter) {
        return false;
      }
      if (q) {
        const spec = getTaskReportTypeSpec(reportType);
        const hay = [
          rep.title,
          rep.taskId,
          rep.roleLabel,
          spec.label,
          reportType,
          rep.executiveSummary,
          ...rep.decisions.map((d) => `${d.title} ${d.decision}`),
          ...rep.technicalChoices.map((tc) => `${tc.topic} ${tc.chosen}`),
          rep.architecture.overview,
          rep.typedData ? JSON.stringify(rep.typedData) : "",
        ]
          .join("\n")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return [...matched].sort((a, b) => {
      if (sortBy === "updated_asc") return a.updatedAt - b.updatedAt;
      if (sortBy === "completeness_desc") {
        const scoreDiff = b.completeness.score - a.completeness.score;
        if (scoreDiff !== 0) return scoreDiff;
      }
      return b.updatedAt - a.updatedAt;
    });
  }, [reports, statusFilter, sourceFilter, reportTypeFilter, query, sortBy]);

  const activeReport: TaskReportRecord | null = useMemo(() => {
    if (target.kind !== "task") return null;
    return reports.find((r) => r.taskId === target.taskId) ?? null;
  }, [target, reports]);

  const diffTargetKey =
    activeReport?.taskId && typeof api.getTaskReportDiffFiles === "function"
      ? `${projectId}::${activeReport.taskId}`
      : null;
  const diffTargetRef = useRef<string | null>(null);
  const diffReqSeqRef = useRef(0);
  const diffManifestRef = useRef<TaskReportDiffFilesResponse | null>(null);
  diffManifestRef.current = diffManifest;
  const latestDiffParamsRef = useRef({
    targetKey: diffTargetKey,
    projectId,
    taskId: activeReport?.taskId ?? null,
  });
  latestDiffParamsRef.current = {
    targetKey: diffTargetKey,
    projectId,
    taskId: activeReport?.taskId ?? null,
  };

  const fetchDiffManifestNow = useCallback(async () => {
    const {
      targetKey: reqTarget,
      projectId: pid,
      taskId: tid,
    } = latestDiffParamsRef.current;
    if (
      !reqTarget ||
      !tid ||
      typeof api.getTaskReportDiffFiles !== "function"
    ) {
      setDiffManifest(null);
      setLoadingDiffManifest(false);
      return;
    }
    const reqSeq = ++diffReqSeqRef.current;
    const hasSameTargetData =
      diffManifestRef.current?.projectId === pid &&
      diffManifestRef.current?.taskId === tid;
    if (!hasSameTargetData) {
      setLoadingDiffManifest(true);
    }
    try {
      const res = await api.getTaskReportDiffFiles(pid, tid);
      if (diffTargetRef.current !== reqTarget || diffReqSeqRef.current !== reqSeq) {
        return;
      }
      setDiffManifest((prev) => preserveIfUnchanged(prev, res ?? null));
    } catch (err) {
      if (diffTargetRef.current !== reqTarget || diffReqSeqRef.current !== reqSeq) {
        return;
      }
      const isNotFound = err instanceof ApiError && err.status === 404;
      if (isNotFound || !hasSameTargetData) {
        setDiffManifest(null);
      }
    } finally {
      if (diffTargetRef.current === reqTarget && diffReqSeqRef.current === reqSeq) {
        setLoadingDiffManifest(false);
      }
    }
  }, []);

  const diffRefresherRef = useRef<CoalescedRefresher | null>(null);
  const getDiffRefresher = useCallback(() => {
    if (!diffRefresherRef.current) {
      diffRefresherRef.current = createCoalescedRefresher(
        () => fetchDiffManifestNow(),
        { minIntervalMs: 350 },
      );
    }
    return diffRefresherRef.current;
  }, [fetchDiffManifestNow]);

  useEffect(() => {
    return () => {
      diffRefresherRef.current?.dispose();
      diffRefresherRef.current = null;
    };
  }, []);

  useEffect(() => {
    const prevTarget = diffTargetRef.current;
    const refresher = getDiffRefresher();
    if (prevTarget !== diffTargetKey) {
      diffTargetRef.current = diffTargetKey;
      diffReqSeqRef.current += 1;
      refresher.reset();
      if (!diffTargetKey) {
        setDiffManifest(null);
        setLoadingDiffManifest(false);
        return;
      }
      setDiffManifest(null);
      setLoadingDiffManifest(true);
      refresher.trigger({ immediate: true });
      return;
    }
    if (diffTargetKey) {
      refresher.trigger();
    }
  }, [diffTargetKey, dispatchVersion, getDiffRefresher]);

  const hasActiveReports = useMemo(
    () =>
      reports.some(
        (r) =>
          r.status === "running" ||
          r.status === "starting" ||
          r.status === "queued" ||
          r.status === "needs_input",
      ),
    [reports],
  );

  useEffect(() => {
    if (!hasActiveReports) {
      return;
    }
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) {
        return;
      }
      getReportsRefresher().trigger();
      if (diffTargetKey) {
        getDiffRefresher().trigger();
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [hasActiveReports, diffTargetKey, getReportsRefresher, getDiffRefresher]);

  const reconciledChangedFiles = useMemo<TaskReportDiffFileSummary[]>(() => {
    if (!activeReport) return [];
    return reconcileReportChangedFiles(
      activeReport.implementation.changedFiles,
      diffManifest && diffManifest.taskId === activeReport.taskId
        ? diffManifest
        : null,
    );
  }, [activeReport, diffManifest]);

  const liveDiffFilePath =
    executionDrawerOpen &&
    activeReport &&
    selectedExecutionJobId === activeReport.taskId
      ? (selectedExecutionDiffFilePath ?? null)
      : null;

  useEffect(() => {
    if (liveDiffFilePath && activeReport?.taskId) {
      setLastSelectedDiffFile({
        taskId: activeReport.taskId,
        filePath: liveDiffFilePath,
      });
    }
  }, [activeReport?.taskId, liveDiffFilePath]);

  const activeDiffFilePath =
    liveDiffFilePath ??
    (activeReport && lastSelectedDiffFile?.taskId === activeReport.taskId
      ? lastSelectedDiffFile.filePath
      : null);

  const handleOpenReportInRightDock = useCallback(
    (taskId: string, title?: string) => {
      const matched = reports.find((r) => r.taskId === taskId);
      const resolvedTitle = title ?? matched?.title;
      if (typeof openRightDockPane === "function") {
        openRightDockPane({
          kind: "task_report",
          singletonKey: `report:${taskId}`,
          title: resolvedTitle,
          payload: { projectId, taskId },
        });
        return;
      }
      openExecutionDrawer?.("report", taskId, null, projectId);
    },
    [openExecutionDrawer, openRightDockPane, projectId, reports],
  );

  const handleOpenWorkerInRightDock = useCallback(
    (taskId: string, title?: string) => {
      const matched = reports.find((r) => r.taskId === taskId);
      const resolvedTitle = title ?? matched?.title;
      if (typeof openRightDockPane === "function") {
        openRightDockPane({
          kind: "worker_session",
          singletonKey: `worker:${taskId}`,
          title: resolvedTitle,
          payload: { projectId, jobId: taskId },
        });
        return;
      }
      openExecutionDrawer?.("workers", taskId, null, projectId);
    },
    [openExecutionDrawer, openRightDockPane, projectId, reports],
  );

  const handleOpenChangedFileDiff = useCallback(
    (file: TaskReportDiffFileSummary) => {
      if (!activeReport) return;
      setLastSelectedDiffFile({
        taskId: activeReport.taskId,
        filePath: file.path,
      });
      if (typeof openReportFileDiff === "function") {
        openReportFileDiff(activeReport.taskId, file.path, projectId);
      } else if (typeof openRightDockPane === "function") {
        openRightDockPane({
          kind: "file_diff",
          singletonKey: `diff:${activeReport.taskId}`,
          payload: { projectId, taskId: activeReport.taskId, filePath: file.path },
        });
      } else {
        openExecutionDrawer("report", activeReport.taskId);
      }
    },
    [activeReport, openReportFileDiff, openRightDockPane, openExecutionDrawer, projectId],
  );

  const preferredDiffFile = useMemo(
    () =>
      reconciledChangedFiles.find((f) => f.path === activeDiffFilePath) ??
      reconciledChangedFiles[0] ??
      null,
    [activeDiffFilePath, reconciledChangedFiles],
  );

  const activeLegacyArtifact: ExcludedKnowledgeCandidate | null = useMemo(() => {
    if (target.kind !== "legacy_artifact") return null;
    return unlinkedArtifacts.find((a) => a.path === target.path) ?? null;
  }, [target, unlinkedArtifacts]);

  const effectiveInlineArtifactPath =
    target.kind === "legacy_artifact"
      ? activeLegacyArtifact?.path ?? null
      : previewArtifactPath;

  const effectiveInlineArtifactIsImage =
    target.kind === "legacy_artifact"
      ? activeLegacyArtifact?.kind === "image" ||
        activeLegacyArtifact?.kind === "video" ||
        activeLegacyArtifact?.kind === "audio"
      : (() => {
          const matched = activeReport?.processArtifacts.find(
            (a) => a.path === previewArtifactPath,
          );
          return (
            matched?.kind === "image" ||
            matched?.kind === "video" ||
            matched?.kind === "audio" ||
            Boolean(previewArtifactPath && isImagePath(previewArtifactPath))
          );
        })();

  const reportArtifactPartitions = useMemo(() => {
    const arts = activeReport?.processArtifacts ?? [];
    const images: typeof arts = [];
    const av: typeof arts = [];
    const docs: typeof arts = [];
    for (const art of arts) {
      if (art.kind === "image" || isImagePath(art.path)) {
        images.push(art);
      } else if (art.kind === "video" || art.kind === "audio") {
        av.push(art);
      } else {
        docs.push(art);
      }
    }
    return { images, av, docs };
  }, [activeReport?.processArtifacts]);

  const reportImageLightboxItems = useMemo<MediaLightboxItem[]>(
    () =>
      reportArtifactPartitions.images.map((art) => ({
        id: `report-art:${art.path}`,
        src: resolveArtifactMediaUrl(art.path, art.rawUrl),
        alt: art.title || art.name || art.path,
        title: art.name || art.path,
        sourcePath: art.path,
        sourceLabel: "任务过程产物",
      })),
    [reportArtifactPartitions.images, resolveArtifactMediaUrl],
  );

  const legacyImageLightboxItems = useMemo<MediaLightboxItem[]>(
    () =>
      unlinkedArtifacts
        .filter((a) => a.kind === "image" || isImagePath(a.path))
        .map((a) => ({
          id: `legacy-art:${a.path}`,
          src: resolveArtifactMediaUrl(a.path, a.rawUrl),
          alt: a.title || a.name || a.path,
          title: a.name || a.path,
          sourcePath: a.path,
          sourceLabel: "过程产物归档",
          sizeBytes: a.sizeBytes,
        })),
    [unlinkedArtifacts, resolveArtifactMediaUrl],
  );

  const loadedArtifactKeyRef = useRef<string | null>(null);
  const artifactSeqRef = useRef(0);

  useEffect(() => {
    const artKey =
      effectiveInlineArtifactPath && !effectiveInlineArtifactIsImage
        ? `${projectId}::${effectiveInlineArtifactPath}`
        : null;
    if (!effectiveInlineArtifactPath || effectiveInlineArtifactIsImage || !artKey) {
      loadedArtifactKeyRef.current = null;
      artifactSeqRef.current += 1;
      setPreviewArtifactContent(null);
      setArtifactError(null);
      setLoadingArtifact(false);
      return;
    }
    const isSameArtifact = loadedArtifactKeyRef.current === artKey;
    const reqSeq = ++artifactSeqRef.current;
    let cancelled = false;
    if (!isSameArtifact) {
      setLoadingArtifact(true);
      setArtifactError(null);
    }
    void api
      .getProjectKnowledgeFile(projectId, effectiveInlineArtifactPath)
      .then((res) => {
        if (!cancelled && artifactSeqRef.current === reqSeq) {
          loadedArtifactKeyRef.current = artKey;
          setPreviewArtifactContent((prev) =>
            preserveIfUnchanged(prev, res.content),
          );
          setPreviewArtifactKind(res.item.kind);
          setArtifactError(null);
        }
      })
      .catch((err) => {
        if (!cancelled && artifactSeqRef.current === reqSeq && !isSameArtifact) {
          setArtifactError(
            err instanceof Error ? err.message : "读取过程产物内容失败",
          );
          setPreviewArtifactContent(null);
        }
      })
      .finally(() => {
        if (!cancelled && artifactSeqRef.current === reqSeq) {
          setLoadingArtifact(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, effectiveInlineArtifactPath, effectiveInlineArtifactIsImage]);

  const handleSelectTask = (taskId: string) => {
    const matched = reports.find((r) => r.taskId === taskId);
    if (matched) {
      markCompletedJobSeen?.(projectId, {
        id: matched.taskId,
        status: matched.status,
        finishedAt: matched.finishedAt,
        updatedAt: matched.updatedAt,
      });
    }
    setSelectedCreativePlanId?.(null);
    setTarget({ kind: "task", taskId });
    setEditing(false);
    setMobileMetaExpanded(false);
    setPreviewArtifactPath(null);
    setAnnotatingArtifactPath(null);
    setDrawerFocusAnnotationId(null);
    clearSelection();
    closeContextMenu();
    if (typeof enterMobileSubPane === "function") {
      enterMobileSubPane("reports", taskId);
    } else {
      setSelectedTaskReportId?.(taskId);
      setMobilePane("reader");
    }
  };

  const handleSelectRollup = () => {
    setSelectedCreativePlanId?.(null);
    setTarget({ kind: "rollup" });
    setEditing(false);
    setMobileMetaExpanded(false);
    setPreviewArtifactPath(null);
    setAnnotatingArtifactPath(null);
    setDrawerFocusAnnotationId(null);
    setAnnotationsOpen(false);
    clearSelection();
    closeContextMenu();
    if (typeof enterMobileSubPane === "function") {
      enterMobileSubPane("reports", null);
    } else {
      setMobilePane("reader");
    }
    setSelectedTaskReportId?.(null);
  };

  const handleSelectLegacyArtifact = (artifactPath: string) => {
    setSelectedCreativePlanId?.(null);
    setTarget({ kind: "legacy_artifact", path: artifactPath });
    setSelectedTaskReportId?.(null);
    setEditing(false);
    setMobileMetaExpanded(false);
    setAnnotatingArtifactPath(null);
    setDrawerFocusAnnotationId(null);
    clearSelection();
    closeContextMenu();
    if (typeof enterMobileSubPane === "function") {
      enterMobileSubPane("reports", undefined);
    } else {
      setMobilePane("reader");
    }
  };

  const handleStartEdit = () => {
    if (!activeReport) return;
    setSaveError(null);
    setEditing(true);
  };

  const handleSaveTypedReport = async (payload: UpsertTaskReportInput) => {
    if (!activeReport || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      await api.upsertProjectTaskReport(projectId, activeReport.taskId, payload);
      setEditing(false);
      await loadReports({ showLoading: true });
      bumpDocsDataVersion(projectId);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "保存任务报告失败");
    } finally {
      setSaving(false);
    }
  };

  const handleCopyMarkdown = () => {
    if (!activeReport || typeof navigator === "undefined" || !navigator.clipboard) {
      return;
    }
    void navigator.clipboard.writeText(activeReport.markdownContent).then(() => {
      setCopiedMarkdown(true);
      setTimeout(() => setCopiedMarkdown(false), 1600);
    });
  };

  const handleExportMarkdown = () => {
    if (!activeReport || typeof document === "undefined" || typeof Blob === "undefined") {
      return;
    }
    const blob = new Blob([activeReport.markdownContent], {
      type: "text/markdown;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${activeReport.taskId}-report.md`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleOpenReportImage = (idx: number) => {
    const item = reportImageLightboxItems[idx];
    if (!item) return;
    if (typeof openRightDockPane === "function") {
      openRightDockPane({
        kind: "image_viewer",
        singletonKey: `image:${item.sourcePath ?? item.id}`,
        title: item.title || item.alt || "图片预览",
        payload: {
          src: item.src,
          rawSrc: item.src,
          alt: item.alt,
          title: item.title,
          sourcePath: item.sourcePath,
          sourceLabel: item.sourceLabel,
          gallery: reportImageLightboxItems,
        },
      });
      return;
    }
    setLightboxState({
      items: reportImageLightboxItems,
      index: idx,
    });
  };

  const handlePromoteArtifactToWiki = async (filePath: string) => {
    setPromotingPath(filePath);
    try {
      await api.updateKnowledgeDocAdmission(projectId, filePath, true);
      await loadReports({ showLoading: true });
      bumpDocsDataVersion(projectId);
      if (target.kind === "legacy_artifact" && target.path === filePath) {
        setTarget({ kind: "rollup" });
      }
    } finally {
      setPromotingPath(null);
    }
  };

  const primaryAnnotationTarget = useMemo<
    ReportAnnotationTargetDescriptor | null
  >(() => {
    if (target.kind === "task" && activeReport) {
      return {
        targetKind: "task_report",
        targetKey: activeReport.taskId,
        targetTitle: activeReport.title,
        sourceTaskId: activeReport.taskId,
      };
    }
    if (target.kind === "legacy_artifact" && activeLegacyArtifact) {
      return {
        targetKind: "document",
        targetKey: activeLegacyArtifact.path,
        targetTitle: activeLegacyArtifact.title,
        sourceTaskId: null,
      };
    }
    return null;
  }, [target.kind, activeReport, activeLegacyArtifact]);

  const inlineArtifactMeta = useMemo(() => {
    if (target.kind !== "task" || !activeReport || !previewArtifactPath) {
      return null;
    }
    return (
      activeReport.processArtifacts.find((a) => a.path === previewArtifactPath) ??
      null
    );
  }, [target.kind, activeReport, previewArtifactPath]);

  const inlineArtifactAnnotationTarget = useMemo<
    ReportAnnotationTargetDescriptor | null
  >(() => {
    if (target.kind !== "task" || !activeReport || !previewArtifactPath) {
      return null;
    }
    return {
      targetKind: "document",
      targetKey: previewArtifactPath,
      targetTitle:
        inlineArtifactMeta?.title ||
        inlineArtifactMeta?.name ||
        previewArtifactPath,
      sourceTaskId: activeReport.taskId,
    };
  }, [target.kind, activeReport, previewArtifactPath, inlineArtifactMeta]);

  const annotatingInlineArtifact = Boolean(
    target.kind === "task" &&
      activeReport &&
      annotatingArtifactPath &&
      previewArtifactPath === annotatingArtifactPath &&
      inlineArtifactAnnotationTarget,
  );

  const activeAnnotationTarget = useMemo<
    ReportAnnotationTargetDescriptor | null
  >(() => {
    if (annotatingInlineArtifact && inlineArtifactAnnotationTarget) {
      return inlineArtifactAnnotationTarget;
    }
    return primaryAnnotationTarget;
  }, [
    annotatingInlineArtifact,
    inlineArtifactAnnotationTarget,
    primaryAnnotationTarget,
  ]);

  const primaryAnnotationsController = useTargetReportAnnotations({
    projectId,
    target: primaryAnnotationTarget,
    refreshTrigger: dispatchVersion,
    onCountsChanged: () => {
      void loadAnnotationCounts();
      bumpDocsDataVersion(projectId);
    },
  });

  const inlineArtifactAnnotationsController = useTargetReportAnnotations({
    projectId,
    target: inlineArtifactAnnotationTarget,
    refreshTrigger: dispatchVersion,
    onCountsChanged: () => {
      void loadAnnotationCounts();
      bumpDocsDataVersion(projectId);
    },
  });

  const drawerAnnotationsController = annotatingInlineArtifact
    ? inlineArtifactAnnotationsController
    : primaryAnnotationsController;

  const activeTargetCounts = activeAnnotationTarget
    ? annotationCountsMap[
        makeAnnotationCountKey(
          activeAnnotationTarget.targetKind,
          activeAnnotationTarget.targetKey,
        )
      ]
    : undefined;
  const activeTargetOpenAnnotationCount =
    drawerAnnotationsController.annotations.length > 0
      ? drawerAnnotationsController.annotations.filter((a) => a.status === "open")
          .length
      : (activeTargetCounts?.openCount ?? 0);
  const activeTargetTotalAnnotationCount =
    drawerAnnotationsController.annotations.length > 0
      ? drawerAnnotationsController.annotations.length
      : (activeTargetCounts?.totalCount ?? 0);

  const toggleButtonLabel =
    activeTargetOpenAnnotationCount > 0
      ? `批注转任务 (${activeTargetOpenAnnotationCount})`
      : activeTargetTotalAnnotationCount > 0
        ? `批注 (${activeTargetTotalAnnotationCount})`
        : "批注转任务";

  const rightDockActions = useOptionalRightDockActions();
  const showLeftAnnotationsDrawer =
    annotationsOpen && Boolean(activeAnnotationTarget);

  useEffect(() => {
    if (showLeftAnnotationsDrawer && isLgDesktop) {
      rightDockActions?.closeRightDock();
    }
  }, [isLgDesktop, rightDockActions, showLeftAnnotationsDrawer]);

  useBackOverlay(
    showLeftAnnotationsDrawer && !isLgDesktop,
    () => {
      setAnnotationsOpen(false);
      setDrawerFocusAnnotationId(null);
    },
    "report-annotations",
  );

  const stageReportQuote = (quote: ChatQuote) => {
    stageQuoteToProjectChat?.(projectId, quote, { navigateToChat: true });
  };

  const handleOpenAnnotationsDrawer = (annotationId?: string) => {
    setAnnotatingArtifactPath(null);
    setDrawerFocusAnnotationId(annotationId ?? null);
    setAnnotationsOpen(true);
  };

  const handleRequestConvertInDrawer = (annotationId: string) => {
    setAnnotatingArtifactPath(null);
    setDrawerFocusAnnotationId(annotationId);
    setAnnotationsOpen(true);
  };

  const handleRequestConvertArtifactInDrawer = (
    artifactPath: string,
    annotationId: string,
  ) => {
    setAnnotatingArtifactPath(artifactPath);
    setDrawerFocusAnnotationId(annotationId);
    setAnnotationsOpen(true);
  };

  const handleOpenReportItemContextMenu = (
    e: ReactMouseEvent<HTMLElement>,
    rep: TaskReportRecord,
  ) => {
    if (isEditableEventTarget(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    const items: QuoteContextMenuItem[] = [
      {
        id: "quote",
        label: "引用此报告到总控对话",
        icon: "quote",
        onSelect: () =>
          stageReportQuote(
            buildTaskReportCardQuote({
              taskId: rep.taskId,
              title: rep.title,
              roleLabel: rep.roleLabel,
              summary: rep.executiveSummary,
              projectId,
            }),
          ),
      },
      {
        id: "copy",
        label: "复制报告标题",
        icon: "copy",
        dividerBefore: true,
        onSelect: () => void copyTextSafely(rep.title),
      },
    ];
    openContextMenu(e.clientX, e.clientY, items, {
      cardId: `report:${rep.taskId}`,
      headerLabel: "任务报告",
    });
  };

  const handleOpenLegacyItemContextMenu = (
    e: ReactMouseEvent<HTMLElement>,
    art: ExcludedKnowledgeCandidate,
  ) => {
    if (isEditableEventTarget(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    const items: QuoteContextMenuItem[] = [
      {
        id: "quote",
        label: "引用此过程产物到总控对话",
        icon: "quote",
        onSelect: () =>
          stageReportQuote(
            buildWikiDocCardQuote({
              path: art.path,
              title: art.title || art.name || art.path,
              excerpt: art.excerpt || art.exclusionDetail,
              projectId,
              isProcessArtifact: true,
            }),
          ),
      },
      {
        id: "copy",
        label: "复制产物路径",
        icon: "copy",
        dividerBefore: true,
        onSelect: () => void copyTextSafely(art.path),
      },
    ];
    openContextMenu(e.clientX, e.clientY, items, {
      cardId: `legacy:${art.path}`,
      headerLabel: "过程产物归档",
    });
  };

  const handleSummaryCardSelectClick = (
    e: ReactMouseEvent<HTMLElement>,
    cardKey: string,
  ) => {
    if (shouldIgnoreCardSelectClick(e)) return;
    setSelectedCardId((cur) => (cur === cardKey ? null : cardKey));
  };

  const handleOpenSummaryCardContextMenu = (
    e: ReactMouseEvent<HTMLElement>,
    params: {
      cardKey: string;
      taskId: string;
      title: string;
      excerpt: string;
      headerLabel: string;
      roleLabel?: string;
    },
  ) => {
    if (isEditableEventTarget(e.target)) return;
    const sel = typeof window !== "undefined" ? window.getSelection() : null;
    if (sel && !sel.isCollapsed && sel.toString().trim().length >= 2) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const items: QuoteContextMenuItem[] = [
      {
        id: "quote",
        label: "引用此条结论到总控对话",
        icon: "quote",
        onSelect: () =>
          stageReportQuote(
            buildTaskReportCardQuote({
              taskId: params.taskId,
              title: params.title,
              roleLabel: params.roleLabel,
              summary: params.excerpt,
              projectId,
            }),
          ),
      },
      {
        id: "open",
        label: "打开完整任务报告",
        icon: "external-link",
        onSelect: () => handleSelectTask(params.taskId),
      },
      {
        id: "copy",
        label: "复制结论摘要",
        icon: "copy",
        dividerBefore: true,
        onSelect: () =>
          void copyTextSafely(params.excerpt || params.title || params.taskId),
      },
    ];
    openContextMenu(e.clientX, e.clientY, items, {
      cardId: params.cardKey,
      headerLabel: params.headerLabel,
    });
  };

  const handleOpenDetailArticleContextMenu = (
    e: ReactMouseEvent<HTMLElement>,
  ) => {
    if (!activeReport || editing || isEditableEventTarget(e.target)) return;
    const sel = typeof window !== "undefined" ? window.getSelection() : null;
    if (sel && !sel.isCollapsed && sel.toString().trim().length >= 2) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const items: QuoteContextMenuItem[] = [
      {
        id: "quote",
        label: "引用此报告到总控对话",
        icon: "quote",
        onSelect: () =>
          stageReportQuote(
            buildTaskReportCardQuote({
              taskId: activeReport.taskId,
              title: activeReport.title,
              roleLabel: activeReport.roleLabel,
              summary: activeReport.executiveSummary,
              projectId,
            }),
          ),
      },
      {
        id: "copy",
        label: "复制执行摘要",
        icon: "copy",
        dividerBefore: true,
        onSelect: () =>
          void copyTextSafely(
            activeReport.executiveSummary || activeReport.title,
          ),
      },
    ];
    openContextMenu(e.clientX, e.clientY, items, {
      headerLabel: `任务报告 · ${activeReport.title}`,
    });
  };

  const handleOpenLegacyArticleContextMenu = (
    e: ReactMouseEvent<HTMLElement>,
  ) => {
    if (!activeLegacyArtifact || isEditableEventTarget(e.target)) return;
    const sel = typeof window !== "undefined" ? window.getSelection() : null;
    if (sel && !sel.isCollapsed && sel.toString().trim().length >= 2) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const items: QuoteContextMenuItem[] = [
      {
        id: "quote",
        label: "引用此过程产物到总控对话",
        icon: "quote",
        onSelect: () =>
          stageReportQuote(
            buildWikiDocCardQuote({
              path: activeLegacyArtifact.path,
              title:
                activeLegacyArtifact.title ||
                activeLegacyArtifact.name ||
                activeLegacyArtifact.path,
              excerpt:
                previewArtifactContent ||
                activeLegacyArtifact.excerpt ||
                activeLegacyArtifact.exclusionDetail,
              projectId,
              isProcessArtifact: true,
            }),
          ),
      },
      {
        id: "copy",
        label: previewArtifactContent ? "复制文档内容" : "复制产物路径",
        icon: "copy",
        dividerBefore: true,
        onSelect: () =>
          void copyTextSafely(
            previewArtifactContent || activeLegacyArtifact.path,
          ),
      },
    ];
    openContextMenu(e.clientX, e.clientY, items, {
      headerLabel: `过程产物 · ${activeLegacyArtifact.title}`,
    });
  };

  const handleLocateAnnotation = (ann: ReportAnnotation) => {
    const inlineContainer = annotatingInlineArtifact
      ? articleRef.current?.querySelector<HTMLElement>(
          '[data-testid="process-artifact-preview"]',
        )
      : null;
    const container =
      inlineContainer ?? articleRef.current ?? mainContainerRef.current;
    if (!container) return;

    let scrolled = false;
    if (ann.anchor.quoteText) {
      const range = findQuoteRangeInContainer(container, ann.anchor);
      if (range) {
        const anchorEl =
          range.startContainer.nodeType === Node.ELEMENT_NODE
            ? (range.startContainer as HTMLElement)
            : range.startContainer.parentElement;
        if (anchorEl) {
          anchorEl.scrollIntoView?.({ behavior: "smooth", block: "center" });
          scrolled = true;
        }
      }
    }
    if (!scrolled && ann.anchor.sectionKey) {
      const secEl = findSectionElement(container, ann.anchor.sectionKey);
      if (secEl) {
        secEl.scrollIntoView?.({ behavior: "smooth", block: "center" });
      }
    }

    setFlashedAnnotationId(ann.id);
    if (ann.anchor.sectionKey) {
      setFlashedSectionKey(ann.anchor.sectionKey);
    }
    setTimeout(() => {
      setFlashedAnnotationId((cur) => (cur === ann.id ? null : cur));
      if (ann.anchor.sectionKey) {
        setFlashedSectionKey((cur) =>
          cur === ann.anchor.sectionKey ? null : cur,
        );
      }
    }, 1600);
  };

  const summary = data?.summary;
  const activeFilterCount =
    (statusFilter !== "all" ? 1 : 0) +
    (sourceFilter !== "all" ? 1 : 0) +
    (reportTypeFilter !== "all" ? 1 : 0);
  const hasFiltersActive = activeFilterCount > 0 || query.trim().length > 0;
  const resetReportFilters = () => {
    resetDocsReportFilters(projectId);
  };
  const filterTriggerSummary = useMemo(() => {
    const parts: string[] = [];
    if (statusFilter !== "all") parts.push(STATUS_SHORT_LABELS[statusFilter]);
    if (sourceFilter !== "all") parts.push(SOURCE_SHORT_LABELS[sourceFilter]);
    if (reportTypeFilter !== "all") {
      parts.push(getTaskReportTypeSpec(reportTypeFilter).shortLabel);
    }
    return parts.length > 0 ? parts.join(" · ") : "筛选";
  }, [reportTypeFilter, sourceFilter, statusFilter]);
  const hasRightDockUtilityCluster = (() => {
    try {
      return typeof (studioStore as Record<string, unknown>).useOptionalStudio === "function";
    } catch {
      return false;
    }
  })();

  const activeCreativePlan =
    target.kind === "creative_plan"
      ? creativePlans.find((p) => p.id === target.planId) ?? null
      : null;

  const headerMoreMenuItems = useMemo<MenuItem[]>(() => {
    if (target.kind === "task" && activeReport) {
      const isLive =
        activeReport.status === "running" ||
        activeReport.status === "starting" ||
        activeReport.status === "queued" ||
        activeReport.status === "needs_input";
      return [
        {
          id: "quote",
          label: "引用到总控对话",
          icon: "quote",
          onSelect: () =>
            stageReportQuote(
              buildTaskReportCardQuote({
                taskId: activeReport.taskId,
                title: activeReport.title,
                roleLabel: activeReport.roleLabel,
                summary: activeReport.executiveSummary,
                projectId,
              }),
            ),
        },
        {
          id: "edit",
          label: editing ? "编辑中" : "编辑 / 补充报告",
          icon: "edit",
          testId: "task-report-edit-btn",
          onSelect: handleStartEdit,
        },
        {
          id: "copy-md",
          label: copiedMarkdown ? "已复制 Markdown" : "复制 Markdown",
          icon: copiedMarkdown ? "check" : "copy",
          onSelect: handleCopyMarkdown,
        },
        {
          id: "export-md",
          label: "导出 Markdown (.md)",
          icon: "download",
          onSelect: handleExportMarkdown,
        },
        {
          id: "open-worker-dock",
          label: "右栏对比会话",
          icon: "terminal",
          dividerBefore: true,
          testId: "task-report-open-worker-dock",
          onSelect: () =>
            handleOpenWorkerInRightDock(activeReport.taskId, activeReport.title),
        },
        {
          id: "open-worker-center",
          label: isLive ? "进入实时会话" : "会话回看",
          icon: "message",
          testId: "task-report-open-worker-center",
          onSelect: () =>
            openWorkerLiveSession(activeReport.taskId, {
              projectId,
              returnView: "reports",
              target: "center",
            }),
        },
        {
          id: "refresh",
          label: "刷新报告",
          icon: "refresh",
          dividerBefore: true,
          onSelect: () => void loadReports({ showLoading: true }),
        },
      ];
    }
    if (target.kind === "legacy_artifact" && activeLegacyArtifact) {
      const items: MenuItem[] = [
        {
          id: "quote",
          label: "引用到总控对话",
          icon: "quote",
          onSelect: () =>
            stageReportQuote(
              buildWikiDocCardQuote({
                path: activeLegacyArtifact.path,
                title:
                  activeLegacyArtifact.title ||
                  activeLegacyArtifact.name ||
                  activeLegacyArtifact.path,
                excerpt:
                  previewArtifactContent ||
                  activeLegacyArtifact.excerpt ||
                  activeLegacyArtifact.exclusionDetail,
                projectId,
                isProcessArtifact: true,
              }),
            ),
        },
      ];
      if (activeLegacyArtifact.kind === "markdown") {
        items.push({
          id: "promote",
          label:
            promotingPath === activeLegacyArtifact.path
              ? "提权中…"
              : "提权纳入 Wiki",
          icon: "book-open",
          disabled: promotingPath === activeLegacyArtifact.path,
          onSelect: () => void handlePromoteArtifactToWiki(activeLegacyArtifact.path),
        });
      }
      items.push({
        id: "refresh",
        label: "刷新报告列表",
        icon: "refresh",
        dividerBefore: true,
        onSelect: () => void loadReports({ showLoading: true }),
      });
      return items;
    }
    return [];
  }, [
    activeLegacyArtifact,
    activeReport,
    copiedMarkdown,
    editing,
    handleOpenWorkerInRightDock,
    loadReports,
    openWorkerLiveSession,
    previewArtifactContent,
    projectId,
    promotingPath,
    target.kind,
  ]);

  return (
    <div
      data-testid="project-task-reports-view"
      data-mobile-pane={mobilePane}
      className="gs-split-view gs-split-pane gs-v2-reports-view flex flex-1 min-h-0 flex-col w-full overflow-hidden"
    >
      {/* Desktop (>=1024) 48px v3 PageHeader */}
      <header
        data-testid="reports-page-header"
        className="gs-v2-page-header gs-v2-rw-page-header gs-v5-col3-header hidden lg:flex"
      >
        <div className="gs-v2-rw-crumb min-w-0">
          {hasRightDockUtilityCluster && (
            <Col2RestoreTrigger slotMode="inline" className="hidden lg:inline-flex" />
          )}
          {target.kind === "rollup" ? (
            <span className="gs-v2-rw-crumb-title">任务报告</span>
          ) : (
            <>
              <button
                type="button"
                onClick={handleSelectRollup}
                className="inline-flex h-[24px] shrink-0 items-center border-0 bg-transparent p-0 text-[13px] text-[var(--muted-foreground,var(--gs-text-muted))] hover:text-[var(--foreground,var(--gs-text-strong))] transition"
              >
                {target.kind === "creative_plan" ? "创意方案" : "任务报告"}
              </button>
              <span aria-hidden="true" className="gs-v2-rw-crumb-sep">
                /
              </span>
              <span
                title={
                  activeReport?.title ??
                  activeLegacyArtifact?.title ??
                  activeCreativePlan?.title ??
                  ""
                }
                className="gs-v2-rw-crumb-title min-w-0 truncate"
              >
                {activeReport?.title ??
                  activeLegacyArtifact?.title ??
                  activeCreativePlan?.title ??
                  "详情"}
              </span>
            </>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {target.kind === "task" && activeReport ? (
            <>
              <IconActionButton
                testId="reports-header-open-diff-btn"
                icon="file-diff"
                label="代码 Diff"
                disabled={!preferredDiffFile}
                onClick={() => {
                  if (preferredDiffFile) {
                    handleOpenChangedFileDiff(preferredDiffFile);
                  }
                }}
              />
              <IconActionButton
                testId="task-report-annotations-toggle"
                icon="annotate"
                label={
                  activeTargetOpenAnnotationCount > 0
                    ? `批注 (${activeTargetOpenAnnotationCount})`
                    : "划词批注"
                }
                dotTone={activeTargetOpenAnnotationCount > 0 ? "warning" : null}
                active={annotationsOpen && !annotatingArtifactPath}
                onClick={() => {
                  setAnnotatingArtifactPath(null);
                  setDrawerFocusAnnotationId(null);
                  setAnnotationsOpen((v) => !v);
                }}
              />
              <IconActionButton
                ref={headerMoreBtnRef}
                testId="reports-header-more-btn"
                icon="more-horizontal"
                label="更多操作"
                active={headerMoreOpen}
                onClick={() => setHeaderMoreOpen((v) => !v)}
              />
              <Menu
                open={headerMoreOpen}
                anchorRef={headerMoreBtnRef}
                ignoreOutsideRefs={[headerMoreBtnRef]}
                align="end"
                testId="reports-header-more-menu"
                ariaLabel="报告操作菜单"
                items={headerMoreMenuItems}
                onClose={() => setHeaderMoreOpen(false)}
              />
              {activeTargetOpenAnnotationCount > 0 && !annotationsOpen && (
                <Button
                  variant="primary"
                  size="md"
                  testId="reports-header-convert-btn"
                  onClick={() => {
                    const firstOpen =
                      drawerAnnotationsController.annotations.find(
                        (a) => a.status === "open",
                      );
                    handleOpenAnnotationsDrawer(firstOpen?.id);
                  }}
                >
                  转总控 ({activeTargetOpenAnnotationCount})
                </Button>
              )}
            </>
          ) : target.kind === "legacy_artifact" && activeLegacyArtifact ? (
            <>
              <IconActionButton
                testId="legacy-artifact-annotations-toggle"
                icon="annotate"
                label={
                  activeTargetOpenAnnotationCount > 0
                    ? `批注 (${activeTargetOpenAnnotationCount})`
                    : "划词批注"
                }
                dotTone={activeTargetOpenAnnotationCount > 0 ? "warning" : null}
                active={annotationsOpen}
                onClick={() => {
                  setDrawerFocusAnnotationId(null);
                  setAnnotationsOpen((v) => !v);
                }}
              />
              <IconActionButton
                ref={headerMoreBtnRef}
                testId="reports-header-more-btn"
                icon="more-horizontal"
                label="更多操作"
                active={headerMoreOpen}
                onClick={() => setHeaderMoreOpen((v) => !v)}
              />
              <Menu
                open={headerMoreOpen}
                anchorRef={headerMoreBtnRef}
                ignoreOutsideRefs={[headerMoreBtnRef]}
                align="end"
                testId="reports-header-more-menu"
                ariaLabel="产物操作菜单"
                items={headerMoreMenuItems}
                onClose={() => setHeaderMoreOpen(false)}
              />
              {activeTargetOpenAnnotationCount > 0 && !annotationsOpen && (
                <Button
                  variant="primary"
                  size="md"
                  testId="reports-header-convert-btn"
                  onClick={() => {
                    const firstOpen =
                      drawerAnnotationsController.annotations.find(
                        (a) => a.status === "open",
                      );
                    handleOpenAnnotationsDrawer(firstOpen?.id);
                  }}
                >
                  转总控 ({activeTargetOpenAnnotationCount})
                </Button>
              )}
            </>
          ) : (
            <IconActionButton
              testId="reports-header-refresh-btn"
              icon="refresh"
              label="刷新任务报告"
              loading={loading}
              onClick={() => void loadReports({ showLoading: true })}
            />
          )}
          {hasRightDockUtilityCluster && <RightDockUtilityCluster showDivider />}
        </div>
      </header>

      <div className="gs-split-layout gs-split-pane flex flex-1 min-h-0 min-w-0 flex-col lg:flex-row w-full overflow-hidden">
      {/* 移动端 (<1024px) 任务报告索引与筛选栏；桌面 >=1024px 统一由 Col 2 DocsCol2Panel 承载 */}
      {!isLgDesktop && (
      <aside
        className={`gs-wiki-sidebar gs-split-aside-wide gs-v2-reports-aside relative w-full min-w-0 min-h-0 overflow-hidden overflow-x-hidden shrink-0 flex-col border-b ${
          mobilePane === "reader" ? "hidden" : "flex flex-1"
        }`}
      >
        <div className="gs-wiki-header gs-v2-rw-aside-header shrink-0 px-3 pt-2.5 pb-2 lg:px-3 lg:pt-3 lg:pb-2 flex flex-col gap-2 min-w-0">
          {/* 移动端文档视图切换（任务报告 | 项目 Wiki） */}
          <div
            role="tablist"
            aria-label="文档视图切换"
            data-testid="mobile-docs-domain-switcher"
            className="gs-mobile-docs-switcher flex items-center gap-1 rounded-[8px] p-0.5 lg:hidden"
          >
            <button
              type="button"
              role="tab"
              aria-selected={true}
              data-testid="mobile-docs-switch-reports"
              data-active="true"
              className="gs-mobile-docs-switcher-tab inline-flex min-h-[36px] flex-1 items-center justify-center gap-1.5 rounded-[6px] border-0 px-2.5 text-[12px] font-semibold text-[var(--foreground,var(--gs-text-strong))] transition-colors"
            >
              <StudioIcon name="file-text" size="xs" aria-hidden />
              <span>任务报告</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={false}
              data-testid="mobile-docs-switch-wiki"
              data-active="false"
              onClick={() => openProjectView?.(projectId, "knowledge", { navigationMode: "peer" })}
              className="inline-flex min-h-[36px] flex-1 items-center justify-center gap-1.5 rounded-[6px] border-0 bg-transparent px-2.5 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:text-[var(--foreground,var(--gs-text-strong))]"
            >
              <StudioIcon name="book-open" size="xs" aria-hidden />
              <span>项目 Wiki</span>
            </button>
          </div>
          {/* 第 1 行：单行带 / 键帽提示搜索框 + 行内刷新 */}
          <div className="flex items-center gap-1.5 min-w-0">
            <div className="gs-wiki-search-shell relative flex flex-1 min-w-0 items-center rounded-lg">
              <StudioIcon
                name="search"
                size="sm"
                tone="muted"
                className="pointer-events-none absolute left-2.5"
              />
              <input
                ref={searchInputRef}
                type="text"
                data-testid="task-reports-search-input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索报告、决策或选型…"
                className="w-full bg-transparent pl-8 pr-7 py-2 sm:py-1.5 text-base sm:text-[12px] text-[var(--gs-text)] placeholder:text-[var(--gs-text-muted)] focus:outline-none"
              />
              {query ? (
                <button
                  type="button"
                  aria-label="清空搜索"
                  onClick={() => setQuery("")}
                  className="gs-icon-btn absolute right-1.5 inline-flex h-[24px] w-[24px] items-center justify-center rounded gs-text-muted"
                >
                  <StudioIcon name="close" size="xs" />
                </button>
              ) : (
                <kbd
                  aria-hidden="true"
                  className="pointer-events-none absolute right-2 hidden sm:inline-flex h-4 min-w-4 items-center justify-center rounded border border-[var(--gs-border)] px-1 font-mono text-[11px] gs-text-muted"
                >
                  /
                </kbd>
              )}
            </div>
            <IconActionButton
              testId="reports-aside-refresh-btn"
              size="sm"
              icon="refresh"
              label="刷新列表"
              loading={loading}
              onClick={() => void loadReports({ showLoading: true })}
            />
          </div>

          {/* 第 3 行：零边框纯文字筛选/排序行 */}
          <div className="flex items-center justify-between gap-2 min-w-0">
            <button
              ref={filterBtnRef}
              type="button"
              data-testid="reports-filter-trigger"
              aria-haspopup="dialog"
              aria-expanded={filterPopoverOpen}
              data-active={filterPopoverOpen || activeFilterCount > 0 ? "true" : "false"}
              onClick={() => setFilterPopoverOpen((v) => !v)}
              className="gs-v3-quiet-filter-trigger min-w-0"
            >
              <span className="truncate">{filterTriggerSummary}</span>
              {activeFilterCount > 0 && (
                <span className="tabular-nums text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
                  ({activeFilterCount})
                </span>
              )}
              <StudioIcon name="chevron-down" size="xs" className="shrink-0 opacity-70" />
            </button>

            <button
              type="button"
              data-testid="reports-sort-toggle"
              title="切换报告排序方式"
              onClick={() =>
                setSortBy((cur) => {
                  const idx = SORT_CYCLE_ORDER.indexOf(cur);
                  return SORT_CYCLE_ORDER[(idx + 1) % SORT_CYCLE_ORDER.length];
                })
              }
              className="gs-v3-quiet-sort-btn shrink-0"
            >
              {SORT_LABELS[sortBy]}
            </button>
          </div>

          {hasFiltersActive && (
            <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))] min-w-0">
              <span className="truncate tabular-nums">
                命中 {filteredReports.length} / {reports.length} 份报告
              </span>
              <button
                type="button"
                data-testid="reports-inline-reset-filters"
                onClick={() => {
                  resetReportFilters();
                  setQuery("");
                }}
                className="border-0 bg-transparent px-1 py-0 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:text-[var(--foreground,var(--gs-text-strong))] shrink-0"
              >
                清空
              </button>
            </div>
          )}

          <ReportsFilterPopover
            open={filterPopoverOpen}
            anchorRef={filterBtnRef}
            onClose={() => setFilterPopoverOpen(false)}
            statusFilter={statusFilter}
            onStatusChange={setStatusFilter}
            sourceFilter={sourceFilter}
            onSourceChange={setSourceFilter}
            reportTypeFilter={reportTypeFilter}
            onReportTypeChange={setReportTypeFilter}
            sortBy={sortBy}
            onSortChange={setSortBy}
            reportTypeCounts={reportTypeCounts}
            structuredCount={summary?.structuredReportsCount ?? 0}
            totalCount={reports.length}
            onReset={resetReportFilters}
          />
        </div>

        {/* 左侧可滚动列表 */}
        <div
          ref={listScrollRef}
          data-testid="task-reports-list-scroll"
          className="flex-1 min-w-0 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain [scrollbar-gutter:stable] gs-scroll-pane gs-scroll-feather px-2.5 py-3 flex flex-col gap-4"
        >
          {error && (
            <div
              data-testid="reports-error-state"
              className="gs-callout gs-callout-danger shrink-0 rounded-xl p-2 space-y-2"
            >
              <ErrorState
                size="sm"
                title="任务报告加载失败"
                message={error}
                testId="reports-error-card"
              />
              <div className="flex justify-end px-2 pb-1">
                <button
                  type="button"
                  data-testid="task-reports-retry-button"
                  disabled={loading}
                  onClick={() => void loadReports({ showLoading: true })}
                  className="gs-btn-ghost shrink-0 h-[28px] rounded-[6px] border-0 px-2.5 text-[11px] font-medium disabled:opacity-50"
                >
                  重试
                </button>
              </div>
            </div>
          )}

          {/* 置顶入口：项目任务报告汇总 */}
          <button
            type="button"
            data-testid="task-reports-rollup-tab"
            data-selected={target.kind === "rollup" ? "true" : "false"}
            aria-current={target.kind === "rollup" ? "page" : undefined}
            onClick={handleSelectRollup}
            title="项目任务报告汇总"
            className="gs-wiki-doc-row gs-no-press shrink-0 w-full min-w-0 max-w-full rounded-lg pl-2.5 pr-2.5 py-2 text-left flex flex-col items-stretch overflow-hidden gap-0.5"
          >
            <div className="flex w-full items-center justify-between gap-2 min-w-0">
              <span className="inline-flex flex-1 min-w-0 overflow-hidden items-center gap-2 text-[13px] font-semibold text-[var(--gs-text)]">
                <StudioIcon name="layers" size="sm" tone="muted" className="shrink-0" />
                <span className="truncate">项目任务报告汇总</span>
              </span>
            </div>
            <div
              title="核心决策、技术选型与过程产物总览"
              className="w-full min-w-0 truncate text-[11px] gs-text-muted pl-[22px]"
            >
              核心决策、技术选型与过程产物总览
            </div>
          </button>

          {/* 创意报告列表（仅在存在创意报告时展示，零空块噪音） */}
          {creativePlans.length > 0 && (
            <section
              data-testid="creative-reports-sidebar-section"
              className="flex flex-col gap-1 min-w-0 shrink-0"
            >
              <div className="gs-wiki-section-header">
                <span className="gs-section-label min-w-0 truncate">创意报告</span>
                <span className="font-mono text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))] shrink-0">
                  {creativePlans.length}
                </span>
              </div>
              <div className="gs-wiki-doc-list">
                {creativePlans.map((plan) => {
                  const selected =
                    target.kind === "creative_plan" && target.planId === plan.id;
                  const converted = isExplorePlanConverted(plan);
                  const openCount =
                    annotationCountsMap[
                      makeAnnotationCountKey("explore_plan", plan.id)
                    ]?.openCount ?? 0;
                  return (
                    <button
                      key={plan.id}
                      type="button"
                      data-testid={`creative-report-sidebar-item-${plan.id}`}
                      data-selected={selected ? "true" : "false"}
                      onClick={() => {
                        setSelectedTaskReportId(null);
                        setSelectedCreativePlanId?.(plan.id);
                        setTarget({ kind: "creative_plan", planId: plan.id });
                        setEditing(false);
                        setAnnotationsOpen(false);
                        if (typeof window !== "undefined" && window.innerWidth < 1024) {
                          setMobilePane("reader");
                        }
                      }}
                      className="gs-wiki-doc-row gs-no-press w-full min-w-0 rounded-xl px-2.5 py-2 text-left flex flex-col items-stretch gap-1 overflow-hidden"
                    >
                      <div className="flex items-center justify-between gap-1.5 min-w-0">
                        <span className="inline-flex min-w-0 flex-1 items-center gap-1.5 text-[12px] font-medium text-[var(--gs-text)]">
                          <StudioIcon name="lightbulb" size="xs" weight="duotone" tone="muted" className="shrink-0" />
                          <span className="truncate">{plan.title}</span>
                        </span>
                        <span className="shrink-0 font-mono text-[11px] gs-text-muted tabular-nums">
                          v{plan.revision}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-1.5 pl-4 text-[11px] gs-text-muted min-w-0">
                        <span className="inline-flex items-center gap-1 min-w-0">
                          {plan.revising && !converted && (
                            <span className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--gs-success)] gs-dot-breathe" />
                          )}
                          <span className="truncate">
                            {plan.revising && !converted
                              ? "修订中"
                              : converted
                                ? "已定稿转工单"
                                : plan.status === "ready"
                                  ? "待审阅"
                                  : "构思中"}
                          </span>
                        </span>
                        {!converted && openCount > 0 && (
                          <span className="gs-status-text-warning shrink-0 text-[11px] tabular-nums">
                            {openCount} 批注
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* 任务报告列表 */}
          <section className="flex flex-col gap-1 min-w-0 shrink-0">
            <div className="gs-wiki-section-header">
              <span className="gs-section-label min-w-0 truncate">各任务报告明细</span>
              <span className="font-mono text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))] shrink-0">
                {filteredReports.length}
              </span>
            </div>

            {loading && reports.length === 0 ? (
              <div className="flex flex-col gap-2 px-1 py-1">
                {[0, 1, 2].map((i) => (
                  <div
                    key={i}
                    className="rounded-lg border border-[var(--gs-border-subtle)] px-3 py-2.5 flex flex-col gap-2"
                  >
                    <div className="gs-wiki-skeleton h-3.5 w-3/4" />
                    <div className="gs-wiki-skeleton h-2.5 w-1/2" />
                  </div>
                ))}
              </div>
            ) : filteredReports.length === 0 ? (
              <div data-testid="reports-empty-state" className="px-2 py-6">
                <EmptyState
                  icon="file-text"
                  title={reports.length === 0 ? "暂无任务报告" : "没有匹配当前筛选条件的报告"}
                  description={
                    reports.length === 0
                      ? "执行任务后将自动生成结构化验收报告与工件列表。"
                      : "请尝试切换筛选条件或关键词。"
                  }
                />
              </div>
            ) : (
              <div className="gs-wiki-doc-list">
                {filteredReports.map((rep) => {
                  const selected =
                    target.kind === "task" && target.taskId === rep.taskId;
                  const unreadCompletion =
                    !selected &&
                    (isCompletedJobUnread?.(projectId, {
                      id: rep.taskId,
                      status: rep.status,
                      finishedAt: rep.finishedAt,
                      updatedAt: rep.updatedAt,
                    }) ??
                      false);
                  const statusMeta = getStatusMeta(rep.status, unreadCompletion);
                  const { reportType } = resolveClientReportType(rep);
                  const typeSpec = getTaskReportTypeSpec(reportType);
                  const typeIcon = getReportTypeIcon(reportType);
                  const openAnnCount =
                    annotationCountsMap[
                      makeAnnotationCountKey("task_report", rep.taskId)
                    ]?.openCount ?? 0;
                  const shortRef = formatReportShortRef(rep.taskId);
                  const relativeTime = formatRelativeReportTime(
                    rep.updatedAt || rep.finishedAt || rep.createdAt,
                  );
                  const ownerLabel = rep.roleLabel || typeSpec.shortLabel;
                  const listCardId = `report:${rep.taskId}`;
                  const contextSelected = selectedCardId === listCardId;
                  return (
                    <button
                      key={rep.taskId}
                      type="button"
                      data-testid="task-report-item"
                      data-task-id={rep.taskId}
                      data-report-type={reportType}
                      data-selected={selected ? "true" : "false"}
                      data-card-selected={contextSelected ? "true" : "false"}
                      aria-current={selected ? "page" : undefined}
                      data-unread-completion={unreadCompletion ? "true" : "false"}
                      onClick={() => handleSelectTask(rep.taskId)}
                      onContextMenu={(e) =>
                        handleOpenReportItemContextMenu(e, rep)
                      }
                      title={rep.title}
                      className={`gs-wiki-doc-row gs-no-press shrink-0 w-full min-w-0 max-w-full rounded-lg pl-3 pr-2.5 py-2.5 text-left flex flex-col items-stretch overflow-hidden gap-1 ${
                        contextSelected ? "gs-quote-card-selected" : ""
                      }`}
                    >
                      <div className="flex w-full items-start gap-2 min-w-0">
                        <span className="mt-[3px] shrink-0 flex items-center">
                          {rep.status === "done" && !unreadCompletion ? (
                            <StudioIcon name={typeIcon} size="xs" tone="muted" className="shrink-0" />
                          ) : (
                            <StatusSignalIndicator
                              signal={statusMeta.signal}
                              showQuietIcon
                            />
                          )}
                        </span>
                        <span
                          title={rep.title}
                          className={`min-w-0 flex-1 line-clamp-2 text-[13px] leading-[18px] break-words ${
                            selected ? "font-semibold" : "font-medium"
                          }`}
                        >
                          {rep.title}
                        </span>
                      </div>
                      <div className="flex w-full items-center justify-between gap-2 min-w-0 text-[11px] gs-text-muted pl-[18px]">
                        <span className="min-w-0 flex-1 inline-flex items-center gap-1 overflow-hidden">
                          <span className="shrink-0 font-mono tabular-nums">
                            {shortRef}
                          </span>
                          <span aria-hidden="true" className="shrink-0 opacity-50">·</span>
                          <span title={ownerLabel} className="min-w-0 truncate">
                            {ownerLabel}
                          </span>
                          {relativeTime && (
                            <>
                              <span aria-hidden="true" className="shrink-0 opacity-50">·</span>
                              <span className="shrink-0 tabular-nums">
                                {relativeTime}
                              </span>
                            </>
                          )}
                        </span>
                        {openAnnCount > 0 && (
                          <span
                            title="待处理批注数"
                            className="inline-flex items-center gap-0.5 shrink-0 gs-status-text-warning font-mono tabular-nums"
                          >
                            <StudioIcon name="annotate" size="xs" className="shrink-0" />
                            <span>{openAnnCount}</span>
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* 历史/未关联过程产物归档（被 Wiki 准入边界隔离） */}
          {unlinkedArtifacts.length > 0 && (
            <section
              data-testid="task-reports-legacy-artifacts"
              className="flex flex-col gap-1 min-w-0 shrink-0 pt-3 border-t border-[var(--gs-wiki-hairline)]"
            >
              <div className="gs-wiki-section-header min-w-0">
                <span className="inline-flex flex-1 min-w-0 overflow-hidden items-center gap-1.5 gs-section-label">
                  <StudioIcon name="archive" size="xs" tone="muted" className="shrink-0" />
                  <span className="truncate">过程产物归档</span>
                </span>
                <span className="font-mono text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))] shrink-0">
                  {unlinkedArtifacts.length}
                </span>
              </div>
              <div className="gs-wiki-doc-list">
                {unlinkedArtifacts.map((art) => {
                  const selected =
                    target.kind === "legacy_artifact" && target.path === art.path;
                  const legacyCardId = `legacy:${art.path}`;
                  const contextSelected = selectedCardId === legacyCardId;
                  return (
                    <button
                      key={art.path}
                      type="button"
                      data-testid={`legacy-artifact-item-${art.path}`}
                      data-selected={selected ? "true" : "false"}
                      data-card-selected={contextSelected ? "true" : "false"}
                      aria-current={selected ? "page" : undefined}
                      onClick={() => handleSelectLegacyArtifact(art.path)}
                      onContextMenu={(e) =>
                        handleOpenLegacyItemContextMenu(e, art)
                      }
                      title={`${art.title}\n${art.path}`}
                      className={`gs-wiki-doc-row gs-no-press shrink-0 w-full min-w-0 max-w-full rounded-lg pl-3 pr-2.5 py-2 text-left flex flex-col items-stretch overflow-hidden gap-1 ${
                        contextSelected ? "gs-quote-card-selected" : ""
                      }`}
                    >
                      <div className="flex w-full items-center justify-between gap-2 min-w-0">
                        <span className="inline-flex min-w-0 flex-1 items-center gap-1.5">
                          <StudioIcon
                            name={
                              art.kind === "image"
                                ? "image"
                                : art.kind === "video"
                                  ? "video"
                                  : art.kind === "audio"
                                    ? "audio"
                                    : "file-text"
                            }
                            size="xs"
                            tone="muted"
                            className="shrink-0"
                          />
                          <span
                            title={art.title}
                            className="min-w-0 flex-1 truncate text-[12px] font-medium text-[var(--gs-text)]"
                          >
                            {art.title}
                          </span>
                        </span>
                      </div>
                      <span
                        title={`${EXCLUSION_REASON_LABELS[art.exclusionReason]} · ${art.path}`}
                        className="block w-full min-w-0 truncate text-[11px] gs-text-muted pl-[18px]"
                      >
                        {EXCLUSION_REASON_LABELS[art.exclusionReason]} · {art.path}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}
        </div>

      </aside>
      )}

      {/* Mobile 44px 单层阅读顶栏（固定在滚动容器外，零双顶栏） */}
      {!isLgDesktop && mobilePane === "reader" && (
        <header
          data-testid="mobile-top-bar"
          className="gs-v3-mobile-report-bar lg:hidden"
        >
          <button
            type="button"
            data-testid="reports-mobile-back-to-list"
            onClick={() => {
              if (typeof exitMobileSubPane === "function") {
                exitMobileSubPane("reports");
              } else {
                setMobilePane("list");
              }
            }}
            className="gs-v3-mobile-back-btn"
          >
            <StudioIcon name="chevron-left" size="sm" />
            <span>返回</span>
          </button>

          <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
            {target.kind === "task"
              ? (activeReport?.title ?? "任务报告")
              : target.kind === "legacy_artifact"
                ? (activeLegacyArtifact?.title ?? "过程产物")
                : target.kind === "creative_plan"
                  ? (activeCreativePlan?.title ?? "创意报告")
                  : "项目任务报告汇总"}
          </span>

          {target.kind === "task" && activeReport ? (
            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                data-testid="reports-mobile-annotations-btn"
                aria-label={toggleButtonLabel}
                title={toggleButtonLabel}
                onClick={() => {
                  setAnnotatingArtifactPath(null);
                  setDrawerFocusAnnotationId(null);
                  setAnnotationsOpen((v) => !v);
                }}
                className="gs-mob-icon-btn relative"
              >
                <StudioIcon name="annotate" size="sm" />
                {activeTargetOpenAnnotationCount > 0 && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute top-[6px] right-[6px] h-[6px] w-[6px] rounded-full bg-[var(--warning,var(--gs-warning))]"
                  />
                )}
              </button>
              <MobileActionOverflowMenu
                borderless
                testId="reports-mobile-more-actions"
                ariaLabel="报告更多操作"
                items={[
                  ...(preferredDiffFile
                    ? [
                        {
                          id: "diff",
                          label: "代码 Diff",
                          icon: "file-diff" as const,
                          onClick: () => handleOpenChangedFileDiff(preferredDiffFile),
                        },
                      ]
                    : []),
                  {
                    id: "edit",
                    label: editing ? "编辑中" : "编辑/补充",
                    icon: "edit",
                    onClick: handleStartEdit,
                  },
                  {
                    id: "copy",
                    label: copiedMarkdown ? "已复制 Markdown" : "复制 Markdown",
                    icon: copiedMarkdown ? "check" : "copy",
                    onClick: handleCopyMarkdown,
                  },
                  {
                    id: "session",
                    label:
                      activeReport.status === "running" ||
                      activeReport.status === "starting" ||
                      activeReport.status === "queued" ||
                      activeReport.status === "needs_input"
                        ? "进入实时会话"
                        : "会话回看",
                    icon: "message",
                    onClick: () =>
                      openWorkerLiveSession(activeReport.taskId, {
                        projectId,
                        returnView: "reports",
                        target: "center",
                      }),
                  },
                ]}
              />
            </div>
          ) : target.kind === "legacy_artifact" && activeLegacyArtifact ? (
            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                data-testid="reports-mobile-annotations-btn"
                aria-label={toggleButtonLabel}
                title={toggleButtonLabel}
                onClick={() => {
                  setDrawerFocusAnnotationId(null);
                  setAnnotationsOpen((v) => !v);
                }}
                className="gs-mob-icon-btn relative"
              >
                <StudioIcon name="annotate" size="sm" />
                {activeTargetOpenAnnotationCount > 0 && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute top-[6px] right-[6px] h-[6px] w-[6px] rounded-full bg-[var(--warning,var(--gs-warning))]"
                  />
                )}
              </button>
              {activeLegacyArtifact.kind === "markdown" && (
                <MobileActionOverflowMenu
                  borderless
                  testId="reports-mobile-more-actions"
                  ariaLabel="产物更多操作"
                  items={[
                    {
                      id: "promote",
                      label:
                        promotingPath === activeLegacyArtifact.path
                          ? "提权中…"
                          : "提权纳入 Wiki",
                      icon: "book-open",
                      disabled: promotingPath === activeLegacyArtifact.path,
                      onClick: () =>
                        void handlePromoteArtifactToWiki(
                          activeLegacyArtifact.path,
                        ),
                    },
                  ]}
                />
              )}
            </div>
          ) : null}
        </header>
      )}

      {/* 右侧主画布：项目汇总 / 单任务结构化报告 / 历史过程产物 */}
      <main
        ref={attachMainRef}
        className={`gs-split-main gs-v2-rw-reader flex-1 min-w-0 min-h-0 flex-col overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane gs-scroll-feather px-4 py-4 sm:px-8 sm:py-7 ${
          mobilePane === "list" ? "hidden lg:flex" : "flex"
        }`}
      >
        {isLgDesktop && error && (
          <div
            data-testid="reports-error-state"
            className="gs-callout gs-callout-danger mx-auto mb-4 w-full max-w-[760px] shrink-0 rounded-xl p-2 space-y-2"
          >
            <ErrorState
              size="sm"
              title="任务报告加载失败"
              message={error}
              testId="reports-error-card"
            />
            <div className="flex justify-end px-2 pb-1">
              <button
                type="button"
                data-testid="task-reports-retry-button"
                disabled={loading}
                onClick={() => void loadReports({ showLoading: true })}
                className="gs-btn-ghost shrink-0 h-[28px] rounded-[6px] border-0 px-2.5 text-[11px] font-medium disabled:opacity-50"
              >
                重试
              </button>
            </div>
          </div>
        )}

        {/* ============ 视图 A：项目级任务报告汇总 ============ */}
        {target.kind === "rollup" && (
          <div
            data-testid="task-reports-rollup-view"
            className="mx-auto w-full max-w-[760px] min-w-0 flex flex-col gap-5 lg:gap-6 pb-10 gs-view-enter"
          >
            <header className="flex flex-wrap items-start justify-between gap-3 lg:gap-4 border-b border-[var(--gs-wiki-hairline)] pb-3.5 lg:pb-4 min-w-0">
              <div className="flex flex-col gap-1 min-w-0 flex-1 max-w-full">
                <div className="hidden lg:inline-flex items-center gap-2 min-w-0 max-w-full text-[11px] font-medium gs-text-muted">
                  <StudioIcon name="layers" size="xs" className="shrink-0" />
                  <span title={projectName} className="min-w-0 truncate">
                    {projectName}
                  </span>
                </div>
                <div className="flex items-center gap-2 min-w-0">
                  <h2 className="min-w-0 break-words text-[18px] lg:text-[22px] font-semibold tracking-[-0.02em] text-[var(--gs-text-strong)]">
                    项目任务报告汇总
                  </h2>
                  <StudioHelpTip
                    testId="reports-rollup-help"
                    title={UI_HELP_COPY.processArchiveIsolation.title}
                    content={UI_HELP_COPY.processArchiveIsolation.body}
                  />
                </div>
              </div>
            </header>

            {/* 4 格 KPI 指标条（Multica hairline 轻量卡片） */}
            <div className="gs-report-kpi-grid">
              <div className="gs-v2-rw-kpi-card gs-ring-hairline gs-squircle flex flex-col gap-1">
                <span className="text-[11px] gs-text-muted">任务报告总数</span>
                <div className="text-[20px] font-semibold tabular-nums text-[var(--foreground,var(--gs-text-strong))]">
                  {summary?.totalTasks ?? 0}
                </div>
                <span className="text-[11px] gs-text-muted tabular-nums">
                  已完成 {summary?.completedTasks ?? 0} · 覆盖{" "}
                  {summary?.coveragePercent ?? 0}%
                </span>
              </div>
              <div className="gs-v2-rw-kpi-card gs-ring-hairline gs-squircle flex flex-col gap-1">
                <span className="inline-flex items-center gap-1 text-[11px] gs-text-muted">
                  <span>结构化报告</span>
                  <StudioHelpTip
                    testId="reports-kpi-fivedim-help"
                    title={UI_HELP_COPY.fiveDimReport.title}
                    content={UI_HELP_COPY.fiveDimReport.body}
                  />
                </span>
                <div className="text-[20px] font-semibold tabular-nums text-[var(--foreground,var(--gs-text-strong))]">
                  {summary?.structuredReportsCount ?? 0}
                </div>
                <span className="text-[11px] gs-text-subtle">按任务类型结构化</span>
              </div>
              <div className="gs-v2-rw-kpi-card gs-ring-hairline gs-squircle flex flex-col gap-1">
                <span className="text-[11px] gs-text-muted">累计关键决策</span>
                <div className="text-[20px] font-semibold tabular-nums text-[var(--foreground,var(--gs-text-strong))]">
                  {summary?.totalDecisionsCount ?? 0}
                </div>
                <span className="text-[11px] gs-text-subtle">跨任务追溯</span>
              </div>
              <div className="gs-v2-rw-kpi-card gs-ring-hairline gs-squircle flex flex-col gap-1">
                <span className="text-[11px] gs-text-muted">技术选型 / 过程产物</span>
                <div className="text-[20px] font-semibold tabular-nums text-[var(--foreground,var(--gs-text-strong))]">
                  {summary?.totalTechChoicesCount ?? 0}
                  <span className="text-[15px] font-medium gs-text-muted">
                    {" "}
                    / {summary?.totalProcessArtifactsCount ?? 0}
                  </span>
                </div>
                <span className="text-[11px] gs-text-subtle">过程归档已隔离出 Wiki</span>
              </div>
            </div>

            {/* 近期视觉与交互成品 */}
            {(summary?.recentVisualDeliverables?.length ?? 0) > 0 && (
              <section className="gs-doc-section flex flex-col gap-3 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="inline-flex items-center gap-2 text-[15px] font-semibold text-[var(--gs-text-strong)]">
                    <StudioIcon name="image" size="sm" tone="muted" />
                    <span>近期视觉与交互成品</span>
                  </h3>
                  <span className="text-[11px] gs-text-muted tabular-nums">
                    {summary!.recentVisualDeliverables!.length} 项交付
                  </span>
                </div>
                <div
                  className={
                    summary!.recentVisualDeliverables!.length === 1
                      ? "grid grid-cols-1 gap-3 min-w-0"
                      : "gs-report-two-col min-w-0"
                  }
                >
                  {summary!.recentVisualDeliverables!.map((item) => {
                    const cardKey = `summary-visual:${item.taskId}`;
                    const cardSelected = selectedCardId === cardKey;
                    const matchedRep = reports.find(
                      (r) => r.taskId === item.taskId,
                    );
                    return (
                      <div
                        key={item.taskId}
                        data-card-selected={cardSelected ? "true" : "false"}
                        onClick={(e) => handleSummaryCardSelectClick(e, cardKey)}
                        onContextMenu={(e) => {
                          const textExcerpt =
                            matchedRep?.executiveSummary ||
                            item.summary ||
                            item.taskTitle;
                          handleOpenSummaryCardContextMenu(e, {
                            cardKey,
                            taskId: item.taskId,
                            title: matchedRep?.title || item.taskTitle || item.taskId,
                            roleLabel: matchedRep?.roleLabel,
                            excerpt: textExcerpt,
                            headerLabel: "近期视觉与交互成品",
                          });
                        }}
                        className={`gs-quote-card-selectable gs-v2-rw-card gs-ring-hairline gs-squircle rounded-xl p-3 flex flex-col gap-2 min-w-0 ${
                          cardSelected ? "gs-quote-card-selected" : ""
                        }`}
                      >
                      <div className="flex items-center justify-between gap-2 min-w-0">
                        <span className="shrink-0 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
                          {getTaskReportTypeSpec(item.reportType).shortLabel}
                        </span>
                        <button
                          type="button"
                          data-testid={`rollup-visual-open-report-${item.taskId}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenReportInRightDock(item.taskId, item.taskTitle);
                          }}
                          className="text-[11px] gs-text-muted hover:text-[var(--gs-text)] shrink-0"
                        >
                          查看详情 →
                        </button>
                      </div>
                      <div className="text-[13px] font-semibold text-[var(--gs-text-strong)] break-words">
                        {item.taskTitle}
                      </div>
                      <p className="text-xs gs-text-secondary break-words [overflow-wrap:anywhere] line-clamp-2">
                        {stripMarkdownForPreview(item.summary)}
                      </p>
                    </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* 近期策划与调研结论 */}
            {(summary?.recentDesignAndResearchHighlights?.length ?? 0) > 0 && (
              <section className="gs-doc-section flex flex-col gap-3 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="inline-flex items-center gap-2 text-[15px] font-semibold text-[var(--gs-text-strong)]">
                    <StudioIcon name="lightbulb" size="sm" tone="muted" />
                    <span>近期策划与调研结论</span>
                  </h3>
                  <span className="text-[11px] gs-text-muted tabular-nums">
                    {summary!.recentDesignAndResearchHighlights!.length} 条结论
                  </span>
                </div>
                <div className="flex flex-col divide-y divide-[var(--border,var(--gs-hairline))] min-w-0">
                  {summary!.recentDesignAndResearchHighlights!.map((item) => {
                    const cardKey = `summary-design:${item.taskId}`;
                    const cardSelected = selectedCardId === cardKey;
                    return (
                      <div
                        key={item.taskId}
                        data-card-selected={cardSelected ? "true" : "false"}
                        onClick={(e) => handleSummaryCardSelectClick(e, cardKey)}
                        onContextMenu={(e) =>
                          handleOpenSummaryCardContextMenu(e, {
                            cardKey,
                            taskId: item.taskId,
                            title: item.taskTitle,
                            excerpt: e.currentTarget.textContent || item.taskTitle,
                            headerLabel: "近期策划与调研结论",
                          })
                        }
                        className={`gs-quote-card-selectable py-2.5 first:pt-1 last:pb-1 flex flex-col gap-1 min-w-0 rounded-[6px] px-2 ${
                          cardSelected ? "gs-quote-card-selected" : ""
                        }`}
                      >
                      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="shrink-0 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
                            {getTaskReportTypeSpec(item.reportType).shortLabel}
                          </span>
                          <span className="text-[13px] font-semibold text-[var(--gs-text-strong)] break-words">
                            {item.taskTitle}
                          </span>
                        </div>
                        <button
                          type="button"
                          data-testid={`rollup-design-open-report-${item.taskId}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenReportInRightDock(item.taskId, item.taskTitle);
                          }}
                          className="text-[11px] gs-text-muted hover:text-[var(--gs-text)] shrink-0"
                        >
                          查看详情 →
                        </button>
                      </div>
                      <p className="text-xs text-[var(--gs-text)] break-words [overflow-wrap:anywhere] line-clamp-2">
                        {stripMarkdownForPreview(item.headline)}
                      </p>
                      {item.detail && (
                        <p className="text-[11px] gs-text-muted break-words [overflow-wrap:anywhere] line-clamp-2">
                          {stripMarkdownForPreview(item.detail)}
                        </p>
                      )}
                    </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* 近期 QA 验收与排错动态 */}
            {(summary?.recentQaAndBugfixHighlights?.length ?? 0) > 0 && (
              <section className="gs-doc-section flex flex-col gap-3 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="inline-flex items-center gap-2 text-[15px] font-semibold text-[var(--gs-text-strong)]">
                    <StudioIcon name="shield-check" size="sm" tone="muted" />
                    <span>近期 QA 验收与排错动态</span>
                  </h3>
                </div>
                <div className="flex flex-col divide-y divide-[var(--border,var(--gs-hairline))] min-w-0">
                  {summary!.recentQaAndBugfixHighlights!.map((item) => {
                    const cardKey = `summary-qa:${item.taskId}`;
                    const cardSelected = selectedCardId === cardKey;
                    return (
                      <div
                        key={item.taskId}
                        data-card-selected={cardSelected ? "true" : "false"}
                        onClick={(e) => handleSummaryCardSelectClick(e, cardKey)}
                        onContextMenu={(e) =>
                          handleOpenSummaryCardContextMenu(e, {
                            cardKey,
                            taskId: item.taskId,
                            title: item.taskTitle,
                            excerpt: e.currentTarget.textContent || item.taskTitle,
                            headerLabel: "近期 QA 验收与排错动态",
                          })
                        }
                        className={`gs-quote-card-selectable py-2.5 first:pt-1 last:pb-1 flex flex-col gap-1 min-w-0 rounded-[6px] px-2 ${
                          cardSelected ? "gs-quote-card-selected" : ""
                        }`}
                      >
                      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className={`shrink-0 text-[11px] font-semibold ${getRollupQaBadgeTextClass(item.badgeLabel)}`}>
                            {item.badgeLabel}
                          </span>
                          <span className="text-[13px] font-semibold text-[var(--gs-text-strong)] break-words">
                            {item.taskTitle}
                          </span>
                        </div>
                        <button
                          type="button"
                          data-testid={`rollup-qa-open-report-${item.taskId}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenReportInRightDock(item.taskId, item.taskTitle);
                          }}
                          className="text-[11px] gs-text-muted hover:text-[var(--gs-text)] shrink-0"
                        >
                          查看详情 →
                        </button>
                      </div>
                      <p className="text-xs text-[var(--gs-text)] break-words [overflow-wrap:anywhere] line-clamp-2">
                        {stripMarkdownForPreview(item.headline)}
                      </p>
                      {item.detail && (
                        <p className="text-[11px] gs-text-muted break-words [overflow-wrap:anywhere] line-clamp-2">
                          {stripMarkdownForPreview(item.detail)}
                        </p>
                      )}
                    </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* 核心决策汇总 */}
            <section className="gs-doc-section flex flex-col gap-3.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="inline-flex items-center gap-2 text-[15px] font-semibold text-[var(--gs-text-strong)]">
                  <StudioIcon name="shield-check" size="sm" tone="muted" />
                  <span>跨任务关键决策汇总</span>
                </h3>
                <span className="text-[11px] gs-text-muted tabular-nums">
                  {summary?.recentDecisions.length ?? 0} 条近期决策
                </span>
              </div>
              {!summary || summary.recentDecisions.length === 0 ? (
                <p className="text-xs gs-text-muted">
                  暂无结构化决策记录。
                </p>
              ) : (
                <div className="flex flex-col divide-y divide-[var(--border,var(--gs-hairline))] min-w-0">
                  {summary.recentDecisions.map((d, idx) => {
                    const cardKey = `summary-decision:${d.taskId}:${idx}`;
                    const cardSelected = selectedCardId === cardKey;
                    return (
                      <div
                        key={`${d.taskId}-${idx}`}
                        data-card-selected={cardSelected ? "true" : "false"}
                        onClick={(e) => handleSummaryCardSelectClick(e, cardKey)}
                        onContextMenu={(e) =>
                          handleOpenSummaryCardContextMenu(e, {
                            cardKey,
                            taskId: d.taskId,
                            title: `${d.title}（${d.taskTitle}）`,
                            excerpt: `${d.decision}${d.rationale ? ` | 理由：${d.rationale}` : ""}`,
                            headerLabel: "关键决策与取舍",
                          })
                        }
                        className={`gs-quote-card-selectable py-2.5 first:pt-1 last:pb-1 flex flex-col gap-1.5 min-w-0 rounded-[6px] px-2 ${
                          cardSelected ? "gs-quote-card-selected" : ""
                        }`}
                      >
                      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1 max-w-full">
                          <span className="min-w-0 max-w-full break-words [overflow-wrap:anywhere] text-[13px] font-semibold text-[var(--gs-text-strong)]">
                            {d.title}
                          </span>
                          <span className="shrink-0 text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
                            {OWNER_LABEL_MAP[d.owner] ?? d.owner}
                          </span>
                        </div>
                        <button
                          type="button"
                          data-testid={`rollup-decision-open-report-${d.taskId}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenReportInRightDock(d.taskId, d.taskTitle);
                          }}
                          className="text-[11px] gs-text-muted hover:text-[var(--gs-text)] inline-flex items-center gap-1 max-w-full min-w-0"
                        >
                          <span className="max-w-[260px] truncate">
                            {d.taskTitle}
                          </span>
                          <StudioIcon name="arrow-right" size="xs" className="shrink-0" />
                        </button>
                      </div>
                      <p className="text-xs text-[var(--gs-text)] leading-relaxed break-words [overflow-wrap:anywhere]">
                        {d.decision}
                      </p>
                      {d.rationale && (
                        <p className="text-[12px] gs-text-muted leading-relaxed break-words [overflow-wrap:anywhere]">
                          理由：{d.rationale}
                        </p>
                      )}
                    </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* 技术选型汇总 */}
            <section className="gs-doc-section flex flex-col gap-3.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="inline-flex items-center gap-2 text-[15px] font-semibold text-[var(--gs-text-strong)]">
                  <StudioIcon name="cpu" size="sm" tone="muted" />
                  <span>技术方案与选型理由汇总</span>
                </h3>
                <span className="text-[11px] gs-text-muted tabular-nums">
                  {summary?.recentTechChoices.length ?? 0} 项选型
                </span>
              </div>
              {!summary || summary.recentTechChoices.length === 0 ? (
                <p className="text-xs gs-text-muted">暂无技术选型记录。</p>
              ) : (
                <div
                  className={
                    summary.recentTechChoices.length === 1
                      ? "grid grid-cols-1 gap-3 min-w-0"
                      : "gs-report-two-col"
                  }
                >
                  {summary.recentTechChoices.map((tc, idx) => {
                    const cardKey = `summary-tech:${tc.taskId}:${idx}`;
                    const cardSelected = selectedCardId === cardKey;
                    return (
                      <div
                        key={`${tc.taskId}-${idx}`}
                        data-card-selected={cardSelected ? "true" : "false"}
                        onClick={(e) => handleSummaryCardSelectClick(e, cardKey)}
                        onContextMenu={(e) =>
                          handleOpenSummaryCardContextMenu(e, {
                            cardKey,
                            taskId: tc.taskId,
                            title: tc.topic,
                            excerpt: `选定：${tc.chosen} | 理由：${tc.rationale}`,
                            headerLabel: "技术方案与选型",
                          })
                        }
                        className={`gs-quote-card-selectable border-t border-[var(--border,var(--gs-hairline))] pt-2.5 pb-1 flex flex-col gap-1.5 min-w-0 rounded-[6px] px-2 ${
                          cardSelected ? "gs-quote-card-selected" : ""
                        }`}
                      >
                      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                        <span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere] text-[13px] font-semibold text-[var(--gs-text-strong)]">
                          {tc.topic}
                        </span>
                        <button
                          type="button"
                          data-testid={`rollup-tech-open-report-${tc.taskId}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenReportInRightDock(tc.taskId);
                          }}
                          className="text-[11px] gs-text-muted hover:text-[var(--gs-text)] shrink-0"
                        >
                          查看任务 →
                        </button>
                      </div>
                      <div className="text-xs font-medium text-[var(--gs-text)] break-words [overflow-wrap:anywhere]">
                        选定：{tc.chosen}
                      </div>
                      <p className="text-[12px] gs-text-muted leading-relaxed break-words [overflow-wrap:anywhere]">
                        理由：{tc.rationale}
                      </p>
                      {tc.alternatives.length > 0 && (
                        <div className="text-[11px] gs-text-muted">
                          对比备选：{tc.alternatives.join(" / ")}
                        </div>
                      )}
                    </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* 整体架构演进摘要 */}
            <section className="gs-doc-section flex flex-col gap-3.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="inline-flex items-center gap-2 text-[15px] font-semibold text-[var(--gs-text-strong)]">
                  <StudioIcon name="network" size="sm" tone="muted" />
                  <span>整体架构设计演进</span>
                </h3>
              </div>
              {!summary || summary.architectureHighlights.length === 0 ? (
                <p className="text-xs gs-text-muted">暂无架构设计记录。</p>
              ) : (
                <div className="flex flex-col divide-y divide-[var(--border,var(--gs-hairline))] min-w-0">
                  {summary.architectureHighlights.map((ah) => {
                    const cardKey = `summary-arch:${ah.taskId}`;
                    const cardSelected = selectedCardId === cardKey;
                    return (
                      <div
                        key={ah.taskId}
                        data-card-selected={cardSelected ? "true" : "false"}
                        onClick={(e) => handleSummaryCardSelectClick(e, cardKey)}
                        onContextMenu={(e) =>
                          handleOpenSummaryCardContextMenu(e, {
                            cardKey,
                            taskId: ah.taskId,
                            title: ah.taskTitle,
                            excerpt: `${ah.overview}${ah.dataFlow ? ` | 数据流：${ah.dataFlow}` : ""}`,
                            headerLabel: "整体架构设计演进",
                          })
                        }
                        className={`gs-quote-card-selectable py-2.5 first:pt-1 last:pb-1 flex flex-col gap-1.5 min-w-0 rounded-[6px] px-2 ${
                          cardSelected ? "gs-quote-card-selected" : ""
                        }`}
                      >
                      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                        <span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere] text-[13px] font-semibold text-[var(--gs-text-strong)]">
                          {ah.taskTitle}
                        </span>
                        <button
                          type="button"
                          data-testid={`rollup-arch-open-report-${ah.taskId}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenReportInRightDock(ah.taskId, ah.taskTitle);
                          }}
                          className="text-[11px] gs-text-muted hover:text-[var(--gs-text)] shrink-0"
                        >
                          查看详情 →
                        </button>
                      </div>
                      <p className="text-xs text-[var(--gs-text)] leading-relaxed break-words [overflow-wrap:anywhere]">
                        {ah.overview}
                      </p>
                      {ah.dataFlow && (
                        <div className="text-[11px] font-mono gs-text-muted break-words">
                          数据流：{ah.dataFlow}
                        </div>
                      )}
                    </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        )}

        {/* ============ 视图 B：单任务类型化结构化报告 ============ */}
        {target.kind === "task" && activeReport && (() => {
          const { reportType: activeReportType } =
            resolveClientReportType(activeReport);
          const activeTypeSpec = getTaskReportTypeSpec(activeReportType);
          const activeTypeIcon = getReportTypeIcon(activeReportType);
          return (
            <article
              ref={articleRef}
              data-testid="task-report-detail-view"
              onContextMenu={handleOpenDetailArticleContextMenu}
              className="gs-report-annotation-scope relative mx-auto w-full max-w-[760px] min-w-0 flex flex-col gap-5 lg:gap-6 pb-12 gs-view-enter"
            >
              {/* 头部信息与单行安静圆点元信息（主操作统一收口至顶部 48px PageHeader） */}
              <header className="flex flex-col gap-2 min-w-0 border-b border-[var(--gs-wiki-hairline)] pb-3.5 lg:pb-4">
                <h1
                  data-testid="task-report-title"
                  title={`任务 ID: ${activeReport.taskId}`}
                  className="gs-report-h1 w-full min-w-0 max-w-full break-words [overflow-wrap:anywhere]"
                >
                  {activeReport.title}
                </h1>

                <div
                  data-testid="task-report-meta-line"
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]"
                >
                  <span className="inline-flex items-center gap-1.5 text-[var(--foreground,var(--gs-text))]">
                    <StatusSignalIndicator
                      signal={getStatusMeta(activeReport.status).signal}
                      showQuietIcon
                    />
                    <span>{getStatusMeta(activeReport.status).label}</span>
                  </span>
                  <span className="min-w-0 truncate max-w-[160px]">
                    {activeReport.roleLabel}
                  </span>
                  {(() => {
                    const rel = formatRelativeReportTime(
                      activeReport.updatedAt || activeReport.finishedAt || activeReport.createdAt,
                    );
                    if (!rel) return null;
                    return (
                      <span className="tabular-nums">{rel}</span>
                    );
                  })()}
                  <span
                    data-testid="task-report-type-badge"
                    className="inline-flex items-center gap-1"
                  >
                    <StudioIcon name={activeTypeIcon} size="xs" />
                    <span>{activeTypeSpec.label}</span>
                  </span>
                  <button
                    type="button"
                    data-testid="task-report-meta-open-task"
                    title="在右侧栏打开关联任务会话"
                    onClick={() =>
                      handleOpenWorkerInRightDock(
                        activeReport.taskId,
                        activeReport.title,
                      )
                    }
                    className="inline-flex h-[24px] items-center gap-0.5 rounded border-0 bg-transparent px-1 font-mono text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))] transition tabular-nums"
                  >
                    <span>{formatReportShortRef(activeReport.taskId)}</span>
                    <StudioIcon name="arrow-up-right" size="xs" />
                  </button>
                  <button
                    type="button"
                    data-testid="report-mobile-meta-toggle"
                    aria-expanded={mobileMetaExpanded}
                    onClick={() => setMobileMetaExpanded((v) => !v)}
                    className="inline-flex h-[24px] items-center gap-1 rounded border-0 bg-transparent px-1 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))] transition"
                  >
                    <span>技术详情</span>
                    <StudioIcon
                      name={mobileMetaExpanded ? "chevron-down" : "chevron-right"}
                      size="xs"
                      tone="muted"
                    />
                  </button>
                </div>

                {mobileMetaExpanded && (
                  <div
                    data-testid="report-meta-details"
                    className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-1 border-t border-[var(--border,var(--gs-hairline))] min-w-0 text-[11px] gs-text-muted"
                  >
                    <span className="font-mono break-all">{activeReport.taskId}</span>
                    <span>来源：{SOURCE_META[activeReport.source].label}</span>
                    <span className="tabular-nums">
                      完整度 {activeReport.completeness.score}/
                      {activeReport.completeness.total}
                    </span>
                    {activeReport.agentId && (
                      <span className="font-mono min-w-0 max-w-full break-all">
                        {activeReport.agentId} · {activeReport.modelId ?? "默认模型"}
                      </span>
                    )}
                    {activeReport.durationMs !== null && (
                      <span className="tabular-nums">
                        耗时 {formatDurationMs(activeReport.durationMs)}
                      </span>
                    )}
                    {activeReport.branchName && (
                      <span className="inline-flex min-w-0 max-w-full items-center gap-1 font-mono">
                        <StudioIcon name="git-branch" size="xs" className="shrink-0" />
                        <span className="min-w-0 break-all">{activeReport.branchName}</span>
                      </span>
                    )}
                    {activeReport.mergeCommitSha && (
                      <span className="font-mono">
                        commit {activeReport.mergeCommitSha.slice(0, 8)}
                      </span>
                    )}
                  </div>
                )}

                {activeReport.completeness.missingSections.length > 0 && !editing && (
                  <div className="border-t border-[var(--border,var(--gs-hairline))] pt-2 py-1 text-[12px] gs-text-muted flex flex-wrap items-center justify-between gap-2">
                    <span>
                      待补充维度：
                      {activeReport.completeness.missingSections
                        .map((s) => getReportDimensionLabel(activeReportType, s))
                        .join("、")}
                    </span>
                    <button
                      type="button"
                      onClick={handleStartEdit}
                      className="border-0 bg-transparent p-0 text-[12px] font-medium text-[var(--gs-text)] underline underline-offset-2"
                    >
                      立即补充
                    </button>
                  </div>
                )}
              </header>

              {/* 编辑模式表单 vs 类型化只读版式 */}
              {editing ? (
                <Suspense
                  fallback={
                    <div className="py-6 text-center text-[12px] gs-text-muted">
                      正在加载编辑器…
                    </div>
                  }
                >
                  <LazyTaskReportTypedEditor
                    key={activeReport.taskId}
                    report={activeReport}
                    saving={saving}
                    saveError={saveError}
                    onCancel={() => setEditing(false)}
                    onSave={handleSaveTypedReport}
                  />
                </Suspense>
              ) : (
                <>
                  <TaskReportTypedBody
                    projectId={projectId}
                    report={activeReport}
                    reconciledChangedFiles={reconciledChangedFiles}
                    diffManifest={diffManifest}
                    loadingDiffManifest={loadingDiffManifest}
                    activeDiffFilePath={activeDiffFilePath}
                    onSelectChangedFile={handleOpenChangedFileDiff}
                    imageLightboxItems={reportImageLightboxItems}
                    avArtifacts={reportArtifactPartitions.av}
                    docArtifacts={reportArtifactPartitions.docs}
                    previewArtifactPath={previewArtifactPath}
                    previewArtifactKind={previewArtifactKind}
                    previewArtifactContent={previewArtifactContent}
                    loadingArtifact={loadingArtifact}
                    artifactError={artifactError}
                    resolveArtifactMediaUrl={resolveArtifactMediaUrl}
                    onTogglePreviewArtifact={(p) =>
                      setPreviewArtifactPath(previewArtifactPath === p ? null : p)
                    }
                    onOpenImageLightbox={handleOpenReportImage}
                    onOpenKnowledgeDoc={(docPath) =>
                      openKnowledgeDoc(docPath, projectId, { target: "right_dock" })
                    }
                    onStartEdit={handleStartEdit}
                    flashedSectionKey={flashedSectionKey}
                    artifactAnnotationsController={
                      inlineArtifactAnnotationsController
                    }
                    hoveredArtifactAnnotationId={
                      annotatingInlineArtifact ? hoveredAnnotationId : null
                    }
                    flashedArtifactAnnotationId={
                      annotatingInlineArtifact ? flashedAnnotationId : null
                    }
                    onHoverArtifactAnnotation={
                      annotatingInlineArtifact
                        ? setHoveredAnnotationId
                        : undefined
                    }
                    onRequestConvertArtifactInDrawer={
                      handleRequestConvertArtifactInDrawer
                    }
                    onQuoteArtifactCard={(artPath, excerpt) => {
                      const matchedArt = activeReport.processArtifacts.find(
                        (a) => a.path === artPath,
                      );
                      stageReportQuote(
                        buildWikiDocCardQuote({
                          path: artPath,
                          title: matchedArt?.title || matchedArt?.name || artPath,
                          excerpt: excerpt ?? undefined,
                          projectId,
                          isProcessArtifact: true,
                          sourceTaskId: activeReport.taskId,
                        }),
                      );
                    }}
                    onQuoteArtifactSelection={(artPath, anchor) => {
                      const matchedArt = activeReport.processArtifacts.find(
                        (a) => a.path === artPath,
                      );
                      stageReportQuote(
                        buildWikiDocSelectionQuote({
                          path: artPath,
                          title: matchedArt?.title || matchedArt?.name || artPath,
                          quoteText: anchor.quoteText ?? "",
                          sectionKey: anchor.sectionKey,
                          sectionLabel: anchor.sectionLabel,
                          prefixText: anchor.prefixText,
                          suffixText: anchor.suffixText,
                          projectId,
                          isProcessArtifact: true,
                          sourceTaskId: activeReport.taskId,
                        }),
                      );
                    }}
                  />
                  <ReportInlineAnnotationLayer
                    key={
                      primaryAnnotationTarget
                        ? `${primaryAnnotationTarget.targetKind}:${primaryAnnotationTarget.targetKey}`
                        : "task-report-none"
                    }
                    containerRef={articleRef}
                    active={!editing}
                    controller={primaryAnnotationsController}
                    hoveredAnnotationId={
                      annotatingInlineArtifact ? null : hoveredAnnotationId
                    }
                    flashedAnnotationId={
                      annotatingInlineArtifact ? null : flashedAnnotationId
                    }
                    onHoverAnnotation={
                      annotatingInlineArtifact ? undefined : setHoveredAnnotationId
                    }
                    onRequestConvertInDrawer={handleRequestConvertInDrawer}
                    onOpenAnnotationsDrawer={handleOpenAnnotationsDrawer}
                    convertActionLabel="转总控"
                    onQuoteSelection={(anchor) =>
                      stageReportQuote(
                        buildTaskReportSelectionQuote({
                          taskId: activeReport.taskId,
                          reportTitle: activeReport.title,
                          quoteText: anchor.quoteText ?? "",
                          sectionKey: anchor.sectionKey,
                          sectionLabel: anchor.sectionLabel,
                          prefixText: anchor.prefixText,
                          suffixText: anchor.suffixText,
                          projectId,
                        }),
                      )
                    }
                    quoteActionLabel="引用"
                    suppressedToolbar={Boolean(contextMenu?.open)}
                  />
                </>
              )}
            </article>
          );
        })()}

        {/* ============ 视图 D：创意报告宽屏批注迭代与定稿视图 ============ */}
        {target.kind === "creative_plan" && (() => {
          const activePlan = creativePlans.find((p) => p.id === target.planId);
          if (!activePlan) {
            return (
              <div className="mx-auto w-full max-w-[760px] py-16 text-center text-xs gs-text-muted">
                未找到该创意报告，可能已被移除。
              </div>
            );
          }
          const linkedTickets = expandedTicketsByPlanId[activePlan.id] ?? [];
          return (
            <div data-testid="creative-report-fullpage-view" className="w-full min-w-0 gs-view-enter">
              <Suspense
                fallback={
                  <div className="py-8 text-center text-[12px] gs-text-muted">
                    正在加载创意方案…
                  </div>
                }
              >
                <LazyExplorePlanPanel
                  plan={activePlan}
                projectId={projectId}
                layout="fullpage"
                busy={creativePlanBusy}
                refreshTrigger={dispatchVersion}
                expandedTickets={linkedTickets}
                onOpenKnowledgeDoc={(docPath) =>
                  openKnowledgeDoc(docPath, projectId, { target: "right_dock" })
                }
                onOpenTicket={(tid) => {
                  const linked = linkedTickets.find((t) => t.id === tid);
                  handleOpenReportInRightDock(tid, linked?.title);
                }}
                onAnnotationsChanged={() => {
                  void loadAnnotationCounts();
                  bumpDocsDataVersion(projectId);
                }}
                onToggleTask={async (taskKey, nextSelected) => {
                  if (typeof api.updateExplorePlan !== "function") return;
                  setCreativePlanBusy(true);
                  try {
                    const nextTasks = activePlan.tasks.map((t) =>
                      t.key === taskKey ? { ...t, selected: nextSelected } : t,
                    );
                    const res = await api.updateExplorePlan(projectId, activePlan.id, {
                      tasks: nextTasks,
                    });
                    setCreativePlans((prev) =>
                      prev.map((p) => (p.id === res.plan.id ? res.plan : p)),
                    );
                  } finally {
                    setCreativePlanBusy(false);
                  }
                }}
                onUpdateQuestions={async (nextQuestions) => {
                  if (typeof api.updateExplorePlan !== "function") return;
                  const res = await api.updateExplorePlan(projectId, activePlan.id, {
                    openQuestions: nextQuestions,
                  });
                  setCreativePlans((prev) =>
                    prev.map((p) => (p.id === res.plan.id ? res.plan : p)),
                  );
                }}
                onRevise={async (input) => {
                  if (typeof api.reviseExplorePlan !== "function") return;
                  setCreativePlanBusy(true);
                  try {
                    const res = await api.reviseExplorePlan(
                      projectId,
                      activePlan.id,
                      input,
                    );
                    setCreativePlans((prev) =>
                      prev.map((p) => (p.id === res.plan.id ? res.plan : p)),
                    );
                    void loadAnnotationCounts();
                    bumpDocsDataVersion(projectId);
                  } finally {
                    setCreativePlanBusy(false);
                  }
                }}
                onExpand={async () => {
                  if (typeof api.expandExplorePlan !== "function") return;
                  setCreativePlanBusy(true);
                  try {
                    const res = await api.expandExplorePlan(projectId, activePlan.id);
                    setCreativePlans((prev) =>
                      prev.map((p) => (p.id === res.plan.id ? res.plan : p)),
                    );
                    setExpandedTicketsByPlanId((prev) => ({
                      ...prev,
                      [res.plan.id]: res.tickets.map((t) => ({
                        id: t.id,
                        title: t.title,
                        roleLabel: t.roleLabel,
                        status: t.status,
                        updatedAt: t.updatedAt,
                      })),
                    }));
                    void loadReports();
                    bumpDocsDataVersion(projectId);
                  } finally {
                    setCreativePlanBusy(false);
                  }
                }}
                onSave={async () => {
                  if (typeof api.saveExplorePlan !== "function") return;
                  setCreativePlanBusy(true);
                  try {
                    const res = await api.saveExplorePlan(projectId, activePlan.id);
                    setCreativePlans((prev) =>
                      prev.map((p) => (p.id === res.plan.id ? res.plan : p)),
                    );
                  } finally {
                    setCreativePlanBusy(false);
                  }
                }}
                onSkip={async () => {
                  if (typeof api.skipExplorePlanToDispatch !== "function") return;
                  setCreativePlanBusy(true);
                  try {
                    const res = await api.skipExplorePlanToDispatch(
                      projectId,
                      activePlan.id,
                    );
                    setCreativePlans((prev) =>
                      prev.map((p) => (p.id === res.plan.id ? res.plan : p)),
                    );
                  } finally {
                    setCreativePlanBusy(false);
                  }
                }}
                />
              </Suspense>
            </div>
          );
        })()}

        {/* ============ 视图 C：历史/未关联过程产物查看 ============ */}
        {target.kind === "legacy_artifact" && activeLegacyArtifact && (
          <article
            ref={articleRef}
            data-testid="legacy-process-artifact-view"
            onContextMenu={handleOpenLegacyArticleContextMenu}
            className="gs-report-annotation-scope relative mx-auto w-full max-w-[760px] min-w-0 flex flex-col gap-5 pb-12 gs-view-enter"
          >
            <header className="flex flex-col gap-2 min-w-0 border-b border-[var(--gs-wiki-hairline)] pb-4">
              <h1 className="gs-report-h1 min-w-0 max-w-full break-words [overflow-wrap:anywhere]">
                {activeLegacyArtifact.title}
              </h1>
              <span className="min-w-0 max-w-full break-all font-mono text-[12px] gs-text-muted">
                {activeLegacyArtifact.path}
              </span>
              <div className="border-t border-[var(--border,var(--gs-hairline))] pt-2 py-1 text-xs gs-text-secondary leading-relaxed">
                <strong className="text-[var(--gs-text-strong)]">未纳入 Wiki：</strong>
                {activeLegacyArtifact.exclusionDetail}
              </div>
            </header>

            {activeLegacyArtifact.kind === "image" ||
            isImagePath(activeLegacyArtifact.path) ? (
              <div className="flex flex-col gap-3">
                <InlineMediaThumbnail
                  variant="stage"
                  item={{
                    id: `legacy-stage:${activeLegacyArtifact.path}`,
                    src: resolveArtifactMediaUrl(
                      activeLegacyArtifact.path,
                      activeLegacyArtifact.rawUrl,
                    ),
                    alt: activeLegacyArtifact.name,
                    title: activeLegacyArtifact.title,
                    sourcePath: activeLegacyArtifact.path,
                    sourceLabel: "过程产物归档",
                    sizeBytes: activeLegacyArtifact.sizeBytes,
                  }}
                  onOpen={() => {
                    const idx = legacyImageLightboxItems.findIndex(
                      (i) => i.sourcePath === activeLegacyArtifact.path,
                    );
                    const targetItem =
                      (idx >= 0 ? legacyImageLightboxItems[idx] : null) ?? {
                        id: `legacy-stage:${activeLegacyArtifact.path}`,
                        src: resolveArtifactMediaUrl(
                          activeLegacyArtifact.path,
                          activeLegacyArtifact.rawUrl,
                        ),
                        alt: activeLegacyArtifact.name,
                        title: activeLegacyArtifact.title,
                        sourcePath: activeLegacyArtifact.path,
                        sourceLabel: "过程产物归档",
                        sizeBytes: activeLegacyArtifact.sizeBytes,
                      };
                    if (typeof openRightDockPane === "function") {
                      openRightDockPane({
                        kind: "image_viewer",
                        singletonKey: `image:${targetItem.sourcePath ?? targetItem.id}`,
                        title: targetItem.title || targetItem.alt || "图片预览",
                        payload: {
                          src: targetItem.src,
                          rawSrc: targetItem.src,
                          alt: targetItem.alt,
                          title: targetItem.title,
                          sourcePath: targetItem.sourcePath,
                          sourceLabel: targetItem.sourceLabel,
                          gallery:
                            legacyImageLightboxItems.length > 0
                              ? legacyImageLightboxItems
                              : [targetItem],
                        },
                      });
                      return;
                    }
                    setLightboxState({
                      items:
                        legacyImageLightboxItems.length > 0
                          ? legacyImageLightboxItems
                          : [targetItem],
                      index: idx >= 0 ? idx : 0,
                    });
                  }}
                />
              </div>
            ) : activeLegacyArtifact.kind === "video" ? (
              <div className="gs-doc-surface py-2">
                <VideoMediaCard
                  src={resolveArtifactMediaUrl(
                    activeLegacyArtifact.path,
                    activeLegacyArtifact.rawUrl,
                  )}
                  title={activeLegacyArtifact.name}
                />
              </div>
            ) : activeLegacyArtifact.kind === "audio" ? (
              <div className="gs-doc-surface py-2">
                <AudioMediaCard
                  src={resolveArtifactMediaUrl(
                    activeLegacyArtifact.path,
                    activeLegacyArtifact.rawUrl,
                  )}
                  title={activeLegacyArtifact.name}
                />
              </div>
            ) : loadingArtifact ? (
              <div className="gs-doc-surface py-4 text-xs gs-text-muted">
                正在加载过程产物正文…
              </div>
            ) : artifactError ? (
              <div className="gs-callout gs-callout-danger rounded-2xl p-4 text-xs">
                {artifactError}
              </div>
            ) : previewArtifactKind === "markdown" ? (
              <div className="gs-doc-surface py-2">
                <MarkdownContent
                  content={sanitizeReportMarkdown(
                    previewArtifactContent ?? "",
                    activeLegacyArtifact.title,
                  )}
                  className="gs-report-prose"
                  context={{
                    surface: "report",
                    projectId,
                    docPath: activeLegacyArtifact.path,
                    onOpenKnowledgeDoc: (docPath) =>
                      openKnowledgeDoc(docPath, projectId, { target: "right_dock" }),
                  }}
                />
              </div>
            ) : (
              <EmbeddedScrollRegion
                axes="horizontal"
                ariaLabel="历史产物源码"
                className="gs-doc-surface py-2"
              >
                <pre className="font-mono text-xs whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                  {previewArtifactContent ?? ""}
                </pre>
              </EmbeddedScrollRegion>
            )}
            <ReportInlineAnnotationLayer
              key={
                primaryAnnotationTarget
                  ? `${primaryAnnotationTarget.targetKind}:${primaryAnnotationTarget.targetKey}`
                  : "legacy-none"
              }
              containerRef={articleRef}
              active={
                (activeLegacyArtifact.kind === "markdown" ||
                  activeLegacyArtifact.kind === "text" ||
                  activeLegacyArtifact.kind === "json") &&
                !loadingArtifact &&
                !artifactError
              }
              controller={primaryAnnotationsController}
              hoveredAnnotationId={hoveredAnnotationId}
              flashedAnnotationId={flashedAnnotationId}
              onHoverAnnotation={setHoveredAnnotationId}
              onRequestConvertInDrawer={handleRequestConvertInDrawer}
              onOpenAnnotationsDrawer={handleOpenAnnotationsDrawer}
              convertActionLabel="一键转总控"
              onQuoteSelection={(anchor) =>
                stageReportQuote(
                  buildWikiDocSelectionQuote({
                    path: activeLegacyArtifact.path,
                    title:
                      activeLegacyArtifact.title ||
                      activeLegacyArtifact.name ||
                      activeLegacyArtifact.path,
                    quoteText: anchor.quoteText ?? "",
                    sectionKey: anchor.sectionKey,
                    sectionLabel: anchor.sectionLabel,
                    prefixText: anchor.prefixText,
                    suffixText: anchor.suffixText,
                    projectId,
                    isProcessArtifact: true,
                  }),
                )
              }
              quoteActionLabel="引用"
              suppressedToolbar={Boolean(contextMenu?.open)}
            />
          </article>
        )}
      </main>

      {/* 桌面端按需右侧批注抽屉（停靠正文列右侧，默认关闭以保证 Col 3 全宽阅读） */}
      {showLeftAnnotationsDrawer && isLgDesktop && activeAnnotationTarget && (
        <div
          data-testid="task-report-annotations-sidebar"
          data-placement="right"
          className="gs-right-annotations-drawer hidden lg:flex w-[300px] shrink-0 flex-col min-h-0 bg-[var(--sidebar,var(--gs-sidebar))]"
        >
          <ReportAnnotationsPanel
            projectId={projectId}
            targetKind={activeAnnotationTarget.targetKind}
            targetKey={activeAnnotationTarget.targetKey}
            targetTitle={activeAnnotationTarget.targetTitle}
            sourceTaskId={activeAnnotationTarget.sourceTaskId}
            placement="right"
            controller={drawerAnnotationsController}
            hoveredAnnotationId={hoveredAnnotationId}
            onHoverAnnotation={setHoveredAnnotationId}
            focusAnnotationId={drawerFocusAnnotationId}
            onLocateAnnotation={handleLocateAnnotation}
            onOpenCoordinatorChat={() =>
              openProjectView?.(projectId, "comm", {
                navigationMode: "drill",
              })
            }
            onOpenTaskReport={(tid) => handleOpenReportInRightDock(tid)}
            onOpenWorkerSession={(tid) => handleOpenWorkerInRightDock(tid)}
            onAnnotationsChanged={() => {
              void loadAnnotationCounts();
              bumpDocsDataVersion(projectId);
            }}
            onClose={() => {
              setAnnotationsOpen(false);
              setDrawerFocusAnnotationId(null);
            }}
          />
        </div>
      )}
      </div>

      {showLeftAnnotationsDrawer && !isLgDesktop && activeAnnotationTarget && (
        <div
          className="gs-modal-scrim fixed inset-0 z-50 flex items-end justify-center lg:hidden"
          onClick={() => {
            setAnnotationsOpen(false);
            setDrawerFocusAnnotationId(null);
          }}
        >
          <div
            data-testid="task-report-annotations-sidebar"
            data-placement="sheet"
            data-presentation="sheet"
            onClick={(e) => e.stopPropagation()}
            className="gs-left-annotations-drawer flex max-h-[82dvh] w-full flex-col min-h-0 overflow-hidden rounded-t-2xl border-t border-[var(--gs-border)] bg-[var(--gs-surface-elevated)] pt-2 pb-[calc(env(safe-area-inset-bottom,0px)+8px)]"
          >
            <div aria-hidden="true" className="gs-v3-mobile-sheet-handle mb-1.5" />
            <div className="min-h-0 flex-1 flex flex-col overflow-hidden">
              <ReportAnnotationsPanel
                projectId={projectId}
                targetKind={activeAnnotationTarget.targetKind}
                targetKey={activeAnnotationTarget.targetKey}
                targetTitle={activeAnnotationTarget.targetTitle}
                sourceTaskId={activeAnnotationTarget.sourceTaskId}
                placement="right"
                controller={drawerAnnotationsController}
                hoveredAnnotationId={hoveredAnnotationId}
                onHoverAnnotation={setHoveredAnnotationId}
                focusAnnotationId={drawerFocusAnnotationId}
                onLocateAnnotation={handleLocateAnnotation}
                onOpenCoordinatorChat={() =>
                  openProjectView?.(projectId, "comm", {
                    navigationMode: "drill",
                  })
                }
                onOpenTaskReport={(tid) => handleOpenReportInRightDock(tid)}
                onOpenWorkerSession={(tid) => handleOpenWorkerInRightDock(tid)}
                onAnnotationsChanged={() => {
                  void loadAnnotationCounts();
                  bumpDocsDataVersion(projectId);
                }}
                onClose={() => {
                  setAnnotationsOpen(false);
                  setDrawerFocusAnnotationId(null);
                }}
              />
            </div>
          </div>
        </div>
      )}

      <MediaLightbox
        open={Boolean(lightboxState)}
        items={lightboxState?.items ?? []}
        index={lightboxState?.index ?? 0}
        onIndexChange={(next) =>
          setLightboxState((prev) => (prev ? { ...prev, index: next } : null))
        }
        onClose={() => setLightboxState(null)}
      />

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
