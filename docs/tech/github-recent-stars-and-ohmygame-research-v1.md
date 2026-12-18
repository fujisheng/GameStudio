---
status: canonical
version: 1.0
doc_type: reference
wiki: true
ticket: tkt-d714c977
updated_at: 2026-12-17
supersedes: ""
superseded_by: ""
---

# 制作人 GitHub 近期收藏与「OhMyGame」生态深度调研及 GameStudio 提升建议报告（v1）

> **调研基准日**：2026-12-17  
> **关联工单**：`tkt-d714c977`（岗位：`GitHub Ecosystem Research Engineer` · 目标引擎：`engine=web`）  
> **调研账号**：[`fujisheng`](https://github.com/fujisheng)（公开仓库 23 个，公开 Stars 增量分页与内容直读双源核验）  
> **文档定位**：继 `2026-12-09` [`github-stars-ai-dev-research-v1.md`](github-stars-ai-dev-research-v1.md) 与 `2026-12-11` [`github-stars-capability-integration-plan-v1.md`](github-stars-capability-integration-plan-v1.md) 之后，针对 **2026-12-14 至 2026-12-17 期间新增收藏的 8 个仓库**（重点深度拆解制作人点名的 [`WhiteTowerAI/ohmygame`](https://github.com/WhiteTowerAI/ohmygame)），并结合 **GameStudio 当前已落地基线（v0.4.14 + Super Agent Harness v2 + Capability Pack v2）** 与 [`CONSTRAINTS.md`](../_ledger/CONSTRAINTS.md) 硬约束，核销“已落地项”、识别“真实留白项”，输出可直接拆单落地的 **P0 / P1 / P2 提升建议报告**。  
> **隐私与合规声明**：全程仅采集 GitHub 公开 API 与公开仓库文档/源码树，不触碰私有仓库、Token 或个人凭据；所有结论严格执行三态证据标注：  
> - **`[已实证]`**：直接来自本次会话采集的 GitHub 公开元数据/源码文档、本仓库源码文件或现行 `canonical` 文档；  
> - **`[推断]`**：基于多条 `[已实证]` 线索交叉推导的架构适配与收益判断；  
> - **`[待验证]`**：尚未在本机环境完成实测跑通的假设或兼容性事项，集中汇总于第七章待验清单。

---

## 一、执行摘要（一页纸核心结论）

### 1.1 近期收藏演进脉络与「OhMyGame」核心定位判断

2026-12-14 至 2026-12-17 间，制作人 [`fujisheng`](https://github.com/fujisheng) 在 GitHub 新收藏了 **8 个仓库**，与此前 `2026-12-09 / 12-11` 盘点的收藏相比，关注重心呈现出明显的**从“通用 Agent 脚手架”向“游戏运行态实机闭环 + 声明式 3D/VFX 管线 + 递归自改进 Harness”聚焦** `[已实证]`：

1. **端到端游戏工作室形态对标**：[`WhiteTowerAI/ohmygame`](https://github.com/WhiteTowerAI/ohmygame)（★6,472 · Apache-2.0）—— 用“单一本地引擎 + Rust `omg` CLI + React Flow 资产画布 + Headless Metal WebGL 自动试玩 + Tauri 原生子 WebView + `@ohmygame/game-sdk`”跑通了个人 AI 做 Web 游戏的极低摩擦闭环 `[已实证]`。
2. **游戏资产生成与评测基准**：[`OpenDCAI/GameFactory-3A`](https://github.com/OpenDCAI/GameFactory-3A)（★1,910 · Apache-2.0）、[`wrong-nebula/sculta`](https://github.com/wrong-nebula/sculta)（★30,864 · **GPL-3.0**）、[`EL4CTEO/blender-skills`](https://github.com/EL4CTEO/blender-skills)（★6,612 · MIT）—— 分别在**跨引擎可执行特效树（Effect Tree）与三阶段 GameBench**、**毫秒级纯 Rust/WASM 无头 3D 建模与几何工艺 Lint**、**Blender 5.2/5.3 确定性 JSON 工具链与回归对比**上给出了可直接工程化的新范式 `[已实证]`。
3. **多 Agent 协作与递归 Harness 进化**：[`google-research/harness2`](https://github.com/google-research/harness2)（★29,220 · Apache-2.0）、[`multica-ai/multica`](https://github.com/multica-ai/multica)（★60,775 · `NOASSERTION`）、[`JinHaocong/orca-sprintkit`](https://github.com/JinHaocong/orca-sprintkit)（★1 · MIT）—— 共同指向**任务级对比试探进化（Propose–Probe–Compose）**、**人机同板 + 定时守护巡检**以及**阶段证据分离与版本提测门禁** `[已实证]`。

### 1.2 Top 6 高杠杆提升机会（已扣除 GameStudio 现行已上线能力）

对比 [`STATE_DIGEST.md`](../_ledger/STATE_DIGEST.md) 与当前源码核查可知，**2026-12-11 调研中的部分建议（21 个五岗位能力包、`gs-cap` CLI/CUI、C2 只读 `Explorer`、`SprintContract`、分级盲审、`.gamestudio/hooks.json`、双层 `TasteProfile`、截图框选批注）已于近期主线落地** `[已实证]`。在此全新基线上，本次调研提炼出最具杠杆效应的 **Top 6 提升机会**：

| 排序 | 提升方向 | 核心借鉴来源 | 对应 GameStudio 目标模块 | 复用/合规定性 | 预期收益 `[推断]` | 优先级 |
| :-: | :--- | :--- | :--- | :--- | :--- | :---: |
| **1** | **WebGL 实机自动试玩引擎（Metal 加速 + `--step` 脚本）+ 模板 `window.__gsGame` 实装** | `WhiteTowerAI/ohmygame`（`omg play`） | `starter-game-generator.ts`、`scripts/capabilities/gs-cap.mjs`、`gs-qa-blind-review-and-gate` | 思路借鉴 + 自研 Playwright 扩展（Apache-2.0 参考） | 将 6 套 Web 起步模板从“仅文字规范”升级为真实 60fps Metal WebGL 自动按键试玩、录屏与状态断言闭环 | **P0** |
| **2** | **游戏预览运行时错误捕获桥 → 一键「让 AI 修复」** | `WhiteTowerAI/ohmygame`（Preview Bridge） | `apps/web/src/components/ProjectPreviewView.tsx`、`GameCreatorStudioView.tsx` | 思路借鉴（零外部依赖） | iframe 内未捕获 `error`/`unhandledrejection` 直接在预览区底部呈报，一键带栈信息填入输入框纠偏 | **P0** |
| **3** | **Skill L0 Token 预算守卫 + 输入区一键 `/save-skill` + 不可篡改 `SessionReceipt`** | `WhiteTowerAI/ohmygame`、`orca-sprintkit`、`Codewhale` | `local-skill-scanner.ts`、`ProjectDispatcherChatView.tsx`、`merge-queue-service.ts` | 思路借鉴 | 限制 Skill 描述 `<=300` 字符防每轮膨胀；好对话一键沉淀为 Skill；合入产出可校验回执与分阶段验收标记 | **P0** |
| **4** | **Tauri 桌面端独立子 WebView（破除 WebKit iframe 30fps 限速）+ 1:1 CSS 像素视口** | `WhiteTowerAI/ohmygame`（`game_view.rs`） | `apps/desktop/src-tauri/src/lib.rs`、`ProjectPreviewView.tsx` | 思路借鉴（Tauri 原生适配） | 解决 macOS WebKit 对未交互 iframe 锁 20–30fps 的瓶颈，桌面端 3D Web 游戏稳跑 60fps 且移动端预设不失真 | **P1** |
| **5** | **3D/VFX 能力包升级：Blender JSON 工具链 + 声明式 Effect Tree + `sculta` 外部探测** | `EL4CTEO/blender-skills`、`OpenDCAI/GameFactory-3A`、`wrong-nebula/sculta` | `.agents/skills/gs-asset-3d-*`、`gs-vfx-shader-and-textures`、`capability-runner-service.ts` | `blender-skills` MIT 可集成；`GameFactory-3A` Apache-2.0 可参考；`sculta` **GPL-3.0 仅外部 CLI 探测** | 补齐 Three.js 声明式粒子/Shader 特效树、GLB 重导入闭环校验与可选毫秒级纯 Rust 几何水密性 Lint | **P1** |
| **6** | **对比试探式自进化（Propose–Probe–Compose）+ 知识树切片 / 日志 FTS5 隔离 + 资产依赖画布** | `google-research/harness2`、`WhiteTowerAI/ohmygame`（Canvas & Secret Proxy）、`PageIndex`/`context-mode` | `evolution-service.ts`、`project-knowledge-service.ts`、`durable-execution-service.ts`、`StudioPluginService` | 思路借鉴 / 自研内化（规避 `NOASSERTION` 协议风险） | `evolution/reflect` 从“盲猜提案”升级为“隔离对比实证提案”；长文档/长日志上下文占用大幅下降；远期支持资产依赖画布 | **P2** |

---

## 二、证据账本与调研覆盖盘点（2026-12-14 ~ 2026-12-17）

### 2.1 采集证据账本（Evidence Ledger）

| 证据编号 | 来源对象 | 采集方式与时间（UTC） | 核验内容摘要 | 协议 / 状态 |
| :-: | :--- | :--- | :--- | :-: |
| **E1** | `GET /users/fujisheng/starred?per_page=50&page=1` | GitHub Public API（2026-12-17） | 获取前 50 条公开 Star 及精确 `starred_at`；确认 2026-12-11 之后新增 **8** 仓（`#1–#8`） | `[已实证]` |
| **E2** | `GET /users/fujisheng` & `/users/fujisheng/repos` | GitHub Public API（2026-12-17） | 核验制作人公开仓库 23 个（含 `GameStudio`、`URUI`、`FUI`、`BrgParticle`、`UnityCli`、`claude-mem-for-opencode`） | `[已实证]` |
| **E3** | [`WhiteTowerAI/ohmygame`](https://github.com/WhiteTowerAI/ohmygame) | GitHub API + `raw.githubusercontent.com`（2026-12-17） | 核验 `README.md`、`README.zh-CN.md`、`docs/engine.md`、`docs/decisions.md`、`docs/plugins.md`、`docs/skills.md`、`skills/ohmygame/SKILL.md`、`sdk/README.md`、`sdk/multiplayer.md` 及 `apps/` `packages/` 目录结构 | `Apache-2.0` `[已实证]` |
| **E4** | [`OpenDCAI/GameFactory-3A`](https://github.com/OpenDCAI/GameFactory-3A) | GitHub API + `raw.githubusercontent.com`（2026-12-17） | 核验 `README_zh.md`、目录树（`agent_skills/`、`engine_adapters/`、`pipeline/`、`operators/`）、`GameFactory3A-GameBench.md`、`GameFactory3A-VFX.md` | `Apache-2.0` `[已实证]` |
| **E5** | [`wrong-nebula/sculta`](https://github.com/wrong-nebula/sculta) | GitHub API + `raw.githubusercontent.com`（2026-12-17） | 核验 `README.md`、`SKILL.md`、性能与 Token 指标表、`Sculta-Pipe` 语法、4 MCP 工具及 `lint`/`tx` 命令 | **`GPL-3.0`** `[已实证]` |
| **E6** | [`JinHaocong/orca-sprintkit`](https://github.com/JinHaocong/orca-sprintkit) | GitHub API（2026-12-17） | 核验 `README.md`、`SOP.md`（版本总管/需求总管/5 类阶段会话/提测清单/阶段校准） | `MIT` `[已实证]` |
| **E7** | [`multica-ai/multica`](https://github.com/multica-ai/multica) | GitHub API（2026-12-17） | 核验 `README.md`、`VISION.md`（Agents as teammates、Squads、定时任务、跨机 Daemon） | `NOASSERTION` `[已实证]` |
| **E8** | [`google-research/harness2`](https://github.com/google-research/harness2) | GitHub API（2026-12-17） | 核验 `README.md`（双层递归：任务级 Propose–Probe–Compose + 跨任务 Improvement Harness、8 类可编辑组件） | `Apache-2.0` `[已实证]` |
| **E9** | [`EL4CTEO/blender-skills`](https://github.com/EL4CTEO/blender-skills) | GitHub API（2026-12-17） | 核验 `README.md`、`AGENTS.md`（28 Skills + 45 无头工具、`ok`/`pass` 语义、对比基准测试） | `MIT` `[已实证]` |
| **E10** | [`ColinLeung-NiloCat/UnityURP-MobileScreenSpacePlanarReflection`](https://github.com/ColinLeung-NiloCat/UnityURP-MobileScreenSpacePlanarReflection) | GitHub API（2026-12-17） | 核验 `README.md`（移动端 Vulkan ComputeShader SSPR，避开 `InterlockedMin`/`RInt` 兼容性陷阱） | `MIT` `[已实证]` |
| **E11** | GameStudio 现行仓库源码与文档 | 工作区本地直读（2026-12-17） | 核验 `STATE_DIGEST.md`、`CONSTRAINTS.md`、`capability-packs-v2-guide.md`、`super-agent-harness-v2-architecture.md`、`starter-game-generator.ts`、`project-knowledge-service.ts`、`durable-execution-service.ts`、`merge-queue-service.ts`、`ProjectPreviewView.tsx`、`apps/desktop/src-tauri/src/lib.rs`、`acp-provider-registry.ts` | `[已实证]` |

### 2.2 2026-12-14 ~ 2026-12-17 新增 8 仓全景矩阵

| # | 仓库 | 收藏时间 (UTC) | 语言 / Stars | 开源协议 | 一句话定位 | 对 `engine=web` GameStudio 价值 |
| :-: | :--- | :---: | :---: | :---: | :--- | :---: |
| 1 | [`OpenDCAI/GameFactory-3A`](https://github.com/OpenDCAI/GameFactory-3A) | `2026-12-17 10:56` | Python · ★1,910 | `Apache-2.0` | 3A 游戏生成 Skill 与资产框架（含 Effect Tree、GameBench、Motion） | **高**（VFX 树 + 评测基准） |
| 2 | [`WhiteTowerAI/ohmygame`](https://github.com/WhiteTowerAI/ohmygame) | `2026-12-17 10:55` | TS/Rust · ★6,472 | `Apache-2.0` | 开源 AI 一人游戏工作室（画布/试玩/SDK/插件/多端） | **极高**（全方位产品与工程参照） |
| 3 | [`wrong-nebula/sculta`](https://github.com/wrong-nebula/sculta) | `2026-12-17 10:52` | Rust · ★30,864 | **`GPL-3.0`** | 1.7MB 纯 Rust / 0.8MB WASM 无头 3D 建模与几何 Lint 引擎 | **中**（协议受限，仅外部 CLI/思路） |
| 4 | [`JinHaocong/orca-sprintkit`](https://github.com/JinHaocong/orca-sprintkit) | `2026-12-16 06:38` | TS · ★1 | `MIT` | Orca 多智能体版本/需求双层总管与五阶段协同 SOP 插件 | **中**（交付证据与提测校准） |
| 5 | [`multica-ai/multica`](https://github.com/multica-ai/multica) | `2026-12-15 07:44` | Go/TS · ★60,775 | `NOASSERTION` | 人机共治编码 Agent 团队看板（含定时调度与多机 Daemon） | **中**（定时巡检与远程 Daemon 思路） |
| 6 | [`google-research/harness2`](https://github.com/google-research/harness2) | `2026-12-15 05:50` | Python · ★29,220 | `Apache-2.0` | 双层递归 Agent Harness 自优化框架（`arXiv:2610.14224`） | **高**（自进化对比验证方法论） |
| 7 | [`ColinLeung-NiloCat/UnityURP-MobileScreenSpacePlanarReflection`](https://github.com/ColinLeung-NiloCat/UnityURP-MobileScreenSpacePlanarReflection) | `2026-12-15 05:44` | C# · ★1,207 | `MIT` | Unity URP 移动端 Vulkan 平面反射 RendererFeature | **低**（偏 Unity 移动端图形，暂不适用 `web`） |
| 8 | [`EL4CTEO/blender-skills`](https://github.com/EL4CTEO/blender-skills) | `2026-12-14 05:09` | Python · ★6,612 | `MIT` | 28 个 Blender 5.2/5.3 专业 Skill + 45 无头工具与对比基准 | **高**（升级现有 3D/绑定能力包） |

### 2.3 制作人自研仓库侧写（`E2` · 理解工程品味）

核查 [`fujisheng`](https://github.com/fujisheng) 名下自研公开仓库（`GameStudio`、`URUI`、`FUI`、`BrgParticle`、`UnityCli`、`claude-mem-for-opencode`）可清晰印证制作人一贯的技术偏好 `[已实证]`：
- **声明式与低摩擦**：`URUI` 将 HTML/CSS 语法引入游戏 UI 并结合 AI 辅助创作，`FUI` 主张编译期源生成绑定；
- **CLI-First 与工具化**：自研 `UnityCli`、`fui-cli`，反感笨重 IDE 仪式；
- **数据导向与跨会话记忆**：`BrgParticle` 采用 Burst + Compute + GPU 驻留烘焙，`claude-mem-for-opencode` 专攻跨会话记忆持久化。

这一工程品味与 **GameStudio 的三账本、极简三栏 UI、`gs-cap` CLI/CUI、以及本次关注的 `ohmygame` / `sculta` / `GameFactory-3A` 高度同频** `[推断]`。

---

## 三、GameStudio（`engine=web`）现行基线核销与真实短板分析（`E11`）

在提出任何建议前，先基于本仓库现行代码精确核销「**已落地能力**」与「**真实留白**」，避免重复造轮子或建议与硬约束冲突的方案：

### 3.1 近期已落地能力（不再列入重复建设）

- **Super Agent Harness v2**：已落地四轨道意图路由（`L1_fast` / `L2_optimistic` / `L3_tech_explore` / `L3_visual_anchor`）、C2 只读 `Explorer` 沙箱与 `ExplorePlanPanel`、`SprintContract`、`0-Token` 受保护路径门禁、分级异构盲审、`.gamestudio/hooks.json` 单跳钩子与双层 `TasteProfile`（`docs/tech/super-agent-harness-v2-architecture.md`） `[已实证]`。
- **Capability Pack v2（21 能力包）**：已落地五大角色 + 盲审 QA 共 21 个能力包、统一 `gs-cap.mjs` CLI（17 项确定性可执行工具）、CUI `/` 斜杠命令、`doctor` 宿主机探针与右侧停靠栏 7 大领域预览器（`docs/tech/capability-packs-v2-guide.md`） `[已实证]`。
- **多端发布与热更新闭环**：v0.4.14 已上线 macOS / Windows / Android / Web OTA 签名发布管线、局域网配对与自建 `@gamestudio/relay` 外网中继（`README.md`） `[已实证]`。

### 3.2 源码核查确认的 6 项真实留白（截至 2026-12-17）

| 核查维度 | 源码实证（`E11`） | 真实短板说明 |
| :--- | :--- | :--- |
| **1. Web 游戏真实自动试玩** | `seed-presets.ts` 与 `capability-v2-presets.ts` 在文案中规范了 `window.__gsGame`，但 `starter-game-generator.ts`（729 行）**未向 6 大 Web 起步模板注入 `window.__gsGame`**；`unity-preview-service.ts` 仅在行 1011 存在相关探针 | 缺统一可执行的无头 WebGL/Canvas 试玩 CLI（Metal 加速、`--step` 按键驱动、录屏、状态回传），QA 仍易退化为静态首屏截图 `[已实证]` |
| **2. 预览区运行时错误直连纠偏** | `ProjectPreviewView.tsx`（483 行）通过 iframe 预览 Web 游戏，但**未监听子页 `error`/`unhandledrejection` 透传**，也未提供一键“让 Agent 修复”回填输入框 | 预览发现白屏或 JS 报错时，制作人仍需手动打开 DevTools 复制报错回聊天框 `[已实证]` |
| **3. 桌面端 WebGL iframe 性能瓶颈** | `apps/desktop/src-tauri/src/lib.rs` 全文检索未包含独立游戏子 `Webview` 管理逻辑 | macOS Tauri Shell 内嵌跨源 iframe 易受 WebKit 未聚焦降频（20–30fps）影响，复杂 3D/Shader Web 游戏体感发涩 `[已实证]`/`[待验证]` |
| **4. Skill 描述膨胀与手动沉淀入口** | `ProjectDispatcherChatView.tsx` 尚无直接把当前成功对话一键存为 Skill 的 `/` 菜单项；`local-skill-scanner.ts` 无 `description` Token 预算 lint | 随着内置 + 项目 Skill 增多，每轮常驻摘要 Token 持续累积；一次好对话难零摩擦固化为 Skill `[已实证]` |
| **5. 知识库切片与日志隔离（历史调研未落地项）** | `project-knowledge-service.ts` 行 687–711 仍只截取 `180` 字符 `excerpt`，无 Markdown 标题大纲树；`durable-execution-service.ts` 无 FTS5 工具日志隔离或可逆前缀压缩；`merge-queue-service.ts` 未生成 `SessionReceipt` | 2026-12-09/11 提出的 `PageIndex`、`context-mode` FTS5 隔离、`SessionReceipt` 防篡改回执尚未进入主干代码 `[已实证]` |
| **6. 进化提案缺乏隔离对比验证** | `evolution-service.ts` 支持 `reflect` 生成提案并用 `vm.Script` 校验 JS 语法，但缺乏对 Skill/Hook 改动的隔离对比探测（Probe） | 自进化提案缺少实证对比分数依据，导致制作人信任度低（前序报告记录 `3/3` 提案被拒） `[已实证]` |

---

## 四、「OhMyGame」（`WhiteTowerAI/ohmygame`）深度拆解与对照评估（`E3`）

制作人点名参考的 [`WhiteTowerAI/ohmygame`](https://github.com/WhiteTowerAI/ohmygame)（Apache-2.0，★6,472，2026-08 创建，活跃提交至 2026-12-17）是当前开源社区中与 GameStudio `engine=web` 赛道重合度最高的标杆项目之一。两者虽然形态不同，但在工程取舍上极具互补性。

### 4.1 定位与架构差异总览

| 维度 | `WhiteTowerAI/ohmygame` (`E3`) | `GameStudio` (`E11`) | 架构启示 |
| :--- | :--- | :--- | :--- |
| **核心定位** | **单人全栈 AI 游戏创作工作室**（一个对话 + 资产画布 + 游戏预览 + 发布社区） | **多 CLI 角色协同与工程治理工作台**（`Superintend` + `Explorer` + 多岗位 DAG + 隔离 Worktree + L0/L1/L2 漏斗） | GameStudio 在**复杂工程纪律、多模型协作防踩踏、三账本长记忆**上明显更强；`ohmygame` 在**单人做 Web 游戏的端到端手感与媒体资产闭环**上更轻快 `[推断]` |
| **引擎与协议** | TS 引擎（`packages/engine`）+ **0.8MB Rust `omg` CLI**（基于 catalog 动态生成命令）+ `omg mcp` 适配沙箱 Agent | Node Fastify + SQLite 控制面 + `@gamestudio/protocol` Zod 契约 + `gs-coord`/`gs-worker` MCP + `gs-cap` CLI | `ohmygame` 的“**Engine 即单一命令目录，CLI/Web/Desktop/MCP 平等消费**”与“**Flags-first，仅 `--json` 控制输出**”值得 `gs-cap` 与插件体系学习 `[已实证]` |
| **前端布局** | 四区自由拖拽停靠布局（React Flow Canvas + 资产 + 代码 + 游戏 + 浏览器面板） | **严格锁定的 Codex 极简三栏流**（左 `252px` 树 + 纯净主会话 + 右停靠 `340..680px` + 左下头像收口） | **严禁复制 `ohmygame` 的四区多面板布局**，必须 100% 守住 [`CONSTRAINTS.md §1`](../_ledger/CONSTRAINTS.md) 三栏几何约束 `[已实证]` |
| **资产工作流** | `.ohmygame/canvas/`（React Flow 节点图：参考图/设计文档/生图/3D/音频连线 + **Run from here** 级联执行） | `docs/art/` 文档 + `CapabilityRunnerService` 单次运行 + `MediaLightbox` 框选批注 | 可在**不破坏三栏布局**的前提下，在项目左树或能力工坊引入隔离于 `.gamestudio/canvas/` 的轻量资产流水线视图 `[推断]` |
| **试玩与运行时** | Playwright `--use-angle=metal`（63fps）+ `--step` 动作脚本 + `--record` WebM + `window.__OHMYGAME_PLAYTEST__` + Tauri 独立子 WebView | `ProjectPreviewView.tsx` 静态 iframe + 文档级 `window.__gsGame` 规范 | **直接高优吸收点**（P0–P1） `[已实证]` |
| **插件与安全边界** | Node `--permission` 沙箱子进程 + `{{secret:name}}` **Host 绑定密钥替换** + `host.run`/`host.mcp`/`host.process` 三通道 | `StudioPluginService` SQLite 注册表 + `PluginStoreSection.tsx` + `GamePreviewPlugin` | 若后续扩展外部生图/3D/音频插件，`{{secret:name}}` Host 级代注入是极佳的供应链安全模式 `[推断]` |

### 4.2 从 `ohmygame` 提炼的 7 项硬核工程经验（附实测数据依据）

1. **macOS 无头 WebGL 试玩必须启用 Metal 后端（`--use-angle=metal`）** `[已实证]`  
   `ohmygame` 在 `docs/decisions.md` 实测记录：Three.js 场景在 macOS 无头 Chromium 软件渲染下仅 **2.6 fps**，开启 `--use-angle=metal` 后跃升至 **63 fps**；同时保留 `--engine webkit` 开关专门抓出 Safari/iOS WebKit 的 CPU Canvas 2D 卡顿（如 `ctx.filter` 与未缓存渐变）。
2. **Tauri 桌面端用独立原生子 WebView 破解 WebKit iframe 30fps 限速** `[已实证]`  
   macOS WebKit 会把未直接交互的跨源 `<iframe>` 节流至 **20–30 fps**。`ohmygame` 的 `game_view.rs` 在游戏面板矩形之上叠加透明子 WebView 承载游戏（加载完成触发 `omg-game-loaded` 再显现，避免黑屏闪烁），在保留 Tauri 轻量化体积（比 Electron 小 ~125MB）的同时跑满 **60 fps**；预览视口切换（平板/手机）坚持 **1:1 真实 CSS 像素尺寸**，禁用 `transform: scale()` 假缩放。
3. **预览桥即时捕获未处理异常并一键回填修复** `[已实证]`  
   向本地预览注入极简监听脚本，每次加载最多收集 5 条 `error` / `unhandledrejection`，在游戏视口正下方展示紧凑错误条与 **Copy / Ask Agent to fix** 按钮（仅预填聊天框而不自作主张发送），消除“复制控制台报错”的人肉搬运税。
4. **`OMG_WAIT` 单轮同步等待窗口，消灭 20k+ Token 轮询税** `[已实证]`  
   `ohmygame` 实测发现：异步命令若立即返回 `jobId` 迫使 Agent 再起一轮调 `job_wait`，单次额外轮询成本高达 **20,000+ tokens**。因此其默认阻塞等待 `45s`（略低于常见 60s 工具超时），并按不同 Agent 工具超时上限动态下发 `OMG_WAIT`（如 Codex 600s → `OMG_WAIT=540`；Claude Code 120s → `OMG_WAIT=110`），实现单轮完成异步资产/试玩任务。
5. **Flags-First CLI + `--json` 仅控制输出** `[已实证]`  
   引用 2026 年 7 月微软实验：`--input` 全量 JSON 传参比标志位（Flags）多消耗 **4–11× Token** 且在小模型上失败率更高。`ohmygame` 默认输出精简人类/Agent 文本，仅在传 `--json` 时输出 JSON，且子命令采用 `noun + verb` 分组将 `omg help` 从 ~130 行压缩到 ~40 行。
6. **Skill 摘要严控 300 字符（L0 Token 经济学）+ Composer 首项「Save as Skill」** `[已实证]`  
   `ohmygame` 实测：每条激活 Skill 的 `name + description` 每轮常驻消耗约 **50 tokens**（精简版）vs **300 tokens**（1,000 字符版）。故强制要求 `description` 控制在 **300 字符内**，正文按需读盘；同时在 `/` 斜杠菜单第一项固定放置 **Save as Skill**，让制作人刚跑通的套路随时一键沉淀。
7. **基于 SHA-256 内容寻址的“资产感知型”轮次撤销 & 隔离目录** `[已实证]`  
   对非 Git 跟踪的媒体生成物、画布状态与设计配置，按 `SHA-256` 存入 `.ohmygame/checkpoints/` 内容寻址仓，使 `/undo` 不仅能回退代码，还能连带恢复误删的图片/3D 资产与画布节点关系；同时把画布元数据全部锁在 `.ohmygame/canvas/`，绝不污染静态游戏导出包。

### 4.3 明确不建议照搬的 `ohmygame` 设计（守住 GameStudio 护城河）

- **不照搬四区多面板工作台**：GameStudio 的核心优势是“纯净对话流 + 后台多 Worker DAG 并发 + 右侧非遮挡停靠检查栏”，切忌把主画布切碎成多窗格编辑器（违反 [`CONSTRAINTS.md §1`](../_ledger/CONSTRAINTS.md)）。
- **不放弃多角色隔离 Worktree 与三账本**：`ohmygame` 偏单 Agent 串行编辑同一项目目录；GameStudio 的多 Worker 并行隔离 Worktree + L0/L1/L2 三级合入漏斗 + `CONSTRAINTS`/`REPO_MAP`/`STATE_DIGEST` 是大型游戏迭代不可替代的稳定性护城河 `[推断]`。
- **不内置通用“社区游戏托管平台”后端**：现阶段 `engine=web` 优先打磨“本地构建 → 局域网/手机端热更试玩 → 可分享静态包导出”，避免过早背负社交/账号/房间服务器运维包袱（多人联机 SDK 可作为 P2 可选本地/自托管插件） `[推断]`。

---

## 五、其余 7 个近期收藏仓库的价值筛选与技术吸收

### 5.1 高价值可吸收仓（直接服务 `engine=web` 与 Harness 进化）

#### 1. [`OpenDCAI/GameFactory-3A`](https://github.com/OpenDCAI/GameFactory-3A)（Apache-2.0 · ★1,910 · `E4`）
- **核心机制**：
  1. **可执行特效树（`GameFactory3A-VFX`, `arXiv:2612.03822`）**：不让 LLM 直接手写海量底层引擎特效 API（实测模型直接写代码易出现“编译通过但画面什么都没渲染”），而是输出紧凑、封闭词表的 JSON **Effect Tree**（含 `phase.envelope` 时间包络、`spawn` 发射拓扑、`motion` 运动算子、`carriers` 外观载体、`anchor` 挂点与 `bank:*` 纹理引用），再由确定性执行器编译到目标引擎。论文报告称在 VFX-Bench（486 提示词 / 6,001 冻结检查项）上，Agent 写特效树将交付中位耗时压至 **原生代码的 ~1/4**（Opus 5.5：`3.5m` vs `12–13m`，100% 交付率） `[已实证]`。
  2. **三阶段游戏研发评测集（`GameFactory3A-GameBench`, `arXiv:2612.01413`）**：将 LLM 游戏构建拆为 **Stage 1 白模构建（Whitebox）→ Stage 2 独立资产生成 → Stage 3 集成与精修（含 Gamefeel/VFX）**，明确支持 **`three.js`** 与 Godot/Unity/UE5，使用冻结 Rubric + 实机录屏盲评 `[已实证]`。
- **GameStudio 落地方式**：
  - 在 `gs-vfx-shader-and-textures` 新增 **Web Three.js / Canvas Effect Tree JSON → 运行时粒子/Shader 编译模板**（P1）；
  - 直接借鉴 GameBench 的三阶段划分 + 冻结 Rubric，构建 GameStudio 内部回归基准 **`StudioBench`**（P1）。

#### 2. [`EL4CTEO/blender-skills`](https://github.com/EL4CTEO/blender-skills)（MIT · ★6,612 · `E9`）
- **核心机制**：
  - 针对 Blender 5.2 LTS / 5.3 提供 **28 个分域 Skill + 45 个无头 Python 工具**（`run_in_blender.py --tool NAME --blend ...`）；
  - **严格区分 `ok`（命令执行成功）与 `pass`（几何/导出验收通过）**；
  - 覆盖 `blender-geometry-nodes`（JSON 驱动）、`blender-game-optimization`（面数/纹理预算与 LOD 对比）、`blender-export-pipelines`（导出 GLB 后**强制重新导入校验网格/蒙皮/动作完整性**）与 `blender-gaussian-splats`（Blender 5.3 原生） `[已实证]`。
- **GameStudio 落地方式**：MIT 协议完全兼容，可直接提炼升级现有的 `.agents/skills/gs-asset-3d-blender-and-gltf/` 与 `gs-asset-rigging-animation-audio/`，补齐 `ok/pass` 分离校验与 GLB 导出回读验证（P1） `[推断]`。

#### 3. [`google-research/harness2`](https://github.com/google-research/harness2)（Apache-2.0 · ★29,220 · `E8`）
- **核心机制**：
  - **任务级递归（Propose–Probe–Compose）**：针对困难或失败任务，Harness 编辑器在 8 个可编辑组件（`system prompt, guardrails, memory, tool guidance, subagents, skills, scripts, plugins`）上提出候选改动，并行/串行 Probe 执行，根据**行为对比差异**合成更优 Harness，无需依赖 Ground-Truth 标签 `[已实证]`；
  - **Harnessing 级跨任务递归**：将经过对比实证的经验与采纳方案写入持久化 *Improvement Harness*，持续提升后续任务的基线表现（在 WorkBuddy-Bench 最高提升 **+11.5 分**） `[已实证]`。
- **GameStudio 落地方式**：直接赋能 `apps/server/src/services/evolution-service.ts` —— 当前 `/evolution/reflect` 生成提案后仅靠语法检查就等制作人审批；可升级为“**隔离 Worktree 对比试探（Probe）**”：在最近一次失败/返工工单快照上对比“原配置 vs 拟新增 Skill/Hook/Guardrail”，把实测对比证据附在 `EvolutionProposal` 里呈现给制作人拍板（P2） `[推断]`。

#### 4. [`wrong-nebula/sculta`](https://github.com/wrong-nebula/sculta)（**GPL-3.0** · ★30,864 · `E5`）
- **核心机制**：
  - 1.7 MB 原生 Rust / 0.8 MB WASM 无头多面体 3D 建模引擎，仅 4 个 MCP 工具（900 tokens），使用声明式管道语法 `Sculta-Pipe`（`box | bevel | shell | cut` + 语义边面选择） `[已实证]`；
  - 实测比无头 Blender 5.3 快 **77–89×**（15.3 ms 导出 GLB），2.8 ms 无 GPU 渲染四视图 PNG，并自带零 ML 确定性工艺 Lint（`WT=ok` 水密、`NM=0` 无非流形、壁厚诊断、`clearance(a, b)` 与装配体接触图 `INTERSECTING / CONTACT / NEAR_GAP / DISJOINT`） `[已实证]`。
- **合规红线与落地方式**：
  - **严格禁止将 `sculta` 任何源码链接或拷贝进 GameStudio 仓库（GPL-3.0 传染性风险）** `[已实证]`；
  - 合规用法有二：① `CapabilityRunnerService` 的 `doctor` 探测本机用户自行安装的 `sculta` / `npx sculta-3d` 作为**可选外部 Tier 0 CLI**（与 `sigee-hub/ashfox` MIT 并列）；② 洁净室借鉴其 `WT=ok / NM=0 / 装配接触图` 检查项强化 GameStudio 自研 `inspect-glb` 体检脚本（P1） `[推断]`。

### 5.2 中低优先级 / 特定场景参考仓

| 仓库 | 协议 | 可借鉴点 | 不直接引入 / 降级原因 |
| :--- | :---: | :--- | :--- |
| [`JinHaocong/orca-sprintkit`](https://github.com/JinHaocong/orca-sprintkit) (`E6`) | `MIT` | ① **阶段证据分离校准**（区分 Mock 通过 / 联调通过 / 真机实测通过）；② **版本级提测清单**；③ 保留执行会话续做入口 | 其本身是 Orca 生态迭代插件；GameStudio 已有自研 ACP + 任务看板，只需吸收其「多阶段验证状态分离与提测清单」语义（P0） `[已实证]` |
| [`multica-ai/multica`](https://github.com/multica-ai/multica) (`E7`) | `NOASSERTION` | ① **定时巡检 Daemon**（周期跑架构审计、依赖/文档漂移修复）；② Agent 作为一等成员的多机 Daemon 运行时 | 协议标注为 `NOASSERTION`（Source-available），且主要形态为团队 Issue 看板；仅借鉴「定时巡检任务（Doc-Gardening + 夜间回归）」接入 `SchedulerService`（P2） `[已实证]` |
| [`ColinLeung-NiloCat/UnityURP-MobileScreenSpacePlanarReflection`](https://github.com/ColinLeung-NiloCat/UnityURP-MobileScreenSpacePlanarReflection) (`E10`) | `MIT` | 移动端 Vulkan ComputeShader 平面反射兼容性经验（避开 `InterlockedMin` / `RInt` 改用 `RFloat` / `ARGBHalf`） | 仅针对 Unity URP 移动端渲染，对当前 `engine=web` 主线无直接提升；可归档为未来 Unity 渲染 Skill 参考素材 `[已实证]` |

---

## 六、带优先级的 GameStudio 提升路线图（P0 → P1 → P2）

> 成本档位约定：**S** = 1–3 人日；**M** = 1–2 人周；**L** = 3–6 人周。所有前端改动均须严守 [`CONSTRAINTS.md`](../_ledger/CONSTRAINTS.md)（左树 `252px`、主区纯净无顶栏冗余 Tab、右停靠栏 `340..680px` 不遮挡、`--gs-*` 令牌、外置盘 `TMPDIR` / `artifacts/`、TDD 先红后绿）。

### 6.1 P0 — 近期高 ROI 闭环增强（1–2 周 · 直接打通 `engine=web` 实机验证与防膨胀）

| 编号 | 建议项 | 借鉴来源 | 涉及模块与具体改动 | 验收标准（DoD） | 预估成本 |
| :-: | :--- | :--- | :--- | :--- | :---: |
| **P0-1** | **WebGL 实机无头试玩器（Metal 加速 + `--step`）与 6 大模板 `window.__gsGame` 实装** | `ohmygame` (`omg play`) | 1. `apps/server/src/services/starter-game-generator.ts`：为 6 类 Web 起步模板统一注入只读 `window.__gsGame.getState()`；<br>2. `scripts/capabilities/gs-cap.mjs`：在 `gs-qa-blind-review-and-gate` / `gs-web-rapid-prototype` 新增 `playtest-web` 动作，macOS 自动传 `--use-angle=metal`，支持 `--step`（`click`/`press`/`hold`/`wait`/`shot`）、`--engine chromium\|webkit` 与 `--record` 录屏（落外置盘 `artifacts/`） | 1. 新建 6 类起步游戏均暴露 `window.__gsGame`；<br>2. 单条 CLI 命令跑通点击开始→操作→状态变化断言→截图，`console.error == 0`；<br>3. 单测 + 实机 E2E 全绿 | **S–M**（3–4 人日） |
| **P0-2** | **预览区未捕获报错实时桥接 + 一键「让 AI 修复」** | `ohmygame`（Preview Error Bridge） | `apps/web/src/components/ProjectPreviewView.tsx`、`GameCreatorStudioView.tsx`：向同源预览 iframe 注入轻量 `window.addEventListener("error" \| "unhandledrejection")` `postMessage` 桥（单次加载最多 5 条），在预览底栏展示紧凑错误胶囊与 **复制 / 填入修复指令** 按钮 | 人为注入运行时报错时，预览下方 1 秒内捕获并可一键回填纠偏；Playwright `1360x860` `0 console errors`（宿主自身无报错） | **S**（1–2 人日） |
| **P0-3** | **Skill L0 Token 预算守卫 + 输入区 `/save-skill` + `SessionReceipt` 防篡改回执** | `ohmygame`、`orca-sprintkit`、`Codewhale` | 1. `apps/server/src/services/local-skill-scanner.ts`：校验 `description` 超过 `300` 字符时发出 L0 Token 膨胀告警；<br>2. `apps/web/src/components/ProjectDispatcherChatView.tsx`：在 `/` 指令菜单添加「存为 Skill」快捷入口，联动 `EvolutionService`；<br>3. `apps/server/src/scheduling/merge-queue-service.ts`：合入时生成 `SessionReceipt` JSON（含 Base/Head SHA、Gate 每条退出码与耗时、Playtest 验证等级：`static \| mock \| headless_playtest`）并在右侧停靠栏展示 | 1. 超长 Skill 描述被扫描器标记提醒；<br>2. 合入后报告含可校验 `SessionReceipt` 与分层验证标记；<br>3. TDD 单测全绿 | **S–M**（3–4 人日） |

### 6.2 P1 — 核心工具链与上下文工程升级（3–6 周）

| 编号 | 建议项 | 借鉴来源 | 涉及模块与具体改动 | 验收标准（DoD） | 预估成本 |
| :-: | :--- | :--- | :--- | :--- | :---: |
| **P1-1** | **Tauri 桌面端独立游戏子 WebView（60fps）+ 1:1 CSS 像素视口** | `ohmygame` (`game_view.rs`) | 1. `apps/desktop/src-tauri/src/lib.rs`：探索为桌面端游戏预览挂载透明定位子 WebView（规避 macOS WebKit iframe 30fps 限速，加载完毕显示）；<br>2. `ProjectPreviewView.tsx`：平板/手机视口切换改用真实 1:1 CSS 像素尺寸（面板窄于目标宽度时才收缩，不失真缩放） | Three.js 样板在 `GameStudio.app` 桌面预览帧率稳定 ≥ 55fps（对比原 iframe）；停靠栏拖动/关闭无几何残留重叠 | **M**（1–1.5 周） |
| **P1-2** | **3D/VFX 能力包升级：Blender 5.x 工具链 + 声明式 Web Effect Tree + `sculta` 外部探测** | `EL4CTEO/blender-skills`、`GameFactory-3A`、`sculta` | 1. `.agents/skills/gs-asset-3d-blender-and-gltf/` & `gs-asset-rigging-animation-audio/`：吸收 MIT `blender-skills` 的 `ok/pass` JSON 协议与 GLB 导出回读重校验；<br>2. `.agents/skills/gs-vfx-shader-and-textures/`：新增 Web Three.js 声明式 Effect Tree JSON 编译配方；<br>3. `capability-runner-service.ts`：在 `doctor` 增加用户自装 `sculta`（GPL-3.0 仅外部 CLI 调用）与 `ashfox`（MIT）可用性探测；洁净室为 `inspect-glb` 增加流形/连通性诊断 | 1. `gs-cap doctor` 正确识别外置 3D 工具；<br>2. Effect Tree 示例 JSON 可确定性编译出 Three.js 粒子预览；<br>3. 零 GPL 源码入仓 | **M**（1.5–2 周） |
| **P1-3** | **知识库 H1–H3 标题树切片 + SQLite FTS5 工具日志隔离 + 可逆增量压缩** | `PageIndex`、`context-mode`、`billion-context`（前序未落地项收口） | 1. `apps/server/src/services/project-knowledge-service.ts`：解析文档 H1–H3 标题大纲树与行号，支持 `worker_read_context` 按章节切片读取（严守 `(stat.dev, stat.ino)` + 大小写去重）；<br>2. `durable-execution-service.ts`：利用现有 `better-sqlite3` FTS5 隔离检索冗长测试/构建日志，升级历史压缩保持只追加前缀缓存 | 长文档按节读取返回精确行段；APFS 双重去重单测 100% 通过；长日志写入 FTS5 后注入上下文体积显著下降 | **M**（1.5 周） |
| **P1-4** | **`StudioBench`（Web 三阶段评测集）+ 单轮长等待优化** | `GameFactory-3A-GameBench`、`ohmygame` (`OMG_WAIT`) | 1. 建立 10–15 个 `engine=web` 黄金评测任务（白模 / 资产 / 集成三阶段 + 冻结 Rubric）；<br>2. 为 `gs-cap` 与异步工具调用提供可配置同步等待窗口（避免多轮空转轮询浪费 20k+ Token） | `StudioBench` 可一键无头跑分并产出结构化评测对比报告 | **M**（1 周） |

### 6.3 P2 — 平台化、递归自进化与生态扩展（6–12 周）

| 编号 | 建议项 | 借鉴来源 | 涉及模块与具体改动 | 验收标准（DoD） | 预估成本 |
| :-: | :--- | :--- | :--- | :--- | :---: |
| **P2-1** | **对比试探式自进化（Propose–Probe–Compose）+ 定时守护巡检** | `google-research/harness2`、`multica` | 1. `evolution-service.ts`：对高影响 `EvolutionProposal` 支持在隔离 Worktree 上对照失败工单跑一次对比 Probe，附实证分数再呈报；<br>2. `scheduler-service.ts`：增加可选的周期性守护任务（`REPO_MAP` 漂移校准、Wiki 死链体检、夜间 `StudioBench` 回归） | 自进化提案卡片展示 Probe 对比结果；定时巡检在后台安静执行并仅在发现退化时汇报 | **M–L**（2–3 周） |
| **P2-2** | **`.gamestudio/canvas/` 资产依赖画布 + Host 绑定密钥插件沙箱** | `ohmygame`（Canvas & Secrets） | 1. 在项目左树「资产/画布」入口承接 React Flow 资产流水线（数据隔离于 `.gamestudio/canvas/`，支持 JSON Schema 表单与 **Run from here** 级联生图/生音/编译）；<br>2. `StudioPluginService` 引入 `{{secret:name}}` Host 白名单代注入与脱敏日志环缓冲（为 Tier 3 付费多模态插件铺路） | 资产画布与主对话区互不遮挡；插件子进程无法读取明文 API Key，出站请求受 `hosts` 白名单约束 | **L**（3–4 周） |
| **P2-3** | **拓展 `claude`/`codex` 一级 ACP 发现 + Web 游戏本地联机/存档 SDK 评估** | `ohmygame`（`game-sdk`）、`t3code` | 1. `acp-provider-registry.ts` 补齐 `claude`、`codex` 原生自发现与配额画像；<br>2. 评估提供轻量可选 `@gamestudio/web-game-sdk` 插件（本地存档、本地多人测试房与 `--players 2` 双端试玩） | 多 CLI 发现覆盖率扩大；双端多人 Web 样板可通过 Playwright `--players 2` 验证房间同步 | **M–L**（2–3 周） |

---

## 七、风险边界与 `[待验证]` 清单

### 7.1 四条不可触碰的合规与架构红线

1. **开源协议隔离红线**：`wrong-nebula/sculta` 为 **`GPL-3.0`**，`multica-ai/multica` 为 **`NOASSERTION`**（及前序 `video2rig` / `hapi` / `Concat` 为 `AGPL-3.0`）。**严禁将上述仓库源码复制或静态链接入 GameStudio 仓库**；`sculta` 若采用，仅允许作为用户本机独立 CLI/MCP 二进制由 `CapabilityRunnerService` 按外部进程探测调用 `[已实证]`。
2. **三栏 UI 几何红线**：所有新增交互（`/save-skill`、预览错误条、资产画布入口、`SessionReceipt`）严禁突破 [`CONSTRAINTS.md §1`](../_ledger/CONSTRAINTS.md) —— 左侧项目树固定 `252px`，主对话区顶部不得堆叠冗余 Tab，右侧停靠栏维持 `340..680px` 并排压缩且不遮挡主画布 `[已实证]`。
3. **外置盘与知识库去重红线**：所有自动试玩录屏、截图、Probe 临时 Worktree 与缓存一律落盘 `/Volumes/FData/`（严禁污染 `/tmp`）；`project-knowledge-service.ts` 升级切片能力时严禁破坏 `(stat.dev, stat.ino)` + 大小写无关双重去重 `[已实证]`。
4. **Superintend 边界红线**：总控不得因引入新能力包而在 `coord_reply` / `coord_route` 中越界输出技术实现方案（[`CONSTRAINTS.md §5`](../_ledger/CONSTRAINTS.md)） `[已实证]`。

### 7.2 `[待验证]` 实机核验清单（开工前必测）

1. **Tauri 2.4 macOS 子 WebView 与主窗口重排兼容性 `[待验证]`**：`WhiteTowerAI/ohmygame` 的 `game_view.rs` 方案在 GameStudio 现有的 `PanelResizeHandle`（右侧停靠栏 `340..680px` 实时拖拽缩放）场景下，子 WebView 的坐标同步延迟与遮挡层级（如弹出 `account-menu-popover` / `subscription-quota-popover` 时是否会压住 Popover）须做 PoC 验证（`ohmygame` 通过把弹窗放在 HTML 内或临时隐藏/让位解决）。
2. **Playwright `--use-angle=metal` 在本机与 CI Runner 的稳定性 `[待验证]`**：需实测本机 Chromium/Playwright 使用 `--use-angle=metal` 跑 Three.js 场景时的真实帧率、截图耗时与 `/Volumes/FData` 磁盘占用；Linux 无头 CI Runner 需回退至 `--use-angle=swiftshader` 或 EGL。
3. **`sculta` CLI（`npx sculta-3d`）对 Web 游戏道具的产出质量 `[待验证]`**：`sculta` 强项为参数化硬表面/机械件（B-rep/CSG），对有机角色/风格化游戏道具的表现力与 Three.js 贴图材质兼容度需实测样板后再决定是否纳入默认推荐。
4. **`google-research/harness2` 对比 Probe 的 Token 成本上限 `[待验证]`**：在隔离 Worktree 上跑一轮双分支对比 Probe 会产生额外 CLI 调用开销，需在 P2 设计阶段测算单次 `dailyBudgetUsd` 占比并设置明确开关与成本上限。
5. **前序遗留 `[待验证]` 跟踪**：`sigee-hub/ashfox` 在本机 Node 版本下的实测构建耗时，以及 `magnitudedev/magnitude` 外置盘 Apple Silicon 推理吞吐仍待在对应 P1/P2 工单开工前实测闭合（见 [`github-stars-capability-integration-plan-v1.md §7.2`](github-stars-capability-integration-plan-v1.md)）。
