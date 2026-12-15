---
name: gs-asset-rigging-animation-audio
description: 覆盖 Blender Rigify/Unity Humanoid 骨骼绑定与 Animator 规范、plinkfx 双端代码音效导出、FFmpeg -14 LUFS 响度归一与可选 Kokoro 本地原型配音。
category: art
owner_role: art_vfx
engine_role: dual_engine
slash_command: /rig-audio
engines: [unity, web]
task_types: [art_audio]
license: MIT / Apache-2.0 / CC0-1.0
upstream: Blender Rigify, UniRig, plinkfx (303 CC0 SFX), FFmpeg, Kokoro-82M
checklist:
  - "SFX 与 BGM 是否按 -14/-16 LUFS 响度归一且消除首尾静音延迟？"
  - "Unity 端是否按 Master/BGM/SFX/Voice 配置 AudioMixer 路由？"
  - "无外部绑定工具时是否具备程序化弹簧/摆动动画降级？"
expected_outputs:
  - "audio-rig-pipeline.json"
  - "48kHz WAV/OGG 音效资产"
---

# 骨骼绑定、动画状态机与双端音效语音管线 (`gs-asset-rigging-animation-audio`)

> **角色定位**：`art_vfx` · **引擎定位**：`dual_engine` · **CUI 指令**：`/rig-audio`

## 核心职责与 L1 执行契约
覆盖 Blender Rigify/Unity Humanoid 骨骼绑定与 Animator 规范、plinkfx 双端代码音效导出、FFmpeg -14 LUFS 响度归一与可选 Kokoro 本地原型配音。

## 必用可执行工具（`gs-cap` CLI）
- **`check-audio`**（生成双端音效导出与 -14 LUFS 响度归一方案）：`node scripts/capabilities/gs-cap.mjs run gs-asset-rigging-animation-audio:check-audio --targetLufs -14 --json`

## 强制验收检查点
- [ ] SFX 与 BGM 是否按 -14/-16 LUFS 响度归一且消除首尾静音延迟？
- [ ] Unity 端是否按 Master/BGM/SFX/Voice 配置 AudioMixer 路由？
- [ ] 无外部绑定工具时是否具备程序化弹簧/摆动动画降级？

## 预期交付物
- `audio-rig-pipeline.json`
- `48kHz WAV/OGG 音效资产`

