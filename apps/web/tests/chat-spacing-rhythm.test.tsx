import fs from "node:fs";
import path from "node:path";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, User } from "@gamestudio/protocol";
import { App } from "../src/App";
import type {
  DispatchMessage,
  ProjectDispatchState,
  ProjectDispatchThread,
} from "../src/lib/api";
import {
  classifyChatMessageSpacing,
  classifyTrailingBlockSpacing,
  GS_CHAT_SPACING_TOKENS,
  GS_SPACE_SCALE,
  resolveSpacingCssVar,
  SAME_GROUP_MAX_GAP_MS,
} from "../src/lib/chat-spacing";

const WEB_ROOT = path.resolve(__dirname, "..");

class MockWebSocket {
  readyState = 1;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;

  constructor(public readonly url: string) {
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

function makeProject(): Project {
  const now = 1_765_200_000_000;
  return {
    id: "proj-spacing",
    slug: "spacing-demo",
    name: "SpacingDemo",
    description: "Spacing rhythm verification project",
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

function makeThread(projectId: string): ProjectDispatchThread {
  const now = 1_765_200_000_000;
  return {
    projectId,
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
    activeGoal: "验证会话垂直留白节奏",
    latestDigest: "",
    lastError: null,
    createdAt: now,
    updatedAt: now,
  };
}

function makeUser(): User {
  return {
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
    createdAt: 1_765_200_000_000,
  };
}

function extractCssVarValues(css: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /(--gs-space-[a-z0-9-]+)\s*:\s*([^;]+);/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(css)) !== null) {
    out[match[1]!] = match[2]!.trim();
  }
  return out;
}

describe("1. Chat Spacing Scale & Two-Tier Rhythm Classifier (TDD)", () => {
  it("defines 4/8px-grid spacing tokens and preserves strict visual tier ordering", () => {
    for (const [step, px] of Object.entries(GS_SPACE_SCALE)) {
      expect(px % 4, `scale step ${step} (${px}px) must be on 4px grid`).toBe(0);
      expect(px).toBeGreaterThan(0);
    }

    expect(GS_CHAT_SPACING_TOKENS.inline.px).toBe(4);
    expect(GS_CHAT_SPACING_TOKENS.compact.px).toBe(8);
    expect(GS_CHAT_SPACING_TOKENS["card-group"].px).toBe(12);
    expect(GS_CHAT_SPACING_TOKENS.turn.px).toBeGreaterThanOrEqual(16);
    expect(GS_CHAT_SPACING_TOKENS.turn.px).toBeLessThanOrEqual(24);
    expect(GS_CHAT_SPACING_TOKENS.section.px).toBeGreaterThanOrEqual(
      GS_CHAT_SPACING_TOKENS.turn.px,
    );

    expect(GS_CHAT_SPACING_TOKENS.inline.px).toBeLessThan(
      GS_CHAT_SPACING_TOKENS.compact.px,
    );
    expect(GS_CHAT_SPACING_TOKENS.compact.px).toBeLessThan(
      GS_CHAT_SPACING_TOKENS["card-group"].px,
    );
    expect(GS_CHAT_SPACING_TOKENS["card-group"].px).toBeLessThan(
      GS_CHAT_SPACING_TOKENS.turn.px,
    );

    expect(resolveSpacingCssVar("compact")).toBe("var(--gs-space-chat-group)");
    expect(resolveSpacingCssVar("card-group")).toBe(
      "var(--gs-space-chat-card-group)",
    );
    expect(resolveSpacingCssVar("turn")).toBe("var(--gs-space-chat-turn)");
    expect(resolveSpacingCssVar("section")).toBe("var(--gs-space-chat-section)");
  });

  it("distinguishes first, compact same-source, card-group same-turn, and spacious cross-turn transitions", () => {
    const t0 = 1_765_200_000_000;

    // First message has 0 top spacing
    expect(
      classifyChatMessageSpacing(null, {
        role: "user",
        kind: "text",
        createdAt: t0,
      }),
    ).toMatchObject({ tier: "first", px: 0, isCompactGroup: false });

    // Consecutive user bubbles within window -> compact (8px)
    expect(
      classifyChatMessageSpacing(
        { role: "user", kind: "text", createdAt: t0 },
        { role: "user", kind: "text", createdAt: t0 + 15_000 },
      ),
    ).toMatchObject({ tier: "compact", px: 8, isCompactGroup: true });

    // User -> dispatcher text -> turn (20px)
    expect(
      classifyChatMessageSpacing(
        { role: "user", kind: "text", createdAt: t0 + 15_000 },
        { role: "dispatcher", kind: "text", createdAt: t0 + 20_000 },
      ),
    ).toMatchObject({ tier: "turn", px: 20, isCompactGroup: false });

    // Consecutive dispatcher plain text -> compact (8px)
    expect(
      classifyChatMessageSpacing(
        { role: "dispatcher", kind: "text", createdAt: t0 + 20_000 },
        { role: "dispatcher", kind: "text", createdAt: t0 + 25_000 },
      ),
    ).toMatchObject({ tier: "compact", px: 8, isCompactGroup: true });

    // Dispatcher text -> progress_capsule (same turn) -> card-group (12px)
    expect(
      classifyChatMessageSpacing(
        { role: "dispatcher", kind: "text", createdAt: t0 + 25_000 },
        {
          role: "dispatcher",
          kind: "progress_capsule",
          createdAt: t0 + 30_000,
        },
      ),
    ).toMatchObject({ tier: "card-group", px: 12, isCompactGroup: true });

    // progress_capsule -> outcome_card (same turn) -> card-group (12px)
    expect(
      classifyChatMessageSpacing(
        {
          role: "dispatcher",
          kind: "progress_capsule",
          createdAt: t0 + 30_000,
        },
        { role: "dispatcher", kind: "outcome_card", createdAt: t0 + 60_000 },
      ),
    ).toMatchObject({ tier: "card-group", px: 12, isCompactGroup: true });

    // Different source (dispatcher -> system error) -> turn (20px)
    expect(
      classifyChatMessageSpacing(
        { role: "dispatcher", kind: "outcome_card", createdAt: t0 + 60_000 },
        { role: "system", kind: "error", createdAt: t0 + 65_000 },
      ),
    ).toMatchObject({ tier: "turn", px: 20, isCompactGroup: false });

    // Same role separated by more than SAME_GROUP_MAX_GAP_MS -> turn (20px)
    expect(
      classifyChatMessageSpacing(
        { role: "user", kind: "text", createdAt: t0 },
        {
          role: "user",
          kind: "text",
          createdAt: t0 + SAME_GROUP_MAX_GAP_MS + 1_000,
        },
      ),
    ).toMatchObject({ tier: "turn", px: 20, isCompactGroup: false });
  });

  it("classifies trailing live status card and optimistic user message spacing cleanly", () => {
    const t0 = 1_765_200_000_000;
    const userMsg = { role: "user" as const, kind: "text" as const, createdAt: t0 };
    const capsuleMsg = {
      role: "dispatcher" as const,
      kind: "progress_capsule" as const,
      createdAt: t0 + 5_000,
    };

    expect(classifyTrailingBlockSpacing(null, "status_card")).toBe("first");
    expect(classifyTrailingBlockSpacing(userMsg, "status_card")).toBe("turn");
    expect(classifyTrailingBlockSpacing(capsuleMsg, "status_card")).toBe(
      "card-group",
    );

    expect(classifyTrailingBlockSpacing(null, "optimistic_user")).toBe("first");
    expect(classifyTrailingBlockSpacing(userMsg, "optimistic_user")).toBe(
      "compact",
    );
    expect(classifyTrailingBlockSpacing(capsuleMsg, "optimistic_user")).toBe(
      "turn",
    );
  });
});

describe("2. CSS Token Definitions & Anti-Regression Static Contracts", () => {
  const indexCss = fs.readFileSync(
    path.join(WEB_ROOT, "src/index.css"),
    "utf8",
  );
  const chatViewSrc = fs.readFileSync(
    path.join(WEB_ROOT, "src/components/ProjectDispatcherChatView.tsx"),
    "utf8",
  );
  const appShellSrc = [
    fs.readFileSync(path.join(WEB_ROOT, "src/components/AppShell.tsx"), "utf8"),
    fs.readFileSync(path.join(WEB_ROOT, "src/components/v3/shell/ProjectSidebar.tsx"), "utf8"),
  ].join("\n");
  const drawerSrc = [
    fs.readFileSync(
      path.join(WEB_ROOT, "src/components/right-dock/RightDockHost.tsx"),
      "utf8",
    ),
    fs.readFileSync(
      path.join(
        WEB_ROOT,
        "src/components/right-dock/ProjectOverviewRightDockPane.tsx",
      ),
      "utf8",
    ),
  ].join("\n");

  it("declares --gs-space-* tokens and unified flex-column stream/stack classes in index.css", () => {
    const vars = extractCssVarValues(indexCss);
    for (const token of [
      "--gs-space-1",
      "--gs-space-2",
      "--gs-space-3",
      "--gs-space-4",
      "--gs-space-5",
      "--gs-space-6",
      "--gs-space-chat-inline",
      "--gs-space-chat-group",
      "--gs-space-chat-card-group",
      "--gs-space-chat-turn",
      "--gs-space-chat-section",
      "--gs-space-list-tight",
      "--gs-space-list-base",
      "--gs-space-section",
      "--gs-space-settings-group",
    ]) {
      expect(vars[token], `index.css must define ${token}`).toBeTruthy();
    }

    for (const selector of [
      ".gs-chat-stream",
      ".gs-chat-row",
      '.gs-chat-row[data-spacing-tier="card-group"]',
      '.gs-chat-row[data-spacing-tier="turn"]',
      ".studio-markdown > :first-child",
      ".studio-markdown > :last-child",
      ".gs-stack-tight",
      ".gs-stack-list",
      ".gs-stack-section",
      ".gs-stack-settings",
    ]) {
      expect(indexCss, `index.css must contain ${selector}`).toContain(selector);
    }
  });

  it("eliminates -m-1 margin override on chat rows and preserves 3-column layout hard constraints", () => {
    // Regression guard: Tailwind v4 :where(.space-y-6>:not(:last-child)) has (0,0,0) specificity
    // and was previously wiped out by -m-1 on every message row.
    expect(chatViewSrc).not.toMatch(/\b-m-1\b/);
    expect(chatViewSrc).toContain("gs-chat-stream");
    expect(chatViewSrc).toContain("gs-chat-row");

    // Hard layout constraints must remain untouched (resizable via CSS var + handle)
    expect(appShellSrc).toContain("lg:w-[var(--gs-left-sidebar-w)]");
    expect(appShellSrc).toContain("left-sidebar-resize-handle");
    expect(drawerSrc).toContain("clampRightPanelWidth");
    expect(drawerSrc).toContain("lg:relative");

    // Sibling list containers live inside ProjectOverviewRightDockPane
    const overviewPaneSrc = fs.readFileSync(
      path.join(WEB_ROOT, "src/components/right-dock/ProjectOverviewRightDockPane.tsx"),
      "utf8",
    );
    expect(overviewPaneSrc).toContain("gs-stack-section");
    expect(overviewPaneSrc).toContain("gs-stack-list");
  });
});

describe("3. Rendered Chat Stream Spacing Tiers & Right-Dock Interaction Regression", () => {
  const origInnerWidth = window.innerWidth;

  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem("gamestudio_v3_startup", "last_location");
    window.localStorage.setItem("gamestudio_selected_project_id", "proj-spacing");
    window.localStorage.setItem("gamestudio_active_tab", "chat");
    window.localStorage.setItem("gamestudio_project_view", "chat");
    vi.stubGlobal("WebSocket", MockWebSocket);
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1360,
    });
  });

  afterEach(() => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: origInnerWidth,
    });
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("renders unified gs-chat-stream with accurate two-tier data-spacing-tier attributes and preserves right-dock opening", async () => {
    const project = makeProject();
    const user = makeUser();
    const t0 = 1_765_200_000_000;

    const messages: DispatchMessage[] = [
      {
        id: "m-1",
        projectId: project.id,
        role: "user",
        kind: "text",
        contentMd: "第一条连续用户输入",
        payload: {},
        status: "sent",
        decisionChoice: null,
        createdAt: t0,
        resolvedAt: null,
      },
      {
        id: "m-2",
        projectId: project.id,
        role: "user",
        kind: "text",
        contentMd: "第二条紧接着的补充说明",
        payload: {},
        status: "sent",
        decisionChoice: null,
        createdAt: t0 + 8_000,
        resolvedAt: null,
      },
      {
        id: "m-3",
        projectId: project.id,
        role: "dispatcher",
        kind: "text",
        contentMd: "收到需求，开始分析并派发执行。",
        payload: {},
        status: "sent",
        decisionChoice: null,
        createdAt: t0 + 14_000,
        resolvedAt: null,
      },
      {
        id: "m-4",
        projectId: project.id,
        role: "dispatcher",
        kind: "text",
        contentMd: "补充：已锁定三栏几何约束。",
        payload: {},
        status: "sent",
        decisionChoice: null,
        createdAt: t0 + 18_000,
        resolvedAt: null,
      },
      {
        id: "m-5",
        projectId: project.id,
        role: "dispatcher",
        kind: "progress_capsule",
        contentMd: "已派发 1 项前端打磨任务",
        payload: {
          dispatcherAgent: "opencode2",
          jobs: [
            {
              id: "job-1",
              taskTitle: "会话间距节奏修复",
              roleLabel: "前端",
              status: "done",
              agentId: "antigravity",
              effectiveModelLabel: "Gemini",
            },
          ],
        },
        status: "sent",
        decisionChoice: null,
        createdAt: t0 + 24_000,
        resolvedAt: null,
      },
      {
        id: "m-6",
        projectId: project.id,
        role: "dispatcher",
        kind: "outcome_card",
        contentMd: "已完成垂直间距令牌化与视觉回归。",
        payload: { capsuleMessageId: "m-5" },
        status: "sent",
        decisionChoice: null,
        createdAt: t0 + 50_000,
        resolvedAt: null,
      },
      {
        id: "m-7",
        projectId: project.id,
        role: "system",
        kind: "error",
        contentMd: "提示：检测到一次短暂网络抖动（已自动恢复）。",
        payload: {},
        status: "sent",
        decisionChoice: null,
        createdAt: t0 + 55_000,
        resolvedAt: null,
      },
      {
        id: "m-8",
        projectId: project.id,
        role: "user",
        kind: "text",
        contentMd: "看起来很舒服，下一步继续。",
        payload: {},
        status: "sent",
        decisionChoice: null,
        createdAt: t0 + 65_000,
        resolvedAt: null,
      },
    ];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const rawUrl = typeof input === "string" ? input : input.toString();
      const url = new URL(rawUrl, "http://localhost");
      if (url.pathname === "/api/auth/me") {
        return jsonResponse({ user, producerMemberId: "member-producer" });
      }
      if (url.pathname === "/api/projects") {
        return jsonResponse({ projects: [project] });
      }
      if (url.pathname === "/api/dispatch/overview") {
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
              activeGoal: "",
              latestDigest: "",
              repoPath: "/Volumes/FData/GameStudio",
              orcaEnvironment: "local",
              dispatcherAgent: "opencode2",
              dispatcherModel: "",
              updatedAt: project.updatedAt,
            },
          ],
          pendingDecisions: [],
          pendingEvolutionCount: 0,
          pendingEvolutions: [],
        });
      }
      if (url.pathname === `/api/projects/${project.id}/dispatch`) {
        const state: ProjectDispatchState = {
          thread: makeThread(project.id),
          messages,
          jobs: [],
          skills: [],
        };
        return jsonResponse(state);
      }
      if (url.pathname === `/api/projects/${project.id}/dispatch/trace`) {
        return jsonResponse({
          projectId: project.id,
          selectedBatchId: "m-5",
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
      if (url.pathname === `/api/projects/${project.id}/scheduling/tickets`) {
        return jsonResponse({ tickets: [], mergeQueue: [] });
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
            hosts: [],
            agents: [{ id: "opencode2", name: "OpenCode ACP", default: true }],
            providers: [],
            error: null,
          },
        });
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
            updatedAt: Date.now(),
          },
        });
      }
      if (url.pathname === `/api/projects/${project.id}/dag`) {
        return jsonResponse({ tasks: [], dependencies: [] });
      }
      return jsonResponse({
        blockers: [],
        gates: [],
        chats: [],
        runners: [],
        locks: [],
        waitQueue: [],
        tokens: [],
        skills: [],
        roles: [],
        members: [],
        templates: [],
        runs: [],
        discussions: [],
        providers: [],
      });
    });

    const userEvents = userEvent.setup();
    render(<App />);

    const scrollContainer = await screen.findByTestId(
      "dispatch-chat-scroll-container",
    );
    await within(scrollContainer).findByText("看起来很舒服，下一步继续。");

    const stream = screen.getByTestId("dispatch-chat-stream");
    expect(stream.className).toContain("gs-chat-stream");

    const expectedTiers: Record<string, string> = {
      "m-1": "first",
      "m-2": "compact",
      "m-3": "turn",
      "m-4": "compact",
      "m-6": "card-group",
      "m-7": "turn",
      "m-8": "turn",
    };

    expect(stream.querySelector('[data-message-id="m-5"]')).toBeNull();
    expect(screen.queryByTestId("progress-capsule-m-5")).toBeNull();

    for (const [id, tier] of Object.entries(expectedTiers)) {
      const node = stream.querySelector(`[data-message-id="${id}"]`);
      expect(node, `message ${id} should render`).not.toBeNull();
      expect(node!.className).toContain("gs-chat-row");
      expect(node!.className).not.toMatch(/\b-m-1\b/);
      expect(node).toHaveAttribute("data-spacing-tier", tier);
    }

    // Verify clicking in-chat link/button on outcome card still directly opens docked right inspector
    await userEvents.click(screen.getByTestId("outcome-open-trace-m-6"));
    await waitFor(() => {
      const drawer = screen.getByTestId("execution-inspector-drawer");
      expect(drawer).toBeInTheDocument();
      expect(drawer).toHaveAttribute("data-docked", "true");
    });
    const traceView = await screen.findByTestId("execution-trace-view");
    expect(traceView.className).toContain("gs-stack-section");
  });
});
