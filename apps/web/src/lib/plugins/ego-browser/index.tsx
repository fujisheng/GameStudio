import { lazy } from "react";
import { EGO_BROWSER_PLUGIN_ID } from "@gamestudio/protocol";
import type { StudioToolPlugin } from "../types";

const LazyEgoBrowserWorkspace = lazy(() =>
  import("./EgoBrowserWorkspace").then((m) => ({ default: m.EgoBrowserWorkspace })),
);

/** Ego Light 独立隔离内嵌浏览器前端工具插件（右侧固定工具栏入口，不再挂载于左侧边栏） */
export const egoBrowserToolPlugin: StudioToolPlugin = {
  id: EGO_BROWSER_PLUGIN_ID,
  name: "Ego Light 内嵌浏览器",
  description:
    "插件自带独立隔离 Chromium 内核，与本机浏览器完全互不影响，支持 CDP 画面流、@ref 语义快照与 Worker MCP 工具。",
  priority: 220,
  previewToolbarAction: {
    testId: "preview-open-ego-browser",
    label: "独立浏览器",
    icon: "globe",
    title: "在插件自有独立 Chromium 浏览器中打开并支持 CDP / Console 实时调试",
    buildPayload: ({ externalPreviewUrl }) => {
      if (!externalPreviewUrl) return null;
      const target = externalPreviewUrl.startsWith("http")
        ? externalPreviewUrl
        : `${window.location.origin}${externalPreviewUrl.startsWith("/") ? "" : "/"}${externalPreviewUrl}`;
      return { url: target };
    },
  },
  rightDockPanel: {
    ariaLabel: "Ego Light 独立内嵌浏览器",
    drawerTestId: "ego-browser-dock-drawer",
    resizeHandleTestId: "ego-browser-resize-handle",
    resizeAriaLabel: "调整独立内嵌浏览器宽度",
    render: ({ variant, payload, onClose, onToggleExpand, onOpenPluginStore }) => {
      const targetUrl =
        payload && typeof payload.url === "string" ? payload.url : null;
      const navigationNonce =
        payload && typeof payload.navNonce === "number" ? payload.navNonce : undefined;
      return (
        <LazyEgoBrowserWorkspace
          variant={variant}
          initialUrl={targetUrl}
          navigationNonce={navigationNonce}
          onClose={onClose}
          onToggleExpand={onToggleExpand}
          onOpenPluginStore={onOpenPluginStore}
        />
      );
    },
  },
};
