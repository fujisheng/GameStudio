import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import {
  evaluateWikiAdmission,
  scanProjectKnowledge,
  updateKnowledgeDocAdmission,
} from "../src/services/project-knowledge-service.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix = "gs-wiki-gov-"): string {
  const base = fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir();
  const dir = fs.mkdtempSync(path.join(base, prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

async function setupServer() {
  const dataDir = createTempDir("gs-wiki-gov-srv-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "test-password-123",
    STUDIO_TOKEN_SECRET: "wiki-gov-secret-0123456789abcdef",
  });
  const server = await buildServer(config, {
    runtimeDriver: new FakeAcpDriver(),
  });
  await server.app.ready();
  cleanups.push(async () => {
    await server.close();
  });

  const loginRes = await server.app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { username: "admin", password: "test-password-123" },
  });
  const rawSetCookie = loginRes.headers["set-cookie"];
  const firstCookie = Array.isArray(rawSetCookie)
    ? (rawSetCookie[0] ?? "")
    : typeof rawSetCookie === "string"
      ? rawSetCookie
      : "";
  const cookie = firstCookie.split(";")[0] ?? "";
  return { server, cookie };
}

function seedLegacyImportedWorkspace(workspace: string) {
  const dirs = [
    "docs/_ledger",
    "docs/design",
    "docs/tech",
    "docs/art",
    "docs/art/ui-reference",
    "docs/qa",
    "docs/reports",
    "docs/screenshots",
    "docs/notes",
    "docs/superpowers/specs",
    ".gamestudio/task-reports",
  ];
  for (const d of dirs) {
    fs.mkdirSync(path.join(workspace, d), { recursive: true });
  }

  // Core Wiki assets (MUST be admitted)
  fs.writeFileSync(
    path.join(workspace, "AGENTS.md"),
    "---\nstatus: canonical\nversion: 2.0\n---\n\n# 项目开发指南\n核心研发约定。\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "docs/_ledger/CONSTRAINTS.md"),
    "# 硬约束账本\n- 严禁破坏三栏布局\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "docs/design/gamestudio-product-plan.md"),
    "---\nstatus: canonical\nversion: 2.0\n---\n\n# 产品策划案 v2\n核心玩法与模块定位。\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "docs/tech/gamestudio-architecture-v2.md"),
    "---\nstatus: canonical\nversion: 2.0\n---\n\n# 现行技术架构设计\n控制面与前端分层架构。\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "docs/art/ui-design-system.md"),
    "---\nstatus: canonical\nversion: 2.0\n---\n\n# UI 设计系统规范\n--gs-* 主题变量与排版。\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "docs/qa/verification-baseline.md"),
    "---\nstatus: canonical\nversion: 1.0\n---\n\n# 质量验证基线\n全量回归清单。\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "docs/superpowers/specs/2026-12-05-old.md"),
    "---\nstatus: superseded\nsuperseded_by: docs/design/gamestudio-product-plan.md\n---\n\n# 历史规划\n旧阶段文档。\n",
    "utf8",
  );

  const tinyPng = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
    "base64",
  );
  fs.writeFileSync(
    path.join(workspace, "docs/art/ui-reference/01-chat-light.png"),
    tinyPng,
  );

  // Intermediate reports & process artifacts (MUST be excluded from Wiki core!)
  fs.writeFileSync(
    path.join(workspace, "CHANGELOG.md"),
    "# Changelog\n- 0.1.0 init\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "docs/tech/wiki-rework-filter-and-visual-v2.md"),
    "---\nstatus: canonical\n---\n\n# Wiki 二次返工技术与视觉交付报告\n工单复盘。\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "docs/tech/chat-navigation-pagination-v1.md"),
    "# 会话分页与大纲导航技术实现报告（v1）\n本次任务改动详情。\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "docs/tech/android-apk-release-v1.md"),
    "# Android Debug APK 打包与留证报告\n发版流水。\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "docs/tech/icon-freshness-fix.md"),
    "# 图标缓存刷新修复说明\n修复 bug。\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "docs/qa/task-board-delete-bugfix-qa.md"),
    "# 任务看板删除修复 QA 验收报告\n测试记录。\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "docs/art/hero-sprite-process.md"),
    "# 角色精灵制作过程文档\n过程记录。\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "docs/reports/sprint-12-summary.md"),
    "# Sprint 12 任务总结\n过程汇总。\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "docs/notes/brainstorm-raw.md"),
    "# 零散会议记录\n临时笔记。\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "docs/screenshots/verify-login.png"),
    tinyPng,
  );
  // Internal task report snapshot under .gamestudio/ must NEVER enter Wiki
  fs.writeFileSync(
    path.join(workspace, ".gamestudio/task-reports/tkt-001.md"),
    "# 工单任务报告\n内部快照。\n",
    "utf8",
  );
  // Explicit opt-in frontmatter overrides filename heuristic
  fs.writeFileSync(
    path.join(workspace, "docs/tech/core-release-strategy.md"),
    "---\nstatus: canonical\nwiki: true\ndoc_type: decision\n---\n\n# 核心发布决策规范\n显式纳入 Wiki。\n",
    "utf8",
  );
  // Explicit opt-out frontmatter excludes even a design file
  fs.writeFileSync(
    path.join(workspace, "docs/design/scratch-exploration.md"),
    "---\nwiki: false\ndoc_type: process_artifact\n---\n\n# 探索性草稿\n不入 Wiki。\n",
    "utf8",
  );
}

describe("Wiki Admission Governance & Structured Task Report System", () => {
  it("1. enforces Wiki admission boundary on legacy/mixed projects, exposes governance stats, and supports promote/demote", () => {
    const workspace = createTempDir("gs-wiki-admission-");
    seedLegacyImportedWorkspace(workspace);

    // Pure evaluator checks
    expect(
      evaluateWikiAdmission({
        relPath: "docs/design/gamestudio-product-plan.md",
        title: "产品策划案 v2",
        kind: "markdown",
      }).admitted,
    ).toBe(true);
    expect(
      evaluateWikiAdmission({
        relPath: "docs/tech/chat-navigation-pagination-v1.md",
        title: "会话分页与大纲导航技术实现报告（v1）",
        kind: "markdown",
      }),
    ).toMatchObject({
      admitted: false,
      docType: "task_report",
    });

    const listing = scanProjectKnowledge("proj-gov", workspace);
    const admittedPaths = listing.items.map((i) => i.path);

    // Core knowledge assets ARE in Wiki
    expect(admittedPaths).toContain("AGENTS.md");
    expect(admittedPaths).toContain("docs/_ledger/CONSTRAINTS.md");
    expect(admittedPaths).toContain("docs/design/gamestudio-product-plan.md");
    expect(admittedPaths).toContain("docs/tech/gamestudio-architecture-v2.md");
    expect(admittedPaths).toContain("docs/art/ui-design-system.md");
    expect(admittedPaths).toContain("docs/qa/verification-baseline.md");
    expect(admittedPaths).toContain("docs/art/ui-reference/01-chat-light.png");
    expect(admittedPaths).toContain("docs/tech/core-release-strategy.md");
    // Historical superpowers still isolated with docStatus=superseded
    expect(admittedPaths).toContain("docs/superpowers/specs/2026-12-05-old.md");

    // Process & intermediate task reports are EXCLUDED from Wiki
    expect(admittedPaths).not.toContain("CHANGELOG.md");
    expect(admittedPaths).not.toContain("docs/tech/wiki-rework-filter-and-visual-v2.md");
    expect(admittedPaths).not.toContain("docs/tech/chat-navigation-pagination-v1.md");
    expect(admittedPaths).not.toContain("docs/tech/android-apk-release-v1.md");
    expect(admittedPaths).not.toContain("docs/tech/icon-freshness-fix.md");
    expect(admittedPaths).not.toContain("docs/qa/task-board-delete-bugfix-qa.md");
    expect(admittedPaths).not.toContain("docs/art/hero-sprite-process.md");
    expect(admittedPaths).not.toContain("docs/reports/sprint-12-summary.md");
    expect(admittedPaths).not.toContain("docs/notes/brainstorm-raw.md");
    expect(admittedPaths).not.toContain("docs/screenshots/verify-login.png");
    expect(admittedPaths).not.toContain("docs/design/scratch-exploration.md");
    expect(admittedPaths).not.toContain(".gamestudio/task-reports/tkt-001.md");

    // Governance telemetry accurately reports excluded candidates
    expect(listing.governance).toBeDefined();
    expect(listing.governance!.excludedCount).toBeGreaterThanOrEqual(10);
    expect(listing.governance!.admittedCount).toBe(listing.items.length);
    expect(
      listing.governance!.excludedItems.some(
        (e) => e.path === "docs/tech/chat-navigation-pagination-v1.md",
      ),
    ).toBe(true);

    // Promote an excluded doc into Wiki via frontmatter update
    updateKnowledgeDocAdmission(
      "proj-gov",
      workspace,
      "docs/tech/chat-navigation-pagination-v1.md",
      true,
      "architecture",
    );
    const afterPromote = scanProjectKnowledge("proj-gov", workspace);
    const promoted = afterPromote.items.find(
      (i) => i.path === "docs/tech/chat-navigation-pagination-v1.md",
    );
    expect(promoted).toBeDefined();
    expect(promoted?.docType).toBe("architecture");

    // Demote an admitted doc out of Wiki
    updateKnowledgeDocAdmission(
      "proj-gov",
      workspace,
      "docs/tech/chat-navigation-pagination-v1.md",
      false,
      "task_report",
    );
    const afterDemote = scanProjectKnowledge("proj-gov", workspace);
    expect(
      afterDemote.items.some(
        (i) => i.path === "docs/tech/chat-navigation-pagination-v1.md",
      ),
    ).toBe(false);
  });

  it("2. serves Wiki admission API and full Structured Task Reports API (rollup, synthesis, upsert, markdown snapshot)", async () => {
    const workspace = createTempDir("gs-task-reports-ws-");
    seedLegacyImportedWorkspace(workspace);
    const { server, cookie } = await setupServer();

    const projRes = await server.app.inject({
      method: "POST",
      url: "/api/dispatch/projects",
      headers: { cookie },
      payload: {
        name: "ReportArchGame",
        idea: "测试任务报告体系与 Wiki 边界治理",
        localPath: workspace,
        autoStart: false,
      },
    });
    expect(projRes.statusCode).toBe(201);
    const { project } = projRes.json() as { project: { id: string } };

    // Seed two worker jobs in DB: one legacy (unstructured summary), one that will get a structured report
    const now = Date.now();
    server.db
      .prepare(
        `INSERT INTO orca_worker_jobs (
           id, project_id, task_title, role_label, agent_id, model_id,
           worktree_mode, spec_md, status, result_summary, gate_status, gate_report_json,
           created_at, updated_at, finished_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "job-legacy-1",
        project.id,
        "会话分页与大纲导航优化",
        "Frontend Engineer",
        "codex",
        "gpt-5",
        "isolated_worktree",
        "实现长会话分页加载与快速跳转大纲，参考 docs/tech/gamestudio-architecture-v2.md",
        "done",
        "## 决策\n采用双向游标分页避免 offset 漂移。\n\n## 技术方案\n选用 SQLite 复合索引 + 前端锚点恢复，详见 docs/tech/chat-navigation-pagination-v1.md。\n\n## 最终效果\n长会话首屏渲染耗时降至 40ms 以内。",
        "passed",
        JSON.stringify({
          status: "passed",
          checks: [{ name: "typecheck", ok: true, severity: "hard", detail: "0 errors" }],
        }),
        now - 120_000,
        now - 60_000,
        now - 60_000,
      );

    server.db
      .prepare(
        `INSERT INTO orca_worker_jobs (
           id, project_id, task_title, role_label, agent_id, model_id,
           worktree_mode, spec_md, status, result_summary,
           created_at, updated_at, finished_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "job-structured-2",
        project.id,
        "Wiki 准入边界治理与结构化任务报告建设",
        "Knowledge Architect",
        "opencode",
        "gemini-4",
        "isolated_worktree",
        "治理 Wiki 准入边界并落地结构化任务报告体系",
        "done",
        "已完成 Wiki 准入治理与独立任务报告体系。",
        now - 30_000,
        now - 5_000,
        now - 5_000,
      );

    // 1. PUT structured report for job-structured-2
    const putRes = await server.app.inject({
      method: "PUT",
      url: `/api/projects/${project.id}/task-reports/job-structured-2`,
      headers: { cookie },
      payload: {
        executiveSummary: "建立核心 Wiki 准入规则与五维结构化任务报告体系",
        decisions: [
          {
            title: "过程报告与 Wiki 物理分离",
            decision: "任务报告持久化至 SQLite 并镜像至 .gamestudio/task-reports/",
            rationale: "彻底杜绝过程文档污染项目 Wiki",
            alternatives: ["存放在 docs/reports/ 下并在前端隐藏"],
            owner: "producer",
          },
        ],
        technicalChoices: [
          {
            topic: "旧项目存量过程文档识别",
            chosen: "Frontmatter 显式声明 + 目录黑名单 + 文件名/H1 标题确定性规则",
            alternatives: ["调用 LLM 逐篇分类"],
            rationale: "0 Token 确定性响应，毫秒级完成扫描且可人工一键提权",
            tradeoffs: "极少数非标准命名需通过治理面板一键提权",
          },
        ],
        architecture: {
          overview: "控制面分离 ProjectKnowledgeService（核心知识）与 TaskReportService（任务报告）",
          modules: [
            {
              name: "TaskReportService",
              responsibility: "管理结构化任务报告读写、历史工单自动合成与项目级汇总",
              paths: ["apps/server/src/services/task-report-service.ts"],
            },
          ],
          dataFlow: "Worker MCP -> TaskReportService -> SQLite + .gamestudio/task-reports/*.md -> Web 报告中心",
          boundaries: ["严禁过程产物默认进入 Wiki", "严禁破坏三栏桌面布局"],
        },
        implementation: {
          approach: "协议先行 -> DB 迁移 017 -> 服务端准入与报告服务 -> Web 视图",
          steps: ["新增 task-reports 协议", "新增 017 迁移", "上线任务报告独立视图"],
          changedFiles: [
            "packages/protocol/src/task-reports.ts",
            "apps/server/src/services/task-report-service.ts",
          ],
        },
        outcome: {
          achieved: "Wiki 仅保留核心固化文档，每个任务均拥有完整结构化报告与项目汇总",
          metrics: ["Wiki 噪音文档拦截率 100%", "任务报告覆盖率 100%"],
          verification: "全仓 build + typecheck + vitest + Playwright 实机验证通过",
          risksOrFollowups: [],
        },
        processArtifactPaths: ["docs/tech/wiki-rework-filter-and-visual-v2.md"],
        wikiDocsUpdated: ["docs/tech/gamestudio-architecture-v2.md"],
      },
    });
    expect(putRes.statusCode).toBe(200);
    const putBody = putRes.json() as {
      report: {
        taskId: string;
        source: string;
        completeness: { score: number; total: number };
        reportMdPath: string | null;
      };
    };
    expect(putBody.report.taskId).toBe("job-structured-2");
    expect(putBody.report.source).toBe("manual");
    expect(putBody.report.completeness.score).toBe(5);
    expect(putBody.report.reportMdPath).toBe(".gamestudio/task-reports/job-structured-2.md");
    expect(
      fs.existsSync(path.join(workspace, ".gamestudio/task-reports/job-structured-2.md")),
    ).toBe(true);

    // Ensure snapshot under .gamestudio/task-reports/ does NOT leak into Wiki!
    const kbRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/knowledge`,
      headers: { cookie },
    });
    expect(kbRes.statusCode).toBe(200);
    const kbBody = kbRes.json() as {
      items: Array<{ path: string }>;
      governance?: { excludedCount: number };
    };
    expect(
      kbBody.items.some((i) => i.path.includes(".gamestudio/task-reports")),
    ).toBe(false);
    expect(kbBody.governance?.excludedCount).toBeGreaterThanOrEqual(10);

    // 2. GET project task reports list + rollup summary
    const listRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/task-reports`,
      headers: { cookie },
    });
    expect(listRes.statusCode).toBe(200);
    const listBody = listRes.json() as {
      summary: {
        totalTasks: number;
        completedTasks: number;
        structuredReportsCount: number;
        synthesizedReportsCount: number;
        coveragePercent: number;
        totalDecisionsCount: number;
        totalTechChoicesCount: number;
        recentDecisions: Array<{ taskId: string; title: string }>;
        recentTechChoices: Array<{ taskId: string; topic: string }>;
        architectureHighlights: Array<{ taskId: string; overview: string }>;
      };
      reports: Array<{
        taskId: string;
        source: string;
        processArtifacts: Array<{ path: string }>;
      }>;
      unlinkedProcessArtifacts: Array<{ path: string }>;
    };
    expect(listBody.summary.totalTasks).toBe(2);
    expect(listBody.summary.completedTasks).toBe(2);
    expect(listBody.summary.coveragePercent).toBe(50);
    expect(listBody.summary.structuredReportsCount).toBe(1);
    expect(listBody.summary.synthesizedReportsCount).toBe(1);
    expect(listBody.summary.recentDecisions.length).toBeGreaterThanOrEqual(1);
    expect(listBody.summary.recentTechChoices.length).toBeGreaterThanOrEqual(1);
    expect(listBody.summary.architectureHighlights.length).toBeGreaterThanOrEqual(1);
    expect(listBody.reports).toHaveLength(2);

    // Legacy job automatically synthesized structured report AND linked its excluded process doc!
    const legacyReport = listBody.reports.find((r) => r.taskId === "job-legacy-1");
    expect(legacyReport?.source).toBe("synthesized");
    expect(
      legacyReport?.processArtifacts.some(
        (a) => a.path === "docs/tech/chat-navigation-pagination-v1.md",
      ),
    ).toBe(true);

    // Remaining excluded legacy reports are preserved in unlinkedProcessArtifacts
    expect(
      listBody.unlinkedProcessArtifacts.some(
        (a) => a.path === "docs/reports/sprint-12-summary.md",
      ),
    ).toBe(true);

    // 3. GET single task report detail with rendered markdown
    const detailRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/task-reports/job-structured-2`,
      headers: { cookie },
    });
    expect(detailRes.statusCode).toBe(200);
    const detailBody = detailRes.json() as {
      report: {
        taskId: string;
        markdownContent: string;
        decisions: Array<{ title: string }>;
        technicalChoices: Array<{ topic: string }>;
      };
    };
    expect(detailBody.report.decisions[0]?.title).toBe("过程报告与 Wiki 物理分离");
    expect(detailBody.report.technicalChoices[0]?.topic).toBe("旧项目存量过程文档识别");
    expect(detailBody.report.markdownContent).toContain("过程报告与 Wiki 物理分离");

    // 4. PATCH /knowledge/admission promotes and demotes over HTTP
    const promoteRes = await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${project.id}/knowledge/admission`,
      headers: { cookie },
      payload: {
        path: "docs/reports/sprint-12-summary.md",
        admitted: true,
        docType: "reference",
      },
    });
    expect(promoteRes.statusCode).toBe(200);
    const kbAfterPromote = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/knowledge`,
      headers: { cookie },
    });
    expect(
      (kbAfterPromote.json() as { items: Array<{ path: string }> }).items.some(
        (i) => i.path === "docs/reports/sprint-12-summary.md",
      ),
    ).toBe(true);
  });

  it("3. persists structured taskReport automatically when Worker calls MCP worker_report(state='ready')", async () => {
    const workspace = createTempDir("gs-mcp-report-ws-");
    seedLegacyImportedWorkspace(workspace);
    const { server, cookie } = await setupServer();

    const projRes = await server.app.inject({
      method: "POST",
      url: "/api/dispatch/projects",
      headers: { cookie },
      payload: {
        name: "McpReportGame",
        idea: "测试 Worker MCP 结构化任务报告自动落库",
        localPath: workspace,
        autoStart: false,
      },
    });
    expect(projRes.statusCode).toBe(201);
    const { project } = projRes.json() as { project: { id: string } };

    const batch = server.schedulingOrchestrator.engine.routeBatch(project.id, [
      {
        kind: "accept",
        triggerId: "msg-origin-mcp-1",
        title: "MCP 结构化汇报验证任务",
        mandate: "验证 worker_report(state='ready', taskReport=...) 自动写入 task_reports",
        roleLabel: "Architecture Engineer",
        workspaceMode: "serial_shared",
      },
    ]);
    const ticketId = batch[0]!.ticketId!;
    const ticket = server.schedulingOrchestrator.engine.getTicket(ticketId)!;
    const assignmentId = ticket.activeAssignmentId!;
    server.schedulingOrchestrator.engine.markAssignmentRunning(
      ticketId,
      assignmentId,
      "drv-sess-1",
    );
    const pending = server.schedulingOrchestrator.engine.listPendingInputs(ticketId);
    server.schedulingOrchestrator.engine.markInputsDelivered(
      ticketId,
      pending.map((p) => p.id),
    );

    const { baseUrl } = await server.schedulingOrchestrator.mcpGateway.start();
    const token = server.schedulingOrchestrator.mcpGateway.issueToken({
      role: "worker",
      projectId: project.id,
      ticketId,
      assignmentId,
    });

    const mcpResp = await fetch(`${baseUrl}/mcp/${token}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "worker_report",
          arguments: {
            state: "ready",
            summary: "完成架构治理并提交结构化报告",
            taskReport: {
              executiveSummary: "通过 MCP 直接写入五维结构化报告",
              decisions: [
                {
                  title: "单源持久化",
                  decision: "以 SQLite task_reports 为主索引并镜像 Markdown 快照",
                  rationale: "支持多维聚合汇总同时可读可导出",
                  owner: "worker",
                },
              ],
              technicalChoices: [
                {
                  topic: "MCP 参数兼容",
                  chosen: "在 worker_report 与 worker_request_merge 上扩展可选 taskReport",
                  alternatives: ["新增独立强制 MCP 工具"],
                  rationale: "零破坏兼容既有 Worker 结单流程",
                },
              ],
              architecture: {
                overview: "MCP Gateway -> SchedulingOrchestrator -> TaskReportService -> SQLite + Snapshot",
                modules: [
                  {
                    name: "SchedulingMcpGateway",
                    responsibility: "校验并透传 taskReport 结构化参数",
                    paths: ["apps/server/src/scheduling/scheduling-mcp-gateway.ts"],
                  },
                ],
                dataFlow: "Worker -> HTTP MCP -> Orchestrator -> TaskReportService",
                boundaries: ["过程快照落盘在 .gamestudio/task-reports/ 与 Wiki 物理隔离"],
              },
              implementation: {
                approach: "扩展 Zod Schema 与回调链路",
                steps: ["扩展 WorkerReportArgsSchema", "回调持久化"],
                changedFiles: ["apps/server/src/scheduling/scheduling-mcp-gateway.ts"],
              },
              outcome: {
                achieved: "Worker 结单瞬间自动生成 5/5 完整度任务报告",
                metrics: ["完整度 5/5"],
                verification: "集成单测通过",
                risksOrFollowups: [],
              },
            },
          },
        },
      }),
    });
    expect(mcpResp.status).toBe(200);

    const detailRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/task-reports/${ticket.id}`,
      headers: { cookie },
    });
    expect(detailRes.statusCode).toBe(200);
    const body = detailRes.json() as {
      report: {
        source: string;
        completeness: { score: number };
        decisions: Array<{ title: string }>;
        reportMdPath: string | null;
      };
    };
    expect(body.report.source).toBe("structured");
    expect(body.report.completeness.score).toBe(5);
    expect(body.report.decisions[0]?.title).toBe("单源持久化");
    expect(body.report.reportMdPath).toBe(`.gamestudio/task-reports/${ticket.id}.md`);
  });

  it("4. tolerates >400 char bullets in synthesized jobs and oversized persisted rows without failing GET /task-reports (P0-3)", async () => {
    const workspace = createTempDir("gs-reports-oversize-ws-");
    seedLegacyImportedWorkspace(workspace);
    const { server, cookie } = await setupServer();

    const projRes = await server.app.inject({
      method: "POST",
      url: "/api/dispatch/projects",
      headers: { cookie },
      payload: {
        name: "OversizeReportsGame",
        idea: "测试超长字段容错解析",
        localPath: workspace,
        autoStart: false,
      },
    });
    expect(projRes.statusCode).toBe(201);
    const { project } = projRes.json() as { project: { id: string } };
    const now = Date.now();
    const longLine460 = "超长验收结论与风险追踪项：".repeat(38);

    server.db
      .prepare(
        `INSERT INTO orca_worker_jobs (
           id, project_id, task_title, role_label, agent_id, model_id,
           worktree_mode, spec_md, status, result_summary,
           created_at, updated_at, finished_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "job-oversize-synth",
        project.id,
        "超长自动合成报告任务",
        "QA Engineer",
        "opencode2",
        "gemini-4",
        "isolated_worktree",
        "验证超长 bullet 不会触发 400 字符 Zod 崩溃",
        "done",
        `## 最终效果\n- ${longLine460}\n\n## 风险与后续\n- ${longLine460}`,
        now - 20_000,
        now - 10_000,
        now - 10_000,
      );

    server.db
      .prepare(
        `INSERT INTO task_reports (
           task_id, project_id, title, role_label, source,
           executive_summary, decisions_json, technical_choices_json,
           architecture_json, implementation_json, outcome_json,
           process_artifacts_json, wiki_docs_updated_json, report_md_path,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "job-oversize-persisted",
        project.id,
        "历史超长持久化报告任务",
        "Tech Architect",
        "structured",
        "摘要",
        JSON.stringify([
          {
            title: "历史决策",
            decision: "采用稳健方案",
            rationale: "稳定",
            alternatives: [longLine460],
            owner: "worker",
          },
        ]),
        JSON.stringify([
          {
            topic: "历史选型",
            chosen: "方案 A",
            alternatives: [longLine460],
            rationale: "综合最优",
          },
        ]),
        JSON.stringify({
          overview: "架构说明",
          modules: [],
          dataFlow: "",
          boundaries: [longLine460],
        }),
        JSON.stringify({
          approach: "实施说明",
          steps: [longLine460.repeat(2)],
          changedFiles: [],
        }),
        JSON.stringify({
          achieved: "已上线",
          metrics: [longLine460],
          verification: "通过",
          risksOrFollowups: [longLine460],
        }),
        JSON.stringify([]),
        JSON.stringify([]),
        null,
        now - 15_000,
        now - 5_000,
      );

    const listRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/task-reports`,
      headers: { cookie },
    });
    expect(listRes.statusCode).toBe(200);
    const listBody = listRes.json() as {
      summary: { totalTasks: number };
      reports: Array<{
        taskId: string;
        outcome: { metrics: string[]; risksOrFollowups: string[] };
        architecture: { boundaries: string[] };
      }>;
    };
    expect(listBody.summary.totalTasks).toBe(2);
    expect(listBody.reports).toHaveLength(2);
    const synth = listBody.reports.find((r) => r.taskId === "job-oversize-synth");
    const persisted = listBody.reports.find((r) => r.taskId === "job-oversize-persisted");
    expect(synth?.outcome.metrics[0]?.length).toBeLessThanOrEqual(400);
    expect(persisted?.outcome.metrics[0]?.length).toBeLessThanOrEqual(400);
    expect(persisted?.architecture.boundaries[0]?.length).toBeLessThanOrEqual(400);
  });

  it("5. supports typed task reports across art/design/bugfix/research/qa, type filtering, domain highlights, synthesis, and type switching", async () => {
    const workspace = createTempDir("gs-typed-reports-ws-");
    seedLegacyImportedWorkspace(workspace);
    const tinyPng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
      "base64",
    );
    fs.mkdirSync(path.join(workspace, "artifacts/vfx"), { recursive: true });
    fs.writeFileSync(path.join(workspace, "artifacts/vfx/boss-slash.png"), tinyPng);

    const { server, cookie } = await setupServer();
    const projRes = await server.app.inject({
      method: "POST",
      url: "/api/dispatch/projects",
      headers: { cookie },
      payload: {
        name: "TypedReportsGame",
        idea: "测试任务报告类型化存储、筛选、合成与差异化渲染",
        localPath: workspace,
        autoStart: false,
      },
    });
    expect(projRes.statusCode).toBe(201);
    const { project } = projRes.json() as { project: { id: string } };
    const now = Date.now();

    const insertJob = server.db.prepare(
      `INSERT INTO orca_worker_jobs (
         id, project_id, task_title, role_label, task_type, agent_id, model_id,
         worktree_mode, spec_md, status, result_summary,
         created_at, updated_at, finished_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    insertJob.run(
      "job-art-1",
      project.id,
      "Boss 蓄力斩击粒子与音效制作",
      "VFX Artist",
      "art_audio",
      "codex",
      "gpt-5",
      "isolated_worktree",
      "制作 Boss 斩击粒子特效并输出 6 宫格预览图",
      "done",
      "已输出粒子特效预览图。",
      now - 50_000,
      now - 10_000,
      now - 10_000,
    );
    insertJob.run(
      "job-design-1",
      project.id,
      "核心体力和抽卡保底系统策划案",
      "System Designer",
      "design",
      "claude",
      "claude-sonnet-4-6",
      "serial_shared",
      "编写体力与抽卡保底策划",
      "done",
      "已完成策划。",
      now - 45_000,
      now - 9_000,
      now - 9_000,
    );
    insertJob.run(
      "job-bug-synth-1",
      project.id,
      "修复任务切换时报告编辑草稿未清空的问题",
      "Bug Fix Engineer",
      "coding",
      "opencode",
      "gemini-4",
      "isolated_worktree",
      "修复任务切换草稿串联",
      "done",
      [
        "## 问题现象",
        "编辑 A 任务报告后点击 B 任务，编辑器仍保留 A 的草稿。",
        "",
        "## 根因定位",
        "切换 taskId 时仅更新了 targetId，未重置 draft 状态。",
        "",
        "## 修复实施方案",
        "- 在 handleSelectTask 与 effect 中同步清空 draft 并退出编辑态",
        "",
        "## 回归验证",
        "- Vitest 单测与 Playwright 验证全部通过",
      ].join("\n"),
      now - 40_000,
      now - 8_000,
      now - 8_000,
    );
    insertJob.run(
      "job-research-1",
      project.id,
      "Web 游戏音效方案对比调研",
      "Audio Researcher",
      "design",
      "antigravity",
      "gemini",
      "serial_shared",
      "调研打击音效实现方案",
      "done",
      "完成对比调研。",
      now - 35_000,
      now - 7_000,
      now - 7_000,
    );
    insertJob.run(
      "job-qa-1",
      project.id,
      "v0.4.15 实机盲审与回归验收",
      "QA Auditor",
      "qa_verify",
      "claude",
      "claude-sonnet-4-6",
      "serial_shared",
      "独立盲审验证",
      "done",
      "完成独立盲审。",
      now - 30_000,
      now - 6_000,
      now - 6_000,
    );

    // 提交美术类型报告（无技术选型/架构设计，也应满 4/4）
    const putArt = await server.app.inject({
      method: "PUT",
      url: `/api/projects/${project.id}/task-reports/job-art-1`,
      headers: { cookie },
      payload: {
        reportType: "art_asset",
        executiveSummary: "交付 Boss 蓄力斩击粒子与 6 宫格暗亮对比预览",
        typedData: {
          artAudio: {
            creativeDirection: "冷青主锋搭配高对比琥珀残影",
            styleRationale: "贴合赛博水墨暗调场景，保证 0.3s 蓄力前摇清晰可读",
            assetSpecs: [
              {
                name: "Boss 斩击特效",
                assetType: "vfx",
                path: "artifacts/vfx/boss-slash.png",
                specs: "Particle <= 120, 60fps 稳定",
                notes: "暗/亮双底无过曝",
              },
            ],
            productionPipeline: "程序化噪声贴图 + URP Shader + 序列帧导出",
            engineIntegrationNotes: "挂载至 weapon_tip 骨骼节点",
            reviewChecklist: ["6 宫格连拍无裁切", "暗亮双底均清晰可见"],
          },
        },
        outcome: {
          achieved: "美术资产一次过审入库",
          verification: "Playwright 实机预览确认清晰",
        },
        processArtifactPaths: ["artifacts/vfx/boss-slash.png"],
      },
    });
    expect(putArt.statusCode).toBe(200);
    const artBody = putArt.json() as {
      report: {
        reportType: string;
        completeness: { score: number; total: number; missingSections: string[] };
        markdownContent: string;
      };
    };
    expect(artBody.report.reportType).toBe("art_asset");
    expect(artBody.report.completeness.score).toBe(4);
    expect(artBody.report.completeness.total).toBe(4);
    expect(artBody.report.completeness.missingSections).toEqual([]);
    expect(artBody.report.markdownContent).toContain("风格方向与创作依据");
    expect(artBody.report.markdownContent).toContain("视听资产规格清单");
    expect(artBody.report.markdownContent).not.toContain("整体架构设计");

    // 提交策划、调研与 QA 报告
    await server.app.inject({
      method: "PUT",
      url: `/api/projects/${project.id}/task-reports/job-design-1`,
      headers: { cookie },
      payload: {
        reportType: "game_design",
        executiveSummary: "锁定 90 抽大保底与 6 分钟一点体力恢复规则",
        decisions: [
          {
            title: "保底阈值设定",
            decision: "采用 80 抽小保底 + 160 抽必中",
            rationale: "兼顾零氪首周体验与中氪预期",
            owner: "producer",
          },
        ],
        typedData: {
          design: {
            designGoals: ["确保首周即可完成首次十连验证"],
            coreMechanics: "体力随时间恢复，抽卡采用递增概率软保底。",
            balanceAndFormulas: "第 70 抽起每抽概率 +6%",
            requirementStates: [
              { item: "保底继承跨池", state: "locked", note: "制作人拍板" },
              { item: "月卡每日返还", state: "assumption", note: "待经济仿真复核" },
            ],
            playerFlowOrScenarios: ["日常体力消耗 -> 副本掉落 -> 卡池抽取"],
            openQuestions: ["限定皮肤是否计入保底积分？"],
          },
        },
        wikiDocsUpdated: ["docs/design/gamestudio-product-plan.md"],
        outcome: { achieved: "策划案已固化进 Wiki", verification: "GDD 结构校验通过" },
      },
    });

    await server.app.inject({
      method: "PUT",
      url: `/api/projects/${project.id}/task-reports/job-research-1`,
      headers: { cookie },
      payload: {
        reportType: "research_evaluation",
        executiveSummary: "推荐 UI 与打击音效采用程序化 Web Audio 合成",
        typedData: {
          research: {
            researchQuestions: ["如何零体积依赖播放清脆打击音效？"],
            methodology: "对比预烘 WAV、外部音效库与 Web Audio 程序化合成",
            findings: [
              { claim: "Web Audio 支持毫秒级变调且零资源体积", evidence: "实测包体 0KB", confidence: "verified" },
            ],
            optionsComparison: [
              { option: "Web Audio 程序化合成", pros: ["零包体", "高可调"], cons: ["写实人声弱"], verdict: "recommended" },
              { option: "整包 WAV 内嵌", pros: ["音色直观"], cons: ["包体增重 12MB"], verdict: "rejected" },
            ],
            recommendation: "UI 与短打击音效走 Web Audio，长 BGM 走压缩 OGG",
            nextActions: ["封装轻量音频合成器模块"],
          },
        },
        outcome: { achieved: "调研结论已对齐", verification: "实机音质对比完成" },
      },
    });

    await server.app.inject({
      method: "PUT",
      url: `/api/projects/${project.id}/task-reports/job-qa-1`,
      headers: { cookie },
      payload: {
        reportType: "qa_verification",
        executiveSummary: "全量测试通过，仅遗留 1 项 P2 文案微调，建议有条件放行",
        typedData: {
          qa: {
            verdict: "conditional_pass",
            testScope: "服务端 API 与 Web 1360x860 双主题实机验收",
            testMatrix: [
              { area: "任务报告列表筛选", method: "Playwright", result: "pass", evidence: "0 console errors" },
            ],
            defects: [
              { severity: "p2", title: "长英文路径换行微调", detail: "极窄抽屉下折行", status: "open" },
            ],
            coverageSummary: "核心路径 100% 实机覆盖",
          },
        },
        outcome: { achieved: "达到合入标准", verification: "Playwright 实机验证通过" },
      },
    });

    // 校验全量列表、类型统计与自动合成的缺陷报告
    const listRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/task-reports`,
      headers: { cookie },
    });
    expect(listRes.statusCode).toBe(200);
    const listBody = listRes.json() as {
      summary: {
        totalTasks: number;
        reportTypeCounts: Record<string, number>;
        recentVisualDeliverables: Array<{ taskId: string; reportType: string }>;
        recentDesignAndResearchHighlights: Array<{ taskId: string; reportType: string }>;
        recentQaAndBugfixHighlights: Array<{ taskId: string; reportType: string }>;
      };
      reports: Array<{
        taskId: string;
        reportType: string;
        reportTypeInferred: boolean;
        typedData: { bugfix?: { rootCause: string } };
        markdownContent: string;
        completeness: { score: number; total: number };
      }>;
    };

    expect(listBody.summary.totalTasks).toBe(5);
    expect(listBody.summary.reportTypeCounts.art_asset).toBe(1);
    expect(listBody.summary.reportTypeCounts.game_design).toBe(1);
    expect(listBody.summary.reportTypeCounts.research_evaluation).toBe(1);
    expect(listBody.summary.reportTypeCounts.qa_verification).toBe(1);
    expect(listBody.summary.reportTypeCounts.bugfix_investigation).toBe(1);

    expect(listBody.summary.recentVisualDeliverables.some((i) => i.taskId === "job-art-1")).toBe(true);
    expect(listBody.summary.recentDesignAndResearchHighlights.length).toBeGreaterThanOrEqual(2);
    expect(listBody.summary.recentQaAndBugfixHighlights.length).toBeGreaterThanOrEqual(2);

    const synthBug = listBody.reports.find((r) => r.taskId === "job-bug-synth-1");
    expect(synthBug?.reportType).toBe("bugfix_investigation");
    expect(synthBug?.reportTypeInferred).toBe(true);
    expect(synthBug?.typedData.bugfix?.rootCause).toContain("draft");
    expect(synthBug?.markdownContent).toContain("根因定位");
    expect(synthBug?.completeness.total).toBe(4);

    // 按 ?reportType=art_asset 筛选
    const filteredRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/task-reports?reportType=art_asset`,
      headers: { cookie },
    });
    expect(filteredRes.statusCode).toBe(200);
    const filteredBody = filteredRes.json() as { reports: Array<{ taskId: string }> };
    expect(filteredBody.reports.map((r) => r.taskId)).toEqual(["job-art-1"]);

    // 切换报告类型（art_asset -> ui_ux_craft）并保留通用字段无损
    const switchRes = await server.app.inject({
      method: "PUT",
      url: `/api/projects/${project.id}/task-reports/job-art-1`,
      headers: { cookie },
      payload: {
        reportType: "ui_ux_craft",
        executiveSummary: "切换为界面与交互报告，保留原验收摘要",
        typedData: {
          uiUx: {
            visualDirection: "冷青与琥珀高亮卡片",
            interactionChanges: [
              {
                area: "特效预览弹窗",
                before: "仅静态文本路径",
                after: "支持暗亮双底并排预览",
                rationale: "直观检验边缘发光是否过曝",
              },
            ],
            responsiveAndThemeChecks: ["Light/Dark 双主题 0 溢出"],
          },
        },
        outcome: { achieved: "美术资产一次过审入库", verification: "Playwright 实机预览确认清晰" },
      },
    });
    expect(switchRes.statusCode).toBe(200);
    const switchedBody = switchRes.json() as {
      report: {
        reportType: string;
        outcome: { achieved: string };
        typedData: { uiUx?: { interactionChanges: Array<{ area: string }> } };
      };
    };
    expect(switchedBody.report.reportType).toBe("ui_ux_craft");
    expect(switchedBody.report.outcome.achieved).toBe("美术资产一次过审入库");
    expect(switchedBody.report.typedData.uiUx?.interactionChanges[0]?.area).toBe("特效预览弹窗");
  });

  it("6. links task reports to work items automatically, supports workItemId/unlinkedOnly filters, and promotes ExplorePlan with doc_type gdd", async () => {
    const workspace = createTempDir("gs-wiki-v8-link-");
    const { server, cookie } = await setupServer();

    const projRes = await server.app.inject({
      method: "POST",
      url: "/api/dispatch/projects",
      headers: { cookie },
      payload: {
        name: "ReportLinkGame",
        idea: "验证报告与工作项自动建链",
        localPath: workspace,
        autoStart: false,
      },
    });
    expect(projRes.statusCode).toBe(201);
    const project = projRes.json().project as { id: string };

    const wiRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${project.id}/work-items`,
      headers: { cookie },
      payload: { title: "战斗反馈调优", progressMode: "auto_tickets" },
    });
    expect(wiRes.statusCode).toBe(201);
    const wi = wiRes.json().item as { id: string; number: number; title: string };
    const now = Date.now();

    server.db
      .prepare(
        `INSERT INTO scheduling_tickets (
           id, project_id, item_id, title, mandate, role_label, status, workspace_mode,
           provider_id, created_at, updated_at
         ) VALUES
           ('tkt-linked-rep', ?, ?, '连击报告工单', '输出报告', '开发', 'merged', 'isolated_worktree', 'antigravity', ?, ?),
           ('tkt-orphan-rep', ?, NULL, '孤立报告工单', '输出报告', '开发', 'merged', 'isolated_worktree', 'antigravity', ?, ?)`,
      )
      .run(project.id, wi.id, now, now, project.id, now, now);
    server.db
      .prepare(
        `INSERT INTO orca_worker_jobs (
           id, project_id, orca_environment, task_title, role_label, agent_id,
           worktree_mode, spec_md, depends_on_job_ids_json, attempt_no, status,
           item_id, created_at, updated_at, finished_at
         ) VALUES
           ('tkt-linked-rep', ?, 'local', '连击报告工单', '开发', 'antigravity', 'isolated_worktree', '输出报告', '[]', 1, 'done', ?, ?, ?, ?),
           ('tkt-orphan-rep', ?, 'local', '孤立报告工单', '开发', 'antigravity', 'isolated_worktree', '输出报告', '[]', 1, 'done', NULL, ?, ?, ?)`,
      )
      .run(project.id, wi.id, now, now, now, project.id, now, now, now);

    // Upsert structured report for linked ticket -> auto-inserts work_item_links(kind='task_report')
    const putLinked = await server.app.inject({
      method: "PUT",
      url: `/api/projects/${project.id}/task-reports/tkt-linked-rep`,
      headers: { cookie },
      payload: { executiveSummary: "已绑定工作项报告" },
    });
    expect(putLinked.statusCode).toBe(200);
    const linkedReport = putLinked.json().report;
    expect(linkedReport.workItemId).toBe(wi.id);
    expect(linkedReport.workItemIds).toEqual([wi.id]);
    expect(linkedReport.workItemNumber).toBe(wi.number);
    expect(linkedReport.workItemTitle).toBe("战斗反馈调优");

    const linkRow = server.db
      .prepare(
        `SELECT kind, ref FROM work_item_links WHERE item_id = ? AND kind = 'task_report' AND ref = 'tkt-linked-rep'`,
      )
      .get(wi.id) as { kind: string; ref: string } | undefined;
    expect(linkRow).toEqual({ kind: "task_report", ref: "tkt-linked-rep" });

    // Query with ?workItemId and ?unlinkedOnly=true/false
    const byWiRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/task-reports?workItemId=${wi.id}`,
      headers: { cookie },
    });
    expect(byWiRes.json().reports.map((r: { taskId: string }) => r.taskId)).toEqual(["tkt-linked-rep"]);

    const unlinkedRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/task-reports?unlinkedOnly=true`,
      headers: { cookie },
    });
    expect(unlinkedRes.json().reports.map((r: { taskId: string }) => r.taskId)).toEqual(["tkt-orphan-rep"]);

    const allRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/task-reports?unlinkedOnly=false`,
      headers: { cookie },
    });
    expect(allRes.json().reports).toHaveLength(2);
    expect(allRes.json().summary.coveragePercent).toBe(50);

    // Promote explore plan to Wiki -> must emit valid doc_type: gdd
    const planId = "plan-v8-gdd";
    server.db
      .prepare(
        `INSERT INTO explore_plans (
           id, project_id, status, lane, title, summary, plan_json, expanded_ticket_ids_json, created_at, updated_at
         ) VALUES (?, ?, 'ready', 'L3_tech_explore', '连击机制草案', '核心循环构想', ?, '[]', ?, ?)`,
      )
      .run(
        planId,
        project.id,
        JSON.stringify({
          id: planId,
          projectId: project.id,
          status: "ready",
          lane: "L3_tech_explore",
          title: "连击机制草案",
          summary: "核心循环构想",
          proposalMd: "详细说明",
          goals: [],
          nonGoals: [],
          lockedDecisions: [],
          defaultAssumptions: [],
          openQuestions: [],
          acceptanceCriteria: [],
          visualAnchorRefs: [],
          tasks: [],
          revisions: [],
          expandedTicketIds: [],
          createdAt: now,
          updatedAt: now,
        }),
        now,
        now,
      );
    const savePlanRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${project.id}/explore/plans/${planId}/save`,
      headers: { cookie },
      payload: { promoteToWiki: true },
    });
    expect(savePlanRes.statusCode).toBe(200);
    const artifactRelPath = savePlanRes.json().artifactPath as string;
    const savedMd = fs.readFileSync(path.join(workspace, artifactRelPath), "utf8");
    expect(savedMd).toContain("doc_type: gdd");
    expect(savedMd).not.toContain("doc_type: design");
  });
});
