import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProjectExecutionTraceSchema } from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { callMcpTool, FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix = "gamestudio-trace-test-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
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

async function setupServerWithFakeAcp(fakeDriver: FakeAcpDriver) {
  const dataDir = createTempDir("gs-trace-srv-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "test-password-123",
    STUDIO_TOKEN_SECRET: "trace-test-secret-0123456789abcdef",
  });
  const server = await buildServer(config, {
    runtimeDriver: fakeDriver,
  });
  const httpBase = await server.app.listen({ port: 0, host: "127.0.0.1" });
  cleanups.push(async () => {
    await server.close();
  });

  const loginRes = await fetch(`${httpBase}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: "admin",
      password: "test-password-123",
    }),
  });
  const cookie = loginRes.headers.get("set-cookie")?.split(";")[0] ?? "";

  return { server, dataDir, httpBase, cookie };
}

describe("Execution Trace & Collaboration Network", () => {
  it("1. records persisted execution trace, exposes coordinator/worker executors & models in /dispatch and /dispatch/trace, and supports batch filtering", async () => {
    const fakeDriver = new FakeAcpDriver();

    fakeDriver.onCoordinatorTurn = async ({ mcpHttpUrl, prompt }) => {
      const triggerMatch = /\[triggerId=([^\]]+)\]/.exec(prompt);
      const triggerId = triggerMatch?.[1] ?? "trg-trace-1";

      const res1 = (await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId,
            title: "梳理战斗系统规则",
            mandate: "编写战斗规则策划案并输出 docs/design/combat.md",
            roleLabel: "策划",
            workspaceMode: "serial_shared",
            providerId: "opencode2",
            modelId: "claude-sonnet-4",
          },
        ],
      })) as { results: Array<{ ticketId?: string }> };
      const designTicketId = res1.results[0]?.ticketId;
      expect(designTicketId).toBeTruthy();

      await callMcpTool(mcpHttpUrl!, "coord_route", {
        decisions: [
          {
            kind: "accept",
            triggerId: `${triggerId}-2`,
            title: "实现核心战斗系统架构",
            mandate: "实现核心战斗系统架构并验证单测",
            roleLabel: "技术",
            workspaceMode: "serial_shared",
            dependsOn: [designTicketId!],
            providerId: "antigravity",
            modelId: null,
          },
        ],
      });
    };

    fakeDriver.onWorkerSession = async ({ mcpHttpUrl, initialPrompt }) => {
      if (initialPrompt.includes("梳理战斗系统规则")) {
        await callMcpTool(mcpHttpUrl!, "worker_report", {
          state: "blocked",
          summary: "等待节奏确认",
          humanAction: "请确认战斗节奏偏慢还是偏快？",
        });
      } else if (initialPrompt.includes("实现核心战斗系统架构")) {
        await callMcpTool(mcpHttpUrl!, "worker_report", {
          state: "ready",
          summary: "已完成核心战斗架构实现并自检通过。",
        });
      }
    };

    fakeDriver.onWorkerPrompt = async ({ mcpHttpUrl, text }) => {
      if (text.includes("补一条先手速度规则")) {
        await callMcpTool(mcpHttpUrl!, "worker_report", {
          state: "ready",
          summary: "策划案已定稿。",
        });
      }
    };

    const { httpBase, cookie } = await setupServerWithFakeAcp(fakeDriver);

    const patchSettingsRes = await fetch(`${httpBase}/api/studio/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        dispatcherAgent: "opencode2",
        dispatcherModel: "gpt-4.1",
        workerAgent: "antigravity",
      }),
    });
    expect(patchSettingsRes.status).toBe(200);

    const repoDir = createTempDir("trace-proj-repo-");
    fs.mkdirSync(path.join(repoDir, ".git"), { recursive: true });
    fs.mkdirSync(path.join(repoDir, "docs", "design"), { recursive: true });
    fs.writeFileSync(path.join(repoDir, "docs", "design", "combat.md"), "# Combat\n", "utf8");

    const createRes = await fetch(`${httpBase}/api/dispatch/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        name: "TraceTestGame",
        engineType: "web",
        localPath: repoDir,
        autoStart: false,
        idea: "做一款回合策略游戏",
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { project: { id: string } };
    const projectId = created.project.id;

    // 1) 发送需求 -> 总控派发 策划 (opencode2 + claude-sonnet-4) -> 技术 (antigravity + 默认模型)
    const msgRes = await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "请规划并实现核心战斗系统" }),
    });
    expect(msgRes.status).toBe(202);

    // 2) 等待 progress_capsule（2 个工单）与策划发起的 decision_card 就绪
    let midState!: {
      messages: Array<{ id: string; kind: string; status: string; payload: Record<string, unknown> }>;
      jobs: Array<{
        id: string;
        roleLabel: string;
        agentId: string;
        modelId: string | null;
        effectiveModelLabel?: string;
        dependsOnJobIds: string[];
      }>;
    };
    await vi.waitFor(async () => {
      const midStateRes = await fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
        headers: { Cookie: cookie },
      });
      expect(midStateRes.status).toBe(200);
      midState = (await midStateRes.json()) as typeof midState;
      const cap = midState.messages.find((m) => m.kind === "progress_capsule");
      const capJobs = (cap?.payload?.jobs as Array<Record<string, unknown>> | undefined) ?? [];
      const dec = midState.messages.find(
        (m) => m.kind === "decision_card" && m.status === "pending_decision",
      );
      expect(cap).toBeDefined();
      expect(capJobs).toHaveLength(2);
      expect(dec).toBeDefined();
    }, { timeout: 5000 });

    const capsuleMsg = midState.messages.find((m) => m.kind === "progress_capsule")!;
    expect(capsuleMsg.payload.dispatcherAgent).toBe("opencode2");
    expect(capsuleMsg.payload.dispatcherModelLabel).toBe("gpt-4.1");
    const capsuleJobs = capsuleMsg.payload.jobs as Array<Record<string, unknown>>;
    expect(capsuleJobs[0]).toMatchObject({
      roleLabel: "策划",
      agentId: "opencode2",
      modelId: "claude-sonnet-4",
      effectiveModelLabel: "claude-sonnet-4",
    });
    expect(capsuleJobs[1]).toMatchObject({
      roleLabel: "技术",
      agentId: "antigravity",
    });
    expect(Array.isArray(capsuleJobs[1]!.dependsOnJobIds)).toBe(true);
    expect((capsuleJobs[1]!.dependsOnJobIds as string[]).length).toBe(1);

    const decisionMsg = midState.messages.find(
      (m) => m.kind === "decision_card" && m.status === "pending_decision",
    )!;
    const designJob = midState.jobs.find((j) => j.roleLabel === "策划")!;
    const techJob = midState.jobs.find((j) => j.roleLabel === "技术")!;

    // 3) 创作者拍板决策 + 对策划 steer 插话 -> 策划完成 -> 下游技术自动拉起并完成
    const resolveRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/decisions/${decisionMsg.id}/resolve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ choice: "偏快节奏", customNote: "3 回合分胜负" }),
      },
    );
    expect(resolveRes.status).toBe(200);

    const steerRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/workers/${designJob.id}/steer`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ message: "补一条先手速度规则", interrupt: false }),
      },
    );
    expect(steerRes.status).toBe(200);

    await vi.waitFor(async () => {
      const ticketsRes = await fetch(
        `${httpBase}/api/projects/${projectId}/scheduling/tickets`,
        { headers: { Cookie: cookie } },
      );
      expect(ticketsRes.status).toBe(200);
      const ticketsJson = (await ticketsRes.json()) as {
        tickets: Array<{ id: string; status: string }>;
      };
      expect(ticketsJson.tickets).toHaveLength(2);
      expect(ticketsJson.tickets.every((t) => t.status === "merged")).toBe(true);
    }, { timeout: 5000 });

    // 4) 查询 /dispatch/trace 并严格按 @gamestudio/protocol Zod Schema 校验
    const traceRes = await fetch(`${httpBase}/api/projects/${projectId}/dispatch/trace`, {
      headers: { Cookie: cookie },
    });
    expect(traceRes.status).toBe(200);
    const rawTrace = await traceRes.json();
    const trace = ProjectExecutionTraceSchema.parse(rawTrace);

    expect(trace.projectId).toBe(projectId);
    expect(trace.selectedBatchId).toBe(capsuleMsg.id);
    expect(trace.coordinator).toMatchObject({
      agentId: "opencode2",
      modelId: "gpt-4.1",
      effectiveModelLabel: "gpt-4.1",
      modelSource: "studio_setting",
    });

    const coordNode = trace.nodes.find((n) => n.id === "coordinator")!;
    const designNode = trace.nodes.find((n) => n.id === `worker:${designJob.id}`)!;
    const techNode = trace.nodes.find((n) => n.id === `worker:${techJob.id}`)!;
    expect(coordNode).toBeDefined();
    expect(designNode.agentId).toBe("opencode2");
    expect(designNode.effectiveModelLabel).toBe("claude-sonnet-4");
    expect(techNode.agentId).toBe("antigravity");
    expect(techNode.effectiveModelLabel).toBe("默认模型");
    expect(techNode.dependsOnJobIds).toEqual([designJob.id]);

    expect(
      trace.edges.some((e) => e.fromNodeId === "user" && e.toNodeId === "coordinator" && e.kind === "request"),
    ).toBe(true);
    expect(
      trace.edges.some((e) => e.fromNodeId === "coordinator" && e.toNodeId === `worker:${designJob.id}` && e.kind === "dispatch"),
    ).toBe(true);
    expect(
      trace.edges.some((e) => e.fromNodeId === `worker:${designJob.id}` && e.toNodeId === `worker:${techJob.id}` && e.kind === "dependency"),
    ).toBe(true);
    expect(
      trace.edges.some((e) => e.fromNodeId === `worker:${designJob.id}` && e.toNodeId === "coordinator" && e.kind === "question"),
    ).toBe(true);
    expect(
      trace.edges.some((e) => e.fromNodeId === "user" && e.toNodeId === `worker:${designJob.id}` && e.kind === "steer"),
    ).toBe(true);
    expect(
      trace.edges.some((e) => e.fromNodeId === `worker:${techJob.id}` && e.toNodeId === "coordinator" && e.kind === "report"),
    ).toBe(true);
    expect(
      trace.edges.some((e) => e.fromNodeId === "coordinator" && e.toNodeId === "user" && e.kind === "outcome"),
    ).toBe(true);

    const kinds = trace.steps.map((s) => s.kind);
    expect(kinds).toContain("user_request");
    expect(kinds).toContain("coordinator_plan_done");
    expect(kinds).toContain("worker_queued");
    expect(kinds).toContain("worker_started");
    expect(kinds).toContain("worker_question");
    expect(kinds).toContain("decision_resolved");
    expect(kinds).toContain("worker_steer");
    expect(kinds).toContain("worker_completed");
    expect(kinds).toContain("outcome_synthesized");
    for (let i = 1; i < trace.steps.length; i += 1) {
      expect(trace.steps[i]!.seq).toBe(i + 1);
      expect(trace.steps[i]!.timestamp).toBeGreaterThanOrEqual(trace.steps[i - 1]!.timestamp);
    }

    const filteredRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/trace?capsuleMessageId=${encodeURIComponent(capsuleMsg.id)}`,
      { headers: { Cookie: cookie } },
    );
    expect(filteredRes.status).toBe(200);
    const badScopeRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/trace?scope=invalid_scope`,
      { headers: { Cookie: cookie } },
    );
    expect(badScopeRes.status).toBe(400);
  });

  it("2. synthesizes legacy execution trace and hydrates old progress_capsule payloads when no dispatch_execution_events rows exist", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { server, httpBase, cookie } = await setupServerWithFakeAcp(fakeDriver);

    const createRes = await fetch(`${httpBase}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        slug: "legacy-trace-game",
        name: "LegacyTraceGame",
        engineType: "web",
      }),
    });
    expect(createRes.status).toBe(201);
    const project = (await createRes.json()) as { project: { id: string } };
    const projectId = project.project.id;

    const now = Date.now() - 60_000;
    server.db
      .prepare(
        `INSERT INTO project_dispatch_threads (
          project_id, orca_environment, dispatcher_agent, dispatcher_model, status, active_goal, latest_digest, created_at, updated_at
        ) VALUES (?, 'local', 'opencode2', '', 'new_outcome', '历史任务回填', '已完成', ?, ?)
        ON CONFLICT(project_id) DO UPDATE SET dispatcher_agent = 'opencode2', dispatcher_model = ''`,
      )
      .run(projectId, now, now + 30_000);

    const legacyCapId = "legacy-capsule-1";
    const job1Id = "legacy-job-1";
    const job2Id = "legacy-job-2";

    server.db
      .prepare(
        `INSERT INTO dispatch_messages (id, project_id, role, kind, content_md, payload_json, status, created_at)
         VALUES (?, ?, 'user', 'text', '做一个像素肉鸽', '{}', 'sent', ?)`,
      )
      .run("legacy-u1", projectId, now);

    server.db
      .prepare(
        `INSERT INTO dispatch_messages (id, project_id, role, kind, content_md, payload_json, status, created_at)
         VALUES (?, ?, 'dispatcher', 'progress_capsule', '后台协同进度：2/2 完成', ?, 'sent', ?)`,
      )
      .run(
        legacyCapId,
        projectId,
        JSON.stringify({
          totalJobs: 2,
          jobs: [
            { id: job1Id, taskTitle: "玩法规则定稿", roleLabel: "策划", status: "done", attemptNo: 1 },
            { id: job2Id, taskTitle: "网页原型实现", roleLabel: "技术", status: "done", attemptNo: 1 },
          ],
        }),
        now + 1000,
      );

    server.db
      .prepare(
        `INSERT INTO orca_worker_jobs (
          id, project_id, dispatch_message_id, orca_environment, orca_run_id, orca_dispatch_id,
          task_title, role_label, agent_id, model_id, worktree_mode, skill_ids_json,
          spec_md, depends_on_job_ids_json, attempt_no, max_auto_heal_rounds,
          status, model_tier, result_summary, started_at, created_at, updated_at, finished_at
        ) VALUES
          (?, ?, ?, 'local', NULL, 'wrk-old-1', '玩法规则定稿', '策划', 'opencode2', 'claude-sonnet-4', 'serial_shared', '[]', '# Spec 1', '[]', 1, 2, 'done', 't2', '规则完成', ?, ?, ?, ?),
          (?, ?, ?, 'local', NULL, 'wrk-old-2', '网页原型实现', '技术', 'antigravity', NULL, 'isolated_worktree', '[]', '# Spec 2', ?, 1, 2, 'done', 't3', '原型完成', ?, ?, ?, ?)`,
      )
      .run(
        job1Id,
        projectId,
        legacyCapId,
        now + 2000,
        now + 1500,
        now + 10_000,
        now + 10_000,
        job2Id,
        projectId,
        legacyCapId,
        JSON.stringify([job1Id]),
        now + 11_000,
        now + 1500,
        now + 25_000,
        now + 25_000,
      );

    server.db
      .prepare(
        `INSERT INTO dispatch_messages (id, project_id, role, kind, content_md, payload_json, status, created_at)
         VALUES (?, ?, 'dispatcher', 'outcome_card', '全部完成', ?, 'sent', ?)`,
      )
      .run(
        "legacy-outcome-1",
        projectId,
        JSON.stringify({ capsuleMessageId: legacyCapId, anyFailed: false }),
        now + 26_000,
      );

    const dispatchRes = await fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
      headers: { Cookie: cookie },
    });
    expect(dispatchRes.status).toBe(200);
    const dispatchJson = (await dispatchRes.json()) as {
      messages: Array<{ id: string; payload: Record<string, unknown> }>;
      jobs: Array<{ id: string; effectiveModelLabel?: string; modelSource?: string }>;
    };
    const hydratedCapsule = dispatchJson.messages.find((m) => m.id === legacyCapId)!;
    expect(hydratedCapsule.payload.dispatcherAgent).toBe("opencode2");
    expect(hydratedCapsule.payload.dispatcherModelLabel).toBe("默认模型");
    const hydratedJobs = hydratedCapsule.payload.jobs as Array<Record<string, unknown>>;
    expect(hydratedJobs[0]).toMatchObject({
      agentId: "opencode2",
      effectiveModelLabel: "claude-sonnet-4",
      modelTier: "t2",
    });
    expect(hydratedJobs[1]).toMatchObject({
      agentId: "antigravity",
      effectiveModelLabel: "默认模型",
      modelTier: "t3",
    });

    const traceRes = await fetch(`${httpBase}/api/projects/${projectId}/dispatch/trace`, {
      headers: { Cookie: cookie },
    });
    expect(traceRes.status).toBe(200);
    const trace = ProjectExecutionTraceSchema.parse(await traceRes.json());
    expect(trace.nodes.some((n) => n.id === `worker:${job1Id}` && n.agentId === "opencode2")).toBe(true);
    expect(trace.nodes.some((n) => n.id === `worker:${job2Id}` && n.effectiveModelLabel === "默认模型")).toBe(true);
    expect(
      trace.edges.some((e) => e.fromNodeId === `worker:${job1Id}` && e.toNodeId === `worker:${job2Id}` && e.kind === "dependency"),
    ).toBe(true);
    expect(trace.steps.some((s) => s.source === "synthesized" && s.kind === "worker_completed")).toBe(true);
    expect(trace.steps.some((s) => s.kind === "outcome_synthesized")).toBe(true);
  });

  it("3. exposes self-hosted ACP runtime status and discovered opencode2 & antigravity providers", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { httpBase, cookie } = await setupServerWithFakeAcp(fakeDriver);

    const statusRes = await fetch(`${httpBase}/api/runtime/status`, {
      headers: { Cookie: cookie },
    });
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as {
      status: {
        reachable: boolean;
        driverName: string;
        providers: Array<{ id: string }>;
      };
    };
    expect(statusJson.status.reachable).toBe(true);
    expect(statusJson.status.driverName).toBe("acp");
    expect(statusJson.status.providers.map((p) => p.id)).toEqual(
      expect.arrayContaining(["opencode2", "antigravity"]),
    );

    const providersRes = await fetch(`${httpBase}/api/runtime/providers`, {
      headers: { Cookie: cookie },
    });
    expect(providersRes.status).toBe(200);
    const providersJson = (await providersRes.json()) as {
      driverName: string;
      providers: Array<{ id: string; available: boolean }>;
    };
    expect(providersJson.driverName).toBe("acp");
    expect(providersJson.providers.find((p) => p.id === "opencode2")?.available).toBe(true);
    expect(providersJson.providers.find((p) => p.id === "antigravity")?.available).toBe(true);
  });

  it("4. supports filtering /dispatch/trace by ticketId and workItemId", async () => {
    const fakeDriver = new FakeAcpDriver();
    const { server, httpBase, cookie } = await setupServerWithFakeAcp(fakeDriver);
    const projRes = await fetch(`${httpBase}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ slug: "trace-filter", name: "轨迹筛选", engineType: "web" }),
    });
    const projectId = (await projRes.json()).project.id as string;
    const now = Date.now();

    const wiRes = await fetch(`${httpBase}/api/projects/${projectId}/work-items`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ title: "目标工作项" }),
    });
    const wiId = (await wiRes.json()).item.id as string;

    server.db
      .prepare(
        `INSERT INTO scheduling_tickets (
           id, project_id, item_id, title, mandate, role_label, status, workspace_mode, provider_id, created_at, updated_at
         ) VALUES
           ('tkt-tf-1', ?, ?, '工单 A', 'A', '开发', 'running', 'isolated_worktree', 'antigravity', ?, ?),
           ('tkt-tf-2', ?, NULL, '工单 B', 'B', '开发', 'running', 'isolated_worktree', 'antigravity', ?, ?)`,
      )
      .run(projectId, wiId, now, now, projectId, now, now);
    server.db
      .prepare(
        `INSERT INTO orca_worker_jobs (
           id, project_id, orca_environment, task_title, role_label, agent_id,
           worktree_mode, spec_md, depends_on_job_ids_json, attempt_no, status, item_id, created_at, updated_at
         ) VALUES
           ('tkt-tf-1', ?, 'local', '工单 A', '开发', 'antigravity', 'isolated_worktree', 'A', '[]', 1, 'running', ?, ?, ?),
           ('tkt-tf-2', ?, 'local', '工单 B', '开发', 'antigravity', 'isolated_worktree', 'B', '[]', 1, 'running', NULL, ?, ?)`,
      )
      .run(projectId, wiId, now, now, projectId, now, now);
    server.db
      .prepare(
        `INSERT INTO dispatch_execution_events (
           id, project_id, job_id, kind, from_node_id, to_node_id, actor_role, title, detail_md, status, payload_json, created_at
         ) VALUES
           ('ev-tf-1', ?, 'tkt-tf-1', 'worker_started', 'coordinator', 'worker:tkt-tf-1', '开发', '事件 A', '', 'running', '{}', ?),
           ('ev-tf-2', ?, 'tkt-tf-2', 'worker_started', 'coordinator', 'worker:tkt-tf-2', '开发', '事件 B', '', 'running', '{}', ?)`,
      )
      .run(projectId, now, projectId, now);

    const byTicket = await (
      await fetch(`${httpBase}/api/projects/${projectId}/dispatch/trace?ticketId=tkt-tf-2`, {
        headers: { Cookie: cookie },
      })
    ).json();
    expect(byTicket.steps.map((s: { title: string }) => s.title)).toEqual(["事件 B"]);
    expect(byTicket.nodes.some((n: { id: string }) => n.id === "worker:tkt-tf-1")).toBe(false);

    const byWi = await (
      await fetch(`${httpBase}/api/projects/${projectId}/dispatch/trace?workItemId=${wiId}`, {
        headers: { Cookie: cookie },
      })
    ).json();
    expect(byWi.steps.map((s: { title: string }) => s.title)).toEqual(["事件 A"]);
    expect(byWi.nodes.some((n: { id: string }) => n.id === "worker:tkt-tf-2")).toBe(false);
  });
});
