import { describe, expect, it } from "vitest";
import {
  DEFAULT_MODEL_FALLBACK_POLICY,
  normalizeActivityRoutingConfig,
  normalizeCapabilityPoolsConfig,
  normalizeModelPoolConfig,
  resolveModelPoolDispatch,
  type ModelPoolConfig,
  type ModelPoolDispatchProvider,
} from "../src/index.js";

function makeProviders(): ModelPoolDispatchProvider[] {
  return [
    {
      id: "antigravity",
      displayName: "Antigravity ACP",
      available: true,
      capabilities: ["workspace_edit", "mcp_tools", "acp_image_input", "effort_control"],
      defaultModelId: "gemini-3-pro",
      models: [
        {
          id: "gemini-3-pro",
          name: "Gemini 3 Pro",
          defaultEffort: "high",
          supportedEfforts: [
            { value: "low", name: "Low" },
            { value: "medium", name: "Medium" },
            { value: "high", name: "High" },
          ],
        },
        {
          id: "gemini-3-flash",
          name: "Gemini 3 Flash",
          defaultEffort: "low",
          supportedEfforts: [{ value: "low", name: "Low" }],
        },
      ],
    },
    {
      id: "opencode2",
      displayName: "OpenCode ACP",
      available: true,
      capabilities: ["workspace_edit", "mcp_tools"],
      defaultModelId: "deepseek/deepseek-v3",
      models: [
        { id: "deepseek/deepseek-v3", name: "DeepSeek V3" },
        { id: "qwen/qwen-coder-plus", name: "Qwen Coder Plus" },
        { id: "zhipu/glm-flash-free", name: "GLM Flash Free" },
        { id: "unselected/secret-opus", name: "Secret Unselected Opus" },
      ],
    },
    {
      id: "media-cli",
      displayName: "Media CLI",
      available: true,
      capabilities: ["native_image_gen", "native_video_gen"],
      defaultModelId: "veo-3-video",
      models: [
        { id: "imagen-4-art", name: "Imagen 4 Art" },
        { id: "veo-3-video", name: "Veo 3 Video" },
      ],
    },
  ];
}

function makeEnv(
  modelPool: ModelPoolConfig,
  overrides: {
    cooledPools?: ReadonlySet<string>;
    dailyBudgetExceeded?: boolean;
  } = {},
) {
  return {
    providers: makeProviders(),
    policy: DEFAULT_MODEL_FALLBACK_POLICY,
    capabilityPools: normalizeCapabilityPoolsConfig({}),
    activityRouting: normalizeActivityRoutingConfig({}, "balanced"),
    catalogOverrides: {},
    modelPool,
    extraCooledPools: overrides.cooledPools,
    dailyBudgetExceeded: overrides.dailyBudgetExceeded,
  };
}

describe("Scheme B Protocol: Model Pool & Dispatch", () => {
  it("normalizes legacy model_pool_json losslessly into dispatchStrategy, roleTier, binary capabilities, and freeTierLimited", () => {
    const legacyRaw = {
      dispatchBias: "quality",
      entries: [
        {
          providerId: "antigravity",
          modelId: "gemini-3-pro",
          cells: { text: "high", reasoning: "high", coding: "high", vision: "high" },
        },
        {
          providerId: "opencode2",
          modelId: "deepseek/deepseek-v3",
          cells: { text: "medium", coding: "medium" },
        },
        {
          providerId: "opencode2",
          modelId: "zhipu/glm-flash-free",
          cells: { text: "low" },
          isFreeTierHint: true,
        },
        {
          providerId: "media-cli",
          modelId: "veo-3-video",
          cells: { video_generation: "high" },
        },
      ],
    };

    const normalized = normalizeModelPoolConfig(legacyRaw) as ModelPoolConfig & {
      dispatchStrategy?: string;
      entries: Array<{
        roleTier?: string;
        freeTierLimited?: boolean;
        capabilities?: {
          vision?: boolean | null;
          imageGeneration?: boolean | null;
          videoGeneration?: boolean | null;
          generalAgent?: boolean | null;
        };
      }>;
    };

    expect(normalized.dispatchStrategy).toBe("quality_first");
    expect(normalized.entries[0]?.roleTier).toBe("deep");
    expect(normalized.entries[1]?.roleTier).toBe("primary");
    expect(normalized.entries[2]?.roleTier).toBe("light");
    expect(normalized.entries[2]?.freeTierLimited).toBe(true);
    expect(normalized.entries[3]?.roleTier).toBe("media_only");

    const balancedNormalized = normalizeModelPoolConfig({
      dispatchBias: "balanced",
      entries: [],
    }) as ModelPoolConfig & { dispatchStrategy?: string };
    expect(balancedNormalized.dispatchStrategy).toBe("smart_tier");

    const economyNormalized = normalizeModelPoolConfig({
      dispatchBias: "economy",
      entries: [],
    }) as ModelPoolConfig & { dispatchStrategy?: string };
    expect(economyNormalized.dispatchStrategy).toBe("smart_tier");
  });

  it("unlocks ui_visual without screenshots so non-vision coding models can run in pool order", () => {
    const pool = normalizeModelPoolConfig({
      dispatchStrategy: "smart_tier",
      entries: [
        {
          providerId: "opencode2",
          modelId: "deepseek/deepseek-v3",
          roleTier: "primary",
          capabilities: { vision: false },
          cells: { text: "medium", coding: "medium" },
        },
        {
          providerId: "antigravity",
          modelId: "gemini-3-pro",
          roleTier: "deep",
          capabilities: { vision: true },
          cells: { text: "high", coding: "high", reasoning: "high", vision: "high" },
        },
      ],
    } as unknown as Partial<ModelPoolConfig>);

    const noImageDecision = resolveModelPoolDispatch(
      {
        activity: "ui_visual",
        difficulty: "medium",
        phase: "initial",
      },
      makeEnv(pool),
    );
    expect(noImageDecision.resolved).toBe(true);
    expect(noImageDecision.selected?.providerId).toBe("opencode2");
    expect(noImageDecision.selected?.modelId).toBe("deepseek/deepseek-v3");
    expect(noImageDecision.degradedFrom).toBeFalsy();

    const withImageDecision = resolveModelPoolDispatch(
      {
        activity: "ui_visual",
        difficulty: "medium",
        phase: "initial",
        contextHints: { hasImages: true },
      },
      makeEnv(pool),
    );
    expect(withImageDecision.resolved).toBe(true);
    expect(withImageDecision.selected?.providerId).toBe("antigravity");
    expect(withImageDecision.selected?.modelId).toBe("gemini-3-pro");
    expect(withImageDecision.degradedFrom).toBeFalsy();
  });

  it("never hard-blocks healthy general models for missing soft reasoning/coding cells and emits no degradedFrom noise", () => {
    const pool = normalizeModelPoolConfig({
      dispatchStrategy: "smart_tier",
      entries: [
        {
          providerId: "opencode2",
          modelId: "deepseek/deepseek-v3",
          roleTier: "light",
          cells: { text: "low" },
        },
      ],
    } as unknown as Partial<ModelPoolConfig>);

    const decision = resolveModelPoolDispatch(
      {
        activity: "explore_decide",
        difficulty: "high",
        phase: "initial",
      },
      makeEnv(pool),
    );

    expect(decision.resolved).toBe(true);
    expect(decision.selected?.providerId).toBe("opencode2");
    expect(decision.selected?.modelId).toBe("deepseek/deepseek-v3");
    expect(decision.selectionSource).toBe("model_pool_dispatch");
    expect(decision.degradedFrom).toBeFalsy();
    expect(decision.reasonSummary).not.toContain("降级");
    expect(decision.reasonSummary).not.toContain("矩阵");
  });

  it("enforces physical modality admission for image_generation, video_generation, and excludes media_only from general tasks", () => {
    const pool = normalizeModelPoolConfig({
      dispatchStrategy: "priority_order",
      entries: [
        {
          providerId: "media-cli",
          modelId: "veo-3-video",
          roleTier: "media_only",
          capabilities: { videoGeneration: true, generalAgent: false },
          cells: { video_generation: "high" },
        },
        {
          providerId: "opencode2",
          modelId: "deepseek/deepseek-v3",
          roleTier: "primary",
          capabilities: { vision: false, imageGeneration: false, videoGeneration: false },
          cells: { text: "medium", coding: "medium" },
        },
      ],
    } as unknown as Partial<ModelPoolConfig>);

    // General task skips media_only veo-3-video and selects #2 deepseek-v3
    const generalDecision = resolveModelPoolDispatch(
      { activity: "code_build", difficulty: "medium", phase: "initial" },
      makeEnv(pool),
    );
    expect(generalDecision.resolved).toBe(true);
    expect(generalDecision.selected?.modelId).toBe("deepseek/deepseek-v3");

    // Video task hits media_only veo-3-video
    const videoDecision = resolveModelPoolDispatch(
      {
        activity: "image_create",
        requiredCapabilities: ["video_generation"],
        phase: "initial",
      },
      makeEnv(pool),
    );
    expect(videoDecision.resolved).toBe(true);
    expect(videoDecision.selected?.modelId).toBe("veo-3-video");

    // Image generation hard-blocks when no pool model supports image_generation (never picks unselected)
    const missingImageDecision = resolveModelPoolDispatch(
      {
        activity: "image_create",
        requiredCapabilities: ["image_generation"],
        phase: "initial",
      },
      makeEnv(pool),
    );
    expect(missingImageDecision.resolved).toBe(false);
    expect(missingImageDecision.selectionSource).toBe("stopped_no_qualified");
  });

  it("ranks strictly according to smart_tier, priority_order, and quality_first respecting rowIndex and freeTierLimited", () => {
    const baseEntries = [
      {
        providerId: "opencode2",
        modelId: "zhipu/glm-flash-free",
        roleTier: "light",
        freeTierLimited: true,
        cells: { text: "low" },
      },
      {
        providerId: "opencode2",
        modelId: "qwen/qwen-coder-plus",
        roleTier: "primary",
        cells: { text: "medium", coding: "medium" },
      },
      {
        providerId: "antigravity",
        modelId: "gemini-3-flash",
        roleTier: "light",
        cells: { text: "low", vision: "low" },
      },
      {
        providerId: "antigravity",
        modelId: "gemini-3-pro",
        roleTier: "deep",
        cells: { text: "high", reasoning: "high", coding: "high", vision: "high" },
      },
    ];

    // 1. priority_order: for non-light task, non-free entries stay strictly in rowIndex order (#2 qwen before #4 gemini-3-pro)
    const orderPool = normalizeModelPoolConfig({
      dispatchStrategy: "priority_order",
      entries: baseEntries,
    } as unknown as Partial<ModelPoolConfig>);
    const orderDeep = resolveModelPoolDispatch(
      { activity: "explore_decide", difficulty: "high", phase: "initial" },
      makeEnv(orderPool),
    );
    expect(orderDeep.selected?.modelId).toBe("qwen/qwen-coder-plus");

    // 2. smart_tier: light hits #1 glm-flash-free (light), deep hits #4 gemini-3-pro (deep), primary hits #2 qwen (primary)
    const smartPool = normalizeModelPoolConfig({
      dispatchStrategy: "smart_tier",
      entries: baseEntries,
    } as unknown as Partial<ModelPoolConfig>);
    expect(
      resolveModelPoolDispatch(
        { activity: "quick_assist", difficulty: "low", phase: "initial" },
        makeEnv(smartPool),
      ).selected?.modelId,
    ).toBe("zhipu/glm-flash-free");
    expect(
      resolveModelPoolDispatch(
        { activity: "code_build", difficulty: "medium", phase: "initial" },
        makeEnv(smartPool),
      ).selected?.modelId,
    ).toBe("qwen/qwen-coder-plus");
    expect(
      resolveModelPoolDispatch(
        { activity: "explore_decide", difficulty: "high", phase: "initial" },
        makeEnv(smartPool),
      ).selected?.modelId,
    ).toBe("gemini-3-pro");

    // 3. quality_first: even light/primary task hits #4 gemini-3-pro (deep) first
    const qualityPool = normalizeModelPoolConfig({
      dispatchStrategy: "quality_first",
      entries: baseEntries,
    } as unknown as Partial<ModelPoolConfig>);
    expect(
      resolveModelPoolDispatch(
        { activity: "code_build", difficulty: "medium", phase: "initial" },
        makeEnv(qualityPool),
      ).selected?.modelId,
    ).toBe("gemini-3-pro");
  });

  it("never dispatches unselected models even when pool is empty or hard capability is missing", () => {
    const emptyPool = normalizeModelPoolConfig({ entries: [] });
    const res = resolveModelPoolDispatch(
      { activity: "code_build", difficulty: "medium", phase: "initial" },
      makeEnv(emptyPool),
    );
    expect(res.resolved).toBe(false);
    expect(res.selectionSource).toBe("stopped_matrix_empty");
    expect(res.selected).toBeUndefined();
  });
});
