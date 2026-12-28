---
status: canonical
version: 2.0
scope: ui-architecture
---

# GameStudio UI 技术架构（UI v3 → v8.0 / R7 现行演进）

> **现行状态说明（`a47e4e1`）**：本模块目录延续 `components/v3/`、`styles/v3/` 历史命名，但实际架构已从早期 UI v3（P0–P7）演进为 **Multica UI v2 → Style Unification v4 → `3+1` 全出血空间架构 → v8.0 7 域拆分 → R1–R7 试用精修**。所有视觉与几何硬约束以 [ui-design-system.md](../art/ui-design-system.md)（v8.0）与 [CONSTRAINTS.md](../_ledger/CONSTRAINTS.md) 为唯一权威源。

## 1. 总体外壳与导航流（v8.0 / R7 7 域 `3+1` 全出血外壳）

桌面端（`>=1024px`）已废除早期 UI v3 五件套外壳（旧 `TitleBar 32px` / `ProjectRail 56px` / `ProjectSidebar 268px` / `UtilityRail 40px` / `BottomStatusBar 26px` / `ModeSwitcher` 均已 `superseded`，严禁复现），统一采用三阶 OKLCH 表面全出血 **`3+1` 空间架构**（`--app-shell` → `--sidebar` → `--page-canvas` + `0.5px` Retina 细线）：

- **Col 1 纯图标域导航轨（`col1-rail` / `PrimaryIconRail.tsx`）**：默认 **`52px`**，取消折叠按钮，仅保留右缘 `col1-resize-handle` 在 **`52px ↔ 180px`** 间拖拽展开/收起（阈值 `116px`，支持双击与 `⌘⇧\` / `Ctrl+Shift+\`）；冷启动默认态由设置中心「通用 → 左侧导航栏默认状态」（`settings-rail-default-mode`）独立控制；`col4Open && vw <= 1680` 自动折叠 `180 → 52px`。Zone A（左上「全部项目」`WorkspaceScope` 切换器 + `⌘K` 全局搜索）+ Zone B（7 核心域：收件箱［全站唯一数字角标 `v1-nav-inbox-badge`］/ 会话 / 任务 / 看板 / 文档 / 团队与治理 / 游戏预览）+ Zone C（单个干净 `account-menu-trigger`，弹出 `top-start` Codex 风格账户菜单）。进入设置态全程驻留。
- **Col 2 统一上下文主列表（`col2-list` / `Col2DomainHost.tsx` + `ContextualMasterListShell.tsx`）**：默认 **`260px`**（拖拽 `220..320px`），**R5 禁止折叠，仅保留拖拽调宽**；单项目全宽「看板」与「创意工作室」保持声明式无 Col 2 布局。各域共用 4 槽模板（`44px` 标题头 + `32px` `/` 搜索 + `28px` 无框筛排 + 分组列表）。
- **Col 3 主工作 / 详情画布（`col3-canvas` / `.gs-main-canvas`）**：`flex-1`（舒适下限 `520px`）；`1440×900` 默认 **`1128px / 78.3%`**、`3+1` 全开 `728px`；全站统一显式 **`h-[48px]`** `PageHeader`；收起态右上仅留 **1 枚 `[◫]`**（`header-tool-dock-toggle`）。
- **Col 4 按需辅助面板（`col4-dock` / `RightDockHost.tsx` · 方案 A）**：冷启动默认关闭，按需打开 **`400px`**（`320..680px`，Win 无框下限 `340px`），收起态保留挂起实例零重载瞬时恢复；展开态顶部为 `48px` 单层多标签栏 + 下方 `flex-1` 内容区 + 最右附着 **`36px` 纯 A 类独立工具轨**（`right-dock-tool-rail`，仅收 `内置浏览器` / `游戏预览` / `连接器` 3 项）；完整保留 **20 类内置 Pane** 注册与 `C1–C8` 超链接契约；全站禁用方向性文案（展开右侧 / 右侧栏 / 右侧查看器）。

### 按需加载与分包策略

- `apps/web/src/components/right-dock/registerBuiltinPanes.tsx` 对低频面板采用 `React.lazy` + `<Suspense>` 懒加载（如 `BrowserRightDockPane`、`CapabilityRunRightDockPane`、`CreativePlanRightDockPane`、`DagTaskRightDockPane`、`GlobalQueueRightDockPane`、`ImageViewerPane`、`PluginRightDockPane`、`WorkItem` / `MemberProfile` / `BotTurnReplay` / `ThreadReplies`），保持首屏轻量化。
- `apps/web/vite.config.ts` 使用 `@tailwindcss/vite` 插件（Tailwind v4）并配置 `manualChunks` 分包策略（含 `vendor-icons`、`studio-catalogs` 等），保留 1 代旧 chunk 防 404。

## 2. 主题、字体与 CSS 分域管线

- **主题与 OKLCH 令牌**：`apps/web/src/styles/multica-tokens.css` 与 `apps/web/src/lib/themes.ts`（`STUDIO_THEME_VERSION = "4"`，默认 Multica Light/Dark，共 **34 套主题**）。
- **字体目录**：`apps/web/src/styles/fonts.css` 与 `apps/web/src/lib/font-catalog.ts` 全量加载 **38 个自宿主开源 `@fontsource*` 字体族** 并衔接系统/移动端平台字体目录。
- **Style Unification v4 与 R6 交互精修**：严守零左竖条、零杂散带框按钮、去胶囊化三铁律；全站桌面顶栏空白区启用 `-webkit-app-region: drag`、控件显式 `no-drag`；滚动容器统一挂载 `5px` 自动隐藏滚动条（`auto-hide-scrollbars.ts/css`，零触碰 `scrollTop`/`overflow` 守住 `1fe9316` 防黑屏不变量）；多页签/列表弹框使用 `.gs-modal-fixed-height` 固定高度内部滚动。
- **样式分域文件**：`styles/{multica-tokens,layout-3plus1,fonts,mobile-v2,mobile-app,work-detail-v5,message-feedback}.css` 与 `styles/v3/{shell,board,comm,inbox,reports-wiki-v2,preview-team-v2,settings,settings-global-v2,overlays,pages,mobile,mobile-ext,auto-hide-scrollbars}.css`。

## 3. 工作区状态、设置中心 IA（R7）与统一插件

- **统一作用域（R2 / R3）**：左上项目切换器置顶「全部项目」，基于统一 **`WorkspaceScope`**（`{ kind: "all" } | { kind: "project"; projectId }`）在全部 7 域（桌面 + 移动）原地交互并强同步隔离数据；「创意工作室」唯一入口位于项目切换器底部。
- **Col 1 默认状态（R5）**：设置项「通用 → 左侧导航栏默认状态」（`settings-rail-default-mode`，默认收起）独立控制冷启动状态，与运行期拖拽解耦。
- **设置中心 IA（R7 · 3 组 12 分类）**：`apps/web/src/lib/settings-catalog.ts` 重整为：
  - **`偏好`（`preferences`）**：`general`（通用）、`appearance`（外观与字体）、`account`（账户与安全）
  - **`AI 与团队`（`agents`）**：`models`（CLI 与模型，原位保留）、`dispatch`（调度与执行）、`quotas`（额度与预算）、`templates`（角色模板与协作，保留模板库）、`studio_members`（工作室成员）
  - **`扩展与系统`（`connections`）**：`plugins`（插件与扩展）、`channels`（外部渠道与桥接）、`network`（网络与中转）、`updates`（更新与维护）
  - 旧深链别名通过 `normalizeSettingsSection()` 无损映射；已清除「专业工程视图」（`proMode` / `pro-mode-toggle`）与 6 个死 `orgFeatureFlags` 开关。
- **统一 9 插件服务端持久化（R7）**：工具 1（`gs.browser`）+ 游戏预览 2 + `markdown_renderer` 6 全部归口 `PluginStoreSection` 与 SQLite `studio_plugins` 持久化（无损迁移旧 `gamestudio_markdown_plugins_v1`，彻底移除 `#settings-markdown-plugins-section`）。

## 4. 组件原语与 36 款风格 A 统一正圆头像

- **通用原语（`apps/web/src/components/ui/`）**：`ActionSheet`、`Badge`、`Button`、`Card`、`ConfirmDialog`、`Dialog`、`EmptyState`、`ErrorState`、`Menu`、`ProgressBar`、`SegmentedControl`、`Sheet`（`<1024px` 自动切换）、`Skeleton`、`StatusDot`、`Toast` 等。
- **36 款风格 A 统一职业正圆头像（R6）**：9 大游戏职业 × 4 款 `256×256` WebP，存放于 `apps/web/public/avatars/studio-a/`，人类与机器人 100% 通用，全站头像、项目徽标与群聊 `#` 徽标统一 **`100%` 正圆形**（`rounded-full`、`data-avatar-shape="circle"`）；禁止点击头部头像直改头像，统一经显式「头像设置」触发；历史旧预设 ID 保持无损兼容映射。
- **用户统一身份（R6）**：显示名称 + 36 款头像 + 可配置职位头衔 `roleTitle`（迁移 `048_user_role_title.sql`），实时同步设置、账户菜单、团队与 `36×36px` 聊天流（`ChatSenderIdentity` 消费 `resolveCurrentUserIdentity`）。

## 5. 服务端接口、协议与数据库迁移

### 5.1 核心聚合与线程接口
- `GET /api/studio/overview?filter=all|attention|running|needs_you`（`studio.routes.ts` / `studio-overview-service.ts`，5s TTL 内存缓存）
- `PATCH /api/auth/me` 与 `PATCH /api/projects/:projectId/org/members/:memberId`（支持统一头像与 `roleTitle`）
- `/api/projects/:projectId/org/threads`（列表/创建/PATCH/archive/restore，`mentionOnly` 投递语义）
- `/api/plugins/*`（R7 统一 9 插件 SQLite `studio_plugins` 持久化）

### 5.2 数据库迁移（总计 `48` 个唯一迁移 `001..048`）
- `044_user_avatar_tone.sql`：`users` 表新增 `avatar_tone TEXT`。
- `045_org_thread_group_settings.sql`：`org_threads` 表新增 `description`、`settings_json`、`archived_at` 与索引。
- `046_model_pool_tag_dispatch.sql`：`studio_settings` 表新增 `model_pool_json TEXT NOT NULL DEFAULT '{}'`（模型池与标签调度）。
- `047_work_item_lifecycle_stage.sql`：`work_items` 表新增 `lifecycle_stage TEXT`（工作项生命周期阶段）。
- `048_user_role_title.sql`：`users` 表新增 `role_title TEXT`（用户可配置职位头衔）。

## 6. 桌面 Electron 与移动 Capacitor 壳

- **Electron `45.8.2`（`apps/desktop-electron/src/window-controller.ts`）**：
  - macOS：预留 **`36px`** 原生红绿灯顶部安全区（`mac-traffic-light-inset`）。
  - Windows / Linux：无框 `32px` 标题栏拖拽条与动态 **`138px`** 右安全内收路由（`data-col4-open="false"` → Col 3 顶栏；`data-col4-open="true"` → 迁移至 Col 4 顶栏，最小宽 `340px`）；全站顶栏空白区启用 `drag`、交互控件显式 `no-drag`。
- **Capacitor `7.2.0`（`apps/mobile/capacitor.config.ts`）**：
  - `webDir: "../web/dist"`，零新增原生插件，Mobile OTA 兼容门禁维持 `minNativeVersion = 0.5.0`。
  - 移动视口（`390×844`）采用 **`44px` `MobileProjectHeader`** Bottom-Sheet 项目切换器 + **5 等分 `MobileTabBar`**（**`收件箱`［唯一数字角标］/ `会话` / `任务` / `预览` / `更多`**）+ `MobileMorePopover` + 单一 LIFO `MobileHyperlinkSheet`；严禁泄漏桌面 `right-dock-utility-cluster`。

## 7. 现行核心文件地图

| 目录 / 文件 | 职责 |
| :--- | :--- |
| `apps/web/src/components/v3/shell/` | `PrimaryIconRail`, `Col2DomainHost`, `ContextualMasterListShell`, `col2/*`, `ProjectSwitcherPopover`, `WorkspaceOutlet`, `ConnectionBanner`, `MobileShell` |
| `apps/web/src/components/v3/global/` | `GlobalOverviewView`, `GlobalSidebar`, `NeedsYouQueuePane`, `ProjectPulseCard` |
| `apps/web/src/components/v3/board/` | `ProjectBoardHome`, `ProjectOverviewHome`, `BoardHeader`, `BoardFilterBar`, `BoardKanbanView`, `BoardDependencyView`, `KeyTasksList`, `MilestoneSummaryCard` |
| `apps/web/src/components/v3/comm/` | `CommunicationHome`, `SupervisorReportView`, `SupervisorBriefCard`, `GroupChatView`, `CreateGroupModal`, `MemberChatView`, `MemberSessionList`, `MemberContextMenu`, `OrgMessageCard`, `ThreadRepliesPane` |
| `apps/web/src/components/v3/mobile/` | `MobileTabBar`, `MobileProjectHeader`, `MobileCommPage`, `MobileNeedsYouPage`, `MobileMePage`, `MobileSettingsHome`, `MobileStudioPagesList`, `MobileWorkItemPage` |
| `apps/web/src/components/right-dock/` | `RightDockHost`, `registerBuiltinPanes`（20 类内置 Pane + `36px` 纯 A 类独立工具轨） |
| `apps/web/public/avatars/studio-a/` | **36 款风格 A 统一职业正圆头像**（9 职业 × 4 款 `256×256` WebP） |
| `apps/web/src/lib/` | `themes.ts`（34 套主题）, `font-catalog.ts`（38 款开源字体）, `settings-catalog.ts`（R7 3 组 12 分类）, `auto-hide-scrollbars.ts`, `v3/*`, `api-v3/*` |
| `apps/web/src/styles/` | `multica-tokens.css`, `layout-3plus1.css`, `fonts.css`, `mobile-v2.css`, `work-detail-v5.css`, `v3/*` |
| `packages/protocol/src/` | `studio-overview.ts`, `user-avatars.ts`, `org-bus.ts`, `plugins.ts` |
| `apps/server/src/db/migrations/` | `001..048_*.sql`（共 48 个唯一迁移，含 `046`–`048`） |
| `scripts/` & `docs/qa/` | `verify-ui-v3-visual.mjs`（`verify:ui-static` / `verify:ui-selftest`）, `verify-web-real.mjs`（`verify:ui-real`）, `seed-ui-v3-demo.mjs`, `docs/qa/verification-baseline.md` |
