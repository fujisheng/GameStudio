import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { PluginErrorBoundary } from "../../lib/markdown-plugins";
import { triggerHapticFeedback, isWindowsElectronRuntime } from "../../lib/runtime";
import { formatModKey } from "../../lib/platform-shortcuts";
import { MOTION_DURATIONS, useAnimatedPresence } from "../../lib/motion";
import {
  defaultRightDockPaneRegistry,
  resolveRightDockTabIcon,
  resolveRightDockTabShortTitle,
  resolveRightDockTabTitle,
  useRightDockPanes,
  type OpenRightDockPaneInput,
  type RightDockPaneDefinition,
  type RightDockPaneRenderContext,
  type RightDockTab,
} from "../../lib/right-dock";
import {
  clampRightPanelWidth,
  DEFAULT_RIGHT_PANEL_WIDTH,
  MIN_RIGHT_PANEL_WIDTH,
  useStudio,
} from "../../lib/store";
import {
  defaultStudioToolPluginRegistry,
  resolveActiveRightDockUtilities,
  usePluginUtilityBadges,
  useStudioToolPlugins,
} from "../../lib/plugins";
import { useOptionalWorkspaceV3 } from "../../lib/v3/workspace-context";
import { StudioIcon } from "../icons";
import { IconActionButton } from "../ui/IconActionButton";
import { Menu, type MenuItem } from "../ui/Menu";
import { PanelResizeHandle } from "../ui/PanelResizeHandle";
import { resolveActiveScopeProject } from "./GamePreviewRightDockPane";
import {
  RIGHT_DOCK_OPEN_MAIN_EVENT,
  RightDockShellBridgeProvider,
  useRightDockShellRegistry,
  type RightDockOpenMainEventDetail,
} from "./RightDockShellBridge";

const LazyRightDockEmptyState = lazy(() =>
  import("../v3/dock/RightDockEmptyState").then((m) => ({
    default: m.RightDockEmptyState,
  })),
);

const LazyMobileWorkItemPage = lazy(() =>
  import("../v3/mobile/MobileWorkItemPage").then((m) => ({
    default: m.MobileWorkItemPage,
  })),
);

const MOBILE_FULLSCREEN_PANE_KINDS = new Set([
  "game_preview",
  "browser",
  "image_viewer",
  "file_diff",
  "worker_session",
  "trace",
  "creative_plan",
  "connectors",
]);

/**
 * Slim fixed desktop utility rail driven by active plugin `rightDockUtility`
 * contributions plus the built-in 连接器 (connectors) utility.
 */
export function RightDockUtilityRail() {
  const isWindowsElectron = isWindowsElectronRuntime();
  const v3 = useOptionalWorkspaceV3();
  const {
    projects,
    selectedProjectId,
    activeTab,
    rightDockOpen,
    activeRightDockTab,
    studioPlugins,
    openRightDockPane,
    toggleExecutionDrawer,
    closeRightDock,
  } = useStudio();
  useStudioToolPlugins(defaultStudioToolPluginRegistry);
  const utilityBadges = usePluginUtilityBadges();

  const activeUtilities = useMemo(
    () =>
      resolveActiveRightDockUtilities(
        defaultStudioToolPluginRegistry,
        studioPlugins,
      ),
    [studioPlugins],
  );
  const previewActive =
    rightDockOpen && activeRightDockTab?.kind === "game_preview";
  const needsYouActive =
    rightDockOpen && activeRightDockTab?.kind === "needs_you_queue";
  const filesActive =
    rightDockOpen && activeRightDockTab?.kind === "project_overview";
  const traceActive =
    rightDockOpen && activeRightDockTab?.kind === "trace";
  const connectorsActive =
    rightDockOpen && activeRightDockTab?.kind === "connectors";
  const inGlobalView =
    activeTab === "global_board" ||
    activeTab === "global_home" ||
    activeTab === "global_chat";
  const needsYouCount = v3?.needsYouCount ?? 0;

  const handleTogglePreview = () => {
    if (previewActive) {
      closeRightDock();
      return;
    }
    const scope = resolveActiveScopeProject({
      projects,
      selectedProjectId,
      activeTab,
    });
    openRightDockPane({
      kind: "game_preview",
      singletonKey: "game_preview",
      title: scope.project ? `预览 · ${scope.project.name}` : "游戏预览",
      payload: { projectId: scope.projectId, mode: null },
    });
  };

  const handleToggleUtility = (kind: string, singletonKey: string) => {
    const isActive = rightDockOpen && activeRightDockTab?.kind === kind;
    if (isActive) {
      closeRightDock();
      return;
    }
    openRightDockPane({
      kind,
      singletonKey,
      payload: {},
    });
  };

  return (
    <aside
      data-testid="right-dock-utility-rail"
      aria-label="右侧常驻工具栏"
      className={`gs-v3-utility-rail hidden lg:flex w-10 shrink-0 flex-col items-center gap-1.5 ${
        isWindowsElectron ? "pt-1" : "pt-2"
      } pb-2`}
    >
      <button
        type="button"
        data-testid="right-dock-rail-needs-you"
        aria-label="待我拍板"
        aria-pressed={needsYouActive}
        data-active={needsYouActive ? "true" : "false"}
        title={needsYouCount > 0 ? `待我拍板（${needsYouCount}）` : "待我拍板"}
        onClick={() => handleToggleUtility("needs_you_queue", "needs_you_queue")}
        className={`gs-icon-btn relative inline-flex h-8 w-8 items-center justify-center rounded-md border border-transparent transition ${
          needsYouActive
            ? "bg-[var(--gs-sidebar-active)] text-[var(--gs-text-strong)]"
            : "text-[var(--gs-text-muted)] hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text-strong)]"
        }`}
      >
        <StudioIcon
          name="inbox"
          size="md"
          weight={needsYouActive ? "bold" : "regular"}
        />
        {needsYouCount > 0 ? (
          <span
            data-testid="right-dock-rail-badge-needs-you"
            aria-label={`${needsYouCount} 项待拍板`}
            className="pointer-events-none absolute top-1 right-1 h-2 w-2 rounded-full bg-[var(--gs-warning)]"
          />
        ) : null}
      </button>

      {activeUtilities.map(({ plugin, utility }) => {
        const isActive =
          rightDockOpen && activeRightDockTab?.kind === utility.paneKind;
        const badge = utilityBadges[plugin.id];
        return (
          <button
            key={utility.id}
            type="button"
            data-testid={utility.testId}
            aria-label={utility.label}
            aria-pressed={isActive}
            data-active={isActive ? "true" : "false"}
            title={badge?.label ? `${utility.label} · ${badge.label}` : utility.label}
            onClick={() =>
              handleToggleUtility(
                utility.paneKind,
                utility.singletonKey ?? utility.id,
              )
            }
            className={`gs-icon-btn relative inline-flex h-8 w-8 items-center justify-center rounded-md border border-transparent transition ${
              isActive
                ? "bg-[var(--gs-sidebar-active)] text-[var(--gs-text-strong)]"
                : "text-[var(--gs-text-muted)] hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text-strong)]"
            }`}
          >
            <StudioIcon
              name={utility.icon}
              size="md"
              weight={isActive ? "bold" : "regular"}
            />
            {badge && badge.count > 0 && (
              <span
                data-testid={`right-dock-rail-badge-${utility.id}`}
                data-badge-count={String(badge.count)}
                aria-label={badge.label ?? `${badge.count} 项待处理`}
                className="pointer-events-none absolute top-1 right-1 h-2 w-2 rounded-full bg-[var(--gs-warning)]"
              />
            )}
          </button>
        );
      })}

      <button
        type="button"
        data-testid="right-dock-rail-preview"
        aria-label="预览"
        aria-pressed={previewActive}
        data-active={previewActive ? "true" : "false"}
        title="预览"
        onClick={handleTogglePreview}
        className={`gs-icon-btn inline-flex h-8 w-8 items-center justify-center rounded-md border border-transparent transition ${
          previewActive
            ? "bg-[var(--gs-sidebar-active)] text-[var(--gs-text-strong)]"
            : "text-[var(--gs-text-muted)] hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text-strong)]"
        }`}
      >
        <StudioIcon
          name="gamepad"
          size="md"
          weight={previewActive ? "bold" : "regular"}
        />
      </button>

      <button
        type="button"
        data-testid="right-dock-rail-files"
        aria-label="文件与概览"
        aria-pressed={filesActive}
        data-active={filesActive ? "true" : "false"}
        title="文件与概览"
        onClick={() => handleToggleUtility("project_overview", "overview:current")}
        className={`gs-icon-btn inline-flex h-8 w-8 items-center justify-center rounded-md border border-transparent transition ${
          filesActive
            ? "bg-[var(--gs-sidebar-active)] text-[var(--gs-text-strong)]"
            : "text-[var(--gs-text-muted)] hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text-strong)]"
        }`}
      >
        <StudioIcon
          name="file-text"
          size="md"
          weight={filesActive ? "bold" : "regular"}
        />
      </button>

      <button
        type="button"
        data-testid="right-dock-rail-trace"
        aria-label="协作轨迹"
        aria-pressed={traceActive}
        data-active={traceActive ? "true" : "false"}
        title="协作轨迹"
        onClick={() => handleToggleUtility("trace", "trace:latest")}
        className={`gs-icon-btn inline-flex h-8 w-8 items-center justify-center rounded-md border border-transparent transition ${
          traceActive
            ? "bg-[var(--gs-sidebar-active)] text-[var(--gs-text-strong)]"
            : "text-[var(--gs-text-muted)] hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text-strong)]"
        }`}
      >
        <StudioIcon
          name="network"
          size="md"
          weight={traceActive ? "bold" : "regular"}
        />
      </button>

      <button
        type="button"
        data-testid="right-dock-rail-connectors"
        aria-label="连接器"
        aria-pressed={connectorsActive}
        data-active={connectorsActive ? "true" : "false"}
        title="连接器"
        onClick={() => handleToggleUtility("connectors", "connectors")}
        className={`gs-icon-btn inline-flex h-8 w-8 items-center justify-center rounded-md border border-transparent transition ${
          connectorsActive
            ? "bg-[var(--gs-sidebar-active)] text-[var(--gs-text-strong)]"
            : "text-[var(--gs-text-muted)] hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text-strong)]"
        }`}
      >
        <StudioIcon
          name="link"
          size="md"
          weight={connectorsActive ? "bold" : "regular"}
        />
      </button>

      <button
        type="button"
        data-testid="open-execution-drawer-button"
        aria-label={rightDockOpen ? "收起右侧详情栏" : "展开右侧详情栏"}
        aria-expanded={rightDockOpen}
        aria-controls="execution-inspector-drawer"
        title={
          rightDockOpen
            ? `收起右侧详情栏 (${formatModKey(".")} / Esc)`
            : inGlobalView
              ? `展开全工作室执行队列 (${formatModKey(".")})`
              : `展开右侧详情栏 (${formatModKey(".")})`
        }
        onClick={() =>
          toggleExecutionDrawer(
            undefined,
            inGlobalView ? "global_queue" : "project",
          )
        }
        className={`gs-icon-btn mt-auto inline-flex h-8 w-8 items-center justify-center rounded-md border border-transparent transition ${
          rightDockOpen
            ? "bg-[var(--gs-sidebar-active)] text-[var(--gs-text-strong)]"
            : "text-[var(--gs-text-muted)] hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text-strong)]"
        }`}
      >
        <StudioIcon
          name={rightDockOpen ? "panel-right-close" : "panel-right-open"}
          size="md"
          weight={rightDockOpen ? "bold" : "regular"}
        />
      </button>
    </aside>
  );
}

function RightDockPaneSlot({
  tab,
  def,
  isActive,
  wide,
  isMobileViewport,
  openRightDockPane,
  updateRightDockTab,
  closeRightDockTab,
  closeRightDock,
  toggleRightDockWide,
}: {
  tab: RightDockTab;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  def: RightDockPaneDefinition<any>;
  isActive: boolean;
  wide: boolean;
  isMobileViewport: boolean;
  openRightDockPane: <TNext = Record<string, unknown>>(
    input: OpenRightDockPaneInput<TNext>,
  ) => string;
  updateRightDockTab: (
    tabId: string,
    patch: { title?: string; payloadPatch?: Record<string, unknown> },
  ) => void;
  closeRightDockTab: (tabId: string) => void;
  closeRightDock: () => void;
  toggleRightDockWide: () => void;
}) {
  const updateTab = useCallback(
    (patch: { title?: string; payloadPatch?: Record<string, unknown> }) => {
      updateRightDockTab(tab.id, patch);
    },
    [tab.id, updateRightDockTab],
  );
  const closeTab = useCallback(() => {
    closeRightDockTab(tab.id);
  }, [tab.id, closeRightDockTab]);

  const ctx = useMemo<RightDockPaneRenderContext<Record<string, unknown>>>(
    () => ({
      tab,
      payload: tab.payload,
      active: isActive,
      wide,
      isMobileViewport,
      openPane: openRightDockPane,
      updateTab,
      closeTab,
      closeDock: closeRightDock,
      toggleWide: toggleRightDockWide,
    }),
    [
      tab,
      isActive,
      wide,
      isMobileViewport,
      openRightDockPane,
      updateTab,
      closeTab,
      closeRightDock,
      toggleRightDockWide,
    ],
  );

  return (
    <PluginErrorBoundary
      pluginId={`right-dock:${def.kind}`}
      pluginName={def.defaultTitle}
    >
      <Suspense
        fallback={
          <div className="flex-1 min-h-0 p-4 text-xs gs-text-muted" aria-busy="true">
            正在加载 {def.defaultTitle}…
          </div>
        }
      >
        {def.render(ctx)}
      </Suspense>
    </PluginErrorBoundary>
  );
}

/**
 * Browser-like multi-tab adaptive right dock host.
 *
 * Non-overlay flex panel on desktop (CONSTRAINTS §1: 340..680px, default 420px,
 * main canvas >= 340px). Renders any pane kind registered in
 * `defaultRightDockPaneRegistry`. Panes marked `keepAlive: true` (such as
 * `browser`) remain mounted (hidden via CSS) when switching tabs so active
 * sessions and WebSockets stay alive.
 */
export interface RightDockHostProps {
  inShellCard?: boolean;
}

export function RightDockHost({ inShellCard = false }: RightDockHostProps = {}) {
  return (
    <RightDockShellBridgeProvider>
      <RightDockHostInner inShellCard={inShellCard} />
    </RightDockShellBridgeProvider>
  );
}

function RightDockHostInner({ inShellCard = false }: RightDockHostProps = {}) {
  const isWindowsElectron = isWindowsElectronRuntime();
  const shellRegistry = useRightDockShellRegistry();
  const v3 = useOptionalWorkspaceV3();
  const {
    projects,
    selectedProjectId,
    activeTab,
    rightDockOpen,
    rightDockTabs,
    activeRightDockTabId,
    activeRightDockTab,
    rightDockWide,
    executionDrawerOpen,
    closeExecutionDrawer,
    openRightDockPane,
    activateRightDockTab,
    closeRightDockTab,
    closeAllRightDockTabs,
    openRightDock,
    closeRightDock,
    toggleRightDockWide,
    updateRightDockTab,
    effectiveRightPanelWidth,
    rightPanelMaxAllowed,
    setRightPanelWidth,
    resetRightPanelWidth,
    openProjectView,
    openTaskReport,
    openKnowledgeDoc,
    openWorkerLiveSession,
    openSettings,
    setActiveTab,
  } = useStudio();
  const registeredPanes = useRightDockPanes(defaultRightDockPaneRegistry);
  useStudioToolPlugins(defaultStudioToolPluginRegistry);

  const resolvedOpen = rightDockOpen ?? executionDrawerOpen ?? false;
  const resolvedTabs: RightDockTab[] = useMemo(
    () =>
      Array.isArray(rightDockTabs)
        ? rightDockTabs
        : resolvedOpen
          ? [
              {
                id: "rdtab-fallback-overview",
                kind: "project_overview",
                singletonKey: "overview:current",
                payload: {},
                openedAt: 0,
              },
            ]
          : [],
    [resolvedOpen, rightDockTabs],
  );
  const handleCloseDock = useMemo(
    () => closeRightDock ?? closeExecutionDrawer ?? (() => {}),
    [closeExecutionDrawer, closeRightDock],
  );
  const handleOpenPane = useMemo(
    () => openRightDockPane ?? (() => ""),
    [openRightDockPane],
  );
  const handleActivateTab = useMemo(
    () => activateRightDockTab ?? (() => {}),
    [activateRightDockTab],
  );
  const handleCloseTab = useMemo(
    () => closeRightDockTab ?? (() => {}),
    [closeRightDockTab],
  );
  const handleCloseAllTabs = useMemo(
    () => closeAllRightDockTabs ?? (() => {}),
    [closeAllRightDockTabs],
  );
  const handleToggleWide = useMemo(
    () => toggleRightDockWide ?? (() => {}),
    [toggleRightDockWide],
  );
  const handleUpdateTab = useMemo(
    () => updateRightDockTab ?? (() => {}),
    [updateRightDockTab],
  );
  const resolvedPanelWidth = effectiveRightPanelWidth ?? DEFAULT_RIGHT_PANEL_WIDTH;
  const resolvedMaxAllowed = rightPanelMaxAllowed ?? 680;

  const [isResizing, setIsResizing] = useState(false);
  const [overflowMenuOpen, setOverflowMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const overflowWrapRef = useRef<HTMLDivElement | null>(null);
  const moreBtnRef = useRef<HTMLButtonElement | null>(null);
  const tabListRef = useRef<HTMLDivElement | null>(null);
  const [tabListWidth, setTabListWidth] = useState(0);
  const [sheetDragY, setSheetDragY] = useState(0);
  const sheetTouchStartYRef = useRef<number | null>(null);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth < 1024 : false,
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleOpenMain = (ev: Event) => {
      const detail = (ev as CustomEvent<RightDockOpenMainEventDetail>).detail;
      if (!detail) return;
      const pid =
        detail.projectId?.trim() ||
        (selectedProjectId && selectedProjectId !== "all" ? selectedProjectId : projects[0]?.id) ||
        null;
      switch (detail.target) {
        case "board":
          if (pid && v3?.enterProjectBoard) {
            v3.enterProjectBoard(pid, {
              view: detail.boardView ?? "kanban",
              navigationMode: "drill",
            });
          } else if (pid) {
            openProjectView?.(pid, "board", { navigationMode: "drill" });
          }
          break;
        case "reports":
          openTaskReport?.(detail.taskId ?? null, pid ?? undefined, {
            navigationMode: "drill",
            target: "center",
          });
          break;
        case "knowledge":
          if (detail.path) {
            openKnowledgeDoc?.(detail.path, pid ?? undefined, {
              navigationMode: "drill",
              target: "center",
            });
          }
          break;
        case "worker_session":
          if (detail.jobId) {
            openWorkerLiveSession?.(detail.jobId, {
              projectId: pid ?? undefined,
              target: "center",
            });
          }
          break;
        case "comm_member":
          if (pid && v3?.enterProjectComm) {
            v3.enterProjectComm(pid, { navigationMode: "drill" });
          } else if (pid) {
            openProjectView?.(pid, "comm", { navigationMode: "drill" });
          }
          break;
        case "comm_thread":
          if (pid && v3?.enterProjectComm) {
            v3.enterProjectComm(pid, { navigationMode: "drill" });
          } else if (pid) {
            openProjectView?.(pid, "comm", { navigationMode: "drill" });
          }
          break;
        case "team":
          if (pid) {
            if (detail.teamSection && v3?.setProjectTeamSection) {
              v3.setProjectTeamSection(pid, detail.teamSection as never);
            }
            openProjectView?.(pid, "team", { navigationMode: "drill" });
          }
          break;
        case "preview":
          if (pid) {
            openProjectView?.(pid, "preview", { navigationMode: "peer" });
          }
          break;
        case "skills":
          if (pid) {
            openProjectView?.(pid, "skills", { navigationMode: "peer" });
          } else {
            setActiveTab?.("capabilities", { navigationMode: "drill" });
          }
          break;
        case "settings":
          openSettings?.((detail.settingsSection as never) ?? "general", detail.settingsAnchor ?? null);
          break;
        case "triage":
          setActiveTab?.("triage", { navigationMode: "peer" });
          break;
        case "global_board":
          setActiveTab?.("global_board", { navigationMode: "peer" });
          break;
        case "studio":
          setActiveTab?.("studio", { navigationMode: "drill" });
          break;
        case "external_url":
          if (detail.url) {
            window.open(detail.url, "_blank", "noopener,noreferrer");
          }
          break;
      }
    };
    window.addEventListener(RIGHT_DOCK_OPEN_MAIN_EVENT, handleOpenMain);
    return () => window.removeEventListener(RIGHT_DOCK_OPEN_MAIN_EVENT, handleOpenMain);
  }, [
    openKnowledgeDoc,
    openProjectView,
    openSettings,
    openTaskReport,
    openWorkerLiveSession,
    projects,
    selectedProjectId,
    setActiveTab,
    v3,
  ]);

  useEffect(() => {
    const el = tabListRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const next = Math.round(entries[0]?.contentRect?.width ?? 0);
      setTabListWidth(next);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [resolvedOpen]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncViewport = () => setIsMobileViewport(window.innerWidth < 1024);
    syncViewport();
    window.addEventListener("resize", syncViewport);
    return () => window.removeEventListener("resize", syncViewport);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleOpenEmpty = () => {
      handleCloseAllTabs();
      openRightDock?.();
    };
    window.addEventListener("gs:v3-open-empty-dock", handleOpenEmpty);
    return () => window.removeEventListener("gs:v3-open-empty-dock", handleOpenEmpty);
  }, [handleCloseAllTabs, openRightDock]);

  useEffect(() => {
    if (!overflowMenuOpen) return;
    const handleMouseDown = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      if (target && overflowWrapRef.current?.contains(target)) return;
      setOverflowMenuOpen(false);
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        setOverflowMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [overflowMenuOpen]);

  const hasTabs = resolvedTabs.length > 0;
  const presence = useAnimatedPresence(
    resolvedOpen,
    MOTION_DURATIONS.panel,
  );

  const defsByKind = useMemo(() => {
    const map = new Map<string, (typeof registeredPanes)[number]>();
    for (const def of registeredPanes) {
      map.set(def.kind, def);
    }
    return map;
  }, [registeredPanes]);

  const effectiveTab: RightDockTab | null =
    activeRightDockTab ?? resolvedTabs[resolvedTabs.length - 1] ?? null;
  const activeDef = effectiveTab ? defsByKind.get(effectiveTab.kind) : undefined;

  const panelWidth = rightDockWide
    ? Math.max(MIN_RIGHT_PANEL_WIDTH, resolvedMaxAllowed)
    : resolvedPanelWidth;

  const buildRenderContext = (
    tab: RightDockTab,
    isActive: boolean,
  ): RightDockPaneRenderContext<Record<string, unknown>> => ({
    tab,
    payload: tab.payload,
    active: isActive,
    wide: rightDockWide,
    isMobileViewport,
    openPane: <TNext = Record<string, unknown>>(
      input: OpenRightDockPaneInput<TNext>,
    ) => handleOpenPane(input),
    updateTab: (patch) => handleUpdateTab(tab.id, patch),
    closeTab: () => handleCloseTab(tab.id),
    closeDock: handleCloseDock,
    toggleWide: () => handleToggleWide(),
  });

  const maxVisibleTabs =
    tabListWidth > 0
      ? Math.max(1, Math.floor((tabListWidth - 44) / 104))
      : rightDockWide
        ? 5
        : 3;
  const { visibleTabs, overflowTabs } = useMemo(() => {
    if (resolvedTabs.length <= maxVisibleTabs) {
      return { visibleTabs: resolvedTabs, overflowTabs: [] as RightDockTab[] };
    }
    const activeId = effectiveTab?.id ?? activeRightDockTabId;
    const activeIdx = resolvedTabs.findIndex((t) => t.id === activeId);
    const chosen = resolvedTabs.slice(0, maxVisibleTabs);
    if (activeIdx >= maxVisibleTabs) {
      chosen[maxVisibleTabs - 1] = resolvedTabs[activeIdx]!;
    }
    const chosenIds = new Set(chosen.map((t) => t.id));
    return {
      visibleTabs: chosen,
      overflowTabs: resolvedTabs.filter((t) => !chosenIds.has(t.id)),
    };
  }, [activeRightDockTabId, effectiveTab?.id, maxVisibleTabs, resolvedTabs]);

  const handleCloseOtherTabs = () => {
    const keepId = effectiveTab?.id;
    if (!keepId) return;
    for (const tab of resolvedTabs) {
      if (tab.id !== keepId) {
        handleCloseTab(tab.id);
      }
    }
    setOverflowMenuOpen(false);
  };

  const scopeInfo = resolveActiveScopeProject({
    projects,
    selectedProjectId,
    activeTab,
  });

  if (!presence.mounted) {
    return null;
  }

  // Mobile (<1024): render work_item as dedicated full-screen page reusing WorkItemDetailBody (layout="page")
  if (isMobileViewport && effectiveTab?.kind === "work_item") {
    const p = effectiveTab.payload as { projectId?: string; itemId?: string };
    if (p?.projectId && p?.itemId) {
      return (
        <aside
          id="execution-inspector-drawer"
          data-testid="execution-inspector-drawer"
          data-right-dock="true"
          data-active-pane-kind="work_item"
          data-mobile-fullscreen="true"
          data-motion-state={presence.phase}
          aria-label="任务详情"
          className="fixed inset-0 z-40 flex h-dvh w-full flex-col bg-[var(--gs-bg)]"
        >
          <Suspense
            fallback={
              <div className="flex flex-1 items-center justify-center text-xs text-[var(--gs-text-muted)]">
                正在加载任务详情…
              </div>
            }
          >
            <LazyMobileWorkItemPage
              projectId={p.projectId}
              itemId={p.itemId}
              initialTitle={effectiveTab.title}
              onClose={handleCloseDock}
              onOpenTicket={(jobId) =>
                handleOpenPane({
                  kind: "worker_session",
                  payload: { projectId: p.projectId!, jobId },
                })
              }
              onOpenWorkItem={(nextItemId) =>
                handleOpenPane({
                  kind: "work_item",
                  payload: { projectId: p.projectId!, itemId: nextItemId },
                })
              }
            />
          </Suspense>
        </aside>
      );
    }
  }

  const isMobileFullscreen =
    isMobileViewport &&
    Boolean(effectiveTab && MOBILE_FULLSCREEN_PANE_KINDS.has(effectiveTab.kind));

  const inspectorScope = (() => {
    if (!effectiveTab) return "project";
    if (effectiveTab.kind === "global_queue") return "global_queue";
    const p = effectiveTab.payload as Record<string, unknown>;
    if (
      effectiveTab.kind === "task_report" ||
      effectiveTab.kind === "worker_session" ||
      effectiveTab.kind === "file_diff" ||
      effectiveTab.kind === "dag_task" ||
      (effectiveTab.kind === "trace" && typeof p.jobId === "string" && p.jobId)
    ) {
      return "task";
    }
    return "project";
  })();

  const activeCtx = effectiveTab
    ? buildRenderContext(effectiveTab, true)
    : null;
  const activeShellReg = effectiveTab ? shellRegistry[effectiveTab.id] : undefined;
  const resolvedOpenInMain =
    activeShellReg?.openInMain !== undefined
      ? activeShellReg.openInMain
      : activeDef?.resolveOpenInMain && activeCtx
        ? activeDef.resolveOpenInMain(activeCtx)
        : null;
  const resolvedRefresh =
    activeShellReg?.onRefresh !== undefined
      ? activeShellReg.onRefresh
      : activeDef?.resolveRefresh && activeCtx
        ? activeDef.resolveRefresh(activeCtx)
        : null;
  const isRefreshing = Boolean(activeShellReg?.refreshing);
  const paneOverflowItems =
    activeShellReg?.overflowItems && activeShellReg.overflowItems.length > 0
      ? activeShellReg.overflowItems
      : activeDef?.resolveOverflowMenu && activeCtx
        ? activeDef.resolveOverflowMenu(activeCtx)
        : [];
  const moreMenuItems: MenuItem[] = [
    ...paneOverflowItems.map((item) => ({
      id: `pane-${item.id}`,
      label: item.label,
      icon: item.icon,
      shortcut: item.shortcut,
      tone: item.tone,
      disabled: item.disabled,
      dividerBefore: item.dividerBefore,
      testId: item.testId,
      onSelect: item.onSelect,
    })),
    ...(activeDef?.supportsWide
      ? [
          {
            id: "dock-toggle-wide",
            label: rightDockWide ? "恢复默认宽度" : "加宽至 640px",
            icon: rightDockWide ? ("minimize" as const) : ("maximize" as const),
            dividerBefore: paneOverflowItems.length > 0,
            testId: "right-dock-wide-toggle",
            onSelect: () => handleToggleWide(),
          },
        ]
      : []),
    ...(resolvedTabs.length > 1
      ? [
          {
            id: "dock-close-others",
            label: "关闭其他标签",
            icon: "layers" as const,
            dividerBefore: paneOverflowItems.length > 0 && !activeDef?.supportsWide,
            testId: "right-dock-menu-close-others",
            onSelect: handleCloseOtherTabs,
          },
        ]
      : []),
    ...(hasTabs
      ? [
          {
            id: "dock-close-all",
            label: "关闭全部标签",
            icon: "trash" as const,
            tone: "danger" as const,
            dividerBefore: paneOverflowItems.length > 0 && !activeDef?.supportsWide && resolvedTabs.length <= 1,
            testId: "right-dock-close-all",
            onSelect: handleCloseAllTabs,
          },
        ]
      : []),
  ];

  const keepAliveTabs = resolvedTabs.filter(
    (tab) => defsByKind.get(tab.kind)?.keepAlive === true,
  );
  const activeIsKeepAlive =
    Boolean(effectiveTab) &&
    defsByKind.get(effectiveTab!.kind)?.keepAlive === true;

  return (
    <>
      <div
        data-testid="execution-drawer-backdrop"
        data-motion-state={presence.phase}
        onClick={() => {
          void triggerHapticFeedback("light");
          handleCloseDock();
        }}
        className="gs-sheet-backdrop gs-modal-scrim fixed inset-0 z-30 lg:hidden"
      />
      <aside
        id="execution-inspector-drawer"
        data-testid="execution-inspector-drawer"
        data-right-dock="true"
        data-docked="true"
        data-inspector-scope={inspectorScope}
        data-active-pane-kind={effectiveTab?.kind ?? ""}
        data-mobile-sheet="true"
        data-motion-state={presence.phase}
        data-resizing={isResizing ? "true" : "false"}
        aria-label={activeDef?.ariaLabel ?? "右侧自适应详情栏"}
        style={
          {
            "--gs-right-panel-w": `${panelWidth}px`,
            ...(sheetDragY > 0
              ? {
                  transform: `translateY(${sheetDragY}px)`,
                  transition: "none",
                }
              : {}),
          } as CSSProperties
        }
        className={`gs-execution-drawer fixed ${
          isMobileFullscreen
            ? "inset-0 z-40 h-dvh max-h-dvh rounded-none pt-safe"
            : "inset-x-0 bottom-0 z-40 h-[86dvh] max-h-[86dvh] rounded-t-[24px]"
        } flex w-full flex-col gs-surface gs-sheet pb-safe-flush lg:relative lg:inset-auto lg:z-auto ${
          inShellCard
            ? "lg:my-0 lg:mr-0 lg:h-full lg:max-h-none lg:rounded-none lg:border-l lg:border-[var(--border)] lg:bg-[var(--page-canvas)] lg:shadow-none"
            : isWindowsElectron
              ? "lg:mt-0 lg:mb-[var(--gs-shell-inset)] lg:h-[calc(100%-var(--gs-shell-inset))] lg:mr-[var(--gs-shell-inset)] lg:max-h-none lg:rounded-[var(--gs-shell-radius)] gs-desktop-dock"
              : "lg:my-[var(--gs-shell-inset)] lg:h-[calc(100%-var(--gs-shell-inset)*2)] lg:mr-[var(--gs-shell-inset)] lg:max-h-none lg:rounded-[var(--gs-shell-radius)] gs-desktop-dock"
        } lg:w-[var(--gs-right-panel-w)] lg:shrink-0 lg:pb-0`}
      >
        {resolvedOpen && (
          <PanelResizeHandle
            side="right"
            testId="right-panel-resize-handle"
            ariaLabel="调整右侧栏宽度"
            width={panelWidth}
            minWidth={MIN_RIGHT_PANEL_WIDTH}
            maxWidth={resolvedMaxAllowed}
            defaultWidth={DEFAULT_RIGHT_PANEL_WIDTH}
            onWidthChange={(nextWidth) =>
              setRightPanelWidth(clampRightPanelWidth(nextWidth))
            }
            onReset={resetRightPanelWidth}
            onResizeStart={() => setIsResizing(true)}
            onResizeEnd={() => setIsResizing(false)}
          />
        )}

        <div className="flex h-full w-full min-w-0 overflow-hidden rounded-[inherit] flex-col min-h-0">
          {/* Mobile sheet drag handle */}
          {!isMobileFullscreen && (
          <div
            data-testid="execution-drawer-sheet-handle"
            className="flex shrink-0 justify-center pt-2.5 pb-1 lg:hidden touch-none"
            onTouchStart={(e) => {
              sheetTouchStartYRef.current = e.touches[0]?.clientY ?? null;
              setSheetDragY(0);
            }}
            onTouchMove={(e) => {
              const startY = sheetTouchStartYRef.current;
              const curY = e.touches[0]?.clientY ?? null;
              if (startY !== null && curY !== null) {
                const delta = curY - startY;
                if (delta > 0) {
                  setSheetDragY(Math.min(delta, 360));
                }
              }
            }}
            onTouchEnd={(e) => {
              const startY = sheetTouchStartYRef.current;
              const endY = e.changedTouches[0]?.clientY ?? null;
              sheetTouchStartYRef.current = null;
              setSheetDragY(0);
              if (startY !== null && endY !== null && endY - startY > 72) {
                void triggerHapticFeedback("light");
                handleCloseDock();
              }
            }}
          >
            <div className="h-1 w-10 rounded-full bg-[var(--gs-border-strong)]" />
          </div>
          )}

          {/* Unified 48px single-layer shell header aligned flush with center PageHeader */}
          <div
            data-testid="right-dock-tab-bar"
            data-tauri-drag-region
            className="gs-v3-dock-header flex h-12 shrink-0 items-center justify-between gap-1.5 bg-[var(--page-canvas,var(--gs-surface))] px-2.5 border-b border-[var(--border,var(--gs-border))] overflow-hidden"
          >
            <div
              ref={tabListRef}
              role="tablist"
              aria-label="右侧栏已打开标签页"
              className="flex flex-1 min-w-0 items-center gap-1 overflow-hidden py-0.5"
            >
              {!hasTabs ? (
                <span className="truncate px-1.5 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
                  右侧查看器
                </span>
              ) : (
                <>
                  {visibleTabs.map((tab) => {
                    const def = defsByKind.get(tab.kind);
                    const isActive = tab.id === (effectiveTab?.id ?? activeRightDockTabId);
                    const fullTitle = resolveRightDockTabTitle(tab, def);
                    const shortTitle = resolveRightDockTabShortTitle(tab, def);
                    const tabIcon = resolveRightDockTabIcon(tab, def);
                    return (
                      <div
                        key={tab.id}
                        data-testid={`right-dock-tab-${tab.id}`}
                        data-pane-kind={tab.kind}
                        data-active={isActive ? "true" : "false"}
                        data-tauri-drag-region="false"
                        className={`group inline-flex h-7 min-w-[84px] max-w-[148px] shrink-0 items-center gap-1 rounded-[6px] pl-2 pr-1 text-[12px] leading-4 transition ${
                          isActive
                            ? "bg-[var(--surface,var(--gs-surface-elevated))] gs-ring-hairline text-[var(--foreground,var(--gs-text-strong))] font-medium"
                            : "bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-accent-soft))] hover:text-[var(--foreground,var(--gs-text))]"
                        }`}
                      >
                        <button
                          type="button"
                          role="tab"
                          aria-selected={isActive}
                          aria-label={fullTitle}
                          title={fullTitle}
                          onClick={() => handleActivateTab(tab.id)}
                          onAuxClick={(e) => {
                            if (e.button === 1) {
                              e.preventDefault();
                              handleCloseTab(tab.id);
                            }
                          }}
                          className="inline-flex min-w-0 flex-1 items-center gap-1.5 text-left"
                        >
                          <StudioIcon
                            name={tabIcon}
                            size="sm"
                            strokeWidth={1.6}
                            weight={isActive ? "bold" : "regular"}
                            tone={isActive ? "primary" : "muted"}
                            className="shrink-0"
                          />
                          <span className="truncate">{shortTitle}</span>
                        </button>
                        <button
                          type="button"
                          data-testid={`right-dock-tab-close-${tab.id}`}
                          aria-label={`关闭标签页 ${fullTitle}`}
                          title="关闭标签页"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleCloseTab(tab.id);
                          }}
                          className="inline-flex h-4 w-0 shrink-0 items-center justify-center overflow-hidden rounded-[4px] border border-transparent text-[var(--muted-foreground,var(--gs-text-muted))] opacity-0 pointer-events-none transition-all group-hover:w-4 group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:w-4 group-focus-within:opacity-100 group-focus-within:pointer-events-auto hover:bg-[var(--surface-hover,var(--gs-accent-soft))] hover:text-[var(--foreground,var(--gs-text))]"
                        >
                          <StudioIcon name="close" size="xs" strokeWidth={1.6} />
                        </button>
                      </div>
                    );
                  })}

                  {overflowTabs.length > 0 && (
                    <div ref={overflowWrapRef} className="relative shrink-0">
                      <button
                        type="button"
                        data-testid="right-dock-tab-overflow-trigger"
                        aria-haspopup="menu"
                        aria-expanded={overflowMenuOpen}
                        title={`展开其余 ${overflowTabs.length} 个标签`}
                        onClick={() => setOverflowMenuOpen((prev) => !prev)}
                        className="gs-v3-dock-tab-overflow inline-flex h-6 items-center justify-center gap-0.5 rounded-[6px] px-1.5 font-mono text-[11px] font-medium tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
                      >
                        <span>+{overflowTabs.length}</span>
                      </button>
                      {overflowMenuOpen && (
                        <div
                          role="menu"
                          data-testid="right-dock-tab-overflow-menu"
                          data-gs-overlay="true"
                          className="gs-select-popover fixed z-[80] mt-1 w-[220px] rounded-[10px] gs-ring-hairline-menu bg-[var(--surface-raised,var(--gs-surface-elevated))] p-1 text-[12px]"
                          style={{
                            top:
                              (overflowWrapRef.current?.getBoundingClientRect().bottom ?? 72) + 4,
                            right: Math.max(
                              12,
                              (typeof window !== "undefined" ? window.innerWidth : 1440) -
                                (overflowWrapRef.current?.getBoundingClientRect().right ?? 1380),
                            ),
                            boxShadow: "var(--gs-shadow-floating)",
                          }}
                        >
                          <div className="max-h-[220px] overflow-y-auto gs-scroll-pane space-y-0.5">
                            {overflowTabs.map((tab) => {
                              const def = defsByKind.get(tab.kind);
                              const fullTitle = resolveRightDockTabTitle(tab, def);
                              const tabIcon = resolveRightDockTabIcon(tab, def);
                              return (
                                <div
                                  key={tab.id}
                                  className="flex items-center gap-1 rounded-md hover:bg-[var(--surface-hover,var(--gs-surface-hover))] pr-1"
                                >
                                  <button
                                    type="button"
                                    role="menuitem"
                                    data-testid={`right-dock-overflow-item-${tab.id}`}
                                    onClick={() => {
                                      handleActivateTab(tab.id);
                                      setOverflowMenuOpen(false);
                                    }}
                                    className="flex min-w-0 flex-1 items-center gap-1.5 px-2 py-1.5 text-left text-[12px] text-[var(--foreground,var(--gs-text))]"
                                  >
                                    <StudioIcon
                                      name={tabIcon}
                                      size="sm"
                                      strokeWidth={1.6}
                                      tone="muted"
                                      className="shrink-0"
                                    />
                                    <span className="truncate">{fullTitle}</span>
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={`关闭 ${fullTitle}`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleCloseTab(tab.id);
                                    }}
                                    className="gs-icon-btn inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--muted-foreground,var(--gs-text-muted))] hover:text-[var(--foreground,var(--gs-text))]"
                                  >
                                    <StudioIcon name="close" size="xs" />
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                          <div className="my-1 border-t border-[var(--border,var(--gs-border))]" />
                          <button
                            type="button"
                            role="menuitem"
                            data-testid="right-dock-close-others"
                            onClick={handleCloseOtherTabs}
                            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12px] text-[var(--foreground,var(--gs-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                          >
                            <StudioIcon name="layers" size="xs" tone="muted" />
                            <span>关闭其他标签</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            data-testid="right-dock-overflow-close-all"
                            onClick={() => {
                              setOverflowMenuOpen(false);
                              handleCloseAllTabs();
                            }}
                            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12px] text-[var(--destructive,var(--gs-danger))] hover:bg-[var(--destructive-soft,var(--gs-danger-soft))]"
                          >
                            <StudioIcon name="trash" size="xs" />
                            <span>全部关闭</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>

            <div
              data-tauri-drag-region="false"
              className="flex shrink-0 items-center gap-0.5 pl-1"
            >
              {hasTabs && resolvedOpenInMain ? (
                <IconActionButton
                  icon="external-link"
                  label={resolvedOpenInMain.label}
                  disabled={resolvedOpenInMain.disabled}
                  testId="right-dock-open-in-main"
                  onClick={() => resolvedOpenInMain.onClick()}
                />
              ) : null}
              {hasTabs && resolvedRefresh ? (
                <IconActionButton
                  icon="refresh"
                  label="刷新"
                  loading={isRefreshing}
                  testId="right-dock-refresh"
                  onClick={() => void resolvedRefresh()}
                />
              ) : null}
              {hasTabs && moreMenuItems.length > 0 ? (
                <>
                  <IconActionButton
                    ref={moreBtnRef}
                    icon="more-horizontal"
                    label="更多"
                    active={moreMenuOpen}
                    testId="right-dock-more-menu-trigger"
                    aria-haspopup="menu"
                    aria-expanded={moreMenuOpen}
                    onClick={() => setMoreMenuOpen((prev) => !prev)}
                  />
                  <Menu
                    open={moreMenuOpen}
                    items={moreMenuItems}
                    anchorRef={moreBtnRef}
                    align="end"
                    ariaLabel="右侧栏更多操作"
                    testId="right-dock-more-menu"
                    onClose={() => setMoreMenuOpen(false)}
                    ignoreOutsideRefs={[moreBtnRef]}
                  />
                </>
              ) : null}
              <IconActionButton
                icon="close"
                label="关闭右侧栏"
                shortcut="Esc"
                testId={hasTabs ? "right-dock-close-btn" : "right-dock-empty-close"}
                onClick={() => {
                  void triggerHapticFeedback("light");
                  handleCloseDock();
                }}
              />
            </div>
          </div>

          {/* Pane content stage */}
          <div
            className={`relative flex flex-1 min-h-0 min-w-0 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))] ${
              isResizing ? "pointer-events-none select-none" : ""
            }`}
          >
            {/* Empty state quick-open launcher */}
            {!hasTabs && (
              <Suspense fallback={null}>
                <LazyRightDockEmptyState
                  projectId={scopeInfo.projectId ?? null}
                  projectName={scopeInfo.project?.name ?? null}
                  onOpenPane={handleOpenPane}
                />
              </Suspense>
            )}

            {/* Keep-alive panes stay mounted across tab switches */}
            {keepAliveTabs.map((tab) => {
              const def = defsByKind.get(tab.kind);
              if (!def) return null;
              const isActive = tab.id === effectiveTab?.id;
              return (
                <div
                  key={tab.id}
                  data-right-dock-pane={tab.kind}
                  data-keep-alive="true"
                  aria-hidden={!isActive}
                  className={
                    isActive
                      ? "flex flex-1 min-h-0 min-w-0 flex-col overflow-hidden"
                      : "hidden"
                  }
                >
                  <RightDockPaneSlot
                    tab={tab}
                    def={def}
                    isActive={isActive && resolvedOpen}
                    wide={rightDockWide}
                    isMobileViewport={isMobileViewport}
                    openRightDockPane={handleOpenPane}
                    updateRightDockTab={handleUpdateTab}
                    closeRightDockTab={handleCloseTab}
                    closeRightDock={handleCloseDock}
                    toggleRightDockWide={handleToggleWide}
                  />
                </div>
              );
            })}

            {/* Active non-keep-alive pane */}
            {effectiveTab && !activeIsKeepAlive && (
              <div
                key={effectiveTab.id}
                data-right-dock-pane={effectiveTab.kind}
                className="flex flex-1 min-h-0 min-w-0 flex-col overflow-hidden"
              >
                {activeDef ? (
                  <RightDockPaneSlot
                    tab={effectiveTab}
                    def={activeDef}
                    isActive={true}
                    wide={rightDockWide}
                    isMobileViewport={isMobileViewport}
                    openRightDockPane={handleOpenPane}
                    updateRightDockTab={handleUpdateTab}
                    closeRightDockTab={handleCloseTab}
                    closeRightDock={handleCloseDock}
                    toggleRightDockWide={handleToggleWide}
                  />
                ) : (
                  <div className="flex flex-1 items-center justify-center p-6 text-center text-xs gs-text-muted">
                    未找到已注册的右侧栏面板类型：{effectiveTab.kind}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </aside>
    </>
  );
}
