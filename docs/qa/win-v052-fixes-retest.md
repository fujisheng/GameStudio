---
status: canonical
version: 1.0
---

# GameStudio v0.5.2 Windows 真机验收 3 项缺陷修复与复测指引

对应验收报告：`Z:\orca-transfer\win-v052-verify\report.md`（Mac `/Volumes/Data/orca-transfer/win-v052-verify/`）。本分支修复已合并入开发分支待发布 v0.5.3 后，由 Windows 管理员在 DESKTOP-FJS 上执行复测。

## 1. 根因与修复摘要

### 缺陷 1：启动/空闲期间仍触发瞬时 `opencode` 与 `lsp-daemon` 子进程
- **根因**：虽然 `shouldEnableStartupWarmup()` 在 Windows 上默认关闭，但工作台登录后（`apps/web/src/lib/store.tsx`）会立即调用 `GET /api/runtime/status`、`GET /api/runtime/usage`（打开设置页时还会调用 `/api/runtime/providers` 与 `/api/runtime/model-catalog`），服务端 `AcpRuntimeDriver.checkHealth(false)`、`listProviders(false)` 与 `getCachedProviders()` 均触发了 `AcpProviderRegistry.discoverAll({ forceRefresh: false })` 并执行真实 `opencode.exe acp` 探测；同时 `createAntigravityQuotaProbe` 也会在被动请求下执行 `agy usage --json`；此外 OpenCode 隔离配置缺少单数 `plugin: []`、`lsp: false`、`OPENCODE_CONFIG_CONTENT` 及 `OPENCODE_DISABLE_PROJECT_CONFIG=true`。
- **修复**：
  - `apps/server/src/scheduling/acp-provider-registry.ts`：新增 `shouldDeferLiveAcpProbeOnPassiveDiscovery()`（Windows 默认延迟真实子进程探测，除非显式设置 `STUDIO_ENABLE_PASSIVE_ACP_PROBE=1` 或 `STUDIO_ENABLE_STARTUP_WARMUP=1`）；为 `AcpProviderRegistry` 增加 `cachedListIsLive`、`lastLiveDiscoveryById` 与 `recordLiveDiscovery()`，静态探测（`skipLiveProbe: true`）仅解析可执行文件路径且保留最近一次真实会话/手动刷新的版本、模型与能力元数据；强化 `probeOne` 的 OpenCode 隔离环境变量（`OPENCODE_CONFIG_CONTENT`、`OPENCODE_DISABLE_PROJECT_CONFIG=true`、`plugin: []`、`lsp: false`），并在 `writeOpenCodeCoordinatorConfig` 中补齐 `plugin: []` 与 `OPENCODE_DISABLE_PROJECT_CONFIG=true`。
  - `apps/server/src/scheduling/acp-runtime-driver.ts`：被动 `listProviders(false)` / `checkHealth(false)` 走 `skipLiveProbe: true`，`getCachedProviders()` 在延迟模式下禁止后台触发探测；显式 `?refresh=1`（`forceRefresh: true`）仍执行真实探测；`createWarmCoordinator` 与 `startSession` 按需启动会话成功后调用 `recordLiveDiscovery()` 回填元数据。
  - `apps/server/src/services/subscription-quota-probes.ts`：`createAntigravityQuotaProbe` 在 Windows 被动请求下不派生 `agy` 子进程，仅在 `forceRefresh: true` 时执行并缓存结果。
- **自动化验证**：
  - 单测：`apps/server/tests/windows-silent-spawn-and-acp.test.ts`（含 canary `opencode` 零派生、全 HTTP 入口被动请求验证、显式 `?refresh=1` 隔离变量验证、按需会话回填验证、Antigravity 被动延迟验证）。
  - Windows 打包 E2E：`scripts/verify-desktop-electron-windows-packaged.mjs` Phase B 注入 `canary-bin\opencode.cmd`，在登录后连续 **30 秒**（1s 间隔）跟踪 `GameStudio.exe` / `serverPidB` / `$INSTDIR` 整棵进程树，断言无任何由 GameStudio 派生的 `opencode` / `oh-my-opencode` / `lsp-daemon` 进程且 canary 标记文件未被创建（不误报宿主 Orca 自身的 `opencode` 进程）。

### 缺陷 2：旧版 Tauri 开始菜单快捷方式未清理
- **根因**：旧版 Tauri 0.4.x 遗留了扁平路径 `%APPDATA%\Microsoft\Windows\Start Menu\Programs\GameStudio.lnk`，指向已删除的 `%LOCALAPPDATA%\GameStudio\gamestudio-desktop.exe`、`IconLocation=",0"` 且持有 `System.AppUserModel.ID=com.gamestudio.workbench`。NSIS 仅创建了新目录快捷方式 `Programs\GameStudio\GameStudio.lnk` 和桌面快捷方式，未清理旧快捷方式。
- **修复**：
  - 新增 `apps/desktop-electron/scripts/windows-shortcuts.ps1`（内嵌 C# COM `IShellLinkW` + `IPropertyStore` + `IPersistFile` + `SHChangeNotify`）：安装时扫描开始菜单 `Programs\`、`Programs\GameStudio\`、`Start Menu\` 与桌面，删除所有指向 `gamestudio-desktop.exe`、旧 `%LOCALAPPDATA%\GameStudio\`、注册表旧 `$LEGACY_TAURI_DIR`、或持有 `com.gamestudio.workbench` 却不指向新 `GameStudio.exe` 的冲突快捷方式（及重复开始菜单入口），并原地修复 `%APPDATA%\Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar\` 中匹配的旧固定快捷方式。卸载时一并清理并通知 Shell。
  - 更新 `apps/desktop-electron/scripts/package-win.mjs`：剥离 `$LEGACY_TAURI_DIR` 外层引号后，在 `Install` 与 `Uninstall` 中通过 `InitPluginsDir` + `File "/oname=$PLUGINSDIR\gs-shortcuts.ps1"` 调用辅助脚本，并显式 `Delete "$SMPROGRAMS\GameStudio.lnk"`。
- **自动化验证**：
  - 单测：`apps/desktop-electron/tests/signing-and-packaging.test.ts` 校验 NSIS 脚本、引号剥离顺序、命令行长度 `< 700` 与 helper 脚本 COM 契约。
  - Windows 打包 E2E：Phase C3 预埋带 `com.gamestudio.workbench` 的旧开始菜单 `Programs\GameStudio.lnk` 与旧桌面 `GameStudio-Legacy-E2E.lnk`，静默覆盖安装后断言两者均已被删除且新快捷方式元数据完整正确。

### 缺陷 3：任务栏按钮显示通用白色空白页图标
- **根因**：旧残留 `Programs\GameStudio.lnk` 占用了与 Electron `app.setAppUserModelId("com.gamestudio.workbench")` 相同的 AppUserModelID，但其目标/图标已失效；新建的 `Programs\GameStudio\GameStudio.lnk` 与 `Desktop\GameStudio.lnk` 又未写入 `System.AppUserModel.ID`；同时主窗口未显式调用 `win.setAppDetails(...)`。
- **修复**：
  - `windows-shortcuts.ps1` 通过 `IPropertyStore`（`PKEY_AppUserModel_ID = {9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3}, 5`）为开始菜单、桌面及匹配的任务栏固定快捷方式统一写入 `Target = $INSTDIR\GameStudio.exe`、`WorkingDirectory = $INSTDIR`、`IconLocation = $INSTDIR\GameStudio.exe,0`、`System.AppUserModel.ID = com.gamestudio.workbench`，并调用 `SHChangeNotify(SHCNE_UPDATEITEM / SHCNE_ASSOCCHANGED)`。
  - `apps/desktop-electron/src/window-controller.ts` 新增 `buildWindowsWindowAppDetails()`，在 Windows 主窗口创建时调用 `win.setAppDetails(...)`，显式绑定 `appId`、`appIconPath`、`appIconIndex: 0`（打包态附带 `relaunchCommand` 与 `relaunchDisplayName`）。
- **自动化验证**：
  - 单测：`apps/desktop-electron/tests/window-and-tray.test.ts` 验证 `buildWindowsWindowAppDetails` 及 `win32` / `darwin` 差异。
  - Windows 打包 E2E：Phase A 与 Phase C3 调用 `windows-shortcuts.ps1 -Action inspect` 断言开始菜单与桌面两个快捷方式的 `targetPath`、`iconPath`、`iconIndex === 0` 及 `appUserModelId === "com.gamestudio.workbench"`。

## 2. Windows 真机复测步骤（DESKTOP-FJS，v0.5.3 发布后）

1. **安装与升级检查**：静默覆盖安装 `GameStudio_0.5.3_x64-setup.exe /S`（确认退出码 0）。
2. **启动/空闲 30s 进程树监测**：启动 `GameStudio.exe` 后连续采样 30 秒，仅检查父进程链属于 `GameStudio.exe`、自带 `resources\server-runtime\bin\node.exe` 或安装目录子树的进程（忽略宿主 Orca 自身运行的 `opencode`）：
   - 期望：**0** 个 `opencode.exe` / `oh-my-opencode` / `lsp-daemon` 子进程，且无任何 cmd/console 弹窗。
   - 如用户主动发起总控/Worker 任务，确认仍能正常按需拉起 ACP 会话。
3. **快捷方式与 AppUserModelID 核查**：
   ```powershell
   Test-Path "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\GameStudio.lnk" # 期望 False
   powershell -NoProfile -ExecutionPolicy Bypass -File "<helper>\windows-shortcuts.ps1" -Action inspect -InspectPath "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\GameStudio\GameStudio.lnk"
   powershell -NoProfile -ExecutionPolicy Bypass -File "<helper>\windows-shortcuts.ps1" -Action inspect -InspectPath "$env:USERPROFILE\Desktop\GameStudio.lnk"
   ```
   - 期望：两个快捷方式的 `targetPath` 与 `iconPath` 均指向 `%LOCALAPPDATA%\Programs\GameStudio\GameStudio.exe`，`iconIndex` 为 `0`，`appUserModelId` 为 `com.gamestudio.workbench`。
   - 检查 `%APPDATA%\Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar\`：如存在历史固定项，确认其目标、图标与 AppUserModelID 已同步更新。
4. **任务栏图标与缓存兜底清理（如旧空白图标仍被 Explorer 缓存）**：
   - 正常情况下，`SHChangeNotify` 配合旧快捷方式清理与新 AppUserModelID 写入后，重新启动 `GameStudio.exe` 即可显示官方深色圆角图标。
   - **若 Windows Explorer 仍命中 v0.5.2 缓存的空白页图标**，在 DESKTOP-FJS 上执行以下任一刷新步骤后重测：
     1. 轻量刷新：`ie4uinit.exe -show`（无需重启 Explorer）。
     2. 完整清理图标缓存（仅当轻量刷新仍无效）：
        ```powershell
        Stop-Process -Name explorer -Force
        Start-Sleep -Milliseconds 800
        Remove-Item -Force -ErrorAction SilentlyContinue "$env:LOCALAPPDATA\IconCache.db"
        Remove-Item -Force -ErrorAction SilentlyContinue "$env:LOCALAPPDATA\Microsoft\Windows\Explorer\iconcache_*.db"
        Start-Process explorer.exe
        ```
        重启后再启动 `GameStudio.exe`（如有旧任务栏固定图标，先取消固定再重新固定一次）。
