---
status: canonical
version: 3.0
doc_type: architecture
wiki: true
supersedes:
  - docs/tech/ego-browser-plugin-architecture.md
---

# 内置浏览器架构规范（`gs.browser` v3.0 · Item 33）

本文档定义 GameStudio 重构后的 **`gs.browser`（内置浏览器）** 现行架构与分阶段交付路线。

## 1. 已拍板产品与架构决策

1. **命名与插件 ID 彻底统一**：对外名称统一为 **`内置浏览器`**，插件 ID 已由旧历史 ID `gs.ego-browser`（**【历史迁移来源，仅用于无损兼容迁移，严禁用于新代码】**）迁为 **`gs.browser`**，REST 前缀 `/api/plugins/gs.browser`，WS 路径 `/ws/plugins/gs.browser/stream`，Electron IPC 命令为 `browser_*` 与事件 `browser-event`，CLI 命令为 `gs-browser`。在 R7 架构中，`gs.browser` 归口统一 **9 项内置插件**（SQLite `studio_plugins` 服务端持久化），并作为 Col 4 `36px` 纯 A 类独立工具轨的 3 项工具之一暴露。
2. **极简 UI（Phase A 已完成）**：
   - 删除冗余品牌顶栏、稳态状态胶囊、重复加宽/关闭按钮、内嵌「前往」按钮以及误用窗口断点的 `hidden sm:/md:/xl:` 响应式类。
   - 常驻唯一 `h-9`（36px）紧凑工具栏（后退 / 前进 / 刷新 + Omnibox + 新建标签 `+` + 溢出菜单 `⋯`），适配 `340px` 窄停靠栏零溢出。
   - 多标签栏仅在 `tabs.length >= 2` 时展示；AI 浏览空间条仅在 `spaces.length > 1` 时展示；`handoff_pending` 横幅即时弹出。
   - 溢出菜单通过 React Portal 挂载至 `document.body`，带 `role="menu"` + `data-gs-overlay="true"` + 实色 `.gs-select-popover`，确保触发 Electron 原生 `WebContentsView` 自动截图冻结防穿透。
3. **AI 交互彻底去 MCP、改为 CLI 优先（Phase B 已完成）**：
   - 新增 `packages/browser-cli`（`gs-browser` 命令 + `run` 单回合 async JS 脚本 API + `skill` 自文档化手册 + `status`/`spaces`/`open`/`snapshot`/`click`/`fill`/`eval`/`screenshot`/`handoff`/`finish` 快捷子命令），并通过 `scripts/stage-desktop-server.mjs` 将 `gs-browser`（POSIX + Windows `.cmd`）打包进桌面端 `server-runtime/bin/`。
   - 新增本地鉴权 Agent Browser RPC 端点 `/agent/browser/rpc`（loopback HTTP Keep-Alive + POSIX `0600` Unix Domain Socket `${STUDIO_DATA_DIR}/run/gs-browser-agent.sock`），并写回 `${STUDIO_DATA_DIR}/run/browser-cli.json`（`0600`）供本机手工调试。
   - **完全移除浏览器 MCP 挂载与工具定义（无 compat 开关）**：删除 `/api/plugins/gs.browser/mcp`、`/mcp/plugins/gs.browser/:token`、`autoMountWorkerMcp` 以及全部 16 个浏览器 MCP 工具；其他插件 MCP（如 `gs.unity-game-preview`）与调度核心 MCP（`coord_*`/`worker_*`/`integrator_*`）保持不动。
   - **严格沙箱与角色隔离**：仅向 `worker` 与 `integrator` 角色注入 `PATH` + `GS_BROWSER_ENDPOINT` / `GS_BROWSER_SOCKET` / 短期会话 `GS_BROWSER_TOKEN`（会话结束立即吊销）及 5 行轻量 Prompt 指针；`coordinator` / `global_coordinator` 硬隔离不注入且网关返回 `403 FORBIDDEN_ROLE`；**`explorer` 角色保持 `allowShell: false`，默认无内置浏览器访问权限**。
   - **Agent 安全硬边界**：服务端强制拒绝用户空间 `space-user` 修改/关闭（`403 USER_SPACE_PROTECTED`）、禁止 `storage.*`/`profile.*`/`runtime.*`/`loginWindow.*`/`vault.*`（`403 AGENT_OPERATION_FORBIDDEN`）、加固 `assertAgentCdpMethodAllowed`（`403 AGENT_CDP_METHOD_BLOCKED`），截图严格限制在插件 `screenshots/` 或当前 Worker `allowedWorkspaceRoot` 内（`403 SCREENSHOT_PATH_FORBIDDEN`）。
   - 退出码契约：`0` 成功、`1` 脚本/页面错误、`2` 参数错误、`3` 浏览器不可用/插件禁用、`4` 权限/安全拒绝、`5` 空间处于 `user_control` 等待接管。
4. **内置登录体验修复、加密密码库与共享 Chromium 导入器（Phase C 已完成）**：
   - **用户空间延迟挂载 CDP Debugger**：`spaceKind === "user"` 标签页创建时不调用 `debugger.attach` / `Runtime.enable`，仅在打开 DevTools 或执行快照/CDP 时按需 attach，关闭 DevTools 后自动 detach，规避 Google/Cloudflare/SSO 反自动化风控。
   - **智能标签与多跳 OAuth 弹窗 + HTTP Basic/Digest/Proxy 认证**：`setWindowOpenHandler` 将无显式弹窗特性的 `foreground-tab`/`background-tab` 收敛为同空间内部标签页；显式弹窗尺寸/OAuth 弹窗共享 `tab.session` 并递归绑定 `setWindowOpenHandler`、标题同步与 `login` 认证；`login` 事件转发至 Portal 实色对话框（`data-gs-overlay="true"`），Agent 空间自动取消不挂起。
   - **Electron 主进程专属 `PasswordVaultService`**：存放于 `${USER_DATA_DIR}/plugins/gs.browser/vault/`（目录 `0700`、文件 `0600`），随机 256-bit DEK 经 Electron `safeStorage`（macOS Keychain / Windows DPAPI）封装，每条凭据经 AES-256-GCM 独立 96-bit IV + AAD(`${origin}|${id}`) 加密存储；安全存储不可用时拒绝明文降级；支持闲置自动锁定与手动锁定（清空内存 DEK）、查看/复制明文强制 macOS `promptTouchID`（非生物识别设备需显式确认）。绝不挂到 `ElectronBrowserBridgeServer` / Server / Agent RPC / CLI。
   - **用户空间专属隔离 Preload（`browser-user-preload.cts`）**：`contextIsolation: true, sandbox: true`，零 `contextBridge.exposeInMainWorld`；仅挂载至 `spaceKind === "user"`，主进程严格校验 `sender` 与精确 `origin`（scheme + host + port）一致后才弹出非阻塞保存卡片（不向渲染进程发送明文密码），仅在用户显式点击地址栏 `🔑` 账号提示后才解密单条凭据并通过原生 value setter + `input`/`change` 事件写入。
   - **AI 空间登录态共享开关**：插件设置提供「AI 后台空间共享我的登录态」自动保存开关（默认开启，关闭后 AI 后台空间默认创建空白隔离会话）。
5. **本地浏览器数据导入范围（Phase C 已完成）**：
   - 实现 **一套共享 Chromium 内核导入器**（`apps/desktop-electron/src/browser-importer.ts`），包含 **Google Chrome、Microsoft Edge 与 Arc** 描述表；探测阶段仅只读枚举 `Local State` 显示名（零 Keychain 弹窗、零打开敏感数据库）；导入阶段将 SQLite/JSON 复制至 `0700` 临时目录并在 `finally` 中彻底清除，绝不修改原浏览器。
   - 支持 `Bookmarks` JSON、`History` SQLite（`readBigInts: true` 处理 WebKit 微秒时间戳）、macOS `v10` Cookies/Passwords 解密（含 Chrome 130+ 32 字节 `SHA256(host_key)` 前缀剥离）、Windows `v10` AES-256-GCM 解密向量；遇 Windows `v20` App-Bound Encryption 诚实提示并引导 **CSV 密码 / Netscape HTML 书签 / `storageState.json`** 零权限兜底导入；暂不考虑 Safari、Firefox 等非 Chromium 浏览器。

## 2. 平滑无损迁移机制（Phase A）

1. **SQLite Migration `037_rename_builtin_browser_plugin.sql`**：
   - 严格按外键顺序：`INSERT OR IGNORE` 新主行 `gs.browser`（复制 `installed`/`enabled`/`config_json`/时间戳）→ `UPDATE OR IGNORE project_plugin_configs` 迁移外键 → `DELETE` 旧子表重复项 → `DELETE` 旧历史主行 `gs.ego-browser`（【历史迁移来源】），防止 `ON DELETE CASCADE` 丢失项目级配置。
2. **服务端数据目录自动迁移**（`apps/server/src/plugins/browser/data-migration.ts`）：
   - 插件初始化前自动将 `${STUDIO_DATA_DIR}/plugins/gs.ego-browser`（【历史迁移目录来源】）迁至 `gs.browser`（`renameSync` + `EXDEV` 跨盘 `cpSync` 回退 + 空目标替换 + 非空目标跳过 + 幂等）。
3. **Electron `userData` 目录自动迁移**（`apps/desktop-electron/src/browser-data-migration.ts`）：
   - 在 `app.whenReady()` 与 `session.fromPath()` 之前自动将 `${USER_DATA_DIR}/plugins/gs.ego-browser`（【历史迁移目录来源】）迁至 `gs.browser`，完整保留 Cookie 与下载目录。

## 3. 分阶段交付状态

| 阶段 | 核心内容 | 状态 |
| :--- | :--- | :--- |
| **Phase A** | 极简 UI + `gs.browser` 全仓去旧命名 + Migration 037 & 双端目录无损迁移 + 全量单测与视觉 QA | **已合入主干（生产运行）** |
| **Phase B** | `gs-browser` CLI + `/agent/browser/rpc`（HTTP + `0600` Unix Socket）+ `AcpRuntimeDriver` 注入 `GS_BROWSER_*` + 完全移除浏览器 MCP（`explorer` 默认无浏览器访问） | **已合入主干（生产运行）** |
| **Phase C** | 用户空间延迟挂载 CDP / 智能标签与递归 OAuth 弹窗 / HTTP Auth + 共享 Chromium 内核导入器（Chrome / Edge / Arc + CSV/HTML 兜底）+ Keychain/Touch ID 加密密码库 + 隔离 Preload 自动填充 + AI 会话共享开关 | **已合入主干（生产运行）** |
