import fs from "node:fs";
import path from "node:path";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_MODEL_FALLBACK_POLICY } from "@gamestudio/protocol";
import { App } from "../src/App";
import { ModelEffortSelect } from "../src/components/settings/SettingsControls";
import { selectStudioOption } from "./helpers/select-helper";

function createProvidersFixture() {
  return [
    {
      id: "antigravity",
      displayName: "Antigravity ACP",
      available: true,
      resolvedPath: "/Users/dev/.local/bin/agy",
      version: "1.5.25",
      supportsHttpMcp: false,
      supportsStdioMcp: true,
      defaultModelId: "gemini-4-neon",
      thoughtConfigOptionId: "thought_level",
      supportsEffort: true,
      models: [
        {
          id: "gemini-4-neon",
          name: "Gemini Neon",
          displayName: "Gemini Neon",
          effortConfigId: "thought_level",
          defaultEffort: "high",
          supportedEfforts: [
            { value: "low", name: "Low" },
            { value: "medium", name: "Medium" },
            { value: "high", name: "High" },
            { value: "xhigh", name: "Extra" },
          ],
        },
        // Intentionally inject legacy variant to verify frontend anti-pollution guard
        {
          id: "gemini-4-neon-high",
          name: "Gemini Neon (High)",
        },
        {
          id: "claude-opus-5-5",
          name: "Claude Opus 5.5",
          displayName: "Claude Opus 5.5",
          effortConfigId: "thought_level",
          defaultEffort: "medium",
          supportedEfforts: [
            { value: "low", name: "Low" },
            { value: "medium", name: "Medium" },
            { value: "high", name: "High" },
          ],
        },
        {
          id: "gemini-pro-orchestrator-neon",
          name: "Orchestrator (Neon)",
          displayName: "Orchestrator (Neon)",
        },
      ],
    },
    {
      id: "opencode2",
      displayName: "OpenCode ACP",
      available: true,
      resolvedPath: "/Users/dev/.local/bin/opencode",
      version: "2.5.1",
      supportsHttpMcp: true,
      supportsStdioMcp: true,
      defaultModelId: "opencode-go/glm-5.4",
      thoughtConfigOptionId: "effort",
      supportsEffort: true,
      models: [
        {
          id: "google-ai-plan/gemini-4-neon",
          name: "Google AI Ultra plan / Gemini 4 Neon",
          displayName: "Gemini 4 Neon",
          group: "Google AI Ultra plan",
          effortConfigId: "effort",
          supportedEfforts: [
            { value: "low", name: "Low" },
            { value: "medium", name: "Medium" },
            { value: "high", name: "High" },
            { value: "xhigh", name: "Xhigh" },
          ],
        },
        {
          id: "opencode-go/glm-5.4",
          name: "OpenCode Go / GLM-5.4",
          displayName: "GLM-5.4",
          group: "OpenCode Go",
          effortConfigId: "effort",
          supportedEfforts: [
            { value: "low", name: "Low" },
            { value: "high", name: "High" },
            { value: "max", name: "Max" },
          ],
        },
        {
          id: "opencode-go/qwen4-max",
          name: "OpenCode Go / Qwen4 Max",
          displayName: "Qwen4 Max",
          group: "OpenCode Go",
          effortConfigId: "effort",
          supportedEfforts: [
            { value: "none", name: "None" },
            { value: "low", name: "Low" },
            { value: "high", name: "High" },
            { value: "xhigh", name: "Xhigh" },
          ],
        },
        {
          id: "opencode-go/deepseek-v4-pro",
          name: "OpenCode Go / DeepSeek V4 Pro",
          displayName: "DeepSeek V4 Pro",
          group: "OpenCode Go",
          effortConfigId: "effort",
          supportedEfforts: [
            { value: "high", name: "High" },
            { value: "max", name: "Max" },
          ],
        },
        {
          id: "opencode-go/gpt-6-luna",
          name: "OpenCode Go / GPT-6 Luna",
          displayName: "GPT-6 Luna",
          group: "OpenCode Go",
        },
        {
          id: "opencode-go/kimi-k3",
          name: "OpenCode Go / Kimi K3",
          displayName: "Kimi K3",
          group: "OpenCode Go",
        },
        {
          id: "opencode-go/minimax-m4",
          name: "OpenCode Go / MiniMax M4",
          displayName: "MiniMax M4",
          group: "OpenCode Go",
        },
        {
          id: "opencode/big-pickle",
          name: "OpenCode / Big Pickle",
          displayName: "Big Pickle",
          group: "OpenCode",
        },
      ],
    },
  ];
}

function installBackend(initialOverrides: Record<string, unknown> = {}) {
  let settings: Record<string, unknown> = {
    dispatcherAgent: "antigravity",
    dispatcherModel: "gemini-4-neon-high", // legacy combined ID!
    dispatcherEffort: "",
    workerAgent: "opencode2",
    workerModel: "opencode-go/glm-5.4",
    workerEffort: "high",
    outputLanguage: "zh-CN",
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
    updatedAt: 1_765_000_000_000,
    ...initialOverrides,
  };
  const providers = createProvidersFixture();
  const patchCalls: Array<Record<string, unknown>> = [];

  const jsonRes = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });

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
            createdAt: 1_765_000_000_000,
          },
          producerMemberId: "m-admin",
        });
      }
      if (p === "/api/studio/settings" && method === "GET") {
        return jsonRes({ settings: structuredClone(settings) });
      }
      if (p === "/api/studio/settings" && method === "PATCH") {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        patchCalls.push(body);
        settings = {
          ...settings,
          ...body,
          updatedAt: Number(settings.updatedAt) + 1000,
        };
        return jsonRes({ settings: structuredClone(settings) });
      }
      if (p === "/api/runtime/providers") return jsonRes({ driverName: "acp", providers });
      if (p === "/api/runtime/model-catalog") {
        return jsonRes({
          providers: providers.map((prov) => ({
            id: prov.id,
            displayName: prov.displayName,
            available: prov.available,
            version: prov.version,
            supportsHttpMcp: prov.supportsHttpMcp,
            supportsStdioMcp: prov.supportsStdioMcp,
            supportsImagePrompt: false,
            supportsEffort: Boolean(prov.supportsEffort),
            defaultModelId: prov.defaultModelId ?? null,
            capabilities: prov.supportsEffort
              ? ["workspace_edit", "mcp_tools", "effort_control"]
              : ["workspace_edit", "mcp_tools"],
            modelCount: prov.models.length,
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
          activityRouting: {},
          discoveredModels: providers.flatMap((prov) =>
            prov.models.map((m) => ({
              providerId: prov.id,
              modelId: m.id,
              displayName: ("displayName" in m && m.displayName) || m.name,
              group: ("group" in m && m.group) || prov.displayName,
              poolId: prov.id,
              defaultEffort: ("defaultEffort" in m && m.defaultEffort) || null,
              supportedEfforts: ("supportedEfforts" in m && m.supportedEfforts) || [],
              contextWindowK: null,
              capabilities: ["text", "coding"],
              capabilitySource: "builtin",
              defaultTier: "medium",
              capabilityTiers: {},
              tierSource: "builtin",
              effectiveVision: "none",
              effectiveImageGen: "none",
              effectiveVideoGen: "none",
              enabled: true,
              inPool: m.id === "opencode-go/glm-5.4",
              authStatus: "unknown",
              isFreeTier: false,
              isNew: false,
              defaultCells: { text: "medium", coding: "medium" },
            })),
          ),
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
            appVersion: "2.5.1",
            hosts: [],
            agents: [],
            providers,
            error: null,
          },
        });
      }
      if (p === "/api/runtime/usage") {
        return jsonRes({
          usage: {
            generatedAt: 1_765_000_000_000,
            dailyBudgetUsd: 0,
            overall: {
              level: "unknown",
              label: "未知",
              ratio: null,
              percent: null,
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
            quotaCooldowns: [],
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
        return jsonRes({ enabled: false, udpPort: 39010, mdnsActive: false, serverName: "GS", pendingRequests: [], pairedDevices: [] });
      }
      return jsonRes({});
    }),
  );

  return { patchCalls };
}

async function openModelSettings(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByTestId("account-menu-trigger"));
  const menu = await screen.findByTestId("account-menu-popover");
  await user.click(within(menu).getByTestId("nav-settings"));
  const settingsView = await screen.findByTestId("studio-settings-view");
  await user.click(screen.getByTestId("settings-nav-models"));
  return settingsView;
}

describe("StudioSettingsView Layered CLI / Model / Effort Picker (TDD)", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("opens row default effort dialog from ⋯ menu and persists selected defaultEffort in v3.1 modelPool", async () => {
    const { patchCalls } = installBackend();
    const user = userEvent.setup();
    render(<App />);

    const settingsView = await openModelSettings(user);
    expect(settingsView.querySelectorAll("select")).toHaveLength(0);
    expect(settingsView.querySelectorAll("datalist")).toHaveLength(0);
    expect(settingsView.querySelectorAll(".gs-effort-bars, .gs-effort-bar")).toHaveLength(0);

    // Open row more menu and click 默认推理强度
    await waitFor(() => {
      expect(settingsView.querySelector('[data-testid^="pool-row-menu-"]')).not.toBeNull();
    });
    const moreBtn = settingsView.querySelector('[data-testid^="pool-row-menu-"]') as HTMLElement;
    await user.click(moreBtn);
    const effortItem = await screen.findByTestId("pool-row-menu-effort");
    await user.click(effortItem);
    const dialog = await screen.findByTestId("pool-effort-dialog");
    await selectStudioOption(
      user,
      within(dialog).getByTestId("pool-effort-select"),
      "low",
    );

    await waitFor(() => {
      expect(
        patchCalls.some((p) => {
          const pool = p.modelPool as { entries?: Array<{ defaultEffort?: string | null }> } | undefined;
          return p.dispatchSchemaVersion === 3 && pool?.entries?.[0]?.defaultEffort === "low";
        }),
      ).toBe(true);
    });
  });

  it("supports searching '能力矩阵' and '推理强度' in settings search box and renders effort badge in ModelPickerModal", async () => {
    installBackend();
    const user = userEvent.setup();
    render(<App />);

    const settingsView = await openModelSettings(user);
    await user.click(within(settingsView).getByTestId("settings-open-model-picker"));
    const modal = await screen.findByTestId("model-picker-modal");
    expect((await within(modal).findAllByText("推理强度")).length).toBeGreaterThanOrEqual(1);
    await user.click(within(modal).getByTestId("model-picker-done"));

    const searchInput = screen.getByTestId("settings-search-input");
    await user.type(searchInput, "推理强度");
    const results = await screen.findByTestId("settings-search-results");
    expect(within(results).getByTestId("settings-search-result-capability-matrix")).toBeInTheDocument();

    // 检查 CSS 中不再保留信号条样式定义
    const cssPath = path.resolve(process.cwd(), "apps/web/src/index.css");
    const cssFallbackPath = path.resolve(process.cwd(), "src/index.css");
    const resolvedCssPath = fs.existsSync(cssPath) ? cssPath : cssFallbackPath;
    const cssSource = fs.readFileSync(resolvedCssPath, "utf8");
    expect(cssSource).not.toContain(".gs-effort-bars");
    expect(cssSource).not.toContain(".gs-effort-bar");
  });

  it("falls back to raw effort value when name is empty and preserves custom name verbatim", async () => {
    const user = userEvent.setup();
    render(
      <ModelEffortSelect
        testId="raw-effort-select"
        ariaLabel="原始档位"
        value="custom_tier"
        onChange={vi.fn()}
        supportedEfforts={[
          { value: "custom_tier", name: "" },
          { value: "xhigh", name: "XHigh" },
        ]}
      />,
    );

    const trigger = screen.getByTestId("raw-effort-select");
    expect(trigger.textContent?.trim()).toBe("custom_tier");
    expect(trigger.querySelectorAll(".gs-effort-bars, .gs-effort-bar")).toHaveLength(0);

    await user.click(trigger);
    const listbox = await screen.findByRole("listbox", { name: "原始档位" });
    expect(listbox.querySelectorAll(".gs-effort-bars, .gs-effort-bar")).toHaveLength(0);
    expect(
      within(listbox)
        .getAllByRole("option")
        .filter((el) => el.getAttribute("data-value") !== "")
        .map((el) => (el.textContent ?? "").trim()),
    ).toEqual(["custom_tier", "XHigh"]);
  });
});
