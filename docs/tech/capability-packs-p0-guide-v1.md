---
status: canonical
version: 1.0
supersedes: ""
superseded_by: ""
---

# GameStudio 首批（P0）实用能力包落地与试用指南（v1）

> **关联前置规划**：`docs/tech/github-stars-capability-integration-plan-v1.md`（tkt-19bd4102）
> **适用范围**：GameStudio 控制面与 `engine=web` 游戏研发项目（兼顾 `unity` / `godot` / `custom` 通用策划与调研能力）
> **落地状态**：已完成首批 6 个 P0 能力包、3 条零依赖确定性校验 CLI、`skill-router-v1` 引擎/任务类型精准路由器、外部工具就绪探测与降级接口，以及能力包工坊元数据与启停交互。

---

## 一、首批 6 个 P0 能力包总览

所有 P0 能力包已同时以 **Studio 全局内置种子**（`apps/server/src/services/seed-presets.ts`，启动控制面即自动幂等入库，开箱即用）与 **仓库本地 Skill 文件**（`.agents/skills/gs-*/SKILL.md`，支持一键同步与版本审阅）两种形态落盘，均严格遵守 MIT / Apache-2.0 合规白名单与洁净室原则：

| 序号 | 能力包 Slug | 覆盖领域 | 适用引擎 | 适用任务类型 | 绑定确定性工具 / 降级特性 |
| :---: | :--- | :--- | :--- | :--- | :--- |
| 1 | `gs-game-brief-and-gdd` | 策划设计（1 页简报 & 活文档） | `web, unity, godot, custom` | `design` | `check-gdd-and-sim.mjs`；零外部依赖 |
| 2 | `gs-gameplay-systems-and-balance` | 策划设计（9 品类 / 3C / GAS / 平衡仿真） | `web, unity, godot` | `design, coding` | `check-gdd-and-sim.mjs --sim`；无 `excel-mcp-server` 时降级纯 JSON/TS + Node 无头模拟 |
| 3 | `gs-product-research-and-ref-contract` | 参考获取与产品调研（证据室 / `DESIGN.md` / 原创复刻） | `web, unity, godot, custom` | `design, docs_ops` | 无浏览器采集工具时降级附件图/本地资料 + 显式 `[待验证]` 标注 |
| 4 | `gs-web-game-ui-and-anti-slop` | 资产生成 · UI（事件驱动 HUD / 反廉价感） | `web` | `frontend_ui, art_audio` | `check-anti-slop.mjs`；零外部依赖 |
| 5 | `gs-web-asset-pipeline-starter` | 资产生成 · 场景 / 角色精灵 / 绑定 / 3D / VFX / 音频 | `web` | `art_audio, coding, frontend_ui` | `check-asset-manifest.mjs --probe-tools`；内置 `ashfox` / `rembg` / `blender` / 云端 API 平滑降级至 Tier 0 |
| 6 | `gs-game-qa-blind-review-and-gate` | QA 验收（作者不自评盲审 / `window.__gsGame` / 门禁） | `web, unity, godot, custom` | `qa_verify` | `npm run verify:ui-real`；无浏览器时降级接口与无头回归 |

配套新增内置端到端工作流模板：**`web-game-p0-e2e`（Web 游戏完整创作闭环）**，串联「参考调研定调 → 1 页 GDD 与平衡仿真 → Web UI 与起步资产 → 独立盲审 QA」四阶段。

---

## 二、核心工程接入与路由机制（`skill-router-v1`）

1. **数据库与协议元信息扩展（迁移 `016_capability_pack_metadata.sql`）**：
   - `skills` 表与 `@gamestudio/protocol` 的 `SkillSchema` / `DiscoveredLocalSkillSchema` 新增 `engines`、`taskTypes`、`genres`、`license`、`upstream`、`externalTools` 结构化字段（100% 向后兼容旧数据与旧 `SKILL.md`）。
   - `apps/server/src/services/local-skill-scanner.ts` 扩展 YAML Frontmatter 解析器，支持数组/行内列表解析，并消除非 Unity 技能被误标 `unity-editor` 锁的历史问题。
2. **精准 Top 2–4 路由与 ACP Worker 渐进式物化**：
   - `selectSkillsForCoordinator` 与 `selectSkillsForWorker`（`apps/server/src/services/routing-and-skills-service.ts`）根据项目 `engineType` 做严格兼容过滤（**`engine=web` 项目不再误推 `unity-compile-verify` 与 Unity 独占的 `automated-qa-smoke`**），并结合 7 类 `taskType`、游戏品类与中文领域关键词精选 **Top 2–4 个能力包**。
   - `SchedulingOrchestrator` 启动 Worker 时自动物化选中技能至 `<workerCwd>/.gamestudio/skills/<slug>/SKILL.md`（位于 `.gitignore` 内，不污染提交），并在 Worker 提示词中注入精简 L1 契约（检查点、预期产出、绑定脚本与外部工具降级指引）。
3. **外部工具就绪探测与平滑降级反馈**：
   - 新增服务端端点 `GET /api/skills/readiness?projectId=...`（非执行式检查 `PATH` 可执行文件与对应环境变量，毫秒级响应，零副作用），返回 `ready | fallback | missing_required` 及逐项接入配置与 Tier 0 降级指引。
   - `ProjectCapabilitiesView`（能力包工坊）支持按引擎过滤（`全部引擎 / Web / Unity / Godot`）、查看适用引擎/任务类型/来源协议/确定性脚本/外部工具降级状态，并支持一键启停（`PATCH /api/skills/:skillId/status`）。

---

## 三、确定性校验工具使用说明

全部 3 条脚本均为零第三方依赖 Node ESM 工具，支持 `--json` 结构化输出与标准退出码（`0` 通过 / `1` 发现阻断项 / `2` 参数或路径错误）：

```bash
# 1. 校验 1 页 GDD 简报与可选无头数值模拟 JSON 报告
node scripts/capabilities/check-gdd-and-sim.mjs docs/design/GDD.md --json
node scripts/capabilities/check-gdd-and-sim.mjs docs/design/GDD.md --sim artifacts/sim-report.json --json

# 2. 校验 Web 游戏 UI 反廉价感（占位残留 / 紫蓝默认渐变 / viewport / tabular-nums）
node scripts/capabilities/check-anti-slop.mjs apps/web/dist/index.html --json

# 3. 校验资产溯源台账 ASSET_MANIFEST.md 并探测本机可选外部工具
node scripts/capabilities/check-asset-manifest.mjs docs/art/ASSET_MANIFEST.md --probe-tools --json
```

---

## 四、可选外部工具配置与平滑降级矩阵

P0 能力包遵循「**零付费依赖开箱可用，外部工具按需增量挂载**」策略：

| 可选外部工具 | 适用能力包 | 启用方式（可选） | 未安装/未配置时的平滑降级方案 |
| :--- | :--- | :--- | :--- |
| `ashfox` CLI | `gs-web-asset-pipeline-starter` | Node 24+ 安装 `sigee-hub/ashfox` 并加入 `PATH` | 自动走 Tier 0：Three.js 程序化几何 + Canvas/SVG + Web Audio 合成 |
| `rembg` CLI | `gs-web-asset-pipeline-starter` | 安装 Python `rembg` 并加入 `PATH` | 自动使用透明背景程序化 Canvas/SVG 绘制，无伪透明底纹 |
| `blender` | `gs-web-asset-pipeline-starter` | 安装 Blender 并加入 `PATH` | 自动使用 Three.js 程序化模型 + 弹簧/挤压拉伸程序化动画或 CC0 GLB |
| 云端多模态 API | `gs-web-asset-pipeline-starter` | 配置 `SCENARIO_API_KEY` / `MESHY_API_KEY` / `TRIPO_API_KEY` / `ELEVENLABS_API_KEY`（调用前须审批） | 全程采用 Tier 0/1 零费用管线，绝不阻塞开发 |
| `excel-mcp-server` | `gs-gameplay-systems-and-balance` | 部署 `haris-musa/excel-mcp-server` 或配置 `EXCEL_MCP_URL` | 使用仓库纯 JSON/TS 配置 + Node.js 无头平衡模拟脚本 |
| `ego-browser` / Chromium | `gs-product-research-and-ref-contract`、`gs-game-qa-blind-review-and-gate` | 启用 `ego-browser` 或配置 `CHROME_EXECUTABLE` | 调研基于上传参考图与本地文档（未核实项标 `[待验证]`）；QA 降级 HTTP + 无头逻辑回归 |

---

## 五、制作人试用与迭代反馈指引

推荐按以下 4 步在任意 `engine=web` 游戏项目中直接体验全链路：

1. **查看与配置能力包**：进入左侧导航「项目 → 能力」（或全局能力包工坊），点击 `Web` 引擎过滤即可看到全部 6 个首批 P0 能力包；点开 `gs-web-asset-pipeline-starter` 可实时查看本机外部工具就绪/平滑降级状态，并可随时对任意能力包执行「停用 / 启用」或「编辑定制」。
2. **试用「参考调研 → 1 页策划」**：在会话中直接上传 1 张参考图或发一段游戏想法（如「帮我调研像素风肉鸽塔防并产出 DESIGN.md 和 1 页 GDD，顺便跑 200 局数值平衡模拟」），Worker 将自动挂载 `gs-product-research-and-ref-contract`、`gs-game-brief-and-gdd` 与 `gs-gameplay-systems-and-balance`，产出带 `[locked]`/`[target]`/`[assumption]` 标记的策划案。
3. **试用「Web UI 与起步资产」**：派发界面或角色/场景/音效任务，Worker 自动挂载 `gs-web-game-ui-and-anti-slop` 与 `gs-web-asset-pipeline-starter`，默认先用零费用 Tier 0 程序化方案跑通可玩版本，并在需要付费生图/3D 前主动汇报估价。
4. **提出迭代反馈**：试用后可直接告诉总控需要调整哪条规范（例如增加某品类的手感阈值、细化某个画风的 Anti-Patterns、或优先接入 P1 阶段的 `ashfox` / `rembg` / `excel-mcp-server` 外部工具），团队将按反馈快速迭代升级。
