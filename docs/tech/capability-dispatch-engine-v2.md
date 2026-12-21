---
status: canonical
version: 2.0
updated_at: 2026-12-22
---

# GameStudio 能力驱动模型调度引擎（v2 · Phase 1–4）

本文记录能力驱动调度重构的 **Phase 1（协议/能力目录/迁移/API）**、**Phase 2（统一 6 步调度器与全链路集成）**、**Phase 3（设置中心 UI 重构与全站去岗位文案）** 与 **Phase 4（生图一等能力源与多模态视觉路由深化）** 的落地契约。

> 相关设计基线：Owner 批准方案 B 与全部 6 项默认决策。旧版 [cli-model-settings-and-task-routing-v1.md](cli-model-settings-and-task-routing-v1.md) 仅作 v1 兼容参考。

## 1. 核心数据模型（`@gamestudio/protocol`）

新增文件 `packages/protocol/src/capability-dispatch.ts`，并扩展 `scheduling-routing.ts`、`execution-trace.ts`、`studio-global-dispatch.ts`、`super-agent-harness.ts`：

- **受控能力词表**：
  - `ModelCapabilityId`：内置 8 项（`text`, `reasoning`, `coding`, `vision`, `image_generation`, `tool_calling`, `long_context`, `fast_low_cost`）+ `ext:<plugin>:<cap>` 扩展前缀。
  - `ProviderCapabilityId`：`acp_image_input`, `workspace_edit`, `mcp_tools`, `effort_control`, `in_session_switch`, `native_image_gen`, `multi_pool_quota`。
- **档位与难度正交解耦**：
  - `ModelTier`: `high | medium | low | free`（主档位 + 可选 `capabilityTiers` 微调覆写）；
  - `TaskDifficulty`: `low | medium | high`；
  - `reasoningEffort` 仅表达单模型思考深度，不再与模型档位混名。
- **8 类任务活动 (`DispatchActivityId`)**：`dispatch_coordinate`、`explore_decide`、`code_build`、`ui_visual`、`verify_review`、`merge_resolve`、`image_create`、`quick_assist`。内部安全沙箱角色（`coordinator` / `explorer` / `worker` / `integrator` / `peer`）与模型调度完全正交分离，`CONSTRAINTS.md` 第 5 条与所有沙箱策略保持不变。
- **5 条核心能力档位梯队 (`CapabilityPoolKey`)**：`reasoning:high`、`coding:medium`、`text:low`、`vision:any`、`image_generation:any`（首选即回退）。
- **三层能力合并优先级**：`builtin < acp_probe < manual_override`。未知新模型默认保守归为 `medium + [text, coding, tool_calling]`（不含 `vision` / `image_generation`）。
- **联合有效能力判定**：
  - `effectiveVision`: `native`（`vision && acp_image_input`） / `file_fallback`（`vision && workspace_edit`） / `none`；
  - `effectiveImageGen`: `native_model`（模型具备 `image_generation`） / `cli_tool`（CLI 具备 `native_image_gen`） / `none`。
- **v1 → v2 幂等迁移**：`migrateV1ToV2DispatchConfig()` 无损映射旧 `dispatcher*`、`worker*`、`tierT3Model`、`tierT1Model`、7 条 `taskRouting` 与 `globalFallbacks`。

## 2. ACP 能力探测与数据库迁移

- **ACP 探测透传**：
  - `AcpClient.initialize()` 解析并透传 `supportsImagePrompt` 与可选 `supportsNativeImageGen`；
  - `AcpProviderRegistry.extractSessionModels()` 可选解析 ACP `availableModels` 中的 `capabilities` / `modalities` / `contextWindow(K)`（仅在真实存在时写入字段）；
  - `AcpProviderRegistry.probeOne()` 与 `deriveProviderCapabilities()` 将 `supportsImagePrompt`、`capabilities` 写入 `DiscoveredProviderInfo`。
- **Migration `036_capability_dispatch_catalog.sql`**：
  - `studio_settings` 增列：`dispatch_schema_version`、`model_catalog_overrides_json`、`capability_pools_json`、`activity_routing_json`、`dispatch_preset`；
  - `scheduling_tickets` 增列：`activity_id`、`task_difficulty`、`required_capabilities_json`、`dispatch_decision_json`。
  - 读时若 `dispatch_schema_version = 1` 自动在内存中懒推导 v2 配置；保存 v2 字段（`capabilityPools` / `activityRouting` / `dispatchPreset` / `dispatchSchemaVersion: 2`）时落盘升级为 `v2`。旧列保留只读兼容。

## 3. 新增 / 扩展服务端 API

| 路由 | 鉴权 | 说明 |
| :--- | :--- | :--- |
| `GET /api/runtime/model-catalog?refresh=1` | `userGuard` | 返回 `providers`（含 CLI `capabilities`）、`models`（`EffectiveModelCatalogEntry[]`）、`overrides` 以及当前 `dispatchSchemaVersion` / `dispatchPreset` / `capabilityPools` / `activityRouting`。 |
| `PATCH /api/runtime/model-catalog` | `governance_manage` | 增量或全量更新 `model_catalog_overrides_json`；单键传 `null` 可恢复自动识别；支持 `enabled`、`capabilities`、`defaultTier`、`capabilityTiers`、`contextWindowK`。 |
| `POST /api/studio/dispatch/simulate` | `userGuard` | 接收 `DispatchRequest` 与可选 `simulateCooledPools` / `dailyBudgetExceeded`，返回完整 `DispatchDecisionRecord`（含中文 `reasonSummary`、`fallbackPreview`、`skippedCandidates`）。 |
| `PATCH /api/studio/settings` | `governance_manage` | 兼容全部 v1 字段，并支持 `dispatchSchemaVersion`、`dispatchPreset`、`modelCatalogOverrides`、`capabilityPools`、`activityRouting` 与 `modelFallbackPolicy.{allowUpwardTierBorrow, treatRepeatedRateLimitAsCooldown}`。 |

## 4. 统一调度引擎（`CapabilityDispatchResolver`）

位于 `apps/server/src/scheduling/capability-dispatch.ts`，严格执行 6 步确定性流水线：

1. **需求装配**：读取活动画像与用户覆写；`hasImages` 自动追加 `vision`（除非显式 `allowTextFallbackForImages: true`）；`estimatedContextTokens >= 150_000` 偏好 `long_context`；`retry_escalate` 自动提升难度（`low→medium→high`）。
2. **硬过滤**：校验 CLI 可用性与 `allowedProviders`、模型 `enabled`、冷却池/实时余量缓冲、每日预算、`visitedPools`、CLI 必需能力、联合模型能力、免费档与最低档位底线、异构 3 级放宽约束；全部记录 `skippedCandidates`。
3. **限额优先通道**：`quota_failover` 下先 F1（同 CLI 同款换池）再 F2（跨 CLI 同款接力）。
4. **有序择优**：`explicit_override` → 高难 `retry_escalate` 同模型升 `effort` → `activity_preferred`（**仅 `initial` 生效，升档/容灾时跳过，修复固定模型阻断升档**）→ 对应 `capabilityPools` 梯队 → `allowUpwardTierBorrow` 允许时向上借档（严禁向下降级到 `low`/`free`）→ 目录确定性自动打分兜底。
5. **推理强度对齐**：按目标模型 `supportedEfforts` 自动对齐或置空。
6. **决策回执与严格止损**：生成中文 `reasonSummary`、`fallbackPreview`、`skippedCandidates`，落盘至 `scheduling_tickets.dispatch_decision_json` 并随 `dispatch_execution_events.payload` 透出。

- **连续 429 升级短冷却**：`failure-recovery.ts` 保持单次突发 429 为 `transient_network` 退避等待，同一池 2 分钟内累计 ≥ 2 次 429 自动升级为 `failover_quota`（5 分钟短冷却）触发切池。
- **全链路接入**：项目总控、全局总控、Explorer（补齐冷却预检/运行期切换/effort 透传）、Worker 建单/重试/升档/启动前校验/限额切换、追单交付（`handleDeliverInput`）、跨 CLI 会诊/视觉盲审/阶段接棒、`merge-escalation-router.ts`（含 `failover_quota` 重试一次）。
- **MCP 兼容演进**：`coord_route`、`global_coord_route`、`explorer_update_plan`、`worker_consult_peer`、`worker_request_review`、`worker_delegate_stage` 新增可选 `activity` / `targetActivity`、`difficulty`、`requiredCapabilities`、`visualReview`，保留旧 `taskType` / `roleLabel` 兼容。

## 5. Phase 3 落地与 Phase 4 交接指引

### Phase 3（设置中心 UI 重构与全站去「岗位」化，已完成）
- **设置中心 `CLI 与模型`（`models`）**：
  - 顶部一键策略预设（`均衡推荐 / 质量优先 / 省流快速 / 自定义`），变更即时自动保存 `dispatchSchemaVersion: 2` / `dispatchPreset` / `capabilityPools` / `activityRouting`（无手动保存按钮）。
  - `ModelCatalogPanel.tsx`：展示 CLI 能力徽章（传图 / 工作区 / MCP / 推理强度 / 热切 / 生图工具 / 多池）、可展开模型列表、搜索与能力筛选、启停开关、内联能力标签与主档位编辑、手动覆写标识与「恢复自动识别」（调用 `PATCH /api/runtime/model-catalog`）。
  - `CapabilityLaddersPanel.tsx`：5 条核心能力档位有序梯队（深度决策 / 主力编码 / 轻量快速 / 视觉理解 / 图像生成），支持添加、移除、上/下排序与弱模型/缺失能力风险提示，首选即主力、顺位即回退。
  - `ActivityRoutingPanel.tsx`：8 类任务活动路由表（必需能力、默认难度、实时生效链路预览、展开覆写启用开关/首选偏置/允许 CLI）。
  - `DispatchSimulatorDialog.tsx`（`React.lazy` 懒加载以控制主包 `< 1.6 MB`）：支持活动/难度/阶段/附带图片/模拟主池冷却/已访问池/超预算演练，调用 `POST /api/studio/dispatch/simulate`（已扩展透传 `visitedPools`）并展示选中结果、后续备选与跳过原因中文明细。
- **设置中心 `额度与容灾`（`quotas`）**：
  - 保留订阅额度与每日预算控制，新增「限额冷却池」卡片（展示剩余分钟与原因，支持手动「解除冷却」调用 `DELETE /api/runtime/quota-cooldowns/:poolKey`）。
  - 「限额自动切换」更名为「回退与容灾策略」，完整暴露启用回退、跨 CLI 同款接力、严格能力与档位保护、同档耗尽允许向上借档、连续 429 自动视同冷却与余量预警阈值。
  - 移除旧扁平「全局备选链」编辑器，提供「前往调整能力梯队」快捷跳转按钮直达 `models` 分区。
- **全站去「岗位」化与协作网决策详情**：
  - 清理 `StudioSettingsView.tsx`、`settings-catalog.ts`、`ui-help-copy.ts`、`ProjectCapabilitiesView.tsx`、`ProjectKnowledgeBaseView.tsx`、`execution-pane-shared.tsx`（「升档 T3」→「升至高阶档重试」）、`scheduling-orchestrator.ts` Worker Prompt、`task-report-service.ts` 导出 Markdown（`任务类型`）、`report-annotations.ts` 与 `docs/art/ui-design-system.md` 中的用户可见「岗位」文案，内部兼容字段与旧表列保持不变。
  - `execution-trace.ts` / `execution-trace-service.ts` 透出 `modelEffort`、`activityId` 与 `dispatchDecision`；`ExecutionTraceNetworkView.tsx` 展示调度来源、有效档位（高阶/主力/轻量）、推理强度、命中能力与 `reasonSummary`。
  - `PATCH /api/studio/settings` 同步 `activityRouting.dispatch_coordinate.preferredTarget`（含清空 `null`）与 `capabilityPools["coding:medium"][0]` 至旧列以保持历史回退路径兼容。

### Phase 4（生图一等能力源与多模态视觉路由深化，已完成）
- **一等生图能力源抽象与注册**：
  - `@gamestudio/protocol` 新增 `ImageGenerationViaSchema`（`native_model | cli_tool`）、`ImageGenSourceKindSchema`（`acp_builtin_tool | plugin_mcp | plugin_cli | custom_provider`）与 `ImageGenSourceSummarySchema`；`DispatchDecisionRecord.selected` 新增可选 `imageGenVia` 与 `imageGenSource`（保留 `viaImageTool` 兼容），内置生图模型正则扩展至 `qwen-image` / `seedream` / `recraft`。
  - 新增 `apps/server/src/scheduling/image-gen-providers.ts`（`ImageGenCapabilityRegistry` 与 `buildImageGenExecutionContractPrompt`），在不伪造外部云端 API 的前提下统一管理插件 MCP / 插件 CLI / 自定义生图源，并与原生生图模型及 ACP 内置 `native_image_gen`（默认声明于 `antigravity` 描述符）合并参与目录、解析器与模拟器。
  - `AcpClient.initialize()` 扩展识别 `tools.imageGeneration` / `tools.generateImage` / `agentCapabilities.capabilities` 中的生图标记；`AcpProviderRegistry` 新增 `registerCapabilityDiscoveryHook()` 动态发现钩子；`StudioServerPlugin` 新增可选 `imageGenProvider` 并在 `StudioPluginHost.attachCapabilityProviders()` 中自动受插件启停状态约束。
  - `CapabilityDispatchResolver` 对专用非免费原生生图模型免除高难/重试时的 `below_tier_floor` 误拦截，同时严格执行 `free` 拦截、禁用、冷却与预算约束；无合格候选时返回明确包含禁用/冷却/不可用计数的中文 `stopped_no_qualified` 理由，绝不静默选纯文本模型。
  - Worker 启动 `image_create` / `image_generation` 工单时注入 `## 图像生成执行契约（image_create）`（明确 `via`、`imageGenSource`、工具提示与严禁纯文本伪装生图止损规范）。
- **多模态视觉附件自动路由（盲审 / 会诊 / 接棒 / 追单）**：
  - 新增 `apps/server/src/scheduling/visual-review-attachments.ts`（`loadPromptImageFromLocalFile`、`isVisualScreenshotArtifactPath`、`collectReviewVisualAttachments`、`collectConsultVisualAttachments`），带 `realpath` 目录越界防护与文件头魔数校验，按「显式 `screenshotPaths` → 工单上传图片 `artifacts` → `dispatch_attachments`（含 `originMessageId` 与全部追单）→ `sprintContract.visualAnchorRefs` → Worktree 截图产物」优先级自动采集并去重（上限 6 张）。
  - `worker_request_review`（含 `automaticPreMerge`）与 `worker_consult_peer` 支持可选 `screenshotPaths`（及 `includeTicketImages`）；有图或视觉任务自动设置 `hasImages=true` / `visualReview=true` 并强制要求 `vision`，优先选择具备 `acp_image_input` 的原生传图 CLI，彻底排除纯文本模型；非视觉任务严格保持 `images=[]` / `hasImages=false`，不误加 `vision` 要求。
  - `handleDeliverInputEffect` 在运行中纯文本 Worker 收到附带图片的追单时，自动校验视觉能力并切换至视觉模型接力；`handleMergeTicketEffect` 在 `automaticPreMerge` 盲审因缺少视觉评审者被跳过时记录透明系统事件；`SchedulingEngine` 在建单、重开与重试路径统一感知 `dispatch_attachments` 图片标志。
- **前端极简文案与标签同步**：
  - `api.ts`、`DispatchSimulatorDialog.tsx`、`ActivityRoutingPanel.tsx`、`ModelCatalogPanel.tsx` 与 `capability-tools.ts` 补充 `原生生图模型` / `CLI 生图工具` 来源标签与提示，保持既有 Codex 极简三栏与中性徽章规范。
- **已知保留边界 / 后续待办**：
  - 仓库内当前未内置具体云端付费生图 API（如 Flow/ComfyUI 真实密钥端点），通过 `StudioServerPlugin.imageGenProvider` 与 `ImageGenCapabilityRegistry` 提供标准接入槽位；
  - `tier_t1..t3_model` 兼容列按提案计划稳定两个小版本后再清理。
