import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  AVATAR_TONE_IDS,
  AvatarToneIdSchema,
  BOT_AVATAR_PRESET_IDS,
  DEFAULT_USER_AVATAR_PRESET_ID,
  USER_AVATAR_PRESET_IDS,
  mapLegacyAvatarPresetId,
  validateMemberAvatarConfig,
} from "@gamestudio/protocol";
import { AuthService } from "../src/auth/auth-service.js";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(): string {
  const base = process.env.TMPDIR?.trim() || os.tmpdir();
  const dir = fs.mkdtempSync(path.join(base, "gamestudio-avatar-v3-"));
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

async function startTestServer(dataDir?: string) {
  const resolvedDir = dataDir ?? createTempDir();
  const config = loadServerConfig({
    STUDIO_DATA_DIR: resolvedDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "gamestudio-avatar-v3-pass",
    STUDIO_TOKEN_SECRET: "avatar-v3-test-hmac-secret-0123456789abcdef",
    STUDIO_TRANSCRIPT_FLUSH_MS: "200",
  });
  const server = await buildServer(config);
  const address = await server.app.listen({ port: 0, host: "127.0.0.1" });
  cleanups.push(async () => {
    await server.close();
  });
  return { server, config, dataDir: resolvedDir, httpBase: address };
}

async function login(httpBase: string, username: string, password: string) {
  const res = await fetch(`${httpBase}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  const body = (await res.json()) as { user: any; memberId?: string };
  const cookie = res.headers.get("set-cookie")?.split(";")[0] ?? "";
  return { status: res.status, cookie, body };
}

describe("Avatar v3 protocol contract", () => {
  it("exposes legacy + v3 preset IDs, 6 tone IDs, and validates schemas", () => {
    expect(USER_AVATAR_PRESET_IDS).toHaveLength(56);
    for (let i = 1; i <= 8; i += 1) {
      expect(USER_AVATAR_PRESET_IDS).toContain(`preset-${i}`);
    }
    for (let i = 1; i <= 12; i += 1) {
      expect(USER_AVATAR_PRESET_IDS).toContain(`h${String(i).padStart(2, "0")}`);
    }

    expect(BOT_AVATAR_PRESET_IDS).toHaveLength(56);
    for (let i = 1; i <= 8; i += 1) {
      expect(BOT_AVATAR_PRESET_IDS).toContain(`bot-${i}`);
    }
    for (let i = 1; i <= 12; i += 1) {
      expect(BOT_AVATAR_PRESET_IDS).toContain(`b${String(i).padStart(2, "0")}`);
    }

    expect([...AVATAR_TONE_IDS]).toEqual([
      "slate",
      "stone",
      "sage",
      "sand",
      "dusk",
      "iron",
    ]);
    for (const tone of AVATAR_TONE_IDS) {
      expect(AvatarToneIdSchema.safeParse(tone).success).toBe(true);
    }
    expect(AvatarToneIdSchema.safeParse("neon").success).toBe(false);
    expect(AvatarToneIdSchema.safeParse("").success).toBe(false);
    expect(AvatarToneIdSchema.safeParse(123).success).toBe(false);
  });

  it("maps legacy preset-1..8 and bot-1..8 losslessly and preserves v3 IDs", () => {
    for (let i = 1; i <= 8; i += 1) {
      const padded = String(i).padStart(2, "0");
      expect(mapLegacyAvatarPresetId(`preset-${i}`)).toBe(`h${padded}`);
      expect(mapLegacyAvatarPresetId(`bot-${i}`)).toBe(`b${padded}`);
    }
    expect(mapLegacyAvatarPresetId("preset-3")).toBe("h03");
    expect(mapLegacyAvatarPresetId("bot-5")).toBe("b05");

    for (let i = 1; i <= 12; i += 1) {
      const padded = String(i).padStart(2, "0");
      expect(mapLegacyAvatarPresetId(`h${padded}`)).toBe(`h${padded}`);
      expect(mapLegacyAvatarPresetId(`b${padded}`)).toBe(`b${padded}`);
    }

    expect(mapLegacyAvatarPresetId("x99")).toBe("h01");
    expect(mapLegacyAvatarPresetId(null)).toBe("h01");
    expect(mapLegacyAvatarPresetId("unknown", "b01")).toBe("b01");
  });

  it("validates member avatar configs and rejects unknown presets/tones", () => {
    expect(validateMemberAvatarConfig({ presetId: "b12", tone: "sage" }).valid).toBe(true);
    expect(validateMemberAvatarConfig({ presetId: "h03", tone: "stone" }).valid).toBe(true);
    expect(validateMemberAvatarConfig({ avatarId: "bot-5" }).valid).toBe(true);
    expect(validateMemberAvatarConfig({ presetId: null, tone: null }).valid).toBe(true);
    expect(validateMemberAvatarConfig({}).valid).toBe(true);

    expect(validateMemberAvatarConfig({ presetId: "x99" }).valid).toBe(false);
    expect(validateMemberAvatarConfig({ avatarId: "x99" }).valid).toBe(false);
    expect(validateMemberAvatarConfig({ tone: "rainbow" }).valid).toBe(false);
    expect(validateMemberAvatarConfig({ presetId: "" }).valid).toBe(false);
  });
});

describe("Avatar v3 server migration 044, /api/auth/me tone, and org member validation", () => {
  it("applies migration 044, persists avatarId/avatarTone, rejects invalid values with 400, and resets cleanly", async () => {
    const dataDir = createTempDir();
    const { httpBase, server, config } = await startTestServer(dataDir);

    const columns = server.db.prepare("PRAGMA table_info(users)").all() as Array<{ name: string }>;
    expect(columns.some((col) => col.name === "avatar_tone")).toBe(true);

    const init = await login(httpBase, "admin", "gamestudio-avatar-v3-pass");
    expect(init.status).toBe(200);
    expect(init.body.user.avatarTone).toBeNull();

    const meInit = await fetch(`${httpBase}/api/auth/me`, {
      headers: { Cookie: init.cookie },
    });
    expect(meInit.status).toBe(200);
    expect((await meInit.json()).user.avatarTone).toBeNull();

    // Update to v3 avatarId + tone
    const patchRes = await fetch(`${httpBase}/api/auth/me`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: init.cookie },
      body: JSON.stringify({ avatarId: "h07", avatarTone: "sage" }),
    });
    expect(patchRes.status).toBe(200);
    const patchJson = (await patchRes.json()) as { user: any };
    expect(patchJson.user.avatarId).toBe("h07");
    expect(patchJson.user.avatarTone).toBe("sage");
    expect(patchJson.user.avatarUrl).toBeNull();

    // Persisted across GET /api/auth/me, re-login, fresh AuthService instance
    const meAfter = await fetch(`${httpBase}/api/auth/me`, {
      headers: { Cookie: init.cookie },
    });
    const meAfterJson = (await meAfter.json()) as { user: any };
    expect(meAfterJson.user.avatarId).toBe("h07");
    expect(meAfterJson.user.avatarTone).toBe("sage");

    const relogin = await login(httpBase, "admin", "gamestudio-avatar-v3-pass");
    expect(relogin.body.user.avatarId).toBe("h07");
    expect(relogin.body.user.avatarTone).toBe("sage");

    const freshAuth = new AuthService(server.db, config);
    const loaded = freshAuth.getUserById(init.body.user.id);
    expect(loaded?.avatarId).toBe("h07");
    expect(loaded?.avatarTone).toBe("sage");

    // Human member identity synced with user avatar presetId + tone
    const syncedMember = server.ctx.memberIdentityService.getMemberByUserId(init.body.user.id);
    expect(syncedMember?.avatar?.presetId).toBe("h07");
    expect(syncedMember?.avatar?.tone).toBe("sage");

    // Updating displayName alone preserves avatarId and avatarTone
    const renameRes = await fetch(`${httpBase}/api/auth/me`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: init.cookie },
      body: JSON.stringify({ displayName: "改名保留" }),
    });
    expect(renameRes.status).toBe(200);
    const renameJson = (await renameRes.json()) as { user: any };
    expect(renameJson.user.displayName).toBe("改名保留");
    expect(renameJson.user.avatarId).toBe("h07");
    expect(renameJson.user.avatarTone).toBe("sage");

    // Updating avatarTone alone preserves avatarId
    const toneOnlyRes = await fetch(`${httpBase}/api/auth/me`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: init.cookie },
      body: JSON.stringify({ avatarTone: "dusk" }),
    });
    expect(toneOnlyRes.status).toBe(200);
    const toneOnlyJson = (await toneOnlyRes.json()) as { user: any };
    expect(toneOnlyJson.user.avatarId).toBe("h07");
    expect(toneOnlyJson.user.avatarTone).toBe("dusk");

    // Invalid tone / invalid avatarId / bot preset on user -> 400
    const badTone = await fetch(`${httpBase}/api/auth/me`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: init.cookie },
      body: JSON.stringify({ avatarTone: "invalid-tone" }),
    });
    expect(badTone.status).toBe(400);

    const badId = await fetch(`${httpBase}/api/auth/me`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: init.cookie },
      body: JSON.stringify({ avatarId: "x99" }),
    });
    expect(badId.status).toBe(400);

    const botOnUser = await fetch(`${httpBase}/api/auth/me`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: init.cookie },
      body: JSON.stringify({ avatarId: "b01" }),
    });
    expect(botOnUser.status).toBe(400);

    // Migration 048: roleTitle + unified studio-a-* avatarId persistence on /api/auth/me
    const studioPatchRes = await fetch(`${httpBase}/api/auth/me`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: init.cookie },
      body: JSON.stringify({
        displayName: "叶导演",
        roleTitle: "主策划",
        avatarId: "studio-a-engineer-1-robocat-code",
      }),
    });
    expect(studioPatchRes.status).toBe(200);
    const studioPatchJson = (await studioPatchRes.json()) as { user: any };
    expect(studioPatchJson.user.displayName).toBe("叶导演");
    expect(studioPatchJson.user.roleTitle).toBe("主策划");
    expect(studioPatchJson.user.avatarId).toBe("studio-a-engineer-1-robocat-code");

    const userCols = server.db.prepare("PRAGMA table_info(users)").all() as Array<{ name: string }>;
    expect(userCols.some((col) => col.name === "role_title")).toBe(true);

    // DELETE /api/auth/me/avatar resets avatarId and avatarTone
    const resetRes = await fetch(`${httpBase}/api/auth/me/avatar`, {
      method: "DELETE",
      headers: { Cookie: init.cookie },
    });
    expect(resetRes.status).toBe(200);
    const resetJson = (await resetRes.json()) as { user: any };
    expect(resetJson.user.avatarId).toBe(DEFAULT_USER_AVATAR_PRESET_ID);
    expect(resetJson.user.avatarTone).toBeNull();
  });

  it("accepts v3 member avatar presetId/tone, rejects invalid x99 or neon with 400, and validates MemberIdentityService", async () => {
    const { httpBase, server } = await startTestServer();
    const admin = await login(httpBase, "admin", "gamestudio-avatar-v3-pass");

    const projRes = await fetch(`${httpBase}/api/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: admin.cookie },
      body: JSON.stringify({
        slug: "avatar-v3-proj",
        name: "头像 v3 测试项目",
        engineType: "web",
      }),
    });
    expect(projRes.status).toBe(201);
    const projectId = (await projRes.json()).project.id as string;

    // Create bot member with v3 presetId b12 + tone sand
    const createOk = await fetch(`${httpBase}/api/projects/${projectId}/org/members`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: admin.cookie },
      body: JSON.stringify({
        kind: "bot",
        displayName: "透镜 Bot",
        title: "审校",
        avatar: { presetId: "b12", tone: "sand" },
      }),
    });
    expect(createOk.status).toBe(201);
    const createdMember = (await createOk.json()).member as any;
    expect(createdMember.avatar.presetId).toBe("b12");
    expect(createdMember.avatar.tone).toBe("sand");

    // Create bot member with invalid presetId x99 -> 400
    const createBad = await fetch(`${httpBase}/api/projects/${projectId}/org/members`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: admin.cookie },
      body: JSON.stringify({
        kind: "bot",
        displayName: "非法头像 Bot",
        avatar: { presetId: "x99" },
      }),
    });
    expect(createBad.status).toBe(400);

    // PATCH member avatar to b09 + sage -> 200 and persisted on GET
    const patchOk = await fetch(
      `${httpBase}/api/projects/${projectId}/org/members/${createdMember.memberId}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: admin.cookie },
        body: JSON.stringify({ avatar: { presetId: "b09", tone: "sage" } }),
      },
    );
    expect(patchOk.status).toBe(200);
    const patchedJson = (await patchOk.json()) as { member: any };
    expect(patchedJson.member.avatar.presetId).toBe("b09");
    expect(patchedJson.member.avatar.tone).toBe("sage");

    const listRes = await fetch(`${httpBase}/api/projects/${projectId}/org/members`, {
      headers: { Cookie: admin.cookie },
    });
    const listJson = (await listRes.json()) as { members: any[] };
    const found = listJson.members.find((m) => m.memberId === createdMember.memberId);
    expect(found?.avatar?.presetId).toBe("b09");
    expect(found?.avatar?.tone).toBe("sage");

    // PATCH member avatar with x99 -> 400
    const patchBadPreset = await fetch(
      `${httpBase}/api/projects/${projectId}/org/members/${createdMember.memberId}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: admin.cookie },
        body: JSON.stringify({ avatar: { presetId: "x99" } }),
      },
    );
    expect(patchBadPreset.status).toBe(400);

    // PATCH member avatar with invalid tone -> 400
    const patchBadTone = await fetch(
      `${httpBase}/api/projects/${projectId}/org/members/${createdMember.memberId}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: admin.cookie },
        body: JSON.stringify({ avatar: { presetId: "b02", tone: "neon" } }),
      },
    );
    expect(patchBadTone.status).toBe(400);

    // MemberIdentityService.updateMemberAvatar validates and persists
    const updatedIdentity = server.ctx.memberIdentityService.updateMemberAvatar(
      createdMember.memberId,
      { presetId: "h05", tone: "slate" },
    );
    expect(updatedIdentity.avatar?.presetId).toBe("h05");
    expect(updatedIdentity.avatar?.tone).toBe("slate");

    expect(() =>
      server.ctx.memberIdentityService.updateMemberAvatar(createdMember.memberId, {
        presetId: "x99",
      }),
    ).toThrowError(/x99|preset|Invalid/i);
  });
});
