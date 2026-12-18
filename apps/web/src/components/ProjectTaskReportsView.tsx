import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { StudioIcon } from "./icons";
import { StatusSignalIndicator } from "./ui/StatusSignalIndicator";
import { resolveWorkerJobSignal } from "../lib/status-signals";
import {
  api,
  type ExcludedKnowledgeCandidate,
  type KnowledgeExclusionReason,
  type ProjectTaskReportsResponse,
  type ReportAnnotation,
  type ReportAnnotationCountEntry,
  type ReportAnnotationTargetKind,
  type TaskReportDiffFileSummary,
  type TaskReportDiffFilesResponse,
  type TaskReportRecord,
  type TaskReportSource,
  type TaskReportType,
  type UpsertTaskReportInput,
} from "../lib/api";
import {
  makeAnnotationCountKey,
  useIsLgDesktop,
} from "../lib/report-annotations-ui";
import {
  findQuoteRangeInContainer,
  findSectionElement,
} from "../lib/report-annotation-dom";
import { useTargetReportAnnotations } from "../lib/use-target-report-annotations";
import { ReportAnnotationsPanel } from "./ReportAnnotationsPanel";
import {
  ReportInlineAnnotationLayer,
  type PendingSectionAnnotationDraft,
} from "./ReportInlineAnnotationLayer";
import { reconcileReportChangedFiles } from "../lib/report-diff-utils";
import { AudioMediaCard, VideoMediaCard } from "../lib/markdown-plugins";
import { isImagePath, type MediaLightboxItem } from "../lib/media-viewer";
import { resolveMediaUrl } from "../lib/runtime";
import { useStudio } from "../lib/store";
import { useBackOverlay } from "../lib/back-overlay-registry";
import { computeTaskReportsSignature } from "../lib/sidebar-unread";
import {
  TASK_REPORT_TYPE_SPECS,
  getReportDimensionLabel,
  getReportTypeIcon,
  getTaskReportTypeSpec,
  resolveClientReportType,
} from "../lib/task-report-presentation";
import { InlineMediaThumbnail, MediaLightbox } from "./media";
import { MarkdownContent } from "./MarkdownContent";
import { TaskReportTypedBody } from "./TaskReportTypedBody";
import { TaskReportTypedEditor } from "./TaskReportTypedEditor";
import { StudioSelect } from "./ui/StudioSelect";
import { StudioHelpTip } from "./ui/StudioHelpTip";
import { UI_HELP_COPY } from "../lib/ui-help-copy";
import { useScrollFeather } from "../lib/use-scroll-feather";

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
  | { kind: "legacy_artifact"; path: string };

const STATUS_TABS: ReadonlyArray<{ key: StatusFilterKey; label: string }> = [
  { key: "all", label: "全部" },
  { key: "done", label: "已完成" },
  { key: "active", label: "进行中" },
  { key: "attention", label: "待关注" },
];

const SOURCE_OPTIONS: ReadonlyArray<{ key: SourceFilterKey; label: string }> = [
  { key: "all", label: "全部来源" },
  { key: "structured", label: "结构化" },
  { key: "manual", label: "人工修订" },
  { key: "synthesized", label: "自动合成" },
];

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

function formatDateTime(ts: number): string {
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

function formatDurationMs(ms: number | null): string {
  if (ms === null || ms < 0) return "";
  const sec = Math.round(ms / 1000);
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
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
    reportsMobilePane,
    setReportsMobilePane,
    reportsNavNonce,
    enterMobileSubPane,
    exitMobileSubPane,
    openKnowledgeDoc,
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
  } = useStudio();

  const dispatchVersion = dispatchVersionByProject[projectId] ?? 0;
  const activeProjectIdRef = useRef(projectId);
  activeProjectIdRef.current = projectId;

  const [data, setData] = useState<ProjectTaskReportsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<StatusFilterKey>("all");
  const [sourceFilter, setSourceFilter] = useState<SourceFilterKey>("all");
  const [reportTypeFilter, setReportTypeFilter] =
    useState<ReportTypeFilterKey>("all");
  const [query, setQuery] = useState("");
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
    selectedTaskReportId
      ? { kind: "task", taskId: selectedTaskReportId }
      : { kind: "rollup" },
  );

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
  const [pendingSectionDraft, setPendingSectionDraft] =
    useState<PendingSectionAnnotationDraft | null>(null);
  const [hoveredAnnotationId, setHoveredAnnotationId] = useState<string | null>(
    null,
  );
  const [flashedAnnotationId, setFlashedAnnotationId] = useState<string | null>(
    null,
  );
  const [drawerFocusAnnotationId, setDrawerFocusAnnotationId] = useState<
    string | null
  >(null);
  const sectionDraftNonceRef = useRef(0);
  const [annotationCountsMap, setAnnotationCountsMap] = useState<
    Record<string, ReportAnnotationCountEntry>
  >({});
  const [flashedSectionKey, setFlashedSectionKey] = useState<string | null>(
    null,
  );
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

  const loadReports = useCallback(async () => {
    const pid = projectId;
    setLoading(true);
    setError(null);
    try {
      const res = await api.listProjectTaskReports(pid);
      if (activeProjectIdRef.current !== pid) return;
      setData(res);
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
        selectedTaskReportId,
      );
    } catch (err) {
      if (activeProjectIdRef.current === pid) {
        setError(formatTaskReportsError(err));
      }
    } finally {
      if (activeProjectIdRef.current === pid) {
        setLoading(false);
      }
    }
  }, [projectId, reportProjectSubviewSignals, reportCompletedJobsSnapshot, selectedTaskReportId]);

  const loadAnnotationCounts = useCallback(async () => {
    if (typeof api.getProjectReportAnnotationCounts !== "function") {
      return;
    }
    try {
      const res = await api.getProjectReportAnnotationCounts(projectId);
      if (activeProjectIdRef.current !== projectId) return;
      const map: Record<string, ReportAnnotationCountEntry> = {};
      for (const entry of res?.counts ?? []) {
        map[makeAnnotationCountKey(entry.targetKind, entry.targetKey)] = entry;
      }
      setAnnotationCountsMap(map);
    } catch {
      // 忽略批注计数加载失败以保证主报告流不受阻
    }
  }, [projectId]);

  useEffect(() => {
    if (prevProjectIdRef.current !== projectId) {
      prevProjectIdRef.current = projectId;
      setEditing(false);
      setPreviewArtifactPath(null);
      setAnnotatingArtifactPath(null);
      setPendingSectionDraft(null);
      setDrawerFocusAnnotationId(null);
      setAnnotationsOpen(false);
      setDiffManifest(null);
      setTarget(
        selectedTaskReportId
          ? { kind: "task", taskId: selectedTaskReportId }
          : { kind: "rollup" },
      );
      if (!selectedTaskReportId) {
        setMobilePane("list");
      }
    }
  }, [projectId, selectedTaskReportId, setMobilePane]);

  useEffect(() => {
    void loadReports();
  }, [loadReports, dispatchVersion]);

  useEffect(() => {
    void loadAnnotationCounts();
  }, [loadAnnotationCounts, dispatchVersion]);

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
    } else if (nonceChanged) {
      setTarget({ kind: "rollup" });
      setEditing(false);
    }
  }, [selectedTaskReportId, safeReportsNavNonce, setMobilePane]);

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

  const filteredReports = useMemo(() => {
    const q = query.trim().toLowerCase();
    return reports.filter((rep) => {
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
  }, [reports, statusFilter, sourceFilter, reportTypeFilter, query]);

  const activeReport: TaskReportRecord | null = useMemo(() => {
    if (target.kind !== "task") return null;
    return reports.find((r) => r.taskId === target.taskId) ?? null;
  }, [target, reports]);

  useEffect(() => {
    const activeTaskId = activeReport?.taskId ?? null;
    if (
      !activeTaskId ||
      typeof api.getTaskReportDiffFiles !== "function"
    ) {
      setDiffManifest(null);
      setLoadingDiffManifest(false);
      return;
    }
    let cancelled = false;
    setLoadingDiffManifest(true);
    void api
      .getTaskReportDiffFiles(projectId, activeTaskId)
      .then((res) => {
        if (!cancelled) {
          setDiffManifest(res ?? null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setDiffManifest(null);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingDiffManifest(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, activeReport?.taskId, dispatchVersion]);

  const reconciledChangedFiles = useMemo<TaskReportDiffFileSummary[]>(() => {
    if (!activeReport) return [];
    return reconcileReportChangedFiles(
      activeReport.implementation.changedFiles,
      diffManifest && diffManifest.taskId === activeReport.taskId
        ? diffManifest
        : null,
    );
  }, [activeReport, diffManifest]);

  const activeDiffFilePath =
    executionDrawerOpen &&
    activeReport &&
    selectedExecutionJobId === activeReport.taskId
      ? (selectedExecutionDiffFilePath ?? null)
      : null;

  const handleOpenChangedFileDiff = useCallback(
    (file: TaskReportDiffFileSummary) => {
      if (!activeReport) return;
      if (typeof openReportFileDiff === "function") {
        openReportFileDiff(activeReport.taskId, file.path, projectId);
      } else {
        openExecutionDrawer("report", activeReport.taskId);
      }
    },
    [activeReport, openReportFileDiff, openExecutionDrawer, projectId],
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

  useEffect(() => {
    if (!effectiveInlineArtifactPath || effectiveInlineArtifactIsImage) {
      setPreviewArtifactContent(null);
      setArtifactError(null);
      return;
    }
    let cancelled = false;
    setLoadingArtifact(true);
    setArtifactError(null);
    void api
      .getProjectKnowledgeFile(projectId, effectiveInlineArtifactPath)
      .then((res) => {
        if (!cancelled) {
          setPreviewArtifactContent(res.content);
          setPreviewArtifactKind(res.item.kind);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setArtifactError(
            err instanceof Error ? err.message : "读取过程产物内容失败",
          );
          setPreviewArtifactContent(null);
        }
      })
      .finally(() => {
        if (!cancelled) {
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
    setTarget({ kind: "task", taskId });
    setEditing(false);
    setPreviewArtifactPath(null);
    setAnnotatingArtifactPath(null);
    setPendingSectionDraft(null);
    setDrawerFocusAnnotationId(null);
    if (typeof enterMobileSubPane === "function") {
      enterMobileSubPane("reports", taskId);
    } else {
      setMobilePane("reader");
    }
  };

  const handleSelectRollup = () => {
    setTarget({ kind: "rollup" });
    setEditing(false);
    setPreviewArtifactPath(null);
    setAnnotatingArtifactPath(null);
    setPendingSectionDraft(null);
    setDrawerFocusAnnotationId(null);
    setAnnotationsOpen(false);
    if (typeof enterMobileSubPane === "function") {
      enterMobileSubPane("reports", null);
    } else {
      setMobilePane("reader");
    }
  };

  const handleSelectLegacyArtifact = (artifactPath: string) => {
    setTarget({ kind: "legacy_artifact", path: artifactPath });
    setSelectedTaskReportId?.(null);
    setEditing(false);
    setAnnotatingArtifactPath(null);
    setPendingSectionDraft(null);
    setDrawerFocusAnnotationId(null);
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
      await loadReports();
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

  const handlePromoteArtifactToWiki = async (filePath: string) => {
    setPromotingPath(filePath);
    try {
      await api.updateKnowledgeDocAdmission(projectId, filePath, true);
      await loadReports();
      if (target.kind === "legacy_artifact" && target.path === filePath) {
        setTarget({ kind: "rollup" });
      }
    } finally {
      setPromotingPath(null);
    }
  };

  const activeAnnotationTarget = useMemo<{
    targetKind: ReportAnnotationTargetKind;
    targetKey: string;
    targetTitle: string;
    sourceTaskId: string | null;
  } | null>(() => {
    if (target.kind === "task" && activeReport) {
      if (annotatingArtifactPath && previewArtifactPath === annotatingArtifactPath) {
        const matched = activeReport.processArtifacts.find(
          (a) => a.path === annotatingArtifactPath,
        );
        return {
          targetKind: "document",
          targetKey: annotatingArtifactPath,
          targetTitle:
            matched?.title || matched?.name || annotatingArtifactPath,
          sourceTaskId: activeReport.taskId,
        };
      }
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
  }, [
    target.kind,
    activeReport,
    annotatingArtifactPath,
    previewArtifactPath,
    activeLegacyArtifact,
  ]);

  const annotationsController = useTargetReportAnnotations({
    projectId,
    target: activeAnnotationTarget,
    refreshTrigger: dispatchVersion,
    onCountsChanged: () => void loadAnnotationCounts(),
  });

  const activeTargetCounts = activeAnnotationTarget
    ? annotationCountsMap[
        makeAnnotationCountKey(
          activeAnnotationTarget.targetKind,
          activeAnnotationTarget.targetKey,
        )
      ]
    : undefined;
  const activeTargetOpenAnnotationCount =
    annotationsController.annotations.length > 0
      ? annotationsController.annotations.filter((a) => a.status === "open")
          .length
      : (activeTargetCounts?.openCount ?? 0);
  const activeTargetTotalAnnotationCount =
    annotationsController.annotations.length > 0
      ? annotationsController.annotations.length
      : (activeTargetCounts?.totalCount ?? 0);

  const toggleButtonLabel =
    activeTargetOpenAnnotationCount > 0
      ? `批注转任务 (${activeTargetOpenAnnotationCount})`
      : activeTargetTotalAnnotationCount > 0
        ? `批注 (${activeTargetTotalAnnotationCount})`
        : "批注转任务";

  const isLgDesktop = useIsLgDesktop();
  const showLeftAnnotationsDrawer =
    annotationsOpen && Boolean(activeAnnotationTarget);

  useBackOverlay(
    showLeftAnnotationsDrawer && !isLgDesktop,
    () => {
      setAnnotationsOpen(false);
      setDrawerFocusAnnotationId(null);
    },
    "report-annotations",
  );

  const handleOpenSectionAnnotation = (
    sectionKey: string,
    sectionLabel: string,
  ) => {
    setAnnotatingArtifactPath(null);
    sectionDraftNonceRef.current += 1;
    setPendingSectionDraft({
      sectionKey,
      sectionLabel,
      nonce: sectionDraftNonceRef.current,
    });
  };

  const handleRequestConvertInDrawer = (annotationId: string) => {
    setDrawerFocusAnnotationId(annotationId);
    setAnnotationsOpen(true);
  };

  const handleLocateAnnotation = (ann: ReportAnnotation) => {
    const container = articleRef.current ?? mainContainerRef.current;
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

  return (
    <div
      data-testid="project-task-reports-view"
      data-mobile-pane={mobilePane}
      className="gs-split-view gs-split-pane flex flex-1 min-h-0 flex-col lg:flex-row w-full overflow-hidden bg-[var(--gs-bg)]"
    >
      <div className="gs-split-layout gs-split-pane flex flex-1 min-h-0 min-w-0 flex-col lg:flex-row w-full overflow-hidden">
      {/* 左侧任务报告索引与筛选栏（需要转任务时从此处平滑划出批注栏） */}
      <aside
        className={`gs-wiki-sidebar gs-split-aside-wide relative w-full lg:w-[328px] xl:w-[352px] min-w-0 min-h-0 overflow-hidden overflow-x-hidden shrink-0 flex-col border-b lg:border-b-0 lg:border-r ${
          mobilePane === "reader" ? "hidden lg:flex" : "flex flex-1 lg:flex-none"
        }`}
      >
        <div className="gs-wiki-header shrink-0 px-4 pt-4 pb-3 border-b flex flex-col gap-3 min-w-0">
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[var(--gs-surface)] border border-[var(--gs-border)]">
                <StudioIcon name="file-text" size="sm" tone="primary" />
              </span>
              <div className="min-w-0 flex items-baseline gap-2">
                <h1 className="shrink-0 text-[14px] font-semibold tracking-tight text-[var(--gs-text)]">
                  任务报告
                </h1>
                <span className="min-w-0 text-[11px] gs-text-muted tabular-nums truncate">
                  结构化 {summary?.structuredReportsCount ?? 0} / 共{" "}
                  {summary?.totalTasks ?? 0}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                aria-label="刷新任务报告"
                title="刷新任务报告与项目汇总"
                onClick={() => void loadReports()}
                className="gs-icon-btn gs-btn-ghost inline-flex h-7 w-7 items-center justify-center rounded-lg border"
              >
                <StudioIcon name="refresh" size="sm" spin={loading} />
              </button>
            </div>
          </div>

          {/* 搜索框 */}
          <div className="gs-wiki-search-shell relative flex items-center rounded-lg">
            <StudioIcon
              name="search"
              size="sm"
              tone="muted"
              className="pointer-events-none absolute left-2.5"
            />
            <input
              type="text"
              data-testid="task-reports-search-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索任务、决策、技术选型或架构…"
              className="w-full bg-transparent pl-8 pr-7 py-2 sm:py-1.5 text-base sm:text-[12px] text-[var(--gs-text)] placeholder:text-[var(--gs-text-muted)] focus:outline-none"
            />
            {query && (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => setQuery("")}
                className="gs-icon-btn absolute right-1.5 inline-flex h-5 w-5 items-center justify-center rounded gs-text-muted"
              >
                <StudioIcon name="close" size="xs" />
              </button>
            )}
          </div>

          {/* 状态筛选分段 */}
          <div className="gs-wiki-category-tray grid grid-cols-4 gap-1 rounded-xl">
            {STATUS_TABS.map((tab) => {
              const active = statusFilter === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  data-active={active ? "true" : "false"}
                  onClick={() => setStatusFilter(tab.key)}
                  className="gs-wiki-category-tab inline-flex min-w-0 overflow-hidden items-center justify-center rounded-lg px-1 py-1 text-[11px] font-medium"
                >
                  <span className="truncate">{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* 报告类型筛选 */}
          <StudioSelect
            testId="task-reports-type-filter"
            ariaLabel="按报告类型筛选"
            size="sm"
            value={reportTypeFilter}
            onChange={(next) => setReportTypeFilter(next as ReportTypeFilterKey)}
            options={[
              { value: "all", label: `全部类型 (${reports.length})` },
              ...TASK_REPORT_TYPE_SPECS.map((s) => ({
                value: s.id,
                label: `${s.label} (${reportTypeCounts[s.id] ?? 0})`,
              })),
            ]}
          />

          {/* 来源筛选 */}
          <div className="flex flex-wrap gap-1">
            {SOURCE_OPTIONS.map((opt) => {
              const active = sourceFilter === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  data-active={active ? "true" : "false"}
                  onClick={() => setSourceFilter(opt.key)}
                  className="gs-wiki-pill inline-flex items-center rounded-md px-2 py-0.5 text-[10.5px] font-medium"
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* 左侧可滚动列表 */}
        <div
          ref={listScrollRef}
          data-testid="task-reports-list-scroll"
          className="flex-1 min-w-0 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain [scrollbar-gutter:stable] gs-scroll-pane gs-scroll-feather px-2.5 py-3 flex flex-col gap-4"
        >
          {error && (
            <div className="gs-callout gs-callout-danger shrink-0 rounded-xl p-3 text-xs flex items-start justify-between gap-2">
              <span className="leading-relaxed">{error}</span>
              <button
                type="button"
                data-testid="task-reports-retry-button"
                disabled={loading}
                onClick={() => void loadReports()}
                className="gs-btn-ghost shrink-0 rounded-lg border border-[var(--gs-border-strong)] px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
              >
                重试
              </button>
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
            className="gs-wiki-doc-row gs-no-press shrink-0 w-full min-w-0 max-w-full rounded-xl pl-3 pr-2.5 py-2.5 text-left flex flex-col items-stretch overflow-hidden gap-1 border border-[var(--gs-border)] bg-[var(--gs-surface)]"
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

          {/* 任务报告列表 */}
          <section className="flex flex-col gap-1 min-w-0 shrink-0">
            <div className="gs-wiki-section-header">
              <span className="gs-section-label min-w-0 truncate">各任务报告明细</span>
              <span className="gs-wiki-count-badge">{filteredReports.length}</span>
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
              <div className="px-3 py-8 text-center text-xs gs-text-muted">
                {reports.length === 0
                  ? "暂无任务报告，执行任务后自动生成。"
                  : "没有匹配当前筛选条件的任务报告。"}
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
                  const sourceMeta = SOURCE_META[rep.source];
                  const { reportType } = resolveClientReportType(rep);
                  const typeSpec = getTaskReportTypeSpec(reportType);
                  const typeIcon = getReportTypeIcon(reportType);
                  return (
                    <button
                      key={rep.taskId}
                      type="button"
                      data-testid="task-report-item"
                      data-task-id={rep.taskId}
                      data-report-type={reportType}
                      data-selected={selected ? "true" : "false"}
                      aria-current={selected ? "page" : undefined}
                      data-unread-completion={unreadCompletion ? "true" : "false"}
                      onClick={() => handleSelectTask(rep.taskId)}
                      title={rep.title}
                      className="gs-wiki-doc-row gs-no-press shrink-0 w-full min-w-0 max-w-full rounded-lg pl-3 pr-2.5 py-2.5 text-left flex flex-col items-stretch overflow-hidden gap-1.5"
                    >
                      <div className="flex w-full items-center justify-between gap-2 min-w-0">
                        <span className="inline-flex flex-1 min-w-0 overflow-hidden items-center gap-2 text-[12.5px]">
                          {rep.status === "done" && !unreadCompletion ? (
                            <StudioIcon name={typeIcon} size="xs" tone="muted" className="shrink-0" />
                          ) : (
                            <StatusSignalIndicator
                              signal={statusMeta.signal}
                              showQuietIcon
                            />
                          )}
                          <span
                            title={rep.title}
                            className={`min-w-0 flex-1 truncate ${
                              selected ? "font-semibold" : "font-medium"
                            }`}
                          >
                            {rep.title}
                          </span>
                        </span>
                        <span
                          className={`${sourceMeta.badgeClass} gs-badge-clamp shrink-0 max-w-[84px] px-1.5 py-0 text-[9.5px]`}
                        >
                          {sourceMeta.label}
                        </span>
                      </div>
                      <div className="flex w-full items-center justify-between gap-2 min-w-0 text-[10.5px] gs-text-muted pl-[14px]">
                        <span className="min-w-0 flex-1 inline-flex items-center gap-1 overflow-hidden">
                          <span title={typeSpec.label} className="shrink-0">
                            {typeSpec.shortLabel}
                          </span>
                          <span aria-hidden="true" className="shrink-0">·</span>
                          <span title={rep.roleLabel} className="min-w-0 truncate">
                            {rep.roleLabel}
                          </span>
                          <span aria-hidden="true" className="shrink-0">·</span>
                          <span className="shrink-0">{formatDateTime(rep.updatedAt)}</span>
                        </span>
                        <span className="inline-flex items-center gap-1.5 shrink-0 font-mono tabular-nums">
                          {(annotationCountsMap[
                            makeAnnotationCountKey("task_report", rep.taskId)
                          ]?.openCount ?? 0) > 0 && (
                            <span
                              title="待处理批注数"
                              className="gs-status-text-warning font-sans"
                            >
                              ·{" "}
                              {
                                annotationCountsMap[
                                  makeAnnotationCountKey(
                                    "task_report",
                                    rep.taskId,
                                  )
                                ]!.openCount
                              }{" "}
                              批注
                            </span>
                          )}
                          <span
                            title={`${typeSpec.label}完整度 ${rep.completeness.score}/${rep.completeness.total}`}
                          >
                            {rep.completeness.score}/{rep.completeness.total}
                          </span>
                        </span>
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
                <span className="gs-wiki-count-badge shrink-0">
                  {unlinkedArtifacts.length}
                </span>
              </div>
              <div className="gs-wiki-doc-list">
                {unlinkedArtifacts.map((art) => {
                  const selected =
                    target.kind === "legacy_artifact" && target.path === art.path;
                  return (
                    <button
                      key={art.path}
                      type="button"
                      data-selected={selected ? "true" : "false"}
                      aria-current={selected ? "page" : undefined}
                      onClick={() => handleSelectLegacyArtifact(art.path)}
                      title={`${art.title}\n${art.path}`}
                      className="gs-wiki-doc-row gs-no-press shrink-0 w-full min-w-0 max-w-full rounded-lg pl-3 pr-2.5 py-2 text-left flex flex-col items-stretch overflow-hidden gap-1"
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
                        <span
                          title={EXCLUSION_REASON_LABELS[art.exclusionReason]}
                          className="gs-badge gs-badge-neutral gs-badge-clamp shrink-0 max-w-[100px] px-1.5 py-0 text-[9.5px]"
                        >
                          {EXCLUSION_REASON_LABELS[art.exclusionReason]}
                        </span>
                      </div>
                      <span
                        title={art.path}
                        className="block w-full min-w-0 truncate font-mono text-[10px] gs-text-muted"
                      >
                        {art.path}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}
        </div>

        {showLeftAnnotationsDrawer && isLgDesktop && activeAnnotationTarget && (
          <div
            data-testid="task-report-annotations-sidebar"
            data-placement="left"
            className="gs-left-annotations-drawer absolute inset-0 z-20 flex flex-col min-h-0 bg-[var(--gs-sidebar)]"
          >
            <ReportAnnotationsPanel
              projectId={projectId}
              targetKind={activeAnnotationTarget.targetKind}
              targetKey={activeAnnotationTarget.targetKey}
              targetTitle={activeAnnotationTarget.targetTitle}
              sourceTaskId={activeAnnotationTarget.sourceTaskId}
              placement="left"
              controller={annotationsController}
              hoveredAnnotationId={hoveredAnnotationId}
              onHoverAnnotation={setHoveredAnnotationId}
              focusAnnotationId={drawerFocusAnnotationId}
              onLocateAnnotation={handleLocateAnnotation}
              onOpenCoordinatorChat={() =>
                openProjectView?.(projectId, "chat", {
                  navigationMode: "drill",
                })
              }
              onOpenTaskReport={(tid) => handleSelectTask(tid)}
              onOpenWorkerSession={(tid) =>
                openWorkerLiveSession?.(tid, {
                  projectId,
                  returnView: "reports",
                })
              }
              onAnnotationsChanged={() => void loadAnnotationCounts()}
              onClose={() => {
                setAnnotationsOpen(false);
                setDrawerFocusAnnotationId(null);
              }}
            />
          </div>
        )}
      </aside>

      {/* 右侧主画布：项目汇总 / 单任务结构化报告 / 历史过程产物 */}
      <main
        ref={attachMainRef}
        className={`gs-split-main flex-1 min-w-0 min-h-0 flex-col overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane gs-scroll-feather px-4 py-4 sm:px-9 sm:py-7 ${
          mobilePane === "list" ? "hidden lg:flex" : "flex"
        }`}
      >
        <div className="mb-3 flex items-center justify-between gap-2 lg:hidden">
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
            className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium"
          >
            <StudioIcon name="arrow-left" size="sm" />
            <span>返回报告列表</span>
          </button>
        </div>

        {/* ============ 视图 A：项目级任务报告汇总 ============ */}
        {target.kind === "rollup" && (
          <div
            data-testid="task-reports-rollup-view"
            className="mx-auto w-full max-w-[920px] min-w-0 flex flex-col gap-6 pb-10 gs-view-enter"
          >
            <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--gs-wiki-hairline)] pb-4 min-w-0">
              <div className="flex flex-col gap-1 min-w-0 flex-1 max-w-full">
                <div className="inline-flex items-center gap-2 min-w-0 max-w-full text-[11px] font-medium gs-text-muted">
                  <StudioIcon name="layers" size="xs" className="shrink-0" />
                  <span title={projectName} className="min-w-0 truncate">
                    {projectName}
                  </span>
                </div>
                <div className="flex items-center gap-2 min-w-0">
                  <h2 className="min-w-0 break-words text-[22px] font-semibold tracking-[-0.02em] text-[var(--gs-text-strong)]">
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

            {/* 4 格 KPI 指标条（无外框排版流） */}
            <div className="gs-report-kpi-grid">
              <div className="gs-doc-surface border-b border-[var(--gs-hairline)] py-3 pr-2 flex flex-col gap-1">
                <span className="text-[11px] gs-text-muted">任务报告总数</span>
                <div className="text-[22px] font-semibold tabular-nums text-[var(--gs-text-strong)]">
                  {summary?.totalTasks ?? 0}
                </div>
                <span className="text-[11px] gs-text-muted tabular-nums">
                  已完成 {summary?.completedTasks ?? 0} · 覆盖{" "}
                  {summary?.coveragePercent ?? 0}%
                </span>
              </div>
              <div className="gs-doc-surface border-b border-[var(--gs-hairline)] py-3 pr-2 flex flex-col gap-1">
                <span className="inline-flex items-center gap-1 text-[11px] gs-text-muted">
                  <span>结构化报告</span>
                  <StudioHelpTip
                    testId="reports-kpi-fivedim-help"
                    title={UI_HELP_COPY.fiveDimReport.title}
                    content={UI_HELP_COPY.fiveDimReport.body}
                  />
                </span>
                <div className="text-[22px] font-semibold tabular-nums text-[var(--gs-text-strong)]">
                  {summary?.structuredReportsCount ?? 0}
                </div>
                <span className="text-[11px] gs-text-subtle">按任务类型结构化</span>
              </div>
              <div className="gs-doc-surface border-b border-[var(--gs-hairline)] py-3 pr-2 flex flex-col gap-1">
                <span className="text-[11px] gs-text-muted">累计关键决策</span>
                <div className="text-[22px] font-semibold tabular-nums text-[var(--gs-text-strong)]">
                  {summary?.totalDecisionsCount ?? 0}
                </div>
                <span className="text-[11px] gs-text-subtle">跨任务追溯</span>
              </div>
              <div className="gs-doc-surface border-b border-[var(--gs-hairline)] py-3 pr-2 flex flex-col gap-1">
                <span className="text-[11px] gs-text-muted">技术选型 / 过程产物</span>
                <div className="text-[22px] font-semibold tabular-nums text-[var(--gs-text-strong)]">
                  {summary?.totalTechChoicesCount ?? 0}
                  <span className="text-sm font-normal gs-text-muted">
                    {" "}
                    / {summary?.totalProcessArtifactsCount ?? 0}
                  </span>
                </div>
                <span className="text-[11px] gs-text-subtle">过程归档已隔离出 Wiki</span>
              </div>
            </div>

            {/* 按报告类型分布快筛 */}
            {reports.length > 0 && (
              <section className="gs-doc-section flex flex-col gap-2.5 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="inline-flex items-center gap-2 text-[13px] font-semibold text-[var(--gs-text-strong)]">
                    <StudioIcon name="filter" size="xs" tone="muted" />
                    <span>按报告类型分布</span>
                  </h3>
                  {reportTypeFilter !== "all" && (
                    <button
                      type="button"
                      onClick={() => setReportTypeFilter("all")}
                      className="text-[11px] gs-text-muted hover:text-[var(--gs-text)]"
                    >
                      显示全部
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5 min-w-0">
                  {TASK_REPORT_TYPE_SPECS.map((spec) => {
                    const count =
                      summary?.reportTypeCounts?.[spec.id] ??
                      reportTypeCounts[spec.id] ??
                      0;
                    if (count === 0) return null;
                    const active = reportTypeFilter === spec.id;
                    return (
                      <button
                        key={spec.id}
                        type="button"
                        data-testid={`reports-type-chip-${spec.id}`}
                        data-active={active ? "true" : "false"}
                        onClick={() =>
                          setReportTypeFilter(active ? "all" : spec.id)
                        }
                        className="gs-wiki-pill inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-medium"
                      >
                        <StudioIcon name={getReportTypeIcon(spec.id)} size="xs" />
                        <span>{spec.shortLabel}</span>
                        <span className="font-mono tabular-nums text-[10px] opacity-80">
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {/* 近期视觉与交互成品 */}
            {(summary?.recentVisualDeliverables?.length ?? 0) > 0 && (
              <section className="gs-doc-section flex flex-col gap-3 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="inline-flex items-center gap-2 text-[14px] font-semibold text-[var(--gs-text-strong)]">
                    <StudioIcon name="image" size="sm" tone="muted" />
                    <span>近期视觉与交互成品</span>
                  </h3>
                  <span className="text-[11px] gs-text-muted tabular-nums">
                    {summary!.recentVisualDeliverables!.length} 项交付
                  </span>
                </div>
                <div className="gs-report-two-col min-w-0">
                  {summary!.recentVisualDeliverables!.map((item) => (
                    <div
                      key={item.taskId}
                      className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-3 flex flex-col gap-2 min-w-0"
                    >
                      <div className="flex items-center justify-between gap-2 min-w-0">
                        <span className="gs-badge gs-badge-neutral shrink-0 px-1.5 py-0 text-[10px]">
                          {getTaskReportTypeSpec(item.reportType).shortLabel}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleSelectTask(item.taskId)}
                          className="text-[11px] gs-text-muted hover:text-[var(--gs-text)] shrink-0"
                        >
                          查看详情 →
                        </button>
                      </div>
                      <div className="text-[12.5px] font-semibold text-[var(--gs-text-strong)] break-words">
                        {item.taskTitle}
                      </div>
                      <p className="text-xs gs-text-secondary break-words [overflow-wrap:anywhere]">
                        {item.summary}
                      </p>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* 近期策划与调研结论 */}
            {(summary?.recentDesignAndResearchHighlights?.length ?? 0) > 0 && (
              <section className="gs-doc-section flex flex-col gap-3 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="inline-flex items-center gap-2 text-[14px] font-semibold text-[var(--gs-text-strong)]">
                    <StudioIcon name="lightbulb" size="sm" tone="muted" />
                    <span>近期策划与调研结论</span>
                  </h3>
                  <span className="text-[11px] gs-text-muted tabular-nums">
                    {summary!.recentDesignAndResearchHighlights!.length} 条结论
                  </span>
                </div>
                <div className="gs-doc-entry-list flex flex-col gap-2.5 min-w-0">
                  {summary!.recentDesignAndResearchHighlights!.map((item) => (
                    <div
                      key={item.taskId}
                      className="gs-doc-entry py-1 flex flex-col gap-1 min-w-0"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="gs-badge gs-badge-neutral shrink-0 px-1.5 py-0 text-[10px]">
                            {getTaskReportTypeSpec(item.reportType).shortLabel}
                          </span>
                          <span className="text-[12.5px] font-semibold text-[var(--gs-text-strong)] break-words">
                            {item.taskTitle}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleSelectTask(item.taskId)}
                          className="text-[11px] gs-text-muted hover:text-[var(--gs-text)] shrink-0"
                        >
                          查看详情 →
                        </button>
                      </div>
                      <p className="text-xs text-[var(--gs-text)] break-words [overflow-wrap:anywhere]">
                        {item.headline}
                      </p>
                      {item.detail && (
                        <p className="text-[11px] gs-text-muted break-words [overflow-wrap:anywhere]">
                          {item.detail}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* 近期 QA 验收与排错动态 */}
            {(summary?.recentQaAndBugfixHighlights?.length ?? 0) > 0 && (
              <section className="gs-doc-section flex flex-col gap-3 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="inline-flex items-center gap-2 text-[14px] font-semibold text-[var(--gs-text-strong)]">
                    <StudioIcon name="shield-check" size="sm" tone="muted" />
                    <span>近期 QA 验收与排错动态</span>
                  </h3>
                </div>
                <div className="gs-doc-entry-list flex flex-col gap-2.5 min-w-0">
                  {summary!.recentQaAndBugfixHighlights!.map((item) => (
                    <div
                      key={item.taskId}
                      className="gs-doc-entry py-1 flex flex-col gap-1 min-w-0"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="gs-badge gs-badge-neutral shrink-0 px-1.5 py-0 text-[10px]">
                            {item.badgeLabel}
                          </span>
                          <span className="text-[12.5px] font-semibold text-[var(--gs-text-strong)] break-words">
                            {item.taskTitle}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleSelectTask(item.taskId)}
                          className="text-[11px] gs-text-muted hover:text-[var(--gs-text)] shrink-0"
                        >
                          查看详情 →
                        </button>
                      </div>
                      <p className="text-xs text-[var(--gs-text)] break-words [overflow-wrap:anywhere]">
                        {item.headline}
                      </p>
                      {item.detail && (
                        <p className="text-[11px] gs-text-muted break-words [overflow-wrap:anywhere]">
                          {item.detail}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* 核心决策汇总 */}
            <section className="gs-doc-section flex flex-col gap-3.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="inline-flex items-center gap-2 text-[14px] font-semibold text-[var(--gs-text-strong)]">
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
                <div className="gs-doc-entry-list flex flex-col gap-3">
                  {summary.recentDecisions.map((d, idx) => (
                    <div
                      key={`${d.taskId}-${idx}`}
                      className="gs-doc-entry py-1 flex flex-col gap-1.5 min-w-0"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1 max-w-full">
                          <span className="min-w-0 max-w-full break-words [overflow-wrap:anywhere] text-[13px] font-semibold text-[var(--gs-text-strong)]">
                            {d.title}
                          </span>
                          <span className="gs-badge gs-badge-neutral shrink-0 px-2 py-0 text-[10px]">
                            {OWNER_LABEL_MAP[d.owner] ?? d.owner}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleSelectTask(d.taskId)}
                          className="text-[11px] gs-text-muted hover:text-[var(--gs-text)] inline-flex items-center gap-1 max-w-full min-w-0"
                        >
                          <span className="max-w-[180px] truncate">
                            {d.taskTitle}
                          </span>
                          <StudioIcon name="arrow-right" size="xs" className="shrink-0" />
                        </button>
                      </div>
                      <p className="text-xs text-[var(--gs-text)] leading-relaxed break-words [overflow-wrap:anywhere]">
                        {d.decision}
                      </p>
                      {d.rationale && (
                        <p className="text-[11.5px] gs-text-muted leading-relaxed break-words [overflow-wrap:anywhere]">
                          理由：{d.rationale}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* 技术选型汇总 */}
            <section className="gs-doc-section flex flex-col gap-3.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="inline-flex items-center gap-2 text-[14px] font-semibold text-[var(--gs-text-strong)]">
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
                <div className="gs-report-two-col">
                  {summary.recentTechChoices.map((tc, idx) => (
                    <div
                      key={`${tc.taskId}-${idx}`}
                      className="gs-doc-entry py-1 flex flex-col gap-1.5 min-w-0"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                        <span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere] text-[12.5px] font-semibold text-[var(--gs-text-strong)]">
                          {tc.topic}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleSelectTask(tc.taskId)}
                          className="text-[10.5px] gs-text-muted hover:text-[var(--gs-text)] shrink-0"
                        >
                          查看任务 →
                        </button>
                      </div>
                      <div className="text-xs font-medium text-[var(--gs-text)] break-words [overflow-wrap:anywhere]">
                        选定：{tc.chosen}
                      </div>
                      <p className="text-[11.5px] gs-text-muted leading-relaxed break-words [overflow-wrap:anywhere]">
                        理由：{tc.rationale}
                      </p>
                      {tc.alternatives.length > 0 && (
                        <div className="text-[10.5px] gs-text-muted">
                          对比备选：{tc.alternatives.join(" / ")}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* 整体架构演进摘要 */}
            <section className="gs-doc-section flex flex-col gap-3.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="inline-flex items-center gap-2 text-[14px] font-semibold text-[var(--gs-text-strong)]">
                  <StudioIcon name="network" size="sm" tone="muted" />
                  <span>整体架构设计演进</span>
                </h3>
              </div>
              {!summary || summary.architectureHighlights.length === 0 ? (
                <p className="text-xs gs-text-muted">暂无架构设计记录。</p>
              ) : (
                <div className="gs-doc-entry-list flex flex-col gap-3">
                  {summary.architectureHighlights.map((ah) => (
                    <div
                      key={ah.taskId}
                      className="gs-doc-entry py-1 flex flex-col gap-1.5 min-w-0"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                        <span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere] text-[12.5px] font-semibold text-[var(--gs-text-strong)]">
                          {ah.taskTitle}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleSelectTask(ah.taskId)}
                          className="gs-btn-ghost shrink-0 rounded-lg border px-2 py-0.5 text-[10.5px] font-medium"
                        >
                          完整架构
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
                  ))}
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
              className="relative mx-auto w-full max-w-[880px] min-w-0 flex flex-col gap-6 pb-10 pr-9 sm:pr-10 gs-view-enter"
            >
              {/* 头部信息与操作 */}
              <header className="flex flex-col gap-3 min-w-0 border-b border-[var(--gs-wiki-hairline)] pb-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`${getStatusMeta(activeReport.status).badgeClass} px-2 py-0.5 text-[11px]`}
                    >
                      <StatusSignalIndicator
                        signal={getStatusMeta(activeReport.status).signal}
                        showQuietIcon
                      />
                      <span>{getStatusMeta(activeReport.status).label}</span>
                    </span>
                    <span
                      data-testid="task-report-type-badge"
                      className="gs-badge gs-badge-neutral inline-flex items-center gap-1 px-2 py-0.5 text-[11px]"
                    >
                      <StudioIcon name={activeTypeIcon} size="xs" />
                      <span>{activeTypeSpec.label}</span>
                    </span>
                    <span
                      className={`${SOURCE_META[activeReport.source].badgeClass} px-2 py-0.5 text-[11px]`}
                    >
                      {SOURCE_META[activeReport.source].label}
                    </span>
                    <StudioHelpTip
                      testId="report-source-help"
                      title={UI_HELP_COPY.reportSource.title}
                      content={UI_HELP_COPY.reportSource.body}
                    />
                    <span className="gs-badge gs-badge-neutral px-2 py-0.5 text-[11px] font-mono tabular-nums">
                      完整度 {activeReport.completeness.score}/
                      {activeReport.completeness.total}
                    </span>
                    <StudioHelpTip
                      testId="report-fivedim-help"
                      title={UI_HELP_COPY.fiveDimReport.title}
                      content={UI_HELP_COPY.fiveDimReport.body}
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      data-testid="task-report-annotations-toggle"
                      onClick={() => {
                        setAnnotatingArtifactPath(null);
                        setDrawerFocusAnnotationId(null);
                        setAnnotationsOpen((v) => !v);
                      }}
                      className={`${
                        annotationsOpen && !annotatingArtifactPath
                          ? "gs-btn-primary"
                          : "gs-btn-ghost border"
                      } inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium`}
                    >
                      <StudioIcon name="edit" size="xs" />
                      <span>{toggleButtonLabel}</span>
                    </button>
                    <button
                      type="button"
                      data-testid="task-report-edit-btn"
                      onClick={handleStartEdit}
                      className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium"
                    >
                      <StudioIcon name="edit" size="xs" />
                      <span>{editing ? "编辑中" : "编辑/补充"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyMarkdown}
                      className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium"
                    >
                      <StudioIcon
                        name={copiedMarkdown ? "check" : "copy"}
                        size="xs"
                      />
                      <span>{copiedMarkdown ? "已复制 Markdown" : "复制 Markdown"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        openWorkerLiveSession(activeReport.taskId, {
                          projectId,
                          returnView: "reports",
                        })
                      }
                      className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium text-[var(--gs-text)]"
                    >
                      <StudioIcon name="message" size="xs" />
                      <span>
                        {activeReport.status === "running" ||
                        activeReport.status === "starting" ||
                        activeReport.status === "queued" ||
                        activeReport.status === "needs_input"
                          ? "进入实时会话"
                          : "会话回看"}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        openExecutionDrawer("workers", activeReport.taskId)
                      }
                      className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium"
                    >
                      <StudioIcon name="terminal" size="xs" />
                      <span>右侧栏对比</span>
                    </button>
                  </div>
                </div>

                <h2 className="min-w-0 max-w-full break-words [overflow-wrap:anywhere] text-[22px] leading-[1.3] font-semibold tracking-[-0.02em] text-[var(--gs-text)]">
                  {activeReport.title}
                </h2>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 min-w-0 text-[11.5px] gs-text-muted">
                  <span className="font-mono break-all">{activeReport.taskId}</span>
                  <span className="min-w-0 max-w-full break-all">{activeReport.roleLabel}</span>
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

                {activeReport.completeness.missingSections.length > 0 && !editing && (
                  <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 text-[11.5px] gs-text-muted flex flex-wrap items-center justify-between gap-2">
                    <span>
                      待补充维度：
                      {activeReport.completeness.missingSections
                        .map((s) => getReportDimensionLabel(activeReportType, s))
                        .join("、")}
                    </span>
                    <button
                      type="button"
                      onClick={handleStartEdit}
                      className="text-[11px] font-medium text-[var(--gs-text)] underline underline-offset-2"
                    >
                      立即补充
                    </button>
                  </div>
                )}
              </header>

              {/* 编辑模式表单 vs 类型化只读版式 */}
              {editing ? (
                <TaskReportTypedEditor
                  key={activeReport.taskId}
                  report={activeReport}
                  saving={saving}
                  saveError={saveError}
                  onCancel={() => setEditing(false)}
                  onSave={handleSaveTypedReport}
                />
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
                    onOpenImageLightbox={(idx) =>
                      setLightboxState({
                        items: reportImageLightboxItems,
                        index: idx,
                      })
                    }
                    onOpenKnowledgeDoc={(docPath) =>
                      openKnowledgeDoc(docPath, projectId)
                    }
                    onStartEdit={handleStartEdit}
                    flashedSectionKey={flashedSectionKey}
                    onAnnotateSection={handleOpenSectionAnnotation}
                    annotatingArtifactPath={annotatingArtifactPath}
                    annotationsOpen={annotationsOpen}
                    onToggleAnnotateArtifact={(artPath) => {
                      if (annotatingArtifactPath === artPath && annotationsOpen) {
                        setAnnotatingArtifactPath(null);
                      } else {
                        setAnnotatingArtifactPath(artPath);
                        setPendingSectionDraft(null);
                        setAnnotationsOpen(true);
                      }
                    }}
                  />
                  <ReportInlineAnnotationLayer
                    key={
                      activeAnnotationTarget
                        ? `${activeAnnotationTarget.targetKind}:${activeAnnotationTarget.targetKey}`
                        : "task-report-none"
                    }
                    containerRef={articleRef}
                    active={!editing && !annotatingArtifactPath}
                    controller={annotationsController}
                    hoveredAnnotationId={hoveredAnnotationId}
                    flashedAnnotationId={flashedAnnotationId}
                    onHoverAnnotation={setHoveredAnnotationId}
                    pendingSectionDraft={pendingSectionDraft}
                    onClearPendingSectionDraft={() => setPendingSectionDraft(null)}
                    onRequestConvertInDrawer={handleRequestConvertInDrawer}
                  />
                </>
              )}
            </article>
          );
        })()}

        {/* ============ 视图 C：历史/未关联过程产物查看 ============ */}
        {target.kind === "legacy_artifact" && activeLegacyArtifact && (
          <article
            ref={articleRef}
            data-testid="legacy-process-artifact-view"
            className="relative mx-auto w-full max-w-[840px] min-w-0 flex flex-col gap-5 pb-10 pr-9 sm:pr-10 gs-view-enter"
          >
            <header className="flex flex-col gap-3 min-w-0 border-b border-[var(--gs-wiki-hairline)] pb-4">
              <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                <span className="min-w-0 max-w-full break-all font-mono text-xs gs-text-muted">
                  {activeLegacyArtifact.path}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="legacy-artifact-annotations-toggle"
                    onClick={() => {
                      setDrawerFocusAnnotationId(null);
                      setAnnotationsOpen((v) => !v);
                    }}
                    className={`${
                      annotationsOpen ? "gs-btn-primary" : "gs-btn-ghost border"
                    } inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium`}
                  >
                    <StudioIcon name="edit" size="xs" />
                    <span>{toggleButtonLabel}</span>
                  </button>
                  {activeLegacyArtifact.kind === "markdown" && (
                    <button
                      type="button"
                      disabled={promotingPath === activeLegacyArtifact.path}
                      onClick={() =>
                        void handlePromoteArtifactToWiki(activeLegacyArtifact.path)
                      }
                      className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
                    >
                      <StudioIcon name="book-open" size="xs" />
                      <span>
                        {promotingPath === activeLegacyArtifact.path
                          ? "提权中…"
                          : "提权纳入 Wiki"}
                      </span>
                    </button>
                  )}
                </div>
              </div>
              <h2 className="min-w-0 max-w-full break-words [overflow-wrap:anywhere] text-[20px] font-semibold text-[var(--gs-text)]">
                {activeLegacyArtifact.title}
              </h2>
              <div className="gs-doc-entry text-xs gs-text-secondary leading-relaxed">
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
                    setLightboxState({
                      items:
                        legacyImageLightboxItems.length > 0
                          ? legacyImageLightboxItems
                          : [
                              {
                                id: `legacy-stage:${activeLegacyArtifact.path}`,
                                src: resolveArtifactMediaUrl(
                                  activeLegacyArtifact.path,
                                  activeLegacyArtifact.rawUrl,
                                ),
                                alt: activeLegacyArtifact.name,
                                title: activeLegacyArtifact.title,
                                sourcePath: activeLegacyArtifact.path,
                                sizeBytes: activeLegacyArtifact.sizeBytes,
                              },
                            ],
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
                  content={previewArtifactContent ?? ""}
                  className="gs-wiki-prose"
                  context={{
                    surface: "report",
                    projectId,
                    docPath: activeLegacyArtifact.path,
                  }}
                />
              </div>
            ) : (
              <pre className="gs-doc-surface py-2 font-mono text-xs overflow-x-auto whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                {previewArtifactContent ?? ""}
              </pre>
            )}
            <ReportInlineAnnotationLayer
              key={
                activeAnnotationTarget
                  ? `${activeAnnotationTarget.targetKind}:${activeAnnotationTarget.targetKey}`
                  : "legacy-none"
              }
              containerRef={articleRef}
              active={
                activeLegacyArtifact.kind === "markdown" &&
                !loadingArtifact &&
                !artifactError
              }
              controller={annotationsController}
              hoveredAnnotationId={hoveredAnnotationId}
              flashedAnnotationId={flashedAnnotationId}
              onHoverAnnotation={setHoveredAnnotationId}
              onRequestConvertInDrawer={handleRequestConvertInDrawer}
            />
          </article>
        )}
      </main>
      </div>

      {showLeftAnnotationsDrawer && !isLgDesktop && activeAnnotationTarget && (
        <div
          className="gs-modal-scrim fixed inset-0 z-40 flex lg:hidden"
          onClick={() => {
            setAnnotationsOpen(false);
            setDrawerFocusAnnotationId(null);
          }}
        >
          <div
            data-testid="task-report-annotations-sidebar"
            data-placement="left"
            onClick={(e) => e.stopPropagation()}
            className="gs-left-annotations-drawer h-full w-[min(92vw,360px)] border-r border-[var(--gs-border)] flex flex-col min-h-0 bg-[var(--gs-sidebar)]"
          >
            <ReportAnnotationsPanel
              projectId={projectId}
              targetKind={activeAnnotationTarget.targetKind}
              targetKey={activeAnnotationTarget.targetKey}
              targetTitle={activeAnnotationTarget.targetTitle}
              sourceTaskId={activeAnnotationTarget.sourceTaskId}
              placement="left"
              controller={annotationsController}
              hoveredAnnotationId={hoveredAnnotationId}
              onHoverAnnotation={setHoveredAnnotationId}
              focusAnnotationId={drawerFocusAnnotationId}
              onLocateAnnotation={handleLocateAnnotation}
              onOpenCoordinatorChat={() =>
                openProjectView?.(projectId, "chat", {
                  navigationMode: "drill",
                })
              }
              onOpenTaskReport={(tid) => handleSelectTask(tid)}
              onOpenWorkerSession={(tid) =>
                openWorkerLiveSession?.(tid, {
                  projectId,
                  returnView: "reports",
                })
              }
              onAnnotationsChanged={() => void loadAnnotationCounts()}
              onClose={() => {
                setAnnotationsOpen(false);
                setDrawerFocusAnnotationId(null);
              }}
            />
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
    </div>
  );
}
