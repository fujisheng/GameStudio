import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { AcpClient } from "../src/scheduling/acp-client.js";
import {
  AcpProviderRegistry,
  resolveExecutablePath,
  writeOpenCodeCoordinatorConfig,
} from "../src/scheduling/acp-provider-registry.js";
import { COORDINATOR_SANDBOX_POLICY } from "../src/scheduling/runtime-driver.js";
import type { SchedulingResilienceOptions } from "../src/scheduling/scheduling-orchestrator.js";
import { callMcpTool, FakeAcpDriver } from "./helpers/fake-acp-driver.js";
import {
  createCleanupStack,
  git,
  setupOrchestratorProjectServer,
  TEMP_BASE,
} from "./helpers/server-fixture.js";

describe("SchedulingOrchestrator Server & ACP API Integration — Core Flows (1-8)", () => {
  const { cleanups, runAll } = createCleanupStack();

  afterEach(async () => {
    await runAll();
  });

  function setupProjectServer(
    fakeDriver: FakeAcpDriver,
    schedulingOptions?: SchedulingResilienceOptions,
  ) {
    return setupOrchestratorProjectServer(fakeDriver, cleanups, schedulingOptions);
  }

  it("Flow 1: runs concurrent accept -> isolated worktrees -> MCP worker_request_merge -> L0 auto-merge -> auto-cleanup", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { httpBase, cookie, projectId, repoDir } = await setupProjectServer(fakeDriver);

    let step = 0;
    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      step += 1;
      const triggerMatch = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const triggerId = triggerMatch?.[1] ?? `trg-${step}`;
      const isSecond = prompt.includes("sound");
      await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: isSecond ? "Add Sound Engine" : "Add Inventory UI",
            mandate: isSecond ? "Create src/sound.ts" : "Create src/inventory.ts",
            roleLabel: "程序",
          },
        ],
      });
    };

    fakeDriver.onWorkerSession = async ({ cwd, mcpHttpUrl, initialPrompt }) => {
      const isSound = initialPrompt.includes("src/sound.ts");
      const rel = isSound ? "sound.ts" : "inventory.ts";
      fs.writeFileSync(path.join(cwd, rel), `export const ok = true;\n`);
      git(cwd, ["add", rel]);
      git(cwd, ["commit", "-q", "-m", `feat: ${rel}`]);
      await callMcpTool(mcpHttpUrl!, "worker_request_merge", {
        summary: `Added ${rel} cleanly`,
      });
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Build inventory grid UI" }),
    });
    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Add sound manager module" }),
    });

    await vi.waitFor(async () => {
      const res = await fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
        headers: { Cookie: cookie },
      });
      const json = (await res.json()) as {
        tickets: Array<{ status: string; worktreePath: string | null; branchName: string | null }>;
      };
      expect(json.tickets).toHaveLength(2);
      expect(
        json.tickets.every(
          (t) => t.status === "merged" && t.worktreePath === null && t.branchName === null,
        ),
      ).toBe(true);
    }, { timeout: 5000 });

    expect(fs.existsSync(path.join(repoDir, "inventory.ts"))).toBe(true);
    expect(fs.existsSync(path.join(repoDir, "sound.ts"))).toBe(true);
    const wtDir = path.join(repoDir, ".gamestudio", "worktrees");
    expect(fs.existsSync(wtDir) ? fs.readdirSync(wtDir) : []).toHaveLength(0);
    expect(git(repoDir, ["branch", "--list", "gs/ticket/*"])).toBe("");

    const stateRes = await fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
      headers: { Cookie: cookie },
    });
    const stateJson = (await stateRes.json()) as {
      jobs: Array<{ status: string }>;
      thread: { status: string };
    };
    expect(stateJson.jobs).toHaveLength(2);
    expect(stateJson.jobs.every((j) => j.status === "done")).toBe(true);
  });

  it("Flow 2: handles attach into running worker + worker_handback re-route without ping-pong", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { httpBase, cookie, projectId } = await setupProjectServer(fakeDriver);

    let firstTicketId = "";
    let holdWorkerResolve!: () => void;
    const workerReadyToReceive = new Promise<void>((res) => {
      holdWorkerResolve = res;
    });
    let allowFirstFinish!: () => void;
    const firstWorkerGate = new Promise<void>((res) => {
      allowFirstFinish = res;
    });

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const triggerMatch = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const triggerId = triggerMatch?.[1] ?? "trg-dyn";
      if (!firstTicketId) {
        const res = (await callMcpTool(mcpHttpUrl!, "coord_route", {
          decisions: [
            {
              kind: "accept",
              triggerId,
              title: "HUD Health Bar",
              mandate: "Only modify HUD health bar",
            },
          ],
        })) as { results: Array<{ ticketId: string }> };
        firstTicketId = res.results[0]!.ticketId;
      } else if (prompt.includes("Handback") || prompt.includes("handback")) {
        const badRes = (await callMcpTool(mcpHttpUrl!, "coord_route", {
          decisions: [
            {
              kind: "attach",
              triggerId,
              ticketId: firstTicketId,
              note: "ping pong",
            },
            {
              kind: "accept",
              triggerId,
              title: "Save System",
              mandate: "Implement save/load serialization",
            },
          ],
        })) as { results: Array<{ accepted: boolean }> };
        expect(badRes.results[0]?.accepted).toBe(false);
        expect(badRes.results[1]?.accepted).toBe(true);
      } else {
        await callMcpTool(mcpHttpUrl!, "coord_route", {
          decisions: [
            {
              kind: "attach",
              triggerId,
              ticketId: firstTicketId,
              note: "Also write binary save/load system",
            },
          ],
        });
      }
    };

    fakeDriver.onWorkerSession = async ({ ticketId }) => {
      if (ticketId === firstTicketId) {
        holdWorkerResolve();
        await firstWorkerGate;
      }
    };

    fakeDriver.onWorkerPrompt = async ({ mcpHttpUrl, text }) => {
      const m = /\[triggerId=([^\]]+)\]/.exec(text);
      if (m) {
        await callMcpTool(mcpHttpUrl!, "worker_handback", {
          triggerId: m[1]!,
          reason: "Save system is outside HUD Health Bar scope",
        });
      }
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Implement HUD health bar" }),
    });
    await workerReadyToReceive;

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "And build binary save system" }),
    });

    await vi.waitFor(async () => {
      const res = await fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
        headers: { Cookie: cookie },
      });
      const json = (await res.json()) as { tickets: Array<{ id: string; title: string }> };
      expect(json.tickets.some((t) => t.title === "Save System")).toBe(true);
    }, { timeout: 5000 });

    allowFirstFinish();
  });

  it("Flow 3 & 4: serves fast-path /status & /stop without LLM + exposes runtime status, providers, tickets & merge actions API", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { httpBase, cookie, projectId } = await setupProjectServer(fakeDriver);

    const provRes = await fetch(`${httpBase}/api/runtime/providers`, {
      headers: { Cookie: cookie },
    });
    expect(provRes.status).toBe(200);
    const provJson = (await provRes.json()) as {
      driverName: string;
      providers: Array<{ id: string; available: boolean }>;
    };
    expect(provJson.driverName).toBe("acp");
    expect(provJson.providers.map((p) => p.id)).toEqual(
      expect.arrayContaining(["opencode2", "antigravity"]),
    );

    const statusRes = await fetch(`${httpBase}/api/runtime/status`, {
      headers: { Cookie: cookie },
    });
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as {
      status: { reachable: boolean; driverName: string; agents: Array<{ id: string }> };
    };
    expect(statusJson.status.reachable).toBe(true);
    expect(statusJson.status.driverName).toBe("acp");
    expect(statusJson.status.agents.map((a) => a.id)).toContain("opencode2");

    // /status fast-path does NOT wake Coordinator LLM
    const fastStatusRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ text: "/status" }),
      },
    );
    expect(fastStatusRes.status).toBe(202);
    expect(fakeDriver.coordinatorTurnCalls).toBe(0);

    // Enable manual merge approval toggle -> approve endpoint completes merge
    const patchRes = await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ mergeAutoL0: false }),
    });
    expect(patchRes.status).toBe(200);

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const triggerMatch = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const triggerId = triggerMatch?.[1] ?? "trg-api";
      const isDiscard = prompt.includes("DiscardFlow");
      await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: isDiscard ? "DiscardFlow" : "API Flow Ticket",
            mandate: isDiscard ? "Create discard.txt" : "Create api_flow.txt",
          },
        ],
      });
    };
    fakeDriver.onWorkerSession = async ({ cwd, mcpHttpUrl, initialPrompt }) => {
      const file = initialPrompt.includes("DiscardFlow") ? "discard.txt" : "api_flow.txt";
      fs.writeFileSync(path.join(cwd, file), "ok\n");
      git(cwd, ["add", file]);
      git(cwd, ["commit", "-q", "-m", `chore: ${file}`]);
      await callMcpTool(mcpHttpUrl!, "worker_request_merge", { summary: "ready for review" });
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Create api_flow.txt" }),
    });

    let ticketId = "";
    await vi.waitFor(async () => {
      const r = await fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
        headers: { Cookie: cookie },
      });
      const j = (await r.json()) as {
        tickets: Array<{ id: string }>;
        mergeQueue: Array<{ ticketId: string; status: string }>;
      };
      expect(j.mergeQueue.some((m) => m.status === "needs_human")).toBe(true);
      ticketId = j.tickets[0]!.id;
    }, { timeout: 5000 });

    const approveRes = await fetch(
      `${httpBase}/api/projects/${projectId}/scheduling/tickets/${ticketId}/merge/approve`,
      { method: "POST", headers: { Cookie: cookie } },
    );
    expect(approveRes.status).toBe(200);
    const approveJson = (await approveRes.json()) as { mergeItem: { status: string } };
    expect(approveJson.mergeItem.status).toBe("merged");

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "DiscardFlow test" }),
    });

    let discardTicketId = "";
    await vi.waitFor(async () => {
      const r = await fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
        headers: { Cookie: cookie },
      });
      const j = (await r.json()) as {
        tickets: Array<{ id: string; title: string }>;
        mergeQueue: Array<{ ticketId: string; status: string }>;
      };
      const t = j.tickets.find((x) => x.title === "DiscardFlow");
      expect(t).toBeDefined();
      expect(j.mergeQueue.some((m) => m.ticketId === t!.id && m.status === "needs_human")).toBe(
        true,
      );
      discardTicketId = t!.id;
    }, { timeout: 5000 });

    const discardRes = await fetch(
      `${httpBase}/api/projects/${projectId}/scheduling/tickets/${discardTicketId}/merge/discard`,
      { method: "POST", headers: { Cookie: cookie } },
    );
    expect(discardRes.status).toBe(200);
    const discardJson = (await discardRes.json()) as { mergeItem: { status: string } };
    expect(discardJson.mergeItem.status).toBe("discarded");

    const retryRes = await fetch(
      `${httpBase}/api/projects/${projectId}/scheduling/tickets/${discardTicketId}/retry`,
      { method: "POST", headers: { Cookie: cookie } },
    );
    expect(retryRes.status).toBe(200);
    const retryJson = (await retryRes.json()) as { ticket: { status: string } };
    expect(["queued", "running", "ready_to_merge", "merged"]).toContain(
      retryJson.ticket.status,
    );
  });

  it("Flow 5 (Live CLI Smoke): discovers real local opencode acp & agy acp and completes initialize + session/new cleanly", async () => {
    const registry = new AcpProviderRegistry();
    const discovered = await registry.discoverAll({ forceRefresh: true });

    const oc = discovered.find((d) => d.id === "opencode2");
    const agy = discovered.find((d) => d.id === "antigravity");

    if (!oc?.available || !agy?.available) {
      return;
    }

    expect(oc.supportsHttpMcp).toBe(true);
    expect(agy.supportsStdioMcp).toBe(true);

    const tmpDir = fs.mkdtempSync(path.join(TEMP_BASE, "gs-live-acp-smoke-"));
    try {
      const coordDir = path.join(tmpDir, "coord");
      const ocCoordCfg = writeOpenCodeCoordinatorConfig(coordDir, "gs-coord");
      const ocBin = resolveExecutablePath("opencode", registry.getProvider("opencode2")?.candidatePaths)!;
      const ocClient = new AcpClient({
        command: ocBin,
        args: ["acp"],
        cwd: coordDir,
        sandboxPolicy: COORDINATOR_SANDBOX_POLICY,
        extraEnv: ocCoordCfg.extraEnv,
      });
      await ocClient.initialize();
      const ocSess = await ocClient.newSession({ cwd: coordDir, mcpServers: [] });
      const modes = ocSess.configOptions.find((c) => c.id === "mode")?.options?.map((o) => o.value) ?? [];
      expect(modes).toContain("gs-coordinator");
      await ocClient.setConfigOption(ocSess.sessionId, "mode", "gs-coordinator");
      await ocClient.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 20_000);

  it("Flow 6: keeps supplied clean git repos untouched (no untracked README.md) and git-inits scaffolded starter web projects", async () => {
    const fakeDriver = new FakeAcpDriver();
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-clean-repo-flow6-"));
    const dataDir = path.join(tmpRoot, "data");
    const customRepoDir = path.join(tmpRoot, "custom-git-repo");
    fs.mkdirSync(customRepoDir, { recursive: true });
    git(customRepoDir, ["init", "-q", "-b", "main"]);
    git(customRepoDir, ["config", "user.email", "bench@gamestudio.local"]);
    git(customRepoDir, ["config", "user.name", "Bench"]);
    fs.writeFileSync(path.join(customRepoDir, "index.html"), "<html><body>OK</body></html>");
    git(customRepoDir, ["add", "."]);
    git(customRepoDir, ["commit", "-q", "-m", "init"]);

    const config = loadServerConfig({
      ...process.env,
      STUDIO_DATA_DIR: dataDir,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "test-password-123",
      STUDIO_TOKEN_SECRET: "flow6-secret-0123456789abcdef",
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
      body: JSON.stringify({ username: "admin", password: "test-password-123" }),
    });
    const cookie = loginRes.headers.get("set-cookie")?.split(";")[0] ?? "";

    // 1. Existing clean git repo without README.md MUST remain completely clean!
    const createExistingRes = await fetch(`${httpBase}/api/dispatch/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        name: "CleanExistingRepo",
        idea: "Keep repo clean",
        engineType: "web",
        localPath: customRepoDir,
        autoStart: false,
      }),
    });
    expect(createExistingRes.status).toBe(201);
    expect(git(customRepoDir, ["status", "--short"])).toBe("");

    // 2. Auto-scaffolded starter web game (no localPath) MUST initialize clean git repo on main!
    const createStarterRes = await fetch(`${httpBase}/api/dispatch/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        name: "StarterGitGame",
        idea: "Build pixel roguelike",
        engineType: "web",
        autoStart: false,
      }),
    });
    expect(createStarterRes.status).toBe(201);
    const starterJson = (await createStarterRes.json()) as {
      thread: { orcaRepoPath: string | null };
    };
    const starterDir = starterJson.thread.orcaRepoPath!;
    expect(fs.existsSync(path.join(starterDir, ".git"))).toBe(true);
    expect(git(starterDir, ["status", "--short"])).toBe("");
    const plan = await server.schedulingOrchestrator.worktrees.planWorkspaceMode(starterDir, {
      engineType: "web",
    });
    expect(plan.isGitRepo).toBe(true);
    expect(plan.isDirty).toBe(false);
    expect(plan.mode).toBe("isolated_worktree");
  });

  it("Flow 7: completes serial_shared worker_request_merge without phantom mergeQueue rows, updates capsule 1/1 & outcome, and stops worker session", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { server, httpBase, cookie, projectId } = await setupProjectServer(fakeDriver);

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const m = /\[triggerId=([^\]]+)\]/.exec(prompt);
      await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId: m?.[1] ?? "trg-serial",
            title: "Serial Score Module",
            mandate: "Write score helper in serial_shared mode",
            workspaceMode: "serial_shared",
          },
        ],
      });
    };

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl }) => {
      await callMcpTool(mcpHttpUrl!, "worker_request_merge", {
        summary: "Implemented serial score module",
      });
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Implement score helper cleanly" }),
    });

    await vi.waitFor(async () => {
      const tRes = await fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
        headers: { Cookie: cookie },
      });
      const tJson = (await tRes.json()) as {
        tickets: Array<{ status: string }>;
        mergeQueue: Array<{ status: string }>;
      };
      expect(tJson.tickets).toHaveLength(1);
      expect(tJson.tickets[0]!.status).toBe("merged");
      expect(tJson.mergeQueue).toHaveLength(0);

      const dRes = await fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
        headers: { Cookie: cookie },
      });
      const dJson = (await dRes.json()) as {
        messages: Array<{ kind: string; contentMd: string }>;
      };
      const cap = dJson.messages.find((m) => m.kind === "progress_capsule");
      expect(cap?.contentMd).toBe("执行进度：1/1 已完成");
      expect(dJson.messages.some((m) => m.kind === "outcome_card")).toBe(true);
    }, { timeout: 5000 });

    await vi.waitFor(() => {
      expect(fakeDriver.workerSessions[0]?.stopped).toBe(true);
      expect(server.schedulingOrchestrator.slots.activeCount()).toBe(0);
    }, { timeout: 3000 });
  });

  it("Flow 8: streams live worker logs while running, enforces silent-exit fallback, closes coordinator_plan_start trace, and dedupes attach text", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { server, httpBase, cookie, projectId } = await setupProjectServer(fakeDriver);

    let activeTicketId = "";
    let releaseLiveWorker!: () => void;
    const liveWorkerGate = new Promise<void>((res) => {
      releaseLiveWorker = res;
    });
    let liveWorkerReady!: () => void;
    const liveWorkerStarted = new Promise<void>((res) => {
      liveWorkerReady = res;
    });
    // Ensure failed assertions before releaseLiveWorker() never hang server.close() in afterEach
    cleanups.push(async () => {
      releaseLiveWorker?.();
    });

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const m = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const triggerId = m?.[1] ?? "trg-8";
      if (!activeTicketId) {
        const res = (await callMcpTool(mcpHttpUrl!, "coord_route", {
          decisions: [
            {
              kind: "accept",
              triggerId,
              title: "Silent & Live Module",
              mandate: "Stream logs cleanly",
              workspaceMode: "serial_shared",
            },
          ],
        })) as { results: Array<{ ticketId: string }> };
        activeTicketId = res.results[0]!.ticketId;
        return "Coordinator routed ticket";
      }
      await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "attach",
            triggerId,
            ticketId: activeTicketId,
            note: "Attach note",
          },
        ],
      });
      return "Duplicate raw reasoning after attach tool";
    };

    let workerLaunchNo = 0;
    fakeDriver.onWorkerSession = async ({ mcpHttpUrl, sessionId, onUpdate }) => {
      workerLaunchNo += 1;
      if (workerLaunchNo === 1) {
        onUpdate?.({
          sessionId,
          type: "tool_call_update",
          raw: { update: { sessionUpdate: "tool_call_update", title: "edit src/live.js", status: "completed" } },
        });
        await callMcpTool(mcpHttpUrl!, "worker_report", {
          state: "progress",
          summary: "正在写入实时日志测试模块",
        });
        liveWorkerReady();
        await liveWorkerGate;
        // Worker 1 exits silently WITHOUT calling worker_report(ready) or worker_request_merge!
      }
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Start live streaming worker" }),
    });
    await liveWorkerStarted;

    // While ticket is STILL running, live tool updates & progress report appear in /workers/:jobId/logs
    const logsRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/workers/${activeTicketId}/logs`,
      { headers: { Cookie: cookie } },
    );
    expect(logsRes.status).toBe(200);
    const logsJson = (await logsRes.json()) as { messages: Array<{ body: string }> };
    expect(logsJson.messages.some((m) => m.body.includes("edit src/live.js"))).toBe(true);
    expect(logsJson.messages.some((m) => m.body.includes("正在写入实时日志测试模块"))).toBe(true);

    // Send attach message while worker running -> should NOT emit duplicate raw text
    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Attach note to live worker" }),
    });
    await vi.waitFor(async () => {
      expect(fakeDriver.coordinatorTurnCalls).toBe(2);
      const traceRes = await fetch(`${httpBase}/api/projects/${projectId}/dispatch/trace?scope=all`, {
        headers: { Cookie: cookie },
      });
      const traceJson = (await traceRes.json()) as {
        steps: Array<{ kind: string; status: string }>;
      };
      const planStarts = traceJson.steps.filter((s) => s.kind === "coordinator_plan_start");
      const planDones = traceJson.steps.filter((s) => s.kind === "coordinator_plan_done");
      expect(planDones.length).toBeGreaterThanOrEqual(2);
      expect(planStarts.length).toBeGreaterThanOrEqual(2);
      expect(planStarts.every((s) => s.status === "done")).toBe(true);
    }, { timeout: 3000 });

    const midMsgs = (
      await (
        await fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
          headers: { Cookie: cookie },
        })
      ).json()
    ) as { messages: Array<{ contentMd: string }> };
    expect(
      midMsgs.messages.some((m) => m.contentMd.includes("Duplicate raw reasoning after attach tool")),
    ).toBe(false);

    // Release worker so it exits silently WITHOUT reporting terminal status -> guard must fail & reclaim slot!
    releaseLiveWorker();
    await vi.waitFor(async () => {
      const tRes = await fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
        headers: { Cookie: cookie },
      });
      const tJson = (await tRes.json()) as {
        tickets: Array<{ id: string; status: string }>;
      };
      const t = tJson.tickets.find((x) => x.id === activeTicketId);
      expect(t?.status).toBe("failed");
      expect(fakeDriver.workerSessions[0]?.stopped).toBe(true);
      expect(server.schedulingOrchestrator.slots.activeCount()).toBe(0);
    }, { timeout: 5000 });
  });
});
