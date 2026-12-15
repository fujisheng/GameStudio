---
status: superseded
version: 1.0
superseded_by: docs/design/gamestudio-product-plan.md
---

# GameStudio 架构与产品设计文档

> **文档状态**：定稿（已完成实现视角评审与关键取舍确认，待制作人最终审批）  
> **日期**：2026-12-05  
> **目标路径**：`docs/superpowers/specs/2026-12-05-gamestudio-design.md`  
> **目标受众**：全栈与分布式系统实现工程师、Agent 编排开发团队、产品制作人  

---

## 1. 背景、定位与核心价值（Intent & Why）

### 1.1 问题与痛点
现代游戏研发横跨策划、程序、UI/3D 美术、数值调优、QA 自动化与上线运营。当前单人开发者或小团队借助 AI CLI（如 Claude Code、Codex、OpenCode、Antigravity 等）辅助开发时，存在四个显著痛点：
1. **协同碎片化**：需要同时开多个终端或聊天窗口分别指挥不同 CLI，上下文靠人工复制粘贴，极易失真或遗漏。
2. **缺乏全局态势感知**：看不到多任务、多阶段的整体研发进度、依赖阻塞关系以及真正需要人拍板的“卡点”。
3. **重度引擎与工具链冲突**：真实游戏工程（如 Unity）包含大体积 `Library/` 缓存、二进制 `.unity`/`.prefab`/`.xlsx` 资源以及串行限制的编辑器桥接工具（如 Named Pipe 通信的 `unitycli`），盲目并行会直接引发工程损坏、导出覆盖或连接掉线。
4. **多项目并行失控**：同时推进多个游戏项目（例如同时开发/维护 `FrostTD`、`StarDrifter`、`TacticsDemo`）时，环境路径、Skill 规范、独占资源锁和待办审批混杂在一起，离开电脑就无法把控节奏。

### 1.2 核心定位（制作人视角）
GameStudio 是一个**面向游戏全生命周期研发的轻量级人机协同控制中台与多 CLI 编排工作室**。

核心体验围绕**制作人视角**设计：
> **提想法与目标 → 在统一看板上看全局进度、依赖与卡点 → 只在关键质量闸门（Gate）看实际效果拍板 → 需要微调或排障时点进任意具体 Agent 直接对话。**

### 1.3 组织演进路径：单人虚拟团队 → 多人混编团队
- **Phase 1 聚焦**：“**1 个真人制作人 + 全 Agent 虚拟团队 + 多项目并行**”。把一个人管理一支多职能 Agent 团队从立项、策划、程序、美术到 QA 的闭环体验做到极致。
- **统一成员模型（Member-First）**：系统底层不将“人”和“Agent”割裂成两套系统，而是抽象为统一的 `Member` 席位（`kind: human | agent | pipeline`）。随着团队扩展，任意岗位席位（如美术主管、客户端程序、QA）都可以无缝从 Agent 替换为真人账号，或形成人机混编小组，核心看板、任务流转与通信协议无需重构。

### 1.4 真实落地锚点（基于 FrostTD 真实技术栈）
GameStudio 底座保持**引擎无关**，但 Phase 1 必须直接能跑通真实商业/中重度 Unity 工程的研发工作流（以 `/Volumes/FData/FrostTD` 为标杆）：
- **工程形态**：Unity C# 客户端（2850+ 脚本）、`Server/`（UGS 排行榜等）、`Product/`（Firebase / Google Play / MaxSDK）、`Art/`（`.blend` / `.psd` / UV 贴图），跨 **macOS + Windows** 双平台开发与验证。
- **现有工作流与 Skill 链**：
  - 策划与数值：`xlsx-cli`、`config-manager`、`export_config`、`level-tuning-agent` + `battle_sim` 心流模拟调优。
  - UI 美术与预制体：`fui-cli`（HTML 原型 → `bbox-review.html` 人工框选确认 → Codex `imagegen` 生图/修补 → `ui.web_to_ugui_prefab` 生成 Prefab）。
  - 程序开发与编译验证：`create-ability`、`create-module`、`verify`（调用 `unitycli` 刷新工程并轮询 `editor.status` 与 Console/Editor.log，禁止绕过 Unity 跑 `dotnet build`）。
  - 自动化 QA 与效果验收：`unity-ui-automator`（从 `Launcher` 启动场景真实点击、`ui_list_open_views` 状态回读、`compressed_screenshot` 截图，且受限于 Named Pipe 稳定性必须严格串行）。
  - 磁盘与产物治理：构建副本、Profiler 捕获与隔离缓存强制写入外置盘（如 `/Volumes/FData/.../artifacts` 与 `MacStorage/Caches`），阶段结束清理可重建缓存，保护系统盘不被撑爆。

---

## 2. 目标、非目标与反目标（Goals / Non-Goals / Anti-Goals）

### 2.1 Goals（核心目标）
1. **超轻量 NAS 服务端**：单 Docker 容器（支持 `linux/amd64` 与 `linux/arm64`）+ 嵌入式 SQLite（WAL 模式）+ NAS 本地磁盘产物存储，常驻内存目标 **50–80MB**，零外置 PostgreSQL/Redis 依赖；同时支持个人在无 Docker 环境下本机一条命令启动。
2. **移动端优先的响应式 Web PWA**：手机浏览器即可查看跨项目待办闸门与卡点、预览截图/Markdown/战斗报告/HTML 页面并一键通过或打回、点进任意具体 Agent 实时收发消息；桌面端提供完整三栏工作台、任务树/DAG 视图与配置管理。
3. **多项目并行开发**：支持同一台或多台 Mac/Windows 工作站同时挂载多个逻辑项目，实现项目级工作区/锁/Skill 隔离 + 跨项目全局制作人收件箱 + 跨项目共享 Skill/角色模板复用 + 按项目优先级的资源与并发调度。
4. **独立轻量跨平台 Runner 执行层（借鉴 MIT `stablyai/orca` 多 CLI 驱动设计）**：Mac、Windows 与未来 Linux 构建节点运行纯 Node.js 轻量守护进程，通过出站 WebSocket 反向连接 NAS（开发机无需公网 IP）。Runner 通过可插拔 `ExecutionAdapter`（Phase 1 主力为 `NativeCliAdapter`）直接拉起、流式读取、续聊并原生强杀各 CLI 子进程（`claude`、`codex`、`opencode`、`antigravity` 等），**零 Electron 桌面强依赖，同时保留未来挂载可选 `OrcaDesktopAdapter` 的扩展口**。
5. **服务端中转的跨 CLI 结构化协作**：所有启动的 Agent 通过 Runner 本地 Loopback 桥自动挂载统一的 `studio-mcp`（并配发伴生 `studio-cli`），实现跨 CLI 类型（如 Codex、OpenCode、Antigravity、Claude）、跨机器（Mac ↔ Windows）、跨人机（Agent ↔ 真人）的任务拆解、提问答复、卡点上报、产物交付与独占资源锁。

### 2.2 Non-Goals（Phase 1 明确不做）
- **不自研大模型调度循环或重写 CLI Agent**：不直接接管 LLM API 替代 Codex/Claude/OpenCode 等现有工具链，保留用户既有订阅与内置工具（如 Codex `imagegen`）。
- **不在 Phase 1 Web 端内嵌完整交互式 PTY / `xterm.js` 终端**：手机小屏操作全屏 TUI 体验极差；结构化事件流（思考摘要、工具调用、修改文件与实时回复）已足够支撑看板监控、闸门拍板与随时插话纠偏。
- **不在 Phase 1 硬编码上线发行与商业化运营台**：Google Play / App Store / Steam 提审、买量归因、线上活动 GM 后台、崩溃告警中心不写入 Phase 1 核心代码（留待 Phase 3 以标准 Skill/Plugin 包接入）。
- **不在 Phase 1 实现复杂企业级身份与计费系统**：不做 SSO/LDAP/多租户计费；Phase 1 使用 Studio 管理员口令 + 会话 Cookie + Token 鉴权，但在数据库 Schema 中从第一天起预留 `users` 表与权限映射字段以支持 Phase 2 平滑升级。

### 2.3 Anti-Goals（必须避免的失败模式）
- **禁止“组织架构拟人化”**：不允许创建十几个常驻空转的“策划主管 Agent / 程序主管 Agent / QA 主管 Agent”互相层层传话、空耗 Token 与放大上下文失真。**岗位是可组合的 Role Profile 模板，“主管”体现在派发/审核权限与工作流阶段**，执行节点按任务需要拉起、完成即释放或休眠。
- **禁止 Agent 之间无边界自由群聊**：所有跨成员通信必须绑定具体任务与结构化消息类型（提问/交接/变更/升级），并强制设置自动往返上限，避免两个 Agent 互相礼貌客套或争执陷入死循环。
- **禁止对重型引擎工程暴力复制 Worktree**：禁止对含几十 GB `Library/` 和二进制场景/Prefab 的 Unity 工程默认开启多个独立 Git Worktree，必须通过工作区策略与两级资源锁精准协调“并行编辑”与“串行编辑器验证”。
- **禁止把卡点埋在长日志里**：需要人类决策或环境阻塞的情况绝不能只输出在终端文本末尾等待人去翻日志，必须结构化写入 `blockers` 并推送到制作人收件箱。

---

## 3. 方案对比与最终选型（Approaches & Selection）

在确定当前方案前，结合开源 `stablyai/orca`（MIT 协议）的实测能力，对 5 条技术路线进行了评估与取舍：

| 候选方案 | 核心机制 | 优点 | 短板 / 淘汰原因 |
| :--- | :--- | :--- | :--- |
| **排除项：直连 LLM API 自研 Agent** | Server 端直接调用各模型 API 自己实现文件读写与工具循环 | 完全脱离第三方 CLI | 丧失 `imagegen` 等特定 CLI 工具链、无法复用个人现有 CLI 订阅、本地 Unity/Blender 工具对接成本极高。 |
| **候选 1：PTY 远程终端底座（“Web 版 Orca”）** | Runner 用 `node-pty` 托管交互式终端，Web 端用 `xterm.js` 透传 | 接入新 CLI 零适配成本 | **手机端操作 TUI 极痛苦**；很难可靠判断 Agent 是等待输入、工具运行中还是已报错卡死；`node-pty` 在 Mac/Win 上有原生编译分发坑。 |
| **候选 2：黑盒调用原版 Orca CLI (`1.4.285`)** | Runner 直接调用宿主机 `orca agent launch` / `agent read` / `orchestration send` | 复用现成桌面端与会话管理 | 实测发现 `agent launch` 无 `--env`/`--mcp-config`/`--skills-dir` 透传且无法在 `shared_locked` 仓库里做隔离注入；`--surface chat` 无 CLI 强杀命令；`agent read` 需轮询同步且强绑定每台工作站安装 Orca 桌面端。 |
| **候选 3：重 Fork 或极薄 Fork `stablyai/orca`** | 将 GameStudio 改入 Electron 仓库，或自维护 Mac/Win 双端定制版 Orca | 保留桌面 Orca 原生标签页体验 | 上游迭代快（v1.4+），长期合并冲突成本高；每台开发机/团队成员都需安装维护私编译的 Mac/Win 双端客户端，团队推广和无头服务器部署受阻。 |
| **最终选定：轻量控制面 + 独立反向 Runner（借鉴 MIT `stablyai/orca` 驱动的 `NativeCliAdapter`）+ `studio-mcp`** | **保持独立仓库与极轻 NAS 控制面，将开源 Orca 中经过实战验证的各 CLI 启动参数、JSONL 流解析与 Session Resume 机制抽取/适配进纯 Node.js `NativeCliAdapter`** | **原生进程级环境变量与 Skill 沙箱隔离、真·实时 JSONL 流推送、100% OS 进程树硬杀/中断转向、零 Electron 分发门槛、天然支持未来无头 Linux/GPU 节点** | 执行出的 Agent 不再直接挂进原版 Orca 桌面端标签页（统一在 GameStudio Web/PWA 内观摩与对话；若未来需要仍可通过 `ExecutionAdapter` 挂载可选 `OrcaDesktopAdapter`）。 |

**为什么“独立架构 + 借鉴 MIT Orca 驱动层”是当前最优解**：
1. 既吸收了 `stablyai/orca` 对 `claude`、`codex`、`opencode` 等多 CLI 的命令旗标、结构化事件与 Session 续聊实战经验，又彻底甩掉了 Electron 打包分发与上游合并包袱；
2. 跑通了所有在原版黑盒 CLI 下受限的关键体验：**真正零延迟的流式对话气泡、手机一键强停（进程树 Kill）或中断转向、以及多并发共享 Unity 仓库时的彻底隔离**。

---

## 4. 系统总体架构与技术栈

### 4.1 总体拓扑架构

```text
  ┌─────────────────────────────────────────────────────────────────────┐
  │                 手机 / 桌面浏览器 (Responsive Web PWA)               │
  │   · 跨项目制作人收件箱（待批闸门 / 卡点告警）                            │
  │   · 多项目看板 & 任务 DAG   · 图片 / Markdown / 沙箱 HTML 预览拍板     │
  │   · 点进任意具体 Agent 实时聊天   · Runner 与资源锁状态监控            │
  └──────────────────────────────────▲──────────────────────────────────┘
                                     │ HTTPS REST + WebSocket (Cookie 鉴权)
                                     ▼
  ┌─────────────────────────────────────────────────────────────────────┐
  │              GameStudio Server（NAS 单 Docker 容器 / 本机）          │
  │  ┌──────────────┐ ┌──────────────┐ ┌──────────────┐ ┌────────────┐ │
  │  │ 任务与 DAG   │ │ 两级资源锁   │ │ 统一消息路由 │ │ 产物存储与 │ │
  │  │ 调度状态机   │ │ 与等待队列   │ │ & 防循环守卫 │ │ 沙箱网关   │ │
  │  └──────┬───────┘ └──────┬───────┘ └──────┬───────┘ └─────┬──────┘ │
  │         └────────────────┴────────────────┴───────────────┘        │
  │               SQLite (WAL) + /data/artifacts + /data/skills         │
  └──────────────────────────▲─────────────────────────▲────────────────┘
                             │ 出站反向 WebSocket       │ HTTPS Multipart
            ┌────────────────┴───────────┐             │ (大产物/截图上传)
            │                            │             │
            ▼                            ▼             │
  ┌──────────────────────────┐  ┌──────────────────────────┐
  │ Mac Studio Runner        │  │ Windows Studio Runner    │
  │ · NativeCliAdapter       │  │ · NativeCliAdapter       │
  │   (借鉴 MIT Orca 驱动)   │  │   (借鉴 MIT Orca 驱动)   │
  │ · Loopback 桥 (:3910)    │  │ · Loopback 桥 (:3910)    │
  │ · 角色 Skill 沙箱同步     │  │ · 角色 Skill 沙箱同步     │
  │ · Git 分支同步 (studio/*) │  │ · Git 分支同步 (studio/*) │
  │ · 多项目本地路径映射：     │  │ · 多项目本地路径映射：     │
  │   - FrostTD (/Volumes/..)│  │   - FrostTD (D:\Work\..) │
  │   - StarDrifter (...) │  │   - TacticsDemo (...)      │
  └────────┬─────────▲───────┘  └────────┬─────────▲───────┘
           │         │ MCP/CLI 仅连本地   │         │
           ▼         │ 127.0.0.1:3910    ▼         │
    [各 Agent CLI 子进程]          [各 Agent CLI 子进程]
    (Claude/Codex/OpenCode/Antigravity + unitycli/xlsx-cli)
```

### 4.2 技术栈选型（全栈 TypeScript Monorepo）
- **运行时与包管理**：`Node.js 22 LTS` + `pnpm` Workspaces。全栈统一 TypeScript，使 `packages/protocol` 中的 Zod Schema 与状态机类型在 Server、Web、Runner、MCP Server 之间 100% 共享，零跨语言协议漂移。
- **NAS 服务端 (`apps/server`)**：`Fastify`（或 `Hono` on Node HTTP）+ `ws`（WebSocket 控制面）+ `better-sqlite3`（WAL 模式 + 自动备份）+ 静态托管编译后的前端产物。内存占用实测区间可控在 50–80MB，支持单 Docker 镜像（`linux/amd64` + `linux/arm64`）与本机直启。
- **Web / 手机 PWA (`apps/web`)**：`React 19` + `Vite` + `Tailwind CSS` + `vite-plugin-pwa`（支持 iOS/Android 添加主屏幕、离线壳与快捷角标通知）。
- **跨平台执行节点 (`apps/runner`)**：纯 Node.js TypeScript 守护进程（**零 C++ 原生编译依赖、零 Electron**，无需 `node-pty`），内置 `NativeCliAdapter` 直接 `spawn`（`shell: false`）并流式解析各 CLI 子进程输出、通过进程组实现跨平台硬强杀（macOS/Linux `SIGTERM->SIGKILL` / Windows `taskkill /T /F`）；内置本地 Loopback HTTP 桥（默认 `http://127.0.0.1:3910`，若主机启用 WSL 代理则支持按配置绑定 WSL 宿主机网桥地址）以及 `studio/*` Git 同步模块，支持 macOS `launchd` 与 Windows `Task Scheduler` 自启。
- **协作桥接 (`packages/studio-mcp`)**：基于 `@modelcontextprotocol/sdk` 实现标准 stdio MCP Server，并同包导出伴生命令行 `studio-cli`（供无法注入 MCP 或需要在 Bash/PowerShell 脚本中直接上报状态的场景复用）。**所有 `studio-mcp` / `studio-cli` 请求只连本地 Runner Loopback 桥**，由 Runner 复用已鉴权的 WebSocket 通道与 NAS 通信或直传 Multipart 产物，Agent 侧永远不直接访问 NAS URL 或处理外网 TLS/Tunnel 鉴权。

### 4.3 Monorepo 目录规划（设计蓝图）

```text
GameStudio/
├── apps/
│   ├── server/          # NAS 控制面（API、WS Hub、调度器、锁引擎、SQLite、Artifact 网关）
│   ├── web/             # 响应式 Web & Mobile PWA
│   └── runner/          # Mac/Win 轻量守护进程（ExecutionAdapter/NativeCliAdapter、Skill同步、Git同步、心跳）
├── packages/
│   ├── protocol/        # 共享 Zod Schema、WS/REST/MCP 契约、状态机校验规则
│   └── studio-mcp/      # studio-mcp Server + studio-cli 命令行工具
├── docker/              # 多架构 NAS Dockerfile 与 docker-compose.yml 示例
└── docs/
    └── superpowers/specs/
```

---

## 5. 核心领域模型与 SQLite 数据架构

所有持久状态均存于 NAS 单库 `/data/gamestudio.db`（开启 `PRAGMA journal_mode = WAL;` 与 `PRAGMA foreign_keys = ON;`）。以下定义 10 组核心领域实体、关键字段与行为规则。

### 5.1 鉴权与用户 (`users`, `sessions`, `runner_tokens`)
- **`users`**：`id`, `username`, `display_name`, `role` (`admin|producer|member`), `password_hash`, `is_active`, `created_at`。
  - *Phase 1 行为*：系统初始化创建单一默认管理员账号（口令通过环境变量 `STUDIO_ADMIN_PASSWORD` 或首次向导设置），保留完整 `users` 表结构以便 Phase 2 无痛启用多用户注册与 RBAC。
- **`sessions`**：`id`, `user_id`, `token_hash`, `expires_at`, `user_agent`, `created_at`（HttpOnly SameSite=Lax Cookie 承载）。
- **`runner_tokens`**：`id`, `name`, `token_hash`, `runner_id` (nullable until registered), `revoked_at`, `created_at`（Runner 首次配对后持久化凭证）。
- **作用域运行令牌（`task_token`，无状态 HMAC-SHA256 签名）与 `runId` 隔离**：由 Server 在派发 `task_runs` 时生成 128 位随机 `runId`（UUID）并签发绑定 `{ projectId, taskId, runId, memberId, roleProfileId, exp }` 的 `task_token`。Runner 仅在本地内存中保存 `runId -> { taskToken, projectId, taskId, memberId, permissions, revoked }` 映射，拉起 CLI 子进程时通过**进程环境变量（`STUDIO_RUN_ID`, `STUDIO_BRIDGE_URL`, `STUDIO_SKILLS_DIR`）与任务提示词双路注入**不可预测的 `runId`（**严禁将 `task_token` 写入 Git 仓库或提示词**）；Agent 调用本地 `studio-mcp` 携带 `runId`，Runner 校验归属并附加签名 `task_token` 经 WS 转发给 NAS。Run 结束或取消后立即吊销映射。

### 5.2 多项目与节点映射 (`projects`, `runner_project_bindings`)
- **`projects`**：
  - `id` (UUID), `slug` (唯一短标识如 `frost-td`), `name`, `description`
  - `engine_type` (`unity|unreal|godot|web|custom`)
  - `priority` (`1..100`，默认 `50`；全局并发/共享资源紧张时高优先级项目优先出队)
  - `status` (`active|paused|archived`；`paused` 项目冻结新任务派发但不取消已运行中的 Run)
  - `default_workspace_mode` (`shared_locked|git_worktree`)
  - `base_branch` (默认 `main`), `git_remote` (默认 `origin`)
  - `artifact_retention_days` (默认 `30`，闸门关联产物永久标记 `pinned=1` 不受清理)
  - `settings_json`（项目级全局规范注入，如项目 `AGENTS.md` 摘要、默认语言、缓存清理规则、受保护分支清单）
- **`runner_project_bindings`**：同一逻辑项目可绑定到一台或多台机器上的本地目录：
  - `id`, `project_id`, `runner_id` (唯一约束 `(project_id, runner_id)`)
  - `local_path`（如 Mac `/Volumes/FData/FrostTD`、Win `D:\Work\FrostTD`）
  - `repo_kind` (`git|folder`)
  - `adapter_metadata_json`（可选，存放项目目录特定适配器元数据或额外探测路径）
  - `project_locks_json`（如 `["unity-editor", "excel-config", "git-sync"]`，声明该项目在此节点上的独占锁标签）
  - `is_primary` (`0|1`), `enabled` (`0|1`)

### 5.3 Runner 节点 (`runners`)
- **`runners`**：
  - `id`, `name`（如 `MacBook-M3`, `Win-RTX4090`）, `os` (`darwin|win32|linux`), `arch` (`arm64|x64`)
  - `adapter_type` (`native-cli` | 可扩展 `orca-desktop` / `headless-pipeline`)
  - `status` (`online|degraded|offline`)
  - `installed_agents_json`（启动及心跳时探测主机已安装且可用的 CLI 二进制与版本，如 `["claude", "codex", "opencode", "antigravity"]`）
  - `capabilities_json`（标签数组，如 `["unity-mac", "blender", "imagegen", "gpu-cuda", "win-unity"]`）
  - `max_concurrent_runs`（主机同时运行的总 Agent 进程上限，跨所有项目生效，默认 `4`）
  - `resource_pools_json`（主机级池化资源定义，如 `{"host:unity-slot": 1, "host:build-slot": 1, "host:gpu": 1}`）
  - `artifacts_root`（外置盘临时工作目录，如 `/Volumes/FData/GameStudioArtifacts`）
  - `cache_root`（如 `/Volumes/FData/MacStorage/Caches`）
  - `last_heartbeat_at`

### 5.4 Skill 仓库与可组合角色模板 (`skills`, `role_profiles`)
- **`skills`**（解决多 CLI 目录副本同步漂移的单一真相源）：
  - `id`, `slug`（如 `fui-cli`, `verify`, `level-tuning-agent`）
  - `scope` (`studio` 跨项目共享 | `project` 绑定 `project_id`)
  - `project_id` (nullable)
  - `name`, `description`, `version` (递增整数)
  - `content_md`（完整 `SKILL.md` 正文）
  - `bundle_path`（可选，NAS `/data/skills/<skillId>/v<n>/` 下的 `references/` 与 `scripts/` 压缩包）
  - `content_hash`（SHA-256，Runner 据此做增量校验与同步）
  - `required_tools_json` / `required_locks_json`（如 `verify` 声明需要 `["project:unity-editor"]`）
  - 支持在 Web 端将某项目的优质 Skill **一键提升（Promote）** 为 `studio` 级共享 Skill，供新项目直接复用。
- **`role_profiles`**（可组合的岗位能力包，替代空转的常驻部门主管）：
  - `id`, `slug`, `name`
  - `department` (`production|design|art|engineering|qa|liveops`)
  - `tier` (`lead|specialist`)
  - `system_prompt`（角色职责视角、产出标准与验收习惯）
  - `skill_ids_json`（组合挂载的 Skill 列表）
  - `default_agent_id`（优先使用的 CLI，如 `codex`、`antigravity`、`opencode2`）
  - `default_model`, `default_effort`
  - `required_capabilities_json`（调度匹配约束，如 `["unity-win"]` 或 `["imagegen"]`）
  - `default_workspace_mode` (`inherit|shared_locked|git_worktree`)
  - `permissions_json`：`{ canCreateTask, canAssignTask, canApproveInternalGate, canApproveProducerGate }`

**内置默认游戏研发角色预设表（系统初始化内置，可编辑/克隆/新增）**：

| 角色名称 | 部门 | 层级 | 默认 CLI 倾向 | 典型组合 Skill | 关键权限 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **制作人总控 (Producer Orchestrator)** | `production` | `lead` | `antigravity` / `claude` | 架构规划、需求拆解、跨部门调度 | 创建/指派任务、触发内部/制作人闸门 |
| **策划主管 (Design Lead)** | `design` | `lead` | `antigravity` / `claude` | 系统框架拆解、数值约束审查 | 创建策划子任务、审核内部策划稿 |
| **系统/玩法/数值策划** | `design` | `specialist` | `opencode2` / `codex` | `xlsx-cli`、`config-manager`、`level-tuning-agent` | 执行任务、提交配表与模拟报告 |
| **美术主管 (Art Lead)** | `art` | `lead` | `codex` | 风格定调、UI/3D 规范检查 | 派发美术拆单、发起风格闸门 |
| **UI 美术 (UI Artist)** | `art` | `specialist` | `codex` (含 `imagegen`) | `fui-cli`、Figma/Web 原型裁图 | 产出设计图、发起 `bbox-review` 闸门 |
| **3D 美术 (3D Artist)** | `art` | `specialist` | `codex` / `antigravity` | Blender 脚本/MCP、资产规范检查 | 产出模型/贴图预览与导出 |
| **程序主管 (Tech Lead)** | `engineering` | `lead` | `antigravity` / `claude` | 架构约束、模块拆分、代码审查 | 拆分研发子任务、内部验收通过 |
| **客户端程序 (Client Dev)** | `engineering` | `specialist` | `opencode2` / `codex` | `create-ability`、`create-module`、`verify` | 编写代码、动态申请 `unity-editor` 锁验证 |
| **服务器程序 (Server Dev)** | `engineering` | `specialist` | `codex` / `opencode2` | 后端协议、排行榜/存档工具链 | 支持 `git_worktree` 并行开发 |
| **QA 主管 / 自动化 QA** | `qa` | `lead` / `specialist` | `antigravity` / `opencode2` | `unity-ui-automator`、`combat-sim-report` | 真实点击流验收、截图、发起最终验收闸门 |

### 5.5 统一成员与项目成员 (`members`, `project_members`)
- **`members`**：
  - `id`, `kind` (`human|agent|pipeline`), `display_name`（如“制作人(我)”、“FrostTD-UI美术”、“通用客户端主程”）
  - `role_profile_id` (关联 `role_profiles`)
  - `user_id` (当 `kind=human` 时关联 `users`)
  - `preferred_runner_id` (可选，强制固定在某台电脑上跑)
  - `agent_override_json`（覆盖 Role 的 CLI / Model / Effort 或额外追加 Skill）
  - `is_active`
- **`project_members`**：`id`, `project_id`, `member_id`, `role_override_id`, `runner_override_id`, `enabled`。
  - 支持将同一个高质量 Agent 成员（例如“客户端程序”或“UI 美术”）同时挂入多个项目，也支持针对重度项目配置专属成员，避免上下文互相干扰。
  - **关键机制**：`agent` 类型的 Member 本身是“逻辑席位与能力配置”，**不消耗常驻进程和 Token**；仅当任务分配给它且就绪时，调度器才按配置为其启动具体的 `task_run`。

### 5.6 任务、DAG 依赖与执行记录 (`tasks`, `task_dependencies`, `task_runs`)
- **`tasks`**：
  - `id`, `project_id`, `parent_task_id` (nullable，支持 Epic → Feature → Subtask 多级树)
  - `title`, `description`, `acceptance_criteria`, `task_type` (`epic|design|art|code|config|qa|ops`)
  - `priority` (`p0|p1|p2|p3`)
  - `assignee_member_id`, `creator_member_id`, `reviewer_member_id`
  - `status`：严格限定为以下 8 种状态：
    1. `backlog`：草稿/待确认需求或尚未就绪排期。
    2. `ready`：前置依赖已满足，等待调度器认领（Human 成员的任务停留在此状态直到人工接单）。
    3. `queued`：已进入调度队列，等待 Runner 槽位或静态资源锁。
    4. `in_progress`：已有活跃 `task_run` 正在执行或等待内部子交互。
    5. `blocked`：存在未关闭的 `blockers`（人工决策、工具报错、外部依赖缺失、交互超限）。
    6. `in_review`：提交了 `gates`（内部主控审查或制作人效果验收）等待裁决。
    7. `changes_requested`：闸门被打回修改，携带反馈回到就绪队列并优先唤醒原会话修改。
    8. `done` / `cancelled`：终态（`done` 后自动触发下游 DAG 解锁；`cancelled` 级联中止未完成 Run 并释放锁）。
  - `workspace_mode` (`inherit|shared_locked|git_worktree`)
  - `epic_branch`（可选，顶层 Epic 及其子任务共享的专用特性分支，默认 `studio/<epic-slug>`）
  - `required_locks_json`（任务启动前必须持有的静态锁，如 `["project:excel-config"]`；若只写代码后段再编译，这里留空，改在运行中动态借锁）
  - `require_final_gate` (`0|1`，主要针对 `epic` 父任务：所有子任务完成后自动关闭还是发起最终汇总闸门)
  - `progress_pct` (`0..100`), `status_summary`（看板卡片上显示的一句话当前状态）
- **`task_dependencies`**：`id`, `project_id`, `task_id` (下游), `depends_on_task_id` (上游), `condition` (`done|artifact_ready`)。写入时在服务端执行 **DFS 环检测**，严禁成环或跨项目非法硬依赖。
- **`task_runs`**：记录同一任务每次执行、被打回重启或跨成员临时咨询的运行实例：
  - `id`, `project_id`, `task_id`, `member_id`, `attempt_no`, `run_kind` (`execution|consultation`)
  - `runner_id`, `adapter_type`, `agent_id` (实际调用的 CLI，如 `codex`)
  - `external_session_id`（各 CLI 原生会话 ID，如 Claude `session_id` / Codex `thread_id` / OpenCode `sessionId`，用于 `resumeRun` 精确续聊）, `pid`（当前活跃子进程 OS PID）, `branch_name`, `base_commit_sha`, `head_commit_sha`, `worktree_path`, `adapter_state_json`
  - `synced_skill_hashes_json`
  - `status` (`starting|running|waiting_lock|waiting_reply|waiting_input|paused_gate|succeeded|failed|cancelled|lost`)
  - `started_at`, `last_activity_at`, `ended_at`, `outcome_summary`
- **任务完结、Epic 自动汇总与退出安全网规则**：
  - **非闸门任务完结**：不经制作人闸门的任务（如仅做配表或内部开发），由执行 Agent 在自检后显式调用 `studio_complete_task` 推进至 `done`；若确认无法推进，调用 `studio_fail_task` 将任务置为 `blocked` 并自动生成 `tool_or_env_error` 卡点。
  - **Epic 父任务自动汇总**：主控 Agent 完成需求拆解后调用 `studio_complete_task(..., handoffToChildren=true)`，仅将本次拆解 `task_run` 标为 `succeeded` 并释放槽位，父 `Epic` 保持 `in_progress`（`active_run_id = null`）。当所有非 `cancelled` 子任务均到达 `done` 时，Server 自动执行父 Epic 汇总（若 `require_final_gate=0` 直接置 `done`；若 `require_final_gate=1` 则汇总子产物并创建最终验收闸门）。
  - **进程退出安全网（Process-Exit Safety Net）**：当一个 `NativeCliAdapter` 子进程正常退出（`exitCode === 0`）却未在退出前调用过 `studio_complete_task`、`studio_fail_task`、`studio_request_gate`、`studio_report_blocker` 或异步等待锁/回复工具时，Runner **绝不猜测任务已完成**，而是将 `task_run.status` 置为 `waiting_input` 并在看板/手机端标出琥珀色“等待输入/续聊”徽章；若进程非零异常退出（`exitCode !== 0` 且非主动取消），则置 `failed` 并自动创建 `tool_or_env_error` 卡点。

### 5.7 类型化卡点 (`blockers`)
卡点在看板与手机收件箱中是独立高优先级对象：
- `id`, `project_id`, `task_id`, `run_id`, `reported_by_member_id`, `owner_member_id`
- `category`：
  - `human_decision`（需要制作人拍板玩法/美术/范围取舍）
  - `missing_asset`（缺少外部美术原画、音效或配置前置）
  - `dependency_blocked`（等待其他任务或真人工作完成）
  - `tool_or_env_error`（Unity 编译报错、Named Pipe 异常、CLI 登录失效等）
  - `lock_timeout`（独占锁等待超时）
  - `spec_conflict`（Agent 之间需求理解冲突或自动问答超限升级）
- `title`, `detail_md`, `suggested_options_json`（例如 `["方案A：采用单体爆发", "方案B：改为范围溅射", "暂缓此塔"]`，手机端直接点按钮回复）
- `status` (`open|resolved`), `resolution_note`, `resolved_by_member_id`, `resolved_at`

### 5.8 富媒体审批闸门 (`gates`) 与产物 (`artifacts`)
- **`gates`**：
  - `id`, `project_id`, `task_id`, `run_id`
  - `gate_type` (`design_approval|art_style_review|interactive_review|playable_qa_review|release_approval|custom`)
  - `on_approve` (`complete_task|resume_task`)：显式声明该闸门通过后的流转语义：
    - `resume_task`（任务中途质量闸门，如 `fui-cli` 生成切图/Prefab 前的 `bbox-review.html` 人工框选确认）：审核通过后任务由 `in_review` 回切至 `in_progress`，将 `response_payload_json` 注入并通过 `NativeCliAdapter.resumeRun(externalSessionId, message)` 唤醒原会话继续后续工作。
    - `complete_task`（终态验收闸门，如 UI 终稿定版或 QA 试玩验收）：审核通过后任务流转至 `done`、自动置关联产物 `pinned=1`、释放剩余锁并解锁下游 DAG。
  - `title`, `summary_md`
  - `reviewer_member_id`（可以是制作人真人，也可以是“主控/程序主管”做内部初审闸门）
  - `artifact_ids_json`（关联需要审阅的图片/HTML/视频/报告清单）
  - `interactive_schema_json`（描述交互式 HTML 如 `bbox-review.html` 预期回传的 JSON 结构）
  - `status` (`pending|approved|changes_requested|rejected`)
  - `response_comment`, `response_payload_json`（存放框选坐标、打回具体批注等）, `decided_at`
- **`artifacts`**：
  - `id`, `project_id`, `task_id`, `run_id`, `uploaded_by_member_id`
  - `kind` (`image|markdown|html_bundle|video|json|file|build_link`)
  - `name`, `storage_rel_path`（NAS 盘相对路径 `/data/artifacts/<projectId>/<taskId>/<artifactId>/`）, `entry_file`（如 `index.html` 或 `bbox-review.html`）, `mime_type`, `size_bytes`, `metadata_json`, `pinned` (`0|1`), `created_at`

### 5.9 统一会话与结构化消息 (`conversations`, `messages`)
- **`conversations`**：`id`, `project_id`, `task_id`, `kind` (`task_session|structured_thread`)。
  - `task_session`：每个任务对应一条人 ↔ 具体执行 Agent 的主对话流，**用户在手机端点击任务里的“和 Agent 对话”进入的就是这条流**。
  - `structured_thread`：任务相关的跨成员结构化协商流（提问、交接、变更通知）。
- **`messages`**：
  - `id`, `conversation_id`, `sender_member_id`, `sender_kind` (`human|agent|system`)
  - `msg_type` (`chat|question|reply|handoff|spec_change|escalation|tool_event|artifact_card|blocker_card`)
  - `body_md`, `payload_json`, `source_external_id`（用于去重 CLI 流式事件同步的消息）, `turn_pair_id`, `reply_to_message_id`, `created_at`
- **防死循环守卫**：在同一 `task_id` 的同一 `turn_pair_id`（例如 Agent A 向 Agent B 提问）中，Server 统计自动往返次数；**默认超过 3 轮仍未收敛（或等待回答超时 15 分钟）**，Server 强制终止自动传递，自动生成一条 `spec_conflict` / `human_decision` 卡点推送给项目主控或制作人。
- **确定性 `studio_ask_member` 路由规则（处理 0 个或 N 个活跃 Run 的情况）**：
  1. **目标是真人成员（`kind=human`）**：直接投递到该成员的收件箱与 `structured_thread`。
  2. **显式指定了 `targetTaskId`**：优先投递给该任务当前的活跃 `task_run`（通过队列等待当前回合结束或通知）；若无活跃 Run 但存在 24 小时内的 `external_session_id`，使用 `NativeCliAdapter.resumeRun()` 唤醒该会话。
  3. **按 `targetRoleSlug` 或共享 `targetMemberId` 路由（同 `projectId` 内）**：存在多个活跃 Run 时，优先匹配同一父级 Epic 下的活跃 `task_run`，否则取同项目内最近活跃的 `task_run`。
  4. **零活跃 Run 匹配时的兜底**：若同一父 Epic 下该角色 24 小时内有已结束且保留了 `external_session_id` 的历史会话，附带 `[STUDIO_CONSULTATION]` 上下文调用 `resumeRun` 唤醒它回答；若仍无可用会话，Server 临时拉起一个绑定到当前提问 `task_id` 的轻量咨询实例（`task_runs.run_kind = 'consultation'`，提示词限定为只读查证并立即调 `studio_reply_message`、不申请任何写锁、计入 Runner `max_concurrent_runs` 配额、回复完即自动结束回收）；若对应项目当前无在线 Runner 可承载，则自动转为 `human_decision` 卡点交由制作人处理。

### 5.10 两级资源锁与等待队列 (`resource_locks`, `lock_wait_queue`)
为完美支撑**多项目并行**与**重度引擎安全**，资源锁设计为**作用域两级锁 + 动静双模式**：

1. **两级锁键名空间**：
   - **项目级独占锁（默认容量 = 1）**：`runner:<runnerId>:project:<projectId>:<resourceName>`  
     典型资源：`unity-editor`（Unity Editor 实例与 `unitycli` Named Pipe）、`excel-config`（Excel 导表锁）、`scene-main`（二进制主场景编辑锁）。  
     *效果*：`FrostTD` 正在跑 `unitycli` 刷新编译时，只锁住 `FrostTD` 的 `unity-editor`；同一台电脑上的 `StarDrifter` 项目依然可以独立并发推进！
   - **主机级池化锁（容量可配置，如 1 或 2）**：`runner:<runnerId>:host:<poolName>`  
     典型资源：`host:unity-slot`（同机可同时活跃的 Unity Editor 实例槽位，32GB 内存建议设为 `1`、64GB+ 可设为 `2`）、`host:build-slot`（IL2CPP/Xcode 重型打包）、`host:gpu`（本地模型渲染或图像生成）。  
     *效果*：既允许跨项目并行跑代码/策划/美术任务，又能防止多个并行项目在同一台机器同时拉起过多重型 Unity Editor 或 IL2CPP 构建导致 Swap 拖垮整机甚至 OOM。
2. **静态锁 vs 动态锁**：
   - **静态锁**：在 `tasks.required_locks_json` 声明，任务出队启动 `task_run` 前必须全部拿到。
   - **动态锁**：更适合日常开发——多个程序/策划 Agent 同时并发改 C# 脚本（无锁并行），仅当客户端程序 Agent 需要执行 `verify` 刷新 Unity 编译或读取 Console 时，才在会话内调用 `studio_acquire_lock("project:unity-editor")`；若另一任务正在用 Unity 跑 `unity-ui-automator` 截图，后申请者自动挂起等待并向手机端显示“排队等待 unity-editor（持锁者：QA-02）”，用完立刻 `studio_release_lock`。
3. **租约与死锁自愈**：
   - 每次持锁签发默认 **300 秒**租约（`lease_expires_at`），由 Runner 心跳与 `studio-mcp` 保活自动续期（单次最长连续持锁可设预警阈值如 15 分钟）。
   - **自动回收**：当持锁 `task_run` 结束/取消/崩溃，或 Runner 失联超过宽限期（如 90 秒），Server 自动强制回收锁并按 **项目优先级 + 入队时间** 唤醒 `lock_wait_queue` 中的下一个请求。
   - **人工兜底**：Web 与手机端“节点”页展示所有当前锁持有者与队列，制作人可一键“强制释放锁”。

---

## 6. 原生多 CLI 执行层（借鉴 MIT Orca）、`studio-mcp` 与 Git 托管协议

### 6.1 `ExecutionAdapter` 抽象接口
Runner 通过标准接口解耦具体 CLI 执行引擎，Phase 1 实现 **`NativeCliAdapter`**（基于 MIT 协议 `stablyai/orca` 驱动机制抽取适配），并保留接口以支持未来挂接可选 `OrcaDesktopAdapter` 或无头构建管道：

```typescript
export interface ExecutionAdapter {
  discoverAgents(): Promise<InstalledAgentInfo[]>;
  startRun(req: StartRunRequest, onEvent: (ev: AgentStreamEvent) => void): Promise<StartRunResult>;
  resumeRun(req: ResumeRunRequest, onEvent: (ev: AgentStreamEvent) => void): Promise<StartRunResult>;
  stopRun(req: StopRunRequest): Promise<StopRunResult>;
  inspectRun(req: InspectRunRequest): Promise<InspectRunResult>;
  cleanupWorkspace(req: CleanupWorkspaceRequest): Promise<void>;
}
```

### 6.2 `NativeCliAdapter` 精确规范（借鉴 MIT `stablyai/orca` 驱动机制）

1. **Phase 1 内置 CLI 驱动矩阵（Driver Registry）**：
   参考 `stablyai/orca` 开源驱动实现，每个主流 CLI 对应一个独立薄驱动（约 80–150 行），负责参数拼装、JSONL 事件归一化与会话 ID 提取：
   - **`claude` (Claude Code)**：流式启动 `claude -p <prompt> --output-format stream-json --verbose`；续聊使用 `--resume <external_session_id>`；支持通过 `--mcp-config <runScopedConfigPath>` 或全局注册注入 MCP。
   - **`codex` (OpenAI Codex CLI)**：流式启动 `codex exec --json <prompt>`（含 `imagegen` 等能力）；续聊使用 `codex exec resume <external_session_id> <prompt>`。
   - **`opencode` / `opencode2` (OpenCode)**：流式启动 `opencode run --format json <prompt>`；续聊使用 `--session <external_session_id>`。
   - **`antigravity` / 通用流式 CLI**：通过可配置驱动映射支持本机已安装的 `antigravity` 及其他 JSON/文本流命令行 Agent，并支持通过 Runner 配置文件扩展自定义 CLI 模板。
2. **进程级强隔离（零冲突、`shell: false`）**：
   - Runner 通过 Node.js `child_process.spawn(binPath, args, { cwd, env, shell: false, detached: !isWindows })` 直接拉起子进程，彻底绕开 Windows `cmd.exe`/PowerShell 引号剥离与命令注入风险。
   - 每个 Run 在启动前在**目标仓库之外**创建独立沙箱目录 `<artifactsRoot>/runs/<runId>/`，写入任务摘要 `brief.md`、通过 SHA-256 校验同步的该角色专属 Skill 集（`skills/<slug>/SKILL.md` 及附属脚本），并按驱动能力写入隔离环境变量：
     `STUDIO_RUN_ID=<runId>`、`STUDIO_BRIDGE_URL=http://127.0.0.1:3910`、`STUDIO_SKILLS_DIR=<artifactsRoot>/runs/<runId>/skills`。
   - **即使多个 Agent 同时以 `shared_locked` 模式在同一个 Unity 仓库下协作**，每个进程拥有互不干扰的 `STUDIO_RUN_ID` 环境变量与外置 Skill 目录，**绝不往仓库根目录写入 `.mcp.json` 或覆盖 `.agents/skills/`**，零脏 Git、零 Token 串台。
3. **真·实时流式解析与双向热进程常驻（Zero-Polling & Warm Keep-Alive）**：
   - 子进程 `stdout` 输出的每一行 JSONL（或非结构化行缓冲）由 Driver 实时解析为统一 `AgentStreamEvent`（`session_init` 提取并持久化 `external_session_id`、`thinking_summary`、`assistant_delta`、`tool_use`、`tool_result`、`turn_done`），通过 Runner WebSocket 即时推送给手机与桌面端，告别定时轮询延迟。
   - **双向流式输入热常驻**：对原生支持双向 JSONL `stdin/stdout` 交互的 CLI（如 Claude Code `--input-format stream-json --output-format stream-json`），`NativeCliAdapter` 默认在活跃对话窗口期保持子进程热常驻（空闲 TTL 默认 **5 分钟**，到期自动优雅退出回收内存），可将手机续聊响应延迟从 `1.5–4 秒`冷启压缩至 **`<200ms`**；不支持双向流式输入的 CLI 自动回退为按回合 `resumeRun`。
4. **真正的跨平台进程树硬强杀（`stopRun`）**：
   - 当制作人在手机端点击“强制停止/取消任务”，或触发中断转向时：
     1. Runner 立即将本地内存中的 `runId` 标为 `revoked`，拒绝其后续任何 MCP 写操作与文件上传；
     2. Server 同步强制回收该 Run 持有的全部动态/静态资源锁并唤醒锁队列；
     3. Runner 杀死整个子进程树（**macOS/Linux**：向进程组发送 `process.kill(-pid, 'SIGTERM')`，若 3 秒内未退出补发 `SIGKILL`；**Windows**：执行 `taskkill /PID <pid> /T /F` 彻底清理衍生子工具）。
5. **手机/Web 端直聊任意具体 Agent（排队续聊 vs 立即中断转向）**：
   - **情况 A（任务空闲/等待输入/被打回）**：若该 CLI 处于双向流热常驻存活期，Runner 直接往该进程 `stdin` 写入新一轮消息（`<200ms` 响应）；若原进程已退出当前回合，Runner 直接调用 `NativeCliAdapter.resumeRun(externalSessionId, userMessage)`，携原会话上下文唤醒下一轮执行；若原 CLI 会话过期不可达，则自动用同一 Role Profile + 近期对话摘要拉起接续 `task_run`（`attempt_no + 1`）并插入“会话已接续”系统卡。
   - **情况 B（Agent 正在当前回合运行中）**：用户在手机对话框可选择两种模式：
     - **排队指令（默认 `mode: 'queue'`）**：写入该 Run 的待投递队列，待当前回合结束瞬间自动接续 `resumeRun`，不打断正在写入半截的文件或工具调用。
     - **立即中断转向（`mode: 'interrupt'`）**：Runner 先执行进程树硬强杀终止失控回合（保持或核对工作区状态），紧接着用同一 `external_session_id` 携带制作人新指令发起 `resumeRun`，实现秒级纠偏转向。

### 6.3 `studio-mcp` 与 `studio-cli` 协作协议（异步 Turn-Yield + 13 个标准工具）

1. **主机级注册 + 进程环境变量自动默认**：Runner 安装初始化时按本机 CLI 全局注册一次 `studio-mcp`（固定连向本地 Loopback 桥 `http://127.0.0.1:3910`；支持 `--mcp-config` 隔离的 CLI 如 Claude 也可使用 Runner 生成的 Run 级配置文件）。`studio-mcp` 与伴生 `studio-cli` 自动读取进程环境 `STUDIO_RUN_ID` 作为默认 `runId`，同时仍允许显式传参 `runId`（及在提示词前导模板中给出显式 `runId` 与外置 `STUDIO_SKILLS_DIR` 路径作为双保险）。
2. **防超时异步交接（Hybrid Short-Wait + Async Turn-Yield）**：由于典型 MCP stdio 客户端默认请求超时通常只有约 60 秒，所有可能长耗时阻塞的操作（抢占排队资源锁、跨成员等待回复）均**不在同步 MCP 调用中长时间死等**，而是采用“短等待 + 让出回合（Turn-Yield）+ `resumeRun` 唤醒”模式：

| 工具名称 | 调用权限 | 核心参数（`runId` 默认取自 `STUDIO_RUN_ID`） | 作用与服务端行为 |
| :--- | :--- | :--- | :--- |
| `studio_get_task_context` | 所有 Run | `runId?`, `includeParent?`, `includeArtifacts?` | 拉取当前任务需求、验收标准、所属项目规范、上游依赖产物摘要与未闭环反馈。 |
| `studio_update_progress` | 归属 Run | `runId?`, `progressPct`, `summary`, `phase?` | 更新看板卡片实时进度条与一句话状态摘要，广播给 Web/手机端。 |
| `studio_create_subtask` | 拥有 `canCreateTask` 的角色/主控 | `runId?`, `title`, `description`, `roleSlug` 或 `assigneeMemberId`, `dependsOnTaskIds?`, `workspaceMode?`, `requiredLocks?` | 在当前项目下拆解子任务并建立 DAG 依赖边（含环检测），就绪后自动排队派发给目标角色/CLI。 |
| `studio_list_subtasks` | 所有 Run | `runId?`, `parentTaskId?`, `status?` | 查询子任务/同级任务实时状态、产物与阻塞原因。 |
| `studio_complete_task` | 归属 Run | `runId?`, `summaryMd`, `artifactIds?`, `handoffToChildren?` | 显式宣告任务完成。普通任务直接流转至 `done` 并触发下游 DAG；主控设 `handoffToChildren=true` 时仅结束拆解 Run，父 Epic 保持 `in_progress` 等待子任务汇总。 |
| `studio_fail_task` | 归属 Run | `runId?`, `reasonCode`, `detailMd` | 显式宣告执行失败，将任务置为 `blocked` 并自动生成 `tool_or_env_error` 卡点告警。 |
| `studio_ask_member` | 所有 Run | `runId?`, `targetMemberId` \| `roleSlug`, `targetTaskId?`, `subject`, `questionMd`, `blocking?` | 发起结构化提问；当 `blocking=true` 时 Server 立即返回 `{ status: "dispatched", messageId }` 并置 Run 为 `waiting_reply`，Agent **立即结束当前回合**，待对方回复后 Runner 自动通过 `NativeCliAdapter.resumeRun` 唤醒继续（零 MCP 超时风险）；受 3 轮防循环守卫约束。 |
| `studio_reply_message` | 被问方 | `runId?`, `messageId`, `replyMd`, `artifactIds?` | 回复结构化提问并唤醒等待中的提问方（若为 `consultation` Run 则随后自动回收）。 |
| `studio_report_blocker` | 所有 Run | `runId?`, `category`, `title`, `detailMd`, `suggestedOptions?`, `ownerMemberId?` | 将任务置为 `blocked`，创建结构化卡点并立即推送到制作人/负责人收件箱。 |
| `studio_request_gate` | 所有 Run | `runId?`, `gateType`, `onApprove` (`complete_task` \| `resume_task`), `title`, `summaryMd`, `artifactIds`, `reviewerMemberId?`, `interactiveSchema?` | 将任务置为 `in_review`，创建富媒体审批闸门等待裁决；按 `onApprove` 决定通过后直接完结或唤醒续作。 |
| `studio_acquire_lock` | 所有 Run | `runId?`, `scope` (`project` \| `host`), `resourceName`, `inlineWaitSec?` (默认15/上限30), `reason?` | 动态申请独占/池化资源锁。短等待期内拿到锁直接返回 `{ status: "acquired", leaseToken }`；若仍在排队则返回 `{ status: "queued", ticketId, position }` 并置 Run 为 `waiting_lock`，Agent **立即结束回合等待唤醒**，轮到后 Runner 持锁唤醒 Agent 继续执行。 |
| `studio_release_lock` | 持锁 Run | `runId?`, `scope`, `resourceName`, `leaseToken` | 显式释放资源锁，Server 立即唤醒队列中的下一个排队任务/Run。 |
| `studio_upload_artifact` | 所有 Run | `runId?`, `name`, `kind`, `localPath`, `entryFile?`, `pin?`, `metadata?` | 通知本地 Runner 桥将本机 `localPath` 下的截图、`design-master.png`、`bbox-review.html` 目录或模拟报告经 HTTP Multipart 流式上传至 NAS `/data/artifacts` 并返回 `artifactId`。 |

### 6.4 Server ↔ Runner WebSocket 控制协议
- **鉴权与心跳**：Runner 连接 `wss://<nas>/ws/runner` 并携带 `Authorization: Bearer <runner_token>`；每 15s 发送 `runner.heartbeat`（携带当前主机 CPU/内存余量、磁盘可用空间、活跃 Run 列表与本地持锁续租清单）。
- **下行指令 (`Server -> Runner`)**：
  - `skills.sync`：下发缺失或 Hash 变更的 Skill 包，由 Runner 落盘缓存。
  - `run.start`：携带任务上下文、`runId`、`task_token`（仅存 Runner 内存）、Role 配置、本地项目绑定路径、需要同步的 Skill 清单、目标分支与基线 `base_commit_sha`。
  - `run.message`：制作人、跨成员回复或锁就绪唤醒通知（携带 `mode: 'queue' | 'interrupt'`），触发 Runner 排队或强杀后 `resumeRun`。
  - `run.cancel`：中止指定 Run、执行进程树硬强杀、吊销本地 `runId` 映射并清理局部临时锁。
  - `git.sync` / `git.merge`：指示 Runner 在受保护校验下执行 `studio/<epic>` 跨机推送/拉取或 `git_worktree` 子分支合入。
  - `mcp.result`：返回由 Runner 代理转发的 `studio-mcp` 异步控制面响应。
  - `lock.granted` / `lock.revoked`：通知动态锁排队成功（触发唤醒 Agent）或管理员强制撤回。
- **上行事件 (`Runner -> Server`)**：
  - `runner.register`：上报 OS/Arch、多项目绑定检测状态、主机探活到的 CLI 驱动列表、`resource_pools`。
  - `mcp.invoke`：将本地 Loopback 桥收到的 `studio-mcp` / `studio-cli` 请求附上签名的 `task_token` 复用 WS 通道发往 NAS Server。
  - `run.started` / `run.failed` / `run.exited`：回传 `pid`、`external_session_id`、`exitCode`、`head_commit_sha` 与最终态。
  - `git.sync_result` / `git.merge_result`：回报跨机同步 SHA 或汇报冲突文件清单（供 Server 自动转 `spec_conflict` 卡点）。
  - `transcript.delta`：实时流式对话切片，直接广播给订阅了该对话的手机/Web 客户端。
  - `cleanup.report`：汇报自动清理外置缓存与过期 `Temp/Logs` 释放的空间字节数。
- **大文件分离通道**：所有图片、HTML 包、视频与构建日志均不走 WebSocket 帧，而是**统一由 Runner** 在收到本地 `studio_upload_artifact` 请求后直接向 NAS `POST /api/runner/artifacts/upload` 发起 HTTP Multipart 流式上传（携带 Runner Token 与 `task_token`），防止大文件阻塞心跳与聊天实时性。

### 6.5 跨 Mac/Windows 代码交接与 `git_worktree` 托管状态机

为兼顾多机协同便利性与游戏仓库的绝对安全性，Runner 与调度器遵循以下 5 条 Git 托管规则：

1. **同机亲和优先（Locality Affinity）**：在存在上下游文件依赖的任务链中（例如均标记为 `shared_locked` 且无跨平台刚性能力约束时），调度器默认将下游任务优先派发给**产出了上游变更的同一台在线 Runner**，直接复用本地工作目录，减少无谓跨机同步。
2. **专用特性分支隔离与保护分支红线**：
   - 每个涉及代码或配置改动的 Epic 在首次运行前，由 Runner 从项目 `base_branch`（如 `main`）切出专用特性分支 `studio/<epic-slug>`（纯代码子任务若选用 `git_worktree`，则派生出 `studio/<epic-slug>/<task-slug>`）。
   - **安全红线**：Runner **严禁自动向 `main`、`master` 等受保护分支执行任何 `commit`、`push` 或 `merge`**；特性分支最终合并进主干由制作人在终审闸门确认后手工或显式触发。
3. **脏工作区零覆写保护（Dirty-Tree Guard）**：
   - Runner 在 `shared_locked` 目录执行任何分支切换、拉取或合并前，必须先获取轻量 **`project:git-sync` 锁**并检查 `git status --porcelain`。
   - 若检测到存在与当前交接无关的本地未提交修改（例如用户正在电脑前自己手写代码未提交），Runner **严禁执行 `git reset --hard` 或自动覆盖**，而是立即中止同步并生成一条 `tool_or_env_error` / `human_decision` 卡点推送给制作人（提示具体脏文件清单及先暂存/提交选项）。
4. **跨机器交接流水（例如 Windows → Mac）**：
   - 当上游任务 `T1` 在 Windows Runner 完结且下游 `T3` 需要调度到 Mac Runner 时：Windows Runner 持 `project:git-sync` 锁将 `T1` 改动提交至 `studio/<epic-slug>` 并 `git push` 到 `origin`，回传 `head_commit_sha` 给 Server；Mac Runner 启动 `T3` 前校验工作区干净，自动执行 `git fetch` 并快进更新至 `T1` 的 `head_commit_sha` 后再拉起 `T3`。
5. **`git_worktree` 子分支自动汇合与冲突升级**：
   - 当并行子任务采用 `git_worktree` 模式（如服务器端代码与纯逻辑模块多开并行）提交至 `studio/<epic-slug>/<task-slug>` 后，若下游需要回到 `shared_locked` 主工作区跑 Unity 集成测试/QA：
   - 目标 Runner 在启动下游 QA 前申请 `project:git-sync` 锁，按拓扑顺序将已就绪的前置子分支依次 `git merge --no-ff` 合并进 `studio/<epic-slug>`（仅在工作区干净时执行）；
   - **冲突自动熔断**：一旦出现任何合并冲突，Runner 立即执行 `git merge --abort` 恢复干净现场，并自动向 Server 创建一条携带**冲突文件列表与涉及任务 ID**的 `spec_conflict` 卡点交由制作人或程序主管介入解决。

---

## 7. 端到端核心工作流

### 7.1 场景 A：制作人提想法 → 主控拆解 → 多角色协作 → 闸门验收（FrostTD 示例）
1. **提出目标**：制作人在手机 PWA 打开 `FrostTD` 项目，新建 Epic 任务：“新增一座‘冰霜折射塔’，带减速连锁机制、专属战斗 UI 冷却按钮与第 1005 关适配”。
2. **主控拆解**：系统拉起 `制作人总控` Role（运行在 Mac Runner `antigravity`/`claude`），在专用分支 `studio/frost-tower` 上读取 `FrostTD` 项目规范后调用 `studio_create_subtask` 自动拆出带 DAG 依赖的任务链，随后设 `handoffToChildren=true` 结束本次拆解 Run：
   - `T1 [策划]`：设计冰霜塔属性、连锁数值与 1005 关波次配表（需锁 `project:excel-config`）→ 指派给 Windows 上 `opencode`（挂载 `xlsx-cli` + `level-tuning-agent`）；完成后 Windows Runner 自动持 `project:git-sync` 锁提交并推送到 `origin/studio/frost-tower`。
   - `T2 [UI 美术]`（并行）：制作防御塔建造图标与冷却技能按钮（`shared_locked` 下走进程环境与外置 Skill 隔离，无 Unity 锁需求）→ 指派给 Mac 上 `codex`（挂载 `fui-cli` + `imagegen`）。
   - `T3 [客户端程序]`（依赖 `T1`）：Mac Runner 启动前自动从 `origin/studio/frost-tower` 拉取 `T1` 提交的配置快照（若 `T1`/`T3` 均在同机则直接跳过同步复用本地目录），实现连锁冰霜 `AbilityModule` 与 `DSL Effect`，仅在验证前动态借用 `project:unity-editor` 跑 `verify`。
   - `T4 [QA]`（依赖 `T2, T3`）：如有 `git_worktree` 子分支先经 `project:git-sync` 自动汇合至 `studio/frost-tower`，再运行 `unity-ui-automator`（持 `project:unity-editor` 锁）从 `Launcher` 进入关卡真实点击建造并截图，同时汇总 `battle_sim` 数值报告。
3. **关键闸门拍板**：
   - `T2` 生成 `design-master.png` 与 `bbox-review.html` 后，调用 `studio_request_gate(art_style_review, onApprove="resume_task")` 或终稿闸门；制作人在手机收件箱看到提示，点开高清大图对比，点“**通过**”唤醒继续或输入批注“冰晶高光再冷色调一点”直接**打回修改**。
   - `T4` 完成真实 Unity 点击流后，上传多张 `compressed_screenshot` 与通关战报并请求 `playable_qa_review`（`onApprove="complete_task"`）；制作人在手机上一屏看完游戏画面效果与数值曲线，点击“**最终验收通过**”，所有产物置为永久保留，父 Epic 自动汇总流转至 `done`。

### 7.2 场景 B：手机端直接与任意具体 Agent 对话（中断/纠偏/离线排队）
1. 制作人在手机看板发现 `T3 [客户端程序]` 进度或思路不符合预期，点开任务卡底部的“**直聊 Agent**”。
2. 界面展示通过 `NativeCliAdapter` 实时流式推送过来的该 Agent 思考摘要、工具调用记录与修改文件列表；制作人发送语音转文本或文字：“不要新写投射物类，直接复用现有的 `ChainBeamModule`”，可选**排队发送**或**立即中断转向**。
3. 若 Mac/Win Runner 在线：选择立即中断转向时，Runner 秒级强杀当前子进程并立即用同一 `external_session_id` 调用 `resumeRun` 注入新指令转向；选择排队时则等当前工具回合结束无缝续聊；若工作站休眠离线，消息进入 Server 持久待投递队列，手机端显示“等待 Mac Runner 上线投递”，一旦重连立即自动送达唤醒。

### 7.3 场景 C：跨机器、跨 CLI 协作与防死循环兜底
1. Mac 上的 `codex`（UI 美术）制作建造栏图标时，不确定新增塔在配置表里的品质颜色枚举值，调用 `studio_ask_member(targetRole="design-specialist", questionMd="...", blocking=true)` 后立即结束当前回合让出调度槽。
2. Server 按确定性路由规则将消息挂入结构化线程，唤醒（通过 `NativeCliAdapter.resumeRun` 或按需拉起只读 `consultation` Run）Windows 上负责配置表的 `opencode`；`opencode` 查询表结构后调 `studio_reply_message` 返回 `Quality=3 (蓝色稀有)`，Server 随即将回复投递回 Mac Runner 唤醒 `codex` 继续出图。
3. 若双方针对“是否需要额外加一种新资源货币”来回沟通超过 **3 轮** 仍未定案，或目标成员 15 分钟未响应，Server 自动中止往返并向制作人发出 `spec_conflict` / `human_decision` 卡点卡片，附带快捷选项供手机一键定调。

### 7.4 场景 D：多项目并行调度与跨项目不冲突
1. 制作人同时推进 `FrostTD`（优先级 `80`）与 `StarDrifter`（优先级 `50`）。
2. 两台或同一台 Mac 上，`FrostTD` 的 QA 正在独占 `runner:Mac:project:frost-td:unity-editor` 跑自动化点击截图；与此同时，`StarDrifter` 的程序 Agent 照常申请 `runner:Mac:project:star-drifter:unity-editor` 跑编译刷新，**两个项目的编辑器锁完全隔离，互不阻塞**。
3. 当两个项目都要在夜间打 iOS/Android 完整包时，Runner 通过主机级池化锁 `runner:Mac:host:build-slot (capacity=1)` 自动排成串行，`FrostTD` 因优先级更高优先占用打包槽位，完成后无缝释放给 `StarDrifter`，避免机器内存溢出。
4. 制作人打开手机端“**收件箱**”，所有项目的待审批闸门与阻塞卡点按紧急程度统一聚合展示，支持左滑/点选项目胶囊过滤，单手完成跨项目审批。

---

## 8. Web 端与手机端 PWA 交互设计

### 8.1 手机端 4-Tab 底部导航结构（PWA 核心视图）

```text
+------------------------------------------+
|  GameStudio · 全局收件箱   [全部项目 v]  |
+------------------------------------------+
|  🔴 卡点 [FrostTD] · T3 客户端编译冲突   |
|  > Unity Console 报 CS0246 缺引用        |
|  [ 看日志 ]  [ 进对话指挥 ]  [ 标记解决 ] |
+------------------------------------------+
|  🟡 闸门 [FrostTD] · 冰霜塔 UI 美术定稿   |
|  +------------------------------------+  |
|  |   [ design-master.png 缩略预览 ]   |  |
|  +------------------------------------+  |
|  [ 放大细看 ]    [ 打回修改 ]  [ 通过 ]  |
+------------------------------------------+
|  🟡 闸门 [3DBubble] · 关卡波次模拟报告   |
|  > 胜率曲线 & 心流评分报告 (Markdown)    |
|  [ 打开报告 ]    [ 打回修改 ]  [ 通过 ]  |
+------------------------------------------+
| [收件箱(3)]   [看板]   [对话(2)]  [节点] |
+------------------------------------------+
```

- **Tab 1 · 收件箱（Inbox）**：默认首页。聚合所有活跃项目的**待我审批闸门**与**Open 卡点**，支持“全部项目”或单项目筛选；闸门卡片内置轻量 **WebP 缩略图**（附 `Cache-Control` / `ETag`，仅点击放大时按需拉取原图）、HTML 沙箱全屏、Markdown 战报展开以及一键通过/带批注打回。
- **Tab 2 · 看板（Board）**：顶部项目切换胶囊；手机竖屏采用**状态分组折叠列表**（`阻塞中 / 待验收 / 进行中 / 就绪 / 已完成`），避免手机横滑多列看板难以操作；点进任务卡片可见进度条、子任务树、产出物与“直聊 Agent”入口。
- **Tab 3 · 对话（Chats）**：按项目分组列出所有正在运行或最近活跃的 Agent 会话（显示项目角标、角色名、所用 CLI 如 `codex`、当前锁状态），点开即像微信/Slack 一样收发气泡消息、发送图片批注或暂停当前 Run；长历史记录采用**虚拟列表 + 分页拉取 + 工具调用默认折叠成单行摘要**，保证百步级任务在手机端不卡顿。
- **Tab 4 · 节点（Nodes）**：查看每台 Mac/Win Runner 的在线状态、CPU/磁盘余量、各项目路径绑定情况、正在持有的资源锁与排队队列，以及“强制释放锁 / 暂停某项目调度”安全开关。

### 8.2 桌面端三栏工作台布局

```text
+--------------------+---------------------------------+-------------------------------+
| 左侧栏 (240px)      | 中间主区 (任务看板 / DAG 视图)    | 右侧抽屉 (选中任务 / 预览 / 聊) |
|                    |                                 |                               |
| ◈ 全局收件箱 (3)    | 项目: FrostTD  [看板] [任务DAG]  | [T2] 冰霜塔 UI 按钮制作 (审核) |
| ◈ 所有项目概览      |                                 | 担当: UI美术 (codex · Mac)     |
|                    | 进行中 (2) | 待验收 (1) | 阻塞(0)| ───────────────────────────── |
| ── 项目列表 ──      | ┌────────┐   ┌──────────┐       | [产物预览] [会话(实时)] [事件] |
| ● FrostTD    [P80] | │T3 客户端│   │T2 UI美术 │       | ┌───────────────────────────┐ |
| ○ 3DBubble   [P50] | │🔒Unity锁│   │🖼 Gate待批│       | │   HTML/图片 沙箱审阅区     │ |
| ○ TacticsDemo  [暂停] | └────────┘   └──────────┘       | │   (bbox-review / 截图)    │ |
|                    |                                 | └───────────────────────────┘ |
| ── 全局治理 ──      | ┌────────┐                      | 意见: [_____________________] |
| ⚙ Skill 共享仓库    | │T1 策划 │ (已完成 ✓)           |       [ 打回修改 ]  [ 通过 ]  |
| ⚙ 角色与成员编制    | └────────┘                      | ───────────────────────────── |
| 🖥 Runner 与锁监控  |                                 | 快捷发消息给 codex: [发送...] |
+--------------------+---------------------------------+-------------------------------+
```

### 8.3 HTML 产物与交互式闸门安全沙箱方案
针对游戏研发中常见的交互式 HTML 报告（如 `FrostTD` 中的 `fui-cli` `bbox-review.html` 框选审阅工具或交互式战斗回放报表）：
- NAS 服务端将所有 `html_bundle` 产物通过独立子路径 `/sandbox/artifacts/<artifactId>/` 提供访问，响应头强制设置严格 CSP（禁止加载未知外部脚本、禁止访问父页面 Cookie 与 LocalStorage）。
- 前端使用 `<iframe sandbox="allow-scripts allow-forms">` 渲染预览，**不授予 `allow-same-origin`**，确保生成的 HTML 无法越权操作 Studio 控制面板。
- **Phase 2 交互式回传扩展**：沙箱内的网页（如 `bbox-review.html`）通过 `window.parent.postMessage({ type: 'studio.gate.submit', payload: ... }, '*')` 将用户框选后的 JSON 坐标回传给宿主页面，校验 Schema 后直接随闸门决议写入 `gates.response_payload_json`，Agent 醒来后即可直接读取结果继续生成切图与 Prefab。

---

## 9. NAS 轻量部署、安全与运维治理

### 9.1 NAS Docker 部署规范
- **容器镜像**：基于 `node:22-alpine` 构建多架构镜像（支持群晖/威联通/飞牛/绿联等常见 x86_64 与 ARM64 NAS）。运行期仅包含编译后的 Server JS 与静态 PWA 产物，体积可控在 ~150MB 内，空载内存 ~50–80MB。
- **单一持久化卷**：所有状态收口到容器内 `/data` 目录，挂载到 NAS 磁盘（如 `/volume1/docker/gamestudio/data:/data`）：
  - `/data/gamestudio.db`（SQLite WAL 主库）
  - `/data/backups/`（Server 内置定时任务每日使用 SQLite `.backup()` 增量热备，保留近 7 份）
  - `/data/artifacts/<projectId>/<taskId>/`（截图、HTML、报告与附件）
  - `/data/skills/`（Skill 附属脚本与资源包）
- **`docker-compose.yml` 参考**：

```yaml
services:
  gamestudio:
    image: gamestudio/server:latest
    container_name: gamestudio-server
    restart: unless-stopped
    ports:
      - "3900:3900"
    volumes:
      - /volume1/docker/gamestudio/data:/data
    environment:
      - NODE_ENV=production
      - STUDIO_PORT=3900
      - STUDIO_DATA_DIR=/data
      - STUDIO_ADMIN_PASSWORD=${STUDIO_ADMIN_PASSWORD}
      - STUDIO_TOKEN_SECRET=${STUDIO_TOKEN_SECRET}
```

- **外网安全访问与 PWA 启用**：由于手机安装 PWA 及部分浏览器安全策略需要 HTTPS，推荐在 NAS 上配合 **Tailscale（`tailscale serve` 自动签证书）** 或 **Cloudflare Tunnel / NAS 反向代理 + TLS** 暴露内网服务；Runner 通过 `wss://` 出站连回 NAS，全程无需在家用宽带路由开端口映射。

### 9.2 个人本机零 Docker 一键模式
对于暂时不部署在 NAS、想先在个人电脑试用或离线开发的场景，提供统一 CLI 入口：
- 执行 `gamestudio up`：在单进程/双进程本地模式下直接拉起轻量 Server（数据存 `~/.gamestudio` 或指定 `--data-dir`）并自动启动并配对本地 `NativeCliAdapter` Runner，打开浏览器即可使用，未来随时可将 SQLite 文件拷贝进 NAS 容器无缝迁移。

### 9.3 Mac / Windows Runner 安装、多项目绑定与自启
- **接入命令**：
  `npx @gamestudio/runner connect --server wss://nas.example.ts.net --token <runner_token> --name MacBook-M3`
- **多项目声明式配置文件（`~/.gamestudio-runner/config.json`）**：支持绑定多个项目目录、指定外置存储根路径（对应 `FrostTD` 将重产物放外置盘的约定）、配置本地 CLI 路径映射与 `studio/*` Git 同步策略：

```json
{
  "runnerName": "Mac-Workstation",
  "serverUrl": "wss://nas.example.ts.net",
  "adapter": "native-cli",
  "bridgePort": 3910,
  "cliPaths": {},
  "maxConcurrentRuns": 4,
  "resourcePools": { "host:unity-slot": 1, "host:build-slot": 1, "host:gpu": 1 },
  "artifactsRoot": "/Volumes/FData/MacStorage/GameStudioArtifacts",
  "cacheRoot": "/Volumes/FData/MacStorage/Caches",
  "gitSync": {
    "enabled": true,
    "branchPrefix": "studio/",
    "protectedBranches": ["main", "master"]
  },
  "projects": [
    {
      "projectSlug": "frost-td",
      "localPath": "/Volumes/FData/FrostTD",
      "repoKind": "git",
      "locks": ["unity-editor", "excel-config", "git-sync"]
    },
    {
      "projectSlug": "star-drifter",
      "localPath": "/Volumes/FData/StarDrifter",
      "repoKind": "git",
      "locks": ["unity-editor", "git-sync"]
    }
  ]
}
```

- **后台托管**：Runner 安装脚本内置生成 macOS `LaunchAgent` plist 与 Windows `schtasks`/后台服务配置，实现开机自启、断线指数退避重连（`1s -> 2s -> 5s -> 30s`）。

### 9.4 安全与磁盘生命周期治理
1. **最小权限控制**：
   - Web/手机端通过 `STUDIO_ADMIN_PASSWORD` 换取签名 HttpOnly Cookie（后续扩展成个人账号体系）；WS 连接握手校验同一会话凭证。
   - `Agent` 侧（进程环境变量 `STUDIO_RUN_ID`、提示词与外置沙箱目录）仅接触与单次执行绑定的不可预测 `runId`，签名 `task_token` 仅保存在本机 Runner 内存中并由 Runner Loopback 桥校验与转发，彻底避免密钥落入仓库或跨越项目越权。
2. **磁盘空间自动守卫**：
   - **NAS 端**：每日巡检过期产物（超过 `artifact_retention_days` 且未设置 `pinned=1` 的中间调试文件自动清除；所有经过制作人闸门审批通过的产物默认自动置 `pinned=1` 永久保留）。
   - **Runner 端**：每次创建临时运行沙箱目录、隔离子 Worktree 或生成构建包后，在任务流转至 `done` / `cancelled` 时触发可配置的清理钩子（例如自动清理超过 7 天的旧运行沙箱和 `Library/Temp/Logs`），并在可用磁盘低于阈值（如 20GB）时拒绝接新构建任务并向手机发出环境卡点告警。

### 9.5 性能预算与工程保障条款
- **稳态性能目标**：NAS 服务端稳态内存 **70–130MB**（空载 ~45–65MB）、CPU **<5%**；Mac/Win Runner 常驻内存 **40–70MB**；局域网/Tailscale 环境下 Web/手机端看板刷新 **<50ms**、交互指令送达 Runner **<120ms**。
- **NAS SQLite 写放大防护**：`transcript.delta` 逐字/逐切片流先经内存 WebSocket 实时广播给订阅端，**严禁按 token 频次直写 SQLite**；服务端对增量对话按 **`500ms–1s` 合并缓冲**或按完整 Turn/Tool 块批量开启短事务落盘，大幅降低机械盘 NAS IOPS 压力；大产物 HTTP Multipart 上传严格采用流式管道直写磁盘，禁止内存整包缓冲。
- **CLI 续聊低延迟（短时常驻）**：对支持双向流式输入的 CLI（如 Claude `stream-json`）保持空闲 **`5 分钟` TTL** 热进程常驻，把连续交互延迟从 `1.5–4s` 冷启压至 **`<200ms`**；不支持双向流的 CLI 自动走按回合 `resumeRun`。
- **移动端轻量化与重引擎防线**：图片产物入库同时生成轻量 **WebP 缩略图**（列表只加载缩略图并带 `ETag`/`Cache-Control`，点击大图再拉原件），长对话采用虚拟列表与单行折叠工具块；多项目并行时通过主机级 **`host:unity-slot`** 与 `host:build-slot` 池化锁控制单机并发重引擎实例数，防止多开 Unity Editor 触发 Swap 拖垮机器。

---

## 10. 分期路线、验收标准与默认决策

### 10.1 分期实施路线图
- **Phase 1（核心闭环 MVP — 单制作人 + 多项目 + 原生多 CLI 协同底座）**
  - **服务端与存储**：NAS Docker 镜像 + SQLite WAL 完整 Schema + HTTP Artifact 存储与沙箱预览 + 两级资源锁引擎 + DAG 调度器。
  - **执行桥**：跨 macOS/Windows 纯 Node.js `NativeCliAdapter` Runner（借鉴 MIT `stablyai/orca` 驱动机制）+ `studio/*` Git 托管同步 + `studio-mcp`（全套 13 工具）+ `studio-cli` + 角色 Skill 沙箱同步器。
  - **Web / 手机 PWA**：全局多项目收件箱、项目看板与树/DAG 视图、图片/Markdown/只读 HTML 沙箱闸门审批、点进任意具体 Agent 实时流式对话（支持排队与中断转向）与硬强杀、节点与锁状态面板。
  - **内置预设**：完整游戏研发 Role Profiles（制作人/策划/UI/3D/程序/QA）与 `FrostTD` 标杆模板验证。
- **Phase 2（团队协同与游戏工作流深化）**
  - 启用 `users` 多用户账号体系与项目级 RBAC（实现真实“真人 + Agent”混编分工、人类成员认领任务与交付）。
  - 交互式 HTML 闸门双向回传（如 `fui-cli` `bbox-review.html` 手机/桌面直接框选后一键将坐标回写给 Agent）。
  - Skill 版本对比、项目工作流模板库（一键实例化“标准 Unity 新功能研发流水线”）、可选 `OrcaDesktopAdapter`（支持需同步在桌面端观察原生会话的用户）。
  - 移动端原生通知推送（Web Push / 飞书 / 企微 / Telegram Bot 推送卡点与闸门提醒）。
- **Phase 3（全生命周期扩展与生态接入）**
  - 上线与运营能力包（Google Play/App Store/Steam 构建提交、版本发布闸门、线上崩溃/留存/变现分析 Agent 接入）。
  - 无头构建与渲染节点 Adapter（Headless Docker Build Runner / 云 GPU Blender 渲染节点）。

### 10.2 Phase 1 端到端验收标准（可测用例）
1. **NAS 部署与单机启动**：容器在模拟 ARM64/x64 环境下启动成功，常驻内存平稳在预算内，挂载 `/data` 重启后所有任务、对话与产物无丢失；`gamestudio up` 本机命令同样一键跑通。
2. **多项目隔离、锁并发与跨机 Git 安全同步**：在 Mac/Windows Runner 上同时绑定 `FrostTD` 与两个测试项目；验证 `FrostTD` 持有 `unity-editor` 锁期间另一项目可并发运行、同机 `host:build-slot` 排队生效；验证跨机 `studio/<epic>` 同步与 `git_worktree` 自动合入成功，且在制造脏工作区或合并冲突时能安全中止（不碰 `main`/`master`）并准确抛出卡点。
3. **跨 CLI 协作与防循环**：验证两个不同的 CLI（如 `claude`/`codex` 与 `opencode`）在任务中通过 `studio_ask_member` / `studio_reply_message` 经 NAS Server 互通并利用异步 Turn-Yield 唤醒完成协作；故意构造分歧并在第 3 轮触发自动拦截生成 `spec_conflict` 卡点。
4. **富媒体闸门体验（手机端）**：Agent 调用 `studio_upload_artifact` + `studio_request_gate` 后，手机 PWA 收件箱即时出现图片/报告审批卡片，打回并输入修改意见后原任务自动流转至 `changes_requested` 并唤醒对应 Agent 修改；点击通过后产物自动 `pinned` 并触发下游 DAG（并校验 `resume_task` 中途闸门唤醒继续执行）。
5. **实时直聊、队列转向与进程硬强杀**：从手机端打开活跃 Agent 对话流验证 JSONL 实时流推送、发送排队指令及“立即中断转向”触发进程树硬杀后同 `external_session_id` 续聊；点击“取消任务”验证 OS 进程树立即终止且锁即刻释放。

### 10.3 已确认核心架构决策与默认决策清单

#### 已与制作人确认的核心决策
- **独立轻量架构 + 借鉴 MIT Orca 驱动机制**：采用独立 NAS 控制面与纯 Node.js `NativeCliAdapter`（移植 `stablyai/orca` 开源多 CLI 启动/流式解析/续聊经验），不重 Fork Electron IDE，保留 `ExecutionAdapter` 可扩展接口。
- **跨机器交接与 `git_worktree` 合并策略**：同机亲和优先；跨机交接与并行子分支合入统一由 Runner 在专用 `studio/<epic-slug>` 分支下自动执行并校验 `project:git-sync` 锁，严守保护分支红线、脏工作区零覆写与冲突即中止报卡点原则。

#### 设计默认决策清单（`[设计默认决策]`）
以下细节由架构设计阶段默认拍板，供最终审批时一并核对：
1. **`[设计默认决策]` 全栈技术栈**：Node.js 22 LTS + TypeScript + Fastify + SQLite WAL + React/Vite/Tailwind PWA（兼顾 NAS 轻量与跨 Mac/Win 零原生依赖）。
2. **`[设计默认决策]` 鉴权渐进策略**：Phase 1 先采用单一制作人口令 + Runner 独立配对 Token + 按 Run 签发的短期 `task_token`，数据库同时预建完整 `users` 表以便 Phase 2 无迁移开启多人团队模式。
3. **`[设计默认决策]` 多项目并发默认策略**：同一工作站默认 `maxConcurrentRuns = 4`；Unity 类工程默认工作区策略为 `shared_locked`（避免复制 `Library/`），纯代码/Server/文档类默认允许 `git_worktree` 并行。
4. **`[设计默认决策]` 锁租约与防死循环阈值**：动态/静态锁默认租约 `300 秒`（由 Runner 心跳与 MCP 自动续期，Runner 失联超 `90 秒` 自动回收）；Agent 之间同一主题 `ask/reply` 默认上限 `3 轮`（超时 `15 分钟` 或超轮次即自动升级为人工卡点）。
5. **`[设计默认决策]` 大产物与实时流分离**：聊天/状态事件走 WebSocket，截图/HTML/日志等产物由 Runner 走 HTTP Multipart 直传 NAS 磁盘，避免阻塞 WS 控制信道。
6. **`[设计默认决策]` 主机级 MCP + Runner Loopback 桥 + 仓库外沙箱隔离**：`studio-mcp` 连本机 Runner `127.0.0.1:3910`（可选配置 WSL 网桥）；各 Run 的 `brief.md` 与角色 Skill 写入仓库外 `<artifactsRoot>/runs/<runId>/`，通过进程环境变量与提示词注入 `runId` 鉴权，绝不污染 `shared_locked` 仓库根目录。
7. **`[设计默认决策]` 显式完结语义、闸门双行为与退出安全网**：非闸门任务通过 `studio_complete_task` / `studio_fail_task` 明确流转；`gates.on_approve` 区分 `complete_task` 与 `resume_task`；主控拆解完毕仅结束拆解 Run，父 Epic 由子任务全 `done` 自动汇总；CLI 正常退出但未调终态/等待 MCP 工具时标为 `waiting_input` 绝不猜 `done`。
8. **`[设计默认决策]` MCP 短等 + 异步 Turn-Yield 唤醒**：`studio_acquire_lock`（内联短等默认 `15s`/上限 `30s`）与 `studio_ask_member`（`blocking=true`）在排队或待回复时立即让 Agent 结束当前回合，就绪后由 Runner 调用 `NativeCliAdapter.resumeRun` 唤醒，规避 60s MCP stdio 超时。
9. **`[设计默认决策]` `studio_ask_member` 确定性路由与咨询 Run**：按 `human` → `targetTaskId` → 同 Epic/项目活跃 Run → 24 小时内同 Epic 可恢复 `external_session_id` → 临时轻量 `consultation` 只读会话（不占写锁）→ `human_decision` 卡点顺序确定路由。
10. **`[设计默认决策]` 手机直聊默认排队 + 可选强杀转向**：向运行中的 Agent 发消息默认排队等当前回合结束无缝续聊（不破坏文件半成品），同时提供“立即中断转向”按钮触发 OS 进程树硬杀后立刻用新指令续聊。
11. **`[设计默认决策]` 性能预算与防退化保障**：NAS 对话增量采用内存广播 + `500ms–1s` 合并写 SQLite 事务（流式上传直写磁盘）；支持双向流的 CLI 保留 `5 分钟` 空闲热进程降低续聊冷启延迟；多项目并发叠加 `host:unity-slot` 池化锁防 OOM，移动端采用 WebP 缩略图与虚拟列表折叠工具块。

### 10.4 留给实现者决定的细节（Left to Builder）
以下具体工程选型不改变系统边界与对外协议，留待实现计划（`writing-plans`）与工程落地时由实现者择优决定：
- SQLite 访问层具体选用 `drizzle-orm` 还是手写类型安全 Repository 封装 `better-sqlite3`。
- Web 前端 UI 基础组件库（如 `shadcn/ui` + Radix）与 DAG 图表渲染库（如 `@xyflow/react` 或轻量 SVG 树视图）。
- 各 CLI 驱动（Claude/Codex/OpenCode/Antigravity）具体命令行版本探测、JSONL 分片容错缓存及 WS 断线重连具体抖动退避参数。
- 单元测试、SQLite 迁移测试与模拟 `MockCliAdapter` 集成测试的具体目录组织。
