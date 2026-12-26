---
name: gamestudio-ui-design
description: GameStudio UI 设计规范 v7.0（3+1 空间架构与纯图标优先系统 + Style Unification v4，基于 Multica OKLCH 令牌）设计规范与视觉验收技能（全出血 Col 1 52/180px + Col 2 260px 统一 4 槽 + Col 3 1128px/78.3% + Col 4 400px RightDock · 6 处假嵌套侧栏清零 · 复活 MemberSessionList 与 Worker 会话 · 统一 Docs 三账本/报告/创意/Wiki/归档 · 项目内就地设置与救回通用能力库 · [🌐][▶][+][◫] 根治暗门与运行中控台更名 · 58 处图标优先替换与 6 条反神秘肉护栏 · Win 138px 动态安全内收 · 移动端 390×844 对齐 · Style v4 三铁律 · 7 静态 + 5 项 3+1 DOM 视觉门禁）。修改前端样式或组件布局时必读。
---

# GameStudio UI 设计与视觉规范（v7.0 · `3+1` 空间架构与纯图标优先系统 + Style v4）

## 1. 必读设计基线
- 现行权威规范：[ui-design-system.md](docs/art/ui-design-system.md)（v7.0，canonical，`supersedes: 6.1`）
- 硬约束账本：[CONSTRAINTS.md](docs/_ledger/CONSTRAINTS.md)（第 1、4 节）
- 审计与蓝图参考：`/Volumes/FData/MacStorage/Temporary/gamestudio/layout-3col-v5/{01-complete-ia-cohesion-audit,02-3plus1-spatial-icon-system}.md`
- > 历史迁移注记（已废弃）：旧 v4.0 五件套外壳、v5.0/v6.0/v6.1 两栏宽侧栏 `V1Sidebar (246px)` + 6 处假嵌套内层侧栏、`V1SettingsSidebar` 整栏劫持、`[⊞]` Alt/右键暗门、Linear 信号条优先级与旧移动分段条已 `superseded`，严禁复现。

## 2. 不可违背的 v7.0 `3+1` 外壳、IA 合龙与图标系统契约
1. **全出血 `3+1` 空间几何（`--app-shell` → `--sidebar` → `--page-canvas` + `0.5px` Retina 细线）**：
   - **Col 1 纯图标域导航轨（`col1-rail`）**：默认 **`52px`**，可选切换 **`180px`** 紧凑文字轨（`⌘⇧\` / `Ctrl+Shift+\`），永不隐藏；**确定性自动折叠**：`col4Open && vw <= 1680` 时自动 `180 → 52px`（保留 `col1UserPrefExpanded`，关 Col 4 后自动恢复）；`1280×800` 下零垂直滚动（`684px < 800px`）；macOS 顶内收 `36px`，Win/Linux 位于 `32px` 拖拽条下；激活仅 `--sidebar-accent` 柔底，**进入设置态全程驻留**。
   - **Col 2 统一上下文主列表（`col2-list`）**：默认 **`260px`**（拖拽 `220..320px`），一键折叠至 **`0px`**（`[◧]` / `⌘B` / `Ctrl+B`，Col 3 左端亮唤回钮）；8 大域共用 4 槽模板（`44px` 标题头 + `32px` `/` 搜索 + `28px` 无框筛排 + 分组列表，激活项仅 `--surface-selected` 柔底 + 字重 `600`）。
   - **Col 3 主画布（`col3-canvas` / `.gs-main-canvas`）**：`flex-1`，舒适下限 **`520px`**（绝对兜底 `340px`）；`1440×900` 默认 **`1128px / 78.3%`**、`3+1` 全开 **`728px`**（Col 4 `400px`）、Col 2 折叠宽看板/预览 **`948px + 440px`**（极宽无右栏 `1388px / 96.4%`）；全站与 6 老工具页统一显式 **`h-[48px]`** `PageHeader`（禁用 `h-12`）。
   - **Col 4 按需 RightDock（`col4-dock`）**：**冷启动默认关闭**，按需打开 **`400px`**（`320..680px`，Win 无框下限 `340px`，`≤1280px` 默认 `360px`），统一 `48px` 外壳头（`[↗][↺][⋯][×]`），保留全部 **20 类内置 Pane**（含 `knowledge_doc`，`project_overview` 更名为 **`运行中控台`**）。
2. **Col 1 精确清点（Zone A 2 + Zone B 6 + Zone C）与角标唯一性**：
   - Zone A：项目切换徽标（他项待办仅 `6px` `--warning` 点）+ 全局搜索（`⌘K`）。
   - Zone B（严格 6 核心项目域）：`收件箱`（**全站唯一数字角标 `v1-nav-inbox-badge`**，仅计 `轮到你`）· `会话`（`6px` `--brand` 点）· `工作` · `文档` · `团队与能力`（`6px` `--warning` 提案点）· `游戏预览`（`6px` `--success` 点，严格 `C1` 零双高亮）。
   - Zone C（`mt-auto`）：内置浏览器 · 执行轨迹与队列 · `工作室中心`（全部项目 + **全部 9 项工具含救回的 `通用能力库`**）· 通知中心（**仅 `6px` `--brand` 圆点，禁数字角标**）· 设置与模型矩阵（Col 1 驻留）· 展开/收起图标轨 · Owner 头像菜单（额度脉搏/主题/安全/重启/退出）。
3. **6 处假嵌套侧栏清零与核心域合龙**：
   - 移除报告 `268px`、Wiki `248px`、`ProjectCapabilitiesView` `gs-split-grid`、`DiscussionsView` `gs-discussions-grid`、`ChatsView` `220..300px` 内层侧栏及 `V1SettingsSidebar` 整栏劫持；`ChatOutlineNav` 收入 Composer Popover。
   - **`会话` Col 2**：复活 **`MemberSessionList` 多会话树** + **`运行中 Worker 实时会话`**；`DirectorDigestCard` 并入 `SupervisorBriefCard`；保留 `36px` 折叠条与 4 场景 `<UnifiedChatHeader/Stream/Composer />`（`760×92px`, `radius=12px`, `barH=32px`, `28×28` 发送钮，`0px` 误差）。
   - **`工作` Col 3**：`概览/看板/列表/甘特/依赖`（`<960px` 退化纯图标零重叠）；`WorkItemCard` 无框等宽 `P0..P3` + 4 行防截断执行人布局；任务详情含 5 子 Tab（`详情/方案/报告/代码变更/执行轨迹`）。
   - **统一 `文档` Col 2**：聚合 `核心三账本`（`[Lock]` 禁删）+ `任务报告` + `创意方案`（`ExplorePlan`）+ `项目 Wiki`（`PUT/DELETE /api/projects/:id/knowledge/file`）+ `过程产物归档`（`[shield-check]` `wiki-governance-toggle`）；保留 IssueStudio 纯文本筛排、琥珀虚下划线 + `💬 N`、5 项折叠改动文件（无左竖条）、无左轨道 QA 摘要与 `WikiFilterPopover` `900px` 无裁剪。
   - **`团队与能力` Col 2**：就地承载项目配置（自动化/成本/渠道/项目设置与目录体检 `ProjectStructureStandardizationPanel`、`orgMode`、`DeleteProjectConfirmDialog`），**永不踢出至全局设置**；`OrgGraphPanel` 0 胶囊 / 0 带框钮。
4. **固定页眉工具簇 `[🌐][▶][+][◫]` 与 `C1–C8` 超链接契约**：
   - Col 3 页眉最右固定 `[🌐 browser]` · `[▶ preview]` · **`[+ header-tool-launcher]`（普通左键无论 0 或多 Tab 永远直开工具菜单：连接器/协作轨迹/`运行中控台`/全局队列/待我拍板队列/插件）** · `[◫ dock-toggle]`；彻底根治旧 `[⊞]` Alt/右键暗门。
   - 保留 `C1–C8`：`reconcile_project_scope`、`resolveCanonicalSingletonKey`、`createTab()`、`Right→Right` 压栈、`↗` 提升单实体、`Esc` LIFO 退栈。
5. **动态 Windows `138px` 无框安全区路由**：
   - 非 macOS Electron 启用 `--gs-nonmac-electron-inset-r: 138px`；`data-col4-open="false"` → 仅 Col 3 顶栏预留 `138px`；`data-col4-open="true"` → Col 3 额外内收清零为 `0px`，迁至 Col 4 顶栏（`minWidth ≥ 340px`）；空白拖拽区 `drag`、交互控件 `no-drag`。
6. **L1–L4 语法、58 处图标优先方向与 6 条反神秘肉护栏**：
   - 按钮高度 `⊆ {24, 28, 32, 48}`、中心 Y 极差 `≤ 4px`、L4 `≤ 4` 汉字且每屏 `≤ 1` 枚；平台感知快捷键（Win/Linux 禁硬编码 `⌘`）。
   - **6 条反神秘肉护栏**：① 不可逆/破坏性操作必带图标+红色动词文案；② 业务决策/拍板必保留清晰动词；③ Col 2 列表与分组头保留可读文本；④ 动态实体与关键状态值（模型/数字/无框 `P0..P3`）保留文本；⑤ 弹窗主提交与空态 CTA 保留 `≤4` 汉字动词；⑥ 每个纯图标控件必具 `aria-label`、`StudioTooltip`（含快捷键）、1:1 唯一语义映射与桌面 `≥28×28` / 移动 `≥44×44` 热区。
7. **移动端（`390×844`）对齐**：
   - `44px` `MobileProjectHeader` Bottom-Sheet 切换器 + 5 等分 `MobileTabBar`（**`收件箱`［唯一数字角标］/ `工作` / `会话` / `预览` / `更多`**）+ 3 分组 `MobileMorePopover`（当前项目：文档/团队与能力；工具：内置浏览器［解除 `desktopOnly`］/执行轨迹与队列/连接器/通知中心［仅 `6px` 圆点］；全局与账户：全部项目与工作室［`MobileStudioPagesList` 含**全部 9 项工具含 `通用能力库`**］/`MobileSettingsHome`）+ 单一 LIFO `MobileHyperlinkSheet`（`2/2 → 1/1 → closed`，`id="execution-inspector-drawer"`），OTA `minNativeVersion=0.5.0`。

## 3. 令牌、Style v4 三铁律、历史不变量与自动化门禁
- 仅消费 `multica-tokens.css` 与 `themes.ts`（34 套主题）；10 级整数字号阶梯（**零半像素字号、零 `<11px` 字号、零 `backdrop-filter`、零 `BANNED_HEXES`**）；24 款几何预设头像（`b01..b12` / `h01..h12`）；禁旧文案（`团队与机器人`、`143/144`、标题行 `项目总管`/`添加`）。
- **Style Unification v4 永久三铁律**：① **零左竖条 / 弯角标签栏**（禁 `border-l-2+`、`border-left >= 1.5px`［仅 `.gs-checkbox:checked::after` 豁免］、`box-shadow: inset >=1.5px 0 0 ...`）；② **零杂散带框按钮**（非主操作无框无 ring，仅实心 `--primary` CTA 与 `ConfirmDialog` 确认/危险主钮实心，表单控件保留描边）；③ **去胶囊化单行极简信息密度**。
- **保留历史不变量**：`1fe9316` CSS 防黑屏不变量（`html, body, #root { overflow: hidden; }`、`.gs-main-canvas { position: relative; }`、`.gs-switch-control { position: relative; }`）与 `4417594` v3.1 模型池 + 能力矩阵不变量（`ModelPickerModal`、`DispatchTagSandboxBar`、未选模型全站隐藏）。
- **验收门禁**：`node scripts/verify-ui-v3-visual.mjs --static-gates`（**7 项静态规则全量保持零命中**）+ 实机 DOM 门禁（`--self-test` & `npm run verify:ui-real`），含 Style v4 的 `style:no-left-accent-bar` / `button:no-stray-boxed-controls` 与新增 **5 项 `3+1` 门禁**：`col1:rail-width`、`col2:unified-no-nested-sidebar`、`col3:canvas-ratio`、`dock:left-click-tool-launcher`、`win:dynamic-138px-inset`。
