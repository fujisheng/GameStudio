---
status: canonical
version: 1.0
---

# GameStudio 开发者指引与工作区运维手册

本文档面向首次克隆或接手 GameStudio 仓库的工程师，补充说明 Monorepo 包依赖关系、本地/外置盘运行约束、测试与门禁执行细节，以及跨端版本同步与发布注意事项。

## 1. Workspaces 拓扑与依赖顺序

仓库使用 npm Workspaces 管理 `packages/*` 与 `apps/*`：

1. `@gamestudio/protocol`（`packages/protocol`）：无外部框架依赖（仅依赖 `zod`），定义全部领域实体、调度状态机、WS 消息体、总控边界审计规则与中继校验工具。
2. `@gamestudio/studio-mcp`（`packages/studio-mcp`）：依赖 `@gamestudio/protocol`，提供 Stdio MCP 服务入口（`studio-mcp`）与命令行工具（`studio-cli`）。
3. `@gamestudio/server`（`apps/server`）：依赖 `@gamestudio/protocol`，提供 Fastify 控制面、`better-sqlite3` 存储（启动自动按前缀顺序执行 `src/db/migrations/001..023_*.sql`）、ACP 调度引擎、Worktree/MergeQueue 服务与静态前端托管。
4. `@gamestudio/web`（`apps/web`）：依赖 `@gamestudio/protocol`，React 19 + Vite 7 + Tailwind 4 前端工作台，构建产物输出到 `apps/web/dist`。
5. `@gamestudio/runner`（`apps/runner`）：依赖 `@gamestudio/protocol`、`@gamestudio/server`、`@gamestudio/studio-mcp`，负责远程/本地 Runner 节点连接与原生 CLI 执行器适配。
6. `@gamestudio/relay`（`apps/relay`）：依赖 `@gamestudio/protocol`，无 SQLite/Sharp 等重型依赖的轻量 WSS/HTTPS 出站中转服务端。
7. `@gamestudio/desktop`（`apps/desktop`）：Tauri 2.4 macOS 桌面应用壳，直接打包 `apps/web/dist`。
8. `@gamestudio/mobile`（`apps/mobile`）：Capacitor 7 移动端工程，通过 `cap sync` 同步 `apps/web/dist`。

根脚本 `npm run build` 会按 `tsc -b` 顺序编译 TypeScript Project References，复制 `apps/server/src/db/migrations` 至 `dist/db/migrations`，并执行 `@gamestudio/web` 的 Vite 生产构建。

## 2. 本地开发与持久化路径建议

- **禁止写入无控临时目录污染系统盘**：在 macOS 多盘工作站研发时，按 `docs/_ledger/CONSTRAINTS.md` 约定注入外置盘环境变量：
  ```bash
  export TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio
  export STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData
  ```
- **独立前后端联调**：
  1. 先执行 `npm run build` 确保 `packages/*` 与 `apps/server/dist` 最新；
  2. 启动控制面服务端（`node apps/server/dist/index.js`）；
  3. 如需前端 HMR，运行 `npm run dev -w @gamestudio/web` 并通过 Vite 访问；静态联调直接访问控制面端口（默认 `3900`）即可。
- **macOS 后台守护**：`scripts/server-daemon.mjs` 支持将控制面注册为用户级 `LaunchAgent`（`com.gamestudio.server`），可通过 `npm run server:install-agent`、`server:status`、`server:restart`、`server:stop` 管理。

## 3. 质量门禁与自动化检查

### 3.1 提交前必跑检查

```bash
node scripts/check-migrations.mjs
node scripts/sync-versions.mjs --check
npm run build
npm run typecheck
npm test
```

- **数据库迁移规范**：`apps/server/src/db/migrations/` 下所有 SQL 文件必须遵循 `NNN_snake_case.sql` 命名且三位数字前缀严格唯一，由 `scripts/check-migrations.mjs` 校验。
- **本地自动化测试注意事项**：`@gamestudio/runner` 与 `@gamestudio/server` 的集成/E2E 测试会在 `127.0.0.1` 随机端口（`port: 0`）拉起真实 HTTP/WS 服务与本地进程，请在允许回环网络绑定的终端环境下运行 `npm test`。

### 3.2 实机浏览器验收与能力包 CLI

- **零 Mock 实机 UI 验收**：控制面构建完成后可执行 `npm run verify:ui-real`（脚本位于 `scripts/verify-web-real.mjs`），在真实服务端与无头 Chromium CDP 下校验桌面三栏无重叠、控制台零报错及核心视图渲染。
- **能力包统一 CLI（`gs-cap`）**：
  ```bash
  npm run gs-cap -- list
  npm run gs-cap -- doctor
  ```

## 4. 版本号同步与发版流程

- **单源版本号管理**：`scripts/sync-versions.mjs` 统一维护并校验根 `package.json`、`apps/server`、`apps/web`、`apps/desktop`（`package.json`、`tauri.conf.json`、`Cargo.toml`）与 `apps/mobile`（`package.json` 的 `version` 与 `androidVersionCode`、iOS `project.pbxproj`）的版本一致性。
- **CI/CD 流水线**：`.github/workflows/release.yml` 在推送 `v*.*.*` Tag 或手动触发 `workflow_dispatch` 时，自动执行门禁检查、Web OTA Zip 打包、Android Release APK 构建、macOS Tauri 更新包签名与同构更新清单发布。
- **敏感文件忽略**：仓库 `.gitignore` 已屏蔽 `node_modules/`、`dist/`、`.gamestudio/`、`data/`、`artifacts/`、原生构建目录、`*.db*`、`.env` / `.env.*`（保留 `.env*.example` 模板）以及各类签名私钥与证书。提交前务必确认不包含任何本地环境配置与凭据。
