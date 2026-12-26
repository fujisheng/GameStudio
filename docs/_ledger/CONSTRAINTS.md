# GameStudio · 不可压缩硬约束与关键决策账本

> 本文件由 GameStudio 长周期记忆系统维护，总控与所有 Worker 动工前必读，**永远置顶注入且不参与摘要压缩**。

## 已锁定的规则与约束

### 1. UI 布局与交互硬约束（Unified UI v3 · 设计规范 v6.1 / Style Unification v4，基于 Multica UI v2）
> 说明：旧 v4.0 五件套外壳（`TitleBar 32px`、`ProjectRail 56px`、`ProjectSidebar 268px`、`P-B 50/50` 分段器、`UtilityRail 40px`、`BottomStatusBar 26px`、冷启动自动强弹右栏、主管 `max-h-[46%]` 巨型顶卡、旧移动 `358×32` 分段条与「总览 / 项目 / 拍板 / 我的」4-Tab）以及更早的 v2/v3.1/v5.0/v6.0 局部约束均已 `superseded`（已废弃/升级），以现行 [docs/art/ui-design-system.md](../art/ui-design-system.md)（v6.1）与 [Unified UI v3 Master Spec](../superpowers/specs/2026-12-26-gamestudio-unified-ui-v3-redesign.md) 为准。

- **桌面端外壳几何（`1440×900` 基准）**：
  - 外层安静底框（`--app-shell`）：Web 与 macOS 无全宽顶栏；macOS Electron 在 `V1Sidebar` 顶部内收 `36px` 原生红绿灯安全留白（`mac-traffic-light-inset`）；Windows/Linux 非 macOS Electron 保留最小顶拖拽条 `windows-titlebar`（高 `32px`），并对无右栏主画布 `PageHeader` / 工具簇回退槽及展开态 `RightDock` 顶栏应用 **`--gs-nonmac-electron-inset-r`** 右上角窗口控制安全内收。
  - 单一可折叠左侧栏 `V1Sidebar`（`desktop-sidebar`，`data-v2-sidebar="true"`）：默认 **`246px`**（可拖拽 **`200..320px`**），一键折叠为 **`52px`** 纯图标轨；Zone 1 为 **Top Project Switcher Popover**（他项待办仅显示极小琥珀点）+ 平台感知搜索 + 收起；Zone 2 仅保留 **`收件箱`**（全站唯一核心数字角标 `v1-nav-inbox-badge`，仅统计 `轮到你`）与 **`全部项目`**；Zone 3 为单项目扁平可折展分区（`工作区 ▾` / `会话 ▾` / `机器人 ▸` **默认折叠**，`游戏预览` 严格只切中栏无双高亮）；Zone 4 为 **`44px`** 安静单行底脚（运行脉搏 + 紧凑额度摘要 · **`[🔔]` 通知中心未读仅亮 `6px` `--brand` 圆点、禁新增数字角标** · 设置 · 主题切换 · Owner 头像菜单）。
  - 主画布浮卡 `AppShellCard`（`app-shell-card`）：`margin: 8px 8px 8px 0`（Win Electron 顶距 `0`）、`12px` 圆角（`.gs-squircle`）、`--page-canvas`、`.gs-ring-hairline-page`；常态（右栏关闭）在 `1440×900` 下宽度 **`≥ 1120px`（`≥ 78%` 视口占比）**，最小主区宽 `340px`；内部统一显式 **`h-[48px]`** `PageHeader`（`.gs-v2-page-header`；全站禁止以 `h-12` 代替以免 14px 根字号下坍缩为 `42px`），最右端常驻 **`<RightDockUtilityCluster />`（`[🌐][▶][⊞]`，总宽 `92px`，分隔细竖线）**，6 个老工具页自渲染 `48px` `PageHeader` 并隐藏 `WorkspaceOutlet` 外层顶栏与独立 `h-8` 返回条（返回键内嵌页头左侧）。
  - 按需右侧停靠栏 `RightDockHost`（`inShellCard`，`execution-inspector-drawer` + `data-right-dock="true"`）：**冷启动默认关闭**（存在待拍板亦不得自动强弹）；并排占流停靠（默认 `382px`，`clampRightPanelWidth` **`340..680px`**），统一 `48px` 单层外壳头（`[↗] [↺] [⋯] [×]`），完整保留 **19 类内置 Pane（含新增 `knowledge_doc`）** 与 `createTab()` 外链新开标签页；移动端 `<1024px` 直接委托单一 `MobileHyperlinkSheet`，杜绝双挂载。
  - 严禁在桌面端复现旧五件套选择器（`project-rail`、`right-dock-utility-rail`、`bottom-status-bar`、`titlebar`、`workspace-mode-switcher`）。
- **L1–L4 图标优先控件语法与统一会话体系**：
  - **L1–L4 阶梯**：L1 无框纯图标（`28×28` / 紧凑 `24×24`，`strokeWidth: 1.6` + `StudioTooltip`）；L2 无重框筛选触发器（`FilterTrigger`，高 `28px`，`≥2` 筛选维度合并为单浮层）；L3 无框下划线 Tab（`QuietTabs`，字号 `13px`，`48px`/`36px`）；L4 短词 CTA（工具区 `28px` / 弹窗 `32px`，硬上限 **≤4 汉字**，每屏 ≤1 枚）。全站按钮高度仅允许 **`{24, 28, 32, 48}`**。
  - **统一会话组件（0px 几何误差）**：`<UnifiedChatHeader />`（`48px` 桌面 / `44px` 移动）+ `<UnifiedMessageStream />`（`max-w-[760px]`）+ `<UnifiedChatComposer />`（`760px×92px`、`radius=12px`、底部单行 `barH=32px`、`28×28` 圆形发送/停止钮），主管 / 群聊 / 成员 1v1 / Worker 实时会话 4 场景几何误差 `=== 0px`。
- **严格三栏超链接契约（`C1–C8`）**：
  - `C1` 左栏严格只切中栏无双高亮；`C2` 切换项目派发 **`reconcile_project_scope`** 清理旧 `project` 域 Tab、`game_preview` 同步 `projectId`、`global`/`utility` 保留；`C3` 中栏筛选/排序/行选中不扰右栏；`C4` 实体交叉引用一律进右栏（含 `knowledge_doc` 与外链 `createTab()`）；`C5` `Right → Right` 链式压栈、仅 **`↗ 在主区打开`** 显式提升单实体至中栏并仅关闭该单一 Tab；`C6` reducer 强制 **`resolveCanonicalSingletonKey`**；`C7` 常驻工具 0 孤儿 + 统一 `Esc` LIFO 堆栈；`C8` 移动端 1:1 映射为 **`MobileHyperlinkSheet`** LIFO 栈（`2/2 → 1/1 → closed`）。
- **核心视图与设置中心（0 功能删减）**：
  - **Turn-Based 四段收件箱**：统一归并 7 类 `NeedsYouSource` 为 `轮到你 / 推进中 / 新交付 / 稍后`，提供 `全部项目 | 仅当前项目` Scope 切换与 2.5s 可撤销 Toast。
  - **主管汇报瘦身**：`SupervisorReportView` 改用 **1 行可折叠紧凑进度条**（约 `36px`），严禁恢复旧静态巨型顶卡。
  - **看板 / 报告 / Wiki / 预览 / 团队**：看板 `48px` `PageHeader` 承载 `概览 | 看板 | 列表 | 甘特 | 依赖`（容器 `<960px` 收起进度文本、`<860px` 紧凑内边距防与 `[🌐][▶][⊞]` 重叠）；**`WorkItemCard` 废除 Linear 信号条，统一无框等宽 `P0/P1/P2/P3` 优先级与 4 行布局（执行人姓名防截断）**；任务报告与 Wiki 采用 **IssueStudio 纯文本筛选/排序行、无框柔底激活列表行、琥珀虚下划线 + 段落右侧 `💬 N` 批注指示**（报告升级双行标题、改动文件默认折叠 5 项 + `展开其余 N 个文件`、无左竖条激活文件行、无左轨道 QA 摘要与移动端零多余中点）；Wiki 支持 `PUT/DELETE /api/projects/:id/knowledge/file` 就地编辑与受保护删除（禁删三账本），`WikiFilterPopover` 全 6 `docType` 与排序在 `900px` 视口无裁剪完整展示；团队桌面收敛为 **6 个无框下划线子 Tab**（`skills` 经左栏/菜单同步，`OrgGraphPanel` 0 胶囊 / 0 带框钮）；`ProjectCapabilitiesView` 与 6 老工具页统一显式 `h-[48px]` `PageHeader`。
  - **单层 `V1SettingsSidebar`（4 组 12 分类）**：设置态原地替换 `V1Sidebar`（严禁双层侧栏），保留偏好/智能体（含 v3.1 模型能力矩阵）/连接（低频）/工作室；项目级设置必须直达项目作用域，不得误跳全局 `general`。
  - **平台感知快捷键（`lib/platform-shortcuts.ts`）**：Windows / Linux 显示 `Ctrl+...` 与 `Alt+←`，严禁硬编码 `⌘`。
- **移动端布局（`390×844` 基准）**：
  - 顶栏 **`44px`**（`MobileProjectHeader`）：`[徽标 当前项目名 ▾]` 胶囊弹 **Bottom-Sheet 项目切换器** + `[🔍]` + 上下文 `[+]` + 右栏栈深度 `[◧N]`。
  - 底栏 **`MobileTabBar`**：贴底 5 等分（零横向溢出，单项高 `≥ 44px`），含 **4 个直达 Tab（`收件箱`［唯一数字角标］/ `看板` / `会话` / `预览`）+ 右侧 3 分组 `更多` 锚定浮层菜单（`MobileMorePopover`）**（当前项目：报告/Wiki/团队与能力；工具：内置浏览器/协作轨迹/连接器/通知中心；全局与账户：全部项目总览/`MobileStudioPagesList`/`MobileSettingsHome`）。
  - 全 19+ Pane 统一收口于全屏 **`MobileHyperlinkSheet`** LIFO 栈（`←` 出栈、`×` 关全部、`id="execution-inspector-drawer"` 保持无障碍关联）；内置浏览器取消一刀切 `desktopOnly`，支持移动端全屏 Sheet；`<1024px` 下 `Dialog` 转 `Sheet`；保持零新增原生插件与 Mobile OTA `minNativeVersion=0.5.0`。
- **Multica OKLCH 令牌、Style v4 三铁律、扩展自动化门禁与防黑屏不变量**：
  - 仅消费 `apps/web/src/styles/multica-tokens.css` 与 `apps/web/src/lib/themes.ts`（`STUDIO_THEME_VERSION = 4`，34 套主题键对齐，默认 `studio-quiet-light` / `studio-quiet-dark` 直出精确 Multica Light/Dark OKLCH）；Retina `0.5px` 细线统一使用 `.gs-ring-hairline*` / `.gs-hairline-*`；渐进连续圆角使用 `.gs-squircle`；CJK 启用 `font-synthesis: style` 与 `text-autospace: ideograph-alpha ideograph-numeric`；全站 **`apps/web/src/`** 严格收口至 10 级整数阶梯 `.gs-type-*`（**零半像素字号、零 `<11px` 字号、零 `backdrop-filter`、零 `BANNED_HEXES` 样式字面量**）。
  - **Style Unification v4 永久三铁律**：① **零左竖条 / 弯角标签栏**——永久禁用 `border-l-2+`、`border-left >= 1.5px`（仅 `.gs-checkbox:checked::after` 豁免）、`box-shadow: inset >=1.5px 0 0 ...`，激活/选中态一律改用整面柔底（`--surface-selected` / `--sidebar-accent`）+ 字重 `600`；② **零杂散带框按钮**——所有非主按钮统一 L1–L4 无框语法（`border: 0`、静默透明、悬停 `--surface-hover`、激活柔底无框线/无 ring 描边），仅实心 `--primary` CTA 与 `ConfirmDialog` 最终确认/危险主按钮保留实心填充（表单 `input`/`select`/`switch` 保留控件描边）；③ **单一统一去胶囊化语法**——行内元信息统一纯文本 / `StatusDot` + `tabular-nums`（`OrgGraphPanel` 0 胶囊 / 0 带框钮、`PluginStoreSection` 0 胶囊）。
  - 禁用文案 `团队与机器人`、`143/144` 式计数芯片及标题行 `项目总管`/`添加` 芯片严禁复现；必须保留 `1fe9316` CSS 不变量（`html, body, #root { overflow: hidden; }`、`.gs-main-canvas { position: relative; }`、`.gs-switch-control { position: relative; }`）。
  - **静态（7 项）+ DOM 自动化视觉门禁**：`scripts/verify-ui-v3-visual.mjs --static-gates`（无半像素/`<11px`/`backdrop-filter`/禁色 + 新增 3 条左竖条规则：`style:no-left-accent-border-tw`、`style:no-left-accent-border-css`［豁免 `.gs-checkbox:checked::after`］、`style:no-left-inset-bar`）+ 实机 DOM 门禁（顶栏钮高 `⊆ {24,28,32,48}` 且中心 Y 极差 `≤4px`；无 `>4` 汉字 L4 带框钮；4 会话 `0px` 误差；`AppShellCard ≥78%` 与冷启动右栏关闭；`v1-nav-inbox-badge` 为唯一数字角标 + 新增 2 条 DOM 规则：**`style:no-left-accent-bar`** 与 **`button:no-stray-boxed-controls`**）。

### 2. 协议、知识库与文件系统约束
- **macOS 大小写去重保护**：`apps/server/src/services/project-knowledge-service.ts` 扫描知识库时必须保持 `(stat.dev, stat.ino)` 与大小写无关路径双重去重，防止 APFS 下 `docs/` 与 `Docs/` 重复入库。
- **现行与历史文档隔离**：`docs/superpowers/*` 历史规划均已标记 `status: superseded`，严禁作为现行约束覆盖 `canonical` 文档；任何取代旧设计的文档必须正确填写 Frontmatter（`status` / `version` / `supersedes` / `superseded_by`）。
- **协议前后端一致**：调整调度、知识库或账本 API 时同步校验 `@gamestudio/protocol` 与 `apps/server/src/http/routes/orca-dispatcher.routes.ts` Zod Schema；`/knowledge/raw` 保持 `nosniff`、CSP 沙箱头与 `?sessionToken=` 图片鉴权兼容。

### 3. 外置盘与运行环境硬约束
- **禁止污染系统盘 `/tmp`**：构建、测试、Runner 与本地服务必须显式设置外置盘路径：`TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio`、`STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData`，截图及发布包写入 `/Volumes/FData/GameStudio/artifacts/`（已在 `.gitignore` 中忽略）。

### 4. 构建、门禁与验收硬约束
- **TDD（测试驱动开发）铁律**：任何新增功能与 Bug 修复必须遵循 Red -> Green -> Refactor：先编写能复现问题/约束的自动化测试并观察其失败（RED），再编写最小实现代码令其通过（GREEN），禁止仅靠人工手测代替单测回归。
- **确定性门禁**：`.gamestudio/gate.json` 仅收录快速确定性检查命令（单条不超过 30 秒），所有代码修改必须保证门禁全绿。
- **合入前全量基线**：提交/交付前须跑通 `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run build && TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck && TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm test`；UI 与 API 改动须执行 `scripts/verify-ui-v3-visual.mjs`（Multica UI v2 桌面 `1440×900` + 移动 `390×844`、`0 console errors`、几何/OKLCH+`--gs-*` 令牌/禁用文案断言）与 `npm run verify:ui-real` 真实接口冒烟。

### 5. Superintend（总控调度器）角色边界硬约束
- **仅调度分配与信息中转，严禁产出方案/决策**：Superintend 总控（`SchedulingOrchestrator` / `SchedulingMcpGateway` / `gs-coordinator`）仅允许受理制作人消息、执行 `accept / attach / stop / ignore` 调度决策、撰写仅含制作人诉求/已拍板硬约束/验收要求与「由 Worker 自主设计」授权的 `mandate`，以及进行工单状态回报、进度转呈与缺失信息提问。
- **严禁越界内容**：禁止在 `coord_reply`、`coord_route(mandate/note)`、`coord_ask_user`、`coord_note` 或原始文本兜底中给出任何技术方案、架构思路、拓扑链（如 `A -> B -> C`）、代码块/实现路径预览或未经工单验证的「方案预告」；制作人已拍板的硬性选择（如「不用内网穿透、用自有服务器」）可原样转述，但严禁附带总控自己的技术解读与拓扑设计。
- **协议与校验一致**：任何总控提示词、MCP 工具定义或回复通道变更必须同步保持 `@gamestudio/protocol` 中的 `auditCoordinatorBoundary` 结构性校验与 [coordinator-role-boundary.md](docs/tech/coordinator-role-boundary.md) 规范一致，且不得削弱现有调度能力。
