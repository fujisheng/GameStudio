---
status: canonical
version: 7.0
supersedes: 6.1
---

# GameStudio UI 设计规范与基准参考（v7.0 · 3+1 空间架构与纯图标优先系统）

本文档定义 GameStudio 桌面端、Web 端与移动端的唯一现行 UI 视觉、全出血 `3+1` 外壳几何、Col 1 纯图标轨、统一 Col 2 上下文主列表、58 处图标优先替换方向与 6 条反神秘肉护栏、Style Unification v4 永久三铁律与严格 `C1–C8` 三栏超链接规范，正式升级为 **v7.0（`3+1` Spatial Architecture & Icon-First System，继承 Unified UI v3 / Multica OKLCH 令牌与 Style v4 三铁律）**。前期全量 IA 审计与设计基线见 `/Volumes/FData/MacStorage/Temporary/gamestudio/layout-3col-v5/` 下 `01-complete-ia-cohesion-audit.md` 与 `02-3plus1-spatial-icon-system.md`。

> **历史迁移注记（已废弃 / superseded）**：旧 v4.0 五件套外壳（`TitleBar 32px`、`ProjectRail 56px`、`ProjectSidebar 268px`、`P-B 50/50` 硬切、`UtilityRail 40px`、`BottomStatusBar 26px`）、v5.0/v6.0/v6.1 两栏宽侧栏（`V1Sidebar 246px` + `AppShellCard` 衍生的 6 处假嵌套内层侧栏与 `V1SettingsSidebar` 整栏劫持替换）、`[⊞]` 有 Tab 时的 Alt+点击 / 右键暗门陷阱、冷启动自动强弹右栏、主管页 `max-h-[46%]` 巨型静态顶卡、Linear 信号条优先级，以及旧移动端 `358×32` P-B 分段条与「总览 / 项目 / 拍板 / 我的」4-Tab 布局均已 **废弃（superseded）**，严禁作为现行约束或在新代码中复现。`docs/art/ui-reference/v3/` 下截图仅作历史归档参考。

## 1. 桌面 `3+1` 全出血空间几何与响应式状态机（`1440×900` 基准）

采用**全出血三阶 OKLCH 表面架构**（`--app-shell` → `--sidebar` → `--page-canvas`），消除外圈 `8px` 空隙浪费与 6 处页内假嵌套侧栏，列间仅以 Retina `0.5px` 细竖线（`.gs-hairline-r` / `--gs-ring-w`）分隔，实现 **0 活跃功能删减**（146 项全量盘点 = 130 活跃/复活 + 16 死代码显式退役）：

| 列 | 组件 / 选择器 | 默认宽度 | 拖拽 / 调整范围与折叠态 | 底色令牌 / 分隔 | 核心职责 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Col 1** | 纯图标域导航轨（`col1-rail` / `[data-3plus1-col="1"]`） | **`52px`** | 双档开关：**`52px`** ↔ **`180px`**（紧凑文字轨，`⌘⇧\` / `Ctrl+Shift+\`）；永不完全隐藏（最低 `52px`）；**确定性自动折叠：`col4Open && vw <= 1680` 时 `180 → 52px`** | `--app-shell` + `.gs-hairline-r` (`--sidebar-border`) | Zone A（2 项）+ Zone B（严格 6 核心项目域）+ Zone C（工作室与系统工具）；**进入设置时全程驻留不消失**；`1280×800` 垂直预算 `684px < 800px`（**零垂直滚动**）。 |
| **Col 2** | 统一上下文主列表（`col2-list` / `[data-3plus1-col="2"]`） | **`260px`** | 可拖拽 **`220..320px`**（`PanelResizeHandle`）；一键折叠至 **`0px`**（`[◧]` 或 `⌘B` / `Ctrl+B`，Col 3 左端亮 `[◧]` 唤回钮） | `--sidebar` + `.gs-hairline-r` (`--sidebar-border`) | 通用 **4 槽式** `ContextualMasterListShell`（`44px` 标题头 + `32px` `/` 内凹搜索 + `28px` 无框筛排栏 + 分组滚动列表）；彻底消除全部 6 处假嵌套内层侧栏。 |
| **Col 3** | 主工作 / 详情画布（`col3-canvas` / `.gs-main-canvas`） | **`flex-1`** | 舒适下限 **`520px`**（`≥ 1024px`）；绝对兜底下限 `340px` | `--page-canvas`（Col 4 开启时右接 `.gs-hairline-r`） | 承载全站显式 **`h-[48px]`** `PageHeader`（禁 `h-12`），最右端常驻 **`[🌐][▶][+][◫]`** 4 枚无框工具簇；默认态 `1128px / 78.3%`。 |
| **Col 4** | 按需右侧停靠栏（`col4-dock` / `RightDockHost`） | **冷启动关闭 `0px`**；打开 **`400px`** | **`320..680px`**（Windows 无框安全内收态下限 **`340px`**；`≤ 1280px` 默认 `360px`） | `--page-canvas`（`border-left` `0.5px` `--border`） | 并排占流停靠（non-overlay flex），统一 `48px` 单层外壳头（`[↗] [↺] [⋯] [×]`）；完整保留 **20 类内置 Pane**（含 `knowledge_doc`，并将 `project_overview` 更名为 **`运行中控台`**）与 7 枚伴随快切图标。 |

### 1.1 `Col 1` 几何、平台顶距与 `180 → 52px` 确定性自动折叠

- **平台顶距**：macOS Electron 预留 **`36px`** 原生红绿灯安全留白（`mac-traffic-light-inset`）；Windows/Linux 无框 Electron 位于 `32px` 顶拖拽条下方（`padding-top: 6px`）；Web 端 `padding-top: 8px`。
- **命中热区与字形**：单枚图标热区 **`36×36px`**（`.gs-squircle`，`radius: 8px`，居中对齐于 `52px` 轨内）；字形 `18×18px`，`strokeWidth: 1.65`（未激活）/ `1.85`（激活）。
- **激活语法（严守 Style v4）**：**仅**柔和中性圆角方块填充 **`background: var(--sidebar-accent); color: var(--sidebar-accent-foreground);`**（`radius: 8px`），零左竖条、零弯角标签栏、零外发光。悬停 `--surface-hover`，停驻 `120ms` 右侧弹出 `StudioTooltip`（含平台感知快捷键）。
- **垂直高度预算（`1280×800`）**：`36 + 78 (Zone A) + 17 + 236 (Zone B: 6×36+5×4) + flex-1 (≥116) + 17 + 264 (Zone C) + 12 = 684px < 800px`——**零垂直溢出**。
- **`180px` 展开文字轨自动折叠**：当 `viewportWidth <= 1680 && col4Open` 时，状态机立即将 Col 1 从 **`180px → 52px`**（释放 `128px` 给 Col 3/4），同时保留 `col1UserPrefExpanded = true`；Col 4 关闭且用户未手动改写偏好时自动恢复 `180px`。

### 1.2 核心像素预算与断点矩阵

- **`1440×900` 四种典型工作态**：
  - **默认 3-Col（Col 4 关闭）**：`52 + 260 + 1128 + 0 = 1440px`（`Col 3 = 1128px / 78.3%`，双项达标 `≥ 1120px` 与 `≥ 78%`，较旧 2 栏任务报告 `918px` 净增 **`+210px`**）。
  - **`3+1` 全开（4 栏同屏）**：`52 + 260 + 728 + 400 = 1440px`（`Col 3 = 728px`，较旧 2 栏任务报告 `536px` 净增 **`+192px`**，高于舒适下限 `520px` 达 `+208px`）。
  - **宽幅看板 / 预览（Col 2 折叠）**：`52 + 0 + 948 + 440 = 1440px`（`Col 3 = 948px / 65.8%`，并排容纳 3.2 列 `280px` 看板列 + `440px` 实时预览）；Col 4 关闭时极宽态为 `52 + 0 + 1388 + 0 = 1440px`（`96.4%`）。
  - **展开式 Col 1（`180px`，Col 4 关闭）**：`180 + 260 + 1000 + 0 = 1440px`（`69.4%`）；一旦打开 Col 4 即触发 `180 → 52px` 回到 `52 + 260 + 728 + 400`。

| 视口断点 | 布局模式 | Col 1 | Col 2 | Col 3（占比） | Col 4 | 自适应行为 |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| **`1920×1080`** | 展开 C1 + `3+1` | `180` | `260` | **`1000`** (`52.1%`) | `480` | `> 1680px` 无需自动折叠 Col 1；默认 3-Col 下 Col 3 达 `1608px` (`83.8%`)。 |
| **`1440×900`** | 3-Col 默认 | `52` | `260` | **`1128`** (`78.3%`) | `0` | 冷启动基准态，通过 `≥ 1120px` 与 `≥ 78%`。 |
| **`1440×900`** | `3+1` 全开 | `52` | `260` | **`728`** (`50.6%`) | `400` | 四栏互不遮挡，读报告看 Diff / 看板看预览无拥挤。 |
| **`1440×900`** | 宽幅 + 右栏 | `52` | `0` | **`948`** (`65.8%`) | `440` | `[◧]` 折叠 Col 2 释放 `260px`。 |
| **`1280×800`** | `3+1` 紧凑全开 | `52` | `240` | **`628`** (`49.1%`) | `360` | Col 2 紧缩 `-20px`、Col 4 收敛至 `360px`，保障 `Col 3 ≥ 520px` 且 Col 1 零滚动。 |
| **`1024×768`** | 窄桌面 + 右栏 | `52` | `0` | **`612`** (`59.8%`) | `360` | 依次自动折叠 Col 1（`180→52`）与 Col 2（`220→0`）。 |
| **`390×844`** | 移动端单列 | `0` | `0` | **`390`** (`100%`) | Sheet | `< 1024px` 切换至 `MobileProjectHeader 44px` + 5 等分 `MobileTabBar` + LIFO `MobileHyperlinkSheet`。 |

### 1.3 五级确定性溢出退让状态机（Overflow Priority Cascade）

1. **Tier 1**：`col1Mode === "expanded"` 且（`vw <= 1680 && col4Open` 或 `remainingCol3 < 520`）→ 临时折叠 `Col 1: 180px → 52px`（释放 `128px`），保留 `col1UserPrefExpanded`。
2. **Tier 2**：`remainingCol3 < 520 && col2Open` → `Col 2` 按 `desired → 240px → 220px` 阶梯压缩。
3. **Tier 3**：`remainingCol3 < 520 && col4Open` → `Col 4` 向 `minWidth`（Web/macOS `320px`，Windows 无框 `340px`）压缩。
4. **Tier 4**：仍 `< 520px && col2Open` → 自动折叠 `Col 2 → 0px`，Col 3 顶栏左端亮 `[◧]` 唤回钮。
5. **Tier 5**：`vw >= 1024` 极窄分屏允许退守硬底线 `340px`；`< 1024px` 切至移动单列壳体 + `MobileHyperlinkSheet`。窗口变宽或 Col 4 关闭后按 `Tier 4 → Tier 2 → Tier 1` 反向恢复用户偏好。

### 1.4 动态 Windows `138px` 无框窗口控制安全区路由

彻底根治 Windows 无框原生按钮（`— □ ×`，约 `138×32px`）覆盖最右列右上角 `[⋯]` / `[×]` 的碰撞缺陷：

```css
:root {
  --gs-win-caption-h: 32px;
  --gs-win-caption-w: 138px;
  --gs-nonmac-electron-inset-r: 0px;
}
html[data-desktop-shell="electron"]:not([data-desktop-platform="darwin"]) {
  --gs-nonmac-electron-inset-r: var(--gs-win-caption-w);
}
/* 唯一最右可见列动态路由：严禁两列同时预留，也严禁最右列漏预留 */
.gs-shell[data-col4-open="false"] .gs-col3-header,
.gs-v5-shell[data-col4-open="false"] .gs-v5-col3-header {
  padding-right: calc(12px + var(--gs-nonmac-electron-inset-r));
}
.gs-shell[data-col4-open="true"] .gs-col3-header,
.gs-v5-shell[data-col4-open="true"] .gs-v5-col3-header {
  padding-right: 12px; /* 额外安全内收清零为 0px */
}
.gs-shell[data-col4-open="true"] .gs-col4-header,
.gs-v5-shell[data-col4-open="true"] .gs-v5-col4-header {
  padding-right: calc(10px + var(--gs-nonmac-electron-inset-r));
}
```

- 顶栏空白区域声明 `-webkit-app-region: drag`，**全部**可点击按钮、标签、搜索框与 `[🌐][▶][+][◫]` 显式声明 `-webkit-app-region: no-drag`。
- 非 macOS Electron 下 Col 4 开启态强约束 `minWidth ≥ 340px`，确保缩放至最窄仍保留 `80px+` 标签可视区且与 `— □ ×` 零重叠。

## 2. Col 1 精确清点、6 处假嵌套侧栏清零与 8 大核心域规范

### 2.1 Col 1 精确图标清点（Zone A 2 + Zone B 6 + Zone C）

| 分区 | 项 / 域 | `StudioIcon` 键名（Lucide） | 快捷键（Mac / Win） | 点击行为与徽标规则 |
| :--- | :--- | :--- | :--- | :--- |
| **Zone A (2)** | 项目切换徽标 | `32×32` 徽标 + `chevrons-up-down` | `⌘P` / `Ctrl+P` | 弹 `280px` `ProjectSwitcherPopover`；切项目派发 `reconcile_project_scope` (`C2`)；他项有 `needs_me` 时仅亮 `6px` `--warning` 点 `project-switcher-other-pending-dot`。 |
| **Zone A** | 全局搜索与命令 | `search` (`Search`) | `⌘K` / `Ctrl+K` | 打开 `CommandPalette`（无常驻激活底、无圆点）。 |
| **Zone B (严格 6)** | 1. 收件箱 | `inbox` (`Inbox`) | `⌘1` / `Ctrl+1` | **全站唯一数字角标 `v1-nav-inbox-badge`**（仅计 `轮到你 / needs_me`，0 时隐藏，上限 `99+`，`tabular-nums`）。 |
| **Zone B** | 2. 会话 | `message` (`MessageSquare`) | `⌘2` / `Ctrl+2` | 切主管/群聊/1v1/Worker 实时会话；未读仅亮 `6px` `--brand` 圆点。 |
| **Zone B** | 3. 工作 | `kanban` (`SquareKanban`) | `⌘3` / `Ctrl+3` | 切工作项列表与 5 视图看板/任务详情。 |
| **Zone B** | 4. 文档 | `book-open` (`BookOpen`) | `⌘4` / `Ctrl+4` | 切统一文档中心（三账本/任务报告/创意方案/Wiki/过程产物归档）。 |
| **Zone B** | 5. 团队与能力 | `users` (`Users`) | `⌘5` / `Ctrl+5` | 切组织/能力/项目内就地配置；待审提案仅亮 `6px` `--warning` 圆点。 |
| **Zone B** | 6. 游戏预览 | `gamepad` (`Gamepad2`) | `⌘6` / `Ctrl+6` | **严格只切 Col 2 + Col 3（`C1` 零双高亮）**；推流中仅亮 `6px` `--success` 圆点。 |
| **Zone C (`mt-auto`)** | 内置浏览器 | `globe` (`Globe`) | `⌘⇧B` / `Ctrl+Shift+B` | 切换 Col 4 `browser` Pane（待接管 `--warning` 点 / 在线 `--success` 点）。 |
| **Zone C** | 执行轨迹与队列 | `activity` (`Activity`) | `⌘⇧T` / `Ctrl+Shift+T` | 切换 Col 4 `trace` / `global_queue` Pane（运行中 `--status-in-progress` 点 / 失败 `--destructive` 点）。 |
| **Zone C** | 工作室中心 | `grid-overview` (`LayoutGrid`) | `⌘0` / `Ctrl+0` | 切全部项目总览 + 全部 9 项工作室工具（含救回的 `通用能力库`）。 |
| **Zone C** | 通知中心 | `bell` (`Bell`) | `⌘⇧N` / `Ctrl+Shift+N` | 弹 `NotificationCenter` 瞬时事件流；未读**仅亮 `6px` `--brand` 圆点，严禁数字角标**。 |
| **Zone C** | 设置与模型矩阵 | `settings` (`Settings`) | `⌘,` / `Ctrl+,` | 切 4 组 12 分类设置与 v3.1 能力矩阵；**Col 1 全程驻留不消失**。 |
| **Zone C** | 展开/收起图标轨 | `panel-left-open` / `panel-left-close` | `⌘⇧\` / `Ctrl+Shift+\` | 在 `52px` 纯图标轨与 `180px` 紧凑文字轨间切换。 |
| **Zone C** | Owner 头像菜单 | `28×28` 正圆 `h01..h12` | — | 弹出 `account-menu-popover`（内含 `SubscriptionQuotaEntry` 额度脉搏、明暗主题快速切换与 34 主题入口、账户安全、重建重启与退出登录）。 |

> Zone A / B / C 间使用居中的 `24px` 宽 `0.5px` `--sidebar-border` 横细线分隔；绝无双数字角标与未激活强彩图标。

### 2.2 彻底消除全部 6 处假嵌套内层侧栏（+1 浮动轨）

| # | 原假嵌套内层侧栏 | 源码定位 | `3+1` 唯一归宿（零内层侧栏） |
| :-: | :--- | :--- | :--- |
| 1 | 报告列表内层侧栏（`268px`） | `ProjectTaskReportsView.tsx:2048` | 并入 **`文档` Col 2**（任务报告 / 创意方案 / 过程产物归档） |
| 2 | Wiki 树内层侧栏（`248px`） | `ProjectKnowledgeBaseView.tsx:1893` | 并入 **`文档` Col 2**（核心三账本 / 项目 Wiki） |
| 3 | 项目/全局能力分栏侧栏 | `ProjectCapabilitiesView.tsx:1529`（`gs-split-grid`） | **`团队与能力` / `工作室中心` Col 2 原位钻取** |
| 4 | 方案讨论室列表内层侧栏 | `DiscussionsView.tsx:454`（`gs-discussions-grid`） | **`工作室中心` Col 2 原位钻取** |
| 5 | ProMode 会话列表内层侧栏 | `ChatsView.tsx:86`（`220..300px`） | **`会话` Col 2**（借用主列表承载） |
| 6 | 设置态整栏劫持侧栏 | `V1SettingsSidebar.tsx` | **Col 1 全程驻留**，4×12 分类直接渲染在 **`设置` Col 2** |
| +1 | 浮动会话目录轨 `ChatOutlineNav` | `ProjectDispatcherChatView.tsx:4651` | 收敛为 Composer 右侧 **`chat-outline` 图标 Popover** |

### 2.3 统一 Col 2 四槽式模板与 8 大核心域规范

所有 8 大域共用 `ContextualMasterListShell`：**Slot 1 `44px` 标题头**（域标题 + 纯文字计数 + `2–3` 枚 `28×28` L1 无框图标）→ **Slot 2 `32px` `/` 单行内凹搜索** → **Slot 3 `28px` 无框纯文字筛选/排序行**（`.gs-hairline-b`）→ **Slot 4 分组滚动列表**（激活项**仅** `--surface-selected` 整面柔底 + 字重 `600`，零左竖条）。

1. **收件箱（`inbox`）**：将 7 类 `NeedsYouSource` 归并为 4 段 **`轮到你 (needs_me)` / `推进中 (working)` / `新交付 (updates)` / `稍后 (waiting)`**；顶部 `全部项目 | 仅当前项目` 筛选，行内快捷操作附 `2.5s` 可撤销 Toast。与 `NeedsYouQueuePane`（伴随队列）、`NotificationCenter`（瞬时系统事件流）和 `SupervisorBriefCard`（对话内一页简报）正交分工，消除四重重叠。
2. **会话（`message`）**：Col 2 统一平铺 **`项目主管 · 群聊频道 · 成员 1v1（复活 MemberSessionList 多会话树，替代降级 历史 ▾ 小下拉）· 运行中 Worker 实时会话`**；`DirectorDigestCard` 与 `SupervisorBriefCard` 合并数据源；主管页下方仅保留 1 行 **`36px`** 可折叠进度条（严禁巨型顶卡）。全站主管 / 群聊 / 成员 1v1 / Worker 4 场景复用 **`<UnifiedChatHeader />`（`48px` 桌面 / `44px` 移动）+ `<UnifiedMessageStream />`（`max-w-[760px]`）+ `<UnifiedChatComposer />`（`760×92px`, `radius=12px`, `barH=32px`, `28×28` 圆发送钮）**，几何误差 **`=== 0px`**。
3. **工作（`kanban`）**：Col 2 显示任务分组列表 + 聚焦筛选 + 运行中 Worker + `expandLinkedTickets` 开关。Col 3 `48px` `board-page-header` 承载 5 视图（`概览 / 看板 / 列表 / 甘特 / 依赖`，容器 `< 960px` 收起进度文本并退化为纯 `28×28` 图标、`< 860px` 紧凑内边距，确保与 `[🌐][▶][+][◫]` **`0px` 重叠**）。`WorkItemCard` 采用**无框等宽 `P0/P1/P2/P3` 优先级 + 4 行执行人防截断布局** + 零布局抖动悬停图标动作。点击任务行在 Col 3 进入 IssueStudio 任务详情（`48px` 面包屑 + `36px` 5 子 Tab：`详情 / 方案 / 报告 / 代码变更 / 执行轨迹`，行内琥珀虚下划线 + `💬 N`）。
4. **统一文档（`book-open`）**：Col 2 单一整合 **`核心三账本`（带 `[Lock]` 保护禁删）+ `任务报告` + `创意方案`（`ExplorePlan` 从任务报告归位）+ `项目 Wiki`（支持 `PUT/DELETE /api/projects/:id/knowledge/file` 就地编辑与受保护删除）+ `过程产物归档`（右上 `[shield-check]` `wiki-governance-toggle`）**。Col 3 保持 IssueStudio 极简阅读器：纯文本筛选/排序行、柔底激活行、琥珀虚下划线 + `💬 N` 批注、报告双行标题（`line-clamp-2`）、改动文件默认折叠 5 项 + `展开其余 N 个文件`（无左竖条激活文件行）、无左轨道 QA 摘要、移动端零多余中点（`·`）；`WikiFilterPopover` 在 `900px` 视口无裁剪；正文相对 `.md` 引用默认在 Col 4 打开 `knowledge_doc`。
5. **团队与能力（`users`）**：Col 2 清晰分组 **`团队协作`**（成员名录 / 组织架构图［`OrgGraphPanel` 0 胶囊 / 0 带框钮］/ 待审提案）/ **`能力与扩展`**（`ProjectCapabilitiesView` 原位钻取）/ **`项目配置`（项目内就地配置：自动化 / 成本与预算护栏 / 外部渠道 / 项目设置与目录体检［`orgMode`、`ProjectStructureStandardizationPanel`、`DeleteProjectConfirmDialog`］——严禁将用户踢出至全局设置）**。
6. **游戏预览（`gamepad`）**：Col 1 `gamepad` 为全尺寸试玩舞台唯一主入口（`C1` 零双高亮）；Col 2 承载 `Web / Unity / Custom` 预览源、视口预设与 Blind QA 截图；Header `[▶]` 固定语义为 Col 4 伴随预览。
7. **工作室中心（`grid-overview`）**：Col 2 列出 `全部项目`（`GlobalOverviewView` + 脉冲卡，点击同步 Project Switcher）+ **全部 9 项工作室工具**——`跨项目协作`（全部项目总览 / 全局调度 / 创作工作室 / 方案讨论室）与 `平台与治理`（工作流编排 / **救回原失踪的 `通用能力库` (`capabilities`)** / 角色模板库 / 节点与治理 / 用户与权限）。
8. **设置（`settings`）**：**Col 1 全程驻留**；Col 2 承载同步检索与 4 组 12 分类（`偏好`: 通用/外观与字体/账户与安全；`智能体`: CLI 与模型/调度与自动化/额度与订阅；`连接·低频`: 网络与中转/更新与分发/插件与扩展；`工作室`: 成员模板/工作室成员/外部渠道与桥接）。完整保留 **`4417594` v3.1 模型池 + 能力矩阵**（`ModelPickerModal`、`DispatchTagSandboxBar`、未选模型全站隐藏）；全局设置仅保留跨项目默认值并附项目配置深链。

### 2.4 固定 Col 3 页眉工具簇 `[🌐][▶][+][◫]` 与严格超链接契约（`C1–C8`）

- 全站主画布与 6 老工具页统一显式 **`h-[48px]`** `PageHeader`（禁 `h-12`），最右常驻 4 枚 L1 无框图标簇：
  - **`[🌐]`**（`header-tool-browser`）：开关/聚焦 Col 4 `browser`。
  - **`[▶]`**（`header-tool-preview`）：开关/聚焦 Col 4 `game_preview`（伴随预览）。
  - **`[+]`**（`header-tool-launcher`）：**无论右侧栏有 `0` 个还是多个 Tab，普通左键点击永远直接弹出工具启动器菜单**（根治旧 `[⊞]` Alt+点击 / 右键暗门陷阱），菜单直达：`连接器`、`协作轨迹`、**`运行中控台`**（由原 `project_overview`「执行概览」更名消除重名混淆）、`全局队列`、`待我拍板队列`、`插件面板`。
  - **`[◫]`**（`header-tool-dock-toggle`）：展开/收起 Col 4 RightDock。
- **`C1–C8` 三栏超链接契约**：`C1` Col 1 严格只切 Col 2/3 无双高亮；`C2` 切项目派发 `reconcile_project_scope`（清理旧 `project` 域 Tab、`game_preview` 同步 `projectId`、`global`/`utility` 保留）；`C3` Col 2 选择/筛选不扰 Col 4；`C4` 实体交叉引用/文件/相对 `.md`/外链一律开 Col 4（`knowledge_doc`、`createTab()` 新开标签）；`C5` `Right → Right` 链式压栈、仅 `↗ 在主区打开` 提升单实体至 Col 3 并仅关该单 Tab；`C6` reducer 强制 `resolveCanonicalSingletonKey`；`C7` 统一 `Esc` LIFO 退栈；`C8` 移动端 `< 1024px` 1:1 映射 `MobileHyperlinkSheet` LIFO 栈（`2/2 → 1/1 → closed`）。

## 3. L1–L4 控件语法、58 处图标优先替换方向与 6 条反神秘肉护栏

### 3.1 L1–L4 控件阶梯与平台快捷键

- **L1 无框纯图标（`IconActionButton`）**：`28×28`（紧凑 `24×24`），`radius: 6px`，`border: 0`，静默透明，悬停 `--surface-hover`，激活 `--surface-selected` 无框线；必配 `aria-label` 与 `StudioTooltip`。
- **L2 无重框筛选触发器（`FilterTrigger`）**：高 `28px`，`border: 0`，纯文字 + `ChevronDown`，`≥2` 筛选维度合并单浮层。
- **L3 无框下划线 / 柔底 Tab（`QuietTabs`）**：高 `36px` 或 `48px`，`13px`，导航用 `1.5px` 下划线、实体子 Tab 用 `--surface-selected` 柔底圆角 `6px`。
- **L4 短词主操作钮（Primary CTA）**：工具区 `28px` / 弹窗 `32px`，实心 `--primary` + `--primary-foreground`，**硬上限 ≤4 汉字，每屏 ≤1 枚**。
- 顶栏按钮高度 `⊆ {24, 28, 32, 48}`，同行中心 Y 极差 `≤ 4px`。
- 平台感知快捷键（`apps/web/src/lib/platform-shortcuts.ts`）：macOS 显示 `⌘K / ⌘B / ⌘↵ / ⌘[`，Windows / Linux 显示 `Ctrl+K / Ctrl+B / Ctrl+Enter / Alt+←`，严禁在 Windows 端硬编码 `⌘`。

### 3.2 58 处图标优先替换方向（基于 `icon-registry.ts`）

凡属业界通用图形语言一律转为无框 L1–L4 图标 + Tooltip + `aria-label`，覆盖 7 大区域共 **58 处**（详见审计账本 `01-complete-ia-cohesion-audit.md §4.1`）：

1. **Col 1 主轨（11 处）**：导航行文本与额度文字收拢为 `52px` 纯图标 / 紧凑 `QuotaDial`。
2. **看板 5 视图（5 处）**：`概览 / 看板 / 列表 / 甘特 / 依赖` 窄屏退化为 `grid-overview / kanban / table / clock(ChartGantt) / git-branch(Network)`。
3. **统一页头（13 处）**：筛选/排序/刷新/新建/搜索/邀请成员/全局队列/折叠唤回/项目设置均转纯图标；移除 `GlobalOverviewView` 顶栏 `工作室工具 ▾` 长按钮。
4. **RightDock 与 UtilityCluster（8 处）**：拆解 `[⊞]` 为 `[+]` 独立启动器 + `[◫]` 开关；外壳头 `在主画布打开 / 宽屏 / 刷新 / 关闭` 转纯图标。
5. **预览舞台（5 处）**：横竖屏/退出全屏/停靠互切/截图/重启预览转无框图标浮条。
6. **会话与通知（9 处）**：简报展开/推送收件箱/消息类型/成员档案/增量续跑/Composer 附件提及引用大纲发送/通知全部已读转纯图标；移除降级 `历史 ▾`。
7. **卡片、文档与工作室工具（7 处）**：卡片悬停 `右侧打开 / 归档`、文档工具条 `编辑 / 保存 / 批注 / 只读 / 下载`、排除治理 `shield-check`、导入/扫描同步/配对二维码转纯图标。（可选补充 3 枚 Lucide 图标：`UserPlus`、`CheckCheck`、`RotateCw`。）

### 3.3 反神秘肉图标 6 条安全护栏（Anti-Mystery-Meat Guardrails）

1. **不可逆 / 破坏性操作**：`删除项目`、`移除成员`、`强制中止运行`、`清空回收站`、`重置配置` 必须使用 **图标 + 红色动词文案**（严禁孤立垃圾桶触发高危操作）。
2. **业务决策与拍板按钮**：`批准`、`驳回`、`继续推进`、`指定继任者`、`暂缓` 必须保留清晰动词文案，禁止纯 `✓ / ✗` 替代审批。
3. **Col 2 主列表项与分组标题**：项目名、群聊名、成员名、文档/报告标题、12 设置分类、9 工作室工具保留清晰文本扫读，与 Col 1 极简图标互补。
4. **动态实体与关键状态值**：面包屑叶节点、选中模型 + 思考档位名称、收件箱数字计数、无框等宽 `P0/P1/P2/P3` 优先级标签。
5. **弹窗主提交 CTA 与空态首屏按钮**：保留 `≤4` 汉字动词（如 `创建项目`、`邀请成员`、`确认保存`）。
6. **无障碍与可发现性铁律**：每个纯图标控件必须具备非空 `aria-label`、悬停 `StudioTooltip`（含平台快捷键）、1:1 唯一语义映射，以及桌面 `≥28×28px` / 移动 `≥44×44px` 点击热区。

## 4. Multica Light / Dark OKLCH 令牌、Style v4 三铁律与历史不变量

源文件：`apps/web/src/styles/multica-tokens.css` 与 `apps/web/src/lib/themes.ts`（`STUDIO_THEME_VERSION = "4"`，共 **34 套预设**）。默认 **`studio-quiet-light` / `studio-quiet-dark`** 直出精确 Multica OKLCH 令牌；其余 32 套由 `buildThemeCssVariables` 自动派生同键集合。

| 令牌 | Light Mode（`html[data-theme="light"]`） | Dark Mode（`html[data-theme="dark"]`） | 职责 |
| :--- | :--- | :--- | :--- |
| `--app-shell` | `oklch(0.952 0.002 286.375)` | `oklch(0.135 0.005 285.823)` | Col 1 极简主轨与最外层底框 |
| `--sidebar` | `oklch(0.978 0.001 286.375)` | `oklch(0.154 0.005 285.823)` | Col 2 统一上下文主列表 |
| `--page-canvas` | `oklch(0.992 0 0)` | `oklch(0.168 0.005 285.823)` | Col 3 主画布与 Col 4 RightDock 底色 |
| `--surface` | `oklch(1 0 0)` | `oklch(0.205 0.006 285.885)` | 卡片与分组容器 |
| `--surface-raised` | `oklch(1 0 0)` | `oklch(0.248 0.007 285.885)` | Popover / Dialog / 浮层 |
| `--surface-hover` | `oklch(0.962 0.002 286.375)` | `oklch(0.286 0.006 286.033)` | 悬停底色 |
| `--surface-selected` | `oklch(0.945 0.002 286.375)` | `oklch(0.308 0.006 286.033)` | 列表行 / 子 Tab 选中态底色 |
| `--sidebar-accent` | `oklch(0.922 0.003 286.375)` | `oklch(0.286 0.006 286.033)` | Col 1 导航激活底色 |
| `--sidebar-accent-foreground` | `oklch(0.23 0.005 285.823)` | `oklch(0.96 0.004 286)` | 导航激活前景 |
| `--muted-fill` | `oklch(0.964 0.001 286.375)` | `oklch(0.286 0.006 286.033)` | 内凹 `/` 搜索框 / 分段器底槽 |
| `--board-column-bg` | `color-mix(in oklab, var(--muted-fill) 55%, transparent)` | `color-mix(in oklab, var(--muted-fill) 26%, transparent)` | 看板列背景微 tint |
| `--foreground` | `oklch(0.265 0.005 285.823)` | `oklch(0.945 0.004 286)` | 主文本 |
| `--muted-foreground` | `oklch(0.495 0.012 285.938)` | `oklch(0.705 0.015 286.067)` | 次要文本 |
| `--faint-foreground` | `oklch(0.598 0.012 285.938)` | `oklch(0.60 0.015 286.067)` | 占位/箭头/弱化标题 |
| `--border` | `oklch(0 0 0 / 6%)` | `oklch(1 0 0 / 6%)` | 结构分割细线 |
| `--surface-border` | `oklch(0 0 0 / 8%)` | `oklch(1 0 0 / 8%)` | 卡片描边 |
| `--sidebar-border` | `oklch(0 0 0 / 6.5%)` | `oklch(1 0 0 / 7%)` | 侧栏分割线 |
| `--input-border` | `oklch(0 0 0 / 10%)` | `oklch(1 0 0 / 12%)` | 输入框描边 |
| `--page-border` | `color-mix(in oklab, var(--surface-border), var(--foreground) 2%)` | 同左 | 页面外圈极细描边 |
| `--primary` / `--primary-foreground` | `oklch(0.21 0.006 285.885)` / `oklch(0.985 0 0)` | `oklch(0.92 0.004 286.32)` / `oklch(0.21 0.006 285.885)` | 主按钮（墨黑 / 瓷白） |
| `--brand` | `oklch(0.5608 0.1945 256.41)` | `oklch(0.65 0.16 255)` | 链接、聚焦环与关键未读点 |
| `--success` | `oklch(0.485 0.15 145)` | `oklch(0.72 0.15 145)` | 完成 / 在线 / 推流 |
| `--warning` | `oklch(0.495 0.145 72)` | `oklch(0.79 0.145 78)` | 警告文字与待拍板点 |
| `--status-in-progress` | `oklch(0.79 0.165 80)` | `oklch(0.79 0.145 78)` | 进行中明黄状态点 |
| `--info` | `oklch(0.485 0.18 250)` | `oklch(0.74 0.16 250)` | 信息状态 |
| `--destructive` | `oklch(0.515 0.22 27.325)` | `oklch(0.73 0.18 22.216)` | 阻塞 / 危险 |
| `--category` | `oklch(0.485 0.22 293)` | `oklch(0.76 0.17 293)` | 分类 / 评审 |
| `--priority-high` | `oklch(0.68 0.18 50)` | `oklch(0.72 0.17 50)` | 高优先级 |
| `*-soft` 浅底 | `color-mix(in oklab, var(--sem) 11%, transparent)`（warning / priority-high `12%`） | `16%..18%` | 柔和语义浅底 |
| `--page-shadow` / `--surface-shadow` / `--menu-shadow` / `--floating-shadow` | 同 v6.1 Multica Light | 同 v6.1 Multica Dark | 四级微投影体系 |

### 细线、圆角、Style Unification v4 永久三铁律与历史不变量

- **Retina `0.5px` 细线 & 超椭圆圆角**：`@media (min-resolution: 2dppx)` 下 `--gs-ring-w` 自动缩至 `0.5px`；统一使用 `.gs-ring-hairline*` / `.gs-hairline-{t,r,b,l}` 与 `.gs-squircle`。圆角：`page/card/menu/popover` `12px`、`board-column/dialog` `16px`、`nav-item/board-card/button/input` `8px`、`button-sm` `6px`、`label/avatar` `9999px`。
- **零硬编码色值与模糊禁令**：仅消费 Multica 语义变量及 `var(--gs-*)`；零 `BANNED_HEXES`、零 `backdrop-filter`、零渐变大色块；95% 保持中性纸感灰阶。
- **Style Unification v4 永久三铁律**：
  1. **零左竖条 / 弯角标签栏**：永久禁用 `border-l-2+`、`border-left >= 1.5px`（仅 `.gs-checkbox:checked::after` 豁免）、`box-shadow: inset >=1.5px 0 0 ...`；激活态统一整面柔底（`--surface-selected` / `--sidebar-accent`）+ 字重 `600`。
  2. **零杂散带框按钮**：所有非主操作按钮统一 L1–L4 无框语法（`border: 0`、静默透明、悬停 `--surface-hover`、激活柔底无框线/无 ring 描边）；仅实心 `--primary` CTA 与 `ConfirmDialog` 最终确认/危险主按钮保留实心填充（表单 `input`/`select`/`switch` 保留控件描边）。
  3. **单一统一去胶囊化语法**：行内元信息统一纯文本、`StatusDot` 与 `tabular-nums`（`OrgGraphPanel` 0 胶囊 / 0 带框钮、`PluginStoreSection` 0 胶囊）。
- **禁用旧文案清零**：严禁复现 `团队与机器人`、`143/144` 式计数芯片及标题行 `项目总管` / `添加` 芯片。
- **防整屏上移黑屏 CSS 不变量（`1fe9316`）**：必须保留 `html, body, #root { overflow: hidden; }`、`.gs-main-canvas { position: relative; }`、`.gs-switch-control { position: relative; }`。
- **v3.1 模型池与能力矩阵不变量（`4417594`）**：`设置 → CLI 与模型` 完整保留 `ModelPickerModal`、`DispatchTagSandboxBar`、能力承担难度与偏好顺位矩阵，未选模型全站隐藏。
- **统一原语**：复用 `apps/web/src/components/ui/` 原语（零原生 `<select>`）；样式归口至 `apps/web/src/styles/multica-tokens.css` 与 `apps/web/src/styles/v3/{shell,board,comm,mobile,mobile-ext,overlays,pages,settings}.css`。

## 5. 10 级整数字号阶梯、CJK 排版与 24 款几何预设头像系统

- **10 级整数字号阶梯（零半像素、零 `<11px`）**：`.gs-type-micro`（`11px/15px`）· `.gs-type-caption`（`12px/16px`）· `.gs-type-label`（`13px/18px`）· `.gs-type-body`（`14px/20px`）· `.gs-type-body-lg`（`15px/22px`）· `.gs-type-title-sm`（`16px/24px`）· `.gs-type-title`（`18px/28px`, `-0.01em`）· `.gs-type-title-lg`（`20px/28px`, `-0.015em`）· `.gs-type-display-sm`（`24px/32px`, `-0.02em`）· `.gs-type-display`（`36px/40px`, `-0.025em`）。
- **CJK 排版细节**：`font-synthesis: style`、`text-autospace: ideograph-alpha ideograph-numeric`；亮色 `-webkit-font-smoothing: auto`，暗色 `-webkit-font-smoothing: antialiased`。
- **字体与图标**：界面/对话默认 `Geist`、代码默认 `JetBrains Mono`（38 款离线自托管 SIL OFL 字体 + OS 字体枚举）；动态数字 `tabular-nums`；图标统一 `24×24` `viewBox`、`StudioIcon` 注册表。
- **24 款几何预设头像**：12 款 Bot **`b01..b12`**（圆角方形）+ 12 款人类 **`h01..h12`**（正圆形），旧 ID 无损映射；6 套低饱和底色（`slate/stone/sage/sand/dusk/iron`）由 `--gs-avatar-{tone}-{bg|fg|mid}` 供给；`AvatarPickerModal` 支持预设、底色、上传（`png/jpeg/webp ≤2MB`）与重置。

## 6. 移动端规范（`390×844` 与 `3+1` 零认知折损对齐）

- **顶栏项目切换器（`44px`，`MobileProjectHeader`）**：左侧 `[徽标 当前项目名 ▾]` 胶囊弹 **Bottom-Sheet 项目切换面板**；右侧 `[🔍]` + 上下文 `[+]` + 右栏栈深度 `[◧N]`；下方至多 1 行控制带。
- **底部 5 等分导航栏（`MobileTabBar`）与 3 分组 `MobileMorePopover`**：贴底零横向溢出，单项高 `≥ 44px`，含 **4 个直达 Tab（`收件箱`［唯一数字角标］/ `工作`［由「看板」升级对齐桌面 Col 1］/ `会话` / `预览`）+ 右侧 `更多` 锚定浮层菜单**，分 3 组：
  1. **当前项目**：`文档（报告 · Wiki）`、`团队与能力`；
  2. **工具**：`内置浏览器`（解除 `desktopOnly` 限制）、`执行轨迹与队列`、`连接器`、`通知中心`（**仅 `6px` `--brand` 圆点**）；
  3. **全局与账户**：`全部项目与工作室`（`GlobalOverview` + `MobileStudioPagesList` **补齐全部 9 项工具含救回的 `通用能力库`**）、`设置与模型矩阵`（`MobileSettingsHome`）。
- **单列钻取与统一 `MobileHyperlinkSheet` LIFO 栈**：列表中点击条目推入全宽详情页（绝不并排挤出嵌套侧栏）；`RightDockHost` 在 `< 1024px` 直接委托单一 `MobileHyperlinkSheet`（`100dvh`，`id="execution-inspector-drawer"`），全 20 Pane 严格 LIFO 堆栈（`2/2 → 1/1 → closed`）；`< 1024px` 下 `Dialog` 转 `Sheet`；零新增原生插件，Mobile OTA **`minNativeVersion=0.5.0`**。

## 7. 7 项静态 + Style v4 + `3+1` 自动化视觉门禁

- **现行 7 项静态门禁（`apps/web/src/`，保持零改动、全量 `0` 命中）**：零半像素字号、零 `<11px` 字号、零 `backdrop-filter`、零 `BANNED_HEXES` 样式字面量、`style:no-left-accent-border-tw`、`style:no-left-accent-border-css`（仅 `.gs-checkbox:checked::after` 豁免）、`style:no-left-inset-bar`。
- **现行 Style v4 / 壳体 / 会话 DOM 门禁**：`style:no-left-accent-bar`、`button:no-stray-boxed-controls`、`header:button-heights`（`⊆ {24, 28, 32, 48}`）、`header:button-center-y-spread`（`≤ 4px`）、`button:no-long-boxed-l4`（`≤ 4` 汉字）、`a11y:icon-button-aria-label`、4 场景 `UnifiedChatHeader/Composer` `0px` 误差、`dock:cold-start-closed`、`badge:unique-numeric-inbox`（`v1-nav-inbox-badge` 唯一数字角标）、`0 console errors / pageerror / HTTP 5xx / horizontal scroll`。
- **新增 5 项 `3+1` 自动化视觉门禁（`scripts/verify-ui-v3-visual.mjs`，在 pre-`3+1` 旧壳层或 `bare` 页优雅 `SKIP`，在 `3+1` 壳层严格执行）**：
  1. **`col1:rail-width`**：Col 1 宽为 `52px`（默认/自动折叠）或 `180px`（展开且非 `col4Open && vw <= 1680`），且在 `1280×800` 下零垂直溢出（`scrollHeight <= clientHeight + 1`）。
  2. **`col2:unified-no-nested-sidebar`**：Col 3（报告/Wiki/能力/讨论等）内零假嵌套内层侧栏；若 Col 2 可见则宽在 `220..320px`。
  3. **`col3:canvas-ratio`**：`1440×900` 默认（Col 4 关闭、Col 1 `52px`）下 Col 3 占比 **`≥ 78%`**（`≥ 1120px`）；Col 4 打开时 Col 3 **`≥ 520px`**。
  4. **`dock:left-click-tool-launcher`**：页眉 **`[+]`**（`header-tool-launcher`）在普通左键（`altKey: false, button: 0`）点击下，无论右侧栏有 `0` 个还是多个 Tab，均直接弹出含工具项的启动器菜单。
  5. **`win:dynamic-138px-inset`**：非 macOS Electron（`data-desktop-shell="electron"` 且非 `darwin`）下 `--gs-nonmac-electron-inset-r >= 138px`，且 `138px` 安全内收区**唯一**路由至最右可见列（`col4Open=false` → Col 3；`col4Open=true` → Col 4，Col 3 额外内收清零且 `col4Width >= 340px`），右上角按钮不侵入窗口控制区。
- **验收命令**：`node --check scripts/verify-ui-v3-visual.mjs && node scripts/verify-ui-v3-visual.mjs --static-gates && TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio node scripts/verify-ui-v3-visual.mjs --self-test`。
