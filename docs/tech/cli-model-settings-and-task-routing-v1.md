---
status: canonical
version: 1.0
ticket: tkt-427df5a1
updated_at: 2026-12-11
---

# GameStudio CLI/模型设置回退修复与按任务类型调度方案（v1）

> [!NOTE]
> **v2 能力驱动调度已上线（Phase 1 & Phase 2）**：请参阅 [capability-dispatch-engine-v2.md](capability-dispatch-engine-v2.md)。本文件保留作 v1 向后兼容参考（旧 `taskRouting` 与 `tierT1..T3` 列仍被懒迁移兼容读取）。

## 1. 现状核查结论（回复制作人）

1. **术语对应**：制作人提及的「COI」对应工作台中的 **ACP 订阅 CLI / 执行器 / Provider**（当前内置 `opencode2` = OpenCode ACP、`antigravity` = Antigravity ACP，并支持通过 `AcpProviderRegistry` 扩展其他 ACP CLI）及其对应模型配置。
2. **修复前的调度实际机制**：
   - 此前 ACP 调度侧 **并未按任务类型动态调度 CLI 与模型**；所有新建工单默认统一落到服务端启动时读入的单个 `workerAgent` / `workerModel`。
   - `routing-and-skills-service.ts` 中的 `resolveJobTierAndModel()` 与设置页的 `T1/T2/T3` 模型仅落库，未接入 `SchedulingEngine` / `SchedulingOrchestrator`（`modelTier` 曾硬编码为 `"t2"`）。
   - `role_profiles.defaultAgentId` 仅服务于旧版 DAG 任务调度，未接入自研 ACP 工单调度管线。

## 2. 「设置后被回退且不生效」全链路根因与修复

| 环节 | 根因 | 修复措施 |
| :--- | :--- | :--- |
| 前端设置页表单 | `store.tsx` 每 10 秒轮询 `refreshRuntimeAndDispatch()` 每次生成新 `studioSettings` 对象，`StudioSettingsView.tsx` 无条件 `useEffect([studioSettings])` 全量覆盖表单状态，导致未保存改动每隔 ≤10s 或点击「刷新 CLI 探测」即被静默回退；保存后未先同步快照也会受并发轮询竞态影响。 | 1) `store.tsx` 增加序列化去重 `applyStudioSettingsIfChanged` 与 `setStudioSettingsSnapshot`；<br>2) `StudioSettingsView.tsx` 引入 `isSettingsDirty` 保护与 `hydrateFromStudioSettings`，后台刷新不覆写未保存编辑，保存后立即写回上下文并清除脏态，同时支持「放弃修改」与切换 CLI 自动清理不兼容旧模型。 |
| 后端工单调度引擎 | `SchedulingOrchestrator` 仅在进程启动时读取 `initialSettings` 并以 `private readonly` 冻结进 `SchedulingEngine`，`PATCH /api/studio/settings` 后不刷新，导致修改 Worker CLI/模型在重启前永不生效。 | `SchedulingEngine` 改为通过 `resolveRoutingSettings` 实时读取 `studio_settings`，并在 `routeOne(accept)` 与 `retryTicket()` 中即时解析最新配置。 |
| 项目线程快照覆写 | `ensureThread()` 创建项目会话时将当时的全局 `dispatcher_agent`/`dispatcher_model` 复制写入 `project_dispatch_threads`，后续修改全局总控设置后，项目会话仍显示旧值且与调度器行为割裂。 | `ensureThread()` 改为写入 `NULL, NULL`（仅在项目级显式覆写时存值）；`updateSettings()` 同步清理沿用旧默认值的线程快照并触发 `schedulingOrchestrator.onSettingsUpdated()` 轮转热总控会话。 |
| 分级模型断连 | `readSettingsSnapshot()` 未读取 `tier_t1_model`..`tier_t3_model`，`SchedulingEngine` 未调用分级路由。 | 统一由 `resolveWorkerRouting()` 读取并应用 `T1/T2/T3` 档位模型与失败自动升档策略。 |
| ACP 模型发现与切换 | `AcpProviderRegistry` 仅解析扁平 `configOptions`，忽略分组选项与 `sess.models.availableModels`；`AcpRuntimeDriver` 在 `configOptions` 无 `model` 项时跳过切换。 | 新增 `extractSessionModels()` 同时支持扁平/分组 `configOptions` 与 `sess.models.availableModels`；`AcpClient` 补齐 `setModel` (`session/set_model`)，驱动层自动按协议能力回落切换，并将实际生效模型写回 `runtime_detected_model`。 |

## 3. 按任务类型配置与调度能力（Task-Type Routing）

### 3.1 7 类任务维度（`@gamestudio/protocol`）
定义于 `packages/protocol/src/scheduling-routing.ts`：
- `design`（策划与方案设计）
- `coding`（核心编程与后端）
- `frontend_ui`（前端与界面视觉）
- `art_audio`（美术与视听资产）
- `qa_verify`（测试验收与排错）
- `docs_ops`（文档与轻量运维）
- `integration`（合入冲突与集成 L1）

### 3.2 调度优先级与跨 CLI 保护
由 `resolveWorkerRouting()`（`apps/server/src/services/routing-and-skills-service.ts`）统一执行：
1. 识别任务类型：优先采用 `coord_route(accept)` 显式传入的 `taskType`，否则通过 `classifySchedulingTaskType()` 按岗位、标题与授权范围确定性归类（L1 集成固定为 `integration`）。
2. CLI（Provider）优先级：`显式指定 > 已启用的任务类型规则 providerId > 全局默认 workerAgent`。
3. 模型优先级：`显式指定 (explicit) > 已启用的任务类型规则 modelId (task_type_rule) > T1/T2/T3 分级模型 (tier_config) > 全局默认 workerModel (worker_default) > 执行器默认订阅模型 (executor_default)`。
4. **跨 CLI 安全隔离**：当某任务类型规则切换到不同于全局 `workerAgent` 的 CLI 且模型留空时，不错误透传原 `workerAgent` 的 `workerModel`/`tierModel`，而是交由目标 CLI 自身默认订阅模型。

### 3.3 数据库迁移与 UI 收口
- 新增迁移 `apps/server/src/db/migrations/014_task_type_routing.sql`：`studio_settings.task_routing_json`、`scheduling_tickets.{task_type, model_tier, model_source}`、`orca_worker_jobs.task_type`。
- UI 严格收口在 `StudioSettingsView.tsx` 的「总控与 Agent」分类下（`settings-task-routing-card`），复用 `--gs-*` 变量体系，保持桌面三栏 `252px` 与右侧停靠栏无遮挡硬约束；执行轨迹协作网（`ExecutionTraceNetworkView.tsx`）新增 `task_type_rule`（任务类型路由）来源标签。
