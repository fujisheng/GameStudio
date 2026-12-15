import { describe, expect, it } from "vitest";
import {
  canTransitionTask,
  assertTaskTransition,
  TASK_TRANSITIONS,
  TaskStatusSchema,
  TaskTokenPayloadSchema,
  ServerToRunnerMessageSchema,
  RunnerToServerMessageSchema,
  ServerToWebEventSchema,
  McpToolInputSchemas,
  McpToolOutputSchemas,
  McpToolNameSchema,
  ProjectExecutionTraceSchema,
  ExecutionTraceNodeSchema,
  ExecutionTraceEdgeSchema,
  ExecutionTraceStepSchema,
  ResolveDispatchDecisionSchema,
  normalizeDispatchDecisionReply,
} from "../src/index.js";

describe("@gamestudio/protocol", () => {
  it("enforces valid task status transitions and rejects illegal jumps", () => {
    expect(TaskStatusSchema.options).toHaveLength(9);
    expect(Object.keys(TASK_TRANSITIONS)).toHaveLength(9);
    expect(canTransitionTask("ready", "queued")).toBe(true);
    expect(canTransitionTask("in_review", "in_progress")).toBe(true);
    expect(canTransitionTask("done", "in_progress")).toBe(false);
    expect(canTransitionTask("cancelled", "ready")).toBe(false);
    expect(() => assertTaskTransition("backlog", "done")).toThrow(/illegal/i);
    expect(() => assertTaskTransition("ready", "queued")).not.toThrow();
  });

  it("validates discriminated WS runner protocol frames", () => {
    const tokenPayload = TaskTokenPayloadSchema.parse({
      projectId: "p1",
      taskId: "t1",
      runId: "11111111-1111-4111-8111-111111111111",
      memberId: "m1",
      roleProfileId: "rp1",
      exp: Math.floor(Date.now() / 1000) + 3600,
    });
    expect(tokenPayload.taskId).toBe("t1");

    const start = ServerToRunnerMessageSchema.parse({
      type: "run.start",
      runId: "11111111-1111-4111-8111-111111111111",
      taskToken: "tok",
      projectId: "p1",
      taskId: "t1",
      agentId: "claude",
      localPath: "/Volumes/FData/FrostTD",
      workspaceMode: "shared_locked",
      briefMd: "# Brief",
      skills: [],
    });
    expect(start.type).toBe("run.start");

    const delta = RunnerToServerMessageSchema.parse({
      type: "transcript.delta",
      runId: "11111111-1111-4111-8111-111111111111",
      seq: 1,
      eventKind: "assistant_delta",
      text: "hello",
      ts: Date.now(),
    });
    expect(delta.seq).toBe(1);

    const webEv = ServerToWebEventSchema.parse({
      type: "task.updated",
      projectId: "p1",
      taskId: "t1",
      status: "in_progress",
      progressPct: 50,
      ts: Date.now(),
    });
    expect(webEv.type).toBe("task.updated");
  });

  it("exposes exact 13 MCP tool schemas with optional runId and gate onApprove", () => {
    expect(McpToolNameSchema.options).toHaveLength(13);
    expect(Object.keys(McpToolInputSchemas).sort()).toEqual(
      [...McpToolNameSchema.options].sort()
    );
    expect(Object.keys(McpToolOutputSchemas).sort()).toEqual(
      [...McpToolNameSchema.options].sort()
    );

    const gateInput = McpToolInputSchemas.studio_request_gate.parse({
      gateType: "interactive_review",
      onApprove: "resume_task",
      title: "bbox confirm",
      summaryMd: "confirm rects",
      artifactIds: ["a1"],
    });
    expect(gateInput.onApprove).toBe("resume_task");
    expect(() =>
      McpToolInputSchemas.studio_acquire_lock.parse({
        scope: "project",
        resourceName: "unity-editor",
        inlineWaitSec: 31,
      })
    ).toThrow();
  });

  it("validates ProjectExecutionTrace schema and rejects invalid node/modelSource", () => {
    const now = Date.now();
    const node = ExecutionTraceNodeSchema.parse({
      id: "worker:job-1",
      kind: "worker",
      label: "技术 · 实现战斗系统",
      roleLabel: "技术",
      jobId: "job-1",
      taskTitle: "实现战斗系统",
      agentId: "antigravity",
      modelId: "claude-sonnet-4",
      effectiveModelLabel: "claude-sonnet-4",
      modelTier: "t2",
      modelSource: "tier_config",
      worktreeMode: "current",
      status: "running",
      attemptNo: 1,
      dependsOnJobIds: [],
      startedAt: now - 1000,
      finishedAt: null,
      durationMs: null,
      deliverablesCount: 0,
      costUsd: 0,
    });
    expect(node.kind).toBe("worker");

    const edge = ExecutionTraceEdgeSchema.parse({
      id: "edge-1",
      fromNodeId: "coordinator",
      toNodeId: "worker:job-1",
      kind: "dispatch",
      label: "派发任务",
      count: 1,
      status: "active",
      latestSummary: "已派单给技术子代理",
      latestTimestamp: now,
    });
    expect(edge.kind).toBe("dispatch");

    const step = ExecutionTraceStepSchema.parse({
      id: "step-1",
      seq: 1,
      timestamp: now,
      kind: "worker_started",
      source: "persisted",
      capsuleMessageId: "cap-1",
      jobId: "job-1",
      fromNodeId: "coordinator",
      toNodeId: "worker:job-1",
      actorRole: "总控",
      agentId: "antigravity",
      modelId: "claude-sonnet-4",
      effectiveModelLabel: "claude-sonnet-4",
      modelTier: "t2",
      title: "启动技术子代理",
      detailMd: "使用 antigravity / claude-sonnet-4",
      status: "running",
    });
    expect(step.seq).toBe(1);

    const trace = ProjectExecutionTraceSchema.parse({
      projectId: "proj-1",
      selectedBatchId: "cap-1",
      coordinator: {
        agentId: "opencode2",
        modelId: "gpt-4.1",
        effectiveModelLabel: "gpt-4.1",
        modelSource: "studio_setting",
        status: "working",
      },
      batches: [
        {
          id: "cap-1",
          title: "实现战斗系统",
          createdAt: now - 2000,
          totalJobs: 1,
          doneJobs: 0,
          failedJobs: 0,
          activeJobs: 1,
          dispatcherAgent: "opencode2",
          dispatcherModelLabel: "gpt-4.1",
        },
      ],
      nodes: [
        {
          id: "user",
          kind: "user",
          label: "创作者",
          roleLabel: "创作者",
          jobId: null,
          taskTitle: null,
          agentId: "human",
          modelId: null,
          effectiveModelLabel: "人类指令",
          modelTier: null,
          modelSource: "executor_default",
          worktreeMode: null,
          status: "active",
          attemptNo: null,
          dependsOnJobIds: [],
          startedAt: null,
          finishedAt: null,
          durationMs: null,
          deliverablesCount: 0,
          costUsd: 0,
        },
        {
          id: "coordinator",
          kind: "coordinator",
          label: "主代理 · 总控",
          roleLabel: "总控",
          jobId: null,
          taskTitle: null,
          agentId: "opencode2",
          modelId: "gpt-4.1",
          effectiveModelLabel: "gpt-4.1",
          modelTier: null,
          modelSource: "studio_setting",
          worktreeMode: null,
          status: "working",
          attemptNo: null,
          dependsOnJobIds: [],
          startedAt: null,
          finishedAt: null,
          durationMs: null,
          deliverablesCount: 0,
          costUsd: 0,
        },
        node,
      ],
      edges: [edge],
      steps: [step],
    });
    expect(trace.batches).toHaveLength(1);

    expect(() =>
      ExecutionTraceNodeSchema.parse({
        ...node,
        kind: "invalid_kind",
      })
    ).toThrow();
    expect(() =>
      ExecutionTraceNodeSchema.parse({
        ...node,
        modelSource: "magic_guess",
      })
    ).toThrow();
  });

  it("validates and normalizes dispatch decision replies (freeText, choice, hybrid, empty)", () => {
    expect(
      ResolveDispatchDecisionSchema.parse({ freeText: "  octocat-dev  " }),
    ).toEqual({ freeText: "octocat-dev" });

    expect(
      ResolveDispatchDecisionSchema.parse({
        choice: "仅公开收藏",
        freeText: "octocat-dev",
      }),
    ).toEqual({ choice: "仅公开收藏", freeText: "octocat-dev" });

    expect(
      ResolveDispatchDecisionSchema.parse({
        choice: "偏快节奏",
        customNote: "3 回合分胜负",
      }),
    ).toEqual({ choice: "偏快节奏", customNote: "3 回合分胜负" });

    expect(() => ResolveDispatchDecisionSchema.parse({})).toThrow();
    expect(() =>
      ResolveDispatchDecisionSchema.parse({ choice: "   ", freeText: "   " }),
    ).toThrow();

    expect(normalizeDispatchDecisionReply({ freeText: "octocat-dev" })).toEqual({
      choice: undefined,
      freeText: "octocat-dev",
      summary: "octocat-dev",
    });
    expect(
      normalizeDispatchDecisionReply({
        choice: "仅公开收藏",
        freeText: "octocat-dev",
      }),
    ).toEqual({
      choice: "仅公开收藏",
      freeText: "octocat-dev",
      summary: "仅公开收藏（octocat-dev）",
    });
  });
});
