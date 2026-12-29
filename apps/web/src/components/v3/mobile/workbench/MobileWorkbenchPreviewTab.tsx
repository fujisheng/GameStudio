import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "@gamestudio/protocol";
import { PROJECT_ENGINE_LABELS } from "../../../../lib/domains/domain-registry";
import { lazyWithRetry } from "../../../../lib/lazy-with-retry";
import type { MediaLightboxItem } from "../../../../lib/media-viewer";
import {
  mobileNavStackActions,
  useMobileNavStack,
} from "../../../../lib/mobile-navigation";
import { resolveApiUrl, resolveMediaUrl } from "../../../../lib/runtime";
import { useProjectOverviewData } from "../../../../lib/v3/use-project-overview-data";
import { StudioIcon } from "../../../icons";
import { MediaLightbox } from "../../../media";
import { Button } from "../../../ui/Button";
import { EmptyState } from "../../../ui/EmptyState";
import { StatusDot } from "../../../ui/StatusDot";
import { MobileFullscreenPreviewOverlay } from "./MobileFullscreenPreviewOverlay";

const LazyWorkStandaloneReportView = lazyWithRetry(() =>
  import("../../board/WorkStandaloneReportView").then((m) => ({
    default: m.WorkStandaloneReportView,
  })),
);

function formatShortTime(ts: number | null | undefined): string {
  if (!ts || !Number.isFinite(ts)) return "";
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60_000));
  if (diffMin < 1) return "刚刚";
  if (diffMin < 60) return `${diffMin}分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}小时前`;
  return `${Math.floor(diffHr / 24)}天前`;
}

export interface MobileWorkbenchPreviewTabProps {
  project: Project;
}

/**
 * Mobile v9.0 单项目移动工作台 — 「预览」页签（对齐 R1 极简策略）。
 * 顶部预览主卡 + 单一实心主按钮「进入全屏实时预览」；
 * 下方严格仅保留「验收截图」（2 列缩略图 + 全屏灯箱）与「构建报告」（点击压栈报告查看器）。
 */
export function MobileWorkbenchPreviewTab({ project }: MobileWorkbenchPreviewTabProps) {
  const mobileNavStack = useMobileNavStack();
  const overview = useProjectOverviewData(project.id, { includeSecondary: true });
  const [fullscreenOpen, setFullscreenOpen] = useState(false);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [selectedReportTaskId, setSelectedReportTaskId] = useState<string | null>(null);
  const detailPushedRef = useRef(false);
  const observedDetailTrueRef = useRef(false);

  const engineLabel = PROJECT_ENGINE_LABELS[project.engineType] ?? project.engineType;
  const jobs = overview.dispatchState?.jobs ?? [];
  const latestJob = jobs[0] ?? null;

  const galleryItems = useMemo<MediaLightboxItem[]>(() => {
    const items: MediaLightboxItem[] = [];
    const seen = new Set<string>();
    const shots = [...(overview.dispatchState?.screenshots ?? [])].reverse();
    for (const shot of shots) {
      const src = resolveApiUrl(shot.url);
      if (seen.has(src)) continue;
      seen.add(src);
      items.push({
        id: `shot:${shot.name}`,
        src,
        alt: shot.name,
        title: shot.name,
        sourcePath: shot.name,
        sourceLabel: "验收截图",
      });
    }
    for (const job of jobs) {
      for (const deliv of job.deliverables ?? []) {
        if (deliv.kind !== "image" || !deliv.rawUrl) continue;
        const src = resolveMediaUrl(deliv.rawUrl);
        if (seen.has(src)) continue;
        seen.add(src);
        items.push({
          id: `deliv:${job.id}:${deliv.path}`,
          src,
          alt: deliv.name,
          title: deliv.name,
          sourcePath: deliv.path,
          sourceLabel: `${job.roleLabel} 产出`,
        });
      }
    }
    return items;
  }, [jobs, overview.dispatchState?.screenshots]);

  const buildReports = useMemo(() => {
    if (overview.recentReports.length > 0) {
      return overview.recentReports.map((rep) => ({
        taskId: rep.taskId,
        title: rep.title,
        summary: rep.executiveSummary ?? "",
        updatedAt: rep.updatedAt ?? 0,
        status: rep.status ?? "done",
      }));
    }
    return jobs.slice(0, 6).map((job) => ({
      taskId: job.id,
      title: job.taskTitle,
      summary: job.resultSummary ?? "",
      updatedAt: job.finishedAt ?? job.updatedAt ?? job.createdAt,
      status: job.status,
    }));
  }, [jobs, overview.recentReports]);

  useEffect(() => {
    if (mobileNavStack.projectDetailOpen) {
      observedDetailTrueRef.current = true;
      return;
    }
    if (
      detailPushedRef.current &&
      observedDetailTrueRef.current &&
      selectedReportTaskId != null
    ) {
      detailPushedRef.current = false;
      observedDetailTrueRef.current = false;
      setSelectedReportTaskId(null);
    }
  }, [mobileNavStack.projectDetailOpen, selectedReportTaskId]);

  useEffect(() => {
    return () => {
      if (detailPushedRef.current) {
        detailPushedRef.current = false;
        observedDetailTrueRef.current = false;
        mobileNavStackActions.setProjectDetailOpen(false);
      }
    };
  }, []);

  const openReportViewer = (taskId: string) => {
    detailPushedRef.current = true;
    observedDetailTrueRef.current = false;
    setSelectedReportTaskId(taskId);
    mobileNavStackActions.setProjectDetailOpen(true);
  };

  const closeReportViewer = () => {
    detailPushedRef.current = false;
    observedDetailTrueRef.current = false;
    setSelectedReportTaskId(null);
    mobileNavStackActions.setProjectDetailOpen(false);
  };

  if (selectedReportTaskId) {
    return (
      <div
        data-testid="mobile-preview-report-viewer"
        className="gs-mob-wb-detail-host"
      >
        <Suspense
          fallback={
            <div className="flex flex-1 items-center justify-center text-[12px] text-[var(--muted-foreground)]">
              正在加载构建报告…
            </div>
          }
        >
          <LazyWorkStandaloneReportView
            project={project}
            workItems={overview.workItems}
            jobs={jobs}
            standaloneReportId={selectedReportTaskId}
            standaloneWorkView={null}
            hideBackToBoard={false}
            backLabel="预览"
            backTestId="mobile-preview-report-back"
            onBackToBoard={closeReportViewer}
            onOpenWorkItem={() => closeReportViewer()}
            onOpenStandaloneReport={(tid) => openReportViewer(tid)}
            onRefreshBoard={() => overview.refresh()}
          />
        </Suspense>
      </div>
    );
  }

  return (
    <div
      data-testid="mobile-workbench-preview-tab"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-y-auto overflow-x-hidden bg-[var(--page-canvas,var(--gs-bg))] px-3 py-3 pb-[max(24px,env(safe-area-inset-bottom,0px))]"
    >
      {/* Hero card with single primary CTA */}
      <section
        data-testid="mobile-preview-hero-card"
        className="flex flex-col gap-3 rounded-[14px] gs-ring-hairline bg-[var(--surface,var(--gs-surface))] p-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--foreground,var(--gs-text-strong))]">
              <StudioIcon name="gamepad" size="sm" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="truncate text-[15px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))]">
                  {project.name}
                </h2>
                <span className="shrink-0 rounded-[6px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-1.5 py-0.5 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
                  {engineLabel}
                </span>
              </div>
              <div className="mt-1 flex items-center gap-1.5 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
                <StatusDot
                  tone={
                    latestJob?.status === "running" || latestJob?.status === "starting"
                      ? "success"
                      : latestJob?.status === "failed"
                        ? "danger"
                        : "neutral"
                  }
                  size={6}
                />
                <span className="truncate">
                  {latestJob
                    ? `${latestJob.taskTitle}${latestJob.updatedAt ? ` · ${formatShortTime(latestJob.updatedAt)}` : ""}`
                    : "暂无构建记录"}
                </span>
              </div>
            </div>
          </div>
        </div>

        <Button
          variant="primary"
          size="md"
          leadingIcon="maximize"
          testId="mobile-preview-enter-fullscreen-btn"
          className="min-h-[44px] w-full justify-center"
          onClick={() => setFullscreenOpen(true)}
        >
          进入全屏实时预览
        </Button>
      </section>

      {/* Section 1: 验收截图 (2-column thumbnail grid) */}
      <section
        data-testid="mobile-preview-screenshots-section"
        className="flex flex-col gap-2"
      >
        <div className="flex items-center justify-between px-1">
          <h3 className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
            验收截图
          </h3>
          <span className="font-mono text-[11px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
            {galleryItems.length}
          </span>
        </div>

        {galleryItems.length === 0 ? (
          <div className="rounded-[12px] gs-ring-hairline bg-[var(--surface,var(--gs-surface))] py-6">
            <EmptyState
              testId="mobile-preview-screenshots-empty"
              icon="image"
              title="暂无验收截图"
              description="进入实时预览点击「截图」，或等待 QA 产物归档。"
            />
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5">
            {galleryItems.map((shot, idx) => (
              <button
                key={shot.id}
                type="button"
                data-testid={`mobile-preview-shot-${idx}`}
                onClick={() => setLightboxIdx(idx)}
                className="flex flex-col items-stretch overflow-hidden rounded-[12px] gs-ring-hairline border-0 bg-[var(--surface,var(--gs-surface))] p-0 text-left active:opacity-85"
              >
                <div className="aspect-[16/10] w-full overflow-hidden bg-[var(--muted-fill,var(--gs-surface-subtle))]">
                  <img
                    src={shot.src}
                    alt={shot.alt}
                    loading="lazy"
                    className="h-full w-full object-cover"
                  />
                </div>
                <div className="truncate px-2.5 py-2 text-[12px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
                  {shot.title || shot.alt}
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Section 2: 构建报告 */}
      <section
        data-testid="mobile-preview-reports-section"
        className="flex flex-col gap-2"
      >
        <div className="flex items-center justify-between px-1">
          <h3 className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
            构建报告
          </h3>
          <span className="font-mono text-[11px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
            {buildReports.length}
          </span>
        </div>

        {buildReports.length === 0 ? (
          <div className="rounded-[12px] gs-ring-hairline bg-[var(--surface,var(--gs-surface))] py-6">
            <EmptyState
              testId="mobile-preview-reports-empty"
              icon="file-text"
              title="暂无构建报告"
              description="完成一次构建任务后可在此查阅报告详情。"
            />
          </div>
        ) : (
          <div className="divide-y divide-[var(--border,var(--gs-border))] overflow-hidden rounded-[12px] gs-ring-hairline bg-[var(--surface,var(--gs-surface))]">
            {buildReports.map((rep) => (
              <button
                key={rep.taskId}
                type="button"
                data-testid={`mobile-preview-report-${rep.taskId}`}
                onClick={() => openReportViewer(rep.taskId)}
                className="flex min-h-[56px] w-full items-center gap-3 border-0 bg-transparent px-3.5 py-2.5 text-left active:bg-[var(--surface-hover,var(--gs-surface-hover))]"
              >
                <StatusDot
                  tone={
                    rep.status === "failed"
                      ? "danger"
                      : rep.status === "running" || rep.status === "starting"
                        ? "accent"
                        : "success"
                  }
                  size={6}
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14px] font-medium leading-5 text-[var(--foreground,var(--gs-text-strong))]">
                    {rep.title}
                  </div>
                  <div className="mt-0.5 truncate text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
                    {rep.summary || "点击查看构建报告"}
                    {rep.updatedAt ? ` · ${formatShortTime(rep.updatedAt)}` : ""}
                  </div>
                </div>
                <StudioIcon name="chevron-right" size="sm" tone="muted" className="shrink-0" />
              </button>
            ))}
          </div>
        )}
      </section>

      <MobileFullscreenPreviewOverlay
        open={fullscreenOpen}
        project={project}
        onClose={() => setFullscreenOpen(false)}
        onScreenshotCaptured={() => void overview.refresh()}
      />

      <MediaLightbox
        open={lightboxIdx != null}
        items={galleryItems}
        index={lightboxIdx ?? 0}
        onIndexChange={setLightboxIdx}
        onClose={() => setLightboxIdx(null)}
      />
    </div>
  );
}
