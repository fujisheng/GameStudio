---
status: canonical
version: 2.0
---

# GameStudio 项目开发指南（AGENTS）

GameStudio 是面向个人开发者与游戏研发团队的 AI Agent 原生游戏开发协同工作台（Node.js 控制面服务端 + React 7 域 `3+1` Web 工作台 + Electron 桌面端 + Orca / ACP 多 CLI 调度）。当前仓库本身作为 `GameStudio` 项目接入控制面，支持“用 GameStudio 开发 GameStudio”的自举迭代。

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

- **Workspaces**：`packages/*`（`protocol`、`studio-mcp`、`browser-cli`）、`apps/*`（`server`、`web`、`desktop-electron`、`mobile`、`runner`、`relay`；旧 Tauri 2.4 遗壳 `apps/desktop` 计划于 Wave 2 正式退役）。
- **核心技术栈**：Fastify 5.2.2 + `better-sqlite3` 11.9.1、React 19 + Vite 7.3.8 + Tailwind 4、**Electron 45.8.2**、Capacitor 7.2.0、Vitest（基线 `379` 个测试文件 / `2,505` 个用例，架构治理波次推进中可能动态变化）。
- **常用构建与验证命令**（必须指定外置盘 `TMPDIR`）：

```bash
node scripts/check-migrations.mjs
node scripts/sync-versions.mjs --check
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run build
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm test
npm run verify:ui-static
npm run verify:ui-selftest
npm run verify:ui-real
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
- **美术 / UI（art）**：严格遵循 **v8.0 / R7 7 域 `3+1` 空间架构 + Style v4**（`docs/art/ui-design-system.md` v8.0）：Col 1 `col1-rail`（默认 `52px`，右缘 `col1-resize-handle` 拖拽 `52↔180px`、无折叠钮、默认值由 `settings-rail-default-mode` 控制；左上「全部项目」`WorkspaceScope` 切换 + 7 核心域 + 底部单头像触发器 `account-menu-trigger`）+ Col 2 `col2-list`（`260px`，`220..320px`，R5 禁折叠仅可拖；全宽看板与创意工作室声明式无 Col 2）+ Col 3 `col3-canvas` 主画布（`1440×900` 默认 `1128px / 78.3%`，显式 `h-[48px]` `PageHeader`，收起态右上仅单 `[◫]` 切换钮）+ Col 4 `col4-dock` / `RightDockHost` 方案 A 按需辅助面板（冷启动关闭，`320..680px`，Win 无框下限 `340px`，最右附 `36px` 纯 A 类独立工具轨 `right-dock-tool-rail`，20 类内置 Pane，禁用方向性文案）；设置中心采用 **R7 3 组 12 分类**（偏好 / AI 与团队 / 扩展与系统）与 **统一 9 插件服务端持久化**（SQLite `studio_plugins`）；移动 `390×844` 采用 **Mobile v9.0** `48px + env(safe-area-inset-top)` 单顶栏 + **4-Tab 底栏**（沟通［冷启动默认］/ 收件箱［唯一琥珀数字角标］/ 项目 / 我）+ 单页推入栈（沉浸态自动隐藏底栏，已退役 `MobileMorePopover` 与 `MobileStudioPagesList`）+ 单一 LIFO `MobileHyperlinkSheet`；默认 Multica Light/Dark OKLCH（34 套主题）+ **36 款风格 A 统一职业正圆头像**（`apps/web/public/avatars/studio-a/`，人机通用）+ 38 款开源自宿主字体 + `.gs-ring-hairline` 细线；禁止硬编码 hex 及旧文案（`团队与机器人`、`143/144`、标题行 `项目总管`/`添加` 芯片、旧称 `创作工作室`）；修改后保留 Light/Dark 截图并运行 `npm run verify:ui-static`（8 项静态门禁 0 hits）、`npm run verify:ui-selftest` 与 `npm run verify:ui-real` 验收。
- **QA（qa）**：除全量自动化单测（基线 `379` 个测试文件 / `2,505` 个用例，随治理波次动态变化）外，针对服务端 API 与 Web 界面执行真实请求与无头 Chromium 断言（`1440×900` / `1280×800` / `390×844`、`verify:ui-static` 0 hits、`0 console errors`），验收报告写入 `docs/qa/`。
- **TDD 开发闭环**：新增功能与 Bug 修复严格遵循 Red -> Green -> Refactor 流程：先编写复现失败的单元测试/集成测试并确认红灯（RED），再编写最小实现使测试转绿（GREEN），最后运行全仓回归门禁。
- **确定性门禁**：项目根 `.gamestudio/gate.json` 定义每次代码任务收尾时的零 Token 快速门禁命令，任何改动均不得破坏门禁。
