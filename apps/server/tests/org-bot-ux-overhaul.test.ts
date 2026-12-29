import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

// Valid 1x1 transparent PNG
const VALID_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

function buildMultipart(fieldName: string, fileName: string, mime: string, content: Buffer) {
  const boundary = "----gsBotAvatarBoundary1234";
  const header = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="${fieldName}"; filename="${fileName}"\r\nContent-Type: ${mime}\r\n\r\n`,
  );
  const footer = Buffer.from(`\r\n--${boundary}--\r\n`);
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body: Buffer.concat([header, content, footer]),
  };
}

describe("Bot UX Overhaul: director backfill, member avatars, last-director safeguard, live template save", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function bootServer() {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(TEMP_BASE, "gs-bot-ux-test-"));
    cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: tmp,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "admin-password-123",
        STUDIO_TOKEN_SECRET: "bot-ux-secret-0123456789abcdef012345",
        STUDIO_DISCOVERY_ENABLED: "false",
      }),
      { runtimeDriver: new FakeAcpDriver(), deferBackgroundStart: true },
    );
    cleanups.push(() => server.close());
    const login = await server.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "admin", password: "admin-password-123" },
    });
    const cookie = String(login.headers["set-cookie"] ?? "").split(";")[0]!;
    return { server, cookie };
  }

  it("backfills default director bot with avatar on GET /org/members while skipping starter-blank", async () => {
    const { server, cookie } = await bootServer();

    // Create a normal solo project, then simulate legacy missing director row
    const projRes = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie },
      payload: { slug: "legacy-solo", name: "老项目", engineType: "web" },
    });
    expect(projRes.statusCode).toBe(201);
    const projectId = projRes.json().project.id as string;

    server.db
      .prepare("DELETE FROM project_members WHERE project_id = ? AND org_role = 'director'")
      .run(projectId);

    const membersRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/org/members`,
      headers: { cookie },
    });
    expect(membersRes.statusCode).toBe(200);
    const members = membersRes.json().members as Array<{
      orgRole: string;
      kind: string;
      displayName: string;
      avatar: Record<string, unknown>;
    }>;
    const director = members.find((m) => m.orgRole === "director" && m.kind === "bot");
    expect(director).toBeTruthy();
    expect(director?.avatar?.avatarId).toBe("bot-1");
    expect(members.some((m) => m.kind === "human")).toBe(true);
    expect(membersRes.json().orgSettings.orgMode).toBe("solo");

    // starter-blank MUST NOT auto-create a director
    const blankRes = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie },
      payload: {
        slug: "strict-blank",
        name: "纯空白项目",
        engineType: "web",
        orgTemplateSlug: "starter-blank",
      },
    });
    const blankId = blankRes.json().project.id as string;
    const blankMembersRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${blankId}/org/members`,
      headers: { cookie },
    });
    const blankMembers = blankMembersRes.json().members as Array<{ orgRole: string }>;
    expect(blankMembers.some((m) => m.orgRole === "director")).toBe(false);
  });

  it("supports member avatar preset updates, PNG upload/serve/reject/reset without leaking customFile", async () => {
    const { server, cookie } = await bootServer();
    const projRes = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie },
      payload: { slug: "avatar-proj", name: "头像测试项目", engineType: "web" },
    });
    const projectId = projRes.json().project.id as string;

    const createRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/members`,
      headers: { cookie },
      payload: {
        kind: "bot",
        displayName: "主美棱镜",
        title: "UI 美术",
        avatar: { avatarId: "bot-3", icon: "bot" },
        charterMd: "负责界面与图标视觉规范",
        autonomy: "key_decisions",
        readScope: { tier: "R1", allowedDocGlobs: [] },
      },
    });
    expect(createRes.statusCode).toBe(201);
    const botId = createRes.json().member.memberId as string;
    expect(createRes.json().member.avatar.avatarId).toBe("bot-3");

    // Reject non-image spoofed upload
    const badMp = buildMultipart("file", "evil.png", "image/png", Buffer.from("<svg></svg>"));
    const badRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/members/${botId}/avatar`,
      headers: { cookie, "content-type": badMp.contentType },
      payload: badMp.body,
    });
    expect(badRes.statusCode).toBe(400);

    // Upload valid PNG
    const goodMp = buildMultipart(
      "file",
      "prism.png",
      "image/png",
      Buffer.from(VALID_PNG_BASE64, "base64"),
    );
    const uploadRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/members/${botId}/avatar`,
      headers: { cookie, "content-type": goodMp.contentType },
      payload: goodMp.body,
    });
    expect(uploadRes.statusCode).toBe(200);
    const avatarDto = uploadRes.json().avatar as Record<string, unknown>;
    expect(typeof avatarDto.customUrl).toBe("string");
    expect(avatarDto.customFile).toBeUndefined();
    expect(avatarDto.customMime).toBeUndefined();

    // Serve avatar with strict security headers
    const serveRes = await server.app.inject({
      method: "GET",
      url: `/api/org/members/${botId}/avatar`,
      headers: { cookie },
    });
    expect(serveRes.statusCode).toBe(200);
    expect(serveRes.headers["content-type"]).toBe("image/png");
    expect(serveRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(String(serveRes.headers["content-security-policy"])).toContain("sandbox");

    // Reset avatar removes customUrl while preserving preset avatarId
    const resetRes = await server.app.inject({
      method: "DELETE",
      url: `/api/projects/${projectId}/org/members/${botId}/avatar`,
      headers: { cookie },
    });
    expect(resetRes.statusCode).toBe(200);
    expect(resetRes.json().avatar.customUrl).toBeUndefined();
    expect(resetRes.json().avatar.avatarId).toBe("bot-3");
  });

  it("enforces owner and last-director removal safeguards and promotes replacement director", async () => {
    const { server, cookie } = await bootServer();
    const projRes = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie },
      payload: { slug: "safeguard-proj", name: "保护测试", engineType: "web" },
    });
    const projectId = projRes.json().project.id as string;

    const listRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/org/members`,
      headers: { cookie },
    });
    const members = listRes.json().members as Array<{ memberId: string; orgRole: string }>;
    const owner = members.find((m) => m.orgRole === "owner")!;
    const director = members.find((m) => m.orgRole === "director")!;

    // Owner cannot be removed
    const rmOwner = await server.app.inject({
      method: "DELETE",
      url: `/api/projects/${projectId}/org/members/${owner.memberId}`,
      headers: { cookie },
    });
    expect(rmOwner.statusCode).toBe(400);
    expect(rmOwner.json().error?.code ?? rmOwner.json().error).toBe("CANNOT_REMOVE_OWNER");

    // Last director cannot be removed without replacement
    const rmDir = await server.app.inject({
      method: "DELETE",
      url: `/api/projects/${projectId}/org/members/${director.memberId}`,
      headers: { cookie },
    });
    expect(rmDir.statusCode).toBe(409);
    expect(rmDir.json().error?.code ?? rmDir.json().error).toBe("LAST_DIRECTOR_PROTECTED");

    // Add second bot reporting to director, then remove director promoting second bot
    const addBot = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/members`,
      headers: { cookie },
      payload: {
        kind: "bot",
        displayName: "继任助手",
        reportsToMemberId: director.memberId,
      },
    });
    const successorId = addBot.json().member.memberId as string;

    const rmWithReplacement = await server.app.inject({
      method: "DELETE",
      url: `/api/projects/${projectId}/org/members/${director.memberId}?replacementDirectorMemberId=${successorId}`,
      headers: { cookie },
    });
    expect(rmWithReplacement.statusCode).toBe(200);

    const afterList = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/org/members`,
      headers: { cookie },
    });
    const afterMembers = afterList.json().members as Array<{ memberId: string; orgRole: string }>;
    expect(afterMembers.find((m) => m.memberId === successorId)?.orgRole).toBe("director");
  });

  it("saves live bot_profiles fields when saving a project member as a template", async () => {
    const { server, cookie } = await bootServer();
    const projRes = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie },
      payload: { slug: "live-tpl-proj", name: "模板回存测试", engineType: "web" },
    });
    const projectId = projRes.json().project.id as string;

    const addRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/members`,
      headers: { cookie },
      payload: {
        kind: "bot",
        displayName: "数值顾问",
        avatar: { avatarId: "bot-2", icon: "bot" },
        charterMd: "初始章程",
        autonomy: "confirm_every_step",
        readScope: { tier: "R2", allowedDocGlobs: [] },
        turnModelPrefs: { providerId: "claude", modelId: "claude-sonnet-4-5" },
      },
    });
    const botId = addRes.json().member.memberId as string;

    // Update live bot profile
    const profRes = await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${projectId}/members/${botId}/profile`,
      headers: { cookie },
      payload: {
        expectedVersion: 1,
        charterMd: "最新战斗数值平衡章程",
        autonomy: "full_auto",
        readScope: { tier: "R1", allowedDocGlobs: [] },
      },
    });
    expect(profRes.statusCode).toBe(200);

    const saveRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/members/${botId}/save-as-template`,
      headers: { cookie },
      payload: { scope: "studio", name: "数值顾问模板" },
    });
    expect(saveRes.statusCode).toBe(201);
    const tpl = saveRes.json().template;
    expect(tpl.charterMd).toBe("最新战斗数值平衡章程");
    expect(tpl.autonomy).toBe("full_auto");
    expect(tpl.readScope.tier).toBe("R1");
    expect(tpl.avatar.avatarId).toBe("bot-2");
    expect(tpl.turnModelPrefs.providerId).toBe("claude");
  });
});
