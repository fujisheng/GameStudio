import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DAY_MS,
  type OrgMemberSummary,
  type Project,
  type ProjectOrgMember,
  type WorkItem,
  type WorkItemDetail,
} from "@gamestudio/protocol";
import { api, type TaskReportRecord, type WorkerJob } from "../src/lib/api";
import { RightDockActionsContext } from "../src/lib/right-dock";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import {
  clearProjectOverviewCache,
  resetBoardUiState,
} from "../src/lib/v3/use-project-overview-data";
import { resetScopedWorkItemsCacheForTests } from "../src/lib/v3/use-scoped-work-items";
import {
  getWorkCol2State,
  resetWorkCol2Store,
} from "../src/lib/v3/work-col2-store";
import { WorkItemDetailCanvas } from "../src/components/v3/board/WorkItemDetailCanvas";
import { WorkerLiveChatPanel } from "../src/components/WorkerLiveChatPanel";
import { WorkerSessionBreadcrumb } from "../src/components/WorkerSessionBreadcrumb";
import { MobileWorkerLiveView } from "../src/components/v3/mobile/comm/MobileWorkerLiveView";
import { WorkCol2Panel } from "../src/components/v3/shell/col2/WorkCol2Panel";
import { WorkStandaloneReportView } from "../src/components/v3/board/WorkStandaloneReportView";
import { MobileWorkbenchTasksTab } from "../src/components/v3/mobile/workbench/MobileWorkbenchTasksTab";
import { WorkItemCard } from "../src/components/board/WorkItemCard";
import { BoardKanbanView } from "../src/components/v3/board/BoardKanbanView";
import { MobileWorkbenchBoardTab } from "../src/components/v3/mobile/workbench/MobileWorkbenchBoardTab";
import { TaskLifecycleStepper } from "../src/components/v3/board/TaskLifecycleStepper";

const workspaceV3MockRef: { current: Record<string, unknown> } = {
  current: {},
};

vi.mock("../src/lib/v3/workspace-context", () => ({
  useOptionalWorkspaceV3: () => workspaceV3MockRef.current,
}));

const NOW = 1_767_000_000_000;

const PROJECT: Project = {
  id: "p-lineage",
  name: "Starforge",
  slug: "starforge",
  description: "统一血缘测试项目",
  engineType: "unity",
  priority: 90,
  status: "active",
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: NOW - 10 * DAY_MS,
  updatedAt: NOW,
};

const HUMAN_OWNER: OrgMemberSummary = {
  id: "m-human-1",
  kind: "human",
  displayName: "叶繁华",
  slug: "yefanhua",
  userId: "u-owner",
  avatar: {},
};

const BOT_DIRECTOR: OrgMemberSummary = {
  id: "m-bot-dir",
  kind: "bot",
  displayName: "项目总管",
  slug: "director",
  userId: null,
  avatar: {},
};

const BOT_QA: OrgMemberSummary = {
  id: "m-bot-qa",
  kind: "bot",
  displayName: "QA 验收官",
  slug: "qa-bot",
  userId: null,
  avatar: {},
};

const PROJECT_MEMBERS: ProjectOrgMember[] = [
  {
    id: "pm-human",
    projectId: PROJECT.id,
    memberId: HUMAN_OWNER.id,
    kind: "human",
    slug: HUMAN_OWNER.slug,
    displayName: HUMAN_OWNER.displayName,
    userId: HUMAN_OWNER.userId,
    orgRole: "owner",
    title: "制作人",
    reportsToMemberId: null,
    permissions: {} as ProjectOrgMember["permissions"],
    notifyPrefs: {},
    avatar: {},
    sourceTemplateId: null,
    sourceTemplateVersion: null,
    templateSnapshot: {},
    overrides: {},
    enabled: true,
    isActive: true,
    joinedAt: NOW - 5 * DAY_MS,
  },
  {
    id: "pm-bot-dir",
    projectId: PROJECT.id,
    memberId: BOT_DIRECTOR.id,
    kind: "bot",
    slug: BOT_DIRECTOR.slug,
    displayName: BOT_DIRECTOR.displayName,
    userId: null,
    orgRole: "director",
    title: "总管",
    reportsToMemberId: HUMAN_OWNER.id,
    permissions: {} as ProjectOrgMember["permissions"],
    notifyPrefs: {},
    avatar: {},
    sourceTemplateId: null,
    sourceTemplateVersion: null,
    templateSnapshot: {},
    overrides: {},
    enabled: true,
    isActive: true,
    joinedAt: NOW - 5 * DAY_MS,
  },
  {
    id: "pm-bot-qa",
    projectId: PROJECT.id,
    memberId: BOT_QA.id,
    kind: "bot",
    slug: BOT_QA.slug,
    displayName: BOT_QA.displayName,
    userId: null,
    orgRole: "member",
    title: "QA",
    reportsToMemberId: BOT_DIRECTOR.id,
    permissions: {} as ProjectOrgMember["permissions"],
    notifyPrefs: {},
    avatar: {},
    sourceTemplateId: null,
    sourceTemplateVersion: null,
    templateSnapshot: {},
    overrides: {},
    enabled: true,
    isActive: true,
    joinedAt: NOW - 4 * DAY_MS,
  },
];

function makeItem(overrides: Partial<WorkItem> = {}): WorkItem {
  return {
    id: "wi-10",
    projectId: PROJECT.id,
    number: 10,
    parentItemId: null,
    milestoneId: null,
    originThreadId: "thr-origin-1",
    originMessageId: "msg-origin-1",
    legacyTaskId: null,
    title: "核心战斗闭环",
    descriptionMd: "完成战斗主循环与命中反馈。",
    doneMeans: "单测与 QA 验收通过。",
    itemType: "task",
    status: "in_progress",
    lifecycleStage: "reviewing",
    reviewPolicy: "require_review",
    reviewSubmittedAt: NOW - 30_000,
    reviewSubmittedByMemberId: BOT_DIRECTOR.id,
    reviewSubmittedBy: BOT_DIRECTOR,
    isPendingReview: true,
    priority: "p1",
    labels: [],
    phaseName: "M1",
    ownerMemberId: BOT_DIRECTOR.id,
    assigneeMemberId: BOT_DIRECTOR.id,
    claimedAt: null,
    requesterMemberId: HUMAN_OWNER.id,
    reviewerMemberId: HUMAN_OWNER.id,
    needsYouMemberId: null,
    needsYouPayload: null,
    startAt: NOW - 2 * DAY_MS,
    dueAt: NOW + 2 * DAY_MS,
    actualStartAt: NOW - DAY_MS,
    completedAt: null,
    estimateHours: 6,
    actualHours: null,
    isMilestone: false,
    progressPct: 95,
    progressMode: "auto_tickets",
    waitingNote: null,
    waitingWakeRef: null,
    checkbackAt: null,
    blockedReason: null,
    version: 3,
    archivedAt: null,
    archivedReason: null,
    createdAt: NOW - 3 * DAY_MS,
    updatedAt: NOW - 10_000,
    owner: BOT_DIRECTOR,
    assignee: BOT_DIRECTOR,
    requester: HUMAN_OWNER,
    reviewer: HUMAN_OWNER,
    sessionStats: {
      totalSessions: 2,
      runningSessions: 1,
      completedSessions: 1,
      failedSessions: 0,
      waitingHumanSessions: 0,
    },
    ...overrides,
  };
}

function makeJob(overrides: Partial<WorkerJob> = {}): WorkerJob {
  return {
    id: "job-impl-1",
    projectId: PROJECT.id,
    dispatchMessageId: null,
    orcaDispatchId: null,
    taskTitle: "实现战斗状态机",
    roleLabel: "主程序",
    agentId: "codex",
    modelId: "gpt-5",
    worktreeMode: "git_worktree",
    skillIds: [],
    specMd: "",
    dependsOnJobIds: [],
    ownerMemberId: BOT_DIRECTOR.id,
    itemId: "wi-10",
    initiatorMemberId: BOT_DIRECTOR.id,
    initiatorDisplayName: BOT_DIRECTOR.displayName,
    sessionPurpose: "implement",
    attemptNo: 1,
    maxAutoHealRounds: 2,
    status: "done",
    lastError: null,
    resultSummary: "完成实现",
    previewUrl: null,
    createdAt: NOW - 2 * 3600_000,
    updatedAt: NOW - 60_000,
    finishedAt: NOW - 60_000,
    ...overrides,
  };
}

function makeReport(overrides: Partial<TaskReportRecord> = {}): TaskReportRecord {
  return {
    taskId: "rep-impl-1",
    projectId: PROJECT.id,
    title: "战斗状态机开发报告",
    roleLabel: "主程序",
    reportType: "engineering_feature",
    status: "done",
    source: "structured",
    agentId: "codex",
    modelId: "gpt-5",
    modelTier: "t2",
    attemptNo: 1,
    branchName: "feat/combat",
    mergeCommitSha: "abc1234",
    durationMs: 120_000,
    executiveSummary: "已实现核心战斗循环。",
    decisions: [],
    technicalChoices: [],
    architecture: { overview: "", modules: [], dataFlow: "", boundaries: [] },
    implementation: { approach: "", steps: [], changedFiles: [] },
    outcome: { achieved: "", metrics: [], verification: "", risksOrFollowups: [] },
    gateReport: null,
    processArtifacts: [],
    wikiDocsUpdated: [],
    completeness: { score: 90, total: 100, missingSections: [] },
    reportMdPath: null,
    markdownContent: "# 报告",
    createdAt: NOW - 120_000,
    updatedAt: NOW - 60_000,
    finishedAt: NOW - 60_000,
    workItemId: null,
    sourceSessionId: "rep-impl-1",
    initiatorMemberId: HUMAN_OWNER.id,
    initiatorDisplayName: HUMAN_OWNER.displayName,
    sessionPurpose: "ad_hoc",
    isPersonalSessionReport: true,
    ...overrides,
  };
}

function makeStudio(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
  return {
    authStatus: "authenticated",
    user: { id: "u-owner", username: "yefanhua", displayName: "叶繁华", role: "admin" },
    projects: [PROJECT],
    selectedProjectId: PROJECT.id,
    currentMemberId: HUMAN_OWNER.id,
    members: [],
    skills: [],
    roles: [],
    users: [],
    runtimeStatus: { providers: [] },
    studioSettings: null,
    sendShortcut: "enter",
    workItemsVersionByProject: {},
    dispatchVersionByProject: {},
    executionTelemetryByTicketId: {},
    bumpWorkItemsVersion: vi.fn(),
    bumpProjectDispatchVersion: vi.fn(),
    openProjectView: vi.fn(),
    openWorkerLiveSession: vi.fn(),
    closeWorkerLiveSession: vi.fn(),
    subscribeWorkerStream: vi.fn(() => () => undefined),
    ...overrides,
  } as unknown as StudioContextValue;
}

describe("Wave B-3 unified lineage & pending-review UI", () => {
  const openOriginThread = vi.fn();
  const enterProjectTasks = vi.fn();
  const openRightDockPane = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    resetWorkCol2Store();
    resetBoardUiState();
    clearProjectOverviewCache();
    resetScopedWorkItemsCacheForTests();
    workspaceV3MockRef.current = {
      activeDomain: "tasks",
      selectedWorkItemId: "wi-10",
      selectedWorkDetailSubTab: "overview",
      setSelectedWorkItemId: vi.fn(),
      setSelectedWorkDetailSubTab: vi.fn(),
      openOriginThread,
      enterProjectTasks,
      enterProjectBoard: vi.fn(),
      enterProjectComm: vi.fn(),
      openStandaloneReport: vi.fn(),
      openWorkRollup: vi.fn(),
      openStandaloneCreativePlan: vi.fn(),
      refreshOverview: vi.fn(),
      refreshOrgInbox: vi.fn(),
      isAllProjectsScope: false,
      scope: { kind: "project", projectId: PROJECT.id },
    };
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders WorkItemDetailCanvas full lineage, sessions, multi-reports, audit submit_for_review, and pending-review Owner bar actions", async () => {
    const user = userEvent.setup();
    const item = makeItem();
    const detail: WorkItemDetail = {
      item,
      checklists: [],
      dependencies: [],
      dependents: [],
      watcherMemberIds: [],
      events: [
        {
          id: "ev-1",
          itemId: item.id,
          actorMemberId: BOT_DIRECTOR.id,
          actorUserId: null,
          actorDisplayName: BOT_DIRECTOR.displayName,
          kind: "status",
          bodyMd: "已通过自测，请 Owner 审阅。",
          payload: { action: "submit_for_review" },
          createdAt: NOW - 30_000,
        },
      ],
      links: [],
      linkedTickets: [
        {
          id: "sess-impl-1",
          title: "战斗状态机实现",
          status: "done",
          ticketStatus: "merged",
          agentId: "codex",
          roleLabel: "程序执行",
          ownerMemberId: BOT_DIRECTOR.id,
          initiatorMemberId: BOT_DIRECTOR.id,
          initiator: BOT_DIRECTOR,
          sessionPurpose: "implement",
          hasReport: true,
          createdAt: NOW - 3600_000,
          updatedAt: NOW - 120_000,
          finishedAt: NOW - 120_000,
        },
        {
          id: "sess-qa-1",
          title: "战斗手感和边界 QA",
          status: "running",
          ticketStatus: "running",
          agentId: "claude",
          roleLabel: "质量验收",
          ownerMemberId: BOT_DIRECTOR.id,
          initiatorMemberId: BOT_QA.id,
          initiator: BOT_QA,
          sessionPurpose: "verify_qa",
          hasReport: true,
          createdAt: NOW - 1800_000,
          updatedAt: NOW - 15_000,
          finishedAt: null,
        },
      ],
      linkedReports: [
        {
          taskId: "sess-impl-1",
          title: "战斗实现报告",
          executiveSummary: "状态机已就绪",
          sourceSessionId: "sess-impl-1",
          initiatorMemberId: BOT_DIRECTOR.id,
          initiator: BOT_DIRECTOR,
          sessionPurpose: "implement",
          workItemId: item.id,
          createdAt: NOW - 120_000,
          updatedAt: NOW - 120_000,
        },
        {
          taskId: "sess-qa-1",
          title: "QA 回归报告",
          executiveSummary: "核心路径通过",
          sourceSessionId: "sess-qa-1",
          initiatorMemberId: BOT_QA.id,
          initiator: BOT_QA,
          sessionPurpose: "verify_qa",
          workItemId: item.id,
          createdAt: NOW - 20_000,
          updatedAt: NOW - 20_000,
        },
      ],
      linkedExplorePlans: [],
      diffSummaries: [],
      traceSummary: null,
    };

    vi.spyOn(api, "getWorkItemDetail").mockResolvedValue(detail);
    vi.spyOn(api, "getProjectTaskReport").mockResolvedValue({
      report: makeReport({
        taskId: "sess-impl-1",
        title: "战斗实现报告",
        workItemId: item.id,
        sessionPurpose: "implement",
        isPersonalSessionReport: false,
      }),
    } as never);
    vi.spyOn(api, "getTaskReportDiffFiles").mockResolvedValue({
      taskId: "sess-impl-1",
      files: [],
      totals: { additions: 0, deletions: 0 },
      unavailableReason: null,
    } as never);
    vi.spyOn(api, "listReportAnnotations").mockResolvedValue({
      annotations: [],
      conversions: [],
    } as never);
    const updateSpy = vi.spyOn(api, "updateWorkItem").mockResolvedValue({ item } as never);
    const commentSpy = vi.spyOn(api, "addWorkItemComment").mockResolvedValue({} as never);
    const transitionSpy = vi.spyOn(api, "transitionWorkItem").mockResolvedValue({ item } as never);

    render(
      <StudioContext.Provider value={makeStudio()}>
        <RightDockActionsContext.Provider value={{ openRightDockPane } as never}>
          <WorkItemDetailCanvas
            project={PROJECT}
            itemId={item.id}
            workItems={[item]}
            jobs={[]}
            projectMembers={PROJECT_MEMBERS}
            onBackToBoard={vi.fn()}
            onRefreshBoard={vi.fn()}
          />
        </RightDockActionsContext.Provider>
      </StudioContext.Provider>,
    );

    // Consolidated single header review actions & hero submitter metadata
    const header = await screen.findByTestId("work-detail-header");
    expect(within(header).getByTestId("work-detail-primary-action-btn")).toHaveTextContent(
      "确认完成",
    );
    expect(within(header).getByTestId("work-detail-request-changes-btn")).toHaveTextContent(
      "退回修改",
    );
    expect(screen.getByTestId("work-item-detail-canvas").textContent).toContain("项目总管");

    // Origin thread link stays directly accessible on inline props bar; requester/owner/review policy live in More panel
    const originLink = screen.getByTestId("work-detail-origin-thread-link");
    await user.click(originLink);
    expect(openOriginThread).toHaveBeenCalledWith(PROJECT.id, "thr-origin-1", {
      messageId: "msg-origin-1",
    });

    await user.click(screen.getByTestId("work-detail-more-props-toggle"));
    const morePanel = await screen.findByTestId("work-detail-more-props-panel");
    expect(within(morePanel).getByTestId("work-detail-requester")).toHaveTextContent("叶繁华");
    expect(within(morePanel).getByTestId("work-detail-owner")).toHaveTextContent("项目总管");

    // Switch reviewPolicy to auto_complete
    await user.click(within(morePanel).getByTestId("work-detail-review-policy-select"));
    await user.click(await screen.findByRole("option", { name: "免审自动完成" }));
    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith(
        PROJECT.id,
        item.id,
        expect.objectContaining({ reviewPolicy: "auto_complete" }),
      );
    });

    // Linked sessions list displays initiator, purpose tags, and pure execution state
    const implSessionRow = screen.getByTestId("work-detail-linked-ticket-sess-impl-1");
    expect(implSessionRow.textContent).toContain("项目总管");
    expect(implSessionRow.textContent).toContain("开发");
    expect(implSessionRow.textContent).toContain("已完成");
    const qaSessionRow = screen.getByTestId("work-detail-linked-ticket-sess-qa-1");
    expect(qaSessionRow.textContent).toContain("QA 验收官");
    expect(qaSessionRow.textContent).toContain("QA 验收");
    expect(qaSessionRow.textContent).toContain("运行中");

    // Deduplicated audit timeline shows real actor name and 提交待审阅 semantic label
    expect(screen.getByTestId("work-detail-activity-section").textContent).toContain("提交待审阅");

    // Approve done action from single header CTA
    await user.click(screen.getByTestId("work-detail-primary-action-btn"));
    await waitFor(() => {
      expect(transitionSpy).toHaveBeenCalledWith(
        PROJECT.id,
        item.id,
        expect.objectContaining({
          toStatus: "done",
          lifecycleStage: "completed",
        }),
      );
    });

    // Request changes inline review bar comment -> back to executing
    await user.click(screen.getByTestId("work-detail-request-changes-btn"));
    const input = await screen.findByTestId("work-detail-review-comment");
    await user.type(input, "请补齐受击硬直边界测试");
    await user.click(screen.getByTestId("work-detail-review-revise"));
    await waitFor(() => {
      expect(commentSpy).toHaveBeenCalledWith(
        PROJECT.id,
        item.id,
        expect.stringContaining("请补齐受击硬直边界测试"),
      );
      expect(transitionSpy).toHaveBeenCalledWith(
        PROJECT.id,
        item.id,
        expect.objectContaining({
          toStatus: "in_progress",
          lifecycleStage: "executing",
        }),
      );
    });

    // Multi-report process records render dynamically and open task_report in auxiliary panel
    const processSection = screen.getByTestId("work-detail-process-records-section");
    expect(processSection.textContent).toContain("战斗实现报告");
    expect(processSection.textContent).toContain("QA 回归报告");
    await user.click(screen.getByTestId("work-detail-process-record-report:sess-impl-1"));
    expect(openRightDockPane).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "task_report",
        payload: expect.objectContaining({ projectId: PROJECT.id, taskId: "sess-impl-1" }),
      }),
    );
  });

  it("keeps WorkerLiveChatPanel avatarless and wires desktop & mobile breadcrumb lineage actions", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <StudioContext.Provider value={makeStudio()}>
        <WorkerLiveChatPanel
          session={{
            sessionKey: "p:job-1",
            projectId: PROJECT.id,
            ticketId: "job-1",
            taskTitle: "无头像执行会话测试",
            roleLabel: "主程序",
            jobStatus: "running",
            entries: [
              {
                id: "e1",
                seq: 1,
                role: "user",
                kind: "message",
                body: "请修复碰撞",
                ts: NOW - 10_000,
                createdAt: NOW - 10_000,
                updatedAt: NOW - 10_000,
              } as never,
              {
                id: "e2",
                seq: 2,
                role: "assistant",
                kind: "message",
                body: "正在排查中",
                ts: NOW - 5_000,
                createdAt: NOW - 5_000,
                updatedAt: NOW - 5_000,
              } as never,
            ],
            rawLogs: [],
            loading: false,
            liveActivity: null,
          }}
          composer={{
            canSendMessage: false,
            cannotSendReason: null,
            showComposer: false,
            draftText: "",
            onDraftChange: vi.fn(),
            pendingQuotes: [],
            onPendingQuotesChange: vi.fn(),
            sending: false,
            onSend: vi.fn(),
            sendShortcut: "enter",
            skills: [],
          }}
          ui={{ variant: "canvas", hideHeaderContext: true }}
        />
      </StudioContext.Provider>,
    );
    expect(container.querySelectorAll('[data-chat-stream-avatar="true"]').length).toBe(0);

    // Desktop breadcrumb bound to WorkItem
    const onNavigateWorkItem = vi.fn();
    const { unmount: unmountBound } = render(
      <WorkerSessionBreadcrumb
        projectId={PROJECT.id}
        projectName={PROJECT.name}
        jobId="job-bound"
        taskTitle="战斗实现"
        roleLabel="主程序"
        status="running"
        workItemId="wi-10"
        workItemNumber={10}
        workItemTitle="核心战斗闭环"
        initiatorDisplayName="项目总管"
        sessionPurpose="implement"
        onNavigateProject={vi.fn()}
        onNavigateTask={vi.fn()}
        onNavigateWorkItem={onNavigateWorkItem}
      />,
    );
    expect(screen.getByTestId("worker-breadcrumb-initiator")).toHaveTextContent("项目总管");
    const taskSeg = screen.getByTestId("worker-breadcrumb-task");
    expect(taskSeg).toHaveTextContent("WI-10 核心战斗闭环");
    await user.click(taskSeg);
    expect(onNavigateWorkItem).toHaveBeenCalledWith("wi-10");
    unmountBound();

    // Desktop breadcrumb personal ad-hoc session with link & convert actions
    const onLinkWorkItem = vi.fn();
    const onConvertToWorkItem = vi.fn();
    const { unmount: unmountAdHoc } = render(
      <WorkerSessionBreadcrumb
        projectId={PROJECT.id}
        projectName={PROJECT.name}
        jobId="job-adhoc"
        taskTitle="个人自由排查"
        roleLabel="助手"
        status="done"
        isPersonalAdHocSession
        sessionPurpose="ad_hoc"
        initiatorDisplayName="叶繁华"
        availableWorkItems={[makeItem()]}
        onNavigateProject={vi.fn()}
        onNavigateTask={vi.fn()}
        onLinkWorkItem={onLinkWorkItem}
        onConvertToWorkItem={onConvertToWorkItem}
      />,
    );
    expect(screen.getByTestId("worker-breadcrumb-personal-badge")).toHaveTextContent("个人会话");
    await user.click(screen.getByTestId("worker-session-link-work-item-btn"));
    await user.click(await screen.findByRole("menuitem", { name: /WI-10 核心战斗闭环/ }));
    expect(onLinkWorkItem).toHaveBeenCalledWith("wi-10");
    await user.click(screen.getByTestId("worker-session-convert-work-item-btn"));
    expect(onConvertToWorkItem).toHaveBeenCalledTimes(1);
    unmountAdHoc();

    // MobileWorkerLiveView lineage bar (personal ad-hoc session)
    vi.spyOn(api, "getDispatchWorkerLogs").mockResolvedValue({
      entries: [],
      logs: [],
      workers: [],
      liveActivity: null,
      telemetry: null,
    } as never);
    const linkSpy = vi
      .spyOn(api, "linkSessionToWorkItem")
      .mockResolvedValue({ item: makeItem() } as never);
    const convertSpy = vi
      .spyOn(api, "convertTicketToWorkItem")
      .mockResolvedValue({ item: makeItem({ id: "wi-new", number: 99 }) } as never);
    const onOpenWorkItem = vi.fn();

    const { unmount: unmountMobAdHoc } = render(
      <StudioContext.Provider value={makeStudio()}>
        <MobileWorkerLiveView
          projectId={PROJECT.id}
          projectName={PROJECT.name}
          jobId="job-mob-adhoc"
          jobs={[
            makeJob({
              id: "job-mob-adhoc",
              itemId: null,
              sessionPurpose: "ad_hoc",
              initiatorMemberId: HUMAN_OWNER.id,
              initiatorDisplayName: HUMAN_OWNER.displayName,
              taskTitle: "移动端自由会话",
            }),
          ]}
          workItems={[makeItem()]}
          onBack={vi.fn()}
          onOpenWorkItem={onOpenWorkItem}
        />
      </StudioContext.Provider>,
    );
    const mobBar = await screen.findByTestId("mobile-worker-lineage-bar");
    expect(mobBar.textContent).toContain("个人会话");
    await user.click(screen.getByTestId("mobile-worker-link-work-item-btn"));
    await user.click(await screen.findByTestId("mobile-worker-link-option-wi-10"));
    await waitFor(() => {
      expect(linkSpy).toHaveBeenCalledWith(PROJECT.id, "wi-10", "job-mob-adhoc");
    });
    await user.click(screen.getByTestId("mobile-worker-convert-work-item-btn"));
    await waitFor(() => {
      expect(convertSpy).toHaveBeenCalledWith(PROJECT.id, "job-mob-adhoc");
      expect(onOpenWorkItem).toHaveBeenCalledWith("wi-new");
    });
    unmountMobAdHoc();

    // MobileWorkerLiveView lineage bar (bound to WorkItem)
    const onOpenBoundWorkItem = vi.fn();
    render(
      <StudioContext.Provider value={makeStudio()}>
        <MobileWorkerLiveView
          projectId={PROJECT.id}
          projectName={PROJECT.name}
          jobId="job-mob-bound"
          jobs={[
            makeJob({
              id: "job-mob-bound",
              itemId: "wi-10",
              sessionPurpose: "implement",
              taskTitle: "移动端绑定会话",
            }),
          ]}
          workItems={[makeItem()]}
          onBack={vi.fn()}
          onOpenWorkItem={onOpenBoundWorkItem}
        />
      </StudioContext.Provider>,
    );
    const boundBtn = await screen.findByTestId("mobile-worker-lineage-work-item");
    expect(boundBtn).toHaveTextContent("WI-10 · 核心战斗闭环");
    await user.click(boundBtn);
    expect(onOpenBoundWorkItem).toHaveBeenCalledWith("wi-10");
  });

  it("unifies 个人会话产出 and 待审阅 labels across WorkCol2Panel, WorkStandaloneReportView, and MobileWorkbenchTasksTab", async () => {
    const user = userEvent.setup();
    const completedItem = makeItem({
      id: "wi-done-1",
      number: 1,
      title: "历史已完成任务",
      status: "done",
      lifecycleStage: "completed",
      isPendingReview: false,
      completedAt: NOW - 5000,
    });
    const personalReport = makeReport({
      taskId: "rep-personal-1",
      sourceSessionId: "rep-personal-1",
      title: "个人实验报告",
      isPersonalSessionReport: true,
      initiatorDisplayName: "叶繁华",
    });

    vi.spyOn(api, "listWorkItems").mockResolvedValue({ items: [completedItem] } as never);
    vi.spyOn(api, "listProjectTaskReports").mockResolvedValue({ reports: [personalReport] } as never);
    vi.spyOn(api, "getProjectHarnessState").mockResolvedValue({ plans: [] } as never);
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({ jobs: [], threads: [] } as never);
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({ members: PROJECT_MEMBERS } as never);

    // WorkCol2Panel single-project default statusFilter === "all" & auto-expands completed
    const { unmount: unmountCol2 } = render(
      <StudioContext.Provider value={makeStudio()}>
        <WorkCol2Panel projectId={PROJECT.id} project={PROJECT} onCollapse={vi.fn()} />
      </StudioContext.Provider>,
    );
    expect(getWorkCol2State(PROJECT.id).statusFilter).toBe("all");
    const completedGroup = await screen.findByTestId("col2-work-group-completed");
    expect(within(completedGroup).getByTestId("col2-work-item-wi-done-1")).toBeInTheDocument();
    const unlinkedSection = await screen.findByTestId("col2-work-unlinked-reports");
    expect(unlinkedSection.textContent).toContain("个人会话产出");
    expect(unlinkedSection.textContent).not.toContain("未关联任务报告");
    unmountCol2();

    // WorkStandaloneReportView uses atomic linkSessionToWorkItem & shows 个人会话产出 + initiator
    vi.spyOn(api, "getProjectTaskReport").mockResolvedValue({ report: personalReport } as never);
    vi.spyOn(api, "getTaskReportDiffFiles").mockResolvedValue({
      taskId: personalReport.taskId,
      files: [],
      totals: { additions: 0, deletions: 0 },
      unavailableReason: null,
    } as never);
    vi.spyOn(api, "listReportAnnotations").mockResolvedValue({
      annotations: [],
      conversions: [],
    } as never);
    const linkSessionSpy = vi
      .spyOn(api, "linkSessionToWorkItem")
      .mockResolvedValue({ item: makeItem() } as never);
    const onOpenWorkItem = vi.fn();

    const { unmount: unmountStandalone } = render(
      <StudioContext.Provider value={makeStudio()}>
        <RightDockActionsContext.Provider value={{ openRightDockPane } as never}>
          <WorkStandaloneReportView
            project={PROJECT}
            workItems={[makeItem()]}
            jobs={[]}
            standaloneReportId={personalReport.taskId}
            standaloneWorkView={null}
            onBackToBoard={vi.fn()}
            onOpenWorkItem={onOpenWorkItem}
            onOpenStandaloneReport={vi.fn()}
            onRefreshBoard={vi.fn()}
          />
        </RightDockActionsContext.Provider>
      </StudioContext.Provider>,
    );
    const reportHeader = await screen.findByTestId("standalone-report-header");
    expect(reportHeader.textContent).toContain("个人会话产出");
    expect(reportHeader.textContent).toContain("叶繁华");
    await user.click(screen.getByTestId("standalone-link-work-item-btn"));
    await user.click(await screen.findByRole("menuitem", { name: /WI-10 核心战斗闭环/ }));
    await waitFor(() => {
      expect(linkSessionSpy).toHaveBeenCalledWith(PROJECT.id, "wi-10", personalReport.taskId);
      expect(onOpenWorkItem).toHaveBeenCalledWith("wi-10", "report");
    });
    unmountStandalone();

    // MobileWorkbenchTasksTab uses 个人会话产出 and 待审阅
    render(
      <StudioContext.Provider value={makeStudio()}>
        <MobileWorkbenchTasksTab project={PROJECT} />
      </StudioContext.Provider>,
    );
    await user.click(screen.getByTestId("mobile-tasks-status-filter"));
    expect(await screen.findByRole("option", { name: "待审阅" })).toBeInTheDocument();
    await user.click(await screen.findByRole("option", { name: "个人会话产出" }));
    const mobGroup = await screen.findByTestId("mobile-tasks-group-unlinked_reports");
    expect(mobGroup.textContent).toContain("个人会话产出");
  });

  it("distinguishes sub-session completion from board status on desktop & mobile cards and uses 待审阅 column titles", async () => {
    const user = userEvent.setup();
    const executingAllDone = makeItem({
      id: "wi-exec-done",
      number: 22,
      title: "待复核的战斗任务",
      status: "in_progress",
      lifecycleStage: "executing",
      isPendingReview: false,
      sessionStats: {
        totalSessions: 2,
        runningSessions: 0,
        completedSessions: 2,
        failedSessions: 0,
        waitingHumanSessions: 0,
      },
      linkedTickets: [
        {
          id: "t-impl",
          title: "实现逻辑",
          status: "done",
          ticketStatus: "merged",
          agentId: "codex",
          roleLabel: "主程",
          sessionPurpose: "implement",
          createdAt: NOW - 10_000,
          updatedAt: NOW - 5_000,
        },
        {
          id: "t-qa",
          title: "回归验证",
          status: "done",
          ticketStatus: "merged",
          agentId: "claude",
          roleLabel: "QA",
          sessionPurpose: "verify_qa",
          createdAt: NOW - 8_000,
          updatedAt: NOW - 2_000,
        },
      ],
    });
    const reviewingItem = makeItem({
      id: "wi-rev-1",
      number: 23,
      title: "等待确认的任务",
      status: "in_progress",
      lifecycleStage: "reviewing",
      isPendingReview: true,
    });

    // Desktop WorkItemCard
    const { unmount: unmountCard } = render(
      <WorkItemCard
        item={executingAllDone}
        linkedJobs={[
          makeJob({ id: "t-impl", itemId: executingAllDone.id, status: "done", sessionPurpose: "implement", taskTitle: "实现逻辑" }),
          makeJob({ id: "t-qa", itemId: executingAllDone.id, status: "done", sessionPurpose: "verify_qa", taskTitle: "回归验证" }),
        ]}
        onOpen={vi.fn()}
      />,
    );
    expect(
      screen.getByTestId(`work-item-session-progress-${executingAllDone.id}`),
    ).toHaveTextContent("子会话已完成 · 待负责机器人复核");
    await user.click(screen.getByTestId(`work-item-toggle-tickets-${executingAllDone.id}`));
    expect(screen.getByTestId("embedded-ticket-row-t-impl").textContent).toContain("开发");
    expect(screen.getByTestId("embedded-ticket-row-t-qa").textContent).toContain("QA 验收");
    unmountCard();

    // Desktop BoardKanbanView reviewing column title
    const { unmount: unmountKanban } = render(
      <BoardKanbanView
        workItems={[executingAllDone, reviewingItem]}
        jobs={[]}
        dagTasks={[]}
        onOpenWorkItem={vi.fn()}
        onOpenJob={vi.fn()}
        onOpenDagTask={vi.fn()}
      />,
    );
    expect(screen.getByTestId("kanban-column-reviewing").textContent).toContain("待审阅");
    unmountKanban();

    // TaskLifecycleStepper reviewing step title
    const { unmount: unmountStepper } = render(
      <TaskLifecycleStepper
        lifecycle={{
          stage: "reviewing",
          exception: "none",
          needsYou: false,
          needsYouReason: null,
          completedStepIndex: 3,
        }}
        onSelectStageSubTab={vi.fn()}
      />,
    );
    expect(screen.getByTestId("lifecycle-step-reviewing")).toHaveTextContent("待审阅");
    unmountStepper();

    // MobileWorkbenchBoardTab reviewing lane label & card sub-session status
    vi.spyOn(api, "listWorkItems").mockResolvedValue({
      items: [executingAllDone, reviewingItem],
    } as never);
    vi.spyOn(api, "getProjectDispatch").mockResolvedValue({ jobs: [], threads: [] } as never);
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({ members: PROJECT_MEMBERS } as never);
    render(
      <StudioContext.Provider value={makeStudio()}>
        <MobileWorkbenchBoardTab project={PROJECT} />
      </StudioContext.Provider>,
    );
    expect(await screen.findByTestId("mobile-board-lane-reviewing")).toHaveTextContent("待审阅");
    expect(
      await screen.findByTestId(`mobile-board-session-progress-${executingAllDone.id}`),
    ).toHaveTextContent("子会话已完成 · 待负责机器人复核");
  });
});
