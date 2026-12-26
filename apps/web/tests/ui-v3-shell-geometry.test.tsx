import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, User } from "@gamestudio/protocol";
import { App } from "../src/App";
import { ToastProvider } from "../src/components/ui/Toast";
import {
  DEFAULT_LEFT_SIDEBAR_WIDTH,
  DEFAULT_RIGHT_PANEL_WIDTH,
  DESKTOP_FIXED_CHROME_WIDTH,
  DESKTOP_PROJECT_RAIL_WIDTH,
  DESKTOP_UTILITY_RAIL_WIDTH,
  MIN_MAIN_CANVAS_WIDTH,
  resolveEffectivePanelWidths,
} from "../src/lib/panel-layout";

const NOW = 1_766_500_000_000;

const TEST_USER: User = {
  id: "u-v3",
  username: "admin",
  displayName: "制作人",
  role: "admin",
  permissions: [],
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
    const pathname = new URL(rawUrl, "http://127.0.0.1:3900").pathname;
    if (pathname === "/api/auth/me") return jsonResponse({ user: TEST_USER, producerMemberId: "m-1" });
    if (pathname === "/healthz") return jsonResponse({ status: "ok", serverVersion: "0.7.0" });
    if (pathname === "/api/projects") return jsonResponse({ projects: [TEST_PROJECT] });
    if (pathname === "/api/studio/overview") {
      return jsonResponse({
        generatedAt: NOW,
        filter: "all",
        totals: {
          totalProjects: 1,
          activeProjects: 1,
          attentionProjects: 0,
          runningProjects: 0,
          runningAgents: 0,
          needsYou: 0,
          todaySpendUsd: null,
          budgetRemainingPct: null,
        },
        projects: [],
        needsYouWorkItems: [],
      });
    }
    if (pathname === "/api/dispatch/overview") return jsonResponse({ projects: [], pendingDecisions: [] });
    if (pathname === "/api/org/inbox") {
      return jsonResponse({
        memberId: "m-1",
        needsYouItems: [],
        assignedToMeItems: [],
        ownedByMeItems: [],
        unclaimedItems: [],
        unreadDecisions: 0,
        deliveries: [],
        directorDigests: [],
        pendingMemberProposals: [],
      });
    }
    if (pathname.endsWith("/org/members")) return jsonResponse({ members: [] });
    if (pathname.endsWith("/work-items")) return jsonResponse({ items: [] });
    if (pathname.endsWith("/dispatch")) {
      return jsonResponse({
        thread: {
          projectId: TEST_PROJECT.id,
          status: "idle",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          activeGoal: "",
          latestDigest: "",
          lastError: null,
          createdAt: NOW,
          updatedAt: NOW,
        },
        messages: [],
        jobs: [],
        messagePagination: { totalCount: 0, hasMoreOlder: false, hasMoreNewer: false, oldestCursor: null, newestCursor: null },
      });
    }
    return jsonResponse({ blockers: [], gates: [], chats: [], runners: [], locks: [], waitQueue: [], tokens: [], skills: [], roles: [], members: [], templates: [], runs: [], discussions: [], users: [], plugins: [] });
  });
}

describe("UI v3 shell geometry", () => {
  const originalWs = globalThis.WebSocket;
  const originalWidth = window.innerWidth;

  beforeEach(() => {
    window.localStorage.clear();
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1440 });
    globalThis.WebSocket = QuietWebSocket as unknown as typeof WebSocket;
  });

  afterEach(() => {
    globalThis.WebSocket = originalWs;
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: originalWidth });
    vi.restoreAllMocks();
  });

  it("uses 3+1 default widths (260 / 400) and protects main canvas width on narrow viewports with zero fixed rails", () => {
    expect(DESKTOP_PROJECT_RAIL_WIDTH).toBe(0);
    expect(DESKTOP_UTILITY_RAIL_WIDTH).toBe(0);
    expect(DESKTOP_FIXED_CHROME_WIDTH).toBe(0);
    expect(DEFAULT_LEFT_SIDEBAR_WIDTH).toBe(260);
    expect(DEFAULT_RIGHT_PANEL_WIDTH).toBe(400);

    const desk1440 = resolveEffectivePanelWidths({
      viewportWidth: 1440,
      leftDesiredWidth: DEFAULT_LEFT_SIDEBAR_WIDTH,
      leftCollapsed: false,
      rightDesiredWidth: DEFAULT_RIGHT_PANEL_WIDTH,
      rightOpen: true,
      fixedChromeWidth: DESKTOP_FIXED_CHROME_WIDTH,
    });
    expect(desk1440.leftWidth).toBe(260);
    expect(desk1440.rightWidth).toBe(400);
    expect(desk1440.mainWidth).toBe(1440 - 260 - 400);

    for (const vw of [1024, 1200, 1279]) {
      const narrow = resolveEffectivePanelWidths({
        viewportWidth: vw,
        leftDesiredWidth: 260,
        leftCollapsed: false,
        rightDesiredWidth: 680,
        rightOpen: true,
        fixedChromeWidth: DESKTOP_FIXED_CHROME_WIDTH,
      });
      expect(narrow.mainWidth).toBeGreaterThanOrEqual(MIN_MAIN_CANVAS_WIDTH);
      expect(narrow.rightWidth).toBeGreaterThanOrEqual(320);
      expect(narrow.rightWidth).toBeLessThanOrEqual(680);
      expect(narrow.leftWidth + narrow.mainWidth + narrow.rightWidth).toBe(vw);
    }
  });

  it("renders 3+1 desktop shell landmarks (PrimaryIconRail + Col2DomainHost + AppShellCard), account popover with quota entry, and no legacy '团队与机器人' text", async () => {
    window.localStorage.setItem("gamestudio_selected_project_id", TEST_PROJECT.id);
    installFetch();
    render(
      <ToastProvider>
        <App />
      </ToastProvider>,
    );

    expect(await screen.findByTestId("app-shell-root")).toBeInTheDocument();
    expect(screen.queryByTestId("titlebar")).toBeNull();
    expect(screen.queryByTestId("project-rail")).toBeNull();
    expect(screen.queryByTestId("right-dock-utility-rail")).toBeNull();
    expect(screen.queryByTestId("bottom-status-bar")).toBeNull();
    expect(screen.queryByTestId("workspace-mode-switcher")).toBeNull();

    const sidebar = await screen.findByTestId("desktop-sidebar");
    expect(sidebar).toHaveAttribute("data-v5-sidebar", "true");
    const rail = screen.getByTestId("primary-icon-rail");
    expect(rail.style.getPropertyValue("--gs-v5-col1-w")).toBe("52px");
    const col2 = screen.getByTestId("col2-domain-host");
    expect(col2.style.getPropertyValue("--gs-v5-col2-w")).toBe("260px");

    expect(screen.getByTestId("app-shell-card")).toBeInTheDocument();
    expect(screen.getByTestId("project-switcher-trigger")).toHaveAttribute(
      "aria-label",
      `切换项目：${TEST_PROJECT.name}`,
    );
    expect(screen.getByTestId("workspace-outlet")).toBeInTheDocument();

    // Quota entry and account menu live inside Owner avatar popover on Col 1
    const accountTrigger = within(rail).getByTestId("account-menu-trigger");
    fireEvent.click(accountTrigger);
    const popover = await screen.findByTestId("account-menu-popover");
    expect(within(popover).getByTestId("subscription-quota-trigger")).toBeInTheDocument();

    // Switch between docs/reports and comm/supervisor cleanly
    fireEvent.click(within(rail).getByTestId("rail-nav-docs"));
    fireEvent.click(await screen.findByTestId("project-view-tab-reports"));
    await waitFor(() => {
      expect(screen.getByTestId("project-view-tab-reports")).toHaveAttribute("data-active", "true");
    });
    fireEvent.click(within(rail).getByTestId("rail-nav-comm"));
    fireEvent.click(await screen.findByTestId("v1-nav-supervisor"));
    await waitFor(() => {
      expect(screen.getByTestId("v1-nav-supervisor")).toHaveAttribute("data-active", "true");
    });
    fireEvent.click(within(rail).getByTestId("rail-nav-docs"));
    fireEvent.click(await screen.findByTestId("project-view-tab-reports"));
    await waitFor(() => {
      expect(screen.getByTestId("project-view-tab-reports")).toHaveAttribute("data-active", "true");
    });

    expect(document.body.textContent).not.toContain("团队与机器人");
  });
});
