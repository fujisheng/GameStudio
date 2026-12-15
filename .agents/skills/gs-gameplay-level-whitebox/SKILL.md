---
name: gs-gameplay-level-whitebox
description: 规范空间动线、视觉引导与遭遇战节拍；内置 BFS/A* 连通性与死胡同比例校验 CLI，兼容 LDtk/Tiled JSON 与 Unity ProBuilder 白盒。
category: design
owner_role: gameplay
engine_role: dual_engine
slash_command: /level
engines: [unity, web, godot]
task_types: [design, coding]
license: MIT
upstream: deepnight/ldtk, Tiled, Unity ProBuilder
checklist:
  - "起点至终点是否通过 BFS 最短路径可达性验证且无孤立不可达可行走区？"
  - "死胡同占比是否在合理体验区间内，且关键地标与掩体具备清晰视觉引导？"
  - "Unity 3D 白盒是否完成通道尺寸与 NavMesh 烘焙连通校验？"
expected_outputs:
  - "level-validation.json"
  - "白盒地图或 ProBuilder 场景"
---

# 关卡动线设计、2D 地图与 Unity 3D 白盒校验 (`gs-gameplay-level-whitebox`)

> **角色定位**：`gameplay` · **引擎定位**：`dual_engine` · **CUI 指令**：`/level`

## 核心职责与 L1 执行契约
规范空间动线、视觉引导与遭遇战节拍；内置 BFS/A* 连通性与死胡同比例校验 CLI，兼容 LDtk/Tiled JSON 与 Unity ProBuilder 白盒。

## 必用可执行工具（`gs-cap` CLI）
- **`validate-level`**（关卡 BFS 连通性、最短路径与死胡同检测）：`node scripts/capabilities/gs-cap.mjs run gs-gameplay-level-whitebox:validate-level --json`

## 强制验收检查点
- [ ] 起点至终点是否通过 BFS 最短路径可达性验证且无孤立不可达可行走区？
- [ ] 死胡同占比是否在合理体验区间内，且关键地标与掩体具备清晰视觉引导？
- [ ] Unity 3D 白盒是否完成通道尺寸与 NavMesh 烘焙连通校验？

## 预期交付物
- `level-validation.json`
- `白盒地图或 ProBuilder 场景`

