import fs from "node:fs";
import path from "node:path";
import { cleanup, render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MODEL_FALLBACK_POLICY,
  resolveModelPoolDispatch,
  type ModelPoolConfig,
} from "@gamestudio/protocol";
import {
  addCustomColumn,
  computeMatrixPreviewHighlight,
  pickRecommendedStarterModels,
  pinPreferredFamily,
  removeCustomColumn,
  reorderMatrixRow,
  setMatrixCell,
} from "../src/lib/model-pool-ui";
import type { DiscoveredCatalogModelEntry, DiscoveredProviderInfo } from "../src/lib/api";
import { CapabilityMatrixPanel } from "../src/components/settings/CapabilityMatrixPanel";
import { GlobalDispatchPreferencesSection } from "../src/components/settings/GlobalDispatchPreferencesSection";
import { MatrixEmptyOnboarding } from "../src/components/settings/MatrixEmptyOnboarding";
import { ModelPickerModal } from "../src/components/settings/ModelPickerModal";
import DispatchSimulatorDialog from "../src/components/settings/DispatchSimulatorDialog";
import { ComposerModelSelector } from "../src/components/composer/ComposerModelSelector";
import { ManualHandoffForm } from "../src/components/right-dock/execution-pane-shared";
import { MemberTemplateEditorModal } from "../src/components/team/MemberTemplateEditorModal";
import { ToastProvider } from "../src/components/ui/Toast";
import { StudioProvider } from "../src/lib/store";
import { api } from "../src/lib/api";
import { selectStudioOption } from "./helpers/select-helper";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const TEST_PROVIDERS: DiscoveredProviderInfo[] = [
  {
    id: "antigravity",
    displayName: "Antigravity ACP",
    available: true,
    resolvedPath: "/usr/local/bin/agy",
    version: "1.2.0",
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
      "native_image_gen",
      "native_video_gen",
      "multi_pool_quota",
    ],
    models: [
      {
        id: "gemini-2.5-pro",
        name: "Gemini 2.5 Pro",
        displayName: "Gemini 2.5 Pro",
        defaultEffort: "high",
        supportedEfforts: [
          { value: "low", name: "低" },
          { value: "medium", name: "中" },
          { value: "high", name: "高" },
        ],
        contextWindowK: 1000,
      },
      {
        id: "gemini-2.5-flash",
        name: "Gemini 2.5 Flash",
        displayName: "Gemini 2.5 Flash",
        contextWindowK: 1000,
      },
      {
        id: "claude-opus-4",
        name: "Claude Opus 4",
        displayName: "Claude Opus 4",
        contextWindowK: 200,
      },
      {
        id: "secret-unselected-pro",
        name: "Secret Unselected Pro",
        displayName: "Secret Unselected Pro",
        contextWindowK: 200,
      },
    ],
  },
  {
    id: "opencode2",
    displayName: "OpenCode ACP",
    available: true,
    resolvedPath: "/usr/local/bin/opencode",
    version: "2.0.0",
    supportsHttpMcp: true,
    supportsStdioMcp: true,
    capabilities: ["workspace_edit", "mcp_tools", "in_session_switch"],
    models: [
      {
        id: "deepseek/deepseek-flash",
        name: "DeepSeek Flash",
        displayName: "DeepSeek Flash",
        contextWindowK: 128,
      },
      {
        id: "unauth-provider/hidden-model",
        name: "Hidden Unauth Model",
        displayName: "Hidden Unauth Model",
        authStatus: "unauthenticated",
        contextWindowK: 128,
      },
    ],
  },
];

const TEST_POOL: ModelPoolConfig = {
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
      defaultEffort: "high",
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
      },
    },
    {
      providerId: "opencode2",
      modelId: "deepseek/deepseek-flash",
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

const TEST_DISCOVERED: DiscoveredCatalogModelEntry[] = [
  {
    providerId: "antigravity",
    modelId: "gemini-2.5-pro",
    displayName: "Gemini 2.5 Pro",
    group: "Gemini",
    poolId: "gemini",
    defaultEffort: "high",
    supportedEfforts: [{ value: "high", name: "高" }],
    contextWindowK: 1000,
    capabilities: ["text", "reasoning", "coding", "vision", "tool_calling", "long_context"],
    capabilitySource: "builtin",
    defaultTier: "high",
    capabilityTiers: {},
    tierSource: "builtin",
    effectiveVision: "native",
    effectiveImageGen: "cli_tool",
    effectiveVideoGen: "cli_tool",
    enabled: true,
    inPool: true,
    authStatus: "unknown",
    isFreeTier: false,
    isNew: false,
    defaultCells: { text: "high", reasoning: "high", coding: "high", vision: "high", image_generation: "high", video_generation: "high" },
  },
  {
    providerId: "antigravity",
    modelId: "gemini-2.5-flash",
    displayName: "Gemini 2.5 Flash",
    group: "Gemini",
    poolId: "gemini",
    defaultEffort: null,
    supportedEfforts: [],
    contextWindowK: 1000,
    capabilities: ["text", "coding", "vision", "fast_low_cost"],
    capabilitySource: "builtin",
    defaultTier: "low",
    capabilityTiers: {},
    tierSource: "builtin",
    effectiveVision: "native",
    effectiveImageGen: "cli_tool",
    effectiveVideoGen: "cli_tool",
    enabled: true,
    inPool: true,
    authStatus: "unknown",
    isFreeTier: false,
    isNew: false,
    defaultCells: { text: "low", coding: "low", vision: "low" },
  },
  {
    providerId: "antigravity",
    modelId: "claude-opus-4",
    displayName: "Claude Opus 4",
    group: "Claude",
    poolId: "3p",
    defaultEffort: null,
    supportedEfforts: [],
    contextWindowK: 200,
    capabilities: ["text", "reasoning", "coding", "vision"],
    capabilitySource: "builtin",
    defaultTier: "high",
    capabilityTiers: {},
    tierSource: "builtin",
    effectiveVision: "native",
    effectiveImageGen: "cli_tool",
    effectiveVideoGen: "none",
    enabled: true,
    inPool: true,
    authStatus: "unknown",
    isFreeTier: false,
    isNew: false,
    defaultCells: { text: "high", reasoning: "high", coding: "high", vision: "high" },
  },
  {
    providerId: "antigravity",
    modelId: "secret-unselected-pro",
    displayName: "Secret Unselected Pro",
    group: "Other",
    poolId: "gemini",
    defaultEffort: null,
    supportedEfforts: [],
    contextWindowK: 200,
    capabilities: ["text", "reasoning", "coding"],
    capabilitySource: "builtin",
    defaultTier: "high",
    capabilityTiers: {},
    tierSource: "builtin",
    effectiveVision: "none",
    effectiveImageGen: "none",
    effectiveVideoGen: "none",
    enabled: true,
    inPool: false,
    authStatus: "authenticated",
    isFreeTier: false,
    isNew: true,
    defaultCells: { text: "high", reasoning: "high", coding: "high" },
  },
  {
    providerId: "opencode2",
    modelId: "unauth-provider/hidden-model",
    displayName: "Hidden Unauth Model",
    group: "Other",
    poolId: "unauth-provider",
    defaultEffort: null,
    supportedEfforts: [],
    contextWindowK: 128,
    capabilities: ["text", "coding"],
    capabilitySource: "builtin",
    defaultTier: "medium",
    capabilityTiers: {},
    tierSource: "builtin",
    effectiveVision: "none",
    effectiveImageGen: "none",
    effectiveVideoGen: "none",
    enabled: true,
    inPool: false,
    authStatus: "unauthenticated",
    isFreeTier: false,
    isNew: false,
    defaultCells: { text: "medium", coding: "medium" },
  },
];

describe("model-pool-ui pure helpers", () => {
  it("deletes cell key on null (strict — single source of truth) and cleans custom columns across rows", () => {
    const cleared = setMatrixCell(
      TEST_POOL,
      "antigravity",
      "gemini-2.5-pro",
      "image_generation",
      null,
    );
    expect(
      "image_generation" in cleared.entries[0]!.cells,
    ).toBe(false);

    const added = addCustomColumn(cleared, "3D");
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.column.id).toBe("custom:3d");

    const withCell = setMatrixCell(
      added.nextPool,
      "antigravity",
      "gemini-2.5-pro",
      added.column.id,
      "high",
    );
    expect(withCell.entries[0]!.cells["custom:3d"]).toBe("high");

    const removed = removeCustomColumn(withCell, added.column.id);
    expect(removed.customTags).toHaveLength(0);
    expect("custom:3d" in removed.entries[0]!.cells).toBe(false);
  });

  it("reorders rows and pins preferred family while keeping relative order", () => {
    const moved = reorderMatrixRow(TEST_POOL, 3, 0);
    expect(moved.entries[0]!.modelId).toBe("deepseek/deepseek-flash");

    const pinned = pinPreferredFamily(moved, "gemini");
    expect(pinned.entries[0]!.modelId).toBe("gemini-2.5-pro");
    expect(pinned.entries[1]!.modelId).toBe("gemini-2.5-flash");
  });

  it("matches resolveModelPoolDispatch() identically in computeMatrixPreviewHighlight()", () => {
    const preview = computeMatrixPreviewHighlight({
      modelPool: TEST_POOL,
      providers: TEST_PROVIDERS,
      policy: DEFAULT_MODEL_FALLBACK_POLICY,
      requiredTags: ["vision", "coding"],
      difficulty: "high",
      hasImages: false,
      coolPrimaryPool: false,
    });
    const direct = resolveModelPoolDispatch(
      {
        requiredTags: ["vision", "coding"],
        difficulty: "high",
        phase: "initial",
        contextHints: { hasImages: false },
      },
      {
        providers: TEST_PROVIDERS,
        modelPool: TEST_POOL,
        policy: DEFAULT_MODEL_FALLBACK_POLICY,
      },
    );
    expect(preview.decision.selected).toEqual(direct.selected);
    expect(preview.decision.fallbackPreview).toEqual(direct.fallbackPreview);
    expect(preview.rowStateByKey.get("antigravity::gemini-2.5-pro")?.kind).toBe("primary");
    expect(preview.rowStateByKey.get("antigravity::claude-opus-4")?.kind).toBe("fallback");
    expect(preview.rowStateByKey.get("opencode2::deepseek/deepseek-flash")?.kind).toBe("skipped");
  });

  it("picks recommended starter models excluding unauthenticated and free models", () => {
    const starters = pickRecommendedStarterModels(TEST_DISCOVERED, TEST_PROVIDERS);
    expect(starters.length).toBeGreaterThanOrEqual(2);
    expect(
      starters.some((s) => s.modelId === "unauth-provider/hidden-model"),
    ).toBe(false);
  });
});

describe("v3.1 Capability Matrix UI & App-Wide Hiding Invariant", () => {
  it("renders 6 core columns, opens 4-choice popover on cell click, deletes cell on —, and hides unselected models", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <ToastProvider>
        <CapabilityMatrixPanel
          modelPool={TEST_POOL}
          providers={TEST_PROVIDERS}
          modelFallbackPolicy={{ ...DEFAULT_MODEL_FALLBACK_POLICY }}
          canManage
          sandboxOpen={false}
          onChangeModelPool={onChange}
          onOpenPicker={vi.fn()}
        />
      </ToastProvider>,
    );

    expect(screen.getByText("读文档")).toBeInTheDocument();
    expect(screen.getByText("深度决策")).toBeInTheDocument();
    expect(screen.getByText("编码")).toBeInTheDocument();
    expect(screen.getByText("视觉")).toBeInTheDocument();
    expect(screen.getByText("生图")).toBeInTheDocument();
    expect(screen.getByText("生视频")).toBeInTheDocument();
    expect(screen.queryByText("Secret Unselected Pro")).not.toBeInTheDocument();

    await user.click(
      screen.getByTestId("matrix-cell-antigravity::gemini-2.5-pro::video_generation"),
    );
    const popover = await screen.findByTestId("matrix-cell-popover");
    await user.click(within(popover).getByTestId("matrix-cell-option-none"));

    expect(onChange).toHaveBeenCalledTimes(1);
    const nextPool = onChange.mock.calls[0]![0] as ModelPoolConfig;
    expect("video_generation" in nextPool.entries[0]!.cells).toBe(false);
  });

  it("supports custom column creation and deletion cleanup + row reorder + Undo remove", async () => {
    const user = userEvent.setup();
    let pool = TEST_POOL;
    const onChange = vi.fn((next: ModelPoolConfig) => {
      pool = next;
    });
    const { rerender } = render(
      <ToastProvider>
        <CapabilityMatrixPanel
          modelPool={pool}
          providers={TEST_PROVIDERS}
          modelFallbackPolicy={{ ...DEFAULT_MODEL_FALLBACK_POLICY }}
          canManage
          sandboxOpen={false}
          onChangeModelPool={onChange}
          onOpenPicker={vi.fn()}
        />
      </ToastProvider>,
    );

    await user.click(screen.getByTestId("matrix-add-column-btn"));
    await user.type(screen.getByTestId("matrix-new-column-input"), "音频");
    await user.click(screen.getByTestId("matrix-new-column-submit"));
    expect(pool.customTags).toHaveLength(1);
    expect(pool.customTags[0]!.label).toBe("音频");

    rerender(
      <ToastProvider>
        <CapabilityMatrixPanel
          modelPool={pool}
          providers={TEST_PROVIDERS}
          modelFallbackPolicy={{ ...DEFAULT_MODEL_FALLBACK_POLICY }}
          canManage
          sandboxOpen={false}
          onChangeModelPool={onChange}
          onOpenPicker={vi.fn()}
        />
      </ToastProvider>,
    );

    // Move row #1 down
    await user.click(screen.getByTestId("matrix-move-down-0"));
    expect(pool.entries[1]!.modelId).toBe("gemini-2.5-pro");

    // Delete custom column
    await user.click(
      screen.getByTestId(`matrix-delete-col-${pool.customTags[0]!.id}`),
    );
    expect(pool.customTags).toHaveLength(0);

    rerender(
      <ToastProvider>
        <CapabilityMatrixPanel
          modelPool={pool}
          providers={TEST_PROVIDERS}
          modelFallbackPolicy={{ ...DEFAULT_MODEL_FALLBACK_POLICY }}
          canManage
          sandboxOpen={false}
          onChangeModelPool={onChange}
          onOpenPicker={vi.fn()}
        />
      </ToastProvider>,
    );

    // Remove row #0 and Undo
    const removedModelId = pool.entries[0]!.modelId;
    await user.click(screen.getByTestId("matrix-row-more-0"));
    await user.click(await screen.findByTestId("matrix-row-menu-remove"));
    expect(pool.entries.some((e) => e.modelId === removedModelId)).toBe(false);

    rerender(
      <ToastProvider>
        <CapabilityMatrixPanel
          modelPool={pool}
          providers={TEST_PROVIDERS}
          modelFallbackPolicy={{ ...DEFAULT_MODEL_FALLBACK_POLICY }}
          canManage
          sandboxOpen={false}
          onChangeModelPool={onChange}
          onOpenPicker={vi.fn()}
        />
      </ToastProvider>,
    );
    await user.click(await screen.findByTestId("matrix-undo-button"));
    expect(pool.entries[0]!.modelId).toBe(removedModelId);
  });

  it("highlights #1 primary / #2 fallback and dims skipped rows in 试测选模", async () => {
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <CapabilityMatrixPanel
          modelPool={TEST_POOL}
          providers={TEST_PROVIDERS}
          modelFallbackPolicy={{ ...DEFAULT_MODEL_FALLBACK_POLICY }}
          canManage
          sandboxOpen
          onChangeModelPool={vi.fn()}
          onOpenPicker={vi.fn()}
        />
      </ToastProvider>,
    );

    await user.click(screen.getByTestId("matrix-sandbox-tags-trigger"));
    await user.click(await screen.findByTestId("matrix-sandbox-tag-vision"));
    await user.keyboard("{Escape}");
    await user.click(screen.getByTestId("matrix-sandbox-diff-high"));

    expect(
      screen.getByTestId("matrix-row-antigravity::gemini-2.5-pro"),
    ).toHaveAttribute("data-preview", "primary");
    expect(
      screen.getByTestId("matrix-row-antigravity::claude-opus-4"),
    ).toHaveAttribute("data-preview", "fallback");
    expect(
      screen.getByTestId("matrix-row-opencode2::deepseek/deepseek-flash"),
    ).toHaveAttribute("data-preview", "skipped");

    // Verify sandbox conditions popover (带图 / 主池冷却) & tag clear
    await user.click(screen.getByTestId("matrix-sandbox-conditions-trigger"));
    const condPopover = await screen.findByTestId("matrix-sandbox-conditions-popover");
    expect(within(condPopover).getByTestId("matrix-sandbox-images")).toBeInTheDocument();
    expect(within(condPopover).getByTestId("matrix-sandbox-cool-primary")).toBeInTheDocument();
    await user.click(within(condPopover).getByTestId("matrix-sandbox-images"));
    await user.keyboard("{Escape}");
    expect(screen.getByTestId("matrix-sandbox-conditions-trigger")).toHaveAttribute("data-active", "true");
    await user.click(screen.getByTestId("matrix-sandbox-tags-clear"));
    expect(screen.getByTestId("matrix-sandbox-tags-trigger")).toHaveAttribute("data-active", "false");
  });

  it("Step 1 ModelPickerModal fetches ?includeUnselected=1 and only hides unauthenticated (keeps unknown)", async () => {
    const user = userEvent.setup();
    const catSpy = vi.spyOn(api, "getModelCatalog").mockResolvedValue({
      providers: TEST_PROVIDERS.map((p) => ({
        id: p.id,
        displayName: p.displayName,
        available: p.available,
        version: p.version,
        supportsHttpMcp: p.supportsHttpMcp,
        supportsStdioMcp: p.supportsStdioMcp,
        supportsImagePrompt: Boolean(p.supportsImagePrompt),
        supportsEffort: Boolean(p.supportsEffort),
        defaultModelId: p.defaultModelId ?? null,
        capabilities: p.capabilities ?? [],
        modelCount: p.models?.length ?? 0,
      })),
      models: [],
      overrides: {},
      dispatchSchemaVersion: 3,
      dispatchPreset: "balanced",
      capabilityPools: {
        "reasoning:high": [],
        "coding:medium": [],
        "text:low": [],
        "vision:any": [],
        "image_generation:any": [],
      },
      activityRouting: {} as never,
      modelPool: TEST_POOL,
      discoveredModels: TEST_DISCOVERED,
    });
    const onChange = vi.fn();

    render(
      <ModelPickerModal
        open
        modelPool={TEST_POOL}
        canManage
        onChangeModelPool={onChange}
        onClose={vi.fn()}
      />,
    );

    await screen.findByTestId("model-picker-row-antigravity::secret-unselected-pro");
    expect(catSpy).toHaveBeenCalledWith(false, { includeUnselected: true });

    // Hide unauthenticated: hides ONLY unauth, keeps unknown (Gemini)
    await user.click(screen.getByTestId("model-picker-hide-unauth"));
    expect(
      screen.queryByTestId("model-picker-row-opencode2::unauth-provider/hidden-model"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByTestId("model-picker-row-antigravity::gemini-2.5-pro"),
    ).toBeInTheDocument();

    // Grouped StudioSelect filter replaces QuietTabs chip wall
    const filterTrigger = screen.getByTestId("model-picker-filter-select");
    await user.click(filterTrigger);
    const filterListbox = await screen.findByRole("listbox", {
      name: "筛选模型家族或 CLI 来源",
    });
    expect(within(filterListbox).getByRole("group", { name: "按家族与能力" })).toBeInTheDocument();
    expect(within(filterListbox).getByRole("group", { name: "按 CLI 来源" })).toBeInTheDocument();
    await user.click(within(filterListbox).getByRole("option", { name: "Gemini" }));
    expect(
      screen.queryByTestId("model-picker-row-antigravity::claude-opus-4"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByTestId("model-picker-row-antigravity::gemini-2.5-pro"),
    ).toBeInTheDocument();
    await user.click(screen.getByTestId("model-picker-filter-clear"));
    expect(
      screen.getByTestId("model-picker-row-antigravity::claude-opus-4"),
    ).toBeInTheDocument();

    // Add unselected model live
    await user.click(
      screen.getByTestId("model-picker-row-antigravity::secret-unselected-pro"),
    );
    expect(onChange).toHaveBeenCalledTimes(1);
    const updated = onChange.mock.calls[0]![0] as ModelPoolConfig;
    expect(
      updated.entries.some((e) => e.modelId === "secret-unselected-pro"),
    ).toBe(true);
  });

  it("enforces stale-binding badge and reset-auto in ComposerModelSelector and GlobalDispatchPreferencesSection", async () => {
    const user = userEvent.setup();
    const onSwitch = vi.fn();
    render(
      <ComposerModelSelector
        providerId="antigravity"
        modelId="secret-unselected-pro"
        modelLabel="Secret Unselected Pro"
        providers={TEST_PROVIDERS}
        modelPool={TEST_POOL}
        canSwitch
        onSwitch={onSwitch}
      />,
    );

    expect(screen.getByTestId("composer-model-stale-badge-inline")).toHaveTextContent(
      "已移出我的模型",
    );
    await user.click(screen.getByTestId("worker-model-switcher-trigger"));
    const menu = await screen.findByTestId("worker-model-switcher-menu");
    expect(within(menu).queryByText("Secret Unselected Pro")).not.toBeInTheDocument();
    await user.click(within(menu).getByTestId("worker-model-auto-option"));
    expect(onSwitch).toHaveBeenCalledWith({
      mode: "auto",
      providerId: "",
      modelId: "",
      modelEffort: "",
    });

    const onPoolChange = vi.fn();
    render(
      <GlobalDispatchPreferencesSection
        modelPool={{
          ...TEST_POOL,
          pinnedCoordinator: {
            providerId: "antigravity",
            modelId: "secret-unselected-pro",
          },
        }}
        modelFallbackPolicy={{ ...DEFAULT_MODEL_FALLBACK_POLICY, enabled: false }}
        providers={TEST_PROVIDERS}
        canManage
        onChangeModelPool={onPoolChange}
        onChangeFallbackPolicy={vi.fn()}
      />,
    );

    await user.click(screen.getByTestId("settings-global-dispatch-prefs-toggle"));
    // Independent switches stay enabled even when modelFallbackPolicy.enabled === false
    expect(screen.getByTestId("settings-failover-strict-floor")).not.toBeDisabled();
    expect(screen.getByTestId("settings-failover-upward-borrow")).not.toBeDisabled();
    await user.click(screen.getByTestId("pinned-coordinator-reset-auto"));
    expect(onPoolChange).toHaveBeenCalledWith(
      expect.objectContaining({ pinnedCoordinator: null }),
    );
  });

  it("hides unselected models from DispatchSimulatorDialog and supports MatrixEmptyOnboarding quick select", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "simulateDispatch").mockResolvedValue({
      decision: {
        resolved: true,
        selectionSource: "matrix_exact_match",
        reasonSummary: "已匹配",
        effectiveRequirement: {
          difficulty: "high",
          minTier: "high",
          requiredCapabilities: ["coding"],
          requiredCliCapabilities: [],
        },
        selected: {
          providerId: "antigravity",
          modelId: "gemini-2.5-pro",
          effort: "high",
          effectiveTier: "high",
          poolKey: "antigravity:gemini",
          poolRank: 1,
          matchedCapabilities: ["coding"],
        },
        fallbackPreview: [],
        skippedCandidates: [
          {
            providerId: "antigravity",
            modelId: "secret-unselected-pro",
            reason: "not_in_pool",
            detail: "不应显示",
          },
        ],
      },
    });

    render(
      <DispatchSimulatorDialog
        open
        providers={[]}
        models={TEST_DISCOVERED}
        modelPool={TEST_POOL}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => expect(screen.getByTestId("simulator-result")).toBeInTheDocument());
    expect(screen.queryByText("secret-unselected-pro")).not.toBeInTheDocument();

    // Multi-select tag FilterTrigger popover with clear action
    await user.click(screen.getByTestId("simulator-tags-trigger"));
    const simTagsPopover = await screen.findByTestId("simulator-tags-popover");
    await user.click(within(simTagsPopover).getByTestId("simulator-tag-vision"));
    expect(screen.getByTestId("simulator-tags-trigger")).toHaveAttribute("data-active", "true");
    await user.keyboard("{Escape}");
    expect(screen.queryByTestId("simulator-tags-popover")).toBeNull();
    expect(screen.getByTestId("dispatch-simulator-dialog")).toBeInTheDocument();
    await user.click(screen.getByTestId("simulator-tags-clear"));
    expect(screen.getByTestId("simulator-tags-trigger")).toHaveAttribute("data-active", "false");

    cleanup();
    vi.spyOn(api, "getModelCatalog").mockResolvedValue({
      providers: TEST_PROVIDERS.map((p) => ({
        id: p.id,
        displayName: p.displayName,
        available: p.available,
        version: p.version,
        supportsHttpMcp: p.supportsHttpMcp,
        supportsStdioMcp: p.supportsStdioMcp,
        supportsImagePrompt: Boolean(p.supportsImagePrompt),
        supportsEffort: Boolean(p.supportsEffort),
        defaultModelId: p.defaultModelId ?? null,
        capabilities: p.capabilities ?? [],
        modelCount: p.models?.length ?? 0,
      })),
      models: [],
      overrides: {},
      dispatchSchemaVersion: 3,
      dispatchPreset: "balanced",
      capabilityPools: {
        "reasoning:high": [],
        "coding:medium": [],
        "text:low": [],
        "vision:any": [],
        "image_generation:any": [],
      },
      activityRouting: {} as never,
      modelPool: { ...TEST_POOL, entries: [] },
      discoveredModels: TEST_DISCOVERED,
    });
    const onConfirm = vi.fn();
    render(<MatrixEmptyOnboarding canManage onConfirmPool={onConfirm} />);
    const familySelect = await screen.findByTestId("matrix-empty-family-select");
    await selectStudioOption(user, familySelect, "claude");
    expect(
      screen.getByTestId("matrix-empty-row-antigravity::claude-opus-4"),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId("matrix-empty-row-antigravity::gemini-2.5-pro"),
    ).not.toBeInTheDocument();
    await selectStudioOption(user, familySelect, "all");
    await user.click(await screen.findByTestId("matrix-empty-quick-select"));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    const confirmed = onConfirm.mock.calls[0]![0] as ModelPoolConfig;
    expect(confirmed.entries.length).toBeGreaterThanOrEqual(2);
  });

  it("renders clean mobile 3x2 capability cards at 390x844 viewport", async () => {
    const prevWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
    window.dispatchEvent(new Event("resize"));
    try {
      const user = userEvent.setup();
      render(
        <ToastProvider>
          <CapabilityMatrixPanel
            modelPool={TEST_POOL}
            providers={TEST_PROVIDERS}
            modelFallbackPolicy={{ ...DEFAULT_MODEL_FALLBACK_POLICY }}
            canManage
            sandboxOpen={false}
            onChangeModelPool={vi.fn()}
            onOpenPicker={vi.fn()}
          />
        </ToastProvider>,
      );

      expect(screen.getByTestId("matrix-mobile-list")).toBeInTheDocument();
      expect(screen.queryByTestId("matrix-desktop-table")).not.toBeInTheDocument();
      expect(screen.queryByText("Secret Unselected Pro")).not.toBeInTheDocument();
      await user.click(
        screen.getByTestId("matrix-cell-antigravity::gemini-2.5-pro::coding"),
      );
      expect(await screen.findByTestId("matrix-cell-action-sheet")).toBeInTheDocument();
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: prevWidth });
      window.dispatchEvent(new Event("resize"));
    }
  });

  it("enforces zero hardcoded hex and zero backdrop-filter across settings.css and all 6 new v3.1 components", () => {
    const repoRoot = path.resolve(__dirname, "../../..");
    const files = [
      "apps/web/src/styles/v3/settings.css",
      "apps/web/src/components/settings/CapabilityMatrixPanel.tsx",
      "apps/web/src/components/settings/MatrixCellPopover.tsx",
      "apps/web/src/components/settings/DispatchTagSandboxBar.tsx",
      "apps/web/src/components/settings/ModelPickerModal.tsx",
      "apps/web/src/components/settings/MatrixEmptyOnboarding.tsx",
      "apps/web/src/components/settings/GlobalDispatchPreferencesSection.tsx",
    ];
    for (const rel of files) {
      const content = fs.readFileSync(path.join(repoRoot, rel), "utf8");
      expect(content, `${rel} must have zero hardcoded hex colors`).not.toMatch(
        /#[0-9a-fA-F]{3,8}\b/,
      );
      expect(content, `${rel} must have zero backdrop-filter`).not.toMatch(
        /backdrop-filter/i,
      );
    }
  });

  it("hides unselected models in ManualHandoffForm (with mode=auto) and MemberTemplateEditorModal (with stale-binding reset)", async () => {
    const user = userEvent.setup();
    const handoffSpy = vi
      .spyOn(api, "manualHandoffTicket")
      .mockResolvedValue({ ok: true } as never);
    const jsonRes = (body: unknown) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(
          typeof input === "string" ? input : input.toString(),
          "http://127.0.0.1:3900",
        );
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
              createdAt: 1,
            },
            producerMemberId: "m-admin",
          });
        }
        if (p === "/api/studio/settings") {
          return jsonRes({
            settings: {
              dispatcherAgent: "antigravity",
              dispatcherModel: "",
              workerAgent: "antigravity",
              workerModel: "",
              trustLevel: "key_decisions",
              maxAutoHealRounds: 2,
              fastPathEnabled: true,
              tierT1Model: "",
              tierT2Model: "",
              tierT3Model: "",
              dailyBudgetUsd: 0,
              workerStallTimeoutSec: 900,
              evolutionMode: "approval_required",
              maxConcurrentWorkers: 3,
              mergeAutoL0: true,
              mergeStrategy: "no_ff",
              taskRouting: {},
              dispatchSchemaVersion: 3,
              modelPool: TEST_POOL,
              modelFallbackPolicy: { ...DEFAULT_MODEL_FALLBACK_POLICY },
              updatedAt: 1,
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
              appVersion: "1.2.0",
              hosts: [],
              agents: TEST_PROVIDERS.map((pr, i) => ({
                id: pr.id,
                name: pr.displayName,
                default: i === 0,
              })),
              providers: TEST_PROVIDERS,
              error: null,
            },
          });
        }
        if (p === "/api/runtime/providers") {
          return jsonRes({ driverName: "acp", providers: TEST_PROVIDERS });
        }
        return jsonRes({});
      }),
    );

    try {
      render(
        <StudioProvider>
          <ManualHandoffForm
            projectId="proj-1"
            ticketId="tk-1"
            currentProviderId="antigravity"
            onSuccess={vi.fn()}
            onClose={vi.fn()}
            onError={vi.fn()}
          />
          <MemberTemplateEditorModal
            template={{
              id: "tpl-stale",
              slug: "stale-bot",
              name: "旧绑定机器人",
              description: "",
              category: "engineering",
              tags: [],
              kind: "bot",
              archetypeId: "specialist",
              defaultTitle: "研发助手",
              avatar: { presetId: "b04", tone: null },
              behaviorProfile: "specialist",
              charterMd: "",
              neverRules: [],
              readScope: { tier: "R1", allowedDocGlobs: [] },
              memoryPolicy: {},
              turnModelPrefs: {
                providerId: "antigravity",
                modelId: "secret-unselected-pro",
                modelEffort: "",
              },
              dispatchPrefs: { taskType: "coding" },
              recommendedSkillIds: [],
              sandboxPolicy: {
                allowWriteFiles: false,
                allowShell: false,
                allowDirectAssetGen: false,
              },
              defaultPermissions: {
                message: true,
                edit_items: true,
                claim: true,
                plan_schedule: true,
                manage_timeline: false,
                assign: true,
                dispatch: true,
                approve_merge: false,
                approve_gate: false,
                manage_org: false,
                edit_charter: false,
                memory_review: false,
                memory_admin: false,
                budget: false,
                template_manage: false,
                template_use: false,
                create_group: false,
              },
              autonomy: "key_decisions",
              budget: {},
              defaultReportingHint: "",
              acceptanceChecklist: [],
              notifyPrefs: {},
              scope: "studio",
              projectId: null,
              schemaVersion: 1,
              templateVersion: 1,
              source: "user",
              trust: "trusted",
              clonedFromTemplateId: null,
              clonedFromVersion: null,
              pluginId: null,
              extensions: {},
              isArchived: false,
              createdByUserId: null,
              createdAt: 1,
              updatedAt: 1,
            }}
            archetypes={[
              {
                id: "specialist",
                slug: "specialist",
                name: "专家型",
                description: "",
                baseArchetypeId: null,
                isSystem: true,
                sandboxProfile: "bot_readonly",
                allowedToolGroups: [],
                maxReadScope: "R1",
                defaultPermissions: {
                  message: true,
                  edit_items: true,
                  claim: true,
                  plan_schedule: true,
                  manage_timeline: false,
                  assign: true,
                  dispatch: true,
                  approve_merge: false,
                  approve_gate: false,
                  manage_org: false,
                  edit_charter: false,
                  memory_review: false,
                  memory_admin: false,
                  budget: false,
                  template_manage: false,
                  template_use: false,
                  create_group: false,
                },
                createdByUserId: null,
                createdAt: 1,
                archivedAt: null,
              },
            ]}
            onSaved={vi.fn()}
            onClose={vi.fn()}
          />
        </StudioProvider>,
      );

      // Wait for StudioProvider hydration
      await screen.findByTestId("template-model-stale-badge");
      expect(screen.getByTestId("template-model-stale-badge")).toHaveTextContent(
        "已移出我的模型",
      );

      // Template model select excludes unselected model
      const tplSel = screen.getByTestId("template-model-select");
      await user.click(tplSel);
      const tplMenu = await screen.findByRole("listbox");
      expect(within(tplMenu).queryByText(/Secret Unselected Pro/)).not.toBeInTheDocument();
      await user.keyboard("{Escape}");

      // Reset stale binding to auto clears badge
      await user.click(screen.getByTestId("template-model-reset-auto"));
      expect(screen.queryByTestId("template-model-stale-badge")).not.toBeInTheDocument();

      // ManualHandoffForm hides unselected model and sends mode: "auto" when CLI is ""
      const cliSel = screen.getByTestId("drawer-manual-handoff-provider");
      await selectStudioOption(user, cliSel, "antigravity");
      const modelSel = screen.getByTestId("drawer-manual-handoff-model");
      await user.click(modelSel);
      const handoffListbox = await screen.findByRole("listbox");
      expect(within(handoffListbox).queryByText(/Secret Unselected Pro/)).not.toBeInTheDocument();
      await user.keyboard("{Escape}");

      await selectStudioOption(user, cliSel, "");
      await user.click(screen.getByTestId("drawer-manual-handoff-submit"));
      await waitFor(() => {
        expect(handoffSpy).toHaveBeenCalledWith("proj-1", "tk-1", {
          mode: "auto",
          note: "",
        });
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
