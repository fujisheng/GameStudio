import { lazy, Suspense } from "react";
import { EGO_BROWSER_PLUGIN_ID } from "@gamestudio/protocol";
import type {
  BrowserPanePayload,
  RightDockPaneRenderContext,
} from "../../lib/right-dock";
import { useStudio } from "../../lib/store";
import { StudioIcon } from "../icons";

const LazyEgoBrowserWorkspace = lazy(() =>
  import("../../lib/plugins/ego-browser/EgoBrowserWorkspace").then((m) => ({
    default: m.EgoBrowserWorkspace,
  })),
);

export function BrowserRightDockPane({
  payload,
  wide,
  toggleWide,
}: RightDockPaneRenderContext<BrowserPanePayload>) {
  const { studioPlugins, openSettings } = useStudio();
  const egoRecord = studioPlugins.find(
    (p) => p.manifest.id === EGO_BROWSER_PLUGIN_ID,
  );
  const pluginExplicitlyUnavailable =
    Boolean(egoRecord) && (!egoRecord!.installed || !egoRecord!.enabled);
  const targetUrl =
    typeof payload.url === "string" && payload.url.trim()
      ? payload.url.trim()
      : null;

  if (pluginExplicitlyUnavailable) {
    return (
      <div
        data-testid="ego-browser-plugin-disabled"
        className="flex flex-1 min-h-0 flex-col items-center justify-center p-6 text-center"
      >
        <div className="gs-wiki-paper max-w-sm w-full rounded-2xl p-6 space-y-3.5">
          <span className="gs-empty-medallion mx-auto h-11 w-11">
            <StudioIcon name="globe" size="lg" tone="warning" />
          </span>
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-[var(--gs-text)]">
              「Ego Light 内嵌浏览器」插件未安装或已禁用
            </h3>
            <p className="text-xs gs-text-muted leading-relaxed">
              请在设置中心的「插件与扩展」安装并启用 {EGO_BROWSER_PLUGIN_ID}
              ，即可在右侧栏直接使用独立隔离浏览器打开网页链接。
            </p>
          </div>
          {targetUrl && (
            <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 text-left text-[11px] font-mono text-[var(--gs-text-secondary)] break-all">
              {targetUrl}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              data-testid="ego-browser-open-plugin-store"
              onClick={() => openSettings("plugins", "plugin-store")}
              className="gs-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold"
            >
              <StudioIcon name="blocks" size="xs" />
              <span>前往插件商店</span>
            </button>
            {targetUrl && (
              <a
                href={targetUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium"
              >
                <StudioIcon name="external-link" size="xs" />
                <span>外部浏览器打开</span>
              </a>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="ego-browser-dock-drawer"
      className="flex flex-1 min-h-0 flex-col overflow-hidden"
    >
      <Suspense
        fallback={
          <div
            data-testid="ego-browser-loading"
            className="flex flex-1 min-h-0 items-center justify-center gap-2 text-xs gs-text-muted p-6"
          >
            <StudioIcon name="loader" size="sm" spin />
            <span>正在加载内置浏览器…</span>
          </div>
        }
      >
        <LazyEgoBrowserWorkspace
          variant={wide ? "full" : "docked"}
          initialUrl={targetUrl}
          navigationNonce={payload.navNonce}
          onToggleExpand={toggleWide}
          onOpenPluginStore={() => openSettings("plugins", "plugin-store")}
        />
      </Suspense>
    </div>
  );
}
