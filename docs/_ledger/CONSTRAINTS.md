# GameStudio · 不可压缩硬约束与关键决策账本

> 本文件由 GameStudio 长周期记忆系统维护，总控与所有 Worker 动工前必读，**永远置顶注入且不参与摘要压缩**。

## 已锁定的规则与约束

### 1. UI 布局与交互硬约束（Multica UI v2 · 设计规范 v5.0）
> 说明：旧 v4.0 五件套外壳（`TitleBar 32px`、`ProjectRail 56px`、`ProjectSidebar 268px`、`P-B 50/50` 分段器、`UtilityRail 40px`、`BottomStatusBar 26px`、冷启动自动强弹右栏、主管 `max-h-[46%]` 巨型顶卡、旧移动 `358×32` 分段条与「总览 / 项目 / 拍板 / 我的」4-Tab）以及更早的 v2/v3.1 约束均已 `superseded`（已废弃），以现行 [docs/art/ui-design-system.md](../art/ui-design-system.md)（v5.0）为准。

- **桌面端外壳几何（`1440×900` 基准）**：
  - 外层安静底框（`--app-shell`）：Web 与 macOS 无全宽顶栏；macOS Electron 在 `V1Sidebar` 顶部内收 `36px` 原生红绿灯安全留白（`mac-traffic-light-inset`）；仅 Windows Electron 保留最小顶拖拽条 `windows-titlebar`（高 `32px`，右侧 `titleBarOverlay` 避让）。
  - 单一可折叠左侧栏 `V1Sidebar`（`desktop-sidebar`，`data-v2-sidebar="true"`）：默认 **`246px`**（可拖拽 **`200..320px`**），一键折叠为 **`52px`** 纯图标轨；Zone 1 为 **Top Project Switcher Popover**（他项待办仅显示极小琥珀点、实时搜索、运行态与待拍板 pill、`全部项目总览`、`+ 新建项目`）+ 平台感知搜索 + 收起；Zone 2 仅保留 **`收件箱`**（全站唯一核心数字角标，仅统计 `轮到你`）与 **`全部项目`**；Zone 3 为单项目扁平可折展分区（`工作区 ▾` / `会话 ▾` / `机器人 ▸` **默认折叠**）；Zone 4 为 **`44px`** 安静单行底脚（运行脉搏 + 紧凑额度摘要 · 设置 · 主题切换 · Owner 头像菜单）。
  - 主画布浮卡 `AppShellCard`（`app-shell-card`）：`margin: 8px 8px 8px 0`（Win Electron 顶距 `0`）、`12px` 圆角（`.gs-squircle`）、`--page-canvas`、`.gs-ring-hairline-page`；常态（右栏关闭）在 `1440×900` 下宽度 **`≥ 1120px`（`≥ 78%` 视口占比）**，最小主区宽 `340px`；内部统一 **`48px`** `PageHeader`（`.gs-v2-page-header`）。
  - 按需右侧停靠栏 `RightDockHost`（`inShellCard`，`execution-inspector-drawer` + `data-right-dock="true"`）：**冷启动默认关闭**（存在待拍板亦不得自动强弹）；并排占流停靠（默认 `382px`，`clampRightPanelWidth` **`340..680px`**），严禁遮挡主画布，保留全部 18 种内置 Pane。
  - 严禁在桌面端复现旧五件套选择器（`project-rail`、`right-dock-utility-rail`、`bottom-status-bar`、`titlebar`、`workspace-mode-switcher`）。
- **核心视图与设置中心（0 功能删减）**：
  - **Turn-Based 四段收件箱**：统一归并 7 类 `NeedsYouSource` 为 `轮到你 / 推进中 / 新交付 / 稍后`，提供 `全部项目 | 仅当前项目` Scope 切换与 2.5s 可撤销 Toast。
  - **主管汇报瘦身**：`SupervisorReportView` 改用 **1 行可折叠紧凑进度条**（约 `36px`），严禁恢复旧静态巨型顶卡。
  - **看板 / 报告 / Wiki / 预览 / 团队**：看板 `PageHeader` 统一承载 `概览 | 看板 | 列表 | 甘特 | 依赖`（`280px` 列、3 行卡、5 列业务状态）；报告、Wiki、游戏预览、机器人与团队（6 子 Tab + `skills`）全部保留。
  - **单层 `V1SettingsSidebar`（4 组 12 分类）**：设置态原地替换 `V1Sidebar`（严禁双层侧栏），保留偏好/智能体（含 v3.1 模型能力矩阵）/连接（低频）/工作室；项目级设置必须直达项目作用域，不得误跳全局 `general`。
  - **平台感知快捷键（`lib/platform-shortcuts.ts`）**：Windows / Linux 显示 `Ctrl+...` 与 `Alt+←`，严禁硬编码 `⌘`。
- **移动端布局（`390×844` 基准）**：
  - 顶栏 **`44px`**（`MobileProjectHeader`）：可点击 `[徽标 当前项目名 ▾]` 胶囊弹出 **Bottom-Sheet 项目切换面板**，移除旧 P-B 分段条。
  - 底栏 **`MobileTabBar`**：贴底 5 等分轻量排版（零横向溢出，单项高 `≥ 44px`），含 **4 个直达 Tab（`收件箱`［唯一数字角标］/ `看板` / `会话` / `预览`）+ 右侧 `更多` 锚定浮层菜单**（收口任务报告 / Wiki 文档 / 机器人与团队 / 全部项目总览 / 设置与能力矩阵）。
  - `<1024px` 下 `Dialog` 自动转为 `Sheet`，详情/报告/预览全屏展示；保持零新增原生插件与 Mobile OTA `minNativeVersion=0.5.0`。
- **Multica OKLCH 令牌、细线排版、禁用文案与防黑屏不变量**：
  - 仅消费 `apps/web/src/styles/multica-tokens.css` 与 `apps/web/src/lib/themes.ts`（`STUDIO_THEME_VERSION = 4`，34 套主题键对齐，默认 `studio-quiet-light` / `studio-quiet-dark` 直出精确 Multica Light/Dark OKLCH）；Retina `0.5px` 细线统一使用 `.gs-ring-hairline*` / `.gs-hairline-*`；渐进连续圆角使用 `.gs-squircle`；CJK 启用 `font-synthesis: style` 与 `text-autospace: ideograph-alpha ideograph-numeric`；字号收口为 10 级整数阶梯 `.gs-type-*`（禁止半像素字号）。
  - 禁止组件硬编码 hex、禁止高饱和霓虹（`BANNED_HEXES`）/渐变大色块与 `backdrop-filter`；禁用文案 `团队与机器人`、`143/144` 式计数芯片及标题行 `项目总管`/`添加` 芯片严禁复现；必须保留 `1fe9316` CSS 不变量（`html, body, #root { overflow: hidden; }`、`.gs-main-canvas { position: relative; }`、`.gs-switch-control { position: relative; }`）。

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
