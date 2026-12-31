import {
  useCallback,
  useMemo,
  useReducer,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
} from "react";
import type {
  CapabilityRunResult,
  Project,
  StudioPluginRecord,
} from "@gamestudio/protocol";
import type {
  ExecutionDrawerScope,
  ExecutionDrawerTab,
} from "../execution-drawer-state";
import {
  defaultRightDockPaneRegistry,
  INITIAL_RIGHT_DOCK_STATE,
  normalizeRightDockPaneKind,
  resolveRightDockPaneScope,
  resolveSingletonKeyForOpen,
  rightDockReducer,
  type ExternalLinkSurface,
  type OpenRightDockPaneInput,
  type RightDockAction,
  type RightDockActionsContextValue,
  type RightDockState,
} from "../right-dock";
import {
  defaultStudioToolPluginRegistry,
  resolveActiveLinkHandler,
  resolvePluginIdForRightDockTab,
  resolveRightDockOpenInputForToolPlugin,
  type PluginLinkSurface,
} from "../plugins";
import type { StudioRightDockSlice } from "./types";

export interface UseRightDockSliceOptions {
  selectedProjectIdRef: MutableRefObject<"all" | string>;
  projectsRef: MutableRefObject<Project[]>;
  studioPluginsRef: MutableRefObject<StudioPluginRecord[]>;
}

export interface UseRightDockSliceResult {
  slice: StudioRightDockSlice;
  rightDockActionsValue: RightDockActionsContextValue;
  rightDockOpen: boolean;
  rightDockRef: MutableRefObject<RightDockState>;
  dispatchRightDock: Dispatch<RightDockAction>;
  activeInspectorTaskIdRef: MutableRefObject<string | null>;
  resetRightDock: () => void;
}

function normalizeLinkSurface(
  surface?: ExternalLinkSurface,
): PluginLinkSurface | undefined {
  if (
    surface === "chat" ||
    surface === "report" ||
    surface === "wiki" ||
    surface === "composer"
  ) {
    return surface;
  }
  return undefined;
}

export function useRightDockSlice({
  selectedProjectIdRef,
  projectsRef,
  studioPluginsRef,
}: UseRightDockSliceOptions): UseRightDockSliceResult {
  const [rightDock, dispatchRightDock] = useReducer(
    rightDockReducer,
    INITIAL_RIGHT_DOCK_STATE,
  );
  const rightDockRef = useRef(rightDock);
  rightDockRef.current = rightDock;
  const rightDockSeqRef = useRef(0);
  const nextRightDockTabId = useCallback(() => {
    rightDockSeqRef.current += 1;
    return `rd-tab-${rightDockSeqRef.current}`;
  }, []);

  const [selectedExecutionPlanId, setSelectedExecutionPlanId] = useState<
    string | null
  >(null);
  const selectedExecutionPlanIdRef = useRef<string | null>(null);
  selectedExecutionPlanIdRef.current = selectedExecutionPlanId;

  const [activeCapabilityRun, setActiveCapabilityRunState] =
    useState<CapabilityRunResult | null>(null);
  const activeCapabilityRunRef = useRef<CapabilityRunResult | null>(null);
  activeCapabilityRunRef.current = activeCapabilityRun;
  const setActiveCapabilityRun = useCallback(
    (run: CapabilityRunResult | null) => {
      activeCapabilityRunRef.current = run;
      setActiveCapabilityRunState(run);
    },
    [],
  );

  const activeRightDockTab = useMemo(
    () =>
      rightDock.activeTabId
        ? (rightDock.tabs.find((t) => t.id === rightDock.activeTabId) ?? null)
        : null,
    [rightDock.activeTabId, rightDock.tabs],
  );

  const openRightDockPane = useCallback(
    <TPayload = Record<string, unknown>>(
      input: OpenRightDockPaneInput<TPayload>,
    ): string => {
      const genericInput = input as OpenRightDockPaneInput<Record<string, unknown>>;
      const normalizedKind = normalizeRightDockPaneKind(genericInput.kind);
      const normalizedInput: OpenRightDockPaneInput<Record<string, unknown>> =
        normalizedKind === genericInput.kind
          ? genericInput
          : { ...genericInput, kind: normalizedKind };
      const resolvedKey = resolveSingletonKeyForOpen(
        normalizedInput,
        defaultRightDockPaneRegistry,
      );
      const resolvedScope = resolveRightDockPaneScope(
        normalizedKind,
        normalizedInput.scope ??
          defaultRightDockPaneRegistry.get(normalizedKind)?.scope,
      );
      if (resolvedKey !== null) {
        const existing = rightDockRef.current.tabs.find(
          (t) =>
            normalizeRightDockPaneKind(t.kind) === normalizedKind &&
            t.singletonKey === resolvedKey,
        );
        if (existing) {
          dispatchRightDock({
            type: "open_pane",
            id: existing.id,
            input: normalizedInput,
            resolvedSingletonKey: resolvedKey,
            resolvedScope,
          });
          return existing.id;
        }
      }
      const id = nextRightDockTabId();
      dispatchRightDock({
        type: "open_pane",
        id,
        input: normalizedInput,
        resolvedSingletonKey: resolvedKey,
        resolvedScope,
      });
      return id;
    },
    [nextRightDockTabId],
  );

  const activateRightDockTab = useCallback((tabId: string) => {
    dispatchRightDock({ type: "activate_tab", tabId });
  }, []);

  const closeRightDockTab = useCallback((tabId: string) => {
    dispatchRightDock({ type: "close_tab", tabId });
  }, []);

  const closeAllRightDockTabs = useCallback(() => {
    dispatchRightDock({ type: "close_all_tabs" });
  }, []);

  const openRightDock = useCallback(() => {
    dispatchRightDock({ type: "set_open", open: true });
  }, []);

  const closeRightDock = useCallback(() => {
    dispatchRightDock({ type: "set_open", open: false });
  }, []);

  const toggleRightDock = useCallback(
    (
      fallbackPane?: OpenRightDockPaneInput,
      options?: { forceFallback?: boolean },
    ) => {
      const genericFallback = fallbackPane as
        | OpenRightDockPaneInput<Record<string, unknown>>
        | undefined;
      dispatchRightDock({
        type: "toggle_open",
        fallbackId: genericFallback ? nextRightDockTabId() : undefined,
        fallbackPane: genericFallback,
        fallbackSingletonKey: genericFallback
          ? resolveSingletonKeyForOpen(
              genericFallback,
              defaultRightDockPaneRegistry,
            )
          : null,
        forceFallback: options?.forceFallback,
      });
    },
    [nextRightDockTabId],
  );

  const setRightDockWide = useCallback((wide: boolean) => {
    dispatchRightDock({ type: "set_wide", wide });
  }, []);

  const toggleRightDockWide = useCallback(() => {
    dispatchRightDock({ type: "toggle_wide" });
  }, []);

  const popRightDockEscape = useCallback(():
    | "pop_child_tab"
    | "collapse_dock"
    | "none" => {
    const cur = rightDockRef.current;
    if (!cur.open) return "none";
    const active = cur.activeTabId
      ? cur.tabs.find((t) => t.id === cur.activeTabId)
      : undefined;
    const outcome = active?.parentTabId ? "pop_child_tab" : "collapse_dock";
    dispatchRightDock({ type: "pop_escape" });
    return outcome;
  }, []);

  const reconcileRightDockProjectScope = useCallback(
    (projectId: string | null, projectName?: string | null) => {
      dispatchRightDock({
        type: "reconcile_project_scope",
        projectId,
        projectName,
      });
    },
    [],
  );

  const updateRightDockTab = useCallback(
    (
      tabId: string,
      patch: { title?: string; payloadPatch?: Record<string, unknown> },
    ) => {
      dispatchRightDock({
        type: "update_tab",
        tabId,
        title: patch.title,
        payloadPatch: patch.payloadPatch,
      });
    },
    [],
  );

  const activeInspectorTaskId: string | null = useMemo(() => {
    if (!rightDock.open || activeRightDockTab?.kind !== "dag_task") {
      return null;
    }
    const p = activeRightDockTab.payload as Record<string, unknown>;
    return typeof p.taskId === "string" && p.taskId.trim() ? p.taskId : null;
  }, [activeRightDockTab, rightDock.open]);
  const activeInspectorTaskIdRef = useRef<string | null>(null);
  activeInspectorTaskIdRef.current = activeInspectorTaskId;

  const setActiveInspectorTaskId = useCallback(
    (taskId: string | null) => {
      if (taskId && taskId.trim()) {
        const cleanId = taskId.trim();
        openRightDockPane({
          kind: "dag_task",
          singletonKey: `dag:${cleanId}`,
          payload: { taskId: cleanId },
        });
        return;
      }
      const cur = rightDockRef.current;
      const active = cur.tabs.find((t) => t.id === cur.activeTabId);
      if (active?.kind === "dag_task") {
        dispatchRightDock({ type: "close_tab", tabId: active.id });
      }
    },
    [openRightDockPane],
  );

  const openTaskInspector = useCallback(
    (taskId: string) => {
      const cleanId = taskId.trim();
      if (!cleanId) return;
      openRightDockPane({
        kind: "dag_task",
        singletonKey: `dag:${cleanId}`,
        payload: { taskId: cleanId },
      });
    },
    [openRightDockPane],
  );

  // Derived compatibility aliases mapped from the unified multi-tab RightDock
  const executionDrawerOpen = rightDock.open;
  const executionDrawerTab: ExecutionDrawerTab = useMemo(() => {
    if (!activeRightDockTab) return "workers";
    if (activeRightDockTab.kind === "trace") return "trace";
    if (
      activeRightDockTab.kind === "worker_session" ||
      activeRightDockTab.kind === "global_queue" ||
      activeRightDockTab.kind === "project_overview"
    ) {
      return "workers";
    }
    return "report";
  }, [activeRightDockTab]);
  const selectedExecutionJobId: string | null = useMemo(() => {
    if (!activeRightDockTab) return null;
    const p = activeRightDockTab.payload as Record<string, unknown>;
    if (typeof p.taskId === "string" && p.taskId.trim()) return p.taskId;
    if (typeof p.jobId === "string" && p.jobId.trim()) return p.jobId;
    return null;
  }, [activeRightDockTab]);
  const selectedExecutionCapsuleId: string | null = useMemo(() => {
    if (!activeRightDockTab) return null;
    const p = activeRightDockTab.payload as Record<string, unknown>;
    return typeof p.capsuleMessageId === "string" ? p.capsuleMessageId : null;
  }, [activeRightDockTab]);
  const selectedExecutionProjectId: string | null = useMemo(() => {
    if (!activeRightDockTab) return null;
    const p = activeRightDockTab.payload as Record<string, unknown>;
    return typeof p.projectId === "string" ? p.projectId : null;
  }, [activeRightDockTab]);
  const executionDrawerScope: ExecutionDrawerScope =
    activeRightDockTab?.kind === "global_queue" ? "global_queue" : "project";
  const selectedExecutionDiffFilePath: string | null = useMemo(() => {
    if (!activeRightDockTab || activeRightDockTab.kind !== "file_diff") {
      return null;
    }
    const p = activeRightDockTab.payload as Record<string, unknown>;
    return typeof p.filePath === "string" && p.filePath.trim()
      ? p.filePath
      : null;
  }, [activeRightDockTab]);
  const activePluginDock = useMemo(() => {
    if (!rightDock.open || !activeRightDockTab) return null;
    const pluginId = resolvePluginIdForRightDockTab(
      defaultStudioToolPluginRegistry,
      activeRightDockTab,
    );
    if (!pluginId) return null;
    if (activeRightDockTab.kind === "plugin") {
      const p = activeRightDockTab.payload as Record<string, unknown>;
      return {
        pluginId,
        expanded: rightDock.wide,
        payload:
          p.pluginPayload && typeof p.pluginPayload === "object"
            ? (p.pluginPayload as Record<string, unknown>)
            : null,
      };
    }
    return {
      pluginId,
      expanded: rightDock.wide,
      payload: activeRightDockTab.payload as Record<string, unknown>,
    };
  }, [activeRightDockTab, rightDock.open, rightDock.wide]);

  const openExecutionDrawer = useCallback(
    (
      tab: ExecutionDrawerTab = "workers",
      jobId?: string | null,
      capsuleMessageId?: string | null,
      projectId?: string | null,
      scope?: ExecutionDrawerScope,
    ) => {
      const resolvedPid =
        projectId ??
        (selectedProjectIdRef.current !== "all"
          ? selectedProjectIdRef.current
          : (projectsRef.current[0]?.id ?? null));
      if (jobId || capsuleMessageId || tab !== "report") {
        setSelectedExecutionPlanId(null);
      }
      if (scope === "global_queue" && !jobId) {
        openRightDockPane({
          kind: "global_queue",
          singletonKey: "global_queue",
          payload: {},
        });
        return;
      }
      if (tab === "trace") {
        openRightDockPane({
          kind: "trace",
          payload: {
            projectId: resolvedPid,
            jobId: jobId ?? null,
            capsuleMessageId: capsuleMessageId ?? null,
          },
        });
        return;
      }
      if (tab === "workers") {
        if (jobId && jobId.trim()) {
          openRightDockPane({
            kind: "worker_session",
            payload: {
              projectId: resolvedPid,
              jobId: jobId.trim(),
            },
          });
          return;
        }
        openRightDockPane({
          kind: "project_overview",
          payload: {
            projectId: resolvedPid,
            capsuleMessageId: capsuleMessageId ?? null,
          },
        });
        return;
      }
      if (jobId && jobId.trim()) {
        openRightDockPane({
          kind: "task_report",
          payload: {
            projectId: resolvedPid,
            taskId: jobId.trim(),
            capsuleMessageId: capsuleMessageId ?? null,
          },
        });
        return;
      }
      if (activeCapabilityRunRef.current) {
        openRightDockPane({
          kind: "capability_run",
          payload: { result: activeCapabilityRunRef.current },
        });
        return;
      }
      if (selectedExecutionPlanIdRef.current) {
        openRightDockPane({
          kind: "creative_plan",
          singletonKey: `plan:${selectedExecutionPlanIdRef.current}`,
          payload: {
            projectId: resolvedPid,
            planId: selectedExecutionPlanIdRef.current,
          },
        });
        return;
      }
      openRightDockPane({
        kind: "project_overview",
        payload: {
          projectId: resolvedPid,
          capsuleMessageId: capsuleMessageId ?? null,
        },
      });
    },
    [openRightDockPane, projectsRef, selectedProjectIdRef],
  );

  const openReportFileDiff = useCallback(
    (taskId: string, filePath: string, projectId?: string | null) => {
      const cleanTaskId = taskId.trim();
      const cleanPath = filePath.trim();
      if (!cleanTaskId || !cleanPath) return;
      const resolvedPid =
        projectId ??
        (selectedProjectIdRef.current !== "all"
          ? selectedProjectIdRef.current
          : (projectsRef.current[0]?.id ?? null));
      openRightDockPane({
        kind: "file_diff",
        singletonKey: `diff:${cleanTaskId}`,
        payload: {
          projectId: resolvedPid,
          taskId: cleanTaskId,
          filePath: cleanPath,
        },
      });
    },
    [openRightDockPane, projectsRef, selectedProjectIdRef],
  );

  const clearReportFileDiff = useCallback(() => {
    const cur = rightDockRef.current;
    const active = cur.tabs.find((t) => t.id === cur.activeTabId);
    if (!active || active.kind !== "file_diff") {
      return;
    }
    const p = active.payload as Record<string, unknown>;
    const taskId = typeof p.taskId === "string" ? p.taskId : "";
    const projectId = typeof p.projectId === "string" ? p.projectId : null;
    if (taskId) {
      openRightDockPane({
        kind: "task_report",
        singletonKey: `report:${taskId}`,
        payload: { projectId, taskId },
      });
      dispatchRightDock({ type: "close_tab", tabId: active.id });
    } else {
      dispatchRightDock({ type: "close_tab", tabId: active.id });
    }
  }, [openRightDockPane]);

  const toggleExecutionDrawer = useCallback(
    (
      _defaultTabWhenOpening?: ExecutionDrawerTab,
      defaultScope?: ExecutionDrawerScope,
    ) => {
      const resolvedPid =
        selectedProjectIdRef.current !== "all"
          ? selectedProjectIdRef.current
          : (projectsRef.current[0]?.id ?? null);
      if (defaultScope === "global_queue") {
        toggleRightDock(
          {
            kind: "global_queue",
            singletonKey: "global_queue",
            payload: {},
          },
          { forceFallback: true },
        );
        return;
      }
      toggleRightDock({
        kind: "project_overview",
        payload: { projectId: resolvedPid },
      });
    },
    [projectsRef, selectedProjectIdRef, toggleRightDock],
  );

  const closeExecutionDrawer = useCallback(() => {
    closeRightDock();
  }, [closeRightDock]);

  const openPluginDock = useCallback(
    (pluginId: string, payload?: Record<string, unknown> | null) => {
      openRightDockPane(
        resolveRightDockOpenInputForToolPlugin(
          defaultStudioToolPluginRegistry,
          pluginId,
          payload,
        ),
      );
    },
    [openRightDockPane],
  );

  const canHandleExternalLink = useCallback(
    (url: string, surface?: ExternalLinkSurface): boolean =>
      resolveActiveLinkHandler(
        defaultStudioToolPluginRegistry,
        studioPluginsRef.current,
        url,
        normalizeLinkSurface(surface),
      ) !== null,
    [studioPluginsRef],
  );

  const openExternalLink = useCallback(
    (url: string, surface?: ExternalLinkSurface): boolean => {
      const matched = resolveActiveLinkHandler(
        defaultStudioToolPluginRegistry,
        studioPluginsRef.current,
        url,
        normalizeLinkSurface(surface),
      );
      if (!matched) return false;
      const openInput = matched.openInput;
      const nextPayload =
        openInput.kind === "browser"
          ? { ...(openInput.payload ?? {}), openInNewTab: true }
          : openInput.payload;
      openRightDockPane({
        ...openInput,
        payload: nextPayload,
        fromRightDock: rightDockRef.current.open,
      });
      return true;
    },
    [openRightDockPane, studioPluginsRef],
  );

  const closePluginDock = useCallback(() => {
    const cur = rightDockRef.current;
    const active = cur.tabs.find((t) => t.id === cur.activeTabId);
    if (
      active &&
      resolvePluginIdForRightDockTab(defaultStudioToolPluginRegistry, active) !==
        null
    ) {
      dispatchRightDock({ type: "close_tab", tabId: active.id });
      return;
    }
    closeRightDock();
  }, [closeRightDock]);

  const togglePluginDock = useCallback(
    (pluginId: string, payload?: Record<string, unknown> | null) => {
      const cur = rightDockRef.current;
      const active = cur.tabs.find((t) => t.id === cur.activeTabId);
      const activePluginId = active
        ? resolvePluginIdForRightDockTab(defaultStudioToolPluginRegistry, active)
        : null;
      if (cur.open && activePluginId === pluginId) {
        closeRightDock();
        return;
      }
      openPluginDock(pluginId, payload);
    },
    [closeRightDock, openPluginDock],
  );

  const togglePluginDockExpanded = useCallback(() => {
    toggleRightDockWide();
  }, [toggleRightDockWide]);

  const resetRightDock = useCallback(() => {
    dispatchRightDock({ type: "close_all_tabs" });
    setSelectedExecutionPlanId(null);
    setActiveCapabilityRun(null);
  }, [setActiveCapabilityRun]);

  const rightDockActionsValue = useMemo<RightDockActionsContextValue>(
    () => ({
      openRightDockPane,
      activateRightDockTab,
      closeRightDockTab,
      closeRightDock,
      canHandleExternalLink,
      openExternalLink,
    }),
    [
      activateRightDockTab,
      canHandleExternalLink,
      closeRightDock,
      closeRightDockTab,
      openExternalLink,
      openRightDockPane,
    ],
  );

  const slice = useMemo<StudioRightDockSlice>(
    () => ({
      rightDockOpen: rightDock.open,
      rightDockTabs: rightDock.tabs,
      activeRightDockTabId: rightDock.activeTabId,
      activeRightDockTab,
      rightDockWide: rightDock.wide,
      openRightDockPane,
      activateRightDockTab,
      closeRightDockTab,
      closeAllRightDockTabs,
      openRightDock,
      closeRightDock,
      toggleRightDock,
      setRightDockWide,
      toggleRightDockWide,
      popRightDockEscape,
      reconcileRightDockProjectScope,
      updateRightDockTab,
      activeInspectorTaskId,
      setActiveInspectorTaskId,
      openTaskInspector,
      selectedExecutionPlanId,
      setSelectedExecutionPlanId,
      activeCapabilityRun,
      setActiveCapabilityRun,
      executionDrawerOpen,
      executionDrawerTab,
      selectedExecutionJobId,
      selectedExecutionCapsuleId,
      selectedExecutionProjectId,
      executionDrawerScope,
      selectedExecutionDiffFilePath,
      openExecutionDrawer,
      openReportFileDiff,
      clearReportFileDiff,
      toggleExecutionDrawer,
      closeExecutionDrawer,
      activePluginDock,
      openPluginDock,
      closePluginDock,
      togglePluginDock,
      togglePluginDockExpanded,
    }),
    [
      rightDock.open,
      rightDock.tabs,
      rightDock.activeTabId,
      rightDock.wide,
      activeRightDockTab,
      openRightDockPane,
      activateRightDockTab,
      closeRightDockTab,
      closeAllRightDockTabs,
      openRightDock,
      closeRightDock,
      toggleRightDock,
      setRightDockWide,
      toggleRightDockWide,
      popRightDockEscape,
      reconcileRightDockProjectScope,
      updateRightDockTab,
      activeInspectorTaskId,
      setActiveInspectorTaskId,
      openTaskInspector,
      selectedExecutionPlanId,
      activeCapabilityRun,
      setActiveCapabilityRun,
      executionDrawerOpen,
      executionDrawerTab,
      selectedExecutionJobId,
      selectedExecutionCapsuleId,
      selectedExecutionProjectId,
      executionDrawerScope,
      selectedExecutionDiffFilePath,
      openExecutionDrawer,
      openReportFileDiff,
      clearReportFileDiff,
      toggleExecutionDrawer,
      closeExecutionDrawer,
      activePluginDock,
      openPluginDock,
      closePluginDock,
      togglePluginDock,
      togglePluginDockExpanded,
    ],
  );

  return {
    slice,
    rightDockActionsValue,
    rightDockOpen: rightDock.open,
    rightDockRef,
    dispatchRightDock,
    activeInspectorTaskIdRef,
    resetRightDock,
  };
}
