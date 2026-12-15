---
status: canonical
version: 1.0
doc_type: architecture
wiki: true
---

# 老旧项目导入规范化与标准结构管理机制架构规范

本规范定义了 GameStudio 导入老旧/存量游戏项目时的标准结构契约、0-Token 结构合规体检、源码与资产零触碰保护策略、无损/整理双模式治理、原子备份与一键回滚机制，以及与核心 Wiki 准入边界和结构化任务报告体系的联动协议。

## 1. 设计目标与安全红线

1. **导入即可见标准结构**：制作人导入任意杂乱的存量 Unity / Unreal / Godot / Web / 通用工程后，GameStudio 自动建立清晰的三账本、四域文档体系与标准结构清单，使 Wiki 与任务报告面板立即可用且干净整洁。
2. **源码与引擎资产零破坏（Protected Zones）**：
   - `Assets/`、`ProjectSettings/`、`Packages/`、`Content/`、`Source/`、`src/`、`apps/`、`packages/`、`Scripts/`、`Scenes/`、`Prefabs/`、`Resources/`、`addons/`、`Client/`（不含 `Client/Docs`）、`Server/`、`Config/`、`Data/`、`.git/` 等原项目源码与引擎资产目录被强制登记为**只读保护区**，任何规范化模式均严禁移动、重命名、修改或删除其中的任何文件。
   - 已存在的 `AGENTS.md`、`.gamestudio/gate.json` 与 `docs/_ledger/CONSTRAINTS.md` 绝不覆盖。
3. **macOS APFS 大小写与符号链接安全**：
   - 继承并扩展 `(stat.dev, stat.ino)` + 大小写无关路径双重去重保护；
   - 目录整理模式下在移动前比对源与目标 inode，杜绝大小写不敏感文件系统上 `Docs/` 与 `docs/` 同文件误删或自覆盖；
   - 所有读写与回滚路径严格执行 `realpath` 边界校验，拒绝越界路径与符号链接逃逸。
4. **全程原子备份与一键回滚**：
   - 每次规范化生成独立批次号（`runId`），在 `.gamestudio/standardization-backups/<runId>/manifest.json` 留存完整创建/修改/移动记录与原始字节副本，支持随时一键无损回滚。

## 2. GameStudio 标准项目结构契约

标准项目由以下四层构成：

- **长周期三账本（`docs/_ledger/`）**：`CONSTRAINTS.md`、`REPO_MAP.md`、`STATE_DIGEST.md`。
- **四域核心 Wiki 目录（`docs/`）**：`docs/design/`（`gdd`）、`docs/tech/`（`architecture`）、`docs/art/`（`design_system`）、`docs/qa/`（`baseline`），以及历史隔离区 `docs/archive/` 与 `docs/superpowers/`（`status: superseded | archived`）。
- **项目研发指南与门禁**：`AGENTS.md`（缺失时按引擎生成）与 `.gamestudio/gate.json`（缺失时生成确定性安全默认门禁）。
- **标准结构清单与运行态隔离区（`.gamestudio/`）**：
  - `.gamestudio/project.json`（`ProjectStructureManifestSchema`）：记录标准版本、规范化模式、只读保护区、`extraDocDirs`（老旧非标准文档目录映射）与 `wikiRules`（准入/隔离/分类/类型覆写规则）；
  - `.gamestudio/task-reports/`：结构化任务报告物理隔离区；
  - `.gamestudio/standardization-backups/`：可逆回滚快照目录；
  - Git 仓库自动将 `.gamestudio/worktrees/`、`.gamestudio/skills/`、`.gamestudio/standardization-backups/` 幂等写入 `.git/info/exclude`，不产生脏 `.gitignore` 变更。

## 3. 双模式治理与 Wiki / 任务报告联动

1. **`non_destructive`（默认推荐：无损规范化）**：
   - 零移动、零修改原项目已有源码、资产与原文档；
   - 补齐标准骨架与 `.gamestudio/project.json`，通过清单规则直接将老旧散落文档按核心/过程/历史自动分流。
2. **`organize_docs`（标准目录整理，可回滚）**：
   - 仅针对白名单散落核心/历史 Markdown 文档安全归位至 `docs/{design,tech,art,qa,archive}/`，自动补齐规范 Frontmatter 与 `legacy_source` 溯源标记；
   - 源码与引擎资产区仍 100% 只读零触碰。
3. **与 `tkt-460655cc` Wiki 准入边界一致**：
   - `ProjectKnowledgeService` 扫描时读取 `.gamestudio/project.json`，同步扫描 `extraDocDirs` 与清单登记的根散落文档；
   - 未规范中间文档、例会纪要、修复报告、待办与变更流水自动标记隔离原因 `legacy_unstandardized` / `excluded_directory` / `task_report_pattern` / `process_artifact_pattern`，不进入核心 Wiki 主列表，自动收口至 Wiki 治理审计面板与 `TaskReportService.unlinkedProcessArtifacts`；
   - 文档内显式 Frontmatter（如制作人在 Wiki 治理面板一键点击「纳入 Wiki」写入 `wiki: true`）始终拥有最高优先级，确保双向流转即时生效。

## 4. 协议与接口契约

- **协议定义**：`packages/protocol/src/project-standardization.ts` 与 `packages/protocol/src/knowledge.ts`（新增 `legacy_unstandardized` 隔离原因）。
- **HTTP API**：
  - `POST /api/projects/standardization/preview`：导入前无需远程 Runner 即可执行 0-Token 目录检测与结构合规体检预演；
  - `POST /api/projects/quick-setup`：兼容扩展 `standardizeOnImport`（默认 `true`）、`standardizationMode`（默认 `"non_destructive"`）与 `standardizationOptions`，导入即落盘标准结构；
  - `GET /api/projects/:id/standardization`：获取项目实时 8 项合规检查、评分（`0..100`）、保护区、分类预演与回滚快照列表；
  - `POST /api/projects/:id/standardization/apply`：对存量已导入项目执行无损规范化或标准目录整理；
  - `POST /api/projects/:id/standardization/rollback`：按 `runId` 原子回滚。
- **前端入口**：
  - 导入向导（`CreateProjectModal.tsx`）：支持无 Runner 本机预检、合规评分与保护区展示、导入规范化模式选择；
  - Wiki 视图（`ProjectKnowledgeBaseView.tsx` + `ProjectStructureStandardizationPanel.tsx`）：在 Wiki 侧栏账本条嵌入紧凑「结构规范」徽章入口，不新增顶栏与 Tab、不破坏极简三栏布局与 `--gs-*` 调色板体系。
