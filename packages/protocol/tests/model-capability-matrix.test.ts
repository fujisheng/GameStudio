import { describe, expect, it } from "vitest";
import {
  BUILTIN_MODEL_CAPABILITIES,
  CUSTOM_CAPABILITY_RE,
  DEFAULT_MODEL_FALLBACK_POLICY,
  DEFAULT_MODEL_POOL_CONFIG,
  DispatchDecisionRecordSchema,
  DispatchSelectionSourceSchema,
  DispatchSkipReasonSchema,
  ExecutionModelSourceSchema,
  HIDDEN_META_CAPABILITIES,
  MATRIX_CORE_CAPABILITIES,
  ManualHandoffRequestSchema,
  MatrixColumnDefSchema,
  ModelAuthStatusSchema,
  ModelCapabilityIdSchema,
  ModelPoolConfigSchema,
  ModelPoolEntrySchema,
  PROVIDER_CAPABILITY_IDS,
  ProviderCapabilityIdSchema,
  buildDefaultMatrixEntry,
  evaluateJointVideoGenCapability,
  filterProvidersToSelectedPool,
  hasAnySelectedModelForProvider,
  inferBuiltinModelProfile,
  isModelSelectedInPool,
  isTargetAllowedByPool,
  mapLegacyActivityToMatrixRequirements,
  migrateV2ToV3ModelPool,
  normalizeModelPoolConfig,
  resolveModelPoolDispatch,
  type ModelPoolConfig,
  type ModelPoolDispatchEnv,
  type ModelPoolDispatchProvider,
} from "../src/index.js";

function makeMatrixProviders(): ModelPoolDispatchProvider[] {
  return [
    {
      id: "antigravity",
      displayName: "Antigravity ACP",
      available: true,
      capabilities: [
        "workspace_edit",
        "mcp_tools",
        "acp_image_input",
        "effort_control",
        "in_session_switch",
        "native_image_gen",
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
          id: "gemini-2.5-flash",
          name: "Gemini 2.5 Flash",
          defaultEffort: "low",
          supportedEfforts: [
            { value: "low", name: "Low" },
            { value: "medium", name: "Medium" },
          ],
        },
        {
          id: "claude-opus-4",
          name: "Claude Opus 4",
          defaultEffort: "high",
          supportedEfforts: [
            { value: "medium", name: "Medium" },
            { value: "high", name: "High" },
            { value: "xhigh", name: "XHigh" },
          ],
        },
        {
          id: "runway-gen-4",
          name: "Runway Gen-4",
        },
      ],
    },
    {
      id: "opencode2",
      displayName: "OpenCode ACP",
      available: true,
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
          defaultEffort: "high",
          supportedEfforts: [
            { value: "medium", name: "Medium" },
            { value: "high", name: "High" },
          ],
        },
        {
          id: "opencode-go/gpt-5-codex",
          name: "GPT-5 Codex",
        },
      ],
    },
  ];
}

function makeDefaultPool(): ModelPoolConfig {
  return {
    entries: [
      {
        providerId: "antigravity",
        modelId: "gemini-2.5-pro",
        cells: {
          text: "high",
          reasoning: "high",
          coding: "high",
          vision: "high",
          image_generation: "high",
          video_generation: "high",
        },
      },
      {
        providerId: "antigravity",
        modelId: "gemini-2.5-flash",
        cells: {
          text: "low",
          coding: "low",
          vision: "low",
          image_generation: "low",
          video_generation: "low",
        },
      },
      {
        providerId: "antigravity",
        modelId: "claude-opus-4",
        cells: {
          text: "high",
          reasoning: "high",
          coding: "high",
          vision: "high",
          // image_generation & video_generation intentionally omitted ("—")
        },
      },
      {
        providerId: "opencode2",
        modelId: "opencode-go/deepseek-flash",
        cells: {
          text: "low",
          coding: "low",
        },
      },
    ],
    preferredFamilies: ["gemini"],
    customTags: [],
    dispatchBias: "balanced",
    pinnedCoordinator: null,
    newModelPolicy: "catalog_only",
  };
}

describe("v3.1 model capability matrix schemas & vocabularies", () => {
  it("splits matrix core columns vs hidden meta capabilities and supports video_generation & native_video_gen", () => {
    expect(MATRIX_CORE_CAPABILITIES).toEqual([
      "text",
      "reasoning",
      "coding",
      "vision",
      "image_generation",
      "video_generation",
    ]);
    expect(HIDDEN_META_CAPABILITIES).toEqual([
      "tool_calling",
      "long_context",
      "fast_low_cost",
    ]);
    expect(BUILTIN_MODEL_CAPABILITIES).toContain("video_generation");
    expect(PROVIDER_CAPABILITY_IDS).toContain("native_video_gen");
    expect(ProviderCapabilityIdSchema.safeParse("native_video_gen").success).toBe(true);
    expect(ModelAuthStatusSchema.safeParse("authenticated").success).toBe(true);
    expect(ModelAuthStatusSchema.safeParse("unauthenticated").success).toBe(true);
    expect(ModelAuthStatusSchema.safeParse("unknown").success).toBe(true);

    expect(CUSTOM_CAPABILITY_RE.test("custom:3d")).toBe(true);
    expect(CUSTOM_CAPABILITY_RE.test("custom:音频")).toBe(true);
    expect(CUSTOM_CAPABILITY_RE.test("custom:")).toBe(false);
    expect(ModelCapabilityIdSchema.safeParse("custom:音频").success).toBe(true);
    expect(ModelCapabilityIdSchema.safeParse("ext:my-plugin:sfx").success).toBe(true);
    expect(MatrixColumnDefSchema.safeParse({ id: "custom:3d", label: "3D" }).success).toBe(true);
    expect(MatrixColumnDefSchema.safeParse({ id: "ext:vid:v1", label: "视频" }).success).toBe(true);
    expect(MatrixColumnDefSchema.safeParse({ id: "coding", label: "编码" }).success).toBe(false);
  });

  it("enforces pinnedCoordinator forbidding empty modelId while allowing null", () => {
    expect(
      ModelPoolConfigSchema.safeParse({
        pinnedCoordinator: null,
      }).success,
    ).toBe(true);
    expect(
      ModelPoolConfigSchema.safeParse({
        pinnedCoordinator: { providerId: "antigravity", modelId: "" },
      }).success,
    ).toBe(false);
    expect(
      ModelPoolConfigSchema.safeParse({
        pinnedCoordinator: { providerId: "antigravity", modelId: "gemini-2.5-pro" },
      }).success,
    ).toBe(true);
    expect(DEFAULT_MODEL_POOL_CONFIG.newModelPolicy).toBe("catalog_only");
    expect(DEFAULT_MODEL_POOL_CONFIG.entries).toEqual([]);
    const normalized = normalizeModelPoolConfig({
      pinnedCoordinator: { providerId: "antigravity", modelId: "   " },
      entries: [
        { providerId: "opencode2", modelId: "a", cells: { coding: "medium" } },
        { providerId: "opencode2", modelId: "A", cells: { coding: "high" } },
      ],
    });
    expect(normalized.pinnedCoordinator).toBeNull();
    expect(normalized.entries).toHaveLength(1);
  });

  it("supports ManualHandoffRequestSchema mode='auto' without providerId and rejects mode='manual' without providerId", () => {
    expect(ManualHandoffRequestSchema.safeParse({ mode: "auto" }).success).toBe(true);
    expect(
      ManualHandoffRequestSchema.safeParse({
        providerId: "antigravity",
        modelId: "gemini-2.5-pro",
      }).success,
    ).toBe(true);
    expect(ManualHandoffRequestSchema.safeParse({ mode: "manual" }).success).toBe(false);
  });

  it("extends skip reasons, selection sources, execution model sources & legacy mapping", () => {
    for (const reason of [
      "not_in_pool",
      "missing_required_capability",
      "below_difficulty_floor",
      "upward_borrow_disabled",
      "context_window_too_small",
    ]) {
      expect(DispatchSkipReasonSchema.safeParse(reason).success).toBe(true);
    }
    for (const src of [
      "matrix_exact_match",
      "matrix_upward_borrow",
      "matrix_quality_bias",
      "matrix_economy_fast",
      "matrix_retry_effort_bump",
      "matrix_downgrade_fallback",
      "stopped_matrix_empty",
    ]) {
      expect(DispatchSelectionSourceSchema.safeParse(src).success).toBe(true);
    }
    expect(ExecutionModelSourceSchema.safeParse("model_pool_dispatch").success).toBe(true);
    expect(ExecutionModelSourceSchema.safeParse("pool_upward_borrow").success).toBe(true);
    expect(mapLegacyActivityToMatrixRequirements("ui_visual")).toEqual({
      matrixRequired: ["coding", "vision"],
      metaRequired: ["tool_calling"],
      difficulty: "medium",
    });
    expect(mapLegacyActivityToMatrixRequirements("dispatch_coordinate")).toEqual({
      matrixRequired: ["text"],
      metaRequired: ["tool_calling"],
      difficulty: "medium",
    });
    expect(evaluateJointVideoGenCapability(["video_generation"], [])).toBe("native_model");
    expect(evaluateJointVideoGenCapability(["text"], ["native_video_gen"])).toBe("cli_tool");
    expect(evaluateJointVideoGenCapability(["text"], [])).toBe("none");
  });

  it("applies updated family rules (DeepSeek Flash, native video, Gemini Builder Check #2)", () => {
    const dsFlash = inferBuiltinModelProfile("opencode-go/deepseek-v3.2-flash");
    expect(dsFlash.defaultTier).toBe("low");
    expect(dsFlash.capabilities).toEqual(["text", "coding", "tool_calling", "fast_low_cost"]);
    expect(dsFlash.contextWindowK).toBe(128);

    const veo3 = inferBuiltinModelProfile("veo-3-preview");
    expect(veo3.defaultTier).toBe("high");
    expect(veo3.capabilities).toEqual(expect.arrayContaining(["video_generation", "vision"]));

    const sora = inferBuiltinModelProfile("sora-2");
    expect(sora.defaultTier).toBe("high");
    expect(sora.capabilities).toContain("video_generation");

    const runway = inferBuiltinModelProfile("runway-gen-4");
    expect(runway.defaultTier).toBe("high");
    expect(runway.capabilities).toContain("video_generation");

    const pika = inferBuiltinModelProfile("pika-2");
    expect(pika.defaultTier).toBe("medium");
    expect(pika.capabilities).toContain("video_generation");

    const gemImg = inferBuiltinModelProfile("gemini-2.5-flash-image");
    expect(gemImg.capabilities).toContain("image_generation");

    const gemPro = inferBuiltinModelProfile("gemini-2.5-pro");
    expect(gemPro.capabilities).not.toContain("image_generation");
    expect(gemPro.capabilities).not.toContain("video_generation");

    // buildDefaultMatrixEntry prefills CLI native_image_gen / native_video_gen ONLY when CLI declares them
    const entryWithoutTool = buildDefaultMatrixEntry({
      providerId: "opencode2",
      model: { id: "google-ai-plan/gemini-2.5-pro", name: "Gemini 2.5 Pro" },
      cliCapabilities: ["mcp_tools", "workspace_edit", "acp_image_input"],
    });
    expect(entryWithoutTool.cells.image_generation).toBeUndefined();
    expect(entryWithoutTool.cells.video_generation).toBeUndefined();

    const entryWithTool = buildDefaultMatrixEntry({
      providerId: "antigravity",
      model: { id: "gemini-2.5-pro", name: "Gemini 2.5 Pro" },
      cliCapabilities: ["mcp_tools", "workspace_edit", "acp_image_input", "native_image_gen", "native_video_gen"],
    });
    expect(entryWithTool.cells.image_generation).toBe("high");
    expect(entryWithTool.cells.video_generation).toBe("high");
    expect(ModelPoolEntrySchema.safeParse(entryWithTool).success).toBe(true);
  });
});

describe("resolveModelPoolDispatch pure core & pool visibility", () => {
  it("filters providers strictly to selected pool while keeping connectivity", () => {
    const pool = makeDefaultPool();
    const filtered = filterProvidersToSelectedPool(makeMatrixProviders(), pool);
    const ag = filtered.find((p) => p.id === "antigravity")!;
    const oc = filtered.find((p) => p.id === "opencode2")!;
    expect(ag.available).toBe(true);
    expect(ag.models?.map((m) => m.id)).toEqual([
      "gemini-2.5-pro",
      "gemini-2.5-flash",
      "claude-opus-4",
    ]);
    expect(ag.defaultModelId).toBe("gemini-2.5-pro");
    expect(oc.models?.map((m) => m.id)).toEqual(["opencode-go/deepseek-flash"]);
    expect(oc.defaultModelId).toBe("opencode-go/deepseek-flash");

    expect(isModelSelectedInPool(pool, "antigravity", "GEMINI-2.5-PRO")).toBe(true);
    expect(isModelSelectedInPool(pool, "antigravity", "runway-gen-4")).toBe(false);
    expect(hasAnySelectedModelForProvider(pool, "opencode2")).toBe(true);
    expect(hasAnySelectedModelForProvider(pool, "codex")).toBe(false);
    expect(isTargetAllowedByPool(pool, "opencode2", "")).toBe(true);
    expect(isTargetAllowedByPool(pool, "codex", "")).toBe(false);
    expect(isTargetAllowedByPool(pool, "", "")).toBe(true);
  });

  it("stops cleanly with stopped_matrix_empty and anonymous unselectedMatchingCount when pool is empty", () => {
    const env: ModelPoolDispatchEnv = {
      providers: makeMatrixProviders(),
      modelPool: DEFAULT_MODEL_POOL_CONFIG,
      policy: DEFAULT_MODEL_FALLBACK_POLICY,
    };
    const dec = resolveModelPoolDispatch(
      { phase: "initial", requiredTags: ["coding"], difficulty: "medium" },
      env,
    );
    expect(dec.resolved).toBe(false);
    expect(dec.selectionSource).toBe("stopped_matrix_empty");
    expect(dec.actionHint).toBe("select_models");
    expect(dec.unselectedMatchingCount).toBeGreaterThan(0);
    expect(dec.skippedCandidates).toEqual([]);
    expect(dec.reasonSummary).not.toContain("gemini-2.5-pro");
    expect(DispatchDecisionRecordSchema.safeParse(dec).success).toBe(true);
  });

  it("enforces strict '—' cell no-bypass even when CLI has native_image_gen", () => {
    const pool = makeDefaultPool();
    // Keep only claude-opus-4 (which has NO image_generation cell, though antigravity has native_image_gen)
    const onlyClaude: ModelPoolConfig = {
      ...pool,
      entries: [pool.entries[2]!],
    };
    const dec = resolveModelPoolDispatch(
      { phase: "initial", requiredTags: ["image_generation"], difficulty: "high" },
      {
        providers: makeMatrixProviders(),
        modelPool: onlyClaude,
        policy: DEFAULT_MODEL_FALLBACK_POLICY,
      },
    );
    expect(dec.resolved).toBe(false);
    expect(dec.actionHint).toBe("configure_matrix_cell");
    expect(dec.skippedCandidates.some((s) => s.reason === "missing_required_capability")).toBe(true);
    expect(dec.unselectedMatchingCount).toBeGreaterThan(0);
    expect(JSON.stringify(dec.skippedCandidates)).not.toContain("gemini-2.5-pro");
  });

  it("enforces min() effective tier across domain cols while excluding text", () => {
    const providers = makeMatrixProviders();
    providers[0]!.capabilities!.push("native_video_gen");
    const pool: ModelPoolConfig = {
      ...makeDefaultPool(),
      entries: [
        {
          providerId: "antigravity",
          modelId: "gemini-2.5-pro",
          cells: { text: "low", coding: "medium", video_generation: "high" },
        },
      ],
    };
    // [coding, text] + medium -> text does not drag coding down -> exact match
    const ok = resolveModelPoolDispatch(
      { phase: "initial", requiredTags: ["coding", "text"], difficulty: "medium" },
      { providers, modelPool: pool, policy: DEFAULT_MODEL_FALLBACK_POLICY },
    );
    expect(ok.resolved).toBe(true);
    expect(ok.selected?.effectiveTier).toBe("medium");

    // [coding, video_generation] + high -> min(medium, high) = medium < high -> blocked
    const blocked = resolveModelPoolDispatch(
      { phase: "initial", requiredTags: ["coding", "video_generation"], difficulty: "high" },
      { providers, modelPool: pool, policy: DEFAULT_MODEL_FALLBACK_POLICY },
    );
    expect(blocked.resolved).toBe(false);
    expect(blocked.skippedCandidates[0]?.reason).toBe("below_difficulty_floor");
  });

  it("splits video_generation models by difficulty and obeys allowUpwardBorrow", () => {
    const providers = makeMatrixProviders();
    providers[0]!.capabilities!.push("native_video_gen");
    const pool = makeDefaultPool();

    const lowVid = resolveModelPoolDispatch(
      { phase: "initial", requiredTags: ["video_generation"], difficulty: "low" },
      { providers, modelPool: pool, policy: DEFAULT_MODEL_FALLBACK_POLICY },
    );
    expect(lowVid.resolved).toBe(true);
    expect(lowVid.selected?.modelId).toBe("gemini-2.5-flash");
    expect(lowVid.selected?.poolRank).toBe(2);
    expect(lowVid.selected?.videoGenVia).toBe("cli_tool");

    const highVid = resolveModelPoolDispatch(
      { phase: "initial", requiredTags: ["video_generation"], difficulty: "high" },
      { providers, modelPool: pool, policy: DEFAULT_MODEL_FALLBACK_POLICY },
    );
    expect(highVid.resolved).toBe(true);
    expect(highVid.selected?.modelId).toBe("gemini-2.5-pro");
    expect(highVid.selected?.poolRank).toBe(1);

    const noBorrowMed = resolveModelPoolDispatch(
      {
        phase: "initial",
        requiredTags: ["video_generation"],
        difficulty: "medium",
        allowUpwardTierBorrow: false,
      },
      { providers, modelPool: pool, policy: { ...DEFAULT_MODEL_FALLBACK_POLICY, allowUpwardTierBorrow: false } },
    );
    expect(noBorrowMed.resolved).toBe(false);
    expect(noBorrowMed.actionHint).toBe("enable_upward_borrow");
    expect(noBorrowMed.skippedCandidates.some((s) => s.reason === "upward_borrow_disabled")).toBe(true);
  });

  it("uses contextWindowK hard guard, preferredTags/long_context tie-break, and row order", () => {
    const pool: ModelPoolConfig = {
      ...makeDefaultPool(),
      entries: [
        {
          providerId: "opencode2",
          modelId: "opencode-go/deepseek-flash",
          cells: { text: "low", coding: "low" },
          meta: { contextWindowK: 128 },
        },
        {
          providerId: "antigravity",
          modelId: "gemini-2.5-flash",
          cells: { text: "low", coding: "low", vision: "low" },
          meta: { contextWindowK: 1000, longContext: true },
        },
      ],
    };
    const dec = resolveModelPoolDispatch(
      {
        phase: "initial",
        requiredTags: ["text"],
        difficulty: "low",
        contextHints: { estimatedContextTokens: 160_000 },
      },
      { providers: makeMatrixProviders(), modelPool: pool, policy: DEFAULT_MODEL_FALLBACK_POLICY },
    );
    expect(dec.resolved).toBe(true);
    expect(dec.selected?.modelId).toBe("gemini-2.5-flash");
    expect(dec.skippedCandidates.some((s) => s.reason === "context_window_too_small")).toBe(true);
  });

  it("respects preferredTags tie-breaker before rowIndex and pure rowIndex otherwise", () => {
    const pool: ModelPoolConfig = {
      ...makeDefaultPool(),
      entries: [
        {
          providerId: "opencode2",
          modelId: "opencode-go/deepseek-flash",
          cells: { text: "low", coding: "low" },
        },
        {
          providerId: "antigravity",
          modelId: "gemini-2.5-flash",
          cells: { text: "low", coding: "low", vision: "low" },
        },
      ],
    };
    const rowOrderWin = resolveModelPoolDispatch(
      { phase: "initial", requiredTags: ["text"], difficulty: "low" },
      { providers: makeMatrixProviders(), modelPool: pool, policy: DEFAULT_MODEL_FALLBACK_POLICY },
    );
    expect(rowOrderWin.selected?.modelId).toBe("opencode-go/deepseek-flash");

    const preferredTagWin = resolveModelPoolDispatch(
      {
        phase: "initial",
        requiredTags: ["text"],
        preferredTags: ["vision"],
        difficulty: "low",
      },
      { providers: makeMatrixProviders(), modelPool: pool, policy: DEFAULT_MODEL_FALLBACK_POLICY },
    );
    expect(preferredTagWin.selected?.modelId).toBe("gemini-2.5-flash");
  });

  it("never selects unselected models during cross_cli_same_model failover", () => {
    const pool = makeDefaultPool(); // has antigravity/gemini-2.5-pro, does NOT have opencode2/google-ai-plan/gemini-2.5-pro
    const dec = resolveModelPoolDispatch(
      {
        phase: "quota_failover",
        requiredTags: ["reasoning"],
        difficulty: "high",
        currentTarget: { providerId: "antigravity", modelId: "gemini-2.5-pro" },
      },
      {
        providers: makeMatrixProviders(),
        modelPool: pool,
        policy: DEFAULT_MODEL_FALLBACK_POLICY,
        cooledPoolKeys: new Set(["antigravity:gemini"]),
      },
    );
    expect(dec.resolved).toBe(true);
    expect(dec.selected?.providerId).toBe("antigravity");
    expect(dec.selected?.modelId).toBe("claude-opus-4");
    expect(dec.selectionSource).toBe("matrix_exact_match");

    // When opencode2/google-ai-plan/gemini-2.5-pro IS selected, F2 cross_cli_same_model wins
    const withCrossCli: ModelPoolConfig = {
      ...pool,
      entries: [
        ...pool.entries,
        {
          providerId: "opencode2",
          modelId: "google-ai-plan/gemini-2.5-pro",
          cells: { text: "high", reasoning: "high", coding: "high", vision: "high" },
        },
      ],
    };
    const dec2 = resolveModelPoolDispatch(
      {
        phase: "quota_failover",
        requiredTags: ["reasoning"],
        difficulty: "high",
        currentTarget: { providerId: "antigravity", modelId: "gemini-2.5-pro" },
      },
      {
        providers: makeMatrixProviders(),
        modelPool: withCrossCli,
        policy: DEFAULT_MODEL_FALLBACK_POLICY,
        cooledPoolKeys: new Set(["antigravity:gemini"]),
      },
    );
    expect(dec2.resolved).toBe(true);
    expect(dec2.selectionSource).toBe("cross_cli_same_model");
    expect(dec2.selected?.providerId).toBe("opencode2");
    expect(dec2.selected?.modelId).toBe("google-ai-plan/gemini-2.5-pro");
  });

  it("relaxes heterogeneous review strictly within selected pool and bumps effort on high retry_escalate", () => {
    const pool = makeDefaultPool();
    const rev = resolveModelPoolDispatch(
      {
        phase: "initial",
        requiredTags: ["reasoning"],
        difficulty: "high",
        contextHints: {
          heterogeneousFrom: { providerId: "antigravity", modelId: "gemini-2.5-pro" },
        },
      },
      { providers: makeMatrixProviders(), modelPool: pool, policy: DEFAULT_MODEL_FALLBACK_POLICY },
    );
    expect(rev.resolved).toBe(true);
    expect(rev.selected?.modelId).toBe("claude-opus-4");

    const bump = resolveModelPoolDispatch(
      {
        phase: "retry_escalate",
        requiredTags: ["reasoning"],
        difficulty: "high",
        currentTarget: {
          providerId: "antigravity",
          modelId: "claude-opus-4",
          effort: "high",
        },
      },
      { providers: makeMatrixProviders(), modelPool: pool, policy: DEFAULT_MODEL_FALLBACK_POLICY },
    );
    expect(bump.resolved).toBe(true);
    expect(bump.selectionSource).toBe("matrix_retry_effort_bump");
    expect(bump.selected?.effort).toBe("xhigh");
  });

  it("supports opt-in matrix_downgrade_fallback with degradedFrom while keeping strict mode & hard media caps blocked", () => {
    const pool: ModelPoolConfig = {
      ...makeDefaultPool(),
      entries: [
        {
          providerId: "antigravity",
          modelId: "gemini-2.5-flash",
          cells: { text: "low", coding: "medium", reasoning: "low", vision: "low" },
        },
      ],
    };

    // Default strict mode stays blocked
    const strict = resolveModelPoolDispatch(
      { phase: "initial", requiredTags: ["reasoning"], difficulty: "high" },
      { providers: makeMatrixProviders(), modelPool: pool, policy: DEFAULT_MODEL_FALLBACK_POLICY },
    );
    expect(strict.resolved).toBe(false);
    expect(strict.skippedCandidates.some((s) => s.reason === "below_difficulty_floor")).toBe(true);

    // Opt-in downgrade selects best lower-difficulty match with structured degradedFrom notice
    const downgraded = resolveModelPoolDispatch(
      {
        phase: "initial",
        requiredTags: ["reasoning"],
        difficulty: "high",
        allowDifficultyDowngradeInPool: true,
      },
      { providers: makeMatrixProviders(), modelPool: pool, policy: DEFAULT_MODEL_FALLBACK_POLICY },
    );
    expect(downgraded.resolved).toBe(true);
    expect(downgraded.selectionSource).toBe("matrix_downgrade_fallback");
    expect(downgraded.selected?.modelId).toBe("gemini-2.5-flash");
    expect(downgraded.degradedFrom).toMatchObject({
      effectiveProviderId: "antigravity",
      effectiveModelId: "gemini-2.5-flash",
      reasonCode: "matrix_downgrade_fallback",
      capabilityLoss: ["difficulty:high->low"],
    });

    // Hard media capabilities never downgrade even when opt-in flag is true
    const mediaPool: ModelPoolConfig = {
      ...makeDefaultPool(),
      entries: [
        {
          providerId: "antigravity",
          modelId: "gemini-2.5-flash",
          cells: { text: "low", image_generation: "low", video_generation: "low" },
        },
      ],
    };
    const imgProviders = makeMatrixProviders();
    imgProviders[0]!.capabilities!.push("native_image_gen", "native_video_gen");
    expect(
      resolveModelPoolDispatch(
        {
          phase: "initial",
          requiredTags: ["image_generation"],
          difficulty: "high",
          allowDifficultyDowngradeInPool: true,
        },
        { providers: imgProviders, modelPool: mediaPool, policy: DEFAULT_MODEL_FALLBACK_POLICY },
      ).resolved,
    ).toBe(false);
    expect(
      resolveModelPoolDispatch(
        {
          phase: "initial",
          requiredTags: ["video_generation"],
          difficulty: "high",
          allowDifficultyDowngradeInPool: true,
        },
        { providers: imgProviders, modelPool: mediaPool, policy: DEFAULT_MODEL_FALLBACK_POLICY },
      ).resolved,
    ).toBe(false);
  });
});

describe("migrateV2ToV3ModelPool", () => {
  it("guards against empty/offline probes and keeps fresh installs empty", () => {
    const offline = migrateV2ToV3ModelPool({
      dispatchSchemaVersion: 2,
      providers: [],
      capabilityPools: {
        "reasoning:high": [{ providerId: "antigravity", modelId: "gemini-2.5-pro" }],
      },
    });
    expect(offline.deferredOffline).toBe(true);
    expect(offline.modelPool.entries).toEqual([]);

    const fresh = migrateV2ToV3ModelPool({
      dispatchSchemaVersion: 1,
      providers: makeMatrixProviders(),
      workerAgent: "antigravity",
      workerModel: "",
      dispatcherAgent: "opencode2",
      dispatcherModel: "",
      tierT1Model: "",
      tierT2Model: "",
      tierT3Model: "",
    });
    expect(fresh.isFreshEmpty).toBe(true);
    expect(fresh.deferredOffline).toBe(false);
    expect(fresh.modelPool.entries).toEqual([]);
  });

  it("migrates v2 pools, capabilityTiers, and CLI native_image_gen while dropping enabled=false dirty rules", () => {
    const res = migrateV2ToV3ModelPool({
      dispatchSchemaVersion: 2,
      dispatchPreset: "quality",
      providers: makeMatrixProviders(),
      capabilityPools: {
        "reasoning:high": [{ providerId: "antigravity", modelId: "claude-opus-4" }],
        "coding:medium": [{ providerId: "antigravity", modelId: "gemini-2.5-pro" }],
        "image_generation:any": [{ providerId: "antigravity", modelId: "gemini-2.5-pro" }],
      },
      activityRouting: {
        explore_decide: {
          enabled: false,
          defaultDifficulty: "high",
          preferredTarget: { providerId: "opencode2", modelId: "opencode-go/gpt-5-codex" },
        },
        image_create: {
          enabled: true,
          defaultDifficulty: "medium",
          preferredTarget: { providerId: "antigravity", modelId: "gemini-2.5-pro" },
        },
      },
      modelCatalogOverrides: {
        "antigravity::gemini-2.5-flash": { enabled: false },
        "antigravity::gemini-2.5-pro": {
          defaultTier: "high",
          capabilityTiers: { coding: "medium" },
          capabilities: ["text", "reasoning", "coding", "vision", "tool_calling", "long_context"],
        },
      },
    });
    expect(res.deferredOffline).toBe(false);
    expect(res.isFreshEmpty).toBe(false);
    expect(res.droppedDisabledRules).toContain("explore_decide");
    expect(res.modelPool.dispatchBias).toBe("quality");

    // Disabled activity target must NOT be seeded
    expect(
      res.modelPool.entries.some((e) => e.modelId === "opencode-go/gpt-5-codex"),
    ).toBe(false);
    // Disabled catalog override must NOT be seeded
    expect(
      res.modelPool.entries.some((e) => e.modelId === "gemini-2.5-flash"),
    ).toBe(false);

    const gem = res.modelPool.entries.find((e) => e.modelId === "gemini-2.5-pro")!;
    expect(gem).toBeDefined();
    expect(gem.cells.coding).toBe("medium");
    expect(gem.cells.reasoning).toBe("high");
    // Preserves v2 CLI image-gen routing
    expect(gem.cells.image_generation).toBe("high");
    expect(gem.meta?.toolCalling).toBe(true);
    expect(gem.meta?.longContext).toBe(true);

    // Idempotent check: running again on same input produces identical entries
    const res2 = migrateV2ToV3ModelPool({
      dispatchSchemaVersion: 2,
      dispatchPreset: "quality",
      providers: makeMatrixProviders(),
      capabilityPools: {
        "reasoning:high": [{ providerId: "antigravity", modelId: "claude-opus-4" }],
        "coding:medium": [{ providerId: "antigravity", modelId: "gemini-2.5-pro" }],
        "image_generation:any": [{ providerId: "antigravity", modelId: "gemini-2.5-pro" }],
      },
      activityRouting: {
        explore_decide: {
          enabled: false,
          defaultDifficulty: "high",
          preferredTarget: { providerId: "opencode2", modelId: "opencode-go/gpt-5-codex" },
        },
        image_create: {
          enabled: true,
          defaultDifficulty: "medium",
          preferredTarget: { providerId: "antigravity", modelId: "gemini-2.5-pro" },
        },
      },
      modelCatalogOverrides: {
        "antigravity::gemini-2.5-flash": { enabled: false },
        "antigravity::gemini-2.5-pro": {
          defaultTier: "high",
          capabilityTiers: { coding: "medium" },
          capabilities: ["text", "reasoning", "coding", "vision", "tool_calling", "long_context"],
        },
      },
    });
    expect(res2.modelPool.entries).toEqual(res.modelPool.entries);
  });
});
