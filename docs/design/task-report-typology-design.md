---
status: canonical
version: 1.0
doc_type: decision
wiki: true
---

# 任务报告类型化设计规范（Typed Task Reports）

本文档定义 GameStudio 结构化任务报告的类型体系、领域专属版式设计、分类识别优先级与按类型完整度校验规范。

## 1. 设计目标与核心原则

1. **打破“所有任务同构”的一刀切模板**：保留工程架构五维报告在功能研发任务中的扎实优势，同时为美术视听、UI 交互、玩法策划、调研评估、缺陷排查、QA 验收与发布运维设计贴合其行业直觉的专属版式。
2. **首屏 3 秒可读懂（At-a-Glance Hero）**：不强塞教条化的“三问套话标题”，而是通过专属首屏结构让制作人一眼看出：**这一次是怎么做出来的、有哪些关键决策或取舍、最终效果如何**。
3. **零空壳噪音（Zero Empty-Boilerplate）**：非架构类任务不再渲染空白的「技术选型」「架构设计」栏位，也不会因此被误扣完整度；若某份报告确实附带了跨领域补充信息，仍无损温和展示。
4. **报告类型与调度岗位正交**：`TaskReportType` 反映的是**任务交付性质**而非僵化绑死岗位；系统按工单元数据与内容自动推断，也支持 Worker 自主指定及制作人在线手动切换（切换时不丢弃已填写内容）。

## 2. 八类报告类型体系与专属版式

| 枚举 (`TaskReportType`) | 名称 | 短标签 | 专属领域键 (`typedData`) | 完整度核心维度 | 版式核心结构 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `engineering_feature` | 功能与架构实现 | 功能架构 | _通用五维_ | 5 项：`decisions` / `technicalChoices` / `architecture` / `implementation` / `outcome` | 摘要 → 关键决策 → 技术方案与选型 → 整体架构（含 Mermaid 渲染）→ 实施与 Diff → 门禁与验收 |
| `bugfix_investigation` | 缺陷排查与修复 | 缺陷修复 | `bugfix` | 4 项：`rootCause` / `fixPlan` / `decisions` / `verification` | 摘要 → **「现象 → 根因 → 修复」三联诊断卡** + 复现与影响面 → 修复决策 → 代码 Diff → 回归验证清单 |
| `ui_ux_craft` | 界面与交互设计 | 界面交互 | `uiUx` | 4 项：`visualSummary` / `rationale` / `implementation` / `verification` | 摘要 → **实机效果图画廊置顶** → **改前/改后对比卡与依据** → 设计令牌 → 组件落地 Diff → 双主题与多端验收 |
| `art_asset` | 美术与视听资产 | 美术视听 | `artAudio` | 4 项：`creativeDirection` / `assetDeliverables` / `productionProcess` / `qualityCheck` | 摘要 → **视听成品展台置顶** → **视听资产规格清单** → 风格方向与依据 → 制作管线与集成 → 质检清单 |
| `game_design` | 玩法与系统策划 | 玩法策划 | `design` | 4 项：`designCore` / `decisionsAndRationale` / `deliverables` / `validation` | 摘要 → 核心体验目标与机制/公式 → **三态需求锁定表**（`locked` / `target` / `assumption`）→ 策划决策 → 待拍板问题 → 固化 Wiki 策划案直达 |
| `research_evaluation` | 调研与方案评估 | 调研评估 | `research` | 4 项：`scopeAndMethod` / `findingsAndEvidence` / `comparisonAndRationale` / `recommendation` | 摘要 → **最终推荐方案与下一步行动置顶** → **候选方案横向对比矩阵** → 分级证据发现（`verified` / `inferred` / `pending`）→ 调研方法 |
| `qa_verification` | QA 验收与质量审计 | QA 验收 | `qa` | 4 项：`verdict` / `testMatrix` / `evidence` / `defectsAndFollowups` | **放行判定横幅**（`pass` / `conditional_pass` / `fail`）+ 缺陷分级计数 → 摘要 → **分级缺陷清单** → 测试覆盖矩阵 → 门禁与实机留证 |
| `release_ops` | 发布运维与文档整理 | 发布运维 | `releaseOps` | 4 项：`scopeAndChanges` / `execution` / `rationale` / `verificationAndRollback` | 摘要 → 发布范围与变更清单 → 交付产物与目标渠道 → 操作流水 → **回滚预案与应急策略** → Wiki 同步与门禁 |

## 3. 分类识别优先级（`resolveTaskReportType`）

1. **显式声明最高优先**：读取持久化 `report_type` 或入参 `reportType`（支持中文与历史别名归一化）；命中时标记 `reportTypeInferred: false`。
2. **领域子块命中**：当 `typedData` 中某领域专属对象非空（如 `artAudio` / `uiUx` / `bugfix` / `research` / `design` / `qa` / `releaseOps`）时自动识别对应类型。
3. **工单路由类型与文本启发式**：综合工单 `taskType`（`SchedulingTaskType`）、`roleLabel`、`title`、`mandate` 与产物媒体类型进行确定性判定；缺省回退 `engineering_feature`。

## 4. 前后端交互与扩展约束

- **历史记录零破坏兼容**：缺少 `report_type` / `typed_data_json` 的存量记录通过 `resolveClientReportType` 与 `synthesizePayloadFromJob` 自动识别并合成基础领域数据，保证老数据可读可改。
- **Worker 动态提示闭环**：`SchedulingOrchestrator` 在生成派单提示词、`SchedulingMcpGateway` 在响应 `tools/list` 时，依据工单特征动态提示推荐的 `reportType` 与 `typedData` 重点字段，严禁出现 JSON Schema union type array。
- **视觉克制与排版一致**：报告类型标签、来源标签与完整度标签均使用 `gs-badge-neutral`，仅在 QA 放行结论、严重缺陷、待确认假设、调研推荐与门禁校验中克制使用 `--gs-success / --gs-warning / --gs-danger` 语义色。
