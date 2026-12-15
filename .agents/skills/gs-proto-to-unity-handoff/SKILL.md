---
name: gs-proto-to-unity-handoff
description: 打通 Web 原型到 Unity 主力生产的共享契约：自动换算 3C 手感单位（px↔Unity meters）、生成 ScriptableObject DTO、glTFast 与音频导入清单。
category: workflow
owner_role: engineer
engine_role: proto_to_unity
slash_command: /handoff-unity
engines: [unity, web]
task_types: [coding, integration, design]
license: MIT
upstream: GameStudio Dual-Engine Contract, Unity glTFast, Luban, Ink
checklist:
  - "3C 手感参数（输入缓冲/土狼时间/顿帧/速度）是否完成像素到 Unity 米制换算？"
  - "配表 Schema、Ink 剧本、GLB 模型与 48kHz 音频是否全部纳入交接清单？"
  - "生成的 FeelConfigDto.cs 在 Unity 工程内是否 0 编译报错？"
expected_outputs:
  - "HANDOFF_CONTRACT.md"
  - "FeelConfigDto.cs"
  - "handoff-manifest.json"
---

# Web 原型 → Unity 6 无损交接桥梁 (`gs-proto-to-unity-handoff`)

> **角色定位**：`engineer` · **引擎定位**：`proto_to_unity` · **CUI 指令**：`/handoff-unity`

## 核心职责与 L1 执行契约
打通 Web 原型到 Unity 主力生产的共享契约：自动换算 3C 手感单位（px↔Unity meters）、生成 ScriptableObject DTO、glTFast 与音频导入清单。

## 必用可执行工具（`gs-cap` CLI）
- **`export-bundle`**（导出 Web→Unity 6 交接契约与 C# DTO）：`node scripts/capabilities/gs-cap.mjs run gs-proto-to-unity-handoff:export-bundle --pixelsPerMeter 64 --json`

## 强制验收检查点
- [ ] 3C 手感参数（输入缓冲/土狼时间/顿帧/速度）是否完成像素到 Unity 米制换算？
- [ ] 配表 Schema、Ink 剧本、GLB 模型与 48kHz 音频是否全部纳入交接清单？
- [ ] 生成的 FeelConfigDto.cs 在 Unity 工程内是否 0 编译报错？

## 预期交付物
- `HANDOFF_CONTRACT.md`
- `FeelConfigDto.cs`
- `handoff-manifest.json`

