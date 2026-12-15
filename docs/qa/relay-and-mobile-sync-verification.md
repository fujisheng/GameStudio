---
status: canonical
version: 1.0
---

# GameStudio APP 功能同步核查与自建外网中转（Relay）验证报告

> **工单**：`tkt-1968d1ce`（手机 APP 外网直连：自建服务器中转方案设计落地 + APP 功能同步核查）  
> **测试环境**：本地回环三角色联调（Desktop `127.0.0.1:3909` ↔ Self-Hosted Relay `127.0.0.1:3919` ↔ Mobile `390x844` / Desktop `1360x860`），未执行线上部署。

---

## 一、APP 功能同步状态清单（核查前 vs 修复同步后）

### 根因定位
GameStudio 手机端（`apps/mobile`）采用 Capacitor 7 封装 `apps/web/dist` 静态产物（无远程热推机制，必须执行 `cap sync` + 重新构建 APK/iOS 资源包）。核查发现：
- **核查前基线差距**：
  - `apps/web/dist`：Dec 9 23:25 构建（`index-DApS80y-.js`）
  - `apps/mobile/android/app/src/main/assets/public/` 与旧 APK：停留在 Dec 8 23:04 构建（`index-kXDktCh6.js`），缺少全部 Dec 9 交付能力
  - `apps/mobile/ios/App/App/public/`：停留在 Dec 6 17:31 构建（`index-CfMcrdz1.js`），连全视口 App Shell 都未同步
- **本次修复后状态**：已修复移动端发现的 UI 缺口，完成全量构建并同步至 Android/iOS Capacitor 资源，重新编译并归档 Android Debug APK（`artifacts/releases/GameStudio-android-debug.apk`），实现与 `apps/web/dist` **逐字节 SHA-256 一致**。

### 三档功能同步状态清单

| 功能模块 | 核查前 Android APK 状态 | 核查前 iOS 状态 | 归档分级 | 缺口与移动端 UI 缺陷 | 同步修复与验证结果 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **全视口 App 化 + 移动端原生 App Shell**（`100dvh`、`mobile-app-header`、`mobile-bottom-nav`、`MobileProjectSheet`、状态栏/键盘/返回键） | 已包含 | 未包含 | **已同步**（Android 原有 / iOS 已补齐） | iOS 停留在 Dec 6 构建 | 已执行 `cap sync android` + `cap copy ios` 双端同步 |
| **全局动效系统 & 执行器协作网**（`gs-segmented-sliding`、`ExecutionTraceNetworkView`） | 已包含 | 未包含 | **已同步**（Android 原有 / iOS 已补齐） | iOS 未同步 | 已同步双端 |
| **Wiki 视图升级与多维筛选**（改名 Wiki、`kb-canonical-only-toggle`、高阶筛选、排序、筛选状态持久化） | 未包含 | 未包含 | **核查时未同步 → 本次已同步并修复移动端缺陷** | ① 未同步进 APK；② **移动端 UI 缺陷**：`<aside>` 写死 `max-h-[44dvh]`，在 `390x844` 上头部筛选栏占满高度、文档列表滚动区被挤压至极窄 | 改造为移动端 `<lg` 全高「目录列表 ↔ 正文阅读」双态切换（`data-mobile-pane="list\|reader"` + `wiki-mobile-back-to-list` 返回目录按钮），桌面端 `lg:flex-row lg:w-[320px]` 零改动；实测 `390x844` 目录高度达 `700px` |
| **会话内容间距修复**（`gs-chat-stream` / `gs-chat-row` / `data-spacing-tier` / `--gs-space-chat-*`） | 未包含 | 未包含 | **核查时未同步 → 本次已同步** | 未同步进 APK（仍为近零间距旧样式） | 已构建并同步至 APK / iOS |
| **右侧停靠检查栏开合状态修复**（单源 `executionDrawerReducer` 一次关闭不反弹、移除冗余关闭按钮） | 未包含（仍残留 `close-execution-drawer-button`） | 未包含 | **核查时未同步 → 本次已同步**（移动端以底部 Sheet 承接） | 旧 APK 残留双态切换与冗余关闭按钮 | 单源状态机已同步；移动端底部 Sheet 保留蒙层点击 + 下拉手柄 + Android 返回键收起，且桌面端 1 次点击收起零回归 |
| **总控决策卡片自由文本提交修复**（`DecisionCardReplyControls`、`decision-input-*`、`decision-submit-*`） | 未包含 | 未包含 | **核查时未同步 → 本次已同步并修复移动端细节** | ① 未同步进 APK；② **移动端 UI 细节缺陷**：输入框为 `text-xs`（12px），在移动端 WebView 聚焦时易触发缩放且触控偏小 | 调整为 `text-base sm:text-xs`（移动端 16px 防缩放，桌面端保持 `12px`），已同步进 APK / iOS |
| **长会话自动定位最新 + 分页/增量加载 + 移动端会话大纲**（`chat-outline-mobile-panel`） | 未包含 | 未包含 | **核查时未同步 → 本次已同步** | 未同步进 APK | 已同步至 APK / iOS |
| **消息发送即时反馈动画 + 等待期执行状态卡**（`TurnExecutionStatusCard`） | 未包含 | 未包含 | **核查时未同步 → 本次已同步** | 未同步进 APK | 已同步至 APK / iOS |
| **自建外网中转接入与配对 UI**（登录页直连/中转切换、配对码兑换、`gsrelay://` 配对串、设置中心切换） | 新增能力 | 新增能力 | **本次新增并已同步** | 本工单核心新增能力 | 已落地并通过 `390x844` 真机视口联调，已打包进最新 APK |
| **桌面专属：左栏 `252px` 常驻项目树、Tauri 标题栏拖拽、系统托盘角标** | — | — | **APP 端不适用** | 移动端改用顶部项目切换器 + `MobileProjectSheet` + 原生本地通知 | 保持桌面端规格无回归 |
| **桌面专属：右侧停靠栏并排占流与左边缘拖拽调宽（`340..680px`）** | — | — | **APP 端不适用** | 移动端改用 `86dvh` 底部 Sheet，不可并排挤压 390px 屏幕 | 桌面端 `1360x860` 实测 `420px` 非遮挡停靠无回归 |
| **桌面专属：桌面键盘快捷键（`Cmd+.` / `Escape` / 快捷发送键）与右侧极窄大纲竖条（`chat-outline-rail`）** | — | — | **APP 端不适用** | 移动端使用触摸导航与底部展开式 `chat-outline-mobile-panel` | — |

---

## 二、自建外网中转（Relay）实现摘要

1. **协议层（`packages/protocol/src/relay.ts`）**：
   - 定义 `RelayTunnelMessageSchema` 完整隧道帧协议（`tunnel.register/registered/error/ping/pong`、`pairing.register`、`http.request.start/chunk/end/abort`、`http.response.start/chunk/end/error`、`ws.open/opened/message/close`）。
   - 定义 `validateRelayUrl` 强制外网 HTTPS/WSS 规则、`UpdateRelayConfigSchema`、`RedeemRelayPairingCodeSchema`、`encodeRelayPairingString` / `parseRelayPairingString`。
2. **中转服务端（`apps/relay/`，`@gamestudio/relay`）**：
   - `/relay/tunnel`：桌面端出站 WSS/WS 隧道注册、多桌面节点按 `nodeId` 寻址、同节点重连无感接管、心跳巡检与断线清理。
   - `/r/:nodeId/*`：流式双向 HTTP 转发（64KB 分片、64MiB 上限、60s 超时）、`X-Relay-Token` / `?relayToken=` 校验与剥离、CORS `OPTIONS` 预检放行、完整保留 `/knowledge/raw` 的 `nosniff` / CSP 沙箱头与 `?sessionToken=`。
   - `/r/:nodeId/ws/client`：实时 WebSocket 双向隧道（支持建连前消息缓冲防丢帧、文本与二进制帧透传）。
   - `/relay/pair/redeem`：短时单次配对码兑换；IP 维度请求限流、鉴权失败锁定（`429` + `Retry-After`）、`RELAY_REQUIRE_TLS=true` 强制 TLS 校验（`426`）。
3. **桌面控制面接入（`apps/server/src/relay/`、`009_relay_config.sql`、`relay.routes.ts`）**：
   - SQLite `relay_config` 表持久化（默认关闭且地址/密钥为空，零硬编码），服务端启动监听后自动拉起出站隧道。
   - `RelayTunnelClient` 指数退避重连、心跳 RTT 测算、自动将中转流量转发至本机 Fastify（`127.0.0.1:<port>`）。
   - REST API：`GET/PATCH /api/relay/config`、`POST /api/relay/rotate-token`、`POST /api/relay/reconnect`、`POST /api/relay/pairing-code`，并扩展 `GET /api/client/connect-info`。
4. **前端与移动端接入（`apps/web/src/lib/runtime.ts`、`api.ts`、`LoginView.tsx`、`StudioSettingsView.tsx`）**：
   - 修复 `resolveWsUrl()` 保留 `/r/<nodeId>` 路径前缀，同步支持 `X-Relay-Token` 请求头及 `?sessionToken=&relayToken=` 媒体/沙箱直链鉴权。
   - 桌面设置中心收口至 5 分类「多端与远程」分类（`relay-settings-card`），移除旧文案中的 Tailscale 字样；登录页与设置中心均支持移动端「局域网直连 / 外网中转」切换与一次性配对码/配对串接入。

---

## 三、TDD 与全量验收证据

### 1. 自动化构建、类型检查与全量 Vitest 回归

- **快速门禁（`.gamestudio/gate.json` -> `monorepo-typecheck`）**：
  `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck` → **退出码 0（0 errors）**
- **全仓构建**：
  `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run build` → **退出码 0**（含 `@gamestudio/protocol`、`@gamestudio/studio-mcp`、`@gamestudio/server`、`@gamestudio/runner`、`@gamestudio/relay` 与 `@gamestudio/web`）
- **全仓测试**：
  `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData npm test` → **43/43 测试文件、279/279 用例全部通过（0 failed, 0 skipped）**
  - 新增 TDD 套件（全部先观测红灯再实现转绿）：
    - `packages/protocol/tests/relay.test.ts`（8/8）：外网 TLS/WSS 强制校验、回环/私网分级、`nodeId` 安全校验、隧道帧 Schema、配对串编解码
    - `apps/relay/tests/relay-server.test.ts`（7/7）：共享密钥鉴权、多节点寻址隔离、`/knowledge/raw` 安全头与 `?sessionToken=` 透传、CORS 预检、WS 双向隧道与早到消息缓冲、一次性配对码、限流与失败锁定、TLS 门禁
    - `apps/server/tests/relay-tunnel-e2e.test.ts`（1/1 端到端全流程）：真实桌面 Server ↔ 真实自建 Relay ↔ 模拟外网手机端，完整覆盖配对码签发与兑换、登录、建项目、消息收发、实时 WS 推送、`/knowledge/raw` PNG 二进制加载与 `nosniff`/CSP 断言、令牌轮换失效、Relay 重启后自动重连恢复
    - `apps/web/tests/relay-client-and-ui.test.tsx`（3/3）：`runtime.ts` `/r/<nodeId>` URL/WS/Media 拼接、`LoginView` 外网配对码兑换登录与 HTTPS 校验、`StudioSettingsView`「多端与远程」保存配置与生成配对码
    - `apps/web/tests/mobile-sync-fixes.test.tsx`（2/2）：Wiki 移动端双态全高切换（移除 `max-h-[44dvh]` 挤压）与 `DecisionCardReplyControls` 移动端 `text-base sm:text-xs` 防缩放

### 2. Android Debug APK 重新打包与字节一致性校验

- **归档路径**：`/Volumes/FData/GameStudio/artifacts/releases/GameStudio-android-debug.apk`（`4,676,536` bytes）
- **APK SHA-256**：`a47fd75a24cdb144e7cb8900beb6b2523dfecb6b190d55b8c32266b2e64b7ed4`
- **APK 内置 Web 资源与 `apps/web/dist` 逐字节校验**：
  - `assets/public/assets/index-CWNUyf2z.js`：`4a16ff09827ca03f22691bb0a169d92c30e2689b64407bbbe31efc465786132d`（一致）
  - `assets/public/assets/index-vlZODTBF.css`：`0ea3040311a157cd4cbf411641669421e82631f7748722b5c300e565f382ef1e`（一致）
  - `assets/public/index.html`：`14685c699343224bb46ba846423f3a46c72ee69add8e8118747733c5d1a81b1b`（一致）
- **iOS 资产同步**：`apps/mobile/ios/App/App/public/` 已同步相同版本产物。

### 3. 本地三角色真实 Playwright 浏览器实机验收与截图留证

在本地回环同时启动真实桌面服务（`127.0.0.1:3909`）与真实自建中转服务（`127.0.0.1:3919`），通过 Playwright Chromium 完成双视口实测：

1. **桌面端 `1360x860`（三栏骨架与中转配置）**：
   - 左侧导航树宽 `252px`，右侧停靠栏宽 `420px`（`main.right <= drawer.left`，无遮挡），一次点击外部按钮完全收起，水平滚动 `scrollWidth === 1360`。
   - 设置中心 →「多端与远程」保存中转配置后状态变为 `已连接`，成功签发一次性配对码 `FP4B-7LNC`。
   - 截图留证：
     - `artifacts/relay-verify/desktop-relay-settings-light.png`
     - `artifacts/relay-verify/desktop-relay-settings-dark.png`
2. **手机端 `390x844`（经自建中转配对登录 + Wiki 移动端修复 + `/knowledge/raw` 图片加载）**：
   - 登录页切换「外网中转」，使用配对码 `FP4B-7LNC` 实时向中转服务兑换并登录，后续全量 API 与 WS 流量指向 `http://127.0.0.1:3919/r/mac-verify-01`。
   - Wiki 目录页 `data-mobile-pane="list"`，目录容器实测高度 `700px`（彻底解决 `44dvh` 挤压），水平滚动 `scrollWidth === 390`。
   - 点选 `docs/art/relay-verify.png` 切换至 `data-mobile-pane="reader"`，浏览器 `<img>` 经 `http://127.0.0.1:3919/r/mac-verify-01/api/projects/.../knowledge/raw?path=...&sessionToken=...&relayToken=...` 成功渲染（`naturalWidth: 2, naturalHeight: 2`）。
   - 截图留证：
     - `artifacts/relay-verify/mobile-390x844-relay-login.png`
     - `artifacts/relay-verify/mobile-390x844-relay-wiki-list.png`
     - `artifacts/relay-verify/mobile-390x844-relay-wiki-image.png`
3. **部署脚本预演**：
   - `./deploy/relay/deploy-relay.sh --mode docker --domain relay.example.com --dry-run` 正常通过，无硬编码地址或凭据，未执行线上部署。
