import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Project, User } from "@gamestudio/protocol";
import { App } from "../src/App";
import { ConnectorsRightDockPane } from "../src/components/right-dock/ConnectorsRightDockPane";
import { ImageViewerPane } from "../src/components/right-dock/ImageViewerPane";
import { BotTurnReplayRightDockPane } from "../src/components/right-dock/BotTurnReplayRightDockPane";
import { PreviewDeviceOverlay } from "../src/components/PreviewDeviceOverlay";
import { ToastProvider } from "../src/components/ui/Toast";
import { StudioProvider, useStudio } from "../src/lib/store";
import { WorkspaceV3Provider } from "../src/lib/v3/workspace-context";
import { RightDockHost } from "../src/components/right-dock";
import { api } from "../src/lib/api";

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
