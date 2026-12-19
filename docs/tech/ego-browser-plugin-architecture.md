---
status: canonical
version: 2.0
doc_type: architecture
wiki: true
---

# Ego Light 独立内嵌浏览器插件架构规范（`gs.ego-browser` v2.0）

本文档定义 GameStudio 重构后的 **`gs.ego-browser`（Ego Light 内嵌浏览器）** 长期架构规范。相较于已废除的 v1.0 方案，v2.0 严格遵守制作人拍板的两条硬性原则：

1. **自带独立隔离浏览器实例，绝不依赖也不影响本机已安装的浏览器**：彻底移除探测/调用本机 `ego lite.app`、Chrome、Edge、`ego-browser` CLI 与 `attach_local` 桥接本机桌面登录态的所有代码；插件自行托管完全独立的 Chromium 便携内核（Chrome for Testing `chrome-headless-shell`），内核二进制、独立 Profile、磁盘缓存、临时目录与截图全部隔离落在外置盘 `${STUDIO_DATA_DIR}/plugins/gs.ego-browser/` 内。
2. **严格按现有插件系统以独立本地插件包实现，绝不直接内置**：从控制面核心与前端外壳彻底剥离 `egoBrowser` 硬编码，通过通用服务端插件宿主（`StudioPluginHost`）、通用 WS 插件通道、通用 MCP 插件网关与前端工具插件注册表（`StudioToolPluginRegistry` + `PluginDockDrawerHost`）动态装配；清单 `source: "local"`、`defaultInstalled: false`，**未安装时主界面与服务端零入口、零挂载**，仅在插件商店点击「安装」后动态激活。

---

## 1. v1.0 → v2.0 核心决策对比

| 维度 | v1.0（已废除） | v2.0（现行 Canonical） |
| :--- | :--- | :--- |
| **浏览器内核来源** | 探测并复用本机已安装的 `ego lite.app` / Chrome / Edge | 插件自有独立便携内核（Chrome for Testing `chrome-headless-shell`），零本机探测 |
| **与本机浏览器关系** | 提供 `attach_local` 模式桥接本机桌面会话与 Cookie | **物理隔离、互不影响**：独立 Profile、缓存、临时目录（覆盖 `TMPDIR`/`TEMP`/`TMP`），并清除 `CHROME_EXECUTABLE` / `EGO_SERVER_NAME` |
| **系统耦合度** | 直接内置进 `BUILTIN_STUDIO_PLUGIN_MANIFESTS`，并在 `app.ts` / `ws-hub.ts` / `scheduling-mcp-gateway.ts` / `AppShell.tsx` / `store.tsx` / `api.ts` 硬编码 | **全栈零核心硬编码**：独立清单 `plugins/gs.ego-browser/gs-plugin.json`，通过 `StudioPluginHost` 与 `StudioToolPluginRegistry` 注册 |
| **默认状态** | `defaultInstalled: true`（直接出现在主界面左侧） | `defaultInstalled: false`（`source: "local"`，商店安装后才出现入口，禁用/卸载自动停机并撤除入口） |
| **历史配置迁移** | 持久化 `mode` / `executablePath` / `cliPath` | 服务端启动同步清单时通过 `deprecatedConfigKeys` 自动清洗旧本机路径键，保留 `defaultUrl` 等有效项 |

---

## 2. 总体架构与隔离数据边界

```mermaid
flowchart LR
    subgraph UI["GameStudio 前端外壳（零插件硬编码）"]
        Store["PluginStoreSection\n(安装 / 卸载 / 启停 / 配置)"]
        Registry["StudioToolPluginRegistry\n(严格门禁 installed && enabled)"]
        Nav["AppShell 左侧扩展点"]
        Preview["ProjectPreviewView 工具栏扩展点"]
        DockHost["PluginDockDrawerHost\n(右侧并排停靠 340..680px)"]
    end

    subgraph PluginUI["独立前端插件包（apps/web/src/lib/plugins/ego-browser）"]
        WsUI["EgoBrowserWorkspace\n(独立内核准备 / Canvas / DevTools / 实例管理)"]
    end

    subgraph Core["GameStudio 服务端核心（通用插件宿主）"]
        PluginReg["StudioPluginService\n(studio_plugins SQLite 表)"]
        Host["StudioPluginHost\n(路由 / WS / MCP / 生命周期回调)"]
        WsHub["WsHub\n(/ws/plugins/:pluginId/:channel)"]
        McpGw["SchedulingMcpGateway\n(/mcp/plugins/:pluginId/:token)"]
    end

    subgraph PluginSrv["独立服务端插件包（apps/server/src/plugins/ego-browser）"]
        Manifest["plugins/gs.ego-browser/gs-plugin.json"]
        Svc["EgoBrowserPluginService\n(/api/plugins/gs.ego-browser/*)"]
        RtMgr["ManagedChromiumRuntimeManager"]
        Cdp["CdpClient"]
    end

    subgraph IsolatedFS["外置盘隔离目录（${STUDIO_DATA_DIR}/plugins/gs.ego-browser/）"]
        Bin["runtime/<platform>-<version>/chrome-headless-shell"]
        Profile["profiles/default/"]
        Cache["cache/ & downloads/ & tmp/ & screenshots/"]
    end

    subgraph Agents["ACP AI 会话"]
        Worker["Worker / Explorer / Integrator\n(按需动态挂载 gs-ego-browser MCP)"]
        Coord["Coordinator / Global Coordinator\n(403 FORBIDDEN_ROLE 硬隔离)"]
    end

    Store <--> PluginReg
    PluginReg -.->|"installed && enabled"| Registry
    Registry --> Nav & Preview & DockHost --> WsUI
    WsUI <-->|"HTTP REST"| Svc
    WsUI <-->|"WebSocket stream"| WsHub --> Svc
    Manifest --> Host
    Host --> Svc
    Host --> WsHub & McpGw
    Svc --> RtMgr --> Bin & Profile & Cache
    Svc --> Cdp --> Bin
    Worker <-->|"JSON-RPC 2.0"| McpGw --> Svc
    Coord -.->|"禁止访问"| McpGw
```

---

## 3. 插件自有独立 Chromium 运行时设计

### 3.1 隔离目录布局

全部运行时文件与数据严格位于 `${STUDIO_DATA_DIR}/plugins/gs.ego-browser/` 下（遵守外置盘硬约束，不污染系统盘 `/tmp` 与用户日常浏览器 Profile）：

- `runtime/`：解压后的 `chrome-headless-shell` 独立二进制与 `runtime-manifest.json`（含版本、平台、来源通道与相对可执行路径）；
- `profiles/default/`：独立浏览器用户数据目录（Cookie、LocalStorage、IndexedDB 与本机任何浏览器零共享）；
- `cache/`：独立磁盘缓存目录；
- `downloads/`：下载期临时 zip 包（解压校验完毕即清理）；
- `tmp/`：子进程专属 `TMPDIR` / `TEMP` / `TMP`；
- `screenshots/`：默认截图留证输出目录。

### 3.2 多镜像回退下载与防 Zip-Slip 安全校验

- **平台映射**：`darwin+arm64 → mac-arm64`、`darwin+x64 → mac-x64`、`win32+x64 → win64`、`win32+ia32 → win32`、`linux+x64 → linux64`。
- **镜像源策略（`runtimeMirror`）**：
  - `auto`（默认）：优先 `npmmirror` 镜像清单与 CDN，失败自动回退至 Google 官方 `googlechromelabs.github.io`；
  - `npmmirror` / `official` / `custom`（支持 `customMirrorUrl` 覆盖）。
- **并发去重与进度推送**：同一时刻多次触发 `provision` 自动共享 Promise，下载与解压进度通过 `state` WS 事件实时广播到前端进度条。
- **Zip-Slip 安全拦截**：解压前由纯 Node 解析 ZIP Central Directory 条目名，凡出现绝对路径、Windows 盘符前缀、`..` 路径穿越段或 `\0` 字符，立即中止报错且不落盘。
- **跨设备安全移动**：优先 `fs.renameSync`，遇到 `EXDEV` 时自动回退为保留符号链接的 `fs.cpSync(..., { verbatimSymlinks: true })` 后清理源目录。
- **一键运维**：支持 `POST /profile/reset`（先停机再清空独立 Profile 与缓存）与 `DELETE /runtime`（清理插件私有内核文件）。

### 3.3 子进程启动隔离参数

启动独立便携内核 `chrome-headless-shell` 时，仅允许执行 `runtimeDir` 内部经过 `runtime-manifest.json` 校验的二进制（或显式预置资源目录），核心参数如下：

- `--remote-debugging-port=0 --remote-debugging-address=127.0.0.1`
- `--user-data-dir=<pluginDataDir>/profiles/default`
- `--disk-cache-dir=<pluginDataDir>/cache`
- `--no-first-run --no-default-browser-check --disable-sync --disable-extensions --disable-background-timer-throttling --disable-renderer-backgrounding --disable-component-update --disable-default-apps`
- 环境变量显式覆写 `TMPDIR`/`TEMP`/`TMP` 至 `<pluginDataDir>/tmp`，并删除 `CHROME_EXECUTABLE` 与 `EGO_SERVER_NAME`。

---

## 4. 全栈通用插件宿主与契约

### 4.1 协议契约（`@gamestudio/protocol`）

- `packages/protocol/src/plugins.ts`：
  - `BUILTIN_STUDIO_PLUGIN_MANIFESTS` 仅保留原有的 `gs.unity-game-preview` 与 `gs.web-game-preview`，彻底移除 `gs.ego-browser`；
  - 新增可选字段 `StudioPluginManifestSchema.contributes`（`sidebarNav` / `rightDockPanel` / `previewToolbarAction` / `wsChannels` / `mcpServerName` / `managedRuntime`），向后兼容 v1 清单。
- `packages/protocol/src/ego-browser.ts`：
  - 彻底移除 `EgoBrowserModeSchema`、`EgoBrowserKernelKindSchema`、`EgoBrowserDetectionSchema`、`EgoLocalTaskSpaceSchema`、`EgoBrowserSetModeBodySchema`；
  - 新增 `EGO_BROWSER_API_PREFIX`（`/api/plugins/gs.ego-browser`）、`EGO_BROWSER_WS_PATH`（`/ws/plugins/gs.ego-browser/stream`）、`EgoBrowserRuntimeInfoSchema`、`EgoBrowserProvisionBodySchema`、`EgoBrowserResetProfileResponseSchema`；
  - `EgoBrowserStatusResponseSchema` 聚焦自托管独立实例（`instanceId`、`runtime`、`profileDir`、`tabs`、`viewport`、`screencastActive`、`mcp`）。

### 4.2 服务端通用宿主与三大解耦通道

1. **`StudioPluginHost`（`apps/server/src/plugins/host.ts`）**：统一托管清单幂等同步（含 `deprecatedConfigKeys` 脏配置清洗）、HTTP 路由装配、WS 通道挂载、MCP 提供方注册、`onStateChanged` 启停通知与优雅关闭。
2. **`WsHub` 通用插件 WS 通道**：匹配 `/ws/plugins/:pluginId/:channel`，统一校验会话 Cookie/Token（`401`）、通道存在性（`404`）与插件激活态（`403 PLUGIN_DISABLED`）。
3. **`SchedulingMcpGateway` 通用插件 MCP 网关**：匹配 `/mcp/plugins/:pluginId/:token`，强校验 `COORDINATOR_FORBIDDEN_ROLES`（`coordinator` / `global_coordinator` 永远返回 `403 FORBIDDEN_ROLE`，严守 `CONSTRAINTS.md §5`）与插件启用态（`403 PLUGIN_DISABLED`）；`AcpRuntimeDriver` 动态遍历 `listAvailablePluginMcpServersForRole(role)` 自动挂载。
4. **卸载/禁用即刻收口**：`PATCH /api/plugins/:pluginId` 触发 `pluginHost.notifyPluginStateChanged(plugin)`，当 `!installed || !enabled` 时 `gs.ego-browser` 立即停止运行中实例并主动关闭全部活跃 WS 连接（`1000 PLUGIN_DISABLED`）。

### 4.3 独立浏览器插件 API 与 MCP 工具（11 个）

- **REST（前缀 `/api/plugins/gs.ego-browser`）**：
  - `GET /status`、`POST /runtime/provision`、`DELETE /runtime`、`POST /profile/reset`
  - `POST /launch`、`POST /stop`
  - `POST /tabs`、`POST /tabs/:tabId/activate`、`DELETE /tabs/:tabId`
  - `POST /navigate`、`POST /reload`、`POST /back`、`POST /forward`、`POST /viewport`
  - `POST /snapshot`、`POST /screenshot`、`POST /interact`、`POST /eval`、`POST /cdp`
  - `GET /console`、`POST /mcp`
- **MCP 工具（`gs-ego-browser`）**：`ego_browser_status`、`ego_browser_navigate`、`ego_browser_tabs`、`ego_browser_snapshot`、`ego_browser_click`、`ego_browser_fill`、`ego_browser_press_key`、`ego_browser_screenshot`、`ego_browser_evaluate`、`ego_browser_cdp`、`ego_browser_console`（已彻底移除 `ego_browser_local_spaces`）。

### 4.4 前端通用扩展点与三栏布局合规

- **扩展点注册表（`apps/web/src/lib/plugins/registry.ts`）**：`StudioToolPluginRegistry` 严格按商店 `installed && enabled` 状态过滤，未安装或禁用时返回空数组，主界面零入口残留。
- **并排停靠宿主（`apps/web/src/components/PluginDockDrawerHost.tsx`）**：桌面端复用 `--gs-right-panel-w`（`340..680px`）与 `PanelResizeHandle`，与 `ExecutionInspectorDrawer`、`TaskInspectorDrawer` 互斥并排占流压缩主画布，绝不覆盖主会话流；组件统一复用 `--gs-*` 变量与 Light/Dark 双主题。
- **独立插件 UI 包（`apps/web/src/lib/plugins/ego-browser/`）**：通过 `React.lazy` 按需加载；内核未就绪时展示独立内核准备引导卡与下载进度条；运行中提供多标签页、地址栏、视口切换、中文 `compositionend` 输入透传及「Console / 语义快照 / CDP & MCP / 独立实例」四页签调试抽屉。
