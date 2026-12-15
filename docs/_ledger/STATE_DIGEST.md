# GameStudio · 现行系统状态摘要 (STATE_DIGEST)

- **引擎类型**: web | **会话状态**: working | **任务进度**: 14/21 | **已压缩轮数**: 6
- **当前主线目标**: 现在还有一个问题啊，就是我希望有一个地方可以显示我的所有的订阅的额度、使用量之类的东西。然后这个地肯定不能显示在二级菜单里面。你可以在这个对话框呀，或者是左下角的制作人那啊，有一个大概的图标。然后我点进去，有一个小弹框一样的感觉，可以看到我已经启用的所有的使用额度。然后外面的这个小图标，你也不要真直接做成一个图标，你可以搞成那种能够指示大概的一个范围的、使用
- **最新进展**: 2 个工单正在后台推进

## 近期任务记录
- [Usage & Quota Experience Engineer (Full-stack)] 订阅额度/使用量入口：使用范围指示器 + 额度概览小弹框（不进二级菜单） (queued, T2)
- [Protocol & Coordinator Design Engineer] Superintend 总控角色边界修订：仅调度分配、不产出任何方案/决策内容 (done, T2)
- [Multi-device & Relay Backend Engineer] 手机 APP 外网直连：自建服务器中转方案设计落地 + APP 功能同步核查 (running, T2)
- [AI Dev Research Analyst] GitHub 收藏调研：AI 开发相关仓库思路盘点与 GameStudio 落地建议文档 (done, T2)
- [Frontend Interaction Engineer] 总控决策卡片修复：自由文本输入后无法发送（提交路径失效） (done, T2)
- [Knowledge Experience Engineer (Full-stack)] Wiki 二次返工：筛选状态丢失 Bug 修复 + 页面设计质感对标重做 (done, T2)
- [Frontend Interaction Engineer] 右侧停靠检查栏开合状态逻辑修复：折叠一次即完全关闭、移除面板内冗余关闭按钮 (done, T2)
- [Frontend Visual Polish Engineer] 会话内容间距修复：消除近零间距，重建舒适的垂直留白节奏 (done, T2)
- [Knowledge Experience Engineer (Full-stack)] 项目知识库升级为 Wiki：改名、筛选体系重构与界面质感优化 (done, T2)
- [Frontend Visual Polish Engineer] 全局 UI 视觉质感与舒适度系统性打磨（保三栏骨架与 --gs-* 令牌） (done, T2)
- [技术] 会话自动定位最新 + 长会话分页/增量加载 + 会话大纲快速跳转（端到端实现与自检） (done, T3, gate=passed)
- [技术] 消息发送即时反馈动画 + 等待回复期间的执行状态可见化（端到端实现与自检） (done, T3, gate=passed)

## 最近记忆压缩快照 (#6)
### 前序累积脉络
### 第 #1 轮归档摘要（共压缩 12 条历史对话）
- [制作人需求] 你好
- [制作人需求] 你好
- [制作人需求] 你好，请用一句话自我介绍，暂时不需要派发任何 Worker 任务。
- [制作人需求] 你好，请用一句话自我介绍，暂时不需要派发任何 Worker 任务。
- [制作人需求] 你好，请用一句话自我介绍，暂时不需要派发任何 Worker 任务。
- [制作人需求] 你好，请用一句话自我介绍，暂时不需要派发任何 Worker 任务。
- [调度路由] 总控已完成分析，暂无新增派单。



### 第 #6 轮归档摘要（共压缩 6 条历史对话）
- [调度路由] 已把你的需求原话连同项目硬约束一并转给一名端到端实现+自检的后台 Worker：由它按仓库现行规范补齐「每个子代理用什么执行器/模型在跑」的数据与展示，并在任务开始执行的地方加一个可点入的入口，进去就能看到完整执行步骤、以及总控和各子代理之间的协作关系网；完成后它会自己跑完构建、
- [成果] 本轮 1/1 项已完成（已修复看门狗误杀并核验通过）。 - [x] **技术 · Worker 执行器/模型可见 + 执行过程协作网可点入视图**：已交付执行器/模型运行时展示与执行过程协作网视图，全仓 21 套件与实机验收通过。
- [制作人需求] 请帮我解决 GameStudio 在浏览器里打开时感觉像“传统网页”而不是“原生 APP”的问题，同时把对应的手机 APP 打包出来看效果： 1. 浏览器与移动端全视口 App 化：桌面端和移动端统一采用锁定视口（`100dvh` / `

## 控制面与调度架构最新加固基线 (2026-12-10)
- **迁移与门禁**：`apps/server/src/db/migrations/` 已完成 `001`..`013` 全唯一前缀规范（新增 `013_scheduling_capsule_persistence.sql`），并由 `scripts/check-migrations.mjs` 纳入 `.gamestudio/gate.json`。
- **调度并发与零漏投**：落地 `serialSharedLeases` 原子抢占互斥、MCP `worker_check_inputs` + 结单未投递输入阻塞门禁，以及 `sendPrompt(..., { onDispatched })` 精确投递边界。
- **人类等待与总控性能**：落地 `waiting_human` 阶段锁/空闲休眠、`capsule_message_id` 持久化、总控热会话增量路由 + 8 轮轮转 + `coord_route(replyText)` 一步响应，以及只读 `allowDirtySnapshot` 与 `/scheduling/workspace/checkpoint`。
- **构建漂移与实机验收**：`/healthz` 已暴露 `buildMismatch` / `serverCodeStale` / `pendingMigrationsCount`，`AppShell` 头像菜单就地提醒；新增 `npm run verify:ui-real`（零 Mock 真实服务端 + 无头 Chromium CDP 校验）。
- **ACP 调度韧性与断网自愈**：落地 `failure-recovery.ts` 失败分类与 `-32000` 联网消解、`AcpClient` 管道安全防护与 `session/load` 恢复、非阻塞 `EffectsQueue` 与依赖零空转唤醒、单一 `projectTicketState` 投影管线（含对称 Coordinator/Worker/L1 恢复），以及 Web 端 `waiting_network`/`auto_retrying` 胶囊与抽屉恢复可视化及「立即重试」。
- **脏主干三方自动合入与防重复弹卡**：`WorktreeManager` 改用临时索引只读全量快照捕获未跟踪文件，`MergeQueueService` 打通脏主干真实 L0/L1 三方合并、门禁复验与原子增量落盘（仅真实无法消解冲突/锁定约束才升 L2），并阻断 `stop_session` SIGTERM 误触发重排循环与重复合入决策卡，统一 `approveTicketMerge` 成果卡与下游唤醒。
- **Worktree 软链隔离与「确认合入」闭环加固（2026-12-12）**：`WorktreeManager.ensureGitExclude` 向 `.git/info/exclude` 注入 `/node_modules` 消除软链误报 `?? node_modules` 与三方增量冲突；`MergeQueueService.approveMerge` 透传 `producerApproved: true` 真实放行合入并清理现场，区分 `isStrictReadOnlyResearchTicket` 让常规调研/规划修改无缝走 L0/L1 三方合入；`SchedulingEngine.workerReport` 增加 `ready_to_merge`/`merging`/`merge_blocked` 幂等守卫。
- **单调状态机护栏、脑裂自愈与 Worktree 门禁回退（2026-12-12）**：`markAssignmentRunning` 增设终态/合入阻断、`retryTicket` 拦截 `ready_to_merge`/`merging`、`markTicketMerged` 与 `handleDeliverInputEffect` 清除并发复活竞态，`reconcileInterrupted` 启动自动收敛已合入脑裂工单并唤醒下游；`runDeterministicPostGate` 支持回退主仓 `.gamestudio/gate.json`；解决并发合入导致的双 `017` 迁移撞车（`019_capability_pack_v2.sql`）。
- **多 CLI 额度容灾、能力底线守卫与 Orca 式跨 CLI 上下文交接 Phase A（2026-12-12）**：落地 `020_model_failover_and_interactions.sql`、`failure-recovery.ts`（`quota_exhausted` + 复位时间解析）、`QuotaCooldownRegistry`（`providerId:poolId` 隔离冷却与安全余量预警）、`ModelFailoverResolver`（P1 同 CLI 热切 → P2 零配置跨 CLI 同款模型 → P3 显式备选 + 弱/免费模型拦截，严禁隐式跨模型）、`handoff-context.ts`（SQLite + 只读 Git 现场零污染高保真上下文）、`worker_read_session` / `worker_search_session` 只读 MCP 工具及总控/追单对称容灾与设置/冷却重置 UI。
- **最近完成（2026-12-12）**：
  - **阶段一**：完成通用多 CLI 模型配额自动回退与同源上下文接力（QuotaPool 冷却、同款跨 CLI 接力、严格能力底线、总控回合原地重试、`worker_read_session`/`worker_search_session` 高保真按需取回与 Web 设置/额度交互）。
  - **阶段二**：完成跨 CLI 协同总线（`worker_consult_peer` 只读沙盒专家会诊、`worker_request_review` 与 `autoPreMergeReviewEnabled` 合并前异构盲审自动打回 1 轮、`worker_delegate_stage` 单写者分段接棒、制作人 `GET .../interactions` & `POST .../handoff` 手动接力 API、执行图 `peer:*` 协同节点与 `handoff | consult | review | delegate` 边/步骤、实时会话流 4 类协同卡片及右侧检查栏切换 CLI 控件与设置中心策略开关）。
- **验证基线（2026-12-12）**：全仓 clean `npm run build && npm run typecheck && node scripts/check-migrations.mjs && npm test` **94/94 套件 570/570 用例**全通过（`001..020` 迁移全唯一）；`npm run verify:ui-real` 实机 `webBuildId=mxkdcdcj-qvb2vz`、`consoleErrors=0`、`exceptions=0` 通过。
