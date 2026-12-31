// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  composeFidelityMandate,
  type Project,
  type TaskReportDiffFileSummary,
  type WorkItem,
  type WorkItemDetail,
} from "@gamestudio/protocol";
import { api, type TaskReportRecord, type WorkerJob } from "../src/lib/api";
import { resolveTaskArtifactMediaUrl } from "../src/lib/task-artifact-media";
import type { MediaLightboxItem } from "../src/lib/media-viewer";
import { FidelityMandateView } from "../src/components/FidelityMandateView";
import { InspectorTaskReportBody } from "../src/components/InspectorTaskReportBody";
import { TaskReportTypedBody } from "../src/components/TaskReportTypedBody";
import { TaskConsolidatedSummaryRightDockPane } from "../src/components/right-dock/TaskConsolidatedSummaryRightDockPane";
import { RightDockHost, ensureBuiltinRightDockPanesRegistered } from "../src/components/right-dock";
import { ToastProvider } from "../src/components/ui/Toast";

const NOW = 1_766_500_000_000;

const PROJECT: Project = {
  id: "proj-s2",
  slug: "frost-boss",
  name: "冰霜战场",
  description: "Stage 2 report tests",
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

const mockOpenRightDockPane = vi.fn(() => "tab-new");
const mockActivateRightDockTab = vi.fn();
const mockCloseRightDockTab = vi.fn();
const mockCloseRightDock = vi.fn();
const mockBumpWorkItemsVersion = vi.fn();
const mockRightDockState = {
  open: false,
  tabs: [] as unknown[],
  activeTabId: null as string | null,
};
const mockV3State = {
  activeDomain: "tasks",
  selectedWorkItemId: "wi-200",
  selectedWorkDetailSubTab: null as string | null,
  isAllProjectsScope: false,
  setSelectedWorkItemId: vi.fn(),
  enterProjectBoard: vi.fn(),
  enterProjectTasks: vi.fn(),
};

vi.mock("../src/lib/store", () => ({
  DEFAULT_RIGHT_PANEL_WIDTH: 400,
  MIN_COL4_WIN_FRAMELESS_WIDTH: 340,
  MIN_RIGHT_PANEL_WIDTH: 320,
  clampRightPanelWidth: (w: number) => w,
  useStudio: () => ({
    projects: [PROJECT],
    selectedProjectId: PROJECT.id,
    activeTab: "chat",
    members: [],
    currentMemberId: "m-owner",
    user: { id: "u-owner", displayName: "制作人" },
    rightDockOpen: mockRightDockState.open,
    rightDockTabs: mockRightDockState.tabs,
    activeRightDockTabId: mockRightDockState.activeTabId,
    activeRightDockTab:
      mockRightDockState.tabs.find((t: any) => t?.id === mockRightDockState.activeTabId) ??
      mockRightDockState.tabs[0] ??
      null,
    rightDockWide: false,
    effectiveRightPanelWidth: 400,
    rightPanelMaxAllowed: 680,
    workItemsVersionByProject: {},
    executionTelemetryByTicketId: {},
    openRightDockPane: mockOpenRightDockPane,
    closeRightDock: mockCloseRightDock,
    activateRightDockTab: mockActivateRightDockTab,
    closeRightDockTab: mockCloseRightDockTab,
    closeAllRightDockTabs: vi.fn(),
    openRightDock: vi.fn(),
    toggleRightDockWide: vi.fn(),
    updateRightDockTab: vi.fn(),
    setRightPanelWidth: vi.fn(),
    resetRightPanelWidth: vi.fn(),
    bumpWorkItemsVersion: mockBumpWorkItemsVersion,
  }),
  useOptionalStudio: () => ({
    projects: [PROJECT],
    selectedProjectId: PROJECT.id,
    activeTab: "chat",
    members: [],
    currentMemberId: "m-owner",
    user: { id: "u-owner", displayName: "制作人" },
    rightDockOpen: mockRightDockState.open,
    workItemsVersionByProject: {},
    executionTelemetryByTicketId: {},
    openRightDockPane: mockOpenRightDockPane,
    closeRightDock: mockCloseRightDock,
    bumpWorkItemsVersion: mockBumpWorkItemsVersion,
  }),
}));

vi.mock("../src/lib/v3/workspace-context", () => ({
  useOptionalWorkspaceV3: () => mockV3State,
}));

function makeDiffFile(filePath: string): TaskReportDiffFileSummary {
  return {
    path: filePath,
    oldPath: null,
    status: "modified",
    additions: 10,
    deletions: 2,
    isBinary: false,
    isImage: false,
    similarity: null,
    inReport: true,
    inGit: true,
  };
}

function makeReport(overrides: Partial<TaskReportRecord> = {}): TaskReportRecord {
  return {
    taskId: "tkt-s2",
    projectId: PROJECT.id,
    title: "阶段二报告测试",
    roleLabel: "主程",
    status: "done",
    source: "structured",
    reportType: "engineering_feature",
    agentId: "claude",
    modelId: "opus",
    modelTier: "t3",
    attemptNo: 1,
    branchName: "gs/ticket/tkt-s2",
    mergeCommitSha: "abc1234",
    durationMs: 12_000,
    executiveSummary: "已完成核心链路收口。",
    decisions: [],
    technicalChoices: [],
    architecture: {
      overview: "",
      modules: [],
      dataFlow: "",
      boundaries: [],
    },
    implementation: {
      approach: "",
      steps: [],
      changedFiles: ["apps/web/src/components/ChatBubble.tsx"],
    },
    outcome: {
      achieved: "",
      metrics: [],
      verification: "",
      risksOrFollowups: [],
    },
    gateReport: null,
    processArtifacts: [],
    wikiDocsUpdated: [],
    completeness: { score: 1, total: 5, missingSections: ["decisions", "technicalChoices", "architecture"] },
    reportMdPath: null,
    markdownContent: "",
    createdAt: NOW,
    updatedAt: NOW,
    finishedAt: NOW,
    ...overrides,
  };
}

function makeJob(overrides: Partial<WorkerJob> = {}): WorkerJob {
  return {
    id: "tkt-s2",
    projectId: PROJECT.id,
    dispatchMessageId: null,
    orcaDispatchId: null,
    taskTitle: "阶段二任务",
    roleLabel: "前端",
    agentId: "claude",
    modelId: "opus",
    worktreeMode: "isolated_worktree",
    skillIds: [],
    specMd: "",
    dependsOnJobIds: [],
    attemptNo: 1,
    maxAutoHealRounds: 1,
    status: "done",
    lastError: null,
    resultSummary: "已完成修复。",
    previewUrl: null,
    createdAt: NOW,
    updatedAt: NOW,
    finishedAt: NOW,
    ...overrides,
  };
}

function makeWorkItem(overrides: Partial<WorkItem> = {}): WorkItem {
  return {
    id: "wi-200",
    projectId: PROJECT.id,
    number: 200,
    title: "冰霜巨龙完整制作",
    descriptionMd: "唯一说明正文：不应被复制到汇总报告正文。",
    doneMeans: "通过盲审与性能校验。",
    itemType: "epic",
    status: "in_progress",
    lifecycleStage: "reviewing",
    priority: "p0",
    labels: [],
    phaseName: "M2",
    parentItemId: null,
    missionId: null,
    milestoneId: null,
    originThreadId: null,
    originMessageId: null,
    legacyTaskId: null,
    requesterMemberId: "m-owner",
    ownerMemberId: "m-lead",
    assigneeMemberId: "m-eng",
    claimedAt: null,
    reviewerMemberId: "m-owner",
    needsYouMemberId: null,
    startAt: null,
    dueAt: null,
    actualStartAt: NOW,
    completedAt: null,
    estimateHours: null,
    actualHours: null,
    isMilestone: false,
    progressPct: 90,
    progressMode: "auto_subtasks",
    needsYouPayload: null,
    waitingNote: null,
    waitingWakeRef: null,
    checkbackAt: null,
    blockedReason: null,
    version: 3,
    archivedAt: null,
    archivedReason: null,
    isPendingReview: true,
    createdAt: NOW - 10_000,
    updatedAt: NOW,
    ...overrides,
  };
}

describe("Item 125 Stage 2 — Unified Task Report Renderer, Zero Empty Shells, Mandate Sanitizer & Summary Actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRightDockState.open = false;
    mockRightDockState.tabs = [];
    mockRightDockState.activeTabId = null;
    mockV3State.activeDomain = "tasks";
    mockV3State.selectedWorkItemId = "wi-200";
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders zero empty shells for sparse engineering_feature report in both full and compact modes", () => {
    const report = makeReport({
      reportType: "engineering_feature",
      executiveSummary: "精简功能改造已完成。",
    });
    const diff = makeDiffFile("apps/web/src/components/ChatBubble.tsx");

    const { unmount } = render(
      <TaskReportTypedBody
        projectId={PROJECT.id}
        report={report}
        reconciledChangedFiles={[diff]}
        diffManifest={{
          taskId: report.taskId,
          projectId: PROJECT.id,
          sourceKind: "merge_commit",
          baseRef: "main",
          headRef: "HEAD",
          branchName: "gs/ticket/tkt-s2",
          mergeCommitSha: "abc1234",
          unavailableReason: null,
          totals: { files: 1, additions: 10, deletions: 2 },
          files: [diff],
        }}
        loadingDiffManifest={false}
        activeDiffFilePath={null}
        onSelectChangedFile={vi.fn()}
        imageLightboxItems={[]}
        avArtifacts={[]}
        docArtifacts={[]}
        previewArtifactPath={null}
        previewArtifactKind="text"
        previewArtifactContent={null}
        loadingArtifact={false}
        artifactError={null}
        resolveArtifactMediaUrl={(p) => p}
        onTogglePreviewArtifact={vi.fn()}
        onOpenImageLightbox={vi.fn()}
        onOpenKnowledgeDoc={vi.fn()}
        onStartEdit={vi.fn()}
      />,
    );

    const fullText = screen.getByTestId("typed-report-body").textContent ?? "";
    expect(fullText).toContain("精简功能改造已完成。");
    expect(fullText).not.toContain("暂未记录");
    expect(fullText).not.toContain("暂无记录");
    expect(fullText).not.toContain("暂无实施过程说明");
    expect(fullText).not.toContain("暂无达成效果摘要");
    expect(screen.getAllByTestId("report-changed-files-toggle")).toHaveLength(1);
    unmount();

    render(
      <InspectorTaskReportBody
        projectId={PROJECT.id}
        taskId={report.taskId}
        job={makeJob({ resultSummary: "精简功能改造已完成。" })}
        structuredReport={report}
        loadingStructuredReport={false}
        diffFiles={[diff]}
        diffTotals={{ files: 1, additions: 10, deletions: 2 }}
        onOpenKnowledgeDoc={vi.fn()}
      />,
    );

    const compactText = screen.getByTestId("drawer-task-report-view").textContent ?? "";
    expect(compactText).not.toContain("待补充：");
    expect(compactText).not.toContain("暂未记录");
    expect(screen.getAllByTestId("report-changed-files-toggle")).toHaveLength(1);
    expect(screen.queryByTestId("inspector-impl-changed-files-toggle")).toBeNull();
  });

  it("hides empty bugfix diagnosis card completely and renders only populated column when partially filled", () => {
    const emptyBugReport = makeReport({
      reportType: "bugfix_investigation",
      executiveSummary: "已修正边框偏移。",
      typedData: {
        bugfix: {
          symptom: "",
          rootCause: "",
          fixStrategy: "",
          reproductionSteps: [],
          blastRadius: "",
          regressionChecks: [],
        },
      },
    });

    const { rerender } = render(
      <TaskReportTypedBody
        projectId={PROJECT.id}
        report={emptyBugReport}
        reconciledChangedFiles={[makeDiffFile("apps/web/src/styles/v3/comm.css")]}
        diffManifest={null}
        loadingDiffManifest={false}
        activeDiffFilePath={null}
        onSelectChangedFile={vi.fn()}
        imageLightboxItems={[]}
        avArtifacts={[]}
        docArtifacts={[]}
        previewArtifactPath={null}
        previewArtifactKind="text"
        previewArtifactContent={null}
        loadingArtifact={false}
        artifactError={null}
        resolveArtifactMediaUrl={(p) => p}
        onTogglePreviewArtifact={vi.fn()}
        onOpenImageLightbox={vi.fn()}
        onOpenKnowledgeDoc={vi.fn()}
        onStartEdit={vi.fn()}
      />,
    );

    expect(screen.queryByTestId("typed-bugfix-diagnosis")).toBeNull();
    const emptyBugText = screen.getByTestId("typed-report-body").textContent ?? "";
    expect(emptyBugText).not.toContain("暂无现象描述");
    expect(emptyBugText).not.toContain("待补充根因分析");
    expect(emptyBugText).not.toContain("见下方代码改动");

    const partialBugReport = makeReport({
      reportType: "bugfix_investigation",
      executiveSummary: "已修正边框偏移。",
      typedData: {
        bugfix: {
          symptom: "",
          rootCause: "2x 屏幕伪元素像素未取整",
          fixStrategy: "",
          reproductionSteps: [],
          blastRadius: "",
          regressionChecks: [],
        },
      },
    });

    rerender(
      <TaskReportTypedBody
        projectId={PROJECT.id}
        report={partialBugReport}
        reconciledChangedFiles={[]}
        diffManifest={null}
        loadingDiffManifest={false}
        activeDiffFilePath={null}
        onSelectChangedFile={vi.fn()}
        imageLightboxItems={[]}
        avArtifacts={[]}
        docArtifacts={[]}
        previewArtifactPath={null}
        previewArtifactKind="text"
        previewArtifactContent={null}
        loadingArtifact={false}
        artifactError={null}
        resolveArtifactMediaUrl={(p) => p}
        onTogglePreviewArtifact={vi.fn()}
        onOpenImageLightbox={vi.fn()}
        onOpenKnowledgeDoc={vi.fn()}
        onStartEdit={vi.fn()}
      />,
    );

    const card = screen.getByTestId("typed-bugfix-diagnosis");
    expect(card).toHaveTextContent("根因定位");
    expect(card).toHaveTextContent("2x 屏幕伪元素像素未取整");
    expect(card).not.toHaveTextContent("问题现象");
    expect(card).not.toHaveTextContent("修复策略");
    expect(card).not.toHaveTextContent("暂无现象描述");
  });

  it("blocks raw internal dispatch specMd leaks in FidelityMandateView and InspectorTaskReportBody while keeping structured verbatim intact", () => {
    const rawBoilerplate = [
      "You are working inside Orca, a multi-agent IDE. You are a dispatched worker.",
      "Your task ID is: task_secret_999",
      "Configured model=internal-model-x.",
      "=== CLI COMMANDS ===",
      "orca orchestration send --type worker_done --dispatch-id ctx_secret_leak_test",
      "=== AFTER YOU SEND worker_done ===",
      "Return to idle prompt.",
    ].join("\n");

    const { unmount } = render(
      <FidelityMandateView rawText={rawBoilerplate} variant="inspector" projectId={PROJECT.id} />,
    );
    expect(document.body.textContent ?? "").not.toContain("You are working inside Orca");
    expect(document.body.textContent ?? "").not.toContain("ctx_secret_leak_test");
    expect(document.body.textContent ?? "").not.toContain("orca orchestration");
    unmount();

    const { unmount: unmountInsp } = render(
      <InspectorTaskReportBody
        projectId={PROJECT.id}
        taskId="tkt-leak"
        job={makeJob({ id: "tkt-leak", specMd: rawBoilerplate, referencedDocs: [] })}
        structuredReport={makeReport({ taskId: "tkt-leak", reportType: "bugfix_investigation" })}
        loadingStructuredReport={false}
        onOpenKnowledgeDoc={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("drawer-task-spec-section")).toBeNull();
    expect(document.body.textContent ?? "").not.toContain("ctx_secret_leak_test");
    unmountInsp();

    const composed = composeFidelityMandate({
      coordinatorText: "仅调整气泡边框对齐。",
      producerUtterances: [{ triggerId: "m-1", source: "user_message", text: "修复气泡尖角偏移" }],
      now: NOW,
    });
    render(
      <FidelityMandateView
        rawText={composed.mandate}
        producerVerbatim={composed.producerVerbatim}
        coordinatorSummary={composed.coordinatorSummary}
        variant="inspector"
      />,
    );
    expect(screen.getByTestId("mandate-producer-verbatim")).toHaveTextContent("修复气泡尖角偏移");
    expect(screen.getByTestId("mandate-coordinator-summary")).toHaveTextContent("仅调整气泡边框对齐");
  });

  it("elevates visual media gallery to first-class section on mixed-type engineering reports in both full and compact modes", async () => {
    const user = userEvent.setup();
    const imgItem: MediaLightboxItem = {
      id: "img-boss-1",
      src: "/api/projects/proj-s2/knowledge/raw?path=artifacts/boss/concept.png",
      alt: "冰霜巨龙概念图",
      title: "冰霜巨龙概念图",
      sourcePath: "artifacts/boss/concept.png",
      sourceLabel: "美术产出",
    };
    const onOpenImageLightbox = vi.fn();
    const mixedReport = makeReport({
      reportType: "engineering_feature",
      executiveSummary: "已完成 Boss 战斗框架与美术概念接入。",
      processArtifacts: [
        {
          path: "artifacts/boss/concept.png",
          name: "concept.png",
          title: "冰霜巨龙概念图",
          kind: "image",
          category: "image",
        },
      ],
    });

    const { unmount } = render(
      <TaskReportTypedBody
        projectId={PROJECT.id}
        report={mixedReport}
        reconciledChangedFiles={[]}
        diffManifest={null}
        loadingDiffManifest={false}
        activeDiffFilePath={null}
        onSelectChangedFile={vi.fn()}
        imageLightboxItems={[imgItem]}
        avArtifacts={[]}
        docArtifacts={[]}
        previewArtifactPath={null}
        previewArtifactKind="text"
        previewArtifactContent={null}
        loadingArtifact={false}
        artifactError={null}
        resolveArtifactMediaUrl={(p) => p}
        onTogglePreviewArtifact={vi.fn()}
        onOpenImageLightbox={onOpenImageLightbox}
        onOpenKnowledgeDoc={vi.fn()}
        onStartEdit={vi.fn()}
      />,
    );

    const mixedGallery = screen.getByTestId("typed-mixed-media-gallery");
    expect(mixedGallery).toBeInTheDocument();
    await user.click(within(mixedGallery).getByRole("button"));
    expect(onOpenImageLightbox).toHaveBeenCalledWith(0);
    unmount();

    const onOpenImage = vi.fn();
    render(
      <InspectorTaskReportBody
        projectId={PROJECT.id}
        taskId={mixedReport.taskId}
        job={makeJob()}
        structuredReport={mixedReport}
        loadingStructuredReport={false}
        onOpenImage={onOpenImage}
        onOpenKnowledgeDoc={vi.fn()}
      />,
    );
    const shotButtons = screen.getAllByTestId("inspector-visual-shot-artifacts/boss/concept.png");
    expect(shotButtons).toHaveLength(1);
    await user.click(shotButtons[0]!);
    expect(onOpenImage).toHaveBeenCalledTimes(1);
  });

  it("supports collapsible pure-reference categories, reviewing actions, and 返回汇总报告 navigation", async () => {
    const user = userEvent.setup();
    const item = makeWorkItem();
    const detail: WorkItemDetail = {
      item,
      checklists: [],
      dependencies: [],
      dependents: [],
      watcherMemberIds: [],
      events: [],
      links: [],
      childWorkItems: [],
      linkedDocs: [{ path: "docs/design/boss.md", title: "Boss 策划案", category: "design" }],
      linkedExplorePlans: [
        {
          id: "plan-1",
          title: "状态机架构方案",
          status: "saved",
          lane: "L3_tech_explore",
          summary: "核心与表现分离",
          expandedTicketIds: [],
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      linkedTickets: [
        {
          id: "tkt-qa",
          title: "QA 盲审",
          roleLabel: "QA",
          agentId: "claude",
          status: "done",
          ticketStatus: "merged",
          createdAt: NOW,
          updatedAt: NOW,
          hasReport: true,
        },
      ],
      linkedReports: [
        {
          taskId: "tkt-qa",
          title: "QA 盲审报告",
          reportType: "qa_verification",
          status: "done",
          qaVerdict: "pass",
          executiveSummary: "全部通过",
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
    };

    vi.spyOn(api, "getWorkItemDetail").mockResolvedValue(detail);
    const commentSpy = vi.spyOn(api, "addWorkItemComment").mockResolvedValue({} as never);
    const transitionSpy = vi.spyOn(api, "transitionWorkItem").mockResolvedValue({ item } as never);
    const openPane = vi.fn();

    render(
      <TaskConsolidatedSummaryRightDockPane
        tab={{
          id: "tab-sum",
          kind: "task_summary",
          singletonKey: `tsum:${PROJECT.id}:${item.id}`,
          payload: { projectId: PROJECT.id, itemId: item.id },
          openedAt: NOW,
        }}
        payload={{ projectId: PROJECT.id, itemId: item.id }}
        active
        wide={false}
        isMobileViewport={false}
        openPane={openPane}
        updateTab={vi.fn()}
        closeTab={vi.fn()}
        closeDock={vi.fn()}
        toggleWide={vi.fn()}
      />,
    );

    const panel = await screen.findByTestId("task-consolidated-summary-panel");
    expect(panel.textContent).not.toContain(item.descriptionMd);
    expect(screen.getByTestId("task-summary-ref-group-gdd")).toBeInTheDocument();
    expect(screen.getByTestId("task-summary-ref-group-tech_spec")).toBeInTheDocument();

    // Open reference card -> chains with fromRightDock: true
    fireEvent.click(screen.getByTestId("task-summary-ref-gdd:docs/design/boss.md"));
    expect(openPane).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "knowledge_doc",
        fromRightDock: true,
      }),
    );

    // Reviewing action bar: request changes posts comment and transitions
    const reviewFooter = screen.getByTestId("task-summary-review-actions");
    expect(within(reviewFooter).getByTestId("task-summary-approve-btn")).toHaveTextContent("确认完成");
    await user.click(within(reviewFooter).getByTestId("task-summary-request-changes-btn"));
    await user.type(screen.getByTestId("task-summary-review-comment"), "请补齐冰雾遮挡测试");
    await user.click(screen.getByTestId("task-summary-review-revise"));
    await waitFor(() => {
      expect(commentSpy).toHaveBeenCalledWith(
        PROJECT.id,
        item.id,
        expect.stringContaining("请补齐冰雾遮挡测试"),
      );
      expect(transitionSpy).toHaveBeenCalledWith(
        PROJECT.id,
        item.id,
        expect.objectContaining({ toStatus: "in_progress", lifecycleStage: "executing" }),
      );
    });

    cleanup();

    // RightDockHost shows 返回汇总报告 when summary tab exists and another doc tab is active
    ensureBuiltinRightDockPanesRegistered();
    mockRightDockState.open = true;
    mockRightDockState.tabs = [
      {
        id: "tab-sum-1",
        kind: "task_summary",
        title: "汇总 · WI-200",
        singletonKey: `tsum:${PROJECT.id}:${item.id}`,
        payload: { projectId: PROJECT.id, itemId: item.id },
        openedAt: NOW,
      },
      {
        id: "tab-doc-1",
        kind: "knowledge_doc",
        title: "Boss 策划案",
        singletonKey: `kdoc:${PROJECT.id}:docs/design/boss.md`,
        payload: { projectId: PROJECT.id, path: "docs/design/boss.md" },
        openedAt: NOW + 1000,
      },
    ];
    mockRightDockState.activeTabId = "tab-doc-1";

    render(
      <ToastProvider>
        <RightDockHost />
      </ToastProvider>,
    );

    const backSummaryBtn = await screen.findByTestId("right-dock-back-to-task-summary");
    expect(backSummaryBtn).toHaveTextContent("返回汇总报告");
    fireEvent.click(backSummaryBtn);
    expect(mockActivateRightDockTab).toHaveBeenCalledWith("tab-sum-1");
  });

  it("normalizes relative task artifact media paths to knowledge/raw API URLs", () => {
    expect(resolveTaskArtifactMediaUrl("proj-s2", "artifacts/boss/concept.png")).toBe(
      "/api/projects/proj-s2/knowledge/raw?path=artifacts%2Fboss%2Fconcept.png",
    );
    expect(resolveTaskArtifactMediaUrl("proj-s2", "/artifacts/boss/vfx.png")).toBe(
      "/api/projects/proj-s2/knowledge/raw?path=artifacts%2Fboss%2Fvfx.png",
    );
    expect(resolveTaskArtifactMediaUrl("proj-s2", "https://cdn.example.com/a.png")).toBe(
      "https://cdn.example.com/a.png",
    );
    expect(resolveTaskArtifactMediaUrl("proj-s2", "/api/projects/proj-s2/media/1")).toBe(
      "/api/projects/proj-s2/media/1",
    );
    expect(resolveTaskArtifactMediaUrl("proj-s2", "   ")).toBe("");
  });
});
