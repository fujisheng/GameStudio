---
name: gs-unity-gameplay-arch
description: 一键生成 Unity Pure Core / Engine Shell 的 Assembly Definition 分层、NetArchTest 零引擎耦合守卫、Clean-Room GAS C# 四元组与零 GC 编码规范。
category: engineering
owner_role: engineer
engine_role: unity_primary
slash_command: /unity-arch
engines: [unity]
task_types: [coding]
license: MIT / Apache-2.0
upstream: Clean-Room GAS, CrashKonijn/GOAP, NetArchTest
checklist:
  - "Core 程序集是否设置 noEngineReferences: true 并配备架构隔离单测？"
  - "Update 热点路径是否实现零 GC Alloc（预分配数组、对象池、结构体事件）？"
  - "技能/Buff 是否基于数据驱动 GAS 四元组而非硬编码 if-else？"
expected_outputs:
  - "Game.Core.asmdef"
  - "Game.Unity.asmdef"
  - "GasContracts.cs"
  - "CoreArchitectureTests.cs"
---

# Unity 6 商业级 C# 架构与系统工程 (`gs-unity-gameplay-arch`)

> **角色定位**：`engineer` · **引擎定位**：`unity_primary` · **CUI 指令**：`/unity-arch`

## 核心职责与 L1 执行契约
一键生成 Unity Pure Core / Engine Shell 的 Assembly Definition 分层、NetArchTest 零引擎耦合守卫、Clean-Room GAS C# 四元组与零 GC 编码规范。

## 必用可执行工具（`gs-cap` CLI）
- **`scaffold-asmdef`**（生成 Unity Pure Core / Asmdef / GAS 脚手架）：`node scripts/capabilities/gs-cap.mjs run gs-unity-gameplay-arch:scaffold-asmdef --namespace Game --json`

## 强制验收检查点
- [ ] Core 程序集是否设置 noEngineReferences: true 并配备架构隔离单测？
- [ ] Update 热点路径是否实现零 GC Alloc（预分配数组、对象池、结构体事件）？
- [ ] 技能/Buff 是否基于数据驱动 GAS 四元组而非硬编码 if-else？

## 预期交付物
- `Game.Core.asmdef`
- `Game.Unity.asmdef`
- `GasContracts.cs`
- `CoreArchitectureTests.cs`

