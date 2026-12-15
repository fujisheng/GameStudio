---
name: gs-art-image-slicing-and-2d-pipeline
description: 零 GPU 开箱完成单图 Alpha 连通域/网格/BBox 自动切图、9-Slice 边框探测、精灵图集打包，并输出 Unity ISpriteEditorDataProvider 元数据写入脚本。
category: art
owner_role: art_vfx
engine_role: dual_engine
slash_command: /slice
engines: [unity, web, godot]
task_types: [art_audio, frontend_ui]
license: MIT
upstream: rembg, free-tex-packer-core, sprite-dicing, agent-sprite-forge, Unity ISpriteEditorDataProvider
checklist:
  - "切图是否去除伪透明底纹并输出每个精灵的精确 Rect、Pivot 与 9-Slice 边框？"
  - "Unity 端是否使用 ApplySpriteSlices.cs 自动写入 SpriteRects（坐标系原点左下角）？"
  - "角色多帧动画是否先拍板 1 张 Key-Pose 主图再生成序列并做脚底防滑步对齐？"
expected_outputs:
  - "slices/*.png"
  - "slices.json"
  - "ApplySpriteSlices.cs"
  - "atlas.png"
---

# 单图切图、9-Slice 与 2D 精灵管线 (`gs-art-image-slicing-and-2d-pipeline`)

> **角色定位**：`art_vfx` · **引擎定位**：`dual_engine` · **CUI 指令**：`/slice`

## 核心职责与 L1 执行契约
零 GPU 开箱完成单图 Alpha 连通域/网格/BBox 自动切图、9-Slice 边框探测、精灵图集打包，并输出 Unity ISpriteEditorDataProvider 元数据写入脚本。

## 必用可执行工具（`gs-cap` CLI）
- **`slice`**（单图自动切图 + 9-Slice 探测 + Unity 元数据脚本）：`node scripts/capabilities/gs-cap.mjs run gs-art-image-slicing-and-2d-pipeline:slice --mode island --demo-sheet true --json`
- **`pack-atlas`**（精灵合图与图集 JSON 打包）：`node scripts/capabilities/gs-cap.mjs run gs-art-image-slicing-and-2d-pipeline:pack-atlas --pad 2 --json`

## 强制验收检查点
- [ ] 切图是否去除伪透明底纹并输出每个精灵的精确 Rect、Pivot 与 9-Slice 边框？
- [ ] Unity 端是否使用 ApplySpriteSlices.cs 自动写入 SpriteRects（坐标系原点左下角）？
- [ ] 角色多帧动画是否先拍板 1 张 Key-Pose 主图再生成序列并做脚底防滑步对齐？

## 预期交付物
- `slices/*.png`
- `slices.json`
- `ApplySpriteSlices.cs`
- `atlas.png`

