#!/usr/bin/env node
/**
 * Materializes all 21 Capability Pack v2 packs under `.agents/skills/<slug>/`:
 *  - capability.manifest.json (single source of truth for CLI/CUI/UI/Router)
 *  - SKILL.md (L0 YAML Frontmatter + L1 concise execution contract <= 120 lines)
 *  - references/*.md (L2 deep domain manuals where declared)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CAPABILITY_V2_PACKS } from "./tools/catalog-registry.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SKILLS_ROOT = path.join(REPO_ROOT, ".agents", "skills");

const L2_REFERENCE_DOCS = {
  "references/game-superpowers-checklist.md": `# GameStudio 游戏版 Superpowers 工程纪律手册（L2 参考）

## 六步工程闭环
1. **Spec & Invariant Lock**：提炼 \`[locked]\` 玩法不变量与性能预算（Unity Update 0 GC Alloc / 60fps 帧预算 <= 16.6ms）。
2. **Pure Core / Engine Shell Split**：Unity 工程强制 \`Game.Core.asmdef\`（\`noEngineReferences: true\`）与 \`Game.Unity.asmdef\` 物理分离；Web 原型强制 \`src/core/\` 零 DOM/Canvas 引用。
3. **Verification Plan First**：动工前落盘 L0–L3 验证矩阵（不变量、测试层级、判定 Oracle）。
4. **Red → Green → Refactor TDD**：先提交复现失败的纯逻辑单测/PBT，观察 RED 后再写最小实现转 GREEN。
5. **Engine Integration & Smoke**：接入 Unity PlayMode 或 Web Playwright 跑通端到端实机冒烟。
6. **Evidence Audit**：附带真实退出码、\`gs-cap run gs-eng-game-superpowers:check-arch\` 与零报错证据方可交单。

## Unity 6 零 GC 编码清单
- Update / FixedUpdate 内禁止 \`new List<>()\`、LINQ、\`string +\` 拼接、装箱（boxing）与每帧 \`GetComponent<T>()\`。
- 使用对象池管理弹幕、粒子、伤害数字与高频音效实例。
`,
  "references/test-pyramid-and-oracles.md": `# AI 时代游戏五级测试金字塔与七大判定方法（L2 参考）

## 五级测试金字塔
- **L0 静态门禁（≤30s）**：\`dotnet build\` / \`npm run typecheck\` / \`check-arch\` / \`validate-config\` / \`check-anti-slop\`。
- **L1 单元 + 属性测试（≤10s）**：NUnit / Vitest + FsCheck / fast-check（守恒律、零 NaN、边界极值）；里程碑夜间加跑 Stryker 变异测试。
- **L2 无头仿真（≤30s）**：1 秒 200–1,000 局战斗/经济/抽卡/心流仿真 + 关卡 BFS 可达性 + 叙事死路检测。
- **L3 实机 E2E 与视觉回归**：Unity UTF PlayMode + VFX 6 宫格胶片像素质检 / Web Playwright \`window.__gsGame\` 0 console errors。
- **L4 独立上下文盲审**：作者绝不自评；独立 QA 仅凭 GDD + 100 分 Rubric + 防篡改 \`Session Receipt\` 裁决。

## AI 时代防形式主义测试 5 铁律
1. 只测外部行为契约，不测私有实现。
2. 严禁在测试中复制业务公式作为预期值，必须用独立算例或守恒不变量。
3. 每个核心机制覆盖：正常路径 + 极值/异常边界 + 同种子确定性回放。
4. 严格红绿 TDD，禁止 \`test.skip\` 或降低门禁阈值蒙混过关。
`,
  "references/unity-cli-first-workflow.md": `# Unity 6 CLI-First 自动化控制手册（L2 参考）

## 工具调度优先级
1. **官方 \`unity\` CLI**：\`unity command --format json console status\`（游标防漏老报错）、\`unity run <proj> -- -batchmode -nographics -runTests -testPlatform EditMode\`。
2. **\`akiojin/unity-cli\`（MIT）**：跨 Domain Reload 保持会话，支持 144 个运行时 API、输入序列与 MP4/PNG 录屏。
3. **领域桥接扩展（按需）**：\`CoplayDev/unity-mcp\`（ProBuilder/VFX）、\`IvanMurzak/Unity-MCP\`（\`Unity-AI-ParticleSystem\` 24 模块）。

## 并发安全红线
- 涉及写场景/Prefab/编译/PlayMode 必须申请 GameStudio \`unity-editor\` 串行独占锁。
`,
  "references/seven-art-styles-bible.md": `# GameStudio 七大主流游戏画风 Style DNA 词典（L2 参考）

| 画风 ID | 核心特征 | 禁忌 Anti-Patterns | Unity URP 建议 |
| :--- | :--- | :--- | :--- |
| \`pixel_art\` | 固定 PPU、1px 深色轮廓、受限 32 色盘、可控抖动 | 混像素(Mixels)、双线性模糊 | Point Filter, Compression=None |
| \`anime_cel\` | 2-3 阶明暗带、冷暗暖亮、清脆边缘光 | 脏灰暗部、廉价紫蓝霓虹 | ACES, Bloom Thresh=0.95 |
| \`stylized_handpainted\` | 概括体块、明度梯度、手绘笔触 | 写实毛孔噪点、照片拼贴 | ACES, Trilinear |
| \`low_poly\` | 硬面法线、干净剪影、大气雾效 | 高频脏旧贴图、过杂微细节 | Neutral, Bloom=0.18 |
| \`dark_fantasy\` | 低明度高对比、局部暖色视觉锚点、做旧金属石材 | 糖果高饱和、全局全亮 | ACES, Bloom Thresh=0.90 |
| \`photoreal_pbr\` | 30-240 sRGB Albedo、物理金属/粗糙度分离 | 纯黑 Albedo、卡通描边 | ACES, Bloom Thresh=1.15 |
| \`scifi_vector\` | 硬表面倒角、功能性排版、克制强调色 | 泛滥紫粉赛博渐变、炫光堆砌 | Neutral, Bloom Thresh=1.00 |
`,
  "references/urp-vfx-recipes.md": `# Unity 6 URP VFX 编排与反过曝配方手册（L2 参考）

## 商业级实时 VFX 五层结构
1. **01_CoreBurst**：极短高能核心，HDR 强度受控（禁止大面积纯白 R=G=B=255 过曝超 12%）。
2. **02_Sparks**：方向性速度粒子 + 噪声扰动（Noise Module），强化爆发方向感。
3. **03_SmokeRing**：低饱和暗部衬烟（Alpha Blend），保证在亮色雪地/沙漠场景下依然具备清晰剪影。
4. **04_GroundRing**：地面贴花/冲击波环，锚定空间落点与伤害判定半径。
5. **05_ScreenCue**：配合 35–60ms 顿帧（Hitstop）与克制微震（遵循 \`prefers-reduced-motion\`）。

## 盲审验收铁律
- 必须导出 \`t = 0%, 15%, 35%, 60%, 85%, 100%\` 暗/亮双底 6 宫格连拍胶片 \`filmstrip.png\` 并由独立上下文 QA 审查。
`,
  "references/f2p-monetization-and-systems.md": `# 商业化系统与经济建模公式参考（L2 参考）

## 六大商业系统核心防线
1. **经济 Faucet & Sink**：90 天仿真回收比建议控制在 \`0.75 ~ 0.98\`，中后期通胀倍数 \`< 4.5x\`。
2. **抽卡保底（Gacha）**：软保底斜率需平滑，通过万次蒙特卡洛验算综合出率、P50/P90/P99，并确保公示概率与实测误差在 \`±3σ\` 内。
3. **战令（Battle Pass）**：付费轨感知价值通常为定价的 \`3x–8x\`，核心玩家应在第 65%–85% 赛季周期满级。
4. **防 Pay-to-Win 红线**：付费加速/外观/策略广度，绝不剥夺免费玩家核心心流与通关路径。
`,
  "references/genres-and-flow-engineering.md": `# 九大游戏品类正宗性锚点与心流工程参考（L2 参考）

## Csikszentmihalyi 心流通道量化标准
- 玩家能力曲线 \`S(t)\` 与关卡挑战压力 \`C(t)\` 的比值 \`C(t)/S(t)\` 应保持在 **\`[0.85, 1.25]\`** 区间。
- \`> 1.25\` 判定为 **焦虑区**（易挫败流失）；\`< 0.85\` 判定为 **无聊区**（割草发困）。
- **锯齿节奏波浪（Pacing Wave）**：递进挑战 → 高潮尖峰 → 喘息与奖励构筑决策 → 更高阶挑战。

## 九大品类正宗性锚点
塔防（路径与火力交叉）、肉鸽（构筑协同与不可逆抉择）、卡牌（费用曲线与手牌调度）、消除（连消预期与棋盘控制）、冒险（线索闭环与情绪弧）、沙盒/生存（资源链与风险远征）、ARPG（3C 帧窗口与受击反馈）、平台跳跃（土狼时间 80-120ms & 输入缓冲 80-150ms）、射击（TTK 节奏与掩体博弈）。
`,
};

function buildSkillMd(pack) {
  const actionsMd = (pack.cliSpec?.actions || [])
    .map(
      (a) =>
        `- **\`${a.id}\`**（${a.label}）：\`${a.command}\`${a.requiresApproval ? ` *(需审批: ${a.requiresApproval})*` : ""}`,
    )
    .join("\n");

  const refsMd = (pack.promptLayers?.l2References || [])
    .map((r) => `- \`${r}\``)
    .join("\n");

  return `---
name: ${pack.slug}
description: ${pack.description}
category: ${pack.category}
owner_role: ${pack.ownerRole}
engine_role: ${pack.engineRole}
slash_command: ${pack.cuiSpec?.slashCommand || ""}
engines: [${(pack.engines || []).join(", ")}]
task_types: [${(pack.taskTypes || []).join(", ")}]
license: ${pack.license || "MIT"}
upstream: ${pack.upstream || "GameStudio Core"}
checklist:
${(pack.checklist || []).map((c) => `  - "${c.replace(/"/g, '\\"')}"`).join("\n")}
expected_outputs:
${(pack.expectedOutputs || []).map((o) => `  - "${o.replace(/"/g, '\\"')}"`).join("\n")}
---

# ${pack.name} (\`${pack.slug}\`)

> **角色定位**：\`${pack.ownerRole}\` · **引擎定位**：\`${pack.engineRole}\` · **CUI 指令**：\`${pack.cuiSpec?.slashCommand || "N/A"}\`

## 核心职责与 L1 执行契约
${pack.description}

## 必用可执行工具（\`gs-cap\` CLI）
${actionsMd || "- 参见 capability.manifest.json"}

## 强制验收检查点
${(pack.checklist || []).map((c) => `- [ ] ${c}`).join("\n")}

## 预期交付物
${(pack.expectedOutputs || []).map((o) => `- \`${o}\``).join("\n")}
${refsMd ? `\n## L2 深度参考手册（按需读取）\n${refsMd}\n` : ""}
`;
}

let count = 0;
for (const pack of CAPABILITY_V2_PACKS) {
  const dir = path.join(SKILLS_ROOT, pack.slug);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "capability.manifest.json"),
    JSON.stringify(pack, null, 2) + "\n",
    "utf8",
  );
  fs.writeFileSync(path.join(dir, "SKILL.md"), buildSkillMd(pack), "utf8");
  for (const relRef of pack.promptLayers?.l2References || []) {
    const content = L2_REFERENCE_DOCS[relRef];
    if (content) {
      const refPath = path.join(dir, relRef);
      fs.mkdirSync(path.dirname(refPath), { recursive: true });
      fs.writeFileSync(refPath, content, "utf8");
    }
  }
  count += 1;
}

console.log(`Synced ${count} Capability Pack v2 directories under .agents/skills/`);
