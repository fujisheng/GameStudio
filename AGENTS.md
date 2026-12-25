---
status: canonical
version: 2.0
---

# GameStudio 项目开发指南（AGENTS）

GameStudio 是面向个人开发者与游戏研发团队的 AI Agent 原生游戏开发协同工作台（Node.js 控制面服务端 + React 三栏 Web 工作台 + Tauri 桌面端 + Orca 多 CLI 调度）。当前仓库本身作为 `GameStudio` 项目接入控制面，支持“用 GameStudio 开发 GameStudio”的自举迭代。

## 1. 必读权威文档与三账本

在拆解任务、修改代码、调整界面或执行验收前，先按以下顺序阅读现行权威资料：

1. **项目三账本（长期记忆）**：
   - [CONSTRAINTS.md](docs/_ledger/CONSTRAINTS.md) —— 架构、UI 几何、外置盘与验证硬约束（不可违背）。
   - [REPO_MAP.md](docs/_ledger/REPO_MAP.md) —— 仓库目录、关键模块与生成产物索引。
   - [STATE_DIGEST.md](docs/_ledger/STATE_DIGEST.md) —— 当前开发基线、已上线能力与下一步入口。
2. **各岗位现行（Canonical）文档**：
   - 策划产品方案：[gamestudio-product-plan.md](docs/design/gamestudio-product-plan.md)
   - 技术架构规范：[gamestudio-architecture-v2.md](docs/tech/gamestudio-architecture-v2.md)
   - 美术与 UI 设计系统：[ui-design-system.md](docs/art/ui-design-system.md)（参考图见 `docs/art/ui-reference/`）
   - QA 验收基线：[verification-baseline.md](docs/qa/verification-baseline.md)

> 说明：`docs/superpowers/specs/2026-12-05-*` 与 `docs/superpowers/plans/2026-12-05-*` 均已标注 `status: superseded`，仅作 Phase 1 历史溯源，不作为当前 UI 布局与接口实现的直接约束。

## 2. 仓库工作区与常用命令

- **Workspaces**：`packages/*`、`apps/*`（重点包括 `apps/server`、`apps/web`、`apps/desktop`、`apps/mobile`）。
- **核心技术栈**：Fastify 5.2.2 + `better-sqlite3` 11.9.1、React 19 + Vite 7.3.8 + Tailwind 4、Tauri 2.4.0、Capacitor 7.2.0、Vitest。
- **常用构建与验证命令**（必须指定外置盘 `TMPDIR`）：

```bash
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run build
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm test
```

## 3. 本机环境与外置盘硬约束

- 所有构建临时文件、Tool 缓存、服务端运行数据与发版/截图产物均落盘在 `/Volumes/FData`，禁止把重型缓存写入系统盘 `/tmp`：
  - `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio`
  - 控制面数据目录：`STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData`
  - 截图、测试产出与安装包：`artifacts/`（已被 `.gitignore` 忽略，正式参考图拷贝至 `docs/art/ui-reference/`）
- 本地默认控制面地址：`http://127.0.0.1:3900`（本地开发常用管理口令由启动环境 `STUDIO_ADMIN_PASSWORD` 指定）。

## 4. 岗位交付契约与门禁

- **策划（design）**：输出完整规格、状态流转与优先级拆解，写至 `docs/design/` 并使用 `status: canonical / draft` Frontmatter 标注生命周期。
- **程序（tech）**：先对照 `CONSTRAINTS.md` 与 `REPO_MAP.md` 再编码；改动需保持 `npm run build && npm run typecheck && npm test` 全绿，并将技术方案或变更说明落盘到 `docs/tech/`。
- **美术 / UI（art）**：严格遵循 Multica UI v2 规范（`docs/art/ui-design-system.md` v5.0）：外层安静底框 + 单一可折叠 `V1Sidebar 246px`（拖拽 `200..320px` / 折叠 `52px`，含顶部 Project Switcher Popover 与 `44px` 底脚）+ `AppShellCard` 主画布（`≥1120px` / `≥78%` @ `1440×900`，统一 `48px` `PageHeader`）+ 按需 `RightDockHost`（冷启动默认关闭，`340..680px` 并排不遮挡）+ 单层 `V1SettingsSidebar`（4 组 12 分类，含 v3.1 能力矩阵）；移动 `390×844` 采用 `44px` 项目切换胶囊 + Bottom-Sheet 切换器 + 4-Tab（收件箱/看板/会话/预览）+ `更多` 锚定浮层；默认 Multica Light/Dark OKLCH（共 34 套主题）+ 24 款几何头像 + `.gs-ring-hairline` 细线；禁止硬编码 hex 及旧文案（`团队与机器人`、`143/144`、标题行 `项目总管`/`添加` 芯片）；修改后保留 Light/Dark 截图并运行 `scripts/verify-ui-v3-visual.mjs` 与 `npm run verify:ui-real` 验收。
- **QA（qa）**：除自动化单测外，针对服务端 API 与 Web 界面执行真实请求与 Playwright 浏览器断言（确认控制台 `0` error），验收报告写入 `docs/qa/`。
- **TDD 开发闭环**：新增功能与 Bug 修复严格遵循 Red -> Green -> Refactor 流程：先编写复现失败的单元测试/集成测试并确认红灯（RED），再编写最小实现使测试转绿（GREEN），最后运行全仓回归门禁。
- **确定性门禁**：项目根 `.gamestudio/gate.json` 定义每次代码任务收尾时的零 Token 快速门禁命令，任何改动均不得破坏门禁。
