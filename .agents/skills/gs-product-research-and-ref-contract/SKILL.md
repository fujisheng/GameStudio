---
name: gs-product-research-and-ref-contract
description: 产品竞品调研与参考转设计合约：证据账本调研规范、参考图/链接转docs/art/DESIGN.md设计合约、交互式HTML决策室与四轴去换皮洁净室复刻。
category: design
engines: [web, unity, godot, custom]
task_types: [design, docs_ops]
license: Apache-2.0 / MIT
upstream: nexu-io/opengame (reference-design-contract, research-decision-room, game-original-remake), mattpocock/skills (research), clean-room storytold/craft-anything
checklist:
  - 所有调研结论是否具备可回溯证据来源且无未经证实的臆测？
  - 视觉参考是否已落盘为包含色板、布局与 Anti-Patterns 的 docs/art/DESIGN.md？
  - 涉及竞品借鉴/复刻时是否完成四轴原创差异化与合规红线核验？
expected_outputs:
  - docs/design/research-<topic>.md
  - docs/art/DESIGN.md
  - docs/design/decision-room-<topic>.html
---

# 产品竞品调研与参考转设计合约（`gs-product-research-and-ref-contract`）

> 适用场景：制作人给出参考图、竞品链接、品类对标或「参考某爆款玩法做原创」需求时，将模糊灵感转化为可追溯的证据报告与精确视觉/设计合约。

## 1. 证据驱动调研规范（Evidence Ledger）
- **禁止伪造确定性**：任何竞品机制、数据指标、留存/营收或体验结论都必须附带可追溯来源（URL、实机截图路径、公开文档段落或实测日志）。
- **三态证据标注**：
  - **`[已实证]`**：通过浏览、抓图、运行测试或公开一手资料直接确认。
  - **`[推断]`**：基于多条实证线索进行的合理归纳，须指明对应证据编号（如 `E1, E3`）。
  - **`[待验证]`**：信息缺失或尚未实机验证的假设项，统一汇总到报告末尾待验清单。
- 调研报告落盘 `docs/design/research-<topic>.md`（合规 YAML Frontmatter），结构包含：调研目标、证据账本表（编号/来源/采集时间/摘录）、核心竞品拆解矩阵、机会点与风险、建议落地优先级。

## 2. 参考转设计合约（Reference → `docs/art/DESIGN.md`）
当制作人提供参考图、链接或氛围关键词时，必须将其转译为下游 UI/资产 Worker 可直接执行的 `docs/art/DESIGN.md`：
1. **视觉主题与情绪基调**：2–3 个具象视觉锚点（避免空泛形容词）。
2. **配色体系（Hex + OKLCH）**：背景层、表面层、主强调色（仅 1 个）、辅助语义色（成功/警告/危险）、文字高对比度阶梯（确保 WCAG AA）。
3. **字阶与排版节奏**：标题/正文/HUD 数值（强制 `tabular-nums`）字号、字重与间距网格（4px/8px 步进）。
4. **核心控件与动效语言**：按钮状态、面板层次、反馈时长与缓动曲线（尊重 `prefers-reduced-motion`）。
5. **Anti-Patterns 禁忌清单**：明确列出本风格「绝不允许出现」的视觉雷区（如违和霓虹渐变、低对比度灰字、割裂图标混用）。
6. **可选实时样板**：按需生成单文件 `docs/art/style-sample.html`，让制作人在 GameStudio 右侧预览区直接确认色板与控件质感。

## 3. 交互式证据账本决策室（可选）
面对 3 个以上竞品对比或立项路线取舍时，可生成零外链单文件 HTML `docs/design/decision-room-<topic>.html`，内嵌：
- 证据账本筛选表（按证据编号反查结论）
- 竞品能力 × 差异化机会矩阵
- 置信度/风险热力图与下一步最小实验队列

## 4. 四轴去换皮洁净室原创复刻（Original Remake）
遇到「拆解爆款/参考模板做独立原创作品」时，严格遵守五步洁净室流程：
1. **隔离规格提取**：仅记录玩法规则、节奏与手感阈值，不复制任何受版权保护的美术、文本或源码。
2. **四轴原创差异化蓝图**：必须在 **① 题材世界观、② 视觉语言体系、③ 核心机制微创新、④ 资产来源清单** 四个维度全部做出实质性原创差异。
3. **独立洁净室从零实现**。
4. **溯源清白清单（`PROVENANCE.md`）**：逐项登记借鉴思路与原创资产许可证，严禁引入 AGPL 或无授权源码/素材。
5. **手感对齐核验**：通过可玩原型与 QA 盲审验证核心循环体验达标。

## 5. 外部采集工具与平滑降级
- **优先工具**：若环境已启用 `ego-browser` / `webfetch` / `websearch` 或 `reverse-engineer-anything`，优先执行真实页面浏览、截图留证与公开资料检索。
- **平滑降级**：若处于离线或无浏览器采集环境，基于制作人提供的附件图片、本地文档与仓库现状完成结构化合约沉淀，并将所有外部未核实项显式标为 `[待验证]`，绝不凭空编造。
