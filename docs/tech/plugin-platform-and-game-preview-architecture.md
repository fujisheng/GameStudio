---
status: canonical
version: 1.0
doc_type: architecture
wiki: true
---

# GameStudio 统一插件平台、插件商店与游戏预览扩展架构规范

本文档给出 GameStudio 对既有插件化机制的工程评估结论，并定义全栈统一插件平台（`@gamestudio/protocol` + 服务端 SQLite 注册表 + 设置中心插件 Store + 游戏预览插件总线）以及内置插件 **「Unity 游戏预览」**（`gs.unity-game-preview`）的长期架构契约与扩展指南。

## 1. 既有插件化机制评估结论

| 评估维度 | 既有机制（`markdown-plugins`） | 评估结论与演进方向 |
| :--- | :--- | :--- |
| **定位与能力边界** | 仅覆盖前端 Markdown 富内容渲染（`gs.diagram` / `gs.media-player` / `gs.callout` / `gs.math` / `gs.attachment-links` / `gs.code-script`），状态仅存于浏览器 `localStorage` | 保留 `MarkdownPluginRegistry` 接口、错误边界（`PluginErrorBoundary`）与设置开关完全向后兼容；在其之上扩展统一全栈插件平台，服务游戏预览、引擎适配与研发工具 |
| **状态持久化与服务端联动** | 纯前端态，服务端无法感知插件启停、配置或为插件暴露专属沙箱路由与构建管线 | 新增 SQLite 持久化表 `studio_plugins` 与 `project_plugin_configs`（`023_studio_plugins.sql`），由 `StudioPluginService` 统一维护安装、启用、配置与自定义注册表 |
| **设置中心落位与约束兼容** | 设置中心受硬约束锁定为 5 分类（`general / dispatch / efficiency / network / account`），禁止新增第 6 个顶层 Tab 或打破极简页脚收口 | 在 `常规与外观`（`general`）内新增独立卡片 **「插件 Store 与管理」**（`settings-plugin-store-card`，锚点 `#plugin-store`），位于既有「内容渲染插件」上方，零破坏 5 分类与三栏几何 |
| **多游戏插件扩展能力** | 仅支持源码内 `register()` | 同时支持**代码级贡献**（实现 `GamePreviewPlugin` 并注册至 `defaultGamePreviewPluginRegistry`）与**零代码 Store 注册**（`POST /api/plugins/register` + `CustomGamePreviewPlugin` 通用适配器） |

## 2. 统一插件平台契约与生命周期

### 2.1 协议契约（`packages/protocol/src/plugins.ts`）

- **插件类型（`StudioPluginKind`）**：`game_preview | markdown_renderer | tool | engine_adapter`
- **插件来源（`StudioPluginSource`）**：`builtin | local | custom`
- **运行状态（`StudioPluginStatus`）**：`active | disabled | not_installed | error`
- **清单规范（`StudioPluginManifestSchema`）**：包含 `id`（`^[a-z0-9][a-z0-9._-]{1,63}$`）、`name`、`description`、`version`、`author`、`icon`、`kind`、`source`、`engineTypes`、`capabilities`、`tags`、`priority`、`defaultInstalled`、`defaultEnabled`、`removable`、`previewSubdirs` 与声明式配置项 `settingsSchema`。

### 2.2 插件商店与管理状态机

```mermaid
stateDiagram-v2
    [*] --> not_installed: 注册但未安装
    [*] --> active: 内置/注册自动安装并启用
    not_installed --> active: 安装并启用
    active --> disabled: 禁用
    disabled --> active: 启用
    active --> not_installed: 卸载（强置 enabled=false）
    disabled --> not_installed: 卸载
    not_installed --> not_installed: 启用请求返回 409 PLUGIN_NOT_INSTALLED
```

- **HTTP 接口（`apps/server/src/http/routes/plugins.routes.ts`）**：
  - `GET /api/plugins`：支持按 `kind`、`engineType`、`installedOnly` 与关键词 `q` 检索插件目录；
  - `PATCH /api/plugins/:pluginId`：修改 `installed` / `enabled` / `config`（需 `governance_manage` 权限）；
  - `POST /api/plugins/register`：向商店注册新的游戏预览插件（需 `governance_manage` 权限，冲突 ID 返回 `409`）；
  - `DELETE /api/plugins/:pluginId`：移除自定义插件（内置插件返回 `400 BUILTIN_PLUGIN_IMMUTABLE` 保护）。

## 3. 内置插件「Unity 游戏预览」（`gs.unity-game-preview`）架构与路径选型

### 3.1 技术路径对比与选型结论

| 备选路径 | 跨端覆盖（Web / 桌面 / 移动） | 部署依赖与安全隔离 | 最终决策 |
| :--- | :--- | :--- | :--- |
| **Unity WebGL/WASM 沙箱 + 无头构建管线 + 交互校验样本** | 全端原生一致（浏览器 `<iframe>` 即可运行） | 零额外本地进程转发，可复刻严格剥离 Cookie 的独立沙箱网关 | **选定路径** |
| **本地原生进程 / 像素流推流模拟器** | 移动端与远程中转依赖高带宽推流与编码器，桌面跨架构兼容弱 | 需常驻原生桌面图形宿主并穿透输入事件 | 不作为主路径 |

### 3.2 核心工作流与构建定位顺序

`UnityPreviewService`（`apps/server/src/services/unity-preview-service.ts`）对 `unity` 工程提供四级发现与运行闭环：

1. **工程体检（`inspectUnityProject`）**：读取 `ProjectSettings/ProjectVersion.txt`、`EditorBuildSettings.asset` 与 `Assets/**/*.unity` 场景，扫描本机 Unity Editor 安装路径并核验 `PlaybackEngines/WebGLSupport` 模块是否就绪；
2. **WebGL 产物四级优先级定位（`locateWebGLBuild`）**：
   1. 项目级显式绑定目录（`project_plugin_configs.webglBuildPath`）；
   2. 工程工作区常见相对子目录（全局配置 `defaultBuildSubdir` 优先，其次 `Builds/WebGL`、`Build/WebGL`、`WebGL`、`WebGLBuild`、`build/webgl`、`dist/webgl`）；
   3. 托管无头构建产物目录（`${STUDIO_DATA_DIR}/unity-previews/<projectId>/managed-webgl`）；
   4. 一键生成的交互校验样本目录（`${STUDIO_DATA_DIR}/unity-previews/<projectId>/sample-webgl`）；
3. **无头 WebGL 打包（`POST /api/projects/:projectId/plugins/unity-preview/build`）**：自动在缺少构建入口时注入 `Assets/Editor/GameStudioWebGLBuilder.cs`，以 `-batchmode -quit -nographics -buildTarget WebGL` 异步执行打包并轮询日志尾；
4. **可运行 WASM 校验样本（`POST /api/projects/:projectId/plugins/unity-preview/sample`）**：生成符合 Unity WebGL 规范目录结构（`index.html`、`TemplateData/style.css`、`Build/*.loader.js`、`Build/*.framework.js`、`Build/*.data` 与真实可执行 `Build/GameStudioSample.wasm` 模块），在尚未安装 Unity WebGL Support 时亦可立即验证全链路渲染、用户输入与 `postMessage` 遥测（`gs-unity-preview:telemetry`）。

### 3.3 WebGL 沙箱安全边界与编码映射

- **与既有 `/sandbox/projects/:projectId/preview` 隔离**：原有 `SANDBOX_CSP_HEADER`（`connect-src 'none'`）保持零改动；Unity 与自定义游戏预览采用独立网关 `/sandbox/projects/:projectId/plugins/unity-preview/` 与 `/sandbox/projects/:projectId/plugins/:pluginId/preview/`。
- **插件启停门禁**：当 `gs.unity-game-preview` 被禁用或卸载时，沙箱网关直接拦截并返回 `403 PLUGIN_DISABLED`，前端展示引导跳转设置中心插件 Store 的空态卡片。
- **Cookie 剥离与前缀限定 CSP**：沙箱子作用域 `onRequest` 强制删除 `Cookie` 头并拒绝 `..` / `%2e%2e` / `\` 路径穿越；`applyWebGlSandboxSecurityHeaders` 仅向当前项目插件沙箱 URL 前缀开放 `default-src` / `connect-src` 与 `'wasm-unsafe-eval'`（配合 `Access-Control-Allow-Origin: *` 与 `Cross-Origin-Resource-Policy: cross-origin` 以兼容无 `allow-same-origin` 的 `<iframe sandbox="allow-scripts allow-pointer-lock">`）。
- **尾部斜杠重定向与压缩 MIME 映射**：无尾部斜杠请求自动 `302` 重定向至带 `/` 路径，确保 `Build/*` 相对资源路径正确解析；`resolveWebGlMimeAndEncoding` 准确输出 `.wasm`（`application/wasm`）、`.js`（`application/javascript; charset=utf-8`）、`.br`（`Content-Encoding: br`）、`.gz`（`Content-Encoding: gzip`）及带 Gzip 魔数（`0x1f 0x8b`）的 `.unityweb` 响应头。

## 4. 后续新增其他游戏预览插件扩展指南

后续新增 Godot、Unreal、Cocos 或自定义引擎预览插件可通过两种方式零侵入接入：

1. **Store 运行时零代码扩展**：在设置中心「插件 Store 与管理 → 注册插件」表单（或调用 `POST /api/plugins/register`）填写 `id`、`name`、`engineTypes` 与导出产物扫描子目录（如 `["export/web"]`）。服务端自动托管 `/sandbox/projects/:projectId/plugins/:pluginId/preview/` 网关，前端由 `CustomGamePreviewPlugin` 适配器自动承接对应 `engineType` 的「预览」页签。
2. **代码级深度定制插件**：在 `apps/web/src/lib/plugins/builtin/` 新增 `<Engine>GamePreviewPlugin.tsx` 并实现 `GamePreviewPlugin` 接口（`match` 与 `renderStage`），在 `apps/web/src/lib/plugins/index.ts` 调用 `defaultGamePreviewPluginRegistry.register(...)`；渲染阶段自动受 `PluginErrorBoundary` 故障隔离保护，并受服务端 `studio_plugins` 开关统一控制。
