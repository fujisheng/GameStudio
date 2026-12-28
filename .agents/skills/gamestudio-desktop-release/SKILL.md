---
name: gamestudio-desktop-release
description: GameStudio Electron 45.8.2 桌面应用（macOS arm64/x64 GameStudio.app 与 Windows x64 安装包）构建打包、gs_unity_surface.node 原生插件编译、外置盘缓存隔离、原子安装、由内而外签名与 macOS 可移除宗卷 TCC 合规，以及本地服务单次优雅重启与 /healthz 验收流程。需要更新或重打包桌面端时使用。
---

# GameStudio 桌面端打包与发布（Desktop Release · Electron）

> 现行桌面主壳为 **`apps/desktop-electron/`**（Electron `45.8.2`，`com.gamestudio.workbench`）。旧版 Tauri 2.4 遗壳 `apps/desktop/` 已停止演进，计划于架构治理 **Wave 2** 正式退役，严禁再使用旧 `tauri build` 流程打包。

## 1. 前置准备与外置盘硬约束

- 所有构建临时文件、Tool 缓存与打包产物均须落盘 `/Volumes/FData`，严禁写入系统盘 `/tmp`：
  - `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio`
  - `STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData`
  - 默认打包输出目录：`artifacts/desktop-electron/`
- **npm 11 二进制就绪检查**：npm 11 可能跳过 `electron` 的 `postinstall`，首次安装或依赖变更后务必先执行：
  ```bash
  TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run desktop:electron:install
  ```
  该命令调用 `apps/desktop-electron/scripts/ensure-electron-binary.mjs` 幂等补齐 Electron 二进制。

## 2. 全仓构建与 `gs_unity_surface.node` 原生插件编译

1. 刷新协议、MCP、`browser-cli`、服务端与前端静态产物（`apps/web/dist`）：
   ```bash
   TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run build
   ```
2. 构建 Electron 主进程/Preload 与 N-API 零拷贝预览表面插件 `gs_unity_surface.node`（调用 `tsc -b` + `node apps/desktop-electron/native/build-addon.mjs`）：
   ```bash
   TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run desktop:electron:build
   ```
   - 如需指定架构，可直接运行：`node apps/desktop-electron/native/build-addon.mjs --arch arm64`（或 `x64`）。
   - 若涉及 Unity 原生桥接源码（`native/unity-bridge/`）改动，同步编译：`node scripts/build-unity-native-bridge.mjs --arch aarch64`（Windows 侧使用 `--arch x64`）。

## 3. macOS arm64 与 Windows x64 打包流程

### 3.1 macOS（`apps/desktop-electron/scripts/package-mac.mjs`）

```bash
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio \
  node apps/desktop-electron/scripts/package-mac.mjs --arch arm64
```

- 也可通过根脚本调用：`npm run desktop:electron:package:mac -- --arch arm64`（Intel 使用 `--arch x64`）。
- 常用可选参数：
  - `--dmg`：同步生成 `GameStudio_<ver>_<aarch64|x64>.dmg`。
  - `--tarball`：生成自动更新产物 `GameStudio_<ver>_<aarch64|x64>.app.tar.gz`。
  - `--sign`：隐含 `--tarball`，调用 `apps/desktop-electron/scripts/sign-minisign.mjs` 执行纯 Node Minisign Ed25519 签名（兼容既有 `TAURI_SIGNING_PRIVATE_KEY` 密钥格式，亦支持 `--key-file` / `--public-key`）。
  - `--server-runtime <dir>`：复用已 staging 的独立服务端运行时（避免重复构建）。
  - `--skip-server-runtime`：仅快速校验桌面壳包体。
  - `--skip-build`：跳过重复 `tsc` 与原生插件编译。
  - `--output <dir>`：自定义产物输出目录（默认 `artifacts/desktop-electron/`）。

### 3.2 Windows x64（`apps/desktop-electron/scripts/package-win.mjs`）

- 在 Windows x64（MSVC Developer Command Prompt + NSIS `makensis`）下运行：
  ```bash
  npm run desktop:electron:package:win
  ```
  或 `node apps/desktop-electron/scripts/package-win.mjs`，产出 `GameStudio_<ver>_x64-setup.exe` 与 `.sig`。
- 在 macOS / Linux 下仅校验 NSIS 脚本语法时，可附加 `--dry-run-nsi` 参数。

## 4. 原子安装、由内而外签名与 macOS 可移除宗卷 TCC 合规

1. **原子安装**：将新版 `GameStudio.app` 安装至 `/Applications/` 或 `~/Applications/` 时，先拷入同卷暂存路径（如 `GameStudio.app.new`），待完整拷贝与验签通过后再执行原子替换（移走旧包 → `mv` 新包就位 → 清理旧备份），严禁在旧包运行期间就地半覆盖。
2. **由内而外签名与固定本机证书**：
   - `/Volumes/FData` 为 USB 外置 APFS 宗卷，受 macOS `kTCCServiceSystemPolicyRemovableVolumes` 强管控。
   - 默认无证书 ad-hoc 签名（`codesign --sign -`）会把 `5,182+` 个随构建变化的资源文件封入 `cdhash`，导致**每次重打包都会使旧 TCC 授权失效并反复弹窗**。
   - **严禁依赖 `--deep` 粗暴重签嵌套组件**：`--deep` 会覆盖 `Contents/Resources/server-runtime/bin/node` 原厂的 Node.js Foundation Developer ID 签名，且已被 Apple 弃用。
   - **合规签名路径**：在本机 Keychain 创建持久代码签名证书（或使用 Apple 账号证书）并通过 `APPLE_SIGNING_IDENTITY` 传入，执行**由内而外逐件签名**（`.node` → Helpers → Frameworks → `.app`，**保留内置 `server-runtime/bin/node` 原厂签名**），使 Designated Requirement 锁定 `identifier + certificate leaf` 而非易变的 `cdhash`；对外公开分发时配合 `Developer ID Application` + `xcrun notarytool` 公证 + `stapler` 装订。
3. **TCC 合规红线**：
   - 严禁调用 `tccutil` 或自动化模拟点击系统授权弹窗。
   - 外置卷权限须由用户人工合规授予；长期治理上保持 GUI `userData` 与外置盘解耦（默认内盘 `~/Library/Application Support/GameStudio`），并在 LaunchAgent（`com.gamestudio.server.plist`）声明 `AssociatedBundleIdentifiers` 与干净的 `PATH`。

## 5. 本地服务单次优雅重启与 `/healthz` 验收

- **仅在发版或需要刷新线上控制面产物时**执行**单次**优雅重启（非发版任务严禁重启或触碰 `:3900`）：
  ```bash
  TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run server:restart
  ```
  该命令通过 `scripts/server-daemon.mjs` 调用 `launchctl kickstart -k` 平滑重启 `com.gamestudio.server`。
- **健康检查 `/healthz`**：
  ```bash
  curl -sS http://127.0.0.1:3900/healthz
  ```
  确认 `ok: true`、`webBuildId` 与最新 `apps/web/dist/build-meta.json` 一致、`serverCodeStale: false`、`pendingMigrationsCount: 0`。
- **客户端启动验收**：启动新版 `GameStudio.app`，确认 macOS `36px` 顶内收（Windows `32px` 标题栏 + 动态 `138px` 安全区）无控件遮挡、v8.0/R7 7 域 `3+1` 布局渲染正常、能连接本地或远程控制面且控制台 `0` 报错。
