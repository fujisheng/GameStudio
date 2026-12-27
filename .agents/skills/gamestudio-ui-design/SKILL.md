---
name: gamestudio-ui-design
description: GameStudio UI 设计规范 v8.0（7 域 3+1 空间架构 + 左上「全部项目」作用域切换 + 独立「任务/看板」拆分 + Orca 机器人会话树 + 纯化文档 + 单「+」输入框与右缘覆盖大纲 + Style v4，基于 Multica OKLCH 令牌）。修改前端样式或组件布局时必读。
---

# GameStudio UI 设计与视觉规范（v8.0 · 7 域 `3+1` 空间架构 + Style v4）

## 1. 必读设计基线
- 现行权威规范：[ui-design-system.md](docs/art/ui-design-system.md)（v8.0，canonical，`supersedes: 7.0`）
- 硬约束账本：[CONSTRAINTS.md](docs/_ledger/CONSTRAINTS.md)（第 1、4 节）
- > 历史迁移注记（已废弃）：旧 v4.0 五件套外壳、v5.0/v6.x `V1Sidebar (246px)`、v7.0 6 域合并「工作」+ 底部 `v1-nav-all-projects` + `kanban-column-needs_you` / `ProjectNeedsYouStrip` + 顶栏外露芯片墙均已 `superseded`，严禁复现。

## 2. 不可违背的 v8.0 `3+1` 外壳、7 域 IA 与核心契约
1. **全出血 `3+1` 空间几何（`--app-shell` → `--sidebar` → `--page-canvas` + `0.5px` Retina 细线）**：
   - **Col 1 纯图标域导航轨（`col1-rail`）**：默认 **`52px`**，可选切换 **`180px`** 紧凑文字轨（`⌘⇧\` / `Ctrl+Shift+\`），永不隐藏；**确定性自动折叠**：`col4Open && vw <= 1680` 时自动 `180 → 52px`；`1280×800` 下 **7 项域导航零垂直滚动**；macOS 顶内收 `36px`，Win/Linux 位于 `32px` 拖拽条下；激活仅 `--sidebar-accent` 柔底，**进入设置态全程驻留**。
   - **Col 2 统一上下文主列表（`col2-list`）**：默认 **`260px`**（拖拽 `220..320px`），一键折叠至 **`0px`**（`[◧]` / `⌘B` / `Ctrl+B`）；独立全宽「看板」进入时默认自动收起 Col 2。各域共用 4 槽模板（`44px` 标题头 + `32px` `/` 搜索 + `28px` 无框筛排 + 分组列表，激活项仅 `--surface-selected` 柔底 + 字重 `600`）。
   - **Col 3 主画布（`col3-canvas` / `.gs-main-canvas`）**：`flex-1`，舒适下限 **`520px`**（绝对兜底 `340px`）；`1440×900` 默认 **`1128px / 78.3%`**、`3+1` 全开 **`728px`**（Col 4 `400px`）；全站统一显式 **`h-[48px]`** `PageHeader`（禁用 `h-12`）。
   - **Col 4 按需 RightDock（`col4-dock`）**：**冷启动默认关闭**，按需打开 **`400px`**（`320..680px`，Win 无框下限 `340px`，`≤1280px` 默认 `360px`），统一 `48px` 外壳头（`[↗][↺][⋯][×]`），保留全部 **20 类内置 Pane**（`project_overview` 为 **`运行中控台`**）。
2. **Col 1 精确清点（Zone A 2 + Zone B 7 + Zone C）与角标唯一性**：
   - **Zone A**：**左上项目切换器**（置顶 **`全部项目`** 单一作用域开关，切换后严格保留当前所在域，角标对齐单项目角标列；**禁底部 `v1-nav-all-projects`**）+ 全局搜索（`⌘K`）。
   - **Zone B（严格 7 核心项目域）**：`收件箱`（**全站唯一数字角标 `v1-nav-inbox-badge`**，仅计 `轮到你`）· `会话`（`6px` `--brand` 点）· **`任务`** · **`看板`** · `文档` · `团队与治理`（`6px` `--warning` 提案点）· `游戏预览`（`6px` `--success` 点，严格 `C1` 零双高亮）。
   - **Zone C（`mt-auto`）**：内置浏览器 · 执行轨迹与队列 · 通知中心（**仅 `6px` `--brand` 圆点，禁数字角标**）· 设置与模型矩阵（Col 1 驻留）· 展开/收起图标轨 · Owner 头像菜单。
3. **v8.0 关键 IA 升级与 6 处假嵌套侧栏清零**：
   - 保持报告 / Wiki / 能力 / 讨论 / 会话 / 设置零内层假侧栏。
   - **去重 `收件箱`**：单项目/全局严格由左上项目切换器驱动，**零内部重复项目筛选**；桌面 Col 2 展开时 Col 3 顶栏仅保留不重复的排序/上下文控制。
   - **Orca 风格 `会话` 树**：0 群聊隐藏空头，机器人节点下嵌套主聊天 + 运行中/已完成子 Worker（桌面 `28px` 头像右下 `12px`/`9px` 运行环）；4 场景统一 `<UnifiedChatHeader/Stream/Composer />`（**单 `[+]` 触发钮** 收敛附件/@/命令/模式，零多余外露按钮，`0px` 误差）+ 右缘 **`16px` 绝对定位刻度大纲**（`ChatTurnMinimapOutline`，悬停左弹零布局抖动、零 `backdrop-filter`）。
   - **独立 `任务`（IssueStudio 主从详情）**：Col 2 `全部任务` 支持父子任务/子工单嵌套与统一 `·` 分隔；Col 3 隐藏 `← 返回看板`，Row 1 单一实心主流程钮，Row 2 四轻页签（`总纲 | 技术方案 | 执行过程 | 交付报告`），内联 `32px` stepper + 右缘 `16px` 标题刻度大纲（`TaskDocMinimapOutline`）。
   - **独立全宽 4 列 `看板`**：自动收起 Col 2，4 列贴底零死区；**彻底移除 `kanban-column-needs_you` 与 `ProjectNeedsYouStrip`**，仅当项目待确认 `>0` 时于页眉渲染无框 `● 待确认 N ↗` 直达收件箱；卡片微分隔符统一为 `·`。
   - **纯化 `文档`（5+1 长期资产桶）**：聚合核心三账本/策划/程序/美术（`DESIGN.md` 归美术）/QA + 归档（`[🛡️]` 治理），**零任务报告**；单下拉筛选收敛，**全站禁外露多芯片筛选墙**。
   - **`团队与治理` / 设置**：项目内就地配置与能力库下拉收敛；保留 `orgMode` 与 `DeleteProjectConfirmDialog`。
4. **固定页眉工具簇 `[🌐][▶][+][◫]` 与 `C1–C8` 超链接契约**：
   - Col 3 页眉最右固定 `[🌐 browser]` · `[▶ preview]` · **`[+ header-tool-launcher]`（左键直开工具菜单）** · `[◫ dock-toggle]`；保留 `C1–C8`。
5. **动态 Windows `138px` 无框安全区路由**：
   - 非 macOS Electron 启用 `--gs-nonmac-electron-inset-r: 138px`；`data-col4-open="false"` → Col 3 顶栏；`data-col4-open="true"` → 迁移至 Col 4 顶栏（`minWidth ≥ 340px`）。
6. **L1–L4 语法、图标优先与 6 条反神秘肉护栏**：
   - 按钮高度 `⊆ {24, 28, 32, 48}`、中心 Y 极差 `≤ 4px`、L4 `≤ 4` 汉字且每屏 `≤ 1` 枚；平台感知快捷键；严守 6 条反神秘肉护栏。
7. **移动端（`390×844`）对齐**：
   - `44px` `MobileProjectHeader` Bottom-Sheet 切换器（**`comm` 列表页隐藏重复外部放大镜**，详情页单返回钮且 `/profile` 请求 `<=2`）+ 5 等分 `MobileTabBar`（**`收件箱`［唯一数字角标］/ `会话` / `任务` / `预览` / `更多`**）+ **零桌面 `right-dock-utility-cluster` 泄漏** + `MobileMorePopover` + 单一 LIFO `MobileHyperlinkSheet`，OTA `minNativeVersion=0.5.0`。

## 3. 令牌、Style v4 三铁律、历史不变量与 v8 自动化门禁
- 仅消费 `multica-tokens.css` 与 `themes.ts`（34 套主题）；10 级整数字号阶梯（**零半像素字号、零 `<11px` 字号、零 `backdrop-filter`、零 `BANNED_HEXES`**）；24 款几何预设头像；禁旧文案。
- **Style Unification v4 永久三铁律**：① 零左竖条 / 弯角标签栏；② 零杂散带框按钮；③ 去胶囊化单行极简信息密度。
- **保留历史不变量**：`1fe9316` CSS 防黑屏不变量（`scrollDelta=0` / `heightDelta=0`）与 `4417594` v3.1 模型池 + 能力矩阵不变量。
- **验收门禁**：`node scripts/verify-ui-v3-visual.mjs --static-gates`（**7 项静态规则全量零命中**）+ `--self-test --port 3987` & `npm run verify:ui-real`：含 Style v4 + **5 项 `3+1` 门禁**（`col1:rail-width`、`col2:unified-no-nested-sidebar`、`col3:canvas-ratio`、`dock:left-click-tool-launcher`、`win:dynamic-138px-inset`）+ **4 项 v8 DOM 门禁**（**`composer:single-plus-trigger`**、**`outline:overlay-zero-layout-shift`**、**`mobile:no-desktop-dock-cluster`**、**`filters:no-exposed-chip-wall`**）。
