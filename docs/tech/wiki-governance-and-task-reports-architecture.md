---
status: canonical
version: 2.0
doc_type: architecture
wiki: true
---

# Wiki 准入边界治理与类型化任务报告体系架构规范

本规范定义了 GameStudio 中「核心 Wiki 知识资产」与「类型化结构化任务报告体系」的双轨分层边界、准入判定机制、八类任务报告数据模型与前后端交互协议（配套策划设计见 [task-report-typology-design.md](../design/task-report-typology-design.md)）。

## 1. 双轨知识分层原则

1. **核心 Wiki（`ProjectKnowledgeService`）**：
   - 仅沉淀最终固化的长期核心知识资产：策划案（`gdd`）、核心决策与硬约束（`decision`）、整体架构与技术规范（`architecture`）、UI/美术设计系统与正式参考图（`design_system`）、长期验证基线与项目指南（`baseline`）、显式纳入的核心参考（`reference`），以及核心三账本（`docs/_ledger/*`）。
   - 历史规划目录（`docs/superpowers/*`、`docs/archive/*`）保持既有 `superseded` / `archived` 隔离语义，不覆盖现行 `canonical` 约束。
   - **禁止**单次任务的过程记录、实现/交付/修复/发版/验收报告、过程截图与临时会议笔记进入默认 Wiki 列表。
2. **类型化任务报告体系（`TaskReportService`）**：
   - 承接所有任务的过程产物、单次任务总结与跨任务汇总。
   - 按实际交付性质区分 8 种报告类型（`engineering_feature`、`bugfix_investigation`、`ui_ux_craft`、`art_asset`、`game_design`、`research_evaluation`、`qa_verification`、`release_ops`），由通用底座字段（`executiveSummary`、`decisions`、`technicalChoices`、`architecture`、`implementation`、`outcome`、`processArtifactPaths`、`wikiDocsUpdated`）与类型专属 `typedData`（`bugfix`、`uiUx`、`artAudio`、`design`、`research`、`qa`、`releaseOps`）共同组成，并按所属类型动态计算完整度评分与缺失维度（如工程实现为 5 维，其余 7 类各自为 4 项核心维度，避免对非技术任务误扣分）：
     1. **关键决策（`decisions`）**：决策议题、最终结论、依据、未采纳备选与决策归属（`producer / worker / constraint / team`）。
     2. **技术选型与架构（`technicalChoices` / `architecture`）**：技术议题与权衡、整体架构概述、模块职责、数据流、架构边界与 Mermaid 图（仅工程架构类重点要求，其余类型按需补充不展示空壳）。
     3. **实施与过程产物（`implementation` / `processArtifactPaths` / `wikiDocsUpdated`）**：实施做法、有序步骤、改动文件清单与 Diff 关联、过程产物及同步固化的 Wiki 文档。
     4. **领域专属信息（`typedData`）**：按类型承载根因诊断、改前改后对照、视听资产规格、三态需求表、候选方案对比矩阵、QA 放行与缺陷清单、发布产物与回滚预案。
     5. **达成效果与验收证据（`outcome`）**：达成效果、量化指标、确定性门禁结果、测试与实机验收证据、遗留风险。

## 2. Wiki 准入判定规则与 Frontmatter 协议

`evaluateWikiAdmission` 按以下优先级执行 0-Token 确定性判定（保留 macOS `(stat.dev, stat.ino)` 与大小写无关路径双重去重）：

1. **Frontmatter 显式声明（最高优先级）**：
   - `wiki: false`、`admission: excluded` 或 `doc_type: task_report | process_artifact` -> 强制排除出 Wiki；
   - `wiki: true`、`admission: admitted` 或 `doc_type: gdd | decision | architecture | design_system | baseline | reference` -> 显式准入 Wiki。
2. **固定保护区与隐藏目录隔离**：
   - `docs/_ledger/*`、根目录核心指南（`AGENTS.md`、`README.md`、`GAME_DESIGN.md`、`GDD.md`、`ARCHITECTURE.md`）与既有历史隔离区保持准入/隔离语义；
   - `.gamestudio/*`（含 `.gamestudio/task-reports/*.md`）等隐藏目录永不进入 Wiki。
3. **老旧项目导入兜底拦截**：
   - 过程目录（`docs/_reports/`、`docs/reports/`、`docs/tasks/`、`docs/screenshots/`、`docs/notes/`、`docs/logs/`、`docs/meetings/`、`docs/handoff/` 等）与根目录 `CHANGELOG.md` 默认拦截；
   - 未显式标注 `wiki: true` 且非受保护核心锚点（`*-baseline*`、`*-architecture*`、`*-design-system*`、`*-product-plan*`、`*-guide*`、`*-runbook*`、`*-boundary*` 等）的文档，若文件名或 H1 标题匹配任务/交付/实现/修复/发版/返工/验收/过程报告模式，自动归类为 `task_report` 或 `process_artifact` 并隔离出 Wiki。
4. **治理审计与双向流转**：
   - `GET /api/projects/:projectId/knowledge` 默认返回准入文档及 `governance` 拦截统计与清单；
   - `PATCH /api/projects/:projectId/knowledge/admission` 支持在 Wiki 治理面板或正文页头一键提权纳入或移出 Wiki（安全写入 Frontmatter，拒绝越界与符号链接）。

## 3. 类型化任务报告存储、动态指引与接口契约

- **持久化**：迁移 `017_task_reports.sql` 建立 `task_reports` 主表，迁移 `028_typed_task_reports.sql` 扩展 `report_type` 与 `typed_data_json` 字段及项目+类型复合索引；同步按报告类型渲染行业原生的自包含 Markdown 快照镜像写入 `.gamestudio/task-reports/<taskId>.md`（物理隔离于 Wiki）。
- **Worker MCP 与派单动态指引**：`worker_report` 与 `worker_request_merge` 支持 `reportType` 与 `typedData`（全量保持单一非联合 JSON Schema 类型以兼容跨 CLI MCP 校验），`tools/list` 与派单 Prompt 会根据工单特征自动提示推荐的 `reportType` 及领域填报重点。
- **存量工单零盲区类型化合成**：尚未写入 `task_reports` 的存量/老旧工单自动基于 `task_type`、`role_label`、`task_title`、`spec_md`、`result_summary`、制作人 `human_reply`、`gate_report_json` 及关联过程产物确定性推断 `reportType` 并合成对应 `typedData`（`source: "synthesized"`）。
- **HTTP 接口**：
  - `GET /api/projects/:projectId/task-reports`：支持 `?reportType=` 等多维筛选；返回项目级汇总（`summary`：覆盖率、`reportTypeCounts` 类型分布、近期视觉与交互成品、近期策划与调研结论、近期 QA 验收与排错动态、跨任务决策/技术选型/架构演进）、各类型化任务报告列表（`reports`）及未关联工单的历史过程产物归档（`unlinkedProcessArtifacts`）。
  - `GET /api/projects/:projectId/task-reports/:taskId`：获取单任务完整类型化结构报告、动态完整度与差异化 Markdown 文本。
  - `PUT /api/projects/:projectId/task-reports/:taskId`：人工修订、切换 `reportType` 或补充 `typedData`（`source: "manual"`，切换类型时保留通用字段无损）。
