import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SchedulingResilienceOptions } from "../src/scheduling/scheduling-orchestrator.js";
import { callMcpTool, FakeAcpDriver } from "./helpers/fake-acp-driver.js";
import {
  createCleanupStack,
  git,
  setupOrchestratorProjectServer,
} from "./helpers/server-fixture.js";

describe("SchedulingOrchestrator Server & ACP API Integration — Failover & Peer Review (24-29)", () => {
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
