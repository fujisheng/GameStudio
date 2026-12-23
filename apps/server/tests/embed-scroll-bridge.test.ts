import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("sandbox opt-in embed scroll bridge", () => {
  it("leaves plain /sandbox/artifacts/:id/index.html byte-for-byte unchanged and injects bridge only with ?gsEmbedScroll=1", async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gs-embed-bridge-"));
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      STUDIO_DATA_DIR: dataDir,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "secret-password",
      STUDIO_TOKEN_SECRET: "test-secret-0123456789abcdef0123456789",
      STUDIO_DISCOVERY_ENABLED: "false",
    });

    const server = await buildServer(config);
    cleanups.push(() => server.close());
    const httpBase = await server.app.listen({ port: 0, host: "127.0.0.1" });

    const now = Date.now();
    server.db
      .prepare(
        `INSERT INTO projects (id, slug, name, engine_type, created_at, updated_at) VALUES ('p1', 'p1', 'P1', 'web', ?, ?)`,
      )
      .run(now, now);
    server.db
      .prepare(
        `INSERT INTO role_profiles (id, slug, name, department, tier, default_agent_id) VALUES ('rp1', 'dev', 'Dev', 'engineering', 'specialist', 'antigravity')`,
      )
      .run();
    server.db
      .prepare(
        `INSERT INTO members (id, kind, display_name, role_profile_id) VALUES ('m1', 'agent', 'Bot', 'rp1')`,
      )
      .run();
    server.db
      .prepare(
        `INSERT INTO runners (id, name, os, arch, status) VALUES ('r1', 'Runner', 'darwin', 'arm64', 'online')`,
      )
      .run();
    server.db
      .prepare(
        `INSERT INTO tasks (id, project_id, title, task_type, priority, creator_member_id, status, created_at, updated_at) VALUES ('t1', 'p1', 'T1', 'code', 'p2', 'm1', 'done', ?, ?)`,
      )
      .run(now, now);
    server.db
      .prepare(
        `INSERT INTO task_runs (id, project_id, task_id, member_id, attempt_no, runner_id, agent_id, status, started_at, last_activity_at, ended_at) VALUES ('run1', 'p1', 't1', 'm1', 1, 'r1', 'antigravity', 'succeeded', ?, ?, ?)`,
      )
      .run(now, now, now);

    const htmlContent = "<!doctype html><html><body><p>raw artifact</p></body></html>";
    const jsContent = "console.log('unchanged');";
    const htmlArt = await server.ctx.artifactService.saveUploadedStream(
      {
        projectId: "p1",
        taskId: "t1",
        runId: "run1",
        uploadedByMemberId: "m1",
        kind: "html_bundle",
        name: "Demo HTML",
        fileName: "index.html",
        mimeType: "text/html",
        entryFile: "index.html",
        pinned: false,
        metadata: {},
      },
      Readable.from([Buffer.from(htmlContent, "utf8")]),
    );
    const bundleDir = server.ctx.artifactService.resolveArtifactBundleDir(htmlArt);
    fs.writeFileSync(path.join(bundleDir, "app.js"), jsContent, "utf8");

    // 1. Plain sandbox URL is unmodified byte-for-byte
    const plainRes = await fetch(`${httpBase}/sandbox/artifacts/${htmlArt.id}/index.html`);
    expect(plainRes.status).toBe(200);
    expect(await plainRes.text()).toBe(htmlContent);
    expect(plainRes.headers.get("set-cookie")).toBeNull();

    // 2. Opt-in bridge injects script & style, enforces strict CSP, zero Set-Cookie, sanitizes channel
    const bridgedRes = await fetch(
      `${httpBase}/sandbox/artifacts/${htmlArt.id}/index.html?gsEmbedScroll=1&gsEmbedChannel=${encodeURIComponent("chan_1<script>")}`,
    );
    expect(bridgedRes.status).toBe(200);
    expect(bridgedRes.headers.get("set-cookie")).toBeNull();
    expect(bridgedRes.headers.get("content-security-policy")).toBe(
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'none'; frame-ancestors 'self'",
    );
    const bridgedHtml = await bridgedRes.text();
    expect(bridgedHtml).toContain("data-gs-embed-scroll-bridge");
    expect(bridgedHtml).toContain("data-gs-embed-scroll-style");
    expect(bridgedHtml).toContain('"chan_1script"');
    expect(bridgedHtml).not.toContain("chan_1<script>");

    // 3. Non-HTML assets with ?gsEmbedScroll=1 are NEVER modified
    const jsRes = await fetch(
      `${httpBase}/sandbox/artifacts/${htmlArt.id}/app.js?gsEmbedScroll=1&gsEmbedChannel=chan_1`,
    );
    expect(jsRes.status).toBe(200);
    expect(await jsRes.text()).toBe(jsContent);
  });
});
