---
status: canonical
version: 1.0
doc_type: architecture
admission: admitted
---

# 「工作室通用」区通用调度者与全局项目/任务看板：UI、交互与系统架构设计规范（v1.0）

> **设计定位**：GameStudio 跨项目全局层（Studio-Level Control Plane & Workspace）唯一现行产品、交互与系统架构规范，可直接用于评审拍板与后续分阶段落地拆单。  
> **需求三态标注约定**：
> - **`[locked]`**：继承自 `docs/_ledger/CONSTRAINTS.md` 与制作人已明确诉求的硬约束，后续研发实现不得违背；
> - **`[target]`**：本规范确立的推荐产品、交互与系统架构方案；
> - **`[assumption]`**：存在合理替代路径、已给出默认推荐但保留制作人评审拍板空间的取舍项（统一汇总于第 7 节决策清单 `D1–D6`）。

---

## 1. 产品定位、核心设计原则与全局 / 单项目职责边界

### 1.1 背景与核心诉求

当前 GameStudio 已建立「一项目一纯净总控对话」的完整闭环：每个游戏项目在左侧 `252px` 折叠树下拥有独立工作区（`总控对话 / 任务看板 / 任务报告 / Wiki / 项目能力 / 预览`），左侧最顶部「工作室通用」区目前仅承载「待我拍板」与「通用能力库」（`apps/web/src/components/AppShell.tsx:708-759`）。

随着多项目并行研发常态化，制作人在顶层管理视角面临两大结构性缺口：
1. **缺少全局项目与任务驾驶舱**：无法在进入工作台后的最上方一眼掌握所有项目的整体健康度、推进态势与跨项目任务进度，必须逐个点开不同项目的 `任务看板` 巡检。
2. **缺少跨项目统一调度入口**：当制作人需要跨项目统筹（同时向多个项目派单、按全局状态追问或停单、新建项目并立即启动研发）时，必须手动在多个项目会话间来回切换。

本规范在**完整保留单项目独立深潜视角**的前提下，在左侧「工作室通用」区系统性引入 **「项目总览（全局项目与通用任务看板）」** 与 **「通用调度（Studio Universal Dispatcher）」**，形成清晰的两层协同架构：
- **工作室全局层（Studio Scope）**：负责**宏观态势扫描、跨项目统一调度、跨项目待办拍板与通用能力治理**；
- **单项目独立层（Project Scope）**：负责**单项目深度对话、全量任务生命周期治理、结构化五维任务报告复盘、Wiki 知识资产、项目专属能力与实时试玩预览**。

### 1.2 不可违背的四大设计原则

1. **极简三栏桌面流与防遮挡硬约束 `[locked]`**
   - 左侧导航栏固定 `lg:w-[252px]`（可 `⌘B` 折叠），不在顶部新增全局横幅导航栏；
   - 中间主画布保持纯净，会话视图上方**严禁堆叠冗余 Tab 栏**；
   - 右侧检查栏（`ExecutionInspectorDrawer.tsx`）保持文档流内并排停靠（默认 `420px`，`clampRightPanelWidth` 范围 `340..680px`），**严禁使用浮层遮挡主画布**；
   - 左下角页脚严格维持极简收口（仅 `account-menu-trigger` + 制作人拍板例外的 `subscription-quota-trigger`），设置统一收口至 5 分类 `StudioSettingsView`。
2. **「无冗余数字堆砌、无重复信息展示」克制原则 `[locked]`**
   - **禁止 KPI 数字墙**：严禁在全局总览页顶部堆叠 `项目总数 / 总任务数 / 运行中 / 已完成 / 成功率 / 费用` 等 4–6 个大号统计方块；改用**单行自然语言态势句 + 细语义进度微轨**，**零值静默隐藏**（无阻塞不显示 `0 受阻`，无待拍板不显示 `0`）。
   - **一处事实、一处表达**：
     - 全局看板只聚焦**活跃态（待确认/受阻/执行中/排队）与今日近期交付**，绝不把多个项目的数百条历史已完成任务平铺在全局页；历史全量与清理归档收口在单项目 `任务看板` 与 `任务报告`。
     - 通用调度派发给某项目的工单，**永远以目标项目的 `scheduling_tickets` 为唯一事实源（Single Source of Truth）**，通用调度仅渲染轻量跨项目进度胶囊与交付汇总卡，不复制独立孤儿任务，也不向单项目对话流抄送冗长聊天全文。
     - 通用调度输入框延续极简输入舱原则：空闲态隐藏 `总控 opencode2 · 默认模型` 等只读底层工程文本，会话大纲默认折叠且与右侧停靠栏强制互斥。
3. **总控角色边界严格延续 `[locked]`**
   - 通用调度者作为工作室级 `Superintend`，**100% 受限于 `COORDINATOR_SANDBOX_POLICY`（禁读源码/禁 Shell/禁 Subagent）与 `auditCoordinatorBoundary`（严禁产出技术方案、架构拓扑或分步实现计划）**，仅负责跨项目意图路由、项目消歧、工单派发/追单/停单、状态汇总与缺失业务信息提问。
4. **单项目与全局视角的双向无损衔接 `[target]`**
   - **轻查看不离场**：在全局总览或通用调度中点击任意任务/胶囊芯片，优先在**右侧非遮挡停靠检查栏**就地查看该任务的报告、协作网或实时执行流，不打断全局心流；
   - **重下钻可回溯**：点击「进入项目 ↗」「查看完整报告」「查看项目看板」切入单项目独立视角时，统一压入 `navigationHistory` 返回栈，顶栏提供一键「← 返回 项目总览 / 通用调度」。

### 1.3 全局视角 vs 单项目视角：职责边界矩阵

| 能力维度 | 工作室全局层（工作室通用） | 单项目独立层（我的游戏 → 具体项目） | 协同与去重机制 |
| :--- | :--- | :--- | :--- |
| **核心心智** | 宏观驾驶舱 + 跨项目总指挥 | 单项目深度研发工作台 | 上层统筹调度，下层专注执行与沉淀 |
| **总控对话** | **通用调度**：支持单项目/多项目统一派单、跨项目进度询问、项目创建引导 | **总控对话**：深度围绕单一项目上下文、项目 Wiki 与硬约束持续迭代 | 通用调度派出的工单直接落在目标项目下，单项目对话仅记一条轻量溯源胶囊，不抄送全文 |
| **任务管理** | **项目总览 / 通用任务看板**：俯瞰所有项目状态 + 跨项目活跃/受阻/排队/今日完成任务与并发槽位占用；支持轻动作（查右栏/重试/停止/下钻） | **任务看板**：该项目全生命周期四泳道（含 DAG 任务、时间桶归档、过期识别、软删除回收站与批量清理） | 数据同源（实时读取各项目 `scheduling_tickets` / `orca_worker_jobs`），治理操作收口单项目 |
| **任务报告** | 不设独立全局长报告页；点击任务在右侧停靠栏速览报告摘要，点击「完整报告」下钻单项目 | **任务报告**：该项目结构化五维任务报告（决策/实施/技术选型/达成效果/架构设计）与未关联过程产物治理 | 避免报告入口双轨重复 |
| **决策审批** | **待我拍板**：跨项目聚合全部 `pending_decision`、合入裁决与自进化提案 | 单项目对话流内联决策卡 | 共享同一 `messageId`/`ticketId` 幂等状态，任意一处拍板全局毫秒级同步收敛 |
| **能力与知识** | **通用能力库**：跨项目共享的 `scope=studio` 能力包工坊 | **Wiki**（项目核心知识资产）+ **项目能力**（`scope=project` 扩展）+ **预览**（实时试玩沙箱） | 作用域物理隔离，不重复展示 |

---

## 2. 信息架构与导航体系重构

### 2.1 桌面端左侧导航栏（固定 `lg:w-[252px]`）

基于现有 `AppShell.tsx`（第 706–762 行），将「工作室通用」从 2 项升级为 **4 个正交入口**，按制作人日常动线「**先看全局态势 → 发起统一调度 → 处理卡点拍板 → 管理通用能力**」自上而下排布，总高度约 `136px`，紧凑轻盈且不挤压下方「我的游戏」折叠树 `[target]`：

```text
┌──────────────────────────────┐  ← lg:w-[252px]（固定宽度，⌘B 可折叠）
│ [🎮] GameStudio   ● ACP就绪  │  ← 44px 顶部品牌与窗口拖拽区
├──────────────────────────────┤
│ 工作室通用                    │  ← sidebar-global-section
│ ┌──────────────────────────┐ │
│ │ ▦  项目总览              │ │  ← [新增 · 置顶] 全局项目态势 + 通用任务看板
│ │ ✦  通用调度           ●  │ │  ← [新增] 跨项目统一调度对话（仅在有运行中批次时显呼吸绿点）
│ │ ⚡ 待我拍板           2  │ │  ← [保留] 仅 >0 时显示琥珀色计数徽标
│ │ ⊞  通用能力库            │ │  ← [保留] 移除静态灰字总数，保持清爽
│ └──────────────────────────┘ │
│ ──────────────────────────── │  ← gs-sidebar-divider
│ 我的游戏 (6)          ↻  +   │  ← sidebar-projects-section（完整保留折叠树）
│ ▾ ● GameStudio      2 进行   │
│    │ 💬 总控对话             │
│    │ ▤  任务看板             │
│    │ 📄 任务报告             │
│    │ ───────────             │
│    │ 📖 Wiki                 │
│    │ 🎚 项目能力             │
│    │ 🎮 预览            Web  │
│ ▸ ● Match3          ●        │  ← 琥珀点提示待拍板
│ ▸ ● TowerDefense             │
├──────────────────────────────┤
│ [订阅额度范围指示器]          │  ← [locked] 唯一允许的左下角常驻例外
│ [头像] 制作人  @admin     ⇅  │  ← [locked] 极简头像触发器（菜单收口设置/安全/刷新/登出）
└──────────────────────────────┘
```

**左侧栏克制细则（消除视觉噪声）**：
- `项目总览` 不在右侧放 `6 项目 / 184 任务` 等静态大数字，仅当全工作室存在**受阻/失败**时在右侧展示极细 6px 语义状态点（琥珀/绯红），正常时完全留白；
- `通用调度` 仅在通用调度处于 `planning / working` 时展示 6px 呼吸绿点，存在全局未答确认卡时展示琥珀点，空闲态零装饰；
- `通用能力库` 取消右侧常态展示的静态数字 `33`（能力数量可在页面内看到，侧栏无需重复展示数字）；
- 当处于任意「工作室通用」视图时，下方「我的游戏」项目树的各子项**不高亮选中态**（避免用户误以为当前在单项目内），但保留上次展开状态以便随时一键进入单项目。

### 2.2 桌面端顶部薄栏（`44px`）与统一返回栈

严格保留现有 `h-11` 单行薄顶栏（`AppShell.tsx:1665-1839`），绝不堆叠二层导航 Tab：

| 当前视图 | 顶栏左侧面包屑 | 顶栏右侧操作簇 |
| :--- | :--- | :--- |
| **工作室通用 → 项目总览** | `[侧栏开关]` `[← 返回（有历史时）]` `工作室通用 > 项目总览` | `[全局执行队列胶囊（仅全局活跃>0时显）]` `[右侧检查栏开关 ⌘.]` |
| **工作室通用 → 通用调度** | `[侧栏开关]` `[← 返回（有历史时）]` `工作室通用 > 通用调度` `[态势轻胶囊（仅规划/执行/待拍板时显）]` | `[大纲图标按钮（默认收起）]` `[右侧检查栏开关 ⌘.]` |
| **单项目 → 任意子视图** | `[侧栏开关]` `[← 返回 项目总览 / 通用调度]` `<项目名> > <子视图名>` | 保持既有单项目顶栏不变 |

> 注：修复既有 `navigation-history.ts` 与 `store.tsx` 跳转衔接——所有从全局层下钻至单项目（如点项目卡「进入项目」、点看板任务「完整报告」、点通用调度胶囊「进入该项目对话」）均通过统一路由方法记录 `NavigationLocation`（支持扩展 `StudioTab` 枚举 `"global_board" | "global_chat"`），使用户点击一次顶栏「← 返回」即可精准回到原全局视图与原筛选/抽屉快照。

### 2.3 移动端信息架构与导航适配（`390×844` / Capacitor App 壳）

严格遵循移动端 5-Tab 黄金拇指法则（`apps/web/src/lib/mobile-navigation.ts`），**不增加第 6 个底部 Tab** `[assumption: D6]`：

1. **顶栏升级为「工作域切换器（Scope Switcher）」**：
   - 现有 `MobileAppHeader` 左侧标题触发 `MobileProjectSheet`。
   - 在 `MobileProjectSheet` 顶部新增置顶「**工作室通用**」入口卡片（点击切入 `scope = "studio"`），下方保持「我的游戏项目」列表（点击任意项目切入 `scope = "project"`）。
   - 顶栏左侧在全局域下显示：`工作室通用 ▾` / 副行展示自然语言态势（如 `2 项目推进中` 或 `实时在线`）。
2. **底部 5-Tab 语义映射表（位置固定、零肌肉记忆漂移）**：

| 底部 Tab 槽位 | 处于「工作室全局域」时 | 处于「单项目域」时（保持现状） |
| :--- | :--- | :--- |
| Tab 1：`对话` | **通用调度**（跨项目统一对话） | 当前项目「总控对话」 |
| Tab 2：`看板` | **项目总览**（项目态势 + 通用任务看板） | 当前项目「任务看板」 |
| Tab 3：`Wiki` | **通用能力库**（跨项目共享能力） | 当前项目「Wiki」 |
| Tab 4：`拍板` | **待我拍板**（跨项目待确认与提案） | **待我拍板**（跨项目） |
| Tab 5：`设置` | **设置中心**（5 分类） | **设置中心**（5 分类） |

3. **移动端单项目快捷入口保持完整**：在 `MobileProjectSheet` 中选中具体项目后，仍保留「试玩预览 / 任务报告 / 项目能力」快捷入口；从全局「项目总览」点击某项目卡「进入项目」直接切至该项目的单项目域，支持 Android 系统返回键（`resolveMobileBackAction`）按层级返回至「工作室全局域」。

---

## 3. UI 界面布局与视觉设计规范

> **视觉语言基线 `[locked]`**：全量组件严格使用 `apps/web/src/index.css` 中的 `--gs-*` 语义令牌（`--gs-bg`、`--gs-sidebar`、`--gs-surface`、`--gs-surface-subtle`、`--gs-surface-hover`、`--gs-composer`、`--gs-hairline`、`--gs-border`、`--gs-border-strong`、`--gs-text`、`--gs-text-secondary`、`--gs-text-muted`、`--gs-accent`、`--gs-accent-soft`、`--gs-success/warning/danger/info` 及 `--gs-board-*`），零硬编码高饱和色或十六进制色，原生适配 Light / Dark 双主题 × 6 套调色板（`neutral / warm / obsidian / slate / sage / amber`）。

### 3.1 视图一：「项目总览 / 通用任务看板」（`StudioGlobalBoardView`）

#### 3.1.1 桌面三栏布局线框（`1360×860`，右侧检查栏开启 `420px` 压流态）

```text
┌───────────┬──────────────────────────────────────────┬───────────────────────┐
│ 252px     │ 688px (右侧栏关闭时为 1108px)              │ 420px (340..680可调)   │
│ 左侧栏    │ 工作室通用 > 项目总览             [⌘.]   │ Match3 · 报告 [进项目↗]│
├───────────┼──────────────────────────────────────────┼───────────────────────┤
│ 工作室通用 │ 项目总览   2 个项目推进中 · 1 项待拍板     │ [报告] [协作] [执行]   │
│ ▸项目总览 │ [按项目 | 任务流]  [筛选: 活跃▾] [调度↗]  │ ───────────────────── │
│  通用调度 │                                          │ ● 新增连击音效反馈     │
│  待我拍板 │ ┌─────────────────┐ ┌─────────────────┐  │   音频 · 执行中        │
│  通用能力 │ │● Match3   待拍板│ │● GameStudio 推进│  │                       │
│ ───────── │ │主线：战斗打击感 │ │主线：全局调度设计│  │ 实时阶段：             │
│ 我的游戏  │ │━━━━━━━━━━━░░░░░ │ │━━━━━━━━━━━━░░░░ │  │ ▸ 执行工具: npm test  │
│ ▾GameStu… │ │⚡连击音效  进项目│ │● UI设计  进项目 │  │                       │
│ ▸Match3   │ └─────────────────┘ └─────────────────┘  │ [查看实时对话]         │
│ ▸TowerDe… │                                          │ [打开该项目看板 ↗]    │
│           │ ── 跨项目任务进度 ──────────────────────  │                       │
│           │ ▾ Match3  ·  战斗打击感优化   [看板 ↗]   │                       │
│           │   ⚡ 确认连击音效音量基准   待拍板 · 3m   │                       │
│           │   ●  新增连击音效与振屏     执行中 · 刚刚 │                       │
│           │   ✓  修复三消斜向判定       今天完成      │                       │
│           │                                          │                       │
│           │ ▾ GameStudio · 工作室通用设计 [看板 ↗]   │                       │
│           │   ●  通用调度与看板架构设计 执行中 · 2m   │                       │
│           │                                          │                       │
│           │ ▸ TowerDefense · 暂无进行中任务（折叠）   │                       │
│ ───────── │                                          │                       │
│ [额度范围]│                                          │                       │
│ [头像]    │                                          │                       │
└───────────┴──────────────────────────────────────────┴───────────────────────┘
```

#### 3.1.2 信息层次与视觉元素详设

1. **顶部单行态势控制条（无 KPI 数字方块）**
   - 左侧：主标题 `项目总览`（`16px font-semibold`）+ 自然语言副态句（`12.5px gs-text-muted`，由真实活跃状态动态拼装，仅播报非零信号，例如 `2 个项目推进中 · 1 项待拍板`；全部空闲时显示 `全部项目当前空闲，可随时从通用调度发起新任务`）。
   - 右侧控制组（高度统一 `30px` 极轻描边）：
     - **视角分段切换（Segmented Pill）**：`按项目`（默认）/ `跨项目看板`；
     - **状态轻筛选**：`全部` / `进行中` / `待关注`（点击即切，默认 `全部`，若存在筛选中的单个项目，在行内左侧显示可关闭过滤胶囊 `项目: Match3 ×`）；
     - **搜索展开图标**：默认收起为 1 枚 `search` 图标按钮，点击平滑展开 `180px` 紧凑输入框（支持按项目名、任务标题、岗位即时过滤，不常态占位）；
     - **快捷跳转按钮**：`通用调度`（轻幽灵按钮，点击进入跨项目调度对话）。
2. **上部：项目态势卡片网格（Project Pulse Grid）**
   - **网格响应式规则**：
     - 中间主区宽 `>= 920px`（右侧栏关闭）：3 列等宽网格（`grid-cols-3 gap-3`）；
     - 中间主区宽 `560px .. 919px`（右侧栏打开压流）：自动切 2 列（`grid-cols-2 gap-2.5`）；
     - 中间主区宽 `< 560px`（窄桌面 `1080px` 开右栏 / 移动端 `390px`）：1 列紧凑卡片流，保证 `overflowX === 0`。
   - **卡片克制结构（每卡严格 3 行，高 `~112px`，复用 `.gs-card` / `.gs-editorial-card` 左侧 2.5px 语义导轨）**：
     - **行 1（头部）**：语义状态圆点（`6px`）+ 项目名（单行截断，同名项目复用 `disambigLabel` 小字消歧）+ 低对比引擎标识（`Web` / `Unity`）+ 右侧**至多 1 个行动状态徽标**（优先级：`待拍板` > `受阻` > `推进中` > `有新成果` > `暂停`；空闲状态**不渲染徽标**）。
     - **行 2（主线与进度微轨）**：1 行截断的当前目标/最新摘要（`activeGoal || latestDigest || description`）；下方一条 **`3px` 多段语义微轨**（已完绿 / 运行中浅绿 / 待确认琥珀 / 未完成底色，复用 `--gs-board-progress-*` 令牌；**不在卡片表面堆砌 `12/44 (27%)` 数字串**，鼠标悬停微轨弹出原生轻 Tooltip 展示精确分布）。
     - **行 3（焦点任务与快捷跳板）**：左侧最多展示 **1–2 条**高优焦点任务微胶囊（优先待拍板/运行中），点击芯片直接打开右侧停靠检查栏并定位该任务；右侧放置 2 个低干扰图标动作：`向该项目发指令`（跳转至通用调度并预填 `@项目名`）与 `进入项目 ↗`（进入单项目 `总控对话`）。
   - **卡片数量多时的折叠保护**：默认按紧迫度（`置顶 > 待拍板/受阻 > 推进中 > 有新成果 > 最近更新`）排列；当项目数 `> 6` 且存在空闲项目时，首屏优先展示全部非空闲项目 + 前排最近项目，其余低活跃/空闲项目折叠在 `展开其余 N 个空闲项目` 按钮下（已归档项目默认隐藏，与左侧树 `archivedProjectIds` 同步）。
3. **下部：通用任务看板（Cross-Project Task Board）**
   - **模式 A：`按项目泳道`（默认 · 对齐“直观看到各项目的任务进度”）**：
     - 每个有活跃或今日完成任务的项目为一个可折叠区块；无活跃任务的空闲项目默认折叠为单行灰调标题（点击可展开查看最近完成项或直达该项目看板）。
     - 区块头仅展示：`展开箭头` + `项目名` + `极简状态摘要（如 1 待拍板 · 2 执行中，零值不显）` + 右侧 `看板 ↗` / `报告 ↗` 两枚极轻文本跳板。
     - 任务行采用 Linear 式高可读单行列表（`min-h-[42px]`，支持窄屏自动折为紧凑双行）：
       - 左：`状态语义点` + `任务标题`（`13px font-medium`）+ `岗位轻标签`（如 `前端 UI` / `程序`）+ 可选来源微标（`通用` 仅在来源为 `studio_global` 时低饱和显示）；
       - 中/右：`实时执行阶段或阻塞简因`（来自 `liveActivity.currentToolTitle` / `recovery.reason` / `mergeStatus`）+ `相对时间` + Hover 浮现的 2 个高频行内操作（`查详情` / `重试或停止`）。
     - **已完成收敛铁律**：每个项目泳道下仅默认展示「今天已完成（最多 3 条）」，超出项折叠为 `查看该项目全部历史任务与报告 →`（直达单项目 `任务看板`），杜绝跨项目历史堆积。
   - **模式 B：`跨项目看板`（四态泳道 · 统筹全局瓶颈与并发负载）**：
     - 复用 `ProjectTaskKanbanBoard` 的 `--gs-board-*` 令牌体系，四列依次为：**`待确认 / 受阻`**（最左最高优注意力列）、**`执行中`**、**`排队中`**、**`今日完成`**。
     - 当中区宽度被右侧栏压缩至 `< 760px` 时，四列自动降级为「状态分组纵向折叠泳道」，彻底消除水平滚动条。
     - 每张跨项目卡片首行左侧带**项目名轻胶囊**（点击胶囊可一键按该项目过滤），底部保留单行高频动作（待拍板卡直接支持点击「去拍板」或展开右栏；执行中卡支持「实时流」与「停止」；失败卡支持「重试」）。
     - 顶部右角在**并发满载（`used >= capacity`）时**才按需出现极轻槽位提示（如 `并发槽位 3/3 已满 · 2 项排队`），未满载时不常驻渲染，继续严守「无冗余数字堆砌」。

---

### 3.2 视图二：「通用调度」（`StudioGlobalDispatcherChatView`）

#### 3.2.1 桌面三栏布局线框（纯净对话流，与单项目总控同源视觉语言）

```text
┌───────────┬──────────────────────────────────────────┬───────────────────────┐
│ 252px     │ 688px (右侧栏关闭时为 1108px)              │ 420px (按需展开)       │
│ 左侧栏    │ 工作室通用 > 通用调度      [大纲] [⌘.]   │ GameStudio · 执行     │
├───────────┼──────────────────────────────────────────┼───────────────────────┤
│ 工作室通用 │                                          │ [报告] [协作] [执行]   │
│  项目总览 │                        ┌───────────────┐ │ ───────────────────── │
│ ▸通用调度 │                        │ @Match3 加连击 │ │ 跨项目关联工单 (2)     │
│  待我拍板 │                        │ 音效；@GameSt… │ │ ● GameStudio · QA回归 │
│  通用能力 │                        │ 跑一次QA回归   │ │   执行工具: vitest    │
│ ───────── │                        └───────────────┘ │ ● Match3 · 连击音效    │
│ 我的游戏  │                                          │   等待确认音量基准     │
│ ▾GameStu… │  ✦ 通用调度                              │                       │
│ ▸Match3   │  已分别向 2 个项目派发独立工单：           │ ── 当前选中任务详情 ── │
│ ▸TowerDe… │                                          │ ...（完全复用单项目    │
│           │  ┌─ 跨项目调度进度 ────────────────────┐ │     检查栏能力）       │
│           │  │ ● Match3 · 连击音效反馈    待拍板 ▸ │ │                       │
│           │  │ ● GameStudio · QA全量回归  执行中 ▸ │ │                       │
│           │  │                      [查看协作轨迹] │ │                       │
│           │  └─────────────────────────────────────┘ │                       │
│           │                                          │                       │
│           │  ┌─────────────────────────────────────┐ │                       │
│           │  │ [@Match3 ×] 帮我检查所有项目阻塞…   │ │                       │
│           │  │                                     │ │                       │
│           │  │ [@] [🖼]                      [发送] │ │                       │
│           │  └─────────────────────────────────────┘ │                       │
│ ───────── │                                          │                       │
│ [额度范围]│                                          │                       │
│ [头像]    │                                          │                       │
└───────────┴──────────────────────────────────────────┴───────────────────────┘
```

#### 3.2.2 关键界面组件规范

1. **空白态（首次进入通用调度）**：
   - 复用 `.gs-starter-card` 2×2 创作启动卡范式，提供 4 个跨项目高频意图模板：
     - `汇总全部项目当前进度与卡点`
     - `同时为多个项目安排并行研发任务`
     - `开启一款新游戏项目并启动立项`
     - `排查跨项目阻塞并重启失败工单`
   - 底部附一行轻引导：`键入 @ 可显式指定一个或多个目标项目`。
2. **悬浮一体化输入舱（`.gs-composer`，严守极简原则）**：
   - **项目锚定芯片区（仅在选中项目时出现）**：支持在输入框键入 `@` 或点击左下角 `@` 图标呼出**项目轻量补全浮层**（支持拼音/名称/slug 模糊搜索、键盘上下选择、支持多选如 `[@Match3 ×] [@GameStudio ×]`），显式锁定本轮指令的目标项目 `targetProjectIds[]`，从源头消除跨项目指代歧义。
   - **底栏极简双锚点**：
     - 左侧仅保留 2 枚无边框纯图标按钮：`@`（指定目标项目）与 `image`（上传/粘贴参考截图）；**空闲态零技术文本**（不常驻 `总控 opencode2 · 默认模型`），仅在发送入队/总控规划中/异常超时时在输入舱外缘显示瞬态状态反馈；
     - 右侧仅保留 `发送` 主动作按钮（遵守设置中心的 `Enter` / `⌘+Enter` 快捷键偏好）。
3. **跨项目调度专用消息卡（全部采用 `.gs-editorial-card` 低饱和语言，杜绝盒中盒）**：
   - **跨项目进度胶囊（`kind: "progress_capsule"`）**：
     - 当一轮通用调度向 1..N 个项目派单后，生成单张聚合胶囊卡，每行代表 1 个目标项目的工单：`状态语义点` + `项目名轻标签` + `工单标题` + `实时状态/阶段` + `▸`（点击该行即在**右侧非遮挡停靠栏**打开该工单的详情/报告，不离开通用调度！）。
     - 胶囊右上角提供极轻跳转：仅单项目派单时提供 `进入 <项目名> ↗`；多项目批次时每行 Hover 展示 `进入项目 ↗`。
   - **项目消歧 / 业务拍板决策卡（`kind: "decision_card"`）**：
     - 复用 `DecisionCardReplyControls`（支持点选预设选项 + 自由文本补充 + 组合提交）。
     - 当通用调度无法确定目标项目时，选项区直接渲染候选项目卡片（含项目名 + 一句话当前主线），制作人点选后即刻触发派单。
     - 当下游某项目工单进入 `waiting_human` / `merge_blocked` 并回流至通用调度时，卡片左上角明确标识 `[项目名]` 徽标，且与「待我拍板」及单项目对话共享同一确认状态。
   - **跨项目交付汇总卡（`kind: "outcome_card"`）**：
     - 同批次派发的跨项目工单全部收敛（`merged / failed / stopped`）后自动合成，按项目逐条列出最终结论、交付物摘要，并提供两个区分清晰的动作：
       - `查看报告`（打开右侧停靠栏，留在当前对话）；
       - `进入项目 ↗`（外箭头语法明确预告将切入该项目的独立视角）。
4. **会话大纲（`ChatOutlineNav`）互斥规范 `[target]`**：
   - 严格采纳 `docs/design/product-ux-review-v2.md` 规范：会话大纲**默认折叠收起**（通过顶栏右侧极轻图标按需呼出），**且与右侧停靠检查栏强制互斥**（打开右侧检查栏时自动收起大纲，绝不出现四栏挤压崩坏）。

---

### 3.3 右侧非遮挡停靠检查栏（`ExecutionInspectorDrawer`）全局上下文适配

保持既有的 `340..680px`（默认 `420px`）流内并排停靠几何与「报告 / 协作 / 执行」3 分段页签，扩展两种全局模式下的行为 `[target]`：

1. **单任务跨项目聚焦态**（在「项目总览」或「通用调度」点击具体任务/胶囊芯片时触发）：
   - `ExecutionDrawerState` 显式携带 `selectedProjectId`（目标任务所属项目）与 `selectedJobId`；
   - 抽屉顶部增加一行极薄项目上下文头：`● <项目名>` + 右侧 `进入项目 ↗`（直达该项目 `任务看板` 或 `总控对话`，并记录返回栈）；
   - 抽屉内部 `报告 / 协作 / 执行` 100% 复用现有单项目检查栏渲染组件（`InspectorTaskReportBody`、`ExecutionTraceNetworkView`、`WorkerLiveChatPanel`），零功能重复造轮子。
2. **全局执行队列态**（处于全局视图、未聚焦单任务时，主动点击顶栏右侧检查栏开关 `⌘.`）：
   - 默认定位至 `执行` Tab，展示**全工作室正在运行与排队中的 Worker 实时队列**（按项目微分组或带项目轻标签，最新/最活跃在前）；
   - 点击队列中任意任务卡片，平滑切入上述「单任务跨项目聚焦态」查看实时对话流、报告与协作轨迹，左上角带 `← 全部执行中` 返回队列列表。

---

## 4. 核心交互流程与状态联动

### 4.1 五条核心用户旅程

#### 旅程 A：制作人打开工作台 → 巡检全局 → 轻查详情 → 下钻单项目 → 一键返回
1. 制作人启动 GameStudio（或点击左侧「工作室通用 → 项目总览」），首屏顶部「项目态势网格」按紧迫度呈现所有项目，下方「通用任务看板」默认按项目展开当前活跃与今日完成任务。
2. 制作人点击 `Match3` 项目卡主体 → 下方看板即时筛选为仅展示 `Match3` 任务（不跳页、不刷屏）；点击其中一条正在运行的任务 → **右侧停靠栏并排推开**，实时查看该 Worker 的执行日志与工具调用，主画布仍停留在项目总览。
3. 制作人想深度翻阅 `Match3` 的五维结构化报告或批量清理历史受阻任务 → 点击项目卡或右侧栏顶部 `进入项目 ↗` / `完整报告 ↗` → 主画布平滑切至 `Match3` 单项目视角，顶栏出现 `← 返回 项目总览`。
4. 处理完毕点击 `← 返回 项目总览` → 回到原全局总览位置与筛选态。

#### 旅程 B：在「通用调度」中一次调度多个项目
1. 制作人进入「通用调度」，键入 `@` 选择 `Match3` 与 `GameStudio`（或在自然语言中直接提及项目名），发送：*「给 Match3 加一下连击音效，同时让 GameStudio 跑一遍 UI 视觉回归测试」*。
2. 后端 `SchedulingOrchestrator` 唤醒全局总控热会话（仅传入权限内项目摘要与显式锚定的 `targetProjectIds`）。
3. 全局总控调用一次 `global_coord_route`（附带 `replyText` 一步回复），在 `decisions[]` 中同时提交两条 `accept`：
   - Decision 1：`projectId = proj-match3`，`taskType = art_audio`，`mandate` 仅复述制作人诉求、Match3 硬约束与「方案由 Worker 自主设计」授权；
   - Decision 2：`projectId = proj-gamestudio`，`taskType = qa_verify`，`mandate` 复述回归测试诉求与验收标准。
4. `SchedulingEngine` 在单事务内分别向 `Match3` 与 `GameStudio` 写入标准 `scheduling_tickets`（标注 `origin_scope = 'studio_global'` 与 `origin_global_message_id`），并同步：
   - 在 `studio_dispatch_messages` 创建 1 条「跨项目进度胶囊」绑定这两张工单；
   - 在 `Match3` 与 `GameStudio` 各自的 `dispatch_messages` 各写入 1 条极轻溯源胶囊（`来自工作室通用调度`）；
   - 入队 `launch_assignment` 交由全局 `WorkerSlots` 并行调度，各项目独立维护各自的 Worktree 与 `MergeQueueService`。
5. 制作人在「通用调度」实时看到两张工单的状态跃迁；切入 `Match3` 单项目「任务看板」或「总控对话」时，同一张工单无缝可见，状态完全一致。

#### 旅程 C：模糊目标指令的项目消歧保护
1. 制作人在「通用调度」发送未指定项目的指令：*「把登录页的超时提示修一下」*（未用 `@` 锚定，且工作室内 `GameStudio` 与 `AdminPortal` 均可能涉及登录页）。
2. 全局总控遵守**零盲猜红线**：调用 `global_coord_ask_user` 创建「目标项目确认卡」，选项自动列出候选项目（附当前活跃状态），不直接派单。
3. 制作人点击选项 `GameStudio` → 前端调用 `POST /api/dispatch/global/decisions/:messageId/resolve` → 全局总控收到确认后的明确目标项目，立即调用 `global_coord_route(accept, projectId=proj-gamestudio)` 派单。

#### 旅程 D：全局与单项目双向拍板幂等同步
1. 旅程 B 中 `Match3` 的工单遇到合入冲突（`merge_blocked`）或调用 `worker_report(state='blocked', humanAction=...)` 进入 `waiting_human`。
2. 服务端生成关联该 `ticketId` 的决策卡，并广播 `dispatch.updated(projectId=proj-match3)` + `studio_dispatch.updated(affectedProjectIds=['proj-match3'])`。
3. 此时该确认卡同时在 **「待我拍板」**、**「通用调度」**（因该单 `origin_scope='studio_global'`）以及 **「Match3 总控对话」** 三处展示，但共享同一底层决策 ID / `ticketId` 锁。
4. 制作人在任意一处点击「确认合入」或提交回复 → 后端在 SQLite 事务内原子将所有关联展示位的决策卡统一置为 `status='resolved'`，立即通过 WS 广播同步刷新三处 UI，彻底杜绝重复弹卡或二次提交冲突。

#### 旅程 E：跨项目状态查询与极速确定性路径（`<1ms` Fast Path）
1. 制作人在「通用调度」发送 `/status`、`/stop tkt-xxxx`、`/retry tkt-xxxx` 或回复当前唯一待答决策卡。
2. 后端 `tryDeterministicGlobalFastRoute` 在 `<1ms` 内直接校验权限、查表聚合或操控目标工单并落盘回复，**零 LLM 调用、零 Token 消耗**。

### 4.2 全局调度会话与单项目线程的状态联动契约

```mermaid
stateDiagram-v2
    [*] --> Idle: 无活跃跨项目批次
    Idle --> Planning: 制作人发送全局消息 (route_global_turn)
    Planning --> NeedsYou: global_coord_ask_user (项目消歧/业务澄清)
    Planning --> Working: global_coord_route 派发 1..N 个项目工单
    Planning --> Idle: 纯状态查询 (global_coord_reply) / Fast Path 完成
    Planning --> Error: 不可恢复故障 / 断网超限
    NeedsYou --> Planning: 制作人拍板确认卡
    Working --> NeedsYou: 关联项目工单进入 waiting_human / merge_blocked
    Working --> NewOutcome: 同批次关联工单全部收敛 (merged/failed/stopped)
    NewOutcome --> Idle: 制作人查看或发起新轮次
    Error --> Planning: 制作人点击「立即重试」或自动网络恢复
```

**严守不重复刷屏规则**：
- 从**单项目总控对话**直接发起的工单，其全生命周期状态**仅同步至「项目总览 / 通用任务看板」与「待我拍板」**，**绝不向「通用调度」对话流主动插入噪声消息**；
- 从**通用调度**发起的工单，在「通用调度」中通过单一可更新的 `progress_capsule` 跟踪状态，避免每步进度都吐出一条新气泡；
- 当制作人在单项目内通过 `任务看板` 归档/删除某张由通用调度派发的工单时，通用调度胶囊中的该条子项同步显示「已归档/已清理」，不再误挂全局 `working` 或 `error` 状态。

---

## 5. 前后端与调度体系整体技术架构

### 5.1 总体架构分层图

```mermaid
flowchart TB
    subgraph Client["前端三栏工作台 (apps/web · React 19 + Tailwind 4 + --gs-*)"]
        Sidebar["AppShell 左侧 252px<br/>工作室通用(4项) + 我的游戏折叠树"]
        GlobalBoard["StudioGlobalBoardView<br/>项目态势网格 + 通用任务看板"]
        GlobalChat["StudioGlobalDispatcherChatView<br/>跨项目对话 + @项目锚定 + 进度胶囊"]
        ProjectViews["单项目 6 视图（零改动主结构）<br/>对话/看板/报告/Wiki/能力/预览"]
        Inspector["ExecutionInspectorDrawer (340..680px)<br/>支持 selectedProjectId 跨项目聚焦 & 全局队列态"]
        Store["StudioProvider (store.tsx)<br/>WS 事件驱动 150ms 防抖刷新 + 统一返回栈"]
    end

    subgraph Protocol["共享协议层 (@gamestudio/protocol)"]
        GlobalSchema["studio-global-dispatch.ts<br/>Zod Schema (Board / GlobalMsg / GlobalRoute)"]
        Boundary["coordinator-boundary.ts<br/>auditCoordinatorBoundary (覆盖全局6通道)"]
        WsProto["ws-protocol.ts<br/>增量事件 studio_dispatch.updated"]
    end

    subgraph Server["控制面服务端 (apps/server · Fastify 5 + better-sqlite3)"]
        Routes["dispatch.routes.ts<br/>/api/dispatch/global* + RBAC 鉴权"]
        BoardAgg["GlobalBoardService / DispatcherService<br/>单次聚合查询 (防 N+1) + RBAC 过滤"]
        Orch["SchedulingOrchestrator<br/>tryDeterministicGlobalFastRoute + route_global_turn"]
        McpGw["SchedulingMcpGateway<br/>role=global_coordinator (7 工具 + 权限隔离 + 边界拦截)"]
        Driver["AcpRuntimeDriver<br/>全局热会话 __studio_global__ (8轮轮转 + 沙箱)"]
        Engine["SchedulingEngine (唯一事实源)<br/>跨项目派单直写目标项目 scheduling_tickets"]
        Slots["全局 WorkerSlots (3槽 + 1人机高优槽)<br/>+ 项目级独立 WorktreeManager & MergeQueueService"]
    end

    subgraph DB["SQLite 持久化 (迁移 020_studio_global_dispatch.sql)"]
        GlobalTables["studio_dispatch_threads<br/>studio_dispatch_messages<br/>studio_dispatch_attachments"]
        TicketTable["scheduling_tickets<br/>+ origin_scope / origin_global_message_id / global_capsule_message_id"]
        ProjectTables["project_dispatch_threads / dispatch_messages / orca_worker_jobs / task_reports"]
    end

    GlobalBoard & GlobalChat & ProjectViews & Inspector <--> Store
    Store <--> Routes
    Routes --> BoardAgg & Orch
    Orch --> McpGw & Driver & Engine
    McpGw --> Boundary
    McpGw --> Engine
    Engine --> Slots
    Orch & BoardAgg & Engine <--> DB
```

### 5.2 数据库 Schema 演进（迁移 `020_studio_global_dispatch.sql`，100% 向后兼容）

> **架构选型依据（基于代码库实证）**：现有 `dispatch_messages` 表定义 `project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE`（`004_orca_dispatcher.sql:35`）。若往 `projects` 表塞入伪项目记录（如 `__studio__`），将大面积污染项目列表、权限校验、项目计数与三账本扫描。因此采用**独立同构全局表 + 工单轻量溯源列**的零污染设计 `[target]`。

1. **新增工作室全局调度会话三表**：
   - `studio_dispatch_threads`：单行主记录（`id TEXT PRIMARY KEY DEFAULT 'global' CHECK (id = 'global')`），字段：`dispatcher_agent`、`dispatcher_model`、`status`（`idle | planning | working | needs_you | new_outcome | error`）、`active_goal`、`latest_digest`、`last_error`、`created_at`、`updated_at`。
   - `studio_dispatch_messages`：与 `dispatch_messages` 字段同构，增加 `target_project_ids_json TEXT NOT NULL DEFAULT '[]'`、`linked_project_message_id TEXT`（用于决策卡双向幂等关联）、`author_user_id TEXT`（用于多用户审计与权限追溯）；建索引 `(created_at ASC)` 与 `WHERE status = 'pending_decision'`。
   - `studio_dispatch_attachments`：全局对话上传的图片附件表（与 `015_dispatch_attachments.sql` 同构，存储于 `<STUDIO_DATA_DIR>/attachments/global/`，派单时可将附件引用传递至对应目标项目 Worker 上下文）。
2. **扩展既有 `scheduling_tickets`（全部带默认值或可空，零破坏老数据）**：
   - `ALTER TABLE scheduling_tickets ADD COLUMN origin_scope TEXT NOT NULL DEFAULT 'project' CHECK (origin_scope IN ('project', 'studio_global'));`
   - `ALTER TABLE scheduling_tickets ADD COLUMN origin_global_message_id TEXT;`
   - `ALTER TABLE scheduling_tickets ADD COLUMN global_capsule_message_id TEXT;`
   - 建复合索引：`idx_scheduling_tickets_global_origin ON scheduling_tickets(origin_scope, origin_global_message_id) WHERE origin_scope = 'studio_global'`。
3. **迁移唯一性门禁**：严格按 `001..019` 顺序递进为 `020_studio_global_dispatch.sql`，确保 `node scripts/check-migrations.mjs` 与 `.gamestudio/gate.json` 全绿。

### 5.3 跨项目总控调度引擎（Global Superintend）设计

1. **热会话池与沙箱隔离（`AcpRuntimeDriver`）**：
   - 在 `AcpRuntimeDriver` 内存 `warmCoordinators` Map 中使用保留键 `STUDIO_GLOBAL_COORD_KEY = "__studio_global__"`，沙箱工作目录落盘于 `<STUDIO_DATA_DIR>/coordinators/__studio_global__`；
   - 完整继承既有 `COORDINATOR_SANDBOX_POLICY`（禁读写源码/禁 Shell/禁 Web/禁 Subagent）、OpenCode `gs-coordinator` 隔离配置、`maxWarmCoordinatorTurns = 8` 自动轮转、`idleTimeoutMs = 180_000` 活跃续期保护与 `RecoveryTracker` 断网自愈。
2. **Scoped MCP 角色与 7 个跨项目工具（`SchedulingMcpGateway`）**：
   - 扩展 `SessionRole` 新增 `"global_coordinator"`；在 `ScopedMcpTokenRecord` 中记录 `allowedProjectIds: Set<string> | null`（由发起本次请求的用户 RBAC 权限快照注入），**在 MCP 工具执行层强制拦截任何越权 `projectId`**。
   - 暴露的 7 个跨项目工具及其边界约束：

| MCP 工具名 | 权限性质 | 核心入参与能力 | 边界与安全校验 |
| :--- | :--- | :--- | :--- |
| `global_coord_list_projects` | 只读 | 返回权限内项目列表（`projectId / name / slug / engineType / status / activeWorkersCount / pendingDecisionCount / activeGoal / latestDigest`） | 强校验 `allowedProjectIds` |
| `global_coord_list_tickets` | 只读 | 可选 `projectId`、`status`；默认返回活跃工单 + 每项目最近 3 条已完成标题索引 | 自动截断防 Token 爆炸 |
| `global_coord_get_project_digest` | 只读 | `projectId`；按需读取该项目 `CONSTRAINTS.md` 与 `STATE_DIGEST.md` 摘要 | 仅读账本，绝不读源码；冷启动按需拉取省 Token |
| `global_coord_route` | 写调度 | `decisions[]`（每项含 `kind: accept/attach/stop/ignore` + **必填 `projectId`** + `triggerId` + 既有字段）+ 可选 `replyText` | 逐条校验 `allowedProjectIds`、项目存在性、`auditCoordinatorBoundary`（支持制作人原话豁免） |
| `global_coord_note` | 写备注 | `projectId`, `ticketId`, `text` | 校验归属一致 + `auditCoordinatorBoundary` |
| `global_coord_ask_user` | 写确认卡 | `question`, `options[]`, 可选 `kind: 'project_disambiguation' | 'clarification'` | 校验 `auditCoordinatorBoundary`（禁替 Worker 拟技术选项） |
| `global_coord_reply` | 写回复 | `text` | 校验 `auditCoordinatorBoundary` |

3. **内容级角色边界六通道全覆盖（`@gamestudio/protocol`）**：
   - 在 `packages/protocol/src/coordinator-boundary.ts` 中，`global_coord_reply` / `global_coord_route(accept/attach)` / `global_coord_ask_user` / `global_coord_note` / `global_coord_raw_fallback` 全部复用 `auditCoordinatorBoundary` 与 `COORDINATOR_ROLE_BOUNDARY_RULES`；违规即时返回 JSON-RPC `-32003` (`COORDINATOR_BOUNDARY_VIOLATION`) 促其同轮自纠，原始文本兜底拦截转记 `role='system'` 审计记录。
4. **Prompt 增量组装与上下文体积控制**：
   - **冷启动 / 轮转首轮**：注入 `COORDINATOR_ROLE_BOUNDARY_RULES`、全局调度准则、权限内项目**极简清单**（单行每项：`projectId | name | engine | status | activeCount`）以及用户显式 `@` 锚定项目的活动工单摘要；**不把所有项目的 `CONSTRAINTS.md` 全量拼进首轮 Prompt**，需要派单到某项目前由总控调用 `global_coord_get_project_digest` 或由系统针对 `@` 锚定项目按需预注入，确保即使工作室有 20+ 项目也保持极速路由与低 Token 消耗。
   - **热会话增量轮次**：仅注入本轮用户消息、`targetProjectIds` 与发生变化的活动工单增量索引。
5. **并发安全与防竞态（全局总控 ↔ 单项目总控）**：
   - `EffectsQueue` 新增 `kind = "route_global_turn"`（`effect_key = "global"`），与各单项目的 `route_turn`（`effect_key = projectId`）异步并行、互不阻塞；
   - 全局总控派出的工单与单项目总控派出的工单**汇聚到同一个 `SchedulingEngine`（SQLite 事务串行化）与同一个 `WorkerSlots` 槽位池**；
   - `WorktreeManager`、`serialSharedLeases` 与 `MergeQueueService` 保持**按项目独立隔离**，项目 A 合并或串行写永不阻塞项目 B；
   - 单一投影出口 `SchedulingOrchestrator.projectTicketState(projectId, ticketId)` 扩展一步：当 `ticket.originScope === "studio_global"` 且存在 `ticket.globalCapsuleMessageId` 时，在同一次投影中同步刷新 `studio_dispatch_messages` 的跨项目进度胶囊并广播 `studio_dispatch.updated`，天然消除状态漂移。

### 5.4 HTTP API、WebSocket 与协议兼容性契约

#### 5.4.1 新增与兼容增强的 HTTP API（`apps/server/src/http/routes/dispatch.routes.ts`）

所有新增路由均受 `requireUserSession` 与用户 RBAC 权限守卫保护，入参与响应均通过 `@gamestudio/protocol` Zod Schema 强校验：

| 方法与路径 | 用途 | 权限与 RBAC 隔离 | 兼容性说明 |
| :--- | :--- | :--- | :--- |
| `GET /api/dispatch/global/board` | **全局项目总览与通用任务看板聚合接口**（Query：`projectId?`, `status?`, `q?`, `includeRecentDone?`, `limit?`） | 按 `getAccessibleProjectIds(user)` 过滤项目与任务 | 新增端点，单次 SQL 聚合消除前端 N+1 请求 |
| `GET /api/dispatch/global` | 获取全局总控线程状态、最新分页消息（`messageLimit`）、用户消息大纲、关联活跃工单摘要 | 需登录；按可见项目过滤胶囊内关联工单 | 新增端点，复用 `DispatchMessagePagination` |
| `GET /api/dispatch/global/messages` | 全局会话双向游标分页（`beforeCursor / afterCursor / aroundMessageId`） | 需登录 | 新增端点，复用 `DispatchMessagesPage` |
| `POST /api/dispatch/global/messages` | 向通用调度发送指令（Body：`{ text, targetProjectIds?, attachmentIds? }`） | 需具备对 `targetProjectIds` 的 `discuss` 权限 | 新增端点，支持 `<1ms` Fast Path |
| `POST /api/dispatch/global/attachments` | 上传全局调度图片附件 | 需登录 | 新增端点，复用 `DISPATCH_IMAGE_MAX_BYTES` |
| `GET /api/dispatch/global/attachments/:id` | 读取全局调度图片附件（支持 `?sessionToken=` 兼容） | 需登录 | 新增端点，保持 `nosniff` + CSP 沙箱头 |
| `POST /api/dispatch/global/decisions/:messageId/resolve` | 解决通用调度确认卡（支持选项/自由文本组合） | 校验目标项目权限 | 新增端点；如绑定单项目工单则原子双端收敛 |
| `GET /api/dispatch/overview` | 既有全局概览接口 | 保持不变 | **100% 向后兼容**：仅向 `DispatchProjectOverviewItem` 可选追加 `runningCount? / queuedCount? / attentionCount? / doneTodayCount?` |

#### 5.4.2 WebSocket 实时事件契约（`packages/protocol/src/ws-protocol.ts`）

在 `ServerToWebEventSchema` 增量追加一条事件，不破坏既有事件结构：
```ts
z.object({
  type: z.literal("studio_dispatch.updated"),
  scope: z.literal("global"),
  affectedProjectIds: z.array(z.string().min(1)).optional(),
  ts: z.number().int(),
})
```
前端 `StudioProvider`（`apps/web/src/lib/store.tsx`）监听规则：
- 收到 `studio_dispatch.updated` → 150ms 节流刷新 `globalDispatchVersion` 与 `globalBoardVersion`（并同步刷新 `dispatchOverview`）；
- 收到任意项目的 `dispatch.updated` 或 `task.updated` → 仅当用户当前正停留在 `global_board` 视图（或全局队列抽屉开启）时，按 150ms 节流增量刷新 `globalBoardVersion`，避免空闲时产生无谓网络请求；
- 收到 `worker.stream` → 若右侧检查栏正聚焦对应 `ticketId`，直接零延迟流式推送至 `WorkerLiveChatPanel`。

### 5.5 前端状态架构演进（最小侵入既有 `store.tsx`）

1. **`StudioTab` 枚举扩展**（`apps/web/src/lib/store.tsx`）：
   - 新增 `"global_board"`（项目总览）与 `"global_chat"`（通用调度），保持 `"chat"`（单项目工作区）、`"triage"`、`"capabilities"`、`"settings"` 及专业模式各 Tab 完全不变。
2. **`ExecutionDrawerState` 扩展**（`apps/web/src/lib/execution-drawer-state.ts`）：
   - 增加可选字段 `selectedProjectId: string | null` 与 `scope: "project" | "global_queue"`；
   - 保持铁律不变：**抽屉可见性仍唯一由 `open` 控制，单次点击折叠必彻底关闭**。
3. **跨视图草稿与筛选隔离**：
   - `StudioGlobalDispatcherChatView` 独立持久化草稿与已选 `@项目` 列表，绝不与单项目 `draftByProject` 串台；
   - `StudioGlobalBoardView` 的视图模式（`by_project | kanban`）持久化至 `localStorage`（`gamestudio_global_board_mode`），当前临时筛选（选中项目、搜索词）保持内存态，返回栈可精准恢复。
4. **复用现有核心积木（最大化代码一致性）**：
   - 会话分页与滚动锚定：`apps/web/src/lib/chat-pagination.ts`、`chat-spacing.ts`、`ChatOutlineNav.tsx`
   - 决策卡交互：`DecisionCardReplyControls.tsx`
   - 轮次发送反馈：`TurnExecutionStatusCard.tsx`、`dispatch-turn-status.ts`
   - 看板时间与过期识别：`@gamestudio/protocol`（`evaluateWorkerJobStaleness`、`formatRelativeTimeZh`）
   - 导航历史回溯：`apps/web/src/lib/navigation-history.ts`

---

## 6. 分阶段落地拆单建议与验证门禁

本规范可按 **3 个高内聚、低耦合里程碑**直接拆单落地，每个里程碑均可独立交付并通过全量自动化回归与 Playwright 实机验证：

| 里程碑 | 建议拆单范围 | 核心交付物与模块边界 | 验收门禁（TDD + 实机） |
| :--- | :--- | :--- | :--- |
| **Milestone 1**<br>全局项目总览 & 通用任务看板 | 1. 协议与后端聚合接口<br>2. 前端「项目总览」与右侧栏跨项目适配 | - `packages/protocol/src/studio-global-dispatch.ts`（Board Schema）<br>- `GET /api/dispatch/global/board` + RBAC 单测<br>- `AppShell.tsx` 左侧新增 `项目总览`、`StudioGlobalBoardView.tsx`<br>- `execution-drawer-state.ts` + `ExecutionInspectorDrawer.tsx` 全局聚焦与全局队列态<br>- 移动端 `MobileProjectSheet` + `mobile-navigation.ts` 适配 | - Protocol / Server / Web Vitest TDD 全绿<br>- `1360×860`、`1080×800`、`390×844` Light/Dark + 6 调色板零水平溢出<br>- 右栏打开严格并排零遮挡（`mainRight === drawerLeft`）、0 console errors |
| **Milestone 2**<br>通用调度者后端引擎与协议闭环 | 1. SQLite 迁移 `020`<br>2. 全局总控热会话 + 7 个 MCP 工具 + 边界强校验 | - `020_studio_global_dispatch.sql`（过 `check-migrations.mjs`）<br>- `AcpRuntimeDriver` `__studio_global__` 热会话<br>- `SchedulingMcpGateway` `global_coordinator` 7 工具 + `auditCoordinatorBoundary` 六通道测试<br>- `SchedulingOrchestrator` `route_global_turn` + `tryDeterministicGlobalFastRoute` + 双向胶囊/决策卡幂等同步<br>- `/api/dispatch/global*` + WS `studio_dispatch.updated` | - 新增 `global-dispatcher.test.ts` 覆盖：跨多项目并行派单、项目消歧确认、越界方案拦截、RBAC 项目隔离、双向决策卡幂等收敛、单项目归档同步 |
| **Milestone 3**<br>通用调度者前端交互与全链路联动 | 1. 前端「通用调度」对话工作台<br>2. 全局 ↔ 单项目双向跳板与 E2E | - `AppShell.tsx` 左侧新增 `通用调度`<br>- `StudioGlobalDispatcherChatView.tsx`（`@项目` 补全芯片、图片上传、跨项目进度胶囊、决策卡、交付汇总卡、大纲与右栏互斥）<br>- 跨视图返回栈打通与全链路 E2E | - 全仓 `npm run build && npm run typecheck && node scripts/check-migrations.mjs && npm test` 全绿<br>- `npm run verify:ui-real` + Playwright 实机双主题多视口留证至 `artifacts/` |

---

## 7. 待制作人拍板的关键产品取舍决策清单（Decision Register）

以下 **6 项** 属于关键产品体验取舍；每项均已给出推荐默认方案（`[assumption]`），评审时制作人可逐项确认或调整，若无异议可直接按推荐项拆单落地：

| 编号 | 决策主题 | 备选方案对比 | 推荐默认项（`[assumption]`） | 影响范围 |
| :--- | :--- | :--- | :--- | :--- |
| **D1** | **左侧「工作室通用」入口形态** | **A（双独立纯净入口）**：`项目总览` 与 `通用调度` 分列 2 项，各自占满纯净主画布。<br>**B（单入口合一）**：仅增 1 项「工作室总控」，对话上方内嵌可折叠项目态势条。 | **推荐 A**：严格遵守「会话上方不堆叠冗余面板」硬约束，兼顾全局看板高密度信息视野与 Codex 级纯净对话沉浸感。 | `AppShell.tsx` 导航与主视图结构 |
| **D2** | **打开工作台的默认落点** | **A（记忆上次 + 首次默认全局总览）**：记住用户上次关闭前的视图；首次打开（无缓存）默认进入 `项目总览`。<br>**B（每次固定打开项目总览）**：每次重启都强制落回 `项目总览`。<br>**C（保持默认进最近单项目对话）**。 | **推荐 A**：既满足“一进门先看全局”的新手与日常巡检诉求，又尊重制作人连续在单项目深度工作的习惯。 | `store.tsx` 初始化路由策略 |
| **D3** | **通用调度派单在单项目对话流中的镜像粒度** | **A（轻量溯源胶囊）**：目标项目对话流仅写入 1 条紧凑工单进度胶囊并标注 `来自工作室通用调度`，不抄送聊天全文。<br>**B（完全静默）**：只在单项目「任务看板 / 任务报告」可见，单项目对话流零痕迹。<br>**C（全文双写同步）**。 | **推荐 A**：避免单项目对话出现“凭空多出后台任务”的困惑，同时严守「无重复信息堆砌」原则（彻底否决 C）。 | `SchedulingOrchestrator` 投影策略 |
| **D4** | **通用调度遇到未指明项目的模糊指令策略** | **A（强制消歧确认卡）**：无法从语义或 `@项目` 100% 确定目标项目时，必弹候选项目确认卡。<br>**B（自动默认路由至最近活跃项目）**。 | **推荐 A**：多项目环境下改错代码仓库代价极高，一步点选消歧兼顾效率与零误改安全。 | 全局总控提示词与 `global_coord_ask_user` |
| **D5** | **跨多仓库源码对比 / 联合改造的任务边界** | **A（按项目拆独立工单协同 + 只读元数据汇总）**：通用调度可直接做跨项目状态汇总；涉及多仓修改时拆为各项目标准隔离工单协同，不开放单 Worker 跨仓写权限。<br>**B（开放跨多仓挂载的超级 Worker）**。 | **推荐 A**：100% 复用既有项目级 Worktree、Gate 门禁与三级合入漏斗，零跨仓越权污染风险；若未来有强需求再单列 Phase 2 只读多仓分析工单。 | `SchedulingEngine` & `WorktreeManager` 安全边界 |
| **D6** | **移动端 5-Tab 在全局域下的导航映射** | **A（顶栏工作域切换 + 5-Tab 自适应映射）**：顶栏切换「工作室全局 / 单项目」，全局域下底部 5-Tab 对应 `对话(通用调度) / 看板(项目总览) / Wiki(通用能力库) / 拍板 / 设置`。<br>**B（仅从顶部项目抽屉快捷入口进全局视图，底部 5-Tab 始终锁死单项目）**。 | **推荐 A**：不破坏 5-Tab 黄金拇指布局，使移动端也能无摩擦地在「项目总览」与「通用调度」间单手切换。 | `mobile-navigation.ts`、`MobileAppHeader`、`MobileProjectSheet` |
