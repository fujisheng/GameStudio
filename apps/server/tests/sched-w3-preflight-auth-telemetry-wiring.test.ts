import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import {
  DEFAULT_MODEL_POOL_CONFIG,
  normalizeActivityRoutingConfig,
  normalizeCapabilityPoolsConfig,
  type ExecutionTelemetry,
  type ServerToWebEvent,
} from "@gamestudio/protocol";
import { AcpRpcError } from "../src/scheduling/acp-client.js";
import {
  ExecutionTelemetryTracker,
  type ExecutionTelemetryWsEvent,
} from "../src/scheduling/execution-telemetry-tracker.js";
import {
  getProviderDirtyAuthMarker,
  invalidatePreflightCache,
} from "../src/scheduling/preflight-checker.js";
import { isDroppableEvent } from "../src/realtime/ws-hub.js";
import * as harnessWorkers from "../src/scheduling/orchestrator/harness-workers.js";
import { resolveWorkerRouting } from "../src/services/routing-and-skills-service.js";
import { callMcpTool, FakeAcpDriver } from "./helpers/fake-acp-driver.js";
import {
  createCleanupStack,
  runGit,
  setupOrchestratorProjectServer,
} from "./helpers/server-fixture.js";

function extractTriggerId(prompt: string): string {
  const m = /\[triggerId=([^\]]+)\]/.exec(prompt);
  return m?.[1] ?? "trg-w3";
}

function listFilesRecursive(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listFilesRecursive(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

describe("Wave 3 — Complete Server Orchestration Wiring (Pre-Flight, Auth Recovery, Retry Deadlock, Telemetry, WorkspaceManager, Honest Counts)", () => {
  const { cleanups, runAll } = createCleanupStack();

  afterEach(async () => {
    invalidatePreflightCache();
    await runAll();
  });

  it("Scenario E1: fails fast in Pre-Flight for missing CLI, unauthenticated provider, and low disk space with 0 worktrees, 0 snapshots, and 0 LLM sessions", { timeout: 15_000 }, async () => {
    // (a) Missing CLI
    {
      const fakeDriver = new FakeAcpDriver();
      let workerSessions = 0;
      fakeDriver.onWorkerSession = async () => {
        workerSessions += 1;
      };
      const { server, httpBase, cookie, projectId } =
        await setupOrchestratorProjectServer(fakeDriver, cleanups, {
          resolveCliBinary: async () => ({
            ok: false,
            reason: "cli binary not found in PATH",
          }),
        });
      const createWtSpy = vi.spyOn(
        server.schedulingOrchestrator.worktrees,
        "createWorktree",
      );
      const planSpy = vi.spyOn(
        server.schedulingOrchestrator.worktrees,
        "planWorkspaceMode",
      );

      fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
        await callMcpTool(mcpHttpUrl!, "coord_route", {
          decisions: [
            {
              kind: "accept",
              triggerId: extractTriggerId(prompt),
              title: "CLI missing task",
              mandate: "Modify src/game.ts to add jump logic",
              taskType: "coding",
            },
          ],
        });
      };

      await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ text: "Implement jump logic" }),
      });

      await vi.waitFor(
        async () => {
          const res = await fetch(
            `${httpBase}/api/projects/${projectId}/scheduling/tickets`,
            { headers: { Cookie: cookie } },
          );
          const json = (await res.json()) as {
            tickets: Array<{
              status: string;
              errorCategory?: string | null;
              requiresUserAction?: boolean;
            }>;
          };
          expect(json.tickets[0]?.status).toBe("failed");
          expect(json.tickets[0]?.errorCategory).toBe("cli_not_installed");
          expect(json.tickets[0]?.requiresUserAction).toBe(true);
        },
        { timeout: 3000 },
      );

      expect(createWtSpy).not.toHaveBeenCalled();
      expect(planSpy).not.toHaveBeenCalled();
      expect(workerSessions).toBe(0);
      await runAll();
      invalidatePreflightCache();
    }

    // (b) Unauthenticated provider (secret must be redacted)
    {
      const leakedSecret = "sk-live-preflight9876543210abcdef";
      const fakeDriver = new FakeAcpDriver();
      let workerSessions = 0;
      fakeDriver.onWorkerSession = async () => {
        workerSessions += 1;
      };
      const { server, httpBase, cookie, projectId } =
        await setupOrchestratorProjectServer(fakeDriver, cleanups, {
          checkAuthReadiness: async () => ({
            ok: false,
            category: "auth_failed",
            reason: `token invalid Bearer ${leakedSecret}`,
          }),
        });
      const createWtSpy = vi.spyOn(
        server.schedulingOrchestrator.worktrees,
        "createWorktree",
      );
      const planSpy = vi.spyOn(
        server.schedulingOrchestrator.worktrees,
        "planWorkspaceMode",
      );

      fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
        await callMcpTool(mcpHttpUrl!, "coord_route", {
          decisions: [
            {
              kind: "accept",
              triggerId: extractTriggerId(prompt),
              title: "Auth missing task",
              mandate: "Modify src/hud.ts to update health bar",
              taskType: "coding",
            },
          ],
        });
      };

      await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ text: "Update HUD health bar" }),
      });

      await vi.waitFor(
        async () => {
          const res = await fetch(
            `${httpBase}/api/projects/${projectId}/scheduling/tickets`,
            { headers: { Cookie: cookie } },
          );
          const json = (await res.json()) as {
            tickets: Array<{
              status: string;
              executionPhase?: string | null;
              errorCategory?: string | null;
              errorSummary?: string | null;
              retainedReason?: string | null;
            }>;
          };
          const t = json.tickets[0];
          expect(t?.status).toBe("blocked");
          expect(t?.executionPhase).toBe("waiting_auth_recovery");
          expect(t?.errorCategory).toBe("auth_failed");
          expect(t?.errorSummary ?? "").not.toContain(leakedSecret);
          expect(t?.retainedReason ?? "").not.toContain(leakedSecret);
        },
        { timeout: 3000 },
      );

      expect(createWtSpy).not.toHaveBeenCalled();
      expect(planSpy).not.toHaveBeenCalled();
      expect(workerSessions).toBe(0);
      await runAll();
      invalidatePreflightCache();
    }

    // (c) Low disk space (4 MB free < 100/512 MB threshold)
    {
      const fakeDriver = new FakeAcpDriver();
      let workerSessions = 0;
      fakeDriver.onWorkerSession = async () => {
        workerSessions += 1;
      };
      const { server, httpBase, cookie, projectId } =
        await setupOrchestratorProjectServer(fakeDriver, cleanups, {
          statfs: async () => ({
            bsize: 4096,
            bavail: 1024,
            blocks: 10240,
          }),
        });
      const createWtSpy = vi.spyOn(
        server.schedulingOrchestrator.worktrees,
        "createWorktree",
      );
      const planSpy = vi.spyOn(
        server.schedulingOrchestrator.worktrees,
        "planWorkspaceMode",
      );

      fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
        await callMcpTool(mcpHttpUrl!, "coord_route", {
          decisions: [
            {
              kind: "accept",
              triggerId: extractTriggerId(prompt),
              title: "Disk low task",
              mandate: "Modify src/audio.ts to add jump sound",
              taskType: "coding",
            },
          ],
        });
      };

      await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ text: "Add jump sound" }),
      });

      await vi.waitFor(
        async () => {
          const res = await fetch(
            `${httpBase}/api/projects/${projectId}/scheduling/tickets`,
            { headers: { Cookie: cookie } },
          );
          const json = (await res.json()) as {
            tickets: Array<{
              status: string;
              errorCategory?: string | null;
              requiresUserAction?: boolean;
            }>;
          };
          expect(json.tickets[0]?.status).toBe("failed");
          expect(json.tickets[0]?.errorCategory).toBe("disk_space_low");
          expect(json.tickets[0]?.requiresUserAction).toBe(true);
        },
        { timeout: 3000 },
      );

      expect(createWtSpy).not.toHaveBeenCalled();
      expect(planSpy).not.toHaveBeenCalled();
      expect(workerSessions).toBe(0);
    }
  });

  it("Scenario E2: routes runtime AcpRpcError(-32000) to waiting_auth_recovery with secret redaction, dirty auth cache, DB hydration, and 409/200 resume-in-place", { timeout: 15_000 }, async () => {
    const secret = "sk-live-secret1234567890abcdef";
    const fakeDriver = new FakeAcpDriver();
    let probeCalls = 0;
    let authHealthy = true;
    let shouldThrowAuth = true;
    let workerStarts = 0;

    const { server, httpBase, cookie, projectId } =
      await setupOrchestratorProjectServer(fakeDriver, cleanups, {
        connectivityProbe: {
          check: async () => {
            probeCalls += 1;
            return { reachable: false, detail: "offline" };
          },
        },
        checkAuthReadiness: async () =>
          authHealthy
            ? { ok: true }
            : {
                ok: false,
                category: "auth_failed",
                reason: `still unauthenticated Bearer ${secret}`,
              },
      });

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId: extractTriggerId(prompt),
            title: prompt.includes("Second")
              ? "Second ticket after dirty auth"
              : "Isolated auth recovery task",
            mandate: "Modify README.md with gameplay notes",
            taskType: "coding",
            workspaceMode: "isolated_worktree",
          },
        ],
      });
    };

    let resumedCwd = "";
    fakeDriver.onWorkerSession = async ({ mcpHttpUrl, cwd }) => {
      workerStarts += 1;
      if (shouldThrowAuth) {
        throw new AcpRpcError(
          -32000,
          `provider authentication required: Bearer ${secret}`,
          { apiKey: secret },
        );
      }
      resumedCwd = cwd;
      fs.writeFileSync(path.join(cwd, "README.md"), "# Game\nUpdated after auth recovery\n");
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "Completed after resume-in-place auth recovery",
      });
    };

    // Create a linked work item so we can prove resume-in-place keeps work_item id intact
    const wiRes = await fetch(`${httpBase}/api/projects/${projectId}/work-items`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ title: "Auth Recovery Work Item", itemType: "task" }),
    });
    const wiJson = (await wiRes.json()) as { item?: { id: string }; id?: string };
    const workItemId = wiJson.item?.id ?? wiJson.id ?? null;

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "First auth recovery isolated worktree task" }),
    });

    let ticketId = "";
    let originalWorkspaceId: string | null = null;
    let originalWorktreePath: string | null = null;
    let providerId = "";

    await vi.waitFor(
      async () => {
        const res = await fetch(
          `${httpBase}/api/projects/${projectId}/scheduling/tickets`,
          { headers: { Cookie: cookie } },
        );
        const json = (await res.json()) as {
          tickets: Array<{
            id: string;
            providerId: string;
            status: string;
            executionPhase?: string | null;
            errorCategory?: string | null;
            requiresUserAction?: boolean;
            worktreeGcAfter?: number | null;
            workspaceId?: string | null;
            worktreePath?: string | null;
          }>;
        };
        const t = json.tickets[0];
        expect(t?.status).toBe("blocked");
        expect(t?.executionPhase).toBe("waiting_auth_recovery");
        expect(t?.errorCategory).toBe("auth_failed");
        expect(t?.requiresUserAction).toBe(true);
        expect(t?.worktreeGcAfter ?? null).toBeNull();
        ticketId = t!.id;
        providerId = t!.providerId;
        originalWorkspaceId = t!.workspaceId ?? null;
        originalWorktreePath = t!.worktreePath ?? null;
      },
      { timeout: 4000 },
    );

    if (workItemId) {
      server.db
        .prepare("UPDATE scheduling_tickets SET item_id = ? WHERE id = ?")
        .run(workItemId, ticketId);
    }

    // Never probed connectivity or entered waiting_network
    expect(probeCalls).toBe(0);
    expect(originalWorktreePath).toBeTruthy();

    // Verify secret redaction across ALL persisted columns & API payload
    const asgRow = server.db
      .prepare(
        "SELECT last_error, error_detail_json FROM scheduling_assignments WHERE ticket_id = ? ORDER BY attempt_no DESC LIMIT 1",
      )
      .get(ticketId) as { last_error: string | null; error_detail_json: string | null };
    const tktRow = server.db
      .prepare(
        "SELECT retained_reason, error_detail_json, execution_telemetry_json FROM scheduling_tickets WHERE id = ?",
      )
      .get(ticketId) as {
      retained_reason: string | null;
      error_detail_json: string | null;
      execution_telemetry_json: string | null;
    };
    const jobRow = server.db
      .prepare("SELECT last_error FROM orca_worker_jobs WHERE id = ?")
      .get(ticketId) as { last_error: string | null } | undefined;
    const apiBody = await (
      await fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
        headers: { Cookie: cookie },
      })
    ).text();

    for (const haystack of [
      asgRow.last_error ?? "",
      asgRow.error_detail_json ?? "",
      tktRow.retained_reason ?? "",
      tktRow.error_detail_json ?? "",
      tktRow.execution_telemetry_json ?? "",
      jobRow?.last_error ?? "",
      apiBody,
    ]) {
      expect(haystack).not.toContain(secret);
    }

    // Verify restart continuity via fresh ExecutionTelemetryTracker.hydrateFromDb
    const freshTracker = new ExecutionTelemetryTracker({ db: server.db });
    const hydrated = freshTracker.hydrateFromDb(ticketId);
    freshTracker.close();
    expect(hydrated?.phase).toBe("waiting_auth_recovery");
    expect(hydrated?.errorCategory).toBe("auth_failed");
    expect(hydrated?.errorSummary ?? "").not.toContain(secret);

    // Dirty auth negative cache must block a second launch in pre-flight (0 extra worker starts)
    expect(getProviderDirtyAuthMarker(providerId)?.category).toBe("auth_failed");
    const startsBeforeSecond = workerStarts;
    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Second task while provider auth is dirty" }),
    });
    await vi.waitFor(
      async () => {
        const t = server.schedulingOrchestrator.engine
          .listTickets(projectId)
          .find((item) => item.title.includes("Second"));
        expect(t?.status).toBe("blocked");
        expect(t?.executionPhase).toBe("waiting_auth_recovery");
      },
      { timeout: 3000 },
    );
    expect(workerStarts).toBe(startsBeforeSecond);

    // Resume-in-place returns 409 while checkAuthReadiness still reports broken auth
    authHealthy = false;
    const conflictRes = await fetch(
      `${httpBase}/api/projects/${projectId}/scheduling/tickets/${ticketId}/resume-recovery`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ mode: "auth_recovered" }),
      },
    );
    expect(conflictRes.status).toBe(409);
    const conflictJson = (await conflictRes.json()) as {
      ok: boolean;
      errorCategory: string;
      recoveryHint: string;
      summary: string;
    };
    expect(conflictJson.ok).toBe(false);
    expect(conflictJson.errorCategory).toBe("auth_failed");
    expect(conflictJson.recoveryHint.length).toBeGreaterThan(0);
    expect(conflictJson.summary).not.toContain(secret);

    // Once auth recovers, resume-in-place reuses exact ticket, work item, workspace, and completes
    authHealthy = true;
    shouldThrowAuth = false;
    const okRes = await fetch(
      `${httpBase}/api/projects/${projectId}/scheduling/tickets/${ticketId}/resume-recovery`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ mode: "auth_recovered" }),
      },
    );
    expect(okRes.status).toBe(200);
    const okJson = (await okRes.json()) as {
      ok: boolean;
      ticketId: string;
      ticket?: { id?: string; workspaceId?: string | null; worktreePath?: string | null };
    };
    expect(okJson.ok).toBe(true);
    expect(okJson.ticketId).toBe(ticketId);
    expect(okJson.ticket?.workspaceId ?? null).toBe(originalWorkspaceId);
    expect(okJson.ticket?.worktreePath ?? null).toBe(originalWorktreePath);

    await vi.waitFor(
      async () => {
        const t = server.schedulingOrchestrator.engine.getTicket(ticketId);
        expect(t?.status).toBe("merged");
        expect(t?.id).toBe(ticketId);
        if (workItemId) {
          expect(t?.itemId).toBe(workItemId);
        }
        expect(t?.workspaceId ?? null).toBe(originalWorkspaceId);
        expect(resumedCwd).toBe(originalWorktreePath);
      },
      { timeout: 6000 },
    );
  });

  it("Scenario E3: interrupted-assignment retry deadlock regression keeps launch_assignment queued across repeated network_error retries and closes v3.1 executor_default escape", { timeout: 15_000 }, async () => {
    // Part A: v3.1 executor_default escape closed
    const v3Result = resolveWorkerRouting({
      explicitTaskType: "art_audio",
      requiredCapabilities: ["video_generation"],
      roleLabel: "Tech Artist",
      taskTitle: "Generate trailer video",
      goalMd: "Generate promotional trailer clip",
      settings: {
        dispatcherAgent: "fake",
        dispatcherModel: "fake-model",
        workerAgent: "fake",
        workerModel: "fake-model",
        tierT1Model: "fake-model",
        tierT2Model: "fake-model",
        tierT3Model: "fake-model",
        dispatchSchemaVersion: 3,
        dispatchPreset: "balanced",
        modelCatalogOverrides: {},
        capabilityPools: normalizeCapabilityPoolsConfig({}),
        activityRouting: normalizeActivityRoutingConfig({}, "balanced"),
        modelPool: {
          ...DEFAULT_MODEL_POOL_CONFIG,
          entries: [
            {
              id: "pool-text-only",
              providerId: "fake",
              modelId: "fake-text",
              enabled: true,
              capabilities: ["text_generation", "coding"],
              tier: "t2",
              priority: 1,
            },
          ],
        },
        taskRouting: {} as never,
      },
      providers: [
        {
          id: "fake",
          name: "Fake",
          available: true,
          models: [
            {
              id: "fake-text",
              name: "Fake Text",
              probedCapabilities: ["text_generation", "coding"],
              authStatus: "authenticated",
            },
          ],
        },
      ],
    });
    expect(v3Result.resolved).toBe(false);
    expect(v3Result.modelSource).not.toBe("executor_default");
    expect(v3Result.modelSource).toBe("model_pool_dispatch");
    expect(v3Result.errorCategory).toBe("model_capability_mismatch");

    // Part B: Retry scheduler deadlock regression when assignment is interrupted
    const fakeDriver = new FakeAcpDriver();
    let attempts = 0;
    let probeOnline = false;
    let probeCalls = 0;

    const { server, httpBase, cookie, projectId } =
      await setupOrchestratorProjectServer(fakeDriver, cleanups, {
        connectivityProbe: {
          check: async () => {
            probeCalls += 1;
            return probeOnline
              ? { reachable: true, detail: "ok" }
              : { reachable: false, detail: "dns offline" };
          },
        },
        networkBackoffBaseMs: 25,
        networkBackoffMaxMs: 40,
      });

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId: extractTriggerId(prompt),
            title: "Retry deadlock check",
            mandate: "Survive 2 transient network errors while assignment is interrupted",
            workspaceMode: "serial_shared",
          },
        ],
      });
    };

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl }) => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error("dial tcp: lookup api.example.com: no such host");
      }
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "Recovered after network returned",
      });
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Run retry deadlock regression" }),
    });

    // Wait across multiple offline wakeups while assignment remains 'interrupted'
    await vi.waitFor(
      () => {
        expect(probeCalls).toBeGreaterThanOrEqual(3);
        const t = server.schedulingOrchestrator.engine.listTickets(projectId)[0];
        const asg = t?.activeAssignmentId
          ? server.schedulingOrchestrator.engine.getAssignment(t.activeAssignmentId)
          : null;
        const eff = t
          ? server.db
              .prepare(
                "SELECT effect_key FROM scheduling_effects WHERE kind = 'launch_assignment' AND effect_key = ?",
              )
              .get(t.id)
          : null;
        expect(t?.status).toBe("queued");
        expect(asg?.status).toBe("interrupted");
        expect(eff).toBeDefined();
      },
      { timeout: 4000 },
    );

    // Network returns -> deferred launch_assignment wakes and completes cleanly
    probeOnline = true;
    await vi.waitFor(
      () => {
        const t = server.schedulingOrchestrator.engine.listTickets(projectId)[0];
        expect(t?.status).toBe("merged");
      },
      { timeout: 4000 },
    );
    expect(attempts).toBe(2);
  });

  it("18-phase telemetry, 300ms progress throttling, WsHub 4MB backpressure, and honest active counting across all 5 projections/APIs", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { server, httpBase, cookie, projectId } =
      await setupOrchestratorProjectServer(fakeDriver, cleanups);

    const capturedEvents: ExecutionTelemetryWsEvent[] = [];
    const origBroadcast = server.schedulingOrchestrator.deps.onBroadcastExecutionTelemetry;
    server.schedulingOrchestrator.deps.onBroadcastExecutionTelemetry = (ev) => {
      capturedEvents.push(ev);
      origBroadcast?.(ev);
    };

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId: extractTriggerId(prompt),
            title: "Telemetry summary task",
            mandate: "请帮我总结当前项目的模块结构，只读分析不改代码",
          },
        ],
      });
    };

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl, onUpdate }) => {
      onUpdate?.({ type: "agent_thought_chunk", text: "分析项目模块结构" });
      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "Telemetry completed",
      });
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "请帮我总结当前项目的模块结构" }),
    });

    let doneTicketId = "";
    await vi.waitFor(
      async () => {
        const t = server.schedulingOrchestrator.engine.listTickets(projectId)[0];
        expect(t?.status).toBe("merged");
        expect(t?.executionPhase).toBe("completed");
        doneTicketId = t!.id;
        const phases = capturedEvents
          .filter((e) => e.ticketId === doneTicketId && e.isProgressTick === false)
          .map((e) => e.telemetry.phase);
        expect(phases).toContain("completed");
      },
      { timeout: 4000 },
    );

    const phaseTransitions = capturedEvents
      .filter((e) => e.ticketId === doneTicketId && e.isProgressTick === false)
      .map((e) => e.telemetry.phase);
    expect(phaseTransitions).toContain("checking_environment");
    expect(phaseTransitions).toContain("verifying_auth");
    expect(phaseTransitions).toContain("analyzing_scope");
    expect(phaseTransitions).toContain("starting_cli");
    expect(phaseTransitions).toContain("creating_session");
    expect(phaseTransitions).toContain("waiting_model");
    expect(phaseTransitions).toContain("executing");
    expect(phaseTransitions).toContain("completed");

    // 300ms throttling + WsHub 4 MB backpressure test
    const emittedTicks: ExecutionTelemetryWsEvent[] = [];
    const throttleTracker = new ExecutionTelemetryTracker({
      db: server.db,
      progressThrottleMs: 300,
      onBroadcast: (ev) => emittedTicks.push(ev),
    });
    cleanups.push(async () => throttleTracker.close());

    const throttleTicketId = "tkt-throttle-probe";
    throttleTracker.transitionPhase(throttleTicketId, "checking_out_files", {
      projectId,
      workspaceMode: "sparse_worktree",
    });
    for (let i = 1; i <= 5; i++) {
      throttleTracker.updateProgress(throttleTicketId, {
        projectId,
        checkoutProgress: { filesDone: i * 10, filesTotal: 100, percent: i * 10 },
      });
    }
    const immediateTicks = emittedTicks.filter((e) => e.isProgressTick);
    expect(immediateTicks.length).toBe(1);

    const phaseEv: ServerToWebEvent = {
      type: "execution.telemetry",
      projectId,
      ticketId: throttleTicketId,
      telemetry: emittedTicks[0]!.telemetry as ExecutionTelemetry,
      isProgressTick: false,
    };
    const tickEv: ServerToWebEvent = {
      type: "execution.telemetry",
      projectId,
      ticketId: throttleTicketId,
      telemetry: immediateTicks[0]!.telemetry as ExecutionTelemetry,
      isProgressTick: true,
    };
    expect(isDroppableEvent(phaseEv)).toBe(false);
    expect(isDroppableEvent(tickEv)).toBe(true);

    // Verify real WsHub drops progress tick under 5 MB bufferedAmount while delivering phase transition
    const adminRow = server.db
      .prepare("SELECT id FROM users WHERE username = 'admin'")
      .get() as { id: string };
    const sentPayloads: ServerToWebEvent[] = [];
    const mockWs = {
      readyState: WebSocket.OPEN,
      bufferedAmount: 5 * 1024 * 1024,
      send: (raw: string) => {
        sentPayloads.push(JSON.parse(raw) as ServerToWebEvent);
      },
      terminate: () => {},
    } as unknown as WebSocket;
    const clientSockets = (
      server.wsHub as unknown as {
        clientSockets: Map<
          WebSocket,
          { userId: string; subscribedProjectId: string | null }
        >;
      }
    ).clientSockets;
    clientSockets.set(mockWs, {
      userId: adminRow.id,
      subscribedProjectId: projectId,
    });
    try {
      server.wsHub.broadcastToWeb(projectId, tickEv);
      server.wsHub.broadcastToWeb(projectId, phaseEv);
    } finally {
      clientSockets.delete(mockWs);
    }
    expect(sentPayloads.some((e) => e.type === "execution.telemetry" && e.isProgressTick)).toBe(false);
    expect(sentPayloads.some((e) => e.type === "execution.telemetry" && !e.isProgressTick)).toBe(true);

    // Honest active counting across all 5 backend APIs / projections
    const memberId = (
      server.db
        .prepare("SELECT id FROM members WHERE id = ? OR kind = 'bot' LIMIT 1")
        .get(`bot-director-${projectId}`) as { id: string }
    ).id;
    server.schedulingOrchestrator.effects.pause();
    const [rQueued, rAuth, rRetry] = server.schedulingOrchestrator.engine.routeBatch(
      projectId,
      [
        {
          kind: "accept",
          triggerId: "trg-hc-1",
          title: "Queued ticket",
          mandate: "Waiting for scheduler",
          ownerMemberId: memberId,
        },
        {
          kind: "accept",
          triggerId: "trg-hc-2",
          title: "Auth blocked ticket",
          mandate: "Waiting for auth recovery",
          ownerMemberId: memberId,
        },
        {
          kind: "accept",
          triggerId: "trg-hc-3",
          title: "Auto retrying ticket",
          mandate: "Waiting for network backoff",
          ownerMemberId: memberId,
        },
      ],
    );
    const tQueued = rQueued!.ticketId!;
    const tAuth = rAuth!.ticketId!;
    const tRetry = rRetry!.ticketId!;

    server.schedulingOrchestrator.engine.markTicketWaitingAuthRecovery(tAuth, {
      category: "auth_failed",
      summary: "auth expired",
      recoveryHint: "Please re-authenticate",
    });
    server.schedulingOrchestrator.telemetryTracker.transitionPhase(
      tAuth,
      "waiting_auth_recovery",
      { projectId, errorCategory: "auth_failed" },
    );
    server.schedulingOrchestrator.state.recoveryTracker.setInternal(tRetry, {
      firstFailedAt: Date.now(),
      networkAttempts: 1,
      authReprobeAttempts: 0,
      autoHealAttempts: 0,
      info: {
        state: "waiting_network",
        reason: "retrying",
        attempt: 1,
        nextRetryAt: Date.now() + 60_000,
      },
    });
    server.schedulingOrchestrator.telemetryTracker.transitionPhase(
      tRetry,
      "waiting_auto_retry",
      { projectId, waitingReason: "network retry" },
    );
    for (const id of [tQueued, tAuth, tRetry]) {
      server.schedulingOrchestrator.projectTicketState(id);
    }

    // 1. studio-overview-service
    const studioOverview = (await (
      await fetch(`${httpBase}/api/studio/overview`, { headers: { Cookie: cookie } })
    ).json()) as {
      totals: { runningAgents: number; runningProjects: number };
      projects: Array<{ pulse: { id: string; runningCount: number } }>;
    };
    expect(studioOverview.totals.runningAgents).toBe(0);
    expect(studioOverview.totals.runningProjects).toBe(0);
    const studioProj = studioOverview.projects.find((p) => p.pulse.id === projectId);
    expect(studioProj?.pulse.runningCount).toBe(0);

    // 2. global-dispatch
    const globalOverview = (await (
      await fetch(`${httpBase}/api/dispatch/overview`, { headers: { Cookie: cookie } })
    ).json()) as {
      projects: Array<{
        projectId: string;
        runningCount: number;
        activeWorkersCount: number;
        status: string;
      }>;
    };
    const globalProj = globalOverview.projects.find((p) => p.projectId === projectId);
    expect(globalProj?.runningCount).toBe(0);
    expect(globalProj?.activeWorkersCount).toBe(0);
    expect(globalProj?.status).not.toBe("working");

    // 3. getWorkerSessionSummaries
    for (const id of [tQueued, tAuth, tRetry]) {
      const summaries = server.schedulingOrchestrator.getWorkerSessionSummaries(id);
      expect(summaries.every((s) => !s.isActive)).toBe(true);
    }

    // 4. project_dispatch_threads
    const threadRow = server.db
      .prepare("SELECT status FROM project_dispatch_threads WHERE project_id = ?")
      .get(projectId) as { status: string };
    expect(threadRow.status).not.toBe("working");

    // 5. listMemberAgents
    const memberAgents = harnessWorkers.listMemberAgents(
      server.schedulingOrchestrator,
      { projectId, memberId },
    );
    expect(
      memberAgents.agents.every(
        (a) =>
          a.telemetry?.phase !== "executing" &&
          a.telemetry?.phase !== "waiting_model",
      ),
    ).toBe(true);
    expect(
      memberAgents.agents.find((a) => a.ticketId === tAuth)?.errorCategory,
    ).toBe("auth_failed");
  });

  it("Read-only direct execution uses shared_readonly with 0 worktrees/branches/merge entries, leaves projectRoot untouched, and supports upgrade approval flow", { timeout: 15_000 }, async () => {
    const fakeDriver = new FakeAcpDriver();
    const { server, httpBase, cookie, projectId, repoDir } =
      await setupOrchestratorProjectServer(fakeDriver, cleanups);

    const createWtSpy = vi.spyOn(
      server.schedulingOrchestrator.worktrees,
      "createWorktree",
    );

    let mcpTreeCount = 0;
    let mcpReadContent = "";
    let mcpGitBranch = "";
    let upgradeToolResult: { status?: string } | null = null;
    let roTicketId = "";
    let upgradeTicketId = "";
    let inUpgradePart = false;

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const isUpgradeTask = inUpgradePart || prompt.includes("UpgradeProbe");
      const res = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId: extractTriggerId(prompt),
            title: isUpgradeTask
              ? "UpgradeProbe UI 架构分析"
              : "总结当前项目的 UI 架构",
            mandate: isUpgradeTask
              ? "请只读分析并总结当前项目的 UI 架构目录"
              : "请帮我总结当前项目的 UI 架构",
          },
        ],
      })) as { results: Array<{ ticketId: string }> };
      if (isUpgradeTask) {
        upgradeTicketId = res.results[0]!.ticketId;
      } else {
        roTicketId = res.results[0]!.ticketId;
      }
    };

    let upgradeCompleted = false;
    fakeDriver.onWorkerSession = async ({ mcpHttpUrl, cwd }) => {
      if (inUpgradePart) {
        const upTicket = upgradeTicketId
          ? server.schedulingOrchestrator.engine.getTicket(upgradeTicketId)
          : null;
        if (!upTicket || upTicket.requestedWorkspaceMode === "shared_readonly") {
          upgradeToolResult = (await callMcpTool(
            mcpHttpUrl!,
            "workspace_request_upgrade",
            {
              targetMode: "adaptive_worktree",
              reason: "Need to edit UI component",
            },
          )) as { status?: string };
          return;
        }
        upgradeCompleted = true;
        fs.writeFileSync(path.join(cwd, "README.md"), "# Game\nUpgraded workspace edit\n");
        await callMcpTool(mcpHttpUrl!, "worker_report", {
          state: "ready",
          summary: "Finished after authorized workspace upgrade",
        });
        return;
      }

      const tree = (await callMcpTool(mcpHttpUrl!, "workspace_list_repo_tree", {
        maxDepth: 2,
      })) as { entries?: unknown[] };
      mcpTreeCount = Array.isArray(tree.entries) ? tree.entries.length : 0;

      const fileRes = (await callMcpTool(mcpHttpUrl!, "workspace_read_repo_file", {
        path: "README.md",
      })) as { content?: string };
      mcpReadContent = fileRes.content ?? "";

      const gitInfo = (await callMcpTool(mcpHttpUrl!, "workspace_git_info", {})) as {
        branch?: string | null;
      };
      mcpGitBranch = gitInfo.branch ?? "";

      await callMcpTool(mcpHttpUrl!, "worker_report", {
        state: "ready",
        summary: "UI architecture summary completed in shared_readonly",
        taskReport: {
          reportType: "research",
          executiveSummary: "UI architecture summary completed in shared_readonly.",
        },
      });
    };

    // Part A: Pure read-only direct execution
    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "请帮我总结当前项目的 UI 架构" }),
    });

    await vi.waitFor(
      async () => {
        expect(roTicketId).not.toBe("");
        const t = server.schedulingOrchestrator.engine.getTicket(roTicketId);
        expect(t?.status).toBe("merged");
        expect(t?.executionPhase).toBe("completed");
      },
      { timeout: 4000 },
    );

    const roTicket = server.schedulingOrchestrator.engine.getTicket(roTicketId)!;
    expect(roTicket.requestedWorkspaceMode).toBe("shared_readonly");
    expect(roTicket.accessMode).toBe("readonly");
    expect(roTicket.branchName).toBeNull();
    expect(createWtSpy).not.toHaveBeenCalled();
    expect(mcpTreeCount).toBeGreaterThan(0);
    expect(mcpReadContent).toContain("# Game");
    expect(mcpGitBranch.length).toBeGreaterThan(0);

    const mergeCount = (
      server.db
        .prepare("SELECT COUNT(*) AS cnt FROM scheduling_merge_queue WHERE ticket_id = ?")
        .get(roTicketId) as { cnt: number }
    ).cnt;
    expect(mergeCount).toBe(0);

    // Ensure projectRoot remained completely clean and untouched
    expect(runGit(repoDir, ["status", "--porcelain"])).toBe("");
    expect(fs.existsSync(path.join(repoDir, ".gamestudio", "skills"))).toBe(false);
    expect(fs.existsSync(path.join(repoDir, ".gamestudio", "task-reports"))).toBe(false);
    const excludePath = path.join(repoDir, ".git", "info", "exclude");
    if (fs.existsSync(excludePath)) {
      expect(fs.readFileSync(excludePath, "utf8")).not.toContain(".gamestudio/skills");
    }
    const roLease = server.schedulingOrchestrator.workspaceManager.getActiveLeaseForTicket(
      roTicketId,
    );
    const roReportsDir =
      roLease?.runtimeEnv.reportsDir ??
      server.schedulingOrchestrator.workspaceManager.resolveWorkerRuntimeEnv(
        projectId,
        roTicketId,
        1,
      ).reportsDir;
    expect(listFilesRecursive(roReportsDir).length).toBeGreaterThan(0);

    // Part B: Unauthorized shared_readonly -> adaptive_worktree upgrade approval + authorized resume-recovery
    inUpgradePart = true;
    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "UpgradeProbe 总结 UI 架构" }),
    });

    await vi.waitFor(
      async () => {
        expect(upgradeTicketId).not.toBe("");
        const t = server.schedulingOrchestrator.engine.getTicket(upgradeTicketId);
        expect(t?.status).toBe("waiting_human");
        expect(t?.executionPhase).toBe("waiting_user_approval");
        expect(upgradeToolResult?.status).toBe("approval_required");
      },
      { timeout: 4000 },
    );

    const upgradeCard = server.db
      .prepare(
        "SELECT payload_json FROM dispatch_messages WHERE project_id = ? AND kind = 'decision_card' AND status = 'pending_decision' ORDER BY created_at DESC LIMIT 1",
      )
      .get(projectId) as { payload_json: string } | undefined;
    expect(upgradeCard).toBeDefined();
    expect(JSON.parse(upgradeCard!.payload_json)).toMatchObject({
      workspaceUpgradeApproval: true,
      ticketId: upgradeTicketId,
    });

    // Authorized upgrade via resume-recovery endpoint
    const upRes = await fetch(
      `${httpBase}/api/projects/${projectId}/scheduling/tickets/${upgradeTicketId}/resume-recovery`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          mode: "upgrade_workspace",
          targetWorkspaceMode: "sparse_worktree",
        }),
      },
    );
    expect(upRes.status).toBe(200);
    const upJson = (await upRes.json()) as {
      ok: boolean;
      ticket: { requestedWorkspaceMode: string; accessMode: string; worktreePath: string | null };
    };
    expect(upJson.ok).toBe(true);
    expect(upJson.ticket.requestedWorkspaceMode).toBe("sparse_worktree");
    expect(upJson.ticket.accessMode).toBe("scoped_write");
    expect(upJson.ticket.worktreePath).toBeTruthy();

    await vi.waitFor(
      async () => {
        const t = server.schedulingOrchestrator.engine.getTicket(upgradeTicketId);
        expect(t?.status).toBe("merged");
        expect(upgradeCompleted).toBe(true);
      },
      { timeout: 5000 },
    );
  });
});
