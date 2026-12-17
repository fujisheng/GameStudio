---
status: canonical
version: 2.0
doc_type: architecture
wiki: true
updated_at: 2026-12-17
---

# Super Agent Harness v2 架构与目标一致协同规范

本文档沉淀基于《[第一性原理与前沿 AI Harness 深度调研报告](../design/research-super-agent-first-principles-and-ai-harness-v2.md)》（commit `c176b6f0`）落地的 Super Agent Harness v2 长期技术架构。核心目标是在保持制作人极简低心智负担工作流的前提下，通过意图分道、C2 只读方案共创、轻量执行契约、分级异构盲审、确定性项目钩子与品味偏好记忆，系统性保证交付产出符合制作人意图。

## 1. 核心分层与协议契约（`packages/protocol/src/super-agent-harness.ts`）

### 1.1 四轨道意图分流（Intent Lane Routing）
`classifyIntentLane` 依据“需求清晰度 / 改写半径 × 可验证域（`VerificationDomain`）”与交互态 `mode: "auto" | "explore"` 及 `trustLevel` 自动判定轨道：

| 轨道 | 触发条件 | 运行策略 |
| :--- | :--- | :--- |
| `L1_fast` | 明确报错/小修/明确直通指令，或命中显式旁路词（如「直接干」） | 零对话直通 `Superintend` 总控派单；分级盲审可按岗位豁免纯局部编码小修 |
| `L2_optimistic` | 新功能/中等改造/含保护边界词（`不要删`/`保留`/`严禁`等） | 自动构建 `SprintContract`（含 `nonGoalsAndProtectedInvariants` 与假设），乐观先跑并支持 Steer 随时纠偏 |
| `L3_tech_explore` | `mode === "explore"` 或架构/信息架构重梳理类复杂诉求 | 直通 C2 只读 `Explorer` 会话共创活方案与文件级 Todo 清单，不唤醒 `Superintend` |
| `L3_visual_anchor` | 全局画风重构、视觉重写等强主观美学诉求 | 优先在 `Explorer` 中收敛风格与视觉锚点参考后再展开施工工单 |

### 1.2 分级异构盲审与策略解析
- `PreMergeReviewModeSchema` 支持 `"off" | "graded" | "all"`，默认值为 `"graded"`，并向后兼容历史 `autoPreMergeReviewEnabled` 布尔配置（`normalizeModelFallbackPolicy`）。
- `resolveLaneExecutionPolicy` 在 `graded` 模式下跳过纯 `coding` (`L1_fast`)、`docs_ops` 与 `integration` 任务的合入前盲审，重点保障 `frontend_ui`、`art_audio` 及 `L2_optimistic` / `L3_*` 工单的质量边界。
- 严格兑现 `trustLevel`：`confirm_every_step` 对非直通 L1 与工单合入执行强门禁拦截；`key_decisions` / `full_auto` 尊重 `mergeAutoL0` 与关键分歧确认。

### 1.3 写集防碰撞审计与子步骤折叠
- `auditAndNormalizeExploreTodoPlan` 扫描探索任务清单中的 `targetFiles`，自动检测多任务同文件写冲突，并在不存在依赖边时注入串行 `dependsOnKeys` 与提示 `writeScopeWarnings`。
- `groupTasksForExpansion` 将标记为 `executionGranularity: "substep"` 的紧密耦合步骤折叠进前驱独立工单中，避免碎片化工单跨 Worktree 反复冷启动。

### 1.4 策略性摩擦与决策卡收敛
- `normalizeProductDecisionCard` 将产品拍板确认卡收敛至最多 `3` 个编号核心问题，确保选项列表存在以 `★ 推荐默认` 领衔的默认可执行项。
- `classifyDecisionChannel` 将 `dirty_workspace` / `network_retry` / `runtime_health` 归类为 `ops_quiet`，避免运维噪声打断产品节奏。

## 2. 控制面与调度集成（`apps/server/`）

### 2.1 C2 只读 `Explorer` 角色与 Pass-Through 路由
- **角色与沙箱隔离**（`scheduling/runtime-driver.ts`、`scheduling/acp-runtime-driver.ts`）：新增 `"explorer"` `SessionRole` 与 `EXPLORER_SANDBOX_POLICY`（允许项目根目录内只读文件读取，禁止任何文件写、Shell 命令与联网），ACP 启动时自动锁定只读 `plan` / `ask` 模式，与现有 `Superintend`（`CONSTRAINTS.md §5` 及 `auditCoordinatorBoundary`）严格正交隔离。
- **专属 MCP 工具**（`scheduling/scheduling-mcp-gateway.ts`）：`EXPLORER_TOOLS` 仅开放 `explorer_update_plan`、`explorer_ask_user`、`explorer_reply`。
- **Effect 调度**（`scheduling/scheduling-orchestrator.ts`）：`sendUserMessage` 返回即时分流回执 `receipt`（`routeTarget: "fast_command" | "explore" | "coordinator"`）及持久化站立规则建议 `standingRuleProposal`；命中探索时直接入队 `"explore_turn"`，按 `tierT3Model` 选择探索模型并注入三账本与品味档案。

### 2.2 Sprint Contract、Unity 并发规则与双通道合入门禁
- **持久化字段**（`apps/server/src/db/migrations/026_super_agent_harness.sql`）：在 `scheduling_tickets` 表扩展 `intent_lane`、`sprint_contract_json`、`explore_plan_id`、`hook_depth`，并新增 `explore_plans` 表存储活方案草案与展开工单关联。
- **执行注入与盲审锚定**：`handleLaunchAssignmentEffect` 向 Worker 提示词注入 `formatSprintContractPromptSection` 与双层 `TasteProfile`；`buildBlindReviewPrompt` 同步注入 `Sprint Contract` 与品味约束，核验是否违背 `nonGoals` 与 `protectedPaths`。
- **0-Token 受保护路径门禁**（`services/durable-execution-service.ts`、`scheduling/merge-queue-service.ts`）：基于 `git status --porcelain -z` 与 `git diff --name-only` 在零 Token 消耗下拦截误改 `protected_paths` / `.gamestudio/gate.json` 锁定目录的交付。
- **串行与并行混合支持**：`handleMergeTicketEffect` 与 `approveTicketMerge` 均支持对 `serial_shared` 工单按 `resolveLaneExecutionPolicy` 执行分级盲审、`protected_paths` 门禁与 `confirm_every_step` 合入审批，同时不在 `scheduling_merge_queue` 中产生冗余隔离分支记录；Unity 工程按 `requiresUnityEditorExclusiveSerial` / `isUnitySafeParallelTicket` 隔离场景资产与 Pure Core 并发。

### 2.3 `.gamestudio/` 确定性钩子、品味记忆与 Hashimoto 自进化闭环
- **运行时路径隔离**（`services/gamestudio-paths.ts`）：所有运行态草案与配置统一置于 `.gamestudio/`（`plans/`、`anchors/`、`hooks.json`、`taste-profile.json`、`taste-profile.md`），不污染 `docs/` 正式 Wiki。
- **项目引擎与冷启动三账本自校准**（`local-skill-scanner.ts`、`project-ledger-service.ts`）：支持仓库根目录及一级子目录识别 Unity 6 工程特征，并为新接入项目填充包含构建规范与顶层模块索引的非空基线账本。
- **非递归 Hook 派单**：工单合入/完成时由 `SuperAgentHarnessService.evaluateTicketMergedHooks` 读取 `.gamestudio/hooks.json`，结合 `MAX_HOOK_CHAIN_DEPTH = 1` 与 `taskType !== "integration"` 防循环守卫派发后续集成工单（`hookDepth = 1`）。
- **双层 Taste Profile 与反思微规则**（`services/super-agent-harness-service.ts`、`services/evolution-service.ts`）：维护工作室级与项目级双作用域品味档案（每层上限 `15` 条）；针对单文件高频震荡编辑（`file_edit_thrash`）或连续盲审退回自动产出结构化 `taste_profile` / `hook_rule` / `protected_path` 微规则提案，经审批后确定性物化生效。

## 3. 极简无感前端承接（`apps/web/`）

遵循极简三栏桌面流与 Flat 设计规范（右侧抽屉维持 `report | trace | workers` 三标签，设置中心维持 `3` 组 `9` 分类）：

- **输入区切换**（`ProjectDispatcherChatView.tsx`）：输入栏左下提供极简单色分段开关（`自动 | 探索`）并绑定 `Shift+Tab` 快捷键，支持一句长期规则检测后的「一键固化为项目钩子」横幅、进度胶囊 L2 保护边界提示及在跑 Worker 行内「纠偏」微调。
- **活方案与契约展示**（`ExplorePlanPanel.tsx`、`ExecutionInspectorDrawer.tsx`、`InspectorTaskReportBody.tsx`）：`ExplorePlan` 直接承接于右侧抽屉「报告」页签内（勾选任务、`展开为执行工单`、`保存方案`、`跳过直接派单`），单工单报告中紧凑展示 `Sprint Contract` 卡片。
- **轻量视觉区域批注**（`components/media/MediaLightbox.tsx`）：支持附图「框选批注」输出归一化局部坐标 `[x, y, w, h]` 与说明直接发起视觉纠偏。
- **设置中心集成**（`StudioSettingsView.tsx`）：在「调度与自动化」内提供分级合入盲审 `<StudioSelect />` 与「工作室品味与软偏好（Taste Profile）」增删管理卡片。
