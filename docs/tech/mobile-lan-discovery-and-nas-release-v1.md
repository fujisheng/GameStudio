---
status: canonical
version: 1.0
---

# GameStudio 手机端局域网自发现配对与 NAS 发布通道技术及验证报告（v1）

## 1. 选型理由与架构设计

### 1.1 局域网自发现机制选型（UDP 局域网广播 + Bonjour/mDNS 双通道 + HTTP 探针校验）

本机桌面端与移动 App 采用**双通道协同发现 + HTTP 可达性校验**，不依赖任何第三方重型原生库：

1. **主通道 · UDP 局域网探测/应答（默认端口 `39010`，`gamestudio-lan-v1`）**：
   - 桌面服务端通过 Node.js 原生 `node:dgram` 监听 `0.0.0.0:39010`（可由 `STUDIO_DISCOVERY_PORT` 配置、`STUDIO_DISCOVERY_ENABLED=false` 关闭）。
   - 手机 Android 原生 Capacitor 插件 `LanDiscoveryPlugin` 向 `255.255.255.255:39010` 以及本机每个活跃 IPv4 网卡的子网定向广播地址（如 `192.168.x.255:39010`）发送两轮探测包，并持有/自动释放 `WifiManager.MulticastLock`。
   - 优势：穿透大量会拦截 mDNS 组播（`224.0.0.251:5353`）的家用/办公路由器，且多网卡环境下服务端通过 `rankLanInterfaces()` 将物理局域网网卡（`en*` / `wlan*` / RFC1918 私网）排在 VPN/虚拟网卡（`utun*` / `docker*` / `bridge*` / `vmnet*`）之前。
2. **辅通道 · Bonjour / mDNS（`_gamestudio._tcp`）**：
   - macOS 桌面服务端通过系统自带 `dns-sd -R "<serverName>" _gamestudio._tcp local <httpPort>` 广播服务；
   - Android 端使用系统 `NsdManager`、iOS 端使用 `Network.framework`（`NWBrowser`）并发发现，兼容拦截 UDP 广播但放行 mDNS 的企业 AP。
3. **可达性与防伪造校验（`GET /api/lan/discover`）**：
   - 发现的候选地址经过 `isSafeLanDiscoveryUrl()` 过滤（仅放行 RFC1918 私有局域网与回环 HTTP(S)，禁止公网 IP 与内嵌凭据），并行请求 `GET <url>/api/lan/discover` 校验服务标识并按延迟升序排列。
   - 广播与 `/api/lan/discover` 均由 `LanDiscoveryBeaconSchema` / `LanServerInfoSchema`（`.strict()`）严格约束，仅返回 `proto / instanceId / serverName / httpPort / lanUrls / version / pairingRequired: true`，**绝不泄露任何令牌、口令、项目或用户信息**。

### 1.2 首次桌面授权配对、记住设备与即时撤销安全模型

- **数据表（迁移 `012_lan_device_pairing.sql`）**：
  - `lan_pairing_requests`：记录设备标识、名称、平台、型号、客户端 IP、**6 位核对码（`XXX-XXX`）**、`poll_secret_hash`（SHA-256）、状态（`pending / approved / rejected / expired`）及一次性 AES-256-GCM 加密下发槽位。
  - `paired_devices`：记录已记住的授权设备及关联的 `session_token_hash`。
- **完整安全闭环**：
  1. 首次在局域网打开手机 App：自动发现单一服务端后发起 `POST /api/lan/pair/request`，手机展示 6 位核对码并持私有 `pollSecret` 轮询。未授权设备无法访问任何受保护 API、`/knowledge/raw` 或 `/ws/client`；他人伪造 `pollSecret` 被 `403` 拒绝。
  2. 桌面端通过实时 WebSocket 事件 `lan.pairing_updated` 弹出紧凑非遮挡授权确认卡片（`LanPairingApprovalToast`），同时在**设置中心 →「多端与远程」**可见；制作人核对 6 位码一致后点击「允许并记住设备」或「拒绝」。
  3. 批准后复用现有 `sessions` 会话表签发标准令牌（兼容 `Authorization: Bearer`、`?sessionToken=` 图片鉴权与 `/ws/client?token=`），通过 AES-256-GCM 加密一次性下发，手机首次领取即原子擦除数据库密文，且设备写入 `paired_devices` 记住；后续打开 App 免输地址与密码自动直连。
  4. **拒绝与撤销**：拒绝后永不签发令牌且拒绝重审批（`409`）；在**设置中心 →「多端与远程」**点击「撤销授权」（`DELETE /api/lan/devices/:id`）时，服务端同步删除 `sessions` 行并调用 `WsHub.disconnectClientBySessionTokenHash(..., 4401, "DEVICE_REVOKED")` 立即踢下线活跃 WebSocket，移动端收到关闭码 `4401` 后即刻清空本地令牌并退回配对页提示。

### 1.3 内网自发现直连与外网自建 Relay 无缝衔接

- 客户端双通道档案独立持久化（`gamestudio_saved_lan_profile` + `gamestudio_saved_relay_backup`），切换至内网直连时**不破坏已配置的外网中转凭据**，且直连请求不附带 `relayToken`。
- 启动与重连时执行 `resolvePreferredConnection()`：优先快速探测已记住的内网地址（或触发原生扫描应对桌面 DHCP 换 IP）→ 内网可达则直连（`lan_direct`）；内网不可达且已配外网中转则自动回落 `relay`。
- 移动端顶栏（`< lg`）紧凑展示通道状态标签（`内网` / `中转`），点击直达**设置中心 →「多端与远程」**，支持手动「优先探测内网」与「切换外网中转」；桌面端三栏骨架（`252px` 左树 + 纯净主画布 + 非遮挡右侧停靠栏）与 5 分类设置中心结构保持零回归。

## 2. 参数化发布脚本与产物归档

- 发布脚本：`scripts/publish-mobile-release.mjs`（附类型定义 `scripts/publish-mobile-release.d.ts`）
- 零硬编码原则：不在任何源码或配置中写死 NAS 路径或凭据；全部通过 `--source` / `--archive-dir` / `--nas-dir` 或环境变量 `MOBILE_ARTIFACT_SOURCE` / `MOBILE_ARCHIVE_DIR` / `MOBILE_NAS_TARGET_DIR` 传入。
- 挂载点安全检测：`node scripts/publish-mobile-release.mjs --detect-nas` 仅识别 `/Volumes/` 下的网络文件系统（`smbfs / afpfs / nfs / webdav / cifs`），本地 APFS 卷不会被误判；未挂载或存在多个候选时拒绝猜测写入。
- 本次构建、本地归档并发布至 NAS 的最新 Android Debug APK：
  - 版本标识：`v0.1.0-20261210-132657Z`
  - 构建时间：`2026-12-10T13:26:57.354Z`
  - 内置前端产物：`index-s9uwJj5H.js`（`1,425,906` bytes）+ `index-6jDjnPDi.css`（`134,465` bytes）
  - 文件大小：`4,769,115` bytes（`4.55 MiB`）
  - SHA-256：`44975609ce9f2655c041970a82b241b971861fe65637415e8924749226eb8ec9`
  - 本地归档目录：`/Volumes/FData/GameStudio/artifacts/releases/mobile/v0.1.0-20261210-132657Z/`（含 APK、`release-manifest.json`、`SHA256SUMS.txt`、`INSTALL-README.md`）
  - 本地最新快捷副本：`/Volumes/FData/GameStudio/artifacts/releases/GameStudio-android-debug.apk`
  - NAS 挂载卷：`//fujisheng@FU-Server._smb._tcp.local/Data` → `/Volumes/Data`（`smbfs`，`--detect-nas` 识别为唯一候选 `single_candidate`）
  - NAS 版本发布目录：`/Volumes/ExternalData/GameStudio-Mobile/v0.1.0-20261210-132657Z/`（含 `GameStudio-android-v0.1.0-20261210-132657Z.apk`、`release-manifest.json`、`SHA256SUMS.txt`、`INSTALL-README.md`）
  - NAS 最新快捷安装包：`/Volumes/ExternalData/GameStudio-Mobile/GameStudio-android-latest.apk`（独立回读 `shasum -a 256` 逐字节一致）

## 3. 自动化测试、门禁与实机/浏览器验证证据

1. **全仓构建与 `.gamestudio/gate.json` 门禁复验（2026-12-10）**：
   - `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData npm run build`：PASS（Vite 生产构建 `dist/assets/index-s9uwJj5H.js`、`dist/assets/index-6jDjnPDi.css`）
   - `node scripts/check-migrations.mjs`：PASS（13 个迁移文件 `001..013` 前缀全唯一）
   - `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck`：PASS（0 errors）
2. **全量 Vitest 回归套件（含本次新增 5 套 TDD 测试）**：
   - `packages/protocol/tests/lan-discovery.test.ts`（6 tests PASS）
   - `apps/server/tests/lan-discovery-pairing.test.ts`（4 tests PASS：多网卡排序、UDP 真实回包与零敏感字段校验、发现→配对→审批→一次性领取→`/knowledge/raw?sessionToken=`+`nosniff`/CSP→WS→撤销即刻断连 4401+401、拒绝后 409 不可重批）
   - `apps/server/tests/mobile-release-script.test.ts`（4 tests PASS：NAS 挂载识别、参数解析、归档+SHA256 校验+模拟 NAS 写入校验、缺失目录拒写）
   - `apps/web/tests/lan-discovery-client.test.tsx`（4 tests PASS：原生插件发现+过滤公网地址、内网优先并保留中转备份、内网不可达自动回落中转）
   - `apps/web/tests/lan-pairing-ui.test.tsx`（2 tests PASS：手机自动发现免输配对登录、桌面弹窗审批与设置中心「多端与远程」撤销）
   - **全仓总计：55/55 测试文件、359/359 用例全绿（0 failed, 0 skipped）**。
3. **真实服务 UDP/mDNS/HTTP/WS + 无头浏览器实机验证**：
   - 本机实跑 `3900` 服务端实测：
     - UDP `192.168.0.22:39010` 探测即时返回：`{"proto":"gamestudio-lan-v1","kind":"announce","instanceId":"gamestudiodemac-mini-l-28a69a","serverName":"gamestudiodeMac-mini.local","httpPort":3900,"lanUrls":["http://192.168.0.22:3900"],"version":"0.1.0","pairingRequired":true}`
     - Bonjour/mDNS 活跃广播：`dns-sd -R gamestudiodeMac-mini.local _gamestudio._tcp local 3900 proto=gamestudio-lan-v1 instanceId=gamestudiodemac-mini-l-28a69a ver=0.1.0`
     - `GET http://127.0.0.1:3900/api/lan/discover` 200 返回最小无敏感字段服务标识。
   - `npm run verify:ui-real`（零 Mock 真实服务端 + 无头 Chromium）：PASS（`webBuildId=mxhl81up-pgqenb, domNodes=138, consoleErrors=0, exceptions=0`）。
   - Playwright `1360x860`（Light + Dark）与 `390x844` 移动端视口：左树固定 `252px`、`scrollWidth === innerWidth`、0 JS/React 控制台错误；完整走通桌面弹窗授权卡片 `lan-pairing-approval-toast` → 手机领取令牌访问 `/api/auth/me` → 设置中心 5 分类之「多端与远程」点击「撤销授权」后手机令牌立即返回 `401`。
   - 留证截图：`artifacts/lan-discovery-verify/01-desktop-pairing-toast-light.png`、`02-desktop-settings-network-light.png`、`03-desktop-settings-network-dark.png`、`04-mobile-390x844-network-light.png`。
4. **Android APK 重新编译与内部资源校验**：
   - `npx cap sync android` + `./gradlew assembleDebug --console=plain`（JDK 21 + Android SDK 35 + 外置盘 Gradle 缓存）：`BUILD SUCCESSFUL in 6s`；`unzip -l` 确认 APK 内已同步最新 `assets/public/assets/index-s9uwJj5H.js` 与 `index-6jDjnPDi.css` 及原生 `LanDiscoveryPlugin`。
5. **NAS 挂载盘发布与独立回读校验**：
   - `node scripts/publish-mobile-release.mjs --detect-nas` 检出唯一网络 NAS 挂载点 `/Volumes/Data`（`smbfs`）。
   - 执行 `node scripts/publish-mobile-release.mjs --nas-dir /Volumes/Data` 发布成功，并对 `/Volumes/ExternalData/GameStudio-Mobile/GameStudio-android-latest.apk` 与 `/Volumes/ExternalData/GameStudio-Mobile/v0.1.0-20261210-132657Z/GameStudio-android-v0.1.0-20261210-132657Z.apk` 独立执行 `shasum -a 256` 回读校验，摘要均为 `44975609ce9f2655c041970a82b241b971861fe65637415e8924749226eb8ec9`，与本地归档及 `SHA256SUMS.txt` 完全一致。
   - 制作人现可直接在手机内网访问 NAS `/Data/GameStudio-Mobile/GameStudio-android-latest.apk`（或带版本目录 `v0.1.0-20261210-132657Z`）下载安装并执行局域网真机一键自发现配对测试。
