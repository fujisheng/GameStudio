# GameStudio · 项目活地图 (REPO_MAP)

- **引擎类型**: web
- **核心入口文件**: `AGENTS.md`、`README.md`、`package.json`

## 顶层目录与文件结构
- `.agents/` (1 项)
- `AGENTS.md`
- `Dockerfile`
- `README.md`
- `apps/` (5 项)
- `docker-compose.yml`
- `docs/` (6 项)
- `package-lock.json`
- `package.json`
- `packages/` (2 项)
- `tsconfig.base.json`
- `tsconfig.json`
- `vitest.config.ts`

## 可用命令脚本
- `npm run build` -> `tsc -b && npm run copy-assets -w @gamestudio/server && npm run build -w @gamestu`
- `npm run test` -> `vitest run`
- `npm run typecheck` -> `tsc -b && npm run typecheck -w @gamestudio/web`

## 现行核心文档指针
- `docs/design/gamestudio-product-plan.md` — GameStudio 产品与自举研发规划（v2） (design)
- `docs/tech/chat-navigation-pagination-v1.md` — GameStudio 会话自动定位最新、长会话分页与会话大纲导航技术实现报告（v1） (tech)
- `docs/tech/message-send-feedback-and-status.md` — 消息发送即时反馈动画与等待期执行状态可见化技术实现与验收报告 (tech)
- `docs/tech/android-apk-release-v1.md` — GameStudio Android Debug APK 打包、归档与 390x844 留证报告（v1） (tech)
- `docs/tech/frontend-global-motion-system.md` — GameStudio 前端全局动效系统技术实现报告 (tech)
- `docs/tech/native-app-shell-v1.md` — GameStudio 全视口 App 化、移动原生 Shell 与桌面原生质感技术报告（v1） (tech)
- `docs/tech/scheduling-acp-architecture.md` — GameStudio 自研 ACP 调度与隔离 Worktree 架构规范 (tech)
- `docs/tech/super-agent-harness-v2-architecture.md` — Super Agent Harness v2 架构与目标一致协同规范 (tech)
- `docs/design/task-report-typology-design.md` — 任务报告类型化设计规范（Typed Task Reports） (design)
- `docs/tech/report-annotations-and-conversion-architecture.md` — 任务报告评论批注与总控一键转任务架构规范 (tech)
- `docs/tech/gamestudio-architecture-v2.md` — GameStudio 现行技术架构与模块索引（v2） (tech)
- `docs/art/ui-design-system.md` — GameStudio UI 设计规范与基准参考（v2） (art)
- `docs/qa/verification-baseline.md` — GameStudio 质量验证与验收基线（QA Baseline） (qa)
- `README.md` — GameStudio (general)
- `AGENTS.md` — GameStudio 项目开发指南（AGENTS） (general)

## 人工补充备注
<!-- manual-notes:start -->
- **自举工作台核心入口**：
  - 控制面与服务端入口：`apps/server/src/scheduling/`（`scheduling-orchestrator.ts`、`scheduling-engine.ts`、`acp-runtime-driver.ts`、`acp-provider-registry.ts`、`worktree-manager.ts`、`merge-queue-service.ts`、`scheduling-mcp-gateway.ts`）、`apps/server/src/http/routes/dispatch.routes.ts`、`apps/server/src/services/dispatcher-service.ts`、`super-agent-harness-service.ts`、`project-knowledge-service.ts`、`project-ledger-service.ts`、`durable-execution-service.ts`
  - Web 与桌面 UI 入口：`apps/web/src/components/AppShell.tsx`（`252px` 左树 + 极简头像菜单）、`ProjectDispatcherChatView.tsx`（自动/探索切换 + 纠偏）、`ExecutionInspectorDrawer.tsx`（`340..680px` 右侧停靠栏）、`ExplorePlanPanel.tsx`、`FidelityMandateView.tsx`、`ProjectKnowledgeBaseView.tsx`、`StudioSettingsView.tsx`（3 组 9 分类设置中心）、`apps/web/src/lib/palettes.ts`（6 套配色）
  - 桌面打包入口：`apps/desktop/src-tauri/tauri.conf.json`（`GameStudio.app`）
- **专项 Skills 与 Gate**：`.agents/skills/gamestudio-{dev-verify,ui-design,desktop-release}/SKILL.md` 与 `.gamestudio/gate.json`
<!-- manual-notes:end -->
