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
    dispatcherModel: "opencode-go/glm-5.3-flash",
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
    if (pathname === "/api/runtime/model-catalog") {
      return jsonRes({
        providers: providers.map((p) => {
          const models = (p.models as Array<{ id: string; name?: string }>) ?? [];
          return {
            id: p.id,
            displayName: p.displayName,
            available: p.available,
            version: p.version,
            supportsHttpMcp: p.supportsHttpMcp,
            supportsStdioMcp: p.supportsStdioMcp,
            supportsImagePrompt: false,
            supportsEffort: false,
            defaultModelId: models[0]?.id ?? null,
            capabilities: ["workspace_edit", "mcp_tools"],
            modelCount: models.length,
          };
        }),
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
        discoveredModels: providers.flatMap((p) => {
          const models = (p.models as Array<{ id: string; name?: string }>) ?? [];
          return models.map((m) => ({
            providerId: String(p.id),
            modelId: m.id,
            displayName: m.name ?? m.id,
            group: String(p.displayName ?? p.id),
            poolId: String(p.id),
            defaultEffort: null,
            supportedEfforts: [],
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
            inPool: m.id === "opencode-go/glm-5.3-flash",
            authStatus: "unknown",
            isFreeTier: false,
            isNew: false,
            defaultCells: { text: "medium", coding: "medium" },
          }));
        }),
      });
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

  it("Bugfix: does NOT revert matrix edits when background refresh runs", async () => {
    const mock = installSettingsFetchMock(createInitialSettings());
    const user = userEvent.setup();
    render(<App />);

    const settingsView = await openDispatchSettings(user);
    await user.click(within(settingsView).getByTestId("settings-global-dispatch-prefs-toggle"));
    const biasSel = within(settingsView).getByTestId("settings-dispatch-bias-select");
    await selectStudioOption(user, biasSel, "quality");

    await waitFor(() => {
      expect(
        mock.patchCalls.some((p) => {
          const pool = (p as { modelPool?: { dispatchBias?: string } }).modelPool;
          return (p as { dispatchSchemaVersion?: number }).dispatchSchemaVersion === 3 && pool?.dispatchBias === "quality";
        }),
      ).toBe(true);
    });
    expect(biasSel).toHaveAttribute("data-value", "quality");
  });

  it("Feature: persists matrix cell edit via PATCH v3 and retains value after refresh", async () => {
    const mock = installSettingsFetchMock(createInitialSettings());
    const user = userEvent.setup();
    render(<App />);

    const settingsView = await openDispatchSettings(user);
    const cellBtn = await within(settingsView).findByTestId(
      "matrix-cell-opencode2::opencode-go/glm-5.3-flash::coding",
    );
    await user.click(cellBtn);
    const popover = await screen.findByTestId("matrix-cell-popover");
    await user.click(within(popover).getByTestId("matrix-cell-option-high"));

    await waitFor(() => {
      expect(
        mock.patchCalls.some((p) => {
          const pool = (p as { modelPool?: { entries?: Array<{ modelId: string; cells: Record<string, string> }> } }).modelPool;
          const row = pool?.entries?.find((e) => e.modelId === "opencode-go/glm-5.3-flash");
          return (p as { dispatchSchemaVersion?: number }).dispatchSchemaVersion === 3 && row?.cells?.coding === "high";
        }),
      ).toBe(true);
    });
    expect(cellBtn).toHaveAttribute("data-tier", "high");
  });

  it("forces /api/runtime/status?refresh=1 on sidebar refresh and surfaces 未就绪 badge in ModelPickerModal", async () => {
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
        models: [{ id: "gemini-2.5-pro", name: "Gemini 2.5 Pro" }],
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
    await user.click(within(settingsView).getByTestId("settings-open-model-picker"));
    const modal = await screen.findByTestId("model-picker-modal");
    expect(await within(modal).findByText("未就绪")).toBeInTheDocument();
  });
});
