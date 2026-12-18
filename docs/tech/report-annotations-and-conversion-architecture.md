---
status: canonical
version: 1.1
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
