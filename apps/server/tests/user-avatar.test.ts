import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_USER_AVATAR_PRESET_ID,
  USER_AVATAR_MAX_BYTES,
} from "@gamestudio/protocol";
import { AuthService } from "../src/auth/auth-service.js";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

const VALID_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
// Minimal valid JPEG magic + SOF/EOI marker bytes
const VALID_JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
]);
// Minimal valid WEBP header (RIFF + size + WEBP + VP8 chunk)
const VALID_WEBP = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x14, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
  0x56, 0x50, 0x38, 0x20, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00,
]);

function createTempDir(): string {
  const base = process.env.TMPDIR?.trim() || os.tmpdir();
  const dir = fs.mkdtempSync(path.join(base, "gamestudio-avatar-test-"));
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
    STUDIO_ADMIN_PASSWORD: "gamestudio-avatar-pass",
    STUDIO_TOKEN_SECRET: "avatar-test-hmac-secret-0123456789abcdef",
    STUDIO_TRANSCRIPT_FLUSH_MS: "200",
  });
  const server = await buildServer(config);
  const address = await server.app.listen({ port: 0, host: "127.0.0.1" });
  cleanups.push(async () => {
    await server.close();
  });
  return { server, config, dataDir: resolvedDir, httpBase: address };
}

async function login(
  httpBase: string,
  username: string,
  password: string,
  clientMode: "web" | "app" = "web",
) {
  const res = await fetch(`${httpBase}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password, clientMode }),
  });
  const body = (await res.json()) as { user: any; sessionToken?: string };
  const cookie = res.headers.get("set-cookie")?.split(";")[0] ?? "";
  return { status: res.status, cookie, body };
}

async function uploadAvatar(
  httpBase: string,
  cookie: string,
  bytes: Buffer,
  fileName: string,
  mimeType: string,
) {
  const fd = new FormData();
  fd.append(
    "file",
    new Blob([new Uint8Array(bytes)], { type: mimeType }),
    fileName,
  );
  return fetch(`${httpBase}/api/auth/me/avatar`, {
    method: "POST",
    headers: { Cookie: cookie },
    body: fd,
  });
}

describe("User avatars (presets, custom upload, persistence, isolation)", () => {
  it("defaults to preset-1, switches presets, preserves avatar on profile edits, and persists across restart", async () => {
    const dataDir = createTempDir();
    const { httpBase, server, config } = await startTestServer(dataDir);

    const init = await login(httpBase, "admin", "gamestudio-avatar-pass");
    expect(init.status).toBe(200);
    expect(init.body.user.avatarId).toBe(DEFAULT_USER_AVATAR_PRESET_ID);
    expect(init.body.user.avatarUrl).toBeNull();

    const meRes = await fetch(`${httpBase}/api/auth/me`, {
      headers: { Cookie: init.cookie },
    });
    expect(meRes.status).toBe(200);
    const meJson = (await meRes.json()) as { user: any };
    expect(meJson.user.avatarId).toBe("preset-1");
    expect(meJson.user.avatarUrl).toBeNull();

    // Reject invalid preset
    const badRes = await fetch(`${httpBase}/api/auth/me`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: init.cookie },
      body: JSON.stringify({ avatarId: "invalid-preset" }),
    });
    expect(badRes.status).toBe(400);

    // Switch preset to preset-5
    const patchPreset = await fetch(`${httpBase}/api/auth/me`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: init.cookie },
      body: JSON.stringify({ avatarId: "preset-5" }),
    });
    expect(patchPreset.status).toBe(200);
    const patchedJson = (await patchPreset.json()) as { user: any };
    expect(patchedJson.user.avatarId).toBe("preset-5");
    expect(patchedJson.user.avatarUrl).toBeNull();

    // Updating displayName alone MUST preserve avatarId
    const patchName = await fetch(`${httpBase}/api/auth/me`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: init.cookie },
      body: JSON.stringify({ displayName: "新制作人" }),
    });
    expect(patchName.status).toBe(200);
    const patchedNameJson = (await patchName.json()) as { user: any };
    expect(patchedNameJson.user.displayName).toBe("新制作人");
    expect(patchedNameJson.user.avatarId).toBe("preset-5");

    // Re-login and fresh AuthService instance verify persistence
    const relogin = await login(httpBase, "admin", "gamestudio-avatar-pass");
    expect(relogin.body.user.avatarId).toBe("preset-5");
    const freshAuth = new AuthService(server.db, config);
    expect(freshAuth.getUserById(init.body.user.id)?.avatarId).toBe("preset-5");
  });

  it("uploads PNG/JPEG/WEBP, validates magic bytes and size, serves with security headers and ?sessionToken=, replaces old files, and resets cleanly", async () => {
    const dataDir = createTempDir();
    const { httpBase } = await startTestServer(dataDir);

    const adminLogin = await login(
      httpBase,
      "admin",
      "gamestudio-avatar-pass",
      "app",
    );
    const cookie = adminLogin.cookie;
    const sessionToken = adminLogin.body.sessionToken!;
    const userId = adminLogin.body.user.id as string;

    // Upload valid PNG
    const pngRes = await uploadAvatar(
      httpBase,
      cookie,
      VALID_PNG,
      "avatar.png",
      "image/png",
    );
    expect(pngRes.status).toBe(200);
    const pngBody = (await pngRes.json()) as { user: any };
    expect(pngBody.user.avatarUrl).toMatch(
      new RegExp(`^/api/users/${encodeURIComponent(userId)}/avatar\\?v=\\d+$`),
    );

    const avatarsDir = path.join(dataDir, "avatars");
    expect(fs.readdirSync(avatarsDir).some((f) => f.endsWith(".png"))).toBe(
      true,
    );

    // Unauthenticated GET rejected
    const unauthGet = await fetch(`${httpBase}${pngBody.user.avatarUrl}`);
    expect(unauthGet.status).toBe(401);

    // Cookie GET succeeds with exact bytes and security headers
    const authGet = await fetch(`${httpBase}${pngBody.user.avatarUrl}`, {
      headers: { Cookie: cookie },
    });
    expect(authGet.status).toBe(200);
    expect(authGet.headers.get("content-type")).toBe("image/png");
    expect(authGet.headers.get("x-content-type-options")).toBe("nosniff");
    expect(authGet.headers.get("content-security-policy")).toContain("sandbox");
    expect(Buffer.from(await authGet.arrayBuffer())).toEqual(VALID_PNG);

    // ?sessionToken= query GET succeeds for app/mobile clients
    const sep = pngBody.user.avatarUrl.includes("?") ? "&" : "?";
    const tokenGet = await fetch(
      `${httpBase}${pngBody.user.avatarUrl}${sep}sessionToken=${encodeURIComponent(sessionToken)}`,
    );
    expect(tokenGet.status).toBe(200);
    expect(Buffer.from(await tokenGet.arrayBuffer())).toEqual(VALID_PNG);

    // Updating displayName preserves custom avatarUrl
    const renameRes = await fetch(`${httpBase}/api/auth/me`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ displayName: "自定义头像用户" }),
    });
    expect(renameRes.status).toBe(200);
    const renameJson = (await renameRes.json()) as { user: any };
    expect(renameJson.user.avatarUrl).toBe(pngBody.user.avatarUrl);

    // Upload JPEG -> works
    const jpgRes = await uploadAvatar(
      httpBase,
      cookie,
      VALID_JPEG,
      "photo.jpg",
      "image/jpeg",
    );
    expect(jpgRes.status).toBe(200);
    const jpgBody = (await jpgRes.json()) as { user: any };
    const jpgGet = await fetch(`${httpBase}${jpgBody.user.avatarUrl}`, {
      headers: { Cookie: cookie },
    });
    expect(jpgGet.headers.get("content-type")).toBe("image/jpeg");
    expect(fs.readdirSync(avatarsDir).some((f) => f.endsWith(".png"))).toBe(
      false,
    );

    // Upload WEBP -> removes previous .jpg file
    const webpRes = await uploadAvatar(
      httpBase,
      cookie,
      VALID_WEBP,
      "avatar.webp",
      "image/webp",
    );
    expect(webpRes.status).toBe(200);
    const filesAfterWebp = fs.readdirSync(avatarsDir);
    expect(filesAfterWebp.some((f) => f.endsWith(".jpg"))).toBe(false);
    expect(filesAfterWebp.some((f) => f.endsWith(".webp"))).toBe(true);

    // Reject disguised SVG / HTML / random bytes
    const svgRes = await uploadAvatar(
      httpBase,
      cookie,
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
      "evil.png",
      "image/png",
    );
    expect(svgRes.status).toBe(400);

    const htmlRes = await uploadAvatar(
      httpBase,
      cookie,
      Buffer.from("<html><script>alert(1)</script></html>"),
      "fake.jpg",
      "image/jpeg",
    );
    expect(htmlRes.status).toBe(400);

    // Reject empty file
    const emptyRes = await uploadAvatar(
      httpBase,
      cookie,
      Buffer.alloc(0),
      "empty.png",
      "image/png",
    );
    expect(emptyRes.status).toBe(400);

    // Reject >2MB file
    const oversized = Buffer.concat([
      VALID_PNG,
      Buffer.alloc(USER_AVATAR_MAX_BYTES + 1024),
    ]);
    const bigRes = await uploadAvatar(
      httpBase,
      cookie,
      oversized,
      "big.png",
      "image/png",
    );
    expect(bigRes.status).toBe(413);

    // Switching back to a preset removes custom avatar file & clears avatarUrl
    const backPresetRes = await fetch(`${httpBase}/api/auth/me`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ avatarId: "preset-3" }),
    });
    expect(backPresetRes.status).toBe(200);
    const backPresetJson = (await backPresetRes.json()) as { user: any };
    expect(backPresetJson.user.avatarId).toBe("preset-3");
    expect(backPresetJson.user.avatarUrl).toBeNull();
    expect(fs.readdirSync(avatarsDir)).toHaveLength(0);

    // Upload again, then DELETE /api/auth/me/avatar resets to preset-1 and returns 404 on file
    const reupload = await uploadAvatar(
      httpBase,
      cookie,
      VALID_PNG,
      "again.png",
      "image/png",
    );
    expect(reupload.status).toBe(200);
    const reuploadJson = (await reupload.json()) as { user: any };

    const resetRes = await fetch(`${httpBase}/api/auth/me/avatar`, {
      method: "DELETE",
      headers: { Cookie: cookie },
    });
    expect(resetRes.status).toBe(200);
    const resetJson = (await resetRes.json()) as { user: any };
    expect(resetJson.user.avatarId).toBe("preset-1");
    expect(resetJson.user.avatarUrl).toBeNull();
    expect(fs.readdirSync(avatarsDir)).toHaveLength(0);

    const missingGet = await fetch(`${httpBase}${reuploadJson.user.avatarUrl}`, {
      headers: { Cookie: cookie },
    });
    expect(missingGet.status).toBe(404);
  });

  it("isolates avatars across multiple users", async () => {
    const { httpBase } = await startTestServer();
    const admin = await login(httpBase, "admin", "gamestudio-avatar-pass");

    // Admin chooses preset-2
    await fetch(`${httpBase}/api/auth/me`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: admin.cookie },
      body: JSON.stringify({ avatarId: "preset-2" }),
    });

    // Create second user member_b
    const createRes = await fetch(`${httpBase}/api/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: admin.cookie },
      body: JSON.stringify({
        username: "member_b",
        displayName: "协作成员 B",
        password: "member-b-password",
        role: "member",
      }),
    });
    expect(createRes.status).toBe(201);

    const memberLogin = await login(httpBase, "member_b", "member-b-password");
    expect(memberLogin.status).toBe(200);
    expect(memberLogin.body.user.avatarId).toBe("preset-1");

    // member_b uploads custom PNG
    const memberUpload = await uploadAvatar(
      httpBase,
      memberLogin.cookie,
      VALID_PNG,
      "b.png",
      "image/png",
    );
    expect(memberUpload.status).toBe(200);
    const memberJson = (await memberUpload.json()) as { user: any };
    expect(memberJson.user.avatarUrl).toBeTruthy();

    // Admin remains untouched on preset-2 with no custom URL
    const adminMe = await fetch(`${httpBase}/api/auth/me`, {
      headers: { Cookie: admin.cookie },
    });
    const adminMeJson = (await adminMe.json()) as { user: any };
    expect(adminMeJson.user.avatarId).toBe("preset-2");
    expect(adminMeJson.user.avatarUrl).toBeNull();
  });
});
