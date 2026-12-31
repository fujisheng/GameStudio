import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { BUILTIN_BROWSER_API_PREFIX } from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import type {
  BotDriver,
  BotDriverTurnRequest,
  BotDriverTurnResult,
} from "../src/org/bot-turn-runner.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");
const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

function mkTmp(prefix: string, cleanups: Array<() => Promise<void> | void>): string {
  fs.mkdirSync(TEMP_BASE, { recursive: true });
  const dir = fs.mkdtempSync(path.join(TEMP_BASE, prefix));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

class FakeBotDriver implements BotDriver {
  readonly driverName = "fake-bot-w4";

  async executeTurn(_req: BotDriverTurnRequest): Promise<BotDriverTurnResult> {
    return {
      outputText: "NO_REPLY",
      driverName: this.driverName,
      providerId: "fake",
      modelId: "fake-light",
      inputTokens: 10,
      outputTokens: 5,
      totalTokens: 15,
      estimatedCostUsd: 0.0001,
    };
  }
}

describe("Wave 4-3: Complete per-project pause isolation, plugin appCtx detachment & mobile shell contracts", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function bootFixture() {
    const dataDir = mkTmp("gs-w4-3-data-", cleanups);
    const config = loadServerConfig({
      ...process.env,
      STUDIO_DATA_DIR: dataDir,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "admin-password-123",
      STUDIO_TOKEN_SECRET: "arch-w4-3-mobile-pause-secret-0123456789",
      STUDIO_DISCOVERY_ENABLED: "false",
    });

    const server = await buildServer(config, {
      runtimeDriver: new FakeAcpDriver(),
      botDriver: new FakeBotDriver(),
      deferBackgroundStart: true,
    });
    cleanups.push(async () => {
      await server.close();
    });

    const login = async (username: string, password: string) => {
      const res = await server.app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { username, password },
      });
      expect(res.statusCode).toBe(200);
      return String(res.headers["set-cookie"] ?? "").split(";")[0]!;
    };

    const adminCookie = await login("admin", "admin-password-123");

    const createProject = async (
      slug: string,
      name: string,
      engineType: "unity" | "web" = "web",
    ) => {
      const res = await server.app.inject({
        method: "POST",
        url: "/api/projects",
        headers: { cookie: adminCookie },
        payload: { slug, name, engineType },
      });
      expect(res.statusCode).toBe(201);
      return res.json().project.id as string;
    };

    const createUser = async (
      username: string,
      preset: "viewer" | "collaborator",
      projectIds: string[],
    ) => {
      const res = await server.app.inject({
        method: "POST",
        url: "/api/users",
        headers: { cookie: adminCookie },
        payload: {
          username,
          displayName: username,
          password: `${username}-password-123`,
          preset,
          projectAccess: projectIds.map((projectId) => ({ projectId })),
          mustChangePassword: false,
        },
      });
      expect(res.statusCode).toBe(201);
      return login(username, `${username}-password-123`);
    };

    const createSharedBot = async (
      slug: string,
      displayName: string,
      projectA: string,
      projectB: string,
    ) => {
      const createRes = await server.app.inject({
        method: "POST",
        url: "/api/org/studio-members",
        headers: { cookie: adminCookie },
        payload: {
          kind: "bot",
          displayName,
          slug,
          studioShared: true,
          behaviorProfile: "specialist",
          charterMd: "Shared bot for Wave 4 pause isolation tests.",
          initialProjectId: projectA,
          initialOrgRole: "lead",
          initialTitle: "Shared Lead",
          initialPermissions: { message: true, edit_items: true, dispatch: true },
        },
      });
      expect(createRes.statusCode).toBe(201);
      const memberId = createRes.json().member.memberId as string;

      const attachRes = await server.app.inject({
        method: "POST",
        url: `/api/projects/${projectB}/org/members/attach`,
        headers: { cookie: adminCookie },
        payload: {
          memberId,
          orgRole: "lead",
          title: "Shared Lead B",
          permissions: { message: true, edit_items: true, dispatch: true },
        },
      });
      expect(attachRes.statusCode).toBe(201);
      return memberId;
    };

    return {
      server,
      adminCookie,
      createProject,
      createUser,
      createSharedBot,
    };
  }

  it("isolates OrgGuardrailService pause checks and empty-turn auto-pause per project with legacy fallback", async () => {
    const { server, adminCookie, createProject, createSharedBot } = await bootFixture();
    const projectA = await createProject("w4-grd-a", "Guardrail A");
    const projectB = await createProject("w4-grd-b", "Guardrail B");
    const botId = await createSharedBot("w4-grd-bot", "Guardrail Bot", projectA, projectB);

    server.ctx.dispatcherService.updateSettings({
      orgSettings: {
        guardrails: {
          maxConsecutiveEmptyTurns: 2,
          maxTurnsPerBotPerHour: 30,
          defaultBotDailyUsd: 100,
        },
      },
    });

    const s1 = server.ctx.orgGuardrailService.recordTurnCompletionAndCheckEmptyStreak(
      projectA,
      botId,
      "empty_turn",
    );
    expect(s1).toEqual({ autoPaused: false, streak: 1 });
    const s2 = server.ctx.orgGuardrailService.recordTurnCompletionAndCheckEmptyStreak(
      projectA,
      botId,
      "empty_turn",
    );
    expect(s2).toEqual({ autoPaused: true, streak: 2 });

    const rowA = server.db
      .prepare(
        "SELECT is_paused, paused_reason, consecutive_empty_turns FROM member_project_runtime_state WHERE project_id = ? AND member_id = ?",
      )
      .get(projectA, botId) as
      | { is_paused: number; paused_reason: string | null; consecutive_empty_turns: number }
      | undefined;
    const rowB = server.db
      .prepare(
        "SELECT is_paused FROM member_project_runtime_state WHERE project_id = ? AND member_id = ?",
      )
      .get(projectB, botId) as { is_paused: number } | undefined;
    const legacyRow = server.db
      .prepare("SELECT is_paused FROM bot_profiles WHERE member_id = ?")
      .get(botId) as { is_paused: number };

    expect(rowA).toEqual({
      is_paused: 1,
      paused_reason: "consecutive_empty_turns",
      consecutive_empty_turns: 2,
    });
    expect(rowB).toBeUndefined();
    expect(legacyRow.is_paused).toBe(0);

    const guardA = server.ctx.orgGuardrailService.checkPreTurnGuardrails({
      projectId: projectA,
      memberId: botId,
      hopCount: 0,
      isDirector: false,
    });
    expect(guardA.allowed).toBe(false);
    expect(guardA.heldReason).toBe("bot_paused");
    expect(guardA.detail?.pausedReason).toBe("consecutive_empty_turns");

    const guardB = server.ctx.orgGuardrailService.checkPreTurnGuardrails({
      projectId: projectB,
      memberId: botId,
      hopCount: 0,
      isDirector: false,
    });
    expect(guardB.allowed).toBe(true);
    expect(guardB.heldReason).toBeNull();

    const actedB = server.ctx.orgGuardrailService.recordTurnCompletionAndCheckEmptyStreak(
      projectB,
      botId,
      "acted",
    );
    expect(actedB).toEqual({ autoPaused: false, streak: 0 });
    expect(
      server.ctx.orgGuardrailService.checkPreTurnGuardrails({
        projectId: projectA,
        memberId: botId,
        hopCount: 0,
        isDirector: false,
      }).allowed,
    ).toBe(false);
    expect(
      server.ctx.orgGuardrailService.checkPreTurnGuardrails({
        projectId: projectB,
        memberId: botId,
        hopCount: 0,
        isDirector: false,
      }).allowed,
    ).toBe(true);
    const rowBAfterAct = server.db
      .prepare(
        "SELECT is_paused, consecutive_empty_turns FROM member_project_runtime_state WHERE project_id = ? AND member_id = ?",
      )
      .get(projectB, botId) as { is_paused: number; consecutive_empty_turns: number };
    expect(rowBAfterAct).toEqual({ is_paused: 0, consecutive_empty_turns: 0 });

    // Legacy fallback: bot_profiles.is_paused=1 without project runtime state rows
    const legacyBotId = await createSharedBot(
      "w4-grd-legacy-bot",
      "Legacy Guardrail Bot",
      projectA,
      projectB,
    );
    server.db
      .prepare(
        "UPDATE bot_profiles SET is_paused = 1, paused_reason = 'legacy_guardrail' WHERE member_id = ?",
      )
      .run(legacyBotId);

    const legacyGuardA = server.ctx.orgGuardrailService.checkPreTurnGuardrails({
      projectId: projectA,
      memberId: legacyBotId,
      hopCount: 0,
      isDirector: false,
    });
    const legacyGuardB = server.ctx.orgGuardrailService.checkPreTurnGuardrails({
      projectId: projectB,
      memberId: legacyBotId,
      hopCount: 0,
      isDirector: false,
    });
    expect(legacyGuardA.allowed).toBe(false);
    expect(legacyGuardA.heldReason).toBe("bot_paused");
    expect(legacyGuardA.detail?.pausedReason).toBe("legacy_guardrail");
    expect(legacyGuardB.allowed).toBe(false);
    expect(legacyGuardB.heldReason).toBe("bot_paused");
    expect(legacyGuardB.detail?.pausedReason).toBe("legacy_guardrail");

    const unpauseB = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectB}/members/${legacyBotId}/pause`,
      headers: { cookie: adminCookie },
      payload: { paused: false },
    });
    expect(unpauseB.statusCode).toBe(200);

    expect(
      server.ctx.orgGuardrailService.checkPreTurnGuardrails({
        projectId: projectB,
        memberId: legacyBotId,
        hopCount: 0,
        isDirector: false,
      }).allowed,
    ).toBe(true);
    expect(
      server.ctx.orgGuardrailService.checkPreTurnGuardrails({
        projectId: projectA,
        memberId: legacyBotId,
        hopCount: 0,
        isDirector: false,
      }).allowed,
    ).toBe(false);
  });

  it("displays per-project bot pause state in OrgGraphService with legacy fallback", async () => {
    const { server, adminCookie, createProject, createSharedBot } = await bootFixture();
    const projectA = await createProject("w4-grp-a", "Graph A");
    const projectB = await createProject("w4-grp-b", "Graph B");
    const botId = await createSharedBot("w4-grp-bot", "Graph Bot", projectA, projectB);

    const getNode = async (projectId: string, memberId: string) => {
      const res = await server.app.inject({
        method: "GET",
        url: `/api/projects/${projectId}/org/graph`,
        headers: { cookie: adminCookie },
      });
      expect(res.statusCode).toBe(200);
      const nodes = res.json().nodes as Array<{
        memberId: string;
        botStatus: string;
        pausedReason: string | null;
      }>;
      const node = nodes.find((n) => n.memberId === memberId);
      expect(node).toBeDefined();
      return node!;
    };

    const pauseARes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectA}/members/${botId}/pause`,
      headers: { cookie: adminCookie },
      payload: { paused: true, reason: "maintenance_A" },
    });
    expect(pauseARes.statusCode).toBe(200);

    const nodeAPaused = await getNode(projectA, botId);
    const nodeBIdle = await getNode(projectB, botId);
    expect(nodeAPaused.botStatus).toBe("paused");
    expect(nodeAPaused.pausedReason).toBe("maintenance_A");
    expect(nodeBIdle.botStatus).toBe("idle");
    expect(nodeBIdle.pausedReason).toBeNull();

    const resumeARes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectA}/members/${botId}/pause`,
      headers: { cookie: adminCookie },
      payload: { paused: false },
    });
    expect(resumeARes.statusCode).toBe(200);
    const nodeAResumed = await getNode(projectA, botId);
    expect(nodeAResumed.botStatus).toBe("idle");
    expect(nodeAResumed.pausedReason).toBeNull();

    // Auto-pause via guardrail empty turns reflects only in projectA graph
    server.ctx.dispatcherService.updateSettings({
      orgSettings: {
        guardrails: { maxConsecutiveEmptyTurns: 2 },
      },
    });
    server.ctx.orgGuardrailService.recordTurnCompletionAndCheckEmptyStreak(
      projectA,
      botId,
      "empty_turn",
    );
    server.ctx.orgGuardrailService.recordTurnCompletionAndCheckEmptyStreak(
      projectA,
      botId,
      "empty_turn",
    );

    const nodeAAuto = await getNode(projectA, botId);
    const nodeBAuto = await getNode(projectB, botId);
    expect(nodeAAuto.botStatus).toBe("paused");
    expect(nodeAAuto.pausedReason).toBe("consecutive_empty_turns");
    expect(nodeBAuto.botStatus).toBe("idle");
    expect(nodeBAuto.pausedReason).toBeNull();

    // Legacy fallback in org graph
    const legacyBotId = await createSharedBot(
      "w4-grp-legacy-bot",
      "Legacy Graph Bot",
      projectA,
      projectB,
    );
    server.db
      .prepare(
        "UPDATE bot_profiles SET is_paused = 1, paused_reason = 'legacy_graph' WHERE member_id = ?",
      )
      .run(legacyBotId);

    const legA1 = await getNode(projectA, legacyBotId);
    const legB1 = await getNode(projectB, legacyBotId);
    expect(legA1.botStatus).toBe("paused");
    expect(legA1.pausedReason).toBe("legacy_graph");
    expect(legB1.botStatus).toBe("paused");
    expect(legB1.pausedReason).toBe("legacy_graph");

    await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectB}/members/${legacyBotId}/pause`,
      headers: { cookie: adminCookie },
      payload: { paused: false },
    });

    const legA2 = await getNode(projectA, legacyBotId);
    const legB2 = await getNode(projectB, legacyBotId);
    expect(legB2.botStatus).toBe("idle");
    expect(legB2.pausedReason).toBeNull();
    expect(legA2.botStatus).toBe("paused");
  });

  it("evaluates OrgAutomationService skipIfMemberPaused per project with legacy fallback", async () => {
    const { server, adminCookie, createProject, createSharedBot } = await bootFixture();
    const projectA = await createProject("w4-aut-a", "Auto A");
    const projectB = await createProject("w4-aut-b", "Auto B");
    const botId = await createSharedBot("w4-aut-bot", "Auto Bot", projectA, projectB);

    const createEventAuto = (projectId: string, memberId: string, name: string) =>
      server.ctx.orgAutomationService.createAutomation(projectId, {
        memberId,
        name,
        description: "",
        triggerKind: "event",
        triggerConfig: {
          eventTypes: ["work_item.updated"],
          watchMergeMaxFixAttempts: 2,
        },
        precheck: { skipIfMemberPaused: true },
        actionKind: "post_message",
        actionConfig: { promptTemplate: "ping" },
        enabled: true,
        maxAttempts: 10,
        cooldownSeconds: 0,
        maxRunsPerHour: 20,
        maxRunsPerDay: 50,
      });

    const autoA = createEventAuto(projectA, botId, "Auto A");
    const autoB = createEventAuto(projectB, botId, "Auto B");

    server.ctx.botTurnRunner.setBotPaused(projectA, botId, true, "auto_pause_A");

    const nowMs = Date.UTC(2026, 11, 28, 8, 0, 0);
    const manualRunA = server.ctx.orgAutomationService.triggerAutomationNow(
      projectA,
      autoA.id,
      {},
      nowMs,
    );
    const manualRunB = server.ctx.orgAutomationService.triggerAutomationNow(
      projectB,
      autoB.id,
      {},
      nowMs,
    );
    expect(manualRunA?.status).toBe("skipped_precheck");
    expect(manualRunA?.detail?.reason).toBe("member_paused");
    expect(manualRunB?.status).toBe("executed");

    const eventRunsA = server.ctx.orgAutomationService.handleDomainEvent({
      projectId: projectA,
      eventType: "work_item.updated",
      idempotencyKey: "w4-evt-a-1",
      nowMs: nowMs + 1000,
    });
    const eventRunsB = server.ctx.orgAutomationService.handleDomainEvent({
      projectId: projectB,
      eventType: "work_item.updated",
      idempotencyKey: "w4-evt-b-1",
      nowMs: nowMs + 1000,
    });
    expect(eventRunsA[0]?.status).toBe("skipped_precheck");
    expect(eventRunsA[0]?.detail?.reason).toBe("member_paused");
    expect(eventRunsB[0]?.status).toBe("executed");

    server.ctx.botTurnRunner.setBotPaused(projectA, botId, false);
    const afterResumeA = server.ctx.orgAutomationService.triggerAutomationNow(
      projectA,
      autoA.id,
      {},
      nowMs + 2000,
    );
    expect(afterResumeA?.status).toBe("executed");

    // Legacy fallback in automation precheck
    const legacyBotId = await createSharedBot(
      "w4-aut-legacy-bot",
      "Legacy Auto Bot",
      projectA,
      projectB,
    );
    const legacyAutoA = createEventAuto(projectA, legacyBotId, "Legacy Auto A");
    const legacyAutoB = createEventAuto(projectB, legacyBotId, "Legacy Auto B");
    server.db
      .prepare(
        "UPDATE bot_profiles SET is_paused = 1, paused_reason = 'legacy_auto' WHERE member_id = ?",
      )
      .run(legacyBotId);

    expect(
      server.ctx.orgAutomationService.triggerAutomationNow(
        projectA,
        legacyAutoA.id,
        {},
        nowMs + 3000,
      )?.status,
    ).toBe("skipped_precheck");
    expect(
      server.ctx.orgAutomationService.triggerAutomationNow(
        projectB,
        legacyAutoB.id,
        {},
        nowMs + 3000,
      )?.status,
    ).toBe("skipped_precheck");

    await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectB}/members/${legacyBotId}/pause`,
      headers: { cookie: adminCookie },
      payload: { paused: false },
    });

    expect(
      server.ctx.orgAutomationService.triggerAutomationNow(
        projectB,
        legacyAutoB.id,
        {},
        nowMs + 4000,
      )?.status,
    ).toBe("executed");
    const legRunA = server.ctx.orgAutomationService.triggerAutomationNow(
      projectA,
      legacyAutoA.id,
      {},
      nowMs + 4000,
    );
    expect(legRunA?.status).toBe("skipped_precheck");
    expect(legRunA?.detail?.reason).toBe("member_paused");
  });

  it("detaches builtin browser & unity-preview plugins from host.appCtx shim while preserving W1-4 guards and viewer 403", async () => {
    const browserSrc = fs.readFileSync(
      path.join(REPO_ROOT, "apps/server/src/plugins/browser/plugin.ts"),
      "utf8",
    );
    const unitySrc = fs.readFileSync(
      path.join(REPO_ROOT, "apps/server/src/plugins/unity-preview/plugin.ts"),
      "utf8",
    );

    for (const [name, src] of [
      ["browser/plugin.ts", browserSrc],
      ["unity-preview/plugin.ts", unitySrc],
    ] as const) {
      expect(src, `${name} must not reference appCtx`).not.toMatch(/\bappCtx\b/);
      expect(src, `${name} must not import AppContext`).not.toMatch(/\bAppContext\b/);
      expect(src, `${name} must not call standalone requireUserSession`).not.toMatch(
        /(?<!host\.auth\.)\brequireUserSession\(/,
      );
      expect(src, `${name} must not call standalone assertUserPermission`).not.toMatch(
        /\bassertUserPermission\(/,
      );
      expect(src).toContain("host.auth.requireUserSession()");
      expect(src).toContain("host.auth.assertPermission(");
      expect(src).toContain("hasPermission(");
    }
    expect(unitySrc).not.toMatch(/(?<!host\.projectAccess\.)\bassertProjectVisible\(/);
    expect(unitySrc).toContain("host.projectAccess.assertProjectVisible(");

    const { server, createProject, createUser } = await bootFixture();
    const unityProj = await createProject("w4-unity-sec", "Unity Sec", "unity");
    const viewerCookie = await createUser("w4_viewer", "viewer", [unityProj]);
    const collabCookie = await createUser("w4_collab", "collaborator", [unityProj]);
    const outsiderCookie = await createUser("w4_outsider", "collaborator", []);
    const liveBase = `/api/projects/${unityProj}/plugins/unity-preview/live`;

    // Unauthenticated -> 401
    expect(
      (await server.app.inject({ method: "GET", url: `${BUILTIN_BROWSER_API_PREFIX}/status` }))
        .statusCode,
    ).toBe(401);
    expect(
      (await server.app.inject({ method: "GET", url: `${liveBase}/status` })).statusCode,
    ).toBe(401);

    // Viewer read routes -> 200
    for (const url of [
      `${BUILTIN_BROWSER_API_PREFIX}/status`,
      `${BUILTIN_BROWSER_API_PREFIX}/spaces`,
      `${BUILTIN_BROWSER_API_PREFIX}/console`,
      `${liveBase}/status`,
      `${liveBase}/console`,
    ]) {
      const res = await server.app.inject({
        method: "GET",
        url,
        headers: { cookie: viewerCookie },
      });
      expect(res.statusCode, `viewer GET ${url}`).toBe(200);
    }

    // Viewer write routes -> 403
    for (const [url, payload] of [
      [`${BUILTIN_BROWSER_API_PREFIX}/eval`, { expression: "1+1" }],
      [`${BUILTIN_BROWSER_API_PREFIX}/launch`, {}],
      [`${BUILTIN_BROWSER_API_PREFIX}/navigate`, { url: "https://example.com" }],
      [`${BUILTIN_BROWSER_API_PREFIX}/storage/export`, {}],
      [`${liveBase}/start`, {}],
      [`${liveBase}/stop`, {}],
      [`${liveBase}/control`, { action: "pause" }],
      [`${liveBase}/input`, { type: "key", action: "down", code: "Space" }],
      [`${liveBase}/screenshot`, {}],
    ] as const) {
      const res = await server.app.inject({
        method: "POST",
        url,
        headers: { cookie: viewerCookie },
        payload,
      });
      expect(res.statusCode, `viewer POST ${url}`).toBe(403);
    }

    // Outsider -> 403 on unity live project routes
    expect(
      (
        await server.app.inject({
          method: "GET",
          url: `${liveBase}/status`,
          headers: { cookie: outsiderCookie },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await server.app.inject({
          method: "POST",
          url: `${liveBase}/start`,
          headers: { cookie: outsiderCookie },
          payload: {},
        })
      ).statusCode,
    ).toBe(403);

    // Collaborator passes permission guard and hits Zod 400
    expect(
      (
        await server.app.inject({
          method: "POST",
          url: `${BUILTIN_BROWSER_API_PREFIX}/eval`,
          headers: { cookie: collabCookie },
          payload: {},
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await server.app.inject({
          method: "POST",
          url: `${liveBase}/control`,
          headers: { cookie: collabCookie },
          payload: {},
        })
      ).statusCode,
    ).toBe(400);
  });

  it("enforces hardened iOS/Android mobile shell contracts", () => {
    const swiftSrc = fs.readFileSync(
      path.join(REPO_ROOT, "apps/mobile/ios/App/App/LanDiscoveryPlugin.swift"),
      "utf8",
    );
    expect(swiftSrc).not.toContain("3900");
    expect(swiftSrc).not.toContain('"0.1.0"');
    expect(swiftSrc).toContain("bonjourWithTXTRecord");
    expect(swiftSrc).toContain("instanceId");
    expect(swiftSrc).toContain("proto");
    expect(swiftSrc).toContain("ver");
    expect(swiftSrc).toContain("NetService");
    expect(swiftSrc).toContain("hostName");
    expect(swiftSrc).toContain("port");
    expect(swiftSrc).toContain("AF_INET");
    expect(swiftSrc).toContain("serviceToKey");

    const plistSrc = fs.readFileSync(
      path.join(REPO_ROOT, "apps/mobile/ios/App/App/Info.plist"),
      "utf8",
    );
    expect(plistSrc).not.toContain("armv7");
    expect(plistSrc).not.toContain("NSAllowsArbitraryLoads");
    expect(plistSrc).toContain("NSAllowsLocalNetworking");
    expect(plistSrc).toContain("NSCameraUsageDescription");
    expect(plistSrc).toContain("NSPhotoLibraryUsageDescription");

    expect(
      fs.existsSync(
        path.join(
          REPO_ROOT,
          "apps/mobile/android/app/src/androidTest/java/com/getcapacitor/myapp/ExampleInstrumentedTest.java",
        ),
      ),
    ).toBe(false);
    expect(
      fs.existsSync(
        path.join(
          REPO_ROOT,
          "apps/mobile/android/app/src/test/java/com/getcapacitor/myapp/ExampleUnitTest.java",
        ),
      ),
    ).toBe(false);

    const gradleSrc = fs.readFileSync(
      path.join(REPO_ROOT, "apps/mobile/android/app/build.gradle"),
      "utf8",
    );
    expect(gradleSrc).toContain('project.findProperty("versionName")');
    expect(gradleSrc).toContain('project.findProperty("versionCode")');
    expect(gradleSrc).toContain('?: "0.9.5"');
    expect(gradleSrc).toContain("?: 44)");

    const capCfg = fs.readFileSync(
      path.join(REPO_ROOT, "apps/mobile/capacitor.config.ts"),
      "utf8",
    );
    expect(capCfg).not.toContain("#141517");
    expect(capCfg).toContain("autoUpdate: false");
    expect(capCfg).toContain('statsUrl: ""');
    expect(capCfg).toContain('updateUrl: ""');
    expect(capCfg).toContain('channelUrl: ""');
    expect(capCfg).toContain("appReadyTimeout: 10000");
    expect(capCfg).toContain('adjustMarginsForEdgeToEdge: "auto"');
    expect(capCfg).toContain("overlaysWebView: false");
  });
});
