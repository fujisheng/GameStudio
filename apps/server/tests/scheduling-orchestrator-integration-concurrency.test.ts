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

describe("SchedulingOrchestrator Server & ACP API Integration — Concurrency & Merge Safety (17-23)", () => {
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
});
