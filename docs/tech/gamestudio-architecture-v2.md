---
status: canonical
version: 2.0
supersedes: docs/superpowers/plans/2026-12-05-phase1-core-server.md
---

# GameStudio 现行技术架构与模块索引（v2）

## 1. Monorepo 分层结构

GameStudio 采用 npm Workspaces 组织前后端与跨端外壳（`packages/*` 3 项、`apps/*` 7 项，另有 `native/` 与 `plugins/`）：

| 模块路径 | 技术栈 | 核心职责 |
| :--- | :--- | :--- |
| `packages/protocol` | TypeScript / Zod | 共享领域模型、调度状态机、插件清单、头像/总控边界审计与更新清单 Schema |
| `packages/studio-mcp` | TypeScript | Stdio MCP 服务、`gs-org` 与 `gs-preview` CLI 桥接 |
| `packages/browser-cli` | TypeScript | 零 MCP 税内置浏览器 CLI（`gs-browser`） |
| `apps/server` | Fastify 5.2.2 + `better-sqlite3` 11.9.1 | 控制面 API、48 个唯一迁移（`001..048`）、ACP 调度、组织协作、统一插件宿主、知识库/三账本与热更分发 |
| `apps/web` | React 19 + Vite 7.3.8 + Tailwind 4 | **v8.0 / R7 7 域 `3+1` 全出血工作台**（34 套 Multica OKLCH 主题、36 款风格 A 职业正圆头像、38 款开源自宿主字体） |
| `apps/desktop-electron` | **Electron 45.8.2** | 现行桌面主壳（`com.gamestudio.workbench`）：原生直渲浏览器、N-API Unity 零拷贝表面 `gs_unity_surface.node`、纯 Node Minisign Ed25519 更新器 |
| `apps/desktop` | Tauri 2.4.0（已废弃遗壳） | 历史回滚遗壳，**计划于架构治理 Wave 2 正式退役**，不再作为现行主壳或打包入口 |
| `apps/mobile` | Capacitor 7.2.0 | Android / iOS 原生壳（L1 Web OTA 10s 回滚 + L2 Android `FileProvider` 升级，OTA `minNativeVersion=0.5.0`） |
| `apps/runner` | TypeScript / Node.js | 远程/本地 Runner Agent 与原生 CLI 执行器适配 |
| `apps/relay` | TypeScript / `ws` | 轻量自建外网 WSS 中转服务（GSRB v2 二进制隧道，无未用 `zod` 依赖） |
| `native/unity-bridge` & `plugins/gs.browser` | ObjC++ / C++ / JSON | 跨平台 Unity 原生桥接源码与内置浏览器声明式清单 |

## 2. 服务端核心引擎（`apps/server/src/`）

### 2.1 ACP 调度、长周期执行与组织协作
- **自研 ACP 调度引擎（`scheduling/`）**：`SchedulingOrchestrator`、`SchedulingEngine`、`AcpRuntimeDriver`、`AcpProviderRegistry`、`WorktreeManager`、`MergeQueueService` 与 `SchedulingMcpGateway`，支持隔离 Git Worktree、前置依赖锁集屏障与模型池/标签调度（迁移 `046`）。
- **总控与 Worker 调度（`services/dispatcher-service.ts`）**：按 DAG 拓扑调度各角色 Worker，支持能力矩阵、信任级别、每日预算与停滞超时回收。
- **多成员组织协作（`org/`）**：支持独立 `BotTurnPool` / `BotTurnRunner`、`OrgGraphService`、`MemberReadContextGateway`、`OrgAutomationService`、外部渠道适配与跨项目工作室成员；迁移 `047` 增加工作项生命周期阶段，迁移 `048` 增加用户职位头衔 `roleTitle`。
- **断点续跑与确定性门禁（`services/durable-execution-service.ts`）**：基线采集、增量工作摘要、`incremental / escalate_t3 / rollback_fresh` 重试、历史压缩，以及 `.gamestudio/gate.json` 0-Token 快速门禁。

### 2.2 统一插件宿主与更新分发
- **插件宿主（`plugins/`）**：通过 `StudioPluginHost` 统一装配工具、游戏预览（Unity 实时预览 / Web 预览）与 6 项 `markdown_renderer` 内容渲染插件，共 **9 项内置插件** 持久化于 SQLite `studio_plugins`（无损迁移旧 `gamestudio_markdown_plugins_v1`）。
- **更新分发（`/api/updates/*`）**：支持局域网控制面（`LanHttp`）、自有 HTTPS 镜像与 GitHub Releases 三源优先级解析、Ed25519 + SHA-256 校验与服务端同步（见 [update-distribution-architecture.md](update-distribution-architecture.md)）。

### 2.3 项目知识库、三账本与自进化
- **知识库扫描与关联（`services/project-knowledge-service.ts`）**：`(stat.dev, stat.ino)` 与大小写无关路径双重去重，`parseKnowledgeFrontmatter` 解析 `status / version / supersedes / superseded_by`，并支持按任务绑定交付物。
- **三账本记忆（`services/project-ledger-service.ts`）**：`CONSTRAINTS.md`（不可压缩硬约束）、`REPO_MAP.md`（实时活地图）、`STATE_DIGEST.md`（现状摘要）。
- **Skill 扫描与自进化（`services/local-skill-scanner.ts`）**：同步 `.agents/skills/<dir>/SKILL.md` 并支持反思提案审批与技能健康度管理。

## 3. 核心 HTTP / RPC API 路由（`apps/server/src/http/`）

| 路由分组 | 关键端点 | 说明 |
| :--- | :--- | :--- |
| 健康与聚合 | `GET /healthz`、`GET /api/studio/overview`、`GET /api/search` | 构建漂移探针、全局/单项目脉搏与跨项目全文搜索 |
| 项目与调度 | `POST /api/orca/sync-projects`、`GET /api/projects/:projectId/dispatch`、`POST .../workers/:jobId/retry` | 同步本地仓库与 Skills、任务调度、恢复与 FinOps 指标 |
| 组织与线程 | `/api/projects/:projectId/org/*` | 成员档案、多线程创建/归档/恢复、提案审批与消息总线 |
| 插件与浏览器 | `/api/plugins/*`、`/agent/browser/rpc`（含 `0600` Unix Socket） | R7 统一 9 插件管理与 `gs-browser` 零 MCP 税 RPC |
| 更新分发 | `/api/updates/status`、`/api/updates/desktop/:target/:arch/:ver`、`/api/updates/mobile/manifest.json`、`POST /api/updates/sync-github` | Electron / Capacitor 同构清单托管与 GitHub 同步 |
| 知识库与三账本 | `GET/POST /api/projects/:projectId/knowledge*`、`/knowledge/raw`、`/knowledge/ledgers*` | `/knowledge/raw` 附 `nosniff` 与沙箱 CSP 头 |
| 进化与技能 | `GET /api/evolution/proposals`、`POST .../approve|reject`、`GET /api/skills/health` | 受控提案审批与技能生命周期管理 |

## 4. 前端 v8.0 / R7 7 域 `3+1` 工作台架构（`apps/web/src/`）

| 组件 / 模块 | 职责与交互边界 |
| :--- | :--- |
| `components/AppShell.tsx` & `components/v3/shell/*` | 全出血 `3+1` 容器：Col 1 `PrimaryIconRail`（`52/180px` 右缘拖拽无折叠钮、左上「全部项目」`WorkspaceScope` 切换、7 核心域、底部单头像菜单）、Col 2 `Col2DomainHost` + `ContextualMasterListShell`（`260px` 禁折叠仅可拖；全宽看板与创意工作室声明式无 Col 2）、`MobileShell`（`390×844` 5-Tab 底栏） |
| `components/v3/comm/` & `UnifiedChat*` | Orca 机器人会话树（`40×40px` 头像 + 右侧展开箭头）、`36×36px` 正圆聊天流真实身份、内联 `SupervisorBriefCard`、单 `[+]` 输入框与右缘 `16px` 刻度大纲 |
| `components/v3/board/` & `docs` | 独立「任务」主从详情与独立全宽 4 列「看板」（无 `needs_you` 列与已完成折叠条）；纯化「文档」（单筛选 + 全组默认折叠，零任务报告） |
| `components/right-dock/RightDockHost.tsx` | **方案 A 按需辅助面板（Col 4）**：冷启动关闭，打开 `400px`（`320..680px`，Win 无框下限 `340px`），收起态 Col 3 仅留单 `[◫]`，展开态附 `36px` 纯 A 类独立工具轨（内置浏览器 / 游戏预览 / 连接器），完整注册 20 类内置 Pane |
| `components/StudioSettingsView.tsx` & `lib/settings-catalog.ts` | **R7 3 组 12 分类设置中心**（偏好 / AI 与团队 / 扩展与系统）与统一 9 插件 `PluginStoreSection`（清除 `proMode` 与死开关） |
| `lib/themes.ts`、`lib/font-catalog.ts`、`styles/` | 34 套 Multica OKLCH 主题（`multica-tokens.css`）、38 款开源自宿主字体（`fonts.css`）、36 款风格 A 统一职业正圆头像（`public/avatars/studio-a/`）、`layout-3plus1.css`、`auto-hide-scrollbars.css`、`mobile-v2.css` |
