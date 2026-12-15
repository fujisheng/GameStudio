---
status: canonical
version: 1.0
supersedes: ""
superseded_by: ""
---

# GameStudio GitHub 收藏能力接入方案调研与分批能力包规划（v1）

> **调研基准日**：2026-12-11（基于 2026-12-09 既有盘点 `docs/tech/github-stars-ai-dev-research-v1.md` 完成最新全量同步与四领域深度核验）
> **数据同步口径**：公开 GitHub API + 公开页面双源核验账号 [`fujisheng`](https://github.com/fujisheng)，最新公开 Stars 总量由 2026-12-09 的 **671 个**同步更新为 **673 个**（覆盖 5 个公开 Star Lists：`AI`、`APP`、`Unity`、`Keyboard`、`Other` 及未归类星标）+ 公开 Forks **6 个**；含 **2026-12-10 / 2026-12-11 新增收藏 2 仓**（[`nexu-io/opengame`](https://github.com/nexu-io/opengame)、[`magnitudedev/magnitude`](https://github.com/magnitudedev/magnitude)）、**组织更名追踪 1 仓**（`sigee-min/ashfox` → [`sigee-hub/ashfox`](https://github.com/sigee-hub/ashfox)），以及对既有 607 个非 AI 历史星标按游戏研发四领域进行的二次全量回扫。
> **文档定位**：与 `docs/tech/github-stars-ai-dev-research-v1.md`（AI 开发基础设施全景盘点）形成互补而非替代关系；本文聚焦 **游戏研发与创作四核心领域**（策划设计、参考调研、游戏资产生成、高价值工作流与工程能力），明确三类接入分层、总体接入架构、P0–P2 分批路线，以及可供后续实施工单直接落地的 **P0 首批能力包规格与验收标准**。
> **合规与隐私声明**：全程仅读取公开 GitHub API 与公开仓库 `README.md` / `SKILL.md` / 架构文档，零接触任何 Token、邮箱或私有仓库内容；过程缓存写入外置盘 `/Volumes/FData/GameStudio/artifacts/research-github-stars/`，零污染系统盘 `/tmp`。

---

## 一、执行摘要与接入分层总览

### 1.1 核心判断与架构定调

截至 2026-12-11，制作人的最新收藏（尤其是今日新收藏的 [`nexu-io/opengame`](https://github.com/nexu-io/opengame) 与近期密集收藏的 [`gamedev-skills/awesome-gamedev-agent-skills`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills)、[`sigee-hub/ashfox`](https://github.com/sigee-hub/ashfox)、[`scenario-labs/skills`](https://github.com/scenario-labs/skills)、[`0x0funky/agent-sprite-forge`](https://github.com/0x0funky/agent-sprite-forge)、[`magnitudedev/magnitude`](https://github.com/magnitudedev/magnitude)）与 GameStudio 当前 `engine=web` 创作工作台的能力缺口形成了高度精准的拼图互补。

结合 GameStudio 现行架构（`SkillService` + `.agents/skills/` 本地扫描 + `materializeAndCompileProgressiveSkills` L0/L1/L2 渐进式注入 + 7 类 `taskType` 路由 + 自研 ACP 调度 + `starter-game-generator.ts` + Wiki/三账本），本文确立以下 **四条接入设计原则**：

1. **「薄 MCP 调度 + 厚确定性 CLI/脚本 + 声明式能力包」分层**：调度与权限继续收敛于极简 MCP（`gs-coord` / `gs-worker`），具体资产编译、抠图、数值演算、无头试玩一律优先封装为带 `--json` + 退出码 + 单行摘要的确定性 CLI/脚本并挂入 `skill.toolScripts`；外部多模态能力收敛至未来统一能力中心（借鉴 `nexu-io/opengame` 的 4 Meta-Tools 架构），防止工具 Schema 膨胀撑爆上下文。
2. **「代码/开源优先 → 外部 API 估价后置」资产采购铁律**：借鉴 `opengame/game-model-sourcing` 与 `scenario-labs/skills`，Web 游戏原型优先使用确定性程序化编译（`ashfox` / Three.js Shader / Web Audio 合成）与开源 CC0/MIT 资源；任何付费生图/生视频/3D 网格 API 必须在调用前触发「**消费前估价确认卡**」并联动 `dailyBudgetUsd`。
3. **「按引擎 × 任务类型精准路由（Top 2–4）」防提示词过载**：借鉴 `awesome-gamedev-agent-skills/router`，升级现有 `selectSkillsForCoordinator`，让每个 Worker 只装载与当前项目引擎（`web` / 未来 `unity`/`godot`）及任务类型（`design`/`coding`/`frontend_ui`/`art_audio`/`qa_verify`/`docs_ops`）最匹配的 2–4 个核心能力包，正文物化至 `.gamestudio/skills/<slug>/SKILL.md` 按需读取。
4. **「作者不自评 + 洁净室合规」双红线**：所有技能与产物验收贯彻独立上下文盲审与防篡改证据链（借鉴 `effekseer-vfx-skill`、`opengame/review-rubric`、`ECC`）；严格遵守开源协议白名单，AGPL-3.0 与无 License 仓库仅做洁净室方法论借鉴，严禁复制源码。

### 1.2 三类能力接入分层定义

| 分层 | 定义 | 准入条件 | 对应落盘形态 | 目标阶段 |
| :---: | :--- | :--- | :--- | :---: |
| **A 类** | **可直接接入封装为首批能力包的能力** | 协议为 MIT / Apache-2.0（或自有洁净室改写）；纯 Markdown 规范、方法论模板或轻量 Node/Python/TS 本地脚本即可闭环；零强外部付费 API 依赖；直接服务当前 `engine=web` 与策划/调研/UI/资产/QA 高频闭环 | `.agents/skills/<slug>/SKILL.md` + `seed-presets.ts` Studio 内置能力包 + 轻量确定性校验脚本 | **P0**（首批直接落地交付试用） |
| **B 类** | **适合作为长期接入或外部工具对接的能力** | 需引入独立本地二进制/CLI/MCP 服务（如 `ashfox` CLI、`excel-mcp-server`、`rembg`、`codegraph`）、重型本地 DCC（Blender）、本地大模型推理引擎（`magnitude`）、付费多模态供应商 API（Meshy/Tripo/Seedream/ElevenLabs）或跨引擎桥接（Unity/Godot） | `skill.toolScripts` 绑定外部 CLI、独立 MCP Adapter、`Asset Gateway` 统一能力中心、外部工具探测与消费前估价门禁 | **P1–P2**（分阶段接入与对接） |
| **C 类** | **仅思路借鉴的实践方法** | 属于竞品整套工作台（`orca`/`openchamber`/`t3code`/`genex-desktop`/`Codewhale`）、协议受限（AGPL-3.0 如 `video2rig`/`hapi`/`dcp`/`Concat`）、无明确 License（`GASDocumentation_Chinese`/`oh-my-opencode-dashboard`）、停更/高风险仓（`GameAISDK`/`sub2api`/`claude-mem`/非官方 OAuth）或大型仿真研究项目（`AutoTavern`） | 提炼机制沉淀为 GameStudio 自研服务端/前端特性或原创 Skill 规范，**绝不复制其源码或直接安装** | 贯穿 **P0–P2**（设计吸收） |

### 1.3 四大领域 × 三类分层全景速览矩阵

| 覆盖领域 | A 类：P0 直接封装首批能力包 | B 类：P1–P2 长期接入 / 外部工具对接 | C 类：仅思路借鉴实践方法 |
| :--- | :--- | :--- | :--- |
| **1. 游戏设计与策划** | `opengame/game-brief` + `awesome-gamedev/game-docs`（1 页简报 + 活文档）；`opengame/game-3c-modules` + `game-feel-craft` + `game-flow` + `awesome-gamedev/genres/*`（玩法与品类方法论）；`mattpocock/grill-me` & `to-spec`（需求拷问与规格化）；`obra/superpowers`（已装） | `haris-musa/excel-mcp-server`（无 Excel 479 公式与 Goal Seek 数值演算 MCP）；`focus-creative-games/luban`（商业级配表导出与校验 CLI 对接） | `BillEliot/GASDocumentation_Chinese` + `m969/EGamePlay` + `sjai013/unity-gameplay-ability-system`（GAS 属性/技能/Buff 数据模型借鉴）；`MCG-NJU/AutoTavern`（无头模拟器千局平衡回归理念）；`Tencent/behaviac`（确定性行为树对照） |
| **2. 参考获取与产品调研** | `opengame/reference-design-contract`（参考图/链接转 `DESIGN.md` 设计合约）；`opengame/research-decision-room`（证据账本与机会矩阵 HTML 决策室）；`opengame/game-original-remake`（五阶段洁净室原创复刻）；`mattpocock/research`（结构化调研） | `morluto/rea`（本机已装，应用/游戏取证分析）；`storytold/craft-anything`（Rust 洁净室拆解与相似度核验引擎 CLI 对接）；`Graphify-Labs/graphify` & `colbymchenry/codegraph`（代码/PDF/图像多模态图谱 MCP/CLI） | `VectifyAI/PageIndex`（无向量 Markdown 标题大纲树精准检索，内化至 `project-knowledge-service.ts`）；`zhongerxin/Cowart` & `toeverything/AFFiNE`（视觉参考画板与圈选批注 UX）；`bytedance/deer-flow`（长周期深度调研子代理编排） |
| **3. 游戏资产生成** | `awesome-gamedev/game-ui-ux` + `opengame/anti-ai-slop` & `laws-of-ux`（游戏 UI 规范与反廉价感 Lint）；`awesome-gamedev/create-game-assets` + `web-engines/*`（Three.js/Phaser/PixiJS）；`opengame/game-model-sourcing` + `game-audio` + `game-3d-animation` 契约；`MRRengi/rng-vfx`（Three.js 纯 Shader 特效） | `sigee-hub/ashfox`（Assets-as-Code 确定性编译 3D 骨骼 GLB/建筑/九宫格 UI/精灵/VFX/立体声音效）；`0x0funky/agent-sprite-forge` + `danielgatis/rembg` + `elringus/sprite-dicing`（2D 精灵动画与抠图压缩链）；`scenario-labs/skills`（本地 Blender 15 件套 + 云端 3D/天空盒/语音 API + 消费前估价）；`kanaworksai-hue/effekseer-vfx-skill` + `Effekseer` | `canitcode/video2rig`（AGPL-3.0：双视角首帧→视频→骨骼 Action 拟合方法）；`genex-games/genex-desktop`（`Genex Tools` 统一资产路由网关架构）；`playcanvas/editor`（WebGL/WebGPU 场景编辑思路）；`HumanAIGC/AnimateAnyone`；`mikke89/RmlUi` / `Samsung/rlottie` / `sammycage/lunasvg`；`bababuyyy/unity-isometric-pixel-pipeline` |
| **4. 其他可借鉴能力** | `opengame/review-rubric` + `game-gates`（可玩性验收 Rubric 与止损门禁）；`awesome-gamedev/router`（按引擎+任务类型精准路由规则）；`unclebob/ub-mode`（工程纪律与确定性门禁规范） | `mksglu/context-mode`（SQLite FTS5 输出隔离试点，注：需核查自定义 License）；`magnitudedev/magnitude`（2026-12-10 新星标，Apache-2.0，Apple Silicon 本地 GPU+RAM+SSD 推理引擎）；`opengame/skills-v2/publish/*`（多平台发行包）；`unity-control-protocol` / `CoplayDev/unity-mcp` / `IvanMurzak/Unity-MCP` / `AIBridge` / `cocos-cli`（未来多引擎桥接） | `opengame/docs/capability-center.md`（4 Meta-Tools 能力中心架构）与 `window.__omGame`（无头试玩契约）；`ranxianglei/billion-context` & `dcp`（可逆增量分层压缩）；`affaan-m/ECC`（Fresh-Context 盲审 + AgentShield）；`openchamber` / `orca` / `Codewhale` / `t3code` / `hapi` / `cc-switch` / `oh-my-opencode-dashboard`；`jub0t/Concat`（AGPL-3.0，视频剪辑参考） |

---

## 二、GameStudio（`engine=web`）现有能力体系盘点与短板诊断

### 2.1 现有底座精确盘点（基于现行主干源码核查）

在制定接入方案前，逐模块核查了 GameStudio 当前真实已上线的能力体系，确保所有规划方案均「长在现有架构之上」，不另起炉灶、不破坏既有硬约束：

| 现有子系统 | 对应关键源码路径 | 当前已具备能力 | 制约当前创作体验的核心瓶颈 |
| :--- | :--- | :--- | :--- |
| **能力包仓库与健康度治理** | `apps/server/src/services/skill-service.ts`、`apps/server/src/services/seed-presets.ts` | `skills` 表支持 `scope: studio \| project`、`category`（`design/config/engineering/art/qa/workflow/general`）、`checklist`、`expectedOutputs`、`toolScripts`、`requiredLocks`、`requiredTools`、`tags`、`usage/success/failure` 统计与 `active/deprecated/archived` 生命周期 | `BUILT_IN_CAPABILITY_PACKS` 仅内置 **6 个通用包**，且明显偏向旧 Unity 流程（如 `unity-compile-verify` 强绑 `unitycli`、`automated-qa-smoke` 默认带 `unity-editor` 锁），**缺乏面向 `engine=web` 的策划、调研、UI、Web 资产与 Web QA 细分能力包** |
| **本地技能扫描与渐进注入** | `apps/server/src/services/local-skill-scanner.ts`、`apps/server/src/services/routing-and-skills-service.ts` | 支持扫描 `.agents/skills/<dir>/SKILL.md`（最多 50 条）与自动推断分类；`selectSkillsForCoordinator` 实现 L0 预筛（默认 Top-18）；`materializeAndCompileProgressiveSkills` 将命中技能物化至 `.gamestudio/skills/<slug>/SKILL.md` 并注入精简契约；支持 7 类 `taskType` 路由（`design`/`coding`/`frontend_ui`/`art_audio`/`qa_verify`/`docs_ops`/`integration`） | ① 当前 `.agents/skills/` 仅有 3 个平台自举技能（`gamestudio-dev-verify`/`ui-design`/`desktop-release`），无游戏创作域技能；② L0 预筛偏关键词模糊加权，缺少按 `project.engine` + `taskType` + 游戏品类的精准路由门控（Top 2–4），技能增多后易造成 Prompt 稀释 |
| **Web 游戏脚手架与蓝图** | `apps/server/src/services/starter-game-generator.ts` | 支持 6 大起步品类（塔防/肉鸽/卡牌/消除/冒险/沙盒），一键生成自包含 HTML5 Canvas `index.html`、`GAME_DESIGN.md`、`AGENTS.md` 与 `docs/` 五份蓝图（`CONCEPT`/`TECH_PLAN`/`ART_PLAN`/`GAMEPLAY_PLAN`/`QA_PLAN`） | ① 生成的 `index.html` 为基础 Canvas 色块几何体，缺少 Three.js/Phaser/PixiJS 进阶工艺与确定性资产编译管线；② 缺少标准运行时测试钩子（如 `window.__gsGame`），导致 QA 难以对 Web 游戏执行自动化操作与数值平衡验证；③ 缺少美术参考图转设计规范的立项前置链路 |
| **知识库 Wiki 与三账本** | `apps/server/src/services/project-knowledge-service.ts`、`project-ledger-service.ts` | 支持 5 分类扫描、macOS APFS `(stat.dev, stat.ino)` + 大小写无关双重去重、YAML Frontmatter（`canonical/draft/superseded/archived`）、三账本（`CONSTRAINTS.md`/`REPO_MAP.md`/`STATE_DIGEST.md`）与岗位交付契约（`buildRoleKnowledgeContract`） | ① `buildKnowledgeIndexMarkdown` 仅提供文档路径 + 标题 + 180 字摘要，长策划案/规范无法按章节标题精确切片读取；② `REPO_MAP.md` 仅为目录树，缺 AST 符号与改动影响面图谱；③ 尚无面向策划数值表（Excel/JSON）的可演算工具链 |
| **ACP 调度、门禁与三栏 UI** | `apps/server/src/scheduling/*`、`ExecutionInspectorDrawer.tsx`、`StudioSettingsView.tsx`、`.gamestudio/gate.json` | 自研 ACP 调度、隔离 Worktree 三级串行合入、7 类任务 CLI/模型路由、`.gamestudio/gate.json` 零 Token 门禁、Codex 极简三栏 UI（左 `252px` + 纯净主区 + 右停靠 `340..680px` + 左下头像与额度范围指示器 + 5 分类设置中心） | ① 缺少「作者不自评」独立上下文盲审机制与防篡改 `Session Receipt`；② 缺少多模态调用前的「消费前估价确认卡」；③ 右侧预览 Tab 仅支持静态浏览，尚未支持元素点选注入提示词或红笔圈选标注；④ 工具长日志尚未通过 FTS5 隔离压缩 |

### 2.2 四大核心能力缺口总结（Gap Analysis）

1. **策划侧「重文字、轻约束与演算」**：现有 `game-design-spec` 仅有 3 条笼统准则，缺少 1 页可核验简报、需求优先级标签（`[locked]`/`[target]`/`[assumption]`）、品类核心机制库（3C/手感/心流/GAS 技能数据模型）以及可执行的数值表演算/无头仿真验证手段。
2. **调研侧「缺采集、缺合约、缺洁净室核验」**：制作人丢入参考链接、竞品截图或「做类似 XX 玩法但换风格」需求时，缺少把模糊参考转为结构化 `DESIGN.md` 设计合约、把零散资料汇总为带证据链决策室、以及按洁净室流程做合规复刻与相似度核验的标准化能力包。
3. **资产侧「缺分层生产管线与质量门禁」**：从 UI 防 AI 廉价感、Web 3D/2D 场景构建、2D 角色精灵去滑步帧动画、3D 骨骼绑定与挂点校验、到程序化 VFX 与 Web Audio/DSP 音效，当前几乎全靠 Worker 临场手写 Canvas 代码或零散调生图工具，既缺乏风格一致性，又缺乏成本预估与 Git 版本化能力。
4. **治理侧「缺路由精度、盲审防作弊与能力扩展总线」**：能力包数量从 6 个扩充至 20–60 个后，必须提前解决「上下文不膨胀（精准路由 + Meta-Tool 按需发现）」「效果不自嗨（独立盲审 + 黄金集回归）」「安全合规不踩雷（协议白名单 + AgentShield 扫描）」三大工程化前提。

---

## 三、四大覆盖领域全量收藏深度盘点与三类分层定性

> 本节综合 **2026-12-09 既有 671 仓盘点**、**2026-12-10/11 新增 2 仓（`opengame` / `magnitude`）+ 1 仓更名（`sigee-hub/ashfox`）** 以及 **历史 607 仓二次全量回扫结果**，按制作人指定的四大领域逐一深度拆解，并严格标注 **开源协议、最新核验状态（`[已验证]` / `[待验证]`）与接入分层（A / B / C）**。

---

### 3.1 领域一：游戏设计与策划（策划案撰写、玩法与系统设计方法论、数值与配表）

#### 关键仓库深度拆解

1. **[`nexu-io/opengame`](https://github.com/nexu-io/opengame)（`skills-v2/game/references/`）** `[2026-12-11 新星标 · Apache-2.0 · 已验证 · A 类]`
   - **策划案撰写方式（`game-brief.md`）**：明确反对冗长无人维护的传统大文档，主张 Full-Track 任务仅写 **1 页紧凑 `design/plan.md`**，只描述「可观测的玩家体验、视觉方向、具体数值阈值与硬性不变量」（不写无意义的类名）；并强制给每条需求打三类标签：**`[locked]`（制作人锁定要求）**、**`[target]`（预期体验目标）**、**`[assumption]`（AI 默认假设，可供制作人一键推翻）**。
   - **玩法与系统设计方法论**：独立沉淀了 6 份经实战验证的原创设计手册（`PROVENANCE.md` 明确标注为原创契约）：
     - `game-genres.md`：按品类定义正宗体验锚点（Genre Authenticity Anchor），防止做出来的玩法“形似神散”；
     - `game-3c-modules.md`：Character（角色控制与响应）、Camera（镜头构图与阻尼）、Controls（键鼠/触屏输入映射）模块化规范；
     - `game-feel-craft.md`：顿帧（Hitstop）、屏幕微震、输入缓冲（Input Buffering）、土狼时间（Coyote Time）、音画反馈同步等“游戏手感”具体量化阈值；
     - `game-flow.md` & `game-design-system.md`：围绕「玩家在每 30 秒内感受到的核心情绪」设计核心循环、经济水龙头/回收槽（Faucet/Sink）与无障碍可读性。
   - **GameStudio 吸收方式**：直接提炼为 P0 能力包 **`gs-game-brief-and-gdd`** 与 **`gs-gameplay-systems-and-balance`**，无缝衔接 GameStudio 的 `docs/design/` 知识库目录与 `starter-game-generator.ts` 蓝图结构。

2. **[`gamedev-skills/awesome-gamedev-agent-skills`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills)** `[Apache-2.0 · 80 份 SKILL.md · 已验证 · A 类]`
   - **策划案活文档同步法（`skills/workflows/game-docs/SKILL.md`）**：提出 **“1 页总 GDD 索引 + 单特性短文档 + 链接与数值代码双向对齐检查器”**——核心格言 *“Docs nobody keeps current are worse than none”*，要求文档里的每个关键数值与代码常量保持一致，改代码后原地同步短文档，极大契合 GameStudio 三账本 + Wiki 的持续演进机制。
   - **系统与品类方法论全覆盖**：包含 **9 大品类 Skill**（`tower-defense`、`roguelike`、`card-game`、`puzzle`、`rpg`、`platformer`、`fps-shooter`、`survival-crafting`、`visual-novel`，**100% 覆盖 GameStudio 现有 6 大起步品类并向外扩展 3 类**）以及 **15 个学科 Skill**（`level-design` 关卡节奏与空间动线、`dialogue-systems` 分支对话与状态机、`procedural-gen` 程序化关卡生成、`ai-behavior-trees-utility-ai` 敌方 AI 决策、`game-feel`、`camera-systems`、`save-systems` 等）。

3. **[`mattpocock/skills`](https://github.com/mattpocock/skills) & [`obra/superpowers`](https://github.com/obra/superpowers)** `[MIT · 已验证 · A 类]`
   - `mattpocock/skills` 的 **`grill-me` / `grill-with-docs`（苏格拉底式需求拷问）**、**`to-spec`（对话收敛为无歧义规格）**、**`domain-modeling`（领域状态与不变量建模）** 与 **`to-tickets`（拆分为可独立验收工单）**，与本机已装 `superpowers` 的 `brainstorming` + `writing-plans` 完美互补——前者适合在策划立项阶段用最少轮次把制作人模糊灵感收敛成硬约束与边界条件，避免后续程序/美术返工。

4. **[`haris-musa/excel-mcp-server`](https://github.com/haris-musa/excel-mcp-server) & [`focus-creative-games/luban`](https://github.com/focus-creative-games/luban)** `[MIT · 已验证 · B 类]`
   - `excel-mcp-server`（Python，无需安装 Microsoft Excel）内置 **479 个 Excel 公式计算引擎**，支持跨 Sheet 依赖溯源（`trace precedents/dependents`）、分步公式求值与 **Goal Seek（单变量数值目标反推）**；
   - `luban`（历史星标二次回扫确认，★4,697，MIT，持续活跃更新至 2026-11-30）是国内商业游戏团队最成熟的强类型配置表管线，支持 Excel/JSON/YAML → 多语言代码（TypeScript/C#/GDScript）+ 数据校验（外键引用/范围检查）。
   - **GameStudio 接入价值**：将 GameStudio 现有 `game-config-balance` 能力包从“纸面描述”升级为“**Excel 数值演算（`excel-mcp-server`）→ JSON/TS 配置导出与外键校验（`luban` 或 Web 轻量化 Schema 校验）**”的真数值工程闭环（P1 接入）。

5. **[`BillEliot/GASDocumentation_Chinese`](https://github.com/BillEliot/GASDocumentation_Chinese)、[`sjai013/unity-gameplay-ability-system`](https://github.com/sjai013/unity-gameplay-ability-system) & [`m969/EGamePlay`](https://github.com/m969/EGamePlay)** `[历史星标深度回扫 · 无 License / MIT · C 类]`
   - 制作人跨 2021–2026 持续收藏了 UE GAS 中文权威文档、`unity-gameplay-ability-system`、`EGamePlay` 与 `Buff-In-TopDownShooter`，凸显了 **“Attribute（属性与修改器）+ GameplayEffect（即时/周期/持续 Buff 堆叠）+ GameplayAbility（技能生命周期与打断）+ GameplayTag（层级状态标签驱动互斥/免疫）”** 是动作/RPG/肉鸽/卡牌/塔防通用的工业级战斗与技能设计元模型。
   - **吸收方式**：不拷贝任何无 License 文档原文，将 GAS 四元组抽象为 **引擎无关的策划系统设计模板与 TypeScript/JSON 数据契约参考** 写入 P0 能力包 `gs-gameplay-systems-and-balance`。

6. **[`MCG-NJU/AutoTavern`](https://github.com/MCG-NJU/AutoTavern)** `[MIT · 已验证 · C 类]`
   - 论文《*Build, Don't Play*》的核心启示对数值策划极具颠覆性：在卡牌/自走棋/塔防/肉鸽游戏中，引导策划与程序 Worker 抽出纯逻辑 **无头确定性模拟器（Headless Simulator，剥离 DOM/Canvas 渲染）**，用 1 秒跑完 1,000 局随机种子模拟，直接输出胜率分布、DPS 曲线、经济溢出率与死局率，把数值平衡从“拍脑袋猜数”变成确定性回归测试。

#### 领域一能力映射汇总表

| 能力项 | 主要来源仓库 | 协议 | 最新核验 | 分层 | 落地形态 | 目标阶段 |
| :--- | :--- | :---: | :---: | :---: | :--- | :---: |
| 1 页游戏简报 + `[locked]/[target]/[assumption]` 需求标注 + 活文档 GDD 同步 | `nexu-io/opengame`、`awesome-gamedev-agent-skills`、`mattpocock/skills` | Apache-2.0 / MIT | `[已验证]` | **A 类** | P0 能力包 `gs-game-brief-and-gdd` | **P0** |
| 玩法系统方法论（3C/手感/心流/关卡/对话/9 大品类 + GAS 四元组元模型 + 无头模拟模板） | `nexu-io/opengame`、`awesome-gamedev-agent-skills`、`GASDocumentation_Chinese`、`AutoTavern` | Apache-2.0 / 借鉴 | `[已验证]` | **A 类**（GAS/AutoTavern 为 C 类吸收） | P0 能力包 `gs-gameplay-systems-and-balance` | **P0** |
| 无 Excel 公式演算、依赖溯源与 Goal Seek 数值反推 | `haris-musa/excel-mcp-server` | MIT | `[已验证]` | **B 类** | 策划 Worker MCP 对接 + `game-config-balance` 升级 | **P1** |
| 商业级配置表强类型导出与外键校验 | `focus-creative-games/luban` | MIT | `[已验证]` | **B 类** | 外部 CLI 接入（Web TS / 未来 Unity C#） | **P2** |

---

### 3.2 领域二：参考获取与产品调研（资料搜集、视觉参考转合约、竞品拆解与复刻）

#### 关键仓库深度拆解

1. **[`nexu-io/opengame`](https://github.com/nexu-io/opengame)（`library/design/skills/` & `skills-v2/game/`）** `[2026-12-11 新星标 · Apache-2.0 · 已验证 · A 类]`
   - 本次同步发现的最大宝藏之一，直接补齐了 GameStudio 最欠缺的 **“从模糊灵感/竞品参考 → 可执行产品与视觉设计合约”** 完整方法论：
     - **`reference-design-contract`（参考转设计合约）**：输入模糊品味描述、参考截图、竞品 URL 或“做同款但不照抄”诉求，输出标准三件套——`DESIGN.md`（视觉主题、配色、字阶、间距、布局、组件、动效、语气与 **Anti-Patterns 禁忌清单**）、`design-contract.md`、`implementation-handoff.md` 及可预览 `example.html`；
     - **`research-decision-room`（证据驱动调研决策室）**：将杂乱的调研笔记、玩家评论、访谈与竞品素材收敛为**单文件交互 HTML 决策室**，强制包含「证据账本（Evidence Ledger）— 主题地图 — 置信度热力图 — 机会矩阵 — 决策备忘录 — 实验队列」，**明令禁止伪造确定性**（每条结论必须回指证据编号）；
     - **`game-original-remake`（五阶段洁净室原创复刻）**：针对“拆解爆款/参考模板 → 做出可过审、可独立发行的原创作品”，定义了严密的五阶段管线：① 隔离规格与手感对齐提取（`gameplay-spec.md`）→ ② **四轴去换皮蓝图**（题材世界观、核心视觉体系、机制微创新、资产清单 `assets.csv`）→ ③ 独立洁净室从零实现 → ④ 来源溯源清单（Provenance Manifest）与合规审计 → ⑤ 手感对齐核验与交付；
     - 辅助调研技能：`brand-extract`（从竞品/参考提取品牌色板与视觉语言）、`competitive-ads-extractor`（竞品买量/展示素材拆解）、`agent-browser`（浏览器采集参考，与本机已装 `ego-browser` 完美协同）。

2. **[`morluto/rea`](https://github.com/morluto/rea) & [`storytold/craft-anything`](https://github.com/storytold/craft-anything)** `[MIT / Apache-2.0 · 已验证 · B 类]`
   - `rea`（★496,278，MIT，**本机已安装为 `reverse-engineer-anything` Skill**）与本机已装 `reconstructing-games` Skill 结合，提供从 Web/打包游戏/客户端运行态取证拆解玩法规则与协议的能力；
   - `craft-anything`（★51,651，Apache-2.0，纯 Rust）提出了极佳的自动化竞品还原闭环：**真实检查工具采集目标应用/游戏结构与行为 → 驱动编码 Agent 洁净室重写 → 自动化逐项对比相似度并输出对齐分值 → 越界项或风格差异提交人工审批**。
   - **接入定位**：方法论先在 P0 融入调研与复刻能力包；`craft-anything` Rust CLI 作为 P1/P2 可选外部工具按需对接（先评估本地构建与 Web 游戏拆解实测表现，标 `[待验证]`）。

3. **[`VectifyAI/PageIndex`](https://github.com/VectifyAI/PageIndex)、[`Graphify-Labs/graphify`](https://github.com/Graphify-Labs/graphify)、[`colbymchenry/codegraph`](https://github.com/colbymchenry/codegraph) & [`abhigyanpatwari/GitNexus`](https://github.com/abhigyanpatwari/GitNexus)** `[MIT / Apache-2.0 / NOASSERTION · B/C 类]`
   - **长资料与知识库无向量检索（`PageIndex` · C 类内化）**：GameStudio 调研产物与策划案全部沉淀在 `docs/` Markdown 中，无需重型向量库，在 `project-knowledge-service.ts` 扫描时直接抽取 **H1–H3 标题大纲树 + 起止行号**，让调研/策划/程序 Worker 像查目录一样精准拉取目标章节，长文档读取 Token 预计降低 60–90%（P1 实施）。
   - **多模态资料与代码知识图谱（`graphify` / `codegraph` · B 类外部对接）**：`graphify`（Apache-2.0）可同时解析代码 AST、调研文档、PDF 与图像，且**每条关联边强制标注 `EXTRACTED`（实证提取）或 `INFERRED`（模型推断）**，杜绝调研综合时的黑盒臆测；`codegraph`（MIT，Rust 内核）与 `GitNexus`（注：License 为 `NOASSERTION`，接入前须人工复核条款）提供 `impact` / `detect_changes` 变更影响面查询。

4. **[`zhongerxin/Cowart`](https://github.com/zhongerxin/Cowart)、[`toeverything/AFFiNE`](https://github.com/toeverything/AFFiNE) & [`bytedance/deer-flow`](https://github.com/bytedance/deer-flow)** `[MIT / NOASSERTION · C 类]`
   - `Cowart`（tldraw 项目内持久化画布，支持红笔圈选图片/HTML 原型迭代并排对比）与 `AFFiNE`（本地优先文档+白板融合）为 GameStudio 未来 **“竞品 Moodboard 收集 + 美术/UI 截图圈选批注”** 提供精准交互蓝本；
   - `deer-flow` 的长周期深度调研子代理编排（拆分子课题并行检索 → 证据去重归并 → 结构化报告）可用于指导总控在面对大型竞品调研任务时合理拆单。

#### 领域二「参考获取 → 产品调研 → 策划立项」标准数据流

```text
制作人输入（参考图 / 竞品链接 / 玩法灵感）
  │
  ├─► [参考采集] ego-browser / webfetch / websearch / rea（实机截图与行为取证）
  │
  ├─► [产品调研] gs-product-research-and-ref-contract
  │      ├── 产出 1：docs/design/<topic>-research.md（含证据编号 + 竞品拆解矩阵）
  │      ├── 产出 2：docs/design/<topic>-decision-room.html（可选交互式证据账本/机会矩阵，右侧沙箱直接预览）
  │      └── 产出 3：docs/art/DESIGN.md（参考转设计合约：色板/字阶/布局/Anti-Patterns）
  │
  └─► [策划立项] gs-game-brief-and-gdd（继承 DESIGN.md + [locked]/[target]/[assumption] 1 页简报）
```

#### 领域二能力映射汇总表

| 能力项 | 主要来源仓库 | 协议 | 最新核验 | 分层 | 落地形态 | 目标阶段 |
| :--- | :--- | :---: | :---: | :---: | :--- | :---: |
| 参考图/链接转 `DESIGN.md` 合约 + 证据账本决策室 HTML + 四轴去换皮洁净室复刻 + 结构化调研 | `nexu-io/opengame`、`mattpocock/skills`、`storytold/craft-anything`（思路） | Apache-2.0 / MIT | `[已验证]` | **A 类** | P0 能力包 `gs-product-research-and-ref-contract` | **P0** |
| Wiki Markdown H1–H3 大纲树与按章节精准读取 | `VectifyAI/PageIndex` | MIT | `[已验证]` | **C 类**（轻量内化） | 升级 `project-knowledge-service.ts` 与 `worker_read_context` | **P1** |
| 竞品应用/游戏深度取证与相似度自动核验 | `morluto/rea`（已装）、`storytold/craft-anything` | MIT / Apache-2.0 | `[已验证]` / `craft-anything` `[待验证]` | **B 类** | 外部 CLI/Skill 按需挂载 | **P1–P2** |
| 多模态资料（代码/PDF/图像）知识图谱与影响面分析 | `Graphify-Labs/graphify`、`colbymchenry/codegraph` | Apache-2.0 / MIT | `[已验证]` | **B 类** | 本地 CLI/MCP 对接，升级 `REPO_MAP.md` | **P1** |
| 视觉参考情绪板与截图红笔圈选批注 | `zhongerxin/Cowart`、`toeverything/AFFiNE` | MIT / NOASSERTION | `[已验证]` | **C 类** | 右侧停靠栏「预览」Tab 轻量圈选批注，落盘 `docs/art/canvas/` | **P2** |

---

### 3.3 领域三：游戏资产生成（UI / 场景 / 角色 / 动画绑定 / 3D 模型 / VFX / 音频）

本领域是制作人诉求中体量最大、最容易踩“抽卡不可控 + 费用失控 + 风格割裂”坑点的核心板块。结合最新同步的 `nexu-io/opengame`、`sigee-hub/ashfox`、`gamedev-skills/awesome-gamedev-agent-skills`、`scenario-labs/skills`、`0x0funky/agent-sprite-forge` 及历史星标回扫，按 **6 大资产子类** 建立分层接入矩阵，并统一确立 **四级资产采购决策树**：

> **GameStudio 资产采购优先级决策树**（借鉴 `opengame/game-model-sourcing` + `scenario-labs/skills`）：
> 1. **Tier 0｜确定性资产即代码编译（零费用、100% Git 可审查）**：优先使用 `ashfox`（`.ashfox` 编译 GLB/建筑/九宫格 UI/像素精灵/VFX/立体声音效）、Three.js 程序化几何与纯 Shader（`rng-vfx`）、SVG/HTML/CSS UI 与 Web Audio 合成；
> 2. **Tier 1｜项目复用库与免费开源资产库（零费用、须登记授权）**：检索项目既有资产目录与 CC0 / CC-BY / MIT 开源资产包，记录 `PROVENANCE.md` 许可来源；
> 3. **Tier 2｜本地开源模型与确定性后处理（零边际 API 费用）**：如 `rembg` 去背景、`sprite-dicing` 图集压缩、本地 Blender DCC 专家脚本；
> 4. **Tier 3｜外部付费多模态 API 生成（高表现力、强制估价门禁）**：仅当 Tier 0–2 无法满足美术品质要求时触发（图像/视频/3D 网格/配音），**强制先通过决策卡向制作人汇报预估费用与数量，获批后再执行生成**。

#### 子类 1：UI 设计与生成

- **[`gamedev-skills/awesome-gamedev-agent-skills`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills)（`game-ui-ux`）** `[Apache-2.0 · A 类]`：引擎无关的游戏 HUD/菜单硬规范——锚点与容器、安全区（Safe Area）、超宽屏与竖屏手机适配、事件驱动更新（严禁每帧轮询）、界面栈流转（Title/Game/Pause/Settings/Confirm）与手柄/键盘焦点导航。
- **[`nexu-io/opengame`](https://github.com/nexu-io/opengame)（`anti-ai-slop.md` / `laws-of-ux.md` / `ui-ux-pro-max` / `frontend-design` / `image-to-code-skill` / `figma-*`）** `[Apache-2.0 · A 类 + B 类]`：
  - `anti-ai-slop.md` 将“去 AI 廉价紫蓝渐变、无层次卡片堆砌、假数据占位、低对比度灰字”等抽象审美转化为 **具体可自动检查的 Lint 规则与分级清单（七大死罪 / P1 / P2）**，可直接封装进 P0 能力包 **`gs-web-game-ui-and-anti-slop`**；
  - `figma-*` 系列技能适合 P2 对接 Figma MCP，服务有专业 UI 设计师协作的团队场景。
- **[`sigee-hub/ashfox`](https://github.com/sigee-hub/ashfox)（Sprite & 9-Slice UI Domain）** `[MIT · B 类]`：可用纯文本确定性编译像素/风格化 **九宫格（9-slice）UI 面板与图标**（含 OKLCH 色阶与法线贴图），完美解决 Web/2D 游戏 UI 切图拉伸失真问题。
- **跨引擎标准与交互参考（C 类）**：[`openchamber`](https://github.com/openchamber/openchamber)/[`orca`](https://github.com/stablyai/orca) 的预览区 **元素点选（Design Mode）** 与 [`zhongerxin/Cowart`](https://github.com/zhongerxin/Cowart) 的 **红笔圈选修改** 将在 P1–P2 升级 `ExecutionInspectorDrawer.tsx` 沙箱预览 Tab；历史星标中的 [`mikke89/RmlUi`](https://github.com/mikke89/RmlUi)（MIT，C++ HTML/CSS 游戏 UI）、[`Samsung/rlottie`](https://github.com/Samsung/rlottie)（Lottie 矢量动效）、[`sammycage/lunasvg`](https://github.com/sammycage/lunasvg)（MIT，SVG 渲染）为未来跨引擎 UI 动效导出提供统一标准参考（Web 端天然支持 HTML/CSS/SVG/Lottie，可与未来原生引擎对齐）。

#### 子类 2：游戏场景与世界构建

- **[`gamedev-skills/awesome-gamedev-agent-skills`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills)（`threejs-scene-setup` / `threejs-materials-lighting` / `procedural-gen` / `level-design`）** `[Apache-2.0 · A 类]`：直接服务 `engine=web` 2D/3D 场景搭建、光照材质配置与程序化关卡布局，纳入 P0 资产起步包。
- **[`sigee-hub/ashfox`](https://github.com/sigee-hub/ashfox)（`Structure` + `Tile` 域）** `[MIT · B 类]`：用 `.ashfox` 源码确定性编译**参数化模块化建筑（含室内、屋顶、剖面视图、区域与灯光元数据 `.structure.json`）**以及**无缝地形地砖（Seamless Terrain Tiles + 法线贴图）**，直接输出 `GLB (MSFT_lod)` + `Three.js SDK`（P1 接入 CLI）。
- **[`scenario-labs/skills`](https://github.com/scenario-labs/skills)（本地 Blender 场景组 + 云端天空盒/3D 世界组）** `[MIT · B 类]`：
  - 本地零云端费用：`scenario-blender-blockout`（白盒关卡搭建）、`scenario-blender-geometry-nodes`（程序化几何场景）、`scenario-blender-lighting-rendering`；
  - 云端付费 API（P2，需消费前估价）：`scenario-skyboxes`（360° 全景天空盒）、`scenario-3d-worlds`、`scenario-walkable-room`、`scenario-textures`（无缝 PBR 贴图）。
- **场景编辑与渲染管线参考（C 类）**：历史星标回扫发现的 [`playcanvas/editor`](https://github.com/playcanvas/editor)（MIT，TypeScript，浏览器端 WebGL/WebGPU 视觉场景编辑器）为 GameStudio 远期在右侧停靠栏或独立视图提供轻量 3D 场景参数微调提供了标杆参考；[`bababuyyy/unity-isometric-pixel-pipeline`](https://github.com/bababuyyy/unity-isometric-pixel-pipeline)（MIT）为等距像素风游戏场景渲染提供管线借鉴。

#### 子类 3：角色与 2D 精灵资产

- **[`gamedev-skills/awesome-gamedev-agent-skills`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills)（`create-game-assets`）** `[Apache-2.0 · A 类]`：确立“视觉靶标锁定 → 资产家族批量生成 → 确定性归一化（去伪透明、统一像素密度/锚点）→ 许可与 AI 披露审计”工业化规范，直接纳入 P0。
- **[`0x0funky/agent-sprite-forge`](https://github.com/0x0funky/agent-sprite-forge) + [`danielgatis/rembg`](https://github.com/danielgatis/rembg) + [`elringus/sprite-dicing`](https://github.com/elringus/sprite-dicing)** `[MIT · B 类]`：
  - 结合 `opengame/game-2d-animation.md` 与 `agent-sprite-forge` 形成 **2D 角色精灵工业化黄金管线**（彻底解决逐帧生图轮廓闪烁“Boiling”与走路滑步问题）：
    1. 生成并由制作人审批 **1 张标准关键帧主图（Key-Pose）**；
    2. 按动作（Idle/Run/Attack/Hit）各生成 1 段首帧锁定的短动作视频；
    3. 本地确定性脚本后处理：`rembg` 软抠图去背景 → 质心/脚底对齐 → 实测首尾帧循环裁剪 → 按触地脚位移校正播放速率防滑步 → 锁色板归一化 → `sprite-dicing`（Rust 无损图集压缩，历史星标回扫确认，★1,548，MIT）导出引擎精灵表与 JSON 帧元数据。
  - **接入阶段**：P0 先沉淀“主图审批→动作规范→精灵表契约”规范；P1 封装本地 `rembg` + Python/Node 切帧归一化 CLI 与付费视频 API 估价门禁。
- **[`scenario-labs/skills`](https://github.com/scenario-labs/skills)（角色一致性组）** `[MIT · B 类]`：`scenario-consistency`、`scenario-identity-library`、`scenario-multi-reference`、`scenario-side-view-game-kit` 提供跨多姿势/多立绘的角色面部与服装一致性方案，适合 P2 接入统一资产网关。

#### 子类 4：动画绑定（2D & 3D Rigging / Animation）

- **[`sigee-hub/ashfox`](https://github.com/sigee-hub/ashfox)（`Model` 域骨骼与硬门禁）** `[MIT · B 类]`：
  - 支持在 `.ashfox` 中编写 **Articulated Skeletons（关节骨骼）+ 程序化动作 + `.hooks.json` 武器/特效挂点与碰撞体**；
  - 其独创的确定性几何与绑定门禁极具工程价值：**强制 `0.15u` OBB 部件连通性门禁（杜绝浮空断肢）**、**规范手部握持对齐校验**、**面部表情遮罩悬伸门禁（`<= 0.5u`）**，输出带 `MSFT_lod`（LOD0–2）的 `GLB` 与 Three.js/Unity/Godot SDK。
- **[`nexu-io/opengame`](https://github.com/nexu-io/opengame)（`game-3d-animation.md` & `game-procedural-animation.md`）** `[Apache-2.0 · A 类]`：
  - 针对浏览器 Three.js + GLB 确立了 **零 CDN 3D 运行时工具包约定、不可违背的 3D 人形运动学契约（朝向/高度/脚底归零/骨骼命名）、按屏幕占比分级控制面数预算，以及 GLB 集成前自动化校验门禁**；同时提供零骨骼依赖的程序化弹簧/摆动动画配方，直接纳入 P0 资产起步包。
- **[`scenario-labs/skills`](https://github.com/scenario-labs/skills)（Blender 骨骼与动作组）** `[MIT · B 类]`：`scenario-blender-rigging`、`scenario-blender-animation`、`scenario-blender-2d-animation`、`scenario-video-to-motion`、`scenario-motion-loops`，作为 P2 本地 Blender DCC 专家工具链对接。
- **[`canitcode/video2rig`](https://github.com/canitcode/video2rig) & [`HumanAIGC/AnimateAnyone`](https://github.com/HumanAIGC/AnimateAnyone) & [`tweenjs/tween.js`](https://github.com/tweenjs/tween.js)** `[AGPL-3.0 / Apache-2.0 / NOASSERTION · C 类]`：
  - `video2rig`（AGPL-3.0，**严禁复制源码，仅思路借鉴**）验证了一条极具前景的低门槛 3D 动作生产思路：**先用自有 3D 模型渲染双视角首帧 → 图生视频驱动动作 → 反向拟合为可编辑的 Blender 骨骼 Action（并同步追踪手持武器/道具刚体）**，远期可指导自研 Blender 动作拟合脚本；
  - `AnimateAnyone` 作 2D 角色动作驱动技术对照；`tween.js` 作 Web UI/2D 补间动效常用标准库参考。

#### 子类 5：3D 模型生成与程序化编译

- **确定性编译优先（B 类 · P1）**：[`sigee-hub/ashfox`](https://github.com/sigee-hub/ashfox)（MIT，Node 24+，单命令 `ashfox check` / `ashfox build --sdk three --json` / `ashfox render` 无头预览，自带 **211 个内置标准库模块 `std/`**，如 `biped`、道具、建筑），非常适合作为 `engine=web` 3D 原型（Three.js）的首选程序化 3D 模型管线。
- **免费道具套件与开源采购（A 类 · P0）**：[`nexu-io/opengame`](https://github.com/nexu-io/opengame) 的 `game-model-sourcing.md` + `opengame-prop-kit` 规范，配合 `awesome-gamedev-agent-skills` 的 `threejs-gltf-loading`，固化 GLB 加载、压缩与尺寸归一化标准。
- **云端 AI 3D 网格与本地 Blender 精修（B 类 · P2）**：[`scenario-labs/skills`](https://github.com/scenario-labs/skills) 的云端组（`scenario-3d`、`scenario-meshy`、`scenario-rodin`、`scenario-sparc3d`）与本地 Blender 精修组（`scenario-blender-hard-surface`、`sculpting`、`retopology`、`uv-baking`、`texturing-shading`、`export`），统一收口在借鉴 [`genex-games/genex-desktop`](https://github.com/genex-games/genex-desktop)（`Genex Tools`）设计的 `Asset Gateway` 后端门面下，屏蔽供应商差异并实施消费前估价。

#### 子类 6：VFX 特效与音频资产

- **Web 3D/2D 程序化 VFX（A 类 · P0）**：[`MRRengi/rng-vfx`](https://github.com/MRRengi/rng-vfx)（MIT）覆盖 6 种画风 × Three.js/Unity/UE 纯 Shader 特效规范与盲测 A/B 验证法，零外部二进制依赖，直接融入 P0 Web 资产包。
- **独立特效引擎与盲审管线（B 类 · P1–P2）**：[`kanaworksai-hue/effekseer-vfx-skill`](https://github.com/kanaworksai-hue/effekseer-vfx-skill)（MIT）+ [`effekseer/Effekseer`](https://github.com/effekseer/Effekseer)（MIT，历史星标确认），支持代码配方编译为 Effekseer 特效并连拍胶片（Filmstrip）交独立盲审；[`sigee-hub/ashfox`](https://github.com/sigee-hub/ashfox) 亦内置几何/体素 VFX GLB 编译。
- **零依赖 Web Audio 与 DSP 音效（A 类 · P0 + B 类 · P1–P2）**：
  - P0 直接吸收 `opengame/game-audio.md` 与 `awesome-gamedev/audio-design`，在 Web 游戏内通过 **Web Audio API 程序化合成** 点击/打击/收集/警示音效，实现零外链、零版权风险、秒级可听；
  - P1 引入 `sigee-hub/ashfox` 的 **多声道真立体声 DSP 合成器**（内置心理声学 FFT 频谱校验，直接编译无缝循环 `WAV/OGG`）；
  - P2 通过 `Asset Gateway` 按需对接 `scenario-audio` / `scenario-elevenlabs` / `minimax-music`（带消费前估价确认）。

#### 领域三资产管线全景映射表

| 资产子类 | 核心来源仓库 | 协议 | 最新核验 | 分层 | 依赖与成本特征 | 目标阶段 |
| :--- | :--- | :---: | :---: | :---: | :--- | :---: |
| **UI 设计与生成** | `awesome-gamedev/game-ui-ux`、`opengame/anti-ai-slop` & `laws-of-ux` | Apache-2.0 | `[已验证]` | **A 类** | 零外部费用，纯规范 + Lint 规则 | **P0** |
| **Web 场景/3D/2D/VFX/音频起步规范** | `awesome-gamedev/create-game-assets` & `web-engines/*`、`opengame/game-model-sourcing` & `game-3d-animation` & `game-audio`、`MRRengi/rng-vfx` | Apache-2.0 / MIT | `[已验证]` | **A 类** | 零外部费用，Three.js/Phaser/Canvas/Web Audio 直接闭环 | **P0** |
| **确定性资产即代码编译（3D 骨骼/建筑/九宫格 UI/精灵/VFX/DSP 音效）** | `sigee-hub/ashfox`（v2.0.1，211 `std/`） | MIT | `[已验证]`（Node 24+ 运行环境 `[待验证]`） | **B 类** | 零外部 API 费用，需本机 Node 24+ CLI | **P1** |
| **2D 角色精灵去滑步动画与图集压缩链** | `0x0funky/agent-sprite-forge`、`danielgatis/rembg`、`elringus/sprite-dicing`、`opengame/game-2d-animation` | MIT / Apache-2.0 | `[已验证]` | **B 类** | 本地 Python/Rust 后处理免费；动作视频生成走估价门禁 | **P1** |
| **本地 Blender DCC 精修/骨骼绑定专家包** | `scenario-labs/skills`（`skills/dcc/blender/*` 15 件套） | MIT | `[已验证]` | **B 类** | 零云端 API 费用，需本机安装 Blender | **P2** |
| **云端多模态生成网关（3D 网格/天空盒/一致性立绘/语音音乐）** | `scenario-labs/skills`（云端组）、`genex-games/genex-desktop`（架构借鉴） | MIT | `[已验证]` | **B 类**（网关自研） | 付费 API Key，强制「消费前估价确认卡」 | **P2** |
| **双视角视频拟合 3D 骨骼动作** | `canitcode/video2rig` | **AGPL-3.0** | `[已验证]` | **C 类** | **严禁复制源码**，仅借鉴拟合流程设计 | **P2（参考）** |
| **交互式场景编辑与 UI 圈选批注** | `playcanvas/editor`、`zhongerxin/Cowart`、`openchamber`/`orca`（Design Mode） | MIT | `[已验证]` | **C 类** | 内化至右侧停靠栏，严守 `340..680px` 布局约束 | **P1–P2** |

---

### 3.4 领域四：其他高价值可借鉴能力（能力中心架构、本地推理、上下文治理、盲审评测与多引擎/发行生态）

本次针对 2026-12-10/11 新增星标及全量 673 仓的深度盘点，筛选出以下对 GameStudio 长期竞争力具有直接杠杆效应的五组能力：

1. **声明式统一能力中心与无头自动试玩契约（[`nexu-io/opengame`](https://github.com/nexu-io/opengame) · 2026-12-11 新星标 · Apache-2.0 · C 类内化 + A/B 类复用）**
   - **Unified Capability Center（`docs/capability-center.md`）**：单一声明式注册表同时驱动 GUI 菜单、HTTP `/api/capabilities` 与 **4 个 MCP Meta-Tools**（`capability_discover`、`capability_run`、`job_manage`、`asset_manage`），实测能力数从 `14 → 60` 时 **Turn-0 静态上下文零膨胀**，并原生支持热插拔专用模型、本地确定性脚本、两步软废弃与实时报价（`pricing-first`）。这是 GameStudio `SkillService` + `packages/studio-mcp` 向平台化能力中心演进的最佳架构蓝本（P2 升级）。
   - **无头自动试玩契约（`window.__omGame`）**：约定所有 Web 游戏暴露轻量状态钩子（当前阶段 `phase`、玩家坐标/生命/分数、确定性步进与输入接口），让服务端/QA Worker 用 Playwright 执行真实无头操作试玩、覆盖率检查与封面截图采集，彻底告别“只截一张首屏图就算验收”。**P0 先定义 GameStudio 版轻量契约 `window.__gsGame` 写入 QA 能力包规范，P1 接入服务端自动试玩脚本**。
   - **多平台发布与试玩广告导出包（`skills-v2/publish/*` · B 类 · P2）**：涵盖 TapTap H5、微信/抖音小游戏、小红书、CrazyGames、itch.io 与 9 大广告平台 9:16 Playable Ads 适配清单，为 GameStudio 未来从“能玩原型”迈向“可商业发行”铺路。

2. **Apple Silicon 本地零费用大模型推理底座（[`magnitudedev/magnitude`](https://github.com/magnitudedev/magnitude) · 2026-12-10 新星标 · Apache-2.0 · B 类 · P2）**
   - Rust 编写的开源推理引擎（★17,182），核心突破在于将大模型参数跨 **GPU + RAM + SSD 分层卸载调度**，使大尺寸开源模型可在普通 Apple Silicon Mac（与 GameStudio 外置高速盘环境高度契合）上运行，且提供一键对接 OpenCode / Pi 等本地 Agent 的标准端点。
   - **GameStudio 接入价值**：在 `AcpProviderRegistry` / 7 类 `taskType` 路由中，未来可将 `magnitude` 作为 **本地零边际成本的 T1 / 离线执行器选项**（负责 `docs_ops`、批量摘要压缩、轻量代码初审、离线原型草稿），显著降低高频后台任务对云端订阅额度的消耗（具体吞吐与外置 SSD I/O 实测表现标 `[待验证]`）。

3. **工具输出沙箱隔离、可逆增量压缩与代码影响图谱（`context-mode` / `billion-context` / `codegraph` / `graphify` / `GitNexus`）**
   - 继承 `docs/tech/github-stars-ai-dev-research-v1.md` 核心结论并与当前架构对齐：
     - **工具日志 FTS5 隔离**：P1 直接基于 `apps/server` 已内置的 `better-sqlite3` FTS5 能力内化自研（规避 `mksglu/context-mode` 自定义 `NOASSERTION` License 风险），将构建/测试/Worker 实时长日志隔离索引并按需切片；
     - **可逆增量分层压缩**：借鉴 `ranxianglei/billion-context` 与 `dcp`（AGPL-3.0 仅借鉴思路），升级 `durable-execution-service.ts` 的 `compactProjectHistory`，保留原始只追加历史、保护总控热会话 Prefix Cache（96–99%）；
     - **AST 影响面图谱**：P1 试点接入 `colbymchenry/codegraph`（MIT）或 `Graphify-Labs/graphify`（Apache-2.0）为 `REPO_MAP.md` 补充符号依赖与改动影响面（`impact`/`detect_changes`）。

4. **确定性工程门禁、作者不自评盲审与 `StudioBench` 回归飞轮（`ub-mode` / `effekseer-vfx-skill` / `rng-vfx` / `ECC` / `AutoTavern` / `Codewhale`）**
   - **P0 落地规范**：封装 `gs-game-qa-blind-review-and-gate` 能力包，落地「**作者不自评**」（验收 Worker 不沿用编码上下文，仅凭 Rubric + Diff/运行截图 + 门禁回执打分）与 `ub-mode` 工程纪律（先 Make it Work 再 Make it Right、边界/幂等/行为测试优先）；
   - **P1 落地工程化**：在 `MergeQueueService` 生成 `Codewhale` 式 **Verifiable Session Receipt（JSON 防篡改交付回执）**；借鉴 `ECC` AgentShield 在自进化提案（`/api/projects/:projectId/evolution/reflect`）入库前执行 Skill 静态安全扫描（防提示注入与越权命令）；
   - **P2 落地评测飞轮**：沉淀 20–50 个黄金工单快照构建 `StudioBench`，结合 `opengame/docs/skill-behavior-evaluation.md` 与 `rng-vfx` 盲测 A/B 法，任何能力包升级须跑通对比回归方可转正。

5. **工作台体验增强与多引擎 CLI-First 桥接（`openchamber` / `orca` / `t3code` / `hapi` / `cc-switch` / `oh-my-opencode-dashboard` / `ucp` / `AIBridge` / `cocos-cli` / `Concat`）**
   - **工作台交互（C 类 · P1–P2，严守 `CONSTRAINTS.md`）**：右侧停靠检查栏（`340..680px`，非遮挡）增补 Changes Walkthrough、行级批注回流、Preview 元素点选与近 5 分钟工具频次火花线；等待人工确认提示音开关统一收口于 `StudioSettingsView.tsx`「常规与外观」（绝不散落左下角页脚）；`AcpProviderRegistry` 扩展 Claude Code / Codex；`apps/mobile` 聚焦离桌一键审批与语音下达需求；
   - **多引擎桥接（B 类 · P2）**：当 GameStudio 从 `engine=web` 拓展至 `engine=unity` / `godot` / `cocos` 时，遵循 **CLI-First 范式**（优先采用 `unity-control-protocol` 的单二进制 `--json` + 单行状态回执 + 截图录屏，配合 `AIBridge` 的 Play Mode 输入模拟与真机日志采样，以及 `CoplayDev/unity-mcp`、`IvanMurzak/Unity-MCP`、`cocos/cocos-cli`）；
   - **宣传视频与演示剪辑参考（C 类）**：2026-12-07 新收藏的 [`jub0t/Concat`](https://github.com/jub0t/Concat)（AGPL-3.0，Rust 开源剪映替代品，严禁复制源码）与 `opengame/skills-v2/video/` 为未来游戏录屏剪辑与宣发短片工作流提供方向参考。

---

## 四、GameStudio 能力接入总体技术架构设计

### 4.1 三层解耦能力接入模型

为确保接入 20–60+ 能力包后依然保持 **低上下文开销、高确定性、零架构侵入**，设计如下三层解耦模型，直接复用 GameStudio 现行核心服务：

```text
┌────────────────────────────────────────────────────────────────────────────┐
│ Layer 0 · 知识与方法层（Skill Pack · 复用 SkillService + local-skill-scanner）│
│  • 形态：.agents/skills/<slug>/SKILL.md + Studio 种子包（seed-presets.ts）  │
│  • 路由：Engine(web/unity/...) × TaskType(7类) × Genre → 精准选 Top 2–4    │
│  • 注入：L0 索引摘要 → L1 精简契约(checklist/outputs/toolScripts)           │
│          → L2 按需读取物化文件 .gamestudio/skills/<slug>/SKILL.md          │
├────────────────────────────────────────────────────────────────────────────┤
│ Layer 1 · 确定性执行层（CLI-First + 统一能力网关）                          │
│  • 轻量确定性工具（P0/P1）：单命令 CLI/脚本绑定至 skill.toolScripts          │
│    约定：统一 --json 输出 + 标准退出码 + 单行状态摘要（借鉴 ucp）            │
│    例：ashfox / rembg / sprite-dicing / excel-mcp / playwright-playtest    │
│  • 重型与付费外部能力（P2）：Unified Capability Center（借鉴 opengame）      │
│    4 个 MCP Meta-Tools（discover / run / job / asset），零 Turn-0 膨胀     │
│    强制前置「消费前估价确认卡」联动 studio_settings.dailyBudgetUsd          │
├────────────────────────────────────────────────────────────────────────────┤
│ Layer 2 · 质量门禁与受控自进化层（Gate + Blind Review + A/B Eval）           │
│  • 0-Token 快速门禁：.gamestudio/gate.json（单条 <= 30s）                   │
│  • 独立上下文盲审：验收 Worker 仅见 Rubric + Diff/运行截图 + Session Receipt│
│  • 安全与效果准入：AgentShield 规则扫描 + Skill A/B 行为回归 + 健康度衰变    │
└────────────────────────────────────────────────────────────────────────────┘
```

### 4.2 协议合规、安全与运行环境红线（Gatekeeping Matrix）

所有外部仓库在进入实施工单前，必须通过以下四道准入校验：

| 审查维度 | 明确允许（白名单） | 严格禁止 / 隔离（红线） |
| :--- | :--- | :--- |
| **开源协议合规** | `MIT`、`Apache-2.0`、`BSD-3-Clause`、`ISC`、`CC0`（可封装集成、改写 Skill 或作为外部依赖调用，须保留上游归属与许可证声明） | **AGPL-3.0**（`canitcode/video2rig`、`tiann/hapi`、`Tarquinen/opencode-dynamic-context-pruning`、`jub0t/Concat`）、**无 LICENSE 文件**（`BillEliot/GASDocumentation_Chinese`、`oh-my-opencode-dashboard`）及 **未确认自定义协议（`NOASSERTION`）**（`GitNexus`、`context-mode`、`billion-context`、`AFFiNE`）严禁复制源码进仓，仅限洁净室方法论借鉴或在人工复核协议后作为可选外部独立工具使用 |
| **账号与供应链安全** | 本机合法登录的官方订阅 CLI（通过 `AcpProviderRegistry` 驱动）与用户自有官方 API Key（BYOK） | 严禁集成任何订阅中转/非官方 OAuth 破解插件（`Wei-Shaw/sub2api`、`NoeFabris/opencode-antigravity-auth`、`jenslys/opencode-gemini-auth`）；严禁安装含加密代币推广的低信誉仓（`MattMagg/claude-mem`） |
| **成本与预算安全** | Tier 0 确定性代码编译与 Tier 1 开源资源免批直行；付费多模态 API 须显式触发「消费前估价确认卡」 | 严禁 Worker 在未经制作人确认的情况下静默调用按次计费的视频/3D/高频生图 API 或突破 `dailyBudgetUsd` |
| **GameStudio 工程硬约束** | 严格遵循 `docs/_ledger/CONSTRAINTS.md`：外置盘 `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio`、`STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData`、过程产物落 `/Volumes/FData/GameStudio/artifacts/`；UI 改动严守三栏几何与 `--gs-*` 令牌；所有代码变更严格 TDD；Superintend 总控严禁越界产出方案 | 严禁向系统盘 `/tmp` 写入构建/模型/媒体缓存；严禁破坏 `project-knowledge-service.ts` 的 APFS `(stat.dev, stat.ino)` + 大小写无关双重去重；严禁向 `docs/superpowers/*` 写入现行规范或篡改 `CONSTRAINTS.md` |

### 4.3 与现有 GameStudio 代码模块的对接边界

后续实施工单按以下精确接口边界渐进演进，保证每一阶段都可独立验收、随时回滚：

| GameStudio 模块 | P0 对接内容 | P1–P2 对接内容 | 禁止破坏的契约 |
| :--- | :--- | :--- | :--- |
| `.agents/skills/` & `apps/server/src/services/seed-presets.ts` | 新增 6 个 `engine=web` 创作域 P0 能力包（带完整 `checklist`/`expectedOutputs`/`tags`） | 扩展 `toolScripts` 绑定 `ashfox`/`rembg`/`excel-mcp`/无头试玩脚本 | 保持既有 6 个内置包 ID/slug 幂等不覆盖用户自定义修改 |
| `apps/server/src/services/local-skill-scanner.ts` | 扩展 Frontmatter 解析支持可选 `engines`、`task_types`、`genres`、`license` 元数据标签 | 增加 Skill 静态安全扫描（类 AgentShield）与外部 CLI 可用性探测 | 保持向后兼容（无扩展字段的旧 `SKILL.md` 正常扫描） |
| `apps/server/src/services/routing-and-skills-service.ts` | 升级 `selectSkillsForCoordinator`：按 `project.engine` + 7 类 `taskType` + 品类标签精准筛选 Top 2–4 核心能力包 | 接入 `StudioBench` 指标采集与 Skill 健康度自动降权 | 不影响 `resolveWorkerRouting` 7 类任务 CLI/模型路由优先级 |
| `apps/server/src/services/project-knowledge-service.ts` | 本阶段零改动（新增规划文档直接遵循现有 Frontmatter 规范被自动索引） | P1 增加 Markdown H1–H3 标题大纲树提取与按章节切片读取 | **严禁破坏 APFS `(stat.dev, stat.ino)` 与大小写无关双重去重** |
| `apps/server/src/services/starter-game-generator.ts` | P0 仅通过能力包约定 `window.__gsGame` 契约 | P1 为 6 大起步 Web 模板内置轻量 `window.__gsGame` 状态钩子 | 保持单文件自包含、零外网 CDN 可在右侧沙箱即开即玩 |
| `apps/web/src/components/CapabilitiesView.tsx` & `ExecutionInspectorDrawer.tsx` | 展示能力包来源、协议标签、适用引擎/任务类型与启停状态 | P1–P2 增加消费前估价卡、Changes Walkthrough、Preview 点选与火花线 | 严守三栏 `252px` + 右停靠 `340..680px` 无遮挡 + `--gs-*` 令牌 |

---

## 五、分批落地优先级路线图（P0 → P1 → P2）

### 阶段 P0（第 1–2 周）：首批立即可交付试用的 6 大核心能力包 + 精准路由器

- **核心目标**：以 **最小改造成本（零新增重型外部服务、零付费 API 强制依赖）**，一次性补齐制作人点名的全部 4 大创作领域短板，让制作人立即在 `engine=web` 游戏项目上试用完整闭环（参考调研 → 1 页策划简报 → 系统数值设计 → 防廉价感 UI → 确定性/程序化 Web 资产 → 独立盲审 QA），并在试用中快速迭代。
- **交付清单**（详见第六节工程级规格）：
  1. `gs-game-brief-and-gdd`（领域 1：策划案撰写与活文档同步）
  2. `gs-gameplay-systems-and-balance`（领域 1：玩法系统、3C/手感/GAS 元模型与无头平衡仿真）
  3. `gs-product-research-and-ref-contract`（领域 2：产品调研证据室、参考转 `DESIGN.md` 合约与洁净室复刻）
  4. `gs-web-game-ui-and-anti-slop`（领域 3：游戏 UI 规范、安全区与反 AI 廉价感 Lint）
  5. `gs-web-asset-pipeline-starter`（领域 3：Web 2D/3D/Shader 特效/Web Audio 资产起步管线与选型铁律）
  6. `gs-game-qa-blind-review-and-gate`（领域 4：独立盲审 QA Rubric、`window.__gsGame` 试玩契约与门禁纪律）
  7. 配套轻量增强 **`skill-router-v1`**（`local-skill-scanner.ts` + `routing-and-skills-service.ts` 按引擎/任务类型 Top 2–4 精准路由 + 能力视图来源/协议展示）
- **预估工作量**：**S–M（共 5–7 人日，可拆为 2–3 个并行/串行实施工单）**。

### 阶段 P1（第 3–6 周）：确定性外部工具对接、资产自动化流水线与评测/上下文内核升级

- **核心目标**：把 P0 的纯规范能力包升级为 **“带确定性本地工具执行（`toolScripts` / MCP）”的生产级管线**，同步落地上下文瘦身与防篡改交付存证。
- **核心交付项**：
  1. **Assets-as-Code 确定性编译接入**：验证并接入 `sigee-hub/ashfox` CLI（Node 24+ 环境校验），在 `engine=web` 样板工程跑通 `.ashfox` → GLB（含骨骼与 `.hooks.json`）/ 9-Slice UI / 精灵 / VFX / 立体声 WAV 编译与 Three.js 预览。
  2. **2D 精灵动画与抠图后处理链**：封装 `rembg` + `sprite-dicing` + `agent-sprite-forge` 确定性切帧/防滑步脚本，配套「主图审批 → 动作视频估价确认 → 确定性导出」两段式工作流。
  3. **策划数值演算 MCP 对接**：接入 `haris-musa/excel-mcp-server` 升级 `game-config-balance`，支持无 Excel 环境的公式校验、依赖溯源与 Goal Seek 反推。
  4. **无头自动试玩与防篡改证据链**：在 `starter-game-generator.ts` 内置 `window.__gsGame` 状态钩子 + Playwright 冒烟脚本；在 `MergeQueueService` 生成 `Session Receipt` JSON；实现真正独立上下文的 QA 盲审工单流。
  5. **上下文工程与知识库升级**：在 `project-knowledge-service.ts` 落地 `PageIndex` 式 Markdown H1–H3 标题大纲树与按章节切片读取；复用 `better-sqlite3` FTS5 实现工具长日志沙箱隔离；升级 `compactProjectHistory` 为可逆增量分层压缩；试点 `codegraph`/`graphify` 增强 `REPO_MAP.md` 影响面分析。
  6. **工作台体验与费用门禁**：在 `ExecutionInspectorDrawer.tsx`（严守停靠区）落地「消费前估价确认卡」、Changes Walkthrough、行级 Diff 批注回流、Preview 元素点选与近 5 分钟工具频次火花线；将等待人工提示音开关纳入 `StudioSettingsView.tsx`「常规与外观」。
- **预估工作量**：**M（3–4 周，按子系统拆分为独立工单）**。

### 阶段 P2（第 7–12 周+）：统一能力中心平台化、重型 DCC/多模态网关、本地推理与多引擎跃迁

- **核心目标**：支撑能力包规模化扩展（60+ 能力）、高精 3D/美术商业级生产、低成本本地推理与跨引擎/跨平台发行。
- **核心交付项**：
  1. **Unified Capability Center（4 Meta-Tools）**：借鉴 `nexu-io/opengame` 在 `packages/studio-mcp` 与服务端落地统一声明式能力中心（`discover`/`run`/`job`/`asset`），实现 60+ 能力零静态上下文膨胀，并统一承载 **Asset Gateway**（路由 Tripo/Meshy/Rodin/Seedream/ElevenLabs 等外部多模态供应商 + 预算硬上限）。
  2. **本地 Blender DCC 15 件套与 3D 动作管线**：引入 `scenario-labs/skills` 的本地 `skills/dcc/blender/*` 专家组，并参考 `video2rig` 思路探索洁净室自研双视角视频拟合骨骼动作流程。
  3. **本地 Apple Silicon 推理接入**：实测并接入 `magnitudedev/magnitude` 作为可选 T1/离线执行器，分担 `docs_ops`/压缩/初审流量，降低云端订阅消耗。
  4. **`StudioBench` 黄金回归与受控自进化闭环**：沉淀 20–50 个真实工单快照集，接入 `/api/projects/:projectId/evolution/reflect` 与 `AgentShield` 安全扫描，所有 Skill/Prompt 进化须通过 A/B 回归方可转正。
  5. **多引擎 CLI-First 扩展与多平台发行包**：从 `engine=web` 拓展至 `engine=unity`/`godot`/`cocos`（采用 `ucp` CLI-First + `AIBridge` 全闭环验收 + `luban` 导表）；按需接入 `opengame/skills-v2/publish/*` 支持 TapTap/微信小游戏/itch.io/Playable Ads 打包发布；视需要落地 `docs/art/canvas/` 轻量截图圈改能力与 `apps/mobile` 离桌一键审批伴侣。
- **预估工作量**：**L（6–10 周，随业务里程碑滚动立项）**。

---

## 六、首批（P0）能力包范围定义、实施拆单建议与可量化验收标准

> 本节为 **后续 P0 实施工单的直接输入规格**。所有 P0 能力包均严格限定在 **A 类（MIT/Apache-2.0 授权清晰或洁净室原创沉淀、纯 Skill + 轻量本地校验脚本、零付费 API 强依赖）**，可直接写入仓库能力包目录并同步为 Studio 内置种子，交付制作人在 `engine=web` 游戏项目上立即可用、可测、可迭代。

### 6.1 首批 6 个 P0 能力包规格卡

#### 能力包 1：`gs-game-brief-and-gdd`（领域一：游戏策划案撰写与活文档同步）

- **所属分类与适用路由**：`category: "design"` ｜ `engines: ["web", "unity", "godot", "custom"]` ｜ `taskTypes: ["design"]`
- **借鉴来源与合规**：融合 `nexu-io/opengame`（`game-brief.md`，Apache-2.0）、`gamedev-skills/awesome-gamedev-agent-skills`（`game-docs`，Apache-2.0）、`mattpocock/skills`（`grill-me` / `to-spec`，MIT）
- **核心能力定义**：
  1. **极简立项拷问**：需求模糊时，一次最多聚焦 3 个关键体验/约束问题收口，避免反复来回；
  2. **1 页核心简报标准**：产出 `docs/design/GDD.md`（≤ 1 页核心骨架）+ 按特性拆分的短文档 `docs/design/feat-<slug>.md`，只写可观测玩家体验、核心循环、数值阈值、硬不变量与验收条件；
  3. **三态需求标记法**：强制为每条需求标注 `[locked]`（制作人锁定）、`[target]`（预期体验目标）或 `[assumption]`（AI 暂定假设），制作人一眼可见哪些可改、哪些锁死；
  4. **活文档同步纪律**：任何玩法/数值代码修改后原地同步更新对应短文档数值表，杜绝文档与代码漂移，并强制填写规范 YAML Frontmatter（`status`/`version`/`supersedes`/`superseded_by`）。
- **检查点（`checklist`）**：
  - [ ] 是否明确区分 `[locked]` / `[target]` / `[assumption]` 三态需求？
  - [ ] 是否包含核心循环（Core Loop）、胜负条件、边界/失败兜底与可量化验收标准？
  - [ ] 所有文档是否落在 `docs/design/` 且符合 YAML Frontmatter 规范？
- **预期产出（`expectedOutputs`）**：`docs/design/GDD.md`、特性短案 `docs/design/feat-*.md`、变更影响清单。

#### 能力包 2：`gs-gameplay-systems-and-balance`（领域一：玩法系统设计与数值平衡方法论）

- **所属分类与适用路由**：`category: "design"` ｜ `engines: ["web", "unity", "godot"]` ｜ `taskTypes: ["design", "coding"]`
- **借鉴来源与合规**：融合 `nexu-io/opengame`（`game-3c-modules` / `game-feel-craft` / `game-flow` / `game-genres`，Apache-2.0）、`awesome-gamedev-agent-skills`（`genres/*` 9 大品类 + `level-design` / `dialogue-systems` / `procedural-gen`，Apache-2.0），并洁净室吸收 `GAS` 四元组与 `AutoTavern` 无头平衡模拟方法（C 类思路转化）
- **核心能力定义**：
  1. **品类正宗性锚点库**：内置适配 GameStudio `starter-game-generator` 6 大品类（塔防、肉鸽、卡牌、消除、剧情冒险、沙盒）及扩展 3 品类（RPG、平台跳跃、生存建造）的核心机制检查表；
  2. **3C 与游戏手感量化清单**：强制定义操控响应（输入缓冲/土狼时间）、镜头规则、受击顿帧/微震/音画反馈参数；
  3. **技能/属性/Buff 统一元模型（GAS 轻量 Web 版）**：以引擎无关 JSON/TS 结构定义 `Attribute`（基础值/修改器）、`Effect`（即时/周期/堆叠）、`Ability`（冷却/消耗/打断）、`Tag`（互斥与免疫标签）；
  4. **无头平衡仿真约束**：要求核心战斗/经济/关卡逻辑与渲染解耦，附带可在 Node.js 1 秒内跑 200–1,000 局固定种子的纯逻辑平衡验证脚本（`scripts/sim-balance.mjs`），输出胜率、平均通关时长、经济曲线与死局率。
- **检查点（`checklist`）**：
  - [ ] 核心系统是否完成 3C 与手感参数量化定义？
  - [ ] 技能/数值结构是否独立于渲染层，可由纯数据 JSON/TS 驱动？
  - [ ] 是否提供并运行了确定性无头数值模拟脚本且无明显数值崩坏/死局？
- **预期产出（`expectedOutputs`）**：`docs/design/systems-<slug>.md`、纯数据配置 `config/*.json`、无头平衡模拟报告。

#### 能力包 3：`gs-product-research-and-ref-contract`（领域二：产品竞品调研与参考转设计合约）

- **所属分类与适用路由**：`category: "design"` ｜ `engines: ["web", "unity", "godot", "custom"]` ｜ `taskTypes: ["design", "docs_ops"]`
- **借鉴来源与合规**：融合 `nexu-io/opengame`（`reference-design-contract` / `research-decision-room` / `game-original-remake`，Apache-2.0）、`mattpocock/skills`（`research`，MIT），并吸收 `storytold/craft-anything`（Apache-2.0）洁净室量化对比思路
- **核心能力定义**：
  1. **证据驱动调研规范**：每条竞品结论必须附带明确来源（实机截图路径、URL、数据表或实测日志），显式标注 `[已实证]` / `[推断]` / `[待验证]`，严禁编造竞品数据或伪造确定性；
  2. **参考转设计合约（Reference → `DESIGN.md`）**：把制作人给出的参考图/竞品链接/氛围描述，稳定转译为结构化 `docs/art/DESIGN.md`（视觉主题、主辅强调色板 Hex/OKLCH、字阶层级、空间节奏、核心控件规范、动效节奏与 **Anti-Patterns 禁忌清单**）+ 可在右侧沙箱直接打开的风格样例页 `docs/art/style-sample.html`；
  3. **证据账本决策室（可选交互 HTML）**：面对多竞品对比或立项取舍，产出可交互单文件 HTML 决策室（含证据账本、核心机会矩阵、风险热力图与建议实验队列）；
  4. **四轴去换皮洁净室复刻**：遇到“参考爆款做原创”需求，强制在题材世界观、视觉语言、机制微创新、资产来源四轴输出原创差异化蓝图与 `PROVENANCE.md` 合规清白清单。
- **检查点（`checklist`）**：
  - [ ] 所有调研结论是否具备可回溯证据来源且无未经证实的臆测？
  - [ ] 视觉参考是否已落盘为包含色板、布局与 Anti-Patterns 的 `docs/art/DESIGN.md`？
  - [ ] 涉及竞品借鉴/复刻时是否完成四轴原创差异化与合规红线核验？
- **预期产出（`expectedOutputs`）**：`docs/design/research-<topic>.md`、`docs/art/DESIGN.md`、可选 `docs/design/decision-room-<topic>.html`。

#### 能力包 4：`gs-web-game-ui-and-anti-slop`（领域三：Web 游戏 UI 设计、生成与反廉价感校验）

- **所属分类与适用路由**：`category: "art"` ｜ `engines: ["web"]` ｜ `taskTypes: ["frontend_ui", "art_audio"]`
- **借鉴来源与合规**：融合 `awesome-gamedev-agent-skills`（`game-ui-ux`，Apache-2.0）、`nexu-io/opengame`（`anti-ai-slop.md` / `laws-of-ux.md` / `game-design-system.md`，Apache-2.0）
- **核心能力定义**：
  1. **游戏 UI 工程规范**：HUD 必须事件驱动（严禁 `requestAnimationFrame` 每帧重绘 DOM 文本）；完整覆盖 Title / Playing / Paused / Victory / Defeat / Settings 界面状态栈；兼容桌面 `1360x860` 与移动竖屏安全区（Safe Area），按钮触控热区 ≥ 44px，字号与对比度满足 WCAG AA；
  2. **反 AI 廉价感（Anti-AI-Slop）硬校验清单**：禁用默认紫蓝赛博霓虹泛滥配色、禁用无意义玻璃拟态卡片堆叠、禁用未替换模板占位文案（`TODO`/`Lorem`/`Starter`）、禁用图标与文字重叠截断；强制建立清晰视觉层级（主操作唯一强调色、次操作克制中性色、数值字体 `tabular-nums` 等宽防抖动）；
  3. **视觉设计双产出契约**：与 GameStudio `buildRoleKnowledgeContract("art")` 完全对齐，交付可运行 UI 代码/交互原型 + 过程说明 `docs/art/<ui>-process.md`（含设计依据、调色板与多视口截图）。
- **检查点（`checklist`）**：
  - [ ] HUD 更新是否事件驱动且数字启用 `tabular-nums` 无抖动？
  - [ ] 是否逐条通过 Anti-AI-Slop 七项禁用红线检查与双视口（桌面/移动）无遮挡检查？
  - [ ] 是否沉淀 `docs/art/` 视觉过程文档与实机截图？
- **预期产出（`expectedOutputs`）**：游戏 UI 源码/样式、多分辨率实机截图、`docs/art/<ui>-process.md`。

#### 能力包 5：`gs-web-asset-pipeline-starter`（领域三：Web 游戏场景/角色/3D/特效/音频起步资产包）

- **所属分类与适用路由**：`category: "art"` ｜ `engines: ["web"]` ｜ `taskTypes: ["art_audio", "coding", "frontend_ui"]`
- **借鉴来源与合规**：融合 `awesome-gamedev-agent-skills`（`create-game-assets` / `threejs-*` / `phaser-*` / `pixijs-*` / `audio-design`，Apache-2.0）、`nexu-io/opengame`（`game-model-sourcing` / `game-3d-animation` / `game-procedural-animation` / `game-audio`，Apache-2.0）、`MRRengi/rng-vfx`（Three.js 纯 Shader 特效，MIT），并预置 `sigee-hub/ashfox`（MIT）Assets-as-Code 与 `agent-sprite-forge` 两段式审批对接规范
- **核心能力定义**：
  1. **四级资产采购纪律**：严守「Tier 0 代码/程序化确定性编译 → Tier 1 开源 CC0/MIT 资源登记 → Tier 2 本地免费后处理 → Tier 3 付费 API 必须先估价审批」铁律；
  2. **2D 角色与场景规范**：单文件/Canvas/Phaser/PixiJS 资产统一像素密度、锚点（脚底中心）、色板锁定与透明通道校验；当需要多帧精灵动画时，强制走“先交付 1 张主图给制作人拍板 → 再批量生产动作帧”两段式流程；
  3. **3D 模型、骨骼与特效规范（Three.js + GLB）**：固化零外部不稳定 CDN 原则、GLB 尺寸归一化与脚底归零、按屏幕占比分级控制面数与贴图分辨率、程序化动画与纯 Shader VFX（打击/火焰/光环/拖尾/消融）配方；
  4. **零依赖 Web Audio 音效配方**：内置基于 Web Audio API 的程序化音效合成规范（按钮点击、拾取、命中、爆炸、升级、胜利/失败和弦，含静音开关与防自动播放策略阻塞处理）；
  5. **资产溯源台账**：每项引入或生成的资产登记至 `docs/art/ASSET_MANIFEST.md`（来源、协议、尺寸、预算与验证状态）。
- **检查点（`checklist`）**：
  - [ ] 是否遵守 Tier 0–3 采购优先级且未未经审批调用付费外部 API？
  - [ ] 资产目录是否具备 `docs/art/ASSET_MANIFEST.md` 许可与参数台账？
  - [ ] 音效是否包含静音开关且在浏览器首次交互后正常发声、无控制台报错？
- **预期产出（`expectedOutputs`）**：游戏 2D/3D/VFX/音频资产源码或文件、`docs/art/ASSET_MANIFEST.md`、资产预览图。

#### 能力包 6：`gs-game-qa-blind-review-and-gate`（领域四：游戏可玩性独立盲审、试玩契约与工程门禁）

- **所属分类与适用路由**：`category: "qa"` ｜ `engines: ["web", "unity", "godot", "custom"]` ｜ `taskTypes: ["qa_verify"]`
- **借鉴来源与合规**：融合 `nexu-io/opengame`（`review-rubric.md` / `game-gates.md` / `game-flow.md` 试玩契约，Apache-2.0）、`kanaworksai-hue/effekseer-vfx-skill`（作者不自评盲审原则，MIT）、`unclebob/ub-mode`（确定性门禁与 TDD 工程纪律，MIT）
- **核心能力定义**：
  1. **作者不自评原则（Blind Review）**：QA 验收 Worker 必须在独立新上下文启动，以 `docs/design/GDD.md` + 固定评分 Rubric + 真实运行态截图/操作日志作为唯一依据打分，严禁仅凭阅读源码臆断“功能正常”；
  2. **Web 游戏无头试玩状态契约（`window.__gsGame`）**：规定 Web 游戏暴露只读观测钩子 `window.__gsGame?.getState()`（返回 `{ phase, score, hp, level, entitiesCount, errors }`）及可选测试触发器，便于 Playwright 执行真实点击/键盘输入驱动的主流程通关与失败路径断言；
  3. **分级止损门禁（Hard Fail vs P1 vs P2）**：
     - **Hard Fail（一票否决，阻断交付）**：控制台 `console.error`/`pageerror` > 0、页面白屏/Canvas 0 像素、核心操作无响应、存在未清理模板残留（`TODO`/`Starter`）、破坏 `CONSTRAINTS.md` 硬约束或门禁命令失败；
     - **P1（须在发布前修复）**：HUD 遮挡/越界、数值明显失衡、音效缺失、关键反馈缺失；
     - **P2（记录入 Backlog，不阻断首版试用）**：锦上添花级美术微调与次要动效打磨；
  4. **防篡改证据留存**：验收报告落盘 `docs/qa/<milestone>-qa-report.md`，强制记录 Git 基线 SHA、门禁命令退出码与耗时、Playwright 视口实机截图路径（`docs/screenshots/`）及各 Rubric 项实测得分。
- **检查点（`checklist`）**：
  - [ ] 是否在独立上下文基于真实运行态（而非仅读代码）完成验收？
  - [ ] 是否记录 Git SHA、确定性门禁结果、0 console errors 断言与多状态实机截图？
  - [ ] 是否明确分级列出 Hard Fail / P1 / P2 清单及最终放行结论？
- **预期产出（`expectedOutputs`）**：`docs/qa/<milestone>-qa-report.md`、`docs/screenshots/*.png`。

---

### 6.2 配套 P0 轻量路由增强规格（`skill-router-v1`）

为防止 6 个新能力包（以及未来扩展包）全部堆进总控与 Worker 的提示词造成上下文稀释，P0 阶段需同步实施最小化精准路由升级：

1. **Frontmatter 元数据扩展（`apps/server/src/services/local-skill-scanner.ts`）**：
   - 在现有 `name`、`description` 基础上，向后兼容解析可选字段：`engines`（如 `web, unity`）、`task_types`（如 `design, frontend_ui`）、`genres`（如 `tower_defense, roguelike`）、`license`（如 `Apache-2.0`）、`upstream`（上游参考来源标识）。
2. **精准 Top 2–4 路由算法（`apps/server/src/services/routing-and-skills-service.ts`）**：
   - 为 `selectSkillsForCoordinator` 增加可选 `taskType` 参数与强约束过滤：**引擎显式不匹配的技能直接降权/过滤**（例如 `engine=web` 项目不再默认推荐强绑 `unity-editor` 锁的 `unity-compile-verify`）；匹配当前 `engine` + `taskType` 的技能加权置顶；
   - Worker 派单组装阶段默认精选 **Top 2–4 个最相关能力包** 传入 `materializeAndCompileProgressiveSkills`，正文物化至 `.gamestudio/skills/<slug>/SKILL.md` 供按需读取。
3. **能力包视图可见性增强（`apps/web/src/components/CapabilitiesView.tsx`）**：
   - 沿用现有 `--gs-*` 令牌与布局，仅在能力包卡片/详情内展示「适用引擎」「任务类型」「来源与开源协议」「启用/停用状态」，不改变三栏几何结构。

### 6.3 建议的后续 P0 实施拆单方案（2–3 个工单直接可派）

| 工单序号 | 建议工单名称 | 负责岗位 | 核心交付范围 | 依赖关系 |
| :---: | :--- | :--- | :--- | :---: |
| **P0-1** | 首批 6 个游戏创作能力包落盘与内置种子注册 | 能力包与策划/美术规范工程师 | 编写并落盘 `.agents/skills/gs-*/SKILL.md`（6 个 P0 能力包）及 `seed-presets.ts` 幂等注册、对应单元测试 | 无前置依赖 |
| **P0-2** | 能力包引擎/任务类型精准路由与视图元信息增强（`skill-router-v1`） | 全栈工程师 | 升级 `local-skill-scanner.ts`、`routing-and-skills-service.ts`、`CapabilitiesView.tsx`（含 TDD 单测与 Playwright `1360x860` 0 console errors 验收） | 可与 P0-1 并行，最终联调 |
| **P0-3** | `engine=web` 样板项目全链路实机试用验收 | QA 与试玩验收工程师 | 在新建或既有 `engine=web` 游戏项目上端到端试跑全部 6 个 P0 能力包，产出实机试用报告与迭代反馈清单交付制作人 | 依赖 P0-1、P0-2 合入 |

### 6.4 P0 整体验收标准（Definition of Done）

后续 P0 实施工单完成后，须同时满足以下 **5 项可量化硬指标** 方可交付制作人试用：

1. **能力包完整入库与精准路由验证（单元测试 GREEN）**：
   - 全部 6 个 P0 能力包通过 `SkillService` 与 `local-skill-scanner.ts` 扫描校验，Frontmatter、`category`、`checklist`、`expectedOutputs`、协议来源字段 100% 完整；
   - 新增 TDD 单测证明：在 `engine=web` 项目下，策划/UI/资产/QA 四类任务分别命中且仅精准推荐对应 Top 2–4 能力包，**不再误推 `unity-compile-verify` 等跨引擎技能**；
   - 物化路径 `.gamestudio/skills/<slug>/SKILL.md` 正常生成且无符号链接越界风险。
2. **四领域端到端样板跑通验证（实机闭环）**：
   - 在 1 个真实 `engine=web` 测试游戏项目中跑通完整四阶段链路：① 用 `gs-product-research-and-ref-contract` 产出含证据与色板的 `docs/art/DESIGN.md`；② 用 `gs-game-brief-and-gdd` + `gs-gameplay-systems-and-balance` 产出带 `[locked]/[target]/[assumption]` 标记的 1 页 `GDD.md` 并跑通 200+ 局无头平衡模拟；③ 用 `gs-web-game-ui-and-anti-slop` + `gs-web-asset-pipeline-starter` 实现可玩 Web 游戏、Web Audio 音效与 `ASSET_MANIFEST.md`；④ 由独立上下文 QA Worker 依据 `gs-game-qa-blind-review-and-gate` 完成盲审并输出 `docs/qa/` 报告与实机截图。
3. **知识库与文件系统安全基线（零回归）**：
   - 所有新增能力文档与样板产出可被 `project-knowledge-service.ts` 正常扫描归类，APFS `(stat.dev, stat.ino)` + 大小写去重单测 100% 通过；
   - 零文件写入 `/tmp` 或 `docs/superpowers/*`，所有缓存与测试产物落盘外置盘路径。
4. **全仓构建、类型检查与自动化测试全绿**：
   - `TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run build && TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck && TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm test` 100% 通过；
   - `.gamestudio/gate.json` 全部确定性门禁命令全绿（单条 ≤ 30s）。
5. **前端实机与 UI 几何硬约束验证**：
   - Playwright `1360x860` 实机校验 `0 console errors`，`CapabilitiesView` 正常渲染新增元信息，三栏布局（左 `252px` + 右停靠 `340..680px` 无遮挡）与 `--gs-*` 令牌零破损。

---

## 七、调研证据留痕与待验证清单（2026-12-11）

### 7.1 增量同步与核验留痕

- **全量公开收藏增量同步（2026-12-09 → 2026-12-11 UTC 12:54）**：
  - 公开 GitHub API（`GET /users/fujisheng/starred?per_page=100` 全量分页 + `sort=created&direction=desc`）与公开页面 `https://github.com/fujisheng?tab=stars` 双源交叉核验；
  - 公开 Stars 总量：`671 → 673`（新增 2 仓、组织更名 1 仓）；公开 Star Lists 维持 5 个（`ai`/`app`/`keyboard`/`other`/`unity`）；公开 Forks 维持 6 个；
  - **新增 2 仓详情**：
    1. [`nexu-io/opengame`](https://github.com/nexu-io/opengame)（收藏于 `2026-12-11T05:26:46Z`，TypeScript，Apache-2.0，★6,683）：已完成 `README.md`、完整文件树（458 份 `SKILL.md`）、`skills-v2/game/`（`SKILL.md`、`PROVENANCE.md`、`game-brief.md`、`game-flow.md`、`game-gates.md`、`review-rubric.md`、`game-design-system.md`、`game-model-sourcing.md`、`game-3d-animation.md`、`game-2d-animation.md`、`game-original-remake.md`）、`skills-v2/prototype/references/anti-ai-slop.md`、`library/design/skills/`（`research-decision-room`、`reference-design-contract`）与 `docs/capability-center.md`、`docs/opengame-architecture.md`、`docs/skill-behavior-evaluation.md` 一手源核验；
    2. [`magnitudedev/magnitude`](https://github.com/magnitudedev/magnitude)（收藏于 `2026-12-10T05:37:45Z`，Rust，Apache-2.0，★17,182）：已完成 `README.md` 与协议核验；
  - **组织更名 1 仓**：`sigee-min/ashfox` → [`sigee-hub/ashfox`](https://github.com/sigee-hub/ashfox)（MIT，TypeScript，v2.0.1），已完成最新版 `README.md`、5 域编译能力与 `211 std/` 命令接口核验；
  - **深度技能清单二次核验**：拉取并核验 `gamedev-skills/awesome-gamedev-agent-skills` 全部 **80 份** `SKILL.md`、`scenario-labs/skills` 全部 **192 份** `SKILL.md`、`mattpocock/skills` **40 份** `SKILL.md`，并对 57 个核心候选仓逐一核对了 2026-12-11 实时 Star 数、SPDX License 与最近推送日期；
  - **过程缓存路径**（均位于外置盘忽略目录，严守隐私与外置盘约束）：
    - `/Volumes/FData/GameStudio/artifacts/research-github-stars/stars-latest-2026-12-11.json`
    - `/Volumes/FData/GameStudio/artifacts/research-github-stars/supplemental-verify-2026-12-11.json`
    - `/Volumes/FData/GameStudio/artifacts/research-github-stars/supplemental-skills-inventory-2026-12-11.json`
    - `/Volumes/FData/GameStudio/artifacts/research-github-stars/supplemental-skill-samples-2026-12-11.json`
    - `/Volumes/FData/GameStudio/artifacts/research-github-stars/opengame-deep-refs-2026-12-11.json`

### 7.2 显式 `[待验证]` 事项清单（供 P1/P2 实施前实机摸底）

以下 5 项涉及本机运行环境或非标准许可证，本文不作臆测，列为对应阶段开工前的实测前置核验项：

1. **`sigee-hub/ashfox` 本机 Node 运行时兼容性 `[待验证]`**：上游 README 声明需 `Node.js 24+`，P1 接入前需实测本机 Node 版本及 `ashfox init / check / build --sdk three --json / render` 在外置盘 Worktree 下的真实耗时与产物质量。
2. **`magnitudedev/magnitude` 外置盘 Apple Silicon 推理吞吐 `[待验证]`**：P2 接入前需实测模型权重存放在 `/Volumes/FData` 外置盘时的 SSD 卸载加载速度、内存占用及与 `opencode2` ACP 的协议兼容性。
3. **`storytold/craft-anything` Web 游戏拆解精度 `[待验证]`**：P1/P2 接入前需在真实 HTML5 游戏样板上验证其结构提取与相似度评分稳定性。
4. **`NOASSERTION` 许可证仓库商业/分发条款 `[待验证]`**：`abhigyanpatwari/GitNexus`、`mksglu/context-mode`、`ranxianglei/billion-context`、`toeverything/AFFiNE` 在 GitHub API 返回 `NOASSERTION`，若后续考虑直接作为工具依赖而非自研内化，须先人工逐字审阅其上游 `LICENSE` 文件。
5. **`ub-mode` 门禁工具对 TypeScript 仓库支持度 `[待验证]`**：`crapper`/`dryer`/`mutator` 对本仓 TypeScript + Vitest 栈的实际耗时需实测，须满足 `.gamestudio/gate.json` 单条 `<= 30s` 硬约束。
