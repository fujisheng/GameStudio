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

  it("uses v3 default widths (268 / 382) and protects main canvas width on narrow viewports with fixed chrome", () => {
    expect(DESKTOP_PROJECT_RAIL_WIDTH).toBe(56);
    expect(DESKTOP_UTILITY_RAIL_WIDTH).toBe(40);
    expect(DESKTOP_FIXED_CHROME_WIDTH).toBe(96);
    expect(DEFAULT_LEFT_SIDEBAR_WIDTH).toBe(268);
    expect(DEFAULT_RIGHT_PANEL_WIDTH).toBe(382);

    const desk1440 = resolveEffectivePanelWidths({
      viewportWidth: 1440,
      leftDesiredWidth: DEFAULT_LEFT_SIDEBAR_WIDTH,
      leftCollapsed: false,
      rightDesiredWidth: DEFAULT_RIGHT_PANEL_WIDTH,
      rightOpen: true,
      fixedChromeWidth: DESKTOP_FIXED_CHROME_WIDTH,
    });
    expect(desk1440.leftWidth).toBe(268);
    expect(desk1440.rightWidth).toBe(382);
    expect(desk1440.mainWidth).toBe(1440 - 96 - 268 - 382);

    for (const vw of [1024, 1200, 1279]) {
      const narrow = resolveEffectivePanelWidths({
        viewportWidth: vw,
        leftDesiredWidth: 268,
        leftCollapsed: false,
        rightDesiredWidth: 680,
        rightOpen: true,
        fixedChromeWidth: DESKTOP_FIXED_CHROME_WIDTH,
      });
      expect(narrow.mainWidth).toBeGreaterThanOrEqual(MIN_MAIN_CANVAS_WIDTH);
      expect(narrow.rightWidth).toBeGreaterThanOrEqual(340);
      expect(narrow.rightWidth).toBeLessThanOrEqual(680);
      expect(56 + narrow.leftWidth + narrow.mainWidth + narrow.rightWidth + 40).toBe(vw);
    }
  });

  it("renders v3 desktop shell landmarks, equal P-B switcher, account popover, quota entry, and no legacy '团队与机器人' text", async () => {
    window.localStorage.setItem("gamestudio_selected_project_id", TEST_PROJECT.id);
    installFetch();
    render(
      <ToastProvider>
        <App />
      </ToastProvider>,
    );

    expect(await screen.findByTestId("app-shell-root")).toBeInTheDocument();
    const titlebar = await screen.findByTestId("titlebar");
    expect(titlebar.className).toContain("h-8");

    const rail = await screen.findByTestId("project-rail");
    expect(rail.className).toContain("w-[56px]");

    const sidebar = await screen.findByTestId("desktop-sidebar");
    expect(sidebar.style.getPropertyValue("--gs-left-sidebar-w")).toBe("268px");

    const switcher = await screen.findByTestId("workspace-mode-switcher");
    expect(switcher.className).toContain("h-[30px]");
    expect(switcher.style.gridTemplateColumns).toBe("repeat(2, minmax(0, 1fr))");
    const tabs = within(switcher).getAllByRole("tab");
    expect(tabs).toHaveLength(2);
    expect(tabs[0]).toHaveAttribute("data-segment-equal", "true");
    expect(tabs[1]).toHaveAttribute("data-segment-equal", "true");

    expect(screen.getByTestId("workspace-outlet")).toBeInTheDocument();

    const utilityRail = screen.getByTestId("right-dock-utility-rail");
    expect(utilityRail.className).toContain("w-10");

    const statusBar = screen.getByTestId("bottom-status-bar");
    expect(statusBar.className).toContain("lg:h-[26px]");
    expect(within(statusBar).getByTestId("subscription-quota-trigger")).toBeInTheDocument();

    // Account menu lives inside ProjectRail and opens account-menu-popover
    const accountTrigger = within(rail).getByTestId("account-menu-trigger");
    fireEvent.click(accountTrigger);
    expect(await screen.findByTestId("account-menu-popover")).toBeInTheDocument();

    // Switch P-B mode: remember last board subview (reports) -> switch to comm -> switch back -> restores reports
    fireEvent.click(await screen.findByTestId("project-view-tab-reports"));
    await waitFor(() => {
      expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    });
    fireEvent.click(tabs[1]!);
    await waitFor(() => {
      expect(tabs[1]).toHaveAttribute("aria-selected", "true");
    });
    fireEvent.click(tabs[0]!);
    await waitFor(() => {
      expect(tabs[0]).toHaveAttribute("aria-selected", "true");
      expect(screen.getByTestId("project-view-tab-reports")).toHaveAttribute("data-active", "true");
    });

    expect(document.body.textContent).not.toContain("团队与机器人");
  });
});
