---
name: gs-asset-3d-blender-and-gltf
description: 直连本机 Blender 5.2 无头 Python 减面/LOD/脚底归零导出，内置 GLB 面数预算红绿灯体检，打通 Three.js 与 Unity glTFast 无损互通。
category: art
owner_role: art_vfx
engine_role: dual_engine
slash_command: /asset-3d
engines: [unity, web]
task_types: [art_audio, coding]
license: MIT / Apache-2.0
upstream: Blender 5.2 LTS, ashfox, glTF-Transform, meshoptimizer, Unity glTFast
checklist:
  - "模型三角面数是否严守预算（主角 <=8k / 敌兵 <=2.5k / 道具 <=1k）？"
  - "模型原点是否归零于脚底中心 (Z=0/Y=0) 且缩放应用为 (1,1,1)？"
  - "GLB 资产是否在 Unity 安装 com.unity.cloud.gltfast 验证无损导入？"
expected_outputs:
  - "glb-inspection.json"
  - "process_asset.py"
  - "ASSET_MANIFEST.md"
---

# 3D 建模、Blender 5.2 无头减面与 Unity↔Web GLB 管线 (`gs-asset-3d-blender-and-gltf`)

> **角色定位**：`art_vfx` · **引擎定位**：`dual_engine` · **CUI 指令**：`/asset-3d`

## 核心职责与 L1 执行契约
直连本机 Blender 5.2 无头 Python 减面/LOD/脚底归零导出，内置 GLB 面数预算红绿灯体检，打通 Three.js 与 Unity glTFast 无损互通。

## 必用可执行工具（`gs-cap` CLI）
- **`inspect-glb`**（GLB 面数预算体检 + 生成 Blender 5.2 无头脚本）：`node scripts/capabilities/gs-cap.mjs run gs-asset-3d-blender-and-gltf:inspect-glb --assetRole hero --json`

## 强制验收检查点
- [ ] 模型三角面数是否严守预算（主角 <=8k / 敌兵 <=2.5k / 道具 <=1k）？
- [ ] 模型原点是否归零于脚底中心 (Z=0/Y=0) 且缩放应用为 (1,1,1)？
- [ ] GLB 资产是否在 Unity 安装 com.unity.cloud.gltfast 验证无损导入？

## 预期交付物
- `glb-inspection.json`
- `process_asset.py`
- `ASSET_MANIFEST.md`

