import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { STUDIO_GLOBAL_SCOPE_ID } from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { buildCoordinatorHistoryContext } from "../src/scheduling/handoff-context.js";
import { FakeAcpDriver, callMcpTool } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function initGitRepo(dir: string, title: string): void {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, ["init", "-q", "-b", "main"]);
  git(dir, ["config", "user.email", "test@gamestudio.local"]);
  git(dir, ["config", "user.name", "Test"]);
  fs.writeFileSync(path.join(dir, "README.md"), `# ${title}\n`, "utf8");
  fs.mkdirSync(path.join(dir, ".gamestudio"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, ".gamestudio", "gate.json"),
    JSON.stringify({
      commands: [{ name: "quick", command: "node -e 'process.exit(0)'" }],
    }),
    "utf8",
  );
  fs.mkdirSync(path.join(dir, "docs", "_ledger"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "docs", "_ledger", "CONSTRAINTS.md"),
    `# ${title} Constraints\n- Keep tests green\n`,
    "utf8",
  );
  fs.writeFileSync(
    path.join(dir, "docs", "_ledger", "STATE_DIGEST.md"),
    `# ${title} Digest\n- Ready\n`,
    "utf8",
  );
  git(dir, ["add", "."]);
  git(dir, ["commit", "-q", "-m", "init"]);
}

describe("Global Coordinator Complete Toolset, Phantom Reply Prevention & Session Recovery (TDD)", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function setupServer(
    fakeDriver = new FakeAcpDriver(),
    opts: { withInitialProjects?: boolean } = { withInitialProjects: true },
  ) {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-global-tools-"));
    const dataDir = path.join(tmpRoot, "data");
    const config = loadServerConfig({
      ...process.env,
      STUDIO_DATA_DIR: dataDir,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "test-password-123",
      STUDIO_TOKEN_SECRET: "global-tools-test-secret-0123456789",
    });

    const server = await buildServer(config, { runtimeDriver: fakeDriver });
    const httpBase = await server.app.listen({ port: 0, host: "127.0.0.1" });
    cleanups.push(async () => {
      await server.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    });

    const loginRes = await fetch(`${httpBase}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "admin",
        password: "test-password-123",
        clientMode: "app",
      }),
    });
    expect(loginRes.status).toBe(200);
    const cookie = loginRes.headers.get("set-cookie")?.split(";")[0] ?? "";

    let projectA: { id: string; name: string; slug: string } | null = null;
    if (opts.withInitialProjects !== false) {
      const repoA = path.join(tmpRoot, "project-alpha");
      initGitRepo(repoA, "ProjectAlpha");
      const res = await fetch(`${httpBase}/api/dispatch/projects`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          name: "ProjectAlpha",
          idea: "Alpha workspace",
          engineType: "web",
          localPath: repoA,
          autoStart: false,
        }),
      });
      expect(res.status).toBe(201);
      projectA = ((await res.json()) as { project: { id: string; name: string; slug: string } }).project;
    }

    return { server, fakeDriver, httpBase, cookie, projectA, tmpRoot, dataDir };
  }

  it("exposes all 15 global coordinator tools, blocks phantom replies on rejected routes, and auto-recovers from Unknown tool errors", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { server, httpBase, cookie, projectA } = await setupServer(fakeDriver);

    let listedTools: string[] = [];
    let phantomRouteRes: Record<string, unknown> | null = null;
    let projectPhantomRouteRes: Record<string, unknown> | null = null;
    let turnAttempt = 0;

    fakeDriver.onCoordinatorTurn = async ({ projectId, prompt, mcpHttpUrl, onUpdate }) => {
      const triggerMatch = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const triggerId = triggerMatch?.[1] ?? "trg-1";

      if (projectId !== STUDIO_GLOBAL_SCOPE_ID) {
        // Verify project coord_route phantom reply guard too
        projectPhantomRouteRes = (await callMcpTool(mcpHttpUrl!, "coord_route", {
          decisions: [
            {
              kind: "attach",
              triggerId,
              ticketId: "tkt-nonexistent",
              note: "补充约束",
            },
          ],
          replyText: "虚假项目回复：已并入工单",
        })) as Record<string, unknown>;
        return;
      }

      turnAttempt += 1;
      if (turnAttempt === 1) {
        // Simulate Unknown tool error in Turn 1 without acting -> orchestrator must invalidate warm session and retry
        onUpdate?.({
          sessionId: "coord-__studio_global__",
          type: "tool_call_update",
          raw: {
            update: {
              sessionUpdate: "tool_call_update",
              title: "execute",
              status: "completed",
              content: [
                {
                  type: "content",
                  content: {
                    type: "text",
                    text: "Error: Unknown tool 'gs-global-coordinator.global_coord_route'",
                  },
                },
              ],
            },
          },
        });
        return "协调器工具不可用，无法派单";
      }

      // Retry turn (fresh session): inspect tools/list, verify F3 phantom reply guard, then succeed
      const listToolsRes = await fetch(mcpHttpUrl!, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      });
      const listJson = (await listToolsRes.json()) as {
        result: { tools: Array<{ name: string }> };
      };
      listedTools = listJson.result.tools.map((t) => t.name);

      expect(prompt).toContain("tools.gsglobal.");
      expect(prompt).not.toContain('tools["gs-global_coordinator"]');

      phantomRouteRes = (await callMcpTool(mcpHttpUrl!, "global_coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            projectId: "nonexistent-project-id",
            title: "无效项目测试",
            mandate: "制作人诉求：测试不存在项目拒单。具体技术方案由 Worker 自主设计。",
          },
        ],
        replyText: "虚假成功回复：已派单至不存在项目",
      })) as Record<string, unknown>;

      // Now submit valid route
      const okRoute = (await callMcpTool(mcpHttpUrl!, "global_coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            projectId: projectA!.id,
            title: "验证工具修复",
            mandate: "制作人诉求：验证全局总控工具恢复。具体技术方案由 Worker 自主设计。",
          },
        ],
        replyText: "已派发验证工单至 ProjectAlpha。",
      })) as { results: Array<{ accepted: boolean }> };
      expect(okRoute.results[0]?.accepted).toBe(true);
    };

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl }) => {
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "验证完成",
      });
    };

    const sendRes = await fetch(`${httpBase}/api/dispatch/global/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        text: "让 ProjectAlpha 验证一下工具恢复",
        targetProjectIds: [projectA!.id],
      }),
    });
    expect(sendRes.status).toBe(202);

    await vi.waitFor(
      () => {
        expect(turnAttempt).toBe(2);
        expect(phantomRouteRes).not.toBeNull();
      },
      { timeout: 8000 },
    );

    expect(fakeDriver.invalidatedCoordinators).toContain(STUDIO_GLOBAL_SCOPE_ID);
    expect(listedTools).toEqual(
      expect.arrayContaining([
        "global_coord_list_projects",
        "global_coord_list_tickets",
        "global_coord_get_project_digest",
        "global_coord_get_ticket_report",
        "global_coord_get_studio_health",
        "global_coord_list_capabilities",
        "global_coord_read_history",
        "global_coord_create_project",
        "global_coord_update_project_status",
        "global_coord_route",
        "global_coord_note",
        "global_coord_retry_ticket",
        "global_coord_request_status",
        "global_coord_ask_user",
        "global_coord_reply",
        "global_coord_list_member_templates",
        "global_coord_add_project_member",
        "global_coord_bootstrap_team",
      ]),
    );
    expect(listedTools).toHaveLength(18);

    // F3 phantom reply guard assertions
    expect(phantomRouteRes?.allRejected).toBe(true);
    expect(phantomRouteRes?.replied).toBe(false);

    const gsRes = await fetch(`${httpBase}/api/dispatch/global`, {
      headers: { Cookie: cookie },
    });
    const gsJson = (await gsRes.json()) as {
      messages: Array<{ contentMd: string }>;
    };
    expect(
      gsJson.messages.some((m) => m.contentMd.includes("虚假成功回复")),
    ).toBe(false);
    expect(
      gsJson.messages.some((m) => m.contentMd.includes("已派发验证工单至 ProjectAlpha")),
    ).toBe(true);
    expect(
      gsJson.messages.some((m) => m.contentMd.includes("协调器工具不可用")),
    ).toBe(false);

    // Also test project coord_route phantom reply guard
    await fetch(`${httpBase}/api/projects/${projectA!.id}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "测试项目路由拒单不发假回复" }),
    });
    await vi.waitFor(() => {
      expect(projectPhantomRouteRes).not.toBeNull();
    }, { timeout: 5000 });
    expect(projectPhantomRouteRes?.allRejected).toBe(true);
    expect(projectPhantomRouteRes?.replied).toBe(false);
    const projDispatch = (await (
      await fetch(`${httpBase}/api/projects/${projectA!.id}/dispatch`, {
        headers: { Cookie: cookie },
      })
    ).json()) as { messages: Array<{ contentMd: string }> };
    expect(
      projDispatch.messages.some((m) => m.contentMd.includes("虚假项目回复")),
    ).toBe(false);

    // Verify silent non-acting turn invalidates warm coordinator session so next turn never reuses poisoned session
    const prevInvalidations = fakeDriver.invalidatedCoordinators.length;
    fakeDriver.onCoordinatorTurn = async ({ projectId }) => {
      if (projectId === STUDIO_GLOBAL_SCOPE_ID) {
        return "（未调工具直接回复）";
      }
    };
    await fetch(`${httpBase}/api/dispatch/global/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "空回复触发防污染失效" }),
    });
    await vi.waitFor(() => {
      expect(fakeDriver.invalidatedCoordinators.length).toBeGreaterThan(prevInvalidations);
    }, { timeout: 5000 });
    expect(server.schedulingOrchestrator.engine.listAllTickets().length).toBeGreaterThanOrEqual(1);
  }, 15_000);

  it("supports global_coord_create_project (managed + same-turn route + boundary audit + confirmation card flow)", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { server, httpBase, cookie, tmpRoot } = await setupServer(fakeDriver, {
      withInitialProjects: false,
    });

    let createdProjectId = "";
    let boundaryRejected = "";
    let workerStartedOnNewProject = false;

    fakeDriver.onCoordinatorTurn = async ({ projectId, prompt, mcpHttpUrl }) => {
      if (projectId !== STUDIO_GLOBAL_SCOPE_ID) return;
      const triggerId = /\[triggerId=([^\]]+)\]/.exec(prompt)?.[1] ?? "trg-create";

      if (!createdProjectId) {
        // Boundary violation inside idea must be rejected
        try {
          await callMcpTool(mcpHttpUrl!, "global_coord_create_project", {
            name: "越界项目",
            idea: "架构思路：客户端 -> Relay 网关 -> 本地服务。",
            triggerId,
          });
        } catch (err) {
          boundaryRejected = err instanceof Error ? err.message : String(err);
        }

        // Create managed new Web project in 0-project studio
        const created = (await callMcpTool(mcpHttpUrl!, "global_coord_create_project", {
          name: "星尘方块",
          idea: "一款极简森林主题休闲消除游戏",
          engineType: "web",
          genre: "puzzle",
          triggerId,
        })) as { created: boolean; projectId: string; slug: string };
        expect(created.created).toBe(true);
        expect(created.projectId).toBeTruthy();
        createdProjectId = created.projectId;

        // Immediately route a Worker ticket to the newly created project in the SAME turn
        const routeRes = (await callMcpTool(mcpHttpUrl!, "global_coord_route", {
          decisions: [
            {
              kind: "accept",
              triggerId,
              projectId: created.projectId,
              title: "星尘方块立项调研与核心玩法原型",
              mandate:
                "制作人诉求：新建极简森林主题休闲消除游戏「星尘方块」并启动立项原型。具体技术方案由 Worker 自主设计。",
              roleLabel: "全栈游戏研发",
              taskType: "coding",
            },
          ],
          replyText: "已创建新项目「星尘方块」并派发立项原型工单。",
        })) as { results: Array<{ accepted: boolean; ticketId?: string }> };
        expect(routeRes.results[0]?.accepted).toBe(true);
        return;
      }

      // Turn 2: importing localPath triggers confirmation card instead of immediate disk touch
      const importRes = (await callMcpTool(mcpHttpUrl!, "global_coord_create_project", {
        name: "本地导入工程",
        idea: "导入现有本地游戏目录",
        engineType: "custom",
        localPath: path.join(tmpRoot, "local-import-dir"),
        triggerId,
      })) as { created: boolean; needsConfirmation: boolean; messageId: string };
      expect(importRes.created).toBe(false);
      expect(importRes.needsConfirmation).toBe(true);
    };

    fakeDriver.onWorkerSession = async ({ ticketId, mcpHttpUrl }) => {
      if (
        ticketId &&
        server.schedulingOrchestrator.engine.getTicket(ticketId)?.projectId ===
          createdProjectId
      ) {
        workerStartedOnNewProject = true;
      }
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "新项目初始化与立项验证完成",
      });
    };

    // 1. Create managed project + immediate Worker dispatch from 0-project studio
    await fetch(`${httpBase}/api/dispatch/global/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        text: "帮我新建一个叫星尘方块的 Web 休闲消除游戏项目，并马上启动立项原型",
      }),
    });

    await vi.waitFor(
      () => {
        expect(createdProjectId).toBeTruthy();
        expect(workerStartedOnNewProject).toBe(true);
      },
      { timeout: 8000 },
    );
    expect(boundaryRejected).toContain("COORDINATOR_BOUNDARY_VIOLATION");

    const projectsRes = (await (
      await fetch(`${httpBase}/api/projects`, { headers: { Cookie: cookie } })
    ).json()) as { projects: Array<{ id: string; name: string }> };
    expect(projectsRes.projects.some((p) => p.id === createdProjectId && p.name === "星尘方块")).toBe(
      true,
    );

    const globalMsgs1 = (await (
      await fetch(`${httpBase}/api/dispatch/global`, { headers: { Cookie: cookie } })
    ).json()) as {
      messages: Array<{ payload?: { createdProject?: { id: string; name: string } } }>;
    };
    expect(
      globalMsgs1.messages.some((m) => m.payload?.createdProject?.id === createdProjectId),
    ).toBe(true);

    // 2. Request local import -> confirmation card -> resolve creates project deterministically
    await fetch(`${httpBase}/api/dispatch/global/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "把本地目录 local-import-dir 导入为新项目" }),
    });

    let confirmCardId = "";
    await vi.waitFor(async () => {
      const gs = (await (
        await fetch(`${httpBase}/api/dispatch/global`, { headers: { Cookie: cookie } })
      ).json()) as {
        messages: Array<{
          id: string;
          kind: string;
          status: string;
          payload?: { decisionKind?: string };
        }>;
      };
      const card = gs.messages.find(
        (m) =>
          m.kind === "decision_card" &&
          m.status === "pending_decision" &&
          m.payload?.decisionKind === "create_project_confirm",
      );
      expect(card).toBeDefined();
      confirmCardId = card!.id;
    }, { timeout: 6000 });

    const resolveRes = await fetch(
      `${httpBase}/api/dispatch/global/decisions/${confirmCardId}/resolve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ choice: "确认创建项目" }),
      },
    );
    expect(resolveRes.status).toBe(200);

    const projectsAfterConfirm = (await (
      await fetch(`${httpBase}/api/projects`, { headers: { Cookie: cookie } })
    ).json()) as { projects: Array<{ name: string }> };
    expect(projectsAfterConfirm.projects.some((p) => p.name === "本地导入工程")).toBe(true);
  }, 15_000);

  it("enforces RBAC project_manage for project creation/status and executes all operational & read-only global tools + /projects fast path", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { server, httpBase, cookie, projectA } = await setupServer(fakeDriver);

    // 1. Create scoped collaborator WITHOUT project_manage permission
    const userRes = await fetch(`${httpBase}/api/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        username: "collab_no_manage",
        displayName: "受限协作成员",
        password: "collab-password-123",
        preset: "collaborator",
        allProjects: false,
        projectAccess: [{ projectId: projectA!.id }],
        mustChangePassword: false,
      }),
    });
    expect(userRes.status).toBe(201);
    const collabLogin = await fetch(`${httpBase}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "collab_no_manage",
        password: "collab-password-123",
      }),
    });
    const collabCookie = collabLogin.headers.get("set-cookie")?.split(";")[0] ?? "";

    let collabCreateErr = "";
    let collabStatusErr = "";
    fakeDriver.onCoordinatorTurn = async ({ projectId, mcpHttpUrl }) => {
      if (projectId !== STUDIO_GLOBAL_SCOPE_ID) return;
      try {
        await callMcpTool(mcpHttpUrl!, "global_coord_create_project", {
          name: "越权建项",
          idea: "无权限测试",
        });
      } catch (err) {
        collabCreateErr = err instanceof Error ? err.message : String(err);
      }
      try {
        await callMcpTool(mcpHttpUrl!, "global_coord_update_project_status", {
          projectId: projectA!.id,
          status: "paused",
        });
      } catch (err) {
        collabStatusErr = err instanceof Error ? err.message : String(err);
      }
      await callMcpTool(mcpHttpUrl!, "global_coord_reply", { text: "权限校验完成。" });
    };

    await fetch(`${httpBase}/api/dispatch/global/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: collabCookie },
      body: JSON.stringify({ text: "尝试无权限建项" }),
    });
    await vi.waitFor(() => {
      expect(collabCreateErr).toContain("project_manage");
      expect(collabStatusErr).toContain("project_manage");
    }, { timeout: 5000 });

    // 2. Admin exercises studio health, capabilities, project status, ticket report, retry, request_status, and disambiguation defaults
    let runningTicketId = "";
    let completedTicketId = "";
    let releaseRunningWorker!: () => void;
    const runningWorkerGate = new Promise<void>((resolve) => {
      releaseRunningWorker = resolve;
    });

    let workerSeq = 0;
    fakeDriver.onWorkerSession = async ({ ticketId, mcpHttpUrl }) => {
      workerSeq += 1;
      if (workerSeq === 1) {
        completedTicketId = ticketId!;
        await callMcpTool(mcpHttpUrl!, "worker_report", {
          state: "ready",
          summary: "已交付结构化报告摘要",
          taskReport: {
            executiveSummary: "测试报告执行摘要：已验证工具集可用性。",
            decisions: [],
            technicalChoices: [],
            architecture: { overview: "N/A", modules: [], dataFlow: "N/A", boundaries: [] },
            implementation: { approach: "N/A", steps: [], changedFiles: [] },
            outcome: { achieved: "验证通过", metrics: [], verification: "passed", risksOrFollowups: [] },
          },
        });
        return;
      }
      if (workerSeq === 2) {
        runningTicketId = ticketId!;
        await runningWorkerGate;
        await callMcpTool(mcpHttpUrl!, "worker_report", {
          state: "ready",
          summary: "运行中工单最终完成",
        });
        return;
      }
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "重试后完成",
      });
    };

    let adminStep = 0;
    let adminStep2Done = false;
    let healthResult: Record<string, unknown> | null = null;
    let capsResult: Record<string, unknown> | null = null;
    let reportResult: Record<string, unknown> | null = null;
    let statusUpdateResult: Record<string, unknown> | null = null;
    let pingResult: Record<string, unknown> | null = null;
    let retryResult: Record<string, unknown> | null = null;

    fakeDriver.onCoordinatorTurn = async ({ projectId, prompt, mcpHttpUrl }) => {
      if (projectId !== STUDIO_GLOBAL_SCOPE_ID) return;
      const triggerId = /\[triggerId=([^\]]+)\]/.exec(prompt)?.[1] ?? "trg-admin";
      adminStep += 1;

      if (adminStep === 1) {
        await callMcpTool(mcpHttpUrl!, "global_coord_route", {
          decisions: [
            {
              kind: "accept",
              triggerId,
              projectId: projectA!.id,
              title: "工单1-完成产出报告",
              mandate: "具体技术方案由 Worker 自主设计。",
            },
            {
              kind: "accept",
              triggerId,
              projectId: projectA!.id,
              title: "工单2-持续运行中",
              mandate: "具体技术方案由 Worker 自主设计。",
            },
          ],
          replyText: "已派发两项测试工单。",
        });
        return;
      }

      if (adminStep === 2) {
        healthResult = (await callMcpTool(mcpHttpUrl!, "global_coord_get_studio_health", {})) as Record<
          string,
          unknown
        >;
        capsResult = (await callMcpTool(mcpHttpUrl!, "global_coord_list_capabilities", {
          limit: 10,
        })) as Record<string, unknown>;
        reportResult = (await callMcpTool(mcpHttpUrl!, "global_coord_get_ticket_report", {
          projectId: projectA!.id,
          ticketId: completedTicketId,
        })) as Record<string, unknown>;
        pingResult = (await callMcpTool(mcpHttpUrl!, "global_coord_request_status", {
          projectId: projectA!.id,
          ticketId: runningTicketId,
        })) as Record<string, unknown>;
        statusUpdateResult = (await callMcpTool(mcpHttpUrl!, "global_coord_update_project_status", {
          projectId: projectA!.id,
          status: "paused",
          reason: "测试暂停项目",
        })) as Record<string, unknown>;
        await callMcpTool(mcpHttpUrl!, "global_coord_update_project_status", {
          projectId: projectA!.id,
          status: "active",
          reason: "恢复项目",
        });

        // Stop completed/running? Let's stop running ticket cleanly and retry it!
        await callMcpTool(mcpHttpUrl!, "global_coord_route", {
          decisions: [
            {
              kind: "stop",
              triggerId,
              projectId: projectA!.id,
              ticketId: runningTicketId,
              reason: "测试重启",
            },
          ],
        });
        releaseRunningWorker();
        retryResult = (await callMcpTool(mcpHttpUrl!, "global_coord_retry_ticket", {
          projectId: projectA!.id,
          ticketId: runningTicketId,
        })) as Record<string, unknown>;

        // Disambiguation card with empty options auto-populates projects + create option
        await callMcpTool(mcpHttpUrl!, "global_coord_ask_user", {
          kind: "project_disambiguation",
          question: "请选择目标项目",
          options: [],
        });
        adminStep2Done = true;
      }
    };

    await fetch(`${httpBase}/api/dispatch/global/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        text: "为 ProjectAlpha 派发两个工单",
        targetProjectIds: [projectA!.id],
      }),
    });

    await vi.waitFor(
      () => {
        expect(completedTicketId).toBeTruthy();
        expect(runningTicketId).toBeTruthy();
        const t1 = server.schedulingOrchestrator.engine.getTicket(completedTicketId);
        expect(t1?.status).toBe("merged");
        expect(fakeDriver.workerSessions.some((w) => w.ticketId === runningTicketId)).toBe(true);
      },
      { timeout: 8000 },
    );

    await fetch(`${httpBase}/api/dispatch/global/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "巡检状态、能力、报告并测试暂停恢复与重试" }),
    });

    await vi.waitFor(
      () => {
        expect(adminStep2Done).toBe(true);
      },
      { timeout: 8000 },
    );

    expect(healthResult?.workerSlots).toBeTruthy();
    expect(Array.isArray(capsResult?.capabilities)).toBe(true);
    expect((capsResult?.capabilities as unknown[]).length).toBeGreaterThan(0);
    expect(reportResult?.executiveSummary).toContain("测试报告执行摘要");
    expect(statusUpdateResult?.status).toBe("paused");
    expect(pingResult?.asked).toBe(true);
    expect(retryResult?.ok).toBe(true);

    // Disambiguation card auto-populated accessible projects + new project option
    const gsAfter = (await (
      await fetch(`${httpBase}/api/dispatch/global`, { headers: { Cookie: cookie } })
    ).json()) as {
      messages: Array<{
        kind: string;
        status: string;
        payload?: { options?: Array<{ label: string }> };
      }>;
    };
    const disambig = gsAfter.messages.find(
      (m) => m.kind === "decision_card" && m.status === "pending_decision",
    );
    const optLabels = (disambig?.payload?.options ?? []).map((o) => o.label);
    expect(optLabels.some((l) => l.includes("ProjectAlpha"))).toBe(true);
    expect(optLabels.some((l) => l.includes("新建"))).toBe(true);

    // /projects fast-path (<1ms zero LLM calls)
    const turnsBefore = fakeDriver.coordinatorTurnCalls;
    const fastProjectsRes = await fetch(`${httpBase}/api/dispatch/global/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "/projects" }),
    });
    expect(fastProjectsRes.status).toBe(202);
    expect(fakeDriver.coordinatorTurnCalls).toBe(turnsBefore);
    const gsFast = (await (
      await fetch(`${httpBase}/api/dispatch/global`, { headers: { Cookie: cookie } })
    ).json()) as { messages: Array<{ contentMd: string }> };
    expect(gsFast.messages.some((m) => m.contentMd.includes("ProjectAlpha"))).toBe(true);
  }, 15_000);

  it("recovers full prior context across cold restarts/invalidations, tolerates dirty project args, supersedes stale decision cards, and dispatches on newly created project", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { server, httpBase, cookie } = await setupServer(fakeDriver, {
      withInitialProjects: true,
    });

    const now = Date.now();
    // Seed realistic multi-turn global history including:
    // 1) prior user exploration, 2) outdated assistant error ("没有创建项目的工具"),
    // 3) resolved decision_card containing producer freeText project spec (ForestJam / custom 3D / Bus Jam),
    // 4) a stale pending_decision card waiting for clarification.
    server.db
      .prepare(
        `INSERT INTO studio_dispatch_messages (id, role, kind, content_md, payload_json, target_project_ids_json, status, created_at)
         VALUES (?, ?, ?, ?, ?, '[]', ?, ?)`,
      )
      .run(
        "gmsg-hist-1",
        "user",
        "text",
        "帮我调研适合个人开发的休闲游戏，我想复刻 Bus Jam 并先做 1:1 复刻。",
        "{}",
        "sent",
        now - 50_000,
      );
    server.db
      .prepare(
        `INSERT INTO studio_dispatch_messages (id, role, kind, content_md, payload_json, target_project_ids_json, status, created_at)
         VALUES (?, ?, ?, ?, ?, '[]', ?, ?)`,
      )
      .run(
        "gmsg-hist-2",
        "dispatcher",
        "text",
        "当前沙箱没有创建项目的工具，无法直接新建 ForestJam 项目。",
        "{}",
        "sent",
        now - 40_000,
      );
    server.db
      .prepare(
        `INSERT INTO studio_dispatch_messages (id, role, kind, content_md, payload_json, target_project_ids_json, status, decision_choice, resolved_at, created_at)
         VALUES (?, ?, ?, ?, ?, '[]', ?, ?, ?, ?)`,
      )
      .run(
        "gmsg-hist-3",
        "dispatcher",
        "decision_card",
        "请补充项目名称、引擎与目标游戏定位",
        JSON.stringify({
          decisionKind: "clarification",
          question: "请补充项目名称、引擎与目标游戏定位",
          resolution: {
            choice: null,
            freeText:
              "名称：ForestJam，引擎：custom 3D，定位：先用 Rea 逆向解包 Bus Jam 写入详细 GDD 再 1:1 复刻。",
          },
        }),
        "resolved",
        "名称：ForestJam，引擎：custom 3D，定位：先用 Rea 逆向解包 Bus Jam 写入详细 GDD 再 1:1 复刻。",
        now - 30_000,
        now - 35_000,
      );
    server.db
      .prepare(
        `INSERT INTO studio_dispatch_messages (id, role, kind, content_md, payload_json, target_project_ids_json, status, created_at)
         VALUES (?, ?, ?, ?, ?, '[]', ?, ?)`,
      )
      .run(
        "gmsg-hist-pending",
        "dispatcher",
        "decision_card",
        "之前未能创建项目，请再次确认项目名称和想法",
        JSON.stringify({
          decisionKind: "clarification",
          question: "之前未能创建项目，请再次确认项目名称和想法",
          options: [{ id: "opt_1", label: "确认并派单执行" }],
        }),
        "pending_decision",
        now - 20_000,
      );

    // Simulate cold start / session invalidation with NO pendingCoordinatorHandoffContext
    await fakeDriver.invalidateCoordinator(STUDIO_GLOBAL_SCOPE_ID);

    let capturedPrompt = "";
    let historyLookupRes: { messages?: Array<{ id: string; decisionChoice?: string | null }> } | null = null;
    let createRes: { created?: boolean; projectId?: string; engineType?: string } | null = null;
    let workerStartedProjectId = "";

    fakeDriver.onCoordinatorTurn = async ({ projectId, prompt, mcpHttpUrl }) => {
      if (projectId !== STUDIO_GLOBAL_SCOPE_ID) return;
      capturedPrompt = prompt;
      const triggerId = /\[triggerId=([^\]]+)\]/.exec(prompt)?.[1] ?? "trg";

      historyLookupRes = (await callMcpTool(mcpHttpUrl!, "global_coord_read_history", {
        query: "ForestJam",
      })) as { messages?: Array<{ id: string; decisionChoice?: string | null }> };

      // Simulate LLM passing spoken/dirty optional parameters from prior conversation
      createRes = (await callMcpTool(mcpHttpUrl!, "global_coord_create_project", {
        name: "ForestJam",
        idea: "先用 Rea 逆向解包 Bus Jam 写入详细 GDD 再 1:1 复刻。",
        engineType: "custom 3D",
        genre: null,
        artStyle: "",
        localPath: "",
        triggerId,
      })) as { created?: boolean; projectId?: string; engineType?: string };

      await callMcpTool(mcpHttpUrl!, "global_coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            projectId: createRes.projectId,
            title: "Bus Jam 逆向解包与 1:1 复刻立项",
            mandate:
              "制作人诉求：基于前序确认，先用 Rea 逆向解包 Bus Jam 写入详细 GDD 再 1:1 复刻。具体技术方案由 Worker 自主设计。",
            taskType: "coding",
          },
        ],
        replyText: "已根据前序上下文创建项目「ForestJam」并派发立项工单。",
      });
    };

    fakeDriver.onWorkerSession = async ({ ticketId, mcpHttpUrl }) => {
      const ticket = ticketId ? server.schedulingOrchestrator.engine.getTicket(ticketId) : null;
      if (ticket) {
        workerStartedProjectId = ticket.projectId;
      }
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "已完成 ForestJam 立项启动",
      });
    };

    const sendRes = await fetch(`${httpBase}/api/dispatch/global/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        text: "现在再试试呢？现在能创建项目了吗？",
      }),
    });
    expect(sendRes.status).toBe(202);

    await vi.waitFor(
      () => {
        expect(createRes?.created).toBe(true);
        expect(workerStartedProjectId).toBe(createRes?.projectId);
      },
      { timeout: 8000 },
    );

    // 1. Cold prompt must include full coordinator instructions + prior context + outdated-reply override
    expect(capturedPrompt).toContain("global_coord_create_project");
    expect(capturedPrompt).toContain("global_coord_read_history");
    expect(capturedPrompt).not.toContain("工作室通用区增量调度消息：");
    expect(capturedPrompt).toContain("ForestJam");
    expect(capturedPrompt).toContain("Bus Jam");
    expect(capturedPrompt).toContain("1:1 复刻");
    expect(capturedPrompt).toContain("一律以本轮最新工具目录与系统状态为准");

    // 2. global_coord_read_history returns the decision_card producer answer
    expect(
      historyLookupRes?.messages?.some(
        (m) => m.id === "gmsg-hist-3" && (m.decisionChoice ?? "").includes("ForestJam"),
      ),
    ).toBe(true);

    // 3. Created project has normalized engineType='custom', workspace exists, and dispatch route works
    expect(createRes?.engineType).toBe("custom");
    const projectsBody = (await (
      await fetch(`${httpBase}/api/projects`, { headers: { Cookie: cookie } })
    ).json()) as { projects: Array<{ id: string; name: string; engineType: string }> };
    const createdProj = projectsBody.projects.find((p) => p.id === createRes?.projectId);
    expect(createdProj?.name).toBe("ForestJam");
    expect(createdProj?.engineType).toBe("custom");

    const projDispatchRes = await fetch(
      `${httpBase}/api/projects/${createRes!.projectId}/dispatch`,
      { headers: { Cookie: cookie } },
    );
    expect(projDispatchRes.status).toBe(200);

    // 4. Stale pending_decision card was superseded and global thread is no longer stuck in needs_you
    const globalState = (await (
      await fetch(`${httpBase}/api/dispatch/global`, { headers: { Cookie: cookie } })
    ).json()) as {
      thread: { status: string };
      messages: Array<{ id: string; status: string }>;
    };
    const oldPending = globalState.messages.find((m) => m.id === "gmsg-hist-pending");
    expect(oldPending?.status).toBe("superseded");
    expect(globalState.thread.status).not.toBe("needs_you");
  }, 15_000);

  it("preserves middle decision_card replies in long compaction, enforces RBAC on global_coord_read_history, and preserves project coordinator history after invalidation", async () => {
    // 1. Unit check: buildCoordinatorHistoryContext retains middle decision_card & createdProject while filtering boundaryBlocked
    const filler = "X".repeat(2200);
    const longMessages = [
      { id: "m1", role: "user", kind: "text", contentMd: `早期需求 ${filler}`, createdAt: 1 },
      { id: "m2", role: "dispatcher", kind: "text", contentMd: `早期回复 ${filler}`, createdAt: 2 },
      { id: "m3", role: "dispatcher", kind: "text", contentMd: `中段助手废话 ${filler}`, createdAt: 3 },
      {
        id: "m4",
        role: "dispatcher",
        kind: "decision_card",
        contentMd: "请确认核心项目名称与引擎",
        payload: {
          resolution: { choice: null, freeText: "关键中段决策：项目名 StarHarbor，Web 引擎" },
        },
        decisionChoice: null,
        createdAt: 4,
      },
      {
        id: "m5",
        role: "dispatcher",
        kind: "text",
        contentMd: "已创建项目",
        payload: {
          createdProject: { id: "proj-star", name: "StarHarbor", slug: "starharbor", engineType: "web" },
        },
        createdAt: 5,
      },
      {
        id: "m6",
        role: "system",
        kind: "text",
        contentMd: "已拦截越界回复",
        payload: { boundaryBlocked: true },
        createdAt: 6,
      },
      ...Array.from({ length: 9 }, (_, i) => ({
        id: `tail-${i}`,
        role: i % 2 === 0 ? "user" : "dispatcher",
        kind: "text",
        contentMd: `尾部消息 ${i} ${filler.slice(0, 600)}`,
        createdAt: 10 + i,
      })),
    ];

    const builtHistory = buildCoordinatorHistoryContext({
      scope: "global",
      messages: longMessages,
    });
    expect(builtHistory.markdown).toContain("关键中段决策：项目名 StarHarbor");
    expect(builtHistory.markdown).toContain("StarHarbor");
    expect(builtHistory.markdown).not.toContain("已拦截越界回复");

    // 2. RBAC isolation on global_coord_read_history + project coordinator history after invalidation
    const fakeDriver = new FakeAcpDriver();
    const { httpBase, cookie, projectA, tmpRoot } = await setupServer(fakeDriver, {
      withInitialProjects: true,
    });
    const repoB = path.join(tmpRoot, "project-beta-rbac");
    initGitRepo(repoB, "ProjectBeta");
    const createBeta = await fetch(`${httpBase}/api/dispatch/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        name: "ProjectBeta",
        idea: "Beta workspace",
        engineType: "web",
        localPath: repoB,
        autoStart: false,
      }),
    });
    expect(createBeta.status).toBe(201);
    const projectB = ((await createBeta.json()) as { project: { id: string } }).project;

    // Seed global messages: one linked to projectB (secret), one linked to projectA (visible)
    await fetch(`${httpBase}/api/dispatch/global/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        text: "BETA_SECRET_KEYWORD 给 Beta 的私有全局指令",
        targetProjectIds: [projectB.id],
      }),
    });

    const userRes = await fetch(`${httpBase}/api/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        username: "alpha_hist_user",
        displayName: "Alpha Hist",
        password: "alpha-hist-password-123",
        preset: "collaborator",
        allProjects: false,
        projectAccess: [{ projectId: projectA!.id }],
        mustChangePassword: false,
      }),
    });
    expect(userRes.status).toBe(201);
    const alphaLogin = await fetch(`${httpBase}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "alpha_hist_user",
        password: "alpha-hist-password-123",
      }),
    });
    const alphaCookie = alphaLogin.headers.get("set-cookie")?.split(";")[0] ?? "";

    let alphaHistoryResult: { messages: Array<{ contentMd: string }> } | null = null;
    let projectCoordTurn2Prompt = "";
    let projectTurnCount = 0;

    fakeDriver.onCoordinatorTurn = async ({ projectId, prompt, mcpHttpUrl }) => {
      if (projectId === STUDIO_GLOBAL_SCOPE_ID) {
        alphaHistoryResult = (await callMcpTool(mcpHttpUrl!, "global_coord_read_history", {
          limit: 50,
        })) as { messages: Array<{ contentMd: string }> };
        await callMcpTool(mcpHttpUrl!, "global_coord_reply", { text: "已读取权限内历史。" });
        return;
      }
      if (projectId === projectA!.id) {
        projectTurnCount += 1;
        if (projectTurnCount === 2) {
          projectCoordTurn2Prompt = prompt;
        }
        await callMcpTool(mcpHttpUrl!, "coord_reply", { text: `收到第 ${projectTurnCount} 轮` });
      }
    };

    await fetch(`${httpBase}/api/dispatch/global/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: alphaCookie },
      body: JSON.stringify({
        text: "查询 Alpha 可见历史",
        targetProjectIds: [projectA!.id],
      }),
    });
    await vi.waitFor(() => {
      expect(alphaHistoryResult).not.toBeNull();
    }, { timeout: 5000 });
    expect(
      alphaHistoryResult!.messages.some((m) => m.contentMd.includes("BETA_SECRET_KEYWORD")),
    ).toBe(false);

    // Project coordinator turn 1 -> invalidateCoordinator -> turn 2 must receive turn 1 history
    await fetch(`${httpBase}/api/projects/${projectA!.id}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "PROJECT_HIST_TURN_1 设定关卡节奏为 60 秒" }),
    });
    await vi.waitFor(() => {
      expect(projectTurnCount).toBe(1);
    }, { timeout: 5000 });

    await fakeDriver.invalidateCoordinator(projectA!.id);
    await fetch(`${httpBase}/api/projects/${projectA!.id}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "继续按刚才说的时间配置推进" }),
    });
    await vi.waitFor(() => {
      expect(projectTurnCount).toBe(2);
    }, { timeout: 5000 });
    expect(projectCoordTurn2Prompt).toContain("PROJECT_HIST_TURN_1");
  }, 15_000);
});
