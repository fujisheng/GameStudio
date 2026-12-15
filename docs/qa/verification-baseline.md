---
status: canonical
version: 2.0
---

# GameStudio 质量验证与验收基线（QA Baseline）

任何代码、UI 样式、知识库接口或自举流程的修改，在合入前必须通过以下三层确定性验收。

## 1. 全仓构建、类型检查与自动化单测

在 `/Volumes/FData/GameStudio` 根目录执行以下全量门禁（确保 `TMPDIR` 指向外置盘）：

```bash
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run build && \
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck && \
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm test
```

### 覆盖测试套件（19 个测试文件）
- **`packages/protocol`（1）**：`packages/protocol/tests/protocol.test.ts`
- **`packages/studio-mcp`（1）**：`packages/studio-mcp/tests/studio-mcp.test.ts`
- **`apps/runner`（4）**：`fullstack-acceptance.test.ts`、`git-manager.test.ts`、`native-cli-adapter.test.ts`、`runner-e2e.test.ts`
- **`apps/server`（12）**：`capabilities-workflows-discussions.test.ts`、`catalog-services.test.ts`、`conversation-mcp.test.ts`、`creator-studio.test.ts`、`db-auth.test.ts`、`durable-ledger-evolution.test.ts`、`gates-artifacts.test.ts`、`lock-service.test.ts`、`orca-dispatcher.test.ts`、`rbac-users.test.ts`、`server-integration.test.ts`、`task-dag-scheduler.test.ts`
- **`apps/web`（1）**：`apps/web/tests/web-app.test.tsx`

> 通过标准：19/19 测试文件全绿、0 failed、0 skipped。`.gamestudio/gate.json` 负责在 Worker 收尾自动运行其中的快速确定性子集（`typecheck`）。

## 2. 服务端 HTTP API 实测检查点

本地服务（默认 `http://127.0.0.1:3900`）登录后须核对关键接口返回 HTTP 200 与结构一致性：

1. `GET /api/projects/:projectId/knowledge`：确认文档去重无大小写重复（`docs/` 与 `Docs/` 仅记一次）、分类（`design / tech / art / qa / general`）与 `status` Frontmatter（`canonical / superseded` 等）解析正确。
2. `GET /api/projects/:projectId/knowledge/ledgers`：确认 `CONSTRAINTS.md`、`REPO_MAP.md`、`STATE_DIGEST.md` 三账本齐全且内容非空。
3. `GET /api/projects/:projectId/dispatch`：确认项目挂载的 Skills（含 `.agents/skills/` 下项目专属技能）完整返回，任务状态与依赖拓扑字段一致。
4. `GET /api/projects/:projectId/knowledge/raw?path=...&sessionToken=...`：确认图片产物（如 `docs/art/ui-reference/*.png`）可在带 `sessionToken` 时直接以 `image/png` 正确响应。

## 3. 真实浏览器（Playwright）UI 与几何验收

在 `1360x860`（桌面典型窗口）下验证页面交互、Console 零错误（`0 console errors`）及关键 `data-testid` 锚点：

### 核心 `data-testid` 回归锚点
- **侧栏与项目折叠树**：`sidebar-project-toggle-<slug>`、`sidebar-project-tree-<slug>`、`sidebar-sync-orca-button`、`account-menu-trigger`、`account-menu-popover`、`nav-settings`
- **右侧停靠栏**：`open-execution-drawer-button`、`execution-inspector-drawer`、`right-panel-resize-handle`、`drawer-tab-workers`、`drawer-tab-report`、`drawer-tab-skills`、`drawer-tab-preview`、`close-execution-drawer-button`
- **项目知识库视图**：`project-knowledge-base-view`、`kb-ledgers-strip`、`kb-canonical-only-toggle`、`kb-filter-all|design|tech|art|qa|general`、`kb-doc-item`、`kb-doc-viewer`、`kb-new-doc-button`
- **设置中心模态框**：`studio-settings-view`、`settings-nav-general|dispatch|efficiency|network|account`、`theme-toggle-button`、`settings-right-panel-width`、`save-studio-settings-button`

### 必查交互与几何断言
1. 打开设置中心时，`studio-settings-view` 弹窗正常渲染且左下角页脚保持整洁无冗余平铺按钮。
2. 打开右侧停靠检查栏（`execution-inspector-drawer`）后，校验其 `boundingBox().x` 紧贴中间内容区右侧、`boundingBox().right <= viewport.width`，且与主对话消息容器在水平方向上**不重叠**。
3. 切换 `kb-canonical-only-toggle`（仅现行）后，确认带 `status: superseded` 的历史归档文档从列表隐藏，关闭开关后恢复显示。
4. 在 Knowledge Base 查看 `docs/art/ui-reference/*.png` 时图片 `complete === true && naturalWidth > 0`。
