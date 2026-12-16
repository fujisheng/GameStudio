---
status: canonical
version: "2.1"
---

# GameStudio 项目接入与三层产物目录语义架构（v2.1）

## 1. 核心目录语义边界（三层分离）

在 GameStudio 控制面接入或新建项目时，严格区分「正式固化产物」「项目级中间产物与工具配置」与「全局控制面数据」三层职责（单一路径解析真相源见 `apps/server/src/services/gamestudio-paths.ts`）：

1. **项目正式固化目录（非 `.gamestudio/`，纳入 Git 与项目 Wiki）**：
   - **长周期三账本（`docs/_ledger/`）**：`CONSTRAINTS.md`、`REPO_MAP.md`、`STATE_DIGEST.md`。
   - **四域核心 Wiki 与归档（`docs/`）**：`docs/design/`（`gdd`）、`docs/tech/`（`architecture`）、`docs/art/`（`design_system`）、`docs/qa/`（`baseline`）、`docs/archive/`（`status: superseded | archived`）。
   - **项目研发与 Agent 协作指南（根目录 `AGENTS.md`）**：使外部 CLI（Codex / Claude Code / Antigravity / OpenCode）开箱即读项目规范。
   - **源码与引擎资产保护区**：`Assets/`、`ProjectSettings/`、`Scripts/`、`Source/`、`src/`、`apps/`、`packages/` 等目录只读受保护，标准化过程绝不移动或改写。
2. **项目级 `<workspaceRoot>/.gamestudio/`（仅放项目中间/运行态产物与工具配置）**：
   - **工具元数据与门禁配置（可随仓库提交，不写 `.git/info/exclude`）**：
     - `.gamestudio/project.json` —— `ProjectStructureManifestSchema`（`standardVersion: "2.1"`、`artifactRoot: ".gamestudio"`）。
     - `.gamestudio/gate.json` —— 零 Token 确定性快速门禁定义。
   - **项目级中间与运行态产物（全部幂等写入 `.git/info/exclude`，绝不污染 Git 状态与 diff）**：
     - `.gamestudio/worktrees/` —— 并发工单隔离 Git Worktree 工作树。
     - `.gamestudio/skills/` —— 按工单按需物化的本地技能副本。
     - `.gamestudio/checkpoints/` —— 任务防漂移断点检查文件。
     - `.gamestudio/task-reports/` —— 单次任务五维结构化报告 Markdown 快照（物理隔离于 Wiki）。
     - `.gamestudio/standardization-backups/` —— 可逆目录整理安全备份快照。
     - `.gamestudio/tmp/` —— 进化提案脚本语法干跑等临时文件。
     - `.gamestudio/coordinator/` —— 单项目总控 ACP 工作区与隔离配置（取代全局 `coordinators/<projectId>`）。
     - `.gamestudio/capability-runs/` —— 绑定项目的能力包 CLI (`gs-cap`) 运行输出目录。
     - `.gamestudio/artifacts/` —— 绑定项目的任务上传产物与缩略图、项目调度会话图片附件、项目讨论室附件。
     - `.gamestudio/unity-previews/` —— 绑定项目的 Unity WebGL 预览构建与样例目录。
3. **全局控制面目录（`STUDIO_DATA_DIR` —— 仅存放跨项目/与单项目无关数据及未绑定工作区时的安全兜底）**：
   - 全局库与服务资产：`gamestudio.db`、`backups/`、`releases/`、全局 `skills/`、服务 PID/日志。
   - 全局对话作用域：`coordinators/__studio_global__/`（全局总控）、`artifacts/dispatch/global/`（全局总控会话附件）。
   - 未绑定工作区安全兜底：未绑定本地工作区的项目在未指定父目录时可写入 `games/<slug>/`、未绑定工作区前的临时产物/能力运行输出/Unity 预览暂存全局，Worker `cwd` 兜底隔离于 `<dataDir>/unbound-workspaces/<projectId>/`（禁止直接裸用 `dataDir` 根目录）。

---

## 2. 向后兼容策略

- **存量文档路径兼容**：若存量仓库（v2.0 窗口标准化项目）在 `.gamestudio/ledger/`、`.gamestudio/docs/` 或 `.gamestudio/AGENTS.md` 已有文件且根目录尚无对应文件，`gamestudio-paths.ts`、`project-knowledge-service.ts` 与 `project-ledger-service.ts` 保持透明兼容读写，不重复复制双份账本；新创建与新标准化工作区统一落盘至 `docs/_ledger/`、`docs/` 与根目录 `AGENTS.md`。
- **存量全局中间产物兼容**：`ArtifactService`、`DispatchAttachmentService`、`DiscussionService`、`CapabilityRunnerService` 与 `UnityPreviewService` 对已绑定工作区的新写入严格落盘至 `<projectRoot>/.gamestudio/`；读取、预览与过期清理同时回退探测全局 `STUDIO_DATA_DIR` 中的历史位置，确保存量任务附件与预览不断链。

---

## 3. 工作区目录浏览、自选存放目录与重绑 API

- **目录浏览与创建**：`apps/server/src/services/workspace-browser-service.ts` + `apps/server/src/http/routes/projects.routes.ts`
  - `GET /api/filesystem/directories?path=...`：返回规范化后的 `currentPath`、`parentPath`、子目录列表 `entries`（含 `isGitRepo` 与 `hasGamestudioDir` 标记）、`quickRoots` 与 `defaultNewProjectParentDir`；支持 `~` 家目录展开与 `BrowseWorkspaceDirsResponseSchema` 校验。
  - `POST /api/filesystem/directories`（`CreateWorkspaceDirBodySchema`）：在指定父目录下校验合法名称并安全创建新子文件夹（防止路径穿越）。
- **新建项目自选父目录**：
  - `POST /api/dispatch/projects`（`dispatcher-service.ts#createCraftProject`）与 `POST /api/projects/create-from-idea` 均支持可选 `parentDir`；经 `resolveValidatedParentDir` 校验后在其下创建 `<slug>` 目录并初始化固化 `docs/` + 运行态 `.gamestudio/` 结构。
- **导入体检与工作区绑定/重绑**：
  - `POST /api/projects/standardization/preview` 返回目录体检与 `existingProjects` 重复接入清单。
  - `PATCH /api/projects/:id/workspace`（`BindProjectWorkspaceBodySchema`）：补绑或切换项目本地工作区路径并同步更新调度线程工作区路径（单项目总控将在下次对话回合自动迁移至新工作区 `.gamestudio/coordinator/`）。

---

## 4. 前端引导与关键交互组件

- **通用目录选择器**：`apps/web/src/components/WorkspaceDirectoryPicker.tsx`（`z-[60]` 浮层、复用 `--gs-*` 主题令牌、支持「选择已有工作区」与「选择新建项目存放目录」双模式及行内新建文件夹）。
- **统一项目向导**：`apps/web/src/components/CreateProjectModal.tsx`（清楚标注固化文档归 `docs/` 与 `AGENTS.md`，中间产物与配置隔离在 `.gamestudio/`）。
- **知识库与目录规范化面板**：
  - `ProjectKnowledgeBaseView.tsx`：三账本快捷入口默认指向 `docs/_ledger/*.md`，同时按后端列表动态兼容存量 `.gamestudio/ledger/*.md`。
  - `ProjectStructureStandardizationPanel.tsx`：展示源码保护区、合规审计分与无损/整理/回滚控制。
