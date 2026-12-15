import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { STUDIO_GLOBAL_SCOPE_ID } from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { AcpProviderRegistry } from "../src/scheduling/acp-provider-registry.js";
import { matchMentionedProjectsInText } from "../src/scheduling/global-dispatch-helpers.js";
import { SubscriptionUsageService } from "../src/services/subscription-usage-service.js";
import type { DiscoveredProviderInfo } from "../src/scheduling/runtime-driver.js";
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

function initGitRepo(dir: string, title: string): void {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, ["init", "-q", "-b", "main"]);
  git(dir, ["config", "user.email", "test@gamestudio.local"]);
  git(dir, ["config", "user.name", "Test"]);
  fs.writeFileSync(path.join(dir, "README.md"), `# ${title}\n`, "utf8");
  fs.mkdirSync(path.join(dir, ".gamestudio"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, ".gamestudio", "gate.json"),
    JSON.stringify({
      commands: [{ name: "quick", command: "node -e 'process.exit(0)'" }],
    }),
    "utf8",
  );
  fs.mkdirSync(path.join(dir, "docs", "_ledger"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "docs", "_ledger", "CONSTRAINTS.md"),
    `# ${title} Constraints\n- Strict TDD & external TMPDIR\n`,
    "utf8",
  );
  fs.writeFileSync(
    path.join(dir, "docs", "_ledger", "STATE_DIGEST.md"),
    `# ${title} Digest\n- Baseline healthy\n`,
    "utf8",
  );
  git(dir, ["add", "."]);
  git(dir, ["commit", "-q", "-m", "init"]);
}

describe("Superintend coordinator response latency governance (TDD)", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  it("1. returns cached usage & provider metadata in <50ms on hot path even when probes/discovery are slow", async () => {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-latency-cache-"));
    const db = openDatabase(path.join(tmpRoot, "data"));
    runMigrations(db);
    cleanups.push(async () => {
      try {
        if (db.open) db.close();
      } catch {}
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    });

    let nowMs = 1_765_000_000_000;
    let probeCalls = 0;
    let listCalls = 0;
    const fakeProviders: DiscoveredProviderInfo[] = [
      {
        id: "opencode2",
        displayName: "OpenCode ACP",
        available: true,
        resolvedPath: "/usr/local/bin/opencode",
        version: "2.1.0",
        supportsHttpMcp: true,
        supportsStdioMcp: true,
        defaultModelId: "opencode-go/deepseek-v4.1-flash",
      },
    ];

    const usageService = new SubscriptionUsageService({
      db,
      now: () => nowMs,
      summaryCacheTtlMs: 1_000,
      listProviders: async () => {
        listCalls += 1;
        await new Promise((r) => setTimeout(r, 400));
        return fakeProviders;
      },
      getSettings: () => ({
        dispatcherAgent: "opencode2",
        dispatcherModel: "",
        workerAgent: "antigravity",
        workerModel: "",
        trustLevel: "key_decisions",
        maxConcurrentWorkers: 2,
        dailyBudgetUsd: 0,
        maxAutoHealRounds: 2,
        executionMode: "local",
        approvalPolicy: "approval_required",
        maxTurnLimit: 10,
        allowDirtyWorktree: true,
        mergeStrategy: "no_ff",
        taskRouting: {},
        modelFallbackPolicy: {
          enabled: true,
          autoSameModelCrossProvider: true,
          preferSameCli: true,
          strictCapabilityFloor: true,
          safetyBufferPercent: 5,
          streamRetentionDays: 14,
          globalFallbacks: [],
          crossCliConsultEnabled: true,
          crossCliDelegateEnabled: true,
          autoPreMergeReviewEnabled: false,
          maxConsultsPerTicket: 3,
          maxDelegatesPerTicket: 2,
        },
        updatedAt: nowMs,
      }) as never,
      probes: [
        {
          id: "slow-probe",
          providerId: "opencode2",
          probe: async () => {
            probeCalls += 1;
            await new Promise((r) => setTimeout(r, 400));
            return {
              planLabel: "Slow Probe",
              unit: "percent",
              used: 20,
              limit: 100,
              resetCycle: "daily",
              source: "provider_api",
            };
          },
        },
      ],
    });

    // Cold hot-path call must NOT block on 400ms probe/discovery
    const t0 = Date.now();
    const coldSummary = usageService.getCachedSummaryForHotPath();
    const coldElapsed = Date.now() - t0;
    expect(coldSummary).toBeNull();
    expect(coldElapsed).toBeLessThan(50);

    // Background warmup finishes asynchronously -> subsequent hot-path call returns populated cache immediately
    await vi.waitFor(
      () => {
        const cached = usageService.getCachedSummaryForHotPath();
        expect(cached).not.toBeNull();
        expect(cached?.items.some((i) => i.providerId === "opencode2")).toBe(true);
      },
      { timeout: 3_000 },
    );
    expect(probeCalls).toBe(1);
    expect(listCalls).toBe(1);

    // Advance time past TTL -> hot-path call STILL returns cached summary in <20ms while triggering background refresh
    nowMs += 5_000;
    const t1 = Date.now();
    const staleCached = usageService.getCachedSummaryForHotPath();
    const staleElapsed = Date.now() - t1;
    expect(staleCached).not.toBeNull();
    expect(staleElapsed).toBeLessThan(20);

    await vi.waitFor(
      () => {
        expect(probeCalls).toBe(2);
      },
      { timeout: 3_000 },
    );

    // Registry single-flight deduplication + non-blocking getCachedProviders
    const registry = new AcpProviderRegistry({
      skipDefaultBuiltins: true,
      cacheTtlMs: 300_000,
    });
    expect(registry.getCachedProviders({ triggerBackgroundRefresh: false })).toBeNull();

    let discoverRuns = 0;
    registry.registerProvider({
      id: "mock-cli",
      displayName: "Mock CLI",
      command: process.execPath,
      args: ["-e", "setTimeout(() => {}, 5000)"],
      probeTimeoutMs: 200,
    });
    const probeOneSpy = vi.spyOn(
      registry as unknown as { probeOne: () => Promise<DiscoveredProviderInfo> },
      "probeOne",
    ).mockImplementation(async () => {
      discoverRuns += 1;
      await new Promise((r) => setTimeout(r, 120));
      return {
        id: "mock-cli",
        displayName: "Mock CLI",
        available: true,
        resolvedPath: process.execPath,
        version: "1.0.0",
        supportsHttpMcp: true,
        supportsStdioMcp: true,
      };
    });

    const [r1, r2] = await Promise.all([
      registry.discoverAll(),
      registry.discoverAll(),
    ]);
    expect(r1).toHaveLength(1);
    expect(r2).toHaveLength(1);
    expect(discoverRuns).toBe(1);
    expect(registry.getCachedProviders({ triggerBackgroundRefresh: false })).toHaveLength(1);
    probeOneSpy.mockRestore();
  });

  it("2. preserves 'planning' across immediate GET /api/dispatch/global race, skips slow pre-LLM probes, streams live digest updates, and converges immediately on route", async () => {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-latency-srv-"));
    const dataDir = path.join(tmpRoot, "data");
    const repoA = path.join(tmpRoot, "game-studio");
    const repoB = path.join(tmpRoot, "frost-td");
    initGitRepo(repoA, "GameStudio");
    initGitRepo(repoB, "FrostTD");

    const fakeDriver = new FakeAcpDriver();
    let probeStartedCount = 0;
    let probeCompletedCount = 0;

    const config = loadServerConfig({
      ...process.env,
      STUDIO_DATA_DIR: dataDir,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "test-password-123",
      STUDIO_TOKEN_SECRET: "latency-test-secret-0123456789abc",
    });

    const server = await buildServer(config, {
      runtimeDriver: fakeDriver,
      subscriptionQuotaProbes: [
        {
          id: "slow-usage-probe",
          providerId: "opencode2",
          probe: async () => {
            probeStartedCount += 1;
            await new Promise((r) => setTimeout(r, 1_500));
            probeCompletedCount += 1;
            return {
              planLabel: "Delayed Probe",
              unit: "percent",
              used: 15,
              limit: 100,
              resetCycle: "daily",
              source: "provider_api",
            };
          },
        },
      ],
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

    const createProject = async (name: string, localPath: string) => {
      const res = await fetch(`${httpBase}/api/dispatch/projects`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          name,
          idea: `${name} project`,
          engineType: "web",
          localPath,
          autoStart: false,
        }),
      });
      expect(res.status).toBe(201);
      return ((await res.json()) as { project: { id: string; name: string } }).project;
    };
    const projectA = await createProject("GameStudio", repoA);
    await createProject("FrostTD", repoB);

    let coordTurnEnteredAt = 0;
    let releaseCoordinatorGate: (() => void) | null = null;
    const coordinatorGate = new Promise<void>((res) => {
      releaseCoordinatorGate = res;
    });
    cleanups.push(async () => {
      releaseCoordinatorGate?.();
    });
    let triggerIdCaptured = "";
    let mcpUrlCaptured = "";
    let emitCoordUpdate: ((event: { sessionId: string; type: string; raw?: unknown }) => void) | undefined;

    fakeDriver.onCoordinatorTurn = async ({ projectId, prompt, mcpHttpUrl, onUpdate, turnNo }) => {
      if (projectId !== STUDIO_GLOBAL_SCOPE_ID) return;
      if (turnNo > 1) {
        await callMcpTool(mcpHttpUrl!, "global_coord_reply", {
          text: "后续追问已确认。",
        });
        return;
      }
      coordTurnEnteredAt = Date.now();
      mcpUrlCaptured = mcpHttpUrl ?? "";
      triggerIdCaptured = /\[triggerId=([^\]]+)\]/.exec(prompt)?.[1] ?? "";
      emitCoordUpdate = onUpdate;

      // Simulate ACP streaming updates while LLM thinks
      onUpdate?.({
        sessionId: "coord-global",
        type: "agent_thought_chunk",
        raw: { update: { sessionUpdate: "agent_thought_chunk" } },
      });

      // Hold the turn open (simulating slow LLM + post-tool trailing chatter)
      await coordinatorGate;
      return "已处理完毕";
    };

    // Pause effects briefly to deterministically reproduce the pre-drain GET /api/dispatch/global race
    server.schedulingOrchestrator.effects.pause();
    const sendStartedAt = Date.now();
    const sendRes = await fetch(`${httpBase}/api/dispatch/global/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        text: "请让 Game Studio 项目修复总控响应慢的问题",
        targetProjectIds: [],
      }),
    });
    expect(sendRes.status).toBe(202);
    const sendJson = (await sendRes.json()) as {
      thread: { status: string };
    };
    expect(sendJson.thread.status).toBe("planning");

    // Immediately hit GET /api/dispatch/global BEFORE effects drain starts -> MUST remain "planning"
    const immediateGet = await fetch(`${httpBase}/api/dispatch/global`, {
      headers: { Cookie: cookie },
    });
    expect(immediateGet.status).toBe(200);
    const immediateBody = (await immediateGet.json()) as {
      thread: { status: string; latestDigest: string };
    };
    expect(immediateBody.thread.status).toBe("planning");
    server.schedulingOrchestrator.effects.resume();

    // Coordinator turn MUST start promptly without blocking on the 1,500ms subscription probe!
    await vi.waitFor(
      () => {
        expect(coordTurnEnteredAt).toBeGreaterThan(0);
      },
      { timeout: 600 },
    );
    expect(coordTurnEnteredAt - sendStartedAt).toBeLessThan(600);
    expect(probeStartedCount).toBe(1);
    expect(probeCompletedCount).toBe(0);

    // Live ACP update should surface sanitized progress into thread.latestDigest during planning
    await vi.waitFor(async () => {
      emitCoordUpdate?.({
        sessionId: "coord-global",
        type: "tool_call",
        raw: {
          update: {
            sessionUpdate: "tool_call",
            title: "execute",
            rawInput: {
              code: 'await tools.gsglobal.global_coord_get_project_digest({ projectId: "x" })',
            },
          },
        },
      });
      const r = await fetch(`${httpBase}/api/dispatch/global`, {
        headers: { Cookie: cookie },
      });
      const b = (await r.json()) as { thread: { status: string; latestDigest: string } };
      expect(b.thread.status).toBe("planning");
      expect(b.thread.latestDigest).toContain("账本");
    }, { timeout: 2_000 });

    // Once coordinator calls global_coord_route with replyText, status must converge IMMEDIATELY
    // even while the ACP turn hasn't finished trailing text yet!
    await callMcpTool(mcpUrlCaptured, "global_coord_route", {
      decisions: [
        {
          kind: "accept",
          triggerId: triggerIdCaptured,
          projectId: projectA.id,
          title: "治理总控响应延迟",
          mandate: "制作人诉求：解决总控会话发消息响应慢问题。具体技术方案由 Worker 自主设计。",
          roleLabel: "性能工程师",
        },
      ],
      replyText: "已派单至 GameStudio。",
    });

    const afterToolGet = await fetch(`${httpBase}/api/dispatch/global`, {
      headers: { Cookie: cookie },
    });
    const afterToolBody = (await afterToolGet.json()) as {
      thread: { status: string };
      messages: Array<{ role: string; kind: string; contentMd: string }>;
    };
    expect(afterToolBody.thread.status).not.toBe("planning");
    expect(
      afterToolBody.messages.some(
        (m) => m.role === "dispatcher" && m.contentMd.includes("已派单至 GameStudio"),
      ),
    ).toBe(true);

    // Sending a rapid follow-up Turn 2 WHILE Turn 1 is still finishing post-tool trailing chatter
    // must keep status at "planning" (not revert to "working"/"idle") on immediate GET!
    const followUpRes = await fetch(`${httpBase}/api/dispatch/global/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "紧跟确认一下进度", targetProjectIds: [] }),
    });
    expect(followUpRes.status).toBe(202);
    const followUpImmediateGet = await fetch(`${httpBase}/api/dispatch/global`, {
      headers: { Cookie: cookie },
    });
    const followUpImmediateBody = (await followUpImmediateGet.json()) as {
      thread: { status: string; latestDigest: string };
    };
    expect(followUpImmediateBody.thread.status).toBe("planning");
    expect(followUpImmediateBody.thread.latestDigest).toMatch(/排队|接管/);

    // Release Turn 1 cleanly and verify Turn 2 completes
    releaseCoordinatorGate();
    await vi.waitFor(
      () => {
        expect(fakeDriver.coordinatorTurnCalls).toBeGreaterThanOrEqual(2);
      },
      { timeout: 2_000 },
    );
  });

  it("3. matches natural-language project mentions, pre-injects read-only CONSTRAINTS + STATE_DIGEST + direct-call guide, and preserves coordinator role boundaries", async () => {
    const matched = matchMentionedProjectsInText(
      "我觉得你让 Game Studio 和 Frost TD 看一下进度",
      [
        { id: "p-gs", name: "GameStudio", slug: "gamestudio" },
        { id: "p-td", name: "FrostTD", slug: "frost-td" },
        { id: "p-other", name: "StarRunner", slug: "star-runner" },
      ],
      [],
      2,
    );
    expect(matched.inferredProjects.map((p) => p.id)).toEqual(["p-gs", "p-td"]);

    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-latency-prompt-"));
    const dataDir = path.join(tmpRoot, "data");
    const repoA = path.join(tmpRoot, "game-studio");
    initGitRepo(repoA, "GameStudio");

    const fakeDriver = new FakeAcpDriver();
    const config = loadServerConfig({
      ...process.env,
      STUDIO_DATA_DIR: dataDir,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "test-password-123",
      STUDIO_TOKEN_SECRET: "latency-prompt-secret-0123456789",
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
      body: JSON.stringify({
        username: "admin",
        password: "test-password-123",
      }),
    });
    const cookie = loginRes.headers.get("set-cookie")?.split(";")[0] ?? "";

    const projRes = await fetch(`${httpBase}/api/dispatch/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        name: "GameStudio",
        idea: "AI workspace",
        engineType: "web",
        localPath: repoA,
        autoStart: false,
      }),
    });
    const proj = ((await projRes.json()) as { project: { id: string } }).project;

    const capturedGlobalPrompts: string[] = [];
    const capturedProjectPrompts: string[] = [];
    fakeDriver.onCoordinatorTurn = async ({ projectId, prompt, mcpHttpUrl }) => {
      const triggerId = /\[triggerId=([^\]]+)\]/.exec(prompt)?.[1] ?? "trg";
      if (projectId === STUDIO_GLOBAL_SCOPE_ID) {
        capturedGlobalPrompts.push(prompt);
        await callMcpTool(mcpHttpUrl!, "global_coord_reply", {
          text: "已收到调度。",
        });
      } else {
        capturedProjectPrompts.push(prompt);
        await callMcpTool(mcpHttpUrl!, "coord_reply", {
          text: "项目总控已收到。",
        });
      }
      expect(triggerId).toBeTruthy();
    };

    // Send global message WITHOUT targetProjectIds -> should infer GameStudio and pre-inject CONSTRAINTS + STATE_DIGEST + OpenCode direct-call guide
    await fetch(`${httpBase}/api/dispatch/global/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        text: "请让 Game Studio 项目修复一个响应延迟问题",
        targetProjectIds: [],
      }),
    });

    await vi.waitFor(
      () => {
        expect(capturedGlobalPrompts).toHaveLength(1);
      },
      { timeout: 3_000 },
    );

    const gPrompt = capturedGlobalPrompts[0]!;
    expect(gPrompt).toContain("tools.gsglobal.");
    expect(gPrompt).toContain("GameStudio Constraints");
    expect(gPrompt).toContain("GameStudio Digest");
    expect(gPrompt).toContain("严禁");

    // Also verify project coordinator prompt contains direct-call signature & immediate-stop guidance
    await fetch(`${httpBase}/api/projects/${proj.id}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "确认项目总控直调提示" }),
    });
    await vi.waitFor(
      () => {
        expect(capturedProjectPrompts).toHaveLength(1);
      },
      { timeout: 3_000 },
    );
    expect(capturedProjectPrompts[0]!).toContain('tools["gs-coordinator"]');
  });

  it("4. gates startup background warmup in Vitest by default while running non-blocking warmup when enableStartupWarmup=true", async () => {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-latency-warmup-"));
    cleanups.push(async () => {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    });

    const prewarmCallsA: Array<{ projectId: string; role?: string }> = [];
    let probeCallsA = 0;
    const driverA = new FakeAcpDriver();
    (driverA as FakeAcpDriver & { prewarmCoordinator?: (spec: { projectId: string; role?: string }) => Promise<void> }).prewarmCoordinator = async (spec) => {
      prewarmCallsA.push({ projectId: spec.projectId, role: spec.role });
    };

    const serverA = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: path.join(tmpRoot, "data-a"),
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "test-password-123",
        STUDIO_TOKEN_SECRET: "latency-warmup-secret-a-0123456789",
      }),
      {
        runtimeDriver: driverA,
        subscriptionQuotaProbes: [
          {
            id: "warmup-probe-a",
            providerId: "opencode2",
            probe: async () => {
              probeCallsA += 1;
              return null;
            },
          },
        ],
      },
    );
    await new Promise((r) => setTimeout(r, 50));
    await serverA.close();
    expect(prewarmCallsA).toHaveLength(0);
    expect(probeCallsA).toBe(0);

    const prewarmCallsB: Array<{ projectId: string; role?: string }> = [];
    let probeCallsB = 0;
    const driverB = new FakeAcpDriver();
    (driverB as FakeAcpDriver & { prewarmCoordinator?: (spec: { projectId: string; role?: string }) => Promise<void> }).prewarmCoordinator = async (spec) => {
      prewarmCallsB.push({ projectId: spec.projectId, role: spec.role });
    };

    const serverB = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: path.join(tmpRoot, "data-b"),
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "test-password-123",
        STUDIO_TOKEN_SECRET: "latency-warmup-secret-b-0123456789",
      }),
      {
        runtimeDriver: driverB,
        enableStartupWarmup: true,
        subscriptionQuotaProbes: [
          {
            id: "warmup-probe-b",
            providerId: "opencode2",
            probe: async () => {
              probeCallsB += 1;
              return null;
            },
          },
        ],
      },
    );
    try {
      await vi.waitFor(
        () => {
          expect(prewarmCallsB).toEqual([
            { projectId: STUDIO_GLOBAL_SCOPE_ID, role: "global_coordinator" },
          ]);
          expect(probeCallsB).toBeGreaterThanOrEqual(1);
        },
        { timeout: 1_500 },
      );
    } finally {
      await serverB.close();
    }
  });
});
