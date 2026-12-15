---
status: superseded
version: 1.0
superseded_by: docs/tech/gamestudio-architecture-v2.md
---

# GameStudio Phase 1 (Plan 2/3) — `packages/studio-mcp`, `apps/runner`, `gamestudio up` 与 NAS Docker 部署实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement task-by-task on branch `feat/phase1-runner-mcp-docker`.

**Goal:** 完成 GameStudio 执行桥与宿主协作用件：轻量 stdio MCP 与伴生 CLI（`packages/studio-mcp`）、跨 macOS/Windows 纯 Node.js 执行器（`apps/runner`，含借鉴 MIT `stablyai/orca` 的多 CLI `NativeCliAdapter`、5 分钟双向流热常驻、进程树强杀、127.0.0.1:3910 Loopback 桥、流式产物上传与 `studio/*` Git 托管状态机）、零 Docker 一键本地入口（`gamestudio up`）以及多架构 `node:22-alpine` Docker 镜像编排。

**Architecture:** `NativeCliAdapter` 以 `shell: false` 拉起受控子进程并把 `brief.md`/Role Skill 写入仓库外 `<artifactsRoot>/runs/<runId>/`，仅注入 `STUDIO_RUN_ID`、`STUDIO_BRIDGE_URL`、`STUDIO_SKILLS_DIR`（严禁 `taskToken` 落盘或暴露给子进程环境）；`studio-mcp` / `studio-cli` 经本地 Loopback 桥将工具请求转成 `mcp.invoke` WS 帧或直接对产物执行流式 HTTP Multipart 直传；`GitManager` 严格禁止写入 `main`/`master` 等受保护分支并坚守脏工作区零覆写红线。

**Tech Stack:** Node.js >= 22 LTS、npm workspaces、TypeScript (`NodeNext` / `composite: true`)、Zod、`ws`、`@gamestudio/protocol`、`@gamestudio/server`、`node:22-alpine` Docker。

**Spec:** `/Volumes/FData/GameStudio/docs/superpowers/specs/2026-12-05-gamestudio-design.md` (§6, §9.1–§9.5, §10)

---

## Global Constraints

- 运行时下限：Node.js `>= 22 LTS`；严格使用 `shell: false` 执行子进程（`git`、`taskkill`、各 CLI 驱动），严禁 shell 拼接注入。
- 最小权限边界：`taskToken` 仅存在 `LoopbackBridge` 内存，绝不写入 `brief.md`、`mcp-config.json` 或子进程环境变量；`POST /api/runner/artifacts/upload` 必须携带 `Authorization: Bearer <runnerToken>` 与 `x-task-token: <taskToken>`，且所有文本字段必须在文件流 Part 之前发出以配合 Fastify Multipart 顺序解析。
- Git 安全红线：严禁对 `main`、`master` 或配置 `protectedBranches` 执行 `commit`/`push`/`merge`；切枝、拉取、合并前先检 `git status --porcelain`，绝不执行 `git reset --hard`；合并冲突立即 `git merge --abort` 并回传冲突文件列表。
- 产物路径安全：目录级 `html_bundle` 流式遍历时拒绝符号链接与跳出目标目录的路径逃逸。
- 用户面向文案与代码注释使用中文，技术标识符/API/Schema 名称保持英文。

---

## File Structure Map

```text
GameStudio/
├── package.json                               # 更新 workspaces build/typecheck
├── tsconfig.json                              # 增加 packages/studio-mcp 与 apps/runner 引用
├── Dockerfile                                 # node:22-alpine 多阶段镜像（non-root + /data + HEALTHCHECK）
├── docker-compose.yml                         # Spec §9.1 默认编排
├── .dockerignore
├── packages/studio-mcp/
│   ├── package.json                           # @gamestudio/studio-mcp (bin: studio-mcp, studio-cli)
│   ├── tsconfig.json
│   ├── vitest.config.ts
│   ├── src/
│   │   ├── index.ts
│   │   ├── bridge-client.ts                   # HTTP POST 127.0.0.1:3910/mcp/invoke
│   │   ├── schema-to-json.ts                  # Zod -> JSON Schema（覆盖 13 工具契约）
│   │   ├── mcp-server.ts                      # stdio MCP JSON-RPC 2.0（initialize/ping/tools/list/tools/call）
│   │   └── cli.ts                             # studio-cli 命令行工具
│   └── tests/studio-mcp.test.ts
└── apps/runner/
    ├── package.json                           # @gamestudio/runner (bin: gamestudio-runner, gamestudio)
    ├── tsconfig.json
    ├── vitest.config.ts
    ├── src/
    │   ├── index.ts
    │   ├── config.ts                          # ~/.gamestudio-runner/config.json Schema 与读写
    │   ├── cli.ts                             # connect / up / install-service / install-mcp
    │   ├── runner-agent.ts                    # Runner WS 双向控制端、15s 心跳与断线重连
    │   ├── adapter/
    │   │   ├── types.ts                       # ExecutionAdapter 接口与 AgentStreamEvent
    │   │   ├── process-tree.ts                # POSIX -pid SIGTERM->SIGKILL & Windows taskkill /T /F
    │   │   ├── native-cli-adapter.ts          # 双向流 5 分钟热常驻、queue/interrupt 与零污染隔离
    │   │   └── drivers/
    │   │       ├── index.ts                   # DriverRegistry & 探活
    │   │       ├── claude.ts
    │   │       ├── codex.ts
    │   │       ├── opencode.ts
    │   │       └── antigravity.ts
    │   ├── bridge/loopback-bridge.ts          # 127.0.0.1:3910 鉴权代理 + Multipart 流式直传
    │   ├── git/git-manager.ts                 # studio/<epic> 同步、worktree、脏树拒绝与冲突熔断
    │   ├── sandbox/
    │   │   ├── run-sandbox.ts                 # 仓库外 <artifactsRoot>/runs/<runId> 与 Skill SHA-256 缓存
    │   │   └── cleanup.ts                     # checkFreeDiskBytes & >7天过期沙箱清理
    │   └── install/service-installer.ts       # macOS LaunchAgent / Windows schtasks / 全局 MCP 注册
    └── tests/
        ├── git-manager.test.ts
        ├── native-cli-adapter.test.ts
        └── runner-e2e.test.ts
```

---

## Verification Acceptance

- `npm run build && npm run typecheck && npm test` 全仓零错误通过（含 Plan 1 `8` 个套件 `55` 项测试 + `studio-mcp`、`git-manager`、`native-cli-adapter`、`runner-e2e` 真实集成测试）。
- 验证 Docker 构建上下文与配置文件规范性；合并回 `main` 后二次复测全绿。
