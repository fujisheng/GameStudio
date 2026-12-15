---
status: canonical
version: 2.0
ticket: tkt-d7f2a59e
---

# GameStudio Android APP 版本化构建与 NAS 发布核验报告（v0.2.0 / versionCode 2）

## 1. 发布范围与前置合入核查

本次打包基于最新主干工作区执行，确认前置功能均已合入并打包进同一份 `apps/web/dist` 前端产物（`webBuildId: mxhvmk44-yj0x1f`）：
- **手机 APP 全面重设计（v2）**：单一无模式切换 5-Tab 底部导航、55px 单行原生 `MobileAppHeader`、`MobileAccountSheet`、看板移动端状态筛选条（`kanban-mobile-lane-filter`）及 `--gs-*` 语义令牌。
- **移动端断线重连与前后台恢复**：Capacitor `appStateChange`/`resume`/`pause` + WebView 生命周期监听、半开僵尸 WebSocket `ping`/`pong` 探测重建、非 `401` 瞬态断网零清空保护、同源轻量快照与重连状态提示条（`connection-sync-banner`）。
- **总控决策卡与订阅额度体验**：决策卡提交与收口修复、移动端顶部栏紧凑订阅额度范围指示器（`mobile-subscription-quota-trigger`）及点击概览弹框（`subscription-quota-popover`）。
- **局域网自发现配对与外网中转**：Android 原生 `LanDiscoveryPlugin`（UDP `39010` + mDNS `_gamestudio._tcp` 双通道）+ 自建中转无感回落。

## 2. Android 版本号规范升级（消除元信息与文件名漂移）

核查前序发布（`v0.1.0-20261210-132657Z`）发现 `apps/mobile/android/app/build.gradle` 曾硬编码 Capacitor 初始模板值 `versionCode 1` / `versionName "1.0"`，与 `apps/mobile/package.json`（`0.1.0`）不一致，导致手机覆盖安装难以区分版本。本次通过 TDD（Red -> Green）统一版本号单源真相：

1. **`apps/mobile/package.json`**：递增至 `"version": "0.2.0"`，新增 `"androidVersionCode": 2`。
2. **`apps/mobile/android/app/build.gradle`**：通过 `JsonSlurper` 自动读取 `apps/mobile/package.json` 的 `version` 与 `androidVersionCode`（同时支持 `-PversionName` / `-PversionCode` 覆盖），彻底消除硬编码漂移。
3. **`scripts/publish-mobile-release.mjs` & `.d.ts`**：
   - 自动读取 `version` 与 `androidVersionCode`（支持 `--version` / `--version-code` 覆盖）；
   - 生成带构建号的版本标识 `v0.2.0-b2-<UTC时间戳>`；
   - 在 NAS 挂载目标目录 `GameStudio-Mobile/` 下同步写入并逐字节校验 3 处产物：顶层带版本号直装包 `GameStudio-android-v0.2.0-b2.apk`、带完整时间戳的归档版本目录 `v0.2.0-b2-20261210-181740Z/`（含 APK、`release-manifest.json`、`SHA256SUMS.txt`、`INSTALL-README.md`）以及兼容旧入口的 `GameStudio-android-latest.apk`。
4. **单元测试保护**：`apps/server/tests/mobile-release-script.test.ts` 新增 2 项回归用例（6/6 PASS），锁定 `package.json` 与 `build.gradle` 同步关系、`versionCode >= 2` 递增约束以及顶层带版本号 NAS 产物校验。

## 3. 外置盘构建环境与打包结果

全部构建、同步、Gradle 缓存与临时文件严格隔离于 `/Volumes/FData` 外置盘（`TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio`、`STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData`、`GRADLE_USER_HOME=/Volumes/FData/MacStorage/Caches/Gradle`、`JAVA_HOME=/Volumes/FData/MacStorage/Toolchains/jdk-21/Contents/Home`、`ANDROID_HOME=/Volumes/FData/MacStorage/Toolchains/android-sdk`）：

| 核验项 | 验证结果 |
| :--- | :--- |
| 应用包名（applicationId） | `com.gamestudio.workbench` |
| 版本号（`versionName` / `versionCode`） | `0.2.0` / `2`（相对上一版 `versionCode=1` 单调递增，支持原地覆盖升级） |
| 构建版本标识（`versionTag`） | `v0.2.0-b2-20261210-181740Z` |
| 内置 Web 构建标识（`webBuildId`） | `mxhvmk44-yj0x1f`（`index-BlYEMHhK.js` + `index-DKUIwaC-.css`，与 `apps/web/dist` 逐字节 SHA-256 一致） |
| 安装包文件大小 | `4,578,636` bytes（`4.37 MiB`） |
| SHA-256 校验和 | `9a814673b9d606dc65edb1c5d7f8b11e182f9cbe4890d72da4cd5706024efeb0` |
| APK 签名状态（`apksigner verify`） | `Verifies`（v1 JAR + v2 APK Signature Scheme 均通过；Android Debug 证书 SHA-256 `6b62a37c36b1a7ce7ef24d87a5928f49de74fff77221bedf2f2dbd997714d9f5`，与前版一致可无缝覆盖安装） |
| 编译/目标 SDK | `minSdkVersion=23`、`targetSdkVersion=35`、`compileSdkVersion=35` |

## 4. NAS 网盘发布路径与独立回读校验

- **NAS 挂载卷检测**：`node scripts/publish-mobile-release.mjs --detect-nas` 识别唯一网络卷 `/Volumes/Data`（`smbfs`）。
- **NAS 顶层带版本号安装包**：`/Volumes/ExternalData/GameStudio-Mobile/GameStudio-android-v0.2.0-b2.apk`
- **NAS 版本归档目录**：`/Volumes/ExternalData/GameStudio-Mobile/v0.2.0-b2-20261210-181740Z/`
  - `GameStudio-android-v0.2.0-b2-20261210-181740Z.apk`
  - `release-manifest.json`
  - `SHA256SUMS.txt`
  - `INSTALL-README.md`
- **NAS 最新快捷副本**：`/Volumes/ExternalData/GameStudio-Mobile/GameStudio-android-latest.apk`
- **本地留证归档**：`/Volumes/FData/GameStudio/artifacts/releases/mobile/v0.2.0-b2-20261210-181740Z/` 与 `/Volumes/FData/GameStudio/artifacts/releases/GameStudio-android-debug.apk`
- **独立回读验证**：对 NAS 三个 APK 副本独立执行 `shasum -a 256`、`aapt2 dump badging`、`apksigner verify` 及内置 JS 特征扫描，确认 SHA-256 全部为 `9a814673b9d606dc65edb1c5d7f8b11e182f9cbe4890d72da4cd5706024efeb0`、`versionCode='2' versionName='0.2.0'`、签名验证通过且包含重设计、断线重连恢复、订阅额度指示器与局域网发现代码。

## 5. 全仓构建、门禁与实机基线验证

- `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData npm run build`：PASS
- `node scripts/check-migrations.mjs`：PASS（14 个迁移前缀 `001..014` 唯一）
- `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck`：PASS（0 errors）
- `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData npm test`：**66/66 测试文件、440/440 用例全绿（0 failed, 0 skipped）**
- `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData npm run verify:ui-real`：PASS（`webBuildId=mxhvmk44-yj0x1f`, `domNodes=132`, `studioIcons=13`, `consoleErrors=0`, `exceptions=0`）
