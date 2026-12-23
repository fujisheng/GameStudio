import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { assertBotToolSurfaceReadOnlyAndCoordination } from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { COORDINATOR_TOOL_NAMES } from "../src/scheduling/scheduling-mcp-gateway.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

async function waitForMessage(
  messages: Array<Record<string, unknown>>,
  predicate: (m: Record<string, unknown>) => boolean,
  timeoutMs = 3000,
): Promise<Record<string, unknown>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = messages.find(predicate);
    if (found) return found;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Timed out waiting for WebSocket event; received: ${JSON.stringify(messages)}`);
}

describe("Phase 1B: Explicit Director, OrgMessageBus wake matrix, realtime @/inbox & daily digest", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function bootServer() {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(TEMP_BASE, "gs-org-bus-"));
    cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));

    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: tmp,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "admin-password-123",
        STUDIO_TOKEN_SECRET: "org-bus-secret-0123456789abcdef01",
        STUDIO_DISCOVERY_ENABLED: "false",
      }),
      { runtimeDriver: new FakeAcpDriver(), deferBackgroundStart: true },
    );
    await server.app.listen({ host: "127.0.0.1", port: 0 });
    const addr = server.app.server.address() as { port: number };
    const wsBase = `ws://127.0.0.1:${addr.port}`;
    cleanups.push(() => server.close());

    const loginAdmin = await server.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "admin", password: "admin-password-123" },
    });
    const adminCookie = String(loginAdmin.headers["set-cookie"] ?? "").split(";")[0]!;
    const adminToken = loginAdmin.json().sessionToken as string;
    const adminMemberId = loginAdmin.json().memberId as string;

    const createUser = async (username: string, displayName: string, allProjects: boolean) => {
      await server.app.inject({
        method: "POST",
        url: "/api/users",
        headers: { cookie: adminCookie },
        payload: {
          username,
          displayName,
          password: "user-password-123",
          role: "member",
          allProjects,
          permissions: ["view", "discuss", "task_manage"],
          mustChangePassword: false,
        },
      });
      const login = await server.app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { username, password: "user-password-123" },
      });
      return {
        userId: login.json().user.id as string,
        memberId: login.json().memberId as string,
        cookie: String(login.headers["set-cookie"] ?? "").split(";")[0]!,
        token: login.json().sessionToken as string,
      };
    };

    const userB = await createUser("collab_b", "小红", true);
    const userC = await createUser("outsider_c", "小张", false);

    const projSolo = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie: adminCookie },
      payload: { slug: "solo-dir-proj", name: "总管项目", engineType: "web", orgTemplateSlug: "starter-solo" },
    });
    const projectId = projSolo.json().project.id as string;

    const projBlank = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie: adminCookie },
      payload: { slug: "blank-proj", name: "空白项目", engineType: "web", orgTemplateSlug: "starter-blank" },
    });
    const blankProjectId = projBlank.json().project.id as string;

    // Add userB and userC into project_members to verify @ never grants access to unauthorized userC
    server.ctx.memberTemplateService.ensureUserAsProjectMember(projectId, userB.userId, {
      orgRole: "member",
      title: "美术",
    });
    server.ctx.memberTemplateService.ensureUserAsProjectMember(projectId, userC.userId, {
      orgRole: "member",
      title: "外部",
    });

    const connectWs = async (cookie: string) => {
      const ws = new WebSocket(`${wsBase}/ws/client`, { headers: { cookie } });
      const received: Array<Record<string, unknown>> = [];
      ws.on("message", (raw) => {
        try {
          received.push(JSON.parse(raw.toString()) as Record<string, unknown>);
        } catch {
          // ignore
        }
      });
      await new Promise<void>((resolve, reject) => {
        ws.once("open", () => resolve());
        ws.once("error", reject);
      });
      cleanups.push(() => {
        ws.close();
      });
      return { ws, received };
    };

    return {
      server,
      adminCookie,
      adminToken,
      adminMemberId,
      userB,
      userC,
      projectId,
      blankProjectId,
      connectWs,
    };
  }

  it("keeps coordinator tool surface strictly read-only + coordination (no execution tools)", () => {
    const check = assertBotToolSurfaceReadOnlyAndCoordination(COORDINATOR_TOOL_NAMES);
    expect(check.valid).toBe(true);
    expect(check.forbiddenTools).toEqual([]);
  });

  it("creates explicit editable director for starter-solo and none for starter-blank", async () => {
    const { server, projectId, blankProjectId } = await bootServer();
    const director = server.ctx.memberProfileService.getProjectDirectorMember(projectId);
    expect(director).toBeTruthy();
    expect(director!.orgRole).toBe("director");
    expect(director!.kind).toBe("bot");
    expect(server.ctx.memberProfileService.getBotProfile(director!.memberId)).toBeTruthy();

    expect(server.ctx.memberProfileService.getProjectDirectorMember(blankProjectId)).toBeNull();
  });

  it("delivers real-time @ mentions via broadcastToUser, enforces wake matrix, blocks unauthorized users & private DMs", async () => {
    const { server, adminCookie, userB, userC, projectId, connectWs } = await bootServer();
    const director = server.ctx.memberProfileService.getProjectDirectorMember(projectId)!;

    const wsB = await connectWs(userB.cookie);
    const wsC = await connectWs(userC.cookie);

    // Create a public channel thread
    const chRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads`,
      headers: { cookie: adminCookie },
      payload: { kind: "channel", title: "研发频道" },
    });
    expect(chRes.statusCode).toBe(201);
    const channelId = chRes.json().thread.id as string;

    // Post message mentioning @小红 (authorized) and @小张 (NO project access) and @all
    const msgRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${channelId}/messages`,
      headers: { cookie: adminCookie },
      payload: {
        msgType: "question",
        subject: "确认图标",
        bodyMd: "请 @小红 和 @小张 以及 @all 看一下",
      },
    });
    expect(msgRes.statusCode).toBe(201);
    const deliveries = msgRes.json().deliveries as Array<{
      recipientMemberId: string;
      recipientUserId: string | null;
      status: string;
      heldReason: string | null;
      wakeRequested: boolean;
    }>;

    // userB receives real-time org.inbox.updated
    const bInboxEvent = await waitForMessage(
      wsB.received,
      (ev) => ev.type === "org.inbox.updated" && ev.userId === userB.userId,
    );
    expect(bInboxEvent.type).toBe("org.inbox.updated");

    // userC has NO project access -> NEVER gets a delivery or WS event
    expect(deliveries.some((d) => d.recipientMemberId === userC.memberId)).toBe(false);
    await new Promise((r) => setTimeout(r, 120));
    expect(wsC.received.filter((ev) => ev.type === "org.inbox.updated")).toHaveLength(0);

    // Director bot under @all must be held(all_mention_human_only) with wakeRequested=false
    const dirDelivery = deliveries.find((d) => d.recipientMemberId === director.memberId);
    expect(dirDelivery?.wakeRequested).toBe(false);
    expect(dirDelivery?.heldReason).toBe("all_mention_human_only");

    // status message NEVER wakes anyone
    const statusRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${channelId}/messages`,
      headers: { cookie: adminCookie },
      payload: {
        msgType: "status",
        bodyMd: "@小红 进度 50%",
      },
    });
    expect(statusRes.statusCode).toBe(201);
    const statusDeliveries = statusRes.json().deliveries as Array<{ wakeRequested: boolean }>;
    expect(statusDeliveries.every((d) => !d.wakeRequested)).toBe(true);

    // userB marks delivery read via optimistic version; stale version returns 409
    const firstMsgId = msgRes.json().message.id as string;
    const readRes = await server.app.inject({
      method: "POST",
      url: `/api/org/deliveries/${firstMsgId}/read`,
      headers: { cookie: userB.cookie },
      payload: { expectedVersion: 1 },
    });
    expect(readRes.statusCode).toBe(200);
    expect(readRes.json().delivery.status).toBe("read");

    const staleRead = await server.app.inject({
      method: "POST",
      url: `/api/org/deliveries/${firstMsgId}/read`,
      headers: { cookie: userB.cookie },
      payload: { expectedVersion: 1 },
    });
    expect(staleRead.statusCode).toBe(409);

    // Private DM is invisible to non-participants
    const dmRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads`,
      headers: { cookie: adminCookie },
      payload: { kind: "dm", title: "Owner 私聊", participants: [director.memberId] },
    });
    const dmId = dmRes.json().thread.id as string;
    const bDmAccess = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/org/threads/${dmId}/messages`,
      headers: { cookie: userB.cookie },
    });
    expect(bDmAccess.statusCode).toBe(403);
  });

  it("generates and delivers Director daily digest strictly from Work Items to owner inbox", async () => {
    const { server, adminCookie, adminMemberId, projectId } = await bootServer();
    const director = server.ctx.memberProfileService.getProjectDirectorMember(projectId)!;

    // 1. Create needs_you, done, blocked, and in_progress Work Items
    const wiNy = server.ctx.workItemService.createWorkItem(
      projectId,
      { title: "确定登录页主视觉", ownerMemberId: director.memberId },
      { memberId: adminMemberId },
    );
    server.ctx.workItemService.askHumanOnWorkItem(
      projectId,
      wiNy.id,
      {
        expectedVersion: wiNy.version,
        question: "采用暗色还是亮色？",
        needsYouMemberId: adminMemberId,
        options: [{ id: "dark", label: "暗色", recommended: true }],
      },
      { memberId: director.memberId },
    );

    const wiDone = server.ctx.workItemService.createWorkItem(
      projectId,
      { title: "完成图标切图", ownerMemberId: director.memberId },
      { memberId: adminMemberId },
    );
    server.ctx.workItemService.transitionWorkItem(
      projectId,
      wiDone.id,
      { expectedVersion: wiDone.version, toStatus: "done" },
      { memberId: director.memberId },
    );

    const wiBlocked = server.ctx.workItemService.createWorkItem(
      projectId,
      { title: "iOS 签名打包", ownerMemberId: director.memberId },
      { memberId: adminMemberId },
    );
    server.ctx.workItemService.transitionWorkItem(
      projectId,
      wiBlocked.id,
      { expectedVersion: wiBlocked.version, toStatus: "blocked", blockedReason: "缺少发布证书" },
      { memberId: director.memberId },
    );

    const wiProg = server.ctx.workItemService.createWorkItem(
      projectId,
      { title: "战斗数值联调", ownerMemberId: director.memberId },
      { memberId: adminMemberId },
    );
    server.ctx.workItemService.transitionWorkItem(
      projectId,
      wiProg.id,
      { expectedVersion: wiProg.version, toStatus: "in_progress" },
      { memberId: director.memberId },
    );

    // 2. Deliver daily digest idempotently (second non-forced run deduplicates)
    const d1 = server.ctx.directorDigestService.deliverDailyDigest(projectId, { force: false });
    expect(d1.delivered).toBe(true);
    expect(d1.digest.needsYou).toHaveLength(1);
    expect(d1.digest.completed).toHaveLength(1);
    expect(d1.digest.risksAndBlocked).toHaveLength(1);
    expect(d1.digest.inProgressCount).toBe(1);
    expect(d1.digest.markdownSummary).toContain("【需要你决定】(1)");
    expect(d1.digest.markdownSummary).toContain("【已完成】(1)");
    expect(d1.digest.markdownSummary).toContain("【风险与阻塞】(1)");

    const d2 = server.ctx.directorDigestService.deliverDailyDigest(projectId, { force: false });
    expect(d2.delivered).toBe(false);

    // 3. Owner inbox includes the delivered digest
    const inboxRes = await server.app.inject({
      method: "GET",
      url: "/api/org/inbox",
      headers: { cookie: adminCookie },
    });
    expect(inboxRes.statusCode).toBe(200);
    expect(inboxRes.json().directorDigests).toHaveLength(1);
    expect(inboxRes.json().directorDigests[0].message.subject).toContain("日报");
  });
});
