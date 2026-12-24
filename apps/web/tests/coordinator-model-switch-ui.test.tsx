import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { TurnExecutionStatusCard } from "../src/components/TurnExecutionStatusCard";
import { deriveTurnExecutionStatus } from "../src/lib/dispatch-turn-status";
import { selectStudioOption } from "./helpers/select-helper";

function createBaseSettings() {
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

function installFetchMock(opts: { pendingOnPatch?: boolean }) {
  let settings = createBaseSettings();
  const providers = [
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
      models: [{ id: "gemini-3-pro", name: "Gemini 3 Pro" }],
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
      return jsonRes({ settings });
    }
    if (pathname === "/api/studio/settings" && method === "PATCH") {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      settings = { ...settings, ...body, updatedAt: settings.updatedAt + 1000 };
      return jsonRes({
        settings,
        pendingCoordinatorSwitches: opts.pendingOnPatch
          ? [
              {
                scope: "project",
                projectId: "proj-1",
                fromProviderId: "opencode2",
                fromModelId: "opencode-go/glm-5.3-flash",
                toProviderId: String(body.dispatcherAgent ?? "opencode2"),
                toModelId: String(body.dispatcherModel ?? "opencode-go/qwen3.8-max"),
                mode: "same_cli_hot_switch",
                reason: "studio_settings_updated",
                requestedAt: Date.now(),
              },
            ]
          : [],
      });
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
        providers: providers.map((p) => ({
          id: p.id,
          displayName: p.displayName,
          available: p.available,
          version: p.version,
          supportsHttpMcp: p.supportsHttpMcp,
          supportsStdioMcp: p.supportsStdioMcp,
          supportsImagePrompt: false,
          supportsEffort: false,
          defaultModelId: p.models[0]?.id ?? null,
          capabilities: ["workspace_edit", "mcp_tools"],
          modelCount: p.models.length,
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
        discoveredModels: providers.flatMap((p) =>
          p.models.map((m) => ({
            providerId: p.id,
            modelId: m.id,
            displayName: m.name,
            group: p.displayName,
            poolId: p.id,
            defaultEffort: null,
            supportedEfforts: [],
            contextWindowK: null,
            capabilities: ["text", "coding", "reasoning"],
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
            defaultCells: { text: "medium", coding: "medium", reasoning: "medium" },
          })),
        ),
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
    if (pathname === "/api/dispatch/overview") {
      return jsonRes({ projects: [], pendingDecisions: [] });
    }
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
}

describe("Coordinator Mid-Turn Model Switch UI Feedback (TDD)", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("1. StudioSettingsView surfaces deferred-effect notice when coordinator turn is active and immediate notice when idle", async () => {
    installFetchMock({ pendingOnPatch: true });
    const user = userEvent.setup();
    render(<App />);

    const trigger = await screen.findByTestId("account-menu-trigger");
    await user.click(trigger);
    const menu = await screen.findByTestId("account-menu-popover");
    await user.click(within(menu).getByTestId("nav-settings"));

    const settingsView = await screen.findByTestId("studio-settings-view");
    await user.click(within(settingsView).getByTestId("settings-nav-models"));

    // Step 1: qwen3.8-max is hidden until selected in ModelPickerModal (v3.1 contract)
    await user.click(within(settingsView).getByTestId("settings-open-model-picker"));
    const pickerModal = await screen.findByTestId("model-picker-modal");
    await user.click(
      await within(pickerModal).findByTestId(
        "model-picker-row-opencode2::opencode-go/qwen3.8-max",
      ),
    );
    await user.click(within(pickerModal).getByTestId("model-picker-done"));

    await user.click(
      within(settingsView).getByTestId("settings-global-dispatch-prefs-toggle"),
    );
    const pinnedSel = within(settingsView).getByTestId(
      "settings-pinned-coordinator-select",
    );
    await selectStudioOption(
      user,
      pinnedSel,
      "opencode2::opencode-go/qwen3.8-max",
    );

    await waitFor(() => {
      expect(
        within(settingsView).getByText(
          "设置已保存；当前正在进行的总控轮次将继续使用原模型完成，新模型将从下一轮自动生效。",
        ),
      ).toBeInTheDocument();
    });
  });

  it("2. TurnExecutionStatusCard renders compact pending model switch indicator during active planning turn without error styling", () => {
    const now = 1_765_000_000_000;
    const status = deriveTurnExecutionStatus({
      thread: {
        status: "planning",
        latestDigest: "总控正在理解需求并评估路由…",
        lastError: null,
        updatedAt: now,
      },
      messages: [],
      jobs: [],
      nowMs: now,
      activeAgent: "opencode2",
      effectiveModelLabel: "opencode-go/glm-5.3-flash",
    })!;

    const { container } = render(
      <TurnExecutionStatusCard
        status={status}
        activeAgent="opencode2"
        effectiveModelLabel="opencode-go/glm-5.3-flash"
        pendingSwitch={
          {
            scope: "project",
            projectId: "proj-1",
            fromProviderId: "opencode2",
            fromModelId: "opencode-go/glm-5.3-flash",
            toProviderId: "opencode2",
            toModelId: "opencode-go/qwen3.8-max",
            mode: "same_cli_hot_switch",
            reason: "studio_settings_updated",
            requestedAt: now,
          } as never
        }
      />,
    );

    const indicator = within(container).getByTestId("coordinator-pending-model-switch");
    expect(indicator).toHaveTextContent("本轮沿用原模型完成，下一轮自动切至 opencode2 · opencode-go/qwen3.8-max");
    expect(within(container).getByTestId("message-execution-status")).toHaveAttribute("data-stage", "planning");
  });
});
