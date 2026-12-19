import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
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

async function waitFor<T>(
  fn: () => T | Promise<T>,
  predicate: (val: T) => boolean,
  timeoutMs = 10_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last!: T;
  while (Date.now() < deadline) {
    last = await fn();
    if (predicate(last)) return last;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error(`waitFor timed out; last value: ${JSON.stringify(last)}`);
}

describe("merge-conflict v2 E2E (升档 + 会话实时唤醒 + 决策卡自由文本)", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function setupHarness() {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-merge-v2-e2e-"));
    const dataDir = path.join(tmpRoot, "data");
    const repoDir = path.join(tmpRoot, "repo");
    fs.mkdirSync(repoDir, { recursive: true });

    git(repoDir, ["init", "-q", "-b", "main"]);
    git(repoDir, ["config", "user.email", "test@gamestudio.local"]);
    git(repoDir, ["config", "user.name", "Test"]);
    fs.writeFileSync(path.join(repoDir, "shared.txt"), "base\n", "utf8");
    fs.mkdirSync(path.join(repoDir, ".gamestudio"), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, ".gamestudio", "gate.json"),
      JSON.stringify({
        commands: [{ name: "quick", command: "node -e 'process.exit(0)'" }],
      }),
      "utf8",
    );
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-q", "-m", "init"]);

    const fakeDriver = new FakeAcpDriver();
    const config = loadServerConfig({
      STUDIO_DATA_DIR: dataDir,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "test-password-123",
      STUDIO_TOKEN_SECRET: "merge-v2-secret-0123456789abcdef",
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
        name: "Merge V2 E2E",
        idea: "Test merge conflict v2",
        engineType: "web",
        localPath: repoDir,
        autoStart: false,
      }),
    });
    const { project } = (await projRes.json()) as { project: { id: string } };

    server.db
      .prepare(
        `UPDATE studio_settings
         SET model_fallback_policy_json = '{"autoPreMergeReviewEnabled":false,"preMergeReviewMode":"off"}'
         WHERE id = 'default'`,
      )
      .run();

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const triggerMatch = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const triggerId = triggerMatch?.[1] ?? "trg-1";
      await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "Modify shared feature",
            mandate: "Update shared.txt",
            roleLabel: "程序",
          },
        ],
      });
      return "Dispatched";
    };

    return { server, httpBase, cookie, projectId: project.id, repoDir, fakeDriver };
  }

  it("1. merge_blocked 后制作人直接进子会话发消息：立即唤醒 Worker、作废旧决策卡并成功解决合入", async () => {
    const { server, httpBase, cookie, projectId, repoDir, fakeDriver } =
      await setupHarness();

    let workerRuns = 0;
    let sawConflictResumeContext = false;
    let sawUserMessageInResume = false;

    fakeDriver.onWorkerSession = async ({ role, cwd, mcpHttpUrl, initialPrompt }) => {
      if (role === "integrator") {
        await callMcpTool(mcpHttpUrl!, "integrator_escalate", {
          reason: "两侧都改动了核心逻辑",
          conflictType: "needs_escalation",
          attemptedSteps: "检查了 diff，希望由原任务结合需求解决",
        });
        return "Escalated";
      }

      workerRuns += 1;
      if (workerRuns === 1) {
        fs.writeFileSync(path.join(cwd, "shared.txt"), "worker-v1\n", "utf8");
        git(cwd, ["add", "shared.txt"]);
        git(cwd, ["commit", "-q", "-m", "feat: worker v1"]);

        fs.writeFileSync(path.join(repoDir, "shared.txt"), "main-v1\n", "utf8");
        git(repoDir, ["add", "shared.txt"]);
        git(repoDir, ["commit", "-q", "-m", "feat: main v1"]);

        await callMcpTool(mcpHttpUrl!, "worker_request_merge", {
          summary: "first submit",
          verificationEvidence: "ok",
        });
        return "Requested merge";
      }

      sawConflictResumeContext = initialPrompt.includes("合并冲突续解上下文");
      sawUserMessageInResume = initialPrompt.includes("请保留双方功能把冲突解决后合入");
      try {
        git(cwd, ["merge", "--no-edit", "main"]);
      } catch {
        // expected conflict
      }
      fs.writeFileSync(path.join(cwd, "shared.txt"), "main-v1 + worker-v1\n", "utf8");
      git(cwd, ["add", "shared.txt"]);
      git(cwd, ["commit", "--no-edit", "-q"]);
      await callMcpTool(mcpHttpUrl!, "worker_request_merge", {
        summary: "resolved per producer guidance",
        verificationEvidence: "merged cleanly",
      });
      return "Resolved and requested merge";
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Update shared feature" }),
    });

    const blockedTicket = await waitFor(
      () => server.schedulingOrchestrator.engine.listTickets(projectId)[0],
      (t) => Boolean(t && t.status === "merge_blocked"),
      10_000,
    );
    expect(blockedTicket!.status).toBe("merge_blocked");

    const pendingBefore = server.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM dispatch_messages
         WHERE project_id = ? AND kind = 'decision_card' AND status = 'pending_decision'`,
      )
      .get(projectId) as { cnt: number };
    expect(pendingBefore.cnt).toBeGreaterThanOrEqual(1);

    const sendMsgRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/workers/${blockedTicket!.id}/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          message: "请保留双方功能把冲突解决后合入",
          interrupt: true,
        }),
      },
    );
    expect(sendMsgRes.status).toBe(200);

    const mergedTicket = await waitFor(
      () => server.schedulingOrchestrator.engine.getTicket(blockedTicket!.id),
      (t) => Boolean(t && t.status === "merged"),
      10_000,
    );
    expect(mergedTicket!.status).toBe("merged");
    expect(workerRuns).toBe(2);
    expect(sawConflictResumeContext).toBe(true);
    expect(sawUserMessageInResume).toBe(true);
    expect(fs.readFileSync(path.join(repoDir, "shared.txt"), "utf8")).toBe(
      "main-v1 + worker-v1\n",
    );

    const pendingAfter = server.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM dispatch_messages
         WHERE project_id = ? AND kind = 'decision_card' AND status = 'pending_decision'`,
      )
      .get(projectId) as { cnt: number };
    expect(pendingAfter.cnt).toBe(0);
  }, 18_000);

  it("2. 合并决策卡填写自由文本指引提交时，不丢弃指引并自动唤醒 Worker 解决合入", async () => {
    const { server, httpBase, cookie, projectId, repoDir, fakeDriver } =
      await setupHarness();

    let workerRuns = 0;
    let receivedGuidance = "";

    fakeDriver.onWorkerSession = async ({ role, cwd, mcpHttpUrl, initialPrompt }) => {
      if (role === "integrator") {
        await callMcpTool(mcpHttpUrl!, "integrator_escalate", {
          reason: "两侧模式互斥",
          conflictType: "functional_conflict",
          functionalConflictPoints: [
            {
              featureArea: "shared.txt",
              incomingBehavior: "worker-mode",
              mainlineBehavior: "main-mode",
            },
          ],
        });
        return "Functional conflict";
      }

      workerRuns += 1;
      if (workerRuns === 1) {
        fs.writeFileSync(path.join(cwd, "shared.txt"), "worker-mode\n", "utf8");
        git(cwd, ["add", "shared.txt"]);
        git(cwd, ["commit", "-q", "-m", "feat: worker mode"]);

        fs.writeFileSync(path.join(repoDir, "shared.txt"), "main-mode\n", "utf8");
        git(repoDir, ["add", "shared.txt"]);
        git(repoDir, ["commit", "-q", "-m", "feat: main mode"]);

        await callMcpTool(mcpHttpUrl!, "worker_request_merge", {
          summary: "mode changed",
          verificationEvidence: "ok",
        });
        return "Requested merge";
      }

      receivedGuidance = initialPrompt;
      try {
        git(cwd, ["merge", "--no-edit", "main"]);
      } catch {}
      fs.writeFileSync(path.join(cwd, "shared.txt"), "dual-mode-compatible\n", "utf8");
      git(cwd, ["add", "shared.txt"]);
      git(cwd, ["commit", "--no-edit", "-q"]);
      await callMcpTool(mcpHttpUrl!, "worker_request_merge", {
        summary: "dual mode implemented",
        verificationEvidence: "ok",
      });
      return "Done";
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Update shared feature" }),
    });

    const blockedTicket = await waitFor(
      () => server.schedulingOrchestrator.engine.listTickets(projectId)[0],
      (t) => Boolean(t && t.status === "merge_blocked"),
      10_000,
    );

    const card = server.db
      .prepare(
        `SELECT id FROM dispatch_messages
         WHERE project_id = ? AND kind = 'decision_card' AND status = 'pending_decision'
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(projectId) as { id: string } | undefined;
    expect(card).toBeDefined();

    const resolveRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/decisions/${card!.id}/resolve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          choice: "resolve_with_guidance",
          freeText: "改为兼容双模式 dual-mode-compatible",
        }),
      },
    );
    expect(resolveRes.status).toBe(200);

    const merged = await waitFor(
      () => server.schedulingOrchestrator.engine.getTicket(blockedTicket!.id),
      (t) => Boolean(t && t.status === "merged"),
      10_000,
    );
    expect(merged!.status).toBe("merged");
    expect(receivedGuidance).toContain("改为兼容双模式 dual-mode-compatible");
    expect(fs.readFileSync(path.join(repoDir, "shared.txt"), "utf8")).toBe(
      "dual-mode-compatible\n",
    );
  }, 18_000);

  it("3. L1 标准档 needs_escalation 后自动触发 L1 能力升档并成功合入，决策卡记录完整轨迹", async () => {
    const { server, httpBase, cookie, projectId, repoDir, fakeDriver } =
      await setupHarness();

    const integratorPrompts: string[] = [];
    fakeDriver.onWorkerSession = async ({ role, cwd, mcpHttpUrl, initialPrompt }) => {
      if (role === "worker") {
        fs.writeFileSync(path.join(cwd, "shared.txt"), "worker-change\n", "utf8");
        git(cwd, ["add", "shared.txt"]);
        git(cwd, ["commit", "-q", "-m", "feat: worker change"]);

        fs.writeFileSync(path.join(repoDir, "shared.txt"), "main-change\n", "utf8");
        git(repoDir, ["add", "shared.txt"]);
        git(repoDir, ["commit", "-q", "-m", "feat: main change"]);

        await callMcpTool(mcpHttpUrl!, "worker_request_merge", {
          summary: "done",
          verificationEvidence: "ok",
        });
        return "Requested";
      }

      integratorPrompts.push(initialPrompt);
      if (integratorPrompts.length === 1) {
        await callMcpTool(mcpHttpUrl!, "integrator_escalate", {
          reason: "需升档分析上下文",
          conflictType: "needs_escalation",
          attemptedSteps: "初步比对了冲突段",
        });
        return "Needs escalation";
      }

      fs.writeFileSync(path.join(cwd, "shared.txt"), "main-change + worker-change\n", "utf8");
      git(cwd, ["add", "shared.txt"]);
      git(cwd, ["commit", "--no-edit", "-q"]);
      await callMcpTool(mcpHttpUrl!, "integrator_report_resolved", {
        summary: "L1 升档已完整保留双方修改",
        conflictCategory: "non_functional",
      });
      return "Resolved";
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "Update shared feature" }),
    });

    const mergedTicket = await waitFor(
      () => server.schedulingOrchestrator.engine.listTickets(projectId)[0],
      (t) => Boolean(t && t.status === "merged"),
      10_000,
    );
    expect(mergedTicket!.status).toBe("merged");
    expect(integratorPrompts).toHaveLength(2);
    expect(integratorPrompts[1]).toContain("L1 能力升档");
    expect(integratorPrompts[1]).toContain("需升档分析上下文");

    const mq = server.schedulingOrchestrator.mergeQueue.getItem(mergedTicket!.id);
    expect(mq?.resolutionAudit?.map((a) => a.stage)).toEqual([
      "l1_standard",
      "l1_escalated",
    ]);
  }, 18_000);
});
