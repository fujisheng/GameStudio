import {
  Suspense,
  lazy,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { formatRightDockShortcut } from "../../lib/platform-shortcuts";
import { triggerHapticFeedback, isWindowsElectronRuntime } from "../../lib/runtime";
import { MOTION_DURATIONS, useAnimatedPresence } from "../../lib/motion";
import {
  defaultRightDockPaneRegistry,
  resolveRightDockTabIcon,
  resolveRightDockTabShortTitle,
  resolveRightDockTabTitle,
  type RightDockTab,
} from "../../lib/right-dock";
import {
  RightDockPaneSlot,
  useRightDockHostController,
  useRightDockOpenMainListener,
  type RightDockOpenMainRouterDeps,
} from "../../lib/right-dock/use-right-dock-host";
import {
  clampRightPanelWidth,
  DEFAULT_RIGHT_PANEL_WIDTH,
  MIN_COL4_WIN_FRAMELESS_WIDTH,
  MIN_RIGHT_PANEL_WIDTH,
  useStudio,
} from "../../lib/store";
import {
  defaultStudioToolPluginRegistry,
  useStudioToolPlugins,
} from "../../lib/plugins";
import { useOptionalWorkspaceV3 } from "../../lib/v3/workspace-context";
import { IconActionButton } from "../ui/IconActionButton";
import { Menu, type MenuItem } from "../ui/Menu";
import { PanelResizeHandle } from "../ui/PanelResizeHandle";
import { StudioIcon } from "../icons";
import { resolveActiveScopeProject } from "./GamePreviewRightDockPane";
import { MobileHyperlinkSheet } from "../v3/mobile/MobileHyperlinkSheet";
import {
  RightDockShellBridgeProvider,
  useRightDockShellRegistry,
} from "./RightDockShellBridge";
import { RightDockToolRail } from "./RightDockToolRail";

const LazyRightDockEmptyState = lazy(() =>
  import("../v3/dock/RightDockEmptyState").then((m) => ({
    default: m.RightDockEmptyState,
  })),
);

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
    openCreativeReport,
    openKnowledgeDoc,
    openWorkerLiveSession,
    openSettings,
    setActiveTab,
  } = useStudio();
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
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth < 1024 : false,
  );

  const routerDeps = useMemo<RightDockOpenMainRouterDeps>(
    () => ({
      projects,
      selectedProjectId,
      openProjectView,
      openTaskReport,
      openCreativeReport,
      openKnowledgeDoc,
      openWorkerLiveSession,
      openSettings,
      setActiveTab,
      v3,
    }),
    [
      openCreativeReport,
      openKnowledgeDoc,
      openProjectView,
      openSettings,
      openTaskReport,
      openWorkerLiveSession,
      projects,
      selectedProjectId,
      setActiveTab,
      v3,
    ],
  );

  useRightDockOpenMainListener(routerDeps, {
    enabled: !isMobileViewport,
    defaultNavigationMode: "drill",
  });

  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncViewport = () => setIsMobileViewport(window.innerWidth < 1024);
    syncViewport();
    window.addEventListener("resize", syncViewport);
    return () => window.removeEventListener("resize", syncViewport);
  }, []);

  useLayoutEffect(() => {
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

  const effectiveTab: RightDockTab | null =
    activeRightDockTab ?? resolvedTabs[resolvedTabs.length - 1] ?? null;
  const {
    defsByKind,
    activeDef,
    resolvedOpenInMain,
    resolvedRefresh,
    isRefreshing,
    paneOverflowItems,
    keepAliveTabs,
    activeIsKeepAlive,
    handleCloseOtherTabs: closeOtherTabsFromController,
  } = useRightDockHostController({
    registry: defaultRightDockPaneRegistry,
    tabs: resolvedTabs,
    activeTab: effectiveTab,
    wide: rightDockWide,
    isMobileViewport,
    shellRegistry,
    routerDeps,
    fallbackOpenInMainMode: "drill",
    openPane: handleOpenPane,
    updateTab: handleUpdateTab,
    closeTab: handleCloseTab,
    closeDock: handleCloseDock,
    toggleWide: handleToggleWide,
  });

  const minRightWidth = isWindowsElectron
    ? MIN_COL4_WIN_FRAMELESS_WIDTH
    : MIN_RIGHT_PANEL_WIDTH;
  const panelWidth = rightDockWide
    ? Math.max(minRightWidth, resolvedMaxAllowed)
    : resolvedPanelWidth;

  useLayoutEffect(() => {
    const el = tabListRef.current;
    if (!el) return;
    const sync = () => setTabListWidth(Math.round(el.getBoundingClientRect().width));
    sync();
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver((entries) => {
        const next = Math.round(entries[0]?.contentRect?.width ?? el.getBoundingClientRect().width);
        setTabListWidth(next);
      });
      ro.observe(el);
    }
    let mo: MutationObserver | null = null;
    if (typeof MutationObserver !== "undefined" && typeof document !== "undefined") {
      mo = new MutationObserver(sync);
      mo.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["data-desktop-shell", "data-desktop-platform"],
      });
    }
    return () => {
      ro?.disconnect();
      mo?.disconnect();
    };
  }, [
    presence.mounted,
    isMobileViewport,
    resolvedOpen,
    resolvedTabs.length,
    panelWidth,
    rightDockWide,
    inShellCard,
  ]);

  const hasWinCaptionInset =
    isWindowsElectron ||
    (typeof document !== "undefined" &&
      document.documentElement.dataset.desktopShell === "electron" &&
      document.documentElement.dataset.desktopPlatform !== "darwin");
  const effectiveTabListWidth =
    tabListWidth > 0
      ? tabListWidth
      : hasWinCaptionInset
        ? Math.max(0, panelWidth - 138 - 44)
        : 0;
  const compactInactiveTabs =
    resolvedTabs.length > 1 &&
    (hasWinCaptionInset ||
      (effectiveTabListWidth > 0 &&
        (effectiveTabListWidth < 220 ||
          (resolvedTabs.length >= 3 && effectiveTabListWidth < 280))));

  const maxVisibleTabs =
    effectiveTabListWidth > 0
      ? compactInactiveTabs
        ? Math.max(
            2,
            Math.min(
              rightDockWide ? 4 : hasWinCaptionInset ? 2 : 3,
              Math.floor(Math.max(0, effectiveTabListWidth - 132) / 32) + 1,
            ),
          )
        : Math.max(
            1,
            Math.min(
              rightDockWide ? 4 : 3,
              Math.floor((effectiveTabListWidth - 48) / 98),
            ),
          )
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
    closeOtherTabsFromController();
    setOverflowMenuOpen(false);
  };

  const scopeInfo = resolveActiveScopeProject({
    projects,
    selectedProjectId,
    activeTab,
  });

  // Mobile (<1024): delegate unconditionally to the single LIFO MobileHyperlinkSheet
  // BEFORE checking presence.mounted so mobile-shell fallback never dual-mounts.
  // Forward resolved state so legacy executionDrawerOpen and gs:v3-open-empty-dock work seamlessly.
  if (isMobileViewport) {
    return (
      <MobileHyperlinkSheet
        hostSource="right-dock"
        open={resolvedOpen}
        tabs={resolvedTabs}
        activeTabId={effectiveTab?.id ?? activeRightDockTabId ?? null}
        onPopTab={handleCloseTab}
        onActivateTab={handleActivateTab}
        onCloseAll={handleCloseAllTabs}
        onCollapse={handleCloseDock}
        onOpenPane={handleOpenPane}
        onUpdateTab={handleUpdateTab}
      />
    );
  }

  const isSuspended = !presence.mounted && hasTabs;
  if (!presence.mounted && !hasTabs) {
    return null;
  }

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

  const hasSecondaryDockActions = Boolean(
    hasTabs && (resolvedOpenInMain || resolvedRefresh || moreMenuItems.length > 0),
  );
  const moveActionsToSubbar =
    hasSecondaryDockActions &&
    hasWinCaptionInset &&
    (overflowTabs.length > 0 || compactInactiveTabs);
  const foldRefreshIntoMore = Boolean(
    !moveActionsToSubbar &&
      hasTabs &&
      resolvedRefresh &&
      panelWidth < 460 &&
      resolvedTabs.length >= 2,
  );
  const resolvedMoreMenuItems: MenuItem[] = foldRefreshIntoMore
    ? [
        {
          id: "dock-refresh",
          label: isRefreshing ? "刷新中…" : "刷新",
          icon: "refresh" as const,
          testId: "right-dock-refresh",
          onSelect: () => {
            void resolvedRefresh?.();
          },
        },
        ...moreMenuItems.map((item, idx) =>
          idx === 0 ? { ...item, dividerBefore: true } : item,
        ),
      ]
    : moreMenuItems;

  return (
    <>
      <aside
        id={presence.mounted ? "execution-inspector-drawer" : undefined}
        data-testid={presence.mounted ? "execution-inspector-drawer" : "right-dock-suspended-host"}
        data-right-dock={presence.mounted ? "true" : undefined}
        data-3plus1-col={presence.mounted ? "4" : undefined}
        data-docked={presence.mounted ? "true" : undefined}
        data-inspector-scope={inspectorScope}
        data-active-pane-kind={effectiveTab?.kind ?? ""}
        data-motion-state={presence.mounted ? presence.phase : "suspended"}
        data-resizing={isResizing ? "true" : "false"}
        hidden={isSuspended || undefined}
        aria-hidden={isSuspended || undefined}
        aria-label={presence.mounted ? (activeDef?.ariaLabel ?? "辅助面板") : undefined}
        style={
          presence.mounted
            ? ({
                "--gs-right-panel-w": `${panelWidth}px`,
              } as CSSProperties)
            : undefined
        }
        className={
          isSuspended
            ? "hidden"
            : `gs-execution-drawer lg:relative flex h-full lg:h-full w-[var(--gs-right-panel-w)] shrink-0 flex-col gs-surface ${
                inShellCard
                  ? "my-0 mr-0 max-h-none rounded-none lg:rounded-none border-l lg:border-l border-[var(--border)] bg-[var(--page-canvas)] shadow-none"
                  : isWindowsElectron
                    ? "mt-0 mb-[var(--gs-shell-inset)] h-[calc(100%-var(--gs-shell-inset))] mr-[var(--gs-shell-inset)] max-h-none rounded-[var(--gs-shell-radius)] gs-desktop-dock"
                    : "my-[var(--gs-shell-inset)] h-[calc(100%-var(--gs-shell-inset)*2)] mr-[var(--gs-shell-inset)] max-h-none rounded-[var(--gs-shell-radius)] gs-desktop-dock"
              }`
        }
      >
        {presence.mounted && resolvedOpen && (
          <PanelResizeHandle
            side="right"
            testId="right-panel-resize-handle"
            ariaLabel="调整辅助面板宽度"
            width={panelWidth}
            minWidth={minRightWidth}
            maxWidth={resolvedMaxAllowed}
            defaultWidth={DEFAULT_RIGHT_PANEL_WIDTH}
            onWidthChange={(nextWidth) =>
              setRightPanelWidth(clampRightPanelWidth(nextWidth, minRightWidth))
            }
            onReset={resetRightPanelWidth}
            onResizeStart={() => setIsResizing(true)}
            onResizeEnd={() => setIsResizing(false)}
          />
        )}

        <div className="flex h-full w-full min-w-0 overflow-hidden rounded-[inherit] flex-col min-h-0">
          {/* Unified 48px single-layer shell header aligned flush with center PageHeader */}
          {presence.mounted ? (
          <div
            data-testid="right-dock-tab-bar"
            data-tauri-drag-region
            className="gs-v3-dock-header gs-v5-col4-header flex h-[48px] shrink-0 items-center justify-between gap-1.5 bg-[var(--page-canvas,var(--gs-surface))] pl-2.5 pr-[4px] border-b border-[var(--border,var(--gs-border))] overflow-hidden"
          >
            <div
              ref={tabListRef}
              role="tablist"
              aria-label="辅助面板已打开标签页"
              className="flex flex-1 min-w-0 items-center gap-1 overflow-hidden py-0.5"
            >
              {!hasTabs ? (
                <span className="truncate px-1.5 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
                  辅助面板
                </span>
              ) : (
                <>
                  {visibleTabs.map((tab) => {
                    const def = defsByKind.get(tab.kind);
                    const isActive = tab.id === (effectiveTab?.id ?? activeRightDockTabId);
                    const fullTitle = resolveRightDockTabTitle(tab, def);
                    const shortTitle = resolveRightDockTabShortTitle(tab, def);
                    const tabIcon = resolveRightDockTabIcon(tab, def);
                    const collapseToIconOnly = compactInactiveTabs && !isActive;
                    const tabMaxWidthClass =
                      visibleTabs.length <= 2 ? "max-w-[200px]" : "max-w-[148px]";
                    const showCloseAtRest = !collapseToIconOnly && isActive;
                    return (
                      <div
                        key={tab.id}
                        data-testid={`right-dock-tab-${tab.id}`}
                        data-pane-kind={tab.kind}
                        data-active={isActive ? "true" : "false"}
                        data-compact-icon={collapseToIconOnly ? "true" : "false"}
                        data-tauri-drag-region="false"
                        className={`group inline-flex h-[28px] items-center rounded-[6px] text-[12px] leading-4 transition ${
                          collapseToIconOnly
                            ? "w-[28px] min-w-[28px] max-w-[28px] shrink-0 justify-center px-0"
                            : compactInactiveTabs
                              ? `min-w-[84px] flex-1 ${tabMaxWidthClass} gap-1 pl-2 ${showCloseAtRest ? "pr-0.5" : "pr-1"}`
                              : `min-w-[64px] ${tabMaxWidthClass} shrink gap-1 pl-2 ${showCloseAtRest ? "pr-0.5" : "pr-1"}`
                        } ${
                          isActive
                            ? "bg-[var(--surface-selected,var(--gs-surface-hover))] text-[var(--foreground,var(--gs-text-strong))] font-medium"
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
                          className={`inline-flex h-full items-center ${
                            collapseToIconOnly
                              ? "w-full justify-center"
                              : "min-w-0 flex-1 gap-1.5 text-left"
                          }`}
                        >
                          <StudioIcon
                            name={tabIcon}
                            size="sm"
                            strokeWidth={1.6}
                            weight={isActive ? "bold" : "regular"}
                            tone={isActive ? "primary" : "muted"}
                            className="shrink-0"
                          />
                          {collapseToIconOnly ? null : (
                            <span className="truncate">{shortTitle}</span>
                          )}
                        </button>
                        {collapseToIconOnly ? null : (
                          <button
                            type="button"
                            data-testid={`right-dock-tab-close-${tab.id}`}
                            aria-label={`关闭标签页 ${fullTitle}`}
                            title="关闭标签页"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleCloseTab(tab.id);
                            }}
                            className={`inline-flex h-[24px] shrink-0 items-center justify-center overflow-hidden rounded-[5px] border-0 text-[var(--muted-foreground,var(--gs-text-muted))] transition-all hover:bg-[var(--surface-hover,var(--gs-accent-soft))] hover:text-[var(--foreground,var(--gs-text))] ${
                              showCloseAtRest
                                ? "w-[24px] opacity-75 pointer-events-auto hover:opacity-100"
                                : "w-0 opacity-0 pointer-events-none group-hover:w-[24px] group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:w-[24px] group-focus-within:opacity-100 group-focus-within:pointer-events-auto"
                            }`}
                          >
                            <StudioIcon name="close" size="xs" strokeWidth={1.6} />
                          </button>
                        )}
                      </div>
                    );
                  })}

                  {overflowTabs.length > 0 && (
                    <div
                      ref={overflowWrapRef}
                      data-tauri-drag-region="false"
                      className="relative shrink-0"
                    >
                      <button
                        type="button"
                        data-testid="right-dock-tab-overflow-trigger"
                        data-tauri-drag-region="false"
                        aria-haspopup="menu"
                        aria-expanded={overflowMenuOpen}
                        title={`展开其余 ${overflowTabs.length} 个标签`}
                        onClick={() => setOverflowMenuOpen((prev) => !prev)}
                        className="gs-v3-dock-tab-overflow inline-flex h-[24px] items-center justify-center gap-0.5 rounded-[6px] border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))] px-1.5 font-mono text-[11px] font-medium tabular-nums text-[var(--foreground,var(--gs-text-secondary))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                      >
                        <span>+{overflowTabs.length}</span>
                      </button>
                      {overflowMenuOpen && (
                        <div
                          role="menu"
                          data-testid="right-dock-tab-overflow-menu"
                          data-gs-overlay="true"
                          data-tauri-drag-region="false"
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
              {!moveActionsToSubbar && hasTabs && resolvedOpenInMain ? (
                <IconActionButton
                  icon="external-link"
                  label={resolvedOpenInMain.label}
                  disabled={resolvedOpenInMain.disabled}
                  testId={resolvedOpenInMain.testId ?? "right-dock-open-in-main"}
                  onClick={() => resolvedOpenInMain.onClick()}
                />
              ) : null}
              {!moveActionsToSubbar && !foldRefreshIntoMore && hasTabs && resolvedRefresh ? (
                <IconActionButton
                  icon="refresh"
                  label="刷新"
                  loading={isRefreshing}
                  testId="right-dock-refresh"
                  onClick={() => void resolvedRefresh()}
                />
              ) : null}
              {!moveActionsToSubbar && hasTabs && resolvedMoreMenuItems.length > 0 ? (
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
                    items={resolvedMoreMenuItems}
                    anchorRef={moreBtnRef}
                    align="end"
                    ariaLabel="辅助面板更多操作"
                    testId="right-dock-more-menu"
                    onClose={() => setMoreMenuOpen(false)}
                    ignoreOutsideRefs={[moreBtnRef]}
                  />
                </>
              ) : null}
              <IconActionButton
                icon="panel-right-close"
                label="收起辅助面板"
                tooltip="收起辅助面板"
                shortcut={formatRightDockShortcut()}
                testId={hasTabs ? "right-dock-close-btn" : "right-dock-empty-close"}
                onClick={() => {
                  void triggerHapticFeedback("light");
                  handleCloseDock();
                }}
              />
            </div>
          </div>
          ) : null}

          {presence.mounted && moveActionsToSubbar ? (
            <div
              data-testid="right-dock-win-subbar"
              className="flex h-[32px] shrink-0 items-center justify-end gap-0.5 gs-hairline-b bg-[var(--page-canvas,var(--gs-surface))] px-2.5"
            >
              {hasTabs && resolvedOpenInMain ? (
                <IconActionButton
                  icon="external-link"
                  size="sm"
                  label={resolvedOpenInMain.label}
                  disabled={resolvedOpenInMain.disabled}
                  testId={resolvedOpenInMain.testId ?? "right-dock-open-in-main"}
                  onClick={() => resolvedOpenInMain.onClick()}
                />
              ) : null}
              {hasTabs && resolvedRefresh ? (
                <IconActionButton
                  icon="refresh"
                  size="sm"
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
                    size="sm"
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
                    ariaLabel="辅助面板更多操作"
                    testId="right-dock-more-menu"
                    onClose={() => setMoreMenuOpen(false)}
                    ignoreOutsideRefs={[moreBtnRef]}
                  />
                </>
              ) : null}
            </div>
          ) : null}

          {/* Scheme A body: flex-1 pane stage + attached 36px pure independent tool rail */}
          <div className="flex flex-1 min-h-0 min-w-0 flex-row overflow-hidden">
          <div
            className={`relative flex flex-1 min-h-0 min-w-0 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))] ${
              isResizing ? "pointer-events-none select-none" : ""
            }`}
          >
            {presence.mounted &&
            hasTabs &&
            v3?.activeDomain === "tasks" &&
            Boolean(v3?.selectedWorkItemId) ? (() => {
              const summaryTab = resolvedTabs.find(
                (t) =>
                  t.kind === "task_summary" &&
                  (t.payload as { itemId?: string } | undefined)?.itemId ===
                    v3.selectedWorkItemId,
              );
              const showBackToSummary =
                Boolean(summaryTab) && effectiveTab?.id !== summaryTab?.id;
              return (
                <div
                  data-testid="right-dock-task-props-bar"
                  className="flex h-[32px] shrink-0 items-center justify-between gap-2 gs-hairline-b bg-[var(--sidebar,var(--gs-sidebar))] px-2.5"
                >
                  <button
                    type="button"
                    data-testid="right-dock-back-to-task-props"
                    onClick={() => {
                      void triggerHapticFeedback("light");
                      handleCloseDock();
                    }}
                    className="inline-flex h-[24px] items-center gap-1 rounded-[6px] border-0 bg-transparent px-1.5 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                  >
                    <StudioIcon name="arrow-left" size="xs" aria-hidden />
                    <span>返回任务属性</span>
                  </button>
                  {showBackToSummary && summaryTab ? (
                    <button
                      type="button"
                      data-testid="right-dock-back-to-task-summary"
                      onClick={() => {
                        void triggerHapticFeedback("light");
                        handleActivateTab(summaryTab.id);
                      }}
                      className="inline-flex h-[24px] items-center gap-1 rounded-[6px] border-0 bg-transparent px-1.5 text-[12px] font-medium text-[var(--brand,var(--gs-accent-text))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                    >
                      <StudioIcon name="clipboard-check" size="xs" aria-hidden />
                      <span>返回汇总报告</span>
                    </button>
                  ) : null}
                </div>
              );
            })() : null}
            {/* Empty state quick-open launcher */}
            {presence.mounted && !hasTabs && (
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
                    openPane={handleOpenPane}
                    updateTab={handleUpdateTab}
                    closeTab={handleCloseTab}
                    closeDock={handleCloseDock}
                    toggleWide={handleToggleWide}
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
                    isActive={resolvedOpen}
                    wide={rightDockWide}
                    isMobileViewport={isMobileViewport}
                    openPane={handleOpenPane}
                    updateTab={handleUpdateTab}
                    closeTab={handleCloseTab}
                    closeDock={handleCloseDock}
                    toggleWide={handleToggleWide}
                  />
                ) : (
                  <div className="flex flex-1 items-center justify-center p-6 text-center text-xs gs-text-muted">
                    未找到已注册的辅助面板类型：{effectiveTab.kind}
                  </div>
                )}
              </div>
            )}
          </div>
          {presence.mounted ? (
            <RightDockToolRail
              tabs={resolvedTabs}
              activeTab={effectiveTab}
              projectId={scopeInfo.projectId ?? null}
              projectName={scopeInfo.project?.name ?? null}
              onOpenPane={handleOpenPane}
              onActivateTab={handleActivateTab}
            />
          ) : null}
          </div>
        </div>
      </aside>
    </>
  );
}
