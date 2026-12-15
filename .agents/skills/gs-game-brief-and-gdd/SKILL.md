---
name: gs-game-brief-and-gdd
description: 游戏策划案撰写规范与活文档同步：3题内立项拷问、1页紧凑GDD简报、[locked]/[target]/[assumption]三态需求标注与代码-文档双向对齐。
category: design
engines: [web, unity, godot, custom]
task_types: [design]
license: Apache-2.0 / MIT
upstream: nexu-io/opengame (game-brief), gamedev-skills/awesome-gamedev-agent-skills (game-docs), mattpocock/skills (grill-me/to-spec)
checklist:
  - 是否明确区分 [locked] / [target] / [assumption] 三态需求？
  - 是否包含核心循环（Core Loop）、胜负条件、边界/失败兜底与可量化验收标准？
  - 所有文档是否落在 docs/design/ 且符合 YAML Frontmatter 规范？
expected_outputs:
  - docs/design/GDD.md
  - docs/design/feat-*.md
  - 变更影响清单
---

# 游戏策划简报与活文档规范（`gs-game-brief-and-gdd`）

> 适用场景：新游戏立项、核心玩法需求收口、新特性策划案编写与既有策划文档演进。核心理念：**拒绝无人维护的万字废文，交付 1 页可核验核心简报 + 按特性拆分的活短案**。

## 1. 极简立项拷问（Grill-to-Spec）
- 当制作人灵感尚有关键歧义时，**单轮最多抛出 3 个决定性的体验/约束问题**（优先问核心循环、胜负闭环、视觉/平台硬约束），绝不抛出十几个琐碎填空题。
- 若制作人明确授权自主决策或已有清晰参考，直接基于合理默认假设开工，并在文档中显式标为 `[assumption]`，供制作人后续一键拍板或推翻。

## 2. 三态需求标记铁律
每条关键策划需求与约束必须标注且仅标注以下三态之一：
- **`[locked]`**：制作人明确拍板的硬约束（如单局时长、画面风格、核心禁项），未经制作人明确指令严禁修改。
- **`[target]`**：期望达成的玩家体验与数值目标（如「30 秒内完成首次建造并获得正向击杀反馈」），程序/美术可围绕目标微调实现细节。
- **`[assumption]`**：AI 在制作人未指明细节时采用的合理默认假设（如初始金币、按键映射），方便制作人在审阅时快速修订。

## 3. 1 页核心简报模板（`docs/design/GDD.md`）
强制包含合规 YAML Frontmatter（`status: canonical | draft`、`version`、`supersedes`、`superseded_by`），正文控制在 1 页可读范围，聚焦**可观测的玩家体验与硬不变量**（不写无意义的类名/代码片段）：

1. **一句话定位（Hook & Pillar）**：玩家是谁、核心爽点、3 条体验支柱。
2. **核心循环（Core Loop）**：用 3–5 步描述「每 30 秒内玩家做什么 → 看见/听见什么反馈 → 获得什么成长」。
3. **胜负条件与失败兜底（Win / Loss & Edge Cases）**：通关条件、失败条件、重开节奏、断线/卡死/零资源兜底策略。
4. **关键数值阈值表**：核心血量/伤害/冷却/经济水龙头（Faucet）与回收槽（Sink），所有数值必须与代码/配置保持单一数据源。
5. **可量化验收标准（Playable DoD）**：每条标准须可由 QA 通过真实操作与截图核验。

## 4. 活文档同步纪律（Living Docs）
- 复杂系统拆分为单特性短文档 `docs/design/feat-<slug>.md`，并在 `docs/design/GDD.md` 中做索引链接。
- **代码与数值同步铁律**：任何改动玩法规则或核心数值的迭代，必须在同一提交中原地更新对应特性短文档与数值表；被替代的旧策划案须更新 Frontmatter `status: superseded` 与 `superseded_by`。

## 5. 确定性自检工具
交付前优先运行本地确定性校验脚本：
```bash
node scripts/capabilities/check-gdd-and-sim.mjs docs/design/GDD.md --json
```
确认 `ok: true`（Frontmatter、三态标记、核心循环与胜负条件 100% 通过）。
