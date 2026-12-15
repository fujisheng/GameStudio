---
name: gs-design-full-gdd-and-spec
description: 三层商业策划文档体系：L1 1 页核心简报 + L2 完整系统详案（操作流/状态机/公式/边界/埋点/验收）+ L3 活文档同步与确定性 GDD 校验。
category: design
owner_role: designer
engine_role: dual_engine
slash_command: /gdd
engines: [unity, web, godot, custom]
task_types: [design, docs_ops]
license: Apache-2.0 / MIT
upstream: nexu-io/opengame (game-brief), awesome-gamedev-agent-skills, mattpocock/skills
checklist:
  - "是否区分 [locked] / [target] / [assumption] 三态需求标注？"
  - "L2 系统详案是否包含状态机、数值公式边界表、异常兜底与可量化 QA 验收标准？"
  - "是否运行 check-gdd-and-sim 确保文档结构合规零缺漏？"
expected_outputs:
  - "docs/design/GDD.md"
  - "docs/design/sys-*.md"
---

# 完整策划案分层撰写与活文档同步 (`gs-design-full-gdd-and-spec`)

> **角色定位**：`designer` · **引擎定位**：`dual_engine` · **CUI 指令**：`/gdd`

## 核心职责与 L1 执行契约
三层商业策划文档体系：L1 1 页核心简报 + L2 完整系统详案（操作流/状态机/公式/边界/埋点/验收）+ L3 活文档同步与确定性 GDD 校验。

## 必用可执行工具（`gs-cap` CLI）
- **`validate-gdd`**（校验策划案 Frontmatter 与三态需求完整性）：`node scripts/capabilities/gs-cap.mjs validate gs-design-full-gdd-and-spec --target docs/design/GDD.md --json`

## 强制验收检查点
- [ ] 是否区分 [locked] / [target] / [assumption] 三态需求标注？
- [ ] L2 系统详案是否包含状态机、数值公式边界表、异常兜底与可量化 QA 验收标准？
- [ ] 是否运行 check-gdd-and-sim 确保文档结构合规零缺漏？

## 预期交付物
- `docs/design/GDD.md`
- `docs/design/sys-*.md`

