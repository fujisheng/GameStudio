---
status: canonical
version: 2.0
doc_type: architecture
wiki: true
supersedes: docs/tech/update-distribution-architecture.md (v1.0)
superseded_by: ""
---

# GameStudio 多端更新分发架构规范（v2 · Electron + Capacitor 同构热更）

> 本文档固化 GameStudio 现行已落地的跨端自动更新与热更分发架构（基于基线 `a47e4e1`）。桌面端已全面运行在 **Electron `45.8.2`** + 纯 Node Minisign Ed25519 自更新器之上（旧版 Tauri 2.4 遗壳 `apps/desktop/` 计划于 Wave 2 正式退役），移动端保持 **Capacitor `7.2.0`** 分层混合热更（L1 Web OTA + L2 Android `FileProvider` 覆盖升级）。

---

## 1. 已落地多端分发矩阵

| 端 / 模块 | 现行实现与入口 | 产物形态 | 更新通道与兼容策略 |
| :--- | :--- | :--- | :--- |
| **控制面服务端**<br>`@gamestudio/server` | Fastify 5 + `better-sqlite3`（48 个唯一迁移 `001..048`）+ `/api/updates/*` + UDP `39010` / mDNS `_gamestudio._tcp` | Node.js ESM (`apps/server/dist/index.js`) | 托管外置盘发布槽位 `STUDIO_DATA_DIR/releases/`，提供局域网清单与产物静态分发，并支持 `POST /api/updates/sync-github` 同步 GitHub Releases |
| **Web 工作台**<br>`@gamestudio/web` | React 19 + Vite 7.3.8 + Tailwind 4（v8.0 / R7 7 域 `3+1`） | `apps/web/dist`（含 `build-meta.json`、`sw.js`） | 浏览器访问控制面直出，比对 `/healthz.webBuildId` 提示无损刷新；并打成 `gamestudio-web-<ver>-<buildId>.zip` 供移动端 L1 Web OTA 使用 |
| **桌面端**<br>`@gamestudio/desktop-electron` | **Electron `45.8.2`**（`gamestudio://localhost/`）+ 纯 Node Minisign 更新器 `apps/desktop-electron/src/updater.ts` + `scripts/sign-minisign.mjs` | macOS：`GameStudio_<ver>_<aarch64\|x64>.dmg` + `.app.tar.gz` + `.sig`<br/>Windows：`GameStudio_<ver>_x64-setup.exe` + `.sig` | 零 Squirrel.Mac / 零 Tauri 运行时依赖；纯 Node Ed25519 + BLAKE2b 验签（`latest.json`）；升级重启期间后台 `apps/server` 零中断续跑 |
| **移动端 Android**<br>`@gamestudio/mobile` | Capacitor `7.2.0` + `@capgo/capacitor-updater`（自托管 Manual Mode）+ `AppUpdaterPlugin.java` | `universal` + 分 ABI (`arm64-v8a` / `armeabi-v7a` / `x86_64`) + `play` flavor APK | **L1 Web OTA**（~2s 热切 + 10s 看门狗自动回滚）<br/>**L2 原生壳**（`direct` flavor `FileProvider` 校验 SHA-256 应用内升级）；`minNativeVersion=0.5.0` |
| **移动端 iOS**<br>`@gamestudio/mobile` | Capacitor `7.2.0` + `LanDiscoveryPlugin.swift` | Xcode / TestFlight | **L1 Web OTA**（符合 Apple 审核指南 2.5.2，无感资源同步）；**L2 原生壳** 走 TestFlight 或 Xcode 重签；`ios.minVersion=0.5.0` |

> **遗壳说明**：`apps/desktop/`（旧版 Tauri 2.4.0）已停止演进，计划于架构治理 **Wave 2** 正式退役，不作为现行桌面更新链路或发版入口。

---

## 2. 三源优先级解析与同构清单协议

### 2.1 更新源优先级与传输策略
客户端按当前连接通道动态排序候选源，并由 `apps/desktop-electron/src/updater.ts` 严格执行传输安全策略（`EndpointTransportPolicy`）：
1. **已配对局域网控制面**（`http://<lan-host>:3900/api/updates/...`）：仅对 RFC1918 / 回环地址启用 `"LanHttp"`，内网直连毫秒/秒级拉取。
2. **自有服务器 HTTPS 镜像**（`https://updates.<domain>/...`，可选复用 `deploy/relay` 宿主机 Caddy）：强制 `"StrictHttps"`，外网直连不绕行 Relay 业务隧道。
3. **GitHub Releases 公开源**（默认 `fujisheng/GameStudio`）：强制 `"StrictHttps"`，公开仓库支持匿名直连拉取；私有派生仓库或局域网加速可由服务端通过 `npm run release:sync-github`（读取 `STUDIO_GITHUB_TOKEN` / `GITHUB_TOKEN` / `gh auth token`，重定向至 CDN 时自动剥离 `Authorization`）验签同步至本地槽位。

### 2.2 双同构清单格式
由 `scripts/assemble-github-release.mjs`（CI）与 `scripts/release-lan.mjs`（局域网）统一生成并自验签：
1. **`latest.json`（桌面 Electron 更新清单）**：包含 `version`、`notes`、`pub_date` 与 `platforms`（`darwin-aarch64`、`darwin-x86_64`、`windows-x86_64` 各自含 `signature` 与 `url`）。签名格式与历史 `TAURI_SIGNING_PRIVATE_KEY` 密钥格式完全兼容（由 `sign-minisign.mjs` 纯 Node 实现，不依赖 Rust 工具链）。
2. **`mobile-manifest.json`（移动端双层更新清单）**：包含 `schemaVersion`、`channel`、`publishedAt`、`gitCommit`、`webBundle`（`version` / `buildId` / `url` / `sha256` / `signature` / `sizeBytes` / `minNativeVersion` / `minServerApiVersion`）、`androidApk` 与 `ios`。

```mermaid
flowchart TD
    CI["CI (release.yml) / LAN (release-lan.mjs)"] -->|"构建 + Ed25519/Minisign 签名"| Assets["latest.json + mobile-manifest.json + SHA256SUMS.txt"]
    Assets --> LocalSlot["外置盘槽位 (STUDIO_DATA_DIR/releases)"]
    Assets --> SelfMirror["自有 HTTPS 镜像 (Caddy)"]
    Assets --> GH["GitHub Releases (fujisheng/GameStudio)"]
    LocalSlot --> Server["控制面 /api/updates/* (:3900)"]
    Server -->|"LanHttp (RFC1918/回环) 优先"| Electron["Electron 桌面端 (src/updater.ts)"]
    Server -->|"LanHttp 优先"| Mobile["Capacitor 移动端 (L1 OTA + L2 APK)"]
    SelfMirror -->|"StrictHttps"| Electron
    SelfMirror -->|"StrictHttps"| Mobile
    GH -->|"StrictHttps"| Electron
    GH -->|"StrictHttps"| Mobile
```

---

## 3. Electron 桌面端自更新与平台合规细节

### 3.1 macOS（`arm64` / `x64`）
- **更新应用流程**：下载 `GameStudio_<ver>_<aarch64|x64>.app.tar.gz` 与 `.sig` → `updater.ts` 纯 Node Minisign Ed25519 验签（校验公钥指纹与 Blake2b-512 校验和）→ 原子替换 `.app` 包并重启 UI；独立托管的后台 `apps/server` 保持零中断续跑。
- **签名、安装目录与 TCC 合规**：
  - 安装至当前用户可写目录（如 `~/Applications/GameStudio.app` 或有写权限的 `/Applications/GameStudio.app`），原子替换须经同卷暂存路径 + `mv`。
  - `/Volumes/FData` 属于 macOS `kTCCServiceSystemPolicyRemovableVolumes` 外置卷；ad-hoc 签名（`cdhash` 每次重打包必变）会导致 TCC 授权反复失效，且 `--deep` 会破坏内置 `server-runtime/bin/node` 原厂签名。正式及日常本机推荐通过 `APPLE_SIGNING_IDENTITY`（本机持久代码签名证书或 `Developer ID Application` + `notarytool` 公证）执行**由内而外逐件签名**并保留内置 `node` 原厂签名。

### 3.2 Windows（`x64`）
- 下载 `GameStudio_<ver>_x64-setup.exe` 与 `.sig` → 纯 Node Minisign 验签 → 派生 NSIS `/S` 静默安装器并调用 `quitForExternalInstaller` 优雅退出当前进程（避免覆盖竞态），由 NSIS 完成旧进程清理、覆盖安装与新版本自动重启。

---

## 4. 移动端 L1 Web OTA 与 L2 原生升级

- **版本兼容门禁**：拉取 `mobile-manifest.json` 后先比对 `installedNativeVersion >= webBundle.minNativeVersion`（当前 `0.5.0`）与服务端 API 兼容度；若壳版本过旧则禁止热切 Web 包，自动转入 L2 原生升级指引（Android 一键安装 APK / iOS TestFlight 或 Xcode 重签）。
- **10 秒防砖自动回滚状态机**：

```mermaid
stateDiagram-v2
    [*] --> Idle: 当前稳定 Web 包运行
    Idle --> Downloading: 发现新版 webBundle (兼容门禁通过)
    Downloading --> Verified: SHA-256 + Ed25519 验签通过
    Downloading --> Idle: 网络/校验失败 (保留当前包)
    Verified --> Staging: 解压至独立版本槽位
    Staging --> BootingCandidate: 切换候选指针并重启/热切 WebView
    BootingCandidate --> ActiveStable: 10 秒内收到 notifyAppReady()
    BootingCandidate --> AutoRollback: 超时或首屏致命异常
    AutoRollback --> Idle: 自动回滚上一稳定包并拉黑坏版本
```

- **Android 签名与 Flavor 隔离**：长期固定 Release Keystore（托管于 GitHub Secrets，绝不入库）保证免卸载覆盖升级；`direct` flavor 携带 `REQUEST_INSTALL_PACKAGES` + `FileProvider`（限定 `updates/` 私有子目录），`play` flavor 移除安装权限仅保留 L1 Web OTA。
- **iOS 2.5.2 合规**：L1 仅同步 WebView 解释执行的静态资源，不使用敏感热更措辞；原生壳经 TestFlight / Xcode 分发。

---

## 5. UI 收口（v8.0 / R7）与安全红线

- **克制 UI 入口**：更新状态与通道管理统一收口在 **「设置 → 扩展与系统 → 更新与维护」**（R7 3 组 12 分类 `StudioSettingsView.tsx`）及右下角非阻塞 `frontend-update-toast`，不新增顶栏杂项按钮，不破坏 `3+1` 几何与 Col 1 底部单头像菜单边界。
- **8 条不可逾越工程红线**：
  1. **强制验签**：禁止无签名 / 无摘要校验的裸更新（局域网同样强制 Ed25519 + SHA-256）。
  2. **不破 Origin / 签名**：Web 资源始终本机托管（`gamestudio://localhost/` / `http://localhost`），Android Keystore 长期固定。
  3. **数据与后台零破坏**：严禁触碰 `STUDIO_DATA_DIR`（SQLite、Worktree、日志），桌面端重启更新不得强杀后台 `apps/server`。
  4. **零第三方托管云/穿透**：不采纳 Capgo Cloud / Ionic Appflow / frp / ngrok / Cloudflare Tunnel。
  5. **必配回滚看门狗**：所有 Web OTA 强制启用 10 秒 `notifyAppReady()` 自动回滚与坏版本黑名单。
  6. **外置盘缓存隔离**：构建缓存与发布槽位严格落盘 `/Volumes/FData`，禁止污染系统盘 `/tmp`。
  7. **零密钥入库**：`UPDATE_MANIFEST_ED25519_PRIVATE_KEY`、`TAURI_SIGNING_PRIVATE_KEY`（历史保留名）、Android Keystore 与 Apple 凭据仅存于受控 Secrets / 离线加密目录。
  8. **严守 `3+1` 骨架**：不破坏 `docs/art/ui-design-system.md`（v8.0）与 `docs/_ledger/CONSTRAINTS.md`。
