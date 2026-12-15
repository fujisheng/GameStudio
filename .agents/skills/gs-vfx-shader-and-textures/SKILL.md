---
name: gs-vfx-shader-and-textures
description: 内置纯程序化无缝噪声/溶解遮罩/FlowMap/径向光晕/Ramp LUT 贴图生成器，同步输出 Unity URP HLSL Shader 与可选 slangc 静态编译校验。
category: art
owner_role: art_vfx
engine_role: dual_engine
slash_command: /shader
engines: [unity, web]
task_types: [art_audio, coding]
license: MIT / Apache-2.0
upstream: MRRengi/rng-vfx, shader-slang/slang, Material Maker, kekenik-vfx
checklist:
  - "噪声/溶解/FlowMap 贴图是否无缝平铺（Tileable）且分辨率符合 2 的幂预算？"
  - "Unity URP Shader 是否包含正确的 RenderPipeline=UniversalPipeline 与透明混合设定？"
  - "是否避免廉价纯白大圆片与过高 HDR 过曝值？"
expected_outputs:
  - "<kind>_<size>.png"
  - "GsUrpVfxDissolve.shader"
---

# 特效贴图、溶解遮罩与跨引擎 Shader 工具链 (`gs-vfx-shader-and-textures`)

> **角色定位**：`art_vfx` · **引擎定位**：`dual_engine` · **CUI 指令**：`/shader`

## 核心职责与 L1 执行契约
内置纯程序化无缝噪声/溶解遮罩/FlowMap/径向光晕/Ramp LUT 贴图生成器，同步输出 Unity URP HLSL Shader 与可选 slangc 静态编译校验。

## 必用可执行工具（`gs-cap` CLI）
- **`generate-texture`**（生成无缝 VFX 程序化贴图 + URP HLSL Shader）：`node scripts/capabilities/gs-cap.mjs run gs-vfx-shader-and-textures:generate-texture --kind dissolve_mask --size 128 --json`

## 强制验收检查点
- [ ] 噪声/溶解/FlowMap 贴图是否无缝平铺（Tileable）且分辨率符合 2 的幂预算？
- [ ] Unity URP Shader 是否包含正确的 RenderPipeline=UniversalPipeline 与透明混合设定？
- [ ] 是否避免廉价纯白大圆片与过高 HDR 过曝值？

## 预期交付物
- `<kind>_<size>.png`
- `GsUrpVfxDissolve.shader`

## L2 深度参考手册（按需读取）
- `references/urp-vfx-recipes.md`

