---
status: canonical
version: 1.0
---

# GameStudio 全站小图标体系升级报告（v1）

> 工单：`tkt-75d5ed4d` · 角色：Icon System Engineer  
> 适用端：Web 工作台、Tauri 桌面端（`GameStudio.app`）及 Capacitor 移动端（`apps/mobile` 直接封装 `apps/web/dist` 产物，随全站同步生效）。

---

## 1. 选型决策说明（候选图标库对比）

制作人核心诉求：**精致、简约、统一，且「一看就知道是什么」（高辨识度）**；解决原 `lucide-react` 默认 2px 线条在 12–14px 小尺寸下略显普通、粗重的问题。

### 1.1 主流开源图标库多维评估

| 维度 | Lucide (`lucide-react` 1.88，现状) | **Phosphor (`@phosphor-icons/react` 2.1.10，入选)** | Tabler (`@tabler/icons-react` 3.56.0) | Heroicons (`@heroicons/react` 2.2.0) | Remix Icon (`@remixicon/react` 4.9.0) | Iconoir (`iconoir-react` 7.12.2) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **光学网格与线条粗细** | 24px 网格固定 2px 描边；缩至 12–14px（占全站 78%）偏粗笨 | **256×256 光学栅格**；`regular` 等效 1.5px 精细线条，12–16px 清晰利落；内置 **6 字重**（`thin/light/regular/bold/fill/duotone`） | 24px 网格默认 2px（可调 1.5–1.75px），视觉 DNA 与 Lucide/Feather 近似，差异度有限 | 24px 1.5px + 16px micro 工艺好 | 24px 实心烘焙路径，无法平滑调节线宽，偏硬朗工业风 | 24px 1.5px 线条，风格较轻但部分图标剪影不够直观 |
| **圆角与端点风格** | 圆端/圆角，略显常规模板化 | **克制几何-人文混合圆端**，与 Codex/Linear 极简工作台气质高度契合 | 圆端/圆角，偏工具栏密集风 | 柔和圆角 | 偏锐利折角 | 极简细圆端 |
| **语义覆盖度（对标 100 项）** | 100/100（部分语义如 `ListTree`/`Network` 偏通用） | **88/100 直接高辨识覆盖 + 12 项 256px 同规格自研补绘** | ~96/100 | 仅 ~316 枚，缺 `Kanban/Gamepad/Bot/GitBranch/Panel*/Sliders` 等 35+ 项，淘汰 | ~90/100 | ~82/100 |
| **许可证** | ISC | **MIT** | MIT | MIT | Remix Icon License 1.0（非标准 MIT） | MIT |
| **React 19 与树摇 / 体积** | 支持；已全量移除 | **原生兼容 React 19**；采用 `@phosphor-icons/react/dist/ssr/*` 单文件直引，彻底规避 barrel 解析开销，仅打包实际注册的 88 枚图标 | 原生兼容，单文件树摇良好 | 兼容，包体小但覆盖率不足 | 兼容 | 兼容 |

### 1.2 最终方案与设计亮点

1. **核心图标库**：选用 **`@phosphor-icons/react`（v2.1.10，MIT）**，全部通过 `@phosphor-icons/react/dist/ssr/<Glyph>` 单图标路径引入（零 React Context 负担、零全量 barrel 解析开销，Vite 生产构建 2.39s）。
2. **12 枚同规格 256×256 自研补绘图标**（`apps/web/src/components/icons/custom-icons.tsx`）：严格沿用 Phosphor `viewBox="0 0 256 256"`、`strokeWidth=16`（`regular`）/ `duotone` 0.18 透明度填色层、圆端圆角规范，补齐 GameStudio 核心高频与领域专属语义：
   - `panel-left-close` / `panel-left-open` / `panel-right-close` / `panel-right-open`：带侧栏浅色底衬与方向箭头的四态面板折叠/展开图标，左右、开合一眼区分。
   - `chat-outline`：左侧垂直锚点轨道 + 缩进大纲条目，直接映射 `ChatOutlineNav` 结构，取代原晦涩的 `ListTree`。
   - `loader`：双层 18% 精细轨道环 + 240° 圆头加载弧，配合 `.gs-icon-spin` 兼容系统与站内减弱动效。
   - `folder-kanban` / `folder-git` / `folder-sync` / `search-check` / `archive-restore` / `bookmark-plus`。
3. **统一封装组件 `<StudioIcon />`**（`apps/web/src/components/icons/`）：
   - **尺寸规范（对齐 4/8px 栅格 + 14px 中文行内光学阶梯）**：`xs=12px`、`sm=14px`、`md=16px`、`lg=20px`、`xl=24px`、`2xl=32px`（彻底收拢改造前 11 种零散 `h-2.5`..`h-12` 写法）。
   - **光学字重策略**：`<24px` 默认 `regular` 保证小字号清晰锐利；`>=24px` 空态/徽标自动升级 `duotone` 增加层次；激活导航项/设置分类/面板折叠按钮显式使用 `duotone`，主发送按钮使用 `fill` 强化反馈。
   - **着色与无障碍**：100% `currentColor` + `--gs-icon-*` 语义令牌（禁止 SVG 内硬编码颜色）；默认 `aria-hidden="true"`，传入 `label` 时自动输出 `role="img" aria-label={label}`。

---

## 2. 全站图标使用面统计清单（改造前后对照）

### 2.1 盘点总览

- **涉及组件文件**：`apps/web/src/components/` 共 **30 个文件**（已 100% 迁移至 `<StudioIcon />`，`lucide-react` 依赖已从 `apps/web/package.json` 彻底移除）。
- **引用规模**：改造前共 **100 种唯一 Lucide 图标**、**423 处 JSX 实例** + **17 处配置数组组件引用**（合计 440 处）。
- **非 UI 图标 SVG 核对**：全站仅保留 2 处数据可视化画布 `<svg>`（`DagGraph.tsx` 任务 DAG 依赖图、`ExecutionTraceNetworkView.tsx` 协作网络画布），不属小图标范畴；`apps/web/public/icon.svg` 为 PWA 应用图标。
- **移动端（`apps/mobile`）核对**：Capacitor 外壳直接加载 `apps/web/dist` 构建产物，无独立 React 组件层，全站替换后桌面端 / Web 端 / 移动端三端自动一致。

### 2.2 高频与重点语义映射微调清单

| 改造后语义名 (`StudioIconName`) | 原 Lucide 来源 | 新来源 | 典型位置 | 语义核对与微调说明 |
| :--- | :--- | :--- | :--- | :--- |
| `refresh` | `RefreshCw` | Phosphor `ArrowsClockwise` | 左栏/检查栏/看板/设置/额度弹框（10 文件 17 处） | 双圆弧对称箭头，12–14px 更轻盈精致 |
| `chat-outline` | `ListTree` | **Custom `ChatOutlineIcon`** | `ChatOutlineNav.tsx`、`ProjectDispatcherChatView.tsx` | 替换文件树风格，改为锚点轨道+阶梯条目，一眼识别「会话大纲」 |
| `panel-left-close` / `panel-left-open` | `PanelLeftClose` / `PanelLeftOpen` | **Custom 256px** | `AppShell.tsx` 顶部导航 | `duotone` 标示左栏区域 + 明确收起/展开方向箭头 |
| `panel-right-close` / `panel-right-open` | `PanelRightClose` / `PanelRightOpen` | **Custom 256px** | `AppShell.tsx` 顶部导航 | `duotone` 标示右侧停靠检查栏 + 明确收起/展开方向箭头 |
| `send` | `Send` | Phosphor `PaperPlaneTilt` | 对话框/决策卡片/检查栏/讨论室（6 文件） | 主发送按钮配 `fill` 字重，在双主题主按钮上对比度极佳 |
| `loader` | `Loader2` | **Custom `LoaderArcIcon`** | 全站加载态（13 文件 30 处） | 双层精细圆环替代粗单弧，旋转切至 `.gs-icon-spin` 遵守减弱动效 |
| `chevron-right` / `chevron-down` / `chevron-left` / `chevrons-up-down` | `Chevron*` / `ChevronsUpDown` | Phosphor `Caret*` / `CaretUpDown` | 左侧项目折叠树、看板分组、大纲轨道、账户触发器 | 更收束的几何折角，与中文标题高度协调 |
| `book-open` | `BookOpen` | Phosphor `BookOpenText` | 左栏 Wiki 入口、检查栏、知识库（4 文件） | 书页内带文本线条，较空白书页更能直觉表达「Wiki/文档」 |
| `network` | `Network` | Phosphor `Graph` | 会话卡片、右侧检查栏协作 Tab、协作网视图 | 节点拓扑网替代旧式集线器图，精准表达多 Agent 协作关系 |
| `bot` / `sparkles` | `Bot` / `Sparkles` | Phosphor `Robot` / `Sparkle` | 总控对话、设置中心、创作工作台（12 文件） | 线条更克制现代，配合 `duotone` 提升空态与激活态质感 |
| `kanban` / `folder-kanban` | `Kanban` / `FolderKanban` | Phosphor `Kanban` / **Custom** | 左栏项目树、研发看板、检查栏 | 列卡片比例统一，与任务看板视图视觉呼应 |
| `archive` / `archive-restore` | `Archive` / `ArchiveRestore` | Phosphor `Archive` / **Custom** | `ProjectTaskKanbanBoard.tsx` 归档抽屉 | 归档与恢复成对补绘，方向语义清晰 |
| `retry` / `undo` / `history` / `clock` | `RotateCcw` / `Undo2` / `History` / `Clock` | `ArrowCounterClockwise` / `ArrowUUpLeft` / `ClockCounterClockwise` / `Clock` | 看板/决策卡片/状态卡/知识库 | 明确区分「重试重置」「撤销」「历史记录」「计时超时」四组易混语义 |
| `alert-triangle` / `alert-circle` / `stop-alert` / `shield-alert` / `shield-check` | `AlertTriangle` / `AlertCircle` / `OctagonX` / `ShieldAlert` / `ShieldCheck` | `Warning` / `WarningCircle` / `WarningOctagon` / `ShieldWarning` / `ShieldCheck` | 决策卡片、额度弹框、账户安全、门禁状态 | 统一 Phosphor 告警几何语言，与 `--gs-warning`/`--gs-danger`/`--gs-success` 联动 |

> 完整 100 项映射表以代码单一真源 [`apps/web/src/components/icons/icon-registry.ts`](../../apps/web/src/components/icons/icon-registry.ts) 为准，并由 `apps/web/tests/icon-system.test.tsx` 自动化校验 100% 有效渲染与零硬编码颜色。

### 2.3 按模块/文件分布清单（30 个组件文件）

| 区域 | 组件文件 | 覆盖语义范围 |
| :--- | :--- | :--- |
| **导航框架与页脚** | `AppShell.tsx`、`MobileProjectSheet.tsx`、`SubscriptionQuotaEntry.tsx`、`AccountSecurityModal.tsx` | 三栏折展、项目折叠树、订阅额度弹框、账户菜单与安全弹窗 |
| **总控会话与大纲** | `ProjectDispatcherChatView.tsx`、`ChatOutlineNav.tsx`、`TurnExecutionStatusCard.tsx`、`DecisionCardReplyControls.tsx`、`MarkdownContent.tsx` | 发送、会话大纲、回到底部/历史翻页、状态回执、决策回复、代码块复制 |
| **右侧停靠检查栏** | `ExecutionInspectorDrawer.tsx`、`ExecutionTraceNetworkView.tsx`、`ArtifactPreview.tsx`、`TaskInspectorDrawer.tsx`、`TaskChatPanel.tsx` | 5 视图 Tab（协作/执行/报告/能力/预览）、终端、停止、外部打开、全屏下载 |
| **任务看板与 Wiki** | `ProjectTaskKanbanBoard.tsx`、`BoardView.tsx`、`ProjectKnowledgeBaseView.tsx` | 搜索筛选、归档/恢复、撤销提示、三账本图标、文档类型图标 |
| **5 分类设置中心与登录** | `StudioSettingsView.tsx`、`LoginView.tsx`、`CreateProjectModal.tsx` | 5 分类导航、明暗切换、调色板、中继与移动端、本地目录探测 |
| **专业工程视图** | `DashboardView.tsx`、`GameCreatorStudioView.tsx`、`DiscussionsView.tsx`、`CapabilitiesView.tsx`、`WorkflowsView.tsx`、`NodesAndGovernanceView.tsx`、`UsersRbacView.tsx`、`InboxView.tsx`、`QuickTriageView.tsx`、`ChatsView.tsx` | 大厅、创作工作台、讨论室、能力包同步、工作流、治理与 RBAC、待办拍板 |

---

## 3. 双主题 × 6 套调色板视觉与一致性自查记录

### 3.1 实机几何与渲染检查（Playwright `1360×860`）

- **控制台健康**：`0 console errors`、`0 warnings`。
- **三栏硬约束验证**：左侧项目树 `252px` + 中间主画布 `688px` + 右侧停靠检查栏 `420px`（`mainRight === drawerLeft === 940px`，零遮挡、零水平溢出 `horizontalOverflow === 0`）。
- **页脚与设置中心**：左下角仅保留头像菜单触发器与已锁定例外的订阅额度指示器；设置中心 5 分类（常规与外观 / 总控与 Agent / 效能与自进化 / 多端与远程 / 账户与安全）布局完整。
- **DOM 图标一致性**：渲染图标 100% 携带 `viewBox="0 0 256 256"` 与 `data-studio-icon`，尺寸全部收敛至 `{12, 14, 16, 20, 24, 32}`，`legacyLucide === 0`。
- **交互态与减弱动效**：
  - `.gs-icon-btn` 的 hover 微放大（`scale(1.06)`）与 active 按压（`scale(0.96)`）自动排除 `.gs-icon-spin`，避免与旋转图标冲突；`:focus-visible` 复用 `--gs-ring` 清晰聚焦环。
  - 在 `@media (prefers-reduced-motion: reduce)` 与 `html[data-reduced-motion="true"]` 下实测 `.gs-icon-spin` 的 `animationName` 由 `gsIconSpin` 降级为 `none`。

### 3.2 双主题 × 6 套调色板实时计算对比度矩阵（相对 `--gs-surface`）

| 调色板 / 主题 | `--gs-icon-primary` | `--gs-icon-secondary` | `--gs-icon-muted` | `--gs-icon-success` | `--gs-icon-warning` | `--gs-icon-danger` | 结论 |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `neutral / light` | **17.93:1** | **10.37:1** | **5.74:1** | 5.48:1 | 5.02:1 | 6.29:1 | WCAG AA/AAA 通过 |
| `neutral / dark` | **14.43:1** | **8.59:1** | **4.94:1** | 8.86:1 | 10.21:1 | 6.33:1 | WCAG AA/AAA 通过 |
| `warm / light` | **17.21:1** | **10.11:1** | **5.56:1** | 5.40:1 | 4.94:1 | 6.19:1 | WCAG AA/AAA 通过 |
| `warm / dark` | **14.01:1** | **8.86:1** | **4.83:1** | 8.72:1 | 10.04:1 | 6.23:1 | WCAG AA/AAA 通过 |
| `obsidian / light` | **19.80:1** | **12.63:1** | **6.48:1** | 5.48:1 | 5.02:1 | 6.29:1 | WCAG AA/AAA 通过 |
| `obsidian / dark` | **17.18:1** | **10.30:1** | **5.43:1** | 9.74:1 | 11.22:1 | 6.96:1 | WCAG AA/AAA 通过 |
| `slate / light` | **17.85:1** | **10.35:1** | **5.43:1** | 5.48:1 | 5.02:1 | 6.29:1 | WCAG AA/AAA 通过 |
| `slate / dark` | **14.85:1** | **9.46:1** | **5.58:1** | 8.67:1 | 9.98:1 | 6.19:1 | WCAG AA/AAA 通过 |
| `sage / light` | **16.18:1** | **9.08:1** | **5.47:1** | 5.48:1 | 5.02:1 | 6.29:1 | WCAG AA/AAA 通过 |
| `sage / dark` | **14.66:1** | **9.54:1** | **5.67:1** | 8.71:1 | 10.03:1 | 6.22:1 | WCAG AA/AAA 通过 |
| `amber / light` | **17.12:1** | **10.17:1** | **5.85:1** | 5.44:1 | 4.98:1 | 6.23:1 | WCAG AA/AAA 通过 |
| `amber / dark` | **14.57:1** | **9.55:1** | **4.91:1** | 8.82:1 | 10.16:1 | 6.30:1 | WCAG AA/AAA 通过 |

### 3.3 视觉验收截图留证（`artifacts/icon-system-qa/`）

- `artifacts/icon-system-qa/01-workbench-neutral-light.png`（三栏工作台 + 停靠检查栏）
- `artifacts/icon-system-qa/02-workbench-neutral-dark.png`（深色模式三栏 + 订阅额度弹框）
- `artifacts/icon-system-qa/03-kanban-warm-light.png`（暖岩灰浅色任务看板）
- `artifacts/icon-system-qa/04-settings-slate-dark.png`（静谧蓝灰深色 5 分类设置中心）
