---
status: canonical
version: 1.0
supersedes: ""
superseded_by: ""
---

# GameStudio 能力包体系升级规划（v2）：Unity 主力研发 × Web 快速原型生态深度调研、角色化能力矩阵、AI 时代测试验证体系与 CUI/CLI/UI 全形态架构

> **调研基准日**：2026-12-11
> **关联前置文档**：与 `docs/tech/github-stars-capability-integration-plan-v1.md`（GitHub 收藏盘点与 P0 Web 起步规划）及 `docs/tech/capability-packs-p0-guide-v1.md`（P0 首批 6 包落地指南）形成**架构跃迁与全面升级关系**——本规划面向制作人明确确立的「**Unity 主力研发 + Web 快速原型**」双引擎战略，将能力包体系从“纯 Markdown 提示词 + 零星 Lint 脚本”系统升级为 **「五大角色专属 × 21 个实操能力包 × AI 时代前置测试验证 × CLI/CUI/UI/Prompt/Tool 五位一体」** 的 **Capability Pack v2** 完整蓝图，供后续实施工单直接拆解研发落地。
> **一手核验口径**：公开 GitHub REST API、仓库原始 `README.md` / `LICENSE` / `SKILL.md` 及本机工具链只读版本探测（共核验 **49 个**外部开源项目与行业标准；所有功能、许可证、Unity 版本兼容边界均以一手证据为准，无法本机实测项全部显式标注 `[待验证]`，零编造）。
> **安全与外置盘合规声明**：调研全程仅读取公开网络资料与本机只读版本号，零接触任何凭据、Token、邮箱、私有仓库或个人隐私路径；过程缓存落盘 `/Volumes/FData/GameStudio/artifacts/research-unity-web-capabilities/`，遵循外置盘 `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio` 与 `STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData`，零污染系统盘 `/tmp`。

---

## 一、现状诊断、战略纠偏与双引擎协同定位

### 1.1 现有能力包体系结构性短板诊断

对照仓库现行实装（`apps/server/src/services/seed-presets.ts` 12 个内置包、`.agents/skills/gs-*/SKILL.md` 6 份文件、`scripts/capabilities/` 3 条校验脚本、`apps/web/src/components/ProjectCapabilitiesView.tsx`），结合制作人两轮核心诉求（`msg-f7d1ae3b-2` 与 `msg-44cc1111-3`），识别出 **6 项根本性短板**：

| 序号 | 现状问题 | 具体表现（基于现行源码核查） | v2 升级目标 |
| :---: | :--- | :--- | :--- |
| **1** | **引擎重心倒置** | P0 阶段把 `engine=web` 视为主战场、将 Unity 推迟至远期 P2；既有 Unity 内置包仅剩 2 个 3 行话存根（`unity-compile-verify`、`automated-qa-smoke`），严重背离制作人「Unity 为主力、Web 做原型」的实际研发模式 | 明确 **Unity 6 主力生产 + Web 快速可玩原型**双轨定位，并建立 `Web 原型 → Unity 工程` 无损资产与数值交接契约 |
| **2** | **「只有提示词、缺少实操工具」空心化** | 旧内置包写了不存在的占位工具名（`unitycli`/`xlsx-cli`/`imagegen`）；P0 仅附 3 条正则/JSON 静态检查脚本。面对 **VFX 特效生成、Shader 编译、单图切图、3D 减面绑骨、配表导表、Unity 编辑器编排**等专业领域，纯提示词无法落地 | 每个能力包必须绑定真实可执行工具链（CLI / Unity 桥接 / 无头脚本 / 本地 DCC / 估价门禁云 API），零空壳占位名 |
| **3** | **游戏设计与策划能力深度不足** | 现有设计包停留在“1 页简报模板 + 通用 3C 列表”，缺乏完整系统详案方法、**商业化设计（IAP/战令/抽卡保底/IAA）**、**产品方向评估决策模型**、**玩家心流（Flow）工程建模**以及 **Luban/Excel/Ink/Yarn/LDtk/ProBuilder** 实操工具 | 拆分并深化「策划 / 产品调研 / 玩法设计」三类专属能力包，配备蒙特卡洛经济与抽卡仿真、叙事编译、关卡可达性校验等真工具 |
| **4** | **AI 时代工程设计与测试验证体系缺失** | 现有 `gameplay-code-impl` 仅 3 条泛泛代码准则，缺少代码设计阶段前置的可测试性架构、分级测试金字塔（单测/属性/变异/无头/E2E/视觉）、测试判定 Oracle 与防自评机制 | 建立「AI 时代游戏工程设计与前置测试验证体系」，并吸收 `Superpowers` / `ub-mode` / `ECC` 精华打造游戏专属程序工程能力包 |
| **5** | **能力包缺少按角色组织的专属体系** | 现有能力包仅按粗粒度 `category` 平铺，未围绕 **程序、美术设计（含风格提示词与单图切图）、策划、产品调研、玩法设计** 五大游戏研发核心角色构建端到端工作流与交接契约 | 建立五大核心角色专属能力包体系（共 **21 个**能力包），精准匹配 `BUILT_IN_ROLE_PRESETS` 与 `skill-router-v2` |
| **6** | **能力包形态不完整（缺 CLI / CUI / UI 三态交互）** | 当前 `ProjectCapabilitiesView` 仅为只读 Markdown 浏览与启停开关，既无统一的终端命令行（CLI），也无会话内交互式参数/审批卡片（CUI），更无右侧停靠栏的领域可视化预览器（UI） | 定义 **Capability Pack v2「五位一体」标准形态**（CLI + CUI + UI + 三层结构化提示词 + 可调用工具），严守 Codex 三栏布局约束 |

### 1.2 双引擎协同战略模型：Unity 6 主力 × Web 快速原型

GameStudio 不再把 Web 与 Unity 视为割裂的两套研发栈，而是定义为 **同一游戏项目生命周期的上下游双轨**：

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ 阶段 A · 立项与快速验证（Web 快速原型引擎：1–3 天闭环）                        │
│  • 角色：产品调研 → 玩法设计 → 策划 → Web 原型程序 → 美术定调                  │
│  • 引擎：Three.js (3D) / Phaser 3 / PixiJS 8 / Kaplay (2D)                    │
│  • 目标：验证 Core Loop、玩家心流（Flow）、3C 手感数值、经济/抽卡平衡、风格定调 │
│  • 优势：浏览器右侧停靠栏秒级实时试玩、Playwright 自动化验算、零引擎冷启动成本  │
├──────────────────────────────────────────────────────────────────────────────┤
│ 桥接层 · Prototype-to-Unity Handoff Contract（共享契约，零推倒重来）          │
│  • 数值与配表：Luban Schema / JSON 统一导出 Web TS 与 Unity C# 强类型代码       │
│  • 叙事与对话：Ink (.ink) / Yarn (.yarn) 同一脚本跑 inkjs (Web) 与 Unity 插件  │
│  • 3C 与手感：共享 feel-config.json（输入缓冲/土狼时间/顿帧/曲线参数映射）     │
│  • 3D / 2D / 音频资产：GLB (Unity glTFast 无损导入) + PNG/图集 + 48kHz WAV/OGG │
├──────────────────────────────────────────────────────────────────────────────┤
│ 阶段 B · 商业级正式生产（Unity 6 主力引擎：全生命周期研发）                    │
│  • 角色：Unity 程序 → 美术/VFX/3D/动画 → 系统与商业化策划 → 独立盲审 QA        │
│  • 引擎：Unity 6000.x（URP / VFX Graph / Shader Graph / UI Toolkit / UTF）    │
│  • 控制：官方 unity CLI + akiojin/unity-cli（CLI-First 主控）+ 专业 MCP 扩展   │
│  • 交付：PC / 移动端 / 主机 / WebGL 商业级构建、性能与包体审计、防篡改交付回执  │
└──────────────────────────────────────────────────────────────────────────────┘
```

### 1.3 本机开发环境只读实测基线（Apple Silicon macOS）

为确保所有规划基于真实可用环境而非纸上谈兵，对当前开发宿主机执行了只读命令探测（不触碰任何配置/凭据）：

| 本机工具/运行时 | 实测版本 / 状态 | 对 Capability Pack v2 的直接赋能 |
| :--- | :--- | :--- |
| **Unity Editor** | **`6000.3.22f1`（Unity 6.3）** 已安装 | 主力引擎就绪；需注意部分上游实验包锁定 `6000.6`（如 `vfxagent`），规划已显式做版本分流 |
| **Unity 官方 CLI (`unity`)** | **`1.0.0-beta.14`** 已安装 | 开箱即可通过 `unity command --format json` 与 `unity run` 驱动编辑器、编译、日志与无头测试 |
| **Blender** | **`5.2.1 LTS`** 已安装 | 开箱即可用 `blender --background --python` 执行零费用 3D 建模、减面、UV 烘焙、Rigify 绑骨与 FBX/GLB 导出 |
| **.NET SDK (`dotnet`)** | **`10.0.400`** 已安装 | 开箱即可构建/运行 **Luban / `Luban.Agent`**、C# 纯逻辑 `dotnet test`、`NetArchTest`、`Stryker.NET` 与 `inklecate` |
| **Node.js (`node`)** | **`v24.22.2`** 已安装 | 满足 **`sigee-hub/ashfox`（需 Node 24+）**、**`plinkfx`**、**`glTF-Transform`**、**`free-tex-packer-core`** 与 **Vitest/Playwright** 全部运行时要求 |
| **FFmpeg (`ffmpeg`)** | **`9.1`** 已安装 | 开箱即可执行音频 `-14 LUFS` 响度归一、静音裁切、WAV↔OGG 转换与 VFX/PlayMode 录屏抽帧合成胶片 |
| **Python 3** | 已安装 | 支持后续按需独立虚拟环境（外置盘 venv）安装 `rembg`、`excel-mcp-server`、`effekseer-vfx-skill`、`Kokoro-82M` 等 |
| **未装可选外部 CLI** | `uv` / `cargo` / `ashfox` / `rembg` / `gltf-transform` / `gltfpack` / `material-maker` / `inklecate` / `ysc` | 均纳入 `gs-cap doctor` 自动探测，提供一键外置盘安装引导与 L0/L1 平滑降级 |

---

## 二、外部生态深度调研全景（49 个一手核验项目 × 6 大领域）

> **筛选与合规核验铁律**：所有外部项目均通过 2026-12-11 公开 GitHub API 与原始 `README.md` / `LICENSE` 双源核验。接入分层定义：
> - **白名单直连（Tier A）**：`MIT` / `Apache-2.0` / `BSD-3-Clause` / `Unlicense` / `CC0-1.0`，可安全集成 CLI/脚本或编写洁净室适配层；
> - **受限隔离外部工具（Tier B）**：`GPL-3.0` / `GPL-2.0` / `Unity Companion License`，**严禁复制源码进入 GameStudio 仓库**，仅允许作为用户侧自主安装的独立外部进程或 Unity 项目内官方 Skill 调用；
> - **仅思路借鉴 / 待法务复核（Tier C）**：`AGPL-3.0` 或非 OSI 自定义协议（如 `Tencent Hunyuan Community License`、`NOASSERTION`），严禁复制代码，仅吸收架构方法论或标注待人工复核。

### 2.1 Unity 编辑器自动化、CLI-First 与 MCP 桥接生态（主力底座）

2026 年 Unity AI 自动化生态已形成显著的技术收敛：**纯 MCP 面对 100+ 工具极易撑爆上下文 Token 且在 Domain Reload 时易断连；行业头部方案（包括 Unity 官方自身）已集体转向「CLI-First（有 Shell 优先 CLI）+ 按需激活的领域 MCP / UPM 桥接」**。

| 仓库 / 项目 | Stars (2026-12) | 一手核验协议 | 最近活跃 | 形态与核心实操能力 | Unity 兼容与接入定性 |
| :--- | --: | :--- | :---: | :--- | :--- |
| [Unity-Technologies/skills](https://github.com/Unity-Technologies/skills) & [unity-agent-plugin](https://github.com/Unity-Technologies/unity-agent-plugin) | 1,379 / 735 | **Unity Companion License**（仅限 Unity 依赖项目） | 2026-12-10 | **官方 37 项技能 + 官方 `unity` CLI**（`unity command --format json`、`console status` 游标防漏报错、`script eval`、`run -batchmode`）；涵盖 `shader-graph-create-custom-node`、`urp-postprocessing`、`sprite-editor`、`sprite-segment-3x3grid`、`create-ui`、`audio-setup-mixers`、`optimize-web` 等。其 `unity-cli/SKILL.md` **明文建议：有 Shell 时优先用 `unity command` CLI 而非 Unity MCP Server** | 本机已装 `unity 1.0.0-beta.14`；**Tier B（用户侧 `npx skills add` 挂载，严禁拷贝源码进 GameStudio 主仓）** `[已验证]` |
| [akiojin/unity-cli](https://github.com/akiojin/unity-cli) | 123 | **MIT** | 2026-12-09 | Rust 单二进制 TCP CLI（原 `unity-mcp-server` 继任者），**144 个运行时 Unity API** + 11 个离线代码符号工具；支持跨 Domain Reload 的 PlayMode 测试、键鼠/手柄输入序列、**MP4/WebM/PNG 序列录屏**、Timeline 编排、光照/NavMesh 烘焙、Player 构建轮询 | **明确 E2E 实测通过 macOS Unity `6000.3.25f1`**（精准匹配本机 `6000.3.22f1`）；**Tier A 首选 CLI 主控** `[已验证]` |
| [CoplayDev/unity-mcp](https://github.com/CoplayDev/unity-mcp) | 16,602 | **MIT** | 2026-11-17 | v10.3.0，最成熟社区桥接：50 个聚焦 MCP 工具 + **Python `unity-mcp` CLI**（`scene`/`gameobject`/`prefab`/`vfx`/`probuilder`/`batch` 批量 JSON 执行），覆盖 Unity 2021.3→6.x | **Tier A 首选社区桥接与 ProBuilder/Particle CLI** `[已验证]` |
| [IvanMurzak/Unity-MCP](https://github.com/IvanMurzak/Unity-MCP) | 4,828 | **Apache-2.0** | 2026-12-10 | AI Skills + MCP + `unity-mcp-cli`（npm）；支持**单行 C# 特性把项目内任意方法暴露为 Agent 工具**，同时覆盖 **Editor 与运行中 Runtime 游戏**，主打低 Token 消耗与可扩展插件生态（如 `Unity-AI-ParticleSystem`） | Unity 2022.3+；**Tier A 首选自定义项目工具扩展底座** `[已验证]` |
| [AlexeyPerov/Unity-Open-MCP](https://github.com/AlexeyPerov/Unity-Open-MCP) | 21 | **MIT** | 2026-11-27 | **270+ 类型化工具**，首创 `checkpoint → mutate → validate → delta` 安全回滚变更事务；内置 16 个**按 UPM 包自动/手动激活的领域工具组**（`shadergraph`、`vfx`、`particle-system`、`probuilder`、`animation`、`timeline`、`tilemap`、`sprite2d`、`cinemachine`、`terrain`、`playtest` 等），大幅防上下文膨胀 | 架构极佳，**Tier A（可按需集成或借鉴其事务回滚与包门控分组模式）** `[已验证]` |
| [mflRevan/unity-control-protocol](https://github.com/mflRevan/unity-control-protocol) | 30 | **MIT** | 2026-10-13 | Rust CLI + C# 桥接，确立了极佳的 Agent CLI 输出范式：每条命令统一输出 `--json` + 退出码 + **单行编辑器状态摘要**，内置截图与录屏 | **Tier A（CLI 输出协议范式参考与备选桥接）** `[已验证]` |
| [Besty0728/Unity-Skills](https://github.com/Besty0728/Unity-Skills) | 1,990 | **MIT** | 2026-12-10 | 基于 REST API 的 Unity 自动化 Skills 引擎，面向 Unity 2022.3+/Unity 6 | **Tier A（备选 REST 桥接）** `[已验证]` |
| [liyingsong99/AIBridge](https://github.com/liyingsong99/AIBridge) | 231 | **MIT** | 2026-12-08 | 全闭环 Unity AI Harness：CLI + Runtime 工具、代码索引、输入模拟、视觉核验与真机 Player 调试 | **Tier A（Unity PlayMode 验收与真机调试参考/集成）** `[已验证]` |

> **Unity 桥接架构拍板结论**：GameStudio 封装统一的 `gs-cap unity ...` 适配层，底层按优先级调度：**① 官方 `unity` CLI**（处理安装、版本、编译、Console 游标、无头 `-batchmode -runTests` 与 `script eval`）+ **② `akiojin/unity-cli`（主选）或 `CoplayDev/unity-mcp` / `IvanMurzak/Unity-MCP`（扩展）**处理高频场景/Prefab/ProBuilder/Particle/PlayMode 输入与录屏；并强制接入 GameStudio 既有 `unity-editor` 串行独占锁，杜绝多 Worker 并发写工程触发 Domain Reload 崩溃。

---

### 2.2 VFX 特效与 Shader 自动化生成工具链（制作人重点点名专项）

**为什么纯提示词做不好游戏 VFX？** 实证调研表明，商业可用级实时游戏特效由 **四个相互耦合的工程子层** 组成——缺少任意一层，Agent 写出来的都只是“白光大圆片 + 过曝 Bloom”：

```text
[层 1: 特效贴图与序列帧资产]   噪声图 / 溶解遮罩 / FlowMap / 渐隐 Ramp / 流体或视频 Flipbook
              │
              ▼
[层 2: 跨引擎 Shader 与材质]    URP HLSL / Shader Graph 自定义节点 / Three.js GLSL·TSL + 编译校验
              │
              ▼
[层 3: 发射器与图模型编排]      Unity Shuriken (24 模块) / VFX Graph 模型 / Effekseer / AetherFX / Three.js 粒子池
              │
              ▼
[层 4: 视觉连拍胶片与独立盲审]  6 宫格关键帧 (0%..100%) 暗/亮/实战背景渲染 + 像素过曝检测 → 独立上下文盲审打分
```

经一手核验，2026 年开源生态已经出现覆盖上述 **全部 4 层** 的实操工具链：

| 覆盖层 | 仓库 / 工具 | Stars | 一手核验协议 | 最近活跃 | 核心实操机制（已一手核验） | 引擎定位与兼容说明 |
| :--- | :--- | --: | :--- | :---: | :--- | :--- |
| **层 3 · Unity VFX Graph 原生编排** | [LucaBiada/vfxagent](https://github.com/LucaBiada/vfxagent) | 3 | **MIT** | 2026-12-07 | Editor-only UPM 包（`com.fenyce.vfxagent`）。**不手改易碎 `.vfx` YAML**，而是通过 VFX Graph 自身内部编辑器模型执行声明式 `op-script`：覆盖 **18/18 Contexts、243/243 Operators、135/135 Blocks**（URP/HDRP）、Blackboard 参数、Subgraph 抽取、Custom HLSL 节点、`VfxGraphTool.Describe` 文本反演诊断，**任一行失败自动原子回滚**，自带 69 项回归自测与 `RECIPES.md` | **Unity 主力**。**关键版本约束**：上游锁定 Unity **`6000.6`**（VFX Graph `17.6.0`），本机当前为 `6000.3.22f1`，向下适配性标 `[待验证]` |
| **层 3 · Unity Shuriken 24 模块编排** | [IvanMurzak/Unity-AI-ParticleSystem](https://github.com/IvanMurzak/Unity-AI-ParticleSystem) | 65 | **MIT** | 2026-10-16 | 基于 `Unity-MCP` 的专用粒子扩展（v2.0 升级 RQL 模块），提供对 **Shuriken `ParticleSystem` 全部 24 个模块**（发射、形状、速度曲线、颜色渐变、噪声、拖尾、子发射器等）的结构化读写 | **Unity 主力（全版本 2022.3+ / 6000.3 立即可用）** `[已验证]` |
| **层 3 · Unity VFX / Line / Trail CLI** | [CoplayDev/unity-mcp](https://github.com/CoplayDev/unity-mcp)（`vfx` CLI） | 16,602 | **MIT** | 2026-11-17 | 内置 `unity-mcp vfx particle/line/trail/raw` 60+ 命令行子动作，支持粒子播放/停止/主模块配置、LineRenderer 激光/光环、TrailRenderer 拖尾 | **Unity 主力（URP/HDRP）** `[已验证]` |
| **层 3 · Unity VFX Graph 积木库** | [keijiro/VfxGraphAssets](https://github.com/keijiro/VfxGraphAssets) | 295 | **Unlicense** | 2025-12-04 | 业界权威 Keijiro 开源的 Unity VFX Graph 自定义 Subgraph（Operator/Block）、Shader、脚本与网格资产库，可直接作为 Agent 拼装高质量 GPU 粒子的标准积木 | **Unity 主力（Tier A 直接复用）** `[已验证]` |
| **层 1+3+4 · 跨引擎特效 + 视频 Flipbook + 盲审** | [kanaworksai-hue/effekseer-vfx-skill](https://github.com/kanaworksai-hue/effekseer-vfx-skill) + [effekseer/Effekseer](https://github.com/effekseer/Effekseer) | 230 / 2,520 | **MIT** | 2026-10-29 | 业界标杆闭环！支持 **3 种制作路径**：① Python 配方编译 Effekseer `.efkefc`；② **视频模型黑底生成连续形变（火球转烟、水柱坍塌）→ `vfx video-flipbook` 抠图裁切打包 + `vfx video-grade` 统一风格 → `vfx unity-export` 一键导入 Unity 6 URP**；③ 混合叠加。配套 **连拍胶片（Filmstrip）+ 像素质检 + `vfx-review` 独立盲审（作者绝不自评）+ 防篡改构建证据链** | **Unity 6 URP + WebGL（Effekseer Runtime）通用** `[已验证]` |
| **层 3 · AI 原生 MCP 特效工作室** | [holokat/AetherFX](https://github.com/holokat/AetherFX) | 29 | **MIT**（含全部特效库） | 2026-09-20 | C++20/Python 构建的 AI 原生 VFX 引擎：MCP 接口（`127.0.0.1:8770/mcp`）+ 本地 60fps 浏览器 GPU 预览工作室（带风格滑块）+ 数十套 MIT 现成 RPG/ARPG 特效（火/冰/雷/暗/圣光 AOE、弹道、光束、护盾、治疗、传送等），纯 JSON 零外部贴图；支持导出 **Flipbook（任意引擎立即可用）** 与数据包 | **Unity（当前走 Flipbook，原生 Runtime 尚未发布）+ Web 原型参考** `[已验证]` |
| **层 1 · WebGPU 程序化贴图/Flipbook/VAT** | [adam1442/kekenik-vfx](https://github.com/adam1442/kekenik-vfx) | 1 | **MIT** | 2026-12-07 | 浏览器 WebGPU 节点式特效资产编辑器（零安装）：确定性生成无缝噪声、法线/FlowMap、样条扫描网格、2D 流体/燃烧/闪电模拟、**无缝循环 Flipbook 与顶点动画贴图（VAT）** | **Unity + Web 贴图/序列帧生产（支持内嵌或本地起服，无头批处理 CLI `[待验证]`）** |
| **层 1 · 本地 CLI 程序化材质与噪声** | [RodZill4/material-maker](https://github.com/RodZill4/material-maker) | 6,468 | **MIT** | 2026-12-05 | 基于 Godot 的开源程序化纹理与 PBR 节点工具，macOS 支持 `brew install material-maker`，支持命令行导出无缝贴图与 Unity PBR 材质组 | **Unity 主力 + Web 原型（Tier A 本地可选 CLI）** `[已验证]` |
| **层 2 · 6 画风跨引擎纯 Shader 规范** | [MRRengi/rng-vfx](https://github.com/MRRengi/rng-vfx) | 16 | **MIT** | 2026-12-10 | 覆盖 6 种画风（Anime/Toon/Stylized/Dark Fantasy/Pixel/Realism）× **Unity（VFX Graph/Shuriken/Shader Graph）、UE Niagara、Three.js** 程序化 Shader 配方，用独立盲测 A/B 实证对比大幅压制廉价过曝效果 | **Unity + Web 双引擎核心 Prompt/Recipe 资产** `[已验证]` |
| **层 2 · 跨平台 Shader 编译器** | [shader-slang/slang](https://github.com/shader-slang/slang) | 5,885 | **Apache-2.0 WITH LLVM-exception** | 2026-12-11 | 行业级现代着色器语言与 `slangc` 命令行编译器，可对单份模块着色器静态编译验证并交叉产出 **HLSL（Unity）/ GLSL / WGSL（WebGPU）/ Metal / SPIR-V**，在打开 Unity 前即零耗时消灭语法/类型错误 | **Unity + Web 跨端 Shader 静态门禁 CLI** `[已验证]` |

---

### 2.3 游戏设计、商业化、叙事、关卡与产品调研工具链

制作人明确指出策划与游戏设计不能空泛。调研显示，商业游戏研发与前沿开源生态在「**策划工具化**」上已有成熟可落地的确定性工具链：

| 子领域 | 仓库 / 工具 / 方法论 | Stars | 协议 | 最近活跃 | 核心实操能力（非空泛提示词） | 引擎定位 |
| :--- | :--- | --: | :--- | :---: | :--- | :---: |
| **强类型配表与 AI 导表** | [focus-creative-games/luban](https://github.com/focus-creative-games/luban)（含 `luban/ai`） | 4,697 | **MIT** | 2026-11-30 | 国内商业 Unity 团队事实标准配表管线：Excel/JSON/YAML → 强类型 **Unity C# / Web TypeScript / JSON** + 外键/范围/枚举校验。**2026 新内置官方 AI 生态：`Luban.Agent` CLI（`validate`/`schema`/`list-tables`/`describe`）、`Luban.Mcp` 与官方 `ai/skills/`** | **Unity 主力 + Web 共享 Schema**（本机 `.NET 10` 可直接编译运行，`[待验证]` 实测） |
| **无 Excel 公式与反推演算** | [haris-musa/excel-mcp-server](https://github.com/haris-musa/excel-mcp-server) | 4,418 | **MIT** | 2026-12-11 | 无需安装 Microsoft Excel 的 Python MCP：内置 **479 个 Excel 公式计算引擎**、跨 Sheet 依赖溯源（`trace precedents/dependents`）、**Goal Seek（目标值反推数值参数）**、图表与透视表，直接赋能商业化定价表与成长曲线验算 | **通用策划与商业化工具** `[已验证]` |
| **经济/抽卡/战斗无头仿真** | 自研纯 TS/Node CLI（对标 **Machinations** 商业标准 + [MCG-NJU/AutoTavern](https://github.com/MCG-NJU/AutoTavern) MIT） | 369 | **MIT / 自研** | 2026-11-04 | 商业界用 Machinations（闭源 SaaS）做经济闭环仿真；GameStudio 内置零依赖 **Stock-and-Flow（水龙头/回收槽/存量池）+ 蒙特卡洛抽卡保底（软硬保底/UP 期望/P95 分位）+ 千局战斗平衡仿真 CLI**，1 秒出 JSON 指标与 SVG/Chart 曲线 | **双引擎通用（L0 开箱即用）** `[已验证]` |
| **互动叙事脚本编译** | [inkle/ink](https://github.com/inkle/ink) | 5,129 | **MIT** | 2026-11-16 | 工业级分支叙事语言：`inklecate` CLI 将 `.ink` 编译校验为标准 JSON；**Unity 端走 `ink-unity-integration`，Web 原型端走 `inkjs`**，一套剧本零改写双端运行 | **双引擎通用** `[已验证]` |
| **引擎钩子对话与本地化** | [YarnSpinnerTool/YarnSpinner](https://github.com/YarnSpinnerTool/YarnSpinner) | 2,893 | **MIT** | 2026-11-29 | 专为游戏内对话设计的节点脚本与编译器，原生内置 `<<commands>>` 引擎事件派发与**自动本地化 Line ID（CSV/PO）**，在《Night in the Woods》《DREDGE》等商业项目验证 | **Unity 主力 + Web** `[已验证]` |
| **2D 关卡编辑与校验** | [deepnight/ldtk](https://github.com/deepnight/ldtk) / [mapeditor/tiled](https://github.com/mapeditor/tiled) | 5,149 / 13,138 | **MIT** / GPL-2.0（编辑器）+ **BSD-2-Clause**（`libtiled`） | 2026-11 / 12 | `LDtk` 以纯 JSON 为中心（含实体字段、自动规则瓦片），Unity 端 `LDtkUnity`、Web 端 Phaser/Pixi 直读；`Tiled` 支持 `SuperTiled2Unity`。Agent 可直接生成/校验 `.ldtk`/`.tmj` 并跑 **BFS/A* 连通性与死胡同检测 CLI** | **Unity 2D + Web 2D** `[已验证]` |
| **3D 关卡白盒（Graybox）** | Unity ProBuilder（经 `CoplayDev/unity-mcp probuilder` 或 `Unity-Open-MCP`） | 16,602 | **MIT** | 2026-11-17 | 命令行直接创建方块/楼梯/多边形拉伸/倒角并赋白盒材质，配合 NavMesh 烘焙校验玩家动线尺寸与跳跃/爬坡可达性 | **Unity 3D 主力** `[已验证]` |
| **战斗技能与敌方 AI** | Clean-Room **GAS 四元组** + [CrashKonijn/GOAP](https://github.com/CrashKonijn/GOAP) | 1,785 | **Apache-2.0 / 原创** | 2026-10-21 | 用引擎无关 JSON Schema 描述 `Attribute / GameplayEffect / GameplayAbility / GameplayTag`，同步生成 Unity ScriptableObject 与 Web TS 模块；复杂敌方 AI 结合 Unity 多线程 GOAP（`CrashKonijn/GOAP`）与行为树 | **Unity 主力 + Web** `[已验证]` |
| **方法论基座（非工具层）** | `nexu-io/opengame`（Apache-2.0）、`awesome-gamedev-agent-skills`（Apache-2.0，80 Skills）、**MDA 框架**、**Csikszentmihalyi 心流理论**、**Jesse Schell 100+ 透镜**、**F2P 商业化 L0–L3 指标模型** | 6,683 / 14,115 | **Apache-2.0 / 公开理论** | 2026-12-11 | 为策划、产品调研、玩法设计提供结构化检查清单、品类正宗性锚点、方向评分权重矩阵与反换皮/反 Pay-to-Win 护栏 | **双引擎通用** `[已验证]` |

---

### 2.4 场景、角色、2D 单图切图、3D 模型、骨骼绑定与音频全模态资产管线

本节重点回应「**美术风格提示词 + 单图切图工具 + 3D/动画/音频全链路实操**」诉求，严格区分 Unity 与 Web 的格式打通点：

| 资产域 | 仓库 / 工具 | Stars | 一手核验协议 | 最近活跃 | 实操能力与接入方式 | 引擎适配与约束 |
| :--- | :--- | --: | :--- | :---: | :--- | :--- |
| **单图切图 · 去背景与透明净化** | [danielgatis/rembg](https://github.com/danielgatis/rembg) | 26,070 | **MIT** | 2026-12-08 | CLI/Python 软抠图去背景，消除 AI 生图常见的伪棋盘格底纹与白边光晕，作为单图切图流水线第一道工序 | **Unity + Web** `[已验证]` |
| **单图切图 · 图集打包与无损切块** | [odrick/free-tex-packer-core](https://github.com/odrick/free-tex-packer-core) + [elringus/sprite-dicing](https://github.com/elringus/sprite-dicing) | 152 / 1,548 | **MIT** | 2026-11 / 2026 | `free-tex-packer-core` 纯 Node API/CLI 打包多图并导出 Unity / Phaser / PixiJS 图集 JSON；`sprite-dicing`（Rust/Unity）对大尺寸透明精灵无损网格裁块，显存占用降低 60–90% | **Unity + Web** `[已验证]` |
| **单图切图 · Unity 原生元数据切片** | [Unity-Technologies/skills](https://github.com/Unity-Technologies/skills)（`sprite-editor` + `sprite-segment-3x3grid`） | 1,379 | **Unity Companion License** | 2026-12-10 | 通过 `ISpriteEditorDataProvider` 脚本化写入 Unity Texture 的 **Sprite Rects、名称、9-Slice Border、Pivot 锚点与物理轮廓**；`sprite-segment-3x3grid` 自动分析 3×3 配色网格生成 Tilemap RuleTile | **Unity 主力（Tier B 用户侧调用）** `[已验证]` |
| **单图切图 · 复杂场景语义分割（可选）** | [facebookresearch/sam2](https://github.com/facebookresearch/sam2) + 自研 Node/Python 连通域 & BBox 切图 CLI | 20,336 | **Apache-2.0** | 2026-05-30 | 针对单张概念图/UI 整图/多元素贴图板：① 轻量零 GPU 方案用连通域（Alpha Island）、固定网格（`RxC`）与 BBox JSON 框选自动裁切+9-Slice 边框探测；② 复杂粘连元素按需调用 `SAM2` 分割掩码 | **Unity + Web**（连通域/BBox CLI 开箱即用；SAM2 为可选重型工具） |
| **2D 精灵动画防滑步流水线** | [0x0funky/agent-sprite-forge](https://github.com/0x0funky/agent-sprite-forge) + [dcc-mcp/dcc-mcp-comfyui](https://github.com/dcc-mcp/dcc-mcp-comfyui) + [brunocpf/spritekiln](https://github.com/brunocpf/spritekiln) | 6,680 / 1 / 62 | **MIT** / **MIT** / **GPL-3.0** | 2026-12 / 10 | `agent-sprite-forge` 落地「Key-Pose 审批 → 首帧锁定动作视频 → `rembg` 抠图 → 质心/脚底对齐 → 实测步幅校正防滑步」；`dcc-mcp-comfyui`（MIT）驱动本地 ComfyUI 无头队列；`spritekiln`（**GPL-3.0 仅外部可选工作流**）提供 41 节点 30 套本地 2D 精灵/旋转/法线工作流与脚本 CLI | **Unity 2D + Web 2D**（`spritekiln` 严格按 Tier B 外部进程隔离） |
| **3D 建模/减面/烘焙/绑骨** | **Blender 5.2.1 LTS**（本机已装）+ `scenario-labs/skills` Blender 15 件套（MIT）；对照 [ahujasid/mcp-for-blender](https://github.com/ahujasid/blender-mcp) | 4,965 / 38,336 | **MIT** / **GPL-3.0** | 2026-12-08 | **首选确定性无头管线**：`blender --background --python <script.py>` 执行白盒、减面（Decimate）、UV 展开烘焙、Rigify 绑骨与 FBX/GLB 导出（零协议污染、无端口挂死与 RCE 风险）。`mcp-for-blender` 为 **GPL-3.0 且存在 `exec()` 安全告警（#201），仅作为用户自选外部工具，不内嵌** | **Unity + Web 双引擎核心 3D 生产底座** `[已验证]` |
| **3D Assets-as-Code 编译** | [sigee-hub/ashfox](https://github.com/sigee-hub/ashfox) | 36+ | **MIT** | 2026-12-09 | 纯文本 `.ashfox` 确定性编译 3D 骨骼模型（含 `0.15u` 连通性门禁 + `.hooks.json` 挂点 + `MSFT_lod`）、模块化建筑、九宫格 UI、VFX 与立体声音效，输出 GLB + **Unity / Three.js SDK** | 本机 **Node 24.22.2** 满足前置条件；Unity SDK 实测质量标 `[待验证]` |
| **3D 优化与 Unity↔Web 互通** | [donmccurdy/glTF-Transform](https://github.com/donmccurdy/glTF-Transform) + [zeux/meshoptimizer](https://github.com/zeux/meshoptimizer) + [Unity-Technologies/com.unity.cloud.gltfast](https://github.com/Unity-Technologies/com.unity.cloud.gltfast) | 2,132 / 9,458 / 135 | **MIT** / **MIT** / **Apache-2.0** | 2026-12 / 08 | `gltf-transform`（Node CLI）与 `gltfpack` 执行 Draco/Meshopt 压缩、纹理缩图、LOD 简化与面数体检；Unity 侧安装官方 **`com.unity.cloud.gltfast`（Apache-2.0）** 实现 GLB 资产在 Web 原型与 Unity 6 之间的无损直通 | **Unity + Web 3D 互通基石** `[已验证]` |
| **AI 3D 生成与自动骨骼绑定** | [VAST-AI-Research/UniRig](https://github.com/VAST-AI-Research/UniRig) + [yoslo59/TRELLIS-Studio](https://github.com/yoslo59/TRELLIS-Studio) + [Tencent-Hunyuan/Hunyuan3D-2](https://github.com/Tencent-Hunyuan/Hunyuan3D-2) | 2,545 / 410 / 15,758 | **MIT** / **MIT** / **非 OSI 社区协议** | 2026-06 / 12 | `UniRig`（SIGGRAPH 2025，MIT）实现跨人形/生物通用骨骼与蒙皮权重自动预测；`TRELLIS-Studio`（MIT）封装 TRELLIS.2 + UniRig，带 PBR 导出、REST API 与 MCP（**需 Windows/Linux CUDA GPU，Apple Silicon 走远端 GPU 节点或云端 Meshy/Tripo 估价门禁，标 `[待验证]`**）；`Hunyuan3D-2` 须人工复核商业/地域条款 | **Unity 3D 主力（Tier 2/3 可选算力层）** |
| **音效代码化与跨端导出** | [maximilianfeix/plinkfx](https://github.com/maximilianfeix/plinkfx) + **FFmpeg 9.1**（本机已装）+ [hexgrad/kokoro](https://github.com/hexgrad/kokoro) | 163 / - / 10,738 | **MIT + CC0-1.0** / LGPL-GPL / **Apache-2.0** | 2026-12-10 | `plinkfx` 提供 **303 组 CC0 代码音效（每组 4 个变体防机械重复）**：Web 原型直接引入 3.1 kB 播放器零文件发声，Unity 端执行 `npx plinkfx export sfx/ --format both --variants` 一键产出 48kHz 单声道 WAV/OGG 并附官方 Unity 播放器示例；`FFmpeg` 做 `-14 LUFS` 响度归一与无缝循环交叉淡化；`Kokoro-82M`（Apache-2.0）提供本地零费用 NPC 原型语音合成（Python CLI + `kokoro.js`） | **Unity + Web 双引擎黄金音频链** `[已验证]` |

---

### 2.5 AI 时代工程设计与测试验证生态

在 AI 高速生成代码时代，研发瓶颈已从“写码速度”彻底转移为“**架构腐化控制与验证置信度**”。调研核验了 C#（Unity）与 TypeScript（Web）双栈下最成熟的自动化验证基建：

| 验证维度 | 仓库 / 工具 | Stars | 协议 | 最近活跃 | 核心机制与游戏研发价值 | 适用引擎 |
| :--- | :--- | --: | :--- | :---: | :--- | :---: |
| **Unity 官方无头与实机测试** | **Unity Test Framework (UTF)** + [nowsprinting/test-helper](https://github.com/nowsprinting/test-helper) + [game-ci/unity-test-runner](https://github.com/game-ci/unity-test-runner) | - / 33 / 800+ | Unity / **MIT** | 2026-10 | `unity run <proj> -- -batchmode -nographics -runTests -testPlatform EditMode/PlayMode -testResults results.xml` 产出 NUnit XML 权威判定；`test-helper` 增强异步场景/UI/输入断言表达力 | **Unity 主力** `[已验证]` |
| **Unity 视觉/图形回归测试** | **Unity Graphics Test Framework**（`com.unity.testframework.graphics`） | 官方 | Unity | 2026 | 固定相机/种子抓取渲染帧并与基准图比对像素误差阈值，防止 URP/Shader/VFX 升级静默破坏画面 | **Unity 主力** `[已验证]` |
| **Unity UI/Autopilot 端到端测试** | `akiojin/unity-cli`（MIT）+ `AIBridge`（MIT）+ `Unity-Open-MCP playtest`（MIT）；对照 [DeNA/Anjin](https://github.com/DeNA/Anjin) & [alttester/AltTester-Unity-SDK](https://github.com/alttester/AltTester-Unity-SDK) | 123 / 231 / 21 / 165 / 130 | **MIT** / `NOASSERTION` / **GPL-3.0** | 2026-11 / 12 | **首选 MIT 方案**做 PlayMode 输入序列、UI 节点探测与录屏回归；`DeNA/Anjin`（商业手游大厂 DeNA 开源自动驾驶测试，但许可证 `NOASSERTION` 且要求启用旧 Input Manager）与 `AltTester`（**GPL-3.0**）仅作外部可选工具参考 | **Unity 主力** `[已验证]` |
| **架构适应度测试（防耦合）** | [BenMorris/NetArchTest](https://github.com/BenMorris/NetArchTest)（C#）+ ESLint/TS Project References（Web） | 1,806 | **MIT** | 2024-07 | 在单元测试阶段用断言锁死「**纯玩法逻辑程序集 `Game.Core` 绝不能引用 `UnityEngine.*` 或 DOM**」，从架构源头保证无头 1 秒千局仿真与快速单测可行 | **Unity C# + Web TS** `[已验证]` |
| **属性不变量测试（PBT）** | [dubzzz/fast-check](https://github.com/dubzzz/fast-check)（TS）+ [fscheck/FsCheck](https://github.com/fscheck/FsCheck)（.NET/C#） | 5,417 / 1,263 | **MIT** / **BSD-3-Clause** | 2026-12 / 10 | 自动生成数千组随机输入并自动最小化反例（Shrinking），专门抓游戏数值边界 Bug：如「背包合并后物品总数守恒」「任意 Buff 叠加组合后生命/伤害不为 `NaN` 或负无穷」「同一种子重放结果 100% 一致」 | **Unity C# + Web TS** `[已验证]` |
| **变异测试（检验测试本身）** | [stryker-mutator/stryker-net](https://github.com/stryker-mutator/stryker-net) + [stryker-mutator/stryker-js](https://github.com/stryker-mutator/stryker-js) | 2,161 / 3,499 | **Apache-2.0** | 2026-12-11 | 故意向源码注入逻辑变异体（如 `>` 改 `>=`、删除关键分支），检测 AI 写的单元测试是不是“只刷覆盖率不测真实行为的假测试”；适合里程碑级夜间回归（不放入 30s 快速门禁） | **Unity 纯逻辑 C# + Web TS** `[已验证]` |
| **工程纪律与安全/盲审范式** | `obra/superpowers`（MIT）、`unclebob/ub-mode`（MIT）、`affaan-m/ECC`（MIT/借鉴）、`mattpocock/skills`（MIT） | 335k / 9.3k / 320k / 343k | **MIT** | 2026-12 | 吸收其「先规格→设计前置验证→红绿 TDD→Fresh-Context 独立盲审→AgentShield 安全检查→证据先于断言」精华，去 Web CRUD 化并深度适配游戏状态机、帧循环与引擎资产验证 | **双引擎通用** `[已验证]` |

### 2.6 交互式能力 UI 协议基座

| 项目 | Stars | 一手核验协议 | 最近活跃 | 对 GameStudio CUI/CLI/UI 架构的价值 |
| :--- | --: | :--- | :---: | :--- |
| [modelcontextprotocol/ext-apps](https://github.com/modelcontextprotocol/ext-apps)（**MCP Apps / SEP-1865**） | 3,229 | **Apache-2.0** | 2026-12-10 | MCP 官方交互式 UI 扩展标准：允许工具返回声明式 UI 资源并在合规宿主的沙箱 iframe 中渲染图表、参数表单、3D/VFX 预览器并回传用户操作。GameStudio 可在右侧停靠检查栏（`340..680px`）复用其协议契约承载各能力包领域预览器，同时严格守住三栏几何与 CSP 沙箱安全红线 |
| `nexu-io/opengame`（Unified Capability Center） | 6,683 | **Apache-2.0** | 2026-12-11 | 单一声明式能力清单同时驱动 GUI、HTTP API、CLI 与 **4 个 MCP Meta-Tools**（`discover/run/job/asset`），实测能力扩展至 60+ 时上下文零膨胀 |

---

## 三、AI 时代游戏工程设计与前置测试验证体系（Shift-Left Quality Architecture）

> 本章直接回应制作人增量诉求（`msg-44cc1111-3` #1），确立 GameStudio 所有游戏研发项目（Unity 主力 + Web 原型）在**代码设计阶段即前置引入**的完整质量保障与测试判定体系。

### 3.1 设计阶段即前置可测试性（Verification-by-Design 四大架构铁律）

AI 编码最大陷阱是“把所有逻辑揉进 `MonoBehaviour.Update()` 或 `requestAnimationFrame()` 回调”，导致写完后只能靠人肉点屏幕验证。GameStudio 强制在**设计评审阶段（写业务代码前）**锁定四条可测试性架构契约：

1. **Pure Core / Engine Shell 物理隔离（红线约束）**：
   - **Unity 工程**：强制拆分 `Game.Core.asmdef`（纯 C# 领域逻辑：战斗公式、GAS 技能状态机、经济背包、关卡图、AI 决策，**零 `UnityEngine` 引用**，由 `NetArchTest` 单测锁死）与 `Game.Unity.asmdef`（渲染、动画、输入采集、UI 绑定、VFX 播放的薄壳）。`Game.Core` 可通过 `dotnet test` 在 **1 秒内**脱离 Unity 编辑器完成千局仿真与变异测试！
   - **Web 原型**：强制拆分 `src/core/`（零 `window`/`document`/`Canvas`/`Three` 引用，纯 TS）与 `src/render/`、`src/ui/`。
2. **显式时钟与确定性随机源注入（Deterministic Clock & PRNG）**：
   - 严禁在核心玩法中直接调用 `Time.deltaTime`、`DateTime.Now`、`UnityEngine.Random` 或 `Math.random()`；统一注入 `IClock`（定步长 `dt`）与 `IRng`（固定种子 Mulberry32 / Xoshiro256），确保任意一局 Bug 或数值异常可用 1 个 64 位种子 100% 复现。
3. **测试可观测探针与输入注入契约（Testability Hooks）**：
   - **Web 原型**：内置只读状态探针 `window.__gsGame.getState()` 与确定性步进 `step(ms)` / `dispatchInput(action)`；
   - **Unity 工程**：内置仅在 `DEVELOPMENT_BUILD || UNITY_EDITOR` 编译的 `GsDebugBridge`（暴露当前场景、玩家状态、战斗统计、资源数、UI 关键节点坐标与输入注入接口），供 `akiojin/unity-cli` / UTF PlayMode 无侵入断言。
4. **先写验证规格（Verification Spec First）**：
   - 每个技术方案与工单在编码前必须附带 **「验证矩阵表」**：明确每个核心不变量由哪一层测试（L0–L4）覆盖、断言 Oracle 是什么、无头能否运行。

### 3.2 五级分级测试金字塔（Unified Test Pyramid for Unity & Web）

| 测试级别 | 名称与定位 | Unity 主力实现工具 | Web 原型实现工具 | 执行时机与耗时预算 | 捕获的主要缺陷类型 |
| :---: | :--- | :--- | :--- | :--- | :--- |
| **L0** | **静态契约、架构与资产门禁** | `dotnet build` / Roslyn 分析器、`unity command console status`、`NetArchTest`、`Luban.Agent validate`、`slangc` 静态编译 | `npm run typecheck`、ESLint 边界规则、`check-anti-slop`、`check-gdd-and-sim`、`check-asset-manifest` | 每次提交与 `.gamestudio/gate.json`（**≤ 30 秒**，零 Token） | 编译报错、跨层耦合、悬空配表外键、Shader 语法错、占位符残留、包体/面数超标 |
| **L1** | **纯逻辑单元测试 + 属性测试 + 变异测试** | `dotnet test`（NUnit）+ UTF **EditMode** + `FsCheck`（属性测试）+ `Stryker.NET`（里程碑变异测试） | `Vitest` + `fast-check`（属性测试）+ `StrykerJS`（里程碑变异测试） | 每次功能提交（单测/属性 **≤ 10 秒**）；里程碑夜间（变异测试） | 公式边界错误、空指针、背包/货币不守恒、Buff 堆叠死循环、AI 假断言测试 |
| **L2** | **无头确定性仿真与逻辑集成测试** | `unity run -- -batchmode -nographics -runTests -testPlatform EditMode` + C# 无头千局模拟 CLI + `inklecate` 叙事死路检查 | `node scripts/sim-balance.mjs`（1 秒 200–1,000 局）+ 关卡 BFS/A* 可达性校验 + 抽卡/经济蒙特卡洛 CLI | 数值/系统/关卡改动必跑（**≤ 30 秒**） | 经济通胀崩盘、胜率极端失衡、死局率超标、叙事死循环、关卡不可达 |
| **L3** | **真实引擎 / 浏览器 E2E 与视觉回归测试** | UTF **PlayMode**（`-runTests -testPlatform PlayMode`）+ `akiojin/unity-cli` 输入序列/录屏 + `Unity Graphics Test Framework` + VFX 6 宫格胶片渲染 | **Playwright** 无头 Chromium（`1360x860` + 移动竖屏，`0 console errors`，驱动 `window.__gsGame` 完成主流程通关/失败路径与截图） | 功能交付、合入主干前与 PR 验收（**1–5 分钟**） | 启动白屏、UI 遮挡/越界、输入无响应、场景引用丢失、Shader 渲染黑屏、VFX 过曝裁切 |
| **L4** | **独立上下文盲审、性能/包体与安全门禁** | 新上下文 QA Worker（仅看 GDD + Rubric + PlayMode 视频/VFX 胶片 + Profiler 内存/DrawCall/GC 指标 + `Session Receipt`） | 新上下文 QA Worker（仅看 GDD + Rubric + 实机截图/视频 + `window.__gsGame` 轨迹 + `Session Receipt`） | 里程碑验收、玩法/美术/VFX 交付拍板前 | 玩法“形似神散”、手感发飘、心流断层、廉价 AI 审美、作者自嗨漏检、越权脚本 |

### 3.3 AI 时代测试编写规范（防“形式主义测试”）

为杜绝 AI 编写“只为凑绿灯、Mock 掉被测逻辑、复制实现公式当预期值”的无效测试，程序与测试能力包强制执行以下 5 条测试编写铁律：

1. **测行为契约，不测私有实现**：断言输入→状态迁移/事件输出，禁止反射窥探私有字段或断言内部辅助函数调用次数。
2. **禁止在测试中复制业务公式**：测试预期值必须来自**独立推导的边界算例、守恒不变量或黄金表格**（例如：攻击力翻倍且护甲为 0 时最终伤害严格翻倍；连抽 90 次必触发 1 次五星保底）。
3. **三类必测用例模板**：每个核心机制必须包含 ① **正常主路径（Happy Path）**、② **极值与异常边界（0 / 负数 / 溢出 / 空集合 / 并发重入 / 断线重连）**、③ **确定性回放（同种子两次运行逐帧哈希一致）**。
4. **TDD 红绿闭环（承接 `CONSTRAINTS.md`）**：新增逻辑与 Bug 修复必须先提交能复现失败的 L1/L2 测试并观测到 **RED**，再做最小实现转 **GREEN**，最后重构。
5. **严禁篡改门禁或跳过断言**：禁止写 `expect(true).toBe(true)`、`test.skip` 掩盖失败，或降低门禁阈值蒙混过关；变异测试与盲审专门核查此类作弊。

### 3.4 AI 时代七大测试判定方法（Test Oracles & Verdict Methods）

传统软件只有“相等断言”，而游戏包含随机性、视觉美感、手感与经济曲线。GameStudio 确立 **7 种互补测试判定方法**：

| 序号 | 判定方法（Oracle） | 适用对象 | 判定公式 / 通过门槛 |
| :---: | :--- | :--- | :--- |
| **1** | **确定性状态断言（Deterministic Oracle）** | 技能结算、状态机、存档序列化、UI 状态栈 | 精确匹配预期状态、事件序列、0 `console.error`/Unity Console Error |
| **2** | **代数与守恒不变量（Invariant / PBT Oracle）** | 背包交易、货币流转、GAS 属性叠加、随机洗牌 | 数千次随机操作后严格满足守恒律（如 `totalGoldIn - totalGoldOut == currentStock`、无 `NaN`/越界） |
| **3** | **统计分布置信区间（Statistical Monte Carlo Oracle）** | 战斗平衡、肉鸽构筑、抽卡保底、经济通胀 | N ≥ 500–10,000 局固定种子仿真：目标胜率、死局率 `< 1%`、Gacha 综合概率与期望在理论值 `±3σ` 内、后期货币增速可控 |
| **4** | **确定性回放哈希（Replay Determinism Oracle）** | 战斗回放、帧同步/状态同步、程序化关卡 | 相同输入日志 + 相同种子在不同机器/两次运行下，终局状态 SHA-256 100% 相同 |
| **5** | **像素与视觉基线判定（Visual / Filmstrip Oracle）** | Unity 场景渲染、UI 多视口适配、VFX 6 宫格胶片 | 图像非纯黑/纯白、核心主体占画面合理比例、无边界硬裁切、过曝纯白像素占比 `< 阈值`、回归帧与基线图 SSIM / 像素差在容差内 |
| **6** | **变异分与架构适应度（Meta-Quality Oracle）** | AI 编写的单元测试质量、模块解耦健康度 | `NetArchTest` 0 违规；核心战斗/经济模块变异分（Mutation Score）≥ 75%（里程碑门槛） |
| **7** | **独立上下文盲审 + 防篡改回执（Blind Rubric + Receipt Oracle）** | 可玩性体验、心流节奏、美术一致性、VFX 观感 | **作者绝不自评**：新上下文 QA 仅凭 GDD + 固定 100 分 Rubric + 带 Git SHA & 构建哈希的 `Session Receipt` JSON 独立打分，Hard Fail 一票否决 |

---

## 四、Capability Pack v2「五位一体」完整形态架构（CLI + CUI + UI + Prompt + Tool）

> 本章直接回应制作人诉求 #4（`msg-f7d1ae3b-2`）：能力包绝不能只是孤零零的一篇 Markdown，必须具备完整的 **CLI 命令行形态、CUI 对话交互形态、UI 图形工作台形态、结构化提示词体系、可实际调用的工具层**。

### 4.1 声明式能力包清单规范（`capability.manifest.json` + `SKILL.md`）

在完全向后兼容现有 `SkillSchema`（`packages/protocol/src/entities.ts`）与 `.agents/skills/<slug>/SKILL.md` 的前提下，Capability Pack v2 采用 **「单一声明式清单驱动五种形态」** 的目录结构：

```text
.agents/skills/<pack-slug>/
├── capability.manifest.json   # 单一事实源：驱动 CLI 注册、CUI 卡片、UI 表单/预览器、路由与工具体检
├── SKILL.md                   # L0 Frontmatter 索引 + L1 精简执行契约（<= 120 行，直接注入 Worker）
├── references/                # L2 深度专业参考手册（按需读取：画风词典、Unity URP 配方、品类锚点、Anti-Patterns）
├── tools/                     # 可实际调用的本地确定性脚本/桥接适配器（Node ESM / Python / C# Editor 模板）
└── ui/                        # 可选：符合 MCP Apps (SEP-1865) 沙箱契约的轻量领域预览器模板
```

对应 `@gamestudio/protocol` 的 `SkillSchema` 增量扩展字段（全部设为可选，100% 兼容 P0 现有数据）：

```ts
// 规划中的增量 Schema 字段（本工单仅规划，不改业务代码）
engineRole: z.enum(["unity_primary", "web_prototype", "dual_engine", "proto_to_unity"]),
ownerRole: z.enum(["engineer", "art_vfx", "designer", "researcher", "gameplay", "qa"]),
cliSpec: {
  namespace: string,           // 如 "vfx" / "design" / "art" / "unity" / "test"
  actions: Array<{
    id: string,                // 如 "build-shuriken", "slice-sheet", "sim-economy", "doctor"
    command: string,           // 统一经 gs-cap run <slug>:<action> 调用
    paramsSchema: JsonSchema,  // 同时自动生成 CLI 参数校验、CUI 向导卡片、UI 快速执行表单
    outputs: Array<{ kind: "json" | "file" | "image" | "glb" | "html" | "audio", pathHint: string }>,
    requiresApproval?: "cost_estimate" | "visual_gate" | "destructive" | null,
  }>
},
cuiSpec: {
  slashCommand: string,        // 如 "/vfx", "/slice", "/sim-economy", "/unity", "/test-design"
  intakeCard?: { title: string, maxQuestions: number, fields: FormFieldSpec[] },
  approvalCards?: Array<"cost_estimate" | "key_pose" | "vfx_filmstrip" | "direction_decision">,
},
uiSpec: {
  workshopPanel: "runner_and_doctor" | "preset_gallery" | "matrix_editor",
  inspectorViewer?: "vfx_filmstrip" | "economy_charts" | "narrative_graph" | "glb_turntable" | "sprite_slicer" | "unity_console" | "decision_room",
  mcpAppEntry?: string,        // 可选：遵循 MCP Apps SEP-1865 的沙箱 HTML 预览入口
},
promptLayers: {
  l0Summary: string,           // 路由器极简摘要（<= 40 字）
  l1ContractPath: "SKILL.md",  // 每次命中时注入的精简执行契约
  l2References: string[],      // 按需读取的深度子手册路径清单
}
```

### 4.2 CLI 形态：统一 `gs-cap` 命令行协议（人机共用、确定性优先）

所有能力包的实操工具统一收敛于 **`gs-cap`**（可在终端直接运行，也可由 ACP Worker 通过 Shell 调用，避免把上百个工具定义直接塞进 LLM 上下文）：

```bash
# 1. 发现与检索能力包（支持按角色、引擎过滤）
gs-cap list --role art_vfx --engine unity --json
gs-cap info gs-vfx-unity-authoring --json

# 2. 一键环境与外部工具体检（替代手工排错，零副作用）
gs-cap doctor                                  # 全仓环境与全部能力包就绪报告
gs-cap doctor gs-vfx-unity-authoring --json    # 检查 unity CLI / Unity 版本 / Material Maker / FFmpeg 及降级方案

# 3. 执行能力包具体实操动作（统一 --json + 标准退出码 + 单行摘要）
gs-cap run gs-art-image-slicing-and-2d-pipeline:slice-sheet --input art/ui_sheet.png --mode auto-island --out assets/ui/ --json
gs-cap run gs-vfx-unity-authoring:build-shuriken --recipe vfx/fire_slash.json --project ./UnityClient --capture-filmstrip --json
gs-cap run gs-design-systems-and-monetization:sim-gacha --config config/gacha.json --runs 50000 --seed 42 --json
gs-cap run gs-eng-test-and-verification:run-tier --tier L1,L2 --engine unity --project ./UnityClient --json

# 4. 校验产出与打开预览产物
gs-cap validate gs-design-full-gdd-and-spec --target docs/design/GDD.md --json
gs-cap preview artifacts/vfx/fire_slash/filmstrip.png
```

**CLI 确定性铁律**（借鉴 `unity-control-protocol`、`akiojin/unity-cli` 与官方 `unity` CLI）：
- **标准退出码**：`0` = 通过 / 执行成功；`1` = 业务校验或门禁失败（含具体失败项列表）；`2` = 参数错误或必选依赖缺失（附一键安装/降级命令）。
- **双通道输出**：加 `--json` 输出严格 JSON Schema；默认输出 **1 行高密度状态摘要** + 关键产物路径，防止数千行构建日志撑爆 Agent 上下文。

### 4.3 CUI 形态：会话流内斜杠命令与四类结构化交互卡片

在不破坏 GameStudio「中间纯净对话区、上方不堆叠冗余 Tab」硬约束（`CONSTRAINTS.md`）的前提下，让每个能力包在主对话流具备**自然语言 + 斜杠命令 + 轻量交互卡片**的 CUI 体验：

1. **双触发路由**：制作人既可以用自然语言（如“给 Unity 做一个暗黑风格火焰重击特效，并连拍给我看”），也可以直接键入显式斜杠指令（如 `/vfx`、`/slice`、`/sim-economy`、`/unity`、`/research`、`/flow`、`/test-design`）直接唤起对应能力包。
2. **四类标准对话交互卡片（复用现有会话流卡片体系，不新增顶栏）**：
   - **① 参数快选向导卡（Parameter Intake Card）**：例如 `/vfx` 弹出紧凑表单（目标引擎 `Unity URP / Web`、画风、时长、主色、挂载方式），避免多轮文字来回追问；
   - **② 设计锁定卡（Spec Lock Card）**：策划/调研阶段最多抛出 3 个关键抉择，制作人点击即自动写入 `[locked]` 并继续推进；
   - **③ 消费前估价审批卡（Cost-Estimate Gate Card）**：任何 Tier 3 付费 API（如视频 Flipbook、云端 3D 网格、付费生图/配音）执行前强制弹出预估单价、张数、总价与 `dailyBudgetUsd` 余额，未批准绝不扣费；
   - **④ 视觉/结果拍板卡（Visual Gate Card）**：直接内嵌关键产物缩略图（角色 Key-Pose 主图、单图切图 BBox 预览、VFX 6 宫格胶片、方向评估评分卡），支持「通过 / 指出问题局部重做 / 切换 Tier 升级」。

### 4.4 UI 形态：严守 Codex 三栏硬约束的专业工作台视图

严格遵守 `docs/_ledger/CONSTRAINTS.md`（左导航树固定 `252px`、中间画布区纯净无顶栏堆叠、右侧停靠检查栏 `340..680px` 并排压缩不遮挡、左下角仅保留头像触发器 + 订阅额度范围指示器、全站复用 `--gs-*` 变量与 6 套调色板）：

1. **能力包工坊升级（`ProjectCapabilitiesView.tsx`）**：
   - 新增双维度筛选：**按引擎定位**（`Unity 主力 / Web 原型 / 双引擎通用 / 交接桥梁`）× **按角色**（`程序 / 美术与特效 / 策划 / 产品调研 / 玩法设计 / QA`）；
   - 详情区新增 **3 个紧凑分区**（零外部弹层遮挡）：① **环境与工具体检（Doctor）**（实时显示各绑定工具就绪/降级状态与复制安装命令）；② **CLI 动作快速运行台（Quick Runner）**（由 `cliSpec.actions.paramsSchema` 自动渲染表单，一键调用后端 `POST /api/capabilities/:slug/run` 并在停靠栏看结果）；③ **提示词层次浏览（L1 契约 / L2 参考手册）**。
2. **右侧停靠检查栏 7 大领域预览器（`ExecutionInspectorDrawer.tsx`）**：
   - 在现有右侧停靠栏「预览 / 报告」区域按产物类型动态渲染（可兼容 **MCP Apps SEP-1865** 沙箱 iframe 契约，继承 `--gs-*` 主题令牌与 CSP 沙箱头）：
     1. **`vfx_filmstrip`**：VFX 6 宫格连拍胶片对比（暗底/亮底/实战底切换 + 帧率滑块 + 过曝热力图）；
     2. **`sprite_slicer`**：单图切图可视化检查器（叠加显示每个切片的 BBox 绿框、9-Slice 虚线边界、脚底 Pivot 红点与逐帧循环动画播放器，支持微调裁切坐标写回）；
     3. **`glb_turntable`**：轻量化 3D GLB/FBX 轨道预览器（展示顶点数/三角面数/骨骼树/纹理尺寸/LOD 预算红绿灯）；
     4. **`economy_charts`**：数值/商业化/心流仿真仪表盘（胜率分布、Faucet/Sink 存量曲线、抽卡抽数累计概率曲线、心流挑战×技能通道图）；
     5. **`narrative_graph`**：Ink / Yarn 对话分支拓扑图（高亮死路节点与未覆盖分支）；
     6. **`decision_room`**：产品调研证据账本与 5 维方向评估矩阵交互页；
     7. **`unity_console`**：Unity 编译/UTF 测试结果树、Console 报错定位与 PlayMode 录屏回放。

### 4.5 结构化提示词三层渐进体系与 4 Meta-Tools 演进

- **L0 索引层（路由注入，~40 字/包）**：仅包含 `slug`、`ownerRole`、`engineRole`、`taskTypes`、触发关键词与 CLI 命令名，由 `skill-router-v2` 按 `项目引擎 × 角色 × 任务类型` 精准精选 **Top 2–4** 个能力包，绝不把 21 个包全塞进上下文。
- **L1 契约层（物化注入 `.gamestudio/skills/<slug>/SKILL.md`，≤ 120 行）**：聚焦角色原则、决策树、必须调用的 `gs-cap run ...` 工具命令、强制门禁检查点与降级规则。
- **L2 深度参考层（按需 `read`，`references/*.md`）**：存放大体积领域知识（7 大美术画风词典、9 大品类锚点、Unity URP/VFX 节点配方、F2P 商业化公式库、Anti-Patterns 反例库），仅当 Worker 处理对应子领域时按需读取，最大化保护 Prompt Prefix Cache。
- **平台化能力网关（Phase 3）**：随着能力包向 40–60+ 演进，借鉴 `nexu-io/opengame` 在 `packages/studio-mcp` 中统一暴露 4 个 MCP Meta-Tools（`cap_discover` / `cap_run` / `cap_job` / `cap_preview`），彻底消除静态上下文膨胀。

---

## 五、按五大核心角色构建的专属能力包体系（21 个能力包全景规划）

> 本章将制作人两轮诉求完整落地为 **5 大角色 + 独立盲审 QA 收口 = 21 个实操能力包**，明确每个能力包的 **引擎定位、与现有 P0/旧包的演进关系、核心方法论、可实际调用的工具（CLI/MCP/脚本）、结构化提示词层次、CUI/UI 配套形态，以及开箱即用与外部依赖边界**。

### 5.0 角色 × 能力包全景总览表

| 所属角色 | 序号 | 能力包 Slug | 引擎定位 | 演进关系 | 绑定核心实操工具（非空壳） | CUI 斜杠 / UI 预览器 | 开箱等级 |
| :--- | :---: | :--- | :---: | :---: | :--- | :--- | :---: |
| **一、程序角色**（6 包） | 1 | `gs-eng-game-superpowers` | 双引擎通用 | 升级替代 `gameplay-code-impl` | `gs-cap run eng:check-arch` + 架构边界校验（`NetArchTest`/TS refs） | `/eng-plan` / 任务报告 | **L0 开箱** |
| | 2 | `gs-eng-test-and-verification` | 双引擎通用 | **全新** | `dotnet test` + UTF `-batchmode -runTests` + `Vitest` + `fast-check`/`FsCheck` + `Stryker` | `/test-design` / `unity_console` | **L0–L1** |
| | 3 | `gs-unity-editor-bridge` | **Unity 主力** | 升级替代 `unity-compile-verify` | 官方 `unity` CLI + `akiojin/unity-cli` + `CoplayDev`/`IvanMurzak`（可选） | `/unity` / `unity_console` | **L1 本机已装** |
| | 4 | `gs-unity-gameplay-arch` | **Unity 主力** | **全新** | C# Asmdef 脚手架 CLI + `Luban` C# 绑定 + GAS C# 模板 + `CrashKonijn/GOAP` + C# LSP | `/unity-arch` / `unity_console` | **L1 本机已装** |
| | 5 | `gs-web-rapid-prototype` | **Web 原型** | 重组整合 P0 Web 包 | Vite + Three.js/Phaser/Pixi/Kaplay 脚手架 + `check-anti-slop` + `plinkfx` + `window.__gsGame` | `/proto-web` / 沙箱预览 | **L0 开箱** |
| | 6 | `gs-proto-to-unity-handoff` | **Web → Unity** | **全新桥梁** | 3C/Luban/Ink/GLB+WAV 资产映射与差异校验导出 CLI | `/handoff-unity` / 差异报告 | **L0 开箱** |
| **二、美术与特效角色**（6 包） | 7 | `gs-art-style-prompt-bible` | 双引擎通用 | **全新** | 7 大画风 Style DNA JSON 词典 + 跨模型/URP 参数提示词编译与一致性校验 CLI | `/style-bible` / 风格样板卡 | **L0 开箱** |
| | 8 | `gs-art-image-slicing-and-2d-pipeline` | **Unity + Web** | **全新重点**（整合旧 UI 切图） | 连通域/网格/BBox/9-Slice 自动切图 CLI + `rembg` + `free-tex-packer-core` + `sprite-dicing` + `Unity sprite-editor` + `agent-sprite-forge` | `/slice` / `sprite_slicer` | **L0–L2** |
| | 9 | `gs-vfx-unity-authoring` | **Unity 主力** | **全新重点** | Shuriken 24 模块 JSON→Prefab C# 构建器 + `Unity-AI-ParticleSystem`/`CoplayDev vfx` + `vfxagent`（6000.6+）+ `effekseer-vfx-skill` + 6 宫格胶片采集 CLI | `/vfx` / `vfx_filmstrip` | **L1–L2** |
| | 10 | `gs-vfx-shader-and-textures` | 双引擎通用 | **全新重点** | Node/Python 噪声·溶解·FlowMap 生成器 + `Material Maker` CLI + `kekenik-vfx` + `rng-vfx` + `slangc` 校验 + Unity Shader Graph 自定义 HLSL | `/shader` / `vfx_filmstrip` | **L0–L2** |
| | 11 | `gs-asset-3d-blender-and-gltf` | **Unity + Web** | **全新** | **Blender 5.2 无头 Python CLI** + `ashfox` + `glTF-Transform`/`gltfpack` + Unity `glTFast` + 可选 `TRELLIS-Studio`/云端 3D API | `/asset-3d` / `glb_turntable` | **L1 本机已装** |
| | 12 | `gs-asset-rigging-animation-audio` | **Unity + Web** | **全新** | Blender Rigify CLI + Unity Humanoid/Animator 编排 + 可选 `UniRig`；`plinkfx`（303 CC0 SFX）+ **FFmpeg 9.1** 响度归一 + `Kokoro-82M` TTS | `/rig-audio` / `glb_turntable` | **L1–L2** |
| **三、策划角色**（4 包） | 13 | `gs-design-full-gdd-and-spec` | 双引擎通用 | 升级 `gs-game-brief-and-gdd` | 简报+完整系统详案模板 + `check-gdd-and-sim` + 文档-代码常量对齐校验 CLI | `/gdd` / Wiki 大纲 | **L0 开箱** |
| | 14 | `gs-design-systems-and-monetization` | 双引擎通用 | **全新商业化深化** | **内置无头经济水龙头/回收槽 + 抽卡保底蒙特卡洛 + 战令/IAP 回本仿真 CLI** + `excel-mcp-server`（479 公式/Goal Seek） | `/monetize` / `economy_charts` | **L0–L2** |
| | 15 | `gs-design-config-luban` | **Unity + Web** | 升级替代 `game-config-balance` | **Luban + `Luban.Agent` CLI**（强类型导出 C#/TS/JSON + 外键/范围校验）+ 数值 Diff 报告 | `/config` / 数值对比表 | **L1–L2** |
| | 16 | `gs-design-narrative-dialogue` | 双引擎通用 | **全新** | **`inklecate`（Ink）+ Yarn Spinner 编译器** + 分支死路/不可达节点检测 + 本地化 CSV 导出 CLI | `/narrative` / `narrative_graph` | **L0–L2** |
| **四、产品调研角色**（2 包） | 17 | `gs-research-market-and-competitor` | 双引擎通用 | 升级 `gs-product-research-and-ref-contract` | `ego-browser`/网页采集 + 竞品拆解模板 + 参考图转 `DESIGN.md` + 四轴去换皮复刻 + 证据账本校验 | `/research` / `decision_room` | **L0 开箱** |
| | 18 | `gs-research-direction-evaluation` | 双引擎通用 | **全新** | 5 维方向加权评估器 + RICE/Kill-Criteria 模型 + **单文件交互 HTML 决策室生成 CLI** | `/eval-dir` / `decision_room` | **L0 开箱** |
| **五、玩法设计角色**（2 包） | 19 | `gs-gameplay-mechanics-and-flow` | 双引擎通用 | 深化升级 `gs-gameplay-systems-and-balance` | MDA/9 品类锚点/3C 手感表 + **心流（Flow）通道与 DDA 曲线仿真 CLI** + 千局无头战斗模拟 | `/flow` / `economy_charts` | **L0 开箱** |
| | 20 | `gs-gameplay-level-whitebox` | **Unity + Web** | **全新** | **LDtk/Tiled JSON 生成与 BFS/A* 可达性校验 CLI** + **Unity ProBuilder 白盒编排与 NavMesh 连通校验** | `/level` / 关卡热力预览 | **L0–L1** |
| **独立盲审 QA**（1 包） | 21 | `gs-qa-blind-review-and-playtest` | 双引擎通用 | 升级合并 QA 包 | **作者不自评盲审协议** + Web Playwright `window.__gsGame` + Unity PlayMode/录屏/VFX 胶片 + **防篡改 `Session Receipt` CLI** | `/qa-blind` / `unity_console` | **L0–L1** |

> 注：旧内置的 6 个低质存根包在实施时按幂等兼容策略平滑升级或标注 `deprecated` 并由上表对应能力包替代，绝不破坏已有项目历史记录。

---

### 5.1 角色一：程序角色专属能力包详规（借鉴 Superpowers 精华，深度适配游戏研发）

1. **`gs-eng-game-superpowers`（游戏研发版系统化工程方法论 · 双引擎通用）**
   - **为何不生搬硬套通用 Superpowers**：通用软件工程偏 CRUD API，忽略了游戏特有的 **固定步长帧循环、跨帧状态机、Unity Domain Reload/GC Alloc 零分配约束、资产引用完整性与引擎编辑器独占锁**。本包提炼 `Superpowers` + `ub-mode` + `ECC` 的核心纪律（需求边界收口 → 可测试性架构前置 → 红绿 TDD → 证据先于断言 → Fresh-Context 自审），重写为游戏研发专属 6 步闭环：
     1. *Spec & Invariant Lock*（提取 `[locked]` 玩法不变量与性能预算，如 Unity Update 0 GC Alloc）；
     2. *Pure Core / Engine Shell Split*（强制先定义纯逻辑模块与引擎薄壳接口边界）；
     3. *Verification Plan First*（编码前先落盘 L0–L3 验证矩阵）；
     4. *Red → Green → Refactor TDD*（先写失败的纯逻辑单测/属性测试再写实现）；
     5. *Engine Integration & Smoke*（挂载至 Unity 场景或 Web 沙箱跑通实机冒烟）；
     6. *Evidence Audit*（运行门禁并附上退出码、Diff 影响面与零报错证据方可交单）。
   - **实操工具**：`gs-cap run gs-eng-game-superpowers:check-arch`（检查 Unity `Game.Core.asmdef` 零 `UnityEngine` 引用 / Web `src/core` 零 DOM 引用 + 圈复杂度与热点函数 GC 扫描）。
   - **CUI / UI / 提示词**：`/eng-plan` 输出架构边界与验证计划确认卡；L2 参考含《Unity 6 零 GC 编码清单》《状态机与事件总线反模式》。

2. **`gs-eng-test-and-verification`（AI 时代分级测试与判定体系 · 双引擎通用）**
   - **核心能力**：完整落实第三章 L0–L4 五级测试金字塔与 7 大判定 Oracle；自动根据游戏模块类型生成对应的测试骨架（战斗公式→`FsCheck`/`fast-check` 属性测试；经济系统→蒙特卡洛统计测试；UI/场景→UTF PlayMode 或 Playwright E2E）。
   - **实操工具**：`gs-cap run gs-eng-test-and-verification:run-tier --tier L0,L1,L2,L3`（统一封装 `dotnet test`、Unity `-batchmode -nographics -runTests` NUnit XML 解析、`Vitest`、`Playwright`，可选里程碑调用 `Stryker.NET`/`StrykerJS`）；`generate-receipt` 生成防篡改 `Session Receipt` JSON。
   - **CUI / UI / 提示词**：`/test-design` 生成验证矩阵；停靠栏 `unity_console` 展示各级别测试树、失败种子复现命令与变异分。

3. **`gs-unity-editor-bridge`（Unity 编辑器主控与自动化桥接 · Unity 主力）**
   - **核心能力**：替代旧 `unity-compile-verify` 占位包，打通 Unity 6 真实控制闭环：打开/连接工程、资源刷新、增量编译检查、Console 游标错误拉取（防漏老报错/新报错混淆）、场景层级查询与修改、Prefab 实例化/保存、UPM 包安装、Asset 依赖追踪与安全模式（Safe Mode）恢复。
   - **实操工具**：主控层封装 **官方 `unity` CLI（本机已装）** + **`akiojin/unity-cli`（MIT，实测兼容 macOS `6000.3`）**；按需适配 **`CoplayDev/unity-mcp` / `IvanMurzak/Unity-MCP` / `Unity-Open-MCP`**；强制与 GameStudio `unity-editor` 串行锁联动。
   - **CUI / UI / 提示词**：`/unity doctor|compile|scene|play|build`；停靠栏实时展示 Unity 版本、连接状态、Console 过滤视图与截图快照。

4. **`gs-unity-gameplay-arch`（Unity 6 商业级 C# 架构与系统工程 · Unity 主力）**
   - **核心能力**：Assembly Definition 分层规范、ScriptableObject + Luban 数据驱动绑定、Unity 6 URP Render Graph、New Input System、Clean-Room GAS C# 四元组实现、多线程敌方 AI（`CrashKonijn/GOAP` / 行为树）、对象池与 Addressables 资源生命周期管理。
   - **实操工具**：`gs-cap run gs-unity-gameplay-arch:scaffold-asmdef`（一键生成符合 Pure Core/Engine Shell 隔离的 `.asmdef` + `NetArchTest` 守卫测试）；可选接入 `csharp-lsp-mcp` 做实时 C# 符号诊断与引用追踪；可按需引导用户在 Unity 项目安装官方 `Unity-Technologies/skills`。

5. **`gs-web-rapid-prototype`（Web 极速可玩原型工作台 · Web 原型）**
   - **核心能力**：将 P0 阶段验证有效的 Web UI 反廉价感与资产起步规范收口为专精「**1–3 天可玩原型验证**」的利器：按原型形态智能选型（3D 选 Three.js、重度 2D 选 Phaser 3/PixiJS 8、极速街机玩法验证选 Kaplay），强制内置 `window.__gsGame` 观测钩子、`plinkfx` 即时音效、无 CDN 自包含运行与 Anti-AI-Slop 校验。
   - **实操工具**：`scaffold-proto`（一键生成带 `src/core` 隔离与 `window.__gsGame` 的原型工程）、`check-anti-slop.mjs`、`check-asset-manifest.mjs`、`npx plinkfx`。

6. **`gs-proto-to-unity-handoff`（Web 原型 → Unity 主力工程无损交接桥梁 · 交接桥梁）**
   - **核心能力**：解决“Web 原型做完只能扔掉重写”的行业痛点！规范并自动化导出 5 类跨引擎共享产出：① 3C 与手感参数表 `feel-config.json`（含像素↔Unity 单位换算公式）；② Luban/JSON 数值配置 Schema；③ `.ink`/`.yarn` 叙事剧本；④ GLB（配 Unity `glTFast` 导入设置）+ 切片 PNG + 48kHz WAV/OGG 音频；⑤ `docs/tech/HANDOFF_CONTRACT.md` 差异映射与移植验收清单。
   - **实操工具**：`gs-cap run gs-proto-to-unity-handoff:export-bundle --from <webDir> --to <unityDir> --json`（校验资产规范、生成 Unity 侧导入清单与对应 C# Config/Feel DTO 存根）。

---

### 5.2 角色二：美术设计与特效角色专属能力包详规（含风格提示词、单图切图与 VFX 实操）

7. **`gs-art-style-prompt-bible`（多画风风格提示词体系与视觉定调 · 双引擎通用）** *(回应 `msg-44cc1111-3` 美术诉求 1)*
   - **核心能力**：拒绝每次生图/做 UI/写 Shader 都临场瞎编提示词导致“画风大杂烩”。建立结构化 **Style DNA 风格词典与提示词编译器**，首发内置 **7 大主流游戏画风体系**：
     1. **像素风（Pixel Art / HD-2D）**：固定像素密度 PPU、限制色盘（16/32/64 色）、无抗锯齿硬边缘、抖动（Dithering）规则；
     2. **日系二次元 / 赛璐璐（Anime / Cel-Shaded）**：2–3 阶赛璐璐明暗带、边缘光（Rim Light）、低饱和暗部冷暖偏移、描边粗细规范；
     3. **风格化手绘（Stylized Hand-Painted，如魔兽/英雄联盟/黑帝斯向）**：概括体块、明度梯度、手绘笔触、强剪影可读性；
     4. **低多边形（Low-Poly / Flat-Shaded）**：硬面法线、顶点色/渐变贴图、几何剪影与大气雾效；
     5. **暗黑奇幻（Dark Fantasy / Souls-like）**：低明度高对比、局部暖色视觉锚点、做旧金属/石材粗糙度变化；
     6. **写实 PBR（Photorealistic PBR）**：物理正确 Albedo 范围（30–240 sRGB）、金属度/粗糙度分离、自然微表面细节；
     7. **科幻赛博 / 极简几何（Sci-Fi / Clean Vector）**：硬表面倒角、克制发光强调色（严防 AI 廉价紫蓝泛滥）、HUD 功能性排版。
   - **实操工具**：`gs-cap run gs-art-style-prompt-bible:compile-prompt --style <dna.json> --subject "..." --target <midjourney|flux|comfyui|video|unity-urp>`——从单一项目 `docs/art/STYLE_DNA.json`（含锁定色板、视角、材质、正向/负向词库）**确定性编译**出面向不同生成模型的提示词，并同步输出 **Unity URP 后处理/光照参数建议表**（Bloom 阈值、Tonemapping、色温、阴影色）确保 2D/3D/UI/VFX 风格统一！
   - **CUI / UI**：`/style-bible` 交互式选画风并生成可预览色板与风格对比样板卡（`style-sample.html`）。

8. **`gs-art-image-slicing-and-2d-pipeline`（单图切图与 2D 美术资源全流程处理 · Unity + Web）** *(回应 `msg-44cc1111-3` 美术诉求 2)*
   - **核心能力**：把美术高频且最枯燥的「单图切图、UI 拆件、去背净化、九宫格、精灵表打包与 Unity 元数据配置」彻底工具化：
     1. **单图多模式切图**：① **Alpha 连通域自动切图**（把一张含多个图标/道具/UI 元素的拼合图按透明岛屿自动裁切、去多余空白并按尺寸排序命名）；② **规则网格切分**（`rows × cols` + 边缘防渗色内缩 `trim_pct`）；③ **BBox 框选精裁**（直接承接 UI 原型或人工/Agent 标注的 `bbox.json` 批量裁切命名组件）；④ **智能 9-Slice 边框自动探测**（扫描像素行/列方差定位可拉伸中心区，输出 `[left, bottom, right, top]` 数值）；⑤ **复杂粘连图语义分割**（可选调用本地 `SAM2`）。
     2. **去背景与边缘净化**：接入 `rembg` 软抠图 + 边缘 Alpha 溢色清除（Decontaminate），杜绝暗底白边。
     3. **图集打包与引擎一键导入**：`free-tex-packer-core` / `sprite-dicing` 打包图集；Unity 端通过 `ISpriteEditorDataProvider`（参考官方 `sprite-editor` 机制）直接将 Rects、9-Slice Borders 与脚底 Pivot 写入 Unity Texture 导入配置！
     4. **2D 角色动画防滑步链**：整合 `agent-sprite-forge` 两段式审批（先拍板 1 张 Key-Pose 主图 → 再动作视频/帧生成 → 抠图对齐 → 步幅防滑步校验）。
   - **实操工具**：
     - `gs-cap run gs-art-image-slicing-and-2d-pipeline:slice --input <img.png> --mode <island|grid|bbox|9slice> --pad 2 --out <dir> --json`（纯 Node/Python 零 GPU 开箱即用！）
     - `gs-cap run ...:pack-atlas --input <dir> --target <unity|phaser|pixi> --json`（基于 `free-tex-packer-core`）
     - `gs-cap run ...:apply-unity-meta --texture Assets/UI/sheet.png --slices slices.json`（经 Unity CLI 写入 `ISpriteEditorDataProvider`）
   - **CUI / UI**：`/slice` 上传单图自动切图并在右侧停靠栏 **`sprite_slicer` 预览器** 中叠加展示每个切片的绿框编号、9-Slice 虚线与 Pivot 红点，支持确认/微调后一键写回 Unity 工程。

9. **`gs-vfx-unity-authoring`（Unity 特效实操编排与盲审闭环 · Unity 主力）** *(回应 `msg-f7d1ae3b-2` VFX 核心痛点)*
   - **核心能力**：按特效复杂度与当前 Unity 版本提供 **三条确定性实操路径**，彻底告别纯提示词碰运气：
     - **路径 A（全版本主力首选 · Shuriken 粒子系统）**：Agent 不直接裸写晦涩 C#，而是编写结构化 **VFX Recipe JSON**（定义多层子特效：Core 爆发核心 + Sparks 飞溅 + Trail 拖尾 + Ground Decal 地面印记 + Screen Cue 顿帧/微震），由内置 **Unity C# Editor Prefab Builder** 或 **`IvanMurzak/Unity-AI-ParticleSystem` / `CoplayDev/unity-mcp vfx`** 确定性生成可复用的 `.prefab`！
     - **路径 B（GPU 大规模粒子 · Unity VFX Graph）**：集成 `keijiro/VfxGraphAssets`（Unlicense）标准 Subgraph 积木；针对 Unity `6000.6+` 接入 **`LucaBiada/vfxagent`**（MIT，`op-script` 直驱 VFX Graph 模型 + 失败原子回滚）；针对当前 `6000.3` 结合 `Unity-Open-MCP vfx` 域与模板化 Exposed Properties 驱动。
     - **路径 C（连续形变/风格化大招 · Effekseer / 视频 Flipbook / AetherFX）**：接入 **`effekseer-vfx-skill`** 的 `vfx video-flipbook` + `vfx video-grade` + `vfx unity-export` 流程（消费前估价审批后用视频模型生成连续形变序列帧，打包进 Unity 6 URP 粒子主体并叠加 Shuriken 火花/地面贴花），或从 **`AetherFX`**（MIT）导出确定性 Flipbook。
   - **视觉自检与独立盲审闭环**：内置 `capture-filmstrip` 命令行工具，在 Unity 专用暗/亮/实战三底色预览场景中按 `t = 0%, 15%, 35%, 60%, 85%, 100%` 连拍 6 宫格胶片 + 像素过曝/边界裁切检测，在右侧停靠栏 **`vfx_filmstrip`** 预览并移交独立上下文盲审！
   - **CUI / UI**：`/vfx` 弹出参数快选卡（效果类型/画风/主色/时长/渲染管线），产出胶片拍板卡与 `.prefab` 一键入库。

10. **`gs-vfx-shader-and-textures`（特效贴图、序列帧与跨引擎 Shader 工具链 · 双引擎通用）**
    - **核心能力**：补齐 VFX 最常缺的底层资产——程序化噪声/溶解遮罩/扭曲 FlowMap/渐变 Ramp/径向光晕贴图，以及 Unity URP HLSL / Shader Graph 自定义节点 / Three.js GLSL·TSL 着色器。
    - **实操工具**：
      - 内置零依赖 **VFX 贴图生成器 CLI**（生成无缝 Perlin/Voronoi/FBM 噪声、径向柔和光斑、溶解渐变、色相 Ramp LUT、网格序列帧拼合）；
      - 可选对接 **`Material Maker` CLI**（MIT，`brew install material-maker` 导出无缝 PBR/VFX 贴图）与 **`kekenik-vfx`**（MIT，WebGPU 流体/闪电/Flipbook/VAT）；
      - 集成 **`slangc`**（Apache-2.0）在离线阶段静态校验着色器语法；吸收 **`MRRengi/rng-vfx`**（MIT）6 画风 Shader 配方库与 Unity `shader-graph-create-custom-node` 实践。

11. **`gs-asset-3d-blender-and-gltf`（3D 建模、减面优化与 Unity↔Web GLB 管线 · Unity + Web）**
    - **核心能力**：充分利用本机已安装的 **Blender 5.2.1 LTS** 与 **Node 24**，建立 Tier 0→3 完整 3D 生产链：程序化几何/白盒 → `ashfox` 确定性骨骼/建筑编译 → Blender 无头减面/UV/烘焙 → `glTF-Transform`/`gltfpack` 压缩与面数预算体检 → Unity `glTFast` 无损导入与 Prefab 封装。
    - **实操工具**：`blender-headless`（封装 `blender --background --python` 确定性脚本集：减面、原点脚底归零、轴向修正、LOD0–2 生成、FBX/GLB 导出、四视图预览图渲染）、`ashfox` CLI、`glTF-Transform` CLI、`gltfpack`；可选远端/GPU 节点对接 `TRELLIS-Studio`（MIT）或云端 Meshy/Tripo API（强制消费前估价审批）。
    - **CUI / UI**：`/asset-3d`；停靠栏 **`glb_turntable`** 展示 3D 转台、三角面数/贴图/材质球预算红绿灯。

12. **`gs-asset-rigging-animation-audio`（骨骼绑定、动画状态机与音效语音管线 · Unity + Web）**
    - **核心能力**：
      - **3D 绑定与动画**：Blender Rigify 无头绑定脚本、Unity Humanoid Avatar 自动映射与 `AnimatorController` 状态机脚本化构建（含过渡条件与 BlendTree）、无骨骼程序化弹簧动画降级，以及可选 `UniRig`（MIT）自动蒙皮对接；
      - **音频全链路**：**`plinkfx`（MIT + CC0，303 组代码音效）**实现 Web 原型零文件 3.1kB 即播 + Unity 一键导出 48kHz 单声道 WAV/OGG；**本机 FFmpeg 9.1** 执行 `-14 LUFS` 响度归一、静音首尾裁切、无缝 BGM 循环交叉淡化；可选 **`Kokoro-82M`（Apache-2.0）** 本地生成 NPC 原型对话语音；Unity AudioMixer 分组（Master/BGM/SFX/Voice）脚本化配置。
    - **实操工具**：`gs-cap run gs-asset-rigging-animation-audio:export-sfx|normalize-audio|tts-proto|rig-check`。

---

### 5.3 角色三：策划角色专属能力包详规（完整策划案、系统工程、商业化设计与配表）

13. **`gs-design-full-gdd-and-spec`（完整策划案分层撰写与活文档同步 · 双引擎通用）** *(回应 `msg-44cc1111-3` 策划诉求 1)*
    - **核心能力**：在保留 P0「1 页核心简报 + `[locked]/[target]/[assumption]` 三态标注」优点的基础上，补齐商业项目刚需的 **三层策划文档标准体系**：
      - **L1 立项简报（`docs/design/GDD.md`，≤ 1 页）**：体验支柱、核心循环、胜负闭环、目标受众与硬约束；
      - **L2 完整系统详案（`docs/design/sys-<module>.md`）**：强制包含 **系统目标 → 玩家操作流与状态机（Mermaid）→ 核心数值公式与边界表 → 异常/断线/回滚兜底 → 数据结构/配表字段映射 → UI 信息架构与交互规范 → 埋点事件清单 → 可量化 QA 验收标准**；
      - **L3 活文档同步**：每次代码/配表变更同步更新对应系统数值表，保持 Single Source of Truth。
    - **实操工具**：`check-gdd-and-sim.mjs` 升级版（支持校验 L1 简报 + L2 详案章节完整性、Mermaid 语法、三态标注与代码常量漂移检测）。

14. **`gs-design-systems-and-monetization`（游戏各大系统设计与商业化建模仿真 · 双引擎通用）** *(回应 `msg-44cc1111-3` 策划诉求 2 & 3)*
    - **核心能力**：
      - **六大商业通用系统设计蓝本（L2 深度手册）**：① 成长与养成曲线（线性/指数/边际递减/软上限）；② 装备、词条与构筑系统（词条池权重/互斥标签/洗练保底）；③ 任务、成就与新手引导漏斗（FTUE 前 5 分钟零卡点设计）；④ 经济系统（多货币分层：软货币/硬货币/限定代币，严格建立 Faucet 水龙头与 Sink 回收槽平衡）；⑤ 活动与赛季循环（LiveOps 节奏与回流设计）；⑥ 社交/排行榜/公会防作弊边界。
      - **商业化设计完整方法论（Monetization Craft）**：
        - **变现模式选型矩阵**：买断制（Premium + DLC）/ F2P 纯内购 / 混合变现（Hybrid-Casual：IAP + IAA）/ 订阅与通行证；
        - **IAP 礼包与价格锚点设计**：首充破冰（高感知性价比）、阶梯礼包、触发式限时礼包、价格心理锚点与性价比梯度表；
        - **Battle Pass（战令）数学建模**：免费轨 vs 付费轨价值比（通常 3×–8×）、每日/每周任务经验产出与满级活跃天数校验（防轻度玩家绝望/重度玩家长草）；
        - **Gacha 抽卡与保底体系**：基础概率、软保底斜率、硬保底阈值、大小保底/定轨机制的期望抽数、中位数、P90/P99 方差与**法规公示合规校验**；
        - **IAA 激励视频与插屏设计**：高动机接入点（复活/双倍/刷新/跳过冷却）、单日频控上限与留存损害红线；
        - **核心商业 KPI 联动模型**：留存（D1/D7/D30）× 付费率 × ARPPU → LTV 估算，以及明确 **防 Pay-to-Win 体验崩坏红线**（不剥夺免费玩家核心心流）。
    - **实操工具（核心突破！）**：
      - `gs-cap run gs-design-systems-and-monetization:sim-economy --config economy.json --days 90 --json`（内置零依赖 **Stock-and-Flow 经济仿真器**，输出 90 天货币存量、通胀率、资源缺口预警与图表数据）；
      - `gs-cap run ...:sim-gacha --config gacha.json --runs 50000 --json`（内置 **蒙特卡洛抽卡仿真器**，输出精确期望抽数、P50/P90/P99 分位、综合出率与合规校验）；
      - `gs-cap run ...:sim-battlepass --config bp.json --json`（校验不同活跃档位玩家的满级周期与回本率）；
      - 可选挂载 **`haris-musa/excel-mcp-server`**（479 公式 + Goal Seek 目标反推）。
    - **CUI / UI**：`/monetize` 交互建模；右侧停靠栏 **`economy_charts`** 直接渲染通胀曲线、抽卡分布直方图与战令达成率图。

15. **`gs-design-config-luban`（商业级强类型配表工程 · Unity 主力 + Web 共享）**
    - **核心能力**：替代旧 `game-config-balance` 存根，以 **`focus-creative-games/luban`**（MIT）为核心，打通「策划改表 → Schema/外键/范围强校验 → 同步导出 Unity C# 与 Web TS/JSON 代码 → 输出数值变更 Diff 与影响报告」的零手工出错闭环。
    - **实操工具**：封装 **`Luban` + `Luban.Agent` CLI**（`validate` / `schema` / `list-tables` / `describe` / `--errorFormat json`，本机 `.NET 10` 可运行）与轻量 JSON Schema 降级校验器。

16. **`gs-design-narrative-dialogue`（分支叙事、对话脚本与本地化管线 · 双引擎通用）**
    - **核心能力**：编写可直接在引擎运行的分支剧情、NPC 对话、任务状态流与世界观条目，杜绝“Word 文档写完程序还得重新手抄”的脱节。
    - **实操工具**：封装 **`inkle/ink`（`inklecate` CLI）** 与 **`YarnSpinner`** 编译器 + 自研 **对话图静态分析 CLI**（自动检测死路、孤立节点、未声明变量、重复本地化 Key，并导出标准多语言 CSV 表格与 Mermaid/JSON 拓扑图供停靠栏 **`narrative_graph`** 预览）。

---

### 5.4 角色四：产品调研角色专属能力包详规（竞品拆解与产品方向评估决策）

17. **`gs-research-market-and-competitor`（产品市场调研、竞品拆解与参考转合约 · 双引擎通用）** *(回应 `msg-44cc1111-3` 产品调研诉求 1)*
    - **核心能力**：覆盖商业立项前完整的调研方法论：
      1. **赛道与市场格局扫描**：细分品类头部/腰部/黑马样本对比、核心用户画像、平台分布（Steam / 移动端 / 小游戏 / 主机）与卖点演变；
      2. **竞品四层深度拆解**：核心循环与前 15 分钟体验拆解 → 美术/UI 视觉语言提取 → 商业化架构与留存钩子 → 玩家公开差评/痛点聚类（提炼“竞品没做好但玩家强需求”的切入点）；
      3. **参考转设计合约（`DESIGN.md`）与四轴去换皮洁净室复刻**：保留 P0 已验证的 `DESIGN.md` 合约与 `PROVENANCE.md` 原创差异化蓝图；
      4. **铁律级证据账本**：每条事实必须带来源链接/截图/实测编号，强制标注 `[已实证]` / `[推断]` / `[待验证]`，严禁 AI 编造销量或留存数字。
    - **实操工具**：串联 `ego-browser` / `webfetch` / `websearch` / 本机已装 `rea`（取证分析）+ `gs-cap run gs-research-market-and-competitor:audit-ledger`（核查证据编号闭合率与未证实声明占比）。

18. **`gs-research-direction-evaluation`（产品方向评估与立项裁决体系 · 双引擎通用）** *(回应 `msg-44cc1111-3` 产品调研诉求 2)*
    - **核心能力**：解决“调研了一堆资料，到底该选哪个方向立项”的决策痛点，引入商业游戏立项与精益验证框架：
      1. **五维加权方向评估模型**（支持制作人自定义权重）：① **市场需求与蓝海度（25%）**、② **核心差异化与护城河（25%）**、③ **当前团队与 AI 管线产能匹配度（20%，防立项超出制作规模）**、④ **原型验证速度与试错成本（15%，Web 3 天能否证伪核心乐趣）**、⑤ **商业化天花板与延展性（15%）**；
      2. **风险假设与止损红线（Assumptions & Kill-Criteria）**：为每个候选方向列出 Top 3 “一旦不成立就必须立刻止损”的致命假设；
      3. **最小验证实验队列（MVP Experiment Plan）**：为胜出方向直接生成「7 天 Web 可玩原型验证任务单」，明确通过/转向/放弃的量化门槛。
    - **实操工具**：`gs-cap run gs-research-direction-evaluation:build-decision-room --input eval.json --out docs/design/decision-room.html --json`（确定性计算加权分、敏感性分析，并生成零外链单文件交互 HTML 决策室：证据账本 + 机会象限矩阵 + 风险热力图 + 方向对比雷达图，在停靠栏 **`decision_room`** 直接交互审阅与拍板）。

---

### 5.5 角色五：玩法设计角色专属能力包详规（玩法方法论、玩家心流与关卡白盒）

19. **`gs-gameplay-mechanics-and-flow`（游戏玩法设计方法论与玩家心流工程 · 双引擎通用）** *(回应 `msg-44cc1111-3` 玩法设计诉求)*
    - **核心能力**：将玩法设计与玩家心流从“玄学感觉”升级为可拆解、可量化、可仿真的工程体系：
      1. **MDA 与多层循环建模**：从目标情绪（Aesthetics）反推涌现动态（Dynamics）与最小原子机制（Mechanics），严格设计 **微循环（5–30 秒操作爽感）→ 中循环（3–15 分钟单局构筑/高潮）→ 宏循环（跨局成长/目标牵引）** 三层嵌套；
      2. **9 大品类正宗性锚点 + 风险-收益博弈库**：覆盖塔防、肉鸽、卡牌、消除、冒险、沙盒/生存建造、ARPG、平台跳跃、射击，并显式校验机制间是否有“有意义的抉择（Interesting Decisions）”而非单一最优解；
      3. **玩家心流（Flow）工程化设计**：
         - **Csikszentmihalyi 心流通道建模**：量化刻画各关卡/波次的「玩家预期能力值 $S(t)$」与「环境挑战压力 $C(t)$」，确保 $C(t)/S(t)$ 落入心流区间 `[0.85, 1.25]`，明确识别 **焦虑区（太难劝退）** 与 **无聊区（割草发困）**；
         - **节奏波浪（Pacing Wave）设计**：严禁单调线性递增！采用「紧张高压 → 释放高潮 → 短暂喘息/奖励决策 → 更高阶挑战」的锯齿波浪曲线；
         - **DDA（动态难度调节）与防挫败护栏**：定义隐形弹性参数（如连续失利后小幅补给倾斜、连胜后精英词条升温），同时守住“不让玩家察觉系统操纵”的公平感底线；
         - **3C 与手感量化表**：输入缓冲、土狼时间、顿帧、镜头前瞻/阻尼、受击反馈同步窗口。
    - **实操工具**：
      - `gs-cap run gs-gameplay-mechanics-and-flow:sim-flow --config pacing.json --runs 500 --json`（运行玩家能力成长 × 关卡挑战压力无头仿真，自动标出焦虑断层、无聊长草段与卡关波次，生成心流通道数据供停靠栏 **`economy_charts`** 可视化）；
      - `gs-cap run ...:sim-combat --script scripts/sim-balance.mjs --runs 1000 --seed 42 --json`（千局无头战斗/流派平衡仿真，检测单流派统治率与死局率）。

20. **`gs-gameplay-level-whitebox`（关卡节奏设计、2D 地图与 Unity 3D 白盒工具链 · Unity + Web）**
    - **核心能力**：空间动线与视觉引导（Sightlines / Landmarks / Framing）、高低差与掩体节奏、风险-收益捷径、遭遇战节拍（Encounter Pacing）与多路径校验。
    - **实操工具**：
      - **2D 关卡**：生成/编辑 **LDtk（`.ldtk`）或 Tiled（`.tmj`）** JSON 关卡 + 内置 **BFS/A* 连通性、跳跃可达性、刷怪点合法性、死胡同比例校验 CLI**；
      - **Unity 3D 白盒**：经 `CoplayDev/unity-mcp probuilder` / `Unity-Open-MCP` 命令行搭建房间、走廊、阶梯、掩体白盒并自动调用 Unity NavMesh 烘焙验证通道宽度与路径连通性。

---

### 5.6 独立盲审 QA 收口能力包（跨角色质量守门员）

21. **`gs-qa-blind-review-and-playtest`（作者不自评盲审、双端实机试玩与防篡改回执 · 双引擎通用）**
    - **核心能力**：统一承接 P0 Web 盲审与 Unity 实机冒烟，彻底消除“写码/做特效的 Agent 自己夸自己做得很棒”的结构性盲区：
      - **独立上下文启动**：QA Worker 不继承编码/美术对话历史，仅接收 `GDD.md` + 固定 100 分 Rubric + 真实运行产物；
      - **双端真实试玩**：Web 端通过 Playwright 驱动 `window.__gsGame` 执行完整主流程（开局→操作→得分→胜利/失败→重开）；Unity 端通过 UTF PlayMode + `akiojin/unity-cli` / `AIBridge` 输入序列与 MP4/PNG 录屏核验；VFX 端基于 6 宫格胶片盲审；
      - **分级止损与防篡改回执**：Hard Fail（0 容忍阻断）/ P1（发布前必修）/ P2（Backlog）；强制输出带 Git SHA、测试退出码、截图哈希的 `Session Receipt` JSON。

---

## 六、开箱即用边界、外部依赖分层与运行环境合规规范

为防止“规划很宏大、装环境装到崩溃”，所有 21 个能力包严格按 **L0–L3 四级依赖边界** 设计，确保 **任何能力包在外部重型工具未装时都能明确报告状态或平滑降级**：

| 依赖等级 | 定义 | 包含的工具与能力范围 | 触发/接入策略 |
| :---: | :--- | :--- | :--- |
| **L0 · 零依赖内置开箱** | 仅需仓库 Node.js（已有 v24）与纯本地脚本，**克隆即用、零联网、零费用** | GDD/详案校验、Anti-AI-Slop 校验、Style DNA 提示词编译、连通域/网格/BBox/9-Slice 单图切图、经济/抽卡/战令/心流无头仿真、方向评估 HTML 决策室、2D 关卡可达性校验、`Session Receipt` 生成、Web 原型脚手架与 Playwright 验收 | 全部内建于 GameStudio 仓库 `scripts/capabilities/` 或 `packages/capability-cli/`，100% TDD 覆盖 |
| **L1 · 宿主机已有基座直连** | 利用当前开发机已实测就绪的标准软件，**零额外安装成本** | **Unity 6000.3 + 官方 `unity` CLI**（编译/Console/UTF 无头测试）、**Blender 5.2.1 LTS**（无头 3D 建模/减面/烘焙/Rigify）、**.NET 10**（C# 单测/`NetArchTest`/Luban 运行）、**FFmpeg 9.1**（音频响度归一与录屏抽帧合成胶片） | 由 `gs-cap doctor` 自动探测版本号并启用；若在无 Unity/Blender 的纯 Web 机器运行，自动标记 Unity/Blender 动作为 `unavailable` 并给出清晰指引 |
| **L2 · 一键开源本地安装（MIT/Apache）** | 开源免费、零按次 API 费，按需单命令安装至外置盘工具目录 | `akiojin/unity-cli`、`CoplayDev/unity-mcp`、`IvanMurzak/Unity-MCP` + `Unity-AI-ParticleSystem`、`plinkfx`（npx 即用）、`glTF-Transform`、`free-tex-packer-core`、`ashfox`、`Luban`/`Luban.Agent`、`inklecate`、`YarnSpinner`、`rembg`、`sprite-dicing`、`excel-mcp-server`、`Material Maker`、`slangc`、`effekseer-vfx-skill`、`Kokoro-82M`、`Stryker`、`fast-check`/`FsCheck` | `gs-cap doctor` 输出精确安装命令（缓存与 venv 全部指向 `/Volumes/FData/MacStorage/Temporary/gamestudio` 或外置盘目录）；未装时提供 L0/L1 平滑降级 |
| **L3 · 受限协议 / 重型算力 / 付费云 API** | ① 含非 MIT/Apache 协议（`Unity Companion License`、`GPL-3.0`、`AGPL-3.0`）；② 需 CUDA 独显（`TRELLIS-Studio`/`SAM2`/本地 ComfyUI）；③ 按次计费云 API（Meshy/Tripo/视频 Flipbook/Seedream/ElevenLabs） | 官方 `Unity-Technologies/skills`（用户侧 `npx skills add`）；`spritekiln`/`mcp-for-blender`/`AltTester`（用户自选外部隔离进程，严禁入仓）；云端生图/生视频/3D/配音供应商 | **三道硬门禁**：① 协议隔离不入仓；② 算力不满足自动提示远程节点或云端替代；③ **所有付费 API 强制弹出「消费前估价确认卡」并联动 `dailyBudgetUsd`，未获制作人批准严禁调用** |

**外置盘与隐私安全硬规范（承接 `CONSTRAINTS.md`）**：
- 任何模型权重、Python venv、ComfyUI/Blender 临时渲染、Unity 无头测试 XML 与 VFX 胶片中间产物，一律写入 `/Volumes/FData/GameStudio/artifacts/` 或 `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio`，**严禁写入系统盘 `/tmp`**；
- 严禁在能力包配置、CLI 日志或知识库文档中写入真实 API Key、Token、邮箱或敏感个人绝对路径。

---

## 七、分阶段实施路线图、实施工单拆解与可量化验收标准

本规划直接拆解为 **3 个阶段（M1 → M2 → M3）、10 张可独立派发并按 TDD 落地的实施工单**，优先级严格对齐制作人痛点：**先打通底座协议 + Unity 主控 + 策划/测试工具化 + VFX & 单图切图实操闭环，再补齐全模态资产与专业停靠栏预览器，最后平台化演进**。

### 7.1 分阶段实施路线图

- **阶段 M1（第 1–3 周｜核心突破期）**：落地 Capability Pack v2 协议与 `gs-cap` 统一 CLI 骨架、AI 时代程序工程与五级测试工具链、Unity 编辑器主控桥接、**Unity VFX 首版实操闭环（Shuriken Builder + 6 宫格胶片 + 贴图生成器）**、**单图切图 CLI**，以及策划商业化/心流无头仿真与方向评估决策室。
- **阶段 M2（第 4–6 周｜资产全链路与 UI/CUI 完整形态期）**：补齐 Blender 5.2 无头 3D + `glTF-Transform` + `glTFast` 管线、`plinkfx` + FFmpeg 音频链、Luban/Ink/LDtk/ProBuilder 策划与关卡工具、Web→Unity 交接桥梁、CUI 四类交互卡片，以及右侧停靠栏 7 大领域可视化预览器与工坊 Quick Runner UI。
- **阶段 M3（第 7–10 周｜平台化与商业深水区）**：升级 `packages/studio-mcp` 为 4 Meta-Tools 能力网关、兼容 **MCP Apps（SEP-1865）** 沙箱渲染协议、评估接入 Unity `6000.6` `vfxagent` / `AetherFX` / 远端 GPU `TRELLIS-Studio` / 云端多模态估价网关，并建设 `StudioBench` 能力包 A/B 回归评测集。

### 7.2 可直接派发的实施工单拆解表（10 张工单）

| 工单编号 | 建议工单名称 | 负责角色 | 核心实施范围与关键代码模块 | 前置依赖 | 预计工作量 |
| :---: | :--- | :--- | :--- | :---: | :---: |
| **T1** | Capability Pack v2 协议扩展、`gs-cap` 统一 CLI 与 `skill-router-v2` | 全栈/协议架构师 | 扩展 `@gamestudio/protocol`（`engineRole`/`ownerRole`/`cliSpec`/`cuiSpec`/`uiSpec`/`promptLayers`），实现 `gs-cap`（`list/info/doctor/run/validate`）与角色×引擎精准路由器 | 无 | M（4–5 人日） |
| **T2** | AI 时代程序工程方法论与 L0–L4 分级测试工具链落地 | 测试与工程基建工程师 | 落地 `gs-eng-game-superpowers`、`gs-eng-test-and-verification`、`gs-qa-blind-review-and-playtest`；实现 Unity UTF XML 解析、Pure Core 架构守卫、`Session Receipt` JSON 生成与独立盲审契约 | 依赖 T1 | M（4–5 人日） |
| **T3** | Unity 主力编辑器桥接与 C# 架构能力包落地 | Unity 工程自动化工程师 | 落地 `gs-unity-editor-bridge`（封装官方 `unity` CLI + `akiojin/unity-cli` + `unity-editor` 锁）与 `gs-unity-gameplay-arch`（Asmdef/GAS C#/GOAP 脚手架），替换旧存根并在本机 Unity `6000.3` 实机跑通 | 依赖 T1 | M（5 人日） |
| **T4** | Unity VFX 实操生成与 Shader/贴图工具链闭环（重点！） | 技术美术 / VFX 工程师 | 落地 `gs-vfx-unity-authoring`（Shuriken 24 模块 JSON→Prefab C# Builder + 6 宫格胶片离线连拍 + 像素质检 + `effekseer-vfx-skill` 适配）与 `gs-vfx-shader-and-textures`（内置噪声/溶解/FlowMap 生成器 + `rng-vfx` + `slangc` 校验） | 依赖 T1、T3 | M–L（6–8 人日） |
| **T5** | 美术风格提示词体系与单图切图/2D 管线工具落地（重点！） | 美术管线工程师 | 落地 `gs-art-style-prompt-bible`（7 大画风 Style DNA JSON 词典 + 跨模型/URP 编译器）与 `gs-art-image-slicing-and-2d-pipeline`（连通域/网格/BBox/9-Slice 自动切图 CLI + `free-tex-packer-core` + `rembg` 适配 + Unity `ISpriteEditorDataProvider` 写入） | 依赖 T1 | M（5–6 人日） |
| **T6** | 策划商业化/心流仿真、方向评估与配表/叙事/关卡工具链 | 策划工具与仿真工程师 | 落地 `gs-design-full-gdd-and-spec`、`gs-design-systems-and-monetization`（经济/抽卡/战令仿真 CLI）、`gs-design-config-luban`、`gs-design-narrative-dialogue`、`gs-research-market-and-competitor`、`gs-research-direction-evaluation`（决策室 HTML 生成器）、`gs-gameplay-mechanics-and-flow`（心流通道仿真）、`gs-gameplay-level-whitebox`（LDtk/Tiled 可达性 + ProBuilder） | 依赖 T1 | L（7–9 人日，可拆 2 张子单） |
| **T7** | 3D（Blender 5.2 + glTFast）、绑骨与音频（plinkfx + FFmpeg）管线 | 3D 与音频管线工程师 | 落地 `gs-asset-3d-blender-and-gltf`（Blender 无头减面/烘焙/导出/四视图渲染 CLI + `glTF-Transform` + `ashfox` 适配）与 `gs-asset-rigging-animation-audio`（Rigify/Humanoid + `plinkfx` 导出 + FFmpeg `-14 LUFS` + `Kokoro` 可选） | 依赖 T1、T3 | M（5–6 人日） |
| **T8** | Web 快速原型重组与 Prototype-to-Unity 交接桥梁 | 跨引擎全栈工程师 | 落地 `gs-web-rapid-prototype` 与 `gs-proto-to-unity-handoff`（3C 参数、Luban Schema、Ink 脚本、GLB/PNG/WAV 一键导出至 Unity 6 工程并验证 `glTFast` 导入） | 依赖 T1、T3、T6 | M（4–5 人日） |
| **T9** | 能力包 CUI 交互卡片与 UI 工坊/停靠栏 7 大领域预览器 | 前端与交互工程师 | 升级 `ProjectCapabilitiesView`（按角色/引擎筛选 + Doctor 面板 + Quick Runner 表单）、主会话流斜杠命令与 4 类 CUI 卡片、`ExecutionInspectorDrawer`（严守 `340..680px` 无遮挡与 `--gs-*`）7 大领域预览器 | 依赖 T1、T4、T5、T6 | L（7–9 人日） |
| **T10** | 4 Meta-Tools 能力网关、MCP Apps 沙箱兼容、端到端双引擎样板验收与 `StudioBench` | 平台架构与 QA 工程师 | `packages/studio-mcp` 4 Meta-Tools、消费前估价硬门禁联动 `dailyBudgetUsd`、MCP Apps 沙箱渲染适配，并在 1 个真实「Web 原型 → Unity 6 样板项目」跑通 5 大角色全链路盲审验收 | 依赖 T2–T9 | M–L（6–8 人日） |

### 7.3 可量化全局验收标准（Definition of Done）

后续实施工单交付后，须同时满足以下 **6 项硬指标**方可宣称 Capability Pack v2 落地完成：

1. **协议、CLI 与路由 TDD 全绿**：21 个能力包全部通过 `capability.manifest.json` Schema 校验与 `gs-cap doctor --json` 体检；单元测试证明按「项目引擎 × 角色 × 任务类型」精准路由 Top 2–4，零无效占位工具名，全仓 `npm run build && npm run typecheck && node scripts/check-migrations.mjs && npm test` 100% 通过。
2. **VFX 与单图切图真实工具闭环验收**：
   - 在真实 Unity `6000.3` 样板工程中，通过 `gs-cap run gs-vfx-unity-authoring:...` 从 JSON 配方零人工点击生成可播放 Shuriken `.prefab`，自动渲染 6 宫格暗/亮底连拍胶片并通过独立上下文盲审；
   - 输入 1 张包含多个 UI 元素的单图，经 `gs-cap run gs-art-image-slicing-and-2d-pipeline:slice` 自动完成去背、连通域裁切、9-Slice 检测、图集打包并写入 Unity Sprite 元数据。
3. **策划、商业化、方向评估与心流仿真闭环验收**：通过 CLI 1 秒内跑通 90 天经济仿真、50,000 次抽卡保底蒙特卡洛验算、500 局心流通道仿真与 5 维方向评估，产出合法 JSON 与可交互决策室 HTML，并在右侧停靠栏正常可视化渲染。
4. **AI 时代五级测试验证体系实机验证**：样板 Unity 工程通过 `NetArchTest` 零引擎耦合断言、`dotnet test` 单元/属性测试、`-batchmode -nographics -runTests` EditMode/PlayMode 测试并生成合法防篡改 `Session Receipt` JSON；Web 原型通过 Vitest + Playwright `window.__gsGame` 无头通关断言（`0 console errors`）。
5. **Web 原型 → Unity 6 交接实机跑通**：将验证通过的 Web 原型经 `gs-proto-to-unity-handoff` 导出共享配置、叙事、GLB 与 WAV 资产至 Unity 6 工程，经 `gs-unity-editor-bridge` 刷新编译 **0 Error**。
6. **UI 几何硬约束、知识库与外置盘合规零回归**：Playwright `1360x860` 实机 `0 console errors`，严守左树 `252px` + 纯净主区 + 右停靠栏 `340..680px` 无遮挡 + 左下角极简页脚（头像 + 额度指示器）+ `--gs-*` 令牌；新文档与产出可被 `project-knowledge-service.ts` 正常索引且 APFS 大小写去重单测全绿；零文件污染 `/tmp` 与 `docs/superpowers/*`。

---

## 八、调研一手证据账本与显式 `[待验证]` 清单

### 8.1 一手调研证据缓存

所有 49 个公开项目的实时 Stars、SPDX/原始 `LICENSE` 文本、最近推送日期与本机只读版本探测结果，均已脱敏归档至外置盘忽略目录（严守隐私与外置盘约束）：
- `/Volumes/FData/GameStudio/artifacts/research-unity-web-capabilities/ecosystem-verify-2026-12-11.json`（本次专项核验 40+ 核心新项目与本机基线）
- `/Volumes/FData/GameStudio/artifacts/research-github-stars/`（前置 673 星标全量盘点留痕）

### 8.2 显式 `[待验证]` 实机核验清单（严禁臆测，供对应实施工单开工前摸底）

1. **`LucaBiada/vfxagent` 在 Unity `6000.3.22f1` 的版本兼容性 `[待验证]`**：上游 `package.json` 锁定 `"unity": "6000.6"`（VFX Graph `17.6.0`），而本机当前安装为 Unity `6000.3.22f1`。T4 工单开工前须实测是升级编辑器至 `6000.6+` 还是针对 `6000.3` 内部 API 做薄适配层（在此之前以 Shuriken 24 模块 Builder + `effekseer-vfx-skill` 作为 `6000.3` 确定性主路径）。
2. **官方 `unity` CLI `1.0.0-beta.14` 与 `com.unity.pipeline` 的实际子命令覆盖度 `[待验证]`**：本机已检测到 `unity 1.0.0-beta.14`，T3 工单需实机验证其在 `6000.3.22f1` 项目下 `unity command console status`、`script eval` 及 `-batchmode -runTests` 的稳定性与延迟。
3. **`Luban.Agent` 在 `.NET 10.0.400` 下的构建与导表实测 `[待验证]`**：T6 工单需实测从 `focus-creative-games/luban` 源码构建 `Luban` 与 `Luban.Agent` 在 macOS Apple Silicon `.NET 10` 下的兼容性与导出性能。
4. **`sigee-hub/ashfox` 在本机 Node `v24.22.2` 下导出 Unity SDK 与 GLB 的质量 `[待验证]`**：本机已满足其 Node 24+ 运行前提，T7 工单需实测其 `.ashfox` 编译 GLB 经 Unity `glTFast` 导入后的材质、骨骼与 `.hooks.json` 挂点可用性。
5. **`yoslo59/TRELLIS-Studio` 与 `SAM2` 在 Apple Silicon MPS 下的本地推理可行性 `[待验证]`**：`TRELLIS-Studio` 上游文档以 Windows/Linux CUDA 为主；T5/T7 实施时须实测 MPS 可行性，若不可行则明确走「远程 CUDA 节点 / 云端估价审批 API / L0–L1 确定性方案」。
6. **`adam1442/kekenik-vfx` 无头 WebGPU 批处理导出能力 `[待验证]`**：上游为浏览器端交互式 WebGPU 节点工具，T4 需核验是否支持通过 Playwright 无头模式加载配方 JSON 并自动导出 Flipbook/VAT，否则作为右侧停靠栏交互式嵌入式资产工具使用。
7. **`DeNA/Anjin` 许可证与新 Input System 适配度 `[待验证]`**：GitHub API 返回 `NOASSERTION` 且 README 警告需启用旧 Input Manager，默认不纳入主推荐链，仅在后续需要大规模手游压力巡检且人工复核许可证后再评估。
