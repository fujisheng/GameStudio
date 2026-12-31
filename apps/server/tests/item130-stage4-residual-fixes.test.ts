import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import {
  getDefaultLocalDiagnosticLogger,
  resetDefaultLocalDiagnosticLogger,
  type LocalDiagEntry,
} from "../src/diagnostics/index.js";
import { bootstrapProjectWorkspace } from "../src/services/project-bootstrap-service.js";
import { auditProjectStructure } from "../src/services/project-standardization-service.js";
import { STUDIO_GLOBAL_COORD_KEY } from "../src/scheduling/scheduling-mcp-gateway.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function makeTempDir(prefix = "gs-stage4-"): string {
  const configured =
    process.env.TMPDIR?.trim() || "/Volumes/FData/MacStorage/Temporary/gamestudio";
  const base = fs.existsSync(configured) ? configured : os.tmpdir();
  fs.mkdirSync(base, { recursive: true });
  const dir = fs.mkdtempSync(path.join(base, prefix));
  tempDirs.push(dir);
  return dir;
}

async function bootTestServer() {
  const dataDir = makeTempDir("gs-s4-data-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_DISCOVERY_ENABLED: "false",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "stage4-password",
    STUDIO_TOKEN_SECRET: "stage4-secret-0123456789abcdef",
    GAMESTUDIO_LOG_LEVEL: "trace",
  });
  const server = await buildServer(config, {
    serverRuntimeMode: "repo_dev",
    enableStartupWarmup: false,
  });
  await server.app.ready();
  cleanups.push(async () => {
    await server.close();
  });
  const loginRes = await server.app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { username: "admin", password: "stage4-password" },
  });
  const rawSetCookie = loginRes.headers["set-cookie"];
  const firstCookie = Array.isArray(rawSetCookie)
    ? (rawSetCookie[0] ?? "")
    : typeof rawSetCookie === "string"
      ? rawSetCookie
      : "";
  const cookie = firstCookie.split(";")[0] ?? "";
  return { server, cookie, dataDir };
}

function readAllNdjson(dir: string): LocalDiagEntry[] {
  if (!fs.existsSync(dir)) return [];
  const entries: LocalDiagEntry[] = [];
  for (const name of fs.readdirSync(dir).sort()) {
    if (!name.endsWith(".ndjson")) continue;
    for (const line of fs.readFileSync(path.join(dir, name), "utf8").split("\n")) {
      if (!line.trim()) continue;
      entries.push(JSON.parse(line) as LocalDiagEntry);
    }
  }
  return entries;
}

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!().catch(() => undefined);
  }
  resetDefaultLocalDiagnosticLogger();
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Item 130 Stage 4 — R-1 / R-3 / R-5 server residual fixes", () => {
  it("R-1: canonicalizes web sandbox preview URL with trailing slash, 302-redirects preserving query, and serves multi-file CSS/JS assets", async () => {
    const { server, cookie } = await bootTestServer();
    const webDir = makeTempDir("gs-s4-web-");
    fs.mkdirSync(path.join(webDir, "css"), { recursive: true });
    fs.mkdirSync(path.join(webDir, "src"), { recursive: true });
    fs.writeFileSync(
      path.join(webDir, "index.html"),
      '<!doctype html><html><head><link rel="stylesheet" href="./css/style.css"></head><body><script src="./src/app.js"></script></body></html>',
      "utf8",
    );
    fs.writeFileSync(path.join(webDir, "css", "style.css"), "body { color: #222; }", "utf8");
    fs.writeFileSync(path.join(webDir, "src", "app.js"), "console.log('ready');", "utf8");

    const project = server.ctx.projectService.createProject({
      slug: "multi-file-web-s4",
      name: "MultiFileWebS4",
      engineType: "web",
      settings: {},
    });
    server.schedulingOrchestrator.ensureThreadRow(project.id);
    server.db
      .prepare("UPDATE project_dispatch_threads SET orca_repo_path = ? WHERE project_id = ?")
      .run(webDir, project.id);

    const artRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/artifacts`,
      headers: { cookie },
    });
    expect(artRes.statusCode).toBe(200);
    expect(artRes.json().liveWebPreviewUrl).toBe(
      `/sandbox/projects/${project.id}/preview/`,
    );

    const redirectRes = await server.app.inject({
      method: "GET",
      url: `/sandbox/projects/${project.id}/preview?foo=1&bar=2`,
    });
    expect(redirectRes.statusCode).toBe(302);
    expect(redirectRes.headers.location).toBe(
      `/sandbox/projects/${project.id}/preview/?foo=1&bar=2`,
    );

    const htmlRes = await server.app.inject({
      method: "GET",
      url: `/sandbox/projects/${project.id}/preview/`,
    });
    expect(htmlRes.statusCode).toBe(200);
    expect(String(htmlRes.headers["content-type"] ?? "")).toContain("text/html");
    expect(htmlRes.body).toContain("./css/style.css");

    const cssRes = await server.app.inject({
      method: "GET",
      url: `/sandbox/projects/${project.id}/preview/css/style.css`,
    });
    expect(cssRes.statusCode).toBe(200);
    expect(String(cssRes.headers["content-type"] ?? "")).toContain("text/css");
    expect(cssRes.body).toContain("color: #222");

    const jsRes = await server.app.inject({
      method: "GET",
      url: `/sandbox/projects/${project.id}/preview/src/app.js`,
    });
    expect(jsRes.statusCode).toBe(200);
    expect(String(jsRes.headers["content-type"] ?? "")).toMatch(/javascript/);
    expect(jsRes.body).toContain("console.log('ready')");
  });

  it("R-3a: propagates parent turn traceId into work_item.created, work_item.progress_updated, and routing.selected inside org_* tool calls", async () => {
    const { server, dataDir } = await bootTestServer();
    const repoDir = makeTempDir("gs-s4-org-");
    bootstrapProjectWorkspace({
      workspacePath: repoDir,
      projectName: "TraceOrgProj",
      engineType: "web",
    });
    const project = server.ctx.projectService.createProject({
      slug: "trace-org-s4",
      name: "TraceOrgS4",
      engineType: "web",
    });
    server.schedulingOrchestrator.ensureThreadRow(project.id);
    server.db
      .prepare("UPDATE project_dispatch_threads SET orca_repo_path = ? WHERE project_id = ?")
      .run(repoDir, project.id);

    server.ctx.memberTemplateService.ensureDefaultDirectorForProject(project.id);
    const director = server.ctx.memberTemplateService
      .listProjectOrgMembers(project.id)
      .find((m) => m.orgRole === "director");
    expect(director).toBeTruthy();

    const botTurnRunner = server.ctx.botTurnRunner!;
    const turnTraceId = "trc_stage4_bot_parent";
    const turnSpan = getDefaultLocalDiagnosticLogger().startSpan({
      domain: "orchestrator",
      event: "turn.start",
      traceId: turnTraceId,
      projectId: project.id,
      memberId: director!.memberId,
      turnId: "bturn-stage4-test",
    });
    const recorders = (
      botTurnRunner as unknown as { activeRecorders: Map<string, Record<string, unknown>> }
    ).activeRecorders;
    recorders.set("bturn-stage4-test", {
      recordAction: () => undefined,
      recordRef: () => undefined,
      nextCallIndex: () => 0,
      getMissionId: () => null,
      turnSpan,
      ensureActiveMission: () => null,
      onMissionWorkBound: () => undefined,
      replyPolicy: "normal",
    });

    try {
      const session = {
        projectId: project.id,
        memberId: director!.memberId,
        botTurnId: "bturn-stage4-test",
        readScopeTier: "R2" as const,
        traceId: turnTraceId,
        rootSpanId: turnSpan.spanId,
      };
      const addRes = (await botTurnRunner.handleMcpToolCall(session, "org_item_add", {
        title: "Trace Continuity Item",
        descriptionMd: "Verify traceId propagation",
        priority: "p2",
      })) as { item: { id: string; version: number } };
      await botTurnRunner.handleMcpToolCall(session, "org_update_work_item", {
        itemId: addRes.item.id,
        expectedVersion: addRes.item.version,
        progressPct: 35,
      });
    } finally {
      recorders.delete("bturn-stage4-test");
      turnSpan.end();
    }

    const entries = readAllNdjson(path.join(dataDir, "logs", "diagnostics"));
    const createdEv = entries.find((e) => e.event === "work_item.created");
    const progressEv = entries.find((e) => e.event === "work_item.progress_updated");
    const toolEvs = entries.filter((e) => e.event === "turn.tool_call");
    expect(toolEvs.length).toBeGreaterThanOrEqual(2);
    expect(createdEv?.traceId).toBe(turnTraceId);
    expect(progressEv?.traceId).toBe(turnTraceId);
    for (const ev of toolEvs) {
      expect(ev.traceId).toBe(turnTraceId);
    }
  });

  it("R-3b: updates warm global_coordinator MCP token traceId so multiple global_coord_* calls share one root traceId", async () => {
    const { server, dataDir } = await bootTestServer();
    const gateway = server.schedulingOrchestrator.mcpGateway;
    if (gateway.getPort() === null) await gateway.start();

    const warmToken = gateway.issueToken({
      role: "global_coordinator",
      projectId: STUDIO_GLOBAL_COORD_KEY,
      allowedProjectIds: null,
      canManageProjects: true,
    });
    const updateGlobal = gateway.updateTokenGlobalContext as unknown as (
      token: string,
      ctx: {
        allowedProjectIds?: Set<string> | null;
        traceId?: string | null;
        rootSpanId?: string | null;
      },
    ) => void;
    updateGlobal.call(gateway, warmToken, {
      allowedProjectIds: null,
      traceId: "trc_global_round_s4",
      rootSpanId: "spn_global_root_s4",
    });

    await fetch(gateway.getHttpMcpUrl(warmToken), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "global_coord_list_projects", arguments: {} },
      }),
    });
    await fetch(gateway.getHttpMcpUrl(warmToken), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "global_coord_list_member_templates", arguments: {} },
      }),
    });

    const entries = readAllNdjson(path.join(dataDir, "logs", "diagnostics"));
    const gcCalls = entries.filter(
      (e) =>
        e.event === "turn.tool_call" &&
        String((e.payload as Record<string, unknown>)?.toolName ?? "").startsWith(
          "global_coord_",
        ),
    );
    expect(gcCalls).toHaveLength(2);
    expect(gcCalls[0]?.traceId).toBe("trc_global_round_s4");
    expect(gcCalls[1]?.traceId).toBe("trc_global_round_s4");
  });

  it("R-5(1): keeps protectedZones count consistent between .gamestudio/project.json, manifest_present check detail, and audit summary", () => {
    const dir = makeTempDir("gs-s4-pz-");
    bootstrapProjectWorkspace({
      workspacePath: dir,
      projectName: "ProtectedZoneCheck",
      engineType: "web",
    });
    const manifest = JSON.parse(
      fs.readFileSync(path.join(dir, ".gamestudio", "project.json"), "utf8"),
    ) as { protectedZones: string[] };
    const audit = auditProjectStructure(dir);
    const manifestCheck = audit.checks.find((c) => c.id === "manifest_present");

    expect(audit.protectedZones.map((z) => z.path)).toContain(".git");
    expect(manifest.protectedZones).not.toContain(".git");
    expect(manifestCheck?.detail).toContain(`保护区 ${audit.protectedZones.length} 个`);
    expect(audit.summary).toContain(`识别 ${audit.protectedZones.length} 个只读源码/资产保护区`);
  });
});
