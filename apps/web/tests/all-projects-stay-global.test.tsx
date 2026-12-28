import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, User, WorkItem } from "@gamestudio/protocol";
import { App } from "../src/App";
import { ToastProvider } from "../src/components/ui/Toast";
import { resetAllProjectsSubViewForTests, resetInboxCategoryFilterForTests } from "../src/components/v3/shell/Col2DomainHost";
import { resetScopedWorkItemsCacheForTests } from "../src/lib/v3/use-scoped-work-items";
import { resetAllProjectsInlineStateForTests } from "../src/lib/v3/workspace-scope";

const NOW = 1_766_800_000_000;

const TEST_USER: User = {
  id: "u-global-test",
  username: "admin",
  displayName: "林川",
  role: "admin",
  permissions: [],
  allProjects: true,
  projectAccess: [],
  isActive: true,
  mustChangePassword: false,
  createdAt: NOW,
  updatedAt: NOW,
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

function makeWorkItem(overrides: Partial<WorkItem> & Pick<WorkItem, "id" | "projectId" | "number" | "title">): WorkItem {
  return {
    version: 1,
    descriptionMd: "测试任务说明",
    status: "in_progress",
    lifecycleStage: "executing",
    priority: "p1",
    kind: "feature",
    phaseName: "M2",
    labels: [],
    checklist: [],
    linkedTickets: [],
    parentItemId: null,
    assigneeMemberId: null,
    ownerMemberId: "m-owner",
    reportSummaryMd: "",
    needsYouPayload: null,
    startAt: NOW - 86_400_000,
    dueAt: NOW + 86_400_000 * 3,
    actualStartAt: NOW - 3_600_000,
    completedAt: null,
    archivedAt: null,
    createdAt: NOW - 86_400_000,
    updatedAt: NOW,
    ...overrides,
  } as WorkItem;
}

const WORK_ITEMS_BY_PROJECT: Record<string, WorkItem[]> = {
  [PROJ_ALPHA.id]: [
    makeWorkItem({
      id: "wi-a-1",
      projectId: PROJ_ALPHA.id,
      number: 101,
      title: "武器合成框架",
      status: "in_progress",
      lifecycleStage: "executing",
      assigneeMemberId: "m-alpha-dev",
    }),
    makeWorkItem({
      id: "wi-a-2",
      projectId: PROJ_ALPHA.id,
      number: 102,
      title: "配方表校验",
      status: "planned",
      lifecycleStage: "backlog",
      parentItemId: "wi-a-1",
    }),
  ],
  [PROJ_BETA.id]: [
    makeWorkItem({
      id: "wi-b-1",
      projectId: PROJ_BETA.id,
      number: 201,
      title: "窄屏手势优化",
      status: "in_progress",
      lifecycleStage: "executing",
      assigneeMemberId: "m-beta-dev",
    }),
  ],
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

function makeMembersFor(projectId: string) {
  if (projectId === "__studio_global__") return [];
  if (projectId === PROJ_ALPHA.id) {
    return [
      {
        id: "m-alpha-dir",
        memberId: "m-alpha-dir",
        projectId,
        kind: "bot",
        orgRole: "director",
        displayName: "Nova",
        title: "星际主管",
        slug: "nova",
        userId: null,
        enabled: true,
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: "m-alpha-dev",
        memberId: "m-alpha-dev",
        projectId,
        kind: "bot",
        orgRole: "member",
        displayName: "Kiro",
        title: "核心程序",
        slug: "kiro",
        userId: null,
        enabled: true,
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: "m-alpha-human",
        memberId: "m-alpha-human",
        projectId,
        kind: "human",
        orgRole: "owner",
        displayName: "林川",
        title: "制作人",
        slug: "linchuan",
        userId: TEST_USER.id,
        enabled: true,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ];
  }
  return [
    {
      id: "m-beta-dir",
      memberId: "m-beta-dir",
      projectId,
      kind: "bot",
      orgRole: "director",
      displayName: "Vega",
      title: "余烬主管",
      slug: "vega",
      userId: null,
      enabled: true,
      createdAt: NOW,
      updatedAt: NOW,
    },
    {
      id: "m-beta-dev",
      memberId: "m-beta-dev",
      projectId,
      kind: "bot",
      orgRole: "member",
      displayName: "Iris",
      title: "前端交互",
      slug: "iris",
      userId: null,
      enabled: true,
      createdAt: NOW,
      updatedAt: NOW,
    },
  ];
}

function makeThreadsFor(projectId: string) {
  if (projectId === "__studio_global__") return [];
  if (projectId === PROJ_ALPHA.id) {
    return [
      {
        id: "th-alpha-sync",
        projectId,
        kind: "channel",
        title: "核心玩法同步",
        participants: ["m-alpha-dir", "m-alpha-dev"],
        archivedAt: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ];
  }
  return [];
}

function makeKnowledgeFor(projectId: string) {
  if (projectId === PROJ_ALPHA.id) {
    return {
      workspaceRoot: "/repo/alpha",
      counts: { all: 2 },
      items: [
        {
          path: "docs/_ledger/CONSTRAINTS.md",
          name: "CONSTRAINTS.md",
          title: "硬约束账本",
          kind: "markdown",
          excerpt: "星际幸存者硬约束",
          updatedAt: NOW,
          sizeBytes: 1200,
        },
        {
          path: "docs/design/alpha-loop.md",
          name: "alpha-loop.md",
          title: "星际核心循环",
          kind: "markdown",
          excerpt: "核心战斗与掉落循环",
          updatedAt: NOW,
          sizeBytes: 2400,
        },
      ],
    };
  }
  return {
    workspaceRoot: "/repo/beta",
    counts: { all: 2 },
    items: [
      {
        path: "docs/_ledger/STATE_DIGEST.md",
        name: "STATE_DIGEST.md",
        title: "当前开发基线",
        kind: "markdown",
        excerpt: "余烬纪元开发基线",
        updatedAt: NOW,
        sizeBytes: 980,
      },
      {
        path: "docs/design/beta-cards.md",
        name: "beta-cards.md",
        title: "余烬出牌规则",
        kind: "markdown",
        excerpt: "出牌费用与手牌上限",
        updatedAt: NOW,
        sizeBytes: 1800,
      },
    ],
  };
}

function installFetch() {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const rawUrl =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(rawUrl, "http://127.0.0.1:3989");
    const pathname = url.pathname;

    if (pathname === "/api/auth/me") {
      return jsonResponse({ user: TEST_USER, producerMemberId: "m-owner" });
    }
    if (pathname === "/healthz") {
      return jsonResponse({ status: "ok", serverVersion: "0.8.1" });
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
          attentionProjects: 1,
          runningProjects: 2,
          runningAgents: 2,
          needsYou: 1,
          todaySpendUsd: 2.5,
          budgetRemainingPct: 88,
        },
        projects: [
          {
            pulse: {
              id: PROJ_ALPHA.id,
              projectId: PROJ_ALPHA.id,
              name: PROJ_ALPHA.name,
              projectName: PROJ_ALPHA.name,
              slug: PROJ_ALPHA.slug,
              description: PROJ_ALPHA.description,
              engineType: PROJ_ALPHA.engineType,
              projectStatus: "active",
              status: "needs_you",
              activeGoal: "M2",
              latestDigest: "武器合成框架待审",
              repoPath: null,
              icon: null,
              color: null,
              active: true,
              runningCount: 1,
              queuedCount: 0,
              attentionCount: 1,
              doneTodayCount: 1,
              doneCount: 4,
              totalCount: 6,
              reportCount: 1,
              updatedAt: NOW,
            },
            milestone: { id: "m2", title: "M2 战斗闭环", progressPct: 60, dueAt: NOW + 86_400_000 * 3 },
            keyItem: { id: "wi-a-1", key: "WI-101", title: "武器合成框架", priority: "p1", status: "in_progress" },
            directorSnippet: { text: "武器合成框架待审", at: NOW },
            runningMembers: [{ memberId: "m-alpha-dev", displayName: "Kiro", kind: "bot", avatar: { presetId: "b02" } }],
            needsYouCount: 1,
            todaySpendUsd: 1.5,
            health: "attention",
          },
          {
            pulse: {
              id: PROJ_BETA.id,
              projectId: PROJ_BETA.id,
              name: PROJ_BETA.name,
              projectName: PROJ_BETA.name,
              slug: PROJ_BETA.slug,
              description: PROJ_BETA.description,
              engineType: PROJ_BETA.engineType,
              projectStatus: "active",
              status: "working",
              activeGoal: "M1",
              latestDigest: "窄屏手势开发中",
              repoPath: null,
              icon: null,
              color: null,
              active: true,
              runningCount: 1,
              queuedCount: 0,
              attentionCount: 0,
              doneTodayCount: 0,
              doneCount: 2,
              totalCount: 4,
              reportCount: 0,
              updatedAt: NOW,
            },
            milestone: { id: "m1", title: "M1 移动体验", progressPct: 50, dueAt: NOW + 86_400_000 * 7 },
            keyItem: { id: "wi-b-1", key: "WI-201", title: "窄屏手势优化", priority: "p1", status: "in_progress" },
            directorSnippet: { text: "窄屏手势开发中", at: NOW },
            runningMembers: [{ memberId: "m-beta-dev", displayName: "Iris", kind: "bot", avatar: { presetId: "b04" } }],
            needsYouCount: 0,
            todaySpendUsd: 1.0,
            health: "normal",
          },
        ],
        needsYouWorkItems: [],
      });
    }
    if (pathname === "/api/dispatch/overview") {
      return jsonResponse({
        projects: [
          { projectId: PROJ_ALPHA.id, projectName: PROJ_ALPHA.name, runningCount: 1, pendingDecisionCount: 1 },
          { projectId: PROJ_BETA.id, projectName: PROJ_BETA.name, runningCount: 1, pendingDecisionCount: 0 },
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
        deliveries: [
          {
            delivery: {
              id: "del-alpha-1",
              messageId: "msg-alpha-1",
              projectId: PROJ_ALPHA.id,
              threadId: "th-alpha-sync",
              status: "unread",
              version: 1,
              createdAt: NOW,
            },
            message: {
              id: "msg-alpha-1",
              projectId: PROJ_ALPHA.id,
              threadId: "th-alpha-sync",
              subject: "武器合成阶段简报",
              bodyMd: "已完成核心数据结构设计",
              authorDisplayName: "Nova",
              createdAt: NOW,
            },
            projectName: PROJ_ALPHA.name,
            threadTitle: "核心玩法同步",
          },
        ],
        directorDigests: [],
        pendingMemberProposals: [],
      });
    }

    if (pathname === "/api/org/global/members") {
      return jsonResponse({ members: [] });
    }
    if (pathname === "/api/org/global/threads") {
      return jsonResponse({ threads: [] });
    }

    const projectMatch = pathname.match(/^\/api\/projects\/([^/]+)\/(.+)$/);
    if (projectMatch) {
      const pid = decodeURIComponent(projectMatch[1]!);
      const rest = projectMatch[2]!;
      if (rest === "org/members") {
        return jsonResponse({ members: makeMembersFor(pid) });
      }
      if (rest === "org/threads") {
        return jsonResponse({ threads: makeThreadsFor(pid) });
      }
      if (rest === "work-items") {
        return jsonResponse({ items: WORK_ITEMS_BY_PROJECT[pid] ?? [] });
      }
      const wiMatch = rest.match(/^work-items\/([^/]+)$/);
      if (wiMatch) {
        const wiId = decodeURIComponent(wiMatch[1]!);
        const item = (WORK_ITEMS_BY_PROJECT[pid] ?? []).find((w) => w.id === wiId);
        return jsonResponse({
          item: item ?? null,
          events: [],
          links: [],
          dependencies: [],
          subItems: (WORK_ITEMS_BY_PROJECT[pid] ?? []).filter((w) => w.parentItemId === wiId),
          taskReports: [],
          explorePlans: [],
        });
      }
      if (rest === "board/timeline") {
        const items = WORK_ITEMS_BY_PROJECT[pid] ?? [];
        return jsonResponse({
          projectId: pid,
          nowMs: NOW,
          rangeStartAt: NOW - 7 * 86_400_000,
          rangeEndAt: NOW + 14 * 86_400_000,
          rows: items.map((w) => ({
            id: w.id,
            kind: "work_item",
            title: w.title,
            key: `WI-${w.number}`,
            status: w.status,
            startAt: w.startAt,
            dueAt: w.dueAt,
            progressPct: 40,
            assigneeName: null,
            phaseName: w.phaseName,
            depth: 0,
            parentId: w.parentItemId,
          })),
          unscheduledRows: [],
          links: [],
        });
      }
      if (rest === "knowledge") {
        return jsonResponse(makeKnowledgeFor(pid));
      }
      if (rest === "knowledge/file") {
        const filePath = url.searchParams.get("path") ?? "docs/_ledger/CONSTRAINTS.md";
        return jsonResponse({
          path: filePath,
          name: filePath.split("/").pop() ?? "doc.md",
          kind: "markdown",
          content: `# ${pid}\n\n文件：${filePath}`,
          updatedAt: NOW,
          sizeBytes: 120,
        });
      }
      if (rest === "dispatch") {
        return jsonResponse({
          thread: {
            projectId: pid,
            status: "idle",
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            activeGoal: `${pid} 主目标`,
            latestDigest: `${pid} 最新汇报`,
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
      if (rest === "task-reports") {
        return jsonResponse({ reports: [] });
      }
      if (rest === "harness") {
        return jsonResponse({ plans: [] });
      }
      if (rest === "preview" || rest === "preview/artifacts") {
        return jsonResponse({ items: [], artifacts: [], screenshots: [], reports: [] });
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
    });
  });
}

function expectStillAllProjects() {
  const trigger = screen.getByTestId("project-switcher-trigger");
  expect(trigger).toHaveAttribute("data-scope", "all");
  expect(trigger.getAttribute("aria-label") ?? "").toContain("全部项目");
}

function renderApp() {
  return render(
    <ToastProvider>
      <App />
    </ToastProvider>,
  );
}

describe("All Projects scope stays global across all 7 domains", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem("gamestudio_v8_all_projects_scope", "true");
    window.innerWidth = 1440;
    window.innerHeight = 900;
    vi.stubGlobal("WebSocket", QuietWebSocket as unknown as typeof WebSocket);
    resetAllProjectsSubViewForTests();
    resetAllProjectsInlineStateForTests();
    resetInboxCategoryFilterForTests();
    resetScopedWorkItemsCacheForTests();
    installFetch();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    resetAllProjectsSubViewForTests();
    resetAllProjectsInlineStateForTests();
    resetInboxCategoryFilterForTests();
    resetScopedWorkItemsCacheForTests();
  });

  it("keeps data-scope='all' across Comm, Tasks, Board, Docs, Preview, Team, and Inbox until explicit switcher exit", async () => {
    renderApp();

    await waitFor(() => {
      expect(screen.getByTestId("project-switcher-trigger")).toBeInTheDocument();
    });
    expectStillAllProjects();

    // 1. Global Comm: direct click project opens supervisor inline; expand opens member & group inline; 0-group project hides groups
    fireEvent.click(screen.getByTestId("rail-nav-comm"));
    await waitFor(() => {
      expect(screen.getByTestId("col2-global-comm-panel")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId(`col2-global-comm-project-${PROJ_BETA.id}`));
    await waitFor(() => {
      expect(screen.getByTestId("supervisor-report-view")).toBeInTheDocument();
    });
    expectStillAllProjects();

    fireEvent.click(screen.getByTestId(`col2-global-comm-project-expand-${PROJ_ALPHA.id}`));
    await waitFor(() => {
      expect(
        screen.getByTestId(`col2-global-comm-member-${PROJ_ALPHA.id}-m-alpha-dev`),
      ).toBeInTheDocument();
    });
    const alphaChildren = screen.getByTestId(`col2-global-comm-project-children-${PROJ_ALPHA.id}`);
    expect(within(alphaChildren).getByTestId(`col2-global-comm-group-${PROJ_ALPHA.id}-th-alpha-sync`)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId(`col2-global-comm-member-${PROJ_ALPHA.id}-m-alpha-dev`));
    await waitFor(() => {
      expect(screen.getByTestId("member-chat-view")).toBeInTheDocument();
    });
    expectStillAllProjects();

    fireEvent.click(screen.getByTestId(`col2-global-comm-group-${PROJ_ALPHA.id}-th-alpha-sync`));
    await waitFor(() => {
      expect(screen.getByTestId("group-chat-view")).toBeInTheDocument();
    });
    expectStillAllProjects();

    fireEvent.click(screen.getByTestId(`col2-global-comm-project-expand-${PROJ_BETA.id}`));
    await waitFor(() => {
      expect(
        screen.getByTestId(`col2-global-comm-member-${PROJ_BETA.id}-m-beta-dev`),
      ).toBeInTheDocument();
    });
    const betaChildren = screen.getByTestId(`col2-global-comm-project-children-${PROJ_BETA.id}`);
    expect(betaChildren.querySelectorAll(`[data-testid^="col2-global-comm-group-${PROJ_BETA.id}-"]`)).toHaveLength(0);
    expectStillAllProjects();

    // 2. Global Tasks: cross-project list with project micro-badges, filter, subtask expand, inline WorkItemDetailCanvas
    fireEvent.click(screen.getByTestId("rail-nav-tasks"));
    await waitFor(() => {
      expect(screen.getByTestId("col2-global-tasks-panel")).toBeInTheDocument();
      expect(screen.getByTestId("col2-work-item-wi-a-1")).toBeInTheDocument();
      expect(screen.getByTestId("col2-work-item-wi-b-1")).toBeInTheDocument();
    });
    expect(screen.getByTestId("col2-task-project-badge-wi-a-1")).toHaveTextContent(PROJ_ALPHA.name);
    expect(screen.getByTestId("col2-task-project-badge-wi-b-1")).toHaveTextContent(PROJ_BETA.name);
    expect(screen.getByTestId("col2-work-expand-wi-a-1")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("col2-work-expand-wi-a-1"));
    await waitFor(() => {
      expect(screen.getByTestId("col2-work-subitem-wi-a-2")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("col2-global-tasks-project-filter"));
    await waitFor(() => {
      expect(screen.getByTestId(`col2-global-tasks-project-opt-${PROJ_BETA.id}`)).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId(`col2-global-tasks-project-opt-${PROJ_BETA.id}`));
    await waitFor(() => {
      expect(screen.queryByTestId("col2-work-item-wi-a-1")).not.toBeInTheDocument();
      expect(screen.getByTestId("col2-work-item-wi-b-1")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("col2-work-item-wi-b-1"));
    await waitFor(() => {
      expect(screen.getByTestId("work-item-detail-canvas")).toBeInTheDocument();
      expect(screen.getByTestId("work-detail-project-context")).toHaveTextContent(PROJ_BETA.name);
    });
    expectStillAllProjects();

    // 3. Global Board: cross-project 4-column board + list/gantt/dependency + card click stays global + pulse card stays global
    fireEvent.click(screen.getByTestId("project-view-tab-board"));
    await waitFor(() => {
      expect(screen.getByTestId("global-overview-view")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId(`project-pulse-open-${PROJ_ALPHA.id}`));
    await waitFor(() => {
      const boardHome = screen.getByTestId("v3-project-board-home");
      expect(boardHome).toHaveAttribute("data-board-scope", "all");
    });
    expectStillAllProjects();

    // Reset board filter to all so both projects show
    fireEvent.click(screen.getByTestId("global-board-project-filter"));
    await waitFor(() => {
      expect(screen.getByTestId("global-board-project-opt-all")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("global-board-project-opt-all"));
    await waitFor(() => {
      expect(screen.getAllByTestId("work-item-project-badge").length).toBeGreaterThanOrEqual(2);
    });

    fireEvent.click(screen.getByTestId("board-view-switcher-list"));
    await waitFor(() => {
      expect(screen.getAllByTestId("list-work-item-project-badge").length).toBeGreaterThanOrEqual(1);
    });
    fireEvent.click(screen.getByTestId("board-view-switcher-gantt"));
    await waitFor(() => {
      expect(screen.getByTestId("v3-project-board-home")).toHaveAttribute("data-board-scope", "all");
    });
    fireEvent.click(screen.getByTestId("board-view-switcher-dependency"));
    await waitFor(() => {
      expect(screen.getByTestId("v3-project-board-home")).toHaveAttribute("data-board-scope", "all");
    });
    fireEvent.click(screen.getByTestId("board-view-switcher-kanban"));
    await waitFor(() => {
      expect(screen.getByText("窄屏手势优化")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByText("窄屏手势优化"));
    await waitFor(() => {
      expect(screen.getByTestId("work-item-detail-canvas")).toBeInTheDocument();
      expect(screen.getByTestId("work-detail-project-context")).toHaveTextContent(PROJ_BETA.name);
    });
    expectStillAllProjects();

    // 4. Global Docs: collapsed by default, expand beta -> bucket -> click doc stays global
    fireEvent.click(screen.getByTestId("rail-nav-docs"));
    await waitFor(() => {
      expect(screen.getByTestId("col2-global-docs-panel")).toBeInTheDocument();
      expect(screen.getByTestId(`col2-global-docs-project-${PROJ_BETA.id}`)).toBeInTheDocument();
    });
    expect(screen.queryByTestId(`col2-docs-group-ledgers-${PROJ_BETA.id}`)).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId(`col2-global-docs-project-toggle-${PROJ_BETA.id}`));
    await waitFor(() => {
      expect(screen.getByTestId(`col2-docs-group-ledgers-toggle-${PROJ_BETA.id}`)).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId(`col2-docs-group-ledgers-toggle-${PROJ_BETA.id}`));
    await waitFor(() => {
      expect(screen.getByTestId("col2-docs-ledger-STATE_DIGEST.md")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("col2-docs-ledger-STATE_DIGEST.md"));
    await waitFor(() => {
      expect(screen.getByTestId("all-projects-docs-view")).toHaveAttribute("data-project-id", PROJ_BETA.id);
    });
    expectStillAllProjects();

    // 5. Global Preview: click project loads ProjectPreviewView inline staying global
    fireEvent.click(screen.getByTestId("v1-nav-preview"));
    await waitFor(() => {
      expect(screen.getByTestId("col2-global-preview-panel")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId(`col2-global-preview-project-${PROJ_ALPHA.id}`));
    await waitFor(() => {
      expect(screen.getByTestId("all-projects-preview-view")).toHaveAttribute("data-project-id", PROJ_ALPHA.id);
    });
    expectStillAllProjects();

    // 6. Global Team & Inbox stay global
    fireEvent.click(screen.getByTestId("project-view-tab-team"));
    await waitFor(() => {
      expect(screen.getByTestId("col2-global-team-panel")).toBeInTheDocument();
    });
    for (const tool of ["member_templates", "capabilities", "nodes", "workflows"]) {
      const btn = screen.queryByTestId(`col2-studio-tool-${tool}`);
      if (btn) {
        fireEvent.click(btn);
        expectStillAllProjects();
      }
    }
    fireEvent.click(screen.getByTestId("v1-nav-inbox"));
    await waitFor(() => {
      expect(screen.getByTestId("project-switcher-trigger")).toHaveAttribute("data-scope", "all");
    });
    expectStillAllProjects();

    // 6b. Opening Creator Studio from Switcher footer keeps data-scope='all', then clicking a rail domain stays 'all'
    fireEvent.click(screen.getByTestId("project-switcher-trigger"));
    await waitFor(() => {
      expect(screen.getByTestId("project-switcher-creator-studio")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("project-switcher-creator-studio"));
    await waitFor(() => {
      expect(screen.getByTestId("game-creator-studio")).toBeInTheDocument();
    });
    expectStillAllProjects();
    fireEvent.click(screen.getByTestId("v1-nav-inbox"));
    await waitFor(() => {
      expect(screen.queryByTestId("game-creator-studio")).toBeNull();
    });
    expectStillAllProjects();

    // 7. Explicit exit via top-left switcher exits "all" scope
    fireEvent.click(screen.getByTestId("project-switcher-trigger"));
    await waitFor(() => {
      expect(screen.getByTestId(`project-switcher-item-${PROJ_ALPHA.id}`)).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId(`project-switcher-item-${PROJ_ALPHA.id}`));
    await waitFor(() => {
      expect(screen.getByTestId("project-switcher-trigger")).not.toHaveAttribute("data-scope", "all");
    });
  });
});
