import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BUILTIN_STUDIO_PLUGIN_MANIFESTS,
  DEFAULT_MODEL_FALLBACK_POLICY,
  UNITY_GAME_PREVIEW_PLUGIN_ID,
  type Project,
  type StudioPluginRecord,
  type UnityPreviewStatusResponse,
} from "@gamestudio/protocol";
import { App } from "../src/App";
import { ProjectPreviewView } from "../src/components/ProjectPreviewView";
import { PluginErrorBoundary } from "../src/lib/markdown-plugins";
import {
  createCustomGamePreviewPlugin,
  createGamePreviewPluginRegistry,
  resolveActiveGamePreviewPlugin,
  type GamePreviewPlugin,
} from "../src/lib/plugins";
import { selectStudioOption } from "./helpers/select-helper";

function createJsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeBuiltinRecords(): StudioPluginRecord[] {
  const now = 1_765_000_000_000;
  return BUILTIN_STUDIO_PLUGIN_MANIFESTS.map((manifest) => ({
    manifest,
    installed: true,
    enabled: true,
    status: "active",
    config:
      manifest.id === UNITY_GAME_PREVIEW_PLUGIN_ID
        ? { defaultBuildSubdir: "Builds/WebGL", preferCompression: "gzip" }
        : {},
    installedAt: now,
    updatedAt: now,
  }));
}

function makeUnityProject(overrides?: Partial<Project>): Project {
  const now = 1_765_000_000_000;
  return {
    id: "proj-unity-1",
    slug: "unity-knight",
    name: "UnityKnight",
    description: "3D Action Unity Game",
    engineType: "unity",
    priority: 80,
    status: "active",
    defaultWorkspaceMode: "shared_locked",
    baseBranch: "main",
    gitRemote: "origin",
    artifactRetentionDays: 30,
    settings: {},
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("1. GamePreviewPluginRegistry & Fault Isolation", () => {
  it("resolves built-in and custom game preview plugins by priority and active record state", () => {
    const registry = createGamePreviewPluginRegistry();
    const unityPlugin: GamePreviewPlugin = {
      id: UNITY_GAME_PREVIEW_PLUGIN_ID,
      name: "Unity 游戏预览",
      description: "Unity WebGL",
      engineTypes: ["unity"],
      priority: 200,
      match: (project) => project.engineType === "unity",
      renderStage: () => <div data-testid="mock-unity-stage">Unity</div>,
    };
    registry.register(unityPlugin);

    const records = makeBuiltinRecords();
    const match = resolveActiveGamePreviewPlugin(
      registry,
      makeUnityProject(),
      records,
    );
    expect(match?.plugin.id).toBe(UNITY_GAME_PREVIEW_PLUGIN_ID);

    // Disabled record blocks activation while exposing matching record for disabled prompt
    const disabledRecords = records.map((r) =>
      r.manifest.id === UNITY_GAME_PREVIEW_PLUGIN_ID
        ? { ...r, enabled: false, status: "disabled" as const }
        : r,
    );
    expect(
      resolveActiveGamePreviewPlugin(registry, makeUnityProject(), disabledRecords),
    ).toBeNull();

    // Custom plugin adapter supports Godot dynamically without modifying core registry
    const godotRecord: StudioPluginRecord = {
      manifest: {
        id: "custom.godot-preview",
        name: "Godot HTML5 预览",
        description: "Godot 预览适配器",
        version: "1.0.0",
        author: "Studio",
        icon: "gamepad",
        kind: "game_preview",
        source: "custom",
        engineTypes: ["godot"],
        capabilities: ["html5_sandbox"],
        tags: ["Godot"],
        priority: 150,
        defaultInstalled: true,
        defaultEnabled: true,
        removable: true,
        previewSubdirs: ["export/web"],
        settingsSchema: [],
      },
      installed: true,
      enabled: true,
      status: "active",
      config: {},
      installedAt: 1,
      updatedAt: 1,
    };
    const godotAdapter = createCustomGamePreviewPlugin(godotRecord);
    registry.register(godotAdapter);
    const godotProj = makeUnityProject({
      id: "proj-godot-1",
      slug: "godot-quest",
      name: "GodotQuest",
      engineType: "godot",
    });
    const godotMatch = resolveActiveGamePreviewPlugin(registry, godotProj, [
      ...records,
      godotRecord,
    ]);
    expect(godotMatch?.plugin.id).toBe("custom.godot-preview");
  });

  it("isolates plugin stage rendering crashes via PluginErrorBoundary", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const CrashingStage = () => {
      throw new Error("unity plugin render boom");
    };

    render(
      <PluginErrorBoundary
        pluginId={UNITY_GAME_PREVIEW_PLUGIN_ID}
        pluginName="Unity 游戏预览"
      >
        <CrashingStage />
      </PluginErrorBoundary>,
    );

    const fallback = screen.getByTestId("markdown-plugin-error-fallback");
    expect(fallback).toHaveTextContent("Unity 游戏预览");
    expect(fallback).toHaveTextContent("unity plugin render boom");
    errSpy.mockRestore();
  });
});

describe("2. Settings Plugin Store UI & Management (5-Category Constraint)", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function installSettingsStoreBackend() {
    let plugins = makeBuiltinRecords();
    const patchPluginCalls: Array<{ pluginId: string; body: Record<string, unknown> }> = [];
    const registerCalls: Array<Record<string, unknown>> = [];

    const settings = {
      dispatcherAgent: "opencode2",
      dispatcherModel: "",
      workerAgent: "opencode2",
      workerModel: "",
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
        design: { enabled: true, providerId: "opencode2", modelId: "" },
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
        if (p === "/api/plugins" && method === "GET") {
          return createJsonRes({ plugins: structuredClone(plugins) });
        }
        if (p === "/api/plugins/register" && method === "POST") {
          const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
          registerCalls.push(body);
          const created: StudioPluginRecord = {
            manifest: {
              id: String(body.id),
              name: String(body.name),
              description: String(body.description),
              version: String(body.version ?? "1.0.0"),
              author: String(body.author ?? "Custom"),
              icon: "gamepad",
              kind: "game_preview",
              source: "custom",
              engineTypes: (body.engineTypes as Project["engineType"][]) ?? ["godot"],
              capabilities: ["html5_sandbox"],
              tags: (body.tags as string[]) ?? [],
              priority: 100,
              defaultInstalled: true,
              defaultEnabled: true,
              removable: true,
              previewSubdirs: (body.previewSubdirs as string[]) ?? ["export/web"],
              settingsSchema: [],
            },
            installed: true,
            enabled: true,
            status: "active",
            config: {},
            installedAt: Date.now(),
            updatedAt: Date.now(),
          };
          plugins = [...plugins, created];
          return createJsonRes({ plugin: created }, 201);
        }
        if (p.startsWith("/api/plugins/") && method === "PATCH") {
          const pluginId = decodeURIComponent(p.slice("/api/plugins/".length));
          const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
          patchPluginCalls.push({ pluginId, body });
          plugins = plugins.map((rec) => {
            if (rec.manifest.id !== pluginId) return rec;
            const nextInstalled =
              typeof body.installed === "boolean" ? body.installed : rec.installed;
            const nextEnabled = !nextInstalled
              ? false
              : typeof body.enabled === "boolean"
                ? body.enabled
                : rec.enabled;
            const nextConfig =
              body.config && typeof body.config === "object"
                ? { ...rec.config, ...(body.config as Record<string, unknown>) }
                : rec.config;
            return {
              ...rec,
              installed: nextInstalled,
              enabled: nextEnabled,
              status: !nextInstalled
                ? "not_installed"
                : nextEnabled
                  ? "active"
                  : "disabled",
              config: nextConfig,
              updatedAt: Date.now(),
            };
          });
          const updated = plugins.find((r) => r.manifest.id === pluginId);
          return createJsonRes({ plugin: updated });
        }
        if (p === "/api/studio/settings") return createJsonRes({ settings });
        if (p === "/api/runtime/providers") return createJsonRes({ driverName: "acp", providers: [] });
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
        if (p === "/api/runtime/usage") return createJsonRes({ usage: null });
        if (p === "/api/projects") return createJsonRes({ projects: [] });
        if (p === "/api/dispatch/overview") return createJsonRes({ projects: [], pendingDecisions: [] });
        if (p === "/api/inbox") return createJsonRes({ blockers: [], gates: [] });
        if (p === "/api/chats") return createJsonRes({ chats: [] });
        if (p === "/api/skills") return createJsonRes({ skills: [] });
        if (p === "/api/workflows/templates") return createJsonRes({ templates: [] });
        if (p === "/api/workflows/runs") return createJsonRes({ runs: [] });
        if (p === "/api/client/connect-info") {
          return createJsonRes({ localUrl: "http://127.0.0.1:3900", lanUrls: [], recommendedMobileUrl: null, relay: null });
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

    return { patchPluginCalls, registerCalls };
  }

  it("keeps 3-group 9-category Settings nav, renders Plugin Store with「Unity 游戏预览」under 'plugins', supports install/toggle/config & custom plugin registration", async () => {
    const { patchPluginCalls, registerCalls } = installSettingsStoreBackend();
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByTestId("account-menu-trigger"));
    const menu = await screen.findByTestId("account-menu-popover");
    await user.click(within(menu).getByTestId("nav-settings"));

    const settingsView = await screen.findByTestId("studio-settings-view");
    const navButtons = screen.getAllByTestId(/^settings-nav-(?!group-)/);
    expect(navButtons.map((el) => el.getAttribute("data-testid"))).toEqual([
      "settings-nav-general",
      "settings-nav-appearance",
      "settings-nav-account",
      "settings-nav-models",
      "settings-nav-dispatch",
      "settings-nav-quotas",
      "settings-nav-templates",
      "settings-nav-studio_members",
      "settings-nav-plugins",
      "settings-nav-channels",
      "settings-nav-network",
      "settings-nav-updates",
    ]);
    expect(settingsView.querySelectorAll("select")).toHaveLength(0);

    // General no longer mixes Plugin Store; navigate to plugins
    expect(
      within(settingsView).queryByTestId("settings-plugin-store-card"),
    ).toBeNull();
    await user.click(screen.getByTestId("settings-nav-plugins"));

    // Unified Plugin Store card hosts all 9 plugins; legacy separate markdown card is removed
    const storeCard = await within(settingsView).findByTestId(
      "settings-plugin-store-card",
    );
    expect(
      within(settingsView).queryByTestId("settings-markdown-plugins-card"),
    ).toBeNull();
    expect(storeCard).toHaveTextContent("Unity 游戏预览");
    expect(storeCard).toHaveTextContent("Web 游戏预览");
    expect(storeCard).toHaveTextContent("架构图与流程图");
    expect(storeCard).toHaveTextContent("音视频与图片预览");
    expect(storeCard).toHaveTextContent("提示与折叠块");
    expect(storeCard).toHaveTextContent("数学公式渲染");
    expect(storeCard).toHaveTextContent("文档内链与附件");
    expect(storeCard).toHaveTextContent("代码高亮与脚本");

    // Toggle enable/disable Unity plugin
    const unityToggle = within(storeCard).getByTestId(
      `plugin-store-toggle-${UNITY_GAME_PREVIEW_PLUGIN_ID}`,
    );
    expect(unityToggle).toBeChecked();
    await user.click(unityToggle);
    await waitFor(() =>
      expect(patchPluginCalls).toContainEqual({
        pluginId: UNITY_GAME_PREVIEW_PLUGIN_ID,
        body: { enabled: false },
      }),
    );

    // Uninstall via row ⋯ menu & reinstall directly in unified list
    expect(
      within(storeCard).queryByTestId("plugin-store-tab-installed"),
    ).toBeNull();
    expect(
      within(storeCard).queryByTestId(
        `plugin-store-uninstall-${UNITY_GAME_PREVIEW_PLUGIN_ID}`,
      ),
    ).toBeNull();
    await user.click(
      within(storeCard).getByTestId(
        `plugin-store-more-${UNITY_GAME_PREVIEW_PLUGIN_ID}`,
      ),
    );
    await user.click(
      await screen.findByTestId(
        `plugin-store-uninstall-${UNITY_GAME_PREVIEW_PLUGIN_ID}`,
      ),
    );
    await waitFor(() =>
      expect(patchPluginCalls).toContainEqual({
        pluginId: UNITY_GAME_PREVIEW_PLUGIN_ID,
        body: { installed: false },
      }),
    );

    // Install button restores installed+enabled directly in unified list
    await user.click(
      within(storeCard).getByTestId(
        `plugin-store-install-${UNITY_GAME_PREVIEW_PLUGIN_ID}`,
      ),
    );
    await waitFor(() =>
      expect(patchPluginCalls).toContainEqual({
        pluginId: UNITY_GAME_PREVIEW_PLUGIN_ID,
        body: { installed: true, enabled: true },
      }),
    );

    // Configure Unity plugin field
    await user.click(
      within(storeCard).getByTestId(
        `plugin-store-config-toggle-${UNITY_GAME_PREVIEW_PLUGIN_ID}`,
      ),
    );
    const subdirInput = within(storeCard).getByTestId(
      `plugin-store-config-field-${UNITY_GAME_PREVIEW_PLUGIN_ID}-defaultBuildSubdir`,
    );
    await user.clear(subdirInput);
    await user.type(subdirInput, "Build/WebGL");
    subdirInput.blur();
    await waitFor(() =>
      expect(
        patchPluginCalls.some(
          (c) =>
            c.pluginId === UNITY_GAME_PREVIEW_PLUGIN_ID &&
            (c.body.config as Record<string, unknown> | undefined)
              ?.defaultBuildSubdir === "Build/WebGL",
        ),
      ).toBe(true),
    );

    // Register a new custom game preview plugin for Godot via modal CTA
    await user.click(within(storeCard).getByTestId("plugin-store-open-register-btn"));
    const regDialog = await screen.findByTestId("plugin-register-dialog");
    await user.type(
      within(regDialog).getByTestId("plugin-register-id"),
      "custom.godot-preview",
    );
    await user.type(
      within(regDialog).getByTestId("plugin-register-name"),
      "Godot HTML5 预览",
    );
    await user.type(
      within(regDialog).getByTestId("plugin-register-description"),
      "预览 Godot 4 WebAssembly 导出产物",
    );
    await selectStudioOption(
      user,
      within(regDialog).getByTestId("plugin-register-engine"),
      "godot",
    );
    await user.clear(within(regDialog).getByTestId("plugin-register-subdirs"));
    await user.type(
      within(regDialog).getByTestId("plugin-register-subdirs"),
      "export/web",
    );
    await user.click(within(regDialog).getByTestId("plugin-register-submit"));

    await waitFor(() => expect(registerCalls).toHaveLength(1));
    expect(registerCalls[0]).toMatchObject({
      id: "custom.godot-preview",
      name: "Godot HTML5 预览",
      engineTypes: ["godot"],
      previewSubdirs: ["export/web"],
    });
    expect(storeCard).toHaveTextContent("Godot HTML5 预览");
  });
});

describe("3. ProjectPreviewView Unity & Custom Plugin Integration", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders Unity setup card, generates interactive WASM sample preview iframe, receives telemetry, and gates cleanly when plugin disabled", async () => {
    const project = makeUnityProject();
    let statusPayload: UnityPreviewStatusResponse = {
      projectId: project.id,
      pluginId: UNITY_GAME_PREVIEW_PLUGIN_ID,
      pluginInstalled: true,
      pluginEnabled: true,
      inspection: {
        isUnityProject: true,
        workspacePath: "/repo/unity-knight",
        unityVersion: "6000.3.22f1",
        scenes: ["Assets/Scenes/Main.unity"],
        configuredBuildPath: null,
        discoveredEditors: [
          {
            version: "6000.3.22f1",
            editorPath: "/Applications/Unity/Hub/Editor/6000.3.22f1/Unity.app/Contents/MacOS/Unity",
            hasWebGLSupport: false,
          },
        ],
        webglBuildReady: false,
        buildSupportNote: "未安装 WebGL 模块，可使用样本或绑定目录",
      },
      build: {
        available: false,
        source: null,
        buildDir: null,
        entryFile: null,
        loaderFile: null,
        frameworkFile: null,
        wasmFile: null,
        dataFile: null,
        compression: "none",
        fileCount: 0,
        totalSizeBytes: 0,
        builtAt: null,
        previewUrl: null,
      },
      buildJob: {
        status: "idle",
        startedAt: null,
        finishedAt: null,
        exitCode: null,
        error: null,
        logTail: [],
        editorVersion: null,
        outputDir: null,
      },
    };

    const sampleCalls: number[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.includes("/plugins/unity-preview/status") && method === "GET") {
        return createJsonRes(statusPayload);
      }
      if (url.includes("/plugins/unity-preview/sample") && method === "POST") {
        sampleCalls.push(Date.now());
        statusPayload = {
          ...statusPayload,
          build: {
            available: true,
            source: "sample_build",
            buildDir: "/data/unity-previews/proj-unity-1/sample-webgl",
            entryFile: "index.html",
            loaderFile: "Build/GameStudioSample.loader.js",
            frameworkFile: "Build/GameStudioSample.framework.js",
            wasmFile: "Build/GameStudioSample.wasm",
            dataFile: "Build/GameStudioSample.data",
            compression: "none",
            fileCount: 6,
            totalSizeBytes: 8192,
            builtAt: 1_765_000_000_000,
            previewUrl: `/sandbox/projects/${project.id}/plugins/unity-preview/`,
          },
        };
        return createJsonRes(statusPayload, 201);
      }
      return createJsonRes({});
    });

    const user = userEvent.setup();
    const onOpenPluginStore = vi.fn();
    const webglRecords = makeBuiltinRecords().map((r) =>
      r.manifest.id === UNITY_GAME_PREVIEW_PLUGIN_ID
        ? { ...r, config: { ...r.config, defaultPreviewMode: "webgl" } }
        : r,
    );
    const { rerender } = render(
      <ProjectPreviewView
        project={project}
        dispatchState={null}
        loading={false}
        onRefresh={vi.fn()}
        onOpenReport={vi.fn()}
        onBackToChat={vi.fn()}
        studioPlugins={webglRecords}
        onOpenPluginStore={onOpenPluginStore}
      />,
    );

    const setupCard = await screen.findByTestId("unity-preview-setup-card");
    expect(setupCard).toHaveTextContent("6000.3.22f1");
    expect(setupCard).toHaveTextContent("Assets/Scenes/Main.unity");

    // Generate interactive Unity WebGL WASM sample
    await user.click(screen.getByTestId("unity-preview-generate-sample-btn"));
    await waitFor(() => expect(sampleCalls).toHaveLength(1));

    const iframe = await screen.findByTestId("unity-preview-iframe");
    expect(iframe).toHaveAttribute("sandbox", "allow-scripts allow-pointer-lock");
    expect(iframe.getAttribute("src")).toContain(
      `/sandbox/projects/${project.id}/plugins/unity-preview/`,
    );
    expect(screen.getByTestId("preview-device-dropdown-trigger")).toBeInTheDocument();

    // Verify postMessage telemetry from Unity WebGL iframe updates HUD badge
    window.dispatchEvent(
      new MessageEvent("message", {
        data: {
          type: "gs-unity-preview:telemetry",
          projectId: project.id,
          wasmVersion: 6000,
          fps: 60,
          score: 50,
          ticks: 120,
        },
      }),
    );
    const telemetryBadge = await screen.findByTestId(
      "unity-preview-telemetry-badge",
    );
    expect(telemetryBadge).toHaveTextContent("WASM v6000");
    expect(telemetryBadge).toHaveTextContent("50");

    // When Unity plugin is disabled -> displays disabled card with Plugin Store CTA
    const disabledRecords = makeBuiltinRecords().map((r) =>
      r.manifest.id === UNITY_GAME_PREVIEW_PLUGIN_ID
        ? { ...r, enabled: false, status: "disabled" as const }
        : r,
    );
    rerender(
      <ProjectPreviewView
        project={project}
        dispatchState={null}
        loading={false}
        onRefresh={vi.fn()}
        onOpenReport={vi.fn()}
        onBackToChat={vi.fn()}
        studioPlugins={disabledRecords}
        onOpenPluginStore={onOpenPluginStore}
      />,
    );

    const disabledCard = await screen.findByTestId("preview-plugin-disabled-card");
    expect(disabledCard).toHaveTextContent("Unity 游戏预览");
    await user.click(screen.getByTestId("preview-open-plugin-store"));
    expect(onOpenPluginStore).toHaveBeenCalledTimes(1);
  });
});
