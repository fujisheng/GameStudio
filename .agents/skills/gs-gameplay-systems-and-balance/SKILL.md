---
name: gs-gameplay-systems-and-balance
description: 玩法系统设计与数值平衡方法论：9大品类正宗性锚点、3C与手感量化清单、GAS轻量Web技能/Buff元模型与无头千局确定性平衡仿真。
category: design
engines: [web, unity, godot]
task_types: [design, coding]
genres: [tower_defense, roguelike, card_game, match3, adventure, sandbox, rpg, platformer, survival_crafting]
license: Apache-2.0
upstream: nexu-io/opengame (3c/feel/flow/genres), gamedev-skills/awesome-gamedev-agent-skills (genres/*, level/dialogue/procgen), clean-room GAS & AutoTavern
checklist:
  - 核心系统是否完成 3C 与手感参数量化定义？
  - 技能/数值结构是否独立于渲染层，可由纯数据 JSON/TS 驱动？
  - 是否提供并运行了确定性无头数值模拟脚本且无明显数值崩坏/死局？
expected_outputs:
  - docs/design/systems-<slug>.md
  - config/*.json
  - 无头平衡模拟报告
---

# 玩法系统设计与数值平衡方法论（`gs-gameplay-systems-and-balance`）

> 适用场景：核心玩法拆解、战斗/技能/经济/关卡系统设计、游戏手感调优与确定性数值平衡回归。

## 1. 九大品类正宗性锚点（Genre Authenticity Anchors）
立项与系统设计时对照目标品类核对必选项，防止「形似神散」：
1. **塔防（`tower_defense`）**：清晰路径/射程预览、波次节奏预览与提前呼波奖励、克制关系（单体/AOE/减速/破甲）、经济滚雪球防溢出。
2. **肉鸽（`roguelike`）**：每 2–3 分钟提供 3 选 1 构筑节点、明确协同流派（Synergy）、风险-收益房间选择、局外轻量成长或种子复玩。
3. **卡牌（`card_game`）**：费用-抽牌-弃牌清晰循环、敌方意图提前预告（Telegraph）、关键词悬浮解释、手牌溢出与牌库洗牌闭环。
4. **消除（`match3`）**：连消连锁（Cascade）与特殊棋子合成、目标步数张力、死局自动检测与免费重排兜底。
5. **剧情冒险（`adventure`）**：关键分支显式后果反馈、对话状态机与任务追踪清晰、可回溯/存档点保护。
6. **沙盒/生存建造（`sandbox` / `survival_crafting`）**：采集→加工→建造→自动化阶梯、蓝图吸附与碰撞校验、资源枯竭再生机制。
7. **动作/RPG（`rpg`）**：属性成长曲线、受击硬直与无敌帧、状态异常克制与装备词条边界。
8. **平台跳跃（`platformer`）**：精确跳跃弧线、土狼时间（Coyote Time）、跳跃输入缓冲（Jump Buffering）与可变跳高。

## 2. 3C 与游戏手感量化清单（Game Feel Craft）
任何实时交互玩法必须在系统文档中固化以下可测数值：
- **Character（操控响应）**：输入缓冲 `80–150ms`；平台跳跃土狼时间 `80–120ms`；转向与加减速曲线明确（避免冰面漂移或瞬移生硬）。
- **Camera（镜头规则）**：跟拍阻尼、前瞻偏移（Look-ahead）、边界限幅、受击微震（振幅 `3–8px`、衰减 `80–160ms`，遵循 `prefers-reduced-motion` 自动降幅或关闭）。
- **Controls & Feedback（打击与反馈）**：关键命中顿帧（Hitstop）`35–90ms`；受击闪烁/粒子/飘字 + Web Audio 音效在 `<= 16ms` 内同步触发。

## 3. 轻量 Web 技能/属性/Buff 元模型（Clean-Room GAS 四元组）
复杂战斗与成长系统统一抽象为**渲染无关的纯数据四元组**（JSON / TypeScript）：
- **`Attribute`**：`{ id, baseValue, min, max, modifiers: [{ op: 'add' | 'mul' | 'override', value, source }] }`
- **`GameplayEffect`**：`{ id, mode: 'instant' | 'duration' | 'periodic', durationMs, periodMs, stackPolicy: 'refresh' | 'stack' | 'ignore', maxStacks, deltas }`
- **`GameplayAbility`**：`{ id, cost, cooldownMs, castMs, grantTags, blockedByTags, cancelTags, effects }`
- **`GameplayTag`**：层级字符串标签（如 `state.stunned`、`buff.haste`、`immune.slow`），用标签驱动打断、互斥与免疫，杜绝 `if/else` 意大利面条。

## 4. 无头确定性平衡仿真（Build, Don't Play）
- 核心战斗/经济/关卡演算必须剥离 DOM 与 Canvas，封装为纯 TypeScript/JS 模块，支持传入固定 PRNG 种子（如 Mulberry32）。
- 提供轻量无头脚本（如 `scripts/sim-balance.mjs`），在 Node.js 中 1 秒内跑完 **200–1,000 局**，输出 JSON 指标：`{ runs, seedBase, winRate, avgDurationSec, avgWavesCleared, deadlockRate, economyPeak }`。
- 使用确定性脚本联动验证：
  ```bash
  node scripts/capabilities/check-gdd-and-sim.mjs docs/design/GDD.md --sim artifacts/sim-report.json --json
  ```

## 5. 可选外部数值工具与平滑降级
- **可选扩展**：`excel-mcp-server`（无 Excel 479 公式计算与 Goal Seek）、`luban`（商业级多语言配表导出）。
- **开箱平滑降级**：本机未安装上述外部工具时，默认采用仓库内纯 JSON/TS 配置 + `scripts/sim-balance.mjs` 无头仿真闭环，**零外部依赖即可完成数值设计、演算与回归**。
