---
status: canonical
version: 1.2
doc_type: architecture
wiki: true
---

# 任务报告评论批注与总控一键转任务架构规范

本规范定义了 GameStudio 中针对「结构化任务报告」「过程产物文档」与「Wiki 调研/设计文档」的统一审阅批注模型、划词与区块锚定机制，以及通过项目总控（Superintend）转为一个或多个可执行任务的完整协议与界面规范。

## 1. 统一审阅锚定模型

为避免把「任务报告批注」与「调研报告/过程文档批注」割裂成两套互不兼容的系统，协议层（`packages/protocol/src/report-annotations.ts`）采用统一的二元组目标标识：

- **`targetKind`**: `"task_report" | "document"`
  - `task_report`：锚定五维结构化任务报告（`targetKey = taskId`）；
  - `document`：锚定工作区内相对路径文档（`targetKey = path`，含任务报告关联的过程产物、过程归档 `legacy_artifact` 以及项目 Wiki 中的调研报告/策划/架构文档）。
- **`sourceTaskId`**：可选来源任务 ID（若批注的是某任务产出的过程文档或调研报告，保留关联追溯链）。
- **锚点定位（`ReportAnnotationAnchor`）**：
  - `sectionKey` / `sectionLabel`：任务报告六大区块（`executiveSummary / decisions / technicalChoices / architecture / implementation / outcome`）或 Markdown 标题锚点；
  - `quoteText` / `prefixText` / `suffixText`：划词选中原文片段及其前后语境指纹，支持审阅定位与高亮反馈。
- **批注分类与生命周期**：
  - 分类 `kind`：`issue`（问题待改）、`suggestion`（优化建议）、`question`（疑问核实）、`followup`（延伸任务）；
  - 状态 `status`：`open`（待处理） -> `converted`（已转总控任务，关联 `conversionId`） / `resolved`（已解决），支持重新打开（清除 `conversionId` 与 `resolvedAt`）。

## 2. 持久化存储与总控转任务链路

### 2.1 数据库表设计（迁移 `027_report_annotations.sql`）

1. **`report_annotations`**：存储全部批注正文、目标二元组、锚点字段、分类、状态与关联 `conversion_id`。
2. **`report_annotation_conversions`**：存储每次批注转任务操作生成的 `dispatch_message_id`（外键关联 `dispatch_messages`）、`annotation_ids_json`、`split_strategy`（`auto | single | multiple`）、`producer_note` 与编译后直达总控的文本 `compiled_prompt_md`。

### 2.2 忠实编译与总控直达约束

1. **协议编译纯函数 `compileReportAnnotationsForCoordinator`**：
   - 将待转换批注编译为结构化 `【报告批注转任务】` 文本，完整保留每条批注的逐字原文、引用文本与定位区块，附上制作人拆单偏好与补充说明；
   - **严格遵守 Superintend 职责边界**（`auditCoordinatorBoundary`）：编译文本不包含代码块、系统拓扑箭头链或替 Worker 预拟的方案步骤，并显式申明「具体技术方案由各下游 Worker 自主设计」。
2. **强制直达总控（`forceCoordinator: true`）**：
   - `SchedulingOrchestrator.sendUserMessage` 在 `forceCoordinator: true` 时绕过确定性快路径（Fast Path）与只读探索模式（Explore），直接将用户消息入队 `route_turn` 交由项目总控调度；
   - 并在 `dispatch_messages.payload_json` 写入 `reportReviewConversion` 结构化来源载荷。
3. **派生多工单实时回溯**：
   - 查询接口 `GET /api/projects/:projectId/report-annotations` 在加载 `conversions` 时，自动联查 `scheduling_tickets`（`origin_message_id = dispatch_message_id`，标记 `linkKind: "created"`）与 `scheduling_inputs`（`trigger_id = dispatch_message_id` 且 `kind = 'attach'`，标记 `linkKind: "attached"`），实时推算转化调度状态 `dispatchState`（`dispatching / assigned / completed / attention`）。

## 3. HTTP 接口契约

- `GET /api/projects/:projectId/report-annotations`：按可选 `targetKind / targetKey / status` 拉取批注列表及关联转化追踪（含派生工单状态）。
- `GET /api/projects/:projectId/report-annotations/counts`：聚合项目内全部目标的 `openCount / convertedCount / resolvedCount / totalCount`，驱动左侧列表角标与页头数字。
- `POST /api/projects/:projectId/report-annotations`（`201`）：创建批注（对 `document` 目标强制规范化相对路径并拒绝绝对路径及 `..` 目录穿越）。
- `PATCH /api/projects/:projectId/report-annotations/:annotationId`（`200`）：更新批注分类、正文或解决/重开状态。
- `DELETE /api/projects/:projectId/report-annotations/:annotationId`（`200`）：删除批注。
- `POST /api/projects/:projectId/report-annotations/convert`（`202`）：将已勾选（或当前目标全部 `open`）批注编译并直发项目总控，将对应批注标为 `converted` 并返回追踪记录。

## 4. 前端交互与布局约束

- **内联 Codex 引用式批注手势**：
  1. 正文划词或点击六大区块「批注此段」后，直接在正文旁内联浮现 Codex 风格引用批注框（`ReportInlineAnnotationLayer`），展示引用原文并就地录入；
  2. 保存后立即在正文呈现**引用态虚下划线**与**右侧边注序号图标（`1 / 2 / 3 / 4`）**，通过相对坐标 Overlay 层与归一化文本锚定算法实现，零 DOM 突变且绝不强制弹出侧栏；
  3. 点击序号图标或正文虚下划线，可就地查看、编辑、解决、删除纯注释，或按需点击「去转任务 →」；
  4. 左侧批注栏（`ReportAnnotationsPanel`）同时保留整篇级补充批注录入。
- **左侧按需划出批注栏与无遮挡规范**：
  - 仅在点击顶部「批注转任务」按钮或内联浮卡「去转任务」时，从任务报告/Wiki 左侧索引 `<aside>` 槽位平滑划出左侧批注栏（`data-placement="left"`；移动端 `< 1024px` 为左滑层并接入 `useBackOverlay`），彻底取消正文右侧额外弹出的批注窗口，也不挤占中间正文或全局右侧检查栏（`ExecutionInspectorDrawer`）空间；
  - 左侧批注栏以「勾选待转条目（取消勾选即保留为纯注释）→ 总控拆单提交 → 派生工单回溯」为主序列，序号 `1/2/3/4` 与正文边注严格一致；
  - 在右侧检查栏 `InspectorTaskReportBody` 内保留紧凑可折叠批注入口，在总控对话气泡顶部为 `reportReviewConversion` 消息渲染来源报告回跳条。

---

## v1.2 交互范式重构：卡片选中右键引用 & 纯划词批注（2026-12-19）

围绕制作人实机反馈重构引用与批注边界，彻底取消卡片/区块显式操作按钮与整片卡片批注，实现全工作台统一体验：

1. **交互范式二元分离（引用 vs. 批注）**
   - **引用（Quote）**：
     - 卡片/消息/状态行/列表项：采用「左键点击选中（`data-card-selected` + `.gs-quote-card-selected`）或右键自动选中 → `QuoteContextMenu` 上下文菜单 → 引用」（同时提供纯复制操作，**卡片级右键菜单严格不渲染任何批注动作**）。
     - 局部文本：划选正文后弹出轻量浮动胶囊条（会话区 `ChatQuoteSelectionToolbar`、报告/Wiki/检查栏 `ReportInlineAnnotationLayer` 内的 `report-selection-toolbar`：`[引用]` + `[批注]`）或直接右键选区呼出菜单（`引用选中内容` / `划词批注` / `复制选中文本`）。
   - **批注（Annotate · Selection-Only）**：
     - **全工作台仅保留划词批注**，全面废除报告区块「批注此段」（`section-annotate-trigger-*`）、内联过程文档「批注此文档」（`process-artifact-annotate-btn`）、`ReportAnnotationsPanel` 无划词整篇批注表单、以及所有卡片级批注入口。
     - 报告/Wiki/检查栏保持两步式交互：划选文本 → 轻浮胶囊条 → 点击「批注」后方才就地展开 `inline-annotation-composer`（落盘后以虚下划线 + 防碰撞右侧序号标回显）。
2. **协议与跨视图引用总线扩展**
   - `@gamestudio/protocol` 中的 `ChatQuoteSourceSessionSchema` 新增 `"task_report"` / `"wiki_doc"`，`ChatQuoteTargetKindSchema` 新增 `"task_report"` / `"wiki_doc"` / `"process_artifact"`，`formatChatQuotesForPrompt` 同步输出 `来源报告` / `来源文档` / `文档路径` / `所属章节` / `关联任务`。
   - `StudioProvider` 提供 `stageQuoteToProjectChat` / `stageQuoteToGlobalChat` 队列及跨视图跳转支持（处于当前会话页时原地注入待发引用栏，避免关闭右侧停靠检查栏）。
   - 已发送消息内的引用卡点击跳回原来源：`task_report` 跳回对应任务报告、`wiki_doc` 跳回对应 Wiki 文档、`process_artifact` 优先切到所属任务报告或归档产物视图。
3. **全场景矩阵覆盖**
   - **三大会话视图**：`ProjectDispatcherChatView`、`StudioGlobalDispatcherChatView`（含跨项目进度卡与子任务行 `global-capsule-job-*`）、`WorkerLiveChatPanel`（只读归档会话仅保留复制）以及 `TurnExecutionStatusCard` / `ExplorePlanPanel`。
   - **任务报告与过程产物**：`ProjectTaskReportsView`（左侧列表 `task-report-item` / `legacy-artifact-item-*`、汇总区 6 类卡片、单任务详情、归档产物 Markdown/Text/JSON）、`TaskReportTypedBody` 内嵌过程文档容器以 `data-annotation-nested-root="true"` 隔离选区并挂载独立 `ReportInlineAnnotationLayer`。
   - **项目 Wiki 与右侧停靠检查栏**：`ProjectKnowledgeBaseView`（左侧 `kb-doc-item` 右键、正文非选区右键、Markdown/Text/JSON 划词引用与划词批注）及 `InspectorTaskReportBody` / `ExecutionInspectorDrawer`。
