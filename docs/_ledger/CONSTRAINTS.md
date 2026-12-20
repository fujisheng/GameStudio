# GameStudio · 不可压缩硬约束与关键决策账本

> 本文件由 GameStudio 长周期记忆系统维护，总控与所有 Worker 动工前必读，**永远置顶注入且不参与摘要压缩**。

## 已锁定的规则与约束

### 1. UI 布局与交互硬约束
- **极简三栏桌面流**：左侧按项目折叠导航树固定 `lg:w-[252px]`（`apps/web/src/components/AppShell.tsx`）；中间画布区保持纯净，会话视图上方不得堆叠冗余 Tab；右侧停靠检查栏（`ExecutionInspectorDrawer.tsx`，默认 `420px`、`clampRightPanelWidth` 范围 `340..680px`）必须与中间主区并排停靠压缩宽度，**严禁使用浮层遮挡主会话内容**。
- **Codex 风格极简页脚与设置中心**：左下角只保留头像触发器（`account-menu-trigger`）与弹出菜单（`account-menu-popover`），禁止将主题、连接状态、设置或退出按钮平铺在左下角；设置统一收口至 3 组 9 分类设置中心（`StudioSettingsView.tsx`：工作台［常规、外观与排版］、AI 与调度［CLI 与模型、调度与自动化、额度与容灾］、扩展与系统［插件与扩展、多端与连接、版本与更新、账户与安全］）。
- **左下角订阅额度指示器例外（2026-12-10 制作人拍板锁定 · 2026-12-12 极简修订）**：作为对「左下角极简页脚」规则的唯一明确例外，在左下角头像旁（桌面侧栏同行右侧 `subscription-quota-trigger`，移动端收口于顶部头像旁 `mobile-subscription-quota-trigger`）常驻一个**安静克制的单色 CD 冷却圆盘图标**（无大块文字与红色/高饱和告警视觉强调），鼠标悬停或点击即可呼出紧凑浮动详情弹框（`subscription-quota-popover`，不遮挡主会话核心内容、移开/点外部/Esc 即关）；严禁借此例外平铺主题切换、连接状态、设置或退出等任何旧禁项。
- **主题变量规范**：组件样式必须复用 `apps/web/src/index.css` 中的 `--gs-*` 变量与 `apps/web/src/lib/themes.ts` 的 32 套主题预设（`STUDIO_THEMES`，默认 `vs-code-dark-modern` / `vs-code-light-modern`；`lib/palettes.ts` 仅作兼容重导出桥接），不得硬编码违和纯色。

### 2. 协议、知识库与文件系统约束
- **macOS 大小写去重保护**：`apps/server/src/services/project-knowledge-service.ts` 扫描知识库时必须保持 `(stat.dev, stat.ino)` 与大小写无关路径双重去重，防止 APFS 下 `docs/` 与 `Docs/` 重复入库。
- **现行与历史文档隔离**：`docs/superpowers/*` 历史规划均已标记 `status: superseded`，严禁作为现行约束覆盖 `canonical` 文档；任何取代旧设计的文档必须正确填写 Frontmatter（`status` / `version` / `supersedes` / `superseded_by`）。
- **协议前后端一致**：调整调度、知识库或账本 API 时同步校验 `@gamestudio/protocol` 与 `apps/server/src/http/routes/orca-dispatcher.routes.ts` Zod Schema；`/knowledge/raw` 保持 `nosniff`、CSP 沙箱头与 `?sessionToken=` 图片鉴权兼容。

### 3. 外置盘与运行环境硬约束
- **禁止污染系统盘 `/tmp`**：构建、测试、Runner 与本地服务必须显式设置外置盘路径：`TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio`、`STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData`，截图及发布包写入 `/Volumes/FData/GameStudio/artifacts/`（已在 `.gitignore` 中忽略）。

### 4. 构建、门禁与验收硬约束
- **TDD（测试驱动开发）铁律**：任何新增功能与 Bug 修复必须遵循 Red -> Green -> Refactor：先编写能复现问题/约束的自动化测试并观察其失败（RED），再编写最小实现代码令其通过（GREEN），禁止仅靠人工手测代替单测回归。
- **确定性门禁**：`.gamestudio/gate.json` 仅收录快速确定性检查命令（单条不超过 30 秒），所有代码修改必须保证门禁全绿。
- **合入前全量基线**：提交/交付前须跑通 `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run build && TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck && TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm test`；UI 与 API 改动须执行 Playwright（`1360x860`、`0 console errors`、停靠栏无重叠断言）与真实接口验证。

### 5. Superintend（总控调度器）角色边界硬约束
- **仅调度分配与信息中转，严禁产出方案/决策**：Superintend 总控（`SchedulingOrchestrator` / `SchedulingMcpGateway` / `gs-coordinator`）仅允许受理制作人消息、执行 `accept / attach / stop / ignore` 调度决策、撰写仅含制作人诉求/已拍板硬约束/验收要求与「由 Worker 自主设计」授权的 `mandate`，以及进行工单状态回报、进度转呈与缺失信息提问。
- **严禁越界内容**：禁止在 `coord_reply`、`coord_route(mandate/note)`、`coord_ask_user`、`coord_note` 或原始文本兜底中给出任何技术方案、架构思路、拓扑链（如 `A -> B -> C`）、代码块/实现路径预览或未经工单验证的「方案预告」；制作人已拍板的硬性选择（如「不用内网穿透、用自有服务器」）可原样转述，但严禁附带总控自己的技术解读与拓扑设计。
- **协议与校验一致**：任何总控提示词、MCP 工具定义或回复通道变更必须同步保持 `@gamestudio/protocol` 中的 `auditCoordinatorBoundary` 结构性校验与 [coordinator-role-boundary.md](docs/tech/coordinator-role-boundary.md) 规范一致，且不得削弱现有调度能力。
