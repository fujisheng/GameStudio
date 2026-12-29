import { describe, expect, it } from "vitest";
import {
  AgentSessionLineageSchema,
  ConvertSessionToWorkItemInputSchema,
  CreateWorkItemInputSchema,
  deriveTaskLifecycleStage,
  inferSessionPurposeFromDispatch,
  LinkSessionToWorkItemInputSchema,
  ListTaskReportsQuerySchema,
  OrgAgentDispatchDecisionSchema,
  OrgCompleteWorkItemInputSchema,
  OrgSubmitWorkItemForReviewInputSchema,
  OrgUpdateWorkItemInputSchema,
  rollupWorkItemProgress,
  SESSION_PURPOSE_LABELS_ZH,
  SESSION_PURPOSES,
  SessionPurposeSchema,
  TaskReportLineageSchema,
  TransitionWorkItemInputSchema,
  UpdateWorkItemInputSchema,
  WORK_ITEM_REVIEW_POLICIES,
  WorkItemLinkedReportSummarySchema,
  WorkItemLinkedTicketSummarySchema,
  WorkItemReviewPolicySchema,
  WorkItemSchema,
  WorkItemSessionStatsSchema,
  WorkItemStatusSchema,
} from "../src/index.js";

describe("session-lineage pure leaf contracts and authoritative review state machine", () => {
  it("exports canonical session purposes, Chinese labels, review policies, and lineage schemas", () => {
    expect(SESSION_PURPOSES).toEqual([
      "implement",
      "explore",
      "verify_qa",
      "review",
      "ad_hoc",
    ]);
    expect(SessionPurposeSchema.options).toEqual([...SESSION_PURPOSES]);
    expect(SESSION_PURPOSE_LABELS_ZH).toEqual({
      implement: "开发",
      explore: "调研",
      verify_qa: "QA 验收",
      review: "盲审",
      ad_hoc: "个人自由会话",
    });

    expect(WORK_ITEM_REVIEW_POLICIES).toEqual([
      "require_review",
      "auto_complete",
    ]);
    expect(WorkItemReviewPolicySchema.options).toEqual([
      "require_review",
      "auto_complete",
    ]);

    expect(WorkItemSessionStatsSchema.parse({})).toEqual({
      totalSessions: 0,
      runningSessions: 0,
      completedSessions: 0,
      failedSessions: 0,
      waitingHumanSessions: 0,
    });

    expect(AgentSessionLineageSchema.parse({})).toEqual({
      initiatorMemberId: null,
      sessionPurpose: "implement",
      workItemId: null,
      originThreadId: null,
      originMessageId: null,
    });

    expect(TaskReportLineageSchema.parse({})).toEqual({
      sourceSessionId: null,
      initiatorMemberId: null,
      initiatorDisplayName: null,
      workItemId: null,
      sessionPurpose: null,
      isPersonalSessionReport: false,
    });

    expect(
      ConvertSessionToWorkItemInputSchema.parse({
        title: "转为正式任务",
        ownerMemberId: "bot-dir",
        reviewPolicy: "require_review",
        initialStatus: "in_review",
      }),
    ).toEqual({
      title: "转为正式任务",
      ownerMemberId: "bot-dir",
      reviewPolicy: "require_review",
      initialStatus: "in_review",
    });

    expect(
      LinkSessionToWorkItemInputSchema.parse({ sessionId: " tkt-1 " }),
    ).toEqual({ sessionId: "tkt-1" });
    expect(() =>
      LinkSessionToWorkItemInputSchema.parse({ sessionId: "   " }),
    ).toThrow();
  });

  it("infers sessionPurpose from dispatch context with strict precedence", () => {
    // Explicit valid purpose wins even for human without itemId
    expect(
      inferSessionPurposeFromDispatch({
        explicitPurpose: "verify_qa",
        isHumanInitiator: true,
        hasItemId: false,
      }),
    ).toBe("verify_qa");

    // Invalid explicit purpose falls through to heuristics
    expect(
      inferSessionPurposeFromDispatch({
        explicitPurpose: "not_a_real_purpose",
        taskType: "qa_verify",
      }),
    ).toBe("verify_qa");

    // Human without itemId (or explicit isHumanAdHoc) -> ad_hoc
    expect(
      inferSessionPurposeFromDispatch({
        isHumanInitiator: true,
        hasItemId: false,
        taskType: "coding",
      }),
    ).toBe("ad_hoc");
    expect(
      inferSessionPurposeFromDispatch({
        isHumanAdHoc: true,
        taskType: "explore",
      }),
    ).toBe("ad_hoc");

    // Human WITH itemId uses normal heuristics instead of ad_hoc
    expect(
      inferSessionPurposeFromDispatch({
        isHumanInitiator: true,
        hasItemId: true,
        taskType: "qa_verify",
      }),
    ).toBe("verify_qa");

    // QA heuristics
    expect(inferSessionPurposeFromDispatch({ taskType: "qa_verify" })).toBe("verify_qa");
    expect(inferSessionPurposeFromDispatch({ roleLabel: "独立 QA" })).toBe("verify_qa");
    expect(inferSessionPurposeFromDispatch({ roleLabel: "功能验收" })).toBe("verify_qa");
    expect(inferSessionPurposeFromDispatch({ roleLabel: "质检专员" })).toBe("verify_qa");

    // Review heuristics
    expect(inferSessionPurposeFromDispatch({ taskType: "review" })).toBe("review");
    expect(inferSessionPurposeFromDispatch({ roleLabel: "独立盲审" })).toBe("review");
    expect(inferSessionPurposeFromDispatch({ roleLabel: "代码审阅" })).toBe("review");
    expect(inferSessionPurposeFromDispatch({ roleLabel: "PR Reviewer" })).toBe("review");

    // Explore heuristics
    expect(inferSessionPurposeFromDispatch({ taskType: "explore" })).toBe("explore");
    expect(inferSessionPurposeFromDispatch({ taskType: "research" })).toBe("explore");
    expect(inferSessionPurposeFromDispatch({ roleLabel: "架构调研" })).toBe("explore");
    expect(inferSessionPurposeFromDispatch({ roleLabel: "技术探索" })).toBe("explore");

    // Default fallback
    expect(inferSessionPurposeFromDispatch({})).toBe("implement");
    expect(inferSessionPurposeFromDispatch({ taskType: "coding", roleLabel: "开发" })).toBe(
      "implement",
    );
  });

  it("normalizes TransitionWorkItemInputSchema in_review alias while preserving 7-value WorkItemStatusSchema", () => {
    expect(WorkItemStatusSchema.options).toHaveLength(7);
    expect(WorkItemStatusSchema.options).not.toContain("in_review");

    expect(
      TransitionWorkItemInputSchema.parse({
        expectedVersion: 2,
        toStatus: "in_review",
      }),
    ).toEqual({
      expectedVersion: 2,
      toStatus: "in_progress",
      lifecycleStage: "reviewing",
    });

    expect(
      TransitionWorkItemInputSchema.parse({
        expectedVersion: 2,
        toStatus: "in_review",
        lifecycleStage: "executing",
      }),
    ).toEqual({
      expectedVersion: 2,
      toStatus: "in_progress",
      lifecycleStage: "reviewing",
    });

    for (const status of WorkItemStatusSchema.options) {
      expect(
        TransitionWorkItemInputSchema.parse({
          expectedVersion: 1,
          toStatus: status,
        }),
      ).toMatchObject({
        expectedVersion: 1,
        toStatus: status,
      });
    }
  });

  it("locks deriveTaskLifecycleStage to authoritative persisted lifecycleStage (Cut point C8)", () => {
    // Persisted executing must NOT be silently promoted to reviewing when child tickets finish or report arrives
    expect(
      deriveTaskLifecycleStage({
        status: "in_progress",
        lifecycleStage: "executing",
        linkedTickets: [{ status: "done", ticketStatus: "merged", hasReport: true }],
        reportCount: 2,
      }),
    ).toMatchObject({ stage: "executing", completedStepIndex: 2 });

    // Persisted executing with ready_to_merge / mergeQueue / pending gate stays in executing (orthogonal needsYou still signals)
    expect(
      deriveTaskLifecycleStage({
        status: "in_progress",
        lifecycleStage: "executing",
        linkedTickets: [{ status: "running", ticketStatus: "ready_to_merge" }],
        mergeQueueStatuses: ["queued"],
        hasPendingGate: true,
      }),
    ).toMatchObject({ stage: "executing", needsYou: true, needsYouReason: "门禁待审批" });

    // Persisted planning stays planning despite finished child tickets
    expect(
      deriveTaskLifecycleStage({
        status: "in_progress",
        lifecycleStage: "planning",
        linkedTickets: [{ status: "done", ticketStatus: "merged", hasReport: true }],
      }),
    ).toMatchObject({ stage: "planning", completedStepIndex: 1 });

    // Persisted reviewing stays reviewing
    expect(
      deriveTaskLifecycleStage({
        status: "in_progress",
        lifecycleStage: "reviewing",
      }),
    ).toMatchObject({ stage: "reviewing", completedStepIndex: 3 });

    // Terminal status overrides persisted non-terminal lifecycleStage
    expect(
      deriveTaskLifecycleStage({
        status: "done",
        lifecycleStage: "executing",
      }),
    ).toMatchObject({ stage: "completed", completedStepIndex: 4 });

    // Legacy undefined lifecycleStage keeps heuristic fallback intact
    expect(
      deriveTaskLifecycleStage({
        status: "in_progress",
        lifecycleStage: undefined,
        linkedTickets: [{ status: "done", ticketStatus: "merged", hasReport: true }],
      }),
    ).toMatchObject({ stage: "reviewing", completedStepIndex: 3 });
  });

  it("caps rollupWorkItemProgress at 90 during executing while keeping 95 in reviewing and 100 when done", () => {
    expect(
      rollupWorkItemProgress({
        status: "in_progress",
        progressMode: "auto_tickets",
        progressPct: 0,
        lifecycleStage: "executing",
        linkedTickets: [{ status: "merged" }, { status: "done" }],
      }),
    ).toBe(90);

    expect(
      rollupWorkItemProgress({
        status: "in_progress",
        progressMode: "auto_tickets",
        progressPct: 0,
        lifecycleStage: "reviewing",
        linkedTickets: [{ status: "merged" }],
      }),
    ).toBe(95);

    expect(
      rollupWorkItemProgress({
        status: "done",
        progressMode: "auto_tickets",
        progressPct: 40,
        lifecycleStage: "executing",
        linkedTickets: [{ status: "running" }],
      }),
    ).toBe(100);
  });

  it("extends WorkItem, TaskReport, and Bot tool schemas with backward-compatible optional lineage fields", () => {
    const now = 1_700_000_000_000;
    const item = WorkItemSchema.parse({
      id: "wi-1",
      projectId: "p-1",
      number: 1,
      title: "统一血缘",
      ownerMemberId: "bot-dir",
      createdAt: now,
      updatedAt: now,
      originThreadId: "th-home",
      reviewPolicy: "require_review",
      reviewSubmittedAt: now + 100,
      reviewSubmittedByMemberId: "bot-dir",
      isPendingReview: true,
      sessionStats: { totalSessions: 2, runningSessions: 1, completedSessions: 1 },
    });
    expect(item.originThreadId).toBe("th-home");
    expect(item.reviewPolicy).toBe("require_review");
    expect(item.isPendingReview).toBe(true);
    expect(item.sessionStats).toEqual({
      totalSessions: 2,
      runningSessions: 1,
      completedSessions: 1,
      failedSessions: 0,
      waitingHumanSessions: 0,
    });

    // Existing callers omitting new fields stay valid
    const legacyItem = WorkItemSchema.parse({
      id: "wi-legacy",
      projectId: "p-1",
      number: 2,
      title: "旧任务",
      ownerMemberId: "bot-dir",
      createdAt: now,
      updatedAt: now,
    });
    expect(legacyItem.originThreadId).toBeUndefined();
    expect(legacyItem.reviewPolicy).toBeUndefined();

    expect(
      CreateWorkItemInputSchema.parse({
        title: "新任务",
        originThreadId: "th-1",
        originMessageId: "msg-1",
        reviewPolicy: "auto_complete",
      }),
    ).toMatchObject({
      originThreadId: "th-1",
      originMessageId: "msg-1",
      reviewPolicy: "auto_complete",
    });

    expect(
      UpdateWorkItemInputSchema.parse({
        expectedVersion: 1,
        reviewPolicy: "require_review",
      }),
    ).toEqual({ expectedVersion: 1, reviewPolicy: "require_review" });

    expect(
      WorkItemLinkedTicketSummarySchema.parse({
        id: "tkt-1",
        title: "QA 验收",
        status: "running",
        initiatorMemberId: "bot-dir",
        sessionPurpose: "verify_qa",
      }),
    ).toMatchObject({
      initiatorMemberId: "bot-dir",
      sessionPurpose: "verify_qa",
    });

    expect(
      WorkItemLinkedReportSummarySchema.parse({
        taskId: "tkt-1",
        title: "验收报告",
        sourceSessionId: "tkt-1",
        initiatorMemberId: "bot-dir",
        workItemId: "wi-1",
        sessionPurpose: "verify_qa",
        createdAt: now,
        updatedAt: now,
      }),
    ).toMatchObject({
      sourceSessionId: "tkt-1",
      initiatorMemberId: "bot-dir",
      workItemId: "wi-1",
      sessionPurpose: "verify_qa",
    });

    expect(
      ListTaskReportsQuerySchema.parse({
        personalOnly: "true",
        initiatorMemberId: "m-human",
        sessionPurpose: "ad_hoc",
      }),
    ).toEqual({
      personalOnly: true,
      initiatorMemberId: "m-human",
      sessionPurpose: "ad_hoc",
    });
    expect(
      ListTaskReportsQuerySchema.parse({ personalOnly: "0" }).personalOnly,
    ).toBe(false);

    expect(
      OrgAgentDispatchDecisionSchema.parse({
        title: "QA 验收集成",
        mandate: "执行验收",
        sessionPurpose: "verify_qa",
      }).sessionPurpose,
    ).toBe("verify_qa");

    expect(
      OrgUpdateWorkItemInputSchema.parse({
        itemId: "wi-1",
        expectedVersion: 3,
        status: "in_review",
        reviewPolicy: "require_review",
      }),
    ).toMatchObject({
      itemId: "wi-1",
      expectedVersion: 3,
      status: "in_review",
      reviewPolicy: "require_review",
    });

    expect(
      OrgSubmitWorkItemForReviewInputSchema.parse({
        itemId: "wi-1",
        expectedVersion: 3,
        summary: "开发与 QA 均已完成，请 Owner 审阅",
        reportTaskId: "tkt-1",
      }),
    ).toEqual({
      itemId: "wi-1",
      expectedVersion: 3,
      summary: "开发与 QA 均已完成，请 Owner 审阅",
      reportTaskId: "tkt-1",
      notifyRequester: true,
    });

    expect(
      OrgCompleteWorkItemInputSchema.parse({
        itemId: "wi-1",
        expectedVersion: 4,
        summary: "auto_complete 任务完成",
      }),
    ).toMatchObject({
      itemId: "wi-1",
      expectedVersion: 4,
      summary: "auto_complete 任务完成",
    });
  });
});
