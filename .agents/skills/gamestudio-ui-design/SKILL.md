---
name: gamestudio-ui-design
description: GameStudio Multica UI v2（规范 v5.0）设计规范与视觉验收技能（V1Sidebar 246/52 + Top Project Switcher Popover · AppShellCard ≥78% · 按需 RightDock 340..680 冷启动关闭 · Turn-Based 四段收件箱 · Supervisor 1 行折叠进度条 · Multica Light/Dark OKLCH 与 .gs-ring-hairline · 34 套主题 · 24 预设头像 · V1SettingsSidebar 4 组 12 分类 · 移动 44px Bottom-Sheet + 4-Tab/更多 锚定浮层 390×844）。修改前端样式或组件布局时必读。
---

# GameStudio UI 设计与视觉规范（Multica UI v2 · v5.0）

## 1. 必读设计基线
- 设计规范：[ui-design-system.md](docs/art/ui-design-system.md)（v5.0，canonical，`supersedes: 4.0`）
- 硬约束账本：[CONSTRAINTS.md](docs/_ledger/CONSTRAINTS.md)（第 1、4 节）
- 蓝图与实施计划：[2026-12-25-gamestudio-multica-ui-blueprint.md](docs/superpowers/specs/2026-12-25-gamestudio-multica-ui-blueprint.md)、[2026-12-25-multica-ui-v2-implementation.md](docs/superpowers/plans/2026-12-25-multica-ui-v2-implementation.md)
- > 历史迁移注记（已废弃）：旧 v4.0 五件套外壳、`P-B 50/50` 硬切与旧移动分段条已 `superseded`，仅保留归档，严禁在新代码中复现。

## 2. 不可违背的 Multica UI v2 外壳与几何规范
1. **外层底框（`--app-shell`）**：Web 与 macOS 无全宽顶栏；macOS Electron 在 `V1Sidebar` 顶部内收 `36px` 原生红绿灯安全留白；仅 Windows Electron 保留最小顶拖拽条 `windows-titlebar`（`32px`）。
2. **单一左侧栏 `V1Sidebar`（默认 `246px`，拖拽 `200..320px`，折叠 `52px` 纯图标轨）**：
   - Zone 1：`Top Project Switcher Popover`（他项待办极小琥珀点、实时搜索、运行/待拍板 pill、`全部项目总览`、`+ 新建项目`）+ 平台感知搜索 + 收起。
   - Zone 2：`收件箱`（唯一核心数字角标 `v1-nav-inbox-badge`，仅计 `轮到你`）+ `全部项目`。
   - Zone 3：单项目扁平可折展 `工作区 ▾`（任务看板/任务报告/Wiki 文档/游戏预览）、`会话 ▾`（主管 + 群聊 + `+` 新建）、`机器人 ▸`（**默认折叠**，含 1v1 / 团队与排班 / 项目能力）。
   - Zone 4：`44px` 安静单行底脚（运行脉搏 + 紧凑额度摘要 · 设置 · 主题切换 · Owner 头像菜单）。
3. **主画布 `AppShellCard`（`≥ 1120px` / `≥ 78%` 视口占比 @ `1440×900`）**：`margin: 8px 8px 8px 0`、`12px` `.gs-squircle`、`--page-canvas`、`.gs-ring-hairline-page`；内部统一 `48px` `PageHeader`（`.gs-v2-page-header`），禁止堆叠计数芯片或「项目总管 / 添加」芯片。
4. **按需右栏 `RightDockHost`（`inShellCard`，`340..680px`）**：**冷启动默认关闭**，并排占流停靠不遮挡主画布，完整保留 18 种内置 Pane；桌面严禁再渲染旧五件套（`project-rail` / `right-dock-utility-rail` / `bottom-status-bar` / `titlebar` / `workspace-mode-switcher`）。
5. **核心视图与单层设置侧栏**：
   - **Turn-Based 四段收件箱**：`轮到你 / 推进中 / 新交付 / 稍后` + `全部项目 | 仅当前项目` + 2.5s 可撤销 Toast。
   - **主管汇报 `SupervisorReportView`**：采用 **1 行可折叠紧凑进度条**（约 `36px`），禁止恢复静态巨型顶卡。
   - **任务看板**：`PageHeader` 统一承载 `概览 | 看板 | 列表 | 甘特 | 依赖`（`280px` 列、3 行卡、5 列业务状态）。
   - **设置态 `V1SettingsSidebar`**：原地替换 `V1Sidebar`（严禁双层侧栏），承载 4 组 12 分类（偏好 / 智能体［含 v3.1 能力矩阵］ / 连接［低频］ / 工作室）；项目设置直达项目作用域。
6. **平台感知快捷键（`lib/platform-shortcuts.ts`）**：macOS `⌘K / ⌘B / ⌘↵ / ⌘[`，Windows/Linux `Ctrl+K / Ctrl+B / Ctrl+Enter / Alt+←`，禁止 Windows 端硬编码 `⌘`。
7. **移动端（`390×844`）**：`44px` 顶栏项目切换胶囊弹出 **Bottom-Sheet 项目切换面板**；底部 `MobileTabBar` 贴底 5 等分（零横向溢出，单项高 `≥ 44px`）—— **4 个直达 Tab（`收件箱`［唯一数字角标］/ `看板` / `会话` / `预览`）+ 右侧 `更多` 锚定浮层菜单**（报告/Wiki/团队/全部项目/设置与能力矩阵）；`<1024px` `Dialog` 转 `Sheet`；零新增原生插件，保持 `minNativeVersion=0.5.0`。

## 3. Multica OKLCH 令牌、排版、头像与视觉验收
- **令牌与主题**：以 `apps/web/src/styles/multica-tokens.css` 为权威来源，`apps/web/src/lib/themes.ts`（`STUDIO_THEME_VERSION = "4"`，34 套主题）保持键集合完全一致，默认 `studio-quiet-light` / `studio-quiet-dark` 直出精确 Multica Light/Dark OKLCH。
- **细线、连续圆角与排版**：Retina `0.5px` 细线使用 `.gs-ring-hairline*` / `.gs-hairline-*`；矩形浮层使用 `.gs-squircle`（`superellipse(1.5)`）；CJK 保持 `font-synthesis: style` 与 `text-autospace: ideograph-alpha ideograph-numeric`；字号收口至 10 级整数阶梯 `.gs-type-*`（禁止半像素字号）；保留 `1fe9316` CSS 防黑屏不变量。
- **反廉价感与禁用项**：禁止硬编码 hex、禁止 `BANNED_HEXES` 霓虹与渐变大色块、全站零 `backdrop-filter`；禁用文案 `团队与机器人`、`143/144` 式计数芯片及标题行 `项目总管`/`添加` 芯片。
- **24 款几何预设头像**：`PresetAvatar` / `AvatarPickerModal`（12 Bot 圆角方 `b01..b12` + 12 人类正圆 `h01..h12` + 6 低饱和 `--gs-avatar-*` 底色 + 上传/重置）。
- **验收命令**：UI 改动后执行 `node scripts/verify-ui-v3-visual.mjs`（Multica UI v2 桌面 `1440×900` + 移动 `390×844`，`0 console errors`、几何/OKLCH+`--gs-*` 令牌/禁用文案/旧壳缺席断言）与 `npm run verify:ui-real`，产物归档至 `artifacts/ui-v3-qa/`。
