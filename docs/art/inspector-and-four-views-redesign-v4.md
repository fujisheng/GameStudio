---
status: canonical
version: 1.0
---

# 右侧检查栏排序修复、能力/预览迁入项目树与四视图视觉重设计（v4）

## 1. 信息架构与导航重构

1. **左侧项目导航树（固定 `lg:w-[252px]`）**：
   - 保持 Codex 极简三栏桌面流与纯净主对话画布（会话上方零冗余 Tab），左下角仅保留极简头像触发器及制作人拍板例外的订阅额度范围指示器。
   - 在每个展开的项目树下，将「**能力**」（`project-view-tab-skills`）与「**预览**」（`project-view-tab-preview`）迁入为与「总控对话」「任务看板」「Wiki」并列的同级项目节点。
2. **右侧停靠检查栏（`ExecutionInspectorDrawer.tsx`）**：
   - 保持文档流内非遮挡并排停靠（默认 `420px`，范围 `340..680px`）、单次点击折叠彻底关闭、头部无冗余关闭按钮。
   - 聚焦执行检查核心视角，分段页签由 5 栏收敛为 3 栏：**报告（`report`） / 协作（`trace`） / 执行（`workers`）**。
3. **成果验收卡联动（`ProjectDispatcherChatView.tsx`）**：
   - 「查看执行结果」直达右侧检查栏「报告」视图，并自动定位该批次/项目最新执行任务；
   - 「协作轨迹」直达右侧检查栏「协作」视图；
   - 「打开试玩预览」直达左侧项目树同级「预览」全画布工作台。

## 2. 最新到最旧（Descending）时间序统一

新增纯函数排序与默认定位模块 `apps/web/src/lib/inspector-ordering.ts`：
- `sortJobsNewestFirst`：确保「报告」顶部任务切换条与「执行」Worker 队列严格按最新在前、从上往下排布。
- `resolvePreferredJobId`：按 `显式 jobId > 当前批次最新任务 > 全项目最新任务` 确定默认展示项，根治服务端 `created_at ASC` 导致默认置顶最旧任务的问题。
- `sortTraceStepsNewestFirst` / `sortTraceWorkerNodesNewestFirst` / `sortTraceBatchesNewestFirst`：确保「协作」执行步骤时间线、参与执行体及批次下拉框均严格最新在前，且 `execution-trace-service.ts` 批次标题亦以最新任务为首。

## 3. 四视图视觉与质感重设计

全面基于 `apps/web/src/index.css` 中的 `--gs-*` 令牌与 `color-mix()` 扩展表面层次，彻底清除组件内硬编码十六进制与高饱和 Tailwind 色彩，在 Light/Dark 双主题及 6 套调色板（`neutral / warm / obsidian / slate / sage / amber`）下均保持高对比度与克制质感：
- **报告（`ExecutionInspectorDrawer.tsx`）**：新增最新优先水平切换胶囊带（带渐隐滚动提示与 `最新` 标识）、语义导轨头卡 + `1.7fr : 1fr` 元数据网格、高优先级「执行结论与结果汇报」纸面卡（含一键复制）、确定性门禁通过率清单、内联文档阅读器与视觉产出画廊。
- **协作（`ExecutionTraceNetworkView.tsx`）**：将「执行轨迹（最新在前）」提至首屏优先区并重构为带竖向渐变时间轴导轨与状态节点的清晰流；协作关系网采用点阵舞台画布、语义 CSS 变量连线与带左侧状态导轨的精致节点卡片；修复批次下拉框箭头遮挡裁切。
- **能力（`ProjectCapabilitiesView.tsx` & `CapabilitiesView.tsx`）**：重构为全画布双栏 Master-Detail 能力工坊，左栏呈现项目专属与全局共享能力包列表，右栏为沉浸式规范正文与属性/检查清单/交付物阅读器，并提供清晰的作用域/分类分隔筛选条。
- **预览（`ProjectPreviewView.tsx`）**：重构为全画布实时试玩工作台，配备自适应 / 桌面 16:9 / 平板 / 手机视口切换、安全沙箱画布（`sandbox="allow-scripts"`）、未构建态优雅空态兜底、原生引擎工程引导卡、底部 QA 验收截图画廊及全屏 Lightbox 检视器。

## 4. 验收截图归档（`/Volumes/FData/GameStudio/artifacts/`）

- `tkt-32fb3778-01-report-light.png` / `tkt-32fb3778-02-report-dark.png`
- `tkt-32fb3778-03-trace-light.png` / `tkt-32fb3778-04-trace-dark.png`
- `tkt-32fb3778-05-capabilities-light.png` / `tkt-32fb3778-06-capabilities-dark.png`
- `tkt-32fb3778-07-preview-light.png` / `tkt-32fb3778-08-preview-dark.png`
- `tkt-32fb3778-09-palette-slate-dark.png` / `tkt-32fb3778-10-palette-warm-light.png`
