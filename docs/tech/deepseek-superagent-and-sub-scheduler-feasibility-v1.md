---
status: canonical
version: 1.0
supersedes: ""
superseded_by: ""
---

# 架构调研：DeepSeek SuperAgent 与「子调度者」层级编排可行性研究报告（v1）

> **调研基准日**：2026-12-11
> **关联工单**：`tkt-cc214aa9`（岗位：AI Architecture Research Analyst）
> **调研性质**：纯架构调研与可行性评估报告（零业务代码改动，为制作人后续架构拍板提供客观依据）
> **事实核查与证据标注口径**：
> - **`[仓库实证]`**：直接核验自当前 `/Volumes/FData/GameStudio` 源码、现行 `canonical` 文档与三账本；
> - **`[权威出处]`**：核验自公开官方仓库、工程博客或同行评议/预印本论文（文末附完整出处与链接）；
> - **`[待验证]`**：因缺少历史口头记录、未拉取外部仓库完整源码或尚未在本机做实测对照而暂无法 100% 证实的事项，均在文中与第七节显式单列，绝不编造。

---

## 一、执行摘要与核心结论

### 1.1 针对制作人核心诉求的直接结论

制作人指出的核心痛点——**「当前仅存在一个主调度者，但一个复杂任务本身需要多参与方协作，且同一任务内部存在继续调度的诉求」**——在 GameStudio 当前架构中**完全成立且根因清晰**。

但结合对 **DeepSeek SuperAgent（`deepseek-ai/dsh-superagent-prototype`）**、**Anthropic / Claude Code**、**Cognition (Devin)**、**Google DeepMind / MIT**、**UC Berkeley MAST** 及 **LangGraph / OpenAI Agents SDK / ByteDance DeerFlow 2.0** 的系统调研与实证数据，本报告给出以下明确结论：

1. **明确否决「常驻型二级子调度者 / 递归多级总控（Router-of-Routers）」**：
   - 即使是制作人关注的 **DeepSeek SuperAgent**，其宏观架构也**不是**「主调度套子调度」的多级常驻路由器，而是 **「单一薄 Router + 隔离 Worker 池 + Worker 内部有界 Subagent + 线程直通（Pass-through）」** `[权威出处]`；
   - Google DeepMind & MIT（`arXiv:2512.08296`）实证表明：无校验独立多代理错误放大高达 **17.2×**，即使引入集中校验层仍有 **4.4×** 放大，且在强顺序推理任务上多代理反而导致 **39%–70%** 性能退化 `[权威出处]`；
   - UC Berkeley MAST（`arXiv:2503.13657`）对 1,600+ 轨迹审计表明：多智能体框架失败率高达 **41%–86.7%**，其中 **76.5%** 源自系统设计与代理间失配而非模型智商不足 `[权威出处]`；
   - Anthropic 实测多代理 Token 消耗达普通对话的 **~15×**（单代理为 ~4×）`[权威出处]`，叠加 GameStudio 本地 `WorkerSlots`（默认 3 槽）并发上限，引入常驻二级子调度会直接诱发**槽位死锁、订阅额度飙升、合入管线碎片化与状态机爆炸**。

2. **应当分阶段补齐「任务内受控二次调度能力」（推荐：Phase 1 Plan-First 展开 → Phase 2 按需异步 Task Lead）**：
   - 真正导致制作人感到「单主调度不够用」的并非缺少第二个常驻总控，而是两项可精准修补的结构性断层 `[仓库实证]`：
     1. **盲控拆单盲区**：现行 `Superintend` 依硬约束禁读源码、禁出技术方案（`COORDINATOR_SANDBOX_POLICY` + `CONSTRAINTS.md` §5），因此无法对跨岗位大需求做基于代码的精准技术拆单；
     2. **任务内协同缺口**：现行 `WORKER_TOOLS` 仅 5 个工具，缺乏控制面可见的「受控子任务派生/跨岗位接力/盲评 QA 挂接」原语；虽然 ACP 权限层允许 Worker 调用 CLI 自带子代理，但这类子代理脱离 SQLite 持久化、脱离 `ExecutionInspectorDrawer` 协作网、无法跨 CLI/模型按 `taskType` 路由，也无法满足「作者不自评」。
   - 因此，最优路径不是造一个「重型二级总控」，而是**在不突破 `CONSTRAINTS.md` §5 总控边界的前提下**，走**两阶段渐进式演进**：
     - **Phase 1（近期首选 · 低风险高杠杆）——「Plan-First 两阶段规划展开」**：复杂多参与方任务先派发只读「规划 Worker」阅读代码/GDD 并输出结构化《子任务 DAG 契约》（含岗位、`taskType`、文件写边界、依赖关系与末尾独立盲评 QA 节点），经确定性校验/制作人一键确认后，由 `SchedulingEngine` 自动批量展开为标准 `scheduling_tickets`。复用 **95%+** 现行基础设施，**零槽位死锁风险**。
     - **Phase 2（按需演进 · 强约束封顶）——「任务内按需 Task Lead（有界二次调度，Depth ≤ 1）」**：若 Phase 1 仍无法覆盖「执行中途根据中间结果动态二次派单」的高频场景，再引入支持 `parent_ticket_id` 的 **Task Lead 模式**，但必须同时锁定 **5 条工程铁律**：① **深度硬封顶 `maxDepth = 1`**（子工单严禁再派孙工单）；② **异步挂起释放 `WorkerSlots`**（类 `waiting_human` 休眠，彻底根除槽位死锁）；③ **读/异构并行、强耦合代码写串行**（遵循 Cognition 原则，禁止两子工单并发改同一模块）；④ **控制面全透明 + Pass-through 直通**（子工单进 SQLite 与协作网、支持跨 CLI 路由，局部回报先由父工单汇总免打扰总控与制作人）；⑤ **预算与扇出硬上限**（默认单父工单 ≤ 4–6 子单，接入订阅额度护栏）。

### 1.2 四套备选方案一页纸对比

| 维度 | 方案 A：维持现状（单盲控 + 平铺 DAG + CLI 黑盒 Subagent） | 方案 B：常驻二级子调度 / 递归多级 Router | 方案 C：任务内按需 Task Lead（Depth ≤ 1 + 异步挂起 + Pass-through） | 方案 D：Plan-First 两阶段规划展开（只读规划 → 确定性 DAG 展开） |
| :--- | :--- | :--- | :--- | :--- |
| **综合推荐评级** | 仅作日常简单任务基线 | **明确否决（不推荐）** | **Phase 2 演进目标（有条件推荐）** | **Phase 1 近期首选（强烈推荐）** |
| **解决「盲控难拆复杂单」** | 否（总控禁读源码，易盲拆或全塞单单） | 部分解决，但新总控层边界与现行硬约束冲突 | **是**（Task Lead 可读源码，执行中动态再拆） | **是**（规划 Worker 可读源码，先出契约再展开） |
| **解决「多参与方跨 CLI 协同」** | 否（CLI 子代理锁死单一 Provider 且黑盒） | 理论可行，但协调税极高 | **是**（子工单走控制面 `taskType` 路由 + 独立盲评 QA） | **是**（展开工单原生走 `taskType` 路由 + 独立盲评 QA） |
| **工程复杂度与改动面** | 零改动 | **极高**（重写路由、权限、状态机、合并队列与 UI） | **中高**（新增 `parent_ticket_id`、挂起唤醒、集成分支/归并策略） | **低**（复现行 `dependsOn`、`EffectsQueue` 与 `MergeQueue`） |
| **失败传播与死锁风险** | 低（单单隔离） | **极高**（多级传话失真、循环互推、槽位死锁） | **可控**（前提：必须异步释放槽位 + 深度=1 + 写边界校验） | **极低**（无常驻父节点占槽，失败按 DAG 精准止损） |
| **Token / 订阅额度代价** | 1×–4×（单代理基线） | **15×–40×+**（多层常驻路由 + 反复转述） | 中高（仅对复杂复合单按需触发，受扇出上限约束） | **低中**（仅多 1 次只读规划消耗，无常驻协调者） |
| **与 `CONSTRAINTS.md` §5 兼容性** | 完全兼容 | 易冲突（需重新定义多层调度者边界） | **完全兼容**（总控仍零方案，技术拆解归属 Task Lead） | **完全兼容**（总控仍零方案，技术拆解归属规划 Worker） |

---

## 二、事实核查与 GameStudio 现状基线

### 2.1 仓库知识库检索核实（关于制作人此前「DeepSeek Super Agent」记录）

按照事实核查要求，本调研首先对当前仓库全量 `docs/`、`apps/` 与 `packages/` 检索关键词 `deepseek`、`super agent`、`SuperAgent`、`子调度` `[仓库实证]`：

1. **现行 `docs/` 检索结果**：
   - 仓库既有 `docs/` 中**不存在**记录制作人此前口头讨论 DeepSeek Super Agent 细节的专项纪要文档；
   - 唯一提及 DeepSeek 或 SuperAgent 的现行文档是 [`docs/tech/github-stars-ai-dev-research-v1.md`](github-stars-ai-dev-research-v1.md)（2026-12-09），其中收录了两个相关参考仓：
     - [`deepseek-ai/DeepSeek-R1`](https://github.com/deepseek-ai/DeepSeek-R1)（第 129、462–463 行，作为开源强推理基座模型与 Interleaved/Preserved Thinking 对照）；
     - [`bytedance/deer-flow`](https://github.com/bytedance/deer-flow)（第 49、223 行，标注为「长周期 SuperAgent Harness」，含子代理、沙箱、记忆、Skills 与姐妹评测工具 LLM Space）。
   - 另在服务端测试文件（`apps/server/tests/scheduling-concurrency.test.ts:83`、`apps/server/tests/scheduling-orchestrator-integration.test.ts:1940`）中仅出现本工单标题字符串作为并行纯调研测试夹具，不含架构描述。
2. **外部一手定位与核验结论**：
   - 经公开权威检索核实，DeepSeek 团队确实在 **2026 年 10 月 31 日** 开源发布了 **`deepseek-ai/dsh-superagent-prototype`**（DeepSeek Harness 团队，MIT 协议）并配套发布了设计文章 *"Exploring Super-agent Design: Towards a More Autonomous Agent System"* `[权威出处]`。
   - 该开源原型的核心概念（`Router`、`Worker`、`Ticket`、`Mandate`、`Admission`、`Git Worktree`、SQLite 持久化、Attention Budget）与 GameStudio 现行自研 ACP 调度架构呈现高度同源性（详见第三节逐项对照）。
   - **`[待验证]` 边界声明**：若制作人此前在本地聊天历史或口头交流中提及的「DeepSeek Super Agent」除 `dsh-superagent-prototype` 外还包含其他社区魔改实现或特定细节，因未沉淀至仓库 `docs/` 且本工单严禁越权扫描工作区外运行态数据库，本报告以公开可查的 `deepseek-ai/dsh-superagent-prototype` 架构为准，并在第七节列明待补充核实项。

### 2.2 GameStudio 现行调度架构实证剖析

通过对 [`docs/tech/scheduling-acp-architecture.md`](scheduling-acp-architecture.md)、[`docs/tech/coordinator-role-boundary.md`](coordinator-role-boundary.md)、[`docs/_ledger/CONSTRAINTS.md`](../_ledger/CONSTRAINTS.md) 及 `apps/server/src/scheduling/` 核心源码的核查，GameStudio 现行调度体系的真实边界如下 `[仓库实证]`：

```mermaid
flowchart TD
    Producer["制作人（单一对话主轴）"] --> FastRoute["tryDeterministicFastRoute<br/>(<1ms: /status /stop /retry / 人类回复直达)"]
    FastRoute -- "未命中" --> Superintend["唯一全局主调度 Superintend<br/>(COORDINATOR_SANDBOX_POLICY + 6通道 auditCoordinatorBoundary)<br/>禁读源码 / 禁Shell / 禁Subagent / 禁出技术方案"]
    Superintend -- "coord_route(accept/attach/stop/ignore)<br/>仅可指定平铺 dependsOn[]" --> Engine["SchedulingEngine + SQLite<br/>(scheduling_tickets / assignments / effects Outbox)"]
    Engine --> Queue["非阻塞 EffectsQueue + WorkerSlots(默认3槽 +1人机高优槽)"]
    Queue --> W1["Worker 1 (isolated_worktree / serial_shared)<br/>MCP: 仅 5 个 worker_* 工具<br/>ACP层允许 CLI 内部黑盒 subagent"]
    Queue --> W2["Worker 2 (isolated_worktree / 并行只读调研)<br/>依赖 dependsOn 须待上游 merged 才启动"]
    W1 -- "worker_request_merge" --> Merge["MergeQueueService (项目级单主干串行)<br/>L0 自动门禁 -> L1 Integrator -> L2 人工裁决"]
    W2 -- "worker_report(ready)" --> Superintend
    Merge -- "merged 触发下游依赖唤醒" --> Queue
```

#### 1. 现行架构已经具备的强项（不可破坏的既有资产）
- **确定性内核与断网自愈**：SQLite 事务内同步持久化 `scheduling_tickets`、`scheduling_assignments` 与 `scheduling_effects` Outbox，配套非阻塞 `EffectsQueue`、`failure-recovery.ts` 断网/鉴权消解与 `session/load` 续接（`apps/server/src/scheduling/scheduling-engine.ts`、`effects-queue.ts`、`failure-recovery.ts`）。
- **工具级 + 内容级双重沙箱**：`COORDINATOR_SANDBOX_POLICY`（`runtime-driver.ts:13-21`）在 ACP 协议层剥离总控的源码读写/Shell/Web/Subagent 能力，`auditCoordinatorBoundary`（`packages/protocol/src/coordinator-boundary.ts`）覆盖全部 6 条总控出口通道，杜绝总控「纸上谈兵乱定方案」。
- **工作区安全隔离与三级合入漏斗**：`WorktreeManager` 通过只读快照并发 Worktree + 串行 Git 元数据锁消除 `.git/index.lock` 竞态；`concurrency-policy.ts` 为纯调研工单提供只读并行豁免；`MergeQueueService` 通过 L0（`rebase` + `.gamestudio/gate.json`）→ L1（`Integrator`）→ L2（人工保留现场裁决）保障主干稳定。
- **零误杀活性监控与空闲休眠**：取消 Worker 固定超时，由 `WorkerActivityTracker` 实时追踪 `liveActivity`；对 `waiting_human` 引入 `waitingHumanHibernateMs` 空闲休眠，自动释放驻留进程与 `WorkerSlots`（`scheduling-acp-architecture.md` §3、§5.3）。

#### 2. 现行架构造成制作人痛点的两大结构性断层（Root Cause）

核查源码可见，制作人感受到的「单主调度者难以支撑复杂多参与方任务」源自两个互相咬合的结构性限制 `[仓库实证]`：

| 结构断层 | 代码级证据 | 实际工程后果 |
| :--- | :--- | :--- |
| **断层 1：「盲控总控」无法做基于代码实情的细粒度拆单** | `runtime-driver.ts:13-21` 禁止总控读文件/跑 Shell；`CONSTRAINTS.md` §5 与 `coordinator-role-boundary.md` 禁止总控输出技术方案、架构拓扑或实现拆分；`scheduling-orchestrator.ts:1527-1536` 中 `dependsOn` 仅支持前置工单 `merged` 后的粗粒度串行 | 当制作人提出复合需求（例如「做一套完整装备强化系统：策划配置表 + 美术图标 + 协议/后端 + 前端 UI + QA 实机验证」）时，总控既不能读代码判断改动面，也不能设计拆分路径。它只能二选一：① 全部塞进 1 个巨型 Worker 工单；② 盲猜一份极易错配的静态 `dependsOn` 列表 |
| **断层 2：「单工单内部」缺少受控、透明、跨 CLI 的二次协同原语** | `scheduling-mcp-gateway.ts:273-328` 显示 `WORKER_TOOLS` 仅含 `worker_read_context`、`worker_report`、`worker_handback`、`worker_request_merge`、`worker_check_inputs`；`types.ts:89-122` 的 `SchedulingTicket` 无 `parentTicketId` 或子任务模型；`acp-client.ts:175` 虽放行 Worker 调用 CLI 原生 `SUBAGENT_KINDS`，但完全脱离控制面 | 巨型工单落入单个 Worker 后陷入三难：① **独自硬扛**：上下文迅速膨胀、单一模型同时兼任策划/美术/前后端/测试、违背「作者不自评」；② **调用 CLI 内部黑盒 Subagent**：不落 SQLite、不在 `ExecutionInspectorDrawer` 协作网可见、不受 `WorkerSlots` 与订阅额度监控、被锁死在同一个 CLI/Provider 内无法按 `taskType` 路由给不同专家模型；③ **调用 `worker_handback`**：只能把*后续追加的越界消息*退回同样盲控的 `Superintend`，无法主动发起任务内多参与方协作 |

---

## 三、DeepSeek SuperAgent 架构深度拆解与对照

### 3.1 `dsh-superagent-prototype` 核心机制核查

根据公开资料对 **`deepseek-ai/dsh-superagent-prototype`**（2026-10-31 开源，基于 DeepSeek Harness `dsh` 与 **Cordis** 插件化底座，配套文章 *"Exploring Super-agent Design: Towards a More Autonomous Agent System"*）的核查，其核心设计并非「多级嵌套总控」，而是围绕**解决人类注意力瓶颈（Human Attention Scarcity，人类通常难以并行盯守超过 3–5 个交互式 Agent 会话）**构建的操作系统式事件驱动双层架构 `[权威出处]`：

```mermaid
flowchart LR
    Events["外部事件流<br/>(GitHub Issue / PR / CI / Feishu IM)"] --> Admission["Admission Matrix 准入矩阵<br/>(Fast Path 程序过滤 + 权限校验)"]
    Admission -- "噪音丢弃" --> Drop["静默忽略"]
    Admission -- "新需求 / 需全局裁决" --> Router["dsh-superagent-router<br/>(薄常驻路由 / 轻模型 / 不写代码 / 管理注意力预算)"]
    Admission -- "已绑定线程的后续回复<br/>Pass-through 线程直通" --> WorkerA
    Router -- "创建 Ticket + 不可变 Mandate" --> WorkerA["dsh-superagent-worker A<br/>(隔离 Git Worktree / 强模型 / 全工具 / 绝不直面人类)"]
    Router --> WorkerB["dsh-superagent-worker B<br/>(隔离 Git Worktree)"]
    WorkerA -- "@deepseek-ai/dsh-tool-subagent-control<br/>waitForTreeWork / listDescendants" --> Sub1["局部 Subagent 1<br/>(探索 / 单测 / 局部重构)"]
    WorkerA --> Sub2["局部 Subagent 2"]
    WorkerA -- "仅在需人工决策或 PR 就绪时上报" --> Router
```

其 6 项核心设计机制如下 `[权威出处]`：

1. **严格的「薄 Router + 隔离 Worker」双层宏观拓扑**：
   - `dsh-superagent-router` 是唯一面向人类与外部事件流的常驻协调者，使用较轻模型且限制重型执行工具，**自身绝不写代码**，负责维护全局工单视图与**注意力预算（Attention Budget）**；
   - `dsh-superagent-worker` 按 Ticket 派生，独占隔离会话与独立 Git Worktree，配强推理模型与完整 Shell/LSP/MCP 工具，**绝不直接向人类刷屏发言**，仅向 Router 回报阻塞提问或最终可审查交付物（如 PR）。
2. **准入矩阵（Admission Matrix）与不可变授权范围（Immutable Mandate）**：
   - 在唤醒昂贵 LLM 之前，先由程序化规则（`src/policy.ts`）执行 Fast Path 过滤与发送者鉴权；
   - 准入立项后生成不可变 `Mandate`，硬性锚定任务边界以防多轮对话中的范围蔓延（Scope Creep）。
3. **Worker 内部有界 Subagent 委派（`@deepseek-ai/dsh-tool-subagent-control`）**：
   - 当某个 Worker 执行重型任务遇到可局部并行或高噪音的子工作（如全仓探索、测试执行、局部重构）时，可经由 DSH 核心子代理控制工具动态派生子智能体，并由父 Worker 通过 `waitForTreeWork`、`listDescendants` 跟踪子树生命周期；
   - **关键点**：子智能体隶属于父 Worker 的上下文压缩与执行加速机制，**不具备独立对外发单或绕过父 Worker 提交主干的权力**；宏观上仍是「一 Router + 多 Worker」，而非在 Router 与 Worker 之间再架设一层常驻「子调度总控」。
4. **线程直通机制（Pass-through Subscription）**：
   - 一旦某 Worker 接管特定外部线程（如某 GitHub PR 或特定讨论串），该线程后续的评论、CI 反馈与追问将**绕过中央 Router 的 LLM 评估循环，直接投递给对应 Worker**；
   - 据公开架构评估与消融分析报道，Pass-through 机制大幅削减了高频多轮交互中中央 Router 的 Token 开销与路由延迟 `[权威出处]`。
5. **非阻塞异步运行与投机执行（Speculative Execution）**：
   - 长耗时 Shell 命令短超时（如 5 秒）后自动切入后台作业，避免阻塞 Worker 接收外部更新；
   - 面对高噪音环境中的低确定性报错，支持「后台静默复现与修复尝试」策略——仅在成功且高置信度时才呈交人类验收，否则保持静默以保护人类注意力。
6. **存算分离、状态持久化与上下文溢出管理**：
   - 采用 SQLite 持久化会话状态与任务依赖，搭配 Cordis 插件化架构；在设计理念中探讨了 Inline vs. Spill 上下文分层与 Chain of Recall 历史召回机制。
   - **重要官方免责声明**：DeepSeek 在仓库 README 中明确指出 `dsh-superagent-prototype` 属于**研究参考原型而非生产级产品**，其公开代码与设计文章中的部分前瞻构想存在差异（部分高级特性属于未来探索方向）`[权威出处]` `[待验证]`。

### 3.2 关键对照：DeepSeek SuperAgent vs. GameStudio 现行架构

| 架构要素 | DeepSeek `dsh-superagent-prototype` `[权威出处]` | GameStudio 现行 ACP 调度架构 `[仓库实证]` | 差距诊断与启示 |
| :--- | :--- | :--- | :--- |
| **顶层总控定位** | 单一薄 `Router`，不写代码，管理注意力预算 | 单一 `Superintend`，禁读代码/禁出方案，管理派单与回报 | **高度一致**，GameStudio 的 6 通道 `auditCoordinatorBoundary` 内容拦截甚至更严格 |
| **快速过滤路径** | Admission Matrix（Fast/Slow Path） | `tryDeterministicFastRoute`（`<1ms` 拦截 `/status /stop /retry` 与人类直达回复） | **已对标** |
| **任务隔离与授权** | `Ticket` + 不可变 `Mandate` + Git Worktree | `scheduling_tickets` + `mandate` + `.gamestudio/worktrees/` + `worker_handback` | **已对标**（GameStudio 还额外具备只读快照并发 Worktree 与 L0/L1/L2 合并漏斗） |
| **事件直通（Pass-through）** | Worker 绑定线程后后续事件绕过 Router 直达 Worker | 仅对单 `waiting_human` 人类回复做确定性直达；常规追单仍需唤醒总控做 `attach` 判定 | **有借鉴空间**：对明确归属某复合任务的内部子回报与局部追单，应免于反复唤醒全局总控 |
| **任务内二次调度（Subagent / 子工单）** | Worker 可经 `dsh-tool-subagent-control` 派生受追踪子树（`waitForTreeWork` / `listDescendants`） | ACP 权限层放行 CLI 内部黑盒 Subagent，但**控制面无任何追踪、持久化、槽位控制与跨 CLI 路由** | **核心差距所在**：需要的是「受控、透明、可跨 CLI 路由的任务内子工作编排」，而非新增第二层常驻 Router |
| **多岗位异构模型协同** | 以单一代码仓库的软件工程为主 | **游戏研发强跨岗位特征**：策划/美术/音频/前后端/QA 需差异化 CLI 与订阅模型路由（`taskType`） | **GameStudio 独有诉求**：纯 CLI 内部同质 Subagent 无法满足跨岗位异构模型协同与独立盲评 QA |

> **核心洞见**：制作人回想 DeepSeek SuperAgent 时直觉非常敏锐——**DeepSeek 的确解决了「任务内部再派生子代理」的局部执行与「Pass-through 减负中心路由」问题，但它恰恰没有做成重型「多级常驻子调度器」**。而 GameStudio 因为叠加了「**总控禁出技术方案**」和「**游戏研发跨岗位多模型协同**」两大特有约束，单靠 CLI 内部黑盒 Subagent 是不够的，必须在控制面层做轻量补位。

---

## 四、业界多智能体分层编排范式横向对比（证据驱动）

为避免凭直觉拍板，本节系统梳理 2024–2026 年业界 6 组最具代表性的工程实践与实证论文，重点核查**适用条件、协同收益、工程复杂度、失败传播与成本代价**。

### 4.1 权威实践与实证证据摘要

#### 1. Anthropic：Orchestrator-Workers 与 Claude Code 的三态分化 `[权威出处]`
- **《Building Effective Agents》**（2024-12-19）：将「Orchestrator-Workers」定义为面向*无法预先静态列举子任务*（如跨多文件编码、开放检索）的动态委派模式，但明确警告开发者**优先使用最简单可行的单代理或确定性工作流，仅在可度量收益显著高于成本时再引入多代理**。
- **《How we built our multi-agent research system》**（2025-06-13）：
  - **收益**：在开放式深度研究评测中，以重模型（Opus）做 Lead Orchestrator、轻快模型（Sonnet）做并行 Subagents，较单 Opus 代理得分提升 **90.2%**；子代理的核心数学价值在于**上下文压缩（Compression）**——用隔离窗口消化海量检索噪音，仅向上回传高密度摘要。
  - **代价**：单代理工具循环约消耗普通对话 **4×** Token，而多代理系统平均消耗高达 **~15×** Token；因此 Anthropic 明确强调必须通过 **Effort-Scaling Rules（力度缩放规则）** 硬约束编排者「何时不该派生子代理」，否则简单任务也会引发成本失控。
- **Claude Code 的 Subagents / Nested Subagents / Agent Teams 分化**（2026）：
  - **Subagents（1 层父子）**：隔离上下文、仅向父级回报、不可横向通信，适合高噪音子任务与低成本模型分流；
  - **Nested Subagents（v2.1.172+）**：允许子代理递归派生，但设置了 **5 层硬深度上限**并强制依赖 OpenTelemetry（`agent_id` / `parent_agent_id`）全链路追踪；
  - **Agent Teams（Team Lead + 自主平级 Teammates）**：基于本地共享任务列表与文件邮箱实现点对点协作，适用于跨层并行（前端/后端/测试各自独占文件），但官方明确标注其**协调开销与 Token 消耗远高于单会话和普通子代理**。

#### 2. Cognition（Devin）：《Don't Build Multi-Agents》与 2026 修正原则 `[权威出处]`
- **Walden Yan（Cognition 联合创始人，2025-06-12）** 发表行业里程碑文章 *"Don't Build Multi-Agents"*，随后在 **2026-04** 发布跟进文章 *"Multi-Agents: What's Actually Working"*：
  - **两大核心风险**：① **传话筒失真（Game of Telephone）**：跨独立上下文窗口交接时，细微环境线索与中间推理不可逆丢失；② **隐式决策冲突（Implicit Decisions Conflict）**：每一个动作都隐含风格与设计假定——文中著名的 *Flappy Bird* 案例指出，若两个并行子代理分别写复古马里奥风背景与不匹配的物理小鸟，最终合入者拿到的是无法缝合的拼装残骸。
  - **工程铁律**：软件工程优先打磨单代理的**上下文工程（Context Engineering）**；多代理仅在「**多路只读情报收集/审查 + 单线程写执行（Single-threaded for writes）**」或写范围严格正交的狭窄边界下才能稳定工作。

#### 3. Google Research / DeepMind / MIT：《Towards a Science of Scaling Agent Systems》`[权威出处]`
- **Kim et al.（`arXiv:2512.08296`，2025-12-09 首版，2026-04-08 v3 修订）** 对 5 种经典拓扑（单代理、独立多代理、集中式、去中心化、混合式）进行了大规模定量缩放实验：
  - **拓扑决定错误放大倍数**：缺乏中间校验的独立多代理将早期微小失误级联放大高达 **17.2×**；引入集中式协调/校验瓶颈可将放大倍数压低至 **4.4×**（但依然显著高于单代理）；
  - **任务结构匹配决定正负收益**：集中式多代理在高度可拆解、可并行任务上最高提升 **~80%**；但在**强顺序、强状态耦合推理任务上反而导致 39%–70% 的性能暴跌**；
  - **能力饱和天花板（~45% Ceiling）与工具-协调权衡**：当单前沿模型基线准确率已超约 **45%** 时，强行叠加多代理协作的边际收益递减甚至转负；且在固定 Token 预算下，**重工具调用型任务**（恰好对应软件/游戏编码！）受多代理协调税伤害最重。

#### 4. UC Berkeley MAST：《Why Do Multi-Agent LLM Systems Fail?》`[权威出处]`
- **Cemri, Stoica, Zaharia, Gonzalez 等（`arXiv:2503.13657`，2025-03）** 人工精标分析 7 大开源多智能体框架（MetaGPT、ChatDev、HyperAgent、OpenManus、AppWorld、Magentic-One、AG2）的 **1,600+ 条真实轨迹**（标注一致性 $\kappa = 0.88$）：
  - **触目惊心的失败率**：主流多智能体框架端到端失败率介于 **41% 至 86.7%**；
  - **三大结构性故障归因（14 种模式）**：
    1. **系统设计缺陷（~44.2%）**：步骤重复（单项最高 ~15.7%）、不清楚终止条件、违背任务/角色规格、历史上下文丢失；
    2. **代理间失配（~32.35%）**：推理与行动不一致（~13.2%）、集体跑偏、缺信息不提问瞎猜、忽视同伴意见、隐瞒已发现的关键信息；
    3. **任务验证失效（~23.5%）**：错误背书有 Bug 的产物（~9.1%）、跳过验证（~8.2%）、子任务未完即过早宣布成功。
  - **关键启示**：多智能体失效的主因不是基座模型不够聪明，而是**缺乏确定性状态机、明确终止契约与独立验证闭环**。贸然再叠加一层 LLM 调度者，只会直接放大前两类（合计 76.5%）故障。

#### 5. LangGraph Hierarchical Supervisor vs. OpenAI Agents SDK（`Agent.as_tool` / Handoffs）`[权威出处]`
- **LangGraph Hierarchical Agent Teams**：基于显式状态图（StateGraph）实现「顶层 Supervisor → 子团队 Supervisor → Worker」及验证循环，擅长复杂多向审核流与检查点时间旅行，但需维护沉重的图状态 Schema 与跨子图跳转逻辑；
- **OpenAI Agents SDK**：明确区分 **`Agent.as_tool()`（工具化封装）** 与 **`Handoff`（对话权永久移交）**——前者由主代理保持对话所有权，把专家代理当同步/异步工具调用并回收文本结果，大幅降低语气割裂与状态失控风险；后者适用于明确分流（如售前转售后），但在研发长任务中易导致全局目标遗忘。

#### 6. ByteDance DeerFlow 2.0 SuperAgent Harness 与制作人收藏生态 `[权威出处]` `[仓库实证]`
- 制作人已在 GitHub 星标 [`bytedance/deer-flow`](https://github.com/bytedance/deer-flow)（[`github-stars-ai-dev-research-v1.md`](github-stars-ai-dev-research-v1.md) 第 49 行）：DeerFlow 2.0 采用 **Lead Agent + 线程隔离 Subagent Fan-out + 独立 Docker 沙箱 + 渐进式 `SKILL.md` 按需加载 + 激进上下文压缩**，本质依然是**两层扁平扇出**，把精力重投在沙箱执行与上下文卫生上，而非嵌套多层经理节点。
- 制作人同样星标的 `oh-my-opencode-slim`（Oracle 跨阶段独立评审）与 `effekseer-vfx-skill`（独立盲审 + 防篡改证据链）共同印证：**跨角色多参与方协作的最高 ROI 不在「多个人同时改同一个代码文件」，而在「规划/实现/盲评验收的职责分离」**。

### 4.2 六维编排范式全景对比矩阵

| 编排范式 | 代表实现 | 适用任务形态 | 协同收益 | 工程复杂度 | 失败传播风险 | Token / 额度代价 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **1. 单一强代理 + 上下文工程** | Devin 主循环、GameStudio 单 Worker | 强耦合代码实现、单模块 Bug 修复、明确小需求 | 连续上下文零失真，强顺序任务最优 | 低 | **最低（1× 基线）** | ~4× 普通对话 |
| **2. 单薄 Router + 扁平 Worker 池（±局部 Subagent）** | DeepSeek `dsh-superagent-prototype`、GameStudio 现行引擎 | 多独立工单并行、长周期异步项目推进、人类注意力减负 | 极高（释放人类并发上限，隔离工单污染） | 中 | 低（Worktree + 门禁隔离） | 随并行工单线性增长 |
| **3. Plan-First 规划展开（两阶段静态 DAG）** | Spec→Plan→Task DAG、Superpowers 流水线 | 跨岗位复合功能（策划+美术+前后端+盲评 QA）、边界可先验切分的大任务 | **高**（兼得源码级精准拆单 + 跨 CLI 路由 + 零父节点占槽） | **低中**（复现行 DAG 与合入漏斗） | **低**（确定性引擎控依赖与门禁） | 规划 1 次 + 各子单 1×（无常驻经理税） |
| **4. 任务内有界 Task Lead（Depth ≤ 1，异步挂起）** | DeerFlow 2.0 Fan-out、OpenAI `as_tool`、受控版 Claude Subagent | 探索中动态发现新子任务、多轮跨角色往复集成的复杂史诗任务 | **高**（支持中途动态再调度 + Pass-through 免扰总控） | **中高**（需父子状态机、槽位休眠释放、集成分支） | **中**（集中校验压在 ~4.4× 以内，须严控写隔离） | 中高（~6×–15×，需扇出上限与 Effort-Scaling） |
| **5. 平级 Agent Teams（共享任务板 + 自由邮箱）** | Claude Code Agent Teams | 高度自主、跨层平行攻关、多假设竞争调试 | 特定强探索场景高 | 高（需防抢锁、防各自为政、防风格漂移） | **高**（接近去中心化，缺乏硬写边界易冲突） | **极高**（多长驻窗口并跑） |
| **6. 常驻多级/递归子调度（Router-of-Routers）** | LangGraph 多层嵌套 Supervisor、无界递归 Subagent | 仅限极少数超大规模组织仿真/科研实验 | **在代码工程中常为负收益**（顺序任务退化 39%–70%） | **极高** | **极高（MAST 41%–86.7% 高发区）** | **失控级（15×–40×+）** |

---

## 五、GameStudio 场景深度可行性评估：到底要不要「子调度者」？

### 5.1 游戏研发任务四象限分型（什么时候真需要二次调度？）

游戏开发与普通纯 Web CRUD 有本质区别：它天然跨 **策划数值（Design）— 美术/音频资产（Art/Audio）— 协议与前后端/引擎逻辑（Tech）— 实机试玩与验收（QA）** 四个异构专业域。按任务耦合度与跨岗位维度划分四象限：

1. **象限 I：单岗位常规需求 / 明确缺陷修复（估计占日常 60%+）**
   - 例如：修复右侧抽屉开合逻辑、新增一个 API 字段、调整某项 UI 间距。
   - **判断**：**绝对不要子调度**。直接由 `Superintend` 派发 1 张标准 Worker 工单单线程闭环即可，遵循 Cognition 与 DeepMind 的基线原则。
2. **象限 II：广度只读调研 / 多维审计 / 并行无写冲突资产生成**
   - 例如：跨多个竞品/框架的技术调研、同时从安全/性能/架构三个视角代码审查、批量生成多套独立图标或策划配置草稿。
   - **判断**：**极适合有界扇出（Fan-out）**。零写冲突、上下文压缩收益最大（Anthropic +90.2% 场景）。
3. **象限 III：跨岗位复合功能 / 端到端垂直切片（游戏研发最核心痛点）**
   - 例如：「做一套完整的背包与装备合成系统（策划规则表 + 图标/UI 视觉规范 + 协议/前后端实现 + 独立 Playwright 实机盲评 QA）」。
   - **判断**：**这是引入受控「任务内二次编排」的最高价值刚需场景**。原因在于：① `Superintend` 禁读源码、禁出方案，无法在受理瞬间做好精准技术拆单；② 四个岗位需要不同的 CLI/模型路由（`taskType`: `design` / `art_audio` / `coding` / `frontend_ui` / `qa_verify`）；③ QA 必须作为独立干净上下文执行**盲评验收（作者不自评）**。
4. **象限 IV：强耦合核心架构重构 / 单模块疑难并发排障**
   - 例如：重构 `SchedulingOrchestrator` 状态机核心锁逻辑、定位偶发内存泄漏。
   - **判断**：**严禁多写者并行子调度**。高度符合 DeepMind「强顺序推理退化 39%–70%」与 Cognition「隐式决策冲突」禁区；应由单一高阶模型（T3）Worker 在完整连续上下文中独占完成，仅在末尾挂接 1 个独立只读 Review/QA 工单即可。

### 5.2 与 GameStudio 现行硬约束和基础设施的 5 大工程冲突点（架构排雷）

如果决定引入任何形式的「任务内子调度」，以下 5 个源自 GameStudio 真实代码的工程陷阱**必须在设计阶段硬性前置解决** `[仓库实证]`：

#### 陷阱 1：`WorkerSlots`（默认 3 槽）导致的经典槽位死锁（Slot Deadlock）
- **现行代码**：`apps/server/src/scheduling/worker-slots.ts:14` 默认 `maxSlots = 3`（仅对 `priorityHuman` 预留 `+1` 溢出槽）。
- **致命风险**：如果一个「子调度者 / Task Lead Worker」以常驻会话形态占用 1 个 `WorkerSlot`，并同步阻塞调用类似 `waitForSubTickets()` 等待 2–3 个子工单完成，那么只要同时运行 3 个 Task Lead 工单，全部 3 个槽位都会被等待中的父节点占满，**所有子工单永久卡在 `queued`，系统立即死锁**！
- **硬性解法**：
  - 方案 D（Plan-First 展开）天然无此问题——规划 Worker 产出 DAG 契约后即正常结束并释放槽位，再由引擎按序调度子工单；
  - 方案 C（Task Lead 模式）必须采用**状态机异步休眠（Suspend/Resume）**：当 Task Lead 派生子工单后，父工单立即转入 `waiting_subtickets` 状态，**立刻调用 `slots.release(parentId)` 并休眠/回收会话（完全复用现有 `waitingHumanHibernateMs` 机制与 `session/load` 恢复能力）**；待全部子工单到达终态后，由 `EffectsQueue` 确定性唤醒父工单进行验收汇总。

#### 陷阱 2：Git Worktree 嵌套与 `MergeQueueService`（L0/L1/L2）单主干合入冲突
- **现行代码**：`WorktreeManager` 为每张 `isolated_worktree` 工单从目标主干创建分支 `gs/ticket/<shortId>-<slug>`，最终经项目级串行 `MergeQueueService` 跑 `.gamestudio/gate.json` 合入 `main`。
- **致命风险**：若某大任务被拆成 3 个子工单（如协议子单 + 后端子单 + 前端子单），如果各自独立往 `main` 提交，会出现**半成品合入污染主干**或**上游未合入导致下游在旧主干上无法编译通过门禁**。
- **硬性解法**：
  - **路径 1（适合方案 D）**：显式利用已有 `dependsOn` 串联「协议 → 后端 → 前端 → 盲评 QA」，要求每张前置子单本身保证类型检查与单测独立通过（原子可合入增量），后置子单在上一单 `merged` 后自动从最新主干切 Worktree（零新基础设施改动）；
  - **路径 2（适合方案 C 强协同大特性）**：为父工单分配一条**特性集成分支（Feature Integration Branch，如 `gs/epic/<parentShortId>`）**，所有写代码子工单基于该集成分支派生 Worktree 并先行归并回集成分支，待父工单汇总并通过独立盲评 QA 后，再作为**单一原子变更**进入主干 `MergeQueueService`（守住 Cognition 的「单一最终提交权」原则）。

#### 陷阱 3：`CONSTRAINTS.md` §5 总控边界红线的合规性
- **现行约束**：`Superintend` 严禁产出任何技术方案、架构拓扑或实现拆分。
- **架构合规判断**：无论采用方案 D（规划 Worker）还是方案 C（Task Lead），**「阅读源码、做出技术拆解、定义子任务契约」的权力全部严格留在下游工单侧，而非回流给 `Superintend`**。`Superintend` 依然保持极薄、盲控、零方案：它只负责识别「这是一个需要跨岗位协作的复合需求」，将其受理给规划 Worker 或复合任务入口，并把最终需人类拍板的决策卡/交付摘要转呈制作人。**100% 兼容且强化 `CONSTRAINTS.md` §5**。

#### 陷阱 4：订阅额度膨胀与 FinOps 治理冲突
- **现行背景**：制作人刚刚拍板推进「左下角订阅额度使用范围指示器」（`tkt-ef902a9c` / `CONSTRAINTS.md` §1），说明本地多 CLI 订阅额度是明确且敏感的稀缺资源。
- **硬性解法**：借鉴 Anthropic **Effort-Scaling Rules**，必须设置三道硬护栏：① 默认关闭自动二次派单，仅对高复杂度/跨岗位复合任务启用；② 硬性限制单父任务扇出上限（如默认 `maxSubTickets = 4`，最高可配 `6`）与总尝试轮数上限；③ 在右侧检查栏 `ExecutionInspectorDrawer` 协作网中聚合展示「父任务 + 全部子工单」的 CLI/模型分布与耗时，避免隐形烧额度。

#### 陷阱 5：防死循环与错误传播防护（对抗 MAST 14 类故障）
- 针对 UC Berkeley MAST 揭示的高发故障，任何二次调度机制必须内嵌**确定性工程约束**而非口头提示词：
  - **深度锁死 `maxDepth = 1`**：`SchedulingEngine` 硬拒绝任何已有 `parentTicketId` 的工单再调用派生工具（零递归爆炸风险）；
  - **写范围正交声明（Disjoint Write Scope）**：并行写代码子工单必须声明预期修改目录/文件集合，控制面确定性检测交集——**有文件交集则强制转为串行 `dependsOn`，禁止并行盲写冲突**；
  - **防乒乓退单继承**：复用现有 `handed_back_triggers` 机制，子工单阻塞或越界上报父级（而非绕过父级骚扰全局总控），失败达上限自动暂停并生成 `humanAction` 决策卡交由制作人裁决；
  - **强制独立盲评 QA 终验**：对照 [`github-stars-ai-dev-research-v1.md`](github-stars-ai-dev-research-v1.md) P0 建议，跨岗位写代码复合任务的最后一步应默认挂接独立只读/测试上下文的盲评 QA 子工单（仅接收 Rubric、交付路径、构建/测试证据，不继承实现者推理链），消除 MAST 中占比 23.5% 的「验证失效与过早宣称成功」。

### 5.3 推荐分阶段演进路线图

综合协同收益、风险可控度与 GameStudio 当前工程基线（56 套件 372 用例全绿、ACP 调度引擎刚刚完成 14 轮加固），本报告强烈建议采取**「先轻量闭环、再按需升级」的三步走路线**，而非一步到位重构为重型多级总控：

```mermaid
flowchart LR
    P0["Phase 0（立即可用 · 零代码变动）<br/>规范化两段式人工/总控协同约定<br/>规划调研单 -> 确认后按 dependsOn 派发 -> 独立盲评 QA"] --> P1["Phase 1（近期首选 · 方案 D）<br/>Plan-First 结构化拆单展开<br/>只读 Planner Worker 产出 DAG 契约<br/>引擎确定性校验（含写集防冲突）-> 自动展开标准工单"]
    P1 -- "仅当实测高频出现<br/>『执行中途需动态再调度』瓶颈时触发" --> P2["Phase 2（按需演进 · 方案 C）<br/>任务内有界 Task Lead（Depth ≤ 1）<br/>parent_ticket_id + waiting_subtickets 休眠释槽<br/>+ 特性集成分支 + 局部事件 Pass-through"]
```

#### Phase 0（当前立即可落地，零架构改动）
- 在现有调度体系下，针对跨岗位大需求，制作人/总控先立 1 张**只读规划/架构调研单**（可并行于脏主干，已在 `tkt-39ca777f` 打通），由研发/策划 Worker 读代码产出明确的分岗位清单与验收口径，制作人拍板后再由总控按 `dependsOn` 派发后续工单与独立 QA 单。
- 若后续需提升透明度，可仅对现有 CLI 内部 Subagent 的 `session/update` 事件做只读日志折叠展示，不强行接管其内部协议。

#### Phase 1（近期推荐首期工程落地 · 方案 D：Plan-First 结构化展开）
- **最小增量设计**：
  1. 在 `@gamestudio/protocol` 定义结构化 **Sub-Plan DAG 提案 Schema**（包含子工单列表：`key`、`title`、`roleLabel`、`taskType`、`mandate`、`writeScope[]`、`dependsOnKeys[]`、`verificationCriteria`、`isBlindQa`）；
  2. 为只读规划型 Worker 增加 1 个可选提交能力（或在 `worker_report(ready)` 附带结构化提案）；
  3. 服务端确定性校验器自动检查：无环 DAG、子单数 `≤ maxSubTickets`、并行写子单 `writeScope` 无交集（有交集自动补依赖边）、符合 `CONSTRAINTS.md`；
  4. 按项目信任级别（`confirm_every_step` / `key_decisions` 弹出制作人一键确认卡；`full_auto` 自动执行），由 `SchedulingEngine` 批量生成带真实 `dependsOn` 的标准工单并自动推进，末尾可选自动追加独立盲评 QA 工单。
- **为何作为首期最优**：**100% 解决「Superintend 盲控不会拆复杂技术单」与「跨岗位多 CLI 路由 + 独立盲评 QA」两大痛点，且零槽位死锁、零 Worktree 嵌套复杂度、零常驻经理 Token 税**。

#### Phase 2（按需演进 · 方案 C：异步休眠式 Task Lead，有界 Depth ≤ 1）
- **触发条件（用实测数据而非臆想决定是否启动）**：若 Phase 1 上线运行一段时间后，实测发现大量游戏开发任务**无法提前静态拆完**（例如：必须等美术 Worker 出图后，Task Lead 看了实际像素/尺寸才能动态决定下一步派哪个程序/特效子单；或 QA 盲评打回后需要 Task Lead 在任务内自动重派修复并复测，而不想每次都打扰制作人与全局总控）。
- **必须遵守的 5 条架构门禁**：
  1. 数据模型仅增加 1 层 `parent_ticket_id` + `depth`（硬校验 `depth <= 1`）；
  2. `TicketStatus` 增加 `waiting_subtickets`：**父工单一旦派完子单立即释放 `WorkerSlots` 并休眠**，杜绝 3 槽死锁；
  3. 代码写子单引入父级特性集成分支或严格串行依赖，保持主干 `MergeQueueService` 原子合入；
  4. 引入 DeepSeek 式 **Pass-through**：父工单活跃期内，子工单进度/局部纠偏由父工单消费聚合，**仅在整单完成、连续重试超限或需人类拍板时上浮给全局 `Superintend` 与制作人**；
  5. 完整接入 `ExecutionInspectorDrawer` 树状协作网视图与订阅额度护栏。

---

## 六、待制作人拍板的关键决策清单

本报告为纯调研交付，以下 4 项架构拍板交由制作人决策，确认后即可作为后续研发工单的不可违背输入：

| 决策项 | 建议默认选项（基于调研证据） | 备选方案 |
| :--- | :--- | :--- |
| **D1. 总体架构定调** | **采纳「否决常驻二级子调度器，采用 Phase 1（Plan-First 结构化展开）→ 按需演进 Phase 2（Depth ≤ 1 异步 Task Lead）」** | 仅停留在现状（Phase 0）；或直接一步到位建设 Phase 2（工程与验证风险更高） |
| **D2. 子工单展开审批门控** | **跟随工作台信任级别**：默认 `key_decisions` 下，规划 Worker 产出子任务 DAG 后弹出紧凑确认卡，制作人点一次「确认展开执行」即批量开跑 | 始终全自动展开（省心但额度风险更高）；或始终强制人工逐条审批 |
| **D3. 盲评 QA 默认策略** | **跨岗位/多子单复合任务默认末尾自动挂接 1 张独立盲评 QA 子工单**（作者不自评），单人简单小单保持轻量自测 + Gate 门禁 | 全部任务手动决定是否加 QA 单 |
| **D4. 并发与订阅额度护栏** | **单父任务默认上限 `maxSubTickets = 4`（可调至 6），强制深度 `maxDepth = 1`**，并在额度指示器处于「偏高/接近上限」时自动提示收紧扇出 | 不设固定上限，交由模型自由决定（不推荐，存在 Anthropic 15× 额度失控风险） |

---

## 七、未核实项与待验证清单

严守事实核查底线，以下事项在本轮调研中未获得一手实测证据，后续若进入架构设计与落地阶段需先行核实 `[待验证]`：

1. **制作人历史口头语境复核**：因仓库 `docs/` 中未检索到制作人此前谈及 DeepSeek Super Agent 的会议/聊天纪要，本报告以公开开源的 `deepseek-ai/dsh-superagent-prototype` 为核心剖析对象；若制作人还特指其他架构细节（例如某篇特定解读文章或社区分支设计），需在拍板时补充确认。
2. **`dsh-superagent-prototype` 源码级细节边界**：受纯调研工单与网络摘要范围限制，未完整克隆并逐行审计 `deepseek-ai/dsh-superagent-prototype` 仓库内的 `@deepseek-ai/dsh-tool-subagent-control` 异常恢复、取消传播与 `Chain of Recall` 具体代码实现（且官方 README 已声明原型代码与理论文章存在差异）；若未来启动 Phase 2，建议单独拉取该仓 `docs/001-domain.md`、`docs/007-architecture.md` 与 `subagent` 模块源码做 1 次对照精读。
3. **GameStudio 本地订阅额度真实放大系数**：Anthropic 报告的 15× Token 放大基于云端按 Token 计费研究任务，而 GameStudio 以本地多 CLI 订阅制（OpenCode / Antigravity / Claude Code / Codex 等）为主，不同订阅池对「短上下文多子单」与「超长上下文单巨单」的配额扣减权重存在平台差异，需在 Phase 1 落地后结合真实任务指标实测校准默认 `maxSubTickets` 与 Effort-Scaling 阈值。
4. **游戏引擎（Unity / Godot 等）锁资源约束**：当前 GameStudio 自举项目为纯 Git 文本代码仓（`engine=web`），若未来接入 Unity Editor 等**单实例独占锁（无法多 Worktree 同时打开同一个 Editor 进程）**的重型引擎，即使引入子调度也必须受引擎级资源锁（`requiredLocks`）序列化约束，不能盲目并行派发多个 Editor 写操作子单。

---

## 八、参考文献与权威出处索引

### A. GameStudio 仓库内部权威基线 `[仓库实证]`
1. `docs/_ledger/CONSTRAINTS.md` — GameStudio 不可压缩硬约束与关键决策账本（重点：§2 知识库规范、§3 外置盘约束、§5 Superintend 总控角色边界）。
2. `docs/tech/scheduling-acp-architecture.md` — GameStudio 自研 ACP 调度与隔离 Worktree 架构规范（v1.0，含 14 轮实机审计加固、断网自愈与纯调研并行治理）。
3. `docs/tech/coordinator-role-boundary.md` — Superintend（总控调度器）角色边界与落地规范（v1.0，6 通道 `auditCoordinatorBoundary` 结构性拦截）。
4. `docs/tech/github-stars-ai-dev-research-v1.md` — GitHub 收藏调研（v1.0，收录 `bytedance/deer-flow`、`deepseek-ai/DeepSeek-R1`、`oh-my-opencode-slim`、`effekseer-vfx-skill` 等参考与 P0 盲评 QA 建议）。
5. 服务端调度核心源码：`apps/server/src/scheduling/types.ts`、`runtime-driver.ts`、`acp-client.ts`、`scheduling-mcp-gateway.ts`、`scheduling-orchestrator.ts`、`worker-slots.ts`、`concurrency-policy.ts`、`apps/server/src/services/project-knowledge-service.ts`。

### B. 外部公开权威资料 `[权威出处]`
1. **DeepSeek Harness Team (2026-10-31)** — `deepseek-ai/dsh-superagent-prototype`（MIT 开源研究原型，配套设计文档 *"Exploring Super-agent Design: Towards a More Autonomous Agent System"*）：<https://github.com/deepseek-ai/dsh-superagent-prototype>
2. **Anthropic Engineering (2024-12-19)** — *Building Effective Agents*（Orchestrator-Workers 范式与克制选型原则）：<https://www.anthropic.com/engineering/building-effective-agents>
3. **Anthropic Engineering (2025-06-13)** — *How we built our multi-agent research system*（+90.2% 评测增益、15× Token 放大、上下文压缩与 Effort-Scaling Rules）：<https://www.anthropic.com/engineering/multi-agent-research-system>
4. **Anthropic Claude Code Documentation (2026)** — *Subagents*, *Nested Subagents (v2.1.172+, max depth 5)*, & *Agent Teams* 官方文档（`code.claude.com` / `claude.com`）。
5. **Walden Yan, Cognition (2025-06-12 & 2026-04)** — *Don't Build Multi-Agents* 与跟进文章 *Multi-Agents: What's Actually Working*（上下文工程、传话筒失真、隐式决策冲突与单线程写原则）：<https://cognition.ai/blog/dont-build-multi-agents>
6. **Yubin Kim et al., Google Research / Google DeepMind / MIT (2025-12-09 首版，2026-04-08 v3)** — *Towards a Science of Scaling Agent Systems*（17.2× vs 4.4× 错误放大、顺序任务退化 39%–70%、45% 能力饱和天花板与工具-协调权衡）：<https://arxiv.org/abs/2512.08296>
7. **Mert Cemri, Ion Stoica, Matei Zaharia, Joseph E. Gonzalez et al., UC Berkeley (2025-03)** — *Why Do Multi-Agent LLM Systems Fail? (MAST)*（1,600+ 轨迹、41%–86.7% 失败率、14 种故障模式三大归因）：<https://arxiv.org/abs/2503.13657>
8. **LangChain / LangGraph Documentation** — *Hierarchical Agent Teams & Supervisor Multi-Agent Patterns*（StateGraph 分层监督与状态检查点）。
9. **OpenAI Agents SDK Documentation** — *Orchestrating Multiple Agents: Agents as Tools (`Agent.as_tool()`) vs. Handoffs*。
10. **ByteDance (2026)** — `bytedance/deer-flow`（DeerFlow 2.0 SuperAgent Harness：Lead Agent + 线程隔离 Subagent Fan-out + Docker 沙箱 + Progressive Skills）：<https://github.com/bytedance/deer-flow>
