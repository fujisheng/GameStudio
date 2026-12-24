import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Project, User } from "@gamestudio/protocol";
import { App } from "../src/App";
import {
  DEFAULT_LEFT_SIDEBAR_WIDTH,
  DEFAULT_RIGHT_PANEL_WIDTH,
  LEFT_SIDEBAR_WIDTH_STORAGE_KEY,
  MAX_LEFT_SIDEBAR_WIDTH,
  MAX_RIGHT_PANEL_WIDTH,
  MIN_LEFT_SIDEBAR_WIDTH,
  MIN_MAIN_CANVAS_WIDTH,
  MIN_RIGHT_PANEL_WIDTH,
  RIGHT_PANEL_WIDTH_STORAGE_KEY,
  clampLeftSidebarWidth,
  clampRightPanelWidth,
  resolveEffectivePanelWidths,
} from "../src/lib/panel-layout";

const WEB_ROOT = path.resolve(__dirname, "..");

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

function makeUser(): User {
  const now = 1_765_300_000_000;
  return {
    id: "user-admin",
    username: "admin",
    displayName: "制作人",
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
}

function makeProject(): Project {
  const now = 1_765_300_000_000;
  return {
    id: "proj-resize",
    slug: "resize-demo",
    name: "ResizeDemo",
    description: "左右侧栏拖拽调宽验收项目",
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
  };
}

function installResizeMockBackend() {
  const user = makeUser();
  const project = makeProject();
  const now = 1_765_300_000_000;

  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const rawUrl = typeof input === "string" ? input : input.toString();
    const url = new URL(rawUrl, "http://localhost");
    const p = url.pathname;

    if (p === "/api/auth/me") {
      return jsonResponse({ user, producerMemberId: "m-admin" });
    }
    if (p === "/api/projects") {
      return jsonResponse({ projects: [project] });
    }
    if (p === "/api/dispatch/overview") {
      return jsonResponse({
        projects: [
          {
            projectId: project.id,
            projectName: project.name,
            slug: project.slug,
            engineType: project.engineType,
            status: "idle",
            activeWorkersCount: 0,
            totalJobsCount: 1,
            doneJobsCount: 1,
            pendingDecisionCount: 0,
            activeGoal: project.description,
            latestDigest: "",
            repoPath: "/Volumes/FData/GameStudio",
            orcaEnvironment: "local",
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            updatedAt: now,
          },
        ],
        pendingDecisions: [],
        pendingEvolutionCount: 0,
        pendingEvolutions: [],
      });
    }
    if (p === `/api/projects/${project.id}/dispatch`) {
      return jsonResponse({
        thread: {
          projectId: project.id,
          orcaEnvironment: "local",
          orcaRepoId: null,
          orcaRepoPath: "/Volumes/FData/GameStudio",
          orcaRunId: null,
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          effectiveDispatcherAgent: "opencode2",
          effectiveDispatcherModel: null,
          effectiveDispatcherModelLabel: "默认模型",
          status: "idle",
          activeGoal: project.description,
          latestDigest: "",
          lastError: null,
          createdAt: now,
          updatedAt: now,
        },
        messages: [
          {
            id: "m-user-1",
            projectId: project.id,
            role: "user",
            kind: "text",
            contentMd: "验证左右两侧栏拖拽调宽",
            payload: {},
            status: "sent",
            decisionChoice: null,
            createdAt: now,
            resolvedAt: null,
          },
        ],
        jobs: [
          {
            id: "job-resize-1",
            projectId: project.id,
            dispatchMessageId: null,
            orcaDispatchId: null,
            roleLabel: "前端",
            taskTitle: "双侧栏拖拽调宽",
            agentId: "antigravity",
            modelId: "gemini-pro",
            effectiveModelLabel: "Gemini Pro",
            modelTier: "t2",
            worktreeMode: "serial_shared",
            skillIds: [],
            specMd: "支持左右栏拖拽调整宽度",
            dependsOnJobIds: [],
            attemptNo: 1,
            maxAutoHealRounds: 2,
            status: "done",
            lastError: null,
            resultSummary: "已完成实现",
            previewUrl: null,
            deliverables: [],
            createdAt: now,
            startedAt: now + 500,
            finishedAt: now + 2500,
            updatedAt: now + 2500,
          },
        ],
        skills: [],
      });
    }
    if (p === `/api/projects/${project.id}/scheduling/tickets`) {
      return jsonResponse({ tickets: [], mergeQueue: [] });
    }
    if (p === `/api/projects/${project.id}/knowledge`) {
      return jsonResponse({ items: [], ledgers: [] });
    }
    if (p === `/api/projects/${project.id}/dag`) {
      return jsonResponse({ tasks: [], dependencies: [] });
    }
    if (p === `/api/projects/${project.id}/task-reports/job-resize-1`) {
      return jsonResponse({ report: null });
    }
    if (p === `/api/projects/${project.id}/dispatch/trace`) {
      return jsonResponse({
        projectId: project.id,
        selectedBatchId: null,
        scope: "latest",
        batches: [],
        coordinator: {
          agentId: "opencode2",
          effectiveModelLabel: "默认模型",
          modelSource: "studio_setting",
          status: "idle",
        },
        nodes: [],
        edges: [],
        steps: [],
      });
    }
    if (p === "/api/runtime/status") {
      return jsonResponse({
        status: {
          available: true,
          appRunning: true,
          reachable: true,
          driverName: "acp",
          runtimeId: "self-hosted-acp",
          appVersion: "2.5.1",
          hosts: [],
          agents: [{ id: "opencode2", name: "OpenCode ACP", default: true }],
          providers: [],
          error: null,
        },
      });
    }
    if (p === "/api/runtime/providers") {
      return jsonResponse({ driverName: "acp", providers: [] });
    }
    if (p === "/api/runtime/usage") {
      return jsonResponse({
        usage: {
          generatedAt: now,
          dailyBudgetUsd: 0,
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
          items: [],
          quotaCooldowns: [],
        },
      });
    }
    if (p === "/api/studio/settings") {
      return jsonResponse({
        settings: {
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          workerAgent: "opencode2",
          workerModel: "",
          trustLevel: "key_decisions",
          maxAutoHealRounds: 2,
          updatedAt: now,
        },
      });
    }
    if (p === "/api/healthz") {
      return jsonResponse({
        status: "ok",
        buildMismatch: false,
        serverCodeStale: false,
        pendingMigrationsCount: 0,
      });
    }
    if (p === "/api/inbox") {
      return jsonResponse({ blockers: [], gates: [] });
    }
    if (p === "/api/chats") {
      return jsonResponse({ chats: [] });
    }
    if (p === "/api/skills") {
      return jsonResponse({ skills: [] });
    }
    if (p === "/api/workflows/templates") {
      return jsonResponse({ templates: [] });
    }
    if (p === "/api/workflows/runs") {
      return jsonResponse({ runs: [] });
    }
    if (p === "/api/discussions") {
      return jsonResponse({ discussions: [] });
    }
    if (p === "/api/runners") {
      return jsonResponse({ runners: [] });
    }
    if (p === "/api/locks") {
      return jsonResponse({ locks: [], waitQueue: [] });
    }
    if (p === "/api/runner-tokens") {
      return jsonResponse({ tokens: [] });
    }
    if (p === "/api/roles") {
      return jsonResponse({ roles: [] });
    }
    if (p === "/api/members") {
      return jsonResponse({ members: [] });
    }
    if (p === "/api/users") {
      return jsonResponse({ users: [user] });
    }
    if (p === "/api/client/connect-info") {
      return jsonResponse({
        localUrl: "http://127.0.0.1:3900",
        lanUrls: [],
        recommendedMobileUrl: null,
      });
    }
    return jsonResponse({});
  });
}

describe("1. Pure Layout Geometry & Dynamic Viewport Clamping", () => {
  it("clamps left sidebar width to [200, 420] with safe defaults", () => {
    expect(MIN_LEFT_SIDEBAR_WIDTH).toBe(200);
    expect(MAX_LEFT_SIDEBAR_WIDTH).toBe(420);
    expect(DEFAULT_LEFT_SIDEBAR_WIDTH).toBe(268);
    expect(LEFT_SIDEBAR_WIDTH_STORAGE_KEY).toBe("gamestudio_left_sidebar_width");

    expect(clampLeftSidebarWidth(268)).toBe(268);
    expect(clampLeftSidebarWidth(318.6)).toBe(319);
    expect(clampLeftSidebarWidth(120)).toBe(200);
    expect(clampLeftSidebarWidth(640)).toBe(420);
    expect(clampLeftSidebarWidth(Number.NaN)).toBe(DEFAULT_LEFT_SIDEBAR_WIDTH);
    expect(clampLeftSidebarWidth(Number.POSITIVE_INFINITY)).toBe(
      DEFAULT_LEFT_SIDEBAR_WIDTH,
    );
    expect(clampLeftSidebarWidth(Number.NEGATIVE_INFINITY)).toBe(
      DEFAULT_LEFT_SIDEBAR_WIDTH,
    );
  });

  it("clamps right panel width to [340, 680] with safe defaults", () => {
    expect(MIN_RIGHT_PANEL_WIDTH).toBe(340);
    expect(MAX_RIGHT_PANEL_WIDTH).toBe(680);
    expect(DEFAULT_RIGHT_PANEL_WIDTH).toBe(382);
    expect(RIGHT_PANEL_WIDTH_STORAGE_KEY).toBe("gamestudio_right_panel_width");
    expect(MIN_MAIN_CANVAS_WIDTH).toBe(340);

    expect(clampRightPanelWidth(382)).toBe(382);
    expect(clampRightPanelWidth(200)).toBe(340);
    expect(clampRightPanelWidth(900)).toBe(680);
    expect(clampRightPanelWidth(Number.NaN)).toBe(DEFAULT_RIGHT_PANEL_WIDTH);
  });

  it("protects center main canvas width dynamically across 1360, 1024, and 1920 viewports", () => {
    // 1360px, right closed -> left enjoys full 200..420
    const leftOnly = resolveEffectivePanelWidths({
      viewportWidth: 1360,
      leftDesiredWidth: 420,
      leftCollapsed: false,
      rightDesiredWidth: 420,
      rightOpen: false,
    });
    expect(leftOnly.leftWidth).toBe(420);
    expect(leftOnly.rightWidth).toBe(0);
    expect(leftOnly.leftMaxAllowed).toBe(420);
    expect(leftOnly.mainWidth).toBe(940);

    // 1360px, left default (268) + right open (382) -> no compression needed
    const defaultBoth = resolveEffectivePanelWidths({
      viewportWidth: 1360,
      leftDesiredWidth: 268,
      leftCollapsed: false,
      rightDesiredWidth: 382,
      rightOpen: true,
    });
    expect(defaultBoth.leftWidth).toBe(268);
    expect(defaultBoth.rightWidth).toBe(382);
    expect(defaultBoth.rightMaxAllowed).toBe(680);
    expect(defaultBoth.mainWidth).toBe(710);

    // 1360px, left max (420) + right max (680) -> compresses right to 600 so main stays 340
    const extreme1360 = resolveEffectivePanelWidths({
      viewportWidth: 1360,
      leftDesiredWidth: 420,
      leftCollapsed: false,
      rightDesiredWidth: 680,
      rightOpen: true,
    });
    expect(extreme1360.leftWidth).toBe(420);
    expect(extreme1360.rightWidth).toBe(600);
    expect(extreme1360.mainWidth).toBe(340);
    expect(extreme1360.rightMaxAllowed).toBe(600);

    // 1360px, left collapsed + right max (680) -> full 680 available
    const collapsedLeft = resolveEffectivePanelWidths({
      viewportWidth: 1360,
      leftDesiredWidth: 420,
      leftCollapsed: true,
      rightDesiredWidth: 680,
      rightOpen: true,
    });
    expect(collapsedLeft.leftWidth).toBe(0);
    expect(collapsedLeft.rightWidth).toBe(680);
    expect(collapsedLeft.rightMaxAllowed).toBe(680);
    expect(collapsedLeft.mainWidth).toBe(680);

    // 1024px (lg breakpoint): default 252 + 420 fits with main=352 >= 340
    const default1024 = resolveEffectivePanelWidths({
      viewportWidth: 1024,
      leftDesiredWidth: 252,
      leftCollapsed: false,
      rightDesiredWidth: 420,
      rightOpen: true,
    });
    expect(default1024.leftWidth).toBe(252);
    expect(default1024.rightWidth).toBe(420);
    expect(default1024.mainWidth).toBe(352);

    // 1024px extreme: left 420 + right 680 compresses cleanly so left + right <= 684 and main >= 340
    const extreme1024 = resolveEffectivePanelWidths({
      viewportWidth: 1024,
      leftDesiredWidth: 420,
      leftCollapsed: false,
      rightDesiredWidth: 680,
      rightOpen: true,
    });
    expect(extreme1024.leftWidth + extreme1024.rightWidth).toBeLessThanOrEqual(
      1024 - MIN_MAIN_CANVAS_WIDTH,
    );
    expect(extreme1024.mainWidth).toBeGreaterThanOrEqual(MIN_MAIN_CANVAS_WIDTH);

    // 1920px: both max 420 + 680 fit comfortably with main=820
    const wide1920 = resolveEffectivePanelWidths({
      viewportWidth: 1920,
      leftDesiredWidth: 420,
      leftCollapsed: false,
      rightDesiredWidth: 680,
      rightOpen: true,
    });
    expect(wide1920.leftWidth).toBe(420);
    expect(wide1920.rightWidth).toBe(680);
    expect(wide1920.mainWidth).toBe(820);
  });
});

describe("2. Rendered Left & Right Sidebar Drag Resize at 1360x860", () => {
  const origInnerWidth = window.innerWidth;

  beforeEach(() => {
    window.localStorage.clear();
    Element.prototype.scrollIntoView = vi.fn();
    MockWebSocket.instances = [];
    vi.stubGlobal("WebSocket", MockWebSocket as unknown as typeof WebSocket);
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1360,
    });
  });

  afterEach(() => {
    cleanup();
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: origInnerWidth,
    });
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("supports dragging, clamping, double-click reset, keyboard resize, blur cleanup, and collapse preservation on the left sidebar", async () => {
    installResizeMockBackend();
    render(<App />);

    const sidebar = await screen.findByTestId("desktop-sidebar");
    expect(sidebar.style.getPropertyValue("--gs-left-sidebar-w")).toBe("268px");
    expect(sidebar).toHaveAttribute("data-resizing", "false");

    const leftHandle = within(sidebar).getByTestId("left-sidebar-resize-handle");
    expect(leftHandle).toHaveAttribute("role", "separator");
    expect(leftHandle).toHaveAttribute("aria-orientation", "vertical");
    expect(leftHandle).toHaveAttribute("aria-valuemin", "200");
    expect(leftHandle).toHaveAttribute("aria-valuemax", "420");
    expect(leftHandle).toHaveAttribute("aria-valuenow", "268");
    expect(leftHandle).toHaveAttribute("data-tauri-drag-region", "false");
    expect(leftHandle).toHaveAttribute("data-hovered", "false");

    const leftGrip = within(leftHandle).getByTestId(
      "left-sidebar-resize-handle-grip",
    );
    expect(leftGrip).toHaveAttribute("data-visible", "false");
    expect(leftGrip).toHaveAttribute("aria-hidden", "true");

    // Hover reveals the draggable grip button; mouse leave hides it
    fireEvent.mouseEnter(leftHandle);
    expect(leftHandle).toHaveAttribute("data-hovered", "true");
    expect(leftGrip).toHaveAttribute("data-visible", "true");
    fireEvent.mouseLeave(leftHandle);
    expect(leftHandle).toHaveAttribute("data-hovered", "false");
    expect(leftGrip).toHaveAttribute("data-visible", "false");

    // Non-primary mouse click (right-click) must NOT start drag
    fireEvent.mouseDown(leftHandle, { button: 2, clientX: 268 });
    expect(sidebar).toHaveAttribute("data-resizing", "false");

    // Primary drag right +82px -> 350px
    fireEvent.mouseDown(leftHandle, { button: 0, clientX: 268 });
    expect(sidebar).toHaveAttribute("data-resizing", "true");
    expect(leftHandle).toHaveAttribute("data-dragging", "true");
    expect(leftGrip).toHaveAttribute("data-visible", "true");
    expect(screen.getByTestId("panel-resize-overlay")).toBeInTheDocument();

    fireEvent.mouseMove(window, { clientX: 350 });
    expect(sidebar.style.getPropertyValue("--gs-left-sidebar-w")).toBe("350px");
    expect(window.localStorage.getItem(LEFT_SIDEBAR_WIDTH_STORAGE_KEY)).toBe("350");
    expect(screen.getByTestId("left-sidebar-resize-handle-readout")).toHaveTextContent(
      "350px",
    );

    // Drag past max -> clamped to 420px with boundary indicator
    fireEvent.mouseMove(window, { clientX: 750 });
    expect(sidebar.style.getPropertyValue("--gs-left-sidebar-w")).toBe("420px");
    expect(leftHandle).toHaveAttribute("data-boundary", "max");
    expect(screen.getByTestId("left-sidebar-resize-handle-readout")).toHaveTextContent(
      "420px · 最宽",
    );

    // Drag past min -> clamped to 200px with boundary indicator
    fireEvent.mouseMove(window, { clientX: -150 });
    expect(sidebar.style.getPropertyValue("--gs-left-sidebar-w")).toBe("200px");
    expect(leftHandle).toHaveAttribute("data-boundary", "min");
    expect(screen.getByTestId("left-sidebar-resize-handle-readout")).toHaveTextContent(
      "200px · 最窄",
    );

    fireEvent.mouseUp(window);
    expect(sidebar).toHaveAttribute("data-resizing", "false");
    expect(leftHandle).toHaveAttribute("data-dragging", "false");
    expect(screen.queryByTestId("panel-resize-overlay")).toBeNull();
    expect(window.localStorage.getItem(LEFT_SIDEBAR_WIDTH_STORAGE_KEY)).toBe("200");

    // Dragging directly from the grip button also resizes cleanly and keeps grip visible
    fireEvent.mouseDown(leftGrip, { button: 0, clientX: 200 });
    expect(sidebar).toHaveAttribute("data-resizing", "true");
    expect(leftGrip).toHaveAttribute("data-visible", "true");
    fireEvent.mouseMove(window, { clientX: 280 });
    expect(sidebar.style.getPropertyValue("--gs-left-sidebar-w")).toBe("280px");
    fireEvent.mouseUp(window);
    expect(sidebar).toHaveAttribute("data-resizing", "false");

    // Double-click resets to default 268px and clears hover
    fireEvent.mouseEnter(leftHandle);
    expect(leftHandle).toHaveAttribute("data-hovered", "true");
    fireEvent.doubleClick(leftHandle);
    expect(sidebar.style.getPropertyValue("--gs-left-sidebar-w")).toBe("268px");
    expect(window.localStorage.getItem(LEFT_SIDEBAR_WIDTH_STORAGE_KEY)).toBe("268");
    expect(leftHandle).toHaveAttribute("data-hovered", "false");

    // Keyboard adjustments: ArrowRight (+16), Shift+ArrowRight (+32), Home, End, Enter reset
    fireEvent.keyDown(leftHandle, { key: "ArrowRight" });
    expect(sidebar.style.getPropertyValue("--gs-left-sidebar-w")).toBe("284px");
    fireEvent.keyDown(leftHandle, { key: "ArrowRight", shiftKey: true });
    expect(sidebar.style.getPropertyValue("--gs-left-sidebar-w")).toBe("316px");
    fireEvent.keyDown(leftHandle, { key: "Home" });
    expect(sidebar.style.getPropertyValue("--gs-left-sidebar-w")).toBe("200px");
    fireEvent.keyDown(leftHandle, { key: "End" });
    expect(sidebar.style.getPropertyValue("--gs-left-sidebar-w")).toBe("420px");
    fireEvent.keyDown(leftHandle, { key: "Enter" });
    expect(sidebar.style.getPropertyValue("--gs-left-sidebar-w")).toBe("268px");

    // Window blur cancels an active drag cleanly and clears hover/visibility
    fireEvent.mouseEnter(leftHandle);
    fireEvent.mouseDown(leftHandle, { button: 0, clientX: 268 });
    fireEvent.mouseMove(window, { clientX: 328 });
    expect(sidebar).toHaveAttribute("data-resizing", "true");
    expect(leftGrip).toHaveAttribute("data-visible", "true");
    fireEvent.blur(window);
    expect(sidebar).toHaveAttribute("data-resizing", "false");
    expect(leftHandle).toHaveAttribute("data-hovered", "false");
    expect(leftGrip).toHaveAttribute("data-visible", "false");
    expect(sidebar.style.getPropertyValue("--gs-left-sidebar-w")).toBe("328px");

    // Collapsing hides resize handle; expanding preserves 328px
    fireEvent.keyDown(window, { key: "b", ctrlKey: true });
    expect(sidebar).toHaveAttribute("data-collapsed", "true");
    expect(screen.queryByTestId("left-sidebar-resize-handle")).toBeNull();

    fireEvent.keyDown(window, { key: "b", ctrlKey: true });
    expect(sidebar).toHaveAttribute("data-collapsed", "false");
    expect(sidebar.style.getPropertyValue("--gs-left-sidebar-w")).toBe("328px");
    expect(screen.getByTestId("left-sidebar-resize-handle")).toBeInTheDocument();
  });

  it("supports dragging, clamping, double-click reset, keyboard resize, and single-click collapse on the right docked panel", async () => {
    installResizeMockBackend();
    const user = userEvent.setup();
    render(<App />);

    await screen.findByTestId("desktop-sidebar");
    const toggleRightBtn = screen.getByTestId("right-dock-rail-files");
    await user.click(toggleRightBtn);

    const drawer = await screen.findByTestId("execution-inspector-drawer");
    expect(drawer).toHaveAttribute("data-docked", "true");
    expect(drawer.className).toContain("lg:relative");
    expect(drawer.style.getPropertyValue("--gs-right-panel-w")).toBe("382px");

    const rightHandle = within(drawer).getByTestId("right-panel-resize-handle");
    expect(rightHandle).toHaveAttribute("role", "separator");
    expect(rightHandle).toHaveAttribute("aria-valuemin", "340");
    expect(rightHandle).toHaveAttribute("aria-valuemax", "656");
    expect(rightHandle).toHaveAttribute("aria-valuenow", "382");
    expect(rightHandle).toHaveAttribute("data-tauri-drag-region", "false");
    expect(rightHandle).toHaveAttribute("data-hovered", "false");

    const rightGrip = within(rightHandle).getByTestId(
      "right-panel-resize-handle-grip",
    );
    expect(rightGrip).toHaveAttribute("data-visible", "false");
    expect(rightGrip).toHaveAttribute("aria-hidden", "true");

    fireEvent.mouseEnter(rightHandle);
    expect(rightHandle).toHaveAttribute("data-hovered", "true");
    expect(rightGrip).toHaveAttribute("data-visible", "true");
    fireEvent.mouseLeave(rightHandle);
    expect(rightHandle).toHaveAttribute("data-hovered", "false");
    expect(rightGrip).toHaveAttribute("data-visible", "false");

    // Drag left by 120px from the grip button (startX=940 -> 820) widens right panel to 502px
    fireEvent.mouseDown(rightGrip, { button: 0, clientX: 940 });
    expect(drawer).toHaveAttribute("data-resizing", "true");
    expect(rightGrip).toHaveAttribute("data-visible", "true");
    fireEvent.mouseMove(window, { clientX: 820 });
    expect(drawer.style.getPropertyValue("--gs-right-panel-w")).toBe("502px");
    expect(window.localStorage.getItem(RIGHT_PANEL_WIDTH_STORAGE_KEY)).toBe("502");

    // Drag far left -> clamped at 656px (1360 - 96 fixed chrome - 268 left - 340 min main)
    fireEvent.mouseMove(window, { clientX: 300 });
    expect(drawer.style.getPropertyValue("--gs-right-panel-w")).toBe("656px");
    expect(rightHandle).toHaveAttribute("data-boundary", "max");

    // Drag far right -> clamped at 340px
    fireEvent.mouseMove(window, { clientX: 1300 });
    expect(drawer.style.getPropertyValue("--gs-right-panel-w")).toBe("340px");
    expect(rightHandle).toHaveAttribute("data-boundary", "min");

    fireEvent.mouseUp(window);
    expect(drawer).toHaveAttribute("data-resizing", "false");

    // Double-click resets to 382px
    fireEvent.doubleClick(rightHandle);
    expect(drawer.style.getPropertyValue("--gs-right-panel-w")).toBe("382px");

    // Keyboard adjustments: ArrowLeft widens (+16), ArrowRight narrows (-16), End/Home/Enter
    fireEvent.keyDown(rightHandle, { key: "ArrowLeft" });
    expect(drawer.style.getPropertyValue("--gs-right-panel-w")).toBe("398px");
    fireEvent.keyDown(rightHandle, { key: "ArrowRight" });
    expect(drawer.style.getPropertyValue("--gs-right-panel-w")).toBe("382px");
    fireEvent.keyDown(rightHandle, { key: "End" });
    expect(drawer.style.getPropertyValue("--gs-right-panel-w")).toBe("656px");
    fireEvent.keyDown(rightHandle, { key: "Home" });
    expect(drawer.style.getPropertyValue("--gs-right-panel-w")).toBe("340px");
    fireEvent.keyDown(rightHandle, { key: "Enter" });
    expect(drawer.style.getPropertyValue("--gs-right-panel-w")).toBe("382px");

    // Locked single-click collapse & no independent dock-collapse close button in desktop header
    // (per-tab close buttons in right-dock-tab-bar remain expected)
    const nonTabCloseButtons = within(drawer)
      .queryAllByRole("button", { name: /关闭|收起/ })
      .filter((el) => {
        const tid = el.getAttribute("data-testid") ?? "";
        return !tid.startsWith("right-dock-tab-close-") && tid !== "right-dock-close-all";
      });
    expect(nonTabCloseButtons).toHaveLength(0);
    await user.click(toggleRightBtn);
    await waitFor(() => {
      expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();
    });
  });

  it("protects main canvas >= 340px at 1360x860 when both panels approach maximum width and persists across reloads", async () => {
    installResizeMockBackend();
    const user = userEvent.setup();
    const firstRender = render(<App />);

    const sidebar = await screen.findByTestId("desktop-sidebar");
    const leftHandle = within(sidebar).getByTestId("left-sidebar-resize-handle");

    // Drag left sidebar to max 420px
    fireEvent.mouseDown(leftHandle, { button: 0, clientX: 268 });
    fireEvent.mouseMove(window, { clientX: 500 });
    fireEvent.mouseUp(window);
    expect(sidebar.style.getPropertyValue("--gs-left-sidebar-w")).toBe("420px");

    // Open right drawer via v3 utility rail -> max allowed is dynamically clamped to 504px (1360 - 96 fixed chrome - 420 - 340)
    await user.click(screen.getByTestId("right-dock-rail-files"));
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    const rightHandle = within(drawer).getByTestId("right-panel-resize-handle");
    expect(rightHandle).toHaveAttribute("aria-valuemax", "504");

    // Drag right panel far left -> stops at 504px so main area keeps >= 340px
    fireEvent.mouseDown(rightHandle, { button: 0, clientX: 940 });
    fireEvent.mouseMove(window, { clientX: 400 });
    fireEvent.mouseUp(window);

    const effectiveLeft = Number.parseInt(
      sidebar.style.getPropertyValue("--gs-left-sidebar-w"),
      10,
    );
    const effectiveRight = Number.parseInt(
      drawer.style.getPropertyValue("--gs-right-panel-w"),
      10,
    );
    expect(effectiveLeft).toBe(420);
    expect(effectiveRight).toBe(504);
    expect(1360 - 96 - effectiveLeft - effectiveRight).toBeGreaterThanOrEqual(
      MIN_MAIN_CANVAS_WIDTH,
    );

    // Adjust to custom widths and verify persistence across unmount / remount
    fireEvent.mouseDown(leftHandle, { button: 0, clientX: 420 });
    fireEvent.mouseMove(window, { clientX: 308 });
    fireEvent.mouseUp(window);

    fireEvent.mouseDown(rightHandle, { button: 0, clientX: 760 });
    fireEvent.mouseMove(window, { clientX: 850 }); // startWidth=504 + (760-850) = 414
    fireEvent.mouseUp(window);

    expect(window.localStorage.getItem(LEFT_SIDEBAR_WIDTH_STORAGE_KEY)).toBe("308");
    expect(window.localStorage.getItem(RIGHT_PANEL_WIDTH_STORAGE_KEY)).toBe("414");

    firstRender.unmount();

    // Fresh App mount restores saved widths
    render(<App />);
    const restoredSidebar = await screen.findByTestId("desktop-sidebar");
    expect(restoredSidebar.style.getPropertyValue("--gs-left-sidebar-w")).toBe("308px");

    await user.click(screen.getByTestId("right-dock-rail-files"));
    const restoredDrawer = await screen.findByTestId("execution-inspector-drawer");
    expect(restoredDrawer.style.getPropertyValue("--gs-right-panel-w")).toBe("414px");
  });

  it("removes default sidebar width sliders from StudioSettingsView appearance tab while keeping drag-resize persistence", async () => {
    installResizeMockBackend();
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByTestId("account-menu-trigger"));
    const menu = await screen.findByTestId("account-menu-popover");
    await user.click(within(menu).getByTestId("nav-settings"));

    const settingsView = await screen.findByTestId("studio-settings-view");
    await user.click(within(settingsView).getByTestId("settings-nav-appearance"));
    expect(within(settingsView).queryByTestId("settings-layout-card")).toBeNull();
    expect(within(settingsView).queryByTestId("settings-left-sidebar-width")).toBeNull();
    expect(within(settingsView).queryByTestId("settings-right-panel-width")).toBeNull();
    expect(
      within(settingsView).queryByTestId("settings-reset-left-sidebar-width-button"),
    ).toBeNull();
    expect(
      within(settingsView).queryByTestId("settings-reset-panel-width-button"),
    ).toBeNull();

    // Runtime drag handle & double-click reset still work directly on the sidebar
    const leftHandle = screen.getByTestId("left-sidebar-resize-handle");
    fireEvent.mouseDown(leftHandle, { button: 0, clientX: 268 });
    fireEvent.mouseMove(window, { clientX: 320 });
    fireEvent.mouseUp(window);
    expect(window.localStorage.getItem(LEFT_SIDEBAR_WIDTH_STORAGE_KEY)).toBe("320");
    expect(
      screen.getByTestId("desktop-sidebar").style.getPropertyValue("--gs-left-sidebar-w"),
    ).toBe("320px");

    fireEvent.doubleClick(leftHandle);
    expect(window.localStorage.getItem(LEFT_SIDEBAR_WIDTH_STORAGE_KEY)).toBe("268");
    expect(
      screen.getByTestId("desktop-sidebar").style.getPropertyValue("--gs-left-sidebar-w"),
    ).toBe("268px");
  });
});

describe("3. CSS Token, Flat Handle Visibility & Reduced-Motion Contract", () => {
  const indexCss = fs.readFileSync(path.join(WEB_ROOT, "src/index.css"), "utf8");

  it("defines hover-reveal bidirectional resize handle styles using --gs-* tokens with zero hardcoded hex colors", () => {
    for (const selector of [
      ".gs-resize-handle",
      '.gs-resize-handle[data-side="left"]',
      '.gs-resize-handle[data-side="right"]',
      ".gs-resize-handle::before",
      ".gs-resize-grip",
      ".gs-resize-grip-dot",
      ".gs-resize-handle:hover::before",
      ".gs-resize-handle:hover .gs-resize-grip",
      '.gs-resize-handle[data-hovered="true"] .gs-resize-grip',
      '.gs-resize-handle[data-dragging="true"] .gs-resize-grip',
      ".gs-resize-readout",
      '.gs-desktop-sidebar[data-resizing="true"]',
      '.gs-execution-drawer[data-resizing="true"]',
    ]) {
      expect(indexCss, `index.css must define ${selector}`).toContain(selector);
    }

    const handleStart = indexCss.indexOf(".gs-resize-handle {");
    const handleEnd = indexCss.indexOf(".gs-keep-dark", handleStart);
    const resizeSection =
      handleStart >= 0 && handleEnd > handleStart
        ? indexCss.slice(handleStart, handleEnd)
        : indexCss.slice(handleStart, handleStart + 2500);

    // Idle state must not render a permanent ::after pill
    expect(resizeSection).not.toContain(".gs-resize-handle::after");

    const beforeStart = resizeSection.indexOf(".gs-resize-handle::before {");
    const beforeEnd = resizeSection.indexOf("}", beforeStart);
    const beforeBlock =
      beforeStart >= 0 && beforeEnd > beforeStart
        ? resizeSection.slice(beforeStart, beforeEnd + 1)
        : "";
    expect(beforeBlock).toContain("background-color: transparent");
    expect(beforeBlock).toContain("opacity: 0");

    const gripStart = resizeSection.indexOf(".gs-resize-grip {");
    const gripEnd = resizeSection.indexOf("}", gripStart);
    const gripBlock =
      gripStart >= 0 && gripEnd > gripStart
        ? resizeSection.slice(gripStart, gripEnd + 1)
        : "";
    expect(gripBlock).toContain("opacity: 0");
    expect(gripBlock).toContain("visibility: hidden");
    expect(gripBlock).toContain("pointer-events: none");

    // Must never override Tailwind's `hidden lg:flex` responsive hiding with unconditional `display:`
    expect(resizeSection).not.toMatch(/\bdisplay\s*:/);
    // Must reuse --gs-* theme tokens without hardcoded hex colors
    expect(resizeSection).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(resizeSection).toContain("var(--gs-accent)");
    expect(resizeSection).toContain("var(--gs-dur-fast)");
  });
});
