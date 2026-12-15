---
name: gs-eng-game-superpowers
description: 借鉴 Superpowers 纪律并深度适配游戏研发：Pure Core / Engine Shell 物理隔离、确定性时钟与随机源、先验证规格再红绿 TDD。
category: engineering
owner_role: engineer
engine_role: dual_engine
slash_command: /eng-plan
engines: [unity, web, godot, custom]
task_types: [coding, integration]
license: MIT
upstream: obra/superpowers, unclebob/ub-mode, affaan-m/ECC (game-adapted)
checklist:
  - "Pure Core 与 Engine Shell 是否物理隔离（零 UnityEngine / DOM 引用）？"
  - "核心逻辑是否注入确定性 IClock / IRng（零裸 Random / DateTime.Now）？"
  - "编码前是否落盘 L0-L3 验证矩阵并遵循 Red -> Green -> Refactor TDD？"
expected_outputs:
  - "docs/tech/arch-plan.md"
  - "Pure Core 隔离代码"
  - "arch-check.json"
---

# 游戏工程方法论与可测试架构守卫 (`gs-eng-game-superpowers`)

> **角色定位**：`engineer` · **引擎定位**：`dual_engine` · **CUI 指令**：`/eng-plan`

## 核心职责与 L1 执行契约
借鉴 Superpowers 纪律并深度适配游戏研发：Pure Core / Engine Shell 物理隔离、确定性时钟与随机源、先验证规格再红绿 TDD。

## 必用可执行工具（`gs-cap` CLI）
- **`check-arch`**（Pure Core 架构隔离与确定性扫描）：`node scripts/capabilities/gs-cap.mjs run gs-eng-game-superpowers:check-arch --engine unity --json`

## 强制验收检查点
- [ ] Pure Core 与 Engine Shell 是否物理隔离（零 UnityEngine / DOM 引用）？
- [ ] 核心逻辑是否注入确定性 IClock / IRng（零裸 Random / DateTime.Now）？
- [ ] 编码前是否落盘 L0-L3 验证矩阵并遵循 Red -> Green -> Refactor TDD？

## 预期交付物
- `docs/tech/arch-plan.md`
- `Pure Core 隔离代码`
- `arch-check.json`

## L2 深度参考手册（按需读取）
- `references/game-superpowers-checklist.md`

