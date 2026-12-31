import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix = "gs-media-artifacts-"): string {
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
  const dataDir = createTempDir("gs-media-srv-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "test-password-123",
    STUDIO_TOKEN_SECRET: "media-artifacts-secret-0123456789ab",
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
    ? (rawSetCookie[0] ?? "")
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

describe("Process Artifacts Image/Media Classification & Protected /knowledge/raw Serving", () => {
  it("classifies unmatched processArtifactPaths images/videos with rawUrl while keeping Wiki isolation and raw security headers", async () => {
    const workspace = createTempDir("gs-media-ws-");
    fs.mkdirSync(path.join(workspace, "artifacts"), { recursive: true });
    fs.mkdirSync(path.join(workspace, "docs", "art"), { recursive: true });

    const pngBytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
      "base64",
    );
    const webpBytes = Buffer.from("RIFF1234WEBPVP8 ", "utf8");
    const avifBytes = Buffer.from("0000001cftypavif", "utf8");
    const bmpBytes = Buffer.from("BM6\x00\x00\x00", "utf8");
    const mp4Bytes = Buffer.from("00000018ftypmp42", "utf8");

    fs.writeFileSync(path.join(workspace, "artifacts", "desktop-light.png"), pngBytes);
    fs.writeFileSync(path.join(workspace, "artifacts", "mobile-dark.webp"), webpBytes);
    fs.writeFileSync(path.join(workspace, "artifacts", "demo.mp4"), mp4Bytes);
    fs.writeFileSync(path.join(workspace, "docs", "art", "palette.avif"), avifBytes);
    fs.writeFileSync(path.join(workspace, "docs", "art", "pixel.bmp"), bmpBytes);
    fs.writeFileSync(path.join(workspace, "docs", "art", "evil.html"), "<script>alert(1)</script>");
    fs.writeFileSync(path.join(workspace, "docs", "art", "bad.js"), "alert(1)");

    const { server, cookie, sessionToken } = await setupServer();

    const projRes = await server.app.inject({
      method: "POST",
      url: "/api/dispatch/projects",
      headers: { cookie },
      payload: {
        name: "MediaArtifactGame",
        idea: "测试过程产物图片分类与安全加载",
        localPath: workspace,
        autoStart: false,
      },
    });
    expect(projRes.statusCode).toBe(201);
    const { project } = projRes.json() as { project: { id: string } };

    const now = Date.now();
    server.db
      .prepare(
        `INSERT INTO orca_worker_jobs (
           id, project_id, task_title, role_label, agent_id, model_id,
           worktree_mode, spec_md, status, result_summary,
           created_at, updated_at, finished_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "job-media-1",
        project.id,
        "媒体产物缩略图验收",
        "Media Viewing Experience Engineer",
        "codex",
        "gpt-5",
        "isolated_worktree",
        "验收过程截图与媒体输出",
        "done",
        "已完成媒体产物输出，产出 artifacts/desktop-light.png 与 artifacts/mobile-dark.webp。",
        now - 10_000,
        now,
        now,
      );

    const putRes = await server.app.inject({
      method: "PUT",
      url: `/api/projects/${project.id}/task-reports/job-media-1`,
      headers: { cookie },
      payload: {
        executiveSummary: "验证过程产物图片分类与缩略图链路",
        decisions: [],
        technicalChoices: [],
        architecture: { overview: "", modules: [], dataFlow: "", boundaries: [] },
        implementation: { approach: "直接引用 artifacts 截图", steps: [], changedFiles: [] },
        outcome: { achieved: "截图可直接内联预览", metrics: [], verification: "ok", risksOrFollowups: [] },
        processArtifactPaths: [
          "artifacts/desktop-light.png",
          "artifacts/mobile-dark.webp",
          "artifacts/demo.mp4",
        ],
        wikiDocsUpdated: [],
      },
    });
    expect(putRes.statusCode).toBe(200);

    const listRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/task-reports`,
      headers: { cookie },
    });
    expect(listRes.statusCode).toBe(200);
    const listBody = listRes.json() as {
      reports: Array<{
        taskId: string;
        processArtifacts: Array<{
          path: string;
          kind: string;
          rawUrl?: string;
        }>;
      }>;
    };

    const rep = listBody.reports.find((r) => r.taskId === "job-media-1");
    expect(rep).toBeDefined();

    const desktopPng = rep!.processArtifacts.find(
      (a) => a.rawUrl === `/api/projects/${project.id}/task-reports/job-media-1/media/desktop-light.png`,
    );
    const mobileWebp = rep!.processArtifacts.find(
      (a) => a.rawUrl === `/api/projects/${project.id}/task-reports/job-media-1/media/mobile-dark.webp`,
    );
    const demoVideo = rep!.processArtifacts.find(
      (a) => a.path === "artifacts/demo.mp4",
    );

    expect(desktopPng?.kind).toBe("image");
    expect(desktopPng?.rawUrl).toBe(
      `/api/projects/${project.id}/task-reports/job-media-1/media/desktop-light.png`,
    );
    expect(mobileWebp?.kind).toBe("image");
    expect(mobileWebp?.rawUrl).toBe(
      `/api/projects/${project.id}/task-reports/job-media-1/media/mobile-dark.webp`,
    );
    expect(demoVideo?.kind).toBe("video");
    expect(demoVideo?.rawUrl).toBe(
      `/api/projects/${project.id}/knowledge/raw?path=${encodeURIComponent("artifacts/demo.mp4")}`,
    );

    // Verify persisted task-report media serves image with cookie AND ?sessionToken= + nosniff + sandbox CSP
    const rawCookieRes = await server.app.inject({
      method: "GET",
      url: desktopPng!.rawUrl!,
      headers: { cookie },
    });
    expect(rawCookieRes.statusCode).toBe(200);
    expect(rawCookieRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(rawCookieRes.headers["content-security-policy"]).toBe(
      "sandbox; default-src 'none'",
    );
    expect(rawCookieRes.headers["content-type"]).toBe("image/png");
    expect(Buffer.compare(rawCookieRes.rawPayload, pngBytes)).toBe(0);

    const rawTokenRes = await server.app.inject({
      method: "GET",
      url: `${desktopPng!.rawUrl!}?sessionToken=${encodeURIComponent(sessionToken)}`,
    });
    expect(rawTokenRes.statusCode).toBe(200);
    expect(rawTokenRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(rawTokenRes.headers["content-security-policy"]).toBe(
      "sandbox; default-src 'none'",
    );

    // Verify .avif & .bmp MIME support
    const avifRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/knowledge/raw?path=${encodeURIComponent("docs/art/palette.avif")}`,
      headers: { cookie },
    });
    expect(avifRes.statusCode).toBe(200);
    expect(avifRes.headers["content-type"]).toBe("image/avif");
    expect(avifRes.headers["x-content-type-options"]).toBe("nosniff");

    const bmpRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/knowledge/raw?path=${encodeURIComponent("docs/art/pixel.bmp")}`,
      headers: { cookie },
    });
    expect(bmpRes.statusCode).toBe(200);
    expect(bmpRes.headers["content-type"]).toBe("image/bmp");

    // Verify traversal and executable file rejection still enforced
    const traversalRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/knowledge/raw?path=${encodeURIComponent("../../etc/passwd")}`,
      headers: { cookie },
    });
    expect([400, 403]).toContain(traversalRes.statusCode);

    const htmlRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/knowledge/raw?path=${encodeURIComponent("docs/art/evil.html")}`,
      headers: { cookie },
    });
    expect(htmlRes.statusCode).toBe(400);

    const jsRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${project.id}/knowledge/raw?path=${encodeURIComponent("docs/art/bad.js")}`,
      headers: { cookie },
    });
    expect(jsRes.statusCode).toBe(400);
  });
});
