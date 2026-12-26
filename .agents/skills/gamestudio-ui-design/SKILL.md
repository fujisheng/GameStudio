---
name: gamestudio-ui-design
description: GameStudio Unified UI v3（规范 v6.1 / Style Unification v4，基于 Multica UI v2）设计规范与视觉验收技能（L1–L4 图标优先控件语法 · 零左竖条/弯角标签栏 · 零杂散带框按钮 · RightDockUtilityCluster [🌐][▶][⊞] 与底脚铃铛圆点 · UnifiedChatComposer/Header/Stream 0px 误差 · knowledge_doc 与严格三栏超链接契约 · 无框等宽 P0/P1 优先级 · IssueStudio 报告/Wiki 纯文本筛选与琥珀批注 · MobileHyperlinkSheet LIFO 栈与 3 分组更多菜单 · Windows 无框右上安全内收 · 7 项静态 + 扩展 DOM 视觉门禁）。修改前端样式或组件布局时必读。
---

# GameStudio UI 设计与视觉规范（Unified UI v3 · v6.1 / Style Unification v4）

## 1. 必读设计基线
- 设计规范：[ui-design-system.md](docs/art/ui-design-system.md)（v6.1，canonical，`supersedes: 6.0`）
- 总重构蓝图：[2026-12-26-gamestudio-unified-ui-v3-redesign.md](docs/superpowers/specs/2026-12-26-gamestudio-unified-ui-v3-redesign.md)
- 硬约束账本：[CONSTRAINTS.md](docs/_ledger/CONSTRAINTS.md)（第 1、4 节）
- > 历史迁移注记（已废弃）：旧 v4.0 五件套外壳、`P-B 50/50` 硬切、Linear 信号条优先级与旧移动分段条已 `superseded`，严禁在新代码中复现。

## 2. 不可违背的 Unified UI v3 外壳、控件与三栏契约
1. **外层底框（`--app-shell`）与平台安全区**：Web 与 macOS 无全宽顶栏；macOS Electron 在 `V1Sidebar` 顶部内收 `36px` 原生红绿灯安全留白；Windows/Linux 非 macOS Electron 保留 `32px` 顶拖拽条，并对无右栏主画布 `PageHeader`/工具簇回退槽及展开态 `RightDock` 顶栏应用 **`--gs-nonmac-electron-inset-r`**。
2. **单一左侧栏 `V1Sidebar`（`246px` / 拖拽 `200..320px` / 折叠 `52px`）**：
   - Zone 1：`Top Project Switcher Popover` + 平台感知搜索 + 收起。
   - Zone 2：`收件箱`（唯一数字角标 `v1-nav-inbox-badge`，仅计 `轮到你`）+ `全部项目`。
   - Zone 3：`工作区 ▾`（看板/报告/Wiki/游戏预览［严格只切中栏无双高亮］）、`会话 ▾`（主管 + 群聊 + `+`）、`机器人 ▸`（默认折叠，1v1 / 团队［桌面 6 子 Tab］/ 项目能力）。
   - Zone 4：`44px` 底脚（额度脉搏 · **`[🔔]` 通知中心未读仅亮 `6px` `--brand` 圆点、禁数字角标** · 设置 · 主题 · 头像）。
3. **主画布 `AppShellCard`（`≥ 1120px` / `≥ 78%` @ `1440×900`）与 `RightDockUtilityCluster`**：
   - 全站主画布与 6 老工具页统一显式 **`h-[48px]`** `PageHeader`（禁用 `h-12`，防止 14px 根字号缩至 `42px`），最右常驻 **`<RightDockUtilityCluster />`（`[🌐][▶][⊞]`）**；6 老工具页隐藏 `WorkspaceOutlet` 外层顶栏与独立返回条（返回键内嵌页头）。
4. **L1–L4 图标优先控件语法与统一会话**：
   - L1 无框纯图标（`28×28`/`24×24`，`strokeWidth: 1.6` + Tooltip）；L2 无重框筛选触发器（`FilterTrigger`）；L3 无框下划线 Tab（`QuietTabs`）；L4 短词主钮（≤4 汉字，每屏 ≤1 枚）。顶栏按钮高度 `⊆ {24, 28, 32, 48}`，中心 Y 极差 `≤ 4px`。
   - 全站会话统一 **`<UnifiedChatHeader />`（`48px`/`44px`）+ `<UnifiedMessageStream />`（`max-w-[760px]`）+ `<UnifiedChatComposer />`（`760×92px`, `radius=12px`, `barH=32px`, `28×28` 圆发送钮）**，4 场景几何误差 `=== 0px`。
5. **按需 `RightDockHost`（19 Pane，含 `knowledge_doc`）与严格三栏超链接契约（`C1–C8`）**：
   - 冷启动默认关闭，`340..680px` 并排占流，统一 `48px` 外壳头（`[↗] [↺] [⋯] [×]`）。
   - `C2` 切项目执行 `reconcile_project_scope` 清理旧 `project` 域 Tab（`game_preview` 同步、`global`/`utility` 保留）；`C4` 实体/报告/Wiki `.md`/外链一律开右栏（外链走 `createTab()` 新开标签）；`C5` `Right→Right` 链式压栈、仅 `↗ 在主区打开` 提升单实体至中栏并关闭该单一 Tab；`C6` reducer 强生成 `resolveCanonicalSingletonKey`；`C7` `Esc` LIFO 出栈。
6. **核心视图升级**：
   - **看板**：`WorkItemCard` 改用**无框等宽 `P0/P1/P2/P3` 优先级**（取代 Linear 信号条）+ 4 行防截断执行人布局；容器 `<960px` 收起进度文本、`<860px` 紧凑内边距保证与 `[🌐][▶][⊞]` **零重叠**。
   - **报告 / Wiki（IssueStudio 极简风）**：纯文本筛选/排序行、无框柔底激活列表行、琥珀虚下划线 + 段落右侧 `💬 N` 批注；报告支持双行标题（`line-clamp-2`）、改动文件默认折叠展示 5 项 + `展开其余 N 个文件`、无左竖条激活文件行、无左轨道 QA 验收摘要与移动端零多余中点（`·`）；Wiki 支持 `PUT/DELETE /api/projects/:id/knowledge/file` 就地编辑与禁删三账本保护，`WikiFilterPopover` 在 `900px` 视口无滚动裁剪。
   - **设置态 `V1SettingsSidebar` 与去胶囊化表面**：原地替换 `V1Sidebar`（4 组 12 分类，含 v3.1 能力矩阵）；行内元信息统一纯文本 / `StatusDot` + `tabular-nums`，杜绝喧宾夺主的胶囊堆叠（`OrgGraphPanel` 0 胶囊 / 0 带框钮、`PluginStoreSection` 0 胶囊）；`ProjectCapabilitiesView` 与全部 6 个老工具页统一显式 `h-[48px]` `PageHeader`。
7. **移动端（`390×844`）**：`44px` 项目胶囊 Bottom-Sheet + 5 等分 `MobileTabBar`（`收件箱`/`看板`/`会话`/`预览` + 3 分组 **`MobileMorePopover`**，直达报告/Wiki/团队/浏览器/轨迹/连接器/通知/总览/`MobileStudioPagesList`/`MobileSettingsHome`）；全 19+ Pane 委托单一 **`MobileHyperlinkSheet`** LIFO 栈（`2/2 → 1/1 → closed`，保留 `id="execution-inspector-drawer"`），内置浏览器解除 `desktopOnly` 限制。

## 3. 令牌、排版、头像、Style v4 三铁律与自动化门禁
- 仅消费 `multica-tokens.css` 与 `themes.ts`（34 套主题）；全站 `apps/web/src/` **零半像素字号、零 `<11px` 字号、零 `backdrop-filter`、零 `BANNED_HEXES` 样式字面量**；保留 `1fe9316` CSS 防黑屏不变量。
- **Style Unification v4 永久三铁律（单一统一语法）**：
  - **零左竖条 / 弯角标签栏**：永久禁止在卡片、Callout、Diff/文件行、报告条目、导航项或列表行使用垂直左侧强调条（`border-l-2+`、`border-left >= 1.5px`［仅 `.gs-checkbox:checked::after` 豁免］、`box-shadow: inset >=1.5px 0 0 ...`）；激活/选中态统一使用整面柔底（`--surface-selected` / `--sidebar-accent`）+ 字重 `600`。
  - **零杂散带框按钮**：所有非主操作按钮遵循 L1–L4 无框语法（`border: 0`，静默透明，悬停 `--surface-hover`，激活态柔底无框线/无 ring 描边）；仅实心 `--primary` CTA 与 `ConfirmDialog` 最终确认/危险主按钮保留实心填充（表单 `input`/`select`/`switch` 保留控件描边）。
  - **去胶囊化与单行极简信息密度**：状态与分类优先以纯文本、`StatusDot` 与 `tabular-nums` 表达，禁止重复语义胶囊与嵌套线框。
- 24 款几何预设头像（`b01..b12` / `h01..h12`）与禁用旧文案清零（`团队与机器人`、`143/144`、标题行 `项目总管`/`添加`）。
- 验收命令：`node scripts/verify-ui-v3-visual.mjs --static-gates`（7 项静态规则，新增 `style:no-left-accent-border-tw` / `style:no-left-accent-border-css` / `style:no-left-inset-bar`）+ 实机 DOM 门禁（`--self-test` & `npm run verify:ui-real`，含新增 `style:no-left-accent-bar` 与 `button:no-stray-boxed-controls`）+ 12 张 2× Retina 实拍人工复核。
