import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  GetProjectKnowledgeQuerySchema,
  KnowledgeFileKindSchema,
} from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { scanProjectKnowledge } from "../src/services/project-knowledge-service.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix = "gs-md-media-test-"): string {
  const base = fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir();
  const dir = fs.mkdtempSync(path.join(base, prefix));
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

async function setupServer() {
  const dataDir = createTempDir("gs-md-srv-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "test-password-123",
    STUDIO_TOKEN_SECRET: "md-media-secret-0123456789abcdef",
  });
  const server = await buildServer(config, {
    runtimeDriver: new FakeAcpDriver(),
  });
  await server.app.ready();
  cleanups.push(async () => {
    await server.close();
  });

  const loginRes = await server.app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { username: "admin", password: "test-password-123" },
  });
  const rawSetCookie = loginRes.headers["set-cookie"];
  const firstCookie = Array.isArray(rawSetCookie)
    ? rawSetCookie[0] ?? ""
    : typeof rawSetCookie === "string"
      ? rawSetCookie
      : "";
  const cookie = firstCookie.split(";")[0] ?? "";
  const loginBody = loginRes.json() as { sessionToken?: string; token?: string };
  const sessionToken =
    loginBody.sessionToken ??
    loginBody.token ??
    cookie.split("=").slice(1).join("=");
  return { server, cookie, sessionToken };
}

function seedMediaWorkspace(workspace: string) {
  fs.mkdirSync(path.join(workspace, "docs", "design", "media"), { recursive: true });
  fs.mkdirSync(path.join(workspace, "docs", "art"), { recursive: true });
  fs.mkdirSync(path.join(workspace, "docs", "reports"), { recursive: true });
  fs.mkdirSync(path.join(workspace, "docs", "superpowers", "specs"), {
    recursive: true,
  });

  fs.writeFileSync(
    path.join(workspace, "docs", "design", "architecture.md"),
    "---\nstatus: canonical\nversion: 1.0\n---\n\n# 架构设计\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "docs", "superpowers", "specs", "old.md"),
    "# 历史规划\n",
    "utf8",
  );

  // Sample valid-length binary payloads for range & mime assertions
  const mp4Bytes = Buffer.from("0123456789ABCDEFGHIJKL-MP4-DATA");
  const webmBytes = Buffer.from("WEBM-STREAM-PAYLOAD-0123456789");
  const mp3Bytes = Buffer.from("ID3-MP3-AUDIO-PAYLOAD-0123456789");
  const wavBytes = Buffer.from("RIFF1234WAVEfmt AUDIO-PAYLOAD");
  const pngBytes = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
    "base64",
  );
  const pdfBytes = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n");

  fs.writeFileSync(path.join(workspace, "docs", "design", "media", "demo.mp4"), mp4Bytes);
  fs.writeFileSync(path.join(workspace, "docs", "design", "media", "clip.webm"), webmBytes);
  fs.writeFileSync(path.join(workspace, "docs", "design", "media", "theme.mp3"), mp3Bytes);
  fs.writeFileSync(path.join(workspace, "docs", "design", "media", "sfx.wav"), wavBytes);
  fs.writeFileSync(path.join(workspace, "docs", "art", "preview.png"), pngBytes);
  fs.writeFileSync(path.join(workspace, "docs", "design", "manual.pdf"), pdfBytes);
  fs.writeFileSync(path.join(workspace, "docs", "reports", "debug.mp4"), mp4Bytes);
  fs.writeFileSync(
    path.join(workspace, "docs", "design", "evil.html"),
    "<script>alert(1)</script>",
    "utf8",
  );
  fs.writeFileSync(
    path.join(workspace, "docs", "design", "script.js"),
    "alert('xss')",
    "utf8",
  );

  return { mp4Bytes, wavBytes, pdfBytes };
}

describe("Markdown Media Protocol, Knowledge Scan & Raw Range Serving", () => {
  it("1. extends KnowledgeFileKindSchema and query schema with video and audio", () => {
    expect(KnowledgeFileKindSchema.parse("video")).toBe("video");
    expect(KnowledgeFileKindSchema.parse("audio")).toBe("audio");
    expect(KnowledgeFileKindSchema.parse("markdown")).toBe("markdown");
    expect(KnowledgeFileKindSchema.parse("image")).toBe("image");

    expect(GetProjectKnowledgeQuerySchema.parse({ kind: "video" })).toEqual({
      kind: "video",
    });
    expect(GetProjectKnowledgeQuerySchema.parse({ kind: "audio" })).toEqual({
      kind: "audio",
    });
  });

  it("2. scans video/audio files into kindCounts with rawUrl while preserving admission & superpowers isolation", () => {
    const workspace = createTempDir("gs-md-scan-");
    seedMediaWorkspace(workspace);

    const listing = scanProjectKnowledge("proj-media", workspace);

    // APFS dedup intact
    const lowerPaths = listing.items.map((i) => i.path.toLowerCase());
    expect(new Set(lowerPaths).size).toBe(lowerPaths.length);

    // docs/superpowers/* stays isolated as superseded
    const legacy = listing.items.find(
      (i) => i.path === "docs/superpowers/specs/old.md",
    );
    expect(legacy?.docStatus).toBe("superseded");

    const mp4Item = listing.items.find(
      (i) => i.path === "docs/design/media/demo.mp4",
    );
    const wavItem = listing.items.find(
      (i) => i.path === "docs/design/media/sfx.wav",
    );
    expect(mp4Item?.kind).toBe("video");
    expect(mp4Item?.rawUrl).toBe(
      `/api/projects/proj-media/knowledge/raw?path=${encodeURIComponent("docs/design/media/demo.mp4")}`,
    );
    expect(mp4Item?.admissionStatus).toBe("admitted");

    expect(wavItem?.kind).toBe("audio");
    expect(wavItem?.rawUrl).toBe(
      `/api/projects/proj-media/knowledge/raw?path=${encodeURIComponent("docs/design/media/sfx.wav")}`,
    );

    // docs/reports/debug.mp4 should be excluded by directory governance
    expect(
      listing.items.find((i) => i.path === "docs/reports/debug.mp4"),
    ).toBeUndefined();
    expect(
      listing.governance?.excludedItems.some(
        (i) => i.path === "docs/reports/debug.mp4" && i.kind === "video",
      ),
    ).toBe(true);

    expect(listing.kindCounts?.video).toBe(2);
    expect(listing.kindCounts?.audio).toBe(2);
    expect(listing.kindCounts?.image).toBe(1);
  });

  it("3. serves /knowledge/raw for video/audio/pdf with Range 206/416, nosniff, CSP sandbox, ?sessionToken= auth, and blocks html/js", async () => {
    const workspace = createTempDir("gs-md-http-");
    const { mp4Bytes, wavBytes } = seedMediaWorkspace(workspace);
    const { server, cookie, sessionToken } = await setupServer();

    const projRes = await server.app.inject({
      method: "POST",
      url: "/api/dispatch/projects",
      headers: { cookie },
      payload: {
        name: "MediaWikiGame",
        idea: "Media & Markdown 测试项目",
        localPath: workspace,
        autoStart: false,
      },
    });
    expect(projRes.statusCode).toBe(201);
    const { project } = projRes.json() as { project: { id: string } };

    // Full MP4 via ?sessionToken=
    const mp4Full = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/knowledge/raw?path=${encodeURIComponent("docs/design/media/demo.mp4")}&sessionToken=${encodeURIComponent(sessionToken)}`,
    });
    expect(mp4Full.statusCode).toBe(200);
    expect(mp4Full.headers["content-type"]).toBe("video/mp4");
    expect(mp4Full.headers["accept-ranges"]).toBe("bytes");
    expect(mp4Full.headers["x-content-type-options"]).toBe("nosniff");
    expect(mp4Full.headers["content-security-policy"]).toBe(
      "sandbox; default-src 'none'",
    );
    expect(mp4Full.rawPayload).toEqual(mp4Bytes);

    // HTTP Range: bytes=0-9 -> 206 Partial Content
    const mp4Range = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/knowledge/raw?path=${encodeURIComponent("docs/design/media/demo.mp4")}&sessionToken=${encodeURIComponent(sessionToken)}`,
      headers: { range: "bytes=0-9" },
    });
    expect(mp4Range.statusCode).toBe(206);
    expect(mp4Range.headers["content-range"]).toBe(
      `bytes 0-9/${mp4Bytes.length}`,
    );
    expect(mp4Range.headers["content-length"]).toBe("10");
    expect(mp4Range.headers["x-content-type-options"]).toBe("nosniff");
    expect(mp4Range.headers["content-security-policy"]).toBe(
      "sandbox; default-src 'none'",
    );
    expect(mp4Range.rawPayload).toEqual(mp4Bytes.subarray(0, 10));

    // Suffix Range: bytes=-4
    const mp4Suffix = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/knowledge/raw?path=${encodeURIComponent("docs/design/media/demo.mp4")}&sessionToken=${encodeURIComponent(sessionToken)}`,
      headers: { range: "bytes=-4" },
    });
    expect(mp4Suffix.statusCode).toBe(206);
    expect(mp4Suffix.headers["content-range"]).toBe(
      `bytes ${mp4Bytes.length - 4}-${mp4Bytes.length - 1}/${mp4Bytes.length}`,
    );
    expect(mp4Suffix.rawPayload).toEqual(mp4Bytes.subarray(mp4Bytes.length - 4));

    // Out-of-range -> 416
    const mp4InvalidRange = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/knowledge/raw?path=${encodeURIComponent("docs/design/media/demo.mp4")}`,
      headers: { cookie, range: "bytes=999999-" },
    });
    expect(mp4InvalidRange.statusCode).toBe(416);
    expect(mp4InvalidRange.headers["content-range"]).toBe(
      `bytes */${mp4Bytes.length}`,
    );

    // Audio WAV
    const wavRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/knowledge/raw?path=${encodeURIComponent("docs/design/media/sfx.wav")}`,
      headers: { cookie },
    });
    expect(wavRes.statusCode).toBe(200);
    expect(wavRes.headers["content-type"]).toBe("audio/wav");
    expect(wavRes.rawPayload).toEqual(wavBytes);

    // Attachment PDF forces Content-Disposition: attachment
    const pdfRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/knowledge/raw?path=${encodeURIComponent("docs/design/manual.pdf")}`,
      headers: { cookie },
    });
    expect(pdfRes.statusCode).toBe(200);
    expect(pdfRes.headers["content-type"]).toBe("application/pdf");
    expect(String(pdfRes.headers["content-disposition"] ?? "")).toContain(
      "attachment;",
    );
    expect(pdfRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(pdfRes.headers["content-security-policy"]).toBe(
      "sandbox; default-src 'none'",
    );

    // Blocks executable web formats (.html / .js)
    const htmlRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/knowledge/raw?path=${encodeURIComponent("docs/design/evil.html")}`,
      headers: { cookie },
    });
    expect(htmlRes.statusCode).toBe(400);

    const jsRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/knowledge/raw?path=${encodeURIComponent("docs/design/script.js")}`,
      headers: { cookie },
    });
    expect(jsRes.statusCode).toBe(400);

    // Blocks path traversal
    const traversalRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/knowledge/raw?path=${encodeURIComponent("../secret.mp4")}`,
      headers: { cookie },
    });
    expect([400, 403]).toContain(traversalRes.statusCode);

    // Zod Query validation rejects invalid download flag
    const badDownloadRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/knowledge/raw?path=${encodeURIComponent("docs/design/guide.md")}&download=invalid`,
      headers: { cookie },
    });
    expect(badDownloadRes.statusCode).toBe(400);

    // download=1 triggers attachment disposition while preserving security headers & sessionToken compatibility
    const forceDownloadRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/knowledge/raw?path=${encodeURIComponent("docs/design/media/demo.mp4")}&download=1&sessionToken=${encodeURIComponent(sessionToken)}`,
    });
    expect(forceDownloadRes.statusCode).toBe(200);
    expect(String(forceDownloadRes.headers["content-disposition"] ?? "")).toContain(
      "attachment;",
    );
    expect(forceDownloadRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(forceDownloadRes.headers["content-security-policy"]).toBe(
      "sandbox; default-src 'none'",
    );
  });
});
