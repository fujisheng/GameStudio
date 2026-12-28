import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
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

describe("Arch W3-2: Lossless Worker Session Resume", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function setupProjectServer(fakeDriver: FakeAcpDriver) {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-w3-resume-"));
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
      JSON.stringify({
        commands: [{ name: "quick", command: "node -e 'process.exit(0)'" }],
      }),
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
      STUDIO_TOKEN_SECRET: "w3-resume-secret-0123456789abcdef",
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

    const projRes = await fetch(`${httpBase}/api/dispatch/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        name: "Worker Resume Game",
        idea: "Verify lossless resume across terminal states",
        engineType: "web",
        localPath: repoDir,
        autoStart: false,
      }),
    });
    const projJson = (await projRes.json()) as { project: { id: string } };
    return {
      server,
      httpBase,
      cookie,
      projectId: projJson.project.id,
      repoDir,
    };
  }

  function createSeededTicket(
    server: Awaited<ReturnType<typeof buildServer>>,
    projectId: string,
    title: string,
    overrides?: { workspaceMode?: "isolated_worktree" | "serial_shared" },
  ): string {
    const routed = server.schedulingOrchestrator.engine.routeBatch(projectId, [
      {
        kind: "accept",
        triggerId: `trg-${title}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title,
        mandate: `Complete ${title}`,
        workspaceMode: overrides?.workspaceMode ?? "isolated_worktree",
      },
    ]);
    return routed[0]!.ticketId!;
  }

  it("1. getWorkerSendCapability returns exact sendMode matrix across active, reopenable, and readonly states", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { server, projectId } = await setupProjectServer(fakeDriver);
    const orch = server.schedulingOrchestrator;
    orch.effects.pause();

    const tid = createSeededTicket(server, projectId, "Matrix Ticket");
    const db = server.db;

    const checkStatus = (
      status: string,
      opts?: { archivedAt?: number | null; endedAt?: number | null },
    ) => {
      db.prepare(
        "UPDATE scheduling_tickets SET status = ?, archived_at = ?, ended_at = ? WHERE id = ?",
      ).run(
        status,
        opts?.archivedAt ?? null,
        opts?.endedAt ?? null,
        tid,
      );
      const t = orch.engine.getTicket(tid);
      return orch.getWorkerSendCapability(t) as {
        canSendMessage: boolean;
        cannotSendReason: string | null;
        sendMode?: string;
      };
    };

    expect(orch.getWorkerSendCapability(null)).toMatchObject({
      canSendMessage: false,
      sendMode: "readonly",
    });

    for (const activeStatus of ["queued", "running", "waiting_human", "waiting_deps"]) {
      expect(checkStatus(activeStatus)).toEqual({
        canSendMessage: true,
        cannotSendReason: null,
        sendMode: "live",
      });
    }

    for (const reopenStatus of ["merged", "stopped", "failed", "blocked", "merge_blocked"]) {
      const ended = reopenStatus === "merged" || reopenStatus === "stopped" ? Date.now() : null;
      expect(checkStatus(reopenStatus, { endedAt: ended })).toEqual({
        canSendMessage: true,
        cannotSendReason: null,
        sendMode: "reopen_session",
      });
    }

    const mergingCap = checkStatus("merging");
    expect(mergingCap.canSendMessage).toBe(false);
    expect(mergingCap.sendMode).toBe("readonly");
    expect(mergingCap.cannotSendReason).toBeTruthy();

    const readyCap = checkStatus("ready_to_merge");
    expect(readyCap.canSendMessage).toBe(false);
    expect(readyCap.sendMode).toBe("readonly");
    expect(readyCap.cannotSendReason).toBeTruthy();

    const archivedCap = checkStatus("stopped", {
      archivedAt: Date.now(),
      endedAt: Date.now(),
    });
    expect(archivedCap.canSendMessage).toBe(false);
    expect(archivedCap.sendMode).toBe("readonly");
    expect(archivedCap.cannotSendReason).toBeTruthy();
  });

  it("2. reopenTicketWithHumanInput & deliverHumanReply support failed/blocked/stopped/merged, forbid archived/merging, reset merge state, and survive reconcileInterrupted Step A + stale cleanup_worktree", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { server, projectId, repoDir } = await setupProjectServer(fakeDriver);
    const orch = server.schedulingOrchestrator;
    const engine = orch.engine as unknown as {
      reopenTicketWithHumanInput?: (
        ticketId: string,
        triggerId: string,
        guidanceText: string,
        options?: { forceEscalateModel?: boolean; priorityHuman?: boolean },
      ) => ReturnType<typeof orch.engine.getTicket>;
      deliverHumanReply: typeof orch.engine.deliverHumanReply;
      getTicket: typeof orch.engine.getTicket;
      listAssignments: typeof orch.engine.listAssignments;
      reconcileInterrupted: typeof orch.engine.reconcileInterrupted;
      markTicketMerged: typeof orch.engine.markTicketMerged;
    };
    orch.effects.pause();

    expect(typeof engine.reopenTicketWithHumanInput).toBe("function");

    // Verify failed / blocked / stopped preserve worktree & branch, bump attempt_no, clear ended_at & merge_commit_sha
    for (const startStatus of ["failed", "blocked", "stopped"] as const) {
      const tid = createSeededTicket(server, projectId, `Reopen ${startStatus}`);
      const wtDir = path.join(repoDir, ".gamestudio", "worktrees", `keep-${startStatus}`);
      fs.mkdirSync(wtDir, { recursive: true });
      const now = Date.now();
      server.db
        .prepare(
          `UPDATE scheduling_tickets
           SET status = ?, worktree_path = ?, branch_name = ?, base_git_ref = 'abc123',
               merge_commit_sha = 'oldsha', ended_at = ?
           WHERE id = ?`,
        )
        .run(
          startStatus,
          wtDir,
          `gs/ticket/${startStatus}`,
          startStatus === "stopped" ? now : null,
          tid,
        );
      server.db
        .prepare(
          `INSERT INTO scheduling_merge_queue (id, project_id, ticket_id, status, tier, merge_strategy, require_approval, merged_commit_sha, merged_at, created_at, updated_at)
           VALUES (?, ?, ?, 'needs_human', 'L2', 'no_ff', 0, 'oldsha', ?, ?, ?)`,
        )
        .run(`mq-${startStatus}`, projectId, tid, now, now, now);

      const beforeAsgs = engine.listAssignments(tid);
      const beforeMaxAttempt = Math.max(...beforeAsgs.map((a) => a.attemptNo));
      const reopened = engine.reopenTicketWithHumanInput!(tid, `trg-re-${startStatus}`, `Resume from ${startStatus}`)!;
      expect(reopened.status).toBe("queued");
      expect(reopened.endedAt).toBeNull();
      expect(reopened.mergeCommitSha).toBeNull();
      expect(reopened.worktreePath).toBe(wtDir);
      expect(reopened.branchName).toBe(`gs/ticket/${startStatus}`);
      const afterAsgs = engine.listAssignments(tid);
      const newestAsg = afterAsgs.find((a) => a.id === reopened.activeAssignmentId)!;
      expect(newestAsg.attemptNo).toBe(beforeMaxAttempt + 1);
      const mqRow = server.db
        .prepare("SELECT * FROM scheduling_merge_queue WHERE ticket_id = ?")
        .get(tid);
      expect(mqRow).toBeUndefined();
      const eff = server.db
        .prepare(
          "SELECT payload_json FROM scheduling_effects WHERE kind = 'launch_assignment' AND effect_key = ?",
        )
        .get(tid) as { payload_json: string } | undefined;
      expect(eff).toBeDefined();
      expect(JSON.parse(eff!.payload_json)).toMatchObject({
        priorityHuman: true,
        reopenFromStatus: startStatus,
      });
    }

    // Verify merged clears worktree/branch/base_git_ref, merge_commit_sha, ended_at, merge_queue, cleanup_worktree effect,
    // and reconcileInterrupted Step A does NOT turn it back into merged.
    const mergedTid = createSeededTicket(server, projectId, "Reopen Merged");
    const wtMerged = path.join(repoDir, ".gamestudio", "worktrees", "merged-old");
    fs.mkdirSync(wtMerged, { recursive: true });
    const now = Date.now();
    server.db
      .prepare(
        `UPDATE scheduling_tickets
         SET status = 'merged', worktree_path = ?, branch_name = 'gs/ticket/merged-old',
             base_git_ref = 'base001', merge_commit_sha = 'merge001', ended_at = ?
         WHERE id = ?`,
      )
      .run(wtMerged, now, mergedTid);
    server.db
      .prepare(
        `INSERT INTO scheduling_merge_queue (id, project_id, ticket_id, status, tier, merge_strategy, require_approval, merged_commit_sha, merged_at, created_at, updated_at)
         VALUES ('mq-merged-old', ?, ?, 'merged', 'L0', 'no_ff', 0, 'merge001', ?, ?, ?)`,
      )
      .run(projectId, mergedTid, now, now, now);
    orch.effects.enqueue("cleanup_worktree", mergedTid, {
      projectId,
      ticketId: mergedTid,
      worktreePath: wtMerged,
      branchName: "gs/ticket/merged-old",
    });

    const reopenedMerged = engine.deliverHumanReply(
      mergedTid,
      "trg-merged-followup",
      "Please iterate incrementally on top of main",
    );
    expect(reopenedMerged.status).toBe("queued");
    expect(reopenedMerged.endedAt).toBeNull();
    expect(reopenedMerged.mergeCommitSha).toBeNull();
    expect(reopenedMerged.worktreePath).toBeNull();
    expect(reopenedMerged.branchName).toBeNull();
    expect(reopenedMerged.baseGitRef).toBeNull();

    const mqAfter = server.db
      .prepare("SELECT * FROM scheduling_merge_queue WHERE ticket_id = ?")
      .get(mergedTid);
    expect(mqAfter).toBeUndefined();
    const cleanupEff = server.db
      .prepare("SELECT * FROM scheduling_effects WHERE kind = 'cleanup_worktree' AND effect_key = ?")
      .get(mergedTid);
    expect(cleanupEff).toBeUndefined();

    // enqueueMerge ON CONFLICT resets merged_commit_sha and merged_at
    server.db
      .prepare(
        `INSERT INTO scheduling_merge_queue (id, project_id, ticket_id, status, tier, merge_strategy, require_approval, merged_commit_sha, merged_at, created_at, updated_at)
         VALUES ('mq-stale', ?, ?, 'merged', 'L0', 'no_ff', 0, 'stale-sha', ?, ?, ?)`,
      )
      .run(projectId, mergedTid, now, now, now);
    const resetMq = orch.mergeQueue.enqueueMerge(mergedTid);
    expect(resetMq.status).toBe("queued");
    expect(resetMq.mergedCommitSha).toBeNull();
    expect(resetMq.mergedAt).toBeNull();

    // ReconcileInterrupted Step A must keep reopened ticket in 'queued'
    server.db.prepare("DELETE FROM scheduling_merge_queue WHERE ticket_id = ?").run(mergedTid);
    engine.reconcileInterrupted();
    expect(engine.getTicket(mergedTid)!.status).toBe("queued");

    // Stale cleanup_worktree effect MUST NOT delete active reopened worktree
    const liveWt = path.join(repoDir, ".gamestudio", "worktrees", "reopened-live");
    fs.mkdirSync(liveWt, { recursive: true });
    server.db
      .prepare("UPDATE scheduling_tickets SET status = 'running', worktree_path = ?, branch_name = 'gs/ticket/live' WHERE id = ?")
      .run(liveWt, mergedTid);
    const cleanupHandler = (
      orch.effects as unknown as {
        handlers: Map<string, { run: (item: { payload: unknown }) => Promise<void> }>;
      }
    ).handlers?.get("cleanup_worktree");
    expect(cleanupHandler).toBeDefined();
    await cleanupHandler!.run({
      payload: {
        projectId,
        ticketId: mergedTid,
        worktreePath: liveWt,
        branchName: "gs/ticket/live",
      },
    });
    expect(fs.existsSync(liveWt)).toBe(true);
    expect(engine.getTicket(mergedTid)!.worktreePath).toBe(liveWt);

    // Forbidden states: archived, merging, ready_to_merge
    const forbiddenTid = createSeededTicket(server, projectId, "Forbidden Ticket");
    server.db
      .prepare("UPDATE scheduling_tickets SET status = 'merging', archived_at = NULL WHERE id = ?")
      .run(forbiddenTid);
    expect(() =>
      engine.reopenTicketWithHumanInput!(forbiddenTid, "trg-m", "Nope"),
    ).toThrow(/merging/i);

    server.db
      .prepare("UPDATE scheduling_tickets SET status = 'ready_to_merge', archived_at = NULL WHERE id = ?")
      .run(forbiddenTid);
    expect(() =>
      engine.reopenTicketWithHumanInput!(forbiddenTid, "trg-r", "Nope"),
    ).toThrow(/merging/i);

    server.db
      .prepare("UPDATE scheduling_tickets SET status = 'stopped', archived_at = ? WHERE id = ?")
      .run(now, forbiddenTid);
    expect(() =>
      engine.reopenTicketWithHumanInput!(forbiddenTid, "trg-a", "Nope"),
    ).toThrow(/archived/i);
  });

  it("3. sendWorkerDirectMessage reopens stopped/failed/blocked, clears 4 runtime structures, records NEW assignmentId, and rejects archived/merging with 409", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { server, projectId } = await setupProjectServer(fakeDriver);
    const orch = server.schedulingOrchestrator;

    for (const status of ["stopped", "failed", "blocked"] as const) {
      orch.effects.pause();
      const tid = createSeededTicket(server, projectId, `Direct ${status}`);
      const oldAsgId = orch.engine.getTicket(tid)!.activeAssignmentId!;
      server.db
        .prepare("UPDATE scheduling_tickets SET status = ?, ended_at = ? WHERE id = ?")
        .run(status, status === "stopped" ? Date.now() : null, tid);
      server.db
        .prepare("UPDATE scheduling_assignments SET status = ?, ended_at = ? WHERE id = ?")
        .run(status === "stopped" ? "stopped" : "failed", Date.now(), oldAsgId);

      // Populate all 4 runtime structures before reopen
      orch.state.markHooksEvaluated(tid);
      orch.state.recoveryTracker.setInternal(tid, {
        networkStartedAt: Date.now(),
        networkAttempts: 1,
        authAttempts: 0,
        autoHealAttempts: 0,
        info: {
          state: "waiting_network",
          reason: "transient error",
          attempt: 1,
          nextRetryAt: Date.now() + 100,
        },
      });
      orch.state.interruptedForSteerTickets.add(tid);
      orch.state.lastIntegratorTargetByTicket.set(tid, {
        providerId: "opencode2",
        modelId: "test-model",
        modelEffort: "medium",
        modelTier: "t2",
      });

      const summariesBefore = orch.getWorkerSessionSummaries(tid);
      expect(summariesBefore.some((s) => s.assignmentId === oldAsgId && s.canSendMessage && !s.isActive)).toBe(true);

      const sent = await orch.sendWorkerDirectMessage(projectId, tid, `Wake from ${status}`);
      expect(sent.ticket.status).toBe("queued");
      expect(sent.ticket.activeAssignmentId).not.toBe(oldAsgId);
      expect(sent.entry.assignmentId).toBe(sent.ticket.activeAssignmentId);
      expect(orch.state.hooksEvaluatedTicketIds.has(tid)).toBe(false);
      expect(orch.state.interruptedForSteerTickets.has(tid)).toBe(false);
      expect(orch.state.lastIntegratorTargetByTicket.has(tid)).toBe(false);
      expect(orch.state.recoveryTracker.get(tid)).toBeNull();
    }

    const archivedTid = createSeededTicket(server, projectId, "Archived Direct");
    server.db
      .prepare("UPDATE scheduling_tickets SET status = 'stopped', archived_at = ?, ended_at = ? WHERE id = ?")
      .run(Date.now(), Date.now(), archivedTid);
    await expect(
      orch.sendWorkerDirectMessage(projectId, archivedTid, "Should fail"),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "WORKER_SESSION_ENDED",
    });

    const mergingTid = createSeededTicket(server, projectId, "Merging Direct");
    server.db
      .prepare("UPDATE scheduling_tickets SET status = 'merging' WHERE id = ?")
      .run(mergingTid);
    await expect(
      orch.sendWorkerDirectMessage(projectId, mergingTid, "Should fail"),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "WORKER_SESSION_ENDED",
    });
  });

  it("4. End-to-end reopen from merged starts fresh session without stale deleted-worktree CWD resume, merges Round 2/3 on top of main, re-evaluates hooks, and keeps loadSession hit/fallback for retained failed worktree", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { server, httpBase, cookie, projectId, repoDir } = await setupProjectServer(fakeDriver);
    const orch = server.schedulingOrchestrator;

    // Add a harmless post-merge hook rule so hooksEvaluatedTicketIds gets populated
    fs.mkdirSync(path.join(repoDir, ".gamestudio"), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, ".gamestudio", "harness.json"),
      JSON.stringify({
        hooks: [
          {
            id: "hook-followup-test",
            name: "Follow-up verify",
            enabled: true,
            event: "ticket_merged",
            when: { minChangedFiles: 1 },
            action: {
              type: "enqueue_ticket",
              title: "Post-merge check",
              mandate: "Verify merged changes",
              roleLabel: "QA",
            },
          },
        ],
      }),
    );

    const capturedStartSpecs: Array<{
      initialPrompt: string;
      resumePrompt?: string;
      resumeSessionId?: string | null;
      cwd: string;
    }> = [];
    const origStartSpy = vi
      .spyOn(fakeDriver, "startSession")
      .mockImplementationOnce(async (spec) => {
        capturedStartSpecs.push({
          initialPrompt: spec.initialPrompt,
          resumePrompt: spec.resumePrompt,
          resumeSessionId: spec.resumeSessionId,
          cwd: spec.cwd,
        });
        return originalStartSession(spec);
      });
    const capturedPrompts: Array<{
      round: number;
      initialPrompt: string;
      resumePrompt?: string;
      resumeSessionId?: string | null;
      cwd: string;
    }> = [];
    let workerCallCount = 0;
    const originalStartSession = fakeDriver.startSession.bind(fakeDriver);
    let simulateResumed = true;
    origStartSpy.mockRestore();
    vi.spyOn(fakeDriver, "startSession").mockImplementation(async (spec) => {
      capturedStartSpecs.push({
        initialPrompt: spec.initialPrompt,
        resumePrompt: spec.resumePrompt,
        resumeSessionId: spec.resumeSessionId,
        cwd: spec.cwd,
      });
      const wrappedSpec = {
        ...spec,
        onSessionCreated: (sid: string) => {
          spec.onSessionCreated?.(sid, { resumed: simulateResumed });
        },
      };
      return originalStartSession(wrappedSpec);
    });

    fakeDriver.onWorkerSession = async (spec) => {
      workerCallCount += 1;
      const round = workerCallCount;
      capturedPrompts.push({
        round,
        initialPrompt: spec.initialPrompt,
        resumePrompt: spec.resumePrompt,
        resumeSessionId: spec.resumeSessionId,
        cwd: spec.cwd,
      });

      if (round === 1) {
        fs.writeFileSync(path.join(spec.cwd, "feature.txt"), "round-1\n");
        git(spec.cwd, ["add", "feature.txt"]);
        git(spec.cwd, ["commit", "-q", "-m", "feat: round 1"]);
        await callMcpTool(spec.mcpHttpUrl!, "worker_request_merge", {
          summary: "Round 1 done",
          verificationEvidence: "ok",
        });
        return;
      }

      if (round === 2) {
        // Round 1 file must already exist in recreated worktree from latest main HEAD
        expect(fs.readFileSync(path.join(spec.cwd, "feature.txt"), "utf8")).toContain("round-1");
        fs.appendFileSync(path.join(spec.cwd, "feature.txt"), "round-2\n");
        git(spec.cwd, ["add", "feature.txt"]);
        git(spec.cwd, ["commit", "-q", "-m", "feat: round 2"]);
        await callMcpTool(spec.mcpHttpUrl!, "worker_request_merge", {
          summary: "Round 2 incremental follow-up done",
          verificationEvidence: "ok",
        });
        return;
      }

      // Round 3: simulate fallback check and complete cleanly
      fs.appendFileSync(path.join(spec.cwd, "feature.txt"), "round-3\n");
      git(spec.cwd, ["add", "feature.txt"]);
      git(spec.cwd, ["commit", "-q", "-m", "feat: round 3"]);
      await callMcpTool(spec.mcpHttpUrl!, "worker_request_merge", {
        summary: "Round 3 fallback follow-up done",
        verificationEvidence: "ok",
      });
    };

    const tid = createSeededTicket(server, projectId, "Merged FollowUp Feature", {
      workspaceMode: "isolated_worktree",
    });
    orch.effects.kick();

    let firstMergeSha = "";
    await vi.waitFor(
      () => {
        const t = orch.engine.getTicket(tid);
        expect(t?.status).toBe("merged");
        expect(t?.mergeCommitSha).toBeTruthy();
        firstMergeSha = t!.mergeCommitSha!;
      },
      { timeout: 10_000 },
    );
    expect(fs.readFileSync(path.join(repoDir, "feature.txt"), "utf8")).toContain("round-1");

    // Verify GET /logs directly passes through sendMode before reopening
    const preLogsRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/workers/${tid}/logs`,
      { headers: { Cookie: cookie } },
    );
    expect(preLogsRes.status).toBe(200);
    const preLogsJson = (await preLogsRes.json()) as {
      canSendMessage: boolean;
      sendMode?: string;
      workers?: Array<{ sendMode?: string }>;
    };
    expect(preLogsJson.canSendMessage).toBe(true);
    expect(preLogsJson.sendMode).toBe("reopen_session");
    expect(preLogsJson.workers?.[0]?.sendMode).toBe("reopen_session");

    // Round 2: reopen from merged MUST start fresh session (no stale deleted-worktree driverSessionId)
    orch.state.markHooksEvaluated(tid);
    simulateResumed = true;

    const round2Res = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/workers/${tid}/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ message: "请在 round-1 基础上追加 round-2" }),
      },
    );
    expect(round2Res.status).toBe(200);
    const round2Json = (await round2Res.json()) as {
      accepted: boolean;
      sendMode?: string;
      entry: { assignmentId: string | null };
      job: { status: string };
    };
    expect(round2Json.accepted).toBe(true);
    expect(round2Json.sendMode).toBe("live");

    let secondMergeSha = "";
    await vi.waitFor(
      () => {
        const t = orch.engine.getTicket(tid);
        expect(t?.status).toBe("merged");
        expect(t?.mergeCommitSha).toBeTruthy();
        expect(t?.mergeCommitSha).not.toBe(firstMergeSha);
        secondMergeSha = t!.mergeCommitSha!;
      },
      { timeout: 10_000 },
    );

    const p2 = capturedStartSpecs[1]!;
    expect(p2.initialPrompt).toMatch(/已合入|已合并/);
    expect(p2.resumePrompt ?? "").toMatch(/已合入|已合并/);
    expect(p2.resumeSessionId).toBeNull();
    expect(fs.readFileSync(path.join(repoDir, "feature.txt"), "utf8")).toContain("round-2");
    expect(secondMergeSha).not.toBe(firstMergeSha);

    await vi.waitFor(
      () => {
        expect(orch.state.hooksEvaluatedTicketIds.has(tid)).toBe(true);
      },
      { timeout: 3000 },
    );

    // Round 3: second merged reopen also merges cleanly with fresh session
    simulateResumed = false;
    const round3Res = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/workers/${tid}/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ message: "再追加 round-3 并验证 fresh session" }),
      },
    );
    expect(round3Res.status).toBe(200);

    await vi.waitFor(
      () => {
        const t = orch.engine.getTicket(tid);
        expect(t?.status).toBe("merged");
        expect(t?.mergeCommitSha).not.toBe(secondMergeSha);
      },
      { timeout: 10_000 },
    );

    const p3 = capturedStartSpecs[2]!;
    expect(p3.resumeSessionId).toBeNull();
    expect(fs.readFileSync(path.join(repoDir, "feature.txt"), "utf8")).toContain("round-3");

    // Verify loadSession hit & fallback remain intact on a retained failed worktree (CWD still exists)
    const retainedTid = createSeededTicket(server, projectId, "Retained Failed Resume", {
      workspaceMode: "isolated_worktree",
    });
    const retainedWt = await orch.worktrees.createWorktree({
      projectRoot: repoDir,
      ticketId: retainedTid,
      slug: "retained-failed",
    });
    orch.engine.assignWorkspace(retainedTid, {
      workspaceMode: "isolated_worktree",
      worktreePath: retainedWt.worktreePath,
      branchName: retainedWt.branchName,
      baseGitRef: retainedWt.baseCommitSha,
      targetBranch: retainedWt.targetBranch,
    });
    const retainedAsg1 = orch.engine.getTicket(retainedTid)!.activeAssignmentId!;
    orch.engine.markAssignmentRunning(retainedTid, retainedAsg1, "sess-retained-1");
    orch.engine.workerReport(retainedTid, { state: "failed", summary: "fail once" });

    fakeDriver.onWorkerSession = async (spec) => {
      if (spec.ticketId === retainedTid) {
        await callMcpTool(spec.mcpHttpUrl!, "worker_report", {
          state: "failed",
          summary: "still failing for fallback check",
        });
      }
    };
    simulateResumed = true;
    const hitRes = orch.engine.reopenTicketWithHumanInput(retainedTid, "trg-hit", "try hit");
    await orch.handleLaunchAssignmentEffect({
      projectId,
      ticketId: retainedTid,
      assignmentId: hitRes.activeAssignmentId!,
      reopenFromStatus: "failed",
    });
    const logsHit = orch.workerStreams.listEntries(retainedTid, { limit: 120 });
    expect(
      logsHit.some(
        (e) =>
          e.kind === "system_event" &&
          e.subject === "session_started" &&
          e.body.includes("已热恢复原会话") &&
          e.body.includes("loadSession 命中"),
      ),
    ).toBe(true);

    simulateResumed = false;
    const fallbackRes = orch.engine.reopenTicketWithHumanInput(
      retainedTid,
      "trg-fallback",
      "try fallback",
    );
    await orch.handleLaunchAssignmentEffect({
      projectId,
      ticketId: retainedTid,
      assignmentId: fallbackRes.activeAssignmentId!,
      reopenFromStatus: "failed",
    });
    const logsFallback = orch.workerStreams.listEntries(retainedTid, { limit: 200 });
    expect(
      logsFallback.some(
        (e) =>
          e.kind === "system_event" &&
          e.subject === "session_started" &&
          e.body.includes("loadSession 回退新建会话"),
      ),
    ).toBe(true);
  }, 25_000);
});
