---
status: draft
version: 3.0
doc_type: design-spec
date: 2026-12-24
supersedes: capability-dispatch-engine-v2
---

# GameStudio「我的模型池 + 个人偏好 + 组合标签与难度动态调度」设计方案（v3）

> 本文档为 **纯设计稿与评审基线**，本轮不修改任何产品源码（`apps/`、`packages/`、`scripts/`）或数据库。目标是在彻底移除现有 4 层硬编码模型路由设置的前提下，建立一套更直观、可控、可扩展、全链路统一的动态选模与回退体系。

---

## 1. 意图与背景（Intent & Why）

### 1.1 现行 v2 设置与调度的 4 层冗余痛点

在现行 v2（`dispatch_schema_version = 2`，迁移 `036_capability_dispatch_catalog.sql`，规范 [capability-dispatch-engine-v2.md](../../tech/capability-dispatch-engine-v2.md)）中，`StudioSettingsView.tsx` 的「CLI 与模型」（`section === "models"`）叠加了 **4 层重型硬编码结构**：

1. **调度策略预设（`调度策略预设`）**：`StudioSettingsView.tsx:2408-2456` 的 `balanced / quality / economy / custom` 下拉仅用于批量改写下方 8 行任务的默认难度，但一旦用户修改任何池子或活动就会强制切回 `"custom"`，心智与实际结果割裂。
2. **CLI 与模型能力目录（`ModelCatalogPanel.tsx`）**：列出所有已探测出的 20–60+ 个模型，且默认全部 `enabled: true`（`packages/protocol/src/capability-dispatch.ts:887`）。只要模型未被逐个手动关掉，`CapabilityDispatchResolver` 第 4.6 步 `auto_scored_catalog`（`apps/server/src/scheduling/capability-dispatch.ts:1416-1449`）就会自动从目录里抓出用户并不想用、甚至尚未鉴权/不想消耗额度的模型。
3. **5 条手工写死的能力档位梯队（`CapabilityLaddersPanel.tsx`）**：写死 `reasoning:high`、`coding:medium`、`text:low`、`vision:any`、`image_generation:any` 5 个固定桶。用户需要把同一个多模态模型在多个梯队中重复添加；且无法表达 `video_generation`（生视频）或用户自定义标签（如 `3D`、`音频`），也无法区分同一能力下的多个难度档位。
4. **8 类手工写死任务活动路由与“已覆写”状态（`ActivityRoutingPanel.tsx`）**：
   - 将所有研发/创作活动强制压平到 8 行固定表格；
   - **已核实的 v2 状态 Bug**：
     - 前端 `ActivityRoutingPanel.tsx:214-217` 计算 `hasOverride = Boolean(rule.preferredTarget?.providerId) || Boolean(rule.allowedProviders && rule.allowedProviders.length > 0) || rule.enabled === false`，导致用户把某个活动的开关设为**停用**（`enabled === false`）时，按钮仍然显示 **「已覆写」**；
     - 后端 `apps/server/src/scheduling/capability-dispatch.ts:1343-1356` 仅在读取 `preferredTarget` 时检查 `activityRule?.enabled !== false`，而该规则上的 `defaultDifficulty`（L572）、`extraRequiredCapabilities`（L542）和 `allowedProviders`（L660）即使在 `enabled === false` 时**依然生效**。

### 1.2 v3 核心心智模型

Owner 期望把模型调度收敛为一条最简单、确定且完全可预期的心智链路：

> **我在「我的模型池」里显式挑出愿意用的模型、排好个人偏好顺序、标好每个模型擅长的能力标签与难度档位 → 任务运行时只申报「需要哪些能力标签组合 + 任务难度」→ 调度引擎严格只在「我的模型池」里动态匹配、按偏好排序、按池顺位自动回退。**

核心变化一览：

| 维度 | v2 现行 | v3 目标 |
| :--- | :--- | :--- |
| 候选范围 | 全目录默认启用，靠逐个禁用剔除 | **显式准入「我的模型池」**：不在池内的模型永不自动选中 |
| 个人偏好 | 分散在 5 条梯队顺序与 8 行 `preferredTarget` | **统一池内优先级顺序**（拖拽/上移/下移/置顶 + 家族偏好快排） |
| 能力分类 | 8 项内置能力 + 5 个固定梯队 + 8 行写死活动 | **9 项内置标签（含 `生视频`）+ 用户自定义标签**，任意组合交集筛选 |
| 难度匹配 | 仅主档位 + 5 个梯队硬映射，专用生图免除底线校验 | **模型整体难度（`简单/中等/困难`）+ 按需展开单项标签难度覆写**，生图/生视频同样按难度精确匹配 |
| 前端配置页 | 预设 + 目录 + 5 梯队 + 8 活动 + 弹窗模拟器 | **3 段极简结构**：顶部「组合标签试筛条」+ 主体「我的模型池 / 全部已探测模型」+ 底部折叠「全局调度偏好」 |
| 回退与可解释性 | 容易落入未配置全目录自动打分 | 池内精确匹配 → 池内同款换池/跨 CLI 接力 → 全局策略允许时向上借档 → 池内耗尽即清晰止损并给出可执行建议 |

---

## 2. 目标、非目标与反目标（Goals / Non-Goals / Anti-Goals）

### 2.1 目标（Goals）

1. **显式准入的「我的模型池」**：明确分离「我的模型池」（参与自动调度）与「全部已探测模型」（仅作候选目录），模型必须满足 `inPool === true` 才可能被自动选中。
2. **个人偏好可控**：支持池内拖拽/按键排序、置顶，以及「偏好家族」（例如 `Gemini`）一键置顶排前与加池智能插入，确保同能力同难度竞争时 Owner 偏好的模型永远胜出，其余匹配模型自动构成回退链。
3. **内置 + 自定义组合标签**：内置 9 项标签（新增 `video_generation` / `生视频`），支持用户创建任意自定义标签（如 `3D`、`音频`、`Unity`），并与插件 `ext:<pluginId>:<cap>` 标签互通。
4. **干净的难度分层**：每台入池模型默认只有一个清晰易懂的整体难度（`简单 / 中等 / 困难`，内置规则自动推断并可手动修改）；仅在用户展开单行编辑时才露出可选的「单项标签难度覆写（`tagTiers`）」，优雅覆盖“读文档简单/快、生视频困难、深度决策不勾选”等非对称模型。
5. **前后端同源纯核心解析器**：将确定性选模引擎 `resolveModelPoolDispatch()` 放入 `@gamestudio/protocol`，服务端 `CapabilityDispatchResolver` 与前端顶部「组合标签试筛条」共享同一份逻辑（零前后端语义漂移），同时保留服务端 `/api/studio/dispatch/simulate` 用于结合实时额度窗口/冷却池/预算的完整演练。
6. **无损迁移与兼容**：v2（`dispatch_schema_version = 2`）与 v1（`= 1`）升级至 v3 时确定性播种初始「我的模型池」，绝不出现升级后池子为空导致系统停摆；历史 API / MCP 的 `activity` / `taskType` / `requiredCapabilities` 参数保持兼容映射。
7. **UI v3 规范对齐与双端适配**：严格遵守 `studio-quiet-dark` / `studio-quiet-light`、`var(--gs-*)` 令牌、无保存按钮即时自动保存，桌面 `1440×900` 与移动 `390×844` 均流畅可用，并与「额度与订阅」分区清晰去重。

### 2.2 非目标（Non-Goals）

- **不内置付费云端生图/生视频 API 客户端**：仍通过 `StudioServerPlugin`、`ImageGenCapabilityRegistry` 与本方案对齐的视频能力源钩子挂载外部 MCP / CLI / 插件工具，不伪造未配置密钥的云端端点。
- **不做自动跑分或强化学习动态路由**：保持 100% 确定性、可复现、可解释。
- **不做项目级独立模型池**：v3 模型池保持工作室全局统一；单个项目/会话仍可通过 `ComposerModelSelector` 或 `project_dispatch_threads` 显式临时指定模型。
- **不在本版本物理删除旧 SQLite 列**：保留 `tier_t1..t3_model`、`capability_pools_json`、`activity_routing_json`、`task_routing_json` 只读兼容，确保必要时可审计或回退。

### 2.3 反目标 / 红线（Anti-Goals）

- **严禁自动选用池外模型**：包括首次派单、重试升档、限额切池、`cross_cli_same_model` 同款跨 CLI 接力、专家会诊、异构盲审、阶段接棒和 L1 合并升档。不在「我的模型池」里的模型，**绝对不能**在自动调度中出现（仅制作人显式在会话/工具里点名 `explicitOverride` 时允许单次直用）。
- **严禁静默丢弃硬性能力标签**：若任务要求 `vision`、`image_generation`、`video_generation` 或任何自定义标签（如 `custom:3d`），而池内无健康匹配模型，必须显式止损并返回 `resolved: false` + 中文原因 + 可执行操作提示，严禁回退到纯文本模型凑数。
- **严禁静默降级或启用免费弱模型兜底**：当 `strictCapabilityFloor = true` 时，严禁把 `medium / high` 任务降到 `low` 或未经用户手动抬档的 `free` 模型。
- **严禁违背 UI v3 铁律**：禁止硬编码 hex、禁止高饱和霓虹/渐变、禁止原生 `<select>`、禁止手动「保存」按钮、禁止复现 `团队与机器人` / `143/144` / 标题行 `项目总管` 或 `添加` 芯片、禁止新增移动端原生插件（保持 `minNativeVersion=0.5.0`）。
- **严禁违背 Superintend 总控角色边界**：`coord_route` / `global_coord_route` 产出 `requiredTags` 与 `difficulty` 属于**调度分拣**（与现行 `activity`/`taskType` 同级），严禁借标签字段输出技术方案、架构设计或实现步骤。

---

## 3. 约束（Constraints）

1. **仓库硬约束（[CONSTRAINTS.md](../../_ledger/CONSTRAINTS.md)）**：
   - 外壳几何：`TitleBar 32px` · `ProjectRail 56px` · `ProjectSidebar 268px` · `WorkspaceOutlet ≥340px` · `RightDock 382px (340..680px)` · `UtilityRail 40px` · `BottomStatusBar 26px`（右侧收口订阅额度 CD 圆盘与铃铛）。
   - 设置中心：维持 4 组 12 分类（`StudioSettingsView.tsx`），本方案重构智能体组下的 `models`（「CLI 与模型」），并与 `quotas`（「额度与订阅」）去重协同。
   - 移动端 `390×844`：维持 4-Tab 底栏（总览 / 项目 / 拍板 / 我的）+ `26px` 细条；Dialog 自动降级 Sheet；触控操作不依赖 hover。
   - 外置盘隔离：所有构建/测试/数据与临时产物写入 `/Volumes/FData`（`TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio`、`STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData`）。
   - 数据库迁移唯一性：经核实 `apps/server/src/db/migrations/` 最新迁移为 `045_org_thread_group_settings.sql`，`scripts/check-migrations.mjs` 强制 3 位递增唯一前缀，因此下一个迁移编号为 **`046_model_pool_tag_dispatch.sql`**。
   - TDD 门禁：未来实现严格执行 Red → Green → Refactor，且每次代码提交前保持 `.gamestudio/gate.json` 与全量 `build / typecheck / test / verify-ui-v3-visual.mjs / verify:ui-real` 全绿。
   - 总控角色边界：保持 `@gamestudio/protocol` 中 `auditCoordinatorBoundary` 结构性校验不回退。
2. **协议与现行代码基线约束**：
   - `scheduling_tickets` 已存在列：`activity_id`、`task_difficulty`、`required_capabilities_json`、`dispatch_decision_json`（由 `036_capability_dispatch_catalog.sql` 添加），可无缝复用存储 v3 标签与决策回执。
   - `packages/protocol/src/capability-dispatch.ts` 中 `ModelCapabilityId` 已支持内置词表 + `ext:<pluginId>:<cap>`，且 `EffectiveModelCatalogEntry` 已预留 `capabilityTiers`。
   - `apps/server/src/scheduling/acp-provider-registry.ts` 已具备 `detectOpenCodeLocalAuthAndConfig()` 本地鉴权探测能力与 `registerCapabilityDiscoveryHook()` 动态能力源注册钩子。

---

## 4. 备选方案对比与选型结论（Approaches Considered）

| 方案 | 核心机制 | 优点 | 缺点 / 风险 | 结论 |
| :--- | :--- | :--- | :--- | :--- |
| **方案 A（选定）：「我的模型池」显式准入 + 偏好顺序 + 组合标签与难度动态匹配（v3）** | 一张扁平的「我的模型池」有序列表（每模型标整体难度 + 标签 + 可选单项难度覆写）+ 全局 `dispatchBias`；运行时按 `requiredTags ∩ difficulty` 严格在池内过滤并按偏好顺序择优与回退 | 极简直观（1 份列表替代 4 层配置）；自然支持任意多标签组合与自定义标签；天然根绝池外模型误选；单点偏好排序同时决定主力与完整回退链；前后端共享纯核心解析器 | 无法针对「不同标签组合」单独指定完全相反的偏好顺序（可通过单项 `tagTiers` 难度覆写覆盖绝大多数场景，如需要极罕见特例也可通过单次显式指定解决） | **已选定** |
| **方案 B：条件规则表（Predicate Rule Table）** | 维护多条 `if requiredTags ⊇ X && difficulty == Y → 选用 M` 规则 | 理论表达力极强，可给每种组合写独立模型链 | 标签数上升时规则呈组合爆炸；规则重叠时优先级极难理解和调试；本质上退化为另一种更难维护的活动路由表，违背「做减法」初衷 | 放弃 |
| **方案 C：修补 v2 四层架构** | 在现有 v2 上新增第 6 条梯队 `video_generation:any`、修复 `enabled=false` 仍显示「已覆写」Bug、给目录增加默认禁用开关 | 改动面最小，测试迁移成本最低 | 保留了 4 层冗余心智模型；同一个多模态模型仍需手工往多个梯队重复填；仍无法支持任意标签组合与自定义标签（`3D`/`音频`）；未解决“按难度选择生视频模型”诉求 | 放弃 |

**选型结论**：采用 **方案 A**。它以最少的概念数量（池子、顺序、标签、难度）完整解决 Owner 全部痛点，同时把 v2 中最容易出错的“默认全启用”“重复填梯队”“`enabled=false` 状态撕裂”一次性根除。

---

## 5. 数据模型、协议 Schema（v3）、数据库迁移与 HTTP API

### 5.1 能力标签词表（`packages/protocol/src/capability-dispatch.ts`）

保留原导出名 `ModelCapabilityId` 兼容既有导入，并新增清晰别名 `CapabilityTagId = ModelCapabilityId`：

- **9 项内置受控标签（`BuiltinModelCapabilitySchema`）**：

| Tag ID | 中文短标签 | 适用场景示例 |
| :--- | :--- | :--- |
| `text` | `读文档/文本` | 读文档、摘要、策划整理、文案润色、进度汇总 |
| `reasoning` | `深度决策/推理` | 架构权衡、根因排查、盲审、复杂数值与系统决策 |
| `coding` | `编码` | 多文件代码实现、重构、脚本工具、单元测试 |
| `vision` | `视觉理解` | 界面截图读图、设计稿还原、视觉 QA 盲审 |
| `image_generation` | `生图` | 原画、图标、立绘、贴图、精灵图素材生成 |
| `video_generation` | `生视频` | **（新增）**宣传片镜头、动效参考视频、过场视频素材生成 |
| `tool_calling` | `工具调用` | MCP / CLI 函数调用、结构化调度与多步工具协作 |
| `long_context` | `长上下文` | 大型代码库通读、长文档/长对话上下文分析 |
| `fast_low_cost` | `轻量快速` | 高并发、低延迟、省流量的轻量辅助与快答任务 |

- **用户自定义标签**：
  ```ts
  export const CUSTOM_CAPABILITY_RE = /^custom:[\p{L}\p{N}_-]{1,40}$/u;

  export const CustomCapabilityTagDefSchema = z.object({
    id: z.string().trim().regex(CUSTOM_CAPABILITY_RE), // 例如 "custom:3d"、"custom:音频"
    label: z.string().trim().min(1).max(20),            // 例如 "3D"、"音频"
    description: z.string().trim().max(120).optional(),
    createdAt: z.number().int().optional(),
  });
  ```
  - 用户输入标签名称（如 `"3D"` 或 `"音频"`）时，前端与服务端统一规范化为 `id = "custom:" + label.trim().toLowerCase().replace(/\s+/g, "-")`，上限 **32 个**自定义标签；
  - 保留原有插件扩展前缀 `EXT_CAPABILITY_RE = /^ext:[a-z0-9._-]+:[a-z0-9._-]+$/i` 不变；
  - 删除某个自定义标签定义时，同步从所有 `entries[].tags` 与 `entries[].tagTiers` 中剔除该引用。

- **CLI / 执行器能力词表（`ProviderCapabilityIdSchema`）**：
  - 在现有 7 项（`acp_image_input`, `workspace_edit`, `mcp_tools`, `effort_control`, `in_session_switch`, `native_image_gen`, `multi_pool_quota`）基础上新增 **`"native_video_gen"`**（供挂载视频生成 MCP/CLI 工具的插件或未来具备内置视频工具的 ACP CLI 声明）。

### 5.2 内置模型家族推断规则补强（`BUILTIN_MODEL_FAMILY_RULES`）

在 `packages/protocol/src/capability-dispatch.ts:438-619` 既有规则前/中补充以下确定性规则（保持未知新模型保守默认不变）：

1. **DeepSeek Flash / Lite / Fast 规则**（置于通用 `deepseek` 规则之前）：
   - 匹配：`/deepseek[-_.]?(?:v\d+(?:\.\d+)?[-_.])?(?:flash|lite|fast|mini)/i`
   - 推断：`defaultTier: "low"`, `capabilities: ["text", "coding", "tool_calling", "fast_low_cost"]`, `contextWindowK: 128`（**明确不含 `reasoning` 与 `vision`**）。
2. **原生生视频模型家族规则**（置于通用关键词规则之前）：
   - 匹配高阶变体：`/(?:veo[-_.]?3|sora[-_.]?2|kling.*pro|runway.*gen[-_.]?4|wan[-_.]?2\.\d+[-_.]?pro).*/i` → `defaultTier: "high"`, `capabilities: ["video_generation", "vision"]`, `contextWindowK: null`
   - 匹配常规视频模型：`/(?:veo|sora|kling|runway|luma|wan[-_.]?(?:2|video)|seedance|hailuo|minimax[-_.]?video|pika|vidu)/i` → `defaultTier: "medium"`, `capabilities: ["video_generation", "vision"]`, `contextWindowK: null`
   - 注：若某款 Gemini 模型（如 `gemini-2.5-flash` 或 `gemini-3-pro`）被 ACP 探测上报了 `video_generation` 或由 Owner 手动勾选了 `生视频` 标签，则遵循 `builtin < acp_probe < manual` 三层合并原则直接生效。
3. **ACP 探测与鉴权状态透传（`acp-provider-registry.ts`）**：
   - `normalizeProbedModelCapabilityToken()`（L157）补充识别 `"video"`, `"video_gen"`, `"video_generation"`, `"video-generation"` → `"video_generation"`；
   - `EffectiveModelCatalogEntry` 新增可选 `authStatus: "authenticated" | "unauthenticated" | "unknown"`：v3 直接复用 `detectOpenCodeLocalAuthAndConfig()` 探测 `opencode2`（`apps/server/src/scheduling/acp-provider-registry.ts:571,2039-2050`），其余非 OpenCode CLI 报告 `"unknown"`（不扩大到多 CLI 凭据逆向探测）；「全部已探测模型」筛选条提供 **`隐藏未鉴权`**（仅剔除 `authStatus === "unauthenticated"`，保留 `"authenticated"` 与 `"unknown"`，避免误隐藏 Antigravity/Claude/Codex）；
   - 未知/私有新模型维持保守默认：`medium + ["text", "coding", "tool_calling"]`（不含 `vision` / `image_generation` / `video_generation`）。

### 5.3 核心配置 Schema：`ModelPoolConfig`（v3）

```ts
export const DispatchBiasSchema = z.enum(["balanced", "quality", "economy"]);
export type DispatchBias = z.infer<typeof DispatchBiasSchema>;

export const ModelPoolEntrySchema = z.object({
  providerId: z.string().trim().min(1).max(120),
  modelId: z.string().trim().min(1).max(200),
  /** 入池模型的默认推理强度偏好（运行时按模型 supportedEfforts 自动对齐） */
  defaultEffort: z.string().trim().max(40).nullable().optional(),
  /** 整体难度档位覆写（未填时自动跟随 builtin 推断；free 模型入池时默认映射为 low 并保留 isFreeTier 标记） */
  tier: TaskDifficultySchema.optional(),
  /** 标签清单覆写（未填时自动跟随 builtin ∪ acp_probe 推断） */
  tags: z.array(ModelCapabilityIdSchema).max(32).optional(),
  /** 可选：单项标签难度覆写（如某模型整体 medium，但 text=low、video_generation=high） */
  tagTiers: z.record(z.string().min(1).max(80), TaskDifficultySchema).optional(),
  /** 是否允许该模型借用所属 CLI 宿主自带/插件挂载的生图或生视频工具（默认 true） */
  allowCliMediaTools: z.boolean().optional(),
  /** 可选备注（例如 "主力偏爱" / "仅简单文档"） */
  note: z.string().trim().max(120).optional(),
  /** 入池时间戳（毫秒） */
  addedAt: z.number().int().optional(),
});
export type ModelPoolEntry = z.infer<typeof ModelPoolEntrySchema>;

export const ModelPoolConfigSchema = z.object({
  /** 数组顺序即为 Owner 个人优先级（index 0 最高，同时决定主力与回退顺序），唯一键 `${providerId}::${modelId}` */
  entries: z.array(ModelPoolEntrySchema).max(64).default([]),
  /** 个人偏好家族列表（例如 ["gemini"]），用于一键置顶排序与新模型入池智能插位 */
  preferredFamilies: z.array(z.string().trim().min(1).max(40)).max(8).default([]),
  /** 用户自定义标签定义 */
  customTags: z.array(CustomCapabilityTagDefSchema).max(32).default([]),
  /** 全局偏好：均衡推荐 / 质量优先 / 省流优先 */
  dispatchBias: DispatchBiasSchema.default("balanced"),
  /** 可选：固定总控会话使用的模型（为 null 时自动从模型池中按 [text, tool_calling] + medium 选择） */
  pinnedCoordinator: z
    .object({
      providerId: z.string().trim().min(1).max(120),
      modelId: z.string().trim().max(200).default(""),
      effort: z.string().trim().max(40).optional(),
    })
    .nullable()
    .optional(),
  /** 新探测模型策略：v3 默认仅留在「全部已探测模型」，由 Owner 显式加入 */
  newModelPolicy: z.literal("catalog_only").default("catalog_only"),
});
export type ModelPoolConfig = z.infer<typeof ModelPoolConfigSchema>;
```

**联合有效能力判定规则（按单个入池模型解析）**：

- `effectiveVision`:
  - `"native"`：模型标签含 `vision` **且** CLI 具备 `acp_image_input`
  - `"file_fallback"`：模型标签含 `vision` **且** CLI 不具备 `acp_image_input` 但具备 `workspace_edit`
  - `"none"`：其他
- `effectiveImageGen`:
  - `"native_model"`：模型标签含 `image_generation`
  - `"cli_tool"`：`allowCliMediaTools !== false` **且** CLI 具备 `native_image_gen`
  - `"none"`：其他
- `effectiveVideoGen`:
  - `"native_model"`：模型标签含 `video_generation`
  - `"cli_tool"`：`allowCliMediaTools !== false` **且** CLI 具备 `native_video_gen`
  - `"none"`：其他

**「恢复自动识别」语义**：对某入池条目将 `tier`、`tags`、`tagTiers` 设为 `undefined`，即无损回到自动推断结果，同时**保留它在池中的优先级位置与 `defaultEffort`**。

**模型家族提取辅助（`extractModelFamily`）**：用于 `preferredFamilies` 与「全部已探测模型」筛选条，统一从 `modelId` 归类（`gemini`, `claude`, `gpt`, `deepseek`, `qwen`, `glm`, `kimi`, `minimax`, `video`, 或前缀词）。

### 5.4 `DispatchRequest`、`DispatchDecisionRecord` 与 `ExecutionModelSource` 扩展

保持对历史 `scheduling_tickets.dispatch_decision_json` 的完全解析兼容：

- **`DispatchRequestSchema`**：
  - `activity`: 改为 **`.optional()`**（仅作历史兼容输入与日志归档标签）；
  - 新增 `requiredTags?: CapabilityTagId[]`（解析时与旧 `requiredCapabilities` 取并集）；
  - 新增 `preferredTags?: CapabilityTagId[]`（与旧 `preferredCapabilities` 取并集）；
  - `difficulty?: TaskDifficulty`（缺省 `"medium"`）；
  - `contextHints` 新增可选 `allowedProviders?: string[]`（仅供单次调用显式收窄，不再有静态 8 行活动配置）。
- **`DispatchSkipReasonSchema` 新增枚举**：
  - `"not_in_pool"`（模型未加入「我的模型池」——硬拦截，绝不选中）
  - `"missing_required_tag"`（缺少请求的必需标签，如 `video_generation` 或 `custom:3d`）
  - `"below_difficulty_floor"`（模型对应标签的有效难度低于任务难度）
  - `"upward_borrow_disabled"`（当前已关闭向上借档且无精确难度匹配）
  - `"context_window_too_small"`（预估上下文超过模型已知窗口）
  - 保留原有枚举（`provider_unavailable`, `model_disabled`, `pool_cooldown`, `budget_exceeded`, `visited_pool`, `same_pool`, `missing_model_capability`, `missing_cli_capability`, `free_tier_blocked`, `below_tier_floor`, `not_heterogeneous`）确保历史记录反序列化零报错。
- **`DispatchSelectionSourceSchema` 新增枚举**：
  - `"pool_exact_match"`（池内精确匹配标签与难度）
  - `"pool_upward_borrow"`（池内同标签向上借档）
  - `"pool_quality_bias"`（质量优先策略命中高阶档）
  - `"pool_economy_fast"`（省流优先策略命中轻量快速标签）
  - `"pool_retry_effort_bump"`（高难重试同模型提升推理强度）
  - `"stopped_pool_empty"`（「我的模型池」为空，已止损）
  - 保留既有枚举（含 `explicit_override`, `same_cli_same_model_pool`, `cross_cli_same_model`, `stopped_no_qualified` 及 v2 历史值）。
- **`DispatchDecisionRecordSchema` 新增字段（全部可选以兼容旧数据）**：
  - `selected.poolRank?: number`（0-based，UI 展示 `#1`、`#2`）
  - `selected.videoGenVia?: "native_model" | "cli_tool"`
  - `selected.videoGenSource?: string`
  - `effectiveRequirement.requiredTags?: CapabilityTagId[]`
  - `effectiveRequirement.dispatchBias?: DispatchBias`
  - `effectiveRequirement.poolSize?: number`
  - `effectiveRequirement.activity` 改为可选
  - `actionHint?: "add_models_to_pool" | "add_tag_model" | "clear_cooldown" | "enable_upward_borrow"`
  - `unpooledMatchingCount?: number`（无匹配时告知「全部已探测模型中有 N 个符合条件但尚未加入池子」）
  - `fallbackPreview`: 最多返回 **5 个**（按不同 `quotaPoolKey` 去重），每项新增可选 `poolRank?: number`、`effectiveTier?: NonFreeModelTier`、`selectionBand?: "exact" | "upward" | "economy_fast"`。
- **`ExecutionModelSourceSchema`（`packages/protocol/src/execution-trace.ts`）**：
  - 新增 `"model_pool_dispatch"` 与 `"pool_upward_borrow"`，保留全部既有值。

### 5.5 数据库迁移（`apps/server/src/db/migrations/046_model_pool_tag_dispatch.sql`）

仅需单条非破坏性加列语句，完全复用 `036` 已有列，零冗余、零重建表：

```sql
-- GameStudio 升级迁移 046：v3「我的模型池 + 个人偏好 + 组合标签与难度动态调度」
ALTER TABLE studio_settings ADD COLUMN model_pool_json TEXT NOT NULL DEFAULT '{}';
```

- `studio_settings.dispatch_schema_version` 语义扩展为 `1 | 2 | 3`（v3 保存后写入 `3`）；
- `scheduling_tickets.required_capabilities_json` 直接复用存放 `requiredTags` 数组（包括 `video_generation` 与 `custom:*`）；
- `scheduling_tickets.task_difficulty` 与 `dispatch_decision_json` 直接复用；`activity_id` 允许为空字符串（兼容只传 `requiredTags` 的新工单）。

### 5.6 HTTP API 演进（`apps/server/src/http/routes/dispatch.routes.ts`）

| 路由 | 变更内容 | 鉴权与兼容性 |
| :--- | :--- | :--- |
| `GET /api/runtime/model-catalog?refresh=1` | 新增返回 `dispatchSchemaVersion: 1 \| 2 \| 3`、`modelPool: ModelPoolConfig`、`seededHint?: "migrated_from_v2" \| "auto_cold_start" \| null`、**实时运行态快照** `cooldowns: QuotaPoolCooldown[]`、`poolBufferExhaustedKeys: string[]`、`dailyBudgetExceeded: boolean`（供前端 `DispatchTagSandboxBar` 零延迟实现与 `/simulate` 完全一致的结果），以及每个 `models[]` 条目的 `inPool`, `poolRank`, `isFreeTier`, `authStatus`, `effectiveVideoGen` | `userGuard`；保留 `providers` / `overrides` / `dispatchPreset` / `capabilityPools` / `activityRouting` 兼容键 |
| `PATCH /api/studio/settings` | `UpdateStudioSettingsSchema`（L91）支持 `dispatchSchemaVersion: z.union([z.literal(1), z.literal(2), z.literal(3)])` 与 `modelPool: ModelPoolConfigSchema.optional()`；保存 `modelPool` 时自动写入 `dispatch_schema_version = 3` 并同步 `dispatch_preset` ← `dispatchBias`、`worker_*` ← 池内首个满足 `[coding]` 的健康模型。**防误清线程覆写保护**：`apps/server/src/services/dispatcher-service.ts:1181-1190` 仅在 `dispatcher_*` 变更时清理匹配旧全局总控的 `project_dispatch_threads` 快照并触发 `pendingCoordinatorSwitches`，因此**仅当 `modelPool.pinnedCoordinator` 本身发生变化时**才同步 `dispatcher_*` 列；拖拽排序、增删池模型或改标签绝不覆盖 `dispatcher_*` | `governance_manage` |
| `PATCH /api/runtime/model-catalog` | **v3 单一真相源兼容适配器**：`dispatch_schema_version === 3` 时不再写入已废弃的 `model_catalog_overrides_json`（原表列仅作只读留档，消除双写冲突）。若目标 `(providerId, modelId)` **已在池内**：将 `capabilities`→`tags`、`defaultTier`（`free`→`low`）→`tier`、`capabilityTiers`→`tagTiers`、`enabled: false`→移出 `modelPool.entries`，`null` 重置→清空该条目的 `tags/tier/tagTiers` 覆写但保留池内顺序。若目标**不在池内**：遵守 `newModelPolicy: "catalog_only"` 绝不自动入池，原样返回 `200` 及 `ignoredUnpooledKeys: string[]` | `governance_manage` |
| `POST /api/studio/dispatch/simulate` | `SimulateDispatchBodySchema`（L145）中 `activity` 改为 `.optional()`；新增 `requiredTags`, `preferredTags`, `needsWorkspaceEdit`, `modelPoolOverride`（支持前端试筛条预览未落盘态），并保持 `simulateCooledPools`, `visitedPools`, `dailyBudgetExceeded`, `hasImages`, `phase` | `userGuard` |

---

## 6. 动态选模与回退算法（Pure Core · 6 步确定性流水线）

将纯函数 **`resolveModelPoolDispatch(request, env)`** 放在 `packages/protocol/src/capability-dispatch.ts`，同时被后端 `CapabilityDispatchResolver` 与前端顶部「组合标签试筛条」调用。

### 6.1 Step 1：需求装配与前置止损

1. **标签合成**：`requiredTags = unique(request.requiredTags ∪ request.requiredCapabilities)`。
   - 若为空，才回落从 `request.activity` / `legacyTaskType` / 文本启发式推导（含 `video_generation` 正则：命中 `生视频 / 生成视频 / 宣传片 / 过场视频 / video_gen`，且排除纯代码关键词 `video player / ffmpeg / codec / h264 / mp4`）。
2. **运行时信号注入**：
   - `contextHints.hasImages === true` → 若非 `allowTextFallbackForImages: true`，自动将 `"vision"` 加入 `requiredTags`，并在 `preferredCliCapabilities` 加入 `"acp_image_input"`；
   - `contextHints.estimatedContextTokens >= 150_000` → 将 `"long_context"` 加入 `preferredTags`；
   - `phase === "retry_escalate"` → 记录 `originalDifficulty`，并将有效目标难度升一档（`low → medium → high`）。
3. **快速止损检查**：
   - `phase === "quota_failover" && !policy.enabled` → 止损；
   - `phase === "quota_failover" && handoffCount >= maxHandoffHops` → 止损；
   - `dailyBudgetExceeded === true` → 止损；
   - `modelPool.entries.length === 0` → 返回 `resolved: false`, `selectionSource: "stopped_pool_empty"`, `actionHint: "add_models_to_pool"`。

### 6.2 Step 2：严格池内准入与硬过滤

1. **池外模型硬隔离**：扫描全部已探测模型，凡不在 `modelPool.entries` 中的模型直接计入 `skippedCandidates`（`reason: "not_in_pool"`），并额外统计 `unpooledMatchingCount`（有多少池外模型本来满足本次 `requiredTags`，仅用于无匹配时的友好引导，**绝不参与候选排序**）。
2. **按池顺序 `poolRank = 0..N-1` 逐个校验硬条件**：
   - **CLI 可用性**：`provider.available === true` 且符合可选 `contextHints.allowedProviders`。
   - **限额防环与冷却**：`quota_failover` 时跳过 `same_pool`；跳过 `visitedPools`；跳过处于 `cooldowns` / `extraCooledPools` 或低于 `safetyBufferPercent` 的池。
   - **CLI 必需能力**：校验 `requiredCliCapabilities`（如 `mcp_tools`、`workspace_edit`）。
   - **组合标签交集（AND 语义）**：逐项校验 `requiredTags` 全部满足：
     - `vision` → `effectiveVision !== "none"`
     - `image_generation` → `effectiveImageGen !== "none"`
     - `video_generation` → `effectiveVideoGen !== "none"`
     - 其余内置/自定义/扩展标签 → `effectiveTags.includes(tag)`
   - **上下文窗口保护**：若传入 `estimatedContextTokens` 且模型已知 `contextWindowK`，若 `estimatedContextTokens > contextWindowK * 1000` → `context_window_too_small`。
   - **有效难度计算（核心公式）**：
     ```ts
     const AUXILIARY_NON_TIER_TAGS = new Set(["tool_calling", "long_context", "fast_low_cost"]);
     const domainTags = requiredTags.filter(
       (t) => !AUXILIARY_NON_TIER_TAGS.has(t) && t !== "text",
     );
     const tierEvalTags = domainTags.length > 0 ? domainTags : requiredTags;
     const effectiveTier: TaskDifficulty =
       tierEvalTags.length > 0
         ? tierEvalTags
             .map((t) => entry.tagTiers?.[t] ?? entry.tier)
             .reduce((min, cur) => (tierRank(cur) < tierRank(min) ? cur : min))
         : entry.tier;
     ```
     *设计依据*：辅助标签（如 `工具调用`、`长上下文`）及兜底 `text` 不拉低领域标签的真实强度；当请求同时包含多个领域标签（如 `["coding", "video_generation"]`）时，取最弱项（短板原理），确保不会把不擅长其中某一项的模型派去硬扛高难任务。
   - **免费档底线保护**：若该模型原始推断为 `free`（`isFreeTier === true`）且 Owner 未在池中显式指定 `entry.tier`，当 `difficulty !== "low"` 且 `policy.strictCapabilityFloor` 时 → `free_tier_blocked`。
   - **难度底线保护（关键修正）**：当 `policy.strictCapabilityFloor === true` 且 `tierRank(effectiveTier) < tierRank(difficulty)` → `below_difficulty_floor`。**v3 刻意移除 v2 对原生生图模型的底线豁免**，因为 Owner 明确要求“当池内有两个 `生视频`（或 `生图`）模型分别对应不同难度时，必须按当前任务难度精确选中对应模型”。
   - **向上借档开关**：当 `allowUpwardBorrow === false` 且 `tierRank(effectiveTier) > tierRank(difficulty)` 时（注意：若 `dispatchBias === "quality"` 且用户主动选择质量优先，在 UI 中明确提示 `quality` 会将 `medium` 任务优先升档到 `high`；若用户显式关闭 `allowUpwardTierBorrow`，则除 `retry_escalate` 外严格拒绝高档模型 → `upward_borrow_disabled`）。
   - **异构约束（仅限盲审/会诊传入 `heterogeneousFrom`）**：在通过上述硬过滤的**池内候选**中执行 3 级放宽：`不同 CLI 且不同模型家族` → `不同 CLI` → `不同模型家族`；被排除者记 `not_heterogeneous`。

### 6.3 Step 3：限额切池同款接力（严格池内）

仅在 `phase === "quota_failover"` 且存在 `currentTarget` 时触发：

- **F1（同 CLI 同款换池）**：若 `policy.preferSameCli`，在**池内合格候选**中优先找同 `providerId`、不同 `quotaPoolKey`、同 `canonicalModelId` 的条目。
- **F2（跨 CLI 同款接力）**：若 `policy.autoSameModelCrossProvider`，在**池内合格候选**中优先找不同 `providerId`、同 `canonicalModelId` 的条目（例如 `antigravity/gemini-3-pro` 冷却 → 接力至**已入池的** `opencode2/google-ai-plan/gemini-3-pro`）。
- **铁律**：即使另一家 CLI 探测到了同款模型，只要它不在「我的模型池」中，就**绝不**自动接力。

### 6.4 Step 4：分档带 + 个人偏好排序

1. **显式指定（`initial` / `manual_handoff`）**：若传入 `explicitOverride`，**在 Step 2 池隔离过滤之前**独立从全量已探测目录中查找目标模型（因此可合法绕过 `not_in_pool` 与 `dispatchBias` / `below_difficulty_floor` / `upward_borrow_disabled` 偏好档位带，尊重用户手动点名）：
   - 仍校验硬性运行条件：CLI 可用、未冷却/未超预算、且满足硬模态标签（`vision` / `image_generation` / `video_generation`）。
   - 若满足 → 直接命中返回 `explicit_override`。
   - 若不满足且 `strictExplicitOverride === true` 或 `phase === "manual_handoff"` → 立即止损 `resolved: false`（绝不静默丢图或降级）。
   - 若不满足且 `strictExplicitOverride` 为假/省略 → 记录跳过原因后继续走 Step 2–4 从「我的模型池」内择优回退（绝不强跑已离线/冷却/缺硬模态的模型）。
2. **高难重试同模型升 `effort`**：若 `phase === "retry_escalate"` 且 `originalDifficulty === "high"`，当前池内高难模型健康且支持更高 `supportedEfforts`，优先原地升档推理强度并返回 `pool_retry_effort_bump`；否则从本轮候选中排除当前失败模型再走分档带（避免原地死循环）。
3. **按 `dispatchBias` 构造分档带（Band Order）**：
   - **`balanced`（默认）**：精确难度 → 高一档 → 最高档（例：`low` → `[low, medium, high]`；`medium` → `[medium, high]`；`high` → `[high]`）。
   - **`quality`**：`medium` 任务优先升至 `high` 再回落 `medium`（`[high, medium]`）；`low` 仍保持 `[low, medium, high]`（避免用最贵模型刷读文档）；`high` 为 `[high]`。
   - **`economy`**：在每个难度带内（仍保持精确难度优先于向上借档），先排包含 `fast_low_cost` 标签的模型，再排不含该标签的模型。
4. **同带内决胜排序（唯一真相源）**：
   1. 若 `hasImages === true`：`effectiveVision === "native"` 优先于 `"file_fallback"`；
   2. **Owner 的「我的模型池」顺序 `poolRank` 升序（`0, 1, 2, ...`）**。
   - 取消 v2 中令人难以预测的剩余额度百分比/能力个数加减分黑盒，让结果 100% 符合 Owner 排列的顺序（额度健康保护已在 Step 2 冷却/安全缓冲中完成）。

### 6.5 Step 5：推理强度对齐与回退链预览

- 按命中模型的 `supportedEfforts` 对齐 `entry.defaultEffort ?? difficultyDefaultEffort(difficulty)`（无 `supportedEfforts` 时置 `null`）。
- 从剩余合格池内候选中按同样排序规则抽取最多 **5 个**（按 `quotaPoolKey` 去重）填入 `fallbackPreview`，供 UI 试筛条与协作网完整展示回退链。

### 6.6 Step 6：可执行止损提示（`resolved: false`）

按根因生成精准中文 `reasonSummary` + `actionHint`：

- 池为空 → `actionHint: "add_models_to_pool"`（「我的模型池为空，请先从全部已探测模型加入至少 1 个模型」）
- 无匹配标签组合 → `actionHint: "add_tag_model"`（若 `unpooledMatchingCount > 0`，明确提示「当前池内无满足 `[生视频]` 的模型；全部已探测模型中有 2 个匹配模型，可前往加入」）
- 池内匹配模型全部冷却/已试 → `actionHint: "clear_cooldown"`
- 关闭了向上借档导致无精确匹配 → `actionHint: "enable_upward_borrow"`
- 达到每日预算上限 → 提示前往「额度与订阅」调整

### 6.7 典型演算示例（5 个 Worked Examples）

假设 Owner 的「我的模型池」与偏好顺序如下（`preferredFamilies: ["gemini"]`, `dispatchBias: "balanced"`, `allowUpwardTierBorrow: true`, `strictCapabilityFloor: true`）：

| 排名 | 模型（CLI） | 整体难度 | 标签（单项难度覆写） |
| :--- | :--- | :--- | :--- |
| `#1` | `Gemini 3 Pro` (`antigravity`) | `high` | `读文档, 深度决策, 编码, 视觉, 生图, 生视频(high), 工具, 长上下文` |
| `#2` | `Gemini 3 Pro` (`opencode2/google-ai-plan`) | `high` | `读文档, 深度决策, 编码, 视觉, 工具, 长上下文`（无原生生图/生视频工具） |
| `#3` | `Gemini 2.5 Flash` (`antigravity`) | `low` | `读文档, 编码, 视觉, 生图, 生视频(low), 工具, 长上下文, 轻量快速` |
| `#4` | `Claude Opus 4.5` (`antigravity`) | `high` | `读文档, 深度决策, 编码, 视觉, 工具, 长上下文` |
| `#5` | `DeepSeek Flash` (`opencode2`) | `low` | `读文档, 编码, 工具, 轻量快速` |
| 池外 | `Runway Gen-4` (`custom-media`) | `high` | `生视频, 视觉`（**`inPool: false`**） |

- **例 1：DeepSeek Flash 读文档 vs 复杂决策拦截**
  - 请求 A：`requiredTags: ["text"]`, `difficulty: "low"` → 合格候选为 `[#3 Gemini 2.5 Flash (low), #5 DeepSeek Flash (low)]`（精确带）+ `#1/#2/#4`（向上借档带）。若 Owner 把 `#5 DeepSeek Flash` 拖到 `#3` 前（或在 `economy`/只保留 DeepSeek 读文档），则 `#5` 胜出；默认上表顺序下 `#3` 先胜出、`#5` 为第二回退（同池去重后直接体现顺位）。
  - 请求 B：`requiredTags: ["reasoning"]`, `difficulty: "high"` → `#5 DeepSeek Flash` 在 Step 2 因 `missing_required_tag: reasoning` 被直接剔除；若用户强行手动给它加了 `reasoning` 标签但整体仍是 `low`，也会因 `below_difficulty_floor` 被拦截，绝不派去扛高难决策。
- **例 2：Gemini 生图**
  - 请求：`requiredTags: ["image_generation"]`, `difficulty: "medium"`。
  - Step 2：`#1`（`effectiveTier = high`）与 `#3`（`effectiveTier = low`，低于 `medium` 底线被跳过 `below_difficulty_floor`）；`#2/#4/#5` 无原生 `image_generation` 标签（若 `antigravity` CLI 含 `native_image_gen` 工具，则 `#4` 可走 `cli_tool` 通道；`opencode2` 无此工具被跳过）。
  - Step 4：精确 `medium` 带为空 → 向上借档带命中 `#1 Gemini 3 Pro`（`pool_upward_borrow`），并携带 `imageGenVia: "native_model"`；回退链展示 `#4`（若支持 `cli_tool`）。
- **例 3：两个生视频模型按难度区分（且拦截池外 Runway）**
  - 请求 A：`["video_generation"] + low` → `#3 Gemini 2.5 Flash (video_generation: low)` **精确命中胜出**，回退 `#1 Gemini 3 Pro (high)`；池外 `Runway Gen-4` 记为 `not_in_pool`。
  - 请求 B：`["video_generation"] + high` → `#3` 因 `tagTiers.video_generation = low < high` 被跳过（`below_difficulty_floor`），`#1 Gemini 3 Pro (video_generation: high)` **精确命中胜出**；`Runway Gen-4` 仍因 `not_in_pool` 被拦截。
  - 请求 C：`["video_generation"] + medium` → 若池内只有 `low` 与 `high` 两个视频模型：开启 `allowUpwardTierBorrow` 时借用 `#1 (high)`；关闭时清晰止损 `upward_borrow_disabled` 并提示可调整难度或加入 `medium` 视频模型。
- **例 4：个人偏好决胜（Gemini 优先于 Claude）**
  - 请求：`["reasoning", "coding"] + high`。
  - 精确带 `high` 合格：`#1 Gemini 3 Pro (antigravity)`、`#2 Gemini 3 Pro (opencode2)`、`#4 Claude Opus 4.5 (antigravity)`。
  - 因 `#1` 在池中排第 1 位，`#1` 胜出，回退预览依次为 `#2`（`opencode2/gemini-3-pro`）→ `#4`（`antigravity:3p` 的 `Claude Opus 4.5`）。如果 Owner 把 `#4` 拖到顶部，下一次派单立刻切换为 Claude 优先。
- **例 5：连续 429 冷却触发跨 CLI 同款接力与全灭止损**
  - 场景 A：任务运行在 `#1 antigravity/gemini-3-pro`，2 分钟内连续 ≥2 次 429 → `failure-recovery.ts` 触发 `antigravity:gemini` 5 分钟短冷却 → 发起 `phase: "quota_failover"` → Step 3 F2 命中池内同款 `#2 opencode2/google-ai-plan/gemini-3-pro`（`cross_cli_same_model`），若 `#2` 也冷却则顺位回退 `#4 antigravity:3p/Claude Opus 4.5`。
  - 场景 B：若 `["video_generation"] + high` 且 `antigravity:gemini` 冷却 → `#2` 与 `#4` 均无 `video_generation` 标签 → Step 6 返回 `resolved: false`, `actionHint: "clear_cooldown"`, `unpooledMatchingCount: 1`（提示池外有 `Runway Gen-4` 匹配），绝不误派去纯文本模型。

---

## 7. 上游全链路集成与向后兼容（Upstream Integration）

| 上游模块（已核实路径） | v3 改造内容 | 兼容策略 |
| :--- | :--- | :--- |
| `apps/server/src/scheduling/capability-dispatch.ts` | `CapabilityDispatchResolver` 内部对 `dispatchSchemaVersion === 3` 调用 `@gamestudio/protocol` 的 `resolveModelPoolDispatch()`；`resolveEffectiveDispatchSettings` 增加 `1/2 → 3` 懒迁移路径 | v1/v2 单元测试在显式传入旧配置时保持兼容，直至测试套件同步迁移 |
| `apps/server/src/scheduling/scheduling-orchestrator.ts` | 1) 项目总控（L7468-7584）与全局总控（L6710-6820）提示词及热会话提醒改为要求 `coord_route` / `global_coord_route` 输出 `requiredTags[]` + `difficulty`，并动态注入当前活跃的 `customTags`（id + 中文 label）与 `auditCoordinatorBoundary` 约束；2) 总控自身模型生命周期：**`pinnedCoordinator === null` 时**，仅在新开/冷启动总控会话或遇冷却/故障回退时从池内按 `["text", "tool_calling"] + medium` 动态择优，**不会**因用户在设置里拖拽排序或改标签而中断/热切已在跑的健康温会话；**`pinnedCoordinator` 已固定但 CLI 离线或冷却时**，沿用现行 `coordHop` 容灾路径（L6944-6980, L7612-7685）回退至池内健康模型（`["text", "tool_calling"] + medium`）；3) Explorer 固定发 `["reasoning"] + high`；4) 发射前预检（L9000-9060）与追单带图（`handleDeliverInputEffect`）沿用 `hasImages` 自动追加 `vision`；5) 视频生成执行契约提示词（是否同步建设插件级 `VideoGenCapabilityRegistry` 见 §10.3 待拍板项） | 保留旧 `taskType` / `activity` 字段可选透传 |
| `apps/server/src/scheduling/scheduling-mcp-gateway.ts` | `coord_route`（L945）、`global_coord_route`（L1231）、`worker_consult_peer`（L1722）、`worker_request_review`（L1742）、`worker_delegate_stage`（L1759）、`explorer_update_plan`（L1884）新增可选 `requiredTags: string[]`（与 `requiredCapabilities` 合并去重），并将 `activity` / `targetActivity` / `taskType` 标为历史兼容可选参数。**未知/已删自定义标签校验**：若 `coord_route` / `global_coord_route` 传入未在 `modelPool.customTags` 中定义的 `custom:*` 标签，MCP 网关**立即返回结构化参数错误并回显当前有效 `customTags` 列表**，让总控同轮纠错重试（避免创建必然卡死的工单）；工单创建后若 Owner 中途删标签，派单时仍按 `missing_required_tag` 安全止损 | 任何老版本提示或脚本仍传 `activity`/`taskType` 时自动按映射表转为默认 `requiredTags` |
| `apps/server/src/services/routing-and-skills-service.ts` & `apps/server/src/scheduling/scheduling-engine.ts` | `resolveWorkerRouting()`（L281）在 `dispatchSchemaVersion === 3` 或传入 `requiredTags` 时直走 v3 `ModelPoolResolver`；`scheduling_tickets` 继续将解析出的 `requiredTags` 写入 `required_capabilities_json`，将回执写入 `dispatch_decision_json` | 保留 `activity_id` 可空兼容写入 |
| `apps/server/src/scheduling/merge-escalation-router.ts` | L1 合并与冲突升档统一在 `myModelPool` 内求解（`["coding", "reasoning", "tool_calling"]`，常规 `medium` → 升档 `high` + effort 升档 + 优先异构家族），移除直接读取旧 `tierT3Model` 的旁路 | 若池未初始化才退回旧路径 |
| `apps/server/src/scheduling/cross-cli-collaboration.ts` | `selectConsultPeer`、`selectHeterogeneousReviewer`、`selectDelegateTarget` 在 v3 下严格只在 `myModelPool` 内求解（传 `heterogeneousFrom` + 实际 `requiredTags` / `hasImages`） | 保持现有导出函数签名不变 |
| `apps/server/src/org/bot-turn-runner.ts` & `apps/server/src/org/gsorg-tool-executor.ts` | Bot 回合若未配置 `turnModelPrefs` 显式目标，则从 `myModelPool` 按 `["text", "tool_calling"] + low/medium` 动态取值；`org_dispatch_ticket` 支持透传可选 `requiredTags` + `difficulty` | 已有 `turnModelPrefs` / `dispatchPrefs.taskType` 保持生效 |
| `apps/web/src/components/onboarding/steps/RuntimeStep.tsx` | 引导完成时不再仅写 `dispatchPreset`，而是播种初始 `modelPool`（用户选中模型置 `#1`，并自动附带最多 3 个互补的已鉴权非免费模型，如轻量读文档、主力编码、视觉/生图），并在 `Settings` 中提示可随时调整 | `onRegisterBeforeNext` 保留 `dispatcher*` / `worker*` 同步写入 |
| `apps/web/src/components/composer/ComposerModelSelector.tsx` | 下拉顶置 **`自动（从我的模型池调度）`**，其次展示「我的模型池」成员，底部折叠「全部已探测模型（仅本会话临时指定）」 | 不影响显式覆盖单次会话的能力 |
| `apps/web/src/components/ExecutionTraceNetworkView.tsx` | 节点详情展示命中标签（`requiredTags`）、任务难度、池排名（`#1`）、新 `selectionSource` 中文标签（如 `池内精确匹配`、`池内向上借档`）与跳过原因摘要 | 旧 v1/v2 `dispatchDecision` 记录照常渲染 |
| `apps/web/src/lib/settings-catalog.ts` | 将搜索索引锚点替换为：`settings-tag-sandbox-section`、`settings-model-pool-section`、`settings-discovered-models-section`、`settings-global-dispatch-prefs-section` | 移除旧 3 个失效锚点（`preset`/`ladders`/`activity`） |

**旧 `activity` / `taskType` 兼容映射表（后端静默转换，UI 不再暴露 8 行表）**：

| Legacy `activity` | Legacy `taskType` | 默认转换 `requiredTags` | 默认 `difficulty` |
| :--- | :--- | :--- | :--- |
| `dispatch_coordinate` | — | `["text", "tool_calling"]` | `medium` |
| `explore_decide` | `design` | `["reasoning"]` | `high` |
| `code_build` | `coding` | `["coding", "tool_calling"]` | `medium` |
| `ui_visual` | `frontend_ui` | `["coding", "vision", "tool_calling"]` | `medium` |
| `verify_review` | `qa_verify` | `["reasoning", "coding"]` | `medium` |
| `merge_resolve` | `integration` | `["coding", "reasoning", "tool_calling"]` | `medium` |
| `image_create` | `art_audio`（显式生图） | `["image_generation"]` | `medium` |
| `quick_assist` | `docs_ops` | `["text"]` | `low` |

---

## 8. 设置中心 UI/UX 设计规范（Desktop `1440×900` + Mobile `390×844`）

### 8.1 页面整体架构（`CLI 与模型` · 3 段清爽结构）

彻底移除 `调度策略预设`、`CapabilityLaddersPanel`（5 条梯队）、`ActivityRoutingPanel`（8 行活动与“已覆写”逻辑），收敛为 3 个清晰分区：

1. **顶部：「组合标签试筛条」（`DispatchTagSandboxBar` · `id="settings-tag-sandbox-section"`）**
   - 紧凑吸顶/顶部卡片，内置 9 个标签 pill + 用户自定义标签 pill（多选 AND 交集）、右侧 `简单 | 中等 | 困难` 等宽分段器（`SegmentedControl`），附带两个轻量开关：`附带图片`、`模拟主选冷却`。
   - **实时预览输出**（直接运行 `@gamestudio/protocol` 同源 `resolveModelPoolDispatch()`，零等待）：
     - 第一行：**主选**（`#1 Gemini 3 Pro · Antigravity · 高阶 · 池内精确匹配`），以及最多 5 步**回退链**（`→ #2 Gemini 3 Pro (OpenCode) → #4 Claude Opus 4.5`）；
     - 可展开小按钮 `查看跳过原因（N）`：列表展示被跳过的池内模型（冷却中/缺标签/低于难度底线/池外未加入计数）及中文明细；
     - 底部保留轻量链接 `高级模拟…`（按需懒加载现有 `DispatchSimulatorDialog` 用于演练 `quota_failover`、`visitedPools`、`heterogeneousFrom` 与每日预算超限）。
2. **主体 A：「我的模型池」（`MyModelPoolPanel` · `id="settings-model-pool-section"`）**
   - 头部右侧操作区：`偏好家族` 快速排序按钮（例如 `Gemini 优先` 一键置顶全部 Gemini 家族并保存进 `preferredFamilies`）、`+ 自定义标签` 轻量内联弹层/输入行、计数小字（如 `5 个入池`，禁止 `5/24` 式旧计数芯片）。
   - 有序列表每行展示：
     - 左侧：拖拽手柄（桌面）+ 触控友好的 `↑` / `↓` / `置顶` 图标按钮（移动常驻可见，无 hover-only 隐藏）+ 等宽排名 `#1`（`tabular-nums`）；
     - 中间：模型名 + CLI 短名 + 异常/状态圆点（`≤8px`，如冷却琥珀点、CLI 离线红点、`free` 琥珀小徽章、`CLI 不支持传图` 提示）+ 能力标签 chip；
     - 右侧：整体难度 `StudioSelect`（`简单 / 中等 / 困难`，无原生 `<select>`）+ `编辑标签` 展开按钮 + `移出` 按钮（移除后弹出带 **撤销（Undo）** 的 Toast）。
   - **展开行编辑抽屉**（默认收起保持扫描清爽）：
     - 完整能力标签勾选（9 内置 + 所有自定义标签 + 一键新建标签）；
     - **可选「单项标签难度覆写（`tagTiers`）」**：逐个已勾选标签选择 `跟随整体 | 简单 | 中等 | 困难`；
     - 默认推理强度 `StudioSelect`（跟随模型实际 `supportedEfforts`）；
     - 开关：`允许借用 CLI 生图/生视频工具`；
     - 按钮：`恢复自动识别`（清空 `tags / tier / tagTiers` 覆写但保留池内排名）。
3. **主体 B：「全部已探测模型」（`DiscoveredModelsPanel` · `id="settings-discovered-models-section"`）**
   - 默认可折叠/页签切换（桌面默认展开紧跟「我的模型池」下方，移动端可采用分段页签 `我的池 | 全部探测` 降低滚动深度，并在池子为空时自动展开）。
   - 工具栏：搜索框 + CLI/家族快捷筛选 pill（`全部`, `Gemini`, `DeepSeek`, `Claude`, `Antigravity`, `OpenCode`, `未加入`, `隐藏未鉴权`）+ 能力筛选 + **`刷新探测`** 按钮。
   - 按 CLI 分组展示健康状态与 CLI 协议能力徽章（`传图`, `工作区`, `MCP`, `推理强度`, `热切`, `生图工具`, `视频工具`, `多池`）。
   - 模型行：展示模型名、原始 ID（等宽小字）、推断难度、推断标签、鉴权圆点、若为新探测模型显示中性 **`新发现`** 徽章（不自动入池），右侧一键 **`+ 加入池子`**（已在池中则显示 `✓ 在池中 #N`，点击可定位到上方池子行）。
4. **底部折叠：「全局调度偏好」（`GlobalDispatchPreferencesSection` · `id="settings-global-dispatch-prefs-section"`）**
   - 默认折叠，摘要行显示当前生效值（如 `均衡推荐 · 允许向上借档 · 跨 CLI 同款接力`）。
   - 展开项：
     - 调度倾向：`均衡推荐 | 质量优先 | 省流优先`（`SegmentedControl`）；
     - 开关：`严格难度底线保护`（禁止降级与默认拦截未抬档 free 模型；**不受**「额度与订阅」中 `启用限额自动回退` 开关禁用，因为对 `initial` / `retry_escalate` 同样生效）；
     - 开关：`同难度耗尽时允许向上借档`（同上，独立于 `启用限额自动回退` 总开关）；
     - 开关：`优先同 CLI 换池接力`（对应 Step 3 F1 `preferSameCli`，默认开启；若「额度与订阅」中关闭了限额自动回退总开关，则以小字提示「仅在启用限额自动回退时生效」）；
     - 开关：`同款模型跨 CLI 接力`（严格限定在池内同款；同上带小字提示，不硬禁用编辑）；
     - 开关：`连续 429 自动视同短冷却`（同上带小字提示，不硬禁用编辑）；
     - 选项：`固定总控模型`（默认 `自动从池内选择`，或选具体模型）。

### 8.2 与「额度与订阅」（`quotas`）分区职责去重

| 设置项 | 归属分区 | 说明 |
| :--- | :--- | :--- |
| 我的模型池、偏好排序、标签与难度、自定义标签、全部已探测模型 | `CLI 与模型` (`models`) | 唯一模型选择真相源 |
| 调度倾向（均衡/质量/省流）、向上借档、严格难度底线、优先同 CLI 换池、跨 CLI 同款接力、连续 429 短冷却、固定总控模型 | `CLI 与模型` (`models` 底部折叠) | 直接影响选模结果，紧贴试筛条实时可见 |
| 启用限额自动回退总开关、余量预警阈值（`safetyBufferPercent`）、订阅额度进度、当前限额冷却池列表与手动「解除冷却」、每日预算 USD | `额度与订阅` (`quotas`) | 聚焦额度消耗监控与预算熔断，底部放一条「前往调整模型池与调度偏好 →」快捷链接，**不再重复渲染**向上借档 / 优先同 CLI / 跨 CLI 接力 / 429 冷却开关 |

### 8.3 空态、异常态与即时自动保存

- **空池态**：显示简洁空态卡（「我的模型池为空，自动调度已暂停」）+ 一键按钮 **`一键加入推荐模型`**（选取已鉴权非免费主力/轻量/视觉/生图代表模型最多 4 个），底部「全部已探测模型」自动展开。
- **无匹配标签态（试筛条或运行报错）**：琥珀色细线提示卡（禁止大面积红/橙底块），例如「池内没有满足 `[生视频 · 困难]` 的模型；全部已探测模型中有 1 个匹配」+ 快捷按钮 **`去加入`**（自动滚动并填入筛选词）。
- **迁移提示条**：升级后首次进入「CLI 与模型」时，顶部显示可关闭的中性提示条：「已从旧版能力梯队迁入 N 个模型至「我的模型池」，原有 5 条梯队与 8 行活动设置已精简。」
- **CLI 离线 / 冷却 / 无传图警告**：仅用 `≤8px` 状态圆点（绿/琥珀/红）、`1px` 细线与短标签表达；CLI 暂未就绪的已入池模型仍保留在池中，不静默删除，并标注 `未就绪`。
- **即时自动保存**：零手动「保存」按钮；开关/排序/难度/标签/偏好变更乐观更新前端态并防抖（排序与标签切换 0–250ms，文本备注 400ms）发送 `PATCH /api/studio/settings`；失败时回滚至上一稳定快照并弹出 `Toast`。

### 8.4 Quiet 主题与移动端 `390×844` 规范

- 严格消费 `apps/web/src/lib/themes.ts` 中 `var(--gs-*)` 变量（默认 `studio-quiet-dark` / `studio-quiet-light`），组件内零硬编码 hex、零渐变大色块、零 `backdrop-filter`；
- 唯一主强调色为钢蓝（`--gs-accent` / `--gs-accent-text`），语义色（绿/琥珀/红）仅用于圆点、细线与短标签；
- **移动端 `390×844`**：
  - 「组合标签试筛条」标签 pill 横向滚动或紧凑换行，分段器占满宽度；
  - 采用顶部 `我的模型池 | 全部探测` 双段切换（`SegmentedControl`），避免长页面滚动迷失；
  - 每张池内模型卡保持两行紧凑布局：上行（`#N` + 模型名 + `↑`/`↓` + `移出`），下行（标签 chip + 难度 `StudioSelect` + `编辑`）；
  - 点击「编辑标签」与「+ 自定义标签」在 `<1024px` 下自动转为底部 `Sheet`；
  - 全屏零横向溢出，尊重 `env(safe-area-inset-*)` 与底部 `4-Tab` 栏 + `26px` 额度细条，不引入任何新原生插件。

---

## 9. 无损迁移计划（v2 → v3）、分期实施路线与验证策略

### 9.1 确定性无损迁移算法（`migrateV2ToV3ModelPool`）

触发方式：读取 `studio_settings` 时，若 `dispatch_schema_version < 3` 且 `model_pool_json` 为空对象，在内存中执行幂等懒迁移（不破坏旧列），直到用户在设置中做任意写操作或显式升级才落盘为 `dispatch_schema_version = 3`：

1. **未探测防护（防误存空池）**：若当前所有 CLI 均无可用模型列表（启动早期/离线），**仅在内存中保留旧配置的已知引用**，绝不自动把空数组写回数据库把用户池子清空。
2. **从 v2 配置按 7 级去重优先级播种 `entries[]`**（上限 64 条，同一 `${providerId}::${modelId}` 仅入池一次，首次命中的顺序决定初始排名）：
   1. `activityRouting.explore_decide.preferredTarget`（仅 `enabled !== false` 时）与 `capabilityPools["reasoning:high"]`
   2. `capabilityPools["coding:medium"]` 与 `activityRouting.code_build.preferredTarget`（仅 `enabled !== false`）
   3. `capabilityPools["vision:any"]` 与 `activityRouting.ui_visual.preferredTarget`（仅 `enabled !== false`）
   4. `capabilityPools["image_generation:any"]` 与 `activityRouting.image_create.preferredTarget`（仅 `enabled !== false`）
   5. `capabilityPools["text:low"]` 与 `activityRouting.quick_assist.preferredTarget`（仅 `enabled !== false`）
   6. 其余启用活动的 `preferredTarget`（`verify_review`, `merge_resolve`, `dispatch_coordinate`）
   7. 若从 v1 直接升级（`dispatch_schema_version === 1`）：先经既有 `migrateV1ToV2DispatchConfig()` 归一后再走 1–6。
   - **过滤规则**：跳过在 `model_catalog_overrides_json` 中显式 `enabled: false` 的模型；跳过未被旧梯队/活动明确引用过的 `free` 免费档模型。
   - **保留覆写**：把旧 `modelCatalogOverrides[key]` 中的 `capabilities` → `tags`、`defaultTier`（`free` 映射 `low`）→ `tier`、`capabilityTiers` → `tagTiers` 无损搬入对应 `ModelPoolEntry`。
   - **修复 v2 Bug**：旧 `activityRule.enabled === false` 的活动规则在迁移时被彻底丢弃，不再把停用规则错误标成「已覆写」或残留半生效字段。
   - **固定总控迁移**：若 `activityRouting.dispatch_coordinate.preferredTarget`（`enabled !== false`）非空，迁入 `modelPool.pinnedCoordinator`；否则置 `null`。
   - **偏好倾向映射**：`dispatchPreset === "quality"` → `dispatchBias: "quality"`；`"economy"` → `"economy"`；其余 → `"balanced"`。
3. **冷启动兜底（旧配置为空时）**：若 1–6 收集结果为 0（全新安装或旧梯队全空），从当前已探测、可用、非 `free`、优先已鉴权（`authStatus !== "unauthenticated"`）的模型中自动选取最多 **4 个互补代表模型**（1 个 `high` 推理、1 个 `medium` 编码、1 个 `low` 轻量、1 个 `vision/image_generation/video_generation` 多模态）组成初始池，并在 UI 标明 `seededHint: "auto_cold_start"` 提示 Owner 按需增删。
4. **后续新探测模型**：一律只出现在「全部已探测模型」并标 `新发现` 徽章，严格遵循 `newModelPolicy: "catalog_only"`，未经 Owner 点击 `+ 加入池子` 不自动进入调度。

### 9.2 分期实施路线（4 Phases）

- **Phase 1 — 协议、纯核心与持久化（零 UI 风险）**：
  - 在 `packages/protocol/src/capability-dispatch.ts` 与 `execution-trace.ts` 落地 v3 类型、`video_generation`、自定义标签、`ModelPoolConfigSchema`、纯函数 `resolveModelPoolDispatch()`、`migrateV2ToV3ModelPool()`，补充 `BUILTIN_MODEL_FAMILY_RULES`（`deepseek-flash` / 视频家族）及完整单测（Red → Green）。
  - 新增 `apps/server/src/db/migrations/046_model_pool_tag_dispatch.sql`，验证 `node scripts/check-migrations.mjs`（46 个唯一迁移）。
  - 扩展 `DispatcherService` 与 `dispatch.routes.ts`（`GET /model-catalog`、`PATCH /studio/settings`、`POST /dispatch/simulate`）。
- **Phase 2 — 服务端全链路接入**：
  - 将 `CapabilityDispatchResolver`、`scheduling-orchestrator.ts`（总控提示词 + 动态自定义标签注入 + 固定/自动总控 + 视频执行契约）、`scheduling-mcp-gateway.ts`、`routing-and-skills-service.ts`、`scheduling-engine.ts`、`merge-escalation-router.ts`、`cross-cli-collaboration.ts`、`org/bot-turn-runner.ts` 与 `org/gsorg-tool-executor.ts` 切至 v3 引擎。
  - 更新 `acp-provider-registry.ts`（识别 `video_generation` 探测词与透传 `authStatus`）。
- **Phase 3 — 前端 `CLI 与模型` 重构与全站同步**：
  - 新建 `DispatchTagSandboxBar.tsx`、`MyModelPoolPanel.tsx`、`DiscoveredModelsPanel.tsx`、`GlobalDispatchPreferencesSection.tsx` 与 `model-pool-ui.ts`；
  - 移除 `CapabilityLaddersPanel.tsx`、`ActivityRoutingPanel.tsx`（并保留/轻量化 `DispatchSimulatorDialog.tsx` 作为「高级模拟…」入口）；
  - 更新 `StudioSettingsView.tsx`（`models` 重构 + `quotas` 去重）、`RuntimeStep.tsx`、`ComposerModelSelector.tsx`、`ExecutionTraceNetworkView.tsx`、`settings-catalog.ts`、`ui-help-copy.ts`。
- **Phase 4 — 回归测试与双端视觉验收**：
  - 更新既有 v2 设置单测（`capability-dispatch-settings.test.tsx`, `settings-information-architecture.test.tsx`, `model-failover-settings.test.tsx`, `settings-routing-persistence.test.tsx`, `item34-mobile-adaptation.test.tsx`, `onboarding-wizard.test.tsx` 等）；
  - 跑通全量门禁与桌面 `1440×900` / 移动 `390×844` Quiet Dark & Light 实机视觉验收，截图归档至 `artifacts/ui-v3-qa/`。

### 9.3 验证策略

未来实现合入前必须依次通过（全部显式指定外置盘 `TMPDIR`）：

```bash
node scripts/check-migrations.mjs
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run build
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm test
node scripts/verify-ui-v3-visual.mjs
npm run verify:ui-real
```

关键自动化测试用例清单：
1. **严格池隔离**：池外模型即使能力匹配、同款跨 CLI 可用、或池内全灭，也绝不被自动选中（且返回 `not_in_pool` / `unpooledMatchingCount`）。
2. **组合标签与难度**：覆盖 §6.7 全部 5 个演算示例（含 DeepSeek Flash 拦高难决策、两个 `video_generation` 模型按 `low/high` 分流、自定义标签 `custom:3d` 交集、多项领域标签短板计算、关闭向上借档止损）。
3. **冷却与异构回退**：429 短冷却触发池内 F1/F2 同款接力与顺位回退；盲审在池内执行 3 级异构放宽。
4. **迁移与 Bug 修复**：v1/v2 → v3 幂等播种、保留 `tagTiers`/覆写、跳过 `enabled=false` 脏规则、离线空列表不覆盖持久化池、全新安装冷启动自动播种。
5. **前后端同源一致性**：相同输入下前端试筛条直接调用 `resolveModelPoolDispatch()` 与后端 `POST /api/studio/dispatch/simulate` 返回一致的主选与回退顺序。

---

## 10. 显式决策清单：Our Calls vs Left to Builder

### 10.1 Our Calls（我们拍板的默认设计，请 Owner 抽检确认）

1. **整体难度 + 可选单项标签难度覆写（`tagTiers`）**：默认行内只暴露一个简洁的整体难度下拉（`简单 / 中等 / 困难`），展开后才可按单个标签覆盖难度，兼顾日常清爽与非对称模型（如“读文档简单、生视频困难”）。
2. **无匹配时的严格止损**：宁可报错并给出可执行按钮（如“池外有 1 个匹配模型，点击去加入”或“解除冷却”），绝不自动选用池外模型或纯文本凑数。
3. **池内排序为唯一决胜依据（移除分数黑盒）**：在同一难度带内，除了带图任务优先原生 `acp_image_input` 外，严格按照 Owner 在「我的模型池」中排的顺序决定主力与回退链，取消 v2 基于剩余百分比/附加标签数的隐式打分。
4. **新发现模型默认不自动入池（`newModelPolicy: "catalog_only"`）**：新探测到的模型只出现在「全部已探测模型」并标 `新发现` 徽章，需 Owner 手动加入，防止静默引入不想用的模型。
5. **去重收口「全局调度偏好」到 `CLI 与模型`**：将影响选模行为的 `调度倾向`、`严格难度底线`、`向上借档`、`同款跨 CLI 接力`、`连续 429 冷却` 收口到 `CLI 与模型` 底部折叠区；`额度与订阅` 仅保留额度进度、冷却池管理、余量预警阈值、每日预算与回退总开关。
6. **移除 v2 对原生生图模型的难度底线豁免**：`image_generation` 与 `video_generation` 同样严格参与 `low / medium / high` 难度匹配，保证“两个生视频模型按任务难度分流”逻辑一致无例外。
7. **多项领域标签取短板 `min()`**：辅助标签（`tool_calling`、`long_context`、`fast_low_cost`）及兜底 `text` 不拉低评估档位；同时要求多个领域标签时，取模型在这些标签上的最低有效难度。
8. **总控模型默认自动从池内取，支持可选固定（`pinnedCoordinator`）**：不再依赖单独的旧 `dispatcherAgent/Model` 文本框，只有显式固定时才钉死某个模型。
9. **自定义标签命名规范与上限**：最多 32 个，以 `custom:<slug>` 存储并展示中文 label，删除标签定义时同步清理各模型上的引用。

10. **总控温会话保护与兼容写入边界（源自 Builder Check #1/#4/#5/#7/#8）**：拖拽/改标签绝不覆盖 `dispatcher_*` 且不中断健康温会话；`PATCH /api/runtime/model-catalog` 在 v3 中适配读写 `modelPool.entries` 且不自动入池；`strictCapabilityFloor` 与 `allowUpwardTierBorrow` 不受 `modelFallbackPolicy.enabled` 禁用；`preferSameCli` 显式暴露于折叠偏好区；`coord_route` 对未定义 `custom:*` 标签立即报错回显有效列表；`authStatus` 本期仅透传 OpenCode，其余 CLI 标记 `"unknown"` 并使用 `隐藏未鉴权` 筛选。

### 10.2 Left to Builder（交由后续实现工程师自主决定的细节）

- 拖拽排序的底层实现（原生 Pointer/HTML5 Drag 或轻量无新依赖方案），只要同时保证键盘/触控 `↑` / `↓` 按钮可用且无布局抖动。
- `DispatchTagSandboxBar` 与 `MyModelPoolPanel` 的组件拆分粒度、具体 CSS class 命名（须归口 `apps/web/src/styles/v3/settings.css` 并仅使用 `var(--gs-*)`）。
- 自动冷启动播种的 4 个默认代表模型的具体启发式权重（须遵守「已鉴权 > 未鉴权、非免费、尽量覆盖不同难度与多模态」原则）。
- `PATCH /api/studio/settings` 防抖毫秒数（建议开关/排序即时或 `150ms`，备注输入 `400ms`）。
- 试筛条中 `skippedCandidates` 展示的分页或截断阈值（默认折叠显示计数，展开后列出池内跳过项并单独摘要池外计数）。

### 10.3 Open Decisions for Owner（待 Owner 拍板 · 源自 Builder Check）

1. **【重要 · 影响 Phase 1–2 范围】插件挂载式「生视频」能力源注册表是否本期同步建设？**
   - **背景**：当前仓库仅有 `apps/server/src/scheduling/image-gen-providers.ts`（`ImageGenCapabilityRegistry` 与 `StudioServerPlugin.imageGenProvider`），尚无视频能力源注册表。
   - **选项 A（轻量聚焦 · 推荐）**：v3 本期仅交付 `video_generation` 标签 + `native_video_gen` ACP 探测词 + 模型手动打标 + 基础 `buildVideoGenExecutionContractPrompt()`，等真正接入首个视频插件时再扩展插件 SDK / `VideoGenCapabilityRegistry`；
   - **选项 B（同步建设）**：在 v3 Phase 1–2 同步新增或泛化媒体能力源注册表（`VideoGenCapabilityRegistry` / `MediaGenCapabilityRegistry`）、`StudioServerPlugin.videoGenProvider` 钩子与 `videoGenSources` 全链路透传。
2. **【中度 · 确认默认值】`explicitOverride`（手动在 `ComposerModelSelector` 临时点名池外/受限模型）在非严格模式下遇到冷却/离线/缺硬模态时如何处理？**
   - 本文当前默认：绕过 `not_in_pool` 与难度偏好带，但遇到离线/冷却/缺硬模态且 `strictExplicitOverride !== true` 时自动回退到「我的模型池」（而非硬跑 doomed 调用）。如 Owner 希望手动点名时连冷却保护也强制忽略直发，请明确说明。
