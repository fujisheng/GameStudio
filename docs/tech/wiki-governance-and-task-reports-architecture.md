---
status: canonical
version: 1.0
doc_type: architecture
wiki: true
---

# Wiki 准入边界治理与结构化任务报告体系架构规范

本规范定义了 GameStudio 中「核心 Wiki 知识资产」与「结构化任务报告体系」的双轨分层边界、准入判定机制、五维任务报告数据模型与前后端交互协议。

## 1. 双轨知识分层原则

1. **核心 Wiki（`ProjectKnowledgeService`）**：
   - 仅沉淀最终固化的长期核心知识资产：策划案（`gdd`）、核心决策与硬约束（`decision`）、整体架构与技术规范（`architecture`）、UI/美术设计系统与正式参考图（`design_system`）、长期验证基线与项目指南（`baseline`）、显式纳入的核心参考（`reference`），以及核心三账本（`docs/_ledger/*`）。
   - 历史规划目录（`docs/superpowers/*`、`docs/archive/*`）保持既有 `superseded` / `archived` 隔离语义，不覆盖现行 `canonical` 约束。
   - **禁止**单次任务的过程记录、实现/交付/修复/发版/验收报告、过程截图与临时会议笔记进入默认 Wiki 列表。
2. **结构化任务报告体系（`TaskReportService`）**：
   - 承接所有任务的过程产物、单次任务总结与跨任务汇总。
   - 每个任务均具备五维结构化报告与完整度评分（`0..5`）：
     1. **采用的关键决策（`decisions`）**：决策议题、最终结论、理由、未采纳备选与决策归属（`producer / worker / constraint / team`）。
     2. **技术方案与选型理由（`technicalChoices`）**：技术议题、选定方案、对比备选、选型理由与权衡取舍。
     3. **整体架构设计（`architecture`）**：架构概述、核心模块职责及路径、数据与状态流转、架构边界约束（可选 Mermaid 图）。
     4. **最终实施方案（`implementation`）**：实施路径、有序步骤、改动文件清单，以及关联的过程产物与同步固化的 Wiki 核心文档。
     5. **最终达成效果与验收证据（`outcome`）**：达成效果、量化指标、确定性门禁结果、测试与实机验收证据、遗留风险。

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

## 3. 结构化任务报告存储与接口契约

- **持久化**：新增迁移 `017_task_reports.sql`（`task_reports` 表）作为结构化索引，同步将自包含 Markdown 快照镜像写入 `.gamestudio/task-reports/<taskId>.md`（物理隔离于 Wiki）。
- **Worker MCP 自动沉淀**：`worker_report` 与 `worker_request_merge` 支持可选 `taskReport` 参数，Worker 结单时自动持久化为 `source: "structured"` 报告。
- **存量工单零盲区合成**：尚未写入 `task_reports` 的存量/老旧工单自动基于 `spec_md`、`result_summary`、制作人 `human_reply`、`gate_report_json` 及关联过程产物确定性合成为 `source: "synthesized"` 报告。
- **HTTP 接口**：
  - `GET /api/projects/:projectId/task-reports`：返回项目级汇总（`summary`：覆盖率、跨任务关键决策、技术选型与架构演进）、各任务报告列表（`reports`）及未关联工单的历史过程产物归档（`unlinkedProcessArtifacts`）。
  - `GET /api/projects/:projectId/task-reports/:taskId`：获取单任务完整五维结构化报告与 Markdown 文本。
  - `PUT /api/projects/:projectId/task-reports/:taskId`：人工修订或补充结构化任务报告（`source: "manual"`）。
