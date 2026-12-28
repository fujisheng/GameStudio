import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OrgGraphResponse, Project, ProjectOrgMember, Skill, SubscriptionUsageSummary, TaskReportDiffFileSummary, User, WorkItem, WorkItemDependency } from "@gamestudio/protocol";
import { MobileProjectHeader } from "../src/components/v3/mobile/MobileProjectHeader";
import { ProjectBoardListView } from "../src/components/board/ProjectBoardListView";
import { ProjectBoardGanttView } from "../src/components/board/ProjectBoardGanttView";
import { BoardDependencyView } from "../src/components/v3/board/BoardDependencyView";
import { clearProjectOverviewCache } from "../src/lib/v3/use-project-overview-data";
import { api, type WorkerJob } from "../src/lib/api";
import { type OrgThreadV3, readCommDraft, writeCommDraft } from "../src/lib/api-v3/threads";
import { StudioContext, type StudioContextValue, StudioProvider } from "../src/lib/store";
import { ToastProvider } from "../src/components/ui/Toast";
import { MobileCommPage } from "../src/components/v3/mobile/MobileCommPage";
import { MobileSettingsHome } from "../src/components/v3/mobile/MobileSettingsHome";
import { MobileStudioPagesList } from "../src/components/v3/mobile/MobileStudioPagesList";
import { MobileNeedsYouPage } from "../src/components/v3/mobile/MobileNeedsYouPage";
import { FontPickerSelect } from "../src/components/settings/FontPickerSelect";
import { ConnectionBanner } from "../src/components/v3/shell/ConnectionBanner";
import { ConfirmDialog } from "../src/components/ui/ConfirmDialog";
import { CapabilityCuiPalette } from "../src/components/CapabilityCuiPalette";
import { NotificationCenter } from "../src/components/v3/overlays/NotificationCenter";
import { ComposerModelSelector } from "../src/components/composer/ComposerModelSelector";
import { ComposerPendingQuotesBar } from "../src/components/quotes/ComposerPendingQuotesBar";
import { ImageViewerPane } from "../src/components/right-dock/ImageViewerPane";
import { TaskReportFileDiffPanel } from "../src/components/TaskReportFileDiffPanel";
import { ExecutionTraceNetworkView } from "../src/components/ExecutionTraceNetworkView";
import { OrgGraphPanel } from "../src/components/team/OrgGraphPanel";
import { LoginView } from "../src/components/LoginView";
import { OnboardingWizard } from "../src/components/onboarding/OnboardingWizard";
import { CreateProjectModal } from "../src/components/CreateProjectModal";
import { CommandPalette } from "../src/components/v3/overlays/CommandPalette";
import { NativeUpdateToast } from "../src/components/NativeUpdateToast";
import { SETTINGS_GROUPS, SETTINGS_SECTIONS } from "../src/lib/settings-catalog";
import * as runtime from "../src/lib/runtime";
import * as updateManager from "../src/lib/update-manager";
import fs from "node:fs";
import path from "node:path";
import { App } from "../src/App";
import { resolveInitialStudioTab, resolveMobileBackAction, resolveMobileRootTab } from "../src/lib/mobile-navigation";
import { MobileTabBar } from "../src/components/v3/mobile/MobileTabBar";
import { MobileMePage } from "../src/components/v3/mobile/MobileMePage";
import { SubscriptionQuotaEntry } from "../src/components/SubscriptionQuotaEntry";

describe("[ui-v3-mobile-board]", () => {
  const NOW = 1_766_500_000_000;

  const TEST_PROJECT: Project = {
    id: "p-star",
    name: "星际幸存者",
    slug: "star-survivor",
    description: "肉鸽动作游戏",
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

  const WORK_ITEMS: WorkItem[] = [
    {
      id: "wi-1",
      projectId: TEST_PROJECT.id,
      number: 101,
      itemType: "task",
      title: "接入战斗打击感震屏参数",
      descriptionMd: "调整 Hitstop 与相机抖动",
      doneMeans: "",
      status: "in_progress",
      priority: "p0",
      phaseName: "M1",
      tags: [],
      progressPct: 60,
      estimateHours: 8,
      actualHours: null,
      startAt: NOW - 86_400_000,
      dueAt: NOW + 86_400_000,
      completedAt: null,
      parentItemId: null,
      sortOrder: 1,
      ownerMemberId: null,
      assigneeMemberId: null,
      createdByMemberId: null,
      dependsOnItemIds: [],
      healthFlags: [],
      needsYouQuestion: null,
      needsYouOptions: [],
      needsYouAnswer: null,
      needsYouAnsweredAt: null,
      statusReason: null,
      archivedAt: null,
      version: 1,
      createdAt: NOW,
      updatedAt: NOW,
    } as unknown as WorkItem,
    {
      id: "wi-2",
      projectId: TEST_PROJECT.id,
      number: 102,
      itemType: "milestone",
      title: "输出 Boss 二阶段状态机设计",
      descriptionMd: "整理阶段切换条件",
      doneMeans: "",
      status: "needs_you",
      priority: "p1",
      phaseName: "M1",
      tags: [],
      progressPct: 30,
      estimateHours: 12,
      actualHours: null,
      startAt: NOW,
      dueAt: NOW + 2 * 86_400_000,
      completedAt: null,
      parentItemId: null,
      sortOrder: 2,
      ownerMemberId: null,
      assigneeMemberId: null,
      createdByMemberId: null,
      dependsOnItemIds: ["wi-1"],
      healthFlags: [],
      needsYouQuestion: null,
      needsYouOptions: [],
      needsYouAnswer: null,
      needsYouAnsweredAt: null,
      statusReason: null,
      archivedAt: null,
      version: 1,
      createdAt: NOW,
      updatedAt: NOW,
    } as unknown as WorkItem,
  ];

  const DEPS: WorkItemDependency[] = [
    {
      itemId: "wi-2",
      dependsOnItemId: "wi-1",
      depType: "blocks",
      lagHours: 0,
      createdAt: NOW,
    },
  ];

  describe("UI v3 mobile board header, 5 views, detail page & states", () => {
    const originalWidth = window.innerWidth;

    beforeEach(() => {
      window.history.replaceState({}, "", "/");
      clearProjectOverviewCache();
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: 390,
      });
    });

    afterEach(() => {
      window.history.replaceState({}, "", "/");
      clearProjectOverviewCache();
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: originalWidth,
      });
      vi.restoreAllMocks();
    });

    it("renders Multica v2 44px MobileProjectHeader with project pill, amber dot, create action and zero mode switcher", async () => {
      const user = userEvent.setup();
      const onOpenDrawer = vi.fn();
      const onModeChange = vi.fn();
      const onCreateWorkItem = vi.fn();

      render(
        <MobileProjectHeader
          projectId={TEST_PROJECT.id}
          projectName={TEST_PROJECT.name}
          mode="board"
          onModeChange={onModeChange}
          onOpenDrawer={onOpenDrawer}
          onCreateWorkItem={onCreateWorkItem}
          onToggleInspector={vi.fn()}
          activeWorkersCount={1}
          hasOtherProjectPending={true}
          triageCount={1}
        />,
      );

      const header = screen.getByTestId("mobile-project-header");
      expect(header).toHaveAttribute("data-multica-v2", "true");
      expect(within(header).queryByTestId("workspace-mode-switcher")).toBeNull();
      const pill = within(header).getByTestId("mobile-project-pill");
      expect(within(pill).getByTestId("mobile-header-context")).toHaveTextContent("星际幸存者");
      expect(within(pill).getByTestId("mobile-project-other-pending-dot")).toBeInTheDocument();
      expect(within(header).getByTestId("mobile-header-create-work-item")).toBeInTheDocument();

      await user.click(within(header).getByTestId("mobile-header-create-work-item"));
      expect(onCreateWorkItem).toHaveBeenCalledTimes(1);
      await user.click(pill);
      expect(onOpenDrawer).toHaveBeenCalledTimes(1);
    });

    it("renders mobile card list, mobile agenda gantt, and vertical dependency chain", async () => {
      const user = userEvent.setup();
      const onOpen = vi.fn();

      const { rerender } = render(
        <ProjectBoardListView
          items={WORK_ITEMS}
          onOpen={onOpen}
          onClaim={vi.fn()}
          onStatusChange={vi.fn()}
        />,
      );

      const mobileCards = screen.getByTestId("board-list-mobile-cards");
      expect(mobileCards.className).toContain("md:hidden");
      expect(within(mobileCards).getByText("接入战斗打击感震屏参数")).toBeInTheDocument();
      await user.click(within(mobileCards).getByTestId("board-list-mobile-card-wi-1"));
      expect(onOpen).toHaveBeenCalledWith("wi-1");

      rerender(
        <BoardDependencyView
          items={WORK_ITEMS}
          dependencies={DEPS}
          onOpenWorkItem={onOpen}
        />,
      );
      const mobileDeps = screen.getByTestId("board-dependency-mobile-list");
      expect(mobileDeps.className).toContain("md:hidden");
      expect(within(mobileDeps).getByTestId("dependency-mobile-node-wi-2")).toBeInTheDocument();
      await user.click(within(mobileDeps).getByTestId("dependency-mobile-node-wi-2"));
      expect(onOpen).toHaveBeenCalledWith("wi-2");

      rerender(
        <ProjectBoardGanttView
          projectId={TEST_PROJECT.id}
          timeline={{
            projectId: TEST_PROJECT.id,
            nowMs: NOW,
            links: [],
            unscheduledRows: [],
            rows: WORK_ITEMS.map((wi) => ({
              id: wi.id,
              kind: "work_item" as const,
              number: wi.number,
              title: wi.title,
              status: wi.status,
              priority: wi.priority,
              phaseName: wi.phaseName,
              startAt: wi.startAt,
              dueAt: wi.dueAt,
              progressPct: wi.progressPct,
              isMilestone: wi.itemType === "milestone",
              version: wi.version,
              owner: null,
              assignee: null,
              completedAt: null,
              parentItemId: null,
              itemType: wi.itemType,
              tags: [],
              dependsOnItemIds: wi.dependsOnItemIds,
              healthFlags: [],
              needsYouPending: false,
              executions: [],
              estimateHours: wi.estimateHours,
            })) as unknown as import("@gamestudio/protocol").BoardTimelineResponse["rows"],
            rangeStartAt: NOW - 3 * 86_400_000,
            rangeEndAt: NOW + 10 * 86_400_000,
          }}
          loading={false}
          onRefresh={vi.fn()}
          onOpenWorkItem={onOpen}
        />,
      );
      expect(await screen.findByTestId("gantt-mobile-agenda")).toBeInTheDocument();
    });
  });
});

describe("[ui-v3-mobile-comm]", () => {
  const NOW = 1_766_500_000_000;

  const DIRECTOR: ProjectOrgMember = {
    id: "pm-dir",
    projectId: "p-comm",
    memberId: "m-dir",
    userId: null,
    slug: "director-chen",
    kind: "bot",
    orgRole: "director",
    displayName: "主管小陈",
    title: "项目主管",
    enabled: true,
    avatar: { presetId: "b01", tone: "slate" },
  } as unknown as ProjectOrgMember;

  const DESIGNER: ProjectOrgMember = {
    id: "pm-des",
    projectId: "p-comm",
    memberId: "m-des",
    userId: null,
    slug: "designer-lin",
    kind: "bot",
    orgRole: "member",
    displayName: "策划林夏",
    title: "数值策划",
    enabled: true,
    avatar: { presetId: "b03", tone: "sage" },
  } as unknown as ProjectOrgMember;

  const GROUP_THREAD: OrgThreadV3 = {
    id: "th-grp-1",
    projectId: "p-comm",
    kind: "channel",
    title: "M2 核心战斗协作",
    description: "战斗数值与打击感讨论",
    participants: ["m-dir", "m-des"],
    ownerMemberId: "m-dir",
    createdByMemberId: "m-dir",
    workItemId: null,
    isPrivate: false,
    version: 1,
    settings: { mentionOnly: true },
    unreadCount: 2,
    lastMessagePreview: "已完成一版震屏曲线",
    createdAt: NOW,
    updatedAt: NOW,
    archivedAt: null,
  };

  const DM_THREAD_1: OrgThreadV3 = {
    id: "th-dm-1",
    projectId: "p-comm",
    kind: "dm",
    title: "数值公式复核",
    participants: ["m-des"],
    ownerMemberId: "m-des",
    createdByMemberId: "m-des",
    workItemId: null,
    isPrivate: true,
    version: 1,
    unreadCount: 1,
    lastMessagePreview: "暴击上限建议 75%",
    activeTurnStatus: "completed",
    createdAt: NOW,
    updatedAt: NOW,
    archivedAt: null,
  };

  function jsonResponse(data: unknown, status = 200): Response {
    return new Response(JSON.stringify(data), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }

  describe("UI v3 mobile communication page (Orca bot tree)", () => {
    const originalWidth = window.innerWidth;

    beforeEach(() => {
      window.localStorage.clear();
      window.history.replaceState({}, "", "/");
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: 390,
      });
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes("/messages")) {
          return jsonResponse({
            thread: GROUP_THREAD,
            messages: [],
          });
        }
        if (url.includes("/org/members")) {
          return jsonResponse({ members: [DIRECTOR, DESIGNER] });
        }
        if (url.includes("/director-digest")) {
          return jsonResponse({ digest: null });
        }
        if (url.includes("/org/templates")) {
          return jsonResponse({ templates: [] });
        }
        return jsonResponse({ threads: [], items: [], messages: [], jobs: [] });
      });
    });

    afterEach(() => {
      window.history.replaceState({}, "", "/");
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: originalWidth,
      });
      vi.restoreAllMocks();
    });

    it("hides empty groups section, exposes create menu, and preserves single-back GroupChatView & Supervisor drill-down", async () => {
      const user = userEvent.setup();
      const onOpenCreateGroup = vi.fn();

      const { rerender } = render(
        <ToastProvider>
          <MobileCommPage
            projectId="p-comm"
            members={[DIRECTOR, DESIGNER]}
            directorMember={DIRECTOR}
            threads={[]}
            onThreadsChange={vi.fn()}
            onOpenCreateGroup={onOpenCreateGroup}
            supervisorChatSlot={<div data-testid="mock-supervisor-chat">主管对话区</div>}
          />
        </ToastProvider>,
      );

      expect(screen.getByTestId("mobile-comm-page")).toBeInTheDocument();
      expect(screen.queryByTestId("mobile-comm-group-channels")).toBeNull();
      expect(screen.queryByTestId("comm-group-empty-state")).toBeNull();
      expect(screen.queryByTestId("mobile-comm-group-humans")).toBeNull();
      expect(screen.getByTestId("mobile-comm-group-bots")).toBeInTheDocument();

      // [+] menu offers both 添加成员 & 新建群聊
      await user.click(screen.getByTestId("mobile-comm-add-menu-trigger"));
      expect(await screen.findByTestId("mobile-comm-add-member-btn")).toHaveTextContent("添加成员");
      await user.click(screen.getByTestId("mobile-comm-create-group-btn"));
      expect(onOpenCreateGroup).toHaveBeenCalledTimes(1);

      // Rerender with an active group thread -> 群聊 section appears & single-back drill-down works
      rerender(
        <ToastProvider>
          <MobileCommPage
            projectId="p-comm"
            members={[DIRECTOR, DESIGNER]}
            directorMember={DIRECTOR}
            threads={[GROUP_THREAD]}
            onThreadsChange={vi.fn()}
            onOpenCreateGroup={onOpenCreateGroup}
            supervisorChatSlot={<div data-testid="mock-supervisor-chat">主管对话区</div>}
          />
        </ToastProvider>,
      );

      expect(screen.getByTestId("mobile-comm-group-channels")).toBeInTheDocument();
      expect(screen.getByTestId(`mobile-comm-group-unread-dot-${GROUP_THREAD.id}`)).toBeInTheDocument();

      const detailEvents: boolean[] = [];
      const onDetailEvent = (ev: Event) => {
        detailEvents.push(Boolean((ev as CustomEvent<{ inDetail?: boolean }>).detail?.inDetail));
      };
      window.addEventListener("gs:mobile-comm-detail-change", onDetailEvent);
      try {
        await user.click(await screen.findByTestId(`comm-group-row-${GROUP_THREAD.id}`));
        expect(await screen.findByTestId("group-chat-view")).toBeInTheDocument();
        expect(screen.queryByTestId("mobile-comm-detail-header")).toBeNull();
        expect(detailEvents.at(-1)).toBe(true);

        await user.click(await screen.findByTestId("unified-chat-header-back"));
        expect(screen.getByTestId(`comm-group-row-${GROUP_THREAD.id}`)).toBeInTheDocument();
        expect(detailEvents.at(-1)).toBe(false);

        // Supervisor 主聊天 drill-down uses single UnifiedChatHeader back bar
        if (!screen.queryByTestId(`mobile-comm-bot-main-${DIRECTOR.memberId}`)) {
          await user.click(screen.getByTestId("mobile-comm-supervisor-expand"));
        }
        await user.click(screen.getByTestId(`mobile-comm-bot-main-${DIRECTOR.memberId}`));
        expect(await screen.findByTestId("supervisor-report-view")).toBeInTheDocument();
        expect(screen.queryByTestId("mobile-comm-detail-header")).toBeNull();
        expect(detailEvents.at(-1)).toBe(true);

        await user.click(await screen.findByTestId("unified-chat-header-back"));
        expect(screen.getByTestId("mobile-comm-group-bots")).toBeInTheDocument();
        expect(detailEvents.at(-1)).toBe(false);
      } finally {
        window.removeEventListener("gs:mobile-comm-detail-change", onDetailEvent);
      }
    });

    it("nests child workers under parent/supervisor bots, supports ActionSheet, avatar picker, add member, and draft persistence", async () => {
      const user = userEvent.setup();
      const openWorkerLiveSession = vi.fn();
      writeCommDraft("p-comm", `dm:${DESIGNER.memberId}:${DM_THREAD_1.id}`, "未发出的草稿内容");

      const runningDesignerJob = {
        id: "job-des-run",
        projectId: "p-comm",
        taskTitle: "战斗公式压测",
        roleLabel: "策划",
        ownerMemberId: DESIGNER.memberId,
        status: "running",
        createdAt: Date.now() - 2 * 60_000,
        updatedAt: Date.now() - 30_000,
        finishedAt: null,
      } as unknown as WorkerJob;
      const doneDesignerJob = {
        id: "job-des-done",
        projectId: "p-comm",
        taskTitle: "旧数值校验",
        roleLabel: "策划",
        ownerMemberId: DESIGNER.memberId,
        status: "done",
        createdAt: Date.now() - 25 * 60_000,
        updatedAt: Date.now() - 19 * 60_000,
        finishedAt: Date.now() - 19 * 60_000,
      } as unknown as WorkerJob;
      const orphanSupJob = {
        id: "job-sup-orphan",
        projectId: "p-comm",
        taskTitle: "孤立任务兜底",
        roleLabel: "程序",
        ownerMemberId: null,
        status: "done",
        createdAt: Date.now() - 12 * 60_000,
        updatedAt: Date.now() - 2 * 60_000,
        finishedAt: Date.now() - 2 * 60_000,
      } as unknown as WorkerJob;

      vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
        thread: { projectId: "p-comm", status: "working" } as never,
        messages: [],
        jobs: [doneDesignerJob, runningDesignerJob, orphanSupJob],
        skills: [],
      });

      const mockStudio = {
        projects: [{ id: "p-comm", name: "星际幸存者" }],
        currentMemberId: "m-owner",
        user: { id: "u-owner" },
        dispatchVersionByProject: {},
        liveWorkerActivityByTicketId: {},
        dagByProject: {},
        focusedWorkerSessionJobId: null,
        openWorkerLiveSession,
        bumpOrgMembersVersion: vi.fn(),
      } as unknown as StudioContextValue;

      render(
        <StudioContext.Provider value={mockStudio}>
          <ToastProvider>
            <MobileCommPage
              projectId="p-comm"
              members={[DIRECTOR, DESIGNER]}
              directorMember={DIRECTOR}
              threads={[DM_THREAD_1]}
              onThreadsChange={vi.fn()}
              onOpenCreateGroup={vi.fn()}
              supervisorChatSlot={<div data-testid="mock-supervisor-chat">主管对话区</div>}
            />
          </ToastProvider>
        </StudioContext.Provider>,
      );

      // Designer auto-expands with running ring + 主聊天 + DM session + running worker pinned before done worker
      expect(await screen.findByTestId(`mobile-bot-running-ring-${DESIGNER.memberId}`)).toBeInTheDocument();
      const desChildren = await screen.findByTestId(`comm-member-sessions-${DESIGNER.memberId}`);
      expect(within(desChildren).getByTestId(`mobile-comm-bot-main-${DESIGNER.memberId}`)).toHaveTextContent("主聊天");
      expect(within(desChildren).getByTestId(`comm-session-row-${DM_THREAD_1.id}`)).toBeInTheDocument();
      const desWorkerIds = within(desChildren)
        .getAllByTestId(/^mobile-comm-worker-job-/)
        .map((el) => el.getAttribute("data-testid"));
      expect(desWorkerIds).toEqual([
        "mobile-comm-worker-job-des-run",
        "mobile-comm-worker-job-des-done",
      ]);
      expect(within(desChildren).getByTestId("mobile-comm-worker-spinner-job-des-run")).toBeInTheDocument();
      expect(within(desChildren).getByTestId("mobile-comm-worker-time-job-des-done")).toHaveTextContent("19分钟");

      // Orphaned worker falls back under Supervisor Bot
      const supChildren = await screen.findByTestId("mobile-comm-supervisor-children");
      expect(within(supChildren).getByTestId("mobile-comm-worker-job-sup-orphan")).toHaveAttribute(
        "data-parent-bot-id",
        DIRECTOR.memberId,
      );
      expect(within(supChildren).getByTestId("mobile-comm-worker-time-job-sup-orphan")).toHaveTextContent("2分钟");

      // Tap running worker -> opens live worker session
      await user.click(within(desChildren).getByTestId("mobile-comm-worker-job-des-run"));
      expect(openWorkerLiveSession).toHaveBeenCalledWith("job-des-run", {
        projectId: "p-comm",
        returnView: "comm",
        replace: false,
        target: "center",
      });

      // Open mobile ActionSheet via more button -> single 设置 entry (no split avatar/memory/config items)
      await user.click(screen.getByTestId(`comm-member-more-${DESIGNER.memberId}`));
      const sheet = await screen.findByRole("dialog");
      expect(sheet).toBeInTheDocument();
      expect(within(sheet).getByTestId("member-menu-settings")).toHaveTextContent("设置");
      expect(within(sheet).queryByTestId("member-menu-avatar")).toBeNull();
      expect(within(sheet).queryByTestId("member-menu-memory")).toBeNull();
      expect(within(sheet).queryByTestId("member-menu-config")).toBeNull();
      expect(within(sheet).queryByTestId("member-menu-profile")).toBeNull();
      await user.click(within(sheet).getByTestId("member-menu-settings"));
      await waitFor(() => {
        expect(screen.queryByRole("dialog")).toBeNull();
      });

      // Open add member modal from [+] menu
      await user.click(screen.getByTestId("mobile-comm-add-menu-trigger"));
      await user.click(await screen.findByTestId("mobile-comm-add-member-btn"));
      expect(await screen.findByTestId("add-member-modal")).toBeInTheDocument();
      fireEvent.keyDown(document, { key: "Escape" });

      // Enter DM chat and verify draft preserved & single back header
      await user.click(screen.getByTestId(`comm-session-row-${DM_THREAD_1.id}`));
      expect(await screen.findByTestId("member-chat-view")).toBeInTheDocument();
      expect(screen.queryByTestId("mobile-comm-detail-header")).toBeNull();
      expect(await screen.findByTestId("unified-chat-header-back")).toBeInTheDocument();
      expect(readCommDraft("p-comm", `dm:${DESIGNER.memberId}:${DM_THREAD_1.id}`)).toBe(
        "未发出的草稿内容",
      );
    });

    it("removes category group headers, enlarges avatars to 40px with bot badges, and places subtle always-tappable expand chevron on the right", async () => {
      const idleBot: ProjectOrgMember = {
        ...DESIGNER,
        id: "pm-art",
        memberId: "m-art",
        slug: "art-chen",
        displayName: "陈美术",
        title: "主美",
        avatar: { presetId: "b04", tone: "sand" },
      } as unknown as ProjectOrgMember;
      const humanLin: ProjectOrgMember = {
        ...DESIGNER,
        id: "pm-lin",
        memberId: "m-lin",
        slug: "lin-ce",
        kind: "human",
        displayName: "林策",
        title: "协作成员",
        avatar: { presetId: "h03", tone: "slate" },
      } as unknown as ProjectOrgMember;
      const runningDesignerJob = {
        id: "job-mob-run",
        projectId: "p-comm",
        taskTitle: "移动端合批校验",
        roleLabel: "策划",
        ownerMemberId: DESIGNER.memberId,
        status: "running",
        createdAt: Date.now() - 60_000,
        updatedAt: Date.now() - 10_000,
        finishedAt: null,
      } as unknown as WorkerJob;

      vi.spyOn(api, "getProjectDispatch").mockResolvedValue({
        thread: { projectId: "p-comm", status: "working" } as never,
        messages: [],
        jobs: [runningDesignerJob],
        skills: [],
      });

      const user = userEvent.setup();
      render(
        <ToastProvider>
          <MobileCommPage
            projectId="p-comm"
            members={[DIRECTOR, DESIGNER, idleBot, humanLin]}
            directorMember={DIRECTOR}
            threads={[GROUP_THREAD, DM_THREAD_1]}
            onThreadsChange={vi.fn()}
            onOpenCreateGroup={vi.fn()}
            supervisorChatSlot={<div data-testid="mock-supervisor-chat">主管对话区</div>}
          />
        </ToastProvider>,
      );

      const page = screen.getByTestId("mobile-comm-page");
      expect(within(page).getByTestId("mobile-comm-group-channels")).toBeInTheDocument();
      expect(within(page).getByTestId("mobile-comm-group-bots")).toBeInTheDocument();
      expect(within(page).getByTestId("mobile-comm-group-humans")).toBeInTheDocument();

      // No category headings rendered
      expect(within(page).queryByText("机器人")).toBeNull();
      expect(within(page).queryByText("协作成员")).toBeNull();
      expect(within(page).queryByText("群聊")).toBeNull();

      // Enlarged 40px circular avatars
      const desRow = await screen.findByTestId(`comm-member-row-${DESIGNER.memberId}`);
      const desAvatar = desRow.querySelector('[data-avatar-kind="bot"]') as HTMLElement;
      expect(desAvatar.className).toContain("h-[40px]");
      expect(desAvatar.className).toContain("w-[40px]");
      expect(desAvatar.className).toContain("rounded-full");
      expect(desAvatar).toHaveAttribute("data-avatar-shape", "circle");
      expect(desAvatar.querySelector("img")).not.toBeNull();
      expect(desAvatar.querySelector('rect[data-avatar-frame]')).toBeNull();

      const linRow = await screen.findByTestId(`comm-member-row-${humanLin.memberId}`);
      const linAvatar = linRow.querySelector('[data-avatar-kind="human"]') as HTMLElement;
      expect(linAvatar.className).toContain("h-[40px]");
      expect(linAvatar.className).toContain("w-[40px]");
      expect(linAvatar.className).toContain("rounded-full");
      expect(linAvatar).toHaveAttribute("data-avatar-shape", "circle");
      expect(linAvatar.querySelector("img")).not.toBeNull();
      expect(linAvatar.querySelector('rect[data-avatar-frame]')).toBeNull();

      // Bottom-left bot badge + bottom-right running ring on running bot; absent on human
      const desBadge = within(desRow).getByTestId(`mobile-bot-identity-badge-${DESIGNER.memberId}`);
      expect(desBadge.querySelector('svg[data-studio-icon="bot"]')).not.toBeNull();
      expect(within(desRow).getByTestId(`mobile-bot-running-ring-${DESIGNER.memberId}`)).toBeInTheDocument();
      expect(linRow.querySelector('[data-avatar-identity-badge="bot"]')).toBeNull();

      // Right-side expand button on touch: follows avatar & stays visible/tappable (no opacity-0 / pointer-events-none)
      const desExpandBtn = within(desRow).getByTestId(`comm-member-expand-${DESIGNER.memberId}`);
      expect(Boolean(desAvatar.compareDocumentPosition(desExpandBtn) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
      expect(desExpandBtn.className).not.toContain("opacity-0");
      expect(desExpandBtn.className).not.toContain("pointer-events-none");
      expect(desExpandBtn).toHaveAttribute("aria-expanded", "true");

      // Idle bot (0 sessions, 0 workers) renders no expand button
      expect(screen.queryByTestId(`comm-member-expand-${idleBot.memberId}`)).toBeNull();

      // Toggling mobile expand button collapses/expands subtree
      await user.click(desExpandBtn);
      await waitFor(() => {
        expect(screen.queryByTestId(`comm-member-sessions-${DESIGNER.memberId}`)).toBeNull();
      });
      expect(desExpandBtn).toHaveAttribute("aria-expanded", "false");
    });
  });
});

describe("[ui-v3-mobile-extended]", () => {
  const NOW = 1_766_500_000_000;

  const TEST_USER: User = {
    id: "u-m-ext",
    username: "producer",
    displayName: "林制作人",
    role: "admin",
    permissions: ["view", "discuss", "task_manage", "project_manage", "governance_manage"],
    allProjects: true,
    projectAccess: [],
    isActive: true,
    mustChangePassword: false,
    createdAt: NOW,
    updatedAt: NOW,
  };

  const SAMPLE_USAGE: SubscriptionUsageSummary = {
    generatedAt: NOW,
    dailyBudgetUsd: 10,
    overall: {
      level: "plenty",
      label: "充裕",
      ratio: 0.25,
      percent: 25,
      enabledCount: 1,
      measurableCount: 1,
      unavailableCount: 0,
      bottleneckId: "studio-daily-budget",
      bottleneckName: "工作台每日预算",
      totalTodayRuns: 4,
      totalActiveRuns: 1,
      totalTodayTokens: 8000,
      totalTodayCostUsd: 2.5,
    },
    items: [],
  };

  const SAMPLE_PROJECT: Project = {
    id: "p-star",
    name: "星蚀计划",
    slug: "star-eclipse",
    description: "动作 Roguelike",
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

  function installMobileViewport() {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 390,
    });
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: 844,
    });
    window.matchMedia = vi.fn().mockImplementation((query: string) => {
      const matches =
        query.includes("max-width: 1023px") ||
        query.includes("max-width: 767px") ||
        query.includes("max-width: 639px") ||
        query.includes("pointer: coarse");
      return {
        matches,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      };
    });
    window.dispatchEvent(new Event("resize"));
  }

  function jsonRes(data: unknown, status = 200): Response {
    return new Response(JSON.stringify(data), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }

  describe("UI v3 P6-B Extended Mobile (390×844)", () => {
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    const originalMatchMedia = window.matchMedia;

    beforeEach(() => {
      vi.restoreAllMocks();
      installMobileViewport();
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes("/healthz")) {
          return jsonRes({ status: "ok", serverVersion: "0.7.0" });
        }
        if (url.includes("/api/auth/me")) {
          return jsonRes({ user: TEST_USER, producerMemberId: "m-1" });
        }
        if (url.includes("/api/projects")) {
          return jsonRes({ projects: [SAMPLE_PROJECT] });
        }
        return jsonRes({});
      });
    });

    afterEach(() => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: originalWidth,
      });
      Object.defineProperty(window, "innerHeight", {
        configurable: true,
        writable: true,
        value: originalHeight,
      });
      window.matchMedia = originalMatchMedia;
    });

    it("renders MobileSettingsHome with all 4 groups, 12 categories, quota, notifications, studio pages, and avatar picker trigger", async () => {
      const onOpenSettings = vi.fn();
      const onOpenStudioPages = vi.fn();
      const onOpenNotifications = vi.fn();
      const onOpenQuota = vi.fn();
      const onLogout = vi.fn();
      const onOpenSearch = vi.fn();

      render(
        <MobileSettingsHome
          displayName="林制作人"
          username="producer"
          roleLabel="管理员"
          connectionLabel="已连接"
          serverVersion="0.7.0"
          usage={SAMPLE_USAGE}
          unreadNotificationsCount={3}
          onOpenQuota={onOpenQuota}
          onOpenSettings={onOpenSettings}
          onOpenStudioPages={onOpenStudioPages}
          onOpenNotifications={onOpenNotifications}
          onOpenSearch={onOpenSearch}
          onOpenAccountModal={vi.fn()}
          onRefreshAll={vi.fn()}
          onLogout={onLogout}
        />,
      );

      expect(screen.getByTestId("mobile-me-page")).toBeTruthy();
      expect(screen.getByTestId("mobile-settings-home")).toBeTruthy();
      for (const group of SETTINGS_GROUPS) {
        expect(screen.getByTestId(`mobile-settings-group-${group.id}`)).toBeTruthy();
      }
      for (const sec of SETTINGS_SECTIONS) {
        expect(screen.getByTestId(`mobile-me-settings-${sec.id}`)).toBeTruthy();
      }

      fireEvent.click(screen.getByTestId("mobile-me-settings-network"));
      expect(onOpenSettings).toHaveBeenCalledWith("network");
      fireEvent.click(screen.getByTestId("mobile-me-settings-channels"));
      expect(onOpenSettings).toHaveBeenCalledWith("channels");
      fireEvent.click(screen.getByTestId("mobile-me-studio-pages"));
      expect(onOpenStudioPages).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByTestId("mobile-me-notifications"));
      expect(onOpenNotifications).toHaveBeenCalledTimes(1);
      const searchBtn = screen.getByTestId("mobile-me-search-btn");
      expect(searchBtn.className).not.toContain("gs-ring-hairline");
      expect(searchBtn.className).not.toMatch(/\bborder\b/);
      fireEvent.click(searchBtn);
      expect(onOpenSearch).toHaveBeenCalledTimes(1);
      const quotaBtn = screen.getByTestId("mobile-me-quota-card");
      expect(quotaBtn.className).not.toContain("gs-ring-hairline");
      expect(quotaBtn.className).not.toMatch(/\bborder\b/);
      fireEvent.click(quotaBtn);
      expect(onOpenQuota).toHaveBeenCalledTimes(1);
      const logoutBtn = screen.getByTestId("mobile-me-logout-btn");
      expect(logoutBtn.className).not.toContain("gs-ring-hairline");
      expect(logoutBtn.className).not.toMatch(/\bborder\b/);
      fireEvent.click(logoutBtn);
      expect(onLogout).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("mobile-me-avatar-btn")).toBeTruthy();
    });

    it("renders MobileStudioPagesList with all 9 studio pages including capabilities and handles navigation", () => {
      const onNavigate = vi.fn();
      const onBack = vi.fn();
      render(
        <MobileStudioPagesList
          canManageUsers={true}
          needsYouCount={4}
          discussionsCount={2}
          workflowsCount={1}
          nodesOnlineCount={2}
          onNavigate={onNavigate}
          onBack={onBack}
        />,
      );

      expect(screen.getByTestId("mobile-studio-pages-list")).toBeTruthy();
      for (const id of [
        "global_board",
        "global_chat",
        "studio",
        "workflows",
        "capabilities",
        "member_templates",
        "nodes",
        "users",
      ]) {
        expect(screen.getByTestId(`mobile-studio-page-${id}`)).toBeTruthy();
      }
      expect(screen.queryByTestId("mobile-studio-page-discussions")).toBeNull();
      fireEvent.click(screen.getByTestId("mobile-studio-page-capabilities"));
      expect(onNavigate).toHaveBeenCalledWith("capabilities");
      fireEvent.click(screen.getByTestId("mobile-studio-pages-back"));
      expect(onBack).toHaveBeenCalledTimes(1);
    });

    it("opens FontPickerSelect as a mobile bottom sheet with search and selection", () => {
      const onChange = vi.fn();
      render(
        <FontPickerSelect
          value="Inter"
          onChange={onChange}
          domain="ui"
          systemFonts={[{ family: "PingFang SC", source: "system", category: "sans", monospace: false }]}
          defaultFontFamily="Inter"
          testId="settings-ui-font-select"
          ariaLabel="界面字体"
        />,
      );

      fireEvent.click(screen.getByTestId("settings-ui-font-select"));
      const listbox = screen.getByTestId("settings-ui-font-select-listbox");
      expect(listbox.getAttribute("data-presentation")).toBe("sheet");
      const search = screen.getByTestId("settings-ui-font-select-search");
      fireEvent.change(search, { target: { value: "PingFang" } });
      fireEvent.click(screen.getByRole("option", { name: /PingFang SC/ }));
      expect(onChange).toHaveBeenCalledWith("PingFang SC");
    });

    it("shows G-15 QR scan/photo controls, paste pairing string, and mobile server error diagnostics in LoginView", async () => {
      render(
        <ToastProvider>
          <StudioProvider>
            <LoginView initialServerErrorDiagnostics="连接 127.0.0.1:3900 超时" />
          </StudioProvider>
        </ToastProvider>,
      );

      await waitFor(() => {
        expect(screen.getByTestId("login-server-error-diagnostics")).toBeTruthy();
      });
      expect(screen.getByTestId("login-server-error-retry")).toBeTruthy();
      expect(screen.getByTestId("login-server-error-switch-relay")).toBeTruthy();

      fireEvent.click(screen.getByTestId("login-mode-pairing"));
      await waitFor(() => {
        expect(screen.getByTestId("login-pairing-qr-section")).toBeTruthy();
      });
      expect(screen.queryByTestId("login-pairing-qr-degraded-notice")).toBeNull();
      expect(screen.getByTestId("login-pairing-qr-scan-btn")).toBeTruthy();
      expect(screen.getByTestId("login-pairing-qr-file-input")).toBeTruthy();
      expect(screen.getByTestId("login-pairing-manual-string-input")).toBeTruthy();
    });

    it("supports zoom controls on OrgGraphPanel at 390px", async () => {
      const graphFixture = {
        projectId: SAMPLE_PROJECT.id,
        multiBotEnabled: true,
        limits: {
          currentDepth: 2,
          maxOrgDepth: 3,
          currentBots: 2,
          maxBots: 6,
          dailyBudgetUsd: 10,
          allowR2CodeSummary: true,
        },
        roots: ["m-owner"],
        nodes: [
          {
            memberId: "m-owner",
            displayName: "林制作人",
            title: "制作人",
            slug: "owner",
            enabled: true,
            avatar: {},
            kind: "human",
            orgRole: "owner",
            depth: 0,
            reportsToMemberId: null,
            childrenIds: ["m-dir"],
            botStatus: "human",
            readScopeTier: "R3",
            autonomy: "full",
            pausedReason: null,
            dailyTurnsLimit: null,
            dailyTokensLimit: null,
            dailyUsdLimit: null,
            activeWorkItemsCount: 1,
            activeTicketsCount: 0,
            todayTurns: 0,
            todayTokens: 0,
            todayCostUsd: 0,
          },
          {
            memberId: "m-dir",
            displayName: "总控策划",
            title: "主策划",
            slug: "director",
            enabled: true,
            avatar: {},
            kind: "bot",
            orgRole: "director",
            depth: 1,
            reportsToMemberId: "m-owner",
            childrenIds: [],
            botStatus: "idle",
            readScopeTier: "R2",
            autonomy: "supervised",
            pausedReason: null,
            dailyTurnsLimit: 100,
            dailyTokensLimit: 200000,
            dailyUsdLimit: 5,
            activeWorkItemsCount: 2,
            activeTicketsCount: 1,
            todayTurns: 5,
            todayTokens: 1200,
            todayCostUsd: 0.25,
          },
        ],
      } as unknown as OrgGraphResponse;
      vi.spyOn(api, "getProjectOrgGraph").mockResolvedValue(graphFixture);

      render(
        <ToastProvider>
          <StudioProvider>
            <OrgGraphPanel projectId={SAMPLE_PROJECT.id} canManageOrg={false} />
          </StudioProvider>
        </ToastProvider>,
      );

      await waitFor(() => {
        expect(screen.getByTestId("org-graph-zoom-canvas")).toBeTruthy();
      });
      expect(screen.getByTestId("org-graph-zoom-reset").textContent).toContain("100%");
      fireEvent.click(screen.getByTestId("org-graph-zoom-out"));
      expect(screen.getByTestId("org-graph-zoom-reset").textContent).toContain("85%");
      fireEvent.click(screen.getByTestId("org-graph-zoom-in"));
      expect(screen.getByTestId("org-graph-zoom-reset").textContent).toContain("100%");
    });

    it("defaults TaskReportFileDiffPanel to line-wrap on mobile and defaults ExecutionTraceNetworkView to table timeline", async () => {
      const files: TaskReportDiffFileSummary[] = [
        {
          path: "src/gameplay/boss.ts",
          status: "modified",
          additions: 12,
          deletions: 3,
          isBinary: false,
          isImage: false,
          inReport: true,
          inGit: true,
        },
      ];
      vi.spyOn(api, "getTaskReportFileDiff").mockResolvedValue({
        projectId: SAMPLE_PROJECT.id,
        taskId: "t-1",
        sourceKind: "merge_commit",
        path: "src/gameplay/boss.ts",
        requestedPath: "src/gameplay/boss.ts",
        status: "modified",
        state: "ok",
        additions: 1,
        deletions: 0,
        isBinary: false,
        isImage: false,
        totalLines: 2,
        offsetLines: 0,
        returnedLines: 2,
        hasMore: false,
        hunks: [
          {
            header: "@@ -1,1 +1,2 @@",
            oldStart: 1,
            oldCount: 1,
            newStart: 1,
            newCount: 2,
            lines: [
              { type: "context", oldLine: 1, newLine: 1, content: "export const phase = 1;" },
              { type: "add", oldLine: null, newLine: 2, content: "export const cooldownMs = 4500;" },
            ],
          },
        ],
      } as unknown as Awaited<ReturnType<typeof api.getTaskReportFileDiff>>);

      const { unmount } = render(
        <TaskReportFileDiffPanel
          projectId={SAMPLE_PROJECT.id}
          taskId="t-1"
          filePath="src/gameplay/boss.ts"
          files={files}
          onSelectFile={vi.fn()}
          onBackToReport={vi.fn()}
        />,
      );

      await waitFor(() => {
        expect(screen.getByTestId("diff-toggle-wrap").getAttribute("aria-pressed")).toBe("true");
      });
      unmount();

      render(
        <ExecutionTraceNetworkView
          trace={{
            projectId: SAMPLE_PROJECT.id,
            scope: "latest",
            selectedBatchId: "b-1",
            generatedAt: NOW,
            coordinator: {
              id: "coord-1",
              kind: "coordinator",
              label: "总控策划",
              status: "idle",
              startedAt: NOW - 10000,
              finishedAt: NOW,
              turnCount: 2,
            },
            batches: [],
            nodes: [],
            edges: [],
            steps: [],
          } as unknown as Parameters<typeof ExecutionTraceNetworkView>[0]["trace"]}
          loading={false}
          error={null}
          scope="latest"
          selectedBatchId="b-1"
          onSelectBatch={vi.fn()}
          onRefresh={vi.fn()}
          onOpenJobReport={vi.fn()}
          onOpenJobLogs={vi.fn()}
        />,
      );
      expect(screen.getByTestId("trace-mobile-timeline")).toBeTruthy();
      expect(screen.getByTestId("trace-graph-view-table").getAttribute("data-active")).toBe("true");
    });

    it("renders ImageViewerPane mobile action bar and opens ComposerModelSelector as bottom sheet", () => {
      const onSendToChat = vi.fn();
      render(
        <ImageViewerPane
          tab={{
            id: "img-1",
            singletonKey: "img-1",
            openedAt: NOW,
            kind: "image_viewer",
            title: "boss_concept.png",
            payload: {
              src: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='10' height='10'/>",
              title: "boss_concept.png",
              onSendToChat,
            },
          }}
          active={true}
          wide={false}
          isMobileViewport={true}
          payload={{
            src: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='10' height='10'/>",
            title: "boss_concept.png",
            onSendToChat,
          }}
          closeTab={vi.fn()}
          closeDock={vi.fn()}
          toggleWide={vi.fn()}
          updateTab={vi.fn()}
          openPane={vi.fn()}
        />,
      );
      expect(screen.getByTestId("image-viewer-mobile-actions")).toBeTruthy();

      render(
        <ComposerModelSelector
          providerId="codex"
          modelId="gpt-5"
          modelLabel="GPT-5"
          modelEffort="medium"
          providers={[
            {
              id: "codex",
              displayName: "Codex",
              available: true,
              resolvedPath: "/usr/local/bin/codex",
              version: "1.0.0",
              supportsHttpMcp: true,
              supportsStdioMcp: true,
              models: [
                {
                  id: "gpt-5",
                  name: "GPT-5",
                  supportedEfforts: [
                    { value: "low", name: "低" },
                    { value: "medium", name: "中" },
                    { value: "high", name: "高" },
                  ],
                },
              ],
            },
          ]}
          canSwitch={true}
          onSwitch={vi.fn()}
        />,
      );
      fireEvent.click(screen.getByTestId("worker-model-switcher-trigger"));
      const modelMenu = screen.getByTestId("worker-model-switcher-menu");
      expect(modelMenu.getAttribute("data-presentation")).toBe("sheet");
      expect(screen.queryByTestId("worker-effort-switcher-trigger")).toBeNull();
      expect(within(modelMenu).getByTestId("worker-model-effort-section")).toBeInTheDocument();
    });

    it("renders NotificationCenter sheet + push banner, ConfirmDialog alert, ConnectionBanner, and CapabilityCuiPalette", () => {
      render(
        <>
          <NotificationCenter
            open={true}
            onClose={vi.fn()}
            pushBanner={{ title: "Boss 原型等待拍板", body: "点击查看详情", onDismiss: vi.fn() }}
          />
          <ConfirmDialog
            open={true}
            title="删除测试项目？"
            description="删除后不可恢复"
            tone="danger"
            confirmLabel="确认删除"
            testId="mobile-confirm-delete"
            onConfirm={vi.fn()}
            onCancel={vi.fn()}
          />
          <ConnectionBanner
            visible={true}
            serverRestartState={{ phase: "idle", message: null, activeTasksCount: 0 }}
            wsStatus="disconnected"
            syncStatus="error"
            syncError="网络已断开，正在等待重连"
            reconnectAttempt={2}
            nextRetrySeconds={5}
            onRetry={vi.fn()}
          />
          <CapabilityCuiPalette
            skills={[
              {
                id: "sk-1",
                slug: "slice",
                name: "自动切图",
                description: "识别透明区域",
                scope: "studio",
                status: "active",
                ownerRole: "art",
                cuiSpec: { slashCommand: "/slice", aliases: [] },
              } as unknown as Skill,
            ]}
            query="/"
            onClose={vi.fn()}
            onInsertPrompt={vi.fn()}
            onRunResult={vi.fn()}
          />
        </>,
      );

      expect(screen.getByTestId("notification-center-popover").getAttribute("data-presentation")).toBe("sheet");
      expect(screen.getByTestId("mobile-push-banner")).toBeTruthy();
      expect(screen.getByTestId("mobile-confirm-delete").getAttribute("role")).toBe("alertdialog");
      expect(screen.getByTestId("connection-sync-banner")).toBeTruthy();
      const retryBtn = screen.getByTestId("connection-sync-retry-button");
      expect(retryBtn).toBeTruthy();
      expect(retryBtn.getAttribute("data-variant")).not.toBe("secondary");
      expect(retryBtn.className).not.toMatch(/\bborder\b/);
      expect(screen.getByTestId("cui-slash-palette")).toBeTruthy();
      expect(screen.getByTestId("cui-slash-item-slice")).toBeTruthy();
    });

    it("opens AvatarPickerModal from MobileSettingsHome and keeps Light theme container clean", async () => {
      document.documentElement.setAttribute("data-theme", "light");
      render(
        <MobileSettingsHome
          displayName="林制作人"
          username="producer"
          roleLabel="管理员"
          connectionLabel="已连接"
          serverVersion="0.7.0"
          usage={SAMPLE_USAGE}
          onOpenQuota={vi.fn()}
          onOpenSettings={vi.fn()}
          onOpenAccountModal={vi.fn()}
          onRefreshAll={vi.fn()}
          onLogout={vi.fn()}
        />,
      );
      fireEvent.click(screen.getByTestId("mobile-me-avatar-btn"));
      await waitFor(() => {
        expect(screen.getByRole("dialog")).toBeTruthy();
      });
      document.documentElement.removeAttribute("data-theme");
    });

    it("renders OnboardingWizard skip confirmation as a bottom sheet on mobile", async () => {
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes("/healthz")) return jsonRes({ status: "ok", serverVersion: "0.7.0" });
        if (url.includes("/api/auth/me")) return jsonRes({ user: TEST_USER, producerMemberId: "m-1" });
        if (url.includes("/api/projects")) return jsonRes({ projects: [SAMPLE_PROJECT] });
        if (url.includes("/api/onboarding")) {
          return jsonRes({
            version: 1,
            required: true,
            legacyDetected: false,
            startedAt: NOW,
            completedAt: null,
            skippedAt: null,
            reopenedAt: null,
            currentStep: "welcome",
            steps: {
              welcome: "pending",
              account: "pending",
              runtime: "pending",
              appearance: "pending",
              project: "pending",
              finish: "pending",
            },
            summary: {},
            updatedAt: NOW,
          });
        }
        return jsonRes({});
      });
      const { ensureBuiltinOnboardingSlotsRegistered } = await import(
        "../src/components/onboarding/registerBuiltinSlots"
      );
      ensureBuiltinOnboardingSlotsRegistered();
      render(
        <ToastProvider>
          <StudioProvider>
            <OnboardingWizard />
          </StudioProvider>
        </ToastProvider>,
      );
      const wizard = await screen.findByTestId("onboarding-wizard");
      expect(wizard).toBeTruthy();
      fireEvent.click(screen.getByTestId("onboarding-skip-button"));
      const skipDialog = await screen.findByTestId("onboarding-skip-confirm");
      expect(skipDialog.getAttribute("data-presentation")).toBe("sheet");
    });

    it("renders MobileNeedsYouPage empty state, CommandPalette cancel, ComposerPendingQuotesBar, and CreateProjectModal sheet", async () => {
      const { unmount } = render(
        <ToastProvider>
          <MobileNeedsYouPage />
        </ToastProvider>,
      );
      expect(screen.getByTestId("mobile-needs-you-page")).toBeTruthy();
      expect(screen.getByTestId("turn-based-inbox-view")).toBeTruthy();
      expect(screen.getByTestId("triage-empty-state")).toHaveTextContent(
        "收件箱已清空",
      );
      unmount();

      const onClosePalette = vi.fn();
      const { unmount: unmountPalette } = render(
        <ToastProvider>
          <StudioProvider>
            <CommandPalette open={true} onClose={onClosePalette} />
          </StudioProvider>
        </ToastProvider>,
      );
      fireEvent.click(screen.getByTestId("command-palette-mobile-cancel"));
      expect(onClosePalette).toHaveBeenCalledTimes(1);
      unmountPalette();

      const { unmount: unmountQuotes } = render(
        <ComposerPendingQuotesBar
          quotes={[
            {
              id: "q-1",
              sourceKind: "message",
              sourceId: "m-1",
              sourceLabel: "总控对话",
              title: "Boss 二阶段冷却",
              quoteText: "确认 Boss 二阶段掉落系数保持 1.25",
              intent: "default",
              createdAt: NOW,
            } as unknown as Parameters<typeof ComposerPendingQuotesBar>[0]["quotes"][number],
          ]}
          onUpdateQuote={vi.fn()}
          onRemoveQuote={vi.fn()}
        />,
      );
      expect(screen.getByTestId("dispatch-pending-quotes")).toBeTruthy();
      expect(screen.getByText(/确认 Boss 二阶段掉落系数/)).toBeTruthy();
      unmountQuotes();

      // Verify CreateProjectModal and MobileHyperlinkSheet (delegated by RightDockHost) cover all fullscreen pane kinds
      const mobileSheetSrc = [
        fs.readFileSync(
          path.resolve(__dirname, "../src/components/v3/mobile/MobileHyperlinkSheet.tsx"),
          "utf8",
        ),
        fs.readFileSync(
          path.resolve(__dirname, "../src/lib/right-dock/use-right-dock-host.ts"),
          "utf8",
        ),
      ].join("\n");
      const rightDockSrc = fs.readFileSync(
        path.resolve(__dirname, "../src/components/right-dock/RightDockHost.tsx"),
        "utf8",
      );
      expect(rightDockSrc).toContain("<MobileHyperlinkSheet");
      for (const kind of [
        "game_preview",
        "browser",
        "image_viewer",
        "file_diff",
        "worker_session",
        "trace",
        "creative_plan",
        "connectors",
      ]) {
        expect(mobileSheetSrc).toContain(`"${kind}"`);
      }

      const createModalSrc = fs.readFileSync(
        path.resolve(__dirname, "../src/components/CreateProjectModal.tsx"),
        "utf8",
      );
      expect(createModalSrc).toContain("<Dialog");
      expect(CreateProjectModal).toBeTruthy();
    });

    it("renders NativeUpdateToast with mandatory force-update alertdialog when native_apk_required", async () => {
      vi.useFakeTimers();
      try {
        vi.spyOn(runtime, "isNativeAppRuntime").mockReturnValue(true);
        vi.spyOn(updateManager, "loadUpdatePreferences").mockReturnValue({
          autoCheck: true,
          channel: "stable",
          includePrerelease: false,
        } as unknown as ReturnType<typeof updateManager.loadUpdatePreferences>);
        vi.spyOn(updateManager, "checkForUpdates").mockResolvedValue({
          status: "update_available",
          platform: "mobile",
          requiresMeteredConfirm: false,
          mobilePlan: {
            action: "native_apk_required",
            androidApk: {
              version: "0.9.0",
              url: "https://example.com/gamestudio-0.9.0.apk",
              sha256: "abc",
              sizeBytes: 1024,
            },
          },
        } as unknown as Awaited<ReturnType<typeof updateManager.checkForUpdates>>);

        render(<NativeUpdateToast serverVersion="0.9.0" />);
        await act(async () => {
          await vi.advanceTimersByTimeAsync(2600);
          await Promise.resolve();
          await Promise.resolve();
        });
        expect(screen.getByTestId("native-update-toast")).toBeTruthy();
        expect(screen.getByTestId("native-force-update-dialog")).toBeTruthy();
        expect(screen.getByTestId("native-force-update-dialog").getAttribute("role")).toBe("alertdialog");
      } finally {
        vi.useRealTimers();
      }
    });
  });
});

describe("[ui-v3-mobile-tabs]", () => {
  const NOW = 1_766_500_000_000;

  const TEST_USER: User = {
    id: "u-m1",
    username: "producer",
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
    id: "p-frost",
    name: "FrostTD",
    slug: "frost-td",
    description: "塔防策略游戏",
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

  const SAMPLE_USAGE: SubscriptionUsageSummary = {
    generatedAt: NOW,
    dailyBudgetUsd: 10,
    overall: {
      level: "plenty",
      label: "充裕",
      ratio: 0.26,
      percent: 26,
      enabledCount: 2,
      measurableCount: 2,
      unavailableCount: 0,
      bottleneckId: "studio-daily-budget",
      bottleneckName: "工作台每日预算",
      totalTodayRuns: 6,
      totalActiveRuns: 2,
      totalTodayTokens: 12000,
      totalTodayCostUsd: 2.6,
    },
    items: [
      {
        id: "studio-daily-budget",
        providerId: "studio",
        displayName: "工作台每日预算",
        planLabel: "全局预算上限",
        kind: "studio_budget",
        enabled: true,
        available: true,
        roles: [],
        activeModel: null,
        modelsCount: 0,
        version: null,
        quota: {
          availability: "available",
          source: "local_budget",
          unit: "usd",
          used: 2.6,
          limit: 10,
          remaining: 7.4,
          ratio: 0.26,
          percent: 26,
          level: "plenty",
          levelLabel: "充裕",
          resetCycle: "daily",
          resetAt: NOW + 3600_000,
          note: null,
        },
        localUsage: {
          todayRuns: 6,
          cycleRuns: 6,
          activeRuns: 2,
          todayTokens: 12000,
          cycleTokens: 12000,
          todayCostUsd: 2.6,
          cycleCostUsd: 2.6,
          lastUsedAt: NOW,
        },
        error: null,
      },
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

  function installMobileFetchMock() {
    return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const rawUrl =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const pathname = new URL(rawUrl, "http://127.0.0.1:3900").pathname;
      if (pathname === "/api/auth/me") {
        return jsonResponse({ user: TEST_USER, producerMemberId: "m-1" });
      }
      if (pathname === "/healthz") {
        return jsonResponse({ status: "ok", serverVersion: "0.7.0" });
      }
      if (pathname === "/api/projects") {
        return jsonResponse({ projects: [TEST_PROJECT] });
      }
      if (pathname === "/api/studio/overview") {
        return jsonResponse({
          generatedAt: NOW,
          filter: "all",
          totals: {
            totalProjects: 1,
            activeProjects: 1,
            attentionProjects: 1,
            runningProjects: 1,
            runningAgents: 2,
            needsYou: 2,
            todaySpendUsd: 2.6,
            budgetRemainingPct: 74,
          },
          projects: [],
          needsYouWorkItems: [],
        });
      }
      if (pathname === "/api/dispatch/overview") {
        return jsonResponse({ projects: [], pendingDecisions: [] });
      }
      if (pathname === "/api/subscription-usage") {
        return jsonResponse(SAMPLE_USAGE);
      }
      if (pathname === "/api/org/inbox") {
        return jsonResponse({
          memberId: "m-1",
          needsYouItems: [
            {
              id: "wi-ny-1",
              projectId: TEST_PROJECT.id,
              number: 12,
              key: "WI-12",
              title: "确认 Boss 阶段技能冷却",
              summary: "需要制作人拍板",
              status: "needs_you",
              priority: "p1",
              kind: "decision",
              updatedAt: NOW,
            },
          ],
          assignedToMeItems: [],
          ownedByMeItems: [],
          unclaimedItems: [],
          unreadDecisions: 1,
          deliveries: [],
          directorDigests: [],
          pendingMemberProposals: [],
        });
      }
      if (pathname.endsWith("/org/members")) return jsonResponse({ members: [] });
      if (pathname.endsWith("/org/threads")) return jsonResponse({ threads: [] });
      if (pathname.endsWith("/work-items")) return jsonResponse({ items: [] });
      if (pathname.endsWith("/task-reports")) return jsonResponse({ reports: [] });
      if (pathname.endsWith("/director-digest")) return jsonResponse({ digest: null });
      if (pathname.endsWith("/bot-turns")) return jsonResponse({ turns: [] });
      if (pathname.endsWith("/org/costs")) return jsonResponse({ totalCostUsd: 2.6 });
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
          messagePagination: {
            totalCount: 0,
            hasMoreOlder: false,
            hasMoreNewer: false,
            oldestCursor: null,
            newestCursor: null,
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
        runs: [],
        discussions: [],
        users: [],
        plugins: [],
      });
    });
  }

  describe("UI v3 mobile tabs, quota sheet, Me page & back navigation", () => {
    const originalWs = globalThis.WebSocket;
    const originalWidth = window.innerWidth;

    beforeEach(() => {
      window.localStorage.clear();
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: 390,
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

    it("renders Multica v2 bottom 4-Tab + More bar (收件箱/工作/会话/预览/更多) with single badge on Inbox and zero quota strip", async () => {
      const user = userEvent.setup();
      const onSelectTab = vi.fn();
      const onSelectMulticaTab = vi.fn();
      const onSelectMoreItem = vi.fn();

      render(
        <MobileTabBar
          activeTab="overview"
          needsYouCount={3}
          runningAgentsCount={2}
          serverVersion="0.7.0"
          wsStatus="connected"
          onSelectTab={onSelectTab}
          onSelectMulticaTab={onSelectMulticaTab}
          onSelectMoreItem={onSelectMoreItem}
          usage={SAMPLE_USAGE}
          usageLoading={false}
          usageError={null}
          quotaOpen={false}
          onQuotaOpenChange={vi.fn()}
          onRefreshUsage={vi.fn()}
          onOpenQuotaSettings={vi.fn()}
        />,
      );

      const bar = screen.getByTestId("mobile-tab-bar");
      expect(bar).toHaveAttribute("data-multica-v2", "true");
      expect(within(bar).queryByTestId("mobile-tab-bar-quota-strip")).toBeNull();

      const tabs = within(bar).getAllByRole("button");
      expect(tabs.map((el) => el.textContent?.replace(/\d+/g, "").trim())).toEqual([
        "收件箱",
        "会话",
        "任务",
        "预览",
        "更多",
      ]);
      expect(within(bar).getByTestId("mobile-tab-inbox-badge")).toHaveTextContent("3");
      expect(within(bar).getByTestId("mobile-tab-more")).toHaveAttribute("data-active", "true");

      await user.click(within(bar).getByTestId("mobile-tab-tasks"));
      expect(onSelectTab).toHaveBeenCalledWith("project");
      expect(onSelectMulticaTab).toHaveBeenCalledWith("tasks");

      await user.click(within(bar).getByTestId("mobile-tab-inbox"));
      expect(onSelectTab).toHaveBeenCalledWith("triage");
      expect(onSelectMulticaTab).toHaveBeenCalledWith("inbox");

      await user.click(within(bar).getByTestId("mobile-tab-more"));
      const pop = await screen.findByTestId("mobile-more-popover");
      await user.click(within(pop).getByTestId("mobile-more-item-settings"));
      expect(onSelectMoreItem).toHaveBeenCalledWith("settings");
      expect(onSelectTab).toHaveBeenCalledWith("me");
    });

    it("switches across Multica v2 tabs and More popover inside AppShell at 390px and opens quota bottom sheet", async () => {
      window.localStorage.setItem("gamestudio_selected_project_id", TEST_PROJECT.id);
      installMobileFetchMock();
      const user = userEvent.setup();

      render(
        <ToastProvider>
          <App />
        </ToastProvider>,
      );

      const tabBar = await screen.findByTestId("mobile-tab-bar");
      expect(within(tabBar).getByTestId("mobile-tab-tasks")).toHaveAttribute("aria-current", "page");

      // Global overview via top-left switcher -> All Projects + More -> 任务看板
      await user.click(within(tabBar).getByTestId("mobile-tab-more"));
      await user.click(await screen.findByTestId("mobile-more-item-board"));
      await user.click(screen.getByTestId("mobile-project-pill"));
      await user.click(await screen.findByTestId("mobile-project-sheet-all-projects"));
      expect(await screen.findByTestId("global-overview-view")).toBeInTheDocument();

      // Inbox tab
      await user.click(within(tabBar).getByTestId("mobile-tab-inbox"));
      expect(await screen.findByTestId("mobile-needs-you-page")).toBeInTheDocument();

      // Comm tab
      await user.click(within(tabBar).getByTestId("mobile-tab-comm"));
      expect(await screen.findByTestId("col2-global-comm-panel").catch(() => screen.findByTestId("studio-global-dispatcher-chat"))).toBeInTheDocument();

      // Preview tab
      await user.click(within(tabBar).getByTestId("mobile-tab-preview"));
      expect(await screen.findByTestId("all-projects-preview-view")).toBeInTheDocument();

      // Back to single project tasks tab
      await user.click(screen.getByTestId("mobile-project-pill"));
      await user.click(await screen.findByTestId(`mobile-project-sheet-item-${TEST_PROJECT.id}`));
      await user.click(within(tabBar).getByTestId("mobile-tab-tasks"));
      expect(await screen.findByTestId("mobile-project-header")).toBeInTheDocument();

      // Open settings home -> general settings via More popover
      await user.click(within(tabBar).getByTestId("mobile-tab-more"));
      await user.click(await screen.findByTestId("mobile-more-item-settings"));
      expect(await screen.findByTestId("mobile-settings-home")).toBeInTheDocument();
      await user.click(screen.getByTestId("mobile-me-settings-general"));
      expect(await screen.findByTestId("studio-settings-view")).toBeInTheDocument();
    });

    it("renders SubscriptionQuotaEntry as a bottom Sheet on compact viewports", () => {
      const onOpenChange = vi.fn();
      render(
        <SubscriptionQuotaEntry
          variant="statusbar"
          testIdPrefix="subscription-quota"
          usage={SAMPLE_USAGE}
          loading={false}
          error={null}
          open={true}
          onOpenChange={onOpenChange}
          onRefresh={vi.fn()}
          onOpenQuotaSettings={vi.fn()}
        />,
      );

      const sheet = screen.getByTestId("subscription-quota-popover");
      expect(sheet).toHaveAttribute("data-presentation", "sheet");
      expect(sheet).toHaveAttribute("data-sheet-variant", "bottom");
      expect(within(sheet).getByTestId("quota-popover-refresh-button")).toBeInTheDocument();
      expect(within(sheet).getByTestId("quota-popover-settings-button")).toBeInTheDocument();

      fireEvent.keyDown(document, { key: "Escape" });
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it("renders MobileMePage with avatar picker trigger, quota card, settings shortcuts, templates, version & logout", async () => {
      const user = userEvent.setup();
      const onOpenSettings = vi.fn();
      const onOpenQuota = vi.fn();
      const onOpenMemberTemplates = vi.fn();
      const onLogout = vi.fn();

      render(
        <ToastProvider>
          <MobileMePage
            displayName="制作人"
            username="producer"
            roleLabel="管理员"
            connectionLabel="在线"
            serverVersion="0.7.0"
            usage={SAMPLE_USAGE}
            onOpenQuota={onOpenQuota}
            onOpenSettings={onOpenSettings}
            onOpenMemberTemplates={onOpenMemberTemplates}
            onOpenAccountModal={vi.fn()}
            onRefreshAll={vi.fn()}
            onLogout={onLogout}
          />
        </ToastProvider>,
      );

      expect(screen.getByTestId("mobile-me-page")).toBeInTheDocument();
      await user.click(screen.getByTestId("mobile-me-avatar-btn"));
      expect(await screen.findByTestId("avatar-picker-modal")).toBeInTheDocument();
      await user.click(screen.getByTestId("avatar-picker-modal-close"));
      await waitFor(() => {
        expect(screen.queryByTestId("avatar-picker-modal")).toBeNull();
      });

      await user.click(screen.getByTestId("mobile-me-quota-card"));
      expect(onOpenQuota).toHaveBeenCalledTimes(1);

      await user.click(screen.getByTestId("mobile-me-settings-general"));
      expect(onOpenSettings).toHaveBeenCalledWith("general");

      expect(screen.queryByTestId("mobile-me-member-templates")).toBeNull();
      expect(screen.queryByTestId("mobile-me-account-security")).toBeNull();
      await user.click(screen.getByTestId("mobile-me-settings-templates"));
      expect(onOpenSettings).toHaveBeenCalledWith("templates");

      expect(screen.getByTestId("mobile-me-page")).toHaveTextContent("v0.7.0");
      await user.click(screen.getByTestId("mobile-me-logout-btn"));
      expect(onLogout).toHaveBeenCalledTimes(1);
    });

    it("resolves mobile startup location, root tab mapping, and strict back priority", () => {
      expect(
        resolveInitialStudioTab({
          savedTab: null,
          isMobile: true,
          mobileHomeMigrated: false,
          hasSavedProject: true,
        }),
      ).toBe("chat");
      expect(
        resolveInitialStudioTab({
          savedTab: null,
          isMobile: true,
          mobileHomeMigrated: false,
          hasSavedProject: false,
        }),
      ).toBe("global_board");

      expect(resolveMobileRootTab("global_board", false)).toBe("overview");
      expect(resolveMobileRootTab("chat", false)).toBe("project");
      expect(resolveMobileRootTab("triage", false)).toBe("triage");
      expect(resolveMobileRootTab("settings", false)).toBe("me");
      expect(resolveMobileRootTab("chat", true)).toBe("me");

      const base = {
        hasActiveOverlay: false,
        mobileQuotaPopoverOpen: false,
        mobileTopAccountMenuOpen: false,
        mobileDrawerAccountMenuOpen: false,
        mobileDrawerOpen: false,
        quotaPopoverOpen: false,
        accountMenuOpen: false,
        executionDrawerOpen: false,
        activeInspectorTaskId: null,
        createProjectModalOpen: false,
        accountModalOpen: false,
        mobileMeOpen: false,
        mobileCommInDetail: false,
        activeTab: "global_board" as const,
        projectViewMode: "overview" as const,
      };

      expect(resolveMobileBackAction({ ...base, hasActiveOverlay: true, mobileDrawerOpen: true })).toBe(
        "close_active_overlay",
      );
      expect(
        resolveMobileBackAction({ ...base, mobileDrawerOpen: true, executionDrawerOpen: true }),
      ).toBe("close_mobile_drawer");
      expect(
        resolveMobileBackAction({ ...base, executionDrawerOpen: true, mobileCommInDetail: true }),
      ).toBe("close_execution_drawer");
      expect(
        resolveMobileBackAction({
          ...base,
          activeTab: "chat",
          projectViewMode: "comm",
          mobileCommInDetail: true,
        }),
      ).toBe("exit_mobile_comm_detail");
      expect(
        resolveMobileBackAction({ ...base, activeTab: "chat", projectViewMode: "board" }),
      ).toBe("return_chat_view");
      expect(resolveMobileBackAction({ ...base, mobileMeOpen: true })).toBe("close_mobile_me");
      expect(resolveMobileBackAction({ ...base, activeTab: "triage" })).toBe("return_global_home");
      expect(resolveMobileBackAction(base)).toBe("none");
    });
  });
});
