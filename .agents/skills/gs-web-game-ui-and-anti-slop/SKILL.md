---
name: gs-web-game-ui-and-anti-slop
description: Web游戏UI设计、生成与反AI廉价感校验：事件驱动HUD、完整界面状态栈、桌面/移动安全区适配、Anti-AI-Slop七项红线与确定性Lint检查。
category: art
engines: [web]
task_types: [frontend_ui, art_audio]
license: Apache-2.0
upstream: gamedev-skills/awesome-gamedev-agent-skills (game-ui-ux), nexu-io/opengame (anti-ai-slop, laws-of-ux, game-design-system)
checklist:
  - HUD 更新是否事件驱动且数字启用 tabular-nums 无抖动？
  - 是否逐条通过 Anti-AI-Slop 七项禁用红线检查与双视口（桌面/移动）无遮挡检查？
  - 是否沉淀 docs/art/ 视觉过程文档与实机截图？
expected_outputs:
  - 游戏 UI 源码/样式
  - 多分辨率实机截图
  - docs/art/<ui>-process.md
---

# Web 游戏 UI 规范与反廉价感校验（`gs-web-game-ui-and-anti-slop`）

> 适用场景：Web 游戏 HUD、主菜单、暂停/结算/设置界面、道具栏、技能条与交互原型的设计与实现。

## 1. 游戏 UI 工程铁律
1. **事件驱动更新（禁止每帧刷 DOM）**：血量、金币、波次、倒计时等 HUD 仅在状态变化时更新 DOM，严禁在 `requestAnimationFrame` 主循环中每帧无条件写 `textContent` / `innerHTML`。
2. **完整界面状态栈**：至少覆盖 `Title`（开场）→ `Playing`（游玩 HUD）→ `Paused`（暂停）→ `Victory / Defeat`（结算与一键重开）→ `Settings`（音量/画质/操作说明）；按 `Esc` 或点击暂停钮状态切换清晰，无叠层穿透。
3. **双视口与安全区（Safe Area）**：
   - 桌面基准 `1360x860` 与移动竖屏基准 `390x844` 下均无文字截断、元素重叠或水平滚动条；
   - HTML 入口声明 `viewport-fit=cover` 并尊重 `env(safe-area-inset-*)`；
   - 交互按钮触控热区 `>= 44x44px`；支持键盘快捷键与清晰焦点态。
4. **数值防抖动与可读性**：所有动态数字（分数、倒计时、伤害、金币）必须启用 `font-variant-numeric: tabular-nums`；正文与 HUD 对比度满足 WCAG AA（>= 4.5:1），尊重 `prefers-reduced-motion`。
5. **与 GameStudio 工作台样式区分**：若改动 GameStudio 工作台本身 UI，必须严格复用 `--gs-*` 变量与 6 套调色板且严守 `CONSTRAINTS.md` 三栏布局；若制作具体游戏项目 UI，优先遵循该项目 `docs/art/DESIGN.md` 色板合约。

## 2. 反 AI 廉价感（Anti-AI-Slop）七项禁用红线
交付前逐条核查，命中任一阻断项即打回修改：
1. **禁默认紫蓝赛博霓虹泛滥**：严禁未经题材授权滥用 `#6366f1 -> #a855f7` 紫粉渐变与高饱和发光边框。
2. **禁无层次卡片堆砌**：禁止所有信息都包进同质圆角毛玻璃盒子里，必须建立「主操作唯一强调色 + 次信息克制降噪」的清晰层级。
3. **禁残留占位文案**：彻底清除 `TODO`、`FIXME`、`Lorem ipsum`、`Starter Template`、`Sample Text` 与假数字。
4. **禁重叠截断与盲区遮挡**：HUD 不得挡住游戏核心操作区（如角色脚下、塔防出怪口、卡牌手牌区）。
5. **禁视觉风格割裂**：同界面图标线宽、圆角半径、描边粗细与字体族保持统一。
6. **禁无反馈死按钮**：每个可点击控件具备 Hover / Active / Disabled 三态及即时音效或微动效反馈。
7. **禁过度浮夸动效**：微交互克制快速（`120–220ms`），绝不因入场动画阻塞玩家连续操作。

## 3. 确定性 Anti-AI-Slop 自动校验
实现完成后必须运行本地确定性检查脚本：
```bash
node scripts/capabilities/check-anti-slop.mjs <ui_entry_or_dir> --json
```
确保 `ok: true`（0 阻断项），并将设计依据与实机截图沉淀至 `docs/art/<ui>-process.md`。
