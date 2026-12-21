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

    // 1) Legacy combined ID `gemini-4-neon-high` migrates into dispatch_coordinate override and normalizes into base model + High effort
    await user.click(within(settingsView).getByTestId("settings-activity-override-toggle-dispatch_coordinate"));
    const dispProvider = within(settingsView).getByTestId("settings-activity-preferred-provider-dispatch_coordinate");
    const dispModel = within(settingsView).getByTestId("settings-activity-preferred-model-dispatch_coordinate");
    const dispEffort = within(settingsView).getByTestId("settings-activity-preferred-effort-dispatch_coordinate");

    await waitFor(() => {
      expect(dispProvider).toHaveAttribute("data-value", "antigravity");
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

    // 5) Switching to unsupported model disables effort picker and shows "无强度"
    await selectStudioOption(user, dispModel, "gemini-pro-orchestrator-neon");
    expect(dispEffort).toBeDisabled();
    expect(dispEffort.textContent).toContain("无强度");

    // 6) Coding ladder row (OpenCode, 8 models) exposes searchable model dropdown using clean original names
    const ladderModel = within(settingsView).getByTestId("settings-ladder-model-coding:medium-0");
    await user.click(ladderModel);
    const searchInput = await screen.findByTestId("settings-ladder-model-coding:medium-0-search");
    await user.type(searchInput, "qwen4");
    const listbox = await screen.findByRole("listbox");
    const filteredValues = within(listbox)
      .getAllByRole("option")
      .map((el) => el.getAttribute("data-value"));
    expect(filteredValues).toEqual(["opencode-go/qwen4-max"]);
    await user.click(within(listbox).getByRole("option"));
    expect(ladderModel).toHaveAttribute("data-value", "opencode-go/qwen4-max");

    // Ladder effort reconciles: high is supported by Qwen4 Max, switch to xhigh
    const ladderEffort = within(settingsView).getByTestId("settings-ladder-effort-coding:medium-0");
    expect(ladderEffort).toHaveAttribute("data-value", "high");
    await selectStudioOption(user, ladderEffort, "xhigh");

    // 7) Explore activity override & ladder row both show friendly CLI names and effort picker
    await user.click(within(settingsView).getByTestId("settings-activity-override-toggle-explore_decide"));
    const exploreProv = within(settingsView).getByTestId("settings-activity-preferred-provider-explore_decide");
    const exploreModel = within(settingsView).getByTestId("settings-activity-preferred-model-explore_decide");
    const exploreEffort = within(settingsView).getByTestId("settings-activity-preferred-effort-explore_decide");
    await selectStudioOption(user, exploreProv, "opencode2");
    await selectStudioOption(user, exploreModel, "opencode-go/glm-5.4");
    await selectStudioOption(user, exploreEffort, "max");

    await user.click(within(settingsView).getByTestId("settings-ladder-add-reasoning:high"));
    const rProv = within(settingsView).getByTestId("settings-ladder-provider-reasoning:high-0");
    await user.click(rProv);
    const rProvListbox = await screen.findByRole("listbox");
    expect(within(rProvListbox).getByText("Antigravity ACP")).toBeInTheDocument();
    expect(within(rProvListbox).getByText("OpenCode ACP")).toBeInTheDocument();
    await user.keyboard("{Escape}");

    await selectStudioOption(user, rProv, "antigravity");
    const rModel = within(settingsView).getByTestId("settings-ladder-model-reasoning:high-0");
    await selectStudioOption(user, rModel, "gemini-4-neon");
    const rEffort = within(settingsView).getByTestId("settings-ladder-effort-reasoning:high-0");
    await selectStudioOption(user, rEffort, "low");

    // 8) Auto-save persists all v2 effort fields cleanly
    await waitFor(() => {
      const last = patchCalls[patchCalls.length - 1];
      const pools = last?.capabilityPools as Record<string, Array<Record<string, unknown>>> | undefined;
      const acts = last?.activityRouting as Record<string, { preferredTarget?: Record<string, unknown> }> | undefined;
      expect(pools?.["coding:medium"]?.[0]).toMatchObject({
        providerId: "opencode2",
        modelId: "opencode-go/qwen4-max",
        effort: "xhigh",
      });
      expect(pools?.["reasoning:high"]?.[0]).toMatchObject({
        providerId: "antigravity",
        modelId: "gemini-4-neon",
        effort: "low",
      });
      expect(acts?.dispatch_coordinate?.preferredTarget).toMatchObject({
        providerId: "antigravity",
        modelId: "gemini-pro-orchestrator-neon",
      });
      expect(acts?.explore_decide?.preferredTarget).toMatchObject({
        providerId: "opencode2",
        modelId: "opencode-go/glm-5.4",
        effort: "max",
      });
    });
  });

  it("supports searching '档位' and '推理强度' in settings search box and renders effort capability badge on CLI card", async () => {
    installBackend();
    const user = userEvent.setup();
    render(<App />);

    const settingsView = await openModelSettings(user);
    const agyRow = await within(settingsView).findByTestId("acp-provider-antigravity");
    expect(within(agyRow).getByTestId("acp-provider-cap-antigravity-effort_control")).toHaveTextContent("推理强度");

    const searchInput = within(settingsView).getByTestId("settings-search-input");
    await user.type(searchInput, "档位");
    const results = await within(settingsView).findByTestId("settings-search-results");
    expect(within(results).getByTestId("settings-search-result-capability-ladders")).toBeInTheDocument();
  });

  it("capability ladders show friendly CLI display name and persist effort selection", async () => {
    const { patchCalls } = installBackend();
    const user = userEvent.setup();
    render(<App />);

    const settingsView = await openModelSettings(user);
    await user.click(within(settingsView).getByTestId("settings-ladder-add-reasoning:high"));

    const gProv = within(settingsView).getByTestId("settings-ladder-provider-reasoning:high-0");
    await selectStudioOption(user, gProv, "opencode2");
    expect(gProv.textContent).toContain("OpenCode ACP");

    const gModel = within(settingsView).getByTestId("settings-ladder-model-reasoning:high-0");
    await selectStudioOption(user, gModel, "opencode-go/glm-5.4");
    const gEffort = within(settingsView).getByTestId("settings-ladder-effort-reasoning:high-0");
    await selectStudioOption(user, gEffort, "max");

    await waitFor(() => {
      const pools = patchCalls[patchCalls.length - 1]?.capabilityPools as
        | Record<string, Array<{ providerId: string; modelId: string; effort?: string }>>
        | undefined;
      expect(pools?.["reasoning:high"]).toEqual([
        {
          providerId: "opencode2",
          modelId: "opencode-go/glm-5.4",
          effort: "max",
        },
      ]);
    });
  });

  it("renders raw effort labels cleanly without signal bar glyphs or extra translated hints", async () => {
    installBackend();
    const user = userEvent.setup();
    render(<App />);

    const settingsView = await openModelSettings(user);
    await user.click(within(settingsView).getByTestId("settings-activity-override-toggle-dispatch_coordinate"));
    const dispEffort = within(settingsView).getByTestId("settings-activity-preferred-effort-dispatch_coordinate");
    const ladderEffort = within(settingsView).getByTestId("settings-ladder-effort-coding:medium-0");

    await waitFor(() => {
      expect(dispEffort).toHaveAttribute("data-value", "high");
      expect(ladderEffort).toHaveAttribute("data-value", "high");
    });

    // 设置视图中不得出现任何信号条元素
    expect(settingsView.querySelectorAll(".gs-effort-bars, .gs-effort-bar")).toHaveLength(0);

    // 展开首选推理强度下拉：无信号条、严格展示原始档位名，不附带额外中文译注
    await user.click(dispEffort);
    const dispListbox = await screen.findByRole("listbox", { name: "指令统筹与调度 首选推理强度" });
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
    const ladderModel = within(settingsView).getByTestId("settings-ladder-model-coding:medium-0");
    await selectStudioOption(user, ladderModel, "opencode-go/qwen4-max");
    await user.click(ladderEffort);
    const workerListbox = await screen.findByRole("listbox", { name: "主力编码 顺位 1 推理强度" });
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
