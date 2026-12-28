import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  BUILTIN_BROWSER_PLUGIN_ID,
  StudioPluginManifestSchema,
  type StudioPluginManifest,
} from "@gamestudio/protocol";

const FALLBACK_MANIFEST_RAW = {
  id: BUILTIN_BROWSER_PLUGIN_ID,
  name: "内置浏览器",
  description:
    "插件自带独立隔离完整版 Chromium 内核（Chrome for Testing / Electron 原生直渲），零依赖且不影响本机已安装浏览器，支持自动启动、独立登录窗口、storageState 会话导入导出、CDP 实时画面流与 AI 后台空间协同。",
  version: "3.0.0",
  author: "GameStudio",
  icon: "globe",
  kind: "tool",
  source: "local",
  engineTypes: [],
  capabilities: [
    "embedded_browser",
    "managed_isolated_runtime",
    "cdp_screencast",
    "cli_browser_tools",
    "dom_snapshot",
  ],
  tags: ["内置浏览器", "独立内核", "CDP", "AI 空间"],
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
      description: "首次启动内置浏览器时打开的默认地址。",
      defaultValue: "about:blank",
      placeholder: "http://127.0.0.1:3900",
    },
    {
      key: "autoInjectWorkerCli",
      label: "自动为 AI Worker 注入 gs-browser CLI",
      type: "boolean",
      description:
        "启用后，启动开发/QA/集成 Worker 时自动注入 gs-browser CLI 与短期会话令牌（严禁注入总控与无 Shell 的方案探索角色）。",
      defaultValue: true,
    },
    {
      key: "shareUserSessionByDefault",
      label: "AI 空间默认共享用户登录态",
      type: "boolean",
      description:
        "开启后，AI 后台空间默认复用插件独立 Profile 登录态（禁止导出 Cookie 与访问密码库）；关闭则默认创建空白隔离会话。",
      defaultValue: true,
    },
    {
      key: "defaultViewport",
      label: "默认视口规格",
      type: "select",
      description: "控制内置浏览器初始渲染分辨率预设。",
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
    path.resolve(currentDir, "../../plugins-manifests/gs.browser/gs-plugin.json"),
    path.resolve(currentDir, "../../../../plugins/gs.browser/gs-plugin.json"),
    path.resolve(currentDir, "../../../../../plugins/gs.browser/gs-plugin.json"),
    path.resolve(currentDir, "../../../plugins/gs.browser/gs-plugin.json"),
    path.resolve(process.cwd(), "plugins/gs.browser/gs-plugin.json"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

/** 从物理本地插件目录 plugins/gs.browser/gs-plugin.json 加载并校验清单 */
export function loadBuiltinBrowserManifest(): StudioPluginManifest {
  const filePath = findManifestFile();
  if (filePath) {
    try {
      const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
      return StudioPluginManifestSchema.parse(raw);
    } catch {
      // Fall back to embedded manifest when local gs-plugin.json is unreadable or corrupt
    }
  }
  return StudioPluginManifestSchema.parse(FALLBACK_MANIFEST_RAW);
}
