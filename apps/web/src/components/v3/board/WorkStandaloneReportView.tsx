import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  ExplorePlan,
  Project,
  WorkItem,
} from "@gamestudio/protocol";
import {
  api,
  type ProjectTaskReportsResponse,
  type TaskReportDiffFileSummary,
  type TaskReportDiffFilesResponse,
  type TaskReportRecord,
  type UpsertTaskReportInput,
  type WorkerJob,
} from "../../../lib/api";
import { lazyWithRetry } from "../../../lib/lazy-with-retry";
import { buildGamePreviewHref } from "../../../lib/plugins";
import { reconcileReportChangedFiles } from "../../../lib/report-diff-utils";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import { resolveMediaUrl } from "../../../lib/runtime";
import { useOptionalStudio } from "../../../lib/store";
import { getTaskReportTypeSpec } from "../../../lib/task-report-presentation";
import { useTargetReportAnnotations } from "../../../lib/use-target-report-annotations";
import { formatWorkItemKey } from "../../../lib/v3/key-tasks";
import type { StandaloneWorkView } from "../../../lib/v3/workspace-state";
import type { WorkDetailSubTab } from "../../../lib/v3/work-col2-store";
import type { MediaLightboxItem } from "../../../lib/media-viewer";
import type { ExplorePlanExpandedTicketSummary } from "../../ExplorePlanPanel";
import { StudioIcon } from "../../icons";
import { ReportAnnotationsPanel } from "../../ReportAnnotationsPanel";
import { ReportInlineAnnotationLayer } from "../../ReportInlineAnnotationLayer";
import { RightDockUtilityCluster } from "../../right-dock";
import { TaskReportTypedBody } from "../../TaskReportTypedBody";
import { Button } from "../../ui/Button";
import { EmptyState } from "../../ui/EmptyState";
import { IconActionButton } from "../../ui/IconActionButton";
import { Menu, type MenuItem } from "../../ui/Menu";
import "../../../styles/work-detail-v5.css";

const LazyTaskReportTypedEditor = lazyWithRetry(() =>
  import("../../TaskReportTypedEditor").then((m) => ({
    default: m.TaskReportTypedEditor,
  })),
);

const LazyExplorePlanPanel = lazyWithRetry(() =>
  import("../../ExplorePlanPanel").then((m) => ({
    default: m.ExplorePlanPanel,
  })),
);

export interface WorkStandaloneReportViewProps {
  project: Project;
  workItems: ReadonlyArray<WorkItem>;
  jobs: ReadonlyArray<WorkerJob>;
  standaloneReportId: string | null;
  standaloneWorkView: StandaloneWorkView;
  hideBackToBoard?: boolean;
  backLabel?: string;
  backTestId?: string;
  onBackToBoard: () => void;
  onOpenWorkItem: (itemId: string, subTab?: WorkDetailSubTab) => void;
  onOpenStandaloneReport: (taskId: string) => void;
  onRefreshBoard: () => Promise<void> | void;
}

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i;

function isImagePath(p: string): boolean {
  return IMAGE_EXT_RE.test(p.trim());
}

function stripMarkdownPreview(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#>*_`~[\]()!]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getQaBadgeClass(label: string): string {
  if (/不通过|退回|失败|fail/i.test(label)) {
    return "text-[var(--destructive,var(--gs-danger))]";
  }
  if (/有条件|警告|partial|warn/i.test(label)) {
    return "text-[var(--warning,var(--gs-warning))]";
  }
  return "text-[var(--success,var(--gs-success))]";
}

const OWNER_LABEL_MAP: Record<string, string> = {
  producer: "制作人拍板",
  worker: "Worker 自主",
  constraint: "硬约束锁定",
  team: "团队共识",
};

/**
 * Mode C inside Work domain (lazy-loaded):
 * - Unlinked standalone task reports (with [转为工作项] & [关联工作项])
 * - Project delivery rollup (4 KPI + 6 cross-task sections)
 * - Unexpanded creative ExplorePlan fullpage panel
 */
export function WorkStandaloneReportView({
  project,
  workItems,
  jobs,
  standaloneReportId,
  standaloneWorkView,
  hideBackToBoard = false,
  backLabel = "返回看板",
  backTestId,
  onBackToBoard,
  onOpenWorkItem,
  onOpenStandaloneReport,
  onRefreshBoard,
}: WorkStandaloneReportViewProps) {
  const studio = useOptionalStudio();
  const rightDockActions = useOptionalRightDockActions();

  // ---- Mode C1: Standalone unlinked report state ----
  const [report, setReport] = useState<TaskReportRecord | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [diffManifest, setDiffManifest] = useState<TaskReportDiffFilesResponse | null>(null);
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [activeDiffPath, setActiveDiffPath] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [annotationsOpen, setAnnotationsOpen] = useState(false);
  const [hoveredAnnotationId, setHoveredAnnotationId] = useState<string | null>(null);
  const [linkMenuOpen, setLinkMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [converting, setConverting] = useState(false);
  const [previewArtifactPath, setPreviewArtifactPath] = useState<string | null>(null);
  const [previewArtifactKind, setPreviewArtifactKind] = useState("markdown");
  const [previewArtifactContent, setPreviewArtifactContent] = useState<string | null>(null);
  const [loadingArtifact, setLoadingArtifact] = useState(false);
  const [artifactError, setArtifactError] = useState<string | null>(null);

  // ---- Mode C2: Rollup state ----
  const [rollupData, setRollupData] = useState<ProjectTaskReportsResponse | null>(null);
  const [loadingRollup, setLoadingRollup] = useState(false);

  // ---- Mode C3: Creative ExplorePlan state ----
  const [creativePlan, setCreativePlan] = useState<ExplorePlan | null>(null);
  const [expandedTickets, setExpandedTickets] = useState<ExplorePlanExpandedTicketSummary[]>([]);
  const [loadingPlan, setLoadingPlan] = useState(false);
  const [planBusy, setPlanBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const articleRef = useRef<HTMLDivElement | null>(null);
  const linkBtnRef = useRef<HTMLButtonElement | null>(null);
  const moreBtnRef = useRef<HTMLButtonElement | null>(null);

  const selectedPlanId = studio?.selectedCreativePlanId ?? null;

  const resolveArtifactMediaUrl = useCallback(
    (artPath: string, rawUrl?: string | null) =>
      resolveMediaUrl(
        rawUrl ||
          `/api/projects/${encodeURIComponent(project.id)}/knowledge/raw?path=${encodeURIComponent(artPath)}`,
      ),
    [project.id],
  );

  // Load Mode C1 report
  useEffect(() => {
    if (!standaloneReportId || !project.id) {
      setReport(null);
      setDiffManifest(null);
      return;
    }
    let cancelled = false;
    setLoadingReport(true);
    setLoadingDiff(true);
    setEditing(false);
    setSaveError(null);
    setErrorMsg(null);
    void Promise.allSettled([
      api.getProjectTaskReport(project.id, standaloneReportId),
      api.getTaskReportDiffFiles(project.id, standaloneReportId),
    ]).then(([repRes, diffRes]) => {
      if (cancelled) return;
      if (repRes.status === "fulfilled") {
        setReport(repRes.value?.report ?? null);
      } else {
        setReport(null);
        setErrorMsg("未找到该任务报告");
      }
      setDiffManifest(diffRes.status === "fulfilled" ? (diffRes.value ?? null) : null);
      setLoadingReport(false);
      setLoadingDiff(false);
    });
    return () => {
      cancelled = true;
    };
  }, [project.id, standaloneReportId]);

  // Inline process artifact preview for Mode C1
  useEffect(() => {
    if (!previewArtifactPath || isImagePath(previewArtifactPath) || !project.id) {
      setPreviewArtifactContent(null);
      setArtifactError(null);
      setLoadingArtifact(false);
      return;
    }
    let cancelled = false;
    setLoadingArtifact(true);
    setArtifactError(null);
    void api
      .getProjectKnowledgeFile(project.id, previewArtifactPath)
      .then((res) => {
        if (cancelled) return;
        setPreviewArtifactContent(res.content);
        setPreviewArtifactKind(res.item.kind);
      })
      .catch((err) => {
        if (!cancelled) {
          setArtifactError(err instanceof Error ? err.message : "读取过程产物失败");
          setPreviewArtifactContent(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingArtifact(false);
      });
    return () => {
      cancelled = true;
    };
  }, [previewArtifactPath, project.id]);

  // Load Mode C2 rollup
  useEffect(() => {
    if (standaloneReportId || standaloneWorkView !== "rollup" || !project.id) return;
    let cancelled = false;
    setLoadingRollup(true);
    setErrorMsg(null);
    void api
      .listProjectTaskReports(project.id)
      .then((res) => {
        if (!cancelled) setRollupData(res ?? null);
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : "加载项目交付汇总失败");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingRollup(false);
      });
    return () => {
      cancelled = true;
    };
  }, [project.id, standaloneReportId, standaloneWorkView]);

  // Load Mode C3 creative ExplorePlan
  useEffect(() => {
    if (standaloneReportId || standaloneWorkView !== "creative_plan" || !project.id) return;
    let cancelled = false;
    setLoadingPlan(true);
    setErrorMsg(null);
    const load = async () => {
      try {
        if (selectedPlanId && typeof api.getExplorePlan === "function") {
          const res = await api.getExplorePlan(project.id, selectedPlanId);
          if (!cancelled) {
            setCreativePlan(res.plan);
            setExpandedTickets(res.expandedTickets ?? []);
          }
          return;
        }
        if (typeof api.getProjectHarnessState === "function") {
          const st = await api.getProjectHarnessState(project.id);
          const fallback = st.activePlan ?? st.plans?.[0] ?? null;
          if (!cancelled) {
            setCreativePlan(fallback);
            setExpandedTickets(
              fallback ? (st.expandedTicketsByPlanId?.[fallback.id] ?? []) : [],
            );
          }
        }
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : "加载方案草案失败");
        }
      } finally {
        if (!cancelled) setLoadingPlan(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [project.id, selectedPlanId, standaloneReportId, standaloneWorkView]);

  const annotationTarget = useMemo(
    () =>
      standaloneReportId && report
        ? {
            targetKind: "task_report" as const,
            targetKey: report.taskId,
            targetTitle: report.title,
            sourceTaskId: report.taskId,
          }
        : null,
    [report, standaloneReportId],
  );

  const annotationsController = useTargetReportAnnotations({
    projectId: project.id,
    target: annotationTarget,
  });

  const openAnnotationCount = useMemo(
    () => annotationsController.annotations.filter((a) => a.status === "open").length,
    [annotationsController.annotations],
  );

  const reportArtifactPartitions = useMemo(() => {
    const arts = report?.processArtifacts ?? [];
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
  }, [report?.processArtifacts]);

  const reportImageLightboxItems = useMemo<MediaLightboxItem[]>(
    () =>
      reportArtifactPartitions.images.map((art) => ({
        id: `standalone-art:${art.path}`,
        src: resolveArtifactMediaUrl(art.path, art.rawUrl),
        alt: art.title || art.name || art.path,
        title: art.name || art.path,
        sourcePath: art.path,
        sourceLabel: "任务过程产物",
      })),
    [reportArtifactPartitions.images, resolveArtifactMediaUrl],
  );

  const reconciledFiles = useMemo(
    () =>
      report
        ? reconcileReportChangedFiles(
            report.implementation?.changedFiles ?? [],
            diffManifest?.taskId === report.taskId ? diffManifest : null,
          )
        : [],
    [diffManifest, report],
  );

  const matchedJob = useMemo(
    () =>
      standaloneReportId ? (jobs.find((j) => j.id === standaloneReportId) ?? null) : null,
    [jobs, standaloneReportId],
  );

  const activeWorkItems = useMemo(
    () => workItems.filter((w) => w.archivedAt == null),
    [workItems],
  );

  const handleOpenDocInCol4 = (docPath: string) => {
    rightDockActions?.openRightDockPane({
      kind: "knowledge_doc",
      payload: { projectId: project.id, path: docPath },
    });
  };

  const liveDiffFilePath =
    studio?.executionDrawerOpen &&
    report &&
    studio.selectedExecutionJobId === report.taskId
      ? (studio.selectedExecutionDiffFilePath ?? null)
      : null;
  const effectiveActiveDiffPath = liveDiffFilePath ?? activeDiffPath;

  const handleOpenDiffInCol4 = (file: TaskReportDiffFileSummary) => {
    if (!report) return;
    setActiveDiffPath(file.path);
    rightDockActions?.openRightDockPane({
      kind: "file_diff",
      payload: { projectId: project.id, taskId: report.taskId, filePath: file.path },
    });
  };

  const handleConvertToWorkItem = async () => {
    if (!standaloneReportId || converting) return;
    setConverting(true);
    setErrorMsg(null);
    try {
      const res = await api.convertTicketToWorkItem(project.id, standaloneReportId);
      studio?.bumpWorkItemsVersion?.(project.id);
      await onRefreshBoard();
      onOpenWorkItem(res.item.id, "report");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "转为工作项失败");
    } finally {
      setConverting(false);
    }
  };

  const handleLinkToExistingWorkItem = async (targetItemId: string) => {
    if (!standaloneReportId) return;
    setConverting(true);
    setErrorMsg(null);
    try {
      await api.linkSessionToWorkItem(
        project.id,
        targetItemId,
        report?.sourceSessionId || standaloneReportId,
      );
      studio?.bumpWorkItemsVersion?.(project.id);
      await onRefreshBoard();
      onOpenWorkItem(targetItemId, "report");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "关联工作项失败");
    } finally {
      setConverting(false);
    }
  };

  const handleSaveReport = async (payload: UpsertTaskReportInput) => {
    if (!report || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      const res = await api.upsertProjectTaskReport(project.id, report.taskId, payload);
      setReport(res.report);
      setEditing(false);
      await onRefreshBoard();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "保存任务报告失败");
    } finally {
      setSaving(false);
    }
  };

  const handleExportMarkdown = () => {
    if (!report || typeof document === "undefined" || typeof Blob === "undefined") return;
    const blob = new Blob([report.markdownContent], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${report.taskId}-report.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const openRollupEntry = (taskId: string) => {
    const matched = rollupData?.reports?.find((r) => r.taskId === taskId);
    if (matched?.workItemId) {
      onOpenWorkItem(matched.workItemId, "report");
      return;
    }
    onOpenStandaloneReport(taskId);
  };

  // ---------------- Mode C1: Standalone Unlinked Report ----------------
  if (standaloneReportId) {
    const linkMenuItems: MenuItem[] = activeWorkItems.slice(0, 20).map((wi) => ({
      id: wi.id,
      label: `${formatWorkItemKey(wi)} ${wi.title}`,
      onSelect: () => void handleLinkToExistingWorkItem(wi.id),
    }));

    const moreMenuItems: MenuItem[] = report
      ? [
          {
            id: "edit",
            label: editing ? "取消编辑" : "编辑 / 补充报告",
            icon: "edit",
            onSelect: () => {
              setEditing((v) => !v);
              setSaveError(null);
            },
          },
          {
            id: "export-md",
            label: "导出 Markdown (.md)",
            icon: "download",
            onSelect: handleExportMarkdown,
          },
          {
            id: "open-worker-dock",
            label: "在辅助面板打开执行会话",
            icon: "terminal",
            dividerBefore: true,
            onSelect: () =>
              rightDockActions?.openRightDockPane({
                kind: "worker_session",
                payload: { projectId: project.id, jobId: report.taskId },
              }),
          },
          ...(reconciledFiles[0]
            ? [
                {
                  id: "open-diff-dock",
                  label: "在辅助面板对比 Diff",
                  icon: "file-diff" as const,
                  onSelect: () => handleOpenDiffInCol4(reconciledFiles[0]!),
                },
              ]
            : []),
        ]
      : [];

    return (
      <div
        data-testid="work-standalone-report-view"
        className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
      >
        <header
          data-testid="standalone-report-header"
          data-v2-page-header="true"
          className="gs-v2-page-header gs-v5-col3-header flex h-[48px] shrink-0 items-center justify-between gap-2 px-4"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            
            {!hideBackToBoard ? (
              <>
                <button
                  type="button"
                  data-testid={backTestId ?? "standalone-back-to-board"}
                  onClick={onBackToBoard}
                  className="inline-flex h-[28px] shrink-0 items-center gap-1 rounded-[6px] border-0 bg-transparent px-2 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                >
                  <StudioIcon name="arrow-left" size="xs" aria-hidden />
                  <span>{backLabel}</span>
                </button>
                <span aria-hidden="true" className="gs-header-utility-divider" />
              </>
            ) : null}
            <span
              data-testid="standalone-report-lineage-label"
              className="shrink-0 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]"
            >
              {report?.isPersonalSessionReport === false ? "独立交付报告" : "个人会话产出"}
            </span>
            {(report?.initiatorDisplayName || matchedJob?.initiatorDisplayName) ? (
              <span
                data-testid="standalone-report-initiator"
                className="shrink-0 text-[12px] text-[var(--muted-foreground,var(--gs-text-secondary))]"
              >
                · {report?.initiatorDisplayName || matchedJob?.initiatorDisplayName}
              </span>
            ) : null}
            <span aria-hidden="true" className="shrink-0 text-[var(--faint-foreground,var(--gs-text-subtle))]">
              /
            </span>
            <h1 className="min-w-0 truncate text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              {report?.title ?? "加载报告…"}
            </h1>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {report ? (
              <>
                {report.workItemId ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    testId="standalone-open-task-summary"
                    onClick={() =>
                      rightDockActions?.openRightDockPane({
                        kind: "task_summary",
                        title: "汇总验收报告",
                        payload: {
                          projectId: project.id,
                          itemId: report.workItemId!,
                        },
                      })
                    }
                  >
                    汇总验收
                  </Button>
                ) : null}
                {activeWorkItems.length > 0 ? (
                  <>
                    <Button
                      ref={linkBtnRef}
                      variant="ghost"
                      size="sm"
                      disabled={converting}
                      testId="standalone-link-work-item-btn"
                      onClick={() => setLinkMenuOpen((v) => !v)}
                    >
                      关联工作项
                    </Button>
                    <Menu
                      open={linkMenuOpen}
                      items={linkMenuItems}
                      onClose={() => setLinkMenuOpen(false)}
                      anchorRef={linkBtnRef}
                      ignoreOutsideRefs={[linkBtnRef]}
                      align="end"
                      minWidth={260}
                      ariaLabel="选择要关联的工作项"
                      testId="standalone-link-work-item-menu"
                    />
                  </>
                ) : null}
                <Button
                  variant="primary"
                  size="sm"
                  disabled={converting}
                  testId="standalone-convert-work-item-btn"
                  onClick={() => void handleConvertToWorkItem()}
                >
                  {converting ? "转换中…" : "转为工作项"}
                </Button>
                <button
                  type="button"
                  data-testid="standalone-annotations-toggle"
                  data-active={annotationsOpen ? "true" : "false"}
                  data-has-open={openAnnotationCount > 0 ? "true" : "false"}
                  onClick={() => setAnnotationsOpen((v) => !v)}
                  className="gs-work-annotation-count-btn"
                >
                  <StudioIcon name="annotate" size="xs" aria-hidden />
                  <span>{annotationsController.annotations.length}</span>
                </button>
                <IconActionButton
                  ref={moreBtnRef}
                  icon="more-horizontal"
                  label="更多操作"
                  testId="standalone-report-more-btn"
                  active={moreMenuOpen}
                  onClick={() => setMoreMenuOpen((v) => !v)}
                />
                <Menu
                  open={moreMenuOpen}
                  items={moreMenuItems}
                  onClose={() => setMoreMenuOpen(false)}
                  anchorRef={moreBtnRef}
                  ignoreOutsideRefs={[moreBtnRef]}
                  align="end"
                  minWidth={196}
                  ariaLabel="独立报告操作菜单"
                />
              </>
            ) : null}
            <div className="hidden lg:inline-flex items-center">
              <RightDockUtilityCluster showDivider className="ml-0.5" />
            </div>
          </div>
        </header>

        <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
          <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5">
            <div className="mx-auto flex w-full max-w-[760px] flex-col gap-5">
              {errorMsg ? (
                <div
                  role="alert"
                  className="rounded-[8px] bg-[var(--destructive-soft,var(--gs-danger-soft))] px-3 py-2 text-[12px] text-[var(--destructive,var(--gs-danger))]"
                >
                  {errorMsg}
                </div>
              ) : null}
              {loadingReport ? (
                <div className="py-12 text-center text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                  正在加载任务报告…
                </div>
              ) : !report ? (
                <EmptyState
                  icon="clipboard-check"
                  title="未找到该任务报告"
                  description="该报告可能已被移除或暂无权限访问。"
                  primaryAction={{ label: "返回看板", onClick: onBackToBoard }}
                />
              ) : (
                <>
                  {matchedJob?.previewUrl ? (
                    <div
                      data-testid="standalone-report-preview-bar"
                      className="gs-hairline-b flex items-center justify-between gap-2 pb-3"
                    >
                      <span className="text-[12px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
                        该交付包含可交互试玩预览
                      </span>
                      <a
                        href={buildGamePreviewHref(project.id)}
                        data-testid="report-footer-preview-link"
                        onClick={(e) => {
                          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
                            return;
                          }
                          e.preventDefault();
                          const href = buildGamePreviewHref(project.id);
                          if (!rightDockActions?.openExternalLink?.(href, "report")) {
                            studio?.openProjectView?.(project.id, "preview");
                          }
                        }}
                        className="inline-flex h-[28px] items-center gap-1.5 rounded-[7px] px-2.5 text-[12px] font-medium text-[var(--foreground,var(--gs-text-strong))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                      >
                        <StudioIcon name="gamepad" size="xs" aria-hidden />
                        <span>试玩预览</span>
                        <StudioIcon name="arrow-up-right" size="xs" aria-hidden />
                      </a>
                    </div>
                  ) : null}

                  <div ref={articleRef} className="gs-report-annotation-scope gs-work-annotation-scope relative min-w-0">
                    {editing ? (
                      <Suspense fallback={<div className="py-6 text-[12px] gs-text-muted">加载编辑器…</div>}>
                        <LazyTaskReportTypedEditor
                          key={report.taskId}
                          report={report}
                          saving={saving}
                          saveError={saveError}
                          onCancel={() => setEditing(false)}
                          onSave={handleSaveReport}
                        />
                      </Suspense>
                    ) : (
                      <>
                        <TaskReportTypedBody
                          projectId={project.id}
                          report={report}
                          reconciledChangedFiles={reconciledFiles}
                          diffManifest={diffManifest?.taskId === report.taskId ? diffManifest : null}
                          loadingDiffManifest={loadingDiff}
                          activeDiffFilePath={effectiveActiveDiffPath}
                          onSelectChangedFile={handleOpenDiffInCol4}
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
                            setPreviewArtifactPath((prev) => (prev === p ? null : p))
                          }
                          onOpenImageLightbox={(idx) => {
                            const item = reportImageLightboxItems[idx];
                            if (!item) return;
                            rightDockActions?.openRightDockPane({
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
                          }}
                          onOpenKnowledgeDoc={handleOpenDocInCol4}
                          onStartEdit={() => setEditing(true)}
                        />
                        <ReportInlineAnnotationLayer
                          containerRef={articleRef}
                          active={!editing}
                          controller={annotationsController}
                          hoveredAnnotationId={hoveredAnnotationId}
                          onHoverAnnotation={setHoveredAnnotationId}
                          onOpenAnnotationsDrawer={() => setAnnotationsOpen(true)}
                        />
                      </>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>

          {annotationsOpen && report ? (
            <aside
              data-col3-allowed-aside="true"
              data-testid="standalone-annotations-aside"
              className="gs-hairline-l flex w-[300px] shrink-0 min-h-0 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
            >
              <ReportAnnotationsPanel
                projectId={project.id}
                targetKind="task_report"
                targetKey={report.taskId}
                targetTitle={report.title}
                sourceTaskId={report.taskId}
                layout="sidebar"
                placement="right"
                controller={annotationsController}
                hoveredAnnotationId={hoveredAnnotationId}
                onHoverAnnotation={setHoveredAnnotationId}
                onOpenWorkerSession={(tid) =>
                  rightDockActions?.openRightDockPane({
                    kind: "worker_session",
                    payload: { projectId: project.id, jobId: tid },
                  })
                }
                onClose={() => setAnnotationsOpen(false)}
              />
            </aside>
          ) : null}
        </div>
      </div>
    );
  }

  // ---------------- Mode C2: Project Delivery Rollup ----------------
  if (standaloneWorkView === "rollup") {
    const summary = rollupData?.summary;
    return (
      <div
        data-testid="work-rollup-view"
        className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
      >
        <header
          data-testid="work-rollup-header"
          data-v2-page-header="true"
          className="gs-v2-page-header gs-v5-col3-header flex h-[48px] shrink-0 items-center justify-between gap-2 px-4"
        >
          <div className="flex min-w-0 items-center gap-2">
            
            {!hideBackToBoard ? (
              <>
                <button
                  type="button"
                  data-testid={backTestId ?? "work-rollup-back-btn"}
                  onClick={onBackToBoard}
                  className="inline-flex h-[28px] shrink-0 items-center gap-1 rounded-[6px] border-0 bg-transparent px-2 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                >
                  <StudioIcon name="arrow-left" size="xs" aria-hidden />
                  <span>{backLabel}</span>
                </button>
                <span aria-hidden="true" className="gs-header-utility-divider" />
              </>
            ) : null}
            <h1 className="truncate text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              项目交付汇总
            </h1>
          </div>
          <div className="hidden lg:inline-flex items-center">
            <RightDockUtilityCluster showDivider />
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5">
          <div className="mx-auto flex w-full max-w-[760px] flex-col gap-6 pb-8">
            {errorMsg ? (
              <div className="rounded-[8px] bg-[var(--destructive-soft,var(--gs-danger-soft))] px-3 py-2 text-[12px] text-[var(--destructive,var(--gs-danger))]">
                {errorMsg}
              </div>
            ) : null}
            {loadingRollup ? (
              <div className="py-12 text-center text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                正在汇总项目交付报告…
              </div>
            ) : (
              <>
                {/* 4 KPI cards */}
                <div className="gs-report-kpi-grid" data-testid="work-rollup-kpis">
                  <div className="gs-v2-rw-kpi-card gs-ring-hairline gs-squircle flex flex-col gap-1">
                    <span className="text-[11px] gs-text-muted">任务报告总数</span>
                    <div className="text-[20px] font-semibold tabular-nums text-[var(--foreground,var(--gs-text-strong))]">
                      {summary?.totalTasks ?? 0}
                    </div>
                    <span className="text-[11px] gs-text-muted tabular-nums">
                      已完成 {summary?.completedTasks ?? 0} · 覆盖 {summary?.coveragePercent ?? 0}%
                    </span>
                  </div>
                  <div className="gs-v2-rw-kpi-card gs-ring-hairline gs-squircle flex flex-col gap-1">
                    <span className="text-[11px] gs-text-muted">结构化报告</span>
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
                        {" "}/ {summary?.totalProcessArtifactsCount ?? 0}
                      </span>
                    </div>
                    <span className="text-[11px] gs-text-subtle">过程归档已隔离出 Wiki</span>
                  </div>
                </div>

                {/* 1. Visual deliverables */}
                <section className="gs-doc-section space-y-2.5">
                  <h2 className="text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                    近期视觉与交互成品
                  </h2>
                  {(summary?.recentVisualDeliverables?.length ?? 0) === 0 ? (
                    <p className="text-[12px] gs-text-muted">暂无视觉与交互成品记录。</p>
                  ) : (
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {summary!.recentVisualDeliverables!.map((item) => (
                        <div
                          key={item.taskId}
                          className="gs-v2-rw-card gs-ring-hairline gs-squircle flex flex-col gap-1.5 rounded-xl p-3"
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="gs-text-muted">
                              {getTaskReportTypeSpec(item.reportType).shortLabel}
                            </span>
                            <button
                              type="button"
                              onClick={() => openRollupEntry(item.taskId)}
                              className="border-0 bg-transparent p-0 text-[11px] gs-text-muted hover:text-[var(--foreground,var(--gs-text-strong))]"
                            >
                              查看详情 →
                            </button>
                          </div>
                          <div className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                            {item.taskTitle}
                          </div>
                          <p className="line-clamp-2 text-[12px] gs-text-secondary">
                            {stripMarkdownPreview(item.summary)}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* 2. Design & research */}
                <section className="gs-doc-section space-y-2.5">
                  <h2 className="text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                    近期策划与调研结论
                  </h2>
                  {(summary?.recentDesignAndResearchHighlights?.length ?? 0) === 0 ? (
                    <p className="text-[12px] gs-text-muted">暂无策划与调研结论。</p>
                  ) : (
                    <div className="divide-y divide-[var(--border,var(--gs-border))]">
                      {summary!.recentDesignAndResearchHighlights!.map((item) => (
                        <div key={item.taskId} className="space-y-1 py-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[13px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
                              {item.taskTitle}
                            </span>
                            <button
                              type="button"
                              onClick={() => openRollupEntry(item.taskId)}
                              className="border-0 bg-transparent p-0 text-[11px] gs-text-muted hover:text-[var(--foreground,var(--gs-text-strong))]"
                            >
                              查看详情 →
                            </button>
                          </div>
                          <p className="text-[12px] gs-text-secondary">
                            {stripMarkdownPreview(item.headline)}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* 3. QA & bugfix */}
                <section className="gs-doc-section space-y-2.5">
                  <h2 className="text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                    近期 QA 验收与排错动态
                  </h2>
                  {(summary?.recentQaAndBugfixHighlights?.length ?? 0) === 0 ? (
                    <p className="text-[12px] gs-text-muted">暂无 QA 验收记录。</p>
                  ) : (
                    <div className="divide-y divide-[var(--border,var(--gs-border))]">
                      {summary!.recentQaAndBugfixHighlights!.map((item) => (
                        <div key={item.taskId} className="space-y-1 py-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                              <span className={`shrink-0 text-[11px] font-semibold ${getQaBadgeClass(item.badgeLabel)}`}>
                                {item.badgeLabel}
                              </span>
                              <span className="truncate text-[13px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
                                {item.taskTitle}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => openRollupEntry(item.taskId)}
                              className="border-0 bg-transparent p-0 text-[11px] gs-text-muted hover:text-[var(--foreground,var(--gs-text-strong))]"
                            >
                              查看详情 →
                            </button>
                          </div>
                          <p className="text-[12px] gs-text-secondary">
                            {stripMarkdownPreview(item.headline)}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* 4. Decisions */}
                <section className="gs-doc-section space-y-2.5">
                  <h2 className="text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                    跨任务关键决策汇总
                  </h2>
                  {!summary || summary.recentDecisions.length === 0 ? (
                    <p className="text-[12px] gs-text-muted">暂无结构化决策记录。</p>
                  ) : (
                    <div className="divide-y divide-[var(--border,var(--gs-border))]">
                      {summary.recentDecisions.map((d, idx) => (
                        <div key={`${d.taskId}-${idx}`} className="space-y-1 py-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[13px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
                              {d.title}{" "}
                              <span className="text-[11px] font-normal gs-text-muted">
                                · {OWNER_LABEL_MAP[d.owner] ?? d.owner}
                              </span>
                            </span>
                            <button
                              type="button"
                              onClick={() => openRollupEntry(d.taskId)}
                              className="border-0 bg-transparent p-0 text-[11px] gs-text-muted hover:text-[var(--foreground,var(--gs-text-strong))]"
                            >
                              {d.taskTitle} →
                            </button>
                          </div>
                          <p className="text-[12px] text-[var(--foreground,var(--gs-text))]">{d.decision}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* 5. Technical choices */}
                <section className="gs-doc-section space-y-2.5">
                  <h2 className="text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                    技术方案与选型理由汇总
                  </h2>
                  {!summary || summary.recentTechChoices.length === 0 ? (
                    <p className="text-[12px] gs-text-muted">暂无技术选型记录。</p>
                  ) : (
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {summary.recentTechChoices.map((tc, idx) => (
                        <div key={`${tc.taskId}-${idx}`} className="gs-hairline-t space-y-1 pt-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[13px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
                              {tc.topic}
                            </span>
                            <button
                              type="button"
                              onClick={() => openRollupEntry(tc.taskId)}
                              className="border-0 bg-transparent p-0 text-[11px] gs-text-muted hover:text-[var(--foreground,var(--gs-text-strong))]"
                            >
                              查看任务 →
                            </button>
                          </div>
                          <div className="text-[12px] font-medium text-[var(--foreground,var(--gs-text))]">
                            选定：{tc.chosen}
                          </div>
                          <p className="text-[12px] gs-text-muted">{tc.rationale}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* 6. Architecture highlights */}
                <section className="gs-doc-section space-y-2.5">
                  <h2 className="text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                    整体架构设计演进
                  </h2>
                  {!summary || summary.architectureHighlights.length === 0 ? (
                    <p className="text-[12px] gs-text-muted">暂无架构设计记录。</p>
                  ) : (
                    <div className="divide-y divide-[var(--border,var(--gs-border))]">
                      {summary.architectureHighlights.map((ah) => (
                        <div key={ah.taskId} className="space-y-1 py-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[13px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
                              {ah.taskTitle}
                            </span>
                            <button
                              type="button"
                              onClick={() => openRollupEntry(ah.taskId)}
                              className="border-0 bg-transparent p-0 text-[11px] gs-text-muted hover:text-[var(--foreground,var(--gs-text-strong))]"
                            >
                              查看详情 →
                            </button>
                          </div>
                          <p className="text-[12px] gs-text-secondary">{ah.overview}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ---------------- Mode C3: Unexpanded Creative ExplorePlan ----------------
  return (
    <div
      data-testid="work-standalone-plan-view"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
    >
      <header
        data-testid="work-standalone-plan-header"
        data-v2-page-header="true"
        className="gs-v2-page-header gs-v5-col3-header flex h-[48px] shrink-0 items-center justify-between gap-2 px-4"
      >
        <div className="flex min-w-0 items-center gap-2">
          
          {!hideBackToBoard ? (
            <>
              <button
                type="button"
                data-testid={backTestId ?? "work-standalone-back-btn"}
                onClick={onBackToBoard}
                className="inline-flex h-[28px] shrink-0 items-center gap-1 rounded-[6px] border-0 bg-transparent px-2 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
              >
                <StudioIcon name="arrow-left" size="xs" aria-hidden />
                <span>{backLabel}</span>
              </button>
              <span aria-hidden="true" className="gs-header-utility-divider" />
            </>
          ) : null}
          <span className="shrink-0 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
            方案草案
          </span>
          <span aria-hidden="true" className="shrink-0 text-[var(--faint-foreground,var(--gs-text-subtle))]">
            /
          </span>
          <h1 className="min-w-0 truncate text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
            {creativePlan?.title ?? "加载草案…"}
          </h1>
        </div>
        <div className="hidden lg:inline-flex items-center">
          <RightDockUtilityCluster showDivider />
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5">
        {errorMsg ? (
          <div className="mx-auto mb-4 max-w-[760px] rounded-[8px] bg-[var(--destructive-soft,var(--gs-danger-soft))] px-3 py-2 text-[12px] text-[var(--destructive,var(--gs-danger))]">
            {errorMsg}
          </div>
        ) : null}
        {loadingPlan ? (
          <div className="py-12 text-center text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
            正在加载方案草案…
          </div>
        ) : !creativePlan ? (
          <EmptyState
            icon="lightbulb"
            title="未找到方案草案"
            description="该方案可能已展开或被移除。"
            primaryAction={{ label: backLabel, onClick: onBackToBoard }}
          />
        ) : (
          <Suspense fallback={<div className="py-8 text-center text-[12px] gs-text-muted">加载方案面板…</div>}>
            <LazyExplorePlanPanel
              plan={creativePlan}
              projectId={project.id}
              layout="fullpage"
              busy={planBusy}
              expandedTickets={expandedTickets}
              onOpenKnowledgeDoc={handleOpenDocInCol4}
              onOpenTicket={(tid) =>
                rightDockActions?.openRightDockPane({
                  kind: "worker_session",
                  payload: { projectId: project.id, jobId: tid },
                })
              }
              onToggleTask={async (taskKey, nextSelected) => {
                if (typeof api.updateExplorePlan !== "function") return;
                setPlanBusy(true);
                try {
                  const nextTasks = creativePlan.tasks.map((t) =>
                    t.key === taskKey ? { ...t, selected: nextSelected } : t,
                  );
                  const res = await api.updateExplorePlan(project.id, creativePlan.id, {
                    tasks: nextTasks,
                  });
                  setCreativePlan(res.plan);
                } finally {
                  setPlanBusy(false);
                }
              }}
              onUpdateQuestions={async (nextQuestions) => {
                if (typeof api.updateExplorePlan !== "function") return;
                const res = await api.updateExplorePlan(project.id, creativePlan.id, {
                  openQuestions: nextQuestions,
                });
                setCreativePlan(res.plan);
              }}
              onRevise={async (input) => {
                if (typeof api.reviseExplorePlan !== "function") return;
                setPlanBusy(true);
                try {
                  const res = await api.reviseExplorePlan(project.id, creativePlan.id, input);
                  setCreativePlan(res.plan);
                } finally {
                  setPlanBusy(false);
                }
              }}
              onExpand={async () => {
                if (typeof api.expandExplorePlan !== "function") return;
                setPlanBusy(true);
                try {
                  const res = await api.expandExplorePlan(project.id, creativePlan.id);
                  setCreativePlan(res.plan);
                  setExpandedTickets(
                    res.tickets.map((t) => ({
                      id: t.id,
                      title: t.title,
                      roleLabel: t.roleLabel,
                      status: t.status,
                      updatedAt: t.updatedAt,
                    })),
                  );
                  studio?.bumpWorkItemsVersion?.(project.id);
                  await onRefreshBoard();
                } finally {
                  setPlanBusy(false);
                }
              }}
              onSave={async () => {
                if (typeof api.saveExplorePlan !== "function") return;
                setPlanBusy(true);
                try {
                  const res = await api.saveExplorePlan(project.id, creativePlan.id, {
                    promoteToWiki: true,
                  });
                  setCreativePlan(res.plan);
                } finally {
                  setPlanBusy(false);
                }
              }}
              onSkip={async () => {
                if (typeof api.skipExplorePlanToDispatch !== "function") return;
                setPlanBusy(true);
                try {
                  const res = await api.skipExplorePlanToDispatch(project.id, creativePlan.id);
                  setCreativePlan(res.plan);
                } finally {
                  setPlanBusy(false);
                }
              }}
            />
          </Suspense>
        )}
      </div>
    </div>
  );
}
