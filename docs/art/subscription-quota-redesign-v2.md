---
status: canonical
version: 2.0
---

# 订阅额度指示器折叠态与展开弹窗视觉重设计（v2）

本记录归档工单 `tkt-07c9cca1` 对桌面端左下角订阅额度指示器（`subscription-quota-trigger`）、移动端顶部栏紧凑入口（`mobile-subscription-quota-trigger`）及展开详情弹窗（`subscription-quota-popover`）的系统性视觉与交互重设计。

## 1. 设计目标与硬约束遵循

- **左下角极简页脚边界不变**：仅保留 `subscription-quota-trigger`（例外条目）与 `account-menu-trigger`，未平铺任何主题切换、连接状态、设置或退出控件。
- **非纯图标原则**：折叠态在外层以「各订阅专属品牌图标 + 直观剩余值 + 语义着色 + 底部剩余进度微轨」组合表达状态，一眼识别最紧订阅剩余情况。
- **三栏骨架与防遮挡不变**：左栏固定 `lg:w-[252px]`，中间画布纯净，右侧停靠检查栏 `340..680px` 并排停靠零遮挡，5 分类设置中心结构完整保留。
- **零硬编码配色**：全部组件与 CSS 样式严格派生自 `apps/web/src/index.css` 的 `--gs-*` 令牌，无缝适配 6 套调色板（`neutral / warm / obsidian / slate / sage / amber`）× Light/Dark 双主题，并尊重 `prefers-reduced-motion` 与 `html[data-reduced-motion="true"]`。

## 2. 折叠态视觉方案

### 2.1 专属 256×256 订阅品牌图标
在 `apps/web/src/components/icons/custom-icons.tsx` 与 `icon-registry.ts` 中新增 5 枚 256×256 同规格 `currentColor` 定制图标并通过 `<StudioIcon />` 统一渲染：
- `provider-opencode`：OpenCode ACP 几何终端方框印记
- `provider-antigravity`：Antigravity ACP 反重力跃升三角与星轨符号
- `provider-claude`：Claude Code 八芒星放射符号
- `provider-codex`：Codex CLI 六边形共振核心符号
- `provider-budget`：工作台每日预算硬币仪表符号
- 其余自定义提供方优雅回退至 `cpu`。

### 2.2 剩余进度语义颜色分级
由 `getRemainingProgressTier`（`apps/web/src/lib/subscription-usage-ui.ts`）统一判定，与 `@gamestudio/protocol` 的 `UsageRangeLevel` 严格对齐：
- **充裕（`plenty`，剩余 > 40%）**：`--gs-success` 翠绿语义前景 + 柔和混色底与微描边
- **偏高（`elevated`，剩余 16%..40%）**：`--gs-warning` 琥珀语义前景 + 柔和混色底与微描边
- **接近上限/紧张（`critical`，剩余 <= 15%）**：`--gs-danger` 绯红语义前景 + 高辨识警示底与微描边
- **未知（`unknown`）**：`--gs-text-muted` 中性灰，剩余值诚实显示 `--`，配合虚线微轨绝不伪造进度

### 2.3 桌面端与移动端布局
- **桌面端（`variant="sidebar"`）**：顶部微状态行（4 段阶梯信号刻度 `UsageRangeMeter` + `订阅额度` + 整体状态摘要 + 折叠箭头），下排为按最紧迫优先排序的最多 3 枚订阅芯片（`flex-auto` 防截断，每枚含品牌图标 + 等宽剩余值 + 2px 底部剩余进度微轨），超出 3 项在末尾显示 `+N` 计数胶囊。
- **移动端（`variant="compact"`）**：高度 `h-8 rounded-full` 胶囊，内含最多 2 项最紧迫订阅的「图标 + 剩余值」独立语义微段（中间 1px 微隔线分隔）+ `+N` 溢出微标，在 `390×844` 视口下保持顶栏单行 55px 且零水平溢出。

## 3. 展开弹窗视觉方案（`subscription-quota-popover`）

- **精密浮窗容器**：桌面宽度 `372px`（窄视口自动 `min(372, vw - 20)`），毛玻璃浮层表面 + 层次阴影 + 顶部高光边，点击外部或按 `Escape` 立即关闭并将焦点归还触发器。
- **四层信息架构**：
  1. **Header**：状态徽章图标底座 + 标题/状态胶囊 + 启用数与最紧瓶颈副标题 + 刷新/关闭按钮。
  2. **Telemetry 概览带（3 列）**：最紧剩余（语义高亮）、今日调用（含活跃运行绿点）、今日消耗。
  3. **剩余优先订阅明细卡**：按最紧迫优先排序，每张卡含左侧 2.5px 柔和状态导轨、30×30 品牌图标底座、右上醒目大号剩余主值（`剩 8%` / `剩 $13.50` / `未知`）、7px 质感渐变剩余容量条（支持多窗口内嵌分组面板及重置倒计时胶囊），以及底部今日用量与数据源/重置周期元信息行。
  4. **Footer**：沉底条承载更新时间与跳转 5 分类设置中心「账户与安全」的 `额度配置` 按钮。

## 4. 验证与视觉截图归档

- 自动化回归：`npm run build && npm run typecheck && node scripts/check-migrations.mjs && npm test`（72 套件 / 472 用例全绿）与 `npm run verify:ui-real`（0 控制台报错、14 枚 256×256 StudioIcon 全通过）。
- 实机多主题多视口截图已归档至 `/Volumes/FData/GameStudio/artifacts/`：
  - `quota-redesign-desktop-collapsed-light.png`
  - `quota-redesign-desktop-popover-light.png`
  - `quota-redesign-desktop-popover-dark.png`
  - `quota-redesign-palette-slate-dark.png`
  - `quota-redesign-palette-amber-light.png`
  - `quota-redesign-mobile-collapsed-light.png`
  - `quota-redesign-mobile-popover-light.png`
  - `quota-redesign-mobile-popover-dark.png`
