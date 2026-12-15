---
name: gs-vfx-unity-authoring
description: 工具驱动 VFX 生产：从结构化 VFX Recipe 生成 Unity 6 URP Shuriken 24 模块 Prefab 构建脚本、同步产出暗/亮双底 6 宫格连拍胶片 PNG 与像素过曝质检。
category: art
owner_role: art_vfx
engine_role: unity_primary
slash_command: /vfx
engines: [unity, web]
task_types: [art_audio, coding]
license: MIT
upstream: IvanMurzak/Unity-AI-ParticleSystem, CoplayDev/unity-mcp vfx, effekseer-vfx-skill, keijiro/VfxGraphAssets, LucaBiada/vfxagent
checklist:
  - "特效是否具备多层次结构（爆发核心 + 火花 + 暗部衬烟 + 地面印记 + 手感顿帧）？"
  - "是否生成 6 宫格暗底/亮底连拍胶片并通过过曝率 (<12%) 与边缘裁切像素质检？"
  - "是否杜绝作者自评并交由独立上下文盲审拍板？"
expected_outputs:
  - "Build<Name>VfxPrefab.cs"
  - "filmstrip.png"
  - "vfx-recipe.json"
  - "web-vfx-spec.json"
---

# Unity 特效实操编排与 6 宫格盲审闭环 (`gs-vfx-unity-authoring`)

> **角色定位**：`art_vfx` · **引擎定位**：`unity_primary` · **CUI 指令**：`/vfx`

## 核心职责与 L1 执行契约
工具驱动 VFX 生产：从结构化 VFX Recipe 生成 Unity 6 URP Shuriken 24 模块 Prefab 构建脚本、同步产出暗/亮双底 6 宫格连拍胶片 PNG 与像素过曝质检。

## 必用可执行工具（`gs-cap` CLI）
- **`build-shuriken`**（生成 Shuriken Prefab 构建脚本与 6 宫格胶片）：`node scripts/capabilities/gs-cap.mjs run gs-vfx-unity-authoring:build-shuriken --preset fire_slash --style dark_fantasy --duration 1.2 --json`
- **`video-flipbook-cloud`**（云端视频 Flipbook 序列帧生成（Tier 3 需估价审批））：`node scripts/capabilities/gs-cap.mjs run gs-vfx-unity-authoring:build-shuriken --preset fire_slash --json` *(需审批: cost_estimate)*

## 强制验收检查点
- [ ] 特效是否具备多层次结构（爆发核心 + 火花 + 暗部衬烟 + 地面印记 + 手感顿帧）？
- [ ] 是否生成 6 宫格暗底/亮底连拍胶片并通过过曝率 (<12%) 与边缘裁切像素质检？
- [ ] 是否杜绝作者自评并交由独立上下文盲审拍板？

## 预期交付物
- `Build<Name>VfxPrefab.cs`
- `filmstrip.png`
- `vfx-recipe.json`
- `web-vfx-spec.json`

## L2 深度参考手册（按需读取）
- `references/urp-vfx-recipes.md`

