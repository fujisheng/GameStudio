import { z } from "zod";
import { ProjectEngineTypeSchema } from "./enums.js";

/** 统一插件 ID 规范（2-64 位小写字母、数字、点、下划线、短横线） */
export const STUDIO_PLUGIN_ID_REGEX = /^[a-z0-9][a-z0-9._-]{1,63}$/;

export const UNITY_GAME_PREVIEW_PLUGIN_ID = "gs.unity-game-preview";
export const WEB_GAME_PREVIEW_PLUGIN_ID = "gs.web-game-preview";

export const MARKDOWN_DIAGRAM_PLUGIN_ID = "gs.diagram";
export const MARKDOWN_MEDIA_PLAYER_PLUGIN_ID = "gs.media-player";
export const MARKDOWN_CALLOUT_PLUGIN_ID = "gs.callout";
export const MARKDOWN_MATH_PLUGIN_ID = "gs.math";
export const MARKDOWN_ATTACHMENT_LINKS_PLUGIN_ID = "gs.attachment-links";
export const MARKDOWN_CODE_SCRIPT_PLUGIN_ID = "gs.code-script";

export const BUILTIN_MARKDOWN_RENDERER_PLUGIN_IDS = [
  MARKDOWN_DIAGRAM_PLUGIN_ID,
  MARKDOWN_MEDIA_PLAYER_PLUGIN_ID,
  MARKDOWN_CALLOUT_PLUGIN_ID,
  MARKDOWN_MATH_PLUGIN_ID,
  MARKDOWN_ATTACHMENT_LINKS_PLUGIN_ID,
  MARKDOWN_CODE_SCRIPT_PLUGIN_ID,
] as const;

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

/** 插件声明的右侧常驻工具栏入口贡献 */
export const StudioPluginRightDockUtilitySchema = z.object({
  id: z.string().trim().min(1).max(64),
  label: z.string().trim().min(1).max(64),
  icon: z.string().trim().min(1).max(64).default("blocks"),
  priority: z.number().int().min(-1000).max(1000).default(100),
  paneKind: z.string().trim().min(1).max(64).optional(),
  keepAlive: z.boolean().default(true),
});
export type StudioPluginRightDockUtility = z.infer<
  typeof StudioPluginRightDockUtilitySchema
>;

/** 插件声明的外部链接接管贡献 */
export const StudioPluginLinkHandlerSchema = z.object({
  schemes: z.array(z.string().trim().min(1).max(32)).min(1),
  priority: z.number().int().min(-1000).max(1000).default(100),
  surfaces: z
    .array(z.enum(["chat", "report", "wiki", "composer"]))
    .default(["chat", "report", "wiki", "composer"]),
});
export type StudioPluginLinkHandler = z.infer<
  typeof StudioPluginLinkHandlerSchema
>;

/** 插件声明式宿主扩展点贡献契约（向后兼容 v1 清单） */
export const StudioPluginContributesSchema = z.object({
  sidebarNav: z.boolean().optional(),
  rightDockPanel: z.boolean().optional(),
  rightDockUtility: StudioPluginRightDockUtilitySchema.optional(),
  linkHandler: StudioPluginLinkHandlerSchema.optional(),
  previewToolbarAction: z.boolean().optional(),
  wsChannels: z.array(z.string().trim().min(1).max(64)).optional(),
  mcpServerName: z.string().trim().min(1).max(64).optional(),
  managedRuntime: z.boolean().optional(),
});
export type StudioPluginContributes = z.infer<
  typeof StudioPluginContributesSchema
>;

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
  contributes: StudioPluginContributesSchema.optional(),
  serverEntry: z.string().trim().min(1).max(240).optional(),
  uiEntry: z.string().trim().min(1).max(240).optional(),
  cliEntry: z.string().trim().min(1).max(240).optional(),
  apiVersion: z.string().trim().min(1).max(32).optional(),
  permissions: z.array(z.string().trim().min(1).max(64)).max(64).optional(),
  checksum: z.string().trim().min(1).max(128).optional(),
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

/** 在插件商店注册新插件（用于扩展新游戏引擎预览、工具或 Markdown 渲染插件） */
export const RegisterStudioPluginInputSchema = z
  .object({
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
    engineTypes: z.array(ProjectEngineTypeSchema).optional().default([]),
    capabilities: z.array(z.string().trim().min(1).max(64)).optional(),
    tags: z.array(z.string().trim().min(1).max(32)).optional(),
    priority: z.number().int().min(-1000).max(1000).optional(),
    previewSubdirs: z.array(z.string().trim().min(1).max(160)).optional(),
    settingsSchema: z.array(PluginSettingFieldSchema).optional(),
    contributes: StudioPluginContributesSchema.optional(),
    serverEntry: z.string().trim().min(1).max(240).optional(),
    uiEntry: z.string().trim().min(1).max(240).optional(),
    cliEntry: z.string().trim().min(1).max(240).optional(),
    apiVersion: z.string().trim().min(1).max(32).optional(),
    permissions: z.array(z.string().trim().min(1).max(64)).max(64).optional(),
    checksum: z.string().trim().min(1).max(128).optional(),
    autoInstall: z.boolean().optional().default(true),
    autoEnable: z.boolean().optional().default(true),
  })
  .superRefine((val, ctx) => {
    if (val.kind === "game_preview" && val.engineTypes.length < 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.too_small,
        minimum: 1,
        type: "array",
        inclusive: true,
        path: ["engineTypes"],
        message: "game_preview plugin requires at least 1 engineType",
      });
    }
  });
export type RegisterStudioPluginInput = z.infer<
  typeof RegisterStudioPluginInputSchema
>;
export type RegisterStudioPluginRawInput = z.input<
  typeof RegisterStudioPluginInputSchema
>;

/** 项目级插件配置更新请求体（默认全量替换，replace=false 支持局部合并，值为 null 时删除键） */
export const UpdateProjectPluginConfigBodySchema = z.object({
  config: z.record(z.unknown()),
  replace: z.boolean().optional().default(true),
});
export type UpdateProjectPluginConfigBody = z.infer<
  typeof UpdateProjectPluginConfigBodySchema
>;

/** 项目级插件配置响应体 */
export const ProjectPluginConfigResponseSchema = z.object({
  projectId: z.string(),
  pluginId: z.string(),
  config: z.record(z.unknown()),
  updatedAt: z.number().nullable(),
});
export type ProjectPluginConfigResponse = z.infer<
  typeof ProjectPluginConfigResponseSchema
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
  /** 实际包含 Assets/ 与 ProjectSettings/ 的 Unity 工程绝对路径（支持 UnityClient/ 等子目录） */
  unityProjectPath: z.string().nullable().optional(),
  /** 若 Unity 工程位于工作区子目录内，记录相对子目录名（如 "UnityClient"） */
  unityProjectSubdir: z.string().nullable().optional(),
  unityVersion: z.string().nullable(),
  scenes: z.array(z.string()),
  configuredBuildPath: z.string().nullable(),
  discoveredEditors: z.array(UnityEditorInstallationSchema),
  webglBuildReady: z.boolean(),
  standaloneBuildReady: z.boolean().optional(),
  editorRunning: z.boolean().optional(),
  bridgeInstalled: z.boolean().optional(),
  defaultScreenWidth: z.number().int().positive().nullable().optional(),
  defaultScreenHeight: z.number().int().positive().nullable().optional(),
  defaultOrientation: z.enum(["landscape", "portrait"]).nullable().optional(),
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
        "支持「原生实时画面推流（附着 Editor / 后台无头 Standalone Player）」与「独立 WebGL/WASM 沙箱」双模预览 Unity 游戏，内置子目录工程自动识别与 Worker QA MCP 观测工具。",
      version: "2.0.0",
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
        "native_live_stream",
        "editor_attach",
        "standalone_player",
        "input_injection",
        "mcp_unity_tools",
      ],
      tags: ["Unity", "原生实时推流", "WebGL", "WASM", "游戏预览"],
      priority: 200,
      defaultInstalled: true,
      defaultEnabled: true,
      removable: true,
      previewSubdirs: [
        "Builds/WebGL",
        "Build/WebGL",
        ".gamestudio/preview",
        "artifacts/builds/webgl",
        "artifacts/builds/WebGL",
        "UnityClient/Builds/WebGL",
        "UnityClient/Build/WebGL",
        "WebGL",
        "WebGLBuild",
        "build/webgl",
        "dist/webgl",
      ],
      contributes: {
        wsChannels: ["live"],
        mcpServerName: "gs-unity-preview",
      },
      settingsSchema: [
        {
          key: "unityEditorPath",
          label: "Unity Editor 路径覆盖",
          type: "string",
          description:
            "可选：手动指定 Unity Editor 可执行文件（用于触发无头 WebGL / Standalone 打包）。",
          placeholder:
            "/Applications/Unity/Hub/Editor/6000.3.22f1/Unity.app/Contents/MacOS/Unity",
        },
        {
          key: "defaultPreviewMode",
          label: "默认预览模式",
          type: "select",
          description: "控制进入 Unity 预览视图时的默认模式（实时原生推流或 WebGL 沙箱）。",
          defaultValue: "live",
          options: [
            { value: "auto", label: "自动（原生实时推流优先，支持随时切 WebGL）" },
            { value: "live", label: "原生实时推流 (Live)" },
            { value: "webgl", label: "WebGL / WASM 沙箱" },
          ],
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
        {
          key: "autoMountWorkerMcp",
          label: "自动为 AI Worker 挂载 Unity 预览 MCP",
          type: "boolean",
          description: "启用后，启动开发/QA Worker 时自动注入 gs-unity-preview MCP 实时操控与截图工具（严禁注入总控）。",
          defaultValue: true,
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
      id: MARKDOWN_DIAGRAM_PLUGIN_ID,
      name: "架构图与流程图",
      description:
        "本地离线将 Mermaid（flowchart / state / sequence / class / er）与 architecture JSON 渲染为交互式 SVG 图表。",
      version: "1.0.0",
      author: "GameStudio",
      icon: "network",
      kind: "markdown_renderer",
      source: "builtin",
      engineTypes: [],
      capabilities: ["markdown_codeblock", "mermaid_svg", "architecture_diagram"],
      tags: ["Mermaid", "架构图", "SVG"],
      priority: 180,
      defaultInstalled: true,
      defaultEnabled: true,
      removable: false,
      previewSubdirs: [],
      settingsSchema: [],
    }),
    StudioPluginManifestSchema.parse({
      id: MARKDOWN_MEDIA_PLAYER_PLUGIN_ID,
      name: "音视频与图片预览",
      description:
        "自动识别文档与对话中的视频、音频及工作区相对图片，支持 Range 流式内联播放、灯箱预览与失败降级。",
      version: "1.0.0",
      author: "GameStudio",
      icon: "video",
      kind: "markdown_renderer",
      source: "builtin",
      engineTypes: [],
      capabilities: [
        "markdown_preprocess",
        "markdown_embed",
        "markdown_media_player",
      ],
      tags: ["视频", "音频", "图片"],
      priority: 170,
      defaultInstalled: true,
      defaultEnabled: true,
      removable: false,
      previewSubdirs: [],
      settingsSchema: [],
    }),
    StudioPluginManifestSchema.parse({
      id: MARKDOWN_CALLOUT_PLUGIN_ID,
      name: "提示与折叠块",
      description:
        "支持 GitHub Alert（NOTE / TIP / IMPORTANT / WARNING / CAUTION）提示框与 details 可折叠详情块。",
      version: "1.0.0",
      author: "GameStudio",
      icon: "info",
      kind: "markdown_renderer",
      source: "builtin",
      engineTypes: [],
      capabilities: [
        "markdown_preprocess",
        "markdown_blockquote",
        "markdown_details",
      ],
      tags: ["Alert", "提示框", "折叠块"],
      priority: 160,
      defaultInstalled: true,
      defaultEnabled: true,
      removable: false,
      previewSubdirs: [],
      settingsSchema: [],
    }),
    StudioPluginManifestSchema.parse({
      id: MARKDOWN_MATH_PLUGIN_ID,
      name: "数学公式渲染",
      description:
        "离线解析行内 $...$ 与块级 $$...$$ / math（LaTeX / KaTeX）数学公式，支持分式、根式、上下标与希腊字母。",
      version: "1.0.0",
      author: "GameStudio",
      icon: "sparkles",
      kind: "markdown_renderer",
      source: "builtin",
      engineTypes: [],
      capabilities: ["markdown_preprocess", "markdown_math", "latex_render"],
      tags: ["LaTeX", "KaTeX", "数学公式"],
      priority: 150,
      defaultInstalled: true,
      defaultEnabled: true,
      removable: false,
      previewSubdirs: [],
      settingsSchema: [],
    }),
    StudioPluginManifestSchema.parse({
      id: MARKDOWN_ATTACHMENT_LINKS_PLUGIN_ID,
      name: "文档内链与附件",
      description:
        "支持文档内锚点跳转、工作区 .md 跨文档一键直达与安全附件下载卡片。",
      version: "1.0.0",
      author: "GameStudio",
      icon: "paperclip",
      kind: "markdown_renderer",
      source: "builtin",
      engineTypes: [],
      capabilities: [
        "markdown_link",
        "wiki_internal_link",
        "attachment_card",
      ],
      tags: ["Wiki 内链", "附件卡片", "锚点"],
      priority: 140,
      defaultInstalled: true,
      defaultEnabled: true,
      removable: false,
      previewSubdirs: [],
      settingsSchema: [],
    }),
    StudioPluginManifestSchema.parse({
      id: MARKDOWN_CODE_SCRIPT_PLUGIN_ID,
      name: "代码高亮与脚本",
      description:
        "支持 Shell / TS / C# / Python / Lua / Shader / Diff 语法高亮、行号、换行、长块折叠与一键导出。",
      version: "1.0.0",
      author: "GameStudio",
      icon: "file-code",
      kind: "markdown_renderer",
      source: "builtin",
      engineTypes: [],
      capabilities: ["markdown_codeblock", "syntax_highlight", "diff_render"],
      tags: ["代码高亮", "Diff", "脚本"],
      priority: 100,
      defaultInstalled: true,
      defaultEnabled: true,
      removable: false,
      previewSubdirs: [],
      settingsSchema: [],
    }),
  ];
