---
name: gs-gameplay-mechanics-and-flow
description: 将玩法与心流工程化：MDA 三层嵌套循环、9 大品类正宗性锚点、3C 手感参数表，以及 Csikszentmihalyi 心流通道 [0.85, 1.25] 与锯齿波浪节奏仿真 CLI。
category: design
owner_role: gameplay
engine_role: dual_engine
slash_command: /flow
engines: [unity, web, godot, custom]
task_types: [design, coding]
license: Apache-2.0 / MIT
upstream: MDA Framework, Csikszentmihalyi Flow Model, 9 Genre Anchors, AutoTavern
checklist:
  - "微循环(5-30s)/中循环(3-15m)/宏循环是否形成有意义的抉择而非单一最优解？"
  - "关卡波次是否采用锯齿节奏波浪而非单调线性递增，且心流命中率 >= 75%？"
  - "是否量化定义输入缓冲、土狼时间、顿帧与镜头阻尼等 3C 手感参数？"
expected_outputs:
  - "flow-sim.json"
  - "docs/design/gameplay-flow.md"
  - "feel-config.json"
---

# 游戏玩法设计方法论与玩家心流工程 (`gs-gameplay-mechanics-and-flow`)

> **角色定位**：`gameplay` · **引擎定位**：`dual_engine` · **CUI 指令**：`/flow`

## 核心职责与 L1 执行契约
将玩法与心流工程化：MDA 三层嵌套循环、9 大品类正宗性锚点、3C 手感参数表，以及 Csikszentmihalyi 心流通道 [0.85, 1.25] 与锯齿波浪节奏仿真 CLI。

## 必用可执行工具（`gs-cap` CLI）
- **`sim-flow`**（玩家心流通道 (C/S) 与锯齿节奏仿真）：`node scripts/capabilities/gs-cap.mjs run gs-gameplay-mechanics-and-flow:sim-flow --waves 12 --seed 42 --json`

## 强制验收检查点
- [ ] 微循环(5-30s)/中循环(3-15m)/宏循环是否形成有意义的抉择而非单一最优解？
- [ ] 关卡波次是否采用锯齿节奏波浪而非单调线性递增，且心流命中率 >= 75%？
- [ ] 是否量化定义输入缓冲、土狼时间、顿帧与镜头阻尼等 3C 手感参数？

## 预期交付物
- `flow-sim.json`
- `docs/design/gameplay-flow.md`
- `feel-config.json`

## L2 深度参考手册（按需读取）
- `references/genres-and-flow-engineering.md`

