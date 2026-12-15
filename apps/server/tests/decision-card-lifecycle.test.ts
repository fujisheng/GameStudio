import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { FakeAcpDriver, callMcpTool } from "./helpers/fake-acp-driver.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix = "gs-dec-lifecycle-"): string {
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

async function setupServerAndProject(opts?: {
  onCoordinatorTurn?: FakeAcpDriver["onCoordinatorTurn"];
  onWorkerSession?: FakeAcpDriver["onWorkerSession"];
  onWorkerPrompt?: FakeAcpDriver["onWorkerPrompt"];
}) {
  const repoDir = createTempDir("gs-repo-");
  fs.mkdirSync(path.join(repoDir, ".git"), { recursive: true });

  const driver = new FakeAcpDriver();
  if (opts?.onCoordinatorTurn) {
    driver.onCoordinatorTurn = opts.onCoordinatorTurn;
  }
  if (opts?.onWorkerSession) {
    driver.onWorkerSession = opts.onWorkerSession;
  }
  if (opts?.onWorkerPrompt) {
    driver.onWorkerPrompt = opts.onWorkerPrompt;
  }

  const dataDir = createTempDir("gs-srv-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "test-password-123",
    STUDIO_TOKEN_SECRET: "decision-lifecycle-secret-0123456789",
  });

  const server = await buildServer(config, { runtimeDriver: driver });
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

  const createRes = await fetch(`${httpBase}/api/dispatch/projects`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      name: "DecisionLifecycleRepo",
      idea: "测试决策确认卡生命周期与自动消退",
      engineType: "web",
      localPath: repoDir,
      autoStart: false,
    }),
  });
  expect(createRes.status).toBe(201);
  const { project } = (await createRes.json()) as { project: { id: string } };
  return { httpBase, cookie, projectId: project.id, server, driver };
}

describe("Decision card lifecycle & stale dismissal", () => {
  it("supersedes coordinator decision_card when producer answers via normal chat and coordinator routes/replies (repro msg-da374c3d-1)", async () => {
    let coordTurn = 0;

    const { httpBase, cookie, projectId } = await setupServerAndProject({
      onCoordinatorTurn: async ({ prompt, mcpHttpUrl }) => {
        coordTurn += 1;
        const triggerMatch = prompt.match(/\[triggerId=([^\]]+)\]/);
        const triggerId = triggerMatch?.[1] ?? `turn-${coordTurn}`;
        if (coordTurn === 1 && mcpHttpUrl) {
          await callMcpTool(mcpHttpUrl, "coord_ask_user", {
            question: "请确认你的 GitHub 用户名以便调研收藏列表",
            options: ["回复 GitHub 用户名", "从本地浏览器读取"],
          });
          return "已发起确认";
        }
        if (coordTurn === 2 && mcpHttpUrl) {
          await callMcpTool(mcpHttpUrl, "coord_route", {
            decisions: [
              {
                kind: "accept",
                triggerId,
                title: "GitHub 收藏调研",
                roleLabel: "AI Dev Research Analyst",
                mandate: "使用本地已登录浏览器调研 GitHub 收藏列表并产出文档",
                workspaceMode: "serial_shared",
              },
            ],
            replyText: "收到，已按你的说明派单执行 GitHub 收藏调研。",
          });
          return "已派单";
        }
        return "ok";
      },
      onWorkerSession: async ({ mcpHttpUrl }) => {
        if (mcpHttpUrl) {
          await callMcpTool(mcpHttpUrl, "worker_report", {
            state: "ready",
            summary: "已完成 GitHub 收藏调研文档。",
          });
        }
      },
    });

    // Turn 1: user triggers coordinator decision card
    const msg1Res = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ text: "帮我调研 GitHub 收藏仓库" }),
      },
    );
    expect(msg1Res.status).toBe(202);

    let cardId = "";
    await vi.waitFor(
      async () => {
        const overviewRes = await fetch(`${httpBase}/api/dispatch/overview`, {
          headers: { Cookie: cookie },
        });
        const overview = (await overviewRes.json()) as {
          pendingDecisions: Array<{ messageId: string; projectId: string }>;
        };
        const found = overview.pendingDecisions.find(
          (d) => d.projectId === projectId,
        );
        expect(found).toBeDefined();
        cardId = found!.messageId;
      },
      { timeout: 5000 },
    );

    // Turn 2: user replies via normal chat message instead of clicking the decision card
    const msg2Res = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          text: "直接用本地 Ego Light 浏览器已登录的 GitHub 账号看就行",
        }),
      },
    );
    expect(msg2Res.status).toBe(202);

    // Wait for coordinator turn 2 and verify old decision card is superseded & removed from pendingDecisions
    await vi.waitFor(
      async () => {
        const [overviewRes, stateRes] = await Promise.all([
          fetch(`${httpBase}/api/dispatch/overview`, {
            headers: { Cookie: cookie },
          }),
          fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
            headers: { Cookie: cookie },
          }),
        ]);
        const overview = (await overviewRes.json()) as {
          projects: Array<{ projectId: string; pendingDecisionCount: number }>;
          pendingDecisions: Array<{ messageId: string }>;
        };
        const state = (await stateRes.json()) as {
          messages: Array<{
            id: string;
            kind: string;
            status: string;
            payload: Record<string, unknown>;
          }>;
          pendingDecisionIds?: string[];
        };

        expect(overview.pendingDecisions).toHaveLength(0);
        const projItem = overview.projects.find(
          (p) => p.projectId === projectId,
        );
        expect(projItem?.pendingDecisionCount).toBe(0);

        const card = state.messages.find((m) => m.id === cardId);
        expect(card?.status).toBe("superseded");
        expect(state.pendingDecisionIds ?? []).toEqual([]);
      },
      { timeout: 5000 },
    );
  });

  it("supersedes worker decision_card when ticket is steered, stopped, completed, or archived outside resolveDecision", async () => {
    let coordTurn = 0;
    let workerTurnCount = 0;

    const { httpBase, cookie, projectId } = await setupServerAndProject({
      onCoordinatorTurn: async ({ prompt, mcpHttpUrl }) => {
        coordTurn += 1;
        const triggerMatch = prompt.match(/\[triggerId=([^\]]+)\]/);
        const triggerId = triggerMatch?.[1] ?? `turn-${coordTurn}`;
        if (mcpHttpUrl) {
          await callMcpTool(mcpHttpUrl, "coord_route", {
            decisions: [
              {
                kind: "accept",
                triggerId,
                title: `工单 #${coordTurn}`,
                roleLabel: "开发",
                mandate: `执行任务 #${coordTurn}`,
                workspaceMode: "serial_shared",
              },
            ],
            replyText: `已派发工单 #${coordTurn}`,
          });
        }
        return "routed";
      },
      onWorkerSession: async ({ mcpHttpUrl }) => {
        workerTurnCount += 1;
        if (mcpHttpUrl) {
          await callMcpTool(mcpHttpUrl, "worker_report", {
            state: "progress",
            summary: "等待人类确认路径",
            humanAction: `请确认目标路径 #${workerTurnCount}`,
          });
        }
      },
      onWorkerPrompt: async ({ mcpHttpUrl, text }) => {
        if (mcpHttpUrl && text.includes("继续执行")) {
          await callMcpTool(mcpHttpUrl, "worker_check_inputs", {});
          await callMcpTool(mcpHttpUrl, "worker_report", {
            state: "ready",
            summary: "执行完成",
          });
        }
      },
    });

    // Case A: worker asks humanAction -> producer steers worker directly -> card must supersede
    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "启动任务一" }),
    });

    let ticketA = "";
    let cardA = "";
    await vi.waitFor(
      async () => {
        const res = await fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
          headers: { Cookie: cookie },
        });
        const json = (await res.json()) as {
          messages: Array<{
            id: string;
            kind: string;
            status: string;
            payload: Record<string, unknown>;
          }>;
        };
        const dec = json.messages.find(
          (m) => m.kind === "decision_card" && m.status === "pending_decision",
        );
        expect(dec).toBeDefined();
        cardA = dec!.id;
        ticketA = String(dec!.payload.ticketId ?? "");
        expect(ticketA).toBeTruthy();
      },
      { timeout: 5000 },
    );

    const steerRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/workers/${ticketA}/steer`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ message: "继续执行，目录用 /Volumes/NAS/apk" }),
      },
    );
    expect(steerRes.status).toBe(200);

    await vi.waitFor(
      async () => {
        const [overviewRes, stateRes] = await Promise.all([
          fetch(`${httpBase}/api/dispatch/overview`, {
            headers: { Cookie: cookie },
          }),
          fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
            headers: { Cookie: cookie },
          }),
        ]);
        const overview = (await overviewRes.json()) as {
          pendingDecisions: Array<{ messageId: string }>;
        };
        const state = (await stateRes.json()) as {
          messages: Array<{ id: string; status: string }>;
        };
        expect(
          overview.pendingDecisions.find((d) => d.messageId === cardA),
        ).toBeUndefined();
        expect(state.messages.find((m) => m.id === cardA)?.status).toBe(
          "superseded",
        );
      },
      { timeout: 5000 },
    );

    // Case B: worker asks humanAction -> producer stops worker -> card must supersede
    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "启动任务二" }),
    });

    let ticketB = "";
    let cardB = "";
    await vi.waitFor(
      async () => {
        const res = await fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
          headers: { Cookie: cookie },
        });
        const json = (await res.json()) as {
          messages: Array<{
            id: string;
            kind: string;
            status: string;
            payload: Record<string, unknown>;
          }>;
        };
        const dec = json.messages.find(
          (m) =>
            m.kind === "decision_card" &&
            m.status === "pending_decision" &&
            m.id !== cardA,
        );
        expect(dec).toBeDefined();
        cardB = dec!.id;
        ticketB = String(dec!.payload.ticketId ?? "");
        expect(ticketB).toBeTruthy();
      },
      { timeout: 5000 },
    );

    const stopRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/workers/${ticketB}/stop`,
      {
        method: "POST",
        headers: { Cookie: cookie },
      },
    );
    expect(stopRes.status).toBe(200);

    const overviewAfterStop = (await (
      await fetch(`${httpBase}/api/dispatch/overview`, {
        headers: { Cookie: cookie },
      })
    ).json()) as { pendingDecisions: Array<{ messageId: string }> };
    expect(
      overviewAfterStop.pendingDecisions.find((d) => d.messageId === cardB),
    ).toBeUndefined();

    const stateAfterStop = (await (
      await fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
        headers: { Cookie: cookie },
      })
    ).json()) as { messages: Array<{ id: string; status: string }> };
    expect(stateAfterStop.messages.find((m) => m.id === cardB)?.status).toBe(
      "superseded",
    );
  });

  it("self-heals historical stale pending_decision cards in DB on overview/state read and handles duplicate/stale resolve idempotently", async () => {
    const { httpBase, cookie, projectId, server } = await setupServerAndProject();
    const baseTs = Date.now() - 60_000;

    // Seed exact historical pattern of msg-da374c3d-1:
    // 1. Coordinator pending_decision card followed by a newer user message & coordinator text reply
    server.db
      .prepare(
        `INSERT INTO dispatch_messages (id, project_id, role, kind, content_md, payload_json, status, created_at)
         VALUES (?, ?, 'dispatcher', 'decision_card', ?, ?, 'pending_decision', ?)`,
      )
      .run(
        "msg-stale-coord-1",
        projectId,
        "请确认 GitHub 用户名",
        JSON.stringify({
          title: "总控需要你的确认",
          question: "请确认 GitHub 用户名",
          options: [{ id: "opt_1", label: "确认" }],
        }),
        baseTs,
      );
    server.db
      .prepare(
        `INSERT INTO dispatch_messages (id, project_id, role, kind, content_md, payload_json, status, created_at)
         VALUES (?, ?, 'user', 'text', ?, '{}', 'sent', ?)`,
      )
      .run("msg-user-followup", projectId, "用本地浏览器登录的账号", baseTs + 1000);
    server.db
      .prepare(
        `INSERT INTO dispatch_messages (id, project_id, role, kind, content_md, payload_json, status, created_at)
         VALUES (?, ?, 'dispatcher', 'text', ?, '{}', 'sent', ?)`,
      )
      .run("msg-coord-routed", projectId, "收到，已派单处理。", baseTs + 2000);

    // 2. Orphaned worker decision card whose ticket is already merged
    server.db
      .prepare(
        `INSERT INTO scheduling_tickets (
           id, project_id, title, mandate, role_label, status, workspace_mode,
           depends_on_json, origin_message_id, provider_id, created_at, updated_at, ended_at
         ) VALUES (?, ?, '已合入工单', '完成', '开发', 'merged', 'serial_shared', '[]', 'msg-user-followup', 'antigravity', ?, ?, ?)`,
      )
      .run("tkt-already-merged", projectId, baseTs, baseTs + 3000, baseTs + 3000);
    server.db
      .prepare(
        `INSERT INTO dispatch_messages (id, project_id, role, kind, content_md, payload_json, status, created_at)
         VALUES (?, ?, 'dispatcher', 'decision_card', ?, ?, 'pending_decision', ?)`,
      )
      .run(
        "msg-stale-worker-1",
        projectId,
        "请确认构建目录",
        JSON.stringify({
          ticketId: "tkt-already-merged",
          workerJobId: "tkt-already-merged",
          title: "工单 tkt-already-merged 需要你的决策",
          question: "请确认构建目录",
          options: [{ id: "confirm", label: "继续执行并确认" }],
        }),
        baseTs + 1500,
      );

    // Overview & thread state must automatically reconcile both stale cards
    const overviewRes = await fetch(`${httpBase}/api/dispatch/overview`, {
      headers: { Cookie: cookie },
    });
    expect(overviewRes.status).toBe(200);
    const overview = (await overviewRes.json()) as {
      pendingDecisions: Array<{ messageId: string }>;
      projects: Array<{
        projectId: string;
        status: string;
        pendingDecisionCount: number;
      }>;
    };
    expect(overview.pendingDecisions).toHaveLength(0);
    const projOverview = overview.projects.find(
      (p) => p.projectId === projectId,
    );
    expect(projOverview?.pendingDecisionCount).toBe(0);
    expect(projOverview?.status).not.toBe("needs_you");

    const stateRes = await fetch(`${httpBase}/api/projects/${projectId}/dispatch`, {
      headers: { Cookie: cookie },
    });
    const state = (await stateRes.json()) as {
      messages: Array<{ id: string; status: string }>;
      pendingDecisionIds?: string[];
    };
    expect(
      state.messages.find((m) => m.id === "msg-stale-coord-1")?.status,
    ).toBe("superseded");
    expect(
      state.messages.find((m) => m.id === "msg-stale-worker-1")?.status,
    ).toBe("superseded");
    expect(state.pendingDecisionIds).toEqual([]);

    // Submitting a late/duplicate resolve against an already-superseded card must return 200 idempotently (not 500)
    const lateResolveRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/decisions/msg-stale-worker-1/resolve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ freeText: "重复提交测试" }),
      },
    );
    expect(lateResolveRes.status).toBe(200);
    const lateJson = (await lateResolveRes.json()) as {
      message: { id: string; status: string };
    };
    expect(lateJson.message.status).toBe("superseded");
  });

  it("supersedes earlier coord_ask_user when a newer one is issued, preserves pending card across /status fast-path, and clears cards on job archive", async () => {
    let coordTurn = 0;
    const { httpBase, cookie, projectId, server } = await setupServerAndProject({
      onCoordinatorTurn: async ({ mcpHttpUrl }) => {
        coordTurn += 1;
        if (mcpHttpUrl) {
          await callMcpTool(mcpHttpUrl, "coord_ask_user", {
            question: `总控确认问题 #${coordTurn}`,
            options: ["确认", "补充"],
          });
        }
        return "asked";
      },
    });

    // Turn 1: coordinator asks question #1
    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "需求一" }),
    });

    let card1Id = "";
    await vi.waitFor(async () => {
      const ov = (await (
        await fetch(`${httpBase}/api/dispatch/overview`, {
          headers: { Cookie: cookie },
        })
      ).json()) as { pendingDecisions: Array<{ messageId: string }> };
      expect(ov.pendingDecisions).toHaveLength(1);
      card1Id = ov.pendingDecisions[0]!.messageId;
    }, { timeout: 4000 });

    // Sending /status fast-path must NOT prematurely supersede card #1
    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "/status" }),
    });
    const ovAfterStatus = (await (
      await fetch(`${httpBase}/api/dispatch/overview`, {
        headers: { Cookie: cookie },
      })
    ).json()) as { pendingDecisions: Array<{ messageId: string }> };
    expect(ovAfterStatus.pendingDecisions.map((d) => d.messageId)).toEqual([
      card1Id,
    ]);

    // Turn 2: user sends a new normal message and coordinator emits question #2 -> card #1 superseded!
    await fetch(`${httpBase}/api/projects/${projectId}/dispatch/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ text: "换一个新需求" }),
    });

    await vi.waitFor(async () => {
      const ov = (await (
        await fetch(`${httpBase}/api/dispatch/overview`, {
          headers: { Cookie: cookie },
        })
      ).json()) as { pendingDecisions: Array<{ messageId: string }> };
      expect(ov.pendingDecisions).toHaveLength(1);
      expect(ov.pendingDecisions[0]!.messageId).not.toBe(card1Id);
    }, { timeout: 4000 });

    // Archive worker job with a pending_decision card -> card must immediately supersede
    const now = Date.now();
    server.db
      .prepare(
        `INSERT INTO scheduling_tickets (
           id, project_id, title, mandate, role_label, status, workspace_mode,
           depends_on_json, origin_message_id, provider_id, created_at, updated_at
         ) VALUES (?, ?, '待归档工单', '测试', '开发', 'waiting_human', 'serial_shared', '[]', 'origin-arch', 'antigravity', ?, ?)`,
      )
      .run("tkt-archive-dec", projectId, now, now);
    server.db
      .prepare(
        `INSERT INTO orca_worker_jobs (
           id, project_id, orca_environment, task_title, role_label, agent_id,
           worktree_mode, spec_md, depends_on_job_ids_json, attempt_no, status, created_at, updated_at
         ) VALUES (?, ?, 'local', '待归档工单', '开发', 'antigravity', 'serial_shared', '测试', '[]', 1, 'needs_input', ?, ?)`,
      )
      .run("tkt-archive-dec", projectId, now, now);
    server.db
      .prepare(
        `INSERT INTO dispatch_messages (id, project_id, role, kind, content_md, payload_json, status, created_at)
         VALUES (?, ?, 'dispatcher', 'decision_card', '请确认归档前配置', ?, 'pending_decision', ?)`,
      )
      .run(
        "msg-archive-dec",
        projectId,
        JSON.stringify({
          ticketId: "tkt-archive-dec",
          workerJobId: "tkt-archive-dec",
          title: "工单确认",
          question: "请确认归档前配置",
          options: [{ id: "confirm", label: "确认" }],
        }),
        now,
      );

    const archiveRes = await fetch(
      `${httpBase}/api/projects/${projectId}/dispatch/workers/tkt-archive-dec?mode=archive&reason=${encodeURIComponent("不再需要")}`,
      {
        method: "DELETE",
        headers: { Cookie: cookie },
      },
    );
    expect(archiveRes.status).toBe(200);

    const ovAfterArchive = (await (
      await fetch(`${httpBase}/api/dispatch/overview`, {
        headers: { Cookie: cookie },
      })
    ).json()) as { pendingDecisions: Array<{ messageId: string }> };
    expect(
      ovAfterArchive.pendingDecisions.find(
        (d) => d.messageId === "msg-archive-dec",
      ),
    ).toBeUndefined();
  });
});
