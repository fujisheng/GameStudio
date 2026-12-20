import { Suspense, useState, type CSSProperties } from "react";
import { PluginErrorBoundary } from "../lib/markdown-plugins";
import {
  defaultStudioToolPluginRegistry,
  resolveActiveToolPlugins,
  useStudioToolPlugins,
} from "../lib/plugins";
import {
  DEFAULT_RIGHT_PANEL_WIDTH,
  MIN_RIGHT_PANEL_WIDTH,
  useStudio,
} from "../lib/store";
import { PanelResizeHandle } from "./ui/PanelResizeHandle";

/** 通用插件右侧并排停靠宿主（严守 CONSTRAINTS §1 非遮挡三栏停靠几何，与具体插件零耦合） */
export function PluginDockDrawerHost() {
  const {
    activePluginDock,
    studioPlugins,
    closePluginDock,
    togglePluginDockExpanded,
    openSettings,
    effectiveRightPanelWidth,
    rightPanelMaxAllowed,
    setRightPanelWidth,
    resetRightPanelWidth,
  } = useStudio();
  useStudioToolPlugins(defaultStudioToolPluginRegistry);

  const [isResizing, setIsResizing] = useState(false);

  if (!activePluginDock) {
    return null;
  }

  const activeEntry = resolveActiveToolPlugins(
    defaultStudioToolPluginRegistry,
    studioPlugins,
  ).find((item) => item.plugin.id === activePluginDock.pluginId);

  if (!activeEntry || !activeEntry.plugin.rightDockPanel) {
    return null;
  }

  const dockDef = activeEntry.plugin.rightDockPanel;
  const panelWidth = Math.max(
    MIN_RIGHT_PANEL_WIDTH,
    Math.min(
      rightPanelMaxAllowed,
      activePluginDock.expanded ? rightPanelMaxAllowed : effectiveRightPanelWidth,
    ),
  );

  return (
    <aside
      data-testid={dockDef.drawerTestId}
      aria-label={dockDef.ariaLabel}
      style={
        {
          "--gs-right-panel-w": `${panelWidth}px`,
        } as CSSProperties
      }
      className="gs-right-dock-panel fixed inset-0 z-40 flex flex-col bg-[var(--gs-surface)] lg:relative lg:inset-auto lg:z-auto lg:my-[var(--gs-shell-inset)] lg:mr-[var(--gs-shell-inset)] lg:h-[calc(100%-var(--gs-shell-inset)*2)] lg:w-[var(--gs-right-panel-w)] lg:shrink-0 lg:rounded-[var(--gs-shell-radius)] lg:border lg:border-[var(--gs-border)]"
    >
      <div className="hidden lg:block">
        <PanelResizeHandle
          side="right"
          testId={dockDef.resizeHandleTestId}
          ariaLabel={dockDef.resizeAriaLabel}
          width={panelWidth}
          minWidth={MIN_RIGHT_PANEL_WIDTH}
          maxWidth={rightPanelMaxAllowed}
          defaultWidth={DEFAULT_RIGHT_PANEL_WIDTH}
          onWidthChange={setRightPanelWidth}
          onReset={resetRightPanelWidth}
          onResizeStart={() => setIsResizing(true)}
          onResizeEnd={() => setIsResizing(false)}
        />
      </div>
      <div
        className={`flex flex-1 min-h-0 flex-col overflow-hidden rounded-[inherit] ${
          isResizing ? "pointer-events-none select-none" : ""
        }`}
      >
        <PluginErrorBoundary
          pluginId={activeEntry.plugin.id}
          pluginName={activeEntry.plugin.name}
        >
          <Suspense fallback={<div className="flex-1 min-h-0" aria-busy="true" />}>
            {dockDef.render({
              variant: activePluginDock.expanded ? "full" : "docked",
              payload: activePluginDock.payload,
              record: activeEntry.record,
              onClose: closePluginDock,
              onToggleExpand: togglePluginDockExpanded,
              onOpenPluginStore: () => {
                closePluginDock();
                openSettings("plugins", "plugin-store");
              },
            })}
          </Suspense>
        </PluginErrorBoundary>
      </div>
    </aside>
  );
}
