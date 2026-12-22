---
status: canonical
version: 1.0
---

# GameStudio 首次启动引导向导（First-Run Onboarding Wizard）

## 1. 目标与参考原则

借鉴 Orca 启动引导的优秀交互原则（短步骤引导、清晰进度指示、合理默认值、支持回退与随时跳过、实时环境探测、克制扁平视觉），在不复制任何 Orca 专有代码或资产的前提下，基于 GameStudio 现有 `--gs-*` 扁平多主题令牌体系实现首次启动设置向导。

## 2. 零数据库迁移持久化方案

为避免与并行分支产生 SQLite 迁移编号冲突（保持 `migrations/001..037` 共 37 个文件不变），引导状态采用独立原子 JSON 文件持久化：

- **落盘路径**：`$STUDIO_DATA_DIR/onboarding-state.json`（临时文件写入 + `renameSync` 原子替换）。
- **协议契约**：`packages/protocol/src/onboarding.ts`（`ONBOARDING_STEP_IDS`、`OnboardingStateSchema`、`PatchOnboardingBodySchema`、`createDefaultOnboardingSteps`）。
- **服务端服务与路由**：
  - `apps/server/src/services/onboarding-service.ts`
  - `apps/server/src/http/routes/onboarding.routes.ts`（`GET /api/onboarding`、`PATCH /api/onboarding`，均要求登录态）
- **旧库自动兼容（Legacy Detection）**：当 `onboarding-state.json` 尚不存在时，自动检测以下任一已有业务信号，命中即返回 `{ required: false, legacyDetected: true }`，确保老版本升级用户与已有真实数据的 macOS/Windows 实例不会被引导打断：
  1. `projects` 存在记录
  2. `users` 数量 `> 1`
  3. 管理员账号 `must_change_password = 0` 或用户名已非默认 `admin`
  4. `tasks` / `dispatch_messages` / `studio_dispatch_messages` / `discussions` / `scheduling_tickets` 任一表存在记录
- **中途防误判**：一旦用户开始引导并触发任意 `progress` 写入，`onboarding-state.json` 即存在，后续在引导内改密码或创建项目不会触发旧库启发式判定；刷新页面会精确恢复到 `currentStep`。
- **损坏兜底**：若 JSON 文件损坏无法解析，自动回退至启发式检测而不抛 500。
- **重跑支持**：`PATCH /api/onboarding { action: "reopen" }` 可在已完成或旧库上重新打开引导。

## 3. 六步向导流程与模块化结构

核心代码位于 `apps/web/src/components/onboarding/`：

| 步骤 ID | 组件 | 核心能力 |
| :--- | :--- | :--- |
| `welcome` | `steps/WelcomeStep.tsx` | 独立前景品牌标志（不依赖 `.gs-brand-mark` 外部样式）、简短介绍、三卡概览与默认值提示 |
| `account` | `steps/AccountStep.tsx` | 昵称预填与更新、初始默认密码警示、6 位与两次一致校验、已改密用户折叠为可选更新、预留 `account.avatar` 插槽 |
| `runtime` | `steps/RuntimeStep.tsx` | 只读调用 `/api/runtime/providers` 与 `/api/runtime/model-catalog` 实时探测、状态卡片、首选执行器/模型/策略预设保存、无可用 CLI 时提供静态安装指引（不自动安装/执行命令） |
| `appearance` | `steps/AppearanceStep.tsx` | 直接复用 `ThemePickerSection`（32 套主题与微缩工作台实时预览）+ Agent 输出语言选择与即时保存 |
| `project` | `steps/ProjectStep.tsx` | Solo 默认独立创作体验、复用 `CreateProjectModal`（新建 / 导入已有项目）、检测新建完成态或一键「稍后创建」、预留 `project.orgTemplate` 插槽 |
| `finish` | `steps/FinishStep.tsx` | 汇总已配置项，「进入工作台」持久化完成态（若创建了项目则自动打开其总控对话） |

主容器 `OnboardingWizard.tsx` 采用 `lazyWithRetry` 懒加载并挂载于 `AppShell.tsx`（`z-[45]`，低于 `CreateProjectModal` `z-50`、`WorkspaceDirectoryPicker` `z-[60]`、`StudioSelect` / `ThemePickerSection` 弹层 `z-[70]`），支持桌面 `1360x860` 与移动 `390x844` 响应、Windows Electron 顶部标题栏避让、`Escape` 触发跳过确认及移动端 `useBackOverlay` LIFO 返回拦截。

## 4. 设置中心入口与后续分支合入说明

- 在 `StudioSettingsView.tsx` 的「常规（`general`）」分组新增 **启动引导** 卡片与「重新运行启动引导」按钮（`data-testid="settings-rerun-onboarding-button"`），并已加入 `SETTINGS_SEARCH_INDEX`（搜索“启动引导 / 向导 / onboarding”直达）。
- **与并行分支集成钩子**：
  - `apps/web/src/components/onboarding/registry.ts` 提供 `registerOnboardingSlot(slotId, component)` 与 `registerOnboardingStepExtension(definition)`：
    - UI 头像分支合入后：可调用 `registerOnboardingSlot("account.avatar", AvatarPickerComponent)` 直接挂载到第 2 步。
    - Phase 1A 组织模板分支合入后：可调用 `registerOnboardingSlot("project.orgTemplate", OrgTemplatePickerComponent)` 直接挂载到第 5 步，或用 `registerOnboardingStepExtension` 插入独立步骤。
  - `packages/protocol/src/onboarding.ts` 的 `steps` 为可扩展 `Record<string, OnboardingStepStatus>`，无需更改 schema 即可持久化新增步骤状态。
- **未修改区域**：未改动 `apps/server/src/db/migrations/`、未改动头像相关文件、未改动版本号或发布配置、未依赖 `.gs-brand-mark` CSS。
