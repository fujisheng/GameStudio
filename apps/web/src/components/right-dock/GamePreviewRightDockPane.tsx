import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "@gamestudio/protocol";
import { api } from "../../lib/api";
import { lazyWithRetry } from "../../lib/lazy-with-retry";
import type {
  GamePreviewPanePayload,
  RightDockOverflowMenuItem,
  RightDockPaneRenderContext,
} from "../../lib/right-dock";
import { useStudio, type StudioTab } from "../../lib/store";
import { StudioIcon } from "../icons";
import { useProjectTaskData } from "./execution-pane-shared";
import { useRegisterRightDockShell } from "./RightDockShellBridge";
import "../../styles/v3/preview-team-v2.css";

const LazyProjectPreviewView = lazyWithRetry(() =>
  import("../ProjectPreviewView").then((m) => ({ default: m.ProjectPreviewView })),
);

const GLOBAL_SCOPE_TABS = new Set<StudioTab>([
  "global_home",
  "global_board",
  "global_chat",
  "capabilities",
  "member_templates",
  "workflows",
  "users",
  "nodes",
]);

/**
 * Resolves the active project strictly from the current workspace scope.
 * Never falls back to `projects[0]` while viewing global tabs or `selectedProjectId === "all"`.
 */
export function resolveActiveScopeProject(state: {
  projects: ReadonlyArray<Project>;
  selectedProjectId: "all" | string;
  activeTab: StudioTab;
}): { projectId: string | null; project: Project | null } {
  if (
    GLOBAL_SCOPE_TABS.has(state.activeTab) ||
    !state.selectedProjectId ||
    state.selectedProjectId === "all"
  ) {
    return { projectId: null, project: null };
  }
  const found =
    state.projects.find((p) => p.id === state.selectedProjectId) ?? null;
  return { projectId: found?.id ?? null, project: found };
}

export function GamePreviewRightDockPane({
  tab,
  payload,
  active,
  wide,
  openPane,
  updateTab,
  closeTab,
}: RightDockPaneRenderContext<GamePreviewPanePayload>) {
  const {
    projects,
    selectedProjectId,
    activeTab,
    openProjectView,
    studioPlugins,
    openSettings,
  } = useStudio();

  const storeScope = useMemo(
    () =>
      resolveActiveScopeProject({
        projects,
        selectedProjectId,
        activeTab,
      }),
    [projects, selectedProjectId, activeTab],
  );

  // Preserve an explicit hyperlink-targeted projectId until the user actually switches scope.
  const lastStoreProjectIdRef = useRef<string | null>(storeScope.projectId);
  useEffect(() => {
    if (lastStoreProjectIdRef.current !== storeScope.projectId) {
      lastStoreProjectIdRef.current = storeScope.projectId;
      updateTab({
        title: storeScope.project ? `预览 · ${storeScope.project.name}` : "游戏预览",
        payloadPatch: { projectId: storeScope.projectId, mode: null },
      });
    }
  }, [storeScope.projectId, storeScope.project?.name, updateTab]);

  const rawPayloadProjectId =
    payload.projectId === null
      ? null
      : typeof payload.projectId === "string" && payload.projectId.trim()
        ? payload.projectId.trim()
        : undefined;

  const displayedProject = useMemo(() => {
    if (rawPayloadProjectId === null) {
      return null;
    }
    if (rawPayloadProjectId !== undefined) {
      return projects.find((p) => p.id === rawPayloadProjectId) ?? null;
    }
    return storeScope.project;
  }, [projects, rawPayloadProjectId, storeScope.project]);

  // If the displayed explicit project was deleted, fall back cleanly to current scope.
  useEffect(() => {
    if (rawPayloadProjectId && !displayedProject) {
      updateTab({
        title: storeScope.project ? `预览 · ${storeScope.project.name}` : "游戏预览",
        payloadPatch: { projectId: storeScope.projectId, mode: null },
      });
    }
  }, [rawPayloadProjectId, displayedProject, storeScope.projectId, storeScope.project?.name, updateTab]);

  const displayedProjectId = displayedProject?.id ?? null;
  const { dispatchState, loading, loadState } = useProjectTaskData(displayedProjectId);
  const [previewOverflowItems, setPreviewOverflowItems] = useState<
    RightDockOverflowMenuItem[]
  >([]);

  const liveActiveProjectIdRef = useRef<string | null>(null);
  const prevRenderedProjectIdRef = useRef<string | null>(displayedProjectId);

  const handleLiveActiveChange = useCallback(
    (isLive: boolean) => {
      if (isLive) {
        liveActiveProjectIdRef.current = displayedProjectId;
      } else if (liveActiveProjectIdRef.current === displayedProjectId) {
        liveActiveProjectIdRef.current = null;
      }
    },
    [displayedProjectId],
  );

  // Stop outgoing project's active Unity live stream whenever the displayed project changes or clears.
  useEffect(() => {
    const prevId = prevRenderedProjectIdRef.current;
    if (prevId && prevId !== displayedProjectId) {
      if (liveActiveProjectIdRef.current === prevId) {
        liveActiveProjectIdRef.current = null;
        void api.stopUnityLive(prevId).catch(() => undefined);
      }
    }
    prevRenderedProjectIdRef.current = displayedProjectId;
  }, [displayedProjectId]);

  useEffect(() => {
    if (displayedProject?.name) {
      updateTab({ title: `预览 · ${displayedProject.name}` });
    } else {
      updateTab({ title: "游戏预览" });
    }
  }, [displayedProject?.name, updateTab]);

  useRegisterRightDockShell(tab.id, {
    openInMain: displayedProject
      ? {
          label: "主区全宽预览",
          testId: "preview-layout-mode-toggle",
          onClick: () => {
            openProjectView(displayedProject.id, "preview", { navigationMode: "peer" });
            closeTab();
          },
        }
      : null,
    onRefresh: displayedProject ? () => void loadState() : null,
    refreshing: loading,
    overflowItems: [
      ...previewOverflowItems,
      {
        id: "open-plugin-store",
        label: "预览插件设置",
        icon: "blocks",
        dividerBefore: previewOverflowItems.length > 0,
        onSelect: () => openSettings("plugins", "plugin-store"),
      },
    ],
  });

  if (!displayedProject) {
    return (
      <div
        data-testid="right-dock-game-preview-pane"
        className="gs-v2-preview-empty-wrap flex flex-1 min-h-0 flex-col items-center justify-center p-6 text-center"
      >
        <div
          data-testid="game-preview-select-project-empty"
          className="gs-v2-preview-card gs-ring-hairline gs-squircle flex max-w-xs flex-col items-center gap-3 p-5"
        >
          <span className="gs-empty-medallion h-10 w-10">
            <StudioIcon name="gamepad" size="md" tone="muted" />
          </span>
          <div className="space-y-1">
            <h3 className="text-[13px] font-semibold leading-[18px] text-[var(--foreground,var(--gs-text))]">
              请选择项目进行预览
            </h3>
            <p className="text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
              当前处于全局视图或未选中项目，切换左侧项目后此处将自动同步。
            </p>
          </div>
          {projects.length > 0 && (
            <div className="flex w-full flex-wrap items-center justify-center gap-1.5 pt-1">
              {projects.slice(0, 6).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  data-testid={`game-preview-pick-project-${p.slug}`}
                  onClick={() => {
                    updateTab({
                      title: `预览 · ${p.name}`,
                      payloadPatch: { projectId: p.id, mode: null },
                    });
                  }}
                  className="gs-v2-btn-ghost border-0 max-w-full px-2.5 text-[12px]"
                >
                  <StudioIcon name="gamepad" size="xs" tone="muted" />
                  <span className="truncate">{p.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="right-dock-game-preview-pane"
      className="gs-v2-preview-root flex flex-1 min-h-0 min-w-0 flex-col overflow-hidden"
    >
      <Suspense
        fallback={
          <div className="flex flex-1 min-h-0 items-center justify-center gap-2 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
            <StudioIcon name="loader" size="sm" spin />
            <span>加载预览…</span>
          </div>
        }
      >
        <LazyProjectPreviewView
          key={displayedProject.id}
          variant="dock"
          active={active}
          wide={wide}
          initialMode={payload.mode ?? null}
          project={displayedProject}
          dispatchState={dispatchState}
          loading={loading}
          onRefresh={() => void loadState()}
          onOpenReport={(jobId) => {
            if (!jobId) return;
            openPane({
              kind: "task_report",
              payload: { projectId: displayedProject.id, taskId: jobId },
              fromRightDock: true,
            });
          }}
          onBackToChat={() => closeTab()}
          onSwitchToFullWidth={undefined}
          studioPlugins={studioPlugins}
          onOpenPluginStore={() => openSettings("plugins", "plugin-store")}
          onLiveActiveChange={handleLiveActiveChange}
          onRegisterOverflowItems={setPreviewOverflowItems}
        />
      </Suspense>
    </div>
  );
}
