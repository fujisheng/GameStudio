import fs from "node:fs";
import path from "node:path";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MODEL_FALLBACK_POLICY,
  type DispatchDecisionRecord,
  type EffectiveModelCatalogEntry,
  type ModelCatalogOverrides,
  type NormalizedActivityRoutingConfig,
  type NormalizedCapabilityPoolsConfig,
  normalizeActivityRoutingConfig,
  normalizeCapabilityPoolsConfig,
} from "@gamestudio/protocol";
import { App } from "../src/App";
import { ExecutionTraceNetworkView } from "../src/components/ExecutionTraceNetworkView";
import {
  SETTINGS_SEARCH_INDEX,
  SETTINGS_SECTIONS,
  searchSettingsCatalog,
} from "../src/lib/settings-catalog";
import { selectStudioOption } from "./helpers/select-helper";

const REPO_ROOT = path.resolve(__dirname, "../../..");

function jsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function installCapabilityDispatchMock(options?: {
  failSimulate?: boolean;
  unresolvedSimulate?: boolean;
  initialCooldowns?: Array<{
    quotaPoolKey: string;
    providerId: string;
    poolId: string;
    exhaustedAt: number;
    cooldownUntil: number;
    resetHint: string | null;
    lastError: string | null;
    source: "runtime_error" | "live_usage";
  }>;
}) {
  const now = 1_765_000_000_000;
  let overrides: ModelCatalogOverrides = {};
  let capabilityPools: NormalizedCapabilityPoolsConfig = normalizeCapabilityPoolsConfig({
    "reasoning:high": [
      { providerId: "antigravity", modelId: "gemini-4-neon", effort: "high" },
      { providerId: "opencode2", modelId: "opencode-go/deepseek-r1", effort: "high" },
    ],
    "coding:medium": [
      { providerId: "opencode2", modelId: "opencode-go/claude-sonnet-4", effort: "medium" },
      { providerId: "antigravity", modelId: "gemini-4-neon", effort: "medium" },
    ],
    "text:low": [
      { providerId: "opencode2", modelId: "opencode-go/glm-5.3-flash" },
    ],
    "vision:any": [
      { providerId: "antigravity", modelId: "gemini-4-neon" },
    ],
    "image_generation:any": [
      { providerId: "antigravity", modelId: "gemini-4-neon" },
    ],
  });
  let activityRouting: NormalizedActivityRoutingConfig = normalizeActivityRoutingConfig(
    {},
    "balanced",
  );
  let settings: Record<string, unknown> = {
    dispatcherAgent: "opencode2",
    dispatcherModel: "opencode-go/claude-sonnet-4",
    dispatcherEffort: "medium",
    workerAgent: "opencode2",
    workerModel: "opencode-go/claude-sonnet-4",
    workerEffort: "medium",
    outputLanguage: "zh-CN",
    trustLevel: "key_decisions",
    maxAutoHealRounds: 2,
    fastPathEnabled: true,
    tierT1Model: "",
    tierT2Model: "",
    tierT3Model: "",
    dailyBudgetUsd: 15,
    workerStallTimeoutSec: 900,
    evolutionMode: "approval_required",
    maxConcurrentWorkers: 3,
    mergeAutoL0: true,
    mergeStrategy: "no_ff",
    taskRouting: {
      design: { enabled: true, providerId: "", modelId: "" },
      coding: { enabled: true, providerId: "", modelId: "" },
      frontend_ui: { enabled: true, providerId: "", modelId: "" },
      art_audio: { enabled: true, providerId: "", modelId: "" },
      qa_verify: { enabled: true, providerId: "", modelId: "" },
      docs_ops: { enabled: true, providerId: "", modelId: "" },
      integration: { enabled: true, providerId: "", modelId: "" },
    },
    modelFallbackPolicy: { ...DEFAULT_MODEL_FALLBACK_POLICY },
    dispatchSchemaVersion: 2,
    dispatchPreset: "balanced",
    modelCatalogOverrides: {},
    capabilityPools,
    activityRouting,
    updatedAt: now,
  };

  let cooldowns = options?.initialCooldowns ? [...options.initialCooldowns] : [];

  const providers = [
    {
      id: "antigravity",
      displayName: "Antigravity ACP",
      available: true,
      resolvedPath: "/usr/local/bin/agy",
      version: "2.36.0",
      supportsHttpMcp: false,
      supportsStdioMcp: true,
      supportsImagePrompt: true,
      supportsEffort: true,
      capabilities: [
        "acp_image_input",
        "workspace_edit",
        "mcp_tools",
        "effort_control",
        "in_session_switch",
        "native_image_gen",
        "multi_pool_quota",
      ],
      defaultModelId: "gemini-4-neon",
      models: [
        {
          id: "gemini-4-neon",
          name: "Gemini 4 Neon",
          displayName: "Gemini 4 Neon",
          defaultEffort: "high",
          supportedEfforts: [
            { value: "low", name: "Low" },
            { value: "medium", name: "Medium" },
            { value: "high", name: "High" },
          ],
        },
        {
          id: "imagen-3",
          name: "Imagen 3",
          displayName: "Imagen 3",
        },
      ],
    },
    {
      id: "opencode2",
      displayName: "OpenCode ACP",
      available: true,
      resolvedPath: "/usr/local/bin/opencode",
      version: "1.4.2",
      supportsHttpMcp: true,
      supportsStdioMcp: true,
      supportsImagePrompt: true,
      supportsEffort: true,
      capabilities: [
        "acp_image_input",
        "workspace_edit",
        "mcp_tools",
        "effort_control",
        "in_session_switch",
        "multi_pool_quota",
      ],
      defaultModelId: "opencode-go/claude-sonnet-4",
      models: [
        {
          id: "opencode-go/claude-sonnet-4",
          name: "OpenCode Go / Claude Sonnet 4",
          displayName: "Claude Sonnet 4",
          group: "OpenCode Go",
          defaultEffort: "medium",
          supportedEfforts: [
            { value: "low", name: "Low" },
            { value: "medium", name: "Medium" },
            { value: "high", name: "High" },
          ],
        },
        {
          id: "opencode-go/deepseek-r1",
          name: "OpenCode Go / DeepSeek R1",
          displayName: "DeepSeek R1",
          group: "OpenCode Go",
          defaultEffort: "high",
          supportedEfforts: [{ value: "high", name: "High" }],
        },
        {
          id: "opencode-go/glm-5.3-flash",
          name: "OpenCode Go / GLM-5.3 Flash",
          displayName: "GLM-5.3 Flash",
          group: "OpenCode Go",
        },
      ],
    },
  ];

  const baseModels: EffectiveModelCatalogEntry[] = [
    {
      providerId: "antigravity",
      modelId: "gemini-4-neon",
      displayName: "Gemini 4 Neon",
      group: null,
      poolId: "gemini",
      enabled: true,
      capabilities: ["text", "reasoning", "coding", "vision", "tool_calling", "long_context"],
      capabilitySource: "builtin",
      defaultTier: "high",
      tierSource: "builtin",
      supportedEfforts: [
        { value: "low", name: "Low" },
        { value: "medium", name: "Medium" },
        { value: "high", name: "High" },
      ],
      defaultEffort: "high",
      effectiveVision: "native",
      effectiveImageGen: "cli_tool",
    },
    {
      providerId: "antigravity",
      modelId: "imagen-3",
      displayName: "Imagen 3",
      group: null,
      poolId: "gemini",
      enabled: true,
      capabilities: ["image_generation", "vision"],
      capabilitySource: "builtin",
      defaultTier: "medium",
      tierSource: "builtin",
      supportedEfforts: [],
      defaultEffort: null,
      effectiveVision: "native",
      effectiveImageGen: "native_model",
    },
    {
      providerId: "opencode2",
      modelId: "opencode-go/claude-sonnet-4",
      displayName: "Claude Sonnet 4",
      group: "OpenCode Go",
      poolId: "opencode-go",
      enabled: true,
      capabilities: ["text", "reasoning", "coding", "vision", "tool_calling", "long_context"],
      capabilitySource: "builtin",
      defaultTier: "medium",
      tierSource: "builtin",
      supportedEfforts: [
        { value: "low", name: "Low" },
        { value: "medium", name: "Medium" },
        { value: "high", name: "High" },
      ],
      defaultEffort: "medium",
      effectiveVision: "native",
      effectiveImageGen: "none",
    },
    {
      providerId: "opencode2",
      modelId: "opencode-go/deepseek-r1",
      displayName: "DeepSeek R1",
      group: "OpenCode Go",
      poolId: "opencode-go",
      enabled: true,
      capabilities: ["text", "reasoning", "coding", "tool_calling"],
      capabilitySource: "builtin",
      defaultTier: "high",
      tierSource: "builtin",
      supportedEfforts: [{ value: "high", name: "High" }],
      defaultEffort: "high",
      effectiveVision: "none",
      effectiveImageGen: "none",
    },
    {
      providerId: "opencode2",
      modelId: "opencode-go/glm-5.3-flash",
      displayName: "GLM-5.3 Flash",
      group: "OpenCode Go",
      poolId: "opencode-go",
      enabled: true,
      capabilities: ["text", "coding", "tool_calling", "fast_low_cost"],
      capabilitySource: "builtin",
      defaultTier: "low",
      tierSource: "builtin",
      supportedEfforts: [],
      defaultEffort: null,
      effectiveVision: "none",
      effectiveImageGen: "none",
    },
  ];

  const buildCatalogPayload = () => {
    const models = baseModels.map((m) => {
      const ov = overrides[`${m.providerId}::${m.modelId}`];
      if (!ov) return m;
      const caps = ov.capabilities ?? m.capabilities;
      return {
        ...m,
        enabled: ov.enabled !== false,
        capabilities: caps,
        capabilitySource: ov.capabilities ? ("manual" as const) : m.capabilitySource,
        defaultTier: ov.defaultTier ?? m.defaultTier,
        tierSource: ov.defaultTier ? ("manual" as const) : m.tierSource,
        effectiveVision: caps.includes("vision") ? ("native" as const) : ("none" as const),
      };
    });
    return {
      providers: providers.map((p) => ({
        id: p.id,
        displayName: p.displayName,
        available: p.available,
        version: p.version,
        supportsHttpMcp: p.supportsHttpMcp,
        supportsStdioMcp: p.supportsStdioMcp,
        supportsImagePrompt: p.supportsImagePrompt,
        supportsEffort: p.supportsEffort,
        defaultModelId: p.defaultModelId,
        capabilities: p.capabilities,
        modelCount: p.models.length,
      })),
      models,
      overrides: structuredClone(overrides),
      dispatchSchemaVersion: settings.dispatchSchemaVersion as 1 | 2,
      dispatchPreset: settings.dispatchPreset as "balanced" | "quality" | "economy" | "custom",
      capabilityPools: structuredClone(capabilityPools),
      activityRouting: structuredClone(activityRouting),
    };
  };

  const settingsPatches: Array<Record<string, unknown>> = [];
  const catalogPatches: Array<Record<string, unknown>> = [];
  const simulateCalls: Array<Record<string, unknown>> = [];
  const clearedPools: string[] = [];

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(
        typeof input === "string" ? input : input.toString(),
        "http://127.0.0.1:3900",
      );
      const method = (init?.method ?? "GET").toUpperCase();
      const p = url.pathname;

      if (p === "/api/auth/me") {
        return jsonRes({
          user: {
            id: "u-admin",
            username: "admin",
            displayName: "制作人",
            role: "admin",
            isActive: true,
            allProjects: true,
            permissions: [
              "view",
              "discuss",
              "task_manage",
              "project_manage",
              "governance_manage",
              "user_manage",
            ],
            createdAt: now,
          },
          producerMemberId: "m-admin",
        });
      }
      if (p === "/api/studio/settings" && method === "GET") {
        return jsonRes({ settings: structuredClone(settings) });
      }
      if (p === "/api/studio/settings" && method === "PATCH") {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        settingsPatches.push(body);
        if (body.capabilityPools) {
          capabilityPools = normalizeCapabilityPoolsConfig(body.capabilityPools);
        }
        if (body.activityRouting) {
          activityRouting = normalizeActivityRoutingConfig(
            body.activityRouting,
            (body.dispatchPreset as "balanced" | "quality" | "economy" | "custom") ?? "balanced",
          );
        }
        settings = {
          ...settings,
          ...body,
          capabilityPools,
          activityRouting,
          updatedAt: Number(settings.updatedAt) + 1000,
        };
        return jsonRes({ settings: structuredClone(settings) });
      }
      if (p === "/api/runtime/providers") {
        return jsonRes({ driverName: "acp", providers });
      }
      if (p === "/api/runtime/model-catalog" && method === "GET") {
        return jsonRes(buildCatalogPayload());
      }
      if (p === "/api/runtime/model-catalog" && method === "PATCH") {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          overrides?: Record<string, Record<string, unknown> | null>;
        };
        catalogPatches.push(body);
        for (const [k, v] of Object.entries(body.overrides ?? {})) {
          if (v === null) {
            delete overrides[k];
          } else {
            overrides[k] = v;
          }
        }
        return jsonRes(buildCatalogPayload());
      }
      if (p === "/api/studio/dispatch/simulate" && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        simulateCalls.push(body);
        if (options?.failSimulate) {
          return jsonRes({ message: "模拟引擎不可用" }, 500);
        }
        if (options?.unresolvedSimulate) {
          const stopped: DispatchDecisionRecord = {
            resolved: false,
            selectionSource: "stopped_no_qualified",
            reasonSummary: "当前任务需要 vision 视觉能力，已跳过纯文本模型，未静默降级。",
            effectiveRequirement: {
              activity: (body.activity as DispatchDecisionRecord["effectiveRequirement"]["activity"]) ?? "ui_visual",
              difficulty: "medium",
              minTier: "medium",
              requiredCapabilities: ["coding", "vision", "tool_calling"],
              requiredCliCapabilities: ["workspace_edit", "mcp_tools"],
            },
            fallbackPreview: [],
            skippedCandidates: [
              {
                providerId: "opencode2",
                modelId: "opencode-go/deepseek-r1",
                reason: "missing_model_capability",
                detail: "缺少 vision 视觉理解能力",
              },
            ],
          };
          return jsonRes({ decision: stopped });
        }
        const cooled = Array.isArray(body.simulateCooledPools)
          ? (body.simulateCooledPools as string[])
          : [];
        const cooledOpencode = cooled.includes("opencode2:opencode-go");
        if (body.activity === "image_create") {
          const isCliTool = cooledOpencode;
          const imgDecision: DispatchDecisionRecord = {
            resolved: true,
            selected: isCliTool
              ? {
                  providerId: "antigravity",
                  modelId: "gemini-4-neon",
                  effort: "medium",
                  effectiveTier: "high",
                  poolKey: "antigravity:gemini",
                  matchedCapabilities: ["image_generation"],
                  viaImageTool: true,
                  imageGenVia: "cli_tool",
                  imageGenSource: "Antigravity 内置生图工具",
                }
              : {
                  providerId: "opencode2",
                  modelId: "opencode-go/gpt-image-1",
                  effort: null,
                  effectiveTier: "medium",
                  poolKey: "opencode2:opencode-go",
                  matchedCapabilities: ["image_generation"],
                  viaImageTool: false,
                  imageGenVia: "native_model",
                  imageGenSource: "原生生图模型",
                },
            selectionSource: "capability_pool_ladder",
            reasonSummary: isCliTool
              ? "已选中 Antigravity 内置生图工具。"
              : "已选中原生生图模型 GPT Image 1。",
            effectiveRequirement: {
              activity: "image_create",
              difficulty: "medium",
              minTier: "medium",
              requiredCapabilities: ["image_generation"],
              requiredCliCapabilities: ["mcp_tools"],
            },
            fallbackPreview: [],
            skippedCandidates: [],
          };
          return jsonRes({ decision: imgDecision });
        }
        const decision: DispatchDecisionRecord = {
          resolved: true,
          selected: cooledOpencode
            ? {
                providerId: "antigravity",
                modelId: "gemini-4-neon",
                effort: "high",
                effectiveTier: "high",
                poolKey: "antigravity:gemini",
                matchedCapabilities: body.hasImages
                  ? ["coding", "vision", "tool_calling"]
                  : ["coding", "tool_calling"],
              }
            : {
                providerId: "opencode2",
                modelId: "opencode-go/claude-sonnet-4",
                effort: "medium",
                effectiveTier: "medium",
                poolKey: "opencode2:opencode-go",
                matchedCapabilities: body.hasImages
                  ? ["coding", "vision", "tool_calling"]
                  : ["coding", "tool_calling"],
              },
          selectionSource: cooledOpencode ? "tier_upward_borrow" : "capability_pool_ladder",
          reasonSummary: cooledOpencode
            ? "已跳过冷却池 opencode2:opencode-go，向上借档命中 Antigravity / Gemini 4 Neon。"
            : "已按主力编码梯队命中 OpenCode / Claude Sonnet 4。",
          effectiveRequirement: {
            activity: (body.activity as DispatchDecisionRecord["effectiveRequirement"]["activity"]) ?? "code_build",
            difficulty: "medium",
            minTier: "medium",
            requiredCapabilities: body.hasImages
              ? ["coding", "vision", "tool_calling"]
              : ["coding", "tool_calling"],
            requiredCliCapabilities: ["workspace_edit", "mcp_tools"],
          },
          fallbackPreview: [
            {
              providerId: "antigravity",
              modelId: "gemini-4-neon",
              poolKey: "antigravity:gemini",
            },
          ],
          skippedCandidates: [
            {
              providerId: "opencode2",
              modelId: "opencode-go/deepseek-r1",
              reason: "missing_model_capability",
              detail: "缺少 vision 视觉理解能力",
            },
            ...(cooledOpencode
              ? [
                  {
                    providerId: "opencode2",
                    modelId: "opencode-go/claude-sonnet-4",
                    reason: "pool_cooldown" as const,
                    detail: "模拟冷却池 opencode2:opencode-go",
                  },
                ]
              : []),
          ],
        };
        return jsonRes({ decision });
      }
      if (p === "/api/runtime/quota-cooldowns" && method === "GET") {
        return jsonRes({ cooldowns });
      }
      if (p.startsWith("/api/runtime/quota-cooldowns/") && method === "DELETE") {
        const poolKey = decodeURIComponent(p.slice("/api/runtime/quota-cooldowns/".length));
        clearedPools.push(poolKey);
        cooldowns = cooldowns.filter((c) => c.quotaPoolKey !== poolKey);
        return jsonRes({ cleared: true, cooldowns });
      }
      if (p === "/api/runtime/usage") {
        return jsonRes({
          usage: {
            generatedAt: now,
            dailyBudgetUsd: settings.dailyBudgetUsd,
            overall: {
              level: "plenty",
              label: "充裕",
              ratio: 0.2,
              percent: 20,
              enabledCount: 2,
              measurableCount: 0,
              unavailableCount: 2,
              bottleneckId: null,
              bottleneckName: null,
              totalTodayRuns: 0,
              totalActiveRuns: 0,
              totalTodayTokens: 0,
              totalTodayCostUsd: 0,
            },
            items: [],
            quotaCooldowns: cooldowns,
          },
        });
      }
      if (p === "/api/runtime/status") {
        return jsonRes({
          status: {
            available: true,
            appRunning: true,
            reachable: true,
            driverName: "acp",
            runtimeId: "self-hosted-acp",
            appVersion: "2.36.0",
            hosts: [],
            agents: [],
            providers,
            error: null,
          },
        });
      }
      if (p === "/api/projects") return jsonRes({ projects: [] });
      if (p === "/api/dispatch/overview") return jsonRes({ projects: [], pendingDecisions: [] });
      if (p === "/api/inbox") return jsonRes({ blockers: [], gates: [] });
      if (p === "/api/chats") return jsonRes({ chats: [] });
      if (p === "/api/skills") return jsonRes({ skills: [] });
      if (p === "/api/workflows/templates") return jsonRes({ templates: [] });
      if (p === "/api/workflows/runs") return jsonRes({ runs: [] });
      if (p === "/api/client/connect-info") {
        return jsonRes({ localUrl: "http://127.0.0.1:3900", lanUrls: [], recommendedMobileUrl: null, relay: null });
      }
      if (p === "/api/relay/config") {
        return jsonRes({
          config: {
            enabled: false,
            relayUrl: "",
            nodeId: "n1",
            nodeName: "GS",
            allowInsecureLan: false,
            hasRelaySecret: false,
            hasClientToken: false,
            endpointUrl: null,
            status: { state: "disabled", latencyMs: null, lastError: null, connectedAt: null },
          },
        });
      }
      if (p === "/api/lan/status") {
        return jsonRes({
          enabled: false,
          udpPort: 39010,
          mdnsActive: false,
          serverName: "GS",
          pendingRequests: [],
          pairedDevices: [],
        });
      }
      return jsonRes({});
    }),
  );

  return { settingsPatches, catalogPatches, simulateCalls, clearedPools };
}

async function openSettingsSection(
  user: ReturnType<typeof userEvent.setup>,
  section: "models" | "quotas",
) {
  await user.click(await screen.findByTestId("account-menu-trigger"));
  const menu = await screen.findByTestId("account-menu-popover");
  await user.click(within(menu).getByTestId("nav-settings"));
  const settingsView = await screen.findByTestId("studio-settings-view");
  await user.click(within(settingsView).getByTestId(`settings-nav-${section}`));
  return settingsView;
}

describe("Capability-Driven Model Dispatch Settings UI (Phase 3)", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("renders preset bar, CLI capability badges, expandable catalog with search/filter, inline override auto-save and reset", async () => {
    const { settingsPatches, catalogPatches } = installCapabilityDispatchMock();
    const user = userEvent.setup();
    render(<App />);

    const settingsView = await openSettingsSection(user, "models");
    expect(settingsView.querySelectorAll("select")).toHaveLength(0);
    expect(settingsView.textContent).not.toContain("岗位");

    // Zero Save buttons in models view
    const saveBtns = within(settingsView)
      .getAllByRole("button")
      .filter((b) => /^(保存|保存更改|保存配置|保存设置)$/.test((b.textContent ?? "").trim()));
    expect(saveBtns).toEqual([]);

    // Preset selector switches balanced -> quality and auto-saves v2 payload
    const presetSelect = await within(settingsView).findByTestId("settings-dispatch-preset-select");
    await selectStudioOption(user, presetSelect, "quality");
    await waitFor(() => {
      expect(settingsPatches.some((p) => p.dispatchPreset === "quality")).toBe(true);
    });
    const qualityPatch = settingsPatches.find((p) => p.dispatchPreset === "quality")!;
    expect(qualityPatch.dispatchSchemaVersion).toBe(2);
    expect(
      (qualityPatch.activityRouting as NormalizedActivityRoutingConfig).code_build.defaultDifficulty,
    ).toBe("high");

    // CLI capability badges rendered
    expect(await within(settingsView).findByTestId("acp-provider-cap-antigravity-acp_image_input")).toHaveTextContent("传图");
    expect(within(settingsView).getByTestId("acp-provider-cap-antigravity-native_image_gen")).toHaveTextContent("生图工具");
    expect(within(settingsView).getByTestId("acp-provider-cap-opencode2-multi_pool_quota")).toHaveTextContent("多池");

    // Expand OpenCode model catalog, filter by vision, search, edit capability, and reset
    await user.click(within(settingsView).getByTestId("catalog-provider-toggle-opencode2"));
    const catalogBox = await within(settingsView).findByTestId("catalog-provider-models-opencode2");
    expect(within(catalogBox).getByTestId("catalog-model-row-opencode2-opencode-go/deepseek-r1")).toBeInTheDocument();

    await user.click(within(catalogBox).getByTestId("catalog-filter-opencode2-vision"));
    expect(within(catalogBox).queryByTestId("catalog-model-row-opencode2-opencode-go/deepseek-r1")).toBeNull();
    expect(within(catalogBox).getByTestId("catalog-model-row-opencode2-opencode-go/claude-sonnet-4")).toBeInTheDocument();

    await user.click(within(catalogBox).getByTestId("catalog-filter-opencode2-all"));
    await user.type(within(catalogBox).getByTestId("catalog-model-search-opencode2"), "deepseek");
    expect(within(catalogBox).getByTestId("catalog-model-row-opencode2-opencode-go/deepseek-r1")).toBeInTheDocument();
    expect(within(catalogBox).queryByTestId("catalog-model-row-opencode2-opencode-go/claude-sonnet-4")).toBeNull();

    await user.click(within(catalogBox).getByTestId("catalog-model-edit-opencode2-opencode-go/deepseek-r1"));
    const editor = await within(catalogBox).findByTestId("catalog-model-editor-opencode2-opencode-go/deepseek-r1");
    await user.click(within(editor).getByTestId("catalog-model-cap-opencode2-opencode-go/deepseek-r1-vision"));
    await waitFor(() => expect(catalogPatches.length).toBeGreaterThanOrEqual(1));
    expect(catalogPatches[0]).toMatchObject({
      overrides: {
        "opencode2::opencode-go/deepseek-r1": expect.objectContaining({
          capabilities: expect.arrayContaining(["vision"]),
        }),
      },
    });
    await waitFor(() => {
      expect(
        within(catalogBox).getByTestId("catalog-model-source-opencode2-opencode-go/deepseek-r1"),
      ).toHaveTextContent("手动覆写");
    });

    // Reset override sends null
    await user.click(within(editor).getByTestId("catalog-model-reset-opencode2-opencode-go/deepseek-r1"));
    await waitFor(() => {
      expect(catalogPatches.some((p) => (p.overrides as Record<string, unknown>)["opencode2::opencode-go/deepseek-r1"] === null)).toBe(true);
    });
  });

  it("supports 5 capability ladders reorder/add/remove and 8 task activity routing overrides", async () => {
    const { settingsPatches } = installCapabilityDispatchMock();
    const user = userEvent.setup();
    render(<App />);

    const settingsView = await openSettingsSection(user, "models");

    // All 5 ladders exist
    for (const key of [
      "reasoning:high",
      "coding:medium",
      "text:low",
      "vision:any",
      "image_generation:any",
    ]) {
      expect(await within(settingsView).findByTestId(`settings-ladder-${key}`)).toBeInTheDocument();
    }

    // Reorder coding:medium (#2 -> #1) auto-saves and switches preset to custom
    await user.click(within(settingsView).getByTestId("settings-ladder-up-coding:medium-1"));
    await waitFor(() => {
      const hit = settingsPatches.find(
        (p) =>
          p.dispatchPreset === "custom" &&
          (p.capabilityPools as NormalizedCapabilityPoolsConfig)?.["coding:medium"]?.[0]?.providerId ===
            "antigravity",
      );
      expect(hit).toBeDefined();
    });

    // Add weak model to reasoning:high shows warning badge
    await user.click(within(settingsView).getByTestId("settings-ladder-add-reasoning:high"));
    await selectStudioOption(
      user,
      within(settingsView).getByTestId("settings-ladder-provider-reasoning:high-2"),
      "opencode2",
    );
    await selectStudioOption(
      user,
      within(settingsView).getByTestId("settings-ladder-model-reasoning:high-2"),
      "opencode-go/glm-5.3-flash",
    );
    expect(
      await within(settingsView).findByTestId("settings-ladder-warn-reasoning:high-2"),
    ).toBeInTheDocument();

    // Remove the added row
    await user.click(within(settingsView).getByTestId("settings-ladder-remove-reasoning:high-2"));

    // All 8 activities exist + change difficulty + expand override & set allowed CLI
    for (const actId of [
      "dispatch_coordinate",
      "explore_decide",
      "code_build",
      "ui_visual",
      "verify_review",
      "merge_resolve",
      "image_create",
      "quick_assist",
    ]) {
      expect(within(settingsView).getByTestId(`settings-activity-row-${actId}`)).toBeInTheDocument();
    }

    await selectStudioOption(
      user,
      within(settingsView).getByTestId("settings-activity-difficulty-quick_assist"),
      "medium",
    );
    await waitFor(() => {
      expect(
        settingsPatches.some(
          (p) =>
            (p.activityRouting as NormalizedActivityRoutingConfig)?.quick_assist?.defaultDifficulty ===
            "medium",
        ),
      ).toBe(true);
    });

    await user.click(within(settingsView).getByTestId("settings-activity-override-toggle-code_build"));
    await user.click(within(settingsView).getByTestId("settings-activity-allow-code_build-antigravity"));
    await waitFor(() => {
      expect(
        settingsPatches.some(
          (p) =>
            (p.activityRouting as NormalizedActivityRoutingConfig)?.code_build?.allowedProviders?.includes(
              "antigravity",
            ),
        ),
      ).toBe(true);
    });
  });

  it("opens lazy DispatchSimulatorDialog, runs simulation with hasImages & cool primary, renders skipped reasons", async () => {
    const { simulateCalls } = installCapabilityDispatchMock();
    const user = userEvent.setup();
    render(<App />);

    const settingsView = await openSettingsSection(user, "models");
    await user.click(within(settingsView).getByTestId("open-dispatch-simulator-button"));

    const dialog = await screen.findByTestId("dispatch-simulator-dialog");
    await waitFor(() => {
      expect(within(dialog).getByTestId("simulator-result")).toHaveTextContent("Claude Sonnet 4");
    });

    await user.click(within(dialog).getByTestId("simulator-has-images-toggle"));
    await user.click(within(dialog).getByTestId("simulator-cool-primary-toggle"));

    await waitFor(() => {
      expect(
        simulateCalls.some(
          (c) =>
            c.hasImages === true &&
            Array.isArray(c.simulateCooledPools) &&
            (c.simulateCooledPools as string[]).includes("opencode2:opencode-go"),
        ),
      ).toBe(true);
    });

    await waitFor(() => {
      expect(within(dialog).getByTestId("simulator-result")).toHaveTextContent("向上借档");
    });
    const skipped = within(dialog).getByTestId("simulator-skipped-list");
    expect(skipped).toHaveTextContent("缺少模型能力");
    expect(skipped).toHaveTextContent("额度池冷却中");
  });

  it("Phase 4: renders 原生生图模型 / CLI 生图工具 badges in simulator and 原生生图 preview in ActivityRoutingPanel", async () => {
    installCapabilityDispatchMock();
    const user = userEvent.setup();
    render(<App />);

    const settingsView = await openSettingsSection(user, "models");
    expect(within(settingsView).getByTestId("settings-activity-preview-image_create")).toHaveTextContent(
      /原生生图|CLI生图/,
    );

    await user.click(within(settingsView).getByTestId("open-dispatch-simulator-button"));
    const dialog = await screen.findByTestId("dispatch-simulator-dialog");
    await selectStudioOption(
      user,
      within(dialog).getByTestId("simulator-activity-select"),
      "image_create",
    );
    await waitFor(() => {
      expect(within(dialog).getByTestId("simulator-result")).toHaveTextContent("原生生图模型");
    });

    await user.click(within(dialog).getByTestId("simulator-cool-primary-toggle"));
    await waitFor(() => {
      expect(within(dialog).getByTestId("simulator-result")).toHaveTextContent("CLI 生图工具");
    });
  });

  it("renders quotas failover policy with 5 toggles, cooldown reset, no globalFallbacks editor, and jump link to ladders", async () => {
    const now = Date.now();
    const { settingsPatches, clearedPools } = installCapabilityDispatchMock({
      initialCooldowns: [
        {
          quotaPoolKey: "opencode2:opencode-go",
          providerId: "opencode2",
          poolId: "opencode-go",
          exhaustedAt: now - 30_000,
          cooldownUntil: now + 10 * 60_000,
          resetHint: "rate_limit",
          lastError: "429 Too Many Requests",
          source: "runtime_error",
        },
      ],
    });
    const user = userEvent.setup();
    render(<App />);

    const settingsView = await openSettingsSection(user, "quotas");
    expect(within(settingsView).getByTestId("settings-model-failover-card")).toHaveTextContent(
      "回退与容灾策略",
    );
    expect(within(settingsView).queryByTestId("settings-global-fallback-add")).toBeNull();

    // New policy toggles auto-save
    await user.click(within(settingsView).getByTestId("settings-failover-upward-borrow"));
    await user.click(within(settingsView).getByTestId("settings-failover-429-cooldown"));
    await waitFor(() => {
      expect(
        settingsPatches.some(
          (p) =>
            (p.modelFallbackPolicy as Record<string, unknown>)?.allowUpwardTierBorrow === false &&
            (p.modelFallbackPolicy as Record<string, unknown>)?.treatRepeatedRateLimitAsCooldown ===
              false,
        ),
      ).toBe(true);
    });

    // Reset cooldown pool
    const resetBtn = await within(settingsView).findByTestId(
      "settings-quota-cooldown-reset-opencode2:opencode-go",
    );
    await user.click(resetBtn);
    await waitFor(() => expect(clearedPools).toEqual(["opencode2:opencode-go"]));

    // Jump link goes to models section
    await user.click(within(settingsView).getByTestId("settings-goto-capability-ladders"));
    expect(within(settingsView).getByTestId("settings-nav-models")).toHaveAttribute(
      "data-active",
      "true",
    );
    expect(within(settingsView).getByTestId("settings-capability-ladders-card")).toBeInTheDocument();
  });

  it("renders new dispatch source, effective tier, effort, capabilities and reasonSummary in ExecutionTraceNetworkView", () => {
    render(
      <ExecutionTraceNetworkView
        trace={{
          projectId: "p1",
          selectedBatchId: "b1",
          coordinator: {
            agentId: "opencode2",
            modelId: "opencode-go/claude-sonnet-4",
            effectiveModelLabel: "Claude Sonnet 4",
            modelSource: "activity_preferred",
            status: "working",
          },
          batches: [],
          nodes: [
            {
              id: "coordinator",
              kind: "coordinator",
              label: "主代理 · 总控",
              roleLabel: "总控",
              jobId: null,
              taskTitle: null,
              agentId: "opencode2",
              modelId: "opencode-go/claude-sonnet-4",
              effectiveModelLabel: "Claude Sonnet 4",
              modelTier: null,
              modelSource: "activity_preferred",
              worktreeMode: null,
              status: "working",
              attemptNo: null,
              dependsOnJobIds: [],
              startedAt: 1,
              finishedAt: null,
              durationMs: null,
              deliverablesCount: 0,
              costUsd: 0,
            },
            {
              id: "worker:j1",
              kind: "worker",
              label: "界面开发 · 还原设置页",
              roleLabel: "界面开发",
              jobId: "j1",
              taskTitle: "还原设置页",
              agentId: "antigravity",
              modelId: "gemini-4-neon",
              effectiveModelLabel: "Gemini 4 Neon",
              modelTier: "t3",
              modelEffort: "high",
              activityId: "ui_visual",
              modelSource: "tier_upward_borrow",
              dispatchDecision: {
                resolved: true,
                selected: {
                  providerId: "antigravity",
                  modelId: "gemini-4-neon",
                  effort: "high",
                  effectiveTier: "high",
                  poolKey: "antigravity:gemini",
                  matchedCapabilities: ["coding", "vision"],
                },
                selectionSource: "tier_upward_borrow",
                reasonSummary: "标准视觉池冷却，向上借档命中 Gemini 4 Neon。",
                effectiveRequirement: {
                  activity: "ui_visual",
                  difficulty: "medium",
                  minTier: "medium",
                  requiredCapabilities: ["coding", "vision"],
                  requiredCliCapabilities: ["workspace_edit", "mcp_tools"],
                },
                fallbackPreview: [],
                skippedCandidates: [],
              },
              worktreeMode: "isolated_worktree",
              status: "running",
              attemptNo: 1,
              dependsOnJobIds: [],
              startedAt: 1,
              finishedAt: null,
              durationMs: null,
              deliverablesCount: 0,
              costUsd: 0,
            },
          ],
          edges: [],
          steps: [],
        }}
        loading={false}
        error={null}
        scope="latest"
        selectedBatchId="b1"
        onSelectBatch={vi.fn()}
        onRefresh={vi.fn()}
        onOpenJobReport={vi.fn()}
        onOpenJobLogs={vi.fn()}
      />,
    );

    const card = screen.getByTestId("trace-worker-card-j1");
    expect(card).toHaveTextContent("向上借档");
    expect(card).toHaveTextContent("高阶");
    expect(card).toHaveTextContent("推理: high");
    const decisionEl = screen.getByTestId("trace-worker-decision-j1");
    expect(decisionEl).toHaveTextContent("编码");
    expect(decisionEl).toHaveTextContent("视觉");
    expect(decisionEl).toHaveTextContent("标准视觉池冷却，向上借档命中 Gemini 4 Neon。");
  });

  it("enforces zero user-visible '岗位' wording across settings catalog, help copy, views, protocol and docs", () => {
    // 1. Settings catalog & search index
    for (const sec of SETTINGS_SECTIONS) {
      expect(sec.label).not.toContain("岗位");
      expect(sec.description).not.toContain("岗位");
    }
    for (const entry of SETTINGS_SEARCH_INDEX) {
      expect(entry.title).not.toContain("岗位");
      expect(entry.description).not.toContain("岗位");
      expect(entry.keywords.join(" ")).not.toContain("岗位");
    }
    expect(searchSettingsCatalog("岗位")).toEqual([]);
    expect(searchSettingsCatalog("梯队").some((r) => r.anchorId === "settings-capability-ladders-section")).toBe(true);
    expect(searchSettingsCatalog("模拟器").some((r) => r.anchorId === "settings-activity-routing-section")).toBe(true);

    // 2. Static source scan
    const filesToCheck = [
      "apps/web/src/components/StudioSettingsView.tsx",
      "apps/web/src/components/settings/ModelCatalogPanel.tsx",
      "apps/web/src/components/settings/CapabilityLaddersPanel.tsx",
      "apps/web/src/components/settings/ActivityRoutingPanel.tsx",
      "apps/web/src/components/settings/DispatchSimulatorDialog.tsx",
      "apps/web/src/components/settings/SettingsControls.tsx",
      "apps/web/src/lib/settings-catalog.ts",
      "apps/web/src/lib/ui-help-copy.ts",
      "apps/web/src/components/ProjectCapabilitiesView.tsx",
      "apps/web/src/components/ProjectKnowledgeBaseView.tsx",
      "apps/web/src/components/right-dock/execution-pane-shared.tsx",
      "packages/protocol/src/report-annotations.ts",
      "apps/server/src/services/task-report-service.ts",
      "docs/art/ui-design-system.md",
    ];
    const hits: string[] = [];
    for (const rel of filesToCheck) {
      const content = fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
      if (content.includes("岗位")) {
        hits.push(rel);
      }
    }
    expect(hits).toEqual([]);
  });
});
