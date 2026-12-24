---
status: canonical
version: 2.0
scope: ui-v3-acceptance
---

# GameStudio UI v3 最终验收报告（P0–P7-B）

- **分支 / 基线**：`feat/ui-v3-p7-qa`（切自 `feat/ui-v3` `e30d36f`，已包含 P0–P6、P7-A 文档与覆盖率封口 `34b31e0` 及盲审修复 `07d240d` HF-01..HF-04 / P1-01..P1-11；当前产品版本保持 `v0.7.0 b36` 不变）
- **覆盖率门禁**：`docs/qa/ui-v3/screen-coverage.json` 保持 `currentPhase: "P7"`、`phaseStatus: "closed"`，全部 224 屏已回填至最终 `artifacts/ui-v3-qa/P7/` 证据（`apps/web/tests/ui-v3-screen-coverage.test.ts` **9/9 通过**）
- **相关文档**：[ui-design-system.md](../art/ui-design-system.md)（v4.0）、[ui-v3-architecture.md](../tech/ui-v3-architecture.md)（v1.0）、[CONSTRAINTS.md](../_ledger/CONSTRAINTS.md)、[REPO_MAP.md](../_ledger/REPO_MAP.md)
- **盲审闭环**：基于独立盲审报告 `artifacts/ui-v3-qa/blind-review/REPORT.md`（原判定 4 Hard Fail + 11 P1 + 9 P2），已完成 `07d240d` 修复合入、全量 **224 屏** P7 视觉 QA 重拍（`PASS 2278 · FAIL 0 · SKIP 563 · WARN 0`）、程序化像素/重复/极性/尺寸审计（**0 重复 / 0 缺失 / 0 禁用色 / 0 极性反转 / 0 尺寸错误**）以及隔离 `:3926` 实机走查（**28/28 PASS, 0 console errors, 0 page errors**）。

---

## 1. 224 屏覆盖率统计

数据来源：`docs/qa/ui-v3/screen-coverage.json`（224 屏全部具备 `status` 与 P7 最终 `evidence`，全部 `degraded`/`merged` 均附带 `gaps` 与 `notes`）。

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
| 状态（`status`） | `implemented`: **223** · `merged`: **1** · `degraded`: **0** | 224 |

### 1.3 按 P7-B 最终证据类型

| 证据类型 | 数量 | 说明 |
| :--- | ---: | :--- |
| 真实应用实机截图（生产构建 `:3926`） | **180** | `artifacts/ui-v3-qa/P7/<id>.png`（含 `ext-m-report-annotation`、真实 Wiki/报告/批注、头像弹窗、右栏浏览器/预览启动屏及 `core-global-overview-empty` 空工作区预拍） |
| dev-only 真实组件 Gallery 截图（`:4026` Vite dev） | **43** | P6A `23` 屏（含 `ext-auth-server-error`、`ext-settings-error-loading`）+ P6B `20` 屏（`mGallery`）；`audit-p7.mjs` 核验 `P6aOverlayGallery` `23/23`、`P6bMobileGallery` `21/21` 均为真实业务组件挂载（**0 静态 Mock JSX**），且生产 `dist/assets/` 零包含 |
| 纯流程/IA 架构图（单测覆盖） | **1** | `core-ia-navigation-flow`（`apps/web/tests/ui-v3-workspace-startup.test.ts; apps/web/tests/ui-v3-shell-geometry.test.tsx`） |
| **合计** | **224** | 223 个 PNG 全部存在且 SHA-256 唯一 |

---

## 2. 降级、范围收窄与合并清单

| Screen ID | 阶段 | 状态 | Gap | 说明与兼容措施 | 证据 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `ext-m-login-pairing` | P6 | `implemented`（v0.8.1 补齐） | G-15 | **已实现纯 Web 二维码配对**：桌面端（设置中心「网络与中转」及已有配对配置登录页）通过动态加载 `qrcode`（MIT）渲染可扫 SVG 二维码；移动端通过 `<input type="file" accept="image/*" capture="environment">`、相册选图及可选 `getUserMedia` 实时相机本地解码（优先 `BarcodeDetector`，回退动态加载 `jsqr`），零上传、零新增原生插件，保持 Mobile OTA `minNativeVersion=0.5.0`。 | `artifacts/ui-v3-qa/v081-qr-notify/ext-m-login-pairing.png; apps/web/tests/ui-v3-qr-pairing.test.tsx; apps/web/tests/ui-v3-mobile-extended.test.tsx` |
| `ext-m-notifications` | P6 | `implemented`（v0.8.1 扩展本地通知） | G-14 | **应用内通知中心 + 原生本地通知已实现**：复用既有 `@capacitor/local-notifications`（零新增原生插件 / `minNativeVersion=0.5.0`），提供用户手势触发授权开关（`gamestudio_v3_native_notifications`，默认关闭）、固定整数 ID 去重同步（上限 12 条）、已读/关闭自动取消与点击路由；Web/桌面优雅显示「使用应用内通知」。**远程 APNs/FCM 推送仍未做**（需推送凭证与原生推送配置）。 | `artifacts/ui-v3-qa/v081-qr-notify/ext-m-notifications.png; apps/web/tests/ui-v3-native-notifications.test.tsx; apps/web/tests/ui-v3-mobile-extended.test.tsx` |
| `ext-global-inbox` | P5 | `merged` | G-02 | 旧版全局收件箱卡片流已并入 `QuickTriageView`「消息」页签，保留 `inbox` tab 别名入口以兼容历史链接与单测。 | `artifacts/ui-v3-qa/P7/ext-global-inbox.png; apps/web/tests/ui-v3-secondary-pages.test.tsx` |
| `ext-settings-automations` | P5 | `implemented`（项目选择器） | G-23 | 设置中心「智能体 → 调度与自动化」已提供项目级自动化与成本护栏的项目范围选择器（RBAC 仅列可访问非归档项目、记住上次选择 `gamestudio_v3_automation_project`、无项目空态/无权限态/成员加载失败重试、标题明确标注「项目级自动化与成本护栏 · 选择项目」并复用既有 `org/automations`、`org/costs`、`org/guardrails` API）。**底层规则仍为项目级，不提供跨项目自动化规则引擎后端。** | `artifacts/ui-v3-qa/P7/ext-settings-automations.png; apps/web/tests/ui-v3-g23-settings-project-scope.test.tsx` |

---

## 3. P7-B 全量 224 屏重拍与证据审计

### 3.1 运行环境与 `--all` 总结果

- **隔离环境**：端口 `127.0.0.1:3926`（生产构建）+ `127.0.0.1:4026`（仅 dev gallery 按需启动）+ `STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData-uiv3-qa-p7b` + `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio`；线上 `:3900` 与正式 `GameStudioData` 全程未触碰。
- **产物路径**：`/Volumes/FData/GameStudio/artifacts/ui-v3-qa/P7/`（223 张 PNG、`report.json`、`compare.html`、`audit-p7.mjs`、`audit-p7.json`、`live/verify-remediation-live.mjs`、`live/live-verify.json` 及 7 张实机核验图）。
- **断言汇总（`report.json`）**：

| 指标 | 结果 | 备注 |
| :--- | ---: | :--- |
| 覆盖条目数 | **224** | 223 张 PNG + 1 张 `platform: "flow"` |
| `PASS` | **2,278** | 含全部 `console`、`no-horizontal-scroll`、配色、禁用文案、以及可见外壳几何断言 |
| `FAIL` | **0** | 首轮发现的 10 个 dev gallery fixture/WS 控制台错误已全部修复并重拍转绿 |
| `WARN` | **0** | 零主题回退、零文本色偏离、零缺 recipe |
| `SKIP` | **563** | 仅限合理项：纯弹层/独立页禁用或未挂载对应外壳元素的几何断言（`geometry:mode-switcher-equal` 83、`geometry:mode-switcher-height` 83、`geometry:right-dock` 92、`geometry:project-rail` 36、`geometry:desktop-sidebar` 36、`geometry:bottom-status-bar` 36、`geometry:titlebar` 36、`geometry:mode-switcher-mobile` 85、`geometry:mobile-tab-bar` 75）及 `flow` 1 项 |

### 3.2 程序化图像审计（`audit-p7.json`）

| 审计维度 | 结果 |
| :--- | :--- |
| PNG 完整度 | `223 / 223` 存在且非空，`missingPngs: []` |
| 分辨率尺寸 | 122 张桌面 `1440×900` + 101 张移动 `390×844`，`dimMismatches: []` |
| 主题极性 | 暗色 `meanLum < 140`、浅色 `meanLum > 140`，`themeMismatches: []` |
| 字节去重（SHA-256） | `duplicateGroups: []`（**0 重复文件**） |
| 禁用色 / 高饱和色块 | `bannedPixelHits: []`、`highSatHits: []` |
| Gallery 真实组件占比 | `P6aOverlayGallery`: **23/23 真实组件（0 mock）**；`P6bMobileGallery`: **21/21 真实组件（0 mock）** |

### 3.3 P7-B 过程中修复的 QA 脚本与 Gallery Fixture 问题

1. `scripts/verify-ui-v3-visual.mjs`：
   - `runScreens` 增加 `core-global-overview-empty` 预拍逻辑（在 `--seed` 写入 4 个演示项目前，检测到 0 项目时先拍摄空工作区，避免与 `core-global-overview-all` 冲突）。
   - `ext-wiki-doc` 改为选中第二篇文档 `ecs-performance-budget.md`，与默认展示 `combat-core-loop.md`（含 Mermaid 与武器表）的 `ext-wiki-list` 形成清晰区分（像素变化 `17.165%`）。
   - `core-mobile-global-needs-you` 改为停留在「总览」Tab 下的 `needs_you` 筛选态（`needs-you-queue-pane`），与 `ext-m-triage`（底部「拍板」Tab）区分（像素变化 `72.62%`）。
   - `ext-m-model-selector` 补齐点击 `[data-testid="worker-model-switcher-trigger"]` 打开选择器弹窗（文件大小由 `6.9 KB` 增至 `17.1 KB`）。
   - `ext-report-detail`、`ext-report-detail-light`、`ext-report-annotations`、`ext-m-report-annotation` 显式选中含 2 条种子批注的 `uiv3-rep-combat-m2`（因报告列表按时间倒序默认首项为 `uiv3-rep-hud-perf`）。
2. `apps/web/src/components/v3/qa/gallery-fixtures.tsx`（仅 dev 构建引用，生产 `dist/` 零包含）：
   - 补齐 `GALLERY_TASK_REPORT.completeness`、`GALLERY_EXPLORE_PLAN` 完整 `ExplorePlanSchema` 字段、`/api/tasks/` 的 `subtasks: []`、`/org/turns/` 路由匹配与完整 `BotTurn` 字段、`/plugins/gs.browser/{status,spaces,launch,console}` 完整 `BuiltinBrowserStatusResponse` 字段、`/unity-preview/live/status` mock，以及仅针对预览/浏览器路径的 `GalleryNoopWebSocket` 桩，消除全部 10 条 gallery 控制台报错与 `ChunkErrorBoundary` 撞图重复。

### 3.4 小体积移动 PNG 说明

以下 5 张 390×844 PNG 体积落在 `11.5–17.7 KB`，系单色极简 Quiet Dark/Light 扁平卡片正常压缩结果，均已通过 `0` 控制台错误、真实组件挂载与非空检查：`ext-m-update-toast`（`11,561 B`）、`ext-m-preview-start`（`15,694 B`）、`ext-m-model-selector`（`17,072 B`）、`ext-m-preview-live-light`（`17,495 B`）、`ext-m-preview-live`（`17,680 B`）。

### 3.5 HF-02 关键对比对像素差异核验

| 对比对 | `meanAbsDiff` | `changedPct` | 结论 |
| :--- | ---: | ---: | :--- |
| `ext-wiki-list` vs `ext-wiki-doc` | `5.4569` | `17.165%` | 真实 Wiki 文档（含 Mermaid/代码/表格）且互不重复 |
| `ext-wiki-doc` vs `ext-wiki-empty` | `4.2340` | `8.740%` | 真实正文 vs 空态区分明确 |
| `ext-reports-list` vs `ext-report-detail` | `7.2380` | `17.421%` | 真实报告详情 vs 列表区分明确 |
| `ext-report-detail` vs `ext-report-annotations` | `4.3526` | `13.412%` | 批注侧栏展开并显示 2 条种子批注（`待处理 2 / 2`） |
| `ext-m-wiki-list` vs `ext-m-wiki-doc` | `15.5472` | `75.640%` | 移动端真实文档详情 |
| `ext-m-reports-list` vs `ext-m-report-detail` | `15.4408` | `84.546%` | 移动端真实报告详情 |
| `ext-m-report-detail` vs `ext-m-report-annotation` | `26.4186` | `93.544%` | 移动端真实批注面板（非 gallery mock） |
| `core-mobile-bot-context-sheet` vs `ext-m-member-actions` | `0.1045` | `0.146%` | 分别打开不同成员（陈美术 / 周程序）操作表，字节不同 |
| `core-mobile-project-switcher` vs `ext-m-nav-drawer` | `4.4945` | `22.174%` | 全局态 vs 项目态精简抽屉 |
| `core-mobile-global-needs-you` vs `ext-m-triage` | `18.7380` | `72.620%` | 总览「待我拍板」筛选 vs 底部「拍板」Tab |
| `core-global-overview-empty` vs `core-global-overview-all` | `7.6427` | `47.857%` | 预拍空态 vs 4 种子项目 |
| `ext-project-team` vs `ext-project-org-graph` vs `ext-project-turns-cost` | `3.99–4.70` | `19.98%–28.54%` | 三标签页各自独立视图 |

### 3.6 UI v3 自动化测试套件与归档基准图

- **Web 套件（27 个 `apps/web/tests/ui-v3-*.test.ts(x)`）**：包含原 26 套件及盲审回归套件 `ui-v3-blind-fixes.test.tsx`。
- **Server 套件（3 个）**：`apps/server/tests/avatar-v3.test.ts`、`apps/server/tests/org-threads-v3.test.ts`、`apps/server/tests/studio-overview.routes.test.ts`。
- **归档基准图（`docs/art/ui-reference/v3/`，13 张）**：保持不变。

---

## 4. 盲审修复项实机复验（HF-01..HF-04 & P1-01..P1-11）

脚本：`artifacts/ui-v3-qa/P7/live/verify-remediation-live.mjs`（隔离生产构建 `:3926`，汇总：**PASS=28 / FAIL=0 / consoleErrors=0 / pageErrors=0**）：

| 编号 | 复验结论 | 关键证据与实测值 |
| :--- | :---: | :--- |
| **HF-01** | **PASS** | `apps/web/dist/assets/` 零 `P6aOverlayGallery*`/`P6bMobileGallery*` chunk；未登录访问 `/?uiv3_p6a_gallery=ext-dock-browser-import` 与 `/?uiv3_p6b_gallery=ext-m-server-error` 均渲染 `LoginView` 无泄漏（`live/hf01-p6a-blocked.png`、`live/hf01-p6b-blocked.png`） |
| **HF-02** | **PASS** | 223/223 PNG 零缺失/零重复；真实 Wiki（`len=1004`）、真实报告与 2 条批注（`annCount2=true, hasBothAnns=true`）、头像选择器 24 预设（12 Bot + 12 Human）、右栏浏览器与游戏预览（非 Wiki）、`ext-auth-server-error`/`ext-settings-error-loading` 与 43 个真实组件 gallery 全部就位 |
| **HF-03** | **PASS** | 看板侧栏「回合与成本」直达 `ProjectTurnsCostTrendPanel`（`live/hf03-turns-cost.png`）；子页点击 `topbar-breadcrumb-project` 回到 `ProjectOverviewHome`（`live/hf03-breadcrumb-to-overview.png`） |
| **HF-04** | **PASS** | `ProjectOverviewHome` 与 `SupervisorReportView` 均无 `workspace-outlet-header`（`headers=1`）；`1024×900` + 右栏 `scrollW=1024, mainRight=638 <= dockLeft=638`，4 张 KPI 卡自适应 2×2（每卡 `145×61px`，`distinctTops=2`，`live/hf04-narrow-1024-dock.png`） |
| **P1-01** | **PASS** | Dark Quiet 三层表面 `rgb(20,21,23)` / `rgb(24,25,28)` / `rgb(30,32,36)`；Light Quiet `rgb(236,238,242)` / `rgb(246,247,249)` / `rgb(255,255,255)` |
| **P1-02** | **PASS** | `TitleBar` `titlebar-brand-home` 可点击并返回 `GlobalOverviewView` |
| **P1-03** | **PASS** | 空闲项目 `潮汐工坊` 无状态圆点；活跃态右上角定位（`-top-0.5 -right-0.5`）由 `ui-v3-blind-fixes.test.tsx` 单测覆盖（QA 种子 DB 无活跃调度回合） |
| **P1-04** | **PASS** | 移除重复 `global-overview-open-needs-you` 按钮；桌面点击「待我拍板」筛选打开右栏 `needs-you-queue-pane` |
| **P1-05** | **PASS** | `ModeSwitcher` 文案 `项目看板 | 沟通`（`120.4 / 120.4px`）；全局总览与项目概览里程碑进度口径一致（均为 `64%`） |
| **P1-06** | **PASS** | `comm` 冷启动正常挂载 `CommSidebar` + `SupervisorReportView`，无 `GlobalSidebar` 闪退或加载卡死（`live/p1-06-comm-cold-start.png`） |
| **P1-07** | **PASS** | `CreateGroupModal` 空表单提交按钮 `disabled=true` |
| **P1-08** | **PASS** | 移动抽屉已切换为 v3 精简结构，含「全局总览」「成员模板」，零旧文案残留（`live/p1-08-mobile-drawer.png`） |
| **P1-09** | **PASS** | 移动项目看板仅挂载唯一 `358×32` `workspace-mode-switcher`，`BoardHeader` 已隐藏（`display: none`），`scrollW=390`（`live/p1-09-mobile-board.png`） |
| **P1-10** | **PASS** | `screen-coverage.json` 已为 `P7 closed`；全应用单一 `ToastProvider`（`toastCount <= 1`） |
| **P1-11** | **PASS** | 全量 224 屏与实机走查均注入 `gamestudio_qa_suppress_lan_pairing=1`，`lanPairingCount=0`，无配对浮层遮挡 |

---

## 5. 最终集成门禁结果（P7-B）

所有构建/测试/验证命令均携带 `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio`：

| 门禁 | 命令 / 检查项 | 结果 | 关键指标 / 说明 |
| :--- | :--- | :--- | :--- |
| 依赖安装 | `npm ci` | PASS | 隔离 worktree 完整还原 522 包 |
| 全仓构建 & HF-01 分包 | `npm run build` | PASS | 主入口 `index-CuoczYRA.js` = **`1,426,088 B`**（`< 1,600,000 B`）；`galleryChunks: []`（零 `P6aOverlayGallery*`/`P6bMobileGallery*`）；`performance-bundle-splitting.test.ts` **2/2 通过** |
| 类型检查 | `npm run typecheck` | PASS | `tsc -b && tsc --noEmit` 0 errors |
| 数据库迁移 | `node scripts/check-migrations.mjs` | PASS | **45 个唯一迁移**（`001..045` 无重号） |
| Electron 原生桥接构建 | `npm run desktop:electron:build` | PASS | 编译 `gs_unity_surface.node`（`1.443s`，gitignored）；`unity-surface.test.ts` **5/5 通过** |
| Web 实机冒烟 | `npm run verify:ui-real` | PASS | `http=http://127.0.0.1:60873`, `webBuildId=my15yjag-4c0ej4`, `browser=chrome-headless-shell`, `domNodes=303`, `studioIcons=30`, `consoleErrors=0`, `exceptions=0` |
| 覆盖率门禁 | `npx vitest run apps/web/tests/ui-v3-screen-coverage.test.ts` | PASS | **9/9 通过**（`currentPhase: "P7"`, `phaseStatus: "closed"`，224 屏全量指向 P7 证据） |
| 全仓回归测试 | `npm test` | **330/331 文件**（1,874/1,875 用例） | 耗时 `95.33s`。除预存宿主机归档耦合用例 `apps/desktop-electron/tests/updater.test.ts:150`（读取线上 `GameStudioData/releases/stable/latest.json` v0.7.0 签名比对本地旧包 `0.4.17`）外全部通过 |
| 视觉 QA 全量回归 | `verify-ui-v3-visual.mjs --all --out-subdir P7` + `audit-p7.mjs` | PASS | `PASS 2278 · FAIL 0 · SKIP 563 · WARN 0`；223/223 PNG 存在、0 重复、0 禁用色、0 极性/尺寸错误 |
| 端口清理 | `lsof -iTCP:3926 -iTCP:4026 -sTCP:LISTEN` | PASS | 零残留监听进程 |

> 注：P7-A 阶段的 `verify-browser-import-login-qa.mjs`（`overallPass: true`）、`apps/mobile` `cap sync`（`minNativeVersion = "0.5.0"`，零新增原生插件）与 `check-anti-slop.mjs` 历史结果已保留于 git 历史，本轮未改动移动端原生层或浏览器导入逻辑。

---

## 6. 仍未覆盖项与已知限制

1. **真机 / 模拟器 Capacitor 原生行为**：本轮仅覆盖 Chromium `390×844` 触控仿真，未在 Android/iOS 真机上复核物理返回键、软键盘顶起与 OTA 热更流程。
2. **真实 Unity Editor 与 Electron 打包壳**：预览/浏览器已通过隔离生产组件与 dev gallery 验证，未连接真实运行的 Unity 6000.x Editor 进程或打包后的 Electron Windows `titleBarOverlay` 实机窗体。
3. **预存测试环境耦合**：`apps/desktop-electron/tests/updater.test.ts:150` 直接读取宿主机 `/Volumes/FData/MacStorage/GameStudioData/releases/stable/latest.json` 并与旧版 `GameStudio_0.4.17_aarch64.app.tar.gz` 比对签名，后续建议改为隔离夹具或按版本匹配包文件。
4. **范围收窄与后置能力（v0.8.1 更新）**：G-15（纯 Web 二维码展示 + 拍照/相册/可选实时相机本地扫描）**已实现**（零新增原生插件，门禁保持 `0.5.0`）；G-14 **应用内通知中心 + 原生本地通知已实现**（复用 `@capacitor/local-notifications`），**远程 APNs/FCM 系统级推送仍未做**（需推送凭证与原生推送配置）；**G-23 已实现设置中心项目范围选择器**（支持 RBAC 过滤、`gamestudio_v3_automation_project` 持久化、空/无权限/错误态与现有项目级 CRUD 回调），底层规则仍维持项目级生效，不含跨项目自动化规则引擎后端。
5. **G-13 跨项目全文搜索已实现（v0.8.1）**：新增只读接口 `GET /api/search`（`packages/protocol/src/search.ts`、`apps/server/src/services/global-search-service.ts`、`apps/server/src/http/routes/search.routes.ts`），覆盖 `project / work_item / report / wiki_doc / member / thread`（RBAC 项目隔离与私聊权限隔离、LIKE 特殊字符转义、工作区路径白名单与有界读取 ≤256KB/64KB）；前端桌面 `⌘K`/`/` 与移动 `ext-m-search`（Sheet，`390×844`）统一防抖接入并在失败/离线时降级本地检索（守护测试：`apps/server/tests/global-search.routes.test.ts`、`apps/web/tests/ui-v3-global-search.test.tsx`）。**仍不在范围**：二进制附件全文检索、图片/音视频内容索引与 OCR。
6. **P2 视觉打磨建议**：盲审 `REPORT.md` 所列 P2-01..P2-09 属非阻断体验打磨项，可在后续版本排期按需处理。
---

## 7. v0.8.1 尾项收口与 G-23 增量验证

- **P1-03（ProjectRail / 跨项目待拍板口径统一）**：`StudioOverviewService` 纳入可管理项目的待审批 `org_member_proposals` 并在 `needsYouWorkItems` 透传 `dispatchMessageId`（水位指纹同步包含 `org_member_proposals`）；前端 `buildProjectAttentionMap` 统一 `ProjectRail`、`GlobalSidebar`、`GlobalOverviewView`/`ProjectPulseCard` 与 `MobileNavDrawer` 状态点与角标口径，确保有 `needs_you` 工作项的项目（如演示数据「星际幸存者」）右上角亮琥珀点，空闲项目（如「潮汐工坊」）不显示点。
- **P1-05（里程碑与阶段进度口径统一）**：新增共享纯函数 `@gamestudio/protocol` `milestone-progress.ts`（里程碑 `progressPct > 0` 为权威值，为 0/缺省时回退 `done/total`），`studio-overview-service.ts`、`use-project-overview-data.ts`、`MilestoneSummaryCard`、`BoardSidebar` 阶段进度与 `ProjectPulseCard` 全部同值（演示数据「M2 核心战斗闭环」主卡与左栏均为 `64%`）。
- **P2（QA 更新提示不遮屏）**：新增 `gamestudio_qa_suppress_update_toast=1` 开关（仅 QA 脚本注入，不影响生产更新提示及 dev Gallery `previewOutcome` 预览），重拍 `core-mobile-global-needs-you.png` 确认底部无浮卡遮挡。
- **G-23（设置中心项目级自动化/成本护栏选择器）**：抽出 `SettingsProjectAutomationsSection.tsx`，加固 `OrgAutomationsPanel` / `OrgCostAndGuardrailsPanel` 切换项目防竞态与成员重置；新增 `apps/web/tests/ui-v3-g23-settings-project-scope.test.tsx`。
- **隔离视觉 QA 复拍**：端口 `127.0.0.1:3928` + `STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData-uiv3-qa-residual` 重拍 14 张受影响屏并合入 `artifacts/ui-v3-qa/P7/`（最终 4 屏抽检合入后 `totals: PASS 2278 · FAIL 0 · SKIP 563 · WARN 0`，`:3928` 已清理，未触碰 `:3900`/正式数据）。
