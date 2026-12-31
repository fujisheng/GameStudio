import { describe, expect, it } from "vitest";
import {
  DEFAULT_MODEL_FALLBACK_POLICY,
  GSORG_READ_R0_TOOLS,
  classifyWorkItemOperationalState,
  inferBuiltinModelProfile,
  isHardMatrixCapability,
  normalizeActivityRoutingConfig,
  normalizeCapabilityPoolsConfig,
  projectMissionOperationalStatus,
  projectProgressCapsuleSummary,
  resolveModelPoolDispatch,
  type ModelPoolConfig,
  type ModelPoolDispatchProvider,
} from "../src/index.js";

function makeProviders(): ModelPoolDispatchProvider[] {
  return [
    {
      id: "codex",
      displayName: "Codex CLI",
      available: true,
      capabilities: ["workspace_edit", "mcp_tools", "effort_control"],
      defaultModelId: "gpt-4.1",
      models: [
        {
          id: "gpt-4.1",
          name: "GPT-4.1",
          defaultEffort: "medium",
          supportedEfforts: [
            { value: "low", name: "Low" },
            { value: "medium", name: "Medium" },
          ],
        },
        {
          id: "gpt-4o",
          name: "GPT-4o",
          defaultEffort: "medium",
          supportedEfforts: [{ value: "medium", name: "Medium" }],
        },
      ],
    },
    {
      id: "opencode",
      displayName: "OpenCode CLI",
      available: true,
      capabilities: ["workspace_edit", "mcp_tools"],
      defaultModelId: "custom-coder",
      models: [
        {
          id: "custom-coder",
          name: "Custom Coder",
        },
        {
          id: "unselected-reasoner",
          name: "Unselected Reasoner Pro",
        },
        {
          id: "flux-image-gen",
          name: "Flux Image Gen",
        },
      ],
    },
  ];
}

function makePool(entries: ModelPoolConfig["entries"]): ModelPoolConfig {
  return {
    version: 3,
    mode: "matrix",
    entries,
  };
}

describe("Scheme B Protocol: matrix soft/hard capability stratification, pool-only fallback, and state projector", () => {
  it("1.1 distinguishes hard vs soft matrix capabilities", () => {
    expect(isHardMatrixCapability("image_generation")).toBe(true);
    expect(isHardMatrixCapability("video_generation")).toBe(true);
    expect(isHardMatrixCapability("vision")).toBe(true);
    expect(isHardMatrixCapability("reasoning")).toBe(false);
    expect(isHardMatrixCapability("coding")).toBe(false);
    expect(isHardMatrixCapability("text")).toBe(false);
  });

  it("1.2 performs matrix_soft_capability_fallback strictly inside selected pool when reasoning is missing", () => {
    const providers = makeProviders();
    const pool = makePool([
      {
        providerId: "opencode",
        modelId: "custom-coder",
        cells: { text: "medium", coding: "medium" },
      },
    ]);

    const decision = resolveModelPoolDispatch(
      {
        activity: "explore_decide",
        difficulty: "medium",
        phase: "initial",
        allowDifficultyDowngradeInPool: true,
        allowSoftCapabilityFallbackInPool: true,
      },
      {
        providers,
        policy: DEFAULT_MODEL_FALLBACK_POLICY,
        capabilityPools: normalizeCapabilityPoolsConfig({}),
        activityRouting: normalizeActivityRoutingConfig({}, "balanced"),
        catalogOverrides: {},
        modelPool: pool,
      },
    );

    expect(decision.resolved).toBe(true);
    expect(decision.selectionSource).toBe("matrix_soft_capability_fallback");
    expect(decision.selected?.providerId).toBe("opencode");
    expect(decision.selected?.modelId).toBe("custom-coder");
    expect(decision.selected?.modelId).not.toBe("unselected-reasoner");
    expect(decision.degradedFrom).toBeTruthy();
    expect(decision.degradedFrom?.reasonCode).toBe("matrix_soft_capability_fallback");
    expect(decision.degradedFrom?.capabilityLoss).toContain("reasoning");
    expect(decision.reasonSummary).not.toContain("已停止并保留现场");
  });

  it("1.3 never falls back for hard capabilities like image_generation and omits fake retain-worktree copy", () => {
    const providers = makeProviders();
    const pool = makePool([
      {
        providerId: "opencode",
        modelId: "custom-coder",
        cells: { text: "medium", coding: "medium" },
      },
    ]);

    const decision = resolveModelPoolDispatch(
      {
        activity: "art_gen",
        difficulty: "medium",
        requiredCapabilities: ["image_generation"],
        phase: "initial",
        allowDifficultyDowngradeInPool: true,
        allowSoftCapabilityFallbackInPool: true,
      },
      {
        providers,
        policy: DEFAULT_MODEL_FALLBACK_POLICY,
        capabilityPools: normalizeCapabilityPoolsConfig({}),
        activityRouting: normalizeActivityRoutingConfig({}, "balanced"),
        catalogOverrides: {},
        modelPool: pool,
      },
    );

    expect(decision.resolved).toBe(false);
    expect(decision.selectionSource).toBe("stopped_no_qualified");
    expect(decision.reasonSummary).not.toContain("已停止并保留现场");
  });

  it("1.4 allows explicitOverride inside selected pool even if soft reasoning tag is absent, resolves modelId-only, and still blocks hard cap mismatch", () => {
    const providers = makeProviders();
    const pool = makePool([
      {
        providerId: "opencode",
        modelId: "custom-coder",
        cells: { text: "medium", coding: "medium" },
      },
    ]);

    const softExplicit = resolveModelPoolDispatch(
      {
        activity: "explore_decide",
        difficulty: "medium",
        phase: "initial",
        strictExplicitOverride: true,
        contextHints: {
          explicitOverride: {
            providerId: "",
            modelId: "custom-coder",
          },
        },
      },
      {
        providers,
        policy: DEFAULT_MODEL_FALLBACK_POLICY,
        capabilityPools: normalizeCapabilityPoolsConfig({}),
        activityRouting: normalizeActivityRoutingConfig({}, "balanced"),
        catalogOverrides: {},
        modelPool: pool,
      },
    );

    expect(softExplicit.resolved).toBe(true);
    expect(softExplicit.selectionSource).toBe("explicit_override");
    expect(softExplicit.selected?.providerId).toBe("opencode");
    expect(softExplicit.selected?.modelId).toBe("custom-coder");
    expect(softExplicit.degradedFrom?.capabilityLoss).toContain("reasoning");

    const hardExplicit = resolveModelPoolDispatch(
      {
        activity: "art_gen",
        difficulty: "medium",
        requiredCapabilities: ["image_generation"],
        phase: "initial",
        strictExplicitOverride: true,
        contextHints: {
          explicitOverride: {
            providerId: "opencode",
            modelId: "custom-coder",
          },
        },
      },
      {
        providers,
        policy: DEFAULT_MODEL_FALLBACK_POLICY,
        capabilityPools: normalizeCapabilityPoolsConfig({}),
        activityRouting: normalizeActivityRoutingConfig({}, "balanced"),
        catalogOverrides: {},
        modelPool: pool,
      },
    );

    expect(hardExplicit.resolved).toBe(false);
    expect(hardExplicit.reasonSummary).not.toContain("已停止并保留现场");
  });

  it("1.5 updates builtin model family rules for gpt-4o/gpt-4.1/regular deepseek/kimi/minimax without giving reasoning to deepseek-flash", () => {
    expect(inferBuiltinModelProfile("gpt-4o").capabilities).toContain("reasoning");
    expect(inferBuiltinModelProfile("gpt-4.1").capabilities).toContain("reasoning");
    expect(inferBuiltinModelProfile("deepseek-v3").capabilities).toContain("reasoning");
    expect(inferBuiltinModelProfile("kimi-k2").capabilities).toContain("reasoning");
    expect(inferBuiltinModelProfile("minimax-m2").capabilities).toContain("reasoning");
    expect(inferBuiltinModelProfile("deepseek-v3.2-flash").capabilities).not.toContain(
      "reasoning",
    );
  });

  it("1.6 exposes org_model_pool in GSORG_READ_R0_TOOLS and projects consistent capsule/mission/work-item states", () => {
    expect(GSORG_READ_R0_TOOLS).toContain("org_model_pool");

    const allFailedCapsule = projectProgressCapsuleSummary([
      { status: "failed" },
      { status: "failed" },
    ]);
    expect(allFailedCapsule.cardStatus).toBe("failed");
    expect(allFailedCapsule.failedCount).toBe(2);
    expect(allFailedCapsule.blockedCount).toBe(0);
    expect(allFailedCapsule.statusLabelZh).toBe("2 项失败");

    const mixedBlockedCapsule = projectProgressCapsuleSummary([
      { status: "merged" },
      { status: "waiting_human" },
    ]);
    expect(mixedBlockedCapsule.cardStatus).toBe("blocked");
    expect(mixedBlockedCapsule.doneCount).toBe(1);
    expect(mixedBlockedCapsule.blockedCount).toBe(1);
    expect(mixedBlockedCapsule.statusLabelZh).toBe("阻塞中");

    expect(
      projectMissionOperationalStatus({
        currentStatus: "in_progress",
        tickets: [{ status: "failed" }, { status: "failed" }],
        hasRunningBotTurn: false,
      }),
    ).toBe("blocked");

    expect(
      projectMissionOperationalStatus({
        currentStatus: "blocked",
        tickets: [{ status: "queued" }, { status: "failed" }],
        hasRunningBotTurn: false,
      }),
    ).toBe("in_progress");

    expect(
      classifyWorkItemOperationalState({
        workItemStatus: "in_progress",
        linkedTickets: [{ status: "failed" }, { status: "failed" }],
      }),
    ).toBe("risk_blocked");

    expect(
      classifyWorkItemOperationalState({
        workItemStatus: "in_progress",
        linkedTickets: [{ status: "running" }, { status: "failed" }],
      }),
    ).toBe("in_progress");
  });
});
