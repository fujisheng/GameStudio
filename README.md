# GameStudio

面向个人开发者与游戏研发团队的 **AI Agent 原生游戏开发协同工作台**。  
通过自研 ACP（Agent Client Protocol）多 CLI 调度引擎、隔离 Git Worktree 三级合入漏斗、项目知识库与三账本长期记忆，以及极简三栏桌面 / Web / 移动端协同界面，让人类制作人与不同角色的 AI Agent（策划、程序、美术/UI、QA）在同一代码仓库中高效协作并交付可验证的工程与游戏资产。

---

## 核心特性

- **自研 ACP 多 CLI 调度与隔离执行**
  - 原生支持自发现本地订阅制 CLI（如 `opencode acp`、`agy acp`）并预留可插拔 `AgentRuntimeDriver` 扩展。
  - **严格角色与工具权限沙箱**：总控（Superintend）仅负责需求调度与信息中转，Worker 在隔离上下文中开发交付，Integrator 专责冲突消解。
  - **隔离 Worktree 与三级串行合入漏斗（L0 / L1 / L2）**：独立代码工单在 `.gamestudio/worktrees/` 中运行，经 `.gamestudio/gate.json` 确定性门禁与自动/人工审校后合入主干；支持 `serial_shared` 安全串行降级。
  - **多 CLI 额度容灾与跨 CLI 协同**：支持额度冷却池检测、同等级跨 CLI 自动接力（`ModelFailoverResolver`），以及 `worker_consult_peer`（只读会诊）、`worker_request_review`（异构盲审）与 `worker_delegate_stage`（阶段交棒）。
- **项目知识库（Wiki）与三账本长期记忆**
  - 自动扫描 `AGENTS.md`、`README.md` 与 `docs/` 目录（基于 `stat.dev` + `stat.ino` 与大小写无关路径双重去重，兼容 macOS APFS），按 `design / tech / art / qa / general` 分类并解析 `canonical / draft / superseded / archived` 生命周期。
  - 内置三账本记忆：`docs/_ledger/CONSTRAINTS.md`（不可压缩硬约束）、`docs/_ledger/REPO_MAP.md`（活地图）与 `docs/_ledger/STATE_DIGEST.md`（现状摘要）。
- **游戏研发能力包（Capability Packs v2 / `gs-cap`）**
  - `.agents/skills/` 收录策划（GDD、数值与经济/抽卡/心流仿真、叙事图校验、Luban 配表）、程序（Pure Core 架构守卫、Unity Bridge、Web 快速原型、L0–L4 测试与盲审）、美术（Style Bible、2D 切图与图集、3D Blender/glTF、骨骼音频、Shader/VFX）等专业技能，配套 `npm run gs-cap` 确定性校验 CLI。
- **Codex 风格极简三栏 UI 与离线自宿主视觉体系**
  - 左侧可调宽项目折叠树（默认 `252px`，`200..420px`）+ 中间纯净对话/看板/Wiki/任务报告画布 + 右侧非遮挡停靠检查栏（默认 `420px`，`340..680px`）。
  - 支持 Light / Dark 双主题与 6 套预设调色板（`neutral / warm / obsidian / slate / sage / amber`）、7 款自宿主离线字体（`@fontsource*`）与统一 256px 栅格 `<StudioIcon />`（`@phosphor-icons/react` + 自研领域图标）。
- **多端协同与零第三方穿透自建中转**
  - 同一套 React 前端同时服务 Web 工作台、**Tauri 2.4 macOS 桌面应用**（`apps/desktop`）与 **Capacitor 7 移动端外壳**（`apps/mobile`，支持 Android / iOS 与局域网 UDP 发现配对）。
  - 提供轻量自建外网中转服务 `@gamestudio/relay`（`apps/relay` + `deploy/relay/`），通过主动出站 WSS 隧道与双层鉴权实现外网手机安全访问本地工作室。

---

## 总体架构

```text
+-----------------------------------------------------------------------+
|                       多端客户端 (apps/web/dist)                       |
|   Web 浏览器工作台   |   Tauri 2.4 Desktop   |   Capacitor Mobile App  |
+-----------------------------------------------------------------------+
                 |  HTTP REST + WebSocket (/ws/client)
                 v  (外网可选经 @gamestudio/relay 出站 WSS 隧道)
+-----------------------------------------------------------------------+
|                    控制面服务端 (@gamestudio/server)                    |
|  Fastify 5 + better-sqlite3 (Migrations 001..023)                     |
|  - SchedulingOrchestrator / SchedulingEngine / EffectsQueue           |
|  - WorktreeManager & MergeQueueService (L0 -> L1 -> L2)               |
|  - ProjectKnowledgeService / ProjectLedgerService / TaskReportService |
|  - SchedulingMcpGateway (Loopback HTTP / Stdio MCP Bridge)            |
+-----------------------------------------------------------------------+
          |  ACP (NDJSON-RPC) + MCP              |  WS Bridge
          v                                      v
+----------------------------------+   +--------------------------------+
|     本地订阅制 AI CLI 运行时      |   |   分布式 Runner (@gamestudio/  |
|   opencode acp / agy acp / ...   |   |   runner) & studio-mcp CLI     |
+----------------------------------+   +--------------------------------+
```

### 技术栈

| 层级 | 核心技术 |
| :--- | :--- |
| **共享协议与 MCP** | TypeScript 5.7、`zod` 3.24 |
| **控制面服务端** | Node.js `>=22`、Fastify 5.2.2、`better-sqlite3` 11.9.1、`ws` 8.18、`sharp` 0.33 |
| **Web 工作台** | React 19、Vite 7.3.8、Tailwind CSS 4、`react-markdown`、`@phosphor-icons/react`、`@fontsource*` |
| **桌面端与移动端** | Tauri 2.4.0（Rust）、Capacitor 7.2.0（Android / iOS） |
| **测试与工程化** | npm Workspaces、Vitest 3.x、Playwright / Chromium CDP 实机校验 |

---

## 仓库目录结构

```text
GameStudio/
├── packages/
│   ├── protocol/               # 前后端共享类型、状态机、边界审计与 Zod Schema (@gamestudio/protocol)
│   └── studio-mcp/             # Stdio MCP 服务与 studio-cli 桥接 (@gamestudio/studio-mcp)
├── apps/
│   ├── server/                 # 控制面后端、SQLite 迁移 (001..023)、ACP 调度与知识库引擎 (@gamestudio/server)
│   ├── web/                    # React 19 极简三栏前端工作台 (@gamestudio/web)
│   ├── desktop/                # Tauri 2.4 macOS 桌面应用壳 (@gamestudio/desktop)
│   ├── mobile/                 # Capacitor 7 Android / iOS 移动应用壳 (@gamestudio/mobile)
│   ├── runner/                 # 远程/本地 Runner Agent 与原生 CLI 适配器 (@gamestudio/runner)
│   └── relay/                  # 零第三方依赖自建外网 WSS 中转服务 (@gamestudio/relay)
├── scripts/
│   ├── capabilities/           # gs-cap 能力包 v2 统一 CLI 与确定性校验/仿真工具
│   ├── check-migrations.mjs    # SQLite 迁移前缀唯一性校验 (001..023)
│   ├── sync-versions.mjs       # 跨端单源版本号同步与校验
│   ├── server-daemon.mjs       # macOS launchd 守护进程管理脚本
│   ├── release-lan.mjs         # Web/Desktop/Mobile 局域网发布产物构建
│   ├── publish-mobile-release.mjs
│   ├── init-release-keys.mjs   # 发布签名密钥初始化工具
│   └── verify-web-real.mjs     # 零 Mock 真实服务端 + 无头 Chromium 实机验收
├── deploy/
│   └── relay/                  # Relay Docker / Caddy / systemd 参数化部署模板
├── .agents/skills/             # 随仓挂载的游戏研发与工程专用 Skills
├── .github/workflows/          # GitHub Actions 多端构建与发版流水线
├── docs/
│   ├── _ledger/                # 三账本长期记忆 (CONSTRAINTS / REPO_MAP / STATE_DIGEST)
│   ├── design/                 # 策划与产品规划文档
│   ├── tech/                   # 技术架构、调度、中转与发版规范
│   ├── art/                    # UI 设计规范、图标/字体体系与基准参考图
│   ├── qa/                     # 质量验证与验收基线
│   └── superpowers/            # Phase 1 历史设计归档 (status: superseded)
├── Dockerfile                  # 控制面服务端容器镜像构建文件
├── docker-compose.yml          # 控制面服务端 Compose 编排示例
├── AGENTS.md                   # AI Agent 协作与岗位交付规范
└── package.json                # Monorepo 根脚本与工作区配置
```

---

## 环境要求与快速启动

### 1. 基础环境

- **Node.js**：`>= 22`（CI 使用 Node.js 22）
- **包管理器**：`npm`（使用仓库根 `package-lock.json` 与 npm Workspaces）
- **原生端打包（按需）**：
  - macOS 桌面端：Rust toolchain + Xcode Command Line Tools
  - Android / iOS 端：JDK 21 + Android SDK / Xcode

### 2. 安装依赖与全仓构建

```bash
npm ci
npm run build
```

> 若在双盘或定制工作站环境下运行，建议将临时目录与数据目录指向大容量持久化存储（例如设置 `TMPDIR` 与 `STUDIO_DATA_DIR`）。

### 3. 启动控制面服务端

```bash
STUDIO_DATA_DIR=./data \
STUDIO_HOST=127.0.0.1 \
STUDIO_PORT=3900 \
STUDIO_ADMIN_USERNAME=admin \
STUDIO_ADMIN_PASSWORD=<请替换为强口令> \
node apps/server/dist/index.js
```

启动后访问 `http://127.0.0.1:3900` 即可使用内置构建好的 Web 工作台；若需前端热更新开发，可同时启动 Vite 开发服务器：

```bash
npm run dev -w @gamestudio/web
```

### 4. 常用环境变量

#### 控制面服务端（`apps/server/src/config.ts`）

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `STUDIO_HOST` | `0.0.0.0` | HTTP/WS 监听地址 |
| `STUDIO_PORT` | `3900` | 控制面服务端口 |
| `STUDIO_DATA_DIR` | `~/.gamestudio` | SQLite 数据库、附件与运行状态目录 |
| `STUDIO_ADMIN_USERNAME` | `admin` | 初始管理员用户名 |
| `STUDIO_ADMIN_PASSWORD` | `gamestudio` | 初始管理员口令（生产或局域网暴露时务必覆盖） |
| `STUDIO_TOKEN_SECRET` | 随机 32 字节 hex | 会话与任务令牌签名密钥（建议持久化设置） |
| `STUDIO_COOKIE_SECURE` | `false` | 是否启用 `Secure` Cookie（HTTPS 反代场景设为 `true`） |
| `STUDIO_WEB_DIST_DIR` | 自动探测 `apps/web/dist` | 显式指定静态前端构建目录 |
| `STUDIO_DISCOVERY_ENABLED` | `true` | 是否开启局域网 UDP 设备发现广播 |

#### 自建中转服务端（`apps/relay/src/config.ts`）

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `RELAY_SHARED_SECRET` | 必填（`>= 8` 字符） | 桌面端与 Relay 隧道握手的共享密钥 |
| `RELAY_HOST` / `RELAY_PORT` | `127.0.0.1` / `3910` | Relay 监听地址与端口 |
| `RELAY_REQUIRE_TLS` | `false` | 设为 `true` 时拒绝非 TLS / 非 HTTPS 反代流量（返回 `426`） |
| `RELAY_PUBLIC_URL` | 空 | 公网访问根地址 |

---

## 开发、门禁与测试命令

| 命令 | 说明 |
| :--- | :--- |
| `npm run build` | 编译 `packages/*`、`apps/server`（含 SQLite 迁移复制）与 `apps/web` |
| `npm run typecheck` | 全仓 TypeScript 类型检查（`tsc -b` + `@gamestudio/web`） |
| `npm test` | 运行 Vitest 全量自动化测试（覆盖 `protocol`、`studio-mcp`、`runner`、`server`、`relay`、`web` 共 142 个测试文件） |
| `node scripts/check-migrations.mjs` | 校验 `apps/server/src/db/migrations/` 下所有迁移文件前缀唯一性 |
| `node scripts/sync-versions.mjs --check` | 校验根包、Server、Web、Desktop（Tauri/Cargo）、Mobile（Android/iOS）版本号一致性 |
| `npm run verify:ui-real` | 启动零 Mock 真实服务端并使用本机无头 Chromium 执行端到端 UI 与几何验收 |
| `npm run gs-cap -- list` | 查看并调用 Capability Pack v2 确定性校验与游戏研发仿真工具 |

### macOS 后台守护与跨端构建脚本

- **macOS `launchd` 服务管理**：`npm run server:install-agent` / `server:status` / `server:restart` / `server:stop`
- **Tauri 桌面端打包**：`npm run build:mac -w @gamestudio/desktop`（详见 [gamestudio-desktop-release](.agents/skills/gamestudio-desktop-release/SKILL.md)）
- **Capacitor 移动端构建**：`npm run sync -w @gamestudio/mobile`、`npm run build:android -w @gamestudio/mobile`
- **Docker 部署控制面**：参考根 `Dockerfile` 与 `docker-compose.yml`
- **自建外网 Relay 部署**：参考 `deploy/relay/deploy-relay.sh` 与 [self-hosted-relay-deploy-runbook.md](docs/tech/self-hosted-relay-deploy-runbook.md)

---

## 核心开发约束

1. **UI 极简三栏与非遮挡停靠**：桌面端固定三栏协同布局（左侧项目树、中间纯净画布、右侧非遮挡停靠检查栏），所有外观、调度、网络与安全配置收口至左下角头像菜单进入的 5 分类设置中心；组件样式统一复用 `apps/web/src/index.css` 的 `--gs-*` 令牌与 `apps/web/src/lib/palettes.ts` 的 6 套调色板。
2. **总控角色边界**：Superintend 总控仅执行任务调度与状态中转，不得越界产出具体技术实现方案或预览代码；边界由 `@gamestudio/protocol` 的 `auditCoordinatorBoundary` 结构化校验保护。
3. **现行文档与历史隔离**：`docs/` 遵循 YAML Frontmatter 生命周期（`canonical / draft / superseded / archived`）；`docs/superpowers/*` 为 Phase 1 历史归档（`status: superseded`），不作为现行开发约束。
4. **安全与凭据卫生**：`.env*`、`.gamestudio/`、本地数据库（`*.db*`）、发布签名密钥（`*.keystore` / `*.jks` / `*.p12` / `*.minisign.key` / `signing/`）与 `artifacts/` 均已被 `.gitignore` 排除，严禁将密钥、口令、个人数据或临时产物提交入库。

---

## 文档索引

### 长期记忆与研发规范
- [AGENTS.md](AGENTS.md) — AI Agent 协作与各岗位交付契约
- [CONSTRAINTS.md](docs/_ledger/CONSTRAINTS.md) — 不可压缩硬约束与关键决策账本
- [REPO_MAP.md](docs/_ledger/REPO_MAP.md) — 项目活地图与关键模块索引
- [STATE_DIGEST.md](docs/_ledger/STATE_DIGEST.md) — 现行系统状态摘要

### 产品与架构
- [gamestudio-product-plan.md](docs/design/gamestudio-product-plan.md) — 产品定位与自举研发规划（v2）
- [gamestudio-architecture-v2.md](docs/tech/gamestudio-architecture-v2.md) — 现行技术架构与 HTTP/UI 模块索引（v2）
- [developer-guide.md](docs/tech/developer-guide.md) — 仓库开发指南、工作区命令与发布配置说明
- [scheduling-acp-architecture.md](docs/tech/scheduling-acp-architecture.md) — 自研 ACP 调度与隔离 Worktree 架构规范
- [coordinator-role-boundary.md](docs/tech/coordinator-role-boundary.md) — Superintend 总控角色边界规范
- [capability-packs-v2-guide.md](docs/tech/capability-packs-v2-guide.md) — Capability Pack v2 能力包与 `gs-cap` 指南
- [self-hosted-relay-deploy-runbook.md](docs/tech/self-hosted-relay-deploy-runbook.md) — 自建外网中转服务器部署 Runbook
- [update-distribution-architecture.md](docs/tech/update-distribution-architecture.md) — 多端同构更新分发架构

### 美术、UI 与质量基线
- [ui-design-system.md](docs/art/ui-design-system.md) — UI 设计规范与基准参考图集（v2）
- [icon-system-upgrade-v1.md](docs/art/icon-system-upgrade-v1.md) — 全站 `<StudioIcon />` 图标体系规范
- [verification-baseline.md](docs/qa/verification-baseline.md) — 质量验证与验收基线
