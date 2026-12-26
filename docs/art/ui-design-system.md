---
status: canonical
version: 6.1
supersedes: 6.0
---

# GameStudio UI 设计规范与基准参考（v6.1 · Unified UI v3 + Style Unification v4）

本文档定义 GameStudio 桌面端、Web 端与移动端的唯一现行 UI 视觉、外壳几何、L1–L4 控件语法、Style Unification v4 三铁律与严格三栏超链接规范，正式升级为 **Unified UI v3（v6.1，继承 Multica UI v2 外壳与 OKLCH 令牌并固化 Style v4 零左竖条 / 零杂散带框按钮 / 单一统一语法）**。总设计依据见 [2026-12-26-gamestudio-unified-ui-v3-redesign.md](../superpowers/specs/2026-12-26-gamestudio-unified-ui-v3-redesign.md)。

> **历史迁移注记（已废弃 / superseded）**：v4.0 五件套外壳（旧 `TitleBar 32px`、`ProjectRail 56px`、`ProjectSidebar 268px`、`P-B 50/50`「看板 | 沟通」硬切、`UtilityRail 40px`、`BottomStatusBar 26px`）、冷启动自动强弹右栏、主管页 `max-h-[46%]` 巨型静态顶卡，以及旧移动端 `358×32` P-B 分段条与「总览 / 项目 / 拍板 / 我的」4-Tab 布局均已 **废弃（superseded）**，严禁作为现行约束或在新代码中复现。`docs/art/ui-reference/v3/` 下截图仅作历史归档参考，不作为 Multica UI v2 几何基线。

## 1. 桌面外壳几何（`1440×900` 基准）

采用 **Multica `V1Sidebar` + `AppShellCard`** 单侧栏浮卡壳体，消除冗余外框并保持 **0 核心功能删减**：

| 区域 | 组件 / 选择器 | 尺寸与约束 | 核心职责 |
| :--- | :--- | :--- | :--- |
| 外层安静底框 | `AppShell.tsx`（`app-shell-root`） | 占满视口，底色 `--app-shell` | Web 与 macOS **无全宽顶栏**；macOS Electron 在 `V1Sidebar` 顶部内收 **`36px`** 原生红绿灯安全留白（`mac-traffic-light-inset`）；Windows/Linux 非 macOS Electron 保留最小顶拖拽条 `windows-titlebar`（高 **`32px`**），并对无右栏主画布 `PageHeader`/工具簇回退槽及展开态 `RightDock` 顶栏应用 **`--gs-nonmac-electron-inset-r`** 安全内收。 |
| 单一可折叠左侧栏 | `components/v3/shell/V1Sidebar.tsx`（`desktop-sidebar` + `data-v2-sidebar="true"`） | 默认 **`246px`**（可拖拽 **`200..320px`**），收起态 **`52px`** 纯图标轨（`data-collapsed="true"`） | 直接坐落于 `--app-shell`，含 4 个垂直分区（见下）；进入设置时原地切换为单层 `V1SettingsSidebar`。 |
| 主画布圆角浮卡 | `components/v3/shell/AppShellCard.tsx`（`app-shell-card`） | `margin: 8px 8px 8px 0`（Win Electron 顶距 `0`）、圆角 **`12px`**（`.gs-squircle`）、底色 `--page-canvas`、`.gs-ring-hairline-page` + `--page-shadow`；**常态宽度 `≥ 1120px`（`≥ 78%` 视口占比，1440 下默认 `1186px ≈ 82.4%`）**；最小宽 `340px` | 承载所有主工作区与显式 **`h-[48px]`** `PageHeader`（`.gs-v2-page-header`，禁 `h-12`）；最右端常驻 **`<RightDockUtilityCluster />`（`[🌐][▶][⊞]`，总宽 `92px`）**；6 大老工具页自渲染 `48px` `PageHeader`（内嵌返回键）并隐藏外层 `WorkspaceOutlet` 与独立 `h-8` 返回条。 |
| 按需右侧停靠栏 | `components/right-dock/RightDockHost.tsx`（`inShellCard`，`execution-inspector-drawer` + `data-right-dock="true"`） | **冷启动默认关闭**；按需打开宽 **`382px`**（`clampRightPanelWidth` **`340..680px`**） | 在 `AppShellCard` 内右侧并排占流停靠（non-overlay flex），统一 `48px` 单层外壳头（`[↗] [↺] [⋯] [×]`）；完整保留 **19 类内置 Pane（含新增 `knowledge_doc`）**、外链 `createTab()` 新开标签与 `Esc` LIFO 退栈；移动端 `<1024px` 直接委托 **`MobileHyperlinkSheet`**。 |
| 设置态单层侧栏 | `components/v3/shell/V1SettingsSidebar.tsx`（`v1-settings-sidebar`） | 与 `V1Sidebar` 同宽（`246px` / 折叠 `52px`） | 进入设置原地替换工作区侧栏，承载「← 返回工作区」、同步搜索框与 4 组 12 分类导航；**严禁出现双层侧栏**。 |

### `V1Sidebar` 四分区结构（单项目扁平侧栏，消除多项目平铺树）

1. **Zone 1（顶部切换与工具栏）**：
   - **Top Project Switcher Popover**：触发器 `project-switcher-trigger` 展示当前项目徽标与名称（其他项目有待拍板项时仅显示 1 枚极小克制琥珀点 `project-switcher-other-pending-dot`）；点击弹出 `project-switcher-popover`（`280px` 宽、`12px` 圆角、`--surface-raised`、`.gs-ring-hairline-menu`、`--menu-shadow`），含实时搜索 `project-switcher-search`、全部项目列表（运行态 + 待拍板紧凑 pill + 当前项 `✓`）、底部固定 `全部项目总览` 与 `+ 新建项目`，支持 `Esc` 与点击外部关闭。
   - **平台感知搜索按钮**（`v1-sidebar-search-trigger`）：macOS 显示 `⌘K`，Windows/Linux 显示 `Ctrl+K`。
   - **侧栏收起按钮**（`sidebar-collapse-button`）：一键切换至 `52px` 纯图标轨（展开按钮 `workspace-expand-sidebar`）。
2. **Zone 2（全局快捷区 · 2 行）**：
   - **`收件箱`**（`v1-nav-inbox`）：承载全站**唯一核心数字角标**（`v1-nav-inbox-badge`，仅统计 `轮到你` 未处理数）。
   - **`全部项目`**（`v1-nav-all-projects`）：进入跨项目总览 `GlobalOverviewView`。
3. **Zone 3（单项目扁平可折展区，折叠偏好持久化于 `gamestudio_v2_sidebar_sections`）**：
   - **`工作区 ▾`**（默认展开，`v1-section-workspace-toggle`）：`任务看板`（`project-view-tab-board`）、`任务报告`（`project-view-tab-reports`）、`Wiki 文档`（`project-view-tab-kb`）、`游戏预览`（`v1-nav-preview`，直播流运行中 6px 绿点）。
   - **`会话 ▾`**（默认展开，`v1-section-sessions-toggle`，右侧 `+` 新建群聊 `v1-sessions-create-group`）：`主管 · <主管名>`（`v1-nav-supervisor`）与当前项目群聊频道。
   - **`机器人 ▸`**（**默认折叠**，`v1-section-bots-toggle`，标题行内联摘要 `v1-section-bots-meta` 如 `4 · 2 运行中`）：1 击展开查看成员 Bot 与 1v1 会话，末尾固定 `团队 · 模板与排班`（`project-view-tab-team`）与 `项目能力与插件`（`project-view-tab-skills`）。
4. **Zone 4（安静单行底脚 `44px`，`v1-sidebar-footer`）**：
   - 左侧：运行脉搏 + 紧凑额度/消耗摘要（`SubscriptionQuotaEntry variant="sidebar-footer"`，`subscription-quota-trigger`）。
   - 右侧：**`[🔔]` 通知中心**（未读仅亮 `6px` `--brand` 圆点，**绝不新增数字角标**）、设置（`v1-footer-settings-btn`）、明暗主题切换（`v1-footer-theme-toggle`）与 Owner 头像菜单（`account-menu-trigger` + `account-menu-popover`）。

> 导航行高统一 `30–32px`、圆角 `8px`（`--radius-nav-item`）、文字 `13px`（常规 `500` / 激活 `600`）、单色细线图标统一；分区标题 `11px` 低对比度弱化灰字，杜绝多层缩进线与 9 处重复亮灯轰炸。

## 2. 信息架构与核心视图规范（0 核心功能删减）

1. **Turn-Based 四段收件箱（`收件箱`）**：
   - 将 7 类 `NeedsYouSource`（`work_item`、`dispatch_decision`、`org_message`、`org_proposal`、`evolution`、`gate`、`blocker`）统一映射为四段结构：**`轮到你 (needs_me)` / `推进中 (working)` / `新交付 (updates)` / `稍后 (waiting)`**。
   - 顶部提供 **`全部项目 | 仅当前项目`** Scope 分段切换；`轮到你` 行内提供 1 键主次动作按钮 + **2.5s 可撤销 Toast**；点击条目在右侧按需滑出完整上下文（工单 / 决策 / 门禁 / 报告 / 预览）。
   - 侧栏 `v1-nav-inbox-badge` 仅统计 `轮到你` 未处理数，为全站唯一核心数字角标。
2. **任务看板（一等核心页 · `ProjectBoardHome`）**：
   - 顶栏 `48px` `PageHeader`（`board-page-header`）承载 **`概览 | 看板 | 列表 | 甘特 | 依赖`** 5 视图无框下划线 Tab（`QuietTabs`）+ 可展开搜索 + 单枚 `FilterTrigger`（`BoardFilterPopover`）+ `⋯` 菜单 + `+ 新建` 短词 CTA + `<RightDockUtilityCluster />`（`[🌐][▶][⊞]`）。容器 `<960px` 收起进度文本、`<860px` 紧凑内边距，确保 RightDock 打开时 **`0px` 重叠**。
   - **看板视图**：沿用 Multica `280px` 列宽、`16px` 圆角（`--radius-board-column`）、`--board-column-bg` 微 tint；**`WorkItemCard` 采用无框等宽 `P0/P1/P2/P3` 优先级（废除 Linear 信号条）与 4 行布局（执行人姓名防截断）**；完整保留 5 列业务状态及批量清理/恢复（收进 `⋯` 菜单）。
   - **列表 / 甘特 / 依赖**：列表行高 `36–38px`，甘特与依赖（含关键路径）全量保留；点击条目右侧按需滑出 `work_item` 抽屉。
3. **统一会话体系与主管汇报（0px 几何误差）**：
   - 主管（`SupervisorReportView`）/ 群聊（`GroupChatView`）/ 成员 1v1（`MemberChatView`）/ Worker 实时会话统一复用 **`<UnifiedChatHeader />`（`48px` 桌面 / `44px` 移动）+ `<UnifiedMessageStream />`（`max-w-[760px]`）+ `<UnifiedChatComposer />`（`760×92px`, `radius=12px`, `barH=32px`, `28×28` 圆发送/停止钮）**，4 场景几何误差 `=== 0px`。
   - **严禁恢复巨型静态顶卡**：主管页采用 `PageHeader` 下方的 **1 行可折叠紧凑进度条**（约 `36px`），外链点击通过 `createTab()` 在右栏内置浏览器新开标签。
4. **任务报告（一等核心页 · IssueStudio 极简风）**：主画布左右双栏（左 `268px` 目录栏仅 1 行 `48px` 纯文本搜筛行 + 双行标题 `line-clamp-2` 无框柔底激活列表行；右沉浸正文含**琥珀虚下划线 + 段落右侧 `💬 N` 批注**、「一键转总控执行」、改动文件默认折叠 5 项 + `展开其余 N 个文件` 与无左竖条激活文件行、无左轨道 QA 验收摘要，以及移动端零多余中点 `·`）；改动文件/Wiki/`.md`/截图/外链一律打开对应右栏 Pane。
5. **Wiki 文档（一等核心页 · IssueStudio 极简风）**：`248px` 独立树栏（纯文本搜筛行 + 折叠三账本树行），`WikiFilterPopover` 收纳全部 6 分类 / 6 `docType` / 状态 / 来源 / 格式 / 5 排序且 `900px` 视口无滚动裁剪；后端提供 `PUT/DELETE /api/projects/:id/knowledge/file` 就地编辑与受保护删除（禁删三账本）；正文相对 `.md` 引用默认右栏打开 **`knowledge_doc`** Tab。
6. **游戏预览与严格三栏超链接契约（`C1–C8`）**：左栏点击「游戏预览」严格只切中栏（零双高亮）；右栏 `game_preview` 仅由页眉 `[▶]` 或正文超链接触发。切项目派发 **`reconcile_project_scope`** 清理旧 `project` 域 Tab、`game_preview` 同步 `projectId`、`global`/`utility` 保留；reducer 强生成 **`resolveCanonicalSingletonKey`**；`Right → Right` 链式压栈、仅 **`↗ 在主区打开`** 提升单实体至中栏并关闭该单 Tab；`Esc` 遵循 LIFO 出栈。
7. **机器人与团队**：侧栏默认折叠 `机器人`，展开后直达各 Bot 1v1、`团队 · 模板与排班`（**桌面 6 个无框下划线子 Tab**：`members`、`org_graph`［`OrgGraphPanel` 0 胶囊 / 0 带框钮］、`proposals`、`costs`、`automations`、`channels`）及同级独立入口 `项目能力与插件`（`skills`，`ProjectCapabilitiesView` 与 6 老工具页统一显式 `h-[48px]` `PageHeader`）。
8. **全部项目总览与工作室工具**：`GlobalOverviewView` 默认筛选 `all`，顶部提供紧凑工作室工具栏（`global-studio-tools-bar`：`全局调度 / 方案讨论室 / 工作流 / 创作工作室 / 角色模板 / 用户与权限 / 节点与治理`）；点击项目脉冲卡同步切换顶部 Project Switcher；冷启动**不再**自动弹出右栏。
9. **设置中心（4 组 12 分类 + v3.1 模型能力矩阵）**：由 `V1SettingsSidebar` 单层承载，支持即时搜索与自动保存：
   - **偏好**：`general`（通用）、`appearance`（外观与字体 · 34 套主题）、`account`（账户与安全 · 24 预设头像/口令）
   - **智能体**：`models`（CLI 与模型 · v3.1 能力矩阵 + `ModelPickerModal` + `DispatchTagSandboxBar`）、`dispatch`（调度与自动化）、`quotas`（额度与订阅）
   - **连接（低频）**：`network`（网络与中转 · LAN QR 配对）、`updates`（更新与分发）、`plugins`（插件与扩展）
   - **工作室**：`templates`（成员模板）、`studio_members`（工作室成员）、`channels`（外部渠道与桥接）
   - 项目菜单「项目设置」必须直达当前项目作用域配置（自动化/组织/目录），不得误跳全局 `general`。
10. **平台感知快捷键（`apps/web/src/lib/platform-shortcuts.ts`）**：macOS 显示 `⌘K / ⌘B / ⌘↵ / ⌘[`；Windows 与 Linux 显示 `Ctrl+K / Ctrl+B / Ctrl+Enter / Alt+←`，禁止在 Windows 端硬编码 `⌘`。

## 3. Multica Light / Dark OKLCH 令牌、Retina 细线与 34 套主题

源文件：`apps/web/src/styles/multica-tokens.css` 与 `apps/web/src/lib/themes.ts`（`STUDIO_THEME_VERSION = "4"`，共 **34 套预设**）。默认 **`studio-quiet-light` / `studio-quiet-dark`** 直出精确 Multica OKLCH 令牌；其余 32 套主题由 `buildThemeCssVariables` 从 `t.*` 自动派生全量同键集合（保证切换任意主题无白字白底/黑块），且 `preset.tokens.*` 保持 sRGB `#rrggbb` hex 供 Electron `set_window_appearance`、Capacitor `StatusBar` 与对比度校验消费。

| 令牌 | Light Mode（`html[data-theme="light"]`） | Dark Mode（`html[data-theme="dark"]`） | 职责 |
| :--- | :--- | :--- | :--- |
| `--app-shell` | `oklch(0.952 0.002 286.375)` | `oklch(0.135 0.005 285.823)` | 最外层安静底框（`V1Sidebar` 直接坐落其上） |
| `--sidebar` | `oklch(0.978 0.001 286.375)` | `oklch(0.154 0.005 285.823)` | 独立列表/文档树栏底色 |
| `--page-canvas` | `oklch(0.992 0 0)` | `oklch(0.168 0.005 285.823)` | `AppShellCard` 主画布底色 |
| `--surface` | `oklch(1 0 0)` | `oklch(0.205 0.006 285.885)` | 卡片与分组容器 |
| `--surface-raised` | `oklch(1 0 0)` | `oklch(0.248 0.007 285.885)` | Popover / Dialog / 浮层 |
| `--surface-hover` | `oklch(0.962 0.002 286.375)` | `oklch(0.286 0.006 286.033)` | 悬停底色 |
| `--surface-selected` | `oklch(0.945 0.002 286.375)` | `oklch(0.308 0.006 286.033)` | 选中态底色 |
| `--sidebar-accent` | `oklch(0.922 0.003 286.375)` | `oklch(0.286 0.006 286.033)` | 侧栏导航激活底色 |
| `--sidebar-accent-foreground` | `oklch(0.23 0.005 285.823)` | `oklch(0.96 0.004 286)` | 侧栏激活前景 |
| `--muted-fill` | `oklch(0.964 0.001 286.375)` | `oklch(0.286 0.006 286.033)` | 柔底容器 / 分段器底槽 |
| `--board-column-bg` | `color-mix(in oklab, var(--muted-fill) 55%, transparent)` | `color-mix(in oklab, var(--muted-fill) 26%, transparent)` | 看板列背景微 tint |
| `--foreground` | `oklch(0.265 0.005 285.823)` | `oklch(0.945 0.004 286)` | 主文本 |
| `--muted-foreground` | `oklch(0.495 0.012 285.938)` | `oklch(0.705 0.015 286.067)` | 次要文本 |
| `--faint-foreground` | `oklch(0.598 0.012 285.938)` | `oklch(0.60 0.015 286.067)` | 占位/箭头/弱化标题 |
| `--border` | `oklch(0 0 0 / 6%)` | `oklch(1 0 0 / 6%)` | 结构分割细线 |
| `--surface-border` | `oklch(0 0 0 / 8%)` | `oklch(1 0 0 / 8%)` | 卡片描边 |
| `--sidebar-border` | `oklch(0 0 0 / 6.5%)` | `oklch(1 0 0 / 7%)` | 侧栏分割线 |
| `--input-border` | `oklch(0 0 0 / 10%)` | `oklch(1 0 0 / 12%)` | 输入框描边 |
| `--page-border` | `color-mix(in oklab, var(--surface-border), var(--foreground) 2%)` | 同左 | `AppShellCard` 外圈极细描边 |
| `--primary` / `--primary-foreground` | `oklch(0.21 0.006 285.885)` / `oklch(0.985 0 0)` | `oklch(0.92 0.004 286.32)` / `oklch(0.21 0.006 285.885)` | 主按钮（墨黑 / 瓷白） |
| `--brand` | `oklch(0.5608 0.1945 256.41)` | `oklch(0.65 0.16 255)` | 链接、聚焦环与关键未读点 |
| `--success` | `oklch(0.485 0.15 145)` | `oklch(0.72 0.15 145)` | 完成 / 在线 |
| `--warning` | `oklch(0.495 0.145 72)` | `oklch(0.79 0.145 78)` | 警告文字（亮色单独保证 AA） |
| `--status-in-progress` | `oklch(0.79 0.165 80)` | `oklch(0.79 0.145 78)` | 亮色「进行中」明黄状态点 |
| `--info` | `oklch(0.485 0.18 250)` | `oklch(0.74 0.16 250)` | 信息状态 |
| `--destructive` | `oklch(0.515 0.22 27.325)` | `oklch(0.73 0.18 22.216)` | 阻塞 / 危险 |
| `--category` | `oklch(0.485 0.22 293)` | `oklch(0.76 0.17 293)` | 分类 / 评审 |
| `--priority-high` | `oklch(0.68 0.18 50)` | `oklch(0.72 0.17 50)` | 高优先级 |
| `*-soft` 浅底 | `color-mix(in oklab, var(--sem) 11%, transparent)`（warning / priority-high `12%`） | `16%..18%` | 柔和语义胶囊 |
| `--page-shadow` | `0 1px 3px rgb(15 23 42 / 0.04), 0 1px 1px rgb(15 23 42 / 0.02)` | `0 1px 2px rgb(0 0 0 / 0.34)` | 主画布浮卡微阴影 |
| `--surface-shadow` | `0 1px 2px rgb(15 23 42 / 0.04), 0 1px 1px rgb(15 23 42 / 0.03)` | `0 1px 2px rgb(0 0 0 / 0.26)` | 卡片微投影 |
| `--menu-shadow` | `0 8px 24px rgb(15 23 42 / 0.08), 0 2px 6px rgb(15 23 42 / 0.05)` | `0 12px 32px -4px rgb(0 0 0 / 0.54), 0 4px 10px -2px rgb(0 0 0 / 0.32)` | 下拉 / Popover 投影 |
| `--floating-shadow` | `0 20px 50px -12px rgb(15 23 42 / 0.14), 0 4px 14px -2px rgb(15 23 42 / 0.06)` | `inset 0 1px 0 0 oklch(1 0 0 / 8%), 0 28px 64px -10px rgb(0 0 0 / 0.72), 0 8px 22px -4px rgb(0 0 0 / 0.44)` | 弹窗 / 命令面板投影 |

### 细线、圆角与反廉价感铁律

- **Retina `0.5px` 细线**：默认 `--gs-ring-w: 1px`，在 `@media (min-resolution: 2dppx)` 下自动缩至 **`0.5px`**；统一使用 `.gs-ring-hairline`、`.gs-ring-hairline-page`、`.gs-ring-hairline-menu` 及 `.gs-hairline-{t,r,b,l}`。
- **渐进超椭圆圆角**：`@supports (corner-shape: superellipse(1.5))` 下为矩形圆角容器启用 `.gs-squircle`。基础 `--radius: 8px`；`page / card / menu / popover` **`12px`**；`board-column / dialog` **`16px`**；`nav-item / board-card / button / input` **`8px`**；`button-sm` **`6px`**；`label / avatar` **`9999px`**。
- **零硬编码色值、克制语义色与 Style Unification v4 永久三铁律**：
  - 组件与样式仅消费 Multica 语义变量及 `var(--gs-*)`，禁止硬编码 hex、禁止 `BANNED_HEXES` 霓虹与渐变大色块、全站零 `backdrop-filter`；95% 区域保持中性纸感灰阶，主动作墨黑/瓷白 `--primary`，语义色仅用于 `≤8px` 状态圆点、`0.5px–1px` 细线、柔和 `*-soft` 胶囊与短标签。
  - **零左竖条 / 弯角标签栏（Zero Left-Accent / Curved Tag-Bar）**：永久禁止在卡片、Callout、Diff/文件行、报告条目、导航项或列表行上绘制左侧强调竖条（禁止 `border-l-2+`、`border-left >= 1.5px`［仅 `.gs-checkbox:checked::after` 豁免］以及 `box-shadow: inset >=1.5px 0 0 ...`）。选中/激活态统一使用整面柔底（`--surface-selected` / `--sidebar-accent`）与字重 `600`。
  - **零杂散带框按钮（Zero Stray Boxed Buttons）**：所有非主操作按钮统一遵循 L1–L4 无框语法（`border: 0`、静默透明、悬停 `--surface-hover`、激活柔底且无外框/无 ring 描边）；仅实心 `--primary` CTA 与 `ConfirmDialog` 最终确认/危险主按钮保留实心填充（表单 `input`/`select`/`switch` 保留控件描边）。
  - **单一统一语法与去胶囊化**：全站行内元信息优先以纯文本、`StatusDot` 与 `tabular-nums` 表达（如 `OrgGraphPanel` 0 胶囊 / 0 带框钮、`PluginStoreSection` 0 胶囊），禁止多套按钮或胶囊语法混杂。
- **禁用旧文案清零**：严禁复现 `团队与机器人`、`143/144` 式计数芯片及标题行 `项目总管` / `添加` 芯片。
- **防整屏上移黑屏 CSS 不变量（`1fe9316`）**：必须保留 `html, body, #root { overflow: hidden; }`、`.gs-main-canvas { position: relative; }`、`.gs-switch-control { position: relative; }`。
- **统一原语与分域样式**：复用 `apps/web/src/components/ui/` 原语（零原生 `<select>`）；样式归口至 `apps/web/src/styles/multica-tokens.css` 与 `apps/web/src/styles/v3/{shell,board,comm,mobile,mobile-ext,overlays,pages,settings}.css`。

## 4. 10 级整数字号阶梯、CJK 排版与图标规范

- **10 级整数字号阶梯（消除半像素字号）**：
  - `.gs-type-micro`：`11px / 15px`（计数 / 角标 / 时间戳）
  - `.gs-type-caption`：`12px / 16px`（编号 / 芯片 / 提示）
  - `.gs-type-label`：`13px / 18px`（侧栏项 / 属性行 / 表头）
  - `.gs-type-body`：`14px / 20px`（正文主力）
  - `.gs-type-body-lg`：`15px / 22px`（弹窗 / 引导）
  - `.gs-type-title-sm`：`16px / 24px`
  - `.gs-type-title`：`18px / 28px`（`letter-spacing: -0.01em`）
  - `.gs-type-title-lg`：`20px / 28px`（`letter-spacing: -0.015em`）
  - `.gs-type-display-sm`：`24px / 32px`（`letter-spacing: -0.02em`）
  - `.gs-type-display`：`36px / 40px`（`letter-spacing: -0.025em`）
- **CJK 排版细节**：`html, body, #root` 启用 `font-synthesis: style`（禁伪粗体）与 `text-autospace: ideograph-alpha ideograph-numeric`（中西混排自动留隙）；亮色 `-webkit-font-smoothing: auto`（饱满自然），暗色 `-webkit-font-smoothing: antialiased`（防白字晕染）。
- **三域字体与数字**：界面/对话默认 `Geist`、代码默认 `JetBrains Mono`（38 款离线自托管 SIL OFL 字体 + OS 字体枚举）；动态数字统一 `tabular-nums`。
- **图标体系（`components/icons/`）**：统一 `24×24` `viewBox`、`StudioIcon` 语义注册表（`lucide-react` 为主 + 少量品牌图形），按尺寸自适应光学线宽，严禁硬编码色值。

## 5. 24 款几何预设头像系统

- **数量与形状**：共 **24 款几何预设**（12 款 Bot **`b01..b12`** 采用圆角方形，12 款人类 **`h01..h12`** 采用正圆形），无纯文字单字头像兜底；旧 ID 无损映射（`preset-1..8` → `h01..h08`，`bot-1..8` → `b01..b08`）。
- **6 套低饱和底色**：`slate` / `stone` / `sage` / `sand` / `dusk` / `iron`，全部由 `--gs-avatar-{tone}-{bg|fg|mid}` 变量供给。
- **上传与重置**：`AvatarPickerModal` 统一支持预设选择、底色切换、自定义图片上传（`image/png|jpeg|webp`，`≤2MB`）与一键重置回默认；上传图片优先于预设。

## 6. 移动端规范（`390×844` 基准）

- **顶栏项目切换器（`44px`，`MobileProjectHeader`）**：左侧 **`[徽标 当前项目名 ▾]`** 胶囊弹 **Bottom-Sheet 项目切换面板**；右侧 `[🔍]` + 上下文 `[+]` + 右栏栈深度 `[◧N]`；下方至多 1 行控制带。
- **底部 5 等分导航栏（`MobileTabBar`）与 3 分组 `MobileMorePopover`**：贴底零横向溢出，单项高 `≥ 44px`，含 **4 个直达 Tab（`收件箱`［唯一数字角标］/ `看板` / `会话` / `预览`）+ 右侧 `更多` 锚定浮层菜单**，分 3 组：① 当前项目（任务报告 / Wiki 文档 / 团队与能力）；② 工具（内置浏览器 / 协作轨迹 / 连接器 / 通知中心）；③ 全局与账户（全部项目总览 / `MobileStudioPagesList` / `MobileSettingsHome`）。
- **统一 `MobileHyperlinkSheet` LIFO 栈与能力分级**：`RightDockHost` 在 `<1024px` 直接委托单一 `MobileHyperlinkSheet`（保留 `id="execution-inspector-drawer"`），全 19+ Pane 堆叠 `100dvh` 展示，`←` 逐级出栈（`2/2 → 1/1 → closed`）、`×` 关全部、`(N/M)` 查栈；内置浏览器解除一刀切 `desktopOnly` 限制；`<1024px` 下 `Dialog` 转 `Sheet`；保持零新增原生插件与 Mobile OTA **`minNativeVersion=0.5.0`**。

## 7. 7 项静态 + 扩展 DOM 自动化视觉门禁与验收命令

- **历史归档**：`docs/art/ui-reference/v3/` 为已废弃 v4.0 的归档截图，仅供变更回溯，不作为 Unified UI v3 验收基准。
- **现行自动化静态（7 项）/ DOM 视觉门禁**：
  1. 静态扫描（`apps/web/src/`，7 项规则）：零半像素字号、零 `<11px` 字号、零 `backdrop-filter`、零 `BANNED_HEXES` 样式字面量，以及 **Style v4 新增 3 项左竖条禁令**（`style:no-left-accent-border-tw`、`style:no-left-accent-border-css`［仅豁免 `.gs-checkbox:checked::after`］、`style:no-left-inset-bar`）；
  2. 零左竖条与零杂散带框按钮（Style v4 新增 2 项 DOM 规则）：**`style:no-left-accent-bar`**（零 `border-left >= 1.5px` 强调边与 `inset >=1.5px 0 0` 阴影条）、**`button:no-stray-boxed-controls`**（非主操作/非表单按钮零 3–4 边描边或 ring 描边）；
  3. 顶栏规范：按钮高度 `⊆ {24, 28, 32, 48}` 且中心 Y 极差 `≤ 4px`，L4 带框按钮文案 ≤ 4 汉字；
  4. 会话同构：主管 / 群聊 / 成员 1v1 / Worker 4 场景 `UnifiedChatHeader` / `UnifiedChatComposer` 几何误差 `=== 0px`（Dark & Light 双主题）；
  5. 看板零重叠：`1440×900` 打开 RightDock 时页眉 `0px` 重叠且执行人姓名不截断；
  6. 壳体与角标：冷启动右栏默认关闭、`AppShellCard ≥ 78%`、`v1-nav-inbox-badge` 为全站唯一数字角标；
  7. 运行健康：`0 console errors`、`0 pageerror`、`0 HTTP 5xx`、`0` 横向溢出。
- **验收命令**：每次涉及 UI 改动须执行 `node scripts/verify-ui-v3-visual.mjs --static-gates`、`--self-test` 及 `npm run verify:ui-real`；最终 Style v4 隔离视觉产物写入 `/Volumes/FData/MacStorage/Temporary/gamestudio/style-v4-final-screenshots/`。
