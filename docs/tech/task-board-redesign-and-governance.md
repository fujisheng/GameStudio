---
status: canonical
version: 1.0
---

# GameStudio 任务看板优化：对标重设计、过期/受阻清理与已完成堆积治理

## 1. 背景与目标

针对项目任务看板（`ProjectTaskKanbanBoard`）在多任务持续研发过程中的三项核心痛点，本次完成了协议层、持久化后端与前端工作台的全栈重构：

1. **看板界面对标重设计**：参考 Linear Issues / GitHub Projects / Notion 看板的克制高信息密度设计语言，在不触碰三栏桌面骨架（左侧 `252px` 项目树 + 纯净中区 + 右侧 `340..680px` 并排停靠检查栏）的前提下重构工作区头部、多段语义进度条、快捷筛选工具条与四泳道卡片层级。
2. **过期/受阻任务可删除、归档与批量清理**：补齐单条清理、批量清理、过期自动识别标记、软删除回收站与即时撤销恢复闭环。
3. **已完成区堆积治理**：通过默认智能收纳、按日历时间分组归档、低视觉权重紧凑行、搜索自动展开与虚拟列表视口，实现大任务量下「扫得动、找得到」。

## 2. 破坏性操作策略：软删除归档优先 + 可撤销恢复

- **默认模式（`mode: "archive"`）**：清理单条或批量任务时，默认写入 `archived_at` 与 `archived_reason`（同步覆盖 `orca_worker_jobs`、`scheduling_tickets` 与 `tasks` 三表），立即从活跃看板、项目侧栏阻塞告警（`thread.status`）与 `STATE_DIGEST` 活跃计数中移除，同时保留执行轨迹与知识库产物溯源；操作后立即弹出撤销 Toast（`撤销恢复`），并可在看板顶部「已归档」回收站随时查看与恢复。
- **可选彻底删除（`mode: "permanent"`）**：单条二次确认弹窗、批量清理弹窗与归档回收站均支持显式切换为永久删除，防止误删又满足彻底清空需求。
- **在跑任务保护**：批量清理在前端候选计算（`computeBatchCleanupCandidates`）与后端接口（`batchCleanupBoardItems`）双重保护 `running` / `starting` / `in_progress` 与 `done` 条目，绝不误杀在跑 Worker；单条清理活跃任务前先安全停止对应运行实例。

## 3. 核心架构改动清单

### 3.1 共享协议与领域规则（`@gamestudio/protocol`）
- 新增 [task-board.ts](../../packages/protocol/src/task-board.ts) 并从 [index.ts](../../packages/protocol/src/index.ts) 导出：
  - Zod 校验契约：`TaskBoardDeleteModeSchema`、`ArchiveBoardItemSchema`、`BatchCleanupBoardItemsSchema`、`RestoreBoardItemsSchema`。
  - 自动过期识别：`evaluateWorkerJobStaleness` / `evaluateDagTaskStaleness`（受阻/失败/停止/待确认超 24 小时、排队超 72 小时、前置依赖失效或阻塞文本含过期/废弃标记自动识别；运行中与已完成永不误标）。
  - 批量清理范围计算：`computeBatchCleanupCandidates`（支持 `stale_and_blocked` / `stale_only` / `failed_and_stopped` 三档预设）。
  - 已完成时间分桶：`groupCompletedByTimeBucket`（`今天 / 昨天 / 本周 / 本月 / 更早`）。

### 3.2 数据库迁移与后端路由（`@gamestudio/server`）
- 新增迁移 [010_task_board_archiving.sql](../../apps/server/src/db/migrations/010_task_board_archiving.sql)：为 `orca_worker_jobs`、`scheduling_tickets`、`tasks` 增加 `archived_at` / `archived_reason` 列与索引。
- 引擎与服务更新：
  - [scheduling-engine.ts](../../apps/server/src/scheduling/scheduling-engine.ts)：`listTickets` 默认过滤已归档，新增 `archiveTicket` / `restoreTicket` / `deleteTicketPermanently`。
  - [scheduling-orchestrator.ts](../../apps/server/src/scheduling/scheduling-orchestrator.ts)：新增 `archiveOrDeleteWorkerJob` 与 `restoreWorkerJob`（兼容旧版仅存在于 `orca_worker_jobs` 的遗留任务），归档受阻工单后自动重算项目线程状态（修复误挂 `error`）。
  - [dispatcher-service.ts](../../apps/server/src/services/dispatcher-service.ts) 与 [task-service.ts](../../apps/server/src/services/task-service.ts)：补充 `archivedJobsCount`、活跃计数过滤、单条/批量清理与恢复方法。
  - [project-ledger-service.ts](../../apps/server/src/services/project-ledger-service.ts)：`STATE_DIGEST` 统计排除已归档条目。
- HTTP 路由（同步校验 `@gamestudio/protocol` Zod Schema）：
  - `DELETE /api/projects/:projectId/dispatch/workers/:jobId`
  - `POST /api/projects/:projectId/dispatch/workers/:jobId/restore`
  - `GET /api/projects/:projectId/dispatch/board/archived`
  - `POST /api/projects/:projectId/dispatch/board/cleanup`
  - `POST /api/projects/:projectId/dispatch/board/restore`
  - `DELETE /api/tasks/:id`、`POST /api/tasks/:id/restore`

### 3.3 前端设计系统与看板重构（`@gamestudio/web`）
- 作用域设计令牌（[index.css](../../apps/web/src/index.css)）：新增 `--gs-board-*` 语义令牌，全部基于 `--gs-*` 与 `color-mix()` 派生，自动适配 Light/Dark 双主题及 6 套内置调色板（`neutral / warm / obsidian / slate / sage / amber`），零硬编码违和色。
- 前端虚拟滚动与辅助模块（[task-board.ts](../../apps/web/src/lib/task-board.ts)）：提供时间分组扁平化布局 `buildVirtualDoneRows` 与滚动视口切片 `sliceVirtualDoneRows`。
- 看板主组件（[ProjectTaskKanbanBoard.tsx](../../apps/web/src/components/ProjectTaskKanbanBoard.tsx)）与接线（[ProjectDispatcherChatView.tsx](../../apps/web/src/components/ProjectDispatcherChatView.tsx)、[api.ts](../../apps/web/src/lib/api.ts)）：
  - 顶部集成多段式语义进度条、关键词搜索、快捷筛选（`全部 / 活跃 / 已过期`）、`清理过期/受阻` 批处理入口与 `已归档` 回收站入口。
  - 卡片单行表头无挤压，过期/受阻原因合并展示，`已过期` 徽标清晰醒目。
  - 已完成区采用弱化对比但可读的紧凑行；当已完成数 `> 3` 时默认收纳为时间桶汇总卡片（含 `今天 / 昨天 / 本周 / 本月 / 更早` 快捷跳转徽标与一键展开），搜索时自动展开命中项；展开条目数 `> 18` 时自动启用虚拟滚动视口（DOM 节点恒定受控、滚动零跳动）。

## 4. 验收证据

- **新增 TDD 自动化测试**：
  - `packages/protocol/tests/task-board.test.ts`（12/12 通过）
  - `apps/server/tests/task-board-cleanup.test.ts`（4/4 通过）
  - `apps/web/tests/task-board-redesign.test.tsx`（4/4 通过）
- **全仓门禁与回归**：`npm run build`、`npm run typecheck`（`.gamestudio/gate.json`）、`npm test`（49 套件 / 312 用例全绿）。
- **实机浏览器验收（1360×860）**：验证 Light/Dark 双主题与 6 套调色板无水平溢出、左侧栏锁定 `252px`、右侧停靠栏打开零遮挡、36 条已完成任务默认收纳 + 搜索直达 + 虚拟滚动（仅渲染 12 个 DOM 卡片）、单删确认/撤销恢复与批量清理/回收站恢复全链路通畅；截图留档于 `artifacts/task-board-qa/`。
