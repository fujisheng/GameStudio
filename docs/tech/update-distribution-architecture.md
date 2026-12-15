---
status: canonical
version: 1.0
doc_type: architecture
wiki: true
supersedes: ""
superseded_by: ""
---

# GameStudio 更新分发架构与跨端演进方案（v1）

> **文档性质**：本方案为 `tkt-fc481210` 的调研与架构设计基线，用于解决「开发打包后桌面端与手机端均需手动覆盖重装」的痛点，建立「打包完成 → 局域网自动/一键更新」闭环，并为后续 GitHub 公开分发预留同构平滑演进路径。**本文仅固化调研结论、方案选型与待制作人拍板决策点；具体工程实施须待制作人拍板后另立实施工单推进。**
>
> **证据标注约定**：`[已实证]` 表示直接核对本仓库源码/配置/既有验收报告确认；`[推断]` 表示基于已实证事实与平台公开规范推演；`[待验证]` 表示需在后续实施阶段实机或 PoC 核验的行为（文末附验证方法）。

---

## 1. 背景、目标与已锁定约束

### 1.1 核心诉求

1. **当前痛点**：开发迭代打包后，制作人不仅要在桌面端手动重装 `GameStudio.app`，手机端也必须手动去 NAS 或归档目录下载新 APK 再覆盖安装，研发自举迭代反馈链路长、心智负担重。
2. **近期目标（局域网闭环）**：实现「本地打包完成 → 局域网内桌面端与手机端自动发现新版本，静默/后台拉取并在无感热更或点击一次即可完成更新」，彻底告别日常手工搬运安装包与重复安装。
3. **远期目标（GitHub 与公开分发铺路）**：局域网更新清单、签名验签与客户端升级引擎与未来 GitHub Releases 保持协议同构，开源或公开发布后仅切换/补充更新源即可沿用同类自动更新体验。

### 1.2 必须尊重的既有硬约束

1. **不使用第三方内网穿透、坚持自有可控服务器 `[已实证]`**：沿用制作人已拍板的网络路线（参考 [self-hosted-relay-deploy-runbook.md](self-hosted-relay-deploy-runbook.md)），不依赖 frp / ngrok / Cloudflare Tunnel 或商业托管热更新云服务（如 Capgo Cloud / Ionic Appflow / CrabNebula Cloud），外网通道仅使用自有服务器与 GitHub Releases。
2. **外置盘存储与缓存隔离 `[已实证]`**：遵循 [CONSTRAINTS.md](../_ledger/CONSTRAINTS.md)，所有构建、测试、临时目录与本地发布归档严格落盘在 `/Volumes/FData`（`TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio`、`STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData`、归档位于 `artifacts/`），禁止污染系统盘 `/tmp`。
3. **极简三栏 UI 骨架与 5 分类设置中心约束 `[已实证]`**：桌面端左侧固定 `lg:w-[252px]`、中间画布区顶部不堆叠冗余 Tab、右侧停靠栏不遮挡主会话区、左下角仅保留 `account-menu-trigger`（及既定例外 `subscription-quota-trigger`），所有更新源、通道、版本详情与手动触发/回滚入口必须收口至非阻塞提示与「设置 → 多端与远程」（`StudioSettingsView.tsx`）。
4. **数据零破坏与后台服务不中断 `[已实证]`**：任何客户端更新不得破坏 `STUDIO_DATA_DIR`（SQLite 数据与 Worktree）、不得清空 WebView `localStorage` 会话令牌与局域网/中转双通道配置；桌面端升级或重启不得强杀后台运行中的 `apps/server` 与活跃 AI Worker。

---

## 2. 现状全景摸排与「必须手动重装」根因定位

### 2.1 当前多端打包、产物形态与加载方式矩阵 `[已实证]`

| 模块 / 端 | 当前版本标识 | 构建与打包方式 | 产物形态与体积实测 | 加载与更新现状 |
| :--- | :--- | :--- | :--- | :--- |
| **控制面服务端**<br>`@gamestudio/server` | `apps/server/package.json`<br>`"version": "0.1.0"` | `tsc -b && copy-assets`（含 `001..022` SQLite 迁移与 `Dockerfile`） | Node.js ESM (`apps/server/dist/index.js`)，监听 `0.0.0.0:3900` | 由桌面端以独立进程组 `cmd.process_group(0)` 托管拉起（`apps/desktop/src-tauri/src/lib.rs` L260–265），退出桌面端时不终止后台服务。内置 UDP `39010` + macOS `dns-sd` mDNS `_gamestudio._tcp` 自发现与 `@gamestudio/relay` 出站 WSS 隧道 |
| **Web 工作台**<br>`@gamestudio/web` | `apps/web/package.json`<br>`"version": "0.1.0"` + 动态 `__GS_WEB_BUILD_ID__` | `vite build`（React 19 + Vite 7.3.8 + Tailwind 4） | 静态资源包 `apps/web/dist`；JS+CSS 主包实测约 `1.49 MiB`（`1,560,371` bytes，见 `mobile-lan-discovery-and-nas-release-v1.md`），完整 `dist` 约 `1.6–2 MiB` 级 | 浏览器 / PWA 访问 `http://<lan-ip>:3900` 时由服务端直出（`index.html`、`sw.js`、`build-meta.json`、`manifest.webmanifest`、`icon.svg` 为 `no-cache`）；页签通过 `/healthz` 比对 `webBuildId`，点「立即刷新」即可清 SW 缓存生效 |
| **桌面端**<br>`@gamestudio/desktop` | `package.json` / `tauri.conf.json` / `Cargo.toml` 均为 `0.3.2` | `tauri build --bundles app`（Tauri `2.4.0`） | 未公证 / Ad-hoc 签名 `GameStudio.app`（手工作业归档至 `artifacts/releases/GameStudio.app`） | `tauri.conf.json` 配置 `frontendDist: "../../web/dist"`，编译期将 Web 静态包**烘焙内嵌**至二进制（`tauri://localhost`）。`Cargo.toml` 与 `tauri.conf.json` **无 `tauri-plugin-updater`、无 `tauri-plugin-process`、无 `createUpdaterArtifacts`、无 Minisign 公钥**；`lib.rs` 硬编码本机回退路径与默认口令 `"gamestudio"`，未打包 `apps/server` |
| **手机端 Android**<br>`@gamestudio/mobile` | `apps/mobile/package.json`<br>`version: "0.3.2"`<br>`androidVersionCode: 5` | `npx cap sync` + `./gradlew assembleDebug`（Capacitor `7.2.0`，`minSdk=23`, `targetSdk=35`） | Debug 签名 APK（实测约 `4.37–4.55 MiB`），通过 `scripts/publish-mobile-release.mjs` 归档到 `artifacts/releases/mobile/` 及可选 NAS SMB 目录 | `capacitor.config.ts` 配 `webDir: "../web/dist"`、`androidScheme: "http"`、`cleartext: true`（无 `server.url`），Web 资源静态拷入 `assets/public/`。`build.gradle` 无 `signingConfigs.release`；`AndroidManifest.xml` 配有 `FileProvider` 但 `file_paths.xml` 仅含 `external-path`/`cache-path`，**无 `REQUEST_INSTALL_PACKAGES`、无 APK 自装插件、无 Web OTA 插件** |
| **手机端 iOS**<br>`@gamestudio/mobile` | `project.pbxproj` 默认模板 `MARKETING_VERSION = 1.0` / `CURRENT_PROJECT_VERSION = 1` | Xcode 工程已就绪（含 `LanDiscoveryPlugin.swift` 与 Bonjour 权限） | 尚未进入自动化签名打包与归档流水线 | Web 资产同样随 `cap sync` 固化进包内；工程版本号未与 `apps/mobile/package.json` 同步，且无 `DEVELOPMENT_TEAM` 签名配置 |

### 2.2 版本号与构建信息现状 `[已实证]`

1. **多处版本源分散且存在漂移**：
   - 根 `package.json`、`@gamestudio/server`、`@gamestudio/web`、`@gamestudio/relay`、`@gamestudio/runner`、`@gamestudio/protocol`、`@gamestudio/studio-mcp` 均为 `0.1.0`；
   - `@gamestudio/desktop` 的 `package.json`、`tauri.conf.json`、`Cargo.toml` 三处独立维护 `0.3.2`；
   - `@gamestudio/mobile` 通过 `build.gradle`（L3–6）的 `JsonSlurper` 自动从 `apps/mobile/package.json` 读取 `version`（`0.3.2`）和 `androidVersionCode`（`5`），但 iOS `project.pbxproj`（L299/306/321/328）仍停留在 `1.0` / `1`；
   - 桌面端与手机端各自维护 `0.3.2`，但缺乏统一的发版版本号递增脚本与跨端兼容性元信息。
2. **Web 构建指纹语义不足**：`apps/web/vite.config.ts`（L9–13）生成的 `__GS_WEB_BUILD_ID__` 格式为 `${Date.now().toString(36)}-${random6}`（支持 `GS_WEB_BUILD_ID` 覆盖），同步写入 `dist/build-meta.json` 与 `dist/sw.js` 缓存前缀。该指纹仅反映单次 Vite 编译时间，不包含 SemVer、Git Commit SHA、前后端/原生壳最小兼容版本（`minNativeVersion` / `minServerApiVersion`）与文件摘要。
3. **服务端探针仅覆盖局域网网页漂移**：`apps/server/src/app.ts`（L838–880）的 `/healthz` 仅暴露 `serverStartedAt`、`loadedWebBuildId`、`webBuildId`、`buildMismatch`、`serverCodeStale`、`pendingMigrationsCount`，尚无面向桌面端和移动端的 `/api/updates/*` 更新清单接口与产物静态托管端点。

### 2.3 「必须手动重装」的 5 大核心卡点定位 `[已实证]`

1. **卡点 1（根源卡点）：前端业务代码与原生壳强耦合烘焙**
   - 无论是 Tauri `frontendDist: "../../web/dist"` 还是 Capacitor `webDir: "../web/dist"`，均将变化最频繁的 `apps/web` 前端产物（约占日常迭代修改的 85%–90%）静态打死在 `.app` / `.apk` 包内。即使后端 API 完全兼容、原生插件一行未改，只要改了一行 React UI 或样式，就必须重新执行原生编译并手动覆盖安装。
2. **卡点 2（既有隐性陷阱）：原生壳内「立即刷新」气泡实为空转失效**
   - `apps/web/src/components/AppShell.tsx`（L264–279、L2240–2268）与 `apps/web/src/lib/web-build.ts`（L42–128）在所有运行环境都会比对本地 `__GS_WEB_BUILD_ID__` 与服务端 `/healthz.webBuildId`。当服务端跑起新版前端而桌面 App / 手机 App 仍运行旧壳内嵌资源时，界面**同样会弹出 `frontend-update-toast`（"检测到新版界面与图标资源，刷新即可生效"）**；但点击「立即刷新」只执行 `purgeCachesAndReloadLatestWeb()` → `window.location.reload()`，在 `tauri://localhost` 与 Capacitor `http://localhost` 中仅原地重载旧的内置静态资源，**完全无法更新到新版 UI**。
3. **卡点 3：桌面端缺乏官方自更新器与增量/静默重启链路**
   - `apps/desktop` 未集成 `tauri-plugin-updater` 与 Minisign 公私钥体系，每次均需人工运行 `tauri build --bundles app`（见 `.agents/skills/gamestudio-desktop-release/SKILL.md`）并手动复制覆盖 `/Applications/GameStudio.app` 或归档目录。
4. **卡点 4：手机端停留在「SMB NAS 人工搬运」且仅用本机 Debug 签名**
   - 现行 `scripts/publish-mobile-release.mjs` 解决了构建归档与局域网 NAS 拷贝，但手机端缺乏「App 内发现新版 → 一键下载/热更 → 校验安装」闭环，每次仍需制作人切出 App、打开手机文件管理找到 NAS APK、手动点击安装；同时 Debug APK 使用本机 `~/.android/debug.keystore`，一旦引入 GitHub Actions 云端构建将导致签名不一致，强制卸载丢失本地配对信息。
5. **卡点 5：缺乏统一清单协议、CI 发版流水线与桌面端外部化去硬编码**
   - 尚无统一的更新清单格式与可插拔更新源解析器，无 `.github/workflows` 发版流；且 `apps/desktop/src-tauri/src/lib.rs` 硬编码了 `DEFAULT_STUDIO_ROOT = "/Volumes/FData/GameStudio"` 等本机绝对路径，尚未具备面向 GitHub 第三方用户开箱运行的分发形态。

---

## 3. 可选技术路径全景对比（局域网 + 公开/GitHub 分发）

### 3.1 客户端更新形态 6 大主流路径横评 `[推断]`

| 对比维度 | 路径 1：纯浏览器 / PWA（替代原生壳） | 路径 2：原生薄壳远程加载模式（直接载入 `http://server:3900`） | 路径 3：全端仅原生整包自更新（Tauri Updater + Android `FileProvider` APK 自装） | **路径 4：分层混合架构（L1 Web 资源 OTA 热更 + L2 原生壳自更新）【推荐主方案】** | 路径 5：生态包管理器与商店分发（Homebrew / Obtainium / TestFlight / Play） | 路径 6：商业托管热更新 SaaS（Capgo Cloud / Appflow / CrabNebula） |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **更新触发方式** | 浏览器刷新 / SW 后台更新 | WebView 打开即拉远端页 | 自动检查清单 → 一键/静默下载整包 → 重启/拉起系统安装器 | **前端改动（~90%）**：L1 后台自动静默下载 + 一键热切/下次冷启生效；<br>**原生改动（~10%）**：L2 一键整包升级 | 手动运行 `brew upgrade` / Obtainium 定时轮询或商店自动更新 | 后台自动轮询第三方云端拉取更新 |
| **用户感知** | 无安装概念，刷新即新 | 打开即新；切外网/换 IP 时频繁出现登录态丢失与白屏 | 桌面端一键重启约 3–5s；Android 每次更新都需下载 ~5MB APK 并弹出系统安装确认弹窗 | **手机前端热更 ~1–2s 无系统安装弹窗、零打断**；桌面增量重打包或重启升级流畅；仅原生层变动才走整包 | 脱离 App 内体验；Homebrew 与 Obtainium 对极客友好，对普通用户门槛偏高 | 终端感知好，但更新流量被迫绕行第三方公网云 |
| **工程与发版改动量** | 无原生工程改动（功能退化） | 极小（仅改 `tauri.conf.json`/`capacitor.config.ts` 入口） | **中等**：接入 `tauri-plugin-updater` + Android `AppUpdaterPlugin` + 服务端 `/api/updates/*` | **中高（可控）**：在路径 3 基础上增加 L1 Web OTA（`@capgo/capacitor-updater` 自托管 Manual Mode 或自研插件）+ 统一清单协议 | 发版仅增 Cask formula / Release 资产命名规范，但**完全不支持局域网** | 需集成商业 SDK、CLI Token 与外部云账户绑定 |
| **安全与信任边界** | 局域网明文 HTTP 下无包体签名，依赖网络层安全 | **严重风险**：Tauri 开放远程页面调用原生 IPC 扩大攻击面；CORS/Origin 随 IP 与 Relay URL 漂移导致 `localStorage` 令牌失效 | **高**：桌面端 Minisign（Ed25519）强制验签（不可关闭）；Android 长期 Release Keystore + SHA-256 校验；公网强制 HTTPS | **高**：L1 Web zip 强制 SHA-256 + Ed25519 校验、Origin 始终锁死 `http://localhost` / `tauri://localhost` 零漂移；L2 同路径 3；iOS 遵守 Apple 2.5.2 规则 | 依赖第三方仓库与签名审核体系；GitHub + Obtainium 校验 APK 签名指纹 | **低可控性**：代码与更新控制权托管给第三方商业服务器，违反自有可控原则 |
| **失败回滚能力** | 服务端回退静态文件即可 | 服务端回退即可；但缓存错配时易卡死白屏 | 桌面端下载校验不过不覆盖；Android 签名/系统安装校验失败不替换旧包；均支持在清单切回旧版（需版本号单调处理） | **极强**：L1 内置 `notifyAppReady()` **10s 启动看门狗**——新包首启崩溃或超时未上报 Ready 自动回滚至上一稳定包或内置兜底包；L2 同路径 3 | 依赖外部工具降级安装（Android 降级受限于 `versionCode` 禁止直接降级覆盖） | 具备云端回滚能力，但受限于第三方平台可用性 |
| **离线与弱网表现** | 仅靠 SW 缓存，弱网首屏或无网络时易部分失灵 | **极差**：离开服务器或断网启动直接白屏，无法使用本地预览与离线诊断 | **极佳**：完整前端资产打包在本地壳内，断网照常秒开登录页与本地缓存视图 | **极佳**：Web 资源与原生壳均落盘本机，离线秒开；弱网下 L1 增量仅 ~1.5MB 成功率远高于整包 | 下载后本地离线可用；无外网时完全无法检查更新 | 弱网与纯内网环境**彻底不可用**（强依赖公网云） |
| **维护成本与长期可维护性** | 失去桌面托盘/进程守护与手机 UDP/mDNS 自发现，已否定 | 长期维护噩梦（Origin 撕裂、Apple 4.2 拒审风险、安全审计难过） | 维护成本低，与 GitHub Releases 100% 原生同构 | **中等偏低**：双端更新协议一次设计后，后续 90% 发版只需 `release:lan --web-only`，维护成本显著低于反复编原生包 | 仅作**公开分发互补渠道**，维护成本极低 | 持续存在商业订阅成本、账号绑定与厂商锁定风险 |

> **关键结论补充**：
> 1. **为何明确否决「路径 2（远程加载模式）」**：GameStudio 手机端存在「局域网直连（`http://192.168.x.x:3900`）↔ 外网自有 Relay（`https://<relay>/r/<nodeId>`）」自动切换架构（见 `apps/web/src/lib/runtime.ts` L250–369）。若 WebView 直接加载服务端 URL，每次换 IP 或切换 Relay 都会导致 Origin 改变，浏览器立即隔离并丢失 `localStorage` 中的 `gamestudio_app_token`、`gamestudio_saved_lan_profile` 与 `gamestudio_saved_relay_backup`，同时在弱网与服务端未启动时直接白屏，还触碰 Apple 4.2（套壳网站拒审）。因此**必须坚持 Web 资源本机托管（`tauri://localhost` / `http://localhost`）**。
> 2. **桌面端路径 4a vs 4b（前端热更粒度细化）**：
>    - **子路径 4a（稳健首选）**：桌面端**仅使用官方 `tauri-plugin-updater`**。理由：制作人在桌面端与打包机同一台或同局域网 Mac 上，重新执行 `vite build` + `tauri build` 产出的增量更新包与 `.app.tar.gz` 仅需本机数十秒，且完全免除在 Tauri Rust 层自定义覆盖 `tauri://localhost` 自定义协议带来的 CSP、资产权限与维护复杂度；同时已能通过「后台静默拉取 + 点击立即重启（后台 `apps/server` 独立进程组零中断）」达成秒级无感体验。
>    - **子路径 4b（按需增强）**：若未来桌面端也追求「1 秒不重启界面热切换」，可在 Phase 2+ 按需为桌面端追加与手机同源的 Web-only 资源目录覆盖逻辑，目前**不建议首期过度设计**。

### 3.2 更新源与分发托管通道对比 `[推断]`

| 场景 | 候选方案 | 架构与依赖 | 安全性与可用性 | 推荐定位 |
| :--- | :--- | :--- | :--- | :--- |
| **局域网分发** | **A1. Control Plane Server 内置 `/api/updates/*`（本机控制面托管）** | 复用已运行的 `:3900` Fastify 服务 + 已有 UDP `39010` / mDNS 自发现，无需额外进程或开放新端口；产物存放于外置盘发布的只读槽位 | 复用已配对局域网安全域；原生壳通过 Ed25519 / SHA-256 验签防范局域网内篡改；内网千兆传输 1.5–40MB 毫秒/秒级完成 | **局域网主源（强烈推荐）** |
| **局域网分发** | **A2. 现有 NAS SMB 共享盘（`publish-mobile-release.mjs`）** | 依赖 Mac 预先挂载 `/Volumes/<NAS>`、手机端通过文件 App 访问 SMB 下载 | 手机 App 无法静默通过 HTTP(S) 直接走 SMB 拉取清单；仍需人工翻找文件 | **降级为冷归档与人工急救兜底**（保留脚本 `--nas-dir` 兼容） |
| **局域网分发** | **A3. 独立局域网静态文件服务器（Nginx / Caddy）** | 需额外维护端口、进程启停与发现地址同步 | 功能与 `:3900` 重复，徒增运维负担 | 不推荐 |
| **公开 / 开源分发** | **B1. GitHub Releases 静态资产与清单** | GitHub Actions 打 Tag 自动构建并上传 `.app.tar.gz`、`.sig`、`.apk`、`web-bundle.zip`、`latest.json`、`mobile-manifest.json` | 零服务器托管费、天然带 HTTPS、全球 CDN 节点；与 Tauri `endpoints` 及 Android Obtainium 完美契合 | **GitHub 公开主源（推荐）** |
| **公开 / 开源分发** | **B2. 自有服务器 HTTPS 镜像（复用 `deploy/relay` 自有 VPS）** | 在 `deploy/relay` 同一宿主机 Caddy/Nginx 上挂载只读静态目录 `https://updates.<domain>/`（或由桌面端按需推送稳定版归档） | 解决国内网络访问 GitHub Releases 慢或不稳定问题，且完全符合「使用自有服务器」原则，由 Caddy 自动管理 Let's Encrypt HTTPS | **外网国内镜像 & 团队内测主源（推荐互补）** |
| **公开 / 开源分发** | **B3. 第三方云存储 / 免费穿透隧道** | 依赖七牛/OSS 或 ngrok/frp 等 | 违反自有可控与无穿透硬约束 | **不采纳** |

---

## 4. 推荐架构设计（主方案 Plan A 与备选 Plan B / Plan C）

### 4.1 主方案（Plan A）核心架构与设计理念

**Plan A = 统一同构更新清单协议 + 端侧双层更新引擎 + 多源优先级解析器**：
1. **一个发布脚本打通两端（双模式发版）**：
   - **快车道（`release:lan --web-only`，约 5–10s）**：仅构建 `apps/web/dist`，打包签名 `web-bundle.zip`，刷新外置盘发布槽位里的 `mobile-manifest.json`（及可选局域网标记）。手机端立即热更，桌面 Web 浏览器立即刷新；若需桌面端也同步界面（按 D2 决策若走 4a），提示或顺手触发桌面轻量打包。
   - **全量道（`release:lan --full` / GitHub `v*.*.*` Tag）**：同步递增单源版本、构建桌面 `.app.tar.gz`（含 `.sig`）与 Release 签名 Android `.apk`（及 `web-bundle.zip`），一次性产出同构清单 `latest.json`（桌面 Tauri 专用格式）+ `mobile-manifest.json`（移动端 Web OTA + Android APK 专用格式）+ `SHA256SUMS.txt`。
2. **更新源优先级解析（本地 → 自有 → 开源）**：
   - 客户端在运行时按当前连接通道动态排序候选源：
     1. **当前已配对局域网控制面**（`http://<lan-host>:3900/api/updates/...`，内网直连时优先级最高，秒级拉取）；
     2. **制作人自有服务器 HTTPS 镜像**（`https://updates.<your-domain>/...`，外网加速与私有内测渠道，不走 Relay 业务隧道转发大文件，直接走直连公网 HTTPS）；
     3. **GitHub Releases 官方公开源**（`https://github.com/<owner>/<repo>/releases/latest/download/...`，开源公开发行默认底座）。
3. **非阻塞交互与后台服务零中断**：
   - 修复当前 `AppShell.tsx` 在原生壳内的失效提示：把 `frontend-update-toast` 升级为感知运行平台（`web` / `desktop` / `mobile`）的统一更新提示条，并在「设置 → 多端与远程」收口完整版本状态、更新源选择、通道切换（`stable` / `lan-dev`）与手动回滚按钮。
   - 桌面端调用 `tauri-plugin-updater` 安装新 `.app` 并 `relaunch()` 时，由于 `apps/desktop/src-tauri/src/lib.rs` 已通过 `cmd.process_group(0)` 将 `apps/server` 拆分为独立进程组（`RunEvent::Exit` 不杀子进程），**桌面 UI 更新重启期间后台 AI Worker 与正在执行的调度任务完全不断线**。

### 4.2 整体架构与数据流图

```mermaid
flowchart TD
    Dev["开发者 / CI 发版流水线 (本地脚本或 GitHub Actions)"] -->|"1. 单源版本递增 & 构建签名"| Artifacts["标准产物包 (桌面 .app.tar.gz+.sig / Web Bundle .zip / Android Release .apk)"]
    Artifacts -->|"2a. 本地发布写入外置盘槽位"| LocalSlot["外置盘发布槽位 (STUDIO_DATA_DIR/releases)"]
    Artifacts -->|"2b. 同步推送自有 VPS"| SelfMirror["自有服务器 HTTPS 镜像 (Caddy 静态托管)"]
    Artifacts -->|"2c. Tag 触发上传"| GHRelease["GitHub Releases (latest.json + mobile-manifest.json)"]

    LocalSlot -->|"内网 HTTP /api/updates/*"| ControlPlane["GameStudio Server (:3900)"]
    ControlPlane -.->|"UDP 39010 / mDNS 自动发现"| DesktopApp
    ControlPlane -.->|"UDP 39010 / mDNS 自动发现"| MobileApp

    subgraph DesktopClient ["桌面端 (Tauri 2.4 · GameStudio.app)"]
        DesktopApp["Tauri Updater + Ed25519(Minisign) 验签"] -->|"发现新版并静默下载"| DesktopPrompt["非阻塞更新提示 / 设置中心点击「重启更新」"]
        DesktopPrompt -->|"原子替换 .app 并重启 UI"| DesktopKeepServer["独立进程组 apps/server 保持零中断续跑"]
    end

    subgraph MobileClient ["手机端 (Capacitor 7 · Android / iOS)"]
        MobileApp["更新解析器 (LAN 优先 -> 自有镜像 -> GitHub)"] -->|"判定改动层级"| LayerDecision{"原生壳版本 >= minNativeVersion ?"}
        LayerDecision -->|"是: 仅前端改动 (L1 Web OTA)"| WebOTA["下载 web-bundle.zip -> 校验 SHA-256 + Ed25519 -> 热切 / 下次冷启生效"]
        WebOTA -->|"10 秒看门狗检测 notifyAppReady()"| Watchdog{"首启是否正常 Ready ?"}
        Watchdog -->|"异常 / 超时"| AutoRollback["自动回滚至上一稳定包并拉黑坏版本"]
        Watchdog -->|"正常"| ReadyOK["锁定新版本 · localStorage 零丢失"]
        LayerDecision -->|"否: 含原生插件/权限改动 (L2 原生兜底)"| NativeInstall["Android: AppUpdaterPlugin 下载校验 APK -> FileProvider 拉起一键覆盖安装"]
    end

    SelfMirror -->|"外网 HTTPS 直连"| DesktopApp
    SelfMirror -->|"外网 HTTPS 直连"| MobileApp
    GHRelease -->|"公开分发 HTTPS"| DesktopApp
    GHRelease -->|"公开分发 HTTPS"| MobileApp
```

### 4.3 统一更新清单与三方兼容性协议设计 `[推断]`

为避免破坏 Tauri 官方 Updater 生态，服务端与 GitHub Releases 暴露两个职责正交且互相补充的静态清单文件（可由同一发版脚本同时生成）：

1. **`latest.json`（100% 兼容 Tauri v2 Updater 官方格式，供桌面端直接消费）**：
   ```json
   {
     "version": "0.4.0",
     "notes": "feat(update): 支持局域网与 GitHub 自动更新",
     "pub_date": "2026-12-15T10:00:00Z",
     "platforms": {
       "darwin-aarch64": {
         "signature": "<.app.tar.gz.sig 文件全文>",
         "url": "<当前源基址>/GameStudio_0.4.0_aarch64.app.tar.gz"
       },
       "darwin-x86_64": {
         "signature": "<.app.tar.gz.sig 文件全文>",
         "url": "<当前源基址>/GameStudio_0.4.0_x64.app.tar.gz"
       }
     }
   }
   ```
   - 说明：在局域网场景下，`GET /api/updates/desktop/:target/:arch/:current_version` 动态将 `url` 拼装为请求来源对应的局域网 `http://<lan-host>:3900/api/updates/artifacts/...`，无更新时返回 `204 No Content`。

2. **`mobile-manifest.json`（移动端双层更新清单，支持 Web OTA + Android APK 兜底 + iOS 指引）**：
   ```json
   {
     "schemaVersion": 1,
     "channel": "stable",
     "publishedAt": "2026-12-15T10:00:00Z",
     "gitCommit": "a1b2c3d",
     "webBundle": {
       "version": "0.4.3",
       "buildId": "mxyz12ab-9k4p2q",
       "url": "<基址>/gamestudio-web-0.4.3.zip",
       "sha256": "<64位小写SHA-256>",
       "signature": "<Ed25519签名Base64>",
       "sizeBytes": 1624800,
       "minNativeVersion": "0.4.0",
       "minServerApiVersion": "0.4.0"
     },
     "androidApk": {
       "version": "0.4.0",
       "versionCode": 6,
       "url": "<基址>/GameStudio-android-v0.4.0-b6.apk",
       "sha256": "<64位小写SHA-256>",
       "sizeBytes": 4720000,
       "minSdkVersion": 23,
       "notes": "包含原生更新插件与长期 Release 签名"
     },
     "ios": {
       "minVersion": "0.4.0",
       "testflightUrl": ""
     }
   }
   ```

3. **三方兼容性与防砖回滚状态机**：
   - **原生壳与 Web 包版本门禁**：客户端拉取 `mobile-manifest.json` 后，先比对本地壳版本 `installedNativeVersion` 与 `webBundle.minNativeVersion`：
     - 若 `installedNativeVersion < webBundle.minNativeVersion`：**禁止下载或应用该 `webBundle`**，直接切入 L2 原生升级流程（Android 提示「一键安装新版 APK」，iOS 提示跳转 TestFlight / Xcode 重签），彻底杜绝新前端调用旧壳缺失原生插件导致崩溃。
     - 若桌面端或移动端的协议/API 与正在连接的远端 `apps/server` 存在主版本不兼容（`serverVersion < webBundle.minServerApiVersion`）：仅展示兼容提醒而不盲目热切破坏会话。
   - **Web OTA 10 秒防砖自动回滚流转**：

```mermaid
stateDiagram-v2
    [*] --> Idle: 当前稳定 Web 包正常启动
    Idle --> Downloading: 发现新 webBundle (壳版本兼容)
    Downloading --> Verified: SHA-256 与 Ed25519 验签通过
    Downloading --> Idle: 网络失败或校验失败 (保留当前包)
    Verified --> Staging: 解压至独立版本槽位待激活
    Staging --> BootingCandidate: 写入候选指针并重启/热切 WebView
    BootingCandidate --> ActiveStable: 10 秒内收到 notifyAppReady()
    BootingCandidate --> AutoRollback: 超时未 Ready 或 JS 致命异常
    AutoRollback --> Idle: 切回上一稳定槽位并将坏版本写入本地黑名单
```

### 4.4 安全、信任边界与平台关键细节

1. **Tauri 局域网 HTTP 传输与公网隔离边界**：
   - Tauri v2 Updater 内置 Minisign（Ed25519）公钥验证，**即使在局域网也不允许且不可能关闭签名验证**（`pubkey` 硬编码于 `tauri.conf.json`）。
   - Tauri v2 在 Release 构建中默认禁止 `http://` 更新源，局域网场景必须配置 `dangerousInsecureTransportProtocol`（`tauri-plugin-updater`）[待验证：是否支持按端点在 Rust `UpdaterBuilder` 运行时仅对 RFC1918/回环局域网开启，详见第 7 章待验证清单]。
   - **严格环境隔离原则**：GitHub 公开分发正式版编译配置**必须**强制关闭 `dangerousInsecureTransportProtocol` 或仅允许运行时显式配对且处于 RFC1918 私网的已认证局域网服务，公网端点一律强制 HTTPS + Ed25519 双重校验。
2. **macOS Gatekeeper 签名、公证与目录权限**：
   - **当前开发 / 局域网自用阶段（无 Apple Developer ID）**：使用 Ad-hoc 签名 + Minisign 验签。需注意：
     - `GameStudio.app` 必须安装在当前用户有写权限的目录（建议 **`~/Applications/GameStudio.app`**，或确认当前账号对 `/Applications/GameStudio.app` 拥有写权限），否则 Tauri Updater 原子替换 `.app` 包时会报权限不足；
     - 首次通过浏览器/AirDrop 下载的未公证包若带有 `com.apple.quarantine` 隔离属性，需执行一次 `xattr -dr com.apple.quarantine` 或右键打开确认。
   - **未来 GitHub 公开面向外部用户阶段**：macOS Gatekeeper 会拦截未经过 Apple Notarization（公证）的下载包；若要外部用户零终端命令直接双击运行并自动更新，需要投入 Apple Developer Program（$99/年）并在 GitHub Actions 中配置 `Developer ID Application` 证书与 Apple 公证凭据（`APPLE_ID` / `APPLE_TEAM_ID` / App-Specific Password 或 App Store Connect API Key）。
3. **Android 长期 Release Keystore 与 Flavor 隔离**：
   - **签名一致性铁律**：必须为 GameStudio 生成专用的长期 Release Keystore（绝不提交到 Git 仓库，本地备份于外置盘加密目录，未来同步写入 GitHub Actions Secrets），替换当前的 `~/.android/debug.keystore`。
   - **一次性切换代价**：首次从旧 Debug APK 切到正式 Release APK 时，Android 系统会因签名指纹变更拒绝覆盖安装，需**最后一次手动卸载旧版再装新版**；此后无论局域网还是 GitHub Releases 分发，均使用同一证书签名，`versionCode` 单调递增即可实现**终身免卸载覆盖升级、100% 保留 `localStorage` 与配对状态**。
   - **`REQUEST_INSTALL_PACKAGES` 合规隔离**：`AppUpdaterPlugin` 所需的 `REQUEST_INSTALL_PACKAGES` 权限被 Google Play 严格限制。未来如需上架 Google Play，通过 Gradle `productFlavors` 拆分为 `direct`（局域网 / GitHub 直装版，含 `REQUEST_INSTALL_PACKAGES` + `FileProvider` APK 自装）与 `play`（商店版，移除安装权限、仅保留 L1 Web OTA）；`file_paths.xml` 补充 `<files-path name="apk_updates" path="updates/" />` 仅暴露受控私有更新子目录。
4. **iOS 平台约束与合规边界**：
   - **L1 Web OTA**：仅更新在 WebView 内解释执行的 HTML / CSS / JS 资源，不改变应用核心功能、不下发原生二进制代码，符合 Apple App Store 审核指南 2.5.2 条款；界面文案中避免出现「强制热更」「绕过审核」等敏感措辞，保持「资源刷新 / 同步新版界面」中性表述。
   - **L2 原生壳**：受 Apple iOS 签名机制刚性限制，无企业签名/商店渠道时无法像 Android 一样在 App 内拉起系统安装包自更新。个人免费 Apple ID 本地 Xcode 调试签名每 7 天过期一次；长期免重签依赖 Apple Developer Program（$99/年）+ TestFlight / Ad-Hoc 推送。
5. **与既有 UI 与设置中心的融合方式 `[已实证]`**：
   - 不新增顶栏按钮、不打破三栏宽度与左下角极简页脚；
   - 复用现有 `AppShell.tsx` 右下角非阻塞提示槽位（`frontend-update-toast`）展示「新版本可用 · 一键更新/重启/刷新」，在「设置 → 多端与远程」（`StudioSettingsView.tsx`）新增统一「版本与自动更新」卡片（展示当前壳版本、Web Build ID、更新源、检查频率与回滚入口）。

### 4.5 备选方案说明（Plan B 与 Plan C）

| 方案代号 | 架构定位 | 相对主方案（Plan A）的差异 | 适用场景与取舍分析 |
| :--- | :--- | :--- | :--- |
| **Plan B（备选一）：极简全端整包自更新** | 放弃 L1 Web OTA，全端仅保留原生整包自更新 | 不接入 `@capgo/capacitor-updater`；桌面端用 `tauri-plugin-updater`，Android 端仅用 `AppUpdaterPlugin` 下载新版 `.apk` 唤起安装 | **优点**：开发工期减少约 30%，没有「壳版本 vs Web 包版本」双层兼容矩阵。<br>**缺点**：哪怕改一行前端文案也要重编 APK（~4.5MB），手机每次更新需点一次系统安装弹窗，且 iOS 无法受益 |
| **Plan C（备选二）：完全自研极简 `WebBundlePlugin`** | 架构与 Plan A 完全一致，但用自研原生代码替代 `@capgo/capacitor-updater` | 基于 Capacitor 7 原生 `Bridge.setServerBasePath` 自研约 250–350 行 Java/Swift 解压、校验与 10 秒看门狗回滚逻辑 | **优点**：零第三方开源插件依赖（彻底规避开源协议与上游变更风险）。<br>**缺点**：需自行处理 Android/iOS 文件锁、断电半写、Zip Slip 路径穿越防护与首启超时回滚，首期开发与测试成本高于复用 MPL-2.0 成熟插件 |

---

## 5. 分阶段迁移与落地路径（先局域网闭环 → 再扩展 GitHub）

> 各阶段均对应后续独立实施工单（遵循先 Red 后 Green TDD 闭环与全仓门禁验证），本单不直接改代码。

| 阶段 | 阶段目标 | 核心改造内容 | 前置条件 | 验收标准（DoD） | 主要风险与缓解 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Phase 0**<br>前置基建 | 消除版本漂移，建立密钥与更新契约底座 | 1. 编写统一版本同步脚本，对齐桌面 / Android / iOS（`MARKETING_VERSION`/`CURRENT_PROJECT_VERSION`）/ Web 版本号；<br>2. 生成 Tauri Minisign 公私钥与 Android 长期专用 Release Keystore（外置盘加密备份，**零入库**）；<br>3. 在 `@gamestudio/protocol` 定义 `UpdateManifest` Zod Schema | 制作人拍板决策点 **D1–D6** | `npm run typecheck` 全绿；所有端版本号单源一致；密钥备份完成且 `.gitignore` 阻断误提交 | **风险**：Keystore 丢失将导致未来无法覆盖安装。<br>**缓解**：生成后立即记录 SHA-256 指纹并执行外置盘 + 密码管理器双备份 |
| **Phase 1**<br>局域网自动/一键更新闭环 | **彻底解决日常开发打包后手动重装痛点** | 1. **服务端**：`apps/server` 新增只读 `/api/updates/*`（读写 `STUDIO_DATA_DIR/releases/` 外置盘槽位，校验路径防穿越，严格禁用缓存元数据）；<br>2. **桌面端**：接入 `tauri-plugin-updater` + `tauri-plugin-process`，修复 `AppShell` 更新提示并验证升级重启不断开后台 `apps/server`；<br>3. **手机端**：接入 L1 `@capgo/capacitor-updater` 自托管 Manual Mode（含 SHA-256/Ed25519 + 10s `notifyAppReady` 自动回滚）与 L2 Android `AppUpdaterPlugin`（`FileProvider` + `ACTION_VIEW`）；<br>4. **发版工具**：提供 `npm run release:lan`（支持 `--web-only` 极速热更与 `--full` 全端打包，并兼容保留 `--nas-dir` 归档兜底） | Phase 0 完成；Android 完成**最后一次**卸载旧 Debug APK 换装 Release 签名包 | 1. 改一行前端跑 `--web-only`，手机 5 秒内热更生效且 `localStorage` 令牌/配对保留；<br>2. 注入故意崩溃包验证 10s 自动回滚；<br>3. 桌面端 `0.3.2 -> 0.4.0` 局域网自更新重启后后台 Worker 不断线；<br>4. 全仓测试 + Playwright `1360x860` / `390x844` 零报错 | **风险**：macOS Ad-hoc 应用替换目录权限报错或 Gatekeeper 拦截；Tauri HTTP 局域网配置误泄露到公网。<br>**缓解**：桌面推荐装入 `~/Applications`；用构建 Profile 严格区分 `lan` 与 `release` |
| **Phase 2**<br>自有服务器 HTTPS 镜像与通道治理 | 在外网/异地环境也能用自有通道高效更新 | 1. 复用 `deploy/relay` 自有 VPS + Caddy 自动 HTTPS，挂载只读静态镜像站点 `https://updates.<domain>/`；<br>2. 客户端支持 `LAN → 自有镜像 → GitHub` 多源自动选择、更新通道（`stable`/`lan-dev`）切换及弱网/按量计费保护（外网大包提示确认）；<br>3. 完善「设置 → 多端与远程」更新管理卡片 | Phase 1 稳定运行；制作人确认自有 VPS 域名与磁盘配额（**D7**） | 手机切 5G 外网可跳过 Relay 隧道直接从自有 HTTPS 镜像高速拉取更新；回到局域网自动切回 LAN 源 | **风险**：自有镜像与本地版本不一致。<br>**缓解**：统一由同一发版 CLI 对推送清单执行原子替换并校验 SHA-256 |
| **Phase 3**<br>GitHub 公开/开源分发闭环 | 让外部开发者与开源社区零门槛获得同类自动更新 | 1. **桌面端外部化去硬编码**：解除 `apps/desktop/src-tauri/src/lib.rs` 中 `/Volumes/FData/GameStudio` 与默认口令 `"gamestudio"` 硬编码，支持首次启动向导连接本机/Docker 控制面（或按需打包一体化服务端）；<br>2. **CI/CD**：落地 `.github/workflows/release.yml`，打 `v*.*.*` Tag 自动在 Runner 构建并签名 macOS（`.app.tar.gz`+`.sig`+`.dmg`）、Android Release `.apk`、`web-bundle.zip` 及同构 `latest.json`/`mobile-manifest.json` 上传 GitHub Releases；<br>3. 按需接入 Apple Developer ID 公证、TestFlight、Homebrew Cask 与 Android `direct/play` Flavor 拆分 | Phase 2 完成；决策 **D5**（Apple 账号）与 **D7**（桌面外部形态）拍板 | 外部设备下载 GitHub Release 首次安装包后，下次新 Tag 发布即可在应用内自动检测并一键升级至新版 | **风险**：macOS 未公证导致外部用户首次无法打开；GitHub Actions 泄露签名密钥。<br>**缓解**：私钥仅存 GitHub Environment Secrets 且启用审批保护；未公证过渡期在 Release Notes 明示校验命令，正式公开优先配置 Apple Notarization |

---

## 6. 不可接受的方案与工程红线

以下 8 条为本架构的**不可逾越底线**，后续任何实施工单不得突破：

1. **红线 1 · 禁止无签名 / 无摘要校验的裸更新**：即使在局域网明文 HTTP 环境下，桌面端也必须强制 Minisign（Ed25519）验签，移动端 Web OTA 与 APK 下载也必须强制校验 SHA-256 + Ed25519 签名（或签名链），防止中间人篡改或下载残缺包。
2. **红线 2 · 禁止破坏 WebView Origin 或更换签名证书导致清数据**：绝不允许通过让 WebView 直接加载变动的 `http://<lan-ip>:3900` 方式替代本地托管；Android Release Keystore 一旦启用必须长期固定，禁止流水线每次生成随机证书。
3. **红线 3 · 禁止触碰运行数据或强杀后台服务**：更新流程只能替换应用代码/资源槽位，严禁修改/清空 `STUDIO_DATA_DIR`（SQLite、Worktree、日志）；桌面重启自更新时必须保持 `apps/server` 独立进程组在线续跑。
4. **红线 4 · 禁止依赖不可控第三方商业云或第三方内网穿透**：不采纳 Capgo Cloud、Ionic Appflow、CrabNebula Cloud、frp、ngrok 或 Cloudflare Tunnel；客户端不得在未配置时静默上报设备信息至第三方商业托管服务。
5. **红线 5 · 禁止上线无自动回滚看门狗的热更新**：所有 Web OTA 必须具备「首启限时 `notifyAppReady()` + 异常自动回滚上一稳定版本 + 坏包本地黑名单」机制，不允许把测试者或用户锁死在白屏版本上。
6. **红线 6 · 禁止污染系统盘 `/tmp` 或继续依赖人工大包搬运**：所有构建缓存、Gradle/Cargo/Vite 临时目录及中间下载归档必须严格落盘 `/Volumes/FData` 或客户端受控应用私有目录，禁止回退到手工拷贝安装包模式。
7. **红线 7 · 禁止任何密钥或真实凭据硬编码入库**：Tauri 签名私钥、Android `.jks/.keystore` 及密码、Apple Developer 凭据、自有服务器 SSH/Token 一律不得写入 Git 跟踪文件、脚本或公开文档。
8. **红线 8 · 禁止破坏极简三栏 UI 骨架与页脚边界**：更新入口必须保持克制，严禁在桌面端新增全局顶栏或在左下角平铺设置/更新按钮，严格遵守 [CONSTRAINTS.md](../_ledger/CONSTRAINTS.md)。

---

## 7. 证据账本与待验证项清单

### 7.1 核心实证代码与配置锚点 `[已实证]`

| 编号 | 核查对象 | 实证事实摘要 |
| :--- | :--- | :--- |
| `E1` | [tauri.conf.json](../../apps/desktop/src-tauri/tauri.conf.json)、[Cargo.toml](../../apps/desktop/src-tauri/Cargo.toml)、[apps/desktop/package.json](../../apps/desktop/package.json) | 桌面端版本号 `0.3.2`，仅打包 `app`，`frontendDist: "../../web/dist"`；未引入 `tauri-plugin-updater` / `tauri-plugin-process` / `createUpdaterArtifacts` |
| `E2` | [apps/desktop/src-tauri/src/lib.rs](../../apps/desktop/src-tauri/src/lib.rs) | L16–19 硬编码 `DEFAULT_STUDIO_ROOT = "/Volumes/FData/GameStudio"` 等路径；L248 写死默认密码 `"gamestudio"`；L260–265 与 L501–506 通过 `process_group(0)` 将后台服务拆为脱离桌面生命周期的守护进程 |
| `E3` | [capacitor.config.ts](../../apps/mobile/capacitor.config.ts)、[apps/mobile/package.json](../../apps/mobile/package.json)、[build.gradle](../../apps/mobile/android/app/build.gradle) | `version: "0.3.2"`、`androidVersionCode: 5`；`webDir: "../web/dist"`、`androidScheme: "http"`、`cleartext: true`；`buildTypes.release` 无 `signingConfigs.release` |
| `E4` | [AndroidManifest.xml](../../apps/mobile/android/app/src/main/AndroidManifest.xml)、[file_paths.xml](../../apps/mobile/android/app/src/main/res/xml/file_paths.xml) | 已声明 `FileProvider`（仅开放 `external-path` 与 `cache-path`）；缺失 `REQUEST_INSTALL_PACKAGES` 权限与原生更新插件 |
| `E5` | [project.pbxproj](../../apps/mobile/ios/App/App.xcodeproj/project.pbxproj)、[Info.plist](../../apps/mobile/ios/App/App/Info.plist) | L299/306/321/328 仍为默认 `MARKETING_VERSION = 1.0` / `CURRENT_PROJECT_VERSION = 1`；无 `DEVELOPMENT_TEAM`；已配 Bonjour `_gamestudio._tcp` 与本地网络声明 |
| `E6` | [vite.config.ts](../../apps/web/vite.config.ts)、[web-build.ts](../../apps/web/src/lib/web-build.ts)、[AppShell.tsx](../../apps/web/src/components/AppShell.tsx) | `AppShell.tsx`（L264–279、L2240–2268）在所有端弹出 `frontend-update-toast`，点击执行 `purgeCachesAndReloadLatestWeb()` → `window.location.reload()`，在原生壳 `tauri://localhost` 与 `http://localhost` 内原地重载旧内置资源而失效 |
| `E7` | [apps/server/src/app.ts](../../apps/server/src/app.ts)、[lan-discovery-service.ts](../../apps/server/src/services/lan-discovery-service.ts)、[middleware.ts](../../apps/server/src/http/middleware.ts) | 服务端 `/healthz`（L838–880）仅返回 `webBuildId` 等本地漂移状态；已具备 UDP `39010` + mDNS `_gamestudio._tcp` 自发现；`ALLOWED_NATIVE_APP_ORIGINS` 白名单已锁定 `tauri://localhost`、`http://localhost`、`capacitor://localhost` 等原生 Origin |
| `E8` | [publish-mobile-release.mjs](../../scripts/publish-mobile-release.mjs)、[android-apk-release-v0.2.0.md](android-apk-release-v0.2.0.md)、[self-hosted-relay-deploy-runbook.md](self-hosted-relay-deploy-runbook.md) | 现行手机发布仅打包 Debug APK 并归档/拷贝到 NAS SMB；已有完整自建 `@gamestudio/relay` + Caddy HTTPS 部署模板 |

### 7.2 待验证项清单 `[待验证]`

| 编号 | 待验证事项 | 潜在影响 | 后续验证方式（Phase 1 PoC 必测） |
| :--- | :--- | :--- | :--- |
| `V1` | `tauri-plugin-updater` 2.x 的 `UpdaterBuilder::dangerous_insecure_transport_protocol` 是否支持按次/运行时仅对 RFC1918 局域网启用，而不影响公网源强制 HTTPS | 决定局域网 HTTP 源与公网 HTTPS 源能否共用同一套打包二进制 | 在 Phase 1 实施工单中编写最小 Rust 编译测试与 Release 双端点 PoC，实测 `http://192.168.x.x` 放行同时拦截 `http://example.com` |
| `V2` | macOS Apple Silicon 上无 Apple Developer ID（仅 Ad-hoc + Minisign）的 `GameStudio.app` 在 `~/Applications` 经 `tauri-plugin-updater` 原地覆盖重启后，Gatekeeper 与 macOS 通知授权（TCC）的真实表现 | 决定局域网无付费证书条件下桌面自更新是否需要额外引导或降级处理 | Phase 1 实机执行一次 `0.3.2 -> 0.3.3` 本地局域网自更新闭环，观察重启耗时、弹窗与通知权限留存情况 |
| `V3` | `@capgo/capacitor-updater` 7.x 在本仓 Capacitor `7.2.0` + `androidScheme: "http"` + 自定义 `LanDiscoveryPlugin` 下的自托管 Manual Mode 兼容性 | 决定主方案 Plan A 的 L1 插件选型是否需要切换至备选 Plan C（自研插件） | Phase 1 真机测试：热切新版 Web 包后调用 `LanDiscovery.scan()`，并注入故意首屏抛错的测试包验证 10 秒看门狗是否稳定回滚 |
| `V4` | 制作人自有服务器当前的域名、带宽/磁盘配额，以及主力测试手机中 iOS 设备的真实占比与 Apple 账号情况 | 决定 Phase 2 镜像启用时机与 Phase 3 iOS/macOS 公证投入节奏 | 由制作人在下文决策点 **D5**、**D7** 拍板时一并明确 |

---

## 8. 待制作人拍板的决策点

请在审阅本方案后，针对以下 **7 个决策点（D1–D7）** 给出拍板意见（如无特别调整，可直接回复「按默认推荐执行」）：

1. **D1 · 总体更新路线选择**
   - **选项 A（默认推荐）**：采用 **Plan A（分层混合架构）** —— 桌面端 `tauri-plugin-updater` 整包更新 + 手机端 **L1 Web OTA 秒级热更（覆盖 ~90% 前端迭代）+ L2 Android APK App 内一键覆盖安装兜底**，并统一为「LAN 本机控制面 → 自有 HTTPS 镜像 → GitHub Releases」多源协议。
   - **选项 B**：采用 **Plan B（极简全端整包自更新）** —— 不做手机 Web OTA，全部改动均走原生整包更新（前期改动少约 30%，但改一行手机前端 UI 也需重新编译安装 APK，iOS 无自更新收益）。

2. **D2 · 桌面端前端更新粒度（阶段 1 范围）**
   - **选项 A（默认推荐）**：阶段 1 桌面端**仅启用官方 `tauri-plugin-updater` 整包自更新**（后台静默拉取 `.app.tar.gz` + 一键重启生效，且后台 `apps/server` 不断线；稳健无额外 WebView 兼容风险）。
   - **选项 B**：阶段 1 同期为桌面端额外开发 Web-only 资源目录热更机制。

3. **D3 · 手机端 Web OTA 实现选型（若 D1 选 Plan A）**
   - **选项 A（默认推荐）**：采用开源 MPL-2.0 的 **`@capgo/capacitor-updater` 纯自托管 Manual Mode**（零 Capgo Cloud 依赖，成熟内置 SHA-256 校验与 10 秒看门狗防砖回滚）。
   - **选项 B**：采用 **Plan C（完全自研极简 Capacitor `WebBundlePlugin`）**，零第三方原生插件依赖（多约 1–2 天双端原生编码与边界验证工时）。

4. **D4 · 更新触发与生效交互偏好**
   - **选项 A（默认推荐）**：**后台静默检测与下载 + 右下角非阻塞提示「点击一键应用/重启」**（手机 Web OTA 亦支持「下次冷启动静默生效」），不打断正在输入或查看会话的操作。
   - **选项 B**：局域网检测到新版本后，下载完成立即自动强制刷新或自动重启应用。

5. **D5 · 移动端平台重心与 Apple Developer Program（$99/年）预算**
   - **选项 A（默认推荐）**：Phase 1–2 先零证书成本跑通 **macOS（`~/Applications` 本地 Ad-hoc + Minisign）+ Android（自建长期 Release Keystore）**；待准备 Phase 3 GitHub 对外公开发布前，再决定是否开通 Apple Developer Program（$99/年）以解锁 macOS Gatekeeper 公证与 iOS TestFlight 长期免重签。
   - **选项 B**：Phase 1 即同步要求 iOS 真机长期免 7 天重签与公证能力（需立刻投入 Apple Developer 账号）。

6. **D6 · Android 长期 Release 签名切换一次性操作确认**
   - **事实说明**：由于当前已安装 APK 使用本机临时 `debug.keystore`，切入长期 Release Keystore 签名时，Android 安全机制会强制要求**最后一次手动卸载旧 Debug APK 并安装新 Release APK**；完成后，未来无论局域网还是 GitHub Releases 都将**终身无缝覆盖升级、绝不清空会话与配对数据**。是否同意在 Phase 1 落地时执行这一次切换？

7. **D7 · GitHub 公开分发阶段的外网源组合与桌面端面向外部用户的形态**
   - **更新源组合**：是否确认采用 **「GitHub Releases 公开主源 + 自有服务器 HTTPS 镜像（复用 `deploy/relay` 宿主机 Caddy）」** 双源架构？（**默认推荐：是**）
   - **桌面端 GitHub 公开包形态（Phase 3）**：面向外部开源用户发布 `GameStudio.app` 时，初期采用 **「去硬编码 + 首次启动引导连接本机/Docker 控制面」**（**默认推荐**，轻量清晰、与现有 Node 生态零冲突），还是要求将 Node 运行时 + `apps/server` 全部打成单包一体化（sidecar）分发？
