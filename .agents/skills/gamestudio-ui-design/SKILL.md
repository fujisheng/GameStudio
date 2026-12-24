---
name: gamestudio-ui-design
description: GameStudio UI v3（规范 v4.0）设计规范与视觉验收技能（TitleBar 32 · Rail 56 · Sidebar 268 含 P-B 50/50 · RightDock 382/340..680 · UtilityRail 40 · StatusBar 26 右侧额度/铃铛 · Quiet 默认+34 套主题 · 24 预设头像 · 4 组 12 分类设置中心 · 移动 4-Tab 390×844）。修改前端样式或组件布局时必读。
---

# GameStudio UI 设计与视觉规范（UI Design · v4.0）

## 1. 必读设计基线与参考截图
- 设计规范：[ui-design-system.md](docs/art/ui-design-system.md)（v4.0，canonical，`supersedes: 3.1`）
- 架构说明：[ui-v3-architecture.md](docs/tech/ui-v3-architecture.md)
- 基准参考图：`docs/art/ui-reference/v3/`（全局总览、项目概览/看板、主管汇报/群聊空态、24 预设头像弹窗、外观设置及移动首页/看板/沟通/设置等）

## 2. 不可违背的 UI v3 外壳与几何规范
1. **顶部 `TitleBar`（`32px`，`components/v3/shell/TitleBar.tsx`）**：仅作窗口拖拽 chrome 与居中 `⌘K` 命令面板入口，禁止放置导航 Tab；macOS 左侧预留 `72px` 红绿灯避让区，Windows `titleBarOverlay` 高 `32px`。
2. **左侧 `ProjectRail`（`56px`）+ `ProjectSidebar`（默认 `268px`，拖拽 `200..420px`）**：Rail 顶部「全局总览」，底部仅留模板/帮助/账户头像（`account-menu-trigger` + `account-menu-popover`）；项目态侧栏顶部挂载 **P-B 50/50「看板 | 沟通」分段器**（桌面高 `30px` / 移动 `358×32`）。
3. **主区 `WorkspaceOutlet`（最小宽 `340px`）**：极简标题行仅含「标题 + 副标题 + ≤3 个动作」，禁止在标题行渲染应用 Tab、计数芯片或「项目总管/添加」芯片。
4. **右侧非遮挡 `RightDockHost` + `UtilityRail`（`40px`）**：桌面并排停靠（默认 `382px`，`clampRightPanelWidth` 范围 `340..680px`），禁止覆盖主区；`<1024px` 转为全屏查看器/Sheet。
5. **底部 `BottomStatusBar`（`26px`）**：左侧「连接状态 · N 运行中 · 版本」与插件项；右侧收口订阅额度 CD 盘（`subscription-quota-trigger`）与通知铃铛。
6. **移动端（`390×844`）**：底部固定 **4-Tab `MobileTabBar`**（总览 / 项目 / 拍板 / 我的）+ `26px` 状态与额度细条；`Dialog` 自动转 `Sheet`；保持 `minNativeVersion=0.5.0`。
7. **设置中心（`StudioSettingsView.tsx`）**：4 组 12 分类（偏好 / 智能体 / 连接 / 工作室），支持即时搜索与自动保存。

## 3. 配色令牌、头像与视觉验收
- 统一使用 `apps/web/src/lib/themes.ts`（默认 `studio-quiet-dark` / `studio-quiet-light`，共 **34 套主题**，支持深/浅/跟随系统）与 `var(--gs-*)` 变量；样式按域置于 `apps/web/src/styles/v3/*.css`。
- 禁止组件硬编码 hex、禁止高饱和霓虹/渐变大色块；语义色（绿/琥珀/红）仅用于 `≤8px` 圆点、`1px` 细线与小字；禁用文案 `团队与机器人`、`143/144` 式计数芯片。
- 头像使用 `PresetAvatar` / `AvatarPickerModal`（12 Bot 圆角方 `b01..b12` + 12 人类正圆 `h01..h12` + 6 低饱和 `--gs-avatar-*` 底色 + 上传/重置）。
- UI 改动后执行 `node scripts/verify-ui-v3-visual.mjs`（`1440×900` 与 `390×844`，`0 console errors`、几何/颜色/禁用文案断言）与 `npm run verify:ui-real`，截图归档至 `artifacts/ui-v3-qa/`。
