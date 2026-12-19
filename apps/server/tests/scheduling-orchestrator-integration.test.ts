import { execFileSync } from "node:child_process";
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
import type { ConnectivityProbe } from "../src/scheduling/failure-recovery.js";
import type { SchedulingResilienceOptions } from "../src/scheduling/scheduling-orchestrator.js";
import { callMcpTool, FakeAcpDriver } from "./helpers/fake-acp-driver.js";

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

describe("SchedulingOrchestrator Server & ACP API Integration (TDD)", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function setupProjectServer(
    fakeDriver: FakeAcpDriver,
    schedulingOptions?: SchedulingResilienceOptions,
  ) {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-orch-int-"));
    const dataDir = path.join(tmpRoot, "data");
    const repoDir = path.join(tmpRoot, "game-repo");
    fs.mkdirSync(repoDir, { recursive: true });

    git(repoDir, ["init", "-q", "-b", "main"]);
    git(repoDir, ["config", "user.email", "test@gamestudio.local"]);
    git(repoDir, ["config", "user.name", "Test"]);
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Game\n");
    fs.mkdirSync(path.join(repoDir, ".gamestudio"), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, ".gamestudio", "gate.json"),
      JSON.stringify({ commands: [{ name: "quick", command: "node -e 'process.exit(0)'" }] }),
    );
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-q", "-m", "init"]);

    const config = loadServerConfig({
      ...process.env,
      STUDIO_DATA_DIR: dataDir,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "test-password-123",
      STUDIO_TOKEN_SECRET: "orch-test-secret-0123456789abcdef",
    });

    const server = await buildServer(config, {
      runtimeDriver: fakeDriver,
      schedulingOptions,
    });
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

    const projRes = await fetch(`${httpBase}/api/dispatch/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        name: "ACP Test Game",
        idea: "Build initial shell",
        engineType: "web",
        localPath: repoDir,
        autoStart: false,
      }),
    });
    const projJson = (await projRes.json()) as { project: { id: string } };
    return { server, httpBase, cookie, projectId: projJson.project.id, repoDir };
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

  it("Flow 9: exposes live Worker execution phase via scheduling/tickets and warns without killing on 5 consecutive identical failed tool calls", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { httpBase, cookie, projectId } = await setupProjectServer(fakeDriver);

    let activeTicketId = "";
    let releaseWorker!: () => void;
    const workerGate = new Promise<void>((res) => {
      releaseWorker = res;
    });
    let signalPhaseReady!: () => void;
    const phaseReady = new Promise<void>((res) => {
      signalPhaseReady = res;
    });
    let triggerLoopEvents!: () => void;
    const sendLoopEvents = new Promise<void>((res) => {
      triggerLoopEvents = res;
    });

    cleanups.push(async () => {
      signalPhaseReady?.();
      triggerLoopEvents?.();
      releaseWorker?.();
    });

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const m = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const res = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId: m?.[1] ?? "trg-9",
            title: "Live Phase & Loop Watch",
            mandate: "Track live tool phase without timer killing",
            workspaceMode: "serial_shared",
          },
        ],
      })) as { results: Array<{ ticketId: string }> };
      activeTicketId = res.results[0]!.ticketId;
    };

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl, sessionId, onUpdate }) => {
      onUpdate?.({
        sessionId,
        type: "tool_call",
        raw: {
          update: {
            sessionUpdate: "tool_call",
            title: "npx vitest run",
            status: "in_progress",
          },
        },
      });
      signalPhaseReady();
      await sendLoopEvents;

      for (let i = 0; i < 5; i++) {
        onUpdate?.({
          sessionId,
          type: "tool_call_update",
          raw: {
            update: {
              sessionUpdate: "tool_call_update",
              title: "edit src/broken.ts",
              status: "failed",
              rawOutput: "TS2304: Cannot find name Foo",
            },
          },
        });
      }

      await workerGate;
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "Recovered after loop warning",
      });
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Run long UI polish with live phase visibility" }),
    });
    await phaseReady;

    await vi.waitFor(async () => {
      const tRes = await fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
        headers: { Cookie: cookie },
      });
      const tJson = (await tRes.json()) as {
        tickets: Array<{
          id: string;
          status: string;
          liveActivity?: { phase: string; currentToolTitle: string | null } | null;
        }>;
      };
      const t = tJson.tickets.find((x) => x.id === activeTicketId);
      expect(t?.status).toBe("running");
      expect(t?.liveActivity?.phase).toBe("tool_running");
      expect(t?.liveActivity?.currentToolTitle).toBe("npx vitest run");
    }, { timeout: 3000 });

    triggerLoopEvents();

    await vi.waitFor(async () => {
      const dRes = await fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
        headers: { Cookie: cookie },
      });
      const dJson = (await dRes.json()) as {
        messages: Array<{ role: string; contentMd: string }>;
      };
      expect(
        dJson.messages.some(
          (m) => m.contentMd.includes("连续失败") && m.contentMd.includes("src/broken.ts"),
        ),
      ).toBe(true);

      const tRes = await fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
        headers: { Cookie: cookie },
      });
      const tJson = (await tRes.json()) as {
        tickets: Array<{ id: string; status: string }>;
      };
      const t = tJson.tickets.find((x) => x.id === activeTicketId);
      expect(t?.status).toBe("running");
    }, { timeout: 3000 });

    releaseWorker();
    await vi.waitFor(async () => {
      const tRes = await fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
        headers: { Cookie: cookie },
      });
      const tJson = (await tRes.json()) as {
        tickets: Array<{ id: string; status: string; liveActivity?: unknown }>;
      };
      const t = tJson.tickets.find((x) => x.id === activeTicketId);
      expect(t?.status).toBe("merged");
      expect(t?.liveActivity ?? null).toBeNull();
    }, { timeout: 3000 });
  });

  it("Flow 10: serial_shared atomic lease prevents concurrent workers from writing shared directory simultaneously", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { httpBase, cookie, projectId } = await setupProjectServer(fakeDriver);

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const m = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const triggerId = m?.[1] ?? "trg-10";
      await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "Serial Task 1",
            mandate: "Task 1",
            workspaceMode: "serial_shared",
          },
          {
            kind: "accept",
            triggerId,
            title: "Serial Task 2",
            mandate: "Task 2",
            workspaceMode: "serial_shared",
          },
          {
            kind: "accept",
            triggerId,
            title: "Serial Task 3",
            mandate: "Task 3",
            workspaceMode: "serial_shared",
          },
        ],
      });
    };

    let inFlight = 0;
    let maxInFlight = 0;
    fakeDriver.onWorkerSession = async ({ mcpHttpUrl, ticketId }) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 45));
      inFlight -= 1;
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: `Done ${ticketId}`,
      });
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Run 3 serial tasks strictly sequentially" }),
    });

    await vi.waitFor(async () => {
      const tRes = await fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
        headers: { Cookie: cookie },
      });
      const tJson = (await tRes.json()) as {
        tickets: Array<{ id: string; status: string }>;
      };
      expect(tJson.tickets).toHaveLength(3);
      expect(tJson.tickets.every((t) => t.status === "merged")).toBe(true);
    }, { timeout: 5000 });

    expect(maxInFlight).toBe(1);
  });

  it("Flow 11: blocks premature worker completion when undelivered attach/note inputs exist and supports worker_check_inputs", async () => {
    const fakeDriver = new FakeAcpDriver();
    fakeDriver.serializeSendPromptBehindTurn = true;
    const { server, httpBase, cookie, projectId } = await setupProjectServer(fakeDriver);

    let activeTicketId = "";
    let turn = 0;
    let signalWorkerReady!: () => void;
    const workerReady = new Promise<void>((res) => {
      signalWorkerReady = res;
    });
    let resolveTurn2Done!: () => void;
    const turn2Done = new Promise<void>((res) => {
      resolveTurn2Done = res;
    });
    let releaseAttemptClose!: () => void;
    const attemptCloseGate = new Promise<void>((res) => {
      releaseAttemptClose = res;
    });

    cleanups.push(async () => {
      signalWorkerReady?.();
      resolveTurn2Done?.();
      releaseAttemptClose?.();
    });

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const m = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const triggerId = m?.[1] ?? "trg-11";
      turn += 1;
      if (turn === 1) {
        const res = (await callMcpTool(mcpHttpUrl!, "coord_route", {
          decisions: [
            {
              kind: "accept",
              triggerId,
              title: "Polish With Attach Guard",
              mandate: "Polish UI cleanly",
              workspaceMode: "serial_shared",
            },
          ],
        })) as { results: Array<{ ticketId: string }> };
        activeTicketId = res.results[0]!.ticketId;
      } else {
        await callMcpTool(mcpHttpUrl!, "coord_route", {
          decisions: [
            {
              kind: "attach",
              triggerId,
              ticketId: activeTicketId,
              note: "Attached dark border contrast fix",
            },
          ],
        });
        await callMcpTool(mcpHttpUrl!, "coord_note", {
          ticketId: activeTicketId,
          text: "补充说明：请保持与主对话卡片一致的边框圆角",
        });
        resolveTurn2Done();
      }
    };

    let blockedReportRes: {
      ok?: boolean;
      reason?: string;
      pendingInputs?: Array<{ text: string }>;
    } | null = null;
    let checkInputsRes: {
      inputs?: Array<{ text: string }>;
    } | null = null;

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl }) => {
      signalWorkerReady();
      await attemptCloseGate;

      blockedReportRes = (await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "Pass 1 without attach",
      })) as typeof blockedReportRes;

      server.schedulingOrchestrator.engine.addNote(
        activeTicketId,
        "Follow-up note checked explicitly",
      );
      checkInputsRes = (await callMcpTool(
        mcpHttpUrl!,
        "worker_check_inputs",
        {},
      )) as typeof checkInputsRes;

      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "Pass 2 handled attach and note",
      });
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Start initial polish work" }),
    });
    await workerReady;

    // Attach second user request while worker is still inside initial turn
    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Fix dark card border contrast too" }),
    });
    await turn2Done;

    releaseAttemptClose();

    await vi.waitFor(async () => {
      const tRes = await fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
        headers: { Cookie: cookie },
      });
      const tJson = (await tRes.json()) as {
        tickets: Array<{ id: string; status: string }>;
      };
      expect(tJson.tickets.find((x) => x.id === activeTicketId)?.status).toBe("merged");
    }, { timeout: 4000 });

    expect(blockedReportRes?.ok).toBe(false);
    expect(blockedReportRes?.reason).toBe("PENDING_INPUTS_REQUIRE_HANDLING");
    expect(
      blockedReportRes?.pendingInputs?.some((i) =>
        i.text.includes("Attached dark border contrast fix"),
      ),
    ).toBe(true);
    expect(
      blockedReportRes?.pendingInputs?.some((i) =>
        i.text.includes("补充说明：请保持与主对话卡片一致的边框圆角"),
      ),
    ).toBe(true);
    expect(
      checkInputsRes?.inputs?.some((i) =>
        i.text.includes("Follow-up note checked explicitly"),
      ),
    ).toBe(true);
    expect(server.schedulingOrchestrator.engine.listPendingInputs(activeTicketId)).toHaveLength(0);
  });

  it("Flow 12: preserves waiting_human phase across trailing chunks, hibernates & wakes on human reply, and persists capsule_message_id", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { server, httpBase, cookie, projectId } = await setupProjectServer(fakeDriver);

    let activeTicketId = "";
    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const m = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const res = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId: m?.[1] ?? "trg-12",
            title: "Publish APK to NAS",
            mandate: "Publish APK",
            workspaceMode: "serial_shared",
          },
        ],
      })) as { results: Array<{ ticketId: string }> };
      activeTicketId = res.results[0]!.ticketId;
    };

    let sessionNo = 0;
    fakeDriver.onWorkerSession = async ({ mcpHttpUrl, sessionId, initialPrompt, onUpdate }) => {
      sessionNo += 1;
      if (sessionNo === 1) {
        await callMcpTool(mcpHttpUrl!, "worker_report", {
          state: "blocked",
          summary: "Waiting for mounted NAS path",
          humanAction: "请先挂载 NAS 网盘并回复路径",
        });
        // Trailing stream chunk AFTER waiting_human must NOT clobber phase!
        onUpdate?.({
          sessionId,
          type: "agent_message_chunk",
          text: "我已经暂停，等你回复 NAS 路径。",
        });
      } else {
        expect(initialPrompt).toContain("/Volumes/NAS/builds");
        await callMcpTool(mcpHttpUrl!, "worker_report", {
          state: "ready",
          summary: "Published APK to /Volumes/NAS/builds",
        });
      }
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Publish mobile build to NAS" }),
    });

    let decisionMsgId = "";
    await vi.waitFor(async () => {
      const [tRes, dRes] = await Promise.all([
        fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
          headers: { Cookie: cookie },
        }),
        fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
          headers: { Cookie: cookie },
        }),
      ]);
      const tJson = (await tRes.json()) as {
        tickets: Array<{
          id: string;
          status: string;
          capsuleMessageId?: string | null;
          liveActivity?: { phase: string } | null;
        }>;
      };
      const t = tJson.tickets.find((x) => x.id === activeTicketId);
      expect(t?.status).toBe("waiting_human");
      expect(t?.liveActivity?.phase).toBe("waiting_human");
      expect(t?.capsuleMessageId).toBeTruthy();

      const dJson = (await dRes.json()) as {
        messages: Array<{ id: string; kind: string; status: string }>;
      };
      const card = dJson.messages.find(
        (m) => m.kind === "decision_card" && m.status === "pending_decision",
      );
      expect(card).toBeDefined();
      decisionMsgId = card!.id;
    }, { timeout: 4000 });

    const hibernated = await (
      server.schedulingOrchestrator as unknown as {
        hibernateWaitingWorker(ticketId: string): Promise<boolean>;
      }
    ).hibernateWaitingWorker(activeTicketId);
    expect(hibernated).toBe(true);
    expect(fakeDriver.workerSessions[0]?.stopped).toBe(true);

    // Clear in-memory capsule cache to simulate process restart before waking worker!
    (
      server.schedulingOrchestrator as unknown as {
        ticketCapsuleMap: Map<string, string>;
      }
    ).ticketCapsuleMap.clear();

    const resolveRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/decisions/${decisionMsgId}/resolve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          choice: "confirm",
          customNote: "/Volumes/NAS/builds",
        }),
      },
    );
    expect(resolveRes.status).toBe(200);

    await vi.waitFor(async () => {
      const [tRes, dRes] = await Promise.all([
        fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
          headers: { Cookie: cookie },
        }),
        fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
          headers: { Cookie: cookie },
        }),
      ]);
      const tJson = (await tRes.json()) as {
        tickets: Array<{ id: string; status: string }>;
      };
      expect(tJson.tickets.find((x) => x.id === activeTicketId)?.status).toBe("merged");
      expect(fakeDriver.workerSessions.length).toBe(2);

      const dJson = (await dRes.json()) as {
        messages: Array<{ kind: string; contentMd: string }>;
      };
      const cap = dJson.messages.find((m) => m.kind === "progress_capsule");
      expect(cap?.contentMd).toBe("执行进度：1/1 已完成");
    }, { timeout: 5000 });
  });

  it("Flow 13: shrinks warm Coordinator prompt (<6k chars, top-5 completed ids only) and avoids duplicate fallback when coord_route includes replyText", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { server, repoDir, httpBase, cookie, projectId } = await setupProjectServer(fakeDriver);
    const engine = server.schedulingOrchestrator.engine;

    // Seed 8 merged tickets with long ~800-char mandates + 1 active ticket
    const longPad = "X".repeat(780);
    for (let i = 1; i <= 8; i++) {
      const [r] = engine.routeBatch(projectId, [
        {
          kind: "accept",
          triggerId: `seed-m-${i}`,
          title: `MergedTask_${i}`,
          mandate: `LONG_MANDATE_MARKER_${i}:${longPad}`,
        },
      ]);
      engine.markTicketMerged(r!.ticketId!, `sha-${i}`);
    }
    const [activeRoute] = engine.routeBatch(projectId, [
      {
        kind: "accept",
        triggerId: "seed-active-1",
        title: "ActiveHUDWork",
        mandate: "Active mandate summary here",
      },
    ]);
    const activeId = activeRoute!.ticketId!;
    fs.mkdirSync(path.join(repoDir, "docs", "_ledger"), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, "docs", "_ledger", "CONSTRAINTS.md"),
      "HARD_CONSTRAINT_MARKER: keep strict constraints\n".repeat(40),
      "utf8",
    );

    const prompts: string[] = [];
    let turn = 0;
    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      prompts.push(prompt);
      const m = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const triggerId = m?.[1] ?? "trg-13";
      turn += 1;
      if (turn === 1) {
        await callMcpTool(mcpHttpUrl!, "coord_route", {
          decisions: [{ kind: "ignore", triggerId, reason: "cold ack" }],
        });
        return "RAW_TEXT_SHOULD_NOT_DUP";
      }
      await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [{ kind: "ignore", triggerId, reason: "warm ack" }],
        replyText: "已收到补充要求，当前仅按增量路由处理。",
      });
      return "RAW_FALLBACK_MUST_NOT_DUPLICATE";
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Status check cold" }),
    });
    await vi.waitFor(() => expect(prompts.length).toBe(1), { timeout: 3000 });

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Follow up warm" }),
    });
    await vi.waitFor(() => expect(prompts.length).toBe(2), { timeout: 3000 });

    const coldPrompt = prompts[0]!;
    const warmPrompt = prompts[1]!;

    expect(coldPrompt).toContain("HARD_CONSTRAINT_MARKER");
    expect(coldPrompt).toContain("角色边界红线（系统将对");

    expect(warmPrompt.length).toBeLessThan(6000);
    expect(warmPrompt).toContain(activeId);
    expect(warmPrompt).toContain("ActiveHUDWork");
    expect(warmPrompt).toContain("MergedTask_8");
    expect(warmPrompt).toContain("MergedTask_4");
    expect(warmPrompt).not.toContain("MergedTask_3");
    expect(warmPrompt).not.toContain("LONG_MANDATE_MARKER_8");
    expect(warmPrompt).not.toContain("HARD_CONSTRAINT_MARKER");
    expect(warmPrompt).not.toContain("角色边界红线（系统将对");

    await vi.waitFor(async () => {
      const dRes = await fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
        headers: { Cookie: cookie },
      });
      const dJson = (await dRes.json()) as {
        messages: Array<{ role: string; kind: string; contentMd: string }>;
      };
      const replyMsgs = dJson.messages.filter((m) =>
        m.contentMd.includes("已收到补充要求，当前仅按增量路由处理。"),
      );
      expect(replyMsgs.length).toBe(1);
      expect(
        dJson.messages.some((m) => m.contentMd.includes("RAW_FALLBACK_MUST_NOT_DUPLICATE")),
      ).toBe(false);
    }, { timeout: 3000 });

    // Exercise explicit checkpoint endpoint: dirty -> commits cleanly; clean -> no-op
    fs.writeFileSync(path.join(repoDir, "dirty-ui.txt"), "checkpoint-me\n", "utf8");
    const cpDirtyRes = await fetch(
      `${httpBase}/api/projects/${projectId}/scheduling/workspace/checkpoint`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ message: "chore: test checkpoint" }),
      },
    );
    expect(cpDirtyRes.status).toBe(200);
    const cpDirtyJson = (await cpDirtyRes.json()) as {
      checkpoint: { committed: boolean; commitSha: string | null };
    };
    expect(cpDirtyJson.checkpoint.committed).toBe(true);
    expect(cpDirtyJson.checkpoint.commitSha).toBeTruthy();

    const cpCleanRes = await fetch(
      `${httpBase}/api/projects/${projectId}/scheduling/workspace/checkpoint`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({}),
      },
    );
    expect(cpCleanRes.status).toBe(200);
    const cpCleanJson = (await cpCleanRes.json()) as {
      checkpoint: { committed: boolean };
    };
    expect(cpCleanJson.checkpoint.committed).toBe(false);
  });

  it("Flow 14: enters waiting_network on mid-run disconnect + silent follow-up network error, syncs capsule, and auto-resumes with prior sessionId when online", async () => {
    const fakeDriver = new FakeAcpDriver();
    let online = false;
    const probe: ConnectivityProbe = {
      check: async () =>
        online ? { reachable: true } : { reachable: false, detail: "no such host" },
    };

    const { server, httpBase, cookie, projectId } = await setupProjectServer(
      fakeDriver,
      {
        connectivityProbe: probe,
        networkBackoffBaseMs: 30,
        networkBackoffMaxMs: 60,
        autoHealBackoffBaseMs: 25,
      },
    );

    let firstSessionId = "";
    let attempt = 0;

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const m = /\[triggerId=([^\]]+)\]/.exec(prompt);
      await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId: m?.[1] ?? "trg-14",
            title: "Icon Regression Fix",
            mandate: "Fix icons in serial shared mode; technical design delegated to Worker",
            workspaceMode: "serial_shared",
          },
        ],
      });
    };

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl, sessionId, resumeSessionId }) => {
      attempt += 1;
      if (attempt === 1) {
        firstSessionId = sessionId;
        // Simulate stream abort without reporting MCP tool (like network cut mid-run)
        return;
      }
      expect(resumeSessionId).toBe(firstSessionId);
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "Recovered after network return and finished icons",
      });
    };

    fakeDriver.onWorkerPrompt = async () => {
      if (!online) {
        throw new Error(
          'Post "https://oauth2.googleapis.com/token": dial tcp: lookup oauth2.googleapis.com: no such host',
        );
      }
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Fix icon regression" }),
    });

    await vi.waitFor(async () => {
      const [tRes, dRes] = await Promise.all([
        fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
          headers: { Cookie: cookie },
        }),
        fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
          headers: { Cookie: cookie },
        }),
      ]);
      const tJson = (await tRes.json()) as {
        tickets: Array<{
          id: string;
          status: string;
          retainedReason: string | null;
          recovery?: { state: string } | null;
        }>;
      };
      const t = tJson.tickets[0];
      expect(t?.status).toBe("queued");
      expect(t?.recovery?.state).toBe("waiting_network");
      expect(t?.retainedReason).toMatch(/^waiting_network:/);
      expect(server.schedulingOrchestrator.slots.activeCount()).toBe(0);

      const dJson = (await dRes.json()) as {
        messages: Array<{
          kind: string;
          payload: { jobs?: Array<{ recoveryState?: string | null; lastError?: string | null }> };
        }>;
      };
      const cap = dJson.messages.find((m) => m.kind === "progress_capsule");
      expect(cap?.payload.jobs?.[0]?.recoveryState).toBe("waiting_network");
      expect(cap?.payload.jobs?.[0]?.lastError).toBeTruthy();
    }, { timeout: 4000 });

    // Restore connectivity -> automatically resumes prior sessionId & completes
    online = true;

    await vi.waitFor(async () => {
      const [tRes, dRes] = await Promise.all([
        fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
          headers: { Cookie: cookie },
        }),
        fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
          headers: { Cookie: cookie },
        }),
      ]);
      const tJson = (await tRes.json()) as {
        tickets: Array<{ status: string; recovery?: unknown }>;
      };
      expect(tJson.tickets[0]?.status).toBe("merged");
      expect(tJson.tickets[0]?.recovery).toBeNull();
      const dJson = (await dRes.json()) as {
        messages: Array<{ kind: string; contentMd: string }>;
      };
      const cap = dJson.messages.find((m) => m.kind === "progress_capsule");
      expect(cap?.contentMd).toBe("执行进度：1/1 已完成");
    }, { timeout: 4000 });
  });

  it("Flow 15: disambiguates ACP -32000 Authentication required (waits when offline, fails clearly after re-probe when online)", async () => {
    const fakeDriver = new FakeAcpDriver();
    let probeOnline = false;
    const probe: ConnectivityProbe = {
      check: async () =>
        probeOnline ? { reachable: true } : { reachable: false, detail: "ENOTFOUND" },
    };

    const { httpBase, cookie, projectId } = await setupProjectServer(fakeDriver, {
      connectivityProbe: probe,
      networkBackoffBaseMs: 25,
      networkBackoffMaxMs: 50,
      authReprobeDelaysMs: [15, 15],
      autoHealBackoffBaseMs: 20,
    });

    let throwAuthErr = true;
    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const m = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const triggerId = m?.[1] ?? "trg-15";
      await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: prompt.includes("Part B") ? "Auth Part B" : "Auth Part A",
            mandate: "Verify -32000 disambiguation; design delegated to Worker",
            workspaceMode: "serial_shared",
          },
        ],
      });
    };

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl }) => {
      if (throwAuthErr) {
        throw new Error("ACP error (-32000): Authentication required");
      }
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "Succeeded once network allowed OAuth refresh",
      });
    };

    // Part A: offline + -32000 -> waits in waiting_network, then recovers cleanly once online
    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Part A auth offline recovery" }),
    });

    await vi.waitFor(async () => {
      const res = await fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
        headers: { Cookie: cookie },
      });
      const json = (await res.json()) as {
        tickets: Array<{ status: string; recovery?: { state: string } | null }>;
      };
      expect(json.tickets[0]?.status).toBe("queued");
      expect(json.tickets[0]?.recovery?.state).toBe("waiting_network");
    }, { timeout: 3000 });

    probeOnline = true;
    throwAuthErr = false;

    await vi.waitFor(async () => {
      const res = await fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
        headers: { Cookie: cookie },
      });
      const json = (await res.json()) as { tickets: Array<{ status: string }> };
      expect(json.tickets[0]?.status).toBe("merged");
    }, { timeout: 3000 });

    // Part B: online + persistent -32000 -> fails terminally with fatal_auth message + trace + capsule sync
    throwAuthErr = true;
    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Part B genuine expired auth" }),
    });

    await vi.waitFor(async () => {
      const [tRes, dRes, traceRes] = await Promise.all([
        fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
          headers: { Cookie: cookie },
        }),
        fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
          headers: { Cookie: cookie },
        }),
        fetch(`${httpBase}/api/projects/${projectId}/dispatch/trace?scope=all`, {
          headers: { Cookie: cookie },
        }),
      ]);
      const tJson = (await tRes.json()) as {
        tickets: Array<{ title: string; status: string; latestReport?: { summary?: string } | null }>;
      };
      const tB = tJson.tickets.find((t) => t.title === "Auth Part B");
      expect(tB?.status).toBe("failed");
      expect(tB?.latestReport?.summary).toContain("登录");

      const traceJson = (await traceRes.json()) as {
        steps: Array<{ kind: string; title: string }>;
      };
      expect(traceJson.steps.some((s) => s.kind === "worker_failed")).toBe(true);

      const dJson = (await dRes.json()) as {
        messages: Array<{
          role: string;
          kind: string;
          contentMd: string;
          payload: { jobs?: Array<{ taskTitle?: string; status?: string; lastError?: string }> };
        }>;
      };
      expect(
        dJson.messages.some((m) => m.role === "system" && m.kind === "error" && m.contentMd.includes("登录")),
      ).toBe(true);
      const capB = dJson.messages.find(
        (m) =>
          m.kind === "progress_capsule" &&
          m.payload.jobs?.some((j) => j.taskTitle === "Auth Part B"),
      );
      expect(capB?.payload.jobs?.[0]?.status).toBe("failed");
      expect(capB?.payload.jobs?.[0]?.lastError).toContain("登录");
    }, { timeout: 4000 });
  });

  it("Flow 16: auto-heals non-network execution errors via maxAutoHealRounds, projects terminal failure to capsule/trace, and wakes immediately on manual retry", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { httpBase, cookie, projectId } = await setupProjectServer(fakeDriver, {
      connectivityProbe: { check: async () => ({ reachable: true }) },
      autoHealBackoffBaseMs: 25,
    });

    await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ maxAutoHealRounds: 1 }),
    });

    let ticketId = "";
    let shouldFail = true;
    let calls = 0;

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const m = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const res = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId: m?.[1] ?? "trg-16",
            title: "AutoHeal Target",
            mandate: "Compile bundle; design delegated to Worker",
            workspaceMode: "serial_shared",
          },
        ],
      })) as { results: Array<{ ticketId: string }> };
      ticketId = res.results[0]!.ticketId;
    };

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl }) => {
      calls += 1;
      if (shouldFail) {
        throw new Error("TypeScript compilation exited with code 2");
      }
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "Succeeded on manual retry",
      });
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Run build task" }),
    });

    await vi.waitFor(async () => {
      const [tRes, dRes] = await Promise.all([
        fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
          headers: { Cookie: cookie },
        }),
        fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
          headers: { Cookie: cookie },
        }),
      ]);
      const tJson = (await tRes.json()) as { tickets: Array<{ id: string; status: string }> };
      expect(tJson.tickets.find((x) => x.id === ticketId)?.status).toBe("failed");
      // Attempt 1 + 1 auto-heal round = 2 total runs
      expect(calls).toBe(2);

      const dJson = (await dRes.json()) as {
        messages: Array<{
          kind: string;
          payload: { jobs?: Array<{ id?: string; status?: string; attemptNo?: number; lastError?: string }> };
        }>;
      };
      const cap = dJson.messages.find((m) => m.kind === "progress_capsule");
      const job = cap?.payload.jobs?.find((j) => j.id === ticketId);
      expect(job?.status).toBe("failed");
      expect(job?.attemptNo).toBe(2);
      expect(job?.lastError).toContain("TypeScript compilation");
    }, { timeout: 4000 });

    // Manual retry resets error cleanly and succeeds
    shouldFail = false;
    const retryRes = await fetch(
      `${httpBase}/api/projects/${projectId}/scheduling/tickets/${ticketId}/retry`,
      { method: "POST", headers: { Cookie: cookie } },
    );
    expect(retryRes.status).toBe(200);

    await vi.waitFor(async () => {
      const tRes = await fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
        headers: { Cookie: cookie },
      });
      const tJson = (await tRes.json()) as { tickets: Array<{ id: string; status: string }> };
      expect(tJson.tickets.find((x) => x.id === ticketId)?.status).toBe("merged");
    }, { timeout: 4000 });
  });

  it("Flow 17: keeps route_turn alive across Coordinator disconnect, cleans Integrator sessions, and closes without deadlocking active Workers", async () => {
    const fakeDriver = new FakeAcpDriver();
    let online = false;
    const { server, httpBase, cookie, projectId, repoDir } = await setupProjectServer(
      fakeDriver,
      {
        connectivityProbe: {
          check: async () =>
            online ? { reachable: true } : { reachable: false, detail: "offline" },
        },
        networkBackoffBaseMs: 25,
        networkBackoffMaxMs: 50,
      },
    );

    let coordCalls = 0;
    let createdTicketId = "";
    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      coordCalls += 1;
      if (coordCalls === 1) {
        throw new Error("read ECONNRESET");
      }
      const m = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const res = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId: m?.[1] ?? "trg-17",
            title: "Coord Survives Net Drop",
            mandate: "Edit feature.txt cleanly; design delegated to Worker",
            workspaceMode: "isolated_worktree",
          },
        ],
      })) as { results: Array<{ ticketId: string }> };
      createdTicketId = res.results[0]!.ticketId;
    };

    // Create a conflict to exercise L1 Integrator session cleanup + network retry
    fs.writeFileSync(path.join(repoDir, "shared.txt"), "base\n", "utf8");
    git(repoDir, ["add", "shared.txt"]);
    git(repoDir, ["commit", "-q", "-m", "seed shared"]);

    let integratorAttempt = 0;
    fakeDriver.onWorkerSession = async ({ role, cwd, mcpHttpUrl }) => {
      if (role === "worker") {
        // Diverge main while worker runs so L0 rebase hits conflict -> L1 integrator
        fs.writeFileSync(path.join(repoDir, "shared.txt"), "main-edit\n", "utf8");
        git(repoDir, ["add", "shared.txt"]);
        git(repoDir, ["commit", "-q", "-m", "main edit"]);

        fs.writeFileSync(path.join(cwd, "shared.txt"), "worker-edit\n", "utf8");
        git(cwd, ["add", "shared.txt"]);
        git(cwd, ["commit", "-q", "-m", "worker edit"]);
        await callMcpTool(mcpHttpUrl!, "worker_request_merge", {
          summary: "Edited shared.txt",
          verificationEvidence: "gate ok",
        });
        return;
      }

      // L1 Integrator
      integratorAttempt += 1;
      if (integratorAttempt === 1) {
        throw new Error("read ECONNRESET during integration");
      }
      fs.writeFileSync(path.join(cwd, "shared.txt"), "combined\n", "utf8");
      git(cwd, ["add", "shared.txt"]);
      git(cwd, ["commit", "--no-edit", "-q"]);
      await callMcpTool(mcpHttpUrl!, "integrator_report_resolved", {
        summary: "Resolved after network reconnect",
      });
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Survive network outage across coordinator & integrator" }),
    });

    await vi.waitFor(() => expect(coordCalls).toBeGreaterThanOrEqual(1), { timeout: 2000 });
    expect(createdTicketId).toBe("");

    // Flip network online -> queued route_turn wakes and finishes routing -> worker -> L1 retry -> merged
    online = true;

    await vi.waitFor(async () => {
      const tRes = await fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
        headers: { Cookie: cookie },
      });
      const tJson = (await tRes.json()) as { tickets: Array<{ id: string; status: string }> };
      expect(tJson.tickets.find((t) => t.id === createdTicketId)?.status).toBe("merged");
    }, { timeout: 6000 });

    // Every Integrator session must be explicitly stopped (no leaked subprocesses)
    const integratorSessions = fakeDriver.workerSessions.filter((s) => s.role === "integrator");
    expect(integratorSessions.length).toBeGreaterThanOrEqual(1);
    expect(integratorSessions.every((s) => s.stopped)).toBe(true);

    // Graceful shutdown must NOT deadlock even when a session is still running
    let holdClose!: () => void;
    const holdPromise = new Promise<void>((res) => {
      holdClose = res;
    });
    cleanups.push(async () => holdClose?.());
    fakeDriver.onWorkerSession = async () => {
      await holdPromise;
    };
    const [extra] = server.schedulingOrchestrator.engine.routeBatch(projectId, [
      {
        kind: "accept",
        triggerId: "trg-close-test",
        title: "Shutdown Non-Deadlock",
        mandate: "Hold until close",
        workspaceMode: "serial_shared",
      },
    ]);
    await vi.waitFor(
      () =>
        expect(
          fakeDriver.workerSessions.some((s) => s.ticketId === extra!.ticketId),
        ).toBe(true),
      { timeout: 2000 },
    );
    const t0 = Date.now();
    holdClose();
    await server.close();
    expect(Date.now() - t0).toBeLessThan(1500);
  });

  it("Flow 18: eliminates 300ms SQLite polling thrash on failed dependencies and wakes downstream instantly when upstream merges", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { server, httpBase, cookie, projectId } = await setupProjectServer(fakeDriver, {
      connectivityProbe: { check: async () => ({ reachable: true }) },
      autoHealBackoffBaseMs: 20,
    });

    await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ maxAutoHealRounds: 0 }),
    });

    let upId = "";
    let downId = "";
    let failUpstream = true;

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const m = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const triggerId = m?.[1] ?? "trg-18";
      const r1 = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId: `${triggerId}-up`,
            title: "Upstream Task",
            mandate: "Build upstream first",
            workspaceMode: "serial_shared",
          },
        ],
      })) as { results: Array<{ ticketId: string }> };
      upId = r1.results[0]!.ticketId;

      const r2 = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId: `${triggerId}-down`,
            title: "Downstream Task",
            mandate: "Runs after upstream merges",
            workspaceMode: "serial_shared",
            dependsOn: [upId],
          },
        ],
      })) as { results: Array<{ ticketId: string }> };
      downId = r2.results[0]!.ticketId;
    };

    fakeDriver.onWorkerSession = async ({ ticketId, mcpHttpUrl }) => {
      if (ticketId === upId && failUpstream) {
        throw new Error("Upstream syntax failure");
      }
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: `${ticketId} completed`,
      });
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Upstream then downstream" }),
    });

    await vi.waitFor(async () => {
      const tRes = await fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
        headers: { Cookie: cookie },
      });
      const tJson = (await tRes.json()) as { tickets: Array<{ id: string; status: string }> };
      expect(tJson.tickets.find((t) => t.id === upId)?.status).toBe("failed");
      // 事件驱动 waiting_deps 模型：上游失败后下游挂起在 waiting_deps，零 launch_assignment 空转并弹出 3 选 1 决策卡
      expect(tJson.tickets.find((t) => t.id === downId)?.status).toBe("waiting_deps");

      const effRow = server.db
        .prepare("SELECT due_at FROM scheduling_effects WHERE kind = 'launch_assignment' AND effect_key = ?")
        .get(downId) as { due_at: number } | undefined;
      expect(effRow).toBeUndefined();

      const dRes = await fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
        headers: { Cookie: cookie },
      });
      const dJson = (await dRes.json()) as {
        messages: Array<{ kind: string; status: string; payload?: Record<string, unknown> }>;
      };
      const depCard = dJson.messages.find(
        (m) =>
          m.kind === "decision_card" &&
          m.status === "pending_decision" &&
          m.payload?.dependencyDecision === true &&
          m.payload?.ticketId === downId,
      );
      expect(depCard).toBeDefined();
    }, { timeout: 4000 });

    // Retry upstream -> succeeds -> downstream MUST wake immediately (<1500ms, NOT waiting 30s!)
    failUpstream = false;
    await fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets/${upId}/retry`, {
      method: "POST",
      headers: { Cookie: cookie },
    });

    await vi.waitFor(async () => {
      const tRes = await fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
        headers: { Cookie: cookie },
      });
      const tJson = (await tRes.json()) as { tickets: Array<{ id: string; status: string }> };
      expect(tJson.tickets.find((t) => t.id === upId)?.status).toBe("merged");
      expect(tJson.tickets.find((t) => t.id === downId)?.status).toBe("merged");
    }, { timeout: 2500 });
  });

  it("Flow 19: dirty Git repo runs independent isolated_worktree and pure research tickets in parallel via read-only snapshot, delivers new research doc cleanly, and preserves dirty main for code edits", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { httpBase, cookie, projectId, repoDir } = await setupProjectServer(fakeDriver);

    // Simulate real-world dirty main workspace (e.g., uncommitted edits sitting in main)
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Game with local WIP edits\n", "utf8");
    fs.writeFileSync(path.join(repoDir, "local-wip.txt"), "do not touch\n", "utf8");

    let codingId = "";
    let researchId = "";
    let zeroCommitId = "";

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const m = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const triggerId = m?.[1] ?? "trg-19";
      const res = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId: `${triggerId}-code`,
            title: "独立功能开发：新增战斗计分器模块",
            mandate: "开发新的战斗计分器代码模块并提交单测。",
            roleLabel: "Backend Engineer",
            workspaceMode: "isolated_worktree",
          },
          {
            kind: "accept",
            triggerId: `${triggerId}-research`,
            title: "架构调研：DeepSeek Super Agent 与子调度者可行性研究报告",
            mandate:
              "纯调研文档工单：只产出调研报告文档，严禁改动任何业务代码、配置文件或既有调度逻辑，不得覆写或修改其他 docs/ 文件。报告落盘至 docs/tech/super-agent-research.md。",
            roleLabel: "AI Architecture Research Analyst",
            workspaceMode: "isolated_worktree",
          },
          {
            kind: "accept",
            triggerId: `${triggerId}-qa`,
            title: "只读调研：核查现有调度链路瓶颈并输出总结",
            mandate: "仅调研分析现状并在汇报摘要中返回结论，不修改任何代码或文件。",
            roleLabel: "Architecture Research Analyst",
            workspaceMode: "isolated_worktree",
          },
        ],
      })) as { results: Array<{ ticketId: string }> };
      codingId = res.results[0]!.ticketId;
      researchId = res.results[1]!.ticketId;
      zeroCommitId = res.results[2]!.ticketId;
    };

    // Barrier so all 3 tickets prove genuine concurrent execution
    let activeWorkers = 0;
    let maxConcurrent = 0;
    let releaseBarrier!: () => void;
    const barrier = new Promise<void>((r) => {
      releaseBarrier = r;
    });
    const startedTickets = new Set<string>();
    const workerCwds = new Map<string, string>();

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl, ticketId, cwd }) => {
      startedTickets.add(ticketId);
      workerCwds.set(ticketId, cwd);
      activeWorkers += 1;
      maxConcurrent = Math.max(maxConcurrent, activeWorkers);
      if (startedTickets.size >= 3) {
        releaseBarrier();
      }
      await Promise.race([barrier, new Promise((r) => setTimeout(r, 800))]);

      if (ticketId === codingId) {
        // Coding worker sees the dirty tracked README snapshot and commits its own code change
        expect(fs.readFileSync(path.join(cwd, "README.md"), "utf8")).toBe(
          "# Game with local WIP edits\n",
        );
        fs.writeFileSync(path.join(cwd, "score.ts"), "export const score = 42;\n", "utf8");
        git(cwd, ["add", "score.ts"]);
        git(cwd, ["commit", "-q", "-m", "feat: add battle scorer"]);
        activeWorkers -= 1;
        await callMcpTool(mcpHttpUrl!, "worker_request_merge", {
          summary: "Implemented battle scorer in isolated worktree",
        });
      } else if (ticketId === researchId) {
        // Pure research worker writes only a brand-new report file under docs/
        fs.mkdirSync(path.join(cwd, "docs", "tech"), { recursive: true });
        fs.writeFileSync(
          path.join(cwd, "docs", "tech", "super-agent-research.md"),
          "# Super Agent Research\n\nFindings...\n",
          "utf8",
        );
        git(cwd, ["add", "docs/tech/super-agent-research.md"]);
        git(cwd, ["commit", "-q", "-m", "docs: add super agent research report"]);
        activeWorkers -= 1;
        await callMcpTool(mcpHttpUrl!, "worker_request_merge", {
          summary: "Published docs/tech/super-agent-research.md",
        });
      } else {
        // Zero-commit pure research worker only reports findings via MCP
        activeWorkers -= 1;
        await callMcpTool(mcpHttpUrl!, "worker_report", {
          state: "ready",
          summary: "Analysis complete with zero file edits",
        });
      }
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Run coding + research + read-only analysis in parallel on dirty repo" }),
    });

    await vi.waitFor(async () => {
      const [tRes, dRes] = await Promise.all([
        fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
          headers: { Cookie: cookie },
        }),
        fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
          headers: { Cookie: cookie },
        }),
      ]);
      const tJson = (await tRes.json()) as {
        tickets: Array<{ id: string; status: string; workspaceMode: string }>;
      };
      const dJson = (await dRes.json()) as {
        messages: Array<{ kind: string; payload?: Record<string, unknown> }>;
      };
      const coding = tJson.tickets.find((t) => t.id === codingId);
      const research = tJson.tickets.find((t) => t.id === researchId);
      const zeroCommit = tJson.tickets.find((t) => t.id === zeroCommitId);
      expect(coding?.status).toBe("merged");
      expect(research?.status).toBe("merged");
      expect(zeroCommit?.status).toBe("merged");
      const mergeCards = dJson.messages.filter(
        (m) => m.kind === "decision_card" && m.payload?.mergeQueueDecision === true,
      );
      expect(mergeCards).toHaveLength(0);
    }, { timeout: 5000 });

    // All 3 ran genuinely concurrently in isolated worktrees
    expect(maxConcurrent).toBe(3);
    expect(workerCwds.get(codingId)).not.toBe(repoDir);
    expect(workerCwds.get(researchId)).not.toBe(repoDir);
    expect(workerCwds.get(zeroCommitId)).not.toBe(repoDir);

    // Dirty main files and stash list remain completely untouched
    expect(fs.readFileSync(path.join(repoDir, "README.md"), "utf8")).toBe(
      "# Game with local WIP edits\n",
    );
    expect(fs.readFileSync(path.join(repoDir, "local-wip.txt"), "utf8")).toBe("do not touch\n");
    expect(git(repoDir, ["stash", "list"])).toBe("");

    // Both coding & research deliverables auto-merged into main cleanly
    expect(fs.readFileSync(path.join(repoDir, "score.ts"), "utf8")).toContain("score = 42");
    expect(
      fs.readFileSync(path.join(repoDir, "docs", "tech", "super-agent-research.md"), "utf8"),
    ).toContain("Super Agent Research");
  });

  it("Flow 20: pure research ticket runs in parallel with active serial_shared writer on non-Git repo while explicit serial_shared writers stay strictly serialized", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { httpBase, cookie, projectId, repoDir } = await setupProjectServer(fakeDriver);

    // Convert project directory to a non-Git workspace (worst-case fallback)
    fs.rmSync(path.join(repoDir, ".git"), { recursive: true, force: true });

    let writer1Id = "";
    let writer2Id = "";
    let researchId = "";

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const m = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const triggerId = m?.[1] ?? "trg-20";
      const res = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId: `${triggerId}-w1`,
            title: "核心代码写入任务 1",
            mandate: "修改核心代码模块 1",
            roleLabel: "Backend Engineer",
            workspaceMode: "serial_shared",
          },
          {
            kind: "accept",
            triggerId: `${triggerId}-res`,
            title: "架构调研：多代理编排方案可行性研究报告",
            mandate: "纯调研文档工单：只产出调研分析结论，严禁改动任何业务代码或已有文件。",
            roleLabel: "AI Architecture Research Analyst",
            workspaceMode: "isolated_worktree",
          },
          {
            kind: "accept",
            triggerId: `${triggerId}-w2`,
            title: "核心代码写入任务 2",
            mandate: "修改核心代码模块 2",
            roleLabel: "Backend Engineer",
            workspaceMode: "serial_shared",
          },
        ],
      })) as { results: Array<{ ticketId: string }> };
      writer1Id = res.results[0]!.ticketId;
      researchId = res.results[1]!.ticketId;
      writer2Id = res.results[2]!.ticketId;
    };

    let activeWriters = 0;
    let maxConcurrentWriters = 0;
    let researchRanAlongsideWriter1 = false;
    let writer1Running = false;
    let releaseWriter1!: () => void;
    const writer1Hold = new Promise<void>((r) => {
      releaseWriter1 = r;
    });

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl, ticketId }) => {
      if (ticketId === researchId) {
        if (writer1Running) {
          researchRanAlongsideWriter1 = true;
          releaseWriter1();
        }
        await callMcpTool(mcpHttpUrl!, "worker_report", {
          state: "ready",
          summary: "Research completed concurrently",
        });
        return;
      }

      activeWriters += 1;
      maxConcurrentWriters = Math.max(maxConcurrentWriters, activeWriters);
      if (ticketId === writer1Id) {
        writer1Running = true;
        await Promise.race([writer1Hold, new Promise((r) => setTimeout(r, 800))]);
        writer1Running = false;
      } else {
        await new Promise((r) => setTimeout(r, 40));
      }
      activeWriters -= 1;
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: `Writer ${ticketId} done`,
      });
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Run non-git serial writers + concurrent pure research" }),
    });

    await vi.waitFor(async () => {
      const tRes = await fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
        headers: { Cookie: cookie },
      });
      const tJson = (await tRes.json()) as { tickets: Array<{ id: string; status: string }> };
      expect(tJson.tickets).toHaveLength(3);
      expect(tJson.tickets.every((t) => t.status === "merged")).toBe(true);
    }, { timeout: 5000 });

    expect(researchRanAlongsideWriter1).toBe(true);
    expect(maxConcurrentWriters).toBe(1);
  });

  it("Flow 21: preserves explicit dependsOn order while independent siblings execute in parallel and wakes serial_shared FIFO without starvation", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { httpBase, cookie, projectId, repoDir } = await setupProjectServer(fakeDriver);

    // Make main dirty to ensure dependsOn + parallel siblings both work on dirty repo
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Dirty main for Flow 21\n", "utf8");

    let indep1Id = "";
    let indep2Id = "";
    let dependentId = "";
    const startOrder: string[] = [];

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const m = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const triggerId = m?.[1] ?? "trg-21";
      const r1 = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId: `${triggerId}-i1`,
            title: "独立调研 A",
            mandate: "纯调研：分析模块 A 并通过汇报返回结果，严禁修改代码。",
            roleLabel: "Research Analyst",
            workspaceMode: "isolated_worktree",
          },
          {
            kind: "accept",
            triggerId: `${triggerId}-i2`,
            title: "独立调研 B",
            mandate: "纯调研：分析模块 B 并通过汇报返回结果，严禁修改代码。",
            roleLabel: "Research Analyst",
            workspaceMode: "isolated_worktree",
          },
        ],
      })) as { results: Array<{ ticketId: string }> };
      indep1Id = r1.results[0]!.ticketId;
      indep2Id = r1.results[1]!.ticketId;

      const r2 = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId: `${triggerId}-dep`,
            title: "汇总任务 C（依赖 A 与 B）",
            mandate: "纯调研：待 A 与 B 全部完成后汇总结论，不修改代码。",
            roleLabel: "Research Analyst",
            workspaceMode: "isolated_worktree",
            dependsOn: [indep1Id, indep2Id],
          },
        ],
      })) as { results: Array<{ ticketId: string }> };
      dependentId = r2.results[0]!.ticketId;
    };

    let activeIndep = 0;
    let maxIndepConcurrent = 0;
    let releasePair!: () => void;
    const pairBarrier = new Promise<void>((r) => {
      releasePair = r;
    });
    const finishedBeforeDep = new Set<string>();

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl, ticketId }) => {
      startOrder.push(ticketId);
      if (ticketId === indep1Id || ticketId === indep2Id) {
        activeIndep += 1;
        maxIndepConcurrent = Math.max(maxIndepConcurrent, activeIndep);
        if (activeIndep >= 2) {
          releasePair();
        }
        await Promise.race([pairBarrier, new Promise((r) => setTimeout(r, 600))]);
        activeIndep -= 1;
        finishedBeforeDep.add(ticketId);
      } else if (ticketId === dependentId) {
        // Dependent MUST NOT start until both upstream tickets finished!
        expect(finishedBeforeDep.has(indep1Id)).toBe(true);
        expect(finishedBeforeDep.has(indep2Id)).toBe(true);
      }
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: `${ticketId} done`,
      });
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Run A & B in parallel then C after both" }),
    });

    await vi.waitFor(async () => {
      const tRes = await fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
        headers: { Cookie: cookie },
      });
      const tJson = (await tRes.json()) as { tickets: Array<{ id: string; status: string }> };
      expect(tJson.tickets).toHaveLength(3);
      expect(tJson.tickets.every((t) => t.status === "merged")).toBe(true);
    }, { timeout: 5000 });

    expect(maxIndepConcurrent).toBe(2);
    expect(startOrder[2]).toBe(dependentId);
  });

  it("Flow 22: ignores self-kill SIGTERM after worker_request_merge to prevent decision-card spam, and approve_merge finishes with outcome_card & downstream wakeup", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { httpBase, cookie, projectId, repoDir } = await setupProjectServer(fakeDriver);

    fs.mkdirSync(path.join(repoDir, "docs", "_ledger"), { recursive: true });
    fs.writeFileSync(path.join(repoDir, "docs", "_ledger", "CONSTRAINTS.md"), "rule: base\n", "utf8");
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-q", "-m", "seed constraints"]);

    let ticketA = "";
    let ticketB = "";

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const m = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const triggerId = m?.[1] ?? "trg-22";
      const r1 = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId: `${triggerId}-a`,
            title: "受保护文档修改任务 A",
            mandate: "更新 CONSTRAINTS.md 规则",
            roleLabel: "Backend Engineer",
            workspaceMode: "isolated_worktree",
          },
        ],
      })) as { results: Array<{ ticketId: string }> };
      ticketA = r1.results[0]!.ticketId;

      const r2 = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId: `${triggerId}-b`,
            title: "下游任务 B",
            mandate: "新增 after.ts 模块",
            roleLabel: "Backend Engineer",
            workspaceMode: "isolated_worktree",
            dependsOn: [ticketA],
          },
        ],
      })) as { results: Array<{ ticketId: string }> };
      ticketB = r2.results[0]!.ticketId;
    };

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl, ticketId, cwd }) => {
      if (ticketId === ticketA) {
        // Diverge main & worktree on protected CONSTRAINTS.md to guarantee a genuine L2 escalation
        fs.writeFileSync(path.join(repoDir, "docs", "_ledger", "CONSTRAINTS.md"), "rule: main-conflict\n", "utf8");
        git(repoDir, ["add", "docs/_ledger/CONSTRAINTS.md"]);
        git(repoDir, ["commit", "-q", "-m", "main edit constraints"]);

        fs.writeFileSync(path.join(cwd, "docs", "_ledger", "CONSTRAINTS.md"), "rule: worker-a\n", "utf8");
        git(cwd, ["add", "docs/_ledger/CONSTRAINTS.md"]);
        git(cwd, ["commit", "-q", "-m", "worker edit constraints"]);

        await callMcpTool(mcpHttpUrl!, "worker_request_merge", {
          summary: "Edited constraints",
        });
        // Simulate stop_session SIGTERM unwinding startSession right after worker_request_merge!
        throw new Error("ACP subprocess exited (code 143) while awaiting response.");
      }
      if (ticketId === ticketB) {
        fs.writeFileSync(path.join(cwd, "after.ts"), "export const after = true;\n", "utf8");
        git(cwd, ["add", "after.ts"]);
        git(cwd, ["commit", "-q", "-m", "feat: add after.ts"]);
        await callMcpTool(mcpHttpUrl!, "worker_request_merge", {
          summary: "Added after.ts",
        });
      }
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Run A with constraints conflict then downstream B" }),
    });

    let pendingMergeCardId = "";
    let ticketAWorktreePath = "";
    await vi.waitFor(async () => {
      const [tRes, dRes] = await Promise.all([
        fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
          headers: { Cookie: cookie },
        }),
        fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
          headers: { Cookie: cookie },
        }),
      ]);
      const tJson = (await tRes.json()) as {
        tickets: Array<{ id: string; status: string; worktreePath: string | null }>;
      };
      const dJson = (await dRes.json()) as {
        messages: Array<{ id: string; kind: string; status: string; payload?: Record<string, unknown> }>;
      };
      const a = tJson.tickets.find((x) => x.id === ticketA);
      const b = tJson.tickets.find((x) => x.id === ticketB);
      expect(a?.status).toBe("merge_blocked");
      expect(b?.status).toBe("waiting_deps");
      ticketAWorktreePath = a?.worktreePath ?? "";
      const cards = dJson.messages.filter(
        (m) =>
          m.kind === "decision_card" &&
          m.status === "pending_decision" &&
          m.payload?.ticketId === ticketA &&
          m.payload?.mergeQueueDecision === true,
      );
      expect(cards).toHaveLength(1);
      pendingMergeCardId = cards[0]!.id;
    }, { timeout: 5000 });

    // Settle window: verify NO auto-heal respawn or duplicate decision card!
    await new Promise((r) => setTimeout(r, 250));
    const sessionsForA = fakeDriver.workerSessions.filter((s) => s.ticketId === ticketA);
    expect(sessionsForA).toHaveLength(1);

    const dCheck = await fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
      headers: { Cookie: cookie },
    });
    const dCheckJson = (await dCheck.json()) as {
      messages: Array<{ id: string; kind: string; status: string; payload?: Record<string, unknown> }>;
    };
    const pendingCardsAfterWait = dCheckJson.messages.filter(
      (m) =>
        m.kind === "decision_card" &&
        m.status === "pending_decision" &&
        m.payload?.ticketId === ticketA,
    );
    expect(pendingCardsAfterWait).toHaveLength(1);

    // Resolve the constraints conflict inside ticketA's worktree (rebase onto main cleanly), then click "确认合入主干"
    git(ticketAWorktreePath, ["reset", "--soft", "main"]);
    fs.writeFileSync(path.join(ticketAWorktreePath, "docs", "_ledger", "CONSTRAINTS.md"), "rule: resolved\n", "utf8");
    git(ticketAWorktreePath, ["add", "docs/_ledger/CONSTRAINTS.md"]);
    git(ticketAWorktreePath, ["commit", "-q", "-m", "resolve constraints"]);

    const resolveRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/decisions/${pendingMergeCardId}/resolve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          choice: "approve_merge",
          choiceLabel: "确认合入主干并清理 Worktree",
        }),
      },
    );
    expect(resolveRes.status).toBe(200);

    await vi.waitFor(async () => {
      const [tRes, dRes] = await Promise.all([
        fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
          headers: { Cookie: cookie },
        }),
        fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
          headers: { Cookie: cookie },
        }),
      ]);
      const tJson = (await tRes.json()) as {
        tickets: Array<{ id: string; status: string }>;
      };
      const dJson = (await dRes.json()) as {
        messages: Array<{ id: string; kind: string; status: string; payload?: Record<string, unknown> }>;
      };
      expect(tJson.tickets.find((x) => x.id === ticketA)?.status).toBe("merged");
      expect(tJson.tickets.find((x) => x.id === ticketB)?.status).toBe("merged");
      expect(
        dJson.messages.filter(
          (m) =>
            m.kind === "decision_card" &&
            m.status === "pending_decision" &&
            m.payload?.ticketId === ticketA,
        ),
      ).toHaveLength(0);
      expect(
        dJson.messages.some(
          (m) => m.kind === "outcome_card" && m.payload?.ticketId === ticketA,
        ),
      ).toBe(true);
    }, { timeout: 5000 });

    expect(fs.readFileSync(path.join(repoDir, "after.ts"), "utf8")).toContain("after = true");
  });

  it("Flow 23: does not respawn attempt 2 when in-flight deliver_input fails during worker_request_merge stop_session, merges cleanly, and wakes dependent ticket", async () => {
    const fakeDriver = new FakeAcpDriver();
    fakeDriver.serializeSendPromptBehindTurn = true;
    const { httpBase, cookie, projectId, repoDir } = await setupProjectServer(fakeDriver);

    let ticketA = "";
    let ticketB = "";
    let aStartedResolve!: () => void;
    const aStarted = new Promise<void>((res) => {
      aStartedResolve = res;
    });
    let allowAFinish!: () => void;
    const aGate = new Promise<void>((res) => {
      allowAFinish = res;
    });

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const m = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const triggerId = m?.[1] ?? "trg-23";
      if (!ticketA) {
        const r1 = (await callMcpTool(mcpHttpUrl!, "coord_route", {
          decisions: [
            {
              kind: "accept",
              triggerId: `${triggerId}-a`,
              title: "上游任务 A",
              mandate: "创建 flow23-a.ts",
              roleLabel: "Backend Engineer",
              workspaceMode: "isolated_worktree",
            },
          ],
        })) as { results: Array<{ ticketId: string }> };
        ticketA = r1.results[0]!.ticketId;

        const r2 = (await callMcpTool(mcpHttpUrl!, "coord_route", {
          decisions: [
            {
              kind: "accept",
              triggerId: `${triggerId}-b`,
              title: "下游任务 B",
              mandate: "创建 flow23-b.ts",
              roleLabel: "Backend Engineer",
              workspaceMode: "isolated_worktree",
              dependsOn: [ticketA],
            },
          ],
        })) as { results: Array<{ ticketId: string }> };
        ticketB = r2.results[0]!.ticketId;
      } else {
        await callMcpTool(mcpHttpUrl!, "coord_route", {
          decisions: [
            {
              kind: "attach",
              triggerId,
              ticketId: ticketA,
              note: "补充只读上下文同步",
            },
          ],
        });
      }
    };

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl, ticketId, cwd }) => {
      if (ticketId === ticketA) {
        aStartedResolve();
        await aGate;
        // Consume any pending input via worker_check_inputs so worker_request_merge passes the guard
        await callMcpTool(mcpHttpUrl!, "worker_check_inputs", {});
        fs.writeFileSync(path.join(cwd, "flow23-a.ts"), "export const a = 23;\n", "utf8");
        git(cwd, ["add", "flow23-a.ts"]);
        git(cwd, ["commit", "-q", "-m", "feat: flow23-a"]);
        await callMcpTool(mcpHttpUrl!, "worker_request_merge", {
          summary: "Added flow23-a.ts",
        });
      } else if (ticketId === ticketB) {
        fs.writeFileSync(path.join(cwd, "flow23-b.ts"), "export const b = 23;\n", "utf8");
        git(cwd, ["add", "flow23-b.ts"]);
        git(cwd, ["commit", "-q", "-m", "feat: flow23-b"]);
        await callMcpTool(mcpHttpUrl!, "worker_request_merge", {
          summary: "Added flow23-b.ts",
        });
      }
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "派发 A 与依赖下游 B" }),
    });

    await aStarted;

    // Enqueue a follow-up attach while A is mid-turn so deliver_input queues on turnChain behind onWorkerSession
    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "补充说明：检查并继续 A" }),
    });

    // Wait until deliver_input has picked up the input and queued sendPrompt behind turnChain
    await new Promise((r) => setTimeout(r, 150));
    allowAFinish();

    await vi.waitFor(async () => {
      const tRes = await fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
        headers: { Cookie: cookie },
      });
      const tJson = (await tRes.json()) as {
        tickets: Array<{ id: string; status: string }>;
      };
      expect(tJson.tickets.find((x) => x.id === ticketA)?.status).toBe("merged");
      expect(tJson.tickets.find((x) => x.id === ticketB)?.status).toBe("merged");
    }, { timeout: 6000 });

    await new Promise((r) => setTimeout(r, 200));
    const sessionsForA = fakeDriver.workerSessions.filter((s) => s.ticketId === ticketA);
    expect(sessionsForA).toHaveLength(1);
    expect(fs.existsSync(path.join(repoDir, "flow23-a.ts"))).toBe(true);
    expect(fs.existsSync(path.join(repoDir, "flow23-b.ts"))).toBe(true);
  });

  it("Flow 24: hands off worker on quota exhaustion to equivalent cross-CLI model with high-fidelity context + MCP read/search, and stops on exhausted/weak-only pool", async () => {
    const fakeDriver = new FakeAcpDriver();
    fakeDriver.providersOverride = [
      {
        id: "opencode2",
        displayName: "OpenCode ACP",
        available: true,
        resolvedPath: "/usr/local/bin/opencode",
        version: "2.1.0",
        supportsHttpMcp: true,
        supportsStdioMcp: true,
        models: [
          { id: "google-ai-plan/gemini-4-neon", name: "Gemini 4 Neon" },
          { id: "opencode-go/glm-5.3-flash", name: "GLM 5.3 Flash" },
          { id: "opencode/minimax-m2.5-free", name: "Minimax M2.5 Free" },
        ],
      },
      {
        id: "antigravity",
        displayName: "Antigravity ACP",
        available: true,
        resolvedPath: "/usr/local/bin/agy",
        version: "1.5.25",
        supportsHttpMcp: false,
        supportsStdioMcp: true,
        models: [{ id: "gemini-4-neon", name: "Gemini 4 Neon" }],
      },
    ];

    const { server, httpBase, cookie, projectId, repoDir } =
      await setupProjectServer(fakeDriver);

    // Configure coding worker on opencode2 google-ai-plan/gemini-4-neon + only weak fallback
    const settingsRes = await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        workerAgent: "opencode2",
        workerModel: "google-ai-plan/gemini-4-neon",
        taskRouting: {
          coding: {
            enabled: true,
            providerId: "opencode2",
            modelId: "google-ai-plan/gemini-4-neon",
            fallbacks: [
              { providerId: "opencode2", modelId: "opencode-go/glm-5.3-flash" },
              { providerId: "opencode2", modelId: "opencode/minimax-m2.5-free" },
            ],
          },
        },
      }),
    });
    expect(settingsRes.ok).toBe(true);

    let ticketId = "";
    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const m = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const triggerId = m?.[1] ?? "trg-24";
      const isSecondDispatch = prompt.includes("第二个Quota工单");
      const r = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: isSecondDispatch ? "第二个Quota工单" : "核心战斗系统切换验证",
            mandate: isSecondDispatch ? "创建 flow24-b.ts" : "创建 flow24-a.ts",
            roleLabel: "Backend Engineer",
            workspaceMode: "isolated_worktree",
          },
        ],
      })) as { results: Array<{ ticketId: string }> };
      ticketId = r.results[0]!.ticketId;
    };

    let readSessionOk = false;
    let searchSessionOk = false;
    let handoffPromptText = "";
    let handoffWorktreeUntouched = false;

    fakeDriver.onWorkerSession = async ({
      providerId,
      cwd,
      mcpHttpUrl,
      initialPrompt,
      resumeSessionId,
      sessionId,
      onUpdate,
    }) => {
      if (providerId === "opencode2") {
        // Emit prior conversation turn and bulky tool stdout before hitting Google AI Ultra quota
        onUpdate?.({
          sessionId,
          type: "tool_call",
          raw: {
            toolCallId: "tc-24",
            title: "read_file README.md",
            kind: "read",
            status: "completed",
            rawOutput: `FLOW24_NOISY_READ_${"n".repeat(400)}`,
          },
        });
        onUpdate?.({
          sessionId,
          type: "agent_message_chunk",
          text: "已在 worktree 起草 flow24-a.ts 第一版，准备补测试前触发配额。",
        });
        fs.writeFileSync(path.join(cwd, "flow24-a.ts"), "export const v = 1;\n");
        throw new Error(
          "ACP error (-32603): Internal error: You've reached your monthly Google AI Ultra allowance in third-party apps. Switch to a Gemini API key or wait for it to reset.",
        );
      }

      // Antigravity second leg
      expect(providerId).toBe("antigravity");
      expect(resumeSessionId).toBeNull();
      handoffPromptText = initialPrompt;
      handoffWorktreeUntouched = fs
        .readdirSync(cwd)
        .every((name) => !name.includes("handoff"));

      const readRes = (await callMcpTool(mcpHttpUrl!, "worker_read_session", {
        scope: "conversation",
        afterSeq: 0,
        limit: 20,
      })) as { entries: Array<{ body: string }> };
      readSessionOk = readRes.entries.some((e) =>
        e.body.includes("已在 worktree 起草 flow24-a.ts 第一版"),
      );

      const searchRes = (await callMcpTool(mcpHttpUrl!, "worker_search_session", {
        query: "起草 flow24-a.ts",
      })) as { hits: Array<{ snippet: string }> };
      searchSessionOk = searchRes.hits.length >= 1;

      fs.writeFileSync(path.join(cwd, "flow24-a.ts"), "export const v = 24;\n");
      git(cwd, ["add", "flow24-a.ts"]);
      git(cwd, ["commit", "-q", "-m", "feat: flow24 complete"]);
      await callMcpTool(mcpHttpUrl!, "worker_request_merge", {
        summary: "Completed flow24 after cross-CLI handoff",
      });
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "实现核心战斗系统切换验证" }),
    });

    await expect(
      vi.waitFor(
        async () => {
          const tRes = await fetch(
            `${httpBase}/api/projects/${projectId}/scheduling/tickets`,
            { headers: { Cookie: cookie } },
          );
          const tJson = (await tRes.json()) as {
            tickets: Array<{ id: string; status: string; providerId: string; modelId: string }>;
          };
          const t = tJson.tickets.find((x) => x.id === ticketId);
          expect(t?.status).toBe("merged");
        },
        { timeout: 10_000 },
      ),
    ).resolves.toBeUndefined();

    const sessionsT1 = fakeDriver.workerSessions.filter((s) => s.ticketId === ticketId);
    expect(sessionsT1.map((s) => s.providerId)).toEqual(["opencode2", "antigravity"]);
    expect(sessionsT1[1]!.cwd).toBe(sessionsT1[0]!.cwd);
    expect(handoffPromptText).toContain("已在 worktree 起草 flow24-a.ts 第一版");
    expect(handoffPromptText).not.toContain("FLOW24_NOISY_READ_");
    expect(handoffWorktreeUntouched).toBe(true);
    expect(readSessionOk).toBe(true);
    expect(searchSessionOk).toBe(true);
    expect(fs.existsSync(path.join(repoDir, "flow24-a.ts"))).toBe(true);

    const interRows = server.db
      .prepare("SELECT * FROM scheduling_interactions WHERE ticket_id = ?")
      .all(ticketId) as Array<{ kind: string; from_provider_id: string; to_provider_id: string }>;
    expect(interRows).toHaveLength(1);
    expect(interRows[0]).toMatchObject({
      kind: "handoff",
      from_provider_id: "opencode2",
      to_provider_id: "antigravity",
    });

    const cooldownRes = await fetch(`${httpBase}/api/runtime/quota-cooldowns`, {
      headers: { Cookie: cookie },
    });
    const cooldownJson = (await cooldownRes.json()) as {
      cooldowns: Array<{ quotaPoolKey: string }>;
    };
    expect(cooldownJson.cooldowns.map((c) => c.quotaPoolKey)).toContain(
      "opencode2:google-ai-plan",
    );

    // Sub-case 24b: Now also exhaust antigravity -> second ticket hits quota, rejects weak fallbacks, stops cleanly!
    fakeDriver.onWorkerSession = async () => {
      throw new Error("quota exceeded: antigravity gemini weekly limit reached");
    };

    const prevTicketId = ticketId;
    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "第二个Quota工单" }),
    });

    await expect(
      vi.waitFor(
        async () => {
          const tRes = await fetch(
            `${httpBase}/api/projects/${projectId}/scheduling/tickets`,
            { headers: { Cookie: cookie } },
          );
          const tJson = (await tRes.json()) as {
            tickets: Array<{ id: string; status: string; worktreePath: string | null }>;
          };
          const t2 = tJson.tickets.find((x) => x.id !== prevTicketId);
          expect(t2?.status).toBe("failed");
          if (t2?.worktreePath) {
            expect(fs.existsSync(t2.worktreePath)).toBe(true);
          }
        },
        { timeout: 10_000 },
      ),
    ).resolves.toBeUndefined();

    const sessionsT2 = fakeDriver.workerSessions.filter((s) => s.ticketId !== prevTicketId);
    // Proactively bypassed cooled opencode2 -> tried antigravity once -> rejected weak flash/free -> stopped!
    expect(sessionsT2.map((s) => s.providerId)).toEqual(["antigravity"]);
  }, 15_000);

  it("Flow 25: fails over Coordinator seamlessly on quota exhaustion to equivalent cross-CLI model without blocking producer", async () => {
    const fakeDriver = new FakeAcpDriver();
    fakeDriver.providersOverride = [
      {
        id: "opencode2",
        displayName: "OpenCode ACP",
        available: true,
        resolvedPath: "/usr/local/bin/opencode",
        version: "2.1.0",
        supportsHttpMcp: true,
        supportsStdioMcp: true,
        models: [{ id: "google-ai-plan/gemini-4-neon", name: "Gemini 4 Neon" }],
      },
      {
        id: "antigravity",
        displayName: "Antigravity ACP",
        available: true,
        resolvedPath: "/usr/local/bin/agy",
        version: "1.5.25",
        supportsHttpMcp: false,
        supportsStdioMcp: true,
        models: [{ id: "gemini-4-neon", name: "Gemini 4 Neon" }],
      },
    ];

    const { httpBase, cookie, projectId } = await setupProjectServer(fakeDriver);
    await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        dispatcherAgent: "opencode2",
        dispatcherModel: "google-ai-plan/gemini-4-neon",
      }),
    });

    fakeDriver.onCoordinatorTurn = async ({ providerId, mcpHttpUrl, prompt }) => {
      if (providerId === "opencode2") {
        throw new Error(
          "ACP error (-32603): Internal error: You've reached your monthly Google AI Ultra allowance in third-party apps.",
        );
      }
      const m = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const triggerId = m?.[1] ?? "trg-25";
      await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "总控容灾接管工单",
            mandate: "创建 flow25.ts",
            roleLabel: "Backend Engineer",
          },
        ],
      });
    };

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl, cwd }) => {
      fs.writeFileSync(path.join(cwd, "flow25.ts"), "export const f25 = true;\n");
      git(cwd, ["add", "flow25.ts"]);
      git(cwd, ["commit", "-q", "-m", "feat: flow25"]);
      await callMcpTool(mcpHttpUrl!, "worker_request_merge", { summary: "ok" });
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "测试总控额度自动接管" }),
    });

    await vi.waitFor(
      async () => {
        const tRes = await fetch(
          `${httpBase}/api/projects/${projectId}/scheduling/tickets`,
          { headers: { Cookie: cookie } },
        );
        const tJson = (await tRes.json()) as {
          tickets: Array<{ status: string; title: string }>;
        };
        expect(tJson.tickets[0]?.status).toBe("merged");
      },
      { timeout: 6000 },
    );

    expect(fakeDriver.coordinatorTurns.map((t) => t.providerId)).toEqual([
      "opencode2",
      "antigravity",
    ]);
    expect(fakeDriver.invalidatedCoordinators).toContain(projectId);
  }, 15_000);

  it("Flow 26 (Phase B): executes read-only worker_consult_peer across CLIs and enforces maxConsultsPerTicket guard", async () => {
    const fakeDriver = new FakeAcpDriver();
    fakeDriver.providersOverride = [
      {
        id: "opencode2",
        displayName: "OpenCode ACP",
        available: true,
        resolvedPath: "/usr/local/bin/opencode",
        version: "2.1.0",
        supportsHttpMcp: true,
        supportsStdioMcp: true,
        models: [{ id: "opencode-go/qwen3.8-max", name: "Qwen 3.8 Max" }],
      },
      {
        id: "antigravity",
        displayName: "Antigravity ACP",
        available: true,
        resolvedPath: "/usr/local/bin/agy",
        version: "1.5.25",
        supportsHttpMcp: false,
        supportsStdioMcp: true,
        models: [{ id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" }],
      },
    ];

    const { server, httpBase, cookie, projectId } =
      await setupProjectServer(fakeDriver);
    await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        workerAgent: "opencode2",
        workerModel: "opencode-go/qwen3.8-max",
        modelFallbackPolicy: {
          crossCliConsultEnabled: true,
          maxConsultsPerTicket: 1,
        },
      }),
    });

    let ticketId = "";
    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const triggerId = /\[triggerId=([^\]]+)\]/.exec(prompt)?.[1] ?? "trg-26";
      const r = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "跨 CLI 只读专家会诊验证",
            mandate: "创建 flow26.ts 并先向异构专家咨询锁策略",
            roleLabel: "Backend Engineer",
          },
        ],
      })) as { results: Array<{ ticketId: string }> };
      ticketId = r.results[0]!.ticketId;
    };

    let consultReply: Record<string, unknown> | null = null;
    let secondConsultErr = "";
    fakeDriver.onWorkerSession = async ({ role, mcpHttpUrl, cwd, initialPrompt }) => {
      if (role === "peer") {
        expect(initialPrompt).toContain("只读会诊");
        return "建议采用原子 SQLite 状态转换并禁止持有同步锁时 await I/O。";
      }
      consultReply = (await callMcpTool(mcpHttpUrl!, "worker_consult_peer", {
        question: "请审查 flow26 的并发状态锁策略",
        focusFiles: ["README.md"],
      })) as Record<string, unknown>;
      try {
        await callMcpTool(mcpHttpUrl!, "worker_consult_peer", {
          question: "第二次超出次数限制",
        });
      } catch (err) {
        secondConsultErr = err instanceof Error ? err.message : String(err);
      }
      fs.writeFileSync(path.join(cwd, "flow26.ts"), "export const lockSafe = true;\n");
      git(cwd, ["add", "flow26.ts"]);
      git(cwd, ["commit", "-q", "-m", "feat: flow26"]);
      await callMcpTool(mcpHttpUrl!, "worker_request_merge", { summary: "ok" });
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "测试跨 CLI 只读会诊" }),
    });

    await expect(
      vi.waitFor(
        async () => {
          const tRes = await fetch(
            `${httpBase}/api/projects/${projectId}/scheduling/tickets`,
            { headers: { Cookie: cookie } },
          );
          const tJson = (await tRes.json()) as {
            tickets: Array<{ id: string; status: string }>;
          };
          expect(tJson.tickets.find((x) => x.id === ticketId)?.status).toBe("merged");
        },
        { timeout: 10_000 },
      ),
    ).resolves.toBeUndefined();

    expect(consultReply?.advice).toContain("原子 SQLite 状态转换");
    expect(secondConsultErr).toMatch(/上限|limit|exceeded/i);
    const peerSession = fakeDriver.workerSessions.find((s) => s.role === "peer");
    expect(peerSession?.providerId).toBe("antigravity");
    expect(peerSession?.sandboxPolicy?.allowFileWrites).toBe(false);
    expect(peerSession?.sandboxPolicy?.allowShell).toBe(false);
    expect(peerSession?.stopped).toBe(true);

    const interRows = server.db
      .prepare("SELECT * FROM scheduling_interactions WHERE ticket_id = ? AND kind = 'consult'")
      .all(ticketId) as Array<{ from_provider_id: string; to_provider_id: string }>;
    expect(interRows).toHaveLength(1);
    expect(interRows[0]).toMatchObject({
      from_provider_id: "opencode2",
      to_provider_id: "antigravity",
    });
  }, 15_000);

  it("Flow 27 (Phase B): supports heterogeneous worker_request_review and automatic pre-merge blind review fix bounce", async () => {
    const fakeDriver = new FakeAcpDriver();
    fakeDriver.providersOverride = [
      {
        id: "opencode2",
        displayName: "OpenCode ACP",
        available: true,
        resolvedPath: "/usr/local/bin/opencode",
        version: "2.1.0",
        supportsHttpMcp: true,
        supportsStdioMcp: true,
        models: [{ id: "google-ai-plan/gemini-4-neon", name: "Gemini 4 Neon" }],
      },
      {
        id: "antigravity",
        displayName: "Antigravity ACP",
        available: true,
        resolvedPath: "/usr/local/bin/agy",
        version: "1.5.25",
        supportsHttpMcp: false,
        supportsStdioMcp: true,
        models: [
          { id: "gemini-4-neon", name: "Gemini 4 Neon" },
          { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
        ],
      },
    ];

    const { server, httpBase, cookie, projectId, repoDir } =
      await setupProjectServer(fakeDriver);
    await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        workerAgent: "opencode2",
        workerModel: "google-ai-plan/gemini-4-neon",
        modelFallbackPolicy: {
          autoPreMergeReviewEnabled: true,
        },
      }),
    });

    let ticketId = "";
    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const triggerId = /\[triggerId=([^\]]+)\]/.exec(prompt)?.[1] ?? "trg-27";
      const r = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "合入前异构盲审自动返修验证",
            mandate: "创建 flow27.ts 并确保 export checkPass = true",
            roleLabel: "Backend Engineer",
          },
        ],
      })) as { results: Array<{ ticketId: string }> };
      ticketId = r.results[0]!.ticketId;
    };

    let workerRuns = 0;
    let reviewCalls = 0;
    let explicitReviewVerdict = "";
    fakeDriver.onWorkerSession = async ({ role, providerId, modelId, mcpHttpUrl, cwd }) => {
      if (role === "peer") {
        expect(providerId).toBe("antigravity");
        expect(modelId).toBe("claude-sonnet-5-5");
        reviewCalls += 1;
        if (reviewCalls === 1) {
          // Explicit worker_request_review call -> request_changes P1
          return JSON.stringify({
            verdict: "request_changes",
            severity: "p1",
            summary: "checkPass is false",
            findings: [{ file: "flow27.ts", severity: "p1", issue: "checkPass must be true" }],
          });
        }
        if (reviewCalls === 2) {
          // Automatic pre-merge review #1 -> block hard_fail, triggering 1 auto-fix bounce
          return JSON.stringify({
            verdict: "block",
            severity: "hard_fail",
            summary: "Missing doc comment required by acceptance criteria",
            findings: [{ file: "flow27.ts", severity: "hard_fail", issue: "Add fix=true export" }],
          });
        }
        return JSON.stringify({
          verdict: "approve",
          severity: "none",
          summary: "LGTM after fix",
          findings: [],
        });
      }

      workerRuns += 1;
      if (workerRuns === 1) {
        fs.writeFileSync(path.join(cwd, "flow27.ts"), "export const checkPass = false;\n");
        git(cwd, ["add", "flow27.ts"]);
        git(cwd, ["commit", "-q", "-m", "feat: v1"]);
        const rev = (await callMcpTool(mcpHttpUrl!, "worker_request_review", {
          focusAreas: ["correctness"],
        })) as { verdict: string };
        explicitReviewVerdict = rev.verdict;
        fs.writeFileSync(path.join(cwd, "flow27.ts"), "export const checkPass = true;\n");
        git(cwd, ["add", "flow27.ts"]);
        git(cwd, ["commit", "-q", "-m", "feat: v2"]);
        await callMcpTool(mcpHttpUrl!, "worker_request_merge", { summary: "v2" });
      } else {
        fs.writeFileSync(
          path.join(cwd, "flow27.ts"),
          "export const checkPass = true;\nexport const fixed = true;\n",
        );
        git(cwd, ["add", "flow27.ts"]);
        git(cwd, ["commit", "-q", "-m", "fix: pass blind review"]);
        await callMcpTool(mcpHttpUrl!, "worker_request_merge", { summary: "fixed" });
      }
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "测试合入前异构盲审" }),
    });

    await expect(
      vi.waitFor(
        async () => {
          const tRes = await fetch(
            `${httpBase}/api/projects/${projectId}/scheduling/tickets`,
            { headers: { Cookie: cookie } },
          );
          const tJson = (await tRes.json()) as {
            tickets: Array<{ id: string; status: string }>;
          };
          expect(tJson.tickets.find((x) => x.id === ticketId)?.status).toBe("merged");
        },
        { timeout: 12_000 },
      ),
    ).resolves.toBeUndefined();

    expect(explicitReviewVerdict).toBe("request_changes");
    expect(workerRuns).toBe(2);
    expect(reviewCalls).toBe(3);
    expect(fs.readFileSync(path.join(repoDir, "flow27.ts"), "utf8")).toContain(
      "export const fixed = true;",
    );
    const reviews = server.db
      .prepare("SELECT * FROM scheduling_interactions WHERE ticket_id = ? AND kind = 'review'")
      .all(ticketId);
    expect(reviews).toHaveLength(3);
  }, 18_000);

  it("Flow 28 (Phase B): executes worker_delegate_stage, manual producer handoff API, and projects peer edges in Execution Trace", async () => {
    const fakeDriver = new FakeAcpDriver();
    fakeDriver.providersOverride = [
      {
        id: "opencode2",
        displayName: "OpenCode ACP",
        available: true,
        resolvedPath: "/usr/local/bin/opencode",
        version: "2.1.0",
        supportsHttpMcp: true,
        supportsStdioMcp: true,
        models: [{ id: "opencode-go/qwen3.8-max", name: "Qwen 3.8 Max" }],
      },
      {
        id: "antigravity",
        displayName: "Antigravity ACP",
        available: true,
        resolvedPath: "/usr/local/bin/agy",
        version: "1.5.25",
        supportsHttpMcp: false,
        supportsStdioMcp: true,
        models: [{ id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" }],
      },
    ];

    const { httpBase, cookie, projectId, repoDir } =
      await setupProjectServer(fakeDriver);
    await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        workerAgent: "opencode2",
        workerModel: "opencode-go/qwen3.8-max",
      }),
    });

    let ticketId = "";
    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const triggerId = /\[triggerId=([^\]]+)\]/.exec(prompt)?.[1] ?? "trg-28";
      const r = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "全栈分段接棒与人工交接验证",
            mandate: "先完成 flow28-api.ts，再交棒 antigravity 完成 flow28-ui.ts",
            roleLabel: "Fullstack Engineer",
          },
        ],
      })) as { results: Array<{ ticketId: string }> };
      ticketId = r.results[0]!.ticketId;
    };

    let leg2Prompt = "";
    fakeDriver.onWorkerSession = async ({
      providerId,
      modelId,
      cwd,
      mcpHttpUrl,
      initialPrompt,
      resumeSessionId,
    }) => {
      if (providerId === "opencode2") {
        fs.writeFileSync(path.join(cwd, "flow28-api.ts"), "export const apiReady = true;\n");
        git(cwd, ["add", "flow28-api.ts"]);
        git(cwd, ["commit", "-q", "-m", "feat: backend api ready"]);
        await callMcpTool(mcpHttpUrl!, "worker_delegate_stage", {
          handoffSummary: "后端 flow28-api.ts 已提交完成",
          nextStageMandate: "请创建 flow28-ui.ts 并合入主干",
          targetTaskType: "frontend_ui",
          targetProviderId: "antigravity",
          targetModelId: "claude-sonnet-5-5",
        });
        return;
      }

      if (providerId === "antigravity" && modelId === "claude-sonnet-5-5") {
        expect(resumeSessionId).toBeNull();
        leg2Prompt = initialPrompt;
        fs.writeFileSync(path.join(cwd, "flow28-ui.ts"), "export const uiReady = true;\n");
        git(cwd, ["add", "flow28-ui.ts"]);
        git(cwd, ["commit", "-q", "-m", "feat: frontend ui ready"]);
        // Verify manual producer handoff API from a paused/failed state works cleanly in sub-case below:
        await callMcpTool(mcpHttpUrl!, "worker_request_merge", { summary: "full stack done" });
      }
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "启动全栈接棒工单" }),
    });

    await expect(
      vi.waitFor(
        async () => {
          const tRes = await fetch(
            `${httpBase}/api/projects/${projectId}/scheduling/tickets`,
            { headers: { Cookie: cookie } },
          );
          const tJson = (await tRes.json()) as {
            tickets: Array<{ id: string; status: string }>;
          };
          expect(tJson.tickets.find((x) => x.id === ticketId)?.status).toBe("merged");
        },
        { timeout: 10_000 },
      ),
    ).resolves.toBeUndefined();

    expect(leg2Prompt).toContain("后端 flow28-api.ts 已提交完成");
    expect(leg2Prompt).toContain("请创建 flow28-ui.ts 并合入主干");
    expect(fs.existsSync(path.join(repoDir, "flow28-api.ts"))).toBe(true);
    expect(fs.existsSync(path.join(repoDir, "flow28-ui.ts"))).toBe(true);

    // Interactions API & Execution Trace check
    const interRes = await fetch(
      `${httpBase}/api/projects/${projectId}/scheduling/tickets/${ticketId}/interactions`,
      { headers: { Cookie: cookie } },
    );
    expect(interRes.ok).toBe(true);
    const interJson = (await interRes.json()) as {
      interactions: Array<{ kind: string }>;
    };
    expect(interJson.interactions.some((i) => i.kind === "delegate")).toBe(true);

    const traceRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/trace?scope=all`,
      { headers: { Cookie: cookie } },
    );
    expect(traceRes.ok).toBe(true);
    const traceJson = (await traceRes.json()) as {
      edges: Array<{ kind: string }>;
      steps: Array<{ kind: string }>;
      nodes: Array<{ id: string }>;
    };
    expect(traceJson.edges.some((e) => e.kind === "delegate")).toBe(true);
    expect(traceJson.steps.some((s) => s.kind === "worker_delegate")).toBe(true);
    expect(
      traceJson.nodes.some((n) => n.id === `peer:${ticketId}:antigravity`),
    ).toBe(true);

    // Sub-case 28b: Manual Producer Handoff HTTP API on a newly failed ticket
    let manualTicketId = "";
    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const triggerId = /\[triggerId=([^\]]+)\]/.exec(prompt)?.[1] ?? "trg-28b";
      const r = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "手动跨 CLI 交接测试工单",
            mandate: "创建 flow28-manual.ts",
            roleLabel: "Backend Engineer",
          },
        ],
      })) as { results: Array<{ ticketId: string }> };
      manualTicketId = r.results[0]!.ticketId;
    };
    fakeDriver.onWorkerSession = async ({ providerId, mcpHttpUrl, cwd, initialPrompt }) => {
      if (providerId === "opencode2") {
        throw new Error("Executable 'opencode' not found"); // terminal_failure -> stopped/failed cleanly without auto-failover
      }
      expect(initialPrompt).toContain("制作人人工指定由 Claude 接力");
      fs.writeFileSync(path.join(cwd, "flow28-manual.ts"), "export const manual = 1;\n");
      git(cwd, ["add", "flow28-manual.ts"]);
      git(cwd, ["commit", "-q", "-m", "feat: manual handoff ok"]);
      await callMcpTool(mcpHttpUrl!, "worker_request_merge", { summary: "manual done" });
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "测试手动交接工单" }),
    });

    await expect(
      vi.waitFor(
        async () => {
          const tRes = await fetch(
            `${httpBase}/api/projects/${projectId}/scheduling/tickets`,
            { headers: { Cookie: cookie } },
          );
          const tJson = (await tRes.json()) as {
            tickets: Array<{ id: string; status: string }>;
          };
          expect(tJson.tickets.find((x) => x.id === manualTicketId)?.status).toBe("failed");
        },
        { timeout: 6000 },
      ),
    ).resolves.toBeUndefined();

    const handoffRes = await fetch(
      `${httpBase}/api/projects/${projectId}/scheduling/tickets/${manualTicketId}/handoff`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          providerId: "antigravity",
          modelId: "claude-sonnet-5-5",
          note: "制作人人工指定由 Claude 接力",
        }),
      },
    );
    expect(handoffRes.ok).toBe(true);

    await expect(
      vi.waitFor(
        async () => {
          const tRes = await fetch(
            `${httpBase}/api/projects/${projectId}/scheduling/tickets`,
            { headers: { Cookie: cookie } },
          );
          const tJson = (await tRes.json()) as {
            tickets: Array<{ id: string; status: string }>;
          };
          expect(tJson.tickets.find((x) => x.id === manualTicketId)?.status).toBe("merged");
        },
        { timeout: 6000 },
      ),
    ).resolves.toBeUndefined();
    expect(fs.existsSync(path.join(repoDir, "flow28-manual.ts"))).toBe(true);
  }, 15_000);

  it("Flow 29: resolves empty defaultModelId on Coordinator failover, keys opencode2:google-ai-plan without default, and skips cooled CLI on next turn", async () => {
    const fakeDriver = new FakeAcpDriver();
    fakeDriver.providersOverride = [
      {
        id: "opencode2",
        displayName: "OpenCode ACP",
        available: true,
        resolvedPath: "/usr/local/bin/opencode",
        version: "2.5.1",
        supportsHttpMcp: true,
        supportsStdioMcp: true,
        defaultModelId: "google-ai-plan/gemini-4-hydrogen",
        models: [
          {
            id: "google-ai-plan/gemini-4-hydrogen",
            name: "Google AI Ultra plan / Gemini 4 Hydrogen",
          },
          { id: "opencode-go/qwen3.8-max", name: "Qwen 3.8 Max" },
        ],
      } as unknown as NonNullable<FakeAcpDriver["providersOverride"]>[number],
      {
        id: "antigravity",
        displayName: "Antigravity ACP",
        available: true,
        resolvedPath: "/usr/local/bin/agy",
        version: "1.5.25",
        supportsHttpMcp: false,
        supportsStdioMcp: true,
        defaultModelId: "gemini-4-neon",
        models: [
          { id: "gemini-4-neon", name: "Gemini 4 Neon" },
          { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
        ],
      } as unknown as NonNullable<FakeAcpDriver["providersOverride"]>[number],
    ];

    const { server, httpBase, cookie, projectId, repoDir } =
      await setupProjectServer(fakeDriver);
    await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        dispatcherAgent: "opencode2",
        dispatcherModel: "",
      }),
    });

    let turnIndex = 0;
    fakeDriver.onCoordinatorTurn = async ({ providerId, mcpHttpUrl, prompt }) => {
      if (providerId === "opencode2") {
        throw new Error(
          "ACP error (-32603): Internal error: You've reached your monthly Google AI Ultra allowance in third-party apps. Switch to a Gemini API key or wait for it to reset.",
        );
      }
      turnIndex += 1;
      const triggerId = /\[triggerId=([^\]]+)\]/.exec(prompt)?.[1] ?? `trg-29-${turnIndex}`;
      const fileSlug = turnIndex === 1 ? "flow29-turn1.ts" : "flow29-turn2.ts";
      await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: `Flow 29 工单 #${turnIndex}`,
            mandate: `创建 ${fileSlug}`,
            roleLabel: "Backend Engineer",
          },
        ],
      });
    };

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl, cwd, initialPrompt }) => {
      const target = initialPrompt.includes("flow29-turn2.ts")
        ? "flow29-turn2.ts"
        : "flow29-turn1.ts";
      fs.writeFileSync(path.join(cwd, target), `export const ok = "${target}";\n`);
      git(cwd, ["add", target]);
      git(cwd, ["commit", "-q", "-m", `feat: ${target}`]);
      await callMcpTool(mcpHttpUrl!, "worker_request_merge", { summary: "ok" });
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Flow29 第一轮默认模型容灾测试" }),
    });

    await vi.waitFor(
      async () => {
        const tRes = await fetch(
          `${httpBase}/api/projects/${projectId}/scheduling/tickets`,
          { headers: { Cookie: cookie } },
        );
        const tJson = (await tRes.json()) as {
          tickets: Array<{ status: string }>;
        };
        expect(tJson.tickets.filter((t) => t.status === "merged")).toHaveLength(1);
      },
      { timeout: 8000 },
    );

    expect(
      fakeDriver.coordinatorTurns.map((t) => ({
        providerId: t.providerId,
        modelId: t.modelId,
      })),
    ).toEqual([
      { providerId: "opencode2", modelId: null },
      { providerId: "antigravity", modelId: "gemini-4-hydrogen" },
    ]);

    const cooldownRows = server.db
      .prepare("SELECT quota_pool_key FROM scheduling_quota_cooldowns")
      .all() as Array<{ quota_pool_key: string }>;
    expect(cooldownRows.map((r) => r.quota_pool_key)).toContain("opencode2:google-ai-plan");
    expect(cooldownRows.map((r) => r.quota_pool_key)).not.toContain("opencode2:default");

    const errorMsgs = server.db
      .prepare(
        "SELECT kind, content_md FROM dispatch_messages WHERE project_id = ? AND kind = 'error'",
      )
      .all(projectId);
    expect(errorMsgs).toHaveLength(0);

    // Turn 2: proactive check sees opencode2:google-ai-plan cooled and skips spawning opencode2
    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Flow29 第二轮主动避开冷却池" }),
    });

    await vi.waitFor(
      async () => {
        const tRes = await fetch(
          `${httpBase}/api/projects/${projectId}/scheduling/tickets`,
          { headers: { Cookie: cookie } },
        );
        const tJson = (await tRes.json()) as {
          tickets: Array<{ status: string }>;
        };
        expect(tJson.tickets.filter((t) => t.status === "merged")).toHaveLength(2);
      },
      { timeout: 8000 },
    );

    expect(fakeDriver.coordinatorTurns.map((t) => t.providerId)).toEqual([
      "opencode2",
      "antigravity",
      "antigravity",
    ]);
    expect(fs.existsSync(path.join(repoDir, "flow29-turn1.ts"))).toBe(true);
    expect(fs.existsSync(path.join(repoDir, "flow29-turn2.ts"))).toBe(true);
  }, 15_000);
});
