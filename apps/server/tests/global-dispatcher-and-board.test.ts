import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { STUDIO_GLOBAL_SCOPE_ID } from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { FakeAcpDriver, callMcpTool } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64",
);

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
    `# ${title} Constraints\n- Keep clean test pass\n`,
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

describe("Studio Global Dispatcher & Global Board Integration (TDD)", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function setupDualProjectServer(fakeDriver = new FakeAcpDriver()) {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-global-test-"));
    const dataDir = path.join(tmpRoot, "data");
    const repoA = path.join(tmpRoot, "project-alpha");
    const repoB = path.join(tmpRoot, "project-beta");
    initGitRepo(repoA, "ProjectAlpha");
    initGitRepo(repoB, "ProjectBeta");

    const config = loadServerConfig({
      ...process.env,
      STUDIO_DATA_DIR: dataDir,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "test-password-123",
      STUDIO_TOKEN_SECRET: "global-dispatch-test-secret-0123456789",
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
    const loginBody = (await loginRes.json()) as { sessionToken?: string };
    const sessionToken = loginBody.sessionToken ?? "";

    const createProject = async (name: string, _slug: string, localPath: string) => {
      const res = await fetch(`${httpBase}/api/dispatch/projects`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          name,
          idea: `${name} game workspace`,
          engineType: "web",
          localPath,
          autoStart: false,
        }),
      });
      expect(res.status).toBe(201);
      const body = (await res.json()) as {
        project: { id: string; name: string; slug: string };
      };
      return body.project;
    };

    const projectA = await createProject("ProjectAlpha", "project-alpha", repoA);
    const projectB = await createProject("ProjectBeta", "project-beta", repoB);

    return {
      server,
      fakeDriver,
      httpBase,
      cookie,
      sessionToken,
      projectA,
      projectB,
      repoA,
      repoB,
      tmpRoot,
    };
  }

  it("dispatches tickets across two real projects from global dispatcher, aggregates progress + task reports on global board, and preserves single-project truth", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { httpBase, cookie, projectA, projectB } =
      await setupDualProjectServer(fakeDriver);

    let globalCoordTurnCount = 0;
    let listedTools: string[] = [];
    const seenTicketProjects: string[] = [];

    fakeDriver.onCoordinatorTurn = async ({ projectId, prompt, mcpHttpUrl }) => {
      if (projectId !== STUDIO_GLOBAL_SCOPE_ID) {
        return;
      }
      globalCoordTurnCount += 1;
      const triggerMatch = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const triggerId = triggerMatch?.[1] ?? "gmsg-1";

      const listToolsRes = await fetch(mcpHttpUrl!, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/list",
          params: {},
        }),
      });
      const listToolsJson = (await listToolsRes.json()) as {
        result: { tools: Array<{ name: string }> };
      };
      listedTools = listToolsJson.result.tools.map((t) => t.name);

      const projectsRes = (await callMcpTool(mcpHttpUrl!, "global_coord_list_projects", {})) as {
        projects: Array<{ projectId: string; name: string }>;
      };
      expect(projectsRes.projects.map((p) => p.projectId)).toEqual(
        expect.arrayContaining([projectA.id, projectB.id]),
      );

      const digestA = (await callMcpTool(mcpHttpUrl!, "global_coord_get_project_digest", {
        projectId: projectA.id,
      })) as { constraintsExcerpt: string };
      expect(digestA.constraintsExcerpt).toContain("ProjectAlpha Constraints");

      const routeRes = (await callMcpTool(mcpHttpUrl!, "global_coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            projectId: projectA.id,
            title: "Alpha 增加连击音效",
            mandate: "制作人诉求：为 Alpha 增加连击音效。具体技术方案由 Worker 自主设计。",
            roleLabel: "音频",
            taskType: "art_audio",
          },
          {
            kind: "accept",
            triggerId,
            projectId: projectB.id,
            title: "Beta 补齐关卡报告",
            mandate: "制作人诉求：为 Beta 输出关卡配置校验与任务报告。具体技术方案由 Worker 自主设计。",
            roleLabel: "程序",
            taskType: "coding",
          },
        ],
        replyText: "已同时向 ProjectAlpha 与 ProjectBeta 派发独立工单。",
      })) as { results: Array<{ accepted: boolean; ticketId?: string }> };
      expect(routeRes.results.every((r) => r.accepted)).toBe(true);
    };

    fakeDriver.onWorkerSession = async ({ ticketId, cwd, mcpHttpUrl }) => {
      const ctx = (await callMcpTool(mcpHttpUrl!, "worker_read_context", {})) as {
        ticket: { id: string; title: string };
      };
      seenTicketProjects.push(ctx.ticket.title);
      if (ctx.ticket.title.includes("Alpha")) {
        await callMcpTool(mcpHttpUrl!, "worker_report", {
          state: "progress",
          summary: "正在合成连击音效资源",
        });
        // Keep Alpha running briefly or complete after reporting progress, let's keep it waiting_human so board shows active + done simultaneously!
        await callMcpTool(mcpHttpUrl!, "worker_report", {
          state: "blocked",
          summary: "已准备好两套音量方案",
          humanAction: "请确认连击音效默认音量档位",
        });
      } else {
        fs.writeFileSync(path.join(cwd, "beta-check.txt"), "ok\n", "utf8");
        git(cwd, ["add", "beta-check.txt"]);
        git(cwd, ["commit", "-q", "-m", "beta check"]);
        await callMcpTool(mcpHttpUrl!, "worker_request_merge", {
          summary: "Beta 关卡校验完成并产出结构化报告",
          verificationEvidence: "quick gate passed",
          taskReport: {
            executiveSummary: "Beta 已完成关卡校验与报告生成",
            decisions: [
              {
                title: "采用只读校验脚本",
                decision: "通过无副作用静态校验确保关卡数据一致",
                rationale: "避免运行时修改配置",
                owner: "worker",
              },
            ],
            technicalChoices: [
              {
                topic: "校验实现",
                chosen: "Node 确定性脚本",
                rationale: "零额外依赖",
              },
            ],
            architecture: {
              overview: "单文件校验模块",
              modules: [],
              dataFlow: "JSON -> 校验器 -> 报告",
              boundaries: ["仅读配置"],
            },
            implementation: {
              approach: "新增 beta-check.txt 验证闭环",
              steps: ["写入校验文件", "执行 gate"],
              changedFiles: ["beta-check.txt"],
            },
            outcome: {
              achieved: "Beta 校验通过",
              metrics: ["1/1 gate passed"],
              verification: "quick gate passed",
              risksOrFollowups: [],
            },
          },
        });
      }
      expect(ticketId).toBeTruthy();
    };

    // 1. Send multi-project message to Studio Global Dispatcher
    const sendRes = await fetch(`${httpBase}/api/dispatch/global/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        text: "请帮 ProjectAlpha 加连击音效，同时让 ProjectBeta 产出关卡报告",
        targetProjectIds: [projectA.id, projectB.id],
      }),
    });
    expect(sendRes.status).toBe(202);
    const sendJson = (await sendRes.json()) as {
      userMessage: { id: string; targetProjectIds: string[] };
    };
    expect(sendJson.userMessage.targetProjectIds).toEqual([
      projectA.id,
      projectB.id,
    ]);

    // 2. Wait for global coordinator turn + both project workers to execute
    await vi.waitFor(
      async () => {
        expect(globalCoordTurnCount).toBe(1);
        const boardRes = await fetch(`${httpBase}/api/dispatch/global/board`, {
          headers: { Cookie: cookie },
        });
        expect(boardRes.status).toBe(200);
        const board = (await boardRes.json()) as {
          projects: Array<{ projectId: string; status: string }>;
          tasks: Array<{
            id: string;
            projectId: string;
            originScope: string;
            entryKind?: string;
            status: string;
            hasReport: boolean;
            reportSummary: string | null;
          }>;
          recentReports: Array<{
            taskId: string;
            projectId: string;
            executiveSummary: string;
          }>;
        };
        expect(board.projects).toHaveLength(2);
        const alphaPulse = board.projects.find((p) => p.projectId === projectA.id);
        const alphaTask = board.tasks.find((t) => t.projectId === projectA.id);
        const betaTask = board.tasks.find((t) => t.projectId === projectB.id);
        // Wave B-2: global_coord_route creates authoritative WorkItems; child worker
        // blocked/merged events MUST NOT mutate WorkItem status (stays running).
        expect(alphaPulse?.status).toBe("needs_you");
        expect(alphaTask?.entryKind).toBe("work_item");
        expect(alphaTask?.status).toBe("running");
        expect(betaTask?.entryKind).toBe("work_item");
        expect(betaTask?.status).toBe("running");
        expect(betaTask?.hasReport).toBe(true);
        expect(betaTask?.reportSummary).toContain("Beta 已完成关卡校验");
        expect(board.recentReports.some((r) => r.projectId === projectB.id)).toBe(
          true,
        );
      },
      { timeout: 10_000 },
    );

    expect(listedTools).toEqual(
      expect.arrayContaining([
        "global_coord_list_projects",
        "global_coord_list_tickets",
        "global_coord_get_project_digest",
        "global_coord_route",
        "global_coord_note",
        "global_coord_ask_user",
        "global_coord_reply",
      ]),
    );

    // 3. Global dispatcher conversation has cross-project progress_capsule & synced decision_card
    const globalStateRes = await fetch(`${httpBase}/api/dispatch/global`, {
      headers: { Cookie: cookie },
    });
    expect(globalStateRes.status).toBe(200);
    const globalState = (await globalStateRes.json()) as {
      messages: Array<{
        id: string;
        kind: string;
        status: string;
        linkedProjectId?: string | null;
        linkedProjectMessageId?: string | null;
        payload: Record<string, unknown>;
      }>;
    };
    const progressCapsule = globalState.messages.find(
      (m) => m.kind === "progress_capsule",
    );
    expect(progressCapsule).toBeDefined();
    const capsuleJobs = (progressCapsule?.payload?.jobs ?? []) as Array<{
      projectId: string;
      projectName: string;
    }>;
    expect(capsuleJobs.map((j) => j.projectId)).toEqual(
      expect.arrayContaining([projectA.id, projectB.id]),
    );

    // 4. Single-project views still keep the exact tickets & lightweight provenance capsule (not full global chat!)
    const alphaDispatchRes = await fetch(
      `${httpBase}/api/projects/${projectA.id}/dispatch`,
      { headers: { Cookie: cookie } },
    );
    const alphaDispatch = (await alphaDispatchRes.json()) as {
      messages: Array<{ kind: string; contentMd: string; payload?: Record<string, unknown> }>;
      jobs: Array<{ id: string; taskTitle: string; status: string }>;
    };
    expect(alphaDispatch.jobs).toHaveLength(1);
    expect(alphaDispatch.jobs[0]!.taskTitle).toBe("Alpha 增加连击音效");
    expect(alphaDispatch.jobs[0]!.status).toBe("needs_input");
    expect(
      alphaDispatch.messages.some(
        (m) =>
          m.kind === "progress_capsule" &&
          m.payload?.originScope === "studio_global",
      ),
    ).toBe(true);
    // Global user prompt full text must NOT be duplicated into single-project user messages
    expect(
      alphaDispatch.messages.some((m) =>
        m.contentMd.includes("同时让 ProjectBeta"),
      ),
    ).toBe(false);

    // 5. Query filtering on GET /api/dispatch/global/board
    // Alpha's WorkItem remains running (in_progress) until owner bot/human explicitly escalates.
    const filteredAttentionRes = await fetch(
      `${httpBase}/api/dispatch/global/board?projectId=${encodeURIComponent(projectA.id)}&status=attention`,
      { headers: { Cookie: cookie } },
    );
    expect(filteredAttentionRes.status).toBe(200);
    const filteredAttention = (await filteredAttentionRes.json()) as {
      tasks: Array<{ projectId: string }>;
    };
    expect(filteredAttention.tasks).toHaveLength(0);

    const filteredRes = await fetch(
      `${httpBase}/api/dispatch/global/board?projectId=${encodeURIComponent(projectA.id)}&status=active`,
      { headers: { Cookie: cookie } },
    );
    expect(filteredRes.status).toBe(200);
    const filtered = (await filteredRes.json()) as {
      tasks: Array<{ projectId: string }>;
    };
    expect(filtered.tasks).toHaveLength(1);
    expect(filtered.tasks[0]!.projectId).toBe(projectA.id);
  }, 15_000);

  it("enforces RBAC project isolation across global board, global dispatch API, and global MCP token", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { httpBase, cookie, projectA, projectB } =
      await setupDualProjectServer(fakeDriver);

    // Create a user who ONLY has access to projectA
    const userRes = await fetch(`${httpBase}/api/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        username: "alpha_only",
        displayName: "Alpha 成员",
        password: "alpha-password-123",
        preset: "collaborator",
        allProjects: false,
        projectAccess: [{ projectId: projectA.id }],
        mustChangePassword: false,
      }),
    });
    expect(userRes.status).toBe(201);

    const alphaLoginRes = await fetch(`${httpBase}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "alpha_only",
        password: "alpha-password-123",
      }),
    });
    const alphaCookie = alphaLoginRes.headers.get("set-cookie")?.split(";")[0] ?? "";

    // Global board only shows projectA
    const boardRes = await fetch(`${httpBase}/api/dispatch/global/board`, {
      headers: { Cookie: alphaCookie },
    });
    expect(boardRes.status).toBe(200);
    const board = (await boardRes.json()) as {
      projects: Array<{ projectId: string }>;
    };
    expect(board.projects.map((p) => p.projectId)).toEqual([projectA.id]);

    // Sending to projectB via global messages is forbidden (403)
    const forbiddenSend = await fetch(`${httpBase}/api/dispatch/global/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: alphaCookie },
      body: JSON.stringify({
        text: "越权派单到 Beta",
        targetProjectIds: [projectB.id],
      }),
    });
    expect(forbiddenSend.status).toBe(403);

    // Even if LLM attempts global_coord_route to projectB under alpha_only's turn, MCP blocks it
    let routeBetaAttempt: { results: Array<{ accepted: boolean; refusedReason?: string }> } | null = null;
    let listProjectsResult: Array<{ projectId: string }> = [];
    fakeDriver.onCoordinatorTurn = async ({ projectId, prompt, mcpHttpUrl }) => {
      if (projectId !== STUDIO_GLOBAL_SCOPE_ID) return;
      const triggerId = /\[triggerId=([^\]]+)\]/.exec(prompt)?.[1] ?? "trg";
      const listRes = (await callMcpTool(mcpHttpUrl!, "global_coord_list_projects", {})) as {
        projects: Array<{ projectId: string }>;
      };
      listProjectsResult = listRes.projects;
      routeBetaAttempt = (await callMcpTool(mcpHttpUrl!, "global_coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            projectId: projectB.id,
            title: "越权任务",
            mandate: "具体技术方案由 Worker 自主设计。",
          },
        ],
        replyText: "尝试调度",
      })) as { results: Array<{ accepted: boolean; refusedReason?: string }> };
    };

    const allowedSend = await fetch(`${httpBase}/api/dispatch/global/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: alphaCookie },
      body: JSON.stringify({
        text: "帮我处理一下",
        targetProjectIds: [projectA.id],
      }),
    });
    expect(allowedSend.status).toBe(202);

    await vi.waitFor(() => {
      expect(routeBetaAttempt).not.toBeNull();
    }, { timeout: 5000 });

    expect(listProjectsResult.map((p) => p.projectId)).toEqual([projectA.id]);
    expect(routeBetaAttempt!.results[0]!.accepted).toBe(false);
    expect(routeBetaAttempt!.results[0]!.refusedReason).toMatch(/access|permission|not allowed|无权/i);
  }, 15_000);

  it("blocks role boundary violations in global coordinator, supports disambiguation + bi-directional decision idempotency, fast-path, archive sync, and attachments", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { httpBase, cookie, sessionToken, projectA, projectB } =
      await setupDualProjectServer(fakeDriver);

    // 1. Global image attachment upload & secure download headers
    const fd = new FormData();
    fd.append("file", new Blob([TINY_PNG], { type: "image/png" }), "global-ref.png");
    const uploadRes = await fetch(`${httpBase}/api/dispatch/global/attachments`, {
      method: "POST",
      headers: { Cookie: cookie },
      body: fd,
    });
    expect(uploadRes.status).toBe(201);
    const { attachment } = (await uploadRes.json()) as {
      attachment: { id: string; url: string };
    };
    const imgRes = await fetch(
      `${httpBase}${attachment.url}?sessionToken=${encodeURIComponent(sessionToken)}`,
    );
    expect(imgRes.status).toBe(200);
    expect(imgRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(imgRes.headers.get("content-security-policy")).toContain("sandbox");

    // 2. Boundary violation check + disambiguation decision card
    let globalReplyErr = "";
    let globalDisambigCreated = false;
    let resolvedFollowupDispatched = false;

    fakeDriver.onCoordinatorTurn = async ({ projectId, prompt, mcpHttpUrl }) => {
      if (projectId !== STUDIO_GLOBAL_SCOPE_ID) return;
      const triggerId = /\[triggerId=([^\]]+)\]/.exec(prompt)?.[1] ?? "trg";

      if (!globalDisambigCreated) {
        try {
          await callMcpTool(mcpHttpUrl!, "global_coord_reply", {
            text: "架构思路：在控制面增加 客户端 -> Relay 中转 -> Worker 的方案。",
          });
        } catch (err) {
          globalReplyErr = err instanceof Error ? err.message : String(err);
        }

        await callMcpTool(mcpHttpUrl!, "global_coord_ask_user", {
          kind: "project_disambiguation",
          question: "请确认要将此任务派发给哪个项目？",
          options: [projectA.name, projectB.name],
        });
        globalDisambigCreated = true;
        return "初步方案思路：建议采用 WebSocket + Redis 实现。";
      }

      // Follow-up turn after producer picks projectA
      await callMcpTool(mcpHttpUrl!, "global_coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            projectId: projectA.id,
            title: "Alpha 登录提示修复",
            mandate: "制作人诉求：修复登录页超时提示。具体技术方案由 Worker 自主设计。",
            roleLabel: "前端",
          },
        ],
        replyText: "已派发至 ProjectAlpha。",
      });
      resolvedFollowupDispatched = true;
    };

    let workerCallNo = 0;
    let workerPromptReceived = "";
    fakeDriver.onWorkerSession = async ({ cwd, mcpHttpUrl }) => {
      workerCallNo += 1;
      if (workerCallNo === 1) {
        await callMcpTool(mcpHttpUrl!, "worker_report", {
          state: "blocked",
          summary: "需要确认提示文案风格",
          humanAction: "请选择超时提示语气",
        });
        return;
      }
      fs.writeFileSync(path.join(cwd, "alpha-fix.txt"), "fixed\n", "utf8");
      git(cwd, ["add", "alpha-fix.txt"]);
      git(cwd, ["commit", "-q", "-m", "alpha fix"]);
      await callMcpTool(mcpHttpUrl!, "worker_request_merge", {
        summary: "已修复登录超时提示",
      });
    };
    fakeDriver.onWorkerPrompt = async ({ text, mcpHttpUrl }) => {
      workerPromptReceived = text;
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "已按制作人确认风格完成修改",
      });
    };

    await fetch(`${httpBase}/api/dispatch/global/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        text: "把登录页的超时提示修一下",
        attachmentIds: [attachment.id],
      }),
    });

    await vi.waitFor(() => {
      expect(globalDisambigCreated).toBe(true);
    }, { timeout: 5000 });

    expect(globalReplyErr).toContain("COORDINATOR_BOUNDARY_VIOLATION");

    // Check overview contains the global disambiguation card AND raw violating fallback was blocked
    const globalState1 = (await (
      await fetch(`${httpBase}/api/dispatch/global`, { headers: { Cookie: cookie } })
    ).json()) as {
      messages: Array<{ id: string; role: string; kind: string; status: string; payload?: Record<string, unknown> }>;
      thread: { status: string };
    };
    expect(
      globalState1.messages.some(
        (m) => m.role === "system" && m.payload?.boundaryBlocked === true,
      ),
    ).toBe(true);
    const disambigCard = globalState1.messages.find(
      (m) => m.kind === "decision_card" && m.status === "pending_decision",
    );
    expect(disambigCard).toBeDefined();

    const overview1 = (await (
      await fetch(`${httpBase}/api/dispatch/overview`, { headers: { Cookie: cookie } })
    ).json()) as {
      pendingDecisions: Array<{ messageId: string; scope?: string }>;
    };
    expect(
      overview1.pendingDecisions.some(
        (d) => d.messageId === disambigCard!.id && d.scope === "global",
      ),
    ).toBe(true);

    // Resolve disambiguation card -> triggers follow-up global route -> dispatches ticket to projectA -> worker asks humanAction
    const resolveDisambig = await fetch(
      `${httpBase}/api/dispatch/global/decisions/${disambigCard!.id}/resolve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ choice: projectA.name }),
      },
    );
    expect(resolveDisambig.status).toBe(200);

    await vi.waitFor(async () => {
      expect(resolvedFollowupDispatched).toBe(true);
      const gs = (await (
        await fetch(`${httpBase}/api/dispatch/global`, { headers: { Cookie: cookie } })
      ).json()) as {
        messages: Array<{ id: string; kind: string; status: string; linkedProjectId?: string | null; linkedProjectMessageId?: string | null }>;
      };
      const syncedCard = gs.messages.find(
        (m) =>
          m.kind === "decision_card" &&
          m.status === "pending_decision" &&
          m.linkedProjectId === projectA.id,
      );
      expect(syncedCard).toBeDefined();
    }, { timeout: 8000 });

    // Resolving the linked decision card from global endpoint atomically resolves BOTH global & project cards!
    const gsBeforeResolve = (await (
      await fetch(`${httpBase}/api/dispatch/global`, { headers: { Cookie: cookie } })
    ).json()) as {
      messages: Array<{ id: string; kind: string; status: string; linkedProjectMessageId?: string | null }>;
    };
    const linkedGlobalCard = gsBeforeResolve.messages.find(
      (m) => m.kind === "decision_card" && m.status === "pending_decision",
    )!;
    const projectCardId = linkedGlobalCard.linkedProjectMessageId!;

    const resolveWorkerCard = await fetch(
      `${httpBase}/api/dispatch/global/decisions/${linkedGlobalCard.id}/resolve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ freeText: "使用简洁友好的提示文案" }),
      },
    );
    expect(resolveWorkerCard.status).toBe(200);

    await vi.waitFor(() => {
      expect(workerPromptReceived).toContain("使用简洁友好的提示文案");
    }, { timeout: 5000 });

    const projStateAfter = (await (
      await fetch(`${httpBase}/api/projects/${projectA.id}/dispatch`, {
        headers: { Cookie: cookie },
      })
    ).json()) as {
      messages: Array<{ id: string; status: string }>;
    };
    const projCard = projStateAfter.messages.find((m) => m.id === projectCardId);
    expect(projCard?.status).toBe("resolved");

    // 3. Wait for global batch completion -> outcome_card synthesized in global messages
    await vi.waitFor(async () => {
      const gsAfter = (await (
        await fetch(`${httpBase}/api/dispatch/global`, { headers: { Cookie: cookie } })
      ).json()) as {
        messages: Array<{ kind: string; contentMd: string }>;
        thread: { status: string };
      };
      expect(gsAfter.messages.some((m) => m.kind === "outcome_card")).toBe(true);
    }, { timeout: 8000 });

    // 4. Deterministic fast-path `/status` works without waking coordinator LLM
    const prevTurns = fakeDriver.coordinatorTurnCalls;
    const statusFastRes = await fetch(`${httpBase}/api/dispatch/global/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "/status" }),
    });
    expect(statusFastRes.status).toBe(202);
    expect(fakeDriver.coordinatorTurnCalls).toBe(prevTurns);
  }, 15_000);

  it("deduplicates linkedTicketsCount and hydrates real hasReport for work items on global board", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { server, httpBase, cookie, projectA } = await setupDualProjectServer(fakeDriver);
    const projectId = projectA.id;
    const wiRes = await fetch(`${httpBase}/api/projects/${projectId}/work-items`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ title: "带报告工作项" }),
    });
    expect(wiRes.status).toBe(201);
    const wiId = (await wiRes.json()).item.id as string;
    const now = Date.now();

    // Link SAME ticket via BOTH orca_worker_jobs.item_id AND work_item_links(kind='ticket')
    server.db
      .prepare(
        `INSERT INTO scheduling_tickets (
           id, project_id, item_id, title, mandate, role_label, status, workspace_mode, provider_id, created_at, updated_at
         ) VALUES ('tkt-gb-dup', ?, ?, '重复链路工单', '执行', '开发', 'merged', 'isolated_worktree', 'antigravity', ?, ?)`,
      )
      .run(projectId, wiId, now, now);
    server.db
      .prepare(
        `INSERT INTO orca_worker_jobs (
           id, project_id, orca_environment, task_title, role_label, agent_id,
           worktree_mode, spec_md, depends_on_job_ids_json, attempt_no, status, item_id, created_at, updated_at, finished_at
         ) VALUES ('tkt-gb-dup', ?, 'local', '重复链路工单', '开发', 'antigravity', 'isolated_worktree', '执行', '[]', 1, 'done', ?, ?, ?, ?)`,
      )
      .run(projectId, wiId, now, now, now);
    server.db
      .prepare(
        `INSERT INTO work_item_links (id, item_id, kind, ref, meta_json, created_at)
         VALUES ('wil-gb-dup', ?, 'ticket', 'tkt-gb-dup', '{}', ?)`,
      )
      .run(wiId, now);
    server.db
      .prepare(
        `INSERT INTO task_reports (
           task_id, project_id, title, role_label, source, report_type,
           executive_summary, decisions_json, technical_choices_json,
           architecture_json, implementation_json, outcome_json, typed_data_json,
           process_artifacts_json, wiki_docs_updated_json, created_at, updated_at
         ) VALUES ('tkt-gb-dup', ?, '交付摘要', '开发', 'structured', 'engineering_feature', '已修复双倍计数', '[]', '[]', '{}', '{}', '{}', '{}', '[]', '[]', ?, ?)`,
      )
      .run(projectId, now, now);

    const boardRes = await fetch(`${httpBase}/api/dispatch/global/board`, {
      headers: { Cookie: cookie },
    });
    expect(boardRes.status).toBe(200);
    const board = (await boardRes.json()) as {
      tasks: Array<{
        id: string;
        title: string;
        linkedTicketsCount?: number;
        hasReport: boolean;
        reportSummary: string | null;
      }>;
    };
    const wiTask = board.tasks.find((t) => t.id === wiId);
    expect(wiTask).toBeDefined();
    expect(wiTask?.linkedTicketsCount).toBe(1);
    expect(wiTask?.hasReport).toBe(true);
    expect(wiTask?.reportSummary).toBe("已修复双倍计数");
    expect(wiTask?.title).toMatch(/^WI-\d+ /);
  });
});
