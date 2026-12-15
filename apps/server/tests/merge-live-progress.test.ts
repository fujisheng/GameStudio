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
  timeoutMs = 8000,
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

describe("L1 Merge Queue & Conflict Resolution Live Progress (TDD)", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  it("projects L1 conflict integration stage and live tool activity via liveActivity and worker_stream_entries", async () => {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-merge-live-"));
    const dataDir = path.join(tmpRoot, "data");
    const repoDir = path.join(tmpRoot, "game-repo");
    fs.mkdirSync(repoDir, { recursive: true });

    git(repoDir, ["init", "-q", "-b", "main"]);
    git(repoDir, ["config", "user.email", "test@gamestudio.local"]);
    git(repoDir, ["config", "user.name", "Test"]);
    fs.writeFileSync(path.join(repoDir, "shared.txt"), "base line\n");
    fs.mkdirSync(path.join(repoDir, ".gamestudio"), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, ".gamestudio", "gate.json"),
      JSON.stringify({
        commands: [{ name: "quick", command: "node -e 'process.exit(0)'" }],
      }),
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
      STUDIO_TOKEN_SECRET: "merge-live-secret-0123456789abcdef",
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
        name: "Merge Progress Game",
        idea: "Test L1 merge live visibility",
        engineType: "web",
        localPath: repoDir,
        autoStart: false,
      }),
    });
    const { project } = (await projRes.json()) as { project: { id: string } };

    // Disable proactive pre-merge review in test so FakeAcpDriver goes directly to L0/L1 merge
    server.db
      .prepare(
        `UPDATE studio_settings SET model_fallback_policy_json = '{"autoPreMergeReviewEnabled":false}' WHERE id = 'default'`,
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
            title: "Update shared module",
            mandate: "Modify shared.txt cleanly",
            roleLabel: "程序",
          },
        ],
      });
      return "Dispatched";
    };

    let observedLiveActivityDuringIntegrator: unknown = null;
    let observedStreamSubjectsDuringIntegrator: string[] = [];

    fakeDriver.onWorkerSession = async ({
      role,
      ticketId,
      cwd,
      mcpHttpUrl,
      onUpdate,
      sessionId,
    }) => {
      if (role === "worker") {
        // Modify shared.txt on the isolated branch, AND advance main differently to force an L1 merge conflict!
        fs.writeFileSync(path.join(cwd, "shared.txt"), "worker branch version\n");
        git(cwd, ["add", "shared.txt"]);
        git(cwd, ["commit", "-q", "-m", "feat: worker version"]);

        fs.writeFileSync(path.join(repoDir, "shared.txt"), "main concurrent version\n");
        git(repoDir, ["add", "shared.txt"]);
        git(repoDir, ["commit", "-q", "-m", "feat: concurrent main edit"]);

        await callMcpTool(mcpHttpUrl!, "worker_request_merge", {
          summary: "Updated shared.txt",
          verificationEvidence: "Committed on branch",
        });
        return "Requested merge";
      }

      if (role === "integrator" && ticketId) {
        onUpdate?.({
          sessionId,
          type: "tool_call",
          text: "edit_file shared.txt",
          raw: {
            sessionUpdate: "tool_call",
            title: "edit_file shared.txt",
            status: "running",
          },
        });

        observedLiveActivityDuringIntegrator =
          server.schedulingOrchestrator.getWorkerLiveActivity(ticketId);
        observedStreamSubjectsDuringIntegrator = server.schedulingOrchestrator.workerStreams
          .listEntries(ticketId, { limit: 100 })
          .map((e) => e.subject);

        fs.writeFileSync(
          path.join(cwd, "shared.txt"),
          "main concurrent version\nworker branch version\n",
        );
        git(cwd, ["add", "shared.txt"]);
        git(cwd, ["commit", "-q", "--no-edit", "-m", "merge: resolved shared.txt"]);
        await callMcpTool(mcpHttpUrl!, "integrator_report_resolved", {
          summary: "Resolved shared.txt conflict cleanly",
        });
        return "Resolved conflict";
      }
    };

    const sendRes = await fetch(
      `${httpBase}/api/projects/${project.id}/dispatch/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ text: "Update shared.txt" }),
      },
    );
    expect(sendRes.status).toBe(202);

    const tickets = await waitFor(
      () => server.schedulingOrchestrator.engine.listTickets(project.id),
      (list) => list.length === 1 && list[0]!.status === "merged",
      12_000,
    );
    const mergedTicket = tickets[0]!;

    expect(observedLiveActivityDuringIntegrator).toBeTruthy();
    expect(
      (observedLiveActivityDuringIntegrator as { currentToolTitle?: string | null })
        .currentToolTitle,
    ).toContain("L1");
    expect(observedStreamSubjectsDuringIntegrator).toContain("merge_progress");

    const finalEntries = server.schedulingOrchestrator.workerStreams.listEntries(
      mergedTicket.id,
      { limit: 100 },
    );
    const mergeProgressTexts = finalEntries
      .filter((e) => e.subject === "merge_progress")
      .map((e) => e.body)
      .join("\n");
    expect(mergeProgressTexts).toContain("shared.txt");
    expect(
      server.schedulingOrchestrator.getWorkerLiveActivity(mergedTicket.id),
    ).toBeNull();
  }, 15_000);
});
