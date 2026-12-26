import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useBackOverlay } from "../../../lib/back-overlay-registry";
import { PluginErrorBoundary } from "../../../lib/markdown-plugins";
import { resolveMobileSheetStack } from "../../../lib/mobile-navigation";
import { MOTION_DURATIONS, useAnimatedPresence } from "../../../lib/motion";
import {
  defaultRightDockPaneRegistry,
  resolveRightDockTabIcon,
  resolveRightDockTabShortTitle,
  resolveRightDockTabTitle,
  useRightDockPanes,
  type OpenRightDockPaneInput,
  type RightDockOpenInMainAction,
  type RightDockOverflowMenuItem,
  type RightDockPaneDefinition,
  type RightDockPaneRegistry,
  type RightDockPaneRenderContext,
  type RightDockTab,
} from "../../../lib/right-dock";
import { triggerHapticFeedback } from "../../../lib/runtime";
import { useOptionalStudio } from "../../../lib/store";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import { StudioIcon } from "../../icons";
import { ensureBuiltinRightDockPanesRegistered } from "../../right-dock/registerBuiltinPanes";
import { resolveActiveScopeProject } from "../../right-dock/GamePreviewRightDockPane";
import "../../../styles/mobile-v2.css";

const LazyRightDockEmptyState = lazy(() =>
  import("../dock/RightDockEmptyState").then((m) => ({
    default: m.RightDockEmptyState,
  })),
);

type SheetHostSource = "right-dock" | "mobile-shell";

interface SheetHostSnapshot {
  rightDockHosts: number;
  mobileShellHosts: number;
  activeSheetCount: number;
}

const hostSnapshot: SheetHostSnapshot = {
  rightDockHosts: 0,
  mobileShellHosts: 0,
  activeSheetCount: 0,
};
let cachedHostSnapshot: SheetHostSnapshot = { ...hostSnapshot };
const hostListeners = new Set<() => void>();

function emitHostSnapshot(): void {
  cachedHostSnapshot = { ...hostSnapshot };
  for (const listener of hostListeners) {
    listener();
  }
}

function subscribeHostSnapshot(listener: () => void): () => void {
  hostListeners.add(listener);
  return () => {
    hostListeners.delete(listener);
  };
}

function getHostSnapshot(): SheetHostSnapshot {
  return cachedHostSnapshot;
}

export function registerMobileHyperlinkSheetHost(source: SheetHostSource): () => void {
  if (source === "right-dock") {
    hostSnapshot.rightDockHosts += 1;
  } else {
    hostSnapshot.mobileShellHosts += 1;
  }
  emitHostSnapshot();
  return () => {
    if (source === "right-dock") {
      hostSnapshot.rightDockHosts = Math.max(0, hostSnapshot.rightDockHosts - 1);
    } else {
      hostSnapshot.mobileShellHosts = Math.max(0, hostSnapshot.mobileShellHosts - 1);
    }
    emitHostSnapshot();
  };
}

export function isMobileHyperlinkSheetActive(): boolean {
  if (typeof window !== "undefined" && window.innerWidth >= 1024) {
    return false;
  }
  return hostSnapshot.activeSheetCount > 0;
}

export interface MobileHyperlinkSheetProps {
  hostSource?: SheetHostSource;
  open?: boolean;
  tabs?: ReadonlyArray<RightDockTab>;
  activeTabId?: string | null;
  registry?: RightDockPaneRegistry;
  onPopTab?: (tabId: string) => void;
  onActivateTab?: (tabId: string) => void;
  onCloseAll?: () => void;
  onCollapse?: () => void;
  onOpenPane?: (input: OpenRightDockPaneInput) => string;
  onUpdateTab?: (
    tabId: string,
    patch: { title?: string; payloadPatch?: Record<string, unknown> },
  ) => void;
}

function readPayloadString(
  payload: Record<string, unknown> | null | undefined,
  key: string,
): string | null {
  const val = payload?.[key];
  return typeof val === "string" && val.trim() ? val.trim() : null;
}

function isSafeExternalUrl(url: string | null): url is string {
  return Boolean(url && /^https?:\/\//i.test(url));
}

function MobileHyperlinkPaneSlot({
  tab,
  def,
  isActive,
  refreshNonce,
  openPane,
  onUpdateTab,
  onCloseTab,
  closeDock,
}: {
  tab: RightDockTab;
  def: RightDockPaneDefinition;
  isActive: boolean;
  refreshNonce: number;
  openPane: <TNext = Record<string, unknown>>(
    input: OpenRightDockPaneInput<TNext>,
  ) => string;
  onUpdateTab: (
    tabId: string,
    patch: {
      title?: string;
      payloadPatch?: Record<string, unknown>;
    },
  ) => void;
  onCloseTab: (tabId: string) => void;
  closeDock: () => void;
}) {
  const updateTab = useCallback(
    (patch: {
      title?: string;
      payloadPatch?: Record<string, unknown>;
    }) => onUpdateTab(tab.id, patch),
    [onUpdateTab, tab.id],
  );
  const closeTab = useCallback(() => onCloseTab(tab.id), [onCloseTab, tab.id]);
  const slotOpenPane = useCallback(
    <TNext = Record<string, unknown>>(next: OpenRightDockPaneInput<TNext>) =>
      openPane({
        ...next,
        fromRightDock: true,
        parentTabId: next.parentTabId ?? tab.id,
      }),
    [openPane, tab.id],
  );

  const ctx: RightDockPaneRenderContext = useMemo(
    () => ({
      tab,
      payload: (tab.payload ?? {}) as Record<string, unknown>,
      active: isActive,
      wide: false,
      isMobileViewport: true,
      openPane: slotOpenPane,
      updateTab,
      closeTab,
      closeDock,
      toggleWide: () => {},
    }),
    [closeDock, closeTab, isActive, slotOpenPane, tab, updateTab],
  );

  return (
    <PluginErrorBoundary
      key={`${tab.id}:${refreshNonce}`}
      pluginId={`mobile-hyperlink:${tab.kind}`}
      pluginName={resolveRightDockTabTitle(tab, def)}
    >
      <Suspense
        fallback={
          <div className="flex flex-1 items-center justify-center p-6 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
            正在加载内容…
          </div>
        }
      >
        {def.render(ctx)}
      </Suspense>
    </PluginErrorBoundary>
  );
}

/**
 * Unified UI v3 移动端全屏 LIFO 超链接栈抽屉：
 * 彻底废除 work_item 双轨特判与桌面横向 Tab 条，所有 19+ Pane 统一在 100dvh 堆叠 Sheet 内渲染。
 */
export function MobileHyperlinkSheet({
  hostSource = "mobile-shell",
  open: openProp,
  tabs: tabsProp,
  activeTabId: activeTabIdProp,
  registry: registryProp,
  onPopTab,
  onActivateTab,
  onCloseAll,
  onCollapse,
  onOpenPane,
  onUpdateTab,
}: MobileHyperlinkSheetProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const resolvedRegistry = registryProp ?? defaultRightDockPaneRegistry;

  if (!registryProp) {
    ensureBuiltinRightDockPanesRegistered();
  }

  const paneDefs = useRightDockPanes(resolvedRegistry);
  const defsByKind = useMemo(
    () => new Map(paneDefs.map((def) => [def.kind, def])),
    [paneDefs],
  );

  const hosts = useSyncExternalStore(
    subscribeHostSnapshot,
    getHostSnapshot,
    getHostSnapshot,
  );

  useEffect(() => {
    return registerMobileHyperlinkSheetHost(hostSource);
  }, [hostSource]);

  const isControlled = openProp !== undefined || tabsProp !== undefined;
  const shouldYield =
    !isControlled && hostSource === "mobile-shell" && hosts.rightDockHosts > 0;

  const isOpen = shouldYield ? false : (openProp ?? studio?.rightDockOpen ?? false);
  const resolvedTabs = shouldYield ? [] : (tabsProp ?? studio?.rightDockTabs ?? []);
  const resolvedActiveTabId = shouldYield
    ? null
    : (activeTabIdProp !== undefined
        ? activeTabIdProp
        : (studio?.activeRightDockTabId ?? null));

  const stack = useMemo(
    () => resolveMobileSheetStack(resolvedTabs, resolvedActiveTabId),
    [resolvedActiveTabId, resolvedTabs],
  );

  const activeTab = stack.activeTab;
  const parentTab = stack.parentTab;
  const activeDef = activeTab ? defsByKind.get(activeTab.kind) : undefined;
  const parentDef = parentTab ? defsByKind.get(parentTab.kind) : undefined;

  const presence = useAnimatedPresence(isOpen, MOTION_DURATIONS.panel);

  const [stackMenuOpen, setStackMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshNonces, setRefreshNonces] = useState<Record<string, number>>({});
  const edgeTouchStartRef = useRef<{ x: number; y: number } | null>(null);
  const refreshTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setStackMenuOpen(false);
      setMoreMenuOpen(false);
    }
  }, [isOpen, activeTab?.id]);

  useEffect(() => {
    return () => {
      if (refreshTimerRef.current !== null) {
        window.clearTimeout(refreshTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!isOpen || shouldYield) return;
    hostSnapshot.activeSheetCount += 1;
    emitHostSnapshot();
    const docEl = typeof document !== "undefined" ? document.documentElement : null;
    if (docEl) {
      docEl.dataset.mobileHyperlinkSheetOpen = "true";
    }
    return () => {
      hostSnapshot.activeSheetCount = Math.max(0, hostSnapshot.activeSheetCount - 1);
      emitHostSnapshot();
      if (docEl && hostSnapshot.activeSheetCount === 0) {
        delete docEl.dataset.mobileHyperlinkSheetOpen;
      }
    };
  }, [isOpen, shouldYield]);

  const studioCloseTab = studio?.closeRightDockTab;
  const studioActivateTab = studio?.activateRightDockTab;
  const studioCloseAll = studio?.closeAllRightDockTabs;
  const studioCloseDock = studio?.closeRightDock;
  const studioOpenPane = studio?.openRightDockPane;
  const studioUpdateTab = studio?.updateRightDockTab;

  const handleCloseTab = useCallback(
    (tabId: string) => {
      if (onPopTab) {
        onPopTab(tabId);
        return;
      }
      studioCloseTab?.(tabId);
    },
    [onPopTab, studioCloseTab],
  );

  const handleActivateTab = useCallback(
    (tabId: string) => {
      if (onActivateTab) {
        onActivateTab(tabId);
        return;
      }
      studioActivateTab?.(tabId);
    },
    [onActivateTab, studioActivateTab],
  );

  const handleCloseAll = useCallback(() => {
    setStackMenuOpen(false);
    setMoreMenuOpen(false);
    if (onCloseAll) {
      onCloseAll();
      return;
    }
    studioCloseAll?.();
  }, [onCloseAll, studioCloseAll]);

  const handleCollapse = useCallback(() => {
    setStackMenuOpen(false);
    setMoreMenuOpen(false);
    if (onCollapse) {
      onCollapse();
      return;
    }
    studioCloseDock?.();
  }, [onCollapse, studioCloseDock]);

  const handleOpenPane = useCallback(
    <TNext = Record<string, unknown>>(input: OpenRightDockPaneInput<TNext>) => {
      if (onOpenPane) {
        return onOpenPane(input as OpenRightDockPaneInput);
      }
      return studioOpenPane?.(input) ?? "";
    },
    [onOpenPane, studioOpenPane],
  );

  const handleUpdateTab = useCallback(
    (
      tabId: string,
      patch: { title?: string; payloadPatch?: Record<string, unknown> },
    ) => {
      if (onUpdateTab) {
        onUpdateTab(tabId, patch);
        return;
      }
      studioUpdateTab?.(tabId, patch);
    },
    [onUpdateTab, studioUpdateTab],
  );

  const handleBack = useCallback(() => {
    if (stackMenuOpen) {
      setStackMenuOpen(false);
      return;
    }
    if (moreMenuOpen) {
      setMoreMenuOpen(false);
      return;
    }
    if (stack.depth >= 1 && activeTab) {
      handleCloseTab(activeTab.id);
      return;
    }
    handleCloseAll();
  }, [activeTab, handleCloseAll, handleCloseTab, moreMenuOpen, stack.depth, stackMenuOpen]);

  useBackOverlay(isOpen, handleBack, "right-dock-mobile-stack");

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        handleBack();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [handleBack, isOpen]);

  const activeRenderCtx = useMemo<RightDockPaneRenderContext | null>(() => {
    if (!activeTab) return null;
    return {
      tab: activeTab,
      payload: (activeTab.payload ?? {}) as Record<string, unknown>,
      active: true,
      wide: false,
      isMobileViewport: true,
      openPane: (next) =>
        handleOpenPane({
          ...next,
          fromRightDock: true,
          parentTabId: next.parentTabId ?? activeTab.id,
        }),
      updateTab: (patch) => handleUpdateTab(activeTab.id, patch),
      closeTab: () => handleCloseTab(activeTab.id),
      closeDock: handleCollapse,
      toggleWide: () => {},
    };
  }, [activeTab, handleCloseTab, handleCollapse, handleOpenPane, handleUpdateTab]);

  const fallbackOpenInMain = useMemo<RightDockOpenInMainAction | null>(() => {
    if (!activeTab || !studio) return null;
    const payload = (activeTab.payload ?? {}) as Record<string, unknown>;
    const projectId =
      readPayloadString(payload, "projectId") ??
      (studio.selectedProjectId !== "all" ? studio.selectedProjectId : null) ??
      studio.projects[0]?.id ??
      null;

    switch (activeTab.kind) {
      case "work_item": {
        const itemId = readPayloadString(payload, "itemId");
        if (!projectId) return null;
        return {
          label: "在任务看板打开",
          onClick: () => {
            if (v3) {
              v3.enterProjectBoard(projectId, {
                navigationMode: "peer",
                view: "kanban",
              });
            } else {
              studio.openProjectView(projectId, "board", { navigationMode: "peer" });
            }
            if (itemId) {
              studio.openTaskInspector?.(itemId);
            }
          },
        };
      }
      case "task_report": {
        const taskId = readPayloadString(payload, "taskId");
        if (!projectId) return null;
        return {
          label: "在任务报告打开",
          onClick: () =>
            studio.openTaskReport(taskId, projectId, {
              navigationMode: "peer",
              target: "center",
            }),
        };
      }
      case "knowledge_doc": {
        const docPath = readPayloadString(payload, "path");
        if (!projectId || !docPath) return null;
        return {
          label: "在 Wiki 中打开",
          onClick: () =>
            studio.openKnowledgeDoc(docPath, projectId, {
              navigationMode: "peer",
              target: "center",
            }),
        };
      }
      case "worker_session": {
        const jobId = readPayloadString(payload, "jobId");
        if (!projectId || !jobId) return null;
        return {
          label: "在主区全宽打开",
          onClick: () =>
            studio.openWorkerLiveSession(jobId, {
              projectId,
              target: "center",
              navigationMode: "peer",
            }),
        };
      }
      case "file_diff": {
        const taskId = readPayloadString(payload, "taskId");
        if (!projectId || !taskId) return null;
        return {
          label: "在报告中查看 Diff",
          onClick: () =>
            studio.openTaskReport(taskId, projectId, {
              navigationMode: "peer",
              target: "center",
            }),
        };
      }
      case "dag_task": {
        if (!projectId) return null;
        return {
          label: "在依赖视图打开",
          onClick: () => {
            if (v3) {
              v3.enterProjectBoard(projectId, {
                navigationMode: "peer",
                view: "dependency",
              });
            } else {
              studio.openProjectView(projectId, "board", { navigationMode: "peer" });
            }
          },
        };
      }
      case "member_profile": {
        const memberId = readPayloadString(payload, "memberId");
        if (!projectId || !memberId) return null;
        return {
          label: "发起 1v1 私聊",
          onClick: () => {
            if (v3) {
              v3.enterProjectComm(projectId, {
                navigationMode: "peer",
                selection: { kind: "member", memberId },
              });
            } else {
              studio.openProjectView(projectId, "comm", { navigationMode: "peer" });
            }
          },
        };
      }
      case "bot_turn_replay": {
        if (!projectId) return null;
        return {
          label: "在团队成本查看",
          onClick: () => {
            v3?.setProjectTeamSection(projectId, "costs");
            studio.openProjectView(projectId, "team", { navigationMode: "peer" });
          },
        };
      }
      case "org_thread": {
        const threadId = readPayloadString(payload, "threadId");
        if (!projectId || !threadId) return null;
        return {
          label: "在会话中定位线程",
          onClick: () => {
            if (v3) {
              v3.enterProjectComm(projectId, {
                navigationMode: "peer",
                selection: { kind: "group", threadId },
              });
            } else {
              studio.openProjectView(projectId, "comm", { navigationMode: "peer" });
            }
          },
        };
      }
      case "creative_plan": {
        const planId = readPayloadString(payload, "planId");
        if (!projectId || !planId) return null;
        return {
          label: "在报告中打开方案",
          onClick: () =>
            studio.openCreativeReport(planId, projectId, {
              mode: "fullpage",
              navigationMode: "peer",
            }),
        };
      }
      case "project_overview": {
        if (!projectId) return null;
        return {
          label: "进入任务看板",
          onClick: () => {
            if (v3) {
              v3.enterProjectBoard(projectId, {
                navigationMode: "peer",
                view: "kanban",
              });
            } else {
              studio.openProjectView(projectId, "overview", { navigationMode: "peer" });
            }
          },
        };
      }
      case "game_preview": {
        if (!projectId) return null;
        return {
          label: "在主区全画幅试玩",
          onClick: () =>
            studio.openProjectView(projectId, "preview", { navigationMode: "peer" }),
        };
      }
      case "needs_you_queue":
        return {
          label: "打开收件箱",
          onClick: () => studio.setActiveTab("triage", { navigationMode: "peer" }),
        };
      case "global_queue":
        return {
          label: "打开全局总览",
          onClick: () => studio.setActiveTab("global_board", { navigationMode: "peer" }),
        };
      case "browser": {
        const url = readPayloadString(payload, "url");
        if (!isSafeExternalUrl(url)) return null;
        return {
          label: "在外部浏览器打开",
          onClick: () => {
            if (typeof window !== "undefined") {
              window.open(url, "_blank", "noopener,noreferrer");
            }
          },
        };
      }
      case "connectors":
        return {
          label: "打开连接器设置",
          onClick: () => studio.openSettings("channels"),
        };
      case "capability_run":
        return {
          label: "打开能力库",
          onClick: () => {
            if (projectId) {
              studio.openProjectView(projectId, "skills", { navigationMode: "peer" });
            } else {
              studio.setActiveTab("capabilities", { navigationMode: "peer" });
            }
          },
        };
      case "plugin":
        return {
          label: "打开插件设置",
          onClick: () => studio.openSettings("plugins"),
        };
      case "trace":
      case "image_viewer":
      default:
        return null;
    }
  }, [activeTab, studio, v3]);

  const openInMainAction =
    activeDef?.resolveOpenInMain && activeRenderCtx
      ? activeDef.resolveOpenInMain(activeRenderCtx)
      : fallbackOpenInMain;

  const paneOverflowItems: RightDockOverflowMenuItem[] =
    activeDef?.resolveOverflowMenu && activeRenderCtx
      ? activeDef.resolveOverflowMenu(activeRenderCtx)
      : [];

  const handleOpenInMain = () => {
    if (!openInMainAction || !activeTab || openInMainAction.disabled) return;
    void triggerHapticFeedback("selection");
    setMoreMenuOpen(false);
    setStackMenuOpen(false);
    openInMainAction.onClick();
    // Axiom C5: promote single entity and close ONLY this tab
    handleCloseTab(activeTab.id);
  };

  const handleRefresh = () => {
    if (!activeTab) return;
    void triggerHapticFeedback("light");
    const defRefresh =
      activeDef?.resolveRefresh && activeRenderCtx
        ? activeDef.resolveRefresh(activeRenderCtx)
        : null;
    setRefreshing(true);
    if (refreshTimerRef.current !== null) {
      window.clearTimeout(refreshTimerRef.current);
    }
    if (defRefresh) {
      void Promise.resolve(defRefresh()).finally(() => {
        refreshTimerRef.current = window.setTimeout(() => setRefreshing(false), 260);
      });
    } else {
      setRefreshNonces((prev) => ({
        ...prev,
        [activeTab.id]: (prev[activeTab.id] ?? 0) + 1,
      }));
      refreshTimerRef.current = window.setTimeout(() => setRefreshing(false), 280);
    }
  };

  const handleCloseOthers = () => {
    if (!activeTab) return;
    setMoreMenuOpen(false);
    setStackMenuOpen(false);
    for (const tab of resolvedTabs) {
      if (tab.id !== activeTab.id) {
        handleCloseTab(tab.id);
      }
    }
  };

  const scopeInfo = resolveActiveScopeProject({
    projects: studio?.projects ?? [],
    selectedProjectId: studio?.selectedProjectId ?? "all",
    activeTab: studio?.activeTab ?? "global_board",
  });

  if (shouldYield || !presence.mounted) {
    return null;
  }

  const headerTitle = activeTab
    ? resolveRightDockTabShortTitle(activeTab, activeDef)
    : "查看器";
  const headerFullTitle = activeTab
    ? resolveRightDockTabTitle(activeTab, activeDef)
    : "查看器";
  const headerIcon = activeTab
    ? resolveRightDockTabIcon(activeTab, activeDef)
    : "layers";
  const parentShortTitle = parentTab
    ? resolveRightDockTabShortTitle(parentTab, parentDef)
    : null;

  const keepAliveTabs = resolvedTabs.filter(
    (tab) => defsByKind.get(tab.kind)?.keepAlive === true,
  );
  const activeIsKeepAlive = Boolean(
    activeTab && defsByKind.get(activeTab.kind)?.keepAlive === true,
  );

  const knowledgePayload =
    activeTab?.kind === "knowledge_doc"
      ? (activeTab.payload as { projectId?: string; path?: string; title?: string })
      : null;

  return (
    <aside
      id="execution-inspector-drawer"
      data-testid="mobile-hyperlink-sheet"
      data-mobile-hyperlink-sheet="true"
      data-presentation="sheet"
      data-sheet-variant="fullscreen"
      data-motion-state={presence.phase}
      data-active-pane-kind={activeTab?.kind ?? ""}
      data-stack-depth={String(stack.depth)}
      data-stack-position={String(stack.position)}
      aria-label={headerFullTitle}
      className="gs-mob-hyperlink-sheet fixed inset-0 z-[56] flex h-dvh w-full flex-col overflow-hidden lg:hidden"
      onTouchStart={(ev) => {
        const t = ev.touches[0];
        if (t && t.clientX <= 28) {
          edgeTouchStartRef.current = { x: t.clientX, y: t.clientY };
        } else {
          edgeTouchStartRef.current = null;
        }
      }}
      onTouchEnd={(ev) => {
        const start = edgeTouchStartRef.current;
        const end = ev.changedTouches[0];
        edgeTouchStartRef.current = null;
        if (!start || !end) return;
        const dx = end.clientX - start.x;
        const dy = Math.abs(end.clientY - start.y);
        if (dx > 64 && dx > dy * 1.4) {
          void triggerHapticFeedback("light");
          handleBack();
        }
      }}
    >
      <header
        data-testid="mobile-hyperlink-sheet-header"
        className="gs-mob-hyperlink-head"
      >
        <div className="gs-mob-hyperlink-head-row !px-1 !gap-1">
          <div className="flex min-w-0 flex-1 items-center gap-1">
            <button
              type="button"
              data-testid="mobile-hyperlink-sheet-back"
              aria-label={
                parentShortTitle ? `返回 ${parentShortTitle}` : "返回"
              }
              onClick={() => {
                void triggerHapticFeedback("light");
                handleBack();
              }}
              className="gs-mob-icon-btn !h-[44px] !w-[44px] shrink-0 text-[var(--foreground,var(--gs-text-strong))]"
            >
              <StudioIcon name="arrow-left" size="sm" strokeWidth={1.85} />
            </button>

            <StudioIcon
              name={headerIcon}
              size="sm"
              strokeWidth={1.6}
              className="shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))]"
            />
            <span
              data-testid="mobile-hyperlink-sheet-title"
              title={headerFullTitle}
              className="min-w-0 truncate text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))]"
            >
              {headerTitle}
            </span>

            {stack.depth > 0 ? (
              <div className="relative shrink-0">
                <button
                  type="button"
                  data-testid="mobile-hyperlink-sheet-stack-pill"
                  aria-haspopup="menu"
                  aria-expanded={stackMenuOpen}
                  aria-label={`查看历史栈，当前第 ${stack.position} 层，共 ${stack.depth} 层`}
                  onClick={() => {
                    setMoreMenuOpen(false);
                    setStackMenuOpen((prev) => !prev);
                  }}
                  className="gs-mob-hyperlink-stack-pill"
                >
                  ({stack.position}/{stack.depth})
                </button>
                {stackMenuOpen ? (
                  <div
                    role="menu"
                    data-testid="mobile-hyperlink-sheet-stack-menu"
                    className="gs-mob-hyperlink-menu gs-ring-hairline-menu gs-squircle left-0"
                  >
                    <div className="gs-mob-more-group-label">查看器历史栈</div>
                    <div className="max-h-[240px] overflow-y-auto">
                      {stack.stackTabs.map((tab, idx) => {
                        const def = defsByKind.get(tab.kind);
                        const isCurrent = tab.id === activeTab?.id;
                        const itemTitle = resolveRightDockTabShortTitle(tab, def);
                        return (
                          <div
                            key={tab.id}
                            className="flex items-center gap-1 rounded-[8px] pr-1 hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                          >
                            <button
                              type="button"
                              role="menuitem"
                              data-testid={`mobile-hyperlink-stack-item-${tab.id}`}
                              data-active={isCurrent ? "true" : "false"}
                              onClick={() => {
                                handleActivateTab(tab.id);
                                setStackMenuOpen(false);
                              }}
                              className="gs-mob-more-item flex-1 min-w-0"
                            >
                              <span className="shrink-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
                                {idx + 1}
                              </span>
                              <StudioIcon
                                name={resolveRightDockTabIcon(tab, def)}
                                size="xs"
                                strokeWidth={1.6}
                                className="shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))]"
                              />
                              <span className="min-w-0 flex-1 truncate">
                                {itemTitle}
                              </span>
                            </button>
                            <button
                              type="button"
                              aria-label={`关闭 ${itemTitle}`}
                              onClick={(ev) => {
                                ev.stopPropagation();
                                handleCloseTab(tab.id);
                              }}
                              className="gs-mob-icon-btn"
                            >
                              <StudioIcon name="close" size="xs" strokeWidth={1.6} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                    <div className="gs-mob-more-sep" role="separator" />
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="mobile-hyperlink-stack-clear-all"
                      onClick={handleCloseAll}
                      className="gs-mob-more-item text-[var(--destructive,var(--gs-danger))]"
                    >
                      <StudioIcon name="trash" size="sm" strokeWidth={1.6} />
                      <span>清空全部层级</span>
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-0">
            <button
              type="button"
              data-testid="mobile-hyperlink-sheet-refresh"
              aria-label="刷新当前面板"
              title="刷新"
              onClick={handleRefresh}
              className="gs-mob-icon-btn !h-[44px] !w-[44px] shrink-0"
            >
              <StudioIcon
                name="refresh"
                size="sm"
                strokeWidth={1.6}
                spin={refreshing}
              />
            </button>

            <div className="relative shrink-0">
              <button
                type="button"
                data-testid="mobile-hyperlink-sheet-more"
                aria-haspopup="menu"
                aria-expanded={moreMenuOpen}
                aria-label="更多操作"
                title="更多"
                onClick={() => {
                  setStackMenuOpen(false);
                  setMoreMenuOpen((prev) => !prev);
                }}
                className="gs-mob-icon-btn !h-[44px] !w-[44px] shrink-0"
              >
                <StudioIcon
                  name="more-horizontal"
                  size="sm"
                  strokeWidth={1.6}
                />
              </button>
              {moreMenuOpen ? (
                <div
                  role="menu"
                  data-testid="mobile-hyperlink-sheet-more-menu"
                  className="gs-mob-hyperlink-menu gs-ring-hairline-menu gs-squircle right-0"
                >
                  {openInMainAction ? (
                    <>
                      <button
                        type="button"
                        role="menuitem"
                        data-testid={
                          openInMainAction.testId ?? "mobile-hyperlink-sheet-open-main"
                        }
                        disabled={openInMainAction.disabled}
                        onClick={() => {
                          setMoreMenuOpen(false);
                          handleOpenInMain();
                        }}
                        className="gs-mob-more-item disabled:opacity-45"
                      >
                        <StudioIcon name="arrow-up-right" size="sm" strokeWidth={1.6} />
                        <span className="min-w-0 flex-1 truncate">
                          {openInMainAction.label}
                        </span>
                      </button>
                      {paneOverflowItems.length > 0 ? (
                        <div className="gs-mob-more-sep" role="separator" />
                      ) : null}
                    </>
                  ) : null}
                  {paneOverflowItems.map((item) => (
                    <div key={item.id}>
                      {item.dividerBefore ? (
                        <div className="gs-mob-more-sep" role="separator" />
                      ) : null}
                      <button
                        type="button"
                        role="menuitem"
                        data-testid={item.testId}
                        disabled={item.disabled}
                        onClick={() => {
                          setMoreMenuOpen(false);
                          item.onSelect();
                        }}
                        className={`gs-mob-more-item ${
                          item.tone === "danger"
                            ? "text-[var(--destructive,var(--gs-danger))]"
                            : ""
                        }`}
                      >
                        {item.icon ? (
                          <StudioIcon
                            name={item.icon}
                            size="sm"
                            strokeWidth={1.6}
                          />
                        ) : null}
                        <span className="min-w-0 flex-1 truncate">
                          {item.label}
                        </span>
                      </button>
                    </div>
                  ))}
                  {paneOverflowItems.length > 0 ? (
                    <div className="gs-mob-more-sep" role="separator" />
                  ) : null}
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="mobile-hyperlink-more-collapse"
                    onClick={handleCollapse}
                    className="gs-mob-more-item"
                  >
                    <StudioIcon
                      name="panel-right-close"
                      size="sm"
                      strokeWidth={1.6}
                    />
                    <span className="min-w-0 flex-1 truncate">
                      收起（保留查看栈）
                    </span>
                  </button>
                  {stack.depth > 1 ? (
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="mobile-hyperlink-more-close-others"
                      onClick={handleCloseOthers}
                      className="gs-mob-more-item"
                    >
                      <StudioIcon name="layers" size="sm" strokeWidth={1.6} />
                      <span className="min-w-0 flex-1 truncate">
                        关闭其他层级
                      </span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="mobile-hyperlink-more-close-all"
                    onClick={handleCloseAll}
                    className="gs-mob-more-item text-[var(--destructive,var(--gs-danger))]"
                  >
                    <StudioIcon name="trash" size="sm" strokeWidth={1.6} />
                    <span className="min-w-0 flex-1 truncate">关闭全部</span>
                  </button>
                </div>
              ) : null}
            </div>

            <button
              type="button"
              data-testid="mobile-hyperlink-sheet-close-all"
              aria-label="关闭全部"
              title="关闭全部"
              onClick={() => {
                void triggerHapticFeedback("light");
                handleCloseAll();
              }}
              className="gs-mob-icon-btn !h-[44px] !w-[44px] shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))]"
            >
              <StudioIcon name="close" size="sm" strokeWidth={1.5} />
            </button>
          </div>
        </div>
      </header>

      {(stackMenuOpen || moreMenuOpen) ? (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-[58]"
          onClick={() => {
            setStackMenuOpen(false);
            setMoreMenuOpen(false);
          }}
        />
      ) : null}

      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))] pb-safe-flush">
        {stack.depth === 0 ? (
          <Suspense
            fallback={
              <div className="flex flex-1 items-center justify-center p-6 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                正在加载…
              </div>
            }
          >
            <LazyRightDockEmptyState
              projectId={scopeInfo.projectId ?? null}
              projectName={scopeInfo.project?.name ?? null}
              onOpenPane={handleOpenPane}
            />
          </Suspense>
        ) : null}

        {keepAliveTabs.map((tab) => {
          const def = defsByKind.get(tab.kind);
          if (!def) return null;
          const isCurrent = tab.id === activeTab?.id;
          return (
            <div
              key={tab.id}
              data-right-dock-pane={tab.kind}
              data-keep-alive="true"
              aria-hidden={!isCurrent}
              className={
                isCurrent
                  ? tab.kind === "member_profile"
                    ? "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
                    : "flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overflow-x-hidden"
                  : "hidden"
              }
            >
              <MobileHyperlinkPaneSlot
                tab={tab}
                def={def}
                isActive={isCurrent && isOpen}
                refreshNonce={refreshNonces[tab.id] ?? 0}
                openPane={handleOpenPane}
                onUpdateTab={handleUpdateTab}
                onCloseTab={handleCloseTab}
                closeDock={handleCollapse}
              />
            </div>
          );
        })}

        {activeTab && !activeIsKeepAlive ? (
          <div
            key={activeTab.id}
            data-right-dock-pane={activeTab.kind}
            className={
              activeTab.kind === "member_profile"
                ? "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
                : "flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overflow-x-hidden"
            }
          >
            {activeDef ? (
              <MobileHyperlinkPaneSlot
                tab={activeTab}
                def={activeDef}
                isActive={true}
                refreshNonce={refreshNonces[activeTab.id] ?? 0}
                openPane={handleOpenPane}
                onUpdateTab={handleUpdateTab}
                onCloseTab={handleCloseTab}
                closeDock={handleCollapse}
              />
            ) : knowledgePayload?.path ? (
              <div
                data-testid="mobile-knowledge-doc-fallback"
                className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center"
              >
                <StudioIcon
                  name="book-open"
                  size="lg"
                  className="text-[var(--muted-foreground,var(--gs-text-muted))]"
                />
                <div className="space-y-1">
                  <div className="text-[14px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
                    {knowledgePayload.title || knowledgePayload.path}
                  </div>
                  <div className="text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))] break-all">
                    {knowledgePayload.path}
                  </div>
                </div>
                {studio && knowledgePayload.projectId ? (
                  <button
                    type="button"
                    data-testid="mobile-knowledge-doc-open-wiki"
                    data-variant="primary"
                    onClick={() => {
                      studio.openKnowledgeDoc(
                        knowledgePayload.path!,
                        knowledgePayload.projectId,
                        { navigationMode: "peer", target: "center" },
                      );
                      handleCloseTab(activeTab.id);
                    }}
                    className="inline-flex h-8 items-center gap-1.5 rounded-[7px] bg-[var(--primary,var(--gs-accent))] px-3 text-[12px] font-medium text-[var(--primary-foreground,var(--gs-accent-fg))]"
                  >
                    <StudioIcon name="arrow-up-right" size="xs" strokeWidth={1.6} />
                    <span>在 Wiki 打开</span>
                  </button>
                ) : null}
              </div>
            ) : (
              <div className="flex flex-1 items-center justify-center p-6 text-center text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                未找到已注册的面板类型：{activeTab.kind}
              </div>
            )}
          </div>
        ) : null}
      </div>
    </aside>
  );
}
