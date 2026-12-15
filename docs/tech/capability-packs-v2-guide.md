---
status: canonical
version: 1.0
supersedes: ""
superseded_by: ""
---

# GameStudio Capability Pack v2（Unity 主力 × Web 原型全套工具化能力包）落地与使用指南

> **关联架构蓝图**：`docs/tech/unity-web-capability-ecosystem-and-cui-cli-plan-v1.md`
> **工单**：`tkt-11db8539`（含 `msg-f7d1ae3b-2` 与 `msg-44cc1111-3` 全量诉求）
> **交付基线**：协议扩展 + 迁移 `017` + 21 个五大角色实操能力包（L0/L1/L2 三层提示词与 `.agents/skills` 清单）+ `gs-cap` 统一 CLI 与 17 项零依赖可执行工具 + `skill-router-v2` + 服务端 Doctor/Runner/沙箱文件 API + CUI 斜杠指令卡片 + UI 工坊 Quick Runner 与右侧停靠栏 7 大领域预览器。

---

## 一、核心交付全景（五位一体：CLI + CUI + UI + 三层提示词 + 实操工具）

### 1. 五大角色 + 独立盲审 QA 完整 21 包矩阵

所有 21 个能力包以 **单一声明式清单**（`.agents/skills/<slug>/capability.manifest.json` + `SKILL.md` + `references/*.md`）为单一事实源，同时自动幂等写入 Studio 内置种子（保留原有 6 个历史预设 + 6 个 P0 能力包 100% 兼容）：

| 角色 (`ownerRole`) | 能力包 Slug | 引擎定位 (`engineRole`) | CUI 指令 | 核心可执行工具 (`gs-cap run`) |
| :--- | :--- | :---: | :---: | :--- |
| **程序 (`engineer`)** | `gs-eng-game-superpowers` | 双引擎 | `/eng-plan` | `check-arch`（Unity `Assets/Scripts/Core` 与 Web `src/core` Pure Core 架构隔离与确定性扫描） |
| | `gs-eng-test-and-verification` | 双引擎 | `/test-design` | `generate-receipt`（L0-L4 五级测试矩阵 + 7 大 Oracle + SHA-256 防篡改回执） |
| | `gs-unity-editor-bridge` | **Unity 主力** | `/unity` | `doctor`（探测本机官方 `unity` CLI、Unity Hub Editor 列表与标准无头编译/UTF 命令） |
| | `gs-unity-gameplay-arch` | **Unity 主力** | `/unity-arch` | `scaffold-asmdef`（一键生成 `noEngineReferences=true` Core/Unity/Tests Asmdef + GAS C# 契约 + 防耦合单测） |
| | `gs-web-rapid-prototype` | **Web 原型** | `/proto-web` | `scaffold-proto`（Pure Core 隔离 + `window.__gsGame` 探针 + `feel-config.json` 原型骨架） |
| | `gs-proto-to-unity-handoff` | **交接桥梁** | `/handoff-unity` | `export-bundle`（3C 像素↔Unity 米制换算 + `HANDOFF_CONTRACT.md` + `FeelConfigDto.cs` + glTFast 清单） |
| **美术与特效 (`art_vfx`)** | `gs-art-style-prompt-bible` | 双引擎 | `/style-bible` | `compile-prompt`（7 大画风 Style DNA 编译器 + Unity URP 后处理参数 + `style-sample.html`） |
| | `gs-art-image-slicing-and-2d-pipeline` | 双引擎 | `/slice` | `slice` / `pack-atlas`（纯 Node PNG Alpha 连通域/网格/BBox 自动切图 + 9-Slice 自动探测 + Unity `ISpriteEditorDataProvider` C# 脚本 + 合图打包） |
| | `gs-vfx-unity-authoring` | **Unity 主力** | `/vfx` | `build-shuriken` / `check-filmstrip`（Unity 6 URP Shuriken C# Prefab 构建器 + 暗/亮双底 6 宫格胶片 PNG + 过曝/裁切像素质检 + Tier 3 估价审批门禁） |
| | `gs-vfx-shader-and-textures` | 双引擎 | `/shader` | `generate-texture`（无缝噪声/溶解遮罩/FlowMap/径向光斑/渐变 Ramp PNG + Unity URP HLSL Shader） |
| | `gs-asset-3d-blender-and-gltf` | 双引擎 | `/asset-3d` | `inspect-glb`（GLB 二进制头三角面/材质/骨骼预算体检 + Blender 5.2 无头减面脚本） |
| | `gs-asset-rigging-animation-audio` | 双引擎 | `/rig-audio` | `check-audio`（FFmpeg `-14 LUFS` 48kHz 响度归一 + `plinkfx` 303 CC0 音效双端导出方案） |
| **策划 (`designer`)** | `gs-design-full-gdd-and-spec` | 双引擎 | `/gdd` | `validate-gdd`（L1/L2 策划案 Frontmatter 与 `[locked]/[target]/[assumption]` 三态校验） |
| | `gs-design-systems-and-monetization` | 双引擎 | `/monetize` | `sim-economy`（90 天水龙头-回收槽仿真）/ `sim-gacha`（万次软硬保底蒙特卡洛）/ `sim-battlepass`（战令三档活跃仿真） |
| | `gs-design-config-luban` | 双引擎 | `/config` | `validate-config`（强类型主键/数值校验 + Unity C# / Web TS DTO 导出） |
| | `gs-design-narrative-dialogue` | 双引擎 | `/narrative` | `validate-narrative`（`.ink`/JSON 对话图死路/孤立节点/断链检测 + 本地化 CSV 导出） |
| **产品调研 (`researcher`)** | `gs-research-market-and-competitor` | 双引擎 | `/research` | `audit-ledger`（证据账本 `[已实证]/[推断]/[待验证]` 标签闭合审计） |
| | `gs-research-direction-evaluation` | 双引擎 | `/eval-dir` | `build-decision-room`（5 维加权评分 + Kill-Criteria 止损红线 + 零外链单文件交互 HTML 决策室） |
| **玩法设计 (`gameplay`)** | `gs-gameplay-mechanics-and-flow` | 双引擎 | `/flow` | `sim-flow`（Csikszentmihalyi 心流通道 `C/S ∈ [0.85, 1.25]` 与锯齿波浪 DDA 仿真） |
| | `gs-gameplay-level-whitebox` | 双引擎 | `/level` | `validate-level`（BFS 最短路径、不可达区域与死胡同比例校验） |
| **盲审 QA (`qa`)** | `gs-qa-blind-review-and-playtest` | 双引擎 | `/qa-blind` | `generate-receipt`（作者不自评盲审 Rubric + 带 Git SHA & SHA-256 的防篡改 `Session Receipt`） |

配套新增 2 条内置双引擎工作流模板：`unity-game-v2-e2e`（Unity 6 主力研发全链路闭环）与 `web-proto-to-unity-e2e`（Web 极速原型 → Unity 6 无损交接闭环）。

---

## 二、三种交互形态快速上手

### 1. CLI 命令行（人机共用，确定性退出码 `0/1/2`）

```bash
# 查看 21 个能力包（支持按角色与引擎筛选）
npm run gs-cap -- list --role art_vfx --json
npm run gs-cap -- list --engine unity --json

# 宿主机工具与能力包一键体检（探测 Node / Unity CLI / Blender / .NET / FFmpeg 与可选 L2 工具）
npm run gs-cap -- doctor --json

# Unity VFX 实操生成（产出 C# Prefab 构建脚本 + 6 宫格暗/亮底连拍胶片 PNG + 像素过曝质检）
npm run gs-cap -- run gs-vfx-unity-authoring:build-shuriken --preset fire_slash --style dark_fantasy --json

# 单图切图 + 9-Slice 自动探测 + Unity ISpriteEditorDataProvider 元数据脚本
npm run gs-cap -- run gs-art-image-slicing-and-2d-pipeline:slice --mode island --demo-sheet true --json

# 商业化与心流无头仿真（90 天经济 / 2 万次抽卡保底 / 12 波心流通道 / 5 维方向评估决策室）
npm run gs-cap -- run gs-design-systems-and-monetization:sim-economy --days 90 --json
npm run gs-cap -- run gs-design-systems-and-monetization:sim-gacha --runs 20000 --seed 42 --json
npm run gs-cap -- run gs-gameplay-mechanics-and-flow:sim-flow --waves 12 --json
npm run gs-cap -- run gs-research-direction-evaluation:build-decision-room --json

# Pure Core 架构隔离检查 & 防篡改测试回执
npm run gs-cap -- run gs-eng-game-superpowers:check-arch --engine unity --json
npm run gs-cap -- run gs-eng-test-and-verification:generate-receipt --engine unity --tiers L0,L1,L2,L3 --json
```

### 2. CUI 对话流斜杠指令（主对话区无冗余顶栏）
1. 在任意项目的「总控对话」输入框键入 `/`（如 `/vfx`、`/slice`、`/monetize`、`/flow`、`/test-design`、`/eval-dir`）或点击底部工具栏紧凑的 **「指令」** 按钮；
2. 选中目标能力包后展开紧凑 **参数快选向导卡**：
   - 点击 **「立即运行工具并预览」**：直接调用后端 `POST /api/capabilities/:slug/run`，并在右侧停靠检查栏自动展开对应的领域可视化预览；
   - 点击 **「填入对话指令」**：自动生成带 `[locked: ...]` 锁定参数的结构化指令文本交由总控派单执行。

### 3. UI 能力包工坊与右侧停靠栏 7 大领域预览器
- 进入左侧项目树 **「能力」**：
  - 支持按 **作用域 / 分类 / 适用引擎 (`Unity / Web / Godot`) / 专属角色 (`程序 / 美术/VFX / 策划 / 产品调研 / 玩法设计 / 盲审 QA`)** 组合筛选；
  - 顶部实时展示 **本机工具体检 (Doctor)** 条（清晰标识 `就绪` 与 `降级` 状态）；
  - 详情区内置 **可执行工具快速运行台（Quick Runner）**、**三层提示词体系（L0/L1/L2）** 与 **外部工具接入/降级面板**；
  - 点击 **「右侧栏预览」** 可将结果固定到右侧停靠栏（严守 `340..680px` 并排停靠不遮挡主画布、全站复用 `--gs-*` 令牌与 CSP 沙箱头）。

---

## 三、后端接口清单

- `GET /api/capabilities/doctor?slug=...` — 返回本机工具版本探测与能力包就绪/降级报告
- `GET /api/capabilities/slash-commands?projectId=...` — 返回当前项目可用的 CUI 斜杠指令清单
- `POST /api/capabilities/:slug/run` — 校验参数、执行 Tier 3 消费前估价门禁、以无 Shell 注入方式调用 `gs-cap.mjs` 并将产物写入外置盘 `artifacts/capability-runs/<runId>/`
- `GET /api/capabilities/runs/:runId/files/*` — 安全透出生成产物（强制 `X-Content-Type-Options: nosniff`、`Content-Security-Policy: ... sandbox` 与路径穿越防护，支持 `?sessionToken=` 鉴权）
