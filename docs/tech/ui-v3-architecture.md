---
status: canonical
version: 1.0
scope: ui-v3-architecture
---

# GameStudio UI v3 定稿技术架构

本文档沉淀 UI v3（P0–P7，224 屏）落地后的最终前端外壳、状态机、主题令牌、组件原语、服务端聚合/线程接口、数据库迁移与桌面/移动壳集成规范。视觉与几何硬约束见 [ui-design-system.md](../art/ui-design-system.md)，验收覆盖率与门禁结果见 [ui-v3-acceptance.md](../qa/ui-v3-acceptance.md)。

## 1. 总体外壳与导航流

桌面端（`>=1024px`）将历史单体 `AppShell.tsx` 拆分为组合层 + `components/v3/shell/*` 模块：

- **TitleBar（32px）**：`components/v3/shell/TitleBar.tsx` — 窗口拖拽 chrome 与居中 `⌘K` 命令面板入口，不含导航 Tab。
- **ProjectRail（56px）**：`components/v3/shell/ProjectRail.tsx` — 顶部「全局总览」（琥珀角标 = 跨项目待拍板数）、置顶优先项目图标（3px 钢蓝激活条 + 状态点）、虚线「+」新建项目、底部模板库/帮助/账户头像（`account-menu-trigger` + `account-menu-popover`）。
- **ProjectSidebar（268px，可拖拽 `200..420px`）**：`components/v3/shell/ProjectSidebar.tsx` — 全局态挂载 `GlobalSidebar`；项目态顶部挂载项目标题/菜单与 **P-B 50/50 分段器**（`ModeSwitcher`，高 `30px`），按模式渲染 `BoardSidebar`（看板）或 `CommSidebar`（沟通）。
- **WorkspaceOutlet（主区自适应，最小宽 `340px`）**：`components/v3/shell/WorkspaceOutlet.tsx` — 极简标题行（标题 + 副标题 + ≤3 个动作，禁止应用 Tab、计数芯片及「项目总管/添加」芯片）。
- **RightDockHost（默认 `382px`，拖拽范围 `340..680px`）**：非遮挡 flex 停靠多标签栏；`<1024px` 切换为全屏查看器/Sheet。
- **UtilityRail（40px）**：`RightDockUtilityRail` 常驻浏览器/预览/连接器/插件入口（预览自动跟随当前项目）。
- **BottomStatusBar（26px）**：左侧「连接状态 · N 运行中 · 版本」及插件项；右侧订阅额度 CD 冷却盘（`subscription-quota-trigger`）与通知铃铛。

```mermaid
flowchart LR
  Start["启动"] --> Pref{"gamestudio_v3_startup"}
  Pref -->|"last_project_board(默认) 且项目可访问"| PB["项目 · 看板模式 · 概览+重点任务"]
  Pref -->|"无历史/项目失效/global_overview"| GO["全局总览 · 全部项目"]
  GO -->|"进入看板"| PB
  GO -->|"进入沟通"| PC["项目 · 沟通模式 · 置顶主管汇报"]
  PB <-->|"P-B 50/50 分段器"| PC
  PB --> V["概览/看板/列表/甘特/依赖 + Wiki/报告/能力/成员"]
  PC --> G["群聊(默认空,可建)"]
  PC --> D["成员 1v1 多会话"]
  Rail["ProjectRail 顶部 全局总览"] --> GO
```

### 按需加载与分包策略（P7 收口）

- `apps/web/src/components/right-dock/registerBuiltinPanes.tsx` 将 7 个低频按需打开的右侧停靠栏面板改为 `React.lazy` + `<Suspense fallback={DockLoadingFallback}>`（`BrowserRightDockPane`、`CapabilityRunRightDockPane`、`CreativePlanRightDockPane`、`DagTaskRightDockPane`、`GlobalQueueRightDockPane`、`ImageViewerPane`、`PluginRightDockPane`，延续既有 `WorkItem` / `MemberProfile` / `BotTurnReplay` / `ThreadReplies` 4 个懒加载面板）；`ConnectorsRightDockPane`、`FileDiffRightDockPane`、`GamePreviewRightDockPane`、`NeedsYouQueuePane`、`ProjectOverviewRightDockPane`、`TaskReportRightDockPane`、`TraceRightDockPane`、`WorkerSessionRightDockPane` 保持同步导入，确保零同步断言回归并消除 `RightDockHost.tsx` 静态/动态混引告警。
- `apps/web/vite.config.ts` 的 `manualChunks` 将纯叶子图标注册/字形模块（`apps/web/src/components/icons/`）并入 `vendor-icons`，并将纯静态目录（`lib/themes.ts`、`lib/settings-catalog.ts`、`lib/v3/avatar-presets.ts`）独立拆分为 `studio-catalogs`（不含依赖 `api`/`runtime` 的 `font-catalog.ts`）。
- 为保持子视图未读信号上报、`WorkerLiveSession` 上下文兼容以及与并行修复分支 `feat/ui-v3-remediation` 零冲突，`App.tsx`、`AppShell.tsx`、`ProjectDispatcherChatView.tsx` 与 `CommunicationHome.tsx` 在 P7-A 保持原状（`App.tsx` 内的 `P6aOverlayGallery` / `P6bMobileGallery` dev 守卫与双 `ToastProvider` 收口由 `feat/ui-v3-remediation` HF-01 处理）。
- 已确认零生产引用的 `apps/web/src/components/MobileGlobalHomeView.tsx` 已删除并同步更新相关测试；`DashboardView.tsx` 因仍被 `CommandPalette`（`游戏大厅`）、`AppShell`（`case "dashboard"`）及 `web-app.test.tsx` 端到端用例引用而保留（懒加载，零主入口膨胀）。
- 主入口 `apps/web/dist/assets/index-DrJVDQb_.js` 由基线 `1,570,561 B` 降至 **`1,426,118 B`**（减少 **144,443 B / 141.1 KB**，距 `1,600,000 B` 门禁阈值留有 **173,882 B / 169.8 KB** 安全余量；新增 `studio-catalogs` `52,095 B`、`vendor-icons` `50,894 B`）。

## 2. 主题与 Token 管线

- **默认主题**：新增 `studio-quiet-dark`（`DEFAULT_DARK_THEME_ID`）与 `studio-quiet-light`（`DEFAULT_LIGHT_THEME_ID`），保留全部 32 套既有主题，共计 **34 套主题**（`apps/web/src/lib/themes.ts`）。
- **新增语义令牌**：`StudioThemeTokens` 增加可选字段 `rail`、`card`、`input`、`accentText`、`segmentTrack`、`segmentThumb`，由 `buildThemeCssVariables()` 输出为 `--gs-rail`、`--gs-card`、`--gs-input`、`--gs-accent-text`、`--gs-segment-track`、`--gs-segment-thumb`；旧 32 套主题缺省时自动回退至既有变量（零视觉变化）。
- **头像底色变量**：`apps/web/src/index.css` 为 `html[data-theme=dark|light]` 定义 `--gs-avatar-{slate|stone|sage|sand|dusk|iron}-{bg|fg|mid}` 三元组。
- **版本迁移**：`apps/web/src/lib/theme-tokens.ts` 升级 `STUDIO_THEME_VERSION = "4"`；从版本 `"3"` 迁移时，仅将旧默认 `vs-code-dark-modern` / `vs-code-light-modern` 或空值迁至对应 Quiet，显式选择的其他主题完整保留。
- **跟随系统模式**：`apps/web/src/lib/v3/theme-mode.ts` + `theme-mode-bootstrap.ts` + `components/v3/settings/SystemThemeSync.tsx`，偏好持久化在 `gamestudio_v3_theme_mode`（`light | dark | system`），首屏挂载前同步预写主题 ID 避免闪烁。
- **分域样式文件**：新样式隔离在 `apps/web/src/styles/v3/{shell,board,comm,mobile,mobile-ext,overlays,pages,settings}.css`，不再继续堆入 `index.css`。

## 3. 工作区状态、持久化键与兼容映射

核心纯函数与存储键集中在 `apps/web/src/lib/v3/workspace-state.ts`，运行时上下文由 `WorkspaceV3Provider`（`apps/web/src/lib/v3/workspace-context.tsx`）提供，避免继续膨胀 `lib/store.tsx`。

| 状态 | 类型 | localStorage 键 | 默认值 / 兼容规则 |
| :--- | :--- | :--- | :--- |
| 启动偏好 | `"last_project_board" \| "global_overview" \| "last_location"` | `gamestudio_v3_startup` | 默认 `last_project_board`；上次项目被删/归档/无权限时回退 `global_board` |
| 项目视图 | `ProjectViewMode`（追加 `"overview" \| "comm"`） | `gamestudio_project_view` | 旧值 `"chat"` 规范化为 `"comm"`（主管汇报）；`"global_home"` 别名映射至 `"global_board"` |
| 看板子视图 | `"overview" \| "kanban" \| "list" \| "gantt" \| "dependency"` | `gamestudio_v3_board_view:{projectId}` | 默认 `"overview"`（概览与重点任务） |
| 看板上次子页 | `ProjectViewMode` | `gamestudio_v3_board_subview:{projectId}` | 在看板/沟通模式切换时恢复上次位置 |
| 沟通选中项 | `{kind:"supervisor"} \| {kind:"group",threadId} \| {kind:"member",memberId,threadId?}` | `gamestudio_v3_comm_sel:{projectId}` | 失效线程/成员自动回退 `supervisor` |
| 成员沟通偏好 | `Record<memberId, {expanded?, pinned?, muted?}>` | `gamestudio_v3_comm_prefs:{projectId}` | 本机存储 |
| 全局总览筛选 | `"all" \| "attention" \| "running" \| "needs_you"` | `gamestudio_v3_global_filter` | 默认 `"all"` |
| 主题模式 | `"light" \| "dark" \| "system"` | `gamestudio_v3_theme_mode` | 未设置时沿用当前主题明暗 |
| 通知历史 | `NotificationsSnapshot`（最多 100 条） | `gamestudio_v3_notifications_v1` / `gamestudio_v3_read_external_notifs_v1` | 与 `org inbox` 合并展示，无系统推送 |
| 项目置顶/归档 | `string[]` | `gamestudio_pinned_projects` / `gamestudio_archived_projects` | Rail 置顶项目优先排序 |

- **设置中心 IA（4 组 12 分类）**：`apps/web/src/lib/settings-catalog.ts` 重组为 `preferences`（`general`, `appearance`, `account`）、`agents`（`models`, `dispatch`, `quotas`）、`connections`（`network`, `updates`, `plugins`）、`studio`（`templates`, `studio_members`, `channels`）；`normalizeSettingsSection()` 将旧别名 `members`/`member_templates` → `templates`、`efficiency` → `quotas`、`external_channels` → `channels`。

## 4. 组件原语、24 预设头像与右栏/弹层

- **通用原语（`apps/web/src/components/ui/`）**：新增 `ActionSheet`、`Badge`（`CountBadge`）、`Button`（`IconButton`）、`Card`、`ConfirmDialog`（支持输入名称确认）、`Dialog`、`EmptyState`、`ErrorState`、`Menu`、`ProgressBar`、`SegmentedControl`、`Sheet`（`<1024px` 自动切换）、`Skeleton`、`StatusDot`、`Toast`（`ToastProvider` / `ToastStackPortal`）。
- **24 款几何预设头像**：
  - 协议 `packages/protocol/src/user-avatars.ts` 追加 `V3_HUMAN_AVATAR_PRESET_IDS`（`h01..h12`）、`V3_BOT_AVATAR_PRESET_IDS`（`b01..b12`）与 `AVATAR_TONE_IDS`（`slate | stone | sage | sand | dusk | iron`），`mapLegacyAvatarPresetId()` 无损映射旧 `preset-1..8` → `h01..h08`、`bot-1..8` → `b01..b08`。
  - 渲染 `components/v3/avatar/PresetAvatar.tsx`（Bot 圆角方形、人类正圆，纯 CSS 变量着色）与 `AvatarPickerModal.tsx`（预设 + 6 底色 + 上传 `≤2MB` + 重置）；`UserAvatar` / `MemberAvatar` 内部委托 `PresetAvatar` 保持外部 API 不变。
- **右栏注册表新增**：`apps/web/src/components/right-dock/registerBuiltinPanes.tsx` 追加 `needs_you_queue`（跨项目待拍板队列）、`org_thread`（群聊话题线程回复，懒加载 `ThreadRepliesPane`）；空态由 `components/v3/dock/RightDockEmptyState.tsx` 承载。
- **弹层与恢复**：`CommandPalette`（`⌘K` 项目/视图/动作/当前项目数据）、`NotificationCenter`（应用内历史 + 待拍板联动）、`StaleServerRecoveryDialog`（前端过期/断连恢复）、`ConnectionBanner`（顶部轻横幅）。

## 5. 服务端接口、协议与数据库迁移

### 5.1 全局总览聚合接口（G-01）
- **路由**：`GET /api/studio/overview?filter=all|attention|running|needs_you`（`apps/server/src/http/routes/studio.routes.ts`，`requireUserSession` + 可访问项目隔离）。
- **Schema**：`packages/protocol/src/studio-overview.ts`（`StudioOverviewQuerySchema`、`StudioOverviewResponseSchema`）。
- **服务**：`apps/server/src/services/studio-overview-service.ts`（默认 **5s TTL 内存缓存**、最多 64 项），聚合项目脉搏、当前里程碑、重点任务、主管摘要片段（来自 `director digest` / `report`）、运行中成员头像、待我拍板工作项列表与今日花费/预算余量（无数据时严格返回 `null`）。
- **前端降级**：`apps/web/src/lib/api-v3/overview.ts` 的 `fetchStudioOverview(filter)` 在离线或旧服务端下回退 `buildFallbackStudioOverview()`（不编造里程碑与金额）。

### 5.2 头像底色接口（G-05）
- `PATCH /api/auth/me` 支持 `avatarId`（`h01..h12` 与兼容旧 ID）及 `avatarTone`（6 套枚举，非法值返回 `400`）。
- `PATCH /api/projects/:projectId/org/members/:memberId` 校验 `avatar.presetId` / `avatar.tone`。

### 5.3 Org 线程管理 v3 契约（G-06 / G-07）
- **Schema**：`packages/protocol/src/org-bus.ts` 扩展 `OrgThreadSettingsSchema`（`{ mentionOnly: boolean }`，旧线程向后兼容默认 `false`，新建群聊弹窗显式传 `true`）、`OrgThreadSchema`（追加 `description`、`settings`、`archivedAt`、`activeTurnStatus`）、`CreateOrgThreadInputSchema`、`UpdateOrgThreadInputSchema`（支持 `participants` 或 `addParticipants`/`removeParticipants` 互斥更新及 `expectedVersion` 乐观锁）、`ListOrgThreadsQuerySchema`（支持 `memberId`、`kinds`、`includeArchived`）。
- **路由**（`apps/server/src/http/routes/org.routes.ts`）：
  - `GET /api/projects/:projectId/org/threads?memberId=&kinds=&includeArchived=`
  - `POST /api/projects/:projectId/org/threads`
  - `PATCH /api/projects/:projectId/org/threads/:threadId`
  - `POST /api/projects/:projectId/org/threads/:threadId/archive`
  - `POST /api/projects/:projectId/org/threads/:threadId/restore`
- **投递语义**：`kind='channel' && settings.mentionOnly === true` 时，未被 `@` 提及的 Bot 不生成投递（delivery）；归档线程默认不出现在列表，仅 `includeArchived=true` 返回。
- **前端封装**：`apps/web/src/lib/api-v3/threads.ts`（含防御性客户端过滤与草稿本机键 `commDraftStorageKey`）。

### 5.4 数据库迁移（总计 45 个唯一迁移 `001..045`）
- `apps/server/src/db/migrations/044_user_avatar_tone.sql`：`users` 表新增 `avatar_tone TEXT`。
- `apps/server/src/db/migrations/045_org_thread_group_settings.sql`：`org_threads` 表新增 `description TEXT NOT NULL DEFAULT ''`、`settings_json TEXT NOT NULL DEFAULT '{}'`、`archived_at INTEGER`，并创建索引 `idx_org_threads_project_active` 与 `idx_bot_turns_project_thread`；`activeTurnStatus` 在读取时由 `bot_turns` 实时派生。

## 6. 桌面 Electron 与移动 Capacitor 壳

- **Electron（`apps/desktop-electron/src/window-controller.ts`）**：
  - 窗口底色统一 `#141517`（浅色回退 `#f1f3f6`）。
  - macOS：`titleBarStyle: "hiddenInset"`，`trafficLightPosition: { x: 14, y: 10 }`，`TitleBar` 左侧预留 `pl-[72px]`。
  - Windows：`titleBarStyle: "hidden"` + `titleBarOverlay` 高度 `32px`，符号色按背景亮度在 `#eceef2` / `#171a1f` 间切换。
- **Capacitor（`apps/mobile/capacitor.config.ts`）**：
  - `webDir: "../web/dist"` 不变；`StatusBar.backgroundColor: "#141517"`（运行时同步主题色）。
  - 零新增原生插件，Mobile OTA 兼容门禁维持 `minNativeVersion = 0.5.0`。
  - 移动视口（`390×844`）采用 4-Tab `MobileTabBar`（总览 / 项目 / 拍板 / 我的）+ 26px 状态与额度细条，`MobileProjectHeader`（P-B 分段器 `358×32`），保留 `resolveMobileBackAction`、`back-overlay-registry` LIFO 返回拦截与 Capacitor 物理返回键。

## 7. v3 核心文件地图

| 目录 / 文件 | 职责 |
| :--- | :--- |
| `apps/web/src/components/v3/shell/` | `TitleBar`, `ProjectRail`, `ProjectSidebar`, `ModeSwitcher`, `WorkspaceOutlet`, `ConnectionBanner`, `MobileShell` |
| `apps/web/src/components/v3/global/` | `GlobalOverviewView`, `GlobalSidebar`, `NeedsYouQueuePane`, `ProjectPulseCard` |
| `apps/web/src/components/v3/board/` | `ProjectBoardHome`, `ProjectOverviewHome`, `BoardSidebar`, `BoardHeader`, `BoardFilterBar`, `BoardKanbanView`, `BoardDependencyView`, `KeyTasksList`, `MilestoneSummaryCard` |
| `apps/web/src/components/v3/comm/` | `CommunicationHome`, `CommSidebar`, `SupervisorReportView`, `SupervisorBriefCard`, `GroupChatView`, `GroupEmptyState`, `CreateGroupModal`, `MemberChatView`, `MemberSessionList`, `MemberContextMenu`, `OrgMessageCard`, `ThreadRepliesPane` |
| `apps/web/src/components/v3/mobile/` | `MobileTabBar`, `MobileProjectHeader`, `MobileCommPage`, `MobileNeedsYouPage`, `MobileMePage`, `MobileSettingsHome`, `MobileStudioPagesList`, `MobileWorkItemPage` |
| `apps/web/src/components/v3/avatar/` | `PresetAvatar`, `AvatarPickerModal` |
| `apps/web/src/components/v3/overlays/` | `CommandPalette`, `NotificationCenter`, `StaleServerRecoveryDialog` |
| `apps/web/src/components/v3/pages/` | `PageHeader`, `InboxCardsView`, `ProjectTurnsCostTrendPanel`, `turns-cost-utils` |
| `apps/web/src/components/v3/dock/` | `RightDockEmptyState` |
| `apps/web/src/components/v3/settings/` | `SystemThemeSync` |
| `apps/web/src/components/v3/qa/` | `P6aOverlayGallery`, `P6bMobileGallery`（仅懒加载用于视觉 QA） |
| `apps/web/src/components/ui/` | 15 个新增 UI 原语及既有 `StudioSelect`、`PanelResizeHandle` 等 |
| `apps/web/src/lib/v3/` | `workspace-state`, `workspace-context`, `needs-you`, `key-tasks`, `critical-path`, `project-activity`, `use-project-overview-data`, `avatar-presets`, `theme-mode`, `theme-mode-bootstrap`, `settings-startup`, `notifications` |
| `apps/web/src/lib/api-v3/` | `overview.ts`, `threads.ts` |
| `apps/web/src/styles/v3/` | `shell.css`, `board.css`, `comm.css`, `mobile.css`, `mobile-ext.css`, `overlays.css`, `pages.css`, `settings.css` |
| `packages/protocol/src/` | `studio-overview.ts`, `user-avatars.ts`, `org-bus.ts` |
| `apps/server/src/` | `services/studio-overview-service.ts`, `http/routes/studio.routes.ts`, `http/routes/org.routes.ts`, `db/migrations/044_*.sql`, `db/migrations/045_*.sql` |
| `scripts/` & `docs/qa/` | `verify-ui-v3-visual.mjs`, `seed-ui-v3-demo.mjs`, `docs/qa/ui-v3/screen-coverage.json`, `docs/qa/ui-v3-acceptance.md` |
