import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SubscriptionUsageSummarySchema } from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { openDatabase, runMigrations } from "../src/db/database.js";
import {
  createAntigravityQuotaProbe,
  createCachedQuotaProbe,
  createOpenCodeGoQuotaProbe,
  parseAntigravityUsageJson,
  parseClaudeOAuthUsageResponse,
  parseCodexWhamUsageResponse,
  parseOpenCodeGoUsageResponse,
  sanitizeQuotaErrorMessage,
} from "../src/services/subscription-quota-probes.js";
import { SubscriptionUsageService } from "../src/services/subscription-usage-service.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix = "gs-quota-probe-test-"): string {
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

describe("Real subscription quota probes (Orca-aligned)", () => {
  it("1. parses real agy usage --json multi-group & multi-window payload and picks peak bottleneck", () => {
    const sampleStdout = JSON.stringify({
      conversation_id: "",
      status: "SUCCESS",
      command: {
        name: "usage",
        data: {
          groups: [
            {
              name: "Gemini Models",
              buckets: [
                {
                  id: "gemini-weekly",
                  name: "Weekly Limit Remaining",
                  window: "weekly",
                  remaining_fraction: 0.27948978543281555,
                  reset_time: "2026-12-12T21:52:45Z",
                },
                {
                  id: "gemini-5h",
                  name: "Five Hour Limit Remaining",
                  window: "5h",
                  remaining_fraction: 0.9862967729568481,
                  reset_time: "2026-12-10T21:38:59Z",
                },
                {
                  id: "disabled-bucket",
                  name: "Disabled",
                  window: "weekly",
                  remaining_fraction: 0.01,
                  disabled: true,
                },
              ],
            },
            {
              name: "Claude and GPT models",
              buckets: [
                {
                  id: "3p-weekly",
                  name: "Weekly Limit Remaining",
                  window: "weekly",
                  remaining_fraction: 0.8298345804214478,
                  reset_time: "2026-12-16T15:30:23Z",
                },
                {
                  id: "3p-5h",
                  name: "Five Hour Limit Remaining",
                  window: "5h",
                  remaining_fraction: 1,
                  reset_time: "1970-01-01T00:00:00Z",
                },
              ],
            },
          ],
        },
      },
    });

    const entry = parseAntigravityUsageJson(`some log line\n${sampleStdout}\n`);
    expect(entry).not.toBeNull();
    expect(entry?.source).toBe("cli_probe");
    expect(entry?.unit).toBe("percent");
    expect(entry?.used).toBe(72);
    expect(entry?.limit).toBe(100);
    expect(entry?.resetCycle).toBe("weekly");
    expect(entry?.resetAt).toBe(Date.parse("2026-12-12T21:52:45Z"));
    expect(entry?.windows).toHaveLength(4);

    // Disabled bucket excluded; epoch 0 reset_time normalized to null
    const thirdParty5h = entry?.windows?.find((w) => w.id === "3p-5h");
    expect(thirdParty5h?.usedPercent).toBe(0);
    expect(thirdParty5h?.remainingPercent).toBe(100);
    expect(thirdParty5h?.resetAt).toBeNull();
    expect(entry?.windows?.some((w) => w.id === "disabled-bucket")).toBe(false);

    // Invalid output returns null cleanly
    expect(parseAntigravityUsageJson("not json at all")).toBeNull();
  });

  it("2. Antigravity probe falls back to legacy -p /usage and redacts sensitive tokens/emails on errors", async () => {
    const calls: string[][] = [];
    const probe = createAntigravityQuotaProbe({
      resolveBinary: () => "/usr/local/bin/agy",
      execCli: async (_bin, args) => {
        calls.push(args);
        if (args[0] === "usage") {
          return {
            code: 2,
            stdout: "",
            stderr: "unknown command \"usage\" for agy",
          };
        }
        return {
          code: 0,
          stdout: JSON.stringify({
            status: "SUCCESS",
            command: {
              name: "usage",
              data: {
                groups: [
                  {
                    name: "Gemini Models",
                    buckets: [
                      {
                        id: "gemini-5h",
                        name: "Five Hour Limit Remaining",
                        window: "5h",
                        remaining_fraction: 0.4,
                        reset_time: "2026-12-11T05:00:00Z",
                      },
                    ],
                  },
                ],
              },
            },
          }),
          stderr: "",
        };
      },
      cacheTtlMs: 0,
    });

    const result = await probe.probe({ forceRefresh: true });
    expect(calls.length).toBe(2);
    expect(calls[0]).toEqual(["usage", "--json"]);
    expect(calls[1]?.slice(0, 2)).toEqual(["-p", "/usage"]);
    expect(result?.used).toBe(60);
    expect(result?.windows).toHaveLength(1);

    // Redaction check: never leaks email or bearer token
    const sanitized = sanitizeQuotaErrorMessage(
      "Auth failed for dev.user@example.com with Bearer sk-live-secret-token-0123456789abcdef0123456789",
    );
    expect(sanitized).not.toContain("dev.user@example.com");
    expect(sanitized).not.toContain("sk-live-secret-token");
    expect(sanitized).toContain("[email]");
    expect(sanitized).toContain("[redacted]");
  });

  it("3. parses OpenCode Go direct API and console meter responses", () => {
    const direct = parseOpenCodeGoUsageResponse(
      JSON.stringify({
        usage: {
          rolling: { status: "ok", percent: 0, resetsAt: "2026-12-10T18:27:50.000Z" },
          weekly: { status: "ok", percent: 11, resetsAt: "2026-12-14T00:00:00.000Z" },
          monthly: { status: "ok", percent: 16, resetsAt: "2026-12-20T12:12:03.000Z" },
        },
      }),
    );
    expect(direct).not.toBeNull();
    expect(direct?.planLabel).toBe("OpenCode Go");
    expect(direct?.source).toBe("provider_api");
    expect(direct?.unit).toBe("percent");
    expect(direct?.used).toBe(16);
    expect(direct?.limit).toBe(100);
    expect(direct?.resetCycle).toBe("monthly");
    expect(direct?.windows).toHaveLength(3);
    expect(direct?.windows?.map((w) => w.resetCycle)).toEqual([
      "rolling_5h",
      "weekly",
      "monthly",
    ]);

    const consoleMeters = parseOpenCodeGoUsageResponse(
      JSON.stringify({
        access: {
          meters: {
            fiveHour: { usedMicroCents: 250000, limitMicroCents: 1000000, resetsAt: "2026-12-11T04:00:00.000Z" },
            week: { usedMicroCents: 880000, limitMicroCents: 1000000, resetsAt: "2026-12-15T00:00:00.000Z" },
          },
        },
      }),
    );
    expect(consoleMeters?.used).toBe(88);
    expect(consoleMeters?.resetCycle).toBe("weekly");
    expect(consoleMeters?.windows).toHaveLength(2);
  });

  it("4. OpenCode Go probe reads v2 opencode.db credential table, v1 auth.json fallback, and never leaks secrets on errors", async () => {
    const dir = createTempDir("gs-oc-cred-");
    const dbPath = path.join(dir, "opencode.db");
    const secretKey = "sk-opencode-super-secret-value-999999999999999999";

    const ocDb = new Database(dbPath);
    ocDb.exec(`
      CREATE TABLE credential (
        id TEXT PRIMARY KEY,
        integration_id TEXT NOT NULL,
        value TEXT NOT NULL,
        active INTEGER DEFAULT 1,
        time_updated INTEGER DEFAULT 0
      );
    `);
    ocDb
      .prepare(
        "INSERT INTO credential (id, integration_id, value, active, time_updated) VALUES (?, ?, ?, 1, ?)",
      )
      .run("cred-1", "opencode-go", JSON.stringify({ type: "key", key: secretKey }), 1_765_000_000_000);
    ocDb.close();

    const receivedHeaders: Record<string, string> = {};
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      Object.assign(receivedHeaders, (init?.headers ?? {}) as Record<string, string>);
      return new Response(
        JSON.stringify({
          usage: {
            rolling: { status: "ok", percent: 5, resetsAt: "2026-12-11T05:00:00.000Z" },
            weekly: { status: "ok", percent: 42, resetsAt: "2026-12-14T00:00:00.000Z" },
            monthly: { status: "ok", percent: 28, resetsAt: "2026-12-20T00:00:00.000Z" },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const probe = createOpenCodeGoQuotaProbe({
      dbPaths: [dbPath],
      authJsonPaths: [],
      env: {},
      fetchFn: fetchMock as unknown as typeof fetch,
      cacheTtlMs: 0,
    });

    const entry = await probe.probe({ forceRefresh: true });
    expect(receivedHeaders.Authorization).toBe(`Bearer ${secretKey}`);
    expect(entry?.used).toBe(42);
    expect(entry?.resetCycle).toBe("weekly");
    expect(entry?.windows).toHaveLength(3);

    // 401 failure must NOT leak secretKey
    const failProbe = createOpenCodeGoQuotaProbe({
      dbPaths: [dbPath],
      authJsonPaths: [],
      env: {},
      fetchFn: (async () =>
        new Response(
          JSON.stringify({ error: { type: "AuthError", message: `bad token ${secretKey}` } }),
          { status: 401, headers: { "Content-Type": "application/json" } },
        )) as unknown as typeof fetch,
      cacheTtlMs: 0,
    });
    await expect(failProbe.probe({ forceRefresh: true })).rejects.toThrow();
    try {
      await failProbe.probe({ forceRefresh: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      expect(msg).not.toContain(secretKey);
    }

    // v1 auth.json fallback
    const authJsonPath = path.join(dir, "auth.json");
    fs.writeFileSync(
      authJsonPath,
      JSON.stringify({
        "opencode-go": { type: "api", key: "sk-v1-fallback-key-1234567890" },
      }),
      "utf8",
    );
    const v1Probe = createOpenCodeGoQuotaProbe({
      dbPaths: [path.join(dir, "missing.db")],
      authJsonPaths: [authJsonPath],
      env: {},
      fetchFn: fetchMock as unknown as typeof fetch,
      cacheTtlMs: 0,
    });
    const v1Entry = await v1Probe.probe({ forceRefresh: true });
    expect(v1Entry?.used).toBe(42);
  });

  it("5. parses Codex WHAM and Claude OAuth usage responses accurately", () => {
    const codex = parseCodexWhamUsageResponse({
      plan_type: "pro",
      rate_limit: {
        primary_window: {
          used_percent: 25,
          limit_window_seconds: 18000,
          reset_at: 1_765_100_000,
        },
        secondary_window: {
          used_percent: 64,
          limit_window_seconds: 604800,
          reset_at: 1_765_600_000,
        },
      },
    });
    expect(codex?.planLabel).toBe("Codex Pro");
    expect(codex?.used).toBe(64);
    expect(codex?.resetCycle).toBe("weekly");
    expect(codex?.resetAt).toBe(1_765_600_000_000);
    expect(codex?.windows).toHaveLength(2);

    const claude = parseClaudeOAuthUsageResponse({
      five_hour: { utilization: 18, resets_at: "2026-12-11T05:00:00.000Z" },
      seven_day: { utilization: 86, resets_at: "2026-12-16T00:00:00.000Z" },
    });
    expect(claude?.used).toBe(86);
    expect(claude?.resetCycle).toBe("weekly");
    expect(claude?.windows).toHaveLength(2);
  });

  it("6. caches probe results within TTL, deduplicates concurrent flights, and refreshes on forceRefresh", async () => {
    let now = 1_765_000_000_000;
    let calls = 0;
    const probe = createCachedQuotaProbe({
      id: "cached-test",
      providerId: "antigravity",
      cacheTtlMs: 60_000,
      now: () => now,
      fetcher: async () => {
        calls += 1;
        await new Promise((r) => setTimeout(r, 15));
        return {
          planLabel: "Antigravity 订阅",
          unit: "percent",
          used: calls * 10,
          limit: 100,
          resetCycle: "weekly",
          resetAt: null,
          source: "cli_probe",
        };
      },
    });

    const [a, b] = await Promise.all([
      probe.probe({ forceRefresh: false }),
      probe.probe({ forceRefresh: false }),
    ]);
    expect(calls).toBe(1);
    expect(a?.used).toBe(10);
    expect(b?.used).toBe(10);

    // Still within TTL -> no extra fetch
    now += 30_000;
    const c = await probe.probe({ forceRefresh: false });
    expect(calls).toBe(1);
    expect(c?.used).toBe(10);

    // Force refresh bypasses TTL
    const d = await probe.probe({ forceRefresh: true });
    expect(calls).toBe(2);
    expect(d?.used).toBe(20);
  });

  it("7. integrates probes with SubscriptionUsageService & HTTP /api/runtime/usage with windows passthrough and onlyWhenEnabled filtering", async () => {
    const dataDir = createTempDir("gs-quota-e2e-");
    const config = loadServerConfig({
      STUDIO_DATA_DIR: dataDir,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "test-password-123",
      STUDIO_TOKEN_SECRET: "usage-secret-0123456789abcdef",
    });

    let codexProbeCalled = false;
    const server = await buildServer(config, {
      runtimeDriver: new FakeAcpDriver(),
      subscriptionQuotaProbes: [
        {
          id: "test-agy",
          providerId: "antigravity",
          async probe() {
            return {
              planLabel: "Antigravity 订阅",
              unit: "percent",
              used: 72,
              limit: 100,
              resetCycle: "weekly",
              resetAt: 1_765_500_000_000,
              source: "cli_probe",
              windows: [
                {
                  id: "gemini-weekly",
                  label: "Gemini Models · 每周",
                  group: "Gemini Models",
                  resetCycle: "weekly",
                  usedPercent: 72,
                  remainingPercent: 28,
                  level: "elevated",
                  levelLabel: "偏高",
                  resetAt: 1_765_500_000_000,
                },
              ],
            };
          },
        },
        {
          id: "test-oc",
          providerId: "opencode2",
          async probe() {
            return {
              planLabel: "OpenCode Go",
              unit: "percent",
              used: 16,
              limit: 100,
              resetCycle: "monthly",
              resetAt: 1_766_000_000_000,
              source: "provider_api",
              windows: [
                {
                  id: "monthly",
                  label: "每月限额",
                  group: null,
                  resetCycle: "monthly",
                  usedPercent: 16,
                  remainingPercent: 84,
                  level: "plenty",
                  levelLabel: "充裕",
                  resetAt: 1_766_000_000_000,
                },
              ],
            };
          },
        },
        {
          id: "test-codex-optional",
          providerId: "codex",
          onlyWhenEnabled: true,
          async probe() {
            codexProbeCalled = true;
            return null;
          },
        },
      ],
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

    const res = await server.app.inject({
      method: "GET",
      url: "/api/runtime/usage",
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    const usage = SubscriptionUsageSummarySchema.parse(
      (res.json() as { usage: unknown }).usage,
    );

    expect(codexProbeCalled).toBe(false);
    expect(usage.overall.level).toBe("elevated");
    expect(usage.overall.percent).toBe(72);
    expect(usage.overall.measurableCount).toBe(2);
    expect(usage.overall.unavailableCount).toBe(0);
    expect(usage.overall.bottleneckId).toBe("antigravity");

    const agyItem = usage.items.find((i) => i.providerId === "antigravity");
    expect(agyItem?.quota.windows).toHaveLength(1);
    expect(agyItem?.quota.windows?.[0]?.usedPercent).toBe(72);

    const ocItem = usage.items.find((i) => i.providerId === "opencode2");
    expect(ocItem?.quota.percent).toBe(16);
    expect(ocItem?.quota.windows).toHaveLength(1);
  });
});
