---
status: canonical
version: 1.0
scope: ui-v3-acceptance
---

# GameStudio UI v3 验收报告（P0–P7-A）

- **分支 / 基线**：`feat/ui-v3-p7-final`（切自 `feat/ui-v3` `6983e25`，当前产品版本保持 `v0.7.0 b36` 不变）
- **覆盖率门禁**：`docs/qa/ui-v3/screen-coverage.json` 已推进至 `currentPhase: "P7"`、`phaseStatus: "closed"`（`apps/web/tests/ui-v3-screen-coverage.test.ts` **9/9 通过**）
- **相关文档**：[ui-design-system.md](../art/ui-design-system.md)（v4.0）、[ui-v3-architecture.md](../tech/ui-v3-architecture.md)（v1.0）、[CONSTRAINTS.md](../_ledger/CONSTRAINTS.md)、[REPO_MAP.md](../_ledger/REPO_MAP.md)
- **并行修复说明**：独立盲审报告 `REPORT.md` 已识别 **4 Hard Fail + 11 P1 + 9 P2**，正在并行分支 `feat/ui-v3-remediation` 修复（不改 `docs/**` 与 `screen-coverage.json`）。按协调者指令，本报告记录 P7-A 全量门禁、历史各阶段 QA 记录与 `:3923` 31 屏局部基线；**完整 224 屏视觉重拍待 `feat/ui-v3-remediation` 合入后由协调者统一执行**。

---

## 1. 224 屏覆盖率统计

数据来源：`docs/qa/ui-v3/screen-coverage.json`（224 屏全部具备 `status` 与 `evidence`，全部 `degraded`/`merged` 均附带 `gaps` 与 `notes`；历史硬编码绝对路径 `/Volumes/FData/GameStudio/artifacts/...` 已规范化为相对路径 `artifacts/...`）。

### 1.1 按阶段

| 阶段 | 屏幕数 | 占比 |
| :--- | ---: | ---: |
| P0（主题 Token / 组件原语 / 24 预设头像） | 1 | 0.4% |
| P1（外壳骨架 / 全局总览 / 待拍板右栏） | 7 | 3.1% |
| P2（项目看板 / 概览 / 列表 / 甘特 / 依赖） | 11 | 4.9% |
| P3（沟通侧栏 / 主管汇报 / 群聊 / 1v1 / 右键菜单） | 12 | 5.4% |
| P4（移动端 4-Tab / 看板 / 沟通 / 抽屉） | 35 | 15.6% |
| P5（设置中心 4 组 12 分类 / 次级页 / 待办分诊） | 61 | 27.2% |
| P6（桌面停靠栏与弹层 / 移动扩展态） | 97 | 43.3% |
| **合计** | **224** | **100.0%** |

### 1.2 按来源、平台、主题与状态

| 维度 | 分布 | 合计 |
| :--- | :--- | ---: |
| 来源（`source`） | `core`: **62** · `extended`: **162** | 224 |
| 平台（`platform`） | `desktop`: **122** · `mobile`: **101** · `flow`: **1** | 224 |
| 主题（`theme`） | `dark`: **196** · `light`: **28** | 224 |
| 状态（`status`） | `implemented`: **222** · `merged`: **1** · `degraded`: **1** | 224 |

---

## 2. 降级、范围收窄与合并清单

| Screen ID | 阶段 | 状态 | Gap | 说明与兼容措施 | 证据 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `ext-m-login-pairing` | P6 | `degraded` | G-15 | 移动扫码配对降级为「粘贴配置串（`gsrelay://pair?...`）+ 局域网自动发现」，不引入原生相机插件，保持 Mobile OTA `minNativeVersion=0.5.0`。 | `artifacts/ui-v3-qa/P6B/ext-m-login-pairing.png`; `apps/web/tests/ui-v3-mobile-extended.test.tsx` |
| `ext-m-notifications` | P6 | `implemented`（范围受限） | G-14 | 仅提供前端本地应用内前台通知横幅 + `NotificationCenter` Sheet（本地最多保留 100 条并与 `org inbox` 合并），**未接入 APNs/FCM 系统级推送**。 | `artifacts/ui-v3-qa/P6B/ext-m-notifications.png`; `apps/web/tests/ui-v3-mobile-extended.test.tsx`（gallery/test） |
| `ext-global-inbox` | P5 | `merged` | G-02 | 旧版全局收件箱卡片流已并入 `QuickTriageView`「消息」页签，保留 `inbox` tab 别名入口以兼容历史链接与单测。 | `artifacts/ui-v3-qa/P5B/ext-global-inbox.png`; `apps/web/tests/ui-v3-secondary-pages.test.tsx` |

---

## 3. 证据索引与视觉 QA 汇总

### 3.1 各阶段 `artifacts/ui-v3-qa/*/report.json` 汇总

| 目录 | 实拍条目数 | PASS | FAIL | SKIP | WARN | 备注 |
| :--- | ---: | ---: | ---: | ---: | ---: | :--- |
| `artifacts/ui-v3-qa/P0/` | 1 | 8 | 2 | 5 | 0 | P0 外壳尚未落地时的历史记录；P7 局部基线复跑已转绿 |
| `artifacts/ui-v3-qa/P1/` | 6 | 77 | 0 | 13 | 0 | 外壳与全局总览（`core-ia-navigation-flow` 为流程校验） |
| `artifacts/ui-v3-qa/P2/` | 11 | 149 | 0 | 16 | 0 | 项目概览 / 看板 / 列表 / 甘特 / 依赖 |
| `artifacts/ui-v3-qa/P3/` | 12 | 172 | 0 | 8 | 0 | 沟通侧栏 / 主管汇报 / 群聊 / 1v1 / 菜单 |
| `artifacts/ui-v3-qa/P4/` | 35 | 317 | 0 | 33 | 0 | 移动端 4-Tab / 看板 / 沟通 / 抽屉 |
| `artifacts/ui-v3-qa/P5A/` | 32 | 340 | 0 | 140 | 0 | 设置中心 4 组 12 分类 |
| `artifacts/ui-v3-qa/P5B/` | 27 | 363 | 0 | 42 | 0 | 全局总控 / 分诊 / 次级工作室页 |
| `artifacts/ui-v3-qa/P6A/` | 6 | 58 | 0 | 32 | 0 | 桌面右栏/弹层（另 21 条为 gallery/test 证据） |
| `artifacts/ui-v3-qa/P6B/` | 66 | 533 | 0 | 127 | 0 | 移动扩展页（另 21 条为 gallery/test 证据） |
| `artifacts/ui-v3-qa/P7/`（局部基线） | 31 | 411 | 0 | 40 | 0 | 隔离 `:3923` + `GameStudioData-uiv3-qa-p7` 覆盖 P0+P1+P2+P3；收到盲审并行修复通知后按指令停止余下 193 屏重拍 |

> 注：完整 224 屏的盲审后复验（消除 `REPORT.md` 4 HF + 11 P1 + 9 P2 并重拍 P0–P6 全量截图）由协调者在合入 `feat/ui-v3-remediation` 后统一执行。`:3923` 临时进程已关闭，线上 `:3900` 与 `/Volumes/FData/MacStorage/GameStudioData` 全程未触碰。

### 3.2 Gallery / 单测证据屏（42 屏）与非配方屏（3 屏）

以下屏幕当前依赖 Gallery 组件截图或单测证据（无独立真实流程 recipe 或属纯流程/异常态）：

- **P6A Gallery/Test 证据（21 屏）**：
  `ext-dock-browser-import`、`ext-dock-browser-error`、`ext-dock-preview-live`、`ext-preview-fullscreen-device`、`ext-dock-preview-error`、`ext-dock-image-viewer`、`ext-dock-file-diff`、`ext-dock-worker-session`、`ext-dock-task-report`、`ext-dock-dag-task`、`ext-dock-bot-turn-replay`、`ext-dock-capability-run`、`ext-dock-creative-plan`、`ext-popover-model-selector`、`ext-toasts-notifications`、`ext-recovery-stale-server`、`ext-media-lightbox`、`ext-slash-capability-palette`、`ext-quote-context-menu`、`ext-dock-preview-live-light`、`ext-toasts-notifications-light`
- **P6B Gallery/Test 证据（21 屏）**：
  `ext-m-server-error`、`ext-m-triage-empty`、`ext-m-report-annotation`、`ext-m-empty-error-states`、`ext-m-browser`、`ext-m-preview-start`、`ext-m-preview-live`、`ext-m-preview-error`、`ext-m-image-viewer`、`ext-m-file-diff`、`ext-m-worker-session`、`ext-m-trace`、`ext-m-model-selector`、`ext-m-update-toast`、`ext-m-notifications`、`ext-m-confirm-delete`、`ext-m-connection-lost`、`ext-m-slash-palette`、`ext-m-creative-plan`、`ext-m-connectors`、`ext-m-preview-live-light`
- **无 `SCREEN_RECIPES`（流程/单测证据，3 屏）**：
  `core-ia-navigation-flow`（`platform: "flow"`，证据：`ui-v3-workspace-startup.test.ts` + `ui-v3-shell-geometry.test.tsx`）、`ext-auth-server-error`（`test:apps/web/tests/ui-v3-login-onboarding.test.tsx`）、`ext-settings-error-loading`（`test:apps/web/tests/ui-v3-settings-ia.test.tsx`）。
- **补充**：`core-comm-avatar-picker-modal` 在 `screen-coverage.json` 中记录单测证据 `apps/web/tests/ui-v3-avatars.test.tsx`，同时已有 P0/P7 实拍截图与基准图归档。

### 3.3 UI v3 自动化测试套件索引

- **Web 套件（26 个 `apps/web/tests/ui-v3-*.test.ts(x)`）**：
  `ui-v3-avatars.test.tsx`、`ui-v3-board-overview.test.tsx`、`ui-v3-board-views.test.tsx`、`ui-v3-comm-sidebar.test.tsx`、`ui-v3-critical-path.test.ts`、`ui-v3-dm-sessions.test.tsx`、`ui-v3-dock-panes.test.tsx`、`ui-v3-global-overview.test.tsx`、`ui-v3-groups.test.tsx`、`ui-v3-key-tasks.test.ts`、`ui-v3-login-onboarding.test.tsx`、`ui-v3-member-menu.test.tsx`、`ui-v3-mobile-board.test.tsx`、`ui-v3-mobile-comm.test.tsx`、`ui-v3-mobile-extended.test.tsx`、`ui-v3-mobile-tabs.test.tsx`、`ui-v3-needs-you.test.ts`、`ui-v3-overlays.test.tsx`、`ui-v3-primitives.test.tsx`、`ui-v3-screen-coverage.test.ts`、`ui-v3-secondary-pages.test.tsx`、`ui-v3-settings-ia.test.tsx`、`ui-v3-shell-geometry.test.tsx`、`ui-v3-supervisor-report.test.tsx`、`ui-v3-theme-quiet.test.ts`、`ui-v3-workspace-startup.test.ts`
- **Server 套件（3 个）**：
  `apps/server/tests/avatar-v3.test.ts`、`apps/server/tests/org-threads-v3.test.ts`、`apps/server/tests/studio-overview.routes.test.ts`

### 3.4 归档基准图（`docs/art/ui-reference/v3/`，13 张，约 1.8 MB）

`global-overview-dark.png`、`global-overview-light.png`、`project-board-overview-dark.png`、`project-board-overview-light.png`、`project-board-kanban.png`、`comm-supervisor-report-dark.png`、`comm-groups-empty.png`、`comm-avatar-picker.png`、`settings-appearance.png`、`mobile-global-overview.png`、`mobile-board-overview.png`、`mobile-comm-supervisor.png`、`mobile-settings-home.png`

---

## 4. P7-A 全量门禁结果

所有构建/测试/验证命令均携带 `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio`（遵循外置盘硬约束）：

| 门禁 | 命令 / 检查项 | 结果 | 关键指标 / 说明 |
| :--- | :--- | :--- | :--- |
| 依赖安装 | `npm ci` | PASS | 隔离 worktree 完整还原依赖 |
| 数据库迁移 | `node scripts/check-migrations.mjs` | PASS | **45 个唯一迁移**（`001..045` 无重号，含 `044_user_avatar_tone.sql` 与 `045_org_thread_group_settings.sql`） |
| 全仓构建 & 分包 | `npm run build` + `performance-bundle-splitting.test.ts` | PASS | 主入口 `apps/web/dist/assets/index-DrJVDQb_.js` = **`1,426,118 B`**（较基线 `1,570,561 B` 降低 **144,443 B / 141.1 KB**；距 `< 1,600,000 B` 门禁余量 **173,882 B / 169.8 KB**；`studio-catalogs` `52,095 B`、`vendor-icons` `50,894 B`、`vendor-markdown` `167,960 B`、`vendor-protocol` `220,689 B`、`vendor-react` `221,824 B`、`vendor-zod` `55,531 B`；零循环依赖与混引告警） |
| 类型检查 | `npm run typecheck` | PASS | `tsc -b && tsc --noEmit` 0 errors |
| 全仓回归测试 | `npm test` | **329/330 文件**（1863/1864 用例） | 耗时 `96.15s`。所有 Web/Server/Runner/Protocol/Browser 及 `unity-surface.test.ts`、`performance-bundle-splitting.test.ts`、`ui-v3-screen-coverage.test.ts` **全绿**；唯一失败为预存环境耦合用例 `apps/desktop-electron/tests/updater.test.ts:150`（读取线上 `/Volumes/FData/MacStorage/GameStudioData/releases/stable/latest.json` v0.7.0 签名比对本地旧包 `GameStudio_0.4.17_aarch64.app.tar.gz`，本次未触碰正式数据目录与 updater 逻辑） |
| Web 实机冒烟 | `npm run verify:ui-real` | PASS | `http=http://127.0.0.1:50897`, `browser=chrome-headless-shell`, `domNodes=320`, `studioIcons=32`, `consoleErrors=0`, `exceptions=0` |
| Electron 桌面壳构建 | `npm run desktop:electron:build` | PASS | 成功编译原生插件 `apps/desktop-electron/native/gs_unity_surface.node`（`126,408 B`，gitignored），修复了 worktree 下 `unity-surface.test.ts` |
| Electron 浏览器导入/登录 QA | `node apps/desktop-electron/scripts/verify-browser-import-login-qa.mjs` | PASS | `overallPass: true`, `live3900Untouched: true`, `dialogOpenMs: 8`, `importDurationMs: 267`, `maxGapMs: 24.1`, `consoleErrors: []`, Google 登录可达且 0 `ERR_ABORTED`, Cookie 会话恢复 `LOGGED_IN: owner@gamestudio.local` |
| 移动端 Capacitor 冒烟 | `apps/mobile/capacitor.config.ts` + `(cd apps/mobile && npx cap sync)` | PASS | `minNativeVersion = "0.5.0"` 保持不变；`cap sync` `0.137s` 完成（Android/iOS 均维持既有 6 个插件，零新增原生插件）；测试后已完全还原 `apps/mobile` 工作区零改动 |
| Anti-Slop 与旧文案/色值审计 | `node scripts/capabilities/check-anti-slop.mjs apps/web/src/components/v3 --json` | PASS（注记 1 误报） | 扫描 52 文件：1 条枚举误报（`BoardKanbanView.tsx:49` DAG `status === "todo"`），2 条 `p1` `prefer-tabular-nums-hud` 提示（`ProjectBoardHome.tsx`、`P6bMobileGallery.tsx`）；`components/v3/**`、`components/ui/**`、`styles/v3/**` **0 硬编码 hex**；旧文案 `团队与机器人`、`143/144` 计数芯片、标题行 `项目总管`/`添加` 芯片 **0 残留** |

---

## 5. 清理、分包调整与并行分支零冲突确认

- **已删除死代码**：`apps/web/src/components/MobileGlobalHomeView.tsx`（确认 0 生产引用），同步清理/更新 `apps/web/tests/mobile-app-redesign.test.tsx`、`apps/web/tests/mobile-ux-optimization.test.tsx`、`apps/web/tests/visual-polish-tokens.test.ts`。
- **已保留并核实**：`apps/web/src/components/DashboardView.tsx` 仍被 `AppShell.tsx`（`case "dashboard"`）、`CommandPalette.tsx`（「游戏大厅」）、`store.tsx` 与 `web-app.test.tsx` 引用，已处于懒加载分包且不增加主入口体积，予以保留。
- **分包收口（零测试回归）**：
  - `apps/web/src/components/right-dock/registerBuiltinPanes.tsx`：保留 7 个安全按需面板（`BrowserRightDockPane`、`CapabilityRunRightDockPane`、`CreativePlanRightDockPane`、`DagTaskRightDockPane`、`GlobalQueueRightDockPane`、`ImageViewerPane`、`PluginRightDockPane`）及既有 4 个面板（`WorkItem`、`MemberProfile`、`BotTurnReplay`、`ThreadReplies`）懒加载；恢复 `Connectors`、`FileDiff`、`GamePreview`、`ProjectOverview`、`Trace`、`WorkerSession` 同步导入，11 个右侧停靠栏相关测试文件 **93/93 通过**。
  - `apps/web/vite.config.ts`：`manualChunks` 新增 `studio-catalogs`（`themes.ts`、`settings-catalog.ts`、`avatar-presets.ts`）并将 `components/icons/` 归入 `vendor-icons`。
- **与 `feat/ui-v3-remediation` 零重叠**：`App.tsx`、`AppShell.tsx`、`ProjectDispatcherChatView.tsx`、`scripts/seed-ui-v3-demo.mjs`、`scripts/verify-ui-v3-visual.mjs`、`P6aOverlayGallery.tsx`、`P6bMobileGallery.tsx`、`CreateGroupModal.tsx` 均未在本分支修改。
- **环境说明**：`.gamestudio/gate.json` 在当前 gitignored worktree 中不存在；`apps/desktop-electron/native/gs_unity_surface.node` 与 `artifacts/browser-import-login-qa/` 保持 gitignored 未入库。

---

## 6. 仍后置项与已知风险

1. **盲审修复合入与全量 224 屏重拍**：待 `feat/ui-v3-remediation` 修复 `REPORT.md` 4 HF + 11 P1 + 9 P2 并合并后，需由协调者重跑 `verify-ui-v3-visual.mjs --all` 并覆盖上述 42 条 gallery/test 证据屏中的真实流程可测项。
2. **G-14 系统级推送通知**：当前仅支持应用内横幅与通知中心历史（最多 100 条 + `org inbox`），APNs/FCM 后端推送后置。
3. **G-15 移动扫码配对**：因新增原生相机插件会破坏 OTA `minNativeVersion=0.5.0`，维持粘贴配置串 + 局域网自动发现降级方案，待 Owner 决定升级原生壳基线时再排期。
4. **G-13 跨项目全文搜索**：`⌘K` 当前覆盖项目、视图、动作与当前项目数据，跨项目全文检索（`GET /api/search`）后置。
5. **G-23 组织级自动化后端**：当前沿用项目级自动化/成本护栏 + 项目选择器，跨项目组织级规则引擎后置。
6. **真机与平台专项验证**：Windows 管理员/UAC 与 `titleBarOverlay` 融合标题栏真机复核、Android/iOS Capacitor 真机（安全区/物理返回键/软键盘）抽检待发布前补齐。
7. **预存测试环境耦合**：`apps/desktop-electron/tests/updater.test.ts:150` 直接读取宿主机 `/Volumes/FData/MacStorage/GameStudioData/releases/stable/latest.json` 并与旧版 `GameStudio_0.4.17_aarch64.app.tar.gz` 比对签名，后续建议将该测试隔离为固定夹具或按版本号匹配包文件。
