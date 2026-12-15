---
name: gs-unity-editor-bridge
description: CLI-First 驱动 Unity 6000.x：封装官方 unity CLI 与 akiojin/unity-cli，打通资源刷新、Console 游标防漏报错、无头 UTF 测试与串行编辑器锁。
category: engineering
owner_role: engineer
engine_role: unity_primary
slash_command: /unity
engines: [unity]
task_types: [coding, qa_verify, integration]
license: MIT
upstream: Unity Official CLI, akiojin/unity-cli, CoplayDev/unity-mcp, IvanMurzak/Unity-MCP
checklist:
  - "是否申请并持有 unity-editor 串行独占锁，避免并发触发 Domain Reload 崩溃？"
  - "是否通过 Console 游标确认编译 0 Error 与 0 丢失引用？"
  - "批量编辑后是否执行无头 EditMode/PlayMode 回归测试？"
expected_outputs:
  - "unity-bridge-status.json"
  - "编译与 Console 零报错报告"
  - "NUnit XML 测试结果"
---

# Unity 6 编辑器主控与自动化桥接 (`gs-unity-editor-bridge`)

> **角色定位**：`engineer` · **引擎定位**：`unity_primary` · **CUI 指令**：`/unity`

## 核心职责与 L1 执行契约
CLI-First 驱动 Unity 6000.x：封装官方 unity CLI 与 akiojin/unity-cli，打通资源刷新、Console 游标防漏报错、无头 UTF 测试与串行编辑器锁。

## 必用可执行工具（`gs-cap` CLI）
- **`doctor`**（探测本机 Unity Editor 与 CLI 桥接状态）：`node scripts/capabilities/gs-cap.mjs run gs-unity-editor-bridge:doctor --json`

## 强制验收检查点
- [ ] 是否申请并持有 unity-editor 串行独占锁，避免并发触发 Domain Reload 崩溃？
- [ ] 是否通过 Console 游标确认编译 0 Error 与 0 丢失引用？
- [ ] 批量编辑后是否执行无头 EditMode/PlayMode 回归测试？

## 预期交付物
- `unity-bridge-status.json`
- `编译与 Console 零报错报告`
- `NUnit XML 测试结果`

## L2 深度参考手册（按需读取）
- `references/unity-cli-first-workflow.md`

