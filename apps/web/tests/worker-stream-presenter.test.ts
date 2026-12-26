import { describe, expect, it } from "vitest";
import type { WorkerStreamEntry } from "@gamestudio/protocol";
import {
  computeWorkerSessionMetrics,
  DEFAULT_EXPANDED_PROCESS_TAIL,
  describeToolCall,
  extractThinkingPreview,
  formatLiveActivityHeadline,
  groupWorkerStreamBlocks,
  isTerminalWorkerJobStatus,
  sliceExpandedProcessEntries,
  upsertWorkerStreamEntry,
} from "../src/lib/worker-stream-presenter";

function makeEntry(overrides: Partial<WorkerStreamEntry>): WorkerStreamEntry {
  const now = 1_765_500_000_000;
  return {
    id: overrides.id ?? "wse-1",
    ticketId: "tkt-1",
    assignmentId: "asg-1",
    seq: overrides.seq ?? 1,
    role: overrides.role ?? "assistant",
    kind: overrides.kind ?? "assistant_message",
    subject: overrides.subject ?? "message",
    body: overrides.body ?? "",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("worker-stream-presenter (Orca-style collapsible event stream)", () => {
  it("humanizes tool categories, strips worktree paths, unwraps MCP JSON output, and formats durations", () => {
    const readEntry = makeEntry({
      kind: "tool_call",
      toolCallId: "tc-1",
      toolTitle: "read_file",
      toolKind: "read",
      toolStatus: "completed",
      toolInputSummary:
        "/Volumes/FData/GameStudio/.gamestudio/worktrees/06ae009c-worker-worker/apps/web/src/App.tsx",
      toolDurationMs: 1240,
      toolOutputPreview: JSON.stringify({
        content: [{ type: "text", text: "Showing lines 1-31 of 31\nexport function App() {}" }],
      }),
    });
    const desc = describeToolCall(readEntry);
    expect(desc.category).toBe("read");
    expect(desc.verb).toBe("读取");
    expect(desc.target).toBe("apps/web/src/App.tsx");
    expect(desc.durationLabel).toBe("1.2s");
    expect(desc.cleanedOutput).toContain("Showing lines 1-31");
    expect(desc.cleanedOutput).not.toContain('{"content"');

    const cmdEntry = makeEntry({
      kind: "tool_call",
      toolCallId: "tc-2",
      toolTitle: "run_command",
      toolKind: "execute",
      toolStatus: "running",
      toolInputSummary: "npm run typecheck",
    });
    const cmdDesc = describeToolCall(cmdEntry);
    expect(cmdDesc.category).toBe("execute");
    expect(cmdDesc.verb).toBe("执行");
    expect(cmdDesc.target).toBe("npm run typecheck");

    const mcpEntry = makeEntry({
      kind: "tool_call",
      toolCallId: "tc-3",
      toolTitle: "mcp_gs-worker_worker_report",
      toolKind: "other",
      toolStatus: "completed",
      toolInputSummary: "state=progress",
    });
    const mcpDesc = describeToolCall(mcpEntry);
    expect(mcpDesc.category).toBe("collab");
    expect(mcpDesc.verb).toBe("汇报");
  });

  it("extracts concise live thinking previews from streaming or completed reasoning", () => {
    expect(
      extractThinkingPreview("先检查协议层导出结构。\n再确认 WorkerLiveChatPanel 的换行节奏。", true),
    ).toBe("再确认 WorkerLiveChatPanel 的换行节奏。");
    expect(
      extractThinkingPreview("First line of `analysis`.\nSecond detailed paragraph.", false),
    ).toBe("First line of analysis.");
  });

  it("merges alternating thinking and tool_call runs into a single collapsible process_run while surfacing running and failed steps", () => {
    const entries: WorkerStreamEntry[] = [
      makeEntry({ id: "origin", seq: 1, role: "user", kind: "user_prompt", subject: "origin", body: "任务描述" }),
      makeEntry({ id: "th-1", seq: 2, kind: "thinking", subject: "thought", body: "先定位状态文件。" }),
      makeEntry({
        id: "t1",
        seq: 3,
        kind: "tool_call",
        toolCallId: "tc-a",
        toolTitle: "read_file",
        toolKind: "read",
        toolStatus: "completed",
        toolInputSummary: "src/a.ts",
        toolDurationMs: 400,
      }),
      makeEntry({ id: "th-2", seq: 4, kind: "thinking", subject: "thought", body: "再检索调用方。" }),
      makeEntry({
        id: "t2",
        seq: 5,
        kind: "tool_call",
        toolCallId: "tc-b",
        toolTitle: "batch_search",
        toolKind: "search",
        toolStatus: "completed",
        toolInputSummary: "WorkerLiveChat",
        toolDurationMs: 600,
      }),
      makeEntry({
        id: "t-fail",
        seq: 6,
        kind: "tool_call",
        toolCallId: "tc-fail",
        toolTitle: "run_command",
        toolKind: "execute",
        toolStatus: "failed",
        toolInputSummary: "npm run typecheck",
        toolDurationMs: 800,
      }),
      makeEntry({
        id: "t3",
        seq: 7,
        kind: "tool_call",
        toolCallId: "tc-c",
        toolTitle: "edit_file",
        toolKind: "edit",
        toolStatus: "running",
        toolInputSummary: "src/b.ts",
      }),
      makeEntry({
        id: "th-live",
        seq: 8,
        kind: "thinking",
        subject: "thought",
        body: "准备验证最终改动。",
        streaming: true,
      }),
      makeEntry({ id: "m1", seq: 9, kind: "assistant_message", body: "已定位问题并开始修改。" }),
      makeEntry({
        id: "t4",
        seq: 10,
        kind: "tool_call",
        toolCallId: "tc-d",
        toolTitle: "edit src/combat.ts",
        toolKind: "edit",
        toolStatus: "completed",
        toolDurationMs: 320,
      }),
      makeEntry({ id: "m2", seq: 11, kind: "assistant_message", body: "完成修改。" }),
      makeEntry({ id: "th-only", seq: 12, kind: "thinking", subject: "thought", body: "复核边界情况。" }),
    ];

    const blocks = groupWorkerStreamBlocks(entries);
    expect(blocks.map((b) => b.type)).toEqual([
      "origin_prompt",
      "process_run",
      "assistant_message",
      "process_run",
      "assistant_message",
      "process_run",
    ]);

    const groupedRun = blocks[1];
    expect(groupedRun?.type).toBe("process_run");
    if (groupedRun?.type === "process_run") {
      expect(groupedRun.presentation).toBe("grouped");
      expect(groupedRun.entries).toHaveLength(7);
      expect(groupedRun.priorEntries.map((e) => e.id)).toEqual(["th-1", "t1", "th-2", "t2"]);
      expect(groupedRun.failedEntries.map((e) => e.toolCallId)).toEqual(["tc-fail"]);
      expect(groupedRun.runningEntries.map((e) => e.toolCallId)).toEqual(["tc-c"]);
      expect(groupedRun.liveThinkingEntry?.id).toBe("th-live");
      expect(groupedRun.summary.toolCount).toBe(4);
      expect(groupedRun.summary.thinkingCount).toBe(3);
      expect(groupedRun.summary.completedCount).toBe(2);
      expect(groupedRun.summary.failedCount).toBe(1);
      expect(groupedRun.summary.runningCount).toBe(1);
      expect(groupedRun.summary.totalDurationMs).toBe(1800);
      expect(groupedRun.summary.durationLabel).toBe("1.8s");
      expect(groupedRun.summary.hasIssues).toBe(true);
      expect(groupedRun.summary.isLive).toBe(true);
      expect(groupedRun.summary.headline).toBe("已执行 4 步过程");
      expect(groupedRun.summary.detailLine).toContain("读取 1");
      expect(groupedRun.summary.detailLine).toContain("思考 3");
      expect(groupedRun.summary.detailLine).toContain("1 项失败");
    }

    const singleToolRun = blocks[3];
    expect(singleToolRun?.type).toBe("process_run");
    if (singleToolRun?.type === "process_run") {
      expect(singleToolRun.presentation).toBe("single_tool");
      expect(singleToolRun.summary.headline).toBe("编辑 src/combat.ts");
    }

    const singleThoughtRun = blocks[5];
    expect(singleThoughtRun?.type).toBe("process_run");
    if (singleThoughtRun?.type === "process_run") {
      expect(singleThoughtRun.presentation).toBe("single_thinking");
      expect(singleThoughtRun.summary.headline).toBe("思考过程");
    }
  });

  it("formats crisp grouped headlines for single-tool + thought, multi-step completed runs, and live-only runs", () => {
    const singleToolWithThought = groupWorkerStreamBlocks([
      makeEntry({ id: "th-1", seq: 1, kind: "thinking", body: "分析顿帧" }),
      makeEntry({
        id: "tc-1",
        seq: 2,
        kind: "tool_call",
        toolCallId: "tc-1",
        toolTitle: "edit src/combat.ts",
        toolKind: "edit",
        toolStatus: "completed",
      }),
    ]);
    expect(singleToolWithThought[0]?.type).toBe("process_run");
    if (singleToolWithThought[0]?.type === "process_run") {
      expect(singleToolWithThought[0].presentation).toBe("grouped");
      expect(singleToolWithThought[0].summary.headline).toBe("思考并编辑 src/combat.ts");
    }

    const zhVerbToolWithThought = groupWorkerStreamBlocks([
      makeEntry({ id: "th-zh", seq: 1, kind: "thinking", body: "定位波次脚本" }),
      makeEntry({
        id: "tc-zh",
        seq: 2,
        kind: "tool_call",
        toolCallId: "tc-zh",
        toolTitle: "编辑 Assets/Scripts/Wave.cs",
        toolKind: "edit",
        toolStatus: "completed",
      }),
    ]);
    if (zhVerbToolWithThought[0]?.type === "process_run") {
      expect(zhVerbToolWithThought[0].summary.headline).toBe(
        "思考并编辑 Assets/Scripts/Wave.cs",
      );
    }

    const completedBatch = groupWorkerStreamBlocks([
      makeEntry({ id: "th-1", seq: 1, kind: "thinking", body: "步骤1" }),
      makeEntry({
        id: "tc-1",
        seq: 2,
        kind: "tool_call",
        toolTitle: "read_file",
        toolKind: "read",
        toolStatus: "completed",
      }),
      makeEntry({
        id: "tc-2",
        seq: 3,
        kind: "tool_call",
        toolTitle: "edit_file",
        toolKind: "edit",
        toolStatus: "completed",
      }),
    ]);
    if (completedBatch[0]?.type === "process_run") {
      expect(completedBatch[0].summary.headline).toBe("已完成 3 步过程");
      expect(completedBatch[0].summary.isLive).toBe(false);
    }

    const liveOnly = groupWorkerStreamBlocks([
      makeEntry({
        id: "tc-run",
        seq: 1,
        kind: "tool_call",
        toolTitle: "run_command",
        toolKind: "execute",
        toolStatus: "running",
        toolInputSummary: "npm test",
      }),
    ]);
    if (liveOnly[0]?.type === "process_run") {
      expect(liveOnly[0].presentation).toBe("live_only");
      expect(liveOnly[0].priorEntries).toHaveLength(0);
    }
  });

  it("slices long expanded process runs progressively while keeping earlier failed/running steps visible", () => {
    const entries: WorkerStreamEntry[] = Array.from({ length: 18 }, (_, i) =>
      makeEntry({
        id: `step-${i + 1}`,
        seq: i + 1,
        kind: i % 3 === 0 ? "thinking" : "tool_call",
        toolCallId: i % 3 === 0 ? undefined : `tc-${i + 1}`,
        toolTitle: "read_file",
        toolKind: "read",
        toolStatus: i === 1 ? "failed" : "completed",
        body: `step ${i + 1}`,
      }),
    );

    expect(DEFAULT_EXPANDED_PROCESS_TAIL).toBe(12);
    const sliced = sliceExpandedProcessEntries(entries, false, 12);
    expect(sliced.hiddenEarlierCount).toBe(5);
    expect(sliced.visibleEntries).toHaveLength(13);
    expect(sliced.visibleEntries[0]?.id).toBe("step-2"); // failed earlier step kept visible
    expect(sliced.visibleEntries[1]?.id).toBe("step-7");
    expect(sliced.visibleEntries[sliced.visibleEntries.length - 1]?.id).toBe("step-18");

    const full = sliceExpandedProcessEntries(entries, true, 12);
    expect(full.hiddenEarlierCount).toBe(0);
    expect(full.visibleEntries).toHaveLength(18);
  });

  it("computes session summary metrics including tool counts, thought counts, failures, and plan checklist progress", () => {
    const entries: WorkerStreamEntry[] = [
      makeEntry({ id: "th-1", seq: 1, kind: "thinking", body: "a" }),
      makeEntry({ id: "tc-1", seq: 2, kind: "tool_call", toolStatus: "completed" }),
      makeEntry({ id: "tc-2", seq: 3, kind: "tool_call", toolStatus: "failed" }),
      makeEntry({
        id: "plan-1",
        seq: 4,
        kind: "progress_report",
        subject: "plan",
        body: "- [x] 路径导航\n- [x] 过程折叠\n- [ ] 截图验收",
      }),
    ];

    const metrics = computeWorkerSessionMetrics(entries, {
      phase: "tool_running",
      currentToolTitle: "npm test",
      lastEventAt: 1,
      phaseStartedAt: 1,
      toolCallCount: 5,
      consecutiveFailureStreak: 0,
    });
    expect(metrics).toEqual({
      totalToolCalls: 5,
      totalThoughts: 1,
      failedToolCalls: 1,
      planProgress: { done: 2, total: 3 },
    });
  });

  it("formats readable liveActivity headlines", () => {
    expect(
      formatLiveActivityHeadline({
        phase: "tool_running",
        currentToolTitle: "read_file App.tsx",
        lastEventAt: 1,
        phaseStartedAt: 1,
        toolCallCount: 3,
        consecutiveFailureStreak: 0,
      }),
    ).toContain("App.tsx");
    expect(
      formatLiveActivityHeadline({
        phase: "thinking",
        currentToolTitle: null,
        lastEventAt: 1,
        phaseStartedAt: 1,
        toolCallCount: 0,
        consecutiveFailureStreak: 0,
      }),
    ).toBe("模型思考中");
  });

  it("preserves monotonic deliveryStatus when a stale HTTP queued response arrives after WS delivered/read", () => {
    const wsDelivered = makeEntry({
      id: "wse-msg-1",
      seq: 7,
      role: "user",
      kind: "user_prompt",
      subject: "human_reply",
      body: "请把顿帧改为 45ms",
      deliveryStatus: "delivered",
      updatedAt: 2_000,
    });
    const staleHttpQueued = makeEntry({
      id: "wse-msg-1",
      seq: 7,
      role: "user",
      kind: "user_prompt",
      subject: "human_reply",
      body: "请把顿帧改为 45ms",
      deliveryStatus: "queued",
      updatedAt: 1_000,
    });
    const mergedAfterDelivered = upsertWorkerStreamEntry(
      [wsDelivered],
      staleHttpQueued,
    );
    expect(mergedAfterDelivered).toHaveLength(1);
    expect(mergedAfterDelivered[0]?.deliveryStatus).toBe("delivered");
    expect(mergedAfterDelivered[0]?.updatedAt).toBe(2_000);

    const wsRead = makeEntry({
      ...wsDelivered,
      deliveryStatus: "read",
      updatedAt: 3_000,
    });
    const afterRead = upsertWorkerStreamEntry(mergedAfterDelivered, wsRead);
    const afterLaterStale = upsertWorkerStreamEntry(afterRead, staleHttpQueued);
    expect(afterLaterStale[0]?.deliveryStatus).toBe("read");
    expect(afterLaterStale[0]?.updatedAt).toBe(3_000);
  });

  it("settles lingering running tool calls and clears live states when jobStatus is terminal", () => {
    expect(isTerminalWorkerJobStatus("done")).toBe(true);
    expect(isTerminalWorkerJobStatus("failed")).toBe(true);
    expect(isTerminalWorkerJobStatus("stopped")).toBe(true);
    expect(isTerminalWorkerJobStatus("running")).toBe(false);

    const entries: WorkerStreamEntry[] = [
      makeEntry({
        id: "th-live",
        seq: 1,
        kind: "thinking",
        body: "收尾汇报检查",
        streaming: true,
      }),
      makeEntry({
        id: "t-exec",
        seq: 2,
        kind: "tool_call",
        toolCallId: "tc-exec",
        toolTitle: "run_command",
        toolKind: "execute",
        toolStatus: "running",
        toolInputSummary: "npm test",
      }),
      makeEntry({
        id: "t-report",
        seq: 3,
        kind: "tool_call",
        toolCallId: "tc-report",
        toolTitle: "mcp_gs-worker_worker_report",
        toolKind: "other",
        toolStatus: "running",
        toolInputSummary: "已完成 Android 打包",
      }),
    ];

    const doneBlocks = groupWorkerStreamBlocks(entries, { jobStatus: "done" });
    expect(doneBlocks).toHaveLength(1);
    const doneRun = doneBlocks[0]!;
    expect(doneRun.type).toBe("process_run");
    if (doneRun.type === "process_run") {
      expect(doneRun.summary.isLive).toBe(false);
      expect(doneRun.summary.runningCount).toBe(0);
      expect(doneRun.summary.completedCount).toBe(2);
      expect(doneRun.runningEntries).toHaveLength(0);
      expect(doneRun.liveThinkingEntry).toBeNull();
      expect(doneRun.summary.headline).toBe("已完成 3 步过程");
      expect(describeToolCall(doneRun.entries[2]!, { jobStatus: "done" }).status).toBe("completed");
    }

    const failedBlocks = groupWorkerStreamBlocks(entries, { jobStatus: "failed" });
    const failedRun = failedBlocks[0]!;
    if (failedRun.type === "process_run") {
      expect(failedRun.summary.isLive).toBe(false);
      expect(failedRun.summary.runningCount).toBe(0);
      expect(failedRun.summary.failedCount).toBe(1);
      expect(failedRun.summary.completedCount).toBe(1);
      expect(describeToolCall(failedRun.entries[1]!, { jobStatus: "failed" }).status).toBe("failed");
      expect(describeToolCall(failedRun.entries[2]!, { jobStatus: "failed" }).status).toBe("completed");
    }

    const runningBlocks = groupWorkerStreamBlocks(entries, { jobStatus: "running" });
    const runningRun = runningBlocks[0]!;
    if (runningRun.type === "process_run") {
      expect(runningRun.summary.isLive).toBe(true);
      expect(runningRun.summary.runningCount).toBe(2);
    }
  });
});
