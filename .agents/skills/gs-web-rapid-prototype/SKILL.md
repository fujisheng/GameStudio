---
name: gs-web-rapid-prototype
description: 专精 1-3 天核心循环可玩验证：Pure Core 隔离 + window.__gsGame 无头试玩探针 + feel-config.json + Anti-AI-Slop 校验 + 无 CDN 自包含运行。
category: engineering
owner_role: engineer
engine_role: web_prototype
slash_command: /proto-web
engines: [web]
task_types: [coding, frontend_ui]
license: Apache-2.0 / MIT
upstream: Three.js, Phaser 3, PixiJS 8, Kaplay, plinkfx, Anti-AI-Slop
checklist:
  - "src/core 是否零 DOM/Canvas 耦合以支持 1 秒无头仿真？"
  - "是否内置 window.__gsGame 观测与输入注入探针并通过 Anti-AI-Slop 校验？"
  - "核心手感参数是否抽离至 feel-config.json 以便后续无缝交接 Unity？"
expected_outputs:
  - "index.html"
  - "src/core/proto-core.ts"
  - "feel-config.json"
---

# Web 极速可玩原型工作台 (`gs-web-rapid-prototype`)

> **角色定位**：`engineer` · **引擎定位**：`web_prototype` · **CUI 指令**：`/proto-web`

## 核心职责与 L1 执行契约
专精 1-3 天核心循环可玩验证：Pure Core 隔离 + window.__gsGame 无头试玩探针 + feel-config.json + Anti-AI-Slop 校验 + 无 CDN 自包含运行。

## 必用可执行工具（`gs-cap` CLI）
- **`scaffold-proto`**（生成 Web 极速原型骨架）：`node scripts/capabilities/gs-cap.mjs run gs-web-rapid-prototype:scaffold-proto --title DemoProto --json`

## 强制验收检查点
- [ ] src/core 是否零 DOM/Canvas 耦合以支持 1 秒无头仿真？
- [ ] 是否内置 window.__gsGame 观测与输入注入探针并通过 Anti-AI-Slop 校验？
- [ ] 核心手感参数是否抽离至 feel-config.json 以便后续无缝交接 Unity？

## 预期交付物
- `index.html`
- `src/core/proto-core.ts`
- `feel-config.json`

