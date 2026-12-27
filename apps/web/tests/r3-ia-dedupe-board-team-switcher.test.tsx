import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, User } from "@gamestudio/protocol";
import { App } from "../src/App";
import { ToastProvider } from "../src/components/ui/Toast";
import {
  resetAllProjectsSubViewForTests,
  resetInboxCategoryFilterForTests,
} from "../src/components/v3/shell/Col2DomainHost";
import { MobileMorePopover } from "../src/components/v3/mobile/MobileMorePopover";
import { MobileProjectSwitcherSheet } from "../src/components/v3/mobile/MobileProjectSwitcherSheet";
import { ProjectSwitcherPopover } from "../src/components/v3/shell/ProjectSwitcherPopover";
import { resetScopedWorkItemsCacheForTests } from "../src/lib/v3/use-scoped-work-items";
import { resetAllProjectsInlineStateForTests } from "../src/lib/v3/workspace-scope";

const NOW = 1_766_800_000_000;

const ADMIN_USER: User = {
  id: "u-r3-admin",
  username: "admin",
  displayName: "林川",
  role: "admin",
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
  allProjects: true,
  projectAccess: [],
  isActive: true,
  mustChangePassword: false,
  createdAt: NOW,
  updatedAt: NOW,
};

const LIMITED_USER: User = {
  ...ADMIN_USER,
  id: "u-r3-member",
  username: "member",
  displayName: "成员",
  role: "member",
  permissions: ["view", "discuss"],
};

const PROJ_ALPHA: Project = {
  id: "proj-alpha",
  name: "星际幸存者",
  slug: "star-survivor",
  description: "太空肉鸽射击",
  engineType: "unity",
  priority: 95,
  status: "active",
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: NOW,
  updatedAt: NOW,
};

const PROJ_BETA: Project = {
  id: "proj-beta",
  name: "余烬纪元",
  slug: "ember-era",
  description: "战术卡牌对战",
  engineType: "web",
  priority: 85,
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

function installFetch(user: User = ADMIN_USER) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const rawUrl =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const pathname = new URL(rawUrl, "http://127.0.0.1:3989").pathname;

    if (pathname === "/api/auth/me") {
      return jsonResponse({ user, producerMemberId: "m-owner" });
    }
    if (pathname === "/healthz" || pathname === "/api/healthz") {
      return jsonResponse({ status: "ok", ok: true, serverVersion: "0.8.1" });
    }
    if (pathname === "/api/projects") {
      return jsonResponse({ projects: [PROJ_ALPHA, PROJ_BETA] });
    }
    if (pathname === "/api/studio/overview") {
      return jsonResponse({
        generatedAt: NOW,
        filter: "all",
        totals: {
          totalProjects: 2,
          activeProjects: 2,
          attentionProjects: 0,
          runningProjects: 0,
          runningAgents: 0,
          needsYou: 0,
          todaySpendUsd: 0,
          budgetRemainingPct: 100,
        },
        projects: [PROJ_ALPHA, PROJ_BETA].map((proj) => ({
          pulse: {
            id: proj.id,
            projectId: proj.id,
            name: proj.name,
            projectName: proj.name,
            slug: proj.slug,
            description: proj.description,
            engineType: proj.engineType,
            projectStatus: "active",
            status: "idle",
            activeGoal: "M1",
            latestDigest: "正常运行",
            repoPath: null,
            icon: null,
            color: null,
            active: true,
            runningCount: 0,
            queuedCount: 0,
            attentionCount: 0,
            doneTodayCount: 0,
            doneCount: 1,
            totalCount: 2,
            reportCount: 0,
            updatedAt: NOW,
          },
          milestone: null,
          keyItem: null,
          directorSnippet: null,
          runningMembers: [],
          needsYouCount: 0,
          todaySpendUsd: 0,
          health: "normal",
        })),
        needsYouWorkItems: [],
      });
    }
    if (pathname === "/api/dispatch/overview") {
      return jsonResponse({
        projects: [
          { projectId: PROJ_ALPHA.id, projectName: PROJ_ALPHA.name, runningCount: 0, pendingDecisionCount: 0 },
          { projectId: PROJ_BETA.id, projectName: PROJ_BETA.name, runningCount: 0, pendingDecisionCount: 0 },
        ],
        pendingDecisions: [],
      });
    }
    if (pathname === "/api/org/inbox") {
      return jsonResponse({
        memberId: "m-owner",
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
    if (pathname === "/api/workflows" || pathname === "/api/workflows/templates") {
      return jsonResponse({ templates: [], runs: [] });
    }
    if (pathname === "/api/workflows/runs") {
      return jsonResponse({ runs: [] });
    }
    const projectMatch = pathname.match(/^\/api\/projects\/([^/]+)\/(.+)$/);
    if (projectMatch) {
      const pid = decodeURIComponent(projectMatch[1]!);
      const rest = projectMatch[2]!;
      if (rest === "org/members") {
        return jsonResponse({ members: [], orgSettings: { orgMode: "solo", autoCreateItemForL1Tickets: false } });
      }
      if (rest === "org/threads") {
        return jsonResponse({ threads: [] });
      }
      if (rest === "work-items") {
        return jsonResponse({ items: [] });
      }
      if (rest === "blueprint") {
        return jsonResponse({
          blueprint: {
            projectId: pid,
            stage: "ideation",
            conceptMd: "",
            techDocMd: "",
            artDocMd: "",
            gameplayDocMd: "",
            qaDocMd: "",
            plannedTasks: [],
            pendingAiAction: null,
            updatedAt: NOW,
          },
        });
      }
      if (rest === "dispatch") {
        return jsonResponse({
          thread: {
            projectId: pid,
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
          messagePagination: {
            totalCount: 0,
            hasMoreOlder: false,
            hasMoreNewer: false,
            oldestCursor: null,
            newestCursor: null,
          },
        });
      }
      if (rest === "preview" || rest === "preview/artifacts") {
        return jsonResponse({ items: [], artifacts: [], screenshots: [], reports: [] });
      }
      if (rest === "task-reports") {
        return jsonResponse({ reports: [] });
      }
      if (rest === "knowledge") {
        return jsonResponse({ workspaceRoot: `/repo/${pid}`, counts: { all: 0 }, items: [] });
      }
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
      archetypes: [],
      runs: [],
      discussions: [],
      users: [],
      plugins: [],
      items: [],
      messages: [],
      artifacts: [],
      automations: [],
    });
  });
}

function renderApp() {
  return render(
    <ToastProvider>
      <App />
    </ToastProvider>,
  );
}

describe("Trial Polish R3 Track 2: IA dedupe, Workflows -> Team, Creator Studio -> Switcher, Circular badges", () => {
  const originalWidth = window.innerWidth;
  const originalHeight = window.innerHeight;

  beforeEach(() => {
    window.localStorage.clear();
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1440 });
    Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: 900 });
    vi.stubGlobal("WebSocket", QuietWebSocket as unknown as typeof WebSocket);
    resetAllProjectsSubViewForTests();
    resetAllProjectsInlineStateForTests();
    resetInboxCategoryFilterForTests();
    resetScopedWorkItemsCacheForTests();
  });

  afterEach(() => {
    cleanup();
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: originalWidth });
    Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: originalHeight });
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    resetAllProjectsSubViewForTests();
    resetAllProjectsInlineStateForTests();
    resetInboxCategoryFilterForTests();
    resetScopedWorkItemsCacheForTests();
  });

  it("removes workflows and creator studio from Global Board (desktop & mobile) and keeps only overview + cross-project board views", async () => {
    window.localStorage.setItem("gamestudio_v8_all_projects_scope", "true");
    installFetch();
    const user = userEvent.setup();
    renderApp();

    await user.click(await screen.findByTestId("project-view-tab-board"));
    const boardCol2 = await screen.findByTestId("col2-global-board-panel");

    expect(within(boardCol2).getByTestId("col2-studio-tool-overview")).toBeInTheDocument();
    expect(within(boardCol2).getByTestId("col2-studio-tool-cross_board")).toBeInTheDocument();
    expect(within(boardCol2).queryByTestId("col2-studio-tool-workflows")).toBeNull();
    expect(within(boardCol2).queryByTestId("col2-studio-tool-studio")).toBeNull();
    expect(boardCol2.textContent ?? "").not.toMatch(/工作流编排|创意工作室|创作工作室/);

    // Global Board project filter rows have circular badges
    const boardProjRow = within(boardCol2).getByTestId(`col2-global-board-project-${PROJ_ALPHA.id}`);
    const boardBadge = boardProjRow.querySelector(".gs-v2-proj-badge") as HTMLElement | null;
    expect(boardBadge).not.toBeNull();
    expect(boardBadge?.className).toContain("rounded-full");
    expect(boardBadge?.style.borderRadius).toBe("9999px");
    expect(boardBadge).toHaveAttribute("data-avatar-shape", "circle");

    const modeSwitcher = await screen.findByTestId("global-board-mode-switcher");
    expect(
      within(modeSwitcher)
        .getAllByRole("tab")
        .map((el) => el.textContent?.trim()),
    ).toEqual(["总览", "看板", "列表", "甘特", "依赖"]);

    // Mobile viewport check
    cleanup();
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 390 });
    Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: 844 });
    window.localStorage.setItem("gamestudio_v8_all_projects_scope", "true");
    resetAllProjectsSubViewForTests();
    renderApp();

    await waitFor(() => {
      expect(screen.getByTestId("global-overview-view")).toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: "工作流编排" })).toBeNull();
    expect(screen.queryByRole("button", { name: "创作工作室" })).toBeNull();
    expect(screen.queryByRole("button", { name: "创意工作室" })).toBeNull();
  });

  it("removes duplicate collab group from Global Team and makes Workflows uniquely belong to Team (desktop & mobile)", async () => {
    window.localStorage.setItem("gamestudio_v8_all_projects_scope", "true");
    installFetch(ADMIN_USER);
    const user = userEvent.setup();
    renderApp();

    await user.click(await screen.findByTestId("project-view-tab-team"));
    const teamCol2 = await screen.findByTestId("col2-global-team-panel");

    expect(within(teamCol2).queryByTestId("col2-studio-group-collab")).toBeNull();
    expect(within(teamCol2).queryByTestId("col2-studio-tool-overview")).toBeNull();
    expect(within(teamCol2).queryByTestId("col2-studio-tool-global_chat")).toBeNull();
    expect(within(teamCol2).queryByTestId("col2-studio-tool-studio")).toBeNull();
    expect(within(teamCol2).queryByTestId("col2-studio-tool-discussions")).toBeNull();

    const platformGroup = within(teamCol2).getByTestId("col2-studio-group-platform");
    const toolButtons = Array.from(
      platformGroup.querySelectorAll("button[data-testid^='col2-studio-tool-']"),
    );
    expect(toolButtons.map((b) => b.getAttribute("data-testid"))).toEqual([
      "col2-studio-tool-member_templates",
      "col2-studio-tool-capabilities",
      "col2-studio-tool-workflows",
      "col2-studio-tool-nodes",
      "col2-studio-tool-users",
    ]);

    await user.click(within(platformGroup).getByTestId("col2-studio-tool-workflows"));
    expect(await screen.findByTestId("workflows-view")).toBeInTheDocument();
    expect(screen.getByTestId("project-view-tab-team")).toHaveAttribute("data-active", "true");
    expect(screen.getByTestId("project-switcher-trigger")).toHaveAttribute("data-scope", "all");

    // Re-clicking left rail Team icon while on Workflows must stay on Workflows (not reset to member_templates)
    await user.click(screen.getByTestId("project-view-tab-team"));
    expect(await screen.findByTestId("workflows-view")).toBeInTheDocument();
    expect(within(teamCol2).getByTestId("col2-studio-tool-workflows")).toHaveAttribute("data-active", "true");

    // Verify permission gating (4 tools without user_manage)
    cleanup();
    resetAllProjectsSubViewForTests();
    vi.restoreAllMocks();
    installFetch(LIMITED_USER);
    renderApp();
    await user.click(await screen.findByTestId("project-view-tab-team"));
    const limitedTeamCol2 = await screen.findByTestId("col2-global-team-panel");
    const limitedPlatform = within(limitedTeamCol2).getByTestId("col2-studio-group-platform");
    expect(limitedPlatform.querySelectorAll("button[data-testid^='col2-studio-tool-']")).toHaveLength(4);
    expect(within(limitedTeamCol2).queryByTestId("col2-studio-tool-users")).toBeNull();

    // Mobile viewport Team strip check
    cleanup();
    resetAllProjectsSubViewForTests();
    vi.restoreAllMocks();
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 390 });
    Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: 844 });
    window.localStorage.setItem("gamestudio_v8_all_projects_scope", "true");
    installFetch(ADMIN_USER);
    renderApp();
    await user.click(await screen.findByTestId("mobile-tab-more"));
    await user.click(await screen.findByTestId("mobile-more-item-team"));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "工作流编排" })).toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: "创作工作室" })).toBeNull();
    expect(screen.queryByRole("button", { name: "创意工作室" })).toBeNull();
    expect(screen.queryByRole("button", { name: "项目总览" })).toBeNull();
    expect(screen.queryByRole("button", { name: "全局调度" })).toBeNull();
    expect(screen.queryByRole("button", { name: "讨论室" })).toBeNull();
  });

  it("opens Creator Studio from desktop Switcher footer without breaking single-project or all-projects scope", async () => {
    window.localStorage.setItem("gamestudio_v8_all_projects_scope", "false");
    window.localStorage.setItem("gamestudio_selected_project_id", PROJ_ALPHA.id);
    installFetch();
    const user = userEvent.setup();
    renderApp();

    const trigger = await screen.findByTestId("project-switcher-trigger");
    expect(trigger).toHaveAttribute("data-scope", "project");

    // Open Switcher and verify Creator Studio sits directly adjacent to New Project
    await user.click(trigger);
    const pop = await screen.findByTestId("project-switcher-popover");
    const creatorBtn = within(pop).getByTestId("project-switcher-creator-studio");
    const createProjBtn = within(pop).getByTestId("project-switcher-create-project");
    expect(creatorBtn).toHaveTextContent("创意工作室");
    expect(creatorBtn.nextElementSibling).toBe(createProjBtn);

    // Click Creator Studio from Single-Project scope -> stays data-scope="project"
    await user.click(creatorBtn);
    expect(await screen.findByTestId("game-creator-studio")).toBeInTheDocument();
    expect(screen.queryByTestId("col2-domain-host")).toBeNull();
    expect(screen.queryByTestId("col3-restore-col2-btn")).toBeNull();
    expect(screen.getByTestId("project-switcher-trigger")).toHaveAttribute("data-scope", "project");

    // Clicking a Col 1 domain exits Creator Studio back to single-project workspace
    await user.click(screen.getByTestId("rail-nav-tasks"));
    await waitFor(() => {
      expect(screen.queryByTestId("game-creator-studio")).toBeNull();
      expect(screen.getByTestId("project-switcher-trigger")).toHaveAttribute("data-scope", "project");
    });

    // Re-open Creator Studio and exit via selecting a project in Switcher
    await user.click(screen.getByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-creator-studio"));
    expect(await screen.findByTestId("game-creator-studio")).toBeInTheDocument();
    await user.click(screen.getByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId(`project-switcher-item-${PROJ_BETA.id}`));
    await waitFor(() => {
      expect(screen.queryByTestId("game-creator-studio")).toBeNull();
    });

    // Switch to All-Projects scope -> open Creator Studio -> stays data-scope="all"
    await user.click(screen.getByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-all-projects"));
    expect(screen.getByTestId("project-switcher-trigger")).toHaveAttribute("data-scope", "all");

    await user.click(screen.getByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-creator-studio"));
    expect(await screen.findByTestId("game-creator-studio")).toBeInTheDocument();
    expect(screen.queryByTestId("col2-domain-host")).toBeNull();
    expect(screen.getByTestId("project-switcher-trigger")).toHaveAttribute("data-scope", "all");

    // Clicking same domain (tasks) exits Creator Studio staying data-scope="all"
    await user.click(screen.getByTestId("rail-nav-tasks"));
    await waitFor(() => {
      expect(screen.queryByTestId("game-creator-studio")).toBeNull();
      expect(screen.getByTestId("project-switcher-trigger")).toHaveAttribute("data-scope", "all");
    });
  });

  it("renders circular project avatar badges in desktop ProjectSwitcherPopover and mobile MobileProjectSwitcherSheet, and places Creator Studio next to New Project", async () => {
    const user = userEvent.setup();
    const { unmount } = render(
      <ProjectSwitcherPopover
        open={true}
        projects={[PROJ_ALPHA, PROJ_BETA]}
        activeProjectId={PROJ_ALPHA.id}
        pinnedProjectIds={[]}
        attentionById={{}}
        runningCountById={{}}
        isAllProjectsScope={false}
        onSelectProject={vi.fn()}
        onOpenAllProjects={vi.fn()}
        onCreateProject={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const deskPop = screen.getByTestId("project-switcher-popover");
    const deskBadges = [
      within(deskPop).getByTestId("project-switcher-all-projects").querySelector(".gs-v2-proj-badge"),
      within(deskPop).getByTestId(`project-switcher-item-${PROJ_ALPHA.id}`).querySelector(".gs-v2-proj-badge"),
      within(deskPop).getByTestId(`project-switcher-item-${PROJ_BETA.id}`).querySelector(".gs-v2-proj-badge"),
    ] as HTMLElement[];

    for (const badge of deskBadges) {
      expect(badge).not.toBeNull();
      expect(badge.className).toContain("rounded-full");
      expect(badge.style.borderRadius).toBe("9999px");
      expect(badge).toHaveAttribute("data-avatar-shape", "circle");
    }

    const deskCreator = within(deskPop).getByTestId("project-switcher-creator-studio");
    const deskCreate = within(deskPop).getByTestId("project-switcher-create-project");
    expect(deskCreator).toHaveTextContent("创意工作室");
    expect(deskCreator.nextElementSibling).toBe(deskCreate);
    unmount();

    const onClose = vi.fn();
    render(
      <MobileProjectSwitcherSheet
        open={true}
        onClose={onClose}
        projects={[PROJ_ALPHA, PROJ_BETA]}
        activeProjectId={PROJ_ALPHA.id}
        canManageProjects={true}
        onSelectProject={vi.fn()}
        onOpenAllProjects={vi.fn()}
        onCreateProject={vi.fn()}
      />,
    );

    const mobSheet = screen.getByTestId("mobile-project-sheet");
    const mobBadges = [
      within(mobSheet).getByTestId("mobile-project-sheet-all-projects").querySelector(".gs-mob-proj-badge"),
      within(mobSheet).getByTestId(`mobile-project-sheet-item-${PROJ_ALPHA.id}`).querySelector(".gs-mob-proj-badge"),
      within(mobSheet).getByTestId(`mobile-project-sheet-item-${PROJ_BETA.id}`).querySelector(".gs-mob-proj-badge"),
    ] as HTMLElement[];

    for (const badge of mobBadges) {
      expect(badge).not.toBeNull();
      expect(badge.className).toContain("rounded-full");
      expect(badge.style.borderRadius).toBe("9999px");
      expect(badge).toHaveAttribute("data-avatar-shape", "circle");
    }

    const mobCreator = within(mobSheet).getByTestId("mobile-project-sheet-creator-studio");
    const mobCreate = within(mobSheet).getByTestId("mobile-project-sheet-create-project");
    expect(mobCreator).toHaveTextContent("创意工作室");
    expect(mobCreator.nextElementSibling).toBe(mobCreate);

    await user.click(mobCreator);
    expect(onClose).toHaveBeenCalledTimes(1);

    // MobileMorePopover stays deduplicated and clicking a nav item closes Creator Studio
    render(
      <MobileMorePopover
        open={true}
        onClose={vi.fn()}
        hasProject={true}
        onSelectItem={vi.fn()}
      />,
    );
    const morePop = screen.getByTestId("mobile-more-popover");
    expect(within(morePop).queryByTestId("mobile-more-item-studio_pages")).toBeNull();
    expect(within(morePop).queryByTestId("mobile-more-item-overview")).toBeNull();
    expect(morePop.textContent ?? "").not.toMatch(/创意工作室|创作工作室|工作流编排/);

    fireEvent.click(within(morePop).getByTestId("mobile-more-item-board"));
  });

  it("opens and exits Creator Studio cleanly on mobile via MobileProjectSwitcherSheet and MobileMorePopover", async () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 390 });
    Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: 844 });
    window.localStorage.setItem("gamestudio_v8_all_projects_scope", "false");
    window.localStorage.setItem("gamestudio_selected_project_id", PROJ_ALPHA.id);
    installFetch();
    const user = userEvent.setup();
    renderApp();

    await user.click(await screen.findByTestId("mobile-project-pill"));
    const sheet = await screen.findByTestId("mobile-project-sheet");
    await user.click(within(sheet).getByTestId("mobile-project-sheet-creator-studio"));
    expect(await screen.findByTestId("game-creator-studio")).toBeInTheDocument();

    await user.click(screen.getByTestId("mobile-tab-more"));
    await user.click(await screen.findByTestId("mobile-more-item-docs"));
    await waitFor(() => {
      expect(screen.queryByTestId("game-creator-studio")).toBeNull();
    });
  });
});
