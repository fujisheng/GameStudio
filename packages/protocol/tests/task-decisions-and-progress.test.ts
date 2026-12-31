import { describe, expect, it } from "vitest";
import {
  buildTaskArtifactViewModel,
  buildTaskStageTrack,
  computeEffectiveTaskProgress,
  CreateTaskDecisionInputSchema,
  DocLinkedWorkItemSummarySchema,
  inferTaskArchetype,
  isFormalPublishedDocPath,
  normalizeDocPathKey,
  OrgRecordDecisionInputSchema,
  TaskDecisionRecordSchema,
  type WorkItem,
  type WorkItemDetail,
} from "../src/index.js";

const NOW = 1_766_600_000_000;

function makeWorkItem(overrides: Partial<WorkItem> = {}): WorkItem {
  return {
    id: "wi-100",
    projectId: "proj-1",
    number: 100,
    title: "测试任务",
    descriptionMd: "任务说明正文",
    doneMeans: "验收标准",
    itemType: "task",
    status: "in_progress",
    priority: "p2",
    labels: [],
    phaseName: "",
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
    actualStartAt: NOW - 1000,
    completedAt: null,
    estimateHours: null,
    actualHours: null,
    isMilestone: false,
    progressPct: 0,
    progressMode: "manual",
    needsYouPayload: null,
    waitingNote: null,
    waitingWakeRef: null,
    checkbackAt: null,
    blockedReason: null,
    version: 1,
    archivedAt: null,
    archivedReason: null,
    createdAt: NOW - 5000,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeDetail(
  item: WorkItem,
  overrides: Partial<WorkItemDetail> = {},
): WorkItemDetail {
  return {
    item,
    checklists: [],
    dependencies: [],
    dependents: [],
    watcherMemberIds: [],
    events: [],
    links: [],
    linkedTickets: [],
    ...overrides,
  };
}

describe("Item 126 Stage 1 — protocol task archetypes, decisions, doc separation & dynamic progress", () => {
  it("classifies formal published doc paths strictly and rejects process/artifact/traversal paths", () => {
    expect(isFormalPublishedDocPath("docs/design/boss-gdd.md")).toBe(true);
    expect(isFormalPublishedDocPath("./docs/tech/ai-spec.md")).toBe(true);
    expect(isFormalPublishedDocPath("docs\\art\\style.md")).toBe(true);
    expect(isFormalPublishedDocPath("README.md")).toBe(true);
    expect(isFormalPublishedDocPath("AGENTS.md")).toBe(true);
    expect(isFormalPublishedDocPath("DESIGN.md")).toBe(true);
    expect(isFormalPublishedDocPath("PROJECT_OVERVIEW.md")).toBe(true);

    expect(isFormalPublishedDocPath("docs/reports/tkt-1.md")).toBe(false);
    expect(isFormalPublishedDocPath("docs/task-reports/tkt-2.md")).toBe(false);
    expect(isFormalPublishedDocPath("docs/process/notes.md")).toBe(false);
    expect(isFormalPublishedDocPath("artifacts/boss/concept.png")).toBe(false);
    expect(isFormalPublishedDocPath(".gamestudio/runs/session-1.md")).toBe(false);
    expect(isFormalPublishedDocPath("docs/../secret.md")).toBe(false);
    expect(isFormalPublishedDocPath("https://example.com/spec")).toBe(false);
    expect(isFormalPublishedDocPath("")).toBe(false);

    expect(normalizeDocPathKey("  ./docs\\Tech/Spec.md ")).toBe("docs/tech/spec.md");
  });

  it("infers all 4 task archetypes deterministically and honors explicit overrides", () => {
    expect(
      inferTaskArchetype({
        itemType: "decision",
        subtaskCount: 0,
        ticketCount: 0,
        decisionCount: 0,
        publishedDocCount: 0,
        explorePlanCount: 0,
      }),
    ).toBe("discovery");

    expect(
      inferTaskArchetype({
        itemType: "task",
        subtaskCount: 0,
        ticketCount: 0,
        decisionCount: 1,
        publishedDocCount: 0,
        explorePlanCount: 0,
      }),
    ).toBe("discovery");

    expect(
      inferTaskArchetype({
        itemType: "epic",
        subtaskCount: 0,
        ticketCount: 0,
        decisionCount: 0,
        publishedDocCount: 0,
        explorePlanCount: 0,
      }),
    ).toBe("epic");

    expect(
      inferTaskArchetype({
        itemType: "task",
        subtaskCount: 2,
        ticketCount: 2,
        decisionCount: 1,
        publishedDocCount: 2,
        explorePlanCount: 0,
      }),
    ).toBe("epic");

    expect(
      inferTaskArchetype({
        itemType: "feature",
        subtaskCount: 0,
        ticketCount: 1,
        decisionCount: 0,
        publishedDocCount: 0,
        explorePlanCount: 0,
      }),
    ).toBe("implementation");

    expect(
      inferTaskArchetype({
        itemType: "task",
        subtaskCount: 3,
        ticketCount: 1,
        decisionCount: 0,
        publishedDocCount: 1,
        explorePlanCount: 0,
      }),
    ).toBe("implementation");

    expect(
      inferTaskArchetype({
        itemType: "bug",
        subtaskCount: 0,
        ticketCount: 1,
        decisionCount: 0,
        publishedDocCount: 0,
        explorePlanCount: 0,
      }),
    ).toBe("lightweight");

    expect(
      inferTaskArchetype({
        explicitArchetype: "epic",
        itemType: "bug",
        subtaskCount: 0,
        ticketCount: 0,
        decisionCount: 0,
        publishedDocCount: 0,
        explorePlanCount: 0,
      }),
    ).toBe("epic");

    expect(buildTaskStageTrack({ archetype: "discovery", status: "in_progress", decisionCount: 1 }).nodes.map((n) => n.label)).toEqual([
      "问题定义",
      "方案讨论与对比",
      "拍板定案",
      "沉淀结论文档",
    ]);
    expect(buildTaskStageTrack({ archetype: "epic", status: "in_progress", lifecycleStage: "reviewing" }).nodes.map((n) => n.label)).toEqual([
      "讨论立项",
      "方案设计",
      "拆解实施",
      "验收交付",
    ]);
    expect(buildTaskStageTrack({ archetype: "implementation", status: "done" }).nodes.map((n) => n.label)).toEqual([
      "方案确认",
      "编码实施",
      "门禁回归",
    ]);
    expect(buildTaskStageTrack({ archetype: "lightweight", status: "in_progress" }).nodes).toEqual([]);
  });

  it("validates decision records, inputs, doc-linked summaries, and bot tool input schemas", () => {
    const createParsed = CreateTaskDecisionInputSchema.parse({
      title: "战斗手感选型",
      status: "decided",
      rationale: "强闪避+轻弹反兼顾新手容错与高手上限",
      options: [
        { label: "方案 A", pros: "上限高", cons: "新手劝退", chosen: false },
        { label: "方案 B", pros: "平衡", cons: "需补黄光提示", chosen: true },
      ],
      traceRef: "tkt-chat-1",
    });
    expect(createParsed.options).toHaveLength(2);

    const recordParsed = TaskDecisionRecordSchema.parse({
      id: "dec-1",
      workItemId: "wi-100",
      ...createParsed,
      decidedBy: "m-owner",
      decidedByName: "制作人",
      decidedAt: NOW,
      promotedDocPath: "docs/design/combat-feel.md",
      createdAt: NOW - 100,
      updatedAt: NOW,
    });
    expect(recordParsed.promotedDocPath).toBe("docs/design/combat-feel.md");

    const backlinkParsed = DocLinkedWorkItemSummarySchema.parse({
      id: "wi-100",
      code: "WI-100",
      title: "战斗手感调研",
      status: "in_progress",
      lifecycleStage: "reviewing",
      progress: 90,
      taskArchetype: "discovery",
      role: "conclusion",
    });
    expect(backlinkParsed.role).toBe("conclusion");

    const botToolParsed = OrgRecordDecisionInputSchema.parse({
      itemId: "wi-100",
      title: "暂不引入全屏慢动作",
      rationale: "保留未来联机扩展空间",
    });
    expect(botToolParsed.status).toBe("decided");
  });

  it("separates publishedDocs (formal docs only) from processRecords (staysInTask: true) with zero cross-contamination", () => {
    const parent = makeWorkItem({
      id: "wi-200",
      number: 200,
      itemType: "epic",
      status: "in_progress",
      lifecycleStage: "reviewing",
    });
    const detail = makeDetail(parent, {
      decisions: [
        {
          id: "dec-1",
          workItemId: parent.id,
          title: "冰柱掩体采用射线截断",
          status: "decided",
          rationale: "消除物理 Trigger 每帧 GC 抖动",
          createdAt: NOW - 500,
          updatedAt: NOW - 400,
        },
      ],
      publishedDocs: [
        {
          docPath: "docs/design/boss-gdd.md",
          title: "Boss 策划案",
          category: "design",
          role: "gdd",
          updatedAt: NOW - 200,
          source: "explicit",
        },
      ],
      linkedDocs: [
        { path: "docs/design/boss-gdd.md", title: "Boss 策划案（重复）", category: "design" },
        { path: "docs/tech/boss-ai.md", title: "Boss AI 方案", category: "tech" },
        { path: "docs/reports/tkt-eng.md", title: "过程报告", category: "tech" },
        { path: "artifacts/boss/preview.png", title: "预览图", kind: "image" },
      ],
      links: [
        {
          id: "lk-art",
          itemId: parent.id,
          kind: "artifact",
          ref: "docs/art/boss-spec.md",
          meta: { title: "Boss 美术规范", category: "art" },
          createdAt: NOW - 150,
        },
        {
          id: "lk-url",
          itemId: parent.id,
          kind: "url",
          ref: "https://example.com/demo",
          meta: { title: "在线演示" },
          createdAt: NOW - 100,
        },
      ],
      linkedExplorePlans: [
        {
          id: "plan-1",
          title: "技术探索草案",
          status: "saved",
          lane: "architecture",
          summary: "草案内容",
          expandedTicketIds: [],
          createdAt: NOW - 1000,
          updatedAt: NOW - 900,
        },
      ],
      linkedTickets: [
        {
          id: "tkt-1",
          title: "实现行为树",
          status: "done",
          ticketStatus: "merged",
          roleLabel: "主程",
          hasReport: true,
          createdAt: NOW - 800,
          updatedAt: NOW - 300,
        },
        {
          id: "tkt-2",
          title: "补充单测",
          status: "running",
          roleLabel: "程序",
          hasReport: false,
          createdAt: NOW - 400,
          updatedAt: NOW - 50,
        },
      ],
      linkedReports: [
        {
          taskId: "tkt-1",
          title: "行为树交付报告",
          reportType: "engineering_feature",
          status: "done",
          executiveSummary: "完成行为树实现",
          wikiDocsUpdated: [
            { path: "docs/qa/boss-qa.md", title: "Boss 验收报告" },
            { path: "docs/task-reports/internal.md", title: "不应进入文档域" },
          ],
          createdAt: NOW - 300,
          updatedAt: NOW - 300,
        },
      ],
    });

    const vm = buildTaskArtifactViewModel({ projectId: "proj-1", detail });
    expect(vm.taskArchetype).toBe("epic");
    expect(vm.decisions).toHaveLength(1);

    // Formal publishedDocs only — deduplicated, zero reports/artifacts/process files
    const pubPaths = vm.publishedDocs.map((d) => d.docPath);
    expect(pubPaths).toEqual([
      "docs/design/boss-gdd.md",
      "docs/tech/boss-ai.md",
      "docs/art/boss-spec.md",
      "docs/qa/boss-qa.md",
    ]);
    expect(pubPaths.every((p) => isFormalPublishedDocPath(p))).toBe(true);

    // Task-local processRecords strictly marked staysInTask: true, zero formal docs leaked
    expect(vm.processRecords.length).toBeGreaterThanOrEqual(4);
    expect(vm.processRecords.every((r) => r.staysInTask === true)).toBe(true);
    const processKinds = new Set(vm.processRecords.map((r) => r.kind));
    expect(processKinds.has("summary")).toBe(true);
    expect(processKinds.has("explore_plan")).toBe(true);
    expect(processKinds.has("task_report")).toBe(true);
    expect(processKinds.has("ticket")).toBe(true);
    expect(processKinds.has("external_url")).toBe(true);
    expect(vm.processRecords.some((r) => pubPaths.includes(r.id))).toBe(false);
    expect(vm.effectiveProgress).toBe(50);
  });

  it("computes effective task progress dynamically across 0/25/50/67/90/100 and terminal states", () => {
    expect(
      computeEffectiveTaskProgress({ status: "done", progressPct: 10 }),
    ).toBe(100);
    expect(
      computeEffectiveTaskProgress({ status: "completed", progressPct: 0 }),
    ).toBe(100);
    expect(
      computeEffectiveTaskProgress({ status: "cancelled", progressPct: 70 }),
    ).toBe(0);
    expect(
      computeEffectiveTaskProgress({ status: "canceled", progressPct: 70 }),
    ).toBe(0);

    // 0%
    expect(
      computeEffectiveTaskProgress({
        status: "in_progress",
        progressPct: 0,
        totalSubtasks: 4,
        doneSubtasks: 0,
      }),
    ).toBe(0);

    // 25% (1/4)
    expect(
      computeEffectiveTaskProgress({
        status: "in_progress",
        progressPct: 0,
        totalSubtasks: 4,
        doneSubtasks: 1,
      }),
    ).toBe(25);

    // 50% (1/2 subtasks + 1/2 tickets = 2/4)
    expect(
      computeEffectiveTaskProgress({
        status: "in_progress",
        progressPct: 10,
        totalSubtasks: 2,
        doneSubtasks: 1,
        totalTickets: 2,
        doneTickets: 1,
      }),
    ).toBe(50);

    // 67% (2/3)
    expect(
      computeEffectiveTaskProgress({
        status: "in_progress",
        totalSubtasks: 3,
        doneSubtasks: 2,
      }),
    ).toBe(67);

    // 100% when all subtasks done
    expect(
      computeEffectiveTaskProgress({
        status: "in_progress",
        totalSubtasks: 3,
        doneSubtasks: 3,
      }),
    ).toBe(100);

    // reviewing defaults to 90 when no sub-items
    expect(
      computeEffectiveTaskProgress({
        status: "in_progress",
        lifecycleStage: "reviewing",
        progressPct: 0,
      }),
    ).toBe(90);
    expect(
      computeEffectiveTaskProgress({
        status: "in_review",
      }),
    ).toBe(90);

    // reviewing respects real sub-items when present
    expect(
      computeEffectiveTaskProgress({
        status: "in_progress",
        lifecycleStage: "reviewing",
        totalSubtasks: 4,
        doneSubtasks: 3,
      }),
    ).toBe(75);

    // explicit progressPct fallback when in_progress has no sub-items or 0 done
    expect(
      computeEffectiveTaskProgress({
        status: "in_progress",
        progressPct: 42,
      }),
    ).toBe(42);
    expect(
      computeEffectiveTaskProgress({
        status: "in_progress",
        progressPct: 35,
        totalSubtasks: 2,
        doneSubtasks: 0,
      }),
    ).toBe(35);

    // checklist fallback when no subtasks/tickets
    expect(
      computeEffectiveTaskProgress({
        status: "in_progress",
        checklistTotal: 4,
        checklistDone: 3,
      }),
    ).toBe(75);

    // decision fallback for discovery tasks
    expect(
      computeEffectiveTaskProgress({
        status: "discussing",
        totalDecisions: 2,
        decidedCount: 1,
      }),
    ).toBe(50);

    // backlog with no done items stays 0 (or explicit progressPct)
    expect(
      computeEffectiveTaskProgress({
        status: "planned",
        totalSubtasks: 2,
        doneSubtasks: 0,
      }),
    ).toBe(0);
    expect(
      computeEffectiveTaskProgress({
        status: "planned",
        totalSubtasks: 2,
        doneSubtasks: 1,
      }),
    ).toBe(50);
  });
});
