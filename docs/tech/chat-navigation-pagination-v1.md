---
status: canonical
version: 1.0
---

# GameStudio 会话自动定位最新、长会话分页与会话大纲导航技术实现报告（v1）

## 1. 依据的现行规范与账本

本实现严格依据并回检以下现行规范文档：
- 产品规划：[gamestudio-product-plan.md](../design/gamestudio-product-plan.md)
- 技术架构：[gamestudio-architecture-v2.md](gamestudio-architecture-v2.md)
- 美术与 UI 规范：[ui-design-system.md](../art/ui-design-system.md)
- 不可压缩硬约束：[CONSTRAINTS.md](../_ledger/CONSTRAINTS.md)
- 质量验证基线：[verification-baseline.md](../qa/verification-baseline.md)

---

## 2. 核心模块与状态流转架构

### 2.1 服务端游标分页与全量用户大纲索引
- **接口扩展（`apps/server/src/http/routes/orca-dispatcher.routes.ts`）**：
  - `GET /api/projects/:projectId/dispatch` 新增可选查询参数 `messageLimit`（`1..200`）。不传时保持全量返回向后兼容；传入时仅返回最新 `messageLimit` 条消息，同时在响应体附带 `messagePagination` 与完整 `userMessageOutline`。
  - 新增 `GET /api/projects/:projectId/dispatch/messages` 路由（受 `requireUserSession`、`assertProjectVisible`、`view` 权限保护），支持四种互斥模式：`beforeCursor`（向上分页）、`afterCursor`（向下分页）、`aroundMessageId`（以任意消息为中心的上下文窗口定位）、默认尾部页，校验 `limit`（`1..100`）与游标有效性（非法游标返回 `400 INVALID_CURSOR`，互斥参数冲突返回 `400 INVALID_QUERY`）。
- **服务实现（`apps/server/src/services/dispatcher-service.ts`）**：
  - 新增类型 `DispatchMessagePagination`、`DispatchOutlineItem`、`DispatchMessagesPage`，并提取复用辅助函数 `hydrateMessages`、`formatOutlinePreview`、`formatDispatchCursor`、`getUserMessageOutline` 与 `resolveDispatchMessageAnchor`。
  - 复合游标格式采用 `${created_at}:${rowid}`（基于 `(created_at, rowid)` 复合排序），彻底避免同一毫秒批量插入消息时的分页重复或漏页。
  - `getUserMessageOutline` 直接查询 `role = 'user'` 全量发送记录生成 `turnIndex`（1-based）、单行摘要 `preview` 与 `createdAt`，确保即使前端仅加载最近 30 条消息，也能展示完整的历史用户大纲并支持跨页跳转。
  - `aroundMessageId` 模式在临近首尾边界时自动补齐另一侧条数以维持窗口容量，若目标 ID 不存在则返回 `{ messages: [], targetFound: false, ... }`。

### 2.2 前端自动贴底、长会话增量分页与防跳动锚点
- **纯函数分页与大纲工具（`apps/web/src/lib/chat-pagination.ts`）**：
  - 定义 `DISPATCH_CHAT_PAGE_SIZE = 30`，提供 `formatOutlinePreview`、`buildOutlineFromMessages`、`prependOlderMessages`、`appendNewerMessages`、`mergeTailDispatchMessages`、`isNearScrollBottom`、`buildClientPaginationMeta` 与 `buildClientSliceAroundMessage`。
  - 当遇到未返回 `messagePagination` 的遗留/简化 Mock 接口时自动降级为客户端窗口分页（默认仅挂载最近 30 条，避免长列表一次性全量渲染）。
- **API 客户端（`apps/web/src/lib/api.ts`）**：
  - 扩展 `ProjectDispatchState` 可选字段 `messagePagination` / `userMessageOutline`；`getProjectDispatch` 支持 `{ messageLimit }`；新增 `listDispatchMessages`。
- **总控会话视图（`apps/web/src/components/ProjectDispatcherChatView.tsx`）**：
  - **切换会话自动贴底**：在 `useLayoutEffect` 中结合 `pendingBottomPinRef`、`requestSeqRef` 并发请求去重与项目切换状态重置，保证无论两个项目消息数是否相同（如同为 12 条或 30 条窗口），或从 `board`/`knowledge` 子视图切回 `chat`，首帧渲染完成即刻定位到最新消息底部，并附带 350ms `ResizeObserver` 抗晚布局抖动护栏（一旦检测到用户滚轮/触摸/指针交互立即撤防）。
  - **轮询不抢滚动**：后台周期轮询仅在 `!isDetachedHistory` 且用户处于底部附近（`isNearBottomRef`）时自动跟随底部；用户上滑阅读历史或处于历史分离窗口时绝不强行拉回底部，而是提供非遮挡文档流内提示条（`回到底部` / `回到最新消息`）。
  - **长会话向上分页防跳动**：点击「加载更早消息」（`chat-load-older-button`）或向上滚动触顶（受 `hasInitialBottomPinnedRef` 与 `loadingOlderRef` 同步防重入护栏保护）时，先快照 `prevScrollHeight`/`prevScrollTop`，待历史消息 prepend 后在 `useLayoutEffect` 同步回补高度差 `scrollTop = prevScrollTop + (newScrollHeight - prevScrollHeight)`，保持当前阅读位置纹丝不动。
  - **任务子会话同步贴底（`apps/web/src/components/TaskChatPanel.tsx`）**：为 `task_session`/`structured_thread` 增加 `scrollContainerRef` 与 `useLayoutEffect` 自动贴底（挂载及切换 `taskId`/`threadKind` 时）及 `handleLoadMore` 高度差保留。

### 2.3 Codex 风格非遮挡会话大纲导航
- **大纲组件（`apps/web/src/components/ChatOutlineNav.tsx`）**：
  - 严格复用 `apps/web/src/index.css` 的 `--gs-*` 语义令牌与 `.gs-message-jump-highlight`（无硬编码纯色）。
  - **桌面端（`>= 1024px`）**：作为主会话区右侧文档流内并排兄弟列（`w-[216px] xl:w-[228px] shrink-0`），与左树 `252px` 及右侧停靠 `ExecutionInspectorDrawer`（`340..680px`）完全并排压缩宽度、严禁浮层遮挡。`outlineItems.length >= 2` 时默认展开，`=== 1` 时默认收起为 32px 极简圆点导轨（`desktop-rail`，不复制正文文本节点以保持单轮对话整洁）。超过 8 条发送时提供内嵌关键词筛选（`chat-outline-filter`）。
  - **移动端（`< 1024px`）**：默认收起，点击输入栏 `大纲 N` 按钮在主对话流与输入栏之间以标准文档流（`shrink-0 max-h-[38dvh]`，非 `fixed`/`absolute`）展开，点击条目跳转到对应消息后自动收起。
  - **跨页跳转与高亮定位**：点击当前窗口内的用户消息时平滑滚动居中并触发高亮动效；点击带「历史」标记的未加载条目时调用 `/dispatch/messages?aroundMessageId=...` 加载目标上下文窗口并立即定位于视口（`behavior: "auto"` 避免跨页动画滞后），同时显示「加载较新消息」与「回到最新消息」快捷入口。

---

## 3. 与并行前端改造的共存说明

本次改动前先完整读取并行在改的 `ProjectDispatcherChatView.tsx`、`index.css` 与 `message-feedback-status.test.tsx`，做到最小侵入共存：
1. 完整保留并行 Worker 的即时发送乐观气泡（`optimistic-user-message`）、发送回执徽标（`MessageReceiptBadge`）、执行状态卡片（`TurnExecutionStatusCard`）、`sendRequestTimeoutMs` / `planningTimeoutMs` 超时与重试逻辑、`motion.ts` 的 `gs-view-enter` / `gs-msg-enter` / `gs-send-feedback-pulse` 动效及降级无障碍规则。
2. 未修改 `AppShell.tsx` 与 `ExecutionInspectorDrawer.tsx`，避免与侧栏动效及移动端 Shell 改动产生任何代码冲突。
3. 针对单轮发送时大纲默认折叠为极简圆点导轨，兼容了 `message-feedback-status.test.tsx` 中针对用户消息正文的唯一文本断言（`toHaveLength(1)`）。

---

## 4. 改动与新增文件清单

| 类型 | 文件路径 | 说明 |
| :--- | :--- | :--- |
| 修改服务端服务 | `apps/server/src/services/dispatcher-service.ts` | 新增 `messageLimit` 尾部裁剪、`listDispatchMessages` 四模式分页查询与全量 `userMessageOutline` |
| 修改服务端路由 | `apps/server/src/http/routes/orca-dispatcher.routes.ts` | 扩展 `GET /dispatch` 查询参数校验与新增 `GET /dispatch/messages` 路由 |
| 新增服务端单测 | `apps/server/tests/dispatch-chat-pagination.test.ts` | 5 项集成测试（向后兼容、`messageLimit`、同时间戳游标向前遍历、`aroundMessageId` + 向后遍历、参数校验） |
| 新增前端纯函数库 | `apps/web/src/lib/chat-pagination.ts` | 分页合并、大纲构造、底部检测与客户端兜底窗口切片 |
| 新增前端组件 | `apps/web/src/components/ChatOutlineNav.tsx` | 桌面端展开栏 / 极简导轨 / 移动端文档流内嵌大纲组件 |
| 修改前端 API/样式 | `apps/web/src/lib/api.ts`、`apps/web/src/index.css` | 新增分页与大纲类型及接口调用；新增 `.gs-message-jump-highlight` 定位高亮样式 |
| 修改前端聊天视图 | `apps/web/src/components/ProjectDispatcherChatView.tsx`、`apps/web/src/components/TaskChatPanel.tsx` | 自动贴底、滚动位置保持、跨页大纲跳转与滚动监听联动 |
| 新增前端集成单测 | `apps/web/tests/chat-navigation-pagination.test.tsx` | 6 项测试覆盖纯函数、同长度项目/子视图切换贴底、长会话分页防跳动、大纲跳转高亮、单轮/移动端收起及 `TaskChatPanel` |

---

## 5. TDD 先红后绿与全量回归结果

1. **服务端 TDD**：
   - 先编写 `apps/server/tests/dispatch-chat-pagination.test.ts` 并确认 5/5 红灯失败（缺失 `messagePagination` 与 `/dispatch/messages` 404）；实现后重跑 `dispatch-chat-pagination.test.ts` 与 `orca-dispatcher.test.ts`，2/2 文件 17/17 用例全绿。
2. **前端 TDD**：
   - 先编写 `apps/web/tests/chat-navigation-pagination.test.tsx` 并确认红灯失败（模块未实现）；实现后运行全部 5 个前端测试套件（`chat-navigation-pagination.test.tsx`、`message-feedback-status.test.tsx`、`motion-system.test.tsx`、`native-app-shell.test.ts`、`web-app.test.tsx`），5/5 文件 47/47 用例全绿。
3. **最终全量构建、门禁与测试基线**（最终代码编辑完成后执行）：
   - `.gamestudio/gate.json`（`TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck`）：通过（0 错误）。
   - `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run build && npm run typecheck && npm test`：全仓构建、类型检查与自动化测试全绿通过。
4. **Playwright 实机双视口验收**（`1360x860` 与 `390x844`）：
   - 详见 [verification-report.md](../../artifacts/chat-navigation-pagination/verification-report.md)（`0` 登录后运行时 console error、`0` page error，全部几何、贴底、分页与大纲跳转断言通过）。
