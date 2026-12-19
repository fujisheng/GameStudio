import { z } from "zod";
import { ProjectEngineTypeSchema } from "./enums.js";
import { EGO_BROWSER_PLUGIN_ID } from "./ego-browser.js";

/** 统一插件 ID 规范（2-64 位小写字母、数字、点、下划线、短横线） */
export const STUDIO_PLUGIN_ID_REGEX = /^[a-z0-9][a-z0-9._-]{1,63}$/;

export const UNITY_GAME_PREVIEW_PLUGIN_ID = "gs.unity-game-preview";
export const WEB_GAME_PREVIEW_PLUGIN_ID = "gs.web-game-preview";

/** 插件类别 */
export const StudioPluginKindSchema = z.enum([
  "game_preview",
  "markdown_renderer",
  "tool",
  "engine_adapter",
]);
export type StudioPluginKind = z.infer<typeof StudioPluginKindSchema>;

/** 插件来源 */
export const StudioPluginSourceSchema = z.enum(["builtin", "local", "custom"]);
export type StudioPluginSource = z.infer<typeof StudioPluginSourceSchema>;

/** 插件运行状态 */
export const StudioPluginStatusSchema = z.enum([
  "active",
  "disabled",
  "not_installed",
  "error",
]);
export type StudioPluginStatus = z.infer<typeof StudioPluginStatusSchema>;

/** 插件配置项字段声明 */
export const PluginSettingFieldSchema = z.object({
  key: z.string().trim().min(1).max(64),
  label: z.string().trim().min(1).max(80),
  type: z.enum(["string", "boolean", "select"]),
  description: z.string().trim().max(240).optional(),
  placeholder: z.string().trim().max(200).optional(),
  defaultValue: z.union([z.string(), z.boolean()]).optional(),
  options: z
    .array(
      z.object({
        value: z.string(),
        label: z.string(),
      }),
    )
    .optional(),
});
export type PluginSettingField = z.infer<typeof PluginSettingFieldSchema>;

/** 工作室插件清单声明（前后端统一契约） */
export const StudioPluginManifestSchema = z.object({
  id: z
    .string()
    .trim()
    .regex(
      STUDIO_PLUGIN_ID_REGEX,
      "Plugin id must be 2-64 lowercase alphanumeric/._- characters",
    ),
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().min(1).max(300),
  version: z.string().trim().min(1).max(32).default("1.0.0"),
  author: z.string().trim().min(1).max(80).default("GameStudio"),
  icon: z.string().trim().min(1).max(64).default("blocks"),
  kind: StudioPluginKindSchema,
  source: StudioPluginSourceSchema.default("custom"),
  engineTypes: z.array(ProjectEngineTypeSchema).default([]),
  capabilities: z.array(z.string().trim().min(1).max(64)).default([]),
  tags: z.array(z.string().trim().min(1).max(32)).default([]),
  priority: z.number().int().min(-1000).max(1000).default(100),
  defaultInstalled: z.boolean().default(true),
  defaultEnabled: z.boolean().default(true),
  removable: z.boolean().default(true),
  previewSubdirs: z.array(z.string().trim().min(1).max(160)).default([]),
  settingsSchema: z.array(PluginSettingFieldSchema).default([]),
});
export type StudioPluginManifest = z.infer<typeof StudioPluginManifestSchema>;

/** 工作室插件持久化状态记录 */
export const StudioPluginRecordSchema = z.object({
  manifest: StudioPluginManifestSchema,
  installed: z.boolean(),
  enabled: z.boolean(),
  status: StudioPluginStatusSchema,
  config: z.record(z.unknown()),
  installedAt: z.number().nullable(),
  updatedAt: z.number(),
});
export type StudioPluginRecord = z.infer<typeof StudioPluginRecordSchema>;

/** 查询插件商店/已安装列表参数 */
export const ListStudioPluginsQuerySchema = z.object({
  kind: z.union([StudioPluginKindSchema, z.literal("all")]).optional(),
  engineType: z.union([ProjectEngineTypeSchema, z.literal("all")]).optional(),
  installedOnly: z
    .union([z.boolean(), z.enum(["1", "0", "true", "false"])])
    .optional(),
  q: z.string().trim().max(120).optional(),
});
export type ListStudioPluginsQuery = z.infer<typeof ListStudioPluginsQuerySchema>;

/** 更新插件安装/启用/配置参数 */
export const UpdateStudioPluginStateSchema = z.object({
  installed: z.boolean().optional(),
  enabled: z.boolean().optional(),
  config: z.record(z.unknown()).optional(),
});
export type UpdateStudioPluginState = z.infer<typeof UpdateStudioPluginStateSchema>;

/** 在插件商店注册新插件（用于扩展新游戏引擎预览或能力插件） */
export const RegisterStudioPluginInputSchema = z.object({
  id: z
    .string()
    .trim()
    .regex(
      STUDIO_PLUGIN_ID_REGEX,
      "Plugin id must be 2-64 lowercase alphanumeric/._- characters",
    ),
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().min(1).max(300),
  version: z.string().trim().min(1).max(32).optional(),
  author: z.string().trim().min(1).max(80).optional(),
  icon: z.string().trim().min(1).max(64).optional(),
  kind: StudioPluginKindSchema.default("game_preview"),
  engineTypes: z.array(ProjectEngineTypeSchema).min(1),
  capabilities: z.array(z.string().trim().min(1).max(64)).optional(),
  tags: z.array(z.string().trim().min(1).max(32)).optional(),
  priority: z.number().int().min(-1000).max(1000).optional(),
  previewSubdirs: z.array(z.string().trim().min(1).max(160)).optional(),
  settingsSchema: z.array(PluginSettingFieldSchema).optional(),
  autoInstall: z.boolean().optional().default(true),
  autoEnable: z.boolean().optional().default(true),
});
export type RegisterStudioPluginInput = z.infer<
  typeof RegisterStudioPluginInputSchema
>;

/** Unity 预览构建来源 */
export const UnityPreviewBuildSourceSchema = z.enum([
  "workspace_build",
  "managed_build",
  "sample_build",
]);
export type UnityPreviewBuildSource = z.infer<
  typeof UnityPreviewBuildSourceSchema
>;

/** Unity WebGL 压缩模式 */
export const UnityPreviewCompressionSchema = z.enum([
  "none",
  "gzip",
  "brotli",
  "mixed",
]);
export type UnityPreviewCompression = z.infer<
  typeof UnityPreviewCompressionSchema
>;

/** 本机发现的 Unity Editor 实例 */
export const UnityEditorInstallationSchema = z.object({
  version: z.string(),
  editorPath: z.string(),
  hasWebGLSupport: z.boolean(),
});
export type UnityEditorInstallation = z.infer<
  typeof UnityEditorInstallationSchema
>;

/** Unity WebGL 构建产物定位信息 */
export const UnityPreviewBuildInfoSchema = z.object({
  available: z.boolean(),
  source: UnityPreviewBuildSourceSchema.nullable(),
  buildDir: z.string().nullable(),
  entryFile: z.string().nullable(),
  loaderFile: z.string().nullable(),
  frameworkFile: z.string().nullable(),
  wasmFile: z.string().nullable(),
  dataFile: z.string().nullable(),
  compression: UnityPreviewCompressionSchema,
  fileCount: z.number().int().nonnegative(),
  totalSizeBytes: z.number().int().nonnegative(),
  builtAt: z.number().nullable(),
  previewUrl: z.string().nullable(),
});
export type UnityPreviewBuildInfo = z.infer<typeof UnityPreviewBuildInfoSchema>;

/** Unity WebGL 无头构建任务状态 */
export const UnityPreviewBuildJobSchema = z.object({
  status: z.enum(["idle", "building", "succeeded", "failed"]),
  startedAt: z.number().nullable(),
  finishedAt: z.number().nullable(),
  exitCode: z.number().int().nullable(),
  error: z.string().nullable(),
  logTail: z.array(z.string()),
  editorVersion: z.string().nullable(),
  outputDir: z.string().nullable(),
});
export type UnityPreviewBuildJob = z.infer<typeof UnityPreviewBuildJobSchema>;

/** Unity 工程检测与环境能力快照 */
export const UnityProjectInspectionSchema = z.object({
  isUnityProject: z.boolean(),
  workspacePath: z.string().nullable(),
  unityVersion: z.string().nullable(),
  scenes: z.array(z.string()),
  configuredBuildPath: z.string().nullable(),
  discoveredEditors: z.array(UnityEditorInstallationSchema),
  webglBuildReady: z.boolean(),
  buildSupportNote: z.string(),
});
export type UnityProjectInspection = z.infer<
  typeof UnityProjectInspectionSchema
>;

/** Unity 游戏预览插件状态响应 */
export const UnityPreviewStatusResponseSchema = z.object({
  projectId: z.string(),
  pluginId: z.string(),
  pluginInstalled: z.boolean(),
  pluginEnabled: z.boolean(),
  inspection: UnityProjectInspectionSchema,
  build: UnityPreviewBuildInfoSchema,
  buildJob: UnityPreviewBuildJobSchema,
});
export type UnityPreviewStatusResponse = z.infer<
  typeof UnityPreviewStatusResponseSchema
>;

/** 绑定/更新项目的 Unity WebGL 构建目录 */
export const UpdateUnityPreviewConfigBodySchema = z.object({
  webglBuildPath: z.string().trim().max(500).nullable(),
});
export type UpdateUnityPreviewConfigBody = z.infer<
  typeof UpdateUnityPreviewConfigBodySchema
>;

/** 触发 Unity 无头 WebGL 构建 */
export const TriggerUnityWebGLBuildBodySchema = z.object({
  editorPath: z.string().trim().max(500).optional(),
  developmentBuild: z.boolean().optional().default(false),
  scenePaths: z.array(z.string().trim().min(1)).max(32).optional(),
});
export type TriggerUnityWebGLBuildBody = z.infer<
  typeof TriggerUnityWebGLBuildBodySchema
>;

/** 生成可交互 Unity WASM 校验样本请求体 */
export const GenerateUnitySampleBodySchema = z.object({
  title: z.string().trim().min(1).max(80).optional(),
});
export type GenerateUnitySampleBody = z.infer<typeof GenerateUnitySampleBodySchema>;

/** 通用游戏预览插件状态响应（用于自定义扩展插件） */
export const CustomPluginPreviewStatusResponseSchema = z.object({
  projectId: z.string(),
  pluginId: z.string(),
  pluginInstalled: z.boolean(),
  pluginEnabled: z.boolean(),
  available: z.boolean(),
  buildDir: z.string().nullable(),
  entryFile: z.string().nullable(),
  previewUrl: z.string().nullable(),
  searchedSubdirs: z.array(z.string()),
});
export type CustomPluginPreviewStatusResponse = z.infer<
  typeof CustomPluginPreviewStatusResponseSchema
>;

/** 工作室内置插件清单目录 */
export const BUILTIN_STUDIO_PLUGIN_MANIFESTS: ReadonlyArray<StudioPluginManifest> =
  [
    StudioPluginManifestSchema.parse({
      id: UNITY_GAME_PREVIEW_PLUGIN_ID,
      name: "Unity 游戏预览",
      description:
        "在应用内通过独立 WebGL/WASM 沙箱预览 Unity 游戏，支持自动探测 WebGL 构建、一键无头构建与交互校验示例。",
      version: "1.0.0",
      author: "GameStudio",
      icon: "gamepad",
      kind: "game_preview",
      source: "builtin",
      engineTypes: ["unity"],
      capabilities: [
        "webgl_sandbox",
        "wasm_runtime",
        "webgl_headless_build",
        "unity_project_inspector",
        "sample_verification",
      ],
      tags: ["Unity", "WebGL", "WASM", "游戏预览"],
      priority: 200,
      defaultInstalled: true,
      defaultEnabled: true,
      removable: true,
      previewSubdirs: [
        "Builds/WebGL",
        "Build/WebGL",
        "WebGL",
        "WebGLBuild",
        "build/webgl",
        "dist/webgl",
      ],
      settingsSchema: [
        {
          key: "unityEditorPath",
          label: "Unity Editor 路径覆盖",
          type: "string",
          description:
            "可选：手动指定 Unity Editor 可执行文件（用于触发无头 WebGL 打包）。",
          placeholder:
            "/Applications/Unity/Hub/Editor/6000.3.22f1/Unity.app/Contents/MacOS/Unity",
        },
        {
          key: "defaultBuildSubdir",
          label: "默认 WebGL 构建子目录",
          type: "string",
          description: "未单独绑定目录时优先扫描的相对子目录名称。",
          defaultValue: "Builds/WebGL",
          placeholder: "Builds/WebGL",
        },
        {
          key: "preferCompression",
          label: "首选 WebGL 压缩格式",
          type: "select",
          description: "提示 Unity 无头打包及静态沙箱优先使用的产物格式。",
          defaultValue: "gzip",
          options: [
            { value: "gzip", label: "Gzip (.gz)" },
            { value: "brotli", label: "Brotli (.br)" },
            { value: "none", label: "不压缩" },
          ],
        },
      ],
    }),
    StudioPluginManifestSchema.parse({
      id: WEB_GAME_PREVIEW_PLUGIN_ID,
      name: "Web 游戏预览",
      description:
        "基于严格 CSP 隔离沙箱实时试玩 HTML5 / Canvas / Three.js 网页游戏，支持多端视口比例切换与 QA 截图核验。",
      version: "1.0.0",
      author: "GameStudio",
      icon: "globe",
      kind: "game_preview",
      source: "builtin",
      engineTypes: ["web"],
      capabilities: ["html5_sandbox", "viewport_presets", "qa_screenshots"],
      tags: ["Web", "HTML5", "游戏预览"],
      priority: 200,
      defaultInstalled: true,
      defaultEnabled: true,
      removable: true,
      previewSubdirs: ["dist", "build", "."],
      settingsSchema: [],
    }),
    StudioPluginManifestSchema.parse({
      id: EGO_BROWSER_PLUGIN_ID,
      name: "Ego Light 内嵌浏览器",
      description:
        "复用本机 Ego Lite Chromium 内核并以 GameStudio 极简原生界面内嵌呈现，支持独立无头内核/复用本机登录态双模式、实时 CDP 画面流交互与 Worker MCP 工具自动挂载。",
      version: "1.0.0",
      author: "GameStudio",
      icon: "globe",
      kind: "tool",
      source: "builtin",
      engineTypes: [],
      capabilities: [
        "embedded_browser",
        "cdp_screencast",
        "ego_cli_bridge",
        "mcp_browser_tools",
        "dom_snapshot",
      ],
      tags: ["Ego Light", "内嵌浏览器", "CDP", "MCP"],
      priority: 220,
      defaultInstalled: true,
      defaultEnabled: true,
      removable: true,
      previewSubdirs: [],
      settingsSchema: [
        {
          key: "mode",
          label: "默认运行模式",
          type: "select",
          description:
            "「独立内嵌内核」零弹窗纯内核嵌入 GameStudio；「复用本机 Ego」连接已运行桌面版 Ego Lite 的登录态与 TaskSpace。",
          defaultValue: "embedded_kernel",
          options: [
            { value: "embedded_kernel", label: "独立内嵌内核（推荐）" },
            { value: "attach_local", label: "复用本机 Ego 登录态" },
          ],
        },
        {
          key: "executablePath",
          label: "Ego Lite 内核路径覆盖",
          type: "string",
          description:
            "可选：留空则自动探测本机已安装的 Ego Lite（未安装时回退探测 Chromium/Chrome）。",
          placeholder: "/Applications/ego lite.app/Contents/MacOS/ego lite",
        },
        {
          key: "cliPath",
          label: "ego-browser CLI 路径覆盖",
          type: "string",
          description: "可选：用于桥接本机 Ego Lite TaskSpace 与命名实例。",
          placeholder: "~/.local/bin/ego-browser",
        },
        {
          key: "defaultUrl",
          label: "默认起始页 URL",
          type: "string",
          description: "首次启动内嵌浏览器时打开的默认地址。",
          defaultValue: "about:blank",
          placeholder: "http://127.0.0.1:3900",
        },
        {
          key: "autoMountWorkerMcp",
          label: "自动为 AI Worker 挂载浏览器 MCP",
          type: "boolean",
          description:
            "启用后，GameStudio 会在启动开发/QA/调研 Worker 时自动注入 gs-ego-browser MCP 工具集（严格不注入总控）。",
          defaultValue: true,
        },
        {
          key: "defaultViewport",
          label: "默认视口规格",
          type: "select",
          description: "控制内嵌内核初始渲染分辨率预设。",
          defaultValue: "desktop",
          options: [
            { value: "desktop", label: "桌面宽屏 (1280×800)" },
            { value: "tablet", label: "平板 (768×1024)" },
            { value: "mobile", label: "手机 (390×844)" },
          ],
        },
      ],
    }),
  ];
