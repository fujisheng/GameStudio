import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MODEL_FALLBACK_POLICY,
  type SubscriptionUsageSummary,
} from "@gamestudio/protocol";
import { App } from "../src/App";
import { SubscriptionQuotaEntry } from "../src/components/SubscriptionQuotaEntry";
import { selectStudioOption } from "./helpers/select-helper";

function createSettingsPayload() {
  return {
    dispatcherAgent: "opencode2",
    dispatcherModel: "google-ai-plan/gemini-4-neon",
    workerAgent: "opencode2",
    workerModel: "google-ai-plan/gemini-4-neon",
    trustLevel: "key_decisions" as const,
    maxAutoHealRounds: 2,
    fastPathEnabled: true,
    tierT1Model: "",
    tierT2Model: "",
    tierT3Model: "",
    dailyBudgetUsd: 0,
    workerStallTimeoutSec: 900,
    evolutionMode: "approval_required" as const,
    maxConcurrentWorkers: 3,
    mergeAutoL0: true,
    mergeStrategy: "no_ff" as const,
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
  };
}

describe("Phase A Web UI: Model Fallback Policy & Quota Cooldown Reset (TDD)", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("renders quota failover settings card, weak-model warning badge on task fallbacks, and saves PATCH payload", async () => {
    let settings = createSettingsPayload();
    const patchCalls: Array<Record<string, unknown>> = [];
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
          { id: "google-ai-plan/gemini-4-neon", name: "Gemini 4 Neon" },
          { id: "opencode-go/glm-5.3-flash", name: "GLM 5.3 Flash" },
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
          { id: "gemini-4-neon", name: "Gemini 4 Neon" },
          { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
        ],
      },
    ];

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
          settings = { ...settings, ...body, updatedAt: settings.updatedAt + 1000 };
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
              appVersion: "2.1.0",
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
          return jsonRes({
            localUrl: "http://127.0.0.1:3900",
            lanUrls: [],
            recommendedMobileUrl: null,
            relay: null,
          });
        }
        if (p === "/api/relay/config") {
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
              status: {
                state: "disabled",
                latencyMs: null,
                lastError: null,
                connectedAt: null,
              },
            },
          });
        }
        if (p === "/api/lan/status") {
          return jsonRes({
            enabled: true,
            udpPort: 41234,
            mdnsActive: false,
            serverName: "GameStudio",
            pendingRequests: [],
            pairedDevices: [],
          });
        }
        return jsonRes({});
      }),
    );

    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByTestId("account-menu-trigger"));
    const menu = await screen.findByTestId("account-menu-popover");
    await user.click(within(menu).getByTestId("nav-settings"));
    const settingsView = await screen.findByTestId("studio-settings-view");
    await user.click(within(settingsView).getByTestId("settings-nav-quotas"));

    const failoverCard = await within(settingsView).findByTestId(
      "settings-model-failover-card",
    );
    expect(failoverCard).toBeInTheDocument();

    // Add a weak model fallback to coding task row under CLI 与模型 and verify warning badge appears
    await user.click(within(settingsView).getByTestId("settings-nav-models"));
    const toggleCodingFallbacks = within(settingsView).getByTestId(
      "settings-task-routing-fallbacks-toggle-coding",
    );
    await user.click(toggleCodingFallbacks);
    await user.click(
      within(settingsView).getByTestId("settings-task-routing-fallback-add-coding"),
    );
    const fbProviderSelect = within(settingsView).getByTestId(
      "settings-task-routing-fallback-provider-coding-0",
    );
    await selectStudioOption(user, fbProviderSelect, "opencode2");
    const fbModelSelect = within(settingsView).getByTestId(
      "settings-task-routing-fallback-model-coding-0",
    );
    await selectStudioOption(user, fbModelSelect, "opencode-go/glm-5.3-flash");

    expect(
      within(settingsView).getByTestId(
        "settings-task-routing-fallback-weak-warn-coding-0",
      ),
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(
        patchCalls.some(
          (p) =>
            (p.taskRouting as Record<string, { fallbacks?: Array<{ modelId: string }> }>)
              ?.coding?.fallbacks?.[0]?.modelId === "opencode-go/glm-5.3-flash",
        ),
      ).toBe(true);
    });
    const lastPatch = patchCalls[patchCalls.length - 1]!;
    expect(lastPatch).toHaveProperty("modelFallbackPolicy");
    expect(
      (lastPatch.taskRouting as Record<string, { fallbacks?: Array<{ modelId: string }> }>)
        ?.coding?.fallbacks?.[0]?.modelId,
    ).toBe("opencode-go/glm-5.3-flash");
  });

  it("renders cooled subscription pools inside SubscriptionQuotaEntry popover and calls onClearCooldown", async () => {
    const user = userEvent.setup();
    const onClearCooldown = vi.fn().mockResolvedValue(undefined);
    const now = Date.now();
    const summary: SubscriptionUsageSummary = {
      generatedAt: now,
      dailyBudgetUsd: 0,
      overall: {
        level: "critical",
        label: "已达上限",
        ratio: 1,
        percent: 100,
        enabledCount: 1,
        measurableCount: 1,
        unavailableCount: 0,
        bottleneckId: "opencode2",
        bottleneckName: "OpenCode ACP",
        totalTodayRuns: 2,
        totalActiveRuns: 0,
        totalTodayTokens: 1000,
        totalTodayCostUsd: 0,
      },
      items: [],
      quotaCooldowns: [
        {
          quotaPoolKey: "opencode2:google-ai-plan",
          providerId: "opencode2",
          poolId: "google-ai-plan",
          exhaustedAt: now - 60_000,
          cooldownUntil: now + 30 * 60_000,
          resetHint: "monthly",
          lastError: "Google AI Ultra monthly allowance reached",
          source: "runtime_error",
        },
      ],
    };

    render(
      <SubscriptionQuotaEntry
        usage={summary}
        loading={false}
        error={null}
        open={true}
        onOpenChange={vi.fn()}
        onRefresh={vi.fn()}
        onOpenQuotaSettings={vi.fn()}
        onClearCooldown={onClearCooldown}
      />,
    );

    const resetBtn = await screen.findByTestId(
      "quota-cooldown-reset-opencode2:google-ai-plan",
    );
    await user.click(resetBtn);
    expect(onClearCooldown).toHaveBeenCalledWith("opencode2:google-ai-plan");
  });
});
