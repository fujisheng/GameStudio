import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type {
  DocLinkedWorkItemSummary,
  Project,
  TaskDecisionRecord,
  WorkItem,
  WorkItemDetail,
} from "@gamestudio/protocol";
import { api, type ProjectKnowledgeItem, type ProjectKnowledgeListing } from "../src/lib/api";
import { resetDocsCol2StoreForTest, selectDocsWikiPath } from "../src/lib/v3/docs-col2-store";
import { clearAllViewCaches } from "../src/lib/view-cache";
import { ToastProvider } from "../src/components/ui/Toast";
import { WorkItemDetailCanvas } from "../src/components/v3/board/WorkItemDetailCanvas";
import { DocsCol2Panel } from "../src/components/v3/shell/col2/DocsCol2Panel";
import { ProjectKnowledgeBaseView } from "../src/components/ProjectKnowledgeBaseView";
import { KnowledgeDocRightDockPane } from "../src/components/right-dock/KnowledgeDocRightDockPane";
import type { KnowledgeDocPanePayload, RightDockTab } from "../src/lib/right-dock";

const NOW = 1_767_000_000_000;

const PROJECT: Project = {
  id: "proj-l2",
  slug: "frost-era",
  name: "冰霜纪元",
  description: "Stage 2 Layout A and Docs dual-view tests",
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

const mockOpenRightDockPane = vi.fn(() => "tab-dock-1");
const mockCloseRightDock = vi.fn();
const mockOpenKnowledgeDoc = vi.fn();
const mockOpenProjectView = vi.fn();
const mockEnterProjectTasks = vi.fn();
const mockSetSelectedWorkItemId = vi.fn();
const mockBumpWorkItemsVersion = vi.fn();

const mockStudioState = {
  projects: [PROJECT],
  selectedProjectId: PROJECT.id,
  activeTab: "chat" as string,
  projectViewMode: "knowledge" as string,
  selectedKnowledgePath: "docs/design/boss-gdd.md" as string | null,
  knowledgeMobilePane: "reader" as const,
  knowledgeNavNonce: 0,
  members: [
    {
      id: "m-lead",
      memberId: "m-lead",
      displayName: "林川",
      role: "lead",
      kind: "human",
      status: "active",
    },
  ],
  currentMemberId: "m-owner",
  user: { id: "u-owner", displayName: "制作人" },
  rightDockOpen: false,
  rightDockTabs: [] as RightDockTab[],
  activeRightDockTabId: null as string | null,
  activeRightDockTab: null as RightDockTab | null,
  workItemsVersionByProject: {} as Record<string, number>,
  dispatchVersionByProject: {} as Record<string, number>,
  executionTelemetryByTicketId: {},
  openRightDockPane: mockOpenRightDockPane,
  closeRightDock: mockCloseRightDock,
  openKnowledgeDoc: mockOpenKnowledgeDoc,
  openProjectView: mockOpenProjectView,
  setProjectKnowledgeCount: vi.fn(),
  reportProjectSubviewSignals: vi.fn(),
  setKnowledgeMobilePane: vi.fn(),
  enterMobileSubPane: vi.fn(),
  exitMobileSubPane: vi.fn(),
  stageQuoteToProjectChat: vi.fn(),
  openExecutionDrawer: vi.fn(),
  openWorkerLiveSession: vi.fn(),
  bumpWorkItemsVersion: mockBumpWorkItemsVersion,
};

const mockV3State = {
  activeDomain: "tasks" as string,
  selectedWorkItemId: "wi-epic" as string | null,
  selectedWorkDetailSubTab: null as string | null,
  isAllProjectsScope: false,
  setSelectedWorkItemId: mockSetSelectedWorkItemId,
  enterProjectBoard: vi.fn(),
  enterProjectTasks: mockEnterProjectTasks,
  enterProjectComm: vi.fn(),
  openOriginThread: vi.fn(),
};

vi.mock("../src/lib/store", () => ({
  DEFAULT_RIGHT_PANEL_WIDTH: 400,
  MIN_COL4_WIN_FRAMELESS_WIDTH: 340,
  MIN_RIGHT_PANEL_WIDTH: 320,
  clampRightPanelWidth: (w: number) => w,
  useStudio: () => mockStudioState,
  useOptionalStudio: () => mockStudioState,
}));

vi.mock("../src/lib/right-dock", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/right-dock")>();
  return {
    ...actual,
    useOptionalRightDockActions: () => ({
      openRightDockPane: mockOpenRightDockPane,
      closeRightDock: mockCloseRightDock,
      activateRightDockTab: vi.fn(),
      closeRightDockTab: vi.fn(),
      openExternalLink: vi.fn(() => false),
    }),
  };
});

vi.mock("../src/lib/v3/workspace-context", () => ({
  useOptionalWorkspaceV3: () => mockV3State,
}));

function makeWorkItem(overrides: Partial<WorkItem> = {}): WorkItem {
  return {
    id: "wi-epic",
    projectId: PROJECT.id,
    number: 149,
    title: "冰霜巨龙 Boss 战核心循环与三阶段演出",
    descriptionMd: "完成第一章终局 Boss 全链路交付。",
    doneMeans: "三阶段流程无卡死，中端机稳定 60fps。",
    itemType: "epic",
    status: "in_progress",
    lifecycleStage: "executing",
    priority: "p1",
    labels: ["Boss战", "核心循环"],
    phaseName: "M2 里程碑",
    parentItemId: null,
    missionId: null,
    milestoneId: null,
    originThreadId: "thr-1",
    originMessageId: "msg-1",
    legacyTaskId: null,
    requesterMemberId: "m-owner",
    requester: { id: "m-owner", displayName: "制作人", kind: "human", slug: null, userId: null, avatar: {} } as WorkItem["requester"],
    ownerMemberId: "m-lead",
    owner: { id: "m-lead", displayName: "林川", kind: "human", slug: null, userId: null, avatar: {} } as WorkItem["owner"],
    assigneeMemberId: null,
    claimedAt: null,
    reviewerMemberId: "m-owner",
    needsYouMemberId: null,
    startAt: null,
    dueAt: null,
    actualStartAt: NOW - 3600_000,
    completedAt: null,
    estimateHours: null,
    actualHours: null,
    isMilestone: true,
    progressPct: 0,
    progressMode: "auto_subtasks",
    needsYouPayload: null,
    waitingNote: null,
    waitingWakeRef: null,
    checkbackAt: null,
    blockedReason: null,
    reviewPolicy: "require_review",
    version: 3,
    archivedAt: null,
    archivedReason: null,
    createdAt: NOW - 86_400_000,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeDecision(overrides: Partial<TaskDecisionRecord> = {}): TaskDecisionRecord {
  return {
    id: "dec-1",
    workItemId: "wi-epic",
    title: "冰柱掩体采用预分配射线截断方案",
    status: "decided",
    rationale: "物理触发器高频帧产生 GC 抖动，射线池实现零 GC 且遮挡精确。",
    options: [
      { label: "方案 A · 物理触发器", pros: "实现快", cons: "每帧产生 GC 抖动", chosen: false },
      { label: "方案 B · 预分配射线池", pros: "零 GC 且判定精确", cons: "需维护掩体层", chosen: true },
    ],
    decidedBy: "m-lead",
    decidedByName: "林川",
    decidedAt: NOW - 10_000,
    traceRef: "report:rep-1",
    promotedDocPath: null,
    createdAt: NOW - 20_000,
    updatedAt: NOW - 10_000,
    ...overrides,
  };
}

function makeKnowledgeItem(overrides: Partial<ProjectKnowledgeItem>): ProjectKnowledgeItem {
  return {
    name: "doc.md",
    path: "docs/design/doc.md",
    title: "默认文档",
    category: "design",
    kind: "markdown",
    sizeBytes: 1024,
    updatedAt: NOW,
    rawUrl: null,
    docStatus: "canonical",
    docType: "gdd",
    excerpt: "文档摘要",
    isLedger: false,
    ...overrides,
  } as ProjectKnowledgeItem;
}

describe("Item 126 Stage 2 — Task Layout A, Layered Decisions/Docs/Process Records & Docs Dual View", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetDocsCol2StoreForTest();
    clearAllViewCaches();
    mockStudioState.activeTab = "chat";
    mockStudioState.projectViewMode = "knowledge";
    mockStudioState.selectedKnowledgePath = "docs/design/boss-gdd.md";
    mockStudioState.rightDockOpen = false;
    mockV3State.activeDomain = "tasks";
    mockV3State.selectedWorkItemId = "wi-epic";
    mockV3State.isAllProjectsScope = false;
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders Layout A with zero right properties inspector, borderless inline props, collapsible More panel, and archetype switching", async () => {
    const epic = makeWorkItem({
      taskArchetype: "epic",
      linkedTickets: [
        {
          id: "tkt-deleg",
          title: "实现 Boss 行为树",
          status: "running",
          ticketStatus: "running",
          agentId: "claude",
          roleLabel: "程序",
          ownerMemberId: "m-lead",
          createdAt: NOW - 5000,
          updatedAt: NOW,
        },
      ],
    });
    const detail: WorkItemDetail = {
      item: epic,
      taskArchetype: "epic",
      decisions: [makeDecision()],
      publishedDocs: [
        {
          docPath: "docs/design/boss-gdd.md",
          title: "冰霜巨龙核心设计案",
          category: "design",
          role: "gdd",
          updatedAt: NOW,
          source: "explicit",
        },
      ],
      checklists: [],
      dependencies: [],
      dependents: [],
      watcherMemberIds: [],
      events: [],
      links: [],
      linkedTickets: [],
      linkedReports: [],
      linkedExplorePlans: [],
      childWorkItems: [],
    };

    vi.spyOn(api, "getWorkItemDetail").mockResolvedValue(detail);
    const updateSpy = vi.spyOn(api, "updateWorkItem").mockResolvedValue({ item: epic } as never);
    const transitionSpy = vi.spyOn(api, "transitionWorkItem").mockResolvedValue({ item: epic } as never);

    const { container } = render(
      <ToastProvider>
        <WorkItemDetailCanvas
          project={PROJECT}
          itemId={epic.id}
          workItems={[epic]}
          jobs={[]}
          projectMembers={mockStudioState.members as never}
          onBackToBoard={vi.fn()}
          onRefreshBoard={vi.fn()}
        />
      </ToastProvider>,
    );

    const inlineProps = await screen.findByTestId("work-detail-inline-props");
    expect(inlineProps).toBeInTheDocument();
    expect(screen.queryByTestId("work-detail-properties-inspector")).toBeNull();
    expect(container.querySelectorAll('input[type="date"]').length).toBe(0);
    expect(container.querySelectorAll('input[type="range"]').length).toBe(0);
    expect(screen.getByTestId("work-detail-stage-track")).toBeInTheDocument();

    // Assignee has NO "委派执行：" prefix
    const assigneeBtn = within(inlineProps).getByTestId("work-detail-prop-assignee");
    expect(assigneeBtn.textContent).not.toContain("委派执行：");

    // Inline status transition
    fireEvent.click(within(inlineProps).getByTestId("work-detail-prop-status"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "已完成" }));
    await waitFor(() => {
      expect(transitionSpy).toHaveBeenCalledWith(
        PROJECT.id,
        epic.id,
        expect.objectContaining({ toStatus: "done" }),
      );
    });

    // Inline archetype switching
    fireEvent.click(within(inlineProps).getByTestId("work-detail-prop-archetype"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "探索决策型" }));
    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith(
        PROJECT.id,
        epic.id,
        expect.objectContaining({ taskArchetype: "discovery" }),
      );
    });

    // Collapsible More panel reveals low-frequency properties & date fields on demand
    fireEvent.click(within(inlineProps).getByTestId("work-detail-more-props-toggle"));
    const morePanel = await screen.findByTestId("work-detail-more-props-panel");
    expect(within(morePanel).getByTestId("work-detail-requester")).toHaveTextContent("制作人");
    expect(within(morePanel).getByTestId("work-detail-owner")).toHaveTextContent("林川");
    expect(within(morePanel).getByTestId("work-detail-review-policy-select")).toBeInTheDocument();
    expect(morePanel.querySelectorAll('input[type="date"]').length).toBe(2);
  });

  it("supports decision CRUD, option comparison table, promoting to Docs, and hides section on lightweight 0-decision tasks", async () => {
    const epic = makeWorkItem({ taskArchetype: "discovery" });
    const dec = makeDecision();
    vi.spyOn(api, "getWorkItemDetail").mockResolvedValue({
      item: epic,
      taskArchetype: "discovery",
      decisions: [dec],
      publishedDocs: [],
      checklists: [],
      dependencies: [],
      dependents: [],
      watcherMemberIds: [],
      events: [],
      links: [],
      linkedTickets: [],
      linkedReports: [],
      linkedExplorePlans: [],
      childWorkItems: [],
    });
    const createDecSpy = vi.spyOn(api, "createWorkItemDecision").mockResolvedValue({
      decision: makeDecision({ id: "dec-2", title: "慢动作采用局部时间膨胀" }),
    } as never);
    const updateDecSpy = vi.spyOn(api, "updateWorkItemDecision").mockResolvedValue({
      decision: makeDecision({ status: "open" }),
    } as never);
    const promoteSpy = vi.spyOn(api, "promoteWorkItemDecision").mockResolvedValue({
      docPath: "docs/design/boss-pillar-decision.md",
      decision: makeDecision({ promotedDocPath: "docs/design/boss-pillar-decision.md" }),
    } as never);

    render(
      <ToastProvider>
        <WorkItemDetailCanvas
          project={PROJECT}
          itemId={epic.id}
          workItems={[epic]}
          jobs={[]}
          projectMembers={[]}
          onBackToBoard={vi.fn()}
          onRefreshBoard={vi.fn()}
        />
      </ToastProvider>,
    );

    const section = await screen.findByTestId("work-detail-decisions-section");
    expect(section).toHaveTextContent("方案 B · 预分配射线池");
    expect(section.querySelector("table")).not.toBeNull();

    // Add decision
    fireEvent.click(within(section).getByTestId("work-detail-add-decision-btn"));
    const form = await screen.findByTestId("work-detail-decision-form");
    fireEvent.change(within(form).getByLabelText("决策标题"), {
      target: { value: "慢动作采用局部时间膨胀" },
    });
    fireEvent.change(within(form).getByLabelText("拍板依据"), {
      target: { value: "预留联机扩展空间" },
    });
    fireEvent.click(within(form).getByTestId("work-detail-decision-save-btn"));
    await waitFor(() => {
      expect(createDecSpy).toHaveBeenCalledWith(
        PROJECT.id,
        epic.id,
        expect.objectContaining({ title: "慢动作采用局部时间膨胀" }),
      );
    });

    // Promote decision to Docs
    fireEvent.click(within(section).getByTestId("work-detail-decision-promote-dec-1"));
    await waitFor(() => {
      expect(promoteSpy).toHaveBeenCalledWith(
        PROJECT.id,
        epic.id,
        "dec-1",
        expect.objectContaining({ role: "conclusion" }),
      );
    });

    // Update decision status
    fireEvent.click(within(section).getByTestId("work-detail-decision-status-dec-1"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "待拍板" }));
    await waitFor(() => {
      expect(updateDecSpy).toHaveBeenCalledWith(
        PROJECT.id,
        epic.id,
        "dec-1",
        expect.objectContaining({ status: "open" }),
      );
    });

    cleanup();

    // Lightweight 0-decision / 0-subtask / 0-doc task hides all empty shells
    const lightItem = makeWorkItem({
      id: "wi-light",
      number: 151,
      title: "修复气泡尖角朝向",
      itemType: "bug",
      taskArchetype: "lightweight",
      labels: [],
      isMilestone: false,
      phaseName: undefined,
      originThreadId: null,
    });
    vi.spyOn(api, "getWorkItemDetail").mockResolvedValue({
      item: lightItem,
      taskArchetype: "lightweight",
      decisions: [],
      publishedDocs: [],
      checklists: [],
      dependencies: [],
      dependents: [],
      watcherMemberIds: [],
      events: [],
      links: [],
      linkedTickets: [],
      linkedReports: [],
      linkedExplorePlans: [],
      childWorkItems: [],
    });

    render(
      <ToastProvider>
        <WorkItemDetailCanvas
          project={PROJECT}
          itemId={lightItem.id}
          workItems={[lightItem]}
          jobs={[]}
          projectMembers={[]}
          onBackToBoard={vi.fn()}
          onRefreshBoard={vi.fn()}
        />
      </ToastProvider>,
    );

    await screen.findByTestId("work-detail-inline-props");
    expect(screen.queryByTestId("work-detail-stage-track")).toBeNull();
    expect(screen.queryByTestId("work-detail-decisions-section")).toBeNull();
    expect(screen.queryByTestId("work-detail-subtasks-section")).toBeNull();
    expect(screen.queryByTestId("work-detail-published-docs-section")).toBeNull();
    expect(screen.queryByTestId("work-detail-process-records-section")).toBeNull();
  });

  it("places Subtasks above PublishedDocs, nests child rows, updates parent progress ring on toggle, and separates publishedDocs from processRecords", async () => {
    const child1 = makeWorkItem({
      id: "wi-c1",
      number: 150,
      title: "设计行为树状态机",
      itemType: "feature",
      status: "done",
      parentItemId: "wi-epic",
      progressPct: 100,
    });
    const child2 = makeWorkItem({
      id: "wi-c2",
      number: 151,
      title: "实现冰柱遮挡射线检测",
      itemType: "task",
      status: "in_progress",
      parentItemId: "wi-epic",
      progressPct: 20,
    });
    const grandChild = makeWorkItem({
      id: "wi-gc1",
      number: 152,
      title: "补充射线池零分配压测",
      itemType: "subtask",
      status: "planned",
      parentItemId: "wi-c2",
      progressPct: 0,
    });
    const epic = makeWorkItem({
      status: "in_progress",
      progressPct: 0,
    });

    let currentChild2Status: WorkItem["status"] = "in_progress";
    const getDetailMock = vi.spyOn(api, "getWorkItemDetail").mockImplementation(async () => ({
      item: epic,
      taskArchetype: "epic",
      decisions: [],
      publishedDocs: [
        {
          docPath: "docs/art/boss-assets.md",
          title: "冰霜巨龙美术资产规范",
          category: "art",
          role: "art_spec",
          updatedAt: NOW,
          source: "explicit",
        },
      ],
      linkedDocs: [
        {
          path: "docs/art/boss-model.png",
          name: "boss-model.png",
          title: "巨龙模型预览",
          category: "art",
          kind: "image",
          updatedAt: NOW,
        },
      ],
      linkedReports: [
        {
          id: "rep-1",
          taskId: "rep-1",
          title: "执行会话记录 #1",
          status: "done",
          qaVerdict: "pass",
          createdAt: NOW,
          updatedAt: NOW,
          changedFiles: ["src/boss.ts"],
          wikiDocsUpdated: [],
        } as never,
      ],
      checklists: [],
      dependencies: [],
      dependents: [],
      watcherMemberIds: [],
      events: [],
      links: [],
      linkedTickets: [],
      linkedExplorePlans: [],
      childWorkItems: [
        child1,
        {
          ...child2,
          status: currentChild2Status,
          progressPct: currentChild2Status === "done" ? 100 : 20,
        },
      ],
    }));

    const transitionSpy = vi.spyOn(api, "transitionWorkItem").mockImplementation(async () => {
      currentChild2Status = "done";
      return { item: { ...child2, status: "done" } } as never;
    });

    vi.spyOn(api, "getProjectKnowledge").mockResolvedValue({
      items: [
        makeKnowledgeItem({ path: "docs/design/boss-gdd.md", title: "冰霜巨龙核心设计案" }),
      ],
      counts: { all: 1 },
    } as never);
    const linkDocSpy = vi.spyOn(api, "upsertWorkItemDocLink").mockResolvedValue({ ok: true } as never);
    const unlinkDocSpy = vi.spyOn(api, "removeWorkItemDocLink").mockResolvedValue({ ok: true } as never);

    render(
      <ToastProvider>
        <WorkItemDetailCanvas
          project={PROJECT}
          itemId={epic.id}
          workItems={[epic, child1, child2, grandChild]}
          jobs={[]}
          projectMembers={[]}
          onBackToBoard={vi.fn()}
          onRefreshBoard={vi.fn()}
        />
      </ToastProvider>,
    );

    const subtasksSec = await screen.findByTestId("work-detail-subtasks-section");
    const docsSec = await screen.findByTestId("work-detail-published-docs-section");
    const procSec = await screen.findByTestId("work-detail-process-records-section");

    // Subtasks strictly before PublishedDocs, PublishedDocs strictly before ProcessRecords
    expect(subtasksSec.compareDocumentPosition(docsSec) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(docsSec.compareDocumentPosition(procSec) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // No AI console jargon
    expect(subtasksSec.textContent).not.toContain("派发");
    expect(subtasksSec.textContent).not.toContain("执行拆解");

    // 2nd-level nested child renders
    expect(within(subtasksSec).getByTestId("work-detail-subtask-wi-gc1")).toBeInTheDocument();

    // Art strip thumbnail opens image viewer
    const artStrip = within(docsSec).getByTestId("work-detail-art-strip");
    expect(artStrip.querySelector("img")).not.toBeNull();
    fireEvent.click(within(artStrip).getByRole("button"));
    expect(mockOpenRightDockPane).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "image_viewer" }),
    );

    // Link & unlink formal docs
    fireEvent.click(within(docsSec).getByTestId("work-detail-link-doc-btn"));
    const picker = await screen.findByTestId("work-detail-doc-link-picker");
    fireEvent.click(await within(picker).findByText("冰霜巨龙核心设计案"));
    await waitFor(() => {
      expect(linkDocSpy).toHaveBeenCalledWith(
        PROJECT.id,
        epic.id,
        expect.objectContaining({ docPath: "docs/design/boss-gdd.md" }),
      );
    });
    fireEvent.click(within(docsSec).getByTestId("work-detail-unlink-doc-docs/art/boss-assets.md"));
    await waitFor(() => {
      expect(unlinkDocSpy).toHaveBeenCalledWith(PROJECT.id, epic.id, "docs/art/boss-assets.md");
    });

    // Parent progress ring updates from 50% -> 100% after toggling child2 done
    const headerBefore = screen.getByTestId("work-detail-header");
    const ringBefore = headerBefore.querySelector("svg[data-status-ring-kind]");
    expect(ringBefore?.getAttribute("data-progress-pct")).toBe("50");

    fireEvent.click(within(subtasksSec).getByTestId("work-detail-subtask-toggle-wi-c2"));
    await waitFor(() => {
      expect(transitionSpy).toHaveBeenCalledWith(
        PROJECT.id,
        "wi-c2",
        expect.objectContaining({ toStatus: "done", lifecycleStage: "completed" }),
      );
      expect(getDetailMock.mock.calls.length).toBeGreaterThanOrEqual(2);
    });
    await waitFor(() => {
      const ringAfter = screen.getByTestId("work-detail-header").querySelector("svg[data-status-ring-kind]");
      expect(ringAfter?.getAttribute("data-progress-pct")).toBe("100");
    });
  });

  it("supports Docs dual-view grouping (omitting 0-doc tasks), doc header backlinks, and dock open-in-docs", async () => {
    const epicSummary: DocLinkedWorkItemSummary = {
      id: "wi-epic",
      code: "WI-149",
      title: "冰霜巨龙 Boss 战",
      status: "in_progress",
      lifecycleStage: "executing",
      progress: 67,
      taskArchetype: "epic",
      role: "gdd",
    };
    const listing: ProjectKnowledgeListing = {
      workspaceRoot: "/mock",
      items: [
        makeKnowledgeItem({
          path: "docs/design/boss-gdd.md",
          name: "boss-gdd.md",
          title: "冰霜巨龙核心设计案",
          category: "design",
          docType: "gdd",
          linkedWorkItems: [epicSummary],
        }),
        makeKnowledgeItem({
          path: "docs/PROJECT_OVERVIEW.md",
          name: "PROJECT_OVERVIEW.md",
          title: "项目总览与基线",
          category: "general",
          docType: "baseline",
          linkedWorkItems: [],
        }),
      ],
      counts: { all: 2, design: 1, tech: 0, art: 0, qa: 0, general: 1 },
    } as unknown as ProjectKnowledgeListing;

    vi.spyOn(api, "getProjectKnowledge").mockResolvedValue(listing);
    vi.spyOn(api, "getProjectKnowledgeFile").mockResolvedValue({
      item: listing.items[0]!,
      content: "# 冰霜巨龙核心设计案\n\n核心循环设计。",
    });
    vi.spyOn(api, "getProjectReportAnnotationCounts").mockResolvedValue({ counts: [] } as never);
    vi.spyOn(api, "listReportAnnotations").mockResolvedValue({ annotations: [], conversions: [] } as never);

    // 1. DocsCol2Panel dual-view toggle
    const { unmount: unmountCol2 } = render(
      <DocsCol2Panel projectId={PROJECT.id} project={PROJECT} onCollapse={vi.fn()} />,
    );
    const typeBtn = await screen.findByTestId("docs-group-mode-type");
    const taskBtn = screen.getByTestId("docs-group-mode-task");
    expect(typeBtn).toHaveAttribute("aria-selected", "true");

    fireEvent.click(taskBtn);
    expect(taskBtn).toHaveAttribute("aria-selected", "true");

    const epicGroup = await screen.findByTestId("col2-docs-group-task-wi-epic");
    expect(epicGroup.querySelector("svg[data-status-ring-kind='in_progress']")).not.toBeNull();
    expect(screen.getByTestId("col2-docs-group-unlinked")).toHaveTextContent("公共基座文档");
    expect(screen.queryByTestId("col2-docs-group-task-wi-light")).toBeNull();

    // Verify expandedCount <= 1 when search is empty
    const expandedToggles = screen
      .getByTestId("col2-docs-panel")
      .querySelectorAll('button[aria-expanded="true"]');
    expect(expandedToggles.length).toBeLessThanOrEqual(1);
    unmountCol2();

    // 2. ProjectKnowledgeBaseView reverse backlink chip jumps back to Tasks domain
    selectDocsWikiPath(PROJECT.id, "docs/design/boss-gdd.md");
    const { unmount: unmountKb } = render(
      <ToastProvider>
        <ProjectKnowledgeBaseView projectId={PROJECT.id} projectName={PROJECT.name} />
      </ToastProvider>,
    );
    const backlinkBar = await screen.findByTestId("wiki-doc-linked-work-items");
    const backlinkChip = within(backlinkBar).getByTestId("wiki-backlink-task-wi-epic");
    expect(backlinkChip.querySelector("svg[data-status-ring-kind='in_progress']")).not.toBeNull();
    fireEvent.click(backlinkChip);
    expect(mockEnterProjectTasks).toHaveBeenCalledWith(PROJECT.id, {
      itemId: "wi-epic",
      navigationMode: "drill",
    });
    unmountKb();

    // 3. KnowledgeDocRightDockPane "在文档中打开 ↗" button
    const mockCloseTab = vi.fn();
    const payload: KnowledgeDocPanePayload = {
      projectId: PROJECT.id,
      path: "docs/design/boss-gdd.md",
    };
    const tab: RightDockTab<KnowledgeDocPanePayload> = {
      id: "tab-doc-1",
      kind: "knowledge_doc",
      title: "冰霜巨龙核心设计案",
      singletonKey: `kdoc:${PROJECT.id}:docs/design/boss-gdd.md`,
      payload,
      openedAt: NOW,
    };
    render(
      <ToastProvider>
        <KnowledgeDocRightDockPane
          tab={tab}
          payload={payload}
          active
          wide={false}
          isMobileViewport={false}
          openPane={vi.fn(() => "t-next")}
          updateTab={vi.fn()}
          closeTab={mockCloseTab}
          closeDock={vi.fn()}
          toggleWide={vi.fn()}
        />
      </ToastProvider>,
    );
    const openInDocsBtn = await screen.findByTestId("dock-open-in-docs");
    expect(openInDocsBtn).toHaveTextContent("在文档中打开");
    fireEvent.click(openInDocsBtn);
    expect(mockOpenKnowledgeDoc).toHaveBeenCalledWith(
      "docs/design/boss-gdd.md",
      PROJECT.id,
      expect.objectContaining({ target: "center" }),
    );
    expect(mockCloseTab).toHaveBeenCalled();
  });

  it("omits internal concept explanatory badges/labels across all task detail sections (rendered & source guards)", async () => {
    const epic = makeWorkItem({
      taskArchetype: "epic",
      descriptionMd: "完成战斗主循环设计与验收。",
    });
    const child = makeWorkItem({
      id: "wi-guard-child",
      number: 150,
      parentItemId: epic.id,
      title: "实现核心状态机",
      itemType: "subtask",
      status: "in_progress",
      progressPct: 40,
    });
    const decisionWithMeta = makeDecision({
      id: "dec-with-meta",
      title: "统一采用预分配射线池",
      status: "decided",
      decidedByName: "林川",
      decidedAt: NOW,
      updatedAt: NOW,
    });
    const decisionWithoutMeta = makeDecision({
      id: "dec-no-meta",
      title: "暂不启用动态冰雾后处理",
      status: "open",
      decidedByName: null,
      decidedAt: null,
      updatedAt: null as unknown as number,
    });

    vi.spyOn(api, "getWorkItemDetail").mockResolvedValue({
      item: epic,
      taskArchetype: "epic",
      decisions: [decisionWithMeta, decisionWithoutMeta],
      publishedDocs: [
        {
          docPath: "docs/art/boss-assets.md",
          title: "冰霜巨龙美术资产规范",
          category: "art",
          role: "art_spec",
          updatedAt: NOW,
          source: "explicit",
        },
      ],
      linkedDocs: [],
      linkedReports: [
        {
          id: "rep-guard-1",
          taskId: "rep-guard-1",
          title: "渲染性能验收报告",
          status: "done",
          qaVerdict: "pass",
          createdAt: NOW,
          updatedAt: NOW,
          changedFiles: ["src/boss.ts"],
          wikiDocsUpdated: [],
        } as never,
      ],
      diffSummaries: [
        {
          taskId: "rep-guard-1",
          files: [{ path: "src/boss.ts", additions: 12, deletions: 3 }],
        } as never,
      ],
      checklists: [],
      dependencies: [],
      dependents: [],
      watcherMemberIds: [],
      events: [],
      links: [],
      linkedTickets: [],
      linkedExplorePlans: [],
      childWorkItems: [child],
    });
    vi.spyOn(api, "getProjectKnowledge").mockResolvedValue({
      items: [],
      counts: { all: 0 },
    } as never);

    render(
      <ToastProvider>
        <WorkItemDetailCanvas
          project={PROJECT}
          itemId={epic.id}
          workItems={[epic, child]}
          jobs={[]}
          projectMembers={mockStudioState.members as never}
          onBackToBoard={vi.fn()}
          onRefreshBoard={vi.fn()}
        />
      </ToastProvider>,
    );

    const canvas = await screen.findByTestId("work-item-detail-canvas");
    const decisionsSec = await screen.findByTestId("work-detail-decisions-section");
    const docsSec = await screen.findByTestId("work-detail-published-docs-section");
    const processSec = await screen.findByTestId("work-detail-process-records-section");

    // 展开任务说明编辑框与关联文档选择器以覆盖全部 placeholder 文案
    fireEvent.click(within(screen.getByTestId("work-detail-description-section")).getByRole("button", { name: "编辑" }));
    fireEvent.click(within(docsSec).getByTestId("work-detail-link-doc-btn"));
    const picker = await screen.findByTestId("work-detail-doc-link-picker");

    const bannedPhrases = [
      "仅本任务可见",
      "仅任务可见",
      "真身在文档域",
      "留在任务 · 不进入文档域",
      "不进入文档域",
      "留在任务备查",
      "文档域 ·",
      "仅在此处维护",
      "不会重复出现在其他区块",
      "搜索文档域",
      "纯引用",
    ];
    const allPlaceholders = Array.from(canvas.querySelectorAll("input, textarea"))
      .map((el) => el.getAttribute("placeholder") ?? "")
      .join("\n");
    const combinedVisibleText = `${canvas.textContent ?? ""}\n${allPlaceholders}`;
    for (const phrase of bannedPhrases) {
      expect(combinedVisibleText, `任务详情页不应再出现内部说明文案：${phrase}`).not.toContain(phrase);
    }
    expect(picker.querySelector("input")?.getAttribute("placeholder") ?? "").not.toContain("文档域");

    // 正向断言：业务信息、数量统计、状态与操作按钮完整保留
    expect(decisionsSec).toHaveTextContent("关键决策");
    expect(decisionsSec).toHaveTextContent("2");
    expect(within(decisionsSec).getByTestId("work-detail-add-decision-btn")).toHaveTextContent("记录决策");
    expect(within(decisionsSec).getByTestId("work-detail-decision-status-dec-with-meta")).toHaveTextContent("已拍板");
    expect(within(decisionsSec).getByTestId("work-detail-decision-promote-dec-with-meta")).toHaveTextContent("沉淀为文档");

    expect(docsSec).toHaveTextContent("沉淀文档");
    expect(docsSec).toHaveTextContent("1");
    expect(within(docsSec).getByTestId("work-detail-link-doc-btn")).toHaveTextContent("关联文档");
    expect(docsSec).toHaveTextContent("美术清单");
    expect(docsSec).toHaveTextContent("美术与音频");

    expect(processSec).toHaveTextContent("过程与执行记录");
    expect(within(processSec).getByText("2")).toBeInTheDocument();
    expect(processSec).toHaveTextContent("交付报告");
    expect(processSec).toHaveTextContent("渲染性能验收报告");
    expect(processSec).toHaveTextContent("1 文件");

    // 源码层静态回归保护（去除注释后校验）
    const repoRoot = path.resolve(__dirname, "../../..");
    const filesToGuard = [
      "apps/web/src/components/v3/board/TaskProcessRecordsSection.tsx",
      "apps/web/src/components/v3/board/TaskPublishedDocsSection.tsx",
      "apps/web/src/components/v3/board/TaskDecisionsSection.tsx",
      "apps/web/src/components/v3/board/TaskSubtasksTreeSection.tsx",
      "apps/web/src/components/v3/board/TaskDetailHeroHeader.tsx",
      "apps/web/src/components/v3/board/TaskInlinePropertiesBar.tsx",
      "apps/web/src/components/v3/board/WorkItemDetailCanvas.tsx",
      "packages/protocol/src/task-artifacts.ts",
    ];
    const forbiddenRe =
      /仅本任务可见|仅任务可见|真身在文档域|留在任务\s*·\s*不进入文档域|不进入文档域|留在任务备查|文档域\s*·|仅在此处维护|纯引用/;
    for (const relPath of filesToGuard) {
      const raw = fs.readFileSync(path.join(repoRoot, relPath), "utf8");
      const stripped = raw
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/(^|[^:])\/\/.*$/gm, "$1");
      expect(stripped, `源码 ${relPath} 不应包含内部概念说明文案`).not.toMatch(forbiddenRe);
    }
  });
});
