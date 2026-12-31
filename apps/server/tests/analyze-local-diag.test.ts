import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { LocalDiagnosticLogger } from "../src/diagnostics/index.js";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(TEST_DIR, "../../..");
const ANALYZER_SCRIPT = path.join(REPO_ROOT, "scripts/analyze-local-diag.mjs");

const tempDirs: string[] = [];

function makeTempDir(prefix = "gs-analyze-diag-"): string {
  const configuredBase =
    process.env.TMPDIR && process.env.TMPDIR.trim().length > 0
      ? process.env.TMPDIR.trim()
      : "/Volumes/FData/MacStorage/Temporary/gamestudio";
  const base = fs.existsSync(configuredBase) ? configuredBase : os.tmpdir();
  fs.mkdirSync(base, { recursive: true });
  const dir = fs.mkdtempSync(path.join(base, prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

function seedMultiTurnFixture(logsDir: string): void {
  let ms = Date.parse("2027-04-01T08:00:00.000Z");
  const tick = (deltaMs: number) => {
    ms += deltaMs;
    return new Date(ms);
  };
  const logger = new LocalDiagnosticLogger({
    mode: "dev",
    logsDir,
    now: () => new Date(ms),
  });

  const traceId = "trc_demo_101";

  logger.logInfo({
    domain: "routing",
    event: "routing.selected",
    traceId,
    workItemId: "wi-101",
    message: "Selected coordinator and coding worker",
    payload: { route: "coding_worker", model: "claude-sonnet" },
  });

  tick(10);
  logger.logInfo({
    domain: "work_item",
    event: "work_item.created",
    traceId,
    workItemId: "wi-101",
    payload: { status: "todo", title: "Fix inventory sync" },
  });

  tick(20);
  const turn1Span = logger.startSpan({
    domain: "orchestrator",
    event: "turn.start",
    level: "info",
    traceId,
    workItemId: "wi-101",
    turnId: "turn-1",
    memberId: "coordinator",
    emitStart: true,
  });

  tick(15);
  logger.logDebug({
    domain: "orchestrator",
    event: "turn.tool_call",
    traceId,
    parentSpanId: turn1Span.spanId,
    workItemId: "wi-101",
    turnId: "turn-1",
    durationMs: 42,
    payload: { toolName: "coord_route", status: "ok" },
  });

  tick(50);
  logger.logError({
    domain: "orchestrator",
    event: "turn.tool_call",
    traceId,
    parentSpanId: turn1Span.spanId,
    workItemId: "wi-101",
    turnId: "turn-1",
    durationMs: 18,
    error: new Error("reply channel busy"),
    payload: { toolName: "coord_reply", status: "error" },
  });

  tick(20);
  logger.logInfo({
    domain: "tokens",
    event: "tokens.usage",
    traceId,
    parentSpanId: turn1Span.spanId,
    workItemId: "wi-101",
    turnId: "turn-1",
    memberId: "coordinator",
    tokens: { input: 1000, output: 200, cached: 300, total: 1500, costUsd: 0.012 },
    payload: { layer: "orchestrator" },
  });

  tick(15);
  turn1Span.end({ message: "turn 1 completed" });

  tick(10);
  logger.logInfo({
    domain: "work_item",
    event: "work_item.status_changed",
    traceId,
    workItemId: "wi-101",
    payload: { from: "todo", to: "in_progress" },
  });

  tick(10);
  const workerSpan = logger.startSpan({
    domain: "worker",
    event: "worker.workspace_setup",
    level: "info",
    traceId,
    parentSpanId: turn1Span.spanId,
    workItemId: "wi-101",
    turnId: "turn-w1",
    memberId: "worker-dev-1",
    payload: { mode: "full_worktree" },
  });

  tick(30);
  logger.logDebug({
    domain: "worker",
    event: "worker.tools_injected",
    traceId,
    parentSpanId: workerSpan.spanId,
    workItemId: "wi-101",
    turnId: "turn-w1",
    memberId: "worker-dev-1",
    payload: { tools: ["read_file", "edit_file", "run_command", "batch_search"] },
  });

  tick(15);
  logger.logDebug({
    domain: "worker",
    event: "worker.tool_call",
    traceId,
    parentSpanId: workerSpan.spanId,
    workItemId: "wi-101",
    turnId: "turn-w1",
    memberId: "worker-dev-1",
    durationMs: 15,
    payload: { toolName: "read_file", status: "ok" },
  });

  tick(20);
  logger.logError({
    domain: "worker",
    event: "worker.tool_call",
    traceId,
    parentSpanId: workerSpan.spanId,
    workItemId: "wi-101",
    turnId: "turn-w1",
    memberId: "worker-dev-1",
    durationMs: 500,
    error: new Error("vitest exited 1"),
    payload: { toolName: "run_command", status: "error", retryCount: 1, attempt: 1 },
  });

  tick(520);
  logger.logDebug({
    domain: "worker",
    event: "worker.tool_call",
    traceId,
    parentSpanId: workerSpan.spanId,
    workItemId: "wi-101",
    turnId: "turn-w1",
    memberId: "worker-dev-1",
    durationMs: 420,
    payload: { toolName: "run_command", status: "ok", attempt: 2 },
  });

  tick(420);
  logger.logInfo({
    domain: "tokens",
    event: "tokens.usage",
    traceId,
    parentSpanId: workerSpan.spanId,
    workItemId: "wi-101",
    turnId: "turn-w1",
    memberId: "worker-dev-1",
    tokens: { input: 4000, output: 800, cached: 1200, total: 6000, costUsd: 0.048 },
    payload: { layer: "worker" },
  });

  tick(10);
  logger.logInfo({
    domain: "worker",
    event: "worker.merged",
    traceId,
    parentSpanId: workerSpan.spanId,
    workItemId: "wi-101",
    turnId: "turn-w1",
    memberId: "worker-dev-1",
    payload: { branch: "feat/inventory-sync" },
  });
  workerSpan.end({ message: "worker finished" });

  tick(10);
  logger.logInfo({
    domain: "work_item",
    event: "work_item.status_changed",
    traceId,
    workItemId: "wi-101",
    payload: { from: "in_progress", to: "done" },
  });

  // Intentional backward transition anomaly
  tick(10);
  logger.logWarn({
    domain: "work_item",
    event: "work_item.status_changed",
    traceId,
    workItemId: "wi-101",
    payload: { from: "done", to: "in_progress" },
  });

  tick(20);
  logger.logWarn({
    domain: "orchestrator",
    event: "turn.debrief_dropped",
    traceId,
    workItemId: "wi-101",
    turnId: "turn-2",
    payload: { reason: "session_closed" },
  });

  tick(15);
  logger.logInfo({
    domain: "orchestrator",
    event: "turn.debrief_delivery",
    traceId,
    workItemId: "wi-101",
    turnId: "turn-2",
    payload: { delivered: true, channel: "inbox" },
  });

  tick(10);
  logger.logInfo({
    domain: "tokens",
    event: "tokens.usage",
    traceId,
    workItemId: "wi-101",
    turnId: "turn-2",
    memberId: "coordinator",
    tokens: { input: 500, output: 100, cached: 100, total: 700, costUsd: 0.006 },
    payload: { layer: "orchestrator" },
  });

  // Unrelated work item that must be excluded when filtering wi-101 / trc_demo_101
  logger.logInfo({
    domain: "tokens",
    event: "tokens.usage",
    traceId: "trc_other_999",
    workItemId: "wi-999",
    turnId: "turn-other",
    tokens: { input: 9999, output: 9999, cached: 0, total: 19998, costUsd: 9.99 },
    payload: { layer: "worker" },
  });

  // Move main file to rotated shard .1.ndjson and add an error-*.ndjson + malformed line
  const activeFile = path.join(logsDir, "diag-2027-04-01.ndjson");
  const rotatedShard = path.join(logsDir, "diag-2027-04-01.1.ndjson");
  fs.renameSync(activeFile, rotatedShard);
  fs.writeFileSync(activeFile, "{not-valid-json\n", "utf8");
  fs.writeFileSync(
    path.join(logsDir, "error-2027-04-01.ndjson"),
    `${JSON.stringify({
      ts: "2027-04-01T08:05:00.000Z",
      level: "error",
      domain: "system",
      event: "auth.rejected",
      traceId,
      spanId: "spn_err_extra",
      workItemId: "wi-101",
      message: "transient token expired",
    })}\n`,
    "utf8",
  );
}

describe("scripts/analyze-local-diag.mjs — end-to-end local diagnostic analysis", () => {
  it("analyzes rotated shards, error logs, causal waterfall, orchestrator/worker tools, lifecycle anomaly, and token costs in --json mode", () => {
    const logsDir = makeTempDir("gs-cli-json-");
    seedMultiTurnFixture(logsDir);

    const stdout = execFileSync(
      process.execPath,
      [ANALYZER_SCRIPT, "--dir", logsDir, "--work-item", "wi-101", "--json"],
      { encoding: "utf8" },
    );
    const report = JSON.parse(stdout) as Record<string, any>;

    expect(report.meta.malformedLines).toBe(1);
    expect(report.meta.matchedEntries).toBeGreaterThan(15);

    // 1. Waterfall causal tree
    expect(report.waterfall.traces).toHaveLength(1);
    expect(report.waterfall.traces[0].traceId).toBe("trc_demo_101");
    expect(report.waterfall.traces[0].roots.length).toBeGreaterThan(0);
    const turnRoot = report.waterfall.traces[0].roots.find(
      (node: any) => node.event === "turn.start",
    );
    expect(turnRoot).toBeDefined();
    expect(turnRoot.durationMs).toBeGreaterThan(0);
    expect(turnRoot.children.some((c: any) => c.event === "turn.tool_call")).toBe(true);
    expect(turnRoot.children.some((c: any) => c.event === "worker.workspace_setup")).toBe(true);

    // 2. Orchestrator audit
    expect(report.orchestratorAudit.toolCalls).toHaveLength(2);
    const coordRoute = report.orchestratorAudit.toolCalls.find(
      (t: any) => t.toolName === "coord_route",
    );
    const coordReply = report.orchestratorAudit.toolCalls.find(
      (t: any) => t.toolName === "coord_reply",
    );
    expect(coordRoute).toMatchObject({ count: 1, errorCount: 0, failureRate: 0, avgDurationMs: 42 });
    expect(coordReply).toMatchObject({ count: 1, errorCount: 1, failureRate: 1, avgDurationMs: 18 });
    expect(report.orchestratorAudit.debrief.deliveredCount).toBe(1);
    expect(report.orchestratorAudit.debrief.droppedCount).toBe(1);
    expect(report.orchestratorAudit.debrief.dropReasons).toEqual({ session_closed: 1 });

    // 3. Worker audit
    expect(report.workerAudit.injectedToolsUnion).toEqual([
      "batch_search",
      "edit_file",
      "read_file",
      "run_command",
    ]);
    const runCmd = report.workerAudit.toolCalls.find((t: any) => t.toolName === "run_command");
    expect(runCmd).toMatchObject({
      count: 2,
      errorCount: 1,
      retryCount: 1,
      failureRate: 0.5,
      maxDurationMs: 500,
    });
    expect(report.workerAudit.hotspots[0].toolName).toBe("run_command");
    expect(report.workerAudit.merges).toHaveLength(1);

    // 4. Work item lifecycle & anomaly detection
    expect(report.workItemLifecycle.items).toHaveLength(1);
    const item = report.workItemLifecycle.items[0];
    expect(item.workItemId).toBe("wi-101");
    expect(item.transitions).toHaveLength(3);
    expect(
      item.anomalies.some(
        (a: any) =>
          a.type === "backward_transition" && a.from === "done" && a.to === "in_progress",
      ),
    ).toBe(true);

    // 5. Token summary (excludes wi-999!)
    expect(report.tokenSummary.overall).toEqual({
      input: 5500,
      output: 1100,
      cached: 1600,
      total: 8200,
      costUsd: 0.066,
    });
    expect(report.tokenSummary.byLayer.orchestrator).toEqual({
      input: 1500,
      output: 300,
      cached: 400,
      total: 2200,
      costUsd: 0.018,
    });
    expect(report.tokenSummary.byLayer.worker).toEqual({
      input: 4000,
      output: 800,
      cached: 1200,
      total: 6000,
      costUsd: 0.048,
    });
    expect(report.tokenSummary.byTurn).toHaveLength(3);
  });

  it("renders a readable terminal report in --trace mode and validates CLI flags", () => {
    const logsDir = makeTempDir("gs-cli-text-");
    seedMultiTurnFixture(logsDir);

    const textOutput = execFileSync(
      process.execPath,
      [ANALYZER_SCRIPT, "--dir", logsDir, "--trace", "trc_demo_101"],
      { encoding: "utf8" },
    );

    expect(textOutput).toContain("1. 因果耗时瀑布树");
    expect(textOutput).toContain("2. 调度者编排与汇报审计");
    expect(textOutput).toContain("3. 子 Worker 工具清单与执行热点");
    expect(textOutput).toContain("4. 任务创建与状态跳转轨迹");
    expect(textOutput).toContain("5. 全链路 Token 与费用分布");
    expect(textOutput).toContain("  ├─ ");
    expect(textOutput).toContain("coord_route");
    expect(textOutput).toContain("session_closed");
    expect(textOutput).toContain("run_command");
    expect(textOutput).toContain("backward_transition");
    expect(textOutput).toContain("done -> in_progress");
    expect(textOutput).toContain("0.066");
    expect(textOutput).not.toContain("wi-999");

    const helpOutput = execFileSync(process.execPath, [ANALYZER_SCRIPT, "--help"], {
      encoding: "utf8",
    });
    expect(helpOutput).toContain("--dir");
    expect(helpOutput).toContain("--work-item");
    expect(helpOutput).toContain("--trace");
    expect(helpOutput).toContain("--json");

    expect(() =>
      execFileSync(process.execPath, [ANALYZER_SCRIPT], { encoding: "utf8", stdio: "pipe" }),
    ).toThrow();
  });
});
