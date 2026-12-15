import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_MODEL_FALLBACK_POLICY,
  normalizeTaskTypeRoutingConfig,
  type SubscriptionUsageSummary,
} from "@gamestudio/protocol";
import { openDatabase, runMigrations } from "../src/db/database.js";
import {
  classifyFailure,
  createDefaultConnectivityProbe,
  evaluateRecoveryDecision,
  parseQuotaResetHint,
  RecoveryTracker,
} from "../src/scheduling/failure-recovery.js";
import { resolveProviderFailoverProfile } from "../src/scheduling/acp-provider-registry.js";
import {
  ModelFailoverResolver,
  QuotaCooldownRegistry,
} from "../src/scheduling/model-failover.js";
import {
  buildHighFidelityHandoffContext,
  listTicketInteractions,
  recordSchedulingInteraction,
} from "../src/scheduling/handoff-context.js";
import { WorkerStreamStore } from "../src/scheduling/worker-stream-store.js";
import type { DiscoveredProviderInfo } from "../src/scheduling/runtime-driver.js";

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

function makeProviders(): DiscoveredProviderInfo[] {
  return [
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
        { id: "opencode-go/qwen3.8-max", name: "Qwen 3.8 Max" },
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
      models: [
        { id: "gemini-4-neon", name: "Gemini 4 Neon" },
        { id: "gemini-4-carbon", name: "Gemini 4 Carbon" },
        { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
        { id: "claude-haiku-5-5", name: "Claude Haiku 5.5" },
      ],
    },
  ];
}

function makeProfilesMap() {
  return new Map([
    ["opencode2", resolveProviderFailoverProfile(undefined, "opencode2")],
    ["antigravity", resolveProviderFailoverProfile(undefined, "antigravity")],
  ]);
}

describe("Phase A: Quota Failover, Capability Floor Guard & Orca-Style Handoff (TDD)", () => {
  let tmpDir: string;
  let db: ReturnType<typeof openDatabase>;
  const projectId = "proj-failover-tdd";

  beforeEach(() => {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    tmpDir = fs.mkdtempSync(path.join(TEMP_BASE, "gs-failover-tdd-"));
    db = openDatabase(path.join(tmpDir, "data"));
    runMigrations(db);
    const now = Date.now();
    db.prepare(
      `INSERT INTO projects (id, slug, name, engine_type, priority, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(projectId, "failover-tdd", "Failover TDD", "web", 10, now, now);
  });

  afterEach(() => {
    try {
      if (db?.open) db.close();
    } catch {}
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("classifies Google AI Ultra monthly quota errors as quota_exhausted while keeping burst 429 transient_network", async () => {
    const ultraMsg =
      "ACP error (-32603): Internal error: You've reached your monthly Google AI Ultra allowance in third-party apps. Switch to a Gemini API key (https://aistudio.google.com/apikey) or wait for it to reset.";
    expect(classifyFailure(ultraMsg)).toBe("quota_exhausted");
    expect(classifyFailure("insufficient_quota: credit balance is too low")).toBe(
      "quota_exhausted",
    );
    expect(classifyFailure("subscription quota limit reached, resets in 4h")).toBe(
      "quota_exhausted",
    );
    // Transient 429 burst must stay transient_network (not trigger subscription cooldown)
    expect(classifyFailure("HTTP 429 rate limit exceeded, retry after 2s")).toBe(
      "transient_network",
    );

    const hint = parseQuotaResetHint(ultraMsg);
    expect(hint.suggestedCooldownMs).toBeGreaterThanOrEqual(30 * 60 * 1000);

    const tracker = new RecoveryTracker();
    const decision = await evaluateRecoveryDecision({
      key: "tkt-1",
      errorMessage: ultraMsg,
      tracker,
      connectivityProbe: createDefaultConnectivityProbe("127.0.0.1", 50),
      maxAutoHealRounds: 2,
    });
    expect(decision.action).toBe("failover_quota");
  });

  it("persists pool-scoped cooldowns in SQLite without cross-contaminating other subscription pools", () => {
    const reg = new QuotaCooldownRegistry(db);
    reg.markPoolExhausted({
      providerId: "opencode2",
      poolId: "google-ai-plan",
      lastError: "monthly allowance reached",
      resetHint: "monthly",
      cooldownMs: 3600_000,
    });

    expect(reg.isPoolCooled("opencode2", "google-ai-plan")).not.toBeNull();
    expect(reg.isPoolCooled("opencode2", "opencode-go")).toBeNull();
    expect(reg.isPoolCooled("antigravity", "gemini")).toBeNull();

    // Reload across fresh instance (server restart survival)
    const reg2 = new QuotaCooldownRegistry(db);
    expect(reg2.listActiveCooldowns()).toHaveLength(1);
    expect(reg2.isPoolCooled("opencode2", "google-ai-plan")?.poolId).toBe(
      "google-ai-plan",
    );

    // Clear cooldown manually
    expect(reg2.clearCooldown("opencode2:google-ai-plan")).toBe(true);
    expect(reg2.isPoolCooled("opencode2", "google-ai-plan")).toBeNull();
  });

  it("enforces live safety buffer on usage windows per subscription pool", () => {
    const reg = new QuotaCooldownRegistry(db);
    const agyProfile = resolveProviderFailoverProfile(undefined, "antigravity");
    const summary: SubscriptionUsageSummary = {
      generatedAt: Date.now(),
      dailyBudgetUsd: 0,
      overall: {
        level: "critical",
        label: "接近上限",
        ratio: 0.97,
        percent: 97,
        enabledCount: 1,
        measurableCount: 1,
        unavailableCount: 0,
        bottleneckId: "antigravity",
        bottleneckName: "Antigravity ACP",
        totalTodayRuns: 10,
        totalActiveRuns: 0,
        totalTodayTokens: 1000,
        totalTodayCostUsd: 0,
      },
      items: [
        {
          id: "antigravity",
          providerId: "antigravity",
          displayName: "Antigravity ACP",
          planLabel: "Antigravity",
          kind: "provider",
          enabled: true,
          available: true,
          roles: ["worker"],
          activeModel: "gemini-4-neon",
          modelsCount: 4,
          version: "1.5.25",
          quota: {
            availability: "available",
            source: "cli_probe",
            unit: "percent",
            used: 97,
            limit: 100,
            remaining: 3,
            ratio: 0.97,
            percent: 97,
            level: "critical",
            levelLabel: "接近上限",
            resetCycle: "weekly",
            resetAt: Date.now() + 3600_000,
            note: null,
            windows: [
              {
                id: "gemini-weekly",
                label: "Gemini 周额度",
                resetCycle: "weekly",
                usedPercent: 97,
                remainingPercent: 3,
                level: "critical",
                levelLabel: "接近上限",
                resetAt: Date.now() + 3600_000,
              },
              {
                id: "3p-weekly",
                label: "3P 周额度",
                resetCycle: "weekly",
                usedPercent: 17,
                remainingPercent: 83,
                level: "plenty",
                levelLabel: "充裕",
                resetAt: Date.now() + 3600_000,
              },
            ],
          },
          localUsage: {
            todayRuns: 0,
            cycleRuns: 0,
            activeRuns: 0,
            todayTokens: 0,
            cycleTokens: 0,
            todayCostUsd: 0,
            cycleCostUsd: 0,
            lastUsedAt: null,
          },
          error: null,
        },
      ],
    };

    const gemBuf = reg.checkLiveUsageBuffer("antigravity", "gemini", summary, 5, agyProfile);
    expect(gemBuf?.source).toBe("usage_probe");
    const tpBuf = reg.checkLiveUsageBuffer("antigravity", "3p", summary, 5, agyProfile);
    expect(tpBuf).toBeNull();
  });

  it("resolves P1 same-CLI hot switch -> P2 zero-config cross-CLI same model -> never implicitly crosses models -> P3 capability floor guard", () => {
    const cooldowns = new QuotaCooldownRegistry(db);
    const resolver = new ModelFailoverResolver(cooldowns);
    const providers = makeProviders();
    providers[0]!.models!.push({
      id: "partner-pool/gemini-4-neon",
      name: "Partner Gemini 4 Neon",
    });

    cooldowns.markPoolExhausted({
      providerId: "opencode2",
      poolId: "google-ai-plan",
      lastError: "quota exhausted",
    });

    // P1: same CLI different unexhausted pool with same canonical model
    const p1 = resolver.resolve({
      currentProviderId: "opencode2",
      currentModelId: "google-ai-plan/gemini-4-neon",
      taskType: "coding",
      ticketModelTier: "t2",
      policy: DEFAULT_MODEL_FALLBACK_POLICY,
      taskRouting: normalizeTaskTypeRoutingConfig({}),
      providers,
      profilesByProvider: makeProfilesMap(),
    });
    expect(p1.switched).toBe(true);
    if (p1.switched) {
      expect(p1.mode).toBe("same_cli_hot_switch");
      expect(p1.providerId).toBe("opencode2");
      expect(p1.modelId).toBe("partner-pool/gemini-4-neon");
    }

    // Cool partner-pool too -> P2 cross-CLI exact canonical match
    cooldowns.markPoolExhausted({
      providerId: "opencode2",
      poolId: "partner-pool",
      lastError: "quota exhausted",
    });
    const p2 = resolver.resolve({
      currentProviderId: "opencode2",
      currentModelId: "google-ai-plan/gemini-4-neon",
      taskType: "coding",
      ticketModelTier: "t2",
      policy: DEFAULT_MODEL_FALLBACK_POLICY,
      taskRouting: normalizeTaskTypeRoutingConfig({}),
      providers,
      profilesByProvider: makeProfilesMap(),
    });
    expect(p2.switched).toBe(true);
    if (p2.switched) {
      expect(p2.mode).toBe("cross_cli_handoff");
      expect(p2.providerId).toBe("antigravity");
      expect(p2.modelId).toBe("gemini-4-neon");
    }

    // Cool antigravity:gemini too -> zero-config MUST NOT silently switch to claude-sonnet-5-5 or qwen3.8-max!
    cooldowns.markPoolExhausted({
      providerId: "antigravity",
      poolId: "gemini",
      lastError: "weekly quota exhausted",
    });
    const noImplicitCross = resolver.resolve({
      currentProviderId: "opencode2",
      currentModelId: "google-ai-plan/gemini-4-neon",
      taskType: "coding",
      ticketModelTier: "t2",
      policy: DEFAULT_MODEL_FALLBACK_POLICY,
      taskRouting: normalizeTaskTypeRoutingConfig({}),
      providers,
      profilesByProvider: makeProfilesMap(),
    });
    expect(noImplicitCross.switched).toBe(false);

    // P3: user configures fallbacks -> weak T1 / free models rejected by capability floor, strong model chosen
    const p3 = resolver.resolve({
      currentProviderId: "opencode2",
      currentModelId: "google-ai-plan/gemini-4-neon",
      taskType: "coding",
      ticketModelTier: "t2",
      policy: DEFAULT_MODEL_FALLBACK_POLICY,
      taskRouting: normalizeTaskTypeRoutingConfig({
        coding: {
          enabled: true,
          providerId: "opencode2",
          modelId: "google-ai-plan/gemini-4-neon",
          fallbacks: [
            { providerId: "opencode2", modelId: "opencode/minimax-m2.5-free" },
            { providerId: "opencode2", modelId: "opencode-go/glm-5.3-flash" },
            { providerId: "antigravity", modelId: "claude-sonnet-5-5" },
          ],
        },
      }),
      providers,
      profilesByProvider: makeProfilesMap(),
    });
    expect(p3.switched).toBe(true);
    if (p3.switched) {
      expect(p3.providerId).toBe("antigravity");
      expect(p3.modelId).toBe("claude-sonnet-5-5");
      expect(p3.skippedCandidates.map((c) => c.modelId)).toContain(
        "opencode/minimax-m2.5-free",
      );
      expect(p3.skippedCandidates.map((c) => c.modelId)).toContain(
        "opencode-go/glm-5.3-flash",
      );
    }

    // Anti-ping-pong: max hops & visitedPools prevent A -> B -> A loop
    const antiLoop = resolver.resolve({
      currentProviderId: "antigravity",
      currentModelId: "gemini-4-neon",
      taskType: "coding",
      ticketModelTier: "t2",
      policy: DEFAULT_MODEL_FALLBACK_POLICY,
      taskRouting: normalizeTaskTypeRoutingConfig({}),
      providers: makeProviders(),
      profilesByProvider: makeProfilesMap(),
      visitedPools: new Set(["opencode2:google-ai-plan"]),
      handoffCount: 1,
    });
    expect(antiLoop.switched).toBe(false);
  });

  it("builds Orca-style high-fidelity handoff without creating worktree files, supports session read/search, and prunes expired TTL payloads", () => {
    const wtDir = path.join(tmpDir, "worktree");
    fs.mkdirSync(wtDir, { recursive: true });
    git(wtDir, ["init", "-q", "-b", "main"]);
    git(wtDir, ["config", "user.email", "t@local"]);
    git(wtDir, ["config", "user.name", "Tester"]);
    fs.writeFileSync(path.join(wtDir, "app.ts"), "export const x = 1;\n");
    git(wtDir, ["add", "app.ts"]);
    git(wtDir, ["commit", "-q", "-m", "feat: step 1 complete"]);
    fs.writeFileSync(path.join(wtDir, "app.ts"), "export const x = 2;\n");

    const now = Date.now();
    const ticketId = "tkt-handoff-1";
    db.prepare(
      `INSERT INTO scheduling_tickets (
        id, project_id, title, mandate, role_label, provider_id, model_id,
        workspace_mode, worktree_path, branch_name, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'isolated_worktree', ?, 'gs/tkt', 'queued', ?, ?)`,
    ).run(
      ticketId,
      projectId,
      "实现高保真交接",
      "完成 app.ts 核心逻辑并通过单测",
      "全栈开发",
      "opencode2",
      "google-ai-plan/gemini-4-neon",
      wtDir,
      now,
      now,
    );

    const store = new WorkerStreamStore(db);
    store.recordUserMessage({
      projectId,
      ticketId,
      assignmentId: "asg-1",
      subject: "attach",
      body: "重要补充：严格保留 exports 签名不变",
      triggerId: "trg-1",
      deliveryStatus: "read",
    });
    store.onAcpEvent(projectId, ticketId, "asg-1", {
      sessionId: "sess-1",
      type: "agent_thought_chunk",
      text: "Internal bulky thinking ".repeat(100),
    });
    store.onAcpEvent(projectId, ticketId, "asg-1", {
      sessionId: "sess-1",
      type: "tool_call",
      raw: {
        toolCallId: "tc-1",
        title: "read_file src/huge.ts",
        kind: "read",
        status: "completed",
        rawOutput: `HUGE_RAW_STDOUT_${"z".repeat(700)}`,
      },
    });
    store.onAcpEvent(projectId, ticketId, "asg-1", {
      sessionId: "sess-1",
      type: "agent_message_chunk",
      text: "已完成第 1 步修改并提交 feat: step 1 complete，目前正在实现 app.ts 的 v2 导出。",
    });
    store.flushActiveTurn(projectId, ticketId, "asg-1", null, null);

    const ctx = buildHighFidelityHandoffContext({
      db,
      streamStore: store,
      ticket: {
        id: ticketId,
        projectId,
        title: "实现高保真交接",
        mandate: "完成 app.ts 核心逻辑并通过单测",
        roleLabel: "全栈开发",
        baseGitRef: null,
        worktreePath: wtDir,
        branchName: "gs/tkt",
      },
      pendingInputs: [],
      fromProviderId: "opencode2",
      fromModelId: "google-ai-plan/gemini-4-neon",
      toProviderId: "antigravity",
      toModelId: "gemini-4-neon",
      reason: "quota_exhausted",
      worktreeCwd: wtDir,
    });

    expect(ctx.markdown).toContain("严格保留 exports 签名不变");
    expect(ctx.markdown).toContain("已完成第 1 步修改并提交 feat: step 1 complete");
    expect(ctx.markdown).not.toContain("HUGE_RAW_STDOUT_");
    expect(ctx.markdown).toContain("app.ts");
    expect(ctx.markdown).toContain("worker_read_session");
    expect(ctx.markdown).toContain("worker_search_session");
    const wtFiles = fs.readdirSync(wtDir);
    expect(wtFiles.every((f) => !f.includes("handoff"))).toBe(true);
    expect(git(wtDir, ["status", "--short"])).toBe("M app.ts");

    const inter = recordSchedulingInteraction(db, {
      projectId,
      ticketId,
      kind: "handoff",
      fromAssignmentId: "asg-1",
      toAssignmentId: "asg-2",
      fromProviderId: "opencode2",
      fromModelId: "google-ai-plan/gemini-4-neon",
      toProviderId: "antigravity",
      toModelId: "gemini-4-neon",
      fromSeq: ctx.fromSeq,
      toSeq: ctx.toSeq,
      gitSha: ctx.gitSha,
      reason: "quota_exhausted",
      summary: ctx.summary,
    });
    expect(listTicketInteractions(db, ticketId).map((x) => x.id)).toEqual([
      inter.id,
    ]);

    const convPage = store.readSessionWindow(ticketId, {
      scope: "conversation",
      afterSeq: 0,
      limit: 10,
    });
    expect(convPage.entries.length).toBeGreaterThanOrEqual(2);
    const searchHits = store.searchSessionEntries(ticketId, {
      query: "step 1 complete",
      scope: "all",
    });
    expect(searchHits.length).toBeGreaterThanOrEqual(1);

    const oldEndedAt = Date.now() - 20 * 24 * 3600 * 1000;
    db.prepare(
      `INSERT INTO scheduling_tickets (
        id, project_id, title, mandate, role_label, provider_id, model_id,
        workspace_mode, status, ended_at, created_at, updated_at
      ) VALUES (?, ?, 'old', 'm', 'dev', 'opencode2', 'm', 'isolated_worktree', 'merged', ?, ?, ?)`,
    ).run("tkt-old-merged", projectId, oldEndedAt, oldEndedAt, oldEndedAt);
    store.onAcpEvent(projectId, "tkt-old-merged", "asg-old", {
      sessionId: "s-old",
      type: "agent_thought_chunk",
      text: "Old huge thought",
    });
    store.onAcpEvent(projectId, "tkt-old-merged", "asg-old", {
      sessionId: "s-old",
      type: "tool_call",
      raw: {
        toolCallId: "tc-old",
        title: "run test",
        status: "completed",
        rawOutput: "OLD_STDOUT_PAYLOAD",
      },
    });
    store.onAcpEvent(projectId, "tkt-old-merged", "asg-old", {
      sessionId: "s-old",
      type: "agent_message_chunk",
      text: "Final user visible report",
    });
    store.flushActiveTurn(projectId, "tkt-old-merged", "asg-old", null, null);

    const pruned = store.pruneExpiredStreamPayloads(14);
    expect(pruned.prunedRows).toBeGreaterThanOrEqual(2);
    const oldEntries = store.listEntries("tkt-old-merged");
    expect(oldEntries.find((e) => e.kind === "thinking")?.body).toBe("");
    expect(
      oldEntries.find((e) => e.kind === "tool_call")?.toolOutputPreview,
    ).toBeNull();
    expect(
      oldEntries.find((e) => e.kind === "assistant_message")?.body,
    ).toContain("Final user visible report");
  });

  it("resolves defaultModelId, extracts pool from Google AI Ultra error, and maps rolling window to opencode-go", () => {
    const cooldowns = new QuotaCooldownRegistry(db);
    const resolver = new ModelFailoverResolver(cooldowns);
    const providers: Array<
      DiscoveredProviderInfo & { defaultModelId?: string | null }
    > = [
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
          { id: "google-ai-plan/gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
          { id: "opencode-go/qwen3.8-max", name: "Qwen 3.8 Max" },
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
        defaultModelId: "gemini-4-neon",
        models: [
          { id: "gemini-4-neon", name: "Gemini 4 Neon" },
          { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
        ],
      },
    ];

    const ocProfile = resolveProviderFailoverProfile(null, "opencode2");
    expect(
      (
        ocProfile.extractPoolId as (
          modelId: string | null | undefined,
          errorText?: string | null,
        ) => string
      )(
        "",
        "ACP error (-32603): Internal error: You've reached your monthly Google AI Ultra allowance in third-party apps.",
      ),
    ).toBe("google-ai-plan");
    expect(ocProfile.mapUsageWindowToPoolId?.("rolling")).toBe("opencode-go");

    const res = resolver.resolve({
      currentProviderId: "opencode2",
      currentModelId: null,
      taskType: "design",
      ticketModelTier: "t2",
      policy: DEFAULT_MODEL_FALLBACK_POLICY,
      taskRouting: normalizeTaskTypeRoutingConfig({}),
      providers,
      profilesByProvider: makeProfilesMap(),
    });
    expect(res.switched).toBe(true);
    if (res.switched) {
      expect(res.mode).toBe("cross_cli_handoff");
      expect(res.source).toBe("cross_cli_same_model");
      expect(res.providerId).toBe("antigravity");
      expect(res.modelId).toBe("gemini-4-hydrogen");
    }
  });
});
