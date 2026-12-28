---
status: canonical
version: 2.0
---

# GameStudio 开发者指引与工作区运维手册

本文档面向首次克隆或接手 GameStudio 仓库的工程师，说明 Monorepo 包依赖拓扑、本地/外置盘运行约束、测试与 UI 门禁执行细节，以及跨端版本同步与 Electron/Capacitor 自动化发包流程。

## 1. Workspaces 拓扑与依赖顺序

仓库使用 npm Workspaces 管理 `packages/*`（3 项）与 `apps/*`（7 项），另有 `native/` 与 `plugins/`：

1. `@gamestudio/protocol`（`packages/protocol`）：共享领域实体、调度状态机、WS 消息体、总控边界审计规则、插件清单与更新清单 Schema（依赖 `zod`）。
2. `@gamestudio/studio-mcp`（`packages/studio-mcp`）：依赖 `@gamestudio/protocol`，提供 Stdio MCP 服务入口、`gs-org` 与 `gs-preview` CLI 桥接。
3. `@gamestudio/browser-cli`（`packages/browser-cli`）：零 MCP 税内置浏览器本地 CLI（`gs-browser`）。
4. `@gamestudio/server`（`apps/server`）：依赖 `@gamestudio/protocol`，提供 Fastify 控制面、`better-sqlite3` 存储（启动自动执行 **`001..048_*.sql`** 共 **48 个唯一迁移**）、ACP 调度引擎、组织协作、统一 9 插件宿主（SQLite `studio_plugins`）、Worktree/MergeQueue 服务与静态前端托管。
5. `@gamestudio/web`（`apps/web`）：依赖 `@gamestudio/protocol`，React 19 + Vite 7.3.8 + Tailwind 4 前端工作台（**v8.0 / R7 7 域 `3+1` 空间架构**，34 套 Multica OKLCH 主题、36 款风格 A 职业正圆头像、38 款开源自宿主字体），构建产物输出至 `apps/web/dist`。
6. `@gamestudio/desktop-electron`（`apps/desktop-electron`）：**Electron `45.8.2` 桌面主壳**（macOS / Windows），集成原生直渲内置浏览器、N-API Unity 零拷贝预览表面 `gs_unity_surface.node` 与纯 Node Minisign 自动更新器。
7. `@gamestudio/desktop`（`apps/desktop`）：旧版 Tauri 2.4 遗壳，**计划于架构治理 Wave 2 正式退役**，不再作为现行构建/发版主入口。
8. `@gamestudio/mobile`（`apps/mobile`）：Capacitor `7.2.0` 移动端工程（Android / iOS），通过 `cap sync` 同步 `apps/web/dist`（OTA `minNativeVersion=0.5.0`）。
9. `@gamestudio/runner`（`apps/runner`）：依赖 `@gamestudio/protocol`、`@gamestudio/server`、`@gamestudio/studio-mcp`，负责远程/本地 Runner 节点连接与原生 CLI 执行器适配。
10. `@gamestudio/relay`（`apps/relay`）：依赖 `@gamestudio/protocol` 与 `ws`（已清理未用的 `zod`），提供轻量 WSS/HTTPS 出站中转服务端（GSRB v2 二进制隧道）。

根脚本 `npm run build` 按 `tsc -b` 顺序编译 TypeScript Project References，复制 `apps/server/src/db/migrations` 至 `dist/db/migrations`，并执行 `@gamestudio/web` 的 Vite 生产构建。

## 2. 本地开发、Electron 启动与持久化路径

- **外置盘环境变量硬约束**：禁止将重型缓存写入系统盘 `/tmp`：
  ```bash
  export TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio
  export STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData
  ```
- **独立前后端联调**：
  1. 执行 `npm run build` 刷新 `packages/*`、`apps/server/dist` 与 `apps/web/dist`；
  2. 启动控制面服务端（`node apps/server/dist/index.js`）；
  3. 前端 HMR 可运行 `npm run dev -w @gamestudio/web`；静态联调直接访问控制面端口（默认 `3900`）。
- **Electron 桌面端开发（含 npm 11 注意事项）**：
  - npm 11 可能跳过 `electron` 的 `postinstall`，首次安装后显式执行：
    ```bash
    npm run desktop:electron:install
    npm run desktop:electron:build
    ```
  - 启动不触碰线上 `:3900` 的隔离调试实例：
    ```bash
    npm run dev -w @gamestudio/desktop-electron -- --isolated
    ```
- **macOS 后台守护（`scripts/server-daemon.mjs`）**：通过 `npm run server:install-agent`、`server:status`、`server:restart`、`server:stop` 管理用户级 `LaunchAgent`（`com.gamestudio.server`）。

## 3. 质量门禁与自动化检查

### 3.1 提交前必跑检查

```bash
node scripts/check-migrations.mjs
node scripts/sync-versions.mjs --check
npm run build
npm run typecheck
npm test
npm run verify:ui-static
```

- **数据库迁移规范**：`apps/server/src/db/migrations/` 下所有 SQL 文件须遵循 `NNN_snake_case.sql` 命名且三位前缀严格唯一（现行 **`001..048`，共 48 个唯一迁移**），由 `scripts/check-migrations.mjs` 校验。
- **全量测试基线**：`npm test` 现行基线为 **`386` 个测试文件 / `2,257` 个用例**（架构治理波次推进中可能动态变化，以全量 `0 failed` 为准）。集成/E2E 测试会在 `127.0.0.1` 随机端口（`port: 0`）拉起真实 HTTP/WS 服务，请在允许回环网络绑定的环境下运行。

### 3.2 UI 静态门禁、视觉自测与能力包 CLI

- **8 项 UI 静态门禁**：`npm run verify:ui-static`（`scripts/verify-ui-v3-visual.mjs --static-gates`，须 `0 hits`）。
- **视觉门禁自测**：`npm run verify:ui-selftest`（`scripts/verify-ui-v3-visual.mjs --self-test --port 3992`）。
- **零 Mock 实机 UI 验收**：`npm run verify:ui-real`（`scripts/verify-web-real.mjs`），在真实服务端与无头 Chromium CDP 下校验桌面 `1440×900`（`3+1`）/ 移动 `390×844`（5-Tab）、`0 console errors` 及核心视图渲染。
- **能力包统一 CLI（`gs-cap`）**：
  ```bash
  npm run gs-cap -- list
  npm run gs-cap -- doctor
  ```

## 4. 版本号同步与 Electron / Capacitor 自动化发包流程

- **单源版本号管理**：`scripts/sync-versions.mjs` 统一维护并校验根 `package.json`、`apps/server`、`apps/web`、`apps/desktop-electron`、`packages/browser-cli`、`apps/mobile`（`version` 与 `androidVersionCode`、iOS `project.pbxproj`）、`package-lock.json`（及待 Wave 2 退役期间的遗壳 `apps/desktop`）。发版前执行：
  ```bash
  node scripts/sync-versions.mjs --bump patch
  ```
- **GitHub Actions 双工作流**：
  - `.github/workflows/ci.yml`：监听 `main` 推送与 PR，运行迁移前缀检查、版本号同步检查、全仓构建（含 `@gamestudio/desktop-electron` 与 Windows N-API/NSIS 打包 E2E）、`typecheck` 与 `npm test`。
  - `.github/workflows/release.yml`：
    - 推送 `v*.*.*` Tag 或 `workflow_dispatch (release_mode=full)`：构建并签名 **macOS Electron**（`aarch64` / `x64`，通过 `package-mac.mjs` + `sign-minisign.mjs` 产出 `.dmg` / `.app.tar.gz` / `.sig`）、**Windows x64 Electron**（通过 `package-win.mjs` + NSIS 产出 `-setup.exe` / `.sig`）、**Android** Release 签名 APK（`universal` + 分 ABI + `play` flavor）与 Web OTA Zip，由 `scripts/assemble-github-release.mjs` 生成并自验签 `latest.json`、`mobile-manifest.json`、`SHA256SUMS.txt`。
    - 推送 `ota-*` Tag 或 `workflow_dispatch (release_mode=web-only)`：仅在 `ubuntu-latest` 构建 Web OTA Zip 并发布新版 `mobile-manifest.json`，零 macOS Runner 配额消耗。
- **必需的 GitHub Actions Secrets（绝不入库）**：
  - `UPDATE_MANIFEST_ED25519_PRIVATE_KEY`（对应客户端固化公钥 `UPDATE_MANIFEST_PUBLIC_KEY_B64`）
  - `TAURI_SIGNING_PRIVATE_KEY`（**历史保留密钥名**，现由 Electron 纯 Node Minisign Ed25519 签名器 `apps/desktop-electron/scripts/sign-minisign.mjs` 复用；如含口令另配 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`）
  - `ANDROID_KEYSTORE_BASE64`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD`
  - 可选 Apple 签名/公证 Secrets：`APPLE_SIGNING_IDENTITY`、`APPLE_ID`、`APPLE_PASSWORD`、`APPLE_TEAM_ID`
- **GitHub 热更同步至本机分发通道**：
  - 命令行同步：
    ```bash
    TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio \
    STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData \
    npm run release:sync-github -- --repo fujisheng/GameStudio --channel stable
    ```
  - 界面同步：打开工作台 **「设置 → 扩展与系统 → 更新与维护」** 点击 **「从 GitHub 同步」**（`POST /api/updates/sync-github`）。
  - 验证生效：检查 `/api/updates/status`、`/api/updates/desktop/darwin/aarch64/<old_ver>` 与 `/api/updates/mobile/manifest.json`；保留 `npm run release:lan` / `npm run release:web` 本地发包与回滚能力。
- **敏感文件忽略**：`.gitignore` 已屏蔽 `node_modules/`、`dist/`、`.gamestudio/`、`data/`、`artifacts/`、原生构建目录、`*.db*`、`.env` / `.env.*`（保留 `.env*.example`）及所有私钥证书。
