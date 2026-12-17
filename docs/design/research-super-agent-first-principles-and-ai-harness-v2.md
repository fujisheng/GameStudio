---
status: canonical
version: 2.0
doc_type: reference
wiki: true
ticket: tkt-c8f5fe01
updated_at: 2026-12-17
---

# 深度调研报告：从第一性原理与前沿 AI Harness 研究出发，构建低心智负担且目标一致的 GameStudio Super Agent 体系（v2）

> **调研基准日**：2026-12-17  
> **关联工单**：`tkt-c8f5fe01`（岗位：`Super Agent First-Principles Researcher`）  
> **交付定位**：面向制作人审阅的深度第一性原理分析、前沿 AI Harness 工程综述、GameStudio 实机全周期复盘与目标系统蓝图文档（纯调研与架构设计交付，未改动业务代码）。  
> **与前序调研的承接演进**：  
> - 前序 [`docs/tech/deepseek-superagent-and-sub-scheduler-feasibility-v1.md`](../tech/deepseek-superagent-and-sub-scheduler-feasibility-v1.md)（`tkt-cc214aa9`）论证了「**否决多层常驻子调度，推荐 Plan-First 展开 + 有界 Task Lead**」；  
> - 前序 [`docs/design/research-super-agent-alignment-and-explore-workflow-v1.md`](research-super-agent-alignment-and-explore-workflow-v1.md)（`tkt-6c5723c6`）提出了「**三轨自适应摩擦 + C2 只读 Explore 直通 + Explore-to-Todo**」；  
> - 本报告（**v2**）退回**第一性原理**重新审视「人与 AI 交互中人到底该干什么」，结合 **2025–2026 前沿 AI Harness 全景研究** 与 **GameStudio 截至 2026-12-17 全量真实项目运行实证复盘**，将其升级为一整套可落地的 **GameStudio 四维全栈 AI Harness 架构蓝图**。  
> **隐私与脱敏声明**：鉴于本仓库为公开项目，文中引用之内部实战游戏项目数据均已执行脱敏标签化处理（以**项目 A / B / C / D** 指代），且全程使用仓库相对路径，不含本机私有绝对路径、账号或敏感凭据。  
> **三态证据标注口径**：  
> - **`[已实证]`**：直接核验自当前仓库源码、现行 `canonical` 文档/账本、生产控制面只读运行账本统计，或公开权威一手工程文章/论文；  
> - **`[推断]`**：基于多条 `[已实证]` 线索推演得出的结构性因果判断与架构收益评估；  
> - **`[待验证]`**：尚未在实机对照实验中完成量化测定的假设项，集中汇总于第八章。

---

## 第一章：执行摘要与核心破局论断（一页纸决策速览）

### 1.1 为什么「减少操作」之后反而「来回返工」？—— 总心智负担的第一性原理公式

制作人在长期实战中敏锐捕捉到一个看似矛盾的现象：**「用上 Super Agent 模式后确实少了很多繁琐操作，心智负担降下来了，但常常出现一个功能来回做好几轮、做出来的东西不是自己想要的；同时又绝不希望退回到『先写死方案、每步必须人工审阅点确认后再往下走』的传统重流程。」** `[已实证]`

从第一性原理出发，人与 AI 协同研发中的**真实总心智负担（$C_{\text{total}}$）**并非简单的「交互点击次数」，而是由四项之和决定的：

$$C_{\text{total}} = \underbrace{F_{\text{align}}}_{\text{事前对齐摩擦}} + \underbrace{T_{\text{noise}}}_{\text{过程监督与噪声税}} + \underbrace{P_{\text{drift}} \times R_{\text{rework}}}_{\text{目标偏差率} \times \text{单次返工重做成本}} + \underbrace{D_{\text{verify+cog}}}_{\text{事后验收负荷与认知债务}}$$

过去一年业内常见的两种失败模式，本质上都是只压低了公式的某一项而让另一项爆炸 `[推断]`：
1. **传统步步审批（Heavy HITL）**：把 $P_{\text{drift}}$ 压低了一部分，但把 $F_{\text{align}}$ 与 $T_{\text{noise}}$ 拉高到极值——触发学术界实证的 **审批疲劳（90%+ 机械点“同意”）** 与 Bainbridge **自动化铁律悖论**，制作人退化成无休止点“确定”的橡皮图章。
2. **当前极简盲派直跑（Blind Fire-and-Forget）**：把 $F_{\text{align}}$ 几乎压到 $0$，但因为缺失事前轻量锚定、缺失主观域多模态评估与常驻规则记忆，导致 $P_{\text{drift}}$（方向跑偏率）急剧升高，且每次跑偏都要等 1–6 小时全栈改完、甚至打包到真机才被发现，使 $(P_{\text{drift}} \times R_{\text{rework}}) + D_{\text{verify+cog}}$ 成倍放大——**省下了事前 1 分钟确认，换来事后 6 小时来回返工的 8 轮折腾** `[已实证]`。

### 1.2 核心诊断：GameStudio 建成了半套世界级 Harness，但缺了另外半套

按照 2026 年 AI 工程界已收敛的公理 $\text{Agent} = \text{Model} + \text{Harness}$，对当前仓库源码与真实运行期数据（共 **137 张工单、151 条制作人消息、约 238.7 小时累计工单耗时**）的交叉核查揭示了一个非常清晰的事实 `[已实证]`：

- **GameStudio 已经拥有业内一流的「执行底座 Harness（Execution Harness）」**：自研 ACP 多 CLI 调度、工具级沙箱、6 通道总控内容边界、工单原文保真（Mandate Fidelity）、隔离 Git Worktree 只读快照、L0/L1/L2 三级合入漏斗、配额容灾与断点续接均已十分扎实。
- **但缺失了决定「是否做对东西」的另外三块拼图**：
  1. **缺「意图与探索 Harness（Intent & Explore Harness）」**：设置页已有 `trustLevel` 开关却在调度引擎里被读 **0 次**；主控默认运行轻快模型且被物理禁读源码，导致「改一个文案」与「重构整套游戏美术画风/设置中心架构」走同一条零对齐直通车道；
  2. **缺「感知与多模态独立评估 Harness（Perceptual & Evaluator Harness）」**：虽然已建好跨 CLI 异构盲审总线（`worker_request_review`），但 `autoPreMergeReviewEnabled` 默认 `false` 且仅覆盖隔离 Worktree（跳过 `serial_shared`），导致 **137 张生产工单中独立盲审真实触发次数为 `0`**；同时针对游戏画风/UI 的修改缺乏「设计稿锚定 + 实机截屏对比」自动自检，全靠制作人肉眼反复打包看 APK 充当“人形渲染器”；
  3. **缺「常驻蓝图与品味进化 Harness（Standing Blueprints & Taste Memory Harness）」**：制作人反复叮嘱的流程规矩（如“重大改动自动打包并通知”）和审美偏好（如“不要 SVG、不要硬框、中性灰”）停留在易逝对话中，既没变成确定性 Hook，也没形成“犯一次错 → 永久固化规则”的 Hashimoto 自进化飞轮（现有 `evolution_proposals` 3 条全被拒绝）。

### 1.3 一页纸全景映射：人的 5 项职责 → 4 类实战痛点 → 6 大目标 Harness 方案

| 人的不可替代职责（第一性原理） | 前沿 AI Harness 对应支柱 | GameStudio 实战暴露的突出问题 `[已实证]` | 推荐目标方案子系统（H1–H6） | 预期效果 `[推断]` |
| :--- | :--- | :--- | :--- | :--- |
| **1. 定义意图、边界与取舍** | Intent Engineering · Progressive Disclosure · Explore/Build 分离 | 总控禁读源码 + `flash` 快模型盲派；复杂度/模糊度不分轨；复杂系统难先聊方案再拆单 | **H1：双维自适应三轨路由 + C2 只读探索直通（含 Explore-to-Todo）** | 简单事继续 0 摩擦直跑；复杂/模糊事不盲猜，先看清代码再按需拆 Todo |
| **2. 锚定审美、品味与体验** | Visual Spec / Living Artifact · Taste Persistence | 项目 B 画风连改 **8+ 单（>30 小时）**、首页/选关各返工 **4 轮**；项目 A 视觉/图标/检查栏/移动端多轮推倒 | **H1-Visual（Visual Anchor First）+ H3（双作用域 Taste Profile）** | 主观视觉类先用 15 分钟出概念图/HTML 草图锁死锚点再写代码，大幅压缩整单重做 |
| **3. 守卫不可逆风险边界** | Guides（前馈不变量）· Least-Privilege Sandbox | 改背景顺带改坏球体、改首页把标题改丢；决策卡被脏主干/运维弹窗刷屏，**53%–60% 沦为 `superseded`** | **H2（Non-Goal 路径保护门禁）+ H4（运维噪声与产品决策通道分离）** | 基础设施异常静默自愈；决策卡只留真需要人拍板的高杠杆取舍（≤3 题+默认项） |
| **4. 终局主观体验与现实验收** | Verifier's Law · GAN 式独立 Evaluator · Sprint Contract | 137 单中 `review = 0`；项目 B **22.2% 工单是手动喊“打包”**；设计稿与实机差异靠人装 APK 发现 | **H2（Intent-Anchored + 多模态视觉盲审 Evaluator + 30 秒秒判验收包）** | AI 自己先对照锚点图与实机截屏自查打回；制作人只需 30 秒做对比与红线圈选 Steer |
| **5. 沉淀经验、进化系统规则** | Hashimoto 原则 · Deterministic Blueprints · Trace Analyzer | 口头交代「以后自动打包通知」次日即忘，被迫手动再喊 3 次；自进化提案 `3/3` 被拒 | **H3（`.gamestudio/hooks.json` 常驻蓝图 + 返工归因进化飞轮）+ H5/H6（引擎并发与定期减法）** | 每次返工或重复叮嘱一键固化为永久规则，Harness 越用越贴合制作人口味且不过度膨胀 |

---

## 第二章：第一性原理分析——人与 AI 协作中，「人到底需要干什么？」

在讨论任何具体的 UI 按钮、模型选型或调度代码之前，必须先回答一个最根本的问题：**当 AI 拥有越来越强的编码、检索、执行与自我纠错能力时，人在人机协作回路中的「最小必要且不可替代的职责集合」究竟是什么？**

### 2.1 剥离表象：软件与游戏研发的三个本质阶段

任何数字产品与游戏的生产过程，在信息论与控制论意义上都可拆解为三件事 `[推断]`：
1. **价值与偏好定义（Defining Value & Taste）**：决定「为什么要做它」「做成什么体验才叫好/好玩/高级」「在时间、成本、范围冲突时牺牲哪一个」。这是一个**主观效用函数定义问题**——物理世界里并不存在客观公式能替代制作人说出“森系要自然平静，不要过于写实的木板”或“设置界面某几项放一起看着很别扭”。
2. **状态空间搜索与工程构造（Searching & Constructing Implementation）**：在给定目标与边界内，阅读既有代码、设计数据结构与接口、编写前端/引擎/服务端代码、跑通编译与测试、处理依赖冲突。这是一个**大状态空间下的约束求解问题**——恰恰是 LLM + 工具沙箱最擅长、而人类精力消耗最枯燥的领域。
3. **现实语义对齐与体验验证（Grounding & Reality Verification）**：验证产出的软件在真实运行环境（浏览器、手机真机、Unity 画面）中，是否既满足客观正确性（不崩、不卡、数据一致），又满足主观预期（构图不拉伸、按钮手感舒适、布局不凌乱）。

计算机科学家 Peter Naur 在 *Programming as Theory Building*（1985）中指出：**软件开发的真正产出不是代码文本本身，而是构建者头脑中关于系统如何映射现实意图的「理论（Theory）」**。2026 年软件工程学者 Margaret-Anne Storey 等人在此基础上提出 **「认知债务（Cognitive Debt）」** 概念 `[已实证]`：当 AI 生成代码的速度远超人类建立心智模型的速度时，哪怕技术债不高，人类也会因为「不知道系统为什么长这样、为什么偏离预期」而失去掌控感——每一次纠偏都不得不从头猜起，这正是高心智负担的深层来源。

### 2.2 人的五项不可替代核心职责（Irreducible Human Duties）

把「能交给机器做的」全部剥离出去后，人在整个研发闭环中真正需要做出的东西、决策与参与环节，精确收敛为以下 **5 项不可外包的核心职责** `[推断]`：

| 职责编号与名称 | 人具体要提供什么 / 做什么决策？ | 为何 AI 无法替代？（第一性原理依据） | 介入的最佳时机与最小形态 | 缺位或错位介入的后果 |
| :--- | :--- | :--- | :--- | :--- |
| **D1 · 意图、边界与价值取舍** *(Intent & Trade-off Owner)* | ① **目标（Goals）**：要解决什么真实痛点；<br>② **非目标（Non-Goals）**：这次明确不改什么、绝不破坏什么；<br>③ **约束与优先级**：时间/品质/复杂度取舍。 | AI 面对欠规范需求（Underspecified Requirements）时存在无数等价实现分支，没有真实商业与产品语境的效用函数，只能靠训练先验瞎猜。 | **启动前 / 复杂度越阈值时**<br>形态：自然语言意图 + 对 AI 最多 3 题推荐默认选择的秒级拍板（或仅核对 3 行默认假设）。 | **缺位**：AI 静默脑补 10 项假设，做出“功能全通但完全不是想要的”；<br>**过载**：小修改也要人先写 2000 字 PRD。 |
| **D2 · 品味、审美与体验锚定** *(Taste, Aesthetics & Fun Oracle)* | ① **视觉/质感基准**：提供参考图、反例（不要什么）、留白与克制度偏好；<br>② **玩法手感与信息架构直觉**：好玩与否、分类顺眼与否。 | 美学克制、游戏打击感、信息层次直觉属于非形式化高维主观偏好，无法单靠文本词条无损传输给模型（“简洁高级”在不同模型先验里差异巨大）。 | **写全栈/引擎落地代码之前**<br>形态：**极低成本早期锚点**（1 张生图概念稿 / 1 份单文件 HTML 交互草图 / 3–5 条长期品味规则）。 | **缺位**：直接写全套代码和资产，反复返工 5–10 轮；<br>**过载**：每调一个像素都弹窗问人。 |
| **D3 · 不可逆动作与风险边界终审** *(Irreversible Risk Gatekeeper)* | 决定是否放行不可逆或高爆炸半径操作：公开仓库脱敏发布、破坏性数据结构变更、主干危险冲突裁决、外部消费授权。 | 一旦执行无法通过 `git revert` 零成本回退的动作，责任与风险归属人类所有者。 | **仅在不可逆动作或自动自愈耗尽的边界点**<br>形态：清晰列明影响面、风险点与一键裁决选项。 | **缺位**：数据/线上事故；<br>**错位**：把“Worktree 正常合入/重探网络”等可自动处理的事当成高危卡天天弹窗。 |
| **D4 · 主观现实与端到端体验验收** *(Subjective Reality Verifier)* | 验证代码与工具难以自动判定的“最后 20%”：真机画面氛围、手指触控震动、复杂流程体感是否达成最初期待。 | 遵守 **Verifier's Law（验证者定律）**：客观逻辑可由测试验证，但主观体验与语义是否契合人类真实心智，只有人眼与人手能做最终 Oracle。 | **AI 自检验（单测 + 多模态盲审）全部通过之后**<br>形态：**30 秒高信噪比对比验收包**（非翻代码/非手动反复喊打包），支持截图画红线直接纠偏。 | **缺位**：坏体验流向最终玩家；<br>**错位**：AI 不自检，直接把半成品丢给人当“人形测试员 + 打包员”。 |
| **D5 · Harness 规则与系统进化者** *(Harness Evolver)* | 当 AI 犯错、忘事或偏离品味时，拍板将纠偏转化为永久机制（Hooks 蓝图、Taste Profile、Gate 检查项）。 | 人类最懂哪类重复劳动或重复错误最消耗自己注意力，需要决定“哪些一次性提醒应升格为长期制度”。 | **出现重复工作流嘱咐或发生同类返工之后**<br>形态：对系统提炼出的 1 句规则建议点一次「永久记住」。 | **缺位**：同一句“记住重大改动后自动打包”“不要用 SVG”每周重复说 N 遍，心智负担永不收敛。 |

> **核心推论**：在理想的 Super Agent 系统中，**人绝不应该亲自去干的 4 件事**是：① 充当「文字搬运工」（在各页/各工具间手工复制上下文、反复口述常驻规矩）；② 充当「底层编译/打包触发器」（每次改完代码手动打一次包才能看效果）；③ 充当「初级代码/静态错误巡检员」（用肉眼帮 AI 查漏掉的标题、拉伸的图片、未闭合的状态）；④ 充当「基础设施警报消音器」（手动点掉大量已过期的技术冲突卡） `[推断]`。

### 2.3 验证者定律（Verifier's Law）与双域分化模型

AI 研究者 Jason Wei（2025）总结的 **Verifier's Law（验证者定律 / 验证不对称性）** 指出：**任何「可被明确、低成本验证（Easy-to-Verify）」的任务，AI 都能够借助环境反馈与迭代自纠彻底攻克；反之，验证信号模糊的任务会暴露出剧烈的能力锯齿（Jagged Edge）** `[已实证]`。

将这一定律直接映射到 GameStudio 的实战场景，可以立刻看穿「为何同样是 Super Agent，写后端协议很稳，做游戏画面与 UI 却频繁返工」——因为研发任务天然分化为**两个截然不同的验证域** `[推断]`：

```mermaid
flowchart LR
    Task["制作人下达需求"] --> Split{"任务所属验证域判定"}

    Split -- "A. 强可验证客观域<br/>(后端协议 / 状态机 / Bug 堆栈 / 迁移 / 发包管线)" --> AutoVerify["计算型硬 Oracle 完备<br/>(TypeScript / Vitest / Gate / API E2E)"]
    AutoVerify --> LowHuman["人几乎无需介入中间过程<br/>(适合 L1 零摩擦直跑 + 自动合入)"]

    Split -- "B. 弱可验证主观域<br/>(游戏画风 / 3D 质感 / UI 布局 / 关卡地图 / 信息架构)" --> NoOracle["无天然程序化 Oracle<br/>(编译全绿 ≠ 好看/顺手/符合预期)"]
    NoOracle -- "若直接按 A 域放手盲跑" --> Disaster["必然爆发多轮全栈返工<br/>(实机 4~8 轮重做, 耗时数十小时)"]
    NoOracle -- "正确 Harness 转化路径" --> Anchor["步骤 1: 15分钟出轻量视觉/HTML 锚点<br/>(人拍板锁定 -> 半可验证契约)"]
    Anchor --> MultiEval["步骤 2: 多模态独立 Evaluator<br/>对照锚点与实机截屏先打回纠偏"]
    MultiEval --> FastJudge["步骤 3: 30秒前后对比验收 + 红线 Steer"]
```

这一双域模型给出了一条极其关键的工程定律：**不能用「强可验证域」的零前置放手流程，去直接运行「弱可验证主观域」的研发任务；必须先通过轻量锚点把主观域「半可验证化」，再用独立多模态 Evaluator 替人扛掉前 80% 的低级偏差，最后才呈交制作人做 30 秒终审** `[推断]`。

### 2.4 认知负荷三分法与「最优介入点」推导

结合 Sweller 认知负荷理论、Bainbridge *Ironies of Automation*（1983）、Sheridan 监督控制（Supervisory Control）与 Horvitz *Mixed-Initiative* 混合主动权理论（1999），人类总心智负担拆解如下 `[已实证]` `[推断]`：

1. **核心必要负荷（Intrinsic / Creative Load · 应保留且愉悦化）**：选喜欢的画风概念图、决定产品范围边界、试玩新做好的核心玩法——这是创作者获得掌控感与乐趣的来源。
2. **外在操作税（Extraneous Friction · 应趋近于 0）**：为了防跑偏被迫自己写超长八股 Prompt；反复手动要求打包；在一堆过期或基础设施弹窗里找真正需要自己决定的事；因为记不住 AI 到底懂不懂规矩而时时提心吊胆。
3. **返工与认知债务（Rework & Comprehension Debt · 应通过前置与门禁前置截断）**：AI 没读现有代码也没问清楚就静默写完 20 个文件，结果方向完全跑偏或把已有正常功能顺带改坏，逼迫制作人重新理解现状、描述偏差、再跑一轮。

> **最优介入时机公式（混合主动权原则）**：
> - **事前介入**只在「不确定度高 × 变更成本（$R_{\text{rework}}$）大」时触发，且形式必须是**「少于 3 题的推荐默认选择」或「15 分钟轻量概念稿/HTML 预览」**，绝非重文档审批；
> - **事中介入**采取**「默认放行 + 透明假设 + 随时低摩擦 Steer（方向盘微调）」**，不阻塞流水线；
> - **事后介入**必须在**机器自检 + 独立异构/多模态盲审已过滤掉明显硬伤与偏差**之后，以**「30 秒可对比交付包」**形式一次性呈现。

---

## 第三章：前沿 AI Harness 与人机监督研究全景（2025–2026 权威证据账本）

2025 年下半年至 2026 年，AI 工程界完成了一次根本性的范式迁移：关注焦点从单纯的 Prompt 技巧、模型参数竞赛，全面转向 **Harness Engineering（智能体脚手架/控制环工程）** `[已实证]`。

### 3.1 12 组权威前沿研究与工程实践证据账本（`H-E1` – `H-E12`）

| 编号 | 研究 / 团队 / 论文 | 来源与时间 | 核心机制与实证数据（`[已实证]`） | 对 GameStudio 的直接架构启示 |
| :---: | :--- | :--- | :--- | :--- |
| **H-E1** | **Harness Engineering 范式确立**<br>Mitchell Hashimoto & Martin Fowler / Birgitta Böckeler | *My AI Adoption Journey* (2026-02) & `martinfowler.com` (2026) | 1. 提出公式 $\text{Agent} = \text{Model} + \text{Harness}$；<br>2. **Hashimoto 铁律**：*「每当你发现 Agent 犯了一个错，就花时间把它工程化解决掉，让它以后永远不可能再犯同一个错」*；<br>3. Fowler 将 Harness 拆为两类控制：**Guides（前馈引导：规范/约束）** + **Sensors（反馈传感：计算型确定性门禁 vs. 推理型 LLM 评审）**。 | 解释了为何口头在聊天里纠正 AI 永远治标不治本——必须把制作人的每次纠偏沉淀进 Guides（Taste/Contract）或 Sensors（Gate/Blind Review）。 |
| **H-E2** | **OpenAI Harness Engineering**<br>*Leveraging Codex in an Agent-First World* | OpenAI 工程博客（2026-02） | 1. 小团队 5 个月 **0 行手写代码**交付 ~100 万行代码、1,500 个 PR；<br>2. **`AGENTS.md` 是地图而非百科全书**（保持 ~100 行索引，按任务渐进披露 Deep Docs，防止长提示挤爆注意力）；<br>3. **架构不变量机械化**（用自定义 Linter/结构测试而非口头规范拦截）；<br>4. 后台定期跑 **Garbage Collection / Doc-Gardening** 清理技术债与过时文档；<br>5. 把运行态 DOM/日志/指标直接回喂给 Agent 闭环修复。 | GameStudio 应控制每次注入的规范体积（渐进披露），把「不许破坏的规则」机械化进 Gate，并把运行态截图/日志直接回喂 Worker 而不是让人肉眼搬运。 |
| **H-E3** | **Anthropic 长周期应用开发 Harness**<br>*Effective Harnesses* & *Harness Design for Long-Running Application Development* | Anthropic 工程博客（2025 末 & 2026-03） | 1. **三角色 GAN 式闭环**：**Planner**（需求转规格Roadmap）+ **Generator**（增量编码）+ **Evaluator**（独立干净上下文 + 禁写工具 + Playwright 实机交互评测）；<br>2. **Sprint Contract（Default-FAIL 验收契约）**：开工前约定硬性可核验条款，未拿出运行证据一律视为 FAIL，根治「自我感觉良好」与「提前宣布胜利」；<br>3. **Context Resets 优于无限压缩**：用干净上下文 + 结构化 Handoff 工件对抗上下文焦虑；<br>4. **游戏类实机案例实证**：构建 **Retro Game Maker** 时，单代理 20 分钟（$9）产出完全不可用，三代理 + 独立 Evaluator 6 小时（$200）产出完整可玩作品；<br>5. **Harness 随模型共演**：Opus 4.6 能力提升后主动移除此前为 Opus 4.5 设计的冗余脚手架。 | **直接印证游戏/富交互产品必须把 Evaluator（独立盲审+实机跑通）作为硬门禁**；且每张工单需一份开工前的「轻量 Sprint Contract」替代口头一句话。 |
| **H-E4** | **Anthropic 自主度实证**<br>*Measuring AI Agent Autonomy in Practice* | Anthropic 研究报告（2026） | 1. **部署悬垂（Deployment Overhang）**：模型能承受的连续自主时长远高于用户初始放权（99.9 分位连续跑时间翻倍至 >45m）；<br>2. **信任悖论**：熟练用户的「自动放行率」从 ~20% 升至 >40%，但**主动打断纠偏（Steer）频率反而更高**；<br>3. **双向主动权**：复杂编码中 Claude Code 主动停下向人提问澄清的频率是人类主动打断的 **2 倍以上**；<br>4. 开发者在 60% 工作流使用 AI，但仅 0–20% 任务敢完全撒手不管。 | 彻底破除“要么全自动不管、要么步步点确认”的伪命题：**高放行 + 低摩擦随时 Steer + 高杠杆主动反问**才是低心智负担且高命中率的正解。 |
| **H-E5** | **DeepSeek SuperAgent 原型**<br>`dsh-superagent-prototype` & *Exploring Super-agent Design* | DeepSeek Harness Team（2026-10-31） | 1. **人类注意力瓶颈公理**：人最多同时盯 3–5 个会话，核心准则 *「耗费最少人类注意力，交付最大价值」*；<br>2. **薄 Router + 隔离 Worker + Pass-through 直通**：禁用 Pass-through 会导致缓存读取 Token 从 ~23.2M 飙升至 ~31.8M、路由决策增 ~30%；<br>3. **Admission Matrix 准入矩阵 + 投机静默尝试**：噪音直接代码过滤，低确定性修复后台静默跑通再呈报。 | 为 GameStudio 引入「只读探索 Pass-through 直通」及「运维异常后台静默消化、不刷屏制作人」提供同源工程样板。 |
| **H-E6** | **Stripe Minions 无人值守编程体系** | Stripe 工程披露（2026） | 1. 每周全自动合并数千 PR，核心依靠 **Blueprints（蓝图编排）**——将**确定性代码步骤**（检出/Lint/测试/发包）与**Agent 推理步骤**显式编织在同一条流水线；<br>2. 标准化隔离 Devbox 环境；<br>3. 明确指出 Agent 时代的新瓶颈不是写代码，而是**激活能（定义清楚任务）与 Review 验收**。 | 直接解释了项目 B 手工反复喊 8 次打包的根因：诸如「重大改动后打包并通知」属于确定性 Blueprints 职责，绝不该靠自然语言记忆或每次人工口头触发。 |
| **H-E7** | **LangChain Deep Agents Harness 优化**<br>*Improving Deep Agents with Harness Engineering* | LangChain 工程实证（2026） | 不改底层模型（同为 `gpt-5.2-codex`），仅优化 Harness 令 Terminal Bench 2.0 从 **52.8% 跃至 66.5%（+13.7 分，冲进前 5）**：<br>1. **Trace Analyzer Skill**：并发分析失败轨迹提炼系统根因；<br>2. **Loop Detection Middleware**：监测重复调同一失败工具/反复编辑同文件并强制打断重定向（破除 Doom Loop）；<br>3. **PreCompletionChecklistMiddleware**：结单前强迫对照初始规格自核一遍。 | 针对 GameStudio 出现的数小时异常长尾单（如 771m 单）与反复同错，应当引入编辑循环检测中间件、结单强核对清单与自动 Trace 归因提案。 |
| **H-E8** | **Manus 上下文工程实践**<br>*Context Engineering for AI Agents* | Manus 工程披露（2025–2026） | 1. **KV-Cache 稳定优先**（Append-only，忌动态改写前缀）；<br>2. **Context Offloading & Reduction**：大输出落盘文件系统按需索引，避免塞爆窗口；<br>3. **Recite Objectives**：通过轻量 `todo.md` 持续在上下文末尾重述目标，抵抗长任务后半程目标漂移（Goal Drift）。 | 长周期 Worker（如连续改 10 个 UI 界面）必须在工作区维持结构化目标/不变量锚点，防止做到第 5 步就把首页标题或原有球体忘掉改坏。 |
| **H-E9** | **Vercel（`d0` 删除 80% 工具）& Philipp Schmid 极简原则** | Vercel / Google DeepMind 工程分享（2026） | Vercel 给数据 Agent 删除 18+ 复杂定制工具、仅留原生文件系统检索+Bash，准确率反从 **~80% 升至 100%**、速度 **3.5×**；Schmid 证明过度繁琐的脚手架与工具封装反而限制前沿模型推理并显著推高成本。 | 警示我们在增加 H1–H6 能力时必须保持**接口极简、避免过度造重型轮子**，并随基座模型变强定期做减法。 |
| **H-E10** | **Spec-Driven Development 批判与工业界工作流收敛** | Martin Fowler / Thoughtworks 评 Kiro / Spec Kit / Tessl；Cursor / Devin / OpenCode / Antigravity / Codex | 1. **Fowler 警示**：若对所有需求强制 `Requirements → Design → Tasks` 重审批，只是换皮回归瀑布官僚化；且纯 Markdown 规范缺少确定性检验无法保证执行不漂移；<br>2. **工业界真正在跑通的形态**：OpenCode `Plan/Build`（只读探索与写码物理隔离）、Cursor Plan Mode（先澄清+查代码→可编辑文件级 Todo→Build）、Antigravity（右侧活方案卡+异步行内批注）、Codex（`AGENTS.md` + `PLANS.md` ExecPlan）。 | 确认必须采用**按轨道动态触发的「轻量活契约（Living Plan）+ 可选文件级 Todo」**，绝不能一刀切回重文档瀑布审批。 |
| **H-E11** | **人机监督与认知负荷学术实证** | NeurIPS 2026 Position Paper (*AI Agents Push Humans Out of the Loop*); Park & Juho Kim (`arXiv:2609.24234`); Feng (`arXiv:2506.12469`); *Ask or Assume?* (2026-09); *Knowing When to Stop* (2026-10) | 1. **监督退化悖论**：高频无差异弹窗导致人类丧失情境感知、退化成橡皮图章，主张用 **Strategic Friction（战略性摩擦）** 代替无脑点击；<br>2. **委派背后的隐藏劳动**（`arXiv:2609.24234`）：监督含 `Plan → Monitor → Review → Teach & Fix → Update Assets` 五阶段，高效开发者把精力前置到 `Plan` 并把教训固化进资产；<br>3. **Evidence–Action Gap（2026-10）**：模型明明已检测到信息缺失，仍倾向于硬凑错误解而不求助（过度坚持）；<br>4. **Ask or Assume / PPP**：只有遇到影响架构或强主观偏好的高杠杆歧义才暂停提问，其余自主推断。 | 为「战略性低摩擦（仅在主观/高风险处出卡）」「最多 3 问+推荐默认」「禁止过度坚持硬猜」「把教导固化为资产」提供完整学术背书。 |
| **H-E12** | **多代理协作缩放边界与失效归因** | Google DeepMind/MIT (`arXiv:2512.08296`); UC Berkeley MAST (`arXiv:2503.13657`); Cognition *Don't Build Multi-Agents* | 1. 无校验多代理错误放大 **17.2×**，集中校验压至 **4.4×**；强顺序任务多代理反而退化 **39%–70%**；<br>2. MAST 1,600+ 轨迹失败率 **41%–86.7%**：76.5% 源于系统设计与代理失配，23.5% 源于验证失效；<br>3. Cognition 铁律：支持多路只读探索 + **单线程写执行**，切忌多上下文并行瞎改紧耦合代码引发“传话筒失真”。 | 决定了我们的 Explore-to-Todo 必须带「文件写集交集防重叠校验」与「紧耦合单单打包」，且最高 ROI 在于「实现与独立评审/验收分离」而非盲目拆碎写代码。 |

### 3.2 从前沿研究蒸馏出的 6 条 Harness 第一性定律

综合 `H-E1` 至 `H-E12`，构建「低心智负担且目标一致」的 Super Agent 体系，必须遵守以下 **6 条铁律** `[推断]`：

1. **定律 1（战略性分级摩擦，而非零摩擦或全摩擦）**：按照「需求不确定度 × 变更影响半径 × 验证域属性（客观可测 vs. 主观品味）」动态分配人的注意力——客观清晰的事零打扰直跑；中等歧义亮出假设乐观开跑并允许随时 Steer；复杂或主观大事用 15 分钟轻量锚点对齐后再放开跑。
2. **定律 2（读写物理分离 + 先查事实再定方案）**：复杂系统探索必须先赋予强推理模型「全仓只读权限」，盘清真实代码与现状后再和人对齐，彻底根除「盲人指挥盲人」的空气架构。
3. **定律 3（先做轻量可验证契约与视觉锚点，再全量生成）**：开工前把“做什么（Goals）、**不许碰什么（Non-Goals / Protected Invariants）**、主观视觉长什么样（Visual Anchor）”固化为轻量 Sprint Contract，使原本不可验证的主观工作转化成可对比、可审计的半可验证契约。
4. **定律 4（作者绝不自评 + 多模态独立 Evaluator）**：代码与资产的编写者天生存在确认偏误；必须由独立干净上下文、异构模型家族且带真实运行态观测（DOM / 截图 / 状态探针）的 Evaluator 先把 80% 缺陷与跑偏挡在合并前，而不是让制作人打包装机后亲自抓虫。
5. **定律 5（确定性 Blueprints 接管重复流程，Hashimoto 飞轮固化每次纠偏）**：所有“每次……之后就自动……”的固定动作必须由确定性引擎 Hooks 执行，禁止依赖模型记忆；制作人的每一次返工纠偏必须有机会一键沉淀成永久生效的品味条目或门禁检查，防止同类问题跨天复发。
6. **定律 6（反脆弱极简主义 + 定期做减法）**：把每项复杂度严格藏在自动化后端或右侧按需抽屉，守住极简三栏注意力边界；同时随着模型基座升级，定期移除不再需要的僵化脚手架。

---

## 第四章：GameStudio 实际使用与真实项目全周期复盘（实证数据 + 案例解剖）

带着第一性原理与前沿 Harness 标尺，我们对 GameStudio 本地控制面持久化运行数据库（采集窗口：2026-12-06 至 2026-12-17）进行了只读实证审计，并与当前仓库代码基线逐项交叉核对。

### 4.1 真实生产运行全局全景画像 `[已实证]`

截至调研基准日，GameStudio 在实际生产中承接了 4 个实战项目（另有 2 个早期/空置入口项目）：

| 脱敏项目代号 | 项目性质与引擎 | 工单数（已合入/在跑） | 制作人消息数 | 决策卡（已答/被替代 `superseded`） | 已答复卡平均等待 | 墙钟总耗时 / 单均耗时 | 超 1h / 超 3h 工单数 | 多轮重试工单（总尝试次） |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **项目 A** | GameStudio 自举全栈工作台（`web`） | **97**（96 / 1） | 107 | **25**（10 / **15**，替代率 **60.0%**） | 327.6 min | 169.5h / 105.9m | 39 / 7 | 17 张（54 次尝试） |
| **项目 B** | 商业向 3D 物理益智手游（实为 Unity 6，库标 `custom`） | **36**（35 / 1） | 37 | **6**（4 / 2，替代率 33.3%） | 1.9 min | 67.8h / 116.2m | 15 / 8 | 3 张（14 次尝试） |
| **项目 C** | 中重度 3D 塔防手游（Unity/URUI，库标 `custom`） | **3**（3 / 0） | 2 | **1**（1 / 0） | 8.8 min | 1.2h / 24.1m | 0 / 0 | 1 张（2 次尝试） |
| **项目 D** | 轻量 Web 三消原型 & 战术老项目接入 | **1**（1 / 0）+ 前期 2 轮 5 单 | 5 | **0** | — | 0.2h / 10.1m | 0 / 0 | 1 张（2 次尝试） |
| **全局汇总** | **跨项目含「工作室通用调度」** | **137**（135 / 2）+ 全局 5 条输入 | **151** + 全局 5 | **32**（15 / **17**，总体替代率 **53.1%**） | — | **~238.7h** | **54 / 15** | **22 张（72 次尝试）** |

同时核查当前生产配置与协同总线真实调用数据，发现 **4 组极其关键的反差事实** `[已实证]`：

1. **生产中真实启用的模型配置**：总控（`dispatcher_agent = opencode2`）绑定了 `opencode-go/deepseek-v4.1-flash-fast` 等轻量快路径模型（代码中无绑定时回退的默认表 `PREFERRED_SUBSCRIPTION_MODELS` 同样以 `glm-5.3-flash` / `qwen3.8-flash` 为首）；而 Worker（`antigravity`）主力运行强推理模型（`gemini-pro-orchestrator-neon`）。
2. **「信任开关」形同虚设**：`studio_settings.trust_level` 在界面和数据库里均设为 `key_decisions`，`merge_auto_l0 = 1`，`autoPreMergeReviewEnabled = false`。代码审计显示 `SchedulingOrchestrator.readSettingsSnapshot`（`apps/server/src/scheduling/scheduling-orchestrator.ts:1351-1408`）**全文零处读取或消费 `trust_level`**。
3. **跨 CLI 独立盲审真实触发次数 = 0**：`scheduling_interactions` 全表仅有 `handoff = 2`（均由月度配额耗尽 `quota_exhausted:monthly` 被动触发），而 **`review（异构盲审）= 0`、`consult（只读会诊）= 0`、`delegate（分段接棒）= 0`**！最能替制作人抓出偏差的「独立 Evaluator」在生产中处于完全休眠状态。
4. **工作区并发模式严重分化**：项目 A 有 66 单走 `isolated_worktree`、32 单退化 `serial_shared`；而**项目 B 全部 36 张工单（100%）被迫运行在 `serial_shared` 串行共享模式下**，不仅并发度锁死为 `1`，还直接导致合入前盲审逻辑（`existingTicket.worktreePath` 检查）即便开启也会被跳过。

---

### 4.2 四大真实项目深度解剖：问题究竟出在哪里？ `[已实证]`

#### 案例 1 · 项目 B（商业向 3D 物理益智手游 · 36 张工单 / 67.8 小时）：「主观视觉 + 引擎无自检 + 规则失忆」的典型样本

逐条回溯项目 B 从 12-11 到 12-16 全部 37 条制作人指令与 36 张工单时间线，清晰呈现出 **五大令人心力交瘁的返工黑洞**：

1. **病灶 B1 · 主观画风连环返工黑洞（连续 8+ 单、累计耗费超 30 小时墙钟）**：
   - 起初制作人直接下达两句偏开放的换皮/视觉指令（*「更换除球体外的全部背景图与 UI 视觉，风格自定」* → 跑 **246.7m**；*「调整为森林元素 + 暖色调猫咪可爱主题」* → 跑 **307.3m**）。因为直接“盲写落地”，AI 擅自采用 SVG 拼接 UI、还丢掉了原本 3D 效果感，累计跑完 **9.2 小时**后制作人看到安卓包彻底崩溃：
     > *「你这个画风画的什么东西呀？你这个 UI 是用 SVG 来做的吗？我不要 SVG 的……我希望你用生图的模型来做……要不你先出一个画风的设计稿吧，等我确认之后，你再进行后续的东西。」*
   - 随后 AI 仅用 **33.0 分钟**生出几版概念图，制作人秒选其中一个「森系暖色调主角色设计稿版本」确认拍板！——**这证明：找准方向本身只需要 30 分钟，此前 9 小时全白费**。
   - 但紧接着陷入**「设计稿 → 实机还原断层」**：落地单跑了 **417.1m**（近 7 小时），装包后制作人直接反馈 *「你给我的这个和你的效果图差距非常大」* → 接着又连开 4 张视觉修正单（**226.3m** 消差距 → **149.8m** 修背景拉伸、**并被迫恢复此前被意外改坏的球体视觉** → **340.6m** 修两侧前景元素拉伸与木板地面过于写实 → **57.9m** 调前景与氛围 → **120.6m** 修木板截断与前景光影）。仅画风一项就让制作人反复看包提意见 **8 轮**！
2. **病灶 B2 · 核心界面理解偏差与连带回归（首页 4 轮 + 关卡选择 4 轮）**：
   - **首页**：24 小时内连续改 4 单（47.3m → 37.6m → **151.8m** 修复上轮改丢了的游戏标题并重做小角色动作 → **26.3m** 制作人甚至不得不在图片上**亲自画红线标注区域**才精准对上位置）。
   - **关卡选择界面**：26 小时内推倒重来 4 轮（61.8m 新增 → 271.0m 按原版重设计 → 75.3m 精简改上下滑 → 第 4 轮爆发严重意图偏差）：
     > *「你这个完全理解错了呀。我想要的还是按照之前那个都有图的风格，类似一个地图的感觉，并且上面有各种各样的线，跟原版的布局方式一样……你仔细看一下原版的游戏，它的地图界面是什么样子的？」*
   - 根因一目了然：**AI 在修改「简洁化」时没有先锁定“保留原版地图连线隐喻”这个 Non-Goal 不变量，且不会自己在实机截图里对照原版游戏画面！**
3. **病灶 B3 · 人工肉眼打包税（8/36 单 = 22.2% 是手动喊“打安卓包”）**：
   - 因为缺少 Unity 运行态自动截屏自检与移动端直连热预览，制作人每改一轮画面或物理 bug，只能手打一句「打个最新的安卓包」→ 等 3–5 分钟传上 NAS 网盘 → 拿手机下载安装肉眼看，如此循环 **8 次**。
4. **病灶 B4 · 常驻工作流偏好失忆**：
   - 2026-12-15 23:46 制作人在对话里明确立下规矩：*「你后面记住，就是如果说这种有重大改动，然后改完之后都需要打一个对应的安卓包。然后就是打完包之后记得通知一下。」*
   - 结果次日（12-16）完成首页改版、结算界面改版、重大排版修正后，AI 依然没有自动打包，逼得制作人在 09:00、14:09、17:53 **三次重新手动下令「打个包」**！因为聊天流既会被截断也会随会话漂移，没有变成确定性 Hook。
5. **病灶 B5 · 接入期决策轰炸 + 偶发漏单**：
   - 接入首单一次性甩出 D1–D6 六个庞大架构决策问制作人，直接沦为 `superseded`（无人作答）；早期间歇性出现同一条 HD 震动需求间隔 3.5 小时发了两次才建单的情况（无即时发单回执导致人不敢确定到底派出去了没有）。

#### 案例 2 · 项目 A（GameStudio 自举全栈工作台 · 97 张工单 / 169.5 小时）：「工程底座稳如磐石 vs. 主观交互多轮拉扯」的鲜明对照

1. **强可验证工程区表现极佳**：诸如自研 ACP 架构加固、断网自愈、Worktree 三方合并与防状态脑裂、GitHub 自动化发包热更管线、`Mandate` 原文保真等具备清晰接口契约与 Vitest 单测的任务，一次交付准确率极高。
2. **弱可验证主观 UI/IA 区成为返工高发地**：
   - **视觉与质感 4+ 轮**：全局打磨（`tkt-53c0dba3`）→ 全站从里到外重设计（`tkt-0689951e`）→ 对齐参考图换色（`tkt-789cf6dd`）→ 去彩标/去框/毛玻璃/降文案噪音（`tkt-0eca71b7` / `tkt-f9ff78c9`）；
   - **图标与字体 3 轮**、**检查栏与 Worker 详情 4 轮**、**Wiki 二次返工**、**设置中心重分类**：且曾发生「最新 Android 包界面与制作人所述设计严重不符」（`tkt-c10f87bb`）以及「工单已合并但页面图标未生效」（`tkt-f9a87e6d`）的验证脱节；
   - **决策卡噪声严重失真**：25 张决策卡里 **15 张（60%）被标为 `superseded`**，大量是由早期脏工作区或 L0/L1 门禁阻断自动触发的运维报错卡，挤占了本该留给产品拍板的注意力；已答复卡平均耗时 **327.6 分钟**（说明异步等待期间极易丢失上下文，甚至制作人曾两度反问 *「这个不是已经解决了吗？为什么还在这？」*）。
3. **制作人“自发手写 Harness”的珍贵实践信号**：
   - 在重做手机 APP 布局时，制作人主动下令：*「你先给我一个设计稿，就是用 HTML 你做一个大概的样子」*；
   - 在排查 `.gamestudio` 目录语义冲突时，主动要求：*「你可以先派发一个这种用于讨论的会话，我们先讨论一下（先讨论确认再落地）」*；
   - 在发现工单目标偏差时，专门立单要求：*「总控加工的任务目标应该附上我的原话，避免翻译转述产生偏差」*（`tkt-fbc940c8`）。
   - **这三条不是偶然的零星抱怨，而是制作人在痛点逼迫下「用嘴手搓 Harness」的真实原型！** 本次调研的使命就是把这三条变成系统默认的内建能力。

#### 案例 3 · 项目 C（中重度 3D 塔防手游 · 3 张工单 / 1.2 小时）与案例 4 · 项目 D（轻量 Web 原型与老项目接入）

- **项目 C 的正反面启示**：一方面证明了**「先盘点出 4 项清晰合入决策卡（8.8m 拍板）→ 独立核验单查现状 → 带防指标作弊约束的架构调研」**能跑出极高的单次命中率（仅 1.2 小时高质量收敛 3 件大事）；另一方面也暴露出项目接入冷启动短板——接入后 `CONSTRAINTS.md` 与 `STATE_DIGEST.md` 均为空，全局总控无法读取其现状，被迫再派一次专单探查。
- **项目 D（Web 三消原型）黄金对照组**：当需求天然附带明确、可穷举的规则（8×8 棋盘、6 色宝石、30 步 1000 分、特殊宝石触发规则）且跑在自包含浏览器沙箱（即刻可看、可用 Playwright 截图验证）下时，**2 轮 5 单全部一次交付通过**，几乎没有任何主观方向返工。

### 4.3 四大项目跨样本定量规律总结 `[已实证]` `[推断]`

| 维度 | 强可验证任务群（项目 A 后端/协议、项目 C 核验、项目 D） | 弱可验证主观任务群（项目 B 视觉/关卡、项目 A UI/IA 迭代） | 差距归因 |
| :--- | :---: | :---: | :--- |
| **平均达成预期所需轮次** | **1.0 – 1.3 轮** | **3.5 – 8.0 轮** | 缺乏视觉/交互锚点前置锁定，直接在全栈/引擎代码上试错 |
| **自动化验证覆盖度** | **极高**（Vitest / Typecheck / HTTP / Playwright） | **极低**（137 单独立盲审 `0` 次；Unity 画面 `0` 自动截图对比） | 缺少多模态 Evaluator，制作人被迫充当肉眼校验器 |
| **连带回归破坏频率** | 极低（受强单测护栏约束） | **高频**（改背景改坏球、改首页弄丢标题、改选关丢地图连线） | 缺少明确的 **Non-Goal / 受保护对象不变量** |
| **手工重复指令税** | 低 | **极高**（项目 B 22.2% 工单为手工喊打包；多次重申同款画风偏好） | 缺少确定性 Hooks 蓝图与跨会话 Taste Profile |

---

## 第五章：深层问题归因——结合 GameStudio 终极目标的「四缺口诊断」

GameStudio 的终极目标明确写在 [`docs/design/gamestudio-product-plan.md`](gamestudio-product-plan.md) 中：**让个人独立开发者与分层研发团队，通过极简三栏桌面流与多 CLI 协同，以极低的心智负担统筹多款游戏/应用研发，并稳定交付符合预期的成品**。

对照这一终极目标与上文实证，问题并非出在「总控不能自己写代码」或「某个模型不够聪明」的单点缺陷，而是系统架构上存在 **四个相互咬合的 Harness 结构性缺口（Gap 1 – Gap 4）** `[已实证]`：

```mermaid
flowchart TD
    U["制作人提出含隐性品味/复杂边界的需求"] --> G1["缺口 1: 意图对齐与分轨失灵<br/>Superintend 禁读代码 + flash-fast 轻模型<br/>trustLevel 在引擎读取 0 次 + 不区分主/客观验证域"]
    G1 -- "盲目派出单一或模糊大单<br/>(即使已有原话保真, 原话本身也常含未解歧义)" --> W["Worker 孤军深入<br/>1. 缺少 Sprint Contract 与 Non-Goal 保护<br/>2. 缺失常驻规则 hooks 与 Taste Profile (缺口 3)<br/>3. Unity 项目全串行无截图反馈 (缺口 2)"]
    W -- "无循环检测与中期锚定<br/>长单跑偏长达数小时" --> G2["缺口 2: 多模态验证与盲审休眠<br/>autoPreMergeReviewEnabled = false<br/>137 单盲审 0 次, 仅覆盖 worktree 不覆盖 serial_shared<br/>无视觉对比与实机关键帧检查"]
    G2 -- "merge_auto_l0 = 1 直接合入主干" --> G4["缺口 4: 注意力预算失守<br/>53%-60% 决策卡为被替代噪声<br/>缺 30秒前后对比包与图片红线直发 Steer<br/>缺确定性打包/通知蓝图"]
    G4 --> P["制作人手工打包 / 肉眼抓虫 / 再发纠偏单"]
    P -- "纠偏未沉淀为系统规则 (缺口 3)" --> U
```

### 5.1 对制作人两大原始猜想的精确升级裁决 `[已实证]`

1. **「主控能执行的较少，只能派发」与「主控模型能力不够」确实是表层触发器**：
   - `COORDINATOR_SANDBOX_POLICY`（`apps/server/src/scheduling/runtime-driver.ts:37-45`）锁死 `allowFileReads: false`，`handleRouteTurnEffect`（`scheduling-orchestrator.ts:4968+`）只给热会话看 200 字截断摘要与近 5 条已完成标题；同时 `dispatcher_model` 跑在 `flash-fast` 轻模型上。
   - 刚刚合入的 **工单目标保真（`tkt-fbc940c8`）** 已经成功解决了「总控把制作人的话翻译改坏」的**信源失真**问题；但它解决不了**制作人原话本身天然省略了大量隐性品味、保护对象和边界条件**时的「上游模糊」问题！
2. **更深层的四项系统级结构缺口**：
   - **Gap 1 · 分轨开关与验证域感知双双缺失**：`StudioSettingsView.tsx:2189` 持久化了 `trust_level`，但 `readSettingsSnapshot`（`scheduling-orchestrator.ts:1351-1408`）完全没有读取它；且系统没有识别「强可验证客观需求 vs. 弱可验证主观视觉/架构需求」，导致所有请求走同一条盲派直跑车道。
   - **Gap 2 · 独立评估者（Evaluator）与多模态感知双双断裂**：`packages/protocol/src/scheduling-routing.ts:64` 默认 `autoPreMergeReviewEnabled: false`；`handleMergeTicketEffect`（`scheduling-orchestrator.ts:6777-6781`）把自动盲审死绑在 `worktreePath` 上，导致 `serial_shared` 工程（如项目 B 全量 36 单）彻底绕开盲审；更缺乏像 Anthropic 那样让 Evaluator 看**真实画面截图 + 设计稿锚点**的多模态对比能力。
   - **Gap 3 · 常驻规则、品味记忆与错误进化飞轮断链**：`evolution_proposals` 全库 3 条全为 `rejected`；`.gamestudio/hooks.json` 蓝图触发器与 `TASTE_PROFILE` 软偏好层尚未建立；项目接入脚手架未确保 `CONSTRAINTS / STATE_DIGEST` 非空初始化（项目 C 实证）。
   - **Gap 4 · 注意力通道被运维弹窗与手工作业污染**：53.1% 的决策卡被 `superseded`，真正需要人拍板的高价值设计决策反而混杂在基础设施噪音里；同时缺乏「2 秒发单回执」「图片内联红线标注即刻发回 Steer」「30 秒验收对比包」等保护人类注意力的关键接口。

---

## 第六章：目标方案设计——GameStudio「四维全栈 AI Harness 架构（v2 蓝图）」

基于第一性原理与 12 组前沿 Harness 实证，本报告提出面向 GameStudio 的完整破局方案：**四维全栈 AI Harness 架构（v2）**——不让制作人退回“事事审批”，也不再让 AI “盲人摸象式跑偏”，而是通过 **6 大协同子系统（H1–H6）**，实现 **「人只做 5 件不可替代的事，其余全部交给确定性蓝图、只读探索、独立多模态评估与自进化飞轮」**。

### 6.1 总体四维架构全景图

```mermaid
flowchart TB
    Human["制作人（仅履行 5 项高价值职责）<br/>定意图边界 · 锁视觉/体验锚点 · 审不可逆风险 · 30秒终局验收 · 确认规则进化"]

    subgraph Surface["极简三栏注意力与验收表面（严格遵守 CONSTRAINTS §1）"]
        Chat["主对话流（纯净、2秒确定性发单回执）<br/>左下角极简双态胶囊: 自动 | 探索 + L2 假设速览卡/随时 Steer"]
        Drawer["右侧非遮挡停靠检查栏（340..680px）<br/>活方案卡 Living Plan · 文件级 Todo · 30秒验收对比包 · 截图红线批注"]
        Triage["待我拍板（仅产品/审美/高危卡, 零运维弹窗噪声）"]
    end

    subgraph Harness["GameStudio 四维全栈 AI Harness"]
        H1["H1 · 意图对齐 Harness<br/>双维分轨(清晰度×验证域) + C2 只读 Explore 直通 + Visual Anchor First"]
        H2["H2 · 多模态验证与评估 Harness<br/>Sprint Contract(含 Non-Goal 保护) + 独立异构/视觉盲审 Evaluator + Gate"]
        H3["H3 · 常驻蓝图与记忆进化 Harness<br/>.gamestudio/hooks.json 确定性流 + 双层 Taste Profile + Hashimoto Trace 进化飞轮"]
        H4["H4 · 注意力预算与防噪 Harness<br/>运维告警/产品决策分流 · 3题上限+推荐默认 · 图片红线直发 Steer"]
        H5["H5 · 引擎感知与防循环运行时<br/>Unity 读写分层并发 + 关键帧离屏截图 + Loop Detection + Context Reset"]
    end

    Engine["既有世界级底座（全面复用）<br/>ACP Multi-CLI · Worktree 快照 · 三级合并漏斗 · Mandate 原文保真 · 配额容灾"]

    Human <--> Surface
    Surface <--> Harness
    Harness <--> Engine
```

---

### 6.2 子系统 H1：双维自适应三轨路由 + C2 只读探索直通（Intent Alignment Harness）

> **核心目标**：既保留简单明确任务的零打扰高速爽感，又彻底解决复杂系统「无法先聊方案再拆单」和主观视觉「先盲写后狂返工」两大痛点，同时 **100% 不动摇 `CONSTRAINTS.md §5` 总控边界**。

#### 1. 真正接通 `trustLevel` 并引入「双维分轨矩阵」
在 `readSettingsSnapshot` 正式读取 `studio_settings.trust_level` 后，由纯函数路由器依据 **「维度一：需求清晰度与改动半径」 × 「维度二：验证域属性（客观可测 vs. 主观视觉/玩法/信息架构）」** 将输入精准分流：

| 轨道 | 触发特征 | 制作人前/中置互动成本 | 对齐与防偏机制 | 与 `trustLevel` 联动 |
| :--- | :--- | :---: | :--- | :--- |
| **L1 · 直通快车道**<br>*(客观明确小单)* | 明确 Bug、协议小改、局部样式微调、明确打包指令，且命中客观可验证测试/门禁。 | **0 次打断**<br>（发送 → 2秒回执 → 后台直跑 → 门禁自动合入） | 复用 Mandate 原文保真 + 确定性 Gate + 自动打包/发通知 Hooks（若已配置）。 | `full_auto` / `key_decisions` 全直通；仅 `confirm_every_step` 合入前确认。 |
| **L2 · 乐观默认假设车道**<br>*(中等歧义可逆功能)* | 目标明确但含 1–3 个可逆分叉，或需要确保**不误伤相邻功能**的界面/逻辑增强。 | **几乎为 0**<br>（扫一眼 4 行速览卡；对则零点击放行，不对点卡即 Steer） | **Sprint Contract 速览卡**：快速只读探查后生成 4 行卡片并在后台**乐观开跑**：① 理解目标；② 默认怎么做；③ **保护不变量（Non-Goals：绝不修改/保留不变的部分）**；④ 预计触碰文件域。 | `full_auto` 仅展示不等待；`key_decisions` 亮卡+10秒轻缓冲/随时 Steer；`confirm_every_step` 暂停待点。 |
| **L3-Tech · 先探索再拆单车道**<br>*(复杂系统 / 重构)* | 跨前后端/多模块系统、全局信息架构重排（如设置中心分类）、或制作人开启 `探索` 态。 | **轻对话对齐**<br>（≤3 个带推荐默认的选择题 → 审右侧活方案卡 → 决定是否拆 Todo） | **C2 只读 Explore 直通**：T3 强模型只读真实代码 → 最多 3 问澄清 → 右侧停靠栏呈现 **Living Plan** → 可选「仅保存方案」或「一键拆成文件级 Task Todo List 并校验写集防冲突后批量派单」。 | 全档位在「探索 → 批量派单执行」切点均需一次明确授权（防止复杂系统盲写烧额度）。 |
| **L3-Visual · 视觉/体验锚点前置车道**<br>*(主观画风 / 关键界面重构)* | 涉及整体画风改版、首页/关卡选择/结算界面视觉重设计、或明确含“简洁/氛围感/换风格”等主观体验词。 | **15 分钟锁一张图/草图**<br>（看 1–2 个视觉稿点选 1 个，省下后续 30 小时返工） | **Visual Anchor First 强制闸门**：先派轻量阶段仅出「生图设计稿」或「零外链单文件 HTML 交互草图」（禁改工程代码）→ 制作人拍板后生成 **`Visual Anchor Contract`**（锁死参考图路径 + **禁区如“禁用 SVG 拼接”** + **保留项如“保留球体材质/保留地图连线布局”**），再展开正式开发单。 | `key_decisions` 与 `confirm_every_step` 默认强制锁定视觉锚点；`full_auto` 仅在不涉及全套资产重绘时可跳过。 |

#### 2. 为什么坚持「C2 子路径（薄路由 + 只读 `Explorer` Pass-through 直通）」？
对照前序 v1 调研与源码验证（`runtime-driver.ts:37-91`），我们锁定 **C2 架构**：
- **极薄 `Superintend` 保持不变**：仍用轻快模型、仍受 `COORDINATOR_SANDBOX_POLICY` 与 `auditCoordinatorBoundary` 六通道护栏约束，负责极速分流与常规工单调度；
- **新增一等公民 `Explorer` 会话（Pass-through 直通）**：当命中 `L3-Tech / L3-Visual` 或制作人点击输入舱左下角极简 `自动 | 探索` 胶囊（`Shift+Tab`）时，路由层将本轮线程直接 **Pass-through** 接管给复用 `PEER_READONLY_SANDBOX_POLICY`（`allowFileReads: true, allowFileWrites: false, allowShell: false`）+ **T3 强模型**的 `Explorer` 实例。
- **三重收益**：① 零修改、零削弱 `CONSTRAINTS.md §5`；② 成本最优（简单派单用快模型 8 秒完成，深度探索才动用 T3 强模型）；③ 上下文零污染（源码片段留在探索会话，向执行阶段只交出一份精炼的结构化 `Sprint Contract` / `Task Todo Plan`）。

#### 3. 探索转「结构化文件级 Task Todo List」防踩坑护栏
当制作人在右侧 Living Plan 卡片点击「拆分为任务清单」时，生成强类型 JSON 清单并自动执行两道基于 DeepMind / Cognition 研究的确定性校验：
- **写集交集防冲突校验（Disjoint Write Scope Guard）**：比对无依赖子任务的 `targetFiles`，凡修改相同文件或同一强耦合目录的，自动补全 `dependsOnKeys` 串行边或提示合并；
- **`ticket` vs. `substep` 双粒度防碎片化**：紧耦合同一模块/同一状态的改造收拢为 **1 张父工单内有序 `substep` 清单**（避免 39%–70% 跨窗口顺序推理退化），仅跨岗位（策划 / 美术生图 / 引擎实现 / 独立盲审 QA）拆成带 `dependsOn` 的独立标准工单。

---

### 6.3 子系统 H2：契约化双层验证与多模态独立盲审 Harness（Verification & Evaluator Harness）

> **核心目标**：根治项目 B「设计稿与实机差距巨大」「改背景改坏球体/改首页弄丢标题」与生产中 **137 单独立盲审 `0` 次** 的致命断层。

#### 1. 开工前必带一份轻量「Sprint Contract（含 Non-Goal 保护清单）」
借鉴 Anthropic 2026-03 *Harness Design* 的 **Default-FAIL Sprint Contract** 原则，任何 L2 / L3 工单在启动 Worker 之前，除了制作人原文与调度理解，必须由控制面结构化注入一张紧凑契约卡（示例）：

```json
{
  "contractId": "sc-b92a1f",
  "goals": [
    "将关卡选择界面改为可上下滑动浏览的原版地图布局，并统一为主界面森系画风"
  ],
  "nonGoalsAndProtectedInvariants": [
    "严禁删除或推翻「地图路径连线 + 关卡节点」核心布局隐喻",
    "严禁修改已确认的首页标题节点、森系主视觉背景及球体既有材质预制体",
    "禁止使用 SVG 拼接代替已生成的栅格/图集 UI 资源"
  ],
  "visualAnchorRefs": [
    ".gamestudio/anchors/forest-theme-style-v1.png",
    ".gamestudio/anchors/original-level-map-layout.png"
  ],
  "acceptanceCriteria": [
    "上下滑动流畅无横向溢出",
    "退出关卡选择回到首页时，首页顶部不残留特效球体或游离粒子",
    "独立多模态盲审对照视觉锚点与原版地图布局通过"
  ]
}
```

#### 2. 双层闭环验证体系（Computational Gate + Multimodal Evaluator）
- **第一层 · 计算型硬门禁升级（0 Token，确定性拦截连带破坏）**：
  - 在 `.gamestudio/gate.json` 中新增 **`protected_paths` / `invariants` 检查插件**：当工单契约明确锁定某资产或组件属于 Non-Goal 保护区（如“本次禁止改动球体资源与首页标题组件”），一旦 `git diff --name-only` 触及保护列表且未在契约例外声明，L0 门禁在合并前秒级直接阻断并给出精确文件报错，彻底杜绝「修 A 坏 B」合入主干。
- **第二层 · 让独立盲审（Evaluator）从 `0` 次真正运转起来**：
  1. **分级默认启用策略**：在 `DEFAULT_MODEL_FALLBACK_POLICY` 与 `handleMergeTicketEffect` 中，将盲审从“全局死开关 + 仅限 Worktree”升级为 **按轨道与任务类型智能启用**：
     - `L1` 纯小改/文档：跳过盲审，保持极速与省额度；
     - `L2 / L3` 改造、以及所有 **`art_audio` / `frontend_ui` 视觉界面工单**：默认启用 1 轮合入前异构盲审，且**同步覆盖 `serial_shared` 工程**（针对 `serial_shared` 基于本单起始基线 `baseGitRef` 到当前 `HEAD` 采集 Diff，不再直接跳过！）。
  2. **升级 `buildBlindReviewPrompt` 为「意图锚定 + 多模态视觉评审」**：
     - 不再只给盲审看模糊的两句 `mandate` 和纯文本 `git diff`（`cross-cli-collaboration.ts:433-491`），而是同时注入 **`Sprint Contract`（含 `nonGoalsAndProtectedInvariants`）+ 真实运行态证据**：
       - **Web 项目**：由无头 Playwright 启动构建产物并自动截取关键状态图 + 采集 `window.__gsGame` 与 `0 console errors` 断言；
       - **Unity 项目**：通过 `gs-unity-editor-bridge` 在打包/编译后通过 `-batchmode` 或轻量化测试场景自动截取指定核心界面帧（例如 `Home` / `LevelSelect` / `Gameplay` / `Result` PNG），与 **`visualAnchorRefs` 概念设计稿** 及 **改前基线截图** 一起送入异构多模态 Evaluator 模型审查！
     - **多模态 Evaluator 核心核查清单**：
       - ① 是否满足每条 `acceptanceCriteria`？
       - ② 实机截图是否存在**明显拉伸、透视违和、过度写实与概念稿脱节、SVG 锯齿替身**？
       - ③ 是否意外弄丢或污染了上一版本已确认的元素（如首页标题、返回退出时残留的特效球体）？
       - 若判定 `request_changes` / `block`，直接带着具体的**视觉坐标/缺陷说明**打回原 Worker 在本地自愈重修 1 轮——**把原本需要制作人打 4 次安卓包肉眼抓虫的工作，前置在工作区内部静默消化掉**。

#### 3. 面向制作人的「30 秒秒判验收包（Review Digest Bundle）」
当 AI 自己已经通过 Gate + 独立 Evaluator 后，呈递给制作人的不再是一句干巴巴的“已合入 commit xxx”，而在右侧非遮挡停靠检查栏（`ExecutionInspectorDrawer`）首屏凝聚为 **30 秒可扫完的 4 块高信噪比卡片**：
1. **契约核对勾选项**：`3/3 条核心目标已验证`、`Protected Invariants 零误触`。
2. **实机画面对照窗（Before / Anchor / After）**：直接并排/滑块对比设计稿与当前实机截图（Web 支持原地试玩；Unity 支持最新关键帧预览与扫码/热更下载提示）。
3. **点击截图原地画红线直发 Steer**：将项目 B 制作人自发摸索出的“在图上画红线框出问题区域”产品化——制作人在 Lightbox 大图上直接圈选矩形/红线并附一句 *「标题移到这里」*，直接绑定该截图坐标与原工单发送 `Steer` 或精准返工单，无需再费力用文字描述“屏幕偏左上方一点的那个框”。
4. **轻量变更导览（Changes Walkthrough）**：将改动文件按模块语义归组为 2–3 句人话摘要，仅想深究时再点开具体 Diff。

---

### 6.4 子系统 H3：确定性蓝图钩子与双层记忆进化 Harness（Blueprints, Standing Rules & Hashimoto Flywheel）

> **核心目标**：根治项目 B「反复嘱咐“重大改动自动打包并通知”次日即忘」与项目 A/B「审美品味跨会话失忆、自进化提案全被拒」的制度失灵。

#### 1. `.gamestudio/hooks.json` 确定性工作流蓝图（借鉴 Stripe Minions）
**凡是具有 `When [确定事件] → Then [确定动作]` 结构的团队工作流规则，必须由控制面代码确定性触发，绝不靠提示词赌模型记性** `[推断]`。
- **自动识别 + 一键固化**：当制作人在对话中说出带有长期流程约束意图的语句（例如 *「以后有重大改动完都自动打安卓包并通知我」*、*「每次前端 UI 合入后自动刷新一次桌面预览」*），系统识别后弹出轻提示：
  > *「检测到长期工作流偏好：是否将该规则固化到本项目自动化钩子？`当 coding/frontend_ui/art_audio 工单合入主干且非仅文档改动时 → 自动串行派发【安卓打包与热更通知】工单`」*  `[一键固化]` `[仅本次有效]`
- **配置文件形态（落盘项目级 `.gamestudio/hooks.json`，物理隔离于 Wiki）**：

```json
{
  "version": 1,
  "rules": [
    {
      "id": "auto-android-build-after-major-merge",
      "name": "重大改动合入后自动打安卓包并通知",
      "trigger": "ticket_merged",
      "condition": {
        "taskTypes": ["coding", "frontend_ui", "art_audio"],
        "excludeTitleRegex": "文档|调研|打包|release",
        "minChangedFiles": 1
      },
      "action": {
        "type": "enqueue_ticket",
        "taskType": "integration",
        "title": "自动构建最新安卓包并分发通知",
        "mandate": "按项目既定打包输出规范与 NAS/热更目录构建最新安卓安装包，核验产出物后回报下载信息。",
        "dependsOnTriggerTicket": true
      },
      "enabled": true
    }
  ]
}
```
- **防爆栈护栏**：钩子链设置 `maxHookChainDepth = 1` 且 `integration` 打包单自身绝不再次触发同规则（防止无限打包死循环），真正实现**制作人说一次、系统记住一辈子**。

#### 2. 硬红线 × 软品味双层记忆体系
保持现有 [`docs/_ledger/CONSTRAINTS.md`](../_ledger/CONSTRAINTS.md) 承载不可违背的工程硬红线（结构、路径、门禁、三栏 UI）；在其之下增设轻量、可控的 **Taste Profile（`.gamestudio/taste-profile.md` + 结构化读取）**：
- **双作用域物理隔离**：
  - **工作室级品味（Studio Scope）**：跨项目通用的工具与 UI 习惯（如 *「UI 列表去硬边框」「无特定语义标签用中性灰」「禁止在正文页平铺冗余解释文字」*）；
  - **单项目级品味（Project Scope）**：仅对当前游戏生效的审美与工艺规范（如项目 B：*「所有游戏内界面与前景资源严格走生图管线，严禁 SVG 拼接；保持低写实度森系柔和质感；保留原有地图连线关卡隐喻」*），绝不污染另一款赛博朋克新游戏项目。
- **数量封顶与可治理**：每个作用域软偏好上限严格控制在 **≤ 15 条**，并支持在设置/右侧记忆卡片中一键禁用、编辑或删除，避免上下文膨胀（遵循 OpenAI `AGENTS.md` 精简原则）。

#### 3. 激活 Hashimoto「犯错 → 固化进 Harness」自进化飞轮
针对现有 `evolution_proposals` `3/3` 被拒的尴尬现状，引入 LangChain 式轻量 **Trace Analyzer**：
- **触发时机**：仅当发生以下高价值信号之一时触发归因（绝不平时刷屏）：① 某功能被制作人连续返工 `>= 2` 轮（如首页改 4 轮）；② 独立盲审连续拦截同类问题；③ 工单出现 `merge_blocked` 或异常长耗时。
- **输出形态**：不给空泛的“建议提高代码质量”长篇总结，而是提炼 **1 条可直接执行的微规则提案**（四选一明确落点：`写入 Taste Profile` / `写入 hooks.json` / `写入 gate.json 受保护路径` / `补全项目接入三账本`），制作人点一次即可生效。

#### 4. 修复项目接入冷启动盲区（根治项目 C 空账本问题）
在老项目/新项目接入流程与首张盘点工单收尾门禁中，强制补齐「三账本冷启动契约」：若 `CONSTRAINTS.md / REPO_MAP.md / STATE_DIGEST.md` 任一为空或仅含占位符，自动生成结构化初版摘要（含真实引擎、目录骨架、打包脚本与默认输出位置），确保无论是项目内总控还是「工作室通用调度」，第一眼都不会陷入瞎猜。

---

### 6.5 子系统 H4：注意力预算治理与零噪声混合主动权交互（Attention Budget Harness）

> **核心目标**：落实 DeepSeek *Attention Budget* 公理与 NeurIPS 2026 *Strategic Friction* 原则，消灭 53%–60% `superseded` 决策卡噪声，让每次人机交互都精准落在高价值刀刃上。

1. **消息与决策通道硬分流（彻底清理运维弹窗税）**：
   - **通道 A · 运维与自愈流（静默吸收，绝不发对话决策卡）**：脏主干冲突自动快照/重放（已实现大部）、短暂断网重探、环境许可证刷新尝试、已被新合并覆盖的过期卡自动作废——全部收口到后台自愈 + 顶栏轻量健康条，**严禁在主对话流生成 `decision_card`**。
   - **通道 B · 高价值产品决策卡（Strategic Friction）**：严格限制只针对 **D1（范围边界）/ D2（审美锚点）/ D3（不可逆风险）** 弹出；**单张卡严格封顶 `≤ 3` 题（彻底禁止项目 B 首单一次甩 D1–D6 六道大题！）**；每题必须附带 **`★ 推荐默认选项 + 1 句理由`**；且支持超时/过期幂等状态自动回收（杜绝“已经解决了怎么还挂在界面上”）。
2. **主对话 2 秒确定性发单回执**：
   - 制作人发送任何指令后，无论后台总控在排队、冷启动还是规划中，前端与服务端立即同步落盘并返回不可丢失的确定性状态胶囊（`已入队受理 → 正在分配轨道 → 已立案 tkt-xxxx`），消除项目 B 因无感知延迟导致 3.5 小时后重发同一需求的历史故障。
3. **无感化 `Steer`（方向盘纠偏）入口**：
   - 无需把 `WorkerLiveChatPanel` 复杂的实时日志流搬到主对话，只需在 **L2 速览卡**与**进度胶囊**旁保留 1 枚轻量 `纠偏` 快捷动作（点击自动带入当前工单锚点回填主输入框，触发 `interrupt=true` 就地改向），完美实践 Anthropic 观察到的资深用户模式：「高自动放行 + 随时一秒打断纠偏」。

---

### 6.6 子系统 H5 & H6：引擎感知并发、防循环运行与定期做减法

1. **H5-1 · 精准引擎识别与 Unity 读写分层并发**：
   - 修复项目接入时的引擎探测（项目 B/C 明明是 Unity 6 却被识别为 `custom`）；
   - 将原本被迫 `36/36 serial_shared` 的 Unity 工程拆分为**读写两层**：① 只读调研、文档整理、原画/生图概念探索、独立 C# Pure Core 逻辑与单测 → **全量走 `isolated_worktree` 并行提速**；② 涉及 `.unity / .prefab / .asset / ProjectSettings` 改写与真机打包 → **自动走项目级串行 Unity Editor 锁** 并内置批处理截屏能力，既保护场景元数据零撕裂，又彻底打通并行吞吐与多模态自检。
2. **H5-2 · Loop Detection 与阶段性 Context Reset**：
   - 升级 `WorkerActivityTracker`：不仅监测“连续 5 次相同工具报错”，同时检测**「30 分钟内对同一组文件反复编辑-失败循环」**与**「无新产物进展的异常长耗时（如项目 B 771 分钟单）」**；触发后自动执行 **Anthropic 式 Context Reset**——落盘结构化进度快照、用全新干净上下文续跑（或上浮简洁卡点报告），拒绝让疲惫膨胀的上下文继续空耗数小时额度。
3. **H6 · 反脆弱极简主义与季度 Harness 减法审计（Bitter Lesson Pruning）**：
   - 铭记 Vercel（删除 80% 工具后准确率反达 100%）与 Anthropic（Opus 4.6 卸载旧脚手架）的教训：在 `.gamestudio/` 配置文件中为每条复杂启发式护栏标注其所补偿的模型短板假设；每当主力 CLI 升级新一代强基座模型，执行一次定期审查，**果断删掉已被原生推理能力覆盖的冗余提示词与繁琐检查层**，确保 Harness 永远服务于「减负」而不是成为新的繁文缛节。

---

## 第七章：与 GameStudio 现有架构映射、硬约束合规核验与分阶段落地路线图

### 7.1 与现行仓库模块的精确增量映射表

本方案**不推翻重造 GameStudio 调度引擎**，而是最大化复用现有 `packages/protocol`、`apps/server/src/scheduling/` 与 `apps/web` 的扎实资产 `[已实证]`：

| 目标子系统 | 现行仓库对应文件与已具备资产 | 增量改造要点（最小侵入） |
| :--- | :--- | :--- |
| **H1 · 双维分轨 + C2 Explore 直通** | • `apps/server/src/scheduling/scheduling-orchestrator.ts`（`readSettingsSnapshot` `L1351`, `handleRouteTurnEffect` `L4968`）<br>• `apps/server/src/scheduling/runtime-driver.ts`（`PEER_READONLY_SANDBOX_POLICY` `L83`）<br>• `apps/web/src/components/ProjectDispatcherChatView.tsx` | ① `readSettingsSnapshot` 正式解析 `trust_level`；<br>② 协议层新增 `IntentLaneClassifier`（结合清晰度 × 验证域）与 `ExploreTaskTodoPlan` Schema；<br>③ 编排器增加 `explorer` Pass-through 会话路由；<br>④ 输入舱左下角加极简 `自动 | 探索` 胶囊，Living Plan 与文件级 Todo 渲染于右侧停靠检查栏。 |
| **H2 · Sprint Contract + 多模态盲审 + 30 秒验收包** | • `packages/protocol/src/scheduling-routing.ts`（`DEFAULT_MODEL_FALLBACK_POLICY` `L54`）<br>• `apps/server/src/scheduling/cross-cli-collaboration.ts`（`buildBlindReviewPrompt` `L433`）<br>• `apps/server/src/scheduling/scheduling-orchestrator.ts`（`handleMergeTicketEffect` `L6750`）<br>• `apps/web/src/components/ExecutionInspectorDrawer.tsx` | ① `SprintContract` 随工单持久注入；<br>② 盲审按轨道/视觉类型默认开启且解除对 `serial_shared` 的静默跳过；<br>③ `buildBlindReviewPrompt` 接入 `Non-Goal` 保护路径清单 + 实机截屏/概念锚点图；<br>④ `.gamestudio/gate.json` 支持 `protected_paths` 零 Token 拦截；<br>⑤ 检查栏新增 Before/Anchor/After 对比与图片红线框选直发 `Steer`。 |
| **H3 · Hooks 蓝图 + Taste Profile + 进化飞轮** | • `apps/server/src/services/project-ledger-service.ts`、`project-knowledge-service.ts`（`evaluateWikiAdmission`）<br>• `apps/server/src/scheduling/merge-queue-service.ts`<br>• `evolution_proposals` 表 | ① 新增项目级 `.gamestudio/hooks.json` 解析器与 `ticket_merged` 后置确定性钩子派发（`maxDepth=1`）；<br>② 新增双作用域 `.gamestudio/taste-profile.md`（≤15 条）；<br>③ 返工/多次打回触发轻量 Trace Analyzer 生成可一键采纳的进化微提案；<br>④ 补强新/老项目接入时的非空三账本生成。 |
| **H4 · 注意力预算分流与 2 秒回执** | • `apps/server/src/scheduling/decision-card-lifecycle.ts`<br>• `apps/web/src/components/QuickTriageView.tsx`、`WorkerLiveChatPanel.tsx`（`L1336` `drawer-steer-input`） | ① 分流运维自愈告警与产品决策卡（单卡 ≤3 题+推荐默认）；<br>② 强化主对话 2 秒确定性立案回执；<br>③ 把 `drawer-steer-input` 的轻量入口外露到 L2 假设卡与进度胶囊上。 |
| **H5 · 引擎感知并发与防循环恢复** | • `apps/server/src/scheduling/concurrency-policy.ts`、`worktree-manager.ts`<br>• `apps/server/src/scheduling/worker-activity-tracker.ts` | ① 修正 Unity 自动识别与读写分层并行（文档/生图/调研/纯 C# 并行，`Scene/Prefab` 串行+批处理截屏）；<br>② 扩展文件编辑循环探测与结构化 `Context Reset`。 |

### 7.2 与 `docs/_ledger/CONSTRAINTS.md` 硬约束逐项核验

| 硬约束章节 | 本方案兼容性设计 | 结论 |
| :--- | :--- | :---: |
| **§1 极简三栏桌面流与左下角页脚** | 不在中间画布顶部新增任何 Tab；`自动 | 探索` 为输入舱极简胶囊；Living Plan、视觉对比包、Todo 清单全部停靠在右侧 `ExecutionInspectorDrawer`（`340..680px`）；左下角页脚零新增平铺元素，全部偏好配置归口现有设置中心。 | **100% 合规** |
| **§2 Wiki 准入边界与路径防重** | `hooks.json`、`taste-profile.md`、视觉锚点原图、过程截屏、未定稿 Living Plan 全部存于项目级 `.gamestudio/` 隐藏目录，天然被 `evaluateWikiAdmission` 隔离；仅最终定稿固化文档进入 `docs/`。 | **100% 合规** |
| **§3 外置盘与运行环境硬约束** | 所有构建、测试、无头截屏缓存与运行数据继续严格走外置盘环境（开发态通过运行脚本传入，不污染仓库文件）。 | **100% 合规** |
| **§4 TDD 与全量门禁** | 后续所有代码落地子工单均须先写红灯单测（如分轨判定、Hook 防递归、保护路径门禁），再写实现并过全仓 `build && typecheck && test` 与 Playwright 验收。 | **100% 合规** |
| **§5 Superintend 总控角色边界** | 坚持 **C2 架构**：`Superintend` 依然 100% 禁读代码、禁出技术方案，六通道 `auditCoordinatorBoundary` 与 `Mandate` 原文保真完整保留；只读源码分析与方案共创归属新增的 `Explorer` 会话。 | **100% 合规** |

### 7.3 四阶段渐进落地路线图（Phase 0 → Phase 3）与北极星验收指标

```mermaid
flowchart LR
    P0["Phase 0 · 立即止血 (1 周)<br/>1. readSettingsSnapshot 接通 trust_level<br/>2. 决策卡运维噪声剥离 + 3题上限<br/>3. 2秒确定性发单回执<br/>4. 修正 Unity 引擎识别与空三账本初始化"] --> P1["Phase 1 · 意图对齐主干 (2 周)<br/>1. C2 只读 Explore 直通 + 自动|探索切换<br/>2. 右侧 Living Plan 与文件级 Todo (写集防冲突)<br/>3. 主观视觉类「Visual Anchor First」门禁<br/>4. L2 默认假设速览卡 + 主对话轻 Steer"]
    P1 --> P2["Phase 2 · 多模态验证与蓝图 (2~3 周)<br/>1. 按轨道开启 Intent-Anchored 异构盲审<br/>2. Web/Unity 实机截屏对照视觉盲审 + 保护路径门禁<br/>3. 30秒验收对比包 + 截图红线批注直发 Steer<br/>4. .gamestudio/hooks.json 常驻规则引擎"]
    P2 --> P3["Phase 3 · 越用越懂自进化 (持续)<br/>1. 双作用域 Taste Profile (<=15条)<br/>2. 返工归因 Trace Analyzer 进化飞轮<br/>3. 编辑死循环检测与 Context Reset<br/>4. 季度 Harness 减法审计"]
```

#### 北极星量化效果指标（衡量「低心智负担 × 目标一致」是否真正达成）

| 评估指标 | 当前基线实测 `[已实证]` | 目标期（Phase 2 完成后 `[推断]`） | 验证口径 |
| :--- | :---: | :---: | :--- |
| **主观视觉/UI 类功能平均返工轮数** | 3.5 – 8.0 轮 | **≤ 1.5 轮** | 同模块连续修正工单簇统计 |
| **生产工单独立盲审有效触发与拦截率** | `0 / 137`（0%） | L2/L3 与视觉类 **100% 触发**，合入前自愈拦截明显偏差 | `scheduling_interactions(kind='review')` 统计 |
| **决策卡被替代/噪声比例（`superseded`）** | **53.1%**（项目 A 达 60%） | **< 10%** | `dispatch_messages(kind='decision_card')` 状态分布 |
| **制作人重复手工触发类指令数**（如手动喊打包） | 项目 B 占 **22.2%**（8/36 单） | **趋近 0**（由 `hooks.json` 自动承接） | 工单类型与制作人消息归因 |
| **制作人单功能投入有效心智时长** | 需多轮等待+手工装包抓虫 | 事前 1–3m 锚定 + 事后 **30s 对比裁决** | 实机验收计时与满意度 |

---

## 第八章：待制作人拍板的关键决策清单（G1–G6）与待验证实验项（`[待验证]`）

为践行本报告提出的「**单题附带推荐默认 + 一句话取舍理由**」低负担拍板原则，以下 **6 项核心决策** 交由制作人审阅。您只需回复 *「G1–G6 全按默认推荐执行」* 或指出某几项需要调整即可拆单进入研发阶段：

| 编号 | 决策议题 | ★ 默认推荐方案（含核心理由） | 备选方案 |
| :---: | :--- | :--- | :--- |
| **G1** | **总体 Harness 架构路线** | **★ 采纳四维全栈 Harness + C2 只读探索直通（Phase 0→3 渐进推进）**<br>*理由*：在不破坏 `CONSTRAINTS.md §5` 总控边界、不推翻现有 ACP 底座的前提下，同时解决复杂系统先聊再拆、主观返工和常驻规矩失忆三大根因。 | 仅在提示词层微调或仅做 Explore-to-Todo，暂不做 hooks 与视觉盲审。 |
| **G2** | **主观画风/UI 改版强制前置锚点（Visual Anchor First）** | **★ 开启：凡涉及整套画风切换、关键页面布局重做，默认先用 ≤30 分钟出概念生图或单文件 HTML 草图，经制作人拍板锁死锚点与禁区后再改工程代码**<br>*理由*：项目 B 实证证明跳过这 30 分钟会让后续付出 9–30 小时返工代价。 | 允许直接跳过概念稿由 Worker 自行发挥并直接落地全栈代码。 |
| **G3** | **合入前独立多模态/异构盲审开启策略** | **★ 按轨道分级默认开启**：L1 极简客观任务跳过以省额度；**L2、L3 与所有 `art_audio / frontend_ui` 任务默认跑 1 轮异构盲审（含 `serial_shared` 项目）**，不达标自动打回自愈 1 轮<br>*理由*：让已建成的 `review` 能力真正从 `0` 发挥拦截作用，同时不浪费 L1 小单额度。 | 维持全局默认关闭，继续仅靠制作人手动触发或肉眼发现问题。 |
| **G4** | **注意力通道与决策卡减噪规则** | **★ 硬性分流 + 封顶**：运维/脏主干自愈告警全部移出对话决策卡；产品决策卡**单张最多 3 题、必带推荐默认选项**<br>*理由*：直接消除 53%–60% 无效 `superseded` 卡片和长题海轰炸。 | 保持现状（运维阻断与产品问题继续共用对话决策卡）。 |
| **G5** | **确定性工作流蓝图（`.gamestudio/hooks.json`）与品味记忆（`Taste Profile`）** | **★ 启用**：支持对话中识别长期流程偏好后一键固化入 `hooks.json`（如“重大改动完自动打安卓包并通知”）；启用双作用域（工作室通用 ≤15 条 + 单项目 ≤15 条）软品味记忆<br>*理由*：彻底消灭“今天刚叮嘱完明天就忘”的重复操作税。 | 仍依赖长对话摘要记忆与每次人工口头提醒。 |
| **G6** | **30 秒验收对比包与截图红线直发 Steer（含 Unity 关键帧自动截屏）** | **★ 优先落地**：成果汇报支持设计锚点/改前/改后对比，并支持在截图上直接画红线批注一键发回微调；Unity 项目补齐批处理关键帧自动截屏以支撑视觉自检<br>*理由*：极大压缩制作人手动装包肉眼对比与文字描述坐标的苦力成本。 | 维持纯文字汇报与手动第三方截图上传。 |

### 需在落地后实机校准的待验证假设清单（`[待验证]`）

1. **双维分轨分类准确率与误拦截率**：轻模型+规则启发式在区分 L1 / L2 / L3-Tech / L3-Visual 时的真实准确率，需通过上线后 50 条连续工单的“制作人手动切换覆盖率”实测校准。
2. **多模态视觉 Evaluator 对 Unity/Web 细节缺陷的检出率与 Token 净账**：验证“前置概念稿 + 异构多模态视觉盲审”额外增加的订阅额度消耗，与省下的整单返工（如项目 B 省掉 4–6 轮全栈重做）之间的真实净节省比例（FinOps 净账）。
3. **Unity 无头批处理截屏在宿主本机的执行稳定性与耗时**：需实测项目 B / C 在 `gs-unity-editor-bridge` 下的单次 PlayMode 关键帧截屏耗时与许可证锁竞争表现，确保不成为新的长耗时卡点。
4. **L2 乐观默认假设的缓冲机制体感**：需通过真机试用对比“推送 L2 速览卡后立即开跑（靠 Steer 改向）”与“10 秒可取消静默倒计时后再起跑”哪种心智体感更舒适。
5. **Hashimoto 季度减法准则实测效果**：验证当基座模型升级后，精简冗余提示词和校验中间件是否能在不回退目标一致性的前提下进一步压低延迟与费用。

---

## 第九章：完整证据与参考文献索引

### A. 内部仓库源码、规范与生产运行实证索引 `[已实证]`

1. **项目长期约束与现行产品规划**：
   - [`docs/_ledger/CONSTRAINTS.md`](../_ledger/CONSTRAINTS.md)（§1 极简三栏与页脚、§2 Wiki 准入、§3 外置盘、§4 TDD 与门禁、§5 Superintend 总控边界）
   - [`docs/_ledger/STATE_DIGEST.md`](../_ledger/STATE_DIGEST.md) & [`docs/_ledger/REPO_MAP.md`](../_ledger/REPO_MAP.md)
   - [`docs/design/gamestudio-product-plan.md`](gamestudio-product-plan.md)
2. **前序关联调研与设计规范**：
   - [`docs/design/research-super-agent-alignment-and-explore-workflow-v1.md`](research-super-agent-alignment-and-explore-workflow-v1.md)（`tkt-6c5723c6`）
   - [`docs/tech/deepseek-superagent-and-sub-scheduler-feasibility-v1.md`](../tech/deepseek-superagent-and-sub-scheduler-feasibility-v1.md)（`tkt-cc214aa9`）
   - [`docs/tech/coordinator-role-boundary.md`](../tech/coordinator-role-boundary.md)（含第 6 节 Mandate 原文保真机制）
   - [`docs/tech/scheduling-acp-architecture.md`](../tech/scheduling-acp-architecture.md)
   - [`docs/tech/wiki-governance-and-task-reports-architecture.md`](../tech/wiki-governance-and-task-reports-architecture.md)
   - [`docs/design/product-ux-review-v2.md`](product-ux-review-v2.md) & [`docs/design/general-workspace-and-universal-dispatcher-v2.md`](general-workspace-and-universal-dispatcher-v2.md)
3. **当前 HEAD 仓库核心代码实证定位**：
   - [`apps/server/src/scheduling/scheduling-orchestrator.ts`](../../apps/server/src/scheduling/scheduling-orchestrator.ts)（`readSettingsSnapshot` `L1351-1408` 未读取 `trust_level`；`handleRouteTurnEffect` `L4968+`；`workerPrompt` `L5955-6004`；`handleMergeTicketEffect` `L6750-6865` 仅当 `worktreePath` 存在且 `autoPreMergeReviewEnabled=true` 时才触发盲审）
   - [`apps/server/src/scheduling/runtime-driver.ts`](../../apps/server/src/scheduling/runtime-driver.ts)（`L37-91` 五类工具级沙箱策略定义）
   - [`apps/server/src/scheduling/scheduling-mcp-gateway.ts`](../../apps/server/src/scheduling/scheduling-mcp-gateway.ts)（`COORDINATOR_TOOLS` `L575`、`GLOBAL_COORDINATOR_TOOLS` `L685`、`WORKER_TOOLS` `L990`）
   - [`apps/server/src/scheduling/acp-provider-registry.ts`](../../apps/server/src/scheduling/acp-provider-registry.ts)（`PREFERRED_SUBSCRIPTION_MODELS` `L193-198` 与 `pickPreferredSubscriptionModel` `L265`）
   - [`apps/server/src/scheduling/cross-cli-collaboration.ts`](../../apps/server/src/scheduling/cross-cli-collaboration.ts)（`buildBlindReviewPrompt` `L433-491`）
   - [`packages/protocol/src/scheduling-routing.ts`](../../packages/protocol/src/scheduling-routing.ts)（`DEFAULT_MODEL_FALLBACK_POLICY` `L54-67`）
   - [`apps/web/src/components/StudioSettingsView.tsx`](../../apps/web/src/components/StudioSettingsView.tsx)（`trustLevel` 持久化配置 `L268, L2189`）
   - [`apps/web/src/components/WorkerLiveChatPanel.tsx`](../../apps/web/src/components/WorkerLiveChatPanel.tsx)（`interruptMode` 与 `drawer-steer-input` `L48, L1336`）
4. **生产运行账本只读取证统计（2026-12-06 至 2026-12-17）**：
   - 经对本地控制面 SQLite 运行表（`projects`、`scheduling_tickets`、`scheduling_assignments`、`dispatch_messages`、`studio_dispatch_messages`、`scheduling_interactions`、`evolution_proposals`、`studio_settings`、`task_reports`）执行只读聚合核查（所有私密项目名称及本地环境标识已在报告中脱敏）。

### B. 外部前沿 AI Harness 与人机交互权威文献索引 `[已实证]`

1. **Mitchell Hashimoto (2026-02)** — *My AI Adoption Journey*（提出 Harness Engineering 与「每次发现错误即工程化根治使其永不再犯」铁律）。
2. **Birgitta Böckeler / Martin Fowler (`martinfowler.com`, 2026)** — *Harness Engineering*（提出 Guides 前馈引导与 Sensors 计算/推理双类反馈传感框架）与 *Understanding Spec-Driven Development: Kiro, spec-kit, and Tessl*（剖析 SDD 三级演进及瀑布官僚化批判）。
3. **OpenAI Engineering (2026-02)** — *Harness engineering: leveraging Codex in an agent-first world*（0 行手写代码交付 ~100 万行 / 1,500 PR；轻量 `AGENTS.md` 渐进式披露、机械化不变量与后台 Garbage Collection）。
4. **Anthropic Engineering (Prithvi Rajasekaran et al., 2025 末 & 2026-03)** — *Effective Harnesses for Long-Running Agents* 与 *Harness design for long-running application development*（Planner + Generator + Evaluator 三代理循环、Default-FAIL Sprint Contract、Context Resets、Retro Game Maker 与 DAW 实机验证及随模型演进精简脚手架）。
5. **Anthropic Research (2026)** — *Measuring AI Agent Autonomy in Practice*（Deployment Overhang、信任悖论与资深用户更高频的 Steer 纠偏、双向主动澄清）。
6. **DeepSeek Harness Team (2026-10-31)** — `deepseek-ai/dsh-superagent-prototype` 与设计白皮书 *Exploring Super-agent Design: Towards a More Autonomous Agent System*（Attention Budget 公理、薄 Router + 隔离 Worker + Pass-through 线程直通量化消融）。
7. **Stripe Engineering (2026)** — *Stripe Minions*（Blueprints 将确定性代码步骤与 Agent 推理显式编织，周合数千全自动 PR，激活能与 Review 成为新瓶颈）。
8. **LangChain Engineering (2026)** — *Improving Deep Agents with Harness Engineering*（同模型下 Terminal Bench 2.0 从 52.8% 跃升至 66.5%；Trace Analyzer Skill、Loop Detection Middleware、PreCompletionChecklistMiddleware）。
9. **Manus Engineering (2025–2026)** — *Context Engineering for AI Agents*（KV-Cache 前缀稳定、Context Offloading & Reduction、`todo.md` 目标防漂移）。
10. **Vercel & Google DeepMind (2026)** — Vercel *We removed 80% of our agent's tools*（精简至 Bash/文件访问使准确率从 80% 升至 100%、提速 3.5×）与 Philipp Schmid *Agent Harness* 极简主义原则。
11. **人机监督、认知负荷与不确定性澄清学术文献（1983–2026）**：
    - Lisanne Bainbridge (1983) — *Ironies of Automation*；Eric Horvitz (1999) — *Principles of Mixed-Initiative User Interfaces*；Peter Naur (1985) — *Programming as Theory Building*；
    - Jason Wei (2025) — *Verifier's Law / Asymmetry of Verification*；Margaret-Anne Storey (2026) — *Cognitive Debt*；
    - Mitchell, Passi & Ghosh (NeurIPS 2026 Position Paper) — *AI Agents Push Humans Out of the Loop*（Strategic Friction）；
    - Park, Juho Kim et al. (`arXiv:2609.24234`, 2026-09) — *The Work Behind Delegation: A Framework for Supervising AI Coding Agents*；
    - Feng et al. (`arXiv:2506.12469`) — *Levels of Autonomy for AI Agents*；Grunde-McLaughlin et al. (2026) — *Overseeing Agents Without Constant Oversight*；
    - *Ask or Assume?* (2026-09)、*Knowing When to Stop: The Evidence–Action Gap in Coding Agents* (2026-10)、*PPP* (2026-08)。
12. **多智能体缩放边界与失效归因**：Google Research / DeepMind / MIT（Kim et al., `arXiv:2512.08296`）、UC Berkeley MAST（Cemri et al., `arXiv:2503.13657`）、Cognition（Walden Yan *Don't Build Multi-Agents* & *What's Actually Working*）。
