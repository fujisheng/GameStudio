---
status: canonical
version: 1.0
---

# GameStudio 全视口 App 化、移动原生 Shell 与桌面原生质感技术报告（v1）

## 1. 依据的现行规范文档

本实现严格依据并回检以下现行规范与账本：
- 产品规划：[gamestudio-product-plan.md](../design/gamestudio-product-plan.md)
- 技术架构：[gamestudio-architecture-v2.md](gamestudio-architecture-v2.md)
- 美术与 UI 规范：[ui-design-system.md](../art/ui-design-system.md)
- 不可压缩硬约束：[CONSTRAINTS.md](../_ledger/CONSTRAINTS.md)
- 质量验证基线：[verification-baseline.md](../qa/verification-baseline.md)

## 2. 核心模块与状态流转架构

### 2.1 全视口 App 锁定与 PWA 动态主题联动
- **HTML / PWA 元数据**（`apps/web/index.html`、`apps/web/public/manifest.webmanifest`、`apps/web/public/sw.js`）：
  - `viewport` 配置为 `width=device-width, initial-scale=1.0, viewport-fit=cover, interactive-widget=resizes-content`，支持移动端安全区与软键盘内容重排。
  - 补充 `application-name`、`apple-mobile-web-app-title`、`apple-touch-icon`；`manifest.webmanifest` 同步 `id: "/"`、`display: "standalone"`、`display_override: ["window-controls-overlay", "standalone"]` 及浅色默认主题色 `#fafafa`；Service Worker 缓存升级至 `gamestudio-shell-v2`。
- **视口锁定与原生触感 CSS**（`apps/web/src/index.css`）：
  - `html, body, #root` 锁定 `height: 100dvh; overflow: hidden; overscroll-behavior: none`，全局禁用网页点击蓝框（`-webkit-tap-highlight-color: transparent`）、长按菜单（`-webkit-touch-callout: none`）与非输入区误触选中（`body { user-select: none; touch-action: manipulation; }`），并在 `input`、`textarea`、`pre`、`code`、`.gs-selectable` 恢复文本选择能力。
  - 新增安全区工具类 `.pt-safe` / `.pb-safe` / `.pb-safe-flush` / `.px-safe` 与独立内滚类 `.gs-scroll-pane`（含 `[class*="overflow-y-auto"]` 等容器的 `overscroll-behavior: contain` 与 `-webkit-overflow-scrolling: touch`）。
  - 所有表面与阴影令牌（`--gs-topbar-bg`、`--gs-tabbar-bg`、`--gs-dock-shadow`、`--gs-sidebar-shadow`、`--gs-sheet-shadow`）均基于 `--gs-*` 变量与 6 套调色板派生，无硬编码违和纯色。
- **动态 `theme-color` 与状态栏同步**（`apps/web/src/lib/runtime.ts`、`apps/web/src/lib/store.tsx`）：
  - `StudioProvider` 在 `theme` 与 `palette` 变化时计算当前调色板 `bgHex`，调用 `syncDocumentThemeMeta(theme, bgHex)` 动态更新 `<meta name="theme-color">` 与 `<meta name="apple-mobile-web-app-status-bar-style">`，并同步调用 `syncWindowAppearance(theme, bgHex)`。

### 2.2 移动端原生 App Shell 与 Capacitor 原生桥接
- **原生桥接能力**（`apps/web/src/lib/runtime.ts`、`apps/mobile/capacitor.config.ts`）：
  - `syncWindowAppearance` 在 Capacitor 原生环境调用 `StatusBar.setOverlaysWebView({ overlay: false })`、`StatusBar.setStyle`、`StatusBar.setBackgroundColor` 与 `Keyboard.setStyle`。
  - 新增 `triggerHapticFeedback("selection" | "light" | "medium" | "success" | "warning")` 接入 `@capacitor/haptics`（非 Capacitor 环境安全空操作）。
  - 新增 `subscribeMobileKeyboard` 监听 Capacitor `Keyboard`（`keyboardWillShow`/`keyboardDidShow`/`keyboardWillHide`/`keyboardDidHide`）及移动端浏览器 `visualViewport`，同步 `document.documentElement.dataset.keyboardOpen` 与 `--gs-keyboard-height`，在软键盘弹出时自动收起底部 Tab 栏。
  - 新增 `subscribeCapacitorBackButton` 监听 Android 硬件返回键，按「项目切换 Sheet -> 账户菜单 -> 执行抽屉 -> 任务检查器 -> 模态框 -> 返回对话/主视图」逐级收口。
  - `apps/mobile/capacitor.config.ts` 补充 `StatusBar`（`overlaysWebView: false`、`style: Style.Light`、`backgroundColor: "#fafafa"`）与 `Keyboard`（`resize: KeyboardResize.Native`、`resizeOnFullScreen: true`）插件配置。
- **移动端原生 Shell 组件**（`apps/web/src/components/AppShell.tsx`、`apps/web/src/components/MobileProjectSheet.tsx`）：
  - 根容器改为 `h-dvh w-full overflow-hidden flex flex-col lg:flex-row`（`data-testid="app-shell-root"`）。
  - 移除移动端顶部原有 `<select aria-label="全局项目筛选">` 与网页式导航栏，改为带 `.pt-safe` 安全区的 `mobile-app-header`：左侧为项目标题触发器（`mobile-project-switcher-trigger`，点击弹出底部原生 `MobileProjectSheet` 切换项目/同步 Orca/新建游戏），下方为 3 项分段控件（`mobile-segmented-control`：`对话` / `看板` / `知识库`）。
  - 底部 Tab 栏（`mobile-bottom-nav`）由 `fixed bottom-0` 改为 Flex 布局底部 `shrink-0` 停靠（`pb-safe-flush`），键盘开启时自动隐藏，保留 `proMode` 下原有 `mobile-tab-*` 锚点兼容。
- **底部 Sheet 风格详情抽屉**（`apps/web/src/components/ExecutionInspectorDrawer.tsx`、`apps/web/src/components/TaskInspectorDrawer.tsx`）：
  - 移动端（`< lg`）采用 `h-[86dvh]` 圆角顶部（`rounded-t-[24px]`）底部 Sheet + 模糊遮罩（`execution-drawer-backdrop`）+ 下拉手势关闭手柄（`execution-drawer-sheet-handle`）；桌面端（`lg:`）保持文档流内非遮挡并排停靠（`340..680px`，默认 `420px`），严禁遮挡主会话区。
- **桌面端原生质感增强**：
  - 桌面顶栏与侧栏增加微透模糊与细腻内分隔阴影（`.gs-topbar`、`.gs-sidebar`、`.gs-desktop-dock`），支持 `⌘.` / `Ctrl+.` 快捷键切换右侧检查栏，严格保持左侧 `lg:w-[252px]` 项目树、左下角仅 `account-menu-trigger` + `account-menu-popover` 与 5 分类设置中心约束。

## 3. 改动与新增文件清单

| 类型 | 文件路径 | 说明 |
| :--- | :--- | :--- |
| 新增组件 | `apps/web/src/components/MobileProjectSheet.tsx` | 移动端底部弹出项目切换 Sheet（支持手势下拉关闭与快捷新建/同步） |
| 修改入口/PWA | `apps/web/index.html`、`apps/web/public/manifest.webmanifest`、`apps/web/public/sw.js` | 全视口 viewport、PWA manifest 补充与 `gamestudio-shell-v2` 缓存更新 |
| 修改样式 | `apps/web/src/index.css` | `100dvh` 锁定、安全区工具类、防蓝框/防误选/防滚动穿透、原生表面令牌 |
| 修改运行时与状态 | `apps/web/src/lib/runtime.ts`、`apps/web/src/lib/store.tsx` | Capacitor 状态栏/键盘/触感/返回键桥接及动态 `theme-color` 元数据同步 |
| 修改 Shell 与视图 | `apps/web/src/components/AppShell.tsx`、`ExecutionInspectorDrawer.tsx`、`TaskInspectorDrawer.tsx`、`LoginView.tsx`、`MarkdownContent.tsx`、`ProjectDispatcherChatView.tsx`、`ProjectKnowledgeBaseView.tsx`、`apps/web/src/App.tsx` | 全视口布局锁定、移动端原生顶部/分段/底部 Tab/Sheet 抽屉与独立内滚/文本选择恢复 |
| 修改移动端配置 | `apps/mobile/capacitor.config.ts` | 新增 `StatusBar` 与 `Keyboard` 原生插件配置 |
| 新增/修改测试 | `apps/web/tests/native-app-shell.test.ts`、`apps/web/tests/web-app.test.tsx` | 静态契约 + Capacitor 桥接单测（3 项）与前端集成测试（Tests 21–23）；修复既有 Test 12 `opencode2` 多匹配选择器 |

## 4. TDD 先红后绿与全量回归结果

1. **TDD RED（修改生产代码前）**：
   - 执行 `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run apps/web/tests/native-app-shell.test.ts apps/web/tests/web-app.test.tsx`
   - 新增 6 个测试全部红灯失败：`native-app-shell.test.ts`（3/3 失败）、`web-app.test.tsx` Tests 21–23（3/3 失败）；同时定位到仓库工作区既有 `Test 12` 因 `ProjectDispatcherChatView.tsx` 同时在胶囊和输入条显示 `opencode2` 导致 `getByText("opencode2")` 多元素冲突（已在修复 Test 12 断言为 `getAllByText("opencode2").length >= 1` 时一并解决）。
2. **TDD GREEN 与全仓基线验证**：
   - `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run apps/web/tests/native-app-shell.test.ts apps/web/tests/web-app.test.tsx` -> **2/2 文件、28/28 测试通过**。
   - `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx tsc --noEmit --moduleResolution bundler --module esnext --target es2022 --skipLibCheck apps/mobile/capacitor.config.ts` -> **通过（0 错误）**。
   - `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run build && TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck && TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm test` -> **全部通过**：
     - `@gamestudio/web` Vite 生产包构建完成（`dist/index.html`、`dist/assets/index-2aww9kzA.css`、`dist/assets/index-CMt8aROW.js`）。
     - TypeScript 全仓与 `@gamestudio/web` 类型检查 **0 错误**。
     - Vitest 全仓 **22/22 测试文件、160/160 用例全绿**（0 failed, 0 skipped）。
   - `.gamestudio/gate.json` 快速门禁（`monorepo-typecheck`）执行通过。
   - `curl http://127.0.0.1:3900/manifest.webmanifest` 与 `curl http://127.0.0.1:3900/` 实测确认服务端已返回最新 `manifest.webmanifest` 与 `viewport-fit=cover, interactive-widget=resizes-content`。

## 5. 实机浏览器 Playwright 双视口验收与截图留证

目标地址：`http://127.0.0.1:3900/`，Console 报错统计：**0 errors, 0 warnings**。

1. **桌面视口 `1360x860`**：
   - 视口锁定：`scrollHeight === 860`、`scrollWidth === 1360`、`overflowY === "hidden"`、`overscrollBehavior === "none"`、`webkitTapHighlightColor === "rgba(0, 0, 0, 0)"`、`userSelect === "none"`。
   - 硬约束回归：左树宽度 `252px`；左下角仅 `account-menu-trigger`，无外露设置/主题按钮；设置中心 5 分类齐备；`theme-color` 随 Light（`#fafafa`）-> Dark（`#161616`）-> `slate`（`#131720`）实时同步。
   - 右侧停靠栏：`data-docked="true"`、宽度 `420px`，`mainRight = 940`、`drawerLeft = 940`、`drawerRight = 1360`，并排零重叠、无水平滚动条。
   - 截图留证：
     - `artifacts/native-app-shell/desktop-1360x860-light.png`
     - `artifacts/native-app-shell/desktop-1360x860-docked-dark.png`
2. **手机视口 `390x844`**：
   - 视口锁定：`scrollHeight === 844`、`scrollWidth === 390`、`-webkit-tap-highlight-color: rgba(0, 0, 0, 0)`、`user-select: none`。
   - 移动端原生 Shell：`mobile-app-header` 内 `<select>` 数量为 `0`；`mobile-project-switcher-trigger` 点击弹出底部 `mobile-project-sheet`（`role="dialog"`、`borderTopLeftRadius: 24px`）；`mobile-segmented-control` 3 个分段标签切换看板与知识库均保持 `scrollHeight === 844, scrollWidth === 390`；`mobile-bottom-nav` 紧贴视口底部（`bottom: 844`）；点击 `mobile-open-inspector-button` 弹出 `execution-inspector-drawer` 底部 Sheet（`data-mobile-sheet="true"`、`borderTopLeftRadius: 24px`、`execution-drawer-sheet-handle` 可见）。
   - 截图留证：
     - `artifacts/native-app-shell/mobile-390x844-chat-light.png`
     - `artifacts/native-app-shell/mobile-390x844-project-sheet.png`
     - `artifacts/native-app-shell/mobile-390x844-inspector-sheet-dark.png`

## 6. 下游 Android APK 打包构建产物交接说明

- 最新 Web 静态产物已编译输出至 `/Volumes/FData/GameStudio/apps/web/dist`（含最新 `index.html`、`manifest.webmanifest`、`sw.js`、`icon.svg` 及 `assets/`）。
- `apps/mobile/capacitor.config.ts` 已同步配置 `webDir: "../web/dist"` 及 `StatusBar` / `Keyboard` 插件参数。
- 承接 Android APK 打包的下游 Worker 可直接在工作区执行 `npm run sync -w @gamestudio/mobile` 将最新 `apps/web/dist` 同步进 `apps/mobile/android/app/src/main/assets/public/` 后构建 Debug APK（注意保持 `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio`）。
