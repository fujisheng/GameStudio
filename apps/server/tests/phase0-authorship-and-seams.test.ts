import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

describe("Phase 0: multi-human authorship, broadcastToUser, and 6 orchestrator seams", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  function makeTmp(prefix: string): string {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const dir = fs.mkdtempSync(path.join(TEMP_BASE, prefix));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
  }

  async function loginAs(
    app: Awaited<ReturnType<typeof buildServer>>["app"],
    username: string,
    password: string,
  ): Promise<{ cookie: string; memberId: string; userId: string }> {
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username, password },
    });
    expect(res.statusCode).toBe(200);
    const setCookie = String(res.headers["set-cookie"] ?? "").split(";")[0]!;
    const body = res.json() as { user: { id: string }; memberId: string };
    return { cookie: setCookie, memberId: body.memberId, userId: body.user.id };
  }

  it("attributes messages and decision resolutions to distinct human users and fires all 6 seams", async () => {
    const tmp = makeTmp("gs-phase0-seams-");
    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: tmp,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "admin-password-123",
        STUDIO_TOKEN_SECRET: "phase0-secret-0123456789abcdef01",
        STUDIO_DISCOVERY_ENABLED: "false",
      }),
      { runtimeDriver: new FakeAcpDriver(), deferBackgroundStart: true },
    );
    cleanups.push(() => server.close());

    const ownerAuth = await loginAs(server.app, "admin", "admin-password-123");
    expect(ownerAuth.memberId).toBe(server.ctx.producerMemberId);

    // Create a second human collaborator
    const createUserRes = await server.app.inject({
      method: "POST",
      url: "/api/users",
      headers: { cookie: ownerAuth.cookie },
      payload: {
        username: "artist_li",
        displayName: "主美小李",
        password: "artist-password-123",
        role: "member",
        allProjects: true,
        permissions: ["view", "discuss", "task_manage", "project_manage"],
        mustChangePassword: false,
      },
    });
    expect(createUserRes.statusCode).toBe(201);
    const artistAuth = await loginAs(
      server.app,
      "artist_li",
      "artist-password-123",
    );
    expect(artistAuth.memberId).not.toBe(ownerAuth.memberId);

    // /api/auth/me exposes each user's own memberId
    const meRes = await server.app.inject({
      method: "GET",
      url: "/api/auth/me",
      headers: { cookie: artistAuth.cookie },
    });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json().memberId).toBe(artistAuth.memberId);

    // Create project
    const projRes = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie: ownerAuth.cookie },
      payload: {
        slug: "multi-human-test",
        name: "多人归属测试",
        engineType: "web",
      },
    });
    expect(projRes.statusCode).toBe(201);
    const projectId = projRes.json().project.id as string;

    // Attach seam spies
    const onTicketChanged = vi.fn();
    const onDecisionResolved = vi.fn();
    const handleOrgEffect = vi.fn().mockResolvedValue(undefined);
    const getCoordinatorPromptAppendix = vi.fn().mockReturnValue("ORG_APPENDIX_TEST");
    server.schedulingOrchestrator.setOrgLifecycleHooks({
      onTicketChanged,
      onDecisionResolved,
      handleOrgEffect,
      getCoordinatorPromptAppendix,
    });

    // Two distinct humans post messages to the same project dispatch thread
    const ownerMsgRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/dispatch/messages`,
      headers: { cookie: ownerAuth.cookie },
      payload: { text: "请规划核心战斗系统" },
    });
    expect(ownerMsgRes.statusCode).toBe(202);

    const artistMsgRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/dispatch/messages`,
      headers: { cookie: artistAuth.cookie },
      payload: { text: "图标风格采用赛博水墨" },
    });
    expect(artistMsgRes.statusCode).toBe(202);

    const state = server.dispatcherService.getThreadState(projectId);
    const ownerMsg = state.messages.find((m) => m.contentMd === "请规划核心战斗系统");
    const artistMsg = state.messages.find((m) => m.contentMd === "图标风格采用赛博水墨");
    expect(ownerMsg?.authorUserId).toBe(ownerAuth.userId);
    expect(ownerMsg?.authorMemberId).toBe(ownerAuth.memberId);
    expect(artistMsg?.authorUserId).toBe(artistAuth.userId);
    expect(artistMsg?.authorMemberId).toBe(artistAuth.memberId);
    expect(artistMsg?.authorDisplayName).toBe("主美小李");

    // Seed a pending decision card and resolve it as artist_li
    const now = Date.now();
    server.db
      .prepare(
        `INSERT INTO dispatch_messages (id, project_id, role, kind, content_md, payload_json, status, created_at)
         VALUES ('dec-test-1', ?, 'dispatcher', 'decision_card', '选择图标风格', ?, 'pending_decision', ?)`,
      )
      .run(
        projectId,
        JSON.stringify({
          title: "图标风格决策",
          question: "选择 A 还是 B?",
          options: [{ id: "a", label: "风格 A" }, { id: "b", label: "风格 B" }],
        }),
        now,
      );

    const resolveRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/dispatch/decisions/dec-test-1/resolve`,
      headers: { cookie: artistAuth.cookie },
      payload: { choice: "风格 B" },
    });
    expect(resolveRes.statusCode).toBe(200);
    const resolvedBody = resolveRes.json() as {
      message: {
        resolvedByUserId: string;
        resolvedByMemberId: string;
        resolvedByDisplayName: string;
      };
    };
    expect(resolvedBody.message.resolvedByUserId).toBe(artistAuth.userId);
    expect(resolvedBody.message.resolvedByMemberId).toBe(artistAuth.memberId);
    expect(resolvedBody.message.resolvedByDisplayName).toBe("主美小李");
    expect(onDecisionResolved).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId,
        messageId: "dec-test-1",
        actorUserId: artistAuth.userId,
        actorMemberId: artistAuth.memberId,
      }),
    );

    // Seam 3: org effects execute independently without consuming WorkerSlots
    const maxSlotsBefore = server.schedulingOrchestrator.slots.getMaxSlots();
    // Clear unrelated route_turn queued effects so we verify only the org effect runs cleanly
    server.db.prepare("DELETE FROM scheduling_effects WHERE kind <> 'memory_freshness_sweep'").run();
    server.schedulingOrchestrator.effects.enqueue(
      "memory_freshness_sweep",
      "sweep-test-1",
      { projectId },
    );
    server.schedulingOrchestrator.effects.kick();
    const waitDeadline = Date.now() + 2000;
    while (handleOrgEffect.mock.calls.length === 0 && Date.now() < waitDeadline) {
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(handleOrgEffect).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "memory_freshness_sweep", effectKey: "sweep-test-1" }),
    );
    expect(server.schedulingOrchestrator.slots.getMaxSlots()).toBe(maxSlotsBefore);

    // Seam 2 & 4: ticket owner_member_id & item_id persist and trigger onTicketChanged
    const routeRes = server.schedulingOrchestrator.engine.routeBatch(
      projectId,
      [
        {
          kind: "accept",
          triggerId: artistMsg!.id,
          title: "生成强化图标",
          mandate: "图标风格采用赛博水墨，具体方案由 Worker 自主设计。",
          ownerMemberId: artistAuth.memberId,
          itemId: "item-test-99",
        },
      ],
    );
    expect(routeRes[0]?.accepted).toBe(true);
    const ticketId = routeRes[0]!.ticketId!;
    const ticket = server.schedulingOrchestrator.engine.getTicket(ticketId)!;
    expect(ticket.ownerMemberId).toBe(artistAuth.memberId);
    expect(ticket.itemId).toBe("item-test-99");
    expect(onTicketChanged).toHaveBeenCalledWith(ticketId);
    const jobRow = server.db
      .prepare("SELECT owner_member_id, item_id FROM orca_worker_jobs WHERE id = ?")
      .get(ticketId) as { owner_member_id: string | null; item_id: string | null };
    expect(jobRow).toEqual({
      owner_member_id: artistAuth.memberId,
      item_id: "item-test-99",
    });

    // wsHub.broadcastToUser exists and does not throw with zero sockets
    expect(() =>
      server.wsHub.broadcastToUser(artistAuth.userId, {
        type: "org.inbox.updated",
        userId: artistAuth.userId,
        unreadDecisions: 1,
        unreadMentions: 0,
        ts: Date.now(),
      }),
    ).not.toThrow();
  });
});
