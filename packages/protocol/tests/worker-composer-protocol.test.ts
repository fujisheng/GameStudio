import { describe, expect, it } from "vitest";
import {
  DISPATCH_MESSAGE_MAX_ATTACHMENTS,
  ManualHandoffRequestSchema,
  SendWorkerMessageSchema,
  WorkerSessionSummarySchema,
  WorkerStreamEntrySchema,
  type DispatchAttachment,
} from "../src/index.js";

function makeSampleAttachment(id = "datt-001"): DispatchAttachment {
  return {
    id,
    projectId: "proj-1",
    messageId: null,
    name: "reference.png",
    mimeType: "image/png",
    sizeBytes: 2048,
    isImage: true,
    url: `/api/projects/proj-1/dispatch/attachments/${id}`,
    createdAt: 1_765_000_000_000,
  };
}

describe("Worker 会话输入框协议契约 (TDD)", () => {
  it("SendWorkerMessageSchema 支持 attachmentIds 去重、上限校验与纯图片发送", () => {
    const imageOnly = SendWorkerMessageSchema.parse({
      message: "   ",
      attachmentIds: ["datt-1", "datt-1", "  datt-2  "],
    });
    expect(imageOnly.message).toBe("");
    expect(imageOnly.attachmentIds).toEqual(["datt-1", "datt-2"]);

    const legacy = SendWorkerMessageSchema.parse({
      message: "继续修复测试",
    });
    expect(legacy.message).toBe("继续修复测试");
    expect(legacy.attachmentIds).toEqual([]);

    expect(
      SendWorkerMessageSchema.safeParse({
        message: "   ",
        attachmentIds: [],
        quotes: [],
      }).success,
    ).toBe(false);

    const tooMany = Array.from(
      { length: DISPATCH_MESSAGE_MAX_ATTACHMENTS + 1 },
      (_, idx) => `datt-${idx}`,
    );
    expect(
      SendWorkerMessageSchema.safeParse({
        message: "超过上限",
        attachmentIds: tooMany,
      }).success,
    ).toBe(false);
  });

  it("WorkerStreamEntrySchema 支持可选 attachments 字段", () => {
    const entry = WorkerStreamEntrySchema.parse({
      id: "wse-1",
      ticketId: "tkt-1",
      assignmentId: "asg-1",
      seq: 1,
      role: "user",
      kind: "user_prompt",
      subject: "human_reply",
      body: "请参照截图调整按钮圆角",
      attachments: [makeSampleAttachment("datt-a")],
      createdAt: 1_765_000_000_000,
      updatedAt: 1_765_000_000_000,
    });
    expect(entry.attachments).toHaveLength(1);
    expect(entry.attachments?.[0]?.id).toBe("datt-a");
  });

  it("WorkerSessionSummarySchema 与 ManualHandoffRequestSchema 支持 modelEffort", () => {
    const summary = WorkerSessionSummarySchema.parse({
      assignmentId: "asg-1",
      ticketId: "tkt-1",
      attemptNo: 1,
      role: "worker",
      roleLabel: "开发",
      taskTitle: "统一输入框",
      providerId: "codex",
      modelId: "gpt-5.4",
      modelEffort: "high",
      effectiveModelLabel: "gpt-5.4",
      status: "running",
      ticketStatus: "running",
      isActive: true,
      canSendMessage: true,
      createdAt: 1_765_000_000_000,
    });
    expect(summary.modelEffort).toBe("high");

    const handoff = ManualHandoffRequestSchema.parse({
      providerId: "codex",
      modelId: "gpt-5.4",
      modelEffort: "medium",
    });
    expect(handoff.modelEffort).toBe("medium");

    const handoffDefault = ManualHandoffRequestSchema.parse({
      providerId: "opencode2",
    });
    expect(handoffDefault.modelEffort).toBe("");
  });
});
