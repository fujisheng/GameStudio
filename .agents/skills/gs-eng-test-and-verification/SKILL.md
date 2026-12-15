---
name: gs-eng-test-and-verification
description: 落地 L0-L4 五级测试金字塔（静态/单测+PBT+变异/无头仿真/引擎E2E/独立盲审）与 7 大游戏测试判定 Oracle，杜绝形式主义假测试。
category: qa
owner_role: engineer
engine_role: dual_engine
slash_command: /test-design
engines: [unity, web, godot, custom]
task_types: [coding, qa_verify]
license: MIT / Apache-2.0
upstream: Unity Test Framework, NetArchTest, fast-check, FsCheck, Stryker
checklist:
  - "核心逻辑是否覆盖正常路径、极值边界与同种子确定性回放三类用例？"
  - "是否禁止在测试中复制业务公式或使用 test.skip 掩盖失败？"
  - "是否产出带 Git SHA 与 SHA-256 摘要的防篡改 Session Receipt？"
expected_outputs:
  - "验证矩阵表"
  - "L0-L3 自动化测试套件"
  - "session-receipt.json"
---

# AI 时代五级分级测试与判定体系 (`gs-eng-test-and-verification`)

> **角色定位**：`engineer` · **引擎定位**：`dual_engine` · **CUI 指令**：`/test-design`

## 核心职责与 L1 执行契约
落地 L0-L4 五级测试金字塔（静态/单测+PBT+变异/无头仿真/引擎E2E/独立盲审）与 7 大游戏测试判定 Oracle，杜绝形式主义假测试。

## 必用可执行工具（`gs-cap` CLI）
- **`generate-receipt`**（生成分级测试矩阵与防篡改回执）：`node scripts/capabilities/gs-cap.mjs run gs-eng-test-and-verification:generate-receipt --engine unity --tiers L0,L1,L2,L3 --json`

## 强制验收检查点
- [ ] 核心逻辑是否覆盖正常路径、极值边界与同种子确定性回放三类用例？
- [ ] 是否禁止在测试中复制业务公式或使用 test.skip 掩盖失败？
- [ ] 是否产出带 Git SHA 与 SHA-256 摘要的防篡改 Session Receipt？

## 预期交付物
- `验证矩阵表`
- `L0-L3 自动化测试套件`
- `session-receipt.json`

## L2 深度参考手册（按需读取）
- `references/test-pyramid-and-oracles.md`

