import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { ServiceError } from "../src/services/json-helpers.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

async function loginAs(
  server: Awaited<ReturnType<typeof buildServer>>,
  username: string,
  password: string,
) {
  const res = await server.app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { username, password },
  });
  expect(res.statusCode).toBe(200);
  const cookie = String(res.headers["set-cookie"] ?? "").split(";")[0]!;
  return {
    cookie,
    userId: res.json().user.id as string,
    memberId: res.json().memberId as string,
  };
}

describe("Wave 1-4: Org P0 IDOR, Permissions, Shared Bot & Stability (TDD)", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function bootFixture(options?: {
    botDriver?: import("../src/org/bot-turn-runner.js").BotDriver;
    deferBackgroundStart?: boolean;
  }) {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(TEMP_BASE, "gs-org-sec-w1-"));
    cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));

    const workspaceA = path.join(tmp, "workspace-a");
    fs.mkdirSync(path.join(workspaceA, "docs"), { recursive: true });
    fs.writeFileSync(path.join(workspaceA, "docs", "readme.md"), "# A\n", "utf8");

    const config = loadServerConfig({
      ...process.env,
      STUDIO_DATA_DIR: tmp,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "admin-password-123",
      STUDIO_TOKEN_SECRET: "org-sec-w1-secret-0123456789abcdef01",
      STUDIO_DISCOVERY_ENABLED: "false",
    });

    const server = await buildServer(config, {
      runtimeDriver: new FakeAcpDriver(),
      deferBackgroundStart: options?.deferBackgroundStart ?? true,
      ...(options?.botDriver ? { botDriver: options.botDriver } : {}),
    });
    cleanups.push(() => server.close());

    const admin = await loginAs(server, "admin", "admin-password-123");

    const pARes = await server.app.inject({
      method: "POST",
      url: "/api/projects/quick-setup",
      headers: { cookie: admin.cookie },
      payload: {
        slug: "org-sec-a",
        name: "OrgSecA",
        engineType: "web",
        localPath: workspaceA,
        repoKind: "folder",
        syncLocalSkills: false,
        standardizeOnImport: false,
      },
    });
    expect(pARes.statusCode).toBe(201);
    const projectA = pARes.json().project.id as string;

    const pBRes = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie: admin.cookie },
      payload: { slug: "org-sec-b", name: "OrgSecB", engineType: "web" },
    });
    expect(pBRes.statusCode).toBe(201);
    const projectB = pBRes.json().project.id as string;

    const directorA = server.ctx.memberProfileService.getProjectDirectorMember(projectA)!;
    const directorB = server.ctx.memberProfileService.getProjectDirectorMember(projectB)!;
    expect(directorA).toBeTruthy();
    expect(directorB).toBeTruthy();

    // Create a user with access ONLY to projectA (no governance_manage)
    const createUserA = await server.app.inject({
      method: "POST",
      url: "/api/users",
      headers: { cookie: admin.cookie },
      payload: {
        username: "manager_a",
        displayName: "Manager A",
        password: "manager-password-123",
        role: "member",
        allProjects: false,
        permissions: ["view", "discuss", "task_manage", "capability_manage", "project_manage"],
        projectAccess: [{ projectId: projectA }],
        mustChangePassword: false,
      },
    });
    expect(createUserA.statusCode).toBe(201);
    const managerAUserId = createUserA.json().user.id as string;
    const managerA = await loginAs(server, "manager_a", "manager-password-123");

    // Bind managerA as owner of projectA so managerA has manage_org/edit_charter/memory_review/memory_admin on projectA
    const bindRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectA}/org/members`,
      headers: { cookie: admin.cookie },
      payload: {
        kind: "human",
        displayName: "Manager A",
        orgRole: "owner",
        userId: managerAUserId,
        permissions: {
          view: true,
          message: true,
          manage_org: true,
          edit_charter: true,
          memory_review: true,
          memory_admin: true,
          edit_items: true,
          template_use: true,
        },
      },
    });
    expect(bindRes.statusCode).toBe(201);

    return {
      server,
      tmp,
      config,
      workspaceA,
      admin,
      managerA,
      projectA,
      projectB,
      memberA: directorA.memberId,
      memberB: directorB.memberId,
    };
  }

  it("blocks all 11 cross-project / cross-member IDOR routes while keeping valid in-project calls working", async () => {
    const { server, admin, managerA, projectA, projectB, memberA, memberB } = await bootFixture();

    // Seed project B bot profile revision v2, memory fact, forgotten fact, topic, and compaction proposal
    const profileB = server.ctx.memberProfileService.getProfile(projectB, memberB).profile!;
    server.ctx.memberProfileService.updateProfile(
      projectB,
      memberB,
      { expectedVersion: profileB.profileVersion, charterMd: "Secret B charter v2" },
      { userId: admin.userId, isBot: false },
    );

    const factB = server.ctx.memoryFreshnessService.writeFact(
      memberB,
      projectB,
      { text: "项目B偏好：回答一律简洁", sourceKind: "owner_direct", kind: "preference", scope: "project" },
      { actorKind: "human", userId: admin.userId, memberId: admin.memberId, isOwner: true },
    ).fact;

    const forgottenFactB = server.ctx.memoryFreshnessService.writeFact(
      memberB,
      projectB,
      { text: "项目B偏好：已归档偏好", sourceKind: "manual_ui", kind: "preference", scope: "project" },
      { actorKind: "human", userId: admin.userId, memberId: admin.memberId, isOwner: true },
    ).fact;
    server.ctx.memoryFreshnessService.forgetFact(
      forgottenFactB.id,
      { actorKind: "human", userId: admin.userId, memberId: admin.memberId },
      "seed",
    );

    const topicB = server.ctx.memoryFreshnessService.upsertTopic(
      memberB,
      projectB,
      { slug: "pref-style-b", title: "项目B风格偏好", summary: "简洁", bodyMd: "回复保持简洁" },
      { actorKind: "human", userId: admin.userId, memberId: admin.memberId },
    );

    const proposalBId = "mprop-idor-b";
    const now = Date.now();
    server.ctx.db
      .prepare(
        `INSERT INTO memory_compaction_proposals (
           id, member_id, project_id, proposal_kind, title, rationale, source_fact_ids_json,
           proposed_payload_json, status, created_at
         ) VALUES (?, ?, ?, 'forget_stale', 'B proposal', 'B rationale', ?, '{}', 'pending', ?)`,
      )
      .run(proposalBId, memberB, projectB, JSON.stringify([factB.id]), now);

    // 1..8: 8 memory IDOR routes (using valid memberA in URL but targeting projectB/memberB resource IDs)
    const memoryChecks: Array<{ method: "PATCH" | "POST"; url: string; payload: Record<string, unknown> }> = [
      {
        method: "PATCH",
        url: `/api/projects/${projectA}/members/${memberA}/memory/facts/${factB.id}`,
        payload: { expectedVersion: factB.version, text: "已篡改偏好" },
      },
      {
        method: "POST",
        url: `/api/projects/${projectA}/members/${memberA}/memory/facts/${factB.id}/verify`,
        payload: {},
      },
      {
        method: "POST",
        url: `/api/projects/${projectA}/members/${memberA}/memory/facts/${factB.id}/pin`,
        payload: { pinned: true },
      },
      {
        method: "POST",
        url: `/api/projects/${projectA}/members/${memberA}/memory/facts/${factB.id}/forget`,
        payload: { reason: "cross-project" },
      },
      {
        method: "POST",
        url: `/api/projects/${projectA}/members/${memberA}/memory/facts/${forgottenFactB.id}/restore`,
        payload: {},
      },
      {
        method: "POST",
        url: `/api/projects/${projectA}/members/${memberA}/memory/facts/${factB.id}/flag-review`,
        payload: { reason: "cross-project flag" },
      },
      {
        method: "PATCH",
        url: `/api/projects/${projectA}/members/${memberA}/memory/topics/${topicB.id}`,
        payload: { title: "篡改主题偏好" },
      },
      {
        method: "POST",
        url: `/api/projects/${projectA}/members/${memberA}/memory/proposals/${proposalBId}/decide`,
        payload: { decision: "approved" },
      },
    ];

    for (const req of memoryChecks) {
      const res = await server.app.inject({
        method: req.method,
        url: req.url,
        headers: { cookie: managerA.cookie },
        payload: req.payload,
      });
      expect([403, 404], `${req.method} ${req.url} should reject cross-project IDOR`).toContain(res.statusCode);
    }

    // Confirm project B resources untouched
    expect(server.ctx.memoryFreshnessService.getFact(factB.id)?.text).toBe("项目B偏好：回答一律简洁");
    expect(server.ctx.memoryFreshnessService.getFact(factB.id)?.pinned).toBe(false);
    expect(server.ctx.memoryFreshnessService.getFact(forgottenFactB.id)?.freshnessState).toBe("forgotten");
    const propRow = server.ctx.db
      .prepare("SELECT status FROM memory_compaction_proposals WHERE id = ?")
      .get(proposalBId) as { status: string };
    expect(propRow.status).toBe("pending");

    // 9..11: 3 bot profile/rollback/pause IDOR routes targeting memberB through projectA
    const patchProfileIdor = await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${projectA}/members/${memberB}/profile`,
      headers: { cookie: managerA.cookie },
      payload: { expectedVersion: 2, charterMd: "hacked from projectA" },
    });
    expect([403, 404]).toContain(patchProfileIdor.statusCode);

    const rollbackProfileIdor = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectA}/members/${memberB}/profile/rollback`,
      headers: { cookie: managerA.cookie },
      payload: { targetVersion: 1 },
    });
    expect([403, 404]).toContain(rollbackProfileIdor.statusCode);

    const pauseIdor = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectA}/members/${memberB}/pause`,
      headers: { cookie: managerA.cookie },
      payload: { paused: true, reason: "idor" },
    });
    expect([403, 404]).toContain(pauseIdor.statusCode);

    expect(server.ctx.memberProfileService.getBotProfile(memberB)?.isPaused).toBe(false);
    expect(server.ctx.memberProfileService.getBotProfile(memberB)?.charterMd).toBe("Secret B charter v2");

    // Valid in-project studio_shared fact owned by memberA remains editable via projectA
    const sharedFactA = server.ctx.memoryFreshnessService.writeFact(
      memberA,
      null,
      { text: "沟通偏好：先给结论", sourceKind: "owner_direct", kind: "preference", scope: "studio_shared" },
      { actorKind: "human", userId: managerA.userId, memberId: managerA.memberId, isOwner: true },
    ).fact;
    const validSharedPin = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectA}/members/${memberA}/memory/facts/${sharedFactA.id}/pin`,
      headers: { cookie: managerA.cookie },
      payload: { pinned: true },
    });
    expect(validSharedPin.statusCode).toBe(200);
    expect(validSharedPin.json().fact.pinned).toBe(true);
  });

  it("fixes channel move auth, bridge token revoke scoping, template visibility, error format A, model pool check, and memory import Zod", async () => {
    const { server, admin, managerA, projectA, projectB, memberA } = await bootFixture();

    // 1. Channel binding move to projectB / null denied for managerA
    const chanA = server.ctx.orgExternalChannelService.createBinding(
      {
        projectId: projectA,
        channelKind: "generic_webhook",
        direction: "outbound",
        name: "Hook A",
        endpointUrl: "https://example.com/hook",
        enabled: false,
      },
      admin.userId,
    );
    const moveToB = await server.app.inject({
      method: "PATCH",
      url: `/api/org/channels/${chanA.id}`,
      headers: { cookie: managerA.cookie },
      payload: { projectId: projectB },
    });
    expect(moveToB.statusCode).toBe(403);

    const moveToStudio = await server.app.inject({
      method: "PATCH",
      url: `/api/org/channels/${chanA.id}`,
      headers: { cookie: managerA.cookie },
      payload: { projectId: null },
    });
    expect(moveToStudio.statusCode).toBe(403);

    // 2. Bridge token revoke denied across projects and for studio-wide tokens
    const tokB = server.ctx.orgBridgeService.createToken(
      { name: "Token B", projectId: projectB, scopes: ["org:read"] },
      server.ctx.authService.getUserById(admin.userId)!,
    );
    const delTokB = await server.app.inject({
      method: "DELETE",
      url: `/api/org/bridge/tokens/${tokB.summary.id}`,
      headers: { cookie: managerA.cookie },
    });
    expect(delTokB.statusCode).toBe(403);

    const tokStudio = server.ctx.orgBridgeService.createToken(
      { name: "Studio Token", projectId: null, scopes: ["org:read"] },
      server.ctx.authService.getUserById(admin.userId)!,
    );
    const delTokStudio = await server.app.inject({
      method: "DELETE",
      url: `/api/org/bridge/tokens/${tokStudio.summary.id}`,
      headers: { cookie: managerA.cookie },
    });
    expect(delTokStudio.statusCode).toBe(403);

    // 3. Template listing enforces assertProjectVisible and hides projectB templates
    const tplB = server.ctx.memberTemplateService.createTemplate(
      {
        slug: "secret-tpl-b",
        name: "Secret B Template",
        scope: "project",
        projectId: projectB,
        kind: "bot",
        archetypeId: server.ctx.memberTemplateService.listArchetypes()[0]!.id,
      },
      admin.userId,
    );
    const orgTplB = server.ctx.memberTemplateService.createOrgTemplate(
      {
        slug: "secret-org-tpl-b",
        name: "Secret B Org Template",
        scope: "project",
        projectId: projectB,
        slots: [],
      },
      admin.userId,
    );

    const listMemberTplB = await server.app.inject({
      method: "GET",
      url: `/api/member-templates?projectId=${projectB}`,
      headers: { cookie: managerA.cookie },
    });
    expect(listMemberTplB.statusCode).toBe(403);

    const listOrgTplB = await server.app.inject({
      method: "GET",
      url: `/api/org-templates?projectId=${projectB}`,
      headers: { cookie: managerA.cookie },
    });
    expect(listOrgTplB.statusCode).toBe(403);

    const listMemberTplAll = await server.app.inject({
      method: "GET",
      url: "/api/member-templates",
      headers: { cookie: managerA.cookie },
    });
    expect(listMemberTplAll.statusCode).toBe(200);
    expect(
      (listMemberTplAll.json().templates as Array<{ id: string }>).some((t) => t.id === tplB.id),
    ).toBe(false);

    const listOrgTplAll = await server.app.inject({
      method: "GET",
      url: "/api/org-templates",
      headers: { cookie: managerA.cookie },
    });
    expect(listOrgTplAll.statusCode).toBe(200);
    expect(
      (listOrgTplAll.json().templates as Array<{ id: string }>).some((t) => t.id === orgTplB.id),
    ).toBe(false);

    // 4. Error format A on missing template
    const missingTpl = await server.app.inject({
      method: "GET",
      url: "/api/member-templates/nonexistent-tpl-id",
      headers: { cookie: admin.cookie },
    });
    expect(missingTpl.statusCode).toBe(404);
    expect(missingTpl.json()).toMatchObject({
      error: "TEMPLATE_NOT_FOUND",
      message: "Template not found",
    });
    expect(missingTpl.json().code).toBeUndefined();

    // 5. assertOrgModelSelectionAllowed wired on member creation and template instantiation
    server.ctx.dispatcherService.updateSettings({
      dispatchSchemaVersion: 3,
      modelPool: {
        entries: [{ providerId: "allowed-provider", modelId: "allowed-model" }],
      },
    } as never);

    const badCreateMember = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectA}/org/members`,
      headers: { cookie: admin.cookie },
      payload: {
        kind: "bot",
        displayName: "Bad Model Bot",
        turnModelPrefs: { providerId: "forbidden-provider", modelId: "forbidden-model" },
      },
    });
    expect(badCreateMember.statusCode).toBe(400);
    expect(badCreateMember.json().error).toBe("MODEL_NOT_SELECTED");

    const studioTpl = server.ctx.memberTemplateService
      .listTemplates()
      .find((t) => t.projectId === null || t.projectId === projectA)!;
    const badInstantiate = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectA}/org/members/instantiate-from-template`,
      headers: { cookie: admin.cookie },
      payload: {
        templateIdOrSlug: studioTpl.id,
        displayName: "Bad Model Instantiated Bot",
        botProfileOverrides: {
          turnModelPrefs: { providerId: "forbidden-provider", modelId: "forbidden-model" },
        },
      },
    });
    expect(badInstantiate.statusCode).toBe(400);
    expect(badInstantiate.json().error).toBe("MODEL_NOT_SELECTED");

    // 6. memory/import route-level Zod rejects malformed bundle
    const badImport = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectA}/members/${memberA}/memory/import`,
      headers: { cookie: managerA.cookie },
      payload: { invalid: true },
    });
    expect(badImport.statusCode).toBe(400);
    expect(badImport.json().error).toBe("INVALID_MEMORY_BUNDLE");
  });

  it("fixes shared bot ensureHomeThread PK collision including legacy thread-home-${memberId} rows", async () => {
    const { server, admin, projectA, projectB } = await bootFixture();

    const sharedBot = server.ctx.studioMemberService.createStudioMember(
      {
        kind: "bot",
        displayName: "Shared QA Bot",
        studioShared: true,
        initialProjectId: projectA,
      },
      { userId: admin.userId, memberId: admin.memberId },
    );
    server.ctx.studioMemberService.attachMemberToProject(projectB, {
      memberId: sharedBot.memberId,
    });

    // Simulate legacy home thread ID format `thread-home-${memberId}` in projectA
    const now = Date.now();
    server.ctx.db.prepare("DELETE FROM org_threads WHERE owner_member_id = ? AND kind = 'home'").run(sharedBot.memberId);
    server.ctx.db
      .prepare(
        `INSERT INTO org_threads (
           id, project_id, kind, title, owner_member_id, work_item_id,
           is_private, participants_json, version, created_by_member_id, created_at, updated_at
         ) VALUES (?, ?, 'home', 'Legacy Home', ?, NULL, 0, ?, 1, ?, ?, ?)`,
      )
      .run(
        `thread-home-${sharedBot.memberId}`,
        projectA,
        sharedBot.memberId,
        JSON.stringify([sharedBot.memberId]),
        sharedBot.memberId,
        now,
        now,
      );

    const homeA = server.ctx.orgMessageBus.ensureHomeThread(projectA, sharedBot.memberId, "A Home");
    expect(homeA.id).toBe(`thread-home-${sharedBot.memberId}`);
    expect(homeA.projectId).toBe(projectA);

    const homeB = server.ctx.orgMessageBus.ensureHomeThread(projectB, sharedBot.memberId, "B Home");
    expect(homeB.projectId).toBe(projectB);
    expect(homeB.id).toBe(`thread-home-${projectB}-${sharedBot.memberId}`);
    expect(homeB.id).not.toBe(homeA.id);
  });

  it("fixes readArtifact SQL columns, R2 permission inversion, and director-digest budget key", async () => {
    const { server, admin, workspaceA, projectA, memberA } = await bootFixture();

    // 1. readArtifact SQL uses name & storage_rel_path and redacts secrets
    const taskRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectA}/tasks`,
      headers: { cookie: admin.cookie },
      payload: {
        title: "Artifact Read Task",
        taskType: "code",
      },
    });
    expect(taskRes.statusCode).toBe(201);
    const taskId = taskRes.json().task.id as string;

    const saved = await server.ctx.artifactService.saveUploadedStream(
      {
        projectId: projectA,
        taskId,
        uploadedByMemberId: admin.memberId,
        kind: "markdown",
        name: "design-notes.md",
        fileName: "design-notes.md",
        mimeType: "text/markdown; charset=utf-8",
      },
      Readable.from([Buffer.from("Note: api_key=supersecret123456\n", "utf8")]),
    );

    const profA = server.ctx.memberProfileService.getBotProfile(memberA)!;
    server.ctx.memberProfileService.updateProfile(
      projectA,
      memberA,
      { expectedVersion: profA.profileVersion, readScope: { tier: "R2", allowedDocGlobs: ["docs/**"] } },
      { userId: admin.userId, isBot: false },
    );

    const art = server.ctx.memberReadContextGateway.readArtifact(projectA, memberA, saved.id);
    expect(art.id).toBe(saved.id);
    expect(art.title).toBe("design-notes.md");
    expect(art.preview).toContain("[REDACTED]");
    expect(art.preview).not.toContain("supersecret123456");

    // 2. R2 permission inversion fixed: allowR2CodeSummary=false clamps max_read_scope=R2 to R1, keeps R0 at R0
    server.ctx.orgSettingsService.updateProjectOrgConfig(projectA, {
      allowR2CodeSummary: false,
    });
    const sharedNoTplBot = server.ctx.studioMemberService.createStudioMember(
      {
        kind: "bot",
        displayName: "NoTpl R2 Bot",
        studioShared: true,
        initialProjectId: projectA,
      },
      { userId: admin.userId, memberId: admin.memberId },
    );
    const noTplProf = server.ctx.memberProfileService.getBotProfile(sharedNoTplBot.memberId)!;
    server.ctx.memberProfileService.updateProfile(
      projectA,
      sharedNoTplBot.memberId,
      { expectedVersion: noTplProf.profileVersion, readScope: { tier: "R2", allowedDocGlobs: ["docs/**"] } },
      { userId: admin.userId, isBot: false },
    );
    expect(server.ctx.memberReadContextGateway.getEffectiveReadScope(projectA, sharedNoTplBot.memberId).tier).toBe("R1");

    // R0 ceiling stays R0 (never elevated to R1)
    server.ctx.db
      .prepare("UPDATE project_members SET read_scope_override_json = ? WHERE project_id = ? AND member_id = ?")
      .run(JSON.stringify({ tier: "R0" }), projectA, sharedNoTplBot.memberId);
    expect(server.ctx.memberReadContextGateway.getEffectiveReadScope(projectA, sharedNoTplBot.memberId).tier).toBe("R0");

    // 3. DirectorDigest reads projects.settings_json.org.dailyBudgetUsd
    server.ctx.orgSettingsService.updateProjectOrgConfig(projectA, {
      dailyBudgetUsd: 42.5,
    });
    const digest = server.ctx.directorDigestService.generateProjectDigest(projectA);
    expect(digest.budgetSummary.dailyBudgetUsd).toBe(42.5);

    void workspaceA;
    void ServiceError;
  });

  it("recovers interrupted running bot_turns on startup and settles trigger_delivery_id on failure", async () => {
    const failingDriver = {
      driverName: "failing-test-driver",
      async executeTurn() {
        throw new Error("Simulated bot driver crash");
      },
    };
    const { server, admin, projectA, memberA } = await bootFixture({
      botDriver: failingDriver,
      deferBackgroundStart: true,
    });

    const thread = server.ctx.orgMessageBus.ensureHomeThread(projectA, memberA, "Bot Home");
    const sent = server.ctx.orgMessageBus.postMessage(
      projectA,
      thread.id,
      {
        msgType: "chat",
        bodyMd: "trigger restart recovery",
        recipientMemberIds: [memberA],
      },
      { memberId: admin.memberId, userId: admin.userId },
    );
    const deliveryRow = server.ctx.db
      .prepare("SELECT id FROM org_deliveries WHERE message_id = ? AND recipient_member_id = ? LIMIT 1")
      .get(sent.message.id, memberA) as { id: string };

    // Seed a bot_turn stuck in 'running' from before crash
    const stuckTurnId = "bturn-stuck-running-1";
    const startedAt = Date.now() - 12_000;
    server.ctx.db
      .prepare(
        `INSERT INTO bot_turns (
           id, project_id, member_id, trigger_kind, trigger_message_id, trigger_delivery_id,
           thread_id, status, outcome, driver_name, read_scope_tier,
           input_snapshot_json, context_refs_json, actions_json, output_text,
           started_at, created_at, updated_at
         ) VALUES (?, ?, ?, 'message', ?, ?, ?, 'running', 'pending', 'test', 'R0', '{}', '[]', '[]', '', ?, ?, ?)`,
      )
      .run(stuckTurnId, projectA, memberA, sent.message.id, deliveryRow.id, thread.id, startedAt, startedAt, startedAt);
    server.ctx.db
      .prepare("UPDATE org_deliveries SET status = 'unread', wake_requested = 1 WHERE id = ?")
      .run(deliveryRow.id);

    // Calling startBackgroundServices() invokes recoverInterruptedBotTurns() automatically
    await server.startBackgroundServices();

    const recovered = server.ctx.botTurnRunner.getTurnDetail(projectA, stuckTurnId)!;
    expect(recovered.status).toBe("failed");
    expect(recovered.outcome).toBe("failed");
    expect(recovered.endedAt).not.toBeNull();
    expect(recovered.errorMessage).toContain("Interrupted");

    const updatedDeliv = server.ctx.db
      .prepare("SELECT status, wake_requested FROM org_deliveries WHERE id = ?")
      .get(deliveryRow.id) as { status: string; wake_requested: number };
    expect(updatedDeliv.status).not.toBe("unread");
    expect(updatedDeliv.wake_requested).toBe(0);

    // Failure path of executeQueuedTurn also settles trigger_delivery_id
    const sent2 = server.ctx.orgMessageBus.postMessage(
      projectA,
      thread.id,
      {
        msgType: "chat",
        bodyMd: "trigger runtime failure",
        recipientMemberIds: [memberA],
      },
      { memberId: admin.memberId, userId: admin.userId },
    );
    const deliv2 = server.ctx.db
      .prepare("SELECT id FROM org_deliveries WHERE message_id = ? AND recipient_member_id = ? LIMIT 1")
      .get(sent2.message.id, memberA) as { id: string };
    const queued = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId: projectA,
      memberId: memberA,
      triggerKind: "message",
      triggerMessageId: sent2.message.id,
      triggerDeliveryId: deliv2.id,
      threadId: thread.id,
    });
    const failedTurn = await server.ctx.botTurnRunner.executeQueuedTurn(queued.turn.id);
    expect(failedTurn?.status).toBe("failed");

    const deliv2After = server.ctx.db
      .prepare("SELECT status, wake_requested FROM org_deliveries WHERE id = ?")
      .get(deliv2.id) as { status: string; wake_requested: number };
    expect(deliv2After.status).not.toBe("unread");
    expect(deliv2After.wake_requested).toBe(0);
  });
});
