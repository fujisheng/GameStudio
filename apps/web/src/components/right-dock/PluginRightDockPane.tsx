import { Suspense } from "react";
import { PluginErrorBoundary } from "../../lib/markdown-plugins";
import {
  defaultStudioToolPluginRegistry,
  resolveActiveToolPlugins,
  useStudioToolPlugins,
} from "../../lib/plugins";
import type {
  PluginDockPanePayload,
  RightDockPaneRenderContext,
} from "../../lib/right-dock";
import { useStudio } from "../../lib/store";
import { useRegisterRightDockShell } from "./RightDockShellBridge";

export function PluginRightDockPane({
  tab,
  payload,
  active,
  wide,
  closeTab,
  toggleWide,
}: RightDockPaneRenderContext<PluginDockPanePayload>) {
  const { studioPlugins, openSettings } = useStudio();
  useStudioToolPlugins(defaultStudioToolPluginRegistry);

  const activeEntry = resolveActiveToolPlugins(
    defaultStudioToolPluginRegistry,
    studioPlugins,
  ).find((item) => item.plugin.id === payload.pluginId);

  useRegisterRightDockShell(tab.id, {
    openInMain: {
      label: "前往插件与扩展设置",
      onClick: () => openSettings("plugins", "plugin-store"),
    },
  });

  if (!activeEntry || !activeEntry.plugin.rightDockPanel) {
    return (
      <div className="flex flex-1 items-center justify-center p-6 text-center text-xs gs-text-muted bg-[var(--page-canvas,var(--gs-surface))]">
        插件 {payload.pluginId} 未安装、未启用或未注册右侧栏面板。
      </div>
    );
  }

  return (
    <div
      data-testid={activeEntry.plugin.rightDockPanel.drawerTestId}
      className="flex flex-1 min-h-0 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
    >
      <PluginErrorBoundary
        pluginId={activeEntry.plugin.id}
        pluginName={activeEntry.plugin.name}
      >
        <Suspense fallback={<div className="flex-1 min-h-0" aria-busy="true" />}>
          {activeEntry.plugin.rightDockPanel.render({
            variant: wide ? "full" : "docked",
            active,
            payload: payload.pluginPayload ?? null,
            record: activeEntry.record,
            onClose: closeTab,
            onToggleExpand: toggleWide,
            onOpenPluginStore: () => {
              openSettings("plugins", "plugin-store");
            },
          })}
        </Suspense>
      </PluginErrorBoundary>
    </div>
  );
}
