import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { BUILTIN_BROWSER_PLUGIN_ID } from "@gamestudio/protocol";
import {
  defaultStudioToolPluginRegistry,
  resolveActiveRightDockUtilities,
  usePluginUtilityBadges,
} from "../../lib/plugins";
import {
  formatBrowserShortcut,
  formatRightDockShortcut,
} from "../../lib/platform-shortcuts";
import { useOptionalStudio } from "../../lib/store";
import { useOptionalWorkspaceV3 } from "../../lib/v3/workspace-context";
import { IconActionButton } from "../ui/IconActionButton";
import { Menu, type MenuItem } from "../ui/Menu";

interface HeaderUtilityClusterClaimContextValue {
  hasInlineCluster: boolean;
  registerInline: () => () => void;
}

const HeaderUtilityClusterClaimContext =
  createContext<HeaderUtilityClusterClaimContextValue | null>(null);

/**
 * Coordinates inline `PageHeader` `<RightDockUtilityCluster />` instances with
 * `AppShell`'s fallback slot so every desktop page displays exactly one cluster
 * at the top-right without duplicates during incremental Wave 2 adoption.
 */
export function HeaderUtilityClusterProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [inlineCount, setInlineCount] = useState(0);
  const registerInline = useCallback(() => {
    setInlineCount((c) => c + 1);
    return () => {
      setInlineCount((c) => Math.max(0, c - 1));
    };
  }, []);

  const value = useMemo<HeaderUtilityClusterClaimContextValue>(
    () => ({
      hasInlineCluster: inlineCount > 0,
      registerInline,
    }),
    [inlineCount, registerInline],
  );

  return (
    <HeaderUtilityClusterClaimContext.Provider value={value}>
      {children}
    </HeaderUtilityClusterClaimContext.Provider>
  );
}

export interface RightDockUtilityClusterProps {
  /** Render the 14px hairline divider before the 3 utility buttons (default true). */
  showDivider?: boolean;
  /**
   * - `"inline"` (default): placed inside a 48px `PageHeader`; claims the header slot.
   * - `"shell-fallback"`: mounted by `AppShell` and auto-hidden whenever an inline cluster exists.
   */
  slotMode?: "inline" | "shell-fallback";
  className?: string;
}

/**
 * 3+1 RightDock 右上常驻工具簇（124px，4 枚 28×28 无框 L1 图标）：
 * - `[🌐]` `header-tool-browser`（⌘⇧B / Ctrl+Shift+B）：运行绿点 / 待接管琥珀点
 * - `[▶]` `header-tool-preview`：伴随预览（右侧栏）
 * - `[+]` `header-tool-add-pane`：普通左键永远直接打开工具启动菜单（无论是否存在 Tab）
 * - `[◫]` `header-tool-dock-toggle`（⌘. / Ctrl+.）：独立展开 / 收起右侧栏
 */
export function RightDockUtilityCluster({
  showDivider = true,
  slotMode = "inline",
  className = "",
}: RightDockUtilityClusterProps) {
  const claimCtx = useContext(HeaderUtilityClusterClaimContext);
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const utilityBadges = usePluginUtilityBadges();
  const [popoverOpen, setPopoverOpen] = useState(false);
  const menuBtnRef = useRef<HTMLButtonElement | null>(null);

  const registeredPlugins = useSyncExternalStore(
    defaultStudioToolPluginRegistry.subscribe,
    defaultStudioToolPluginRegistry.listPlugins,
    defaultStudioToolPluginRegistry.listPlugins,
  );

  useLayoutEffect(() => {
    if (slotMode !== "inline" || !claimCtx) return;
    return claimCtx.registerInline();
  }, [claimCtx, slotMode]);

  const activeUtilities = useMemo(
    () =>
      resolveActiveRightDockUtilities(
        defaultStudioToolPluginRegistry,
        studio?.studioPlugins,
      ),
    [studio?.studioPlugins, registeredPlugins],
  );

  if (slotMode === "shell-fallback" && claimCtx?.hasInlineCluster) {
    return null;
  }

  const rightDockOpen = studio?.rightDockOpen ?? false;
  const rightDockTabs = studio?.rightDockTabs ?? [];
  const activeTab = studio?.activeRightDockTab ?? null;
  const hasTabs = rightDockTabs.length > 0;
  const activeProjectId =
    studio && studio.selectedProjectId && studio.selectedProjectId !== "all"
      ? studio.selectedProjectId
      : (studio?.projects?.[0]?.id ?? null);
  const activeProject = activeProjectId
    ? studio?.projects?.find((p) => p.id === activeProjectId) ?? null
    : null;

  const browserUtility = activeUtilities.find(
    (u) =>
      u.plugin.id === BUILTIN_BROWSER_PLUGIN_ID ||
      u.utility.paneKind === "browser",
  );
  const browserEnabled = Boolean(browserUtility);
  const browserTabOpen = rightDockTabs.some((t) => t.kind === "browser");
  const browserActive = rightDockOpen && activeTab?.kind === "browser";
  const browserBadge = utilityBadges[BUILTIN_BROWSER_PLUGIN_ID];
  const browserDotTone =
    browserBadge && browserBadge.count > 0
      ? "warning"
      : browserTabOpen
        ? "success"
        : null;

  const previewTabOpen = rightDockTabs.some((t) => t.kind === "game_preview");
  const previewActive = rightDockOpen && activeTab?.kind === "game_preview";
  const previewDotTone = previewTabOpen ? "success" : null;

  const handleToggleBrowser = () => {
    if (!studio) return;
    if (!browserEnabled) {
      studio.openSettings("plugins");
      return;
    }
    if (browserActive) {
      studio.closeRightDock();
      return;
    }
    studio.openRightDockPane({
      kind: "browser",
      payload: { tabSlot: "default" },
    });
  };

  const handleTogglePreview = () => {
    if (!studio) return;
    if (previewActive) {
      studio.closeRightDock();
      return;
    }
    studio.openRightDockPane({
      kind: "game_preview",
      title: activeProject ? `预览 · ${activeProject.name}` : "游戏预览",
      payload: { projectId: activeProjectId, mode: null },
    });
  };

  const handleAddPaneClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    setPopoverOpen((prev) => !prev);
  };

  const handleDockToggleClick = () => {
    setPopoverOpen(false);
    if (rightDockOpen) {
      studio?.closeRightDock();
    } else {
      studio?.openRightDock();
    }
  };

  const needsYouCount = v3?.needsYouCount ?? 0;

  const extraPluginUtilities = activeUtilities.filter(
    (u) =>
      u.plugin.id !== BUILTIN_BROWSER_PLUGIN_ID &&
      u.utility.paneKind !== "browser",
  );

  const menuItems: MenuItem[] = [
    ...(browserEnabled
      ? [
          {
            id: "browser",
            label: "内置浏览器",
            icon: "globe" as const,
            shortcut: formatBrowserShortcut(),
            testId: "utility-menu-browser",
            onSelect: () =>
              studio?.openRightDockPane({
                kind: "browser",
                payload: { tabSlot: "default" },
              }),
          },
        ]
      : []),
    {
      id: "game_preview",
      label: "伴随预览",
      icon: "play",
      testId: "utility-menu-preview",
      onSelect: () =>
        studio?.openRightDockPane({
          kind: "game_preview",
          title: activeProject ? `预览 · ${activeProject.name}` : "游戏预览",
          payload: { projectId: activeProjectId, mode: null },
        }),
    },
    {
      id: "connectors",
      label: "连接器",
      icon: "link",
      testId: "utility-menu-connectors",
      onSelect: () =>
        studio?.openRightDockPane({
          kind: "connectors",
          payload: {},
        }),
    },
    {
      id: "trace",
      label: "执行轨迹与队列",
      icon: "activity",
      testId: "utility-menu-trace",
      onSelect: () =>
        studio?.openRightDockPane({
          kind: "trace",
          payload: { projectId: activeProjectId },
        }),
    },
    {
      id: "project_overview",
      label: "运行中控台",
      icon: "terminal",
      testId: "utility-menu-overview",
      dividerBefore: true,
      onSelect: () =>
        studio?.openRightDockPane({
          kind: "project_overview",
          payload: { projectId: activeProjectId },
        }),
    },
    {
      id: "global_queue",
      label: "全局队列",
      icon: "layers",
      testId: "utility-menu-global-queue",
      onSelect: () =>
        studio?.openRightDockPane({
          kind: "global_queue",
          payload: {},
        }),
    },
    {
      id: "needs_you_queue",
      label: needsYouCount > 0 ? `待我拍板（${needsYouCount}）` : "待我拍板",
      icon: "inbox",
      testId: "utility-menu-needs-you",
      onSelect: () =>
        studio?.openRightDockPane({
          kind: "needs_you_queue",
          payload: {},
        }),
    },
    ...extraPluginUtilities.map(({ utility }, idx) => ({
      id: `plugin:${utility.id}`,
      label: utility.label,
      icon: utility.icon,
      dividerBefore: idx === 0,
      testId: `utility-menu-plugin-${utility.id}`,
      onSelect: () =>
        studio?.openRightDockPane({
          kind: utility.paneKind,
          singletonKey: utility.singletonKey ?? utility.id,
          payload: {},
        }),
    })),
  ];

  const dockToggleLabel = rightDockOpen ? "收起右侧栏" : "展开右侧栏";
  const dockToggleIcon = rightDockOpen ? "panel-right-close" : "panel-right-open";

  return (
    <div
      data-testid="right-dock-utility-cluster"
      data-slot-mode={slotMode}
      className={`hidden lg:inline-flex shrink-0 items-center gap-1 ${className}`.trim()}
    >
      {showDivider ? (
        <span aria-hidden="true" className="gs-header-utility-divider mx-1" />
      ) : null}
      <div className="inline-flex w-[124px] shrink-0 items-center justify-end gap-1">
        <IconActionButton
          icon="globe"
          label="内置浏览器"
          shortcut={formatBrowserShortcut()}
          testId="header-tool-browser"
          active={browserActive}
          dotTone={browserDotTone}
          dotPulse={Boolean(browserBadge && browserBadge.count > 0)}
          dotTestId="header-tool-browser-dot"
          onClick={handleToggleBrowser}
        />
        <IconActionButton
          icon="play"
          label="伴随预览（右侧栏）"
          tooltip="伴随预览（右侧栏）"
          testId="header-tool-preview"
          active={previewActive}
          dotTone={previewDotTone}
          dotTestId="header-tool-preview-dot"
          onClick={handleTogglePreview}
        />
        <IconActionButton
          ref={menuBtnRef}
          icon="plus"
          label="添加工具面板"
          tooltip="添加工具面板"
          testId="header-tool-add-pane"
          data-dock-tabs-count={String(rightDockTabs.length)}
          active={popoverOpen}
          aria-haspopup="menu"
          aria-expanded={popoverOpen}
          onClick={handleAddPaneClick}
        />
        <IconActionButton
          icon={dockToggleIcon}
          label={dockToggleLabel}
          shortcut={formatRightDockShortcut()}
          testId="header-tool-dock-toggle"
          active={rightDockOpen && !browserActive && !previewActive}
          data-has-tabs={hasTabs ? "true" : "false"}
          onClick={handleDockToggleClick}
        />
      </div>
      <Menu
        open={popoverOpen}
        items={menuItems}
        onClose={() => setPopoverOpen(false)}
        anchorRef={menuBtnRef}
        align="end"
        ariaLabel="添加工具面板"
        testId="right-dock-utility-popover"
        minWidth={208}
        ignoreOutsideRefs={[menuBtnRef]}
      />
    </div>
  );
}
