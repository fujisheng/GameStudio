import { useState } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BUILTIN_BROWSER_API_PREFIX,
  BUILTIN_BROWSER_PLUGIN_ID,
  BUILTIN_MARKDOWN_RENDERER_PLUGIN_IDS,
  BUILTIN_STUDIO_PLUGIN_MANIFESTS,
  MARKDOWN_ATTACHMENT_LINKS_PLUGIN_ID,
  MARKDOWN_CALLOUT_PLUGIN_ID,
  MARKDOWN_CODE_SCRIPT_PLUGIN_ID,
  MARKDOWN_DIAGRAM_PLUGIN_ID,
  MARKDOWN_MATH_PLUGIN_ID,
  MARKDOWN_MEDIA_PLAYER_PLUGIN_ID,
  StudioPluginManifestSchema,
  UNITY_GAME_PREVIEW_PLUGIN_ID,
  WEB_GAME_PREVIEW_PLUGIN_ID,
  type Project,
  type StudioPluginRecord,
  type User,
} from "@gamestudio/protocol";
import { PluginStoreSection } from "../src/components/PluginStoreSection";
import { ConnectorsRightDockPane } from "../src/components/right-dock/ConnectorsRightDockPane";
import { ToastProvider } from "../src/components/ui/Toast";
import {
  MARKDOWN_PLUGINS_STORAGE_KEY,
  clearLegacyMarkdownPluginOverrides,
  collectPendingLegacyMarkdownPluginMigrations,
  computeLegacyMarkdownPluginMigrations,
  createMarkdownPluginRegistry,
  extractMarkdownPluginEnabledStates,
  readLegacyMarkdownPluginOverrides,
} from "../src/lib/markdown-plugins/registry";
import type { MarkdownRendererPlugin } from "../src/lib/markdown-plugins/types";
import "../src/lib/plugins";
import { BrowserSettingsPanel } from "../src/lib/plugins/browser/BrowserSettingsPanel";
import { StudioProvider } from "../src/lib/store";
import { selectStudioOption } from "./helpers/select-helper";

const NOW = 1_767_000_000_000;

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeBrowserManifest() {
  return StudioPluginManifestSchema.parse({
    id: BUILTIN_BROWSER_PLUGIN_ID,
    name: "内置浏览器",
    description: "插件自带独立隔离 Chromium 内核，支持登录窗口与 AI 后台空间协同。",
    version: "3.0.0",
    author: "GameStudio",
    icon: "globe",
    kind: "tool",
    source: "local",
    engineTypes: [],
    capabilities: ["embedded_browser", "cdp_screencast"],
    tags: ["内置浏览器", "独立内核", "CDP", "AI 空间"],
    priority: 220,
    defaultInstalled: true,
    defaultEnabled: true,
    removable: true,
    previewSubdirs: [],
    contributes: {
      rightDockPanel: true,
      rightDockUtility: {
        id: "browser",
        label: "内置浏览器",
        icon: "globe",
        priority: 220,
        paneKind: "browser",
        keepAlive: true,
      },
    },
    settingsSchema: [
      {
        key: "shareUserSessionByDefault",
        label: "AI 空间默认共享用户登录态",
        type: "boolean",
        description: "开启后，AI 后台空间默认复用插件独立 Profile 登录态。",
        defaultValue: true,
      },
      {
        key: "defaultUrl",
        label: "默认起始页 URL",
        type: "string",
        defaultValue: "about:blank",
      },
    ],
  });
}

function makeAllNinePluginRecords(): StudioPluginRecord[] {
  const manifests = [makeBrowserManifest(), ...BUILTIN_STUDIO_PLUGIN_MANIFESTS];
  return manifests.map((manifest) => {
    const config: Record<string, unknown> = {};
    for (const field of manifest.settingsSchema) {
      if (field.defaultValue !== undefined) {
        config[field.key] = field.defaultValue;
      }
    }
    return {
      manifest,
      installed: true,
      enabled: true,
      status: "active",
      config,
      installedAt: NOW,
      updatedAt: NOW,
    };
  });
}

function makeTestRenderer(id: string, defaultEnabled = true): MarkdownRendererPlugin {
  return {
    id,
    name: `Plugin ${id}`,
    description: `Renderer ${id}`,
    category: "diagram",
    priority: 100,
    defaultEnabled,
    builtin: true,
  };
}

class QuietWebSocket {
  readyState = 1;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  constructor() {
    queueMicrotask(() => this.onopen?.(new Event("open")));
  }
  send() {}
  close() {
    this.readyState = 3;
  }
}

const TEST_USER: User = {
  id: "u-r7-t1",
  username: "admin",
  displayName: "制作人",
  role: "admin",
  permissions: ["view", "discuss", "task_manage", "project_manage", "governance_manage", "user_manage"],
  allProjects: true,
  projectAccess: [],
  isActive: true,
  mustChangePassword: false,
  createdAt: NOW,
  updatedAt: NOW,
};

const TEST_PROJECT: Project = {
  id: "p-r7-1",
  name: "星际幸存者",
  slug: "star-survivor",
  description: "Unity 动作游戏",
  engineType: "unity",
  priority: 90,
  status: "active",
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: NOW,
  updatedAt: NOW,
};

describe("R7 Track 1: 6 markdown_renderer manifests, registry bridge, PluginStoreSection, Browser dedupe & Connectors guard", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  it("1) exports all 6 MARKDOWN_*_PLUGIN_ID constants and registers them in BUILTIN_STUDIO_PLUGIN_MANIFESTS", () => {
    expect(MARKDOWN_DIAGRAM_PLUGIN_ID).toBe("gs.diagram");
    expect(MARKDOWN_MEDIA_PLAYER_PLUGIN_ID).toBe("gs.media-player");
    expect(MARKDOWN_CALLOUT_PLUGIN_ID).toBe("gs.callout");
    expect(MARKDOWN_MATH_PLUGIN_ID).toBe("gs.math");
    expect(MARKDOWN_ATTACHMENT_LINKS_PLUGIN_ID).toBe("gs.attachment-links");
    expect(MARKDOWN_CODE_SCRIPT_PLUGIN_ID).toBe("gs.code-script");
    expect(BUILTIN_MARKDOWN_RENDERER_PLUGIN_IDS).toHaveLength(6);

    const renderers = BUILTIN_STUDIO_PLUGIN_MANIFESTS.filter(
      (m) => m.kind === "markdown_renderer",
    );
    expect(renderers.map((m) => [m.id, m.priority])).toEqual([
      ["gs.diagram", 180],
      ["gs.media-player", 170],
      ["gs.callout", 160],
      ["gs.math", 150],
      ["gs.attachment-links", 140],
      ["gs.code-script", 100],
    ]);
    for (const m of renderers) {
      expect(m.source).toBe("builtin");
      expect(m.removable).toBe(false);
      expect(m.defaultInstalled).toBe(true);
      expect(m.defaultEnabled).toBe(true);
      expect(m.priority).toBeLessThan(200);
    }
  });

  it("2) syncExternalEnabledStates updates registry without touching localStorage, deduplicates notifications, and supports out-of-order registration", () => {
    window.localStorage.setItem(
      MARKDOWN_PLUGINS_STORAGE_KEY,
      JSON.stringify({ "gs.diagram": false }),
    );
    const registry = createMarkdownPluginRegistry({
      persistStorageKey: MARKDOWN_PLUGINS_STORAGE_KEY,
      plugins: [
        makeTestRenderer("gs.diagram", true),
        makeTestRenderer("gs.math", true),
      ],
    });
    const listener = vi.fn();
    registry.subscribe(listener);

    // Offline / null / empty calls are safe no-ops
    expect(registry.syncExternalEnabledStates(null)).toBe(false);
    expect(registry.syncExternalEnabledStates(undefined)).toBe(false);
    expect(registry.syncExternalEnabledStates({})).toBe(false);
    expect(listener).not.toHaveBeenCalled();

    // Syncing server states: gs.diagram true (changes false -> true), gs.math true (already true), gs.callout false (registered later)
    expect(
      registry.syncExternalEnabledStates({
        "gs.diagram": true,
        "gs.math": true,
        "gs.callout": false,
      }),
    ).toBe(true);
    expect(registry.isEnabled("gs.diagram")).toBe(true);
    expect(registry.getSnapshot().find((s) => s.plugin.id === "gs.diagram")?.enabled).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    // localStorage MUST remain intact for Track 2 one-time migration
    expect(window.localStorage.getItem(MARKDOWN_PLUGINS_STORAGE_KEY)).toBe(
      JSON.stringify({ "gs.diagram": false }),
    );

    // Re-syncing identical states does not notify again
    expect(
      registry.syncExternalEnabledStates({
        "gs.diagram": true,
        "gs.math": true,
        "gs.callout": false,
      }),
    ).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);

    // Transition true -> false notifies
    expect(registry.syncExternalEnabledStates({ "gs.diagram": false })).toBe(true);
    expect(registry.isEnabled("gs.diagram")).toBe(false);
    expect(listener).toHaveBeenCalledTimes(2);

    // Out-of-order plugin registered later inherits synced state
    registry.register(makeTestRenderer("gs.callout", true));
    expect(registry.isEnabled("gs.callout")).toBe(false);
  });

  it("3) provides pure and storage-safe migration helpers for Track 2 one-time cloud sync", () => {
    const records = makeAllNinePluginRecords().map((rec) =>
      rec.manifest.id === MARKDOWN_MATH_PLUGIN_ID
        ? { ...rec, enabled: false, status: "disabled" as const }
        : rec,
    );

    const extracted = extractMarkdownPluginEnabledStates(records);
    expect(Object.keys(extracted)).toHaveLength(6);
    expect(extracted[BUILTIN_BROWSER_PLUGIN_ID]).toBeUndefined();
    expect(extracted[UNITY_GAME_PREVIEW_PLUGIN_ID]).toBeUndefined();
    expect(extracted[MARKDOWN_DIAGRAM_PLUGIN_ID]).toBe(true);
    expect(extracted[MARKDOWN_MATH_PLUGIN_ID]).toBe(false);
    expect(extractMarkdownPluginEnabledStates(null)).toEqual({});

    const patches = computeLegacyMarkdownPluginMigrations(
      {
        [MARKDOWN_DIAGRAM_PLUGIN_ID]: false, // differs from default (true) and server (true) -> migrate
        [MARKDOWN_MATH_PLUGIN_ID]: false, // already false on server -> skip
        [MARKDOWN_CALLOUT_PLUGIN_ID]: true, // equals default -> skip
        [UNITY_GAME_PREVIEW_PLUGIN_ID]: false, // not markdown_renderer -> skip
        "unknown.plugin": false, // unknown -> skip
      },
      records,
    );
    expect(patches).toEqual([
      { pluginId: MARKDOWN_DIAGRAM_PLUGIN_ID, enabled: false },
    ]);
    expect(computeLegacyMarkdownPluginMigrations(null, records)).toEqual([]);
    expect(computeLegacyMarkdownPluginMigrations({ "gs.diagram": false }, [])).toEqual([]);

    // Corrupt JSON and throwing storage must not throw
    window.localStorage.setItem(MARKDOWN_PLUGINS_STORAGE_KEY, "{broken-json");
    expect(readLegacyMarkdownPluginOverrides()).toEqual({});

    const brokenStorage = {
      getItem: () => {
        throw new Error("storage denied");
      },
      removeItem: () => {
        throw new Error("storage denied");
      },
    };
    expect(readLegacyMarkdownPluginOverrides(MARKDOWN_PLUGINS_STORAGE_KEY, brokenStorage)).toEqual({});
    expect(() => clearLegacyMarkdownPluginOverrides(MARKDOWN_PLUGINS_STORAGE_KEY, brokenStorage)).not.toThrow();

    window.localStorage.setItem(
      MARKDOWN_PLUGINS_STORAGE_KEY,
      JSON.stringify({
        [MARKDOWN_DIAGRAM_PLUGIN_ID]: false,
        [MARKDOWN_CODE_SCRIPT_PLUGIN_ID]: "invalid",
      }),
    );
    expect(collectPendingLegacyMarkdownPluginMigrations(records)).toEqual([
      { pluginId: MARKDOWN_DIAGRAM_PLUGIN_ID, enabled: false },
    ]);
    clearLegacyMarkdownPluginOverrides();
    expect(window.localStorage.getItem(MARKDOWN_PLUGINS_STORAGE_KEY)).toBeNull();
  });

  it("4) renders unified single-list PluginStoreSection with 9 plugins, exact 6 markdown_renderer filter hits, compact meta, and register modal", async () => {
    const user = userEvent.setup();
    const initialPlugins = makeAllNinePluginRecords();
    const patchCalls: Array<{ id: string; body: Record<string, unknown> }> = [];
    const registerCalls: Array<Record<string, unknown>> = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.includes("/api/plugins/register") && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        registerCalls.push(body);
        const manifest = StudioPluginManifestSchema.parse({
          id: body.id,
          name: body.name,
          description: body.description,
          kind: body.kind ?? "game_preview",
          source: "custom",
          engineTypes: body.engineTypes ?? ["godot"],
          tags: body.tags ?? [],
          previewSubdirs: body.previewSubdirs ?? ["dist"],
          priority: 100,
          defaultInstalled: true,
          defaultEnabled: true,
          removable: true,
          settingsSchema: [],
        });
        return jsonRes(
          {
            plugin: {
              manifest,
              installed: true,
              enabled: true,
              status: "active",
              config: {},
              installedAt: NOW,
              updatedAt: NOW,
            } satisfies StudioPluginRecord,
          },
          201,
        );
      }
      if (url.includes("/api/plugins/") && method === "PATCH") {
        const id = decodeURIComponent(new URL(url, "http://127.0.0.1:3991").pathname.split("/").pop() ?? "");
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        patchCalls.push({ id, body });
        const existing = initialPlugins.find((p) => p.manifest.id === id)!;
        const nextEnabled = typeof body.enabled === "boolean" ? body.enabled : existing.enabled;
        return jsonRes({
          plugin: {
            ...existing,
            enabled: nextEnabled,
            status: nextEnabled ? "active" : "disabled",
            updatedAt: NOW,
          },
        });
      }
      return jsonRes({});
    });

    function Harness() {
      const [plugins, setPlugins] = useState(initialPlugins);
      return (
        <PluginStoreSection
          plugins={plugins}
          canManage={true}
          onPluginsChange={setPlugins}
          onRefreshPlugins={async () => {}}
        />
      );
    }
    render(<Harness />);

    // No redundant Store/Installed/Register tabs
    expect(screen.queryByTestId("plugin-store-tab-browse")).toBeNull();
    expect(screen.queryByTestId("plugin-store-tab-installed")).toBeNull();
    expect(screen.queryByTestId("plugin-store-tab-register")).toBeNull();

    // All 9 items rendered in priority order
    const items = screen.getAllByTestId(/^plugin-store-item-/);
    expect(items.map((el) => el.getAttribute("data-testid"))).toEqual([
      `plugin-store-item-${BUILTIN_BROWSER_PLUGIN_ID}`,
      `plugin-store-item-${UNITY_GAME_PREVIEW_PLUGIN_ID}`,
      `plugin-store-item-${WEB_GAME_PREVIEW_PLUGIN_ID}`,
      `plugin-store-item-${MARKDOWN_DIAGRAM_PLUGIN_ID}`,
      `plugin-store-item-${MARKDOWN_MEDIA_PLAYER_PLUGIN_ID}`,
      `plugin-store-item-${MARKDOWN_CALLOUT_PLUGIN_ID}`,
      `plugin-store-item-${MARKDOWN_MATH_PLUGIN_ID}`,
      `plugin-store-item-${MARKDOWN_ATTACHMENT_LINKS_PLUGIN_ID}`,
      `plugin-store-item-${MARKDOWN_CODE_SCRIPT_PLUGIN_ID}`,
    ]);

    // Compact meta row: source · kind · <= 3 tags (total <= 5 dot-separated items)
    for (const plugin of initialPlugins) {
      const metaEl = screen.getByTestId(`plugin-store-meta-${plugin.manifest.id}`);
      const segments = (metaEl.textContent ?? "")
        .split("·")
        .map((s) => s.trim())
        .filter(Boolean);
      expect(segments.length).toBeGreaterThanOrEqual(2);
      expect(segments.length).toBeLessThanOrEqual(5);
      expect(metaEl.textContent ?? "").not.toContain(plugin.manifest.id);
    }

    // Unity has 5 tags in manifest; row meta caps displayed tags at 3
    const unityMetaSegments = (
      screen.getByTestId(`plugin-store-meta-${UNITY_GAME_PREVIEW_PLUGIN_ID}`).textContent ?? ""
    )
      .split("·")
      .map((s) => s.trim())
      .filter(Boolean);
    expect(unityMetaSegments.length).toBeLessThanOrEqual(5);
    expect(unityMetaSegments[0]).toBe("内置");
    expect(unityMetaSegments[1]).toBe("游戏预览");

    // Non-removable markdown renderer hides uninstall overflow menu
    expect(screen.queryByTestId(`plugin-store-more-${MARKDOWN_DIAGRAM_PLUGIN_ID}`)).toBeNull();

    // Filter: 内容渲染 -> exact 6 items
    await selectStudioOption(user, screen.getByTestId("plugin-store-kind-filter"), "markdown_renderer");
    const rendererItems = screen.getAllByTestId(/^plugin-store-item-/);
    expect(rendererItems).toHaveLength(6);
    expect(rendererItems.map((el) => el.getAttribute("data-testid"))).toEqual([
      `plugin-store-item-${MARKDOWN_DIAGRAM_PLUGIN_ID}`,
      `plugin-store-item-${MARKDOWN_MEDIA_PLAYER_PLUGIN_ID}`,
      `plugin-store-item-${MARKDOWN_CALLOUT_PLUGIN_ID}`,
      `plugin-store-item-${MARKDOWN_MATH_PLUGIN_ID}`,
      `plugin-store-item-${MARKDOWN_ATTACHMENT_LINKS_PLUGIN_ID}`,
      `plugin-store-item-${MARKDOWN_CODE_SCRIPT_PLUGIN_ID}`,
    ]);

    // Toggle gs.diagram switch sends PATCH
    await user.click(screen.getByTestId(`plugin-store-toggle-${MARKDOWN_DIAGRAM_PLUGIN_ID}`));
    await waitFor(() => {
      expect(patchCalls).toContainEqual({
        id: MARKDOWN_DIAGRAM_PLUGIN_ID,
        body: { enabled: false },
      });
    });

    // Filter: 工具 -> exact 1; 游戏预览 -> exact 2; 全部 -> exact 9
    await selectStudioOption(user, screen.getByTestId("plugin-store-kind-filter"), "tool");
    expect(screen.getAllByTestId(/^plugin-store-item-/)).toHaveLength(1);
    await selectStudioOption(user, screen.getByTestId("plugin-store-kind-filter"), "game_preview");
    expect(screen.getAllByTestId(/^plugin-store-item-/)).toHaveLength(2);
    await selectStudioOption(user, screen.getByTestId("plugin-store-kind-filter"), "all");
    expect(screen.getAllByTestId(/^plugin-store-item-/)).toHaveLength(9);

    // Top-right CTA opens registration modal & submits custom plugin
    await user.click(screen.getByTestId("plugin-store-open-register-btn"));
    const dialog = await screen.findByTestId("plugin-register-dialog");
    await user.type(within(dialog).getByTestId("plugin-register-id"), "custom.godot-preview");
    await user.type(within(dialog).getByTestId("plugin-register-name"), "Godot HTML5 预览");
    await user.type(within(dialog).getByTestId("plugin-register-description"), "预览 Godot 导出产物");
    await user.click(within(dialog).getByTestId("plugin-register-submit"));

    await waitFor(() => {
      expect(registerCalls).toHaveLength(1);
    });
    await waitFor(() => {
      expect(screen.queryByTestId("plugin-register-dialog")).toBeNull();
    });
    expect(screen.getByTestId("plugin-store-item-custom.godot-preview")).toBeInTheDocument();
  });

  it("5) removes duplicate shareUserSessionByDefault switch from BrowserSettingsPanel while preserving schema switch", async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes(`${BUILTIN_BROWSER_API_PREFIX}/status`)) {
        return jsonRes({
          running: false,
          status: "stopped",
          mode: "headless",
          engineMode: "managed-chromium",
          renderMode: "screencast",
          bridgeConnected: false,
          profileDir: "/tmp/gs-browser-profile",
          profileSizeBytes: 1024,
          runtime: {
            status: "ready",
            ready: true,
            engine: "chrome",
            version: "159.0.8154.112",
            progressPercent: 100,
          },
          tabs: [],
          activeTabId: null,
        });
      }
      return jsonRes({});
    });

    const browserRecord = makeAllNinePluginRecords()[0]!;
    const { unmount } = render(
      <BrowserSettingsPanel record={browserRecord} canManage={true} />,
    );
    expect(await screen.findByTestId("browser-settings-runtime-status")).toBeInTheDocument();
    expect(screen.queryByTestId("browser-settings-share-session-toggle")).toBeNull();
    expect(screen.queryByTestId("browser-settings-ai-session-section")).toBeNull();
    unmount();

    render(
      <PluginStoreSection
        plugins={[browserRecord]}
        canManage={true}
        onPluginsChange={() => {}}
      />,
    );
    await user.click(screen.getByTestId(`plugin-store-config-toggle-${BUILTIN_BROWSER_PLUGIN_ID}`));
    expect(await screen.findByTestId("browser-settings-panel")).toBeInTheDocument();
    expect(
      screen.getByTestId(`plugin-store-config-field-${BUILTIN_BROWSER_PLUGIN_ID}-shareUserSessionByDefault`),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("browser-settings-share-session-toggle")).toBeNull();
    expect(screen.queryByTestId("browser-settings-ai-session-section")).toBeNull();
  });

  it("6) filters markdown_renderer plugins out of ConnectorsRightDockPane including during search", async () => {
    vi.stubGlobal("WebSocket", QuietWebSocket as unknown as typeof WebSocket);
    const allNine = makeAllNinePluginRecords();

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const pathname = new URL(rawUrl, "http://127.0.0.1:3991").pathname;
      if (pathname === "/api/auth/me") return jsonRes({ user: TEST_USER, producerMemberId: "m-1" });
      if (pathname === "/healthz") return jsonRes({ status: "ok", serverVersion: "0.8.1" });
      if (pathname === "/api/projects") return jsonRes({ projects: [TEST_PROJECT] });
      if (pathname === "/api/plugins") return jsonRes({ plugins: allNine });
      if (pathname === "/api/runtime/status") return jsonRes({ providers: [], agents: [] });
      if (pathname === "/api/relay/config") {
        return jsonRes({ config: { enabled: false, status: { state: "disconnected" } } });
      }
      if (pathname === "/api/lan-discovery/status") {
        return jsonRes({ udpPort: 3901, mdnsActive: false });
      }
      if (pathname === "/api/studio/overview") {
        return jsonRes({
          generatedAt: NOW,
          totals: { projects: 1, running: 0, needsYou: 0, waiting: 0, completedToday: 0 },
          projects: [],
          needsYouWorkItems: [],
        });
      }
      if (pathname === "/api/dispatch/overview") {
        return jsonRes({ projects: [], pendingDecisions: [], pendingEvolutions: [], pendingEvolutionCount: 0 });
      }
      if (pathname === "/api/inbox") return jsonRes({ blockers: [], gates: [] });
      if (pathname === "/api/org/inbox") return jsonRes({ items: [], unreadCount: 0 });
      return jsonRes({});
    });

    render(
      <ToastProvider>
        <StudioProvider>
          <ConnectorsRightDockPane />
        </StudioProvider>
      </ToastProvider>,
    );

    const section = await screen.findByTestId("connectors-section-plugins");
    await waitFor(() => {
      expect(within(section).getByText("内置浏览器")).toBeInTheDocument();
    });
    expect(within(section).getByText("Unity 游戏预览")).toBeInTheDocument();
    expect(within(section).getByText("Web 游戏预览")).toBeInTheDocument();

    for (const excludedName of [
      "架构图与流程图",
      "音视频与图片预览",
      "提示与折叠块",
      "数学公式渲染",
      "文档内链与附件",
      "代码高亮与脚本",
    ]) {
      expect(within(section).queryByText(excludedName)).toBeNull();
    }

    const searchInput = screen.getByTestId("connectors-search-input");
    fireEvent.change(searchInput, { target: { value: "gs.diagram" } });
    expect(await within(section).findByTestId("connectors-empty-plugins")).toBeInTheDocument();
    fireEvent.change(searchInput, { target: { value: "架构图" } });
    expect(await within(section).findByTestId("connectors-empty-plugins")).toBeInTheDocument();
  });
});
