import { describe, expect, it } from "vitest";
import {
  DiscoveredProviderModelSchema,
  normalizeLegacyModelSelection,
  normalizeModelFallbackPolicy,
  normalizeTaskTypeRoutingConfig,
  parseModelDisplayMeta,
  type DiscoveredProviderModel,
} from "../src/index.js";

describe("model effort routing protocol helpers", () => {
  it("normalizes taskRouting while omitting empty effort keys and preserving non-empty effort", () => {
    const normalized = normalizeTaskTypeRoutingConfig({
      design: {
        enabled: true,
        providerId: "antigravity",
        modelId: "gemini-4-neon",
        effort: "   ",
      },
      coding: {
        enabled: true,
        providerId: "opencode2",
        modelId: "opencode-go/glm-5.4",
        effort: "max",
        fallbacks: [
          {
            providerId: "antigravity",
            modelId: "claude-opus-5-5",
            effort: "   ",
          },
          {
            providerId: "antigravity",
            modelId: "claude-opus-5-5",
            effort: "high",
          },
          {
            providerId: "antigravity",
            modelId: "claude-opus-5-5",
            effort: "high",
          },
        ],
      },
    });

    expect(normalized.design).toEqual({
      enabled: true,
      providerId: "antigravity",
      modelId: "gemini-4-neon",
    });
    expect("effort" in normalized.design).toBe(false);

    expect(normalized.coding).toEqual({
      enabled: true,
      providerId: "opencode2",
      modelId: "opencode-go/glm-5.4",
      effort: "max",
      fallbacks: [
        {
          providerId: "antigravity",
          modelId: "claude-opus-5-5",
        },
        {
          providerId: "antigravity",
          modelId: "claude-opus-5-5",
          effort: "high",
        },
      ],
    });
    expect("effort" in normalized.coding.fallbacks![0]!).toBe(false);
  });

  it("sanitizes globalFallbacks with effort-aware deduplication and omits blank effort", () => {
    const policy = normalizeModelFallbackPolicy({
      globalFallbacks: [
        { providerId: "opencode2", modelId: "opencode-go/qwen4-max", effort: "" },
        { providerId: "opencode2", modelId: "opencode-go/qwen4-max", effort: "xhigh" },
        { providerId: "opencode2", modelId: "opencode-go/qwen4-max", effort: "xhigh" },
      ],
    });

    expect(policy.globalFallbacks).toEqual([
      { providerId: "opencode2", modelId: "opencode-go/qwen4-max" },
      { providerId: "opencode2", modelId: "opencode-go/qwen4-max", effort: "xhigh" },
    ]);
    expect("effort" in policy.globalFallbacks[0]!).toBe(false);
  });

  it("parses original model display name and group cleanly", () => {
    expect(
      parseModelDisplayMeta(
        "google-ai-plan/gemini-4-neon",
        "Google AI Ultra plan / Gemini 4 Neon",
      ),
    ).toEqual({
      displayName: "Gemini 4 Neon",
      group: "Google AI Ultra plan",
    });

    expect(
      parseModelDisplayMeta("opencode-go/glm-5.4", "OpenCode Go / GLM-5.4"),
    ).toEqual({
      displayName: "GLM-5.4",
      group: "OpenCode Go",
    });

    expect(
      parseModelDisplayMeta("opencode-go/qwen3.8-max", "Qwen3.8 Max"),
    ).toEqual({
      displayName: "Qwen3.8 Max",
      group: "OpenCode Go",
    });

    expect(parseModelDisplayMeta("gemini-4-neon", "Gemini Neon")).toEqual({
      displayName: "Gemini Neon",
      group: null,
    });
  });

  it("normalizes legacy combined model+effort IDs into base model and effort", () => {
    const models: DiscoveredProviderModel[] = [
      {
        id: "gemini-4-neon",
        name: "Gemini Neon",
        displayName: "Gemini Neon",
        supportedEfforts: [
          { value: "low", name: "Low" },
          { value: "medium", name: "Medium" },
          { value: "high", name: "High" },
          { value: "xhigh", name: "Extra" },
        ],
      },
      {
        id: "claude-opus-5-5",
        name: "Claude Opus 5.5",
        displayName: "Claude Opus 5.5",
        supportedEfforts: [
          { value: "low", name: "Low" },
          { value: "medium", name: "Medium" },
          { value: "high", name: "High" },
        ],
      },
    ];

    expect(normalizeLegacyModelSelection("gemini-4-neon-high", "", models)).toEqual({
      modelId: "gemini-4-neon",
      effort: "high",
      matchedModel: models[0],
    });

    expect(normalizeLegacyModelSelection("claude-opus-5-5:low", "", models)).toEqual({
      modelId: "claude-opus-5-5",
      effort: "low",
      matchedModel: models[1],
    });

    expect(normalizeLegacyModelSelection("gemini-4-neon", "xhigh", models)).toEqual({
      modelId: "gemini-4-neon",
      effort: "xhigh",
      matchedModel: models[0],
    });

    expect(normalizeLegacyModelSelection("custom/unknown-v1", "", models)).toEqual({
      modelId: "custom/unknown-v1",
      effort: "",
      matchedModel: null,
    });
  });

  it("preserves raw supportedEfforts option values and names in DiscoveredProviderModelSchema", () => {
    const parsed = DiscoveredProviderModelSchema.parse({
      id: "gemini-4-neon",
      name: "Gemini Neon",
      defaultEffort: "high",
      supportedEfforts: [
        { value: "low", name: "Low" },
        { value: "medium", name: "Medium" },
        { value: "high", name: "High" },
        { value: "xhigh", name: "Extra" },
      ],
    });

    expect(parsed.supportedEfforts).toEqual([
      { value: "low", name: "Low" },
      { value: "medium", name: "Medium" },
      { value: "high", name: "High" },
      { value: "xhigh", name: "Extra" },
    ]);
  });
});
