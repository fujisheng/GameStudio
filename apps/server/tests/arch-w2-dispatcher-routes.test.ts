import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import {
  ServerToRunnerMessageSchema,
  type RunnerToServerMessage,
  type ServerToRunnerMessage,
} from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix = "gs-w2-disp-"): string {
  const base = fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir();
  const dir = fs.mkdtempSync(path.join(base, prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

async function startTestServer(listen = false) {
  const dataDir = createTempDir("gs-w2-disp-srv-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "test-password-123",
    STUDIO_TOKEN_SECRET: "w2-disp-hmac-secret-0123456789abcdef",
    STUDIO_TRANSCRIPT_FLUSH_MS: "100",
  });
  const server = await buildServer(config, {
    runtimeDriver: new FakeAcpDriver(),
  });
  let httpBase = "";
  let wsBase = "";
  if (listen) {
    httpBase = await server.app.listen({ port: 0, host: "127.0.0.1" });
    wsBase = httpBase.replace("http://", "ws://");
  } else {
    await server.app.ready();
  }
  cleanups.push(async () => {
    await server.close();
  });

  const loginRes = await server.app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { username: "admin", password: "test-password-123" },
  });
  const setCookie = loginRes.headers["set-cookie"];
  const rawCookie = Array.isArray(setCookie)
    ? setCookie[0] ?? ""
    : typeof setCookie === "string"
      ? setCookie
      : "";
  const cookie = rawCookie.split(";")[0] ?? "";
  const userRow = server.db
    .prepare("SELECT id FROM users WHERE username = 'admin' LIMIT 1")
    .get() as { id: string };

  return {
    server,
    dataDir,
    httpBase,
    wsBase,
    cookie,
    adminUserId: userRow.id,
  };
}

async function connectFakeRunner(params: {
  httpBase: string;
  wsBase: string;
  cookie: string;
  name: string;
  installedAgents: string[];
  projectId?: string;
  localPath?: string;
}) {
  const tokRes = await fetch(`${params.httpBase}/api/runner-tokens`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: params.cookie,
    },
    body: JSON.stringify({ name: params.name }),
  });
  const tokJson = (await tokRes.json()) as { plainToken: string };
  const ws = new WebSocket(`${params.wsBase}/ws/runner`, {
    headers: { Authorization: `Bearer ${tokJson.plainToken}` },
  });
  const received: ServerToRunnerMessage[] = [];
  const waiters: Array<{
    pred: (m: ServerToRunnerMessage) => boolean;
    resolve: (m: ServerToRunnerMessage) => void;
  }> = [];

  await new Promise<void>((resolve, reject) => {
    ws.on("error", reject);
    ws.on("open", () => {
      const reg: RunnerToServerMessage = {
        type: "runner.register",
        name: params.name,
        os: "darwin",
        arch: "arm64",
        adapterType: "native-cli",
        installedAgents: params.installedAgents,
        capabilities: [],
        maxConcurrentRuns: 4,
        resourcePools: { "host:unity-slot": 1 },
        bindings:
          params.projectId && params.localPath
            ? [
                {
                  projectId: params.projectId,
                  localPath: params.localPath,
                  accessible: true,
                },
              ]
            : [],
      };
      ws.send(JSON.stringify(reg));
      resolve();
    });
    ws.on("message", (buf) => {
      const parsed = ServerToRunnerMessageSchema.safeParse(
        JSON.parse(buf.toString("utf8")),
      );
      if (!parsed.success) return;
      received.push(parsed.data);
      for (let i = waiters.length - 1; i >= 0; i--) {
        if (waiters[i]!.pred(parsed.data)) {
          const w = waiters.splice(i, 1)[0]!;
          w.resolve(parsed.data);
        }
      }
    });
  });

  const waitForMsg = (
    pred: (m: ServerToRunnerMessage) => boolean,
    timeoutMs = 3000,
  ) => {
    const hit = received.find(pred);
    if (hit) return Promise.resolve(hit);
    return new Promise<ServerToRunnerMessage>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("Timed out waiting for runner message")),
        timeoutMs,
      );
      waiters.push({
        pred,
        resolve: (m) => {
          clearTimeout(timer);
          resolve(m);
        },
      });
    });
  };

  return {
    ws,
    send: (msg: RunnerToServerMessage) => ws.send(JSON.stringify(msg)),
    waitForMsg,
  };
}

function collectSourceFiles(rootDir: string): string[] {
  if (!fs.existsSync(rootDir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
    const full = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(full));
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      results.push(full);
    }
  }
  return results;
}

describe("Arch W2-4: Dispatcher transactions, async FS, route layering, and WsHub discussionRuns bounds", () => {
  it("wraps updateSettings, updateModelCatalogOverrides, createCraftProject, and convertReportAnnotationsToTasks in SQLite transactions", async () => {
    const { server, adminUserId } = await startTestServer(false);
    const { db, dispatcherService } = server;

    // 1. updateSettings rolls back studio_settings if project_dispatch_threads update aborts
    const prevSettings = dispatcherService.getSettings();
    db.exec(`
      CREATE TRIGGER fail_thread_update
      BEFORE UPDATE ON project_dispatch_threads
      BEGIN
        SELECT RAISE(ABORT, 'injected_thread_update_fail');
      END;
    `);
    // Ensure at least one thread row exists so the UPDATE fires the trigger
    const seedProj = server.ctx.projectService.createProject({
      slug: "tx-settings-proj",
      name: "TxSettingsProj",
      engineType: "web",
    });
    dispatcherService.getThreadState(seedProj.id);

    expect(() =>
      dispatcherService.updateSettings({
        dispatcherAgent: "codex",
        dispatcherModel: "gpt-tx-rollback",
      }),
    ).toThrow(/injected_thread_update_fail/);

    db.exec("DROP TRIGGER fail_thread_update;");
    const afterSettings = dispatcherService.getSettings();
    expect(afterSettings.dispatcherAgent).toBe(prevSettings.dispatcherAgent);
    expect(afterSettings.dispatcherModel).toBe(prevSettings.dispatcherModel);

    // 2. updateModelCatalogOverrides rolls back on trigger abort (v2/legacy and v3)
    const beforeOverridesRow = db
      .prepare(
        "SELECT dispatch_schema_version, model_catalog_overrides_json, model_pool_json FROM studio_settings WHERE id = 'default'",
      )
      .get() as {
      dispatch_schema_version: number;
      model_catalog_overrides_json: string | null;
      model_pool_json: string | null;
    };
    db.exec(`
      CREATE TRIGGER fail_studio_settings_update
      BEFORE UPDATE ON studio_settings
      BEGIN
        SELECT RAISE(ABORT, 'injected_catalog_fail');
      END;
    `);
    await expect(
      dispatcherService.updateModelCatalogOverrides({
        overrides: { "codex::gpt-5": { enabled: false } },
      }),
    ).rejects.toThrow(/injected_catalog_fail/);
    db.exec("DROP TRIGGER fail_studio_settings_update;");
    const afterOverridesRow = db
      .prepare(
        "SELECT dispatch_schema_version, model_catalog_overrides_json, model_pool_json FROM studio_settings WHERE id = 'default'",
      )
      .get() as {
      dispatch_schema_version: number;
      model_catalog_overrides_json: string | null;
      model_pool_json: string | null;
    };
    expect(afterOverridesRow).toEqual(beforeOverridesRow);

    // 3. createCraftProject rolls back projects row if project_dispatch_threads insert aborts
    db.exec(`
      CREATE TRIGGER fail_thread_insert
      BEFORE INSERT ON project_dispatch_threads
      BEGIN
        SELECT RAISE(ABORT, 'injected_thread_insert_fail');
      END;
    `);
    await expect(
      dispatcherService.createCraftProject(
        {
          name: "RollbackCraft",
          idea: "测试建项目事务回滚",
          engineType: "web",
          autoStart: false,
        },
        adminUserId,
      ),
    ).rejects.toThrow(/injected_thread_insert_fail/);
    db.exec("DROP TRIGGER fail_thread_insert;");
    const orphanProject = db
      .prepare("SELECT id FROM projects WHERE slug = 'rollbackcraft'")
      .get();
    expect(orphanProject).toBeUndefined();

    // 4. convertReportAnnotationsToTasks rolls back dispatch_messages if conversion insert aborts
    dispatcherService.upsertProjectTaskReport(seedProj.id, "job-tx-1", {
      schemaVersion: 1,
      reportKind: "qa_verify",
      title: "事务测试报告",
      executiveSummary: "测试批注转任务回滚原子性",
      summaryBullets: ["验证无孤儿消息"],
    });
    const createdAnn = dispatcherService.createReportAnnotation(
      seedProj.id,
      {
        targetKind: "task_report",
        targetKey: "job-tx-1",
        kind: "issue",
        commentMd: "请修正回滚测试项",
        anchor: {
          mode: "text_selection",
          selectedText: "验证无孤儿消息",
          prefix: "",
          suffix: "",
        },
      },
      "admin",
    );
    const msgCountBefore = (
      db
        .prepare("SELECT COUNT(*) AS cnt FROM dispatch_messages WHERE project_id = ?")
        .get(seedProj.id) as { cnt: number }
    ).cnt;

    db.exec(`
      CREATE TRIGGER fail_conversion_insert
      BEFORE INSERT ON report_annotation_conversions
      BEGIN
        SELECT RAISE(ABORT, 'injected_conversion_fail');
      END;
    `);
    expect(() =>
      dispatcherService.convertReportAnnotationsToTasks(seedProj.id, {
        targetKind: "task_report",
        targetKey: "job-tx-1",
        annotationIds: [createdAnn.annotation.id],
      }),
    ).toThrow(/injected_conversion_fail/);
    db.exec("DROP TRIGGER fail_conversion_insert;");

    const msgCountAfter = (
      db
        .prepare("SELECT COUNT(*) AS cnt FROM dispatch_messages WHERE project_id = ?")
        .get(seedProj.id) as { cnt: number }
    ).cnt;
    expect(msgCountAfter).toBe(msgCountBefore);
    const annRow = db
      .prepare("SELECT status FROM report_annotations WHERE id = ?")
      .get(createdAnn.annotation.id) as { status: string };
    expect(annRow.status).toBe("open");
  });

  it("reads screenshots asynchronously via getThreadStateAsync, keeps getThreadState sync, and removes readdirSync from dispatcher", async () => {
    const { server, cookie } = await startTestServer(false);
    const projRes = await server.app.inject({
      method: "POST",
      url: "/api/dispatch/projects",
      headers: { cookie },
      payload: {
        name: "AsyncShotsGame",
        idea: "测试异步读取截图目录",
        engineType: "web",
        autoStart: false,
      },
    });
    expect(projRes.statusCode).toBe(201);
    const { project } = projRes.json() as {
      project: { id: string; settings: { starterWebDir?: string } };
    };
    const starterDir = project.settings.starterWebDir!;
    const shotsDir = path.join(starterDir, "docs", "screenshots");
    fs.mkdirSync(shotsDir, { recursive: true });
    fs.writeFileSync(path.join(shotsDir, "shot-2.webp"), "webp");
    fs.writeFileSync(path.join(shotsDir, "shot-1.png"), "png");
    fs.writeFileSync(path.join(shotsDir, "ignore.txt"), "txt");

    // Sync getThreadState remains backward-compatible and non-Promise
    const syncState = server.dispatcherService.getThreadState(project.id);
    expect(typeof (syncState as { then?: unknown }).then).not.toBe("function");
    expect(syncState.thread.projectId).toBe(project.id);

    // HTTP GET /api/projects/:projectId/dispatch uses async screenshot loading
    const dispatchRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/dispatch`,
      headers: { cookie },
    });
    expect(dispatchRes.statusCode).toBe(200);
    const dispatchJson = dispatchRes.json() as {
      screenshots?: Array<{ name: string; url: string }>;
    };
    expect(dispatchJson.screenshots?.map((s) => s.name)).toEqual([
      "shot-1.png",
      "shot-2.webp",
    ]);

    // Static check: zero readdirSync in dispatcher-service.ts or services/dispatcher/**
    const dispatcherDir = path.resolve(
      import.meta.dirname,
      "../src/services/dispatcher",
    );
    const files = [
      path.resolve(import.meta.dirname, "../src/services/dispatcher-service.ts"),
      ...collectSourceFiles(dispatcherDir),
    ];
    for (const file of files) {
      const content = fs.readFileSync(file, "utf8");
      expect(content, `readdirSync in ${path.basename(file)}`).not.toMatch(
        /\breaddirSync\b/,
      );
    }
  });

  it("keeps GET /api/projects/:projectId/decisions strictly read-only and reconciles via explicit POST /decisions/reconcile", async () => {
    const { server, cookie } = await startTestServer(false);
    const proj = server.ctx.projectService.createProject({
      slug: "readonly-decisions-proj",
      name: "ReadonlyDecisions",
      engineType: "web",
    });
    const now = Date.now();
    server.db
      .prepare(
        `INSERT INTO scheduling_tickets (
           id, project_id, title, mandate, role_label, status, workspace_mode,
           depends_on_json, provider_id, created_at, updated_at, ended_at
         ) VALUES ('tkt-stale-ro-1', ?, '已合并票据', 'done', '开发', 'merged', 'serial_shared', '[]', 'antigravity', ?, ?, ?)`,
      )
      .run(proj.id, now, now, now);
    server.db
      .prepare(
        `INSERT INTO dispatch_messages (
           id, project_id, role, kind, content_md, payload_json, status, created_at
         ) VALUES ('msg-stale-ro-1', ?, 'dispatcher', 'decision_card', '请确认?', ?, 'pending_decision', ?)`,
      )
      .run(
        proj.id,
        JSON.stringify({
          ticketId: "tkt-stale-ro-1",
          workerJobId: "tkt-stale-ro-1",
          title: "陈旧决策卡",
          question: "是否继续?",
          options: [{ id: "ok", label: "继续" }],
        }),
        now,
      );

    // GET must NOT mutate dispatch_messages
    const getRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${proj.id}/decisions`,
      headers: { cookie },
    });
    expect(getRes.statusCode).toBe(200);
    const rowAfterGet = server.db
      .prepare("SELECT status FROM dispatch_messages WHERE id = 'msg-stale-ro-1'")
      .get() as { status: string };
    expect(rowAfterGet.status).toBe("pending_decision");

    // Explicit POST /decisions/reconcile performs the write
    const reconcileRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${proj.id}/decisions/reconcile`,
      headers: { cookie },
    });
    expect(reconcileRes.statusCode).toBe(200);
    const recJson = reconcileRes.json() as { ok: boolean; reconciledCount: number };
    expect(recJson.ok).toBe(true);
    expect(recJson.reconciledCount).toBeGreaterThanOrEqual(1);

    const rowAfterReconcile = server.db
      .prepare("SELECT status FROM dispatch_messages WHERE id = 'msg-stale-ro-1'")
      .get() as { status: string };
    expect(rowAfterReconcile.status).toBe("superseded");

    const getAfter = await server.app.inject({
      method: "GET",
      url: `/api/projects/${proj.id}/decisions`,
      headers: { cookie },
    });
    expect(getAfter.statusCode).toBe(200);
    expect(getAfter.json().counts.dispatchDecisions).toBe(0);
  });

  it("enforces zero ctx.db and zero sync FS mutations in dispatch and tasks route modules", () => {
    const dispatchRouteFile = path.resolve(
      import.meta.dirname,
      "../src/http/routes/dispatch.routes.ts",
    );
    const dispatchSubDir = path.resolve(
      import.meta.dirname,
      "../src/http/routes/dispatch",
    );
    const tasksRouteFile = path.resolve(
      import.meta.dirname,
      "../src/http/routes/tasks.routes.ts",
    );
    const routeFiles = [
      dispatchRouteFile,
      ...collectSourceFiles(dispatchSubDir),
      tasksRouteFile,
    ];
    for (const file of routeFiles) {
      const content = fs.readFileSync(file, "utf8");
      const name = path.relative(path.resolve(import.meta.dirname, "../src"), file);
      expect(content, `ctx.db in ${name}`).not.toMatch(/\bctx\.db\b/);
      expect(content, `writeFileSync in ${name}`).not.toMatch(/fs\.writeFileSync\b/);
      expect(content, `unlinkSync in ${name}`).not.toMatch(/fs\.unlinkSync\b/);
      expect(content, `realpathSync in ${name}`).not.toMatch(/fs\.realpathSync\b/);
      expect(content, `lstatSync in ${name}`).not.toMatch(/fs\.lstatSync\b/);
    }
  });

  it("serves GET /api/chats, GET /api/tasks/:id, and done-task follow-up chat cleanly via TaskService methods", async () => {
    const { server, httpBase, wsBase, cookie } = await startTestServer(true);
    const proj = server.ctx.projectService.createProject({
      slug: "tasks-svc-proj",
      name: "TasksSvcProj",
      engineType: "unity",
    });
    const workspace = createTempDir("gs-w2-tasks-ws-");
    const fakeRunner = await connectFakeRunner({
      httpBase,
      wsBase,
      cookie,
      name: "Tasks-Followup-Runner",
      installedAgents: ["claude"],
      projectId: proj.id,
      localPath: workspace,
    });
    await new Promise((r) => setTimeout(r, 120));

    const runnerRow = server.db
      .prepare("SELECT id FROM runners WHERE name = 'Tasks-Followup-Runner' LIMIT 1")
      .get() as { id: string };
    const botMember = server.db
      .prepare(
        "SELECT id FROM members WHERE kind = 'agent' AND is_active = 1 LIMIT 1",
      )
      .get() as { id: string };
    const roleRow = server.db
      .prepare("SELECT role_profile_id FROM members WHERE id = ?")
      .get(botMember.id) as { role_profile_id: string };
    server.db
      .prepare(
        "UPDATE members SET agent_override_json = ? WHERE id = ?",
      )
      .run(JSON.stringify({ agentId: "claude" }), botMember.id);
    server.db
      .prepare(
        `INSERT OR IGNORE INTO project_members (
           id, project_id, member_id, role_override_id, enabled
         ) VALUES ('pm-tasks-svc-1', ?, ?, ?, 1)`,
      )
      .run(proj.id, botMember.id, roleRow.role_profile_id);

    const task = server.ctx.taskService.createTask({
      projectId: proj.id,
      title: "已完工任务追问测试",
      taskType: "code",
      assigneeMemberId: botMember.id,
      creatorMemberId: server.ctx.producerMemberId,
      status: "done",
      autoAssign: false,
    });
    const now = Date.now();
    server.db
      .prepare(
        `INSERT INTO task_runs (
           id, project_id, task_id, member_id, attempt_no, run_kind,
           runner_id, adapter_type, agent_id, external_session_id,
           adapter_state_json, synced_skill_hashes_json, status,
           started_at, last_activity_at, ended_at
         ) VALUES ('run-prev-done-1', ?, ?, ?, 1, 'execution', ?, 'native-cli', 'claude', 'ext-sess-1', '{}', '{}', 'succeeded', ?, ?, ?)`,
      )
      .run(proj.id, task.id, botMember.id, runnerRow.id, now - 5000, now - 2000, now - 1000);

    const chatsRes = await fetch(`${httpBase}/api/chats?projectId=${proj.id}`, {
      headers: { Cookie: cookie },
    });
    expect(chatsRes.status).toBe(200);
    const chatsJson = (await chatsRes.json()) as {
      chats: Array<{ task: { id: string } }>;
    };
    expect(chatsJson.chats.some((c) => c.task.id === task.id)).toBe(true);

    const detailRes = await fetch(`${httpBase}/api/tasks/${task.id}`, {
      headers: { Cookie: cookie },
    });
    expect(detailRes.status).toBe(200);
    const detailJson = (await detailRes.json()) as {
      runs: Array<{ id: string }>;
    };
    expect(detailJson.runs.map((r) => r.id)).toEqual(["run-prev-done-1"]);

    const chatRes = await fetch(`${httpBase}/api/tasks/${task.id}/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ messageMd: "请补充说明边界条件" }),
    });
    expect(chatRes.status).toBe(200);
    const chatJson = (await chatRes.json()) as {
      delivered: boolean;
      runId: string | null;
    };
    expect(chatJson.delivered).toBe(true);
    expect(chatJson.runId).toBeTruthy();

    const startMsg = await fakeRunner.waitForMsg(
      (m) => m.type === "run.start" && m.runId === chatJson.runId,
    );
    expect(startMsg.type).toBe("run.start");

    fakeRunner.ws.close();
  });

  it("bounds discussionRuns bufferText/toolEvents and evicts entries on turn_done, cancel, failure, disconnect, and periodic sweep", async () => {
    const { server, httpBase, wsBase, cookie } = await startTestServer(true);
    const fakeRunner = await connectFakeRunner({
      httpBase,
      wsBase,
      cookie,
      name: "Disc-Leak-Runner",
      installedAgents: ["claude"],
    });
    await new Promise((r) => setTimeout(r, 100));

    // Create discussion and stream >512KB text + >200 tool events, then turn_done WITHOUT run.exited
    const discRes = await fetch(`${httpBase}/api/discussions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ title: "内存边界测试讨论", mode: "readonly_plan" }),
    });
    expect(discRes.status).toBe(201);
    const { discussion } = (await discRes.json()) as {
      discussion: { id: string };
    };

    const msgRes = await fetch(`${httpBase}/api/discussions/${discussion.id}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ bodyMd: "输出超长文本与工具事件" }),
    });
    expect(msgRes.status).toBe(200);
    const { runId } = (await msgRes.json()) as { runId: string };
    expect(server.wsHub.getTrackedDiscussionRunCount()).toBe(1);

    const chunk = "A".repeat(120_000);
    for (let i = 1; i <= 6; i++) {
      fakeRunner.send({
        type: "transcript.delta",
        runId,
        seq: i,
        eventKind: "assistant_delta",
        text: chunk,
        ts: Date.now(),
      });
    }
    for (let i = 1; i <= 230; i++) {
      fakeRunner.send({
        type: "transcript.delta",
        runId,
        seq: 100 + i,
        eventKind: "tool_use",
        toolName: "read_file",
        text: `event-${i}-` + "x".repeat(5000),
        ts: Date.now(),
      });
    }
    fakeRunner.send({
      type: "transcript.delta",
      runId,
      seq: 500,
      eventKind: "turn_done",
      ts: Date.now(),
    });
    await new Promise((r) => setTimeout(r, 150));

    // Must be evicted immediately on turn_done even without run.exited
    expect(server.wsHub.getTrackedDiscussionRunCount()).toBe(0);

    const detailRes = await fetch(`${httpBase}/api/discussions/${discussion.id}`, {
      headers: { Cookie: cookie },
    });
    const detail = (await detailRes.json()) as {
      messages: Array<{ senderKind: string; bodyMd: string; toolEvents: Array<{ text?: string }> }>;
    };
    const aiMsg = detail.messages.find((m) => m.senderKind !== "human");
    expect(aiMsg).toBeDefined();
    expect(aiMsg!.bodyMd.length).toBeLessThanOrEqual(512 * 1024 + 128);
    expect(aiMsg!.toolEvents.length).toBeLessThanOrEqual(200);
    expect(aiMsg!.toolEvents[0]?.text?.length ?? 0).toBeLessThanOrEqual(4096);

    // Periodic sweep evicts stale idle runs
    const msgRes2 = await fetch(`${httpBase}/api/discussions/${discussion.id}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ bodyMd: "测试周期回收" }),
    });
    expect(msgRes2.status).toBe(200);
    expect(server.wsHub.getTrackedDiscussionRunCount()).toBe(1);
    server.wsHub.runPeriodicSweep(Date.now() + 31 * 60 * 1000);
    expect(server.wsHub.getTrackedDiscussionRunCount()).toBe(0);

    fakeRunner.ws.close();
  });
});
