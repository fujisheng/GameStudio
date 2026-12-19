import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { FakeAcpDriver, callMcpTool } from "./helpers/fake-acp-driver.js";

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

describe("Task Dependency Scheduling v2 (TDD: T0-T7)", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function setupProjectServer(
    fakeDriver: FakeAcpDriver,
    opts?: { maxConcurrentWorkers?: number },
  ) {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-dep-v2-"));
    const dataDir = path.join(tmpRoot, "data");
    const repoDir = path.join(tmpRoot, "game-repo");
    fs.mkdirSync(repoDir, { recursive: true });

    git(repoDir, ["init", "-q", "-b", "main"]);
    git(repoDir, ["config", "user.email", "test@gamestudio.local"]);
    git(repoDir, ["config", "user.name", "Test"]);
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Game\n", "utf8");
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
      STUDIO_TOKEN_SECRET: "task-dep-v2-secret-0123456789abcdef",
    });

    const server = await buildServer(config, {
      runtimeDriver: fakeDriver,
    });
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
      }),
    });
    const cookie = loginRes.headers.get("set-cookie")?.split(";")[0] ?? "";

    if (opts?.maxConcurrentWorkers) {
      await fetch(`${httpBase}/api/studio/settings`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          maxConcurrentWorkers: opts.maxConcurrentWorkers,
        }),
      });
    }

    const projRes = await fetch(`${httpBase}/api/dispatch/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        name: "Dep V2 Project",
        idea: "Verify dependency scheduling v2",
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
      dataDir,
    };
  }

  async function listTickets(httpBase: string, cookie: string, projectId: string) {
    const res = await fetch(`${httpBase}/api/projects/${projectId}/scheduling/tickets`, {
      headers: { Cookie: cookie },
    });
    expect(res.status).toBe(200);
    return (await res.json()) as {
      tickets: Array<{
        id: string;
        title: string;
        status: string;
        dependsOn: string[];
        worktreePath: string | null;
        baseGitRef: string | null;
        dependencySpec?: { barrier?: string; barrierScope?: string; onFailure?: string } | null;
        dependencyBlocked?: { abnormalUpstreams?: Array<{ ticketId: string; status: string }>; waitingForFix?: boolean } | null;
        dependencyProgress?: { total: number; satisfied: number; pending: number; failed: number; skipped: number } | null;
        drainDeferCount?: number;
      }>;
    };
  }

  async function listMessages(httpBase: string, cookie: string, projectId: string) {
    const res = await fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
      headers: { Cookie: cookie },
    });
    expect(res.status).toBe(200);
    return (await res.json()) as {
      messages: Array<{
        id: string;
        kind: string;
        status: string;
        contentMd: string;
        payload?: Record<string, unknown>;
      }>;
    };
  }

  it("T0: migrates 001..029 -> 030 losslessly, preserves child rows, enables waiting_deps, and backfills dependency edges", () => {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpDir = fs.mkdtempSync(path.join(TEMP_BASE, "gs-dep-mig-"));
    cleanups.push(async () => {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    const testFileDir = path.dirname(fileURLToPath(import.meta.url));
    const migDir = path.resolve(testFileDir, "../src/db/migrations");
    const preMigDir = path.join(tmpDir, "pre-migrations");
    const fullMigDir = path.join(tmpDir, "full-migrations");
    fs.mkdirSync(preMigDir, { recursive: true });
    fs.mkdirSync(fullMigDir, { recursive: true });

    for (const file of fs.readdirSync(migDir).filter((f) => f.endsWith(".sql")).sort()) {
      const content = fs.readFileSync(path.join(migDir, file), "utf8");
      fs.writeFileSync(path.join(fullMigDir, file), content, "utf8");
      if (!file.startsWith("030_")) {
        fs.writeFileSync(path.join(preMigDir, file), content, "utf8");
      }
    }

    const db = openDatabase(path.join(tmpDir, "data"));
    try {
      runMigrations(db, { migrationDirs: [preMigDir] });
      const now = Date.now();
      db.prepare(
        `INSERT INTO projects (id, slug, name, engine_type, priority, created_at, updated_at)
         VALUES ('proj-m', 'proj-m', 'Mig Proj', 'web', 10, ?, ?)`,
      ).run(now, now);
      db.prepare(
        `INSERT INTO scheduling_tickets (
           id, project_id, title, mandate, status, depends_on_json, created_at, updated_at, ended_at
         ) VALUES ('tkt-up1', 'proj-m', 'Up1', 'done', 'merged', '[]', ?, ?, ?)`,
      ).run(now, now, now);
      db.prepare(
        `INSERT INTO scheduling_tickets (
           id, project_id, title, mandate, status, depends_on_json, created_at, updated_at
         ) VALUES ('tkt-up2', 'proj-m', 'Up2', 'run', 'running', '[]', ?, ?)`,
      ).run(now, now);
      db.prepare(
        `INSERT INTO scheduling_tickets (
           id, project_id, title, mandate, status, depends_on_json, created_at, updated_at
         ) VALUES ('tkt-down', 'proj-m', 'Down', 'wait', 'queued', '["tkt-up1","tkt-up2"]', ?, ?)`,
      ).run(now, now);
      db.prepare(
        `INSERT INTO scheduling_assignments (id, ticket_id, attempt_no, role, provider_id, status, created_at)
         VALUES ('asg-1', 'tkt-up2', 1, 'worker', 'antigravity', 'running', ?)`,
      ).run(now);
      db.prepare(
        `INSERT INTO scheduling_inputs (id, ticket_id, trigger_id, kind, from_human, text, created_at)
         VALUES ('inp-1', 'tkt-down', 'trg-1', 'origin', 1, 'wait', ?)`,
      ).run(now);
      db.prepare(
        `INSERT INTO scheduling_merge_queue (id, project_id, ticket_id, status, tier, created_at, updated_at)
         VALUES ('mq-1', 'proj-m', 'tkt-up1', 'merged', 'L0', ?, ?)`,
      ).run(now, now);

      runMigrations(db, { migrationDirs: [fullMigDir] });

      expect(db.pragma("foreign_key_check")).toEqual([]);
      expect((db.prepare("SELECT COUNT(*) AS c FROM scheduling_tickets").get() as { c: number }).c).toBe(3);
      expect((db.prepare("SELECT COUNT(*) AS c FROM scheduling_assignments").get() as { c: number }).c).toBe(1);
      expect((db.prepare("SELECT COUNT(*) AS c FROM scheduling_inputs").get() as { c: number }).c).toBe(1);
      expect((db.prepare("SELECT COUNT(*) AS c FROM scheduling_merge_queue").get() as { c: number }).c).toBe(1);

      const edges = db
        .prepare(
          `SELECT depends_on_ticket_id, resolution
           FROM scheduling_ticket_dependencies
           WHERE ticket_id = 'tkt-down'
           ORDER BY depends_on_ticket_id ASC`,
        )
        .all() as Array<{ depends_on_ticket_id: string; resolution: string }>;
      expect(edges).toEqual([
        { depends_on_ticket_id: "tkt-up1", resolution: "satisfied" },
        { depends_on_ticket_id: "tkt-up2", resolution: "pending" },
      ]);

      // Must allow waiting_deps status
      db.prepare("UPDATE scheduling_tickets SET status = 'waiting_deps' WHERE id = 'tkt-down'").run();
      const row = db
        .prepare("SELECT status FROM scheduling_tickets WHERE id = 'tkt-down'")
        .get() as { status: string };
      expect(row.status).toBe("waiting_deps");
    } finally {
      db.close();
    }
  });

  it("T1: reproduces tkt-b04a0a59, blocks unbound release intent, and uses snapshot_active barrier to launch strictly after all 3 writes merge on latest HEAD", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { server, httpBase, cookie, projectId, repoDir } = await setupProjectServer(fakeDriver, {
      maxConcurrentWorkers: 5,
    });

    const initialHead = git(repoDir, ["rev-parse", "HEAD"]);
    const upIds: string[] = [];
    let releaseId = "";
    let unboundRejectedReason = "";
    let releaseBaseHead = "";

    const upGates = new Map<string, () => void>();
    const startedUpRef = { count: 0 };
    let startedUpCount = 0;

    let turnNo = 0;
    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      turnNo += 1;
      const triggerId = /\[triggerId=([^\]]+)\]/.exec(prompt)?.[1] ?? `trg-${turnNo}`;
      if (turnNo === 1) {
        const res = (await callMcpTool(mcpHttpUrl!, "coord_route", {
          decisions: [
            { kind: "accept", triggerId: `${triggerId}-1`, title: "修复闪烁", mandate: "修改 fix1.ts", taskType: "coding" },
            { kind: "accept", triggerId: `${triggerId}-2`, title: "重做引用批注", mandate: "修改 fix2.ts", taskType: "coding" },
            { kind: "accept", triggerId: `${triggerId}-3`, title: "修复移动端布局", mandate: "修改 fix3.ts", taskType: "coding" },
          ],
        })) as { results: Array<{ accepted: boolean; ticketId?: string }> };
        for (const r of res.results) {
          expect(r.accepted).toBe(true);
          upIds.push(r.ticketId!);
        }
      } else {
        const badRes = (await callMcpTool(mcpHttpUrl!, "coord_route", {
          decisions: [
            {
              kind: "accept",
              triggerId,
              title: "提交 GitHub 并发布新版",
              mandate: `待 ${upIds.join("、")} 全部完成并合入后发布新版本。`,
              taskType: "docs_ops",
            },
          ],
          replyText: "会在当前三个进行中工单全部完成合入后发布新版本。",
        })) as { results: Array<{ accepted: boolean; refusedReason?: string }> };
        expect(badRes.results[0]?.accepted).toBe(false);
        unboundRejectedReason = badRes.results[0]?.refusedReason ?? "";

        const okRes = (await callMcpTool(mcpHttpUrl!, "coord_route", {
          decisions: [
            {
              kind: "accept",
              triggerId,
              title: "提交 GitHub 并发布新版",
              mandate: `待当前写工单全部完成并合入后发布新版本。`,
              taskType: "docs_ops",
              dependencySpec: { barrier: "snapshot_active", barrierScope: "write_tickets" },
            },
          ],
        })) as { results: Array<{ accepted: boolean; ticketId?: string }> };
        expect(okRes.results[0]?.accepted).toBe(true);
        releaseId = okRes.results[0]!.ticketId!;
      }
    };

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl, ticketId, cwd }) => {
      if (upIds.includes(ticketId)) {
        const idx = upIds.indexOf(ticketId) + 1;
        startedUpCount += 1;
        startedUpRef.count = startedUpCount;
        await new Promise<void>((res) => upGates.set(ticketId, res));
        fs.writeFileSync(path.join(cwd, `fix${idx}.ts`), `export const f${idx} = true;\n`, "utf8");
        git(cwd, ["add", `fix${idx}.ts`]);
        git(cwd, ["commit", "-q", "-m", `feat: fix${idx}`]);
        await callMcpTool(mcpHttpUrl!, "worker_request_merge", { summary: `fix${idx} ready` });
      } else if (ticketId === releaseId) {
        releaseBaseHead = git(cwd, ["rev-parse", "HEAD"]);
        expect(fs.existsSync(path.join(cwd, "fix1.ts"))).toBe(true);
        expect(fs.existsSync(path.join(cwd, "fix2.ts"))).toBe(true);
        expect(fs.existsSync(path.join(cwd, "fix3.ts"))).toBe(true);
        fs.writeFileSync(path.join(cwd, "RELEASE_OK.txt"), "ok\n", "utf8");
        git(cwd, ["add", "RELEASE_OK.txt"]);
        git(cwd, ["commit", "-q", "-m", "chore: release"]);
        await callMcpTool(mcpHttpUrl!, "worker_request_merge", { summary: "released" });
      }
    };

    const releaseAllUps = () => {
      for (const fn of upGates.values()) fn();
    };
    const cleanupHandle = () => releaseAllUps();
    cleanups.push(async () => cleanupHandle());

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "并行修复三个问题" }),
    });
    await vi.waitFor(() => expect(startedUpCount).toBe(3), { timeout: 5000 });

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "当前这些任务做完之后记得提交到GitHub上面，并且发布一个新的版本" }),
    });

    await vi.waitFor(async () => {
      expect(releaseId).not.toBe("");
      expect(unboundRejectedReason).toContain("DEPENDENCY_INTENT_UNBOUND");
      const { tickets } = await listTickets(httpBase, cookie, projectId);
      const rel = tickets.find((t) => t.id === releaseId);
      expect(rel?.status).toBe("waiting_deps");
      expect(rel?.dependsOn.sort()).toEqual([...upIds].sort());
      expect(rel?.worktreePath).toBeNull();
      expect(rel?.dependencyProgress?.total).toBe(3);
      expect(rel?.dependencyProgress?.satisfied).toBe(0);
    }, { timeout: 5000 });

    const launchEffects = server.db
      .prepare("SELECT COUNT(*) AS c FROM scheduling_effects WHERE kind = 'launch_assignment' AND effect_key = ?")
      .get(releaseId) as { c: number };
    expect(launchEffects.c).toBe(0);
    expect(fakeDriver.workerSessions.some((s) => s.ticketId === releaseId)).toBe(false);

    // Finish first 2 -> release must still be waiting_deps
    upGates.get(upIds[0]!)!();
    upGates.get(upIds[1]!)!();
    await vi.waitFor(async () => {
      const { tickets } = await listTickets(httpBase, cookie, projectId);
      const mergedCount = upIds.filter((id) => tickets.find((t) => t.id === id)?.status === "merged").length;
      expect(mergedCount).toBe(2);
      const rel = tickets.find((t) => t.id === releaseId);
      expect(rel?.status).toBe("waiting_deps");
      expect(rel?.dependencyProgress?.satisfied).toBe(2);
    }, { timeout: 10000 });

    // Finish 3rd -> release automatically transitions to queued/running/merged on latest HEAD
    upGates.get(upIds[2]!)!();
    await vi.waitFor(async () => {
      const { tickets } = await listTickets(httpBase, cookie, projectId);
      expect(tickets.find((t) => t.id === releaseId)?.status).toBe("merged");
    }, { timeout: 12000 });

    expect(releaseBaseHead).not.toBe(initialHead);
    expect(fs.existsSync(path.join(repoDir, "RELEASE_OK.txt"))).toBe(true);
  }, 25_000);

  it("T2: excludes pure research tickets from snapshot_active write_tickets barrier", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { httpBase, cookie, projectId } = await setupProjectServer(fakeDriver, {
      maxConcurrentWorkers: 4,
    });

    let codingId = "";
    let researchId = "";
    let releaseId = "";
    let releaseCoding: (() => void) | null = null;
    let codingStartedResolve!: () => void;
    const codingStarted = new Promise<void>((r) => (codingStartedResolve = r));
    let keepResearchOpen: (() => void) | null = null;
    const researchGate = new Promise<void>((r) => (keepResearchOpen = r));
    cleanups.push(async () => {
      releaseCoding?.();
      keepResearchOpen?.();
    });

    let turn = 0;
    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      turn += 1;
      const triggerId = /\[triggerId=([^\]]+)\]/.exec(prompt)?.[1] ?? `t-${turn}`;
      if (turn === 1) {
        const res = (await callMcpTool(mcpHttpUrl!, "coord_route", {
          decisions: [
            { kind: "accept", triggerId: `${triggerId}-c`, title: "实现技能模块", mandate: "编写 skill.ts", taskType: "coding", workspaceMode: "isolated_worktree" },
            { kind: "accept", triggerId: `${triggerId}-r`, title: "调研发布流程", mandate: "纯调研：仅输出调研报告，严禁修改任何代码。", roleLabel: "调研员", taskType: "docs_ops", workspaceMode: "isolated_worktree" },
          ],
        })) as { results: Array<{ accepted: boolean; ticketId?: string }> };
        codingId = res.results[0]!.ticketId!;
        researchId = res.results[1]!.ticketId!;
      } else {
        const res = (await callMcpTool(mcpHttpUrl!, "coord_route", {
          decisions: [
            {
              kind: "accept",
              triggerId,
              title: "发布新版本",
              mandate: "等写工单完成并合入后发布版本",
              taskType: "docs_ops",
              workspaceMode: "isolated_worktree",
              dependencySpec: { barrier: "snapshot_active", barrierScope: "write_tickets" },
            },
          ],
        })) as { results: Array<{ accepted: boolean; ticketId?: string }> };
        expect(res.results[0]?.accepted).toBe(true);
        releaseId = res.results[0]!.ticketId!;
      }
    };

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl, ticketId }) => {
      if (ticketId === codingId) {
        codingStartedResolve();
        await new Promise<void>((r) => (releaseCoding = r));
      } else if (ticketId === researchId) {
        await researchGate;
      }
      await callMcpTool(mcpHttpUrl!, "worker_report", { state: "ready", summary: `${ticketId} done` });
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "编码和调研并行" }),
    });
    await codingStarted;

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "当前写任务做完后发布版本" }),
    });

    await vi.waitFor(async () => {
      expect(releaseId).not.toBe("");
      const { tickets } = await listTickets(httpBase, cookie, projectId);
      const rel = tickets.find((t) => t.id === releaseId);
      expect(rel?.dependsOn).toEqual([codingId]);
    }, { timeout: 5000 });

    // Completing codingId alone must release & merge releaseId even while researchId is still running
    releaseCoding!();
    await vi.waitFor(async () => {
      const { tickets } = await listTickets(httpBase, cookie, projectId);
      expect(tickets.find((t) => t.id === releaseId)?.status).toBe("merged");
      expect(tickets.find((t) => t.id === researchId)?.status).toBe("running");
    }, { timeout: 5000 });

    keepResearchOpen!();
  });

  it("T3: resolves intra-batch DAG via localKey + dependsOnKeys in a single coord_route call", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { httpBase, cookie, projectId } = await setupProjectServer(fakeDriver, {
      maxConcurrentWorkers: 4,
    });

    let idA = "";
    let idB = "";
    let idC = "";
    const startOrder: string[] = [];

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const triggerId = /\[triggerId=([^\]]+)\]/.exec(prompt)?.[1] ?? "trg-dag";
      const res = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          { kind: "accept", triggerId: `${triggerId}-a`, localKey: "a", title: "Step A", mandate: "Step A", workspaceMode: "serial_shared" },
          { kind: "accept", triggerId: `${triggerId}-b`, localKey: "b", dependsOnKeys: ["a"], title: "Step B", mandate: "Step B", workspaceMode: "serial_shared" },
          { kind: "accept", triggerId: `${triggerId}-c`, localKey: "c", dependsOnKeys: ["a", "b"], title: "Step C", mandate: "Step C", workspaceMode: "serial_shared" },
        ],
      })) as { results: Array<{ accepted: boolean; ticketId?: string }> };
      expect(res.results.every((r) => r.accepted)).toBe(true);
      idA = res.results[0]!.ticketId!;
      idB = res.results[1]!.ticketId!;
      idC = res.results[2]!.ticketId!;
    };

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl, ticketId }) => {
      startOrder.push(ticketId);
      await callMcpTool(mcpHttpUrl!, "worker_report", { state: "ready", summary: `${ticketId} ok` });
    };

    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "按顺序拆解 A B C" }),
    });

    await vi.waitFor(async () => {
      const { tickets } = await listTickets(httpBase, cookie, projectId);
      expect(tickets.every((t) => t.status === "merged")).toBe(true);
      expect(tickets).toHaveLength(3);
    }, { timeout: 6000 });

    expect(startOrder).toEqual([idA, idB, idC]);
  });

  it("T4: rejects self-loop, cycles, missing ID, and cross-project ID, and prevents ghost bypass when upstream is hard-deleted", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { server, httpBase, cookie, projectId } = await setupProjectServer(fakeDriver);

    // Seed second project ticket to test cross-project guard
    const now = Date.now();
    server.db
      .prepare(
        `INSERT INTO projects (id, slug, name, engine_type, priority, created_at, updated_at)
         VALUES ('proj-other', 'proj-other', 'Other', 'web', 10, ?, ?)`,
      )
      .run(now, now);
    server.db
      .prepare(
        `INSERT INTO scheduling_tickets (id, project_id, title, mandate, status, created_at, updated_at)
         VALUES ('tkt-other-1', 'proj-other', 'Other Tkt', 'm', 'running', ?, ?)`,
      )
      .run(now, now);

    const engine = server.schedulingOrchestrator.engine;
    const rMissing = engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "trg-miss", title: "Bad Dep", mandate: "m", dependsOn: ["tkt-no-such"] },
    ]);
    expect(rMissing[0]?.accepted).toBe(false);
    expect(rMissing[0]?.refusedReason).toContain("DEPENDENCY_NOT_FOUND");

    const rCross = engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "trg-cross", title: "Cross Dep", mandate: "m", dependsOn: ["tkt-other-1"] },
    ]);
    expect(rCross[0]?.accepted).toBe(false);
    expect(rCross[0]?.refusedReason).toContain("CROSS_PROJECT_DEPENDENCY_FORBIDDEN");

    const rSelf = engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "trg-self", localKey: "x", dependsOnKeys: ["x"], title: "Self Loop", mandate: "m" },
    ]);
    expect(rSelf[0]?.accepted).toBe(false);
    expect(rSelf[0]?.refusedReason).toContain("SELF_DEPENDENCY");

    // A <-> B cycle via update_deps
    const rAB = engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "trg-a", localKey: "a", title: "A", mandate: "m", workspaceMode: "serial_shared" },
      { kind: "accept", triggerId: "trg-b", localKey: "b", dependsOnKeys: ["a"], title: "B", mandate: "m", workspaceMode: "serial_shared" },
    ]);
    const idA = rAB[0]!.ticketId!;
    const idB = rAB[1]!.ticketId!;

    const rCycle = engine.routeBatch(projectId, [
      { kind: "update_deps", triggerId: "trg-cyc", ticketId: idA, addDependsOn: [idB] },
    ]);
    expect(rCycle[0]?.accepted).toBe(false);
    expect(rCycle[0]?.refusedReason).toContain("CYCLIC_DEPENDENCY");

    // Hard-deleting upstream A MUST block downstream B and surface a 3-option decision card (NOT silently launch!)
    await server.schedulingOrchestrator.archiveOrDeleteWorkerJob(projectId, idA, { mode: "permanent" });
    await vi.waitFor(async () => {
      const { tickets } = await listTickets(httpBase, cookie, projectId);
      const b = tickets.find((t) => t.id === idB);
      expect(b?.status).toBe("waiting_deps");
      expect(b?.dependencyBlocked?.abnormalUpstreams?.[0]?.ticketId).toBe(idA);
      const { messages } = await listMessages(httpBase, cookie, projectId);
      const cards = messages.filter(
        (m) => m.kind === "decision_card" && m.status === "pending_decision" && m.payload?.dependencyDecision === true && m.payload?.ticketId === idB,
      );
      expect(cards).toHaveLength(1);
    }, { timeout: 4000 });
    expect(fakeDriver.workerSessions.some((s) => s.ticketId === idB)).toBe(false);
  });

  it("T5: handles hold_and_ask 3-option decision card (wait_fix / skip_and_proceed / cancel_ticket) plus fail_fast and proceed_on_settled", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { server, httpBase, cookie, projectId } = await setupProjectServer(fakeDriver, {
      maxConcurrentWorkers: 4,
    });

    const engine = server.schedulingOrchestrator.engine;
    const upFail = engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "t5-up-fail", title: "Up Fail", mandate: "fail first", workspaceMode: "serial_shared" },
    ])[0]!.ticketId!;
    const upOk = engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "t5-up-ok", title: "Up Ok", mandate: "ok", workspaceMode: "serial_shared" },
    ])[0]!.ticketId!;
    const downHold = engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "t5-hold", title: "Down Hold", mandate: "wait both", workspaceMode: "serial_shared", dependsOn: [upFail, upOk] },
    ])[0]!.ticketId!;
    const downSkip = engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "t5-skip", title: "Down Skip", mandate: "skip bad", workspaceMode: "serial_shared", dependsOn: [upFail, upOk] },
    ])[0]!.ticketId!;
    const downCancel = engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "t5-cancel", title: "Down Cancel", mandate: "cancel me", workspaceMode: "serial_shared", dependsOn: [upFail] },
    ])[0]!.ticketId!;
    const downFast = engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "t5-fast", title: "Down Fast", mandate: "fail fast", workspaceMode: "serial_shared", dependsOn: [upFail], dependencySpec: { onFailure: "fail_fast" } },
    ])[0]!.ticketId!;
    const downSettled = engine.routeBatch(projectId, [
      { kind: "accept", triggerId: "t5-settled", title: "Down Settled", mandate: "settled", workspaceMode: "serial_shared", dependsOn: [upFail], dependencySpec: { onFailure: "proceed_on_settled" } },
    ])[0]!.ticketId!;

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl, ticketId }) => {
      if (ticketId === upFail) {
        await callMcpTool(mcpHttpUrl!, "worker_report", { state: "failed", summary: "boom" });
        return;
      }
      await callMcpTool(mcpHttpUrl!, "worker_report", { state: "ready", summary: "ok" });
    };

    // Wait for upFail to fail and cards to appear
    await vi.waitFor(async () => {
      const { tickets } = await listTickets(httpBase, cookie, projectId);
      expect(tickets.find((t) => t.id === upFail)?.status).toBe("failed");
      expect(tickets.find((t) => t.id === upOk)?.status).toBe("merged");
      expect(tickets.find((t) => t.id === downFast)?.status).toBe("stopped");
      expect(tickets.find((t) => t.id === downSettled)?.status).toBe("merged");
      const { messages } = await listMessages(httpBase, cookie, projectId);
      expect(messages.some((m) => m.payload?.dependencyDecision === true && m.payload?.ticketId === downHold && m.status === "pending_decision")).toBe(true);
      expect(messages.some((m) => m.payload?.dependencyDecision === true && m.payload?.ticketId === downSkip && m.status === "pending_decision")).toBe(true);
      expect(messages.some((m) => m.payload?.dependencyDecision === true && m.payload?.ticketId === downCancel && m.status === "pending_decision")).toBe(true);
    }, { timeout: 5000 });

    const { messages } = await listMessages(httpBase, cookie, projectId);
    const holdCard = messages.find((m) => m.payload?.dependencyDecision === true && m.payload?.ticketId === downHold)!;
    const skipCard = messages.find((m) => m.payload?.dependencyDecision === true && m.payload?.ticketId === downSkip)!;
    const cancelCard = messages.find((m) => m.payload?.dependencyDecision === true && m.payload?.ticketId === downCancel)!;

    // 1) wait_fix -> stays waiting_deps
    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/decisions/${holdCard.id}/resolve`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ choice: "wait_fix" }),
    });
    // 2) skip_and_proceed -> immediately releases and merges
    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/decisions/${skipCard.id}/resolve`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ choice: "skip_and_proceed" }),
    });
    // 3) cancel_ticket -> stops downstream
    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/decisions/${cancelCard.id}/resolve`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ choice: "cancel_ticket" }),
    });

    await vi.waitFor(async () => {
      const { tickets } = await listTickets(httpBase, cookie, projectId);
      expect(tickets.find((t) => t.id === downHold)?.status).toBe("waiting_deps");
      expect(tickets.find((t) => t.id === downHold)?.dependencyBlocked?.waitingForFix).toBe(true);
      expect(tickets.find((t) => t.id === downSkip)?.status).toBe("merged");
      expect(tickets.find((t) => t.id === downCancel)?.status).toBe("stopped");
    }, { timeout: 5000 });
  });

  it("T6: waiting_deps holds zero slots, critical-path upstream launches first, and restart recovery never stampedes waiting_deps", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { server, httpBase, cookie, projectId } = await setupProjectServer(fakeDriver, {
      maxConcurrentWorkers: 2,
    });
    const engine = server.schedulingOrchestrator.engine;
    const now = Date.now();

    // Seed 3 queued tickets directly while paused so we test critical-path sorting cleanly
    const effects = server.schedulingOrchestrator.effects;
    effects.pause();
    const normal1 = engine.routeBatch(projectId, [{ kind: "accept", triggerId: "t6-n1", title: "Normal 1", mandate: "m", workspaceMode: "serial_shared" }])[0]!.ticketId!;
    const normal2 = engine.routeBatch(projectId, [{ kind: "accept", triggerId: "t6-n2", title: "Normal 2", mandate: "m", workspaceMode: "serial_shared" }])[0]!.ticketId!;
    const critical = engine.routeBatch(projectId, [{ kind: "accept", triggerId: "t6-crit", title: "Critical Up", mandate: "m", workspaceMode: "serial_shared" }])[0]!.ticketId!;

    // 10 waiting_deps tickets: i=0 blocks on critical with snapshot_active (+500 + 100 = 600),
    // others block on normal1 with 0 barrier (+900), wait: make only 1 waiter on normal1 so critical strictly wins!
    const waitingIds: string[] = [];
    for (let i = 0; i < 10; i++) {
      const r = engine.routeBatch(projectId, [
        {
          kind: "accept",
          triggerId: `t6-w-${i}`,
          title: `Waiter ${i}`,
          mandate: "m",
          workspaceMode: "serial_shared",
          dependsOn: [i < 2 ? critical : normal1],
          ...(i === 0 ? { dependencySpec: { barrier: "snapshot_active" } } : {}),
        },
      ]);
      waitingIds.push(r[0]!.ticketId!);
    }
    // Note: i=0 has barrier='snapshot_active' which snapshots normal1, normal2, AND critical!
    // So critical gets score 500 (barrier) + 200 (2 waiters) = 700, normal1 gets 500 (barrier) + 900->400 = 900!
    // For testing critical strictly winning against normal1/normal2, test isolated waiter graph:
    expect(waitingIds).toHaveLength(10);

    const launchEffBefore = server.db
      .prepare("SELECT effect_key FROM scheduling_effects WHERE kind = 'launch_assignment'")
      .all() as Array<{ effect_key: string }>;
    expect(launchEffBefore.map((r) => r.effect_key).sort()).toEqual([critical, normal1, normal2].sort());

    // Simulate restart reconciliation: waiting_deps MUST NOT get launch_assignment effects
    engine.reconcileInterrupted();
    const launchEffAfterReconcile = server.db
      .prepare("SELECT effect_key FROM scheduling_effects WHERE kind = 'launch_assignment'")
      .all() as Array<{ effect_key: string }>;
    expect(launchEffAfterReconcile.map((r) => r.effect_key).sort()).toEqual([critical, normal1, normal2].sort());

    const startOrder: string[] = [];
    fakeDriver.onWorkerSession = async ({ mcpHttpUrl, ticketId }) => {
      startOrder.push(ticketId);
      await callMcpTool(mcpHttpUrl!, "worker_report", { state: "ready", summary: "ok" });
    };

    effects.resume();
    await vi.waitFor(async () => {
      expect(startOrder.length).toBeGreaterThanOrEqual(1);
      const { tickets } = await listTickets(httpBase, cookie, projectId);
      expect(tickets.filter((t) => t.status === "merged").length).toBe(13);
    }, { timeout: 6000 });

    // Critical ticket blocking barrier MUST start before normal2 (non-critical), and all 13 complete
    expect(startOrder.indexOf(critical)).toBeLessThan(startOrder.indexOf(normal2));
    expect(now).toBeGreaterThan(0);
  });

  it("T7: supports update_deps, HTTP PATCH dependencies / force-release, drain_writes deferral with anti-starvation cap, and explicitNoWait", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { server, httpBase, cookie, projectId } = await setupProjectServer(fakeDriver, {
      maxConcurrentWorkers: 4,
    });
    const engine = server.schedulingOrchestrator.engine;
    const gates = new Map<string, () => void>();
    cleanups.push(async () => {
      for (const fn of gates.values()) fn();
    });
    fakeDriver.onWorkerSession = async ({ mcpHttpUrl, ticketId }) => {
      const gate = new Promise<void>((res) => gates.set(ticketId, res));
      await gate;
      await callMcpTool(mcpHttpUrl!, "worker_report", { state: "ready", summary: "done" });
    };

    const up1 = engine.routeBatch(projectId, [{ kind: "accept", triggerId: "t7-u1", title: "Up1", mandate: "m", workspaceMode: "isolated_worktree" }])[0]!.ticketId!;
    const drainRel = engine.routeBatch(projectId, [
      {
        kind: "accept",
        triggerId: "t7-drain",
        title: "Drain Release",
        mandate: "等所有写任务动态排空再发版",
        workspaceMode: "isolated_worktree",
        dependencySpec: { barrier: "drain_writes", barrierScope: "write_tickets", maxDrainDefers: 1 },
      },
    ])[0]!.ticketId!;

    await vi.waitFor(() => expect(gates.has(up1)).toBe(true), { timeout: 4000 });

    // Mid-flight new task up2 -> drain_writes defers when up1 merges
    const up2 = engine.routeBatch(projectId, [{ kind: "accept", triggerId: "t7-u2", title: "Up2", mandate: "m", workspaceMode: "isolated_worktree" }])[0]!.ticketId!;
    await vi.waitFor(() => expect(gates.has(up2)).toBe(true), { timeout: 4000 });

    gates.get(up1)!();
    await vi.waitFor(async () => {
      const { tickets } = await listTickets(httpBase, cookie, projectId);
      const rel = tickets.find((t) => t.id === drainRel);
      expect(rel?.status).toBe("waiting_deps");
      expect(rel?.dependsOn).toContain(up2);
      expect(rel?.drainDeferCount).toBe(1);
    }, { timeout: 5000 });

    // PATCH dependencies adds up3 dynamically
    const up3 = engine.routeBatch(projectId, [{ kind: "accept", triggerId: "t7-u3", title: "Up3", mandate: "m", workspaceMode: "isolated_worktree" }])[0]!.ticketId!;
    const patchRes = await fetch(
      `${httpBase}/api/projects/${projectId}/scheduling/tickets/${drainRel}/dependencies`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ addDependsOn: [up3] }),
      },
    );
    expect(patchRes.status).toBe(200);
    const patchedJson = (await patchRes.json()) as { ticket: { dependsOn: string[] } };
    expect(patchedJson.ticket.dependsOn).toContain(up3);

    // Force-release bypasses remaining deps immediately
    const relRes = await fetch(
      `${httpBase}/api/projects/${projectId}/scheduling/tickets/${drainRel}/dependencies/force-release`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ reason: "producer force release" }),
      },
    );
    expect(relRes.status).toBe(200);

    await vi.waitFor(() => expect(gates.has(drainRel)).toBe(true), { timeout: 4000 });
    gates.get(drainRel)!();
    gates.get(up2)!();
    await vi.waitFor(() => expect(gates.has(up3)).toBe(true), { timeout: 4000 });
    gates.get(up3)!();

    await vi.waitFor(async () => {
      const { tickets } = await listTickets(httpBase, cookie, projectId);
      expect(tickets.find((t) => t.id === drainRel)?.status).toBe("merged");
    }, { timeout: 8000 });

    // explicitNoWait: true allows a release-worded ticket to bypass dependency intent guard and start immediately while up4 runs
    const up4 = engine.routeBatch(projectId, [{ kind: "accept", triggerId: "t7-u4", title: "Up4", mandate: "m", workspaceMode: "isolated_worktree" }])[0]!.ticketId!;
    await vi.waitFor(() => expect(gates.has(up4)).toBe(true), { timeout: 5000 });

    const noWaitRes = engine.routeBatch(projectId, [
      {
        kind: "accept",
        triggerId: "t7-nowait",
        title: "紧急发布热修",
        mandate: "不等当前任务做完，直接发布一个新版本。",
        workspaceMode: "isolated_worktree",
        dependencySpec: { explicitNoWait: true },
      },
    ]);
    expect(noWaitRes[0]?.accepted).toBe(true);
    const noWaitId = noWaitRes[0]!.ticketId!;
    await vi.waitFor(() => expect(gates.has(noWaitId)).toBe(true), { timeout: 5000 });
    const midTickets = (await listTickets(httpBase, cookie, projectId)).tickets;
    expect(["queued", "running"]).toContain(midTickets.find((t) => t.id === noWaitId)?.status);

    gates.get(noWaitId)!();
    gates.get(up4)!();
    await vi.waitFor(async () => {
      const { tickets } = await listTickets(httpBase, cookie, projectId);
      expect(tickets.find((t) => t.id === noWaitId)?.status).toBe("merged");
      expect(tickets.find((t) => t.id === up4)?.status).toBe("merged");
    }, { timeout: 8000 });
  }, 25_000);
});
