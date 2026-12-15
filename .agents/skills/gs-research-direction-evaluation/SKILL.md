---
name: gs-research-direction-evaluation
description: 通过 5 维加权评估模型（市场需求/差异化/团队 AI 产能匹配/原型验证速度/商业化天花板）与止损红线，一键生成零外链单文件交互 HTML 决策室。
category: design
owner_role: researcher
engine_role: dual_engine
slash_command: /eval-dir
engines: [unity, web, godot, custom]
task_types: [design, docs_ops]
license: MIT
upstream: 5-Axis Weighted Direction Matrix, RICE / Kill-Criteria Lean Validation
checklist:
  - "所有候选方向是否经过 5 维加权评分与产能匹配现实校验？"
  - "每个候选方向是否列出 Top 3 致命假设与止损红线 (Kill-Criteria)？"
  - "胜出方向是否附带 7 天 Web 可玩原型 MVP 验证实验单？"
expected_outputs:
  - "decision-room.html"
  - "decision-room.json"
---

# 产品方向评估与互动 HTML 决策室 (`gs-research-direction-evaluation`)

> **角色定位**：`researcher` · **引擎定位**：`dual_engine` · **CUI 指令**：`/eval-dir`

## 核心职责与 L1 执行契约
通过 5 维加权评估模型（市场需求/差异化/团队 AI 产能匹配/原型验证速度/商业化天花板）与止损红线，一键生成零外链单文件交互 HTML 决策室。

## 必用可执行工具（`gs-cap` CLI）
- **`build-decision-room`**（计算 5 维方向评估并生成交互决策室 HTML）：`node scripts/capabilities/gs-cap.mjs run gs-research-direction-evaluation:build-decision-room --json`

## 强制验收检查点
- [ ] 所有候选方向是否经过 5 维加权评分与产能匹配现实校验？
- [ ] 每个候选方向是否列出 Top 3 致命假设与止损红线 (Kill-Criteria)？
- [ ] 胜出方向是否附带 7 天 Web 可玩原型 MVP 验证实验单？

## 预期交付物
- `decision-room.html`
- `decision-room.json`

