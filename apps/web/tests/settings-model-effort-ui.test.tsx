import fs from "node:fs";
import path from "node:path";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_MODEL_FALLBACK_POLICY } from "@gamestudio/protocol";
import { App } from "../src/App";
import { ModelEffortSelect } from "../src/components/settings/SettingsControls";
import { getStudioSelectOptionValues, selectStudioOption } from "./helpers/select-helper";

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
  await user.click(within(settingsView).getByTestId("settings-nav-models"));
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

  it("separates CLI / Model / Effort cleanly, normalizes legacy combined IDs, deduplicates variants, and supports search & effort reconciliation", async () => {
    const { patchCalls } = installBackend();
    const user = userEvent.setup();
    render(<App />);

    const settingsView = await openModelSettings(user);
    expect(settingsView.querySelectorAll("select")).toHaveLength(0);
    expect(settingsView.querySelectorAll("datalist")).toHaveLength(0);

    // 1) Legacy combined ID `gemini-4-neon-high` auto-normalizes into base model + High effort
    const dispAgent = within(settingsView).getByTestId("settings-dispatcher-agent");
    const dispModel = within(settingsView).getByTestId("settings-dispatcher-model");
    const dispEffort = within(settingsView).getByTestId("settings-dispatcher-effort");

    await waitFor(() => {
      expect(dispAgent).toHaveAttribute("data-value", "antigravity");
      expect(dispModel).toHaveAttribute("data-value", "gemini-4-neon");
      expect(dispEffort).toHaveAttribute("data-value", "high");
    });

    // 2) Model picker excludes legacy cartesian variant `gemini-4-neon-high` / `Gemini Neon (High)`
    const dispModelValues = await getStudioSelectOptionValues(user, dispModel);
    expect(dispModelValues).toContain("gemini-4-neon");
    expect(dispModelValues).toContain("claude-opus-5-5");
    expect(dispModelValues).not.toContain("gemini-4-neon-high");

    // 3) Switching from Gemini Neon (high) -> Claude Opus 5.5 retains `high` because Claude supports it
    await selectStudioOption(user, dispModel, "claude-opus-5-5");
    expect(dispEffort).toHaveAttribute("data-value", "high");
    const claudeEfforts = await getStudioSelectOptionValues(user, dispEffort);
    expect(claudeEfforts).toEqual(["", "low", "medium", "high"]);

    // 4) Switching back to Gemini Neon -> select xhigh -> switch to Claude Opus 5.5 resets effort to "" (not supported)
    await selectStudioOption(user, dispModel, "gemini-4-neon");
    await selectStudioOption(user, dispEffort, "xhigh");
    expect(dispEffort).toHaveAttribute("data-value", "xhigh");
    await selectStudioOption(user, dispModel, "claude-opus-5-5");
    expect(dispEffort).toHaveAttribute("data-value", "");

    // 5) Switching to unsupported model disables effort picker and shows "无档位"
    await selectStudioOption(user, dispModel, "gemini-pro-orchestrator-neon");
    expect(dispEffort).toBeDisabled();
    expect(dispEffort.textContent).toContain("无档位");

    // 6) Worker (OpenCode, 8 models) exposes searchable model dropdown using clean original names
    const workerModel = within(settingsView).getByTestId("settings-worker-model");
    await user.click(workerModel);
    const searchInput = await screen.findByTestId("settings-worker-model-search");
    await user.type(searchInput, "qwen4");
    const listbox = await screen.findByRole("listbox");
    const filteredValues = within(listbox)
      .getAllByRole("option")
      .map((el) => el.getAttribute("data-value"));
    expect(filteredValues).toEqual(["opencode-go/qwen4-max"]);
    await user.click(within(listbox).getByRole("option"));
    expect(workerModel).toHaveAttribute("data-value", "opencode-go/qwen4-max");

    // Worker effort reconciles: high is supported by Qwen4 Max, switch to xhigh
    const workerEffort = within(settingsView).getByTestId("settings-worker-effort");
    expect(workerEffort).toHaveAttribute("data-value", "high");
    await selectStudioOption(user, workerEffort, "xhigh");

    // 7) Per-task-type routing row & fallback row both show friendly CLI names and effort picker
    const designProvider = within(settingsView).getByTestId("settings-task-routing-provider-design");
    const designModel = within(settingsView).getByTestId("settings-task-routing-model-design");
    const designEffort = within(settingsView).getByTestId("settings-task-routing-effort-design");
    await selectStudioOption(user, designProvider, "opencode2");
    await selectStudioOption(user, designModel, "opencode-go/glm-5.4");
    await selectStudioOption(user, designEffort, "max");

    await user.click(within(settingsView).getByTestId("settings-task-routing-fallbacks-toggle-design"));
    await user.click(within(settingsView).getByTestId("settings-task-routing-fallback-add-design"));
    const fbProv = within(settingsView).getByTestId("settings-task-routing-fallback-provider-design-0");
    await user.click(fbProv);
    const fbProvListbox = await screen.findByRole("listbox");
    expect(within(fbProvListbox).getByText("Antigravity ACP")).toBeInTheDocument();
    expect(within(fbProvListbox).getByText("OpenCode ACP")).toBeInTheDocument();
    await user.keyboard("{Escape}");

    await selectStudioOption(user, fbProv, "antigravity");
    const fbModel = within(settingsView).getByTestId("settings-task-routing-fallback-model-design-0");
    await selectStudioOption(user, fbModel, "gemini-4-neon");
    const fbEffort = within(settingsView).getByTestId("settings-task-routing-fallback-effort-design-0");
    await selectStudioOption(user, fbEffort, "low");

    // 8) Auto-save persists all effort fields cleanly
    await waitFor(() => {
      const last = patchCalls[patchCalls.length - 1];
      expect(last).toMatchObject({
        dispatcherAgent: "antigravity",
        dispatcherModel: "gemini-pro-orchestrator-neon",
        dispatcherEffort: "",
        workerAgent: "opencode2",
        workerModel: "opencode-go/qwen4-max",
        workerEffort: "xhigh",
      });
    });
    const lastPatch = patchCalls[patchCalls.length - 1]!;
    expect(lastPatch).toMatchObject({
      dispatcherAgent: "antigravity",
      dispatcherModel: "gemini-pro-orchestrator-neon",
      dispatcherEffort: "",
      workerAgent: "opencode2",
      workerModel: "opencode-go/qwen4-max",
      workerEffort: "xhigh",
    });
    expect((lastPatch.taskRouting as Record<string, Record<string, unknown>>).design).toMatchObject({
      enabled: true,
      providerId: "opencode2",
      modelId: "opencode-go/glm-5.4",
      effort: "max",
      fallbacks: [
        {
          providerId: "antigravity",
          modelId: "gemini-4-neon",
          effort: "low",
        },
      ],
    });
  });

  it("supports searching '档位' in settings search box and renders support-effort badge on CLI card", async () => {
    installBackend();
    const user = userEvent.setup();
    render(<App />);

    const settingsView = await openModelSettings(user);
    const agyRow = await within(settingsView).findByTestId("acp-provider-antigravity");
    expect(within(agyRow).getByText("支持档位")).toBeInTheDocument();

    const searchInput = within(settingsView).getByTestId("settings-search-input");
    await user.type(searchInput, "档位");
    const results = await within(settingsView).findByTestId("settings-search-results");
    expect(within(results).getByTestId("settings-search-result-default-models")).toBeInTheDocument();
  });

  it("global fallback chain shows friendly CLI display name and effort selector", async () => {
    const { patchCalls } = installBackend();
    const user = userEvent.setup();
    render(<App />);

    const settingsView = await openModelSettings(user);
    await user.click(within(settingsView).getByTestId("settings-nav-quotas"));
    await user.click(within(settingsView).getByTestId("settings-global-fallback-add"));

    const gProv = within(settingsView).getByTestId("settings-global-fallback-provider-0");
    await selectStudioOption(user, gProv, "opencode2");
    expect(gProv.textContent).toContain("OpenCode ACP");

    const gModel = within(settingsView).getByTestId("settings-global-fallback-model-0");
    await selectStudioOption(user, gModel, "opencode-go/glm-5.4");
    const gEffort = within(settingsView).getByTestId("settings-global-fallback-effort-0");
    await selectStudioOption(user, gEffort, "max");

    await waitFor(() => {
      const policy = patchCalls[patchCalls.length - 1]?.modelFallbackPolicy as {
        globalFallbacks: Array<{ providerId: string; modelId: string; effort?: string }>;
      } | undefined;
      expect(policy?.globalFallbacks).toEqual([
        {
          providerId: "opencode2",
          modelId: "opencode-go/glm-5.4",
          effort: "max",
        },
      ]);
    });
    const policy = patchCalls[patchCalls.length - 1]!.modelFallbackPolicy as {
      globalFallbacks: Array<{ providerId: string; modelId: string; effort?: string }>;
    };
    expect(policy.globalFallbacks).toEqual([
      {
        providerId: "opencode2",
        modelId: "opencode-go/glm-5.4",
        effort: "max",
      },
    ]);
  });

  it("renders raw effort labels cleanly without signal bar glyphs or extra translated hints", async () => {
    installBackend();
    const user = userEvent.setup();
    render(<App />);

    const settingsView = await openModelSettings(user);
    const dispEffort = within(settingsView).getByTestId("settings-dispatcher-effort");
    const workerEffort = within(settingsView).getByTestId("settings-worker-effort");

    await waitFor(() => {
      expect(dispEffort).toHaveAttribute("data-value", "high");
      expect(workerEffort).toHaveAttribute("data-value", "high");
    });

    // 设置视图中不得出现任何信号条元素
    expect(settingsView.querySelectorAll(".gs-effort-bars, .gs-effort-bar")).toHaveLength(0);

    // 展开总控档位下拉：无信号条、严格展示原始档位名，不附带额外中文译注
    await user.click(dispEffort);
    const dispListbox = await screen.findByRole("listbox", { name: "总控模型档位" });
    expect(dispListbox.querySelectorAll(".gs-effort-bars, .gs-effort-bar")).toHaveLength(0);
    const dispOptions = within(dispListbox).getAllByRole("option");
    expect(
      dispOptions
        .filter((el) => el.getAttribute("data-value") !== "")
        .map((el) => (el.textContent ?? "").trim()),
    ).toEqual(["Low", "Medium", "High", "Extra"]);

    // 选中「默认」后保留原始默认档位名（High），且无信号条
    await user.click(dispOptions.find((el) => el.getAttribute("data-value") === "")!);
    expect(dispEffort).toHaveAttribute("data-value", "");
    expect(dispEffort.textContent).toContain("默认");
    expect(dispEffort.textContent).toContain("High");
    expect(dispEffort.querySelectorAll(".gs-effort-bars, .gs-effort-bar")).toHaveLength(0);

    // 切换到 OpenCode 的 qwen4-max 并验证原始档位名如实展示
    const workerModel = within(settingsView).getByTestId("settings-worker-model");
    await selectStudioOption(user, workerModel, "opencode-go/qwen4-max");
    await user.click(workerEffort);
    const workerListbox = await screen.findByRole("listbox", { name: "默认 Worker 模型档位" });
    expect(workerListbox.querySelectorAll(".gs-effort-bars, .gs-effort-bar")).toHaveLength(0);
    expect(
      within(workerListbox)
        .getAllByRole("option")
        .filter((el) => el.getAttribute("data-value") !== "")
        .map((el) => (el.textContent ?? "").trim()),
    ).toEqual(["None", "Low", "High", "Xhigh"]);
    await user.keyboard("{Escape}");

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
