---
status: draft
version: 2.0
date: 2026-12-25
branch: fujisheng/audit-multica-adaptation
base_commit: 4417594
prev_revision: 9e46359
scope: audit-and-ui-blueprint-only
reference_repo: multica-ai/multica
---

# GameStudio 功能逻辑梳理 × Multica 真实 UI 体系适配蓝图

> **v2.0 迭代说明**：基于制作人对 v1 预览（`9e46359`）的反馈（「项目都排在这儿不太好，应该有一个地方可以选具体的项目」），本版将左侧栏重构为 **顶部 Project Switcher 切换器 + 单项目扁平清爽侧栏 + 收件箱全局/当前项目筛选 + 移动端 Bottom-Sheet 项目切换器**，消除多项目堆叠树与多层缩进噪音，继续保持 **0 核心功能删减**。

> **定位与边界**：本文档仅做架构与功能逻辑盘点、`multica-ai/multica` 源码级设计系统提取、以及 **0 功能丢失** 的 UI 适配设计方案。当前隔离分支不修改 `apps/`、`packages/`、`scripts/` 下任何产品代码，也不触碰现网 `:3900` 与桌面安装包。

---

## 1. 背景与三方综合目标

制作人在审阅此前 3×3 演示稿后明确指出核心原则：
1. **不能为了追求界面简洁而砍掉核心功能**：任务看板（总揽全局，含概览/看板/列表/甘特/依赖）、任务报告（列表 + 八类结构化正文 + 划词批注 + Diff）、Wiki/GDD、游戏实时预览、主管/群聊/专题会话、机器人与团队、全局总览、模型能力矩阵（v3.1）全部保留为一等入口。
2. **保留上一版被肯定的「更简单」长处**：
   - **导航更简单**：单侧栏取消 `56px` 冗余单字 `ProjectRail`、取消 `50/50`「看板 | 沟通」割裂硬切、取消冷启动强弹 `382px` 右栏与 `40px` 冗余 `UtilityRail`、收敛散落 9 处的重复亮灯信号。
   - **收件箱更简单**：采用 Turn-Based 四段收件箱（`轮到你 / 推进中 / 新交付 / 稍后`）+ 1 键拍板与 2.5s 撤销，收口为全站唯一核心数字角标。
   - **默认视野更安静**：子 Bot 列表默认在项目树下折叠收起（不强迫日常微操，1 击展开查看实况与档案）；主管对话取消约 52% 高度的巨型静态顶卡，改为 1 行可折叠进度条 + 自然内联的决策/成果卡。
   - **按需右栏更克制**：任务详情、报告链接、代码 Diff、游戏实时预览严格按需在右侧滑出，冷启动默认关闭；设置项分层清晰、低频运维项折叠归口。
3. **严格对齐 `multica-ai/multica` 真实设计体系与壳体**：采用 GitHub 实查的 `V1Sidebar + AppShellCard` 壳体、精确 OKLCH 色彩令牌、10 级语义字号阶梯、Retina `0.5px` 细线（`ring-hairline`）与克制的 CJK 排版细节，绝不自造花哨皮肤或卡通插画。

---

## 2. GameStudio 完整架构与功能逻辑梳理（实查源码）

### 2.1 核心入口与对象关系图

基于 `apps/web/src/App.tsx`、`apps/web/src/lib/store.tsx`、`apps/web/src/lib/v3/workspace-state.ts`、`apps/web/src/lib/v3/workspace-context.tsx` 与 `apps/server/src/http/routes/*`（19 个路由模块）梳理出的真实领域对象关系：

```mermaid
flowchart TD
    Studio["工作室 / Workspace (Auth · RBAC · 19 HTTP Routes · WS)"]
    Studio --> GlobalOverview["全局总览 (all / attention / running / needs_you)"]
    Studio --> GlobalTools["工作室工具 (全局调度 / 方案讨论室 / 工作流 / 创作工作室)"]
    Studio --> Settings["设置中心 (4 组 12 分类 + v3.1 模型能力矩阵)"]
    Studio --> Inbox["统一待拍板 / 收件箱 (7 类 NeedsYou 来源归并去重)"]
    Studio --> Projects["项目集合 (Projects · 置顶 / 引擎 / 状态)"]

    Projects --> Board["任务看板 (Work Items + Jobs + DAG)"]
    Board --> BoardViews["5 视图: 概览 / 看板 / 列表 / 甘特 / 依赖"]
    Board --> TaskReports["任务报告 (8 类结构化 + 划词批注 + 一键转总控 + Diff)"]
    Projects --> Wiki["Wiki / GDD (6 分类 / 6 文档型 / 三账本 / 目录标准化)"]
    Projects --> Preview["游戏实时预览 (Web / Unity H.264 / Custom + 设备视口)"]
    Projects --> Comm["会话协作 (主管汇报 / 群聊频道 / 成员 1v1 多会话)"]
    Projects --> Team["机器人与团队 (成员 / 组织图 / 提议 / 轮次费用 / 自动化 / 外部渠道 / 项目能力)"]

    Board -.->|点击卡片/任务| RightDock["按需右栏 (18 种内置 Pane, 冷启动关闭)"]
    TaskReports -.->|报告/Diff/预览链接| RightDock
    Comm -.->|成员档案/简报/决策| RightDock
    Preview -.->|并排或全宽| RightDock
    Inbox -.->|7 来源统一路由| Board
    Inbox -.->|调度决策/提案| Comm
    Inbox -.->|门禁/报告验收| TaskReports
```

### 2.2 实查代码能力清点

| 维度 | 源码出处 | 实查数量与核心内容 |
| :--- | :--- | :--- |
| 根路由容器 | `apps/web/src/App.tsx` | `StudioProvider` → `WorkspaceV3Provider` → `StudioRoot` → `LoginView` / `AppShell` |
| 顶层 `StudioTab` | `apps/web/src/lib/store.tsx:269-286` | **17 个**：`chat`、`global_home`、`global_board`、`global_chat`、`triage`、`settings`、`dashboard`、`studio`、`discussions`、`inbox`、`board`、`chats`、`capabilities`、`member_templates`、`workflows`、`users`、`nodes` |
| 项目 `ProjectViewMode` | `apps/web/src/lib/store.tsx:288-297` | **9 个**：`overview`、`comm`、`chat`、`board`、`reports`、`knowledge`、`skills`、`preview`、`team` |
| 看板 `BoardView` | `apps/web/src/lib/v3/workspace-state.ts:10-15` | **5 个**：`overview`（概览与重点任务）、`kanban`（5 列：`planned` / `in_progress` / `needs_you` / `waiting_blocked` / `done`）、`list`、`gantt`、`dependency` |
| 会话 `CommSelection` | `apps/web/src/lib/v3/workspace-state.ts:17-20` | **3 类**：`supervisor`（主管汇报）、`group`（群聊频道）、`member`（成员 1v1 多会话） |
| 团队 `TeamSectionTab` | `apps/web/src/lib/v3/workspace-context.tsx:49-55` | **6 个**：`members`、`org_graph`、`proposals`、`costs`、`automations`、`channels` |
| 全局筛选 `GlobalOverviewFilter` | `apps/web/src/lib/v3/workspace-state.ts:28` | **4 档**：`all`、`attention`、`running`、`needs_you` |
| `NeedsYouSource` | `apps/web/src/lib/v3/needs-you.ts:1-8` | **7 来源**：`work_item`、`dispatch_decision`、`org_message`、`org_proposal`、`evolution`、`gate`、`blocker` |
| 任务报告模块 | `apps/web/src/components/ProjectTaskReportsView.tsx` | 4 类对象（`rollup` / `task` / `legacy_artifact` / `creative_plan`）、状态/来源/8 类分型筛选、`TaskReportTypedBody` + `TaskReportTypedEditor`、`ReportInlineAnnotationLayer` + `ReportAnnotationsPanel`（划词批注 + 一键转总控）、`TaskReportChangedFilesList` + `TaskReportFileDiffPanel`、引用到会话 |
| Wiki / 知识库模块 | `apps/web/src/components/ProjectKnowledgeBaseView.tsx` | 6 分类（`all/design/tech/art/qa/general`）、6 文档类型（`gdd/decision/architecture/design_system/baseline/reference`）、三账本（`CONSTRAINTS` / `REPO_MAP` / `STATE_DIGEST`）、划词批注、引用到会话、`ProjectStructureStandardizationPanel` |
| 游戏预览模块 | `apps/web/src/components/ProjectPreviewView.tsx` | 插件化 `WebGamePreviewPlugin`、`UnityGamePreviewPlugin`（H.264 / 原生表面）、`CustomGamePreviewPlugin`、设备视口配置（16:9 / 9:16 / 自定义）、全屏与右栏停靠双模式 |
| 右栏 `RightDock` Pane | `apps/web/src/components/right-dock/registerBuiltinPanes.tsx` | **18 种**：`connectors`、`game_preview`、`image_viewer`、`task_report`、`creative_plan`、`worker_session`、`trace`、`file_diff`、`capability_run`、`dag_task`、`work_item`、`member_profile`、`bot_turn_replay`、`global_queue`、`needs_you_queue`、`org_thread`、`project_overview`、`plugin` |
| 设置中心 | `apps/web/src/lib/settings-catalog.ts`、`StudioSettingsView.tsx`、`CapabilityMatrixPanel.tsx` | **4 组 12 分类**：偏好（通用、外观与字体［34 主题］、账户与安全）、智能体（CLI 与模型［含 v3.1 能力矩阵、`ModelPickerModal`、`DispatchTagSandboxBar`］、调度与自动化、额度与订阅）、连接（网络与中转［含 LAN QR 配对］、更新与分发、插件与扩展）、工作室（成员模板、工作室成员、外部渠道与桥接） |
| 服务端 HTTP 路由 | `apps/server/src/http/routes/*.routes.ts` | **19 模块**：`artifacts`、`auth`、`blueprints`、`catalog`、`discussions`、`dispatch`、`inbox`、`lan-discovery`、`onboarding`、`org`、`plugins`、`projects`、`relay`、`search`、`studio`、`tasks`、`updates`、`users`、`workflows` |

### 2.3 核心业务能力（KEEP 100%） vs 纯 UI 冗余与缺陷（CLEAN UP）

| 分类 | 具体项 | 处理策略 | 源码证据 |
| :--- | :--- | :--- | :--- |
| **核心业务（100% 保留）** | 任务看板 5 列 + 5 视图（概览/看板/列表/甘特/依赖）+ 批量清理/恢复 + 创建派单 | 保留为一等主入口，采用 Multica 280px 看板列与 36px 列表行 | `ProjectTaskKanbanBoard.tsx:206-248`、`ProjectBoardHome.tsx` |
| **核心业务（100% 保留）** | 任务报告（汇总/任务/遗留产物/探索方案、8 类结构化、划词批注、一键转总控、Diff） | 保留为一等主入口，左目录右正文，链接按需滑出右栏 | `ProjectTaskReportsView.tsx:104-143` |
| **核心业务（100% 保留）** | Wiki / GDD（6 分类、6 类型、三账本、划词批注、目录标准化） | 保留为一等主入口 | `ProjectKnowledgeBaseView.tsx:116-150` |
| **核心业务（100% 保留）** | 游戏实时预览（Web / Unity H.264 / Custom、设备视口、全屏） | 保留为一等入口，支持右栏并排或主区全宽 | `ProjectPreviewView.tsx:55-69` |
| **核心业务（100% 保留）** | 主管汇报 / 群聊 / 成员 1v1 多会话 / 全局调度 / 方案讨论室 | 保留，取消 50/50 割裂，直挂项目树下 | `CommSidebar.tsx`、`CommunicationHome.tsx` |
| **核心业务（100% 保留）** | 机器人与团队（成员/组织图/提议/轮次费用/自动化/外部渠道/项目能力） | 保留，侧栏默认折叠子 Bot，1 击展开查看实况与档案 | `ProjectTeamPanel.tsx:33-39` |
| **核心业务（100% 保留）** | 统一 7 来源待拍板 + 执行进度 + 交付通知 + 稍后提醒 | 收口为 Turn-Based 四段收件箱（唯一数字角标） | `needs-you.ts:1-8` |
| **核心业务（100% 保留）** | 18 种 RightDock 查看器、19 组服务端路由、4 组 12 分类设置 + v3.1 能力矩阵 | 100% 复用底层状态与 API，右栏严格按需打开 | `registerBuiltinPanes.tsx`、`CapabilityMatrixPanel.tsx` |
| **纯 UI 冗余（清理）** | 固定外框吞噬主区宽度（`1440px` 下 `32+56+268+382+40` 占用 **51%**，主画布仅剩 `~694px`） | 合并为单一 `V1Sidebar`（`244..280px` / 收起 `52px`）+ 按需右栏，常态主画布占比提升至 **~82%** | `AppShell.tsx:1390-1776`、`shell.css:3-10` |
| **纯 UI 缺陷（清理）** | 冷启动强制自动弹出 `382px` `needs_you_queue` 右栏 | 移除冷启动自动打开逻辑，改为收件箱集中承接 | `GlobalOverviewView.tsx:57-72` |
| **纯 UI 冗余（清理）** | `ProjectRail` 单字方块与 `GlobalSidebar`「快速进入项目」双份重复；`P-B 50/50 ModeSwitcher` 硬切隔离看板与沟通 | 取消 `56px` `ProjectRail` 与 `50/50` 硬切，所有项目工作区与会话统一收敛进可展开项目树 | `ProjectRail.tsx`、`ProjectSidebar.tsx:261-275` |
| **纯 UI 缺陷（清理）** | 主管汇报顶部静态 `SupervisorBriefCard` 占 `max-h-[46%]` + `54px` header ≈ **52%** 高度，压扁对话流 | 改为 1 行可折叠紧凑进度条（展开按需查看摘要），对话与内联决策/成果卡居中自然流动 | `SupervisorReportView.tsx:67-138` |
| **纯 UI 冗余（清理）** | 9 处重复亮灯/计数信号（Rail 角标/圆点、GlobalSidebar、Overview KPI/Tab 点、BoardSidebar 快筛/未读、CommSidebar、UtilityRail、StatusBar 铃铛、NotificationCenter、MobileTabBar） | 收口为「`收件箱` 唯一核心数字角标 + 轻量运行点 + 底脚在线脉搏」 | `ProjectRail.tsx`、`BoardSidebar.tsx`、`RightDockHost.tsx`、`BottomStatusBar.tsx` |
| **纯 UI 缺陷（清理）** | 跳转语义错位与遗留路由重叠：`项目设置` 实跳全局 `openSettings("general")`；`跨项目待拍板` 打开右栏而非页面；`triage/inbox/board/chats/dashboard` 与 v3 视图重叠 | 明确路由映射，修正「项目设置」直达项目级分组，「跨项目待拍板」直达 `收件箱` | `ProjectSidebar.tsx:223,291`、`GlobalSidebar.tsx:147` |
| **视觉质感问题（升级）** | `studio-quiet-light/dark` 偏平偏灰、`1px` 实线硬框堆叠、低彩度 `#356396` 强调与浑浊 `#a16b17` 预警、大量半像素字号（`10.5/11.5/12.5/13.5px`） | 迁移至 Multica 实查 OKLCH 四级明度阶梯、Retina `0.5px` `ring-hairline`、`AppShellCard` 圆角浮卡与 10 级整数语义字号阶梯 | `apps/web/src/lib/themes.ts:156-180,918-960` |

---

## 3. `multica-ai/multica` 真实设计系统与壳体解剖（GitHub 实查）

以下全部令牌、尺寸、类名与结构均通过只读 `gh api repos/multica-ai/multica/contents/...` 直接提取自源码，无臆测：

### 3.1 实查源码清单

- `packages/ui/styles/tokens.css`（OKLCH 表面/语义色、10 级字号阶梯、阴影、动效时长）
- `packages/ui/styles/theme-variables.css`（组件级圆角、边框、状态与看板别名）
- `packages/ui/styles/appearance.css`（CJK 字体栈、正文缩放、玻璃层）
- `packages/ui/styles/base.css`（`ring-hairline`、`superellipse(1.5)`、`font-synthesis: style`、`text-autospace`、滚动条）
- `packages/core/appearance/built-in-themes.ts`（默认亮色 `status-in-progress` 明黄标记）
- `packages/views/layout/dashboard-layout.tsx`（`DashboardLayout` / `AppShellCard`）
- `packages/views/layout/v1-sidebar.tsx`（单一可折叠 `V1Sidebar` + `52px` 图标轨 + 底脚 Dock）
- `packages/views/layout/page-header.tsx`（`48px` 页眉与 `0.5px` 底分割线）
- `packages/views/layout/animated-right-sidebar.tsx`（按需右侧详情栏）
- `packages/ui/components/ui/sidebar.tsx`（各栏精确宽度常量与上下界）
- `packages/views/inbox/components/v1-inbox-sections.ts`（Turn-Based 四段收件箱分类引擎）
- `packages/views/issues/components/board-column.tsx` 与 `board-card.tsx`（`280px` 看板列与 3 行卡片）
- `apps/mobile/app/(app)/[workspace]/(tabs)/_layout.tsx` 与 `apps/mobile/components/nav/more-tab-dropdown.tsx`（移动端 4-Tab + `More` 锚定浮层）

### 3.2 精确提取的 Light / Dark OKLCH 令牌

| 令牌角色 | Light Mode（精确值） | Dark Mode（精确值） | 用途 |
| :--- | :--- | :--- | :--- |
| `--app-shell` | `oklch(0.952 0.002 286.375)` | `oklch(0.135 0.005 285.823)` | 最外层安静底框（`V1Sidebar` 直接坐落其上） |
| `--sidebar` | `oklch(0.978 0.001 286.375)` | `oklch(0.154 0.005 285.823)` | 独立列表/文档树栏底色 |
| `--page-canvas` | `oklch(0.992 0 0)` | `oklch(0.168 0.005 285.823)` | 内嵌 `AppShellCard` 主画布（暗色较外壳抬升 `+0.033 L`） |
| `--surface` | `oklch(1 0 0)` | `oklch(0.205 0.006 285.885)` | 卡片与分组容器（暗色较画布再抬升 `+0.037 L`） |
| `--surface-raised` | `oklch(1 0 0)` | `oklch(0.248 0.007 285.885)` | Popover / Dialog / 浮层 |
| `--surface-hover` | `oklch(0.962 0.002 286.375)` | `oklch(0.286 0.006 286.033)` | 悬停底色 |
| `--surface-selected` | `oklch(0.945 0.002 286.375)` | `oklch(0.308 0.006 286.033)` | 列表/菜单选中态 |
| `--sidebar-accent` | `oklch(0.922 0.003 286.375)` | `oklch(0.286 0.006 286.033)` | 侧栏导航激活底色 |
| `--foreground` | `oklch(0.265 0.005 285.823)` | `oklch(0.945 0.004 286)` | 主文本 |
| `--muted-foreground` | `oklch(0.495 0.012 285.938)` | `oklch(0.705 0.015 286.067)` | 次要文本（亮色全表面 WCAG AA `≥ 4.88:1`） |
| `--faint-foreground` | `oklch(0.598 0.012 285.938)` | `oklch(0.60 0.015 286.067)` | 箭头/占位/分隔符（WCAG 1.4.11 `≥ 3.16:1`） |
| `--border` | `oklch(0 0 0 / 6%)` | `oklch(1 0 0 / 6%)` | 结构分割细线 |
| `--surface-border` | `oklch(0 0 0 / 8%)` | `oklch(1 0 0 / 8%)` | 卡片描边 |
| `--sidebar-border` | `oklch(0 0 0 / 6.5%)` | `oklch(1 0 0 / 7%)` | 侧栏分割线 |
| `--page-border` | `color-mix(in oklab, var(--surface-border), var(--foreground) 2%)` | 同左（继承） | `AppShellCard` 外圈极细描边 |
| `--primary` | `oklch(0.21 0.006 285.885)` | `oklch(0.92 0.004 286.32)` | 主按钮（墨黑 / 瓷白，避免刺眼大蓝块） |
| `--brand` | `oklch(0.5608 0.1945 256.41)` | `oklch(0.65 0.16 255)` | 链接、聚焦环与关键未读点 |
| `--success` | `oklch(0.485 0.15 145)` | `oklch(0.72 0.15 145)` | 完成 / 在线 |
| `--warning` | `oklch(0.495 0.145 72)` | `oklch(0.79 0.145 78)` | 警告文字（亮色单独保证 AA 对比度） |
| `--status-in-progress`（标记） | `oklch(0.79 0.165 80)`（`built-in-themes.ts`） | `oklch(0.79 0.145 78)` | 亮色「进行中」状态点不发浑的秘诀 |
| `--info` | `oklch(0.485 0.18 250)` | `oklch(0.74 0.16 250)` | 已完成 / 信息 |
| `--destructive` | `oklch(0.515 0.22 27.325)` | `oklch(0.73 0.18 22.216)` | 阻塞 / 危险 |
| `--category` | `oklch(0.485 0.22 293)` | `oklch(0.76 0.17 293)` | 分类 / 评审 |
| `--priority-high` | `oklch(0.68 0.18 50)` | `oklch(0.72 0.17 50)` | 高优先级 |
| `*-soft` 浅底 | `color-mix(in oklab, var(--sem) 11%, transparent)`（warning `12%`） | `16%..17%` | 柔和语义胶囊 |
| `--surface-shadow` | `0 1px 2px rgb(15 23 42 / 0.04), 0 1px 1px rgb(15 23 42 / 0.03)` | `0 1px 2px rgb(0 0 0 / 0.26)` | 卡片微投影 |
| `--menu-shadow` | `0 8px 24px rgb(15 23 42 / 0.08), 0 2px 6px rgb(15 23 42 / 0.05)` | `0 12px 32px -4px rgb(0 0 0 / 0.54), 0 4px 10px -2px rgb(0 0 0 / 0.32)` | 下拉/Popover 投影 |
| `--floating-shadow` | `0 20px 50px -12px rgb(15 23 42 / 0.14), 0 4px 14px -2px rgb(15 23 42 / 0.06)` | `inset 0 1px 0 0 oklch(1 0 0 / 8%), 0 28px 64px -10px rgb(0 0 0 / 0.72), 0 8px 22px -4px rgb(0 0 0 / 0.44)` | 弹窗 / 命令面板投影 |

### 3.3 10 级字号阶梯、圆角与精细排版规则

- **语义字号阶梯（`tokens.css:121-159`）**：消除所有半像素字号，仅允许 10 档：
  `micro 11/15`（计数/角标/时间戳） · `caption 12/16`（编号/芯片/提示） · `label 13/18`（侧栏项/属性行/表头） · `body 14/20`（正文主力） · `body-lg 15/22`（弹窗/引导） · `title-sm 16/24` · `title 18/28 (-0.01em)` · `title-lg 20/28 (-0.015em)` · `display-sm 24/32 (-0.02em)` · `display 36/40 (-0.025em)`。
- **圆角体系（`theme-variables.css:413-431`，基础 `--radius: 8px`）**：
  - `page / card / menu / popover`：`12px`
  - `board-column / dialog`：`16px`
  - `nav-item / board-card / button / input`：`8px`
  - `button-sm`：`6px`
  - `label / avatar`：`9999px`
- **Retina `0.5px` 细线（`base.css:683-706`）**：`@utility ring-hairline` 在 1x 下绘制 `1px`，在 `2dppx+` 下自动缩至 `0.5px`，消除「粗黑盒线感」。
- **渐进超椭圆连续圆角（`base.css:2135-2155`）**：`@supports (corner-shape: superellipse(1.5))` 为矩形圆角容器启用 Apple 风格连续曲率（排除正圆与胶囊）。
- **CJK 精致渲染（`base.css:2010-2044`）**：
  - `font-synthesis: style`：禁止 Chromium 对 PingFang SC 伪加粗导致中文笔画糊死，强制命中真实 Semibold。
  - `text-autospace: ideograph-alpha ideograph-numeric`：中英混排自动留出 1/4em 透气间距。
  - 亮色 `-webkit-font-smoothing: auto`（饱满自然），暗色 `-webkit-font-smoothing: antialiased`（防白字晕染）。

### 3.4 Multica 为什么「干净、克制、现代、有生命力」

1. **无多余边框的 4 级明度空间**：靠 `app-shell → sidebar → page-canvas → surface` 之间 `0.025–0.04 L` 的极微明度差和 `mt-2 mr-2 mb-2` 内嵌留白划分区域，取代满屏 `1px` 网格线。
2. **高画布占比**：单一 `V1Sidebar`（默认 `280px`、可拖拽 `200..320px`、一键收起为 `52px` 图标轨）+ 按需右栏，常态下主画布占视口 **~80–84%**，比 GameStudio 现行（双左轨 + 自动弹出右栏 + 右工具轨 ≈ **48%**）多出一倍呼吸感。
3. **色彩极度克制但状态鲜活**：主按钮用墨黑/瓷白（`--primary`），界面 `95%` 是中性纸感灰阶；仅用 `--brand` 点亮未读、用亮色专用 `oklch(0.79 0.165 80)` 点亮在研黄点、用 `--success` 表达在线与脉冲。
4. **单线化的信息入口**：Turn-Based 四段收件箱（`v1-inbox-sections.ts`）通过明确的 `V1_INBOX_ITEM_KIND` 枚举区分 `ask`（需行动）与 `news`（需知晓），避免每个图标都挂红点/黄点。

---

## 4. GameStudio 基于 Multica 的精准适配改造方案（0 功能丢失）

### 4.1 桌面端整体外壳与统一侧栏结构

采用 **Multica `V1Sidebar` + `AppShellCard`** 替换现行 `TitleBar 32 + ProjectRail 56 + ProjectSidebar 268 + UtilityRail 40 + BottomStatusBar 26` 五件套：

- **外框（`--app-shell`）**：单一左侧 `V1Sidebar`（宽 `244–248px`，可折叠为 `52px` 纯图标轨；macOS Electron 顶部预留原生红绿灯区，Web 无多余系统占位栏）。
- **主画布（`AppShellCard`）**：`margin: 8px 8px 8px 0`、`rounded-page (12px)`、`bg-page-canvas`、`ring-hairline ring-page-border`、`shadow-page`；内部统一使用 `48px` `PageHeader`（`0.5px` 底分割线）。
- **右侧抽屉（按需滑出）**：默认**关闭**；仅在点击任务卡、报告内预览/Diff 链接、成员资料、主管简报详情或顶栏「预览」按钮时从卡片右侧并排/滑入（`376–520px`，可调宽，支持 `Esc` 关闭）。

#### v2 统一单项目扁平侧栏（顶部项目切换器，消除多项目平铺树）

```text
┌─ V1Sidebar (246px / 收起 52px) ───────────────────┐
│ [星 星际幸存者 ▾ •]             [⌘K] [收起]       │  ← 顶部项目切换器（他项待办小琥珀点）
│                                                   │
│ ◉ 收件箱                                    [3]   │  ← 全局快捷区（唯一核心数字角标）
│ ⊞ 全部项目                                        │
│ ───────────────────────────────────────────────── │  ← hairline 分隔线
│                                                   │
│ 工作区 ▾                                          │  ← 可折叠，默认展开（扁平零缩进）
│   ▪ 任务看板              (看板/列表/甘特/依赖)   │
│   ▪ 任务报告                                 2    │  ← 极克制弱化未读数
│   ▪ Wiki 文档                                     │
│   ▪ 游戏预览                                 ●    │  ← 直播流运行中 6px 绿点
│                                                   │
│ 会话 ▾                                      [+]   │  ← 可折叠，默认展开
│   ▪ 主管 · 林总监                            ●    │  ← 置顶，随项目切换
│   ▪ 战斗手感与Boss验收群                          │
│   ▪ 核心循环调优群                                │
│                                                   │
│ 机器人 ▸                         4 · 2 运行中     │  ← 默认折叠！1 击展开含团队/模板/排班
│                                                   │
│ ───────────────────────────────────────────────── │
│ • 68% · $13.0                    [⚙] [◐] [叶]    │  ← 左点跳额度与订阅，右设置/主题/头像
└───────────────────────────────────────────────────┘
```

- **Project Switcher Popover（顶部切换器浮层）**：点击 `[星 星际幸存者 ▾]` 弹出（Multica `--surface-raised`、`12px` 圆角、极细描边、`--menu-shadow`），支持 `Esc` 与点击外部关闭：
  - 内联搜索框（`搜索项目...`）实时过滤；
  - 列出全部项目（徽标、项目名、英文副标、运行态如 `2 运行中`、`轮到你 > 0` 紧凑计数 pill、当前项 `✓`）；
  - 细线分隔后固定提供 `⊞ 全部项目总览` 与 `+ 新建项目`。
- **v2 排版与节奏令牌**：导航行高统一 `30–32px`、圆角 `6px`、文字 `13px`（常规 `450` / 激活 `500`）、单色细线图标统一 `15px`；分区标题 `11–11.5px` 低对比度弱化灰字，分区顶部间距 `16–20px`，彻底告别多层缩进线与密集角标轰炸。

### 4.2 各核心视图精准适配细则

1. **`收件箱`（Turn-Based 四段收件箱）**：
   - 将 GameStudio 的 7 类 `NeedsYouSource`（`work_item`、`dispatch_decision`、`org_message`、`org_proposal`、`evolution`、`gate`、`blocker`）统一映射为 Multica `v1-inbox-sections.ts` 四段结构：
     - **`轮到你`**（`needs_me`）：所有需制作人拍板/答复/审批/排障事项；每行提供 1 键主次动作按钮 + **2.5s 可撤销 Toast**，点击标题在右侧滑出完整上下文（工单/决策/门禁/报告）。
     - **`推进中`**（`working`）：正在运行或排队中的 Worker / Agent 任务，仅展示低调运行点与当前步骤摘要，不抢占红点。
     - **`新交付`**（`updates`）：新产出的任务报告、可预览构建、已完成的自动化成果；点击即滑出右栏报告/Diff/预览。
     - **`稍后`**（`waiting`）：被制作人暂缓（Snooze）或等待前置依赖解除的条目，支持 1 击恢复。
   - **唯一数字角标 + Scope 过滤**：侧栏「收件箱」仅统计 `轮到你` 未处理数；收件箱主视图顶部提供干净的 **`全部项目 | 仅当前项目`** 分段胶囊切换，既能总揽全局也不失单项目聚焦；当其他项目仍有未处理 `轮到你` 项时，顶部 Project Switcher 仅显示一枚极小克制的琥珀点。
2. **`任务看板`（总揽全局的一等核心页）**：
   - 顶栏 `48px` `PageHeader`：左侧 `星际幸存者 / 任务看板`，中间/右侧提供干净的视图分段切换器 **`概览 | 看板 | 列表 | 甘特 | 依赖`** + 快捷筛选（`全部 / 待我拍板 / 运行中`）+ `预览` 按钮 + `+ 新建任务` 主按钮。
   - **看板视图**：沿用 Multica `280px` 列宽、`rounded-board-column (16px)`、`bg-board-column` 微 tint；卡片保持 3 行克制密度（优先级+编号+运行点 / 标题 / 里程碑与工种芯片 + 负责人头像与子项进度）。保留 GameStudio 现有 5 列业务状态（`待办 / 进行中 / 待我拍板 / 阻塞等待 / 已完成`）及批量清理/恢复动作（收进 `⋯` 菜单）。
   - **列表 / 甘特 / 依赖**：原样承接 `ProjectBoardListView`、`ProjectBoardGanttView`、`BoardDependencyView`，仅替换为 Multica 字阶、细线与色彩令牌。
   - **交互**：点击任意任务卡/行/节点 → 右侧滑出 `work_item` 抽屉（可改状态、勾检查项、查看关联任务报告、查看运行日志与派单信息）。
3. **`任务报告`（一等核心页）**：
   - 主画布内左右双栏（左 `272px` 报告目录 + 状态/来源/8 类分型筛选，涵盖汇总报告 / 任务报告 / 遗留产物 / 探索方案；右沉浸式正文阅读区）。
   - 正文保留 `TaskReportTypedBody`、`TaskReportTypedEditor`、验证指标条、**划词批注高亮层**（`ReportInlineAnnotationLayer`）+「**一键转总控执行**」操作、变更文件清单；点击「代码 Diff」或「游戏预览」超链接 → **右侧按需滑出**对应 Pane 对照阅读。
4. **`主管汇报` 与群聊 / 成员会话**：
   - 彻底移除 `max-h-[46%]` 巨型静态 `SupervisorBriefCard`。改为 `PageHeader` 下方的 **1 行可折叠紧凑进度条**（例：`M2 战斗与数值冲刺 · 78% · 2 运行中 · 3 待拍板 [展开简报]`）。
   - 消息流中自然内联 **决策卡**（与 `收件箱` 双向同步，1 键拍板）与 **交付成果卡**（点开右栏看报告或预览）。
   - 右上角提供 `简报详情`、`资料` 两个轻按钮，按需滑出 `project_overview` 或 `member_profile` 右栏。
5. **`Wiki 文档`**：
   - 复用 Multica `V1DocsTreeColumn`（`248px` 独立可调宽树栏），完整保留 6 分类、6 文档型、三账本（`CONSTRAINTS` / `REPO_MAP` / `STATE_DIGEST`）、划词批注、引用到会话与目录标准化面板。
6. **`游戏预览`**：
   - 侧栏点击「游戏预览」默认在右栏并排打开（便于边看看板/报告边测游戏），也支持一键切换至主画布全宽模式；保留 Web / Unity H.264 / Custom 插件切换与 16:9 / 9:16 / 自定义设备视口。
7. **`机器人` 与 `团队 · 模板与排班`**：
   - 当前项目的 `机器人` 分组**默认折叠**，标题行内联摘要元信息（如 `4 · 2 运行中`）；展开后列出主程 / 数值 / 美术 / QA 等 Bot 的状态点与当前任务（点击进入 1v1 会话 + 右栏档案/记忆/模型配置），末尾提供 `团队 · 模板与排班` 入口，完整保留 6 个子标签页（`members`、`org_graph`、`proposals`、`costs`、`automations`、`channels`）及项目能力（`skills`）。
8. **`全部项目` 总览与工作室工具页**：
   - 顶部简洁筛选条（`全部 / 需关注 / 运行中 / 待我拍板`）、4 张中性 KPI 卡、项目脉冲卡（**点击任一卡片或按钮同步切换顶部 Project Switcher 并进入该项目工作区**）；不再冷启动强弹右栏。
   - 工作室次级入口（`全局调度`、`方案讨论室`、`工作流编排`、`创作工作室`、`用户与权限`、`节点与治理`）统一收口在「全部项目」工具栏、底脚与 `⌘K` 命令面板。
9. **`设置中心`（含 v3.1 模型能力矩阵）**：
   - 切换进入设置时，借鉴 Multica `V1SettingsSidebar` 将左侧栏平滑切换为 4 组 12 分类设置导航（附「返回工作区」顶部按钮）：
     - **偏好**：通用、外观与字体（默认对齐 Multica 亮/暗 Quiet，兼容全部 34 套主题）、账户与安全
     - **智能体**：**CLI 与模型（v3.1 能力矩阵 + `ModelPickerModal` + 派单模拟沙盒 `DispatchTagSandboxBar`）**、调度与自动化、额度与订阅
     - **连接**（低频折叠提示）：网络与中转（含 LAN QR 配对）、更新与分发、插件与扩展
     - **工作室**：成员模板、工作室成员、外部渠道与桥接
   - **修正错跳**：项目树右上角「`⋯` → 项目设置」直达当前项目作用域的自动化/组织/目录配置，不再误跳全局 `general`。

### 4.3 全量 1:1 功能映射表（证明 0 功能丢失）

| 现有模块 / 标识 | 现行位置 | 新版 Multica 适配归属 | 改进点 / 是否保留 |
| :--- | :--- | :--- | :--- |
| **17 个 `StudioTab`** | | | |
| `chat` | 双左轨 + 50/50 切换 | 顶部 Project Switcher 选中项目 → 扁平 `工作区 / 会话 / 机器人` | 保留 100%，消除多项目平铺与割裂 |
| `global_home` / `global_board` | `ProjectRail` 顶部 | 全局快捷区 **`全部项目`** & Popover 底部 `全部项目总览` | 保留 100%，点卡联动切换项目 |
| `global_chat` | `GlobalSidebar` | `全局总览` 顶栏工具入口 & `⌘K` | 保留 100% |
| `triage` / `inbox` | 散落两套遗留路由 | 统一合并为侧栏全局区 **`收件箱`**（4 段 Turn-Based） | 保留 100%，消除重复路由 |
| `settings` | 账户菜单嵌套 | 底脚 Dock ⚙ 按钮 → `V1SettingsSidebar` | 保留 100%，路径缩短 |
| `dashboard` / `studio` / `discussions` / `workflows` | `GlobalSidebar` 工作室组 | `全局总览` 工具切换栏 & `⌘K`（默认项目视图下不喧宾夺主） | 保留 100% |
| `board` / `chats` | 遗留重复页 | 归并入项目内 `任务看板` 与 `会话` | 能力全保留，去重入口 |
| `capabilities` / `member_templates` | `ProjectRail` 底图标 | 底脚 Dock `模板库` 图标 & 设置-工作室 | 保留 100% |
| `users` / `nodes` | `GlobalSidebar` 管理组 | 设置中心「工作室成员」/「连接·低频运维」及 `全局总览` 管理菜单 | 保留 100%，低频折叠 |
| **9 个 `ProjectViewMode`** | | | |
| `overview` / `board` | 看板模式 | `工作区` → **`任务看板`**（内含 `概览 | 看板 | 列表 | 甘特 | 依赖`） | 保留 100% |
| `reports` | 看板模式 → 项目资料 | `工作区` → **`任务报告`**（8 类 + 批注 + Diff + 探索方案） | 保留 100%，更直觉 |
| `knowledge` | 看板模式 → 项目资料 | `工作区` → **`Wiki 文档`**（6 分类 + 三账本 + 批注 + 标准化） | 保留 100%，更直觉 |
| `preview` | 右栏工具轨 / 资料项 | `工作区` → **`游戏预览`**（直播流 6px 绿点，右栏并排或全宽） | 保留 100% |
| `comm` / `chat` | 50/50 沟通模式 | `会话`（`主管 · <主管名>` / 当前项目群聊 / `+` 新建） | 保留 100%，不再隐藏 |
| `team` | 看板模式 → 团队与费用 | 折叠 `机器人` → **`团队 · 模板与排班`**（6 个子 Tab 全保留） | 保留 100%，日常安静 |
| `skills` | 看板模式 → 能力与插件 | `团队与费用` / `项目设置` 内「项目能力与插件」 | 保留 100% |
| **5 个 `BoardView`** | | | |
| `overview` / `kanban` / `list` / `gantt` / `dependency` | `BoardSidebar` 左侧列表 | `任务看板` 页眉 `PageHeader` 分段切换器（全站同构） | 保留 100%，释放侧栏 |
| **6 个 `TeamSectionTab`** | | | |
| `members` / `org_graph` / `proposals` / `costs` / `automations` / `channels` | `ProjectTeamPanel` 顶 Tab | `团队与费用` 视图顶部子 Tab（`costs` 从底脚额度环亦直达） | 保留 100% |
| **18 种 `RightDock` Pane** | | | |
| `work_item` / `dag_task` | 右栏（常驻轨道挤压） | 按需右栏：点击看板/列表/甘特/依赖条目滑出 | 保留 100%，冷启动关闭 |
| `task_report` / `file_diff` / `creative_plan` | 右栏 | 按需右栏：报告/收件箱/对话内超链接点击滑出 | 保留 100% |
| `game_preview` / `image_viewer` / `browser` | 右栏 + `40px` 工具轨 | 按需右栏：项目树/页眉「预览」按钮或媒体缩略图点击滑出 | 保留 100%，砍掉工具轨 |
| `worker_session` / `trace` / `bot_turn_replay` / `capability_run` | 右栏 | 按需右栏：点击运行点/任务卡日志 Tab/机器人实况滑出 | 保留 100% |
| `member_profile` / `project_overview` / `org_thread` | 右栏 | 按需右栏：主管页「简报详情/资料」、成员右键或群聊线程回复 | 保留 100% |
| `needs_you_queue` / `global_queue` | 冷启动强弹右栏 | 收口至 `收件箱` 整页（需要并排对照时仍支持在右栏打开） | 保留 100%，消除噪音 |
| `connectors` / `plugin` | 右工具轨 | 底脚 Dock 扩展图标 / 设置-插件与扩展触发 | 保留 100% |
| **12 个 Settings 分类** | `StudioSettingsView.tsx` | `V1SettingsSidebar` 4 组 12 分类（含 v3.1 能力矩阵） | 保留 100% |

### 4.4 移动端 `390×844` 适配方案（顶部 Bottom-Sheet 项目切换 + 4-Tab + `更多` 浮层）

- **顶栏（`44px`）**：左侧放置可点击的 **`[◈ 星际幸存者 ▾]`** 项目切换胶囊（其他项目有待办时带极小琥珀点），点击弹出清爽的 **Bottom-Sheet 项目切换面板**（内联搜索、项目列表、运行元信息、待处理 pill、当前项 `✓`、`全部项目总览`、`+ 新建项目`）；右侧保留当前视图标题/搜索触发。
- **底部导航栏**（借鉴 `apps/mobile/app/(app)/[workspace]/(tabs)/_layout.tsx`）：4 个直达 Tab（**`收件箱`**［唯一数字角标］、`看板`、`会话`、`预览`）+ 右侧 **`更多`** 浮层触发按钮（`390px` 下 5 等分轻量排版，零横向溢出）：
  - **`更多`**（**拦截点击、不跳空页**，借鉴 `more-tab-dropdown.tsx` 在按钮正上方弹出锚定浮层菜单）：`任务报告`、`Wiki 文档`、`机器人与团队`、`全部项目总览`、`设置与能力矩阵`。
- **子页面与详情**：点任务卡/报告链接/预览在移动端以全屏 Sheet 展示，左滑或左上返回键逐级回退，保持零新增原生插件与 Mobile OTA `minNativeVersion=0.5.0`。

---

## 5. 分阶段低风险实施计划

| 阶段 | 范围与改动重点 | 复用与兼容策略 | 验收门禁 |
| :--- | :--- | :--- | :--- |
| **Phase 0：令牌与排版层** | 在 `apps/web/src/styles/` 补充 Multica OKLCH 变量映射、`ring-hairline`、`superellipse(1.5)`、`font-synthesis: style` 与 10 级字号阶梯 | 不删减 `themes.ts` 34 套主题，先将默认 `studio-quiet-light/dark` 对齐 Multica | `typecheck` + 对比度 AA 校验 + 禁用硬编码 hex 门禁 |
| **Phase 1：外壳迁移** | 引入单一 `V1Sidebar`（顶部 Project Switcher Popover + 单项目扁平分区 + `52px` 折叠态）+ `AppShellCard` 内嵌圆角浮卡，移除 `56px ProjectRail`、`40px UtilityRail` 与 `P-B 50/50` 硬切；关闭冷启动自动弹出右栏 | 完整复用 `StudioProvider`、`WorkspaceV3Provider`、`RightDockHost` 18 种 Pane | `npm test` + 桌面 `1440×900` 主画布占比 ≥ 78% + 0 console error |
| **Phase 2：收件箱与主管瘦身** | 新增 Turn-Based 4 段收件箱主视图（含 `全部项目 | 仅当前项目` scope 切换、归并 7 类 `NeedsYouSource` + Undo）；将 `SupervisorReportView` 顶卡替换为 1 行可折叠进度条 | 复用 `needs-you.ts`、`api.ts` 与 `ProjectDispatcherChatView` | 拍板/撤销端到端单测 + 双向同步断言 |
| **Phase 3：一等工作区打磨** | 将看板 5 视图切换移至 `PageHeader`；对齐任务报告/Wiki/游戏预览/机器人折叠树/v3.1 能力矩阵样式；修正「项目设置」错跳 | 全部 19 组服务端路由与核心业务组件零重构 | 全量功能回归 + Playwright 逐页 Light/Dark 截图对比 |
| **Phase 4：移动端与基线更新** | 移动端 `390×844` 切换为顶部 Bottom-Sheet 项目切换器 + `收件箱 / 看板 / 会话 / 预览` + `更多` 锚定浮层；更新 `docs/art/ui-design-system.md`、`CONSTRAINTS.md` 与 `scripts/verify-ui-v3-visual.mjs` 几何断言 | 零新增 Capacitor 原生插件，保持 OTA `0.5.0` | `npm run build && typecheck && test` + 桌面/移动真机截图验收 |
