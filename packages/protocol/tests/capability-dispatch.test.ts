import { describe, expect, it } from "vitest";
import {
  BUILTIN_MODEL_CAPABILITIES,
  CAPABILITY_POOL_KEYS,
  DISPATCH_ACTIVITY_IDS,
  PROVIDER_CAPABILITY_IDS,
  DEFAULT_MODEL_FALLBACK_POLICY,
  DispatchActivityIdSchema,
  DispatchDecisionRecordSchema,
  ImageGenSourceKindSchema,
  ImageGenSourceSummarySchema,
  ImageGenerationViaSchema,
  ModelCapabilityIdSchema,
  ProviderCapabilityIdSchema,
  buildModelCatalogKey,
  classifyDispatchActivity,
  evaluateJointImageGenCapability,
  evaluateJointVisionCapability,
  getEffectiveModelTierForCapability,
  getPresetDefaultDifficulty,
  inferBuiltinModelProfile,
  inferModelCapabilityTier,
  legacyTierToModelTier,
  migrateV1ToV2DispatchConfig,
  modelTierToLegacyTier,
  normalizeActivityRoutingConfig,
  normalizeCapabilityPoolsConfig,
  normalizeModelFallbackPolicy,
  normalizeTaskTypeRoutingConfig,
  resolveEffectiveModelCatalogEntry,
} from "../src/index.js";

describe("capability-dispatch protocol (TDD)", () => {
  it("exposes controlled vocabularies and validates ext: custom capabilities", () => {
    expect(BUILTIN_MODEL_CAPABILITIES).toEqual([
      "text",
      "reasoning",
      "coding",
      "vision",
      "image_generation",
      "video_generation",
      "tool_calling",
      "long_context",
      "fast_low_cost",
    ]);
    expect(PROVIDER_CAPABILITY_IDS).toEqual([
      "acp_image_input",
      "workspace_edit",
      "mcp_tools",
      "effort_control",
      "in_session_switch",
      "native_image_gen",
      "native_video_gen",
      "multi_pool_quota",
    ]);
    expect(DISPATCH_ACTIVITY_IDS).toHaveLength(8);
    expect(CAPABILITY_POOL_KEYS).toEqual([
      "reasoning:high",
      "coding:medium",
      "text:low",
      "vision:any",
      "image_generation:any",
    ]);

    expect(ModelCapabilityIdSchema.safeParse("vision").success).toBe(true);
    expect(ModelCapabilityIdSchema.safeParse("ext:my-plugin:video_gen").success).toBe(true);
    expect(ModelCapabilityIdSchema.safeParse("unknown_cap").success).toBe(false);
    expect(ModelCapabilityIdSchema.safeParse("ext:bad").success).toBe(false);
    expect(ProviderCapabilityIdSchema.safeParse("acp_image_input").success).toBe(true);
    expect(DispatchActivityIdSchema.safeParse("image_create").success).toBe(true);
  });

  it("maps legacy tiers t1/t2/t3/free bijectively to low/medium/high/free", () => {
    expect(legacyTierToModelTier("t3")).toBe("high");
    expect(legacyTierToModelTier("t2")).toBe("medium");
    expect(legacyTierToModelTier("t1")).toBe("low");
    expect(legacyTierToModelTier("free")).toBe("free");
    expect(modelTierToLegacyTier("high")).toBe("t3");
    expect(modelTierToLegacyTier("medium")).toBe("t2");
    expect(modelTierToLegacyTier("low")).toBe("t1");
    expect(modelTierToLegacyTier("free")).toBe("t1");
  });

  it("infers builtin model family profiles accurately with conservative unknown default", () => {
    // Parity with legacy inferModelCapabilityTier
    const parityCases: Array<[string, "t3" | "t2" | "t1" | "free", "high" | "medium" | "low" | "free"]> = [
      ["gemini-4-neon", "t3", "high"],
      ["gemini-4-hydrogen", "t1", "low"],
      ["opencode-go/qwen3.8-max", "t3", "high"],
      ["opencode-go/glm-5.3-flash", "t1", "low"],
      ["opencode/minimax-m2.5-free", "free", "free"],
      ["claude-sonnet-5-5", "t3", "high"],
      ["claude-sonnet-4", "t2", "medium"],
      ["opencode-go/claude-opus-5", "t3", "high"],
      ["claude-haiku-5-5", "t1", "low"],
      ["solo-model", "t2", "medium"],
      ["solo-free", "free", "free"],
    ];
    for (const [modelId, legacyTier, expectedTier] of parityCases) {
      expect(inferModelCapabilityTier(modelId)).toBe(legacyTier);
      expect(inferBuiltinModelProfile(modelId).defaultTier).toBe(expectedTier);
    }

    // Gemini Pro / Neon has vision + reasoning + long_context
    const neon = inferBuiltinModelProfile("google-ai-plan/gemini-4-neon");
    expect(neon.capabilities).toEqual(
      expect.arrayContaining(["text", "reasoning", "coding", "vision", "tool_calling", "long_context"]),
    );
    expect(neon.contextWindowK).toBeGreaterThanOrEqual(200);

    // DeepSeek R1 is reasoning high WITHOUT vision
    const r1 = inferBuiltinModelProfile("deepseek-r1");
    expect(r1.defaultTier).toBe("high");
    expect(r1.capabilities).toContain("reasoning");
    expect(r1.capabilities).not.toContain("vision");

    // Qwen coder has coding capability tier override high
    const qwenCoder = inferBuiltinModelProfile("qwen3-coder");
    expect(qwenCoder.defaultTier).toBe("medium");
    expect(qwenCoder.capabilityTiers?.coding).toBe("high");
    expect(qwenCoder.capabilities).not.toContain("vision");

    // Native image-gen models
    const gptImg = inferBuiltinModelProfile("gpt-image-1");
    expect(gptImg.capabilities).toContain("image_generation");
    expect(gptImg.capabilities).toContain("vision");

    const geminiImg = inferBuiltinModelProfile("gemini-2.5-flash-image");
    expect(geminiImg.capabilities).toContain("image_generation");
    expect(geminiImg.capabilities).toContain("text");

    // Conservative unknown model default (Owner Default #4)
    const unknown = inferBuiltinModelProfile("acme/mystery-model-x");
    expect(unknown.defaultTier).toBe("medium");
    expect(unknown.capabilities).toEqual(["text", "coding", "tool_calling"]);
    expect(unknown.capabilities).not.toContain("vision");
    expect(unknown.capabilities).not.toContain("image_generation");
  });

  it("merges effective catalog entry with priority builtin < acp_probe < manual", () => {
    const baseModel = {
      id: "acme/mystery-v2",
      name: "Mystery V2",
      probedCapabilities: ["text", "coding", "vision", "tool_calling"] as const,
      contextWindowK: 256,
      defaultEffort: "medium",
      supportedEfforts: [
        { value: "low", name: "Low" },
        { value: "medium", name: "Medium" },
        { value: "high", name: "High" },
      ],
    };

    const probed = resolveEffectiveModelCatalogEntry({
      providerId: "custom",
      model: { ...baseModel, probedCapabilities: [...baseModel.probedCapabilities] },
      poolId: "acme",
      cliCapabilities: ["acp_image_input", "mcp_tools", "workspace_edit"],
    });
    expect(probed.capabilitySource).toBe("acp_probe");
    expect(probed.tierSource).toBe("builtin");
    expect(probed.capabilities).toContain("vision");
    expect(probed.contextWindowK).toBe(256);
    expect(probed.effectiveVision).toBe("native");
    expect(probed.effectiveImageGen).toBe("none");

    const manual = resolveEffectiveModelCatalogEntry({
      providerId: "custom",
      model: { ...baseModel, probedCapabilities: [...baseModel.probedCapabilities] },
      poolId: "acme",
      cliCapabilities: ["acp_image_input", "mcp_tools", "native_image_gen"],
      override: {
        enabled: false,
        capabilities: ["text", "coding", "reasoning", "tool_calling"],
        defaultTier: "high",
        capabilityTiers: { coding: "medium" },
      },
    });
    expect(manual.enabled).toBe(false);
    expect(manual.capabilitySource).toBe("manual");
    expect(manual.tierSource).toBe("manual");
    expect(manual.defaultTier).toBe("high");
    expect(manual.capabilities).not.toContain("vision");
    expect(manual.effectiveVision).toBe("none");
    expect(manual.effectiveImageGen).toBe("cli_tool");
    expect(getEffectiveModelTierForCapability(manual, "reasoning")).toBe("high");
    expect(getEffectiveModelTierForCapability(manual, "coding")).toBe("medium");
    expect(buildModelCatalogKey("custom", "acme/mystery-v2")).toBe("custom::acme/mystery-v2");
  });

  it("evaluates joint CLI ∩ Model vision and Model ∪ CLI image_gen accurately", () => {
    expect(evaluateJointVisionCapability(["vision", "text"], ["acp_image_input"])).toBe("native");
    expect(evaluateJointVisionCapability(["vision", "text"], ["workspace_edit"])).toBe("file_fallback");
    expect(evaluateJointVisionCapability(["vision", "text"], ["mcp_tools"])).toBe("none");
    expect(evaluateJointVisionCapability(["text", "coding"], ["acp_image_input"])).toBe("none");

    expect(evaluateJointImageGenCapability(["image_generation"], [])).toBe("native_model");
    expect(evaluateJointImageGenCapability(["text"], ["native_image_gen"])).toBe("cli_tool");
    expect(evaluateJointImageGenCapability(["image_generation"], ["native_image_gen"])).toBe("native_model");
    expect(evaluateJointImageGenCapability(["text", "vision"], ["mcp_tools"])).toBe("none");
  });

  it("classifies activities accurately including image_create vs shader/audio code", () => {
    expect(
      classifyDispatchActivity({
        title: "生成一套暗黑奇幻道具图标",
        mandate: "使用生图模型生成 12 张图标",
        roleLabel: "美术",
      }),
    ).toBe("image_create");

    expect(
      classifyDispatchActivity({
        title: "编写 HLSL 溶解 Shader 与音效代码",
        mandate: "实现 shader 与 Web Audio SFX 合成",
        roleLabel: "美术程序",
      }),
    ).toBe("code_build");

    expect(
      classifyDispatchActivity({
        explicitTaskType: "frontend_ui",
        title: "HUD",
      }),
    ).toBe("ui_visual");

    expect(
      classifyDispatchActivity({
        explicitActivity: "verify_review",
        explicitTaskType: "coding",
        title: "review",
      }),
    ).toBe("verify_review");
  });

  it("migrates v1 settings to v2 deterministically and idempotently without losing legacy fields", () => {
    const v1Input = {
      dispatcherAgent: "opencode2",
      dispatcherModel: "opencode-go/claude-sonnet-4",
      dispatcherEffort: "medium",
      workerAgent: "antigravity",
      workerModel: "gemini-4-carbon",
      workerEffort: "medium",
      tierT1Model: "gemini-4-hydrogen",
      tierT2Model: "",
      tierT3Model: "gemini-4-neon",
      taskRouting: normalizeTaskTypeRoutingConfig({
        design: {
          enabled: true,
          providerId: "antigravity",
          modelId: "gemini-4-neon",
          effort: "high",
          fallbacks: [{ providerId: "opencode2", modelId: "opencode-go/claude-opus-5" }],
        },
        coding: {
          enabled: true,
          providerId: "opencode2",
          modelId: "opencode-go/claude-sonnet-4",
          fallbacks: [{ providerId: "opencode2", modelId: "opencode-go/qwen3.8-max" }],
        },
        frontend_ui: {
          enabled: true,
          providerId: "antigravity",
          modelId: "gemini-4-neon",
          fallbacks: [
            { providerId: "opencode2", modelId: "opencode-go/claude-sonnet-4" },
            { providerId: "opencode2", modelId: "deepseek-v3" },
          ],
        },
        art_audio: {
          enabled: true,
          providerId: "antigravity",
          modelId: "gpt-image-1",
        },
        qa_verify: {
          enabled: true,
          providerId: "opencode2",
          modelId: "opencode-go/claude-opus-5",
        },
        docs_ops: {
          enabled: true,
          providerId: "opencode2",
          modelId: "opencode-go/glm-5.3-flash",
          fallbacks: [{ providerId: "antigravity", modelId: "gemini-4-hydrogen" }],
        },
        integration: {
          enabled: true,
          providerId: "opencode2",
          modelId: "opencode-go/claude-sonnet-4",
        },
      }),
      modelFallbackPolicy: normalizeModelFallbackPolicy({
        ...DEFAULT_MODEL_FALLBACK_POLICY,
        globalFallbacks: [
          { providerId: "antigravity", modelId: "claude-opus-5-5" },
          { providerId: "opencode2", modelId: "opencode-go/glm-5.3-flash" },
          { providerId: "opencode2", modelId: "gpt-image-1" },
        ],
      }),
    };

    const migrated1 = migrateV1ToV2DispatchConfig(v1Input);
    const migrated2 = migrateV1ToV2DispatchConfig(v1Input);
    expect(migrated1).toEqual(migrated2);

    expect(migrated1.activityRouting.dispatch_coordinate.preferredTarget).toEqual({
      providerId: "opencode2",
      modelId: "opencode-go/claude-sonnet-4",
      effort: "medium",
    });
    expect(migrated1.activityRouting.explore_decide.preferredTarget).toEqual({
      providerId: "antigravity",
      modelId: "gemini-4-neon",
      effort: "high",
    });
    expect(migrated1.activityRouting.code_build.preferredTarget?.modelId).toBe(
      "opencode-go/claude-sonnet-4",
    );
    expect(migrated1.activityRouting.ui_visual.preferredTarget?.modelId).toBe("gemini-4-neon");
    expect(migrated1.activityRouting.image_create.preferredTarget?.modelId).toBe("gpt-image-1");
    expect(migrated1.activityRouting.verify_review.preferredTarget?.modelId).toBe(
      "opencode-go/claude-opus-5",
    );
    expect(migrated1.activityRouting.quick_assist.preferredTarget?.modelId).toBe(
      "opencode-go/glm-5.3-flash",
    );
    expect(migrated1.activityRouting.merge_resolve.preferredTarget?.modelId).toBe(
      "opencode-go/claude-sonnet-4",
    );

    // Tier T3 & T1 hoisted to ladders
    expect(migrated1.capabilityPools["reasoning:high"][0]).toEqual({
      providerId: "antigravity",
      modelId: "gemini-4-neon",
    });
    expect(migrated1.capabilityPools["text:low"][0]).toEqual({
      providerId: "antigravity",
      modelId: "gemini-4-hydrogen",
    });
    expect(migrated1.capabilityPools["coding:medium"][0]).toEqual({
      providerId: "antigravity",
      modelId: "gemini-4-carbon",
      effort: "medium",
    });

    // Frontend fallbacks split by vision
    expect(migrated1.capabilityPools["vision:any"].map((x) => x.modelId)).toContain(
      "opencode-go/claude-sonnet-4",
    );
    expect(migrated1.capabilityPools["vision:any"].map((x) => x.modelId)).not.toContain(
      "deepseek-v3",
    );
    expect(migrated1.capabilityPools["coding:medium"].map((x) => x.modelId)).toContain(
      "deepseek-v3",
    );

    // Global fallbacks bucketed cleanly
    expect(migrated1.capabilityPools["reasoning:high"].map((x) => x.modelId)).toContain(
      "claude-opus-5-5",
    );
    expect(migrated1.capabilityPools["image_generation:any"].map((x) => x.modelId)).toContain(
      "gpt-image-1",
    );

    // Policy defaults for Phase 1/2
    expect(DEFAULT_MODEL_FALLBACK_POLICY.allowUpwardTierBorrow).toBe(true);
    expect(DEFAULT_MODEL_FALLBACK_POLICY.treatRepeatedRateLimitAsCooldown).toBe(true);
    expect(getPresetDefaultDifficulty("code_build", "quality")).toBe("high");
    expect(getPresetDefaultDifficulty("dispatch_coordinate", "economy")).toBe("low");
    expect(normalizeCapabilityPoolsConfig({})["reasoning:high"]).toEqual([]);
    expect(normalizeActivityRoutingConfig({}, "balanced").explore_decide.defaultDifficulty).toBe(
      "high",
    );
  });

  it("validates Phase 4 image-gen source schemas, decision metadata, and expanded native image models", () => {
    expect(ImageGenerationViaSchema.safeParse("native_model").success).toBe(true);
    expect(ImageGenerationViaSchema.safeParse("cli_tool").success).toBe(true);
    expect(ImageGenerationViaSchema.safeParse("invalid").success).toBe(false);

    expect(ImageGenSourceKindSchema.safeParse("acp_builtin_tool").success).toBe(true);
    expect(ImageGenSourceKindSchema.safeParse("plugin_mcp").success).toBe(true);
    expect(ImageGenSourceKindSchema.safeParse("plugin_cli").success).toBe(true);
    expect(ImageGenSourceKindSchema.safeParse("custom_provider").success).toBe(true);

    const parsedSource = ImageGenSourceSummarySchema.safeParse({
      id: "plugin:flow:image_gen",
      label: "Flow 生图插件",
      kind: "plugin_mcp",
      providerIds: ["antigravity"],
      available: true,
      toolHint: "使用 flow_generate_image 生成资产",
    });
    expect(parsedSource.success).toBe(true);

    const parsedDecision = DispatchDecisionRecordSchema.safeParse({
      resolved: true,
      selected: {
        providerId: "antigravity",
        modelId: "gemini-4-neon",
        effort: "medium",
        effectiveTier: "high",
        poolKey: "antigravity:gemini",
        matchedCapabilities: ["image_generation"],
        viaImageTool: true,
        imageGenVia: "cli_tool",
        imageGenSource: "Antigravity 内置生图工具",
      },
      selectionSource: "capability_pool_ladder",
      reasonSummary: "已选中 Antigravity 内置生图工具。",
      effectiveRequirement: {
        activity: "image_create",
        difficulty: "medium",
        minTier: "medium",
        requiredCapabilities: ["image_generation"],
        requiredCliCapabilities: ["mcp_tools"],
      },
      fallbackPreview: [],
      skippedCandidates: [],
    });
    expect(parsedDecision.success).toBe(true);

    for (const modelId of ["qwen-image-1", "seedream-3.0", "recraft-v3"]) {
      const prof = inferBuiltinModelProfile(modelId);
      expect(prof.capabilities).toContain("image_generation");
      expect(prof.capabilities).toContain("vision");
    }
  });
});
