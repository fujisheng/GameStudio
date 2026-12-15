---
status: canonical
version: 2.0
supersedes: docs/superpowers/specs/2026-12-05-gamestudio-design.md
---

# GameStudio 产品与自举研发规划（v2）

## 1. 产品定位与核心理念

GameStudio 是一个面向**个人独立开发者**与**分层游戏研发团队**（制作人 / 主控调度 + 策划、程序、美术、QA）的 AI Agent 原生游戏开发协同工作台：

1. **人与 Agent 统一作为团队成员**：无论是人类开发者还是基于 Orca 接入的多 CLI Agent（Codex / Claude / Gemini 等），都拥有角色分工、技能能力包（Skills）与可追踪的任务状态。
2. **基于项目知识库的可溯源交付**：每个 Agent 在领单执行前都会拿到该项目的规范索引、三账本（约束/地图/现状）与岗位交付契约——策划产策划案、程序产技术方案与代码、美术产设计规范与过程图、QA 产验收报告与实机截图。
3. **极简三栏 AI Agent 工作台体验**：借鉴 Codex 桌面端的高效专注布局——左侧按项目折叠导航、中间纯净对话流、右侧可按需开关的停靠检查栏（非遮挡滑入），将所有杂项配置统一收口至左下角头像菜单与设置中心模态框。
4. **个人轻量与团队部署兼顾**：既能在本机零 Docker 一键启动自用与多 CLI 编排，也可部署到控制面服务器供 Web 端与 `GameStudio.app` 桌面端连接协同。

## 2. 当前已实现基线能力（v2 现状）

| 能力域 | 已交付特性 | 当前状态 |
| :--- | :--- | :--- |
| 项目与多 CLI 调度 | 支持同步 Orca 本地仓库为项目，基于总控 + 下游 Worker DAG 依赖顺序派单与状态自动推进 | 已上线并实测（`PuzzleDemo` 全链路闭环） |
| 任务看板与产物溯源 | 任务卡片直接展示状态、阻塞原因、引用知识库数量、可点击交付物标签与“查看任务报告与产物”入口 | 已上线 |
| 项目知识库与生命周期 | 支持 `design / tech / art / qa / general` 五类扫描、inode + 大小写防重、YAML Frontmatter（`canonical / draft / superseded / archived`）、“仅现行”开关与文档在线新建/编辑 | 已上线 |
| 三账本长期记忆 | `docs/_ledger/` 维护 `CONSTRAINTS.md`（追加防重）、`REPO_MAP.md`（自动生成）、`STATE_DIGEST.md`（项目现状） | 已上线 |
| 确定性代码 Gate | `.gamestudio/gate.json` 在执行收尾自动运行零 Token 门禁命令并记录状态 | 已上线 |
| 极简三栏 UI 与设置中心 | 左侧 `252px` 项目折叠树、中间纯净对话区、右侧默认 `420px`（`340px..680px` 可调）非遮挡停靠栏（报告/依赖/能力包/预览）、左下角头像弹窗 + 5 分类设置中心 + 明暗与 6 套配色主题 | 已上线（桌面应用 `GameStudio.app` 已打包） |

## 3. “用 GameStudio 开发 GameStudio”自举工作流

1. **制作人发起需求**：在左侧栏选中 `GameStudio` 项目的会话视图，输入功能需求或缺陷反馈。
2. **总控与知识库上下文注入**：控制面自动向总控及后续 Worker 注入 `AGENTS.md`、`docs/_ledger/*`、现行 `canonical` 文档摘要及各岗位交付要求。
3. **分岗位流水线执行与产物沉淀**：
   - **策划**细化需求与交互规则并更新 `docs/design/`；
   - **技术**结合 `gamestudio-architecture-v2.md`、`REPO_MAP.md` 与 `CONSTRAINTS.md` 编码，执行 `.gamestudio/gate.json` 门禁与单测；
   - **UI/美术**参照 `docs/art/ui-design-system.md` 与基准截图校验几何与视觉细节；
   - **QA**基于 `docs/qa/verification-baseline.md` 执行全量单测、API 检查与 Playwright 实机浏览器核验并产出验收报告。
4. **持续刷新三账本**：需求验收完成后刷新 `REPO_MAP.md` 并更新 `STATE_DIGEST.md`，保证下一轮对话天然继承最新工程状态。

## 4. 后续迭代 Backlog（优先级规划）

### P0 — 自举研发高频闭环完善（近期优先）

1. **知识库元数据（Frontmatter）可视化编辑**：在 `ProjectKnowledgeBaseView` 新建/编辑面板增加 `status`、`version`、`supersedes` 表单控件，并支持“发布为现行并替代旧文档”一键更新，减少手工编写 YAML 失误。
2. **Gate 门禁执行明细卡片**：在右侧停靠栏的 `ExecutionInspectorDrawer` 中清晰展示 `.gamestudio/gate.json` 每条命令的退出码、耗时与失败输出摘要。
3. **跨项目会话与停靠栏上下文隔离**：切换左侧不同项目节点时独立记住输入框草稿与当前选中的检查任务 ID，防止操作串台。

### P1 — 团队协作与沉浸体验增强

1. **人类成员任务认领与阻塞处理卡片**：在任务详情中支持人类成员直接认领任务、标记卡点原因、发起重新验证或确认验收归档。
2. **对话流与知识库/任务双向快捷跳转**：对话输出中提及文档路径或任务编号时自动生成可点击引用，一键在右侧停靠栏打开预览。
3. **知识库 Markdown 大纲与设计稿对比视图**：长文档右侧自动生成标题目录，图片预览支持前后版本并排对比。
4. **桌面端本地控制面托管升级**：增强 `GameStudio.app` 对本地控制面进程、端口探测与日志查看的内置管理。

### P2 — 分布式 Runner 与模板生态

1. **跨机器 Runner 与 NAS Docker 联动状态页**：可视化展示各接入节点在线状态、可用 CLI 列表与锁占用情况。
2. **新游戏项目脚手架（Project Bootstrapper）**：创建新项目时一键生成推荐目录（`docs/design|tech|art|qa`）、`AGENTS.md`、三账本与默认 Gate。
3. **移动端 PWA 审批视图**：优化 `apps/mobile` 中的轻量通知、验收审批与卡点处理体验。
