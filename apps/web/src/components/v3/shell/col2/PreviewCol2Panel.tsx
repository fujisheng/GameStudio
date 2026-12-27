import { useEffect, useMemo, useState } from "react";
import { api } from "../../../../lib/api";
import {
  getWorkerStatusLabel,
  getWorkerStatusTone,
  sortJobsNewestFirst,
} from "../../../../lib/inspector-ordering";
import { resolveApiUrl, resolveMediaUrl } from "../../../../lib/runtime";
import { useOptionalStudio } from "../../../../lib/store";
import {
  publishPreviewCol2StageSnapshot,
  usePreviewCol2ProjectState,
  type PreviewArtifactShot,
  type PreviewBuildReportItem,
} from "../../../../lib/v3/preview-col2-store";
import { StudioIcon } from "../../../icons";
import { StatusDot } from "../../../ui/StatusDot";
import {
  ContextualMasterListShell,
  MasterListGroup,
  MasterListRow,
} from "../ContextualMasterListShell";
import type { PreviewCol2PanelProps } from "./types";

function mapStatusTone(
  tone: string,
): "success" | "warning" | "danger" | "accent" | "neutral" {
  if (
    tone === "success" ||
    tone === "warning" ||
    tone === "danger" ||
    tone === "accent"
  ) {
    return tone;
  }
  return "neutral";
}

/**
 * Game Preview Col 2 panel (cleaned up).
 * Houses ONLY real build outputs: 验收截图 (QA screenshots) and 构建报告 (build reports).
 * All runtime mode / viewport / reload / screenshot controls live solely in the Col 3 stage titlebar.
 */
export function PreviewCol2Panel({
  projectId,
  project: _project,
  onCollapse,
}: PreviewCol2PanelProps) {
  const studio = useOptionalStudio();
  const previewState = usePreviewCol2ProjectState(projectId);
  const [query, setQuery] = useState("");

  // Hydrate QA screenshots and build reports even if Col 3 hasn't published yet.
  useEffect(() => {
    if (!projectId || typeof api.getProjectDispatch !== "function") return;
    if (
      previewState.screenshots.length > 0 ||
      previewState.buildReports.length > 0
    ) {
      return;
    }
    let cancelled = false;
    void api
      .getProjectDispatch(projectId)
      .then((dispatchState) => {
        if (cancelled || !dispatchState) return;
        const sortedJobs = sortJobsNewestFirst(dispatchState.jobs ?? []);
        const shots: PreviewArtifactShot[] = [];
        const seen = new Set<string>();
        for (const shot of [...(dispatchState.screenshots ?? [])].reverse()) {
          const src = resolveApiUrl(shot.url);
          if (seen.has(src)) continue;
          seen.add(src);
          shots.push({
            id: `shot:${shot.name}`,
            src,
            title: shot.name,
            alt: shot.name,
            sourcePath: shot.name,
            sourceLabel: "QA 验收截图",
          });
        }
        for (const job of sortedJobs) {
          for (const deliv of job.deliverables ?? []) {
            if (deliv.kind !== "image" || !deliv.rawUrl) continue;
            const src = resolveMediaUrl(deliv.rawUrl);
            if (seen.has(src)) continue;
            seen.add(src);
            shots.push({
              id: `deliv:${job.id}:${deliv.path}`,
              src,
              title: deliv.name,
              alt: deliv.name,
              sourcePath: deliv.path,
              sourceLabel: `${job.roleLabel} 产出`,
            });
          }
        }
        const reports: PreviewBuildReportItem[] = sortedJobs
          .slice(0, 8)
          .map((job) => ({
            id: job.id,
            title: job.taskTitle,
            status: job.status,
            statusLabel: getWorkerStatusLabel(job.status),
            statusTone: mapStatusTone(getWorkerStatusTone(job.status)),
            updatedAt:
              job.finishedAt ?? job.updatedAt ?? job.startedAt ?? job.createdAt,
          }));
        if (shots.length > 0 || reports.length > 0) {
          publishPreviewCol2StageSnapshot(projectId, {
            screenshots: shots,
            buildReports: reports,
          });
        }
      })
      .catch(() => {
        // ignore optional hydration errors
      });
    return () => {
      cancelled = true;
    };
  }, [
    previewState.buildReports.length,
    previewState.screenshots.length,
    projectId,
  ]);

  const q = query.trim().toLowerCase();
  const visibleShots = useMemo(
    () =>
      previewState.screenshots.filter(
        (shot) =>
          !q ||
          `${shot.title} ${shot.sourceLabel ?? ""}`.toLowerCase().includes(q),
      ),
    [previewState.screenshots, q],
  );
  const visibleReports = useMemo(
    () =>
      previewState.buildReports.filter(
        (rep) =>
          !q || `${rep.title} ${rep.statusLabel}`.toLowerCase().includes(q),
      ),
    [previewState.buildReports, q],
  );

  const totalCount =
    previewState.screenshots.length + previewState.buildReports.length;
  const activeTab = studio?.rightDockOpen ? studio.activeRightDockTab : null;

  return (
    <ContextualMasterListShell
      testId="col2-preview-panel"
      title="游戏预览"
      count={totalCount > 0 ? totalCount : undefined}
      onCollapse={onCollapse}
      searchPlaceholder="搜索验收截图或构建报告..."
      searchValue={query}
      onSearchChange={setQuery}
    >
      {visibleShots.length === 0 && visibleReports.length === 0 ? (
        <div
          data-testid="col2-preview-empty"
          className="flex flex-col items-center justify-center gap-2 px-3 py-10 text-center text-[12px] text-[var(--faint-foreground)]"
        >
          <StudioIcon
            name="image"
            size="md"
            className="text-[var(--faint-foreground)] opacity-70"
          />
          <span>
            {q ? "未找到匹配的截图或构建报告" : "暂无验收截图与构建报告"}
          </span>
          {q ? (
            <button
              type="button"
              data-testid="col2-preview-reset-search"
              onClick={() => setQuery("")}
              className="rounded-[6px] border-0 bg-transparent px-2 py-1 text-[12px] font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
            >
              清空搜索
            </button>
          ) : null}
        </div>
      ) : (
        <>
          {visibleShots.length > 0 ? (
            <MasterListGroup
              label="验收截图"
              count={visibleShots.length}
              testId="col2-preview-group-screenshots"
              toggleTestId="col2-preview-group-screenshots-toggle"
            >
              {visibleShots.map((shot, idx) => {
                const singletonKey = `image:${shot.sourcePath ?? shot.id}`;
                const isActive =
                  activeTab?.kind === "image_viewer" &&
                  activeTab.singletonKey === singletonKey;
                return (
                  <MasterListRow
                    key={shot.id}
                    testId={`col2-preview-shot-${idx}`}
                    active={isActive}
                    leading={
                      shot.src ? (
                        <img
                          src={shot.src}
                          alt={shot.alt}
                          className="h-[24px] w-[40px] rounded-[4px] bg-[var(--muted-fill)] object-cover"
                        />
                      ) : (
                        <StudioIcon
                          name="image"
                          size="sm"
                          className="text-[var(--muted-foreground)]"
                        />
                      )
                    }
                    title={shot.title}
                    meta={shot.sourceLabel ?? "QA 验收截图"}
                    onClick={() => {
                      studio?.openRightDockPane?.({
                        kind: "image_viewer",
                        singletonKey,
                        title: shot.title,
                        payload: {
                          src: shot.src,
                          alt: shot.alt,
                          title: shot.title,
                          sourcePath: shot.sourcePath,
                          sourceLabel: shot.sourceLabel,
                          gallery: previewState.screenshots,
                        },
                      });
                    }}
                  />
                );
              })}
            </MasterListGroup>
          ) : null}

          {visibleReports.length > 0 ? (
            <MasterListGroup
              label="构建报告"
              count={visibleReports.length}
              testId="col2-preview-group-reports"
              toggleTestId="col2-preview-group-reports-toggle"
            >
              {visibleReports.map((rep) => {
                const singletonKey = `report:${rep.id}`;
                const isActive =
                  activeTab?.kind === "task_report" &&
                  activeTab.singletonKey === singletonKey;
                return (
                  <MasterListRow
                    key={rep.id}
                    testId={`col2-preview-report-${rep.id}`}
                    active={isActive}
                    leading={
                      <StudioIcon
                        name="clipboard-check"
                        size="sm"
                        className="text-[var(--muted-foreground)]"
                      />
                    }
                    title={rep.title}
                    meta={rep.statusLabel}
                    trailing={<StatusDot tone={rep.statusTone} size={6} />}
                    onClick={() => {
                      if (!projectId) return;
                      studio?.openRightDockPane?.({
                        kind: "task_report",
                        singletonKey,
                        title: rep.title,
                        payload: { projectId, taskId: rep.id },
                      });
                    }}
                  />
                );
              })}
            </MasterListGroup>
          ) : null}
        </>
      )}
    </ContextualMasterListShell>
  );
}
