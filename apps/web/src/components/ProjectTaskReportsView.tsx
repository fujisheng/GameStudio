import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { StudioIcon } from "./icons";
import { StatusSignalIndicator } from "./ui/StatusSignalIndicator";
import { resolveWorkerJobSignal } from "../lib/status-signals";
import {
  api,
  type ExcludedKnowledgeCandidate,
  type KnowledgeExclusionReason,
  type ProjectTaskReportsResponse,
  type TaskReportDecisionItem,
  type TaskReportDecisionOwner,
  type TaskReportDiffFileSummary,
  type TaskReportDiffFilesResponse,
  type TaskReportRecord,
  type TaskReportSource,
  type TaskReportTechnicalChoice,
} from "../lib/api";
import { reconcileReportChangedFiles } from "../lib/report-diff-utils";
import { AudioMediaCard, VideoMediaCard } from "../lib/markdown-plugins";
import { isImagePath, type MediaLightboxItem } from "../lib/media-viewer";
import { resolveMediaUrl } from "../lib/runtime";
import { useStudio } from "../lib/store";
import { computeTaskReportsSignature } from "../lib/sidebar-unread";
import { InlineMediaThumbnail, MediaLightbox } from "./media";
import { MarkdownContent } from "./MarkdownContent";
import { TaskReportChangedFilesList } from "./TaskReportChangedFilesList";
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

const OWNER_LABEL_MAP: Readonly<Record<string, string>> = {
  producer: "制作人拍板",
  worker: "Worker 自主",
  constraint: "硬约束锁定",
  team: "团队共识",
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

const SECTION_LABELS: Readonly<Record<string, string>> = {
  decisions: "关键决策",
  implementation: "实施方案",
  technicalChoices: "技术选型",
  outcome: "达成效果",
  architecture: "架构设计",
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

function linesToArray(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

interface EditorDraft {
  executiveSummary: string;
  decisions: TaskReportDecisionItem[];
  technicalChoices: TaskReportTechnicalChoice[];
  archOverview: string;
  archDataFlow: string;
  archBoundariesText: string;
  implApproach: string;
  implStepsText: string;
  implFilesText: string;
  outcomeAchieved: string;
  outcomeMetricsText: string;
  outcomeVerification: string;
  outcomeRisksText: string;
}

function createEditorDraft(report: TaskReportRecord): EditorDraft {
  return {
    executiveSummary: report.executiveSummary,
    decisions: report.decisions.map((d) => ({ ...d, alternatives: [...d.alternatives] })),
    technicalChoices: report.technicalChoices.map((tc) => ({
      ...tc,
      alternatives: [...tc.alternatives],
    })),
    archOverview: report.architecture.overview,
    archDataFlow: report.architecture.dataFlow,
    archBoundariesText: report.architecture.boundaries.join("\n"),
    implApproach: report.implementation.approach,
    implStepsText: report.implementation.steps.join("\n"),
    implFilesText: report.implementation.changedFiles.join("\n"),
    outcomeAchieved: report.outcome.achieved,
    outcomeMetricsText: report.outcome.metrics.join("\n"),
    outcomeVerification: report.outcome.verification,
    outcomeRisksText: report.outcome.risksOrFollowups.join("\n"),
  };
}

export function ProjectTaskReportsView({
  projectId,
  projectName,
}: ProjectTaskReportsViewProps) {
  const {
    selectedTaskReportId,
    setSelectedTaskReportId,
    openKnowledgeDoc,
    openExecutionDrawer,
    openReportFileDiff,
    executionDrawerOpen,
    selectedExecutionJobId,
    selectedExecutionDiffFilePath,
    openWorkerLiveSession,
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
  const [query, setQuery] = useState("");
  const [mobilePane, setMobilePane] = useState<"list" | "reader">("list");

  const [target, setTarget] = useState<ActivePaneTarget>(() =>
    selectedTaskReportId
      ? { kind: "task", taskId: selectedTaskReportId }
      : { kind: "rollup" },
  );

  // 编辑结构化任务报告状态
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<EditorDraft | null>(null);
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
  const { scrollRef: listScrollRef } = useScrollFeather<HTMLDivElement>();
  const { scrollRef: mainScrollRef } = useScrollFeather<HTMLElement>();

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

  useEffect(() => {
    void loadReports();
  }, [loadReports, dispatchVersion]);

  useEffect(() => {
    if (selectedTaskReportId) {
      setTarget({ kind: "task", taskId: selectedTaskReportId });
      setEditing(false);
      setMobilePane("reader");
    }
  }, [selectedTaskReportId]);

  const reports = useMemo(() => data?.reports ?? [], [data]);
  const unlinkedArtifacts = useMemo(
    () => data?.unlinkedProcessArtifacts ?? [],
    [data],
  );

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
      if (q) {
        const hay = [
          rep.title,
          rep.taskId,
          rep.roleLabel,
          rep.executiveSummary,
          ...rep.decisions.map((d) => `${d.title} ${d.decision}`),
          ...rep.technicalChoices.map((tc) => `${tc.topic} ${tc.chosen}`),
          rep.architecture.overview,
        ]
          .join("\n")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [reports, statusFilter, sourceFilter, query]);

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
    setSelectedTaskReportId(taskId);
    setEditing(false);
    setDraft(null);
    setPreviewArtifactPath(null);
    setMobilePane("reader");
  };

  const handleSelectRollup = () => {
    setTarget({ kind: "rollup" });
    setSelectedTaskReportId(null);
    setEditing(false);
    setDraft(null);
    setPreviewArtifactPath(null);
    setMobilePane("reader");
  };

  const handleSelectLegacyArtifact = (artifactPath: string) => {
    setTarget({ kind: "legacy_artifact", path: artifactPath });
    setSelectedTaskReportId(null);
    setEditing(false);
    setDraft(null);
    setMobilePane("reader");
  };

  const handleStartEdit = () => {
    if (!activeReport) return;
    setDraft(createEditorDraft(activeReport));
    setSaveError(null);
    setEditing(true);
  };

  const handleSaveReport = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeReport || !draft || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      const cleanedDecisions = draft.decisions
        .filter((d) => d.title.trim() && d.decision.trim())
        .map((d) => ({
          ...d,
          title: d.title.trim(),
          decision: d.decision.trim(),
          rationale: d.rationale.trim(),
          alternatives: d.alternatives.map((a) => a.trim()).filter(Boolean),
        }));
      const cleanedTechChoices = draft.technicalChoices
        .filter((tc) => tc.topic.trim() && tc.chosen.trim() && tc.rationale.trim())
        .map((tc) => ({
          ...tc,
          topic: tc.topic.trim(),
          chosen: tc.chosen.trim(),
          rationale: tc.rationale.trim(),
          alternatives: tc.alternatives.map((a) => a.trim()).filter(Boolean),
          ...(tc.tradeoffs?.trim() ? { tradeoffs: tc.tradeoffs.trim() } : {}),
        }));

      await api.upsertProjectTaskReport(projectId, activeReport.taskId, {
        title: activeReport.title,
        executiveSummary: draft.executiveSummary.trim(),
        decisions: cleanedDecisions,
        technicalChoices: cleanedTechChoices,
        architecture: {
          overview: draft.archOverview.trim(),
          modules: activeReport.architecture.modules,
          dataFlow: draft.archDataFlow.trim(),
          boundaries: linesToArray(draft.archBoundariesText),
          ...(activeReport.architecture.diagramMermaid
            ? { diagramMermaid: activeReport.architecture.diagramMermaid }
            : {}),
        },
        implementation: {
          approach: draft.implApproach.trim(),
          steps: linesToArray(draft.implStepsText),
          changedFiles: linesToArray(draft.implFilesText),
        },
        outcome: {
          achieved: draft.outcomeAchieved.trim(),
          metrics: linesToArray(draft.outcomeMetricsText),
          verification: draft.outcomeVerification.trim(),
          risksOrFollowups: linesToArray(draft.outcomeRisksText),
        },
        processArtifactPaths: activeReport.processArtifacts.map((a) => a.path),
        wikiDocsUpdated: activeReport.wikiDocsUpdated.map((w) => w.path),
      });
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

  const summary = data?.summary;

  return (
    <div
      data-testid="project-task-reports-view"
      data-mobile-pane={mobilePane}
      className="gs-split-view gs-split-pane flex flex-1 min-h-0 flex-col lg:flex-row w-full overflow-hidden bg-[var(--gs-bg)]"
    >
      <div className="gs-split-layout gs-split-pane flex flex-1 min-h-0 min-w-0 flex-col lg:flex-row w-full overflow-hidden">
      {/* 左侧任务报告索引与筛选栏 */}
      <aside
        className={`gs-wiki-sidebar gs-split-aside-wide w-full lg:w-[328px] xl:w-[352px] min-w-0 min-h-0 overflow-hidden overflow-x-hidden shrink-0 flex-col border-b lg:border-b-0 lg:border-r ${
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
                  return (
                    <button
                      key={rep.taskId}
                      type="button"
                      data-testid="task-report-item"
                      data-task-id={rep.taskId}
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
                            <StudioIcon name="check-circle" size="xs" tone="muted" />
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
                        <span
                          title={rep.roleLabel}
                          className="min-w-0 flex-1 truncate"
                        >
                          {rep.roleLabel} · {formatDateTime(rep.updatedAt)}
                        </span>
                        <span
                          title={`五维完整度 ${rep.completeness.score}/${rep.completeness.total}`}
                          className="inline-flex items-center gap-1 shrink-0 font-mono tabular-nums"
                        >
                          <span>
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
      </aside>

      {/* 右侧主画布：项目汇总 / 单任务结构化报告 / 历史过程产物 */}
      <main
        ref={mainScrollRef}
        className={`gs-split-main flex-1 min-w-0 min-h-0 flex-col overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane gs-scroll-feather px-4 py-4 sm:px-9 sm:py-7 ${
          mobilePane === "list" ? "hidden lg:flex" : "flex"
        }`}
      >
        <div className="mb-3 flex items-center justify-between gap-2 lg:hidden">
          <button
            type="button"
            onClick={() => setMobilePane("list")}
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
                <span className="text-[11px] gs-text-subtle">五维完整</span>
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

        {/* ============ 视图 B：单任务五维结构化报告 ============ */}
        {target.kind === "task" && activeReport && (
          <article
            data-testid="task-report-detail-view"
            className="mx-auto w-full max-w-[880px] min-w-0 flex flex-col gap-6 pb-10 gs-view-enter"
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
                    五维完整度 {activeReport.completeness.score}/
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
                      .map((s) => SECTION_LABELS[s] ?? s)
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

            {/* 编辑模式表单 */}
            {editing && draft ? (
              <form
                data-testid="task-report-editor-form"
                onSubmit={handleSaveReport}
                className="gs-wiki-paper rounded-2xl p-6 flex flex-col gap-5"
              >
                <div className="flex items-center justify-between border-b border-[var(--gs-wiki-hairline)] pb-3">
                  <h3 className="text-[15px] font-semibold text-[var(--gs-text)]">
                    编辑结构化任务报告
                  </h3>
                  <button
                    type="button"
                    onClick={() => setEditing(false)}
                    className="gs-icon-btn rounded-lg p-1 gs-text-muted"
                  >
                    <StudioIcon name="close" size="sm" />
                  </button>
                </div>

                <div className="flex flex-col gap-1.5 text-xs">
                  <label className="font-medium text-[var(--gs-text-secondary)]">
                    执行摘要
                  </label>
                  <textarea
                    rows={3}
                    data-testid="task-report-edit-summary"
                    value={draft.executiveSummary}
                    onChange={(e) =>
                      setDraft({ ...draft, executiveSummary: e.target.value })
                    }
                    className="gs-input rounded-xl border p-2.5 leading-relaxed"
                  />
                </div>

                {/* 决策列表编辑 */}
                <div className="flex flex-col gap-2 text-xs">
                  <div className="flex items-center justify-between">
                    <label className="font-semibold text-[var(--gs-text)]">
                      1. 采用的关键决策
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setDraft({
                          ...draft,
                          decisions: [
                            ...draft.decisions,
                            {
                              title: "",
                              decision: "",
                              rationale: "",
                              alternatives: [],
                              owner: "worker",
                            },
                          ],
                        })
                      }
                      className="gs-btn-ghost rounded-lg border px-2 py-0.5 text-[11px]"
                    >
                      + 添加决策
                    </button>
                  </div>
                  {draft.decisions.map((d, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl border border-[var(--gs-border)] p-3 flex flex-col gap-2"
                    >
                      <div className="grid sm:grid-cols-3 gap-2">
                        <input
                          type="text"
                          value={d.title}
                          onChange={(e) => {
                            const next = [...draft.decisions];
                            next[idx] = { ...d, title: e.target.value };
                            setDraft({ ...draft, decisions: next });
                          }}
                          placeholder="决策议题"
                          className="gs-input sm:col-span-2 rounded-lg border px-2.5 py-1.5"
                        />
                        <StudioSelect
                          ariaLabel="决策归属方"
                          size="sm"
                          value={d.owner}
                          onChange={(next) => {
                            const nextDecisions = [...draft.decisions];
                            nextDecisions[idx] = {
                              ...d,
                              owner: next as TaskReportDecisionOwner,
                            };
                            setDraft({ ...draft, decisions: nextDecisions });
                          }}
                          className="w-full"
                          options={[
                            { value: "producer", label: "制作人拍板" },
                            { value: "worker", label: "Worker 自主" },
                            { value: "constraint", label: "硬约束锁定" },
                            { value: "team", label: "团队共识" },
                          ]}
                        />
                      </div>
                      <input
                        type="text"
                        value={d.decision}
                        onChange={(e) => {
                          const next = [...draft.decisions];
                          next[idx] = { ...d, decision: e.target.value };
                          setDraft({ ...draft, decisions: next });
                        }}
                        placeholder="最终决策结论"
                        className="gs-input rounded-lg border px-2.5 py-1.5"
                      />
                      <input
                        type="text"
                        value={d.rationale}
                        onChange={(e) => {
                          const next = [...draft.decisions];
                          next[idx] = { ...d, rationale: e.target.value };
                          setDraft({ ...draft, decisions: next });
                        }}
                        placeholder="决策理由（可选）"
                        className="gs-input rounded-lg border px-2.5 py-1.5"
                      />
                    </div>
                  ))}
                </div>

                {/* 技术选型编辑 */}
                <div className="flex flex-col gap-2 text-xs">
                  <div className="flex items-center justify-between">
                    <label className="font-semibold text-[var(--gs-text)]">
                      2. 技术方案与选型理由
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setDraft({
                          ...draft,
                          technicalChoices: [
                            ...draft.technicalChoices,
                            {
                              topic: "",
                              chosen: "",
                              alternatives: [],
                              rationale: "",
                            },
                          ],
                        })
                      }
                      className="gs-btn-ghost rounded-lg border px-2 py-0.5 text-[11px]"
                    >
                      + 添加选型
                    </button>
                  </div>
                  {draft.technicalChoices.map((tc, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl border border-[var(--gs-border)] p-3 flex flex-col gap-2"
                    >
                      <div className="grid sm:grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={tc.topic}
                          onChange={(e) => {
                            const next = [...draft.technicalChoices];
                            next[idx] = { ...tc, topic: e.target.value };
                            setDraft({ ...draft, technicalChoices: next });
                          }}
                          placeholder="技术议题"
                          className="gs-input rounded-lg border px-2.5 py-1.5"
                        />
                        <input
                          type="text"
                          value={tc.chosen}
                          onChange={(e) => {
                            const next = [...draft.technicalChoices];
                            next[idx] = { ...tc, chosen: e.target.value };
                            setDraft({ ...draft, technicalChoices: next });
                          }}
                          placeholder="选定方案"
                          className="gs-input rounded-lg border px-2.5 py-1.5"
                        />
                      </div>
                      <input
                        type="text"
                        value={tc.rationale}
                        onChange={(e) => {
                          const next = [...draft.technicalChoices];
                          next[idx] = { ...tc, rationale: e.target.value };
                          setDraft({ ...draft, technicalChoices: next });
                        }}
                        placeholder="选型理由与对比依据"
                        className="gs-input rounded-lg border px-2.5 py-1.5"
                      />
                    </div>
                  ))}
                </div>

                {/* 架构设计 */}
                <div className="flex flex-col gap-2 text-xs">
                  <label className="font-semibold text-[var(--gs-text)]">
                    3. 整体架构设计
                  </label>
                  <textarea
                    rows={3}
                    value={draft.archOverview}
                    onChange={(e) =>
                      setDraft({ ...draft, archOverview: e.target.value })
                    }
                    placeholder="整体架构概述与分层思路"
                    className="gs-input rounded-xl border p-2.5"
                  />
                  <input
                    type="text"
                    value={draft.archDataFlow}
                    onChange={(e) =>
                      setDraft({ ...draft, archDataFlow: e.target.value })
                    }
                    placeholder="核心数据与状态流转链路"
                    className="gs-input rounded-xl border px-2.5 py-2"
                  />
                  <textarea
                    rows={2}
                    value={draft.archBoundariesText}
                    onChange={(e) =>
                      setDraft({ ...draft, archBoundariesText: e.target.value })
                    }
                    placeholder="关键边界与约束（每行一条）"
                    className="gs-input rounded-xl border p-2.5"
                  />
                </div>

                {/* 实施方案 */}
                <div className="flex flex-col gap-2 text-xs">
                  <label className="font-semibold text-[var(--gs-text)]">
                    4. 最终实施方案
                  </label>
                  <textarea
                    rows={3}
                    value={draft.implApproach}
                    onChange={(e) =>
                      setDraft({ ...draft, implApproach: e.target.value })
                    }
                    placeholder="最终如何实施落地"
                    className="gs-input rounded-xl border p-2.5"
                  />
                  <textarea
                    rows={3}
                    value={draft.implStepsText}
                    onChange={(e) =>
                      setDraft({ ...draft, implStepsText: e.target.value })
                    }
                    placeholder="关键实施步骤（每行一步）"
                    className="gs-input rounded-xl border p-2.5"
                  />
                  <textarea
                    rows={2}
                    value={draft.implFilesText}
                    onChange={(e) =>
                      setDraft({ ...draft, implFilesText: e.target.value })
                    }
                    placeholder="主要改动文件路径（每行一个）"
                    className="gs-input rounded-xl border p-2.5 font-mono"
                  />
                </div>

                {/* 达成效果 */}
                <div className="flex flex-col gap-2 text-xs">
                  <label className="font-semibold text-[var(--gs-text)]">
                    5. 最终达成效果与验收证据
                  </label>
                  <textarea
                    rows={2}
                    value={draft.outcomeAchieved}
                    onChange={(e) =>
                      setDraft({ ...draft, outcomeAchieved: e.target.value })
                    }
                    placeholder="最终达成效果"
                    className="gs-input rounded-xl border p-2.5"
                  />
                  <textarea
                    rows={2}
                    value={draft.outcomeVerification}
                    onChange={(e) =>
                      setDraft({ ...draft, outcomeVerification: e.target.value })
                    }
                    placeholder="测试与实机验收证据"
                    className="gs-input rounded-xl border p-2.5"
                  />
                </div>

                {saveError && (
                  <div className="gs-callout gs-callout-danger rounded-xl px-3.5 py-2.5 text-xs">
                    {saveError}
                  </div>
                )}

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditing(false)}
                    className="gs-btn-ghost rounded-xl border px-4 py-2 text-xs font-medium"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    data-testid="task-report-save-btn"
                    disabled={saving}
                    className="gs-btn-primary rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50"
                  >
                    {saving ? "保存中…" : "保存结构化报告"}
                  </button>
                </div>
              </form>
            ) : (
              <>
                {/* 执行摘要 */}
                <section className="gs-doc-surface pt-1 flex flex-col gap-2 min-w-0">
                  <div className="gs-section-label">执行摘要</div>
                  {activeReport.executiveSummary ? (
                    <MarkdownContent
                      content={activeReport.executiveSummary}
                      className="gs-wiki-prose text-[13.5px] leading-relaxed"
                      context={{ surface: "report", projectId }}
                    />
                  ) : (
                    <p className="text-[13.5px] leading-relaxed gs-text-muted">
                      暂无执行摘要
                    </p>
                  )}
                </section>

                {/* 1. 采用的关键决策 */}
                <section className="gs-doc-section flex flex-col gap-3 min-w-0">
                  <h3 className="inline-flex items-center gap-2 text-[14.5px] font-semibold text-[var(--gs-text-strong)]">
                    <StudioIcon name="shield-check" size="sm" tone="muted" />
                    <span>1. 采用的关键决策</span>
                    <span className="gs-wiki-count-badge">
                      {activeReport.decisions.length}
                    </span>
                  </h3>
                  {activeReport.decisions.length === 0 ? (
                    <p className="text-xs gs-text-muted">
                      暂无记录，可点击上方「编辑/补充」完善。
                    </p>
                  ) : (
                    <div className="gs-doc-entry-list flex flex-col gap-3 min-w-0">
                      {activeReport.decisions.map((d, idx) => (
                        <div
                          key={idx}
                          className="gs-doc-entry py-1 flex flex-col gap-1.5 min-w-0"
                        >
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <span className="min-w-0 max-w-full break-words [overflow-wrap:anywhere] text-[13px] font-semibold text-[var(--gs-text-strong)]">
                              {d.title}
                            </span>
                            <span className="gs-badge gs-badge-neutral shrink-0 px-2 py-0 text-[10px]">
                              {OWNER_LABEL_MAP[d.owner] ?? d.owner}
                            </span>
                          </div>
                          <p className="text-xs text-[var(--gs-text)] leading-relaxed break-words [overflow-wrap:anywhere]">
                            {d.decision}
                          </p>
                          {d.rationale && (
                            <p className="text-[11.5px] gs-text-muted leading-relaxed break-words [overflow-wrap:anywhere]">
                              依据：{d.rationale}
                            </p>
                          )}
                          {d.alternatives.length > 0 && (
                            <div className="text-[11px] gs-text-muted break-words [overflow-wrap:anywhere]">
                              未采纳备选：{d.alternatives.join("；")}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* 2. 技术方案与选型理由 */}
                <section className="gs-doc-section flex flex-col gap-3 min-w-0">
                  <h3 className="inline-flex items-center gap-2 text-[14.5px] font-semibold text-[var(--gs-text-strong)]">
                    <StudioIcon name="cpu" size="sm" tone="muted" />
                    <span>2. 技术方案与选型理由</span>
                    <span className="gs-wiki-count-badge">
                      {activeReport.technicalChoices.length}
                    </span>
                  </h3>
                  {activeReport.technicalChoices.length === 0 ? (
                    <p className="text-xs gs-text-muted">
                      暂未记录技术选型。
                    </p>
                  ) : (
                    <div className="gs-doc-entry-list flex flex-col gap-3 min-w-0">
                      {activeReport.technicalChoices.map((tc, idx) => (
                        <div
                          key={idx}
                          className="gs-doc-entry py-1 flex flex-col gap-1.5 min-w-0"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                            <span className="min-w-0 max-w-full text-[13px] font-semibold text-[var(--gs-text-strong)] break-words [overflow-wrap:anywhere]">
                              {tc.topic}
                            </span>
                            <span className="gs-badge gs-badge-neutral shrink-0 px-2 py-0 text-[10.5px]">
                              选定方案
                            </span>
                          </div>
                          <p className="text-xs font-medium text-[var(--gs-text)] break-words [overflow-wrap:anywhere]">
                            {tc.chosen}
                          </p>
                          <p className="text-[11.5px] gs-text-secondary leading-relaxed break-words [overflow-wrap:anywhere]">
                            选型理由：{tc.rationale}
                          </p>
                          {tc.alternatives.length > 0 && (
                            <div className="text-[11px] gs-text-muted break-words [overflow-wrap:anywhere]">
                              备选方案对比：{tc.alternatives.join(" / ")}
                            </div>
                          )}
                          {tc.tradeoffs && (
                            <div className="text-[11px] gs-text-muted break-words [overflow-wrap:anywhere]">
                              权衡取舍：{tc.tradeoffs}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* 3. 整体架构设计 */}
                <section className="gs-doc-section flex flex-col gap-3.5 min-w-0">
                  <h3 className="inline-flex items-center gap-2 text-[14.5px] font-semibold text-[var(--gs-text-strong)]">
                    <StudioIcon name="network" size="sm" tone="muted" />
                    <span>3. 整体架构设计</span>
                  </h3>
                  {!activeReport.architecture.overview &&
                  activeReport.architecture.modules.length === 0 &&
                  !activeReport.architecture.dataFlow &&
                  activeReport.architecture.boundaries.length === 0 ? (
                    <p className="text-xs gs-text-muted">
                      暂未记录架构设计。
                    </p>
                  ) : (
                    <div className="flex flex-col gap-3 min-w-0">
                      {activeReport.architecture.overview && (
                        <MarkdownContent
                          content={activeReport.architecture.overview}
                          className="gs-wiki-prose text-xs"
                          context={{ surface: "report", projectId }}
                        />
                      )}
                      {activeReport.architecture.modules.length > 0 && (
                        <div className="gs-report-two-col min-w-0">
                          {activeReport.architecture.modules.map((mod, idx) => (
                            <div
                              key={idx}
                              className="gs-doc-entry py-1 flex flex-col gap-1 min-w-0"
                            >
                              <div className="min-w-0 break-words [overflow-wrap:anywhere] text-[12.5px] font-semibold text-[var(--gs-text-strong)]">
                                {mod.name}
                              </div>
                              <p className="text-[11.5px] gs-text-secondary leading-relaxed break-words [overflow-wrap:anywhere]">
                                {mod.responsibility}
                              </p>
                              {mod.paths.length > 0 && (
                                <div className="flex flex-wrap gap-1.5 pt-0.5 min-w-0">
                                  {mod.paths.map((p) => (
                                    <code
                                      key={p}
                                      className="max-w-full break-all rounded bg-[var(--gs-surface-subtle)] px-1.5 py-0.5 font-mono text-[10px] gs-text-muted"
                                    >
                                      {p}
                                    </code>
                                  ))}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                      {activeReport.architecture.dataFlow && (
                        <div className="gs-doc-entry py-1 text-xs min-w-0 break-words">
                          <span className="font-semibold text-[var(--gs-text-strong)]">
                            数据与状态流转：
                          </span>
                          <span className="font-mono text-[11.5px] gs-text-secondary">
                            {activeReport.architecture.dataFlow}
                          </span>
                        </div>
                      )}
                      {activeReport.architecture.boundaries.length > 0 && (
                        <div className="flex flex-col gap-1">
                          <div className="text-[11px] font-semibold gs-text-muted">
                            架构边界与约束
                          </div>
                          <ul className="list-disc pl-5 text-xs gs-text-secondary space-y-1">
                            {activeReport.architecture.boundaries.map((b, i) => (
                              <li key={i}>{b}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}
                </section>

                {/* 4. 最终实施方案 */}
                <section className="gs-doc-section flex flex-col gap-3.5 min-w-0">
                  <h3 className="inline-flex items-center gap-2 text-[14.5px] font-semibold text-[var(--gs-text-strong)]">
                    <StudioIcon name="wrench" size="sm" tone="muted" />
                    <span>4. 最终实施方案</span>
                  </h3>

                  {activeReport.implementation.approach ? (
                    <MarkdownContent
                      content={activeReport.implementation.approach}
                      className="gs-wiki-prose text-xs"
                      context={{ surface: "report", projectId }}
                    />
                  ) : (
                    <p className="text-xs gs-text-muted">暂无实施过程说明。</p>
                  )}

                  {activeReport.implementation.steps.length > 0 && (
                    <div className="flex flex-col gap-1.5">
                      <div className="text-[11px] font-semibold gs-text-muted">
                        实施步骤
                      </div>
                      <ol className="list-decimal pl-5 text-xs text-[var(--gs-text)] space-y-1">
                        {activeReport.implementation.steps.map((s, i) => (
                          <li key={i}>{s}</li>
                        ))}
                      </ol>
                    </div>
                  )}

                  {reconciledChangedFiles.length > 0 && (
                    <TaskReportChangedFilesList
                      files={reconciledChangedFiles}
                      activeFilePath={activeDiffFilePath}
                      loading={loadingDiffManifest}
                      totals={
                        diffManifest?.taskId === activeReport.taskId
                          ? diffManifest.totals
                          : null
                      }
                      unavailableReason={
                        diffManifest?.taskId === activeReport.taskId
                          ? diffManifest.unavailableReason
                          : null
                      }
                      onSelectFile={handleOpenChangedFileDiff}
                    />
                  )}

                  {/* 关联过程产物（已隔离出 Wiki，可在任务报告内直接查阅） */}
                  {activeReport.processArtifacts.length > 0 && (
                    <div className="flex flex-col gap-3 min-w-0 pt-2 border-t border-[var(--gs-wiki-hairline)]">
                      <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold gs-text-muted">
                        <span>关联过程产物</span>
                        <StudioHelpTip
                          testId="report-process-artifacts-help"
                          title={UI_HELP_COPY.processArchiveIsolation.title}
                          content={UI_HELP_COPY.processArchiveIsolation.body}
                        />
                      </div>

                      {reportImageLightboxItems.length > 0 && (
                        <div
                          data-testid="task-report-image-artifacts"
                          className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 min-w-0"
                        >
                          {reportImageLightboxItems.map((imgItem, idx) => (
                            <InlineMediaThumbnail
                              key={imgItem.id}
                              item={imgItem}
                              variant="grid"
                              onOpen={() =>
                                setLightboxState({
                                  items: reportImageLightboxItems,
                                  index: idx,
                                })
                              }
                            />
                          ))}
                        </div>
                      )}

                      {reportArtifactPartitions.av.length > 0 && (
                        <div className="space-y-2 min-w-0">
                          {reportArtifactPartitions.av.map((art) => {
                            const mediaUrl = resolveArtifactMediaUrl(
                              art.path,
                              art.rawUrl,
                            );
                            return art.kind === "audio" ? (
                              <AudioMediaCard
                                key={art.path}
                                src={mediaUrl}
                                title={art.title || art.name}
                              />
                            ) : (
                              <VideoMediaCard
                                key={art.path}
                                src={mediaUrl}
                                title={art.title || art.name}
                              />
                            );
                          })}
                        </div>
                      )}

                      {reportArtifactPartitions.docs.length > 0 && (
                        <>
                          <div className="flex flex-wrap gap-1.5 min-w-0">
                            {reportArtifactPartitions.docs.map((art) => {
                              const selected = previewArtifactPath === art.path;
                              return (
                                <button
                                  key={art.path}
                                  type="button"
                                  title={art.path}
                                  data-active={selected ? "true" : "false"}
                                  onClick={() =>
                                    setPreviewArtifactPath(selected ? null : art.path)
                                  }
                                  className="gs-wiki-pill inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-left text-[11px] font-mono"
                                >
                                  <StudioIcon name="file-text" size="xs" className="shrink-0" />
                                  <span className="truncate">{art.path}</span>
                                </button>
                              );
                            })}
                          </div>
                          {previewArtifactPath && (
                            <div className="border-t border-[var(--gs-hairline)] pt-3 max-h-96 overflow-y-auto gs-scroll-pane">
                              {loadingArtifact ? (
                                <div className="text-xs gs-text-muted">
                                  正在加载过程产物…
                                </div>
                              ) : artifactError ? (
                                <div className="text-xs gs-status-text-danger">
                                  {artifactError}
                                </div>
                              ) : previewArtifactKind === "markdown" ? (
                                <MarkdownContent
                                  content={previewArtifactContent ?? ""}
                                  className="gs-wiki-prose text-xs"
                                  context={{
                                    surface: "report",
                                    projectId,
                                    docPath: previewArtifactPath,
                                  }}
                                />
                              ) : (
                                <pre className="font-mono text-[11px] whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                                  {previewArtifactContent ?? ""}
                                </pre>
                              )}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}

                  {/* 同步固化的 Wiki 核心文档 */}
                  {activeReport.wikiDocsUpdated.length > 0 && (
                    <div className="flex flex-col gap-2 min-w-0 pt-2 border-t border-[var(--gs-wiki-hairline)]">
                      <div className="text-[11px] font-semibold gs-text-muted">
                        同步固化的核心 Wiki 资产
                      </div>
                      <div className="flex flex-wrap gap-1.5 min-w-0">
                        {activeReport.wikiDocsUpdated.map((doc) => (
                          <button
                            key={doc.path}
                            type="button"
                            title={`${doc.title} (${doc.path})`}
                            onClick={() => openKnowledgeDoc(doc.path)}
                            className="gs-btn-ghost inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-left text-[11px]"
                          >
                            <StudioIcon name="book-open" size="xs" className="shrink-0" />
                            <span className="min-w-0 truncate">{doc.title}</span>
                            <span className="min-w-0 max-w-[45%] shrink-0 truncate font-mono text-[10px] gs-text-muted">
                              ({doc.path})
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </section>

                {/* 5. 最终达成效果与验收证据 */}
                <section className="gs-doc-section flex flex-col gap-3.5 min-w-0">
                  <h3 className="inline-flex items-center gap-2 text-[14.5px] font-semibold text-[var(--gs-text-strong)]">
                    <StudioIcon name="check-circle" size="sm" tone="muted" />
                    <span>5. 最终达成效果与验收证据</span>
                  </h3>

                  {activeReport.outcome.achieved ? (
                    <MarkdownContent
                      content={activeReport.outcome.achieved}
                      className="gs-wiki-prose text-xs"
                      context={{ surface: "report", projectId }}
                    />
                  ) : (
                    <p className="text-xs gs-text-muted">暂无达成效果摘要。</p>
                  )}

                  {activeReport.outcome.metrics.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 min-w-0">
                      {activeReport.outcome.metrics.map((m, idx) => (
                        <span
                          key={idx}
                          className="gs-badge gs-badge-neutral !whitespace-normal break-words [overflow-wrap:anywhere] text-left px-2.5 py-0.5 text-[11px]"
                        >
                          {m}
                        </span>
                      ))}
                    </div>
                  )}

                  {activeReport.gateReport &&
                    activeReport.gateReport.checks.length > 0 && (
                      <div className="gs-doc-entry py-1 flex flex-col gap-1.5 min-w-0">
                        <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--gs-text-strong)]">
                          <span>确定性门禁校验</span>
                          <StudioHelpTip
                            testId="report-gate-help"
                            title={UI_HELP_COPY.deterministicGate.title}
                            content={UI_HELP_COPY.deterministicGate.body}
                          />
                        </div>
                        {activeReport.gateReport.checks.map((chk) => (
                          <div
                            key={chk.name}
                            className="flex items-start justify-between gap-2 text-[11px] min-w-0"
                          >
                            <span className="inline-flex items-center gap-1.5 font-mono min-w-0">
                              <StudioIcon
                                name={chk.ok ? "check-circle" : "alert-triangle"}
                                size="xs"
                                tone={chk.ok ? "success" : "danger"}
                                className="shrink-0"
                              />
                              <span className="truncate">{chk.name}</span>
                            </span>
                            <span className="min-w-0 max-w-[55%] break-words text-right gs-text-muted">{chk.detail}</span>
                          </div>
                        ))}
                      </div>
                    )}

                  {activeReport.outcome.verification && (
                    <div className="gs-doc-entry py-1 text-xs leading-relaxed text-[var(--gs-text-secondary)] min-w-0">
                      <div className="text-[11px] font-semibold text-[var(--gs-text-strong)] mb-1">
                        验证与自测证据
                      </div>
                      <MarkdownContent
                        content={activeReport.outcome.verification}
                        className="gs-wiki-prose text-xs"
                        context={{ surface: "report", projectId }}
                      />
                    </div>
                  )}

                  {activeReport.outcome.risksOrFollowups.length > 0 && (
                    <div className="flex flex-col gap-1">
                      <div className="text-[11px] font-semibold gs-text-muted">
                        已知风险与后续事项
                      </div>
                      <ul className="list-disc pl-5 text-xs gs-text-secondary space-y-1">
                        {activeReport.outcome.risksOrFollowups.map((r, i) => (
                          <li key={i}>{r}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </section>
              </>
            )}
          </article>
        )}

        {/* ============ 视图 C：历史/未关联过程产物查看 ============ */}
        {target.kind === "legacy_artifact" && activeLegacyArtifact && (
          <article
            data-testid="legacy-process-artifact-view"
            className="mx-auto w-full max-w-[840px] min-w-0 flex flex-col gap-5 pb-10 gs-view-enter"
          >
            <header className="flex flex-col gap-3 min-w-0 border-b border-[var(--gs-wiki-hairline)] pb-4">
              <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                <span className="min-w-0 max-w-full break-all font-mono text-xs gs-text-muted">
                  {activeLegacyArtifact.path}
                </span>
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
          </article>
        )}
      </main>
      </div>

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
