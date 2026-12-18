---
status: canonical
version: 1.0
doc_type: architecture
wiki: true
ticket: tkt-6b442ff8
updated_at: 2026-12-17
supersedes: ""
superseded_by: ""
---

# GameStudio 平台级多阶段演进与插件化生态规划（v1）

> **关联工单**：`tkt-6b442ff8`（岗位：`Platform Roadmap & Task Planning Engineer` · 范围：**仅规划不实施**）  
> **上游依据**：[`github-recent-stars-and-ohmygame-research-v1.md`](github-recent-stars-and-ohmygame-research-v1.md)（`tkt-d714c977`）、[`github-stars-capability-integration-plan-v1.md`](github-stars-capability-integration-plan-v1.md)、[`unity-web-capability-ecosystem-and-cui-cli-plan-v1.md`](unity-web-capability-ecosystem-and-cui-cli-plan-v1.md)  
> **约束基线**：[`CONSTRAINTS.md`](../_ledger/CONSTRAINTS.md)、[`STATE_DIGEST.md`](../_ledger/STATE_DIGEST.md)（v0.4.14 + Super Agent Harness v2 + Capability Pack v2 + 统一插件平台 v1）  
> **规划口径**：本文基于现行主干源码只读核查与上游调研证据，围绕 **Agent 能力进化、Studio 通用性、游戏资产管线搭配、21+ 能力包体系优化、插件化架构与未来扩展性** 五大支柱，输出可执行、带显式依赖 DAG、优先级（P0–P2）与阶段验收方向的完整实施蓝图。

---

## 一、执行摘要与总体演进定位

### 1.1 现状盘点：我们已经站稳了什么，真正的缺口在哪里

基于仓库源码与 `STATE_DIGEST.md`（2026-12-17）的核查，GameStudio 已建成行业领先的 **工程治理与多 CLI 协同底座**，但在 **运行时实机闭环、无项目通用域、资产管线联动与深层插件化运行时** 四个维度存在清晰的结构性留白：

| 支柱维度 | 已上线基线（不重复建设） | 源码核查确认的真实缺口（本规划攻坚点） |
| :--- | :--- | :--- |
| **1. 类似 Agent 的能力** | 自研 ACP 多模型调度、隔离 Worktree + L0/L1/L2 合入漏斗、Super Agent Harness v2（四轨道分流、C2 只读 `Explorer`、`SprintContract`、`hooks.json`、双层 `TasteProfile`）、`EvolutionService` | ① 缺 WebGL 无头自动试玩（`starter-game-generator.ts` 未注入 `window.__gsGame`）；② 缺预览异常一键纠偏桥；③ 缺 `OMG_WAIT` 单轮长等待与 Skill `<=300` 字符 L0 守卫；④ 知识库仍只截 `180` 字 `excerpt` 且缺 FTS5 日志隔离；⑤ `EvolutionService` 缺隔离对比探测（Probe）；⑥ `merge-queue-service.ts` 缺可校验 `SessionReceipt`；⑦ 缺 `claude`/`codex` 原生 ACP 发现与定时巡检 Daemon |
| **2. Studio 的通用性** | `ProjectEngineTypeSchema` 已定义 `unity / unreal / godot / web / custom`；全局调度总览 v1 已上线；多端发布（macOS/Windows/Android/Web）已跑通 | ① `general-workspace-and-universal-dispatcher-v2.md` 规划的三层域与无项目 `general_workspace` 在 `apps/server/src` **尚未落地**；② 深度构建与预览仅覆盖 `web` 和 `unity`；③ Tauri 桌面端跨源 `<iframe>` 受 macOS WebKit 20–30fps 限速，缺 1:1 真实像素预览 |
| **3. 资产管线搭配** | 21 个五岗位能力包 + 四级资产采购决策树（Tier 0–3）+ `gs-cap` CLI 17 项确定性工具 + `CapabilityRunnerService` | ① 缺按 **游戏品类 × 目标引擎 × 研发阶段** 的标准化管线搭配配方；② 3D/VFX 缺声明式 `Effect Tree`、Blender `ok/pass` 回读与几何水密性 Lint；③ 2D 动画缺 `rembg + sprite-dicing` 去滑步流水线；④ 缺隔离于 `.gamestudio/canvas/` 的资产依赖编排与资产感知撤销 |
| **4. 能力包优化** | 21 包已实现 `capability.manifest.json` + `SKILL.md` + `gs-cap.mjs` + `/slash` CUI + 7 大领域预览器 | ① `SKILL.md` 描述无 Token 预算 Lint，且无 `/save-skill` 一键沉淀；② CLI/工具缺统一同步等待窗口与 `ok/pass` 分离语义；③ 缺 `StudioBench` 黄金评测集与升级前 A/B 回归门禁；④ 部分包（如 `gs-web-rapid-prototype`、`gs-vfx-shader-and-textures`、`gs-asset-3d-blender-and-gltf`、`gs-qa-blind-review-and-playtest`）实操工具深度不足 |
| **5. 插件化与未来扩展性** | `packages/protocol/src/plugins.ts` + `023_studio_plugins.sql` + `StudioPluginService` + `PluginStoreSection.tsx` + `UnityGamePreviewPlugin` / `CustomGamePreviewPlugin` | ① `StudioPluginKind` 中的 `tool` 与 `engine_adapter` **仅有枚举无运行时装载器**；② 21 个能力包硬编码在 `catalog-registry.mjs` 与 `capability-v2-presets.ts`，无法由插件贡献；③ 缺 `gs-plugin.json` 本地/包目录发现与版本契约；④ 缺进程沙箱、`{{secret:name}}` 密钥代理与域名白名单；⑤ `MarkdownPluginRegistry` 仍孤立于 `localStorage` |

### 1.2 核心架构战略：Micro-Kernel + Plugin Ecosystem（精简内核 + 万物可插拔）

响应制作人「**未来很多能力/内容以插件形式存在，当前系统应支持插件扩展**」的硬性方向，GameStudio 确立 **「稳定微内核（Kernel）+ 声明式插件生态（Plugin Layer）」** 的长期演进边界：

```text
┌─────────────────────────────────────────────────────────────────────────────┐
│                   Plugin Ecosystem（未来能力与内容主载体）                     │
│  [引擎适配 & 预览]      [能力包 & 工具链]     [多模态资产网关]   [运行态 & 发行] │
│  • Godot/Unreal/Cocos   • 21+ CapabilityPacks  • Tier 0 (ashfox) • @gs/web-sdk  │
│  • 60fps 子 WebView     • gs-cap 动作扩展      • Tier 2 (Blender)• 渠道导出插件 │
│  • 引擎脚手架模板       • CUI /slash 卡片      • Tier 3 (Secret  • 多CLI ACP发现│
│                         • 知识库解析/Hooks       代理付费云 API) • 本地推理底座 │
├─────────────────────────────────────────────────────────────────────────────┤
│               Plugin Runtime & Security Bus（Phase 2 核心基建）               │
│  gs-plugin.json 清单 · contributes 注册表 · 许可证隔离门禁(GPL/AGPL) ·       │
│  {{secret:name}} Host 密钥代理 · Node --permission 沙箱 · Cost Estimate Gate │
├─────────────────────────────────────────────────────────────────────────────┤
│                 GameStudio Micro-Kernel（不可侵蚀的稳定底座）                 │
│  Superintend 总控(CONSTRAINTS §5) · C2 Explorer · Worktree + L0/L1/L2 漏斗 ·  │
│  三账本/Wiki 准入 · 极简三栏 UI 壳(CONSTRAINTS §1) · 外置盘/Gate 铁律          │
└─────────────────────────────────────────────────────────────────────────────┘
```

### 1.3 四阶段路线总览（Phase 0/1 → Phase 2 → Phase 3）

- **Phase 1（P0 · 近期实机闭环与协议冻结 · 1–2 周）**：打通 `engine=web` 实机自动试玩与错误回填、止血 Skill 上下文膨胀、落盘 `SessionReceipt` 防篡改回执与 `OMG_WAIT` 同步等待，并完成插件化 2.0 协议契约设计冻结。
- **Phase 2（P1 · 通用工作区、插件引擎 2.0 与能力包/管线跃迁 · 3–6 周）**：上线 **「通用工作区 + 通用调度四分流」** 打破强项目绑定；交付 **插件运行时 2.0** 使能力包/引擎适配器/工具真正插件化；落地 Tauri 独立子 WebView（60fps）、3D/VFX/2D 资产管线升级、知识库 H1–H3 切片 + FTS5 日志隔离，以及 `StudioBench` 评测集。
- **Phase 3（P2 · 递归自进化、资产画布与多生态插件市场 · 6–12 周）**：上线 `Propose–Probe–Compose` 隔离对比自进化与定时守护巡检、`.gamestudio/canvas/` 资产依赖画布 + SHA-256 资产感知撤销、Tier 3 付费资产插件集群、多引擎（Godot/Unreal/Cocos）预览与适配插件、`claude`/`codex`/本地推理插件，以及 Web 联机与多渠道发行插件。

---

## 二、五大支柱深度现状评估与演进设计

### 2.1 支柱一：类似 Agent 的能力（Agent-like Capabilities & Harness 进化）

结合 `tkt-d714c977` 调研（`ohmygame`、`google-research/harness2`、`multica`、`orca-sprintkit`、`PageIndex`、`context-mode`）与现有 `Super Agent Harness v2`，Agent 能力演进聚焦 **「感知闭环、上下文经济学、实证进化、自治巡检」** 四条主线：

1. **运行态感知与自我纠偏闭环（消除“盲人写游戏”）**
   - **WebGL 无头自动试玩**：在 `starter-game-generator.ts` 全 6 套模板注入标准只读钩子 `window.__gsGame`（`phase / score / hp / player / entities / step`），在 `gs-cap.mjs` 实现 `playtest-web`（macOS 自动传 `--use-angle=metal` 从 2.6fps 提至 ~63fps，Linux 回退 SwiftShader/EGL；支持 `--step` 键鼠剧本、`--engine chromium|webkit`、`--record` 落盘外置 `artifacts/`）。
   - **预览报错直连输入框**：`ProjectPreviewView.tsx` 注入同源轻量异常桥，单次加载最多收集 5 条 `error`/`unhandledrejection`，在预览底栏呈现紧凑错误胶囊与 **「复制 / 填入修复指令」**（仅预填聊天框，严守人工确认节奏）。
2. **上下文经济学与单轮吞吐优化（消减隐形 Token 税）**
   - **Skill L0 预算守卫**：`local-skill-scanner.ts` 强制检查 `description <= 300` 字符（超限触发 L0 Token 膨胀告警）；`ProjectDispatcherChatView.tsx` `/` 菜单首项提供 **「存为 Skill (`/save-skill`)」**，直连 `EvolutionService`。
   - **Flags-First CLI & `OMG_WAIT` 单轮同步窗口**：`gs-cap` 工具保持 Flags 传参 + `--json` 仅控制输出；异步资产/试玩命令支持可配置同步阻塞等待窗口（默认 45s，按宿主工具超时动态下发），消灭 20k+ Token 轮询税。
   - **文档结构化切片与日志 FTS5 隔离**：`project-knowledge-service.ts` 在严守 `(stat.dev, stat.ino)` 与大小写去重铁律下，从 180 字符 `excerpt` 升级为解析 Markdown `H1–H3` 标题大纲树与行号区间供 `worker_read_context` 按章切片读取；`durable-execution-service.ts` 利用现有 `better-sqlite3` FTS5 索引长构建/测试日志，历史压缩保持只追加前缀缓存。
3. **证据分级与对比试探式自进化（让系统越用越准且可信）**
   - **不可篡改 `SessionReceipt`**：`merge-queue-service.ts` 合入时生成结构化回执（Base/Head SHA、Gate 每条退出码与耗时、阶段验证标记 `static | mock | headless_playtest`），区分“编译过”与“真机玩通过”。
   - **`Propose–Probe–Compose` 自进化**：升级 `evolution-service.ts`，不再仅靠 `vm.Script` 语法校验就等制作人审批，而是对高影响 `EvolutionProposal`（Skill/Hook/Guardrail/Taste）在隔离 Worktree 上重放失败工单快照进行双分支对比 Probe，将实证得分与 `dailyBudgetUsd` 消耗上限一并呈报拍板。
4. **多 CLI 运行时覆盖与自治巡检守护**
   - **定时巡检 Daemon**：基于 `SchedulerService` 拓展低噪定时任务——`REPO_MAP` / Wiki 死链巡检（Doc-Gardening）与夜间 `StudioBench` 回归，仅在发现退化时生成摘要通知。
   - **原生 CLI 发现扩展**：`acp-provider-registry.ts` 补齐 `claude`、`codex` 一级发现与额度画像，并评估本地零边际成本推理引擎（如 `magnitude`）承接 `docs_ops` 与离线摘要任务。

---

### 2.2 支柱二：Studio 的通用性（多引擎 × 无项目通用域 × 跨端运行时）

当前 Studio 的核心制约在于 **“通用调度仍假定必须绑定某项目、游戏预览与工具链偏向 Web/Unity、桌面端 iframe 存在帧率瓶颈”**。通用性升级分为三个正交平面：

1. **业务域通用性：全面落地「通用工作区（General Workspace）」**
   - 依 [`general-workspace-and-universal-dispatcher-v2.md`](../design/general-workspace-and-universal-dispatcher-v2.md) 落地三层域隔离：**工作室调度域**（唯一总指挥台）↔ **通用工作区**（无项目、免 Git、多独立会话沙箱 + `@只读引用` 项目 + 一键 `Promote to Project` / `Handoff to Project`）↔ **具体项目域**。
   - 通用调度升级为 **「四分流」确定性路由**（直派已有项目 / 对话式建项 / 免项目直派通用工作区 / 带双兜底消歧），彻底解决行业调研、通用工具研发、创意孵化、跨项目对比分析等场景无项目可派的死胡同；同时严格遵守 `CONSTRAINTS.md §5` Superintend 边界。
2. **游戏引擎通用性：以 `engine_adapter` + `game_preview` 插件打通多引擎**
   - `web` 与 `unity` 作为内置标杆保留；`godot`、`unreal`、`custom`（含 Cocos / Laya 等）不再硬编码在核心服务端，而是统一通过 **`StudioPluginKind: "engine_adapter" | "game_preview"`** 接入：包含工程探测特征（如 `project.godot` / `*.uproject`）、无头导出命令、Gate 模板与沙箱预览子目录。
   - 同步增强 `ProjectStandardizationService` 与 `StarterGameGenerator`：支持按引擎 × 品类自动生成初始三账本、`.gamestudio/gate.json` 与最小可测骨架。
3. **运行载体通用性：桌面端 60fps 独立子 WebView 与多端一视同仁**
   - **桌面端渲染突破**：借鉴 `ohmygame` `game_view.rs`，在 `apps/desktop/src-tauri/src/lib.rs` 探索以透明定位原生子 `Webview` 承接桌面端游戏预览（加载就绪发信号再显现），破解 macOS WebKit 跨源 iframe 20–30fps 节流，同时在 `ProjectPreviewView.tsx` 对平板/手机预设使用 **1:1 真实 CSS 像素视口**（仅容器窄于目标宽度时收缩）。
   - **交互硬约束守卫**：子 WebView 必须兼容 `ExecutionInspectorDrawer`（`340..680px`）拖拽重排，并在 `account-menu-popover` / `subscription-quota-popover` 弹出时自动让位或隐藏，绝不遮挡三栏核心交互。

---

### 2.3 支柱三：各个游戏所需资产管线的搭配方式（Asset Pipeline Composition Matrix）

#### 1. 统一采购铁律（四级决策树，零浪费且可控）
所有游戏资产生成必须遵循 **Tier 0 → Tier 1 → Tier 2 → Tier 3** 渐进决策树：
- **Tier 0（确定性代码编译 · 零费用）**：程序化几何（`ashfox` / Three.js）、纯 Shader / 声明式 `Effect Tree`、HTML/CSS/SVG/9-Slice UI、Web Audio / DSP 音效。
- **Tier 1（项目复用 & 开源资产 · 零费用）**：项目本地资产复用库 + CC0/CC-BY/MIT 开源资产套件（强制生成 `PROVENANCE.md` 授权记录）。
- **Tier 2（本地开源后处理 & DCC · 零边际 API 费）**：`rembg` 软抠图、`sprite-dicing` 压缩、FFmpeg `-14 LUFS` 音频归一、`gs-art-image-slicing-and-2d-pipeline` 切图、本机 Blender 5.2/5.3 无头脚本、`sculta`（仅作用户本机可选外部 CLI）。
- **Tier 3（付费多模态云 API · 强制估价门禁）**：文生图/图生视频/AI 3D 网格/AI 配音音乐，**执行前必弹 `cost_estimate` 确认卡**并绑定 `dailyBudgetUsd`。

#### 2. 不同游戏品类 × 目标引擎的标准化资产管线搭配配方

| 游戏品类 | 推荐原型/主力引擎 | 核心资产能力包搭配组合 | 工具链与格式流转（端到端） | 关键质检门禁 |
| :--- | :---: | :--- | :--- | :--- |
| **A. 2D 动作 / 肉鸽割草** | Web Canvas/Phaser → Unity 2D | `gs-art-style-prompt-bible` + `gs-art-image-slicing-and-2d-pipeline` + `gs-asset-rigging-animation-audio` + `gs-vfx-shader-and-textures` | Key-Pose 主图审批 → 动作短片/多帧 → `rembg` 抠图 + 脚底对齐 + 去滑步裁帧 → `sprite-dicing` 图集 + `ISpriteEditorDataProvider`；Web Audio / `plinkfx` 音效 | 首尾循环闭合校验、轮廓防闪烁（No Boiling）、帧率/DrawCall 预算 |
| **B. 2D 卡牌 / 剧情叙事** | Web HTML/SVG → Unity UGUI | `gs-art-style-prompt-bible` + `gs-web-game-ui-and-anti-slop` + `gs-art-image-slicing-and-2d-pipeline` + `gs-design-narrative-dialogue` | 风格 DNA 锁定 → 9-Slice 边框探测与切图（或 `ashfox` 9-Slice 编译）→ `.ink`/JSON 对话图静态断链检查 + 本地化 CSV → HTML/CSS/SVG 或 UGUI 预制件 | Anti-AI-Slop 七红线 Lint、安全区适配、对话图 0 死路节点 |
| **C. 2D 休闲消除 / 益智** | Web Canvas / Three.js 2.5D | `gs-web-rapid-prototype` + `gs-art-image-slicing-and-2d-pipeline` + `gs-vfx-shader-and-textures` + `gs-asset-rigging-animation-audio` | 程序化色块/SVG 矢量棋子（Tier 0）+ `generate-texture` 连消光斑/Ramp + Web Audio 升调连击音阶（音高随 Combo 递进） | 色彩色盲友好度、60fps 粒子池零 GC、连击视听反馈延迟 `<50ms` |
| **D. 3D 风格化 / 低多边形（Web 主力）** | Web Three.js（可选交接 Unity） | `gs-asset-3d-blender-and-gltf` + `gs-vfx-shader-and-textures` + `gs-web-rapid-prototype` + `gs-proto-to-unity-handoff` | `ashfox`（`.ashfox` 编译带骨骼与 `MSFT_lod` 的 GLB）/ 可选外部 `sculta` 硬表面件 → `inspect-glb`（`WT=ok / NM=0` 流形与预算体检）→ `Effect Tree` 编译 Three.js 粒子 | `--use-angle=metal` 60fps 试玩、GLB 面数/DrawCall 预算、脚底归零与朝向契约 |
| **E. 3D 写实 / 暗黑奇幻（Unity 主力）** | Unity 6 URP | `gs-unity-editor-bridge` + `gs-asset-3d-blender-and-gltf` + `gs-asset-rigging-animation-audio` + `gs-vfx-unity-authoring` + `gs-vfx-shader-and-textures` | Blender 5.2/5.3 无头减面/LOD/回读重校验（`EL4CTEO/blender-skills` `ok/pass` 协议）→ Unity glTFast + Humanoid 绑定 → Shuriken 24 模块 Prefab + URP HLSL → 暗/亮双底 6 宫格胶片质检 | `check-filmstrip` 防过曝/裁切、GLB 导出回读零丢骨骼、Unity Console 0 Error |
| **F. 关卡重度 / 模拟经营 / 塔防** | Web 原型 ↔ Unity 混合 | `gs-gameplay-level-whitebox` + `gs-design-config-luban` + `gs-design-systems-and-monetization` + `gs-gameplay-mechanics-and-flow` | LDtk/ProBuilder 白盒连通性 BFS 校验 → Luban 强类型配表导 C#/TS DTO → `sim-economy` 90 天水龙头-回收槽仿真 + `sim-flow` 锯齿心流校验 | 路径可达率 100%、无死锁经济曲线、前后端 DTO schema 一致 |

#### 3. 资产依赖编排与资产感知撤销（Phase 3 闭环）
- **`.gamestudio/canvas/` 轻量资产依赖画布**：将“参考图 → Style DNA → 主图/模型 → 切图/减面 → 引擎导入”表达为可追溯节点图，支持修改上游风格或种子后一键 **「从此节点重跑（Run from here）」**，画布入口收口于项目左侧树或右侧抽屉，绝不拆散主对话三栏布局。
- **`.gamestudio/checkpoints/` SHA-256 资产感知撤销**：对非 Git 托管的大体积二进制图片/GLB/音频及画布节点状态按 `SHA-256` 内容寻址快照，实现代码 + 资产同步回滚。

---

### 2.4 支柱四：各个能力包如何优化（Capability Pack v2 全矩阵优化方案）

#### A. 全量能力包通用基础设施优化（横向穿透所有包）
1. **L0 描述精简与自动审计**：全量 21+ 能力包 `SKILL.md` / `capability.manifest.json` 的 `description` 严格压缩至 `<=300` 字符（单包常驻消耗从 ~300 tokens 降至 ~50 tokens），由 `local-skill-scanner.ts` 自动检查并告警。
2. **Flags-First + `--json` 静默输出协议**：`gs-cap` 所有动作统一采用标志位参数（禁止强制大 JSON `--input`，节省 4–11× Token），默认输出 1–3 行人类/Agent 摘要，传 `--json` 才返回完整结构化载荷。
3. **`ok / pass` 双态分离与 `OMG_WAIT` 窗口**：命令执行成功（`ok: true`）与质量验收通过（`pass: true`）严格解耦；长耗时工具（Blender/Playwright/Unity 构建）支持 `--wait <sec>` 单轮同步等待窗口。
4. **`StudioBench` 回归门禁**：任何能力包提示词或脚本改动，必须跑通对应品类的 `StudioBench` 样本集（Stage 1 白模 → Stage 2 资产 → Stage 3 集成）对比不降级方可合入。
5. **插件化打包规范**：将内置 21 包逐步重构为标准 `gs-plugin` 贡献清单（由 `PluginRuntime` 统一加载，而非死写于 `catalog-registry.mjs`）。

#### B. 逐角色 × 逐能力包精细化优化矩阵（覆盖全部 21 包 + 补充专项包）

| 岗位 (`ownerRole`) | 能力包 Slug | 当前已具备 | 核心短板与痛点 | 具体优化措施（目标状态） | 优先级 |
| :--- | :--- | :--- | :--- | :--- | :---: |
| **程序 (`engineer`)** | `gs-eng-game-superpowers` | `check-arch` Pure Core 扫描 | 仅做文件级正则，缺增量影响图谱与符号依赖提示 | 接入轻量 AST 符号影响扫描（借鉴 `codegraph`/`graphify`），区分硬耦合错误与纯注释匹配 | **P1** |
| | `gs-eng-test-and-verification` | 5 级金字塔 + `generate-receipt` | 缺与 `merge-queue-service.ts` 合入回执打通，缺变异测试模板 | 打通 `SessionReceipt` 三态验证分级（`static \| mock \| headless_playtest`），补 Web/C# 边界测试模板 | **P0** |
| | `gs-unity-editor-bridge` | `doctor` 探测 Unity CLI | 缺真机/Editor Console 游标增量拉取与 PlayMode 输入脚本 | 补全 `console-tail` 游标防漏错指令、无头 PlayMode 冒烟脚本与 `OMG_WAIT` 同步等待 | **P1** |
| | `gs-unity-gameplay-arch` | `scaffold-asmdef` | 仅生基础 Asmdef，缺 GAS/对象池/零 GC 静态扫描规则 | 增加 C# Hot-Path GC 分配静态检查（`Update`/`FixedUpdate` 林查）与接口测试脚手架 | **P2** |
| | `gs-web-rapid-prototype` | `scaffold-proto` | `starter-game-generator.ts` 未注入 `window.__gsGame`；缺 `playtest-web` | 全模板强制注入 `window.__gsGame` + 错误捕获桥，绑定 Metal 无头试玩与 `--step` 断言 | **P0** |
| | `gs-proto-to-unity-handoff` | `export-bundle` | 缺与 `Effect Tree` / `ashfox` 资产元数据联动校验 | 增加 3C 参数校验边界检查、GLB 朝向/尺度自动核验与 `HANDOFF_CONTRACT` diff 审计 | **P1** |
| **美术与特效 (`art_vfx`)** | `gs-art-style-prompt-bible` | `compile-prompt` + 7 画风 | 与游戏预览调色/后处理脱节，缺视觉一致性参考靶标校验 | 输出可直接挂载到 Web Three.js/Canvas 与 Unity URP 的结构化色板 JSON（`palette.json`） | **P1** |
| | `gs-art-image-slicing-and-2d-pipeline` | 纯 Node `slice` / `pack-atlas` | 缺软抠图（`rembg`）、多帧脚底防滑步校正与无损压缩 | 串联可选 Tier 2 `rembg` 抠图 + 脚底质心对齐 + 播放步频防滑步脚本 + `sprite-dicing` 探测 | **P1** |
| | `gs-vfx-unity-authoring` | `build-shuriken` / `check-filmstrip` | 与 Web 原型特效完全割裂；依赖本机 Unity 才能出 6 宫格 | 引入共享前置 **VFX Recipe IR**，支持先在 Web 端快速预览语义包络，再编译 Unity Shuriken | **P1** |
| | `gs-vfx-shader-and-textures` | 程序化噪声/Ramp + HLSL | 缺 Three.js / Canvas 运行时粒子声明式编译（`GameFactory-3A`） | 新增 **Web Effect Tree JSON → Three.js/Canvas 运行时编译器**，零手写易错粒子 API | **P1** |
| | `gs-asset-3d-blender-and-gltf` | `inspect-glb` 基础头扫描 | 缺流形/水密/挂点/贴图规范检查；Blender 脚本无导出回读 | 吸收 MIT `blender-skills` 的 `ok/pass` 与 GLB 回读验证；洁净室补全 `WT=ok/NM=0` 检查；增加 `ashfox` / `sculta`(仅外部CLI) 探测 | **P1** |
| | `gs-asset-rigging-animation-audio` | `check-audio`（FFmpeg） | 缺骨骼命名契约校验与零依赖 Web Audio 程序化合成模板 | 增补 3D 人形骨骼规范体检脚本 + Web Audio 程序化 SFX 合成器模块（零外链立即可听） | **P1** |
| **策划 (`designer`)** | `gs-design-full-gdd-and-spec` | `validate-gdd` | 仅校验 Frontmatter，未与 `REPO_MAP` / 代码实现双向对齐 | 增加 `[locked]` 条目追踪索引校验，支持与 `project-knowledge-service` H1–H3 切片联动 | **P1** |
| | `gs-design-systems-and-monetization` | `sim-economy` / `sim-gacha` / `sim-battlepass` | 仿真输出仅 JSON，缺平衡红线阈值告警与策划对照模板 | 为三大仿真器增加行业基准异常阈值告警（如通胀率/硬保底方差/战令完赛率红线） | **P1** |
| | `gs-design-config-luban` | `validate-config` | 缺增量外键 diff 与运行时热更配置示例 | 增加跨表外键环检测、枚举一致性审计与 Web TS/Unity C# 双端 Loader 模板 | **P2** |
| | `gs-design-narrative-dialogue` | `validate-narrative` | 缺本地化字符长度溢出检测与多语言占位符校验 | 增加 `{var}` 变量占位符一致性校验、UI 文本长度预警与 `.ink`/`.yarn` 完整覆盖 | **P2** |
| **产品调研 (`researcher`)** | `gs-research-market-and-competitor` | `audit-ledger` | 仅查标签格式，未校验引用 URL/文件路径真实存在性 | 增强证据路径可达性检查（本地文件/外置截图存在性验证）+ 四轴去换皮矩阵强制检查 | **P1** |
| | `gs-research-direction-evaluation` | `build-decision-room` | 产出静态 HTML，决策结果未自动回流项目 Wiki/账本 | 增加 HTML 决策导出 JSON 片段能力，支持一键回写 `docs/design/` 决策摘要 | **P2** |
| **玩法设计 (`gameplay`)** | `gs-gameplay-mechanics-and-flow` | `sim-flow` | 仅抽象波次仿真，缺与真实原型 `feel-config.json` 数值联动 | 打通 `feel-config.json` 读取与 9 大品类 3C 参数范围校验（CoyoteTime/Hitstop/Buffer） | **P1** |
| | `gs-gameplay-level-whitebox` | `validate-level` | 仅支持简化 JSON 网格，缺 LDtk/Tiled 标准解析与死区热力 | 支持 LDtk / Tiled JSON 原生解析 + 关键节奏点（Pace Anchor）密度检查 | **P2** |
| **盲审 QA (`qa`)** | `gs-qa-blind-review-and-playtest` | `generate-receipt` | 缺少跨引擎统一的自动化实机动作试玩引擎 | 内置 `playtest-web`（Metal WebGL + `--step` + `--record`）及 `StudioBench` 冻结 Rubric 盲审 | **P0** |
| **专项补充包（`.agents/skills/`）** | `gs-web-game-ui-and-anti-slop`、`gs-web-asset-pipeline-starter`、`gs-game-qa-blind-review-and-gate`、`gs-product-research-and-ref-contract`、`gs-game-brief-and-gdd`、`gs-gameplay-systems-and-balance` | 含部分静态检查（`check-anti-slop.mjs`、`check-asset-manifest.mjs`） | 与 21 包体系存在部分重叠，部分缺少 `capability.manifest.json` 统一编目 | ① 消除与 21 包的职责重叠（明确轻量入门 vs 商业完整定位）；② 全部补齐 `capability.manifest.json` 与 `<=300` 字符 L0 描述 | **P1** |

---

### 2.5 支柱五：插件化架构评估与未来扩展性（核心硬性方向）

#### A. 现行插件架构深度评估（基于源码实证）
核查 [`packages/protocol/src/plugins.ts`](../../packages/protocol/src/plugins.ts)、[`apps/server/src/db/migrations/023_studio_plugins.sql`](../../apps/server/src/db/migrations/023_studio_plugins.sql)、[`apps/server/src/services/studio-plugin-service.ts`](../../apps/server/src/services/studio-plugin-service.ts)、[`apps/server/src/http/routes/plugins.routes.ts`](../../apps/server/src/http/routes/plugins.routes.ts)、[`apps/web/src/components/PluginStoreSection.tsx`](../../apps/web/src/components/PluginStoreSection.tsx) 与 [`apps/web/src/lib/plugins/`](../../apps/web/src/lib/plugins/)：

1. **已具备的良好基因**：
   - **前后端统一契约与商店闭环**：`StudioPluginManifestSchema` 已定义 `id / kind / source / engineTypes / capabilities / settingsSchema`，SQLite `studio_plugins` + `project_plugin_configs` 实现全局安装/启停与项目级配置覆写，Settings Center「扩展与系统」已承接 `PluginStoreSection.tsx`（完全合规 `CONSTRAINTS.md §1`）。
   - **安全的游戏预览沙箱网关**：`plugins.routes.ts` 已为内置（`gs.unity-game-preview`、`gs.web-game-preview`）与零代码注册的 `CustomGamePreviewPlugin` 提供剥离 `Cookie`、前缀隔离 CSP、压缩 MIME 映射与启停 `403 PLUGIN_DISABLED` 门禁。
2. **阻碍“未来能力与内容全部插件化”的 6 大结构性断层**：
   - **断层 1（空心枚举）**：`StudioPluginKindSchema` 声明了 `tool` 与 `engine_adapter`，但服务端**没有任何运行时加载器、调度器或注册回调消费这两类插件**。
   - **断层 2（能力包硬编码）**：21 个能力包写死在 `catalog-registry.mjs` 与 `capability-v2-presets.ts`，安装/禁用插件无法动态增删 `gs-cap` 命令、CUI `/slash` 指令、Skill 注入或 Inspector 预览器。
   - **断层 3（无包目录与物理加载机制）**：`source: "local"` 尚无文件系统扫描器（如 `<STUDIO_DATA_DIR>/plugins/<pluginId>/gs-plugin.json` 或项目 `.gamestudio/plugins/`），无依赖解析、无 `studioApiVersion` 兼容性校验、无 SHA-256 完整性核验。
   - **断层 4（无进程沙箱与密钥代理）**：外部工具/付费 AI 生图生模插件若运行本地进程或访问外部 API，当前没有 `{{secret:name}}` Host 级密钥代注入、没有出站 `hosts` 白名单、也没有子进程隔离（Node `--permission`）与脱敏日志环缓冲。
   - **断层 5（前端渲染插件割裂）**：`apps/web/src/lib/markdown-plugins/registry.ts` 仍通过 `localStorage` 独立开关，未与 `studio_plugins` 表（`kind: "markdown_renderer"`）统一。
   - **断层 6（缺贡献点与许可证门禁）**：`StudioPluginManifest` 缺少声明式 `contributes`（能力包、MCP 工具、ACP 提供方、工程模板、知识库解析器、Hook 规则、UI 受控插槽），且缺少插件准入时的开源协议守卫（防止 GPL/AGPL 代码被误作为内置源码插件引入）。

#### B. 目标插件平台 v2.0 架构设计（为未来留足扩展空间）

1. **标准插件包目录与清单契约（`gs-plugin.json`）**：
   - 统一插件物理载体：`<STUDIO_DATA_DIR>/plugins/<id>/`（工作室级）与 `<project>/.gamestudio/plugins/<id>/`（项目级），支持本地目录加载、`.gsplugin`（zip/tar）离线导入与 Git 仓库安装。
   - `StudioPluginManifestSchema` v2 扩展以下声明式字段（向后兼容 v1）：
     - `studioApiVersion`: SemVer 范围校验；
     - `license` & `executionMode`: `in_process_frontend | external_cli | sandboxed_node | http_proxy`（**强制协议拦截**：`GPL-*`/`AGPL-*` 仅允许 `external_cli` 探测用户本机二进制，禁止内置/打包代码）；
     - `permissions`: `{ fs?: "none" | "project_read" | "project_artifacts_write", netHosts?: string[], secrets?: string[], childProcess?: boolean }`；
     - `contributes`:
       - `capabilityPacks`: 动态注册至 `SkillService` + `gs-cap` + CUI `/slash`；
       - `engineAdapters`: 项目识别特征、构建/导出 CLI、默认 `gate.json`、预览子目录；
       - `gamePreviews`: 自定义预览标签与 Sandbox 路由处理器；
       - `markdownRenderers`: 统一并轨 `MarkdownPluginRegistry`；
       - `mcpTools`（经受控代理挂载，严守 `CONSTRAINTS.md §5` 不污染总控角色边界）；
       - `acpProviders`: 外接 CLI Agent 发现描述（`AcpProviderDescriptor`）；
       - `starterTemplates` / `workflowTemplates`: 新建游戏品类模板与多岗位 DAG；
       - `uiSlots`: **严格白名单插槽**（仅限右侧停靠栏特定 Domain Tab、Preview 底栏工具、Settings 插件卡片、左树项目扩展节点），物理禁止注入全局顶栏、破坏 `252px` 左树或遮挡主对话流。
2. **Host 绑定密钥代理与安全沙箱（借鉴 `ohmygame`）**：
   - 插件在配置中只写引用占位符 `{{secret:MESHY_API_KEY}}`，明文密钥加密存于服务端受保护存储；插件发起允许的 `netHosts` 出站请求或执行受限子进程时，由控制面 Host 代理完成代注入与响应日志脱敏（Ring Buffer 过滤密钥值），子进程永远拿不到明文 API Key。
3. **未来 5 大核心扩展生态（全部以插件形式生长）**：
   - **生态 1 · 多引擎适配器插件**：`gs.engine-godot`、`gs.engine-unreal`、`gs.engine-cocos`、`gs.engine-love2d`。
   - **生态 2 · 资产管线供应商插件**：Tier 0（`gs.asset-ashfox`、`gs.vfx-effect-tree`）、Tier 2（`gs.asset-blender-dcc`、`gs.asset-sprite-forge`、`gs.probe-sculta-cli`）、Tier 3（`gs.provider-scenario`、`gs.provider-meshy`、`gs.provider-elevenlabs` + 强制估价门禁）。
   - **生态 3 · Agent 运行时与本地推理插件**：`gs.acp-claude-code`、`gs.acp-codex`、`gs.runtime-magnitude-local`、`gs.daemon-doc-gardener`。
   - **生态 4 · 游戏运行态与联机 SDK 插件**：`gs.sdk-web-multiplayer`（本地测试房 + `--players 2` 双端试玩）、`gs.sdk-local-save`。
   - **生态 5 · 商业化与发行渠道插件**：`gs.publish-itch-crazygames`、`gs.publish-wechat-douyin-minigame`、`gs.publish-playable-ads`。

---

## 三、多阶段多任务实施规划（含依赖、优先级与验收方向）

> **任务编码约定**：`T<阶段>-<序号>`；成本档位：**S**（1–3 人日）、**M**（1–2 人周）、**L**（2–4 人周）。所有实施工单必须严守 [`CONSTRAINTS.md`](../_ledger/CONSTRAINTS.md)（三栏 UI 几何、外置盘路径、TDD 先红后绿、门禁全绿、Superintend 边界）。

### 3.1 跨阶段任务依赖拓扑图

```mermaid
flowchart LR
    subgraph P1["Phase 1 · P0 实机闭环与插件契约冻结 (1-2周)"]
        T1_1["T1-1 Web模板注入 __gsGame\n+ Metal 无头试玩 CLI"]
        T1_2["T1-2 预览错误捕获桥\n+ 一键填入修复"]
        T1_3["T1-3 L0 300字预算守卫\n+ /save-skill 入口"]
        T1_4["T1-4 SessionReceipt 回执\n+ OMG_WAIT 同步等待"]
        T1_5["T1-5 插件平台 v2 契约\n& 安全模型 Spec 冻结"]
    end

    subgraph P2["Phase 2 · P1 通用域、插件运行时与能力包跃迁 (3-6周)"]
        T2_1["T2-1 通用工作区 +\n通用调度四分流落地"]
        T2_2["T2-2 插件运行时 2.0\n(加载器/沙箱/Secret代理/并轨)"]
        T2_3["T2-3 21+能力包插件化解耦\n与核心包工具升级"]
        T2_4["T2-4 Tauri 60fps 子WebView\nPoC与1:1视口"]
        T2_5["T2-5 3D/VFX/2D 资产管线升级\n(EffectTree/Blender/ashfox/rembg)"]
        T2_6["T2-6 知识库 H1-H3 切片\n+ FTS5 日志隔离"]
        T2_7["T2-7 StudioBench 三阶段\n黄金评测基准"]
    end

    subgraph P3["Phase 3 · P2 递归进化、资产画布与多生态扩展 (6-12周)"]
        T3_1["T3-1 Propose-Probe-Compose\n隔离对比自进化"]
        T3_2["T3-2 定时守护巡检 Daemon\n(Doc-Gardening + 夜间Bench)"]
        T3_3["T3-3 .gamestudio/canvas\n资产画布 + SHA-256 撤销"]
        T3_4["T3-4 多引擎(Godot/Unreal/Cocos)\n与Tier3付费资产插件包"]
        T3_5["T3-5 多CLI/本地推理插件\n+ Web联机与发行插件"]
    end

    T1_1 --> T2_7
    T1_1 --> T2_4
    T1_4 --> T2_3
    T1_4 --> T2_7
    T1_5 --> T2_2
    T2_2 --> T2_3
    T2_3 --> T2_5
    T2_2 --> T3_4
    T2_2 --> T3_5
    T2_5 --> T3_3
    T2_6 --> T3_1
    T2_7 --> T3_1
    T2_7 --> T3_2
    T1_3 --> T3_1
```

---

### 3.2 Phase 1（P0）：近期高 ROI 实机闭环、防膨胀止血与插件契约冻结（1–2 周）

**阶段目标**：不改重型架构，在 1–2 周内彻底打通 `engine=web`「生成 → 预览抓错 → 无头 Metal 实机试玩 → 防篡改回执」闭环，止住 Skill/轮询 Token 膨胀，并冻结插件平台 v2 契约。

| 任务 ID | 任务名称 | 优先级 | 前置依赖 | 涉及模块 / 路径 | 核心任务范围（仅规划边界） | 预期成本 | 验收方向（DoD） |
| :--- | :--- | :---: | :---: | :--- | :--- | :---: | :--- |
| **T1-1** | **Web 起步模板 `window.__gsGame` 实装与 `playtest-web` Metal 无头试玩器** | **P0** | 无 | `apps/server/src/services/starter-game-generator.ts`、`scripts/capabilities/gs-cap.mjs`、`scripts/capabilities/tools/catalog-registry.mjs` | 为 6 大 Web 起步模板统一注入只读 `window.__gsGame.getState()`；在 `gs-qa-blind-review-and-playtest` / `gs-web-rapid-prototype` 新增 `playtest-web`（macOS 默认 `--use-angle=metal`，Linux 回退 SwiftShader；支持 `--step` 动作序列、`--engine chromium\|webkit`、`--record` 落盘 `artifacts/`） | **M**（3–4 人日） | 6 类新建起步游戏均暴露 `window.__gsGame`；单条 CLI 完成点击开始→按键→状态断言→截图/录屏，`console.error == 0`；单测 + E2E 全绿 |
| **T1-2** | **游戏预览运行时错误捕获桥 + 一键「填入修复指令」** | **P0** | 无 | `apps/web/src/components/ProjectPreviewView.tsx`、`apps/web/src/components/GameCreatorStudioView.tsx` | 向同源预览 `<iframe>` 注入轻量 `error` / `unhandledrejection` `postMessage` 桥（单次加载最多 5 条）；在预览底栏展示紧凑错误胶囊与 **Copy / 填入修复框**（不自动发送） | **S**（1–2 人日） | 人为触发 JS/WebGL 异常后，底栏 1 秒内捕获栈信息并可一键回填纠偏；Playwright `1360x860` 宿主控制台 `0` errors |
| **T1-3** | **Skill L0 300 字符预算守卫 + 对话输入区 `/save-skill` 沉淀入口** | **P0** | 无 | `apps/server/src/services/local-skill-scanner.ts`、`apps/web/src/components/ProjectDispatcherChatView.tsx`、`apps/server/src/services/evolution-service.ts` | `local-skill-scanner.ts` 校验 `description > 300` 字符输出 L0 Token 膨胀警告；优化内置高超标 Skill 摘要；对话输入框 `/` 首屏入口增加「存为 Skill」直连 `EvolutionService` 生成提案 | **S**（2–3 人日） | 超长 Skill 描述被扫描器准确标记告警；21 个核心包 `description <= 300` 字符；成功对话可一键生成结构化 Skill 提案 |
| **T1-4** | **`SessionReceipt` 阶段证据回执 + `gs-cap` 单轮同步等待窗口 (`OMG_WAIT`)** | **P0** | 无 | `apps/server/src/scheduling/merge-queue-service.ts`、`apps/server/src/services/capability-runner-service.ts`、`scripts/capabilities/gs-cap.mjs`、`apps/web/src/components/ExecutionInspectorDrawer.tsx` | 合入队列生成可校验 `SessionReceipt` JSON（Base/Head SHA、Gate 退出码与耗时、验证分级 `static \| mock \| headless_playtest`）并在右侧停靠栏展示；`gs-cap` 与异步工具支持可配置 `--wait` 同步等待窗口，消除多轮轮询税 | **M**（3–4 人日） | 合入后报告含真实 `SessionReceipt` 与分级证据标记；阻塞等待在设定窗口内单轮返回结果，无冗余轮询；TDD 单测全绿 |
| **T1-5** | **插件平台 v2 契约、贡献点清单与安全沙箱规范冻结（Architecture Spec）** | **P0** | 无 | `docs/tech/`（更新或增补架构规范）、`packages/protocol/src/plugins.ts`（设计评审） | 完成 `gs-plugin.json` 目录规范、`contributes` 7 大扩展点、`MarkdownPluginRegistry` 与 SQLite 并轨方案、`{{secret:name}}` Host 代注入协议及 GPL/AGPL `external_cli` 隔离门禁设计评审与契约冻结 | **S**（2 人日） | 产出获技术评审与安全核验的 v2 契约规范文档（含完整 Zod Schema 草案与迁移路径），零代码冲突 |

**Phase 1 全局验收方向**：
- 全仓构建、类型检查与测试基线（外置 `TMPDIR`）100% 通过；
- Web 样板游戏在 macOS 下可通过单条 `gs-cap` 命令完成 Metal 加速真机交互试玩并输出 `SessionReceipt`；
- 右侧停靠栏与三栏几何 0 回归（`1360x860` Playwright 实机断言）。

---

### 3.3 Phase 2（P1）：通用工作区破局、插件运行时 2.0 与资产/能力包跃迁（3–6 周）

**阶段目标**：落地「通用工作区 + 通用调度四分流」实现 Studio 非项目场景通用化；交付 **插件运行时 2.0** 彻底解锁工具与引擎适配插件化；完成 3D/VFX/2D 资产管线工具升级、桌面端 60fps 子 WebView 突破、知识库结构化切片，以及 `StudioBench` 评测体系。

| 任务 ID | 任务名称 | 优先级 | 前置依赖 | 涉及模块 / 路径 | 核心任务范围（仅规划边界） | 预期成本 | 验收方向（DoD） |
| :--- | :--- | :---: | :---: | :--- | :--- | :---: | :--- |
| **T2-1** | **「通用工作区（General Workspace）」与通用调度四分流落地** | **P1** | 无 | `packages/protocol/src/studio-global-dispatch.ts`、新增数据库迁移、`apps/server/src/scheduling/`、`apps/web/src/components/` | 严格按 [`general-workspace-and-universal-dispatcher-v2.md`](../design/general-workspace-and-universal-dispatcher-v2.md) 落地 `general_workspace_sessions` 多会话沙箱、四分流意图路由、`@只读引用` 已有项目、对话式建项及「升格为正式项目 / 转交项目」闭环 | **L**（2–3 周） | 无项目调研/工具/孵化指令在通用调度零报错直接派单；`Promote to Project` 完整迁移文件与三账本；严守 `CONSTRAINTS.md §1, §5` |
| **T2-2** | **插件运行时 2.0（本地包扫描 + `tool`/`engine_adapter` 装载 + `{{secret:name}}` 沙箱 + Markdown 并轨）** | **P1** | `T1-5` | `packages/protocol/src/plugins.ts`、`apps/server/src/services/studio-plugin-service.ts`、`apps/server/src/http/routes/plugins.routes.ts`、`apps/web/src/lib/markdown-plugins/`、`apps/web/src/components/PluginStoreSection.tsx` | ① 实现 `<STUDIO_DATA_DIR>/plugins/` 与 `.gamestudio/plugins/` 扫描及热启停注册；② 实现 `tool` 与 `engine_adapter` 运行时容器与 `contributes` 注册总线；③ 实现 `{{secret:name}}` Host 密钥代注入、域名白名单、Node `--permission` 沙箱与许可证隔离门禁；④ 将 `MarkdownPluginRegistry` 状态持久化并轨至 `studio_plugins` | **L**（2–3 周） | 安装一个含 `tool` + `engine_adapter` 的测试插件后即可在 Store 启停并在服务/CLI 中生效；子进程无法读取明文 Secret；GPL 源码插件被拒绝为内置加载 |
| **T2-3** | **Capability Pack v2 插件化解耦与全矩阵基础调优** | **P1** | `T1-4`、`T2-2` | `scripts/capabilities/tools/catalog-registry.mjs`、`apps/server/src/services/capability-v2-presets.ts`、`apps/server/src/services/capability-runner-service.ts`、`.agents/skills/` | ① 将内置 21 包迁移为通过插件贡献总线注册（保留核心内建捆绑包默认安装）；② 统一 `ok / pass` 双态输出语义与 Flags-First CLI 校验；③ 消除 `.agents/skills/` 专项包与 21 包的重复冲突，补齐统一 `capability.manifest.json` | **M**（1–1.5 周） | 禁用某能力插件后对应 `/slash` 指令与 `gs-cap` 动作受控不可用；21 包全量回归测试与 `doctor` 体检全绿 |
| **T2-4** | **Tauri 桌面端 60fps 独立子 `Webview` 预览 + 1:1 真实 CSS 像素视口** | **P1** | `T1-1` | `apps/desktop/src-tauri/src/lib.rs`、`apps/web/src/components/ProjectPreviewView.tsx` | 先完成 Tauri 2.4 macOS 子 `Webview` 与 `ExecutionInspectorDrawer` 拖拽重排/Popover 遮挡让位 PoC；稳定后落地透明定位子 WebView（监听加载完成信号显现）；手机/平板切换改用 1:1 真实 CSS 像素 | **M**（1–1.5 周） | Three.js 样板在 `GameStudio.app` 稳跑 ≥55fps；拖动右侧停靠栏与呼出左下角 Popover 无遮挡残留；Web 端降级零回归 |
| **T2-5** | **资产管线升级：Web `Effect Tree` + Blender `ok/pass` + `ashfox`/`sculta` 外部探测 + 2D 去滑步** | **P1** | `T2-3` | `.agents/skills/gs-vfx-*`、`gs-asset-3d-*`、`gs-art-image-slicing-*`、`gs-asset-rigging-*`、`scripts/capabilities/tools/` | ① `gs-vfx-shader-and-textures` 新增 Web Three.js/Canvas 声明式 **Effect Tree JSON** 编译配方；② 3D 包吸收 MIT `blender-skills` `ok/pass` 校验与 GLB 导出回读重验，洁净室强化 `inspect-glb`（`WT=ok/NM=0`）；③ `doctor` 探测用户外置 `ashfox`(MIT) 与 `sculta`(GPL 仅外部 CLI)；④ 2D 管线补齐 `rembg` + 防滑步对齐 + `sprite-dicing` 探测 | **M–L**（2 周） | Effect Tree JSON 可确定性编译 Web 粒子预览；Blender 导出的 GLB 经回读校验 0 丢骨骼；仓库零 GPL 源码入仓 |
| **T2-6** | **知识库 H1–H3 标题树切片 + SQLite FTS5 日志隔离 + 前缀缓存压缩** | **P1** | 无 | `apps/server/src/services/project-knowledge-service.ts`、`apps/server/src/services/durable-execution-service.ts`、`packages/studio-mcp/` | 升级 `project-knowledge-service.ts` 解析 H1–H3 大纲树与行区间，支持 `worker_read_context` 按章切片按需加载（严守 `(stat.dev, stat.ino)` + 大小写去重）；`durable-execution-service.ts` 接入 `better-sqlite3` FTS5 隔离检索冗长日志，历史压缩保留前缀缓存 | **M**（1.5 周） | 长文档切片准确返回对应行段；APFS 双重去重单测 100% 通过；长日志注入主上下文体积显著下降 |
| **T2-7** | **`StudioBench`（三阶段游戏研发黄金评测集）建设** | **P1** | `T1-1`、`T1-4` | 新增评测基准目录/脚本（外置报告落盘 `artifacts/`） | 借鉴 `GameFactory-3A-GameBench`，沉淀 10–15 个跨品类黄金评测任务，覆盖 **Stage 1 白模 → Stage 2 独立资产 → Stage 3 集成精修**，绑定冻结 Rubric + Metal 自动试玩录屏评分 | **M**（1–1.5 周） | 单条命令无头跑完 `StudioBench` 子集并产出结构化 JSON/MD 对比基准报告 |

**Phase 2 全局验收方向**：
- 工作室在 0 项目或非特定项目调研场景下通过「通用工作区」完成端到端任务派发并一键升格为正式项目；
- 插件平台实现「外部安装一个完整能力+引擎适配插件 → Store 启停 → CLI/CUI/Preview 全链路立即可用」且密钥与沙箱边界受自动化安全测试保护；
- 3D/VFX/2D 资产搭配组合（见 2.3 节矩阵）全部有可执行工具链与 `StudioBench` 基线分值。

---

### 3.4 Phase 3（P2）：递归自进化、资产依赖画布与全生态插件扩张（6–12 周）

**阶段目标**：让 GameStudio 具备“实证驱动的自我进化与后台巡检能力”，补齐资产级可视化流水线与撤销能力，并通过插件生态将能力边界拓展至 Godot/Unreal/Cocos、多云端付费资产、本地推理与游戏联机/发行。

| 任务 ID | 任务名称 | 优先级 | 前置依赖 | 涉及模块 / 路径 | 核心任务范围（仅规划边界） | 预期成本 | 验收方向（DoD） |
| :--- | :--- | :---: | :---: | :--- | :--- | :---: | :--- |
| **T3-1** | **对比试探式自进化（`Propose–Probe–Compose`）** | **P2** | `T1-3`、`T2-6`、`T2-7` | `apps/server/src/services/evolution-service.ts`、`apps/server/src/scheduling/worktree-manager.ts`、UI 进化提案卡 | 借鉴 `google-research/harness2`：针对失败/返工工单产生的高影响提案（Skill/Hook/Guardrail/Taste），在隔离 Worktree 跑「基线 vs 候选改动」双分支 Probe，将 `StudioBench`/单测对比分差与 Token 成本呈报提案卡供制作人审批 | **M–L**（2–3 周） | 提案卡片附带真实对比 Probe 得分与费用上限保护（严控 `dailyBudgetUsd`），无依据提案不强制干扰制作人 |
| **T3-2** | **定时守护巡检 Daemon（Doc-Gardening + 夜间 `StudioBench`）** | **P2** | `T2-7` | `apps/server/src/services/scheduler-service.ts`、插件扩展调度任务 | 借鉴 `multica`：基于 `SchedulerService` 挂载低优先级周期巡检任务——检测 `REPO_MAP.md` 与实际文件漂移、Wiki 死链、Gate 退化与夜间 `StudioBench` 冒烟；仅当发现异常时静默汇总待办 | **M**（1.5–2 周） | 定时任务在空闲时段安静运行，零打断正常会话，发现文档漂移或回归退化可准确产生告警摘要 |
| **T3-3** | **`.gamestudio/canvas/` 资产依赖画布 + SHA-256 资产感知撤销** | **P2** | `T2-5` | `apps/server/src/services/gamestudio-paths.ts`、前端画布容器（收口项目左树/右侧停靠栏） | 借鉴 `ohmygame` Canvas & Checkpoints：在 `.gamestudio/canvas/` 存储节点依赖图与 JSON Schema 表单，支持 **「从此节点重跑（Run from here）」** 级联重生成；在 `.gamestudio/checkpoints/` 实现二进制资产 SHA-256 快照撤销 | **L**（3 周） | 画布与主对话流互不遮挡（严守 `CONSTRAINTS.md §1`）；修改上游 Style DNA 可级联刷新下游切图/VFX；`/undo` 可还原误删二进制资产 |
| **T3-4** | **多引擎插件包（Godot / Unreal / Cocos）与 Tier 3 付费资产网关插件** | **P2** | `T2-2` | 官方扩展插件包仓库/目录（独立插件形态） | 基于插件运行时 2.0 交付：① `gs.engine-godot` / `gs.engine-unreal` / `gs.engine-cocos` 工程探测与导出预览插件；② Tier 3 云端生图/3D/天空盒/语音插件（对接 Scenario/Meshy/ElevenLabs），强制走 `{{secret:name}}` + 消费前 `cost_estimate` 审批门禁 | **L**（3–4 周） | 新增引擎项目接入即识别并渲染导出预览；Tier 3 插件未获估价审批拒绝发起扣费请求 |
| **T3-5** | **ACP 运行时/本地推理扩展插件 + Web 联机 SDK 与多平台发行插件** | **P2** | `T2-2` | `apps/server/src/scheduling/acp-provider-registry.ts`、独立插件包 | ① `claude` / `codex` 一级 ACP 发现与配额画像，评估接入 `magnitude` Apple Silicon 本地推理作为低成本 T1 选项；② 提供可选 `@gamestudio/web-game-sdk` 插件（本地存档、本地联机房 + Playwright `--players 2` 双端试玩）与小游戏/itch.io 发行检查清单插件 | **M–L**（2–3 周） | 多 CLI 发现覆盖扩大；双人 Web 样板可通过 `--players 2` 自动验证状态同步；核心底座体积保持零膨胀 |

**Phase 3 全局验收方向**：
- 自进化提案审批采纳率较基线显著提升，且每条提案均有可复现 Probe 对比数据支撑；
- 资产流水线支持从概念、画风到下游多模态产物的可逆级联追踪；
- 新增引擎与商业 API 全部在插件边界外交付，GameStudio 主仓内核复杂度与启动开销保持稳定。

---

## 四、实施前前置核验清单（`[待验证]` 风险与硬红线守卫）

在拆解上述规划为具体实施工单开工前，以下风险项与红线必须由对应工单先执行 PoC 验证或自动化守卫：

### 4.1 四条不可触碰的架构与合规红线
1. **开源协议隔离红线**：`wrong-nebula/sculta`（`GPL-3.0`）、`multica-ai/multica`（`NOASSERTION`）、`video2rig`/`Concat`（`AGPL-3.0`）**严禁复制任何源码或静态链接入库**；`sculta` 仅允许作为插件层 `executionMode: "external_cli"` 探测用户本机已安装的独立命令。
2. **极简三栏 UI 几何红线**：`T1-2` 预览错误条、`T1-3` `/save-skill`、`T1-4` `SessionReceipt`、`T2-1` 通用工作区、`T2-4` Tauri 子 WebView、`T3-3` 资产画布等所有 UI 改动，必须严守 `CONSTRAINTS.md §1`（`252px` 左树、纯净无顶栏冗余 Tab 主对话区、`340..680px` 非遮挡右停靠栏、左下角头像 + 安静 CD 圆盘收口、3 组 9 分类设置中心、`--gs-*` 令牌）。
3. **外置盘与 APFS 去重红线**：试玩录屏、Probe Worktree、能力运行产物、插件包缓存必须落盘 `/Volumes/FData/`（禁写系统盘 `/tmp`）；`T2-6` 升级 `project-knowledge-service.ts` 严禁破坏 `(stat.dev, stat.ino)` + 大小写无关路径双重去重。
4. **Superintend 角色边界红线**：通用调度与插件工具扩展不得诱发总控在 `coord_reply` / `coord_route` 中输出技术实现方案（`CONSTRAINTS.md §5` & `auditCoordinatorBoundary`）。

### 4.2 开工前 `[待验证]` PoC 清单
1. **`T2-4` Tauri 2.4 macOS 子 WebView 与主窗口重排兼容性 `[待验证]`**：开工前须实测子 `Webview` 在右侧停靠栏实时拖拽（`340..680px`）及呼出左下角 Popover 时的坐标同步与 z-index 让位策略。
2. **`T1-1` Playwright `--use-angle=metal` 在本机与 CI Runner 帧率与稳定性 `[待验证]`**：实测 Three.js 场景帧率、截图耗时及 Linux/无 GPU 环境自动回退逻辑。
3. **`T2-5` `ashfox`（Node 24+ 依赖）与 `sculta` 对风格化 Web 游戏资产的实测表现 `[待验证]`**：评估 `ashfox` 与当前项目 Node 版本兼容性，以及 `sculta` 硬表面导出到 Three.js 的贴图工作流。
4. **`T3-1` `Propose–Probe–Compose` 单次 Probe Token 成本边界 `[待验证]`**：测算单轮 Worktree 对比试探在 `dailyBudgetUsd` 中的占比并设定熔断阈值。
5. **`T3-5` `magnitude` 在本机 Apple Silicon + `/Volumes/FData` 外置 SSD 上的推理吞吐 `[待验证]`**：实测本地 offload 吞吐是否满足 `docs_ops` 等 T1 任务时延预期。
