# GameStudio · 项目活地图 (REPO_MAP)

- **引擎类型**: web
- **核心入口文件**: `AGENTS.md`、`README.md`、`package.json`

## 顶层目录与文件结构
- `.agents/`（`skills/` 30 项）
- `.github/`（`workflows/{ci,release}.yml`）
- `AGENTS.md`
- `Dockerfile`
- `README.md`
- `apps/`（6 项：`server`、`web`、`desktop-electron`、`mobile`、`runner`、`relay`；旧 Tauri 2.4 遗壳 `apps/desktop/` 已于 Wave 2 正式退役）
- `deploy/`（`relay/`）
- `docker-compose.yml`
- `docs/`（6 项）
- `native/`（`unity-bridge/`、`surface-host/`）
- `package-lock.json`
- `package.json`
- `packages/`（4 项：`protocol`、`studio-mcp`、`browser-cli`、`unity-live-preview-upm`）
- `plugins/`（`gs.browser/`）
- `scripts/`（32 项构建/发版/守护/视觉门禁/能力包脚本）
- `tsconfig.base.json`
- `tsconfig.json`
- `vitest.config.ts`

## 可用命令脚本
- `npm run build` -> `tsc -b && npm run copy-assets -w @gamestudio/server && npm run build -w @gamestudio/web`
- `npm run typecheck` -> `tsc -b && npm run typecheck -w @gamestudio/web`
- `npm test` -> `vitest run`（基线 `408` 个测试文件 / `2,667` 个用例，全量 100% 通过）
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
  - 控制面与服务端入口：`apps/server/src/services/inbox-read-state-service.ts`、`apps/server/src/auth/local-desktop-auth.ts`（每进程 256-bit 密钥双写 `0o600` 主/内盘镜像 `local-desktop-auth-<port>.json`、`timingSafeEqual` 与内存限流）、`apps/server/src/http/routes/auth.routes.ts`（`POST /api/auth/local-desktop-bootstrap`、`GET /api/auth/me` `sessionKind` 与默认密码免旧密三重守卫）、`apps/server/src/relay/relay-tunnel-client.ts`（中转硬拦截 `/api/auth/local-desktop-bootstrap`）、`apps/server/src/scheduling/`（`scheduling-orchestrator.ts` `13,116 → 1,065` + `orchestrator/` 13 模块［含 `worker-runner.ts` 5 态弹性 `reviewGraceSessions`、`5m` 热返工宽限 + `24h` 失败 Worktree 回收、无损唤醒续聊、`sendMode` 与带超时看门狗硬中止、`merge-runner.ts` 异构盲审二次退回 L2 决策卡与 `serial_shared` 幽灵队列清理、`harness-workers.ts` 成员级多 Agent 桥接、`mcp-handlers.ts`/`projections.ts` 5 类富媒体卡片幂等镜像与 `onBroadcastOrgMessageCreated` 回调］、`preflight-checker.ts`［零 Token 轻量缓存 Pre-Flight 与负缓存］、`execution-telemetry-tracker.ts`［18 阶段同步落库 + `300ms` 节流广播］、`workspace/` 5 模块［`workspace-manager.ts`、`unity-workspace-analyzer.ts`、`integrity-guard.ts`、`disk-and-locks.ts`、`index.ts`：4 模工作区租约、`shared_readonly` 零 Worktree、Unity `.asmdef`/`.meta` 伴生与 LFS 跳过、5 道 GC 安全闸门、Unity Editor 稀疏拦截］、`scheduling-mcp-gateway.ts` `4,293 → 360` + `mcp-gateway/` 9 模块［新增 `handlers-workspace.ts` 6 项工作区 MCP 工具］、`scheduling-engine.ts`［关闭 `L1_fast` `serial_shared` 编码门禁绕过、5 态 `worktree_gc_after`、`merged` 重开防旧 CWD 续聊、`abortStalledTicket`、`resumeTicketFromRecovery`、`session_purpose`/`initiator_member_id` 血缘］、`failure-recovery.ts`［12 类错误分类、`auth_failed`→`waiting_auth_recovery` 禁入 `waiting_network`］、`runtime-driver.ts`［可选常驻 Bot 方法正式签名 + 只读沙盒策略］、`effects-queue.ts`［死信队列 `EFFECT_DEAD_LETTER_DUE_AT` + `EffectPermanentFailureError` 零重试快速失败 + 脱敏］、`worker-stream-store.ts`［`500ms` 批量落库 + 关键事件同步刷盘］、`acp-client.ts`［严格 Bot 沙盒、`AcpRpcError`、全链路脱敏与真实 usage 提取］、`acp-runtime-driver.ts`［每成员常驻热会话池 + 只读沙盒注入 + `onUpdate` 流式透传］、`acp-provider-registry.ts`［只读沙盒分级与 Windows OpenCode 鉴权对齐］、`worktree-manager.ts`［`reconcileExpiredFailedWorktrees` 5 道安全闸门 TTL GC］、`merge-queue-service.ts`［稀疏误删与 Unity `.meta` 伴生合入守卫］）、`apps/server/src/realtime/`（`ws-hub.ts` 4 MB 背压与 `pendingRunMessages` 500 上限 + `bot_turn.delta` 可丢弃增量、`transcript-buffer.ts` 256 KB 分段 / 2000 序号有界缓存）、`apps/server/src/http/routes/dispatch/` 7 域（`dispatch.routes.ts` `2,495 → 23`，`project-thread.routes.ts` 支持统一主管主干 Opt-In 切换与 100% 懒 Mission）、`apps/server/src/services/dispatcher/` 8 模块（`dispatcher-service.ts` `4,784 → 1,066`、`harness-workers.ts` 直通 `sendMode` 与项目级 `recoverProjectDispatch`）、`apps/server/src/services/blueprint-service.ts`（蓝图会话解耦）、`apps/server/src/services/task-report-service.ts`（强血缘 `source_session_id`/`initiator_member_id`/`work_item_id`）、`apps/server/src/org/`（`org-scope.ts`［`OrgScopedTables` / `STUDIO_GLOBAL_SCOPE_ID` 全局作用域统一路由］、`work-item-service.ts`［Wave B-2 职责分离状态机、`ensureWorkItemForBotDispatch`、`submitWorkItemForReview`、`completeWorkItem`］、`supervisor-mission-service.ts` 两级收口总线/成本归集/策略覆盖、`member-resident-session-service.ts` 单脑常驻会话与 Mind Checkpoint、`member-read-context-gateway.ts` 纯只读三账本独立预算与 SHA-256 哈希差量/私聊隔离、`gsorg-tool-executor.ts` 全员多 Agent/动态群工具平权 + 3 项审阅工具 + 血缘绑定 + `ensureActiveMission`、`org-guardrail-service.ts` 动态群硬护栏、`org-message-bus.ts` 统一 `INBOX_UNREAD_REASONS` 未读口径、`canViewThread` 严格 DM 双用户隔离［管理员不可绕过］、`markThreadDeliveriesRead`、动态群、`upsertStructuredCardMessageInDb`/`postStructuredCardToThread`/`backfillLegacyDispatchMessagesToHomeThread`/`recordFastPathExchangeInThread`、`bot-turn-runner.ts` 两级收口/熔断唤醒活跃负责 Bot/60ms 流式节流器 `onUpdate`/`onTurnDelta`/未绑定回合 `"canceled"` 收口/`requiresDirectorClosure` 自动归档/遥测透传/防重复 Level-1 唤醒守卫/显式 `cardKind: "mission_summary"`，配合 7 道 Token 防漏闸门［默认平衡省流档 `balanced`］）、`apps/server/src/app.ts`（`WorkItemService.onWorkItemSettled` 接线、`broadcastOrgThreadEvent` 统一私聊/DM 隔离、`onTurnDelta`、`onTicketAccepted`/`onTicketChanged` 与 5m 定期维护扫描 `runPeriodicMaintenanceSweep`［常驻会话休眠 + 驱动驱逐 + 过期失败 Worktree TTL GC］）、`super-agent-harness-service.ts`、`project-knowledge-service.ts`、`project-ledger-service.ts`、`durable-execution-service.ts`
  - Web 与桌面 UI v8.0 / R7 + Mobile v9.0 入口：`apps/web/src/components/AppShell.tsx`（组合层）、`apps/web/src/lib/store.tsx`（`7,488 → 544` 组合门面 + `apps/web/src/lib/stores/` 6 切片［含 `activeBotTurnsByThreadId`/`subscribeBotTurnStream` 与 `openOriginThread`/`openWorkItem`/`PendingCommRouteTarget`］ + `query/invalidation-bus.ts` + `domains/domain-registry.ts`［含 `MOBILE_PRIMARY_TABS` 4-Tab 注册］）、`apps/web/src/lib/mobile-navigation.ts`（Mobile v9.0 推入栈、`shouldHideMobileTabBar`、`useMobileTabScrollRestore`）、`apps/web/src/lib/v3/use-swipe-dismiss-keyboard.ts`、`apps/web/src/lib/session-lineage-ui.ts`、`apps/web/src/lib/api.ts`（与 `@gamestudio/protocol` 对齐 DTO + `sendMode` 直通 + 预览沙箱令牌 + 9 项 Phase 3 成员 Agent/动态群/根任务/策略 API + 全局多机器人 API + `linkSessionToWorkItem`/`convertTicketToWorkItem`/`markOrgThreadRead`）、`apps/web/src/lib/api-v3/{threads,member-agents}.ts`（`isGlobalOrgThreadsEnabled()` 默认 `true`，`member-agents.ts` 复用 `api.ts` 同名方法）与 `lib/v3/{chat-bot-tree,use-scoped-comm-data,use-comm-tree-view-model}.ts`（统一 `CommScope` 数据层、会话 vs AI Agents 分层、人类「我的 AI Agents」节点与 Bot `scheduling_tickets` 合并、运行态 `正在输入…` 摘要）、`apps/web/src/lib/use-worker-live-session.ts`（共享 Worker 会话控制器）、`apps/web/src/lib/mentions/` 与 `components/chat/MentionPopover.tsx`（光标感知结构化 `@` 提及引擎）、`apps/web/src/components/WorkerSessionBreadcrumb.tsx`、`apps/web/src/components/v3/shell/{PrimaryIconRail,Col2DomainHost,ContextualMasterListShell,col2/*,MobileShell}.tsx`、`apps/web/src/components/v3/{global,board,comm,mobile,avatar,overlays,pages,dock,settings,qa}/`（含 `BotLiveTurnRow.tsx`、`use-bot-live-turn-stream.ts`、`ChatMemberAvatar.tsx` 旋转头像环、`UnifiedSupervisorChatBody.tsx`、`OrgMessageCard.tsx`、`GroupChatView.tsx`、`MemberChatView.tsx`、`SupervisorBriefCard.tsx`/`SupervisorReportView.tsx`、`SpawnMemberAgentModal.tsx`/`AddGlobalBotModal.tsx`、`GlobalCommCol2Panel.tsx`/`AllProjectsCommView.tsx`；**Mobile v9.0 新增**：`MobileGovernanceHubView.tsx`、`MobileHostConnectionCard.tsx`、`MobileProjectsTabView.tsx`、`MobileProjectWorkbench.tsx`、`v3/mobile/comm/{MobileCommGlobalView,MobileCommSubAgentsSheet,MobileCommTreeRows,MobileWorkerLiveView}.tsx`、`v3/mobile/workbench/{MobileWorkbenchTasksTab,MobileWorkbenchBoardTab,MobileWorkbenchDocsTab,MobileWorkbenchPreviewTab,MobileFullscreenPreviewOverlay,MobileWorkbenchTeamTab}.tsx`；**已退役**：`MobileMorePopover.tsx`、`MobileStudioPagesList.tsx`）、`apps/web/src/components/ui/`、`apps/web/src/lib/v3/`、`apps/web/public/avatars/studio-a/`（**36 款风格 A 统一职业正圆头像**，人机通用）、`apps/web/src/lib/themes.ts`（**34 套 Multica OKLCH 主题**）、`apps/web/src/lib/font-catalog.ts`（**38 款开源自宿主字体** + 系统字体）、`apps/web/src/lib/settings-catalog.ts` 与 `StudioSettingsView.tsx`（`5,152 → 423` 轻壳 + 懒加载分包，**R7 3 组 12 分类设置中心** + 统一 9 插件 `PluginStoreSection`）、`apps/web/src/components/right-dock/RightDockHost.tsx`（方案 A `320..680px` 按需辅助面板 + `36px` 纯 A 类独立工具轨，20 类内置 Pane）、`apps/web/src/styles/{multica-tokens,layout-3plus1,fonts,mobile-v2,work-detail-v5}.css` 与 `apps/web/src/styles/v3/`（含 `mobile-workbench.css`，**`19` 个 `--gs-z-*` 语义层级令牌**、0 裸写 `z-index`、**`46` 个有意保留 `!important`**）；新增执行遥测与工作区策略前端组件 `apps/web/src/components/execution/{ExecutionTelemetryStrip,BotTurnOutcomeNotice}.tsx` 与 `apps/web/src/lib/work-item-assignee.ts`；`apps/web/src/lib/use-chat-auto-scroll.ts`、`apps/web/src/lib/org-message-authorship.ts`、主包 **`index-BQQpDxZc.js` `321,024 B`（`gzip: 91.46 kB`，较历史基线 `1,423,206 B` 累计 `-77.4%`）**；新增本机免登录过渡组件 `apps/web/src/components/LocalDesktopConnectingView.tsx`
  - 服务端与插件入口：`apps/server/src/services/studio-overview-service.ts`、`apps/server/src/http/routes/{studio,org,dispatch,orca-dispatcher,plugins,blueprints}.routes.ts` 与 `apps/server/src/http/routes/org/` **11 域**（`org.routes.ts` `2,743 → 28`，新增 `member-agents.routes.ts`、`missions.routes.ts` 与 `global.routes.ts` 10 条受 `userGuard` 保护全局 Org 路由，`work-items.routes.ts` 新增 `link-session`，`messaging.routes.ts` 新增 `threads/:threadId/read` 并在主管 `home` 线程始终走统一主干，完整保留 **163 路由**）、`apps/server/src/plugins/`（缩权解环插件宿主，**Wave 4 已彻底移除 `@deprecated appCtx` 兼容 shim**、热卸载/410 路由闸门、项目级配置 API、`UnityGamePreviewProvider` 挂载 `GamePreviewProvider` 契约、SQLite `studio_plugins` 持久化）、`apps/server/src/db/migrations/001..056_*.sql`（**共 56 个唯一迁移**，含 `046_model_pool_tag_dispatch.sql`、`047_work_item_lifecycle_stage.sql`、`048_user_role_title.sql`、`049_perf_indexes_and_scope_prep.sql`、`050_unified_member_runtime_and_missions.sql`、`051_unified_supervisor_chat_backfill.sql`、`052_global_org_scope.sql`、`053_scheduling_workspace_telemetry_v2.sql`、`054_inbox_read_state.sql`、`055_backfill_legacy_message_authorship.sql`、`056_unified_session_work_item_lineage.sql`）、协议 `packages/protocol/src/{studio-overview,user-avatars,org-bus,org-phase2,member-runtime-policy,plugins,message-entities,worker-stream,redaction,scheduling-errors,workspace-policy,execution-telemetry,inbox-read-state,session-lineage,ws-protocol}.ts`、`packages/browser-cli/`（`gs-browser` CLI）、`packages/unity-live-preview-upm/`（独立本地 UPM 包 `com.gamestudio.live-preview` `0.8.1`，由 `scripts/stage-desktop-server.mjs` 随桌面端离线打包携带）
  - 视觉门禁与验收参考：`scripts/verify-ui-v3-visual.mjs`（Wave 4 瘦身为 **`96` LOC 薄门面**，完整保留 `45` 个 named exports，`verify:ui-static` 8 项静态 + `verify:ui-selftest`）、`scripts/visual-qa/`（**`31` 模块**）、`scripts/lib/qa-cdp-and-server.mjs`（`468` LOC 共享 CDP/服务脚手架）、`scripts/verify-web-real.mjs`（`481 → 269` LOC，`verify:ui-real`）、`scripts/seed-ui-v3-demo.mjs`（`1,175 → 1,124` LOC）、`docs/qa/ui-v3/screen-coverage.json`、`docs/qa/ui-v3-acceptance.md`、`docs/art/ui-reference/v3/`
  - 桌面打包入口：**`apps/desktop-electron/`**（Electron `45.8.2`：`src/main.ts`、`src/local-desktop-auth.ts`［loopback 零 TCC 密钥读取与 `bootstrap_local_desktop_session` 主 UI IPC］、`src/server-manager.ts`［纯 XML LaunchAgent 双 `STUDIO_DATA_DIR` 零 TCC 防护］、`src/updater.ts`、`src/browser/` 20 模块拆分［`browser-manager.ts` `2,953 → 683`、`browser-importer.ts` `2,280 → 629`、`password-vault.ts` `1,406 → 254`］、共享表面宿主 `native/surface-host/`、`native/build-addon.mjs`［默认 release 隔离测试导出，`--enable-test-exports` 供测试］、`scripts/package-mac.mjs`、`scripts/package-win.mjs`、`scripts/sign-minisign.mjs`）；旧 Tauri 2.4 遗壳 `apps/desktop/`（`71` 文件 / `11,453` LOC）已于 Wave 2 正式退役
- **专项 Skills 与 Gate**：`.agents/skills/gamestudio-{dev-verify,ui-design,desktop-release}/SKILL.md` 与 `.gamestudio/gate.json`
<!-- manual-notes:end -->
