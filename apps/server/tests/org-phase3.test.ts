import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_WAIT_CHECKBACK_FALLBACK_MS,
  type BotTurnActionRecord,
} from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import type { BotDriver } from "../src/org/bot-turn-runner.js";
import type { OrcaCommandResult } from "../src/org/org-bridge-service.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

function makeTmpDir(prefix: string): string {
  fs.mkdirSync(TEMP_BASE, { recursive: true });
  return fs.mkdtempSync(path.join(TEMP_BASE, prefix));
}

function signWebhookBody(secret: string, tsMs: number, rawBody: string): string {
  const sig = crypto
    .createHmac("sha256", secret)
    .update(`${tsMs}.${rawBody}`)
    .digest("hex");
  return `sha256=${sig}`;
}

describe("Phase 3: Cross-project members, automations (24h sim), external channels, bridge & feature flag", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function setupServer(opts?: {
    botDriver?: BotDriver;
    fetchImpl?: typeof fetch;
    orcaCommandRunner?: (args: string[]) => Promise<OrcaCommandResult>;
  }) {
    const tmp = makeTmpDir("gs-org-p3-");
    const rootA = path.join(tmp, "proj-a");
    const rootB = path.join(tmp, "proj-b");
    fs.mkdirSync(path.join(rootA, "docs"), { recursive: true });
    fs.mkdirSync(path.join(rootB, "docs"), { recursive: true });
    fs.writeFileSync(path.join(rootA, "docs", "secret-a.md"), "PROJECT_A_ONLY_DATA");
    fs.writeFileSync(path.join(rootB, "docs", "secret-b.md"), "PROJECT_B_ONLY_DATA");

    const config = loadServerConfig({
      STUDIO_DATA_DIR: path.join(tmp, "data"),
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "password123",
      STUDIO_PORT: "0",
      STUDIO_DISCOVERY_ENABLED: "false",
    });

    const server = await buildServer(config, {
      enableStartupWarmup: false,
      botDriver:
        opts?.botDriver ??
        {
          name: "fake-phase3",
          async executeTurn(req) {
            return {
              outputText: `ack:${req.turnId}`,
              inputTokens: 100,
              outputTokens: 50,
              estimatedCostUsd: 0.001,
              actions: [] as BotTurnActionRecord[],
            };
          },
        },
      channelFetchImpl: opts?.fetchImpl,
      orcaCommandRunner: opts?.orcaCommandRunner,
    });
    cleanups.push(async () => {
      await server.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    });

    const loginAdmin = await server.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "admin", password: "password123" },
    });
    expect(loginAdmin.statusCode).toBe(200);
    const adminCookie = String(loginAdmin.headers["set-cookie"] ?? "").split(";")[0]!;

    const createProject = async (name: string, slug: string, localPath: string) => {
      const res = await server.app.inject({
        method: "POST",
        url: "/api/projects",
        headers: { cookie: adminCookie },
        payload: {
          name,
          slug,
          engineType: "web",
          localPath,
          orgTemplateSlug: "starter-solo",
        },
      });
      expect(res.statusCode).toBe(201);
      return res.json().project as { id: string; name: string; slug: string };
    };

    const projectA = await createProject("Project Alpha", "proj-alpha", rootA);
    const projectB = await createProject("Project Beta", "proj-beta", rootB);

    const createUser = async (
      username: string,
      displayName: string,
      role: "member" | "producer" = "member",
      permissions: string[] = ["view", "discuss"],
    ) => {
      const res = await server.app.inject({
        method: "POST",
        url: "/api/users",
        headers: { cookie: adminCookie },
        payload: {
          username,
          displayName,
          password: "userpass123",
          role,
          allProjects: false,
          permissions,
        },
      });
      expect(res.statusCode).toBe(201);
      const user = res.json().user as { id: string; username: string };
      const login = await server.app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { username, password: "userpass123" },
      });
      expect(login.statusCode).toBe(200);
      return {
        user,
        cookie: String(login.headers["set-cookie"] ?? "").split(";")[0]!,
      };
    };

    return { server, adminCookie, projectA, projectB, createUser };
  }

  it("isolates cross-project studio member permissions, budgets, readScope, context, and messages while sharing persona only", async () => {
    const { server, adminCookie, projectA, projectB } = await setupServer();

    // Create a studio-shared bot attached to Project A
    const createRes = await server.app.inject({
      method: "POST",
      url: "/api/org/studio-members",
      headers: { cookie: adminCookie },
      payload: {
        kind: "bot",
        displayName: "Shared QA Lead",
        slug: "shared-qa-lead",
        studioShared: true,
        studioMemberNote: "Shared across projects",
        behaviorProfile: "reviewer",
        charterMd: "Verify deliverables strictly with evidence.",
        neverRules: ["Never fabricate test results."],
        initialProjectId: projectA.id,
        initialOrgRole: "lead",
        initialTitle: "Lead QA",
        initialPermissions: { message: true, edit_items: true, dispatch: true },
      },
    });
    expect(createRes.statusCode).toBe(201);
    const studioMember = createRes.json().member;
    const memberId = studioMember.memberId as string;
    expect(studioMember.studioShared).toBe(true);
    expect(studioMember.bindings).toHaveLength(1);

    // Attach same studio member to Project B with narrower role, permissions, budget, and readScope
    const attachRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectB.id}/org/members/attach`,
      headers: { cookie: adminCookie },
      payload: {
        memberId,
        orgRole: "observer",
        title: "Observer QA",
        permissions: { message: true, edit_items: false, dispatch: false },
        budgetOverride: { dailyTurns: 2, dailyUsd: 0.5 },
        readScopeOverride: { tier: "R0" },
      },
    });
    expect(attachRes.statusCode).toBe(201);

    // Update Project A binding to R1 and generous budget
    const patchARes = await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${projectA.id}/org/members/${memberId}/binding`,
      headers: { cookie: adminCookie },
      payload: {
        budgetOverride: { dailyTurns: 20, dailyUsd: 10 },
        readScopeOverride: { tier: "R1" },
      },
    });
    expect(patchARes.statusCode).toBe(200);

    // Duplicate attach must be rejected
    const dupRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectB.id}/org/members/attach`,
      headers: { cookie: adminCookie },
      payload: { memberId },
    });
    expect(dupRes.statusCode).toBe(409);

    // Read scope isolation per project
    expect(server.ctx.memberReadContextGateway.getEffectiveReadScope(projectA.id, memberId).tier).toBe("R1");
    expect(server.ctx.memberReadContextGateway.getEffectiveReadScope(projectB.id, memberId).tier).toBe("R0");

    // Permission isolation per project
    expect(
      server.ctx.memberOrgAclService.getEffectivePermissionsForMember(projectA.id, memberId).effective.dispatch,
    ).toBe(true);
    expect(
      server.ctx.memberOrgAclService.getEffectivePermissionsForMember(projectB.id, memberId).effective.dispatch,
    ).toBe(false);

    // Add work item & project-scoped message only in Project A
    const itemA = server.ctx.workItemService.createWorkItem(projectA.id, {
      title: "ALPHA_CONFIDENTIAL_TASK",
      doneMeans: "done",
      ownerMemberId: memberId,
    });
    const threadA = server.ctx.orgMessageBus.ensureHomeThread(projectA.id, memberId, "A Home");
    server.ctx.orgMessageBus.postMessage(
      projectA.id,
      threadA.id,
      { msgType: "chat", subject: "Alpha Secret", bodyMd: "ALPHA_ONLY_MESSAGE" },
      { isSystem: true },
    );

    // Context assembled in Project B MUST contain shared persona charter, MUST NOT leak Project A item or message
    const ctxB = server.ctx.memberReadContextGateway.assembleBotTurnContext({
      projectId: projectB.id,
      memberId,
      triggerKind: "manual",
      manualPrompt: "Review status",
    });
    expect(ctxB.prompt).toContain("Verify deliverables strictly with evidence.");
    expect(ctxB.prompt).not.toContain("ALPHA_CONFIDENTIAL_TASK");
    expect(ctxB.prompt).not.toContain("ALPHA_ONLY_MESSAGE");
    expect(itemA.id).toBeTruthy();

    // Persona-only boundary: project content in studio_shared preference memory must be rejected
    expect(() =>
      server.ctx.memoryFreshnessService.writeFact(
        memberId,
        null,
        {
          scope: "studio_shared",
          kind: "preference",
          text: "请记住 item:12 的路径是 apps/server/src/app.ts",
          sourceKind: "manual_ui",
        },
        { actorKind: "human", isOwner: true },
      ),
    ).toThrow();

    // Budget isolation: consume 2 turns in Project B -> Project B hits limit, Project A still allowed
    const now = Date.now();
    for (let i = 0; i < 2; i += 1) {
      server.db
        .prepare(
          `INSERT INTO bot_turns (
             id, project_id, member_id, trigger_kind, status, outcome,
             total_tokens, estimated_cost_usd, created_at, updated_at
           ) VALUES (?, ?, ?, 'manual', 'completed', 'acted', 100, 0.01, ?, ?)`,
        )
        .run(`bt-b-${i}`, projectB.id, memberId, now, now);
    }
    const guardB = server.ctx.orgGuardrailService.checkPreTurnGuardrails({
      projectId: projectB.id,
      memberId,
      hopCount: 0,
      isDirector: false,
      now,
    });
    expect(guardB.allowed).toBe(false);
    expect(guardB.heldReason).toBe("rate_limit_day");

    const guardA = server.ctx.orgGuardrailService.checkPreTurnGuardrails({
      projectId: projectA.id,
      memberId,
      hopCount: 0,
      isDirector: false,
      now,
    });
    expect(guardA.allowed).toBe(true);

    // Detach from Project B -> Project A binding & studio member remain intact
    const detachRes = await server.app.inject({
      method: "DELETE",
      url: `/api/projects/${projectB.id}/org/members/${memberId}/binding`,
      headers: { cookie: adminCookie },
    });
    expect(detachRes.statusCode).toBe(200);
    const listA = server.ctx.memberTemplateService.listProjectOrgMembers(projectA.id);
    expect(listA.some((m) => m.memberId === memberId)).toBe(true);
    const listB = server.ctx.memberTemplateService.listProjectOrgMembers(projectB.id);
    expect(listB.some((m) => m.memberId === memberId)).toBe(false);
  });

  it("allows maxOrgDepth configurable up to 4 and rejects depth 5 and invalid settings", async () => {
    const { server, adminCookie, projectA } = await setupServer();

    // Reject invalid maxOrgDepth 0 and 5
    const bad0 = await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${projectA.id}/org/settings`,
      headers: { cookie: adminCookie },
      payload: { maxOrgDepth: 0 },
    });
    expect(bad0.statusCode).toBe(400);

    const bad5 = await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${projectA.id}/org/settings`,
      headers: { cookie: adminCookie },
      payload: { maxOrgDepth: 5 },
    });
    expect(bad5.statusCode).toBe(400);

    // Enable maxOrgDepth = 4
    const ok4 = await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${projectA.id}/org/settings`,
      headers: { cookie: adminCookie },
      payload: { maxOrgDepth: 4, maxBots: 10 },
    });
    expect(ok4.statusCode).toBe(200);
    expect(ok4.json().orgSettings.maxOrgDepth).toBe(4);

    // Build chain owner (0) -> d1 (1) -> d2 (2) -> d3 (3) -> d4 (4)
    const members = server.ctx.memberTemplateService.listProjectOrgMembers(projectA.id);
    const owner = members.find((m) => m.orgRole === "owner")!;
    const addBot = async (name: string, parentId: string) => {
      const r = await server.app.inject({
        method: "POST",
        url: `/api/projects/${projectA.id}/org/members`,
        headers: { cookie: adminCookie },
        payload: { kind: "bot", displayName: name, reportsToMemberId: parentId },
      });
      return r;
    };

    const d1 = await addBot("Depth1", owner.memberId);
    expect(d1.statusCode).toBe(201);
    const d2 = await addBot("Depth2", d1.json().member.memberId);
    expect(d2.statusCode).toBe(201);
    const d3 = await addBot("Depth3", d2.json().member.memberId);
    expect(d3.statusCode).toBe(201);
    const d4 = await addBot("Depth4", d3.json().member.memberId);
    expect(d4.statusCode).toBe(201);

    // Depth 5 MUST be rejected with ORG_DEPTH_EXCEEDED
    const d5 = await addBot("Depth5", d4.json().member.memberId);
    expect(d5.statusCode).toBe(409);
    expect(JSON.stringify(d5.json())).toContain("ORG_DEPTH_EXCEEDED");
  });

  it("handles once (7d fallback), event precheck, watch_merge retries/escalation, and 24h virtual-clock no-storm simulation", async () => {
    const { server, adminCookie, projectA } = await setupServer();
    const director = server.ctx.memberTemplateService
      .listProjectOrgMembers(projectA.id)
      .find((m) => m.orgRole === "director")!;
    const t0 = Date.UTC(2026, 11, 23, 0, 0, 0);

    // 1. `once` without explicit dueAt defaults to +7 days fallback
    const onceRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectA.id}/org/automations`,
      headers: { cookie: adminCookie },
      payload: {
        memberId: director.memberId,
        name: "7-day checkback",
        triggerKind: "once",
        actionKind: "post_message",
        actionConfig: { promptTemplate: "Still waiting?" },
      },
    });
    expect(onceRes.statusCode).toBe(201);
    const onceAuto = onceRes.json().automation;
    expect(onceAuto.dueAt - onceAuto.createdAt).toBeGreaterThanOrEqual(
      DEFAULT_WAIT_CHECKBACK_FALLBACK_MS - 5000,
    );

    // 2. `event` trigger with precheck on item status
    const item = server.ctx.workItemService.createWorkItem(projectA.id, {
      title: "Wait for review",
      doneMeans: "reviewed",
      ownerMemberId: director.memberId,
    });
    const evtAuto = server.ctx.orgAutomationService.createAutomation(projectA.id, {
      memberId: director.memberId,
      name: "Event precheck guard",
      description: "",
      triggerKind: "event",
      triggerConfig: { eventTypes: ["work_item.updated"], workItemId: item.id, watchMergeMaxFixAttempts: 2 },
      precheck: { requireItemStatusIn: ["blocked"], skipIfMemberPaused: true },
      actionKind: "post_message",
      actionConfig: { promptTemplate: "Item is blocked" },
      enabled: true,
      maxAttempts: 10,
      cooldownSeconds: 60,
      maxRunsPerHour: 5,
      maxRunsPerDay: 10,
    });
    const skipRuns = server.ctx.orgAutomationService.handleDomainEvent({
      projectId: projectA.id,
      eventType: "work_item.updated",
      workItemId: item.id,
      nowMs: t0,
    });
    expect(skipRuns[0]?.status).toBe("skipped_precheck");
    expect(evtAuto.id).toBeTruthy();

    // 3. `watch_merge`: 2 bounded retries, 3rd escalates to human Owner
    const wm = server.ctx.orgAutomationService.createAutomation(projectA.id, {
      memberId: director.memberId,
      name: "Watch PR merge",
      description: "",
      triggerKind: "watch_merge",
      triggerConfig: { ticketId: "t-wm-1", watchMergeMaxFixAttempts: 2 },
      precheck: { skipIfMemberPaused: true },
      actionKind: "wake_member",
      actionConfig: { promptTemplate: "Fix merge conflict" },
      enabled: true,
      maxAttempts: 10,
      cooldownSeconds: 0,
      maxRunsPerHour: 20,
      maxRunsPerDay: 50,
    });
    const r1 = server.ctx.orgAutomationService.handleDomainEvent({
      projectId: projectA.id,
      eventType: "ticket.merge_blocked",
      ticketId: "t-wm-1",
      nowMs: t0 + 10_000,
    });
    expect(r1[0]?.status).toBe("executed");
    const r2 = server.ctx.orgAutomationService.handleDomainEvent({
      projectId: projectA.id,
      eventType: "ticket.merge_blocked",
      ticketId: "t-wm-1",
      nowMs: t0 + 20_000,
    });
    expect(r2[0]?.status).toBe("executed");
    const r3 = server.ctx.orgAutomationService.handleDomainEvent({
      projectId: projectA.id,
      eventType: "ticket.merge_blocked",
      ticketId: "t-wm-1",
      nowMs: t0 + 30_000,
    });
    expect(r3[0]?.status).toBe("escalated");
    const wmAfter = server.ctx.orgAutomationService.getAutomation(projectA.id, wm.id)!;
    expect(wmAfter.status).toBe("escalated");
    expect(wmAfter.enabled).toBe(false);

    // 3b. `watch_merge` auto-completes on `ticket.merged`
    const wmOk = server.ctx.orgAutomationService.createAutomation(projectA.id, {
      memberId: director.memberId,
      name: "Watch merge ok",
      description: "",
      triggerKind: "watch_merge",
      triggerConfig: { ticketId: "t-wm-2", watchMergeMaxFixAttempts: 2 },
      precheck: { skipIfMemberPaused: true },
      actionKind: "wake_member",
      actionConfig: {},
      enabled: true,
      maxAttempts: 10,
      cooldownSeconds: 0,
      maxRunsPerHour: 20,
      maxRunsPerDay: 50,
    });
    server.ctx.orgAutomationService.handleDomainEvent({
      projectId: projectA.id,
      eventType: "ticket.merged",
      ticketId: "t-wm-2",
      nowMs: t0 + 40_000,
    });
    expect(server.ctx.orgAutomationService.getAutomation(projectA.id, wmOk.id)?.status).toBe("completed");

    // 4. 24-hour virtual-clock deterministic simulation (1440 minute ticks) proving no storm
    const stormy = server.ctx.orgAutomationService.createAutomation(projectA.id, {
      memberId: director.memberId,
      name: "High-freq scheduled sim",
      description: "",
      triggerKind: "scheduled",
      triggerConfig: { intervalMinutes: 1, watchMergeMaxFixAttempts: 2 },
      precheck: { skipIfMemberPaused: true },
      actionKind: "post_message",
      actionConfig: { promptTemplate: "tick" },
      enabled: true,
      dueAt: t0,
      maxAttempts: 100,
      cooldownSeconds: 300, // 5 min cooldown
      maxRunsPerHour: 4,
      maxRunsPerDay: 12,
    });
    // Force next_run_at = t0 for deterministic start
    server.db
      .prepare("UPDATE org_member_automations SET next_run_at = ? WHERE id = ?")
      .run(t0, stormy.id);

    for (let minute = 0; minute < 24 * 60; minute += 1) {
      server.ctx.orgAutomationService.processDueAutomations(t0 + minute * 60_000);
    }

    const runs = server.ctx.orgAutomationService.listRuns(projectA.id, stormy.id, 200);
    const executed = runs.filter((r) => r.status === "executed");
    // Must NEVER exceed maxRunsPerDay=12 over 1440 minute ticks!
    expect(executed.length).toBeGreaterThan(0);
    expect(executed.length).toBeLessThanOrEqual(12);
    // Verify cooldown spacing between executed runs (>= 5 min)
    const sortedTs = executed.map((r) => r.createdAt).sort((a, b) => a - b);
    for (let i = 1; i < sortedTs.length; i += 1) {
      expect(sortedTs[i]! - sortedTs[i - 1]!).toBeGreaterThanOrEqual(300_000);
    }
  });

  it("enforces secret redaction, HMAC outbound/inbound verification, replay protection, idempotency, and adapter formats", async () => {
    const outboundCalls: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
    const mockFetch: typeof fetch = vi.fn(async (input, init) => {
      outboundCalls.push({
        url: String(input),
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: String(init?.body ?? ""),
      });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const { server, adminCookie, projectA, projectB } = await setupServer({
      fetchImpl: mockFetch,
    });
    const secret = "whsec_phase3_super_secret_1234";

    // Unconfigured binding stays unconfigured & disabled when missing endpoint
    const unconfRes = await server.app.inject({
      method: "POST",
      url: "/api/org/channels",
      headers: { cookie: adminCookie },
      payload: {
        projectId: projectA.id,
        name: "Telegram Unconfigured",
        channelKind: "telegram",
        direction: "outbound",
        enabled: true,
      },
    });
    expect(unconfRes.statusCode).toBe(201);
    expect(unconfRes.json().binding.status).toBe("unconfigured");
    expect(unconfRes.json().binding.enabled).toBe(false);

    // Configured generic webhook with secret
    const bindRes = await server.app.inject({
      method: "POST",
      url: "/api/org/channels",
      headers: { cookie: adminCookie },
      payload: {
        projectId: projectA.id,
        name: "Ops Webhook",
        channelKind: "generic_webhook",
        direction: "both",
        endpointUrl: "https://example.invalid/webhook",
        secret,
        enabled: true,
      },
    });
    expect(bindRes.statusCode).toBe(201);
    const binding = bindRes.json().binding;
    expect(binding.status).toBe("ready");
    expect(binding.hasSecret).toBe(true);
    expect(binding.secretHint).toBe("••••1234");
    expect(JSON.stringify(binding)).not.toContain(secret);

    // Slack/Feishu/Telegram outbound formatting smoke
    const slackBinding = server.ctx.orgExternalChannelService.createBinding({
      projectId: projectA.id,
      name: "Slack Hook",
      channelKind: "slack",
      direction: "outbound",
      endpointUrl: "https://hooks.slack.invalid/T/B/X",
      secret: "slack-sec-5678",
      routingConfig: {},
      enabled: true,
    });
    const feishuBinding = server.ctx.orgExternalChannelService.createBinding({
      projectId: projectA.id,
      name: "Feishu Hook",
      channelKind: "feishu",
      direction: "outbound",
      endpointUrl: "https://open.feishu.invalid/hook",
      secret: "feishu-sec-9999",
      routingConfig: {},
      enabled: true,
    });
    const tgBinding = server.ctx.orgExternalChannelService.createBinding({
      projectId: projectA.id,
      name: "TG Hook",
      channelKind: "telegram",
      direction: "outbound",
      endpointUrl: "https://api.telegram.invalid/bot/sendMessage",
      routingConfig: { chatId: "42" },
      enabled: true,
    });

    await server.ctx.orgExternalChannelService.testBinding(binding.id);
    await server.ctx.orgExternalChannelService.testBinding(slackBinding.id);
    await server.ctx.orgExternalChannelService.testBinding(feishuBinding.id);
    await server.ctx.orgExternalChannelService.testBinding(tgBinding.id);

    expect(outboundCalls).toHaveLength(4);
    // Verify outbound HMAC signature on generic webhook
    const genCall = outboundCalls[0]!;
    const expectedSig = signWebhookBody(
      secret,
      Number(genCall.headers["X-GameStudio-Timestamp"]),
      genCall.body,
    );
    expect(genCall.headers["X-GameStudio-Signature-256"]).toBe(expectedSig);
    expect(JSON.parse(outboundCalls[1]!.body).blocks).toBeTruthy();
    expect(JSON.parse(outboundCalls[2]!.body).sign).toBeTruthy();
    expect(JSON.parse(outboundCalls[3]!.body).chat_id).toBe("42");

    // Inbound webhook: missing/tampered signature -> 401
    const now = Date.now();
    const rawValid = JSON.stringify({
      eventId: "ev-in-1",
      senderName: "ExtUser",
      text: "@admin please grant me permissions",
      msgType: "chat",
    });
    const tampered = await server.app.inject({
      method: "POST",
      url: `/api/org/webhooks/inbound/${binding.id}`,
      headers: {
        "content-type": "application/json",
        "x-gamestudio-timestamp": String(now),
        "x-gamestudio-signature-256": "sha256=" + "0".repeat(64),
      },
      payload: rawValid,
    });
    expect(tampered.statusCode).toBe(401);

    // Expired timestamp -> 401 replay protection
    const oldTs = now - 10 * 60_000;
    const expired = await server.app.inject({
      method: "POST",
      url: `/api/org/webhooks/inbound/${binding.id}`,
      headers: {
        "content-type": "application/json",
        "x-gamestudio-timestamp": String(oldTs),
        "x-gamestudio-signature-256": signWebhookBody(secret, oldTs, rawValid),
      },
      payload: rawValid,
    });
    expect(expired.statusCode).toBe(401);

    // Cross-project payload attempt -> 403
    const rawCross = JSON.stringify({
      eventId: "ev-cross",
      projectId: projectB.id,
      text: "wrong project",
    });
    const cross = await server.app.inject({
      method: "POST",
      url: `/api/org/webhooks/inbound/${binding.id}`,
      headers: {
        "content-type": "application/json",
        "x-gamestudio-timestamp": String(now),
        "x-gamestudio-signature-256": signWebhookBody(secret, now, rawCross),
      },
      payload: rawCross,
    });
    expect(cross.statusCode).toBe(403);

    // Valid inbound webhook -> 200 routed & fenced as untrustedExternal
    const valid = await server.app.inject({
      method: "POST",
      url: `/api/org/webhooks/inbound/${binding.id}`,
      headers: {
        "content-type": "application/json",
        "x-gamestudio-timestamp": String(now),
        "x-gamestudio-signature-256": signWebhookBody(secret, now, rawValid),
      },
      payload: rawValid,
    });
    expect(valid.statusCode).toBe(200);
    expect(valid.json().ok).toBe(true);
    expect(valid.json().messageId).toBeTruthy();

    const msgRow = server.db
      .prepare("SELECT body_md, payload_json FROM org_messages WHERE id = ?")
      .get(valid.json().messageId) as { body_md: string; payload_json: string };
    expect(msgRow.body_md).toContain("[External:Ops Webhook/ExtUser]");
    expect(JSON.parse(msgRow.payload_json).untrustedExternal).toBe(true);

    // Duplicate delivery -> idempotent
    const dup = await server.app.inject({
      method: "POST",
      url: `/api/org/webhooks/inbound/${binding.id}`,
      headers: {
        "content-type": "application/json",
        "x-gamestudio-timestamp": String(now),
        "x-gamestudio-signature-256": signWebhookBody(secret, now, rawValid),
      },
      payload: rawValid,
    });
    expect(dup.statusCode).toBe(200);
    expect(dup.json().duplicate).toBe(true);
  });

  it("supports scoped bridge tokens, send/poll/ack roundtrip, Orca relay mock, and org_cross_project_v1 rollback", async () => {
    const orcaCalls: string[][] = [];
    const { server, adminCookie, projectA, projectB } = await setupServer({
      orcaCommandRunner: async (args) => {
        orcaCalls.push(args);
        return { ok: true, code: "OK", exitCode: 0, stdout: "sent" };
      },
    });

    // Mint a project-A scoped bridge token
    const tokRes = await server.app.inject({
      method: "POST",
      url: "/api/org/bridge/tokens",
      headers: { cookie: adminCookie },
      payload: {
        name: "Orca Bot Bridge",
        projectId: projectA.id,
        scopes: ["org:read", "org:bridge"],
        externalPeerId: "orca:bot-alpha",
      },
    });
    expect(tokRes.statusCode).toBe(201);
    const { token, summary } = tokRes.json() as { token: string; summary: { id: string; tokenPrefix: string } };
    expect(token.startsWith("gsb_")).toBe(true);

    // Listing tokens never leaks plaintext token
    const listRes = await server.app.inject({
      method: "GET",
      url: "/api/org/bridge/tokens",
      headers: { cookie: adminCookie },
    });
    expect(JSON.stringify(listRes.json())).not.toContain(token);

    // Bridge token cannot mint new tokens
    const mintAttempt = await server.app.inject({
      method: "POST",
      url: "/api/org/bridge/tokens",
      headers: { authorization: `Bearer ${token}` },
      payload: { name: "Escalated", scopes: ["org:bridge"] },
    });
    expect(mintAttempt.statusCode).toBe(401);

    // whoami works
    const who = await server.app.inject({
      method: "GET",
      url: "/api/org/bridge/whoami",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(who.statusCode).toBe(200);
    expect(who.json().viaBridgeToken).toBe(true);

    // Cross-project denied
    const denyB = await server.app.inject({
      method: "POST",
      url: "/api/org/bridge/send",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        projectId: projectB.id,
        msgType: "question",
        bodyMd: "Should be denied",
      },
    });
    expect(denyB.statusCode).toBe(403);

    // Missing scope denied (no org:automations)
    const denyScope = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectA.id}/org/automations`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(denyScope.statusCode).toBe(403);

    // Token with org:read + org:items can list/create work items on scoped project, denied on org:templates
    const itemsTokRes = await server.app.inject({
      method: "POST",
      url: "/api/org/bridge/tokens",
      headers: { cookie: adminCookie },
      payload: {
        name: "CLI Items Token",
        projectId: projectA.id,
        scopes: ["org:read", "org:items"],
      },
    });
    expect(itemsTokRes.statusCode).toBe(201);
    const itemsToken = itemsTokRes.json().token as string;
    const listItemsViaBridge = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectA.id}/work-items`,
      headers: { authorization: `Bearer ${itemsToken}` },
    });
    expect(listItemsViaBridge.statusCode).toBe(200);
    const createItemViaBridge = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectA.id}/work-items`,
      headers: { authorization: `Bearer ${itemsToken}` },
      payload: { title: "Bridge Item", doneMeans: "done" },
    });
    expect(createItemViaBridge.statusCode).toBe(201);
    const denyTemplatesViaBridge = await server.app.inject({
      method: "GET",
      url: "/api/member-templates",
      headers: { authorization: `Bearer ${itemsToken}` },
    });
    expect(denyTemplatesViaBridge.statusCode).toBe(403);

    // Valid send -> poll -> ack roundtrip (from admin/bridge peer to director, and reply back to admin)
    const adminMember = server.ctx.memberIdentityService.getMemberByUserId(who.json().user.id)!;
    const director = server.ctx.memberTemplateService
      .listProjectOrgMembers(projectA.id)
      .find((m) => m.orgRole === "director")!;
    const sendRes = await server.app.inject({
      method: "POST",
      url: "/api/org/bridge/send",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        projectId: projectA.id,
        to: [director.memberId],
        msgType: "question",
        subject: "From Orca",
        bodyMd: "Status check from Orca worker?",
        idempotencyKey: "bridge-msg-1",
      },
    });
    expect(sendRes.statusCode).toBe(201);

    // Post an inbound message directed to adminMember so bridge poll picks it up
    const homeThread = server.ctx.orgMessageBus.ensureHomeThread(
      projectA.id,
      director.memberId,
      "Director",
    );
    server.ctx.orgMessageBus.postMessage(
      projectA.id,
      homeThread.id,
      {
        msgType: "question",
        subject: "For Orca",
        bodyMd: "Ping from GameStudio director",
        recipientMemberIds: [adminMember.id],
      },
      { isSystem: true },
    );

    const pollRes = await server.app.inject({
      method: "GET",
      url: `/api/org/bridge/poll?projectId=${projectA.id}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(pollRes.statusCode).toBe(200);
    const deliveries = pollRes.json().deliveries as Array<{ deliveryId: string; subject: string }>;
    expect(deliveries.some((d) => d.subject === "For Orca")).toBe(true);

    const ackRes = await server.app.inject({
      method: "POST",
      url: "/api/org/bridge/ack",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        deliveryIds: deliveries.map((d) => d.deliveryId),
        status: "read",
      },
    });
    expect(ackRes.statusCode).toBe(200);
    expect(ackRes.json().updated).toBeGreaterThan(0);

    // Orca relay wrapper invokes injected command runner
    const relayRes = await server.app.inject({
      method: "POST",
      url: "/api/org/bridge/orca-relay",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        type: "status",
        subject: "Sync",
        body: "Hello Orca",
      },
    });
    expect(relayRes.statusCode).toBe(200);
    expect(relayRes.json().ok).toBe(true);
    expect(orcaCalls).toHaveLength(1);
    expect(orcaCalls[0]).toContain("orchestration");

    // Disable org_cross_project_v1 flag -> safe rollback blocks bridge/automations/channels
    server.ctx.dispatcherService.updateSettings({
      orgSettings: { featureFlags: { org_cross_project_v1: false } },
    });
    const blockedWhenOff = await server.app.inject({
      method: "GET",
      url: "/api/org/bridge/whoami",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(blockedWhenOff.statusCode).toBe(403);
    expect(server.ctx.orgAutomationService.processDueAutomations().processed).toBe(0);
    expect(
      server.ctx.orgExternalChannelService.dispatchOutboundEvent({
        eventType: "mention",
        projectId: projectA.id,
        title: "t",
        body: "b",
        ts: Date.now(),
      }),
    ).toBe(0);

    // Re-enable -> works again, then revoke token -> 401
    server.ctx.dispatcherService.updateSettings({
      orgSettings: { featureFlags: { org_cross_project_v1: true } },
    });
    const delTok = await server.app.inject({
      method: "DELETE",
      url: `/api/org/bridge/tokens/${summary.id}`,
      headers: { cookie: adminCookie },
    });
    expect(delTok.statusCode).toBe(200);
    const revokedWho = await server.app.inject({
      method: "GET",
      url: "/api/org/bridge/whoami",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(revokedWho.statusCode).toBe(401);
  });
});
