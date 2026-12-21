import { lazy } from "react";
import { EGO_BROWSER_PLUGIN_ID } from "@gamestudio/protocol";
import type { StudioToolPlugin } from "../types";

const LazyEgoBrowserWorkspace = lazy(() =>
  import("./EgoBrowserWorkspace").then((m) => ({ default: m.EgoBrowserWorkspace })),
);

const LazyEgoBrowserSettingsPanel = lazy(() =>
  import("./EgoBrowserSettingsPanel").then((m) => ({
    default: m.EgoBrowserSettingsPanel,
  })),
);

/** Ego Light 独立隔离内嵌浏览器前端工具插件（右侧工具栏入口与链接接管均由声明式扩展点驱动） */
export const egoBrowserToolPlugin: StudioToolPlugin = {
  id: EGO_BROWSER_PLUGIN_ID,
  name: "Ego Light 内嵌浏览器",
  description:
    "插件自带独立隔离完整版 Chromium 内核（Chrome for Testing），与本机浏览器完全互不影响，支持自动启动、登录窗口、storageState 导入导出、CDP 画面流、@ref 语义快照与 Worker MCP 工具。",
  priority: 220,
  rightDockUtility: {
    id: "browser",
    testId: "right-dock-rail-browser",
    label: "内置浏览器",
    icon: "globe",
    priority: 220,
    paneKind: "browser",
    singletonKey: "browser",
    keepAlive: true,
    supportsWide: true,
    ariaLabel: "内置浏览器",
    resolveTitle: (tab) => {
      const url = typeof tab.payload.url === "string" ? tab.payload.url.trim() : "";
      if (!url) return "内置浏览器";
      try {
        return new URL(url).hostname || "内置浏览器";
      } catch {
        return "内置浏览器";
      }
    },
  },
  linkHandler: {
    schemes: ["http", "https"],
    priority: 220,
    surfaces: ["chat", "report", "wiki", "composer"],
    buildOpenPaneInput: (url) => ({
      kind: "browser",
      singletonKey: "browser",
      payload: { url, navNonce: Date.now() },
    }),
  },
  settingsPanel: {
    render: (props) => <LazyEgoBrowserSettingsPanel {...props} />,
  },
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
    render: ({ variant, active, payload, onClose, onToggleExpand, onOpenPluginStore }) => {
      const targetUrl =
        payload && typeof payload.url === "string" ? payload.url : null;
      const navigationNonce =
        payload && typeof payload.navNonce === "number" ? payload.navNonce : undefined;
      return (
        <LazyEgoBrowserWorkspace
          variant={variant}
          active={active}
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
