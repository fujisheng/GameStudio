import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConnectivityProbe } from "../src/scheduling/failure-recovery.js";
import type { SchedulingResilienceOptions } from "../src/scheduling/scheduling-orchestrator.js";
import { callMcpTool, FakeAcpDriver } from "./helpers/fake-acp-driver.js";
import {
  createCleanupStack,
  setupOrchestratorProjectServer,
} from "./helpers/server-fixture.js";

describe("SchedulingOrchestrator Server & ACP API Integration — Resilience & Recovery (9-16)", () => {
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

  it("Flow 15: routes ACP -32000 Authentication required immediately to waiting_auth_recovery (zero probes) and resumes in place via resume-recovery", async () => {
    const fakeDriver = new FakeAcpDriver();
    let probeCalls = 0;
    const probe: ConnectivityProbe = {
      check: async () => {
        probeCalls += 1;
        return { reachable: false, detail: "ENOTFOUND" };
      },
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
            mandate: "Verify -32000 fast auth recovery; design delegated to Worker",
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
        summary: "Succeeded after resume-in-place auth recovery",
      });
    };

    // Part A: offline + -32000 -> immediately enters waiting_auth_recovery (never waiting_network, 0 probes)
    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Part A auth offline recovery" }),
    });

    let partATicketId = "";
    await vi.waitFor(async () => {
      const res = await fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
        headers: { Cookie: cookie },
      });
      const json = (await res.json()) as {
        tickets: Array<{
          id: string;
          status: string;
          executionPhase?: string | null;
          errorCategory?: string | null;
          requiresUserAction?: boolean;
          recovery?: { state: string } | null;
        }>;
      };
      const tA = json.tickets[0];
      expect(tA?.status).toBe("blocked");
      expect(tA?.executionPhase).toBe("waiting_auth_recovery");
      expect(tA?.errorCategory).toBe("auth_failed");
      expect(tA?.requiresUserAction).toBe(true);
      expect(tA?.recovery?.state).not.toBe("waiting_network");
      partATicketId = tA!.id;
    }, { timeout: 3000 });
    expect(probeCalls).toBe(0);

    // Fix auth and resume in place on the exact same ticket
    throwAuthErr = false;
    const resumeRes = await fetch(
      `${httpBase}/api/projects/${projectId}/scheduling/tickets/${partATicketId}/resume-recovery`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ mode: "auth_recovered" }),
      },
    );
    expect(resumeRes.status).toBe(200);
    const resumeJson = (await resumeRes.json()) as { ok: boolean; ticketId: string };
    expect(resumeJson.ok).toBe(true);
    expect(resumeJson.ticketId).toBe(partATicketId);

    await vi.waitFor(async () => {
      const res = await fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
        headers: { Cookie: cookie },
      });
      const json = (await res.json()) as { tickets: Array<{ id: string; status: string }> };
      expect(json.tickets.find((t) => t.id === partATicketId)?.status).toBe("merged");
    }, { timeout: 3000 });

    // Part B: persistent -32000 -> immediately blocked in waiting_auth_recovery with trace + capsule + error message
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
        tickets: Array<{
          title: string;
          status: string;
          executionPhase?: string | null;
          errorCategory?: string | null;
          requiresUserAction?: boolean;
          worktreeGcAfter?: number | null;
        }>;
      };
      const tB = tJson.tickets.find((t) => t.title === "Auth Part B");
      expect(tB?.status).toBe("blocked");
      expect(tB?.executionPhase).toBe("waiting_auth_recovery");
      expect(tB?.errorCategory).toBe("auth_failed");
      expect(tB?.requiresUserAction).toBe(true);
      expect(tB?.worktreeGcAfter ?? null).toBeNull();

      const traceJson = (await traceRes.json()) as {
        steps: Array<{ kind: string; title: string }>;
      };
      expect(traceJson.steps.some((s) => s.kind === "worker_failed")).toBe(true);

      const dJson = (await dRes.json()) as {
        messages: Array<{
          role: string;
          kind: string;
          contentMd: string;
          payload: {
            jobs?: Array<{
              taskTitle?: string;
              status?: string;
              ticketStatus?: string;
              recoveryState?: string | null;
              errorCategory?: string | null;
            }>;
          };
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
      expect(capB?.payload.jobs?.[0]?.ticketStatus).toBe("blocked");
      expect(capB?.payload.jobs?.[0]?.recoveryState).toBe("waiting_auth_recovery");
      expect(capB?.payload.jobs?.[0]?.errorCategory).toBe("auth_failed");
    }, { timeout: 4000 });
    expect(probeCalls).toBe(0);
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
});
