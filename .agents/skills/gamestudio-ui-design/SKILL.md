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
   - **Col 1 纯图标域导航轨（`col1-rail`）**：默认 **`52px`**，**取消折叠图标按钮**，改为拖拽右边缘（`col1-resize-handle`，`6px` 居中热区）在 **`52px ↔ 180px`** 紧凑文字轨间展开/收起（阈值 `116px`，支持双击与 `⌘⇧\` / `Ctrl+Shift+\`），永不隐藏；设置中心「通用 → 左侧导航栏默认状态」（`settings-rail-default-mode`，默认收起）独立控制冷启动默认值，运行期拖拽不覆盖启动默认值；**确定性自动折叠**：`col4Open && vw <= 1680` 时自动 `180 → 52px`；`1280×800` 下 **7 项域导航零垂直滚动**；macOS 顶内收 `36px`，Win/Linux 位于 `32px` 拖拽条下；激活仅 `--sidebar-accent` 柔底，**进入设置态全程驻留**。
   - **Col 2 统一上下文主列表（`col2-list`）**：默认 **`260px`**（拖拽 `220..320px`），**R5 禁止折叠，仅保留拖拽调宽**（移除全部 `[◧]` / 折叠 / 恢复钮与 `⌘B` / `Ctrl+B` 快捷键，忽略历史 `col2Collapsed: true`）；独立全宽「看板」与「创意工作室」继续保持声明式无 Col 2 布局（无恢复钮）。各域共用 4 槽模板（`44px` 标题头 + `32px` `/` 搜索 + `28px` 无框筛排 + 分组列表，激活项仅 `--surface-selected` 柔底 + 字重 `600`）。
   - **Col 3 主画布（`col3-canvas` / `.gs-main-canvas`）**：`flex-1`，舒适下限 **`520px`**（绝对兜底 `340px`）；`1440×900` 默认 **`1128px / 78.3%`**、`3+1` 全开 **`728px`**（Col 4 `400px`）；全站统一显式 **`h-[48px]`** `PageHeader`（禁用 `h-12`）。
   - **Col 4 按需辅助面板（`col4-dock` / RightDock · 方案 A）**：**冷启动默认关闭**，按需打开 **`400px`**（`320..680px`，Win 无框下限 `340px`，`≤1280px` 默认 `360px`），收起态保持后台挂起标签零重载瞬时恢复；展开态为顶部 `48px` 单层多标签栏（`[↗][↺][⋯][◫]`，零重复 `+` 菜单）+ 下方 `flex-1` 内容区 + 最右附着 **`36px` 纯独立工具轨**（`right-dock-tool-rail`，仅收 **3 个 A 类独立工具**：`内置浏览器` / `游戏预览` / `连接器`；严禁出现 `execution_trace`/`trace`、`project_overview` 等 17 类 B 类上下文查看器）；保留全部 **20 类内置 Pane** 注册与 `C1–C8` 自动展开（`project_overview` 为 **`运行中控台`**）。
2. **Col 1 精确清点（Zone A 2 + Zone B 7 + Zone C）与角标唯一性**：
   - **Zone A（2 项）**：**左上项目切换器**（置顶 **`全部项目`** 单一作用域开关，基于统一 **`WorkspaceScope`** `{ kind: "all" } | { kind: "project"; projectId }` 在全部 7 域［桌面 + 移动］原地交互并保持 `data-scope="all"`，仅通过左上切换器显式选项目才退出全局态；角标对齐单项目角标列；**禁底部 `v1-nav-all-projects`**）+ 全局搜索（`⌘K`）。**已移除 `rail-expand-toggle` 按钮**，展开/收起统一走右缘 `col1-resize-handle` 拖拽/双击与 `⌘⇧\` / `Ctrl+Shift+\`，默认值由设置页 `settings-rail-default-mode` 控制。
   - **Zone B（严格 7 核心项目域）**：`收件箱`（**全站唯一数字角标 `v1-nav-inbox-badge`**，仅计未读，含 `待我拍板` / `已完成交付` / `异常提醒`）· `会话`（`6px` `--brand` 点）· **`任务`** · **`看板`** · `文档` · `团队与治理`（`6px` `--warning` 提案点）· `游戏预览`（`6px` `--success` 点，严格 `C1` 零双高亮）。
   - **Zone C（`mt-auto`）**：**仅保留单个干净的用户头像触发器（`account-menu-trigger`）**，打开 Codex 风格账户菜单浮层（**`data-popover-placement="top-start"`，紧贴触发器正上方左对齐弹出、`8px` 间距、视口夹紧 `maxHeight`、零遮挡触发器**；内含设置 `⌘,` / `Ctrl+,`、额度脉搏、明暗主题切换、账户与安全、维护与退出登录）；**已移除旧底部内置浏览器/执行轨迹/通知铃铛/独立设置按钮与旧底部折叠钮**。
3. **v8.0 关键 IA 升级、6 处假嵌套侧栏清零与试用精修 R1 契约**：
   - 保持报告 / Wiki / 能力 / 讨论 / 会话 / 设置零内层假侧栏。
   - **Inbox Zero `收件箱`**：**彻底移除「推进中 / working」分组与空分类头**；单项目/全局严格由左上项目切换器驱动，**零内部重复项目筛选**；标为已读 / 全部已读立即移出（`2.5s` 可撤销 Toast）并实时同步左轨角标，筛选下拉提供 **`已读历史`**；Col 3 原地完整渲染「已完成交付」交付报告（`InboxInlineReportPane`）与「待我拍板」完整决策上下文（`InboxInlineDecisionPane`）。
   - **Orca 风格 `会话` 树（R1/R6 精修）**：**移除「机器人 N / 协作成员 N / 群聊 N」分类分组头**（0 群聊隐藏空头）；桌面与移动会话树统一 **`40×40px` 大头像**（`ChatMemberAvatar`），机器人头像左下角带中性机器人身份角标、右下角带同心运行环（横向隔离零重叠）；**展开/收起箭头移至最右侧**（桌面静息 `opacity: 0`、悬停/聚焦显现，移动低饱和常显）；**R6 精简机器人 `⋯` 菜单**（人设/头像/记忆/权限预算合并为单一「设置」入口，保留新建会话/发消息/置顶/静音/移除）、**子会话渐进展开 `3 → +5`**（无框「查看更多 (N)」）；4 场景统一 `<UnifiedChatHeader/Stream/Composer />`（**单 `[+]` 触发钮**，`0px` 误差）+ 右缘 **`16px` 绝对定位刻度大纲**（`ChatTurnMinimapOutline`，零布局抖动、零 `backdrop-filter`）；**R6 聊天流统一 `36×36px` 正圆大头像**（复用 Track 2 `UserAvatar`/`MemberAvatar` `size={36}` + `ChatSenderIdentity` 消费 `resolveCurrentUserIdentity`，持久化 `roleTitle` 迁移 `048`，禁 `Owner` 英文泄漏与 `"制作人"` 冒充用户名）+ **取消顶置「今日简报」横条**，改为仅在有事项时于聊天流内渲染 `SupervisorBriefCard`（`data-brief-placement="inline-message"`，风险链接齐平 `gs-comm-link`）。
   - **独立 `任务`（IssueStudio 主从详情）**：Col 2 `全部任务` **隐藏所有 0 条空分类**，空项目/空筛选展示极简 `col2-work-empty`；支持父子任务/子工单嵌套与统一 `·` 分隔；Col 3 隐藏 `← 返回看板`，Row 1 单一实心主流程钮，Row 2 四轻页签（`总纲 | 技术方案 | 执行过程 | 交付报告`），内联 `32px` stepper + 右缘 `16px` 标题刻度大纲（`TaskDocMinimapOutline`）。
   - **独立全宽 4 列 `看板`（R1 精修）**：自动收起 Col 2，贴底零死区；**彻底移除 `kanban-column-needs_you`、`ProjectNeedsYouStrip` 以及已完成列整列折叠条（`kanban-done-collapse-toggle` / `kanban-done-folded-summary`）**；**0 条已完成时整列隐藏（3 等分列）**，有已完成时按近期倒序直接展示前 5 项 + 无框 `展开查看更多 / 收起`；`列表` 为全出血 Linear 分组表、`甘特` 为无缝全出血时间轴、`依赖` 为全出血可读拓扑图；卡片微分隔符统一为 `·`。
   - **纯化 `文档`（R1 精修）**：聚合核心三账本/策划/程序/美术（`DESIGN.md` 归美术）/QA + 历史归档（`[🛡️]` 治理），**零任务报告**；**单搜索筛选 + 排序图标收纳页头**（移除冗余类别下拉行），**全部分组（含 `核心三账本`）默认折叠**（仅自动展开当前激活文档所属分组，并隐藏 0 文档空桶），**全站禁外露多芯片筛选墙**。
   - **极简 `游戏预览` Col 2（R1 精修）**：**仅保留 `验收截图`（`col2-preview-group-screenshots`）与 `构建报告`（`col2-preview-group-reports`）** 及极简空态，所有预览源/视口/刷新/截图控制仅在 Col 3 舞台顶栏提供。
   - **`团队与治理` / 设置**：项目内就地配置与能力库下拉收敛；**全局团队与治理**删掉重复跨项目协作分组，严格收敛为 5 项治理工具（角色模板库 / 通用能力库 / **工作流编排［唯一归属，重击左栏仍停留］** / 节点与治理 / 用户与权限［受 `user_manage` 门控］）；全局看板移除「工作流编排」与「创意工作室」，仅保留总览、跨项目看板及按项目筛选。**「创意工作室」**（Multica Quiet Editorial）唯一入口位于桌面与移动端项目切换器底部（紧挨「新建项目」），打开时保留单/全部项目作用域；保留 `orgMode` 与 `DeleteProjectConfirmDialog`。
   - **全局↔单项目全 7 域强同步（R3 精修）**：全部 7 域（收件箱 / 会话 / 任务 / 看板 / 文档 / 团队与治理 / 游戏预览）在单项目与「全部项目」模式间共享并实时同步状态与隔离作用域，含项目主管会话历史、草稿、直达主管对话（点击展开项目下的主管机器人）、成员私聊、任务计数与评论/报告、文档切换隔离、预览序列守卫与收件箱跨作用域已读同步。
   - **收起态极简单钮 `[◫]`、去方向文案与 `C1–C8` 超链接契约（方案 A / R5）**：
   - 收起态（`col4Open=false`）Col 3 页眉（含主管/成员/群聊会话顶栏）最右**仅保留 1 枚 `[◫]` 切换图标**（`header-tool-dock-toggle`，后台有挂起标签时右上显示 **`5px` 中性圆点**、零数字徽章；已移除旧 `[🌐]`、`[▶]`、`[+]` 及会话顶栏 `简报详情` / `成员列表` / `成员档案` 按钮；群成员查看与增删低调并入群标题 / 群信息弹窗）；展开态 Col 3 隐藏该钮，统一由辅助面板顶栏最右收起钮收起。全站移除「方案讨论室」入口（旧路由回退至默认全局会话），完整保留「全局调度」。全站禁用「展开右侧」「展开右侧栏」「收起右侧栏」「右侧栏」「右侧查看器」等方向性文案，统一使用「打开辅助面板 / 收起辅助面板 / 辅助面板 / 快捷工具」（保留平台感知 `⌘.` / `Ctrl+.`）；保留 `C1–C8`。
5. **动态 Windows `138px` 无框安全区路由**：
   - 非 macOS Electron 启用 `--gs-nonmac-electron-inset-r: 138px`；`data-col4-open="false"` → Col 3 顶栏；`data-col4-open="true"` → 迁移至 Col 4 顶栏（`minWidth ≥ 340px`）。
6. **L1–L4 语法、图标优先与 6 条反神秘肉护栏**：
   - 按钮高度 `⊆ {24, 28, 32, 48}`、中心 Y 极差 `≤ 4px`、L4 `≤ 4` 汉字且每屏 `≤ 1` 枚；平台感知快捷键；严守 6 条反神秘肉护栏。
7. **移动端（`390×844`）对齐**：
   - `44px` `MobileProjectHeader` Bottom-Sheet 切换器（**`comm` 列表页隐藏重复外部放大镜**，详情页单返回钮且 `/profile` 请求 `<=2`）+ 5 等分 `MobileTabBar`（**`收件箱`［唯一数字角标］/ `会话` / `任务` / `预览` / `更多`**）+ **零桌面 `right-dock-utility-cluster` 泄漏** + `MobileMorePopover` + 单一 LIFO `MobileHyperlinkSheet`，OTA `minNativeVersion=0.5.0`。

## 3. 令牌、Style v4 三铁律、历史不变量与 v8 自动化门禁
- **R6 桌面交互精修（顶栏全宽拖拽 · 极细自动隐藏滚动条 · 固定高度弹框）**：桌面端 Col 1–4 顶栏空白区域统一启用 `-webkit-app-region: drag`，全部交互控件与调宽手柄显式声明 `no-drag`；全站滚动容器统一挂载 `5px` 极细圆角自动隐藏滚动条（`auto-hide-scrollbars.ts/css`，静息透明 → 滚动显现 → 停滚 `2s` 淡出，零触碰 `scrollTop`/`overflow` 保持 `1fe9316` 不变量）；多页签/多步骤/列表型弹框（`AddMemberModal`、`CreateProjectModal`、`CommandPalette` 等）采用 `.gs-modal-fixed-height` 固定高度与粘性页脚、中间区域内部滚动，切换页签零高度跳动。
- 仅消费 `multica-tokens.css` 与 `themes.ts`（34 套主题）；10 级整数字号阶梯（**零半像素字号、零 `<11px` 字号、零 `backdrop-filter`、零 `BANNED_HEXES`**）；**36 款风格 A 统一职业头像**（9 大游戏职业 × 4 款 `256×256` WebP，`apps/web/public/avatars/studio-a/`，人类与机器人 100% 通用，禁止点击头部头像直改头像，统一经显式「头像设置」触发）与全站项目徽标 / 群聊 `#` 徽标统一为**100% 正圆形**（`rounded-full`、`data-avatar-shape="circle"`）；用户统一身份（显示名称 + 36 款头像 + 可配置职位/头衔 `roleTitle`，迁移 `048_user_role_title.sql`）实时同步设置/账户菜单/团队与全部聊天流；禁旧文案（含统一为「创意工作室」，不再使用「创作工作室」与旧「12 款 / 24 款」头像文案）。
- **Style Unification v4 永久三铁律**：① 零左竖条 / 弯角标签栏；② 零杂散带框按钮；③ 去胶囊化单行极简信息密度。
- **保留历史不变量**：`1fe9316` CSS 防黑屏不变量（`scrollDelta=0` / `heightDelta=0`）与 `4417594` v3.1 模型池 + 能力矩阵不变量。
- **验收门禁**：`node scripts/verify-ui-v3-visual.mjs --static-gates`（**8 项静态规则全量零命中，含 `copy:no-directional-dock-label`**）+ `--self-test --port 3988` & `npm run verify:ui-real`：含 Style v4 + **5 项 `3+1` 门禁**（`col1:rail-width`、`col2:unified-no-nested-sidebar`、`col3:canvas-ratio`、`dock:scheme-a-single-toggle-and-rail`、`win:dynamic-138px-inset`）+ **4 项 v8 DOM 门禁**（**`composer:single-plus-trigger`**、**`outline:overlay-zero-layout-shift`**、**`mobile:no-desktop-dock-cluster`**、**`filters:no-exposed-chip-wall`**）+ **6 项 R1 精修 DOM 门禁**（**`rail:minimal-top-collapse-single-avatar`［R5 更新：要求零 `rail-expand-toggle`］**、**`board:done-no-fold-bar-and-hide-empty`**、**`docs:single-filter-and-default-collapsed`**、**`preview:col2-artifacts-only`**、**`inbox:zero-working-and-empty-groups`**、**`chat:40px-avatar-bot-badge-right-expand`**）+ **3 项 R2 精修 DOM 门禁**（**`avatar:all-circular-frame`**、**`popover:account-menu-above-trigger`**、**`scope:all-projects-inline-stay-global`**）+ **4 项 R3 精修 DOM 门禁**（**`r3:all-avatars-badges-circular`**、**`r3:global-board-no-workflow-or-studio`**、**`r3:global-team-sole-workflow-no-dup-collab`**、**`r3:switcher-footer-creator-and-new-project`**）+ **4 项 R5 精修 DOM 门禁**（**`r5:col1-no-collapse-btn-has-resize-handle`**、**`r5:col2-non-collapsible-resizable`**、**`r5:comm-header-only-dock-toggle`**、**`r5:global-comm-no-discussions`**）+ **5 项 R6 精修 DOM 门禁**（**`r6:topbar-drag-and-controls-nodrag`**、**`r6:auto-hide-5px-scrollbar-mounted`**、**`r6:fixed-height-modal-stable`**、**`r6:unified-36-avatars-no-click-avatar`**、**`r6:chat-36px-real-identity-and-inline-brief`**）。
