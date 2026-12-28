import fs from "node:fs";
import path from "node:path";
import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  readPersistedSpatialLayoutV5,
  SPATIAL_LAYOUT_V5_STORAGE_KEY,
} from "../src/lib/spatial-layout-v5";

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  readyState = 1;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;

  constructor(public readonly url: string) {
    MockWebSocket.instances.push(this);
    queueMicrotask(() => {
      this.onopen?.(new Event("open"));
    });
  }

  emitJson(payload: unknown): void {
    this.onmessage?.(
      new MessageEvent("message", { data: JSON.stringify(payload) }),
    );
  }

  send(): void {}
  close(): void {
    this.readyState = 3;
  }
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function installBaseFetchMock() {
  const requestedUrls: string[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    requestedUrls.push(url);
    if (url.includes("/api/auth/me")) {
      return jsonResponse({
        user: {
          id: "u-w2",
          username: "admin",
          displayName: "Admin",
          role: "admin",
          isActive: true,
          mustChangePassword: false,
          allProjects: true,
          permissions: [],
          projectAccess: [],
          createdAt: 1,
          updatedAt: 1,
        },
        producerMemberId: "m-w2",
        memberId: "m-w2",
      });
    }
    if (url.includes("/api/dispatch/overview")) {
      return jsonResponse({
        projects: [],
        pendingDecisions: [],
        activeWorkersTotal: 0,
      });
    }
    if (url.includes("/api/dispatch/runtime/status")) {
      return jsonResponse({
        status: { online: true, providers: [], checkedAt: 1000 },
      });
    }
    if (url.includes("/api/dispatch/settings")) {
      return jsonResponse({ settings: { activeAgent: "codex" } });
    }
    if (url.includes("/api/dispatch/subscription-usage")) {
      return jsonResponse({ usage: { checkedAt: 1000, providers: [] } });
    }
    if (url.includes("/api/projects")) {
      return jsonResponse({
        projects: [
          {
            id: "p-1",
            slug: "p-1",
            name: "Project One",
            engineType: "web",
            status: "active",
            createdAt: 1,
            updatedAt: 1,
          },
        ],
      });
    }
    if (url.includes("/api/inbox")) {
      return jsonResponse({ blockers: [], gates: [] });
    }
    if (url.includes("/api/plugins")) {
      return jsonResponse({ plugins: [] });
    }
    if (url.includes("/api/studio/overview")) {
      return jsonResponse({
        filter: "all",
        totals: { projects: 1, running: 0, needsYou: 0, blocked: 0 },
        projects: [],
        needsYouWorkItems: [],
      });
    }
    if (url.includes("/api/healthz") || url.includes("/healthz")) {
      return jsonResponse({ status: "ok", serverVersion: "0.8.1" });
    }
    return jsonResponse({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, requestedUrls };
}

describe("Wave 2-1: Invalidation Bus, Store Slicing & RailDomainRegistry", () => {
  beforeEach(() => {
    MockWebSocket.instances = [];
    vi.stubGlobal("WebSocket", MockWebSocket as unknown as typeof WebSocket);
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("1. isolates invalidation-bus subscriptions per (domain, scopeKey) with structural sharing and typed window events", async () => {
    const busMod = await import("../src/lib/query/invalidation-bus");
    const bus = busMod.createInvalidationBus();
    const initialSnap = bus.getSnapshot();

    let p1Renders = 0;
    let p2Renders = 0;
    let msgRenders = 0;
    let p1Val = 0;

    function Probe() {
      p1Val = busMod.useInvalidationVersion("work_items", "p-1", bus);
      p1Renders += 1;
      return <div data-testid="p1">{p1Val}</div>;
    }
    function ProbeP2() {
      const v = busMod.useInvalidationVersion("work_items", "p-2", bus);
      p2Renders += 1;
      return <div data-testid="p2">{v}</div>;
    }
    function ProbeMsg() {
      const v = busMod.useInvalidationVersion("org_messages", "p-1", bus);
      msgRenders += 1;
      return <div data-testid="msg">{v}</div>;
    }

    render(
      <>
        <Probe />
        <ProbeP2 />
        <ProbeMsg />
      </>,
    );
    expect(p1Renders).toBe(1);
    expect(p2Renders).toBe(1);
    expect(msgRenders).toBe(1);

    act(() => {
      bus.invalidate("work_items", "p-1");
    });

    expect(p1Val).toBe(1);
    expect(p1Renders).toBe(2);
    expect(p2Renders).toBe(1);
    expect(msgRenders).toBe(1);

    const afterWorkItemSnap = bus.getSnapshot();
    expect(afterWorkItemSnap.workItemsVersionByProject).not.toBe(
      initialSnap.workItemsVersionByProject,
    );
    expect(afterWorkItemSnap.orgMessagesVersionByProject).toBe(
      initialSnap.orgMessagesVersionByProject,
    );
    expect(afterWorkItemSnap.orgMembersVersionByProject).toBe(
      initialSnap.orgMembersVersionByProject,
    );

    let globalNotifs = 0;
    const unsub = bus.subscribe(() => {
      globalNotifs += 1;
    });
    act(() => {
      bus.invalidateMany([
        { domain: "org_members", scopeKey: "p-1" },
        { domain: "task_details", scopeKey: "t-1" },
        { domain: "global_board" },
        { domain: "global_dispatch" },
        { domain: "org_inbox" },
        { domain: "org_turns", scopeKey: "p-1" },
        { domain: "dispatch", scopeKey: "p-1" },
      ]);
    });
    unsub();
    expect(globalNotifs).toBe(1);
    const snap = bus.getSnapshot();
    expect(snap.orgMembersVersionByProject["p-1"]).toBe(1);
    expect(snap.taskDetailsVersion).toBe(1);
    expect(snap.taskVersionById["t-1"]).toBe(1);
    expect(snap.globalBoardVersion).toBe(1);
    expect(snap.globalDispatchVersion).toBe(1);
    expect(snap.orgInboxVersion).toBe(1);
    expect(snap.orgTurnsVersionByProject["p-1"]).toBe(1);
    expect(snap.dispatchVersionByProject["p-1"]).toBe(1);

    const received: boolean[] = [];
    const unsubWin = busMod.subscribeStudioWindowEvent(
      "gs:mobile-comm-detail-change",
      (detail) => {
        received.push(Boolean(detail?.inDetail));
      },
    );
    busMod.emitStudioWindowEvent("gs:mobile-comm-detail-change", {
      inDetail: true,
    });
    unsubWin();
    busMod.emitStudioWindowEvent("gs:mobile-comm-detail-change", {
      inDetail: false,
    });
    expect(received).toEqual([true]);

    bus.reset();
    expect(bus.getSnapshot().globalBoardVersion).toBe(0);
    expect(bus.getSnapshot().workItemsVersionByProject).toEqual({});
  });

  it("2. enforces locked 7-domain RailDomainRegistry, mobile partition, GLOBAL_TEAM_TOOLS, and scope-preserving navigation", async () => {
    const reg = await import("../src/lib/domains/domain-registry");
    const list = reg.defaultRailDomainRegistry.list();
    expect(list.map((d) => d.id)).toEqual([
      "inbox",
      "comm",
      "tasks",
      "board",
      "docs",
      "team",
      "preview",
    ]);
    expect(list.map((d) => d.shortcutKey)).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
      "7",
    ]);
    for (const d of list) {
      expect(d.supportsAllProjectsScope).toBe(true);
      expect(d.label).toBeTruthy();
      expect(d.tooltip).toBeTruthy();
      expect(d.icon).toBeTruthy();
      expect(d.railTestId).toBeTruthy();
    }

    const mobilePrimary = reg.defaultRailDomainRegistry
      .getMobilePrimaryDomains()
      .map((d) => d.id);
    const mobileMore = reg.defaultRailDomainRegistry
      .getMobileMoreProjectDomains()
      .map((d) => d.id);
    expect(mobilePrimary).toEqual(["inbox", "comm", "tasks", "preview"]);
    expect(mobileMore).toEqual(["board", "docs", "team"]);
    expect(new Set([...mobilePrimary, ...mobileMore]).size).toBe(7);

    expect(reg.GLOBAL_TEAM_TOOLS.map((t) => t.id)).toEqual([
      "member_templates",
      "capabilities",
      "workflows",
      "nodes",
      "users",
    ]);
    expect(reg.getVisibleGlobalTeamTools(false).map((t) => t.id)).toEqual([
      "member_templates",
      "capabilities",
      "workflows",
      "nodes",
    ]);
    expect(reg.getVisibleGlobalTeamTools(true)).toHaveLength(5);
    expect(reg.resolveActiveGlobalTeamTool("users", false)).toBe(
      "member_templates",
    );
    expect(reg.resolveActiveGlobalTeamTool("workflows", false)).toBe("workflows");

    expect(
      reg.isFullWidthNoCol2Route({
        creatorStudioOpen: false,
        activeTab: "chat",
        isAllScope: false,
        activeDomain: "board",
      }),
    ).toBe(true);
    expect(
      reg.isFullWidthNoCol2Route({
        creatorStudioOpen: false,
        activeTab: "global_board",
        isAllScope: true,
        activeDomain: "board",
      }),
    ).toBe(false);
    expect(
      reg.isFullWidthNoCol2Route({
        creatorStudioOpen: true,
        activeTab: "chat",
        isAllScope: true,
        activeDomain: "comm",
      }),
    ).toBe(true);
    expect(
      reg.isFullWidthNoCol2Route({
        creatorStudioOpen: false,
        activeTab: "studio",
        isAllScope: false,
        activeDomain: "studio",
      }),
    ).toBe(true);

    const calls: string[] = [];
    const navCtx = {
      isAllScope: true,
      projectId: "p-1",
      allProjectsTeamSubView: "workflows" as const,
      ensureAllProjectsScope: () => calls.push("ensureAll"),
      setActiveTab: (tab: string) => calls.push(`tab:${tab}`),
      setActiveDomain: (domain: string) => calls.push(`domain:${domain}`),
      openSettings: () => calls.push("settings"),
      openProjectView: (pid: string, mode: string) =>
        calls.push(`proj:${pid}:${mode}`),
      enterProjectTasks: (pid: string) => calls.push(`tasks:${pid}`),
      enterProjectBoard: (pid: string) => calls.push(`board:${pid}`),
      enterProjectComm: (pid: string) => calls.push(`comm:${pid}`),
    };
    reg.navigateToRailDomain("comm", navCtx);
    reg.navigateToRailDomain("board", navCtx);
    reg.navigateToRailDomain("team", navCtx);
    expect(calls).toEqual(["tab:global_chat", "tab:global_board", "tab:workflows"]);

    calls.length = 0;
    reg.navigateToRailDomain("preview", { ...navCtx, isAllScope: false });
    reg.navigateToRailDomain("tasks", { ...navCtx, isAllScope: false });
    expect(calls).toEqual(["proj:p-1:preview", "tasks:p-1"]);
  });

  it("3. isolates navigation slice and WorkspaceV3Provider from ThemeLayout and Connection render storms", async () => {
    installBaseFetchMock();
    const storeMod = await import("../src/lib/store");
    const v3Mod = await import("../src/lib/v3/workspace-context");

    let navRenders = 0;
    let v3Renders = 0;
    let toggleThemeRef: (() => void) | null = null;
    let setCol2WidthRef: ((w: number) => void) | null = null;
    let activeTabVal = "";
    let v3ValueRef: Record<string, unknown> | null = null;

    function ThemeDriver() {
      const themeLayout = storeMod.useStudioThemeLayout();
      toggleThemeRef = themeLayout.toggleTheme;
      setCol2WidthRef = themeLayout.setCol2Width;
      return <div data-testid="theme">{themeLayout.theme}</div>;
    }

    function NavProbe() {
      const nav = storeMod.useStudioNavigation();
      navRenders += 1;
      activeTabVal = nav.activeTab;
      return <div data-testid="nav">{activeTabVal}</div>;
    }

    function V3Probe() {
      const v3 = v3Mod.useWorkspaceV3();
      v3Renders += 1;
      v3ValueRef = v3 as unknown as Record<string, unknown>;
      return <div data-testid="v3">{v3.activeDomain}</div>;
    }

    render(
      <storeMod.StudioProvider>
        <v3Mod.WorkspaceV3Provider>
          <ThemeDriver />
          <NavProbe />
          <V3Probe />
        </v3Mod.WorkspaceV3Provider>
      </storeMod.StudioProvider>,
    );

    await waitFor(() => {
      expect(MockWebSocket.instances.length).toBeGreaterThan(0);
    });
    await waitFor(() => {
      expect(v3ValueRef).not.toBeNull();
    });

    // Wait for initial bootstrap effects to settle before snapshotting render counts
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const baselineNav = navRenders;
    const baselineV3 = v3Renders;

    act(() => {
      toggleThemeRef?.();
      setCol2WidthRef?.(280);
    });

    expect(navRenders).toBe(baselineNav);
    expect(v3Renders).toBe(baselineV3);

    act(() => {
      MockWebSocket.instances[0]?.emitJson({
        type: "worker.stream",
        projectId: "p-1",
        ticketId: "t-storm",
        entry: {
          id: "e-1",
          kind: "assistant_message",
          subject: "assistant_message",
          body: "streaming chunk",
          ts: Date.now(),
        },
        ts: Date.now(),
      });
    });

    expect(navRenders).toBe(baselineNav);
    expect(v3Renders).toBe(baselineV3);

    expect("docsSegment" in (v3ValueRef ?? {})).toBe(false);
    expect("setDocsSegment" in (v3ValueRef ?? {})).toBe(false);
  });

  it("4. supports legacy standalone StudioContext.Provider with all 6 slice fallback hooks", async () => {
    const storeMod = await import("../src/lib/store");
    const mockStudio = {
      authStatus: "authenticated",
      user: {
        id: "u1",
        username: "tester",
        displayName: "Tester",
        role: "admin",
        isActive: true,
        mustChangePassword: false,
        allProjects: true,
        permissions: [],
        projectAccess: [],
        createdAt: 1,
        updatedAt: 1,
      },
      wsStatus: "connected",
      theme: "light",
      activeTab: "global_board",
      projects: [],
      rightDockOpen: false,
      rightDockTabs: [],
    } as unknown as import("../src/lib/store").StudioContextValue;

    function CompatProbe() {
      const auth = storeMod.useOptionalStudioAuth();
      const conn = storeMod.useOptionalStudioConnection();
      const theme = storeMod.useOptionalStudioThemeLayout();
      const nav = storeMod.useOptionalStudioNavigation();
      const data = storeMod.useOptionalStudioDataCaches();
      const dock = storeMod.useOptionalStudioRightDock();
      return (
        <div data-testid="compat">
          {auth?.authStatus}|{conn?.wsStatus}|{theme?.theme}|{nav?.activeTab}|
          {String(data?.projects.length)}|{String(dock?.rightDockOpen)}
        </div>
      );
    }

    render(
      <storeMod.StudioContext.Provider value={mockStudio}>
        <CompatProbe />
      </storeMod.StudioContext.Provider>,
    );
    expect(screen.getByTestId("compat")).toHaveTextContent(
      "authenticated|connected|light|global_board|0|false",
    );
  });

  it("5. eliminates discussions and orgFeatureFlags network fetches, removes Col2Restore shells, decouples workspace-context, and keeps R5 col2Collapsed migration guard", async () => {
    const { requestedUrls } = installBaseFetchMock();
    const storeMod = await import("../src/lib/store");

    render(
      <storeMod.StudioProvider>
        <div data-testid="mounted" />
      </storeMod.StudioProvider>,
    );

    await waitFor(() => {
      expect(MockWebSocket.instances.length).toBeGreaterThan(0);
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(requestedUrls.some((u) => u.includes("/api/discussions"))).toBe(false);
    expect(
      requestedUrls.some((u) => u.includes("/api/org/feature-flags")),
    ).toBe(false);

    // Dead discussion WS events must not trigger /api/discussions fetches
    act(() => {
      MockWebSocket.instances[0]?.emitJson({
        type: "discussion.updated",
        discussionId: "disc-1",
        activeRunId: null,
        ts: Date.now(),
      });
    });
    expect(requestedUrls.some((u) => u.includes("/api/discussions"))).toBe(false);

    // Col2Restore shells must be gone
    const col2Mod = await import(
      "../src/components/v3/shell/Col2DomainHost"
    );
    expect("Col2RestoreTrigger" in col2Mod).toBe(false);
    expect("Col2RestoreSlotProvider" in col2Mod).toBe(false);
    expect("Col2RestoreFallbackMarker" in col2Mod).toBe(false);

    // workspace-context must NOT import StudioContext from ../store
    const wsCtxSrc = fs.readFileSync(
      path.resolve(__dirname, "../src/lib/v3/workspace-context.tsx"),
      "utf8",
    );
    expect(wsCtxSrc).not.toMatch(/from\s+["']\.\.\/store["']/);
    expect(wsCtxSrc).not.toContain("StudioContext");

    // R5 migration guard in spatial-layout-v5.ts must stay intact
    const mem = new Map<string, string>();
    mem.set(
      SPATIAL_LAYOUT_V5_STORAGE_KEY,
      JSON.stringify({
        col2Collapsed: true,
        col2UserPrefOpen: false,
        col2DesiredWidth: 280,
      }),
    );
    const restored = readPersistedSpatialLayoutV5({
      getItem: (k: string) => mem.get(k) ?? null,
    });
    expect(restored.col2Open).toBe(true);
    expect(restored.col2UserPrefOpen).toBe(true);
    expect(restored.col2DesiredWidth).toBe(280);
  });
});
