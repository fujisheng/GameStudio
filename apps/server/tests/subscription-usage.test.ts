import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SubscriptionUsageSummarySchema } from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { SubscriptionUsageService } from "../src/services/subscription-usage-service.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix = "gs-usage-test-"): string {
  const base = fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir();
  const dir = fs.mkdtempSync(path.join(base, prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

async function setupServer() {
  const dataDir = createTempDir("gs-usage-srv-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "test-password-123",
    STUDIO_TOKEN_SECRET: "usage-secret-0123456789abcdef",
  });
  const server = await buildServer(config, {
    runtimeDriver: new FakeAcpDriver(),
  });
  await server.app.ready();
  cleanups.push(async () => {
    await server.close();
  });

  const loginRes = await server.app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { username: "admin", password: "test-password-123" },
  });
  const rawSetCookie = loginRes.headers["set-cookie"];
  const firstCookie = Array.isArray(rawSetCookie)
    ? rawSetCookie[0] ?? ""
    : typeof rawSetCookie === "string"
      ? rawSetCookie
      : "";
  const cookie = firstCookie.split(";")[0] ?? "";
  return { server, cookie };
}

describe("Subscription usage & quota aggregation service and HTTP routes", () => {
  it("1. requires auth and returns honest unknown/unavailable quotas when no ceilings or remote APIs exist", async () => {
    const { server, cookie } = await setupServer();

    const unauth = await server.app.inject({
      method: "GET",
      url: "/api/runtime/usage",
    });
    expect(unauth.statusCode).toBe(401);

    const res = await server.app.inject({
      method: "GET",
      url: "/api/runtime/usage",
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { usage: unknown };
    const parsed = SubscriptionUsageSummarySchema.safeParse(body.usage);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;

    const usage = parsed.data;
    expect(usage.overall.level).toBe("unknown");
    expect(usage.overall.label).toBe("未知");
    expect(usage.overall.ratio).toBeNull();
    expect(usage.overall.percent).toBeNull();
    expect(usage.overall.enabledCount).toBeGreaterThanOrEqual(2);
    expect(usage.overall.measurableCount).toBe(0);
    expect(usage.overall.unavailableCount).toBe(usage.overall.enabledCount);

    const opencode = usage.items.find((i) => i.providerId === "opencode2");
    const agy = usage.items.find((i) => i.providerId === "antigravity");
    expect(opencode?.enabled).toBe(true);
    expect(opencode?.quota.availability).toBe("unavailable");
    expect(opencode?.quota.level).toBe("unknown");
    expect(opencode?.roles).toContain("coordinator");
    expect(agy?.enabled).toBe(true);
    expect(agy?.quota.availability).toBe("unavailable");
    expect(agy?.roles).toContain("worker");
  });

  it("2. aggregates real local SQLite runs/tokens/cost and computes studio daily budget + per-provider quota configs", async () => {
    const { server, cookie } = await setupServer();

    // Seed a project and local worker jobs in SQLite
    const now = Date.now();
    const projectRes = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie },
      payload: { slug: "quota-test-game", name: "QuotaTestGame", engineType: "web" },
    });
    expect(projectRes.statusCode).toBe(201);
    const projectId = (projectRes.json() as { project: { id: string } }).project.id;

    // Insert 9 runs for antigravity (cost $2.60) and 2 runs for opencode2 (cost $1.00) today
    const insertJob = server.db.prepare(`
      INSERT INTO orca_worker_jobs (
        id, project_id, orca_environment, task_title, role_label, agent_id, model_id,
        worktree_mode, spec_md, depends_on_job_ids_json, attempt_no, status,
        input_tokens, cached_tokens, output_tokens, cost_usd,
        started_at, created_at, updated_at, finished_at
      ) VALUES (?, ?, 'local', ?, '开发', ?, 'test-model', 'isolated_worktree', 'spec', '[]', 1, ?, ?, 0, ?, ?, ?, ?, ?, ?)
    `);

    for (let i = 0; i < 9; i += 1) {
      insertJob.run(
        `job-agy-${i}`,
        projectId,
        `AGY Task ${i}`,
        "antigravity",
        i === 8 ? "running" : "done",
        1000,
        500,
        i === 0 ? 2.6 : 0,
        now - 10_000,
        now - 10_000,
        now - 1_000,
        i === 8 ? null : now - 1_000,
      );
    }
    insertJob.run(
      "job-oc-1",
      projectId,
      "OpenCode Task 1",
      "opencode2",
      "done",
      2000,
      1000,
      1.0,
      now - 5_000,
      now - 5_000,
      now - 2_000,
      now - 2_000,
    );

    // Configure Studio daily budget = $5 -> $3.60 / $5.00 = 72% (elevated)
    const patchSettings = await server.app.inject({
      method: "PATCH",
      url: "/api/studio/settings",
      headers: { cookie },
      payload: { dailyBudgetUsd: 5 },
    });
    expect(patchSettings.statusCode).toBe(200);

    const res1 = await server.app.inject({
      method: "GET",
      url: "/api/runtime/usage",
      headers: { cookie },
    });
    expect(res1.statusCode).toBe(200);
    const usage1 = SubscriptionUsageSummarySchema.parse(
      (res1.json() as { usage: unknown }).usage,
    );
    expect(usage1.overall.level).toBe("elevated");
    expect(usage1.overall.label).toBe("偏高");
    expect(usage1.overall.percent).toBe(72);
    expect(usage1.overall.bottleneckId).toBe("studio-daily-budget");
    expect(usage1.overall.totalTodayRuns).toBe(10);
    expect(usage1.overall.totalActiveRuns).toBe(1);
    expect(usage1.overall.totalTodayTokens).toBe(16500);
    expect(usage1.overall.totalTodayCostUsd).toBeCloseTo(3.6, 4);

    // Provider without custom cap has local stats -> partial availability, still honest unknown ceiling
    const agyBefore = usage1.items.find((i) => i.providerId === "antigravity")!;
    expect(agyBefore.quota.availability).toBe("partial");
    expect(agyBefore.quota.level).toBe("unknown");
    expect(agyBefore.localUsage.todayRuns).toBe(9);
    expect(agyBefore.localUsage.activeRuns).toBe(1);

    // Reject invalid negative quota limit via Zod
    const badPut = await server.app.inject({
      method: "PUT",
      url: "/api/runtime/usage/providers/antigravity",
      headers: { cookie },
      payload: { quotaUnit: "requests", quotaLimit: -5, resetCycle: "daily" },
    });
    expect(badPut.statusCode).toBe(400);

    // Configure antigravity daily request cap = 10 -> 9/10 = 90% (critical / 接近上限)
    const okPut = await server.app.inject({
      method: "PUT",
      url: "/api/runtime/usage/providers/antigravity",
      headers: { cookie },
      payload: {
        planLabel: "Antigravity Pro",
        quotaUnit: "requests",
        quotaLimit: 10,
        resetCycle: "daily",
      },
    });
    expect(okPut.statusCode).toBe(200);
    const usage2 = SubscriptionUsageSummarySchema.parse(
      (okPut.json() as { usage: unknown }).usage,
    );
    const agyAfter = usage2.items.find((i) => i.providerId === "antigravity")!;
    expect(agyAfter.planLabel).toBe("Antigravity Pro");
    expect(agyAfter.quota.availability).toBe("available");
    expect(agyAfter.quota.used).toBe(9);
    expect(agyAfter.quota.limit).toBe(10);
    expect(agyAfter.quota.remaining).toBe(1);
    expect(agyAfter.quota.percent).toBe(90);
    expect(agyAfter.quota.level).toBe("critical");
    expect(agyAfter.quota.levelLabel).toBe("接近上限");
    expect(agyAfter.quota.resetAt).not.toBeNull();

    // Overall bottleneck shifts to antigravity (90% critical > 72% elevated)
    expect(usage2.overall.level).toBe("critical");
    expect(usage2.overall.percent).toBe(90);
    expect(usage2.overall.bottleneckId).toBe("antigravity");

    // Clearing config restores honest partial/unknown state
    const clearPut = await server.app.inject({
      method: "PUT",
      url: "/api/runtime/usage/providers/antigravity",
      headers: { cookie },
      payload: {
        planLabel: null,
        quotaUnit: null,
        quotaLimit: null,
        resetCycle: "unknown",
      },
    });
    expect(clearPut.statusCode).toBe(200);
    const usage3 = SubscriptionUsageSummarySchema.parse(
      (clearPut.json() as { usage: unknown }).usage,
    );
    expect(usage3.overall.level).toBe("elevated");
    expect(usage3.items.find((i) => i.providerId === "antigravity")?.quota.level).toBe("unknown");
  });

  it("3. merges external probe / JSON snapshot quota data and degrades gracefully on malformed snapshots or failing probes", async () => {
    const dir = createTempDir("gs-usage-probe-");
    const db = openDatabase(dir);
    cleanups.push(async () => {
      if (db.open) db.close();
    });
    runMigrations(db);

    const snapshotPath = path.join(dir, "quota-snapshot.json");
    fs.writeFileSync(
      snapshotPath,
      JSON.stringify({
        updatedAt: 1_765_000_000_000,
        providers: {
          opencode2: {
            planLabel: "OpenCode Go",
            unit: "usd",
            used: 4.5,
            limit: 20,
            resetCycle: "monthly",
            resetAt: 1_767_225_600_000,
            source: "provider_api",
          },
        },
      }),
      "utf8",
    );

    const service = new SubscriptionUsageService({
      db,
      listProviders: async () => [
        {
          id: "opencode2",
          displayName: "OpenCode ACP",
          available: true,
          resolvedPath: "/usr/local/bin/opencode",
          version: "1.2.3",
          supportsHttpMcp: true,
          supportsStdioMcp: true,
          models: [{ id: "opencode-go/glm-5.3-flash", name: "GLM 5.3 Flash" }],
        },
        {
          id: "antigravity",
          displayName: "Antigravity ACP",
          available: true,
          resolvedPath: "/usr/local/bin/agy",
          version: "2.0.0",
          supportsHttpMcp: false,
          supportsStdioMcp: true,
        },
      ],
      getSettings: () => ({
        dispatcherAgent: "opencode2",
        dispatcherModel: "opencode-go/glm-5.3-flash",
        workerAgent: "antigravity",
        workerModel: "",
        trustLevel: "key_decisions",
        maxAutoHealRounds: 2,
        fastPathEnabled: true,
        tierT1Model: "",
        tierT2Model: "",
        tierT3Model: "",
        dailyBudgetUsd: 0,
        workerStallTimeoutSec: 900,
        evolutionMode: "approval_required",
        maxConcurrentWorkers: 3,
        mergeAutoL0: true,
        mergeStrategy: "no_ff",
        updatedAt: 1_765_000_000_000,
      }),
      quotaSnapshotFilePath: snapshotPath,
      probes: [
        {
          id: "failing-probe",
          providerId: "antigravity",
          async probe() {
            throw new Error("remote quota endpoint unreachable");
          },
        },
      ],
      now: () => 1_765_000_000_000,
    });

    const summary = await service.getSummary();
    expect(SubscriptionUsageSummarySchema.safeParse(summary).success).toBe(true);

    const oc = summary.items.find((i) => i.providerId === "opencode2")!;
    expect(oc.planLabel).toBe("OpenCode Go");
    expect(oc.quota.source).toBe("provider_api");
    expect(oc.quota.availability).toBe("available");
    expect(oc.quota.used).toBe(4.5);
    expect(oc.quota.limit).toBe(20);
    expect(oc.quota.remaining).toBe(15.5);
    expect(oc.quota.percent).toBe(23);
    expect(oc.quota.level).toBe("plenty");
    expect(oc.quota.levelLabel).toBe("充裕");

    // Failing probe degrades gracefully without crashing
    const agy = summary.items.find((i) => i.providerId === "antigravity")!;
    expect(agy.quota.level).toBe("unknown");
    expect(agy.quota.availability).toBe("unavailable");
    expect(agy.quota.note).toContain("remote quota endpoint unreachable");

    expect(summary.overall.level).toBe("plenty");
    expect(summary.overall.percent).toBe(23);
    expect(summary.overall.measurableCount).toBe(1);
    expect(summary.overall.unavailableCount).toBe(1);

    // Corrupted JSON snapshot also degrades gracefully
    fs.writeFileSync(snapshotPath, "{ broken-json", "utf8");
    const degraded = await service.getSummary();
    expect(degraded.overall.level).toBe("unknown");
    expect(degraded.items.find((i) => i.providerId === "opencode2")?.quota.level).toBe("unknown");
  });
});
