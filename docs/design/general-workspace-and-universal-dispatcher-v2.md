---
status: canonical
version: 2.0
doc_type: architecture
admission: admitted
supersedes: []
---

# 通用调度无项目场景修复、通用工作区与能力扩展设计规范（v2.0）

> **文档定位**：针对 GameStudio「工作室通用 → 通用调度（Universal Dispatcher）」在无项目场景下报错的问题复现、根因剖析，以及「通用工作区（General Workspace）」与通用调度能力扩展的完整产品、交互与技术架构规范。  
> **前序基线**：承接并扩展 [studio-universal-dispatcher-and-global-board-architecture.md](studio-universal-dispatcher-and-global-board-architecture.md)（v1.0，保留其跨项目总览、单项目 `scheduling_tickets` 唯一事实源与克制 UI 原语，在其之上补全无项目执行闭环、通用工作区容器与全局能力矩阵）。  
> **三态需求标注约定**：
> - **`[locked]`**：继承自 [CONSTRAINTS.md](../_ledger/CONSTRAINTS.md)、[ui-design-system.md](../art/ui-design-system.md) 与制作人明确诉求的不可违背硬约束；
> - **`[target]`**：本规范推荐并确立的目标产品、交互与技术演进方案；
> - **`[assumption]`**：存在合理替代路径、已给出默认推荐但需制作人拍板确认的取舍项（汇总于第 7 节 `GW-D1..GW-D6`）。  
> **三态证据标注约定**：`[已实证]`（源码核验/公开一手文档直接确认）、`[推断]`（基于多条实证推导）、`[待验证]`（需后续实现工单落地后实机验证）。

---

## 1. 无项目下发任务报错复现与全链路根因剖析

### 1.1 问题复现条件与触发路径（T1–T4）

在当前基线实现中（v1.0 已上线「项目总览」与「通用调度」，见 `docs/design/studio-universal-dispatcher-and-global-board-architecture.md`），通用调度把 **「每一个可派发工单都必须归属一个已存在的 `projects` 记录」** 作为不可绕过的前置假设。当制作人在「工作室通用 → 通用调度」发起如下 4 类正常诉求时，系统必然触发拒绝、报错或异常回复 `[已实证]`：

| 编号 | 触发场景与典型输入 | 用户心智预期 | 当前系统实际响应与表现 |
| :--- | :--- | :--- | :--- |
| **T1** | **未用 `@` 锚定项目，下发本就不属于任何具体项目的通用任务**<br>例：*「帮我调研 2026 年 Steam 独立肉鸽卡牌新作趋势，输出一份横向对比简报」*、*「整理一套通用的 Web Audio 音效规范」*、*「帮我想几个新游戏立项方向」* | 系统直接派出调研/策划/工具类 Worker 在通用空间执行并交付报告/文档 | 1) 若总控尝试调用 `global_coord_route(accept)` 但省略 `projectId` 或填入占位符，触发 **Zod 校验错误** 或 **`Project '...' not found`** 拒单；<br>2) 若总控遵守提示词防盲猜规则转而弹出 `project_disambiguation` 确认卡，选项里**只有已有游戏项目**，没有「不绑定项目 / 放入通用工作区」出口，制作人被迫陷入死胡同或选错项目污染其看板与仓库。 |
| **T2** | **在通用调度要求创建或初始化新项目**<br>例：*「新建一个名为《星尘塔防》的 Web 塔防项目并启动立项」* | 通用调度作为工作室总控，受理创建需求或弹出紧凑项目创建确认卡后建项并启动 | **能力完全缺失**：`GLOBAL_COORDINATOR_TOOLS`（`apps/server/src/scheduling/scheduling-mcp-gateway.ts:431-539`）仅提供 7 个工具，无任何创建项目、初始化目录或修改项目状态的工具。尽管 `StudioGlobalDispatcherChatView.tsx` 首版设计曾设想“开启一款新游戏项目”，后端实际上既无 MCP 工具也无确认卡链路，只能口头拒绝或误派到其他项目。 |
| **T3** | **工作室 0 项目冷启动**<br>工作室尚未新建任何游戏项目（`projects.length === 0`），制作人直接在「通用调度」发送任务或提问 | 能在通用调度中先聊创意、跑调研，或直接让总控创建第一个项目 | `handleRouteGlobalTurnEffect`（`apps/server/src/scheduling/scheduling-orchestrator.ts:3116-3117`）注入 `权限内项目清单：（暂无项目）`，`StudioGlobalDispatcherChatView.tsx:628` 的快捷启动卡也不渲染，任何派单均无合法 `projectId` 可填，必然卡死。 |
| **T4** | **使用非 UUID/非存在项目 ID 或占位符派单**<br>制作人明确说*「这个任务不属于任何现有项目，直接执行就行」*，总控试图传入 `projectId: "__studio_global__"` / `"general"` / `"global"` 或新建项目拟用 slug | 识别为全局/通用作用域任务并派发执行 | MCP 网关在 `scheduling-mcp-gateway.ts:1380-1392` 校验 `onGlobalCoordProjectExists(targetProjectId)` 返回 `false`，直接以 `Project '<id>' not found` 拒绝。 |

### 1.2 四类核心报错与隐蔽次生缺陷定位（F1–F4）

通过逐层追踪前端 → HTTP 路由 → 调度编排器 → MCP 网关 → 调度引擎 → SQLite 表结构，定位到 **4 个相互耦合的根因节点** `[已实证]`：

#### F1 · MCP 网关存在性拦截：`Project '<targetProjectId>' not found`
- **触发代码**：`apps/server/src/scheduling/scheduling-mcp-gateway.ts:1365-1392` 与 `apps/server/src/scheduling/scheduling-orchestrator.ts:529-531`。
- **具体表现**：在 `global_coord_route` 工具执行循环中，对于任何非 `ignore` 决策（`accept` / `attach` / `stop`）：
  1. 若当前会话用户带有受限项目权限集合（`allowedProjectIds !== null`），在 `:1366-1379` 判定 `!session.allowedProjectIds.has(targetProjectId)`，返回 `{ accepted: false, refusedReason: "Access denied for project '<targetProjectId>'" }`；
  2. 随后在 `:1380-1392` 调用 `onGlobalCoordProjectExists(targetProjectId)`（底层调用 `projectService.getProjectById(projectId)`），若找不到对应 `projects` 行，直接返回 `{ accepted: false, refusedReason: "Project '<targetProjectId>' not found" }`。
- **根因**：网关把 `projectId` 视为全宇宙唯一的合法执行容器，完全未定义 `general_workspace`（无项目作用域）的决策分支。

#### F2 · 共享协议层必填校验失败（Zod `ZodError`）
- **触发代码**：`packages/protocol/src/studio-global-dispatch.ts:221-249`（`GlobalRouteDecisionItemSchema`）及 `scheduling-mcp-gateway.ts:1341`（`GlobalCoordRouteArgsSchema.parse(rawArgs)`）。
- **具体表现**：`GlobalRouteDecisionItemSchema` 对 `accept` / `attach` / `stop` 三个分支均硬性规定 `projectId: z.string().min(1)`。一旦通用总控在无项目任务中省略 `projectId`、传入 `null` 或 `""`，MCP 工具在参数反序列化阶段即抛出 Zod 校验异常（`Required` / `String must contain at least 1 character(s)`），直接打断本轮调度。

#### F3 · 隐蔽次生缺陷：「空派单 + 假成功回复」幻觉（Phantom Dispatch Bug）
- **触发代码**：`apps/server/src/scheduling/scheduling-mcp-gateway.ts:1439-1457` 与 `apps/server/src/scheduling/scheduling-orchestrator.ts:3288`。
- **具体表现**：
  - 总控 Prompt（`scheduling-orchestrator.ts:3288`）引导总控在一次调用 `global_coord_route` 时同时传 `decisions` 与 `replyText`（一步回复）；
  - 当 `decisions` 中全部 `accept` 因 `F1`（`Project '...' not found`）被拒绝时，`acceptedDecisions.length === 0`；
  - 然而 `:1442` 判断条件写为 `if (acceptedDecisions.length > 0 || trimmedReply)`！由于 `trimmedReply` 非空，网关**仍然回调 `onGlobalCoordRoute`**，将 `replyText`（如*“已为您派发调研任务，请留意进度”*）作为 `dispatcher` 消息落库并发送给制作人，同时向模型返回 `nextStep: "回复已送达制作人，请立即结束本轮"`。
- **用户体验灾难**：制作人在聊天流看到总控自信回复「已派发」，但实际上后台 **0 条工单被创建、0 个进度胶囊生成、没有任何 Worker 运行**，形成极难排查的「假派单黑洞」。

#### F4 · 存储层、执行引擎与 UI 检查栏的全链路 `project_id` 强耦合
即使强行放开 MCP 校验，当前底层表结构、执行器与前端视图仍会在下游崩坏：
1. **SQLite 外键铁锁（6 张核心运行表）**：
   - `scheduling_tickets.project_id`（`008_scheduling_acp.sql:5`）：`TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE`
   - `orca_worker_jobs.project_id`（`004_orca_dispatcher.sql:57`）：`TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE`
   - `dispatch_execution_events.project_id`（`007_execution_trace.sql:8`）：`TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE`
   - `task_reports.project_id`（`017_task_reports.sql:5`）：`TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE`
   - `worker_stream_entries.project_id`（`018_worker_stream_entries.sql:5`）：`TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE`
   - `scheduling_interactions.project_id`（`020_model_failover_and_interactions.sql:23`）：`TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE`
   - 注：虽然 `studio-global-dispatch.ts:11` 已立下铁律 `STUDIO_GLOBAL_SCOPE_ID = "__studio_global__"`（**禁止写入 `projects` 表**），但下游运行时表却未对无项目作用域解除外键绑定。
2. **Worker 启动期硬查项目**：`SchedulingOrchestrator.handleLaunchAssignmentEffect`（`scheduling-orchestrator.ts:4167`）无条件调用 `this.deps.projectService.requireProjectById(ticket.projectId)`；找不到直接抛 `Project '...' not found`（404 `NOT_FOUND`）令任务永久卡死或失败。
3. **全局看板聚合静默丢弃**：`GlobalBoardService.getGlobalBoard`（`apps/server/src/services/global-board-service.ts:167, 200-202`）按 `projectById.has(j.project_id)` 过滤工单和任务报告，非具体项目的任务会直接被静默滤除。
4. **前端 UI 强制回落至首项目**：`ExecutionInspectorDrawer.tsx:188-194` 在缺少 `selectedProjectId` 时回落到 `projects[0]`（若 0 项目则 `presence` 为 `false` 导致抽屉无法展示内容）；`StudioGlobalDispatcherChatView.tsx:837` 的胶囊行硬编码渲染 `进项目 ↗` 并调用 `openProjectChat(job.projectId)`。

### 1.3 当前故障时序与修复映射表

```mermaid
sequenceDiagram
    actor P as 制作人
    participant UI as 通用调度前端
    participant Orch as SchedulingOrchestrator
    participant MCP as SchedulingMcpGateway
    participant DB as SQLite & Engine

    P->>UI: 发送无项目任务（未选 @项目）
    UI->>Orch: POST /api/dispatch/global/messages
    Orch->>MCP: 唤醒 global_coordinator (prompt 仅列已有项目)
    alt 情况 A：总控传占位 ID 或未建项目名
        MCP->>MCP: GlobalRouteDecisionItemSchema.parse (通过)
        MCP->>Orch: onGlobalCoordProjectExists(projectId) -> false
        MCP-->>Orch: accepted=false, refusedReason="Project '...' not found"
        Note over MCP,UI: 若附带 replyText，因 || trimmedReply 触发假成功回复幻觉(F3)!
    else 情况 B：总控省略 projectId 或传 null/""
        MCP-->>MCP: ZodError: projectId Required (F2)
    else 情况 C：强行写 __studio_global__ 进工单表
        DB-->>Orch: SQLITE_CONSTRAINT_FOREIGNKEY (F4)
    end
```

| 故障编号 | 修复前表现 | 本规范修复机制（第 3–6 章详述） |
| :--- | :--- | :--- |
| **F1** | `Project '<id>' not found` 拒单 | `global_coord_route` 的 `accept` 支持 `targetScope: "general_workspace"` 分支，校验归属工作区权限而非强查 `projects` 表；对 `project` 作用域若项目不存在则返回清晰纠偏错误。 |
| **F2** | 省略 `projectId` 报 Zod `Required` | `GlobalRouteDecisionItemSchema` 升级为允许 `targetScope: "general_workspace"`（此时 `projectId` 可空/省略，`generalSessionId` 可选），同时严守 `targetScope: "project"` 必须携带非空 `projectId`。 |
| **F3** | 全盘被拒仍吐出 `replyText` 假成功回复 | 网关严格改为 **仅当 `acceptedDecisions.length > 0` 时才发射 `replyText`**；若全部决策被拒（`acceptedDecisions.length === 0`），直接返回 `isError: true` 与逐条 `refusedReason` 强制总控同轮自纠（或弹确认卡），彻底消灭空派单幻觉。 |
| **F4** | 6 张运行表外键锁死、`requireProjectById` 404、看板丢弃、右栏绑死 `projects[0]` | 迁移 `024` 为运行表引入 `workspace_scope` 并放宽 `project_id` 可空（配双向 `CHECK` 约束），引入 `general_sandbox` 沙箱执行器、全局看板「通用工作区」折叠泳道与右栏 `scope="general_workspace"` 原生支持。 |

---

## 2. 同类产品调研、证据账本与设计取舍

### 2.1 同类产品实证调研与证据账本

针对「多项目 Agent 工作台如何同时支持 **无项目/全局会话**、**不绑定 Git 仓库的本地沙箱任务**、以及 **向正式项目转化**」这一核心命题，本节对标调研 5 个业界代表性产品，结合本地仓库现行基线建立可追溯证据账本（采集日期：`2026-12-14`）：

| 编号 | 对标产品 | 证据来源与采集途径 | 核心事实摘录（[已实证]） | 结论状态 |
| :--- | :--- | :--- | :--- | :--- |
| **E1** | **OpenAI Codex Desktop App** | OpenAI 官方文档 & GitHub Issues 公开讨论（Web 检索核验） | 1. 左侧栏以 **Projects**（绑定本地目录/Git 仓）聚合并行 **Threads**，并在需要隔离改码时自动拉起 **Git Worktree**（`$CODEX_HOME/worktrees/`）；<br>2. 允许不选任何项目直接开启 **Projectless Thread**，系统自动为其分配带日期的临时隔离目录（如 `~/Documents/Codex/...`）；<br>3. 痛点实证：临时线程后期归入正式项目缺少一键迁移机制，用户需手动把临时目录文件搬运到项目目录并用 `@` 重新引用。 | `[已实证]` |
| **E2** | **ChatGPT（Projects vs Regular Chats）** | OpenAI Help Center 官方说明（Web 检索核验） | 1. **Regular Chats（常规对话）** 与 **Projects（项目文件夹）** 共存：常规对话零门槛随时发起；<br>2. 支持双向流转：可通过聊天菜单 `••• → Move to project` 或侧栏拖拽把散落对话迁入项目（迁入后即刻继承项目自定义指令与知识文件），也可通过 `Remove from project` 移出；<br>3. 例外限制清晰：Custom GPT 与临时隐私对话禁止迁入。 | `[已实证]` |
| **E3** | **Claude Desktop（Standalone Chats / Projects / Cowork + Artifacts）** | Anthropic Help Center 官方文档（Web 检索核验） | 1. 区分 **Standalone Chat**（单次/无项目对话）与 **Project**（持久规则与知识库容器），顶部下拉/菜单支持 `Add to project`；<br>2. **Claude Cowork** 彻底打破 Git 仓库强绑定：允许用户面向普通本地文件夹或无仓库沙箱运行多步后台任务、批处理文件、生成设计/研究/表格交付物；<br>3. **Artifacts** 在对话右侧并排停靠渲染独立可预览/导出产物（代码、文档、交互原型）。 | `[已实证]` |
| **E4** | **Cursor Cloud / Background Agents** | Cursor 官方变更日志与产品文档（Web 检索核验） | 1. 仓库选择器提供一等选项 **“Start from scratch（从零开始）”**：无需预先绑定已有 GitHub/GitLab 仓库即可在隔离沙箱启动 Agent，待原型成型后一键初始化 Origin 仓库固化为正式项目；<br>2. 支持 **Multi-Repo Workspaces**：单次调度可跨多个关联仓库协同，但各自仍保持独立仓库与 PR 边界。 | `[已实证]` |
| **E5** | **Linear（Unscoped Issues vs Project Scope）** | Linear 官方文档与工程实践指南（Web 检索核验） | 1. 明确隔离 **Team Backlog / Triage（无项目散落工单）** 与 **Linear Projects（有目标、里程碑与进度条的正式项目）**；<br>2. 短期、探索性、杂项任务留在无项目工单，避免过早建项目污染进度视图；当问题域扩大为多步协作主题时，才正式 **Promote（升格）** 为 Project 并沉淀 **Project Doc**。 | `[已实证]` |
| **E6** | **GameStudio 现行基线与约束** | 本仓库源码与规范文档（`docs/_ledger/CONSTRAINTS.md`、`docs/design/studio-universal-dispatcher-and-global-board-architecture.md`、`packages/protocol/src/studio-global-dispatch.ts:11`） | 1. 确立极简三栏（`252px` 左树 + 纯净主画布 + `340..680px` 右停靠检查栏）与极简页脚硬约束；<br>2. 明确锁定禁止往 `projects` 表写入伪项目记录（`STUDIO_GLOBAL_SCOPE_ID = "__studio_global__"`）；<br>3. 已具备 `createCraftProject` / `quickSetupProject` 完整建项服务，以及 `ExecutionInspectorDrawer` 右栏三态架构。 | `[已实证]` |

### 2.2 横向机制对比与「采纳 / 适配 / 摒弃」取舍矩阵

| 维度 | 业界主流模式（E1–E5） | GameStudio 方案选择（Adopt / Adapt / Reject） | 适配本项目布局与理念的取舍理由 |
| :--- | :--- | :--- | :--- |
| **1. 无项目容器形态** | Codex：隐式日期目录（难找回）；ChatGPT/Claude：扁平百条长历史列表 | **Adapt（适配）**：在「工作室通用」区设立结构化 **「通用工作区（General Workspace）」**（可折叠多条通用会话 + 通用任务与产物） | GameStudio 左侧栏固定 `252px` 且强调项目工程秩序，直接堆几十条扁平历史对话会挤爆「我的游戏」折叠树（`Reject` ChatGPT 扁平全量列表）；隐式日期文件夹难以追溯报告与产物（`Reject` Codex 隐式临时目录）。可折叠的「通用工作区」既提供零门槛多会话沙箱，又保持左树极简可控。 |
| **2. 全局调度 vs 多会话分工** | ChatGPT/Claude：每个无项目对话都是独立通用助手，缺乏统一跨项目总管 | **Adopt + Adapt**：保留 **「通用调度」** 作为工作室总指挥台，新增 **「通用工作区」** 承载独立无项目长会话 | 制作人既需要一个「总调度口」统筹跨项目派单、建项目、查全盘状态（通用调度），又需要把不同主题的立项前调研、通用工具研发隔离在不同线程以免上下文串台（通用工作区）。两者正交互补、职责不混。 |
| **3. 仓库强绑定解除** | Claude Cowork / Cursor Start from scratch：免 Git 仓库、普通目录沙箱直跑 | **Adopt（采纳）**：通用工作区默认采用 **`general_sandbox` 无 Git 沙箱模式**，不拉 Worktree、不走合并队列 | 市场调研、GDD 构思、美术风格试验、通用小工具根本不需要 `.git` 历史或三级合入漏斗；直接复用 WorkerSlots 与 `task_reports`，完结即直接交付产物，彻底根除 `Project not found` 与非 Git 降级噪声。 |
| **4. 资产升格（Promote）** | ChatGPT `Move to project`；Cursor 从零沙箱转 Origin 仓；Linear 散单升格 Project | **Adopt + Adapt**：提供 **「一键升格为正式项目（Promote）」** 与 **「转交已有项目（Handoff）」**（替代无边界双向拖来拖去） | ChatGPT 允许任意对话随时拖进拖出项目，但在多 CLI + Git Worktree 工程体系下，把已运行的代码工单“移出项目”会破坏分支与报告溯源。因此采取 **「单向结构化升格 + 显式产物转交」**（`Reject` 任意拖拽反迁）：从通用工作区孵化成熟后，一键初始化为正式项目并继承文档/产物，或把产物转交已有项目。 |
| **5. 创建项目的触发方式** | Cursor 弹窗选择 + Start from scratch；Claude 侧栏表单 | **Adapt（适配）**：保留 `+` 模态窗建项能力，同时在通用调度新增 **`global_coord_create_project` 对话式建项 + 确认卡** | 制作人在对话流里往往一句话提出“建个新游戏试试”，切出对话找 `+` 按钮会打断心流；但直接静默创建磁盘目录又有误建风险。采用 **「对话发起 + 紧凑确认卡拍板（信息全且配置允许时可直接建项）」**，无缝复用现有 `createCraftProject` / `quickSetupProject` 引擎。 |
| **6. 产物展示与检视** | Claude Artifacts 右侧并排窗口 | **Adopt（采纳）**：100% 复用 **`ExecutionInspectorDrawer`（`340..680px` 流内并排停靠）** 展示通用任务报告与产物预览 | 严守 `CONSTRAINTS.md §1` 禁止浮层遮挡铁律，零新增冗余视图组件。 |

---

## 3. 三层工作空间模型与「通用工作区」产品设计

### 3.1 工作室三层域模型与职责边界（Core Boundary）

引入「通用工作区」后，GameStudio 清晰划分为 **三层正交工作域**，彼此唯一事实源明确、互不复制污染 `[locked]`：

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ 层级一：工作室调度域（Studio Control Plane）                            │
│   ├── 项目总览（全局态势 + 跨项目 & 通用工作区活跃看板）                 │
│   ├── 通用调度（Studio Universal Dispatcher —— 全工作室唯一总指挥台）     │
│   ├── 待我拍板（全局聚合审批：项目决策 / 合入冲突 / 通用区确认 / 建项确认）│
│   └── 通用能力库（scope = studio 共享技能包）                            │
├─────────────────────────────────────────────────────────────────────────┤
│ 层级二：通用工作区（General Workspace —— 无项目、免仓库的多会话沙箱域）   │
│   ├── 通用会话 #1..N（各自独立对话流 + 独立沙箱目录 + 后台 Worker 派发） │
│   ├── 任务与产物（通用任务执行状态、五维报告、Markdown/HTML/文档产物集）    │
│   └── 可选只读引用：允许 @项目名 只读参考已有项目账本/Wiki，禁止写其代码仓   │
├─────────────────────────────────────────────────────────────────────────┤
│ 层级三：具体项目域（Project Workspace —— 强工程约束的单项目研发容器）    │
│   └── 我的游戏（每个项目独立：总控对话 / 任务看板 / 任务报告 / Wiki /     │
│                 项目能力 / 预览；强绑定本地目录或 Git Worktree & Merge） │
└─────────────────────────────────────────────────────────────────────────┘
```

#### 三层能力与边界对比矩阵

| 维度 | 通用调度（Studio Universal Dispatcher） | 通用工作区（General Workspace） | 具体项目（Project Workspace） |
| :--- | :--- | :--- | :--- |
| **产品心智** | 工作室「总前台 / 调度台」 | 无项目归属的「孵化器 / 通用沙箱 / 多主题工作台」 | 独立游戏的「正式研发工程基地」 |
| **线程/会话数量** | 全局唯一一条总控指挥线（避免全局命令分散） | **支持多条独立主题的「通用会话」**（可新建/重命名/归档/删除） | 每个项目独立一条「总控对话」+ 多工单并发 |
| **是否绑定 `projects` 表** | 否（`__studio_global__`） | **否**（独立 `general_workspace_sessions`，绝不写入伪项目） | **是**（强关联 `projects.id` 与本地目录/仓库） |
| **代码仓库与 Git 依赖** | 不可直接运行代码或读写源码（严格沙箱） | **免 Git / 免仓库**：每条会话配独立轻沙箱文件夹，支持文档、原型 HTML、脚本、调研 | 强工程管理：支持 Git Worktree 隔离、三级合入漏斗（L0/L1/L2）与 Gate 门禁 |
| **可执行的动作边界** | 跨项目派单、向通用工作区派单、**对话式创建/导入/启停项目**、跨项目状态聚合、消歧提问 | 在通用会话内持续讨论、**直接向通用沙箱派出后台 Worker**、生成任务报告与产物、**`@只读引用`已有项目对比分析**、**一键升格为正式项目** | 围绕该游戏 GDD/代码/资产持续研发、修改源码、跑项目 Gate、合并提交、实时试玩预览 |
| **对已有项目代码写权限** | 只能通过 `global_coord_route` 向目标项目发正式工单（受 RBAC 控制） | **物理禁止修改任何具体项目代码仓**（仅可只读读取被显式 `@` 引用项目的账本/Wiki；如需改码必须转为项目工单或转交） | 允许在项目 Worktree / 串行锁下修改该项目源码与资产 |
| **右侧停靠检查栏内容** | 聚焦当前选中跨项目/通用胶囊工单的报告、协作、执行流；空选时看全局实时队列 | 展示当前通用会话派出的任务报告、协作轨迹、Worker 实时流、以及 **产物文件预览（MD/HTML/图片）** | 展示本项目任务报告、Git Diff、协作轨迹、Worker 实时流 |

### 3.2 通用调度「四分流」意图路由决策树

彻底解决「未指定项目就报错 / 逼着用户选项目」的关键，是把通用总控从「二选一（选某项目 vs 反问选哪个项目）」升级为 **「四分流」确定性路由**：

```mermaid
flowchart TD
    In["制作人在「通用调度」发送指令"] --> CheckFast{"命中确定性 Fast Path?\n(/status /general /new-project /stop /retry)"}
    CheckFast -- "命中" --> FastExec["<1ms 零 LLM 确定性执行并回复"]
    CheckFast -- "未命中" --> Analyze["通用总控语义 + @锚点分析"]

    Analyze --> Branch1{"1. 显式 @项目 或 语义100%指向某已有项目?"}
    Branch1 -- "是" --> TargetProj["targetScope = 'project'\n直派目标项目 scheduling_tickets"]

    Analyze --> Branch2{"2. 明确要求创建/立项/导入新游戏项目?"}
    Branch2 -- "是" --> CreateProj["调用 global_coord_create_project\n(缺参/导入外部路径弹创建确认卡)"]

    Analyze --> Branch3{"3. 明确为无项目/跨项目调研/通用工具/立项前探索\n(含 0 项目工作室冷启动或明确选择了 @通用工作区)?"}
    Branch3 -- "是" --> TargetGW["targetScope = 'general_workspace'\n直接派发通用工作区后台工单 (零报错!)"]

    Analyze --> Branch4{"4. 疑似修改现有某项目代码/资产\n但目标项目不明确（多项目歧义）?"}
    Branch4 -- "是" --> Disambig["调用 global_coord_ask_user(project_disambiguation)\n候选项目列表 + 兜底选项:\n• 「放入通用工作区（不绑定项目）」\n• 「＋ 新建项目承接」"]
```

**路由防误改与零死胡同铁律 `[locked]`**：
1. **默认不逼选**：当指令明显是「市场/竞品调研、行业趋势、跨多项目对比汇报、通用工具脚本、独立想法头脑风暴」且未 `@` 具体项目时，总控**不得**报错或弹项目消歧卡卡住用户，直接以 `targetScope: "general_workspace"` 派单执行（若工作室有 0 个项目，同样走此分支）。
2. **歧义卡必带双兜底**：当指令确实像在改某个已有游戏（如*“把战斗结算卡顿修一下”*）但未指定哪个项目时，总控必须弹 `project_disambiguation` 确认卡，且后端强保证选项列表末尾**自动附带两项标准出口**：
   - `放入通用工作区（不绑定具体项目）`
   - `新建项目来承接此需求`
   确保制作人在任何场景下都不会遇到「必须强行绑进一个错项目」的死胡同。

### 3.3 「通用工作区」核心产品设计与生命周期流转

#### 1. 多会话隔离（General Sessions）
- 与「通用调度」单一总指挥台不同，「通用工作区」允许制作人按主题开设多条独立会话（例如：`2026 肉鸽赛道调研`、`跨端音频管线规范草稿`、`独立原型创意孵化`），彻底解决单一条全局流里多个不相干长任务上下文污染的问题。
- **默认归属会话规则 `[assumption: GW-D3]`**：
  - 当制作人在「通用调度」直接派发无项目任务且未指定 `generalSessionId` 时，系统自动归入一个按日/主题可复用的通用会话（或为复杂独立任务自动创建一条带标题的通用会话并生成直达胶囊），制作人点击胶囊的「打开会话」即可进入该独立线程继续深聊迭代，而不会污染后续新的通用调度指令。
  - 制作人也可以直接在左侧栏「通用工作区 → `+`」直接打开一条全新通用会话，绕过通用调度直接与通用工作区专属总控（General Coordinator）对话并派发通用 Worker。

#### 2. 只读跨项目上下文引用（`@只读引用`）
- 在通用工作区会话的输入舱键入 `@`，支持引用已有游戏项目的**只读上下文**（项目 `CONSTRAINTS.md`、`STATE_DIGEST.md`、Wiki 目录索引）。
- 典型高价值场景：制作人在通用会话中 `@Match3 @TowerDefense` 让调研 Worker 对比两款现有项目的留存/数值文档，输出一份共性设计总结，**物理上零修改两项目代码仓与 Worktree**。

#### 3. 「通用任务与产物」聚合视图
- 通用工作区内置专属的「任务与产物」子视图（轻量列表+分组卡片，复用 `gs-card` 与 `gs-editorial-card`）：
  - **通用任务列表**：展示所有 `workspace_scope = 'general'` 的 Worker 工单状态（排队/执行中/待确认/已完成/失败），支持停止、重试、查看右侧停靠栏执行流与五维任务报告；
  - **产物交付物架（Deliverables Shelf）**：扫描该通用会话沙箱目录（`<STUDIO_DATA_DIR>/general-workspace/sessions/<sessionId>/outputs/`）产出的报告 Markdown、交互式 HTML 决策室、原型网页、图片或配置导出文件，点击直接在**右侧非遮挡停靠检查栏**内嵌渲染预览或下载。

#### 4. 资产流转闭环：升格为项目（Promote）与转交项目（Handoff）
参照 ChatGPT `Move to project`、Linear `Promote to Project` 与 Cursor `Start from scratch → Origin` 的最佳实践，提供两条受控且无损的出口：

1. **一键升格为正式项目（`Promote to Project`）**：
   - **触发入口**：通用会话顶栏「升格为项目」按钮、通用进度/成果卡底部「升格为项目」按钮、或通用调度对话中下达*“把这个调研会话转成正式项目”*。
   - **确认弹窗/确认卡**：预填项目名称（取自会话标题）、引擎类型（`Web / Unity / Godot / Unreal / Custom`）、初始化方式（全新工作区 / 关联本地目录）以及**勾选要迁入新项目 `docs/design/` 或工作目录的产物文件与任务报告**。
   - **执行结果**：创建正式 `projects` 记录 → 在选定路径或 `<STUDIO_DATA_DIR>/games/<slug>` 初始化工程与三账本（`CONSTRAINTS.md` / `REPO_MAP.md` / `STATE_DIGEST.md`）→ 复制所选产物文件 → 在新项目「总控对话」首条插入一条干净的上下文继承摘要卡（含原通用会话只读回溯链接）→ 原通用会话标记 `promotedProjectId`（转为带项目跳板的只读归档或保留历史参考，由 `GW-D4` 决定）。
2. **转交至已有项目（`Handoff to Project`）**：
   - 制作人可将通用工作区的某份调研结论/产物选中「转交至项目」，选择目标项目并附带一句交接说明，服务端将其拷贝至目标项目 `docs/inbox/` 或附加为项目工单上下文，向目标项目总控发起一条新消息或工单。

---

## 4. 通用调度能力扩展与 Superintend 角色边界合规

### 4.1 通用调度 7 大能力扩展矩阵

| 能力域 | 现状缺口 | 扩展后能力描述 | 对应 MCP 工具 / Fast Path | 权限与安全门禁 |
| :--- | :--- | :--- | :--- | :--- |
| **1. 无项目直派** | 缺 `projectId` 必报错 | 支持向通用工作区派发调研、文档、创意孵化、跨项目分析、通用工具脚本等无项目后台工单 | `global_coord_route(accept, targetScope='general_workspace', generalSessionId?)` | 需 `discuss` 全局权限；Worker 仅能在通用沙箱目录读写 |
| **2. 对话式创建与导入项目** | 完全无建项能力 | 支持通过自然语言创建空白/Web 创意原型项目（复用 `createCraftProject`）或导入本地已有工程（复用 `quickSetupProject`） | `global_coord_create_project` + `/new-project <名称>` | 强校验 `project_manage` 权限；缺关键信息或导入本地路径时必弹「项目创建确认卡」 |
| **3. 通用会话编排** | 无多会话概念 | 查询现有通用会话列表、在调度时新建独立通用会话或把追单并入已有通用会话 | `global_coord_list_general_sessions`、`global_coord_create_general_session` | 仅操作当前用户可见的通用会话 |
| **4. 跨项目成果升格与转交** | 无升格链路 | 通过通用调度指令把某通用会话/产物升格为正式项目或转交已有项目 | `global_coord_promote_to_project` | **必须弹出确认卡**由制作人点击确认后方可执行文件迁移与建项 |
| **5. 非破坏性项目生命周期治理** | 无法暂停/恢复/归档项目 | 允许在通用调度一句话暂停低优项目、恢复活跃或归档收尾项目（`active ↔ paused / archived`） | `global_coord_update_project_status` | 需 `project_manage`；**严禁通过对话直接删除项目或抹除磁盘文件** |
| **6. 工作室态势与额度自检** | 只能查项目与工单列表 | 查询全工作室并发槽位占用、ACP CLI 在线状态、订阅额度池冷却状况、以及全局共享能力包清单 | `global_coord_get_studio_health`、`global_coord_list_capabilities` | 只读元数据聚合，零源码读取 |
| **7. 确定性极速指令扩展** | 仅 `/status` `/stop` `/retry` | 新增 `/general <诉求>`（零 LLM 延迟直派通用工作区）、`/new-project <名称>`（直呼建项引导或确认卡），`/status` 同步展示通用工作区工单 | `tryDeterministicGlobalFastRoute` | `<1ms` 零 Token 消耗，权限与目标校验同源 |

### 4.2 新增与增强 MCP 工具详细契约（`GLOBAL_COORDINATOR_TOOLS` v2）

在保留既有 7 个工具向后兼容的基础上，升级/新增以下工具定义：

1. **`global_coord_route`（增强）**：
   - `decisions[].kind = "accept"` 新增可选字段：
     - `targetScope?: "project" | "general_workspace"`（默认 `"project"`，保证老调用方 100% 兼容）；
     - `projectId?: string`（当 `targetScope === "project"` 时**必填**；当 `targetScope === "general_workspace"` 时**禁止绑定项目写仓**，可不传）；
     - `generalSessionId?: string`（`targetScope === "general_workspace"` 时可选，指定归属哪条通用会话；省略则自动新建或复用默认通用会话）；
     - `referenceProjectIds?: string[]`（`targetScope === "general_workspace"` 时可选，声明该无项目任务需只读参考的项目列表）。
   - **修复幻觉铁律**：仅当 `acceptedDecisions.length > 0` 时才发射 `replyText`；若 `acceptedDecisions.length === 0`，工具抛出带逐条 `refusedReason` 的错误响应，严禁向制作人发送虚假成功回复。
2. **`global_coord_create_project`（新增）**：
   - 入参：`{ mode: "idea" | "blank" | "import_local", name?: string, idea?: string, engineType?: ProjectEngineType, genre?: StarterGameGenre, artStyle?: string, localPath?: string, autoStart?: boolean, confirmedByCard?: boolean }`。
   - **安全与体验双态行为**：
     - 当 `mode === "import_local"`（涉及本地磁盘路径绑定与标准化扫描），或缺少 `name` / `engineType` 时，**强制生成一张「项目创建确认卡（`decisionKind: "create_project_confirm"`）」**，展示解析后的名称、引擎、目录路径与标准化选项，制作人点击「确认创建」后触发真实建项；
     - 当制作人已明确完整参数（如*“创建一个名为星尘塔防的 Web 塔防项目并启动立项”*）且未涉及本地敏感路径覆盖时（受 `GW-D2` 策略控制，默认推荐始终走轻量确认卡以防误建，也可由制作人在确认卡一键拍板），确认后立即创建项目、写入「项目创建成功卡（`project_created_card`）」含 `进入项目 ↗` 与 `立即向该项目派单` 快捷按钮。
3. **`global_coord_list_general_sessions` / `global_coord_create_general_session`（新增）**：
   - 只读列出当前用户近期通用会话（`id / title / status / activeTicketCount / deliverablesCount / updatedAt`）；或创建指定标题的新通用会话并返回 `sessionId`。
4. **`global_coord_promote_to_project`（新增）**：
   - 入参：`{ generalSessionId, projectName, engineType, artifactPaths?, autoStart? }`。始终创建一张「升格为正式项目确认卡」，由制作人核对拟迁移文件后点选确认执行。
5. **`global_coord_update_project_status`（新增）**：
   - 入参：`{ projectId, status: "active" | "paused" | "archived", reason? }`。仅修改项目生命周期状态，不删文件、不改源码。
6. **`global_coord_get_studio_health` & `global_coord_list_capabilities`（新增只读工具）**：
   - 分别返回 `{ workerSlots: { used, max, queued }, onlineProviders, quotaCooldowns, pendingDecisionsCount }` 与 `scope = "studio"` 共享能力包列表（`id / slug / name / description`）。

### 4.3 严守 Superintend 角色边界证明（对齐 `CONSTRAINTS.md §5`）

本规范的所有扩展能力 **100% 遵守** [coordinator-role-boundary.md](../tech/coordinator-role-boundary.md) 与 `auditCoordinatorBoundary` 六通道结构性校验 `[locked]`：
1. **「管理动作」≠「技术方案」**：调用 `global_coord_create_project` 创建项目、`global_coord_create_general_session` 开设通用会话、或向通用工作区派发调研工单，均属于**调度与生命周期管理动作**，而非由总控自行编写技术架构或代码方案；
2. **文案通道全量受审计**：`global_coord_route(mandate/attach/replyText)`、`global_coord_ask_user`、`global_coord_reply`、`global_coord_note` 以及 `global_coord_create_project` 附带的 `idea` 摘要与确认卡文本，全部继续经过 `auditCoordinatorBoundary` 检查（支持制作人原话引用豁免）；新项目启动后，具体技术方案与架构设计仍 100% 授权下游 Worker 在工单内自主完成；
3. **沙箱物理权限不变**：通用总控 `__studio_global__` 与通用工作区总控仍然 **禁止读取源码文件、禁止执行 Shell、禁止调用 Subagent**。

---

## 5. Web 桌面端与移动端 UI / 交互设计规范

> **硬约束基线 `[locked]`**：严格复用 `apps/web/src/index.css` 的 `--gs-*` 变量与 `apps/web/src/lib/palettes.ts` 的 6 套调色板；保持桌面左树默认 `252px`（`200..420px` 可调）、中间纯净画布（禁止在会话流顶部堆叠冗余 Tab）、右侧流内并排停靠检查栏 `340..680px`（禁止浮层遮挡）、左下角极简页脚（仅头像触发器 + 单色 CD 冷却圆盘额度指示器）；遵守克制状态信号与 `gs-badge-neutral` 默认中性标签铁律（零 `.gs-badge-info`）。

### 5.1 桌面端三栏信息架构升级（`1360×860` / `1080×800`）

#### 1. 左侧 `252px` 导航栏（`AppShell.tsx`）结构演进

在「工作室通用」区纳入可折叠的 **`◈ 通用工作区`**，与「我的游戏」严格平行隔离，保持总高度克制且绝不向「我的游戏」插入伪项目 `[target]`：

```text
┌──────────────────────────────┐  ← lg:w-[252px]（200..420px 可调）
│ [🎮] GameStudio   ● ACP就绪  │
├──────────────────────────────┤
│ 工作室通用                    │  ← sidebar-global-section
│ ┌──────────────────────────┐ │
│ │ ▦  项目总览              │ │  ← 全局态势 + 通用/跨项目任务看板
│ │ ✦  通用调度           ●  │ │  ← 全工作室总指挥台（仅运行中显绿点）
│ │ ▸ ◈ 通用工作区        +  │ │  ← [新增] 可折叠无项目工作区，右上带快捷 +
│ │    │ 💬 2026肉鸽赛道调研 │ │     · 展开展示最近活跃通用会话（最多5条）
│ │    │ 💬 跨项目音频规范 ● │ │     · 运行中显示克制绿点，待拍板显琥珀点
│ │    │ ▤  任务与产物       │ │     · 通用任务列表 + 五维报告 + 交付物架
│ │ ⚡ 待我拍板           2  │ │  ← 聚合项目/建项/通用工作区全部待确认卡
│ │ ⊞  通用能力库            │ │  ← scope=studio 共享能力包
│ └──────────────────────────┘ │
│ ──────────────────────────── │  ← gs-sidebar-divider
│ 我的游戏 (3)          ↻  +   │  ← 纯净正式项目列表（零伪项目污染）
│ ▾ ● Match3            1 进行 │
│    │ 💬 总控对话 / ▤ 任务看板 / 📄 任务报告 / 📖 Wiki / 🎚 项目能力 / 🎮 预览
│ ▸ ● TowerDefense             │
│ ▸ ● GameStudio               │
├──────────────────────────────┤
│ [头像] 制作人  @admin  [CD盘]│  ← [locked] 极简页脚（零设置/主题/登出平铺）
└──────────────────────────────┘
```

- **默认展开与计数克制原则 `[target]`**：
  - `通用工作区` 默认仅在存在活跃通用会话或制作人手动展开时展开，平时可一键折叠成单行 `▸ ◈ 通用工作区`，保证下方「我的游戏」首屏可视行数不缩水；
  - 超过 5 条通用会话时，底部展示 `全部通用会话 (N)` 折叠行或内置轻量筛选，避免左树无限拉长；
  - 所有项目子树行与通用工作区条目共享一致的 `gs-sidebar-leaf` 样式与 `data-active="true"` 左侧极细指示线。

#### 2. 通用调度界面升级（`StudioGlobalDispatcherChatView`）

1. **分组 `@` 锚定浮层（点击输入舱 `@` 或键入 `@` 呼出）**：
   - **分组 A · 无项目 / 动作区（置顶）**：
     - `◈ @通用工作区（不绑定具体项目）` —— 显式锚定为通用工作区任务（可进一步在子菜单或自动创建独立通用会话）；
     - `＋ 创建新游戏项目…` —— 直接打开项目创建引导或向输入舱填入创建指令引导；
   - **分组 B · 我的游戏项目（`我的游戏`）**：
     - 列出权限内正式游戏项目（支持拼音/名称/slug 模糊搜索与多选）。
   - **互斥规则**：当选中 `@通用工作区` 时，自动与项目多选互斥切换（或明示以通用会话为主、项目仅作只读引用），避免概念混淆。
2. **空白态 2×2 启动卡升级**：
   - 保留现有布局格调，即使 `projects.length === 0` 也完整渲染 4 张高价值启动卡：
     1. `无项目调研与孵化` → 预填 `@通用工作区` 或调研指令模板；
     2. `新建游戏项目` → 一句话发起建项确认卡；
     3. `全工作室进度巡检` → `/status`；
     4. `跨项目并行调度` → `@多项目` 协同模板。
3. **新增与升级的消息卡片（全量复用 `.gs-editorial-card` 与 `gs-badge-neutral`）**：
   - **项目创建确认卡（`decisionKind: "create_project_confirm"`）**：卡片头部显示中性标签 `新建项目确认`，正文紧凑展示「项目名称 / 引擎类型 / 游戏品类 / 磁盘位置 / 是否立即启动研究」摘要，底部由 `DecisionCardReplyControls` 提供 `[确认创建并启动]` / `[调整参数（自由文本修改）]` / `[先在通用工作区调研]` 三个清晰选项。
   - **项目创建成功卡（`kind: "project_created_card"`）**：使用 `.gs-editorial-card gs-editorial-card-success`，展示已创建的项目名称、slug、目录路径，并提供按钮 `[进入项目 ↗]` 与 `[向该项目派单]`。
   - **通用工作区进度/成果胶囊**：当工单归属通用工作区时，胶囊行左侧显示中性徽章 `[通用工作区]`（`gs-badge gs-badge-neutral`，绝不用蓝色），右侧动作从硬编码的 `进项目 ↗` 升级为 **`[打开会话]`**（进入所属通用会话）与 **`[升格项目]`**（当成果就绪时可用）。
   - **歧义消歧确认卡增强**：当总控反问「要派给哪个项目？」时，候选项目选项之后固定附带 `放入通用工作区（不绑定具体项目）` 与 `＋ 新建项目承接`。

#### 3. 通用工作区界面（`GeneralWorkspaceChatView` & `GeneralWorkspaceBoardView`）

- **通用会话画布（`GeneralWorkspaceChatView`）**：
  - **严格纯净画布 `[locked]`**：顶栏仅显示 `工作室通用 > 通用工作区 > <会话标题>` + `[升格为项目]` 轻幽灵按钮 + `[右侧检查栏 ⌘.]`；会话上方**不堆叠任何 Tab 栏**；
  - 底部采用统一悬浮圆角 `.gs-composer`（`max-w-[760px] rounded-[20px]`），工具栏仅保留 `@只读引用项目`、图片上传与发送按钮，空闲态零技术文本；
  - 支持在会话流内直接渲染：通用进度胶囊、决策卡、以及带有 `[预览产物]` 按钮的成果交付卡。
- **通用任务与产物页（`GeneralWorkspaceBoardView`）**：
  - 顶部单行控制条（标题 `通用任务与产物` + 自然语言态势句如 `2 项通用任务推进中 · 4 份产物` + 状态轻筛选 `全部 / 进行中 / 已完成` + 右上 `+ 新建通用会话`）；
  - 上区或左主列：按所属通用会话分组的活跃/近期任务行，点击即打开右侧 `420px` 非遮挡停靠检查栏；
  - 下区：产物文件架（展示报告摘要、Markdown、交互式 HTML 原型、图片），点击即在右侧停靠检查栏或标准预览区加载查看，支持一键「升格为正式项目」或「转交已有项目」。

#### 4. 右侧非遮挡停靠检查栏（`ExecutionInspectorDrawer`）适配

- 当聚焦通用工作区工单（`executionDrawerScope === "general_workspace"`）时：
  - **上下文头**：显示 `◈ 通用工作区 · <会话标题>`（替代具体项目名），右侧按钮替换为 **`打开会话`** 与 **`升格为项目`**（不再强制找 `projects[0]`）；
  - **3 分段复用**：保留 **`[报告] [协作] [执行]`**，如果工单携带交付产物文件（如 `decision-room.html` / `research.md`），在 `报告` 或内嵌折叠区提供「产物预览」视图，全程保持 `340..680px` 流内并排挤压主区，零遮挡。

#### 5. 项目总览（`StudioGlobalBoardView`）联动规则

- **上部「项目态势网格」**：保持**仅展示真实正式游戏项目**（`projects` 表），绝不把「通用工作区」混充成游戏项目卡片 `[locked]`；
- **下部「通用任务看板」**：
  - 默认 `按项目泳道` 模式下，当通用工作区存在活跃、待确认或今日完成任务时，在顶部或底部渲染一条独立折叠泳道 **`◈ 通用工作区（不绑定具体项目）`**（无任务时**零值静默隐藏**，不占位）；
  - `跨项目看板` 四态列中，通用工作区工单卡片首行展示中性标签 `通用工作区`，点击即可在右栏检视或跳入对应通用会话。

### 5.2 移动端信息架构与交互适配（`390×844` / Capacitor App 壳）

严格维持 `apps/web/src/lib/mobile-navigation.ts` 的 **5-Tab 黄金拇指导航**，**绝不新增第 6 个底部 Tab** `[locked]`：

1. **顶部工作域抽屉（`MobileProjectSheet.tsx`）升级**：
   - 顶部「工作室通用」快捷区块从 2 列按钮（`项目总览` / `通用调度`）升级为 **3 项紧凑入口 + 快捷建会话**：
     - `项目总览`（全局态势）
     - `通用调度`（全局指挥台）
     - `通用工作区`（展示活跃数/直达当前通用会话，右上角带 `+` 直接开启新通用会话）
   - 下方「当前工作域快捷入口」：当处于 `general_workspace` 域时，展示最近通用会话快捷切换芯片与「任务与产物」入口；当处于 `project` 域时，保持原有的「试玩预览 / 任务报告 / 项目能力」。
   - 底部「我的游戏项目」列表依然只列真实游戏项目与「新建游戏」动作。
2. **三工作域下的底部 5-Tab 固定语义映射表**：

| 底部 Tab 槽位 | 单项目域（`project`） | 工作室全局域（`studio`） | 通用工作区域（`general_workspace`） |
| :--- | :--- | :--- | :--- |
| **Tab 1 · 对话** | 当前项目「总控对话」 | **通用调度** | 当前 **通用会话**（右上/抽屉可切换会话） |
| **Tab 2 · 看板** | 当前项目「任务看板」 | **项目总览** | 通用工作区 **任务与产物** |
| **Tab 3 · Wiki** | 当前项目「Wiki」 | **通用能力库** | **通用能力库**（或会话产物文档视图） |
| **Tab 4 · 拍板** | **待我拍板**（跨工作域聚合） | **待我拍板**（跨工作域聚合） | **待我拍板**（跨工作域聚合） |
| **Tab 5 · 设置** | **设置中心**（5 分类） | **设置中心**（5 分类） | **设置中心**（5 分类） |

3. **顶栏上下文与返回栈（`MobileAppHeader` & `resolveMobileBackAction`）**：
   - 处于通用工作区时，顶栏显示 `通用工作区 ▾` / 副行显示当前会话标题（如 `2026 肉鸽赛道调研 · 在线`），右侧保留 Inspector 检查抽屉按钮与单色额度圆盘触发器；
   - Android 系统返回键与左上角返回栈支持按「弹层/检查栏 → 通用工作区/单项目子视图 → 通用调度/项目总览」有序退栈。

---

## 6. 协议、数据库与后端架构演进蓝图（后续实现拆单指引）

### 6.1 数据库架构关键选型：方案 A vs 方案 B

| 对比维度 | **方案 A（推荐 `[target]`）：独立通用会话表 + 放宽运行表 `project_id` 可空配双向 `CHECK`** | **方案 B（否决）：向 `projects` 表插入 `__general__` 系统伪项目行** |
| :--- | :--- | :--- |
| **与既有约束一致性** | 100% 遵守 `studio-global-dispatch.ts:11` 铁律（禁止往 `projects` 写入保留作用域），不破坏 RBAC、项目计数、侧栏树、项目总览网格 | 严重违背既有架构约束，所有调用 `listProjects()`、`filterVisibleByProject`、`projects.length` 的 30+ 处代码全部需要打补丁过滤伪项目 |
| **外键与数据完整性** | 新增 `general_workspace_sessions` 等 3 张独立表；在迁移 `024` 重建/扩展 6 张运行表，增加 `workspace_scope TEXT NOT NULL DEFAULT 'project' CHECK (workspace_scope IN ('project', 'general'))` + `general_session_id TEXT REFERENCES general_workspace_sessions(id) ON DELETE CASCADE` + 表级互斥约束 `CHECK ((workspace_scope = 'project' AND project_id IS NOT NULL) OR (workspace_scope = 'general' AND project_id IS NULL AND general_session_id IS NOT NULL))` | 强行依赖 `projects.id` 假行，一旦误删假行将级联摧毁全部通用任务与报告，且 Git/Worktree 路径探测逻辑极易误判 |
| **升格与历史迁移** | 通用会话保持独立溯源，`promoted_project_id` 明确记录孵化出的新项目 ID，零破坏现有单项目老数据 | 无法优雅表达多条独立通用会话、各自独立沙箱文件夹与一对多升格关系 |

### 6.2 SQLite 迁移 `024_general_workspace_and_dispatcher_v2.sql` Schema 草案

```sql
-- 1. 通用工作区会话主表（独立于 projects 表）
CREATE TABLE IF NOT EXISTS general_workspace_sessions (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'idle'
    CHECK (status IN ('idle', 'planning', 'working', 'needs_you', 'new_outcome', 'error', 'archived')),
  sandbox_rel_path TEXT NOT NULL,
  reference_project_ids_json TEXT NOT NULL DEFAULT '[]',
  active_goal TEXT NOT NULL DEFAULT '',
  latest_digest TEXT NOT NULL DEFAULT '',
  last_error TEXT,
  promoted_project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  archived_at INTEGER
);

-- 2. 通用工作区会话消息表 & 3. 附件表（与 dispatch_messages / studio_dispatch_attachments 同构）
CREATE TABLE IF NOT EXISTS general_workspace_messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES general_workspace_sessions(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'dispatcher', 'system')),
  kind TEXT NOT NULL DEFAULT 'text'
    CHECK (kind IN ('text', 'progress_capsule', 'decision_card', 'outcome_card', 'error')),
  content_md TEXT NOT NULL DEFAULT '',
  payload_json TEXT NOT NULL DEFAULT '{}',
  reference_project_ids_json TEXT NOT NULL DEFAULT '[]',
  linked_global_message_id TEXT,
  author_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'sent'
    CHECK (status IN ('sent', 'pending_decision', 'resolved', 'superseded')),
  decision_choice TEXT,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER
);

CREATE TABLE IF NOT EXISTS general_workspace_attachments (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES general_workspace_sessions(id) ON DELETE CASCADE,
  message_id TEXT REFERENCES general_workspace_messages(id) ON DELETE SET NULL,
  uploaded_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  storage_rel_path TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  is_image INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
```

- **既有 6 张运行表向后兼容迁移**：`scheduling_tickets`、`orca_worker_jobs`、`dispatch_execution_events`、`task_reports`、`worker_stream_entries`、`scheduling_interactions` 在重建迁移脚本中通过 `INSERT INTO ... SELECT` 无损迁移所有存量行（全部默认 `workspace_scope = 'project'`, `general_session_id = NULL`），并允许 `workspace_scope = 'general'` 时 `project_id IS NULL`。同时将 `scheduling_tickets.workspace_mode` 枚举扩展为 `('isolated_worktree', 'serial_shared', 'general_sandbox')`。

### 6.3 `@gamestudio/protocol` 与后端调度执行层演进要点

1. **协议层（`packages/protocol/src/studio-global-dispatch.ts` 等）**：
   - 新增 `WorkspaceScopeSchema = z.enum(["project", "general"])` 与 `GeneralWorkspaceSessionSchema`；
   - 扩展 `GlobalRouteDecisionItemSchema` 中 `accept` 分支：`targetScope: z.enum(["project", "general_workspace"]).default("project")`，`projectId: z.string().min(1).optional()`（`superRefine` 校验当 `targetScope === "project"` 时 `projectId` 必须非空；当 `targetScope === "general_workspace"` 时可省略 `projectId` 并可传 `generalSessionId` 与 `referenceProjectIds`）；
   - 扩展 `StudioGlobalBoardResponseSchema`：新增可选 `generalWorkspace: { activeCount, attentionCount, doneTodayCount, sessionCount }` 与允许 `StudioGlobalBoardTaskItem.projectId` 在 `workspaceScope === "general"` 时为 `null`（配 `generalSessionId` 与 `generalSessionTitle`）；
   - 新增 `ServerToWebEventSchema` 事件 `general_workspace.updated`。
2. **后端沙箱执行模型（`general_sandbox`）**：
   - **沙箱目录布局**：`<STUDIO_DATA_DIR>/general-workspace/sessions/<sessionId>/`（含 `workspace/` 工作目录、`outputs/` 交付产物目录与 `session-notes.md`）；
   - **跳过 Git Worktree 与合并队列**：当 `ticket.workspaceMode === "general_sandbox"`（或 `workspaceScope === "general"`）时，`handleLaunchAssignmentEffect` 不调用 `requireProjectById`，直接以该通用会话沙箱目录为 `workerCwd` 启动 Worker；Worker 调用 `worker_report(state='ready')` 后**直接进入已交付终态（`merged` / `done`）并落盘五维 `task_reports`**，无需执行 `git rebase`、`MergeQueueService` 或 Gate 门禁，也不占用任何具体项目的 `serialSharedLeases`；
   - **只读引用注入**：若通用任务声明了 `referenceProjectIds`，在 Worker 上下文拼装阶段仅注入目标项目 `CONSTRAINTS.md` / `STATE_DIGEST.md` / Wiki 路径只读摘要，严禁把目标项目仓库路径作为可写 `cwd`；
   - **跨 CLI 能力全复用**：完全复用 `WorkerSlots` 并发池、多 CLI 配额自动容灾（`QuotaCooldownRegistry`）、跨 CLI 协同总线（`worker_consult_peer` / `worker_request_review` / `worker_delegate_stage`）与 `worker_stream_entries` 实时流持久化。
3. **新增 HTTP API 路由组（均配 `@gamestudio/protocol` Zod 校验与 RBAC 鉴权）**：
   - `GET /api/workspace/general/sessions` · `POST /api/workspace/general/sessions` · `PATCH /api/workspace/general/sessions/:sessionId` · `DELETE /api/workspace/general/sessions/:sessionId`
   - `GET /api/workspace/general/sessions/:sessionId/messages` · `POST /api/workspace/general/sessions/:sessionId/messages` · `POST /api/workspace/general/sessions/:sessionId/decisions/:messageId/resolve`
   - `GET /api/workspace/general/board`（通用工作区任务与产物架聚合，支持 `status` / `sessionId`）
   - `GET /api/workspace/general/sessions/:sessionId/files/raw`（沿用 `nosniff` + `sandbox` CSP + `?sessionToken=` 鉴权安全头预览产物）
   - `POST /api/workspace/general/sessions/:sessionId/promote`（升格为正式项目）与 `POST /api/workspace/general/sessions/:sessionId/handoff`（转交已有项目）

---

## 7. 后续落地拆单建议与关键决策清单

### 7.1 建议拆单路线图（4 个可独立验证里程碑）

| 里程碑 | 建议工单主题 | 核心交付范围 | 关键 TDD / 实机验收点 |
| :--- | :--- | :--- | :--- |
| **M1** | **无项目报错止血与 `general_workspace` 执行闭环** | - 迁移 `024`（通用会话表 + 6 表 `project_id` 可空及 `workspace_scope`）<br>- 修复 `scheduling-mcp-gateway.ts` `acceptedDecisions.length === 0` 假回复幻觉<br>- `global_coord_route` 支持 `targetScope: "general_workspace"` + `general_sandbox` 执行器<br>- `GlobalBoardService` 支持通用任务聚合 | - 自动化集成测试复现 T1/T3/T4 全部转绿：0 项目工作室下发调研任务成功启动 Worker、落盘 `task_reports`、绝不报 `Project not found`、绝不假回复 |
| **M2** | **通用调度能力扩展（对话建项 + 生命周期治理）** | - 新增 `global_coord_create_project`、`global_coord_update_project_status`、`global_coord_get_studio_health`、`global_coord_list_capabilities`<br>- 扩充 Fast Path（`/general`、`/new-project`）<br>- 消歧卡自动附带通用工作区与新建项目双兜底项 | - 单元测试覆盖：对话建项权限拦截、建项确认卡拍板闭环、Superintend `auditCoordinatorBoundary` 六通道零越界、`/general` `<1ms` 路由 |
| **M3** | **通用工作区多会话、产物架与升格流后端** | - `/api/workspace/general/*` 全套 API + WS 事件 `general_workspace.updated`<br>- `GeneralWorkspaceService`（多会话 CRUD、产物扫描、`nosniff` 预览、`promote` 升格新项目、`handoff` 转交已有项目） | - 集成测试覆盖：多通用会话隔离、`@只读引用项目` 不污染目标仓、一键升格为新项目成功迁移产物并保留溯源 |
| **M4** | **Web 三栏与移动端 5-Tab UI 落地与实机验收** | - `AppShell.tsx` 左侧新增可折叠 `◈ 通用工作区`<br>- `StudioGlobalDispatcherChatView.tsx` 升级 `@` 分组浮层与项目创建/成功卡<br>- 新增 `GeneralWorkspaceChatView.tsx` / `GeneralWorkspaceBoardView.tsx`<br>- `ExecutionInspectorDrawer.tsx` & `MobileProjectSheet.tsx` / `mobile-navigation.ts` 适配 | - `npm run build && typecheck && check-migrations && npm test` 全绿<br>- Playwright `1360×860` / `1080×800` / `390×844` Light/Dark × 6 调色板零水平溢出、零控制台报错、右停靠栏零遮挡 |

### 7.2 待制作人拍板的关键取舍清单（`GW-D1`–`GW-D6`）

| 编号 | 决策主题 | 备选方案对比 | 推荐默认项（`[assumption]`） |
| :--- | :--- | :--- | :--- |
| **GW-D1** | **左侧「工作室通用」中通用工作区的入口形态** | **A（可折叠树节点）**：在「工作室通用」下 `通用调度` 下方增加可折叠 `◈ 通用工作区`（带 `+` 新建会话，展开列最近 5 条通用会话与 `任务与产物`）。<br>**B（独立平级叶子）**：仅放 1 行 `通用工作区` 点击进主区后再显示会话抽屉。 | **推荐 A**：符合 Codex 风格左侧项目树一致性（左侧负责选容器/会话，主区永远纯净无多余内部栏），且不折叠时完全不挤压「我的游戏」。 |
| **GW-D2** | **通用调度「对话创建项目」的确认门禁** | **A（始终弹出紧凑创建确认卡，1 键确认）**：无论是缺失参数还是参数齐全，先吐 1 张带名称/引擎/路径摘要的确认卡，点击确认后才写磁盘建项目。<br>**B（参数齐全且 `trustLevel = full_auto` 时直接静默创建）**。 | **推荐 A**：在硬盘建目录、初始化仓库属于持久性结构变更，1 次确认卡点击成本极低却能 100% 防止误解语义建出一堆垃圾项目。 |
| **GW-D3** | **通用调度直派无项目任务时，通用会话的归属策略** | **A（每次独立通用任务自动建 1 条带主题标题的通用会话，但支持明确指定已有会话续接）**。<br>**B（全部堆入唯一一条「默认通用沙箱」长期会话）**。 | **推荐 A**：参考 Codex/ChatGPT 线程隔离习惯，每个独立调研或原型孵化天然拥有干净的上下文、独立的 `outputs/` 产物架，后期一键「升格为项目」也只迁本主题相关文件。 |
| **GW-D4** | **通用会话「升格为正式项目」后原会话的状态** | **A（原通用会话保留历史记录但标记 `已升格为 <项目名>` 只读态，顶部横条直达新项目）**。<br>**B（升格后直接删除原通用会话）**。 | **推荐 A**：保留制作人立项前调研与推演的完整溯源证据（如同 Linear 保留讨论历史），同时避免两处继续并行分裂写入。 |
| **GW-D5** | **「项目总览」看板是否包含通用工作区任务** | **A（项目网格仅列正式游戏项目；下方通用任务看板在通用工作区有活跃/今日完成任务时展示 `◈ 通用工作区` 折叠泳道，零值静默隐藏）**。<br>**B（项目总览完全不显示通用任务，强制去通用工作区看）**。 | **推荐 A**：既不把通用工作区伪装成游戏项目污染顶部态势网格，又能让制作人在「项目总览」一个视野内掌握工作室全部后台并行负载。 |
| **GW-D6** | **移动端 5-Tab 在「通用工作区」下的映射** | **A（扩展工作域切换器为 `工作室通用 / 通用工作区 / 具体项目` 三态，沿用底部固定 5-Tab）**。<br>**B（新增第 6 个底部 Tab 专门放通用工作区）**。 | **推荐 A**：严守 5-Tab 黄金拇指法则（`390×844` 下绝不挤碎底部栏标签），同时在抽屉和顶栏提供毫秒级切换。 |
