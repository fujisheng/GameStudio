---
status: canonical
version: 2.0
supersedes: docs/superpowers/plans/2026-12-05-phase1-core-server.md
---

# GameStudio 现行技术架构与模块索引（v2）

## 1. Monorepo 分层结构

GameStudio 采用 npm Workspaces 组织前后端与跨端外壳（`packages/*`、`apps/*`）：

| 模块路径 | 技术栈 | 核心职责 |
| :--- | :--- | :--- |
| `packages/*` | TypeScript / Zod | 共享协议 Schema（如 `@gamestudio/protocol`）、MCP 协议与跨包基础契约 |
| `apps/server` | Fastify 5.2.2 + `better-sqlite3` 11.9.1 | 控制面 API、Orca CLI 调度桥接、知识库/三账本引擎、Gate 门禁与自进化服务 |
| `apps/web` | React 19 + Vite 7.3.8 + Tailwind 4 | 极简三栏 Web 工作台，同时作为 Tauri `apps/desktop` 的 `frontendDist`（`../../web/dist`） |
| `apps/desktop` | Tauri 2.4.0 | macOS 桌面应用 `GameStudio.app`（`com.gamestudio.workbench`，默认 `1320x860`、`Overlay` 标题栏） |
| `apps/mobile` | Capacitor 7.2.0 | 移动端 PWA / 原生壳工程 |

## 2. 服务端核心引擎（`apps/server/src/`）

### 2.1 调度与长周期执行
- **总控与 Worker 调度（`services/dispatcher-service.ts`）**：接入 Orca Runtime，按 DAG 依赖拓扑调度各角色 Worker；支持模型分级（`tierT1Model` / `tierT2Model` / `tierT3Model`）、Fast Router、信任级别（`confirm_every_step | key_decisions | full_auto`）、每日预算（`dailyBudgetUsd`）与停滞超时回收（`workerStallTimeoutSec`）。
- **断点续跑与增量保护（`services/durable-execution-service.ts`）**：
  - 启动前通过 `captureGitBaseline` 采集基线 SHA（脏工作区使用无侵入 `git stash create`）；
  - 恢复中断线程时通过 `collectIncrementalWorkSummary` 注入未提交改动与 diff 统计；
  - 支持三种 Worker 重试模式：`incremental`、`escalate_t3`、`rollback_fresh`；支持对话历史无损压缩（`compactProjectHistory`）。
- **确定性 0-Token 门禁（`.gamestudio/gate.json`）**：`durable-execution-service.ts` 读取 `.gamestudio/gate.json`（最多 5 条 `{ name, command, timeoutSec }`，`timeoutSec` 限制在 `1s..30s`，默认 `25s`），产出结构化 `GateReport`（`passed | failed | skipped`）及逐条 `GateCheckItem`。

### 2.2 项目知识库与三账本体系
- **知识库扫描与关联（`services/project-knowledge-service.ts`）**：
  - 扫描根目录白名单（`AGENTS.md`、`README.md`、`GAME_DESIGN.md`、`CHANGELOG.md`）以及 `docs/`、`Docs/`、`Client/Docs/`（最大深度 `4`，上限 `200` 条）；
  - 通过 `(stat.dev, stat.ino)` 与大小写无关路径双重去重，彻底消除 macOS APFS 大小写冲突导致的重复扫描；
  - 分类规则：路径含 `design|plan|gdd|gameplay|config|balance|narrative` 归为 `design`；含 `tech|impl|arch|architecture|engineering|spec|rfc` 及 `_ledger/REPO_MAP.md` 归为 `tech`；含 `art|visual|ui-design|concept|assets|style|prompt|storyboard` 归为 `art`；含 `qa|test|verify|verification|screenshot|smoke|bug` 归为 `qa`；其余归为 `general`；
  - `parseKnowledgeFrontmatter` 解析文件开头 `--- ... ---` 中的 `status`（`canonical | draft | superseded | archived`）、`version`、`supersedes`、`superseded_by`；
  - 自动按时间窗与摘要引用绑定任务 `deliverables` 与 `referencedDocs`，通过 `buildKnowledgeIndexMarkdown` 与 `buildRoleKnowledgeContract` 注入 Agent 提示词。
- **三账本记忆（`services/project-ledger-service.ts`）**：
  - `docs/_ledger/CONSTRAINTS.md`：通过 `ensureProjectLedgers` 初始化，`appendProjectConstraint` 去重追加，刷新时保留已有内容不被覆盖；
  - `docs/_ledger/REPO_MAP.md`：由 `refreshProjectLedgers` 基于实时目录重新生成，归类为 `tech`；
  - `docs/_ledger/STATE_DIGEST.md`：仅在缺失时初始化，刷新不覆盖已有正文，供持续追踪当前状态。

### 2.3 Skill 扫描与受控自进化
- **本地 Skill 同步（`services/local-skill-scanner.ts`）**：扫描工作区 `.agents/skills/<dir>/SKILL.md`，要求首行 `---` 含 `name:` 与 `description:`，自动推断 `category` 与 `requiredLocks` 并通过 `POST /api/orca/sync-projects` 挂载到项目。
- **自进化与健康度**：支持按 `auto_heal_success | qa_fix_cycle | human_steer | milestone | manual` 触发 `/api/projects/:projectId/evolution/reflect` 生成提案，并经 `/api/evolution/proposals/:proposalId/approve|reject` 审批；`/api/skills/health` 与 `/api/skills/:skillId/status`（`active | deprecated | archived`）管理技能质量。

## 3. 核心 HTTP API 路由（`apps/server/src/http/`）

| 路由分组 | 关键端点（`routes/orca-dispatcher.routes.ts`） | 说明 |
| :--- | :--- | :--- |
| 项目与同步 | `POST /api/orca/sync-projects`、`PATCH /api/projects/:projectId` | 同步 Orca 本地仓库与 `.agents/skills`，更新项目描述等元数据 |
| 调度与恢复 | `GET /api/projects/:projectId/dispatch`、`POST .../dispatch/recover`、`POST .../dispatch/compact`、`GET .../dispatch/metrics` | 线程恢复、历史压缩与 FinOps 指标 |
| 任务重试 | `POST /api/projects/:projectId/dispatch/workers/:jobId/retry` | 支持 `incremental | escalate_t3 | rollback_fresh` |
| 知识库读写 | `GET /api/projects/:projectId/knowledge`、`/knowledge/file`、`/knowledge/raw`、`POST /knowledge/file`、`PATCH /knowledge/status` | `/knowledge/raw` 附带 `nosniff` 与 CSP 沙箱头；`middleware.ts` 支持 `?sessionToken=` 供图片直接加载 |
| 三账本接口 | `GET /api/projects/:projectId/knowledge/ledgers`、`POST .../knowledge/ledgers/refresh` | 读取或刷新 `REPO_MAP.md` 并初始化缺失账本 |
| 进化与技能 | `GET /api/evolution/proposals`、`POST .../evolution/reflect`、`POST .../approve|reject`、`GET /api/skills/health`、`PATCH /api/skills/:skillId/status` | 受控提案审批与技能生命周期管理 |

## 4. 前端三栏工作台架构（`apps/web/src/`）

| 组件 / 模块 | 职责与交互边界 |
| :--- | :--- |
| `components/AppShell.tsx` | 极简三栏容器：左侧 `252px`（`lg:w-[252px]`）项目折叠树、左下角极简头像触发器及弹出菜单、右侧受控停靠检查栏宿主 |
| `components/ProjectDispatcherChatView.tsx` | 中间纯净主会话流（极简上下文标题，禁止顶部堆叠多 Tab 或底部杂乱工具按钮） |
| `components/ProjectTaskKanbanBoard.tsx` | 项目看板视图，任务卡内嵌交付物标签、引用文档数与一键打开报告入口 |
| `components/ProjectKnowledgeBaseView.tsx` | 项目知识库双栏视图：分类过滤、“仅现行”切换、Markdown/图片预览、新建/编辑及“查看产出任务” |
| `components/ExecutionInspectorDrawer.tsx` | 右侧非遮挡停靠栏（默认 `420px`，`clampRightPanelWidth` 范围 `340..680px`；任务依赖/报告/能力包/沙箱预览），含实时日志轮询 |
| `components/StudioSettingsView.tsx` | Codex 风格 3 组 9 分类设置中心（工作台［常规、外观与排版］、AI 与调度［CLI 与模型、调度与自动化、额度与容灾］、扩展与系统［插件与扩展、多端与连接、版本与更新、账户与安全］） |
| `components/MarkdownContent.tsx` | 统一 Markdown 渲染与图片/代码块安全展示 |
| `lib/api.ts`、`lib/store.tsx`、`index.css` | 统一 HTTP/WS 客户端、全局状态管理与 Light/Dark 双主题 CSS 令牌 |
