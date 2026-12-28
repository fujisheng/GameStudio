---
status: canonical
version: 3.0
---

# GameStudio 质量验证与验收基线（QA Baseline）

任何代码、UI 样式、知识库接口或自举流程的修改，在合入前必须通过以下三层确定性验收。

## 1. 全仓构建、类型检查与自动化单测

在仓库根目录执行以下全量门禁（确保 `TMPDIR` 指向外置盘）：

```bash
node scripts/check-migrations.mjs && \
node scripts/sync-versions.mjs --check && \
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run build && \
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck && \
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm test
```

### 覆盖测试套件（基线 `386` 个测试文件 / `2,257` 个用例）

> 说明：以下为基线 `a47e4e1` 实测分布；架构治理波次推进中（如测试归并与提速），文件数与用例数可能动态变化，通过标准始终为 **全量 `0 failed`**。

| Workspace | 测试文件数 | 职责范围 |
| :--- | ---: | :--- |
| **`@gamestudio/web`** | 198 | v8.0 / R7 7 域 `3+1` 外壳、收件箱、会话、任务/看板、文档、设置中心、右栏与移动端 |
| **`@gamestudio/server`** | 132 | 控制面 API、ACP 调度、Worktree/合并队列、组织协作、插件宿主、Unity 预览、迁移与发版脚本 |
| **`@gamestudio/protocol`** | 33 | 共享领域 Schema、总控边界审计、插件清单、头像与更新清单契约 |
| **`@gamestudio/desktop-electron`** | 13 | Electron `45.8.2` 路径/服务托管、原生插件、内置浏览器、密码库、Minisign 更新器与签名打包 |
| **`@gamestudio/runner`** | 4 | 分布式 Runner 端到端、Git 管理与原生 CLI 适配器 |
| **`@gamestudio/studio-mcp`** | 3 | Stdio MCP 服务与 `gs-org` / `gs-preview` CLI 桥接 |
| **`@gamestudio/relay`** | 2 | 自建外网 WSS 中转与 GSRB v2 二进制隧道 |
| **`@gamestudio/browser-cli`** | 1 | `gs-browser` 零 MCP 税 CLI 契约 |
| **合计** | **386** | **2,257 个用例（0 failed）** |

- **迁移前缀校验**：`node scripts/check-migrations.mjs` 校验全部 **48 个唯一迁移（`001..048`）**。
- **跨端版本校验**：`node scripts/sync-versions.mjs --check` 校验 `inSync: true`。
- **快速确定性门禁**：`.gamestudio/gate.json` 在 Worker 收尾自动运行 `typecheck` 等快速检查。

## 2. 服务端 HTTP API 实测检查点

本地服务（默认 `http://127.0.0.1:3900`）启动或变更后，须核对关键接口返回 HTTP 200 与结构一致性：

1. `GET /healthz`：确认 `ok: true`、`serverCodeStale: false`、`pendingMigrationsCount: 0`、`webBuildId` 与最新构建一致。
2. `GET /api/studio/overview`：确认全局/单项目聚合脉搏、待拍板计数与隔离作用域正常。
3. `GET /api/plugins`：确认 R7 统一 **9 项内置插件**（工具 1 + 游戏预览 2 + `markdown_renderer` 6）由 SQLite `studio_plugins` 持久化返回。
4. `GET /api/projects/:projectId/knowledge`：确认文档去重无大小写重复（`docs/` 与 `Docs/` 仅记一次）、分类与 `status` Frontmatter（`canonical / superseded` 等）解析正确。
5. `GET /api/projects/:projectId/knowledge/ledgers`：确认 `CONSTRAINTS.md`、`REPO_MAP.md`、`STATE_DIGEST.md` 三账本齐全且内容非空。
6. `GET /api/projects/:projectId/dispatch`：确认项目挂载的 Skills、任务状态与依赖拓扑字段一致。
7. `GET /api/projects/:projectId/knowledge/raw?path=...&sessionToken=...`：确认图片产物可在带 `sessionToken` 时直接以 `image/png` 响应且带 `nosniff` 与沙箱 CSP 头。

## 3. 静态门禁、视觉自测与无头 Chromium 实机验收（v8.0 / R7）

统一执行入口：

```bash
npm run verify:ui-static    # 8 项静态源码门禁（须 0 hits）
npm run verify:ui-selftest  # scripts/verify-ui-v3-visual.mjs --self-test --port 3992
npm run verify:ui-real      # scripts/verify-web-real.mjs 零 Mock 真实服务端实机验收（0 console errors）
```

### 视口基准
- **桌面端**：**`1440×900`**（基准，默认 3-Col 下 Col 3 `1128px / 78.3%`）及 **`1280×800`**（Col 1 7 项零垂直滚动）。
- **移动端**：**`390×844`**（`44px` Bottom-Sheet 项目切换器 + **5-Tab 底栏**：收件箱 / 会话 / 任务 / 预览 / 更多 + `MobileHyperlinkSheet`）。

### 核心 `data-testid` 回归锚点（v8.0 / R7）
- **外壳与导航轨**：`col1-rail`、`col1-resize-handle`、`col2-list`、`col3-canvas`、`col4-dock`、`v1-nav-inbox-badge`（全站唯一数字角标）、`account-menu-trigger`、`account-menu-popover`（`data-popover-placement="top-start"`）。
- **辅助面板（方案 A）**：`header-tool-dock-toggle`（收起态 Col 3 顶栏唯一 `[◫]`）、`right-dock-tool-rail`（展开态最右 `36px` 纯 A 类独立工具轨，仅内置浏览器 / 游戏预览 / 连接器）。
- **文档与预览 Col 2**：`col2-docs-ledger-CONSTRAINTS.md`（全组默认折叠，仅展开激活组）、`col2-preview-group-screenshots`、`col2-preview-group-reports`。
- **设置中心（R7 · 3 组 12 分类）**：`studio-settings-view`、`settings-rail-default-mode`（`通用 → 左侧导航栏默认状态`）；严禁复现 `pro-mode-toggle`、`#settings-markdown-plugins-section` 或死 `orgFeatureFlags` 开关。
- **移动端**：`mobile-tab-bar`（5 等分 `≥44px` 零溢出），严禁桌面 `right-dock-utility-cluster` 泄漏。

### 必查门禁断言矩阵
- **8 项静态门禁（`verify:ui-static`）**：`0 hits`（含 `copy:no-directional-dock-label`，禁用方向性文案「展开右侧 / 右侧栏 / 右侧查看器」）。
- **DOM 与视觉门禁（`verify:ui-selftest`）**：Style Unification v4（零左竖条 / 零杂散带框钮 / 去胶囊化）+ 5 项 `3+1`（`col1:rail-width`、`col2:unified-no-nested-sidebar`、`col3:canvas-ratio`、`dock:scheme-a-single-toggle-and-rail`、`win:dynamic-138px-inset`）+ 4 项 v8 + 6 项 R1 + 3 项 R2 + 4 项 R3 + 4 项 R5 + 5 项 R6 + 3 项 R7（`r7:settings-3groups-12items`、`r7:plugins-unified-9-no-legacy-section`、`r7:settings-no-promode-or-dead-switches`）。
- **运行时健康**：`0 console errors`、无水平溢出、36 款风格 A 职业头像与项目徽标均为正圆形（`rounded-full`）。
