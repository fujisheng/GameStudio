---
status: draft
version: 1.0
doc_type: reference
wiki: true
ticket: tkt-a6200798
updated_at: 2026-12-19
---

# 调研报告与架构方案：GameStudio 任务前置依赖判断与多任务协同调度机制（v1）

> **关联工单**：`tkt-a6200798`（岗位：任务调度依赖调研工程师）  
> **调研基准日**：2026-12-19  
> **交付属性**：纯调研诊断与架构方案设计（严格遵循制作人指令：**先输出报告与方案审阅，本阶段不实施任何代码改动**）  
> **三态证据标注**：
> - **`[已实证]`**：直接核验自当前仓库源码、现行 `canonical` 文档、生产控制面只读 SQLite 账本记录，或集成测试用例；
> - **`[推断]`**：基于多条 `[已实证]` 线索推演得出的根因归因、并发语义分析与架构收益判断；
> - **`[待验证]`**：需在后续经制作人拍板并分期实施后，通过自动化测试与实机运行采集的量化验证指标。

---

## 第一章：执行摘要与核心结论（一页速览）

### 1.1 正面回答制作人的四个核心问题

1. **「现在是不是根本没有判断任务之间的前置条件？」**  
   **结论：并非完全没有，而是处于「底层有半成品底座、入口已事实退化失联、中间缺确定性校验与异常传播」的三重断层状态。** `[已实证]`  
   现行自研 ACP 调度引擎在数据库字段（`scheduling_tickets.depends_on_json`）、启动拦截循环（`handleLaunchAssignmentEffect`）与合并唤醒函数（`wakeDependentTickets`）中保留了基础的 `dependsOn` 串联逻辑，且历史上曾有 `22/178`（`12.4%`）张工单使用过前置依赖。但在总控切入精简速查 Prompt 与轻量快模型后，速查指引漏掉了 `dependsOn` 字段、MCP Schema 缺少说明、系统层面也无任何「依赖意图防漏校验」，导致总控在 `tkt-b04a0a59` 中虽然在自然语言里写明了等待 3 个前置工单，却在结构化派单参数上交了白卷（`depends_on_json: "[]"`）。

2. **「为什么刚下达『所有任务做完再发版』，`tkt-b04a0a59` 立马就被派发出去了？」**  
   **结论：自然语言承诺了等待，结构化契约却传了空数组，4.222 秒后 Worker 即基于旧主干快照直接开跑。** `[已实证]`  
   总控于下达指令后 `3.144s` 创建了 `tkt-b04a0a59`（`depends_on_json: "[]"`），同时在回复中向制作人承诺「会在当前三个进行中工单全部完成合入后执行」。但由于 `dependsOn` 为空，且当时在线运行工单只有 `3` 个（低于 `max_concurrent_workers = 5`），调度引擎将其判定为「无前置、有空槽」的普通可并行任务，建单仅 **`4.222s`** 后便拉起 `antigravity / gemini-4-hydrogen` 并基于旧 Commit `734fcd69` 创建了隔离 Worktree。即便 Worker 诚实读到 `mandate` 想“等待”，它也处于无跨工单工具、且代码快照已定格的隔离分支中，空占槽位且根本无法拿到未来合入的新版本。

3. **「这种带前置条件的任务，到底该并行还是等待？怎么调度才合理？」**  
   **结论：隔离 Git Worktree 只能解决「空间写冲突（可合并）」，无法跨越「时间因果依赖（上游成果尚未落盘主干）」与「不可逆外部副作用边界（发版 / 推远端 / 外部发布）」。** `[推断]`  
   不能一刀切地全并行或全串行，必须依据任务间的**耦合拓扑原型**分层决策：
   - **无因果重叠的独立开发任务** → 隔离 Worktree **全速并行**；
   - **纯调研 / 只读分析任务** → **随时并行旁路**，且默认**不阻塞**下游发布屏障；
   - **强因果链式任务（`A -> B`）** → **严格等待前置合入主干（`merged`）后再延迟创建 Worktree**；
   - **写集重冲突 / 独占资源任务（如 Unity 场景/APK 打包）** → 重冲突折叠为单工单 `substep` 或加独占租约串行；
   - **汇聚屏障与不可逆终局任务（如 `tkt-b04a0a59` 全量发版）** → **必须全部目标写工单合入主干后再启动**，并在启动前不占 Worker 槽位、不建 Worktree。

4. **「应该如何系统性改造才能既准确又好用？」**  
   **结论：构建「协议表达 + 确定性意图/图防线 + 事件驱动引擎 + 静谧控制面」四层纵深架构（Dependency-Aware Scheduling v2），按 P0 / P1 / P2 三阶段渐进落地。** `[推断]`

### 1.2 核心架构一览

| 维度 | 当前现状（问题态） `[已实证]` | 目标架构（Dependency-Aware Scheduling v2） `[推断]` |
| :--- | :--- | :--- |
| **依赖输入与表达** | 仅支持单维 `dependsOn: ticketId[]`，同批拆单无法互相引用，无汇聚屏障语义 | 支持 `localKey + dependsOnKeys`（同批 DAG）、`barrier`（`snapshot_active` / `drain_writes`）与过滤范围 `scope` |
| **总控认知对齐** | Code-Mode 速查漏列 `dependsOn`，`activeTicketSummary` 不回显依赖，易退化为口头承诺 | 速查与 Schema 补全 + **`auditDependencyIntent`** 确定性拦截（文字要求等待但 `dependsOn` 为空直接打回自纠） |
| **图校验与异常传播** | 无自环/环/不存在校验；上游删单静默放行；上游失败/阻塞则下游每 30s 永久空转 | `DependencyGraphValidator`（存在性/跨项目/自环/DFS 环校验）；上游失败按策略触发 **3 选 1 决策卡** |
| **等待态与资源占用** | 依赖未就绪仍为 `queued`，占用 `launch_assignment` 轮询且重启全量重置 `due_at` | 新增一等状态 **`waiting_deps`** 与纯事件驱动 `DependencyEvaluator`；**零槽位、零 Worktree、零轮询** |
| **控制面与可见性** | 无法动态增删依赖或强制放行；胶囊与检查栏完全不可见依赖关系 | 总控支持 `update_deps`；检查栏/胶囊静谧展示「等待前置（x/y）」与一键插单/强制放行入口 |

---

## 第二章：真实案发现场复盘（`tkt-b04a0a59` 毫秒级实证调查）

对本机运行控制面只读 SQLite 账本（`scheduling_tickets`、`scheduling_assignments`、`dispatch_messages`、`studio_settings`）的查证，完整还原了事故发生时的上下文与毫秒级时间线 `[已实证]`：

### 2.1 案发环境与并发快照 `[已实证]`

在制作人发出「做完这些任务后发布新版本」的指令时刻，同一项目（`fc1be558-18bc-4b9a-bd47-322e0141184a`）的并发运行快照如下：

- **工作室全局并发配置**：`studio_settings.max_concurrent_workers = 5`，`merge_auto_l0 = 1`，`merge_strategy = "no_ff"`；
- **总控调度器配置**：`dispatcher_agent = "opencode2"`，`dispatcher_model = "opencode-go/deepseek-v4.1-flash-fast"`；
- **同期正在 `running` 的 3 张隔离 Worktree 研发工单**：
  1. `tkt-ff5862a7`：《修复进行中任务报告画面持续刷新闪烁问题》（`task_type = coding`，`status = running`）；
  2. `tkt-8ebbc8bb`：《重做引用与批注交互：卡片选中右键引用、批注仅保留划词批注并覆盖报告/Wiki 等场景》（`task_type = coding`，`status = running`）；
  3. `tkt-cd12b9d7`：《梳理并修复手机端多页面布局错乱问题》（`task_type = frontend_ui`，`status = running`）。

此时活跃槽位仅占 `3 / 5`，尚有 `2` 个空闲槽位。

### 2.2 毫秒级事故时间线 `[已实证]`

| 相对耗时 | 精确时间戳 (ms) | 对象 / 记录 ID | 发生事件 |
| :--- | :--- | :--- | :--- |
| `T + 0.000s` | `1797612372127` | `msg-719639e5-9` | 制作人发送语音转写指令：「当前这些任务做完之后记得嗯提交到GitHub上面，嗯，并且发布一个新的版本」 |
| `T + 3.144s` | `1797612375271` | `tkt-b04a0a59` | 总控调用 `coord_route(accept)` 创建发布工单，**`depends_on_json` 传入空数组 `"[]"`**，状态 `queued` |
| `T + 3.157s` | `1797612375284` | `msg-8a41bfdf-b` | 控制面生成任务进度胶囊（`0/1`） |
| `T + 3.190s` | `1797612375317` | `msg-6ba18e31-b` | 总控回复制作人：**「已登记发布工单：会在当前三个进行中工单（报告刷新闪烁、引用与批注重做、移动端布局）全部完成合入后，跑通全量基线并提交到 GitHub、发布新版本并同步本地环境。」** |
| `T + 7.366s` | `1797612379493` | `asg-c0d4ea57` | **建单仅 `4.222s` 后**，Worker（`antigravity / gemini-4-hydrogen`）在隔离 Worktree（基线快照 `base_git_ref = 734fcd69c643d78bf18a90ba9d4ed6aed8490778`）正式启动执行 |
| `T + 180.0s` | `1797612552121` | `msg-085cb110-4` | 制作人发现发布工单已直接开跑，提出严厉质询并明确要求先输出调研报告与方案、不要立即实施 |
| `T + 184.9s` | `1797612556989` | `tkt-b04a0a59` | 总控紧急终止 `tkt-b04a0a59`（`status = stopped`），并在 `retained_reason` 中承认「因调度缺乏前置依赖判断被立即派发」 |
| `T + 188.6s` | `1797612560760` | `tkt-a6200798` | 创建本调研工单，专职深度排查与方案设计 |

### 2.3 「认知与执行割裂」：为什么总控看懂了却没拦住？ `[已实证]`

检视 `tkt-b04a0a59` 的数据库 `mandate` 原文，可以发现一个极为讽刺的事实——**总控 LLM 完全理解了制作人的意图，甚至精确找出了全部 3 个前置工单的 ID**：

> `- 待当前进行中的工单（tkt-ff5862a7 任务报告刷新闪烁修复、tkt-8ebbc8bb 引用与批注交互重做、tkt-cd12b9d7 移动端布局修复）全部完成并合入后，将最新改动提交到 GitHub 并发布一个新版本。`  
> `- 执行前需确认上述工单均已完成并合入；若尚未全部完成，应等待/确认完成后再进行提交与发布，避免发布不完整改动。`

然而，总控把这段依赖关系**写在了给 Worker 看的自然语言文本 `mandate` 里，而不是写入给调度引擎执行的结构化参数 `dependsOn: ["tkt-ff5862a7", "tkt-8ebbc8bb", "tkt-cd12b9d7"]` 中**！

**为什么把「等待前置」交给隔离 Worktree 里的 Worker 在架构上注定失效？** `[推断]`
1. **Git 快照时空锁定**：`tkt-b04a0a59` 在 `T + 7.366s` 一旦启动，它的 Worktree 便已签出并锁定在 `734fcd69` 这一旧主干状态。哪怕之后那 3 个工单陆续合入 `main`，发版 Worker 手里的工作区也依然缺少这些代码改动；
2. **Worker 沙盒信息盲区**：依据 `WORKER_SANDBOX_POLICY`，普通 Worker 没有任何查询同项目其余工单状态（如 `coord_list_tickets`）的调度工具，它根本无法判断另外 3 个工单何时合入；
3. **空耗槽位与失败风险**：即便 Worker 在进程里硬等，也会白白锁死 `1` 个 `WorkerSlots` 执行槽位与活跃 ACP 子进程，并随时可能触发发布动作导致发出一版缺失修复的残缺包。

### 2.4 历史全量退化轨迹验证 `[已实证]`

对全部 `178` 张历史 `scheduling_tickets` 的只读统计揭示了退化是如何发生的：
- **总工单数**：`178` 张；
- **带有非空 `depends_on_json` 的工单**：`22` 张（占比 `12.4%`），均由早期 `coord_route` 手动填写（例如 `tkt-f9ff78c9` 依赖 `tkt-697cc1e3`、`tkt-b054fc8b` 依赖 `tkt-5f3b3303`、`tkt-5f3b3303` 依赖 `tkt-5f7e3542` 与 `tkt-fb59eb7a`）；
- **探索方案展开（`explore_plan_id`）与项目钩子（`hook:%`）来源占比**：各 `0` 张；
- **退化临界点**：自引入 OpenCode Code-Mode 精简直调速查 Prompt（禁止先 `tools.search`、直接复制模板调用 `tools["gs-coordinator"].coord_route`）且总控切换为轻快模型 `deepseek-v4.1-flash-fast` 后，模板速查行中**恰好漏掉了 `dependsOn` 字段**，使得从 `tkt-f9ff78c9` 之后的最近数十张工单中 `dependsOn` 的实际使用率跌至零。

---

## 第三章：现行调度机制全仓深度排查（能力盘点与 8 大结构性缺陷）

### 3.1 全仓两代调度架构的现实割裂 `[已实证]`

排查全仓源码发现，GameStudio 历史上存在两套独立演进的任务系统，目前总控调度台完全运行在第二代 ACP 系统上：

| 对比维度 | 第一代：静态看板 DAG 系统（未接入总控） | 第二代：现行自研 ACP 调度系统（实际运行） |
| :--- | :--- | :--- |
| **核心表与服务** | `tasks` + `task_dependencies`（`001_initial.sql` L163-L170）<br>`DagService`（`apps/server/src/services/dag-service.ts` L85-L410）<br>`SchedulerService`（`apps/server/src/services/scheduler-service.ts` L283, L360） | `scheduling_tickets`（`008_scheduling_acp.sql` L30 `depends_on_json`）<br>`SchedulingEngine`（`apps/server/src/scheduling/scheduling-engine.ts`）<br>`SchedulingOrchestrator`（`apps/server/src/scheduling/scheduling-orchestrator.ts`） |
| **环检测与图安全** | 完整支持：自环拒绝、跨项目拒绝、DFS 环检测（`hasUpstreamPath`）、`ready` 态禁止挂载未满足前置 | **无**：直接 `JSON.stringify(dependsOn)` 入库，零静态校验 |
| **触发条件语义** | 区分 `done`（彻底完成）与 `artifact_ready`（产物就绪即可提前启动） | 隐式写死：仅检查 `dep.status !== "merged"`（`scheduling-orchestrator.ts` L6611） |
| **建单来源** | 看板手动建单 / 旧版工作流模板 | ① 总控 `routeOne(accept)`（`scheduling-engine.ts` L936-L1082）<br>② 探索展开 `createExpandedPlanTickets`（L2790-L2931）<br>③ 项目钩子 `createHookFollowupTicket`（L2933-L3039） |

### 3.2 现行 ACP 引擎已有依赖能力清单 `[已实证]`

现行 ACP 调度引擎并非一片空白，已具备以下 5 个零散基础点（已由 `scheduling-orchestrator-integration.test.ts` Flow 21 覆盖基础场景）：
1. **数据存储**：`scheduling_tickets.depends_on_json` 持久化依赖工单 ID 数组，并在投影表 `orca_worker_jobs.depends_on_job_ids_json` 与进度胶囊 `progress_capsule.jobs[].dependsOnJobIds` 中同步（`scheduling-orchestrator.ts` L8346, L8391, L8490；`global-dispatch-helpers.ts` L512）。
2. **启动期阻塞检查**：`handleLaunchAssignmentEffect`（`scheduling-orchestrator.ts` L6609-L6623）在获取 `WorkerSlots` 与创建 Worktree **之前**遍历 `ticket.dependsOn`，若存在 `dep && dep.status !== "merged"`，则抛出 `EffectLaterError(3000 | 30000)` 延后出队。
3. **完成期唤醒机制**：`wakeDependentTickets`（`scheduling-orchestrator.ts` L8720-L8731）在合入成功（`finalizeMergeOutcome` / `finalizeSerialMergedTicket`）、手动重试（`retryTicket`）及服务启动自愈（`start` L1893）时，扫描同项目 `status === "queued"` 且包含该上游 ID 的工单调用 `effects.rescheduleDueNow("launch_assignment", dep.id)`。
4. **探索期写集防撞**：`auditAndNormalizeExploreTodoPlan`（`packages/protocol/src/super-agent-harness.ts` L389-L462）可在 `Explore` 模式下自动对 `targetFiles` 重叠的任务注入串行 `dependsOnKeys`，再由 `createExpandedPlanTickets` 翻译为真实 `ticketId`。
5. **部分后端/前端指标消费**：
   - `evaluateWorkerJobStaleness`（`packages/protocol/src/task-board.ts` L138-L156）对 `queued` 且 `dependsOnJobIds` 指向已缺失/失败/停止上游的工单标记为 `broken_dependency`；
   - `ExecutionTraceNetworkView` 通过 `execution-trace-service.ts` L1096-L1116 渲染 `kind: "dependency"` 连线；
   - `ProjectTaskKanbanBoard`（L1944-L1948, L2103-L2107）在卡片角落最多截取展示前 `2` 个前置标题（`前置: A / B`）。

### 3.3 深度剖析：现行机制存在的 8 大结构性缺陷

尽管存在上述碎片能力，全仓代码审计共定位出 **8 项导致本起事故与后续潜在瘫痪的根因缺陷** `[已实证]`：

#### 缺陷 1：入口层「三重失明」与零结构化守卫（本次事故直接元凶）
- **Prompt 直调速查漏列 `dependsOn`**：项目总控（`scheduling-orchestrator.ts` L5935）与全局总控（L5401）为 OpenCode Code-Mode 提供的工具签名模板分别写为：
  - `coord_route({ decisions: [{ kind: "accept"|"attach"|"stop"|"ignore", triggerId, title?, mandate?, roleLabel?, taskType?, ticketId?, note?, reason? }], replyText? })`
  - `global_coord_route({ decisions: [{ kind: "accept"|"attach"|"stop"|"ignore", triggerId, projectId, title?, mandate?, roleLabel?, taskType?, ticketId?, note?, reason? }], replyText? })`
  两处模板**均遗漏了 `dependsOn`**（以及 `workspaceMode`），且 Prompt 的调度准则（L5940-L5946 / L5409-L5414）没有任何一条指导总控何时必须填写 `dependsOn`。
- **MCP Schema 零注释**：`scheduling-mcp-gateway.ts` L841 与 L1059 仅定义了 `dependsOn: { type: "array", items: { type: "string" } }`，无 `description` 说明字段含义、填写时机与格式约束。
- **活动摘要缺少拓扑回显**：`activeTicketSummary`（L5784 / L5286）仅给总控展示 `id | status | role | title | mandate`，不回显各工单已有 `dependsOn` 或 `workspaceMode`。
- **缺失确定性意图守卫**：系统已经为角色越界建了 `auditCoordinatorBoundary`、为原文保真建了 `auditMandateFidelity`，却**唯独没有「依赖意图与参数一致性审计」**——总控在 `mandate` 或 `replyText` 中明确写了「等 `tkt-xxx` 完成后再执行」，`dependsOn` 却传空数组 `[]`，网关和引擎竟毫无察觉地直接放行建单。

#### 缺陷 2：同批次拆单内部 DAG 无法表达
- 在 `routeBatch` / `coord_route`（`scheduling-engine.ts` L907-L1082）中，如果一次决策同时拆分出「先改后端协议 → 再改前端适配 → 最后发版」三张工单，由于所有 `ticketId = shortId("tkt")` 是在 `routeOne` 内部临时随机生成的，总控无法在同一次 `coord_route` 调用里让后一张工单声明依赖同批次前一张新建工单。虽然协议支持 `routeBatch` 数组（上限 20 条），但缺少类似 `ExploreTodoTask` 的 `localKey + dependsOnKeys` 预分配解析，迫使总控要么分多轮往返派单，要么彻底放弃设置依赖。

#### 缺陷 3：缺失「全量/条件汇聚屏障（Fan-In Barrier）」语义
- 当制作人说「当前所有任务做完再发版」时，这在调度理论上属于 **动态集合汇聚（Dynamic Fan-In Barrier）** 而非静态指定 1-2 个 ID。
- 当前系统既没有“等待所有活跃写工单”的声明式语义，也无法区分**应当被等待的「写代码/改资产工单」**与**不应卡住发版的「纯调研/只读讨论工单」**（例如本调研工单 `tkt-a6200798` 属于只读调研，若发版机械等待所有活跃工单，调研或长时讨论也会误卡发布）。

#### 缺陷 4：图安全校验缺位与「幽灵依赖 / 删单绕过」漏洞
- **零静态校验**：`routeOne(accept)` 对 `item.dependsOn` 不做任何检验——允许自环（`dependsOn: [self]` 会导致自身在 `handleLaunchAssignmentEffect` 或环检测中永远卡死）、允许任意无效字符串 ID、允许 A 依赖 B 且 B 依赖 A 形成永久死锁环、也未校验跨项目 ID 隔离。
- **静默跳过不存在的上游**：`handleLaunchAssignmentEffect`（`scheduling-orchestrator.ts` L6609-L6611）写法为：
  ```ts
  const dep = this.engine.getTicket(depId);
  if (dep && dep.status !== "merged") { ... }
  ```
  当总控填错 ID（如手滑少打一位字符）或上游工单被 `deleteTicketPermanently`（`scheduling-engine.ts` L397-L417）硬删除后，`dep` 为 `null`，条件直接为 `false`，**下游高危工单会悄无声息地跳过等待、直接发射执行**！

#### 缺陷 5：上游异常传播黑洞（30 秒无限空转僵尸化）
- 当上游工单进入 `failed`、`stopped`、`blocked` 或 `merge_blocked`（甚至 `archiveTicket` 归档导致变为 `stopped`）时，`handleLaunchAssignmentEffect`（L6612-L6621）唯一的动作是每 **`30_000ms`** 抛一次 `EffectLaterError` 退回队列。
- `EffectsQueue`（`effects-queue.ts` L493-L502）对 `EffectLaterError` 不累加 `attempts` 且永不过期。结果是：上游早已失败停止，下游工单却在界面上一直挂着「排队中」，既不通知制作人做决策，也不自动终止或重接，直到 72 小时后才被看板当成 `broken_dependency` 提示清理，体验极差。

#### 缺陷 6：Outbox 伪事件定时轮询与重启「惊群效应」
- 本质上，依赖等待被实现成了「Outbox 定时自旋轮询（`3s` / `30s`）」：每次到期，`EffectsQueue.drain()` 都将 `launch_assignment` 从 SQLite 捞出，占用 `launch_assignment` 并发槽（上限 `maxConcurrentWorkers + 1`，`scheduling-orchestrator.ts` L1794）跑进 handler，查完 DB 后再抛异常写回 `due_at`。
- 更严重的是服务重启时的 `reconcileInterrupted` Step D（`scheduling-engine.ts` L2578-L2589）：它会把**所有** `status = 'queued'` 且 `due_at > now` 的待依赖工单统一把 `due_at` 重置为 `now`，导致服务启动瞬间所有等待依赖的工单全部同时重打 `launch_assignment`。

#### 缺陷 7：状态模型混同与控制面缺失
- **状态语义混同**：在 `TicketStatus`（`types.ts` L10-L20）中，「资源满槽等待执行的 `queued`」与「前置条件未满足不可执行的 `waiting_deps`」共用同一个状态 `'queued'`。前端进度胶囊（`ProjectDispatcherChatView` / `StudioGlobalDispatcherChatView`）与右侧检查栏（`ExecutionInspectorDrawer`）均未消费 `dependsOnJobIds` 来解释工单为什么没动，制作人只能看到“排队中”却不知道在等谁、等了几项。
- **运行期不可编排**：一旦工单创建，`depends_on_json` 即变为事实上的不可变死字段——总控既无法通过 `coord_route` 给已建发布单动态追加中途新插进来的工单依赖，制作人也无法在界面上「移出失效前置 / 强制立即执行」或「追加等待项」。

#### 缺陷 8：日常 `Auto` 轨道缺少统一的「并行 vs 等待」决策框架
- 目前全仓只有在 `Explore` 轨道里存在文件写集防碰撞（`auditAndNormalizeExploreTodoPlan`），以及在 `concurrency-policy.ts` 里存在“纯调研绕过 `serial_shared` 锁”和“Unity 场景独占锁”。占绝大多数日常交互的 `Auto` 轨道（`L1_fast` / `L2_optimistic`）在总控派单环节完全缺少针对因果依赖、写集重叠与不可逆副作用边界的系统性调度原则。

---

## 第四章：第一性原理思考——多任务「何时并行、何时等待、何时分段」？

制作人在原话中追问了一个非常核心的问题：**「这种要怎么处理？我希望你深入的思考一下。应该并行的还是应该怎么？要怎么去合理的调度这种问题。」**

从软件工程与分布式调度第一性原理出发，多 AI Agent 在同一代码仓内协同的本质矛盾，是**吞吐最大化（并行缩短总耗时）**与**状态正确性（避免基于过时快照做无用功或制造不可调和冲突/错误发版）**之间的权衡。

### 4.1 两条核心公理 `[推断]`

1. **公理一（Worktree 空间隔离的边界）**：  
   隔离 Git Worktree + 三方自动合入（L0/L1）能完美解决**「同一代码基线下的平行修改空间冲突」**，但它**绝对不能解决「时间因果依赖」**——当下游任务 $B$ 的输入（上游代码接口、数据库迁移、视觉/策划规范、或待发布的完整代码集合）在基线提交中尚未合入时，基于旧快照启动 $B$ 要么产出幻觉代码，要么后续必然经历代价高昂的重写返工。
2. **公理二（副作用可逆性边界）**：  
   内部代码改动在合入主干前是**低成本可逆的**（`git worktree remove` 或 L0 门禁拦截重做）；但**推送远程仓库、打 Tag 发布新版本、发布安装包、修改外部生产环境**属于**高成本不可逆动作（Irreversible Sink）**。任何不可逆动作在触发时刻之前，必须确保全部预期关联变更已真实落盘目标分支并通过基线校验。

### 4.2 五类任务关系拓扑原型（5 Scheduling Archetypes）决策矩阵 `[推断]`

依据「输入因果依赖性」「文件写集重叠度」与「副作用可逆性」，所有多任务调度关系应精确归类为以下五种原型，**分别采用不同的调度策略**：

| 原型类别 | 典型制作人场景 | 并行 or 等待决策 | 工作区与槽位策略 | 典型示例 |
| :--- | :--- | :--- | :--- | :--- |
| **Type 1：独立并行型**<br>*(Disjoint Parallel)* | 同时修 3 个互不干扰的模块或 Bug | **全速并行**（`dependsOn = []`） | 各自独立 `isolated_worktree`，共享 `WorkerSlots`，先完先合（L0） | `tkt-ff5862a7`（报告闪烁）+ `tkt-8ebbc8bb`（引用批注）+ `tkt-cd12b9d7`（手机布局） |
| **Type 2：只读旁路型**<br>*(Read-Only / Research Sidecar)* | 研发跑着的同时让调研员排查方案、出设计分析、QA 读现状 | **随时并行，互不阻断** | 走并行只读通道，不抢占 `serialSharedLeases`；**默认不阻断下游写屏障** | 本工单 `tkt-a6200798` 与同期编码工单并发执行 |
| **Type 3：强因果链式型**<br>*(Causal Pipeline: `A -> B`)* | 先改后端协议/建表迁移，再做前端对接；或先出方案/锚点确认再动手写代码 | **严格等待**（`B` 等 `A` 达到 `merged` 或 `artifact_ready`） | `B` 在 `A` 就绪前处于 `waiting_deps`（**不占槽位、不建 Worktree**）；`A` 合入后再基于最新主干建 `B` 的 Worktree | 先定义协议/迁移结构 → 再开发服务端路由 → 再开发 UI |
| **Type 4：写集重冲突 / 独占资源型**<br>*(Write-Contention / Exclusive)* | 多个任务同时修改同一核心大文件、全局样式，或操作 Unity `.unity` / `.prefab` / APK 构建 | **按冲突强度分段：轻重叠乐观并行，重重叠/独占资源强制串行或折叠单单** | 单文件连续微调折叠为单工单 `substep`；同一大模块密集改造自动加串行 `dependsOn`；Unity 独占资产锁租约串行 | 多次连续重构 `AppShell.tsx`；两个任务都要改 Unity 主场景 |
| **Type 5：汇聚屏障与不可逆终局型**<br>*(Fan-In Barrier & Irreversible Sink)* | 「所有任务做完后提交 GitHub / 发新版 / 全量回归 / 同步客户端」 | **严格汇聚等待**（全部前置写工单均 `merged` 后才可启动） | 延迟物化 Worktree，等最后一个前置合入瞬间基于最新 `HEAD` 建分支并跑全量门禁，彻底禁止提前空跑 | **`tkt-b04a0a59`**（等前面 3 个任务合入后再发布新版本） |

> **为什么 Type 3/5 不建议采用「投机预启动（Speculative Pre-launch）」？** `[推断]`  
> 有人会想：能不能让发布任务或下游任务先启动读文档预热，等前置合入后再 `rebase`？从成本与可靠性看，**对 LLM Agent 极其不划算**：① 等待期间一直占着昂贵的 `WorkerSlots` 与 CLI 进程内存；② 下游 Agent 若在旧代码上生成了基于旧假设的推理，即使后续 `rebase` 也极易产生语义残留与隐晦 Bug（污染上下文窗口）；③ 游戏项目中的资源/构建类任务更需要最终一致性树。相比之下，**「零损耗 `waiting_deps` 等待 + 关键路径优先级提升 + 就绪瞬间基于最新主干冷启动」**才是最优解。

### 4.3 核心难题深析：「等所有任务做完再发版」期间中途又插了新任务，怎么算？

这是调度设计中最容易含糊、也最容易引发“到底该不该继续等”争议的场景。必须明确区分两种**汇聚屏障语义（Barrier Semantics）** `[推断]`：

1. **策略 A：快照锁集屏障（`snapshot_active` · ★ 推荐默认）**
   - **语义**：在总控受理「等当前任务做完再发版」的瞬间，系统自动快照锁定此时所有未完成的**写/交付类活动工单**（`scope = "write_tickets"`，即排除纯调研/只读工单，如 `isParallelResearchTicket(t) === true`），把这批确定 ID 绑定为发版单的前置集合。
   - **中途新插单处理**：制作人随后又追加了一个紧急修复任务 `tkt-new`。由于 `snapshot_active` 锁定的还是原清单，**不会意外饿死发版单**；同时总控系统提示与界面会明确感知「当前有一张待发版工单挂起等待中」，如果制作人新插的修复单明显是要赶在本次发版里一起出的，总控可**主动询问或根据语境调用 `update_deps` 将 `tkt-new` 追加进发版单的前置清单**（或由制作人在 UI 一键点「纳入此发版等待」）。
   - **优点**：行为完全确定、可预测、无循环死锁与饿死风险，与静默调研单天然隔离。

2. **策略 B：动态排空屏障（`drain_writes` · 显式声明时启用）**
   - **语义**：仅当制作人明确强调「无论之后我再补充多少任务，只要项目里还有任何在改代码的任务没完就先别发版」时使用。每次有前置合入、准备唤醒该屏障单时，引擎实时重扫项目内所有仍处于 `running / waiting_human / ready_to_merge / merging / merge_blocked / queued` 的非只读工单，若发现新增未完成写工单则自动延长绑定等待。
   - **防饥饿保护**：设定最大动态延后次数或提示阈值，连续被插单推迟时在发版卡片提示「因新增工单 `tkt-new` 已顺延发布，可随时点击立即放行」。

### 4.4 上游异常传播策略（当前置工单失败、阻塞或人工停止时怎么办？） `[推断]`

如果发版任务正在等 3 个前置任务，其中 2 个顺利合入，第 3 个却因为冲突或报错停在了 `failed` / `stopped` / `merge_blocked`，下游绝不能无限傻等，必须有明确的三态传播策略：

1. **`hold_and_ask`（★ 推荐默认）**：  
   立即把下游工单维持在 `waiting_deps`（状态细分为 `waiting_deps:upstream_blocked`），**自动推送一张高信噪比 3 选 1 决策卡给制作人**（仅占 1 次高价值拍板，严格遵守 `CONSTRAINTS` 与 Super Agent 减少噪声原则）：
   - **选项 1**：等待该前置任务重试/修复后再继续（默认推荐当可恢复时）；
   - **选项 2**：跳过该失败前置，基于其余已完成前置立即放行当前任务（如“先发不包含该功能的版本”）；
   - **选项 3**：一并取消当前下游任务（连带终止发版单）。
2. **`fail_fast`（级联速败）**：  
   适用于强单线代码管道（如“数据表结构变更失败 → 前端适配单没必要等了，直接标记连带终止/挂起”），由建单策略显式指定。
3. **`proceed_on_settled`（终态即放行）**：  
   适用于“无论成功或失败最后都要汇总出报告/清理环境”的扫尾型工单，只要求上游到达终态（`merged / failed / stopped`）即可触发执行。

### 4.5 槽位防死锁与关键路径加权调度 `[推断]`

- **绝不死锁铁律**：处于 `waiting_deps` 的工单**不得占用 `WorkerSlots`**、**不得抢占 `serialSharedLeases`**、**不得提前生成 `worktree`**。即便一个项目同时挂了 50 个待依赖工单，也不会把 `maxConcurrentWorkers = 3` 或 `5` 的槽位占满导致上游永远跑不起来。
- **关键路径优先级加权（Critical-Path Priority Boost）**：当待派发队列 `queued` 中的并发需求大于 `maxConcurrentWorkers` 时（例如有 6 个可运行任务争夺 3 个槽位），**被其他下游任务（尤其是发版屏障任务）依赖的上游工单应获得更高的调度优先级**，优先出队抢占槽位，避免非关键旁路任务拖垮整个批次的完成时间（Makespan）。

---

## 第五章：目标架构方案设计（Dependency-Aware Scheduling v2）

### 5.1 四层纵深整体架构图

```mermaid
flowchart TD
    P["制作人消息 / Explore Plan / Hook 规则"] --> L1["L1 协议与表达层 (@gamestudio/protocol)"]
    L1 -->|"localKey + dependsOnKeys / barrier / condition / onFailure"| L2["L2 确定性防线层 (Gateway + Engine)"]
    L2 -->|"1. auditDependencyIntent 意图与参数一致审计"| REJECT["违规拦截: 返回明确缺口促总控同轮自纠"]
    L2 -->|"2. DependencyGraphValidator 环/存在性/跨项目校验"| REJECT
    L2 -->|"合法拓扑入库 (waiting_deps 或 queued)"| L3["L3 事件驱动引擎层 (SQLite + Orchestrator)"]
    L3 -->|"waiting_deps 零槽位静默挂起 + 索引表"| EVAL["DependencyEvaluator (监听 merge/stop/fail/delete/update)"]
    EVAL -->|"全部前置满足: 切 queued + 延迟建 Worktree"| SLOTS["WorkerSlots (含关键路径优先级排序)"]
    EVAL -->|"前置异常 (failed/stopped/merge_blocked)"| POLICY{"onFailure 策略路由"}
    POLICY -->|"hold_and_ask (默认)"| CARD["生成 3 选 1 决策卡等待制作人拍板"]
    POLICY -->|"fail_fast"| STOP["下游连带终止"]
    L3 -->|"状态投影 + 依赖边数据"| L4["L4 控制面与静谧 UI 层 (HTTP + Web)"]
```

### 5.2 扩展后的工单依赖生命周期状态机

```mermaid
stateDiagram-v2
    [*] --> waiting_deps: "建单存在未满足前置或 Barrier"
    [*] --> queued: "无前置或前置在建单时刻已全部满足"

    waiting_deps --> queued: "所有前置满足 / Barrier 归零 / 制作人跳过放行"
    waiting_deps --> waiting_deps: "上游失败且 onFailure=hold_and_ask (发决策卡待裁决)"
    waiting_deps --> stopped: "onFailure=fail_fast / 制作人停止 / 决策卡选择取消"

    queued --> running: "获取 WorkerSlots + 创建 Worktree (基于最新主干)"
    queued --> waiting_deps: "运行前通过 update_deps 追加了未满足前置"
    running --> ready_to_merge: "worker_report(ready) / worker_request_merge"
    ready_to_merge --> merging: "进入 L0/L1 合入队列"
    merging --> merged: "合入主干成功 (触发下游 DependencyEvaluator)"
    merging --> merge_blocked: "冲突或门禁未通过 (通知下游异常)"
    merge_blocked --> merged: "人工审批合入或解决后重试合入"
    running --> failed: "不可恢复错误 (通知下游异常)"
```

### 5.3 L1：协议与表达层设计（`@gamestudio/protocol`） `[推断]`

新增共享协议模块 `packages/protocol/src/scheduling-dependencies.ts`（并同步对齐 `scheduling-mcp-gateway.ts` Zod Schema 与 `dispatch.routes.ts`），作为全仓单一事实来源：

1. **增强 `coord_route` / `global_coord_route` 的 `accept` 决策模型**：
   - `localKey?: string`：同一批次内临时标识符（如 `"proto"`、`"release"`），用于同批任务互相引用。
   - `dependsOn?: string[]`：已存在的真实工单 ID 列表（如 `["tkt-ff5862a7", "tkt-8ebbc8bb"]`）。
   - `dependsOnKeys?: string[]`：同批次内通过 `localKey` 引用其它决策的依赖键列表，由 `routeBatch` 事务内预分配真实 `ticketId` 并确定性解析映射（复用当前 `createExpandedPlanTickets` 的成熟映射模式）。
   - `dependencySpec?:`（高级结构化依赖策略，全部提供合理默认值，保持向后兼容）：
     - `barrier?: "none" | "snapshot_active" | "drain_writes"`（默认 `"none"`；当总控遇到“等当前所有/进行中任务完成后再……”时使用 `"snapshot_active"`，无需人工逐个抄错 ID）；
     - `barrierScope?: "write_tickets" | "all_active"`（默认 `"write_tickets"`，自动跳过只读纯调研单 `isParallelResearchTicket`）；
     - `condition?: "merged" | "settled" | "artifact_ready"`（默认 `"merged"`；研究汇总型可设 `"settled"`，契约前置型可未来扩展 `"artifact_ready"`）；
     - `onFailure?: "hold_and_ask" | "fail_fast" | "proceed_on_settled"`（默认 `"hold_and_ask"`）；
     - `explicitNoWait?: boolean`（当制作人虽提及现有任务但明确要求“不用等它们、现在直接单独并发开跑”时，总控可显式标 `true` 作为逃生通道）。
2. **新增动态修改依赖动作 `kind: "update_deps"`**：
   - 允许总控在运行期针对尚未开始的工单（或新增插单后）执行 `addDependsOn` / `removeDependsOn` / `detachBarrier` 操作，解决「工单发出后依赖拓扑变死」的问题。

### 5.4 L2：确定性防线层（双护栏根治漏配与死锁环） `[推断]`

借鉴本项目已经极其成功的 `auditCoordinatorBoundary`（角色边界防线）与 `auditMandateFidelity`（原话保真防线），在入口建立**第三根结构性支柱**：

#### 护栏 A：依赖意图与参数一致性审计器 `auditDependencyIntent`
- **工作位置**：`SchedulingEngine.routeBatch`（覆盖 `coord_route` 与 `global_coord_route`）及 `SchedulingMcpGateway` 网关校验。
- **输入**：`producerTexts`（制作人原话，直接沿用数据库原文锚定）、总控填写的 `mandate`、`replyText`、该决策的 `dependsOn / dependsOnKeys / dependencySpec.barrier / explicitNoWait`，以及当前项目/全局存在活跃工单数 `activeWritableTicketCount`。
- **触发阻断规则（返回结构化错误码 `DEPENDENCY_INTENT_UNBOUND` 促使总控同轮自纠，绝不误建盲跑单）**：
  1. **强时间顺序与全局前置表达检查**：制作人原话或总控 `mandate` / `replyText` 中出现高置信阻塞/汇聚条件句式（如 `等(当前|现有|前面|所有|这些|其他|上述).*(做完|完成|合入|结束|跑完).*再`、`待.*完成(并合入)?后`、`先.*再(发布|提交|部署|合并)`），但解析后的有效前置边数（`resolvedDependsOn.length`）为 `0` 且 `barrier === "none"` 且 `!explicitNoWait`，**当项目内存在正在运行/排队的其它工单，或同批 `decisions` 存在多条 `accept` 时**，**硬拦截拒绝建单**并提示总控：「检测到明确的前置等待/汇聚语义，请补充 `dependsOn` / `dependsOnKeys` 或设置 `dependencySpec.barrier='snapshot_active'`（若确实无需等待请传 `explicitNoWait=true`）」。
  2. **隐式点名工单 ID 检查**：总控 `mandate` 中直接引用了同项目活跃工单 ID（如 `tkt-ff5862a7`）并搭配「等待 / 完成后 / 合入后」上下文，却未把该 ID 放入 `dependsOn`，**硬拦截提示补齐**。
  3. **不可逆发版/外部发布语义提醒**：当 `taskType === "docs_ops"` 或标题/原话涉及「发布新版本 / GitHub 提交 / 推远端 / 发包」且同期存在正在修改代码的写工单、却既无前置也未声明 `explicitNoWait` 时，自动提醒或触发 `coord_ask_user` / 拦截自纠（详见第七章决策 3）。
  4. **纯调研自动豁免**：对于判定为 `isParallelResearchTicket` 的只读调研任务，若只是引用当前问题背景（如「调研刚才那个工单为什么没等」），不被误判为阻塞依赖。

#### 护栏 B：静态图安全校验器 `DependencyGraphValidator`
- **工作位置**：`routeBatch` 事务内以及 `update_deps` 接口入口。
- **确定性强制检查**：
  1. **存在性与归属校验**：每个前置 `depId` 必须真实存在于 `scheduling_tickets` 且未被软归档/删除；同项目默认禁止跨项目非法 ID（若未来扩展跨项目依赖须显式标识并鉴权）；
  2. **自环校验**：拒绝 `depId === ticketId`；
  3. **全图 DFS 环检测**：构建当前项目活动与待依赖子图的邻接表，加入新边前执行 DFS 环检查，任何会形成 $A \rightarrow \dots \rightarrow A$ 环路的请求整条拒绝并返回 `CYCLIC_DEPENDENCY` 冲突路径，杜绝死锁；
  4. **快照屏障自动展开（`snapshot_active`）**：若声明了 `barrier: "snapshot_active"`，在事务提交瞬间确定性查询项目内所有未终结写工单（排除自身、排除已 `merged/failed/stopped`、当 `scope === "write_tickets"` 时通过 `isParallelResearchTicket` 排除纯调研只读单），将其 ID 自动物化写入依赖边表。**重要设计**：即使总控模型用的是弱模型忘了手动抄 ID，只要传入 `barrier: "snapshot_active"`，服务端代码就能 100% 精准零遗漏地锁定当时所有在跑写任务！

### 5.5 L3：事件驱动状态机与资源隔离引擎 `[推断]`

1. **一等状态 `waiting_deps` + 专用依赖关系表**：
   - 扩展 `TicketStatus` 增加 `"waiting_deps"`（映射给前端 Kanban/Capsule 的语义状态区分「等待前置」与「资源排队」）。
   - 新增 SQLite 关系表 `scheduling_ticket_dependencies`（含 `ticket_id`、`depends_on_ticket_id`、`condition`、`on_failure`、`satisfied_at`、`resolution`），并同步维护 `scheduling_tickets.depends_on_json` 作为只读兼容镜像。
   - **关键收益**：彻底把「因前置未满足而挂起（`waiting_deps`）」从 `queued` 与 `scheduling_effects(launch_assignment)` 中剥离出去——**等待依赖期间不向 `EffectsQueue` 写入任何 `launch_assignment`、不产生任何 `3s/30s` 定时器轮询、重启恢复 Step D 绝不会误唤醒 `waiting_deps` 工单**。

2. **纯事件驱动 `DependencyEvaluator`（取代伪轮询）**：
   - 在以下 5 个确定的领域状态迁移边界**事务内同步评估**下游依赖工单：
     1. 上游工单 `merged`（`markTicketMerged` / `markSerialTicketMerged`）；
     2. 上游工单进入终态 `failed` / `stopped`（`workerReport` / `stopTicket` / 失败收敛）；
     3. 上游工单进入可疑卡死态 `merge_blocked` / `blocked`（触发异常策略评估）；
     4. 上游工单被 `archiveTicket` / `deleteTicketPermanently`（绝不再静默放行，而是按上游停止/失效触发异常处理或阻断，修复原幽灵绕过缺陷）；
     5. 通过 `update_deps` / 人工操作修改了依赖边或重启 `reconcileInterrupted` 时。
   - **满足放行时**：仅当所有依赖边满足（且如开启 `drain_writes` 屏障时项目无新增未完成写工单），在一个 SQLite 事务内原子将下游工单由 `waiting_deps` → `queued`、创建首个 `pending` assignment、并入队 `launch_assignment`，随即拉起基于**当前最新主干 `HEAD`** 的隔离 Worktree。
   - **上游异常时**：若 `onFailure === "hold_and_ask"`，写入结构化 `dependencyBlocked` 元数据并发送去重后的「3 选 1 依赖异常决策卡」，等候制作人决定「继续等上游修复 / 跳过该上游立即放行 / 一并取消」。

3. **Prompt 与关键路径增强**：
   - 修正 `scheduling-orchestrator.ts` L5401 / L5935 速查模板，显式补充 `localKey`、`dependsOn`、`dependsOnKeys`、`dependencySpec` 用法；
   - 在 `activeTicketSummary`（L5784 / L5286）增加紧凑后缀：`deps=[tkt-xxx,tkt-yyy]` 或 `kind=research|write`，让总控一目了然知道谁是只读调研、谁正在被等待；
   - 当待运行 `queued` 队列积压超出 `maxConcurrentWorkers` 时，按「下游依赖扇出数（是否为阻塞其它任务的关键路径节点）」赋予加权优先出队权重。

### 5.6 L4：控制面 API 与静谧极简 UI 呈现 `[推断]`

严格遵循 `docs/_ledger/CONSTRAINTS.md §1` 三栏极简布局与 `--gs-*` 主题令牌规范（不新增全局顶栏、不遮挡主区、不平铺杂项按钮）：

1. **HTTP 控制面接口扩展（`dispatch.routes.ts`）**：
   - `PATCH /api/projects/:projectId/scheduling/tickets/:ticketId/dependencies`：支持动态追加/移除 `dependsOn` 或调整 `barrier`（供制作人中途插单或清理失效依赖）；
   - `POST /api/projects/:projectId/scheduling/tickets/:ticketId/dependencies/force-release`：强制清除未完成阻塞前置并立即切入 `queued`（附审计留痕）。
2. **极简 UI 可见性补全（全量沿用 `--gs-*` 变量）**：
   - **进度胶囊（`ProjectDispatcherChatView` / `StudioGlobalDispatcherChatView`）**：当任务状态为 `waiting_deps` 时，在任务行胶囊状态位用平静的中性徽标展示 `等待前置 (1/3)`，避免被误解为“卡死不启动”；
   - **右侧检查栏（`ExecutionInspectorDrawer`）**：在工单详情卡片内折叠展示「前置依赖」列表（显示每个前置工单的状态圆点 + 标题跳转），并提供轻量操作「追加/移出前置」或「跳过前置立即执行」；
   - **任务看板与协作网**：`ProjectTaskKanbanBoard` 去除写死截断提示，清晰区分「等待前置」与「前置异常」；`ExecutionTraceNetworkView` 保留现有 `dependency` 边并在 `waiting_deps` 节点标注等待状态。

---

## 第六章：方案比选、分阶段落地路线与验收矩阵

### 6.1 方案选型对比 `[推断]`

| 方案路线 | 核心做法 | 优点 | 致命缺陷 / 风险 | 结论 |
| :--- | :--- | :--- | :--- | :--- |
| **路线 A：仅修总控 Prompt 与速查** | 只在 Prompt 模板加上 `dependsOn` 示例 | 改动最小（十余行） | 仍无意图防漏拦截、无 `snapshot_active` 屏障、轻模型依然可能口头承诺却漏参、删单放行与 30s 僵尸空转全在 | **不采纳**（治标不治本） |
| **路线 B：引入外部重型工作流引擎（Temporal / BullMQ 等）** | 抛弃自研 `EffectsQueue`，引入外部中间件或重型 DAG DSL | 生态工作流特性丰富 | 违背项目纯本地单机轻量化 SQLite + 自研 ACP 架构原则；与现有 Worktree / 三级合入漏斗割裂；运维复杂度飙升 | **不采纳**（过度工程） |
| **路线 C：四层渐进方案（推荐）** | 复用自研 ACP + SQLite 架构，补齐协议表达、意图与图校验、一等 `waiting_deps` 事件驱动及静谧控制面 | 零新增外部依赖；完美兼容既有 Worktree 与 L0-L2 漏斗；可分 P0/P1/P2 小步安全上线 | 需严谨补齐迁移脚本与状态机单测 | **★ 采纳推荐** |

### 6.2 分期落地路线建议（待制作人审阅拍板后拆单实施） `[推断]`

> **再次声明**：本工单仅输出调研与方案，以下分期路线暂未开始任何代码修改。

- **Phase P0（快速止血与核心护栏 · 最小爆炸半径）**：
  - 修复 `coord_route` / `global_coord_route` 速查模板漏列 `dependsOn` 与 `activeTicketSummary` 缺显示；
  - 协议补齐 `localKey + dependsOnKeys`、`dependencySpec.barrier`（`snapshot_active`）与 `explicitNoWait`；
  - 落地 **`auditDependencyIntent`** 确定性拦截器与 **`DependencyGraphValidator`**（含修补 `!dep` 静默放行漏洞、跨项目与环检测）。
- **Phase P1（事件驱动状态机 + 异常决策闭环 + UI 可见性）**：
  - 新增数据库迁移：扩展 `waiting_deps` 状态与 `scheduling_ticket_dependencies` 索引表；
  - 实现纯事件驱动 `DependencyEvaluator`，彻底消灭 `3s/30s` `EffectsQueue` 空转与重启 Step D 惊群；
  - 落地 `onFailure` 三策略（默认 `hold_and_ask` 生成 3 选 1 决策卡）及 `archive/delete` 级联通知；
  - 补齐 `update_deps` 控制面 API 与胶囊/检查栏的 `等待前置` 静谧 UI 展示。
- **Phase P2（高级调度优化与跨项目扩展）**：
  - 支持 `drain_writes` 动态排空屏障（含插单提醒与防饥饿机制）；
  - 落地 `WorkerSlots` 关键路径优先级加权出队；
  - 按需评估全局总控下的受控跨项目工单依赖与 `artifact_ready` 早期触发条件。

### 6.3 未来实施阶段的 TDD 验收测试矩阵 `[待验证]`

| 编号 | 验证场景（Red -> Green） | 预期验收断言 |
| :--- | :--- | :--- |
| **T1** | 还原 `tkt-b04a0a59` 场景：3 个编码工单 `running`，发送「当前任务做完后发布新版本」 | 若总控只写文字不传依赖，被 `auditDependencyIntent` 阻断；绑定 `snapshot_active` 或 3 个 ID 后新单进入 `waiting_deps`（0 槽位、0 Worktree），第 3 个工单 `merged` 后才基于最新 `HEAD` 拉起发布 Worker |
| **T2** | 纯调研旁路豁免：`1` 个编码单 + `1` 个纯调研单在跑，发版声明 `snapshot_active` (`write_tickets`) | 编码单合入后即触发发版，**不被纯调研单卡死**；调研单自身也不受「发布」词眼误阻断 |
| **T3** | 同批 DAG 拆单：`coord_route` 单次传入 `localKey: "a"`, `"b"`（依赖 `["a"]`）, `"c"`（依赖 `["a", "b"]`） | 事务内原子解析为真实 `ticketId` 边，`a` 先跑，`b` 等 `a` 合入后跑，`c` 等 `a+b` 全合入后跑 |
| **T4** | 图安全与幽灵依赖防护：自环、`A<->B` 互相依赖、无效 `depId`、上游被硬删 | 静态校验直接返回 `CYCLIC_DEPENDENCY` / `DEPENDENCY_NOT_FOUND`；上游删除触发下游告警而非静默放行 |
| **T5** | 上游异常处理：2 个前置之一 `failed` 或 `merge_blocked` | 下游停止空转，弹出包含「继续等待修复 / 跳过该项立即放行 / 一并取消」的 3 选 1 决策卡，用户拍板后精确响应 |
| **T6** | 满槽防死锁与重启恢复：10 个待依赖工单 + 3 个可跑上游工单（`maxConcurrentWorkers=3`），中途重启服务端 | 10 个 `waiting_deps` 工单零占槽位、重启后依然保持 `waiting_deps` 不抢跑；3 个上游正常抢占满槽并按序唤醒下游 |
| **T7** | 中途插单与显式逃生：发版单处于 `waiting_deps` 时追加新单并通过 `update_deps` 挂载；或明确说「不用等直接开跑」 | `update_deps` 后动态增加前置计数；明确说不用等且传 `explicitNoWait=true` 时允许立即并发开跑 |

---

## 第七章：待制作人拍板的 3 个关键决策（附推荐默认）

在正式启动任何代码改造前，以下 3 项产品调度行为规则直接影响日常研发体感，请制作人审阅拍板：

### 决策 1：下达「所有任务做完再发版」后，如果中途又临时插了新任务，应该怎么算？
- **选项 A（★ 推荐默认）：快照锁定当前所有「写/改代码」工单，排除纯调研单，且支持显式追加**  
  下单瞬间只锁定当时在跑的编码/构建/UI 改动工单（不会被纯调研/讨论任务拖累）；若之后临时插新修 Bug 任务想一起带上，总控/界面支持一键把它追加进发版等待清单。行为最稳定、不饿死发版。
- **选项 B：动态排空（只要项目里还有任何没完的写任务就永远顺延）**  
  完全不用操心追加，只要不停派新任务，发版就自动一直往后推；但连续修 Bug 时可能长时间发不出包，且容易忘了自己之前挂过一个发版单。
- **选项 C：锁定当前全部工单（包括纯调研与讨论类工单）**  
  最保守，但可能因为开了一个只读技术调研导致版本迟迟无法发布。

### 决策 2：等待的多个前置任务中，如果某一个失败、冲突停住或被人为停止了，下游怎么处理？
- **选项 A（★ 推荐默认）：暂停等待并弹 1 张 3 选 1 决策卡请制作人拍板**  
  既不会像现在这样悄悄卡死 30 秒空转，也不会擅自作废你精心安排的发布单或发出缺漏版本；由你秒选「继续等我修好它 / 跳过这一个先发 / 取消本次发布」。
- **选项 B：直接连带终止下游任务**  
  省心不弹窗，但可能 3 个任务好了 2 个、第 3 个只是网络波动或小冲突，发布单就被直接作废需要重说一遍。
- **选项 C：只要前置不再运行（无论成功还是失败）就自动跳过继续往下跑**  
  风险极高，容易在不知情的情况下把带缺陷或未合入的版本发布出去。

### 决策 3：面对「发版 / 提交 GitHub / 推远端」这类高危汇聚任务，系统的自动把关力度要多强？
- **选项 A（★ 推荐默认）：总控派单漏配前置时由引擎确定性打回自纠（不增加额外人工点击）**  
  一旦系统识别出「等做完再发布」意图却没绑前置，网关直接拦截让总控同轮自动补齐依赖再建单；前置都顺利合入后按原有信任级别直接执行发版，**零额外确认疲劳**。
- **选项 B：不仅拦截补齐前置，而且在所有前置合入后、正式发版前再弹一次「发版前最终确认卡」**  
  安全性最高，但即便你已经明确说“做完就自动发版”，依然必须再手工点一次确认才能启动。
- **选项 C：仅优化提示词引导，不启用代码级意图拦截**  
  实现最轻，但无法彻底杜绝轻量快模型偶发漏填 `dependsOn` 导致再次抢跑的风险。

---

## 第八章：三态证据账本与待验证清单

### 8.1 `[已实证]` 源码与运行态证据台账

| 证据编号 | 来源路径 / 控制面数据 | 关键实证内容 |
| :--- | :--- | :--- |
| **E1** | 只读 SQLite `scheduling_tickets` / `scheduling_assignments` / `dispatch_messages` / `studio_settings` | `tkt-b04a0a59` 创建于 `1797612375271`（`depends_on_json="[]"`，`base_git_ref=734fcd69...`），仅隔 `4.222s` 于 `1797612379493` 启动 `asg-c0d4ea57`；同期 `tkt-ff5862a7` / `tkt-8ebbc8bb` / `tkt-cd12b9d7` 均处于 `running`（`3/5` 槽位）；总控 `msg-6ba18e31-b` 文本承诺等待；全库 `178` 单中 `22` 单曾含非空依赖，`ExplorePlan` 与 `Hook` 实机使用 `0` 单 |
| **E2** | `apps/server/src/scheduling/scheduling-orchestrator.ts` L5401, L5784, L5935 | `coord_route` 与 `global_coord_route` Code-Mode 速查行未列出 `dependsOn`；`activeTicketSummary` 仅输出 `id \| status \| role \| title \| mandate` |
| **E3** | `apps/server/src/scheduling/scheduling-mcp-gateway.ts` L841, L1059 | `dependsOn` 仅存在无注释的 `{ type: "array", items: { type: "string" } }` 定义 |
| **E4** | `apps/server/src/scheduling/scheduling-engine.ts` L350-L417, L920-L1082, L2510-L2590, L2790-L3039 | `routeOne(accept)` 无任何环/存在性/意图检验；`deleteTicketPermanently` / `archiveTicket` 不通知下游；`reconcileInterrupted` Step D 复位所有 `queued` 的 `due_at`；仅 `createExpandedPlanTickets` 与 `createHookFollowupTicket` 支持自动依赖生成 |
| **E5** | `apps/server/src/scheduling/scheduling-orchestrator.ts` L1794, L6609-L6623, L8720-L8731 | `launch_assignment` 并发限制 `maxSlots + 1`；`if (dep && dep.status !== "merged")` 对不存在依赖放行；失败依赖每 `30_000ms`、在跑依赖每 `3_000ms` 抛 `EffectLaterError` 轮询重排；仅 `merged` 与 `retry` 触发 `wakeDependentTickets` |
| **E6** | `apps/server/src/services/dag-service.ts` L85-L410 & `apps/server/src/db/migrations/001_initial.sql` L163-L170 | 旧系统 `DagService` 具备 `task_dependencies`、DFS 环检测与 `done / artifact_ready` 检查，但未服务于 ACP 总控 `scheduling_tickets` |
| **E7** | `packages/protocol/src/super-agent-harness.ts` L389-L462 & `apps/server/src/scheduling/concurrency-policy.ts` L35-L123 | 已具备 `Explore` 写集防撞与 `isParallelResearchTicket` / `requiresUnityEditorExclusiveSerial`，但日常 `Auto` 轨道未联动 |
| **E8** | `packages/protocol/src/task-board.ts` L138-L156 & `apps/web/src/components/ProjectTaskKanbanBoard.tsx` L1944, L2103 & `ExecutionTraceNetworkView.tsx` L271, L419 | 看板已计算 `broken_dependency` 与截断展示 `前置:`，协作网支持 `dependency` 边；但 `ProjectDispatcherChatView` 与 `ExecutionInspectorDrawer` 未呈现依赖状态 |

### 8.2 `[推断]` 与 `[待验证]` 汇总

- **`[推断]` 核心判断**：
  1. 切换轻快模型（`deepseek-v4.1-flash-fast`）叠加速查模板漏列字段，是最近时期 `dependsOn` 使用率归零的直接诱因；
  2. 仅补充提示词无法保证 100% 不再抢跑，必须依赖协议级 `snapshot_active` 屏障 + 确定性 `auditDependencyIntent` 审计双保险；
  3. 用一等状态 `waiting_deps` 替代 `queued + EffectLaterError` 轮询，可彻底消除重排噪声、重启惊群与槽位死锁风险。
- **`[待验证]` 后续实施观测清单**（待 Phase P0–P2 落地后采集）：
  1. 上线后连续 30 轮包含顺序/汇聚语义的真实调度请求中，`auditDependencyIntent` 的精确拦截率与误杀率（目标：误杀率 `< 2%`，核心发版抢跑事件降为 `0`）；
  2. 引入 `waiting_deps` 后，服务重启与并发高峰期 `scheduling_effects` 的空转读写次数下降幅度；
  3. 多任务批次开启关键路径优先级加权前后，整批次总完成耗时（Makespan）与等待耗时变化。
