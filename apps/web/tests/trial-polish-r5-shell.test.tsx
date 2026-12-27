import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  DirectorDailyDigest,
  Project,
  ProjectOrgMember,
  User,
} from "@gamestudio/protocol";
import { App } from "../src/App";
import { ToastProvider } from "../src/components/ui/Toast";
import { HeaderUtilityClusterProvider } from "../src/components/right-dock";
import { SupervisorReportView } from "../src/components/v3/comm/SupervisorReportView";
import { MemberChatView } from "../src/components/v3/comm/MemberChatView";
import { GroupChatView } from "../src/components/v3/comm/GroupChatView";
import { AllProjectsCommView } from "../src/components/v3/global/AllProjectsCommView";
import { GlobalCommCol2Panel } from "../src/components/v3/global/GlobalCommCol2Panel";
import { GlobalSidebar } from "../src/components/v3/global/GlobalSidebar";
import { CommandPalette } from "../src/components/v3/overlays/CommandPalette";
import { MobileStudioPagesList } from "../src/components/v3/mobile/MobileStudioPagesList";
import { StudioCenterCol2Panel } from "../src/components/v3/shell/col2/StudioCenterCol2Panel";
import { resetAllProjectsSubViewForTests } from "../src/components/v3/shell/Col2DomainHost";
import { api } from "../src/lib/api";
import * as threadsApi from "../src/lib/api-v3/threads";
import type { OrgThreadV3 } from "../src/lib/api-v3/threads";
import { resolveInitialStudioTab } from "../src/lib/mobile-navigation";
import { RightDockActionsContext } from "../src/lib/right-dock";
import {
  DEFAULT_SPATIAL_LAYOUT_V5,
  SPATIAL_LAYOUT_V5_STORAGE_KEY,
  readPersistedSpatialLayoutV5,
  resolveSpatialLayoutV5,
  setCol1UserExpanded,
  setCol2UserOpen,
  setCol4OpenState,
  toggleCol2UserOpen,
  writePersistedSpatialLayoutV5,
} from "../src/lib/spatial-layout-v5";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import { UI_HELP_COPY } from "../src/lib/ui-help-copy";
import {
  getAllProjectsInlineState,
  getAllProjectsSubViewSnapshot,
  setAllProjectsCommSubView,
  setGlobalCommTarget,
} from "../src/lib/v3/workspace-scope";

const NOW = 1_766_800_000_000;

const TEST_USER: User = {
  id: "u-r5",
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

const PROJECT_A: Project = {
  id: "p-r5-a",
  name: "星际幸存者",
  slug: "star-survivor",
  description: "动作射击",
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

const PROJECT_B: Project = {
  id: "p-r5-b",
  name: "潮汐工坊",
  slug: "tide-workshop",
  description: "模拟经营",
  engineType: "web",
  priority: 80,
  status: "active",
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: NOW,
  updatedAt: NOW,
};

const DIRECTOR: ProjectOrgMember = {
  memberId: "m-dir",
  projectId: PROJECT_A.id,
  kind: "bot",
  orgRole: "director",
  displayName: "Nova",
  title: "项目主管",
  enabled: true,
} as ProjectOrgMember;

const MEMBER_KIRO: ProjectOrgMember = {
  memberId: "m-kiro",
  projectId: PROJECT_A.id,
  kind: "bot",
  orgRole: "member",
  displayName: "Kiro",
  title: "核心程序",
  enabled: true,
} as ProjectOrgMember;

const MEMBER_MOMO: ProjectOrgMember = {
  memberId: "m-momo",
  projectId: PROJECT_A.id,
  kind: "human",
  orgRole: "member",
  displayName: "Momo",
  title: "策划",
  enabled: true,
} as ProjectOrgMember;

const SAMPLE_DIGEST: DirectorDailyDigest = {
  projectId: PROJECT_A.id,
  dateKey: "2026-12-28",
  windowHours: 24,
  completed: [{ itemId: "wi-done-1", number: 1, title: "物理校准" }],
  inProgressCount: 2,
  risksAndBlocked: [],
  budgetSummary: {
    ticketsDispatchedInWindow: 3,
    estimatedCostUsd: null,
  },
  projectProgressPct: 45,
} as unknown as DirectorDailyDigest;

const GROUP_THREAD: OrgThreadV3 = {
  id: "grp-r5",
  projectId: PROJECT_A.id,
  kind: "channel",
  title: "核心战斗群",
  description: "讨论技能与打击感",
  participants: [DIRECTOR.memberId, MEMBER_KIRO.memberId],
  ownerMemberId: null,
  workItemId: null,
  isPrivate: false,
  settings: { mentionOnly: true },
  version: 1,
  createdByMemberId: "m-owner",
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

function makePartialStudio(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
  return {
    user: TEST_USER,
    projects: [PROJECT_A, PROJECT_B],
    selectedProjectId: PROJECT_A.id,
    activeTab: "chat",
    projectViewMode: "comm",
    rightDockOpen: false,
    rightDockTabs: [],
    activeRightDockTab: null,
    activeRightDockTabId: null,
    rightDockWide: false,
    studioPlugins: [],
    discussions: [
      {
        id: "disc-legacy-1",
        projectId: PROJECT_A.id,
        title: "旧版讨论室议题",
        status: "active",
        createdAt: NOW,
        updatedAt: NOW,
      },
    ],
    skills: [],
    members: [DIRECTOR, MEMBER_KIRO, MEMBER_MOMO],
    currentMemberId: "m-owner",
    dispatchOverview: {
      projects: [],
      pendingDecisions: [],
      pendingEvolutionCount: 0,
      globalThread: null,
    },
    inbox: { blockers: [], gates: [] },
    dagByProject: {},
    studioSettings: {},
    orgFeatureFlags: {},
    openRightDockPane: vi.fn(() => "rd-1"),
    openRightDock: vi.fn(),
    closeRightDock: vi.fn(),
    openSettings: vi.fn(),
    setActiveTab: vi.fn(),
    setSelectedDiscussionId: vi.fn(),
    openCreateProjectModal: vi.fn(),
    openProjectView: vi.fn(),
    can: () => true,
    wsStatus: "connected",
    sendShortcut: "enter",
    proMode: false,
    ...overrides,
  } as unknown as StudioContextValue;
}

function installAppFetch() {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const rawUrl =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const pathname = new URL(rawUrl, "http://127.0.0.1:3900").pathname;
    if (pathname === "/api/auth/me") {
      return jsonResponse({ user: TEST_USER, producerMemberId: "m-owner" });
    }
    if (pathname === "/healthz") {
      return jsonResponse({ status: "ok", serverVersion: "0.8.1" });
    }
    if (pathname === "/api/projects") {
      return jsonResponse({ projects: [PROJECT_A, PROJECT_B] });
    }
    if (pathname === "/api/plugins") {
      return jsonResponse({ plugins: [] });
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
        projects: [],
        needsYouWorkItems: [],
      });
    }
    if (pathname === "/api/dispatch/overview") {
      return jsonResponse({ projects: [], pendingDecisions: [] });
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
    if (pathname.endsWith("/org/members")) {
      return jsonResponse({ members: [DIRECTOR, MEMBER_KIRO, MEMBER_MOMO] });
    }
    if (pathname.endsWith("/org/threads")) {
      return jsonResponse({ threads: [GROUP_THREAD] });
    }
    if (pathname.endsWith("/org/messages")) {
      return jsonResponse({ messages: [] });
    }
    if (pathname.endsWith("/knowledge")) {
      return jsonResponse({ workspaceRoot: "/repo", counts: { all: 0 }, items: [] });
    }
    if (pathname.endsWith("/work-items")) {
      return jsonResponse({ items: [] });
    }
    if (pathname.endsWith("/dispatch")) {
      return jsonResponse({
        thread: {
          projectId: PROJECT_A.id,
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
    if (pathname === "/api/global/dispatch") {
      return jsonResponse({
        thread: {
          id: "global-thread",
          status: "idle",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          latestDigest: "",
          lastError: null,
          createdAt: NOW,
          updatedAt: NOW,
        },
        messages: [],
        jobs: [],
      });
    }
    if (pathname === "/api/settings") {
      return jsonResponse({
        settings: {
          outputLanguage: "zh-CN",
        },
      });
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
      reports: [],
    });
  });
}

describe("R5 Shell Drag, Header Clean & Discussions Removal", () => {
  const originalWs = globalThis.WebSocket;
  const originalWidth = window.innerWidth;

  beforeEach(() => {
    window.localStorage.clear();
    resetAllProjectsSubViewForTests();
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1440,
    });
    globalThis.WebSocket = QuietWebSocket as unknown as typeof WebSocket;
  });

  afterEach(() => {
    globalThis.WebSocket = originalWs;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: originalWidth,
    });
    vi.restoreAllMocks();
  });

  it("Req 1: keeps SupervisorReportView header clean with only single [◫] toggle when collapsed and 0 when expanded, while brief card still opens RightDock", () => {
    const openRightDockPane = vi.fn(() => "rd-1");
    const dockActions = {
      openRightDockPane,
      openExternalLink: vi.fn(),
      openDocument: vi.fn(),
      openWorkItem: vi.fn(),
      openTaskReport: vi.fn(),
      openWorkerSession: vi.fn(),
    };

    const { rerender } = render(
      <StudioContext.Provider value={makePartialStudio({ rightDockOpen: false })}>
        <RightDockActionsContext.Provider value={dockActions as never}>
          <HeaderUtilityClusterProvider>
            <SupervisorReportView
              projectId={PROJECT_A.id}
              directorMember={DIRECTOR}
              initialDigest={SAMPLE_DIGEST}
              chatSlot={<div data-testid="mock-sup-chat">chat</div>}
            />
          </HeaderUtilityClusterProvider>
        </RightDockActionsContext.Provider>
      </StudioContext.Provider>,
    );

    const header = screen.getByTestId("supervisor-report-header");
    expect(within(header).queryByTestId("supervisor-open-overview-dock")).toBeNull();
    expect(within(header).queryByTestId("supervisor-open-director-profile")).toBeNull();
    expect(within(header).queryByText("简报详情")).toBeNull();
    expect(within(header).queryByText("成员列表")).toBeNull();
    const rightSlot = header.querySelector('[data-unified-chat-header-right="true"]');
    expect(rightSlot).not.toBeNull();
    expect(rightSlot!.querySelectorAll("button")).toHaveLength(1);
    expect(within(header).getByTestId("header-tool-dock-toggle")).toBeInTheDocument();

    // Expanding SupervisorBriefCard and clicking a work item link still opens RightDock
    fireEvent.click(screen.getByTestId("supervisor-brief-toggle"));
    fireEvent.click(screen.getByRole("button", { name: /WI-1 物理校准/ }));
    expect(openRightDockPane).toHaveBeenCalledWith({
      kind: "work_item",
      payload: { projectId: PROJECT_A.id, itemId: "wi-done-1" },
    });

    // When col4Open=true, top-right hides the duplicate toggle completely
    rerender(
      <StudioContext.Provider value={makePartialStudio({ rightDockOpen: true })}>
        <RightDockActionsContext.Provider value={dockActions as never}>
          <HeaderUtilityClusterProvider>
            <SupervisorReportView
              projectId={PROJECT_A.id}
              directorMember={DIRECTOR}
              initialDigest={SAMPLE_DIGEST}
              chatSlot={<div data-testid="mock-sup-chat">chat</div>}
            />
          </HeaderUtilityClusterProvider>
        </RightDockActionsContext.Provider>
      </StudioContext.Provider>,
    );
    const expandedRight = screen
      .getByTestId("supervisor-report-header")
      .querySelector('[data-unified-chat-header-right="true"]');
    expect(expandedRight?.querySelectorAll("button").length ?? 0).toBe(0);
  });

  it("Req 1: keeps MemberChatView header clean with only [◫] and retains profile/new-session/search via leading avatar & title menu", async () => {
    vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
      thread: { id: "dm-1" } as never,
      messages: [],
    });
    const openRightDockPane = vi.fn(() => "rd-mem");
    const dockActions = {
      openRightDockPane,
      openExternalLink: vi.fn(),
      openDocument: vi.fn(),
      openWorkItem: vi.fn(),
      openTaskReport: vi.fn(),
      openWorkerSession: vi.fn(),
    };
    const user = userEvent.setup();
    render(
      <StudioContext.Provider value={makePartialStudio({ rightDockOpen: false })}>
        <RightDockActionsContext.Provider value={dockActions as never}>
          <HeaderUtilityClusterProvider>
            <MemberChatView
              projectId={PROJECT_A.id}
              member={MEMBER_KIRO}
              sessions={[
                {
                  id: "dm-1",
                  projectId: PROJECT_A.id,
                  kind: "dm",
                  title: "架构沟通",
                  participants: [MEMBER_KIRO.memberId],
                  ownerMemberId: null,
                  workItemId: null,
                  isPrivate: true,
                  version: 1,
                  createdByMemberId: "m-owner",
                  createdAt: NOW,
                  updatedAt: NOW,
                },
              ]}
              activeThreadId="dm-1"
            />
          </HeaderUtilityClusterProvider>
        </RightDockActionsContext.Provider>
      </StudioContext.Provider>,
    );

    const header = screen.getByTestId("member-chat-header");
    expect(within(header).queryByTestId("member-chat-open-profile-btn")).toBeNull();
    expect(within(header).queryByTestId("member-chat-new-session-btn")).toBeNull();
    expect(within(header).queryByTestId("member-chat-search-toggle")).toBeNull();
    const rightSlot = header.querySelector('[data-unified-chat-header-right="true"]');
    expect(rightSlot?.querySelectorAll("button")).toHaveLength(1);
    expect(within(header).getByTestId("header-tool-dock-toggle")).toBeInTheDocument();

    // Leading avatar opens member profile
    await user.click(within(header).getByTestId("member-chat-leading-profile-btn"));
    expect(openRightDockPane).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "member_profile" }),
    );

    // Title menu retains profile, new session, search
    await user.click(within(header).getByTestId("member-chat-title-trigger"));
    expect(await screen.findByTestId("member-chat-menu-profile")).toBeInTheDocument();
    expect(screen.getByTestId("member-chat-menu-new-session")).toBeInTheDocument();
    expect(screen.getByTestId("member-chat-menu-search")).toBeInTheDocument();
  });

  it("Req 1: keeps GroupChatView header clean with only [◫] and provides member add/remove in group-info-dialog", async () => {
    vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
      thread: GROUP_THREAD as never,
      messages: [],
    });
    const updateThreadSpy = vi
      .spyOn(threadsApi, "updateThread")
      .mockImplementation(async (_pid, _tid, patch) => {
        if (patch.addParticipants?.length) {
          return {
            ...GROUP_THREAD,
            participants: [...(GROUP_THREAD.participants ?? []), ...patch.addParticipants],
          };
        }
        if (patch.removeParticipants?.length) {
          return {
            ...GROUP_THREAD,
            participants: (GROUP_THREAD.participants ?? []).filter(
              (id) => !patch.removeParticipants!.includes(id),
            ),
          };
        }
        return { ...GROUP_THREAD, ...patch } as OrgThreadV3;
      });
    const onThreadUpdated = vi.fn();
    const user = userEvent.setup();

    render(
      <StudioContext.Provider value={makePartialStudio({ rightDockOpen: false })}>
        <RightDockActionsContext.Provider
          value={{ openRightDockPane: vi.fn(), openExternalLink: vi.fn() } as never}
        >
          <HeaderUtilityClusterProvider>
            <GroupChatView
              projectId={PROJECT_A.id}
              thread={GROUP_THREAD}
              members={[DIRECTOR, MEMBER_KIRO, MEMBER_MOMO]}
              onThreadUpdated={onThreadUpdated}
            />
          </HeaderUtilityClusterProvider>
        </RightDockActionsContext.Provider>
      </StudioContext.Provider>,
    );

    const header = screen.getByTestId("group-chat-header");
    expect(within(header).queryByTestId("group-search-toggle")).toBeNull();
    expect(within(header).queryByTestId("group-open-thread-dock-btn")).toBeNull();
    expect(within(header).queryByTestId("group-settings-trigger")).toBeNull();
    expect(within(header).queryByText("成员列表")).toBeNull();
    const rightSlot = header.querySelector('[data-unified-chat-header-right="true"]');
    expect(rightSlot?.querySelectorAll("button")).toHaveLength(1);
    expect(within(header).getByTestId("header-tool-dock-toggle")).toBeInTheDocument();

    // Open quiet group info & members modal from title trigger
    await user.click(within(header).getByTestId("group-info-trigger"));
    const dialog = await screen.findByTestId("group-info-dialog");
    expect(within(dialog).getByTestId("group-info-members-section")).toBeInTheDocument();

    await user.click(within(dialog).getByTestId(`group-member-add-${MEMBER_MOMO.memberId}`));
    await waitFor(() => {
      expect(updateThreadSpy).toHaveBeenCalledWith(PROJECT_A.id, GROUP_THREAD.id, {
        addParticipants: [MEMBER_MOMO.memberId],
      });
    });

    await user.click(within(dialog).getByTestId(`group-member-remove-${MEMBER_KIRO.memberId}`));
    await waitFor(() => {
      expect(updateThreadSpy).toHaveBeenCalledWith(PROJECT_A.id, GROUP_THREAD.id, {
        removeParticipants: [MEMBER_KIRO.memberId],
      });
    });
  });

  it("Req 2: removes 方案讨论室 across visible surfaces, keeps 全局调度, and falls back legacy routes safely", () => {
    const studio = makePartialStudio();

    const { unmount: u1 } = render(
      <StudioContext.Provider value={studio}>
        <GlobalCommCol2Panel projects={[PROJECT_A, PROJECT_B]} />
      </StudioContext.Provider>,
    );
    expect(screen.queryByTestId("col2-studio-tool-discussions")).toBeNull();
    expect(screen.queryByText("方案讨论室")).toBeNull();
    expect(screen.getByTestId("col2-studio-tool-global_chat")).toBeInTheDocument();
    u1();

    const { unmount: u2 } = render(
      <StudioContext.Provider value={studio}>
        <AllProjectsCommView projects={[PROJECT_A, PROJECT_B]} isMobileViewport />
      </StudioContext.Provider>,
    );
    expect(screen.queryByTestId("mobile-global-comm-tab-discussions")).toBeNull();
    expect(screen.queryByText("方案讨论室")).toBeNull();
    expect(screen.getByTestId("mobile-global-comm-tab-global_chat")).toBeInTheDocument();
    u2();

    const { unmount: u3 } = render(
      <StudioContext.Provider value={studio}>
        <CommandPalette open onClose={vi.fn()} />
      </StudioContext.Provider>,
    );
    expect(screen.queryByText("方案讨论室")).toBeNull();
    expect(screen.getByText("全局调度")).toBeInTheDocument();
    u3();

    const { unmount: u4 } = render(
      <StudioContext.Provider value={studio}>
        <GlobalSidebar />
      </StudioContext.Provider>,
    );
    expect(screen.queryByText("方案讨论室")).toBeNull();
    expect(screen.getByTestId("global-sidebar-nav-global-chat")).toBeInTheDocument();
    u4();

    const { unmount: u5 } = render(
      <StudioContext.Provider value={studio}>
        <StudioCenterCol2Panel projectId={null} project={null} />
      </StudioContext.Provider>,
    );
    expect(screen.queryByTestId("col2-studio-tool-discussions")).toBeNull();
    expect(screen.queryByText("方案讨论室")).toBeNull();
    expect(screen.getByTestId("col2-studio-tool-global_chat")).toBeInTheDocument();
    u5();

    const { unmount: u6 } = render(
      <StudioContext.Provider value={studio}>
        <MobileStudioPagesList />
      </StudioContext.Provider>,
    );
    expect(screen.queryByText("方案讨论室")).toBeNull();
    expect(screen.getByText("全局调度")).toBeInTheDocument();
    u6();

    // Graceful fallbacks for stale saved tabs/targets
    expect(
      resolveInitialStudioTab({
        savedTab: "discussions",
        isMobile: false,
        mobileHomeMigrated: true,
      }),
    ).toBe("global_chat");
    expect(
      resolveInitialStudioTab({
        savedTab: "global_discussions",
        isMobile: false,
        mobileHomeMigrated: true,
      }),
    ).toBe("global_chat");
    setGlobalCommTarget({ kind: "discussions" });
    expect(getAllProjectsInlineState().commTarget.kind).toBe("global_chat");
    setAllProjectsCommSubView("discussions");
    expect(getAllProjectsSubViewSnapshot().comm).toBe("global_chat");
  });

  it("Req 3 & 4: spatial layout ignores historical col2Collapsed/col2UserPrefOpen:false and initializes Col 1 strictly from default mode key", () => {
    const memory = new Map<string, string>();
    const storage = {
      getItem: (k: string) => memory.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memory.set(k, v);
      },
    };
    memory.set(
      SPATIAL_LAYOUT_V5_STORAGE_KEY,
      JSON.stringify({
        col1UserPrefExpanded: true,
        col2UserPrefOpen: false,
        col2Collapsed: true,
        col2DesiredWidth: 288,
        col4DesiredWidth: 440,
      }),
    );

    // Without default mode key -> Col 1 defaults to "rail" (52px); Col 2 stays open!
    const restoredDefault = readPersistedSpatialLayoutV5(storage);
    expect(restoredDefault.col1Mode).toBe("rail");
    expect(restoredDefault.col1UserPrefExpanded).toBe(false);
    expect(restoredDefault.col2Open).toBe(true);
    expect(restoredDefault.col2UserPrefOpen).toBe(true);
    expect(restoredDefault.col2DesiredWidth).toBe(288);
    expect(restoredDefault.col4DesiredWidth).toBe(440);
    expect(restoredDefault.col4Open).toBe(false);

    // With default mode key = "expanded" -> cold start expands Col 1
    memory.set("gamestudio_col1_default_mode", "expanded");
    const restoredExpanded = readPersistedSpatialLayoutV5(storage);
    expect(restoredExpanded.col1Mode).toBe("expanded");
    expect(restoredExpanded.col1UserPrefExpanded).toBe(true);

    // writePersistedSpatialLayoutV5 must never overwrite cold-start default key
    writePersistedSpatialLayoutV5(
      setCol1UserExpanded(setCol2UserOpen(restoredExpanded, false), false),
      storage,
    );
    expect(memory.get("gamestudio_col1_default_mode")).toBe("expanded");

    // toggleCol2UserOpen / setCol2UserOpen cannot collapse Col 2
    expect(toggleCol2UserOpen(restoredDefault).col2Open).toBe(true);
    expect(setCol2UserOpen(restoredDefault, false).col2UserPrefOpen).toBe(true);

    // At 1024px with Col 4 open, Col 2 stays visible (never auto-collapsed to 0px)
    const n1024 = resolveSpatialLayoutV5({
      viewportWidth: 1024,
      state: setCol4OpenState(DEFAULT_SPATIAL_LAYOUT_V5, true),
    });
    expect(n1024.col2EffectiveOpen).toBe(true);
    expect(n1024.col2AutoCollapsed).toBe(false);
    expect(n1024.col2Width).toBeGreaterThanOrEqual(220);

    // col4Open && vw <= 1680 still auto-collapses Col 1 (180 -> 52px)
    const autoCol1 = resolveSpatialLayoutV5({
      viewportWidth: 1440,
      state: setCol4OpenState(setCol1UserExpanded(DEFAULT_SPATIAL_LAYOUT_V5, true), true),
    });
    expect(autoCol1.col1Width).toBe(52);
    expect(autoCol1.col1AutoCollapsed).toBe(true);
  });

  it("Req 3 & 4: App shell removes Col 1/Col 2 collapse buttons, drags Col 1 52↔180, ignores ⌘B, saves settings default without overwriting on drag, and keeps full-width views clean", async () => {
    window.localStorage.setItem("gamestudio_selected_project_id", PROJECT_A.id);
    window.localStorage.setItem(
      SPATIAL_LAYOUT_V5_STORAGE_KEY,
      JSON.stringify({ col2UserPrefOpen: false, col2DesiredWidth: 260 }),
    );
    installAppFetch();
    const user = userEvent.setup();

    render(
      <ToastProvider>
        <App />
      </ToastProvider>,
    );

    const rail = await screen.findByTestId("primary-icon-rail");
    expect(within(rail).queryByTestId("rail-expand-toggle")).toBeNull();
    expect(rail).toHaveAttribute("data-col1-mode", "rail");
    const col1Handle = within(rail).getByTestId("col1-resize-handle");
    expect(col1Handle).toHaveAttribute("role", "separator");

    // Drag Col 1 right past 116px threshold -> expands to 180px without mutating default key
    fireEvent.mouseDown(col1Handle, { button: 0, clientX: 52 });
    fireEvent.mouseMove(window, { clientX: 140 });
    fireEvent.mouseUp(window, { clientX: 140 });
    expect(rail).toHaveAttribute("data-col1-mode", "expanded");
    expect(window.localStorage.getItem("gamestudio_col1_default_mode")).toBeNull();

    // Double click toggles back to 52px
    fireEvent.doubleClick(col1Handle);
    expect(rail).toHaveAttribute("data-col1-mode", "rail");

    // Col 2 stays open despite persisted col2UserPrefOpen: false, has NO collapse/restore button, ignores ⌘B
    expect(await screen.findByTestId("col2-domain-host")).toBeInTheDocument();
    expect(screen.queryByTestId("sidebar-collapse-button")).toBeNull();
    expect(screen.queryByTestId("col3-restore-col2-btn")).toBeNull();
    expect(screen.getByTestId("left-sidebar-resize-handle")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "b", code: "KeyB", metaKey: true });
    expect(screen.getByTestId("col2-domain-host")).toBeInTheDocument();

    // Settings exposes 「左侧导航栏默认状态」 and previews immediately
    await user.click(within(rail).getByTestId("account-menu-trigger"));
    await user.click(within(await screen.findByTestId("account-menu-popover")).getByTestId("nav-settings"));
    const defaultSelect = await screen.findByTestId("settings-rail-default-mode");
    await user.click(defaultSelect);
    await user.click(await screen.findByRole("option", { name: /展开（显示名称）/ }));
    expect(window.localStorage.getItem("gamestudio_col1_default_mode")).toBe("expanded");
    expect(screen.getByTestId("primary-icon-rail")).toHaveAttribute("data-col1-mode", "expanded");

    // Runtime drag back to rail must NOT overwrite saved default mode
    fireEvent.doubleClick(screen.getByTestId("col1-resize-handle"));
    expect(screen.getByTestId("primary-icon-rail")).toHaveAttribute("data-col1-mode", "rail");
    expect(window.localStorage.getItem("gamestudio_col1_default_mode")).toBe("expanded");

    // Single-project Board renders full-width (no Col 2) and no restore button
    await user.click(within(rail).getByTestId("project-view-tab-board"));
    await waitFor(() => {
      expect(screen.queryByTestId("col2-domain-host")).toBeNull();
    });
    expect(screen.queryByTestId("col3-restore-col2-btn")).toBeNull();
  });

  it("P2 polish: omits divider on shell-fallback RightDockUtilityCluster in global_chat and shows help icon on settings-row-rail-default-mode", async () => {
    installAppFetch();
    const user = userEvent.setup();

    render(
      <ToastProvider>
        <App />
      </ToastProvider>,
    );

    const rail = await screen.findByTestId("primary-icon-rail");
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-all-projects"));
    await user.click(await screen.findByTestId("rail-nav-comm"));
    const col2 = await screen.findByTestId("col2-global-comm-panel");
    await user.click(within(col2).getByTestId("col2-studio-tool-global_chat"));

    await waitFor(() => {
      const fallback = document.querySelector(
        '[data-testid="right-dock-utility-cluster"][data-slot-mode="shell-fallback"]',
      );
      expect(fallback).not.toBeNull();
      expect(within(fallback as HTMLElement).getByTestId("header-tool-dock-toggle")).toBeInTheDocument();
    });
    const fallbackEl = document.querySelector(
      '[data-testid="right-dock-utility-cluster"][data-slot-mode="shell-fallback"]',
    );
    expect(fallbackEl?.querySelector(".gs-header-utility-divider")).toBeNull();

    await user.click(within(rail).getByTestId("account-menu-trigger"));
    await user.click(within(await screen.findByTestId("account-menu-popover")).getByTestId("nav-settings"));
    const railDefaultRow = await screen.findByTestId("settings-row-rail-default-mode");
    const helpBtn = within(railDefaultRow).getByTestId("settings-help-rail-default-mode");
    expect(helpBtn).toBeInTheDocument();
    await user.click(helpBtn);
    const helpCopyKey = "railDefaultMode" as keyof typeof UI_HELP_COPY;
    expect(await screen.findByText(UI_HELP_COPY[helpCopyKey].body)).toBeInTheDocument();
  });
});
