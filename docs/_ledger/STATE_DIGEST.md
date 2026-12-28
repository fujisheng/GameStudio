# GameStudio · 现行系统状态摘要 (STATE_DIGEST)

- **引擎类型**: web | **会话状态**: arch-wave3 | **任务进度**: 98/98 | **基线提交**: `7f07f32`（架构治理 Wave 3 6 路合入 + 对齐提交 `66fbff6` · 基于 `97c757b` Wave 2 / v0.8.1 b38）
- **当前主线目标**: 架构治理 **Wave 3（6 路并行）已全量零冲突 `--no-ff` 合入本地 `main`**（基线 `97c757b` → 合入提交 `7f07f32` + 跨轨接线对齐提交 `66fbff6`，未推送、`origin/main` 维持 `b21aa04`、版本维持 `0.8.1` / b38 / `minNativeVersion=0.5.0`、`:3900` PID `6819` 未重启）：总计 **49 个唯一迁移（`001..049`）**；Vitest 基线 **`405` 个测试文件 / `2,348` 个用例**（全量 100% 通过）；Web 主入口 **`index-BgZ_ZrDU.js` `301,425 B`**（较基线 `1,423,206 B` 累计下降 **`-1,121,781 B` / `-78.8%`**，较 Wave 2 `301,261 B` 仅 `+164 B`，`QA_GALLERY_REFS=0`、`DIST_WEBP_COUNT=36`）；8/8 门禁与 `verify:desktop-server` 全绿；桌面主壳为 **`apps/desktop-electron/`（Electron `45.8.2`）**，已随 `stage-desktop-server.mjs` 离线携带独立 UPM 包 `packages/unity-live-preview-upm/`。
- **最新进展（架构治理 Wave 3 · 6 路全量合入）**:
  - **W3-4（`eae538b` → `e2e41eb`）**：插件宿主缩权解环（切断 `http/middleware`、`WsHub`、`SchedulingMcpGateway` 反向依赖），新增 `GamePreviewProvider`、`unloadPlugin()` 热卸载与 `410 PLUGIN_UNLOADED` 路由闸门、项目级插件配置 API、SemVer 感知清单同步，以及共享 Bot 按 `(project_id, member_id)` 暂停隔离（保留 142 org 路由与 W1-4 `/sandbox` 安全守卫）。
  - **W3-5（`02475ad` → `269c45c`）**：抽离独立本地 UPM 包 **`packages/unity-live-preview-upm/`**（`com.gamestudio.live-preview` `0.8.1`，14 `.cs` + 4 `.asmdef` + 确定性 `.meta` GUIDs，原生 `versionDefines` 消除 `#define GAMESTUDIO_DISABLE_UGUI`、SRP/URP/HDRP 与 InputSystem 恢复、`Editor-only` 原生插件隔离），`bridge-generator.ts` `5,507 → 446` LOC，迁移异步 `execFile`，新增 `UnityGamePreviewProvider`。
  - **W3-3（`0f98aa8` → `58157f9`）**：协议层新增 `message-entities.ts`（代码感知 Markdown 偏移扫描与 `StructuredMentionSchema`），服务端打通 `org_mentions` 结构化写入与零 N+1 批量水合读路径，前端统一光标感知 `@` 提及引擎并接入群聊/线程/卡片/方案批注。
  - **W3-6（`f49015c` → `caec16a`）**：`api.ts` 收敛 11 项顶层 DTO 与 5 处内联 `@gamestudio/protocol` 导入，接通短期 `/sandbox` 预览令牌获取与优雅回退，新增 6 条 `/api/projects/:id/blueprint/chat*` 接口并解耦 `GameCreatorStudioView.tsx`（0 `/api/discussions/` 引用）。
  - **W3-2（`6a343fe` → `f740459`）**：服务端泛化 `reopenTicketWithHumanInput()` 解锁 `failed/blocked/stopped/merged/merge_blocked` 无损唤醒续聊（拒绝 `archived/merging/ready_to_merge`）与 `sendMode` 能力矩阵；前端新增共享 `useWorkerLiveSession` 控制器统一 `WORKER_CHAT_SEND_INTERRUPT = true` 并收敛 `WorkerLiveChatPanel` 45 个扁平 props。
  - **W3-1（`1efc52f` → `7f07f32`）**：统一 `CommScope` 数据层（`api-v3/threads.ts`、`use-scoped-comm-data.ts` 作用域缓存与请求去重）与共享会话树 ViewModel（`use-comm-tree-view-model.ts`），5 处重复通信外壳/面板净减 `1,293` LOC（`-33.6%`）。
  - **跨轨接线对齐（`66fbff6`）**：① `UnityGamePreviewProvider` 实现 `GamePreviewProvider` 契约并移除 `plugins/index.ts` 过渡适配器，`plugins.routes.ts` 优先委托 `ctx.pluginHost.getGamePreviewProvider()`（100% 保留 W1-4 安全守卫）；② `scripts/stage-desktop-server.mjs` 将 `packages/unity-live-preview-upm` 纳入 staging 离线打包（`unityUpmPackageStaged: true`）；③ `sendMode` 贯通 `@gamestudio/protocol`（`WorkerSendModeSchema`）→ `worker-runner.ts` / `harness-workers.ts` / `dispatcher-service.ts` → `api.ts` / `use-worker-live-session.ts`（含 `merge_blocked` 归一化）；④ 补齐 `mobile-sync-fixes.test.tsx` 与 `task-reports-selection-layout.test.tsx` 的 `useOptionalStudio` mock 导出，全仓 405/405 文件（2,348/2,348 用例）转绿。
- **前序进展（架构治理 Wave 2 · 6 路全量合入）**:
  - **W2-1（`6c84b86` → `f0bc4b2`）**：`store.tsx` `7,488 → 544` LOC（`-92.7%`），拆为 `apps/web/src/lib/stores/` 6 独立切片与 `query/invalidation-bus.ts` 统一失效总线，新增声明式 `domains/domain-registry.ts` 接线 8 处外壳/移动端组件，运行时 `VAL-SCC=0`、含类型环 `2 → 1`。
  - **W2-2（`ff1ae42` → `783735d`）**：`StudioSettingsView.tsx` `5,152 → 423` LOC（`-91.8%`）拆为 12 个懒加载设置分包，去重 `RightDockHost`/`MobileHyperlinkSheet`（`use-right-dock-host.ts`）、桌面/移动项目切换器与头像操作 Hook。
  - **W2-3（`a1514a2` → `3f40f38`）**：`scheduling-orchestrator.ts` `13,116 → 1,065` LOC（`-91.9%`）+ 12 模块、`scheduling-mcp-gateway.ts` `4,293 → 360` LOC（`-91.6%`）+ 8 模块；修复 7 处无界内存泄漏、`merge-queue`/`ticket-control`/`worker-stream-store` SQLite 事务原子性、零 `execFileSync` 异步 git、`transcript-buffer` FIFO 封顶、ACP 异步尾随与 stall watchdog。
  - **W2-4（`c7c6d8d` → `ace6ddb`）**：`dispatcher-service.ts` `4,784 → 1,066` LOC + 8 模块、`dispatch.routes.ts` `2,495 → 23` LOC + 7 域（102 路由），迁移 `tasks.routes.ts` 原始 SQL 至 `TaskService`，`GET /decisions` 纯只读 + 显式 `POST /decisions/reconcile`，异步知识库 FS，`ws-hub` `discussionRuns` 有界驱逐。
  - **W2-5（`aa20c34` → `8d1b7b4`）**：`org.routes.ts` `2,743 → 28` LOC 拆为 8 域（完整保留 142 路由与 W1-4 IDOR 守卫），加固 `org-automation`/`org-graph`/`work-item`/`memory-freshness` 事务与 `version` 乐观锁，清除死代码 `updateOrgSettings`/`appendJournalEntry`。
  - **W2-6（`d264c77` → `802ab16`）**：正式退役 `apps/desktop/` 与 `electron-builder.yml`（迁移共享宿主至 `native/surface-host/`、图标至 `apps/desktop-electron/assets/`），加固 macOS/Windows N-API `napi_add_env_cleanup_hook` 与 `GS_ENABLE_TEST_EXPORTS` 宏隔离，拆分 `browser-manager.ts`（`2,953 → 683`）/`browser-importer.ts`（`2,280 → 629`）/`password-vault.ts`（`1,406 → 254`）为 20 模块并修复 `bindPreloadIpc` 监听器泄漏。
  - **合入对齐**：移除 `apps/server/src/app.ts` 与 `memory-freshness-service.ts` 中废弃 `onWorkItemClosed` 空调用/桩；以 `--enable-test-exports` 重编新鲜 `gs_unity_surface.node`（`130,808 B`）；清理遗留无追踪 `apps/desktop/` 构建缓存（1.9 GB，`0` 追踪文件），恢复 `github-release-pipeline.test.ts` 全绿。
- **前序进展（架构治理 Wave 1 · `453a1fa` → `ddcd5c1`）**:
  - **W1-1..W1-6**：33 个孤儿文件清理（净减 `12,517` LOC）、主包 `1,423,206 B → 728,265 B`、协议解环与迁移 `049`、Org 11 处 IDOR/Browser/Unity/WS 安全加固、macOS 内盘存储与由内而外签名、13 份权威文档对齐；合入后修复活跃 WS `app.close()`/`wsHub.close()` 关停死锁（`ddcd5c1`）。
- **前序里程碑（R1–R7）**:
  - **R1**：Inbox Zero（移除 working 分组与空分类头，Col 3 原地完整报告/决策）、Orca 会话树（`40×40px` 大头像 + 右侧展开箭头）、看板移除 `needs_you` 列与已完成折叠条、纯化文档（单筛选 + 全组默认折叠）、极简预览 Col 2。
  - **R2**：左上「全部项目」统一 `WorkspaceScope` 全 7 域原地保持全局态、全站正圆头像、账户菜单 `top-start` 紧贴触发器正上方弹出。
  - **R3**：全局↔单项目 7 域数据强同步、看板/团队 IA 去重（工作流编排唯一归属团队与治理）、创意工作室唯一入口置项目切换器底部。
  - **R4**：Col 4 方案 A 按需辅助面板（冷启动关闭、收起态单 `[◫]` 切换钮、展开态 `36px` 纯 A 类独立工具轨、20 类内置 Pane、`C1–C8` 契约、去方向文案）。
  - **R5**：Col 1 `52/180px` 右缘拖拽（移除折叠钮，冷启动默认值收口 `settings-rail-default-mode`）、Col 2 禁止折叠仅可拖、精简会话顶栏、移除「方案讨论室」。
  - **R6**：顶栏全宽拖拽、全站 `5px` 自动隐藏滚动条、固定高度弹框、**36 款风格 A 统一职业正圆头像**（`apps/web/public/avatars/studio-a/`）、用户 `roleTitle`（`048_user_role_title.sql`）、聊天流 `36×36px` 真实身份与内联 `SupervisorBriefCard`。
  - **R7（`a47e4e1`）**：设置中心重整为 **3 组 12 分类**（偏好 / AI 与团队 / 扩展与系统）、**统一 9 插件服务端持久化**（SQLite `studio_plugins`，移除旧 `#settings-markdown-plugins-section`）、清除 `proMode` 与 6 个死开关，同步 8 项静态与全量 R1–R7 DOM 门禁；Mobile OTA 维持 `minNativeVersion=0.5.0`。

## 近期任务记录
- [Arch Wave 3 Integration · `7f07f32` + `66fbff6`] 全量零冲突 `--no-ff` 合入 6 路 Wave 3 治理分支（`eae538b` / `02475ad` / `0f98aa8` / `f49015c` / `6a343fe` / `1efc52f`），完成 `UnityGamePreviewProvider`→`GamePreviewProvider` 实装挂载、`packages/unity-live-preview-upm` 离线打包 staging、`sendMode` 全链路直通与 2 处 `useOptionalStudio` 单测 mock 补齐；8/8 门禁（`0.8.1`/b38/`0.5.0`、`49/49` 迁移、`typecheck` 0 errors、`index-BgZ_ZrDU.js` `301,425 B`、`QA_GALLERY_REFS=0`、`DIST_WEBP_COUNT=36`、`verify:ui-static` 454 文件 0 hits、`verify-ui-v3-visual --self-test` PASS、Vitest `405/405` 文件 / `2,348/2,348` 用例全绿、`verify:ui-real` 0 console errors / 0 exceptions）与 `verify:desktop-server` 全通过；未推送、`origin/main` 维持 `b21aa04`、未重启 `:3900`（PID `6819`） (done, T1)
- [Arch Wave 2 Integration · `f0bc4b2`] 全量零冲突 `--no-ff` 合入 6 路 Wave 2 治理提交（`d264c77` / `aa20c34` / `c7c6d8d` / `a1514a2` / `ff1ae42` / `6c84b86`），拆解 10 处前后端/桌面巨石文件并正式退役 `apps/desktop/`；对齐移除 `memoryFreshnessService.onWorkItemClosed` 空调用/桩、以 `--enable-test-exports` 重编 `gs_unity_surface.node`（`130,808 B`）并清理遗留 1.9 GB 无追踪 `apps/desktop/` 构建缓存；Web 主入口 **`index-Ca-YLCV7.js` `301,261 B`**（较基线 `-78.8%`、较 Wave 1 `-58.6%`、`GALLERY_CHUNKS=0`、`DIST_WEBP_COUNT=36`），Vitest 基线升至 `396` 文件 / `2,298` 用例全绿；未推送、未改版本、未重启 `:3900` (done, T1)
- [Arch Wave 1 Integration · `453a1fa`] 全量 `--no-ff` 合入 6 路 Wave 1 治理提交（`26ffe91` / `cd1e586` / `d593bbb` / `e5f1529` / `9672d31` / `0a11497`，零冲突，176 文件净减 `6,862` LOC）：迁移升至 `49`（`001..049`，含 `049_perf_indexes_and_scope_prep.sql`，线上库只读预检 0 重复行），主包 `1,423,206 B` → `728,265 B`（`-48.8%`），合入后 `verify:ui-selftest` 捕获并 TDD 修复 W1-4 `app.close()`/`wsHub.close()` 活跃 WS 关停死锁（+1 回归单测），Vitest `391/391` 文件（`2,253/2,253` 用例）与 8 项 UI 静态门禁全绿；未推送、未改版本、未重启 `:3900` (done, T1)
- [R1–R7 UI Consolidation · `a47e4e1`] 完成 Multica UI v2、Style v4、7 域 `3+1`、v8.0 及 R1–R7 试用精修（含 R7 3 组 12 分类设置中心与统一 9 插件 SQLite 持久化）；新增迁移 `046`–`048`（共 48 个唯一迁移 `001..048`），Vitest 基线 `386` 文件 / `2,257` 用例，8 项 UI 静态门禁 `0 hits` (done, T1)
- [Release & Git Operations Engineer] 发布多端正式版 v0.8.1 (b38)：`--no-ff` 合入 `feat/v081-integration`（`392dc0b` → `e03e000`，零冲突），涵盖 G-13 跨项目全文搜索、G-15 纯 Web 二维码配对、G-14 原生本地通知、G-23 设置项目选择器、盲审尾项（`P1-03`/`P1-05`/`P2`）与真机修复（`0477bfc`）；同步全仓版本至 `0.8.1`（b38，Android `versionCode=38`），保持 45 个唯一迁移与 OTA 门禁 `0.5.0` (done, T1)
- [Release & Git Operations Engineer] 发布多端正式版 v0.8.0 (b37)：`--no-ff` 合入 `feat/ui-v3`（`ff0c4f5` → `ba7a08d`，零冲突），含 UI v3 全界面重构、盲审复审修复（0 Hard Fail）、P7-B 224 屏视觉验收（PASS `2278` / FAIL `0`）与 2 个新迁移（`044_user_avatar_tone.sql`、`045_org_thread_group_settings.sql`，共 45 个唯一迁移 `001..045`）；修复 `updater.test.ts` 动态解析 `latest.json` 产物路径校验 Minisign 签名（`934c976`）；同步全仓版本至 `0.8.0`（b37，Android `versionCode=37`），保持 OTA 门禁 `0.5.0` (done, T1)
- [P7-A Finalization Worker] UI v3 P7-A 全量回归、覆盖率门禁与文档升级（分支 `feat/ui-v3-p7-final`，未合并/未推送/未改版本）：`screen-coverage.json` 收口至 `P7/closed`（224 屏全覆盖，`ui-v3-screen-coverage.test.ts` 9/9 通过）；移除死文件 `MobileGlobalHomeView.tsx`，保留 7 个安全按需右栏懒加载并新增 `studio-catalogs`/`vendor-icons` 分包（主入口 `index-DrJVDQb_.js` `1,570,561 B` → `1,426,118 B`，距 1.6 MB 余量 `173,882 B`）；升级 `ui-design-system.md` v4（`supersedes: 3.1`）、`CONSTRAINTS.md`、`REPO_MAP.md`、`AGENTS.md`、`gamestudio-ui-design/SKILL.md`，新增 `ui-v3-architecture.md` 与 `ui-v3-acceptance.md`，复制 13 张参考图至 `docs/art/ui-reference/v3/`；编译 `gs_unity_surface.node`（`desktop:electron:build` 通过，`unity-surface.test.ts` 转绿），`npm test` 329/330 文件（1863/1864 用例）通过，校验 45 个唯一迁移、`verify:ui-real`、`verify-browser-import-login-qa` 与 `minNativeVersion=0.5.0`（`cap sync` 冒烟通过且已还原 `apps/mobile`）；待合入 `feat/ui-v3-remediation` 后由协调者重跑全量 224 屏视觉 QA (done, T1)
- [Release & Git Operations Engineer] 发布多端正式版 v0.7.0 (b36)：合入 `fujisheng/report-scroll-mobile`（`0e1f1d4`）、`fujisheng/unity-preview-fix`（`e0b435a`）、`fujisheng/browser-import-login-fix`（`e5e90cd`）并保留 `main` 上 Bot/成员 UX 升级与插件可扩展 `BottomStatusBar`（`b808c4a`..`8f6b8f7`）；修复 `release.yml`/`release-lan.mjs` 构建 `@gamestudio/studio-mcp`（`a586b54`）及 Unity 预览跨平台 CI 测试（`939c1fe`）；同步全仓版本（Android `versionCode=36`），通过 `301/301` 文件（`1675` 用例）、`verify:ui-real`、真实 Electron 浏览器导入/登录 QA 与 GitHub CI run `51366483009` 三端全绿，保持迁移 43 与 OTA 门禁 `0.5.0` (done, T1)
- [Release & Git Operations Engineer] 发布多端补丁版 v0.6.4 (b35)：合入打包桌面端内置 `resources/server-runtime` 绝对优先修复（`e50b2e7`），忽略 `GAMESTUDIO_ROOT`/`GAMESTUDIO_NODE_BIN`/`GAMESTUDIO_WEB_DIST_DIR`/`cwd`/`exe_ancestor`/legacy 覆盖（即使 `GAMESTUDIO_ALLOW_ENV_SERVER=1`），剥离被忽略环境变量、输出脱敏 `envOverrideWarnings`、恢复后清理旧服务报错并自动停止 `:3900` 上旧版 v0.4.12 服务零弹窗直达登录；完整保留 v0.6.3/v0.6.2/v0.6.1 全部修复；同步全仓版本（Android `versionCode=35`），通过 `293/293` 文件（`1635` 用例）、`verify:ui-real` 与 GitHub CI run `51331973054` Linux+Windows 打包 E2E 全绿，保持迁移 43 与 OTA 门禁 `0.5.0` (done, T1)
- [Release & Git Operations Engineer] 发布多端补丁版 v0.6.3 (b34)：合入默认已鉴权 OpenCode 模型优先选择与供应商配额/鉴权/429 快速失败+总控自动回退（`0103d30`）及前端清晰中文报错+「模型设置」操作入口（`b58a2d8`），消除 180s 空转挂起；完整保留 v0.6.2 Windows 旧版残留服务端自动恢复与 v0.6.1 全部修复；同步全仓版本（Android `versionCode=34`），通过 `292/292` 文件（`1630` 用例）、`verify:ui-real` 与 GitHub CI run `51320225047` 三端首轮全绿，保持迁移 43 与 OTA 门禁 `0.5.0` (done, T1)
- [Release & Git Operations Engineer] 发布多端补丁版 v0.6.2 (b33)：合入 `fujisheng/win-stale-server-fix`（`66cba1c`、`2ae6df4`、`e98bc9e`、`fe0ac94`）并修复 Windows 单测跨平台与进程树回收（`9baec7d`、`e2e7770`），涵盖旧版 v0.4.12 服务端自动停止/恢复、一键「结束旧服务并重试」+ UAC 兜底、NSIS 清理及 PID/路径/版本诊断；包含 v0.6.1 修复（`3abc9c1`、`03ab5a9`、`f9b60f9`、`37a7838`）；同步全仓版本（Android `versionCode=33`），通过 `290/290` 文件（`1616` 用例）、`verify:ui-real` 与 GitHub CI run `51289636763` 三端全绿（含 Windows E2E C1/C1b/C2/C3/D），保持迁移 43 与 OTA 门禁 `0.5.0` (done, T1)
- [Release & Git Operations Engineer] 发布多端补丁版 v0.6.1 (b32)：修复 Work Item 成员展示与 `starter-solo` 引导（`3abc9c1`）、Team 回合与成本 `0/undefined`（`03ab5a9`）、ACP `initialize` 超时/重试/OpenCode 隔离/总控回退（`f9b60f9`）及总监 Bot 误唤醒（`37a7838`），同步全仓版本（Android `versionCode=32`），通过 290/290 文件（1607 用例，含 2 个负载超时单独复跑）、`verify:ui-real` 与 GitHub CI run `51250712223` 三端首轮全绿，保持迁移 43 与 OTA 门禁 `0.5.0` (done, T1)
- [Release & Git Operations Engineer] 发布多端正式版 v0.6.0 (b31)：完成多成员组织 Phase 0–3（`039`–`043`，含 `848221b..29d60e0` 共 12 个 Phase 1B–3 提交）发布前全量验证与推送，同步全仓版本（Android `versionCode=31`），通过 288/288 测试文件（1592 用例）、`verify:ui-real` 与 GitHub CI run `51229503275` Linux/Windows/macOS 全绿，保持 OTA 门禁 `0.5.0` (done, T1)
- [Release & Git Operations Engineer] 发布多端正式版 v0.5.3 (b30)：合入 `win-v052-fixes`、`onboarding-wizard`、`preview-simplify`、`org-phase0-1a`（迁移顺延至 `039`/`040`，保留 `038_user_avatar.sql`）并接入引导内置插槽，同步全仓版本（Android `versionCode=30`），通过 275/275 测试文件（1531 用例）、`verify:ui-real` 与 GitHub CI Linux/Windows E2E，保持 OTA 门禁 `0.5.0` (done, T1)
- [Release & Git Operations Engineer] 发布多端补丁版 v0.5.2 (b29)：同步全仓版本（含 `packages/browser-cli`），保持 OTA 最低版本门禁 `0.5.0`（无新增迁移），通过 257/257 测试文件（1464 用例）、Tauri 32/32 与实机 UI 验收，汇总 Windows 融合标题栏与官方图标、Tauri 0.4.x NSIS 清理、Windows 本地服务/CORS·PNA/E2E 加固及 macOS TCC `SQLITE_CANTOPEN` 容灾启动修复 (done, T1)
- [Release & Git Operations Engineer] 发布多端补丁版 v0.5.1 (b28)：同步全仓版本（含 `packages/browser-cli`），保持 OTA 最低版本门禁 `0.5.0`（无新增迁移），通过 255/255 测试文件（1441 用例）、Tauri 32/32 与实机 UI 验收，汇总 Unity 预览拖拽修复、预览全屏模式与 Windows 本地服务/Win32 `CREATE_NO_WINDOW`/`opencode` 修复 (done, T1)
- [Release & Git Operations Engineer] 发布多端正式版 v0.5.0 (b27)：同步全仓版本与 OTA 门禁，通过 254/254 测试文件（1428 用例）与实机 UI 验收，汇总 Electron 桌面壳迁移、能力/档位/活动模型调度（Phase 1–4）、32 主题与字体自动保存设置、`gs.browser` 三期重构与移动端 Capacitor 适配及 Android 15/iOS 修复 (done, T1)
- [Release & Git Operations Engineer] 完成 v0.4.20 (b26) 跨端版本同步与文档对齐（228/228 测试文件、1286/1286 用例全绿），汇总 Unity 实时预览、Orca 32 主题界面重设计、可扩展多标签右侧停靠栏与独立内置浏览器插件 Phase 1/2 发布 GitHub Release v0.4.20 并更新本地环境 (done, T1)
- [Release & Performance Optimization Engineer] 合并分层 CLI/模型/推理档位（Migration 031）与全链路零回退性能优化（Migration 032），完成 198/198 测试文件与实机 UI 验收，发布 v0.4.18 (b24) 并同步本地服务 (done, T1)
- [Settings & Model Effort Engineer] 优化设置中心模型选择界面：按 CLI / 模型名 / 推理档位分层展示并持久化（Migration 031），修正模型档位如实展示 (done, T2)
- [Release & Git Operations Engineer] 当前进行中工单全部完成后提交改动到 GitHub 并发布多平台正式版 v0.4.17 (b23) 并同步本地环境 (done, T1)
- [Task Dependency Scheduling Engineer] 按调研报告推荐方案落地任务前置依赖调度机制（Migration 030、快照锁集屏障、异常决策卡与四层渐进架构） (done, T2)
- [Frontend Interaction Engineer] 重做引用与批注交互：卡片选中右键引用、批注仅保留划词批注并覆盖报告/Wiki 等场景 (done, T2)
- [Mobile Layout Engineer] 梳理并修复手机端多页面布局错乱问题（简洁、交互明晰、信息传达准确） (done, T2)
- [Frontend Stability Engineer] 修复进行中任务报告画面持续刷新闪烁问题（保持报告及时更新且画面不跳动） (done, T2)
- [Desktop Startup & Release Engineer] 修复 Windows 最新版安装启动报错与运行中转圈图标偏心旋转问题，建立 Windows 打包服务端烟测闭环 (done, T2)
- [Release & Git Operations Engineer] 提交最新改动到 GitHub、发布多平台正式版 v0.4.16 (b22) 并同步本地环境 (done, T1)
- [Chat Quotes & Runtime Hardening Engineer] 落地会话划词内联引用（Migration 029）、报告正文内联批注层、服务端更新热重启端点与多端更新流加固 (done, T2)
- [Release & Git Operations Engineer] 提交最新改动到 GitHub 并发布多平台正式版 v0.4.15 (b21) (done, T2)
- [Task Report & Review Workflow Engineer] 落地八类结构化任务报告分型、划词批注与一键转总控执行闭环、极简输入与统一返回导航重构 (done, T3)
- [Release & Git Operations Engineer] 提交最新版本改动到 GitHub 并发布多平台正式版 v0.4.14 (b20) (done, T2)
- [Super Agent Workflow Optimization Engineer] 基于深度调研报告落地 Super Agent Harness v2（Auto/Explore、C2 Explorer、Sprint Contract、分级盲审、品味档案与单跳钩子） (done, T3)
- [Release & Git Operations Engineer] 提交最新改动到 GitHub 并发布 v0.4.13 (b19)，端到端验证手机 APP 双通道热更新链路 (done, T2)
- [Mandate Fidelity & Model Switch Engineer] 工单目标保真（原话透传）、运行中切换总控模型无缝交接、任务卡片统计一致性修复 (done, T3)
- [Settings Information Architecture Engineer] 设置中心信息架构重设计：收口为 3 组 9 分类设置中心 (done, T3)
- [Artifact Semantics Discussion Facilitator] 产物目录语义讨论：项目级 .gamestudio 仅放中间产物，固化产物仍放对应目标目录（先讨论确认再落地） (done, T3)
- [Language Preference & Agent Output Engineer] 输出语言设置：全局设置中可选择输出语言，所有 Worker 后续输出按所选语言执行 (done, T3)
- [Worker Report & Run Feedback Engineer] Worker 详细输出异常修复：结束后最终汇报仍转圈、汇报工具频繁报错、工具失败项去除红色告警样式 (done, T3)
- [Onboarding & Workspace UX Engineer] 初次使用项目接入体验优化：已有项目可选择工作区、新建项目可选择目录、.gamestudio 统一存放 GameStudio 相关产物 (done, T3)
- [Windows Runtime & ACP Engineer] Windows 启动 ACP 检测异常修复：启动时检测不到 ACP 并提示未就绪 (done, T3)
- [Local Launch & Runtime Engineer] 本地启动 APP 自动拉起服务端：解决单纯启动本地 App 不会自动启动服务端的问题 (done, T3)
- [Release & Repository Engineer] GitHub 仓库 gamestudio 可见性改为公开：公开前敏感信息核查与切换验证 (done, T2)
- [Frontend Visual Polish Engineer] UI 文本精简与信息层级统一：去除解释性长文案改问号提示、白灰阶文字色系统一、子 Worker 对话段落感优化（含手机 APP） (done, T2)
- [Frontend Interaction Engineer] 任务报告「全部」筛选下的选中项显示异常修复：被标中的条目只剩一点点/显示不完整 (done, T2)
- [Release Automation Engineer] GitHub 自动化发包管线与热更新接入：自动化出包、发布与热更分发 (done, T3)
- [Release & Repository Engineer] GitHub 仓库创建与 GameStudio 代码首推：仅本项目代码 + 完善 README 与项目文档 (done, T1)

## 最近记忆压缩快照 (#6)
### 前序累积脉络
### 第 #1 轮归档摘要（共压缩 12 条历史对话）
- [制作人需求] 你好
- [制作人需求] 你好
- [制作人需求] 你好，请用一句话自我介绍，暂时不需要派发任何 Worker 任务。
- [制作人需求] 你好，请用一句话自我介绍，暂时不需要派发任何 Worker 任务。
- [制作人需求] 你好，请用一句话自我介绍，暂时不需要派发任何 Worker 任务。
- [制作人需求] 你好，请用一句话自我介绍，暂时不需要派发任何 Worker 任务。
- [调度路由] 总控已完成分析，暂无新增派单。



### 第 #6 轮归档摘要（共压缩 6 条历史对话）
- [调度路由] 已把你的需求原话连同项目硬约束一并转给一名端到端实现+自检的后台 Worker：由它按仓库现行规范补齐「每个子代理用什么执行器/模型在跑」的数据与展示，并在任务开始执行的地方加一个可点入的入口，进去就能看到完整执行步骤、以及总控和各子代理之间的协作关系网；完成后它会自己跑完构建、
- [成果] 本轮 1/1 项已完成（已修复看门狗误杀并核验通过）。 - [x] **技术 · Worker 执行器/模型可见 + 执行过程协作网可点入视图**：已交付执行器/模型运行时展示与执行过程协作网视图，全仓 21 套件与实机验收通过。
- [制作人需求] 请帮我解决 GameStudio 在浏览器里打开时感觉像“传统网页”而不是“原生 APP”的问题，同时把对应的手机 APP 打包出来看效果： 1. 浏览器与移动端全视口 App 化：桌面端和移动端统一采用锁定视口（`100dvh` / `
