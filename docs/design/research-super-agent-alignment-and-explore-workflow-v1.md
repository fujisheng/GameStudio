---
status: canonical
version: 1.0
doc_type: reference
wiki: true
ticket: tkt-6c5723c6
updated_at: 2026-12-16
---

# 专项调研报告：Super Agent 模式下低心智负担与目标一致性保障机制及「先探索方案再拆分任务」流程

> **调研基准日**：2026-12-16  
> **关联工单**：`tkt-6c5723c6`（岗位：Super Agent Workflow Researcher）  
> **交付性质**：纯架构与产品专项调研报告（零业务代码改动，面向制作人决策输出调研发现、可选方向对比与推荐落地路线）  
> **承接与演进边界**：  
> - 前序调研 [`docs/tech/deepseek-superagent-and-sub-scheduler-feasibility-v1.md`](../tech/deepseek-superagent-and-sub-scheduler-feasibility-v1.md)（工单 `tkt-cc214aa9`，2026-12-11）回答了「**要不要常驻二级子调度器（Router-of-Routers）**」（结论：否决多层常驻总控，推荐 Phase 1 Plan-First 展开 → Phase 2 按需有界 Task Lead）；  
> - 本报告聚焦制作人在实机长期使用后暴露的更深层产品与交互矛盾：**「低心智负担 vs. 目标对齐返工」悖论**（为何减少操作后反而容易做出不想要的东西、同一功能来回重做），以及复杂系统所需的**「先与 AI 对话探索出方案 → 再可选拆分为明确目标与涉及文件清单的 Task Todo List」**端到端工作流。  
> **三态证据标注口径**：  
> - **`[已实证]`**：直接核验自当前仓库源码、现行 `canonical` 文档/账本、或公开权威工程博客/文档/论文；  
> - **`[推断]`**：基于多条 `[已实证]` 线索推演得出的架构判断与收益评估（标注依据编号）；  
> - **`[待验证]`**：尚未在本机真实运行期采集量化对照实验的假设项，全部汇总于第八节。

---

## 一、执行摘要与核心结论（一页纸决策速览）

### 1.1 对制作人两大猜想的实证裁决

制作人在使用 GameStudio 后的真实体感——**「虽然减少了很多心智负担，但存在一个功能来回做、做出来的东西不是想要的问题；同时又不想退回传统模式（先定方案、每个环节都要人工审阅确认后再执行）」**——经仓库源码与现行交付历史核查后**完全成立** `[已实证]`。

针对制作人给出的两个可能原因与真实系统现状，调研结论如下：

1. **猜想 A「主控模型可执行的能力较少只能派发」——成立，且不止于「不能改码」 `[已实证]`**：
   - `Superintend` 被工具沙箱（`COORDINATOR_SANDBOX_POLICY`：`allowFileReads: false`）与内容边界（`CONSTRAINTS.md §5` + 六通道 `auditCoordinatorBoundary`）双重锁定为**「禁读源码 + 禁出方案 + 极薄上下文」的纯消息路由器**；
   - 其本意是防止「看不见代码的盲控纸上谈兵」，但副作用是**彻底堵死了主对话在动手前「先看一眼真实代码和规范、再和制作人对齐方向」的通道**。
2. **猜想 B「主控模型能力不太够」——成立，默认落入轻量 `flash` 快模型 `[已实证]`**：
   - `studio_settings` 默认 `dispatcher_agent = 'opencode2'` 且 `dispatcher_model = ''`，运行时自动选型函数 `pickPreferredSubscriptionModel` 优先匹配 `opencode-go/glm-5.3-flash` / `opencode-go/qwen3.8-flash` 等低延迟轻量模型；
   - 这类模型适合 ~8 秒快路径路由，但不擅长识别模糊产品需求背后的隐性交互、信息架构或玩法歧义。
3. **三条更隐蔽的系统级根因（代码审计新发现） `[已实证]`**：
   - **隐因 1 · 自主度分级开关与调度引擎完全断连**：前端设置中心虽提供 `trustLevel`（`confirm_every_step / key_decisions / full_auto`）并入库，但 `SchedulingOrchestrator` 全文 **0 次**读取 `trustLevel`，且 `mergeAutoL0` 默认 `true`、`autoPreMergeReviewEnabled` 默认 `false`——**改一个文案错字与重构整个设置中心，走完全相同的「盲派 → 盲写 → 自动合入」零刹车流水线**；
   - **隐因 2 · Worker 过度坚持与验收 Oracle 失配**：Worker Prompt 缺少高杠杆歧义软刹车引导，倾向于静默脑补十几个未声明设计假设；而即便打开合入前盲审，审查依据也只是**本就模糊的原始 `mandate`**，只能拦截代码 Bug，拦截不了「方向做歪」；
   - **隐因 3 · 缺少跨会话口味记忆与低成本早期预览**：多轮 UI/UX 返工（如视觉 v2.1→v3、检查栏 v4、Wiki 二次返工、设置中心重分类）中制作人的真实审美与布局偏好未能自动沉淀为后续探索/执行的默认锚点，也未在写全栈代码前先用轻量预览对齐方向。

### 1.2 破局核心主张：打破「盲派自由跑」与「步步人工审」的虚假二元对立

结合 Anthropic（2026 自主度实证）、DeepSeek SuperAgent、Cursor Plan Mode、OpenCode `Plan/Build`、Google Antigravity 与 2025–2026 学术界对意图对齐（*Ask or Assume?*、*Evidence–Action Gap*）的收敛结论，**真正低心智负担且高目标一致性的 Super Agent 不是「要么全都不问、要么每步都问」，而是做三件事** `[推断]`：

1. **把单车道升级为「三轨自适应摩擦（Adaptive 3-Lane Traffic Shaper）」**：
   - **L1 直通快车道（估算 ~60% 明确小需求/Bug）**：零前置确认，继续一句话派单、后台直跑、门禁通过自动合入；
   - **L2 乐观默认假设车道（估算 ~25% 中等歧义需求）**：派单前/执行初亮出 3–5 行「**目标与默认假设速览卡**」（写明默认怎么做与 1–2 个关键假设），**后台乐观开跑不卡死心流**，制作人扫一眼若觉得不对可在主对话直接打断纠偏（Steer），觉得对则**零点击直接放行**；
   - **L3 先探索再拆单车道（估算 ~15% 复杂系统/架构重设计）**：进入**只读探索态（Explore）**，让强模型先读真实源码与规范、通过「最多 3 问」高杠杆澄清与可选轻量预览把方案聊透，再由制作人决定**仅归档方案**或**一键拆分为含实现目标与涉及文件的 Task Todo List 并开跑**。
2. **用「薄路由 + 只读 Explore Agent 直通（子路径 C2）」解决主控哑盲问题，同时零破坏 `CONSTRAINTS.md §5`**：
   - 不把全仓写代码权限塞回 `Superintend`，也不取消 `auditCoordinatorBoundary` 安全围栏；而是在保留纯调度快路由的基础上，为复杂/探索任务引入**只读源码权限 + T3 强模型 + Pass-through 线程直通**的「探索态对话体」，实现「**平时轻快盲控不拖泥带水，遇复杂先看代码再定方案**」。
3. **将探索收敛出的「显式默认假设 + 验收清单」直通注入异构盲审（Intent-Anchored Blind Review）**：
   - 把返工拦截在 Worktree 内部，而不是等自动合入主干后让制作人肉眼返工。

### 1.3 四大备选方向一页纸对比

| 维度 | 方向 A：现有盲控微调<br>（仅调高主控模型 + 提示词） | 方向 B：单体全能 Super Agent<br>（取消隔离，主对话直接读写改码） | **方向 C（强烈推荐）：读写分离双态 Super Agent + 三轨自适应 + Explore-to-Todo** | 方向 D：全量 Spec-Driven<br>（所有需求强制先写 Spec/Plan 再批） |
| :--- | :--- | :--- | :--- | :--- |
| **解决「做出来不是想要的」** | 弱（仍禁读源码，只能靠制作人自己把提示词写细） | 中（主对话能改码，但多线程并行与跨 CLI 专家分工退化） | **强**（先只读对齐 + L2 显式默认假设 + 意图锚定盲审把关） | **极强**（事前全对齐），但以重流程为代价 |
| **保持「低心智负担」** | 高（但因频繁返工带来事后高返工负担） | 中（长会话上下文易膨胀漂移，多任务并行易互相污染） | **极高**（L1 零打扰、L2 乐观不卡停、L3 仅在复杂任务按需触发） | **差**（直接退回制作人排斥的传统逐环节审批疲劳） |
| **支持「先探索再拆 Todo」** | 不支持 | 仅支持单会话内部草稿，难原生映射多 CLI 隔离工单 | **原生一等支持**（右侧活方案卡 → 可选文件级 Todo → 一键并发/依赖展开） | 强制支持，但缺少轻量探索与跳过选项 |
| **多 CLI 路由与盲评 QA 保留** | 完全保留 | 严重退化（易退回单 CLI 单窗口自写自测） | **100% 保留并增强**（探索与执行可异构，且把目标清单传给盲审） | 保留 |
| **与 `CONSTRAINTS.md §5` 兼容** | 完全兼容 | 破坏性冲突（彻底废除总控边界） | **高度兼容**（推荐子路径 **C2** 甚至**零修改**总控边界条款） | 需局部重构主对话交互协议 |
| **Token / 订阅额度性价比** | 低（省了规划但反复全栈返工烧更多额度） | 中（单长会话上下文膨胀越跑越贵） | **最优**（快路由用轻模型；仅复杂探索用 T3；写前对齐消灭整单返工） | 偏低（小需求也被迫走重文档生成） |

---

## 二、根因实证审计：为什么当前 GameStudio 会出现「一个功能来回做、做出来的不是想要的」？

对 `apps/server/src/scheduling/`、`packages/protocol/`、`apps/web/src/components/` 与 `docs/` 现行交付记录的逐行核查，定位出 **5 个相互咬合的结构性根因（R1–R5）** `[已实证]`：

```mermaid
flowchart TD
    U["制作人提出含隐性偏好的需求<br/>(例如重构某页面/新增复杂系统)"] --> C["Superintend 总控<br/>1. 禁读源码/无REPO_MAP/无设计文档 (R1)<br/>2. 默认落入 glm-5.3-flash 等轻量模型 (R2)<br/>3. trustLevel 开关在引擎未接线 (R3)"]
    C -- "只能极速盲派单张大工单<br/>mandate 仅转述表面文字" --> W["孤立 Worktree Worker<br/>按自身惯性静默脑补 5~10 个未声明假设<br/>直接开始改码 (R4)"]
    W -- "无 L2 默认假设速览<br/>Steer 入口深藏右侧抽屉" --> M["worker_request_merge<br/>autoPreMergeReviewEnabled 默认 false<br/>或仅对照模糊 mandate 盲审代码 Bug (R4)"]
    M -- "mergeAutoL0 默认 true" --> Main["自动合入主干 (merged)"]
    Main --> ProducerSee["制作人看到成品才发现:<br/>布局/分类/交互语义不是想要的 (R5)"]
    ProducerSee -- "再发纠偏需求重复上述闭环" --> C
```

### 2.1 R1 · 主控「盲 + 哑 + 薄上下文」三重受限（证实制作人猜想 1）`[已实证]`

1. **工具层禁读源码**：`apps/server/src/scheduling/runtime-driver.ts:35-43` 定义 `COORDINATOR_SANDBOX_POLICY`，硬性锁死 `allowFileReads: false`、`allowFileWrites: false`、`allowShell: false`、`allowWeb: false`；`apps/server/src/scheduling/scheduling-mcp-gateway.ts:573-680` 仅向总控暴露 6 个纯粹调度工具（`coord_list_tickets`、`coord_route`、`coord_note`、`coord_ask_user`、`coord_request_status`、`coord_reply`）。
2. **内容层禁出方案**：`docs/_ledger/CONSTRAINTS.md §5` 与 `packages/protocol/src/coordinator-boundary.ts:76-290` 的 `auditCoordinatorBoundary` 对全部 6 条总控出口通道执行硬拦截，任何方案概述、拓扑链、分步步骤或代码块均会被 `COORDINATOR_BOUNDARY_VIOLATION` 拒收。
3. **上下文注入极薄**：`apps/server/src/scheduling/scheduling-orchestrator.ts:4254-4379` 显示，总控冷启动轮次仅注入 `CONSTRAINTS.md` 与截断至 `1200` 字符的 `STATE_DIGEST.md`（热会话更仅剩 200 字 `mandate` 截断与近 5 条已完成工单标题），**完全不注入 `REPO_MAP.md`、设计规范或任何源码结构**。
4. **历史缘由辨析（为何当年要这样设计）**：核查 [`docs/tech/coordinator-role-boundary.md`](../tech/coordinator-role-boundary.md) 第 10–40 行可知，当初设立 §5 边界是为了阻止「**看不见代码的盲控总控在对话里胡乱拍板错误拓扑（例如把服务端架构拍成错误的 `客户端 -> Relay -> 本地服务` 方案预览）**」。这一约束在**纯派单路由**层面非常成功，但因为主对话区只有总控这一个交互入口，客观上**把「主对话里先看源码、和制作人把方案聊清楚再干活」的正常研发前置环节也一并封死了**。

### 2.2 R2 · 主控默认落入 `flash` 档快模型，缺乏复杂意图判别力（证实制作人猜想 2）`[已实证]`

- 数据库迁移 `apps/server/src/db/migrations/004_orca_dispatcher.sql:6-7` 与 `scheduling-orchestrator.ts:1330-1335` 默认 `dispatcher_agent = 'opencode2'`、`dispatcher_model = ''`。
- 当未显式锁定总控模型时，`apps/server/src/scheduling/acp-provider-registry.ts:193-197, 265-296` 的 `pickPreferredSubscriptionModel` 自动跳过免费模型并按 `PREFERRED_SUBSCRIPTION_MODELS` 优先级挑选：首当其冲就是 `opencode-go/glm-5.3-flash`、`opencode-go/qwen3.8-flash`。
- 轻快模型对「~8s 路由分单」性价比极高，但在面对制作人口语化、跨概念、含隐性体验诉求的复杂输入时，既看不了源码，又缺乏深度审视需求漏洞与追问关键歧义的推理余量，倾向于立刻草率 `accept` 派出一张字数寥寥的模糊工单。

### 2.3 R3 · 自主度治理断连：UI 做了三档信任开关，调度引擎却一刀切全速盲跑 `[已实证]`

- 在前端设置中心 `apps/web/src/components/StudioSettingsView.tsx:2183-2195` 中，制作人可以选择「信任模式（`trustLevel`）」：`confirm_every_step`（步步确认）、`key_decisions`（关键决策询问（推荐））、`full_auto`（全自动），该配置真实持久化在 `studio_settings.trust_level`。
- **关键源码发现**：全局检索 `apps/server/src/scheduling/` 发现，**`SchedulingOrchestrator` 从未读取也未使用过 `trust_level`**（`readSettingsSnapshot` `scheduling-orchestrator.ts:1306-1363` 根本没有解析 `trust_level` 字段）！
- 与此同时，`mergeAutoL0` 默认 `true`（`scheduling-orchestrator.ts:1360`），`autoPreMergeReviewEnabled` 默认 `false`（`packages/protocol/src/scheduling-routing.ts:64`）。这意味着无论需求多模糊、改动影响面多大、制作人设置的是 `key_decisions` 还是 `confirm_every_step`，系统实际上都按**「无前置确认 → Worker 静默自由发挥 → L0 门禁自动合入主干」**的单一高速模式运行。

### 2.4 R4 · Worker 静默脑补（过度坚持）与验收 Oracle 失配 `[已实证]`

- **Worker 缺少「写码前高杠杆对齐」引导**：`scheduling-orchestrator.ts:5125-5169` 生成的 `workerPrompt` 强调「自主调研设计并直接落地」，`worker_report(humanAction)`（`scheduling-mcp-gateway.ts:1009-1012`）在默认提示词与心智上偏重「阻塞/卡点才找人」，导致 Worker 在面对模糊需求时不会花 30 秒核对关键产品假设，而是默默替制作人做完 10 项主观设计选择并写完全部代码。
- **盲审对照不到真实意图**：`apps/server/src/scheduling/cross-cli-collaboration.ts:433-491` 的 `buildBlindReviewPrompt` 把 `input.mandate` 当作 `Blind Spec`（验收基准）。当上游 `mandate` 本身只有两句话（例如「设置界面分类很奇怪，重新梳理一下」）时，异构盲审只能核查代码是否报错、有没有违背硬约束，**完全无法判断「重新分出来的 3 组 9 分类到底是不是制作人心里想要的信息架构」**。
- **实时纠偏能力藏得太深**：仓库已经建成极高质量的 `WorkerLiveChatPanel.tsx`（含 Plan 进度展示 `L565-570` 与 `drawer-steer-input` 运行期打断 `interrupt=true` 纠偏 `L1320-1379`、`apps/server/tests/worker-live-chat.test.ts`），但默认折叠在右侧抽屉的特定标签页里；在默认无事前假设速览的流程下，制作人往往不会在 Worker 写代码前点开抽屉纠偏，等到主对话弹出成果卡时代码已经合入 `main`。

### 2.5 R5 · 跨会话口味记忆缺失与仓库自身多轮返工实证 `[已实证]`

翻阅当前仓库现行 `docs/` 与 `STATE_DIGEST.md`，即可直接印证「能跑通，但因前期未对齐细节而多次返工重做」的真实历史轨迹 `[已实证]`：

| 仓库真实返工案例 | 实证文档/账本出处 | 返工暴露的本质问题 |
| :--- | :--- | :--- |
| **视觉与布局多轮推倒升级** | `docs/art/visual-polish-v2.1.md`（已 `superseded`）→ `visual-redesign-v3.md`；`docs/art/inspector-and-four-views-redesign-v4.md`（v4）；`docs/art/subscription-quota-redesign-v2.md`（12-10 锁定后 12-12 再极简修订） | 审美克制度（如“不要红绿高饱和警告块、不要外露工程参数、不要铺开文字”）难以仅凭一句口述传达，未先出轻量参考草图或未持久化审美口味偏好，导致多次重做 |
| **Wiki 视图二次返工** | `docs/tech/wiki-rework-filter-and-visual-v2.md`（`tkt-8b3c6b04`） | 交互细节（点文档不重置筛选）与对标质感首版未对齐，且测试存在 mock 盲区，只能整单二次返工 |
| **移动端壳体与信息过载重构** | `docs/tech/mobile-app-redesign-v2.md`；`docs/design/product-ux-review-v2.md` | 功能高速叠加期缺少先验信息架构讨论，导致四栏挤压、入口同义重复、工程术语外露，事后再全面梳理重做 |
| **制作人被迫在提示词里手写「先讨论再落地」** | `docs/_ledger/STATE_DIGEST.md:8-9`（`Artifact Semantics Discussion Facilitator`：「先讨论确认再落地」；`Settings Information Architecture Engineer`：设置项重新分类） | 当遇到信息架构与语义规则取舍时，制作人不得不显式下令阻止直接动手改码——**这恰好证明系统本身缺少原生的「先探索确认、再决定怎么拆单执行」机制** |

---

## 三、外部前沿与行业 SOTA 调研（2025–2026 证据账本）

为避免闭门造车，本节调研了 2025–2026 年主流 Agent 工作台（DeepSeek、Anthropic Claude Code、Cursor、Devin、OpenCode、Cline、Google Antigravity、OpenAI Codex App、AWS Kiro、GitHub Spec Kit）与学术界关于「低认知负担监督」「何时提问 vs. 自主执行」「探索与执行分离」的最新实证研究，建立可追溯证据账本如下：

### 3.1 行业产品与研究证据账本（E1–E10）

| 编号 | 研究对象 / 论文 | 来源性质与日期 | 核心机制与实证结论（`[已实证]`） | 对 GameStudio 的关键启发 |
| :--- | :--- | :--- | :--- | :--- |
| **E1** | **DeepSeek `dsh-superagent-prototype`**<br>(*Exploring Super-agent Design*) | GitHub 开源原型 & 设计文（2026-10-31） | 1. **人类注意力瓶颈公理**：人类最多并行盯 3–5 个交互会话，Super Agent 核心目标是用最小人类注意力换最大价值（*"Proactive yet quiet"*，仅在真需人类决策/拍板/审查时打扰）；<br>2. **Router + Worker + Pass-through**：薄 Router 不写代码、管注意力预算；线程绑定后后续事件**直通（Pass-through）**对应 Worker 绕开中央路由损耗；<br>3. 后台静默尝试修复，高置信再呈报。 | 为 GameStudio 引入「只读探索直通会话（Pass-through）」及「L1/L2 非侵入静默推进」提供了直接同源范式。 |
| **E2** | **Anthropic · 自主度实证 & Claude Code 双模** | *Measuring AI Agent Autonomy in Practice*（2026）& Claude Code 官方文档 | 1. **部署悬垂（Deployment Overhang）与经验悖论（Paradox of Experience）**：熟练用户一方面**更频繁开启自动放行（减少事前繁琐点击）**，另一方面**更频繁在偏离意图时主动打断纠偏（Steer）**；<br>2. **Auto Mode（分类器分级自主）**：用轻量分类器替代全人工确认弹窗——安全只读/局部操作自动过，高风险/越界/连续 3 次被拦则降级提请人工；<br>3. **Plan Mode（`/plan` / `Shift+Tab`）**：限制只读探查源码并输出实现蓝图，审核后再执行。 | **颠覆性启发**：减负的关键不是让用户从头审到尾，而是「**常规自动放行 + 高风险分轨拦截 + 随时低成本打断纠偏**」。 |
| **E3** | **Anthropic · 长周期 Agent 脚手架**<br>(*Effective Harnesses for Long-Running Agents*) | Anthropic 工程博客（2025 末） | 拆分为 **Initializer Agent**（首轮生成结构化 `feature_list.json`、启动脚本、进度日志、Git 基线）与 **Coding Agent**（每轮仅攻克 1 项特性、端到端实机验证并提交）；重点根治「提前宣布胜利（Early Victory）」「状态丢失」「未端到端验证即结单」三大病灶。 | 为复杂探索后产出的「结构化任务 Todo List（含每项明确目标与验收标准）」提供生命周期管理骨架。 |
| **E4** | **Cursor Plan Mode & Cognition Devin Interactive Planning** | Cursor / Devin 官方产品文档（2025–2026） | 1. Cursor 按 `Shift+Tab` 进入 **Plan Mode**：AI **先提澄清问题 + 检索代码库** → 生成**可直接在界面编辑的 Markdown 计划与文件级 Todo 清单** → 用户增删改条目后点击 **Build** 开跑；<br>2. Devin **Interactive Planning**：接到模糊大需求先读仓拆出序列化步骤与**拟修改文件清单**供人类审视微调，防止在错误方向上空烧数小时算力。 | **直接对标制作人第二项核心诉求**：把「先对话探索 → 可编辑文件级 Todo → 一键开跑」做成轻量活文档闭环，而非静态审批公文。 |
| **E5** | **OpenCode（`Plan`/`Build`）& Cline（`Plan`/`Act`）** | 开源 CLI / IDE Agent 官方规范 | 通过 **`Tab` 键瞬时切换主代理角色**：`Plan` 代理默认**禁止编辑/写入代码**（只读全仓分析、架构讨论、生成 plan.md）；`Build/Act` 代理完整继承探索上下文执行修改。 | 证明「**读-写物理权限分离**」与「**探索上下文无损继承到执行**」是避免盲写返工成本最低的工程手段。 |
| **E6** | **Google Antigravity**（Manager View / Living Artifacts / Async Co-steering） | Google Antigravity 官方文档（2025–2026） | 1. **Mission Control（Manager View）** 与后台并行智能体解耦；<br>2. 规划阶段产出结构化 **Implementation Plan Artifact** 与测试录屏/预览；<br>3. 支持 **异步行内批注（Async Comments & Co-steering）**——人类无需从头重写 Prompt，只需在右侧产物卡片的某一条上批注纠偏，Agent 异步吸收并调整后续计划。 | 与 GameStudio 现行右侧非遮挡停靠栏 `ExecutionInspectorDrawer`（`340..680px`）完美契合，极适合承载活方案卡与批注。 |
| **E7** | **OpenAI Codex Desktop App** | OpenAI 官方文档（2025–2026） | 1. **并行线程 + Git Worktree 隔离**防止多任务写冲突；<br>2. 对复杂/跨时域重构引入 **`PLANS.md`（`ExecPlan` 活执行计划）**，要求写码前明确方法、架构变更与验证口径；<br>3. 强调 **Steering（方向盘纠偏）** 取代逐行看代码。 | 印证 GameStudio 现行 Worktree 引擎底座已对齐业界一线，缺少的正是 `ExecPlan` 前置探索层与低摩擦 Steer 入口。 |
| **E8** | **AWS Kiro & GitHub Spec Kit**（Spec-Driven Development, SDD） | AWS / GitHub 官方工程框架（2025–2026） | 确立 `Constitution（硬约束）→ Spec（需求/验收）→ Plan（技术设计+涉及文件）→ Tasks（文件级依赖清单）` 标准流水线，反对纯盲写 Vibe Coding；**但行业反面教训同样明确**：若对小改动也强制执行三份正式文档审批，会引发严重流程官僚化与速度崩塌。 | 采纳其「**文件级结构化 Task 契约**」骨架，**摒弃其「一刀切重文档瀑布审批」**（通过三轨自适应分流解决）。 |
| **E9** | **主动澄清与审批疲劳学术实证**<br>(*ClarifyGPT*, *ClarifyCoder*, *Ask or Assume?* 2026-09, *Knowing When to Stop* 2026-10, *PPP* 2026-08) | 学术文献 & 工程模式库综述（2025–2026） | 1. **审批疲劳**：高频弹出权限/确认卡会导致审查者约 **90%+** 退化为条件反射式机械点击「同意」，彻底失去把关意义；<br>2. **ClarifyGPT / Ask or Assume?**：面对欠规范需求（Underspecified Requirements），将「意图/不确定性评估」与「编码」解耦——仅当**内部不确定性威胁架构可靠性或隐藏主观偏好**时才暂停提问，其余常规实现自主推断；<br>3. **Evidence–Action Gap（2026-10）**：模型常收集到足够证据知道信息缺失，却因过度坚持硬凑出错误方案而不求助；<br>4. **PPP**：需抑制过度提问（Over-querying），追求少而精的高杠杆澄清。 | 为「**最多 3 问 + 默认推荐项**」「**L2 乐观默认假设卡（拒绝审批轰炸）**」「**强约束停止瞎猜阈值**」提供坚实理论依据。 |
| **E10** | **多代理协作边界与失效归因**<br>(Cognition, Google DeepMind/MIT `arXiv:2512.08296`, UC Berkeley MAST `arXiv:2503.13657`) | 前序调研 `tkt-cc214aa9` 已核验出处 | 1. 无校验多代理错误放大 **17.2×**（集中校验压至 **4.4×**），强顺序任务多代理反降 **39%–70%**；<br>2. MAST 审计 1,600+ 轨迹失败率 **41%–86.7%**：其中 **44.2%** 为系统设计缺陷、**32.35%** 为代理间失配、**23.5%** 为验证失效（过早宣称成功/未按真实意图验收）；<br>3. Cognition 铁律：支持「多路只读探索 + **单线程写执行**」，紧耦合写切勿强行拆碎成互不相识的多并发分支。 | 决定「先探索后拆 Task Todo List」时必须引入**文件写集防重叠校验**与**紧密改动单单打包机制**，切忌拆得越碎越好。 |

### 3.2 跨产品收敛的四条行业设计铁律

综合 E1–E10，业界对「既低心智负担又做对东西」已收敛出四条清晰铁律 `[推断]`：

1. **铁律 1（分级摩擦代替全量审批）**：用「按风险/不确定度三轨分流 + 乐观默认 + 随时 Steer」取代「全量无脑放行」或「全量步步确认」（E2、E9）。
2. **铁律 2（先只读探索、后写码修改）**：复杂或含糊任务在触碰工作区代码前，必须由强模型执行只读代码探索，消除「无依据盲猜」（E2、E4、E5）。
3. **铁律 3（活的轻量契约取代死文档）**：探索输出应是右侧可实时预览、可直接勾选/删改文件清单与目标的「活方案 + 可选 Todo 卡片」，而非 20 页静态需求公文（E4、E6、E8）。
4. **铁律 4（验收必须回溯用户意图与实机效果）**：测试/门禁通过只证明代码能跑，只有把探索阶段确认的「关键目标、默认假设、UI/交互草图」传递给独立盲审，才能拦截「代码全绿但不是我想要的」（E3、E9、E10）。

---

## 四、破局机制设计：Super Agent 模式下的五大保障支柱

围绕 GameStudio 独特的**「个人/团队游戏研发工作台（策划/美术/前后端/QA 多岗位多 CLI 协同 + 极简三栏桌面流）」**定位，提出 5 项正交且低侵入的保障机制，核心原则是：**简单任务零加戏、中等任务亮假设不卡停、复杂任务先探索再拆单**。

### 4.1 支柱 1：三轨自适应摩擦路由（Adaptive 3-Lane Traffic Shaper）

真正接入并激活设置页既有的 `trustLevel` 字段（补齐 R3 断连），将所有用户请求按**「需求清晰度 × 影响半径 × 不可逆/主观审美风险」**动态分入三条执行轨道：

| 轨道 | 触发特征与典型场景 | 估计占比 | 制作人操作负担 | 目标一致性保障机制 | 与 `trustLevel` 联动 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **L1：直通快车道**<br>*(Zero-Friction Fast Lane)* | • 明确 Bug 修复与报错堆栈定位；<br>• 局部单点调整（改文案、调间距、补单个校验）；<br>• 规则已被 `CONSTRAINTS.md` / 既有 Wiki 完全锁死。 | **~60%** | **0 次额外确认**<br>（一句话直发 → 自动执行 → 门禁通过自动合入） | 复用 `CONSTRAINTS.md` + `gate.json` + 默认单工单闭环 | 全部三档均直通（仅 `confirm_every_step` 在合入前留审批卡） |
| **L2：乐观默认假设车道**<br>*(Optimistic Assumption Lane)* | • 功能目的明确但存在 1–3 个可逆分叉；<br>• 常见 UI 局部增强、筛选/排序、中等业务扩展（如「给任务报告加个导出或分组筛选」）。 | **~25%** | **几乎为 0**<br>（默认不阻塞，**1 屏 5 行速览卡**；仅当默认假设不对时点「调整」或主对话 Steer） | **显式化默认假设**：只读快探后展示「理解目标 + 2 条默认假设 + 预计改动文件域」，后台**乐观开跑**；若假设写错，制作人可在几十秒内一语修正，避免等做完再整单推倒 | • `full_auto`：直接开跑仅展示摘要；<br>• `key_decisions`（推荐）：亮假设速览卡并**乐观开跑 / 短缓冲可随时打断**；<br>• `confirm_every_step`：显式暂停等待点击确认 |
| **L3：先探索再拆单车道**<br>*(Explore-to-Todo Lane)* | • 新建复杂玩法系统/新模块/全局信息架构重设计；<br>• 多跨岗位联动（策划+美术+前后端+QA）；<br>• 含开放式主观词语（如「总感觉很奇怪、重新梳理设计一下」）；<br>• 或制作人**主动切换至「探索」态**。 | **~15%** | **轻量对话收敛**<br>（回答 ≤3 个高杠杆选择题，确认右侧方案卡后点「拆分为任务清单并开跑」） | **先看真实代码 + 高杠杆澄清 + 轻量预览草图 + 可选拆分为明确目标/文件清单的 Todo List + 意图锚定盲审** | 全部三档在从「探索态」转为「批量派单写码」时均需制作人一次明确授权（避免复杂系统盲写烧额度） |

> **关键设计点**：L2 之所以能同时守住「低心智负担」与「不跑偏」，是因为人类读 3 行**「我打算默认这样改 A、B、C，如有不对直接告诉我」**的认知负荷，远低于「从零写一段 500 字完美 Prompt」或「做完 20 个文件后再逐个 Review 返工」的负荷 `[推断]`。

### 4.2 支柱 2：读写分离的 Super Agent 能力分层（解除 R1/R2 瓶颈）

不再让同一个轻模型在「禁止读源码」的盲盒里硬做复杂需求理解，而是把主控域职责正交拆分为三层（物理权限隔离）：

1. **快速路由态（Router · 保持极薄极快）**：
   - 沿用轻快模型与纯调度 MCP，职责唯一：识别 L1/L2/L3 轨道与已有工单 `attach/stop`，L1 直接秒派；检测到 L3 或用户开启「探索态」时，通过 **Pass-through 直通**把当前对话接力给「只读探索代理」。
2. **只读探索态（Explorer · 强推理 + 只读源码权限）**：
   - 模型自动路由至 **T3 强推理模型**；
   - 权限沙箱直接复用仓库已定义好的 `PEER_READONLY_SANDBOX_POLICY`（`runtime-driver.ts:80-89`：**`allowFileReads: true`、`allowFileWrites: false`、`allowShell: false`、`allowWeb: false`** —— 需在探索模式下严格按需要放行只读 `grep`/`glob`/`read_file` 与只读项目知识库/账本查询，**物理禁止改任何源码文件与执行破坏性命令**）；
   - 能直接核实「当前 `StudioSettingsView.tsx` 到底已经有哪些分组、哪些字段、`REPO_MAP.md` 模块在哪」，从而与制作人展开**基于真实代码事实**的方案共创。
3. **隔离执行池（Workers · 单写者 + 按 `taskType` 路由 + 独立盲审）**：
   - 继承 GameStudio 最强的既有资产：按 7 类 `taskType` 路由最佳订阅 CLI/模型、隔离 Git Worktree、三级合入漏斗与外部异构盲审。

### 4.3 支柱 3：假设显式化 + 「最多 3 问」高杠杆澄清协议

吸收学术界 *ClarifyGPT*、*Ask or Assume?*（2026-09）与 *PPP*（2026-08）关于防过度提问（Over-querying）的研究成果，为探索态与 Worker 确立统一提问纪律 `[推断]`：

- **禁止询问（AI 自行查代码/依规范定夺）**：变量与函数命名、内部重构拆分细节、遵循 `CONSTRAINTS.md` / `--gs-*` 令牌的标准样式、常规单测写法、可从代码上下文唯一推断的技术细节。
- **仅当命中以下 3 类高杠杆歧义时才提问，且单轮最多 3 题**：
  1. **范围与边界歧义**（做简版 MVP 还是全量含移动端/权限？）；
  2. **不可逆契约取舍**（数据表结构、公开 HTTP/MCP 协议、路由拆分方式）；
  3. **强主观审美与信息架构取舍**（设置项按角色分还是按频率分？卡片默认展开还是折叠？）。
- **单题必须带「推荐默认答案 + 一句话取舍理由」**：制作人只需回复 *「全按默认」* 或 *「第 2 题选 B，其余默认」* 即可完成全部对齐，彻底避免写长篇大论。

### 4.4 支柱 4：Show-Don't-Tell 早期轻量预览 + 意图锚定异构盲审

1. **界面/玩法类复杂任务先看低成本草图，再写全栈代码**：
   - 针对 R5 揭示的多轮视觉与布局返工（`visual-redesign-v3`、`inspector-v4`、`wiki-rework-v2`、`mobile-redesign-v2`）：在探索阶段涉及 UI 改版、页面信息架构重组或核心游戏数值手感的，允许 Explore Agent（或派 1 个轻只读原型子任务）先产出一份**零外链单文件 HTML 交互草图**（延续仓库既有 `design-drafts/general-workspace-and-universal-dispatcher-v2.html` 成功经验）或轻量交互清单，直接展示在右侧非遮挡检查栏中。
   - **收益**：改 1 个 HTML 草图的成本是写完 React + Store + Server + 单测后再推倒重做的 **1/10 以下**，1 分钟即可拍板「这就是我要的感觉」或「把右边栏收窄点再开干」 `[推断]`。
2. **意图锚定异构盲审（Intent-Anchored Blind Review）**：
   - 升级 `apps/server/src/scheduling/cross-cli-collaboration.ts:433-491` 的 `buildBlindReviewPrompt`：除传入原始 `mandate` 与 `git diff` 外，额外注入探索/L2 阶段固化的 **「预期达成目标（Goals）」「显式默认假设（Assumptions）」「验收条目（Acceptance Criteria）」** 与 **「预期改动文件清单（Target Files）」**；
   - 让异构模型（例如编码用 Claude/Antigravity，盲审用 Codex/OpenCode 异构族）在 `handleMergeTicketEffect` 合入主干前逐项做**「需求意图契合度审计」**（而不仅是语法/单测审计）。若发现「漏改了设置中心某个分类、或暗中违背了用户确认的默认假设」，直接在 Worktree 内自动打回自愈修复 1 轮（复用现有 `requeueTicketForReviewFix`），把「不是想要的」拦截在合入之前。

### 4.5 支柱 5：跨会话「制作人口味与决策记忆（Taste Profile）」

在强约束账本 `docs/_ledger/CONSTRAINTS.md` 之外，增设一层极简可控的**「软偏好/品味记忆（`.gamestudio/taste-profile.md` 或项目设置结构化字段）」**：
- **数据来源**：从制作人历史返工原因与对话纠偏中半自动提炼（如：*「不喜欢在会话框下方堆工程参数与状态字」「偏爱中性单色克制提示，不要高饱和红绿警报色块」「能折叠的次级区默认折叠」*）；
- **防失控约束**：条目总上限克制（如 ≤ 15 条按作用域区分「工作室通用视觉习惯 vs. 某具体游戏项目规则」），每次自动建议追加时支持制作人在设置/记忆抽屉一键删除或编辑，避免某项目特殊品味污染另一款风格迥异的新游戏项目。

---

## 五、「复杂系统：先对话探索方案 → 再按需拆分结构化任务 Todo List」端到端流程设计

本节针对制作人明确提出的核心流程诉求——**「对于较复杂的系统，可能需要先与 AI 对话探索出一个方案，再决定是否将方案拆分为具体任务 todo list，并为每项任务明确实现目标、涉及文件等」**——给出贴合 GameStudio 现有极简三栏架构的完整交互与技术方案。

### 5.1 全链路状态流转图

```mermaid
flowchart TD
    Start["制作人在主输入舱发消息<br/>(输入舱底部轻量切换: 自动 | 探索, 快捷键 Shift+Tab)"] --> Route{"模式 / 轨道判定"}
    Route -- "自动态 + L1 清晰小需求" --> FastLane["Superintend 秒派单<br/>走标准 Worker + 自动门禁合入"]
    Route -- "自动态 + L2 中等歧义" --> L2Lane["快探后推送 L2 目标与默认假设速览卡<br/>后台乐观开跑 · 主对话可随时 Steer"]
    Route -- "用户切至「探索」态<br/>或 L3 复杂/开放式系统" --> Explore["进入只读探索态 (Pass-through 直通)<br/>T3 强模型 + PEER_READONLY_SANDBOX<br/>实读源码 / REPO_MAP / CONSTRAINTS / 现行 Wiki"]

    Explore --> Clarify["多轮轻量共创对齐<br/>• 最多 3 问（每题附推荐默认）<br/>• 涉及 UI/IA 可先出右侧 HTML 预览草图"]
    Clarify --> LivingPlan["右侧停靠检查栏实时更新<br/>「活方案卡 Living Plan Artifact」<br/>目标 · 非目标 · 锁定决策 · 架构摘要 · 验收口径"]

    LivingPlan --> Decision{"制作人下一步拍板<br/>（无需强行进入研发）"}
    Decision -- "继续聊 / 在方案卡批注" --> Clarify
    Decision -- "仅沉淀方案, 暂不开工" --> SaveDoc["保存至 .gamestudio/plans/<br/>或一键提权固化入 docs/ Wiki"]
    Decision -- "觉得合适, 拆成执行清单" --> SplitTodo["AI 生成结构化文件级 Task Todo List<br/>每项含: 编号 / 实现目标 / 涉及文件 / 依赖 / 验收标准"]

    SplitTodo --> SafetyCheck["引擎确定性体检:<br/>1. 写集交集检测 (冲突项自动转串行或建议合并)<br/>2. 强耦合改动防碎片化打包"]
    SafetyCheck --> EditTodo["制作人可在右侧栏直接勾选/排序/删改条目<br/>并可选「直接按此开跑」或「仅存清单」"]
    EditTodo -- "点击「按清单开跑」" --> ExpandTickets["SchedulingEngine 批量展开为<br/>带真实 dependsOn 的标准工单<br/>(可按 taskType 跨 CLI + 末尾挂独立盲审/QA)"]
    ExpandTickets --> ExecLoop["后台并发/串行执行<br/>右侧栏实时勾选 Todo + 流式查看 + 随时 Steer<br/>合入前执行意图锚定盲审 → L0/L1 合入交付"]
```

### 5.2 五阶段细化设计

#### Stage 1 · 极简无扰入口（严格守住三栏克制红线）
- **UI 位置**：严禁在主画布上方新增模式切换 Tab（严格遵守 `CONSTRAINTS.md §1` 禁止顶部堆叠冗余 Tab 及 [`docs/design/product-ux-review-v2.md`](../design/product-ux-review-v2.md) 对聊天框周边减噪的要求）。
- **交互形态**：仅在主输入舱左下角放置一枚极简双态胶囊 **`自动 | 探索`**（支持 `Shift+Tab` 快捷键切换，默认永远停留在 `自动`）。
- **智能弱提示降级**：即使制作人忘了切换、在 `自动` 态输入了一条高复杂度/开放式重构需求（例如 *「重新设计一套完整的插件市场和沙盒安全模型」*），L3 判别器也会优先拉入只读探索态而非盲目派出一张巨单，并附带一句轻提示：*「这是一个跨模块较复杂的系统，已先为您读取现有代码进入探索讨论；若确认无需探讨，回复『直接干』即可跳过。」*

#### Stage 2 · 基于源码事实的只读多轮探索
- 探索会话享有**项目仓库、现行 Wiki（`docs/`）、`REPO_MAP.md` 与 `CONSTRAINTS.md` 的全量只读权限**，但**物理禁写源码、禁跑修改性 Shell**（延续 OpenCode `Plan` 与 Cline `Plan` 的安全隔离哲学）。
- **会话体验**：主对话保持人类与 AI 的干净自然语言交流，AI 在回答前先快速查证真实代码现状（例如 *「我查了当前 `StudioSettingsView.tsx` 与 `004_orca_dispatcher.sql`，发现目前共有 X 个分组，其中 A 和 B 实际共用了同一张表…」*），把「先帮制作人盘清现实家底」作为探索起点，彻底消除虚空架构空谈。

#### Stage 3 · 活方案卡片（Living Plan Artifact）与自主停靠边界
- 随着对话收敛，探索引擎结构化同步输出一份轻量 **Living Plan**，渲染在右侧非遮挡停靠检查栏（`ExecutionInspectorDrawer`，`340..680px`）：
  1. **目标与非目标（Goals & Non-Goals）**：各 1–3 句，明确本次做什么、**明确这次不做哪些以免范围蔓延**；
  2. **已锁定决策与默认假设**：标明哪些是制作人亲口定下的、哪些是 AI 按规范采用的默认做法；
  3. **核心设计摘要与影响面**：涉及的模块边界、数据流或交互改动（若涉及 UI/玩法，可嵌「预览 HTML 草图」链接直接原地渲染）；
  4. **验收标准（Acceptance Criteria）**：供人眼与后续盲审共同对齐的 3–6 条具体检验条目。
- **制作人随时拥有全部控制权**：
  - 聊一半发现方向不对 → 直接说换方向，活方案立即刷新，**零文件被弄脏**；
  - 只想先研究清楚留个文档 → 点「**仅保存方案**」，流程就此干净结束，**绝不强迫必须派单或写代码**；
  - 方案成熟准备落地 → 点击「**拆分为任务清单（Todo List）**」（也可直接在对话中说*「按方案 2 拆成任务清单吧」*）。

#### Stage 4 · 结构化文件级 Task Todo List 契约与防碎片化体检

当制作人决定将方案拆分为具体任务清单时，探索引擎输出一份强类型结构化清单（建议定义于 `@gamestudio/protocol`，承接并深化前序调研 `tkt-cc214aa9` Phase 1 的 Sub-Plan Schema）。每项任务必须明确以下核心字段：

```json
{
  "planId": "plan-9b827fdf",
  "title": "设置中心信息架构重分类与信任模式联动",
  "summary": "将设置中心重组为工作台/AI与调度/扩展与系统三组九类，并将 trustLevel 接入后端调度分流。",
  "goals": [
    "按频率与职责重组 9 个设置分类，消除同组混杂",
    "打通 studio_settings.trust_level 到三轨分流判定"
  ],
  "nonGoals": [
    "本次不修改左下角头像与 CD 冷却圆盘位置"
  ],
  "lockedDecisions": [
    "保留 3 组 9 分类，默认 trustLevel 为 key_decisions"
  ],
  "tasks": [
    {
      "key": "t1_protocol_routing",
      "title": "协议与设置快照补齐 trustLevel 读取",
      "goal": "在调度快照读取 trust_level 并补齐三轨判定纯函数及单测",
      "roleLabel": "Backend Protocol & Engine Engineer",
      "taskType": "coding",
      "executionGranularity": "ticket",
      "targetFiles": [
        "packages/protocol/src/scheduling-routing.ts",
        "apps/server/src/scheduling/scheduling-orchestrator.ts",
        "apps/server/tests/task-type-routing-and-settings.test.ts"
      ],
      "dependsOnKeys": [],
      "acceptanceCriteria": [
        "readSettingsSnapshot 准确返回 trustLevel",
        "新单测验证三档 trustLevel 下 L1/L2/L3 行为差异"
      ],
      "verificationCommand": "TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run apps/server/tests/task-type-routing-and-settings.test.ts"
    },
    {
      "key": "t2_settings_ui_reorg",
      "title": "设置中心三组九类布局与交互重组",
      "goal": "按探索确认的新分类重组 StudioSettingsView，保持 --gs-* 令牌与三栏零破坏",
      "roleLabel": "Frontend UI Engineer",
      "taskType": "frontend_ui",
      "executionGranularity": "ticket",
      "targetFiles": [
        "apps/web/src/components/StudioSettingsView.tsx",
        "apps/web/tests/settings-navigation.test.tsx"
      ],
      "dependsOnKeys": ["t1_protocol_routing"],
      "acceptanceCriteria": [
        "3 组 9 分类完整呈现，所有既有设置项无丢失、保存不回退",
        "Light/Dark 主题下 1360x860 布局无溢出"
      ],
      "verificationCommand": "TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run apps/web/tests/settings-navigation.test.tsx"
    },
    {
      "key": "t3_blind_e2e_qa",
      "title": "独立跨 CLI 实机端到端与意图验收",
      "goal": "在独立只读上下文核对界面分类与设置保存联动，跑全量门禁",
      "roleLabel": "Independent QA Verifier",
      "taskType": "qa_verify",
      "executionGranularity": "ticket",
      "targetFiles": [],
      "dependsOnKeys": ["t2_settings_ui_reorg"],
      "acceptanceCriteria": [
        "build/typecheck/test 全绿",
        "Playwright 实机验证 0 console errors 且符合 lockedDecisions"
      ],
      "verificationCommand": "TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run build && TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck"
    }
  ]
}
```

> **两道必装的确定性工程防护（汲取 DeepMind `arXiv:2512.08296` 与 Cognition 教训）**：
> 1. **文件写集重叠自动串行化（Disjoint Write Scope Guard）**：控制面在呈现清单给制作人前，确定性比对并行任务（互不依赖）的 `targetFiles`——若存在相同文件或强耦合目录交集，自动插入 `dependsOnKeys` 串行依赖边（或标注警告建议合并），从根源避免多个 Worktree 改同一文件导致合并冲突；
> 2. **防过度碎片化打包（`ticket` vs. `substep` 双粒度）**：若多项子任务修改的是同一层紧耦合代码（例如同在一个状态机文件里改 3 个方法），系统不拆成 3 个独立 Worktree 工单（避免跨上下文「传话筒失真」与 39%–70% 顺序推理退化），而是**收拢为 1 张父工单内的有序 `substep` 清单**，由单一强模型在完整连续上下文里逐条勾选做完。

制作人在右侧停靠栏看到该 Todo List 后，只需：
- **不改直接干**：点一次 **「按清单开跑（共 3 项）」**；
- **轻量微调**：勾选掉不想这批做的项、拖拽/调整顺序、或在输入框补充修改某项的 `targetFiles` / `goal`，再点开跑；
- **仅保存不动工**：点 **「保存为待办计划」** 留存，随时后续恢复触发。

#### Stage 5 · 自动展开执行、统一进度投影与意图收口
- 点击「按清单开跑」后，`SchedulingEngine` 批量生成对应 `scheduling_tickets`（将 `goal`、`targetFiles`、`lockedDecisions`、`acceptanceCriteria` 一并固化入工单契约），按 `taskType` 路由到对应最佳订阅 CLI/模型并发或按 `dependsOn` 依次推进；
- **界面极简不刷屏**：主对话区保留紧凑的「清单总进度胶囊」（如 `已展开 3 项任务 · 当前执行 1/3`），右侧停靠检查栏同步呈现每项 Todo 的勾选状态、涉及文件标签、底层协作网节点与实时 Steer 纠偏框；
- **自动闭环收尾**：每张写代码工单在 `worker_request_merge` 前自动携该工单的 `acceptanceCriteria` + `targetFiles` 走**意图锚定异构盲审**，确认未偏离方案与目标后再进入 L0/L1 合并队列。

### 5.3 与 GameStudio 现行硬约束的逐项兼容性核验

| 现行硬约束（`docs/_ledger/CONSTRAINTS.md`） | 本流程适配与合规方式 | 是否突破或冲突 |
| :--- | :--- | :--- |
| **§1 极简三栏桌面流与左下角极简页脚** | 模式切换仅在输入舱内放一枚紧凑胶囊；Living Plan、HTML 草图预览与 Task Todo List **全部收敛于右侧非遮挡停靠检查栏 `ExecutionInspectorDrawer`（`340..680px`）**；禁止在中间画布顶部新增 Tab。 | **100% 兼容** |
| **§2 Wiki 准入边界与协议一致性** | 探索过程的中间草稿、未定稿清单与预览 HTML 全部落在 `.gamestudio/plans/<planId>/`（天然被 `evaluateWikiAdmission` 隐藏目录规则隔离出 Wiki）；仅当方案显式定稿固化时才按需归入 `docs/` 并标注标准 Frontmatter。 | **100% 兼容** |
| **§3 外置盘与运行环境硬约束** | 所有探索缓存、HTML 预览临时输出与测试均沿用 `/Volumes/FData` 外置盘，不写入 `/tmp`。 | **100% 兼容** |
| **§4 TDD 与全量门禁** | 展开的每个代码类 Todo 均自带 `verificationCommand`，并在合入队列经受 `.gamestudio/gate.json` 与全量 `build/typecheck/test`。 | **100% 兼容** |
| **§5 Superintend 总控角色边界** | 采用下文推荐子路径 **C2**（薄路由 + 独立只读 Explore Agent Pass-through 直通）时，`Superintend` 本身依然保持纯调度、零源码、零方案，**完全不需动摇 §5 红线**。 | **100% 兼容** |

---

## 六、四大可选架构方向深度对比与推荐落地路线

### 6.1 方案 C 内部工程实现路线深度取舍（C1 vs. C2）

若制作人认可「**方向 C：读写分离双态 Super Agent + 三轨自适应 + Explore-to-Todo**」，在服务端架构上存在两条具体实现路径可供选择：

| 对比维度 | 子路径 C1：改造 `Superintend` 本身支持双模式 | **子路径 C2（强烈推荐）：薄路由 + 只读 Explore Agent Pass-through 直通** |
| :--- | :--- | :--- |
| **核心形态** | 让现有 `Superintend` 会话按模式动态切换 `COORDINATOR_SANDBOX_POLICY` 与 `PEER_READONLY_SANDBOX_POLICY`，同时修订 `CONSTRAINTS.md §5` 与 `auditCoordinatorBoundary` 允许总控在探索态输出方案。 | 保持 `Superintend` 极薄纯调度与 `CONSTRAINTS.md §5` **完全不变**；新增一级会话角色 `explorer`（复用 `PEER_READONLY_SANDBOX_POLICY` + T3 强模型），进入探索态或 L3 时由引擎 **Pass-through 直通**把后续对话直接交给 `Explorer` 会话。 |
| **模型与成本解耦** | 较难（热会话绑定同一模型，快路由用 T3 太贵且慢，探索用 flash 又太笨）。 | **天然完美解耦**：L1 路由继续用轻快模型跑 ~8s；探索对话自动启用 **T3 强模型** 深度读码推演。 |
| **上下文污染风险** | 高（调度工单摘要与源码片段、方案讨论混在同一条总控上下文中，迅速膨胀引发轮转失忆）。 | **零污染**：`Explorer` 独占干净探索会话上下文，探索结束后只把精炼的结构化 `ExploreTaskTodoPlan` 交给 `SchedulingEngine` 展开。 |
| **与 `CONSTRAINTS.md §5` 冲突度** | 需修改核心硬约束账本与六通道审计器逻辑，存在回归风险。 | **零冲突、零削弱**：总控六通道防瞎拍方案围栏完好保留；方案探索能力归属专门只读的 `Explorer` 会话。 |
| **复用现成资产比例** | 中 | **极高（~85%）**：直接复用现有 `AcpRuntimeDriver`、`PEER_READONLY_SANDBOX_POLICY`、SQLite 会话持久化、`workerStreams` 实时流渲染、`ExecutionInspectorDrawer` 与 `dependsOn` 引擎。 |

### 6.2 三阶段渐进式落地路线图（MVP → v1.1 → v1.2）

建议遵循「**先修断连与跑通探索拆单主干，再补齐对齐闭环，最后沉淀长期口味记忆**」的务实节奏（同时可自然吸收前序 `tkt-cc214aa9` Phase 1 的 `dependsOn` 展开能力）：

1. **MVP（首期最高杠杆闭环 —— 立即解决「盲派乱做」与「复杂不能先聊」）**：
   - **打通 `trustLevel` 与基础三轨判定**：`readSettingsSnapshot` 正式读取 `trust_level`，落地 L1/L2/L3 判定器。
   - **上线 `自动 | 探索` 双态切换 + C2 只读 Explore 直通**：探索会话使用 `PEER_READONLY_SANDBOX_POLICY` + T3 强模型，强制最多 3 问高杠杆澄清（带推荐默认）。
   - **右侧停靠栏 Living Plan + 结构化 Task Todo List**：支持展示目标、非目标、涉及文件、验收标准及写集重叠防冲突检查，提供「仅保存方案」与「一键展开为标准工单并开跑」（即完全落地 `tkt-cc214aa9` 的 Phase 1 Plan-First 展开）。
2. **v1.1（意图一致性闭环加固 —— 彻底压低返工率）**：
   - **上线 L2「目标与默认假设速览卡」乐观执行流**：中度模糊需求亮出默认假设后后台乐观开跑，主对话置顶显示可点击随时纠偏（Steer）胶囊，不卡死心流又能一秒拦偏。
   - **升级意图锚定异构盲审（Intent-Anchored Blind Review）**：将 `goals` / `lockedDecisions` / `acceptanceCriteria` / `targetFiles` 注入 `buildBlindReviewPrompt`，对 L2/L3 任务默认开启合入前盲审自愈 1 轮。
   - **探索态 UI/玩法轻量预览**：支持在探索阶段一键生成单文件 HTML 交互草图/配置样板并在右侧检查栏预览。
3. **v1.2（越用越懂的长期进化 —— 持续压低心智负担）**：
   - **跨会话 Taste Profile（制作人口味记忆）**：从返工与交互纠偏中提炼轻量软偏好清单并按项目/全局作用域可控注入。
   - **按实测数据决定是否进入 `tkt-cc214aa9` Phase 2**：仅当观测到探索拆单仍频繁出现「执行中途需动态重拆」瓶颈时，再引入异步休眠式 `Depth ≤ 1` Task Lead。

---

## 七、待制作人拍板的 5 项关键决策清单（D1–D5）

本报告为纯调研交付，以下 5 项决策请制作人审阅拍板，确认后即可作为下一阶段正式设计与研发工单的锁定输入：

| 编号 | 决策议题 | 默认推荐选项（基于本调研实证） | 备选方案 |
| :--- | :--- | :--- | :--- |
| **D1** | **总体演进方向与工程架构路径** | **采纳方向 C + 子路径 C2**（三轨自适应摩擦 + 极薄路由与 T3 只读 Explore Agent Pass-through 直通 + Explore-to-Todo 结构化展开，同时一并落地 `tkt-cc214aa9` Phase 1）。 | 维持现状仅调高总控模型（方向 A）；或修改 §5 让总控直接读源码（方向 C1）。 |
| **D2** | **L2 中等模糊需求的默认交互方式** | **「显式亮出默认假设 + 后台乐观开跑 + 随时主对话打断（Steer）」**：不中断工作流等待点击，只把隐式瞎猜变成一眼可见的默认假设卡。 | 必须等制作人点「确认」按钮后才启动 Worker（对齐更严，但略增点击摩擦）。 |
| **D3** | **关于 `CONSTRAINTS.md §5` 总控边界的处理** | **借 C2 保持 §5 原样锁定**：`Superintend` 依然零代码/零方案，只读探索与方案共创归属新增的 `Explorer` 会话。 | 修订 §5 与 `auditCoordinatorBoundary`，允许 `Superintend` 在只读探索模式下产出方案。 |
| **D4** | **Task Todo List 展开后的默认质量门禁** | **对探索拆单及 L2 任务默认开启「意图锚定预合入盲审」**（对照探索期确认的 `acceptanceCriteria` 与 `targetFiles` 做异构审查，失败自动打回修 1 轮），仅 L1 极简任务跳过以省额度。 | 保持 `autoPreMergeReviewEnabled` 全局默认关闭，由制作人手动按需触发。 |
| **D5** | **UI / 交互架构类复杂任务的探索前置动作** | **推荐支持先生成零外链单文件 HTML 预览草图**，在右侧停靠检查栏确认结构与氛围后再拆 Todo 写业务代码。 | 仅以纯文字 Markdown 方案与文件清单确认，不生成预览草图。 |

---

## 八、未核实项与待验证实验清单（`[待验证]`）

秉持事实核查底线，以下 4 项关键运行指标无法通过静态源码与文献调研直接测定，建议在 MVP / v1.1 落地后通过实机统计验证：

1. **三轨分流（L1 / L2 / L3）的真实误判率与阈值校准**：轻模型或规则启发式在游戏研发场景下的分类准确率（例如是否把「看似简单实则涉及全局状态机的改法」误判进 L1，或把简单需求误拉进 L3 导致啰嗦），需积累 30–50 条真实工单轨迹校准判定阈值与用户手动覆盖率。
2. **「前置 T3 探索 + 意图锚定盲审」与「省下多轮全栈返工」的订阅额度净账（FinOps）**：在本地多 CLI 订阅池计费模型下，前置多花 1 次强模型只读探索 + 1 次盲审，相较于目前因方向偏差导致 1–3 次整单重做（每次重做包含多轮编码、测试、合入），净消耗预计下降，但具体节省比例需真实数据计量。
3. **L2 乐观执行的最佳干扰窗口设计**：当 L2 卡片推送后，是立即启动后台 Worker（靠 `interrupt=true` Steer 改向），还是给 10–15 秒极短可取消缓冲窗口再启程，在体验体感与计算浪费之间需要制作人实机试用评估。
4. **Taste Profile 软记忆的跨游戏项目迁移边界**：工作台自身 UI 口味（如极简中性灰、避免冗余信息）可全局通用，但具体游戏项目的玩法/美术口味可能项目间互斥，需验证「工作室级习惯 vs. 单项目品味」的合理默认分层。

---

## 九、证据与参考文献索引

### A. GameStudio 仓库内部源码与规范实证 `[已实证]`

1. `docs/_ledger/CONSTRAINTS.md` — 不可压缩硬约束（§1 极简三栏与极简页脚、§2 Wiki 准入与协议一致、§3 外置盘、§4 TDD 与门禁、§5 Superintend 总控角色边界）。
2. `docs/_ledger/STATE_DIGEST.md`（L8–9）— 近期真实返工记录（`Settings Information Architecture Engineer`、`Artifact Semantics Discussion Facilitator` 先讨论再落地案例）。
3. `docs/tech/deepseek-superagent-and-sub-scheduler-feasibility-v1.md` — 前序架构调研（工单 `tkt-cc214aa9`，2026-12-11）。
4. `docs/tech/coordinator-role-boundary.md` & `packages/protocol/src/coordinator-boundary.ts`（L76–291）— 总控内容边界规则与 `auditCoordinatorBoundary` 六通道硬校验。
5. `apps/server/src/scheduling/runtime-driver.ts`（L35–89）— `COORDINATOR_SANDBOX_POLICY` 与 `PEER_READONLY_SANDBOX_POLICY`。
6. `apps/server/src/scheduling/scheduling-mcp-gateway.ts`（L573–680, L987–1121）— `COORDINATOR_TOOLS` 与 `WORKER_TOOLS`。
7. `apps/server/src/scheduling/scheduling-orchestrator.ts`（L1306–1363 `readSettingsSnapshot` 缺失 `trustLevel`、L4219–4470 `handleRouteTurnEffect` 上下文范围、L5125–5169 `workerPrompt`、L5915–6050 `handleMergeTicketEffect`）。
8. `apps/server/src/scheduling/acp-provider-registry.ts`（L193–197, L265–296）& `apps/server/src/db/migrations/004_orca_dispatcher.sql`（L6–11）— 默认 `opencode2` 与 `PREFERRED_SUBSCRIPTION_MODELS`（`flash` 模型优先）及 `trust_level` 建表定义。
9. `packages/protocol/src/scheduling-routing.ts`（L54–67）— `DEFAULT_MODEL_FALLBACK_POLICY`（`autoPreMergeReviewEnabled: false`）。
10. `apps/server/src/scheduling/cross-cli-collaboration.ts`（L433–491）— `buildBlindReviewPrompt` 基于原始 `mandate` 执行审查。
11. `apps/web/src/components/StudioSettingsView.tsx`（L2175–2215）& `apps/web/src/components/WorkerLiveChatPanel.tsx`（L101, L565–570, L1320–1379）& `apps/server/tests/worker-live-chat.test.ts` — 设置页 `trustLevel` 控件与实时流/Plan 进度/Steer 打断机制。
12. `apps/server/src/services/project-knowledge-service.ts`（L485–565）& `apps/server/src/scheduling/concurrency-policy.ts`（L1–111）— Wiki 准入判定 `evaluateWikiAdmission` 与纯调研并行路径守卫。
13. 现行多轮设计/UX 演化文档：`docs/design/product-ux-review-v2.md`、`docs/design/general-workspace-and-universal-dispatcher-v2.md`、`docs/art/visual-polish-v2.1.md`、`docs/art/visual-redesign-v3.md`、`docs/art/inspector-and-four-views-redesign-v4.md`、`docs/art/subscription-quota-redesign-v2.md`、`docs/tech/wiki-rework-filter-and-visual-v2.md`、`docs/tech/mobile-app-redesign-v2.md`。

### B. 外部公开权威资料与学术研究 `[已实证]`

1. **DeepSeek Harness Team (2026-10-31)** — `deepseek-ai/dsh-superagent-prototype`（MIT）与设计文档 *"Exploring Super-agent Design: Towards a More Autonomous Agent System"*（Attention Budget、Router-Worker、Pass-through、Admission Matrix、Proactive yet quiet）：<https://github.com/deepseek-ai/dsh-superagent-prototype>
2. **Anthropic (2026)** — *Measuring AI Agent Autonomy in Practice*（Deployment Overhang 与经验悖论：资深用户更常自动放行但更频繁中断纠偏）；Claude Code *Plan Mode* 与 *Auto Mode*（基于模型分类器的分级自主与连续拦截降级文档）。
3. **Anthropic Engineering (2025 末)** — *Effective Harnesses for Long-Running Agents*（Initializer `feature_list.json` + Coding Agent 单特性循环 + 端到端实机验证）。
4. **Anthropic Engineering (2024–2025)** — *Building Effective Agents* & *How we built our multi-agent research system*（+90.2% 增益、~15× Token 放大、Effort-Scaling Rules）。
5. **Cursor / Cognition (Devin) / OpenCode / Cline 官方工作流文档（2025–2026）** — Cursor *Plan Mode*（澄清提问 + 可编辑 Markdown Plan + Todo → Build）；Devin *Interactive Planning*；OpenCode *Plan / Build*（`Tab` 只读探索切换）；Cline *Plan / Act*；Walden Yan *Don't Build Multi-Agents*（传话筒失真、隐式决策冲突、单线程写原则）。
6. **Google Antigravity & OpenAI Codex App 官方文档（2025–2026）** — Google Antigravity（Manager View、Implementation Plan Artifact、Artifact Review Policy、Async Comments & Co-steering）；OpenAI Codex Desktop App（Git Worktrees、`AGENTS.md` / `PLANS.md` ExecPlan、Steering）。
7. **AWS Kiro & GitHub Spec Kit（2025–2026）** — Spec-Driven Development（`Constitution → Spec → Plan → File-Level Tasks`）。
8. **意图对齐、主动澄清与多代理失效学术实证**：
   - *ClarifyGPT*（Mu et al., FSE / arXiv，一致性检测识别需求歧义并提问）；
   - *ClarifyCoder & ClarifyCodeBench*（2025–2026，代码大模型澄清能力基准）；
   - *Ask or Assume? Uncertainty-Aware Clarification-Seeking in Coding Agents*（2026-09，不确定性感知暂停提问与 Intent Agent）；
   - *Knowing When to Stop: The Evidence–Action Gap in Coding Agents*（2026-10，证据-行动断层与过度坚持）；
   - *PPP: Productivity, Proactivity, Personalization*（2026-08，RL 平衡主动澄清与防过度打扰）；
   - Google Research / DeepMind / MIT（Kim et al., `arXiv:2512.08296`）& UC Berkeley MAST（Cemri et al., `arXiv:2503.13657`）。
