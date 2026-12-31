---
name: gamestudio-dev-verify
description: GameStudio 全仓（packages/*、apps/*）开发、构建、类型检查、Vitest 全仓回归（基线 442 个测试文件 / 2,867 个用例）、UI 静态/DOM 门禁及服务端 API / 无头 Chromium 实机验收指南。修改服务端、前端、桌面端或协议代码时使用。
---

# GameStudio 全栈开发与验证（Dev & Verify）

## 1. 动工前必读上下文
- [AGENTS.md](AGENTS.md)
- [CONSTRAINTS.md](docs/_ledger/CONSTRAINTS.md) 与 [REPO_MAP.md](docs/_ledger/REPO_MAP.md)
- [gamestudio-architecture-v2.md](docs/tech/gamestudio-architecture-v2.md)
- [verification-baseline.md](docs/qa/verification-baseline.md)

## 2. 外置盘与环境变量硬约束
- 构建与测试命令务必注入：`TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio`
- 控制面运行时数据目录：`STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData`
- 严禁将大量缓存或构建产物写入系统盘 `/tmp`。

## 3. 代码修改后的必行门禁

1. **快速确定性门禁**：
   ```bash
   node scripts/check-migrations.mjs && \
   node scripts/sync-versions.mjs --check && \
   TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck && \
   npm run verify:ui-static
   ```
   - `check-migrations.mjs` 确认 SQLite 迁移前缀严格唯一（现行 `001..057`，共 57 个，含 `050_unified_member_runtime_and_missions.sql`、`051_unified_supervisor_chat_backfill.sql`、`052_global_org_scope.sql`、`053_scheduling_workspace_telemetry_v2.sql`、`054_inbox_read_state.sql`、`055_backfill_legacy_message_authorship.sql`、`056_unified_session_work_item_lineage.sql`、`057_task_decisions_and_doc_links.sql`）。
   - `sync-versions.mjs --check` 确认跨端版本号单源一致（`inSync: true`）。
   - `verify:ui-static` 执行 8 项 UI 静态规则扫描（须 **0 hits**）。

2. **全仓构建、类型检查与全量单测**：
   ```bash
   TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run build && \
   TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck && \
   TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm test
   ```
   - **现行测试基线**：`442` 个测试文件 / `2,867` 个用例，覆盖 `packages/{protocol,studio-mcp,browser-cli}` 与 `apps/{server,web,runner,desktop-electron,relay}`（含 Item 129［Stage 1 `085f637` + Stage 2 `2651ac7`：新增 6 域分级本地结构化 NDJSON 诊断日志 `apps/server/src/diagnostics/`、发布版硬锁纯 `error` 零追踪与本机留存零外传约束（`CONSTRAINTS.md` 第 7 节）、递归敏感字段脱敏、按天 `50 MB` 滚动与 `14` 天清理、运行期日志桥接 `apps/server/src/lib/runtime-log.ts`、全 6 域接线以及离线只读分析 CLI `scripts/analyze-local-diag.mjs`；新增 `local-diagnostic-logger.test.ts`、`analyze-local-diag.test.ts`、`local-diagnostic-wiring.test.ts`］、Item 128［Track 1 `9a3d621` + Track 2 `1807055`：主管 `ticket_result` 线索化与只读证据、本机免登录会话防挤出、通用引擎无关 Worktree 初始化钩子 `worktree-setup-hooks.ts` 与宿主环境隔离、报告媒体持久化与正式文档分离、Token 用量回写，以及前端 7 项体验修复（`ActiveTasksStatusCard.tsx` 单一活跃任务卡、工具调用细粒度分类与步骤数对齐、Worker 面包屑耗时、会话列表悬停控件收敛、正式文档守卫、收件箱桌面默认选中首项、桌面 401 静默刷新与预览净化）；新增 `track1-director-ticket-result-and-ws.test.ts`、`track1-report-media-persistence.test.ts`、`track1-worktree-generic-setup-and-usage.test.ts`、`dogfood-ux-fixes.test.tsx`］、Item 126［Stage 1 `fc2c9f2` + Stage 2 `913f820`：幂等迁移 `057_task_decisions_and_doc_links.sql` 新增 `work_items.task_archetype`、`work_item_decisions` 与 `work_item_doc_links` 并回填历史正式文档链接、6 条任务决策与文档关联 Org 路由使总路由增至 `11 域 / 170 路由`、全站统一圆形动态进度图标 `TaskStatusRingIcon`、任务主画布版式 A（内联属性条 `TaskInlinePropertiesBar` / 关键决策区 `TaskDecisionsSection` / 正式文档关联区 `TaskPublishedDocsSection` / 过程记录折叠区 `TaskProcessRecordsSection` 与精简 `TaskDetailHeroHeader` / `TaskSubtasksTreeSection` / `WorkItemDetailCanvas`）、文档域「文档树 | 按任务浏览」双视角与文档双向回链（`DocsCol2Panel` / `ProjectKnowledgeBaseView` / `KnowledgeDocRightDockPane`）；新增 `task-decisions-and-progress.test.ts`、`task-decisions-and-doc-links.test.ts`、`task-status-ring-icon.test.tsx`、`task-layout-a-and-docs-dual-view.test.tsx`］、Item 125［方案 A+B 融合任务界面重设计：协议层动态产出物 SSOT（`task-artifacts.ts`）与零迁移只读增量聚合接口、单列聚焦任务画布（`WorkItemDetailCanvas` 4,033→1,516 LOC / `WorkItemRightDockPane` 1,171→828 LOC，消除 5 处重复源、固定 4 页签与重型 Stepper）、第 21 个内置辅助面板 `task_summary` 纯引用式汇总验收报告与双轨报告渲染器收敛（`UnifiedTaskReportSections.tsx`，`TaskReportTypedBody` 与 `InspectorTaskReportBody` 净瘦身 898 行）、全类型报告零空壳与 `mandate-sanitizer.ts` 防调度模板泄漏、媒体一等公民画廊与 `knowledge/raw` 相对路径归一化；新增 `task-artifacts-view-model.test.ts`、`work-item-detail-artifacts.test.ts`、`task-detail-scheme-a.test.tsx`、`task-report-unified-renderer.test.tsx`］、Item 124［方案 B「模型池与调度」全链路重构：物理准入与软偏好彻底分离（仅保留 Provider 在线/冷却/上下文窗口/`image_generation`/`video_generation`/带图或显式视觉盲审 `vision`/`generalAgent` 硬准入，取消软质量硬拒单与「已池内降级」/`degradedFrom` 噪音，严守未入池模型绝对禁调度红线）、三大调度策略 `dispatchStrategy`（默认 `smart_tier` 智能分档 / `priority_order` 顺序优先 / `quality_first` 质量优先）与 `rowIndex` `#1→#N` 一等公民优先级（存量 `model_pool_json` 与 `dispatchBias` 无损兼容、零新增迁移）、无图 `ui_visual` 解除视觉硬锁、`BotTurnRunner` 与全链路调用方统一按池顺序调度并对齐 `POST /api/studio/dispatch/simulate`、极简 5 列「模型池与调度」UI（零工程黑话、移除自定义能力列、二元能力纠偏弹层、`<StudioSelect>` 推荐档位与 2 项折叠高级开关）；新增 `scheme-b-model-pool-dispatch.test.ts`、`scheme-b-unified-pool-callers.test.ts`、`scheme-b-model-pool-ui.test.tsx`］、Item 123［方案 B 能力矩阵软/硬分层与池内软降级 `matrix_soft_capability_fallback`、R0 只读工具 `org_model_pool`、显式指定优先与零擦除 + 卡片内 Quiet Style v4 换模型弹窗 `org-msg-handoff-modal`、诚实保留工作区文案与确定性失败重试守卫 `DETERMINISTIC_FAILURE_RETRY_BLOCKED` + 失败去重、因果元数据贯通与因果簇重排、单一事实源状态投影器 `execution-state-projector.ts` + `syncMissionOperationalStatus` + `StateReconciler` Step 5 + `DirectorDigestService` 停滞风险归类、以及 `SupervisorBriefCard` `HH:MM` 时间戳与按需收敛；新增 `matrix-soft-fallback-and-projector.test.ts`、`scheme-b-matrix-routing-and-state-consistency.test.ts`、`scheme-b-chat-causality-handoff-and-brief.test.tsx`］、Item 121［任务看板呼吸感精修、严格三层 `WorkItemCard`、W3C 嵌套横滚链 `overscroll-behavior-x: contain; overscroll-behavior-y: auto`、移动端看板同步提质与移除看板冗余列表视图 Tab（单项目 `看板 | 甘特 | 依赖`、全局总览 `总览 | 看板 | 甘特 | 依赖`），新增 `board-breathing-room.test.tsx`，以及前置 `3a57643` 聊天框用户/机器人消息气泡尖角修复 `chat-bubble-tails.test.tsx`］、Items 117+118+120 三路合入与接缝加固［Item 117 方案 B 聊天与任务权威状态根治 / `systemMirrored` 回复隔离 / 终态单调保护 / 零迁移启动幂等自愈 `state-reconciler.ts`；Item 118 方案 A+ 多槽活跃回合队列 / 单卡片原位演进 / ≥3 步默认折叠 / 跨消息引用锚点 / 多并行任务顶条；Item 120 服务重启热恢复会话收口为同一连续逻辑会话 / 顶栏实时累计计时 / 全中文状态标签；以及 `fca01f8` 四层 GPU 流光运行环 `AvatarRunningAura`］、Item 115［全端自动更新 RED→GREEN 端到端套件与 2 项 Electron 45 P0 线上缺陷修复：`createElectronNetFetchAdapter` 基于 `net.request` 修复 302 重定向取消、流式 O(1) 内存 RFC 7693 纯 JS `Blake2b512Hasher` 修复 BoringSSL 不支持原生 `blake2b512` 导致 Minisign `ED` 验签失败，新增 3 套永久真实 E2E 脚本 `verify-auto-update-e2e-{mac,win-red-green,web-ui}.mjs`、`verify-desktop-electron-windows-packaged.mjs` `phaseE_realAutoUpdate`、Electron/Android 双端口 TCP HTTP 回归及 `AppUpdaterE2ETest`（Android Gradle `11/11`）］、Item 114［W3C 原生三分类嵌套滚动链修复：移除全局未分层 `overscroll-behavior: contain` 污染，修复宽表格/代码/内嵌块滚动链阻断与横向滑屏］、Item 113［Windows/macOS/Android 全端自动更新链路修复：Electron `net.fetch` 系统代理与空闲超时重试、NSIS 防自杀与验签后停服、macOS 同卷原子替换与 LaunchAgent 保留、Android 原生 `AppUpdaterHelper` 绕过 CORS 与分架构 ABI 选包、以及 `updater.ts` `tar` 补齐 `windowsHide: true`］、Item 112［修复长 ACP 工具标题与 `session/load` 回放触发遥测 `ZodError` 导致控制面崩溃重启］、Item 109［默认单机器人日 Token/USD 上限 `0` 不限、人类主动对话仅阶梯软提醒、缓存 `0.1x` 折算并排除失败回合、友好 `guardrail_alert` 卡片、死字段修复与旧空壳 Mission 自动收口 + `PATCH .../org/missions/:missionId`］、Item 110［Windows 无边框融顶、移除遗留 36px 标题黑条、`47px` `titleBarOverlay` 精准配色对齐与 `windowControlsOverlay` 动态宽度追踪］、Wave B 统一血缘与职责分离状态机［迁移 `056`、审阅工具、`link-session`、全链路穿透］、Item 107［机器人「正在输入…」/旋转头像环/ACP `bot_turn.delta` 真实流式输出/私聊隔离/`threads/:threadId/read`/纯问答零 Mission/空简报卡修复］、Wave A 体验修复［收件箱服务端水位线、统一 `useChatAutoScroll`、历史作者回填与最新 N 条分页、顶部「我的会话」分组］、本机桌面免登录密钥握手 / 中转硬拦截 / LaunchAgent 零 TCC 双库保护 / 零闪屏直进与远端账密设置闭环、统一项目主管常驻单脑主干、11 域 / `170` 条 Org 路由、全局多机器人与跨项目群聊、Pre-Flight 缓存检出、12 类错误分类与 `waiting_auth_recovery` 就地恢复、4 模解耦 `WorkspaceManager` / 5 层只读沙盒 / 5 道 GC 安全闸门、18 阶段遥测与诚实活跃计数、5 态弹性 Worker `5m` 热返工宽限 + `24h` 失败 Worktree 回收、7 道 Token 防漏闸门默认平衡省流档以及 **Mobile v9.0/v9.1** 4-Tab 极简外壳 / 统一沟通与 AI 助手 / Inbox Zero / 单项目工作台回归）。
   - 架构治理波次推进中测试文件数与用例数可能动态变化，**通过标准为全量 `0 failed`**。

3. **服务端 / 前端改动追加实测**：
   - **UI 静态与视觉自测**：前端/样式/布局改动须通过 `npm run verify:ui-static`（8 项静态门禁 0 hits）、`npm run verify:ui-selftest`（`--self-test --port 3992`）与 `npm run verify:ui-real`（`0 console errors`）。
   - **视口与架构基准**：桌面 **`1440×900`**（兼顾 `1280×800`）v8.0 / R7 7 域 `3+1` 空间架构（Col 1 `52/180px` 可拖、Col 2 `260px` 禁折叠、Col 3 默认 `1128px / 78.3%`、Col 4 方案 A 按需辅助面板 + `36px` 独立工具轨），移动 **`390×844`** **Mobile v9.0** `48px` 单顶栏 + 4-Tab 底栏（沟通 / 收件箱 / 项目 / 我）+ 单页推入栈（沉浸态隐藏底栏，已退役 `MobileMorePopover` / `MobileStudioPagesList`）。
   - **服务端联调**：仅在发版或需要刷新运行中 `:3900` 编译产物时执行**单次** `npm run server:restart`，随后核对 `GET /healthz`（`ok: true`、`serverCodeStale: false`、`pendingMigrationsCount: 0`）以及 `/api/studio/overview`、`/api/plugins`、`/knowledge`、`/ledgers`、`/dispatch` 返回。
