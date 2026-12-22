import { Suspense, useEffect } from "react";
import { lazyWithRetry } from "../../lib/lazy-with-retry";
import type {
  GamePreviewPanePayload,
  RightDockPaneRenderContext,
} from "../../lib/right-dock";
import { useStudio } from "../../lib/store";
import { StudioIcon } from "../icons";
import {
  useProjectTaskData,
  useResolvedDockProject,
} from "./execution-pane-shared";

const LazyProjectPreviewView = lazyWithRetry(() =>
  import("../ProjectPreviewView").then((m) => ({ default: m.ProjectPreviewView })),
);

export function GamePreviewRightDockPane({
  payload,
  active,
  wide,
  openPane,
  updateTab,
  closeTab,
}: RightDockPaneRenderContext<GamePreviewPanePayload>) {
  const { studioPlugins, openSettings } = useStudio();
  const { projectId, project } = useResolvedDockProject(payload.projectId);
  const { dispatchState, loading, loadState } = useProjectTaskData(projectId);

  useEffect(() => {
    if (project?.name) {
      updateTab({ title: `预览 · ${project.name}` });
    }
  }, [project?.name, updateTab]);

  if (!project) {
    return (
      <div
        data-testid="right-dock-game-preview-pane"
        className="flex flex-1 min-h-0 flex-col items-center justify-center gap-2 p-6 text-center text-xs gs-text-muted"
      >
        <StudioIcon name="gamepad" size="lg" tone="muted" />
        <span>暂未选择项目</span>
      </div>
    );
  }

  return (
    <div
      data-testid="right-dock-game-preview-pane"
      className="flex flex-1 min-h-0 min-w-0 flex-col overflow-hidden"
    >
      <Suspense
        fallback={
          <div className="flex flex-1 min-h-0 items-center justify-center gap-2 text-xs gs-text-muted">
            <StudioIcon name="loader" size="sm" spin />
            <span>加载预览…</span>
          </div>
        }
      >
        <LazyProjectPreviewView
          variant="dock"
          active={active}
          wide={wide}
          initialMode={payload.mode ?? null}
          project={project}
          dispatchState={dispatchState}
          loading={loading}
          onRefresh={() => void loadState()}
          onOpenReport={(jobId) => {
            if (!jobId) return;
            openPane({
              kind: "task_report",
              singletonKey: `report:${jobId}`,
              payload: { projectId: project.id, taskId: jobId },
            });
          }}
          onBackToChat={() => closeTab()}
          studioPlugins={studioPlugins}
          onOpenPluginStore={() => openSettings("plugins", "plugin-store")}
        />
      </Suspense>
    </div>
  );
}
