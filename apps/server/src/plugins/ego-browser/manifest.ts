import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  EGO_BROWSER_PLUGIN_ID,
  StudioPluginManifestSchema,
  type StudioPluginManifest,
} from "@gamestudio/protocol";

const FALLBACK_MANIFEST_RAW = {
  id: EGO_BROWSER_PLUGIN_ID,
  name: "Ego Light 内嵌浏览器",
  description:
    "插件自带独立隔离完整版 Chromium 内核（Chrome for Testing），零依赖且不影响本机已安装浏览器，支持自动启动、可见登录窗口、storageState 会话导入导出、CDP 实时画面流、@ref/定位符语义快照与 Worker MCP 工具自动挂载。",
  version: "2.1.0",
  author: "GameStudio",
  icon: "globe",
  kind: "tool",
  source: "local",
  engineTypes: [],
  capabilities: [
    "embedded_browser",
    "managed_isolated_runtime",
    "cdp_screencast",
    "mcp_browser_tools",
    "dom_snapshot",
  ],
  tags: ["内嵌浏览器", "独立内核", "CDP", "MCP"],
  priority: 220,
  defaultInstalled: true,
  defaultEnabled: true,
  removable: true,
  previewSubdirs: [],
  contributes: {
    sidebarNav: false,
    rightDockPanel: true,
    rightDockUtility: {
      id: "browser",
      label: "内置浏览器",
      icon: "globe",
      priority: 220,
      paneKind: "browser",
      keepAlive: true,
    },
    linkHandler: {
      schemes: ["http", "https"],
      priority: 220,
      surfaces: ["chat", "report", "wiki", "composer"],
    },
    previewToolbarAction: true,
    wsChannels: ["stream"],
    mcpServerName: "gs-ego-browser",
    managedRuntime: true,
  },
  settingsSchema: [
    {
      key: "runtimeMirror",
      label: "独立内核下载源",
      type: "select",
      description:
        "控制插件自行下载隔离 Chromium 便携内核（Chrome for Testing）的镜像来源，绝不读取本机浏览器。",
      defaultValue: "auto",
      options: [
        { value: "auto", label: "自动镜像（国内优先+官方回退）" },
        { value: "npmmirror", label: "国内镜像（npmmirror）" },
        { value: "official", label: "Google 官方源" },
        { value: "custom", label: "自定义镜像地址" },
      ],
    },
    {
      key: "customMirrorUrl",
      label: "自定义镜像 Base URL",
      type: "string",
      description:
        "当下载源选为「自定义镜像地址」时使用，指向包含 last-known-good-versions-with-downloads.json 的镜像根路径。",
      placeholder: "https://cdn.example.com/chrome-for-testing",
    },
    {
      key: "autoProvisionOnLaunch",
      label: "首次启动自动准备独立内核",
      type: "boolean",
      description:
        "开启后，在独立内核尚未下载时点击启动会自动下载并解压至插件私有数据目录。",
      defaultValue: true,
    },
    {
      key: "defaultUrl",
      label: "默认起始页 URL",
      type: "string",
      description: "首次启动独立内嵌浏览器时打开的默认地址。",
      defaultValue: "about:blank",
      placeholder: "http://127.0.0.1:3900",
    },
    {
      key: "autoMountWorkerMcp",
      label: "自动为 AI Worker 挂载浏览器 MCP",
      type: "boolean",
      description:
        "启用后，启动开发/QA/调研 Worker 时自动注入 gs-ego-browser MCP 工具集（严格不注入总控）。",
      defaultValue: true,
    },
    {
      key: "defaultViewport",
      label: "默认视口规格",
      type: "select",
      description: "控制独立内嵌浏览器初始渲染分辨率预设。",
      defaultValue: "desktop",
      options: [
        { value: "desktop", label: "桌面宽屏 (1280×800)" },
        { value: "tablet", label: "平板 (768×1024)" },
        { value: "mobile", label: "手机 (390×844)" },
      ],
    },
  ],
};

function findManifestFile(): string | null {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(currentDir, "../../plugins-manifests/gs.ego-browser/gs-plugin.json"),
    path.resolve(currentDir, "../../../../plugins/gs.ego-browser/gs-plugin.json"),
    path.resolve(currentDir, "../../../../../plugins/gs.ego-browser/gs-plugin.json"),
    path.resolve(currentDir, "../../../plugins/gs.ego-browser/gs-plugin.json"),
    path.resolve(process.cwd(), "plugins/gs.ego-browser/gs-plugin.json"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

/** 从物理本地插件目录 plugins/gs.ego-browser/gs-plugin.json 加载并校验清单 */
export function loadEgoBrowserManifest(): StudioPluginManifest {
  const filePath = findManifestFile();
  if (filePath) {
    const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
    return StudioPluginManifestSchema.parse(raw);
  }
  return StudioPluginManifestSchema.parse(FALLBACK_MANIFEST_RAW);
}
