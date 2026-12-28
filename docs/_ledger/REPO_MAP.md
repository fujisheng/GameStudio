# GameStudio · 项目活地图 (REPO_MAP)

- **引擎类型**: web
- **核心入口文件**: `AGENTS.md`、`README.md`、`package.json`

## 顶层目录与文件结构
- `.agents/`（`skills/` 30 项）
- `.github/`（`workflows/{ci,release}.yml`）
- `AGENTS.md`
- `Dockerfile`
- `README.md`
- `apps/`（7 项：`server`、`web`、`desktop-electron`、`mobile`、`runner`、`relay`，及待 Wave 2 退役的旧 Tauri 2.4 遗壳 `desktop`）
- `deploy/`（`relay/`）
- `docker-compose.yml`
- `docs/`（6 项）
- `native/`（`unity-bridge/`）
- `package-lock.json`
- `package.json`
- `packages/`（3 项：`protocol`、`studio-mcp`、`browser-cli`）
- `plugins/`（`gs.browser/`）
- `scripts/`（32 项构建/发版/守护/视觉门禁/能力包脚本）
- `tsconfig.base.json`
- `tsconfig.json`
- `vitest.config.ts`

## 可用命令脚本
- `npm run build` -> `tsc -b && npm run copy-assets -w @gamestudio/server && npm run build -w @gamestudio/web`
- `npm run typecheck` -> `tsc -b && npm run typecheck -w @gamestudio/web`
- `npm test` -> `vitest run`（基线 `391` 个测试文件 / `2,253` 个用例，随治理波次动态变化）
- `npm run verify:ui-static` -> `node scripts/verify-ui-v3-visual.mjs --static-gates`（8 项静态门禁 0 hits）
- `npm run verify:ui-selftest` -> `node scripts/verify-ui-v3-visual.mjs --self-test --port 3992`
- `npm run verify:ui-real` -> `node scripts/verify-web-real.mjs`
- `npm run desktop:electron:build` / `desktop:electron:package:mac` / `desktop:electron:package:win`
- `npm run server:restart` / `server:status` / `version:sync`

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
- `docs/tech/ui-v3-architecture.md` — GameStudio UI 架构演进与现行 v8.0 / R7 索引 (tech)
- `docs/tech/electron-desktop-shell-migration-v1.md` — Electron 桌面壳架构与发布规范 (tech)
- `docs/tech/builtin-browser-architecture-v3.md` — 内置浏览器架构规范（`gs.browser` v3.0） (tech)
- `docs/tech/update-distribution-architecture.md` — GameStudio 多端更新分发架构规范（v2 · Electron + Capacitor 同构热更） (tech)
- `docs/tech/developer-guide.md` — GameStudio 开发者指引与工作区运维手册 (tech)
- `docs/art/ui-design-system.md` — GameStudio UI 设计规范与基准参考（v8.0 · 7 域 `3+1` 空间架构 + Style v4 + R1–R7） (art)
- `docs/qa/verification-baseline.md` — GameStudio 质量验证与验收基线（QA Baseline） (qa)
- `docs/qa/ui-v3-acceptance.md` — GameStudio UI v3 224 屏覆盖率与全量验收报告 (qa)
- `README.md` — GameStudio (general)
- `AGENTS.md` — GameStudio 项目开发指南（AGENTS） (general)

## 人工补充备注
<!-- manual-notes:start -->
- **自举工作台核心入口**：
  - 控制面与服务端入口：`apps/server/src/scheduling/`（`scheduling-orchestrator.ts`、`scheduling-engine.ts`、`acp-runtime-driver.ts`、`acp-provider-registry.ts`、`worktree-manager.ts`、`merge-queue-service.ts`、`scheduling-mcp-gateway.ts`）、`apps/server/src/http/routes/dispatch.routes.ts`、`apps/server/src/services/dispatcher-service.ts`、`super-agent-harness-service.ts`、`project-knowledge-service.ts`、`project-ledger-service.ts`、`durable-execution-service.ts`
  - Web 与桌面 UI v8.0 / R7 入口：`apps/web/src/components/AppShell.tsx`（组合层）、`apps/web/src/components/v3/shell/{PrimaryIconRail,Col2DomainHost,ContextualMasterListShell,col2/*,MobileShell}.tsx`、`apps/web/src/components/v3/{global,board,comm,mobile,avatar,overlays,pages,dock,settings,qa}/`、`apps/web/src/components/ui/`、`apps/web/src/lib/v3/`（`WorkspaceScope` 状态机、启动解析、待拍板、重点任务、关键路径、主题模式、通知）、`apps/web/public/avatars/studio-a/`（**36 款风格 A 统一职业正圆头像**，人机通用）、`apps/web/src/lib/themes.ts`（**34 套 Multica OKLCH 主题**）、`apps/web/src/lib/font-catalog.ts`（**38 款开源自宿主字体** + 系统字体）、`apps/web/src/lib/settings-catalog.ts` 与 `StudioSettingsView.tsx`（**R7 3 组 12 分类设置中心** + 统一 9 插件 `PluginStoreSection`）、`apps/web/src/components/right-dock/RightDockHost.tsx`（方案 A `320..680px` 按需辅助面板 + `36px` 纯 A 类独立工具轨，20 类内置 Pane）、`apps/web/src/styles/{multica-tokens,layout-3plus1,fonts,mobile-v2,work-detail-v5}.css` 与 `apps/web/src/styles/v3/`；Wave 1（W1-1/W1-2）已完成 33 个孤儿文件清理与主包按需拆分（`index-*.js` **`1,423,206 B` → `728,265 B`，`-48.8%`**）
  - 服务端与插件入口：`apps/server/src/services/studio-overview-service.ts`、`apps/server/src/http/routes/{studio,org,dispatch,orca-dispatcher}.routes.ts`、`apps/server/src/plugins/`（统一内置插件宿主与 SQLite `studio_plugins` 持久化）、`apps/server/src/db/migrations/001..049_*.sql`（**共 49 个唯一迁移**，含 `046_model_pool_tag_dispatch.sql`、`047_work_item_lifecycle_stage.sql`、`048_user_role_title.sql`、`049_perf_indexes_and_scope_prep.sql`）、协议 `packages/protocol/src/{studio-overview,user-avatars,org-bus,plugins}.ts`、`packages/browser-cli/`（`gs-browser` CLI）
  - 视觉门禁与验收参考：`scripts/verify-ui-v3-visual.mjs`（`verify:ui-static` 8 项静态 + `verify:ui-selftest`）、`scripts/verify-web-real.mjs`（`verify:ui-real`）、`scripts/seed-ui-v3-demo.mjs`、`docs/qa/ui-v3/screen-coverage.json`、`docs/qa/ui-v3-acceptance.md`、`docs/art/ui-reference/v3/`
  - 桌面打包入口：**`apps/desktop-electron/`**（Electron `45.8.2`：`src/main.ts`、`src/updater.ts`、`native/build-addon.mjs`、`scripts/package-mac.mjs`、`scripts/package-win.mjs`、`scripts/sign-minisign.mjs`）；旧 Tauri 2.4 遗壳 `apps/desktop/` 计划于 Wave 2 正式退役
- **专项 Skills 与 Gate**：`.agents/skills/gamestudio-{dev-verify,ui-design,desktop-release}/SKILL.md` 与 `.gamestudio/gate.json`
<!-- manual-notes:end -->
