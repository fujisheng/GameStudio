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
});
