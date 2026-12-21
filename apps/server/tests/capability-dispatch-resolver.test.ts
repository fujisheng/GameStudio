import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_MODEL_FALLBACK_POLICY,
  normalizeActivityRoutingConfig,
  normalizeCapabilityPoolsConfig,
  type SubscriptionUsageSummary,
} from "@gamestudio/protocol";
import { openDatabase, runMigrations } from "../src/db/database.js";
import {
  AcpProviderRegistry,
  deriveProviderCapabilities,
  resolveProviderFailoverProfile,
} from "../src/scheduling/acp-provider-registry.js";
import {
  CapabilityDispatchResolver,
  buildEffectiveModelCatalog,
} from "../src/scheduling/capability-dispatch.js";
import {
  ImageGenCapabilityRegistry,
  buildImageGenExecutionContractPrompt,
} from "../src/scheduling/image-gen-providers.js";
import {
  collectConsultVisualAttachments,
  collectReviewVisualAttachments,
  isVisualScreenshotArtifactPath,
  loadPromptImageFromLocalFile,
} from "../src/scheduling/visual-review-attachments.js";
import { DispatchAttachmentService } from "../src/services/dispatch-attachment-service.js";
import { loadServerConfig } from "../src/config.js";
import {
  RecoveryTracker,
  classifyFailure,
  evaluateRecoveryDecision,
  isRateLimitError,
} from "../src/scheduling/failure-recovery.js";
import { QuotaCooldownRegistry } from "../src/scheduling/model-failover.js";
import type { DiscoveredProviderInfo } from "../src/scheduling/runtime-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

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
      supportsImagePrompt: true,
      capabilities: [
        "workspace_edit",
        "mcp_tools",
        "acp_image_input",
        "effort_control",
        "in_session_switch",
        "multi_pool_quota",
      ],
      defaultModelId: "opencode-go/claude-sonnet-4",
      models: [
        {
          id: "google-ai-plan/gemini-4-neon",
          name: "Gemini 4 Neon",
          defaultEffort: "medium",
          supportedEfforts: [
            { value: "low", name: "Low" },
            { value: "medium", name: "Medium" },
            { value: "high", name: "High" },
          ],
        },
        {
          id: "opencode-go/claude-sonnet-4",
          name: "Claude Sonnet 4",
          defaultEffort: "medium",
          supportedEfforts: [
            { value: "low", name: "Low" },
            { value: "medium", name: "Medium" },
            { value: "high", name: "High" },
          ],
        },
        {
          id: "opencode-go/deepseek-r1",
          name: "DeepSeek R1",
          defaultEffort: "high",
          supportedEfforts: [
            { value: "medium", name: "Medium" },
            { value: "high", name: "High" },
          ],
        },
        {
          id: "opencode-go/deepseek-v3",
          name: "DeepSeek V3",
        },
        {
          id: "opencode-go/glm-5.3-flash",
          name: "GLM 5.3 Flash",
        },
        {
          id: "opencode/minimax-m2.5-free",
          name: "MiniMax M2.5 Free",
        },
        {
          id: "opencode-go/gpt-image-1",
          name: "GPT Image 1",
        },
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
      supportsImagePrompt: true,
      capabilities: [
        "workspace_edit",
        "mcp_tools",
        "acp_image_input",
        "effort_control",
        "in_session_switch",
        "multi_pool_quota",
      ],
      defaultModelId: "gemini-4-neon",
      models: [
        {
          id: "gemini-4-neon",
          name: "Gemini 4 Neon",
          defaultEffort: "medium",
          supportedEfforts: [
            { value: "medium", name: "Medium" },
            { value: "high", name: "High" },
            { value: "xhigh", name: "XHigh" },
          ],
        },
        {
          id: "claude-opus-5",
          name: "Claude Opus 5",
          defaultEffort: "high",
          supportedEfforts: [
            { value: "medium", name: "Medium" },
            { value: "high", name: "High" },
          ],
        },
        {
          id: "gemini-4-hydrogen",
          name: "Gemini 4 Hydrogen",
        },
      ],
    },
  ];
}

function makeProfiles() {
  return new Map([
    ["opencode2", resolveProviderFailoverProfile(undefined, "opencode2")],
    ["antigravity", resolveProviderFailoverProfile(undefined, "antigravity")],
  ]);
}

describe("CapabilityDispatchResolver, ACP probe caps & repeated 429 escalation (TDD)", () => {
  let tmpRoot: string;
  let db: ReturnType<typeof openDatabase>;
  let cooldowns: QuotaCooldownRegistry;
  let resolver: CapabilityDispatchResolver;

  beforeEach(() => {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-cap-resolver-"));
    db = openDatabase(path.join(tmpRoot, "data"));
    runMigrations(db);
    cooldowns = new QuotaCooldownRegistry(db);
    resolver = new CapabilityDispatchResolver(cooldowns);
  });

  afterEach(() => {
    if (db?.open) db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("propagates supportsImagePrompt, provider capabilities and model probedCapabilities in AcpProviderRegistry.probeOne", async () => {
    const mockScript = path.join(tmpRoot, "probe-caps-acp.cjs");
    fs.writeFileSync(
      mockScript,
      `
let buf = "";
function send(obj) { process.stdout.write(JSON.stringify(obj) + "\\n"); }
process.stdin.on("data", (chunk) => {
  buf += chunk.toString();
  for (;;) {
    const idx = buf.indexOf("\\n");
    if (idx === -1) break;
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          protocolVersion: 1,
          agentCapabilities: {
            mcpCapabilities: { http: true },
            promptCapabilities: { image: true },
            imageGeneration: true
          },
          agentInfo: { name: "CapACP", version: "3.0.0" }
        }
      });
    } else if (msg.method === "session/new") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          sessionId: "s-1",
          configOptions: [
            {
              id: "model",
              category: "model",
              currentValue: "acme/vision-x",
              options: [{ value: "acme/vision-x", name: "Vision X" }]
            },
            {
              id: "thought_level",
              category: "thought_level",
              currentValue: "medium",
              options: [
                { value: "low", name: "Low" },
                { value: "medium", name: "Medium" },
                { value: "high", name: "High" }
              ]
            }
          ],
          models: {
            currentModelId: "acme/vision-x",
            availableModels: [
              {
                modelId: "acme/vision-x",
                name: "Vision X",
                modalities: { input: ["text", "image"], output: ["text"] },
                contextWindow: 256000
              }
            ]
          }
        }
      });
    } else if (msg.method === "session/close") {
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
    }
  }
});
`,
      "utf8",
    );

    const registry = new AcpProviderRegistry({ skipDefaultBuiltins: true });
    registry.registerProvider({
      id: "cap-cli",
      displayName: "Cap CLI",
      command: process.execPath,
      args: [mockScript],
      preferredMcpTransport: "http",
    });

    const list = await registry.discoverAll({ forceRefresh: true });
    expect(list).toHaveLength(1);
    const prov = list[0]!;
    expect(prov.available).toBe(true);
    expect(prov.supportsImagePrompt).toBe(true);
    expect(prov.capabilities).toEqual(
      expect.arrayContaining([
        "workspace_edit",
        "mcp_tools",
        "acp_image_input",
        "effort_control",
        "native_image_gen",
      ]),
    );
    expect(prov.models?.[0]?.probedCapabilities).toEqual(
      expect.arrayContaining(["vision", "long_context"]),
    );
    expect(prov.models?.[0]?.contextWindowK).toBe(256);
    expect(prov.models?.[0]?.supportedEfforts?.map((e) => e.value)).toEqual([
      "low",
      "medium",
      "high",
    ]);

    expect(
      deriveProviderCapabilities({
        id: "no-img",
        supportsHttpMcp: false,
        supportsStdioMcp: true,
        supportsImagePrompt: false,
      }),
    ).not.toContain("acp_image_input");
  });

  it("auto-adds vision for image-bearing tasks, skips text-only models, and stops strictly when all vision pools are exhausted", () => {
    const providers = makeProviders();
    const env = {
      providers,
      profilesByProvider: makeProfiles(),
      cooldowns,
      policy: { ...DEFAULT_MODEL_FALLBACK_POLICY },
      capabilityPools: normalizeCapabilityPoolsConfig({
        "coding:medium": [
          { providerId: "opencode2", modelId: "opencode-go/deepseek-v3" },
          { providerId: "opencode2", modelId: "opencode-go/claude-sonnet-4" },
        ],
      }),
      activityRouting: normalizeActivityRoutingConfig({}),
      catalogOverrides: {},
    };

    const decision = resolver.resolve(
      {
        activity: "code_build",
        phase: "initial",
        contextHints: { hasImages: true },
      },
      env,
    );
    expect(decision.resolved).toBe(true);
    expect(decision.effectiveRequirement.requiredCapabilities).toContain("vision");
    expect(decision.selected?.providerId).toBe("opencode2");
    expect(decision.selected?.modelId).toBe("opencode-go/claude-sonnet-4");
    expect(decision.skippedCandidates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          modelId: "opencode-go/deepseek-v3",
          reason: "missing_model_capability",
        }),
      ]),
    );

    // Exhaust ALL vision-capable pools -> strict stop (Owner Default #6)
    cooldowns.markPoolExhausted({ providerId: "opencode2", poolId: "google-ai-plan", lastError: "quota" });
    cooldowns.markPoolExhausted({ providerId: "opencode2", poolId: "opencode-go", lastError: "quota" });
    cooldowns.markPoolExhausted({ providerId: "antigravity", poolId: "gemini", lastError: "quota" });
    cooldowns.markPoolExhausted({ providerId: "antigravity", poolId: "3p", lastError: "quota" });

    const stopped = resolver.resolve(
      {
        activity: "dispatch_coordinate",
        phase: "initial",
        contextHints: { hasImages: true },
      },
      env,
    );
    expect(stopped.resolved).toBe(false);
    expect(stopped.selectionSource).toBe("stopped_no_qualified");
    expect(stopped.reasonSummary).toContain("vision");
    expect(stopped.reasonSummary).toContain("未静默");

    // Manual opt-in allowTextFallbackForImages works cleanly when a non-cooled text pool exists
    cooldowns.clearCooldown("opencode2:opencode-go");
    const envWithOnlyText = {
      ...env,
      providers: [
        {
          ...providers[0]!,
          models: [{ id: "opencode-go/deepseek-v3", name: "DeepSeek V3" }],
        },
      ],
    };
    const strictOnlyText = resolver.resolve(
      {
        activity: "dispatch_coordinate",
        phase: "initial",
        contextHints: { hasImages: true },
      },
      envWithOnlyText,
    );
    expect(strictOnlyText.resolved).toBe(false);

    const optInFallback = resolver.resolve(
      {
        activity: "dispatch_coordinate",
        phase: "initial",
        contextHints: { hasImages: true },
        allowTextFallbackForImages: true,
      },
      envWithOnlyText,
    );
    expect(optInFallback.resolved).toBe(true);
    expect(optInFallback.selected?.modelId).toBe("opencode-go/deepseek-v3");
  });

  it("handles image_generation strictly for both native model and CLI native_image_gen tool, never falling back to text-only", () => {
    const providers = makeProviders();
    const env = {
      providers,
      profilesByProvider: makeProfiles(),
      cooldowns,
      policy: { ...DEFAULT_MODEL_FALLBACK_POLICY },
      capabilityPools: normalizeCapabilityPoolsConfig({}),
      activityRouting: normalizeActivityRoutingConfig({}),
      catalogOverrides: {},
    };

    const nativePick = resolver.resolve(
      { activity: "image_create", phase: "initial" },
      env,
    );
    expect(nativePick.resolved).toBe(true);
    expect(nativePick.selected?.modelId).toBe("opencode-go/gpt-image-1");
    expect(nativePick.selected?.viaImageTool).toBe(false);
    expect(nativePick.skippedCandidates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          modelId: "opencode-go/claude-sonnet-4",
          reason: "missing_model_capability",
        }),
      ]),
    );

    // Provider with native_image_gen CLI tool
    const cliToolDecision = resolver.resolve(
      { activity: "image_create", phase: "initial" },
      {
        ...env,
        providers: [
          {
            ...providers[1]!,
            capabilities: [...(providers[1]!.capabilities ?? []), "native_image_gen"],
          },
        ],
      },
    );
    expect(cliToolDecision.resolved).toBe(true);
    expect(cliToolDecision.selected?.providerId).toBe("antigravity");
    expect(cliToolDecision.selected?.viaImageTool).toBe(true);

    // No image model and no native_image_gen tool -> explicit stop
    const noImage = resolver.resolve(
      { activity: "image_create", phase: "initial" },
      { ...env, providers: [providers[1]!] },
    );
    expect(noImage.resolved).toBe(false);
    expect(noImage.selectionSource).toBe("stopped_no_qualified");
    expect(noImage.reasonSummary).toContain("image_generation");
  });

  it("enforces strict floor (blocking free & low), bypasses fixed preferredTarget on retry_escalate, and respects upward tier borrow", () => {
    const providers = makeProviders();
    const env = {
      providers,
      profilesByProvider: makeProfiles(),
      cooldowns,
      policy: { ...DEFAULT_MODEL_FALLBACK_POLICY, strictCapabilityFloor: true, allowUpwardTierBorrow: true },
      capabilityPools: normalizeCapabilityPoolsConfig({
        "coding:medium": [
          { providerId: "opencode2", modelId: "opencode/minimax-m2.5-free" },
          { providerId: "opencode2", modelId: "opencode-go/glm-5.3-flash" },
          { providerId: "opencode2", modelId: "opencode-go/claude-sonnet-4" },
        ],
        "reasoning:high": [
          { providerId: "antigravity", modelId: "gemini-4-neon", effort: "high" },
          { providerId: "antigravity", modelId: "claude-opus-5", effort: "high" },
        ],
      }),
      activityRouting: normalizeActivityRoutingConfig({
        code_build: {
          enabled: true,
          defaultDifficulty: "medium",
          preferredTarget: {
            providerId: "opencode2",
            modelId: "opencode-go/claude-sonnet-4",
            effort: "medium",
          },
        },
      }),
      catalogOverrides: {},
    };

    // Initial uses activity preferred target
    const initial = resolver.resolve({ activity: "code_build", phase: "initial" }, env);
    expect(initial.resolved).toBe(true);
    expect(initial.selectionSource).toBe("activity_preferred");
    expect(initial.selected?.modelId).toBe("opencode-go/claude-sonnet-4");

    // retry_escalate bypasses fixed preferredTarget -> climbs to high tier!
    const escalated = resolver.resolve(
      {
        activity: "code_build",
        phase: "retry_escalate",
        currentTarget: {
          providerId: "opencode2",
          modelId: "opencode-go/claude-sonnet-4",
          effort: "medium",
        },
      },
      env,
    );
    expect(escalated.resolved).toBe(true);
    expect(escalated.effectiveRequirement.difficulty).toBe("high");
    expect(escalated.effectiveRequirement.minTier).toBe("high");
    expect(escalated.selected?.effectiveTier).toBe("high");
    expect(escalated.selected?.modelId).not.toBe("opencode-go/claude-sonnet-4");
    expect(escalated.selected?.providerId).toBe("antigravity");

    // Upward borrow: cool opencode-go (medium), only high-tier healthy left
    cooldowns.markPoolExhausted({ providerId: "opencode2", poolId: "opencode-go", lastError: "exhausted" });
    const mediumOnlyProviders: DiscoveredProviderInfo[] = [
      {
        ...providers[1]!,
        models: [
          { id: "gemini-4-neon", name: "Gemini 4 Neon" },
          { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
        ],
      },
    ];
    const borrowAllowed = resolver.resolve(
      { activity: "code_build", phase: "quota_failover" },
      { ...env, providers: mediumOnlyProviders, policy: { ...env.policy, allowUpwardTierBorrow: true } },
    );
    expect(borrowAllowed.resolved).toBe(true);
    expect(borrowAllowed.selectionSource).toBe("tier_upward_borrow");
    expect(borrowAllowed.selected?.modelId).toBe("gemini-4-neon");
    expect(borrowAllowed.skippedCandidates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          modelId: "gemini-4-hydrogen",
          reason: "below_tier_floor",
        }),
      ]),
    );

    const borrowBlocked = resolver.resolve(
      { activity: "code_build", phase: "quota_failover" },
      {
        ...env,
        providers: mediumOnlyProviders,
        policy: { ...env.policy, allowUpwardTierBorrow: false },
      },
    );
    expect(borrowBlocked.resolved).toBe(false);
    expect(borrowBlocked.selectionSource).toBe("stopped_no_qualified");

    // Strict floor blocks free & low even in initial ladder
    cooldowns.clearCooldown("opencode2:opencode-go");
    const fromLadder = resolver.resolve(
      { activity: "code_build", phase: "initial" },
      { ...env, activityRouting: normalizeActivityRoutingConfig({}) },
    );
    expect(fromLadder.resolved).toBe(true);
    expect(fromLadder.selected?.modelId).toBe("opencode-go/claude-sonnet-4");
    expect(fromLadder.skippedCandidates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          modelId: "opencode/minimax-m2.5-free",
          reason: "free_tier_blocked",
        }),
        expect.objectContaining({
          modelId: "opencode-go/glm-5.3-flash",
          reason: "below_tier_floor",
        }),
      ]),
    );
  });

  it("handles heterogeneous visual review, budget_exceeded, visitedPools, and F1/F2 quota failover priority", () => {
    const providers = makeProviders();
    providers[0]!.models!.push({
      id: "partner/gemini-4-neon",
      name: "Partner Neon",
    });

    const env = {
      providers,
      profilesByProvider: makeProfiles(),
      cooldowns,
      policy: { ...DEFAULT_MODEL_FALLBACK_POLICY },
      capabilityPools: normalizeCapabilityPoolsConfig({}),
      activityRouting: normalizeActivityRoutingConfig({}),
      catalogOverrides: {},
    };

    // F1: same CLI same canonical model in another healthy pool
    cooldowns.markPoolExhausted({ providerId: "opencode2", poolId: "google-ai-plan", lastError: "quota" });
    const f1 = resolver.resolve(
      {
        activity: "explore_decide",
        phase: "quota_failover",
        currentTarget: { providerId: "opencode2", modelId: "google-ai-plan/gemini-4-neon" },
      },
      env,
    );
    expect(f1.resolved).toBe(true);
    expect(f1.selectionSource).toBe("same_cli_same_model_pool");
    expect(f1.selected?.modelId).toBe("partner/gemini-4-neon");
    expect(f1.selected?.switchMode).toBe("same_cli_hot_switch");

    // F2: cool partner pool -> cross CLI same model
    cooldowns.markPoolExhausted({ providerId: "opencode2", poolId: "partner", lastError: "quota" });
    const f2 = resolver.resolve(
      {
        activity: "explore_decide",
        phase: "quota_failover",
        currentTarget: { providerId: "opencode2", modelId: "google-ai-plan/gemini-4-neon" },
        visitedPools: new Set(["opencode2:google-ai-plan", "opencode2:partner"]),
      },
      env,
    );
    expect(f2.resolved).toBe(true);
    expect(f2.selectionSource).toBe("cross_cli_same_model");
    expect(f2.selected?.providerId).toBe("antigravity");
    expect(f2.selected?.modelId).toBe("gemini-4-neon");
    expect(f2.selected?.switchMode).toBe("cross_cli_handoff");

    // Heterogeneous visual review skips same CLI, same family, AND text-only deepseek-r1
    const review = resolver.resolve(
      {
        activity: "verify_review",
        difficulty: "high",
        phase: "initial",
        contextHints: {
          hasImages: true,
          heterogeneousFrom: {
            providerId: "opencode2",
            modelId: "google-ai-plan/gemini-4-neon",
          },
        },
      },
      {
        providers,
        profilesByProvider: makeProfiles(),
        cooldowns,
        policy: { ...DEFAULT_MODEL_FALLBACK_POLICY },
        capabilityPools: normalizeCapabilityPoolsConfig({}),
        activityRouting: normalizeActivityRoutingConfig({}),
        catalogOverrides: {},
      },
    );
    expect(review.resolved).toBe(true);
    expect(review.selected?.providerId).toBe("antigravity");
    expect(review.selected?.modelId).toBe("claude-opus-5");
    expect(review.fallbackPreview).toBeDefined();
    expect(review.reasonSummary.length).toBeGreaterThan(0);

    // Daily budget exceeded stops resolution with budget_exceeded skip reasons
    const budgeted = resolver.resolve(
      { activity: "code_build", phase: "initial" },
      { ...env, dailyBudgetExceeded: true },
    );
    expect(budgeted.resolved).toBe(false);
    expect(budgeted.skippedCandidates.every((s) => s.reason === "budget_exceeded")).toBe(true);

    // Usage summary safety buffer skips low remaining pool
    const usageSummary: SubscriptionUsageSummary = {
      generatedAt: Date.now(),
      dailyBudgetUsd: 0,
      overall: {
        level: "critical",
        label: "接近上限",
        ratio: 0.98,
        percent: 98,
        enabledCount: 1,
        measurableCount: 1,
        unavailableCount: 0,
        bottleneckId: "antigravity",
        bottleneckName: "Antigravity ACP",
        totalTodayRuns: 1,
        totalActiveRuns: 0,
        totalTodayTokens: 100,
        totalTodayCostUsd: 0,
      },
      items: [
        {
          id: "antigravity",
          providerId: "antigravity",
          displayName: "Antigravity ACP",
          planLabel: "Agy",
          kind: "provider",
          enabled: true,
          available: true,
          roles: ["worker"],
          activeModel: "gemini-4-neon",
          modelsCount: 3,
          version: "1.5",
          quota: {
            availability: "available",
            source: "cli_probe",
            unit: "percent",
            used: 98,
            limit: 100,
            remaining: 2,
            ratio: 0.98,
            percent: 98,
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
                usedPercent: 98,
                remainingPercent: 2,
                level: "critical",
                levelLabel: "接近上限",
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
    const bufResult = resolver.resolve(
      { activity: "explore_decide", phase: "initial" },
      { ...env, usageSummary },
    );
    expect(bufResult.resolved).toBe(true);
    expect(bufResult.skippedCandidates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          providerId: "antigravity",
          modelId: "gemini-4-neon",
          reason: "pool_cooldown",
        }),
      ]),
    );

    // Effective model catalog builder respects disabled overrides
    const cat = buildEffectiveModelCatalog({
      providers,
      profilesByProvider: makeProfiles(),
      catalogOverrides: {
        "antigravity::claude-opus-5": { enabled: false },
      },
    });
    const opus = cat.models.find(
      (m) => m.providerId === "antigravity" && m.modelId === "claude-opus-5",
    );
    expect(opus?.enabled).toBe(false);
  });

  it("escalates repeated 429 rate-limit hits (2+ within 2m) to failover_quota with 5m cooldown while keeping 1st burst transient", async () => {
    const msg = "HTTP 429 rate limit exceeded, retry after 2s";
    expect(isRateLimitError(msg)).toBe(true);
    // Keep classifyFailure contract for existing unit tests
    expect(classifyFailure(msg)).toBe("transient_network");

    const tracker = new RecoveryTracker();
    const probe = { check: async () => ({ reachable: true }) };
    const t0 = 1_000_000;

    const first = await evaluateRecoveryDecision({
      key: "tkt-rl-1",
      rateLimitKey: "opencode2:opencode-go",
      errorMessage: msg,
      tracker,
      connectivityProbe: probe,
      maxAutoHealRounds: 2,
      now: t0,
    });
    expect(first.action).toBe("wait_network");

    const second = await evaluateRecoveryDecision({
      key: "tkt-rl-1",
      rateLimitKey: "opencode2:opencode-go",
      errorMessage: msg,
      tracker,
      connectivityProbe: probe,
      maxAutoHealRounds: 2,
      now: t0 + 30_000,
    });
    expect(second.action).toBe("failover_quota");
    if (second.action === "failover_quota") {
      expect(second.resetHint).toBe("rate_limit_429");
      expect(second.suggestedCooldownMs).toBe(5 * 60_000);
    }

    // Outside 2m window resets counter back to transient wait_network
    const third = await evaluateRecoveryDecision({
      key: "tkt-rl-2",
      rateLimitKey: "opencode2:google-ai-plan",
      errorMessage: msg,
      tracker,
      connectivityProbe: probe,
      maxAutoHealRounds: 2,
      now: t0,
    });
    expect(third.action).toBe("wait_network");
    const fourth = await evaluateRecoveryDecision({
      key: "tkt-rl-2",
      rateLimitKey: "opencode2:google-ai-plan",
      errorMessage: msg,
      tracker,
      connectivityProbe: probe,
      maxAutoHealRounds: 2,
      now: t0 + 180_000,
    });
    expect(fourth.action).toBe("wait_network");
  });

  it("allows same-canonical cross-CLI quota failover for low-tier models while blocking non-same-model below-floor and free models", () => {
    const flow29Providers: DiscoveredProviderInfo[] = [
      {
        id: "opencode2",
        displayName: "OpenCode ACP",
        available: true,
        resolvedPath: "/usr/local/bin/opencode",
        version: "2.5.1",
        supportsHttpMcp: true,
        supportsStdioMcp: true,
        supportsImagePrompt: true,
        capabilities: ["workspace_edit", "mcp_tools", "acp_image_input"],
        defaultModelId: "google-ai-plan/gemini-4-hydrogen",
        models: [
          {
            id: "google-ai-plan/gemini-4-hydrogen",
            name: "Gemini 4 Hydrogen",
          },
          {
            id: "opencode-go/qwen3.8-max",
            name: "Qwen 3.8 Max",
          },
          {
            id: "opencode-go/gemini-4-flash",
            name: "Gemini 4 Flash",
          },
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
        supportsImagePrompt: true,
        capabilities: ["workspace_edit", "mcp_tools", "acp_image_input"],
        defaultModelId: "gemini-4-neon",
        models: [
          { id: "gemini-4-neon", name: "Gemini 4 Neon" },
          { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
          { id: "gemini-4-hydrogen-free", name: "Gemini 4 Hydrogen Free" },
        ],
      },
    ];

    cooldowns.markPoolExhausted({
      providerId: "opencode2",
      poolId: "google-ai-plan",
      lastError: "monthly Google AI Ultra quota reached",
    });

    const decision = resolver.resolve(
      {
        activity: "dispatch_coordinate",
        difficulty: "medium",
        phase: "quota_failover",
        currentTarget: {
          providerId: "opencode2",
          modelId: "google-ai-plan/gemini-4-hydrogen",
        },
        visitedPools: new Set(["opencode2:google-ai-plan"]),
      },
      {
        providers: flow29Providers,
        profilesByProvider: makeProfiles(),
        cooldowns,
        policy: { ...DEFAULT_MODEL_FALLBACK_POLICY },
        capabilityPools: normalizeCapabilityPoolsConfig({}),
        activityRouting: normalizeActivityRoutingConfig({}),
        catalogOverrides: {},
      },
    );

    expect(decision.resolved).toBe(true);
    expect(decision.selectionSource).toBe("cross_cli_same_model");
    expect(decision.selected?.providerId).toBe("antigravity");
    expect(decision.selected?.modelId).toBe("gemini-4-hydrogen");
    // Same-canonical match must NOT be reported as skipped when chosen
    expect(
      decision.skippedCandidates.some(
        (s) =>
          s.providerId === "antigravity" && s.modelId === "gemini-4-hydrogen",
      ),
    ).toBe(false);
    // Non-same-model low-tier remains blocked by below_tier_floor; free model blocked by free_tier_blocked
    expect(decision.skippedCandidates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          providerId: "opencode2",
          modelId: "opencode-go/gemini-4-flash",
          reason: "below_tier_floor",
        }),
        expect.objectContaining({
          providerId: "antigravity",
          modelId: "gemini-4-hydrogen-free",
          reason: "free_tier_blocked",
        }),
      ]),
    );

    // Even when primary canonical matches a free model, free_tier_blocked still wins when strict floor is on
    const freeOnlyDecision = resolver.resolve(
      {
        activity: "dispatch_coordinate",
        difficulty: "medium",
        phase: "quota_failover",
        currentTarget: {
          providerId: "opencode2",
          modelId: "opencode-go/gemini-4-hydrogen-free",
        },
        visitedPools: new Set(["opencode2:google-ai-plan", "opencode2:opencode-go"]),
      },
      {
        providers: [
          {
            ...flow29Providers[1]!,
            models: [{ id: "gemini-4-hydrogen-free", name: "Gemini 4 Hydrogen Free" }],
          },
        ],
        profilesByProvider: makeProfiles(),
        cooldowns,
        policy: { ...DEFAULT_MODEL_FALLBACK_POLICY, strictCapabilityFloor: true },
        capabilityPools: normalizeCapabilityPoolsConfig({}),
        activityRouting: normalizeActivityRoutingConfig({}),
        catalogOverrides: {},
      },
    );
    expect(freeOnlyDecision.resolved).toBe(false);
    expect(freeOnlyDecision.skippedCandidates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          providerId: "antigravity",
          modelId: "gemini-4-hydrogen-free",
          reason: "free_tier_blocked",
        }),
      ]),
    );
  });

  it("Phase 4: manages ImageGenCapabilityRegistry union, plugin disable/cooldown failover, native vs cli_tool metadata, and execution contract", () => {
    const baseProviders = makeProviders();
    const igRegistry = new ImageGenCapabilityRegistry();
    let pluginEnabled = true;
    igRegistry.register({
      id: "plugin:mock-flow:image_gen",
      label: "Mock Flow 生图工具",
      kind: "plugin_mcp",
      providerIds: ["antigravity"],
      isAvailable: () => pluginEnabled,
      getExecutionHint: () => "调用 mock_flow_generate 生成 PNG 并落盘。",
    });

    const cat = buildEffectiveModelCatalog({
      providers: baseProviders,
      profilesByProvider: makeProfiles(),
      imageGenRegistry: igRegistry,
    });
    expect(cat.imageGenSources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "plugin:mock-flow:image_gen",
          available: true,
          kind: "plugin_mcp",
        }),
      ]),
    );
    const agyProv = cat.providers.find((p) => p.id === "antigravity");
    expect(agyProv?.capabilities).toContain("native_image_gen");
    expect(agyProv?.imageGenSources?.some((s) => s.label === "Mock Flow 生图工具")).toBe(true);
    expect(
      cat.models.find((m) => m.providerId === "antigravity" && m.modelId === "gemini-4-neon")
        ?.effectiveImageGen,
    ).toBe("cli_tool");
    expect(
      cat.models.find((m) => m.providerId === "opencode2" && m.modelId === "opencode-go/gpt-image-1")
        ?.effectiveImageGen,
    ).toBe("native_model");

    // 1. Native image model selected with imageGenVia="native_model"
    const nativeDec = resolver.resolve(
      { activity: "image_create", phase: "initial" },
      {
        providers: baseProviders,
        profilesByProvider: makeProfiles(),
        cooldowns,
        policy: { ...DEFAULT_MODEL_FALLBACK_POLICY },
        capabilityPools: normalizeCapabilityPoolsConfig({}),
        activityRouting: normalizeActivityRoutingConfig({}),
        catalogOverrides: {},
        imageGenRegistry: igRegistry,
      },
    );
    expect(nativeDec.resolved).toBe(true);
    expect(nativeDec.selected?.modelId).toBe("opencode-go/gpt-image-1");
    expect(nativeDec.selected?.viaImageTool).toBe(false);
    expect(nativeDec.selected?.imageGenVia).toBe("native_model");
    expect(nativeDec.selected?.imageGenSource).toBe("原生生图模型");

    // 2. retry_escalate on image_create keeps dedicated medium native image model eligible
    const retryNative = resolver.resolve(
      {
        activity: "image_create",
        phase: "retry_escalate",
        currentTarget: {
          providerId: "opencode2",
          modelId: "opencode-go/gpt-image-1",
        },
      },
      {
        providers: baseProviders,
        profilesByProvider: makeProfiles(),
        cooldowns,
        policy: { ...DEFAULT_MODEL_FALLBACK_POLICY },
        capabilityPools: normalizeCapabilityPoolsConfig({}),
        activityRouting: normalizeActivityRoutingConfig({}),
        catalogOverrides: {},
        imageGenRegistry: igRegistry,
      },
    );
    expect(retryNative.resolved).toBe(true);
    expect(retryNative.selected?.imageGenVia).toMatch(/native_model|cli_tool/);

    // 3. Cool opencode-go pool -> fails over cleanly to CLI tool provider with imageGenVia="cli_tool"
    cooldowns.markPoolExhausted({
      providerId: "opencode2",
      poolId: "opencode-go",
      lastError: "image quota exhausted",
    });
    const cliDec = resolver.resolve(
      {
        activity: "image_create",
        phase: "quota_failover",
        currentTarget: {
          providerId: "opencode2",
          modelId: "opencode-go/gpt-image-1",
        },
      },
      {
        providers: baseProviders,
        profilesByProvider: makeProfiles(),
        cooldowns,
        policy: { ...DEFAULT_MODEL_FALLBACK_POLICY },
        capabilityPools: normalizeCapabilityPoolsConfig({}),
        activityRouting: normalizeActivityRoutingConfig({}),
        catalogOverrides: {},
        imageGenRegistry: igRegistry,
      },
    );
    expect(cliDec.resolved).toBe(true);
    expect(cliDec.selected?.providerId).toBe("antigravity");
    expect(cliDec.selected?.viaImageTool).toBe(true);
    expect(cliDec.selected?.imageGenVia).toBe("cli_tool");
    expect(cliDec.selected?.imageGenSource).toBe("Mock Flow 生图工具");

    // Execution contract prompt
    const contract = buildImageGenExecutionContractPrompt({
      activityId: "image_create",
      providerId: "antigravity",
      modelId: cliDec.selected!.modelId,
      decision: cliDec,
      activeSources: igRegistry.listActiveSourcesForProvider("antigravity"),
      executionHints: igRegistry.getExecutionHintsForProvider("antigravity", cliDec.selected!.modelId),
    });
    expect(contract).toContain("图像生成执行契约");
    expect(contract).toContain("via=`cli_tool`");
    expect(contract).toContain("mock_flow_generate");
    expect(
      buildImageGenExecutionContractPrompt({
        activityId: "code_build",
        providerId: "antigravity",
        modelId: "gemini-4-neon",
      }),
    ).toBe("");

    // 4. Disable plugin -> explicit stopped_no_qualified with Chinese reason counting disabled/cooled
    pluginEnabled = false;
    const stoppedDec = resolver.resolve(
      { activity: "image_create", phase: "initial" },
      {
        providers: baseProviders,
        profilesByProvider: makeProfiles(),
        cooldowns,
        policy: { ...DEFAULT_MODEL_FALLBACK_POLICY },
        capabilityPools: normalizeCapabilityPoolsConfig({}),
        activityRouting: normalizeActivityRoutingConfig({}),
        catalogOverrides: {
          "opencode2::opencode-go/gpt-image-1": { enabled: false },
        },
        imageGenRegistry: igRegistry,
      },
    );
    expect(stoppedDec.resolved).toBe(false);
    expect(stoppedDec.selectionSource).toBe("stopped_no_qualified");
    expect(stoppedDec.reasonSummary).toContain("已禁用模型");
    expect(stoppedDec.reasonSummary).toContain("未静默回退到纯文本模型");
  });

  it("Phase 4: supports built-in antigravity native_image_gen descriptor and AcpProviderRegistry discovery hooks", async () => {
    const defaultRegistry = new AcpProviderRegistry();
    expect(defaultRegistry.getProvider("antigravity")?.supportsNativeImageGen).toBe(true);

    const mockBin = path.join(tmpRoot, "mock-hook-acp.cjs");
    fs.writeFileSync(
      mockBin,
      `
let buf = "";
function send(obj) { process.stdout.write(JSON.stringify(obj) + "\\n"); }
process.stdin.on("data", (chunk) => {
  buf += chunk.toString();
  for (;;) {
    const idx = buf.indexOf("\\n");
    if (idx === -1) break;
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          protocolVersion: 1,
          agentCapabilities: {
            mcpCapabilities: { http: false },
            promptCapabilities: { image: true },
            tools: { generateImage: true }
          },
          agentInfo: { name: "HookACP", version: "1.0.0" }
        }
      });
    } else if (msg.method === "session/new") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: { sessionId: "s-hook", configOptions: [] }
      });
    } else if (msg.method === "session/close") {
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
    }
  }
});
`,
      "utf8",
    );

    const hookRegistry = new AcpProviderRegistry({ skipDefaultBuiltins: true });
    hookRegistry.registerProvider({
      id: "hook-cli",
      displayName: "Hook CLI",
      command: process.execPath,
      args: [mockBin],
    });
    const dispose = hookRegistry.registerCapabilityDiscoveryHook(({ descriptor }) => {
      if (descriptor.id === "hook-cli") {
        return ["multi_pool_quota"];
      }
      return undefined;
    });
    const discovered = await hookRegistry.discoverAll({ forceRefresh: true });
    expect(discovered[0]?.capabilities).toEqual(
      expect.arrayContaining(["native_image_gen", "acp_image_input", "multi_pool_quota"]),
    );
    dispose();
  });

  it("Phase 4: enforces visual-review-attachments safety guards, screenshot heuristics, and non-visual isolation", () => {
    const tinyPng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64",
    );
    const ws = path.join(tmpRoot, "ws");
    const outside = path.join(tmpRoot, "outside");
    fs.mkdirSync(path.join(ws, "artifacts"), { recursive: true });
    fs.mkdirSync(path.join(ws, "fixtures"), { recursive: true });
    fs.mkdirSync(outside, { recursive: true });

    const shotFile = path.join(ws, "artifacts", "ui-preview.png");
    const fakePngFile = path.join(ws, "artifacts", "fake.png");
    const outsideFile = path.join(outside, "secret.png");
    const symlinkFile = path.join(ws, "artifacts", "escape.png");
    fs.writeFileSync(shotFile, tinyPng);
    fs.writeFileSync(fakePngFile, Buffer.from("not-an-image"));
    fs.writeFileSync(outsideFile, tinyPng);
    fs.symlinkSync(outsideFile, symlinkFile);

    expect(isVisualScreenshotArtifactPath("artifacts/ui-preview.png")).toBe(true);
    expect(isVisualScreenshotArtifactPath("fixtures/sample.png")).toBe(false);
    expect(isVisualScreenshotArtifactPath("src/index.ts")).toBe(false);

    expect(
      loadPromptImageFromLocalFile(shotFile, { allowedRoots: [ws] })?.mimeType,
    ).toBe("image/png");
    expect(
      loadPromptImageFromLocalFile(fakePngFile, { allowedRoots: [ws] }),
    ).toBeNull();
    expect(
      loadPromptImageFromLocalFile(outsideFile, { allowedRoots: [ws] }),
    ).toBeNull();
    expect(
      loadPromptImageFromLocalFile(symlinkFile, { allowedRoots: [ws] }),
    ).toBeNull();

    const cfg = loadServerConfig({
      STUDIO_DATA_DIR: path.join(tmpRoot, "data"),
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "test-password-123",
      STUDIO_TOKEN_SECRET: "cap-int-secret-0123456789abcdef",
    });
    const attSvc = new DispatchAttachmentService(db, cfg);

    // Non-visual review produces zero images and isVisualReview=false
    const nonVisual = collectReviewVisualAttachments({
      db,
      attachments: attSvc,
      ticket: {
        id: "tkt-code",
        projectId: "proj-1",
        activityId: "code_build",
        taskType: "coding",
      },
      ticketTriggerIds: [],
      worktreeCwd: ws,
      projectRoot: ws,
    });
    expect(nonVisual.images).toEqual([]);
    expect(nonVisual.hasImages).toBe(false);
    expect(nonVisual.isVisualReview).toBe(false);

    // Non-visual consult with code focusFiles produces zero images
    const nonVisualConsult = collectConsultVisualAttachments({
      db,
      attachments: attSvc,
      ticket: { id: "tkt-code", projectId: "proj-1" },
      ticketTriggerIds: [],
      worktreeCwd: ws,
      projectRoot: ws,
      focusFiles: ["src/app.ts"],
    });
    expect(nonVisualConsult.images).toEqual([]);
    expect(nonVisualConsult.hasImages).toBe(false);
  });
});
