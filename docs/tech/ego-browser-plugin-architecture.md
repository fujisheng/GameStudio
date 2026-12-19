---
status: canonical
version: 1.0
doc_type: architecture
wiki: true
---

# Ego Light 内嵌浏览器插件架构与 CDP / MCP 集成规范（`gs.ego-browser`）

本文档沉淀 GameStudio 浏览器操作场景调研、本机已安装 Ego Lite 与内嵌内核的技术选型结论，以及内置工具插件 **`gs.ego-browser`（Ego Light 内嵌浏览器）** 的前后端契约、双模内核架构、CDP 画面流交互、MCP 自动挂载与安全隔离规范。

---

## 1. 场景盘点与「本机已安装 vs 内嵌内核」选型结论

### 1.1 GameStudio 中需要浏览器能力的四类核心场景

| 场景 | 既有做法局限 | 接入 `gs.ego-browser` 后的能力跃迁 |
| :--- | :--- | :--- |
| **游戏与 Web 应用实时预览** | `<iframe>` 受跨源 `X-Frame-Options` / `CSP frame-ancestors` 限制，无法查看 Console / DOM / CDP 调试信息 | 在项目「预览」页一键送入 Ego 内嵌浏览器，突破跨源限制并实时查 Console / 语义快照 / 原生 CDP |
| **AI Worker 网页联调与调研** | Worker 缺少统一受控的浏览器 MCP 工具，且制作人无法直观看到 AI 正在操作的页面 | 插件启用时自动为 Worker / Explorer / Integrator 注入 `gs-ego-browser` MCP（12 工具），制作人在右侧停靠画布同步观看并随时接管 |
| **QA 自动化试玩与截图留证** | 各自寻找本机 Playwright / Chromium，状态与工作台隔离 | 共用外置盘隔离 Profile 与统一截图/语义快照/Console 收集接口 |
| **日常边聊边查（类 Codex 内嵌浏览器）** | 频繁切换外部浏览器窗口打断对话上下文 | 桌面端右侧并排停靠（与 `ExecutionInspectorDrawer` 互斥、严守非遮挡三栏几何），支持随时展开宽幅或收起 |

### 1.2 选型对比与最终决策

经对本机 `/Applications/ego lite.app`（`ego-browser 0.6.5.30` / Chromium `158.0.8127.89`）与 `ego-browser` CLI 实机验证：

| 候选方案 | 优点 | 缺点 | 结论 |
| :--- | :--- | :--- | :---: |
| **方案 A：复用本机 Ego Lite 内核 + 双模运行（独立无头内嵌内核 / 本机登录态协同）+ GameStudio 自研极简表现层 + CDP/MCP 桥接** | 零重复下载 270MB+ 内核；`--headless=new --remote-debugging-port=0 --ego-server-name=...` 可在 <1s 内零弹窗拉起独立内核并同时打通 CDP 与命名 CLI；同时支持按需切换 `attach_local` 复用已登录桌面 Ego Lite 的 Cookie 与 TaskSpace；Web / 桌面端全端一致 | Screencast 视频流相比原生子 WebView 有轻微帧编码延迟（对研发调试/浏览/表单/UI 审查完全流畅） | **选定方案** |
| **方案 B：在安装包内置完整 Chromium / CEF 二进制** | 脱离本机安装依赖 | 安装包体积暴涨 280MB+，与本机已装 Ego Lite 版本割裂 | 否决 |
| **方案 C：仅用前端 `<iframe>` 包装网页** | 实现成本极低 | 无法打开绝大多数外部站点（响应头拦截），无 CDP / Console / AXTree / MCP | 否决 |
| **方案 D：仅在 Tauri 桌面端叠加原生 WebView** | 桌面端 60fps 渲染极佳 | 无法覆盖 Web/PWA 浏览器端，且 macOS WebKit 无 Chrome CDP 与 Ego CLI 生态 | 留作未来桌面端渲染加速可选项 |

---

## 2. 总体架构与双模运行机制

```mermaid
flowchart LR
    subgraph UI["GameStudio 前端表现层（--gs-* 极简壳）"]
        Nav["左树入口 / 预览页快捷按钮"]
        Dock["EgoBrowserDockDrawer\n(右侧并排停靠 / 宽幅切换)"]
        Canvas["高清交互 Canvas\n(Screencast + 键鼠透传)"]
        Dev["Console / @ref 快照 / CDP & MCP"]
    end

    subgraph Server["GameStudio 控制面服务端"]
        PluginReg["StudioPluginService\n(gs.ego-browser 启停门禁)"]
        EgoSvc["EgoBrowserService"]
        Rest["/api/plugins/ego-browser/*"]
        Ws["/ws/plugin/ego-browser"]
        McpGw["SchedulingMcpGateway\n(/mcp/ego-browser/:token)"]
    end

    subgraph Kernel["本机已安装 Ego Lite 复用层"]
        Headless["模式1: embedded_kernel\nego lite --headless=new\n--remote-debugging-port=0\n--user-data-dir=<外置盘>\n--ego-server-name=gamestudio-*"]
        LocalCli["模式2: attach_local\nego-browser nodejs CLI\n复用本机已登录 TaskSpace"]
    end

    subgraph Agents["ACP AI 会话"]
        Worker["Worker / Explorer / Integrator\n(自动挂载 gs-ego-browser MCP)"]
        Coord["Coordinator / Global Coordinator\n(403 严格隔离 · CONSTRAINTS §5)"]
    end

    Nav --> Dock --> Canvas & Dev
    Canvas <-->|"WebSocket 帧与键鼠事件"| Ws --> EgoSvc
    Dev <-->|"HTTP REST"| Rest --> EgoSvc
    PluginReg -.->|"403 PLUGIN_DISABLED"| Rest & Ws & McpGw
    EgoSvc <-->|"CDP WebSocket"| Headless
    EgoSvc <-->|"ego-browser CLI"| LocalCli
    Worker <-->|"JSON-RPC 2.0"| McpGw --> EgoSvc
    Coord -.->|"禁止访问"| McpGw
```

### 2.1 双模式清晰边界

1. **`embedded_kernel`（默认推荐 · 独立内嵌内核）**：
   - 复用本机已安装的 `ego lite.app` 可执行文件（若未安装 Ego Lite，自动降级探测本机 Chrome / Chromium，或在插件设置中指定路径覆盖）；
   - Profile 隔离落盘至 `${STUDIO_DATA_DIR}/plugins/ego-browser/profiles/embedded`（严格遵守外置盘硬约束，不污染系统盘 `/tmp`）；
   - 以 `--headless=new --remote-debugging-port=0 --ego-server-name=gamestudio-<pid>-<rand>` 启动纯无头内核，**零弹窗、不干扰用户日常桌面 Ego Lite 窗口**；
   - 按需启停 `Page.startScreencast`：仅当有活跃前端 WebSocket 订阅者时推帧，无观看者时自动 `Page.stopScreencast` 避免闲置 CPU 占用。
2. **`attach_local`（复用本机已安装 Ego 登录态）**：
   - 通过本机 `ego-browser nodejs` CLI 直接与正在运行的桌面版 Ego Lite 通信；
   - 支持列举桌面已有 `TaskSpace`、打开 URL 并提取语义快照、以及一键 `handOff` 将操作权交还本机桌面窗口。

---

## 3. 插件契约、API 与 MCP 工具清单

### 3.1 统一插件平台接入（`packages/protocol/src/plugins.ts` & `ego-browser.ts`）

- **插件 ID**：`gs.ego-browser`（`kind: "tool"`、`source: "builtin"`、`defaultInstalled: true`、`defaultEnabled: true`）。
- **声明式配置（`settingsSchema`）**：`mode`、`executablePath`、`cliPath`、`defaultUrl`、`autoMountWorkerMcp`、`defaultViewport`。
- **启停门禁**：禁用或卸载后，所有动作类 HTTP API、`/api/plugins/ego-browser/mcp`、`/ws/plugin/ego-browser` 与 Worker MCP 网关一律拦截并返回 `403 PLUGIN_DISABLED`；前端自动隐藏侧栏与预览快捷入口。

### 3.2 HTTP / WebSocket 接口

- **REST 控制面**：
  - `GET /api/plugins/ego-browser/status`（支持 `?refresh=1` 重新探测环境）
  - `POST /api/plugins/ego-browser/launch` / `POST /api/plugins/ego-browser/stop` / `PATCH /api/plugins/ego-browser/mode`
  - `POST /api/plugins/ego-browser/tabs` / `POST /api/plugins/ego-browser/tabs/:tabId/activate` / `DELETE /api/plugins/ego-browser/tabs/:tabId`
  - `POST /api/plugins/ego-browser/navigate` / `reload` / `back` / `forward` / `viewport`
  - `POST /api/plugins/ego-browser/snapshot` / `screenshot` / `interact` / `eval` / `cdp`
  - `GET /api/plugins/ego-browser/console`
  - `GET /api/plugins/ego-browser/local-spaces` / `POST /api/plugins/ego-browser/local-open` / `POST /api/plugins/ego-browser/local-handoff`
  - `POST /api/plugins/ego-browser/mcp`（标准 MCP JSON-RPC 2.0 端点）
- **实时画面流与交互 WS**：`/ws/plugin/ego-browser`（复用与 `/ws/client` 一致的 Cookie / Bearer Token 会话鉴权）。

### 3.3 MCP 工具集与角色隔离（`gs-ego-browser` · 12 工具）

- **自动挂载规则**：`AcpRuntimeDriver.buildMcpServersForClient` 在 `gs.ego-browser` 启用且 `autoMountWorkerMcp !== false` 时，为 `worker` / `explorer` / `integrator` 会话自动附加 `gs-ego-browser` MCP Server（`/mcp/ego-browser/:token`）。
- **总控隔离红线（`CONSTRAINTS.md §5`）**：`coordinator` 与 `global_coordinator` 永远不挂载 `gs-ego-browser`，且网关层对非允许角色硬拦截返回 `403 FORBIDDEN_ROLE`。
- **内置工具**：`ego_browser_status`、`ego_browser_navigate`、`ego_browser_tabs`、`ego_browser_snapshot`、`ego_browser_click`、`ego_browser_fill`、`ego_browser_press_key`、`ego_browser_screenshot`、`ego_browser_evaluate`、`ego_browser_cdp`、`ego_browser_console`、`ego_browser_local_spaces`。

---

## 4. UI 嵌入与硬约束合规性

- **三栏布局合规（`CONSTRAINTS.md §1`）**：桌面端 `EgoBrowserDockDrawer` 与 `ExecutionInspectorDrawer` 互斥并排停靠在右侧（受 `resolveEffectivePanelWidths` 与 `PanelResizeHandle` 管控，宽度 `340..680px`），挤压中间主画布宽度，绝不使用浮层遮挡主会话流；左侧入口仅在插件启用时收纳在全局导航列表内；左下角页脚保持零改动。
- **双主题与调色板**：全部样式复用 `--gs-*` CSS 变量，原生适配 Light / Dark 双主题与 6 套调色板。
