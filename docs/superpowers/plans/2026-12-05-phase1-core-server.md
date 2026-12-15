---
status: superseded
version: 1.0
superseded_by: docs/tech/gamestudio-architecture-v2.md
---

# GameStudio Phase 1 (Plan 1/3) — Core Protocol & NAS Control Plane Server Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 搭建 GameStudio Monorepo 与共享契约包（`packages/protocol`），并实现可独立运行与测试的轻量级 NAS 控制面服务端（`apps/server`），完整覆盖多项目/角色/Skill/统一成员、任务 DAG 与 Epic 自动汇总、两级资源锁、卡点/双向闸门/流式产物与沙箱网关、防死循环跨成员会话、13 工具 MCP 服务端分发器、WebSocket Hub 及防写放大合并落盘。

**Architecture:** 全栈 TypeScript 单仓分层架构：`packages/protocol` 导出单一真相源的 Zod Schema 与状态机校验规则；`apps/server` 基于 Fastify + `ws` + `better-sqlite3`（WAL 模式），按领域服务拆分为 Catalog、DAG/Scheduler、Two-Tier Locks、Blockers/Gates/Artifacts、Conversations/MCP Dispatcher、WS Hub 与 `TranscriptCoalescer`。

**Tech Stack:** Node.js >= 22 LTS（本机 `v24.22.2`）、npm workspaces、TypeScript 5.x、Zod、Fastify + `@fastify/cookie` + `@fastify/multipart`、`ws`、`better-sqlite3`、`sharp`（WebP 缩略图，带损坏输入降级保护）、Vitest。

**Spec:** `/Volumes/FData/GameStudio/docs/superpowers/specs/2026-12-05-gamestudio-design.md`

### Phase 1 子系统拆解说明（Scope Check）
按 `writing-plans` 独立子系统拆解原则，Phase 1 拆为 3 份可独立交付与验证的计划（每份产出可编译、可独立跑通测试的软件）：
1. **Plan 1（本文档）**：`packages/protocol` + `apps/server`（NAS 控制面完整 HTTP/WS 服务与测试套件）
2. **Plan 2（后续）**：`apps/runner`（`NativeCliAdapter` 借鉴 MIT `stablyai/orca`、Loopback 桥、`studio/*` Git 同步）+ `packages/studio-mcp`（stdio MCP 与 `studio-cli`）+ `gamestudio up` 与 NAS `Dockerfile`
3. **Plan 3（后续）**：`apps/web`（响应式手机/桌面 PWA、虚拟列表、WebP 缩略图、HTML 沙箱审阅）+ Phase 1 端到端验收

---

## Global Constraints

- 运行时下限：Node.js `>= 22 LTS`（NAS 容器目标 `node:22-alpine`，本机 `v24.22.2`）；使用 Node 内置 npm workspaces 管理 `packages/*` 与 `apps/*`，不强依赖额外包管理器。
- SQLite 强制开启 `PRAGMA journal_mode = WAL;`、`PRAGMA foreign_keys = ON;`、`PRAGMA busy_timeout = 5000;`；所有持久化数据收口至 `STUDIO_DATA_DIR`（容器默认 `/data`：`gamestudio.db`、`backups/` 保留近 7 份热备、`artifacts/`、`skills/`）。
- 任务状态枚举限定 9 个值对应设计文档 §5.6 的 8 组状态：`backlog | ready | queued | in_progress | blocked | in_review | changes_requested | done | cancelled`；Run 状态限定 10 个值：`starting | running | waiting_lock | waiting_reply | waiting_input | paused_gate | succeeded | failed | cancelled | lost`。
- 资源锁两级命名空间：`runner:<runnerId>:project:<projectId>:<resourceName>`（独占容量 1）与 `runner:<runnerId>:host:<poolName>`（容量取自 `runners.resource_pools_json`，含 `host:unity-slot`、`host:build-slot`、`host:gpu`）；默认租约 `300s`，Runner 失联宽限期 `90s`。
- 跨成员问答防死循环守卫：同一 `(task_id, turn_pair_id)` 自动往返上限 `3 轮` 或等待超时 `15 分钟`，触发后自动终止传递并生成 `spec_conflict` / `human_decision` 卡点。
- 性能防线：`transcript.delta` 纯内存 WS 实时广播，SQLite 按 `500ms` 窗口合并缓冲（完整 Turn/Tool 块立即刷盘）；产物上传必须采用 HTTP Multipart 流式管道直写磁盘，禁止内存整包缓冲；HTML 产物托管响应头强制严格 CSP 隔离且无 Cookie 透传。
- 安全边界：`task_token`（HMAC-SHA256）绑定 `{ projectId, taskId, runId, memberId, roleProfileId, exp }`，Run 结束或取消立即吊销，严禁跨项目越权；产物路径校验禁止任何 `..` 或 `\` 穿越。
- 用户面向文案与代码注释使用中文，技术标识符/API/Schema 名称保持英文。

## Review Focus

1. **高频流式 Delta 写放大与 SQLite 锁竞争**（8 个并发 Run 1 秒内各突发 100 条 `transcript.delta`）→ 必须毫秒级广播给 WS 订阅端，且 SQLite 合并为每个 Run 每秒 `<= 2` 次批量写事务、无 `SQLITE_BUSY`、片段顺序 100% 完整（由 Task 8 集成测试固定）。
2. **Runner 异常掉线后的僵尸资源锁与优先级抢占**（持 `project:unity-editor` 与 `host:unity-slot` 的 Runner 断联）→ `90s` 宽限期内保留不误杀，超过 `90s` 自动回收并按 `(project.priority DESC, task.priority ASC, requested_at ASC)` 授予队列首位等待者（由 Task 5 测试固定）。
3. **DAG 环路、跨项目非法依赖与 Epic 混合终态汇总**（写入 `A->B->C->A` 环或跨项目依赖必须报错拒绝；Epic 子任务含 `done` + `cancelled` 混合态时，`require_final_gate=0` 自动转 `done`，`require_final_gate=1` 自动创建汇总闸门）（由 Task 4 测试固定）。
4. **跨项目越权与已吊销 `task_token` 重放**（持 Project A 有效 `task_token` 访问 Project B 任务/锁/产物，或 Run 取消后重放旧 `task_token`）→ 全部返回 `403`（由 Task 2 与 Task 7 测试固定）。
5. **路径穿越文件名、损坏图片缩略图崩溃与 HTML 沙箱逃逸**（上传 `../../evil.png` 或含 `\` 文件名必须拒绝；非图像字节以 `kind='image'` 上传时缩略图生成失败须降级返回 `thumbnailReady: false` 而非中断上传；`/sandbox/artifacts/:id/*` 响应头必须带严格 CSP 且拒绝设置/读取同源 Cookie）（由 Task 6 与 Task 8 测试固定）。

---

## File Structure Map

```text
GameStudio/
├── package.json                                  # npm workspaces 根配置与统一脚本
├── tsconfig.base.json                            # 共享严格 TypeScript 基线配置 (NodeNext/ES2023)
├── vitest.workspace.ts                           # 跨包 Vitest 工作区配置
├── .gitignore
├── packages/protocol/
│   ├── package.json
│   ├── tsconfig.json
│   ├── src/
│   │   ├── enums.ts                              # 任务/Run/卡点/闸门/锁/角色等全量枚举与常量
│   │   ├── state-machine.ts                      # 任务合法流转表与 assertTaskTransition
│   │   ├── entities.ts                           # 领域实体的 Zod Schema 与 TS 类型
│   │   ├── ws-protocol.ts                        # Server↔Runner 与 Server↔Web 双向消息契约
│   │   ├── mcp-schemas.ts                        # 13 个 studio-mcp 工具输入/输出 Schema
│   │   └── index.ts                              # 统一出口
│   └── tests/protocol.test.ts
└── apps/server/
    ├── package.json
    ├── tsconfig.json
    └── src/
        ├── config.ts                             # 环境变量解析与默认阈值常量
        ├── db/
        │   ├── database.ts                       # WAL 初始化、迁移执行器与 7 份热备轮转
        │   └── migrations/001_initial.sql        # 20 张领域表 + schema_migrations
        ├── auth/
        │   ├── password.ts                       # scrypt 哈希与安全校验
        │   ├── tokens.ts                         # Session/Runner Token 哈希与 task_token HMAC 签发吊销
        │   └── auth-service.ts                   # 默认管理员初始化、登录/Cookie 校验、Runner 配对校验
        ├── services/
        │   ├── seed-presets.ts                   # 幂等写入 10 个内置游戏角色预设与默认制作人
        │   ├── project-service.ts                # 多项目 CRUD、暂停/恢复、Runner 路径绑定
        │   ├── runner-service.ts                 # Runner 注册、心跳、探活与失联标记
        │   ├── skill-service.ts                  # Skill 仓库、SHA-256 contentHash、一键 Promote
        │   ├── member-service.ts                 # RoleProfile、统一 Member 与跨项目授权
        │   ├── dag-service.ts                    # DFS 环检测、就绪重算与 Epic 汇总判断
        │   ├── task-service.ts                   # 任务 CRUD、拆解子任务、状态流转、完结/失败/取消
        │   ├── scheduler-service.ts              # 同机亲和 + 优先级调度选路、Run 创建、退出安全网
        │   ├── lock-service.ts                   # 两级资源锁、300s 租约续期、90s 掉线回收与等待队列
        │   ├── blocker-service.ts                # 类型化卡点上报、解决与跨项目聚合查询
        │   ├── gate-service.ts                   # 双向审批闸门（complete_task / resume_task）与决策
        │   ├── artifact-service.ts               # 流式落盘、路径穿越防护、WebP 缩略图、过期清理
        │   ├── conversation-service.ts           # 会话、分页消息、3 轮/15 分钟防循环与咨询路由
        │   └── mcp-dispatcher.ts                 # 13 工具统一鉴权与服务端动作分发
        ├── realtime/
        │   ├── transcript-buffer.ts              # 500ms 合并缓冲批写 SQLite 防 IOPS 写放大
        │   └── ws-hub.ts                         # /ws/runner 与 /ws/client 双向通道、心跳与超时巡检
        ├── http/
        │   ├── middleware.ts                     # Cookie 鉴权、统一错误映射与安全响应头
        │   └── routes/
        │       ├── auth.routes.ts                # 登录/登出/当前用户/Runner Token 管理
        │       ├── projects.routes.ts            # 项目与绑定管理
        │       ├── catalog.routes.ts             # Skills / RoleProfiles / Members / Runners
        │       ├── tasks.routes.ts               # 任务/DAG/Run/直聊/锁强释
        │       ├── inbox.routes.ts               # 跨项目闸门/卡点全局收件箱与裁决
        │       └── artifacts.routes.ts           # 流式上传、缩略图、原件与 /sandbox/artifacts CSP 网关
        ├── app.ts                                # assembleApp / buildServer 依赖组装
        └── index.ts                              # CLI/Docker 启动入口与优雅关停
```

---

### Task 1: Monorepo 初始化与 `packages/protocol` 共享 Schema 及状态机

**Files:**
- Create: `package.json`
- Create: `tsconfig.base.json`
- Create: `vitest.workspace.ts`
- Create: `.gitignore`
- Create: `packages/protocol/package.json`
- Create: `packages/protocol/tsconfig.json`
- Create: `packages/protocol/src/enums.ts`
- Create: `packages/protocol/src/state-machine.ts`
- Create: `packages/protocol/src/entities.ts`
- Create: `packages/protocol/src/ws-protocol.ts`
- Create: `packages/protocol/src/mcp-schemas.ts`
- Create: `packages/protocol/src/index.ts`
- Test: `packages/protocol/tests/protocol.test.ts`

**Interfaces:**
- Consumes: 无（首任务）
- Produces (`@gamestudio/protocol`):
  - 枚举常量与 Zod Schema：`TaskStatusSchema`, `RunStatusSchema`, `BlockerCategorySchema`, `GateTypeSchema`, `GateOnApproveSchema`, `ArtifactKindSchema`, `MessageTypeSchema`, `RoleDepartmentSchema`, `MemberKindSchema`, `WorkspaceModeSchema`, `McpToolNameSchema`
  - 状态机函数：`canTransitionTask(from: TaskStatus, to: TaskStatus): boolean`, `assertTaskTransition(from: TaskStatus, to: TaskStatus): void`
  - 契约 Schema：`TaskTokenPayloadSchema`, `ProjectSchema`, `RunnerSchema`, `SkillSchema`, `RoleProfileSchema`, `MemberSchema`, `TaskSchema`, `TaskRunSchema`, `BlockerSchema`, `GateSchema`, `ArtifactSchema`, `ServerToRunnerMessageSchema`, `RunnerToServerMessageSchema`, `ServerToWebEventSchema`, `McpToolInputSchemas`, `McpToolOutputSchemas`

- [ ] **Step 1: 初始化 Git 仓库与 Monorepo 骨架配置**

创建根目录 `package.json`（配置 `"workspaces": ["packages/*", "apps/*"]`、`"type": "module"`、`"scripts": { "test": "vitest run", "typecheck": "tsc -b" }`，以及根 `devDependencies`: `typescript`、`vitest`）、`tsconfig.base.json`、`vitest.workspace.ts`、`.gitignore`（忽略 `node_modules`、`dist`、`.gamestudio`、`data/`、`*.db*`）以及 `packages/protocol/{package.json,tsconfig.json}`（`protocol` 含 `"scripts": { "test": "vitest run" }` 与 `"dependencies": { "zod": "^3.24.0" }`）；执行 `git init && npm install`。

- [ ] **Step 2: 编写 `packages/protocol/tests/protocol.test.ts` 失败测试**

```typescript
import { describe, expect, it } from "vitest";
import {
  canTransitionTask,
  assertTaskTransition,
  ServerToRunnerMessageSchema,
  RunnerToServerMessageSchema,
  McpToolInputSchemas,
  McpToolNameSchema,
} from "../src/index.js";

describe("@gamestudio/protocol", () => {
  it("enforces valid task status transitions and rejects illegal jumps", () => {
    expect(canTransitionTask("ready", "queued")).toBe(true);
    expect(canTransitionTask("in_review", "in_progress")).toBe(true);
    expect(canTransitionTask("done", "in_progress")).toBe(false);
    expect(() => assertTaskTransition("backlog", "done")).toThrow(/illegal/i);
  });

  it("validates discriminated WS runner protocol frames", () => {
    const start = ServerToRunnerMessageSchema.parse({
      type: "run.start",
      runId: "11111111-1111-4111-8111-111111111111",
      taskToken: "tok",
      projectId: "p1",
      taskId: "t1",
      agentId: "claude",
      localPath: "/Volumes/FData/FrostTD",
      workspaceMode: "shared_locked",
      briefMd: "# Brief",
      skills: [],
    });
    expect(start.type).toBe("run.start");

    const delta = RunnerToServerMessageSchema.parse({
      type: "transcript.delta",
      runId: "11111111-1111-4111-8111-111111111111",
      seq: 1,
      eventKind: "assistant_delta",
      text: "hello",
      ts: Date.now(),
    });
    expect(delta.seq).toBe(1);
  });

  it("exposes exact 13 MCP tool schemas with optional runId and gate onApprove", () => {
    expect(McpToolNameSchema.options).toHaveLength(13);
    const gateInput = McpToolInputSchemas.studio_request_gate.parse({
      gateType: "interactive_review",
      onApprove: "resume_task",
      title: "bbox confirm",
      summaryMd: "confirm rects",
      artifactIds: ["a1"],
    });
    expect(gateInput.onApprove).toBe("resume_task");
    expect(() =>
      McpToolInputSchemas.studio_acquire_lock.parse({
        scope: "project",
        resourceName: "unity-editor",
        inlineWaitSec: 31,
      })
    ).toThrow();
  });
});
```

- [ ] **Step 3: 运行测试确认失败**

Run: `npm test -w @gamestudio/protocol`
Expected: FAIL with module/export not found (`../src/index.js`).

- [ ] **Step 4: 实现 `packages/protocol/src/*` 全量导出**

1. `enums.ts`：定义 spec 第 5 节全部精确枚举（9 个 `TaskStatus` 枚举、10 个 `RunStatus` 枚举、6 个 `BlockerCategory`、6 个 `GateType`、`GateOnApprove`、7 个 `ArtifactKind`、9 个 `MessageType`、6 个 `RoleDepartment`、`MemberKind`、`WorkspaceMode`、13 个 `McpToolName`）。
2. `state-machine.ts`：声明 `TASK_TRANSITIONS: Readonly<Record<TaskStatus, readonly TaskStatus[]>>`，严格覆盖 `backlog -> ready | cancelled`、`ready -> queued | in_progress | blocked | cancelled`、`queued -> in_progress | ready | blocked | cancelled`、`in_progress -> blocked | in_review | done | cancelled`、`blocked -> ready | in_progress | cancelled`、`in_review -> done | changes_requested | in_progress | blocked | cancelled`、`changes_requested -> ready | queued | in_progress | cancelled`、`done -> []`、`cancelled -> []`；实现 `canTransitionTask` 与 `assertTaskTransition`（报错包含 `Illegal task transition`）。
3. `entities.ts`：用 Zod 定义各领域实体及 `TaskTokenPayloadSchema`（`{ projectId, taskId, runId, memberId, roleProfileId, exp }`）。
4. `ws-protocol.ts`：使用 `z.discriminatedUnion("type", [...])` 定义 `ServerToRunnerMessageSchema`（`skills.sync`, `run.start`, `run.message`, `run.cancel`, `git.sync`, `git.merge`, `mcp.result`, `lock.granted`, `lock.revoked`）、`RunnerToServerMessageSchema`（`runner.register`, `runner.heartbeat`, `mcp.invoke`, `run.started`, `run.failed`, `run.exited`, `git.sync_result`, `git.merge_result`, `transcript.delta`, `cleanup.report`）和 `ServerToWebEventSchema`（`task.updated`, `run.updated`, `transcript.delta`, `blocker.updated`, `gate.updated`, `lock.updated`, `runner.updated`）。
5. `mcp-schemas.ts`：定义全部 13 个工具输入与输出 Schema（`runId?: string` 可选以便注入默认 `STUDIO_RUN_ID`，`studio_acquire_lock.inlineWaitSec` 校验 `min(0).max(30).default(15)`，`studio_request_gate.onApprove` 必填 `'complete_task' | 'resume_task'`）。
6. `index.ts`：重新导出全部模块并执行 `tsc -b packages/protocol` 类型检查。

- [ ] **Step 5: 运行类型检查与测试确认通过**

Run: `npx tsc -p packages/protocol/tsconfig.json --noEmit && npm test -w @gamestudio/protocol`
Expected: PASS (3/3 tests passing, zero TS errors).

- [ ] **Step 6: Commit**

```bash
git add package.json tsconfig.base.json vitest.workspace.ts .gitignore packages/protocol
git commit -m "feat(protocol): initialize monorepo and shared protocol schemas"
```

---

### Task 2: SQLite WAL 数据库迁移、自动备份与鉴权/令牌服务

**Files:**
- Create: `apps/server/package.json`
- Create: `apps/server/tsconfig.json`
- Create: `apps/server/src/config.ts`
- Create: `apps/server/src/db/database.ts`
- Create: `apps/server/src/db/migrations/001_initial.sql`
- Create: `apps/server/src/auth/password.ts`
- Create: `apps/server/src/auth/tokens.ts`
- Create: `apps/server/src/auth/auth-service.ts`
- Test: `apps/server/tests/db-auth.test.ts`

**Interfaces:**
- Consumes: `TaskTokenPayloadSchema` (`@gamestudio/protocol`)
- Produces:
  - `loadServerConfig(env?: NodeJS.ProcessEnv): ServerConfig`
  - `openDatabase(dataDir: string): Database.Database`
  - `runMigrations(db: Database.Database): void`
  - `backupDatabase(db: Database.Database, backupsDir: string, keepCount?: number): Promise<string>`
  - `hashPassword(plain: string): string` / `verifyPassword(plain: string, stored: string): boolean`
  - `signTaskToken(payload: TaskTokenPayload, secret: string): string` / `verifyTaskToken(token: string, secret: string, revocationSet: TaskTokenRevocationSet): TaskTokenPayload`
  - `class TaskTokenRevocationSet { revoke(runId: string): void; isRevoked(runId: string): boolean }`
  - `class AuthService { constructor(db, config); ensureDefaultAdmin(): string; loginWithPassword(username, password, userAgent?): { sessionToken, user }; verifySessionToken(rawToken): AuthUser | null; logout(rawToken): void; createRunnerToken(name): { id, plainToken }; verifyRunnerToken(plainToken): { id, runnerId } | null; revokeRunnerToken(id): void }`

- [ ] **Step 1: 创建 `apps/server` 包定义并编写 `apps/server/tests/db-auth.test.ts` 失败测试**

在 `apps/server/package.json` 配置 `"scripts": { "test": "vitest run" }` 并声明依赖 `@gamestudio/protocol`、`fastify`、`@fastify/cookie`、`@fastify/multipart`、`ws`、`better-sqlite3`、`sharp` 及 devDependencies `@types/better-sqlite3`、`@types/ws`，执行 `npm install`；编写测试覆盖：
1. `openDatabase` + `runMigrations` 验证 `PRAGMA journal_mode` 返回 `wal`、`PRAGMA foreign_keys` 返回 `1`，20 张业务表全部存在，重复调用 `runMigrations` 幂等不报错。
2. `backupDatabase` 连续执行 9 次备份后 `backups/` 目录仅保留最新 7 份 `.db` 文件。
3. `AuthService.ensureDefaultAdmin` + `loginWithPassword` 成功签发 Session，错误密码失败，Cookie Hash 入库不存明文；Runner Token 创建、校验及吊销。
4. `signTaskToken` / `verifyTaskToken` 校验成功，过期 Token 抛 401/403 错，`TaskTokenRevocationSet.revoke(runId)` 后重放立刻拒绝（Review Focus #4 底层验证）。

- [ ] **Step 2: 运行测试确认失败**

Run: `npm test -w @gamestudio/server -- tests/db-auth.test.ts`
Expected: FAIL with missing files/exports.

- [ ] **Step 3: 实现 `config.ts`、`database.ts`、`001_initial.sql` 与 `auth/*`**

- `001_initial.sql`：严格按设计文档第 5.1–5.10 节创建全部 20 张表（`users`, `sessions`, `runner_tokens`, `projects`, `runner_project_bindings`, `runners`, `skills`, `role_profiles`, `members`, `project_members`, `tasks`, `task_dependencies`, `task_runs`, `blockers`, `gates`, `artifacts`, `conversations`, `messages`, `resource_locks`, `lock_wait_queue`）及高频查询索引（如 `tasks(project_id, status)`, `messages(conversation_id, created_at)`, `lock_wait_queue(lock_key, status)`）。
- `database.ts`：`openDatabase` 自动创建 `dataDir/{artifacts,skills,backups}`，设置 `WAL` + `foreign_keys = ON` + `busy_timeout = 5000`；`backupDatabase` 使用 `await db.backup(targetPath)` 并按 mtime 清理仅保留最近 `keepCount = 7` 份。
- `password.ts` & `tokens.ts`：Node 内置 `crypto.scryptSync` + `timingSafeEqual` 实现密码与 Token 处理；`signTaskToken` 使用 `base64url(payload).hmacSha256` 格式并与 `TaskTokenRevocationSet`（带过期清理）配合检验。

- [ ] **Step 4: 运行测试确认通过**

Run: `npm test -w @gamestudio/server -- tests/db-auth.test.ts`
Expected: PASS (4/4 tests passing).

- [ ] **Step 5: Commit**

```bash
git add apps/server/package.json apps/server/tsconfig.json apps/server/src/config.ts apps/server/src/db apps/server/src/auth apps/server/tests/db-auth.test.ts
git commit -m "feat(server): add SQLite WAL schema, backups, and auth/token services"
```

---

### Task 3: 工作室目录服务与内置角色预设（Projects / Runners / Skills / Roles / Members）

**Files:**
- Create: `apps/server/src/services/seed-presets.ts`
- Create: `apps/server/src/services/project-service.ts`
- Create: `apps/server/src/services/runner-service.ts`
- Create: `apps/server/src/services/skill-service.ts`
- Create: `apps/server/src/services/member-service.ts`
- Test: `apps/server/tests/catalog-services.test.ts`

**Interfaces:**
- Consumes: `openDatabase` (`db`), `AuthUser` (`auth`)
- Produces:
  - `seedBuiltInStudioPresets(db: Database.Database, adminUserId: string): { roleCount: number; producerMemberId: string }`
  - `class ProjectService { createProject(input); updateProject(id, patch); setStatus(id, status); listProjects(); getProjectBySlug(slug); upsertRunnerBinding(input); listBindings(projectId) }`
  - `class RunnerService { registerRunner(runnerTokenId, payload); recordHeartbeat(runnerId, metrics); markStaleRunnersOffline(graceMs); listRunners() }`
  - `class SkillService { createSkill(input); updateSkill(id, patch); promoteToStudio(skillId); listSkillsForProject(projectId?); getSkillBundlePayload(skillIds) }`
  - `class MemberService { createRoleProfile(input); updateRoleProfile(id, patch); listRoleProfiles(); createMember(input); assignMemberToProject(input); listProjectMembers(projectId); resolveEffectiveMemberConfig(projectId, memberId) }`

- [ ] **Step 1: 编写 `apps/server/tests/catalog-services.test.ts` 失败测试**

测试覆盖：
1. `seedBuiltInStudioPresets` 幂等写入设计文档 §5.4 的全部 10 个游戏研发角色预设（制作人总控、策划主管、系统/玩法/数值策划、美术主管、UI 美术、3D 美术、程序主管、客户端程序、服务器程序、QA 主管/自动化 QA）及默认制作人 `human` 成员，重复执行数量不变。
2. `ProjectService` 创建 `frost-td` 与 `star-drifter`，为 `frost-td` 同时绑定 Mac (`/Volumes/FData/FrostTD`) 与 Win (`D:\\Work\\FrostTD`) 两条 `runner_project_bindings`，验证项目级暂停不影响已运行 Run 读取。
3. `SkillService` 创建项目专属 Skill 自动计算 SHA-256 `contentHash`、版本从 1 递增；调用 `promoteToStudio` 后自动升格为 `scope='studio'` 跨项目可见。
4. `MemberService` 验证一个 `agent` 成员同时分配给多个项目，且 `project_members.role_override_id` 正确覆盖该项目的有效权限与默认 CLI/Skill。

- [ ] **Step 2: 运行测试确认失败**

Run: `npm test -w @gamestudio/server -- tests/catalog-services.test.ts`
Expected: FAIL with module not found.

- [ ] **Step 3: 实现 `seed-presets.ts` 与四个目录服务**

- 严格遵循 `code_quality`：提取共享 JSON 序列化/反序列化辅助函数避免 4 个服务重复写 `JSON.parse`/`stringify` 样板代码；`SkillService` 在修改 `content_md` 或附属包路径时统一重算 `crypto.createHash('sha256')` 并自增 `version`；`RunnerService.markStaleRunnersOffline` 返回新离线 `runnerId` 列表供上层联动触发锁回收。

- [ ] **Step 4: 运行测试确认通过**

Run: `npm test -w @gamestudio/server -- tests/catalog-services.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/services/seed-presets.ts apps/server/src/services/project-service.ts apps/server/src/services/runner-service.ts apps/server/src/services/skill-service.ts apps/server/src/services/member-service.ts apps/server/tests/catalog-services.test.ts
git commit -m "feat(server): add project, runner, skill, member catalog services and presets"
```

---

### Task 4: 任务 DAG 引擎、Run 生命周期、同机亲和调度与 Epic 自动汇总

**Files:**
- Create: `apps/server/src/services/dag-service.ts`
- Create: `apps/server/src/services/task-service.ts`
- Create: `apps/server/src/services/scheduler-service.ts`
- Test: `apps/server/tests/task-dag-scheduler.test.ts`

**Interfaces:**
- Consumes: `assertTaskTransition`, `TaskStatus`, `RunStatus` (`@gamestudio/protocol`), `ProjectService`, `RunnerService`, `MemberService`
- Produces:
  - `class DagService { addDependency(projectId, taskId, dependsOnTaskId, condition?); evaluateReadyTasks(projectId): string[]; checkEpicRollup(parentTaskId): { action: 'none' | 'auto_done' | 'create_final_gate'; childIds: string[] } }`
  - `class TaskService { createTask(input); createSubtask(creatorRun, input); transitionStatus(taskId, toStatus, meta?); completeTask(runId, input); failTask(runId, reasonCode, detailMd); cancelTask(taskId) }`
  - `class SchedulerService { selectRunnerForTask(taskId): { runnerId: string; localPath: string } | null; dispatchReadyTasks(): DispatchedRunPlan[]; markRunStarted(runId: string, pid: number, externalSessionId?: string): void; recordGitSyncOutcome(taskId: string, outcome: { ok: boolean; headCommitSha?: string; conflictingFiles?: string[]; error?: string }): void; handleProcessExit(runId: string, exitCode: number): void }`

- [ ] **Step 1: 编写 `apps/server/tests/task-dag-scheduler.test.ts` 失败测试**

测试覆盖：
1. **DFS 环检测与跨项目禁令**（Review Focus #3）：添加 `A -> B -> C -> A` 抛 400 错；添加跨项目依赖抛 400 错；合法 `T1 -> T3` 完成后 `evaluateReadyTasks` 自动将 `T3` 从 `backlog` 推进至 `ready`。
2. **Epic 自动汇总与混合终态**（Review Focus #3）：主控调用 `completeTask(..., { handoffToChildren: true })` 仅结束拆解 `task_run`（`succeeded`），父 Epic 保持 `in_progress`；子任务全部进入 `done` 或 `cancelled` 混合态（至少 1 个 `done`）时，`require_final_gate=0` 自动转 `done`，`require_final_gate=1` 触发 `create_final_gate` 信号并置父 Epic 为 `in_review`。
3. **进程退出安全网 & 显式失败**：`handleProcessExit(runId, 0)` 在未调用终态/等待 MCP 工具时将 Run 置为 `waiting_input`（Task 保持 `in_progress` 绝不猜 `done`）；`handleProcessExit(runId, 1)` 或 `failTask` 置 Run 为 `failed`、Task 为 `blocked` 并自动创建 `tool_or_env_error` 卡点。
4. **同机亲和调度 & 项目优先级**：上游 `T1` 跑在 Win Runner 时，同样绑定双机且无额外能力约束的 `shared_locked` 下游 `T3` 优先选 Win Runner；并发槽位紧张时 `priority=80` 项目先于 `priority=50` 项目出队；`paused` 状态项目冻结派发。

- [ ] **Step 2: 运行测试确认失败**

Run: `npm test -w @gamestudio/server -- tests/task-dag-scheduler.test.ts`
Expected: FAIL with module not found.

- [ ] **Step 3: 实现 `dag-service.ts`、`task-service.ts`、`scheduler-service.ts`**

- `SchedulerService.selectRunnerForTask` 校验顺序：`preferredRunnerId / project_members.runner_override_id` → 满足 `required_capabilities_json` 且安装了目标 CLI 且绑定启用该项目的在线 Runner → 当前剩余槽位 > 0 → **同机亲和加分**（命中上游依赖最后 Run 的 `runner_id` 优先）→ 结合 `is_primary` 与剩余并发余量排序。
- `markRunStarted` 持久化 `pid` / `external_session_id` 并置 Run 为 `running`；`recordGitSyncOutcome` 在 `ok=true` 时更新 `head_commit_sha`，在合并冲突或脏工作区中止（`ok=false`）时将任务置 `blocked` 并自动写入 `spec_conflict` / `tool_or_env_error` 卡点（含 `conflictingFiles` 列表）。
- `cancelTask` 级联中止未完结 `task_runs`（输出待强杀的 `runId` 清单）与关联子任务。

- [ ] **Step 4: 运行测试确认通过**

Run: `npm test -w @gamestudio/server -- tests/task-dag-scheduler.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/services/dag-service.ts apps/server/src/services/task-service.ts apps/server/src/services/scheduler-service.ts apps/server/tests/task-dag-scheduler.test.ts
git commit -m "feat(server): implement DAG engine, task lifecycle, Epic rollup, and locality scheduler"
```

---

### Task 5: 两级资源锁引擎与优先级等待队列

**Files:**
- Create: `apps/server/src/services/lock-service.ts`
- Test: `apps/server/tests/lock-service.test.ts`

**Interfaces:**
- Consumes: `openDatabase` (`db`), `ServerConfig` (`leaseSec=300`, `disconnectGraceSec=90`)
- Produces:
  - `buildLockKey(runnerId: string, scope: 'project' | 'host', resourceName: string, projectId?: string): string`
  - `class LockService { acquireLock(req: { runnerId; projectId; taskId; runId; scope; resourceName; reason?; priority }): AcquireLockResult; releaseLock(lockKey, runId, leaseToken?): ReleasedGrant[]; renewLeasesForRunner(runnerId, activeRunIds): number; forceReleaseLock(lockKey, adminReason?): ReleasedGrant[]; handleRunnerDisconnect(runnerId, disconnectedAtMs): void; reclaimExpiredLeases(nowMs: number): ReleasedGrant[]; listActiveLocksAndQueue(runnerId?: string): LockSnapshot }`

- [ ] **Step 1: 编写 `apps/server/tests/lock-service.test.ts` 失败测试**

测试覆盖：
1. **项目级隔离**：在同一 Mac Runner 上，`FrostTD` 持有 `project:unity-editor` 期间，`StarDrifter` 申请 `project:unity-editor` 立即获得锁（`acquired`），互不阻塞。
2. **主机级池化排队与跨项目优先级**：同一 Runner `host:unity-slot` 容量 `1`、`host:build-slot` 容量 `1`；Run1 持有期间，低优先项目 Run2 与高优先项目 Run3 同时入队，Run1 释放后高优先项目 Run3 先出队获得锁，且队列状态写入 `lock_wait_queue`。
3. **300s 租约续期与 90s 掉线宽限回收**（Review Focus #2）：Runner 失联后 60s 时调用 `reclaimExpiredLeases` 不回收；超过 `90s`（及/或租约超 `300s` 未续期）立即回收并直接向下一等待 Run 返回唤醒授权（`ReleasedGrant`）；验证管理员 `forceReleaseLock` 即刻清空并唤醒等待者。

- [ ] **Step 2: 运行测试确认失败**

Run: `npm test -w @gamestudio/server -- tests/lock-service.test.ts`
Expected: FAIL with module not found.

- [ ] **Step 3: 实现 `lock-service.ts`**

- 使用 SQLite 事务保证 `resource_locks` 与 `lock_wait_queue` 的原子抢占、计数校验与出队授予；严格按 `ORDER BY project_priority DESC, task_priority_rank ASC, requested_at ASC` 挑选下一个等待者，防止并发双授。

- [ ] **Step 4: 运行测试确认通过**

Run: `npm test -w @gamestudio/server -- tests/lock-service.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/services/lock-service.ts apps/server/tests/lock-service.test.ts
git commit -m "feat(server): implement two-tier resource lock engine and priority wait queue"
```

---

### Task 6: 类型化卡点、双向审批闸门与流式产物网关（WebP 缩略图 + HTML 沙箱）

**Files:**
- Create: `apps/server/src/services/blocker-service.ts`
- Create: `apps/server/src/services/gate-service.ts`
- Create: `apps/server/src/services/artifact-service.ts`
- Test: `apps/server/tests/gates-artifacts.test.ts`

**Interfaces:**
- Consumes: `TaskService`, `DagService`, `LockService`, `ServerConfig`
- Produces:
  - `class BlockerService { reportBlocker(input); resolveBlocker(blockerId, resolvedByMemberId, resolutionNote): { taskId, shouldResumeRun }; listGlobalOpenBlockers(projectId?) }`
  - `class GateService { requestGate(input); decideGate(gateId, decision: 'approved' | 'changes_requested' | 'rejected', comment?, payloadJson?): GateDecisionResult; listGlobalPendingGates(projectId?) }`
  - `class ArtifactService { validateSafeRelFileName(name): string; saveUploadedStream(meta, stream: Readable): Promise<ArtifactRecord>; getArtifactFile(artifactId, subPath?): ResolvedArtifactFile; getThumbnailFile(artifactId): ResolvedArtifactFile | null; pruneExpiredArtifacts(nowMs): { deletedCount: number; freedBytes: number } }`

- [ ] **Step 1: 编写 `apps/server/tests/gates-artifacts.test.ts` 失败测试**

测试覆盖：
1. **双向审批闸门（`complete_task` vs `resume_task`）**：
   - `on_approve = 'resume_task'`（如 `bbox-review.html` 框选确认）：审核通过并传入 `responsePayload` 后，Task 从 `in_review` 回切至 `in_progress`，返回 `wakeRunId` 与 `responsePayload`，关联产物自动置 `pinned = 1`。
   - `on_approve = 'complete_task'`：通过后 Task 流转至 `done`、触发下游 DAG 就绪、置 `pinned = 1`。
   - `changes_requested`：Task 置为 `changes_requested` 并返回唤醒修改所需反馈。
2. **跨项目全局收件箱聚合**：两项目分别有 `open` 卡点与 `pending` 闸门时，`listGlobalOpenBlockers` 与 `listGlobalPendingGates` 正确聚合且支持 `projectId` 过滤。
3. **路径穿越防护与损坏图片优雅降级**（Review Focus #5）：上传 `../../evil.png` 或 `a\\b.png` 均抛出安全校验异常；向 `saveUploadedStream` 传入有效 PNG 字节自动生成可读 `.webp` 缩略图；传入损坏假 PNG 字节（`Buffer.from("not-an-image")`）时 `saveUploadedStream` 仍成功落盘并返回 `thumbnailReady: false` 而非崩溃；`pruneExpiredArtifacts` 清理超期临时文件但绝不删除 `pinned = 1` 的闸门产物。

- [ ] **Step 2: 运行测试确认失败**

Run: `npm test -w @gamestudio/server -- tests/gates-artifacts.test.ts`
Expected: FAIL with module not found.

- [ ] **Step 3: 实现 `blocker-service.ts`、`gate-service.ts`、`artifact-service.ts`**

- `saveUploadedStream` 使用 `pipeline(stream, createWriteStream(absPath))` 流式落盘统计字节数（绝不 `Buffer.concat` 全量驻留内存）；图片缩略图用 `sharp(absPath).resize(480, 480, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 75 }).toFile(...)` 包裹在独立 `try/catch` 内实现无痛降级。

- [ ] **Step 4: 运行测试确认通过**

Run: `npm test -w @gamestudio/server -- tests/gates-artifacts.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/services/blocker-service.ts apps/server/src/services/gate-service.ts apps/server/src/services/artifact-service.ts apps/server/tests/gates-artifacts.test.ts
git commit -m "feat(server): add blockers, dual-mode gates, and streaming artifacts with WebP thumbnails"
```

---

### Task 7: 统一会话、防死循环守卫、确定性 `studio_ask_member` 路由与 13 工具 MCP 分发器

**Files:**
- Create: `apps/server/src/services/conversation-service.ts`
- Create: `apps/server/src/services/mcp-dispatcher.ts`
- Test: `apps/server/tests/conversation-mcp.test.ts`

**Interfaces:**
- Consumes: `McpToolInputSchemas`, `TaskTokenPayload` (`@gamestudio/protocol`), `TaskService`, `DagService`, `SchedulerService`, `LockService`, `BlockerService`, `GateService`, `ArtifactService`
- Produces:
  - `class ConversationService { getOrCreateConversation(projectId, taskId, kind); appendMessage(input); listMessagesPaginated(conversationId, cursor?, limit?); askMember(callerRun, input): AskMemberResult; replyMessage(callerRun, input): ReplyMessageResult; sweepTimedOutQuestions(nowMs): EscalatedBlocker[] }`
  - `class McpDispatcher { dispatch(token: TaskTokenPayload, toolName: McpToolName, rawArgs: unknown): Promise<McpDispatchResult> }`

- [ ] **Step 1: 编写 `apps/server/tests/conversation-mcp.test.ts` 失败测试**

测试覆盖：
1. **确定性 `studio_ask_member` 4 级路由**：分别验证目标为 ① `human` 成员（入库并触发收件箱提醒）、② 显式 `targetTaskId`（命中活跃 Run 或 24h 内可达 `external_session_id`）、③ 按 `targetRoleSlug`（优先同 Epic 活跃 Run，其次同项目最近活跃 Run）、④ 零活跃/零历史会话时派发只读 `run_kind='consultation'` 临时 Run（且当无在线 Runner 时自动升格为 `human_decision` 卡点）。
2. **防死循环守卫**：同一 `(task_id, turn_pair_id)` 连续问答第 1、2、3 轮正常投递并觉醒，第 4 次超过 `3 轮` 上限立即拦截并自动生成 `spec_conflict` 卡点；超过 `15 分钟` 未答复经 `sweepTimedOutQuestions` 自动生成 `human_decision` 卡点。
3. **13 工具全覆盖与越权拦截**（Review Focus #4）：通过 `McpDispatcher.dispatch` 调通全部 13 个工具（含 `studio_complete_task`、`studio_fail_task`、`studio_acquire_lock` 排队让出回合与 `studio_release_lock`）；无 `canCreateTask` 权限的角色调用 `studio_create_subtask` 返回 403；拿 Project A 的 `task_token` 尝试操作 Project B 的任务或附带伪造 `taskId` 一律返回 `403`。

- [ ] **Step 2: 运行测试确认失败**

Run: `npm test -w @gamestudio/server -- tests/conversation-mcp.test.ts`
Expected: FAIL with module not found.

- [ ] **Step 3: 实现 `conversation-service.ts` 与 `mcp-dispatcher.ts`**

- 在 `McpDispatcher` 统一入口处执行：① Zod Schema 校验 → ② `TaskTokenPayload.runId` 归属与吊销检查 → ③ 项目作用域强校验（所传 `taskId` / `parentTaskId` / `messageId` / `artifactIds` 必须全部属于 `token.projectId`）→ ④ 角色权限校验 → ⑤ 路由分发至对应服务并产出需要由 `WsHub` 广播/投递给 Runner 的副作用事件清单。
- 对 `studio_upload_artifact` 的边界约定：本地文件流上传（如截图/HTML 包）由 Runner Loopback 桥直接流式 POST 至 `POST /api/runner/artifacts/upload` 并返回 `artifactId`；`McpDispatcher` 直接处理非二进制流类型（如 `build_link` / 内联 JSON 元数据），若未经 Runner 流式上传通道而直接收到裸本地文件 `localPath`，返回 `400` 提示经 Multipart 通道提交。

- [ ] **Step 4: 运行测试确认通过**

Run: `npm test -w @gamestudio/server -- tests/conversation-mcp.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/services/conversation-service.ts apps/server/src/services/mcp-dispatcher.ts apps/server/tests/conversation-mcp.test.ts
git commit -m "feat(server): add conversation anti-loop routing and 13-tool MCP dispatcher"
```

---

### Task 8: Fastify HTTP API、Runner/Web WebSocket Hub 与 500ms 合并落盘流式写入器

**Files:**
- Create: `apps/server/src/realtime/transcript-buffer.ts`
- Create: `apps/server/src/realtime/ws-hub.ts`
- Create: `apps/server/src/http/middleware.ts`
- Create: `apps/server/src/http/routes/auth.routes.ts`
- Create: `apps/server/src/http/routes/projects.routes.ts`
- Create: `apps/server/src/http/routes/catalog.routes.ts`
- Create: `apps/server/src/http/routes/tasks.routes.ts`
- Create: `apps/server/src/http/routes/inbox.routes.ts`
- Create: `apps/server/src/http/routes/artifacts.routes.ts`
- Create: `apps/server/src/app.ts`
- Create: `apps/server/src/index.ts`
- Test: `apps/server/tests/server-integration.test.ts`

**Interfaces:**
- Consumes: `apps/server/src/db`, `apps/server/src/auth`, `apps/server/src/services/*`, `@gamestudio/protocol`
- Produces:
  - `class TranscriptCoalescer { constructor(db, flushIntervalMs=500); pushDelta(ev): void; flushRun(runId: string): Promise<void>; flushAll(): Promise<void>; stop(): Promise<void> }`
  - `class WsHub { attachToServer(httpServer): void; sendToRunner(runnerId, msg): boolean; broadcastToWeb(projectId | null, ev): void; close(): Promise<void> }`
  - `buildServer(config: ServerConfig): Promise<{ app: FastifyInstance; wsHub: WsHub; close: () => Promise<void> }>`

- [ ] **Step 1: 编写 `apps/server/tests/server-integration.test.ts` 失败测试**

使用 `buildServer` 监听随机端口（`port: 0`）+ 真实 `ws` 客户端与 `fetch` 覆盖全栈集成链路：
1. **认证与管理闭环**：管理员登录拿到 `HttpOnly` Cookie → 创建项目 → 创建 Runner 配对 Token → Runner 携带 Bearer Token 连入 `/ws/runner` 并完成 `runner.register` → 下发 `run.start`（含内存态 `task_token`）→ Runner 经 WS 发 `mcp.invoke` 收到 `mcp.result`。
2. **高频流式 Delta 合并落盘压测**（Review Focus #1）：并发 8 个活跃 Run 在 1 秒内通过 Runner WS 各高频推送 100 条 `transcript.delta`（共 800 条）；验证 WebSocket 客户端实时收到全部 `transcript.delta`，同时统计 SQLite `messages` 写事务次数（通过测试 Hook/Spy 计数）确认每个 Run 每秒 `<= 2` 次落盘、无 `SQLITE_BUSY`、合并后文本与顺序 100% 一致。
3. **产物上传、WebP 缩略图与 HTML 沙箱隔离**（Review Focus #5）：Runner `POST /api/runner/artifacts/upload` Multipart 上传图片与 HTML bundle；`GET /api/artifacts/:id/thumbnail` 返回 `image/webp` 且带 `ETag` / `Cache-Control`；`GET /sandbox/artifacts/:id/index.html` 响应头必含 `Content-Security-Policy`（禁止脚本跨源访问）且响应无 `Set-Cookie`、也不接收/泄露会话鉴权语义。
4. **手机直聊与强杀 / 锁释放路由**：Web 客户端调用 `POST /api/tasks/:id/chat`（`mode: 'interrupt'`）与 `POST /api/locks/force-release` 准确向对应在线 Runner 下发 `run.message` / `lock.revoked`。

- [ ] **Step 2: 运行测试确认失败**

Run: `npm test -w @gamestudio/server -- tests/server-integration.test.ts`
Expected: FAIL with missing modules.

- [ ] **Step 3: 实现 `transcript-buffer.ts`、`ws-hub.ts`、HTTP 路由与 `app.ts` / `index.ts`**

- `TranscriptCoalescer`：内存中按 `(runId, seq)` 缓冲未落盘 `assistant_delta`/`thinking_summary` 碎片，每 `500ms` 聚合在单个 SQLite 事务中追加或合并更新同回合 `messages` 行；收到 `tool_use` / `tool_result` / `turn_done` 或 Run 结束时立即 `flushRun`。
- `WsHub`：管理 `/ws/runner`（Bearer Token 鉴权）与 `/ws/client`（Cookie 鉴权）双路由，完整分发 `RunnerToServerMessageSchema` 全部上行消息（`runner.register`、`runner.heartbeat`、`mcp.invoke` -> `mcp.result`、`run.started`、`run.exited`、`run.failed`、`git.sync_result`、`git.merge_result` 冲突转卡点、`transcript.delta`、`cleanup.report`）；挂载后台定时器（每 15s 扫失联 Runner >90s 回收锁与标 offline、扫超时问答 >15min 升卡点、每日清理过期未 pin 产物及备份 SQLite）；暴露 `GET /healthz`。
- `artifacts.routes.ts`：专门挂载 `/sandbox/artifacts/:id/*`，显式剥离 Cookie 依赖并输出严格 `Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'none'; frame-ancestors 'self'` 与 `X-Content-Type-Options: nosniff`。

- [ ] **Step 4: 运行全仓全部测试与类型检查确认全部通过**

Run: `npx tsc -p packages/protocol/tsconfig.json --noEmit && npx tsc -p apps/server/tsconfig.json --noEmit && npm test`
Expected: PASS across all workspaces (`@gamestudio/protocol` + `@gamestudio/server`, zero skipped or failed tests, zero TS errors).

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/realtime apps/server/src/http apps/server/src/app.ts apps/server/src/index.ts apps/server/tests/server-integration.test.ts
git commit -m "feat(server): add Fastify HTTP API, WebSocket hub, coalesced writer, and sandbox gateway"
```
