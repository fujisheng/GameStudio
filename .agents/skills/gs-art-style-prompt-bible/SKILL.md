---
name: gs-art-style-prompt-bible
description: 内置 7 大主流游戏画风 Style DNA（像素/二次元赛璐璐/风格化手绘/低多边形/暗黑奇幻/写实 PBR/科幻极简），一键编译跨模型提示词与 Unity URP 后处理参数。
category: art
owner_role: art_vfx
engine_role: dual_engine
slash_command: /style-bible
engines: [unity, web, godot, unreal, custom]
task_types: [art_audio, frontend_ui, design]
license: Apache-2.0 / MIT
upstream: GameStudio 7-Style DNA Bible, MRRengi/rng-vfx
checklist:
  - "是否从单一项目 STYLE_DNA.json 编译所有角色/场景/UI/VFX 提示词，避免画风割裂？"
  - "是否同步输出 Unity URP Bloom/Tonemapping/阴影色调参数以统一实时渲染风格？"
  - "负向词是否显式屏蔽 AI 廉价紫蓝渐变、伪棋盘格底纹与模糊混像素？"
expected_outputs:
  - "STYLE_DNA.compiled.json"
  - "style-sample.html"
  - "docs/art/DESIGN.md"
---

# 多画风风格提示词体系与视觉定调 (`gs-art-style-prompt-bible`)

> **角色定位**：`art_vfx` · **引擎定位**：`dual_engine` · **CUI 指令**：`/style-bible`

## 核心职责与 L1 执行契约
内置 7 大主流游戏画风 Style DNA（像素/二次元赛璐璐/风格化手绘/低多边形/暗黑奇幻/写实 PBR/科幻极简），一键编译跨模型提示词与 Unity URP 后处理参数。

## 必用可执行工具（`gs-cap` CLI）
- **`compile-prompt`**（编译 7 大画风提示词与 URP 参数）：`node scripts/capabilities/gs-cap.mjs run gs-art-style-prompt-bible:compile-prompt --style anime_cel --subject 霜刃女骑士 --target unity-urp --json`

## 强制验收检查点
- [ ] 是否从单一项目 STYLE_DNA.json 编译所有角色/场景/UI/VFX 提示词，避免画风割裂？
- [ ] 是否同步输出 Unity URP Bloom/Tonemapping/阴影色调参数以统一实时渲染风格？
- [ ] 负向词是否显式屏蔽 AI 廉价紫蓝渐变、伪棋盘格底纹与模糊混像素？

## 预期交付物
- `STYLE_DNA.compiled.json`
- `style-sample.html`
- `docs/art/DESIGN.md`

## L2 深度参考手册（按需读取）
- `references/seven-art-styles-bible.md`

