---
status: draft
version: 3.1
doc_type: design-spec
date: 2026-12-25
supersedes: capability-dispatch-engine-v2
---

# GameStudio「先选模型（全站隐藏）+ 能力矩阵动态调度」设计方案（v3.1）

> 本文档为 **纯设计稿与评审基线**，本轮不修改任何产品源码（`apps/`、`packages/`、`scripts/`）或数据库。
> 相较 v3.0 初稿，v3.1 按 Owner 直接反馈彻底重构为：**① 先在弹窗/引导里勾选「我要用的模型」（未选中模型在全站任何地方彻底隐藏）→ ② 主屏仅剩一张清爽的「能力矩阵」（单元格即唯一真源：`— / 简 / 中 / 难`）**。

---

## 1. 意图与背景（Intent & Why）

### 1.1 现行 v2 设置与 v3.0 初稿的核心问题

在现行 v2（`dispatch_schema_version = 2`，迁移 `036_capability_dispatch_catalog.sql`，[capability-dispatch-engine-v2.md](../../tech/capability-dispatch-engine-v2.md)）中，`StudioSettingsView.tsx` 的「CLI 与模型」（`section === "models"`）叠加了 **4 层冗余结构**：

1. **调度策略预设**（`StudioSettingsView.tsx:2408-2456`）：改写下方 8 行任务的默认难度，但任意手工修改会强制跳回 `"custom"`。
2. **全量模型能力目录**（`ModelCatalogPanel.tsx`）：暴露 20–60+ 已探测模型且默认全部 `enabled: true`（`packages/protocol/src/capability-dispatch.ts:887`），`auto_scored_catalog`（`apps/server/src/scheduling/capability-dispatch.ts:1416-1449`）会自动选中用户根本不想用、甚至未鉴权的模型。
3. **5 条手工写死的能力档位梯队**（`CapabilityLaddersPanel.tsx`）：`reasoning:high` / `coding:medium` / `text:low` / `vision:any` / `image_generation:any`，多模态模型需重复填入，无法表达 `video_generation` 或自定义能力（`3D`、`音频`）。
4. **8 类写死任务活动路由与已核实 Bug**（`ActivityRoutingPanel.tsx`）：
   - 前端 `ActivityRoutingPanel.tsx:214-217` 把 `rule.enabled === false` 算入 `hasOverride`，停用开关后按钮仍显示 **「已覆写」**；
   - 后端 `apps/server/src/scheduling/capability-dispatch.ts:1343-1356` 仅对 `preferredTarget` 判 `enabled !== false`，而 `defaultDifficulty`（L572）、`extraRequiredCapabilities`（L542）、`allowedProviders`（L660）即使在停用时**依然生效**。

此外，**v3.0 初稿仍被 Owner 指出两个体验别扭之处**：
- 把「全部已探测模型」和顶部大块「组合标签试筛条」常驻铺在主屏上，视觉臃肿且让不想用的模型仍留在视野里；
- 每行同时出现「整体难度下拉」+ 展开后的「单项标签难度覆写（`tagTiers`）」，存在双轨割裂感。

### 1.2 v3.1 最终心智模型（两步走 · 单真源 · 全站隐藏）

> **第一步：在「选择/管理模型」弹窗（或首次空状态引导）里勾选我要用的模型。没勾的模型，在软件内其他任何地方彻底消失。**
> **第二步：在主屏清爽的「能力矩阵」里，行 = 仅已选模型（按个人偏好从上到下排序），列 = 核心能力（`读文档 | 深度决策 | 编码 | 视觉 | 生图 | 生视频 | +能力`），单元格 = 唯一真源（`— / 简 / 中 / 难`）。**

| 维度 | v2 现行 | v3.0 初稿（已废弃） | v3.1 最终方案 |
| :--- | :--- | :--- | :--- |
| 未选模型可见性 | 全目录默认启用，随处可见 | 主屏下方仍铺开全部探测列表；聊天下拉仍展示未选模型 | **全站隐藏不变量**：仅出现在显式打开的「选择/管理模型」弹窗与首次空状态第 1 步 |
| 能力与难度建模 | 主档位 + 5 个固定梯队 | 整体难度 + 隐藏 `tagTiers` 双轨覆写 | **单一矩阵单元格 `(模型, 能力) ∈ {—, 简, 中, 难}`** |
| 顶部试筛区 | 弹窗模拟器 | 主屏顶部常驻大块横条 | 标题栏克制 **`试测选模`** 按钮，点开紧凑试测条并在矩阵内**直接高亮 `#1 首选 / #2 回退`** |
| 技术元标签 | 8 项平铺混杂 | 9 项平铺 | **6 个干净核心列 + 自定义列**；`工具调用 / 长上下文 / 轻量快速` 收口为隐藏自动元数据（行 `⋯` 菜单可微调） |
| 个人偏好顺序 | 分散在 5 梯队与 8 行首选 | 池列表顺序 | **矩阵行序从上到下**（拖拽 / `↑↓` / 一键偏好家族置顶） |

---

## 2. 目标、非目标与反目标（Goals / Non-Goals / Anti-Goals）

### 2.1 目标（Goals）

1. **全站模型隐藏不变量（App-Wide Hiding Invariant）**：未选中的模型不仅不出现在「CLI 与模型」主屏，而且从聊天输入框下拉、机器人/成员模型选择器、成员模板弹窗、手动接力表单、固定总控下拉、引导完成态、试测模拟器、默认 API 返回（`GET /api/runtime/status`、`providers`、`model-catalog`）和自动调度候选中**彻底消失**。未选中模型的**唯一**可见入口是显式打开的「选择/管理模型」弹窗（以及首次空状态引导第 1 步）。
2. **能力矩阵单一真源（Single Source of Truth）**：主屏只有一张二维矩阵，每格 `(模型, 能力)` 同时定义「是否具备」和「承担难度」：`—`（不承担）/ `简`（`low`）/ `中`（`medium`）/ `难`（`high`）。点击单元格直接弹出 4 项轻量选择器即时自动保存，彻底消除双轨覆写心智。
3. **干净的 6 核心列 + 可扩展自定义列**：默认列固定为 `读文档` | `深度决策` | `编码` | `视觉` | `生图` | `生视频` + `+ 新增能力`（自定义列如 `3D`、`音频`）；`工具调用`、`长上下文`、`轻量快速` 作为隐藏技术元数据自动推断并保留运行时约束，不撑宽默认矩阵。
4. **严格矩阵内动态调度与回退**：任务上报 `requiredCapabilities[] + difficulty` → 仅筛选所有必需列均不为 `—` 的行 → 计算领域列组合有效难度（取 `min()`）→ 先命中目标难度带（允许时向上借档）→ 同带内严格按矩阵从上到下的行顺序决胜（`#1 主力 → #2 回退 → …`）。
5. **移出模型的平滑边缘态**：取消勾选已被旧线程、机器人或 `pinnedCoordinator` 绑定的模型时，全站下拉**绝不再显示**它；仅在原绑定位置提示 `已移出我的模型` + 一键 `切回自动`，运行时自动回退到矩阵内可用模型，既不报死错也不偷跑未选模型。
6. **无损迁移与前后端同源**：v1/v2 升级至 v3.1 幂等播种矩阵并保留旧列只读兼容；纯核心 `resolveModelPoolDispatch()` 置于 `@gamestudio/protocol`，服务端调度器与矩阵内 `试测选模` 共享同一套逻辑。
7. **UI v3 Quiet 规范与双端体验**：严格遵守 `studio-quiet-dark` / `studio-quiet-light`、`var(--gs-*)`、无保存按钮即时自动保存，桌面 `1440×900` 与移动 `390×844` 均零横向溢出、流畅易操作。

### 2.2 非目标（Non-Goals）

- **不内置付费云端生图/生视频 API 客户端**：继续通过插件钩子槽位接入外部媒体源。
- **不做自动跑分或强化学习选模**：保持 100% 确定性、可解释、可预测。
- **不做项目级独立模型矩阵**：矩阵为工作室全局单份；项目/线程/成员仍可在**已选模型范围内**做会话或成员级绑定。
- **不在本版本物理删除旧 SQLite 列**：保留 `tier_t1..t3_model`、`capability_pools_json`、`activity_routing_json`、`task_routing_json`、`model_catalog_overrides_json` 只读留档。

### 2.3 反目标 / 红线（Anti-Goals）

- **严禁全站任何选择器或默认 API 泄露未选中模型**（§7.1 逐入口清单强制守卫）。
- **严禁自动调度选用未选中模型**（包括限额切池 `cross_cli_same_model`、专家会诊、异构盲审、阶段接棒、Bot 回合与 L1 合并升档）。
- **严禁把单元格已设为 `—` 的能力通过 CLI 媒体工具暗中放行**：例如某模型所在 CLI 虽支持 `native_image_gen`，只要 Owner 把该行 `生图` 格点成 `—`，运行时**绝不**将它用于生图。
- **严禁静默丢弃硬能力（`vision`、`image_generation`、`video_generation`、`custom:*`）或静默降级高难任务**。
- **严禁违背 UI v3 铁律**：零硬编码 hex、零霓虹渐变、零原生 `<select>`、零手动保存按钮、禁用 `团队与机器人` / `143/144` / 标题行 `项目总管`/`添加` 芯片、零新增移动端原生插件（维持 `minNativeVersion=0.5.0`）。
- **严禁违背 Superintend 总控角色边界**：总控输出 `requiredCapabilities[]` 与 `difficulty` 属于调度分拣，严禁夹带技术方案或实现步骤（保持 `auditCoordinatorBoundary` 不回退）。

---

## 3. 约束（Constraints）

1. **仓库硬约束（[CONSTRAINTS.md](../../_ledger/CONSTRAINTS.md)）**：
   - 外壳几何：`TitleBar 32px` · `ProjectRail 56px` · `ProjectSidebar 268px` · `WorkspaceOutlet ≥340px` · `RightDock 382px (340..680px)` · `UtilityRail 40px` · `BottomStatusBar 26px`（右侧额度 CD 圆盘与铃铛）。
   - 4 组 12 分类设置中心（`StudioSettingsView.tsx`），重构 `models`（「CLI 与模型」）并与 `quotas`（「额度与订阅」）去重协同。
   - 移动端 `390×844`：4-Tab 底栏（总览 / 项目 / 拍板 / 我的）+ `26px` 细条；`Dialog` 自动转底部 `Sheet`；无 hover-only 交互。
   - 外置盘隔离：`TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio`、`STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData`。
   - 迁移前缀唯一：`apps/server/src/db/migrations/` 当前最新为 `045_org_thread_group_settings.sql`，`scripts/check-migrations.mjs` 要求唯一 3 位前缀，故下一个迁移为 **`046_model_pool_tag_dispatch.sql`**。
   - TDD 红绿重构与 `.gamestudio/gate.json` 快速门禁。
2. **已核实现行代码事实**：
   - `scheduling_tickets` 已具备 `activity_id`、`task_difficulty`、`required_capabilities_json`、`dispatch_decision_json`（Migration `036`），可直接复用。
   - `apps/server/src/scheduling/acp-provider-registry.ts:571,2039-2050` 仅对 `opencode2` 提供 `detectOpenCodeLocalAuthAndConfig()` 本地鉴权探测；其他 CLI 暂无本地凭据探测。
   - `apps/server/src/services/dispatcher-service.ts:1181-1190` 仅在 `dispatcher_agent` / `dispatcher_model` 变更时清理匹配旧全局总控的 `project_dispatch_threads` 覆写记录并触发 `pendingCoordinatorSwitches`。

---

## 4. 备选方案对比与选型结论（Approaches Considered）

| 方案 | 核心机制 | 优点 | 缺点 | 结论 |
| :--- | :--- | :--- | :--- | :--- |
| **方案 A（选定 · v3.1）：Step 1 选模（全站隐藏）+ Step 2 能力矩阵（单元格单真源）** | 弹窗勾选「我的模型」（未选全站隐藏）→ 主屏仅一张「行=模型 × 列=能力」矩阵，单元格直存 `—/简/中/难` | 最贴近直觉；主屏视觉极简清爽；彻底根除“未选模型污染下拉/设置”与“整体+单项双轨覆写”；行序即偏好与回退链 | 若未来出现极多自定义列（>10 列），桌面矩阵需横向滚动（通过将技术元标签隐藏 + 限制自定义列 ≤16 控制） | **已选定** |
| 方案 B（v3.0 初稿）：主屏铺开已探测列表 + 整体难度 + 展开 `tagTiers` + 常驻大试筛条 | 双列表 + 双轨难度 + 顶部大条 | 单屏可直接加模型 | 视觉嘈杂；未选模型仍污染主屏和全站其他选择器；整体/单项难度心智割裂 | 放弃 |
| 方案 C：条件规则表（Predicate Rules） | 编写多条 `if caps && diff -> model` | 可给不同组合写独立顺序 | 规则组合爆炸、冲突难懂，违背做减法 | 放弃 |
| 方案 D：修补 v2 四层架构 | 增加第 6 条视频梯队、修 `enabled=false` Bug | 改动面较小 | 保留 4 层臃肿心智、重复填梯队、无自定义列、无全站隐藏 | 放弃 |

---

## 5. 数据模型、协议 Schema（v3.1）、数据库迁移与 HTTP API

### 5.1 矩阵核心列 vs 隐藏技术元数据

在 `packages/protocol/src/capability-dispatch.ts` 中将 9 项内置能力清晰拆为两层（保留 `ModelCapabilityId` 兼容类型导出）：

#### A. 矩阵核心列（默认展示 6 列，保持清爽不拥挤）

| 列 ID | 中文短名 | 适用场景 |
| :--- | :--- | :--- |
| `text` | `读文档` | 读文档、摘要、策划整理、文案润色、进度汇总 |
| `reasoning` | `深度决策` | 架构权衡、根因排查、盲审、复杂数值与系统决策 |
| `coding` | `编码` | 多文件代码实现、重构、脚本工具、单元测试 |
| `vision` | `视觉` | 界面截图读图、设计稿还原、视觉 QA 盲审 |
| `image_generation` | `生图` | 原画、图标、立绘、贴图素材生成 |
| `video_generation` | `生视频` | **（新增）**宣传片镜头、动效参考视频、过场视频生成 |

- **自定义列（`+ 新增能力`）**：`CUSTOM_CAPABILITY_RE = /^custom:[\p{L}\p{N}_-]{1,40}$/u`（例如 `custom:3d`、`custom:音频`）；插件扩展列保留 `EXT_CAPABILITY_RE = /^ext:[a-z0-9._-]+:[a-z0-9._-]+$/i`，二者共用上限 **16 个额外列**（`MatrixColumnDefSchema.id` 允许 `CUSTOM_CAPABILITY_RE | EXT_CAPABILITY_RE`）。删除自定义列时同步清理所有模型 `cells` 中对应键；卸载插件时仅隐藏对应 `ext:*` 列而不删除历史 `cells` 值（重装插件无损恢复）。

#### B. 隐藏技术元数据（**不占默认矩阵列**）

| 技术能力 ID | 自动推断与运行时处理 | UI 展示与编辑入口 |
| :--- | :--- | :--- |
| `tool_calling` | 对话/编程模型自动推断 `true`（纯生图/生视频专用模型为 `false`）；运行时同时校验 CLI 具备 `mcp_tools` | 仅在行尾 `⋯` 菜单「技术属性」中可手动切换 |
| `long_context` | 显式 `meta.longContext` 优先于自动推断 `contextWindowK >= 200`；已知 `contextWindowK` 时，**所有**携带 `estimatedContextTokens` 的请求均硬校验 `estimatedContextTokens <= contextWindowK * 1000`（超限记 `context_window_too_small`） | 仅在模型名旁展示克制小灰字（如 `1M`、`200K`），`⋯` 菜单可微调 |
| `fast_low_cost` | 由 `flash / mini / lite / haiku / instant` 家族规则自动推断；`economy` 策略下在同难度带内优先排前；若上游显式传入 `requiredCapabilities: ["fast_low_cost"]` 则作为硬过滤条件 | 仅在行尾 `⋯` 菜单「技术属性」中可手动切换 |

> **向后兼容**：若上游/旧脚本在 `requiredCapabilities` 中传入 `tool_calling`、`long_context` 或 `fast_low_cost`，引擎自动将其归入「隐藏技术元数据校验」，不要求矩阵中存在对应列，也不拉低领域列的有效难度。

### 5.2 内置家族推断与 ACP 探测补强

1. **DeepSeek Flash / Lite / Fast**：`/deepseek[-_.]?(?:v\d+(?:\.\d+)?[-_.])?(?:flash|lite|fast|mini)/i` → `defaultTier: "low"`，默认 `cells: { text: "low", coding: "low" }`（**不含 `reasoning` / `vision` / `image_generation` / `video_generation`**），`meta: { toolCalling: true, longContext: false, fastLowCost: true, contextWindowK: 128 }`。
2. **原生生视频模型家族**：
   - 高阶：`/(?:veo[-_.]?3|sora[-_.]?2|kling.*pro|runway.*gen[-_.]?4|wan[-_.]?2\.\d+[-_.]?pro).*/i` → `cells: { video_generation: "high", vision: "high" }`
   - 常规：`/(?:veo|sora|kling|runway|luma|wan[-_.]?(?:2|video)|seedance|hailuo|minimax[-_.]?video|pika|vidu)/i` → `cells: { video_generation: "medium", vision: "medium" }`
3. **Gemini 家族默认矩阵预填（对齐现行 `BUILTIN_MODEL_FAMILY_RULES` `capability-dispatch.ts:448-477`）**：
   - 仅原生生图变体 `gemini.*[-_.]image`（及 `imagen`、`gpt-image` 等原生生图家族）从模型规则直接预填 `image_generation`。
   - `gemini-*-pro` / `neon` / `carbon` / `ultra`：默认预填 `{ text: "high", reasoning: "high", coding: "high", vision: "high" }`（`meta.longContext: true, contextWindowK: 1000`）；仅当 **ACP `probedCapabilities` 上报**或**所属 CLI（经 `ImageGenCapabilityRegistry.augmentProviders()` 增强，修复现行 `scheduling-orchestrator.ts:2868` 误传 `rawProviders` 的问题）声明 `native_image_gen` / `native_video_gen`** 时，才以模型自身基准档位（`high`）自动预填 `image_generation` / `video_generation`（标 `CLI` 微标），避免在 `opencode2` 等无工具 CLI 上误亮琥珀警告。
   - `gemini-*-flash` / `lite`：默认预填 `{ text: "low", coding: "low", vision: "low" }`（`meta.fastLowCost: true, longContext: true, contextWindowK: 1000`）；同理仅在探测上报或 CLI 声明对应工具时以 `low` 档自动预填 `image_generation` / `video_generation`。
4. **未知/私有新模型保守默认**：`cells: { text: "medium", coding: "medium" }`、`meta: { toolCalling: true, longContext: false, fastLowCost: false }`（不含 `reasoning` / `vision` / `image_generation` / `video_generation`）。
5. **ACP 探测与 `authStatus`（`acp-provider-registry.ts`）**：
   - `normalizeProbedModelCapabilityToken()` 新增 `"video"`, `"video_gen"`, `"video_generation"`, `"video-generation"` → `"video_generation"`；
   - `ProviderCapabilityIdSchema` 新增 `"native_video_gen"`；
   - `authStatus: "authenticated" | "unauthenticated" | "unknown"`：v3 仅复用 `detectOpenCodeLocalAuthAndConfig()` 探测 `opencode2`（`acp-provider-registry.ts:571,2039-2050`），其余 CLI 返回 `"unknown"`；弹窗筛选提供 **`隐藏未鉴权`**（仅剔除 `"unauthenticated"`，避免误隐藏 Antigravity/Claude/Codex）。

### 5.3 核心配置 Schema：`ModelPoolConfig`（v3.1 矩阵单真源）

```ts
export const DispatchBiasSchema = z.enum(["balanced", "quality", "economy"]);
export type DispatchBias = z.infer<typeof DispatchBiasSchema>;

export const MatrixColumnDefSchema = z.object({
  id: z.union([
    z.string().trim().regex(CUSTOM_CAPABILITY_RE), // 例如 "custom:3d"、"custom:音频"
    z.string().trim().regex(EXT_CAPABILITY_RE),    // 例如 "ext:my-plugin:audio"
  ]),
  label: z.string().trim().min(1).max(16),             // 例如 "3D"、"音频"
  description: z.string().trim().max(120).optional(),
  createdAt: z.number().int().optional(),
});

export const ModelMetaOverrideSchema = z.object({
  toolCalling: z.boolean().optional(),
  longContext: z.boolean().optional(),
  fastLowCost: z.boolean().optional(),
  contextWindowK: z.number().int().min(1).max(10_000).nullable().optional(),
});

/** 能力矩阵中的一行 = 一个已选模型（cells 是唯一真源：键存在=承担，值=难度；键缺失=矩阵显示 "—" 不承担） */
export const ModelPoolEntrySchema = z.object({
  providerId: z.string().trim().min(1).max(120),
  modelId: z.string().trim().min(1).max(200),
  /** 唯一真源：核心能力与自定义能力单元格；缺失键即为 "—"（不承担） */
  cells: z.record(z.string().min(1).max(80), TaskDifficultySchema).default({}),
  /** 默认推理强度（运行时按 supportedEfforts 自动对齐） */
  defaultEffort: z.string().trim().max(40).nullable().optional(),
  /** 隐藏技术元数据覆写（未填项自动跟随 builtin/acp_probe 推断） */
  meta: ModelMetaOverrideSchema.optional(),
  /** 备注（可选） */
  note: z.string().trim().max(120).optional(),
  /** 入选时间戳（毫秒） */
  addedAt: z.number().int().optional(),
  /** 仅用于展示角标：标记该模型原始推断为免费受限档（若用户未改格或手动确认） */
  isFreeTierHint: z.boolean().optional(),
});
export type ModelPoolEntry = z.infer<typeof ModelPoolEntrySchema>;

export const ModelPoolConfigSchema = z.object({
  /** 数组顺序即为矩阵从上到下的个人偏好顺序（index 0 最高），唯一键 `${providerId}::${modelId}` */
  entries: z.array(ModelPoolEntrySchema).max(64).default([]),
  /** 个人偏好家族列表（如 ["gemini"]），用于一键置顶排序与新选模型插位 */
  preferredFamilies: z.array(z.string().trim().min(1).max(40)).max(8).default([]),
  /** 用户自定义矩阵列（上限 16 列） */
  customTags: z.array(MatrixColumnDefSchema).max(16).default([]),
  /** 全局偏好：均衡推荐 / 质量优先 / 省流优先 */
  dispatchBias: DispatchBiasSchema.default("balanced"),
  /** 可选固定总控模型（为 null 时自动从矩阵中按 [text] + toolCalling + medium 择优；禁止 modelId 为空串） */
  pinnedCoordinator: z
    .object({
      providerId: z.string().trim().min(1).max(120),
      modelId: z.string().trim().min(1).max(200),
      effort: z.string().trim().max(40).optional(),
    })
    .nullable()
    .optional(),
  /** 新探测模型默认仅停留在「选择/管理模型」弹窗，绝不自动进入矩阵或全站可见 */
  newModelPolicy: z.literal("catalog_only").default("catalog_only"),
});
export type ModelPoolConfig = z.infer<typeof ModelPoolConfigSchema>;
```

**矩阵单元格与 CLI 传输/媒体工具的一致性铁律（彻底消除隐式后门）**：

- **加入矩阵时的预填**：模型首次被勾选加入矩阵时，若其 CLI 声明 `native_image_gen` 或 `native_video_gen`，弹窗/初始化函数会自动为其预填 `image_generation` / `video_generation` 单元格（并带低调 `CLI` 角标提示来源为宿主工具而非模型原生）。
- **运行时的唯一真源**：调度时**只看 `entry.cells`**：
  - 若 Owner 把 `image_generation` 或 `video_generation` 单元格点成 `—`（删除该键），运行时**绝不**再以 CLI 具备 `native_image_gen` / `native_video_gen` 为由放行该模型！
  - 反之若单元格非 `—`，且模型自身非原生生图/生视频模型、但 CLI 具备相应工具，则运行时标记 `imageGenVia: "cli_tool"` / `videoGenVia: "cli_tool"`；若连 CLI 也不具备该工具，单元格旁显示琥珀色小角标提醒「CLI 无工具，需插件或原生模型」并在运行时安全跳过。
- **`vision` 传输能力联合校验**：若 `entry.cells.vision` 非 `—`，运行时按 CLI `acp_image_input` → `"native"`、`workspace_edit` → `"file_fallback"`、否则 `"none"`（无传图能力时单元格角标琥珀提醒，带图任务安全跳过）。
- **「恢复默认能力」**：对单行重置 `cells` 为该模型的自动推断预填值、清空 `meta` 覆写，**保留该行在矩阵中的偏好位置与 `defaultEffort`**。

### 5.4 `DispatchRequest`、`DispatchDecisionRecord` 与 `ExecutionModelSource` 扩展

- **`DispatchRequestSchema`**：
  - `activity` 改为 `.optional()`（仅作兼容输入与归档）；
  - 新增 `requiredTags?: CapabilityTagId[]`（与旧 `requiredCapabilities` 取并集）；`preferredTags?: CapabilityTagId[]`；`difficulty?: TaskDifficulty`（缺省 `"medium"`）。
- **`DispatchSkipReasonSchema`** 新增：
  - `"not_in_pool"`（模型未入选「我的模型」）
  - `"missing_required_capability"`（矩阵对应列为 `—` 或不满足隐藏技术元数据）
  - `"below_difficulty_floor"`（组合有效难度低于任务难度）
  - `"upward_borrow_disabled"`（关闭向上借档且无精确难度行）
  - `"context_window_too_small"`（预估上下文超过 `contextWindowK`）
- **`DispatchSelectionSourceSchema`** 新增：
  - `"matrix_exact_match"`（矩阵精确匹配）
  - `"matrix_upward_borrow"`（矩阵向上借档）
  - `"matrix_quality_bias"`（质量优先升档命中）
  - `"matrix_economy_fast"`（省流轻量命中）
  - `"matrix_retry_effort_bump"`（高难重试同模型升 `effort`）
  - `"stopped_matrix_empty"`（尚未选择任何模型）
- **`DispatchDecisionRecordSchema`** 扩展可选字段（兼容解析历史 v1/v2 记录）：
  - `selected.poolRank?: number`、`selected.videoGenVia?: "native_model" | "cli_tool"`、`selected.videoGenSource?: string`；
  - `effectiveRequirement.requiredTags?`、`dispatchBias?`、`poolSize?`、`activity` 改为可选；
  - `actionHint?: "select_models" | "configure_matrix_cell" | "clear_cooldown" | "enable_upward_borrow"`；
  - `fallbackPreview` 最多 **5 个**（按 `quotaPoolKey` 去重），含 `poolRank`、`effectiveTier`、`selectionBand`。
  - **注意（全站隐藏不变量）**：默认 `simulate` / 决策回执中的 `skippedCandidates` **绝不列出具体未选中模型名称**，仅在无匹配时返回匿名计数 `unselectedMatchingCount?: number`（「弹窗中还有 N 个未选模型符合条件」）。
- **`ExecutionModelSourceSchema`**（`packages/protocol/src/execution-trace.ts`）：新增 `"model_pool_dispatch"` 与 `"pool_upward_borrow"`。

### 5.5 数据库迁移（`apps/server/src/db/migrations/046_model_pool_tag_dispatch.sql`）

单条非破坏性加列，零重建表、完全复用 `036` 已有字段：

```sql
-- GameStudio 升级迁移 046：v3.1 先选模型（全站隐藏）+ 能力矩阵动态调度
ALTER TABLE studio_settings ADD COLUMN model_pool_json TEXT NOT NULL DEFAULT '{}';
```

### 5.6 HTTP API 可见性契约（`apps/server/src/http/routes/dispatch.routes.ts`）

| 路由 | 默认返回（v3.1 强制 `scope=selected`） | 显式参数 `?includeUnselected=1`（仅弹窗/引导） | 写入校验 / 兼容行为 |
| :--- | :--- | :--- | :--- |
| `GET /api/runtime/status` | `providers[].models` **仅含** `modelPool.entries` 已选模型（按去重后的精确 trimmed `(providerId, modelId)` 忽略大小写匹配）；`defaultModelId` 若未入选则归一为该 CLI 下首个已选模型或 `null`；无已选模型的 CLI 保留连通性状态但 `models: []` | 须校验 **`governance_manage`**（防止普通只读成员枚举隐藏模型）；仅供弹窗/引导 | `userGuard`（带 `?includeUnselected=1` 时升级为 `governance_manage`） |
| `GET /api/runtime/providers` | 同上，`providers[].models` **仅含**已选模型 | 同上，返回全部已探测模型（附 `inPool` 标记） | `userGuard`（`?includeUnselected=1` 须 `governance_manage`） |
| `GET /api/runtime/model-catalog` | 返回 `dispatchSchemaVersion`、`modelPool`、`seededHint`、`models[]`（**仅已选模型**）、`cooldowns: QuotaPoolCooldown[]`、`poolBufferExhaustedKeys: string[]`、`dailyBudgetExceeded: boolean`（支撑前端 `试测选模` 零延迟与 `/simulate` 同源一致） | 同上，额外返回 `discoveredModels[]`（含 `inPool`、`authStatus`、`isFreeTier`、`isNew`、`defaultCells` 预填预览） | `userGuard`（`?includeUnselected=1` 须 `governance_manage`） |
| `GET /api/studio/settings` | 默认脱敏：v3.1 下不再向前端返回原始旧列里的未选模型 ID（`tierT1..T3Model`、`capabilityPools`、`activityRouting`、`modelCatalogOverrides` 仅保留在 SQLite 用于回滚/审计；仅显式 `?includeLegacy=1` + `governance_manage` 可读） | — | `userGuard` |
| `PATCH /api/studio/settings` | 仅当请求携带 `modelPool`（或显式 `dispatchSchemaVersion: 3`）时写入 `dispatch_schema_version = 3`；**未带 `modelPool` 的局部更新（如改 `outputLanguage`、`modelFallbackPolicy`）绝不强行升级版本号**。已处 v3 时：拒绝非空且未选中的旧 `dispatcherModel`/`workerModel` 直写（`400 MODEL_NOT_SELECTED`）；同步 `dispatch_preset` ← `dispatchBias`；`worker_*` 同步矩阵首个 `coding` 行（矩阵无 `coding` 行时置空 `""`）；**仅当 `pinnedCoordinator` 变更时**同步 `dispatcher_*`（置 `null` 时清空 `dispatcher_model = ""` 并令 `resolveEffectiveCoordinatorTarget` `scheduling-orchestrator.ts:3841` 与 `AcpBotDriver` `app.ts:1274` 实时走矩阵解析） | — | `governance_manage` |
| `PATCH /api/runtime/model-catalog` | v3.1 单真源兼容适配器：不写已废弃的 `model_catalog_overrides_json`。若目标已在矩阵中，翻译 `capabilities`/`defaultTier`/`capabilityTiers` 写入 `entry.cells` 与 `entry.meta`（`enabled: false` 移出行；`null` 恢复默认）；若目标不在矩阵中，绝不自动入矩阵，返回 `200` 及 `ignoredUnpooledKeys: string[]` | — | `governance_manage` |
| `POST /api/studio/dispatch/simulate` | `activity` 可选；支持 `requiredTags`、`difficulty`、`hasImages`、`needsWorkspaceEdit`、`modelPoolOverride`、`simulateCooledPools`、`visitedPools`、`dailyBudgetExceeded`；仅在矩阵内演算，不泄露未选模型名 | — | `userGuard` |
| `PATCH /api/projects/:projectId/dispatch/settings` | 线程级总控模型写入校验：若传入非空 `(dispatcherAgent, dispatcherModel)` 且不在 `modelPool.entries` 内（或 `dispatcherModel: ""` 但该 CLI 下无任何已选模型），返回 `400 MODEL_NOT_SELECTED`（传 `null`/空串切回自动永远合法）。全局总控统一通过 `PATCH /api/studio/settings` 的 `pinnedCoordinator: null` 切回自动（不新增冗余全局线程设置路由） | — | `project_manage` |
| `POST /api/projects/:projectId/scheduling/tickets/:ticketId/handoff` | `ManualHandoffRequestSchema`（`packages/protocol/src/scheduling-routing.ts:154`）新增可选 `mode?: "manual" \| "auto"`：`mode === "auto"` 时忽略 `providerId`/`modelId`，由服务端按工单能力重新走矩阵调度；`mode !== "auto"` 时若目标不在矩阵内（或 `modelId: ""` 且该 CLI 无已选模型）返回 `400 MODEL_NOT_SELECTED` | — | `task_manage` |
| `org.routes.ts` 模板与成员路由（已核实精确路径与行号） | **直接编辑新值校验（`400 MODEL_NOT_SELECTED`）**：`POST /api/member-templates` (L201)、`PATCH /api/member-templates/:id` (L212)、`PATCH /api/projects/:projectId/members/:memberId/profile` (L1320)、`POST /api/projects/:projectId/work-items/:itemId/dispatch-ticket` (L977)——凡新提交或改动了 `providerId`/`modelId`（含只改 `providerId` 保留同 `modelId`，或非空 `providerId` 配空 `modelId` 且该 CLI 无已选模型）均按精确 `(providerId, modelId)` 校验矩阵。**保留过期绑定不阻断**：`clone` (L224)、`import` (L272)、`instantiate-from-template` (L470)、`profile/rollback` (L1348) 允许落库并在 UI 显式标 `已移出我的模型`、运行时自动回退 | — | 既有组织管理权限 |

---

## 6. 动态矩阵选模与回退算法（Pure Core · 6 步确定性流水线）

纯核心函数 **`resolveModelPoolDispatch(request, env)`** 位于 `packages/protocol/src/capability-dispatch.ts`，同时驱动后端 `CapabilityDispatchResolver` 与前端矩阵内 `试测选模` 高亮。

### 6.1 Step 1：需求装配与前置止损

1. **拆分能力请求**：合并 `request.requiredTags ∪ request.requiredCapabilities`（若均为空，才由兼容参数 `activity` / `taskType` / 文本启发式推导），然后按 §5.1 拆分为：
   - `matrixRequired`：核心列（`text`/`reasoning`/`coding`/`vision`/`image_generation`/`video_generation`）+ 自定义列（`custom:*`）+ 插件扩展列（`ext:*`）；
   - `metaRequired`：隐藏技术元数据（`tool_calling`、`long_context`、`fast_low_cost`）。
2. **运行时信号注入**：
   - `hasImages === true`（且未设 `allowTextFallbackForImages`）→ 将 `"vision"` 加入 `matrixRequired`，`preferredCliCapabilities` 加入 `"acp_image_input"`；
   - `estimatedContextTokens >= 150_000` → 将 `"long_context"` 加入 `preferredMeta`；
   - `phase === "retry_escalate"` → 记录 `originalDifficulty`，目标难度升一档（`low → medium → high`）。
3. **快速止损**：`quota_failover && !policy.enabled`、达 `maxHandoffHops`、`dailyBudgetExceeded`，或 `modelPool.entries.length === 0`（返回 `stopped_matrix_empty`, `actionHint: "select_models"`）。

### 6.2 Step 2：严格矩阵内硬过滤（按行序 `0..N-1`）

1. **未选模型硬隔离**：仅迭代 `modelPool.entries`；外部已探测模型绝不进入候选数组，也不泄露名称至 `skippedCandidates`（仅统计匿名 `unselectedMatchingCount` 供空匹配提示）。
2. **逐行校验**：
   - CLI 可用性与可选 `allowedProviders`；
   - 限额防环与冷却（`same_pool`、`visitedPools`、`cooldowns`、`extraCooledPools`、`poolBufferExhaustedKeys`）；
   - CLI 必需能力（如 `mcp_tools`、`workspace_edit`）；
   - **矩阵列交集（AND 语义）**：每一项 `cap ∈ matrixRequired` 都必须满足 `entry.cells[cap] !== undefined`（`vision` 另校验 `effectiveVision !== "none"`；`image_generation`/`video_generation` 另校验模型原生或 CLI 具备对应工具，**但绝不允许在 `cells[cap]` 缺失时用 CLI 工具偷渡**）；
   - **隐藏技术元数据校验**：`tool_calling` 查 `effectiveMeta.toolCalling && cli.mcp_tools`；`long_context` 查 `effectiveMeta.longContext` 与 `contextWindowK` 硬上限；
   - **组合有效难度计算（`min()` 短板原则）**：
     ```ts
     const domainCols = matrixRequired.filter((c) => c !== "text");
     const evalCols = domainCols.length > 0 ? domainCols : matrixRequired;
     const effectiveTier: TaskDifficulty =
       evalCols.length > 0
         ? evalCols
             .map((c) => entry.cells[c]!)
             .reduce((min, cur) => (tierRank(cur) < tierRank(min) ? cur : min))
         : maxCellDifficulty(entry.cells);
     ```
     *示例*：某行 `text = 简`、`coding = 中`、`video_generation = 难`：
     - 查 `[读文档] + 简` → `evalCols = ["text"]` → 有效难度 `简`；
     - 查 `[编码, 读文档] + 中` → `evalCols = ["coding"]` → 有效难度 `中`（`读文档` 不拉低编码能力）；
     - 查 `[编码, 生视频] + 难` → `evalCols = ["coding", "video_generation"]` → 取短板 `min(中, 难) = 中` → 低于 `难` 底线被拦截。
   - **免费档保护**：若 `isFreeTierHint === true` 且未在当前相关列显式配置高于 `low` 的等级、且 `difficulty !== "low"` 与 `strictCapabilityFloor === true` → 跳过（`free_tier_blocked`）；
   - **难度底线保护**：`strictCapabilityFloor === true && tierRank(effectiveTier) < tierRank(difficulty)` → `below_difficulty_floor`（**无原生生图/生视频豁免**，保证两个生视频模型按难度精确分流）；
   - **向上借档控制**：`allowUpwardBorrow === false && tierRank(effectiveTier) > tierRank(difficulty)` → `upward_borrow_disabled`（`retry_escalate` 除外）；
   - **异构 3 级放宽（盲审/会诊传 `heterogeneousFrom`）**：仅在通过硬过滤的矩阵行内依次尝试：`不同 CLI 且不同家族` → `不同 CLI` → `不同家族`。

### 6.3 Step 3：限额切池同款接力（严格矩阵内）

`phase === "quota_failover"` 时：F1 同 CLI 不同额度池同款模型 → F2 不同 CLI 同款模型（**必须也在 `modelPool.entries` 中**，未选中的跨 CLI 同款绝不接力）。

### 6.4 Step 4：分档带 + 矩阵行序决胜

1. **显式指定（`explicitOverride`）**：详见 §7.2（受收敛后的新规则控制）。
2. **高难重试原地升 `effort`**：`phase === "retry_escalate"` 且 `originalDifficulty === "high"` 时，若当前行健康且支持更高 `supportedEfforts`，先原地升档返回 `matrix_retry_effort_bump`；否则排除当前行再走分档带。
3. **分档带顺序（`dispatchBias`）**：
   - `balanced`：`low → [low, medium, high]`；`medium → [medium, high]`；`high → [high]`。
   - `quality`：`medium → [high, medium]`；`low → [low, medium, high]`；`high → [high]`。
   - `economy`：每个难度带内将 `meta.fastLowCost === true` 的行排前，其余按行序。
4. **同带决胜（确定性顺序）**：
   1. `hasImages === true` 时，`effectiveVision === "native"` 优先于 `"file_fallback"`；
   2. 若请求携带 `preferredTags` / `preferredMeta`（如 `estimatedContextTokens >= 150_000` 自动加入 `"long_context"`）：按命中偏好项个数降序作为软决胜（无 `preferred*` 时该步全平，确保 **`rowIndex` 为纯粹唯一真相源**）；
   3. **矩阵从上到下的行索引 `rowIndex`（`0, 1, 2, ...`）**，无任何其他黑盒加减分。

### 6.5 Step 5 & Step 6：对齐推理强度、回退链与止损

- 按 `supportedEfforts` 对齐 `entry.defaultEffort ?? difficultyDefaultEffort(difficulty)`；
- 生成最多 **5 个**（按 `quotaPoolKey` 去重）的 `fallbackPreview`，同时在 `試测选模` 下直接把 `#1 首选` / `#2 回退` … 标到对应矩阵行上；
- 无命中时返回精准中文 `reasonSummary` + `actionHint`（`select_models` / `configure_matrix_cell` / `clear_cooldown` / `enable_upward_borrow`）；若 `unselectedMatchingCount > 0`，仅提示「在 `+ 选择模型` 中还有 N 个可用模型未加入，点击打开勾选」，**不在主屏/回执泄露未选模型名**。

### 6.6 演算示例（默认 4 模型能力矩阵）

默认矩阵（按个人偏好行序，`dispatchBias: "balanced"`、`allowUpwardTierBorrow: true`、`strictCapabilityFloor: true`）：

| 顺序 | 已选模型（CLI） | 读文档 | 深度决策 | 编码 | 视觉 | 生图 | 生视频 | 隐藏元数据 |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| `#1` | `Gemini 2.5 Pro` (`Antigravity`) | **难** | **难** | **难** | **难** | **难** | **难** | `工具 · 1M` |
| `#2` | `Gemini 2.5 Flash` (`Antigravity`) | **简** | — | **简** | **简** | **简** | **简** | `工具 · 1M · 轻量` |
| `#3` | `Claude Opus` (`Antigravity`) | **难** | **难** | **难** | **难** | — *(已手动取消)* | — | `工具 · 200K` |
| `#4` | `DeepSeek Flash` (`OpenCode`) | **简** | — | **简** | — | — | — | `工具 · 128K · 轻量` |

> 若 Owner 另外勾选了 `Gemini 2.5 Pro (OpenCode)` 排在 `#2`，则它作为 `#1` 冷却时的跨 CLI 同款接力候选；未勾选的 `Runway Gen-4`、`GPT-5 Codex` 等模型在全站完全隐藏、不参与任何计算。

1. **读文档 · 简单**：`[读文档] + 简` → 精确带命中 `[#2 Gemini 2.5 Flash, #4 DeepSeek Flash]` → 因 `#2` 在 `#4` 上方，`#2` 胜出，回退 `#4 DeepSeek Flash` → `#1 Gemini 2.5 Pro`（不同池/借档）。若 Owner 把 `DeepSeek Flash` 拖到 `#2` 上方，立刻改为 `DeepSeek Flash` 首选。
2. **深度决策 · 困难**：`[深度决策] + 难` → `#2` 与 `#4` 均因 `深度决策 = —` 被剔除；精确带命中 `[#1 Gemini 2.5 Pro, #3 Claude Opus]` → `#1` 首选、`#3`（`antigravity:3p`）回退。
3. **生视频 · 简单 vs 困难**：
   - `[生视频] + 简` → `#2 Gemini 2.5 Flash`（格为 `简`）**精确命中 `#1 首选`**，回退 `#1 Gemini 2.5 Pro`（向上借档 `难`）。
   - `[生视频] + 难` → `#2` 因 `简 < 难` 被跳过，`#1 Gemini 2.5 Pro` **精确命中 `#1 首选`**；若关闭向上借档且查 `[生视频] + 中`，无精确 `中` 行 → 清晰止损 `enable_upward_borrow` 并提示可在矩阵把某格调为 `中`。
4. **个人偏好 + `生图` 设为 `—` 遵守单真源**：若 Owner 把 `#3 Claude Opus` 的 `生图` 格保持 `—`（即使其所属 CLI `Antigravity` 含 `native_image_gen`），请求 `[生图] + 难` 时 `#3` **绝不**被选中，仅 `#1 Gemini 2.5 Pro` 命中。
5. **连续 429 冷却回退**：若 `#1 Gemini 2.5 Pro` 所在 `antigravity:gemini` 触发冷却，请求 `[深度决策, 编码] + 难`：
   - 若池内**有**已选的 `Gemini 2.5 Pro (OpenCode)` → Step 3 F2 跨 CLI 同款接力命中；
   - 若池内**无** → 直接按矩阵行序回退至 `#3 Claude Opus (antigravity:3p)`；若池外虽有 `OpenCode` 版 `Gemini 2.5 Pro`，也因全站隐藏不变量**绝不**偷接。

---

## 7. 全站模型可见性契约与上游集成（Audited App-Wide Contract）

### 7.1 全仓模型列表 / 选择器 / API 入口完整审计清单（16 项）

已对当前隔离工作区全面检索，以下为所有会列出、选择、持久化或暴露模型的入口与 v3.1 改造契约：

| # | 模块 / 文件（已核实路径与行号） | 现行行为 | v3.1 全站隐藏契约 |
| :--- | :--- | :--- | :--- |
| 1 | `apps/web/src/components/StudioSettingsView.tsx:2406-2530` | 铺开预设 + 全量目录 + 5 梯队 + 8 活动 | 主屏**仅**渲染已选模型能力矩阵 + 折叠偏好；未选模型**仅**在点开 `+ 选择模型` 弹窗（或首次空状态第 1 步）可见 |
| 2 | `apps/web/src/components/settings/DispatchSimulatorDialog.tsx:28-145` | 接收全量 `models` 并展示所有候选跳过项 | 仅接收/展示矩阵内已选模型；未选模型不出现于任何下拉或跳过明细 |
| 3 | `apps/web/src/components/composer/ComposerModelSelector.tsx:163-244`（经 `WorkerLiveChatPanel.tsx:931`、`ProjectWorkerLiveSessionView.tsx:758` 调用） | 遍历 `providers[].models` 展示全量探测模型（仅经 `sanitizeCleanBaseModels` 去重 effort） | 仅渲染已选模型（按矩阵顺序排布，可按 CLI 分页签，隐藏无已选模型的 CLI）；顶部固定 **`自动（按能力矩阵调度）`**（调用 `POST .../handoff` `{ mode: "auto" }`）；若当前会话绑定了已移出模型，不列在下拉选项中，仅触发器/提示行显示 `已移出我的模型` + `切回自动` |
| 4 | `apps/web/src/components/right-dock/execution-pane-shared.tsx:303-380`（`ManualHandoffForm`） | 读 `runtimeStatus.providers` / `getRuntimeProviders()` 渲染自由 `<datalist>` 候选 | 只列有已选模型的 CLI 及该 CLI 下的已选模型（改为 `StudioSelect`），禁止自由输入未选模型 |
| 5 | `apps/web/src/components/ProjectDispatcherChatView.tsx:1505-1511`、`StudioGlobalDispatcherChatView.tsx:796-800` | 读取 `thread.dispatcherModel` / `studioSettings.dispatcherModel` 显示当前总控模型 | 若显示名对应模型已被移出矩阵，展示 `已移出 · 下轮自动回退` 克制小标并提供 `切回自动`（项目级调 `PATCH /api/projects/:projectId/dispatch/settings` 清空为 `null`；全局级调 `PATCH /api/studio/settings` 将 `pinnedCoordinator` 置 `null`） |
| 6 | `apps/web/src/components/right-dock/MemberProfileRightDockPane.tsx:117-193,902-955` | `profile-provider-input` / `profile-model-input` 为手输文本框（`turnModelPrefs`） | 替换为基于已选模型的 `StudioSelect`（首项 `跟随全局自动调度`）；若历史绑定的 `modelId` 已被移出，顶部显示 `已移出我的模型` + `切回自动`，不混入下拉列表 |
| 7 | `apps/web/src/components/team/MemberTemplateEditorModal.tsx:115-215,483-534` | 模板中 `providerId` / `modelId` 为手输文本框（`turnModelPrefs`） | 同上，改为基于已选模型的 `StudioSelect` + 过期绑定 `已移出我的模型` 提示与一键清空 |
| 8 | `StudioSettingsView.tsx` 底部「全局调度偏好」（`pinnedCoordinator`） | 无（原为独立 `dispatcherAgent/Model` 与 `dispatch_coordinate` 首选） | 下拉仅含 `自动从矩阵选择` + 已选模型；若 `pinnedCoordinator` 被取消勾选，提示 `已移出我的模型` + `切回自动` |
| 9 | `apps/web/src/components/onboarding/steps/RuntimeStep.tsx:38-219` & `FinishStep.tsx:20-86` | 展示单选默认 CLI/模型 + 预设 | 升级为与空状态一致的极简两步引导：**Step 1 勾选「我要用的模型」（显式传 `?includeUnselected=1`）** → **Step 2 预览/微调能力矩阵**；`FinishStep` 仅汇总已选数量与首选模型 |
| 10 | `apps/server/src/http/routes/dispatch.routes.ts:310,317` & `apps/web/src/lib/store.tsx:3010,3338` | `GET /api/runtime/status` 与 `GET /api/runtime/providers` 全量返回 `providers[].models` | v3.1 服务端默认 `scope=selected` 过滤 `providers[].models` 为仅已选模型；仅 `?includeUnselected=1`（**须 `governance_manage`**）返回全量 |
| 11 | `apps/server/src/http/routes/dispatch.routes.ts:329,344` & `430` | `GET /api/runtime/model-catalog`、`POST /dispatch/simulate`、`GET /api/studio/settings` 返回全量模型与旧列 | 默认仅返回矩阵模型 + 实时快照，`/simulate` 仅返回匿名 `unselectedMatchingCount`，`GET /studio/settings` 脱敏旧列中的未选模型 ID |
| 12 | `apps/server/src/http/routes/dispatch.routes.ts:827,1022` | `PATCH /dispatch/settings` 与 `POST /tickets/:ticketId/handoff` 接受任意 `modelId` | 新增 `mode?: "auto" \| "manual"` 支持；非 auto 写入未选模型返回 `400 MODEL_NOT_SELECTED`（允许 `null`/空串切回自动） |
| 13 | `apps/server/src/http/routes/org.routes.ts:201,212,224,272,470,1320,1348` & `apps/server/src/org/bot-turn-runner.ts:93-103,456-500` | `org.routes.ts` 接受任意 `turnModelPrefs`；`AcpBotDriver` 无矩阵感知，直接透传 `req.modelId` | 直接新建/编辑路由（L201/L212/L1320）新改动未选 `(providerId, modelId)` 返回 `400 MODEL_NOT_SELECTED`；`clone/import/instantiate/rollback`（L224/L272/L470/L1348）允许保留为过期绑定并 UI 标注。`BotTurnRunner` 运行前校验：若绑定已移出**或**处于冷却/离线，统一按 **`[text] + toolCalling`、`low` 优先再借档 `medium/high`** 从矩阵回退；若矩阵为空或无合格行，则 cleanly `hold` 本回合（绝不跑未选模型） |
| 14 | `apps/server/src/scheduling/scheduling-mcp-gateway.ts`（`coord_route`, `global_coord_route`, `worker_consult_peer`, `worker_request_review`, `worker_delegate_stage`） | 接收可选 `providerId`/`modelId`/`targetProviderId`/`targetModelId`、`activity`、`requiredCapabilities` | 统一新增可选 `requiredTags`（与 `requiredCapabilities` 合并）；未知/已删 `custom:*` 立即报错回显有效清单；显式传未选 `modelId` 策略见 §10.3 #2 |
| 15 | `apps/web/src/components/v3/qa/P6aOverlayGallery.tsx:511` & `P6bMobileGallery.tsx:408` | 传入静态演示 `providers` 渲染 `ComposerModelSelector` | 对齐更新为「仅含已选模型 + 自动调度」示例数据 |
| 16 | `apps/server/src/http/routes/org.routes.ts:977-1001`（经 `gsorg-tool-executor.ts:569-570` → `work-item-service.ts:1570` → `scheduling-orchestrator.ts:12699`） | `POST /api/projects/:projectId/work-items/:itemId/dispatch-ticket` 接受可选 `providerId`/`modelId` | 新增矩阵归属校验：非空未选 `(providerId, modelId)` 返回 `400 MODEL_NOT_SELECTED` |

> **附带检查**：`apps/server/src/scheduling/acp-provider-registry.ts` 与 `apps/server/src/services/dispatcher-service.ts` 内部仍保留完整探测缓存，以便 `ModelPickerModal`（`?includeUnselected=1`）随时秒开；但所有面向终端用户视图与默认接口的导出均经过单一过滤助手 **`filterProvidersToSelectedPool(providers, modelPool)`**。

### 7.2 移出模型后的边缘态与 `explicitOverride` 收敛策略

1. **取消勾选时的友好提醒（不阻断）**：在「选择/管理模型」弹窗里取消勾选某模型时，若该模型正被 `pinnedCoordinator`、某项目线程、某成员模板或某 Bot 绑定，行内显示克制提示（例如 `正被「主总控」引用，移出后将自动回退`），**允许直接取消勾选**，不弹强阻断报错弹窗。
2. **原绑定处 UI 表现**：
   - 该模型从**所有**下拉选项中立刻消失；
   - 仅在原绑定字段旁显示中性/琥珀小徽章 **`已移出我的模型`**（不再展示为可选值）及一键按钮 **`切回自动`**。
3. **运行时无感回退**：
   - 若某旧线程、Bot（`bot-turn-runner.ts`）或 `pinnedCoordinator` 仍存着已移出模型的 ID：启动新一轮回合/总控时，调度器检测到 `!isModelInPool(providerId, modelId)`，**自动回退至矩阵内可用模型**并写入一条透明调度事件（不中断当前在跑回合、不报死错、绝不偷用池外模型）。
4. **收敛后的 `explicitOverride` 规则**：
   - 由于未选模型已从 `ComposerModelSelector` 等所有 UI 下拉彻底移除，`explicitOverride` 在正常使用中只剩两类来源：
     - **A. 已选模型**：若它健康且满足硬模态，直接命中（可绕过 `dispatchBias` / 难度偏好带）；若冷却/离线/缺硬模态且 `strictExplicitOverride === true` 或 `manual_handoff` → 清晰止损；若 `strictExplicitOverride` 为假 → 自动回退至矩阵内其他健康模型。
     - **B. 历史 API / MCP 直传未选模型 ID**：遵循全站隐藏不变量，**默认绝不运行未选模型**（见 §10.3 #2 请 Owner 最终确认）。

### 7.3 其他上游集成与文档锚点更新

- **`apps/server/src/scheduling/scheduling-orchestrator.ts`**：
  - 项目总控（L7468-7584）与全局总控（L6710-6820）提示词改为要求输出 `requiredCapabilities[]`（含动态注入的自定义列 id+label）+ `difficulty`；
  - `pinnedCoordinator === null` 时仅在冷启动/冷却故障切换时从矩阵按 `[text] + toolCalling + medium` 选模，**不**因设置页拖拽排序或改格而中断已运行健康温会话；
  - Explorer 固定请求 `[reasoning] + high`；发射前预检与追单带图沿用 `hasImages → vision`；
  - 视 Owner 对 §10.3 #1 的决策决定是否补充 `buildVideoGenExecutionContractPrompt()` 及视频插件注册表。
- **`apps/server/src/scheduling/merge-escalation-router.ts`**、**`cross-cli-collaboration.ts`**：全部只在矩阵内求解（L1 合并请求 `[coding, reasoning] + toolCalling`，`medium → high` 升档 + 异构偏好）。
- **`apps/web/src/components/ExecutionTraceNetworkView.tsx`**：展示命中的矩阵列、`difficulty`、矩阵行号（`#1`）与中文决策摘要。
- **`apps/web/src/lib/settings-catalog.ts`**：更新搜索锚点至 `settings-capability-matrix-section`、`settings-global-dispatch-prefs-section`（移除旧 `preset`/`ladders`/`activity`）。

**旧 `activity` / `taskType` 兼容映射（后端静默转换，UI 不再暴露）**：

| Legacy `activity` | Legacy `taskType` | 默认 `matrixRequired` | 默认 `metaRequired` | 默认 `difficulty` |
| :--- | :--- | :--- | :--- | :--- |
| `dispatch_coordinate` | — | `["text"]` | `["tool_calling"]` | `medium` |
| `explore_decide` | `design` | `["reasoning"]` | `[]` | `high` |
| `code_build` | `coding` | `["coding"]` | `["tool_calling"]` | `medium` |
| `ui_visual` | `frontend_ui` | `["coding", "vision"]` | `["tool_calling"]` | `medium` |
| `verify_review` | `qa_verify` | `["reasoning", "coding"]` | `[]` | `medium` |
| `merge_resolve` | `integration` | `["coding", "reasoning"]` | `["tool_calling"]` | `medium` |
| `image_create` | `art_audio`（显式生图） | `["image_generation"]` | `[]` | `medium` |
| `quick_assist` | `docs_ops` | `["text"]` | `[]` | `low` |

---

## 8. 设置中心 UI/UX 规范（Desktop `1440×900` + Mobile `390×844`）

### 8.1 桌面主屏（`CLI 与模型` · 极简清爽）

1. **标题行**：
   - 左侧：`CLI 与模型` + 简洁副标题（`按矩阵行顺序与单元格难度动态选模，未选模型全站隐藏`）+ 克制状态小字（`改动已自动保存`）；
   - 右侧仅 2 个动作按钮（遵循主区 ≤3 动作铁律）：**`试测选模`**（切换按钮，**默认收起**）与 **`+ 选择模型`**（主按钮，打开 Step 1 弹窗）。
   - **主屏无常驻大试筛横条，无未选中模型列表。**
2. **可展开「试测选模」紧凑条（默认隐藏）**：
   - 点击 **`试测选模`** 后在矩阵正上方滑出单行紧凑条：能力列多选 pill（6 核心 + 自定义）+ `简 | 中 | 难` 分段器 + `附带图片` / `模拟主选冷却` 小开关 + 一行极简结果摘要（如 `首选 #1 Gemini 2.5 Pro · 回退 #3 Claude Opus`）。
   - **直接联动下方矩阵高亮**：命中的首选行左沿标钢蓝细条 + `#1 首选` 小徽章；回退行标 `#2 回退`；未命中行整体降透明并显示简短原因（`缺「视觉」` / `简 < 难` / `冷却中`）。
3. **主体「能力矩阵」卡片（`id="settings-capability-matrix-section"`）**：
   - 顶栏左侧：`能力矩阵` + `N 个模型`（禁止 `4/10` 式计数芯片）；右侧：`偏好 Gemini 置顶` 快捷按钮 + `+ 能力`（内联新增自定义列，如 `3D`、`音频`）。
   - **表格列**：`偏好顺序` | `模型`（名 + CLI 短名 + 上下文小字 `1M` + 状态圆点 + 必要的 `CLI` 工具/读图降级微标） | `读文档` | `深度决策` | `编码` | `视觉` | `生图` | `生视频` | *自定义列…* | `操作`（`↑↓` + `⋯`）。
   - **单元格交互（唯一真源）**：
     - 显示状态：`—`（弱灰短横线，表示不承担）、`简`（中性淡底）、`中`（略深中性/钢蓝细边）、`难`（克制钢蓝软底 + 钢蓝字）；
     - **点击单元格**就地弹出轻量 4 项小浮层（`— 不承担` / `简 简单` / `中 中等` / `难 困难`），一键即改并自动保存，支持键盘方向键/Escape。
   - **行操作**：桌面拖拽手柄 + 触控友好 `↑` / `↓` 按钮；行尾 `⋯` 菜单收纳低频操作：`默认推理强度`、`技术属性（工具调用 / 长上下文 / 轻量快速）`、`恢复默认能力`、`移出矩阵`（弹出带 **撤销 Undo** 的 Toast）。
4. **底部折叠「全局调度偏好」（`id="settings-global-dispatch-prefs-section"` · 默认折叠）**：
   - 摘要行：`均衡推荐 · 严格难度底线 · 允许向上借档 · 跨 CLI 同款接力`。
   - 展开内容：`调度倾向`（`均衡推荐 | 质量优先 | 省流优先`）、`严格难度底线保护`（**不受** `额度与订阅` 中限额回退总开关禁用）、`同难度耗尽时允许向上借档`（同上独立生效）、`优先同 CLI 换池接力`、`同款模型跨 CLI 接力`、`连续 429 自动视同短冷却`（后 3 项带小字提示「仅在额度与订阅开启限额自动回退时生效」，不硬禁用）、`固定总控模型`（仅列已选模型；若原绑定已移出则显示 `已移出我的模型` + `切回自动`）。

### 8.2 Step 1「选择/管理模型」弹窗（唯一能看到未选模型的地方）

- 点击 **`+ 选择模型`** 打开 `Dialog`（移动端自动转底部 `Sheet`），显式请求 `?includeUnselected=1`。
- 工具栏：搜索框 + CLI/家族快速筛选（`全部`、`Gemini`、`DeepSeek`、`Claude`、`生视频`、`Antigravity`、`OpenCode`、`隐藏未鉴权`）+ **`刷新探测`**。
- 分组列表：按 CLI 展示协议能力徽章（`传图`, `工作区`, `MCP`, `推理强度`, `热切`, `生图工具`, `视频工具`, `多池`）与该 CLI 下所有已探测模型，行左侧为勾选框：
  - 勾选 → 即时加入下方矩阵（自动预填 `cells` 与 `meta`；若属 `preferredFamilies` 自动插入对应偏好段）；
  - 取消勾选 → 即时移出矩阵与全站下拉；若正被总控/成员/线程引用，行内显示不阻断提示（`正被「主总控」引用，移出后自动回退`）；
  - 新探测模型标注克制 **`新发现`** 徽章，默认不勾选；
  - 底部右侧仅显示统计（`已选 N 个模型`）与 **`完成`**（所有勾选即时自动保存，无需提交）。

### 8.3 首次空状态引导（两步流程）

当 `modelPool.entries.length === 0` 时，主屏直接呈现干净的两步空状态卡片：
- **步骤指示**：`① 先选你要使用的模型` → `② 配置能力矩阵`；
- **第 1 步内容**：直接内嵌清爽的已探测模型勾选列表（含搜索、`Gemini` 筛选、`一键选推荐 4 个模型` 快捷按钮）；
- **主动作**：`下一步：配置能力矩阵（已选 N 个）`，点击后无缝进入常规能力矩阵主屏（若直接勾选 0 个，按钮禁用）。

### 8.4 Mobile `390×844` 视图

- 顶部紧凑 `44px` 顶栏（`CLI 与模型` + `试测` + `+ 选模`），下方 `26px` 状态/额度细条。
- **不硬塞宽横向滚动表格**，改为**仅展示已选模型的卡片列表**：
  - 卡片头：`#N` + 模型名 + CLI 短名 + `↑` / `↓` / `⋯`；
  - 卡片体：紧凑 **3×2（或自适应 3 列）可点击能力小格矩阵**（如 `读文档 · 简`、`深度决策 · —`、`生视频 · 难`），点击小格弹出底部 4 项 `ActionSheet`（`— / 简 / 中 / 难`）；
  - 试测开启时卡片直接高亮钢蓝边框并标 `#1 首选 / #2 回退`，未命中卡降透明并显示原因；
  - 点击 `+ 选模` 呼出底部 `Sheet` 勾选模型；底部维持 4-Tab `MobileTabBar` 与零横向滚动。

### 8.5 与「额度与订阅」（`quotas`）去重分工

| 设置项 | 归属分区 |
| :--- | :--- |
| 选模弹窗、能力矩阵、自定义列、调度倾向、严格难度底线、向上借档、优先同 CLI 换池、跨 CLI 同款接力、连续 429 短冷却、固定总控模型 | `CLI 与模型` (`models`) |
| 启用限额自动回退总开关、余量预警阈值（`safetyBufferPercent`）、订阅额度进度、冷却池列表与手动「解除冷却」、每日预算 USD | `额度与订阅` (`quotas`) + 一条跳转「前往能力矩阵与调度偏好 →」 |

---

## 9. 无损迁移（v2 → v3.1）、分期路线与验证策略

### 9.1 确定性无损迁移（`migrateV2ToV3ModelPool`）

读取 `studio_settings` 时若 `dispatch_schema_version < 3` 且 `model_pool_json` 为空，内存执行幂等懒迁移（不破坏旧列），用户首次写操作时落盘 `dispatch_schema_version = 3`：

1. **未探测防护**：若当前所有 CLI 均无可用模型列表，仅在内存保留旧引用，绝不覆盖写入空矩阵。
2. **7 级去重播种 `entries[]`**（上限 64；v1 先经 `migrateV1ToV2DispatchConfig` 归一）：
   - `explore_decide` 首选 + `reasoning:high` → `coding:medium` + `code_build` 首选 → `vision:any` + `ui_visual` 首选 → `image_generation:any` + `image_create` 首选 → `text:low` + `quick_assist` 首选 → 其余启用活动首选（`verify_review`, `merge_resolve`, `dispatch_coordinate`）。
   - 跳过 `model_catalog_overrides_json` 中 `enabled: false` 的模型与未显式引用的 `free` 模型；
   - **彻底丢弃 `activityRule.enabled === false` 的脏规则**（修复 v2 Bug）。
3. **翻译为 `cells` + `meta`（含 CLI 生图能力保真）**：
   - 将每个播种模型的 `effectiveCapabilities`（`builtin ∪ acp_probe ∪ override`）逐列映射进 `cells`（取 `capabilityTiers[cap] ?? defaultTier`，`free` 映射 `"low"` 并置 `isFreeTierHint: true`）；
   - **保留 v2 CLI 生图能力**：若某模型原本处于 v2 `capabilityPools["image_generation:any"]` 或 `activityRouting.image_create.preferredTarget`，且其所属 CLI（经 `ImageGenCapabilityRegistry.augmentProviders()` 增强）具备 `native_image_gen`，则在迁移时自动为该行预填 `cells.image_generation = defaultTier`，绝不静默丢失既有生图路由；
   - 将 `tool_calling` / `long_context` / `fast_low_cost` 与 `contextWindowK` 迁入 `meta`。
4. **全新安装冷启动（严格遵循 Owner「先选模型」原则）**：全新安装且旧配置完全为空时，**不再**在后台异步自动塞入 4 个模型（消除 `getSettings()` 同步与 `listProviders()` 异步竞态，且绝不在用户勾选前擅自隐藏其余模型），而是保持 `modelPool.entries = []`，直接呈现 §8.3 **两步空状态引导**（内嵌「一键选推荐 4 个模型」快捷按钮供用户显式确认）。仅存量 v1/v2 升级走第 2–3 步自动无损迁移。
5. **新探测模型**：永不自动入矩阵（`newModelPolicy: "catalog_only"`）。

### 9.2 分期实施路线（4 Phases）

- **Phase 1 — 协议、矩阵纯核心、迁移 `046` 与默认过滤 API**：`packages/protocol` 落地 `MATRIX_CORE_CAPABILITIES`、`HIDDEN_META_CAPABILITIES`、`ModelPoolEntrySchema.cells`、`resolveModelPoolDispatch()`、`migrateV2ToV3ModelPool()`、`filterProvidersToSelectedPool()`；新增 `046_model_pool_tag_dispatch.sql`；改造 `dispatch.routes.ts`（`status`/`providers`/`model-catalog` 默认 `scope=selected` + `?includeUnselected=1`、写校验 `400 MODEL_NOT_SELECTED`、`/simulate`、`PATCH /model-catalog` 兼容适配器）。
- **Phase 2 — 服务端全链路接入与防泄露**：切入 `CapabilityDispatchResolver`、`scheduling-orchestrator.ts`、`scheduling-mcp-gateway.ts`、`routing-and-skills-service.ts`、`merge-escalation-router.ts`、`cross-cli-collaboration.ts`、`org.routes.ts`、`bot-turn-runner.ts`（含 stale-binding 自动回退）、`acp-provider-registry.ts`（`video_generation` 与 `authStatus`）。
- **Phase 3 — 前端全站改造与矩阵 UI**：新增 `CapabilityMatrixPanel.tsx`、`ModelPickerModal.tsx`、`MatrixEmptyOnboarding.tsx`、`GlobalDispatchPreferencesSection.tsx`、`model-pool-ui.ts`；移除 `CapabilityLaddersPanel.tsx`、`ActivityRoutingPanel.tsx`、`ModelCatalogPanel.tsx`；改造 `ComposerModelSelector.tsx`、`ManualHandoffForm`、`MemberProfileRightDockPane.tsx`、`MemberTemplateEditorModal.tsx`、`RuntimeStep.tsx`、`FinishStep.tsx`、`ExecutionTraceNetworkView.tsx`、`settings-catalog.ts`、`P6aOverlayGallery.tsx`/`P6bMobileGallery.tsx`。
- **Phase 4 — 回归测试与双端视觉验收**：更新既有单测并补齐「全站隐藏不变量」自动化断言与视觉验收。

### 9.3 验证策略

```bash
node scripts/check-migrations.mjs
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run build
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm test
node scripts/verify-ui-v3-visual.mjs
npm run verify:ui-real
```

重点必测用例：
1. **全站隐藏不变量（API + UI）**：未选模型不出现在 `GET /api/runtime/status`、`GET /api/runtime/providers`、`GET /api/runtime/model-catalog`（无 `?includeUnselected=1`）、`ComposerModelSelector`、`ManualHandoffForm`、`MemberProfileRightDockPane`、`MemberTemplateEditorModal`、`pinnedCoordinator`、`DispatchSimulatorDialog` 及 `skippedCandidates` 中。
2. **矩阵单真源**：把 `生图`/`生视频` 格点为 `—` 后，即使 CLI 具备 `native_image_gen`/`native_video_gen` 也绝不被选中；两个 `生视频` 模型按 `简/难` 精确分流；多领域列 `min()` 短板校验。
3. **移出绑定边缘态**：取消勾选被 `pinnedCoordinator` / 旧线程 / Bot 绑定的模型 → 全站下拉立刻消失 + 原绑定处展示 `已移出我的模型` + 运行时无感自动回退进矩阵；写接口提交未选新模型返回 `400 MODEL_NOT_SELECTED`。
4. **Migration & Bug 修复**：v1/v2 → v3.1 幂等、保留 `tagTiers` 进 `cells`、丢弃 `enabled=false` 脏规则、离线不写空矩阵。
5. **同源一致性**：矩阵内 `试测选模` 与 `POST /api/studio/dispatch/simulate` 返回完全一致的首选与回退顺序。

---

## 10. 显式决策清单：Our Calls vs Left to Builder vs Open Decisions

### 10.1 Our Calls（默认设计，请 Owner 抽检）

1. **6 核心矩阵列 + 3 隐藏技术元数据**：默认只铺 `读文档 | 深度决策 | 编码 | 视觉 | 生图 | 生视频` + 自定义列；`工具调用 / 长上下文 / 轻量快速` 自动推断并收纳在行 `⋯` 菜单中，保证桌面清爽、移动端不臃肿。
2. **单元格是唯一真源（压倒 CLI 媒体工具推断）**：首次入矩阵会按模型+CLI 自动预填；一旦 Owner 把某格设为 `—`，运行时绝不再借用 CLI 媒体工具偷放行。
3. **服务端默认 `scope=selected` 过滤与权限隔离**：从 `GET /api/runtime/status`、`providers`、`model-catalog` 源头只返回已选模型，`GET /api/studio/settings` 脱敏旧列中的未选模型 ID；仅 `?includeUnselected=1`（**须 `governance_manage`**）供给弹窗和引导，防止普通成员或未来新组件意外枚举/泄露未选模型。
4. **取消勾选不阻断 + 过期绑定自动回退**：被引用模型允许直接移出，原绑定处显示 `已移出我的模型` 与一键 `切回自动`，运行时自动回退矩阵内健康模型且不中断当前在跑回合。
5. **矩阵行序即唯一同带决胜依据**：取消 v2 黑盒分数加减；仅带图任务优先原生 `acp_image_input`，其余严格从上到下按行序选出 `#1 首选 → #2 回退 → …`。
6. **无原生生图/生视频难度底线豁免**：所有领域列统一严格参与 `简 / 中 / 难` 匹配。
7. **多领域列取短板 `min()`**，`text` 与隐藏技术元数据不拉低专业列档位。
8. **总控温会话保护与策略开关独立性**：拖拽排序/改格绝不覆盖 `dispatcher_*` 且不打断健康温会话；`strictCapabilityFloor` 与 `allowUpwardTierBorrow` 不受「额度与订阅」中回退总开关禁用；`preferSameCli` 显式暴露于折叠偏好区。
9. **兼容写入边界**：`PATCH /api/runtime/model-catalog` 在 v3.1 下作为适配层只改已入矩阵行（绝不自动入矩阵）；`coord_route` 传入未定义 `custom:*` 列时立即报参数错并回显有效列表；`authStatus` 本期仅探测 OpenCode，其余标记 `"unknown"` 并采用 `隐藏未鉴权` 筛选。
10. **新探测模型永不自动入矩阵**（`newModelPolicy: "catalog_only"`），且主屏及 `skippedCandidates` 绝不泄露未选模型名称（仅在无匹配时提供匿名数量提示）。

### 10.2 Left to Builder（交由后续实现工程师决定）

- 拖拽排序实现细节（原生 HTML5 Drag / Pointer Events，需同时保留触控 `↑`/`↓` 按钮）。
- 单元格 4 项小浮层与移动底部 `ActionSheet` 的组件复用结构及具体 CSS class（归口 `apps/web/src/styles/v3/settings.css`，仅消费 `var(--gs-*)`）。
- 首次空状态「一键选推荐 4 个模型」按钮的具体挑选启发式权重（须优先已鉴权、非免费、覆盖不同难度与多模态）。
- 自动保存防抖毫秒数（建议单元格点击/排序即时或 `150ms`，文本备注 `400ms`）。

### 10.3 Open Decisions for Owner（待 Owner 拍板 · 源自 Builder Check v3.1）

1. **【高 · 影响 Phase 1–2 范围】插件挂载式「生视频」能力源注册表是否本期同步建设？**
   - 现状：仓库仅有 `apps/server/src/scheduling/image-gen-providers.ts`（`ImageGenCapabilityRegistry` 与 `StudioServerPlugin.imageGenProvider`）。
   - **选项 A（轻量聚焦 · 推荐）**：v3.1 本期交付 `生视频` 矩阵列 + `native_video_gen` ACP 探测词 + 单元格预填与手动配置 + 基础 `buildVideoGenExecutionContractPrompt()`，待首个视频插件接入时再泛化/新增 `VideoGenCapabilityRegistry`；
   - **选项 B（同步建设）**：Phase 1–2 同步新增/泛化媒体能力源注册表与 `StudioServerPlugin.videoGenProvider` 钩子。
2. **【中 · MCP/运行时直传未选模型 ID 的处理策略】**
   - 说明：全站所有 UI 下拉已彻底隐藏未选模型，且 HTTP 写接口（`handoff`/`dispatch/settings`/`org`/`dispatch-ticket`）已确定返回 `400 MODEL_NOT_SELECTED`。仅剩历史脚本/MCP 工具（`coord_route`、`global_coord_route`、`worker_consult_peer`、`worker_request_review`、`worker_delegate_stage`）仍可能直传一个未选模型 ID：
   - **选项 A（显式报错 · 推荐）**：立即返回结构化工具错误（提示该模型不在「我的模型」中并附当前可用能力列表），让调用方同轮改用标签或已选模型重试，绝不静默换跑别的模型；
   - **选项 B（静默回退）**：忽略该未选目标，直接按任务能力回退到矩阵内可用模型并记录一条审计事件。
