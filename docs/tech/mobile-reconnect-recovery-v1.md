---
status: canonical
version: 1.0
ticket: tkt-57e7ad76
---

# 手机 APP 断线重连与前后台切换数据恢复技术报告（v1）

## 1. 问题现象与复现路径

制作人实测反馈（`msg-f3aae75a-2`）：
- 手机 APP 打开并成功连接服务后，将 APP 退至后台，随后切回前台触发断线重连；回来后界面内原有的项目、会话消息与业务数据全部消失不显示。

## 2. 全链路排查与根因定位

经对移动端生命周期（Capacitor `@capacitor/app` / WebView）、WebSocket 连接管理（`apps/web/src/lib/ws.ts` + `apps/server/src/realtime/ws-hub.ts`）、鉴权与启动链路（`apps/web/src/lib/store.tsx`）、API 解析层（`apps/web/src/lib/api.ts`）以及页面视图层（`ProjectDispatcherChatView.tsx`、`AppShell.tsx`、`MobileAppHeader.tsx`、`LoginView.tsx`）全链路排查，定位到以下 **5 项相互叠加的真实根因**：

1. **瞬态网络抖动触发破坏性空值覆盖与全量 `Promise.all` 失败吞没（核心主因）**：
   - `store.tsx` 中 `refreshRuntimeAndDispatch()`（10s 定时轮询，在移动端从后台唤醒瞬间会立即补触发）与 `refreshAll()` 对 `getDispatchOverview()` 等 6 个接口使用了 `.catch(() => ({ projects: [], pendingDecisions: [] }))` 兜底，一旦切回前台瞬间网络尚未就绪即**直接把现有 `dispatchOverview`、待拍板列表与讨论/工作流数据覆盖为空数组**。
   - `refreshAll()` 对其余 8 个核心接口（含 `listProjects`、`getInbox`、`listGlobalChats`、`listSkills` 等）使用单一大 `Promise.all` 并发 17 路请求；任意 1 路在移动端 TCP 恢复期失败都会导致整个 `Promise.all` 中止且被调用方 `.catch(() => undefined)` 静默吞掉，`projects` 停留在 `[]`（WebView 后台重建后直接落入「一个游戏，一个主总控对话窗」空白新建页），且首次 WS 建连因 `hasConnectedOnceRef.current === false` 不会补救重试。
2. **缺失移动端前后台生命周期监听、半开僵尸 WebSocket 检测与重连后视图级重拉**：
   - `runtime.ts` 仅监听了 Capacitor `App.backButton`，完全未监听 Capacitor `App.appStateChange`、`resume`、`pause` 及 WebView `visibilitychange`、`pageshow`、`online` 事件。
   - `StudioWsClient`（`ws.ts`）无应用层心跳探测与前台立即重连能力，手机退后台被系统挂起后容易出现半开僵尸 TCP（`readyState === OPEN` 实已断链）或卡在最长 15s 退避等待。
   - `store.tsx` 在 WS 重连成功后仅刷新旧版 `taskVersion`，**从未递增 `dispatchVersionByProject`**，导致 `ProjectDispatcherChatView`（总控对话与看板）、`ProjectKnowledgeBaseView`（Wiki）与 `ExecutionInspectorDrawer` 在重连后不主动重拉最新数据。
   - `StudioWsClient` 实例创建 `useEffect` 错误依赖 `handleWsEvent`，通知开关等变化会导致 WS 被销毁重建却不再调用 `connect()`。
3. **WebView 后台回收重载后 `bootstrap()` 未区分临时断网与 `401` 鉴权失效，且未持久化当前项目上下文**：
   - 移动端退后台后 WebView 被 OS 回收重建时，若唤醒瞬间 `api.me()` 遇到非 `401` 瞬态断网，`bootstrap()` 直接退回未登录态，且 `selectedProjectId` 未持久化导致丢失当前项目位置。
   - 切回前台若发生局域网 IP 变化或 Wi-Fi ↔ 蜂窝网络切换，未重新执行内网直连 / 外网中转择优探测（`resolvePreferredConnection`）。
   - `LoginView` 在移动端自动发现并自动发起配对时误调用 `clearAuthNotice()`，抹掉了服务端 `401` 失效/设备撤销提示。
4. **视图层空态误判与非 JSON 响应隐患**：
   - `ProjectDispatcherChatView.tsx` 在 `loadDispatch` 失败且 `state === null` 时仍落入空白欢迎引导屏（"开始和「XXX」总控对话"），且 `version` 变更时无条件传 `resetWindow: true` 丢弃已加载窗口；`!activeProject` 在同步中或同步失败时直接展示空白新建项目表单。
   - `api.ts` 的 `requestJson()` 对状态码 `200` 但正文非 JSON（如代理/WebView 回落 HTML）静默返回 `null`，可能引发状态破坏。
5. **断线/同步异常状态反馈不足**：
   - 移动端顶部栏在已有项目状态标签时掩盖了 `wsStatus` 断线/重连态，工作区缺少非侵入式重连状态提示与一键重试入口。

## 3. 修复方案与关键改动

- **前后台生命周期与僵尸 WS 探测重建**：
  - `apps/web/src/lib/runtime.ts`：新增 `subscribeAppLifecycle()` 统一接入 Capacitor `appStateChange`/`resume`/`pause` 与 WebView `visibilitychange`/`pageshow`/`online`，并对同一次前台恢复的并发事件做去重防抖。
  - `apps/server/src/realtime/ws-hub.ts` & `apps/web/src/lib/ws.ts`：在 `/ws/client` 增加轻量应用层 `ping`/`pong` 应答；`StudioWsClient` 新增 `reconnectNow({ verifyOpenSocket, pongTimeoutMs })`，切回前台/恢复联网时立即取消退避并探测半开僵尸连接，超时即强制重建。
- **状态零清空保护、轻量快照恢复与全视图同步**：
  - `apps/web/src/lib/workspace-snapshot.ts`：按 `serverUrl` 隔离持久化当前 `selectedProjectId`、工作台轻量快照（项目列表、总控概览、用户身份）与最近 3 个项目的对话尾页缓存，并在 `logout` / `401` / `4401` 时彻底清除。
  - `apps/web/src/lib/store.tsx`：
    - 将 `refreshAll`、`refreshRuntimeAndDispatch` 等全部改为 `Promise.allSettled` 隔离更新，**严格仅在单接口成功且结构合法时写入状态，失败绝不以空数组覆盖旧数据**；对并发 `refreshAll` 做 in-flight 合并与自动退避重试；区分 `401`（经 `api.me()` 二次确认后清理缓存并给清晰提示）与临时断网。
    - 切回前台 / `online` / WS 重连时统一执行 `recoverConnectionAndSync()`（必要时自动重新择优内网直连/外网中转通道 + 立即重连 WS + `refreshAll()` + `bumpActiveProjectViews()` 同步刷新对话/看板/Wiki/抽屉）。
    - `bootstrap()` 在非 `401` 瞬态断网时先重探通道复试一次，仍不可达则用同源缓存快照保底展示并后台自动重连。
    - 用 `handleWsEventRef` 固定 `StudioWsClient` 单例生命周期。
  - `apps/web/src/lib/api.ts`：`requestJson()` 拦截非 JSON 的 `200` 响应并抛出 `ApiError(502, "INVALID_JSON_RESPONSE")`。
- **视图恢复与清晰反馈**：
  - `apps/web/src/components/ProjectDispatcherChatView.tsx`：挂载时先用同源缓存无闪烁渲染，首次服务端权威拉取以 `resetWindow: true` 完整对齐，后续重连增量合并；区分加载中/同步失败态与真实空项目/空对话，提供 `projects-sync-error-state`、`dispatch-load-error-state` 与重试按钮。
  - `apps/web/src/components/AppShell.tsx`、`MobileAppHeader.tsx`、`mobile-navigation.ts`、`LoginView.tsx`：仅在断线/重连/同步异常时渲染轻提示条 `connection-sync-banner`（在线健康时零 DOM 渲染，不破坏桌面三栏与移动端新设计），移动端标题副文案如实反映断线/重连态，且自动配对不抹除 `authNotice`。

## 4. 自动化回归与门禁验证

- 新增 TDD 回归套件 `apps/web/tests/mobile-reconnect-recovery.test.tsx`（10 项用例，先红后绿）：覆盖部分接口失败不清空状态、WS 重连自动补拉对话、Capacitor `appStateChange` 前台恢复、WebView 重载容灾与缓存恢复、`selectedProjectId` 持久化、僵尸 WS `ping`/`pong` 超时重建、`401` 失效清理与 HTML 非 JSON 响应防护。
- 全量基线：`TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run build && npm run typecheck && node scripts/check-migrations.mjs && npm test` 全绿通过。
