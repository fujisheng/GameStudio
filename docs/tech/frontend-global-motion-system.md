---
status: canonical
version: 1.0
---

# GameStudio 前端全局动效系统技术实现报告

## 1. 设计依据与约束基线

本轮改造严格遵循以下仓库现行规范与硬约束：

1. **产品与规划依据**：[docs/design/gamestudio-product-plan.md](../design/gamestudio-product-plan.md)
2. **UI 与视觉设计系统**：[docs/art/ui-design-system.md](../art/ui-design-system.md)（桌面端极简三栏流 + 极简页脚收口 + `--gs-*` 变量与 6 套调色板）
3. **现行技术架构**：[docs/tech/gamestudio-architecture-v2.md](./gamestudio-architecture-v2.md)
4. **不可压缩硬约束**：[docs/_ledger/CONSTRAINTS.md](../_ledger/CONSTRAINTS.md)
5. **质量验证基线**：[docs/qa/verification-baseline.md](../qa/verification-baseline.md)
6. **技术路线选择**：未引入第三方动效库（无 `framer-motion` / `motion` 等额外包体积与并发冲突风险），完全采用 **CSS 设计令牌 + 原生 CSS 过渡/关键帧 + 轻量零依赖 React 状态机 (`apps/web/src/lib/motion.ts`)**。

---

## 2. 核心架构与实现机制

### 2.1 动效运行时原语（`apps/web/src/lib/motion.ts`）

- **全局统一时长常数 `MOTION_DURATIONS`**：
  - `instant: 90ms`（按钮按压与微触感反馈）
  - `fast: 150ms`（悬浮态、箭头旋转、弹窗与模态框进出）
  - `base: 210ms`（主区视图切换、分段滑块、气泡/菜单显隐）
  - `panel: 260ms`（桌面左树折叠、右侧并排停靠检查栏伸缩）
  - `sheet: 280ms`（移动端原生底部 Sheet 上滑与关闭）
- **无障碍媒体查询监听与 DOM 同步**：
  - `getPrefersReducedMotion()`：安全读取 `(prefers-reduced-motion: reduce)`；
  - `getEffectiveMotionDuration(durationMs, reducedMotion)`：开启减少动态效果时返回 `0`；
  - `syncReducedMotionAttribute(reduced)` & `subscribePrefersReducedMotion(onChange)`：在 `StudioProvider`（`apps/web/src/lib/store.tsx`）挂载时实时同步 `html[data-reduced-motion="true|false"]`。
- **双帧进入 / 延时退场状态机 `useAnimatedPresence(open, exitDurationMs)`**：
  - 状态机阶段：`unmounted -> entering -> entered -> exiting -> unmounted`；
  - 展开时先挂载 `entering` 态再经双 `requestAnimationFrame`（带 16ms 兜底）切至 `entered`，确保浏览器完整触发 CSS 过渡；
  - 关闭时切至 `exiting` 保留退场动画，待 `exitDurationMs` 到期后卸载 DOM；若退场期间快速重开，自动取消定时器并切回 `entered`；
  - 当系统开启 `prefers-reduced-motion: reduce` 时，展开直达 `entered`、关闭零延迟直接 `unmounted`。

### 2.2 动效令牌与 CSS 规范（`apps/web/src/index.css`）

- **时间曲线与时长变量**：在 `:root` 中定义 `--gs-ease-standard: cubic-bezier(0.22, 1, 0.36, 1)`、`--gs-ease-spring: cubic-bezier(0.34, 1.36, 0.64, 1)`、`--gs-ease-exit: cubic-bezier(0.4, 0, 1, 1)` 与 `--gs-dur-{instant,fast,base,panel,sheet}`。
- **Tailwind v4 `@layer base` 触感反馈**：将通用 `button` / `[role="button"]` 的微按压（`scale(0.98)`）与 `:focus-visible` 聚焦外环（`--gs-ring` + `--gs-accent-soft`）置于 `@layer base`，确保不覆盖显式 Tailwind 工具类（如 `active:scale-95`）且保持高对比度键盘可达性。
- **主题与调色板兼容**：所有交互态阴影、聚焦环、滑块背景与边框均严格引用 `--gs-*` 变量，适配 `neutral / warm / obsidian / slate / sage / amber` 六套调色板与 Light/Dark 双主题，无硬编码违和纯色。
- **无障碍兜底降级**：同时提供 `@media (prefers-reduced-motion: reduce)` 与 `html[data-reduced-motion="true"]` 规则，强制收敛动画/过渡时长至 `0.01ms` 并设置 `scroll-behavior: auto`。
- **关键兼容设计**：
  - `.gs-view-enter` 不使用 `forwards` 持久保留 `transform`，避免对内部 `position: fixed` 元素建立新的包含块；
  - `.gs-execution-drawer` 仅在 `entering` / `exiting` 阶段设置 `overflow: hidden`，在 `entered` 稳态保留左边缘负偏移 `.gs-resize-handle`（`left: -3px`）完整可拖拽，并在 `[data-resizing="true"]` 时临时禁用 `transition` 以避免拖拽卡顿；
  - `.gs-icon-btn` 的 hover 图标微放大明确排除 `.animate-spin`（`svg:not(.animate-spin)`），确保同步/加载旋转图标稳定。

---

## 3. 交互动效覆盖清单

| 交互区域 | 涉及组件 / 类名 | 动效设计（曲线 / 时长 / 行为） |
| :--- | :--- | :--- |
| 桌面端左侧栏整体展开/收起 | `AppShell.tsx`（`desktop-sidebar` / `toggle-left-sidebar-button` / `⌘B` 或 `Ctrl+B`） / `.gs-desktop-sidebar` | 宽度在 `252px <-> 0px` 间平顺过渡（`260ms`），内层定宽 `252px` 容器配合 `opacity + translateX(-14px)` 退让避免文本折行抖动；桌面 Tauri 模式下收起侧栏时主顶栏平滑补齐 `pl-[78px]` 避让红绿灯。 |
| 左侧项目树与专业视图折叠 | `AppShell.tsx` / `.gs-collapse` + `.gs-chevron` | 基于 CSS Grid `grid-template-rows: 0fr <-> 1fr` 与箭头 `0deg <-> 90deg` 旋转实现平滑高度伸缩；折叠时同步移除 `sidebar-project-tree-*` `data-testid` 保持单测即时契约。 |
| 左下角头像弹出菜单 | `AppShell.tsx`（`account-menu-popover`） / `.gs-popover` | 以左下角为 `transform-origin: bottom left`，`translateY(6px) scale(0.97) <-> 1` + 淡入淡出（`210ms` 进入 / `150ms` 退场），收起左侧栏时自动联动关闭。 |
| 全局按钮、图标按钮与卡片 | `index.css`（`.gs-btn-primary` / `.gs-btn-ghost` / `.gs-nav-item` / `.gs-icon-btn` / `.gs-card-interactive`） | 主按钮悬停微浮（`-0.5px` + `--gs-ring` 柔和阴影）与按压回弹（`scale(0.975)`）；图标按钮微缩回弹与 SVG 轻弹性反馈；任务卡/调色板卡/协作胶囊悬停浮起（`-1px`）与点击下沉。 |
| 主工作区视图与子视图切换 | `AppShell.tsx`（`main-view-stage`）、`ProjectDispatcherChatView.tsx`、`ProjectKnowledgeBaseView.tsx`、`StudioSettingsView.tsx` / `.gs-view-enter`、`gs-msg-enter`、`gs-pop-in` | 切换主导航（对话/待我拍板/设置等）、项目子视图（对话/看板/知识库）、知识库文档及设置分类时呈现 `210ms` 轻柔上浮淡入；对话消息行附带 `190ms` 入场反馈，调色板选中角标附带 `150ms` 轻弹入场。 |
| 右侧并排停靠检查栏 | `ExecutionInspectorDrawer.tsx`、`TaskInspectorDrawer.tsx` / `.gs-execution-drawer` + `.gs-segmented-thumb` | 桌面端保持非遮挡文档流内并排展开/收起（`0px <-> var(--gs-right-panel-w)`，`260ms`），移动端自动切换为底部 Sheet 上滑（`280ms`）+ 实时跟手下拉关闭；顶部 5 页签配备弹性滑动背景指示器（`drawer-segmented-thumb`），派单任务书详情配备 `.gs-collapse` 展开动效。 |
| 移动端原生 App Shell | `AppShell.tsx`、`MobileProjectSheet.tsx` / `.gs-segmented-thumb`、`.gs-tab-pill`、`.gs-sheet-panel`、`.gs-chevron-flip` | 顶部「对话/看板/知识库」分段控件配备 `translateX(0%/100%/200%)` 滑动滑块；底部 Tab 激活胶囊支持弹性高亮缩放；底部项目切换器支持 `280ms` 遮罩淡入、Sheet 弹层上滑及下拉拖拽阻尼关闭。 |
| 全局模态对话框与登录卡片 | `CreateProjectModal.tsx`、`AccountSecurityModal.tsx`、`LoginView.tsx` / `.gs-modal-backdrop` + `.gs-modal-panel` + `.gs-collapse` | 遮罩淡入与面板轻浮缩放（`scale(0.97) translateY(8px) <-> 1`）；登录页远程服务端地址面板采用平滑折叠展开。 |

---

## 4. 变更文件清单

- **新增源码**：
  - [apps/web/src/lib/motion.ts](../../apps/web/src/lib/motion.ts)
- **修改源码**：
  - [apps/web/src/index.css](../../apps/web/src/index.css)
  - [apps/web/src/lib/store.tsx](../../apps/web/src/lib/store.tsx)
  - [apps/web/src/components/AppShell.tsx](../../apps/web/src/components/AppShell.tsx)
  - [apps/web/src/components/ExecutionInspectorDrawer.tsx](../../apps/web/src/components/ExecutionInspectorDrawer.tsx)
  - [apps/web/src/components/MobileProjectSheet.tsx](../../apps/web/src/components/MobileProjectSheet.tsx)
  - [apps/web/src/components/ProjectDispatcherChatView.tsx](../../apps/web/src/components/ProjectDispatcherChatView.tsx)
  - [apps/web/src/components/ProjectTaskKanbanBoard.tsx](../../apps/web/src/components/ProjectTaskKanbanBoard.tsx)
  - [apps/web/src/components/ProjectKnowledgeBaseView.tsx](../../apps/web/src/components/ProjectKnowledgeBaseView.tsx)
  - [apps/web/src/components/StudioSettingsView.tsx](../../apps/web/src/components/StudioSettingsView.tsx)
  - [apps/web/src/components/CreateProjectModal.tsx](../../apps/web/src/components/CreateProjectModal.tsx)
  - [apps/web/src/components/AccountSecurityModal.tsx](../../apps/web/src/components/AccountSecurityModal.tsx)
  - [apps/web/src/components/TaskInspectorDrawer.tsx](../../apps/web/src/components/TaskInspectorDrawer.tsx)
  - [apps/web/src/components/LoginView.tsx](../../apps/web/src/components/LoginView.tsx)
- **新增测试**：
  - [apps/web/tests/motion-system.test.tsx](../../apps/web/tests/motion-system.test.tsx)
- **留证产物**：
  - [artifacts/global-motion/README.md](../../artifacts/global-motion/README.md) 与 6 张 Playwright 实机截图（桌面 `1360x860` 与手机 `390x844` Light/Dark）

---

## 5. TDD 与验证结果记录

1. **TDD RED 阶段**：
   - 先行编写 [apps/web/tests/motion-system.test.tsx](../../apps/web/tests/motion-system.test.tsx)，运行 `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run apps/web/tests/motion-system.test.tsx` 观察红灯失败（`Failed to resolve import "../src/lib/motion"`）。
2. **TDD GREEN 与全仓回归**：
   - 完善 `motion.ts`、`index.css` 及各组件后，运行 `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck`（门禁 `.gamestudio/gate.json`）通过；`TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npx vitest run apps/web/tests/motion-system.test.tsx apps/web/tests/native-app-shell.test.ts apps/web/tests/web-app.test.tsx` 通过 **3/3** 文件、**35/35** 用例（`motion-system.test.tsx` 7/7、`native-app-shell.test.ts` 3/3、`web-app.test.tsx` 25/25）；
   - `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run build && TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck && TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm test` 首轮基线验证全仓 **26/26** 测试文件、**179/179** 用例全部通过；末轮全仓回归中 **26/27** 测试文件（**182/185** 用例）通过，唯一未过项为并行在途任务尚未完工的 `apps/web/tests/chat-navigation-pagination.test.tsx`（3 条 `chat-outline-panel` 断言），与本单无冲突。
3. **Playwright 实机浏览器验收（`http://127.0.0.1:3900`）**：
   - **桌面 `1360x860`**：左侧栏展开实测 `252px`、收起后 `0px`、底部仅留 `account-menu-trigger`、弹出菜单 `data-motion-state="entered"`；深色主题打开右侧停靠栏时 `drawerLeft === 940 === mainRight`、`drawerWidth === 420`、`nonOverlapping === true`、`scrollWidth === 1360`；
   - **手机 `390x844`**：`scrollWidth === 390`、`scrollHeight === 844`、`overscrollBehavior === "none"`、`userSelect === "none"`、`-webkit-tap-highlight-color === "rgba(0, 0, 0, 0)"`；分段滑块与底部项目 Sheet 均正常动画开关；
   - **无障碍 `prefers-reduced-motion: reduce`**：媒体仿真开启后计算 `transitionDuration` 自动收敛至 `1e-05s`（`0.01ms`），抽屉同步无延迟显隐，全程 `0 console errors`。
