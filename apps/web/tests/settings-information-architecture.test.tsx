import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_MODEL_FALLBACK_POLICY } from "@gamestudio/protocol";
import { App } from "../src/App";
import { STUDIO_ICON_REGISTRY } from "../src/components/icons";
import {
  SETTINGS_GROUPS,
  SETTINGS_SECTIONS,
  normalizeSettingsSection,
  searchSettingsCatalog,
} from "../src/lib/settings-catalog";
import { selectStudioOption } from "./helpers/select-helper";

function createJsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("1. Settings Catalog Metadata & Search Unit Tests (TDD)", () => {
  it("defines 4 coherent groups covering all 12 settings sections with valid StudioIcons", () => {
    expect(SETTINGS_GROUPS.map((g) => g.id)).toEqual([
      "preferences",
      "agents",
      "connections",
      "studio",
    ]);
    expect(SETTINGS_SECTIONS.map((s) => s.id)).toEqual([
      "general",
      "appearance",
      "account",
      "models",
      "dispatch",
      "quotas",
      "network",
      "updates",
      "plugins",
      "templates",
      "studio_members",
      "channels",
    ]);

    const groupedIds = SETTINGS_GROUPS.flatMap((g) => g.sectionIds);
    expect(groupedIds).toEqual(SETTINGS_SECTIONS.map((s) => s.id));
    expect(new Set(groupedIds).size).toBe(12);

    for (const group of SETTINGS_GROUPS) {
      expect(group.label.trim().length).toBeGreaterThan(0);
      expect(group.sectionIds.length).toBeGreaterThan(0);
    }

    for (const sec of SETTINGS_SECTIONS) {
      expect(sec.label.trim().length).toBeGreaterThan(0);
      expect(sec.description.trim().length).toBeGreaterThan(0);
      expect(STUDIO_ICON_REGISTRY[sec.icon]).toBeDefined();
    }
  });

  it("normalizes legacy 'efficiency' -> 'quotas' and 'members' -> 'templates', falling back unknown values to 'general'", () => {
    expect(normalizeSettingsSection("efficiency")).toBe("quotas");
    expect(normalizeSettingsSection("members")).toBe("templates");
    expect(normalizeSettingsSection("updates")).toBe("updates");
    expect(normalizeSettingsSection("plugins")).toBe("plugins");
    expect(normalizeSettingsSection("models")).toBe("models");
    expect(normalizeSettingsSection("unknown-tab")).toBe("general");
    expect(normalizeSettingsSection(null)).toBe("general");
    expect(normalizeSettingsSection(undefined)).toBe("general");
  });

  it("maps keyword search queries accurately to cohesive sectionId and anchorId", () => {
    const expectedMatches: Array<{
      query: string;
      sectionId: string;
      anchorId: string;
    }> = [
      { query: "字体", sectionId: "appearance", anchorId: "settings-typography-section" },
      { query: "插件", sectionId: "plugins", anchorId: "plugin-store" },
      { query: "合入", sectionId: "dispatch", anchorId: "settings-merge-section" },
      { query: "预算", sectionId: "quotas", anchorId: "settings-budget-section" },
      { query: "中转", sectionId: "network", anchorId: "settings-relay-section" },
      { query: "更新", sectionId: "updates", anchorId: "settings-updates-section" },
      { query: "口令", sectionId: "account", anchorId: "settings-account-section" },
      { query: "超时", sectionId: "dispatch", anchorId: "settings-execution-section" },
      { query: "快捷键", sectionId: "general", anchorId: "settings-workspace-section" },
      { query: "语言", sectionId: "general", anchorId: "settings-output-language-section" },
      { query: "盲审", sectionId: "dispatch", anchorId: "settings-collaboration-section" },
    ];

    for (const item of expectedMatches) {
      const results = searchSettingsCatalog(item.query);
      expect(results.length, `No results for "${item.query}"`).toBeGreaterThan(0);
      expect(
        results.some(
          (r) =>
            r.sectionId === item.sectionId && r.anchorId === item.anchorId,
        ),
        `Expected "${item.query}" to match ${item.sectionId}#${item.anchorId}, got ${JSON.stringify(results)}`,
      ).toBe(true);
    }

    expect(searchSettingsCatalog("zzzz-not-matching-anything")).toEqual([]);
  });
});

describe("2. Settings Center IA Reachability, Non-Mixing, Search & Dirty Preservation (TDD)", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function installMockBackend() {
    let settings = {
      dispatcherAgent: "opencode2",
      dispatcherModel: "google-ai-plan/gemini-4-hydrogen",
      workerAgent: "opencode2",
      workerModel: "google-ai-plan/gemini-4-neon",
      outputLanguage: "zh-CN",
      trustLevel: "key_decisions" as const,
      maxAutoHealRounds: 2,
      fastPathEnabled: true,
      tierT1Model: "",
      tierT2Model: "",
      tierT3Model: "",
      dailyBudgetUsd: 12,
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
          return createJsonRes({ driverName: "acp", providers });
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
              providers,
              error: null,
            },
          });
        }
        if (p === "/api/runtime/usage") {
          return createJsonRes({
            usage: {
              generatedAt: 1_765_000_000_000,
              dailyBudgetUsd: settings.dailyBudgetUsd,
              overall: {
                level: "plenty",
                label: "充裕",
                ratio: 0.2,
                percent: 20,
                enabledCount: 1,
                measurableCount: 1,
                unavailableCount: 0,
                bottleneckId: "opencode2",
                bottleneckName: "OpenCode ACP",
                totalTodayRuns: 3,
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
                  modelsCount: 3,
                  version: "2.5.1",
                  quota: {
                    availability: "available",
                    source: "provider_api",
                    unit: "percent",
                    used: 20,
                    limit: 100,
                    remaining: 80,
                    ratio: 0.2,
                    percent: 20,
                    level: "plenty",
                    levelLabel: "充裕",
                    resetCycle: "monthly",
                    resetAt: 1_766_000_000_000,
                    note: "实时采集",
                    windows: [],
                  },
                  localUsage: {
                    todayRuns: 3,
                    cycleRuns: 8,
                    activeRuns: 0,
                    todayTokens: 0,
                    cycleTokens: 0,
                    todayCostUsd: 0,
                    cycleCostUsd: 0,
                    lastUsedAt: 1_765_000_000_000,
                  },
                  error: null,
                },
              ],
              quotaCooldowns: [],
            },
          });
        }
        if (p === "/api/updates/status") {
          return createJsonRes({
            serverVersion: "0.4.12",
            channel: "stable",
            hasDesktopLatest: true,
            hasMobileManifest: true,
            desktopLatest: null,
            mobileManifest: null,
            history: [],
          });
        }
        if (p === "/api/projects") return createJsonRes({ projects: [] });
        if (p === "/api/dispatch/overview") {
          return createJsonRes({ projects: [], pendingDecisions: [] });
        }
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

    return { patchCalls };
  }

  async function openSettings(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByTestId("account-menu-trigger"));
    const menu = await screen.findByTestId("account-menu-popover");
    await user.click(within(menu).getByTestId("nav-settings"));
    return screen.findByTestId("studio-settings-view");
  }

  it("walks all 9 cohesive categories, verifies non-mixing boundaries, preserves footer minimalism, and reaches every setting", async () => {
    installMockBackend();
    const user = userEvent.setup();
    render(<App />);

    // v3 shell keeps strict收口: account-menu-trigger lives in project-rail footer (quota unified in bottom-status-bar)
    const rail = await screen.findByTestId("project-rail");
    const sidebar = await screen.findByTestId("desktop-sidebar");
    expect(within(rail).getByTestId("account-menu-trigger")).toBeInTheDocument();
    expect(within(sidebar).queryByTestId("subscription-quota-trigger")).toBeNull();
    expect(within(sidebar).queryByTestId("nav-settings")).toBeNull();
    expect(within(sidebar).queryByTestId("theme-toggle-button")).toBeNull();
    const statusBar = await screen.findByTestId("bottom-status-bar");
    expect(within(statusBar).getByTestId("subscription-quota-trigger")).toBeInTheDocument();

    const settingsView = await openSettings(user);

    // 4 groups + 12 single-line nav buttons (v3 IA)
    expect(within(settingsView).getByTestId("settings-nav-group-preferences")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("settings-nav-group-agents")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("settings-nav-group-connections")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("settings-nav-group-studio")).toBeInTheDocument();

    const navButtons = within(settingsView).getAllByTestId(/^settings-nav-(?!group-)/);
    expect(navButtons.map((el) => el.getAttribute("data-testid"))).toEqual([
      "settings-nav-general",
      "settings-nav-appearance",
      "settings-nav-account",
      "settings-nav-models",
      "settings-nav-dispatch",
      "settings-nav-quotas",
      "settings-nav-network",
      "settings-nav-updates",
      "settings-nav-plugins",
      "settings-nav-templates",
      "settings-nav-studio_members",
      "settings-nav-channels",
    ]);

    // 1. general
    expect(within(settingsView).getByTestId("settings-section-title")).toHaveTextContent("通用");
    expect(within(settingsView).getByTestId("settings-language-card")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("settings-output-language")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("settings-workspace-card")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("settings-send-shortcut")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("pro-mode-toggle")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("settings-notifications-toggle")).toBeInTheDocument();
    expect(within(settingsView).queryByTestId("settings-appearance-card")).toBeNull();
    expect(within(settingsView).queryByTestId("settings-plugin-store-card")).toBeNull();
    expect(within(settingsView).queryByTestId("settings-markdown-plugins-card")).toBeNull();
    expect(settingsView.querySelectorAll("select")).toHaveLength(0);

    // 2. appearance
    await user.click(within(settingsView).getByTestId("settings-nav-appearance"));
    expect(within(settingsView).getByTestId("settings-section-title")).toHaveTextContent("外观与字体");
    expect(within(settingsView).getByTestId("settings-appearance-card")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("settings-typography-card")).toBeInTheDocument();
    expect(within(settingsView).queryByTestId("settings-layout-card")).toBeNull();
    expect(within(settingsView).queryByTestId("settings-left-sidebar-width")).toBeNull();
    expect(within(settingsView).queryByTestId("settings-right-panel-width")).toBeNull();
    expect(searchSettingsCatalog("侧栏默认宽度")).toEqual([]);
    expect(within(settingsView).queryByTestId("settings-output-language")).toBeNull();
    expect(within(settingsView).queryByTestId("settings-plugin-store-card")).toBeNull();
    expect(settingsView.querySelectorAll("select")).toHaveLength(0);

    // 3. models (v3.1 Capability Matrix)
    await user.click(within(settingsView).getByTestId("settings-nav-models"));
    expect(within(settingsView).getByTestId("settings-section-title")).toHaveTextContent("CLI 与模型");
    expect(within(settingsView).getByTestId("settings-open-model-picker")).toBeInTheDocument();
    const hasMatrix = Boolean(within(settingsView).queryByTestId("settings-capability-matrix-card"));
    const hasEmpty = Boolean(within(settingsView).queryByTestId("matrix-empty-onboarding"));
    expect(hasMatrix || hasEmpty).toBe(true);
    if (hasMatrix) {
      expect(within(settingsView).getByTestId("settings-global-dispatch-prefs-card")).toBeInTheDocument();
    }
    expect(within(settingsView).queryByTestId("settings-default-models-card")).toBeNull();
    expect(within(settingsView).queryByTestId("settings-task-routing-card")).toBeNull();
    expect(within(settingsView).queryByTestId("settings-merge-card")).toBeNull();
    expect(within(settingsView).queryByTestId("settings-model-failover-card")).toBeNull();
    expect(settingsView.querySelectorAll("select")).toHaveLength(0);

    // 4. dispatch
    await user.click(within(settingsView).getByTestId("settings-nav-dispatch"));
    expect(within(settingsView).getByTestId("settings-section-title")).toHaveTextContent("调度与自动化");
    expect(within(settingsView).getByTestId("settings-execution-card")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("settings-trust-level")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("settings-fast-path-toggle")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("settings-collaboration-card")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("settings-merge-card")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("settings-evolution-card")).toBeInTheDocument();
    expect(within(settingsView).queryByTestId("settings-dispatch-output-language")).toBeNull();
    expect(within(settingsView).queryByTestId("settings-model-failover-card")).toBeNull();
    expect(within(settingsView).queryByTestId("settings-subscription-quotas-card")).toBeNull();
    expect(settingsView.querySelectorAll("select")).toHaveLength(0);

    // 5. quotas
    await user.click(within(settingsView).getByTestId("settings-nav-quotas"));
    expect(within(settingsView).getByTestId("settings-section-title")).toHaveTextContent("额度与订阅");
    expect(within(settingsView).getByTestId("settings-subscription-quotas-card")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("settings-budget-card")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("settings-daily-budget-input")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("settings-model-failover-card")).toBeInTheDocument();
    expect(within(settingsView).queryByTestId("settings-evolution-mode")).toBeNull();
    expect(within(settingsView).queryByTestId("settings-fast-path-toggle")).toBeNull();
    expect(settingsView.querySelectorAll("select")).toHaveLength(0);

    // 6. plugins
    await user.click(within(settingsView).getByTestId("settings-nav-plugins"));
    expect(within(settingsView).getByTestId("settings-section-title")).toHaveTextContent("插件与扩展");
    expect(within(settingsView).getByTestId("settings-plugin-store-card")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("settings-markdown-plugins-card")).toBeInTheDocument();
    expect(settingsView.querySelectorAll("select")).toHaveLength(0);

    // 7. network
    await user.click(within(settingsView).getByTestId("settings-nav-network"));
    expect(within(settingsView).getByTestId("settings-section-title")).toHaveTextContent("网络与中转");
    expect(within(settingsView).getByTestId("lan-discovery-settings-card")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("relay-settings-card")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("app-connect-info-card")).toBeInTheDocument();
    expect(within(settingsView).queryByTestId("update-settings-card")).toBeNull();
    expect(settingsView.querySelectorAll("select")).toHaveLength(0);

    // 8. updates
    await user.click(within(settingsView).getByTestId("settings-nav-updates"));
    expect(within(settingsView).getByTestId("settings-section-title")).toHaveTextContent("更新与分发");
    expect(within(settingsView).getByTestId("update-settings-card")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("update-check-button")).toBeInTheDocument();
    expect(within(settingsView).queryByTestId("relay-settings-card")).toBeNull();
    expect(settingsView.querySelectorAll("select")).toHaveLength(0);

    // 9. account
    await user.click(within(settingsView).getByTestId("settings-nav-account"));
    expect(within(settingsView).getByTestId("settings-section-title")).toHaveTextContent("账户与安全");
    expect(within(settingsView).getByTestId("settings-account-card")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("settings-session-card")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("settings-open-account-modal-button")).toBeInTheDocument();
    expect(settingsView.querySelectorAll("select")).toHaveLength(0);
  });

  it("supports instant search jump across categories, bottom-left quota popover jump to quotas, and cross-tab dirty preservation", async () => {
    const { patchCalls } = installMockBackend();
    const user = userEvent.setup();
    render(<App />);

    // Jump from bottom-left quota dial -> quotas category
    await user.click(await screen.findByTestId("subscription-quota-trigger"));
    const popover = await screen.findByTestId("subscription-quota-popover");
    await user.click(within(popover).getByTestId("quota-popover-settings-button"));

    const settingsView = await screen.findByTestId("studio-settings-view");
    expect(within(settingsView).getByTestId("settings-nav-quotas")).toHaveAttribute(
      "data-active",
      "true",
    );
    expect(
      within(settingsView).getByTestId("settings-subscription-quotas-card"),
    ).toBeInTheDocument();

    // Quick search -> "更新" jumps to updates
    const searchInput = within(settingsView).getByTestId("settings-search-input");
    await user.type(searchInput, "更新");
    const searchResults = await within(settingsView).findByTestId(
      "settings-search-results",
    );
    await user.click(
      within(searchResults).getByTestId("settings-search-result-updates-card"),
    );
    expect(within(settingsView).getByTestId("settings-nav-updates")).toHaveAttribute(
      "data-active",
      "true",
    );
    expect(within(settingsView).getByTestId("update-settings-card")).toBeInTheDocument();
    expect(searchInput).toHaveValue("");

    // Quick search -> "合入" jumps to dispatch
    await user.type(searchInput, "合入");
    const mergeResults = await within(settingsView).findByTestId(
      "settings-search-results",
    );
    await user.click(
      within(mergeResults).getByTestId("settings-search-result-merge"),
    );
    expect(within(settingsView).getByTestId("settings-nav-dispatch")).toHaveAttribute(
      "data-active",
      "true",
    );
    expect(within(settingsView).getByTestId("settings-merge-card")).toBeInTheDocument();

    // Unmatched search shows empty state with clear button
    await user.type(searchInput, "不存在的设置关键词XYZ");
    expect(
      within(settingsView).getByTestId("settings-search-empty"),
    ).toBeInTheDocument();
    await user.click(within(settingsView).getByTestId("settings-search-clear"));
    expect(searchInput).toHaveValue("");

    // Auto-save persists immediately across models & dispatch without any manual Save button
    await user.click(within(settingsView).getByTestId("settings-nav-models"));
    expect(within(settingsView).queryByTestId("save-studio-settings-button")).toBeNull();
    await user.click(within(settingsView).getByTestId("settings-global-dispatch-prefs-toggle"));
    await selectStudioOption(
      user,
      within(settingsView).getByTestId("settings-dispatch-bias-select"),
      "quality",
    );
    await waitFor(() => {
      expect(
        patchCalls.some((c) => {
          const pool = c.modelPool as { dispatchBias?: string } | undefined;
          return c.dispatchSchemaVersion === 3 && pool?.dispatchBias === "quality";
        }),
      ).toBe(true);
    });

    await user.click(within(settingsView).getByTestId("settings-nav-dispatch"));
    expect(within(settingsView).queryByTestId("save-studio-settings-button")).toBeNull();
    await user.click(within(settingsView).getByTestId("settings-merge-auto-l0"));
    await waitFor(() => {
      expect(patchCalls.some((c) => c.mergeAutoL0 === false)).toBe(true);
    });

    await user.click(within(settingsView).getByTestId("settings-nav-appearance"));
    expect(within(settingsView).queryByTestId("settings-unsaved-banner")).toBeNull();
  });
});
