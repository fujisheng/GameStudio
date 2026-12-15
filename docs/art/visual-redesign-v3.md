---
status: canonical
version: 3.0
supersedes: docs/art/visual-polish-v2.1.md
---

# GameStudio 全站界面视觉升级 v3.0（Studio Craft：简洁且优雅）

本文档记录工单 `[tkt-0689951e]` 对 GameStudio 网页端「从里到外」的系统性视觉与质感重塑方案、对标分析与实机验收结论。全部改动严格遵守 `docs/_ledger/CONSTRAINTS.md` 第 1 条「UI 布局与交互硬约束」（左栏固定 `252px`、中栏纯净无冗余 Tab、右栏 `340..680px` 并排停靠零遮挡、左下角仅头像触发器 + 订阅额度指示器唯一例外、5 分类设置中心与 `--gs-*` + 6 套调色板体系）。

## 1. 标杆调研与视觉诊断

### 对标产品与核心启示
- **Linear**：精准的 `0.5px/1px` Hairline 边界、克制的表面明度阶梯（`sidebar < canvas < surface < elevated`）、`font-feature-settings: "cv02", "cv03", "cv04", "cv11"` 与 `tabular-nums` 数据排版，彻底消除大面积厚重灰框感。
- **Codex Desktop / Raycast**：通透的毛玻璃顶栏与悬浮一体化输入舱（`.gs-composer`），通过多层光学阴影与微弱内高光建立「桌面原生工作室」触感。
- **Spline / PlayCanvas / Rive**：克制安静的工作台外框衬托游戏内容与交付产物，拒绝刺眼的霓虹渐变或高饱和纯色填满卡片。
- **Claude / Notion / Craft**：高可读编辑式排版、去框化正文流、单层化交互胶囊（消除盒子套盒子嵌套边框）与留白呼吸感。

### 改造前核心痛点诊断
1. **平面化灰白样板感**：旧默认中性灰缺少表面微层次与环境光感，部分卡片、胶囊与边框层级过重。
2. **盒中盒与喧宾夺主**：进度胶囊出现 4 层嵌套边框；成果验收卡与决策卡采用整块重色铺底，正文可读性与高级感不足；决策卡头像残留原生 Emoji `⚡`。
3. **全站割裂（13 个二级/专业视图遗留暗黑硬编码）**：`DashboardView`、`GameCreatorStudioView`、`BoardView`、`CapabilitiesView`、`WorkflowsView`、`NodesAndGovernanceView`、`UsersRbacView`、`DiscussionsView`、`ChatsView`、`InboxView`、`TaskChatPanel`、`TaskInspectorDrawer`、`ArtifactPreview` 累计残留 1,000+ 处 `bg-slate-900/950`、`border-slate-800`、`text-indigo-*`、`bg-cyan-500` 硬编码暗色类，导致浅色与多调色板下观感割裂。

## 2. v3.0 Studio Craft 核心重塑内容

1. **设计令牌与 6 套调色板精修（`apps/web/src/index.css` & `apps/web/src/lib/palettes.ts`）**：
   - 新增 `--gs-hairline`、`--gs-glass-bg`、`--gs-ambient-glow`、`--gs-shadow-ambient`、`--gs-card-accent-rail` 等材质令牌，并引入精细化光学字体特性（`cv02/cv03/cv04/cv11`）。
   - 精调 6 套调色板（`neutral / warm / obsidian / slate / sage / amber`）× Light/Dark 共 12 组组合的底色与文字阶梯（同步更新 `STUDIO_PALETTES` 色样与 PWA `manifest.webmanifest` / `index.html` `theme-color`），全部通过 WCAG 对比度自动化校验（正文 ≥ 7.0:1、次要 ≥ 4.5:1、辅助 ≥ 3.8:1、强调前景 ≥ 4.5:1）。
   - 新增 `.gs-brand-mark`（几何品牌徽章）、`.gs-editorial-card`（左侧 3px 语义光轨编辑式卡片，替代整块重色铺底）、`.gs-switch-track/.gs-switch-thumb`（触感药丸开关）、`.gs-login-stage`（柔和环境光登录画布）、`.gs-starter-card`（2×2 创作启动卡）与 `.gs-cover-surface`（调色板派生项目封面）。
2. **核心三栏与主会话区质感升级（`AppShell.tsx`、`ProjectDispatcherChatView.tsx`、`TurnExecutionStatusCard.tsx`、`MarkdownContent.tsx`）**：
   - 左侧栏顶部新增 `.gs-brand-mark` 品牌徽章与轻盈状态胶囊；顶栏面包屑改用精致 `chevron-right` 分隔符；左下角严格维持仅 `subscription-quota-trigger` + `account-menu-trigger`。
   - 对话空白态升级为 2×2 `.gs-starter-card` 创作引导卡；`progress_capsule` 消除多层嵌套边框；`decision_card` 与 `outcome_card` 采用 `.gs-editorial-card-*` 编辑式卡片并将决策头像 Emoji `⚡` 替换为标准 `StudioIcon`；底部输入舱升级为 `rounded-[20px]` 悬浮一体化形态。
3. **右侧停靠检查栏、5 分类设置中心与登录页（`ExecutionInspectorDrawer.tsx`、`StudioSettingsView.tsx`、`LoginView.tsx`、`QuickTriageView.tsx`）**：
   - 右侧检查栏保持严格非遮挡流内停靠（`420px` / `340..680px`），升级进度卡、Worker 列表与 0-Token 门禁状态点视觉层次。
   - 设置中心 6 套调色板卡片升级为更真实的微型三栏+会话+输入舱预览，开关控件升级为触感药丸 Toggle Switch（保留完整 `role="switch"` / `aria-checked` / `data-testid`）。
   - 登录页升级为 `.gs-login-stage` 柔和环境光画布与品牌徽章卡片。
4. **全站 13 个二级与专业工程视图零遗留改造**：
   - 彻底清除全部 13 个二级/专业视图中的硬编码 `slate-900/950` / `indigo-*` / `cyan-*` 暗黑原型类，统一迁入 `--gs-*` 语义令牌与 `.gs-card` / `.gs-btn-primary` / `.gs-input` / `.gs-badge` 体系，实现 6 套调色板 × 双主题全站无死角一致。

## 3. TDD 与实机验收证据

- **新增 TDD 断言套件**：`apps/web/tests/visual-redesign-v3.test.tsx`（6/6 用例，覆盖 v3 令牌、6×2 调色板色样同步、全仓 26+ 组件零硬编码暗色类检查、核心组件结构与 LoginView 渲染；严格遵守 Red → Green 闭环）。
- **门禁与全仓测试**：
  - `.gamestudio/gate.json`（`check-migrations.mjs` + `npm run typecheck`）：全绿。
  - `npm run build && npm run typecheck && npm test`：**58/58 测试套件、384/384 用例**全部通过。
- **Playwright / Chromium `1360x860` 真实服务验收**：
  - `npm run verify:ui-real`：通过（`consoleErrors=0, exceptions=0`）。
  - 多主题多视图实机几何断言与截图归档于 `artifacts/visual-redesign-v3/`：
    - `01-login-light.png`
    - `02-chat-clean-light.png`
    - `03-chat-docked-light.png`（`sidebarW=252`, `mainW=688`, `mainRight=940 === drawerLeft=940`, `drawerW=420`, `overflowX=0`, `legacyLucide=0`）
    - `04-settings-general-light.png`
    - `05-chat-docked-dark-slate.png`（`theme=dark`, `palette=slate`, `mainRight=940 === drawerLeft=940`, `overflowX=0`）
    - `06-pro-dashboard-dark-warm.png`（`theme=dark`, `palette=warm`，游戏大厅封面卡片全原生令牌渲染）
