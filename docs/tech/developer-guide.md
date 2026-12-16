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

## 4. 版本号同步与自动化发包热更流程

- **单源版本号管理**：`scripts/sync-versions.mjs` 统一维护并校验根 `package.json`、`apps/server`、`apps/web`、`apps/desktop`（`package.json`、`tauri.conf.json`、`Cargo.toml`）与 `apps/mobile`（`package.json` 的 `version` 与 `androidVersionCode`、iOS `project.pbxproj`）的版本一致性。发版前执行：
  ```bash
  node scripts/sync-versions.mjs --bump patch
  ```
- **GitHub Actions 双工作流**：
  - `.github/workflows/ci.yml`：监听 `main` 分支推送与 PR，运行迁移前缀检查、版本号同步检查、`npm run build`、`npm run typecheck` 与 `npm test`。
  - `.github/workflows/release.yml`：
    - 推送 `v*.*.*` Tag 或 `workflow_dispatch (release_mode=full)`：完整构建并发布 **macOS**（Apple Silicon `aarch64` + Intel `x64`，产出 `.app.tar.gz` + `.sig` + `.dmg`）、**Windows**（`x64` NSIS 安装包 `-setup.exe` + `.sig`）、**Android** Release 签名 APK（`universal` + `arm64-v8a` / `armeabi-v7a` / `x86_64` + `play` 商店版）与 Web OTA Zip，并调用 `scripts/assemble-github-release.mjs` 生成且 Ed25519 自验签多平台 `latest.json`、`mobile-manifest.json`、`SHA256SUMS.txt` 后发布至 GitHub Releases。
    - 推送 `ota-*` Tag 或 `workflow_dispatch (release_mode=web-only)`：仅在 `ubuntu-latest` 构建 Web OTA Zip，自动继承上一版 Release 的 `androidApk` 元数据并发布新 `mobile-manifest.json`，零 macOS Runner 配额消耗。
- **必需的 GitHub Actions Secrets（绝不入库）**：
  - `UPDATE_MANIFEST_ED25519_PRIVATE_KEY`（对应客户端固化公钥 `UPDATE_MANIFEST_PUBLIC_KEY_B64`）
  - `TAURI_SIGNING_PRIVATE_KEY`（对应 `tauri.conf.json` 内 `pubkey`；如设置了私钥口令则额外配置 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`）
  - `ANDROID_KEYSTORE_BASE64`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD`
  - 可选 Apple 公证 Secrets：`APPLE_SIGNING_IDENTITY`、`APPLE_ID`、`APPLE_PASSWORD`、`APPLE_TEAM_ID`（未配置时自动降级为 Ad-hoc + Minisign 签名）
- **GitHub 热更同步至本机分发通道（支持公开仓库直连与私有派生仓库同步，兼容既有局域网热更）**：
  - 命令行同步（使用外置盘 `TMPDIR` 与 `STUDIO_DATA_DIR`）：
    ```bash
    TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio \
    STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData \
    npm run release:sync-github -- --repo fujisheng/GameStudio --channel stable
    ```
  - 界面同步：在工作台 **「设置 → 多端与远程 → 版本与自动更新」** 点击 **「从 GitHub 同步」**（调用管理员接口 `POST /api/updates/sync-github`）。
  - 验证生效：同步完成后，控制面 `/api/updates/status`、`/api/updates/desktop/darwin/aarch64/<old_ver>` 与 `/api/updates/mobile/manifest.json` 会立即返回新版本；同时保留 `npm run release:lan` / `npm run release:web` 手工发包与历史槽位一键回滚能力。
- **敏感文件忽略**：仓库 `.gitignore` 已屏蔽 `node_modules/`、`dist/`、`.gamestudio/`、`data/`、`artifacts/`、原生构建目录、`*.db*`、`.env` / `.env.*`（保留 `.env*.example` 模板）以及各类签名私钥与证书。提交前务必确认不包含任何本地环境配置与凭据。
