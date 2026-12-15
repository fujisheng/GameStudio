---
status: superseded
version: 2.1
superseded_by: docs/art/visual-redesign-v3.md
---

# GameStudio 全局 UI 视觉质感与舒适度打磨说明（v2.1）

本文档记录工单 `[tkt-53c0dba3]` 在严格遵循 `docs/art/ui-design-system.md`（Codex 极简三栏骨架、左下角头像收口、5 分类设置中心与 `--gs-*` 令牌体系）前提下完成的系统性视觉打磨依据与验收基线。

## 1. 设计令牌与表面层级系统（`apps/web/src/index.css` & `apps/web/src/lib/theme-tokens.ts`）

1. **Tailwind v4 深浅主题变体修正**：声明 `@custom-variant dark (&:where([data-theme="dark"], [data-theme="dark"] *, .dark, .dark *));`，确保所有 `dark:*` 工具类与手动切换的 `html[data-theme="dark"]` 严格同步。
2. **表面海拔与 Hairline 边框层级**：
   - 新增 `--gs-surface-elevated`、`--gs-border-subtle`、`--gs-inner-highlight`、`--gs-shadow-card`、`--gs-shadow-card-hover` 与暗色终端画布令牌（`--gs-terminal-bg`、`--gs-terminal-header`、`--gs-terminal-border`）。
   - 为全部 6 套调色板（`neutral / warm / obsidian / slate / sage / amber`）× Light/Dark（共 12 组组合）显式校准 `--gs-composer`、`--gs-ring`、`--gs-surface-elevated` 与次要文字对比度（主文字 ≥ 7.0:1、次要文字 ≥ 4.5:1、辅助文字 ≥ 3.8:1、强调前景 ≥ 4.5:1）。
3. **统一语义状态系统**：
   - 引入 `--gs-{success,warning,danger,info}` 及其 `-soft` / `-border` 令牌，配套统一原子类 `.gs-badge`、`.gs-dot`、`.gs-status-text-*`、`.gs-callout-*`、`.gs-card`、`.gs-input`、`.gs-section-label`。
   - 彻底消除 12 个核心组件及 `format.ts` / `dispatch-turn-status.ts` 中硬编码的 `slate-900` / `indigo-*` / `cyan-*` / 低对比 `amber-200..400` 等违和 Tailwind 色阶。
4. **细节质感与微交互**：
   - 精修对话气泡（`.gs-user-bubble`）、底部输入框（`.gs-composer`）、卡片（`.gs-card` / `.gs-card-interactive`）、分段控制器滑块（`.gs-segmented-thumb`）与侧栏激活项（`.gs-nav-item-active`）的内高光、描边与 hover/focus/active 反馈（120–210ms 克制缓动），并完整遵守 `prefers-reduced-motion` 与 `html[data-reduced-motion="true"]`。

## 2. 自动化与实机双主题验收记录

- **TDD 令牌与 Hygiene 套件**：`apps/web/tests/visual-polish-tokens.test.ts`（6/6 用例通过，覆盖 `clampRightPanelWidth` 边界与 `NaN/Infinity` 兜底、主题/调色板解析、12 组调色板 WCAG 对比度校验及 12 个核心组件零硬编码色校验）。
- **全仓门禁与回归**：`npm run build`、`npm run typecheck`（`.gamestudio/gate.json`）、`npm test`（30/30 套件、206/206 用例）全绿。
- **Playwright `1360x860` 实机验收（0 console errors）**：
  - 左侧栏 `252px`、右侧停靠检查栏 `420px`（主区从 `1108px` 压缩至 `688px`，`mainRight === drawerLeft === 940px`，零遮挡、零水平滚动条）。
  - 左下角仅保留 `account-menu-trigger` + `account-menu-popover`；设置中心 5 分类与 6 套调色板 × 双主题（12 组合）切换无报错。
  - 验收截图归档至 `artifacts/visual-polish/`（`01-chat-docked-light.png`、`02-settings-dark-slate.png`、`03-chat-docked-dark-slate.png`）。
