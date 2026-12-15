---
name: gs-design-config-luban
description: 以 Luban 强类型配表为核心，校验主键唯一、外键与数值范围，并同步生成 Unity C# 与 Web TypeScript DTO 绑定代码。
category: config
owner_role: designer
engine_role: dual_engine
slash_command: /config
engines: [unity, web, godot]
task_types: [design, coding]
license: MIT
upstream: focus-creative-games/luban (Luban.Agent)
checklist:
  - "所有配置表是否通过主键唯一性与数值合法性校验？"
  - "是否同步导出 Unity C# 与 Web TypeScript 强类型 DTO？"
  - "改动核心数值后是否附带前后对比 Diff 与影响面说明？"
expected_outputs:
  - "ConfigDto.cs"
  - "config-dto.ts"
  - "config-audit.json"
---

# 商业级强类型配表工程（Luban 双端导出） (`gs-design-config-luban`)

> **角色定位**：`designer` · **引擎定位**：`dual_engine` · **CUI 指令**：`/config`

## 核心职责与 L1 执行契约
以 Luban 强类型配表为核心，校验主键唯一、外键与数值范围，并同步生成 Unity C# 与 Web TypeScript DTO 绑定代码。

## 必用可执行工具（`gs-cap` CLI）
- **`validate-config`**（强类型配表校验与 C#/TS DTO 导出）：`node scripts/capabilities/gs-cap.mjs run gs-design-config-luban:validate-config --json`

## 强制验收检查点
- [ ] 所有配置表是否通过主键唯一性与数值合法性校验？
- [ ] 是否同步导出 Unity C# 与 Web TypeScript 强类型 DTO？
- [ ] 改动核心数值后是否附带前后对比 Diff 与影响面说明？

## 预期交付物
- `ConfigDto.cs`
- `config-dto.ts`
- `config-audit.json`

