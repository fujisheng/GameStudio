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

1. **命名与插件 ID 彻底统一**：对外名称统一为 **`内置浏览器`**，插件 ID 由旧版 `gs.ego-browser` 迁为 **`gs.browser`**，REST 前缀 `/api/plugins/gs.browser`，WS 路径 `/ws/plugins/gs.browser/stream`，Electron IPC 命令为 `browser_*` 与事件 `browser-event`，CLI 命令规划为 `gs-browser`。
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
4. **AI 空间登录态策略与密码库（Phase C）**：
   - AI 后台空间默认共享用户已登录会话（设置提供一键开关改为默认空白隔离会话），但服务端严禁 AI 导出 Cookie 或访问密码库。
   - 加密密码库（`safeStorage` + DEK + AES-256-GCM SQLite）依赖 OS 钥匙串无感解锁自动填充，仅在用户主动「显示明文密码 / 导出」时唤起 Touch ID / 系统认证；隔离 Preload 仅挂载至用户空间。
5. **本地浏览器数据导入范围（制作人已拍板 · Phase C）**：
   - 仅实现 **一套共享 Chromium 内核导入器**（复用相同的 `Bookmarks` / `History` / `Cookies` / `Login Data` SQLite 结构与 macOS Keychain / Windows DPAPI 解密，仅通过配置描述表区分目录路径与钥匙串服务名），**以 Google Chrome 与 Microsoft Edge 为优先目标，并自然覆盖同内核 Chromium 浏览器**；暂不考虑 Safari、Firefox 等非 Chromium 浏览器。

## 2. 平滑无损迁移机制（Phase A）

1. **SQLite Migration `037_rename_builtin_browser_plugin.sql`**：
   - 严格按外键顺序：`INSERT OR IGNORE` 新主行 `gs.browser`（复制 `installed`/`enabled`/`config_json`/时间戳）→ `UPDATE OR IGNORE project_plugin_configs` 迁移外键 → `DELETE` 旧子表重复项 → `DELETE` 旧主行 `gs.ego-browser`，防止 `ON DELETE CASCADE` 丢失项目级配置。
2. **服务端数据目录自动迁移**（`apps/server/src/plugins/browser/data-migration.ts`）：
   - 插件初始化前自动将 `${STUDIO_DATA_DIR}/plugins/gs.ego-browser` 迁至 `gs.browser`（`renameSync` + `EXDEV` 跨盘 `cpSync` 回退 + 空目标替换 + 非空目标跳过 + 幂等）。
3. **Electron `userData` 目录自动迁移**（`apps/desktop-electron/src/browser-data-migration.ts`）：
   - 在 `app.whenReady()` 与 `session.fromPath()` 之前自动将 `${USER_DATA_DIR}/plugins/gs.ego-browser` 迁至 `gs.browser`，完整保留 Cookie 与下载目录。

## 3. 分阶段交付状态

| 阶段 | 核心内容 | 状态 |
| :--- | :--- | :--- |
| **Phase A** | 极简 UI + `gs.browser` 全仓去旧命名 + Migration 037 & 双端目录无损迁移 + 全量单测与视觉 QA | **已完成（当前分支）** |
| **Phase B** | `gs-browser` CLI + `/agent/browser/rpc`（HTTP + `0600` Unix Socket）+ `AcpRuntimeDriver` 注入 `GS_BROWSER_*` + 完全移除浏览器 MCP（`explorer` 默认无浏览器访问） | **已完成（当前分支）** |
| **Phase C** | 用户空间延迟挂载 CDP / OAuth 弹窗 / HTTP Auth + 共享 Chromium 内核导入器（Chrome & Microsoft Edge 优先）+ Keychain/Touch ID 加密密码库 | 待启动 |
