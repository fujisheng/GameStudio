import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  ExplorePlan,
  WorkItemDetail,
  WorkItemEvent,
} from "@gamestudio/protocol";
import {
  api,
  type TaskDetailResponse,
  type TaskReportDiffFileSummary,
  type TaskReportDiffFilesResponse,
  type TaskReportRecord,
} from "../../../lib/api";
import { buildGamePreviewHref } from "../../../lib/plugins";
import { reconcileReportChangedFiles } from "../../../lib/report-diff-utils";
import type { MediaLightboxItem } from "../../../lib/media-viewer";
import { resolveMediaUrl } from "../../../lib/runtime";
import {
  parseReportMetricParts,
  sanitizeReportMarkdown,
} from "../../../lib/task-report-presentation";
import type {
  InboxContextTarget,
  TurnBasedInboxItem,
} from "../../../lib/v3/inbox-sections";
import { StudioIcon } from "../../icons";
import { MarkdownContent } from "../../MarkdownContent";
import { RightDockUtilityCluster } from "../../right-dock";
import { TaskReportTypedBody } from "../../TaskReportTypedBody";
import { IconActionButton } from "../../ui/IconActionButton";
import { StatusDot } from "../../ui/StatusDot";
import { Col2RestoreTrigger } from "../shell/Col2DomainHost";

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i;

function isImagePath(p: string): boolean {
  return IMAGE_EXT_RE.test(p.trim());
}

function formatRelativeClock(ts: number): string {
  if (!ts || !Number.isFinite(ts)) return "";
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60_000));
  if (diffMin < 1) return "刚刚";
  if (diffMin < 60) return `${diffMin}分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}小时前`;
  return `${Math.floor(diffHr / 24)}天前`;
}

function formatTaskStatusLabel(status: string): string {
  switch (status) {
    case "done":
      return "已完成";
    case "in_progress":
    case "running":
      return "进行中";
    case "failed":
    case "error":
      return "失败";
    case "blocked":
      return "阻塞";
    case "canceled":
    case "cancelled":
      return "已取消";
    default:
      return status;
  }
}

export interface InboxInlineReportPaneProps {
  item: TurnBasedInboxItem;
  error?: string | null;
  onBack: () => void;
  onMarkRead: (item: TurnBasedInboxItem) => void;
  onMarkUnread?: (item: TurnBasedInboxItem) => void;
  onOpenInTasks: (projectId: string, workItemId: string | null, taskId: string | null) => void;
  onOpenContext: (target: InboxContextTarget) => void;
  onOpenKnowledgeDoc: (projectId: string, docPath: string) => void;
  onOpenImageLightbox: (item: MediaLightboxItem, gallery: MediaLightboxItem[]) => void;
  onOpenExternalPreview?: (href: string, projectId: string) => void;
}

export function InboxInlineReportPane({
  item,
  error,
  onBack,
  onMarkRead,
  onMarkUnread,
  onOpenInTasks,
  onOpenContext,
  onOpenKnowledgeDoc,
  onOpenImageLightbox,
  onOpenExternalPreview,
}: InboxInlineReportPaneProps) {
  const projectId = item.projectId ?? "";
  const initialTaskId =
    item.taskId ??
    (item.contextTarget.kind === "task_report" ? item.contextTarget.taskId : null) ??
    (item.sourceKind === "recent_report" ? item.rawEntityId : null);
  const initialWorkItemId =
    item.workItemId ??
    (item.contextTarget.kind === "work_item" ? item.contextTarget.itemId : null);

  const [report, setReport] = useState<TaskReportRecord | null>(null);
  const [diffManifest, setDiffManifest] = useState<TaskReportDiffFilesResponse | null>(null);
  const [taskDetail, setTaskDetail] = useState<TaskDetailResponse | null>(null);
  const [workItemDetail, setWorkItemDetail] = useState<WorkItemDetail | null>(null);
  const [linkedPlan, setLinkedPlan] = useState<ExplorePlan | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [activeDiffPath, setActiveDiffPath] = useState<string | null>(null);

  // Inline process artifact preview state for TaskReportTypedBody
  const [previewArtifactPath, setPreviewArtifactPath] = useState<string | null>(null);
  const [previewArtifactKind, setPreviewArtifactKind] = useState("markdown");
  const [previewArtifactContent, setPreviewArtifactContent] = useState<string | null>(null);
  const [loadingArtifact, setLoadingArtifact] = useState(false);
  const [artifactError, setArtifactError] = useState<string | null>(null);

  const reqSeqRef = useRef(0);

  useEffect(() => {
    setReport(null);
    setDiffManifest(null);
    setTaskDetail(null);
    setWorkItemDetail(null);
    setLinkedPlan(null);
    setActiveDiffPath(null);
    setPreviewArtifactPath(null);
    setPreviewArtifactContent(null);
    setArtifactError(null);

    if (item.sourceKind === "director_digest") {
      setLoading(false);
      setLoadingDiff(false);
      return;
    }

    const seq = ++reqSeqRef.current;
    let cancelled = false;
    setLoading(true);
    setLoadingDiff(Boolean(projectId && initialTaskId));

    const load = async () => {
      const [repRes, diffRes, taskRes, wiRes] = await Promise.all([
        projectId && initialTaskId && typeof api.getProjectTaskReport === "function"
          ? api.getProjectTaskReport(projectId, initialTaskId).catch(() => null)
          : Promise.resolve(null),
        projectId && initialTaskId && typeof api.getTaskReportDiffFiles === "function"
          ? api.getTaskReportDiffFiles(projectId, initialTaskId).catch(() => null)
          : Promise.resolve(null),
        initialTaskId && typeof api.getTaskDetail === "function"
          ? api.getTaskDetail(initialTaskId).catch(() => null)
          : Promise.resolve(null),
        projectId && initialWorkItemId && typeof api.getWorkItemDetail === "function"
          ? api.getWorkItemDetail(projectId, initialWorkItemId).catch(() => null)
          : Promise.resolve(null),
      ]);

      if (cancelled || reqSeqRef.current !== seq) return;

      let resolvedReport = repRes?.report ?? null;
      let resolvedDiff = diffRes ?? null;
      let resolvedWi = wiRes ?? null;

      // Follow linked workItemId from report if we didn't have one initially
      if (!resolvedWi && resolvedReport?.workItemId && projectId && typeof api.getWorkItemDetail === "function") {
        resolvedWi = await api
          .getWorkItemDetail(projectId, resolvedReport.workItemId)
          .catch(() => null);
      }

      // If item came from a done work item without a taskId, load its first linked report inline
      if (!resolvedReport && resolvedWi && projectId) {
        const linkedTaskId =
          resolvedWi.linkedReports?.[0]?.taskId ??
          resolvedWi.links?.find((l) => l.kind === "task_report")?.ref ??
          null;
        if (linkedTaskId) {
          const [subRep, subDiff] = await Promise.all([
            typeof api.getProjectTaskReport === "function"
              ? api.getProjectTaskReport(projectId, linkedTaskId).catch(() => null)
              : Promise.resolve(null),
            typeof api.getTaskReportDiffFiles === "function"
              ? api.getTaskReportDiffFiles(projectId, linkedTaskId).catch(() => null)
              : Promise.resolve(null),
          ]);
          if (cancelled || reqSeqRef.current !== seq) return;
          resolvedReport = subRep?.report ?? null;
          resolvedDiff = subDiff ?? resolvedDiff;
        }
      }

      // Optional linked explore plan summary for fallback goal context
      const planId = resolvedReport?.explorePlanId ?? resolvedWi?.linkedExplorePlans?.[0]?.id ?? null;
      if (!resolvedReport && planId && projectId && typeof api.getExplorePlan === "function") {
        const planRes = await api.getExplorePlan(projectId, planId).catch(() => null);
        if (!cancelled && reqSeqRef.current === seq && planRes?.plan) {
          setLinkedPlan(planRes.plan);
        }
      }

      if (cancelled || reqSeqRef.current !== seq) return;
      setReport(resolvedReport);
      setDiffManifest(resolvedDiff);
      setTaskDetail(taskRes ?? null);
      setWorkItemDetail(resolvedWi ?? null);
      setLoading(false);
      setLoadingDiff(false);
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [initialTaskId, initialWorkItemId, item.id, item.sourceKind, projectId]);

  useEffect(() => {
    if (!previewArtifactPath || isImagePath(previewArtifactPath) || !projectId) {
      setPreviewArtifactContent(null);
      setArtifactError(null);
      setLoadingArtifact(false);
      return;
    }
    if (typeof api.getProjectKnowledgeFile !== "function") return;
    let cancelled = false;
    setLoadingArtifact(true);
    setArtifactError(null);
    void api
      .getProjectKnowledgeFile(projectId, previewArtifactPath)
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
  }, [previewArtifactPath, projectId]);

  const resolveArtifactMediaUrl = useCallback(
    (artPath: string, rawUrl?: string | null) =>
      resolveMediaUrl(
        rawUrl ||
          `/api/projects/${encodeURIComponent(projectId)}/knowledge/raw?path=${encodeURIComponent(artPath)}`,
      ),
    [projectId],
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

  const imageLightboxItems = useMemo<MediaLightboxItem[]>(
    () =>
      reportArtifactPartitions.images.map((art) => ({
        id: `inbox-report-art:${art.path}`,
        src: resolveArtifactMediaUrl(art.path, art.rawUrl),
        alt: art.title || art.name || art.path,
        title: art.name || art.path,
        sourcePath: art.path,
        sourceLabel: "交付报告产物",
      })),
    [reportArtifactPartitions.images, resolveArtifactMediaUrl],
  );

  const effectiveTaskId = report?.taskId ?? initialTaskId ?? null;
  const effectiveWorkItemId =
    report?.workItemId ?? workItemDetail?.item.id ?? initialWorkItemId ?? null;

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

  const handleSelectChangedFile = (file: TaskReportDiffFileSummary) => {
    if (!projectId || !effectiveTaskId) return;
    setActiveDiffPath(file.path);
    onOpenContext({
      kind: "file_diff",
      projectId,
      taskId: effectiveTaskId,
      filePath: file.path,
      title: file.path,
    });
  };

  const hasDistinctMarkdownBody = useMemo(() => {
    const md = report?.markdownContent?.trim() ?? "";
    if (!md) return false;
    const summary = report?.executiveSummary?.trim() ?? "";
    if (md === summary) return false;
    return md.length > 0;
  }, [report?.executiveSummary, report?.markdownContent]);

  const previewUrl =
    workItemDetail?.linkedReports?.[0]?.previewUrl ??
    (item.previewTarget ? buildGamePreviewHref(projectId) : null);

  const latestCompletionEvent = useMemo<WorkItemEvent | null>(() => {
    const events = workItemDetail?.events ?? [];
    for (let i = events.length - 1; i >= 0; i -= 1) {
      const ev = events[i]!;
      if (ev.bodyMd?.trim() && (ev.kind === "status" || ev.kind === "comment" || ev.kind === "answer")) {
        return ev;
      }
    }
    return null;
  }, [workItemDetail?.events]);

  const fallbackGoalMd =
    workItemDetail?.item.descriptionMd?.trim() ||
    taskDetail?.task.description?.trim() ||
    linkedPlan?.summary?.trim() ||
    "";

  const fallbackDoneMeans = workItemDetail?.item.doneMeans?.trim() || "";

  const fallbackSummary =
    taskDetail?.runs?.[0]?.outcomeSummary?.trim() ||
    latestCompletionEvent?.bodyMd?.trim() ||
    item.summary?.trim() ||
    "";

  const digest = item.digestPayload ?? null;

  return (
    <div data-testid="turn-based-inbox-view" className="gs-v2-inbox-page">
      <header
        data-testid="inbox-page-header"
        data-v2-page-header="true"
        data-v3-title-row="true"
        className="gs-v2-inbox-header h-[48px]"
      >
        <div className="gs-v2-inbox-header-left min-w-0">
          <Col2RestoreTrigger slotMode="inline" />
          <IconActionButton
            icon="arrow-left"
            size="md"
            label="返回收件箱列表"
            tooltip="返回收件箱列表"
            testId="inbox-detail-back-btn"
            onClick={onBack}
          />
          <span className="hidden shrink-0 text-[13px] text-[var(--muted-foreground)] sm:inline">
            收件箱
          </span>
          <span
            aria-hidden="true"
            className="hidden shrink-0 text-[13px] text-[var(--faint-foreground)] sm:inline"
          >
            /
          </span>
          <h1 className="min-w-0 truncate">{report?.title ?? item.title}</h1>
        </div>

        <div className="gs-v2-inbox-header-right gap-1">
          {projectId ? (
            <button
              type="button"
              data-testid="inbox-report-open-in-tasks-btn"
              onClick={() => onOpenInTasks(projectId, effectiveWorkItemId, effectiveTaskId)}
              className="gs-v2-ib-btn gs-v2-ib-btn-ghost-plain h-[28px] px-2 text-[12px]"
            >
              <span>在任务中打开</span>
              <StudioIcon name="arrow-up-right" size="xs" />
            </button>
          ) : null}

          {item.isRead && onMarkUnread ? (
            <button
              type="button"
              data-testid="inbox-detail-mark-unread-btn"
              onClick={() => onMarkUnread(item)}
              className="gs-v2-ib-btn gs-v2-ib-btn-soft-pri h-[28px] px-2.5 text-[12px]"
            >
              <StudioIcon name="undo" size="xs" />
              <span>标为未读</span>
            </button>
          ) : (
            <button
              type="button"
              data-variant="primary"
              data-testid="inbox-detail-mark-read-btn"
              onClick={() => onMarkRead(item)}
              className="gs-v2-ib-btn gs-v2-ib-btn-pri h-[28px] px-3 text-[12px]"
            >
              <StudioIcon name="check" size="xs" />
              <span>标为已读</span>
            </button>
          )}

          <div className="hidden lg:inline-flex items-center">
            <RightDockUtilityCluster showDivider />
          </div>
        </div>
      </header>

      <div className="gs-v2-inbox-scroll">
        <article
          data-testid="inbox-detail-canvas"
          data-selected-item-id={item.id}
          data-inline-view="report"
          className={`gs-v2-ib-detail gs-v2-ib-detail-report${report ? " gs-v2-ib-detail-wide" : ""}`}
        >
          {error ? (
            <div
              role="alert"
              data-testid="inbox-error-banner"
              className="gs-callout gs-callout-danger rounded-[10px] px-3 py-2 text-[12px]"
            >
              {error}
            </div>
          ) : null}

          <div className="gs-v2-ib-meta">
            <StatusDot tone={item.isRead ? "neutral" : "success"} size={6} />
            <span>{item.isRead ? `已读 · ${item.readActionLabel ?? "已阅"}` : "已完成交付"}</span>
            <span aria-hidden="true" className="opacity-50">·</span>
            <span>{item.projectName}</span>
            {report?.roleLabel || item.itemKey ? (
              <>
                <span aria-hidden="true" className="opacity-50">·</span>
                <span className="font-mono tabular-nums">{report?.roleLabel || item.itemKey}</span>
              </>
            ) : null}
            {item.timestamp > 0 ? (
              <>
                <span aria-hidden="true" className="opacity-50">·</span>
                <span className="tabular-nums">{formatRelativeClock(item.timestamp)}</span>
              </>
            ) : null}
            {report?.completeness ? (
              <>
                <span aria-hidden="true" className="opacity-50">·</span>
                <span className="font-mono tabular-nums">
                  完整度 {report.completeness.score}/{report.completeness.total}
                </span>
              </>
            ) : item.completenessScore != null && item.completenessTotal != null ? (
              <>
                <span aria-hidden="true" className="opacity-50">·</span>
                <span className="font-mono tabular-nums">
                  完整度 {item.completenessScore}/{item.completenessTotal}
                </span>
              </>
            ) : null}
          </div>

          <h2 className="m-0 text-[20px] font-semibold leading-[28px] text-[var(--foreground)]">
            {report?.title ?? item.title}
          </h2>

          {previewUrl && projectId ? (
            <div
              data-testid="inbox-inline-report-preview-bar"
              className="gs-hairline-b flex flex-wrap items-center justify-between gap-2 pb-3"
            >
              <span className="text-[12px] text-[var(--muted-foreground)]">
                本次交付附带可交互预览画面
              </span>
              <a
                href={buildGamePreviewHref(projectId)}
                data-testid="inbox-inline-report-preview-link"
                onClick={(ev) => {
                  if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) {
                    return;
                  }
                  ev.preventDefault();
                  const href = buildGamePreviewHref(projectId);
                  if (onOpenExternalPreview) {
                    onOpenExternalPreview(href, projectId);
                  } else {
                    onOpenContext({
                      kind: "game_preview",
                      projectId,
                      title: `预览 · ${item.projectName}`,
                    });
                  }
                }}
                className="inline-flex h-[28px] items-center gap-1.5 rounded-[6px] px-2.5 text-[12px] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)]"
              >
                <StudioIcon name="gamepad" size="xs" />
                <span>打开试玩预览</span>
                <StudioIcon name="arrow-up-right" size="xs" />
              </a>
            </div>
          ) : null}

          {item.sourceKind === "director_digest" ? (
            <div data-testid="inbox-inline-digest-body" className="flex flex-col gap-4">
              {digest ? (
                <div className="gs-v2-ib-detail-card flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--muted-foreground)]">
                    <span className="font-semibold text-[var(--foreground)]">
                      每日简报 · {digest.dateKey}
                    </span>
                    <span className="font-mono tabular-nums">
                      统计窗口 {digest.windowHours}h · 派发 {digest.budgetSummary.ticketsDispatchedInWindow} 张
                    </span>
                  </div>
                  {digest.completed.length > 0 ? (
                    <div className="space-y-1.5 pt-2 gs-hairline-t">
                      <div className="text-[11px] font-medium text-[var(--muted-foreground)]">
                        已完成 ({digest.completed.length})
                      </div>
                      <ul className="m-0 space-y-1 pl-4 text-[13px] text-[var(--foreground)]">
                        {digest.completed.map((c) => (
                          <li key={c.itemId}>
                            <span className="mr-1.5 font-mono text-[11px] text-[var(--muted-foreground)]">
                              WI-{c.number}
                            </span>
                            {c.title}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {digest.needsYou.length > 0 ? (
                    <div className="space-y-1.5 pt-2 gs-hairline-t">
                      <div className="text-[11px] font-medium text-[var(--warning)]">
                        待拍板 ({digest.needsYou.length})
                      </div>
                      <ul className="m-0 space-y-1 pl-4 text-[13px] text-[var(--foreground)]">
                        {digest.needsYou.map((n) => (
                          <li key={n.itemId}>
                            <span className="mr-1.5 font-mono text-[11px] text-[var(--muted-foreground)]">
                              WI-{n.number}
                            </span>
                            {n.title}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {digest.risksAndBlocked.length > 0 ? (
                    <div className="space-y-1.5 pt-2 gs-hairline-t">
                      <div className="text-[11px] font-medium text-[var(--destructive)]">
                        风险与阻塞 ({digest.risksAndBlocked.length})
                      </div>
                      <ul className="m-0 space-y-1 pl-4 text-[13px] text-[var(--foreground)]">
                        {digest.risksAndBlocked.map((r) => (
                          <li key={r.itemId}>
                            <span className="mr-1.5 font-mono text-[11px] text-[var(--muted-foreground)]">
                              WI-{r.number}
                            </span>
                            {r.title}
                            {r.note ? (
                              <span className="ml-1.5 text-[12px] text-[var(--muted-foreground)]">
                                · {r.note}
                              </span>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              ) : null}
              <div className="gs-v2-ib-detail-card">
                <MarkdownContent
                  content={digest?.markdownSummary?.trim() || item.bodyMd?.trim() || item.summary || "暂无简报正文。"}
                  className="gs-report-dock-prose"
                  context={{
                    surface: "report",
                    projectId: projectId || null,
                    onOpenKnowledgeDoc: (p) => {
                      if (projectId) onOpenKnowledgeDoc(projectId, p);
                    },
                  }}
                />
              </div>
            </div>
          ) : loading ? (
            <div
              data-testid="inbox-inline-report-loading"
              className="flex items-center gap-2 py-10 text-[12px] text-[var(--muted-foreground)]"
            >
              <StudioIcon name="loader" size="xs" spin />
              <span>正在加载完整交付报告…</span>
            </div>
          ) : report ? (
            <div
              data-testid="inbox-inline-full-report"
              className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_280px]"
            >
              <div className="flex min-w-0 flex-col gap-5">
                <TaskReportTypedBody
                  projectId={projectId}
                  report={report}
                  reconciledChangedFiles={reconciledFiles}
                  diffManifest={diffManifest?.taskId === report.taskId ? diffManifest : null}
                  loadingDiffManifest={loadingDiff}
                  activeDiffFilePath={activeDiffPath}
                  onSelectChangedFile={handleSelectChangedFile}
                  imageLightboxItems={imageLightboxItems}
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
                    const target = imageLightboxItems[idx];
                    if (target) onOpenImageLightbox(target, imageLightboxItems);
                  }}
                  onOpenKnowledgeDoc={(p) => onOpenKnowledgeDoc(projectId, p)}
                  onStartEdit={() => onOpenInTasks(projectId, effectiveWorkItemId, effectiveTaskId)}
                />

                {hasDistinctMarkdownBody ? (
                  <section
                    data-testid="inbox-inline-report-markdown"
                    className="flex flex-col gap-2.5 pt-3 gs-hairline-t"
                  >
                    <div className="flex items-center justify-between gap-2 pb-2 gs-hairline-b">
                      <span className="text-[12px] font-semibold text-[var(--foreground)]">
                        完整报告正文
                      </span>
                      {report.reportMdPath ? (
                        <button
                          type="button"
                          onClick={() => onOpenKnowledgeDoc(projectId, report.reportMdPath!)}
                          className="gs-v2-ib-btn gs-v2-ib-btn-plain h-[24px] px-2 text-[11px]"
                        >
                          <StudioIcon name="book-open" size="xs" />
                          <span className="truncate font-mono">{report.reportMdPath}</span>
                        </button>
                      ) : null}
                    </div>
                    <MarkdownContent
                      content={sanitizeReportMarkdown(report.markdownContent, report.title)}
                      className="gs-report-dock-prose"
                      context={{
                        surface: "report",
                        projectId,
                        onOpenKnowledgeDoc: (p) => onOpenKnowledgeDoc(projectId, p),
                      }}
                    />
                  </section>
                ) : null}
              </div>

              <aside
                data-testid="inbox-report-evidence-rail"
                className="gs-v2-ib-detail-card hidden flex-col gap-3.5 lg:sticky lg:top-4 lg:flex"
              >
                <div className="flex flex-col gap-2.5">
                  <div className="text-[12px] font-semibold text-[var(--foreground)]">
                    交付验收概览
                  </div>
                  {(report.gateReport?.checks?.length ?? 0) > 0 ? (() => {
                    const checks = report.gateReport!.checks;
                    const passed = checks.filter((c) => c.ok).length;
                    const hasFailed = checks.some((c) => !c.ok);
                    return (
                      <div className="flex flex-col gap-1.5">
                        <div className="flex items-center gap-1.5 text-[12px]">
                          <StudioIcon
                            name={hasFailed ? "alert-triangle" : "shield-check"}
                            size="xs"
                            tone={hasFailed ? "danger" : "success"}
                          />
                          <span className="text-[var(--foreground)]">确定性门禁</span>
                          <span
                            className={`ml-auto font-mono text-[11px] tabular-nums ${
                              hasFailed ? "text-[var(--destructive)]" : "text-[var(--success)]"
                            }`}
                          >
                            {passed}/{checks.length} 通过
                          </span>
                        </div>
                        <ul className="m-0 flex list-none flex-col gap-1 pl-0">
                          {checks.map((chk) => (
                            <li
                              key={chk.name}
                              className="flex items-center justify-between gap-2 text-[11px] leading-[16px]"
                            >
                              <span className="truncate font-mono text-[var(--muted-foreground)]">
                                {chk.name}
                              </span>
                              <span
                                className={`shrink-0 ${
                                  chk.ok ? "text-[var(--success)]" : "text-[var(--destructive)]"
                                }`}
                              >
                                {chk.ok ? "通过" : "失败"}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    );
                  })() : null}

                  {(report.outcome?.metrics?.length ?? 0) > 0 ? (
                    <div className="flex flex-col gap-1.5 pt-2.5 gs-hairline-t">
                      <div className="text-[11px] font-medium text-[var(--muted-foreground)]">
                        关键指标
                      </div>
                      <div className="flex flex-col gap-1.5">
                        {report.outcome.metrics.map((raw, idx) => {
                          const parts = parseReportMetricParts(raw);
                          return parts ? (
                            <div
                              key={idx}
                              className="flex items-baseline justify-between gap-2 text-[12px] tabular-nums"
                            >
                              <span className="text-[var(--muted-foreground)]">{parts.label}</span>
                              <span className="text-right font-semibold text-[var(--foreground)]">
                                {parts.value.replace(/\s*->\s*/g, " → ")}
                                {parts.delta ? (
                                  <span className="ml-1.5 font-normal text-[11px] text-[var(--foreground)] opacity-75">
                                    {parts.delta}
                                  </span>
                                ) : null}
                              </span>
                            </div>
                          ) : (
                            <div
                              key={idx}
                              className="text-[12px] font-medium text-[var(--foreground)] tabular-nums"
                            >
                              {raw.replace(/\s*->\s*/g, " → ")}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}

                  {report.outcome?.verification?.trim() ? (
                    <div className="flex flex-col gap-1 pt-2.5 gs-hairline-t">
                      <div className="text-[11px] font-medium text-[var(--muted-foreground)]">
                        验收结论
                      </div>
                      <p className="m-0 text-[12px] leading-[18px] text-[var(--foreground)]">
                        {report.outcome.verification}
                      </p>
                    </div>
                  ) : null}
                </div>

                {reconciledFiles.length > 0 ? (
                  <div className="flex flex-col gap-1.5 pt-3 gs-hairline-t">
                    <div className="flex items-center justify-between text-[12px]">
                      <span className="font-semibold text-[var(--foreground)]">改动文件</span>
                      <span className="font-mono text-[11px] tabular-nums text-[var(--muted-foreground)]">
                        {reconciledFiles.length}
                      </span>
                    </div>
                    <div className="flex flex-col gap-0.5">
                      {reconciledFiles.map((file) => {
                        const slash = file.path.lastIndexOf("/");
                        const baseName = slash >= 0 ? file.path.slice(slash + 1) : file.path;
                        const dirName = slash >= 0 ? file.path.slice(0, slash) : "";
                        return (
                          <button
                            key={file.path}
                            type="button"
                            title={file.path}
                            data-testid={`inbox-report-file-${baseName}`}
                            onClick={() => handleSelectChangedFile(file)}
                            className="flex w-full items-center justify-between gap-2 rounded-[6px] border-0 bg-transparent px-2 py-1.5 text-left transition-colors hover:bg-[var(--surface-hover)]"
                          >
                            <span className="min-w-0 flex-1">
                              <span className="block truncate font-mono text-[11px] leading-[15px] text-[var(--foreground)]">
                                {baseName}
                              </span>
                              {dirName ? (
                                <span className="block truncate font-mono text-[11px] leading-[14px] text-[var(--muted-foreground)]">
                                  {dirName}
                                </span>
                              ) : null}
                            </span>
                            {(file.additions > 0 || file.deletions > 0) ? (
                              <span className="shrink-0 font-mono text-[11px] tabular-nums">
                                {file.additions > 0 ? (
                                  <span className="text-[var(--success)]">+{file.additions}</span>
                                ) : null}
                                {file.deletions > 0 ? (
                                  <span className="ml-1 text-[var(--destructive)]">-{file.deletions}</span>
                                ) : null}
                              </span>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                {effectiveTaskId && projectId ? (
                  <div className="pt-2 gs-hairline-t">
                    <button
                      type="button"
                      onClick={() =>
                        onOpenContext({
                          kind: "worker_session",
                          projectId,
                          jobId: effectiveTaskId,
                          title: item.title,
                        })
                      }
                      className="gs-v2-ib-btn gs-v2-ib-btn-ghost-plain h-[26px] w-full justify-start px-2 text-[12px]"
                    >
                      <StudioIcon name="terminal" size="xs" />
                      <span>执行会话记录</span>
                    </button>
                  </div>
                ) : null}
              </aside>
            </div>
          ) : (
            <div data-testid="inbox-inline-report-fallback" className="flex flex-col gap-4">
              {fallbackSummary ? (
                <section className="gs-v2-ib-detail-card space-y-2">
                  <div className="text-[12px] font-semibold text-[var(--foreground)]">
                    完成摘要
                  </div>
                  <MarkdownContent
                    content={fallbackSummary}
                    className="gs-report-dock-prose"
                    context={{
                      surface: "report",
                      projectId: projectId || null,
                      onOpenKnowledgeDoc: (p) => {
                        if (projectId) onOpenKnowledgeDoc(projectId, p);
                      },
                    }}
                  />
                </section>
              ) : null}

              {fallbackGoalMd || fallbackDoneMeans ? (
                <section className="gs-v2-ib-detail-card space-y-2.5">
                  <div className="text-[12px] font-semibold text-[var(--foreground)]">
                    任务目标与验收口径
                  </div>
                  {fallbackGoalMd ? (
                    <MarkdownContent
                      content={fallbackGoalMd}
                      className="gs-report-dock-prose"
                      context={{
                        surface: "report",
                        projectId: projectId || null,
                        onOpenKnowledgeDoc: (p) => {
                          if (projectId) onOpenKnowledgeDoc(projectId, p);
                        },
                      }}
                    />
                  ) : null}
                  {fallbackDoneMeans ? (
                    <div className="pt-2 gs-hairline-t">
                      <div className="mb-1 text-[11px] font-medium text-[var(--muted-foreground)]">
                        完成标准
                      </div>
                      <p className="m-0 whitespace-pre-wrap text-[13px] leading-[20px] text-[var(--foreground)]">
                        {fallbackDoneMeans}
                      </p>
                    </div>
                  ) : null}
                </section>
              ) : null}

              {(workItemDetail?.checklists?.length ?? 0) > 0 ||
              (taskDetail?.subtasks?.length ?? 0) > 0 ||
              (workItemDetail?.linkedTickets?.length ?? 0) > 0 ? (
                <section
                  data-testid="inbox-inline-report-subtasks"
                  className="gs-v2-ib-detail-card space-y-3"
                >
                  <div className="text-[12px] font-semibold text-[var(--foreground)]">
                    子任务与检查项结果
                  </div>
                  {(workItemDetail?.checklists?.length ?? 0) > 0 ? (
                    <ul className="m-0 space-y-1.5 pl-0 list-none">
                      {workItemDetail!.checklists.map((cl) => (
                        <li
                          key={cl.id}
                          className="flex items-start gap-2 text-[13px] leading-[20px]"
                        >
                          <StudioIcon
                            name={cl.isDone ? "check-circle" : "clock"}
                            size="xs"
                            tone={cl.isDone ? "success" : "muted"}
                            className="mt-1 shrink-0"
                          />
                          <span
                            className={
                              cl.isDone
                                ? "text-[var(--foreground)]"
                                : "text-[var(--muted-foreground)]"
                            }
                          >
                            {cl.title}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {(taskDetail?.subtasks?.length ?? 0) > 0 ? (
                    <ul className="m-0 space-y-1.5 pl-0 list-none pt-2 gs-hairline-t">
                      {taskDetail!.subtasks.map((st) => (
                        <li
                          key={st.id}
                          className="flex items-center justify-between gap-2 text-[13px]"
                        >
                          <span className="truncate text-[var(--foreground)]">{st.title}</span>
                          <span className="shrink-0 font-mono text-[11px] text-[var(--muted-foreground)]">
                            {formatTaskStatusLabel(st.status)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {(workItemDetail?.linkedTickets?.length ?? 0) > 0 ? (
                    <ul className="m-0 space-y-1.5 pl-0 list-none pt-2 gs-hairline-t">
                      {workItemDetail!.linkedTickets.map((tk) => (
                        <li
                          key={tk.id}
                          className="flex items-center justify-between gap-2 text-[13px]"
                        >
                          <span className="truncate text-[var(--foreground)]">
                            {tk.title}
                            {tk.roleLabel ? (
                              <span className="ml-1.5 text-[11px] text-[var(--muted-foreground)]">
                                · {tk.roleLabel}
                              </span>
                            ) : null}
                          </span>
                          <span className="shrink-0 font-mono text-[11px] text-[var(--muted-foreground)]">
                            {formatTaskStatusLabel(tk.status)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </section>
              ) : null}

              {!fallbackSummary && !fallbackGoalMd && !fallbackDoneMeans ? (
                <div className="gs-v2-ib-detail-card text-[13px] text-[var(--muted-foreground)]">
                  该任务暂未生成独立报告文档，可点击右上角「在任务中打开」查看完整记录。
                </div>
              ) : null}
            </div>
          )}

          {item.diffTarget || (effectiveTaskId && projectId) ? (
            <div className="flex flex-wrap items-center gap-1.5 pt-2 gs-hairline-t">
              <span className="mr-1 text-[11px] text-[var(--muted-foreground)]">
                侧栏对照
              </span>
              {item.diffTarget ? (
                <button
                  type="button"
                  data-testid="inbox-detail-ref-diff"
                  onClick={() => onOpenContext(item.diffTarget!)}
                  className="gs-v2-ib-btn gs-v2-ib-btn-ghost-plain h-[26px] px-2 text-[12px]"
                >
                  <StudioIcon name="file-diff" size="xs" />
                  <span>查看改动 Diff</span>
                </button>
              ) : null}
              {effectiveTaskId && projectId ? (
                <button
                  type="button"
                  data-testid="inbox-detail-ref-context"
                  onClick={() =>
                    onOpenContext({
                      kind: "worker_session",
                      projectId,
                      jobId: effectiveTaskId,
                      title: item.title,
                    })
                  }
                  className="gs-v2-ib-btn gs-v2-ib-btn-ghost-plain h-[26px] px-2 text-[12px]"
                >
                  <StudioIcon name="terminal" size="xs" />
                  <span>执行会话记录</span>
                </button>
              ) : null}
            </div>
          ) : null}
        </article>
      </div>
    </div>
  );
}
