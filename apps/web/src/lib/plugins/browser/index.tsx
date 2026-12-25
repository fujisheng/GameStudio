import { lazy } from "react";
import { BUILTIN_BROWSER_PLUGIN_ID } from "@gamestudio/protocol";
import type { StudioToolPlugin } from "../types";

const LazyBrowserWorkspace = lazy(() =>
  import("./BrowserWorkspace").then((m) => ({ default: m.BrowserWorkspace })),
);

const LazyBrowserSettingsPanel = lazy(() =>
  import("./BrowserSettingsPanel").then((m) => ({
    default: m.BrowserSettingsPanel,
  })),
);

/** 内置独立隔离浏览器前端工具插件（右侧工具栏入口与链接接管均由声明式扩展点驱动） */
export const builtinBrowserToolPlugin: StudioToolPlugin = {
  id: BUILTIN_BROWSER_PLUGIN_ID,
  name: "内置浏览器",
  description:
    "插件自带独立隔离完整版 Chromium 内核（Chrome for Testing / Electron 原生直渲），与本机浏览器完全互不影响，支持自动启动、独立登录窗口、storageState 导入导出、CDP 画面流与 AI 后台空间协同。",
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
      const explicitTitle =
        typeof tab.payload.title === "string" ? tab.payload.title.trim() : "";
      if (explicitTitle) return explicitTitle;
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
      payload: { url, navNonce: Date.now(), openInNewTab: true },
    }),
  },
  settingsPanel: {
    render: (props) => <LazyBrowserSettingsPanel {...props} />,
  },
  previewToolbarAction: {
    testId: "preview-open-browser",
    label: "内置浏览器",
    icon: "globe",
    title: "在内置独立 Chromium 浏览器中打开并支持 CDP / Console 实时调试",
    buildPayload: ({ externalPreviewUrl }) => {
      if (!externalPreviewUrl) return null;
      const target = externalPreviewUrl.startsWith("http")
        ? externalPreviewUrl
        : `${window.location.origin}${externalPreviewUrl.startsWith("/") ? "" : "/"}${externalPreviewUrl}`;
      return { url: target };
    },
  },
  rightDockPanel: {
    ariaLabel: "内置浏览器",
    drawerTestId: "browser-dock-drawer",
    resizeHandleTestId: "browser-resize-handle",
    resizeAriaLabel: "调整内置浏览器宽度",
    render: ({ variant, active, payload, onClose, onToggleExpand, onOpenPluginStore }) => {
      const targetUrl =
        payload && typeof payload.url === "string" ? payload.url : null;
      const navigationNonce =
        payload && typeof payload.navNonce === "number" ? payload.navNonce : undefined;
      const openInNewTab = Boolean(payload && payload.openInNewTab === true);
      return (
        <LazyBrowserWorkspace
          variant={variant}
          active={active}
          initialUrl={targetUrl}
          navigationNonce={navigationNonce}
          openInNewTab={openInNewTab}
          onClose={onClose}
          onToggleExpand={onToggleExpand}
          onOpenPluginStore={onOpenPluginStore}
        />
      );
    },
  },
};
