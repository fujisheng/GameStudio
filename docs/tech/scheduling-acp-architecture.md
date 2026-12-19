---
status: canonical
version: 1.0
---

# GameStudio 自研 ACP 调度与隔离 Worktree 架构规范

GameStudio 采用**单一、持久、高响应、订阅 CLI 优先的自研 ACP（Agent Client Protocol）调度引擎**，彻底移除了外部 Orca 中间层与直连 API 双模兼容分支。

## 1. 核心架构分层

1. **可插拔运行时与自发现注册表**：
   - `AgentRuntimeDriver`（`apps/server/src/scheduling/runtime-driver.ts`）：统一会话生命周期抽象（`listProviders`、`checkHealth`、`startCoordinatorTurn`、`startSession`、`sendPrompt`、`cancelTurn`、`stopSession`）。
   - `AcpProviderRegistry`（`apps/server/src/scheduling/acp-provider-registry.ts`）：默认内置自发现 `opencode2`（`opencode acp`）与 `antigravity`（`agy acp`），并预留 `registerProvider(...)` 接口供后续无缝接入 Claude Code / Codex 等订阅 CLI。
   - `AcpClient` & `AcpRuntimeDriver`（`acp-client.ts`、`acp-runtime-driver.ts`）：基于 NDJSON-RPC 管理 ACP 子进程与总控常驻热会话池，剥离宿主环境干扰变量后拉起干净子进程。
   - `SchedulingMcpGateway` & `mcp-stdio-bridge.ts`：Loopback HTTP MCP 网关与 Stdio 桥接，按角色签发短 Token 绑定工具集合，并对 `agy acp` 前置 `server/discover` 探针立即返回 `-32601`。

2. **工具级权限沙箱（Sandbox Policy，非纯提示词约束）**：
   - `COORDINATOR_SANDBOX_POLICY`：在 `session/request_permission` 层拒绝源码读写/Shell/Web 工具，OpenCode 同时注入项目 `opencode.json` 生成只允许 `gs-coord*`/`coord_*` 的 `gs-coordinator` Primary Agent；总控仅暴露 `coord_list_tickets`、`coord_route`、`coord_note`、`coord_ask_user`、`coord_request_status`、`coord_reply`。
   - `WORKER_SANDBOX_POLICY`：Worker 仅获得 `worker_report`、`worker_handback`、`worker_request_merge`、`worker_read_context`，并在工作区作用域内开发交付。
   - `INTEGRATOR_SANDBOX_POLICY`：L1 合并整合者仅暴露 `integrator_report_resolved` 与 `integrator_escalate`。

3. **确定性状态机与高响应并发调度**：
   - **领域模型拆分**（`apps/server/src/db/migrations/008_scheduling_acp.sql`、`apps/server/src/scheduling/types.ts`、`scheduling-engine.ts`）：分离逻辑工单 `scheduling_tickets` 与尝试实例 `scheduling_assignments`，所有状态变更在 SQLite 事务内同步持久化 `scheduling_effects` Outbox。
   - **极速路径与合并防重**：
     - `tryDeterministicFastRoute` 在 `<1ms` 内处理 `/status`、`/stop`、`/retry` 与明确的人类回复，免于唤醒总控 LLM。
     - `EffectsQueue`（`effects-queue.ts`）：基于 `setImmediate` 唤醒、`EffectLaterError` 延后重排及同 ID 投递合并（Generation Coalescing）实现近零延迟并发派单。
     - `WorkerSlots`（`worker-slots.ts`）：硬限制并发行数，额外保留 `+1` 人类直达高优槽位（`priorityHuman`）。
   - **合并执行（Attach）与防乒乓退单（Handback Safety Valve）**：同工单在跑时 `coord_route(attach)` 直接复用并投递补充指令；Worker 判断偏离职责时可调用 `worker_handback` 退回总控重派（触发 `handed_back_triggers` 禁回防死循环）。

4. **项目本地隔离 Worktree 与三级串行合入漏斗**：
   - `WorktreeManager`（`worktree-manager.ts`）：隔离工单工作区统一创建于 `<projectRoot>/.gamestudio/worktrees/<shortId>-<slug>`（分支 `gs/ticket/<shortId>-<slug>`），通过 `<gitCommonDir>/info/exclude` 自动忽略且不污染 `.gitignore`；若主工作区脏或非 Git 仓库，自动降级为 `serial_shared` 串行模式（禁止隐式 `git stash`）。
   - **依赖复用与准备钩子**：当锁文件与 `HEAD` 匹配时符号链接复用主仓 `node_modules`，若 `.gamestudio/worktree-prepare.json` 失败则清理空 Worktree 目录。
   - `MergeQueueService`（`merge-queue-service.ts`）：按项目串行推进三级合入漏斗：
     - **L0**：`rebase` 到最新主干 + 运行 `.gamestudio/gate.json` + `--no-ff`（或设置项指定 `--squash`）合入（支持 `mergeAutoL0` 开关与制作人确认卡），成功后自动清理临时 Worktree 与已合入分支。
     - **L1**：L0 冲突或门禁失败时自动拉起临时 `integrator` Worker 解决冲突与门禁后再次合入。
     - **L2**：多次整合失败、主仓变脏或触发 `CONSTRAINTS.md` 硬约束时暂停并生成人工裁决卡，保留 Worktree 现场供制作人拍板合入（`approve`）或废弃清理（`discard`）。

5. **控制面 HTTP 接口（`apps/server/src/http/routes/dispatch.routes.ts`）**：
   - `GET /api/runtime/status` — 自研 ACP 运行时健康状态与已发现 CLI。
   - `GET /api/runtime/providers` — 自动发现的订阅 CLI 列表与 MCP 能力（支持 `?refresh=1` 强制重扫）。
   - `GET /api/projects/:projectId/scheduling/tickets` — 项目工单与合并队列状态。
   - `POST /api/projects/:projectId/scheduling/tickets/:ticketId/merge/approve` / `discard` / `retry` — 制作人合入裁决、废弃与失败重试入口。

## 2. P0/P1 运行时加固与实机基线（2026-12-09）

1. **OpenCode v2 沙箱、隔离配置与模型选优**：
   - `writeOpenCodeCoordinatorConfig` 写入项目隔离 `.xdg-config/opencode/opencode.json` 并通过 `XDG_CONFIG_HOME` 剥离全局用户插件 bloat，启用 OpenCode v2 `agent["gs-coordinator"].permission` 白名单放行 `execute` 与 `gs-coord*`/`coord_*`。
   - `AcpClient.evaluatePermissionRequest` 允许总控在 `kind === "other" && name === "execute"` 进入 Code-Mode 沙箱，同时阻断源码/Shell/Web/Subagent 工具；`SchedulingMcpGateway.waitForToolsListed` 等待 HTTP MCP 异步 `tools/list` 就绪；`pickPreferredSubscriptionModel` 自动跳过 `*-free` 免费限额模型优先选用 `opencode-go/*` 订阅模型。
2. **Worker 生命周期收敛、串行合入与实时日志**：
   - `SchedulingEngine.workerReport` 终态自动入队 `stop_session` 并在 `handleLaunchAssignmentEffect` 结束时立即回收 `stopSession` + `revokeToken`（保留 `waiting_human` 交互会话），配备一次静默退纠偏保底。
   - `SchedulingMcpGateway.worker_request_merge` 仅在 `status === "ready_to_merge"` 入队，配合 `finalizeSerialMergedTicket` 修复 `serial_shared` 胶囊进度与成果卡合成。
   - `handleRouteTurnEffect` 精确收敛 `coordinator_plan_start` 轨迹事件至 `done`/`failed`，并通过 `coordTurnActedProjects` 去重避免工具调用后重复落盘推理文本。
   - `handleLaunchAssignmentEffect` 通过 `onUpdate` 与 `worker_report(progress)` 聚合实时日志到 `workerLiveLogs` 环形缓冲区并在 `/workers/:jobId/logs` 返回。
3. **Git 工作区洁净度与 UI 控制面增强**：
   - `createCraftProject` 对已含 `.git` 的仓库不再写入未追踪 `README.md`；`scaffoldStarterWebGame` 初始化干净 `main` Git 仓库与 `.gitignore`（忽略 `.gamestudio/worktrees/`）。
   - `StudioSettingsView` 开放总控与 Worker 订阅模型下拉建议输入框（`<datalist>`）；`ExecutionInspectorDrawer` 在 Worker 卡片直接展示 Worktree 分支、L0/L1/L2 合并队列状态与「确认合入主干 / 废弃分支」操作。
4. **实机验证基线**：
   - 全仓 `npm run build && npm run typecheck && npm test` 通过 **29 套件 196 用例**。
   - 真实 CLI 联调（`opencode2` 总控 + `antigravity` Worker，隔离端口 3920 实测）：总控路由 **8.0s**，隔离 Worktree 开发、门禁校验与 L0 自动合入全链路总耗时 **44.2s**，Worktree 与临时分支全清理，结束后 `ps aux` 残余 Worker/Bridge 进程为 **0**。

## 3. 长任务 Worker 零误杀活性监管

1. **Worker / Integrator 取消固定超时（`timeoutMs: 0, idleTimeoutMs: 0`）**：
   - `AcpRuntimeDriver.startSession` 与 `sendPrompt` 调用 `AcpClient.prompt(..., { timeoutMs: 0, idleTimeoutMs: 0 })`，不再因长耗时编码、构建、测试或模型深度思考触发固定倒计时误杀；仅依赖子进程 `close` 退出事件与 JSON-RPC 协议错误立即判定真实崩溃，并保留一次 `end_turn` 未汇报保底追问。
2. **总控活跃续期空闲保护**：
   - `startCoordinatorTurn` 保留 `idleTimeoutMs: 180_000`；每次收到 `session/update` 或入站请求自动重置空闲定时器，异常后失效回收旧热会话并在下轮重建，防止前端卡死在 `planning`。
3. **实时阶段追踪与非破坏性死循环预警（`WorkerActivityTracker`）**：
   - `apps/server/src/scheduling/worker-activity-tracker.ts` 实时解析 `session/update` 流为结构化 `liveActivity`（`initializing` / `thinking` / `tool_running` / `responding` / `waiting_human`），通过 `GET /api/projects/:projectId/scheduling/tickets` 暴露并在右侧抽屉 `ExecutionInspectorDrawer` 实时渲染。
   - 仅当完全相同的 `(toolTitle + normalizedError)` 指纹连续失败 **5 次**时，写入 `watchdog_probe` 事件并向对话流推送一条非破坏性提醒，绝不擅自杀死正在运行的 Worker。

## 4. Superintend 总控内容级角色边界（2026-12-09）

除第 1.2 节的工具级权限沙箱外，Superintend（总控调度器）同时受**内容级角色边界硬约束**（详见现行规范 [coordinator-role-boundary.md](coordinator-role-boundary.md) 与 `docs/_ledger/CONSTRAINTS.md` 第 5 节）：

1. **职责唯一性**：总控仅负责调度分配（`accept / attach / stop / ignore`）、制作人意图/已拍板硬约束与验收要求转述，以及工单状态回报与缺失信息提问；**严禁产出任何技术方案、架构思路、拓扑概述、代码块、分步实现路径或未经工单验证的「方案预告」**，所有技术决策完全归属下游 Worker 工单内部解决。
2. **协议级与网关级结构性拦截**：`@gamestudio/protocol` 提供 `auditCoordinatorBoundary` 与 `COORDINATOR_ROLE_BOUNDARY_RULES`，在 `SchedulingMcpGateway`（`coord_reply`、`coord_ask_user`、`coord_note`）、`SchedulingEngine`（`coord_route` 的 `accept.mandate` 与 `attach.note`，支持对制作人原话原样引用豁免）及 `SchedulingOrchestrator`（`coord_raw_fallback` 原始文本兜底拦截）6 条出口通道全量生效，违规即时拒绝并阻止落盘。
3. **提示词与预设统一**：`handleRouteTurnEffect` 提示词、`COORDINATOR_TOOLS` 描述、`onCoordAskUser` 默认纯调度选项、OpenCode `gs-coordinator` Agent 描述与 `role-producer-orchestrator` 内置预设统一遵循该边界。

## 5. 架构与工具层全面加固（2026-12-10，14 轮实机审计修复）

针对实机 14 轮并发调度审计暴露出的数据库迁移冲突、共享工作区竞态、`attach/note` 漏投、`waiting_human` 空挂、总控长耗时与前后端版本漂移 7 类根因，完成全链路 TDD 修复：

1. **迁移唯一性治理与门禁**：
   - 将碰撞的 `010_*` / `011_*` 迁移重排为唯一前缀 `001`..`012`，并新增 [013_scheduling_capsule_persistence.sql](../../apps/server/src/db/migrations/013_scheduling_capsule_persistence.sql) 为 `scheduling_tickets` 增加 `capsule_message_id` 持久化列。
   - 新增 [scripts/check-migrations.mjs](../../scripts/check-migrations.mjs) 并接入 `.gamestudio/gate.json` 确定性门禁，强制校验 3 位数字前缀唯一性。
2. **`serial_shared` 原子租约与零漏投完成门禁**：
   - `SchedulingOrchestrator` 通过 `serialSharedLeases` 项目级内存互斥租约在 `planWorkspaceMode` 前预先抢占共享目录写权，消除异步拉起期间并发覆盖主干的 TOCTOU 竞态。
   - MCP 网关新增 `worker_check_inputs` 工具；`worker_report(ready)` 与 `worker_request_merge` 在存在未投递 `attach/note` 输入时返回 `PENDING_INPUTS_REQUIRE_HANDLING` 拒止过早结单。
   - `AgentRuntimeDriver.sendPrompt` 增加 `onDispatched` 钩子：仅在摆脱 `turnChain` 排队、真正向活跃 Worker 投递 Prompt 的边界瞬间标记 `markInputsDelivered`（若刚投递即崩溃则 `markInputsUndelivered` 回滚），兼顾同回合即刻结单与并发排队拦截。
3. **`waiting_human` 阶段锁、空闲休眠与胶囊重启续接**：
   - `WorkerActivityTracker` 对处于 `waiting_human` 的工单锁定阶段不被尾部 `agent_message_chunk` 覆盖；新增 `waitingHumanHibernateMs` 空闲休眠机制（回收驻留 Worker 进程与槽位，人类回复时自动唤醒续做），`reconcileInterrupted` 重启后同步清理遗留 `active_assignment_id` 并通过 `capsule_message_id` 续接原有进度胶囊。
4. **总控极速路由与热会话轮转**：
   - `handleRouteTurnEffect` 仅向冷启动或轮转首轮发送完整约束与红线，热会话增量回合（`hasWarmCoordinator`）仅附带活动工单（mandate 截断 200 字）与最近 5 条已完成工单 ID/标题索引。
   - `AcpRuntimeDriver` 默认每 8 轮（`maxWarmCoordinatorTurns`）自动轮转清理膨胀上下文；`coord_route` 支持可选 `replyText` 同步回复制作人（先过 `auditCoordinatorBoundary`），消除多余 `coord_reply` 回合。
5. **只读脏工作区快照与显式 Checkpoint**：
   - `WorktreeManager.planWorkspaceMode` 新增可选 `allowDirtySnapshot` 模式（通过只读 `git stash create` 生成快照作为 `baseCommitSha` 创建隔离 Worktree，不动主工作区、暂存区与 `stash list`，纯未追踪目录自动回退 `HEAD`；默认仍为 `false` 保持安全降级）。
   - 新增 `POST /api/projects/:projectId/scheduling/workspace/checkpoint` 与 `checkpointDirtyWorkspace`（存在活跃 `serial_shared` 工单时返回 409 拒绝），供人工一键将脏工作区固化为干净基线以恢复多 Worktree 并发。
6. **前后端构建漂移检测与零 Mock 实机校验**：
   - Web 构建插件写入 `<outDir>/build-meta.json`（禁止缓存）；服务端 `/healthz` 暴露 `serverStartedAt`、`loadedWebBuildId`、`webBuildId`、`buildMismatch`、`serverCodeStale`、`pendingMigrationsCount`。
   - Web `AppShell` 仅在左下角头像菜单气泡与头像红点非侵入提示版本滞后（不破坏极简三栏桌面骨架）。
   - 新增零 Mock 实机检验脚本 `npm run verify:ui-real`（[scripts/verify-web-real.mjs](../../scripts/verify-web-real.mjs)），真实启动 Fastify + 静态包并用本地无头 Chromium CDP 验证登录、挂载与 0 控制台报错。

## 6. 断网自愈、非阻塞调度队列与全链路状态收敛（2026-12-10）

针对实际运行期断网触发 ACP `-32000` 错误及手动/自动恢复链路的深度审计，新增 5 项基础设施级韧性机制（详见 [failure-recovery.ts](../../apps/server/src/scheduling/failure-recovery.ts) 等实现）：

1. **统一失败分类与断网/鉴权歧义消解**：
   - 新增 `classifyFailure`、`evaluateRecoveryDecision`、`RecoveryTracker` 与 `createDefaultConnectivityProbe`：精准区分临时断网（`transient_network`，指数退避等待最长 15 分钟自动续跑）、鉴权/断网歧义（`auth_or_network_ambiguous`：如 ACP `-32000 Authentication required` 结合 `ConnectivityProbe` + 2 轮 `3s`/`8s` 短重探，离线挂起等待联网，连续在线复现才清晰终态报错）、不可恢复终端错误（`terminal_failure`）以及可自愈执行错误（`retryable_execution` 接入 `studio_settings.maxAutoHealRounds`）。
2. **两级 ACP 会话续接与子进程管道防护**：
   - `AcpClient` 注册 `child.on("error")` 与 `stdin.on("error")`、对 `stdin.writable` / `destroyed` 做前置防护，消除异步 `ENOENT` / `EPIPE` 未捕获崩溃，并实现 ACP `session/load`。
   - `AcpRuntimeDriver` 在具备 `loadSession` 能力时优先 `session/load` 原会话恢复（`SchedulingOrchestrator` 在 `resumePrompt` 中同步保留待处理人类回复与追单），不支持或失败时自动回退 `session/new`。
3. **非阻塞 `EffectsQueue`、动态并发与幂等 `retryTicket`**：
   - `EffectsQueue` 的 `drain()` 改用 `inFlightPromises` 异步分发，单会话执行不再阻塞总控/兄弟工单出队与唤醒；`concurrency` 支持动态读取函数，并新增 `rescheduleDueNow` / `rescheduleMatchingDueNow` 立即提前唤醒阻塞条目；`SchedulingOrchestrator.close()` 按 `effects.pause -> driver.close -> effects.stop` 优雅停机。
   - `SchedulingEngine.retryTicket` 对已入队等待恢复工单执行幂等唤醒而不破坏尝试上下文；`handleLaunchAssignmentEffect` 将失败依赖退避从 `300ms` SQLite 空转调整为 `30_000ms`（运行中依赖 `3_000ms`），并在上游 `merge` 或 `retry` 时即时 `rescheduleDueNow`。
4. **单一投影管线与 Coordinator/Worker/Integrator 对称韧性**：
   - `SchedulingOrchestrator.projectTicketState` 作为唯一投影出口，统一刷新 DB `orca_worker_jobs`、`progress_capsule`（含 `lastError`、`recoveryState`、`nextRetryAt`）、线程摘要与 WS 广播；Worker 异常/静默退出、Coordinator `route_turn` 断网及 L1 Integrator（`invokeIntegratorSafe` 保持 `EffectLaterError` 重排并在 `finally` 释放临时会话）全量对称覆盖。
5. **Web UI 恢复态可视化与极速重试**：
   - 前端 `SchedulingTicket.recovery`、`getWorkerJobStatusMeta`、`ProjectDispatcherChatView` 胶囊卡片与 `ExecutionInspectorDrawer` 在严格遵循 `--gs-*` 设计令牌前提下展示「等待网络恢复 / 自动自愈中」状态、失败摘要及「立即重试」入口（调用 `POST /api/projects/:projectId/scheduling/tickets/:ticketId/retry`）。

## 7. 无冲突独立工单与纯调研工单并行调度治理（2026-12-11，工单 `tkt-39ca777f`）

针对实机运行中「`maxConcurrentWorkers = 3` 且多张无依赖 `isolated_worktree` / 纯调研工单（如 `tkt-cc214aa9`）长期卡在 `queued`、被迫按单工单串行排队」的问题，完成根因核查与全链路 TDD 修复：

1. **三类核心根因**：
   - **脏主干无条件降级自锁陷阱**：`SchedulingOrchestrator.handleLaunchAssignmentEffect` 调用 `WorktreeManager.planWorkspaceMode` 时未传 `allowDirtySnapshot`，一旦主工作区存在未提交改动，所有 `isolated_worktree` 工单都会被无条件降级为 `serial_shared` 并抢占项目级独占租约 `serialSharedLeases`；串行工单直接改写主工作区且不提交，使主工作区永久保持脏态，将并发上限永久锁死为 `1`。
   - **纯调研/只读工单无并行豁免与零改动合入阻塞**：纯调研文档工单未区分只读/无代码写冲突属性，在脏主干或非 Git 仓库下同样被阻塞在 `serialSharedLeases` 之后；即便在隔离 Worktree 中执行，零提交或仅新增独立 `.md` 报告在脏主干下也会被 Step 4 拦停在 `merge_blocked`。
   - **租约/槽位释放未精准唤醒导致队列饥饿**：释放 `serialSharedLeases` 或 `WorkerSlots` 时仅调用 `effects.kick()` 而未重置等待中的 `due_at`，导致老工单停留在 `+300ms` 延迟队列而被新到达或计时先到期的工单插队。
2. **并行调度与安全互斥改进**：
   - **只读快照并发 Worktree**：`SchedulingOrchestrator` 对所有非显式 `serial_shared` 工单默认启用 `allowDirtySnapshot: true`（基于只读 `git stash create` / `HEAD` 回退，绝不改动主工作区、暂存区与 `stash list`）；`WorktreeManager` 通过 `runAdminSerialized` 按仓库根串行化毫秒级 `planWorkspaceMode / createWorktree / removeWorktree` Git 元数据操作，消除多工单并发启动时的 `.git/index.lock` 竞态，并在 `snapshotUsed` 时安全复用 `node_modules` 符号链接。
   - **纯调研/只读并行通道与安全交付**（[concurrency-policy.ts](../../apps/server/src/scheduling/concurrency-policy.ts)、[merge-queue-service.ts](../../apps/server/src/scheduling/merge-queue-service.ts)）：新增保守判别器 `isParallelResearchTicket` 与路径校验 `isSafeResearchDocPath`（禁止路径穿越、代码文件与受保护账本）；非 Git 场景下纯调研工单通过 `concurrentReadOnlyTickets` 绕过 `serialSharedLeases` 与活跃串行写工单并行；`MergeQueueService` 支持零提交 Worktree 直接完成清理、脏主干下纯调研新增不冲突 `.md` 报告以 `wx` 独占创建安全落盘，以及快照分支在主干 Checkpoint 后通过 `git rebase --onto <targetBranch> <baseGitRef>` 精准重放工单自有提交；代码类变更在脏主干下依然保留 L2 保护，且当主工作区存在活跃 `serial_shared` 写工单时通过 `isMainWorkspaceBusy` 延后 `git merge`。
   - **按因精准 FIFO 唤醒**：扩展 `EffectsQueue.rescheduleMatchingDueNow` 透传 `lastError`，在释放 `WorkerSlots` 或 `serialSharedLeases` 时精准唤醒对应因容量/租约延后的 `launch_assignment` 与 `merge_ticket`（不扰动 30s 依赖退避），消除队列插队饥饿。

## 8. 脏主干三方自动合入、无损快照与防自杀重复弹卡治理（2026-12-11）

针对主工作区未提交时隔离 Worktree 频繁触发 `merge_blocked`、以及点击「确认合入主干」后仍反复弹卡的问题，完成四项底层治本修复：

1. **只读临时索引全量快照（替代 `git stash create`）**：
   - `WorktreeManager.createWorkspaceSnapshotCommit` 使用独立临时索引 `GIT_INDEX_FILE`（位于 `<gitDir>/gs-snap-index-*`，`finally` 清理，零污染 `.git/index` 与 `stash list`）执行 `read-tree HEAD && add -A && write-tree && commit-tree`，完整捕获未跟踪源码与修改文件，避免隔离分支基于不完整工作树产生虚假 `add/add` 冲突。
2. **脏主干真实三方合入漏斗 L0 → L1 → L2（`MergeQueueService.executeDirtyMainMerge`）**：
   - 主工作区存在未提交改动时，不再无条件退回 L2：在隔离 Worktree 内捕获当前主工作区全量快照（`parentSha = mergeBase`）执行三方合并与门禁验证（`CONSTRAINTS.md` 等锁定约束直接升 L2），仅当真正存在无法解决的同位置冲突或门禁失败时才升 L2 保留现场并请求制作人裁决；无冲突与 L1 消解完成后计算 `git diff --raw --no-abbrev -z` 精确增量，先逐文件校验 `git hash-object` 无并发漂移后再以同目录临时文件原子写入与备份回滚落盘，严守不触碰制作人未完成改动。
3. **消除自杀 SIGTERM 触发自动自愈重排与决策卡刷屏**：
   - `SchedulingOrchestrator.handleWorkerFailure` 新增 `isTicketImmuneToFailure` 状态与完成实例守卫（覆写退出时对 `ready_to_merge`、`merging`、`merge_blocked`、`waiting_human` 及已 `completed` assignment 直接收敛，不把 `stop_session` 触发的 `code 143` 误判为可重试崩溃）；`handleLaunchAssignmentEffect` 严格要求 `ticket.status === "queued"` 且将 `merge_blocked` 纳入 30s 依赖退避。
4. **合入收尾统一管线（`finalizeMergeOutcome`）**：
   - `handleMergeTicketEffect` 与 `approveTicketMerge` 收口统一后置处理：对同工单同问题 `pending_decision` 合入卡片去重防刷屏；合入成功后自动作废遗留卡片、生成 `outcome_card` 并即时唤醒下游依赖工单。

## 9. Worktree 依赖链接隔离、制作人审批透传与合入幂等闭环（2026-12-12）

针对实机中调研/规划工单（如 `tkt-b0a7dc71`）在「已产出干净新文档且无任何冲突」时仍触发 `merge_blocked`、且点击「确认合入主干并清理 Worktree」后死循环重弹相同决策卡的复合故障，完成四项修复：

1. **Worktree `node_modules` 软链零污染隔离**：
   - 根因：`.gitignore` 的 `node_modules/` 带尾斜杠仅匹配真实目录，不匹配 Worktree 注入的软链接（`120000`），导致 `git status --porcelain` 误报 `?? node_modules` 并阻断纯调研通道，甚至在 `git add -A` 时将软链写入提交引发 `materializeTreeDelta` 并发漂移报错。
   - 修复：`WorktreeManager.ensureGitExclude` 与 `tryHydrateNodeModules` 检测根目录 `node_modules` 已被忽略且未追踪时，向 `<git-common-dir>/info/exclude` 写入 `/node_modules`（不改 `.gitignore`）；`MergeQueueService` 增加软链识别过滤与 `isHydratedNodeModulesBlobEntry` 增量剔除双保险，并在进入三方合并/变基前自动提交工单真实未提交改动。
2. **区分广义并行调研与严格只读防护，确保「确认合入」真实放行**：
   - 拆分 `isParallelResearchTicket`（并行路由与无冲突新增文档快速交付）与 `isStrictReadOnlyResearchTicket`（仅明确禁止改动既有文件/代码的严格只读工单在 `!producerApproved` 时阻断），非严格规划/设计类修改无缝落入 L0/L1 三方自动合入。
   - `MergeQueueService.approveMerge` 向 `MergeProcessContext` 注入 `producerApproved: true`，显式跳过策略性阻断并直接完成三方合入与 Worktree 清理。
3. **合入交接态幂等守卫**：
   - `SchedulingEngine.workerReport` 对处于 `ready_to_merge`、`merging`、`merge_blocked` 的工单忽略重复 `ready`/`progress` 上报（零数据库写入与效果重排），同步加固 `SchedulingMcpGateway` 的 `worker_request_merge` 幂等判断，避免 `merge_blocked` 状态被尾部报告覆盖并诱发决策卡重复弹屏。

## 10. 单调状态机护栏、脑裂启动自愈与 Worktree 门禁回退（2026-12-12）

针对实机中 `tkt-11db8539` 已完成 L0 合入（`d946d35b`）却因并发竞态被滞留为 `running`、导致下游 `tkt-9c170ef3` 空等超 10 小时的状态脑裂缺陷，完成四项底层修复与迁移修复：

1. **单调状态机 SQL 级硬约束（`SchedulingEngine`）**：
   - `markAssignmentRunning` 仅允许当 `ended_at IS NULL AND status IN ('queued', 'running') AND active_assignment_id = ?` 时才切 `running` 并返回 `boolean`，若工单已合入/终结则将过期轮次收敛为 `stopped`。
   - `retryTicket` 明确拒绝 `merged`、`ready_to_merge`、`merging` 工单，阻断合入窗口期内并发新建尝试轮次。
   - `markTicketMerged` 在事务内同步停掉残留 `pending/running` 轮次（若有活跃会话则入队 `stop_session`）并清理未执行的 `launch_assignment` / `deliver_input` 效果。
2. **投递异常免疫与启动回调对称校验（`SchedulingOrchestrator`）**：
   - `handleDeliverInputEffect` 入口与 `catch` 对 `endedAt != null`、`ready_to_merge`、`merging`、`merge_blocked` 及已 `completed` 轮次彻底免疫，杜绝 `stop_session` 终止在途 `note` 投递后误触发 `retryTicket`。
   - `handleLaunchAssignmentEffect` 在 `startSession` 前复查工单状态，并在 `onSessionCreated` / fallback 回调中校验 `markAssignmentRunning` 返回值，失效启动即时回收会话与槽位。
3. **启动自愈覆盖脑裂工单（`reconcileInterrupted` + `start`）**：
   - 启动时先于活跃恢复清理两类状态不一致行：`status != 'merged'` 但合入队列已 `merged`（或已同时写入 `ended_at + merge_commit_sha`）的脑裂工单自动收敛为 `merged`、关闭僵尸轮次、刷新 `orca_worker_jobs` 投影并即时唤醒下游依赖；`ended_at IS NOT NULL` 但状态仍停留在活跃态的非合入工单自动收敛为 `failed` / `stopped`。
4. **隔离 Worktree 门禁回退与 `017` 迁移号去重**：
   - `runDeterministicPostGate` 新增可选 `gateConfigRoot` 回退读取主仓 `rootReal/.gamestudio/gate.json` 在 `wtReal` 下执行，`MergeQueueService.runWorktreeGate` 传入项目根路径，确保 `.gamestudio/` 被忽略时 Worktree 仍实际执行 `check-migrations.mjs` 与 `typecheck`。
   - 解决并发合入引入的双 `017` 迁移号撞车：保留 `017_task_reports.sql`，将能力包 v2 迁移重命名为 `019_capability_pack_v2.sql`，恢复 `001..019` 全唯一约束。

## 11. 多 CLI 模型额度切换、能力底线守卫与跨 CLI 交接总线（2026-12-12）

针对订阅池耗尽（如 `opencode2 / google-ai-plan/gemini-4-neon` 触及月度上限）导致工单无意义 3 轮空重试失败与总控阻塞的问题，新增通用可扩展、遵循官方 ACP 合规边界的多 CLI 额度容灾与高保真上下文交接架构（迁移 `020_model_failover_and_interactions.sql`）：

1. **精准额度失败识别与池级持久化冷却（`failure-recovery.ts`、`model-failover.ts`）**：
   - `classifyFailure` 将套餐/月周额度耗尽识别为独立 `quota_exhausted` 类别（同时保留纯 429 突发限流为 `transient_network`），立即跳过无意义重试并进入故障转移。
   - `QuotaCooldownRegistry` 将冷却持久化至 SQLite `scheduling_quota_cooldowns`（粒度 `providerId:poolId`），冷却 `opencode2:google-ai-plan` 绝不误伤 `opencode2:opencode-go` 或 `antigravity:gemini`，同时支持基于 `SubscriptionUsageService` 实时窗口余量与 `safetyBufferPercent`（默认 `5%`）的事前避让与 UI 一键「重置冷却」。
2. **三段式优先级漏斗 + 零隐式跨模型 + 能力底线守卫**：
   - **P1（同 CLI 优先）**：同 CLI 下未冷却且同 Canonical 规范模型（支持会话内 `switchSessionModel` 热切换，0 交接 Token 损耗）。
   - **P2（跨 CLI 零配置同款模型接力）**：当 `autoSameModelCrossProvider=true` 时，自动在已发现可用的其他 CLI（如 `antigravity`）中匹配同 Canonical 模型（`google-ai-plan/gemini-4-neon` → `gemini-4-neon`）并在原隔离 Worktree 无缝接管；**默认严禁隐式跨往不同模型家族**。
   - **P3（显式备选模型链与能力底线拦截）**：按 `taskRouting[taskType].fallbacks` → `modelFallbackPolicy.globalFallbacks` 顺序筛选，经 `inferModelCapabilityTier` / `resolveTaskRequiredCapabilityTier` 严格拦截弱模型（`t1`）与 `free` 免费模型顶替主力研发工单（`t2`/`t3`）；无合格候选时立即停单保留 Worktree 并输出诊断明细。
   - 声明式插件描述：`AcpProviderDescriptor.failoverProfile`（`extractPoolId`、`extractCanonicalModelId`、`mapUsageWindowToPoolId`）让后续接入 Claude Code / Codex / Gemini CLI 无需改动核心逻辑。
3. **Orca 启发的高保真跨 CLI 上下文交接（零 Worktree 文件污染）**：
   - `handoff-context.ts` 单一事实来源仅读取 SQLite `worker_stream_entries` + `scheduling_inputs` + 实时只读 `git log/status/diff --stat`：**严禁在 Worktree 写入任何临时交接文档**。
   - 对话轮优先策略完整保留前序用户追单与助手回复，剥离臃肿 `read_file`/构建 stdout（长会话保留首部契约 + 全部人类追单 + 压缩索引 + 末 8 轮完整对话）；交接关系落盘至泛化账本表 `scheduling_interactions`（`kind='handoff' | 'consult' | 'review' | 'delegate'`），并在 `SchedulingEngine.failoverTicket` 与 `handleLaunchAssignmentEffect` 中确保跨 CLI 时清空旧 `driverSessionId` 不传错误句柄。
   - 向 Worker / Integrator 暴露两项只读按需回溯 MCP 工具：`worker_read_session(afterSeq?, limit?, scope?)` 与 `worker_search_session(query, scope?)`，并配备启动期 `streamRetentionDays`（默认 14 天）过期流载荷（`thinking` / `tool_output_preview`）TTL 清理。
4. **总控与追单全链路对称容灾**：
   - `handleRouteTurnEffect` 支持同回合总控 `quota_exhausted` 自动冷却、清理旧热会话并在合格等效模型上原地重试；`handleDeliverInputEffect` 覆盖运行期追单触发配额耗尽的会话内热切与跨 CLI 接力；设置面板「模型与调度」及左下角订阅额度弹窗同步提供策略配置、能力预警与冷却重置交互。

## 12. 阶段二：跨 CLI 协同总线（会诊 / 盲审 / 接棒与手动交接）

在阶段一“同源上下文接力”与“配额冷却/热切”之上，阶段二将多 CLI 能力进一步升级为受策略约束、面向只读安全与单写者隔离的协同总线：

1. **三类只读/受控跨 CLI 协同 MCP 工具**（[scheduling-mcp-gateway.ts](file:///Volumes/FData/GameStudio/apps/server/src/scheduling/scheduling-mcp-gateway.ts) & [cross-cli-collaboration.ts](file:///Volumes/FData/GameStudio/apps/server/src/scheduling/cross-cli-collaboration.ts)）：
   - `worker_consult_peer`（只读专家会诊）：受 `crossCliConsultEnabled` 与 `maxConsultsPerTicket` 约束，优先选择其它健康 CLI/模型，启动 `role: "peer"` 与强制只读沙盒 `PEER_READONLY_SANDBOX_POLICY`（禁用修改模式切换、仅暴露 `worker_read_session` / `worker_search_session` 只读工具），并将结果写入 `scheduling_interactions` 与 `worker_stream_entries(subject="consult")`。
   - `worker_request_review` + 合并前自动异构盲审门禁（[scheduling-orchestrator.ts](file:///Volumes/FData/GameStudio/apps/server/src/scheduling/scheduling-orchestrator.ts)）：优先选择异构模型家族（`isDifferentModelFamily`）执行独立只读 `BlindReviewResult` 审查；开启 `autoPreMergeReviewEnabled` 时，`handleMergeTicketEffect` 在合入主干前自动执行一次异构盲审，首次 `reject` 通过 `requeueTicketForReviewFix` 自动打回原工单同工作区带评审意见自愈续跑 1 轮，第二次 `reject` 进入 `merge_blocked` 交由制作人裁决。
   - `worker_delegate_stage`（专业分段接棒）：受 `crossCliDelegateEnabled` 与 `maxDelegatesPerTicket` 约束，遵循同工作区单写者围栏，终止当前阶段并带交接摘要（`handoffSummary` / `nextStageMandate`）切至目标专业角色对应的 CLI/模型继续执行。
2. **制作人手动跨 CLI 接力与协作可观测 API**（[dispatch.routes.ts](file:///Volumes/FData/GameStudio/apps/server/src/http/routes/dispatch.routes.ts)）：
   - `GET /api/projects/:projectId/scheduling/tickets/:ticketId/interactions` 返回该工单历史 `handoff | consult | review | delegate` 协作审计记录。
   - `POST /api/projects/:projectId/scheduling/tickets/:ticketId/handoff` 允许制作人主动将非 `done` 工单同工作区切换至指定 `providerId` / `modelId` 并附带 `note`。
3. **执行轨迹与 Web UI 全链路呈现**（[execution-trace-service.ts](file:///Volumes/FData/GameStudio/apps/server/src/services/execution-trace-service.ts)、[ExecutionTraceNetworkView.tsx](file:///Volumes/FData/GameStudio/apps/web/src/components/ExecutionTraceNetworkView.tsx)、[WorkerLiveChatPanel.tsx](file:///Volumes/FData/GameStudio/apps/web/src/components/WorkerLiveChatPanel.tsx)、[ExecutionInspectorDrawer.tsx](file:///Volumes/FData/GameStudio/apps/web/src/components/ExecutionInspectorDrawer.tsx)、[StudioSettingsView.tsx](file:///Volumes/FData/GameStudio/apps/web/src/components/StudioSettingsView.tsx)）：
   - 执行图自动为 `scheduling_interactions` 合成 `peer:${ticketId}:${providerId}` 协同节点与 `handoff | consult | review | delegate` 边，单任务聚焦过滤器保留对应邻接节点；Worker 实时流为 4 类协同事件渲染独立语义卡片；右侧检查栏支持在详情头与 Worker 队列卡片就地发起手动切换 CLI；设置中心提供 3 项阶段二策略开关。

## 13. 任务前置依赖调度 v2（Dependency-Aware Scheduling v2）

依据调研报告 `docs/tech/task-dependency-scheduling-research-and-plan-v1.md` 拍板方案，在自研 ACP + SQLite 引擎上构建四层纵深依赖调度架构（零新增外部中间件）：

1. **L1 协议与表达层（`packages/protocol/src/scheduling-dependencies.ts`）**：
   - 扩展 `coord_route` / `global_coord_route` 支持 `localKey` + `dependsOnKeys`（同批 DAG 拆单）、`dependencySpec`（汇聚屏障 `none | snapshot_active | drain_writes`、作用域 `write_tickets | all_active`、条件 `merged | settled | artifact_ready`、异常策略 `hold_and_ask | fail_fast | proceed_on_settled` 与 `explicitNoWait`）以及动态编排动作 `kind: "update_deps"`。
   - 导出单一来源 `DEPENDENCY_SCHEDULING_PROMPT_RULES`、`auditDependencyIntent` 与 `formatDependencyIntentRejection`，并同步更新 `StudioGlobalTicketStatusSchema`（增加 `waiting_deps`）。
2. **L2 确定性双防线层（意图守卫 + 图安全校验）**：
   - **`auditDependencyIntent`**：拦截「自然语言承诺等待/汇聚、点名活跃工单 ID、或存在活跃写工单时的不可逆发版/提交任务」但漏绑 `dependsOn` / `barrier` 且未传 `explicitNoWait` 的派单请求（返回 `DEPENDENCY_INTENT_UNBOUND` 促使总控同轮自纠；纯调研工单自动豁免）。
   - **静态图安全校验（`dependency-manager.ts`）**：建单与 `update_deps` 事务内执行自环（`SELF_DEPENDENCY`）、存在性（`DEPENDENCY_NOT_FOUND`）、跨项目隔离（`CROSS_PROJECT_DEPENDENCY_FORBIDDEN`）与全图 DFS 环检测（`CYCLIC_DEPENDENCY`）。
   - **快照锁集屏障（默认 `snapshot_active` + `write_tickets`）**：在受理瞬间确定性展开当前未终结写工单（自动排除纯调研只读单），避免轻量模型漏抄 ID 或被只读调研阻塞；支持 `drain_writes` 动态排空与 `maxDrainDefers` 防饥饿上限。
3. **L3 事件驱动状态机与资源隔离引擎（迁移 `030_task_dependency_scheduling.sql`）**：
   - 重建 `scheduling_tickets`（在 `database.ts` 事务外关闭外键并执行 `foreign_key_check`）将 `waiting_deps` 升格为一等状态，并新建 `scheduling_ticket_dependencies` 边表（`depends_on_ticket_id` 刻意不设级联删除外键，配合 `deleteTicketPermanently` / `archiveTicket` 下游评估彻底阻断幽灵放行）。
   - 纯事件驱动 `evaluateTicketDependencies` / `evaluateDependentsOfUpstream` 彻底移除 `EffectsQueue` 的 `3s/30s` 依赖空转轮询与重启惊群；`waiting_deps` 零槽位、零 Worktree、零 `launch_assignment`。
   - 上游失败/停止/合入受阻/归档/删除时默认 `hold_and_ask` 推送去重 3 选 1 决策卡（`wait_fix` / `skip_and_proceed` / `cancel_ticket`，与 `reconcileStaleDecisionCards` / 全局镜像同步防误作废）；支持 `fail_fast` 级联终止与 `proceed_on_settled` 终态放行；`EffectsQueue` 支持关键路径优先级排序让阻塞汇聚屏障的上游优先获槽。
4. **L4 控制面 API 与静谧 UI 可见性**：
   - `dispatch.routes.ts` 新增 `PATCH /api/projects/:projectId/scheduling/tickets/:ticketId/dependencies` 与 `POST /api/projects/:projectId/scheduling/tickets/:ticketId/dependencies/force-release`（均校验 `task_manage` 权限与 Zod Schema）。
   - 前端状态信号、执行状态卡（`TurnExecutionStatusCard`）、跨项目胶囊（`StudioGlobalDispatcherChatView`）、任务看板（`ProjectTaskKanbanBoard`）、执行协作网与右侧停靠检查栏（`ExecutionInspectorDrawer`）复用 `--gs-*` 令牌静谧呈现 `等待前置 (x/y)` / `前置异常`、屏障徽标及就地增删/强制放行操作。

## 14. 合并冲突四段式智能消解与 `merge_blocked` 实时会话唤醒闭环

针对「非功能性冲突频繁弹窗打扰制作人」「升档未真正提升模型/推理档位」及「不点卡片直接进子会话发消息会永久卡死在 `merge_blocked`」三类核心痛点，重构为四段式自动消解漏斗与会话唤醒闭环（迁移 `035_merge_conflict_resolution_v2.sql`）：

1. **四段式消解漏斗（`merge-deterministic-resolver.ts` + `merge-escalation-router.ts` + `merge-queue-service.ts`）**：
   - **Stage 0（L0 确定性，0 Token）**：对受保护约束账本（`CONSTRAINTS.md` 等）保持直达 L2；其余冲突先执行非锁 JSON 三方 AST 非重叠键合并、TS/JS 顶层纯 `import` 区块并集去重合并；门禁失败时自动检测并修复 `apps/server/src/db/migrations/` 三位前缀撞号（无硬编码引用则自动 `git mv` 并提交，存在引用则输出 `migrationRenameHints` 交由 L1 同步修改）。
   - **Stage 1（L1 标准档）**：携带主干近期关联工单语义上下文与分类铁律，明确要求非功能性冲突保留双方功能并清理冲突标记；支持工作区安全收口（无 unmerged 且无 `<<<<<<<`/`=======`/`>>>>>>>` 冲突标记时自动补 `git add` 与合并提交）。
   - **Stage 2（L1 能力升档）**：当标准档判定为非功能冲突但自身无法解决（`conflictType = "needs_escalation"`）时，由 `resolveIntegratorTarget` 执行真实能力升档——依次尝试 `tierT3Model` → 同模型拉高推理档位（`low/medium -> high -> xhigh/max`）→ 更高能力档位模型 → 显式 `fallbacks` → 跨 CLI 异构强模型家族（严格跳过冷却池与 `free` 弱模型）。文本冲突与门禁修复各自享有独立 2 阶预算。
   - **Stage 3（L2 双条件裁决）**：仅在以下两类情况交由制作人处理（含锁定约束与环境异常兜底）：① **功能冲突**（`functional_conflict`，首轮即停止升档直报双方行为对比）；② **非功能冲突但升档后仍未解决**（`unresolved_after_escalation`，附带完整 `resolutionAudit` 轨迹）。
2. **`merge_blocked` 实时会话唤醒与决策卡自由文本闭环**：
   - `SchedulingEngine.reopenMergeBlockedTicket` / `deliverHumanReply`：当工单处于 `merge_blocked` 或 `activeAssignmentId` 已进入终态时，绝不再把人类消息投递给死会话；而是保留 Worktree 与历史冲突诊断、清零 `integrator_attempts`、新建 `assignment` 并附带 `merge_conflict_user_resume` 上下文立即重新唤醒执行。
   - `SchedulingOrchestrator.sendWorkerDirectMessage` 与 `resolveDecision`：在子会话发消息唤醒后自动作废同工单过期合并决策卡；合并决策卡填写 `freeText` 指导或选择「按补充指引唤醒继续解决并自动合入」时，将指引完整写入子会话并唤醒升档续解，不再丢弃自由文本。
   - `enqueueMerge` 与 `approveMerge` 同步清零 `integrator_attempts`，彻底消除旧计数导致的重试跳过 L1 死循环。
3. **协议与静谧 UI 呈现**：
   - `@gamestudio/protocol` 扩展 `MergeConflictBrief`（向后兼容全部可选字段）与 `MergeResolutionAttemptRecord`；`scheduling_merge_queue` 新增 `conflict_classification`、`escalation_reason`、`resolution_audit_json` 三列。
   - `MergeConflictCardBody` 按 `--gs-*` 令牌呈现分类徽标、功能冲突行为对比与紧凑升档轨迹条；`WorkerLiveChatPanel` 在 `merge_blocked` 下提示可直接发送指引唤醒解决并自动重新合入。
