---
name: gs-game-qa-blind-review-and-gate
description: 游戏可玩性独立盲审、Web无头试玩契约与工程门禁：作者不自评盲审、window.__gsGame观测钩子、Hard Fail/P1/P2分级止损与防篡改验收留证。
category: qa
engines: [web, unity, godot, custom]
task_types: [qa_verify]
license: Apache-2.0 / MIT
upstream: nexu-io/opengame (review-rubric, game-gates, game-flow), kanaworksai-hue/effekseer-vfx-skill (blind review), unclebob/ub-mode
checklist:
  - 是否在独立上下文基于真实运行态（而非仅读代码）完成验收？
  - 是否记录 Git SHA、确定性门禁结果、0 console errors 断言与多状态实机截图？
  - 是否明确分级列出 Hard Fail / P1 / P2 清单及最终放行结论？
expected_outputs:
  - docs/qa/<milestone>-qa-report.md
  - docs/screenshots/*.png
---

# 游戏可玩性独立盲审与工程门禁（`gs-game-qa-blind-review-and-gate`）

> 适用场景：里程碑验收、玩法/UI/资产合入前实机 QA、Web 游戏自动化冒烟试玩与质量门禁判定。

## 1. 作者不自评铁律（Independent Blind Review）
- QA 验收必须基于 **策划目标（`docs/design/GDD.md`）+ 固定评分 Rubric + 真实运行态交互与截图** 独立打分。
- **严禁仅靠阅读源码推断「应该能跑」**：任何未在真实浏览器/运行态点击验证过的交互路径一律标记为「未验证」，不得给放行结论。

## 2. Web 游戏无头试玩状态契约（`window.__gsGame`）
约定 Web 游戏在 `window.__gsGame` 暴露只读轻量状态钩子，供 Playwright / 自动化 QA 执行真实操作断言：
```ts
window.__gsGame = {
  getState: () => ({
    phase: "title" | "playing" | "paused" | "victory" | "defeat",
    score: number,
    hp: number,
    level: number,
    entitiesCount: number,
    errors: string[],
  }),
};
```
- 验收脚本须覆盖：**开场画面 → 点击开始进入 `playing` → 执行真实键鼠输入驱动状态变化（得分/移动/建造/攻击）→ 暂停恢复 → 结算/重开闭环**，并在桌面 `1360x860` 与必要移动视口留存实机截图。

## 3. 分级止损门禁（Hard Fail vs P1 vs P2）
- **Hard Fail（一票否决，立即阻断交付）**：
  1. 浏览器控制台出现任何 `console.error` 或未捕获 `pageerror`（数量 > 0）；
  2. 页面白屏、Canvas 渲染 0 像素或核心入口按钮无响应；
  3. 存在未清理模板残留（`TODO`/`Starter`/`Lorem`）或破坏 `docs/_ledger/CONSTRAINTS.md` 硬约束；
  4. 确定性门禁（`.gamestudio/gate.json` / `npm run build` / `typecheck` / `test`）任一项失败。
- **P1（须在正式发布前修复）**：HUD 越界遮挡、核心数值明显失衡/死局、关键打击反馈或音效缺失、移动端触控错位。
- **P2（记录入迭代 Backlog，不阻断首版试用）**：锦上添花级美术细节、次要动效微调与文案润色。

## 4. 防篡改验收报告留证（`docs/qa/<milestone>-qa-report.md`）
验收报告必须带合规 YAML Frontmatter（`status: canonical`、`version`），并完整记录：
1. **验证基线**：当前分支与 `git rev-parse HEAD` 短 SHA、验证日期与环境（外置盘 `TMPDIR` / Node 版本）。
2. **确定性门禁回执**：每条门禁与测试命令的真实退出码、耗时与通过数。
3. **实机运行态证据**：视口尺寸、控制台错误计数（须为 `0`）、`window.__gsGame` 状态跃迁记录与 `docs/screenshots/`（或 `artifacts/`）截图路径。
4. **Rubric 分级结论**：逐项给出 Hard Fail / P1 / P2 问题表与最终结论（`PASS` / `PASS_WITH_P1` / `BLOCKED`）。
