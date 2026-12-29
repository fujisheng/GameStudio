---
status: canonical
version: 8.0
supersedes: 7.0
---

# GameStudio UI 设计规范与基准参考（v8.0 · 7 域 3+1 空间架构、独立任务/看板拆分与 Orca 会话树）

本文档定义 GameStudio 桌面端、Web 端与移动端的唯一现行 UI 视觉、全出血 `3+1` 外壳几何、Col 1 **7 域纯图标轨**、左上「全部项目」单一作用域切换、独立「任务」IssueStudio 主从详情与全宽 4 列「看板」拆分、Orca 机器人子 Worker 会话树、纯化文档 5+1 桶、单 `[+]` 输入框、右缘 `16px` 覆盖式大纲、统一下拉筛选收敛、Style Unification v4 永久三铁律与严格 `C1–C8` 三栏超链接规范，正式升级为 **v8.0**。

> **历史迁移注记（已废弃 / superseded）**：旧 v4.0 五件套外壳、v5.0/v6.x 两栏宽侧栏 `V1Sidebar (246px)`，以及 v7.0 6 域合并「工作」入口、底部 `v1-nav-all-projects` 按钮、`kanban-column-needs_you`、`ProjectNeedsYouStrip`、外露多芯片筛选墙与移动端 `mobile-tab-work` 均已 **废弃（superseded）**，严禁复现。

## 1. 桌面 `3+1` 全出血空间几何与响应式状态机（`1440×900` 基准）

采用**全出血三阶 OKLCH 表面架构**（`--app-shell` → `--sidebar` → `--page-canvas`），消除外圈 `8px` 空隙浪费与 6 处页内假嵌套侧栏，列间仅以 Retina `0.5px` 细竖线（`.gs-hairline-r` / `--gs-ring-w`）分隔，实现 **0 活跃功能删减**（146 项全量盘点 = 130 活跃/复活 + 16 死代码显式退役）：

| 列 | 组件 / 选择器 | 默认宽度 | 拖拽 / 调整范围与折叠态 | 底色令牌 / 分隔 | 核心职责 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Col 1** | 纯图标域导航轨（`col1-rail` / `[data-3plus1-col="1"]`） | **`52px`** | **无折叠按钮**；拖拽右缘 `col1-resize-handle` 在 **`52px ↔ 180px`** 间切换（阈值 `116px`，支持双击与 `⌘⇧\` / `Ctrl+Shift+\`）；设置页「左侧导航栏默认状态」（`settings-rail-default-mode`）控制冷启动默认态且与运行期拖拽解耦；永不完全隐藏；**确定性自动折叠：`col4Open && vw <= 1680` 时 `180 → 52px`** | `--app-shell` + `.gs-hairline-r` (`--sidebar-border`) | Zone A（2 项，含置顶「全部项目」切换器）+ Zone B（**严格 7 核心项目域**）+ Zone C（单头像菜单）；**进入设置时全程驻留**；`1280×800` 下 **7 项零垂直滚动**。 |
| **Col 2** | 统一上下文主列表（`col2-list` / `[data-3plus1-col="2"]`） | **`260px`** | 可拖拽 **`220..320px`**（`PanelResizeHandle`）；**R5 禁止折叠**（移除全部 `[◧]` / 折叠 / 恢复钮与 `⌘B` / `Ctrl+B`，忽略历史 `col2Collapsed: true`；单项目全宽「看板」与「创意工作室」保持声明式无 Col 2 布局） | `--sidebar` + `.gs-hairline-r` (`--sidebar-border`) | 通用 **4 槽式** `ContextualMasterListShell`（`44px` 标题头 + `32px` `/` 内凹搜索 + `28px` 无框筛排栏 + 分组滚动列表）；彻底消除全部 6 处假嵌套内层侧栏。 |
| **Col 3** | 主工作 / 详情画布（`col3-canvas` / `.gs-main-canvas`） | **`flex-1`** | 舒适下限 **`520px`**（`≥ 1024px`）；绝对兜底下限 `340px` | `--page-canvas`（Col 4 开启时右接 `.gs-hairline-r`） | 承载全站显式 **`h-[48px]`** `PageHeader`（禁 `h-12`）；**收起态右上仅 1 枚 `[◫]`**（`header-tool-dock-toggle`，展开态隐藏；**R5 移除会话/主管顶栏「简报详情」「成员列表」「成员档案」按钮**）；默认态 `1128px / 78.3%`。 |
| **Col 4** | 按需辅助面板（`col4-dock` / `RightDockHost` · 方案 A） | **冷启动关闭 `0px`**；打开 **`400px`** | **`320..680px`**（Windows 无框安全内收态下限 **`340px`**；`≤ 1280px` 默认 `360px`） | `--page-canvas`（`border-left` `0.5px` `--border`） | 并排占流停靠（收起保留挂起实例零重载）；顶部 `48px` 多标签栏（`[↗] [↺] [⋯] [◫]`，零 `+` 菜单）+ 下方 `flex-1` 内容区 + 最右附着 **`36px` 纯独立工具轨**（仅 `内置浏览器` / `游戏预览` / `连接器` 3 项 A 类工具）；保留全部 **20 类内置 Pane** 注册与 `C1–C8` 自动展开（`project_overview` 为 **`运行中控台`**）。 |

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
  - **全宽看板 / 预览（无 Col 2）**：`52 + 0 + 948 + 440 = 1440px`（`Col 3 = 948px / 65.8%`，并排容纳 3.2 列 `280px` 看板列 + `440px` 实时预览）；Col 4 关闭时极宽态为 `52 + 0 + 1388 + 0 = 1440px`（`96.4%`）。
  - **展开式 Col 1（`180px`，Col 4 关闭）**：`180 + 260 + 1000 + 0 = 1440px`（`69.4%`）；一旦打开 Col 4 即触发 `180 → 52px` 回到 `52 + 260 + 728 + 400`。

| 视口断点 | 布局模式 | Col 1 | Col 2 | Col 3（占比） | Col 4 | 自适应行为 |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| **`1920×1080`** | 展开 C1 + `3+1` | `180` | `260` | **`1000`** (`52.1%`) | `480` | `> 1680px` 无需自动折叠 Col 1；默认 3-Col 下 Col 3 达 `1608px` (`83.8%`)。 |
| **`1440×900`** | 3-Col 默认 | `52` | `260` | **`1128`** (`78.3%`) | `0` | 冷启动基准态，通过 `≥ 1120px` 与 `≥ 78%`。 |
| **`1440×900`** | `3+1` 全开 | `52` | `260` | **`728`** (`50.6%`) | `400` | 四栏互不遮挡，读报告看 Diff / 看板看预览无拥挤。 |
| **`1440×900`** | 全宽无 Col 2 + 右栏 | `52` | `0` | **`948`** (`65.8%`) | `440` | 单项目全宽看板与创意工作室保持无 Col 2 声明式布局。 |
| **`1280×800`** | `3+1` 紧凑全开 | `52` | `240` | **`628`** (`49.1%`) | `360` | Col 2 紧缩 `-20px`、Col 4 收敛至 `360px`，保障 `Col 3 ≥ 520px` 且 Col 1 零滚动。 |
| **`1024×768`** | 窄桌面 + 右栏 | `52` | `220` | **`392`** (`38.3%`) | `360` | 自动折叠 Col 1（`180→52`），保留 Col 2 下限 `220px`（R5 禁折叠），Col 3 守住 `340px` 硬底线。 |
| **`390×844`** | 移动端单列 | `0` | `0` | **`390`** (`100%`) | Sheet | `< 1024px` 切换至 `MobileProjectHeader 44px` + 5 等分 `MobileTabBar` + LIFO `MobileHyperlinkSheet`。 |

### 1.3 四级确定性溢出退让状态机（Overflow Priority Cascade · R5 更新）

1. **Tier 1**：`col1Mode === "expanded"` 且（`vw <= 1680 && col4Open` 或 `remainingCol3 < 520`）→ 临时折叠 `Col 1: 180px → 52px`（释放 `128px`），保留 `col1UserPrefExpanded`。
2. **Tier 2**：`remainingCol3 < 520 && col2Open` → `Col 2` 按 `desired → 240px → 220px` 阶梯压缩（**R5 取消自动折叠 Col 2 至 `0px`**）。
3. **Tier 3**：`remainingCol3 < 520 && col4Open` → `Col 4` 向 `minWidth`（Web/macOS `320px`，Windows 无框 `340px`）压缩。
4. **Tier 5**：`vw >= 1024` 极窄分屏允许退守硬底线 `340px`；`< 1024px` 切至移动单列壳体 + `MobileHyperlinkSheet`。窗口变宽或 Col 4 关闭后按 `Tier 2 → Tier 1` 反向恢复用户偏好。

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

- 桌面端 Col 1–4 顶栏空白区域统一声明 `-webkit-app-region: drag; user-select: none;`，**全部**可点击按钮、标签、搜索框、调宽手柄与 `[◫]` 显式声明 `-webkit-app-region: no-drag`（R6 全宽可拖窗口）。
- 非 macOS Electron 下 Col 4 开启态强约束 `minWidth ≥ 340px`，确保缩放至最窄仍保留 `80px+` 标签可视区且与 `— □ ×` 零重叠。

## 2. Col 1 精确清点、6 处假嵌套侧栏清零与 8 大核心域规范

### 2.1 Col 1 精确图标清点（Zone A 2 + Zone B 7 + Zone C 1 · R1/R5 极简精修）

| 分区 | 项 / 域 | `StudioIcon` 键名（Lucide） | 快捷键（Mac / Win） | 点击行为与徽标规则 |
| :--- | :--- | :--- | :--- | :--- |
| **Zone A (2)** | 项目切换器（含「全部项目」） | `32×32` 徽标 + `chevrons-up-down` | `⌘P` / `Ctrl+P` | 弹 `280px` `ProjectSwitcherPopover`，**置顶「全部项目」单一作用域开关**（基于统一 **`WorkspaceScope`** 在全部 7 域［桌面 + 移动］原地交互保持 `data-scope="all"` 不跳单项目，仅左上切换器显式选项目才退出全局态；数字角标与单项目列对齐，**零底部 `v1-nav-all-projects`**）；他项 `needs_me` 仅亮 `6px` `--warning` 点。 |
| **Zone A** | 全局搜索与命令 | `search` (`Search`) | `⌘K` / `Ctrl+K` | 打开 `CommandPalette`（无常驻激活底、无圆点）。**展开/收起 Col 1** 由右缘 `col1-resize-handle` 拖拽（阈值 `116px`、`52px ↔ 180px`）/ 双击 / `⌘⇧\` / `Ctrl+Shift+\` 完成，冷启动默认状态在设置中心 `settings-rail-default-mode` 配置；**已移除 `rail-expand-toggle` 按钮**。 |
| **Zone B (严格 7)** | 1. 收件箱 | `inbox` (`Inbox`) | `⌘1` / `Ctrl+1` | **全站唯一数字角标 `v1-nav-inbox-badge`**（实时同步未读数，含 `待我拍板` / `已完成交付` / `异常提醒`，0 时隐藏）；零 `推进中`、零空分类、零内部项目筛选。 |
| **Zone B** | 2. 会话 | `message` (`MessageSquare`) | `⌘2` / `Ctrl+2` | Orca 机器人树（移除成员分类分组头，`40×40px` 头像+左下机器人角标+右下运行环，展开箭头位于最右悬停显现）；未读仅亮 `6px` `--brand` 圆点。 |
| **Zone B** | 3. 任务 | `check-square` / `list-todo` | `⌘3` / `Ctrl+3` | 独立 IssueStudio 主从「任务」面板（隐藏 0 条空分类，支持父子任务展开、4 轻页签、内联 stepper、右缘大纲）。 |
| **Zone B** | 4. 看板 | `kanban` (`SquareKanban`) | `⌘4` / `Ctrl+4` | 独立全宽「看板」（自动收起 Col 2、无 `kanban-column-needs_you`、无 `ProjectNeedsYouStrip`、无已完成折叠条、0 条已完成隐藏整列 3 等分、>0 默认前 5 项 + 展开更多）。 |
| **Zone B** | 5. 文档 | `book-open` (`BookOpen`) | `⌘5` / `Ctrl+5` | 纯化长期资产（单搜索框 + 顶栏排序图标、全部分组含 `核心三账本` 默认折叠仅展开激活项分组、隐藏 0 文档桶、**零任务报告**）。 |
| **Zone B** | 6. 团队与治理 | `users` (`Users`) | `⌘6` / `Ctrl+6` | 组织/能力/项目内就地配置与跨项目治理（下拉筛选收敛）；待审提案仅亮 `6px` `--warning` 圆点。 |
| **Zone B** | 7. 游戏预览 | `gamepad` (`Gamepad2`) | `⌘7` / `Ctrl+7` | **严格只切 Col 2 + Col 3（`C1` 零双高亮）**；Col 2 仅保留 `验收截图` 与 `构建报告`（运行时/视口控制归口 Col 3 顶栏）；推流中仅亮 `6px` `--success` 圆点。 |
| **Zone C (1, `mt-auto`)** | Owner 头像菜单（`account-menu-trigger`） | `28×28` 正圆 `h01..h12` | — | **底部唯一控件**：弹出 Codex 风格 `account-menu-popover`（**`data-popover-placement="top-start"`，紧贴触发器正上方左对齐弹出、`8px` 间距、视口夹紧 `maxHeight`、零遮挡触发器**；内含 **设置 `⌘,` / `Ctrl+,`**、`SubscriptionQuotaEntry` 额度脉搏、明暗主题快速切换、账户安全、重建重启与退出登录）。**已移除旧底部 `rail-tool-browser` / `rail-tool-trace` / `v1-footer-notifications-btn` / `v1-footer-settings-btn` 及底部折叠钮**（内置浏览器与执行轨迹由 Col 3 页眉工具簇 `[🌐][▶][+][◫]` 承接）。 |

> Zone A / B / C 间使用居中的 `24px` 宽 `0.5px` `--sidebar-border` 横细线分隔；绝无双数字角标与未激活强彩图标。

### 2.2 彻底消除全部 6 处假嵌套内层侧栏（+1 浮动轨）

| # | 原假嵌套内层侧栏 | 源码定位 | `3+1` 唯一归宿（零内层侧栏） |
| :-: | :--- | :--- | :--- |
| 1 | 报告列表内层侧栏（`268px`） | `ProjectTaskReportsView.tsx:2048` | 并入 **`文档` Col 2**（任务报告 / 创意方案 / 过程产物归档） |
| 2 | Wiki 树内层侧栏（`248px`） | `ProjectKnowledgeBaseView.tsx:1893` | 并入 **`文档` Col 2**（核心三账本 / 项目 Wiki） |
| 3 | 项目/全局能力分栏侧栏 | `ProjectCapabilitiesView.tsx:1529`（`gs-split-grid`） | **`团队与能力` / `工作室中心` Col 2 原位钻取** |
| 4 | 方案讨论室列表内层侧栏 | `DiscussionsView.tsx`（已移除可见入口） | R5 移除全站「方案讨论室」可见入口（旧路由回退 `global_chat`，保留「全局调度」与后端数据表） |
| 5 | ProMode 会话列表内层侧栏 | `ChatsView.tsx:86`（`220..300px`） | **`会话` Col 2**（借用主列表承载） |
| 6 | 设置态整栏劫持侧栏 | `V1SettingsSidebar.tsx` | **Col 1 全程驻留**，3×12 分类直接渲染在 **`设置` Col 2** |
| +1 | 浮动会话目录轨 `ChatOutlineNav` | `ProjectDispatcherChatView.tsx:4651` | 收敛为 Composer 右侧 **`chat-outline` 图标 Popover** |

### 2.3 统一 Col 2 四槽式模板与 8 大核心域规范

所有 8 大域共用 `ContextualMasterListShell`：**Slot 1 `44px` 标题头**（域标题 + 纯文字计数 + `2–3` 枚 `28×28` L1 无框图标）→ **Slot 2 `32px` `/` 单行内凹搜索** → **Slot 3 `28px` 无框纯文字筛选/排序行**（`.gs-hairline-b`）→ **Slot 4 分组滚动列表**（激活项**仅** `--surface-selected` 整面柔底 + 字重 `600`，零左竖条）。

> **统一 `WorkspaceScope` 原地全局作用域（R2 / R3 精修）**：全站 7 大核心域（收件箱 / 会话 / 任务 / 看板 / 文档 / 团队与治理 / 游戏预览）在桌面与移动端统一消费 `WorkspaceScope = { kind: "all" } | { kind: "project"; projectId: string }`；「全部项目」模式下点击项目行、成员、任务、卡片、文档或预览产物均原地复用 Col 3 画布并保持 `data-scope="all"` 不跳单项目，仅用户在左上项目切换器显式选择单项目时才退出全局作用域；且**全 7 域实现全局↔单项目强数据同步与隔离**（含项目主管会话历史、草稿、点击展开项目主管直达主管对话、成员私聊、任务计数与详情报告/评论、文档切换双向隔离、预览序列守卫与收件箱跨作用域已读同步）。

1. **收件箱（`inbox` · Inbox Zero R1 精修）**：**彻底移除「推进中 / working」与「稍后 / waiting」旧分组**，仅呈现非空的 **`待我拍板 / 确认`**、**`已完成交付`**、**`异常与失败提醒`**（**零空分类头**），作用域由左上项目切换器统一驱动；标为已读/全部标为已读立即移出并实时扣减左轨角标（`2.5s` 可撤销 Toast），筛选下拉提供 **`已读历史`**。Col 3 通过懒加载 `InboxInlineReportPane` 与 `InboxInlineDecisionPane` **原地完整渲染交付报告与决策上下文**（右侧粘性栏首屏直达门禁/改动文件/方案单选卡与回复提交）。
2. **会话（`message` · Orca / R5 / R6 精修）**：**移除「机器人 N / 协作成员 N / 群聊 N」分类标题**（0 群聊隐藏空头）；桌面与移动会话树统一 **`40×40px` 大头像**（`ChatMemberAvatar`），机器人头像左下角带中性机器人身份角标、右下角带同心运行环；**展开/收起箭头移至最右侧**（桌面静息 `opacity: 0`、悬停/聚焦显现，移动低饱和常显）；**R6 精简机器人 `⋯` 菜单**为单个「设置」入口（打开 `member_profile`）+ 快捷动作（新建会话 / 发消息 / 置顶 / 静音 / 移除）；**子会话渐进展开 `3 → +5`**（无框「查看更多 (N)」）；4 场景统一复用 `<UnifiedChatHeader />` + `<UnifiedMessageStream />` + `<UnifiedChatComposer />`（单 `[+]` 触发钮，几何误差 `=== 0px`）+ 右缘 `16px` 覆盖式刻度大纲；**R6 聊天流统一 `36×36px` 正圆大头像**（复用 Track 2 `UserAvatar`/`MemberAvatar` `size={36}` 与 `resolveCurrentUserIdentity` 真实显示名/职位/36 款头像，禁 `Owner` 英文泄漏与 `"制作人"` 冒充用户名）并**取消固定顶置「今日简报」横条**，改为仅在存在待办/推进/风险/已完成事项时于 `dispatch-chat-stream` 内嵌 `SupervisorBriefCard`（`data-brief-placement="inline-message"`，风险链接使用 `gs-comm-link`）。**R5 移除顶栏右上角「简报详情」「成员列表」「成员档案」按钮**，收起态仅留 1 枚 `[◫]` 切换图标；群成员查看与增删并入群标题/群信息弹窗；全站「全部项目 → 会话」移除「方案讨论室」入口并完整保留「全局调度」。
3. **任务与看板（`tasks` / `board` · R1 精修）**：`全部任务` Col 2 **隐藏所有 0 条空分类**（含 0 项未关联报告/草案），空状态呈现极简 `col2-work-empty`。全宽 `看板` **彻底移除已完成列整列折叠条**（`kanban-done-collapse-toggle` / `kanban-done-folded-summary`）；0 条已完成时隐藏整列（3 等分列），有已完成时按近期倒序直接展示前 5 项 + 无框 `展开查看更多 / 收起`；`列表` 为全出血 Linear 分组表，`甘特` 为无缝全出血时间轴（控制栏并入左上冻结尾格），`依赖` 为全出血可读拓扑图（区分依赖链与无前置可并行支线）。
4. **统一文档（`book-open` · R1 精修）**：Col 2 聚合 **`核心三账本`（带 `[Lock]` 保护）+ 长期资产桶（`standards`/`architecture`/`art`/`design`）+ `历史与已替代文档`**，**零任务报告**；**移除冗余 Slot 3 类别下拉筛选**，仅保留单搜索框（键入自动展开匹配分组）与顶栏排序图标（`col2-docs-sort-toggle`）；**全部分组（含 `核心三账本`）默认折叠**（仅自动展开当前激活文档所属分组），隐藏 0 文档空桶。
5. **团队与能力（`users`）**：Col 2 清晰分组 **`团队协作`**（成员名录 / 组织架构图［`OrgGraphPanel` 0 胶囊 / 0 带框钮］/ 待审提案）/ **`能力与扩展`**（`ProjectCapabilitiesView` 原位钻取）/ **`项目配置`（项目内就地配置：自动化 / 成本与预算护栏 / 外部渠道 / 项目设置与目录体检［`orgMode`、`ProjectStructureStandardizationPanel`、`DeleteProjectConfirmDialog`］——严禁将用户踢出至全局设置）**。
6. **游戏预览（`gamepad` · R1 精修）**：Col 1 `gamepad` 为全尺寸试玩舞台唯一主入口（`C1` 零双高亮）；**Col 2 精简为仅承载 `验收截图`（`col2-preview-group-screenshots`）与 `构建报告`（`col2-preview-group-reports`）及极简空态**，全部预览源/视口/刷新/截图控制仅归口于 Col 3 舞台顶栏；Header `[▶]` 固定语义为 Col 4 伴随预览。
7. **全局看板 / 全局团队与治理 / 创意工作室（R3 IA 去重精修）**：
   - **全局看板（`board`）**：仅包含 `全部项目总览`、`跨项目看板` 与 `按项目筛选看板`（**移除「工作流编排」与「创意工作室」**）。
   - **全局团队与治理（`team`）**：删除重复跨项目协作分组，严格收敛为 **5 项治理工具**——`角色模板库` / `通用能力库` / **`工作流编排`（唯一归属，重击左栏 `团队与治理` 仍停留在该页）** / `节点与治理` / `用户与权限`（非管理员门控为 4 项）；移动端 pill bar 与桌面共享默认回退至 `member_templates`。
   - **创意工作室（`GameCreatorStudioView`）**：采用 Multica Quiet Editorial 排版重构，文案全站统一为 **`创意工作室`**（替代旧称「创作工作室」），**唯一入口位于桌面 `ProjectSwitcherPopover` 与移动 `MobileProjectSwitcherSheet` 底部（紧挨「新建项目」）**，打开时保留单项目/全部项目作用域且自动隐藏 Col 2 与唤回钮。
8. **设置（`settings` · R7 重整）**：**Col 1 全程驻留**；Col 2 承载同步检索与 **3 组 12 分类**（`偏好`: 通用 / 外观与字体 / 账户与安全；`AI 与团队`: **CLI 与模型［原位保留不动］** / 调度与执行 / 额度与预算 / **角色模板与协作［保留角色模板库，清除自我跳转与 6 个死 `orgFeatureFlags` 开关］** / **工作室成员［保留成员面板］**；`扩展与系统`: 插件与扩展 / 外部渠道与桥接 / 网络与中转 / 更新与维护）。**9 项内置插件（工具 1 + 游戏预览 2 + 6 项 `markdown_renderer` 内容渲染插件）**统一归口 `PluginStoreSection` 与 SQLite `studio_plugins` 服务端持久化，支持一次性无损迁移旧 `gamestudio_markdown_plugins_v1` 覆盖项并彻底移除割裂的 `#settings-markdown-plugins-section`。清除「专业工程视图」（`proMode` / `pro-mode-toggle` / `gamestudio_pro_mode`）与空壳预算跳转卡 `settings-org-budget-link-card`；统一通知开关（`gamestudio_notifications_enabled`）；折叠 Relay 关闭态详情、桌面高级接入与更新镜像回滚详情（移动端专显流量提醒）。完整保留 **`4417594` v3.1 模型池 + 能力矩阵**（`ModelPickerModal`、`DispatchTagSandboxBar`、未选模型全站隐藏）；全局设置保留跨项目默认值、项目配置深链与历史深链/锚点兼容。

### 2.4 收起态极简单钮 `[◫]`、展开态方案 A（`36px` 独立工具轨）与 `C1–C8` 契约

- 全站主画布与 6 老工具页统一显式 **`h-[48px]`** `PageHeader`（禁 `h-12`）：
  - **收起态（`col4Open=false`）**：Col 3 页眉最右**仅保留 1 枚 L1 无框切换图标 `[◫]`**（`header-tool-dock-toggle`，`aria-label="打开辅助面板"`，平台感知快捷键 `⌘.` / `Ctrl+.`）；后台存在挂起标签时右上显示 **`5px` 中性圆点**（`header-tool-dock-suspended-dot`，零数字徽章），点击瞬时原样恢复不重载。**彻底移除旧 `[🌐]`、`[▶]`、`[+]` 三枚常驻按钮。**
  - **展开态（`col4Open=true`）**：Col 3 隐藏该切换钮；Col 4 顶部 **`48px` 多标签栏**横跨整栏（左侧可滚动多标签且激活标签常显 `×`，右侧 `[↗ 提升至主区]`、`[↺ 刷新]`、`[⋯]`、`[◫ 收起辅助面板]`，零重复 `+` 工具菜单）；顶栏下方为 `flex-1` 内容区 + 最右边缘附着 **`36px` 纯独立工具轨**（`right-dock-tool-rail`，`0.5px` 左分隔线，随抽屉显隐）。
  - **20 类 Pane A/B 分离**：仅 **A 类可无上下文独立打开工具**（**`内置浏览器` / `游戏预览` / `连接器`**，及启用的第三方 `rightDockUtility` 插件）可进入 `36px` 工具轨与零标签空态启动卡；**17 类 B 类上下文查看器**（明确含 `trace` / `project_overview` / `global_queue` / `needs_you_queue` / 工单 / 报告 / Wiki / Diff 等）**严禁出现在工具轨或空态卡**，但保留 100% 注册与点击左侧实体自动展开能力。
  - **去方向文案**：全站辅助面板相关 `aria-label`、`title`、tooltip、空态、命令面板均禁用「展开右侧」「展开右侧栏」「收起右侧栏」「右侧栏」「右侧查看器」等方向词，统一为「打开辅助面板 / 收起辅助面板 / 辅助面板 / 快捷工具」。
- **Windows `138px` 无框安全区**：`data-col4-open="true"` 时 `48px` 顶栏右侧预留 `138px` 安全区，`36px` 竖轨位于顶栏**下方**天然零碰撞；移动端 `390×844` 零桌面切换钮与竖轨泄漏。
- **`C1–C8` 三栏超链接契约**：`C1` Col 1 严格只切 Col 2/3 无双高亮；`C2` 切项目派发 `reconcile_project_scope`（清理旧 `project` 域 Tab、`game_preview` 同步 `projectId`、`global`/`utility` 保留）；`C3` Col 2 选择/筛选不扰 Col 4；`C4` 实体交叉引用/文件/相对 `.md`/外链一律开 Col 4（`knowledge_doc`、`createTab()` 新开标签）；`C5` `Right → Right` 链式压栈、仅 `↗ 在主区打开` 提升单实体至 Col 3 并仅关该单 Tab；`C6` reducer 强制 `resolveCanonicalSingletonKey`；`C7` 统一 `Esc` LIFO 退栈；`C8` 移动端 `< 1024px` 1:1 映射 `MobileHyperlinkSheet` LIFO 栈（`2/2 → 1/1 → closed`）。

## 3. L1–L4 控件语法、58 处图标优先替换方向与 6 条反神秘肉护栏

### 3.1 L1–L4 控件阶梯与平台快捷键

- **L1 无框纯图标（`IconActionButton`）**：`28×28`（紧凑 `24×24`），`radius: 6px`，`border: 0`，静默透明，悬停 `--surface-hover`，激活 `--surface-selected` 无框线；必配 `aria-label` 与 `StudioTooltip`。
- **L2 无重框筛选触发器（`FilterTrigger`）**：高 `28px`，`border: 0`，纯文字 + `ChevronDown`，`≥2` 筛选维度合并单浮层。
- **L3 无框下划线 / 柔底 Tab（`QuietTabs`）**：高 `36px` 或 `48px`，`13px`，导航用 `1.5px` 下划线、实体子 Tab 用 `--surface-selected` 柔底圆角 `6px`。
- **L4 短词主操作钮（Primary CTA）**：工具区 `28px` / 弹窗 `32px`，实心 `--primary` + `--primary-foreground`，**硬上限 ≤4 汉字，每屏 ≤1 枚**。
- 顶栏按钮高度 `⊆ {24, 28, 32, 48}`，同行中心 Y 极差 `≤ 4px`。
- 平台感知快捷键（`apps/web/src/lib/platform-shortcuts.ts`）：macOS 显示 `⌘K / ⌘⇧\ / ⌘↵ / ⌘[`，Windows / Linux 显示 `Ctrl+K / Ctrl+Shift+\ / Ctrl+Enter / Alt+←`，严禁在 Windows 端硬编码 `⌘`。**R5 已移除 `⌘B` / `Ctrl+B` 折叠第二栏绑定**。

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

## 5. 10 级整数字号阶梯、CJK 排版与 36 款风格 A 统一职业头像系统

- **10 级整数字号阶梯（零半像素、零 `<11px`）**：`.gs-type-micro`（`11px/15px`）· `.gs-type-caption`（`12px/16px`）· `.gs-type-label`（`13px/18px`）· `.gs-type-body`（`14px/20px`）· `.gs-type-body-lg`（`15px/22px`）· `.gs-type-title-sm`（`16px/24px`）· `.gs-type-title`（`18px/28px`, `-0.01em`）· `.gs-type-title-lg`（`20px/28px`, `-0.015em`）· `.gs-type-display-sm`（`24px/32px`, `-0.02em`）· `.gs-type-display`（`36px/40px`, `-0.025em`）。
- **CJK 排版细节**：`font-synthesis: style`、`text-autospace: ideograph-alpha ideograph-numeric`；亮色 `-webkit-font-smoothing: auto`，暗色 `-webkit-font-smoothing: antialiased`。
- **字体与图标**：界面/对话默认 `Geist`、代码默认 `JetBrains Mono`（38 款离线自托管 SIL OFL 字体 + OS 字体枚举）；动态数字 `tabular-nums`；图标统一 `24×24` `viewBox`、`StudioIcon` 注册表。
- **36 款风格 A 统一职业头像与全站正圆徽标（R6 精修）**：9 大游戏职业 × 4 款 `256×256` WebP（`apps/web/public/avatars/studio-a/`，人类与机器人 100% 共用，40 个旧 ID `b01..b12` / `h01..h12` / `preset-1..8` / `bot-1..8` 确定性映射）；全部头像、项目徽标与群聊 `#` 徽标**统一 100% 正圆形**（`rounded-full`、`data-avatar-shape="circle"`）；`AvatarPickerModal` 采用单行职业筛选 + `6×6` 统一网格（支持 PNG/JPEG/WebP ≤2MB 上传与重置），**禁止点击头部头像直接改头像**，机器人资料页与项目团队统一经显式「头像设置」触发；用户自身统一身份（`displayName` + 36 款头像 + 可配置职位/头衔 `roleTitle`，持久化于 DB 迁移 `048_user_role_title.sql`）经 `resolveCurrentUserIdentity` 实时同步至设置、账户菜单、团队与全部聊天流。
- **极细自动隐藏滚动条与固定高度弹框（R6 精修）**：全站滚动条统一 `5px` 极细圆角透明轨道，静息透明 → 滚动加 `data-gs-scrolling="true"` 显现 → 停滚 `2s` 淡出（`auto-hide-scrollbars.ts/css`，零触碰 `scrollTop`/`overflow` 保持 `1fe9316`）；多页签/多步骤/列表型弹框采用 `.gs-modal-fixed-height` 固定高度与粘性页脚、内容区内部滚动，切页零高度跳动。

## 6. 移动端规范（Mobile v9.0 · `390×844` 4-Tab + 单页推入栈）

> 说明：旧版 5-Tab 底栏（`收件箱 / 会话 / 任务 / 预览 / 更多`）、`44px` 顶栏、`MobileMorePopover` 与 `MobileStudioPagesList` 已于 **Mobile v9.0** 正式退役（`superseded`），严禁复现。

- **单顶栏铁律（`48px + env(safe-area-inset-top)`）**：`.gs-mob-head`、`.gs-mob-pushed-head`、`.gs-mob-hyperlink-head` 与 `.gs-unified-chat-header` 统一预留顶部安全区；`.gs-mob-suppress-inner-header` 在 `< 1024px` 自动抑制嵌套桌面 `PageHeader`。`comm` 列表页隐藏重复放大镜；详情页单返回钮且 `HF-R2-1` `/profile` 请求 `<= 2`。
- **冷启动默认与精确 4-Tab 底栏（`MOBILE_PRIMARY_TABS`）**：冷启动默认进入 **`沟通`（`comm`）**；底部导航严格为 4 等分（单项高 `≥ 44px`，严禁泄漏桌面 `right-dock-utility-cluster`）：**`沟通`（`comm`）· `收件箱`（`inbox`，全站移动端唯一琥珀数字角标 `mobile-tab-inbox-badge`）· `项目`（`projects`）· `我`（`me`）**。
- **沉浸态自动隐藏底栏（`shouldHideMobileTabBar` → `return null`）**：进入全屏会话、Worker / AI 助手实时会话、压栈单项目工作台（`projectWorkbenchId != null`）、任务/文档/预览/报告详情、设置子页、工作室治理中心/工具页、`MobileHyperlinkSheet` 及软键盘弹起态时完全收起底栏，释放全部垂直空间；根屏幕移除冲突的左缘滑开项目抽屉手势，仅推入详情支持左缘返回。
- **Tab 1 `沟通`（统一单项目与全部项目）**：`MobileCommPage` 与 `MobileCommGlobalView` 共享统一 `mobile-comm-page` 外壳（内联筛选 `全部 · 未读 · 运行中 · 群聊` + 搜索 + `+` 操作表，消除旧双层 40px 页签与悬停箭头）。支持人类「我的 AI 助手」行、Bot 三层子树（`主聊天 / 子会话［3+5］ / AI 助手［3+5］`，`44px` 无框子行）、`scheduling_tickets` 与 `orca_worker_jobs` 合并至顶栏 **`AI 助手 (N)`** 胶囊与 **`MobileCommSubAgentsSheet`** 底部抽屉（`主聊天` 中性选中态、无蓝框）、全屏 `MobileWorkerLiveView`、动态群 `结项归档` 与已结项只读页脚；`< 1024px` 输入框采用紧凑排布、`40×40px` `+`/发送钮、`16px` 防缩放字号与 `useSwipeDismissKeyboard` 下滑收起键盘。
- **Tab 2 `收件箱`（Inbox Zero）**：单 `44px` `mobile-inbox-toolbar`（筛选/排序 + `44×44px` 全部已读与刷新），移除重复 `inbox-page-header` 与 `working / 推进中` 分组；待拍板卡片一键选项折叠 + `2.5s` 可撤销 Toast；`已完成交付` 行标题前缀截断而相对时间保持 `shrink-0 whitespace-nowrap` 不断词，点入全屏 `InboxInlineReportPane`。
- **Tab 3 `项目` 与压栈单项目工作台（`MobileProjectWorkbench`）**：根页 `MobileProjectsTabView` 提供 3 段式脉搏条（`活跃项目 / 运行中 Agent / 待我拍板`）、`40×40px` 正圆项目徽标、进度条与 `设为作用域`；点击卡片压栈进入 5 下划线子页签单项目工作台（隐藏底栏，三级详情时隐藏工作台顶栏保持单顶栏）：
  1. **`任务`（`MobileWorkbenchTasksTab`）**：单搜索 + 状态筛选，隐藏空组，压栈全屏详情/报告；
  2. **`看板`（`MobileWorkbenchBoardTab`）**：单列激活模式（绝不挤压 4 列），`390px` 紧凑 4 态切换条 + `0.5px` 竖线分隔 `时间轴` 轻开关（全数可见零裁切）+ `流转状态` 底部抽屉；
  3. **`文档`（`MobileWorkbenchDocsTab`）**：单搜索 + 6 桶默认折叠目录（隐藏 0 文档空桶）+ 全屏阅读器与 `ReportAnnotationsPanel` 批注抽屉；
  4. **`预览`（`MobileWorkbenchPreviewTab` + `MobileFullscreenPreviewOverlay`）**：主 CTA 进入 `100dvh` 零毛玻璃全屏实时预览浮丸（无 `starterWebDir` 时守卫不挂载 iframe 防 404），下方仅留 `验收截图` 与 `构建报告`；
  5. **`团队`（`MobileWorkbenchTeamTab`）**：顶置 v0.9.0 `ProjectRuntimePolicySection`（3 档省流 / 热会话 / 预算拆分）+ 成员名录（正圆头像）+ 6 项项目治理压栈子页（`组织架构 · 待审提议 · 成本与护栏 · 工作流与自动化 · 外部渠道 · 项目设置`）。
- **Tab 4 `我`（`MobileSettingsHome`）**：顶部不可直点 `48×48px` 正圆风格 A 头像 + 显式 `44px` `头像与资料` 钮、置顶 **`MobileHostConnectionCard`**（连接状态点严格绑定真实可达性，同源 Web 已连接显示 `window.location.host` 禁误报「未连接」，提供 `扫码配对` / `局域网发现` / `切换中转`）、快捷入口（搜索 / 额度 / 创意工作室 / 工作室治理 → `MobileGovernanceHubView` 5 项全局工具）、R7 **3 组 12 项设置列表**（压栈设置详情单顶栏 `← 我`，移动端彻底移除 `SettingsInlineSidebar`）以及刷新/登出二次确认。
- **单一 LIFO `MobileHyperlinkSheet` 与输入防缩放**：`< 1024px` 下 `Dialog` 转 `Sheet`，全 20 Pane 收口 `MobileHyperlinkSheet`（仅 `depth >= 2` 显示 `(pos/depth)` 栈深胶囊，开关自动快照/恢复底层滚动位置）；`< 640px` 输入框强制 `font-size: 16px; line-height: 22px`；零新增原生插件，Mobile OTA **`minNativeVersion=0.5.0`**。

## 7. 7 项静态 + Style v4 + `3+1` + v8.0 自动化视觉门禁

- **现行 8 项静态门禁（`apps/web/src/`，全量 `0` 命中）**：零半像素字号、零 `<11px` 字号、零 `backdrop-filter`、零 `BANNED_HEXES` 样式字面量、`style:no-left-accent-border-tw`、`style:no-left-accent-border-css`（仅 `.gs-checkbox:checked::after` 豁免）、`style:no-left-inset-bar`、**`copy:no-directional-dock-label`**。
- **现行 Style v4 / 壳体 / 会话 DOM 门禁**：`style:no-left-accent-bar`、`button:no-stray-boxed-controls`、`header:button-heights`、`header:button-center-y-spread`、`button:no-long-boxed-l4`、`a11y:icon-button-aria-label`、4 场景 `UnifiedChatHeader/Composer` `0px` 误差、`dock:cold-start-closed`、`badge:unique-numeric-inbox`、`0 console errors / pageerror / HTTP 5xx / horizontal scroll`。
- **5 项 `3+1` 自动化视觉门禁**：`col1:rail-width`、`col2:unified-no-nested-sidebar`、`col3:canvas-ratio`、**`dock:scheme-a-single-toggle-and-rail`**、`win:dynamic-138px-inset`。
- **新增 4 项 v8.0 自动化 DOM 门禁（`scripts/verify-ui-v3-visual.mjs`，含 `--self-test` 好/坏夹具）**：
  1. **`composer:single-plus-trigger`**：统一聊天输入框内严格仅有 **1 枚 `[+]` 触发钮**，零外露模式切换/附件/@/命令旧控件。
  2. **`outline:overlay-zero-layout-shift`**：右缘 `ChatTurnMinimapOutline` / `TaskDocMinimapOutline` 必须为 `position: absolute|fixed`、宽 `<=24px`、悬停浮层 `0px` 布局位移且零 `backdrop-filter`。
  3. **`mobile:no-desktop-dock-cluster`**：`390×844` 移动端严禁泄漏桌面 `right-dock-utility-cluster` / `header-tool-*` 工具簇。
  4. **`filters:no-exposed-chip-wall`**：严禁复现 `board-filter-bar` 或 `>=5` 枚并排外露小芯片筛选墙，统一收敛为无框下拉触发器。
- **新增 6 项试用精修 R1 自动化 DOM 门禁（`R1_POLISH_DOM_GATE_IDS`，含 `r1-good-desktop` / `r1-bad-desktop` 夹具）**：
  1. **`rail:minimal-top-collapse-single-avatar`（R5 更新）**：Zone A 与 Zone C 均严禁可见 `rail-expand-toggle` 按钮，Zone C 仅含唯一 `account-menu-trigger`，且旧底部 `rail-tool-browser` / `rail-tool-trace` / `v1-footer-notifications-btn` / `v1-footer-settings-btn` 均不可见。
  2. **`board:done-no-fold-bar-and-hide-empty`**：零 `kanban-done-collapse-toggle` / `kanban-done-folded-summary` / `data-done-folded="true"`，且已完成列若可见必含 `>=1` 张卡片。
  3. **`docs:single-filter-and-default-collapsed`**：零旧类别下拉筛选，单搜索输入框可见，分组切换钮（含 `col2-docs-group-ledgers-toggle`）暴露 `aria-expanded`，搜索为空时展开分组 `<= 1`。
  4. **`preview:col2-artifacts-only`**：零旧源/视口/筛选/排序控件，分组严格仅限 `col2-preview-group-screenshots` 与 `col2-preview-group-reports`（空态为 `col2-preview-empty`）。
  5. **`inbox:zero-working-and-empty-groups`**：零 `working` / `waiting` 旧分组，零空分类头或空 section。
  6. **`chat:40px-avatar-bot-badge-right-expand`**：零成员分组标题，头像精确 `40×40px`（`±1.5px`），机器人头像左下带 `[data-avatar-identity-badge="bot"]`，展开箭头位于头像右侧且桌面静息态 `opacity <= 0.05`。
- **新增 3 项试用精修 R2 自动化 DOM 门禁（`R2_POLISH_DOM_GATE_IDS`，含 `r2-good-desktop` / `r2-bad-desktop` 夹具）**：
  1. **`avatar:all-circular-frame`**：可见 `[data-avatar-kind]` 头像均须具备 `data-avatar-shape="circle"`、正圆计算圆角（`borderTopLeftRadius >= minSide * 0.45`）且零 `<rect data-avatar-frame>` 方形外框。
  2. **`popover:account-menu-above-trigger`**：`account-menu-popover` 打开时须具备 `data-popover-placement="top-start"`，紧贴 `account-menu-trigger` 正上方左对齐（`-1px <= gapPx <= 24px`、`leftDeltaPx <= 16px`）且完全落在视口内。
  3. **`scope:all-projects-inline-stay-global`**：全局态表面可见时，`project-switcher-trigger` 的 `data-scope` 在交互前后均须保持 `"all"`，且零单项目 Col 2 面板泄漏或旧作用域切换控件残留。
- **新增 4 项试用精修 R3 自动化 DOM 门禁（`R3_POLISH_DOM_GATE_IDS`，含 `r3-good-desktop` / `r3-bad-desktop` 夹具）**：
  1. **`r3:all-avatars-badges-circular`**：可见 `[data-avatar-kind]`、`[data-avatar-shape]`、`.gs-v2-proj-badge`、`.gs-mob-proj-badge` 与群聊 `#` 徽标均须正圆（`borderTopLeftRadius >= minSide * 0.45`、零 `rect[data-avatar-frame]`、具属性者 `data-avatar-shape="circle"`）。
  2. **`r3:global-board-no-workflow-or-studio`**：`col2-global-board-panel` 内严禁出现 `col2-studio-tool-workflows` / `col2-studio-tool-studio` 及「工作流编排 / 创意工作室 / 创作工作室」文案。
  3. **`r3:global-team-sole-workflow-no-dup-collab`**：`col2-global-team-panel` 内严禁出现重复 `col2-studio-group-collab` 与 `col2-studio-tool-studio`，且必须唯一承载 `col2-studio-tool-workflows`。
  4. **`r3:switcher-footer-creator-and-new-project`**：项目切换器（桌面弹层 / 移动 Bottom-Sheet）底部须同时包含「创意工作室」与「新建项目」，且内部项目徽标 100% 正圆。
- **新增 4 项试用精修 R5 自动化 DOM 门禁（`R5_POLISH_DOM_GATE_IDS`，含 `r5-good-desktop` / `r5-bad-desktop` 夹具）**：
  1. **`r5:col1-no-collapse-btn-has-resize-handle`**：Col 1 内零可见 `rail-expand-toggle` 按钮，且存在 `col1-resize-handle`（`cursor: col-resize`）。
  2. **`r5:col2-non-collapsible-resizable`**：Col 2 可见时零折叠/恢复按钮（`sidebar-collapse-button` / `col2-collapse-btn` / `col3-restore-col2-btn` / `col2-restore-btn`），且存在 `left-sidebar-resize-handle`（`cursor: col-resize`）。
  3. **`r5:comm-header-only-dock-toggle`**：会话/主管顶栏零「简报详情」「成员列表」「成员档案」按钮，收起态（`col4Open=false`）右上角严格仅有 1 枚 `header-tool-dock-toggle`，展开态隐藏。
  4. **`r5:global-comm-no-discussions`**：全局会话与移动端工作室列表零 `col2-studio-tool-discussions` / `mobile-studio-page-discussions` 及「方案讨论室」文案，且保留 `col2-studio-tool-global_chat`（全局调度）。
- **新增 5 项试用精修 R6 自动化 DOM 门禁（`R6_POLISH_DOM_GATE_IDS`，含 `r6-good-desktop` / `r6-bad-desktop` 夹具）**：
  1. **`r6:topbar-drag-and-controls-nodrag`**：桌面顶栏空白区 `-webkit-app-region: drag`，内部交互控件与调宽手柄均为 `no-drag`。
  2. **`r6:auto-hide-5px-scrollbar-mounted`**：`:root` 挂载 `--gs-scrollbar-thumb`，样式表含 `5px` `::-webkit-scrollbar` 与 `[data-gs-scrolling="true"]` 显隐规则。
  3. **`r6:fixed-height-modal-stable`**：`.gs-modal-fixed-height` 弹框具备固定合理高度、内部滚动区，且切页高度跳动 `<= 1px`。
  4. **`r6:unified-36-avatars-no-click-avatar`**：统一头像网格为 `36` 张 `studio-a` 预设、零调色板/旧 `12/24 款` 文案、零 `profile-avatar-toggle-btn` 且头部头像不可点击弹窗（显式「头像设置」触发）。
  5. **`r6:chat-36px-real-identity-and-inline-brief`**：聊天流头像为 `36×36px` 正圆，发送者名禁 `"制作人"`、副标禁 `"Owner"`，且主管简报卡非顶置（`data-brief-placement="inline-message"`）。
- **新增 3 项设置中心重整 R7 自动化 DOM 门禁（`R7_POLISH_DOM_GATE_IDS`，含 `r7-good-desktop` / `r7-bad-desktop` 夹具）**：
  1. **`r7:settings-3groups-12items`**：设置 Col 2 侧栏分组严格为 `preferences / agents / connections`（3 组，禁旧 `studio` 组），导航项总数精确为 `12` 且保留 `models`、`templates`、`studio_members`、`plugins`。
  2. **`r7:plugins-unified-9-no-legacy-section`**：严禁复现 `#settings-markdown-plugins-section` / `settings-plugin-toggle-*` 旧区块；未筛选态统一插件列表项 `>= 9` 且包含全部 6 个内置 `markdown_renderer`（`gs.diagram`、`gs.media-player`、`gs.callout`、`gs.math`、`gs.attachment-links`、`gs.code-script`）。
  3. **`r7:settings-no-promode-or-dead-switches`**：设置内容区严禁复现 `pro-mode-toggle`、「专业工程视图」文案、`#settings-org-budget-link-section` 空壳预算跳转卡、6 个死 `org-feature-flag-*` 开关及模板自我跳转按钮。
- **验收命令**：`node --check scripts/verify-ui-v3-visual.mjs && node scripts/verify-ui-v3-visual.mjs --static-gates && TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio node scripts/verify-ui-v3-visual.mjs --self-test --port 3992`（Mobile v9.0 几何门禁：`geometry:mobile-header` = **`48px`**，`geometry:mobile-tab-bar-items` = **`4`**，基线 `app-baseline-desktop` `PASS 32 · FAIL 0`、`app-baseline-mobile` `PASS 28 · FAIL 0`）。
