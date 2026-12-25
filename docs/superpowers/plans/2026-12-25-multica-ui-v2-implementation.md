---
status: canonical
version: 2.0
date: 2026-12-25
branch: fujisheng/feat-multica-ui-p01
base_commit: 3dd7bbd
spec: docs/superpowers/specs/2026-12-25-gamestudio-multica-ui-blueprint.md
---

# GameStudio × Multica UI v2 分阶段实施计划（Phase 0–4）

> **权威依据**：本实施计划对应 Owner 已正式批准的 [2026-12-25-gamestudio-multica-ui-blueprint.md](../specs/2026-12-25-gamestudio-multica-ui-blueprint.md)（v2.0，`3dd7bbd`），以及视觉与交互参考 `/Volumes/FData/MacStorage/Temporary/gamestudio/gamestudio-multica-preview.html`。严格保留 `1fe9316` 设置页整屏上移黑屏修复与 `4417594` v3.1 模型能力矩阵，保持 **0 核心功能删减**、**0 数据库迁移改动（`001..046`）**、**0 版本号变更**。

---

## 1. Wave 分批交付与边界

| Wave | 覆盖阶段 | 分支交付重点 | 退出门禁 |
| :--- | :--- | :--- | :--- |
| **Wave 1（当前）** | **Plan + Phase 0 + Phase 1** | 完整实施计划；Multica OKLCH 令牌、`0.5px` Retina 细线、超椭圆渐进圆角、CJK 排版与 10 级整数字号阶梯；桌面端 `V1Sidebar + Top Project Switcher + V1SettingsSidebar + AppShellCard` 外壳迁移；冷启动关闭强弹右栏；平台感知快捷键（修复 Windows `⌘` 文案） | `check-migrations` 46/46 · `build`（0 gallery chunks）· `typecheck` · 全量 `npm test` · `:3958` Playwright Light/Dark 实测（主画布 `≥ 1120px` / `≥ 78%`、0 error、0 溢出） |
| **Wave 2（后续）** | **Phase 2 + Phase 3** | Turn-Based 四段收件箱（`轮到你 / 推进中 / 新交付 / 稍后` + `全部项目 | 仅当前项目` + 2.5s 可撤销 Toast）；主管汇报 `SupervisorReportView` 移除 `max-h-[46%]` 巨型顶卡改用 1 行可折叠进度条；看板 5 视图 `PageHeader` 视觉对齐（`280px` 列 / 3 行克制卡）、任务报告/Wiki/游戏预览/机器人折叠树样式对齐；修正「项目设置」路由错跳 | 拍板/撤销端到端单测 · 双向同步断言 · 全量回归与逐页 Light/Dark 截图对比 |
| **Wave 3（后续）** | **Phase 4** | 移动端 `390×844` 顶部 Bottom-Sheet 项目切换器 + 4-Tab 底栏（`收件箱 / 看板 / 会话 / 预览`）+ **`更多`** 锚定浮层菜单（零新增 Capacitor 原生插件，保持 OTA `minNativeVersion=0.5.0`）；同步更新 `docs/art/ui-design-system.md`、`docs/_ledger/CONSTRAINTS.md`、`scripts/verify-ui-v3-visual.mjs` 几何断言 | `build && typecheck && test` · 桌面 `1440×900` + 移动 `390×844` 真机截图盲审验收 |

---

## 2. Phase 0–4 逐阶段文件清单与组件架构

### Phase 0：Multica OKLCH 令牌、Retina 细线、CJK 排版与 10 级字号（Wave 1 · Commit 2）

| 操作 | 文件路径 | 职责 |
| :--- | :--- | :--- |
| 新增 | `apps/web/src/styles/multica-tokens.css` | 精确 Light/Dark OKLCH 令牌、`*-soft`、`--page/surface/menu/floating-shadow`、圆角令牌、`@media (min-resolution: 2dppx)` `--gs-ring-w: 0.5px`、`.gs-ring-hairline*`、`.gs-hairline-*`、`@supports (corner-shape: superellipse(1.5))` `.gs-squircle`、CJK `font-synthesis: style` 与 `text-autospace`、10 级整数字号类 `.gs-type-*` |
| 修改 | `apps/web/src/main.tsx` | 在 `./index.css` 后导入 `./styles/multica-tokens.css` |
| 修改 | `apps/web/src/lib/themes.ts` | 仅将 `studio-quiet-dark` 与 `studio-quiet-light` 对齐到 Multica OKLCH 等价 sRGB hex（供 Electron `set_window_appearance`、Capacitor `StatusBar`、`hexToRgba` 与 WCAG 校验消费）；其余 32 套主题保持原样不动；`buildThemeCssVariables` 对全部 34 套主题统一输出全量 Multica CSS 变量（Quiet 直出精确 OKLCH，其余 32 套按 `t.*` 派生防白字白底/黑块） |
| 修改 | `apps/web/src/index.css` | 同步 `:root / html[data-theme="light"]` 与 `html[data-theme="dark"]` 默认 `--gs-*` 到新 Quiet 阶梯；保留 `html, body, #root { overflow: hidden; }`、`.gs-main-canvas { position: relative; }`、`.gs-switch-control { position: relative; }`（`1fe9316` 回归铁律）；桌面 `.gs-page` 底色切换至 `var(--app-shell, var(--gs-bg))`；亮色 `-webkit-font-smoothing: auto`、暗色 `antialiased` |
| 修改 | `apps/web/src/styles/v3/settings.css` | 能力矩阵 `.gs-matrix-cell-btn[data-tier="medium"|"high"]` 与 `.gs-matrix-row[data-preview="primary"]` 改用 `var(--brand, var(--gs-accent))`，适配 Multica 墨黑/瓷白 `--primary` 与蓝 `--brand` |
| 新增 | `apps/web/tests/multica-v2-phase0-tokens.test.ts` | 断言精确 OKLCH、`.gs-ring-hairline`、`superellipse(1.5)`、CJK 规则、明暗平滑切换、10 级字号、34 套主题键对齐与 `1fe9316` CSS 不变量 |

### Phase 1：桌面端外壳迁移 `V1Sidebar + AppShellCard`（Wave 1 · Commit 3）

| 操作 | 文件路径 | 职责 |
| :--- | :--- | :--- |
| 新增 | `apps/web/src/lib/platform-shortcuts.ts` | 平台感知快捷键辅助函数 `isApplePlatform`、`formatModKey`、`formatSendShortcutLabel`、`formatBackShortcut`（修复 Item 79 Windows 显示 `⌘`） |
| 修改 | `apps/web/src/lib/panel-layout.ts` | 更新桌面布局常量：`DEFAULT_LEFT_SIDEBAR_WIDTH = 246`、`MAX_LEFT_SIDEBAR_WIDTH = 320`、`DESKTOP_COLLAPSED_SIDEBAR_WIDTH = 52`、`DESKTOP_PROJECT_RAIL_WIDTH = 0`、`DESKTOP_UTILITY_RAIL_WIDTH = 0`、`DESKTOP_FIXED_CHROME_WIDTH = 0`；折叠态桌面 `leftWidth = 52` |
| 新增 | `apps/web/src/components/v3/shell/AppShellCard.tsx` | 主画布圆角浮卡（`margin: 8px 8px 8px 0`、`rounded-[12px]`、`.gs-squircle`、`bg-[var(--page-canvas)]`、`.gs-ring-hairline-page`、Win Electron 顶栏避让） |
| 新增 | `apps/web/src/components/v3/shell/ProjectSwitcherPopover.tsx` | 顶部悬浮项目切换 Popover（`--surface-raised`、`12px`、`.gs-ring-hairline-menu`、`搜索项目...`、真实项目列表+运行态/待拍板 pill/`✓`、`全部项目总览`、`+ 新建项目`、`Esc` 与外部点击关闭） |
| 新增 | `apps/web/src/components/v3/shell/V1SettingsSidebar.tsx` | 设置态左侧 4 组 12 分类导航（`← 返回工作区`、同步搜索框、`偏好 / 智能体 / 连接（低频）/ 工作室`、52px 折叠图标态） |
| 新增 | `apps/web/src/components/v3/shell/V1Sidebar.tsx` | 单一左栏（默认 `246px` / 折叠 `52px`；macOS Electron 顶部内收红绿灯安全留白；Zone 1 Project Switcher + 搜索 + 收起；Zone 2 `收件箱`［唯一数字角标］+ `全部项目`；Zone 3 单项目扁平可折展 `工作区 ▾` / `会话 ▾`［`+` 新建群聊］/ `机器人 ▸`［默认折叠+摘要］；Zone 4 安静单行 Footer［脉搏+额度摘要 · 设置 · 主题切换 · Owner 头像菜单］） |
| 修改 | `apps/web/src/components/AppShell.tsx` | 桌面端卸载旧五件套（`TitleBar` / `ProjectRail` / `ProjectSidebar` / `RightDockUtilityRail` / `BottomStatusBar`），改挂 `V1Sidebar + AppShellCard`（Windows Electron 保留最小顶拖拽条 `windows-titlebar`）；设置态透传 `externalSidebarNav` 与受控 `searchQuery` 给 `StudioSettingsView`；移动端保留原有 `MobileShellHeader / MobileTabBar / MobileShellOverlays` |
| 修改 | `apps/web/src/components/StudioSettingsView.tsx` | 支持 `externalSidebarNav`、`searchQuery`、`onSearchQueryChange` 受控模式，桌面端彻底消除双层侧栏 |
| 修改 | `apps/web/src/components/v3/global/GlobalOverviewView.tsx` | **移除冷启动自动弹出 `needs_you_queue` 右栏逻辑**；新增紧凑工作室工具栏（`全局调度 / 方案讨论室 / 工作流编排 / 创作工作室 / 成员模板与能力 / 用户与权限 / 节点与治理`）与 `+ 新建项目` 快捷按钮 |
| 修改 | `apps/web/src/components/v3/board/ProjectBoardHome.tsx` | 桌面与移动统一提供 5 视图切换（`概览 | 看板 | 列表 | 甘特 | 依赖`），桌面采用 `48px` Multica `PageHeader`（含 `预览` 与 `+ 新建任务` 按钮） |
| 修改 | `apps/web/src/components/SubscriptionQuotaEntry.tsx` | 新增 `variant="sidebar-footer"`（运行脉搏 + 紧凑额度/消耗摘要），默认 `variant="sidebar"` 行为不变 |
| 修改 | `apps/web/src/components/right-dock/RightDockHost.tsx` | 支持 `inShellCard` 模式无缝停靠在 `AppShellCard` 右侧（保留 18 种 Pane、调宽 `340..680px`、全宽切换与 `Esc` 关闭）；快捷键提示平台感知 |
| 修改 | `apps/web/src/components/v3/overlays/CommandPalette.tsx` | 补充工作室次级页静态入口（`方案讨论室 / 工作流编排 / 创作工作室 / 用户与权限 / 节点与治理`）与平台感知快捷键提示 |
| 修改 | `apps/web/src/components/v3/dock/RightDockEmptyState.tsx`、`TitleBar.tsx`、`ComposerSendButton.tsx`、`ReportInlineAnnotationLayer.tsx`、`ChatInlineQuoteComposer.tsx` | 全部可见快捷键提示切换至 `platform-shortcuts.ts` |
| 修改 | `apps/web/src/styles/v3/shell.css` | 新增 `.gs-v2-*` 壳体样式（仅消费 Multica 语义变量与 `--gs-*`） |
| 保留兼容（桌面卸载） | `ProjectRail.tsx`、`ProjectSidebar.tsx`、`ModeSwitcher.tsx`、`TitleBar.tsx`、`BottomStatusBar.tsx`、`GlobalSidebar.tsx`、`BoardSidebar.tsx`、`CommSidebar.tsx` | Wave 1 期间保留源码与导出以便隔离组件单测兼容与回溯；桌面端 `AppShell` 不再挂载。待 Wave 3 移动端与旧基线全部迁移后再评估归档或删除 |

### Phase 2：Turn-Based 四段收件箱与主管瘦身（Wave 2）

- 新增 `apps/web/src/lib/v3/inbox-sections.ts`：纯函数分类器，将 7 类 `NeedsYouSource`（`work_item`、`dispatch_decision`、`org_message`、`org_proposal`、`evolution`、`gate`、`blocker`）+ 进行中任务 + 新交付报告/构建 + 稍后/阻塞条目映射为 `轮到你 (needs_me)` / `推进中 (working)` / `新交付 (updates)` / `稍后 (waiting)`；支持 `all | current_project` Scope 过滤与 2.5s 撤销队列。
- 新增 `apps/web/src/components/v3/inbox/TurnBasedInboxView.tsx`：替代桌面 `QuickTriageView` 与 `InboxView` 双入口重叠；行内 1 键拍板/确认/延后 + 右侧按需滑出完整上下文（工单/决策/门禁/报告）。
- 修改 `apps/web/src/components/v3/comm/SupervisorReportView.tsx` 与 `SupervisorBriefCard.tsx`：移除 `max-h-[46%]` 静态巨卡，替换为 `36px` 单行可折叠进度条（`M2 冲刺 · 78% · 2 运行中 · 3 待拍板 [展开简报]`），对话与内联决策/成果卡居中自然流动。

### Phase 3：一等工作区打磨与项目设置路由修正（Wave 2）

- 对齐 `ProjectTaskKanbanBoard.tsx`（`280px` 看板列、`rounded-[16px]`、`--board-column-bg`、3 行克制卡密度、`36–38px` 列表行，批量清理/恢复收进 `⋯` 菜单）。
- 对齐 `ProjectTaskReportsView.tsx`（左 `272px` 目录 + 右沉浸式正文、划词批注高亮、Diff/预览链接按需滑出右栏）。
- 对齐 `ProjectKnowledgeBaseView.tsx`（复用 `248px` 独立文档树栏，保留 6 分类、6 文档型、三账本、划词批注与目录标准化）。
- 对齐 `ProjectTeamPanel.tsx`（6 子 Tab 全保留 + 项目能力 `skills`）、`StudioSettingsView.tsx`（v3.1 能力矩阵细线与配色微调）。
- 修正「项目设置」路由：项目菜单 `⋯ → 项目设置` 直达当前项目作用域配置（`settings` 定位到项目级自动化/组织/目录锚点），不再误跳全局 `general`。

### Phase 4：移动端 `390×844` 与基线文档更新（Wave 3）

- 修改 `apps/web/src/components/v3/shell/MobileShell.tsx`、`MobileTabBar.tsx`、`MobileProjectHeader.tsx`：
  - 顶栏 `44px`：可点击 `[徽标 当前项目名 ▾]` 项目切换胶囊（他项待办小琥珀点）弹出 Bottom-Sheet 项目切换面板。
  - 底栏 5 等分：`收件箱`（唯一数字角标）、`看板`、`会话`、`预览` + `更多` 锚定浮层菜单（`任务报告 / Wiki 文档 / 机器人与团队 / 全部项目总览 / 设置与能力矩阵`）。
- 保持零新增 Capacitor 原生插件与 OTA `minNativeVersion=0.5.0`。
- 更新 `docs/art/ui-design-system.md`、`docs/_ledger/CONSTRAINTS.md` 与 `scripts/verify-ui-v3-visual.mjs` 几何断言至 v2 契约。

---

## 3. CSS 变量与兼容契约

### 3.1 Multica OKLCH 令牌（精确提取值）

| 令牌 | Light Mode | Dark Mode | 兼容 `--gs-*` 映射 |
| :--- | :--- | :--- | :--- |
| `--app-shell` | `oklch(0.952 0.002 286.375)` (`#efeff0`) | `oklch(0.135 0.005 285.823)` (`#08080a`) | `--gs-bg` / `--gs-rail` |
| `--sidebar` | `oklch(0.978 0.001 286.375)` (`#f8f8f8`) | `oklch(0.154 0.005 285.823)` (`#0c0c0e`) | `--gs-sidebar` / `--gs-shell-frame` |
| `--page-canvas` | `oklch(0.992 0 0)` (`#fcfcfc`) | `oklch(0.168 0.005 285.823)` (`#0f0f11`) | `--gs-surface` |
| `--surface` | `oklch(1 0 0)` (`#ffffff`) | `oklch(0.205 0.006 285.885)` (`#17171a`) | `--gs-card` / `--gs-surface-subtle` |
| `--surface-raised` | `oklch(1 0 0)` (`#ffffff`) | `oklch(0.248 0.007 285.885)` (`#212124`) | `--gs-surface-elevated` |
| `--surface-hover` | `oklch(0.962 0.002 286.375)` (`#f2f2f4`) | `oklch(0.286 0.006 286.033)` (`#2a2a2d`) | `--gs-surface-hover` |
| `--surface-selected` | `oklch(0.945 0.002 286.375)` (`#ececee`) | `oklch(0.308 0.006 286.033)` (`#2f2f33`) | — |
| `--sidebar-accent` | `oklch(0.922 0.003 286.375)` (`#e5e5e7`) | `oklch(0.286 0.006 286.033)` (`#2a2a2d`) | `--gs-sidebar-active` |
| `--foreground` | `oklch(0.265 0.005 285.823)` (`#252528`) | `oklch(0.945 0.004 286)` (`#ececef`) | `--gs-text` / `--gs-text-primary` |
| `--muted-foreground` | `oklch(0.495 0.012 285.938)` (`#616169`) | `oklch(0.705 0.015 286.067)` (`#9f9fa9`) | `--gs-text-muted` |
| `--faint-foreground` | `oklch(0.598 0.012 285.938)` (`#7f7f87`) | `oklch(0.60 0.015 286.067)` (`#7f7f89`) | `--gs-text-subtle` |
| `--border` | `oklch(0 0 0 / 6%)` | `oklch(1 0 0 / 6%)` | `--gs-hairline` |
| `--surface-border` | `oklch(0 0 0 / 8%)` | `oklch(1 0 0 / 8%)` | `--gs-border` |
| `--sidebar-border` | `oklch(0 0 0 / 6.5%)` | `oklch(1 0 0 / 7%)` | — |
| `--page-border` | `color-mix(in oklab, var(--surface-border), var(--foreground) 2%)` | 同左 | — |
| `--primary` | `oklch(0.21 0.006 285.885)` (`#18181b`) | `oklch(0.92 0.004 286.32)` (`#e4e4e7`) | `--gs-accent` |
| `--primary-foreground` | `oklch(0.985 0 0)` (`#fafafa`) | `oklch(0.21 0.006 285.885)` (`#18181b`) | `--gs-accent-fg` |
| `--brand` | `oklch(0.5608 0.1945 256.41)` (`#0070e3`) | `oklch(0.65 0.16 255)` (`#4390ee`) | `--gs-accent-text` / `--gs-ring` / `--gs-code-text` |
| `--success` | `oklch(0.485 0.15 145)` (`#06731e`) | `oklch(0.72 0.15 145)` (`#61bd67`) | `--gs-success` |
| `--warning` | `oklch(0.495 0.145 72)` (`#924f00`) | `oklch(0.79 0.145 78)` (`#edae3b`) | `--gs-warning` |
| `--status-in-progress` | `oklch(0.79 0.165 80)` (`#f1ac00`) | `oklch(0.79 0.145 78)` (`#edae3b`) | — |
| `--info` | `oklch(0.485 0.18 250)` (`#005ebf`) | `oklch(0.74 0.16 250)` (`#50b0ff`) | `--gs-info` |
| `--destructive` | `oklch(0.515 0.22 27.325)` (`#c70006`) | `oklch(0.73 0.18 22.216)` (`#ff7172`) | `--gs-danger` |
| `--category` | `oklch(0.485 0.22 293)` (`#6a31cc`) | `oklch(0.76 0.17 293)` (`#b699ff`) | — |
| `--priority-high` | `oklch(0.68 0.18 50)` (`#ec6f00`) | `oklch(0.72 0.17 50)` (`#f67f2f`) | — |

### 3.2 其余 32 套主题与原生壳兼容

- `preset.tokens.*` 保持标准 sRGB `#rrggbb` 十六进制，确保 Electron `set_window_appearance(bgHex, titleBarBgHex)`、Capacitor `StatusBar`、`hexToRgba` 及 WCAG 对比度单测零破坏。
- `buildThemeCssVariables(preset)` 对全部 34 套主题输出完全一致的变量键集合（含全部 `--gs-*` 与 Multica 变量），非 Quiet 主题从 `t.*` 自动派生 `--app-shell`、`--page-canvas`、`--surface-raised`、`--brand` 等变量，确保切换任意主题均无白字白底或黑块。

### 3.3 10 级整数字号阶梯与排版不变量

- `micro 11/15` · `caption 12/16` · `label 13/18` · `body 14/20` · `body-lg 15/22` · `title-sm 16/24` · `title 18/28 (-0.01em)` · `title-lg 20/28 (-0.015em)` · `display-sm 24/32 (-0.02em)` · `display 36/40 (-0.025em)`。
- 保留 `1fe9316` 铁律：`html, body, #root { overflow: hidden; }`、`.gs-main-canvas { position: relative; }`、`.gs-switch-control { position: relative; }`。

---

## 4. 路由与状态完整映射（0 功能丢失）

| 域 | 原始标识 | Wave 1 路由归属 | Wave 2/3 增强 |
| :--- | :--- | :--- | :--- |
| `StudioTab` (17) | `global_home`, `global_board` | `V1Sidebar` → `全部项目` / Popover → `全部项目总览` | — |
| | `triage`, `inbox` | `V1Sidebar` → `收件箱`（唯一数字角标） | Phase 2 统一为 Turn-Based 4 段收件箱 |
| | `chat` | 顶部 Project Switcher 选中项目 → `工作区 / 会话 / 机器人` | Phase 2/3 细节打磨 |
| | `settings` | Footer ⚙ / 头像菜单 → `V1SettingsSidebar`（4 组 12 分类） | — |
| | `global_chat`, `discussions`, `workflows`, `studio`, `member_templates`, `capabilities`, `users`, `nodes` | `全部项目` 工具栏 + `⌘K / Ctrl+K` 命令面板 | — |
| | `board`, `chats`, `dashboard` | 保留路由兼容，`⌘K` 可达；主入口归并至项目 `任务看板` 与 `会话` | — |
| `ProjectViewMode` (9) | `overview`, `board` | `工作区` → `任务看板`（页眉 5 视图切换） | Phase 3 Multica 列/卡排版 |
| | `reports` | `工作区` → `任务报告` | Phase 3 阅读栏排版 |
| | `knowledge` | `工作区` → `Wiki 文档` | Phase 3 树栏排版 |
| | `preview` | `工作区` → `游戏预览`（右栏并排，支持全宽） | — |
| | `comm`, `chat` | `会话` → `主管 · <名>` / 群聊列表 / `+` 新建群聊 | Phase 2 单行进度条 |
| | `team`, `skills` | 折叠 `机器人` 展开后 → `团队 · 模板与排班`（6 子 Tab）/ `项目能力与插件` | — |
| `BoardView` (5) | `overview`, `kanban`, `list`, `gantt`, `dependency` | `ProjectBoardHome` 桌面/移动统一 5 视图分段器 | Phase 3 细节对齐 |
| `TeamSectionTab` (6) | `members`, `org_graph`, `proposals`, `costs`, `automations`, `channels` | `ProjectTeamPanel` 顶子 Tab（`costs` 从 Footer 额度环亦可达） | — |
| `RightDock` (18) | 全部 18 种内置 Pane | `RightDockHost inShellCard` 冷启动关闭、按需滑出（`340..680px`、`Esc` 关闭） | — |
| `SettingsSection` (12) | 4 组 12 分类 | `V1SettingsSidebar`（含 `CLI 与模型` v3.1 能力矩阵） | Phase 3 项目设置作用域修正 |

---

## 5. 测试迁移清单

### Wave 1 必迁 / 新增

- **新增**：
  - `apps/web/tests/multica-v2-phase0-tokens.test.ts`
  - `apps/web/tests/multica-v2-wave1-shell.test.tsx`
- **Phase 0 令牌断言同步**：
  - `apps/web/tests/ui-v3-theme-quiet.test.ts`
  - `apps/web/tests/graphite-palette-and-worker-stream.test.tsx`
  - `apps/web/tests/theme-system-and-flat-ui.test.tsx`
  - `apps/web/tests/windows-titlebar-integration.test.tsx`
- **Phase 1 桌面外壳断言同步**（保留全部业务语义断言，仅更新项目切换/全局/设置/右栏触发路径）：
  - `apps/web/tests/ui-v3-shell-geometry.test.tsx`
  - `apps/web/tests/visual-redesign-v3.test.tsx`
  - `apps/web/tests/settings-information-architecture.test.tsx`
  - `apps/web/tests/studio-global-workspace.test.tsx`
  - `apps/web/tests/subscription-usage.test.tsx`
  - `apps/web/tests/chat-navigation-pagination.test.tsx`
  - `apps/web/tests/product-ux-review-v2.test.tsx`
  - `apps/web/tests/navigation-back-and-breadcrumb.test.tsx`
  - `apps/web/tests/status-signal-system.test.tsx`
  - `apps/web/tests/task-card-consistency-and-routing.test.tsx`
  - `apps/web/tests/motion-system.test.tsx`
  - `apps/web/tests/web-app.test.tsx`
  - `apps/web/tests/worker-live-chat-ui.test.tsx`
  - `apps/web/tests/worker-session-redesign.test.tsx`
  - `apps/web/tests/inspector-ia-and-redesign.test.tsx`
  - `apps/web/tests/execution-drawer-state.test.tsx`
  - `apps/web/tests/right-dock-extensible-tabs.test.tsx`
  - `apps/web/tests/right-dock-preview-utility.test.tsx`
  - `apps/web/tests/conversation-card-streamlining.test.tsx`
  - `apps/web/tests/cross-cli-collaboration-ui.test.tsx`
  - `apps/web/tests/execution-inspector-current-task.test.tsx`
  - `apps/web/tests/inspector-single-task-focus.test.tsx`
  - `apps/web/tests/preview-right-dock-hyperlink.test.tsx`
  - `apps/web/tests/report-diff-inspector.test.tsx`
  - `apps/web/tests/item34-mobile-adaptation.test.tsx`
  - `apps/web/tests/ui-v3-dock-panes.test.tsx`
- **Regression 强守卫**：
  - `apps/web/tests/settings-viewport-switch-regression.test.tsx`（`1fe9316`）
  - `apps/web/tests/model-capability-matrix-ui.test.tsx`（v3.1）

### Wave 2 / 3 后续迁移

- Phase 2：Turn-Based 四段收件箱单测（分类器 + 撤销 Toast + Scope 切换）与 `SupervisorReportView` 单行进度条断言。
- Phase 3：看板 5 视图 `PageHeader` 与项目设置作用域跳转单测。
- Phase 4：移动端 `390×844` Bottom-Sheet 项目切换器 + 4-Tab/`更多` 浮层单测；更新 `scripts/verify-ui-v3-visual.mjs` `GEOMETRY_SPEC`。
