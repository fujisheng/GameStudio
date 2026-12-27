import fs from "node:fs";
import path from "node:path";
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, User } from "@gamestudio/protocol";
import { App } from "../src/App";
import * as motion from "../src/lib/motion";

const WEB_ROOT = path.resolve(__dirname, "..");

function createMatchMediaController(initialMatches = false) {
  let matches = initialMatches;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();

  const mql: MediaQueryList = {
    get matches() {
      return matches;
    },
    media: "(prefers-reduced-motion: reduce)",
    onchange: null,
    addEventListener: vi.fn((type: string, listener: EventListenerOrEventListenerObject) => {
      if (type === "change" && typeof listener === "function") {
        listeners.add(listener as (event: MediaQueryListEvent) => void);
      }
    }),
    removeEventListener: vi.fn((type: string, listener: EventListenerOrEventListenerObject) => {
      if (type === "change" && typeof listener === "function") {
        listeners.delete(listener as (event: MediaQueryListEvent) => void);
      }
    }),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(() => true),
  };

  return {
    mql,
    setMatches(next: boolean) {
      matches = next;
      const ev = {
        matches: next,
        media: mql.media,
      } as MediaQueryListEvent;
      listeners.forEach((fn) => fn(ev));
      mql.onchange?.(ev);
    },
    listenerCount() {
      return listeners.size;
    },
  };
}

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  readyState = 0;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  sent: string[] = [];

  constructor(public readonly url: string) {
    MockWebSocket.instances.push(this);
    queueMicrotask(() => {
      this.readyState = 1;
      this.onopen?.(new Event("open"));
    });
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.readyState = 3;
    this.onclose?.(new CloseEvent("close"));
  }
}

function createMockAppData() {
  const now = 1_765_000_000_000;
  const user: User = {
    id: "user-admin",
    username: "admin",
    displayName: "制作人 Admin",
    role: "admin",
    isActive: true,
    mustChangePassword: false,
    allProjects: true,
    permissions: [
      "view",
      "discuss",
      "task_manage",
      "review_approve",
      "capability_manage",
      "project_manage",
      "governance_manage",
      "user_manage",
    ],
    projectAccess: [],
    createdAt: now,
  };

  const projects: Project[] = [
    {
      id: "proj-frosttd",
      slug: "frost-td",
      name: "FrostTD",
      description: "塔防核心研发项目",
      engineType: "web",
      priority: 80,
      status: "active",
      defaultWorkspaceMode: "shared_locked",
      baseBranch: "main",
      gitRemote: "origin",
      artifactRetentionDays: 30,
      settings: {},
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "proj-bubble",
      slug: "star-drifter",
      name: "3DBubble",
      description: "泡泡龙休闲验证项目",
      engineType: "unity",
      priority: 50,
      status: "paused",
      defaultWorkspaceMode: "shared_locked",
      baseBranch: "main",
      gitRemote: "origin",
      artifactRetentionDays: 30,
      settings: {},
      createdAt: now,
      updatedAt: now,
    },
  ];

  return { now, user, projects };
}

function installMinimalFetchMock() {
  const { now, user, projects } = createMockAppData();
  const jsonResponse = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { "Content-Type": "application/json" },
    });

  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const rawUrl = typeof input === "string" ? input : input.toString();
    const url = new URL(rawUrl, "http://localhost");

    if (url.pathname === "/api/auth/me") {
      return jsonResponse({ user, producerMemberId: "member-producer" });
    }
    if (url.pathname === "/api/projects") {
      return jsonResponse({ projects });
    }
    if (url.pathname === "/api/inbox") {
      return jsonResponse({ blockers: [], gates: [] });
    }
    if (url.pathname === "/api/chats") {
      return jsonResponse({ chats: [] });
    }
    if (url.pathname === "/api/runners") {
      return jsonResponse({ runners: [] });
    }
    if (url.pathname === "/api/locks") {
      return jsonResponse({ locks: [], waitQueue: [] });
    }
    if (url.pathname === "/api/runner-tokens") {
      return jsonResponse({ tokens: [] });
    }
    if (url.pathname === "/api/skills") {
      return jsonResponse({ skills: [] });
    }
    if (url.pathname === "/api/roles") {
      return jsonResponse({ roles: [] });
    }
    if (url.pathname === "/api/members") {
      return jsonResponse({ members: [] });
    }
    if (url.pathname === "/api/users") {
      return jsonResponse({ users: [user] });
    }
    if (url.pathname === "/api/workflows/templates") {
      return jsonResponse({ templates: [] });
    }
    if (url.pathname === "/api/workflows/runs") {
      return jsonResponse({ runs: [] });
    }
    if (url.pathname === "/api/discussions") {
      return jsonResponse({ discussions: [] });
    }
    if (url.pathname === "/api/client/connect-info") {
      return jsonResponse({
        port: 3900,
        localUrl: "http://127.0.0.1:3900",
        lanUrls: [],
        recommendedMobileUrl: "http://127.0.0.1:3900",
      });
    }
    if (url.pathname === "/api/runtime/status") {
      return jsonResponse({
        status: {
          available: true,
          appRunning: true,
          reachable: true,
          driverName: "acp",
          runtimeId: "self-hosted-acp",
          appVersion: "2.1.0",
          hosts: [{ id: "local", name: "本机自研 ACP", kind: "local", platform: "darwin" }],
          agents: [
            { id: "opencode2", name: "OpenCode ACP", default: true },
            { id: "antigravity", name: "Antigravity ACP", default: false },
          ],
          providers: [],
          error: null,
        },
      });
    }
    if (url.pathname === "/api/runtime/providers") {
      return jsonResponse({ driverName: "acp", providers: [] });
    }
    if (url.pathname === "/api/studio/settings") {
      return jsonResponse({
        settings: {
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          workerAgent: "antigravity",
          workerModel: "",
          trustLevel: "key_decisions",
          maxAutoHealRounds: 2,
          updatedAt: now,
        },
      });
    }
    if (url.pathname === "/api/dispatch/overview") {
      return jsonResponse({
        projects: projects.map((p) => ({
          projectId: p.id,
          projectName: p.name,
          slug: p.slug,
          engineType: p.engineType,
          status: p.status === "paused" ? "paused" : "idle",
          activeWorkersCount: 0,
          pendingDecisionCount: 0,
          activeGoal: p.description,
          latestDigest: "",
          repoPath: null,
          orcaEnvironment: "local",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          updatedAt: p.updatedAt,
        })),
        pendingDecisions: [],
      });
    }
    if (/^\/api\/projects\/[^/]+\/dag$/.test(url.pathname)) {
      return jsonResponse({ tasks: [], dependencies: [] });
    }
    if (/^\/api\/projects\/[^/]+\/dispatch$/.test(url.pathname)) {
      const pid = decodeURIComponent(url.pathname.split("/")[3] ?? "");
      return jsonResponse({
        thread: {
          projectId: pid,
          orcaEnvironment: "local",
          orcaRepoId: null,
          orcaRepoPath: "/Volumes/FData/GameStudio",
          orcaRunId: null,
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          status: "idle",
          activeGoal: "",
          latestDigest: "",
          lastError: null,
          createdAt: now,
          updatedAt: now,
        },
        messages: [],
        jobs: [],
        skills: [],
      });
    }
    if (/^\/api\/projects\/[^/]+\/dispatch\/trace$/.test(url.pathname)) {
      const pid = decodeURIComponent(url.pathname.split("/")[3] ?? "");
      return jsonResponse({
        projectId: pid,
        selectedBatchId: null,
        coordinator: {
          agentId: "opencode2",
          modelId: null,
          effectiveModelLabel: "默认模型",
          modelSource: "executor_default",
          status: "idle",
        },
        batches: [],
        nodes: [],
        edges: [],
        steps: [],
      });
    }
    if (/^\/api\/projects\/[^/]+\/knowledge$/.test(url.pathname)) {
      const pid = decodeURIComponent(url.pathname.split("/")[3] ?? "");
      return jsonResponse({
        workspaceRoot: `/mock/${pid}`,
        counts: { all: 0, design: 0, tech: 0, art: 0, qa: 0, general: 0 },
        items: [],
      });
    }
    if (/^\/api\/projects\/[^/]+\/knowledge\/ledgers$/.test(url.pathname)) {
      const pid = decodeURIComponent(url.pathname.split("/")[3] ?? "");
      return jsonResponse({
        workspaceRoot: `/mock/${pid}`,
        constraintsPath: "docs/_ledger/CONSTRAINTS.md",
        repoMapPath: "docs/_ledger/REPO_MAP.md",
        stateDigestPath: "docs/_ledger/STATE_DIGEST.md",
        constraintsMd: "# 约束",
        repoMapMd: "# 地图",
        stateDigestMd: "# 状态",
        updatedAt: now,
      });
    }
    return jsonResponse({ ok: true });
  });
}

describe("1. CSS Motion Tokens & Reduced-Motion Contract", () => {
  it("defines restrained motion tokens, structural motion classes, reduced-motion overrides, and preserves native viewport locks", () => {
    const indexCss = fs.readFileSync(path.join(WEB_ROOT, "src/index.css"), "utf8");

    // Motion tokens
    for (const token of [
      "--gs-ease-standard",
      "--gs-ease-spring",
      "--gs-ease-exit",
      "--gs-dur-instant",
      "--gs-dur-fast",
      "--gs-dur-base",
      "--gs-dur-panel",
      "--gs-dur-sheet",
    ]) {
      expect(indexCss).toContain(token);
    }

    // Reduced motion overrides
    expect(indexCss).toContain("@media (prefers-reduced-motion: reduce)");
    expect(indexCss).toContain('html[data-reduced-motion="true"]');
    expect(indexCss).toContain("0.01ms");
    expect(indexCss).toContain("scroll-behavior: auto");

    // Semantic motion classes
    for (const cls of [
      ".gs-desktop-sidebar",
      ".gs-collapse",
      ".gs-chevron",
      ".gs-popover",
      ".gs-execution-drawer",
      ".gs-sheet-panel",
      ".gs-sheet-backdrop",
      ".gs-segmented-thumb",
      ".gs-tab-pill",
      ".gs-view-enter",
      ".gs-msg-enter",
      ".gs-icon-btn",
      ".gs-card-interactive",
      ".gs-modal-backdrop",
      ".gs-modal-panel",
    ]) {
      expect(indexCss).toContain(cls);
    }

    // Native App Shell CSS locks preserved
    expect(indexCss).toContain("100dvh");
    expect(indexCss).toContain("overflow: hidden");
    expect(indexCss).toContain("overscroll-behavior: none");
    expect(indexCss).toContain("-webkit-tap-highlight-color: transparent");
    expect(indexCss).toContain("user-select: none");
  });
});

describe("2. Core Motion Utility & Reduced-Motion State Machine", () => {
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    delete document.documentElement.dataset.reducedMotion;
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    window.matchMedia = originalMatchMedia;
    vi.restoreAllMocks();
  });

  it("reads prefers-reduced-motion safely, clamps durations, syncs html[data-reduced-motion], and cleans up listeners", () => {
    // Missing matchMedia fallback
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: undefined,
    });
    expect(motion.getPrefersReducedMotion()).toBe(false);

    // Effective duration helper
    expect(motion.getEffectiveMotionDuration(260, false)).toBe(260);
    expect(motion.getEffectiveMotionDuration(260, true)).toBe(0);

    // Sync dataset attribute
    motion.syncReducedMotionAttribute(true);
    expect(document.documentElement.dataset.reducedMotion).toBe("true");
    motion.syncReducedMotionAttribute(false);
    expect(document.documentElement.dataset.reducedMotion).toBe("false");

    // Live matchMedia subscription
    const mm = createMatchMediaController(false);
    window.matchMedia = vi.fn(() => mm.mql);
    expect(motion.getPrefersReducedMotion()).toBe(false);

    const changes: boolean[] = [];
    const unsubscribe = motion.subscribePrefersReducedMotion((reduced) => {
      motion.syncReducedMotionAttribute(reduced);
      changes.push(reduced);
    });

    expect(document.documentElement.dataset.reducedMotion).toBe("false");
    expect(mm.listenerCount()).toBe(1);

    mm.setMatches(true);
    expect(document.documentElement.dataset.reducedMotion).toBe("true");
    expect(changes).toEqual([true]);

    mm.setMatches(false);
    expect(document.documentElement.dataset.reducedMotion).toBe("false");
    expect(changes).toEqual([true, false]);

    unsubscribe();
    expect(mm.listenerCount()).toBe(0);
  });

  it("manages entering -> entered -> exiting -> unmounted phases and cancels exit on rapid reopen", () => {
    const mm = createMatchMediaController(false);
    window.matchMedia = vi.fn(() => mm.mql);

    const { result, rerender } = renderHook(
      ({ open }: { open: boolean }) => motion.useAnimatedPresence(open, 120),
      { initialProps: { open: false } },
    );

    expect(result.current).toEqual({
      mounted: false,
      phase: "unmounted",
      reducedMotion: false,
    });

    // Open -> entering -> entered (after double rAF)
    rerender({ open: true });
    expect(result.current.mounted).toBe(true);
    expect(result.current.phase).toBe("entering");

    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(result.current.phase).toBe("entered");

    // Close -> exiting (still mounted), then unmounted after 120ms
    rerender({ open: false });
    expect(result.current.mounted).toBe(true);
    expect(result.current.phase).toBe("exiting");

    act(() => {
      vi.advanceTimersByTime(60);
    });
    // Rapid reopen while exiting cancels exit timer & restores entered immediately
    rerender({ open: true });
    expect(result.current.mounted).toBe(true);
    expect(result.current.phase).toBe("entered");

    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(result.current.mounted).toBe(true);
    expect(result.current.phase).toBe("entered");

    // Now close completely
    rerender({ open: false });
    expect(result.current.phase).toBe("exiting");
    act(() => {
      vi.advanceTimersByTime(120);
    });
    expect(result.current).toEqual({
      mounted: false,
      phase: "unmounted",
      reducedMotion: false,
    });
  });

  it("enters and unmounts immediately without exit delay when prefers-reduced-motion is reduce", () => {
    const mm = createMatchMediaController(true);
    window.matchMedia = vi.fn(() => mm.mql);

    const { result, rerender } = renderHook(
      ({ open }: { open: boolean }) => motion.useAnimatedPresence(open, 260),
      { initialProps: { open: false } },
    );

    expect(result.current).toEqual({
      mounted: false,
      phase: "unmounted",
      reducedMotion: true,
    });

    rerender({ open: true });
    expect(result.current).toEqual({
      mounted: true,
      phase: "entered",
      reducedMotion: true,
    });

    rerender({ open: false });
    expect(result.current).toEqual({
      mounted: false,
      phase: "unmounted",
      reducedMotion: true,
    });
  });

  it("reaches entered phase via bounded safety timer when requestAnimationFrame never fires", () => {
    const mm = createMatchMediaController(false);
    window.matchMedia = vi.fn(() => mm.mql);
    const origRaf = window.requestAnimationFrame;
    const origCancel = window.cancelAnimationFrame;
    window.requestAnimationFrame = vi.fn(() => 1);
    window.cancelAnimationFrame = vi.fn();
    try {
      const { result, rerender } = renderHook(
        ({ open }: { open: boolean }) => motion.useAnimatedPresence(open, 260),
        { initialProps: { open: false } },
      );
      rerender({ open: true });
      expect(result.current.phase).toBe("entering");
      act(() => {
        vi.advanceTimersByTime(80);
      });
      expect(result.current.phase).toBe("entered");
    } finally {
      window.requestAnimationFrame = origRaf;
      window.cancelAnimationFrame = origCancel;
    }
  });
});

describe("3. App Motion Integration (Sidebar, Drawers, Views, Mobile Sheet & Reduced Motion)", () => {
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    window.localStorage.clear();
    delete document.documentElement.dataset.reducedMotion;
    Element.prototype.scrollIntoView = vi.fn();
    MockWebSocket.instances = [];
    vi.stubGlobal("WebSocket", MockWebSocket as unknown as typeof WebSocket);
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("toggles desktop left sidebar collapse/expand via button & Cmd/Ctrl+B, animates accordion & popover", async () => {
    const mm = createMatchMediaController(false);
    window.matchMedia = vi.fn(() => mm.mql);
    installMinimalFetchMock();
    const user = userEvent.setup();
    render(<App />);

    const sidebar = await screen.findByTestId("desktop-sidebar");
    expect(sidebar).toHaveAttribute("data-collapsed", "false");
    expect(sidebar).toHaveAttribute("data-v5-sidebar", "true");
    const col1 = await screen.findByTestId("primary-icon-rail");
    const col2 = await screen.findByTestId("col2-domain-host");
    expect(col1.style.getPropertyValue("--gs-v5-col1-w")).toBe("52px");
    expect(col2.style.getPropertyValue("--gs-v5-col2-w")).toBe("260px");
    expect(document.documentElement.dataset.reducedMotion).toBe("false");

    // Popover opens with data-motion-state and stays mounted across Col 2 collapse (Col 1 stays pinned)
    await user.click(screen.getByTestId("account-menu-trigger"));
    const popover = await screen.findByTestId("account-menu-popover");
    await waitFor(() => {
      expect(popover).toHaveAttribute("data-motion-state", "entered");
    });

    // Cmd/Ctrl+B collapses Col 2
    fireEvent.keyDown(window, { key: "b", ctrlKey: true });
    expect(sidebar).toHaveAttribute("data-collapsed", "true");
    expect(screen.queryByTestId("col2-domain-host")).toBeNull();

    // Cmd/Ctrl+B restores Col 2
    fireEvent.keyDown(window, { key: "b", ctrlKey: true });
    expect(sidebar).toHaveAttribute("data-collapsed", "false");
    expect(await screen.findByTestId("col2-domain-host")).toBeInTheDocument();

    // Project switcher switches cleanly to proj-frosttd and renders board header
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-item-proj-frosttd"));
    expect(await screen.findByTestId("board-page-header")).toBeInTheDocument();
  });

  it("animates right docked execution drawer, sliding tab thumb, main view stage, mobile segmented thumb & mobile project sheet", async () => {
    window.localStorage.setItem("gamestudio_v3_startup", "last_location");
    window.localStorage.setItem("gamestudio_selected_project_id", "proj-frosttd");
    window.localStorage.setItem("gamestudio_active_tab", "chat");
    window.localStorage.setItem("gamestudio_project_view", "chat");
    const mm = createMatchMediaController(false);
    window.matchMedia = vi.fn(() => mm.mql);
    installMinimalFetchMock();
    const user = userEvent.setup();
    render(<App />);

    const stage = await screen.findByTestId("main-view-stage");
    expect(stage.className).toContain("gs-view-enter");
    expect(stage).toHaveAttribute("data-view-key", "chat");
    await screen.findByTestId("project-dispatcher-chat-view");

    // Open docked right execution drawer via header tool button
    await user.click(await screen.findByTestId("header-tool-dock-toggle"));
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    expect(drawer).toHaveAttribute("data-docked", "true");
    expect(drawer).toHaveAttribute("data-resizing", "false");
    await waitFor(() => {
      expect(drawer).toHaveAttribute("data-motion-state", "entered");
    });

    // RightDock opens cleanly on demand (empty state quick-open -> add trace tab)
    expect(within(drawer).getByTestId("right-dock-tab-bar")).toBeInTheDocument();
    await user.click(await screen.findByTestId("header-tool-add-pane"));
    await user.click(await screen.findByTestId("utility-menu-trace"));
    const tabBar = within(drawer).getByTestId("right-dock-tab-bar");
    expect(within(tabBar).getAllByRole("tab").length).toBeGreaterThanOrEqual(1);
    await user.click(within(drawer).getByTestId("right-dock-more-menu-trigger"));
    expect(await screen.findByRole("menuitem", { name: /关闭全部标签/ })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menuitem", { name: /关闭全部标签/ })).toBeNull());
    expect(within(tabBar).getAllByRole("tab").length).toBeGreaterThanOrEqual(1);

    // Close drawer via Ctrl+. (single toggle from any tab) -> exits then unmounts
    fireEvent.keyDown(window, { key: ".", ctrlKey: true });
    expect(drawer).toHaveAttribute("data-motion-state", "exiting");
    await waitFor(() => {
      expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();
    });

    // Main view stage updates key on tab switch
    // Switch to global overview via top-left All Projects scope switcher + Board and filter needs_you in-place
    await user.click(screen.getByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-all-projects"));
    await user.click(screen.getByTestId("project-view-tab-board"));
    const needsYouTab = await screen.findByTestId("global-filter-tab-needs_you");
    await user.click(needsYouTab);
    expect(needsYouTab).toHaveAttribute("data-active", "true");

    // Zero legacy mobile bottom nav; mobile left nav drawer mount & animated unmount
    expect(screen.queryByTestId("mobile-bottom-nav")).toBeNull();

    const origWidth = window.innerWidth;
    try {
      act(() => {
        Object.defineProperty(window, "innerWidth", {
          configurable: true,
          writable: true,
          value: 390,
        });
        window.dispatchEvent(new Event("resize"));
      });
      await user.click(await screen.findByTestId("mobile-project-pill"));
      const navDrawer = await screen.findByTestId("mobile-project-sheet");
      const scrim = screen.getByTestId("mobile-project-sheet-scrim");
      await waitFor(() => {
        expect(navDrawer).toHaveAttribute("data-motion-state", "entered");
        expect(scrim).toHaveAttribute("data-motion-state", "entered");
      });

      await user.click(scrim);
      expect(navDrawer).toHaveAttribute("data-motion-state", "exiting");
      await waitFor(() => {
        expect(screen.queryByTestId("mobile-project-sheet")).toBeNull();
      });
    } finally {
      act(() => {
        Object.defineProperty(window, "innerWidth", {
          configurable: true,
          writable: true,
          value: origWidth,
        });
        window.dispatchEvent(new Event("resize"));
      });
    }
  });

  it("unmounts drawer and mobile nav drawer synchronously with 0ms delay when prefers-reduced-motion is reduce", async () => {
    const mm = createMatchMediaController(true);
    window.matchMedia = vi.fn(() => mm.mql);
    installMinimalFetchMock();
    const user = userEvent.setup();
    render(<App />);

    await screen.findByTestId("desktop-sidebar");
    expect(document.documentElement.dataset.reducedMotion).toBe("true");

    // Open & immediately unmount drawer via Ctrl+. shortcut
    fireEvent.keyDown(window, { key: ".", ctrlKey: true });
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    expect(drawer).toHaveAttribute("data-motion-state", "entered");
    fireEvent.keyDown(window, { key: ".", ctrlKey: true });
    expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();

    // Open & immediately unmount mobile nav drawer
    const origWidth = window.innerWidth;
    try {
      act(() => {
        Object.defineProperty(window, "innerWidth", {
          configurable: true,
          writable: true,
          value: 390,
        });
        window.dispatchEvent(new Event("resize"));
      });
      await user.click(await screen.findByTestId("mobile-project-pill"));
      const navDrawer = await screen.findByTestId("mobile-project-sheet");
      expect(navDrawer).toHaveAttribute("data-motion-state", "entered");
      await user.click(screen.getByTestId("mobile-project-sheet-scrim"));
      expect(screen.queryByTestId("mobile-project-sheet")).toBeNull();
    } finally {
      act(() => {
        Object.defineProperty(window, "innerWidth", {
          configurable: true,
          writable: true,
          value: origWidth,
        });
        window.dispatchEvent(new Event("resize"));
      });
    }
  });
});
