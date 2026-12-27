import { useMemo, Suspense } from "react";
import { PluginErrorBoundary } from "../../lib/markdown-plugins";
import {
  defaultStudioToolPluginRegistry,
  resolveActiveToolPlugins,
  useStudioToolPlugins,
} from "../../lib/plugins";
import { useStudio } from "../../lib/store";
import { StudioIcon } from "../icons";
import { useRegisterRightDockShell } from "./RightDockShellBridge";

/**
 * Generic right-dock renderer for utility panes contributed by tool plugins.
 * Checks `installed && enabled` dynamically with zero hardcoded plugin IDs.
 */
export function PluginUtilityRightDockPane({
  tabId,
  pluginId,
  active = true,
  payload,
  wide,
  closeTab,
  toggleWide,
}: {
  tabId?: string;
  pluginId: string;
  active?: boolean;
  payload: Record<string, unknown>;
  wide: boolean;
  closeTab: () => void;
  toggleWide: () => void;
}) {
  const { studioPlugins, openSettings } = useStudio();
  useStudioToolPlugins(defaultStudioToolPluginRegistry);

  const activeEntry = useMemo(
    () =>
      resolveActiveToolPlugins(defaultStudioToolPluginRegistry, studioPlugins).find(
        (entry) => entry.plugin.id === pluginId,
      ),
    [pluginId, studioPlugins],
  );
  const targetUrl =
    typeof payload.url === "string" && payload.url.trim()
      ? payload.url.trim()
      : null;

  const isBuiltinBrowser = pluginId === "gs.browser";
  useRegisterRightDockShell(tabId, {
    openInMain: targetUrl
      ? {
          label: "在外部浏览器打开",
          onClick: () => {
            window.open(targetUrl, "_blank", "noopener,noreferrer");
          },
        }
      : isBuiltinBrowser
        ? null
        : {
            label: "前往插件与扩展设置",
            onClick: () => openSettings("plugins", "plugin-store"),
          },
    overflowItems: isBuiltinBrowser
      ? []
      : [
          {
            id: "plugin-store",
            label: "插件与扩展设置",
            icon: "blocks",
            onSelect: () => openSettings("plugins", "plugin-store"),
          },
        ],
  });

  if (!activeEntry || !activeEntry.plugin.rightDockPanel) {
    const rec = studioPlugins.find((p) => p.manifest.id === pluginId);
    const displayName = rec?.manifest.name ?? pluginId;
    return (
      <div
        data-testid="right-dock-plugin-disabled"
        className="flex flex-1 min-h-0 flex-col items-center justify-center px-6 py-10 text-center bg-[var(--page-canvas,var(--gs-surface))]"
      >
        <div className="max-w-xs w-full space-y-3">
          <span className="mx-auto inline-flex h-10 w-10 items-center justify-center rounded-[10px] bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--warning,var(--gs-warning))]">
            <StudioIcon name="blocks" size="md" />
          </span>
          <div className="space-y-1">
            <h3 className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              「{displayName}」插件未启用
            </h3>
            <p className="text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))] leading-5">
              请在设置中心的「插件与扩展」安装并启用 {pluginId}。
            </p>
          </div>
          {targetUrl && (
            <div className="rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 py-2 text-left text-[11px] font-mono text-[var(--muted-foreground,var(--gs-text-secondary))] break-all">
              {targetUrl}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              data-testid="right-dock-open-plugin-store"
              onClick={() => openSettings("plugins", "plugin-store")}
              className="gs-btn-primary inline-flex h-[32px] items-center gap-1.5 rounded-[8px] px-3.5 text-[12px] font-medium"
            >
              <StudioIcon name="blocks" size="xs" />
              <span>前往插件商店</span>
            </button>
            {targetUrl && (
              <a
                href={targetUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="gs-btn-ghost inline-flex h-[32px] items-center gap-1.5 rounded-[8px] border-0 px-3 text-[12px] font-medium"
              >
                <StudioIcon name="external-link" size="xs" />
                <span>外部打开</span>
              </a>
            )}
          </div>
        </div>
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
        <Suspense
          fallback={
            <div
              className="flex flex-1 min-h-0 items-center justify-center gap-2 text-xs gs-text-muted p-6"
              aria-busy="true"
            >
              <StudioIcon name="loader" size="sm" spin />
              <span>正在加载 {activeEntry.plugin.name}…</span>
            </div>
          }
        >
          {activeEntry.plugin.rightDockPanel.render({
            variant: wide ? "full" : "docked",
            active,
            payload,
            record: activeEntry.record,
            onClose: closeTab,
            onToggleExpand: toggleWide,
            onOpenPluginStore: () => openSettings("plugins", "plugin-store"),
          })}
        </Suspense>
      </PluginErrorBoundary>
    </div>
  );
}
