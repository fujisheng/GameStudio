---
status: canonical
version: 1.0
supersedes: ""
superseded_by: ""
---

# GitHub 收藏调研：AI 开发相关仓库思路盘点与 GameStudio 落地建议（v1）

> **调研基准日**：2026-12-09
> **调研账号**：[`fujisheng`](https://github.com/fujisheng)（通过本地 Ego Lite 浏览器登录态 `meta[name="user-login"]` 与本地 `git config user.name` 双源交叉核验确认）
> **数据口径**：公开 Stars 全量分页拉取共 **671** 个仓库（覆盖 5 个 GitHub Star Lists：`AI` 43 个、`APP` 17 个、`Unity` 298 个、`Keyboard` 84 个、`Other` 20 个，以及 209 个未归类星标）+ 公开 Forks 共 **6** 个；严守隐私红线，未触碰任何私有仓库、Token 或邮箱信息。
> **筛选与核实方法**：从 671 个 Stars + 6 个 Forks 中完整筛出 **64 个 AI 开发相关仓库**（含 `AI` List 全部 43 个 + 跨列表/未归类近期高相关仓库 17 个 + 历史/基座对照仓库 4 个），对 60 个核心仓库逐一拉取并核验了 GitHub 原始 `README.md`；文中严格区分 **`[已验证可复用]`**、**`[仅思路借鉴]`** 与 **`[待验证]`**，所有结论均标注来源仓库链接。

---

## 一、执行摘要（Top 8 高杠杆落地建议）

制作人的 GitHub 收藏高度聚焦于 **2026 年新一代 Agent 工程化基础设施** 与 **AI 原生游戏研发工作流**，呈现出六条极具一致性的演进主线：**多 CLI 订阅调度控制面 → 工具输出隔离与长会话压缩 → 无向量/AST 代码与文档知识图谱 → 确定性门禁与盲评飞轮 → CLI-First 引擎桥接 → 确定性资产管线**。

结合 GameStudio 现行基线（自研 ACP 调度引擎 + 隔离 Worktree 三级合入漏斗 + Wiki/三账本 + Codex 风格极简三栏 UI + `.gamestudio/gate.json`），提炼以下 **Top 8 落地建议**：

| 排序 | 落地方向 | 核心借鉴来源 | 对应 GameStudio 模块 | 复用定性 | 预期收益 | 优先级 |
| :---: | :--- | :--- | :--- | :--- | :--- | :---: |
| **1** | **工具输出沙箱隔离 + 模型驱动可逆分层压缩** | [`context-mode`](https://github.com/mksglu/context-mode)、[`billion-context`](https://github.com/ranxianglei/billion-context)、[`opencode-dynamic-context-pruning`](https://github.com/Tarquinen/opencode-dynamic-context-pruning) | `durable-execution-service.ts`、`acp-runtime-driver.ts` | 混合（`context-mode` 已验证可复用 / 压缩机制思路借鉴） | 将冗长测试/日志从上下文剥离至 SQLite FTS5 按需检索（标称降 99% 字节）；长会话压缩维持 96–99% Prefix Cache 命中率，避免窗口爆炸与失忆 | **P0** |
| **2** | **无向量 AST 代码图谱 + Wiki 标题树推理索引** | [`graphify`](https://github.com/Graphify-Labs/graphify)、[`GitNexus`](https://github.com/abhigyanpatwari/GitNexus)、[`codegraph`](https://github.com/colbymchenry/codegraph)、[`PageIndex`](https://github.com/VectifyAI/PageIndex) | `project-ledger-service.ts`（`REPO_MAP.md`）、`project-knowledge-service.ts` | 已验证可复用（本地 CLI/MCP）+ 思路借鉴（Wiki 树索引） | `REPO_MAP.md` 从目录树升级为符号调用/改动影响图谱（`impact`/`detect_changes`）；Wiki 走 Markdown 标题大纲树定位段落与行级引用，零向量库运维 | **P0** |
| **3** | **确定性质量门禁升级 + Scale 式盲评验收飞轮** | [`ub-mode`](https://github.com/unclebob/ub-mode)、[`effekseer-vfx-skill`](https://github.com/kanaworksai-hue/effekseer-vfx-skill)、[`rng-vfx`](https://github.com/MRRengi/rng-vfx)、[`AutoTavern`](https://github.com/MCG-NJU/AutoTavern) | `.gamestudio/gate.json`、QA Worker、`/api/projects/:projectId/evolution/reflect` | 思路借鉴（协议与流程落地）+ 工具可选复用 | 贯彻「**作者不自评**」原则：QA Worker 仅见 Rubric + 产物 + 构建哈希（防篡改证据）盲评；门禁引入复杂度/重复度检查；Skills 变更跑固定 A/B 基准回归 | **P0** |
| **4** | **ACP 执行体验升级：Session Goals + 改动导览 + 预览点选** | [`openchamber`](https://github.com/openchamber/openchamber)、[`orca`](https://github.com/stablyai/orca)、[`Codewhale`](https://github.com/codewhale-hq/Codewhale) | `scheduling-engine.ts`、`ExecutionInspectorDrawer.tsx` | 仅思路借鉴 | 停靠栏增加「改动分步导览（Changes Walkthrough）」与沙箱预览「元素点选注入提示词（Design Mode）」；复杂任务支持 Multi-Run 多模型 Worktree 赛马与 Session Receipt 存证 | **P1** |
| **5** | **可观测性强化：元数据级工具时序图 + 等待人工提醒** | [`oh-my-opencode-dashboard`](https://github.com/WilliamJudge94/oh-my-opencode-dashboard)、[`t3code`](https://github.com/pingdotgg/t3code)、[`hapi`](https://github.com/tiann/hapi) | `worker-activity-tracker.ts`、`ExecutionInspectorDrawer.tsx`、`apps/mobile` | 仅思路借鉴 | 抽屉内展示近 5 分钟工具调用时序、按模型维度 Token/成本拆解（不泄漏原始敏感输出）、卡点/等待人工声音与移动端一键审批 | **P1** |
| **6** | **游戏研发垂直 Skill 路由器 + 确定性资产管线** | [`awesome-gamedev-agent-skills`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills)、[`ashfox`](https://github.com/sigee-min/ashfox)、[`scenario-labs/skills`](https://github.com/scenario-labs/skills)、[`agent-sprite-forge`](https://github.com/0x0funky/agent-sprite-forge) | `local-skill-scanner.ts`、`engine=web` 脚手架、美术 Worker | 已验证可复用（Skills/CLI）+ 思路借鉴（路由与估价门禁） | 按项目引擎与任务自动路由挂载 2–3 个实机校验过的游戏开发 Skill；`engine=web` 引入 `.ashfox` Assets-as-Code 确定性编译（Git 可版本化）；付费生图/3D 前强制「消费前估价确认」 | **P1** |
| **7** | **CLI-First 引擎与策划工具桥接（替代重型 MCP 仪式）** | [`unity-cli`](https://github.com/youngwoocho02/unity-cli)、[`unity-control-protocol`](https://github.com/mflRevan/unity-control-protocol)、[`CLI-Anything`](https://github.com/HKUDS/CLI-Anything)、[`excel-mcp-server`](https://github.com/haris-musa/excel-mcp-server) | 未来多引擎 Runner、策划数值工作流 | 已验证可复用（`excel-mcp-server` / `ucp`）+ 思路借鉴 | 策划侧优先引入无 Excel 依赖的公式/Goal Seek 数值表工具；未来接入 Unity/Godot 引擎优先采用「单二进制 CLI + `--json` + 单行状态摘要」范式，避免多 Agent 重复维护复杂 MCP 桥 | **P2** |
| **8** | **受控自进化升级：Fresh-Context 复盘 + Instinct 沉淀 + 配置统一管理** | [`ECC`](https://github.com/affaan-m/ECC)、[`obra/superpowers`](https://github.com/obra/superpowers)、[`cc-switch`](https://github.com/farion1231/cc-switch) | `evolution/reflect`、`StudioSettingsView.tsx`、`acp-provider-registry.ts` | 已验证可复用（`superpowers` 已在本地生态）+ 思路借鉴 | 自进化提案引入「新上下文盲审复盘」与安全扫描规则（类 AgentShield）；设置中心整合多 CLI Provider / MCP / Skills 统一健康检查与切换 | **P2** |

---

## 二、收藏仓库全景清单（64 个入册 + 排除项汇总）

### 2.1 入册 AI 开发相关仓库全景表（按主题分组、热度降序）

> 标记说明：**来源**列 `AI` 表示位于制作人 GitHub `AI` Star List，`APP`/`Other` 表示位于对应 List，`未归类` 表示在 671 公开 Stars 中尚未划入 List；**复用定性**区分 `已验证可复用`（开源协议清晰、本地 CLI/MCP/Skill 形态可直接接入测试）、`仅思路借鉴`（定位为竞品工作台/独立应用或协议/风险受限，提炼机制改造 GameStudio）、`参考/待验证`（历史对照或源码细节待实测）。

#### 主题 1：多 CLI Agent 编排、工作台与多端控制 UI（13 个）

| # | 仓库（含链接） | 来源 | 一句话定位 | 语言 | Stars | 最近推送 | 收藏日期 | 复用定性 |
| :-: | :--- | :-: | :--- | :-: | --: | :-: | :-: | :-: |
| 1 | [stablyai/orca](https://github.com/stablyai/orca) | AI | 订阅制多 CLI Bot 舰队 IDE（桌面/移动/远程、Chat↔CLI、Worktree、Design Mode） | TS | 168,774 | 2026-12-09 | 2026-11-25 | 仅思路借鉴 |
| 2 | [farion1231/cc-switch](https://github.com/farion1231/cc-switch) | APP | Tauri+Rust 多 CLI（Claude/Codex/OpenCode 等）Provider、MCP、Skills、Prompt 一站式管家 | Rust | 160,146 | 2026-12-09 | 2026-03-25 | 仅思路借鉴 |
| 3 | [pingdotgg/t3code](https://github.com/pingdotgg/t3code) | AI | 开源多 CLI / ACP 编码代理控制面（跨设备、会话中切模型、手机审批、Worktree） | TS | 94,320 | 2026-12-09 | 2026-11-23 | 仅思路借鉴 |
| 4 | [bytedance/deer-flow](https://github.com/bytedance/deer-flow) | 未归类 | 长周期 SuperAgent Harness（子代理、沙箱、记忆、Skills、消息网关、姐妹评测工具 LLM Space） | Py | 86,304 | 2026-12-09 | 2026-03-05 | 仅思路借鉴 |
| 5 | [code-yeongyu/oh-my-openagent](https://github.com/code-yeongyu/oh-my-openagent) | AI | OmO 5.0 图工程与多模型 Agent 编排器（基于 pi 分支，含 CodeMode、记忆、DAG 视图） | TS | 71,411 | 2026-12-09 | 2026-01-27 | 仅思路借鉴 |
| 6 | [codewhale-hq/Codewhale](https://github.com/codewhale-hq/Codewhale) | AI | Rust 开源终端/Web/桌面编码 Agent（多代理舰队、OS 沙箱、可验证会话回执、/undo） | Rust | 41,233 | 2026-12-08 | 2026-05-06 | 仅思路借鉴 |
| 7 | [iOfficeAI/AionUi](https://github.com/iOfficeAI/AionUi) | 未归类 | 面向 20+ CLI Agent 的 24/7 开源 Cowork 协同工作台（ACP、自定义助手组队、远程访问） | TS | 34,755 | 2026-11-05 | 2026-03-22 | 仅思路借鉴 |
| 8 | [Yeachan-Heo/oh-my-codex](https://github.com/Yeachan-Heo/oh-my-codex) | AI | OpenAI Codex CLI 增强工作流层（Hooks、Agent Teams、HUD 状态栏、Skills） | TS | 33,921 | 2026-12-09 | 2026-05-09 | 仅思路借鉴 |
| 9 | [openchamber/openchamber](https://github.com/openchamber/openchamber) | 未归类 | 基于 OpenCode 的 Agentic 开发环境（Session Goals、Multi-Run+Fusion、改动导览、Live 预览） | TS | 13,632 | 2026-12-09 | 2026-03-18 | 仅思路借鉴 |
| 10 | [alvinunreal/oh-my-opencode-slim](https://github.com/alvinunreal/oh-my-opencode-slim) | AI | 轻量 OpenCode 多角色专家套件（混用多模型、按职责自动委派、阶段间 Oracle 评审） | TS | 10,496 | 2026-12-08 | 2026-01-27 | 仅思路借鉴 |
| 11 | [tiann/hapi](https://github.com/tiann/hapi) | 未归类 | 本地优先的远程/移动端 CLI 包装控制端（E2E 加密中继、无缝切换、语音输入、AFK 一键批） | TS | 5,573 | 2026-12-08 | 2026-03-22 | 仅思路借鉴 |
| 12 | [genex-games/genex-desktop](https://github.com/genex-games/genex-desktop) | AI | 开源 AI 原生游戏开发桌面端（多引擎 + 统一资产 MCP `Genex Tools` + 自动试玩） | TS | 938 | 2026-12-09 | 2026-12-09 | 仅思路借鉴 |
| 13 | [WilliamJudge94/oh-my-opencode-dashboard](https://github.com/WilliamJudge94/oh-my-opencode-dashboard) | AI | 本地只读 Agent 可观测面板（计划进度、脱敏工具元数据、按模型 Token 拆解、时序与提示音） | TS | 291 | 2026-03-14 | 2026-02-03 | 仅思路借鉴 |

#### 主题 2：Agent Harness、工程方法论、Skill 生态与订阅路由（10 个）

| # | 仓库（含链接） | 来源 | 一句话定位 | 语言 | Stars | 最近推送 | 收藏日期 | 复用定性 |
| :-: | :--- | :-: | :--- | :-: | --: | :-: | :-: | :-: |
| 14 | [mattpocock/skills](https://github.com/mattpocock/skills) | 未归类 | 面向真实工程（非 Vibe Coding）的小粒度、可组合 `.agents` 技能库 | Shell | 343,447 | 2026-12-09 | 2026-06-23 | 已验证可复用 |
| 15 | [obra/superpowers](https://github.com/obra/superpowers) | 未归类 | 完整 Agent 软件工程方法论技能框架（头脑风暴→规格→计划→TDD→子代理→验收） | Shell | 335,321 | 2026-12-08 | 2026-03-24 | 已验证可复用 |
| 16 | [affaan-m/ECC](https://github.com/affaan-m/ECC) | AI | Agent Harness 性能优化体系（72 角色 + 328 技能、新上下文自审、持续学习、AgentShield 安全扫描） | JS | 319,972 | 2026-12-07 | 2026-02-01 | 仅思路借鉴 |
| 17 | [gsd-build/get-shit-done](https://github.com/gsd-build/get-shit-done) | 未归类 | 轻量 Meta-Prompting、上下文工程与规格驱动系统（**已归档迁移至 `open-gsd/gsd-core`**） | JS | 64,070 | 2026-05-31 | 2026-03-13 | 参考/待验证 |
| 18 | [Wei-Shaw/sub2api](https://github.com/Wei-Shaw/sub2api) | AI | 订阅额度统一转 API 网关中转平台（**README 显式标注上游 ToS 封号风险**） | Go | 47,189 | 2026-12-09 | 2026-05-18 | 仅思路借鉴（高风险） |
| 19 | [awesome-opencode/awesome-opencode](https://github.com/awesome-opencode/awesome-opencode) | AI | OpenCode 生态精选索引（含纯 Markdown 持久记忆 `operator-memory`、OTel 追踪插件等） | JS | 11,257 | 2026-11-13 | 2026-01-27 | 参考/待验证 |
| 20 | [NoeFabris/opencode-antigravity-auth](https://github.com/NoeFabris/opencode-antigravity-auth) | 未归类 | OpenCode 接入 Antigravity OAuth 认证插件（非官方，存在封禁提示） | TS | 11,161 | 2026-11-13 | 2026-01-21 | 仅思路借鉴（高风险） |
| 21 | [unclebob/ub-mode](https://github.com/unclebob/ub-mode) | AI | 纪律化工程 Skill + 确定性质量门禁套件（`crapper` 复杂度/`dryer` 查重/`mutator` 变异测试） | MD | 9,351 | 2026-11-02 | 2026-10-30 | 已验证可复用 |
| 22 | [Waishnav/devspace](https://github.com/Waishnav/devspace) | AI | 无隐藏循环的极简 MCP Harness：连接外部宿主与本机多 CLI 子代理委派（并行 Worktree） | TS | 5,598 | 2026-12-05 | 2026-07-11 | 仅思路借鉴 |
| 23 | [jenslys/opencode-gemini-auth](https://github.com/jenslys/opencode-gemini-auth) | 未归类 | OpenCode 的 Gemini OAuth 插件（**个人账号已于 2026-06 停服，仅限组织企业版**） | TS | 1,779 | 2026-09-23 | 2026-03-05 | 参考/待验证（受限） |

#### 主题 3：上下文工程、长会话压缩、跨会话记忆与无向量/图谱知识库（10 个）

| # | 仓库（含链接） | 来源 | 一句话定位 | 语言 | Stars | 最近推送 | 收藏日期 | 复用定性 |
| :-: | :--- | :-: | :--- | :-: | --: | :-: | :-: | :-: |
| 24 | [Graphify-Labs/graphify](https://github.com/Graphify-Labs/graphify) | AI | Tree-sitter 确定性 AST + 文档/PDF/图像多模态知识图谱（零向量库、`EXTRACTED/INFERRED` 边标注） | Py | 158,947 | 2026-12-09 | 2026-04-09 | 已验证可复用 |
| 25 | [toeverything/AFFiNE](https://github.com/toeverything/AFFiNE) | APP | 本地优先、文档与无限白板融合的开源下一代知识库（CRDT、多视图数据表、Wiki 参考） | TS | 82,665 | 2026-12-09 | 2025-02-26 | 仅思路借鉴 |
| 26 | [colbymchenry/codegraph](https://github.com/colbymchenry/codegraph) | AI | Rust 内核预索引本地代码知识图谱（改动自动增量同步、框架路由感知、支持 20+ Agent） | TS/Rust | 79,932 | 2026-12-09 | 2026-05-21 | 已验证可复用 |
| 27 | [abhigyanpatwari/GitNexus](https://github.com/abhigyanpatwari/GitNexus) | AI | 零服务端代码智能引擎（符号/调用/执行流图谱，提供 `query`/`context`/`impact`/`trace`/`detect_changes`） | TS | 49,116 | 2026-12-09 | 2026-05-03 | 已验证可复用 |
| 28 | [VectifyAI/PageIndex](https://github.com/VectifyAI/PageIndex) | AI | 无向量、无分块的推理式文档大纲树索引 RAG（行级引用，标称降 97% 文档问答 Token） | Py | 40,944 | 2026-12-09 | 2026-01-31 | 仅思路借鉴 |
| 29 | [mksglu/context-mode](https://github.com/mksglu/context-mode) | AI | 免费本地插件：沙箱执行工具 + SQLite FTS5 索引全文，按需回传片段（上下文省 99% 字节） | JS | 35,271 | 2026-12-09 | 2026-10-16 | 已验证可复用 |
| 30 | [ranxianglei/billion-context](https://github.com/ranxianglei/billion-context) | AI | 模型驱动增量分层可逆上下文压缩插件（96–99% Prefix Cache 命中、附 1500 项第三方评测） | TS | 9,229 | 2026-12-09 | 2026-11-04 | 仅思路借鉴 |
| 31 | [Tarquinen/opencode-dynamic-context-pruning](https://github.com/Tarquinen/opencode-dynamic-context-pruning) | AI | OpenCode 动态上下文剪枝插件（向模型暴露 `compress` 工具按任务区间摘要；新开发转向 `Sleev`） | TS | 4,577 | 2026-12-03 | 2026-10-17 | 仅思路借鉴 |
| 32 | [SpillwaveSolutions/agent-brain](https://github.com/SpillwaveSolutions/agent-brain) | AI | 本地优先 Hybrid + GraphRAG 记忆 MCP 服务（FastAPI+ChromaDB、OAuth 2.1、多宿主安装器） | Py | 123 | 2026-09-19 | 2026-02-01 | 仅思路借鉴 |
| 33 | [MattMagg/claude-mem](https://github.com/MattMagg/claude-mem) | AI | Claude Code 会话自动捕获与 AI 压缩记忆插件（**注意：2-star 仓库且 README 顶部含加密代币推广，仅借鉴思路，不建议直接安装**） | - | 2 | 2026-03-09 | 2026-02-10 | 仅思路借鉴（警惕风险） |

#### 主题 4：软件 Agent 化、CLI-First / MCP / LSP 与逆向工具链（10 个）

| # | 仓库（含链接） | 来源 | 一句话定位 | 语言 | Stars | 最近推送 | 收藏日期 | 复用定性 |
| :-: | :--- | :-: | :--- | :-: | --: | :-: | :-: | :-: |
| 34 | [morluto/rea](https://github.com/morluto/rea) | AI | Reverse Engineer Anything：让编码 Agent 从应用行为到原生二进制级取证分析并重构功能 | TS | 494,403 | 2026-12-09 | 2026-10-10 | 已验证可复用 |
| 35 | [HKUDS/CLI-Anything](https://github.com/HKUDS/CLI-Anything) | AI | 将任意人类软件包装为 Agent 原生 CLI 与社区 Hub（配实时预览与轨迹循环） | Py | 72,159 | 2026-11-20 | 2026-03-25 | 仅思路借鉴 |
| 36 | [storytold/craft-anything](https://github.com/storytold/craft-anything) | AI | 纯 Rust 洁净室重构引擎：用真实检查工具拆解目标网站/应用/游戏 → AI 重写 → 相似度核验迭代 | Rust | 50,893 | 2026-12-09 | 2026-11-04 | 仅思路借鉴 |
| 37 | [CursorTouch/Windows-MCP](https://github.com/CursorTouch/Windows-MCP) | AI | Windows 原生 GUI 自动化与 QA 测试 MCP 服务（不依赖纯视觉，直接操作 UI 控件树） | Py | 12,662 | 2026-12-08 | 2026-10-24 | 已验证可复用（Win 端） |
| 38 | [modelcontextprotocol/csharp-sdk](https://github.com/modelcontextprotocol/csharp-sdk) | AI | 微软协作维护的官方 C# MCP SDK（含 MCP Apps UI 扩展与 MCP Skills 扩展） | C# | 4,682 | 2026-12-08 | 2026-02-12 | 已验证可复用 |
| 39 | [haris-musa/excel-mcp-server](https://github.com/haris-musa/excel-mcp-server) | 未归类 | 无需安装 Excel 的全功能表格 MCP 服务（内置 479 公式计算引擎、依赖溯源、Goal Seek、透视表） | Py | 4,415 | 2026-12-09 | 2026-03-02 | 已验证可复用 |
| 40 | [youngwoocho02/unity-cli](https://github.com/youngwoocho02/unity-cli) | 未归类 | 零 MCP、零依赖的 800 行 Go 单二进制 Unity 控制 CLI（自动发现实例、HTTP 直连） | Go | 317 | 2026-08-28 | 2026-04-09 | 仅思路借鉴 |
| 41 | [mflRevan/unity-control-protocol](https://github.com/mflRevan/unity-control-protocol) | 未归类 | Rust CLI + C# 桥接 Unity 控制协议（每命令输出 `--json` + 退出码 + 单行编辑器状态摘要，含截图录屏） | C#/Rust | 30 | 2026-10-13 | 2026-04-09 | 已验证可复用（Unity 场景） |
| 42 | [HYMMA/csharp-lsp-mcp](https://github.com/HYMMA/csharp-lsp-mcp) | AI | 基于 `csharp-ls` 的 C#/XAML 实时诊断、跳转定义、引用追踪与重命名预览 MCP 服务 | C# | 23 | 2026-03-02 | 2026-02-05 | 已验证可复用（C# 场景） |
| 43 | [P-de-Jong/codebridge-mcp](https://github.com/P-de-Jong/codebridge-mcp) | AI | 多窗口 VSCode 实例协同 HTTP MCP 扩展（共享实时 LSP 诊断、当前选区与打开文件） | TS | 2 | 2026-01-19 | 2026-02-05 | 仅思路借鉴 |

#### 主题 5：游戏引擎桥接、确定性资产管线与 AI 原生游戏开发（14 个）

| # | 仓库（含链接） | 来源 | 一句话定位 | 语言 | Stars | 最近推送 | 收藏日期 | 复用定性 |
| :-: | :--- | :-: | :--- | :-: | --: | :-: | :-: | :-: |
| 44 | [danielgatis/rembg](https://github.com/danielgatis/rembg) | AI | 开源图像去背景基础工具（CLI/Python/HTTP/Docker，2D 精灵与素材管线基石） | Py | 26,070 | 2026-12-08 | 2026-07-15 | 已验证可复用 |
| 45 | [CoplayDev/unity-mcp](https://github.com/CoplayDev/unity-mcp) | AI | 高成熟度 Unity Editor MCP 桥接（50 个聚焦工具入口、Unity 2021.3→6.x、配套 Autopilot 试玩） | C# | 16,553 | 2026-11-17 | 2026-01-21 | 已验证可复用（Unity 场景） |
| 46 | [gamedev-skills/awesome-gamedev-agent-skills](https://github.com/gamedev-skills/awesome-gamedev-agent-skills) | AI | 12 引擎 79 个实机校验游戏开发 Skills + 自动路由器（含 Three.js/Phaser/Unity/Godot/UE） | Py | 14,115 | 2026-12-07 | 2026-12-09 | 已验证可复用 |
| 47 | [0x0funky/agent-sprite-forge](https://github.com/0x0funky/agent-sprite-forge) | AI | 2D 精灵动画生成 Skill：批准 1 张主图 → 动作图生视频 → 确定性抠图/测帧循环/防滑步封装 | Py | 6,680 | 2026-12-05 | 2026-05-09 | 已验证可复用 |
| 48 | [zhongerxin/Cowart](https://github.com/zhongerxin/Cowart) | AI | 面向 Codex 的 tldraw 原生无限画布 MCP Widget（项目内持久化、圈选标注迭代图片/HTML/影片） | JS | 6,094 | 2026-12-09 | 2026-07-29 | 仅思路借鉴 |
| 49 | [scenario-labs/skills](https://github.com/scenario-labs/skills) | AI | 游戏美术全模态 Skills（模型路由、**消费前估价**、角色/品牌一致性 + 本地 Blender/Unity/UE 专家 Skill） | Py | 4,965 | 2026-12-08 | 2026-11-26 | 已验证可复用（本地 DCC 组）+ 思路借鉴 |
| 50 | [IvanMurzak/Unity-MCP](https://github.com/IvanMurzak/Unity-MCP) | AI | Unity AI Skills + MCP + CLI 一体化工具（单行特性把任意 C# 方法注册为 Agent 工具，强调省 Token） | C# | 4,818 | 2026-12-03 | 2026-01-23 | 已验证可复用（Unity 场景） |
| 51 | [CoderGamester/mcp-unity](https://github.com/CoderGamester/mcp-unity) | 未归类 | 经典 MIT 协议 Unity Editor MCP 插件（多 IDE/CLI 接入） | C# | 2,022 | 2026-10-11 | 2026-03-16 | 参考/待验证 |
| 52 | [Besty0728/Unity-Skills](https://github.com/Besty0728/Unity-Skills) | 未归类 | 基于 REST API 的 Unity 自动化 Skills 引擎（面向 Unity 2022.3+/Unity 6） | C# | 1,987 | 2026-12-08 | 2026-03-06 | 参考/待验证 |
| 53 | [canitcode/video2rig](https://github.com/canitcode/video2rig) | AI | AI 视频转 3D 骨骼动画工具（自模型首帧渲染→图生视频→双视角拟合为可编辑 Blender Action） | Py | 343 | 2026-11-03 | 2026-11-12 | 仅思路借鉴 |
| 54 | [liyingsong99/AIBridge](https://github.com/liyingsong99/AIBridge) | 未归类 | 全闭环 Unity AI 开发 Harness（本地工作流、代码索引、输入模拟、视觉核验、真机 Player 调试） | C# | 231 | 2026-12-08 | 2026-08-24 | 仅思路借鉴 |
| 55 | [kanaworksai-hue/effekseer-vfx-skill](https://github.com/kanaworksai-hue/effekseer-vfx-skill) | AI | 实时游戏特效 Skill：代码配方→编译器→真实引擎胶片截图→**独立盲审 Skill + 防篡改证据链** | Py | 225 | 2026-10-29 | 2026-11-03 | 已验证可复用（方法论+Skill） |
| 56 | [sigee-min/ashfox](https://github.com/sigee-min/ashfox) | AI | **Assets-as-Code 确定性编译器**：文本 `.ashfox` 编译为 3D 模型/建筑/精灵/VFX/立体声音效（支持 Three.js/Unity/Godot） | TS | 36 | 2026-12-09 | 2026-12-09 | 已验证可复用 |
| 57 | [MRRengi/rng-vfx](https://github.com/MRRengi/rng-vfx) | AI | 6 风格 × 3 引擎（Unity/UE/Three.js）程序化 Shader 特效 Skill，采用**盲测 A/B 对比验证** | Py | 15 | 2026-12-03 | 2026-11-03 | 已验证可复用 |

#### 主题 6：评测基准、仿真环境、游戏 AI 自动化与基座模型对照（7 个）

| # | 仓库（含链接） | 来源 | 一句话定位 | 语言 | Stars | 最近推送 | 收藏日期 | 复用定性 |
| :-: | :--- | :-: | :--- | :-: | --: | :-: | :-: | :-: |
| 58 | [Significant-Gravitas/AutoGPT](https://github.com/Significant-Gravitas/AutoGPT) | 未归类 | 早期自主多代理平台（已演进为低代码工作流与托管平台，作架构演进历史对照） | Py | 188,384 | 2026-12-09 | 2023-04-18 | 参考/待验证 |
| 59 | [deepseek-ai/DeepSeek-R1](https://github.com/deepseek-ai/DeepSeek-R1) | Other | 开源强推理基座模型里程碑（模型分级 Routing 成本/能力对照参考） | - | 92,084 | 2025-06-27 | 2025-02-05 | 参考/待验证 |
| 60 | [openai/gym](https://github.com/openai/gym) | 未归类 | 强化学习环境标准接口（与 `AutoTavern` 构成“确定性可复现仿真评测环境”谱系） | Py | 37,234 | 2026-03-26 | 2020-03-06 | 参考/待验证 |
| 61 | [zai-org/GLM-4.5](https://github.com/zai-org/GLM-4.5) | AI | ARC（Agentic/Reasoning/Coding）基座模型家族（已演进至 GLM-4.7，引入 Interleaved/Preserved Thinking） | Py | 4,430 | 2026-02-01 | 2026-01-27 | 参考/待验证 |
| 62 | [Tencent/behaviac](https://github.com/Tencent/behaviac) | 未归类 | 腾讯经典游戏 AI 行为树/状态机/HTN 框架（传统确定性游戏 AI 与 LLM 调度对照） | C# | 3,053 | 2023-07-07 | 2019-09-06 | 参考/待验证 |
| 63 | [Tencent/GameAISDK](https://github.com/Tencent/GameAISDK) | AI | 基于游戏画面图像的自动化测试与 AI 交互框架（UI/元素识别 + 动作闭环，已停更但架构经典） | C++ | 2,738 | 2021-05-17 | 2026-11-04 | 仅思路借鉴 |
| 64 | [MCG-NJU/AutoTavern](https://github.com/MCG-NJU/AutoTavern) | AI | 论文《Build, Don't Play》开源：确定性 Rust 模拟器 `TavernGym` + 960 题固定态决策评测集 `TavernBench` | Rust | 369 | 2026-11-04 | 2026-11-10 | 仅思路借鉴 |

### 2.2 排除项简要说明（口径闭合）

其余 **607 个公开 Stars** 与 **6 个公开 Forks** 经全量检索核对后与 AI 开发主线无关或仅属历史入门资料，予以简要排除：

- **Unity 传统客户端工程与渲染资产（约 340+ 个）**：含 `Unity` List（298 个）及近期渲染/ECS/网络框架（如 `Latios-Framework`、`HybridCLR`、`Luban`、`Arch`、`LockstepFramework`、`Effekseer`、`RmlUi`、`ToonShader`、`playcanvas/editor` 等），以及 1 个公开 Fork [`fujisheng/openupm`](https://github.com/fujisheng/openupm)。其中 `Luban` 配置表管线在主题 4 策划数值自动化章节作为衔接背景略提。
- **人体工学客制化键盘与嵌入式硬件（约 110+ 个）**：含 `Keyboard` List（84 个）、全部其余 5 个公开 Forks（`zmk-config-ego62`、`zmk-for-cygnus`、`zmk`、`Blue-Wizard-Mod`、`Adv360-Pro-ZMK`）及 STM32/ESP32/TinyUSB 等。
- **串流、系统效率与日常软件（约 130+ 个）**：如 `Sunshine` / `Moonlight`、`Deskflow`、`WindTerm`、`Immich`、`1Panel`、`3x-ui`、`Concat`、`Joplin`、`Electron`、`Hugo`、`Rust` 等。
- **早期通用 ML 学习资料与过时对话模型（约 20+ 个）**：如 `ChatGLM-6B`、`ML-For-Beginners`、`500-AI-Machine-learning-...-Projects`、早期 Unity 遗传算法/寻路 Demo（`ReGoap`、`RVO2-CS`）。


---

## 三、按主题归类的深度思路盘点

> 成本档位约定：**S** = 1–3 人日（脚本/Skill/配置级接入或小模块改动）；**M** = 1–2 人周（跨前后端或服务端子系统改造）；**L** = 3–6 人周（架构级新引擎/平台化子系统）。

### 主题 1：多 CLI Agent 编排、工作台与多端控制 UI

这一组仓库是与 GameStudio **生态位最直接重叠的标杆群体**（含 GameStudio 曾桥接过的 `orca`、近期高速增长的 `t3code` / `openchamber` / `Codewhale` / `genex-desktop`）。它们验证了“**订阅 CLI 优先 + 隔离 Worktree + 统一 Web/Desktop/Mobile 控制面**”正是 2026 年主流方向——GameStudio 在底层自研 ACP 与三级串行合入漏斗上已走在前列，但在**评审交互、多模型赛马、实时可观测与远端控制**上存在极高价值的可借鉴点。

1. **[openchamber/openchamber](https://github.com/openchamber/openchamber)** `[仅思路借鉴]`
   - **是什么**：基于 OpenCode 构建的开源 Agentic 开发环境（支持 Desktop/Web/VSCode/Mobile）。
   - **核心思路/机制**：
     1. **Session Goals**：为会话设定明确终点线，每轮结束后自动检查是否达成目标、遇阻或触发上限，关掉窗口后仍可后台持续推进。
     2. **Multi-Run + Fusion**：把同一任务同时分发给最多 5 个模型/会话（各自独立 Worktree），对比真实产出 Diff 后挑选最佳结果，或触发 **Fusion** 将多路优势合并到新会话。
     3. **Changes Walkthrough**：将大型 Diff 转为 AI 引导的分步阅读导览，按逻辑关联归组改动并解释上下游关系。
     4. **Live Preview 元素点选**：在对话旁直接预览运行中的应用，点击页面元素即可把上下文发给 Agent。
   - **对 GameStudio 改造点**：
     - 在 `ExecutionInspectorDrawer.tsx` 的「任务报告」与「沙箱预览」Tab 内分别增加 **Changes Walkthrough（分步改动导览）** 与 **Preview 元素点选注入**（严格停靠在右侧 `340..680px` 抽屉内，不遮挡中间主会话）。
     - 在 `scheduling-engine.ts` 预留 **Multi-Run 赛马模式**（利用现成 `WorktreeManager` 为高难 T3 任务并行起 2 个不同订阅模型 Worktree，汇总至人工裁决卡择优入 L0 合入队列）。
   - **预期收益**：大幅降低制作人评审长 Diff 的心智负担；Web 游戏 UI/样式迭代从“口头描述”变为“指哪改哪”。
   - **落地成本粗估**：Changes Walkthrough & Preview 点选为 **M（1–1.5 周）**；Multi-Run + Fusion 为 **M–L（2–3 周）**。

2. **[stablyai/orca](https://github.com/stablyai/orca)** `[仅思路借鉴]`
   - **是什么**：订阅制多 CLI Bot 舰队 IDE（支持本地/SSH/云 VM 运行时、桌面与移动端）。
   - **核心思路/机制**：
     1. **Chat ↔ 原始 CLI 无损互切**：同一会话可在 Chat UI 与原生终端之间自由切换而不丢失上下文。
     2. **行级 Diff 批注回流（Review AI Output）**：制作人在变更代码的具体行上留言，直接作为聚焦反馈发回 Agent 修订。
     3. **Design Mode**：在内置浏览器点击任意元素，提取 HTML/CSS/Selector 粘贴进 Agent 对话。
     4. **全功能 CLI 自举（Orca CLI）**：UI 上能做的一切操作均暴露 CLI 命令，供 Agent 反向驱动工作台。
   - **对 GameStudio 改造点**：
     - GameStudio 已完成去外部 Orca 依赖的自研 ACP 架构（`docs/tech/scheduling-acp-architecture.md`），最值得吸收的是 **行级 Diff 批注 → `coord_route(attach)` 精准追改** 与 **面向 Agent 的只读/操作 CLI 包装**。
   - **预期收益**：把“发现问题→口头描述文件路径和行号→二次派单”压缩为 1 次点击批注。
   - **落地成本粗估**：行级 Diff 批注为 **M（1 周）**。

3. **[pingdotgg/t3code](https://github.com/pingdotgg/t3code)** & **[tiann/hapi](https://github.com/tiann/hapi)** `[仅思路借鉴]`
   - **是什么**：`t3code` 是 MIT 协议的多 CLI / ACP 控制面（支持 Claude Code / Codex / OpenCode / Antigravity 及任意 ACP Agent）；`hapi` 是本地优先的远程/移动包装控制端。
   - **核心思路/机制**：
     - `t3code`：强调“**同一线程中途切模型/跨 Agent 接力**”（如 Claude 规划后交 Codex 写码）、极低掉帧性能预算（将掉帧视为 Bug）、以及 Tailscale / T3 Connect 远端接入。
     - `hapi`：强调 **AFK（离桌）手机一键审批**、**E2E 加密中继**、**本地终端与手机无缝接管** 与 **Web/原生语音听写控制**。
   - **对 GameStudio 改造点**：
     - 在 `apps/mobile` 优先收敛为「**AFK 审批 + 语音下达需求 + 工单进度推送**」轻量伴侣壳，不必在手机端硬塞桌面三栏重交互。
     - 在 `AcpProviderRegistry` 按 `t3code` 模式把 Claude Code、Codex CLI 纳入一级自发现 Provider（当前已内置 `opencode2` 与 `antigravity`）。
   - **预期收益**：补齐移动离桌审批场景，扩大制作人已有订阅 CLI 的复用范围。
   - **落地成本粗估**：扩展 ACP Provider 为 **S–M（3–5 人日）**；移动端 AFK 审批增强为 **M（1–2 周）**。

4. **[codewhale-hq/Codewhale](https://github.com/codewhale-hq/Codewhale)** `[仅思路借鉴]`
   - **是什么**：Rust 开源终端/Web/桌面编码 Agent，内置 50+ Provider、多代理舰队与 OS 级沙箱。
   - **核心思路/机制**：
     1. **OS 级沙箱 + 分级命令审批**（只读命令免批，变更类 Shell 命令支持 `y` 单次 / `a` 本会话放行同类 / `n` 拒绝）。
     2. **可验证会话回执（Verifiable Session Receipts）** 与 **一键 `/undo` 撤销上轮文件改动**。
   - **对 GameStudio 改造点**：
     - 在 `MergeQueueService` 与任务归档报告中生成结构化 **Session Receipt（会话回执 JSON）**：记录基线 SHA、变更文件哈希、执行模型/CLI 版本、Gate 每条退出码与耗时，作为不可篡改的交付存证。
   - **预期收益**：为 L0/L2 人工裁决与事后审计提供可机器验证的证据链（与主题 5 `effekseer-vfx-skill` 的防篡改证据高度互补）。
   - **落地成本粗估**：**S（2–3 人日）**。

5. **[genex-games/genex-desktop](https://github.com/genex-games/genex-desktop)** `[仅思路借鉴]`
   - **是什么**：直接对标“AI 原生游戏开发桌面端”的开源项目（2026-12-09 刚收藏，支持 UE/Unity/Godot/Roblox/Three.js 与本地模型）。
   - **核心思路/机制**：
     - **Genex Tools（单 CLI + 单 MCP 统一游戏资产门面）**：Agent 只需调用统一资产工具，由后端按资产类型自动路由至 3D（Tripo/Meshy）、骨骼绑定（Meshy）、动画、音频（ElevenLabs）与图像（fal/Blender）。
     - **主 Agent / Worker / Reviewer 混用模型** + **Agent 自主启动引擎并试玩验证**。
   - **对 GameStudio 改造点**：
     - 未来在 `packages/studio-mcp` 中规划一层 **统一游戏资产路由门面（Asset Gateway MCP）**，屏蔽底层生图/3D/音频供应商差异，使美术与程序 Worker 只需调用标准化工具契约。
   - **预期收益**：避免每个新项目或新引擎重复编写外部生成 API 胶水代码。
   - **落地成本粗估**：**M–L（2–3 周）**（具体引擎自动试玩接口实现细节标注为 `[待验证]`）。

6. **[WilliamJudge94/oh-my-opencode-dashboard](https://github.com/WilliamJudge94/oh-my-opencode-dashboard)** `[仅思路借鉴]`
   - **是什么**：本地只读的 OpenCode 多代理可观测面板。
   - **核心思路/机制**：
     - **严格脱敏原则**：绝不渲染原始 Prompt、工具参数或冗长原始输出，只展示元数据（当前工具名/状态/耗时、Checkbox 计划进度、后台委派任务树）。
     - **近 5 分钟工具调用频率时序图** + **按模型维度的 Token 成本拆解** + **进度推进/等待人工介入时的声音提醒**。
   - **对 GameStudio 改造点**：
     - 直接增强 `worker-activity-tracker.ts` 与 `ExecutionInspectorDrawer.tsx`：在现有 `liveActivity` 状态之上补充近 5 分钟工具频次迷你火花线、按模型/角色 Token 汇总，以及在 `StudioSettingsView.tsx` 常规项下提供可选的「等待人类确认提示音」开关。
   - **预期收益**：在保持极简界面清爽度的前提下，大幅提升后台长周期多 Worker 运行时的状态感知力。
   - **落地成本粗估**：**S（2–3 人日）**。

7. **编排器与多端同族补充（`deer-flow` / `oh-my-openagent` / `oh-my-opencode-slim` / `oh-my-codex` / `AionUi` / `cc-switch`）** `[仅思路借鉴]`
   - [`bytedance/deer-flow`](https://github.com/bytedance/deer-flow)：长周期 SuperAgent Harness，其姐妹项目 **LLM Space**（单步检视、失败回放、基准测试）提示 GameStudio 可为 `scheduling_effects` 与任务轨迹增加「失败步回放（Replay）」视图。
   - [`alvinunreal/oh-my-opencode-slim`](https://github.com/alvinunreal/oh-my-opencode-slim)：强调大任务按阶段推进且**每阶段之间插入独立 Oracle 架构评审**，非常契合 GameStudio 策划→程序→美术→QA 跨岗位交接点。
   - [`code-yeongyu/oh-my-openagent`](https://github.com/code-yeongyu/oh-my-openagent) & [`Yeachan-Heo/oh-my-codex`](https://github.com/Yeachan-Heo/oh-my-codex)：图工程（DAG 可视化）+ 快捷键切换思考深度（`/thinking`、`/efforts`）+ Hooks/HUD 思路，可用于优化总控派单时的推理档位动态调节。
   - [`farion1231/cc-switch`](https://github.com/farion1231/cc-switch) & [`iOfficeAI/AionUi`](https://github.com/iOfficeAI/AionUi)：前者以 Tauri+Rust 提供零手写 JSON/TOML 的多 CLI Provider/MCP/Skill 统一配置界面，后者提供 24/7 Cowork 助手编队体验；直接为 GameStudio `StudioSettingsView.tsx`「总控与 Agent」分类页提供配置可视化交互参考。

---

### 主题 2：Agent Harness、工程方法论、Skill 生态与订阅认证

这一组决定了 **Agent 的工程纪律与持续自进化能力**，也是制作人收藏中 Star 数最高（三个 30 万+ Star 仓库）的核心板块。

1. **[unclebob/ub-mode](https://github.com/unclebob/ub-mode)** `[已验证可复用]`
   - **是什么**：将严格软件工程纪律与**确定性代码质量门禁工具链**绑定的 Agent Skill。
   - **核心思路/机制**：
     - 两阶段原则：**First Make it Work**（TDD、第一性原理、先减后增、边界/类型/幂等纪律）→ **Then Make it Right**（修根因、测行为不测实现、强制跑确定性静态与动态质量指标）。
     - 配套三大确定性门禁工具：`crapper`（圈复杂度 + 覆盖率，`CRAP < 10`）、`dryer`（结构化代码查重 `< 0.8`）、`mutator`（变异测试，消灭未覆盖分支与存活变异体）。
     - 实操纪律：小步有序提交、守卫上下文窗口、强制清理 Worktree。
   - **对 GameStudio 改造点**：
     - 将其规则精简吸收进 GameStudio 程序岗 Role Contract 与 `.agents/skills/`；
     - 在 `.gamestudio/gate.json`（现仅 1 条 `monorepo-typecheck`）分层扩展快速确定性检查（如圈复杂度/重复代码/增量测试检查，严控单条 `<=30s` 符合 `CONSTRAINTS.md`），重型变异测试作为里程碑级夜间 QA 任务执行。
   - **预期收益**：把“代码整洁与测试充分”从软性提示词约束升级为**零 Token 确定性硬指标**。
   - **落地成本粗估**：Skill 规则接入 **S（1 人日）**；门禁脚本集成 **S–M（2–4 人日）**（`crapper`/`dryer`/`mutator` 对 TypeScript 支持度需实测，标 `[待验证]`）。

2. **[affaan-m/ECC](https://github.com/affaan-m/ECC)** `[仅思路借鉴]`
   - **是什么**：32 万 Star 的跨平台 Agent Harness 性能优化系统（72 角色 + 328 技能 + Hooks + 记忆 + 安全扫描）。
   - **核心思路/机制**：
     - 核心闭环：`plan -> test -> implement -> review -> verify -> remember -> improve`。
     - **Fresh-Context 自审（Review from a fresh context）**：编码完成后不沿用沾满偏见的原上下文，而是新起干净上下文审视变更。
     - **Instincts（直觉沉淀）与持续学习**：把反复成功的模式自动提炼为可复用 Skill/规则。
     - **AgentShield 安全扫描**：在 Harness 层检测提示注入、越权命令与供应链风险。
     - 核心格言：`Optimize the context window. Persist everything else.`
   - **对 GameStudio 改造点**：
     - GameStudio 已具备 `/api/projects/:projectId/evolution/reflect` 与 `/api/skills/health`，但目前缺少“触发审批前的自动化安全与效果体检”。可借鉴 ECC 的 **Fresh-Context Review** 改造 QA/Review Worker 触发方式，并在自进化提案入库前加入静态安全规则校验（防止恶意或污染性 Skill 写入 `.agents/skills/`）。
   - **预期收益**：让受控自进化真正闭环，显著降低“写码 Agent 自说自话通过验收”的漏检率。
   - **落地成本粗估**：**M（1–1.5 周）**。

3. **[obra/superpowers](https://github.com/obra/superpowers)** & **[mattpocock/skills](https://github.com/mattpocock/skills)** `[已验证可复用]`
   - **是什么**：前者是全流程规范化研发方法论技能集（本地环境已安装启用），后者是小粒度、高组合度的实战工程 Skills（强调不剥夺开发者控制权）。
   - **核心思路/机制**：
     - `superpowers`：先澄清规格（分段短块确认）→ 写出无歧义执行计划 → 红绿 TDD → 完成后强制运行验证命令再宣称完成。
     - `mattpocock/skills`：明确反思 GSD/BMAD 等重流程框架“接管一切导致流程自身出 Bug 难排查”的痛点，主张**小块、可编辑、可按需组合的 `.agents` 技能文件**。
   - **对 GameStudio 改造点**：
     - 对照 GameStudio 当前的 `local-skill-scanner.ts`，支持按项目在 `.agents/skills/` 中混编 `superpowers` 流程技能与轻量化原子技能，并提供“项目级技能启停与版本来源标识”，避免全量盲目注入撑爆 System Prompt。
   - **预期收益**：精准控制每个 Worker 的指令长度与行为稳定性。
   - **落地成本粗估**：**S（2–3 人日）**。

4. **[Waishnav/devspace](https://github.com/Waishnav/devspace)** `[仅思路借鉴]`
   - **是什么**：基于 MCP 的极简编码代理 Harness，强调“**自身绝不运行隐藏 Agent 循环**”，纯粹作为主对话 Agent 与本机多 CLI 子代理之间的无状态协议桥（自动分配隔离 Worktree 并返回 Diff 审核卡）。
   - **对 GameStudio 改造点**：印证了 GameStudio 将状态机下沉至确定性 `SchedulingEngine` + 极简 MCP 工具集（`coord_*` / `worker_*`）的架构正确性；其“对外暴露本机工作区 Diff 审核卡”的交互形态值得在 `ProjectDispatcherChatView.tsx` 中参考。
   - **落地成本粗估**：参考对齐，无独立改造开销。

5. **已迁移/高风险订阅认证类（`get-shit-done` / `sub2api` / `opencode-antigravity-auth` / `opencode-gemini-auth` / `awesome-opencode`）** `[参考/待验证]`
   - [`gsd-build/get-shit-done`](https://github.com/gsd-build/get-shit-done)：原仓已归档并重定向至 [`open-gsd/gsd-core`](https://github.com/open-gsd/gsd-core)（Meta-prompting 与 Spec-driven 思想在 GameStudio 规格/账本流中已部分吸收）。
   - [`Wei-Shaw/sub2api`](https://github.com/Wei-Shaw/sub2api)、[`NoeFabris/opencode-antigravity-auth`](https://github.com/NoeFabris/opencode-antigravity-auth)、[`jenslys/opencode-gemini-auth`](https://github.com/jenslys/opencode-gemini-auth)：均涉及订阅额度中转或非官方 OAuth 复用——**明确不建议内置进 GameStudio 产品本体**（`sub2api` README 显式警告上游 ToS 封号风险，`opencode-gemini-auth` 明确公告 2026-06 起 Google 已停服个人账号 OAuth）。GameStudio 坚持**原生调用官方/本地已授权订阅 CLI（ACP）**是最稳健合规的路线。
   - [`awesome-opencode/awesome-opencode`](https://github.com/awesome-opencode/awesome-opencode)：生态情报源，其中列出的 `@aerovato/operator-memory`（纯 Markdown 分区持久记忆，零向量库）与 `@telemetry-dev/opencode`（OpenTelemetry 追踪 Agent Turn/Tool）极值得后续定向追踪 `[待验证]`。

---

### 主题 3：上下文工程、长会话压缩、跨会话记忆与无向量/图谱知识库

这是本次调研中 **技术含金量最高、且与 GameStudio 架构痛点最严丝合缝的板块**。制作人收藏的多款爆款仓库形成了一个鲜明共识：**编码与研发场景正在集体告别“粗暴分块 + 重型向量库 RAG”，全面转向“工具输出沙箱 FTS5 隔离 + Prefix-Cache 友好增量压缩 + 确定性 AST 知识图谱 + 树状大纲推理检索”**。

1. **[mksglu/context-mode](https://github.com/mksglu/context-mode)** `[已验证可复用]`
   - **是什么**：免费、本地、零遥测的开源插件，已支持 11 种主流编码 Agent（含 OpenCode、Antigravity、Claude Code、Codex 等）。
   - **核心思路/机制**：
     - 拦截冗长的工具输出（大文件读取、测试日志、命令 stdout、网页抓取），在本地沙箱执行并将完整输出写入 **本地 SQLite FTS5 全文索引**；
     - 仅把极简摘要与查询句柄返回给模型，模型按需通过 FTS5 搜索提取所需片段——标称减少 **99% 上下文字节占用**。
   - **对 GameStudio 改造点**：
     - **短期可复用**：为本地接入的 OpenCode / Antigravity Worker 提供可选启用指南或工作区自动检测；
     - **中期内化**：在 GameStudio 服务端 `apps/server`（已内置 `better-sqlite3`！）中，对长测试输出、构建日志和 `workerLiveLogs` 建立 SQLite FTS5 索引，给 `worker_read_context` / 汇报摘要增加按关键词精准切片检索能力，避免 `collectIncrementalWorkSummary` 或历史上下文把数万行日志直接灌进 Prompt。
   - **预期收益**：显著延缓长任务上下文膨胀、降低 Token 消耗并提升模型注意力集中度。
   - **落地成本粗估**：外挂接入验证 **S（1 人日）**；内化至服务端 SQLite FTS5 索引 **M（1 周）**。

2. **[ranxianglei/billion-context](https://github.com/ranxianglei/billion-context)** & **[Tarquinen/opencode-dynamic-context-pruning](https://github.com/Tarquinen/opencode-dynamic-context-pruning)** `[仅思路借鉴]`
   - **是什么**：两者均为面向长周期编码会话的动态上下文压缩机制（后者主开发已迁移至 `Sleev` 本地代理）。
   - **核心思路/机制**：
     - `billion-context`（附开源论文与 1,500 项跨基准评测 `LongMemEval-S` / `ContextBench` / `MemoryAgentBench`）：采用 **Model-Driven Incremental Hierarchical Compression（模型驱动增量分层压缩）**——由模型自主决定何时压缩哪段已完成的任务区间，压缩结果**小范围增量落盘、可逆（支持解压回溯）、且严格保护 Prefix Cache 命中率在 96–99%**（压缩本身仅占 ≤2% 开销），在 1.48M Token 场景实现 30× 稳态压缩。
     - `opencode-dynamic-context-pruning`（DCP）：向模型暴露 `compress` 工具，在任务闭环节点把过时区间替换为高保真技术摘要，**绝不破坏底层持久化原始会话记录**（仅在发送给 LLM 前替换占位）。
   - **对 GameStudio 改造点**：
     - 直接升级 `durable-execution-service.ts` 中的 `compactProjectHistory` 与 `STATE_DIGEST.md` 记忆压缩机制：从“整段粗粒度归档压缩”升级为 **带区间句柄的分层增量压缩 + 原始消息只追加不覆盖 + 压缩块可按 ID 回查展开**，避免频繁全量改写系统前缀破坏总控常驻热会话的 Prompt Cache。
   - **预期收益**：总控常驻热会话可稳定跨越数十轮复杂自举迭代而不失忆、不掉缓存、不爆窗。
   - **落地成本粗估**：**M（1–2 周）**。

3. **[Graphify-Labs/graphify](https://github.com/Graphify-Labs/graphify)**、**[colbymchenry/codegraph](https://github.com/colbymchenry/codegraph)** & **[abhigyanpatwari/GitNexus](https://github.com/abhigyanpatwari/GitNexus)** `[已验证可复用]`
   - **是什么**：三款 2026 年爆发的本地确定性代码知识图谱引擎（零向量库，支持 MCP / CLI / Skill，均支持 OpenCode / Antigravity / Claude Code / Codex）。
   - **核心思路/机制**：
     - `graphify`（Apache-2.0，Python）：用 Tree-sitter 确定性解析代码 AST（0 LLM 成本），并对文档/PDF/图像跑语义层，生成 `graph.json` + `GRAPH_REPORT.md` + 可点击的交互式 `graph.html`；**每条边显式标注 `EXTRACTED`（源码实证）或 `INFERRED`（推断关联）**，杜绝黑盒幻觉。
     - `codegraph`（MIT，Rust 内核）：改动自动增量同步、框架路由感知、覆盖 20+ 主流 Agent，主打极致速度与“外科手术式上下文”。
     - `GitNexus`（零服务端，Node.js）：暴露极其清晰的 6 个 Agent 语义工具——`query`（找代码与执行流）、`context`（查符号调用者与依赖）、`impact`（**变更影响面分析**）、`trace`（两符号间路径追踪）、`detect_changes`（**评审 Git Diff 影响**）、`rename`（语义重命名）。
   - **对 GameStudio 改造点**：
     - **升级 `docs/_ledger/REPO_MAP.md`**：当前 `refreshProjectLedgers` 仅扫描目录树生成静态文件清单；可引入本地 AST 索引（直接复用 `codegraph` / `GitNexus` MCP 或内嵌轻量 Tree-sitter 摘要）在 `REPO_MAP.md` 旁维护模块依赖图与关键入口符号表。
     - **接入 L0/L1 合入前影响面检查**：在总控派单前或 L1 整合者解决冲突前调用 `impact` / `detect_changes`，精准识别本次改动触及哪些协议 Schema、前后端接口与测试套件。
   - **预期收益**：大幅减少 Worker 盲目 `grep` 与全文件扫描的轮次和 Token，降低跨模块漏改风险。
   - **落地成本粗估**：接入外部 MCP 试点 **S（1–2 人日）**；深度融入 `project-ledger-service.ts` 为 **M（1–2 周）**。

4. **[VectifyAI/PageIndex](https://github.com/VectifyAI/PageIndex)** `[仅思路借鉴]`
   - **是什么**：MIT 协议的无向量、无分块推理式文档索引 RAG（标称在文档问答中节省 97% Token 并提供行级引用）。
   - **核心思路/机制**：不把文档切碎做向量近似匹配，而是像人类查目录一样先构建**层级文档大纲树（Outline Tree）**，由 LLM/路由推理直接定位到包含答案的精确章节与行号，只把目标页面/段落送入上下文。
   - **对 GameStudio 改造点**：
     - GameStudio 的 Wiki（`project-knowledge-service.ts`）天然全是结构化 Markdown 文档！无需引入 ChromaDB 或嵌入模型，只需在 `buildKnowledgeIndexMarkdown` 扫描时**为每篇 `canonical` 文档提取 H1–H3 标题树 + 行号范围**，再通过 `worker_read_context` 暴露按「文档路径 + 章节标题/行范围」精确拉取的能力。
   - **预期收益**：完美解决长策划案/技术规范全篇注入太费 Token、仅给 180 字 `excerpt` 信息又太少的两难矛盾，零额外基础设施依赖。
   - **落地成本粗估**：**S（2–3 人日）**。

5. **[toeverything/AFFiNE](https://github.com/toeverything/AFFiNE)**、**[SpillwaveSolutions/agent-brain](https://github.com/SpillwaveSolutions/agent-brain)** & **[MattMagg/claude-mem](https://github.com/MattMagg/claude-mem)** `[仅思路借鉴]`
   - `AFFiNE`：文档 + 白板 + 多视图数据表融合与本地优先 CRDT 架构，为 GameStudio Wiki 未来演进「策划文档内嵌关系图/数值表预览」提供 UX 灵感（注意严守极简原则，不做臃肿重编辑器）。
   - `agent-brain`：FastAPI + ChromaDB + GraphRAG 的本地 MCP 记忆服务，其**一套插件包通过 CLI 转换为多宿主原生配置格式**的封装思路可参考，但对 GameStudio 而言重型 Python+向量库栈不如前述无向量方案轻量。
   - `MattMagg/claude-mem`：其“会话捕获 → AI 压缩 → 跨会话注入”概念已被 GameStudio 三账本 + `STATE_DIGEST.md` 覆盖；**风险提示**：该 2-star 仓库 README 顶部存在加密代币推广链接，严禁直接安装运行。

---

### 主题 4：软件 Agent 化、CLI-First / MCP / LSP 与逆向工具链

这一组揭示了一个至关重要的工程拐点：**MCP 适合“跨宿主工具发现与标准资源协议”，但高频、重型的本地软件控制正在向「CLI-First（薄单二进制 + `--json` + 退出码 + 简短状态回执）」回归**。

1. **[youngwoocho02/unity-cli](https://github.com/youngwoocho02/unity-cli)** & **[mflRevan/unity-control-protocol](https://github.com/mflRevan/unity-control-protocol)** `[仅思路借鉴 / Unity 场景可复用]`
   - **是什么**：两款拒绝重型 MCP 仪式的原生 Unity 控制 CLI（前者 800 行 Go 单二进制 HTTP 直连；后者 Rust CLI + C# WebSocket 桥接 `ucp`）。
   - **核心思路/机制**：
     - `unity-cli` 直击痛点：重型 MCP 往往需要 Python 运行时、繁琐配置与数万行协议胶水，且每个新 Agent 都要配一遍；单二进制 CLI 让**任何会跑 Shell 的 Agent 开箱即用**。
     - `ucp` 的输出设计堪称 Agent CLI 教科书：每条命令同时返回结构化 `--json`、标准退出码、以及**一行紧凑的编辑器状态回执**（如 `[editor] play mode · scene GetStarted_Scene · console clean`），还原生支持多视角截图与慢放录屏（`record capture --slowdown 4`）供视觉核验。
   - **对 GameStudio 改造点**：
     - 确立 GameStudio 的 **“薄 MCP + 厚 CLI”工具设计原则**：调度/权限/状态机用极简 MCP（现有 `gs-coord` / `gs-worker`），而面向游戏引擎、打包、截图核验、素材编译等重操作一律提供带 `--json` 与单行状态摘要的 CLI 命令，大幅降低工具 Schema 占用的上下文 Token。
   - **预期收益**：跨 Claude Code / Codex / OpenCode / Antigravity 零适配成本，大幅节省工具定义 Token。
   - **落地成本粗估**：架构规范沉淀 **S（1 人日）**；未来接入 Unity 引擎直接复用 `ucp` 为 **S–M（3–5 人日）**。

2. **[HKUDS/CLI-Anything](https://github.com/HKUDS/CLI-Anything)** `[仅思路借鉴]`
   - **是什么**：提出“今日软件服务人类，明日用户是 Agent”，自动化将任意桌面/专业软件包装为 Agent 原生 CLI 并形成 `CLI-Hub` 市场。
   - **核心思路/机制**：围绕软件能力生成确定性 CLI Harness + 实时预览 + 轨迹验证循环（CAD、3D 场景、游戏玩法、字幕等）。
   - **对 GameStudio 改造点**：GameStudio 本身也可参照此思路提供一个轻量 **`gs` CLI**（如 `gs knowledge search`、`gs gate run`、`gs preview capture`），让任意接入的外部 CLI Agent 都能自助驱动工作台能力。
   - **落地成本粗估**：**M（1 周）**。

3. **[haris-musa/excel-mcp-server](https://github.com/haris-musa/excel-mcp-server)** `[已验证可复用]`
   - **是什么**：MIT 协议的跨平台 Excel MCP 服务（基于 `openpyxl` + 内置 479 个 Excel 公式计算引擎，无需安装 Microsoft Excel）。
   - **核心思路/机制**：支持读写公式/动态数组、跨 Sheet 依赖追踪（`trace precedents/dependents`）、**分步公式求值调试**、以及 **Goal Seek（单变量数值反推求解）** 与图表/透视表。
   - **对 GameStudio 改造点**：
     - 游戏策划的核心资产之一就是**数值表（Excel / Luban 配置表）**。在 GameStudio 策划 Worker 能力包中集成 `excel-mcp-server` 后，策划 Agent 可直接演算战斗/经济曲线、反推数值平衡点并校验公式错误，无缝衔接制作人收藏过的 `Luban` 导表管线。
   - **预期收益**：把 GameStudio 策划岗从“只写 Markdown 文字案”真正扩展到“可演算的数值平衡工程”。
   - **落地成本粗估**：**S（1–2 人日）**。

4. **[morluto/rea](https://github.com/morluto/rea)** & **[storytold/craft-anything](https://github.com/storytold/craft-anything)** `[已验证可复用 / 思路借鉴]`
   - **是什么**：`rea`（已安装在本机技能库 `reverse-engineer-anything`）让 Agent 从应用行为到原生二进制取证还原机制；`craft-anything` 是纯 Rust 洁净室重构引擎，用真实检查工具拆解目标网站/游戏 → 驱动编码 Agent 洁净室重写 → 逐项比对相似度并由人工审批越界项。
   - **对 GameStudio 改造点**：
     - `craft-anything` 的 **“目标拆解 → 洁净室实现 → 自动化相似度核验（每项给出对齐度分值）→ 规则外人工拍板”** 非常适合作为 GameStudio“游戏竞品拆解与复刻/二创工作流”（结合本机 `reconstructing-games` Skill）的标准闭环模板。
   - **预期收益**：把复刻/原型验证从“肉眼大致像”变成“逐条可量化核验”。
   - **落地成本粗估**：工作流 Skill 与验收模板化 **S–M（3–5 人日）**。

5. **IDE / OS / SDK 桥接补充（`Windows-MCP` / `modelcontextprotocol/csharp-sdk` / `csharp-lsp-mcp` / `codebridge-mcp`）**
   - [`CursorTouch/Windows-MCP`](https://github.com/CursorTouch/Windows-MCP) `[已验证可复用（Win 端）]`：不依赖纯视觉即可操作 Windows 控件树，适合未来 GameStudio Windows 桌面端/Unity Windows 构建的 GUI QA 自动化。
   - [`modelcontextprotocol/csharp-sdk`](https://github.com/modelcontextprotocol/csharp-sdk) `[已验证可复用]`：官方 C# MCP SDK，注意其新增了 **`Extensions.Apps`（在 MCP 宿主内渲染交互式 UI）** 与 **`Extensions.Skills`**，值得跟踪作为 `packages/studio-mcp` 协议演进参考。
   - [`HYMMA/csharp-lsp-mcp`](https://github.com/HYMMA/csharp-lsp-mcp) & [`P-de-Jong/codebridge-mcp`](https://github.com/P-de-Jong/codebridge-mcp)：分别将 Roslyn/`csharp-ls` 实时诊断与多窗口 VSCode 实时编辑上下文暴露给 Agent，适合未来接入 C#/Unity 项目时显著降低“盲写编译报错”轮次。

---

### 主题 5：游戏引擎桥接、确定性资产管线与 AI 原生游戏开发

这是 **GameStudio 相对通用编码工作台（Cursor/Codex/t3code）建立差异化护城河的决胜领域**。制作人 2026 年 11–12 月最新星标高度集中在此，清晰勾勒出“**实机校验过的游戏开发 Skill + Assets-as-Code 确定性资产编译 + 视频/生图驱动的工业化管线 + 独立盲审质检**”的下一代 AI 游戏生产线。

1. **[gamedev-skills/awesome-gamedev-agent-skills](https://github.com/gamedev-skills/awesome-gamedev-agent-skills)** `[已验证可复用]`
   - **是什么**：Apache-2.0 协议、覆盖 12 大游戏引擎（Three.js、Phaser、PixiJS、Unity 6.3 LTS、Godot 4.7、Unreal 5.8 等）的 **79 个实机校验游戏开发 Skills + 自动路由器**。
   - **核心思路/机制**：
     - **Router 按需加载**：开发者只需描述要做什么，路由器识别项目引擎与任务类型，仅加载最匹配的 **2–3 个 Skill**，避免上下文过载；
     - **美术指导化而非一次性抽卡**：锁定视觉靶标 → 批量成组产出资产家族 → 确定性归一化 → 进引擎实机校验；
     - **版本锚定与实机验证**：每条 Skill 锚定真实引擎版本并在真实工具链编译/运行过。
   - **对 GameStudio 改造点**：
     - 立即增强 `local-skill-scanner.ts` 与总控派单路由：在 `.agents/skills/` 中引入针对 `engine=web`（Three.js / Phaser / PixiJS）的精选子集，并学习其 **Skill Router 元数据匹配机制**（基于 `project.engine` + 任务标签只向 Worker 注入最相关的 2–3 个 Skill，而非全量塞入）。
   - **预期收益**：直接提升 GameStudio 当前 `engine=web` 与未来多引擎生成游戏的代码一次通过率与视觉水准。
   - **落地成本粗估**：精选 Skill 引入与路由规则配置 **S（2–3 人日）**。

2. **[sigee-min/ashfox](https://github.com/sigee-min/ashfox)** `[已验证可复用]`
   - **是什么**：MIT 协议、TypeScript 编写的 **Deterministic Assets-as-Code（资产即代码）编译器**（支持 Three.js / Unity / Godot / Minecraft）。
   - **核心思路/机制**：
     - 用纯文本 `.ashfox` 源码统一编写 **5 类游戏资产**（骨骼 3D 模型、参数化建筑、像素精灵/九宫格 UI/无缝地砖、程序化 VFX、多声道真立体声 DSP 音效）；
     - **天然 Git 可版本化、Diff 可审阅、编译结果 100% 确定性**（输出 `GLB` 含 LOD 与挂点 `.hooks.json`、`PNG` 含法线贴图、`WAV/OGG`），且附带 Three.js SDK 绑定。
   - **对 GameStudio 改造点**：
     - **与当前 `engine=web` 绝配！** Web/Three.js 游戏原型最大短板是 AI 难以稳定产出风格统一、可迭代微调的 3D 模型、精灵与音效；将 `ashfox` CLI 作为美术/程序 Worker 的标准资产编译工具，所有 `.ashfox` 源码纳入 Git 与 Worktree 评审，编译产物直接进游戏预览！
   - **预期收益**：把 AI 生成游戏资产从“不可控抽卡黑盒”变为“像写代码一样可审查、可增量修改、零外部 API 费用的确定性管线”。
   - **落地成本粗估**：CLI 试点接入 + 编写 GameStudio 配套 Skill **S（2–3 人日）**。

3. **[kanaworksai-hue/effekseer-vfx-skill](https://github.com/kanaworksai-hue/effekseer-vfx-skill)** & **[MRRengi/rng-vfx](https://github.com/MRRengi/rng-vfx)** `[已验证可复用]`
   - **是什么**：两套 MIT 协议的游戏实时特效 Agent Skill（前者覆盖 Effekseer/Godot/Unity，后者覆盖 6 种画风 × Unity/UE/Three.js 程序化 Shader 特效）。
   - **核心思路/机制**（**超越特效本身，对 GameStudio 评测体系极具启发**）：
     - **完整工业化迭代环**：`设计简报 → 纹理 → 代码配方 → 官方编译器校验 → 真实引擎双假人场景连拍胶片（Filmstrip）+ 像素标记 → 单点修正 → 独立评审`。
     - **“作者绝不给自己打分”原则（`vfx-review`）**：由完全独立的 Reviewer Agent 仅根据固定 Rubric 对渲染胶片打分，**不给 Reviewer 看源码配方**，杜绝“看了代码就脑补效果很好”的确认偏误。
     - **防篡改证据链（Tamper-evident Evidence）**：将评审结论与具体构建哈希、真实渲染胶片强绑定。
     - **盲测 A/B 验证（`rng-vfx`）**：同一条 Prompt 分别跑“无 Skill”与“带 Skill”两个全新 Agent 进行盲评对比，用实证证明 Skill 确实带来质变而非心理安慰。
   - **对 GameStudio 改造点**：
     - 直接抽离为 GameStudio **Scale 式独立 QA 盲审机制**与 **Skill A/B 有效性评测规范**（详见第四、五节）；同时 `rng-vfx` 的 Three.js 纯 Shader 程序化特效 Skill 可直接服务 `engine=web` 3D 游戏项目。
   - **预期收益**：彻底根治 Agent “自写自夸”的虚假验收问题，让 Skill 库自进化具备量化准入门槛。
   - **落地成本粗估**：Three.js VFX Skill 接入 **S（1 人日）**；独立盲审 QA 协议落地 **M（1 周）**。

4. **[scenario-labs/skills](https://github.com/scenario-labs/skills)**、**[0x0funky/agent-sprite-forge](https://github.com/0x0funky/agent-sprite-forge)**、**[danielgatis/rembg](https://github.com/danielgatis/rembg)** & **[canitcode/video2rig](https://github.com/canitcode/video2rig)** `[混合：部分可复用 / 部分思路借鉴]`
   - **核心思路/机制**：
     - `scenario-labs/skills`（MIT）：两大亮点——① **消费前估价（Price before spending）**，调用付费多模态生成前先向制作人报预算；② 剥离云端依赖的 **本地 DCC 专家 Skill 组**（驱动 Blender/Maya/ZBrush/UE/Unity，每个目录明确记录“构建来源与实测验证边界”）。
     - `agent-sprite-forge`（MIT）：**“1 张经人工审批的主图 → 每动作 1 段图生视频 → 确定性 Python 管线（软抠图/对齐/实测循环帧/按触地脚防滑步调速/色板锁定）→ 导出引擎帧序列”**，完美解决 AI 2D 精灵动画帧间闪烁与滑步顽疾。
     - `rembg`（MIT）：标准去背景底座 CLI/HTTP 服务。
     - `video2rig`（AGPL-3.0，仅思路借鉴）：用自有 3D 模型渲染双视角首帧 → 图生视频 → 自动拟合为可编辑的 Blender 骨骼 Action（含武器/道具刚体同步追踪）。
   - **对 GameStudio 改造点**：
     - 在 GameStudio 预算控制（`dailyBudgetUsd`）与多模态工具调用之间引入 **Price-before-spending 确认门**（金额超阈值自动发决策卡给制作人）；
     - 面向 2D Web/Unity 游戏的美术 Worker 管线，采用 `agent-sprite-forge` 的 **“先批主图关键帧 → 再批动作序列 → 确定性脚本后处理”** 两段式人机协同卡点，大幅省算力且锁风格一致性。
   - **落地成本粗估**：预算估价确认卡 **S（2–3 人日）**；2D 精灵管线 Skill 封装 **S–M（3–5 人日）**。

5. **[zhongerxin/Cowart](https://github.com/zhongerxin/Cowart)** `[仅思路借鉴]`
   - **是什么**：MIT 协议、基于 `tldraw` 的原生无限画布 MCP Widget（遵循 Agent Plugins v1.0.0 规范，画布数据持久化在用户项目 `canvas/` 目录）。
   - **核心思路/机制**：支持在画布内并排放图/HTML 原型/分镜影片，制作人直接在图片上**涂鸦圈选标注**并提交标注截图，Agent 生成干净新图摆在原图旁边做视觉对比。
   - **对 GameStudio 改造点**：中长期可在 `ProjectKnowledgeBaseView.tsx` 或右侧停靠检查栏「预览」Tab 中提供轻量 **“截图圈选标注 → 发送给美术/前端 Worker 修改”** 交互（数据落盘至项目 `docs/art/canvas/`，受现行知识库索引与外置盘约束保护）。
   - **预期收益**：打通游戏美术概念迭代与 UI 视觉走查最自然的“红笔圈改”反馈闭环。
   - **落地成本粗估**：轻量截图画笔标注 **M（1–1.5 周）**；完整 tldraw 无限画布 **L（3 周+）**。

6. **Unity 引擎闭环桥接族（[`CoplayDev/unity-mcp`](https://github.com/CoplayDev/unity-mcp)、[`IvanMurzak/Unity-MCP`](https://github.com/IvanMurzak/Unity-MCP)、[`liyingsong99/AIBridge`](https://github.com/liyingsong99/AIBridge)、[`CoderGamester/mcp-unity`](https://github.com/CoderGamester/mcp-unity)、[`Besty0728/Unity-Skills`](https://github.com/Besty0728/Unity-Skills)）** `[Unity 阶段可复用 / 思路借鉴]`
   - **核心对比与提炼**：
     - `CoplayDev/unity-mcp`（16.6k Stars，MIT）生态最成熟，50 个聚焦工具入口且配套开源自动试玩器 `Autopilot`；
     - `IvanMurzak/Unity-MCP`（4.8k Stars，Apache-2.0）的杀手级设计是 **单行 C# Attribute 即可把任意项目方法注册为 Agent 工具**，同时提供 CLI 降 Token 开销；
     - `liyingsong99/AIBridge`（MIT）最贴近真实游戏团队全流程：不仅管编辑器，还打通了 **Play Mode 输入模拟（点击/拖拽/长按）+ 截图/GIF 录制 + 真机/Player 运行时日志与性能采样 + 临时 C# 诊断脚本执行**。
   - **对 GameStudio 改造点**：当 GameStudio 从 `engine=web` 扩展至 `engine=unity` 时，直接以 `AIBridge` 的闭环验收能力（编译→单测→输入模拟→截图→真机日志）为蓝本，底层桥接按 `ucp`（CLI-First）或 `CoplayDev`/`IvanMurzak` 择优适配器化接入。
   - **落地成本粗估**：Unity 引擎适配专项 **L（3–4 周）**。

---

### 主题 6：评测基准、仿真环境、游戏 AI 自动化与基座模型对照

这一组直接回应制作人提到的 **“Scale 式数据与评测基础设施”** 视角：虽然本次收藏中没有直接出现 Scale AI / Langfuse / Promptfoo 等传统 SaaS 评测平台，但制作人精准收藏了游戏领域最具代表性的 **确定性仿真基准 + 视觉自动化测试 + 盲评 A/B 套件**。

1. **[MCG-NJU/AutoTavern](https://github.com/MCG-NJU/AutoTavern)** `[仅思路借鉴]`
   - **是什么**：南京大学与上海 AI Lab 论文《*Build, Don't Play: Self-Improving LLM Research Agents Develop a Hearthstone Battlegrounds AI That Rivals Top Players*》的开源代码与基准集（MIT，Rust 引擎 + Python 绑定）。
   - **核心思路/机制**：
     - **核心范式 “Build, Don't Play”**：与其让昂贵 LLM 逐帧低效硬玩游戏，不如让自进化研究型 Agent **构建、评测并迭代确定性策略/工具代码**；
     - **确定性高保真仿真器（`TavernGym`）+ 固定状态决策评测集（`TavernBench`：8 大类 40 场景 960 道带标准标签与存档态的评测题）**，同时评测模型决策质量与 **Tool-Use 准确度**。
   - **对 GameStudio 改造点**：
     - **构建 GameStudio 自己的 `StudioBench` 内部评测飞轮**：
       1. 沉淀固定存档态的黄金测试集（如 20–50 个真实游戏开发/自举工单快照：初始 Git SHA + 制作人 Prompt + 验收断言 + 预期路由/拆单结果）；
       2. 每当修改总控 Prompt、升级 ACP 模型、调整 `.agents/skills/` 或审批自进化提案时，在隔离 Worktree 上批量重放黄金集，产出 **通过率、Gate 一次过率、Token 成本、平均耗时、盲审得分** 五维对比报告；
       3. 对游戏项目本身，引导策划/程序 Worker 为核心玩法（如三消/卡牌/数值战斗）生成 **无头确定性模拟器（Headless Simulator）**，让 Agent 跑千局自动数值平衡与胜率回归，而不是靠人工肉眼试玩！
   - **预期收益**：把 GameStudio 的“自进化（Evolution）”从凭感觉调 Prompt 升级为 **数据驱动的 Scale 式闭环评测基础设施**。
   - **落地成本粗估**：`StudioBench` MVP（15–20 条核心回归用例 + 批跑脚本）为 **M（1–2 周）**；游戏无头仿真 Skill 模板为 **S（2–3 人日）**。

2. **[Tencent/GameAISDK](https://github.com/Tencent/GameAISDK)** `[仅思路借鉴]`
   - **是什么**：腾讯开源的基于游戏画面的自动化测试框架（Client 采帧 → UI/GameReg 识别元素/数字/血条 → 动作回放）。仓库自 2021 年已停更且依赖老旧 TensorFlow/CUDA，不可直接复用。
   - **对 GameStudio 改造点**：保留其 **“画面采集 + 结构化元素识别 + 动作输入闭环”** 的模块划分，在 2026 年改用 **Playwright（Web 游戏）+ VLM 视觉断言 / 引擎原生状态钩子（类似 `AIBridge`/`ucp`）** 轻量化重构为 GameStudio 的游戏可玩性自动验收（Playtest Gate）。
   - **落地成本粗估**：Web 游戏 Playtest 冒烟模板 **S–M（3–5 人日）**。

3. **基座模型与历史演进对照（`GLM-4.5` / `DeepSeek-R1` / `AutoGPT` / `openai/gym` / `Tencent/behaviac`）** `[参考/待验证]`
   - [`zai-org/GLM-4.5`](https://github.com/zai-org/GLM-4.5)（已演进至 GLM-4.7）与 [`deepseek-ai/DeepSeek-R1`](https://github.com/deepseek-ai/DeepSeek-R1)：其 **Interleaved Thinking / Preserved Thinking**（交错思考与跨轮保留思考链）机制提示 GameStudio 的 T1/T2/T3 模型分级路由应区分「高频快工具调用型（T1/T2）」与「深推理规划/排障型（T3）」，并注意不同模型在 ACP 会话恢复时对思考块的兼容处理。
   - [`Significant-Gravitas/AutoGPT`](https://github.com/Significant-Gravitas/AutoGPT) 与 [`Tencent/behaviac`](https://github.com/Tencent/behaviac)：构成绝佳反面与正面教材——无约束自由循环（早期 AutoGPT）极易发散烧钱，而把确定性状态机/行为树骨架（`behaviac` / GameStudio `SchedulingEngine`）与 LLM 局部创造力结合，才是工业级可靠 Agent 系统的正解。


---

## 四、与 GameStudio 现状逐条映射矩阵

以下按 GameStudio 当前五大核心子系统，将本次调研提炼的能力与现行代码架构逐条精准对齐，并标注是否触碰 `CONSTRAINTS.md` 硬约束：

### 4.1 `engine=web`（及后续多引擎演进）

| GameStudio 现状 | 现存短板 / 瓶颈 | 借鉴来源与对应改造 | 复用级别 |
| :--- | :--- | :--- | :---: |
| `scaffoldStarterWebGame` 支持 Web 游戏脚手架与三消等自测闭环；主要依赖手写 HTML/Canvas/TS 代码与外部静态图片 | ① 缺少针对 Three.js/Phaser/PixiJS 的实机校验垂直 Skill 路由；② 3D 模型/精灵/VFX/音效缺乏可 Git 版本化的确定性生产管线；③ 缺乏玩法数值无头模拟与自动化试玩验收 | ① 引入 [`awesome-gamedev-agent-skills`](https://github.com/gamedev-skills/awesome-gamedev-agent-skills) 的 Web 引擎子集 + 按引擎自动路由 2–3 Skill；<br>② 试点 [`ashfox`](https://github.com/sigee-min/ashfox) `.ashfox` Assets-as-Code 确定性编译输出 GLB/PNG/WAV；<br>③ 接入 [`rng-vfx`](https://github.com/MRRengi/rng-vfx) Three.js 程序化特效 Skill 与 [`agent-sprite-forge`](https://github.com/0x0funky/agent-sprite-forge) 2D 帧动画两段式审批流；<br>④ 借鉴 [`AutoTavern`](https://github.com/MCG-NJU/AutoTavern) 为核心玩法生成无头确定性模拟器跑平衡回归；<br>⑤ 未来扩 Unity 引擎时采纳 [`unity-control-protocol`](https://github.com/mflRevan/unity-control-protocol) CLI-First + [`AIBridge`](https://github.com/liyingsong99/AIBridge) 全闭环模式 | 混合（Skill/CLI 可复用，流程借鉴） |

### 4.2 总控-Worker 自研 ACP 调度与隔离 Worktree

| GameStudio 现状 | 现存短板 / 瓶颈 | 借鉴来源与对应改造 | 复用级别 |
| :--- | :--- | :--- | :---: |
| `apps/server/src/scheduling/` 已落地自研 ACP 引擎、`AcpProviderRegistry`（内置 `opencode2`/`antigravity`）、工具级权限沙箱、`EffectsQueue`、隔离 Worktree、L0/L1/L2 三级串行合入漏斗、`WorkerActivityTracker`；`durable-execution-service.ts` 支持 `compactProjectHistory` | ① 冗长测试/日志直接进入上下文导致长任务膨胀；② `compactProjectHistory` 为全段归档压缩，对总控热会话 Prefix Cache 不够友好且不可逆展开；③ ACP Provider 尚未默认覆盖 Claude Code / Codex；④ 复杂架构决策单路盲跑，缺乏多模型赛马与可验证回执存证 | ① Worker 工具日志/构建输出引入 [`context-mode`](https://github.com/mksglu/context-mode) 思路，基于 `better-sqlite3` FTS5 沙箱索引按需切片检索；<br>② 升级 `compactProjectHistory` 借鉴 [`billion-context`](https://github.com/ranxianglei/billion-context) & [`opencode-dynamic-context-pruning`](https://github.com/Tarquinen/opencode-dynamic-context-pruning) 实现**区间级可逆增量压缩 + Prefix Cache 保护**；<br>③ 扩展 `AcpProviderRegistry` 原生接入 Claude Code / Codex（对齐 [`t3code`](https://github.com/pingdotgg/t3code)），**严禁集成高 ToS 风险中转工具**；<br>④ 在 `MergeQueueService` 生成 [`Codewhale`](https://github.com/codewhale-hq/Codewhale) 式 **Verifiable Session Receipt**；中期在 `WorktreeManager` 上支持 [`openchamber`](https://github.com/openchamber/openchamber) 式 **Multi-Run 多模型对照与择优合入** | 混合（`context-mode` 可复用，内核改造借鉴） |

### 4.3 Wiki 知识库与三账本长期记忆

| GameStudio 现状 | 现存短板 / 瓶颈 | 借鉴来源与对应改造 | 复用级别 |
| :--- | :--- | :--- | :---: |
| `project-knowledge-service.ts` 扫描根目录与 `docs/`（APFS 双重去重 + YAML Frontmatter 生命周期 + 分类筛选）；`project-ledger-service.ts` 维护 `CONSTRAINTS.md`、`REPO_MAP.md`、`STATE_DIGEST.md` | ① `REPO_MAP.md` 目前仅是文件目录树，不含符号依赖与改动影响面，Worker 仍需大量 `grep`；② `buildKnowledgeIndexMarkdown` 仅注入标题 + 180 字摘要，长文档检索粒度粗；③ 策划数值表（Excel）尚未纳入 Agent 可演算工具链 | ① 借鉴 [`PageIndex`](https://github.com/VectifyAI/PageIndex) 零向量树状索引思想：在 `project-knowledge-service.ts` 扫描 Markdown 时抽取 **H1–H3 大纲树与行号范围**，通过 `worker_read_context` 支持按章节精确读取（**严格保持现有 `(stat.dev, stat.ino)` 与大小写去重逻辑不动**）；<br>② 引入 [`GitNexus`](https://github.com/abhigyanpatwari/GitNexus) / [`codegraph`](https://github.com/colbymchenry/codegraph) / [`graphify`](https://github.com/Graphify-Labs/graphify) 思路与本地 CLI，将 `REPO_MAP.md` 升级为可查 `impact`/`detect_changes` 的确定性 AST 依赖图谱，边关系标注 `EXTRACTED/INFERRED`；<br>③ 为策划岗接入 [`excel-mcp-server`](https://github.com/haris-musa/excel-mcp-server) 实现无 Excel 公式校验与 Goal Seek 平衡演算 | 混合（MCP/CLI 可复用，Wiki 大纲树自研轻量） |

### 4.4 极简三栏 UI 与多端壳（严守 `CONSTRAINTS.md`）

| GameStudio 现状 | 现存短板 / 瓶颈 | 借鉴来源与对应改造（含硬约束合规校验） | 复用级别 |
| :--- | :--- | :--- | :---: |
| `AppShell.tsx`（`252px` 左树 + 左下极简头像菜单）+ `ProjectDispatcherChatView.tsx`（纯净主会话流）+ `ExecutionInspectorDrawer.tsx`（`340..680px` 右侧并排停靠检查栏）+ `StudioSettingsView.tsx`（5 分类设置中心）+ `apps/desktop`（Tauri）+ `apps/mobile`（Capacitor） | ① 大 Diff 评审门槛高，缺少分步导览与行级批注回流；② 沙箱预览 Tab 仅能看画面，无法点击 UI 元素反向传给 Agent；③ 后台多 Worker 并行时缺少工具频次火花线与等待人工声音提醒；④ 移动端尚未聚焦 AFK 一键审批与语音输入 | ① **右侧停靠栏增强**（严格留在 `ExecutionInspectorDrawer.tsx` 的 `340..680px` 停靠区，绝不浮层遮挡主会话）：增加 [`openchamber`](https://github.com/openchamber/openchamber) 式 **Changes Walkthrough（分步改动导览）**、[`orca`](https://github.com/stablyai/orca) 式 **行级批注回流** 与 **Preview 元素点选（Design Mode）**；<br>② **元数据可观测增强**：借鉴 [`oh-my-opencode-dashboard`](https://github.com/WilliamJudge94/oh-my-opencode-dashboard) 在抽屉 Worker 卡片展示近 5 分钟工具调用火花线与按模型 Token 拆解；等待人类确认提示音开关收入 `StudioSettingsView.tsx`「常规与外观」（**绝不散落到左下角页脚**）；<br>③ **配置可视化**：借鉴 [`cc-switch`](https://github.com/farion1231/cc-switch) 在设置中心「总控与 Agent」统一管理多 CLI Provider / MCP / Skills 健康状态；<br>④ **移动端定位收敛**：借鉴 [`hapi`](https://github.com/tiann/hapi) & [`t3code`](https://github.com/pingdotgg/t3code)，将 `apps/mobile` 打磨为离桌审批 + 语音下达需求 + 进度推送伴侣；<br>⑤ **复用 `--gs-*` 令牌与 6 套调色板**，全改动保持零新增顶栏、零冗余 Tab | 仅思路借鉴 |

### 4.5 评测门禁、QA 验收与受控自进化

| GameStudio 现状 | 现存短板 / 瓶颈 | 借鉴来源与对应改造 | 复用级别 |
| :--- | :--- | :--- | :---: |
| `.gamestudio/gate.json` 当前仅配置 1 条 `monorepo-typecheck`（`25s`）；`docs/qa/verification-baseline.md` 定义全量单测 + API + Playwright 验收；服务端具备 `/api/projects/:projectId/evolution/reflect` 与 `/api/skills/health` | ① 确定性门禁维度偏窄（只查类型，未覆盖代码复杂度/重复度/关键增量单测）；② Worker 容易“自写自评”，缺少独立上下文盲审与防篡改证据绑定；③ 自进化提案与 Skill 增改缺乏类似 Scale AI 的固定黄金基准集做量化 A/B 回归 | ① **确定性门禁分层扩展**：借鉴 [`ub-mode`](https://github.com/unclebob/ub-mode)，在 `.gamestudio/gate.json` 内按 `<=30s` 约束补充增量受影响单测与轻量静态复杂度/重复检查（重型变异测试放里程碑夜间任务）；<br>② **独立盲审（Independent Blind Review）**：借鉴 [`effekseer-vfx-skill`](https://github.com/kanaworksai-hue/effekseer-vfx-skill)（`vfx-review`）与 [`ECC`](https://github.com/affaan-m/ECC)（Fresh-Context Review），高优先级任务在合入前由全新上下文的 QA/Review Worker 仅凭 Rubric + Diff/截图 + **构建哈希防篡改回执**打分；<br>③ **Scale 式内部评测飞轮（`StudioBench`）**：借鉴 [`AutoTavern`](https://github.com/MCG-NJU/AutoTavern)（固定状态 960 题基准）与 [`rng-vfx`](https://github.com/MRRengi/rng-vfx)（With/Without Skill 盲测 A/B），沉淀 20–50 个真实工单黄金快照集，任何总控策略或 Skill 进化提案须跑通基准回归并展示提升幅度后方可审批转正；<br>④ **安全与预算门禁**：借鉴 `ECC` AgentShield 校验自进化生成的 Skill 文本，借鉴 [`scenario-labs/skills`](https://github.com/scenario-labs/skills) 在高费用多模态调用前增加 **消费前估价确认卡** | 思路借鉴 + 工具可选复用 |

---

## 五、优先级路线建议与风险红线

### 5.1 分阶段落地路线图

#### 阶段一：Quick Wins（1–2 周，高杠杆、低改造成本）

1. **Wiki 标题大纲树索引 + 按章节精准读取（借鉴 `PageIndex`）** — `S（2–3 人日）`
   - 改造点：`project-knowledge-service.ts` 解析 Markdown H1–H3 与起止行号；`worker_read_context` 支持按标题/行段切片读取。
   - 验收指标：长规范文档注入 Token 降低 ≥60%，保持 APFS 双重去重测试 100% 全绿。
2. **结构化 Session Receipt（会话回执）与元数据可观测增强（借鉴 `Codewhale`、`oh-my-opencode-dashboard`）** — `S（2–3 人日）`
   - 改造点：`MergeQueueService` 产物增加 JSON 回执（基线 SHA、变更哈希、CLI/模型版本、Gate 逐条退出码与耗时）；`ExecutionInspectorDrawer.tsx` 补充近 5 分钟工具频次火花线与可选等待人工提示音（开关放 `StudioSettingsView.tsx`）。
   - 验收指标：Playwright `1360x860` 0 console errors，停靠栏几何不重叠，每条合入工单具备可机读回执。
3. **Web 游戏垂直 Skill 包 + 资产即代码试点（复用 `awesome-gamedev-agent-skills`、`ashfox`、`rng-vfx`、`excel-mcp-server`）** — `S（2–3 人日）`
   - 改造点：挑选适配 `engine=web`（Three.js/Phaser）与策划数值表的 MIT/Apache-2.0 Skill/MCP，在 `local-skill-scanner.ts` 增加基于引擎与任务标签的按需路由（单次只注入 2–3 个最相关 Skill）。
   - 验收指标：在 `Match3` 或新建 Three.js Web 游戏项目上跑通“策划数值演算 + `.ashfox` 资产编译 + 特效预览”端到端样板。
4. **工具输出瘦身试点（复用 `context-mode` + `GitNexus`/`codegraph` 外部接入验证）** — `S（1–2 人日）`
   - 改造点：先以可选本地插件/MCP 方式接入 OpenCode/Antigravity Worker 做对比实测，量化工具输出字节削减率与 `grep` 轮次下降幅度，作为阶段二服务端内化决策依据。

#### 阶段二：中期结构性升级（3–6 周，夯实核心壁垒）

1. **上下文工程内核升级：SQLite FTS5 日志索引 + 可逆分层压缩（借鉴 `context-mode`、`billion-context`、`opencode-dynamic-context-pruning`）** — `M（1.5–2 周）`
   - 改造点：复用 `apps/server` 现有 `better-sqlite3` 为构建/测试/Worker 实时日志建立 FTS5 检索句柄；升级 `durable-execution-service.ts` 的 `compactProjectHistory` 为保留原始历史、支持区间展开且保护 Prefix Cache 的增量分层压缩。
2. **Scale 式盲审与 `StudioBench` 自进化评测飞轮（借鉴 `ub-mode`、`effekseer-vfx-skill`、`AutoTavern`、`ECC`）** — `M（1.5–2 周）`
   - 改造点：落地「作者不自评」独立上下文 QA 评审流程；扩充 `.gamestudio/gate.json` 快速确定性静态检查；建立 20+ 真实工单黄金快照集与一键批量 A/B 回归脚本，接入 `/api/projects/:projectId/evolution/reflect` 审批视图。
3. **`REPO_MAP.md` 升级为 AST 语义影响图谱（借鉴 `GitNexus`、`graphify`、`codegraph`）** — `M（1–2 周）`
   - 改造点：`project-ledger-service.ts` 集成轻量 AST 符号与模块依赖提取，在派单与 L1 冲突解决前自动计算改动影响面（`impact`/`detect_changes`），每条边标注 `EXTRACTED/INFERRED`。
4. **评审与预览交互跃迁：Changes Walkthrough + 行级批注 + Live Preview 元素点选（借鉴 `openchamber`、`orca`）** — `M（1.5–2 周）`
   - 改造点：全部收敛在右侧停靠检查栏（`ExecutionInspectorDrawer.tsx`），不破坏中间主会话纯净流；新增预算「消费前估价」决策卡（借鉴 `scenario-labs/skills`）。
5. **多 CLI 扩展与移动端 AFK 伴侣（借鉴 `t3code`、`hapi`、`cc-switch`）** — `M（1–2 周）`
   - 改造点：`AcpProviderRegistry` 原生扩展 Claude Code / Codex；设置中心统一呈现各 CLI/MCP/Skill 健康度；`apps/mobile` 优化离桌一键审批与语音下发需求。

#### 阶段三：长期护城河（2–3 个月+，平台化与多引擎跃迁）

1. **Multi-Run 多模型 Worktree 赛马与 Fusion 融合（借鉴 `openchamber`）** — `L（3 周）`
   - 针对高价值 T3 架构/美术任务，在隔离 Worktree 上并行驱动 2–3 个订阅模型输出方案，结合 `StudioBench`/QA 盲评指标由制作人一键择优或融合合入。
2. **多引擎 CLI-First 适配器与统一资产网关（借鉴 `unity-control-protocol`、`AIBridge`、`genex-desktop`、`CLI-Anything`）** — `L（4–6 周）`
   - 从 `engine=web` 正式拓展至 `engine=unity` / `godot`，采用薄单二进制 CLI（`--json` + 退出码 + 单行引擎状态摘要 + Play Mode 截图/录屏）接管编辑器与真机调试，并配套统一游戏资产路由 MCP（`Asset Gateway`）与可控成本的 2D/3D/音频自动化管线。
3. **项目级视觉圈改画布（借鉴 `Cowart`、`AFFiNE`）** — `L（3–4 周）`
   - 在项目 `docs/art/canvas/` 提供轻量级截图与概念图涂鸦圈选标注能力，打通“红笔圈改 → 局部重绘/改 UI → 前后并排对比”的游戏美术协同闭环。

---

### 5.2 合规、安全与技术债务风险红线

本次核验 60 份原始 README 过程中发现以下**必须明确规避的坑点**：

1. **上游账号封禁与 ToS 红线**：
   - [`Wei-Shaw/sub2api`](https://github.com/Wei-Shaw/sub2api) README 明确声明存在违反上游条款与封号风险；
   - [`NoeFabris/opencode-antigravity-auth`](https://github.com/NoeFabris/opencode-antigravity-auth) 为非官方 OAuth 插件，存在账号受限风险；
   - [`jenslys/opencode-gemini-auth`](https://github.com/jenslys/opencode-gemini-auth) 已明确公告 2026-06-18 起 Google 停服消费级个人账号 Gemini CLI OAuth。
   - **决策建议**：GameStudio 严禁内嵌任何第三方中转/破解 OAuth 机制，坚持通过自研 ACP 驱动用户本机合法登录的官方订阅 CLI 或官方 API Key。
2. **供应链与低信誉仓库风险**：
   - [`MattMagg/claude-mem`](https://github.com/MattMagg/claude-mem) 仅有 2 Stars 且 README 顶部嵌入 Solana 加密代币推广链接，**禁止直接安装**，仅作跨会话压缩概念参考。
   - 所有外部 Skill/MCP 引入 GameStudio 前均须核查开源协议（如 `hapi`、`opencode-dynamic-context-pruning`、`video2rig` 为 AGPL-3.0，仅可借鉴思路不可复制源码进 MIT/闭源工程）。
3. **上游仓库迁移与演进动态**：
   - [`gsd-build/get-shit-done`](https://github.com/gsd-build/get-shit-done) 已归档迁移至 `open-gsd/gsd-core`；
   - [`Tarquinen/opencode-dynamic-context-pruning`](https://github.com/Tarquinen/opencode-dynamic-context-pruning) 新特性研发已迁移至跨 Harness 本地代理 `Sleev`；
   - [`Tencent/GameAISDK`](https://github.com/Tencent/GameAISDK) 已停更 5 年（2021），仅借鉴视觉闭环架构思想。

---

### 5.3 调研证据与核验留痕

- **账号核验**：Ego Lite（`ego-browser v2.2.1`）访问 `https://github.com` 读取 `<meta name="user-login">` 得 `fujisheng`，与本地 `git config --get user.name`（`fujisheng`）完全一致。
- **全量覆盖核验**：GitHub Public API 分页拉取全部 671 个公开 Stars（含 `starred_at`）及 6 个公开 Forks；通过 Ego Lite 核对 `/stars/fujisheng/lists/ai` 全部 2 页共 43 个仓库，与 API 数据交叉差集为 `0`（无漏项）。
- **一手源核验**：对全部 60 个重点 AI 开发仓库逐一拉取并阅读 GitHub `HEAD/README.md`，文中标注为 `[待验证]` 的项（如 `crapper`/`dryer`/`mutator` 对 TypeScript 适配度、`genex-desktop` 引擎自动试玩底层协议、`@aerovato/operator-memory` 与 `@telemetry-dev/opencode` 实测兼容性）均未越界臆测。
- **原始缓存目录**：过程抓取 JSON/摘要落盘于外置盘忽略目录 `/Volumes/FData/GameStudio/artifacts/research-github-stars/`（不含任何私有仓库、Token 或邮箱信息），零写入系统盘 `/tmp`。
