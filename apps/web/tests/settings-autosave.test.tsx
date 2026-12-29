import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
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

function installAutoSaveBackend(options?: { failFirstSettingsPatch?: boolean }) {
  let settings = {
    dispatcherAgent: "opencode2",
    dispatcherModel: "google-ai-plan/gemini-4-hydrogen",
    dispatcherEffort: "",
    workerAgent: "opencode2",
    workerModel: "google-ai-plan/gemini-4-neon",
    workerEffort: "",
    outputLanguage: "zh-CN",
    trustLevel: "key_decisions" as const,
    maxAutoHealRounds: 2,
    fastPathEnabled: true,
    tierT1Model: "",
    tierT2Model: "",
    tierT3Model: "",
    dailyBudgetUsd: 10,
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

  let remainingFailures = options?.failFirstSettingsPatch ? 1 : 0;
  const settingsPatches: Array<Record<string, unknown>> = [];
  const pluginPatches: Array<{ id: string; body: Record<string, unknown> }> = [];
  const quotaPuts: Array<{ providerId: string; body: Record<string, unknown> }> = [];

  const plugins = [
    {
      manifest: {
        id: "unity.game-preview",
        name: "Unity WebGL 预览",
        description: "内置 Unity WebGL 构建产物预览插件",
        version: "1.0.0",
        author: "GameStudio",
        icon: "gamepad",
        kind: "game_preview",
        source: "builtin",
        engineTypes: ["unity"],
        capabilities: ["preview"],
        tags: ["Unity"],
        priority: 100,
        defaultInstalled: true,
        defaultEnabled: true,
        removable: false,
        previewSubdirs: ["Build"],
        settingsSchema: [
          {
            key: "defaultBuildSubdir",
            label: "默认构建子目录",
            type: "string",
            defaultValue: "Build",
          },
          {
            key: "autoReload",
            label: "构建后自动刷新",
            type: "boolean",
            defaultValue: true,
          },
        ],
      },
      installed: true,
      enabled: true,
      config: { defaultBuildSubdir: "Build", autoReload: true },
      updatedAt: 1_765_000_000_000,
    },
  ];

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
        settingsPatches.push(body);
        if (remainingFailures > 0) {
          remainingFailures -= 1;
          return createJsonRes({ message: "模拟网络中断" }, 500);
        }
        settings = {
          ...settings,
          ...body,
          updatedAt: settings.updatedAt + 1000,
        };
        return createJsonRes({ settings: structuredClone(settings) });
      }
      if (p === "/api/plugins" && method === "GET") {
        return createJsonRes({ plugins: structuredClone(plugins) });
      }
      if (p.startsWith("/api/plugins/") && method === "PATCH") {
        const id = decodeURIComponent(p.slice("/api/plugins/".length));
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        pluginPatches.push({ id, body });
        const target = plugins.find((pl) => pl.manifest.id === id);
        if (target && body.config && typeof body.config === "object") {
          target.config = { ...target.config, ...(body.config as Record<string, unknown>) };
        }
        return createJsonRes({ plugin: structuredClone(target) });
      }
      if (p === "/api/runtime/providers") {
        return createJsonRes({
          driverName: "acp",
          providers: [
            {
              id: "opencode2",
              displayName: "OpenCode ACP",
              available: true,
              version: "2.5.1",
              defaultModelId: "google-ai-plan/gemini-4-hydrogen",
              models: [
                { id: "google-ai-plan/gemini-4-neon", name: "Gemini 4 Neon" },
                { id: "google-ai-plan/gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
              ],
            },
          ],
        });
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
      if (p === "/api/runtime/usage" && method === "GET") {
        return createJsonRes({
          usage: {
            generatedAt: 1_765_000_000_000,
            dailyBudgetUsd: settings.dailyBudgetUsd,
            overall: {
              level: "plenty",
              label: "充裕",
              ratio: 0.1,
              percent: 10,
              enabledCount: 1,
              measurableCount: 1,
              unavailableCount: 0,
              bottleneckId: "opencode2",
              bottleneckName: "OpenCode ACP",
              totalTodayRuns: 1,
              totalActiveRuns: 0,
              totalTodayTokens: 0,
              totalTodayCostUsd: 0,
            },
            items: [
              {
                id: "antigravity",
                providerId: "antigravity",
                displayName: "Antigravity ACP",
                planLabel: "",
                kind: "provider",
                enabled: true,
                available: true,
                roles: ["worker"],
                activeModel: "",
                modelsCount: 1,
                version: "1.0",
                quota: {
                  availability: "unknown",
                  source: "local_budget",
                  unit: "usd",
                  used: 1,
                  limit: null,
                  remaining: null,
                  ratio: null,
                  percent: null,
                  level: "unknown",
                  levelLabel: "未知",
                  resetCycle: "daily",
                  resetAt: null,
                  note: "",
                  windows: [],
                },
                localUsage: {
                  todayRuns: 1,
                  cycleRuns: 1,
                  activeRuns: 0,
                  todayTokens: 0,
                  cycleTokens: 0,
                  todayCostUsd: 1,
                  cycleCostUsd: 1,
                  lastUsedAt: 1_765_000_000_000,
                },
                error: null,
              },
            ],
            quotaCooldowns: [],
          },
        });
      }
      if (p.startsWith("/api/runtime/usage/providers/") && method === "PUT") {
        const providerId = decodeURIComponent(p.slice("/api/runtime/usage/providers/".length));
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        quotaPuts.push({ providerId, body });
        return createJsonRes({
          usage: {
            generatedAt: 1_765_000_000_000,
            dailyBudgetUsd: settings.dailyBudgetUsd,
            overall: {
              level: "plenty",
              label: "充裕",
              ratio: 0.1,
              percent: 10,
              enabledCount: 1,
              measurableCount: 1,
              unavailableCount: 0,
              bottleneckId: "antigravity",
              bottleneckName: "Antigravity ACP",
              totalTodayRuns: 1,
              totalActiveRuns: 0,
              totalTodayTokens: 0,
              totalTodayCostUsd: 0,
            },
            items: [],
            quotaCooldowns: [],
          },
        });
      }
      if (p === "/api/system/fonts") {
        return createJsonRes({
          platform: "darwin",
          source: "os_native",
          fonts: [{ family: "PingFang SC", monospace: false }],
          cachedAt: 1_765_000_000_000,
        });
      }
      if (p === "/api/updates/status") {
        return createJsonRes({
          serverVersion: "0.4.20",
          channel: "stable",
          hasDesktopLatest: false,
          hasMobileManifest: false,
          desktopLatest: null,
          mobileManifest: null,
          history: [],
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
        return createJsonRes({
          enabled: false,
          udpPort: 39010,
          mdnsActive: false,
          serverName: "GS",
          pendingRequests: [],
          pairedDevices: [],
        });
      }
      if (p === "/api/client/connect-info") {
        return createJsonRes({ localUrl: "http://127.0.0.1:3900", lanUrls: [], recommendedMobileUrl: null, relay: null });
      }
      if (p === "/api/projects") return createJsonRes({ projects: [] });
      if (p === "/api/dispatch/overview") return createJsonRes({ projects: [], pendingDecisions: [] });
      if (p === "/api/inbox") return createJsonRes({ blockers: [], gates: [] });
      if (p === "/api/chats") return createJsonRes({ chats: [] });
      if (p === "/api/skills") return createJsonRes({ skills: [] });
      if (p === "/api/workflows/templates") return createJsonRes({ templates: [] });
      if (p === "/api/workflows/runs") return createJsonRes({ runs: [] });
      return createJsonRes({});
    }),
  );

  return { settingsPatches, pluginPatches, quotaPuts };
}

async function openSettings(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByTestId("account-menu-trigger"));
  const menu = await screen.findByTestId("account-menu-popover");
  await user.click(within(menu).getByTestId("nav-settings"));
  const settingsView = await screen.findByTestId("studio-settings-view", {}, { timeout: 5000 });
  await screen.findByTestId("settings-nav-general", {}, { timeout: 5000 });
  return settingsView;
}

describe("Settings Auto-Save & Zero Save Buttons Contract", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("exposes zero manual Save buttons across all 9 settings categories and expanded plugin settings", async () => {
    installAutoSaveBackend();
    const user = userEvent.setup();
    render(<App />);

    const settingsView = await openSettings(user);
    const categories = [
      "general",
      "appearance",
      "models",
      "dispatch",
      "quotas",
      "plugins",
      "network",
      "updates",
      "account",
    ];

    for (const cat of categories) {
      await user.click(await screen.findByTestId(`settings-nav-${cat}`, {}, { timeout: 5000 }));
      if (cat === "models") {
        const prefsToggle = within(settingsView).queryByTestId(
          "settings-global-dispatch-prefs-toggle",
        );
        if (prefsToggle) await user.click(prefsToggle);
        const sandboxToggle = within(settingsView).queryByTestId(
          "settings-matrix-sandbox-toggle",
        );
        if (sandboxToggle) await user.click(sandboxToggle);
      }
      if (cat === "plugins") {
        const toggle = await within(settingsView).findByTestId(
          "plugin-store-config-toggle-unity.game-preview",
        );
        await user.click(toggle);
      }
      const buttons = within(settingsView).getAllByRole("button");
      const saveButtons = buttons.filter((btn) =>
        /^(保存|保存更改|保存配置|保存更新源|保存设置)$/.test(
          (btn.textContent ?? "").trim(),
        ),
      );
      expect(
        saveButtons.map((b) => b.textContent?.trim()),
        `Category "${cat}" must have zero manual Save buttons`,
      ).toEqual([]);
      expect(within(settingsView).queryByTestId("save-studio-settings-button")).toBeNull();
      expect(within(settingsView).queryByTestId("relay-save-button")).toBeNull();
      expect(within(settingsView).queryByTestId("update-save-prefs-button")).toBeNull();
      expect(within(settingsView).queryByTestId("settings-quota-save-antigravity")).toBeNull();
      expect(
        within(settingsView).queryByTestId("plugin-store-config-save-unity.game-preview"),
      ).toBeNull();
    }
  });

  it("shows clear error + retry on failed save without losing edited value, then recovers on retry", async () => {
    const { settingsPatches } = installAutoSaveBackend({ failFirstSettingsPatch: true });
    const user = userEvent.setup();
    render(<App />);

    const settingsView = await openSettings(user);
    await user.click(await screen.findByTestId("settings-nav-dispatch", {}, { timeout: 5000 }));

    const trustSelect = within(settingsView).getByTestId("settings-trust-level");
    await selectStudioOption(user, trustSelect, "full_auto");

    // Failed PATCH keeps user's selection intact and surfaces retry button
    const statusEl = await within(settingsView).findByTestId("settings-autosave-status");
    await waitFor(() => {
      expect(statusEl).toHaveTextContent("保存失败");
    });
    expect(trustSelect).toHaveAttribute("data-value", "full_auto");
    expect(settingsPatches).toHaveLength(1);

    // Retry succeeds with exact failed payload
    await user.click(within(statusEl).getByTestId("settings-autosave-retry-button"));
    await waitFor(() => {
      expect(settingsPatches).toHaveLength(2);
      expect(statusEl).toHaveTextContent("已自动保存");
    });
    expect(settingsPatches[1]).toMatchObject({ trustLevel: "full_auto" });
  });

  it("debounces numeric/text inputs without per-keystroke API spam and flushes immediately on blur", async () => {
    const { settingsPatches, pluginPatches, quotaPuts } = installAutoSaveBackend();
    const user = userEvent.setup();
    render(<App />);

    const settingsView = await openSettings(user);
    await user.click(await screen.findByTestId("settings-nav-quotas", {}, { timeout: 5000 }));

    // Daily budget debounced -> flush on blur sends a single PATCH
    const budgetInput = within(settingsView).getByTestId("settings-daily-budget-input");
    await user.clear(budgetInput);
    await user.type(budgetInput, "42");
    expect(settingsPatches).toHaveLength(0);
    budgetInput.blur();
    await waitFor(() => expect(settingsPatches).toHaveLength(1));
    expect(settingsPatches[0]).toMatchObject({ dailyBudgetUsd: 42 });

    // Quota limit debounced -> flush on blur sends single PUT
    const quotaInput = within(settingsView).getByTestId("settings-quota-limit-antigravity");
    await user.type(quotaInput, "50");
    expect(quotaPuts).toHaveLength(0);
    quotaInput.blur();
    await waitFor(() => expect(quotaPuts).toHaveLength(1));
    expect(quotaPuts[0]?.body).toMatchObject({ quotaLimit: 50 });

    // Plugin schema boolean commits immediately; string field debounces & flushes on blur
    await user.click(await screen.findByTestId("settings-nav-plugins", {}, { timeout: 5000 }));
    await user.click(
      await within(settingsView).findByTestId("plugin-store-config-toggle-unity.game-preview"),
    );
    await user.click(
      within(settingsView).getByTestId("plugin-store-config-field-unity.game-preview-autoReload"),
    );
    await waitFor(() => expect(pluginPatches).toHaveLength(1));
    expect(pluginPatches[0]?.body).toMatchObject({
      config: { defaultBuildSubdir: "Build", autoReload: false },
    });

    const dirInput = within(settingsView).getByTestId(
      "plugin-store-config-field-unity.game-preview-defaultBuildSubdir",
    );
    await user.clear(dirInput);
    await user.type(dirInput, "Build/WebGL2");
    expect(pluginPatches).toHaveLength(1);
    dirInput.blur();
    await waitFor(() => expect(pluginPatches).toHaveLength(2));
    expect(pluginPatches[1]?.body).toMatchObject({
      config: { defaultBuildSubdir: "Build/WebGL2", autoReload: false },
    });
  });
});
