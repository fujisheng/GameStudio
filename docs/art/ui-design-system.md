---
status: canonical
version: 4.0
supersedes: 3.1
---

# GameStudio UI 设计规范与基准参考（v4.0 · UI v3 Quiet Theme System）

本文档定义 GameStudio 桌面端、Web 端与移动端的唯一现行 UI 视觉、外壳几何与交互规范，全面取代 v3.1（`252px` 左树 / 3×9 设置 / 左下角额度例外 / 默认 `vs-code-dark-modern`）。技术架构与接口契约见 [ui-v3-architecture.md](../tech/ui-v3-architecture.md)，224 屏覆盖率与验收结果见 [ui-v3-acceptance.md](../qa/ui-v3-acceptance.md)。历史 v3.1 截图保留于 `docs/art/ui-reference/`，现行 v3 基准图位于 `docs/art/ui-reference/v3/`。

## 1. 桌面外壳几何（`1440×900` 基准）

| 区域 | 组件 | 尺寸与约束 | 核心职责 |
| :--- | :--- | :--- | :--- |
| 顶部标题栏 | `components/v3/shell/TitleBar.tsx` | 高 **`32px`** | 仅作为窗口 chrome（拖拽区 + 居中 `⌘K` 命令面板入口），**禁止放置导航 Tab**；macOS Electron 预留左侧 `72px`（`trafficLightPosition: { x: 14, y: 10 }`），Windows Electron 使用 `titleBarOverlay` 高 `32px`。 |
| 左侧项目轨道 | `components/v3/shell/ProjectRail.tsx` | 宽 **`56px`** | 顶部固定「全局总览」（琥珀角标 = 跨项目待拍板数）；置顶优先项目图标（`3px` 钢蓝激活指示条 + 右上角状态点）；虚线「+」新建项目；底部收口「模板库 / 帮助 / 账户头像（`account-menu-trigger` + `account-menu-popover`）」。 |
| 左侧上下文侧栏 | `components/v3/shell/ProjectSidebar.tsx` | 默认 **`268px`**（可拖拽 `200..420px`） | 全局态挂载 `GlobalSidebar`；项目态顶部展示项目名 + 副标题 + ⌄ 项目菜单与 **P-B 50/50「看板 \| 沟通」分段器**（`ModeSwitcher`，等宽误差 `≤1px`，高 **`30px`**）。 |
| 中间主画布 | `components/v3/shell/WorkspaceOutlet.tsx` | 自适应（最小宽 `340px`） | 极简标题行仅保留「标题 + 副标题 + ≤3 个动作」，**禁止**在标题行堆叠应用 Tab、计数芯片或「项目总管 / 添加」芯片。 |
| 右侧停靠栏 | `components/right-dock/RightDockHost.tsx` | 默认 **`382px`**（`clampRightPanelWidth` **`340..680px`**） | 文档流内并排停靠（non-overlay flex），支持多标签、`keepAlive`、溢出菜单与加宽切换，**严禁遮挡主区**；空态展示 `RightDockEmptyState`。 |
| 最右工具条 | `RightDockUtilityRail` | 宽 **`40px`** | 浏览器 / 游戏预览（自动跟随当前项目）/ 文件 / Trace / 连接器与插件扩展入口。 |
| 底部状态栏 | `components/BottomStatusBar.tsx` | 高 **`26px`** | 左侧「● 已连接 · N 运行中 · vX」与插件状态项；**右侧收口订阅额度 CD 圆盘（`subscription-quota-trigger`）与通知铃铛**。 |

## 2. 信息架构与默认视图

1. **启动偏好（`gamestudio_v3_startup`）**：默认 `last_project_board`（上次项目 → 项目看板「概览与重点任务」）；上次项目被删除/归档/无权限或无历史项目时自动回退「全局总览」；支持在「设置 → 通用」切为 `global_overview` 或 `last_location`。
2. **全局总览（`GlobalOverviewView`）**：默认筛选 **`all`（全部项目）**，支持切换 `需关注 / 运行中 / 待我拍板`；顶部 KPI 与项目脉冲卡支持直达「进入看板 / 进入沟通」，旧收件箱（`inbox`）合并入待我拍板（`QuickTriageView`）「消息」页签并保留别名。
3. **项目看板模式（P-B 左侧分段）**：默认打开 **概览与重点任务**（里程碑卡、5 列状态计数、前 5 重点任务、最近报告与动态），侧栏支持切换 `看板 / 列表 / 甘特 / 依赖`（依赖视图计算关键路径），以及 `快捷筛选`、`阶段与里程碑`、`项目资料`（任务报告 / 项目 Wiki / 能力与插件 / 游戏预览 / 成员与权限 / 回合与成本）。
4. **项目沟通模式（P-B 右侧分段）**：侧栏三段结构为 `置顶汇报`（`SupervisorReportView`，复用总控对话并置顶确定性 `SupervisorBriefCard` 与内联待拍板）、`群聊`（默认空态 `GroupEmptyState`，新建群聊默认勾选「仅 @ 提及触发 Bot」）、`成员`（行内可展开 1v1 多会话与「+ 新建会话」，右键或 ⋯ 打开统一 `MemberContextMenu`）。

## 3. Quiet Theme 主题体系与 Design Tokens（34 套预设）

默认主题切换为低饱和冷灰与克制钢蓝体系 **`studio-quiet-dark`** 与 **`studio-quiet-light`**，保留既有 32 套主题共 **34 套预设**（`apps/web/src/lib/themes.ts`，`STUDIO_THEME_VERSION = "4"`）。版本 3→4 迁移仅把旧默认 `vs-code-dark-modern` / `vs-code-light-modern` 迁至 Quiet，显式选择保持不变；外观设置提供 **深色 / 浅色 / 跟随系统**（`gamestudio_v3_theme_mode`）与 6 套精选主题，其余折叠在「更多主题」。

| Token / CSS 变量 | Dark Quiet (`studio-quiet-dark`) | Light Quiet (`studio-quiet-light`) |
| :--- | :--- | :--- |
| `bg` / `--gs-bg` | `#141517` | `#f1f3f6` |
| `rail` / `--gs-rail` | `#141517` | `#eceef2` |
| `sidebar` / `--gs-sidebar` | `#18191c` | `#f6f7f9` |
| `surface` / `--gs-surface` | `#1e2024` | `#ffffff` |
| `card` / `--gs-card` | `#24262b` | `#ffffff` |
| `surfaceElevated` | `#2a2d33` | `#f3f5f8` |
| `surfaceHover` | `#282b31` | `#edeff4` |
| `sidebarActive` | `#2c313b` | `#e6ebf2` |
| `input` (`composer`) | `#191b1f` | `#f5f7fa` |
| `textStrong` / `text` | `#eceef2` / `#eceef2` | `#171a1f` / `#171a1f` |
| `textSecondary` / `textMuted` / `textSubtle` | `#b7bcc6` / `#8a909b` / `#686e7a` | `#3e4450` / `#6b7280` / `#8b929e` |
| `accent` / `accentText` / `accentFg` | `#4c7bb0` / `#8eb4de` / `#f4f7fb` | `#356396` / `#356396` / `#ffffff` |
| `success` / `warning` / `danger` | `#52a878` / `#cfa14a` / `#c96767` | `#2c7a52` / `#a16b17` / `#b54545` |
| `segmentTrack` / `segmentThumb` | `#24272e` / `#313640` | `#e9ecf1` / `#ffffff` |
| `borderSubtle` / `border` / `borderStrong` | `rgba(255,255,255,0.05)` / `0.08` / `0.14` | `rgba(0,0,0,0.06)` / `0.09` / `0.15` |

### 色彩、组件与反廉价感铁律

- **零硬编码色值**：所有组件（`components/v3/**`、`components/ui/**`、`styles/v3/**`）仅消费 `var(--gs-*)`，禁止硬编码 hex、禁止高饱和霓虹（`BANNED_HEXES`）与渐变大色块、全站零 `backdrop-filter` 模糊遮罩。
- **克制语义色**：仅钢蓝作为唯一主强调色；绿（运行中 / 显式通过）、琥珀（待拍板 / 注意 / 退化）、红（失败 / 阻塞 / 高风险）仅用于 `≤8px` 状态圆点、`1px` 细线、小徽章与短标签，其余定态与分类一律中性。
- **禁用旧文案清零**：界面中严禁再出现 `团队与机器人`、`143/144` 式计数芯片，以及标题行 `项目总管` / `添加` 芯片。
- **统一原语（`apps/web/src/components/ui/`）**：按钮 `Button` / `IconButton`、等宽分段 `SegmentedControl`、弹窗/抽屉 `Dialog` / `Sheet`、菜单 `Menu` / `ActionSheet`、卡片与信号 `Card` / `Badge` / `CountBadge` / `StatusDot` / `ProgressBar`、边界态 `Skeleton` / `EmptyState` / `ErrorState`、反馈 `Toast` / `ConfirmDialog`、下拉 `StudioSelect`（零原生 `<select>`）。
- **分域样式**：新增样式归口至 `apps/web/src/styles/v3/{shell,board,comm,mobile,mobile-ext,overlays,pages,settings}.css`。

## 4. 24 款几何预设头像系统

- **数量与形状**：共 **24 款几何预设**（12 款 Bot **`b01..b12`** 采用圆角方形，12 款人类 **`h01..h12`** 采用正圆形），无纯文字单字头像兜底；旧 ID 无损映射（`preset-1..8` → `h01..h08`，`bot-1..8` → `b01..b08`）。
- **6 套低饱和底色**：`slate`（雾灰蓝）/ `stone`（冷岩灰）/ `sage`（鼠尾草）/ `sand`（暖砂灰）/ `dusk`（暮烟紫）/ `iron`（深铁灰），全部由 `html[data-theme=dark|light]` 下的 `--gs-avatar-{tone}-{bg|fg|mid}` CSS 变量供给。
- **上传与重置**：`AvatarPickerModal` 统一支持预设选择、底色切换、自定义图片上传（`image/png|jpeg|webp`，`≤2MB`）与一键重置回默认；上传图片优先于预设。

## 5. 移动端规范（`390×844` 基准）

- **底部 4-Tab 栏（`MobileTabBar`）**：固定为 **`总览 / 项目 / 拍板 / 我的`**（不设重复的看板/沟通 Tab），顶部附带 `26px` 连接与订阅额度细条；`minNativeVersion` 保持 **`0.5.0`**（纯 Web OTA，零新增原生插件）。
- **项目顶栏与 P-B 分段器（`MobileProjectHeader`）**：`44px` 级紧凑顶栏（汉堡菜单呼出项目切换抽屉 + 项目名 + 快捷动作）下方挂载等宽 50/50 P-B 分段器（`358×32`）。
- **响应式与手势**：`<1024px` 下 `Dialog` 自动降级为底部 `Sheet`；右栏 pane 由 `RightDockHost` 以全屏查看器呈现；严格尊重 `env(safe-area-inset-*)`、Capacitor 物理返回键、边缘右滑返回及 LIFO `back-overlay-registry`。
- **移动扫码配对降级（G-15）**：不引入原生相机插件，降级为粘贴配置串（`gsrelay://pair?...`）+ 局域网自动发现。

## 6. 4 组 12 分类设置中心（`StudioSettingsView.tsx`）

通过 `ProjectRail` 底部账户头像菜单进入，支持即时搜索与防抖自动保存（无手动保存按钮）：

- **偏好**：`general`（通用：语言/交互/启动偏好）、`appearance`（外观与字体：深/浅/跟随系统、34 套主题与 3 域字体）、`account`（账户与安全：24 预设头像/上传/口令）
- **智能体**：`models`（CLI 与模型）、`dispatch`（调度与自动化）、`quotas`（额度与订阅）
- **连接**：`network`（网络与中转）、`updates`（更新与分发）、`plugins`（插件与扩展）
- **工作室**：`templates`（成员模板，兼容旧 `members` 别名）、`studio_members`（工作室成员）、`channels`（外部渠道与桥接）

## 7. 排版与图标规范

- **三域字体（`lib/typography.ts` & `lib/font-catalog.ts`）**：界面字体（默认 `Geist` `13/14/15px`）、对话字体（默认 `Geist` `13..18px` 行高 `1.55/1.72/1.88`）、代码字体（默认 `JetBrains Mono` `11..16px` 行高 `1.48/1.62/1.78`），38 款离线自托管 SIL OFL 字体 + 运行时 OS 字体枚举；动态数字统一 `tabular-nums`。
- **图标体系（`components/icons/`）**：统一 `24×24` `viewBox`、`StudioIcon` 语义注册表（`lucide-react` 为主 + 少量品牌定制图形），按尺寸自适应光学线宽（`<=12→2.0` .. `>20→1.5`），严禁硬编码色值。

## 8. 视觉验收基准图清单（`docs/art/ui-reference/v3/`）

| 基准截图 | 核心验证画面与关注点 |
| :--- | :--- |
| ![全局总览 Dark](ui-reference/v3/global-overview-dark.png) | `global-overview-dark.png`：Quiet Dark 外壳几何（TitleBar 32 · Rail 56 · Sidebar 268 · RightDock 382 · UtilityRail 40 · StatusBar 26）与默认「全部项目」总览 |
| ![全局总览 Light](ui-reference/v3/global-overview-light.png) | `global-overview-light.png`：Quiet Light 浅色层级与对比度 |
| ![项目概览 Dark](ui-reference/v3/project-board-overview-dark.png) | `project-board-overview-dark.png`：项目默认落地页（P-B 50/50 看板态 · 里程碑卡 + 重点任务） |
| ![项目概览 Light](ui-reference/v3/project-board-overview-light.png) | `project-board-overview-light.png`：项目概览浅色基准 |
| ![项目看板视图](ui-reference/v3/project-board-kanban.png) | `project-board-kanban.png`：五列看板视图与状态语义克制表达 |
| ![主管汇报 Dark](ui-reference/v3/comm-supervisor-report-dark.png) | `comm-supervisor-report-dark.png`：沟通模式默认页（置顶简报卡 + 无旧芯片主标题） |
| ![群聊空态](ui-reference/v3/comm-groups-empty.png) | `comm-groups-empty.png`：群聊默认空态与新建入口 |
| ![24 预设头像弹窗](ui-reference/v3/comm-avatar-picker.png) | `comm-avatar-picker.png`：12 Bot 圆角方 / 12 人类正圆 + 6 套低饱和底色 + 上传/重置 |
| ![外观与字体设置](ui-reference/v3/settings-appearance.png) | `settings-appearance.png`：4 组 12 分类设置中心与深/浅/跟随系统 |
| ![移动全局总览](ui-reference/v3/mobile-global-overview.png) | `mobile-global-overview.png`：移动 `390×844` 4-Tab 底栏与 26px 额度细条 |
| ![移动项目概览](ui-reference/v3/mobile-board-overview.png) | `mobile-board-overview.png`：移动项目顶栏与 `358×32` P-B 分段器 |
| ![移动主管汇报](ui-reference/v3/mobile-comm-supervisor.png) | `mobile-comm-supervisor.png`：移动沟通模式主管汇报视图 |
| ![移动设置首页](ui-reference/v3/mobile-settings-home.png) | `mobile-settings-home.png`：移动 4 组 12 分类设置导航首页 |

## 9. 验收命令

每次涉及 UI 布局、主题或文案的改动，须执行 `scripts/verify-ui-v3-visual.mjs`（`1440×900` 桌面 + `390×844` 移动，`0 console errors`、无横向滚动、几何/颜色/禁用文案断言）以及 `npm run verify:ui-real`；隔离视觉产物写至 `artifacts/ui-v3-qa/`。
