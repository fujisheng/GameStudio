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

describe("StudioSettingsView Output Language Settings (TDD)", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function installMockBackend(options?: {
    initialOutputLanguage?: string;
    canManageGovernance?: boolean;
  }) {
    let settings = {
      dispatcherAgent: "opencode2",
      dispatcherModel: "",
      workerAgent: "opencode2",
      workerModel: "",
      outputLanguage: options?.initialOutputLanguage ?? "zh-CN",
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

    const permissions =
      options?.canManageGovernance === false
        ? ["view", "discuss"]
        : [
            "view",
            "discuss",
            "task_manage",
            "project_manage",
            "governance_manage",
            "user_manage",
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
              id: "u-user",
              username: "producer",
              displayName: "制作人",
              role: options?.canManageGovernance === false ? "developer" : "admin",
              isActive: true,
              allProjects: true,
              permissions,
              createdAt: 1_765_000_000_000,
            },
            producerMemberId: "m-admin",
          });
        }
        if (p === "/api/studio/settings" && method === "GET") {
          return createJsonRes({ settings: structuredClone(settings) });
        }
        if (p === "/api/studio/settings" && method === "PATCH") {
          const body = JSON.parse(String(init?.body ?? "{}")) as Record<
            string,
            unknown
          >;
          patchCalls.push(body);
          settings = {
            ...settings,
            ...body,
            updatedAt: settings.updatedAt + 1000,
          };
          return createJsonRes({ settings: structuredClone(settings) });
        }
        if (p === "/api/runtime/providers") {
          return createJsonRes({ driverName: "acp", providers: [] });
        }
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
              providers: [],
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
                ratio: 0.1,
                percent: 10,
                enabledCount: 0,
                measurableCount: 0,
                unavailableCount: 0,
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
        if (p === "/api/projects") return createJsonRes({ projects: [] });
        if (p === "/api/dispatch/overview") {
          return createJsonRes({ projects: [], pendingDecisions: [] });
        }
        if (p === "/api/inbox") return createJsonRes({ blockers: [], gates: [] });
        if (p === "/api/chats") return createJsonRes({ chats: [] });
        if (p === "/api/skills") return createJsonRes({ skills: [] });
        if (p === "/api/workflows/templates") {
          return createJsonRes({ templates: [] });
        }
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
          return createJsonRes({
            enabled: false,
            udpPort: 39010,
            mdnsActive: false,
            serverName: "GS",
            pendingRequests: [],
            pairedDevices: [],
          });
        }
        return createJsonRes({});
      }),
    );

    return { patchCalls, getSettings: () => settings };
  }

  async function openSettings(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByTestId("account-menu-trigger"));
    const menu = await screen.findByTestId("account-menu-popover");
    await user.click(within(menu).getByTestId("nav-settings"));
    return screen.findByTestId("studio-settings-view");
  }

  it("renders output language StudioSelect and '?' help tip in '常规', saves immediately on selection, and removes duplicate control from '调度与自动化'", async () => {
    const mock = installMockBackend({ initialOutputLanguage: "zh-CN" });
    const user = userEvent.setup();
    const firstMount = render(<App />);

    const settingsView = await openSettings(user);
    expect(settingsView.querySelectorAll("select")).toHaveLength(0);

    const langSelect = within(settingsView).getByTestId(
      "settings-output-language",
    );
    expect(langSelect).toHaveAttribute("role", "combobox");
    expect(langSelect).toHaveAttribute("data-value", "zh-CN");
    expect(
      within(settingsView).getByTestId("settings-help-output-language"),
    ).toBeInTheDocument();

    // Selecting English immediately saves via PATCH /api/studio/settings
    await selectStudioOption(user, langSelect, "en");
    await waitFor(() => {
      expect(mock.patchCalls.length).toBeGreaterThanOrEqual(1);
    });
    expect(mock.patchCalls[mock.patchCalls.length - 1]).toEqual({
      outputLanguage: "en",
    });
    expect(langSelect).toHaveAttribute("data-value", "en");
    expect(
      await within(settingsView).findByText(/输出语言已切换为/),
    ).toBeInTheDocument();

    // Switch to '调度与自动化' tab -> duplicate output language picker is removed
    await user.click(within(settingsView).getByTestId("settings-nav-dispatch"));
    expect(
      within(settingsView).queryByTestId("settings-dispatch-output-language"),
    ).toBeNull();

    // Switch back to '常规', change to Japanese and verify persistence
    await user.click(within(settingsView).getByTestId("settings-nav-general"));
    await selectStudioOption(
      user,
      within(settingsView).getByTestId("settings-output-language"),
      "ja",
    );
    await waitFor(() => {
      expect(mock.getSettings().outputLanguage).toBe("ja");
    });
    expect(mock.patchCalls[mock.patchCalls.length - 1]).toEqual({
      outputLanguage: "ja",
    });

    // Remounting preserves persisted 'ja' value
    firstMount.unmount();
    render(<App />);
    const remountSettings = await openSettings(user);
    expect(
      within(remountSettings).getByTestId("settings-output-language"),
    ).toHaveAttribute("data-value", "ja");
  });

  it("disables output language selector when user lacks governance_manage permission", async () => {
    installMockBackend({
      initialOutputLanguage: "zh-CN",
      canManageGovernance: false,
    });
    const user = userEvent.setup();
    render(<App />);

    const settingsView = await openSettings(user);
    const langSelect = within(settingsView).getByTestId(
      "settings-output-language",
    );
    expect(langSelect).toBeDisabled();
  });
});
