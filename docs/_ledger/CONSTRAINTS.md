# GameStudio · 不可压缩硬约束与关键决策账本

> 本文件由 GameStudio 长周期记忆系统维护，总控与所有 Worker 动工前必读，**永远置顶注入且不参与摘要压缩**。

## 已锁定的规则与约束

### 1. UI 布局与交互硬约束（v8.0 · 7 域 `3+1` 空间架构 + Style Unification v4）
> 说明：旧 v4.0 五件套外壳、v5.0/v6.x 两栏宽侧栏（`V1Sidebar 246px`）、以及 v7.0 6 域合并「工作」/ 底部 `v1-nav-all-projects` / `kanban-column-needs_you` / `ProjectNeedsYouStrip` / 外露多芯片筛选墙均已 `superseded`，以现行 [docs/art/ui-design-system.md](../art/ui-design-system.md)（v8.0）为准。

- **桌面端全出血 `3+1` 外壳几何（`1440×900` 基准，三阶 OKLCH 表面 `--app-shell` → `--sidebar` → `--page-canvas` + `0.5px` Retina 细线）**：
  - **Col 1 纯图标域导航轨**（`col1-rail`）：默认 **`52px`**，支持一键切换 **`180px`** 紧凑文字轨（`⌘⇧\` / `Ctrl+Shift+\`），永不隐藏；**确定性自动折叠**：`col4Open && vw <= 1680` 时自动 `180 → 52px`（保留 `col1UserPrefExpanded`，关 Col 4 后自动恢复）；`1280×800` 下垂直预算 `684px < 800px`（**零垂直滚动**）；macOS 顶内收 `36px`（`mac-traffic-light-inset`），Win/Linux 位于 `32px` 拖拽条下方；激活态仅 `--sidebar-accent` 柔底，**进入设置态全程驻留不消失**。
  - **Col 2 统一上下文主列表**（`col2-list`）：默认 **`260px`**（拖拽 **`220..320px`**），一键折叠至 **`0px`**（`[◧]` / `⌘B` / `Ctrl+B`，Col 3 左端亮 `[◧]` 唤回钮）；8 大域共用 4 槽模板（`44px` 标题头 + `32px` `/` 内凹搜索 + `28px` 无框筛排栏 + 分组列表，激活项仅 `--surface-selected` 柔底 + 字重 `600`）。
  - **Col 3 主工作 / 详情画布**（`col3-canvas` / `.gs-main-canvas`）：`flex-1`，舒适下限 **`520px`**（绝对兜底 `340px`）；`1440×900` 默认（Col 4 关）为 **`1128px / 78.3%`**（达标 `≥1120px` 与 `≥78%`），`3+1` 全开 **`728px`**（Col 4 `400px`），Col 2 折叠宽看板/预览态 **`948px` + `440px`**（极宽无右栏 `1388px / 96.4%`）；全站主画布与 6 老工具页统一显式 **`h-[48px]`** `PageHeader`（禁用 `h-12`），最右常驻 **`[🌐][▶][+][◫]`** 4 枚无框工具簇。
  - **Col 4 按需右侧停靠栏**（`col4-dock` / `RightDockHost`）：**冷启动默认关闭（`0px`）**，按需打开 **`400px`**（**`320..680px`**，Windows 无框安全内收态下限 **`340px`**，`≤1280px` 默认 `360px`），并排占流停靠，统一 `48px` 外壳头（`[↗][↺][⋯][×]`），完整保留 **20 类内置 Pane**（含 `knowledge_doc`，**`project_overview` 更名为 `运行中控台`**）；移动端 `<1024px` 委托单一 `MobileHyperlinkSheet`。
  - **动态 Windows `138px` 无框安全区路由**：非 macOS Electron（`data-desktop-shell="electron"` 且非 `darwin`）启用 `--gs-nonmac-electron-inset-r: 138px`；`data-col4-open="false"` → 仅 Col 3 顶栏预留 `138px` 右内收；`data-col4-open="true"` → Col 3 额外内收清零为 `0px`，安全区动态迁至 Col 4 顶栏（`minWidth ≥ 340px`）；空白拖拽区 `drag`、全部交互控件 `no-drag`。
  - 严禁在桌面端复现旧五件套选择器（`project-rail`、`right-dock-utility-rail`、`bottom-status-bar`、`titlebar`、`workspace-mode-switcher`）。
- **Col 1 精确清点、6 处假嵌套侧栏清零与固定工具簇 `[🌐][▶][+][◫]`（v8.0）**：
  - **Col 1 精确清点（R1/R2 极简精修）**：**Zone A（3）** 左上项目切换器（**置顶 `全部项目` 单一作用域开关，基于统一 `WorkspaceScope` 在全部 7 域［桌面 + 移动］原地交互保持 `data-scope="all"` 不跳单项目，仅左上切换器显式选项目才退出全局态；角标列对齐；严禁底部 `v1-nav-all-projects`**）+ 顶部展开/收起图标轨钮（`rail-expand-toggle`，`⌘⇧\` / `Ctrl+Shift+\`）+ 全局搜索（`⌘K`）；**Zone B（严格 7 核心项目域，`1280×800` 零垂直滚动）** `收件箱`（**全站唯一数字角标 `v1-nav-inbox-badge`**，实时同步未读数）· `会话`（`6px` `--brand` 点）· **`任务`** · **`看板`** · `文档` · `团队与治理`（`6px` `--warning` 提案点）· `游戏预览`（`6px` `--success` 点，严格 `C1` 零双高亮）；**Zone C（底部仅 1 项）** 单一干净 Owner 头像触发器（`account-menu-trigger`，弹 Codex 风格 `account-menu-popover`，**`data-popover-placement="top-start"` 紧贴触发器正上方左对齐弹出、`8px` 间距、视口夹紧 `maxHeight`、零遮挡**，承载设置 `⌘,` / `Ctrl+,`、额度、主题、安全、维护与登出）；**严禁复现旧底部 `rail-tool-browser` / `rail-tool-trace` / `v1-footer-notifications-btn` / `v1-footer-settings-btn`**。
  - **消除全部 6 处假嵌套内层侧栏 + v8 / R1 关键契约**：① **Inbox Zero `收件箱`**（**彻底移除 `推进中/working` 与 `稍后/waiting` 分组及空分类头**，标为已读立即移出 + `2.5s` 撤销 + `已读历史`；Col 3 原地完整渲染交付报告 `InboxInlineReportPane` 与决策上下文 `InboxInlineDecisionPane`；零内部重复项目筛选）；② **Orca `会话` 树（R1 精修）**（**移除成员分类分组头**，桌面与移动统一 **`40×40px` 大头像** + 左下中性机器人角标 + 右下运行环，展开箭头位于最右［桌面静息 `opacity: 0` 悬停显现，移动低饱和常显］；4 场景统一 `<UnifiedChatComposer />` 单 `[+]` 触发钮 + 右缘 `16px` `ChatTurnMinimapOutline`）；③ **独立 `任务`（IssueStudio 主从详情）**（Col 2 隐藏所有 0 条空分类并渲染极简 `col2-work-empty`；支持父子任务嵌套 + 4 轻页签 + 内联 stepper + 右缘 `16px` `TaskDocMinimapOutline`）；④ **独立全宽 `看板`（R1 精修）**（自动收起 Col 2，**严禁 `kanban-column-needs_you`、`ProjectNeedsYouStrip` 及已完成折叠条 `kanban-done-collapse-toggle` / `kanban-done-folded-summary`**；0 条已完成隐藏整列 3 等分、有则前 5 项 + 无框展开更多；列表/甘特/依赖全出血融合）；⑤ **纯化 `文档`（R1 精修）**（单搜索筛选 + 页头排序图标，**全部分组含 `核心三账本` 默认折叠**［仅展开激活文档分组］，隐藏 0 文档空桶，**零任务报告**；全站**严禁外露多芯片筛选墙**）；⑥ **极简 `游戏预览` Col 2（R1 精修）**（**仅留 `验收截图` 与 `构建报告`** 及极简空态，运行与视口控制归口 Col 3 舞台顶栏）。
- **严格 `3+1` 超链接契约（`C1–C8`）与平台快捷键**：
  - `C1` Col 1 仅切 Col 2/3 无双高亮；`C2` 切项目派发 **`reconcile_project_scope`**；`C3` Col 2 操作不扰 Col 4；`C4` 交叉引用/相对 `.md`/外链一律开 Col 4（`knowledge_doc`、`createTab()`）；`C5` `Right → Right` 压栈、仅 `↗ 在主区打开` 提升单实体并仅关该单 Tab；`C6` reducer 强制 **`resolveCanonicalSingletonKey`**；`C7` 统一 `Esc` LIFO 退栈；`C8` 移动端 1:1 映射 **`MobileHyperlinkSheet`** LIFO 栈（`2/2 → 1/1 → closed`）。
  - 平台感知快捷键（`lib/platform-shortcuts.ts`）：Windows / Linux 显示 `Ctrl+...` 与 `Alt+←`，严禁硬编码 `⌘`。
- **L1–L4 控件语法、58 处图标优先替换方向与 6 条反神秘肉护栏**：
  - L1 无框纯图标（`28×28`/`24×24`，`border: 0` + Tooltip + `aria-label`）；L2 无重框筛选触发器；L3 无框下划线/柔底 Tab；L4 短词主 CTA（`≤4` 汉字，每屏 `≤1` 枚）。顶栏按钮高度 `⊆ {24, 28, 32, 48}` 且中心 Y 极差 `≤4px`。
  - 沿 58 处图标优先替换方向收敛冗余文字控件，并严守 **6 条反神秘肉护栏**：① 不可逆/破坏性操作必带图标+红色动词文案；② 业务决策/拍板必保留清晰动词；③ Col 2 主列表项与分组标题保留可读文本；④ 动态实体与关键状态值（模型/数字/无框 `P0..P3`）保留文本；⑤ 弹窗主提交与空态首屏按钮保留 `≤4` 汉字动词；⑥ 每个纯图标控件必具 `aria-label`、`StudioTooltip`（含平台快捷键）、1:1 唯一语义映射与桌面 `≥28×28` / 移动 `≥44×44` 热区。
- **移动端布局（`390×844` 基准）**：
  - 顶栏 **`44px`** `MobileProjectHeader`（`[徽标 当前项目名 ▾]` Bottom-Sheet 项目切换器 + `[🔍]`［`comm` 列表页隐藏重复放大镜］+ `[+]` + `[◧N]`）；底栏 **`MobileTabBar`** 5 等分（`≥44px` 零溢出）：**`收件箱`（唯一数字角标）/ `会话` / `任务` / `预览` / `更多`**；**严禁向移动端泄漏桌面 `right-dock-utility-cluster`**；详情页单返回钮且 `HF-R2-1` `/profile` 请求 `<= 2`。
  - 全 20 Pane 收口于单一 `MobileHyperlinkSheet` LIFO 栈（`2/2 → 1/1 → closed`，`id="execution-inspector-drawer"`），`<1024px` 下 `Dialog` 转 `Sheet`，零新增原生插件，Mobile OTA `minNativeVersion=0.5.0`。
- **Multica OKLCH 令牌、Style v4 三铁律、历史不变量与自动化视觉门禁**：
  - **仅消费 `apps/web/src/styles/multica-tokens.css` 与 `apps/web/src/lib/themes.ts`**（`STUDIO_THEME_VERSION = "4"`，34 套主题）；10 级整数字号阶梯 `.gs-type-*`（**零半像素字号、零 `<11px` 字号、零 `backdrop-filter`、零 `BANNED_HEXES` 样式字面量**）；24 款几何预设头像（`b01..b12` / `h01..h12`）与全站项目徽标 / 群聊 `#` 徽标**统一 100% 正圆形**（`rounded-full`、`data-avatar-shape="circle"`、`<circle data-avatar-frame>`）；禁旧文案（`团队与机器人`、`143/144`、标题行 `项目总管`/`添加`、旧称 `创作工作室`——全站统一 **`创意工作室`**）。
  - **Style Unification v4 永久三铁律**：① **零左竖条 / 弯角标签栏**（禁 `border-l-2+`、`border-left >= 1.5px`［仅 `.gs-checkbox:checked::after` 豁免］、`box-shadow: inset >=1.5px 0 0 ...`）；② **零杂散带框按钮**（非主操作按钮无框无 ring，仅实心 `--primary` CTA 与 `ConfirmDialog` 确认/危险主钮保留实心，表单控件保留描边）；③ **单一统一去胶囊化语法**（`OrgGraphPanel` 0 胶囊 / 0 带框钮、`PluginStoreSection` 0 胶囊）。
  - **保留 `1fe9316` CSS 不变量**（`html, body, #root { overflow: hidden; }`、`.gs-main-canvas { position: relative; }`、`.gs-switch-control { position: relative; }`）与 **`4417594` v3.1 模型池 + 能力矩阵不变量**（`ModelPickerModal`、`DispatchTagSandboxBar`、未选模型全站隐藏）。
  - **R3 IA 去重与全局↔单项目 7 域强同步约束**：① 全局看板移除「工作流编排」与「创意工作室」；② 全局团队与治理删掉重复跨项目协作分组，严格收敛为 5 项治理工具（受 `user_manage` 门控为 4 项），唯一承载「工作流编排」（重击左栏 `团队与治理` 仍停留在该页），移动端 pill bar 与桌面共享默认回退；③ 「创意工作室」（Multica Quiet Editorial）唯一入口位于桌面与移动端项目切换器底部（紧挨「新建项目」），保留单/全部项目作用域；④ 全部 7 域在单项目与全局态间强同步并隔离（含项目主管会话历史、草稿、点击展开项目主管直达主管对话、成员私聊、任务计数/详情/评论、文档隔离、预览序列守卫与收件箱跨作用域已读同步）。
  - **7 项静态 + Style v4 + 5 项 `3+1` + 4 项 v8 + 6 项 R1 + 3 项 R2 + 4 项 R3 自动化门禁**（`scripts/verify-ui-v3-visual.mjs`）：保留全部 7 项静态门禁、5 项 `3+1` 门禁（`col1:rail-width`、`col2:unified-no-nested-sidebar`、`col3:canvas-ratio`、`dock:left-click-tool-launcher`、`win:dynamic-138px-inset`）、4 项 v8 DOM 门禁（`composer:single-plus-trigger`、`outline:overlay-zero-layout-shift`、`mobile:no-desktop-dock-cluster`、`filters:no-exposed-chip-wall`）、6 项 R1 DOM 门禁（**`rail:minimal-top-collapse-single-avatar`**、**`board:done-no-fold-bar-and-hide-empty`**、**`docs:single-filter-and-default-collapsed`**、**`preview:col2-artifacts-only`**、**`inbox:zero-working-and-empty-groups`**、**`chat:40px-avatar-bot-badge-right-expand`**）、3 项 R2 DOM 门禁（**`avatar:all-circular-frame`**、**`popover:account-menu-above-trigger`**、**`scope:all-projects-inline-stay-global`**），以及 **4 项 R3 DOM 门禁**：**`r3:all-avatars-badges-circular`**、**`r3:global-board-no-workflow-or-studio`**、**`r3:global-team-sole-workflow-no-dup-collab`**、**`r3:switcher-footer-creator-and-new-project`**。

### 2. 协议、知识库与文件系统约束
- **macOS 大小写去重保护**：`apps/server/src/services/project-knowledge-service.ts` 扫描知识库时必须保持 `(stat.dev, stat.ino)` 与大小写无关路径双重去重，防止 APFS 下 `docs/` 与 `Docs/` 重复入库。
- **现行与历史文档隔离**：`docs/superpowers/*` 历史规划均已标记 `status: superseded`，严禁作为现行约束覆盖 `canonical` 文档；任何取代旧设计的文档必须正确填写 Frontmatter（`status` / `version` / `supersedes` / `superseded_by`）。
- **协议前后端一致**：调整调度、知识库或账本 API 时同步校验 `@gamestudio/protocol` 与 `apps/server/src/http/routes/orca-dispatcher.routes.ts` Zod Schema；`/knowledge/raw` 保持 `nosniff`、CSP 沙箱头与 `?sessionToken=` 图片鉴权兼容。

### 3. 外置盘与运行环境硬约束
- **禁止污染系统盘 `/tmp`**：构建、测试、Runner 与本地服务必须显式设置外置盘路径：`TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio`、`STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData`，截图及发布包写入 `/Volumes/FData/GameStudio/artifacts/`（已在 `.gitignore` 中忽略）。

### 4. 构建、门禁与验收硬约束
- **TDD（测试驱动开发）铁律**：任何新增功能与 Bug 修复必须遵循 Red -> Green -> Refactor：先编写能复现问题/约束的自动化测试并观察其失败（RED），再编写最小实现代码令其通过（GREEN），禁止仅靠人工手测代替单测回归。
- **确定性门禁**：`.gamestudio/gate.json` 仅收录快速确定性检查命令（单条不超过 30 秒），所有代码修改必须保证门禁全绿。
- **合入前全量基线**：提交/交付前须跑通 `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run build && TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck && TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm test`；UI 与 API 改动须执行 `scripts/verify-ui-v3-visual.mjs`（v7.0 `3+1` 桌面 `1440×900` / `1280×800` + 移动 `390×844`、`0 console errors`、7 项静态 + 5 项 `3+1` DOM 门禁、OKLCH+`--gs-*` 令牌/禁用文案断言）与 `npm run verify:ui-real` 真实接口冒烟。

### 5. Superintend（总控调度器）角色边界硬约束
- **仅调度分配与信息中转，严禁产出方案/决策**：Superintend 总控（`SchedulingOrchestrator` / `SchedulingMcpGateway` / `gs-coordinator`）仅允许受理制作人消息、执行 `accept / attach / stop / ignore` 调度决策、撰写仅含制作人诉求/已拍板硬约束/验收要求与「由 Worker 自主设计」授权的 `mandate`，以及进行工单状态回报、进度转呈与缺失信息提问。
- **严禁越界内容**：禁止在 `coord_reply`、`coord_route(mandate/note)`、`coord_ask_user`、`coord_note` 或原始文本兜底中给出任何技术方案、架构思路、拓扑链（如 `A -> B -> C`）、代码块/实现路径预览或未经工单验证的「方案预告」；制作人已拍板的硬性选择（如「不用内网穿透、用自有服务器」）可原样转述，但严禁附带总控自己的技术解读与拓扑设计。
- **协议与校验一致**：任何总控提示词、MCP 工具定义或回复通道变更必须同步保持 `@gamestudio/protocol` 中的 `auditCoordinatorBoundary` 结构性校验与 [coordinator-role-boundary.md](docs/tech/coordinator-role-boundary.md) 规范一致，且不得削弱现有调度能力。
