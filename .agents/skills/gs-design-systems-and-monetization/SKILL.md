---
name: gs-design-systems-and-monetization
description: 覆盖六大商业游戏系统蓝本与 IAP/战令/抽卡/IAA 商业化方法论；内置 90 天经济水龙头-回收槽仿真、5 万次抽卡保底蒙特卡洛与战令活跃档位仿真 CLI。
category: design
owner_role: designer
engine_role: dual_engine
slash_command: /monetize
engines: [unity, web, godot, custom]
task_types: [design, coding]
license: MIT
upstream: Machinations Stock-and-Flow, F2P Monetization Craft, haris-musa/excel-mcp-server
checklist:
  - "软/硬货币是否建立明确的 Faucet 水龙头与 Sink 回收槽平衡并通过 90 天仿真？"
  - "抽卡保底是否通过蒙特卡洛仿真验证综合出率、P50/P90/P99 与公示合规？"
  - "是否明确防 Pay-to-Win 体验崩坏红线（不剥夺免费玩家核心心流）？"
expected_outputs:
  - "economy-sim.json"
  - "gacha-sim.json"
  - "battlepass-sim.json"
  - "docs/design/sys-monetization.md"
---

# 游戏系统设计与商业化建模仿真（经济/抽卡/战令） (`gs-design-systems-and-monetization`)

> **角色定位**：`designer` · **引擎定位**：`dual_engine` · **CUI 指令**：`/monetize`

## 核心职责与 L1 执行契约
覆盖六大商业游戏系统蓝本与 IAP/战令/抽卡/IAA 商业化方法论；内置 90 天经济水龙头-回收槽仿真、5 万次抽卡保底蒙特卡洛与战令活跃档位仿真 CLI。

## 必用可执行工具（`gs-cap` CLI）
- **`sim-economy`**（90 天 Stock-and-Flow 经济闭环仿真）：`node scripts/capabilities/gs-cap.mjs run gs-design-systems-and-monetization:sim-economy --days 90 --json`
- **`sim-gacha`**（抽卡软/硬保底蒙特卡洛仿真）：`node scripts/capabilities/gs-cap.mjs run gs-design-systems-and-monetization:sim-gacha --runs 20000 --seed 42 --json`
- **`sim-battlepass`**（战令 (Battle Pass) 活跃达成率与回本仿真）：`node scripts/capabilities/gs-cap.mjs run gs-design-systems-and-monetization:sim-battlepass --seasonDays 42 --maxLevel 50 --json`

## 强制验收检查点
- [ ] 软/硬货币是否建立明确的 Faucet 水龙头与 Sink 回收槽平衡并通过 90 天仿真？
- [ ] 抽卡保底是否通过蒙特卡洛仿真验证综合出率、P50/P90/P99 与公示合规？
- [ ] 是否明确防 Pay-to-Win 体验崩坏红线（不剥夺免费玩家核心心流）？

## 预期交付物
- `economy-sim.json`
- `gacha-sim.json`
- `battlepass-sim.json`
- `docs/design/sys-monetization.md`

## L2 深度参考手册（按需读取）
- `references/f2p-monetization-and-systems.md`

