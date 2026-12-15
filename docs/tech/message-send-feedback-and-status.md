---
status: canonical
version: 1.0
---

# 消息发送即时反馈动画与等待期执行状态可见化技术实现与验收报告

## 1. 依据的现行知识库文档
- 策划规划：[gamestudio-product-plan.md](../design/gamestudio-product-plan.md)
- 技术架构：[gamestudio-architecture-v2.md](./gamestudio-architecture-v2.md)
- 美术与 UI 规范：[ui-design-system.md](../art/ui-design-system.md)
- QA 验收基线：[verification-baseline.md](../qa/verification-baseline.md)
- 硬约束账本：[CONSTRAINTS.md](../_ledger/CONSTRAINTS.md)

## 2. 状态生命周期与动效设计说明

### 2.1 两阶段即时反馈 + 全链路状态机
为消除用户点击「发送」到首个服务端回复到达之间的感知空窗与黑盒等待，在保持现有 `POST /api/projects/:projectId/dispatch/messages`（202 Accepted）+ WebSocket `dispatch.updated` + `GET /api/projects/:projectId/dispatch` 机制不变的前提下，实现客户端 0ms 乐观签收与服务端摘要推进的闭环：

1. **客户端 0ms 发送即时反馈**：
   - 点击发送后同步清空输入框、锁定按钮防重复提交，并在会话流末尾立即以入场动效（`.gs-msg-enter`）挂载乐观用户气泡（`optimistic-user-message`）与发送状态微标（`message-receipt-badge`：`data-receipt-state="sending"`，「已发出 · 进入队列中」），同时对发送按钮触发克制的环状脉冲反馈（`.gs-send-feedback-pulse`）。
   - 收到后端 `202 Accepted` 返回后，立即将服务端落库的 `userMessage` 与 `thread`（`status: "planning"`）合入本地状态，通过 `hasMatchingPersistedUserMessage` 按 ID 或基线锚点去重替换乐观气泡，避免出现两条重复消息，并将微标平滑切换为 `accepted`（「总控已接收 · 已入队」）。
2. **等待期间持续状态卡（`TurnExecutionStatusCard`）**：
   - **已接收（`received`）**：发送请求在途或刚签收尚未进入分析时展示「已收到你的消息，正在进入总控队列」，配呼吸光点 `.gs-status-beacon` 与顶部扫描条 `.gs-status-sweep`。
   - **进行中 · 总控规划（`planning`）**：兼容既有锚点 `coordinator-planning-indicator`，按等待时长动态推进阶段提示文案（`<6s` 分析需求、`6s..18s` 检索上下文与能力包、`18s..45s` 拆解任务依赖、`>=45s` 深度规划提示并保留手动刷新入口），右上角实时以 `tabular-nums` 显示已耗时。
   - **进行中 · 协同执行（`working`）**：汇总当前批次 Worker 状态（`执行中 / 排队中 / 已完成`），顶部切换为确定性进度条 `.gs-status-track-fill`，并在进度胶囊芯片内展示各子代理的实时状态标签（`执行中`、`启动中`、`排队中`、`待确认`、`已完成`、`失败`、`已停止`）。
   - **待确认（`needs_you`） / 已完成（`completed`）**：分别引导查看决策卡片或冻结耗时展示完成结果。
   - **失败 / 超时（`failed` / `timeout`）**：同时覆盖前端发送超时（`AbortController` 15s 默认超时）、HTTP 发送失败（如 500/网络异常）与后端总控超时/异常（`thread.status === "error"` 或规划超时阈值），在状态卡内直接给出原因说明与可操作按钮：`重试发送` / `一键恢复调度`（`retry-send-message-button`）、`恢复到输入框`（`restore-failed-draft-button`）与 `刷新状态`（`refresh-dispatch-status-button`）。
3. **服务端实时阶段摘要（`dispatcher-service.ts`）**：
   - `sendUserMessage` 落库同时将 `project_dispatch_threads.latest_digest` 刷新为 `已接收需求，正在进入总控调度队列`，消除上一轮残留完成摘要误导；
   - `runCoordinatorTurn` 成功拉起总控调度器后立即更新为 `总控已接管，正在分析需求与规划任务` 并广播 `dispatch.updated`。

### 2.2 视觉、配色与无障碍降级规范
- **完全复用 `--gs-*` 与全局动效令牌**：`apps/web/src/styles/message-feedback.css` 不包含任何硬编码十六进制颜色，全部基于 `--gs-accent`、`--gs-border`、`--gs-ring` 及全局动效令牌 `--gs-dur-fast` / `--gs-dur-base` / `--gs-dur-panel` / `--gs-ease-standard` / `--gs-ease-spring` 构建；Light / Dark 与 6 套调色板均自动适配。
- **克制布局与非遮挡原则**：状态卡与收件微标均内联渲染在主会话滚动流 `max-w-[760px]` 内，不使用浮层覆盖会话内容；右侧停靠检查栏保持 `340..680px` 并排占流。
- **减弱动态效果支持**：同时遵循 `@media (prefers-reduced-motion: reduce)` 与全局 `html[data-reduced-motion="true"]` 禁用脉冲、扫光与入场位移动画。

## 3. 改动与新增文件清单
- 新增状态推导纯模块：[dispatch-turn-status.ts](file:///Volumes/FData/GameStudio/apps/web/src/lib/dispatch-turn-status.ts)
- 新增动效样式表：[message-feedback.css](file:///Volumes/FData/GameStudio/apps/web/src/styles/message-feedback.css)
- 新增状态卡与收件微标组件：[TurnExecutionStatusCard.tsx](file:///Volumes/FData/GameStudio/apps/web/src/components/TurnExecutionStatusCard.tsx)
- 修改 API 客户端（透传 `AbortSignal`）：[api.ts](file:///Volumes/FData/GameStudio/apps/web/src/lib/api.ts)
- 修改主会话组件（仅改动发送链路、状态展示与底部输入区提示）：[ProjectDispatcherChatView.tsx](file:///Volumes/FData/GameStudio/apps/web/src/components/ProjectDispatcherChatView.tsx)
- 修改总控调度服务（入队与接管阶段 `latest_digest` 实时更新）：[dispatcher-service.ts](file:///Volumes/FData/GameStudio/apps/server/src/services/dispatcher-service.ts)
- 新增前端 TDD 测试：[message-feedback-status.test.tsx](file:///Volumes/FData/GameStudio/apps/web/tests/message-feedback-status.test.tsx)
- 新增服务端 TDD 测试：[dispatch-status-feedback.test.ts](file:///Volumes/FData/GameStudio/apps/server/tests/dispatch-status-feedback.test.ts)
- 本技术报告：[message-send-feedback-and-status.md](file:///Volumes/FData/GameStudio/docs/tech/message-send-feedback-and-status.md)

## 4. 与并发在途改造的冲突检查与共存说明
本任务实施期间仓库内共有三项前端并发改造，经逐项检查与回归确认零冲突共存：
1. **「全视口 App 化 + 移动端原生 App Shell」（`b2de4123`）**：已先期合入 `AppShell.tsx`、`index.css` 与 `ProjectDispatcherChatView.tsx`（含 `triggerHapticFeedback`、`overscroll-contain gs-scroll-pane`、`text-base sm:text-[13.5px]`）。本任务未修改 `AppShell.tsx` 与 `index.css`，完整保留移动端安全区、触感与内滚容器。
2. **「前端全局动效升级」（`cbe223df`）**：已落地 `apps/web/src/lib/motion.ts` 与 `apps/web/src/index.css` 全局动效变量（`--gs-dur-*`、`--gs-ease-*`、`.gs-msg-enter`、`.gs-view-enter`、`prefers-reduced-motion`）。本任务在合入 `ProjectDispatcherChatView.tsx` 时完整保留了 `getPrefersReducedMotion()`、`gs-view-enter` 与 `gs-msg-enter`，并在 `message-feedback.css` 中直接消费 `--gs-dur-*` / `--gs-ease-*` 变量而非另起一套命名体系。
3. **「会话自动定位最新 + 长会话分页 + 会话大纲」（`94034f59`）**：同期更新了 `ProjectDispatcherChatView.tsx` 与 `apps/server` 分页接口；本任务复检确认 `TurnExecutionStatusCard`、`MessageReceiptBadge`、`pendingTurnByProject` 与 `handleSendMessage` 均完整共存，未与分页与大纲逻辑互相覆盖。

## 5. TDD 与全仓验收结果

### 5.1 TDD Red → Green 记录
1. **RED 阶段**（未实现前执行 `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run apps/web/tests/message-feedback-status.test.tsx apps/server/tests/dispatch-status-feedback.test.ts`）：
   - `@gamestudio/web` `message-feedback-status.test.tsx` 失败：`Failed to resolve import "../src/lib/dispatch-turn-status"`；
   - `@gamestudio/server` `dispatch-status-feedback.test.ts` 失败：`AssertionError: expected '上一轮已完成' not to be '上一轮已完成'`。
2. **GREEN 阶段**（实现完成后执行同一命令）：
   - `Test Files 2 passed (2) | Tests 7 passed (7)`（耗时 `1.04s`）。

### 5.2 全量构建、类型检查与门禁实测
- **快速门禁（`.gamestudio/gate.json`：`TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck`）**：通过（exit code `0`，约 `3.2s`，满足 `<=30s`）。
- **全仓构建 + 类型检查 + 全量单测**（`TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run build && TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck && TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm test`）：
  - `npm run build`：`tsc -b` + `@gamestudio/server copy-assets` + `vite build` 成功（`2531 modules transformed`，`1.34s`）；
  - `npm run typecheck`：全仓 TypeScript 零错误；
  - `npm test`：**`Test Files 27 passed (27) | Tests 185 passed (185)`**（0 failed, 0 skipped，总耗时 `14.53s`）。

### 5.3 Playwright 实机浏览器验收（`1360x860` & `390x844`）
由于共享 Playwright MCP Edge 用户目录（`/Volumes/FData/MacStorage/Caches/playwright-mcp-edge`）在验收时正被其他并发任务占用，本轮使用独立临时 QA 服务端（`127.0.0.1:3991`，`STUDIO_DATA_DIR=/Volumes/FData/MacStorage/Temporary/gamestudio/gs-msg-feedback-e2e`，未改动运行中的 `3900` 端口）配合无痕模式 Headless Microsoft Edge 完成实机验收：
- **0 Console / Page Errors（干净会话）**：`consoleErrors: []`、`pageErrors: []`、`httpIssues: []`；暗色失败重试专项会话 `pageErrors: []`。
- **0ms 即时反馈断言**：`POST /dispatch/messages` 延迟 `1400ms` 未返回前，界面已呈现 `optimistic-user-message`、`message-receipt-badge[data-receipt-state="sending"]` 与 `message-execution-status[data-stage="received"]`。
- **桌面端 `1360x860` 停靠栏无重叠断言**：打开右侧执行详情停靠栏后，`scrollWidth === 1360`、`scrollHeight === 860`、`drawerBox = { x: 940, width: 420, right: 1360 }`、`statusBox = { x: 280, width: 604, right: 884 }`（`drawerBox.x >= statusBox.right`，完全无遮挡）。
- **移动端 `390x844` Light / Dark 双主题断言**：浅色 `planning` 与深色 `working` 下均满足 `scrollWidth === 390`、状态卡片内联自适应（`width: 365.5`）无横向溢出。
- **验收截图产物（`/Volumes/FData/GameStudio/artifacts/message-feedback/`）**：
  - `01-desktop-1360x860-received-light.png`（56K）
  - `02-desktop-1360x860-working-docked-light.png`（123K）
  - `03-desktop-1360x860-failed-retry-dark.png`（59K）
  - `04-desktop-1360x860-completed-dark.png`（58K）
  - `05-mobile-390x844-planning-light.png`（59K）
  - `06-mobile-390x844-working-dark.png`（57K）

## 6. 开放问题清单
- **无阻塞性开放问题**：本方案未引入新的第三方动效库，也未改变既有 HTTP 202 + WebSocket `dispatch.updated` 推送协议；若未来希望在总控规划超过 10 秒时由服务端主动推送更细粒度的中间子步骤事件（如「正在检索技能」「正在调用调度模型」），可在不改前端状态机契约的前提下通过 WebSocket 补充细粒度 digest 字段即可。
