---
status: canonical
version: 2.0
updated_at: 2026-12-21
---

# GameStudio 能力驱动模型调度引擎（v2 · Phase 1 & Phase 2）

本文记录能力驱动调度重构的 **Phase 1（协议/能力目录/迁移/API）** 与 **Phase 2（统一 6 步调度器与全链路集成）** 落地契约，供后续 **Phase 3（设置中心 UI 重构与全站去岗位文案）** 与 **Phase 4（生图/多模态能力源深化）** 直接对接。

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

## 5. Phase 3 / Phase 4 交接指引

- **Phase 3（UI 与全站去「岗位」）**：
  - `StudioSettingsView.tsx` 对接 `GET/PATCH /api/runtime/model-catalog`、`POST /api/studio/dispatch/simulate` 与 `PATCH /api/studio/settings` v2 字段，收敛为 CLI 能力目录 + 模型能力编辑抽屉 + 5 条能力梯队 + 8 类活动路由与实时模拟器。
  - `ExecutionTraceNetworkView.tsx` 已补齐 `activity_preferred` / `capability_pool_ladder` / `tier_upward_borrow` / `auto_scored_catalog` 来源标签，可在节点详情进一步渲染 `dispatchDecision`（`reasonSummary` / `skippedCandidates`）。
  - 清理提案表 1.2 中的全部用户可见「岗位」文案。
- **Phase 4（生图与多模态深化）**：
  - 将 Antigravity 原生生图、Google Flow / ComfyUI / 云端生图 MCP 注册为 `native_image_gen` 一等能力源并接入配额监控；
  - 视觉盲审自动挂载运行截图附件并强制 `visualReview: true`；
  - 稳定两个小版本后清理旧 `tier_t1..t3_model` 死代码。
