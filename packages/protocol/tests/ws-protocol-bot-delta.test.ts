import { describe, expect, it } from "vitest";
import { ServerToWebEventSchema } from "../src/index.js";

describe("ws-protocol: bot_turn.delta event", () => {
  it("parses text, status (typing|tool), and reset bot_turn.delta events", () => {
    const textEv = ServerToWebEventSchema.parse({
      type: "bot_turn.delta",
      projectId: "proj-1",
      memberId: "bot-dir",
      turnId: "bturn-1",
      threadId: "thread-home-1",
      seq: 0,
      kind: "text",
      textDelta: "你好，我正在",
      ts: 1_798_563_220_000,
    });
    expect(textEv.type).toBe("bot_turn.delta");

    const typingEv = ServerToWebEventSchema.parse({
      type: "bot_turn.delta",
      projectId: "proj-1",
      memberId: "bot-dir",
      turnId: "bturn-1",
      threadId: "thread-home-1",
      seq: 1,
      kind: "status",
      activityPhase: "typing",
      ts: 1_798_563_220_500,
    });
    expect(typingEv.type).toBe("bot_turn.delta");

    const toolEv = ServerToWebEventSchema.parse({
      type: "bot_turn.delta",
      projectId: "proj-1",
      memberId: "bot-dir",
      turnId: "bturn-1",
      threadId: null,
      seq: 2,
      kind: "status",
      activityPhase: "tool",
      toolLabel: "正在查阅…",
      ts: 1_798_563_222_000,
    });
    expect(toolEv.type).toBe("bot_turn.delta");

    const resetEv = ServerToWebEventSchema.parse({
      type: "bot_turn.delta",
      projectId: "proj-1",
      memberId: "bot-dir",
      turnId: "bturn-1",
      threadId: "thread-home-1",
      seq: 3,
      kind: "reset",
      ts: 1_798_563_222_500,
    });
    expect(resetEv.type).toBe("bot_turn.delta");
  });

  it("rejects textDelta > 4096 chars, missing turnId/seq, and negative seq", () => {
    const base = {
      type: "bot_turn.delta",
      projectId: "proj-1",
      memberId: "bot-dir",
      turnId: "bturn-1",
      threadId: "thread-home-1",
      seq: 0,
      kind: "text",
      ts: 1_798_563_220_000,
    };

    expect(
      ServerToWebEventSchema.safeParse({ ...base, textDelta: "a".repeat(4097) }).success,
    ).toBe(false);
    expect(
      ServerToWebEventSchema.safeParse({ ...base, textDelta: "a".repeat(4096) }).success,
    ).toBe(true);
    expect(ServerToWebEventSchema.safeParse({ ...base, seq: -1 }).success).toBe(false);

    const { turnId: _t, ...withoutTurnId } = base;
    expect(ServerToWebEventSchema.safeParse(withoutTurnId).success).toBe(false);

    const { seq: _s, ...withoutSeq } = base;
    expect(ServerToWebEventSchema.safeParse(withoutSeq).success).toBe(false);
  });
});
