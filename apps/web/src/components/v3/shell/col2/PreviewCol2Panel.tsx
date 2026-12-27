import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../../../lib/api";
import {
  getWorkerStatusLabel,
  getWorkerStatusTone,
  sortJobsNewestFirst,
} from "../../../../lib/inspector-ordering";
import { resolveApiUrl, resolveMediaUrl } from "../../../../lib/runtime";
import { useOptionalStudio } from "../../../../lib/store";
import { useOptionalWorkspaceV3 } from "../../../../lib/v3/workspace-context";
import {
  setGlobalPreviewProjectId,
  useAllProjectsInlineState,
  type WorkspaceScope,
} from "../../../../lib/v3/workspace-scope";
import {
  getProjectBadgeToneClass,
  getProjectInitial,
} from "../ProjectSwitcherPopover";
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

const hydrateSeqByProject = new Map<string, number>();

async function hydratePreviewArtifactsForProject(projectId: string): Promise<{
  shots: PreviewArtifactShot[];
  reports: PreviewBuildReportItem[];
} | null> {
  if (!projectId || typeof api.getProjectDispatch !== "function") return null;
  const seq = (hydrateSeqByProject.get(projectId) ?? 0) + 1;
  hydrateSeqByProject.set(projectId, seq);
  const dispatchState = await api.getProjectDispatch(projectId);
  if (hydrateSeqByProject.get(projectId) !== seq) return null;
  if (!dispatchState) return null;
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
  return { shots, reports };
}

const GLOBAL_PREVIEW_ENGINE_LABELS: Record<string, string> = {
  unity: "Unity",
  godot: "Godot",
  unreal: "Unreal",
  web: "Web",
  custom: "工具",
};

function AllProjectsPreviewCol2View({
  onCollapse,
}: {
  onCollapse?: () => void;
}) {
  const studio = useOptionalStudio();
  const inlineState = useAllProjectsInlineState();
  const projects = studio?.projects ?? [];
  const [query, setQuery] = useState("");
  const [expandedProjectIds, setExpandedProjectIds] = useState<Record<string, boolean>>({});
  const [artifactsByProject, setArtifactsByProject] = useState<
    Record<string, { shots: PreviewArtifactShot[]; reports: PreviewBuildReportItem[]; loaded: boolean; version: number }>
  >({});
  const reqSeqByProjectRef = useRef<Record<string, number>>({});
  const dispatchVersionsRef = useRef(studio?.dispatchVersionByProject);
  dispatchVersionsRef.current = studio?.dispatchVersionByProject;
  const dispatchVersions = studio?.dispatchVersionByProject;

  const loadProjectArtifacts = useCallback((pid: string, targetVersion?: number) => {
    const seq = (reqSeqByProjectRef.current[pid] ?? 0) + 1;
    reqSeqByProjectRef.current[pid] = seq;
    const ver = targetVersion ?? dispatchVersionsRef.current?.[pid] ?? 0;
    void hydratePreviewArtifactsForProject(pid)
      .then((res) => {
        if (reqSeqByProjectRef.current[pid] !== seq || !res) return;
        setArtifactsByProject((prev) => ({
          ...prev,
          [pid]: {
            shots: res.shots,
            reports: res.reports,
            loaded: true,
            version: ver,
          },
        }));
      })
      .catch(() => {
        if (reqSeqByProjectRef.current[pid] !== seq) return;
        setArtifactsByProject((prev) => ({
          ...prev,
          [pid]: { shots: [], reports: [], loaded: true, version: ver },
        }));
      });
  }, []);

  const activePreviewPid = inlineState.previewProjectId ?? null;
  const activePreviewVersionKey = useMemo(() => {
    const ids = new Set<string>(
      Object.keys(expandedProjectIds).filter((pid) => expandedProjectIds[pid]),
    );
    if (activePreviewPid) ids.add(activePreviewPid);
    return Array.from(ids)
      .map((pid) => `${pid}:${dispatchVersions?.[pid] ?? 0}`)
      .join("|");
  }, [activePreviewPid, dispatchVersions, expandedProjectIds]);

  useEffect(() => {
    if (!activePreviewVersionKey) return;
    const pairs = activePreviewVersionKey.split("|");
    for (const pair of pairs) {
      const idx = pair.lastIndexOf(":");
      const pid = idx >= 0 ? pair.slice(0, idx) : pair;
      const ver = idx >= 0 ? Number(pair.slice(idx + 1)) || 0 : 0;
      const existing = artifactsByProject[pid];
      if (!existing?.loaded || existing.version !== ver) {
        loadProjectArtifacts(pid, ver);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePreviewVersionKey, loadProjectArtifacts]);

  const q = query.trim().toLowerCase();
  const filteredProjects = useMemo(
    () =>
      projects.filter(
        (p) => !q || `${p.name} ${p.slug} ${p.engineType}`.toLowerCase().includes(q),
      ),
    [projects, q],
  );

  return (
    <ContextualMasterListShell
      testId="col2-global-preview-panel"
      title="跨项目预览"
      count={projects.length}
      onCollapse={onCollapse}
      searchPlaceholder="搜索要预览的项目..."
      searchValue={query}
      onSearchChange={setQuery}
    >
      <MasterListGroup
        label="选择项目启动预览"
        count={filteredProjects.length}
        testId="col2-global-preview-projects"
      >
        {filteredProjects.map((proj) => {
          const isExpanded = Boolean(expandedProjectIds[proj.id]);
          const isSelected = inlineState.previewProjectId === proj.id;
          const art = artifactsByProject[proj.id];
          return (
            <div key={proj.id} className="space-y-0.5">
              <div
                role="button"
                tabIndex={0}
                data-testid={`col2-global-preview-project-${proj.id}`}
                data-active={isSelected ? "true" : "false"}
                aria-current={isSelected ? "page" : undefined}
                onClick={() => setGlobalPreviewProjectId(proj.id)}
                onKeyDown={(ev) => {
                  if (ev.key === "Enter" || ev.key === " ") {
                    ev.preventDefault();
                    setGlobalPreviewProjectId(proj.id);
                  }
                }}
                className={`group flex h-[44px] w-full cursor-pointer items-center gap-2 rounded-[8px] px-2 text-left transition-colors ${
                  isSelected
                    ? "bg-[var(--surface-selected)]"
                    : "hover:bg-[var(--surface-hover)]"
                }`}
              >
                <span
                  aria-hidden="true"
                  data-avatar-shape="circle"
                  className={`gs-v2-proj-badge !h-[24px] !w-[24px] shrink-0 !rounded-full !text-[11px] ${getProjectBadgeToneClass(proj.id)}`}
                >
                  {getProjectInitial(proj)}
                </span>
                <div className="min-w-0 flex-1">
                  <div
                    className={`truncate text-[13px] leading-[18px] text-[var(--foreground)] ${
                      isSelected ? "font-semibold" : "font-medium"
                    }`}
                  >
                    {proj.name}
                  </div>
                  <div className="truncate text-[11px] leading-[15px] text-[var(--muted-foreground)]">
                    {GLOBAL_PREVIEW_ENGINE_LABELS[proj.engineType] ?? proj.engineType}
                  </div>
                </div>
                <button
                  type="button"
                  data-testid={`col2-global-preview-project-expand-${proj.id}`}
                  aria-expanded={isExpanded}
                  aria-label={isExpanded ? `收起 ${proj.name} 产物` : `展开 ${proj.name} 产物`}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    const next = !isExpanded;
                    setExpandedProjectIds((prev) => ({ ...prev, [proj.id]: next }));
                    if (next && !artifactsByProject[proj.id]?.loaded) {
                      loadProjectArtifacts(proj.id);
                    }
                  }}
                  className={`inline-flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-[5px] border-0 bg-transparent text-[var(--muted-foreground)] transition-opacity hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] ${
                    isExpanded
                      ? "opacity-100"
                      : "opacity-60 lg:opacity-0 lg:group-hover:opacity-100 lg:group-focus-within:opacity-100 lg:focus-visible:opacity-100"
                  }`}
                >
                  <StudioIcon
                    name={isExpanded ? "chevron-down" : "chevron-right"}
                    size="xs"
                    aria-hidden
                  />
                </button>
              </div>

              {isExpanded ? (
                <div
                  data-testid={`col2-global-preview-artifacts-${proj.id}`}
                  className="ml-3 space-y-1 pt-0.5 pb-1"
                >
                  {!art?.loaded ? (
                    <div className="px-2 py-1 text-[11px] text-[var(--faint-foreground)]">
                      正在加载截图与构建报告…
                    </div>
                  ) : art.shots.length === 0 && art.reports.length === 0 ? (
                    <div className="px-2 py-1 text-[11px] text-[var(--faint-foreground)]">
                      暂无验收截图与构建报告
                    </div>
                  ) : (
                    <>
                      {art.shots.map((shot, idx) => (
                        <MasterListRow
                          key={shot.id}
                          testId={`col2-preview-shot-${proj.id}-${idx}`}
                          leading={
                            shot.src ? (
                              <img
                                src={shot.src}
                                alt={shot.alt}
                                className="h-[20px] w-[32px] rounded-[4px] bg-[var(--muted-fill)] object-cover"
                              />
                            ) : (
                              <StudioIcon name="image" size="xs" className="text-[var(--muted-foreground)]" />
                            )
                          }
                          title={shot.title}
                          meta={shot.sourceLabel ?? "QA 验收截图"}
                          onClick={() => {
                            setGlobalPreviewProjectId(proj.id);
                            studio?.openRightDockPane?.({
                              kind: "image_viewer",
                              singletonKey: `image:${proj.id}:${shot.sourcePath ?? shot.id}`,
                              title: shot.title,
                              payload: {
                                src: shot.src,
                                alt: shot.alt,
                                title: shot.title,
                                sourcePath: shot.sourcePath,
                                sourceLabel: shot.sourceLabel,
                                gallery: art.shots,
                              },
                            });
                          }}
                        />
                      ))}
                      {art.reports.map((rep) => (
                        <MasterListRow
                          key={rep.id}
                          testId={`col2-preview-report-${proj.id}-${rep.id}`}
                          leading={
                            <StudioIcon
                              name="clipboard-check"
                              size="xs"
                              className="text-[var(--muted-foreground)]"
                            />
                          }
                          title={rep.title}
                          meta={rep.statusLabel}
                          trailing={<StatusDot tone={rep.statusTone} size={6} />}
                          onClick={() => {
                            setGlobalPreviewProjectId(proj.id);
                            studio?.openRightDockPane?.({
                              kind: "task_report",
                              singletonKey: `report:${proj.id}:${rep.id}`,
                              title: rep.title,
                              payload: { projectId: proj.id, taskId: rep.id },
                            });
                          }}
                        />
                      ))}
                    </>
                  )}
                </div>
              ) : null}
            </div>
          );
        })}
      </MasterListGroup>
    </ContextualMasterListShell>
  );
}

/**
 * Game Preview Col 2 panel (cleaned up).
 * Houses ONLY real build outputs: 验收截图 (QA screenshots) and 构建报告 (build reports).
 * All runtime mode / viewport / reload / screenshot controls live solely in the Col 3 stage titlebar.
 */
export function PreviewCol2Panel({
  projectId,
  project: _project,
  scope,
  onCollapse,
}: PreviewCol2PanelProps) {
  const v3 = useOptionalWorkspaceV3();
  const effectiveScope: WorkspaceScope =
    scope ?? (v3?.isAllProjectsScope ? { kind: "all" } : { kind: "project", projectId: projectId ?? "" });
  if (effectiveScope.kind === "all") {
    return <AllProjectsPreviewCol2View onCollapse={onCollapse} />;
  }
  return <ProjectPreviewCol2View projectId={projectId} project={_project} onCollapse={onCollapse} />;
}

function ProjectPreviewCol2View({
  projectId,
  project: _project,
  onCollapse,
}: PreviewCol2PanelProps) {
  const studio = useOptionalStudio();
  const previewState = usePreviewCol2ProjectState(projectId);
  const dispatchVersion = projectId ? (studio?.dispatchVersionByProject?.[projectId] ?? 0) : 0;
  const lastHydratedVersionRef = useRef<{ projectId: string; version: number } | null>(null);
  const [query, setQuery] = useState("");

  // Hydrate QA screenshots and build reports even if Col 3 hasn't published yet,
  // and re-hydrate whenever dispatchVersion advances for this project.
  useEffect(() => {
    if (!projectId || typeof api.getProjectDispatch !== "function") return;
    const hasArtifacts =
      previewState.screenshots.length > 0 ||
      previewState.buildReports.length > 0;
    const alreadyHydratedVersion =
      lastHydratedVersionRef.current?.projectId === projectId &&
      lastHydratedVersionRef.current?.version === dispatchVersion;
    if (hasArtifacts && alreadyHydratedVersion) {
      return;
    }
    lastHydratedVersionRef.current = { projectId, version: dispatchVersion };
    void hydratePreviewArtifactsForProject(projectId).catch(() => {
      // ignore optional hydration errors
    });
  }, [
    dispatchVersion,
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
