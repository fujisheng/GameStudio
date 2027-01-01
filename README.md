<div align="center">

<img src="apps/desktop-electron/assets/icon.png" alt="GameStudio Logo" width="88" height="88" />

# GameStudio

### 像制作人一样思考，把繁杂留给 AI 工作室

**AI Agent 原生游戏开发协同工作台** · 专为**降低心智负担**而设计  
用一次自然语言指令调度多角色 AI 并行推进，在隔离分支、确定性门禁与全端自动热更的守护下，安静把想法变成可玩的游戏。

<p>
  <img alt="Version" src="https://img.shields.io/badge/Version-v0.9.6-111827?style=flat-square" />
  <img alt="Platforms" src="https://img.shields.io/badge/Platforms-macOS%20%7C%20Windows%20%7C%20Android%20%7C%20Web-2563EB?style=flat-square" />
  <img alt="Runtime" src="https://img.shields.io/badge/Multi--CLI-ACP%20%2B%20MCP-059669?style=flat-square" />
  <img alt="Release" src="https://img.shields.io/badge/Release-Auto%20Build%20%26%20Hot--Update-7C3AED?style=flat-square" />
</p>

<p>
  <a href="#为什么是-gamestudio">核心价值</a> ·
  <a href="#产品界面一览">产品一览</a> ·
  <a href="#多端支持与自动化发包热更">多端与热更</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#技术架构与开发指南">技术架构</a>
</p>

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/art/readme/hero-workbench-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/art/readme/hero-workbench-light.png" />
  <img src="docs/art/readme/hero-workbench-dark.png" alt="GameStudio 7 域 3+1 协同工作台" width="960" />
</picture>

<sub>自动适配深色 / 浅色主题 · v8.0 / R7 7 域 3+1 全出血协同工作台（`52/180px` 可拖域导航轨 · `260px` 禁折叠上下文主列表 · 纯净主画布 · 方案 A 按需辅助面板）</sub>

</div>

---

## 为什么是 GameStudio？

做游戏最消耗精力的，往往不是创意本身，而是**同时在十几个终端、文档、分支与安装包之间反复切换的心智负担**。  
GameStudio 把这些隐形成本全部收口到后台自动运转：

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>🎯 只管当制作人，不再盯十个终端</h3>
      <p>你只需用日常语言说出想法或交付目标。<strong>Superintend 总控</strong>负责拆解任务，并调度策划、程序、美术/UI、QA 等角色并行推进；过程安静在后台运行，只在真正需要方向拍板或成果验收时提醒你。</p>
    </td>
    <td width="50%" valign="top">
      <h3>🛡️ 隔离分支 + 门禁护航，放心交给 AI</h3>
      <p>独立代码工单运行在隔离 <strong>Git Worktree</strong> 中，修改互不踩踏；合入前自动运行迁移、类型检查与自动化测试门禁（L0 → L1 → L2 三级合入漏斗），出现异常可随时一键回滚。</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>🧠 三账本长期记忆，换模型也不失忆</h3>
      <p>内置不可压缩硬约束（<code>CONSTRAINTS</code>）、项目活地图（<code>REPO_MAP</code>）与现状摘要（<code>STATE_DIGEST</code>），搭配自动去重的项目 Wiki。跨天、换 CLI 或额度切换接力时，AI 依然记得所有约定。</p>
    </td>
    <td width="50%" valign="top">
      <h3>🚀 跨端自动出包，改完即热更</h3>
      <p>代码打 Tag 即可在 GitHub Actions 自动产出 <strong>macOS（Apple Silicon / Intel）</strong>、<strong>Windows（x64）</strong>、<strong>Android（Universal + 分架构）</strong> 与 <strong>Web OTA</strong>；所有包经 Ed25519 + SHA-256 双重验签，制作人端一键热更，彻底告别手动搬包重装。</p>
    </td>
  </tr>
</table>

---

## 一条安静而确定的研发闭环

```mermaid
flowchart LR
    A["1. 制作人提出想法<br/>只说目标与约束"] --> B["2. 多角色后台并行<br/>策划 · 程序 · 美术 · QA<br/>隔离 Worktree 互不干扰"]
    B --> C["3. 确定性门禁把关<br/>单测 · 类型 · 实机盲审<br/>自动三方合入主干"]
    C --> D["4. 自动发包与热更<br/>macOS · Windows · Android<br/>Ed25519 验签一键同步"]
```

- **多成员组织协作体系与模型池演化（Migrations `001`–`048`）**：在多用户归属与成员模板（`039`–`043`）基础上持续演进至 `048` 迁移（新增 `046` 模型池与标签调度、`047` 工作项生命周期阶段、`048` 用户职位头衔 `roleTitle`）；涵盖 Work Items 四视图看板与甘特图、Inbox Zero 收件箱、Bot 档案与记忆新鲜度守卫、独立 `BotTurnPool` 运行时、`OrgGraphService` 限额、`MemberReadContextGateway`、`OrgAutomationService`、外部渠道适配与 `gs org` CLI。
- **Super Agent Harness v2（低心智负担与目标一致闭环）**：自动识别 L1/L2/L3 意图车道，支持 `Shift+Tab` 在「自动 | 探索」间无缝切换；复杂任务经 C2 只读 `Explorer` 共创活方案并附带 `Sprint Contract` 验收边界，结合 0-Token 受保护路径门禁、分级异构盲审、双层品味档案（Taste Profile）与单跳项目钩子持续防跑偏。
- **八类任务报告分型与内联划词批注/引用**：针对功能架构、缺陷修复、界面交互、美术视听、玩法策划、调研评估、QA 验收与发布运维提供专属版式渲染；支持在任务报告、Wiki 文档与会话流中进行卡片右键引用或划词内联批注锚定，并一键忠实编译直达总控拆单执行。
- **任务前置依赖调度与快照锁集屏障**：支持多工单前置依赖（`dependsOn`）编排、快照锁集屏障阻塞校验与异常决策卡审批放行，防止未就绪前置任务串联导致的主干污染。
- **极简输入与统一返回导航**：收口精简 `Composer` 附件与模式控制区、优化会话流与产物列表展开体验，并引入 `BackOverlayRegistry` 统一管理全端返回栈与面包屑导航。
- **Electron 45.8.2 桌面主壳（原生直渲与 Minisign 热更）**：现行桌面主壳位于 `apps/desktop-electron/`，内置原生直渲浏览器视图、不受后台节流限制的 AI 后台 Space、N-API Unity 零拷贝预览表面（macOS IOSurface / Windows DXGI）以及兼容 Ed25519 验签的纯 Node Minisign 自动更新器（旧版 Tauri 2.4 遗壳 `apps/desktop/` 计划于 Wave 2 正式退役）。
- **能力 / 档位 / 活动模型调度与容灾热切换**：支持自发现本地订阅制 CLI（如 `opencode acp`、`agy acp`），设置中心按能力 / 档位 / 活动维度（含 Phase 4 生图能力 Provider 与视觉附件路由，已移除旧版「岗位」措辞）及 CLI / 模型 / 推理档位（`model_effort`）分层配置并自动保存；单模型额度受限时按冷却池自动切换同等级备选模型，并支持运行中无缝切换总控模型与任务目标保真（Mandate Fidelity）原文透传。
- **全链路零回退性能优化**：涵盖 SQLite WAL/索引调优与队列语句缓存（Migration 032）、RBAC/WS 广播鉴权剪枝、非阻塞异步门禁与 Worktree 准备钩子、流存储 SQL LIMIT 下推与 ACP 游标流解析、知识库/任务报告 Diff 缓存与 N+1 消除，以及前端 WS 感知轮询退避、局部 1s 耗时时钟、O(N) 批注索引与 Vite 18-chunk 按需分包（首包主入口缩减约 40%）。
- **Unity 静默后台实时预览与高分设备遮罩**：默认自动拉起 Unity Play 预览并支持后台静默托管 Editor（`-batchmode` + 模式 3 隐身），支持打包模式切换、原生零拷贝表面宿主（macOS IOSurface / Windows DXGI）与硬件 H.264 串流（WebCodecs/MSE + Relay GSRB v2），以及高分辨率分组设备预设与刘海/安全区叠加层。
- **v8.0 / R7 7 域 `3+1` 空间架构、34 套主题与 36 款统一头像**：采用全出血 `3+1` 空间架构（`52/180px` 可拖域导航轨 + `260px` 禁折叠主列表 + `h-[48px]` 主画布 + 方案 A 辅助面板）、`lucide-react` 图标与 Style Unification v4 语法，内置 **34 套 Multica OKLCH 主题**、**38 款开源自宿主 `@fontsource*` 字体 + 系统字体目录**、**36 款风格 A 职业正圆头像**（人机通用）、**3 组 12 分类设置中心**与**统一 9 插件服务端持久化**（SQLite `studio_plugins`）。
- **方案 A 按需辅助面板（Col 4）与 `36px` 纯独立工具轨**：冷启动默认关闭、收起态仅留单 `[◫]` 切换钮，展开态附着 `36px` 纯 A 类独立工具轨（内置浏览器 / 游戏预览 / 连接器），完整保留 20 类内置 Pane 注册与 `C1–C8` 超链接契约。
- **内置浏览器插件（`gs.browser`）**：独立完整 Chromium 运行时（Electron 原生直渲 / Chrome for Testing 双模），极简 `36px` 单行工具栏 + Portal 溢出菜单，支持用户空间延迟挂载 CDP（防反自动化拦截）、智能标签与递归 OAuth 弹窗、HTTP Basic/Digest/Proxy 认证弹窗、Electron 主进程加密密码库（`safeStorage` + AES-256-GCM + Touch ID 查看保护 + 用户空间隔离 Preload 保存/填充）、Chrome/Edge/Arc 同内核本地数据导入（含 CSV/HTML 兜底）、AI 空间共享登录态开关、`storageState` 导入导出、隔离的 AI 后台 Space / 只读监看 / 人工接管（handoff），并通过零 MCP 税的 `gs-browser` CLI（`gs-browser run` / `gs-browser skill` + `/agent/browser/rpc`）仅向 `worker`/`integrator` 提供受控脚本化自动化（严禁注入总控与无 Shell 的 `explorer` 角色）。
- **移动端 Capacitor 架构适配与原生修复**：适配移动端平台字体目录、焦点与弹层交互、桌面专属能力与 `gs.browser` 门控，启用 Android 15 edge-to-edge 并接入 iOS `LanDiscoveryPlugin`，同时将 OTA 最低原生壳 / 服务端 API 版本门禁动态对齐发版版本（Migrations 036/037）。
- **内置游戏研发能力包（Capability Packs v2）**：开箱附带 GDD 规格、数值/经济/抽卡/心流仿真、2D 切图、3D glTF/Blender、Unity Bridge 与 L0–L4 独立盲审工具链。
- **工作区一键接入与多语种输出**：新建或接入项目支持本地目录浏览与三层产物隔离（`.gamestudio/` 中间态 + 正式目录固化），全局可配置 Worker 输出语言。
- **自有可控，零第三方穿透**：局域网通过 UDP / mDNS 自动发现配对；离开办公室时通过轻量自建中转 `@gamestudio/relay`（出站 WSS 隧道 + 双层鉴权）用手机安全直连本地工作室。

---

## 产品界面一览

<table>
  <tr>
    <td width="50%" align="center" valign="top">
      <img src="docs/art/readme/hero-workbench-light.png" alt="浅色主题三栏工作台" />
      <br />
      <strong>浅色暖调工作台（Multica Light）</strong>
      <br />
      <sub>34 套 Multica OKLCH 主题 + 38 款开源自宿主字体与系统字体目录，长时间创作舒适不刺眼</sub>
    </td>
    <td width="50%" align="center" valign="top">
      <img src="docs/art/readme/settings-updates-dark.png" alt="多端协同与 GitHub 热更新设置中心" />
      <br />
      <strong>多端与远程 · 一键同步 GitHub 热更</strong>
      <br />
      <sub>全部设置统一收口至 3 组 12 分类设置中心（偏好 / AI 与团队 / 扩展与系统）与统一 9 插件服务端持久化，支持局域网 / 自有镜像 / GitHub 多源协同与历史回滚</sub>
    </td>
  </tr>
</table>

<div align="center">
  <img src="docs/art/readme/mobile-workbench-dark.png" alt="Android 手机端原生壳界面" width="320" />
  <br />
  <strong>移动端原生 App 体验（Android / iOS Capacitor Shell）</strong>
  <br />
  <sub>`390×844` 全视口 App 化交互 · 5-Tab 底栏（收件箱 / 会话 / 任务 / 预览 / 更多）· 局域网 6 位核对码自动配对 · 外网自动切自有 Relay · L1 Web OTA 2 秒热切（含 10 秒看门狗防砖回滚）</sub>
</div>

---

## 多端支持与自动化发包热更

### 1. 支持平台与架构矩阵

每次推送 `v*.*.*` 版本 Tag（或在 GitHub Actions 手动运行 `workflow_dispatch`）时，`.github/workflows/release.yml` 自动并行构建、签名并发布以下产物至 **GitHub Releases**：

| 平台 | 架构 / 变体 | 自动化产出物 | 热更新通道 |
| :--- | :--- | :--- | :--- |
| **macOS** | Apple Silicon (`arm64` / `aarch64`) | `GameStudio_<ver>_aarch64.dmg`<br/>`GameStudio_<ver>_aarch64.app.tar.gz` + `.sig` | Electron Minisign Updater（`darwin-aarch64` · Ed25519 验签，重启不断开后台服务） |
| **macOS** | Intel (`x64` / `x86_64`) | `GameStudio_<ver>_x64.dmg`<br/>`GameStudio_<ver>_x64.app.tar.gz` + `.sig` | Electron Minisign Updater（`darwin-x86_64` · Ed25519 验签，重启不断开后台服务） |
| **Windows** | 64 位 (`x64` / `x86_64`) | `GameStudio_<ver>_x64-setup.exe` + `.sig` | Electron Minisign Updater（`windows-x86_64` · NSIS 安装器 + Ed25519 验签） |
| **Android** | Universal（全架构直装）+ 分 ABI (`arm64-v8a` / `armeabi-v7a` / `x86_64`) + `play` 商店版 | `GameStudio-android-v<ver>-b<code>.apk`<br/>`GameStudio-android-v<ver>-b<code>-<abi>.apk`<br/>`GameStudio-android-play-v<ver>-b<code>.apk` | **L1 Web OTA**（2 秒静默热切 + 10 秒看门狗回滚）<br/>**L2 原生壳**（`FileProvider` 应用内校验 SHA-256 一键覆盖升级） |
| **Web OTA** | 跨端前端资源包 | `gamestudio-web-<ver>-<buildId>.zip` | 同构签名清单 `mobile-manifest.json` + `latest.json` + `SHA256SUMS.txt` |

### 2. 如何触发自动发包

- **全端正式发包（macOS + Windows + Android + Web OTA）**：
  ```bash
  # 1. 一键递增并校验全仓库跨端版本号（根包 / Server / Web / Desktop / Android / iOS）
  node scripts/sync-versions.mjs --bump patch
  git add -A && git commit -m "chore(release): bump to v0.5.0"

  # 2. 推送版本 Tag，自动触发多平台打包与 GitHub Release 发布
  git tag -a v0.5.0 -m "GameStudio v0.5.0"
  git push origin main && git push origin v0.5.0
  ```
- **纯前端极速热更（`web-only` 快车道，仅 Linux Runner 约 2 分钟，零 macOS 配额消耗）**：
  - 推送 `ota-*` Tag（如 `git tag ota-0.5.0-1 && git push origin ota-0.5.0-1`），或在 GitHub Actions 手动运行 `Release GameStudio` 选择 `release_mode = web-only`。
  - 流水线自动继承上一版 Release 的 `androidApk` 元数据并签发新版 `mobile-manifest.json`。
- **主干 CI 质量守卫（`.github/workflows/ci.yml`）**：每次推送 `main` 或发起 PR 自动运行迁移唯一性校验、版本号一致性校验、全仓构建、TypeScript 类型检查与全量自动化测试。
- **局域网手工发包（完全保留兼容）**：日常开发仍可随时运行 `npm run release:web`（5 秒 Web OTA 热更）或 `npm run release:lan -- --full`（本地全量出包至局域网槽位）。

### 3. 制作人端如何获取 GitHub 热更

GameStudio 支持**公开仓库直连**与**控制面服务端安全同步（兼容私有派生仓库）**两种模式，全程强制校验 **Ed25519 签名 + 全文件 SHA-256**：

1. **公开仓库直连模式（当前默认 `fujisheng/GameStudio`）**：
   - 本仓库现已设为公开，桌面端（Electron 纯 Node Minisign Updater）与手机端在 **「设置 → 扩展与系统 → 更新与维护」** 中保持 `fujisheng/GameStudio`，即可直接通过 HTTPS 匿名拉取 `releases/latest/download/{latest.json,mobile-manifest.json}` 并完成 Ed25519 验签升级。
2. **控制面服务端同步模式（局域网加速 / 私有派生仓库适用）**：
   - **界面一键同步**：打开工作台 **「设置 → 扩展与系统 → 更新与维护」**，点击 **「从 GitHub 同步」**；
   - **或命令行同步**：
     ```bash
     TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio \
     STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData \
     npm run release:sync-github -- --repo fujisheng/GameStudio --channel stable
     ```
   - 控制面服务端会按 `STUDIO_GITHUB_TOKEN` / `GITHUB_TOKEN` / `gh auth token`（公开仓库无需 Token 亦可拉取）向 GitHub API 同步 Release 资产（重定向至 CDN 时自动剥离 `Authorization` 头，绝不向客户端下发任何 GitHub Token），验签通过后原子写入本机热更槽位；桌面端与手机端立即通过 `/api/updates/*` 感知并拉取新版本。

### 4. 安全凭据与已知限制说明

- **零明文凭据**：全部签名密钥均托管在 GitHub Actions Repository Secrets（`UPDATE_MANIFEST_ED25519_PRIVATE_KEY`、`TAURI_SIGNING_PRIVATE_KEY`［历史保留密钥名，现由 Electron 纯 Node Minisign Ed25519 签名器 `sign-minisign.mjs` 复用］、`ANDROID_KEYSTORE_BASE64`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD`），与本地外置盘受控签名目录保持同一指纹，保证 Android 终身免卸载覆盖升级。
- **平台限制透明说明**：
  1. **公开仓库与私有派生仓库**：主仓 `fujisheng/GameStudio` 已为公开仓库，客户端可直接通过 HTTPS 匿名拉取更新清单与产物；若团队基于私有 Fork 部署，可由本机控制面服务端通过 `gh auth` / `STUDIO_GITHUB_TOKEN` 验签同步后分发。
  2. **macOS 公证（Notarization）**：如未配置付费 Apple Developer ID Secrets（`APPLE_SIGNING_IDENTITY` / `APPLE_ID` / `APPLE_PASSWORD` / `APPLE_TEAM_ID`），CI 产物采用 Ad-hoc + Minisign 签名；首次手动打开 `.dmg` 可能触发系统 Gatekeeper 确认，安装至 `~/Applications/GameStudio.app` 后即可正常享受 Minisign 验签原地热更新。
  3. **Windows ARM64**：GitHub 公开仓库免费托管 Runner 目前主要提供 `windows-latest`（`x64`），因此 Windows 自动化构建默认产出 `x64` 安装包（Windows 11 ARM64 可通过 Prism 原生兼容运行；若后续接入 ARM64 Runner，`assemble-github-release.mjs` 已预留 `windows-aarch64` 清单槽位）。
  4. **iOS 原生壳**：受 Apple 签名体系限制，iOS 端支持应用内 **L1 Web OTA** 界面热更，原生壳升级需走 TestFlight 或 Xcode 重签。

---

## 快速开始

### 基础环境
- **Node.js** `>= 22` + `npm`（仓库根使用 npm Workspaces）
- 原生打包按需安装：Xcode Command Line Tools（macOS 原生插件） / MSVC + NSIS（Windows 打包）、JDK 21 + Android SDK（Android 端）

### 安装、构建与启动

```bash
# 1. 安装依赖并全仓构建
npm ci
npm run build

# 2. 启动控制面服务端（内置 Web 工作台）
STUDIO_DATA_DIR=./data \
STUDIO_HOST=127.0.0.1 \
STUDIO_PORT=3900 \
STUDIO_ADMIN_USERNAME=admin \
STUDIO_ADMIN_PASSWORD=<请替换为强口令> \
node apps/server/dist/index.js
```

浏览器打开 `http://127.0.0.1:3900` 即可进入 GameStudio；前端开发热重载可额外运行 `npm run dev -w @gamestudio/web`。

---

## 技术架构与开发指南

```text
+-----------------------------------------------------------------------+
|                       多端客户端 (apps/web/dist)                       |
|   Web 工作台   |  Electron 45.8 (macOS / Windows) |  Capacitor Android |
+-----------------------------------------------------------------------+
                 |  HTTP REST + WebSocket (/ws/client)
                 v  (外网可选经 @gamestudio/relay 出站 WSS 隧道)
+-----------------------------------------------------------------------+
|                    控制面服务端 (@gamestudio/server)                    |
|  Fastify 5 + better-sqlite3 (Migrations 001..048)                     |
|  - SchedulingOrchestrator / EffectsQueue / Worktree & MergeQueue      |
|  - ProjectKnowledgeService / ProjectLedgerService / TaskReportService |
|  - UpdateDistributionService & GitHub Release Sync (/api/updates/*)   |
+-----------------------------------------------------------------------+
          |  ACP (NDJSON-RPC) + MCP              |  WS Bridge
          v                                      v
+----------------------------------+   +--------------------------------+
|     本地订阅制 AI CLI 运行时      |   |   分布式 Runner (@gamestudio/  |
|   opencode acp / agy acp / ...   |   |   runner) & studio-mcp CLI     |
+----------------------------------+   +--------------------------------+
```

<details>
<summary><strong>展开查看：技术栈、目录结构、常用命令与环境变量参考</strong></summary>

### 技术栈

| 层级 | 核心技术 |
| :--- | :--- |
| **共享协议与 MCP** | TypeScript 5.7、`zod` 3.24 |
| **控制面服务端** | Node.js `>=22`、Fastify 5.2.2、`better-sqlite3` 11.9.1、`ws` 8.18、`sharp` 0.33 |
| **Web 工作台** | React 19、Vite 7.3.8、Tailwind CSS 4、`react-markdown`、`lucide-react`、38 个 `@fontsource*` 字体包 |
| **桌面端与移动端** | **Electron 45.8.2**（macOS / Windows 主壳；旧 Tauri 2.4 遗壳待 Wave 2 退役）、Capacitor 7.2.0（Android / iOS） |
| **测试与工程化** | npm Workspaces、Vitest 3.x、Chromium CDP 零 Mock 实机校验、GitHub Actions |

### 仓库目录结构

```text
GameStudio/
├── packages/
│   ├── protocol/               # 共享领域模型、状态机、更新清单 Schema 与总控边界审计
│   ├── studio-mcp/             # Stdio MCP 服务与 studio-cli 桥接
│   └── browser-cli/            # 内置浏览器本地 CLI（gs-browser，零 MCP 上下文税）
├── apps/
│   ├── server/                 # Fastify 控制面、SQLite 迁移 (001..048)、ACP 调度、插件宿主与热更分发服务
│   ├── web/                    # React 19 v8.0 / R7 7 域 3+1 前端工作台
│   ├── desktop-electron/       # Electron 45.8.2 桌面主壳、N-API Unity 表面、内置浏览器与 Minisign 更新器
│   ├── desktop/                # 旧版 Tauri 2.4 遗壳（计划于 Wave 2 正式退役）
│   ├── mobile/                 # Capacitor 7 移动端（Android / iOS）
│   ├── runner/                 # 远程/本地 Runner Agent
│   └── relay/                  # 轻量自建外网 WSS 中转服务
├── native/                     # 跨平台 Unity 原生桥接源码（unity-bridge）
├── plugins/                    # 声明式内置插件清单（gs.browser）
├── scripts/
│   ├── assemble-github-release.mjs  # GitHub Actions 多平台清单组装与 Ed25519 自验签
│   ├── sync-github-release.mjs      # 从 GitHub Releases 验签同步至本机热更槽位
│   ├── release-lan.mjs              # 局域网快车道 Web OTA 与全量发包脚本
│   ├── sync-versions.mjs            # 跨端单源版本号同步与校验
│   ├── check-migrations.mjs         # SQLite 迁移前缀唯一性校验
│   ├── verify-web-real.mjs          # 零 Mock 真实服务端 + 无头 Chromium 实机验收
│   └── capabilities/                # gs-cap 能力包 v2 CLI
├── .github/workflows/
│   ├── ci.yml                  # 主干/PR 门禁与全量测试
│   └── release.yml             # macOS + Windows + Android + Web OTA 自动出包与发布
├── deploy/relay/               # Relay Docker / Caddy / systemd 参数化部署模板
├── docs/                       # 三账本记忆、策划、架构、UI 规范与质量基线
└── AGENTS.md                   # AI Agent 协作与岗位交付规范
```

### 常用研发与验证命令

| 命令 | 说明 |
| :--- | :--- |
| `npm run build` | 编译 `packages/*`、`apps/server`（含 SQLite 迁移复制）与 `apps/web` |
| `npm run typecheck` | 全仓 TypeScript 类型检查（`tsc -b` + `@gamestudio/web`） |
| `npm test` | 运行 Vitest 全量自动化测试（基线 386 个测试文件 / 2,257 个用例，随架构治理波次动态变化） |
| `node scripts/check-migrations.mjs` | 校验所有 SQLite 迁移文件前缀唯一性（`001..048`，共 48 个） |
| `node scripts/sync-versions.mjs --check` | 校验全仓与桌面/移动原生工程版本号一致性 |
| `npm run verify:ui-static` | 执行 8 项 UI 静态规则门禁扫描（须 `0 hits`） |
| `npm run verify:ui-selftest` | 运行视觉门禁自测（`--self-test --port 3992`） |
| `npm run verify:ui-real` | 启动零 Mock 真实服务端并使用本机无头 Chromium 执行实机 UI 与几何验收 |
| `npm run desktop:electron:build` | 编译 Electron 主进程/Preload 与 `gs_unity_surface.node` 原生插件 |
| `npm run desktop:electron:package:mac` / `desktop:electron:package:win` | 打包 macOS / Windows Electron 桌面安装产物 |
| `npm run release:sync-github` | 从 GitHub Releases 验签拉取最新版本至本机热更槽位 |
| `npm run release:web` / `release:lan -- --full` | 本地局域网 Web OTA 快车道 / 全量发包 |
| `npm run server:install-agent` / `server:status` / `server:restart` | macOS `launchd` 后台守护管理 |

### 核心环境变量

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `STUDIO_HOST` / `STUDIO_PORT` | `0.0.0.0` / `3900` | 控制面 HTTP/WS 监听地址与端口 |
| `STUDIO_DATA_DIR` | `~/.gamestudio` | SQLite 数据库、附件、签名与热更槽位目录 |
| `STUDIO_ADMIN_USERNAME` / `STUDIO_ADMIN_PASSWORD` | `admin` / `gamestudio` | 初始管理员凭据（生产环境务必覆盖） |
| `STUDIO_TOKEN_SECRET` | 随机 32 字节 hex | 会话与任务令牌签名密钥 |
| `STUDIO_GITHUB_UPDATE_REPO` | `fujisheng/GameStudio` | 控制面默认同步热更的 GitHub 仓库 |
| `STUDIO_GITHUB_TOKEN` | 自动回退本机 `gh auth token` | 拉取私有派生仓库或提升 GitHub API 配额的服务端鉴权令牌（公开仓库无需配置，绝不暴露给客户端） |
| `RELAY_SHARED_SECRET` / `RELAY_REQUIRE_TLS` | 必填 / `false` | 自建外网中转服务端握手密钥与强制 TLS 开关 |

</details>

---

## 文档索引

- **协作与长期记忆**：[AGENTS.md](AGENTS.md) · [CONSTRAINTS.md](docs/_ledger/CONSTRAINTS.md) · [REPO_MAP.md](docs/_ledger/REPO_MAP.md) · [STATE_DIGEST.md](docs/_ledger/STATE_DIGEST.md)
- **产品与架构**：[产品规划 v2](docs/design/gamestudio-product-plan.md) · [技术架构 v2](docs/tech/gamestudio-architecture-v2.md) · [Super Agent Harness v2 架构](docs/tech/super-agent-harness-v2-architecture.md) · [开发者与发包手册](docs/tech/developer-guide.md) · [ACP 调度架构](docs/tech/scheduling-acp-architecture.md) · [多端同构更新分发架构](docs/tech/update-distribution-architecture.md) · [自建外网 Relay 部署手册](docs/tech/self-hosted-relay-deploy-runbook.md)
- **设计与质量**：[UI 设计规范 v8.0](docs/art/ui-design-system.md) · [图标体系规范](docs/art/icon-system-upgrade-v1.md) · [质量验收基线](docs/qa/verification-baseline.md)
