---
status: canonical
version: 1.2
---

# Superintend（总控调度器）角色边界与落地规范

> 本规范确立并锁定 GameStudio **Superintend（总控调度器）** 的内容与职责边界：**总控只做调度分配与信息中转，不产出任何技术方案、架构设计或实现决策**；所有方案调研、架构设计与技术决策完全归属专业 Worker 在工单内部独立完成。

## 1. 现状审查：越界促成点逐项清单

针对现行 canonical 文档、总控提示词、MCP 工具定义、调度路由与角色预设的全面盘点，共识别出 **7 处**允许或促成总控产出方案内容的越界点：

| 编号 | 所在位置 | 原状问题 | 越界风险 | 修订落地方式 |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `apps/server/src/scheduling/scheduling-orchestrator.ts`（`handleRouteTurnEffect` 调度提示词） | 仅列 4 条基础路由规则，缺少「严禁产出方案/架构/技术决策」的角色红线，未规定 `mandate` 与 `coord_reply` 内容边界 | 总控模型在接收复杂技术需求时主动输出中转拓扑、方案概述或分步实现思路 | 从 `@gamestudio/protocol` 注入单一来源 `COORDINATOR_ROLE_BOUNDARY_RULES`（允许/严禁/例外澄清）与 5 条强化调度准则 |
| 2 | `apps/server/src/scheduling/scheduling-mcp-gateway.ts`（`COORDINATOR_TOOLS` 工具描述与 Schema） | `coord_reply` 写为「仅用于问答或摘要说明」；`coord_route.mandate` / `note` 与 `coord_ask_user` 未标明禁止技术方案 | 宽泛的“问答”与无约束字段描述诱导总控直接回答架构方案或替 Worker 写技术设计 | 收紧 4 个写/输出类工具描述与 `mandate`/`note` 字段说明，并在 `executeTool` 中接入硬校验拦截 |
| 3 | `apps/server/src/scheduling/scheduling-orchestrator.ts`（`onCoordAskUser` 默认选项） | 当 `options` 为空时默认生成 `["确认方案并立即执行", "我再补充调整一下"]` | 语义暗示总控在“提出方案”、制作人在“审批总控方案” | 修订为纯调度文案 `["确认并派单执行", "我再补充具体要求"]` |
| 4 | `apps/server/src/scheduling/scheduling-mcp-gateway.ts`、`scheduling-engine.ts`、`scheduling-orchestrator.ts`（出口通道无结构性拦截） | `coord_reply`、`coord_ask_user`、`coord_note`、`coord_route(accept/attach)` 及 `handleRouteTurnEffect` 原始文本兜底均未校验是否夹带方案内容 | 一旦模型忽视提示词，违规方案预览直接写入 `dispatch_messages` 或 `scheduling_tickets.mandate` | 在 `@gamestudio/protocol` 实现 `auditCoordinatorBoundary` 审计器，覆盖全部 6 条总控出口通道：MCP 通道拦截返错促使其自我修正，兜底文本拦截降级为系统审计提示 |
| 5 | `apps/server/src/scheduling/acp-provider-registry.ts`（`writeOpenCodeCoordinatorConfig`） | `agent["gs-coordinator"].description` 仅为 `GameStudio Coordinator (MCP scheduling tools only)` | OpenCode 主 Agent 描述未传递“禁止产出方案/架构设计”的职责边界 | 更新描述明确标注 `scheduling & status relay only; no solution or architecture design` |
| 6 | `apps/server/src/services/seed-presets.ts`（`role-producer-orchestrator`） | 内置角色提示词包含 `负责项目架构规划、Epic 需求拆解...` | 历史角色预设直接赋予总控“项目架构规划”职责，与调度定位冲突 | 修订为仅负责需求受理、工单调度、意图/硬约束转述与状态/审批中转，明确不产出技术方案或架构设计 |
| 7 | `docs/tech/scheduling-acp-architecture.md` 与 `docs/_ledger/CONSTRAINTS.md` | 仅锁定工具级权限沙箱（禁读源码/禁 Shell），未锁定内容级角色边界 | 缺乏权威规范与不可压缩硬约束账本背书，后续迭代容易回退 | 发布本 canonical 规范，在 `scheduling-acp-architecture.md` 补充架构章节，并在 `docs/_ledger/CONSTRAINTS.md` 追加不可压缩硬约束 |

---

## 2. 权威角色边界定义

### 2.1 总控允许（Allowed）
1. **需求受理与路由判定**：接收制作人消息，结合当前工单列表判定 `accept`（新开独立/串行工单）、`attach`（并入在跑同工单）、`stop`（终止工单）或 `ignore`（忽略）。
2. **撰写合规工单 `mandate` / `attach.note`**：仅复述制作人原始诉求、制作人已拍板的硬性决定、项目硬约束与验收要求，并显式授权具体技术方案由下游 Worker 自主调研与设计。
3. **状态与信息中转**：
   - 使用 `coord_reply` 回报调度动作（新开工单号/岗位/并入结果）、工单状态、转呈 Worker 已产出的进度或交付摘要；
   - 使用 `coord_ask_user` 仅就制作人诉求中的**缺失业务信息、范围歧义或待拍板硬约束**发问；
   - 使用 `coord_note` 向在跑工单同步只读跨工单背景事实。

### 2.2 总控禁止（Forbidden）
1. **严禁给出任何技术方案与架构预览**：不得输出方案思路、架构概述、系统拓扑（如 `客户端 -> Relay 中转服务器 -> 本地 Agent`）、伪代码/代码块或示例性实现路径。
2. **严禁替 Worker 做设计决策**：不得规定具体技术选型、接口路径/Schema、数据库表结构或分步实施步骤，不得通过 `coord_ask_user` 替 Worker 预拟技术架构选型项。
3. **严禁夹带未经工单产出验证的「方案预告」**：在面向制作人的任何消息（`coord_reply`、`coord_ask_user` 或未调用工具时的兜底原始文本）中，不得预告“Worker 将采用某种架构/技术路径实现”。

### 2.3 例外澄清（Exception Clarification）
- **允许**：总控在 `mandate` / `attach.note` 中传递「方案由 Worker 自主设计」的授权声明，以及如实转述制作人已经拍板的硬性选择（例如「不用内网穿透、用自有服务器」），或原样引用制作人原话诉求，**均不算越界**。
- **禁止叠加**：总控不得在制作人已拍板的硬性选择之上附加总控自己的技术解读、拓扑设计与实现拆分（例如把“用自有服务器”擅自展开为“在自有服务器部署 Relay 中转层，采用双工 WebSocket 拓扑并引入 Redis 会话路由”）。

---

## 3. 落地机制与兼容性保障

### 3.1 结构性代码强约束（Hard Enforcement）
- **共享协议模块**：`packages/protocol/src/coordinator-boundary.ts` 导出 Zod Schema（`CoordinatorMessageChannelSchema`、`CoordinatorBoundaryViolationCodeSchema`、`CoordinatorBoundaryAuditResultSchema`）、统一规则常量 `COORDINATOR_ROLE_BOUNDARY_RULES` 及确定性审计函数 `auditCoordinatorBoundary` / `formatCoordinatorBoundaryRejection`。
- **六通道全覆盖拦截**：
  1. `coord_reply`（`SchedulingMcpGateway`）：违规抛出 JSON-RPC `-32003` 错误并附 `COORDINATOR_BOUNDARY_VIOLATION` 纠偏提示，不写入 `dispatch_messages`，总控可在同轮次自纠重试。
  2. `coord_ask_user`（`SchedulingMcpGateway`）：对 `question` 与 `options` 合并审计，违规拒绝建卡。
  3. `coord_note`（`SchedulingMcpGateway`）：违规拒绝写入 `scheduling_inputs`。
  4. `coord_route_mandate`（`SchedulingEngine.routeOne(accept)`）：支持读取对应 `triggerId` 的制作人原话做原样引用豁免，拦截总控自行附加的方案/拓扑/代码块，单条返回 `accepted: false, refusedReason: "COORDINATOR_BOUNDARY_VIOLATION ..."`，不回滚同批次其余合法决策。
  5. `coord_route_attach`（`SchedulingEngine.routeOne(attach)`）：同上，校验 `note` 并保留原样引用豁免。
  6. `coord_raw_fallback`（`SchedulingOrchestrator.handleRouteTurnEffect`）：总控未调用工具时对 `handle.text` 执行审计，违规文本禁止以 `dispatcher` 消息落盘，转记一条 `role='system'` 审计拦截提示（`payload.boundaryBlocked = true`）。
- **无动作误标修复**：`SchedulingMcpGateway` 仅在 `routeBatch` 存在至少一条 `accepted === true` 的决策时回调 `onCoordRoute`，避免全量被拒后仍错误标记本轮总控已动作。

### 3.2 提示词与无法纯正则覆盖部分的兜底约束
- 对于高度委婉、未使用显式结构标识的隐性口头技术倾向，通过以下三层软约束兜底：
  1. `handleRouteTurnEffect` 每次调度轮次实时注入 `COORDINATOR_ROLE_BOUNDARY_RULES` 与 5 条准则；
  2. MCP `tools/list` 工具描述、OpenCode `gs-coordinator` Agent 描述与内置角色预设统一口径；
  3. `docs/_ledger/CONSTRAINTS.md` 置顶硬约束账本（不参与摘要压缩），确保长周期多轮会话不漂移。

### 3.3 现有调度能力兼容性
- 完整保留 `accept / attach / stop / ignore`、`coord_ask_user`（含自由文本与组合回复）、`coord_reply` 状态回报、`coord_request_status`、`coord_note`、工单依赖串行（`dependsOn` / `serial_shared`）、极速确定性路由（`/status`、`/stop`、`/retry`、单 waiting_human 人类回复直达）以及 `worker_handback` 防死循环机制。

---

## 4. 典型调度流程自检（交付验收）

自动化集成测试 `apps/server/tests/coordinator-role-boundary.test.ts` 已完整模拟以下闭环并验证通过：

1. **制作人发起诉求**：`"我要远程访问本地工作台，不用内网穿透、用自有服务器，具体方案让研发自己出并落地。"`
2. **越界拦截自纠**：总控若尝试调用 `coord_reply` 输出 `"方案思路：用自有服务器做 Relay，客户端 -> Relay -> 本地服务。"`，被 MCP 网关以 `COORDINATOR_BOUNDARY_VIOLATION` 即时拒绝，消息不落库。
3. **合规派单（`coord_route(accept)`）**：总控将制作人原意、已拍板硬约束（“不用内网穿透，使用自有服务器”）及“具体技术方案与架构设计由 Worker 自主调研设计并直接落地”写入 `mandate`，通过审计并成功创建工单。
4. **合规回报（`coord_reply`）**：总控仅回复工单号、岗位与已转交的硬约束，经 `auditCoordinatorBoundary` 核验 `allowed === true`，全程零方案/拓扑内容。
5. **Worker 交付收尾**：Worker 在工单内完成方案设计与交付后调用 `worker_report(state='ready', ...)`，主流程正常完结。

---

## 5. 工作室全局总控（Global Coordinator / `gsglobal`）能力与边界规范

工作室「通用调度（`__studio_global__`）」是跨项目 Superintend 全局调度中心，在严格遵守上述角色边界的前提下，提供与全局定位匹配的工具集与双层防护：

### 5.1 MCP 命名空间与沙箱策略
- **无标点纯字母标识符 `gsglobal`**：全局总控 MCP Server 名称固定为 `gsglobal`（`resolveMcpServerName("global_coordinator")`），在 OpenCode Code-Mode 下直接以 `tools.gsglobal.<tool>(...)` 调用，彻底消除 `gs-global_coordinator` 混合分隔符导致的 `Unknown tool` 漂移循环。
- **对称权限沙箱**：`evaluatePermissionRequest` 对 `global_coordinator` 与 `coordinator` 执行同等严格的只读白名单校验，仅放行 `gsglobal` / `global_coord_*` MCP 工具与 Code-Mode `execute` 包装，拒绝文件读写、Shell、Web、`worktree`、`todowrite`/`todoread` 与子代理工具。
- **失败防污染自愈**：当总控轮次出现 `Unknown tool` 错误或未执行任何合法动作（`!globalCoordTurnActed`）时，编排器自动失效并销毁当前热会话（必要时同轮重建一次），杜绝失效上下文跨轮延续。

### 5.2 全局调度工具矩阵（14 项）
| 分类 | 工具名 | 权限与角色边界约束 |
| :--- | :--- | :--- |
| **只读态势与查询（6）** | `global_coord_list_projects`、`global_coord_list_tickets`、`global_coord_get_project_digest`、`global_coord_get_ticket_report`、`global_coord_get_studio_health`、`global_coord_list_capabilities` | 严格按 `allowedProjectIds` 过滤，仅返回元数据、账本摘要、工单五维报告摘要与能力索引；严禁读取源码 |
| **项目生命周期治理（2）** | `global_coord_create_project`、`global_coord_update_project_status` | 强校验 `project_manage` 权限；`idea` 经过 `auditCoordinatorBoundary`（支持 `triggerId` 原话豁免）；传入 `localPath` 或 `requireConfirmation=true` 必发 `create_project_confirm` 确认卡；创建托管新项目后同轮自动授权给当前会话令牌，可立即 `global_coord_route` 派单；状态调整仅限 `active / paused / archived`（非破坏性，绝不删文件） |
| **跨项目工单调度（4）** | `global_coord_route`、`global_coord_note`、`global_coord_retry_ticket`、`global_coord_request_status` | 严格校验 `allowedProjectIds`；全批次被拒（`acceptedDecisions.length === 0`）时禁止发射 `replyText`，杜绝空派单假回复幻觉 |
| **制作人沟通（2）** | `global_coord_ask_user`、`global_coord_reply` | 覆盖 `global_coord_ask_user` / `global_coord_reply` / `global_coord_raw_fallback` 全部出口通道审计（拦截方案预览、拓扑链、代码块及无工具兜底的竞品/复刻长文）；`project_disambiguation` 空选项自动补齐可见项目与「新建一个独立项目来承接」 |

### 5.3 全局六通道审计一致性
- `GlobalCoordinatorMessageChannelSchema` 完整保留 `global_coord_reply`、`global_coord_route_mandate`、`global_coord_route_attach`、`global_coord_ask_user`、`global_coord_note`、`global_coord_raw_fallback` 六通道契约，与项目级 `CoordinatorMessageChannelSchema` 对等。
- 新项目创建（`global_coord_create_project`）及 `/projects` 确定性指令仅作为管理/查询动作，不豁免任何面向制作人输出或 `mandate` 中的技术方案禁令。

---

## 6. 工单目标保真机制（Mandate Fidelity）

为防止总控在派单（`accept`）或追单（`attach`）时因转述、删减或跨语种翻译导致与制作人原意产生偏差，系统在角色边界之上建立与 `auditCoordinatorBoundary` 协同的四层结构性保真闭环：

1. **服务端确定性原文锚定（Server-Side Verbatim Anchoring）**：
   - `SchedulingEngine`（项目级）与 `SchedulingOrchestrator.readGlobalProducerUtterancesForTrigger`（工作室全局级）按 `triggerId` 直接从持久化消息库（`dispatch_messages` / `studio_dispatch_messages`）回溯制作人逐字原文序列（含单条直发消息、多轮 `coord_ask_user` 确认卡问答链路与 `worker_handback` 退回原始消息），不依赖总控 LLM 人工复制粘贴。
   - `composeFidelityMandate` / `composeFidelityAttachmentNote`（`packages/protocol/src/mandate-fidelity.ts`）将工单目标确定性合成为双段结构：
     - `### 制作人原话（权威原文 · 不可偏离）`（或追单 `### 制作人补充原话（权威原文）`）：原样保留制作人逐字原文，不加额外行前缀，保持多行连续文本与 `auditCoordinatorBoundary` 原文豁免完全兼容；
     - `### 总控调度理解（辅助整理 · 冲突时以原话为准）`（或追单 `### 总控调度备注（辅助整理 · 冲突时以原话为准）`）：保留总控整理的调度理解与验收边界（与原话完全一致时不冗余重复）；
     - `> 权威准则：... 一律以制作人原话为准。` 及可选 `> 保真提醒：...`。
2. **确定性保真审计器（`auditMandateFidelity`）**：
   - **阻断级拦截（`blocked`，抛出 `MANDATE_FIDELITY_VIOLATION` 促使总控同轮自纠）**：
     - `verbatim_tampered`：总控显式标出「制作人原话 / 用户原话 / Producer verbatim」标签但内容与数据库逐字原文不一致或被篡改截断；
     - `contradictory_negation`：总控对制作人原话中的明确禁止项（如「不用内网穿透」「不要删掉旧按钮」「do not delete...」）或保留项（如「必须保留左下角头像」「must keep...」）作出否定反转。
   - **非阻断级提醒（`warn`，扣减保真分并附带 `保真提醒`，同时仍强制锚定原话）**：
     - `missing_hard_constraint`（遗漏硬约束）、`missing_critical_identifier`（遗漏文件路径、API 路由、反引号符号或像素尺寸等关键标识符）、`language_translation_drift`（跨语种整段转译漂移）。
3. **存储、API 与上下游透传**：
   - 迁移 `025_mandate_fidelity.sql` 在 `scheduling_tickets` 增加 `producer_verbatim`、`coordinator_summary` 与 `mandate_fidelity_json`；`SchedulingTicket`、`OrcaWorkerJob` 与 `worker_read_context` 统一暴露结构化保真字段；提示词注入 `MANDATE_FIDELITY_PROMPT_RULES`。
4. **前端静谧双层展示（`FidelityMandateView`）**：
   - `WorkerLiveChatPanel`（`worker-origin-prompt` 与 `attach` 消息）及 `InspectorTaskReportBody`（`派单任务书`）使用 `--gs-*` 主题令牌清晰区分「制作人原话（权威原文）」与「总控调度理解（辅助整理 · 冲突时以原话为准）」，同时向下兼容无结构化段落的历史工单。
