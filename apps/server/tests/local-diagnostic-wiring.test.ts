import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import {
  resetDefaultLocalDiagnosticLogger,
  type LocalDiagEntry,
} from "../src/diagnostics/index.js";
import { recordWorkerTurnUsage } from "../src/scheduling/orchestrator/worker-runner.js";
import { CapabilityDispatchResolver } from "../src/scheduling/capability-dispatch.js";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(TEST_DIR, "../../..");
const ANALYZER_SCRIPT = path.join(REPO_ROOT, "scripts/analyze-local-diag.mjs");

const tempDirs: string[] = [];
const serversToClose: Array<() => Promise<void>> = [];

function makeTempDir(prefix = "gs-diag-wiring-"): string {
  const configured =
    process.env.TMPDIR?.trim() || "/Volumes/FData/MacStorage/Temporary/gamestudio";
  const base = fs.existsSync(configured) ? configured : os.tmpdir();
  fs.mkdirSync(base, { recursive: true });
  const dir = fs.mkdtempSync(path.join(base, prefix));
  tempDirs.push(dir);
  return dir;
}

function readNdjsonFromDir(dir: string): LocalDiagEntry[] {
  if (!fs.existsSync(dir)) return [];
  const entries: LocalDiagEntry[] = [];
  for (const name of fs.readdirSync(dir).sort()) {
    if (!name.endsWith(".ndjson")) continue;
    const content = fs.readFileSync(path.join(dir, name), "utf8");
    for (const line of content.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      entries.push(JSON.parse(trimmed) as LocalDiagEntry);
    }
  }
  return entries;
}

afterEach(async () => {
  while (serversToClose.length > 0) {
    const closeFn = serversToClose.pop();
    if (closeFn) {
      await closeFn().catch(() => undefined);
    }
  }
  resetDefaultLocalDiagnosticLogger();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Item 129 Stage 2 — end-to-end 6-domain local diagnostic wiring", () => {
  it("writes all 6 domains in repo_dev mode and reconstructs waterfall, tools, lifecycle, debrief and tokens via analyzer CLI", async () => {
    const dataDir = makeTempDir("gs-diag-dev-");
    const repoDir = makeTempDir("gs-diag-repo-");
    const config = loadServerConfig({
      STUDIO_DATA_DIR: dataDir,
      STUDIO_PORT: "0",
      STUDIO_HOST: "127.0.0.1",
      STUDIO_DISCOVERY_ENABLED: "false",
      STUDIO_ADMIN_PASSWORD: "diag-test-password",
      GAMESTUDIO_LOG_LEVEL: "trace",
    });

    const built = await buildServer(config, {
      serverRuntimeMode: "repo_dev",
      enableStartupWarmup: false,
      botDriver: {
        driverName: "mock-bot-driver",
        async executeTurn(req) {
          await req.callTool("org_item_list", {});
          return {
            providerId: "test-provider",
            modelId: "test-model",
            driverName: "mock-bot-driver",
            outputText: "已完成状态核查，请查看关联交付报告。",
            inputTokens: 320,
            cachedInputTokens: 40,
            outputTokens: 80,
            totalTokens: 440,
            estimatedCostUsd: 0.004,
            usageSource: "provider_actual",
            warmSessionReused: false,
          };
        },
      },
    });
    serversToClose.push(() => built.close());

    const loginRes = await built.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "admin", password: "diag-test-password" },
    });
    const rawCookie = loginRes.headers["set-cookie"];
    const firstCookie = Array.isArray(rawCookie)
      ? (rawCookie[0] ?? "")
      : typeof rawCookie === "string"
        ? rawCookie
        : "";
    const cookie = firstCookie.split(";")[0] ?? "";

    // 1. Create project & work item + transition status (work_item domain)
    const projRes = await built.app.inject({
      method: "POST",
      url: "/api/dispatch/projects",
      headers: { cookie },
      payload: {
        name: "Diag Wiring Game",
        idea: "End-to-end diagnostic check",
        localPath: repoDir,
        autoStart: false,
      },
    });
    expect(projRes.statusCode).toBe(201);
    const { project } = projRes.json() as { project: { id: string } };
    const director = built.ctx.memberProfileService.getProjectDirectorMember(project.id)!;
    expect(director).toBeTruthy();
    const workItem = built.ctx.workItemService.createWorkItem(
      project.id,
      {
        title: "Verify 6-domain local diagnostics",
        descriptionMd: "End-to-end diagnostic check",
      },
      { memberId: director.memberId },
    );
    built.ctx.workItemService.transitionWorkItem(
      project.id,
      workItem.id,
      {
        toStatus: "in_progress",
        expectedVersion: workItem.version,
        reason: "start diagnostic verification",
      },
      { memberId: director.memberId },
    );

    // 2. Run CapabilityDispatchResolver (routing domain)
    const resolver = new CapabilityDispatchResolver();
    resolver.resolve(
      { activity: "code_build", difficulty: "medium" },
      {
        providers: [
          {
            id: "mock-cli",
            displayName: "Mock CLI",
            available: true,
            models: [{ id: "mock-sonnet", displayName: "Mock Sonnet", tier: "t2" }],
          } as never,
        ],
        taskTypeRouting: {},
        activityRouting: {},
        capabilityPools: {},
        modelCatalogOverrides: {},
        profilesByProvider: new Map(),
      },
    );

    // 3. Run coordinator bot turn with tool call + debrief delivery + tokens (orchestrator + tokens domains)
    const thread = built.ctx.orgMessageBus.ensureHomeThread(
      project.id,
      director.memberId,
      director.displayName,
    );
    const queuedTurn = built.ctx.botTurnRunner.scheduleBotTurn({
      projectId: project.id,
      memberId: director.memberId,
      triggerKind: "manual",
      threadId: thread.id,
      triggerItemId: workItem.id,
      manualPrompt: "Check work item status and summarize",
      forceImmediate: true,
    });
    expect(queuedTurn?.turn).toBeTruthy();
    const completedTurn = await built.ctx.botTurnRunner.executeQueuedTurn(queuedTurn!.turn.id);
    expect(completedTurn?.status).toBe("completed");

    // 4. Worker dispatch/tools/usage (worker + tokens domains)
    const ticketId = "tkt-diag-1";
    built.ctx.localDiagnosticLogger.logInfo({
      domain: "worker",
      event: "worker.dispatched",
      projectId: project.id,
      workItemId: workItem.id,
      ticketId,
      payload: { providerId: "mock-cli", modelId: "mock-sonnet" },
    });
    built.ctx.localDiagnosticLogger.logDebug({
      domain: "worker",
      event: "worker.tools_injected",
      projectId: project.id,
      workItemId: workItem.id,
      ticketId,
      payload: { tools: ["worker_report", "workspace_read_file"] },
    });
    recordWorkerTurnUsage(
      { deps: { db: built.db } } as never,
      {
        id: ticketId,
        projectId: project.id,
        missionId: null,
        itemId: workItem.id,
      },
      {
        inputTokens: 1000,
        cachedInputTokens: 200,
        outputTokens: 300,
        totalTokens: 1500,
        costUsd: 0.015,
        usageSource: "provider_actual",
      },
      "integration_test",
    );

    // 5. Real HTTP 401 unauthorized request (system domain)
    const unauthRes = await built.app.inject({
      method: "GET",
      url: "/api/projects",
    });
    expect(unauthRes.statusCode).toBe(401);

    const diagDir = path.join(dataDir, "logs", "diagnostics");
    expect(fs.existsSync(diagDir)).toBe(true);
    const diagFiles = fs.readdirSync(diagDir).sort();
    expect(diagFiles.some((f) => /^diag-\d{4}-\d{2}-\d{2}\.ndjson$/.test(f))).toBe(true);

    const entries = readNdjsonFromDir(diagDir);
    const domainsPresent = new Set(entries.map((e) => e.domain));
    expect(domainsPresent).toEqual(
      new Set(["orchestrator", "work_item", "worker", "routing", "tokens", "system"]),
    );
    expect(entries.some((e) => e.event === "work_item.created" && e.workItemId === workItem.id)).toBe(true);
    expect(entries.some((e) => e.event === "work_item.status_changed" && e.workItemId === workItem.id)).toBe(true);
    expect(entries.some((e) => e.event === "routing.selected")).toBe(true);
    expect(entries.some((e) => e.event === "turn.start" && e.turnId === queuedTurn!.turn.id)).toBe(true);
    expect(entries.some((e) => e.event === "turn.tool_call" && e.turnId === queuedTurn!.turn.id)).toBe(true);
    expect(entries.some((e) => e.event === "turn.debrief_delivery" && e.turnId === queuedTurn!.turn.id)).toBe(true);
    expect(entries.some((e) => e.event === "auth.rejected")).toBe(true);

    // Verify zero plaintext admin password or secret leakage
    const rawText = diagFiles.map((f) => fs.readFileSync(path.join(diagDir, f), "utf8")).join("\n");
    expect(rawText).not.toContain("diag-test-password");

    // 6. Run scripts/analyze-local-diag.mjs --work-item <id> --json
    const cliStdout = execFileSync(
      process.execPath,
      [ANALYZER_SCRIPT, "--dir", diagDir, "--work-item", workItem.id, "--json"],
      { encoding: "utf8" },
    );
    const report = JSON.parse(cliStdout) as Record<string, any>;
    expect(report.meta.matchedEntries).toBeGreaterThanOrEqual(8);
    expect(report.orchestratorAudit.turnCount).toBe(1);
    expect(report.orchestratorAudit.toolCalls.some((t: any) => t.toolName === "org_item_list")).toBe(true);
    expect(report.orchestratorAudit.debrief.deliveredCount).toBe(1);
    expect(report.workerAudit.injectedToolsUnion).toEqual([
      "worker_report",
      "workspace_read_file",
    ]);
    expect(report.workItemLifecycle.items[0].workItemId).toBe(workItem.id);
    expect(report.workItemLifecycle.items[0].transitions).toHaveLength(1);
    expect(report.tokenSummary.byLayer.orchestrator.total).toBe(440);
    expect(report.tokenSummary.byLayer.worker.total).toBe(1500);
    expect(report.tokenSummary.overall.total).toBe(1940);
    expect(report.tokenSummary.overall.costUsd).toBe(0.019);
  });

  it("hard-locks bundled_desktop release builds to error-only logs with zero diagnostics dir or non-error records", async () => {
    const prevLogLevel = process.env.GAMESTUDIO_LOG_LEVEL;
    const prevLocalDebug = process.env.GAMESTUDIO_LOCAL_DEBUG_LOG;
    const prevBuildMode = process.env.GAMESTUDIO_BUILD_MODE;
    process.env.GAMESTUDIO_LOG_LEVEL = "trace";
    process.env.GAMESTUDIO_LOCAL_DEBUG_LOG = "1";
    process.env.GAMESTUDIO_BUILD_MODE = "dev";
    try {
      const dataDir = makeTempDir("gs-diag-rel-");
      const repoDir = makeTempDir("gs-diag-rel-repo-");
      const config = loadServerConfig({
        STUDIO_DATA_DIR: dataDir,
        STUDIO_PORT: "0",
        STUDIO_HOST: "127.0.0.1",
        STUDIO_DISCOVERY_ENABLED: "false",
        STUDIO_ADMIN_PASSWORD: "release-test-password",
      });
      const built = await buildServer(config, {
        serverRuntimeMode: "bundled_desktop",
        enableStartupWarmup: false,
        botDriver: {
          driverName: "failing-mock-bot",
          async executeTurn() {
            throw new Error("simulated fatal bot turn error");
          },
        },
      });
      serversToClose.push(() => built.close());

      expect(built.ctx.localDiagnosticLogger.getMode()).toBe("release");
      expect(built.ctx.localDiagnosticLogger.getLevel()).toBe("error");

      const loginRes = await built.app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { username: "admin", password: "release-test-password" },
      });
      const rawCookie = loginRes.headers["set-cookie"];
      const firstCookie = Array.isArray(rawCookie)
        ? (rawCookie[0] ?? "")
        : typeof rawCookie === "string"
          ? rawCookie
          : "";
      const cookie = firstCookie.split(";")[0] ?? "";

      const projRes = await built.app.inject({
        method: "POST",
        url: "/api/dispatch/projects",
        headers: { cookie },
        payload: {
          name: "Release Lock Test",
          idea: "Release lock test",
          localPath: repoDir,
          autoStart: false,
        },
      });
      expect(projRes.statusCode).toBe(201);
      const { project } = projRes.json() as { project: { id: string } };
      const director = built.ctx.memberProfileService.getProjectDirectorMember(project.id)!;
      expect(director).toBeTruthy();
      built.ctx.workItemService.createWorkItem(
        project.id,
        { title: "Should not emit info log" },
        { memberId: director.memberId },
      );

      // 401 warn must NOT be written in release mode
      const unauthRes = await built.app.inject({ method: "GET", url: "/api/projects" });
      expect(unauthRes.statusCode).toBe(401);

      const diagDir = path.join(dataDir, "logs", "diagnostics");
      expect(fs.existsSync(diagDir)).toBe(false);

      // Trigger one real error
      const thread = built.ctx.orgMessageBus.ensureHomeThread(
        project.id,
        director.memberId,
        director.displayName,
      );
      const turn = built.ctx.botTurnRunner.scheduleBotTurn({
        projectId: project.id,
        memberId: director.memberId,
        triggerKind: "manual",
        threadId: thread.id,
        manualPrompt: "trigger failure",
        forceImmediate: true,
      });
      expect(turn?.turn).toBeTruthy();
      await built.ctx.botTurnRunner.executeQueuedTurn(turn!.turn.id);

      const logsDir = path.join(dataDir, "logs");
      expect(fs.existsSync(diagDir)).toBe(false);
      expect(fs.existsSync(logsDir)).toBe(true);
      const files = fs.readdirSync(logsDir).sort();
      expect(files.every((f) => /^error-\d{4}-\d{2}-\d{2}\.ndjson$/.test(f))).toBe(true);

      const entries = readNdjsonFromDir(logsDir);
      expect(entries.length).toBeGreaterThanOrEqual(1);
      expect(entries.every((e) => e.level === "error")).toBe(true);
    } finally {
      if (prevLogLevel === undefined) delete process.env.GAMESTUDIO_LOG_LEVEL;
      else process.env.GAMESTUDIO_LOG_LEVEL = prevLogLevel;
      if (prevLocalDebug === undefined) delete process.env.GAMESTUDIO_LOCAL_DEBUG_LOG;
      else process.env.GAMESTUDIO_LOCAL_DEBUG_LOG = prevLocalDebug;
      if (prevBuildMode === undefined) delete process.env.GAMESTUDIO_BUILD_MODE;
      else process.env.GAMESTUDIO_BUILD_MODE = prevBuildMode;
    }
  });
});
