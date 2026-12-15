---
name: gs-qa-blind-review-and-playtest
description: 统一 Web Playwright (window.__gsGame) 与 Unity PlayMode / VFX 6 宫格胶片的独立上下文盲审协议，输出 Hard Fail/P1/P2 分级止损与防篡改 Session Receipt。
category: qa
owner_role: qa
engine_role: dual_engine
slash_command: /qa-blind
engines: [unity, web, godot, custom]
task_types: [qa_verify]
license: Apache-2.0 / MIT
upstream: effekseer-vfx-skill (blind review), nexu-io/opengame (rubric), Unity UTF PlayMode, Playwright
checklist:
  - "盲审 QA 是否在独立上下文启动（未继承编码/美术自夸历史）？"
  - "是否基于真实运行态（Web 0 console errors / Unity PlayMode / VFX 6 宫格胶片）打分？"
  - "是否输出带 Git SHA 与 SHA-256 校验摘要的防篡改 Session Receipt JSON？"
expected_outputs:
  - "session-receipt.json"
  - "docs/qa/blind-review-report.md"
  - "实机截图/胶片"
---

# 作者不自评盲审、双端试玩与防篡改回执 (`gs-qa-blind-review-and-playtest`)

> **角色定位**：`qa` · **引擎定位**：`dual_engine` · **CUI 指令**：`/qa-blind`

## 核心职责与 L1 执行契约
统一 Web Playwright (window.__gsGame) 与 Unity PlayMode / VFX 6 宫格胶片的独立上下文盲审协议，输出 Hard Fail/P1/P2 分级止损与防篡改 Session Receipt。

## 必用可执行工具（`gs-cap` CLI）
- **`generate-receipt`**（生成独立盲审 100 分 Rubric 与防篡改回执）：`node scripts/capabilities/gs-cap.mjs run gs-qa-blind-review-and-playtest:generate-receipt --engine unity --tiers L0,L1,L2,L3,L4 --json`

## 强制验收检查点
- [ ] 盲审 QA 是否在独立上下文启动（未继承编码/美术自夸历史）？
- [ ] 是否基于真实运行态（Web 0 console errors / Unity PlayMode / VFX 6 宫格胶片）打分？
- [ ] 是否输出带 Git SHA 与 SHA-256 校验摘要的防篡改 Session Receipt JSON？

## 预期交付物
- `session-receipt.json`
- `docs/qa/blind-review-report.md`
- `实机截图/胶片`

## L2 深度参考手册（按需读取）
- `references/test-pyramid-and-oracles.md`

