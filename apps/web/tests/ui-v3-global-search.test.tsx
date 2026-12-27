import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, SearchResponse, User } from "@gamestudio/protocol";
import { CommandPalette } from "../src/components/v3/overlays/CommandPalette";
import { ToastProvider } from "../src/components/ui/Toast";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import { WorkspaceV3Provider } from "../src/lib/v3/workspace-context";
import * as overviewData from "../src/lib/v3/use-project-overview-data";

const NOW = 1_766_500_000_000;

const TEST_USER: User = {
  id: "u-search",
  username: "producer",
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

const PROJ_STAR: Project = {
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

const PROJ_MIST: Project = {
  id: "p-mist",
  name: "雾岛侦探社",
  slug: "mist-detective",
  description: "叙事解谜",
  engineType: "godot",
  priority: 70,
  status: "active",
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: NOW,
  updatedAt: NOW,
};

function makeEmptyResponse(query: string): SearchResponse {
  return {
    query,
    generatedAt: NOW,
    groups: {
      project: [],
      work_item: [],
      report: [],
      wiki_doc: [],
      member: [],
      thread: [],
    },
    total: 0,
    hasMore: false,
    totalMatched: 0,
    groupTotals: {
      project: 0,
      work_item: 0,
      report: 0,
      wiki_doc: 0,
      member: 0,
      thread: 0,
    },
  };
}

function makeRichResponse(query: string): SearchResponse {
  return {
    query,
    generatedAt: NOW,
    groups: {
      project: [
        {
          id: "p-mist",
          kind: "project",
          title: "雾岛侦探社",
          subtitle: "godot · mist-detective",
          snippet: "叙事解谜 · M2 核心线索验证",
          projectId: "p-mist",
          projectName: "雾岛侦探社",
          score: 80,
          meta: { slug: "mist-detective", engineType: "godot", status: "active" },
        },
      ],
      work_item: [
        {
          id: "wi-204",
          kind: "work_item",
          title: "武器合成公式与 DPS 曲线平衡表",
          subtitle: "WI-204 · needs_you · P0",
          snippet: "M2 核心战斗闭环数值表",
          projectId: "p-star",
          projectName: "星际幸存者",
          score: 60,
          meta: { key: "WI-204", number: 204, status: "needs_you", priority: "p0" },
        },
      ],
      report: [
        {
          id: "rep-combat-m2",
          kind: "report",
          title: "M2 核心战斗闭环交付报告",
          subtitle: "QA · qa_verification",
          snippet: "P95 帧耗稳定 11.2ms（M2 验收）",
          projectId: "p-star",
          projectName: "星际幸存者",
          score: 80,
          meta: { taskId: "rep-combat-m2", reportType: "qa_verification", status: "completed" },
        },
      ],
      wiki_doc: [
        {
          id: "p-star:docs/qa/m2-checklist.md",
          kind: "wiki_doc",
          title: "M2 验收清单",
          subtitle: "qa · docs/qa/m2-checklist.md",
          snippet: "覆盖 M2 600 单位压测指标",
          projectId: "p-star",
          projectName: "星际幸存者",
          score: 80,
          meta: { path: "docs/qa/m2-checklist.md", category: "qa", docType: "baseline" },
        },
      ],
      member: [
        {
          id: "p-mist:m-art",
          kind: "member",
          title: "陈美术 M2",
          subtitle: "主美 Bot · @art-chen",
          projectId: "p-mist",
          projectName: "雾岛侦探社",
          score: 60,
          meta: { memberId: "m-art", kind: "bot", orgRole: "specialist", isBot: true },
        },
      ],
      thread: [
        {
          id: "th-grp-m2",
          kind: "thread",
          title: "M2 核心战斗协作",
          subtitle: "群聊",
          snippet: "周程序：WI-211 压测进度 68%",
          projectId: "p-star",
          projectName: "星际幸存者",
          score: 80,
          meta: { threadId: "th-grp-m2", threadKind: "channel", peerMemberId: null },
        },
        {
          id: "th-dm-art",
          kind: "thread",
          title: "陈美术 · M2 贴图会话",
          subtitle: "私聊",
          snippet: "已更新字库子集方案",
          projectId: "p-mist",
          projectName: "雾岛侦探社",
          score: 60,
          meta: { threadId: "th-dm-art", threadKind: "dm", peerMemberId: "m-art" },
        },
        {
          id: "th-home-star",
          kind: "thread",
          title: "主管汇报 M2",
          subtitle: "主管汇报",
          projectId: "p-star",
          projectName: "星际幸存者",
          score: 60,
          meta: { threadId: "th-home-star", threadKind: "home", peerMemberId: null },
        },
      ],
    },
    total: 8,
    hasMore: false,
    totalMatched: 8,
    groupTotals: {
      project: 1,
      work_item: 1,
      report: 1,
      wiki_doc: 1,
      member: 1,
      thread: 3,
    },
  };
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function createStudioMock(overrides: Partial<StudioContextValue> = {}) {
  const spies = {
    setActiveTab: vi.fn(),
    setSelectedProjectId: vi.fn(),
    setProjectViewMode: vi.fn(),
    openProjectView: vi.fn(),
    openRightDockPane: vi.fn(),
    openTaskReport: vi.fn(),
    openKnowledgeDoc: vi.fn(),
    openSettings: vi.fn(),
    toggleTheme: vi.fn(),
    openCreateProjectModal: vi.fn(),
  };
  const studio = {
    authStatus: "authenticated",
    user: TEST_USER,
    currentMemberId: "m-producer",
    projects: [PROJ_STAR, PROJ_MIST],
    selectedProjectId: "p-star",
    projectViewMode: "overview",
    activeTab: "chat",
    theme: "dark",
    inbox: { blockers: [], gates: [] },
    dispatchOverview: { projects: [], pendingDecisions: [], pendingEvolutions: [] },
    globalBoardVersion: 0,
    orgInboxVersion: 0,
    ...spies,
    ...overrides,
  } as unknown as StudioContextValue;
  return { studio, spies };
}

function renderPalette(
  studio: StudioContextValue,
  onClose = vi.fn(),
) {
  const result = render(
    <ToastProvider>
      <StudioContext.Provider value={studio}>
        <WorkspaceV3Provider>
          <CommandPalette open={true} onClose={onClose} />
        </WorkspaceV3Provider>
      </StudioContext.Provider>
    </ToastProvider>,
  );
  return { ...result, onClose };
}

describe("UI v3 G-13 cross-project global search in CommandPalette", () => {
  beforeEach(() => {
    window.localStorage.clear();
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1440 });
    Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: 900 });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("debounces search calls (~180ms), aborts superseded requests, and ignores stale responses", async () => {
    vi.useFakeTimers();
    const calls: Array<{ q: string; signal: AbortSignal | undefined }> = [];
    let resolveAb: ((res: Response) => void) | null = null;
    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const url = new URL(rawUrl, "http://127.0.0.1:3928");
      if (url.pathname === "/api/search") {
        const q = url.searchParams.get("q") ?? "";
        const signal = init?.signal as AbortSignal | undefined;
        calls.push({ q, signal });
        if (q === "ab") {
          return new Promise<Response>((resolve) => {
            resolveAb = resolve;
          });
        }
        return Promise.resolve(
          jsonResponse({
            ...makeEmptyResponse(q),
            groups: {
              ...makeEmptyResponse(q).groups,
              project: [
                {
                  id: "p-mist",
                  kind: "project",
                  title: "雾岛侦探社 ABC",
                  projectId: "p-mist",
                  projectName: "雾岛侦探社",
                },
              ],
            },
            total: 1,
          }),
        );
      }
      if (url.pathname === "/api/studio/overview") {
        return Promise.resolve(jsonResponse({}));
      }
      return Promise.resolve(jsonResponse({ items: [], reports: [], members: [] }));
    });

    const { studio } = createStudioMock();
    renderPalette(studio);

    const input = screen.getByTestId("command-palette-input");
    fireEvent.change(input, { target: { value: "a" } });
    await act(async () => {
      vi.advanceTimersByTime(50);
    });
    fireEvent.change(input, { target: { value: "ab" } });
    await act(async () => {
      vi.advanceTimersByTime(200);
    });

    expect(calls.map((c) => c.q)).toEqual(["ab"]);
    expect(calls[0]?.signal?.aborted).toBe(false);

    // Type again while "ab" is still pending -> must abort "ab"
    fireEvent.change(input, { target: { value: "abc" } });
    expect(calls[0]?.signal?.aborted).toBe(true);
    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    expect(calls.map((c) => c.q)).toEqual(["ab", "abc"]);

    // Resolve stale "ab" after "abc" already resolved
    await act(async () => {
      resolveAb?.(
        jsonResponse({
          ...makeEmptyResponse("ab"),
          groups: {
            ...makeEmptyResponse("ab").groups,
            project: [
              { id: "stale", kind: "project", title: "STALE_AB_HIT", projectId: "stale", projectName: "Stale" },
            ],
          },
          total: 1,
        }),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByTestId("palette-item-search-project-p-mist")).toBeTruthy();
    expect(screen.queryByText("STALE_AB_HIT")).toBeNull();
  });

  it("renders all 6 grouped cross-project result categories with badges, keys, and highlighted snippets", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const url = new URL(rawUrl, "http://127.0.0.1:3928");
      if (url.pathname === "/api/search") {
        return jsonResponse(makeRichResponse(url.searchParams.get("q") ?? ""));
      }
      return jsonResponse({ items: [], reports: [], members: [] });
    });

    const { studio } = createStudioMock();
    renderPalette(studio);

    const input = screen.getByTestId("command-palette-input");
    fireEvent.change(input, { target: { value: "M2" } });

    const wiItem = await screen.findByTestId("palette-item-search-work_item-wi-204");
    expect(wiItem.textContent).toContain("WI-204");
    expect(wiItem.textContent).toContain("星际幸存者");
    expect(wiItem.querySelector("mark.gs-v3-palette-mark")?.textContent).toBe("M2");

    expect(screen.getByTestId("palette-item-search-project-p-mist")).toBeTruthy();
    expect(screen.getByTestId("palette-item-search-report-rep-combat-m2")).toBeTruthy();
    expect(screen.getByTestId("palette-item-search-wiki_doc-p-star-docs-qa-m2-checklist-md")).toBeTruthy();
    expect(screen.getByTestId("palette-item-search-member-p-mist-m-art")).toBeTruthy();
    expect(screen.getByTestId("palette-item-search-thread-th-grp-m2")).toBeTruthy();
    expect(screen.getByTestId("palette-item-search-thread-th-dm-art")).toBeTruthy();
    expect(screen.getByTestId("palette-item-search-thread-th-home-star")).toBeTruthy();
  });

  it("supports ArrowDown / ArrowUp / Enter / Escape keyboard navigation on remote hits", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const url = new URL(rawUrl, "http://127.0.0.1:3928");
      if (url.pathname === "/api/search") {
        return jsonResponse(makeRichResponse("M2"));
      }
      return jsonResponse({ items: [], reports: [], members: [] });
    });

    const { studio, spies } = createStudioMock();
    const { onClose } = renderPalette(studio);

    const input = screen.getByTestId("command-palette-input");
    fireEvent.change(input, { target: { value: "M2" } });
    await screen.findByTestId("palette-item-search-work_item-wi-204");

    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });

    // V-24: Enter on a work_item hit opens RightDock without hijacking the center workspace
    expect(spies.openProjectView).not.toHaveBeenCalled();
    expect(spies.openRightDockPane).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "work_item",
        payload: { projectId: "p-star", itemId: "wi-204" },
      }),
    );
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(input, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("navigates accurately for project, work_item, report, wiki_doc, member, and thread (channel/dm/home)", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const url = new URL(rawUrl, "http://127.0.0.1:3928");
      if (url.pathname === "/api/search") {
        return jsonResponse(makeRichResponse("M2"));
      }
      return jsonResponse({ items: [], reports: [], members: [] });
    });

    const { studio, spies } = createStudioMock();
    const { onClose } = renderPalette(studio);
    const input = screen.getByTestId("command-palette-input");
    fireEvent.change(input, { target: { value: "M2" } });
    await screen.findByTestId("palette-item-search-project-p-mist");

    // 1. project -> board overview
    fireEvent.click(screen.getByTestId("palette-item-search-project-p-mist"));
    expect(spies.openProjectView).toHaveBeenLastCalledWith("p-mist", "overview", { navigationMode: "peer" });
    expect(window.localStorage.getItem("gamestudio_v3_board_view:p-mist")).toBe("overview");

    // 2. work_item -> V-24: click opens work_item dock pane without leaving current center view
    fireEvent.click(screen.getByTestId("palette-item-search-work_item-wi-204"));
    expect(spies.openRightDockPane).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: "work_item",
        payload: { projectId: "p-star", itemId: "wi-204" },
      }),
    );

    // 3. report -> V-24: click opens task_report in RightDock without hijacking center
    fireEvent.click(screen.getByTestId("palette-item-search-report-rep-combat-m2"));
    expect(spies.openRightDockPane).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: "task_report",
        payload: { projectId: "p-star", taskId: "rep-combat-m2" },
      }),
    );

    // 4. wiki_doc -> V-24: click opens knowledge_doc in RightDock without hijacking center
    fireEvent.click(screen.getByTestId("palette-item-search-wiki_doc-p-star-docs-qa-m2-checklist-md"));
    expect(spies.openRightDockPane).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: "knowledge_doc",
        payload: expect.objectContaining({ projectId: "p-star", path: "docs/qa/m2-checklist.md" }),
      }),
    );

    // 5. member -> V-24: click opens member_profile in RightDock without hijacking center
    fireEvent.click(screen.getByTestId("palette-item-search-member-p-mist-m-art"));
    expect(spies.openRightDockPane).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: "member_profile",
        payload: expect.objectContaining({ projectId: "p-mist", memberId: "m-art" }),
      }),
    );

    // 6a. thread (channel) -> comm group selection
    fireEvent.click(screen.getByTestId("palette-item-search-thread-th-grp-m2"));
    expect(JSON.parse(window.localStorage.getItem("gamestudio_v3_comm_sel:p-star") || "{}")).toEqual({
      kind: "group",
      threadId: "th-grp-m2",
    });

    // 6b. thread (dm) -> comm member + threadId selection
    fireEvent.click(screen.getByTestId("palette-item-search-thread-th-dm-art"));
    expect(JSON.parse(window.localStorage.getItem("gamestudio_v3_comm_sel:p-mist") || "{}")).toEqual({
      kind: "member",
      memberId: "m-art",
      threadId: "th-dm-art",
    });

    // 6c. thread (home) -> comm supervisor selection
    fireEvent.click(screen.getByTestId("palette-item-search-thread-th-home-star"));
    expect(JSON.parse(window.localStorage.getItem("gamestudio_v3_comm_sel:p-star") || "{}")).toEqual({
      kind: "supervisor",
    });

    // 3b. report + Meta+Enter on command-palette-input -> smart-routes to Work/center via openTaskReport(..., { navigationMode: "drill", target: "center" })
    const reportRow = screen.getByTestId("palette-item-search-report-rep-combat-m2");
    fireEvent.mouseEnter(reportRow);
    fireEvent.keyDown(input, { key: "Enter", metaKey: true });
    expect(spies.openTaskReport).toHaveBeenLastCalledWith("rep-combat-m2", "p-star", {
      navigationMode: "drill",
      target: "center",
    });

    expect(onClose).toHaveBeenCalledTimes(9);
  });

  it("preserves local actions including settings, theme, new project, and new work item", async () => {
    const reqCreateSpy = vi.spyOn(overviewData, "requestBoardCreateWorkItem").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({ items: [], reports: [], members: [] }));

    const { studio, spies } = createStudioMock();
    renderPalette(studio);

    fireEvent.click(await screen.findByTestId("palette-item-action-settings"));
    expect(spies.openSettings).toHaveBeenCalledWith("general");

    fireEvent.click(screen.getByTestId("palette-item-action-theme"));
    expect(spies.toggleTheme).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("palette-item-action-new-project"));
    expect(spies.openCreateProjectModal).toHaveBeenCalledWith("idea");

    fireEvent.click(screen.getByTestId("palette-item-action-new-work-item"));
    expect(reqCreateSpy).toHaveBeenCalledWith("p-star");
  });

  it("shows loading state, empty state, and degrades gracefully to local search on API failure", async () => {
    const pendingBox: { resolve: ((res: Response) => void) | null } = { resolve: null };
    let mode: "pending" | "empty" | "error" = "pending";

    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const url = new URL(rawUrl, "http://127.0.0.1:3928");
      if (url.pathname === "/api/search") {
        if (mode === "pending") {
          return new Promise<Response>((resolve) => {
            pendingBox.resolve = resolve;
          });
        }
        if (mode === "empty") {
          return Promise.resolve(jsonResponse(makeEmptyResponse(url.searchParams.get("q") ?? "")));
        }
        return Promise.resolve(jsonResponse({ error: "boom" }, 500));
      }
      return Promise.resolve(jsonResponse({ items: [], reports: [], members: [] }));
    });

    const { studio } = createStudioMock();
    renderPalette(studio);
    const input = screen.getByTestId("command-palette-input");

    // Loading state
    fireEvent.change(input, { target: { value: "雾岛" } });
    expect(await screen.findByTestId("command-palette-search-status")).toBeTruthy();

    // Empty state
    mode = "empty";
    pendingBox.resolve?.(jsonResponse(makeEmptyResponse("雾岛")));
    fireEvent.change(input, { target: { value: "完全不存在词条zzz" } });
    await waitFor(() => {
      expect(screen.getByText("没有匹配的结果")).toBeTruthy();
    });

    // Error / offline fallback keeps local project hit visible without crashing
    mode = "error";
    fireEvent.change(input, { target: { value: "星际幸存者" } });
    expect(await screen.findByTestId("command-palette-search-fallback")).toBeTruthy();
    expect(screen.getByTestId("palette-item-proj-board-p-star")).toBeTruthy();
    expect(screen.queryByText("不可访问项目")).toBeNull();
  });

  it("adapts cleanly on mobile 390x844 as a Sheet with cancel button and overflow-safe rows", async () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 390 });
    Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: 844 });
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const url = new URL(rawUrl, "http://127.0.0.1:3928");
      if (url.pathname === "/api/search") {
        return jsonResponse(makeRichResponse("M2"));
      }
      return jsonResponse({ items: [], reports: [], members: [] });
    });

    const { studio } = createStudioMock();
    const { onClose } = renderPalette(studio);

    const dialog = await screen.findByTestId("command-palette-dialog");
    expect(dialog.getAttribute("data-presentation")).toBe("sheet");

    const input = screen.getByTestId("command-palette-input");
    fireEvent.change(input, { target: { value: "M2" } });
    const row = await screen.findByTestId("palette-item-search-work_item-wi-204");
    expect(row.className).toContain("min-h-[44px]");
    expect(row.className).toContain("overflow-hidden");

    const scrollBox = screen.getByTestId("command-palette-results");
    expect(scrollBox.className).toContain("overflow-x-hidden");

    fireEvent.click(screen.getByTestId("command-palette-mobile-cancel"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
