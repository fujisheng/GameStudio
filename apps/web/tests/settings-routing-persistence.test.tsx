import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { selectStudioOption } from "./helpers/select-helper";

interface MockSettings {
  dispatcherAgent: string;
  dispatcherModel: string;
  workerAgent: string;
  workerModel: string;
  trustLevel: "confirm_every_step" | "key_decisions" | "full_auto";
  maxAutoHealRounds: number;
  fastPathEnabled: boolean;
  tierT1Model: string;
  tierT2Model: string;
  tierT3Model: string;
  dailyBudgetUsd: number;
  workerStallTimeoutSec: number;
  evolutionMode: "off" | "approval_required" | "auto_project";
  maxConcurrentWorkers: number;
  mergeAutoL0: boolean;
  mergeStrategy: "no_ff" | "squash";
  taskRouting: Record<
    string,
    { enabled: boolean; providerId: string; modelId: string }
  >;
  updatedAt: number;
}

function createInitialSettings(): MockSettings {
  return {
    dispatcherAgent: "opencode2",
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
    taskRouting: {
      design: { enabled: true, providerId: "", modelId: "" },
      coding: { enabled: true, providerId: "", modelId: "" },
      frontend_ui: { enabled: true, providerId: "", modelId: "" },
      art_audio: { enabled: true, providerId: "", modelId: "" },
      qa_verify: { enabled: true, providerId: "", modelId: "" },
      docs_ops: { enabled: true, providerId: "", modelId: "" },
      integration: { enabled: true, providerId: "", modelId: "" },
    },
    updatedAt: 1_765_000_000_000,
  };
}

function installSettingsFetchMock(
  initialSettings: MockSettings,
  providersOverride?: Array<Record<string, unknown>>,
) {
  let settings = structuredClone(initialSettings);
  const patchCalls: Array<Record<string, unknown>> = [];

  const providers = providersOverride ?? [
    {
      id: "opencode2",
      displayName: "OpenCode ACP",
      available: true,
      resolvedPath: "/usr/local/bin/opencode",
      version: "2.1.0",
      supportsHttpMcp: true,
      supportsStdioMcp: true,
      models: [
        { id: "opencode-go/glm-5.3-flash", name: "GLM-5.3 Flash" },
        { id: "opencode-go/qwen3.8-max", name: "Qwen 3.8 Max" },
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
      models: [
        { id: "gemini-2.5-flash", name: "Gemini 2.5 Flash" },
        { id: "gemini-3-pro", name: "Gemini 3 Pro" },
      ],
    },
  ];

  const jsonRes = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const rawUrl = typeof input === "string" ? input : input.toString();
    const url = new URL(rawUrl, "http://127.0.0.1:3900");
    const method = (init?.method ?? "GET").toUpperCase();
    const pathname = url.pathname;

    if (pathname === "/api/auth/me") {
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
    if (pathname === "/api/studio/settings" && method === "GET") {
      return jsonRes({ settings: structuredClone(settings) });
    }
    if (pathname === "/api/studio/settings" && method === "PATCH") {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      patchCalls.push(body);
      settings = {
        ...settings,
        ...body,
        taskRouting: body.taskRouting
          ? {
              ...settings.taskRouting,
              ...(body.taskRouting as MockSettings["taskRouting"]),
            }
          : settings.taskRouting,
        updatedAt: settings.updatedAt + 1000,
      } as MockSettings;
      return jsonRes({ settings: structuredClone(settings) });
    }
    if (pathname === "/api/runtime/status") {
      return jsonRes({
        status: {
          available: true,
          appRunning: true,
          reachable: true,
          driverName: "acp",
          runtimeId: "self-hosted-acp",
          appVersion: "2.1.0",
          hosts: [{ id: "local", name: "本机自研 ACP", kind: "local" }],
          agents: providers.map((p, i) => ({
            id: p.id,
            name: p.displayName,
            default: i === 0,
          })),
          providers,
          error: null,
        },
      });
    }
    if (pathname === "/api/runtime/providers") {
      return jsonRes({ driverName: "acp", providers });
    }
    if (pathname === "/api/runtime/usage") {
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
        },
      });
    }
    if (pathname === "/api/projects") return jsonRes({ projects: [] });
    if (pathname === "/api/dispatch/overview")
      return jsonRes({ projects: [], pendingDecisions: [] });
    if (pathname === "/api/inbox") return jsonRes({ blockers: [], gates: [] });
    if (pathname === "/api/chats") return jsonRes({ chats: [] });
    if (pathname === "/api/runners") return jsonRes({ runners: [] });
    if (pathname === "/api/locks") return jsonRes({ locks: [], waitQueue: [] });
    if (pathname === "/api/runner-tokens") return jsonRes({ tokens: [] });
    if (pathname === "/api/skills") return jsonRes({ skills: [] });
    if (pathname === "/api/roles") return jsonRes({ roles: [] });
    if (pathname === "/api/members") return jsonRes({ members: [] });
    if (pathname === "/api/workflows/templates") return jsonRes({ templates: [] });
    if (pathname === "/api/workflows/runs") return jsonRes({ runs: [] });
    if (pathname === "/api/discussions") return jsonRes({ discussions: [] });
    if (pathname === "/api/users") return jsonRes({ users: [] });
    if (pathname === "/api/client/connect-info") {
      return jsonRes({
        localUrl: "http://127.0.0.1:3900",
        lanUrls: [],
        recommendedMobileUrl: null,
        relay: null,
      });
    }
    if (pathname === "/api/relay/config") {
      return jsonRes({
        config: {
          enabled: false,
          relayUrl: "",
          nodeId: "node-1",
          nodeName: "GameStudio",
          allowInsecureLan: false,
          hasRelaySecret: false,
          hasClientToken: false,
          endpointUrl: null,
          status: { state: "disabled", latencyMs: null, lastError: null, connectedAt: null },
        },
      });
    }
    if (pathname === "/api/lan/status") {
      return jsonRes({
        enabled: true,
        udpPort: 41234,
        mdnsActive: false,
        serverName: "GameStudio",
        pendingRequests: [],
        pairedDevices: [],
      });
    }
    if (pathname === "/healthz") {
      return jsonRes({ ok: true, buildMismatch: false, pendingMigrationsCount: 0 });
    }
    return jsonRes({});
  });

  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, patchCalls, getSettings: () => settings };
}

async function openDispatchSettings(user: ReturnType<typeof userEvent.setup>) {
  const trigger = await screen.findByTestId("account-menu-trigger");
  await user.click(trigger);
  const menu = await screen.findByTestId("account-menu-popover");
  await user.click(within(menu).getByTestId("nav-settings"));
  const settingsView = await screen.findByTestId("studio-settings-view");
  await user.click(within(settingsView).getByTestId("settings-nav-models"));
  return settingsView;
}

describe("StudioSettingsView Capability Dispatch Persistence & Refresh (TDD)", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("Bugfix: does NOT revert ladder/activity edits when refreshRuntimeAndDispatch / refresh CLI runs", async () => {
    installSettingsFetchMock(createInitialSettings());
    const user = userEvent.setup();
    render(<App />);

    const settingsView = await openDispatchSettings(user);
    await user.click(within(settingsView).getByTestId("settings-activity-override-toggle-dispatch_coordinate"));
    const dispProvider = within(settingsView).getByTestId(
      "settings-activity-preferred-provider-dispatch_coordinate",
    );
    const dispModel = within(settingsView).getByTestId(
      "settings-activity-preferred-model-dispatch_coordinate",
    );
    await user.click(within(settingsView).getByTestId("settings-ladder-add-coding:medium"));
    const ladderProv = within(settingsView).getByTestId(
      "settings-ladder-provider-coding:medium-0",
    );
    const ladderModel = within(settingsView).getByTestId(
      "settings-ladder-model-coding:medium-0",
    );

    await selectStudioOption(user, dispProvider, "antigravity");
    await selectStudioOption(user, dispModel, "gemini-2.5-flash");
    await selectStudioOption(user, ladderProv, "opencode2");
    await selectStudioOption(user, ladderModel, "opencode-go/qwen3.8-max");

    // Simulate background refresh (clicking Refresh CLI calls refreshRuntimeAndDispatch -> GET /api/studio/settings)
    await user.click(
      within(settingsView).getByTestId("settings-refresh-runtime-button"),
    );

    await waitFor(() => {
      expect(
        within(settingsView).getByTestId("settings-refresh-runtime-button"),
      ).not.toBeDisabled();
    });

    // Edits MUST survive background refresh without reverting!
    expect(dispProvider).toHaveAttribute("data-value", "antigravity");
    expect(dispModel).toHaveAttribute("data-value", "gemini-2.5-flash");
    expect(ladderProv).toHaveAttribute("data-value", "opencode2");
    expect(ladderModel).toHaveAttribute("data-value", "opencode-go/qwen3.8-max");
  });

  it("Feature: configures task activity routing overrides in StudioSettingsView, saves via PATCH v2, and retains values after refresh", async () => {
    const mock = installSettingsFetchMock(createInitialSettings());
    const user = userEvent.setup();
    render(<App />);

    const settingsView = await openDispatchSettings(user);
    const routingCard = within(settingsView).getByTestId(
      "settings-activity-routing-card",
    );

    await user.click(within(routingCard).getByTestId("settings-activity-override-toggle-explore_decide"));
    const designProvider = within(routingCard).getByTestId(
      "settings-activity-preferred-provider-explore_decide",
    );
    const designModel = within(routingCard).getByTestId(
      "settings-activity-preferred-model-explore_decide",
    );
    await user.click(within(routingCard).getByTestId("settings-activity-override-toggle-ui_visual"));
    const uiProvider = within(routingCard).getByTestId(
      "settings-activity-preferred-provider-ui_visual",
    );
    const uiModel = within(routingCard).getByTestId(
      "settings-activity-preferred-model-ui_visual",
    );
    await user.click(within(routingCard).getByTestId("settings-activity-override-toggle-quick_assist"));
    const docsToggle = within(routingCard).getByTestId(
      "settings-activity-enabled-quick_assist",
    ) as HTMLInputElement;

    await selectStudioOption(user, designProvider, "opencode2");
    await selectStudioOption(user, designModel, "opencode-go/qwen3.8-max");

    await selectStudioOption(user, uiProvider, "antigravity");
    await selectStudioOption(user, uiModel, "gemini-3-pro");

    await user.click(docsToggle);

    await waitFor(() => {
      expect(
        mock.patchCalls.some(
          (p) =>
            (p as { activityRouting?: { quick_assist?: { enabled?: boolean } } }).activityRouting?.quick_assist?.enabled === false,
        ),
      ).toBe(true);
    });

    const lastPatch = mock.patchCalls[mock.patchCalls.length - 1] as {
      dispatchSchemaVersion?: number;
      activityRouting?: Record<
        string,
        { enabled: boolean; preferredTarget?: { providerId: string; modelId: string } | null }
      >;
    };
    expect(lastPatch.dispatchSchemaVersion).toBe(2);
    expect(lastPatch.activityRouting?.explore_decide?.preferredTarget).toMatchObject({
      providerId: "opencode2",
      modelId: "opencode-go/qwen3.8-max",
    });
    expect(lastPatch.activityRouting?.ui_visual?.preferredTarget).toMatchObject({
      providerId: "antigravity",
      modelId: "gemini-3-pro",
    });
    expect(lastPatch.activityRouting?.quick_assist?.enabled).toBe(false);

    // Refresh CLI again -> saved activityRouting must remain intact
    await user.click(
      within(settingsView).getByTestId("settings-refresh-runtime-button"),
    );
    await waitFor(() => {
      expect(designProvider).toHaveAttribute("data-value", "opencode2");
      expect(designModel).toHaveAttribute("data-value", "opencode-go/qwen3.8-max");
      expect(uiProvider).toHaveAttribute("data-value", "antigravity");
      expect(uiModel).toHaveAttribute("data-value", "gemini-3-pro");
      expect(docsToggle.checked).toBe(false);
    });
  });

  it("Guard: clears incompatible model ID when switching a CLI selector to another provider inside a capability ladder", async () => {
    installSettingsFetchMock({
      ...createInitialSettings(),
      workerAgent: "opencode2",
      workerModel: "opencode-go/glm-5.3-flash",
    });
    const user = userEvent.setup();
    render(<App />);

    const settingsView = await openDispatchSettings(user);
    const ladderProv = within(settingsView).getByTestId(
      "settings-ladder-provider-coding:medium-0",
    );
    const ladderModel = within(settingsView).getByTestId(
      "settings-ladder-model-coding:medium-0",
    );

    await waitFor(() => {
      expect(ladderProv).toHaveAttribute("data-value", "opencode2");
      expect(ladderModel).toHaveAttribute("data-value", "opencode-go/glm-5.3-flash");
    });

    // Switch CLI from opencode2 -> antigravity; opencode-go/glm-5.3-flash belongs to opencode2 only, so clear it
    await selectStudioOption(user, ladderProv, "antigravity");
    expect(ladderModel).toHaveAttribute("data-value", "");
  });

  it("forces /api/runtime/status?refresh=1 on sidebar refresh and surfaces diagnostic tooltips on ACP provider badges", async () => {
    const mock = installSettingsFetchMock(createInitialSettings(), [
      {
        id: "opencode2",
        displayName: "OpenCode ACP",
        available: true,
        resolvedPath: "C:\\Users\\Dev\\AppData\\Roaming\\npm\\opencode.cmd",
        version: "2.1.0",
        supportsHttpMcp: true,
        supportsStdioMcp: true,
        models: [{ id: "opencode-go/glm-5.3-flash", name: "GLM-5.3 Flash" }],
      },
      {
        id: "antigravity",
        displayName: "Antigravity ACP",
        available: false,
        resolvedPath: null,
        version: null,
        supportsHttpMcp: false,
        supportsStdioMcp: true,
        error: "Executable 'agy' not found",
      },
    ]);
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByTestId("account-menu-trigger"));
    const refreshBtn = await screen.findByTestId("menu-refresh-all-button");
    await user.click(refreshBtn);

    await waitFor(() => {
      const requestedUrls = mock.fetchMock.mock.calls.map(([input]) =>
        typeof input === "string" ? input : input.toString(),
      );
      expect(
        requestedUrls.some((u) => u.includes("/api/runtime/status?refresh=1")),
      ).toBe(true);
    });

    const settingsView = await openDispatchSettings(user);
    const agyRow = await within(settingsView).findByTestId("acp-provider-antigravity");
    const agyBadge = within(agyRow).getByText("未就绪");
    expect(agyBadge).toHaveAttribute("title", "Executable 'agy' not found");

    const ocRow = within(settingsView).getByTestId("acp-provider-opencode2");
    const ocToggle = within(ocRow).getByTestId("catalog-provider-toggle-opencode2");
    expect(ocToggle).toHaveTextContent("1 个模型");
    expect(ocToggle).toHaveAttribute(
      "title",
      "C:\\Users\\Dev\\AppData\\Roaming\\npm\\opencode.cmd",
    );
  });
});
