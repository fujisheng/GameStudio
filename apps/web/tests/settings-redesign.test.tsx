import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_MODEL_FALLBACK_POLICY } from "@gamestudio/protocol";
import { App } from "../src/App";
import { selectStudioOption } from "./helpers/select-helper";

function createJsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("StudioSettingsView minimalist Codex-style redesign (TDD)", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function installMockBackend(options?: {
    dispatcherModel?: string;
    workerModel?: string;
    taskDesignModel?: string;
    maxConcurrentWorkers?: number;
  }) {
    let settings = {
      dispatcherAgent: "opencode2",
      dispatcherModel: options?.dispatcherModel ?? "",
      workerAgent: "opencode2",
      workerModel: options?.workerModel ?? "",
      trustLevel: "key_decisions" as const,
      maxAutoHealRounds: 2,
      fastPathEnabled: true,
      tierT1Model: "",
      tierT2Model: "",
      tierT3Model: "",
      dailyBudgetUsd: 0,
      workerStallTimeoutSec: 900,
      evolutionMode: "approval_required" as const,
      maxConcurrentWorkers: options?.maxConcurrentWorkers ?? 3,
      mergeAutoL0: true,
      mergeStrategy: "no_ff" as const,
      taskRouting: {
        design: {
          enabled: true,
          providerId: "opencode2",
          modelId: options?.taskDesignModel ?? "",
        },
        coding: { enabled: true, providerId: "", modelId: "" },
        frontend_ui: { enabled: true, providerId: "", modelId: "" },
        art_audio: { enabled: true, providerId: "", modelId: "" },
        qa_verify: { enabled: true, providerId: "", modelId: "" },
        docs_ops: { enabled: true, providerId: "", modelId: "" },
        integration: { enabled: true, providerId: "", modelId: "" },
      },
      modelFallbackPolicy: { ...DEFAULT_MODEL_FALLBACK_POLICY },
      updatedAt: 1_765_000_000_000,
    };

    const providers = [
      {
        id: "opencode2",
        displayName: "OpenCode ACP",
        available: true,
        resolvedPath: "/usr/local/bin/opencode",
        version: "2.5.1",
        supportsHttpMcp: true,
        supportsStdioMcp: true,
        defaultModelId: "google-ai-plan/gemini-4-hydrogen",
        models: [
          { id: "google-ai-plan/gemini-4-neon", name: "Google AI / Gemini 4 Neon" },
          { id: "google-ai-plan/gemini-4-hydrogen", name: "Google AI / Gemini 4 Hydrogen" },
          { id: "opencode-go/qwen3.8-max", name: "OpenCode Go / Qwen3.8 Max" },
          { id: "opencode-go/glm-5.3-flash", name: "OpenCode Go / GLM-5.3-Flash" },
          { id: "opencode/big-pickle", name: "OpenCode / Big Pickle" },
        ],
      },
      {
        id: "antigravity",
        displayName: "Antigravity ACP",
        available: true,
        resolvedPath: "/usr/local/bin/agy",
        version: "1.5.25",
        supportsHttpMcp: false,
        supportsStdioMcp: true,
        defaultModelId: "gemini-4-neon",
        models: [
          { id: "gemini-4-neon", name: "Gemini 4 Neon" },
          { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
        ],
      },
    ];

    const patchCalls: Array<Record<string, unknown>> = [];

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
          return createJsonRes({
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
          return createJsonRes({ settings: structuredClone(settings) });
        }
        if (p === "/api/studio/settings" && method === "PATCH") {
          const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
          patchCalls.push(body);
          settings = { ...settings, ...body, updatedAt: settings.updatedAt + 1000 };
          return createJsonRes({ settings: structuredClone(settings) });
        }
        if (p === "/api/runtime/providers") return createJsonRes({ driverName: "acp", providers });
        if (p === "/api/runtime/status") {
          return createJsonRes({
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
          return createJsonRes({
            usage: {
              generatedAt: 1_765_000_000_000,
              dailyBudgetUsd: 0,
              overall: {
                level: "plenty",
                label: "充裕",
                ratio: 0.16,
                percent: 16,
                enabledCount: 2,
                measurableCount: 2,
                unavailableCount: 0,
                bottleneckId: "opencode2",
                bottleneckName: "OpenCode ACP",
                totalTodayRuns: 5,
                totalActiveRuns: 0,
                totalTodayTokens: 0,
                totalTodayCostUsd: 0,
              },
              items: [
                {
                  id: "opencode2",
                  providerId: "opencode2",
                  displayName: "OpenCode ACP",
                  planLabel: "OpenCode Go",
                  kind: "provider",
                  enabled: true,
                  available: true,
                  roles: ["coordinator", "worker"],
                  activeModel: "google-ai-plan/gemini-4-hydrogen",
                  modelsCount: 5,
                  version: "2.5.1",
                  quota: {
                    availability: "available",
                    source: "provider_api",
                    unit: "percent",
                    used: 16,
                    limit: 100,
                    remaining: 84,
                    ratio: 0.16,
                    percent: 16,
                    level: "plenty",
                    levelLabel: "充裕",
                    resetCycle: "monthly",
                    resetAt: 1_766_000_000_000,
                    note: "实时采集",
                    windows: [],
                  },
                  localUsage: {
                    todayRuns: 5,
                    cycleRuns: 10,
                    activeRuns: 0,
                    todayTokens: 0,
                    cycleTokens: 0,
                    todayCostUsd: 0,
                    cycleCostUsd: 0,
                    lastUsedAt: 1_765_000_000_000,
                  },
                  error: null,
                },
                {
                  id: "custom-cli",
                  providerId: "custom-cli",
                  displayName: "Custom CLI",
                  planLabel: "Manual",
                  kind: "provider",
                  enabled: true,
                  available: true,
                  roles: [],
                  activeModel: null,
                  modelsCount: 0,
                  version: null,
                  quota: {
                    availability: "unknown",
                    source: "unknown",
                    unit: "usd",
                    used: 0,
                    limit: null,
                    remaining: null,
                    ratio: null,
                    percent: null,
                    level: "unknown",
                    levelLabel: "未知",
                    resetCycle: "monthly",
                    resetAt: null,
                    note: null,
                    windows: [],
                  },
                  localUsage: {
                    todayRuns: 0,
                    cycleRuns: 0,
                    activeRuns: 0,
                    todayTokens: 0,
                    cycleTokens: 0,
                    todayCostUsd: 0,
                    cycleCostUsd: 0,
                    lastUsedAt: null,
                  },
                  error: null,
                },
              ],
              quotaCooldowns: [],
            },
          });
        }
        if (p === "/api/projects") return createJsonRes({ projects: [] });
        if (p === "/api/dispatch/overview") return createJsonRes({ projects: [], pendingDecisions: [] });
        if (p === "/api/inbox") return createJsonRes({ blockers: [], gates: [] });
        if (p === "/api/chats") return createJsonRes({ chats: [] });
        if (p === "/api/skills") return createJsonRes({ skills: [] });
        if (p === "/api/workflows/templates") return createJsonRes({ templates: [] });
        if (p === "/api/workflows/runs") return createJsonRes({ runs: [] });
        if (p === "/api/client/connect-info") {
          return createJsonRes({
            localUrl: "http://127.0.0.1:3900",
            lanUrls: [],
            recommendedMobileUrl: null,
            relay: null,
          });
        }
        if (p === "/api/relay/config") {
          return createJsonRes({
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
          return createJsonRes({ enabled: false, udpPort: 39010, mdnsActive: false, serverName: "GS", pendingRequests: [], pairedDevices: [] });
        }
        return createJsonRes({});
      }),
    );

    return { patchCalls };
  }

  async function openSettings(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByTestId("account-menu-trigger"));
    const menu = await screen.findByTestId("account-menu-popover");
    await user.click(within(menu).getByTestId("nav-settings"));
    return screen.findByTestId("studio-settings-view");
  }

  it("uses single-line nav labels, real grouped <select> pickers everywhere (zero datalists), preserves custom saved models, and drops tier/verbose copy", async () => {
    const { patchCalls } = installMockBackend({
      dispatcherModel: "offline-custom/my-saved-model",
    });
    const user = userEvent.setup();
    render(<App />);

    const settingsView = await openSettings(user);

    // 1) Left nav uses concise single-line labels (no redundant subtitle paragraphs)
    const modelsNav = within(settingsView).getByTestId("settings-nav-models");
    expect(modelsNav.textContent?.trim()).toBe("CLI 与模型");
    expect(within(settingsView).queryByText("自研 ACP 基座与并发策略")).toBeNull();
    expect(within(settingsView).queryByText("主题配色与操作习惯")).toBeNull();

    // 2) Switch to models tab
    await user.click(modelsNav);

    // All model pickers and bounded numeric pickers use flat StudioSelect comboboxes, ZERO <datalist> or native <select>
    expect(settingsView.querySelectorAll("datalist")).toHaveLength(0);
    expect(settingsView.querySelectorAll("select")).toHaveLength(0);

    await user.click(within(settingsView).getByTestId("settings-activity-override-toggle-dispatch_coordinate"));
    const dispModel = within(settingsView).getByTestId("settings-activity-preferred-model-dispatch_coordinate");
    const presetSel = within(settingsView).getByTestId("settings-dispatch-preset-select");
    await user.click(within(settingsView).getByTestId("settings-activity-override-toggle-explore_decide"));
    const exploreModel = within(settingsView).getByTestId("settings-activity-preferred-model-explore_decide");

    expect(dispModel).toHaveAttribute("role", "combobox");
    expect(presetSel).toHaveAttribute("role", "combobox");
    expect(exploreModel).toHaveAttribute("role", "combobox");

    // Saved offline model is preserved cleanly in select options & grouped pools exist
    expect(dispModel).toHaveAttribute("data-value", "offline-custom/my-saved-model");
    await user.click(dispModel);
    const dispListbox = await screen.findByRole("listbox");
    expect(within(dispListbox).getAllByRole("group").length).toBeGreaterThanOrEqual(2);
    await user.keyboard("{Escape}");

    // Add coding ladder row -> uses StudioSelect combobox, NOT <input>
    await user.click(within(settingsView).getByTestId("settings-ladder-add-coding:medium"));
    const ladderModel = within(settingsView).getByTestId("settings-ladder-model-coding:medium-0");
    expect(ladderModel).toHaveAttribute("role", "combobox");

    // Select OpenCode Go model cleanly via dropdown without typing text
    await selectStudioOption(user, dispModel, "opencode-go/qwen3.8-max");

    // Switch to dispatch tab -> maxConcurrentWorkers uses StudioSelect combobox
    await user.click(within(settingsView).getByTestId("settings-nav-dispatch"));
    const maxWorkers = within(settingsView).getByTestId("settings-max-concurrent-workers");
    expect(maxWorkers).toHaveAttribute("role", "combobox");
    await selectStudioOption(user, maxWorkers, "5");

    // Redundant verbose descriptive paragraphs are gone
    expect(within(settingsView).queryByText(/自研 Agent Client Protocol 直连/)).toBeNull();
    expect(within(settingsView).queryByText(/拒绝弱\/免费模型顶替主力研发工单/)).toBeNull();
    expect(within(settingsView).queryByText(/L0 零冲突且 gate\.json 验证全绿后/)).toBeNull();

    await waitFor(() => {
      expect(
        patchCalls.some((p) => {
          const acts = p.activityRouting as
            | Record<string, { preferredTarget?: { modelId?: string } }>
            | undefined;
          return acts?.dispatch_coordinate?.preferredTarget?.modelId === "opencode-go/qwen3.8-max";
        }),
      ).toBe(true);
      expect(patchCalls.some((p) => p.maxConcurrentWorkers === 5)).toBe(true);
    });

    // 3) Switch to quotas tab: old globalFallbacks editor removed, jump link to ladders present, NO T1/T2/T3 manual tier inputs; live-metered quota row collapses manual override inputs until requested
    await user.click(within(settingsView).getByTestId("settings-nav-quotas"));
    expect(within(settingsView).queryByTestId("settings-global-fallback-add")).toBeNull();
    expect(within(settingsView).getByTestId("settings-goto-capability-ladders")).toBeInTheDocument();

    expect(within(settingsView).queryByText(/T1 轻量\/文档模型/)).toBeNull();
    expect(within(settingsView).queryByText(/T2 主力编码模型/)).toBeNull();
    expect(within(settingsView).queryByText(/T3 旗舰攻坚模型/)).toBeNull();

    const quotaCard = within(settingsView).getByTestId("settings-subscription-quotas-card");
    expect(within(quotaCard).queryByTestId("settings-quota-limit-opencode2")).toBeNull();
    expect(within(quotaCard).getByTestId("settings-quota-limit-custom-cli")).toBeInTheDocument();
  });
});
