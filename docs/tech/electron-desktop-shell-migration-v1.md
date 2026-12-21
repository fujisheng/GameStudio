---
status: canonical
version: 1.0
---

# Electron 桌面壳迁移架构与发布规范（Item 29）

## 1. 迁移总览与阶段状态

| 阶段 | 目标 | 当前状态 | 关键提交 / 产物 |
| :--- | :--- | :--- | :--- |
| **Phase 1** | Electron 45.8.2 桌面壳基础：14 命令 + 2 事件兼容、单实例锁、托盘/菜单/通知、Minisign Ed25519 纯 Node 更新器、Unity N-API 零拷贝宿主机（macOS IOSurface） | 已完成 | `a14ba2a`, `401d36d`；`apps/desktop-electron/` |
| **Phase 2** | 原生直渲内置浏览器（`WebContentsView`）：主右侧栏槽位绑定、模态覆盖冻结/恢复、后台 AI Space 防节流托管、CDP 预热/只读/接管、`ElectronNativeBrowserAdapter` 与 `StandaloneChromiumAdapter` 自动回退 | 已完成 | `3589df4`, `7979d61`, `3b97ad7`；`artifacts/electron-phase2-verify/` |
| **Phase 3** | 合并 `main` 设置系统重塑（字体/自动保存）、`before-quit` 异步 Cookie 落盘加固、Windows N-API 与 NSIS 打包脚本完善、GitHub/LAN 发版流水线切换至 Electron、macOS 打包签名与浸泡验收 | 已完成（macOS 实机已验；Windows CI 待硬件执行） | 本分支 `fujisheng/feat-electron-desktop-shell` |

旧版 Tauri 2.4 源码 `apps/desktop/` 完整保留（相对 `main` 零改动），作为回滚基线。

## 2. 架构设计

### 2.1 进程与目录拓扑

- **Main 进程**（`apps/desktop-electron/src/main.ts`）：
  - 在 `app.whenReady()` 之前设定隔离 `userData` 与插件浏览器配置目录 `<USER_DATA_DIR>/plugins/gs.browser/profiles/default`（满足 Electron 45 / Chromium macOS NetworkService Seatbelt 约束），并自动无损迁移历史目录。
  - 追加防节流 Chromium 开关：`disable-background-timer-throttling`、`disable-renderer-backgrounding`、`disable-features=CalculateNativeWinOcclusion`。
  - 注册特权协议 `gamestudio://localhost/`（生产模式加载打包内 `Resources/web-dist`）。
  - 启动单实例锁与跨进程交接（`single-instance.ts`）、本地服务端看门狗（`server-manager.ts`）、托盘与菜单（`tray-and-menu.ts`）、Unity 原生表面控制器（`unity-surface.ts`）、原生浏览器管理器（`browser-manager.ts`）、回环鉴权桥（`browser-bridge-server.ts`）。
  - 通过 `createGracefulQuitCoordinator`（`lifecycle.ts`）接管 `before-quit`：`ev.preventDefault()` → 同步停看门狗/卸 Unity 表面/销毁托盘 → 并行 `await` `browserManager.stopAll()`（含插件会话 `cookies.flushStore()`）与 `windowController.flushCookies()` → 停回环桥并释放单实例锁 → `app.exit(0)`（含 4000ms 超时与重入保护）。
- **Preload 桥**（`apps/desktop-electron/src/preload.cts` → `dist/preload.cjs`）：
  - 向渲染层暴露 `window.gsDesktop`，兼容 Tauri 14 命令与更新进度/服务端恢复/浏览器事件。
  - `apps/web/src/lib/runtime.ts` 自动识别 Electron 与 Tauri 运行时，纯 Web/移动端无影响。
- **服务端适配器层**（`apps/server/src/plugins/browser/`）：
  - `BrowserEngineAdapter` 抽象解耦 `ElectronNativeBrowserAdapter`（桌面端回环鉴权 `127.0.0.1:ephemeral` + 随机 Token）与 `StandaloneChromiumAdapter`（Web/移动/Linux CI/桌面端退出自动回退）。
  - 保留全部 16 个 `browser_*` 工具（Phase B 将切换为 `gs-browser` CLI 并完全移除 MCP）、User Space 保护、`coordinator`/`global_coordinator` `403 FORBIDDEN_ROLE` 守卫、CDP 危险命令 deny-list、用户态 `storageState` 导入/导出与插件热开关。
- **Unity 零拷贝原生表面 N-API 封装**（`apps/desktop-electron/native/`）：
  - 复用未修改的 `apps/desktop/src-tauri/native/macos_surface_host.mm` 与 `windows_surface_host.cpp`。
  - macOS 使用 `clang++` 编译为 `gs_unity_surface.node`（`addSubview:NSWindowAbove` 主路径 + 同进程 `addChildWindow` 兜底）。
  - Windows 使用 `cl.exe` 编译 `gs_unity_surface_win_napi.cpp`（已将 `NAPI_MODULE(gs_unity_surface, Init)` 移至命名空间外，并加入 `delayimp.lib` + `__pfnDliNotifyHook2` 延迟加载钩子，使 `.node` 在 `node.exe` / `electron.exe` / 重命名后的 `GameStudio.exe` 中均可解析 `napi_*` 符号；`build-addon.mjs` 支持自动缓存官方 Node headers 与 `node.lib`）。

## 3. 构建、打包、签名与发版流程

### 3.1 npm 11 安装注意

npm 11 默认可能跳过 `electron` 的 `postinstall` 脚本。拉取依赖后需显式执行：

```bash
npm run desktop:electron:install
```

脚本 `apps/desktop-electron/scripts/ensure-electron-binary.mjs` 负责幂等补齐 Electron 二进制。

### 3.2 纯 Node Minisign Ed25519 签名（兼容既有密钥）

- 脚本：`apps/desktop-electron/scripts/sign-minisign.mjs`
- 复用既有 `TAURI_SIGNING_PRIVATE_KEY`（及可选 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`）或 `--key-file <path>`，无需 Apple Developer ID 或 Squirrel.Mac。
- 纯 JS 实现 RFC 7693 BLAKE2b-256 校验和与 libsodium `pickparams` scrypt 解密（支持空密码加密与强口令加密的 `rsign`/`tauri` 158 字节密钥），签出与 `tauri signer sign` 完全一致的 Base64 四行 `.sig` 文件，并在落盘前完成自验。
- **安全约束**：脚本绝不打印或落盘私钥、口令或解密后的 seed。
- **Windows 原位升级竞态修复**：`src/updater.ts` 在 `win32` 启动 NSIS `/S` 静默安装包后，改为调用 `quitForExternalInstaller` 优雅退出当前进程（而非立即 `relaunchInPlace`），由 NSIS 脚本终止残留进程、覆盖文件并在未传 `/NORUN` 时自动重启新版本 `GameStudio.exe`。

### 3.3 本地与 CI 打包脚本

- **macOS**：`apps/desktop-electron/scripts/package-mac.mjs`
  - 产出 `GameStudio.app`（写入 `Info.plist` 版本、`Resources/app`、`Resources/web-dist`、`Resources/server-runtime`、`tray.png`、`icon.icns`；设置 `APPLE_SIGNING_IDENTITY` 时启用 hardened runtime + timestamp 签名，否则 ad-hoc 签名）、`GameStudio_<ver>_<aarch64|x64>.dmg`、`GameStudio_<ver>_<aarch64|x64>.app.tar.gz` 与 `.app.tar.gz.sig`。
- **Windows x64**：`apps/desktop-electron/scripts/package-win.mjs`
  - 复用 `apps/desktop-electron/resources/server-runtime` 与编译后的 Windows `gs_unity_surface.node`，重命名 `electron.exe` 为 `GameStudio.exe`，生成 Unicode per-user NSIS 安装脚本（内置 `FileFunc.nsh` 的 `${GetParameters}` / `${GetOptions}`，无第三方插件依赖），调用 `makensis` 产出 `GameStudio_<ver>_x64-setup.exe` 与 `.sig`。
  - 非 Windows 环境支持 `--dry-run-nsi` 输出并校验 `.nsi` 脚本。
- **GitHub Actions（`.github/workflows/release.yml` & `.github/workflows/ci.yml`）**：
  - `build-desktop-macos`：原生 `macos-15`（`aarch64-apple-darwin`）+ `macos-15-intel`（`x86_64-apple-darwin`）。
  - `build-desktop-windows`：`windows-latest`（`x86_64-pc-windows-msvc` + `ilammy/msvc-dev-cmd@v1` + `makensis`）。
  - 保留 `build-web-and-android`（Web OTA zip + Multi-ABI/Universal/Play Android APK）与 `publish-release`（`scripts/assemble-github-release.mjs` 生成 `latest.json`、`mobile-manifest.json`、`SHA256SUMS.txt`）。
  - `ci.yml` 在 Linux/macOS/Windows 全矩阵门禁 `@gamestudio/desktop-electron` 构建，并在 macOS/Windows 执行 `build-addon.mjs` 与 NSIS `.nsi` 干跑。
- **LAN 发版（`scripts/release-lan.mjs`）**：
  - `--full` 默认使用 Electron `package-mac.mjs --dmg --tarball --sign`；保留 `--tauri` 回滚开关。
- **版本单源同步**：`scripts/sync-versions.mjs` 已纳管 `apps/desktop-electron/package.json`（`desktopElectronPackage`）与 `package-lock.json`。

## 4. 验证矩阵与待补齐项

### 4.1 macOS arm64 实机已验证项

- Phase 1 桌面壳 14 命令 + 2 事件、单实例、托盘/通知/主题、Unity IOSurface 附着/更新/分离、Minisign 更新原位替换。
- Phase 2 直渲内置浏览器（Retina 2x）、模态覆盖冻结与恢复、DevTools 嵌合、OAuth 弹窗、后台 AI Space 并发 CDP（零抢焦）、实时观看重挂载/只读/接管/交还、`storageState` 导入导出、16 个 MCP 工具全通、插件禁用清理。
- Phase 3 合并 `main` 设置系统重塑（系统字体目录、自动保存、无手动保存按钮）、`before-quit` 异步 Cookie 落盘跨重启持久化、4 并发 AI Space + 服务端重启 SSE/桥重连 + Unity IOSurface 与直渲浏览器同窗共存浸泡验收、本地 `package-mac.mjs --dmg --tarball --sign` 与 `assemble-github-release.mjs` 干跑验签。

### 4.2 尚未在硬件上执行 / 需人工复核项

1. **Windows x64 实机 / CI 验证**（无法在 macOS 上执行）：
   - `cl.exe` 编译 `apps/desktop-electron/native/build-addon.mjs`（确认 `node-headers`/`node.lib` 下载、`delayimp.lib` 延迟加载钩子与 `windows_surface_host.cpp` 无警告链接）。
   - `makensis` 编译 `package-win.mjs` 生成的 `GameStudio.nsi`（验证 `FileFunc.nsh`、中文语言包、桌面/开始菜单快捷方式、`/S` 静默覆盖升级与自动重启、`/NORUN` 抑制重启）。
   - Windows DXGI 共享纹理（`Local\GameStudioUnitySurface_*`）与 `WebContentsView` 同窗 Z 序、高分屏 DPI 缩放及微软拼音/搜狗 IME 候选框位置实机目检。
   - 触发一次 `release.yml`（`dry_run: true`）验证三平台 CI 矩阵全绿。
2. **macOS 输入法候选框人工目检**：
   - 在直渲右侧栏浏览器输入框内使用系统拼音 / 微信输入法（WeType）人工确认候选框跟随光标定位与 Retina 清晰度。

## 5. 回滚至 Tauri 2.4 方案

若 Electron 版本上线后遇到严重阻断问题，按以下步骤无损回滚：

1. **本地 LAN 发版回滚**：运行 `node scripts/release-lan.mjs --full --tauri`，直接使用未改动的 `apps/desktop/` 构建并签发 Tauri `.app.tar.gz` + `.sig`。
2. **GitHub Release 回滚**：在 `.github/workflows/release.yml` 将 `build-desktop-macos` 与 `build-desktop-windows` 还原为 `npx tauri build --config src-tauri/tauri.github.conf.json ...`（`git show e7a8203:.github/workflows/release.yml` 可直接参考）；由于 `sign-minisign.mjs` 产出的 `.sig` 格式与 Tauri 完全一致，且 `latest.json`、`TAURI_SIGNING_PRIVATE_KEY` 保持不变，既有客户端可无缝平滑接收更新。
3. **前端兼容保证**：`apps/web/src/lib/runtime.ts` 同时保留 `window.__TAURI_INTERNALS__` 与 `window.gsDesktop` 探测分支，无需回退 Web 代码即可驱动旧版 Tauri 壳。
