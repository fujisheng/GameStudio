---
status: canonical
version: 1.0
---

# 任务看板删除 Bug 修复与破坏性操作全流程 TDD 验收报告（tkt-da7d438d）

## 1. 根因排查结论

经「点击删除 → 二次确认弹窗 → 前端 API 调用 → HTTP 路由与 Zod 校验 → 服务状态机与数据库落盘 → 列表与计数刷新」全链路排查，定位到 **1 项线上运行态根因 + 4 项代码层缺陷**：

1. **线上实测报错且删不掉的直接根因（运行态服务版本滞后 + 弹窗遮挡报错）**：
   - 本机监听 `3900` 端口的在线控制面进程（`PID 27572`，启动于 `2026-12-09 22:21:32`）早于 `tkt-c238631f` 合入时间启动，其进程内存仍运行旧版路由且库迁移仅执行至 `008_scheduling_acp.sql`（未执行 `010_task_board_archiving.sql`、未注册 `DELETE /api/projects/:projectId/dispatch/workers/:jobId` 等 7 个接口），但静态文件路由动态下发了新构建的 `apps/web/dist`。制作人在前端点击删除时触发 `404 Route DELETE ... not found`。
   - 同时叠加前端缺陷：`ProjectTaskKanbanBoard.tsx` 捕获错误后只写入背景页 `actionError`，而 `kanban-delete-modal`（`fixed inset-0 z-50`）遮罩层未在弹窗内部展示报错，导致点击确认后既删不掉也看不到原因。
2. **前端弹窗报错不可见、DELETE 代理兼容性与幽灵条目问题**：
   - 单删弹窗（`kanban-delete-modal`）与批量清理弹窗（`kanban-batch-cleanup-modal`）未在弹窗内渲染错误信息，失败后缺少就地重试提示。
   - `api.archiveDispatchWorker` 与 `api.archiveDagTask` 此前仅通过 `DELETE` body 传递 `mode`，经由丢弃 `DELETE` body 的代理/中间层时会静默降级为 `"archive"`。
   - 删除遇到 `404`（并发已被删或脏视图）时未自动刷新看板，可能残留幽灵条目；删除成功后的二次列表刷新失败也可能被误报为删除失败；开启「已归档」回收站面板时执行归档/撤销不会同步刷新回收站列表。
3. **后端批量清理缺口（`dispatcher-service.ts`）**：
   - `batchCleanupBoardItems` 此前未在服务端保护 `done` 任务（仅保护了 `running`/`starting`/`in_progress`），且未在 `mode: "archive"` 下跳过已归档条目导致重复计数。
   - 缺少单条 `try/catch` 隔离：批量中任一条目抛错会直接返回 500 并中断后续清理、丢失已成功条目的撤销列表。
4. **后端幂等性、投影同步与归档计数缺口**：
   - `scheduling-orchestrator.ts` 中 `syncTicketProjection` 未同步 `archived_at` / `archived_reason`，后续事件投影可能将已归档工单重新写回活跃态；`reconcileInterrupted` 与 `handleLaunchAssignmentEffect` 补充 `archived_at IS NULL` 防护。
   - 重复归档（`mode: "archive"`）改为幂等保留原 `archivedAt` 并返回 `alreadyArchived: true`；`GET /api/projects/:projectId/dispatch` 增补 `archivedDagTasksCount`（向后兼容）使看板「已归档」角标准确计入 DAG 任务。
   - 路由 `DELETE /api/projects/:projectId/dispatch/workers/:jobId` 与 `DELETE /api/tasks/:id` 对空字符串查询参数（如 `?mode=&reason=`）做归一化，同时保持对非法 `mode` 的 Zod 400 严格拒绝。

## 2. 触碰文件清单（严格限定在本 Bug 修复范围内）

- 协议层：[packages/protocol/src/task-board.ts](../../packages/protocol/src/task-board.ts)、[packages/protocol/tests/task-board.test.ts](../../packages/protocol/tests/task-board.test.ts)
- 服务端：[apps/server/src/http/routes/dispatch.routes.ts](../../apps/server/src/http/routes/dispatch.routes.ts)、[apps/server/src/http/routes/tasks.routes.ts](../../apps/server/src/http/routes/tasks.routes.ts)、[apps/server/src/scheduling/scheduling-engine.ts](../../apps/server/src/scheduling/scheduling-engine.ts)、[apps/server/src/scheduling/scheduling-orchestrator.ts](../../apps/server/src/scheduling/scheduling-orchestrator.ts)、[apps/server/src/services/dispatcher-service.ts](../../apps/server/src/services/dispatcher-service.ts)、[apps/server/src/services/task-service.ts](../../apps/server/src/services/task-service.ts)、[apps/server/tests/task-board-cleanup.test.ts](../../apps/server/tests/task-board-cleanup.test.ts)
- 前端：[apps/web/src/lib/api.ts](../../apps/web/src/lib/api.ts)、[apps/web/src/components/ProjectTaskKanbanBoard.tsx](../../apps/web/src/components/ProjectTaskKanbanBoard.tsx)、[apps/web/src/components/ProjectDispatcherChatView.tsx](../../apps/web/src/components/ProjectDispatcherChatView.tsx)、[apps/web/tests/task-board-redesign.test.tsx](../../apps/web/tests/task-board-redesign.test.tsx)
  - 说明：与已合入 `tkt-75d5ed4d`（图标体系升级）共享 `ProjectTaskKanbanBoard.tsx` / `ProjectDispatcherChatView.tsx`，本次改动严格限定在删除/归档/批量清理交互与错误处理逻辑，未触碰任何 `StudioIcon` 图标注册、三栏骨架或 `--gs-*` 主题令牌体系。

## 3. TDD 与全仓门禁验收证据

- **Red → Green → Refactor**：先编写 6 个新增失败用例覆盖重复归档幂等、重复永久删除/不存在条目 404、空 query 参数、批量清理 `done` 保护与部分失败隔离、`syncTicketProjection` 归档态保持、弹窗内报错与就地重试、开放回收站自动刷新，验证全部 6 项先红灯失败后，再完成最小实现并全数转绿。
- **构建与门禁**：
  - `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run build` → 通过（exit 0）
  - `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck`（`.gamestudio/gate.json`）→ 通过（exit 0）
  - `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm test` → **55 个测试套件 / 351 个用例全部通过**（0 失败）

## 4. 真实浏览器 Playwright 端到端验收记录（1360×860）

针对最新构建产物（`apps/server/dist` + `apps/web/dist`）启动隔离测试实例执行全流程真实交互验收，留档截图于 `artifacts/task-board-delete-qa/`：

| 验收场景 | 实测结果 | 证据 |
| :--- | :--- | :--- |
| 三栏骨架与水平溢出 | 左侧栏锁定 `252px`，`overflowX: false`，0 未捕获页面报错 | `01-board-initial-light.png` |
| 单条软删除（归档）+ 计数刷新 + 撤销恢复 | 一次点击即移出看板，「已归档」角标 `0 → 1`，点击「撤销恢复」后任务回归且角标归零 | 实测通过 |
| 删除失败路径（模拟 500）+ 弹窗内报错 + 就地重试 | 错误 `模拟服务端临时故障` 直接展示在 `kanban-delete-modal` 内，按钮切换为「重试移出看板」且可点击，重试后一次成功 | `02-modal-error-retryable.png` |
| 重复永久删除 + 并发已删 404 幽灵清理 | 第 1 次永久删除 `200`，第 2 次 `404 JOB_NOT_FOUND`；已打开确认弹窗点击确认收到友好提示「该任务已被删除或不存在，已为您刷新看板列表」，`Esc` 关闭后无幽灵条目残留 | 实测通过 |
| 批量清理范围保护 + 回收站恢复（含 DAG） | 批量弹窗严格排除运行中/已完成 Worker 与已完成 DAG，清理后受保护条目完好，回收站一键恢复 DAG 与 Worker 成功 | 实测通过 |
| 永久删除模式（无撤销提示）+ 暗色主题核验 | 切换「彻底永久删除」确认后立即移出且不弹出撤销 Toast | `03-board-after-qa-dark.png` |

## 5. 上线生效提醒（必做）

本机运行中的旧控制面进程（`PID 27572`）因承载当前 Worker 调度通道不能在工单内强杀；本单完成后重启本机 GameStudio 服务端即可自动应用 `009`/`010`/`011` 数据库迁移并加载全部新路由与前端构建产物。
