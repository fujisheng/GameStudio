import {
  Suspense,
  createElement,
  useCallback,
  useEffect,
  useMemo,
  type ComponentType,
} from "react";
import { PluginErrorBoundary } from "../markdown-plugins/PluginErrorBoundary";
import type {
  RightDockOpenInMainAction,
  RightDockOverflowMenuItem,
  RightDockPaneDefinition,
  RightDockPaneRenderContext,
  RightDockTab,
  OpenRightDockPaneInput,
} from "./types";
import { resolveRightDockTabTitle } from "./state";
import { useRightDockPanes, type RightDockPaneRegistry } from "./registry";
import {
  RIGHT_DOCK_OPEN_MAIN_EVENT,
  type RightDockOpenMainEventDetail,
  type RightDockShellRegistration,
} from "../../components/right-dock/RightDockShellBridge";
import type { StudioContextValue } from "../store";
import type { WorkspaceV3ContextValue } from "../v3/workspace-context";

export interface RightDockOpenMainRouterDeps {
  projects: ReadonlyArray<{ id: string }>;
  selectedProjectId: string | null;
  openProjectView?: StudioContextValue["openProjectView"];
  openTaskReport?: StudioContextValue["openTaskReport"];
  openCreativeReport?: StudioContextValue["openCreativeReport"];
  openKnowledgeDoc?: StudioContextValue["openKnowledgeDoc"];
  openWorkerLiveSession?: StudioContextValue["openWorkerLiveSession"];
  openSettings?: StudioContextValue["openSettings"];
  setActiveTab?: StudioContextValue["setActiveTab"];
  v3?: Pick<
    WorkspaceV3ContextValue,
    "enterProjectBoard" | "enterProjectComm" | "setProjectTeamSection"
  > | null;
}

export interface RightDockOpenMainOptions {
  defaultNavigationMode?: "drill" | "peer";
}

function readPayloadString(
  payload: Record<string, unknown> | null | undefined,
  key: string,
): string | null {
  const val = payload?.[key];
  return typeof val === "string" && val.trim() ? val.trim() : null;
}

export function isSafeExternalUrl(url: string | null): url is string {
  return Boolean(url && /^https?:\/\//i.test(url));
}

function resolveTargetProjectId(
  explicitProjectId: string | null | undefined,
  deps: RightDockOpenMainRouterDeps,
): string | null {
  const trimmed = explicitProjectId?.trim();
  if (trimmed) return trimmed;
  if (deps.selectedProjectId && deps.selectedProjectId !== "all") {
    return deps.selectedProjectId;
  }
  return deps.projects[0]?.id ?? null;
}

/**
 * 统一的辅助面板 → 主画布提升路由处理器（桌面端与移动端共用单一真值源）。
 */
export function dispatchRightDockOpenMain(
  detail: RightDockOpenMainEventDetail,
  deps: RightDockOpenMainRouterDeps,
  options?: RightDockOpenMainOptions,
): void {
  const navMode = options?.defaultNavigationMode ?? "drill";
  const peerOrDefault = navMode === "peer" ? "peer" : "drill";
  const pid = resolveTargetProjectId(detail.projectId, deps);

  switch (detail.target) {
    case "board":
      if (detail.planId && deps.openCreativeReport) {
        deps.openCreativeReport(detail.planId, pid ?? undefined, {
          mode: "fullpage",
          navigationMode: peerOrDefault,
        });
        break;
      }
      if (pid && deps.v3?.enterProjectBoard) {
        deps.v3.enterProjectBoard(pid, {
          view: detail.boardView ?? "kanban",
          itemId: detail.itemId ?? null,
          navigationMode: peerOrDefault,
        });
      } else if (pid) {
        deps.openProjectView?.(pid, "board", { navigationMode: peerOrDefault });
      }
      if (
        pid &&
        (detail.itemId || detail.taskId) &&
        typeof window !== "undefined"
      ) {
        window.dispatchEvent(
          new CustomEvent("gs:board-highlight-work-item", {
            detail: { projectId: pid, itemId: detail.itemId || detail.taskId },
          }),
        );
      }
      break;
    case "reports":
      deps.openTaskReport?.(detail.taskId ?? null, pid ?? undefined, {
        navigationMode: peerOrDefault,
        target: "center",
      });
      break;
    case "knowledge":
      if (detail.path) {
        deps.openKnowledgeDoc?.(detail.path, pid ?? undefined, {
          navigationMode: peerOrDefault,
          target: "center",
        });
      }
      break;
    case "worker_session":
      if (detail.jobId) {
        deps.openWorkerLiveSession?.(detail.jobId, {
          projectId: pid ?? undefined,
          target: "center",
          ...(navMode === "peer" ? { navigationMode: "peer" } : {}),
        });
      }
      break;
    case "comm_member":
      if (pid && deps.v3?.enterProjectComm) {
        deps.v3.enterProjectComm(pid, {
          navigationMode: peerOrDefault,
          selection: detail.memberId
            ? { kind: "member", memberId: detail.memberId }
            : { kind: "supervisor" },
        });
      } else if (pid) {
        deps.openProjectView?.(pid, "comm", { navigationMode: peerOrDefault });
      }
      break;
    case "comm_thread":
      if (pid && deps.v3?.enterProjectComm) {
        deps.v3.enterProjectComm(pid, {
          navigationMode: peerOrDefault,
          selection: detail.threadId
            ? { kind: "group", threadId: detail.threadId }
            : { kind: "supervisor" },
        });
      } else if (pid) {
        deps.openProjectView?.(pid, "comm", { navigationMode: peerOrDefault });
      }
      break;
    case "team":
      if (pid) {
        if (detail.teamSection && deps.v3?.setProjectTeamSection) {
          deps.v3.setProjectTeamSection(pid, detail.teamSection as never);
        }
        deps.openProjectView?.(pid, "team", { navigationMode: peerOrDefault });
      }
      break;
    case "preview":
      if (pid) {
        deps.openProjectView?.(pid, "preview", { navigationMode: "peer" });
      }
      break;
    case "skills":
      if (pid) {
        deps.openProjectView?.(pid, "skills", { navigationMode: "peer" });
      } else {
        deps.setActiveTab?.("capabilities", { navigationMode: peerOrDefault });
      }
      break;
    case "settings":
      deps.openSettings?.(
        (detail.settingsSection as never) ?? "general",
        detail.settingsAnchor ?? null,
      );
      break;
    case "triage":
      deps.setActiveTab?.("triage", { navigationMode: "peer" });
      break;
    case "global_board":
      deps.setActiveTab?.("global_board", { navigationMode: "peer" });
      break;
    case "studio":
      if (detail.planId && deps.openCreativeReport) {
        deps.openCreativeReport(detail.planId, pid ?? undefined, {
          mode: "fullpage",
          navigationMode: peerOrDefault,
        });
      } else {
        deps.setActiveTab?.("studio", { navigationMode: peerOrDefault });
      }
      break;
    case "external_url":
      if (isSafeExternalUrl(detail.url ?? null) && typeof window !== "undefined") {
        window.open(detail.url!, "_blank", "noopener,noreferrer");
      }
      break;
  }
}

interface OpenMainListenerEntry {
  id: number;
  handler: (detail: RightDockOpenMainEventDetail) => void;
}

let nextOpenMainListenerId = 1;
const openMainListenerStack: OpenMainListenerEntry[] = [];
let openMainWindowListenerAttached = false;

function handleGlobalOpenMainEvent(ev: Event): void {
  const detail = (ev as CustomEvent<RightDockOpenMainEventDetail>).detail;
  if (!detail) return;
  const active = openMainListenerStack[openMainListenerStack.length - 1];
  active?.handler(detail);
}

/**
 * 全局单活事件监听器：即便桌面宿主与移动弹层同时挂载，仅栈顶活跃宿主消费一次路由事件。
 */
export function useRightDockOpenMainListener(
  deps: RightDockOpenMainRouterDeps,
  options?: { enabled?: boolean; defaultNavigationMode?: "drill" | "peer" },
): void {
  const enabled = options?.enabled ?? true;
  const defaultNavigationMode = options?.defaultNavigationMode ?? "drill";

  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;
    const entry: OpenMainListenerEntry = {
      id: nextOpenMainListenerId++,
      handler: (detail) =>
        dispatchRightDockOpenMain(detail, deps, { defaultNavigationMode }),
    };
    openMainListenerStack.push(entry);
    if (!openMainWindowListenerAttached) {
      window.addEventListener(RIGHT_DOCK_OPEN_MAIN_EVENT, handleGlobalOpenMainEvent);
      openMainWindowListenerAttached = true;
    }
    return () => {
      const idx = openMainListenerStack.findIndex((item) => item.id === entry.id);
      if (idx >= 0) {
        openMainListenerStack.splice(idx, 1);
      }
      if (openMainListenerStack.length === 0 && openMainWindowListenerAttached) {
        window.removeEventListener(
          RIGHT_DOCK_OPEN_MAIN_EVENT,
          handleGlobalOpenMainEvent,
        );
        openMainWindowListenerAttached = false;
      }
    };
  }, [defaultNavigationMode, deps, enabled]);
}

/**
 * 为未注册自定义 `resolveOpenInMain` 的内置 Pane 生成统一提升动作（复用 `dispatchRightDockOpenMain`）。
 */
export function resolveRightDockFallbackOpenInMain(
  tab: RightDockTab | null,
  deps: RightDockOpenMainRouterDeps | null,
  options?: RightDockOpenMainOptions,
): RightDockOpenInMainAction | null {
  if (!tab || !deps) return null;
  const payload = (tab.payload ?? {}) as Record<string, unknown>;
  const projectId = resolveTargetProjectId(
    readPayloadString(payload, "projectId"),
    deps,
  );
  const dispatch = (detail: RightDockOpenMainEventDetail) =>
    dispatchRightDockOpenMain(detail, deps, options);

  switch (tab.kind) {
    case "work_item": {
      const itemId = readPayloadString(payload, "itemId");
      if (!projectId) return null;
      return {
        label: "在主区打开工作项",
        onClick: () =>
          dispatch({
            target: "board",
            projectId,
            boardView: "kanban",
            itemId: itemId ?? null,
          }),
      };
    }
    case "task_summary": {
      const itemId = readPayloadString(payload, "itemId");
      if (!projectId || !itemId) return null;
      return {
        label: "在任务中打开",
        onClick: () =>
          dispatch({
            target: "board",
            projectId,
            boardView: "kanban",
            itemId,
          }),
      };
    }
    case "task_report": {
      const taskId = readPayloadString(payload, "taskId");
      if (!projectId) return null;
      return {
        label: "在任务报告打开",
        onClick: () => dispatch({ target: "reports", projectId, taskId }),
      };
    }
    case "knowledge_doc": {
      const docPath = readPayloadString(payload, "path");
      if (!projectId || !docPath) return null;
      return {
        label: "在 Wiki 中打开",
        onClick: () =>
          dispatch({ target: "knowledge", projectId, path: docPath }),
      };
    }
    case "worker_session": {
      const jobId = readPayloadString(payload, "jobId");
      if (!projectId || !jobId) return null;
      return {
        label: "在主区全宽打开",
        onClick: () =>
          dispatch({ target: "worker_session", projectId, jobId }),
      };
    }
    case "file_diff": {
      const taskId = readPayloadString(payload, "taskId");
      if (!projectId || !taskId) return null;
      return {
        label: "在报告中查看 Diff",
        onClick: () => dispatch({ target: "reports", projectId, taskId }),
      };
    }
    case "dag_task":
      if (!projectId) return null;
      return {
        label: "在依赖视图打开",
        onClick: () =>
          dispatch({ target: "board", projectId, boardView: "dependency" }),
      };
    case "member_profile": {
      const memberId = readPayloadString(payload, "memberId");
      if (!projectId || !memberId) return null;
      return {
        label: "发起 1v1 私聊",
        onClick: () =>
          dispatch({ target: "comm_member", projectId, memberId }),
      };
    }
    case "bot_turn_replay":
      if (!projectId) return null;
      return {
        label: "在团队成本查看",
        onClick: () =>
          dispatch({ target: "team", projectId, teamSection: "costs" }),
      };
    case "org_thread": {
      const threadId = readPayloadString(payload, "threadId");
      if (!projectId || !threadId) return null;
      return {
        label: "在会话中定位线程",
        onClick: () =>
          dispatch({ target: "comm_thread", projectId, threadId }),
      };
    }
    case "creative_plan": {
      const planId = readPayloadString(payload, "planId");
      if (!projectId || !planId) return null;
      return {
        label: "在报告中打开方案",
        onClick: () => dispatch({ target: "studio", projectId, planId }),
      };
    }
    case "project_overview":
      if (!projectId) return null;
      return {
        label: "进入任务看板",
        onClick: () => {
          if (deps.v3?.enterProjectBoard) {
            dispatch({ target: "board", projectId, boardView: "kanban" });
          } else {
            deps.openProjectView?.(projectId, "overview", {
              navigationMode: options?.defaultNavigationMode ?? "drill",
            });
          }
        },
      };
    case "game_preview":
      if (!projectId) return null;
      return {
        label: "在主区全画幅试玩",
        onClick: () => dispatch({ target: "preview", projectId }),
      };
    case "needs_you_queue":
      return {
        label: "打开收件箱",
        onClick: () => dispatch({ target: "triage" }),
      };
    case "global_queue":
      return {
        label: "打开全局总览",
        onClick: () => dispatch({ target: "global_board" }),
      };
    case "browser": {
      const url = readPayloadString(payload, "url");
      if (!isSafeExternalUrl(url)) return null;
      return {
        label: "在外部浏览器打开",
        onClick: () => dispatch({ target: "external_url", url }),
      };
    }
    case "connectors":
      return {
        label: "打开连接器设置",
        onClick: () =>
          dispatch({ target: "settings", settingsSection: "channels" }),
      };
    case "capability_run":
      return {
        label: "打开能力库",
        onClick: () => dispatch({ target: "skills", projectId }),
      };
    case "plugin":
      return {
        label: "打开插件设置",
        onClick: () =>
          dispatch({ target: "settings", settingsSection: "plugins" }),
      };
    case "trace":
    case "image_viewer":
    default:
      return null;
  }
}

export interface RightDockPaneSlotProps {
  tab: RightDockTab;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  def: RightDockPaneDefinition<any>;
  isActive: boolean;
  wide: boolean;
  isMobileViewport: boolean;
  refreshNonce?: number;
  pluginIdPrefix?: string;
  fallbackText?: string;
  openPane: <TNext = Record<string, unknown>>(
    input: OpenRightDockPaneInput<TNext>,
  ) => string;
  updateTab: (
    tabId: string,
    patch: { title?: string; payloadPatch?: Record<string, unknown> },
  ) => void;
  closeTab: (tabId: string) => void;
  closeDock: () => void;
  toggleWide: () => void;
}

export const RightDockPaneSlot: ComponentType<RightDockPaneSlotProps> = ({
  tab,
  def,
  isActive,
  wide,
  isMobileViewport,
  refreshNonce,
  pluginIdPrefix = "right-dock",
  fallbackText,
  openPane,
  updateTab: updateTabById,
  closeTab: closeTabById,
  closeDock,
  toggleWide,
}) => {
  const updateTab = useCallback(
    (patch: { title?: string; payloadPatch?: Record<string, unknown> }) => {
      updateTabById(tab.id, patch);
    },
    [tab.id, updateTabById],
  );
  const closeTab = useCallback(() => {
    closeTabById(tab.id);
  }, [closeTabById, tab.id]);

  const wrappedOpenPane = useCallback(
    <TNext = Record<string, unknown>>(input: OpenRightDockPaneInput<TNext>) =>
      openPane({
        ...input,
        fromRightDock: input.fromRightDock ?? true,
        parentTabId: input.parentTabId ?? tab.id,
      }),
    [openPane, tab.id],
  );

  const ctx = useMemo<RightDockPaneRenderContext<Record<string, unknown>>>(
    () => ({
      tab,
      payload: (tab.payload ?? {}) as Record<string, unknown>,
      active: isActive,
      wide,
      isMobileViewport,
      openPane: wrappedOpenPane,
      updateTab,
      closeTab,
      closeDock,
      toggleWide,
    }),
    [
      closeDock,
      closeTab,
      isActive,
      isMobileViewport,
      tab,
      toggleWide,
      updateTab,
      wide,
      wrappedOpenPane,
    ],
  );

  const pluginName =
    pluginIdPrefix === "right-dock"
      ? def.defaultTitle
      : resolveRightDockTabTitle(tab, def);
  const boundaryKey =
    refreshNonce !== undefined ? `${tab.id}:${refreshNonce}` : undefined;
  const loadingMessage = fallbackText ?? `正在加载 ${def.defaultTitle}…`;

  const suspenseNode = createElement(
    Suspense,
    {
      fallback: createElement(
        "div",
        {
          className:
            "flex-1 min-h-0 flex items-center justify-center p-4 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]",
          "aria-busy": "true",
        },
        loadingMessage,
      ),
    },
    def.render(ctx),
  );

  return createElement(PluginErrorBoundary, {
    key: boundaryKey,
    pluginId: `${pluginIdPrefix}:${def.kind}`,
    pluginName,
    children: suspenseNode,
  });
};

export interface UseRightDockHostControllerOptions {
  registry: RightDockPaneRegistry;
  tabs: ReadonlyArray<RightDockTab>;
  activeTab: RightDockTab | null;
  wide: boolean;
  isMobileViewport: boolean;
  shellRegistry?: Record<string, RightDockShellRegistration>;
  routerDeps?: RightDockOpenMainRouterDeps | null;
  preferFallbackOpenInMain?: boolean;
  fallbackOpenInMainMode?: "drill" | "peer";
  openPane: <TNext = Record<string, unknown>>(
    input: OpenRightDockPaneInput<TNext>,
  ) => string;
  updateTab: (
    tabId: string,
    patch: { title?: string; payloadPatch?: Record<string, unknown> },
  ) => void;
  closeTab: (tabId: string) => void;
  closeDock: () => void;
  toggleWide: () => void;
  onCloseTabIntercept?: (tabId: string) => void;
}

export function useRightDockHostController({
  registry,
  tabs,
  activeTab,
  wide,
  isMobileViewport,
  shellRegistry,
  routerDeps = null,
  preferFallbackOpenInMain = false,
  fallbackOpenInMainMode = "peer",
  openPane,
  updateTab,
  closeTab,
  closeDock,
  toggleWide,
  onCloseTabIntercept,
}: UseRightDockHostControllerOptions) {
  const registeredPanes = useRightDockPanes(registry);

  const defsByKind = useMemo(() => {
    const map = new Map<string, (typeof registeredPanes)[number]>();
    for (const def of registeredPanes) {
      map.set(def.kind, def);
    }
    return map;
  }, [registeredPanes]);

  const activeDef = activeTab ? defsByKind.get(activeTab.kind) : undefined;

  const buildRenderContext = useCallback(
    (
      tab: RightDockTab,
      isActive: boolean,
    ): RightDockPaneRenderContext<Record<string, unknown>> => ({
      tab,
      payload: (tab.payload ?? {}) as Record<string, unknown>,
      active: isActive,
      wide,
      isMobileViewport,
      openPane: <TNext = Record<string, unknown>>(
        input: OpenRightDockPaneInput<TNext>,
      ) =>
        openPane({
          ...input,
          fromRightDock: input.fromRightDock ?? true,
          parentTabId: input.parentTabId ?? tab.id,
        }),
      updateTab: (patch) => updateTab(tab.id, patch),
      closeTab: () => {
        if (onCloseTabIntercept) {
          onCloseTabIntercept(tab.id);
          return;
        }
        closeTab(tab.id);
      },
      closeDock,
      toggleWide,
    }),
    [closeDock, closeTab, isMobileViewport, onCloseTabIntercept, openPane, toggleWide, updateTab, wide],
  );

  const activeCtx = useMemo(
    () => (activeTab ? buildRenderContext(activeTab, true) : null),
    [activeTab, buildRenderContext],
  );

  const fallbackOpenInMain = useMemo(
    () =>
      resolveRightDockFallbackOpenInMain(activeTab, routerDeps, {
        defaultNavigationMode: fallbackOpenInMainMode,
      }),
    [activeTab, fallbackOpenInMainMode, routerDeps],
  );

  const activeShellReg = activeTab ? shellRegistry?.[activeTab.id] : undefined;
  const defOpenInMain =
    activeDef?.resolveOpenInMain && activeCtx
      ? activeDef.resolveOpenInMain(activeCtx)
      : null;

  const resolvedOpenInMain: RightDockOpenInMainAction | null =
    activeShellReg?.openInMain !== undefined
      ? activeShellReg.openInMain
      : preferFallbackOpenInMain
        ? (fallbackOpenInMain ?? defOpenInMain)
        : (defOpenInMain ?? fallbackOpenInMain);

  const resolvedRefresh: (() => void | Promise<void>) | null =
    activeShellReg?.onRefresh !== undefined
      ? activeShellReg.onRefresh
      : activeDef?.resolveRefresh && activeCtx
        ? activeDef.resolveRefresh(activeCtx)
        : null;

  const isRefreshing = Boolean(activeShellReg?.refreshing);

  const paneOverflowItems: RightDockOverflowMenuItem[] =
    activeShellReg?.overflowItems && activeShellReg.overflowItems.length > 0
      ? activeShellReg.overflowItems
      : activeDef?.resolveOverflowMenu && activeCtx
        ? activeDef.resolveOverflowMenu(activeCtx)
        : [];

  const keepAliveTabs = useMemo(
    () => tabs.filter((tab) => defsByKind.get(tab.kind)?.keepAlive === true),
    [defsByKind, tabs],
  );
  const activeIsKeepAlive = Boolean(
    activeTab && defsByKind.get(activeTab.kind)?.keepAlive === true,
  );

  const handleCloseOtherTabs = useCallback(() => {
    const keepId = activeTab?.id;
    if (!keepId) return;
    for (const tab of tabs) {
      if (tab.id !== keepId) {
        closeTab(tab.id);
      }
    }
  }, [activeTab?.id, closeTab, tabs]);

  return {
    registeredPanes,
    defsByKind,
    activeDef,
    activeCtx,
    resolvedOpenInMain,
    resolvedRefresh,
    isRefreshing,
    paneOverflowItems,
    keepAliveTabs,
    activeIsKeepAlive,
    handleCloseOtherTabs,
  };
}
