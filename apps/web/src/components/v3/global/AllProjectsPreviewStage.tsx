import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import type { Project } from "@gamestudio/protocol";
import { api, type ProjectDispatchState } from "../../../lib/api";
import { lazyWithRetry } from "../../../lib/lazy-with-retry";
import { useOptionalStudio } from "../../../lib/store";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import { StudioIcon } from "../../icons";

const ProjectPreviewView = lazyWithRetry(() =>
  import("../../ProjectPreviewView").then((m) => ({
    default: m.ProjectPreviewView,
  })),
);

export interface AllProjectsPreviewStageProps {
  project: Project;
  isMobileViewport?: boolean;
  onBackToList?: () => void;
}

/**
 * Inline preview stage hosted under `isAllProjectsScope === true`:
 * fetches dispatch state for the selected project and reuses the canonical `ProjectPreviewView`
 * without exiting All-Projects scope.
 */
export function AllProjectsPreviewStage({
  project,
  isMobileViewport = false,
  onBackToList,
}: AllProjectsPreviewStageProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const [dispatchState, setDispatchState] = useState<ProjectDispatchState | null>(null);
  const [loading, setLoading] = useState(false);
  const reqSeqRef = useRef(0);
  const activeProjectIdRef = useRef(project.id);
  activeProjectIdRef.current = project.id;

  const dispatchVersion = studio?.dispatchVersionByProject?.[project.id] ?? 0;

  const loadDispatch = useCallback(async () => {
    const pid = project.id;
    const seq = ++reqSeqRef.current;
    if (typeof api.getProjectDispatch !== "function") {
      if (activeProjectIdRef.current === pid && reqSeqRef.current === seq) {
        setDispatchState(null);
      }
      return;
    }
    setLoading(true);
    try {
      const res = await api.getProjectDispatch(pid);
      if (reqSeqRef.current !== seq || activeProjectIdRef.current !== pid) return;
      setDispatchState(res ?? null);
    } catch {
      if (reqSeqRef.current !== seq || activeProjectIdRef.current !== pid) return;
      setDispatchState(null);
    } finally {
      if (reqSeqRef.current === seq && activeProjectIdRef.current === pid) {
        setLoading(false);
      }
    }
  }, [project.id]);

  useEffect(() => {
    setDispatchState(null);
    void loadDispatch();
  }, [dispatchVersion, loadDispatch]);

  const safeDispatchState =
    dispatchState?.thread?.projectId === project.id ? dispatchState : null;

  return (
    <div
      data-testid="all-projects-preview-stage"
      data-project-id={project.id}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      {isMobileViewport && onBackToList ? (
        <div className="flex h-[36px] shrink-0 items-center justify-between gap-2 gs-hairline-b px-3 bg-[var(--page-canvas)]">
          <button
            type="button"
            data-testid="mobile-global-preview-back"
            onClick={onBackToList}
            className="inline-flex h-[28px] items-center gap-1 rounded-[6px] border-0 bg-transparent px-1.5 text-[12px] font-medium text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
          >
            <StudioIcon name="arrow-left" size="xs" />
            <span>全部项目</span>
          </button>
          <span className="truncate text-[12px] font-medium text-[var(--foreground)]">
            {project.name}
          </span>
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <Suspense fallback={<div className="flex flex-1 min-h-0" aria-busy="true" />}>
          <ProjectPreviewView
            key={project.id}
            project={project}
            dispatchState={safeDispatchState}
            loading={loading}
            onRefresh={() => void loadDispatch()}
            onOpenReport={(jobId) => {
              const matched = safeDispatchState?.jobs?.find((item) => item.id === jobId);
              studio?.openRightDockPane?.({
                kind: "task_report",
                singletonKey: jobId ? `report:${project.id}:${jobId}` : undefined,
                title: matched?.taskTitle || "交付报告",
                payload: { projectId: project.id, taskId: jobId ?? "" },
              });
            }}
            onBackToChat={() => {
              if (v3?.enterProjectComm) {
                v3.enterProjectComm(project.id, { navigationMode: "peer" });
              }
            }}
          />
        </Suspense>
      </div>
    </div>
  );
}
