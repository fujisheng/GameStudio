---
name: gs-research-market-and-competitor
description: 赛道格局扫描、竞品四层拆解（循环/视觉/商业化/差评痛点）、参考转 DESIGN.md 合约、四轴去换皮复刻与铁律级证据账本审计。
category: design
owner_role: researcher
engine_role: dual_engine
slash_command: /research
engines: [unity, web, godot, custom]
task_types: [design, docs_ops]
license: Apache-2.0 / MIT
upstream: nexu-io/opengame (reference-design-contract), mattpocock/skills (research)
checklist:
  - "每条关键事实是否标注 [已实证]/[推断]/[待验证] 且无编造销量或留存数字？"
  - "竞品拆解是否提炼出玩家公开差评中的真实痛点切入机会？"
  - "视觉参考是否沉淀为含色板与 Anti-Patterns 的 docs/art/DESIGN.md？"
expected_outputs:
  - "docs/design/research-*.md"
  - "docs/art/DESIGN.md"
  - "research-ledger-audit.json"
---

# 产品市场调研、竞品拆解与证据账本 (`gs-research-market-and-competitor`)

> **角色定位**：`researcher` · **引擎定位**：`dual_engine` · **CUI 指令**：`/research`

## 核心职责与 L1 执行契约
赛道格局扫描、竞品四层拆解（循环/视觉/商业化/差评痛点）、参考转 DESIGN.md 合约、四轴去换皮复刻与铁律级证据账本审计。

## 必用可执行工具（`gs-cap` CLI）
- **`audit-ledger`**（证据账本闭合率与标签审计）：`node scripts/capabilities/gs-cap.mjs run gs-research-market-and-competitor:audit-ledger --json`

## 强制验收检查点
- [ ] 每条关键事实是否标注 [已实证]/[推断]/[待验证] 且无编造销量或留存数字？
- [ ] 竞品拆解是否提炼出玩家公开差评中的真实痛点切入机会？
- [ ] 视觉参考是否沉淀为含色板与 Anti-Patterns 的 docs/art/DESIGN.md？

## 预期交付物
- `docs/design/research-*.md`
- `docs/art/DESIGN.md`
- `research-ledger-audit.json`

