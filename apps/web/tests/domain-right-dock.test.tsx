import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setupMatchMediaMock } from "./helpers/studio-fixtures";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { BUILTIN_BROWSER_PLUGIN_ID, BUILTIN_STUDIO_PLUGIN_MANIFESTS, type ExplorePlan, type Project, StudioPluginManifestSchema, type StudioPluginRecord, type User, type WorkItem } from "@gamestudio/protocol";
import { App } from "../src/App";
import { ConnectorsRightDockPane } from "../src/components/right-dock/ConnectorsRightDockPane";
import { ImageViewerPane } from "../src/components/right-dock/ImageViewerPane";
import { BotTurnReplayRightDockPane } from "../src/components/right-dock/BotTurnReplayRightDockPane";
import { PreviewDeviceOverlay } from "../src/components/PreviewDeviceOverlay";
import { ToastProvider } from "../src/components/ui/Toast";
import { type PendingWorkRouteTarget, type ProjectViewMode, StudioContext, type StudioContextValue, StudioProvider, type StudioTab, useStudio } from "../src/lib/store";
import { useWorkspaceV3, type WorkspaceV3ContextValue, WorkspaceV3Provider } from "../src/lib/v3/workspace-context";
import { ensureBuiltinRightDockPanesRegistered, HeaderUtilityClusterProvider, RightDockHost, RightDockUtilityCluster } from "../src/components/right-dock";
import { api } from "../src/lib/api";
import userEvent from "@testing-library/user-event";
import { MobileAppHeader } from "../src/components/MobileAppHeader";
import { resolveActiveScopeProject } from "../src/components/right-dock/GamePreviewRightDockPane";
import { type ReactNode, useEffect, useState } from "react";
import { clearProjectOverviewCache } from "../src/lib/v3/use-project-overview-data";
import { resetWorkCol2Store } from "../src/lib/v3/work-col2-store";
import { WorkCol2Panel } from "../src/components/v3/shell/col2/WorkCol2Panel";
import { WorkStandaloneReportView } from "../src/components/v3/board/WorkStandaloneReportView";
import { RightDockEmptyState } from "../src/components/v3/dock/RightDockEmptyState";
import { registerRightDockPane, type RightDockTab } from "../src/lib/right-dock";

describe("[ui-v3-dock-panes]", () => {
  const REPO_ROOT = path.resolve(__dirname, "../../..");

  const NOW = 1_766_500_000_000;

  const TEST_USER: User = {
    id: "u-p6a",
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
    id: "p-star",
    name: "星际幸存者",
    slug: "star-survivor",
    description: "肉鸽动作",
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

  function jsonResponse(data: unknown, status = 200): Response {
    return new Response(JSON.stringify(data), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }

  function installFetch() {
    return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const pathname = new URL(rawUrl, "http://127.0.0.1:3920").pathname;
      if (pathname === "/api/auth/me") return jsonResponse({ user: TEST_USER, producerMemberId: "m-1" });
      if (pathname === "/healthz") return jsonResponse({ status: "ok", serverVersion: "0.7.0" });
      if (pathname === "/api/projects") return jsonResponse({ projects: [TEST_PROJECT] });
      if (pathname === "/api/plugins") {
        return jsonResponse({
          plugins: [
            {
              manifest: {
                id: "gs.browser",
                name: "内置浏览器",
                version: "1.0.0",
                contributes: { mcpServerName: "browser-mcp" },
              },
              installed: true,
              enabled: true,
            },
            {
              manifest: {
                id: "gs.unity-preview",
                name: "Unity 实时预览",
                version: "1.0.0",
                contributes: { mcpServerName: "unity-mcp" },
              },
              installed: true,
              enabled: true,
            },
          ],
        });
      }
      if (pathname === "/api/runtime/status") {
        return jsonResponse({
          providers: [
            { id: "codex-cli", displayName: "Codex CLI", available: true, version: "1.2.0" },
            { id: "gemini-cli", displayName: "Gemini CLI", available: false, version: "0.9.0" },
          ],
          agents: [],
        });
      }
      if (pathname === "/api/relay/config") {
        return jsonResponse({
          config: { enabled: false, status: { state: "disconnected" } },
        });
      }
      if (pathname === "/api/lan-discovery/status") {
        return jsonResponse({ udpPort: 3901, mdnsActive: true });
      }
      if (pathname === "/api/studio/overview") {
        return jsonResponse({
          generatedAt: NOW,
          totals: { projects: 1, running: 0, needsYou: 0, waiting: 0, completedToday: 0 },
          projects: [],
          needsYouWorkItems: [],
        });
      }
      if (pathname === "/api/dispatch/overview") {
        return jsonResponse({ projects: [], pendingDecisions: [], pendingEvolutions: [], pendingEvolutionCount: 0 });
      }
      if (pathname === "/api/inbox") return jsonResponse({ blockers: [], gates: [] });
      if (pathname === "/api/org/inbox") return jsonResponse({ items: [], unreadCount: 0 });
      if (pathname === "/api/skills") return jsonResponse({ skills: [] });
      if (pathname === "/api/lan-pairing/pending") return jsonResponse({ requests: [] });
      if (pathname.endsWith("/org/members")) return jsonResponse({ members: [], orgSettings: {}, effectivePermissions: {} });
      if (pathname.endsWith("/dispatch/board")) return jsonResponse({ tasks: [], recentReports: [], capacity: { used: 0, max: 4 } });
      if (pathname.endsWith("/unity/preview/status")) {
        return jsonResponse({
          projectId: "p-star",
          inspection: { webglBuildReady: true, discoveredEditors: [{ version: "6000.0" }] },
        });
      }
      return jsonResponse({});
    });
  }

  function walkFiles(dir: string): string[] {
    if (!fs.existsSync(dir)) return [];
    const results: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        results.push(...walkFiles(full));
      } else if (/\.(ts|tsx|css)$/.test(entry.name)) {
        results.push(full);
      }
    }
    return results;
  }

  describe("UI v3 P6-A right-dock host & panes", () => {
    beforeEach(() => {
      window.localStorage.clear();
      window.localStorage.setItem("gamestudio_v3_startup", "global_overview");
      Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1440 });
      Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: 900 });
      vi.stubGlobal("WebSocket", QuietWebSocket as unknown as typeof WebSocket);
      installFetch();
    });

    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    it("renders empty right dock launcher with quick-open cards and opens selected pane", async () => {
      render(
        <ToastProvider>
          <App />
        </ToastProvider>,
      );

      await screen.findByTestId("desktop-sidebar");

      const empty = await waitFor(
        () => {
          if (!screen.queryByTestId("right-dock-empty")) {
            window.dispatchEvent(new CustomEvent("gs:v3-open-empty-dock"));
          }
          return screen.getByTestId("right-dock-empty");
        },
        { timeout: 3000 },
      );
      expect(screen.getByTestId("execution-inspector-drawer")).toBeTruthy();
      expect(within(empty).getByTestId("right-dock-empty-open-browser")).toBeTruthy();
      expect(within(empty).getByTestId("right-dock-empty-open-preview")).toBeTruthy();
      expect(within(empty).getByTestId("right-dock-empty-open-connectors")).toBeTruthy();
      expect(within(empty).queryByTestId("right-dock-empty-open-trace")).toBeNull();
      expect(within(empty).queryByTestId("right-dock-empty-open-queue")).toBeNull();
      expect(within(empty).queryByTestId("right-dock-empty-open-overview")).toBeNull();
      expect(within(empty).queryByTestId("right-dock-empty-open-needs-you")).toBeNull();

      fireEvent.click(screen.getByTestId("right-dock-empty-open-connectors"));
      await screen.findByTestId("right-dock-connectors-pane");
    });

    it("shows multi-tab +N overflow menu when opening more than visible tab budget and activates hidden tab", async () => {
      function DockOpenerHarness() {
        const { openRightDockPane } = useStudio();
        return (
          <div data-testid="dock-opener-harness" className="hidden">
            <button type="button" data-testid="open-needs-you" onClick={() => openRightDockPane({ kind: "needs_you_queue", singletonKey: "needs_you_queue", payload: {} })} />
            <button type="button" data-testid="open-files" onClick={() => openRightDockPane({ kind: "project_overview", singletonKey: "overview:current", payload: { projectId: TEST_PROJECT.id } })} />
            <button type="button" data-testid="open-trace" onClick={() => openRightDockPane({ kind: "trace", singletonKey: "trace:latest", payload: { projectId: TEST_PROJECT.id } })} />
            <button type="button" data-testid="open-connectors" onClick={() => openRightDockPane({ kind: "connectors", singletonKey: "connectors", payload: {} })} />
            <button type="button" data-testid="open-preview" onClick={() => openRightDockPane({ kind: "game_preview", singletonKey: "game_preview", payload: { projectId: TEST_PROJECT.id, mode: null } })} />
          </div>
        );
      }

      render(
        <ToastProvider>
          <StudioProvider>
            <WorkspaceV3Provider>
              <div className="flex h-[800px] w-[1440px]">
                <RightDockHost inShellCard />
                <DockOpenerHarness />
              </div>
            </WorkspaceV3Provider>
          </StudioProvider>
        </ToastProvider>,
      );

      await screen.findByTestId("dock-opener-harness");
      fireEvent.click(screen.getByTestId("open-needs-you"));
      fireEvent.click(screen.getByTestId("open-files"));
      fireEvent.click(screen.getByTestId("open-trace"));
      fireEvent.click(screen.getByTestId("open-connectors"));
      fireEvent.click(screen.getByTestId("open-preview"));

      const overflowTrigger = await screen.findByTestId("right-dock-tab-overflow-trigger");
      expect(overflowTrigger.textContent).toMatch(/^\+\d+$/);

      fireEvent.click(overflowTrigger);
      const menu = await screen.findByTestId("right-dock-tab-overflow-menu");
      expect(within(menu).getByTestId("right-dock-close-others")).toBeTruthy();
      expect(within(menu).getByTestId("right-dock-overflow-close-all")).toBeTruthy();

      const overflowButtons = within(menu).getAllByTestId(/^right-dock-overflow-item-/);
      expect(overflowButtons.length).toBeGreaterThanOrEqual(1);
      fireEvent.click(overflowButtons[0]!);
      expect(screen.queryByTestId("right-dock-tab-overflow-menu")).toBeNull();
    });

    it("filters connectors using connectors-search-input without gs-badge-success", async () => {
      render(
        <ToastProvider>
          <StudioProvider>
            <WorkspaceV3Provider>
              <ConnectorsRightDockPane />
            </WorkspaceV3Provider>
          </StudioProvider>
        </ToastProvider>,
      );

      const search = await screen.findByTestId("connectors-search-input");
      fireEvent.change(search, { target: { value: "Unity" } });
      await waitFor(() => {
        expect(screen.getByText("Unity 实时预览")).toBeTruthy();
        expect(screen.queryByText("Codex CLI")).toBeNull();
      });

      const source = fs.readFileSync(
        path.join(REPO_ROOT, "apps/web/src/components/right-dock/ConnectorsRightDockPane.tsx"),
        "utf8",
      );
      expect(source).not.toContain("gs-badge-success");
      expect(source).not.toContain("gs-badge");
    });

    it("renders ImageViewerPane thumbnail strip and optional send-to-chat action", async () => {
      const updateTab = vi.fn();
      const onSendToChat = vi.fn();
      const svgA = "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='64' height='64'/>";
      const svgB = "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='96' height='96'/>";

      render(
        <ImageViewerPane
          tab={{
            id: "tab-img",
            kind: "image_viewer",
            title: "概念图",
            singletonKey: null,
            payload: {
              src: svgA,
              title: "概念图 A",
              gallery: [
                { src: svgA, title: "概念图 A" },
                { src: svgB, title: "概念图 B" },
              ],
              onSendToChat,
            } as never,
            openedAt: NOW,
          }}
          payload={{
            src: svgA,
            title: "概念图 A",
            gallery: [
              { src: svgA, title: "概念图 A" },
              { src: svgB, title: "概念图 B" },
            ],
            onSendToChat,
          } as never}
          active={true}
          wide={false}
          isMobileViewport={false}
          openPane={vi.fn()}
          updateTab={updateTab}
          closeTab={vi.fn()}
          closeDock={vi.fn()}
          toggleWide={vi.fn()}
        />,
      );

      expect(screen.getByTestId("image-viewer-thumbs")).toBeTruthy();
      const floatingBar = screen.getByTestId("image-viewer-floating-bar");
      expect(floatingBar.className).toContain("hidden");
      expect(floatingBar.className).toContain("sm:flex");
      expect(floatingBar.querySelectorAll("button")).toHaveLength(4);
      expect(screen.getByTestId("image-viewer-zoom-out")).toBeTruthy();
      expect(screen.getByTestId("image-viewer-zoom-level")).toBeTruthy();
      expect(screen.getByTestId("image-viewer-zoom-in")).toBeTruthy();
      expect(screen.getByTestId("image-viewer-backdrop-toggle")).toBeTruthy();
      expect(screen.queryByTestId("image-viewer-send-to-chat")).toBeNull();
      fireEvent.click(screen.getByTestId("image-viewer-thumb-1"));
      expect(updateTab).toHaveBeenCalled();
    });

    it("renders BotTurnReplayRightDockPane with interactive step selection and copy prompt button", async () => {
      vi.spyOn(api, "getBotTurnDetail").mockResolvedValue({
        turn: {
          id: "turn-1",
          projectId: "p-star",
          memberId: "m-bot",
          memberDisplayName: "主策划",
          triggerKind: "mention",
          status: "completed",
          outcome: "replied",
          readScopeTier: "project",
          hopCount: 1,
          providerId: "codex-cli",
          modelId: "gpt-5",
          inputTokens: 100,
          outputTokens: 50,
          totalTokens: 150,
          estimatedCostUsd: 0.01,
          durationMs: 420,
          toolCallCount: 2,
          inputSnapshot: { triggerSummary: "检查战斗数值平衡", liveContextSources: ["work_item"] },
          contextRefs: [],
          outputText: "已完成数值检查。",
          actions: [
            { seq: 1, toolName: "gsorg_get_work_item", ok: true, durationMs: 120, argsSummary: "id=WI-1", resultSummary: "ok" },
            { seq: 2, toolName: "gsorg_post_message", ok: true, durationMs: 80, argsSummary: "channel=design", resultSummary: "sent" },
          ],
          createdAt: NOW,
          updatedAt: NOW,
        } as never,
      });

      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText },
      });

      render(
        <ToastProvider>
          <StudioProvider>
            <BotTurnReplayRightDockPane
              tab={{ id: "tab-bt", kind: "bot_turn_replay", singletonKey: null, payload: { projectId: "p-star", turnId: "turn-1" }, openedAt: NOW }}
              payload={{ projectId: "p-star", turnId: "turn-1" }}
              active={true}
              wide={false}
              isMobileViewport={false}
              openPane={vi.fn()}
              updateTab={vi.fn()}
              closeTab={vi.fn()}
              closeDock={vi.fn()}
              toggleWide={vi.fn()}
            />
          </StudioProvider>
        </ToastProvider>,
      );

      await screen.findByTestId("bot-replay-step-1");
      fireEvent.click(screen.getByTestId("bot-replay-step-2"));
      expect(screen.getByTestId("bot-replay-step-2").getAttribute("data-selected")).toBe("true");

      fireEvent.click(screen.getByTestId("bot-replay-copy-prompt"));
      await waitFor(() => {
        expect(writeText).toHaveBeenCalledWith(expect.stringContaining("检查战斗数值平衡"));
      });
    });

    it("renders PreviewDeviceOverlay without raw bg-black class", () => {
      const { container } = render(
        <PreviewDeviceOverlay
          viewport={{
            profileId: "phone-iphone-16-pro",
            orientation: "portrait",
            showSafeArea: true,
          }}
          width={393}
          height={852}
        />,
      );
      expect(container.querySelector('[data-testid="preview-device-cutout"]')?.className).not.toContain("bg-black");
    });

    it("passes static source hygiene guard: zero hardcoded hex and zero banned tailwind colors", () => {
      const scanDirs = [
        "apps/web/src/components/right-dock",
        "apps/web/src/components/v3/dock",
        "apps/web/src/components/v3/overlays",
        "apps/web/src/components/composer",
        "apps/web/src/components/quotes",
        "apps/web/src/components/media",
      ];
      const files = [
        ...scanDirs.flatMap((d) => walkFiles(path.join(REPO_ROOT, d))),
        path.join(REPO_ROOT, "apps/web/src/styles/v3/overlays.css"),
      ];
      const hexRe = /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g;
      const bannedTwRe = /\b(?:bg-black|bg-slate-\d+|bg-zinc-\d+|bg-emerald-\d+|bg-sky-\d+|bg-amber-\d+|bg-rose-\d+|bg-indigo-\d+|bg-purple-\d+|bg-pink-\d+)\b/g;

      const violations: string[] = [];
      for (const file of files) {
        if (!fs.existsSync(file)) continue;
        const raw = fs.readFileSync(file, "utf8");
        const stripped = raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
        const hexMatches = stripped.match(hexRe);
        if (hexMatches) {
          violations.push(`${path.relative(REPO_ROOT, file)}: hex ${hexMatches.join(",")}`);
        }
        const twMatches = stripped.match(bannedTwRe);
        if (twMatches) {
          violations.push(`${path.relative(REPO_ROOT, file)}: tw ${twMatches.join(",")}`);
        }
      }
      expect(violations).toEqual([]);
    });
  });
});

describe("[right-dock-preview-utility]", () => {
  class NoopWebSocket {
    static OPEN = 1;
    readyState = 1;
    onopen: (() => void) | null = null;
    onmessage: ((ev: { data: string }) => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;
    send = vi.fn();
    close = vi.fn();
    constructor(_url: string) {
      setTimeout(() => this.onopen?.(), 0);
    }
  }

  function makeBuiltinPlugins(): StudioPluginRecord[] {
    const now = 1_765_000_000_000;
    return BUILTIN_STUDIO_PLUGIN_MANIFESTS.map((manifest) => ({
      manifest,
      installed: true,
      enabled: true,
      status: "active",
      config: {},
      installedAt: now,
      updatedAt: now,
    }));
  }

  function makeProject(overrides: Partial<Project> & { id: string; slug: string; name: string }): Project {
    const now = 1_765_000_000_000;
    return {
      description: "",
      engineType: "unity",
      status: "active",
      settings: {},
      createdAt: now,
      updatedAt: now,
      ...overrides,
    } as Project;
  }

  function jsonRes(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }

  describe("Item 68: RightDockUtilityRail universal preview & auto-follow project switch", () => {
    const origInnerWidth = window.innerWidth;
    let restoreMatchMedia: (() => void) | null = null;

    beforeEach(() => {
      window.localStorage.clear();
      window.localStorage.setItem("gamestudio_v3_startup", "last_location");
      window.localStorage.setItem("gamestudio_selected_project_id", "p-alpha");
      window.localStorage.setItem("gamestudio_active_tab", "chat");
      window.localStorage.setItem("gamestudio_project_view", "chat");
      Object.defineProperty(window, "innerWidth", { value: 1280, configurable: true });
      vi.stubGlobal("WebSocket", NoopWebSocket as unknown as typeof WebSocket);
      restoreMatchMedia = setupMatchMediaMock(false);
    });

    afterEach(() => {
      restoreMatchMedia?.();
      restoreMatchMedia = null;
      Object.defineProperty(window, "innerWidth", { value: origInnerWidth, configurable: true });
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it("resolveActiveScopeProject never falls back to projects[0] in global or 'all' scope", () => {
      const pA = makeProject({ id: "p-a", slug: "alpha", name: "Alpha" });
      const pB = makeProject({ id: "p-b", slug: "beta", name: "Beta" });
      expect(
        resolveActiveScopeProject({ projects: [pA, pB], selectedProjectId: "p-b", activeTab: "chat" }),
      ).toEqual({ projectId: "p-b", project: pB });
      expect(
        resolveActiveScopeProject({ projects: [pA, pB], selectedProjectId: "all", activeTab: "chat" }),
      ).toEqual({ projectId: null, project: null });
      expect(
        resolveActiveScopeProject({ projects: [pA, pB], selectedProjectId: "p-a", activeTab: "global_board" }),
      ).toEqual({ projectId: null, project: null });
      expect(
        resolveActiveScopeProject({ projects: [pA, pB], selectedProjectId: "p-a", activeTab: "global_chat" }),
      ).toEqual({ projectId: null, project: null });
      expect(
        resolveActiveScopeProject({ projects: [], selectedProjectId: "p-a", activeTab: "chat" }),
      ).toEqual({ projectId: null, project: null });
    });

    it("toggles preview from utility rail, removes left-tree duplicate, auto-follows project switch, stops old live stream, handles global empty state & wide mode", async () => {
      const now = 1_765_000_000_000;
      const pA = makeProject({ id: "p-alpha", slug: "alpha-unity", name: "AlphaUnity", engineType: "unity" });
      const pB = makeProject({ id: "p-beta", slug: "beta-web", name: "BetaWeb", engineType: "web" });
      const authUser = {
        id: "u1",
        username: "admin",
        displayName: "制作人",
        role: "admin",
        createdAt: now,
      };

      const stopUnitySpy = vi.spyOn(api, "stopUnityLive").mockResolvedValue({
        projectId: pA.id,
        state: "idle",
        carrier: null,
        codec: "jpeg",
        supportedCodecs: ["jpeg"],
        fps: 0,
        targetFps: 24,
        quality: 75,
        width: 1280,
        height: 720,
        sceneName: null,
        isPlaying: false,
        isPaused: false,
        subscribers: 0,
        bridgeConnected: false,
        editorRunning: false,
        standalonePlayerReady: false,
        standalonePlayerPath: null,
        bridgeInstalled: false,
        lastFrameAt: null,
        error: null,
      });
      const startUnitySpy = vi.spyOn(api, "startUnityLive");

      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
          const url = String(input);
          if (url.includes("/api/auth/me")) return jsonRes({ user: authUser });
          if (url.includes("/api/healthz")) return jsonRes({ ok: true, version: "0.6.4" });
          if (url.includes("/api/studio/plugins")) return jsonRes({ plugins: makeBuiltinPlugins() });
          if (url.includes(`/api/projects/${pA.id}/plugins/unity-preview/live/status`)) {
            return jsonRes({
              projectId: pA.id,
              state: "streaming",
              carrier: "editor_attach",
              codec: "jpeg",
              supportedCodecs: ["jpeg"],
              fps: 30,
              targetFps: 30,
              quality: 75,
              width: 640,
              height: 360,
              sceneName: "Main",
              isPlaying: true,
              isPaused: false,
              subscribers: 1,
              bridgeConnected: true,
              editorRunning: true,
              standalonePlayerReady: false,
              standalonePlayerPath: null,
              bridgeInstalled: true,
              lastFrameAt: now,
              error: null,
            });
          }
          if (url.includes(`/api/projects/${pA.id}/plugins/unity-preview/status`)) {
            return jsonRes({
              pluginEnabled: true,
              inspection: {
                isUnityProject: true,
                unityVersion: "6000.3.22f1",
                editorAvailable: true,
                webglBuildReady: false,
                discoveredEditors: [],
              },
              build: null,
              buildJob: null,
            });
          }
          if (url.includes("/preview-status")) {
            return jsonRes({ available: true, url: "/sandbox/preview", screenshots: [] });
          }
          if (url.includes(`/api/projects/${pA.id}/dispatch`)) {
            return jsonRes({
              project: pA,
              thread: { id: "t-a", projectId: pA.id, status: "idle", updatedAt: now },
              messages: [],
              jobs: [],
              tickets: [],
              merges: [],
              decisions: [],
            });
          }
          if (url.includes(`/api/projects/${pB.id}/dispatch`)) {
            return jsonRes({
              project: pB,
              thread: { id: "t-b", projectId: pB.id, status: "idle", updatedAt: now },
              messages: [],
              jobs: [],
              tickets: [],
              merges: [],
              decisions: [],
            });
          }
          if (url.includes("/api/dispatch/global/board")) {
            return jsonRes({
              capacity: { used: 0, max: 4, queued: 0 },
              projects: [],
              attentionItems: [],
              recentOutcomes: [],
              summary: { activeProjects: 2, pendingDecisions: 0, runningWorkers: 0, queuedJobs: 0 },
            });
          }
          if (url.includes("/api/projects")) return jsonRes({ projects: [pA, pB] });
          if (url.includes("/overview")) {
            return jsonRes({
              projects: [
                { projectId: pA.id, name: pA.name, slug: pA.slug, status: "idle", activeWorkersCount: 0, pendingDecisionCount: 0, updatedAt: now },
                { projectId: pB.id, name: pB.name, slug: pB.slug, status: "idle", activeWorkersCount: 0, pendingDecisionCount: 0, updatedAt: now },
              ],
              pendingDecisions: [],
            });
          }
          if (url.includes("/api/workers")) return jsonRes({ workers: [] });
          if (url.includes("/api/skills")) return jsonRes({ skills: [] });
          if (url.includes("/api/providers")) return jsonRes({ providers: [] });
          if (url.includes("/api/acp")) return jsonRes({ providers: [] });
          if (url.includes("/api/relay")) return jsonRes({ connected: false });
          if (url.includes("/api/unity")) return jsonRes({ editors: [] });
          return jsonRes({});
        }),
      );

      const user = userEvent.setup();
      render(<App />);

      // 1. Wait until AlphaUnity project view is loaded; desktop sidebar exposes single preview row
      await user.click(await screen.findByTestId("v1-nav-supervisor"));
      expect(screen.queryByTestId("project-view-tab-preview")).toBeNull();
      const railPreview = await screen.findByTestId("v1-nav-preview");
      expect(railPreview).toHaveAttribute("aria-label", expect.stringContaining("游戏预览"));
      expect(railPreview).toHaveAttribute("data-active", "false");

      // 2. Wait for inline cluster in ProjectDispatcherChatView before clicking header [▶]
      await screen.findByTestId("project-dispatcher-chat-view");
      expect(railPreview).not.toHaveAttribute("data-dock-open");
      await user.click(await screen.findByTestId("header-tool-dock-toggle"));
      const drawer = await screen.findByTestId("execution-inspector-drawer");
      await user.click(await within(drawer).findByTestId("right-dock-tool-rail-preview"));
      expect(railPreview).toHaveAttribute("data-active", "false");
      expect(railPreview).not.toHaveAttribute("data-dock-open");
      await within(drawer).findByTestId("right-dock-game-preview-pane");
      expect(await within(drawer).findByTestId("unity-live-stage")).toBeInTheDocument();

      // Wide toggle lives in the unified 48px shell header ⋯ menu
      await user.click(within(drawer).getByTestId("right-dock-more-menu-trigger"));
      await user.click(await screen.findByTestId("right-dock-wide-toggle"));

      // Toggle off via Ctrl+. and back on via header preview button
      await user.keyboard("{Control>}.{/Control}");
      await waitFor(() => expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull());
      expect(railPreview).toHaveAttribute("data-active", "false");
      await user.click(await screen.findByTestId("header-tool-dock-toggle"));
      const reopened = await screen.findByTestId("execution-inspector-drawer");
      await within(reopened).findByTestId("unity-live-stage");

      // 3. Switch to Connectors tab via 36px attached tool rail, then switch back to preview & switch project A -> B
      await user.click(within(reopened).getByTestId("right-dock-tool-rail-connectors"));
      await within(reopened).findByTestId("right-dock-connectors-pane");
      // Switch back to AlphaUnity preview live stream before testing A -> B stop cleanup
      await user.click(within(reopened).getByTestId("right-dock-tool-rail-preview"));
      await within(reopened).findByTestId("unity-live-stage");
      await user.click(await screen.findByTestId("project-switcher-trigger"));
      await user.click(await screen.findByTestId("project-switcher-item-p-beta"));

      // Old AlphaUnity live stream MUST be stopped cleanly; new BetaWeb does NOT auto-start
      await waitFor(() => expect(stopUnitySpy).toHaveBeenCalledWith(pA.id));
      expect(startUnitySpy).not.toHaveBeenCalled();

      // Re-focus preview tab -> shows BetaWeb preview in idle click-to-start state
      await user.click(within(reopened).getByTestId("right-dock-tool-rail-preview"));
      await waitFor(() => {
        expect(within(reopened).getByRole("tab", { name: /预览 · BetaWeb/ })).toBeInTheDocument();
      });
      expect(within(reopened).queryByTestId("project-preview-iframe")).toBeNull();
      expect(within(reopened).getByTestId("preview-start-btn")).toBeInTheDocument();

      // 4. Switch to All Projects scope + Board -> empty select-project prompt shown cleanly
      await user.click(screen.getByTestId("project-switcher-trigger"));
      await user.click(await screen.findByTestId("project-switcher-all-projects"));
      await user.click(screen.getByTestId("project-view-tab-board"));
      expect(await within(reopened).findByTestId("game-preview-select-project-empty")).toBeInTheDocument();
      expect(within(reopened).getByText("请选择项目进行预览")).toBeInTheDocument();

      // Quick-pick AlphaUnity from empty state card
      await user.click(within(reopened).getByTestId("game-preview-pick-project-alpha-unity"));
      expect(await within(reopened).findByTestId("unity-live-stage")).toBeInTheDocument();

      // 5. Close preview tab button switches cleanly to Connectors tab; close-all closes dock
      await user.click(within(reopened).getByRole("button", { name: "关闭标签页 预览 · AlphaUnity" }));
      await within(reopened).findByTestId("right-dock-connectors-pane");
      await user.click(within(reopened).getByRole("button", { name: "关闭标签页 连接器" }));
      await waitFor(() => expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull());
    });

    it("exposes mobile preview trigger in MobileAppHeader when viewing a project", async () => {
      const onOpenPreview = vi.fn();
      const user = userEvent.setup();
      render(
        <MobileAppHeader
          activeTab="chat"
          projectViewMode="chat"
          settingsSection="general"
          projectName="AlphaUnity"
          connectionChannel="local"
          wsStatus="connected"
          triageCount={0}
          activeWorkersCount={0}
          mobileDrawerOpen={false}
          onOpenDrawer={vi.fn()}
          executionDrawerOpen={false}
          onToggleExecutionDrawer={vi.fn()}
          subscriptionUsage={null}
          subscriptionUsageLoading={false}
          subscriptionUsageError={null}
          mobileQuotaPopoverOpen={false}
          onMobileQuotaOpenChange={vi.fn()}
          onRefreshSubscriptionUsage={vi.fn()}
          onOpenSettings={vi.fn()}
          displayName="制作人"
          username="admin"
          roleLabel="管理员"
          mustChangePassword={false}
          loadingData={false}
          topAccountMenuOpen={false}
          onTopAccountMenuOpenChange={vi.fn()}
          onOpenAccountModal={vi.fn()}
          onRefreshAll={vi.fn()}
          onLogout={vi.fn()}
          showPreviewButton={true}
          previewActive={false}
          onOpenPreview={onOpenPreview}
        />,
      );
      const btn = screen.getByTestId("mobile-open-preview-button");
      expect(btn).toHaveAttribute("aria-label", "预览");
      await act(async () => {
        await user.click(btn);
      });
      expect(onOpenPreview).toHaveBeenCalledTimes(1);
    });
  });
});

describe("[right-dock-promote-routing]", () => {
  const NOW = 1_700_000_000_000;

  const PROJECT: Project = {
    id: "proj-promote",
    name: "星际幸存者",
    slug: "star-survivor",
    description: "测试项目",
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

  function Harness({
    onReady,
    renderPanels = false,
  }: {
    onReady: (api: {
      getV3: () => WorkspaceV3ContextValue;
      getCol2Open: () => boolean;
      getSelectedCreativePlanId: () => string | null;
      emitRoute: (target: Omit<PendingWorkRouteTarget, "nonce">) => void;
      switchToDocs: () => void;
    }) => void;
    renderPanels?: boolean;
  }) {
    const [activeTab, setActiveTabState] = useState<StudioTab>("chat");
    const [projectViewMode, setProjectViewMode] = useState<ProjectViewMode>("overview");
    const [selectedProjectId, setSelectedProjectId] = useState<string>(PROJECT.id);
    const [col2Open, setCol2Open] = useState<boolean>(true);
    const [selectedTaskReportId, setSelectedTaskReportId] = useState<string | null>(null);
    const [selectedCreativePlanId, setSelectedCreativePlanId] = useState<string | null>(null);
    const [pendingWorkRouteTarget, setPendingWorkRouteTarget] =
      useState<PendingWorkRouteTarget | null>(null);
    const [nonce, setNonce] = useState(1);

    const mockStudio = {
      authStatus: "authenticated",
      projects: [PROJECT],
      selectedProjectId,
      setSelectedProjectId,
      activeTab,
      setActiveTab: (tab: StudioTab) => setActiveTabState(tab),
      projectViewMode,
      setProjectViewMode,
      openProjectView: (pid: string, mode: ProjectViewMode) => {
        setSelectedProjectId(pid);
        setProjectViewMode(mode);
        setActiveTabState("chat");
      },
      col2Open,
      setCol2Open,
      selectedTaskReportId,
      setSelectedTaskReportId,
      selectedCreativePlanId,
      setSelectedCreativePlanId,
      pendingWorkRouteTarget,
      clearPendingWorkRouteTarget: (appliedNonce?: number) => {
        setPendingWorkRouteTarget((cur) =>
          !cur || appliedNonce === undefined || cur.nonce === appliedNonce ? null : cur,
        );
      },
      dispatchOverview: { projects: [], pendingDecisions: [], pendingEvolutions: [] },
      inbox: { blockers: [], gates: [] },
      globalBoardVersion: 0,
      orgInboxVersion: 0,
      workItemsVersionByProject: {},
      refreshAll: vi.fn(),
    } as unknown as StudioContextValue;

    function Capture({ children }: { children?: ReactNode }) {
      const v3 = useWorkspaceV3();
      onReady({
        getV3: () => v3,
        getCol2Open: () => col2Open,
        getSelectedCreativePlanId: () => selectedCreativePlanId,
        emitRoute: (target) => {
          const nextNonce = nonce + 1;
          setNonce(nextNonce);
          setProjectViewMode("board");
          setActiveTabState("chat");
          setPendingWorkRouteTarget({ ...target, nonce: nextNonce });
        },
        switchToDocs: () => {
          setProjectViewMode("knowledge");
          setActiveTabState("chat");
        },
      });
      return <>{children}</>;
    }

    return (
      <StudioContext.Provider value={mockStudio}>
        <WorkspaceV3Provider>
          <Capture>
            {renderPanels ? <HarnessPanels project={PROJECT} col2Open={col2Open} /> : null}
          </Capture>
        </WorkspaceV3Provider>
      </StudioContext.Provider>
    );
  }

  function HarnessPanels({ project, col2Open }: { project: Project; col2Open: boolean }) {
    const v3 = useWorkspaceV3();
    return (
      <div className="flex">
        {col2Open ? <WorkCol2Panel projectId={project.id} project={project} /> : null}
        {v3.standaloneWorkView ? (
          <WorkStandaloneReportView
            project={project}
            workItems={[]}
            jobs={[]}
            standaloneReportId={v3.selectedStandaloneReportId}
            standaloneWorkView={v3.standaloneWorkView}
            hideBackToBoard={col2Open}
            backLabel="返回任务列表"
            onBackToBoard={() => v3.clearWorkDetailAndStandalone()}
            onOpenWorkItem={() => undefined}
            onOpenStandaloneReport={() => undefined}
            onRefreshBoard={() => undefined}
          />
        ) : null}
      </div>
    );
  }

  const SAMPLE_WORK_ITEM: WorkItem = {
    id: "wi-combat-1",
    projectId: PROJECT.id,
    number: 1,
    title: "核心战斗弹幕对象池",
    descriptionMd: "",
    status: "in_progress",
    priority: "p1",
    ownerMemberId: "mem-owner",
    assigneeMemberId: null,
    parentItemId: null,
    milestoneId: null,
    phaseName: "",
    isMilestone: false,
    progressPct: 40,
    dueAt: null,
    labels: [],
    version: 1,
    archivedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
  } as unknown as WorkItem;

  const SAMPLE_PLAN: ExplorePlan = {
    id: "plan-boss-phase2",
    projectId: PROJECT.id,
    title: "Boss 二阶段弹幕设计方案",
    summary: "分阶段弹幕与前摇提示",
    status: "ready",
    createdAt: NOW,
    updatedAt: NOW,
  } as unknown as ExplorePlan;

  describe("HF-03 & P1-R2-01 RightDock promote routing after visiting Board", () => {
    beforeEach(() => {
      resetWorkCol2Store();
      clearProjectOverviewCache(PROJECT.id);
      vi.restoreAllMocks();
    });

    it("routes task_report, file_diff, and creative_plan into tasks domain and restores Col 2", async () => {
      resetWorkCol2Store();
      let apiRef!: {
        getV3: () => WorkspaceV3ContextValue;
        getCol2Open: () => boolean;
        getSelectedCreativePlanId: () => string | null;
        emitRoute: (target: Omit<PendingWorkRouteTarget, "nonce">) => void;
        switchToDocs: () => void;
      };

      render(<Harness onReady={(a) => (apiRef = a)} />);

      // Step 1: Visit Board (R5: Board uses full-width layout declaratively; store col2Open stays true)
      act(() => {
        apiRef.getV3().enterProjectBoard(PROJECT.id, { view: "kanban" });
      });
      await waitFor(() => {
        expect(apiRef.getV3().activeDomain).toBe("board");
        expect(apiRef.getCol2Open()).toBe(true);
      });

      // Step 2: Switch to Docs while workEntryDomain stays "board"
      act(() => {
        apiRef.switchToDocs();
      });
      await waitFor(() => {
        expect(apiRef.getV3().activeDomain).toBe("docs");
        expect(apiRef.getCol2Open()).toBe(true);
      });

      // Step 3a: Promote linked task_report -> tasks domain, report tab, Col 2 restored
      act(() => {
        apiRef.emitRoute({
          projectId: PROJECT.id,
          workItemId: "wi-combat-1",
          subTab: "report",
          standaloneReportId: null,
          standaloneWorkView: null,
          creativePlanId: null,
        });
      });
      await waitFor(() => {
        expect(apiRef.getV3().activeDomain).toBe("tasks");
        expect(apiRef.getV3().selectedWorkItemId).toBe("wi-combat-1");
        expect(apiRef.getV3().selectedWorkDetailSubTab).toBe("report");
        expect(apiRef.getCol2Open()).toBe(true);
      });

      // Step 3b: Re-visit Board & Docs, then promote unlinked file_diff/standalone report
      act(() => {
        apiRef.getV3().enterProjectBoard(PROJECT.id, { view: "kanban" });
      });
      await waitFor(() => {
        expect(apiRef.getV3().activeDomain).toBe("board");
        expect(apiRef.getCol2Open()).toBe(true);
      });
      act(() => {
        apiRef.switchToDocs();
      });
      act(() => {
        apiRef.emitRoute({
          projectId: PROJECT.id,
          workItemId: null,
          subTab: null,
          standaloneReportId: "job-diff-standalone",
          standaloneWorkView: null,
          creativePlanId: null,
        });
      });
      await waitFor(() => {
        expect(apiRef.getV3().activeDomain).toBe("tasks");
        expect(apiRef.getV3().selectedStandaloneReportId).toBe("job-diff-standalone");
        expect(apiRef.getCol2Open()).toBe(true);
      });

      // Step 3c: Re-visit Board & Docs, then promote creative_plan
      act(() => {
        apiRef.getV3().enterProjectBoard(PROJECT.id, { view: "kanban" });
      });
      await waitFor(() => {
        expect(apiRef.getV3().activeDomain).toBe("board");
        expect(apiRef.getCol2Open()).toBe(true);
      });
      act(() => {
        apiRef.switchToDocs();
      });
      act(() => {
        apiRef.emitRoute({
          projectId: PROJECT.id,
          workItemId: null,
          subTab: null,
          standaloneReportId: null,
          standaloneWorkView: "creative_plan",
          creativePlanId: "plan-boss-phase2",
        });
      });
      await waitFor(() => {
        expect(apiRef.getV3().activeDomain).toBe("tasks");
        expect(apiRef.getV3().standaloneWorkView).toBe("creative_plan");
        expect(apiRef.getSelectedCreativePlanId()).toBe("plan-boss-phase2");
        expect(apiRef.getCol2Open()).toBe(true);
      });
    });

    it("P1-R2-01: auto-expands 方案草案, highlights active creative_plan, clears old WI-* active state, and avoids duplicate back bars", async () => {
      vi.spyOn(api, "listWorkItems").mockResolvedValue({ items: [SAMPLE_WORK_ITEM] } as never);
      vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({ members: [] } as never);
      vi.spyOn(api, "getProjectDispatch").mockResolvedValue({ jobs: [], tasks: [] } as never);
      vi.spyOn(api, "listProjectTaskReports").mockResolvedValue({ reports: [] } as never);
      vi.spyOn(api, "getProjectHarnessState").mockResolvedValue({
        activePlan: SAMPLE_PLAN,
        plans: [SAMPLE_PLAN],
        expandedTicketsByPlanId: {},
      } as never);
      vi.spyOn(api, "getExplorePlan").mockResolvedValue({
        plan: SAMPLE_PLAN,
        expandedTickets: [],
      } as never);

      let apiRef!: {
        getV3: () => WorkspaceV3ContextValue;
        getCol2Open: () => boolean;
        getSelectedCreativePlanId: () => string | null;
        emitRoute: (target: Omit<PendingWorkRouteTarget, "nonce">) => void;
        switchToDocs: () => void;
      };

      render(<Harness renderPanels onReady={(a) => (apiRef = a)} />);

      // Select a work item first, then visit Board & Docs, then promote creative_plan
      act(() => {
        apiRef.getV3().enterProjectTasks(PROJECT.id, { itemId: SAMPLE_WORK_ITEM.id });
      });
      expect(await screen.findByTestId("col2-work-item-wi-combat-1")).toHaveAttribute("data-active", "true");

      act(() => {
        apiRef.getV3().enterProjectBoard(PROJECT.id, { view: "kanban" });
      });
      await waitFor(() => {
        expect(apiRef.getV3().activeDomain).toBe("board");
        expect(apiRef.getCol2Open()).toBe(true);
      });

      act(() => {
        apiRef.switchToDocs();
      });
      act(() => {
        apiRef.emitRoute({
          projectId: PROJECT.id,
          workItemId: null,
          subTab: null,
          standaloneReportId: null,
          standaloneWorkView: "creative_plan",
          creativePlanId: SAMPLE_PLAN.id,
        });
      });

      await waitFor(() => {
        expect(apiRef.getV3().activeDomain).toBe("tasks");
        expect(apiRef.getCol2Open()).toBe(true);
      });

      const toggleBtn = await screen.findByTestId("col2-work-explore-plans-toggle");
      await waitFor(() => expect(toggleBtn).toHaveAttribute("aria-expanded", "true"));

      const planRow = await screen.findByTestId(`col2-work-explore-plan-${SAMPLE_PLAN.id}`);
      expect(planRow).toHaveAttribute("data-active", "true");
      expect(planRow).toHaveAttribute("aria-current", "page");

      const oldWorkRow = await screen.findByTestId("col2-work-item-wi-combat-1");
      expect(oldWorkRow).toHaveAttribute("data-active", "false");

      const planHeader = await screen.findByTestId("work-standalone-plan-header");
      expect(within(planHeader).queryByRole("button", { name: /返回/ })).toBeNull();
      expect(screen.queryByTestId("topbar-back-button")).toBeNull();
    });
  });
});

describe("[right-dock-scheme-a]", () => {
  const NOW = 1_766_800_000_000;

  const PROJECT_A: Project = {
    id: "proj-r4-a",
    name: "StarSurvivor",
    slug: "star-survivor",
    description: "R4 RightDock Scheme A test project",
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

  function makeBrowserPlugin(enabled = true): StudioPluginRecord {
    return {
      manifest: StudioPluginManifestSchema.parse({
        id: BUILTIN_BROWSER_PLUGIN_ID,
        name: "内置浏览器",
        description: "独立隔离 Chromium 内核",
        version: "2.0.0",
        author: "GameStudio",
        icon: "globe",
        kind: "tool",
        source: "local",
        engineTypes: [],
        capabilities: ["embedded_browser"],
        tags: ["浏览器"],
        priority: 220,
        defaultInstalled: true,
        defaultEnabled: true,
        removable: true,
        previewSubdirs: [],
        contributes: {
          sidebarNav: false,
          rightDockPanel: true,
          rightDockUtility: {
            id: "browser",
            label: "内置浏览器",
            icon: "globe",
            priority: 220,
            paneKind: "browser",
            keepAlive: true,
          },
          linkHandler: {
            schemes: ["http", "https"],
            priority: 220,
            surfaces: ["chat", "report", "wiki", "composer"],
          },
          previewToolbarAction: true,
          wsChannels: ["stream"],
          managedRuntime: true,
        },
        settingsSchema: [],
      }),
      installed: enabled,
      enabled,
      status: enabled ? "active" : "disabled",
      config: {},
      installedAt: NOW,
      updatedAt: NOW,
    };
  }

  function makeStudioValue(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
    return {
      projects: [PROJECT_A],
      selectedProjectId: PROJECT_A.id,
      activeTab: "chat",
      projectViewMode: "comm",
      studioPlugins: [makeBrowserPlugin(true)],
      rightDockOpen: false,
      rightDockTabs: [],
      activeRightDockTabId: null,
      activeRightDockTab: null,
      rightDockWide: false,
      executionDrawerOpen: false,
      effectiveRightPanelWidth: 420,
      rightPanelMaxAllowed: 680,
      setRightPanelWidth: vi.fn(),
      resetRightPanelWidth: vi.fn(),
      openRightDockPane: vi.fn(() => "rd-new"),
      activateRightDockTab: vi.fn(),
      closeRightDockTab: vi.fn(),
      closeAllRightDockTabs: vi.fn(),
      openRightDock: vi.fn(),
      closeRightDock: vi.fn(),
      closeExecutionDrawer: vi.fn(),
      toggleRightDockWide: vi.fn(),
      updateRightDockTab: vi.fn(),
      openProjectView: vi.fn(),
      openTaskReport: vi.fn(),
      openCreativeReport: vi.fn(),
      openKnowledgeDoc: vi.fn(),
      openWorkerLiveSession: vi.fn(),
      openSettings: vi.fn(),
      setActiveTab: vi.fn(),
      refreshStudioPlugins: vi.fn(async () => undefined),
      refreshLanDiscoveryStatus: vi.fn(async () => undefined),
      wsStatus: "connected",
      connectionChannel: "local",
      runtimeStatus: { providers: [], agents: [] },
      dispatchVersionByProject: { [PROJECT_A.id]: 0 },
      orgMembersVersionByProject: { [PROJECT_A.id]: 0 },
      orgTurnsVersionByProject: { [PROJECT_A.id]: 0 },
      workItemsVersionByProject: { [PROJECT_A.id]: 0 },
      globalBoardVersion: 0,
      can: () => true,
      ...overrides,
    } as unknown as StudioContextValue;
  }

  const DIRECTIONAL_COPY_RE = /展开右侧|展开右侧栏|收起右侧栏|右侧栏|右栏/;

  describe("Item 87: RightDock Scheme A & 20-Pane Independence", () => {
    const originalWidth = window.innerWidth;

    beforeEach(() => {
      ensureBuiltinRightDockPanesRegistered();
      delete document.documentElement.dataset.desktopShell;
      delete document.documentElement.dataset.desktopPlatform;
      delete (window as unknown as Record<string, unknown>).gsDesktop;
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: 1440,
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
          const url = String(input);
          const body = url.includes("/trace")
            ? {
                projectId: PROJECT_A.id,
                selectedBatchId: null,
                coordinator: {
                  agentId: "codex",
                  modelId: "gpt-5",
                  effectiveModelLabel: "gpt-5",
                  modelSource: "default",
                  status: "idle",
                },
                batches: [],
                nodes: [],
                edges: [],
                steps: [],
              }
            : {};
          return new Response(JSON.stringify(body), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }),
      );
    });

    afterEach(() => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: originalWidth,
      });
      delete document.documentElement.dataset.desktopShell;
      delete document.documentElement.dataset.desktopPlatform;
      delete (window as unknown as Record<string, unknown>).gsDesktop;
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it("renders ONLY 1 non-directional toggle [◫] when collapsed, removes legacy 3 buttons, shows 5px neutral dot when tabs suspended, and hides when expanded", async () => {
      const user = userEvent.setup();
      const openRightDock = vi.fn();

      const { rerender } = render(
        <StudioContext.Provider
          value={makeStudioValue({
            rightDockOpen: false,
            rightDockTabs: [],
            openRightDock,
          })}
        >
          <HeaderUtilityClusterProvider>
            <RightDockUtilityCluster showDivider />
          </HeaderUtilityClusterProvider>
        </StudioContext.Provider>,
      );

      const cluster = screen.getByTestId("right-dock-utility-cluster");
      expect(within(cluster).queryByTestId("header-tool-browser")).toBeNull();
      expect(within(cluster).queryByTestId("header-tool-preview")).toBeNull();
      expect(within(cluster).queryByTestId("header-tool-add-pane")).toBeNull();
      expect(within(cluster).queryByTestId("header-tool-launcher")).toBeNull();
      expect(screen.queryByTestId("right-dock-tool-rail")).toBeNull();

      const toggle = within(cluster).getByTestId("header-tool-dock-toggle");
      expect(within(cluster).getAllByRole("button")).toHaveLength(1);
      expect(toggle).toHaveAttribute("aria-label", "打开辅助面板");
      expect(toggle.getAttribute("aria-label") ?? "").not.toMatch(DIRECTIONAL_COPY_RE);
      expect(within(cluster).queryByTestId("header-tool-dock-suspended-dot")).toBeNull();
      expect(toggle.textContent ?? "").not.toMatch(/\d/);

      await user.click(toggle);
      expect(openRightDock).toHaveBeenCalledTimes(1);

      // Suspended background tab -> 5px neutral dot, zero numeric badge
      const suspendedTab: RightDockTab = {
        id: "tab-suspended-1",
        kind: "connectors",
        singletonKey: "connectors",
        payload: {},
        openedAt: NOW,
      };
      rerender(
        <StudioContext.Provider
          value={makeStudioValue({
            rightDockOpen: false,
            rightDockTabs: [suspendedTab],
            activeRightDockTab: suspendedTab,
            activeRightDockTabId: suspendedTab.id,
            openRightDock,
          })}
        >
          <HeaderUtilityClusterProvider>
            <RightDockUtilityCluster showDivider />
          </HeaderUtilityClusterProvider>
        </StudioContext.Provider>,
      );

      const dot = screen.getByTestId("header-tool-dock-suspended-dot");
      expect(dot).toHaveAttribute("data-dot-tone", "neutral");
      expect(dot.className).toContain("h-[5px]");
      expect(dot.className).toContain("w-[5px]");
      expect(screen.getByTestId("header-tool-dock-toggle").textContent ?? "").not.toMatch(/\d/);

      // Expanded state hides Col 3 toggle completely to avoid duplicate
      rerender(
        <StudioContext.Provider
          value={makeStudioValue({
            rightDockOpen: true,
            rightDockTabs: [suspendedTab],
            activeRightDockTab: suspendedTab,
            activeRightDockTabId: suspendedTab.id,
            openRightDock,
          })}
        >
          <HeaderUtilityClusterProvider>
            <RightDockUtilityCluster showDivider />
          </HeaderUtilityClusterProvider>
        </StudioContext.Provider>,
      );
      expect(screen.queryByTestId("header-tool-dock-toggle")).toBeNull();
      expect(screen.queryByTestId("right-dock-utility-cluster")).toBeNull();
    });

    it("restores suspended keep-alive pane instantaneously without unmounting or reloading across collapse -> expand", async () => {
      let mountCount = 0;
      let unmountCount = 0;

      function StatefulKeepAliveProbe() {
        const [counter, setCounter] = useState(0);
        useEffect(() => {
          mountCount += 1;
          return () => {
            unmountCount += 1;
          };
        }, []);
        return (
          <button
            type="button"
            data-testid="keepalive-probe-btn"
            onClick={() => setCounter((c) => c + 1)}
          >
            count:{counter}
          </button>
        );
      }

      const unregister = registerRightDockPane({
        kind: "test.scheme_a_keepalive",
        scope: "utility",
        defaultTitle: "状态保持探针",
        icon: "globe",
        keepAlive: true,
        render: () => <StatefulKeepAliveProbe />,
      });

      const probeTab: RightDockTab = {
        id: "tab-ka-1",
        kind: "test.scheme_a_keepalive",
        singletonKey: "ka-1",
        payload: {},
        openedAt: NOW,
      };

      try {
        const { rerender } = render(
          <ToastProvider>
            <StudioContext.Provider
              value={makeStudioValue({
                rightDockOpen: true,
                rightDockTabs: [probeTab],
                activeRightDockTabId: probeTab.id,
                activeRightDockTab: probeTab,
              })}
            >
              <RightDockHost inShellCard />
            </StudioContext.Provider>
          </ToastProvider>,
        );

        const probeBtn = await screen.findByTestId("keepalive-probe-btn");
        fireEvent.click(probeBtn);
        expect(probeBtn).toHaveTextContent("count:1");
        expect(mountCount).toBe(1);

        // Collapse dock -> drawer testid disappears, suspended host keeps pane mounted
        rerender(
          <ToastProvider>
            <StudioContext.Provider
              value={makeStudioValue({
                rightDockOpen: false,
                rightDockTabs: [probeTab],
                activeRightDockTabId: probeTab.id,
                activeRightDockTab: probeTab,
              })}
            >
              <RightDockHost inShellCard />
            </StudioContext.Provider>
          </ToastProvider>,
        );

        await waitFor(() => {
          expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();
        });
        expect(screen.getByTestId("right-dock-suspended-host")).toBeInTheDocument();
        expect(unmountCount).toBe(0);

        // Re-expand -> exact same instance & state preserved with mountCount === 1
        rerender(
          <ToastProvider>
            <StudioContext.Provider
              value={makeStudioValue({
                rightDockOpen: true,
                rightDockTabs: [probeTab],
                activeRightDockTabId: probeTab.id,
                activeRightDockTab: probeTab,
              })}
            >
              <RightDockHost inShellCard />
            </StudioContext.Provider>
          </ToastProvider>,
        );

        const restoredBtn = await screen.findByTestId("keepalive-probe-btn");
        expect(restoredBtn).toHaveTextContent("count:1");
        expect(mountCount).toBe(1);
        expect(unmountCount).toBe(0);
      } finally {
        unregister();
      }
    });

    it("renders Scheme A expanded layout: 48px header without + menu, 36px attached rail below header containing strictly A-class tools, and zero B-class viewers", async () => {
      const user = userEvent.setup();
      const openRightDockPane = vi.fn(() => "rd-new");
      const activateRightDockTab = vi.fn();

      const connectorsTab: RightDockTab = {
        id: "tab-conn-1",
        kind: "connectors",
        singletonKey: "connectors",
        payload: {},
        openedAt: NOW,
      };

      const { rerender } = render(
        <ToastProvider>
          <StudioContext.Provider
            value={makeStudioValue({
              rightDockOpen: true,
              rightDockTabs: [connectorsTab],
              activeRightDockTabId: connectorsTab.id,
              activeRightDockTab: connectorsTab,
              openRightDockPane,
              activateRightDockTab,
            })}
          >
            <RightDockHost inShellCard />
          </StudioContext.Provider>
        </ToastProvider>,
      );

      const drawer = await screen.findByTestId("execution-inspector-drawer");
      const tabBar = within(drawer).getByTestId("right-dock-tab-bar");
      expect(tabBar.className).toContain("h-[48px]");
      expect(tabBar.className).toContain("pl-2.5");
      expect(tabBar.className).toContain("pr-[4px]");
      expect(tabBar.className).not.toContain("px-2.5");
      expect(within(tabBar).queryByTestId("header-tool-add-pane")).toBeNull();
      expect(within(tabBar).queryByTestId("header-tool-launcher")).toBeNull();

      const closeBtn = within(tabBar).getByTestId("right-dock-close-btn");
      expect(closeBtn).toHaveAttribute("aria-label", "收起辅助面板");
      expect(drawer.getAttribute("aria-label") ?? "").not.toMatch(DIRECTIONAL_COPY_RE);
      expect(within(tabBar).getByRole("tablist")).toHaveAttribute("aria-label", "辅助面板已打开标签页");

      // 36px rail is placed BELOW 48px top bar (NOT inside right-dock-tab-bar)
      const rail = within(drawer).getByTestId("right-dock-tool-rail");
      expect(tabBar.contains(rail)).toBe(false);
      expect(rail.className).toContain("w-[36px]");
      expect(rail.className).toContain("gs-hairline-l");

      const railButtons = within(rail).getAllByRole("button");
      expect(railButtons).toHaveLength(3);
      expect(within(rail).getByTestId("right-dock-tool-rail-browser")).toBeInTheDocument();
      expect(within(rail).getByTestId("right-dock-tool-rail-preview")).toBeInTheDocument();
      expect(within(rail).getByTestId("right-dock-tool-rail-connectors")).toHaveAttribute("data-active", "true");

      // Zero B-class viewers in 36px rail
      expect(within(rail).queryByTestId("right-dock-tool-rail-trace")).toBeNull();
      expect(within(rail).queryByTestId("right-dock-tool-rail-overview")).toBeNull();
      expect(within(rail).queryByTestId("right-dock-tool-rail-queue")).toBeNull();
      expect(within(rail).queryByTestId("right-dock-tool-rail-needs-you")).toBeNull();
      expect(rail.innerHTML).not.toMatch(/execution_trace|执行轨迹|运行中控台|全局队列|待我拍板/);

      // Clicking already-open tool activates existing tab without opening duplicate
      await user.click(within(rail).getByTestId("right-dock-tool-rail-connectors"));
      expect(activateRightDockTab).toHaveBeenCalledWith(connectorsTab.id);
      expect(openRightDockPane).not.toHaveBeenCalled();

      // Clicking unopened tool opens it via openRightDockPane
      await user.click(within(rail).getByTestId("right-dock-tool-rail-preview"));
      expect(openRightDockPane).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "game_preview",
          payload: expect.objectContaining({ projectId: PROJECT_A.id }),
        }),
      );

      // When gs.browser plugin is disabled -> only 2 A-class tools remain
      rerender(
        <ToastProvider>
          <StudioContext.Provider
            value={makeStudioValue({
              studioPlugins: [makeBrowserPlugin(false)],
              rightDockOpen: true,
              rightDockTabs: [connectorsTab],
              activeRightDockTabId: connectorsTab.id,
              activeRightDockTab: connectorsTab,
              openRightDockPane,
              activateRightDockTab,
            })}
          >
            <RightDockHost inShellCard />
          </StudioContext.Provider>
        </ToastProvider>,
      );
      expect(within(screen.getByTestId("right-dock-tool-rail")).getAllByRole("button")).toHaveLength(2);
      expect(within(screen.getByTestId("right-dock-tool-rail")).queryByTestId("right-dock-tool-rail-browser")).toBeNull();
    });

    it("shows a 5px success indicator dot on connectors rail button when connectors tab is open in background", async () => {
      const browserTab: RightDockTab = {
        id: "tab-browser-bg-test",
        kind: "browser",
        singletonKey: "browser:default",
        payload: {},
        openedAt: NOW,
      };
      const connectorsTab: RightDockTab = {
        id: "tab-conn-bg-test",
        kind: "connectors",
        singletonKey: "connectors",
        payload: {},
        openedAt: NOW,
      };

      render(
        <ToastProvider>
          <StudioContext.Provider
            value={makeStudioValue({
              rightDockOpen: true,
              rightDockTabs: [browserTab, connectorsTab],
              activeRightDockTabId: browserTab.id,
              activeRightDockTab: browserTab,
            })}
          >
            <RightDockHost inShellCard />
          </StudioContext.Provider>
        </ToastProvider>,
      );

      const rail = await screen.findByTestId("right-dock-tool-rail");
      const connectorsBtn = within(rail).getByTestId("right-dock-tool-rail-connectors");
      const connectorsDot = connectorsBtn.querySelector('[data-dot-tone="success"]');
      expect(connectorsDot).not.toBeNull();
      expect(connectorsDot?.className).toContain("h-[5px]");
      expect(connectorsDot?.className).toContain("w-[5px]");

      const browserBtn = within(rail).getByTestId("right-dock-tool-rail-browser");
      expect(browserBtn.querySelector('[data-dot-tone="success"]')).toBeNull();
    });

    it("renders ONLY A-class tool cards in empty state and zero directional copy or B-class viewers", () => {
      const onOpenPane = vi.fn();
      render(
        <StudioContext.Provider value={makeStudioValue()}>
          <RightDockEmptyState
            projectId={PROJECT_A.id}
            projectName={PROJECT_A.name}
            onOpenPane={onOpenPane}
          />
        </StudioContext.Provider>,
      );

      const empty = screen.getByTestId("right-dock-empty");
      expect(within(empty).getByTestId("right-dock-empty-open-browser")).toBeInTheDocument();
      expect(within(empty).getByTestId("right-dock-empty-open-preview")).toBeInTheDocument();
      expect(within(empty).getByTestId("right-dock-empty-open-connectors")).toBeInTheDocument();
      expect(within(empty).getAllByRole("button")).toHaveLength(3);

      // Strictly forbids B-class context viewers
      expect(within(empty).queryByTestId("right-dock-empty-open-trace")).toBeNull();
      expect(within(empty).queryByTestId("right-dock-empty-open-overview")).toBeNull();
      expect(within(empty).queryByTestId("right-dock-empty-open-queue")).toBeNull();
      expect(within(empty).queryByTestId("right-dock-empty-open-needs-you")).toBeNull();

      expect(empty.textContent ?? "").not.toMatch(DIRECTIONAL_COPY_RE);
      expect(empty.textContent ?? "").toContain("点击左侧文档、工单、报告或执行卡片也会在此自动打开");
    });

    it("preserves B-class trace auto-open inside Col 4 while keeping 36px rail separate below Win 138px inset header", async () => {
      document.documentElement.dataset.desktopShell = "electron";
      document.documentElement.dataset.desktopPlatform = "win32";

      const traceTab: RightDockTab = {
        id: "tab-trace-1",
        kind: "trace",
        singletonKey: `trace:${PROJECT_A.id}:job-1`,
        payload: { projectId: PROJECT_A.id, jobId: "job-1" },
        openedAt: NOW,
      };

      render(
        <ToastProvider>
          <StudioContext.Provider
            value={makeStudioValue({
              rightDockOpen: true,
              rightDockTabs: [traceTab],
              activeRightDockTabId: traceTab.id,
              activeRightDockTab: traceTab,
            })}
          >
            <RightDockHost inShellCard />
          </StudioContext.Provider>
        </ToastProvider>,
      );

      const drawer = await screen.findByTestId("execution-inspector-drawer");
      expect(drawer).toHaveAttribute("data-active-pane-kind", "trace");
      expect(await within(drawer).findByTestId("right-dock-trace-pane")).toBeInTheDocument();

      const tabBar = within(drawer).getByTestId("right-dock-tab-bar");
      expect(tabBar.className).toContain("gs-v5-col4-header");
      expect(tabBar.className).toContain("gs-v3-dock-header");

      const rail = within(drawer).getByTestId("right-dock-tool-rail");
      expect(tabBar.contains(rail)).toBe(false);
      expect(rail.className).toContain("w-[36px]");
    });

    it("does NOT leak desktop toggle or 36px tool rail onto mobile 390x844 viewport", async () => {
      act(() => {
        Object.defineProperty(window, "innerWidth", {
          configurable: true,
          writable: true,
          value: 390,
        });
        window.dispatchEvent(new Event("resize"));
      });

      const connTab: RightDockTab = {
        id: "tab-mob-1",
        kind: "connectors",
        singletonKey: "connectors",
        payload: {},
        openedAt: NOW,
      };

      const { rerender } = render(
        <ToastProvider>
          <StudioContext.Provider
            value={makeStudioValue({
              rightDockOpen: false,
              rightDockTabs: [connTab],
              activeRightDockTabId: connTab.id,
              activeRightDockTab: connTab,
            })}
          >
            <HeaderUtilityClusterProvider>
              <RightDockUtilityCluster showDivider />
            </HeaderUtilityClusterProvider>
            <RightDockHost inShellCard />
          </StudioContext.Provider>
        </ToastProvider>,
      );

      expect(screen.queryByTestId("right-dock-tool-rail")).toBeNull();
      expect(screen.getByTestId("right-dock-utility-cluster").className).toContain("hidden lg:inline-flex");

      rerender(
        <ToastProvider>
          <StudioContext.Provider
            value={makeStudioValue({
              rightDockOpen: true,
              rightDockTabs: [connTab],
              activeRightDockTabId: connTab.id,
              activeRightDockTab: connTab,
            })}
          >
            <HeaderUtilityClusterProvider>
              <RightDockUtilityCluster showDivider />
            </HeaderUtilityClusterProvider>
            <RightDockHost inShellCard />
          </StudioContext.Provider>
        </ToastProvider>,
      );

      expect(screen.queryByTestId("right-dock-tool-rail")).toBeNull();
      expect(screen.queryByTestId("right-dock-utility-cluster")).toBeNull();
      expect(await screen.findByTestId("mobile-hyperlink-sheet")).toBeInTheDocument();
    });
  });
});
