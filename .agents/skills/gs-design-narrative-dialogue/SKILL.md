---
name: gs-design-narrative-dialogue
description: 支持 .ink / .yarn / JSON 对话图静态分析，自动发现死路节点、孤立剧情与断链跳转，导出标准本地化 CSV 与可视化拓扑图。
category: design
owner_role: designer
engine_role: dual_engine
slash_command: /narrative
engines: [unity, web, godot]
task_types: [design]
license: MIT
upstream: inkle/ink, YarnSpinnerTool/YarnSpinner
checklist:
  - "对话拓扑图是否 0 死路节点、0 孤立节点与 0 断链跳转？"
  - "所有台词是否具备稳定本地化 Line ID 并导出多语言 CSV？"
  - "同一份脚本是否可同时在 Web inkjs 与 Unity Ink/Yarn 运行？"
expected_outputs:
  - "narrative-graph.json"
  - "localization-export.csv"
---

# 分支叙事、对话脚本与多语言本地化管线 (`gs-design-narrative-dialogue`)

> **角色定位**：`designer` · **引擎定位**：`dual_engine` · **CUI 指令**：`/narrative`

## 核心职责与 L1 执行契约
支持 .ink / .yarn / JSON 对话图静态分析，自动发现死路节点、孤立剧情与断链跳转，导出标准本地化 CSV 与可视化拓扑图。

## 必用可执行工具（`gs-cap` CLI）
- **`validate-narrative`**（对话分支拓扑校验与本地化 CSV 导出）：`node scripts/capabilities/gs-cap.mjs run gs-design-narrative-dialogue:validate-narrative --json`

## 强制验收检查点
- [ ] 对话拓扑图是否 0 死路节点、0 孤立节点与 0 断链跳转？
- [ ] 所有台词是否具备稳定本地化 Line ID 并导出多语言 CSV？
- [ ] 同一份脚本是否可同时在 Web inkjs 与 Unity Ink/Yarn 运行？

## 预期交付物
- `narrative-graph.json`
- `localization-export.csv`

