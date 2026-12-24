# GameStudio · 不可压缩硬约束与关键决策账本

> 本文件由 GameStudio 长周期记忆系统维护，总控与所有 Worker 动工前必读，**永远置顶注入且不参与摘要压缩**。

## 已锁定的规则与约束

### 1. UI 布局与交互硬约束（UI v3 · 设计规范 v4）
> 说明：旧 v2/v3.1 的「`252px` 左树、禁止任何顶部标题栏、左下角额度图标例外、3 组 9 分类设置中心、默认 `vs-code-dark-modern`」约束均已 `superseded`，以现行 `docs/art/ui-design-system.md`（v4.0）为准。

- **桌面端外壳几何（`1440×900` 基准）**：
  - `TitleBar`（`32px`）：视为窗口 chrome（拖拽区 + 居中 `⌘K` 命令面板入口），**不得放置导航 Tab**；macOS Electron 预留左侧 `72px` 红绿灯避让区（`trafficLightPosition: { x: 14, y: 10 }`），Windows Electron 使用 `titleBarOverlay` 高度 `32px`。
  - `ProjectRail`（`56px`）：顶部「全局总览」（琥珀角标 = 待拍板数）、项目图标（置顶优先 + `3px` 钢蓝指示条 + 状态点）、虚线新建项目、底部模板/帮助/账户头像（`account-menu-trigger` + `account-menu-popover`）。
  - `ProjectSidebar`（默认 `268px`，拖拽 `200..420px`）：项目态顶部挂载 **P-B 50/50「看板 | 沟通」分段器**（高 `30px`）；全局态挂载 `GlobalSidebar`。
  - `WorkspaceOutlet`（主区自适应，最小宽 `340px`）：极简标题行仅保留「标题 + 副标题 + ≤3 个动作」，禁止在标题行堆叠应用 Tab、计数芯片或「项目总管/添加」芯片。
  - `RightDockHost`（默认 `382px`，`clampRightPanelWidth` 范围 `340..680px`）：**必须与主区并排占流停靠（non-overlay flex dock）**，严禁遮挡主会话内容；最右侧常驻 `UtilityRail`（`40px`）。
  - `BottomStatusBar`（`26px`）：左侧「连接状态 · 运行中 · 版本」与插件扩展项；**右侧收口订阅额度 CD 圆盘指示器（`subscription-quota-trigger`，迁自旧左下角例外位置）与通知铃铛**。
- **极简账户收口与 4 组 12 分类设置中心**：左下角 `ProjectRail` 底部仅保留 `account-menu-trigger`（及模板/帮助图标），禁止平铺主题切换、连接状态或退出按钮；设置统一收口至 4 组 12 分类 `StudioSettingsView.tsx`（偏好［通用、外观与字体、账户与安全］、智能体［CLI 与模型、调度与自动化、额度与订阅］、连接［网络与中转、更新与分发、插件与扩展］、工作室［成员模板、工作室成员、外部渠道与桥接］），支持搜索与自动保存。
- **移动端布局（`390×844` 基准）**：底部固定 **4-Tab `MobileTabBar`**（总览 / 项目 / 拍板 / 我的）+ `26px` 状态与额度细条；项目内使用 `MobileProjectHeader`（`44px` 级顶栏 + P-B 50/50 分段器 `358×32`）；`<1024px` 下 `Dialog` 自动转为 `Sheet`，右栏查看器全屏展示；保持零新增原生插件与 Mobile OTA `minNativeVersion=0.5.0`。
- **主题、配色与禁用文案规范**：组件仅使用 `var(--gs-*)` 与 `apps/web/src/lib/themes.ts` 34 套主题预设（默认 `studio-quiet-dark` / `studio-quiet-light`，`STUDIO_THEME_VERSION = 4`；支持深/浅/跟随系统）；禁止组件硬编码 hex、禁止高饱和霓虹/渐变大色块，语义色（绿/琥珀/红）仅用于 `≤8px` 圆点、`1px` 细线与小字；禁用文案 `团队与机器人`、`143/144` 式计数芯片及标题行 `项目总管`/`添加` 芯片严禁复现。

### 2. 协议、知识库与文件系统约束
- **macOS 大小写去重保护**：`apps/server/src/services/project-knowledge-service.ts` 扫描知识库时必须保持 `(stat.dev, stat.ino)` 与大小写无关路径双重去重，防止 APFS 下 `docs/` 与 `Docs/` 重复入库。
- **现行与历史文档隔离**：`docs/superpowers/*` 历史规划均已标记 `status: superseded`，严禁作为现行约束覆盖 `canonical` 文档；任何取代旧设计的文档必须正确填写 Frontmatter（`status` / `version` / `supersedes` / `superseded_by`）。
- **协议前后端一致**：调整调度、知识库或账本 API 时同步校验 `@gamestudio/protocol` 与 `apps/server/src/http/routes/orca-dispatcher.routes.ts` Zod Schema；`/knowledge/raw` 保持 `nosniff`、CSP 沙箱头与 `?sessionToken=` 图片鉴权兼容。

### 3. 外置盘与运行环境硬约束
- **禁止污染系统盘 `/tmp`**：构建、测试、Runner 与本地服务必须显式设置外置盘路径：`TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio`、`STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData`，截图及发布包写入 `/Volumes/FData/GameStudio/artifacts/`（已在 `.gitignore` 中忽略）。

### 4. 构建、门禁与验收硬约束
- **TDD（测试驱动开发）铁律**：任何新增功能与 Bug 修复必须遵循 Red -> Green -> Refactor：先编写能复现问题/约束的自动化测试并观察其失败（RED），再编写最小实现代码令其通过（GREEN），禁止仅靠人工手测代替单测回归。
- **确定性门禁**：`.gamestudio/gate.json` 仅收录快速确定性检查命令（单条不超过 30 秒），所有代码修改必须保证门禁全绿。
- **合入前全量基线**：提交/交付前须跑通 `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run build && TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck && TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm test`；UI 与 API 改动须执行 `scripts/verify-ui-v3-visual.mjs`（`1440×900` 桌面 + `390×844` 移动、`0 console errors`、几何/颜色/禁用文案断言）与 `npm run verify:ui-real` 真实接口冒烟。

### 5. Superintend（总控调度器）角色边界硬约束
- **仅调度分配与信息中转，严禁产出方案/决策**：Superintend 总控（`SchedulingOrchestrator` / `SchedulingMcpGateway` / `gs-coordinator`）仅允许受理制作人消息、执行 `accept / attach / stop / ignore` 调度决策、撰写仅含制作人诉求/已拍板硬约束/验收要求与「由 Worker 自主设计」授权的 `mandate`，以及进行工单状态回报、进度转呈与缺失信息提问。
- **严禁越界内容**：禁止在 `coord_reply`、`coord_route(mandate/note)`、`coord_ask_user`、`coord_note` 或原始文本兜底中给出任何技术方案、架构思路、拓扑链（如 `A -> B -> C`）、代码块/实现路径预览或未经工单验证的「方案预告」；制作人已拍板的硬性选择（如「不用内网穿透、用自有服务器」）可原样转述，但严禁附带总控自己的技术解读与拓扑设计。
- **协议与校验一致**：任何总控提示词、MCP 工具定义或回复通道变更必须同步保持 `@gamestudio/protocol` 中的 `auditCoordinatorBoundary` 结构性校验与 [coordinator-role-boundary.md](docs/tech/coordinator-role-boundary.md) 规范一致，且不得削弱现有调度能力。
