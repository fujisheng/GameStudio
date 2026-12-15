---
status: canonical
version: 2.0
---

# Wiki 二次返工技术与视觉交付报告（筛选持久化修复 + 对标质感重做）

本报告记录工单 `tkt-8b3c6b04` 对 GameStudio Wiki 视图的根因排查、TDD 修复实现、对标产品设计系统重做、文件边界说明与全链路实测结果。

## 1. 筛选状态丢失 Bug 根因与修复方案

### 1.1 根因定位
1. **点击文档触发 Store 反向重置（制作人实测直接根因）**：`ProjectKnowledgeBaseView.tsx` 点击列表行调用 `handleSelectDoc(docPath)` -> `setSelectedKnowledgePath(docPath)` -> 真实 `StudioProvider` 更新 `selectedKnowledgePath` -> 触发 `useEffect([selectedKnowledgePath])`，该 Effect 直接执行 `setFilters(prev => ({ ...prev, category: "all", source: "all", kind: "all", query: "" }))`，导致任何标签筛选在点击文档瞬间跳回「全部」。既有测试因 mock 静态返回 `selectedKnowledgePath: null` 未能暴露该问题。
2. **快捷入口与新建文档误清筛选**：核心三账本快捷按钮、历史文档「查看现行文档」跳转（`handleSelectDoc(..., true)`）及新建文档流程均主动清空筛选，且旧版自动选中 Effect 在 `!filteredItems.some(...)` 时会强行覆写 `activePath`。
3. **仅存组件本地状态导致切走/刷新丢失**：`ProjectKnowledgeBaseView` 在切换至总控对话、任务看板或其他导航时卸载，原 `useState(DEFAULT_WIKI_FILTERS)` 未做按项目持久化。

### 1.2 系统性修复
- **按项目隔离的持久化层（`apps/web/src/lib/wiki-filters.ts`）**：
  - 新增 `normalizeWikiFilterState`、`areWikiFiltersEqual`、`readPersistedWikiFilters`、`writePersistedWikiFilters`、`readPersistedWikiActivePath`、`writePersistedWikiActivePath` 与 `buildActiveWikiFilterChips`。
  - 以 `gamestudio_wiki_filters_v1` / `gamestudio_wiki_active_path_v1` 按 `projectId` 隔离存储于 `localStorage`（受限环境自动回退内存 Map），并支持显式 URL 深链参数（`?wiki_project=...&wiki_cat=...`）读取恢复，同时不污染非 Wiki 页面地址栏。
- **选择与筛选解耦（`apps/web/src/components/ProjectKnowledgeBaseView.tsx`）**：
  - `handleSelectDoc`、`useEffect([selectedKnowledgePath])`、数据刷新（手动刷新 / `dispatchVersion` 变更 / 刷新账本 / 生命周期状态切换）及新建文档均**严禁修改筛选状态**。
  - 引入 `pendingFilterAutoPickRef` 区分「用户主动修改筛选」与「点选文档/外部跳转」：点击核心三账本或「查看现行文档」跳转至当前筛选外文档时直接展示正文并附带轻提示徽章 `当前筛选外文档`，筛选条件完整保持；仅用户显式点击「全部」、移除单个已激活筛选 Chip 或点击「清空筛选」时才重置。

## 2. 设计质感对标重做

### 2.1 参考产品与借鉴点
- **Notion 数据库视图**：3×2 分段领域筛选轨道（`.gs-wiki-category-tray` + `.gs-wiki-category-tab`）配合内嵌等宽计数徽标（`.gs-wiki-count-badge`），选中态高对比抬升；新增已激活筛选 Chip 摘要栏（`wiki-active-filters-bar`），支持单项移除与一键清空，使筛选持久状态一目了然。
- **Linear 列表页**：文档行重构为两行克制布局（行 1 图标 + 宽裕标题 + 非现行语义徽章；行 2 等宽相对路径 + 分类 · 时间/产出岗位），引入 hairline 细分隔线（悬停/选中相邻自动隐去）与 2.5px 左侧选中指示轨。
- **Raycast 命令栏**：搜索框采用独立内嵌壳体（`.gs-wiki-search-shell`）并支持 `/` 快捷键快速聚焦；核心三账本降噪收纳为独立快捷条，与主筛选视觉分层；所有交互过渡克制在 `140ms / 180ms`，完整尊重 `prefers-reduced-motion` 与 `html[data-reduced-motion="true"]`。
- **Stripe Docs 阅读画布**：头部路径面包屑 + 复制路径 + 状态操作分层清晰，`22px` 标题配合语义状态徽章与结构化元信息行；正文采用独立阅读纸面（`.gs-wiki-paper`）与优化的 `.gs-wiki-prose` 排版梯度；加载态采用骨架屏（`wiki-loading-skeleton`），空态清晰区分「暂无文档」与「当前筛选无命中」。

### 2.2 令牌体系与文件边界说明
- **新增 `--gs-wiki-*` 令牌**：全部集中定义于 `apps/web/src/index.css` 末尾 Wiki 专属分区（L1593 起），按 `:root, html[data-theme="light"]` 与 `html[data-theme="dark"]` 成对给出，均通过 `var(--gs-*)` 与 `color-mix()` 派生，自动适配 6 套调色板（`neutral / warm / obsidian / slate / sage / amber`），组件源码零硬编码颜色。
- **文件边界核验**：
  - 仅触碰 `apps/web/src/lib/wiki-filters.ts`、`apps/web/src/components/ProjectKnowledgeBaseView.tsx`、`apps/web/src/index.css`（严格限定 L1593 起 Wiki 专属区块，未改动前置工单 `tkt-b6aa57ef` 间距与 `tkt-4f39ede5` 右栏开合任何代码）与 `apps/web/tests/wiki-experience.test.tsx`。
  - 未修改左栏 `252px` 导航（`AppShell.tsx`）、右栏停靠检查抽屉（`ExecutionInspectorDrawer.tsx`）及服务端 `project-knowledge-service.ts`（macOS `(stat.dev, stat.ino)` 去重与 `/knowledge/raw` 安全头完好无损）。

## 3. 验证与实机自查结果

1. **TDD 与自动化测试**：
   - `apps/web/tests/wiki-experience.test.tsx`：先编写 4 组复现失败测试（确认 Red），修复后扩展至 13 项全绿（覆盖制作人复现步骤、多维组合筛选、刷新/切走/重挂载/跨项目隔离、单项 Chip 移除、筛选外跳转徽章与双主题令牌校验）。
   - `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run build`：通过。
   - `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck`（`.gamestudio/gate.json` 门禁）：通过。
   - `@gamestudio/web` 全部 10 个测试文件 / 89 项测试全绿；`apps/server/tests/wiki-knowledge.test.ts` 3/3 全绿；全仓 `npm test` 40/41 套件（273/274 测试）通过（唯一未通过项为与本次改动无关的既有 `apps/server/tests/relay-tunnel-e2e.test.ts` `afterEach` 10s 钩子超时）。
2. **Playwright 真实浏览器（1360×860）交互与视觉自查**：
   - 制作人复现链路（选「策划」→ 连续点击下方多篇文档）：筛选状态与列表计数全程保持。
   - 多维组合筛选（技术 + 仅看现行 + 项目文档 + Markdown + 标题 A-Z + 搜索）→ 点文档 → 点核心账本「硬约束」（显示「当前筛选外文档」徽章且不丢筛选）→ 切至总控对话/任务看板再切回 Wiki → 整页刷新：全部筛选条件 100% 保持；仅点击「清空筛选」后恢复全部 27 篇文档。
   - 图片资产 `/knowledge/raw` 加载正常（`complete === true && naturalWidth > 0`），Console `0` errors。
   - 三栏几何实测：左栏 `252px`，打开右侧停靠检查栏后 Wiki 右边界 `940px` 与右栏左边界 `940px` 无重叠。
   - Light / Dark × 6 套调色板共 12 组组合全部 `overflowX: false` 且对比度清晰；留证截图输出至 `artifacts/wiki-rework-{light-neutral,dark-neutral,dark-slate,light-warm}.png`。
