import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_MODEL_FALLBACK_POLICY,
  normalizeActivityRoutingConfig,
  normalizeCapabilityPoolsConfig,
  type ModelPoolConfig,
  type SubscriptionUsageSummary,
} from "@gamestudio/protocol";
import { openDatabase, runMigrations } from "../src/db/database.js";
import {
  annotateProviderModelsAuthStatus,
  deriveProviderCapabilities,
  normalizeProbedModelCapabilityToken,
  resolveProviderFailoverProfile,
} from "../src/scheduling/acp-provider-registry.js";
import {
  CapabilityDispatchResolver,
  computePoolBufferExhaustedKeys,
  resolveEffectiveDispatchSettings,
} from "../src/scheduling/capability-dispatch.js";
import {
  ImageGenCapabilityRegistry,
  buildVideoGenExecutionContractPrompt,
} from "../src/scheduling/image-gen-providers.js";
import { QuotaCooldownRegistry } from "../src/scheduling/model-failover.js";
import type { DiscoveredProviderInfo } from "../src/scheduling/runtime-driver.js";
import { resolveWorkerRouting } from "../src/services/routing-and-skills-service.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

function makeProviders(): DiscoveredProviderInfo[] {
  return [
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
      defaultModelId: "gemini-2.5-pro",
      models: [
        {
          id: "gemini-2.5-pro",
          name: "Gemini 2.5 Pro",
          defaultEffort: "medium",
          supportedEfforts: [
            { value: "low", name: "Low" },
            { value: "medium", name: "Medium" },
            { value: "high", name: "High" },
          ],
        },
        {
          id: "claude-opus-4",
          name: "Claude Opus 4",
          defaultEffort: "high",
          supportedEfforts: [
            { value: "medium", name: "Medium" },
            { value: "high", name: "High" },
          ],
        },
      ],
    },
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
      defaultModelId: "opencode-go/deepseek-flash",
      models: [
        {
          id: "opencode-go/deepseek-flash",
          name: "DeepSeek Flash",
        },
        {
          id: "google-ai-plan/gemini-2.5-pro",
          name: "Gemini 2.5 Pro",
        },
        {
          id: "opencode/big-pickle",
          name: "Big Pickle Free",
        },
      ],
    },
  ];
}

describe("Phase 2A: ACP video/auth probing, video contract & matrix resolver", () => {
  let tmpRoot: string;
  let db: ReturnType<typeof openDatabase>;
  let cooldowns: QuotaCooldownRegistry;
  let resolver: CapabilityDispatchResolver;

  beforeEach(() => {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-matrix-res-"));
    db = openDatabase(path.join(tmpRoot, "data"));
    runMigrations(db);
    cooldowns = new QuotaCooldownRegistry(db);
    resolver = new CapabilityDispatchResolver(cooldowns);
  });

  afterEach(() => {
    if (db?.open) db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("normalizes video probe tokens, emits native_video_gen & annotates authStatus cleanly", () => {
    for (const token of ["video", "video_gen", "video_generation", "video-generation"]) {
      expect(normalizeProbedModelCapabilityToken(token)).toBe("video_generation");
    }

    const caps = deriveProviderCapabilities({
      id: "antigravity",
      supportsHttpMcp: false,
      supportsStdioMcp: true,
      supportsNativeVideoGen: true,
    });
    expect(caps).toContain("native_video_gen");

    const opencodeModels = annotateProviderModelsAuthStatus(
      "opencode2",
      [
        { id: "opencode-go/deepseek-flash", name: "DS" },
        { id: "google-ai-plan/gemini-2.5-pro", name: "Gem" },
        { id: "opencode/big-pickle", name: "Free" },
      ],
      {
        providerId: "opencode2",
        authenticatedProviders: new Set(["opencode-go"]),
      },
    );
    expect(opencodeModels[0]?.authStatus).toBe("authenticated");
    expect(opencodeModels[1]?.authStatus).toBe("unauthenticated");
    expect(opencodeModels[2]?.authStatus).toBe("authenticated");

    const agModels = annotateProviderModelsAuthStatus("antigravity", [
      { id: "gemini-2.5-pro", name: "Gem" },
    ]);
    expect(agModels[0]?.authStatus).toBe("unknown");
  });

  it("builds video generation execution contract prompt only for video_generation tasks", () => {
    expect(
      buildVideoGenExecutionContractPrompt({
        requiredCapabilities: ["coding"],
        providerId: "antigravity",
        modelId: "gemini-2.5-pro",
      }),
    ).toBe("");

    const prompt = buildVideoGenExecutionContractPrompt({
      requiredCapabilities: ["video_generation"],
      providerId: "antigravity",
      providerDisplayName: "Antigravity",
      modelId: "gemini-2.5-pro",
      decision: {
        resolved: true,
        selectionSource: "matrix_exact_match",
        reasonSummary: "ok",
        selected: {
          providerId: "antigravity",
          modelId: "gemini-2.5-pro",
          effort: "high",
          effectiveTier: "high",
          poolKey: "antigravity:gemini",
          matchedCapabilities: ["video_generation"],
          videoGenVia: "cli_tool",
          videoGenSource: "Antigravity 视频工具",
        },
        effectiveRequirement: {
          difficulty: "high",
          minTier: "high",
          requiredCapabilities: ["video_generation"],
          requiredCliCapabilities: [],
        },
        fallbackPreview: [],
        skippedCandidates: [],
      },
    });
    expect(prompt).toContain("视频生成执行契约（video_generation）");
    expect(prompt).toContain("cli_tool");
    expect(prompt).toContain("Antigravity 视频工具");
  });

  it("delegates CapabilityDispatchResolver to resolveModelPoolDispatch when modelPool is provided and respects '—' no-bypass", () => {
    const imgRegistry = new ImageGenCapabilityRegistry();
    imgRegistry.register({
      id: "plugin:mock-img",
      label: "Mock 生图插件",
      kind: "plugin_mcp",
      providerIds: ["antigravity"],
      isAvailable: () => true,
    });
    const pool: ModelPoolConfig = {
      entries: [
        {
          providerId: "antigravity",
          modelId: "claude-opus-4",
          cells: { text: "high", reasoning: "high", coding: "high", vision: "high" }, // image_generation intentionally "—"
        },
        {
          providerId: "antigravity",
          modelId: "gemini-2.5-pro",
          cells: { text: "high", reasoning: "high", coding: "high", vision: "high", image_generation: "high" },
        },
      ],
      preferredFamilies: [],
      customTags: [],
      dispatchBias: "balanced",
      pinnedCoordinator: null,
      newModelPolicy: "catalog_only",
    };
    const dec = resolver.resolve(
      { phase: "initial", requiredTags: ["image_generation"], difficulty: "high" },
      {
        providers: makeProviders(),
        policy: DEFAULT_MODEL_FALLBACK_POLICY,
        capabilityPools: normalizeCapabilityPoolsConfig({}),
        activityRouting: normalizeActivityRoutingConfig({}, "balanced"),
        catalogOverrides: {},
        imageGenRegistry: imgRegistry,
        modelPool: pool,
      },
    );
    expect(dec.resolved).toBe(true);
    expect(dec.selected?.modelId).toBe("gemini-2.5-pro");
    expect(dec.selected?.imageGenVia).toBe("cli_tool");
    expect(dec.selected?.imageGenSource).toBe("Mock 生图插件");
    expect(dec.skippedCandidates.some((s) => s.modelId === "claude-opus-4" && s.reason === "missing_required_capability")).toBe(true);
  });

  it("computes poolBufferExhaustedKeys consistently and routes v3 workers strictly in matrix", () => {
    const providers = makeProviders();
    const profiles = new Map([
      ["antigravity", resolveProviderFailoverProfile(undefined, "antigravity")],
      ["opencode2", resolveProviderFailoverProfile(undefined, "opencode2")],
    ]);
    const usageSummary: SubscriptionUsageSummary = {
      updatedAt: Date.now(),
      items: [
        {
          providerId: "antigravity",
          displayName: "Antigravity",
          supported: true,
          status: "ok",
          authSource: "local",
          error: null,
          quota: {
            plan: "pro",
            windows: [
              { id: "gemini-5h", label: "Gemini 5h", remainingPercent: 2, usedPercent: 98, resetsAt: null },
            ],
          },
          fetchedAt: Date.now(),
        },
      ],
    };
    const exhausted = computePoolBufferExhaustedKeys({
      providers,
      profilesByProvider: profiles,
      cooldowns,
      usageSummary,
      safetyBufferPercent: 5,
    });
    expect(exhausted.has("antigravity:gemini")).toBe(true);
    expect(exhausted.has("antigravity:3p")).toBe(false);

    const pool: ModelPoolConfig = {
      entries: [
        {
          providerId: "antigravity",
          modelId: "gemini-2.5-pro",
          cells: { text: "high", reasoning: "high", coding: "high" },
        },
        {
          providerId: "antigravity",
          modelId: "claude-opus-4",
          cells: { text: "high", reasoning: "high", coding: "high" },
        },
      ],
      preferredFamilies: [],
      customTags: [],
      dispatchBias: "balanced",
      pinnedCoordinator: null,
      newModelPolicy: "catalog_only",
    };

    const routed = resolveWorkerRouting({
      roleLabel: "开发",
      taskTitle: "实现功能",
      goalMd: "实现核心逻辑",
      settings: {
        dispatchSchemaVersion: 3,
        workerAgent: "opencode2",
        workerModel: "opencode-go/deepseek-flash",
        modelPool: pool,
        modelFallbackPolicy: { ...DEFAULT_MODEL_FALLBACK_POLICY, safetyBufferPercent: 5 },
      },
      providers,
      profilesByProvider: profiles,
      cooldowns,
      usageSummary,
    });
    expect(routed.providerId).toBe("antigravity");
    expect(routed.modelId).toBe("claude-opus-4");
    expect(routed.modelSource).toBe("model_pool_dispatch");
  });

  it("fixes v2 activityRule.enabled === false leaking defaultDifficulty / extraRequiredCapabilities / allowedProviders", () => {
    const dec = resolver.resolve(
      { activity: "code_build", phase: "initial" },
      {
        providers: makeProviders(),
        policy: DEFAULT_MODEL_FALLBACK_POLICY,
        capabilityPools: normalizeCapabilityPoolsConfig({}),
        activityRouting: normalizeActivityRoutingConfig(
          {
            code_build: {
              enabled: false,
              defaultDifficulty: "high",
              extraRequiredCapabilities: ["image_generation"],
              allowedProviders: ["nonexistent"],
            },
          },
          "balanced",
        ),
        catalogOverrides: {},
      },
    );
    expect(dec.resolved).toBe(true);
    expect(dec.effectiveRequirement.difficulty).toBe("medium");
    expect(dec.effectiveRequirement.requiredCapabilities).not.toContain("image_generation");
  });

  it("returns lazy-migrated modelPool & seededHint in resolveEffectiveDispatchSettings", () => {
    const v3 = resolveEffectiveDispatchSettings(
      {
        dispatchSchemaVersion: 3,
        modelPool: {
          entries: [{ providerId: "antigravity", modelId: "gemini-2.5-pro", cells: { coding: "high" } }],
          preferredFamilies: [],
          customTags: [],
          dispatchBias: "balanced",
          pinnedCoordinator: null,
          newModelPolicy: "catalog_only",
        },
        dispatcherAgent: "opencode2",
        dispatcherModel: "",
        workerAgent: "antigravity",
        workerModel: "",
        taskRouting: {} as never,
        modelFallbackPolicy: DEFAULT_MODEL_FALLBACK_POLICY,
      },
      makeProviders(),
    );
    expect(v3.dispatchSchemaVersion).toBe(3);
    expect(v3.modelPoolMeta?.seededHint).toBe("persisted");
    expect(v3.modelPool?.entries).toHaveLength(1);

    const fresh = resolveEffectiveDispatchSettings(
      {
        dispatchSchemaVersion: 1,
        dispatcherAgent: "opencode2",
        dispatcherModel: "",
        workerAgent: "antigravity",
        workerModel: "",
        taskRouting: {} as never,
        modelFallbackPolicy: DEFAULT_MODEL_FALLBACK_POLICY,
      },
      makeProviders(),
    );
    expect(fresh.dispatchSchemaVersion).toBe(1);
    expect(fresh.modelPoolMeta?.seededHint).toBe("fresh_empty");
    expect(fresh.modelPool?.entries).toEqual([]);
  });
});
