# GameStudio · 不可压缩硬约束与关键决策账本

> 本文件由 GameStudio 长周期记忆系统维护，总控与所有 Worker 动工前必读，**永远置顶注入且不参与摘要压缩**。

## 已锁定的规则与约束

### 1. UI 布局与交互硬约束（v7.0 · `3+1` 空间架构与纯图标优先系统 + Style Unification v4）
> 说明：旧 v4.0 五件套外壳（`TitleBar 32px`、`ProjectRail 56px`、`ProjectSidebar 268px`、`P-B 50/50` 分段器、`UtilityRail 40px`、`BottomStatusBar 26px`、冷启动自动强弹右栏、主管 `max-h-[46%]` 巨型顶卡、旧移动 `358×32` 分段条与「总览 / 项目 / 拍板 / 我的」4-Tab）以及 v5.0/v6.0/v6.1 两栏宽侧栏（`V1Sidebar 246px` + `AppShellCard` 假嵌套内层侧栏、`V1SettingsSidebar` 整栏劫持、`[⊞]` 暗门陷阱）均已 `superseded`（已废弃/升级），以现行 [docs/art/ui-design-system.md](../art/ui-design-system.md)（v7.0）为准。

- **桌面端全出血 `3+1` 外壳几何（`1440×900` 基准，三阶 OKLCH 表面 `--app-shell` → `--sidebar` → `--page-canvas` + `0.5px` Retina 细线）**：
  - **Col 1 纯图标域导航轨**（`col1-rail`）：默认 **`52px`**，支持一键切换 **`180px`** 紧凑文字轨（`⌘⇧\` / `Ctrl+Shift+\`），永不隐藏；**确定性自动折叠**：`col4Open && vw <= 1680` 时自动 `180 → 52px`（保留 `col1UserPrefExpanded`，关 Col 4 后自动恢复）；`1280×800` 下垂直预算 `684px < 800px`（**零垂直滚动**）；macOS 顶内收 `36px`（`mac-traffic-light-inset`），Win/Linux 位于 `32px` 拖拽条下方；激活态仅 `--sidebar-accent` 柔底，**进入设置态全程驻留不消失**。
  - **Col 2 统一上下文主列表**（`col2-list`）：默认 **`260px`**（拖拽 **`220..320px`**），一键折叠至 **`0px`**（`[◧]` / `⌘B` / `Ctrl+B`，Col 3 左端亮 `[◧]` 唤回钮）；8 大域共用 4 槽模板（`44px` 标题头 + `32px` `/` 内凹搜索 + `28px` 无框筛排栏 + 分组列表，激活项仅 `--surface-selected` 柔底 + 字重 `600`）。
  - **Col 3 主工作 / 详情画布**（`col3-canvas` / `.gs-main-canvas`）：`flex-1`，舒适下限 **`520px`**（绝对兜底 `340px`）；`1440×900` 默认（Col 4 关）为 **`1128px / 78.3%`**（达标 `≥1120px` 与 `≥78%`），`3+1` 全开 **`728px`**（Col 4 `400px`），Col 2 折叠宽看板/预览态 **`948px` + `440px`**（极宽无右栏 `1388px / 96.4%`）；全站主画布与 6 老工具页统一显式 **`h-[48px]`** `PageHeader`（禁用 `h-12`），最右常驻 **`[🌐][▶][+][◫]`** 4 枚无框工具簇。
  - **Col 4 按需右侧停靠栏**（`col4-dock` / `RightDockHost`）：**冷启动默认关闭（`0px`）**，按需打开 **`400px`**（**`320..680px`**，Windows 无框安全内收态下限 **`340px`**，`≤1280px` 默认 `360px`），并排占流停靠，统一 `48px` 外壳头（`[↗][↺][⋯][×]`），完整保留 **20 类内置 Pane**（含 `knowledge_doc`，**`project_overview` 更名为 `运行中控台`**）；移动端 `<1024px` 委托单一 `MobileHyperlinkSheet`。
  - **动态 Windows `138px` 无框安全区路由**：非 macOS Electron（`data-desktop-shell="electron"` 且非 `darwin`）启用 `--gs-nonmac-electron-inset-r: 138px`；`data-col4-open="false"` → 仅 Col 3 顶栏预留 `138px` 右内收；`data-col4-open="true"` → Col 3 额外内收清零为 `0px`，安全区动态迁至 Col 4 顶栏（`minWidth ≥ 340px`）；空白拖拽区 `drag`、全部交互控件 `no-drag`。
  - 严禁在桌面端复现旧五件套选择器（`project-rail`、`right-dock-utility-rail`、`bottom-status-bar`、`titlebar`、`workspace-mode-switcher`）。
- **Col 1 精确清点、6 处假嵌套侧栏清零与固定工具簇 `[🌐][▶][+][◫]`**：
  - **Col 1 精确清点**：**Zone A（2）** 项目切换徽标（他项 `needs_me` 仅 `6px` `--warning` 点）+ 全局搜索（`⌘K`）；**Zone B（严格 6 核心项目域）** `收件箱`（**全站唯一数字角标 `v1-nav-inbox-badge`**，仅计 `轮到你`）· `会话`（`6px` `--brand` 点）· `工作` · `文档` · `团队与能力`（`6px` `--warning` 提案点）· `游戏预览`（`6px` `--success` 点，严格 `C1` 零双高亮）；**Zone C（底部）** 内置浏览器 · 执行轨迹与队列 · `工作室中心`（全部项目 + **全部 9 项工具含救回的 `通用能力库`**）· 通知中心（**仅 `6px` `--brand` 圆点，禁数字角标**）· 设置与模型矩阵（**Col 1 全程驻留**）· 展开/收起图标轨 · Owner 头像菜单（额度脉搏/明暗主题/账户安全/重启/退出）。
  - **消除全部 6 处假嵌套内层侧栏（+1 浮动轨）**：彻底移除报告 `268px`、Wiki `248px`、`ProjectCapabilitiesView` `gs-split-grid`、`DiscussionsView` `gs-discussions-grid`、`ChatsView` `220..300px` 内层侧栏及 `V1SettingsSidebar` 整栏劫持；`ChatOutlineNav` 收敛为 Composer Popover。
  - **关键 IA 合龙**：① **`会话` Col 2** 复活 **`MemberSessionList` 多会话树** + 新增 **`运行中 Worker 实时会话`**，`DirectorDigestCard` 合并入 `SupervisorBriefCard`，保留 1 行 `36px` 折叠进度条（禁巨型顶卡）与 4 场景 `<UnifiedChatHeader/Stream/Composer />`（`760×92px`, `radius=12px`, `barH=32px`, `28×28` 发送钮，`0px` 误差）；② **`工作` Col 3** `概览 | 看板 | 列表 | 甘特 | 依赖`（`<960px` 退化纯 `28×28` 图标零重叠），`WorkItemCard` 采用无框等宽 `P0/P1/P2/P3` + 4 行防截断执行人布局，任务详情含 5 子 Tab（`详情/方案/报告/代码变更/执行轨迹`）；③ **统一 `文档` Col 2** 聚合 **`核心三账本`（`[Lock]` 禁删）+ `任务报告` + `创意方案`（`ExplorePlan`）+ `项目 Wiki`（`PUT/DELETE /api/projects/:id/knowledge/file`）+ `过程产物归档`（`[shield-check]` `wiki-governance-toggle`）**，保留 IssueStudio 纯文本筛排、琥珀虚下划线 + `💬 N` 批注、5 项折叠改动文件（无左竖条）、无左轨道 QA 摘要与 `WikiFilterPopover` `900px` 无裁剪；④ **`团队与能力` Col 2** 承载项目内就地配置（自动化/成本与预算护栏/外部渠道/项目设置与目录体检 `ProjectStructureStandardizationPanel`、`orgMode`、`DeleteProjectConfirmDialog`），**永不将用户踢出至全局设置**，`OrgGraphPanel` 0 胶囊 / 0 带框钮；⑤ **根治 `[⊞]` 暗门陷阱**：Col 3 页眉 **`[+]`**（`header-tool-launcher`）在普通左键点击下**无论右侧栏有 `0` 或多个 Tab 永远直接弹出工具启动器菜单**（含连接器/协作轨迹/**`运行中控台`**［原 `project_overview` 更名］/全局队列/待我拍板队列/插件）。
- **严格 `3+1` 超链接契约（`C1–C8`）与平台快捷键**：
  - `C1` Col 1 仅切 Col 2/3 无双高亮；`C2` 切项目派发 **`reconcile_project_scope`**；`C3` Col 2 操作不扰 Col 4；`C4` 交叉引用/相对 `.md`/外链一律开 Col 4（`knowledge_doc`、`createTab()`）；`C5` `Right → Right` 压栈、仅 `↗ 在主区打开` 提升单实体并仅关该单 Tab；`C6` reducer 强制 **`resolveCanonicalSingletonKey`**；`C7` 统一 `Esc` LIFO 退栈；`C8` 移动端 1:1 映射 **`MobileHyperlinkSheet`** LIFO 栈（`2/2 → 1/1 → closed`）。
  - 平台感知快捷键（`lib/platform-shortcuts.ts`）：Windows / Linux 显示 `Ctrl+...` 与 `Alt+←`，严禁硬编码 `⌘`。
- **L1–L4 控件语法、58 处图标优先替换方向与 6 条反神秘肉护栏**：
  - L1 无框纯图标（`28×28`/`24×24`，`border: 0` + Tooltip + `aria-label`）；L2 无重框筛选触发器；L3 无框下划线/柔底 Tab；L4 短词主 CTA（`≤4` 汉字，每屏 `≤1` 枚）。顶栏按钮高度 `⊆ {24, 28, 32, 48}` 且中心 Y 极差 `≤4px`。
  - 沿 58 处图标优先替换方向收敛冗余文字控件，并严守 **6 条反神秘肉护栏**：① 不可逆/破坏性操作必带图标+红色动词文案；② 业务决策/拍板必保留清晰动词；③ Col 2 主列表项与分组标题保留可读文本；④ 动态实体与关键状态值（模型/数字/无框 `P0..P3`）保留文本；⑤ 弹窗主提交与空态首屏按钮保留 `≤4` 汉字动词；⑥ 每个纯图标控件必具 `aria-label`、`StudioTooltip`（含平台快捷键）、1:1 唯一语义映射与桌面 `≥28×28` / 移动 `≥44×44` 热区。
- **移动端布局（`390×844` 基准）**：
  - 顶栏 **`44px`** `MobileProjectHeader`（`[徽标 当前项目名 ▾]` Bottom-Sheet 项目切换器 + `[🔍]` + `[+]` + `[◧N]`）；底栏 **`MobileTabBar`** 5 等分（`≥44px` 零溢出）：**`收件箱`（唯一数字角标）/ `工作` / `会话` / `预览` / `更多`**；3 分组 `MobileMorePopover`（当前项目：文档/团队与能力；工具：内置浏览器［解除 `desktopOnly`］/执行轨迹与队列/连接器/通知中心［仅 `6px` 圆点］；全局与账户：全部项目与工作室［`MobileStudioPagesList` 含**全部 9 项工具含 `通用能力库`**］/`MobileSettingsHome`）。
  - 全 20 Pane 收口于单一 `MobileHyperlinkSheet` LIFO 栈（`2/2 → 1/1 → closed`，`id="execution-inspector-drawer"`），`<1024px` 下 `Dialog` 转 `Sheet`，零新增原生插件，Mobile OTA `minNativeVersion=0.5.0`。
- **Multica OKLCH 令牌、Style v4 三铁律、历史不变量与自动化视觉门禁**：
  - 仅消费 `apps/web/src/styles/multica-tokens.css` 与 `apps/web/src/lib/themes.ts`（`STUDIO_THEME_VERSION = "4"`，34 套主题）；10 级整数字号阶梯 `.gs-type-*`（**零半像素字号、零 `<11px` 字号、零 `backdrop-filter`、零 `BANNED_HEXES` 样式字面量**）；24 款几何预设头像（`b01..b12` / `h01..h12`）；禁旧文案（`团队与机器人`、`143/144`、标题行 `项目总管`/`添加`）。
  - **Style Unification v4 永久三铁律**：① **零左竖条 / 弯角标签栏**（禁 `border-l-2+`、`border-left >= 1.5px`［仅 `.gs-checkbox:checked::after` 豁免］、`box-shadow: inset >=1.5px 0 0 ...`）；② **零杂散带框按钮**（非主操作按钮无框无 ring，仅实心 `--primary` CTA 与 `ConfirmDialog` 确认/危险主钮保留实心，表单控件保留描边）；③ **单一统一去胶囊化语法**（`OrgGraphPanel` 0 胶囊 / 0 带框钮、`PluginStoreSection` 0 胶囊）。
  - **保留 `1fe9316` CSS 不变量**（`html, body, #root { overflow: hidden; }`、`.gs-main-canvas { position: relative; }`、`.gs-switch-control { position: relative; }`）与 **`4417594` v3.1 模型池 + 能力矩阵不变量**（`ModelPickerModal`、`DispatchTagSandboxBar`、未选模型全站隐藏）。
  - **7 项静态 + 扩展 DOM + 5 项 `3+1` 自动化门禁**（`scripts/verify-ui-v3-visual.mjs`）：保留全部 7 项静态门禁与现有 DOM 门禁（含 `style:no-left-accent-bar` 与 `button:no-stray-boxed-controls`），新增 5 项 `3+1` 门禁：**`col1:rail-width`**、**`col2:unified-no-nested-sidebar`**、**`col3:canvas-ratio`**、**`dock:left-click-tool-launcher`**、**`win:dynamic-138px-inset`**（pre-`3+1`/bare 优雅 `SKIP`，`3+1` 壳层严格执行）。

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
