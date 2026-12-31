import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import * as diagnostics from "../src/diagnostics/index.js";
import {
  resetDefaultLocalDiagnosticLogger,
  type LocalDiagEntry,
} from "../src/diagnostics/index.js";
import { ExecutionTelemetryTracker } from "../src/scheduling/execution-telemetry-tracker.js";
import {
  handleLaunchAssignmentEffect,
  recordWorkerTurnUsage,
  releaseSerialSharedLease,
  requestWorkerStatus,
} from "../src/scheduling/orchestrator/worker-runner.js";
import { auditProjectStructure } from "../src/services/project-standardization-service.js";
import { slugifyName } from "../src/services/dispatcher/mappers.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function makeTempDir(prefix = "gs-item130-"): string {
  const configured =
    process.env.TMPDIR?.trim() || "/Volumes/FData/MacStorage/Temporary/gamestudio";
  const base = fs.existsSync(configured) ? configured : os.tmpdir();
  fs.mkdirSync(base, { recursive: true });
  const dir = fs.mkdtempSync(path.join(base, prefix));
  tempDirs.push(dir);
  return dir;
}

async function bootTestServer(opts?: {
  runtimeDriver?: FakeAcpDriver;
  botDriver?: {
    driverName: string;
    executeTurn: (req: unknown) => Promise<Record<string, unknown>>;
  };
}) {
  const dataDir = makeTempDir("gs-130-data-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_DISCOVERY_ENABLED: "false",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "item130-password",
    STUDIO_TOKEN_SECRET: "item130-secret-0123456789abcdef",
    GAMESTUDIO_LOG_LEVEL: "trace",
  });
  const server = await buildServer(config, {
    serverRuntimeMode: "repo_dev",
    enableStartupWarmup: false,
    ...(opts?.runtimeDriver ? { runtimeDriver: opts.runtimeDriver } : {}),
    ...(opts?.botDriver ? { botDriver: opts.botDriver as never } : {}),
  });
  await server.app.ready();
  cleanups.push(async () => {
    await server.close();
  });
  const loginRes = await server.app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { username: "admin", password: "item130-password" },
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

describe("Item 130 Stage 2 Track A — generic root-cause fixes", () => {
  it("P0-1a: backs off serial_shared lease waiters (>=15s) and wakes ONLY the FIFO head waiter on release", async () => {
    const { server } = await bootTestServer();
    const orch = server.schedulingOrchestrator;
    const projectDir = makeTempDir("gs-130-serial-");
    const project = server.ctx.projectService.createProject({
      slug: "serial-test",
      name: "Serial Test",
      engineType: "web",
    });
    orch.ensureThreadRow(project.id);
    server.db
      .prepare("UPDATE project_dispatch_threads SET orca_repo_path = ? WHERE project_id = ?")
      .run(projectDir, project.id);

    const seedTicket = (id: string, status: "running" | "queued") => {
      const now = Date.now();
      const asgId = `asg-${id}`;
      server.db
        .prepare(
          `INSERT INTO scheduling_tickets (
             id, project_id, title, mandate, status, provider_id, workspace_mode,
             requested_workspace_mode, active_assignment_id, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, 'mock', 'serial_shared', 'serial_shared', ?, ?, ?)`,
        )
        .run(id, project.id, id, `do ${id}`, status, asgId, now, now);
      server.db
        .prepare(
          `INSERT INTO scheduling_assignments (
             id, ticket_id, attempt_no, provider_id, status, started_at, created_at
           ) VALUES (?, ?, 1, 'mock', ?, ?, ?)`,
        )
        .run(asgId, id, status === "running" ? "running" : "pending", now, now);
      if (status === "queued") {
        server.db
          .prepare(
            `INSERT INTO scheduling_effects (
               kind, effect_key, seq, payload_json, attempts, due_at, generation, created_at, updated_at
             ) VALUES ('launch_assignment', ?, 1, ?, 0, ?, 1, ?, ?)`,
          )
          .run(
            id,
            JSON.stringify({ projectId: project.id, ticketId: id, assignmentId: asgId }),
            now,
            now,
            now,
          );
      }
      return asgId;
    };

    seedTicket("tkt-holder", "running");
    const asg2 = seedTicket("tkt-wait-2", "queued");
    const asg3 = seedTicket("tkt-wait-3", "queued");
    orch.state.serialSharedLeases.set(project.id, "tkt-holder");

    // Ticket 2 & 3 should defer with long backoff (>= 15_000ms), NOT 300ms
    await expect(
      handleLaunchAssignmentEffect(orch, {
        projectId: project.id,
        ticketId: "tkt-wait-2",
        assignmentId: asg2,
      }),
    ).rejects.toMatchObject({
      name: "EffectLaterError",
      delayMs: expect.any(Number),
    });

    let err2Delay = 0;
    try {
      await handleLaunchAssignmentEffect(orch, {
        projectId: project.id,
        ticketId: "tkt-wait-2",
        assignmentId: asg2,
      });
    } catch (e) {
      err2Delay = (e as { delayMs?: number }).delayMs ?? 0;
    }
    expect(err2Delay).toBeGreaterThanOrEqual(15_000);

    try {
      await handleLaunchAssignmentEffect(orch, {
        projectId: project.id,
        ticketId: "tkt-wait-3",
        assignmentId: asg3,
      });
    } catch {
      // expected deferral
    }

    // Push both due_at far into the future to observe single-head wakeup cleanly
    const future = Date.now() + 60_000;
    server.db
      .prepare("UPDATE scheduling_effects SET due_at = ? WHERE kind = 'launch_assignment'")
      .run(future);

    // Pause effect runner so it doesn't consume rows before inspection
    orch.effects.pause();
    releaseSerialSharedLease(orch, project.id, "tkt-holder");

    const rows = server.db
      .prepare(
        "SELECT effect_key, due_at FROM scheduling_effects WHERE kind = 'launch_assignment' ORDER BY effect_key ASC",
      )
      .all() as Array<{ effect_key: string; due_at: number }>;
    const row2 = rows.find((r) => r.effect_key === "tkt-wait-2")!;
    const row3 = rows.find((r) => r.effect_key === "tkt-wait-3")!;
    expect(row2.due_at).toBeLessThan(future);
    expect(row3.due_at).toBe(future);
  });

  it("P0-1b: deduplicates redundant transitionPhase WS broadcasts when phase/waitingReason/errorCategory are unchanged", async () => {
    const { server } = await bootTestServer();
    const project = server.ctx.projectService.createProject({
      slug: "dedup-test",
      name: "Dedup Test",
      engineType: "web",
    });
    const now = Date.now();
    server.db
      .prepare(
        `INSERT INTO scheduling_tickets (id, project_id, title, mandate, status, provider_id, created_at, updated_at)
         VALUES ('tkt-dedup-1', ?, 'D', 'D', 'queued', 'mock', ?, ?)`,
      )
      .run(project.id, now, now);

    const emitted: unknown[] = [];
    const tracker = new ExecutionTelemetryTracker({
      db: server.db,
      onBroadcast: (ev) => emitted.push(ev),
    });

    tracker.transitionPhase("tkt-dedup-1", "waiting_executor", {
      projectId: project.id,
      waitingReason: "serial_shared lease held by t1",
    });
    tracker.transitionPhase("tkt-dedup-1", "waiting_executor", {
      projectId: project.id,
      waitingReason: "serial_shared lease held by t1",
    });
    tracker.transitionPhase("tkt-dedup-1", "waiting_executor", {
      projectId: project.id,
      waitingReason: "serial_shared lease held by t1",
    });
    expect(emitted).toHaveLength(1);

    tracker.transitionPhase("tkt-dedup-1", "waiting_executor", {
      projectId: project.id,
      waitingReason: "serial_shared lease held by t2",
    });
    expect(emitted).toHaveLength(2);

    tracker.transitionPhase("tkt-dedup-1", "waiting_executor", {
      projectId: project.id,
      waitingReason: "serial_shared lease held by t2",
      forceBroadcast: true,
    } as never);
    expect(emitted).toHaveLength(3);
  });

  it("P1-1: generates safe non-ASCII slugs, auto-inits git + workspace skeleton, enables web preview fallback, and reports honest non-git audit", async () => {
    const slugA = slugifyName("20关扫雷");
    const slugB = slugifyName("20关塔防");
    expect(slugA).not.toBe("20");
    expect(slugA).toMatch(/^proj-[a-f0-9]{6}$/);
    expect(slugB).not.toBe(slugA);
    expect(slugifyName("My Cool Game")).toBe("my-cool-game");

    // Non-git directory audit must NOT report git_hygiene as pass
    const nonGitDir = makeTempDir("gs-130-nongit-");
    fs.writeFileSync(path.join(nonGitDir, "README.md"), "# Bare\n", "utf8");
    const audit = auditProjectStructure(nonGitDir);
    const gitCheck = audit.checks.find((c) => c.id === "git_hygiene");
    expect(gitCheck?.status).not.toBe("pass");
    expect(gitCheck?.detail).toContain("未初始化 Git");

    const { server, cookie } = await bootTestServer();
    // Creating a web project with explicit localPath should initialize git + AGENTS.md + commit
    const localWebPath = makeTempDir("gs-130-webinit-");
    const created = await server.schedulingOrchestrator.createProjectForGlobalCoordinator(
      {
        name: "20关扫雷测试",
        idea: "纯离线 HTML5 扫雷游戏",
        engineType: "web",
        localPath: localWebPath,
        autoStart: false,
      },
      null,
    );
    expect(created.slug).not.toBe("20");
    expect(fs.existsSync(path.join(localWebPath, ".git"))).toBe(true);
    expect(fs.existsSync(path.join(localWebPath, "AGENTS.md"))).toBe(true);
    const headSha = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: localWebPath,
      encoding: "utf8",
    }).trim();
    expect(headSha.length).toBeGreaterThanOrEqual(7);

    // Web preview fallback when starterWebDir is NOT explicitly set in project settings
    const fallbackRepo = makeTempDir("gs-130-preview-");
    fs.writeFileSync(
      path.join(fallbackRepo, "index.html"),
      "<!doctype html><html><body>OK_ROOT_PREVIEW</body></html>",
      "utf8",
    );
    const p2 = server.ctx.projectService.createProject({
      slug: "web-fallback-no-setting",
      name: "Web Fallback",
      engineType: "web",
      settings: {},
    });
    server.schedulingOrchestrator.ensureThreadRow(p2.id);
    server.db
      .prepare("UPDATE project_dispatch_threads SET orca_repo_path = ? WHERE project_id = ?")
      .run(fallbackRepo, p2.id);

    const previewRes = await server.app.inject({
      method: "GET",
      url: `/sandbox/projects/${p2.id}/preview/`,
      headers: { cookie },
    });
    expect(previewRes.statusCode).toBe(200);
    expect(previewRes.body).toContain("OK_ROOT_PREVIEW");

    // dist/ fallback when root has no index.html
    const distRepo = makeTempDir("gs-130-dist-");
    fs.mkdirSync(path.join(distRepo, "dist"), { recursive: true });
    fs.writeFileSync(
      path.join(distRepo, "dist/index.html"),
      "<!doctype html><html><body>OK_DIST_PREVIEW</body></html>",
      "utf8",
    );
    const p3 = server.ctx.projectService.createProject({
      slug: "web-dist-fallback",
      name: "Web Dist",
      engineType: "web",
      settings: {},
    });
    server.schedulingOrchestrator.ensureThreadRow(p3.id);
    server.db
      .prepare("UPDATE project_dispatch_threads SET orca_repo_path = ? WHERE project_id = ?")
      .run(distRepo, p3.id);
    const distPreviewRes = await server.app.inject({
      method: "GET",
      url: `/sandbox/projects/${p3.id}/preview/`,
      headers: { cookie },
    });
    expect(distPreviewRes.statusCode).toBe(200);
    expect(distPreviewRes.body).toContain("OK_DIST_PREVIEW");
  });

  it("P1-2: exposes global_coord team orchestration tools backed by MemberTemplateService with idempotency", async () => {
    const { server } = await bootTestServer();
    const orch = server.schedulingOrchestrator;
    const project = server.ctx.projectService.createProject({
      slug: "team-orch-test",
      name: "Team Orch",
      engineType: "web",
    });

    const gateway = orch.mcpGateway;
    if (gateway.getPort() === null) await gateway.start();
    const token = gateway.issueToken({
      role: "global_coordinator",
      projectId: "__studio_global__",
      allowedProjectIds: null,
      canManageProjects: true,
    });
    const call = async (name: string, args: Record<string, unknown>) => {
      const res = await fetch(gateway.getHttpMcpUrl(token), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      });
      const json = (await res.json()) as {
        result?: { content: Array<{ text: string }> };
        error?: { message: string };
      };
      if (json.error) throw new Error(json.error.message);
      return JSON.parse(json.result!.content[0]!.text);
    };

    const tpls = (await call("global_coord_list_member_templates", {
      projectId: project.id,
      kind: "bot",
    })) as { templates: Array<{ id: string; slug: string }>; orgTemplates: Array<{ slug: string }> };
    expect(tpls.templates.length).toBeGreaterThan(0);

    const firstSlug = tpls.templates[0]!.slug;
    const added1 = (await call("global_coord_add_project_member", {
      projectId: project.id,
      templateIdOrSlug: firstSlug,
      displayName: "专属策划助手",
    })) as { created: boolean; member: { memberId: string } };
    expect(added1.created).toBe(true);

    // Idempotent second call must not create duplicate
    const added2 = (await call("global_coord_add_project_member", {
      projectId: project.id,
      templateIdOrSlug: firstSlug,
      displayName: "专属策划助手",
    })) as { created: boolean; alreadyExists?: boolean; member: { memberId: string } };
    expect(added2.created).toBe(false);
    expect(added2.alreadyExists).toBe(true);
    expect(added2.member.memberId).toBe(added1.member.memberId);
  });

  it("P1-3, P1-4, P1-8(ownership), P2-7: scopes boundary checks by bot role, resolves short work item refs, enforces assignee ownership, and normalizes priority", async () => {
    const { server } = await bootTestServer();
    const project = server.ctx.projectService.createProject({
      slug: "org-fixes-test",
      name: "Org Fixes",
      engineType: "web",
    });
    const admin = server.db
      .prepare("SELECT id FROM members WHERE kind = 'human' LIMIT 1")
      .get() as { id: string };
    const director = server.ctx.memberTemplateService.instantiateMemberFromTemplate(project.id, {
      templateIdOrSlug: "starter-director",
      displayName: "项目总管",
    });
    const specialistA = server.ctx.memberTemplateService.instantiateMemberFromTemplate(project.id, {
      templateIdOrSlug: "starter-specialist-bot",
      displayName: "游戏策划",
      reportsToMemberId: director.memberId,
    });
    const specialistB = server.ctx.memberTemplateService.instantiateMemberFromTemplate(project.id, {
      templateIdOrSlug: "starter-specialist-bot",
      displayName: "前端程序",
      reportsToMemberId: director.memberId,
    });

    // Ensure specialistA has a non-coordinator bot profile
    server.ctx.memberProfileService.ensureBotProfileForMember(specialistA.memberId, {
      behaviorProfile: "specialist",
    });
    server.ctx.memberProfileService.ensureBotProfileForMember(specialistB.memberId, {
      behaviorProfile: "specialist",
    });

    // Create item assigned to specialistA
    const wi = server.ctx.workItemService.createWorkItem(
      project.id,
      {
        title: "核心规则设计",
        priority: "high",
        ownerMemberId: director.memberId,
        assigneeMemberId: specialistA.memberId,
      },
      { memberId: director.memberId, actorKind: "bot" },
    );
    expect(wi.priority).toBe("p1");

    // P1-4: Short ref resolution across formats
    expect(server.ctx.workItemService.resolveWorkItemRef(project.id, wi.id)).toBe(wi.id);
    expect(server.ctx.workItemService.resolveWorkItemRef(project.id, `item:${wi.number}`)).toBe(wi.id);
    expect(server.ctx.workItemService.resolveWorkItemRef(project.id, `WI-${wi.number}`)).toBe(wi.id);
    expect(server.ctx.workItemService.resolveWorkItemRef(project.id, `#${wi.number}`)).toBe(wi.id);
    expect(server.ctx.workItemService.resolveWorkItemRef(project.id, `${wi.number}`)).toBe(wi.id);

    const detailByShort = server.ctx.botTurnRunner.handleMcpToolCall(
      {
        projectId: project.id,
        memberId: director.memberId,
        readScopeTier: "R1",
        botTurnId: "bt-short-ref",
      },
      "org_item_show",
      { itemId: `item:${wi.number}` },
    );
    await expect(detailByShort).resolves.toMatchObject({ item: { id: wi.id } });

    // P1-4: Read context gateway emits canonical org_item_show and (id=wi-...)
    const ctxPrompt = server.ctx.memberReadContextGateway.assembleBotTurnContext({
      projectId: project.id,
      memberId: director.memberId,
      triggerKind: "manual",
      triggerItemId: wi.id,
      manualPrompt: "检查任务",
    });
    expect(ctxPrompt.prompt).not.toContain("org_get_work_item");
    expect(ctxPrompt.prompt).toContain("org_item_show");
    expect(ctxPrompt.prompt).toContain(`(id=${wi.id})`);

    // P1-3: Specialist bot can state architecture / technical details in org_item_comment / org_item_add
    await expect(
      server.ctx.botTurnRunner.handleMcpToolCall(
        {
          projectId: project.id,
          memberId: specialistA.memberId,
          readScopeTier: "R1",
          botTurnId: "bt-spec-arch",
        },
        "org_item_comment",
        {
          itemId: `item:${wi.number}`,
          bodyMd: "桌面端交互：左键翻格；右键三态循环（空白 → 插旗 → 问号 → 空白）。架构思路：客户端 -> Relay 网关 -> 本地服务。",
        },
      ),
    ).resolves.toBeDefined();

    // P1-8: Peer specialistB CANNOT mutate specialistA's assigned WorkItem
    await expect(
      server.ctx.botTurnRunner.handleMcpToolCall(
        {
          projectId: project.id,
          memberId: specialistB.memberId,
          readScopeTier: "R1",
          botTurnId: "bt-peer-mutate",
        },
        "org_update_work_item",
        {
          itemId: `item:${wi.number}`,
          expectedVersion: wi.version,
          progressPct: 50,
        },
      ),
    ).rejects.toMatchObject({ statusCode: 403, code: "WORK_ITEM_OWNER_REQUIRED" });

    // P2-7: org_item_add accepts semantic priority "high" -> "p1"
    const createdViaTool = (await server.ctx.botTurnRunner.handleMcpToolCall(
      {
        projectId: project.id,
        memberId: director.memberId,
        readScopeTier: "R1",
        botTurnId: "bt-prio",
      },
      "org_item_add",
      {
        title: "高优先级任务",
        descriptionMd: "目标明确，具体方案由 Worker 自主设计。",
        priority: "high",
      },
    )) as { item: { priority: string } };
    expect(createdViaTool.item.priority).toBe("p1");

    // P2-7: org_conclude_group returns nextStep warning against posting into archived group
    const dynGroup = server.ctx.orgMessageBus.createDynamicGroupThread(
      project.id,
      {
        title: "方案对齐",
        participantMemberIds: [director.memberId, specialistA.memberId],
      },
      { memberId: director.memberId, isBot: true },
    );
    const concluded = (await server.ctx.botTurnRunner.handleMcpToolCall(
      {
        projectId: project.id,
        memberId: director.memberId,
        readScopeTier: "R1",
        botTurnId: "bt-conclude",
      },
      "org_conclude_group",
      {
        threadId: dynGroup.thread.id,
        summaryMd: "达成一致结论",
        archive: true,
      },
    )) as { nextStep?: string };
    expect(concluded.nextStep).toContain("归档");
  });

  it("P1-5: initializes WorkItem as planned for waiting_deps/queued tickets and transitions to in_progress on running", async () => {
    const { server } = await bootTestServer();
    const project = server.ctx.projectService.createProject({
      slug: "honest-status",
      name: "Honest Status",
      engineType: "web",
    });
    const admin = server.db
      .prepare("SELECT id FROM members WHERE kind = 'human' LIMIT 1")
      .get() as { id: string };
    const now = Date.now();
    server.db
      .prepare(
        `INSERT INTO scheduling_tickets (id, project_id, title, mandate, status, provider_id, created_at, updated_at)
         VALUES ('tkt-dep-wait', ?, '待前置工单', '等待 T1', 'waiting_deps', 'mock', ?, ?)`,
      )
      .run(project.id, now, now);

    const wi = server.ctx.workItemService.ensureWorkItemForBotDispatch({
      projectId: project.id,
      ticketId: "tkt-dep-wait",
      title: "待前置工单",
      mandate: "等待 T1",
      ownerMemberId: admin.id,
      ticketStatus: "waiting_deps",
    } as never);
    expect(wi.status).toBe("planned");
    expect(wi.lifecycleStage).toBe("planning");
    expect(wi.progressPct).toBe(0);

    // Once ticket truly starts running, onTicketChanged advances planned -> in_progress honestly
    server.db
      .prepare("UPDATE scheduling_tickets SET status = 'running', updated_at = ? WHERE id = 'tkt-dep-wait'")
      .run(Date.now());
    server.ctx.workItemService.onTicketChanged("tkt-dep-wait");
    const afterRunning = server.ctx.workItemService.getWorkItem(project.id, wi.id)!;
    expect(afterRunning.status).toBe("in_progress");
    expect(afterRunning.lifecycleStage).toBe("executing");
  });

  it("P1-6: filters plugin MCP servers by project engineType (excludes Unity MCP on web projects)", async () => {
    const { server } = await bootTestServer();
    const gateway = server.schedulingOrchestrator.mcpGateway;

    const webServers = gateway.listAvailablePluginMcpServersForRole("worker", {
      engineType: "web",
    } as never);
    expect(webServers.some((s) => s.pluginId === "gs.unity-game-preview")).toBe(false);

    const unityServers = gateway.listAvailablePluginMcpServersForRole("worker", {
      engineType: "unity",
    } as never);
    expect(unityServers.some((s) => s.pluginId === "gs.unity-game-preview")).toBe(true);
  });

  it("P1-7: guards requestWorkerStatus against terminal tickets and ERR_STREAM_WRITE_AFTER_END", async () => {
    const { server } = await bootTestServer();
    const orch = server.schedulingOrchestrator;
    const project = server.ctx.projectService.createProject({
      slug: "req-status-guard",
      name: "Req Status Guard",
      engineType: "web",
    });
    const now = Date.now();
    server.db
      .prepare(
        `INSERT INTO scheduling_tickets (id, project_id, title, mandate, status, provider_id, active_assignment_id, latest_report_json, created_at, updated_at)
         VALUES ('tkt-ended-stream', ?, 'S', 'S', 'running', 'mock', 'asg-ended-stream', '{"summary":"done"}', ?, ?)`,
      )
      .run(project.id, now, now);
    server.db
      .prepare(
        `INSERT INTO scheduling_assignments (id, ticket_id, attempt_no, provider_id, driver_session_id, status, started_at, created_at)
         VALUES ('asg-ended-stream', 'tkt-ended-stream', 1, 'mock', 'sess-dead', 'running', ?, ?)`,
      )
      .run(now, now);

    const origSendPrompt = orch.driver.sendPrompt.bind(orch.driver);
    orch.driver.sendPrompt = async () => {
      const err = new Error("write after end") as Error & { code?: string };
      err.code = "ERR_STREAM_WRITE_AFTER_END";
      throw err;
    };
    try {
      const res = (await requestWorkerStatus(orch, "tkt-ended-stream")) as {
        asked: boolean;
        reason?: string;
        latestReportAvailable?: boolean;
      };
      expect(res.asked).toBe(false);
      expect(res.reason).toBe("session_already_ended");
      expect(res.latestReportAvailable).toBe(true);
    } finally {
      orch.driver.sendPrompt = origSendPrompt;
    }
  });

  it("P1-8(guardrail): NO_REPLY and already_posted_in_turn never trigger consecutive_empty_turns pause", async () => {
    const { server } = await bootTestServer({
      botDriver: {
        driverName: "mock-no-reply",
        async executeTurn() {
          return {
            providerId: "mock",
            modelId: "mock-m",
            driverName: "mock-no-reply",
            outputText: "NO_REPLY",
            inputTokens: 10,
            outputTokens: 5,
            totalTokens: 15,
            estimatedCostUsd: 0,
            usageSource: "provider_actual",
          };
        },
      },
    });
    const project = server.ctx.projectService.createProject({
      slug: "guardrail-noop",
      name: "Guardrail Noop",
      engineType: "web",
    });
    const admin = server.db
      .prepare("SELECT id FROM members WHERE kind = 'human' LIMIT 1")
      .get() as { id: string };
    const director = server.ctx.memberTemplateService.instantiateMemberFromTemplate(project.id, {
      templateIdOrSlug: "starter-director",
      displayName: "项目总管",
    });
    server.ctx.dispatcherService.updateSettings({
      orgSettings: {
        guardrails: {
          maxConsecutiveEmptyTurns: 2,
          maxConsecutiveBotMessagesInThread: 4,
        },
      },
    });
    const thread = server.ctx.orgMessageBus.ensureHomeThread(
      project.id,
      director.memberId,
      "项目总管对话",
    );

    // Pre-seed streak=1 then execute a legitimate NO_REPLY turn -> must reset to 0 and NOT pause
    server.ctx.botTurnRunner.recordTurnCompletionAndCheckEmptyStreak(
      project.id,
      director.memberId,
      "empty_turn",
    );
    const q = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId: project.id,
      memberId: director.memberId,
      triggerKind: "message",
      threadId: thread.id,
      triggerSenderKind: "bot",
      forceImmediate: true,
    });
    expect(q?.turn).toBeTruthy();
    await server.ctx.botTurnRunner.executeQueuedTurn(q!.turn.id);

    const state = server.ctx.botTurnRunner.getBotProjectRuntimeState(
      project.id,
      director.memberId,
    );
    expect(state.isPaused).toBe(false);
    expect(state.consecutiveEmptyTurns).toBe(0);

    // 4-bot dynamic group should NOT falsely hit 2-bot DM consecutive limit of 4 on message 5
    const b1 = server.ctx.memberTemplateService.instantiateMemberFromTemplate(project.id, {
      templateIdOrSlug: "starter-specialist-bot",
      displayName: "策划",
      reportsToMemberId: director.memberId,
    });
    const b2 = server.ctx.memberTemplateService.instantiateMemberFromTemplate(project.id, {
      templateIdOrSlug: "starter-specialist-bot",
      displayName: "程序",
      reportsToMemberId: director.memberId,
    });
    const b3 = server.ctx.memberTemplateService.instantiateMemberFromTemplate(project.id, {
      templateIdOrSlug: "starter-qa-reviewer-bot",
      displayName: "QA",
      reportsToMemberId: director.memberId,
    });
    const dyn = server.ctx.orgMessageBus.createDynamicGroupThread(
      project.id,
      {
        title: "4人对齐群",
        participantMemberIds: [director.memberId, b1.memberId, b2.memberId, b3.memberId],
        maxMessages: 20,
      },
      { memberId: director.memberId, isBot: true },
    );
    for (let i = 0; i < 5; i += 1) {
      server.ctx.orgMessageBus.postMessage(
        project.id,
        dyn.thread.id,
        {
          msgType: "chat",
          bodyMd: `实质性协作意见 ${i + 1}`,
        },
        { memberId: [director, b1, b2, b3][i % 4]!.memberId, isBot: true },
      );
    }
    const groupCheck = server.ctx.orgGuardrailService.checkPreTurnGuardrails({
      projectId: project.id,
      memberId: b1.memberId,
      threadId: dyn.thread.id,
      hopCount: 1,
      isDirector: false,
      triggerKind: "message",
      triggerSenderKind: "bot",
    });
    expect(groupCheck.allowed).toBe(true);
  });

  it("P2-1 & P2-2 & P2-8: preserves numeric cachedInputTokens (redacts strings), propagates traceId/workItemId via AsyncLocalStorage, and emits progress_updated instead of noop status_changed", async () => {
    // P2-1 strict number-only token preservation
    const redacted = diagnostics.redactSensitiveValue({
      cachedInputTokens: 4200,
      cacheReadTokens: 150,
      cacheWriteTokens: 20,
      inputTokens: 1000,
      outputTokens: 200,
      secretToken: "super-secret",
      cachedInputTokensAsString: "sk-secret-value-1234567890",
      inputTokensString: "oops-not-a-number",
    }) as Record<string, unknown>;
    expect(redacted.cachedInputTokens).toBe(4200);
    expect(redacted.cacheReadTokens).toBe(150);
    expect(redacted.cacheWriteTokens).toBe(20);
    expect(redacted.secretToken).toBe("[REDACTED]");
    expect(redacted.inputTokensString).toBe("[REDACTED]");

    const strTokenObj = diagnostics.redactSensitiveValue({
      cachedInputTokens: "should-be-redacted",
    }) as Record<string, unknown>;
    expect(strTokenObj.cachedInputTokens).toBe("[REDACTED]");

    // P2-2 AsyncLocalStorage trace propagation
    const runWithDiagContext = (
      diagnostics as unknown as {
        runWithDiagContext?: <T>(
          ctx: { traceId?: string; spanId?: string; workItemId?: string },
          fn: () => T,
        ) => T;
      }
    ).runWithDiagContext;
    expect(typeof runWithDiagContext).toBe("function");

    const { server, dataDir } = await bootTestServer();
    const project = server.ctx.projectService.createProject({
      slug: "diag-130-test",
      name: "Diag 130",
      engineType: "web",
    });
    const admin = server.db
      .prepare("SELECT id FROM members WHERE kind = 'human' LIMIT 1")
      .get() as { id: string };
    const wi = server.ctx.workItemService.createWorkItem(
      project.id,
      { title: "进度日志去噪", ownerMemberId: admin.id },
      { memberId: admin.id },
    );

    runWithDiagContext!(
      { traceId: "trc_root_130", workItemId: wi.id },
      () => {
        recordWorkerTurnUsage(
          { deps: { db: server.db } } as never,
          { id: "tkt-diag-130", projectId: project.id, missionId: null, itemId: wi.id },
          {
            inputTokens: 1000,
            cachedInputTokens: 600,
            outputTokens: 200,
            totalTokens: 1800,
            costUsd: 0.01,
            usageSource: "provider_actual",
          },
          "unit_test",
        );
      },
    );

    // P2-2: worker.tool_call emitted via McpSession must inherit traceId and workItemId
    const gateway = server.schedulingOrchestrator.mcpGateway;
    if (gateway.getPort() === null) await gateway.start();
    const workerToken = gateway.issueToken({
      role: "worker",
      projectId: project.id,
      ticketId: "tkt-diag-130",
      assignmentId: "asg-diag-130",
      workItemId: wi.id,
      traceId: "trc_root_130",
    });
    await fetch(gateway.getHttpMcpUrl(workerToken), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "worker_read_context", arguments: {} },
      }),
    });

    // P2-8: progress update must emit work_item.progress_updated, NOT noop status_changed
    server.ctx.workItemService.updateWorkItem(
      project.id,
      wi.id,
      { expectedVersion: wi.version, progressPct: 40 },
      { memberId: admin.id },
    );

    const entries = readAllNdjson(path.join(dataDir, "logs", "diagnostics"));
    const usageEntry = entries.find(
      (e) => e.event === "tokens.usage" && e.ticketId === "tkt-diag-130",
    );
    expect(usageEntry?.traceId).toBe("trc_root_130");
    expect(usageEntry?.workItemId).toBe(wi.id);
    expect(usageEntry?.tokens?.cached).toBe(600);
    expect((usageEntry?.payload as Record<string, unknown>)?.cachedInputTokens).toBe(600);

    const workerToolCallEntry = entries.find(
      (e) =>
        e.event === "worker.tool_call" &&
        e.ticketId === "tkt-diag-130",
    );
    expect(workerToolCallEntry?.traceId).toBe("trc_root_130");
    expect(workerToolCallEntry?.workItemId).toBe(wi.id);

    const progressEvents = entries.filter((e) => e.workItemId === wi.id && e.event === "work_item.progress_updated");
    expect(progressEvents.length).toBeGreaterThanOrEqual(1);
    const noopStatusEvents = entries.filter(
      (e) =>
        e.workItemId === wi.id &&
        e.event === "work_item.status_changed" &&
        (e.payload as Record<string, unknown>)?.from ===
          (e.payload as Record<string, unknown>)?.to,
    );
    expect(noopStatusEvents).toHaveLength(0);
  });
});
