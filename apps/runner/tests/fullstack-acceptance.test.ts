import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import {
  ServerToWebEventSchema,
  type ServerToWebEvent,
} from "@gamestudio/protocol";
import {
  buildServer,
  loadServerConfig,
  type BuiltServer,
} from "@gamestudio/server";
import {
  RunnerAgent,
  createDefaultRunnerConfig,
  getDirtyFiles,
  isProcessAlive,
  startLocalStudioUp,
} from "../src/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../..");
const studioCliDist = path.join(repoRoot, "packages/studio-mcp/dist/cli.js");
const studioMcpDist = path.join(
  repoRoot,
  "packages/studio-mcp/dist/mcp-server.js",
);
const webDistDir = path.join(repoRoot, "apps/web/dist");

const ADMIN_USERNAME = "admin";
const ADMIN_PASSWORD = "acceptance-secret-password";
const TOKEN_SECRET = "acceptance-hmac-secret-0123456789abcdef0123456789";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeExecutableScript(
  dir: string,
  filename: string,
  body: string,
): string {
  const filePath = path.join(dir, filename);
  const content = `#!${process.execPath}\n${body}\n`;
  fs.writeFileSync(filePath, content, { encoding: "utf8", mode: 0o755 });
  fs.chmodSync(filePath, 0o755);
  return filePath;
}

async function waitFor(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 25_000,
  intervalMs = 30,
): Promise<void> {
  const startedAt = Date.now();
  while (true) {
    if (await predicate()) {
      return;
    }
    if (Date.now() - startedAt >= timeoutMs) {
      throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

async function apiJson<T>(
  httpBase: string,
  cookie: string,
  urlPath: string,
  init: RequestInit = {},
): Promise<{ status: number; body: T }> {
  const headers = new Headers(init.headers);
  if (cookie) {
    headers.set("cookie", cookie);
  }
  if (init.body && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  const res = await fetch(`${httpBase}${urlPath}`, { ...init, headers });
  const body = (await res.json()) as T;
  return { status: res.status, body };
}

async function sendRawHttpRequest(
  httpBase: string,
  rawPath: string,
  headers: Record<string, string> = {},
): Promise<{
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}> {
  const urlObj = new URL(httpBase);
  return await new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: urlObj.hostname,
        port: Number(urlObj.port),
        method: "GET",
        path: rawPath,
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

async function loginSession(
  httpBase: string,
  username = ADMIN_USERNAME,
  password = ADMIN_PASSWORD,
): Promise<{ cookie: string; producerMemberId: string }> {
  const loginRes = await fetch(`${httpBase}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  expect(loginRes.status).toBe(200);
  const setCookie = loginRes.headers.get("set-cookie");
  if (!setCookie) {
    throw new Error("Missing Set-Cookie header on login");
  }
  const cookie = setCookie.split(";")[0]!;
  const body = (await loginRes.json()) as { producerMemberId: string };
  return { cookie, producerMemberId: body.producerMemberId };
}

async function startRealServer(envOverrides: Record<string, string> = {}): Promise<{
  server: BuiltServer;
  httpBase: string;
  wsBase: string;
  cookie: string;
  producerMemberId: string;
  dataDir: string;
  webDistDir: string | null;
}> {
  const dataDir = makeTempDir("gs-acc-srv-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: ADMIN_USERNAME,
    STUDIO_ADMIN_PASSWORD: ADMIN_PASSWORD,
    STUDIO_TOKEN_SECRET: TOKEN_SECRET,
    STUDIO_TRANSCRIPT_FLUSH_MS: "50",
    ...envOverrides,
  });

  const server = await buildServer(config);
  const address = await server.app.listen({ port: 0, host: "127.0.0.1" });
  const httpBase = address.replace("0.0.0.0", "127.0.0.1");
  const wsBase = httpBase.replace(/^http/, "ws");

  cleanups.push(async () => {
    await server.close();
  });

  const { cookie, producerMemberId } = await loginSession(httpBase);

  return {
    server,
    httpBase,
    wsBase,
    cookie,
    producerMemberId,
    dataDir,
    webDistDir: config.webDistDir,
  };
}

async function createRunnerWithToken(
  httpBase: string,
  cookie: string,
  options: {
    name: string;
    cliPaths: Record<string, string>;
    projects: Array<{
      projectId: string;
      projectSlug: string;
      localPath: string;
      repoKind?: "git" | "folder";
      locks?: string[];
    }>;
    maxConcurrentRuns?: number;
    resourcePools?: Record<string, number>;
    heartbeatIntervalMs?: number;
  },
): Promise<{ agent: RunnerAgent; runnerId: string }> {
  const artifactsRoot = makeTempDir("gs-acc-art-");
  const cacheRoot = makeTempDir("gs-acc-cache-");

  const { status: tokStatus, body: tokBody } = await apiJson<{
    plainToken: string;
  }>(httpBase, cookie, "/api/runner-tokens", {
    method: "POST",
    body: JSON.stringify({ name: options.name }),
  });
  expect(tokStatus).toBe(201);

  const runnerConfig = createDefaultRunnerConfig({
    runnerName: options.name,
    serverUrl: httpBase,
    runnerToken: tokBody.plainToken,
    bridgePort: 0,
    cliPaths: options.cliPaths,
    maxConcurrentRuns: options.maxConcurrentRuns ?? 4,
    ...(options.resourcePools ? { resourcePools: options.resourcePools } : {}),
    artifactsRoot,
    cacheRoot,
    minFreeDiskBytes: 0,
    projects: options.projects.map((p) => ({
      projectId: p.projectId,
      projectSlug: p.projectSlug,
      localPath: p.localPath,
      repoKind: p.repoKind ?? "folder",
      locks: p.locks ?? ["unity-editor"],
    })),
  });

  const agent = new RunnerAgent({
    config: runnerConfig,
    heartbeatIntervalMs: options.heartbeatIntervalMs ?? 400,
    cleanupIntervalMs: 60_000,
  });
  cleanups.push(async () => {
    await agent.stop();
  });

  await agent.start();
  await agent.waitForRegistered(10_000);

  let runnerId = "";
  await waitFor(async () => {
    const { body } = await apiJson<{
      runners: Array<{ id: string; name: string; status: string }>;
    }>(httpBase, cookie, "/api/runners");
    const found = body.runners.find(
      (r) => r.name === options.name && r.status === "online",
    );
    if (found) {
      runnerId = found.id;
      return true;
    }
    return false;
  });

  return { agent, runnerId };
}

class AuthenticatedClientWs {
  readonly events: ServerToWebEvent[] = [];
  private readonly waiters: Array<{
    predicate: (ev: ServerToWebEvent) => boolean;
    resolve: (ev: ServerToWebEvent) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];

  constructor(readonly ws: WebSocket) {
    ws.on("message", (raw) => {
      const parsed = ServerToWebEventSchema.parse(
        JSON.parse(raw.toString("utf8")) as unknown,
      );
      this.events.push(parsed);

      for (let i = 0; i < this.waiters.length; i += 1) {
        const w = this.waiters[i]!;
        if (w.predicate(parsed)) {
          this.waiters.splice(i, 1);
          clearTimeout(w.timer);
          w.resolve(parsed);
          return;
        }
      }
    });
  }

  waitForEvent<TMatch extends ServerToWebEvent>(
    predicate: (ev: ServerToWebEvent) => ev is TMatch,
    timeoutMs?: number,
    fromIndex?: number,
  ): Promise<TMatch>;
  waitForEvent(
    predicate: (ev: ServerToWebEvent) => boolean,
    timeoutMs?: number,
    fromIndex?: number,
  ): Promise<ServerToWebEvent>;
  waitForEvent(
    predicate: (ev: ServerToWebEvent) => boolean,
    timeoutMs = 15_000,
    fromIndex = 0,
  ): Promise<ServerToWebEvent> {
    const existing = this.events.slice(fromIndex).find(predicate);
    if (existing) {
      return Promise.resolve(existing);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.findIndex((w) => w.timer === timer);
        if (idx >= 0) {
          this.waiters.splice(idx, 1);
        }
        reject(
          new Error(`Timed out after ${timeoutMs}ms waiting for /ws/client event`),
        );
      }, timeoutMs);
      this.waiters.push({ predicate, resolve, timer });
    });
  }

  async close(): Promise<void> {
    if (
      this.ws.readyState === WebSocket.CLOSED ||
      this.ws.readyState === WebSocket.CLOSING
    ) {
      return;
    }
    await new Promise<void>((resolve) => {
      this.ws.once("close", () => resolve());
      this.ws.close();
    });
  }
}

async function openClientWs(
  wsBase: string,
  cookie: string,
  projectId?: string,
): Promise<AuthenticatedClientWs> {
  const url = projectId
    ? `${wsBase}/ws/client?projectId=${encodeURIComponent(projectId)}`
    : `${wsBase}/ws/client`;
  const ws = new WebSocket(url, {
    headers: cookie ? { cookie } : {},
  });

  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
    ws.once("unexpected-response", (_req, res) => {
      reject(new Error(`Unexpected HTTP ${res.statusCode} on /ws/client`));
    });
  });

  const client = new AuthenticatedClientWs(ws);
  cleanups.push(() => client.close());
  return client;
}

function gitSync(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: "pipe",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  }).trim();
}

function setupBareAndTwoClones(): {
  bareRemote: string;
  winClone: string;
  macClone: string;
  initialMainSha: string;
} {
  const root = makeTempDir("gs-acc-git-");
  const bareRemote = path.join(root, "remote.git");
  const winClone = path.join(root, "win-clone");
  const macClone = path.join(root, "mac-clone");

  fs.mkdirSync(bareRemote, { recursive: true });
  gitSync(bareRemote, ["init", "--bare"]);
  gitSync(bareRemote, ["symbolic-ref", "HEAD", "refs/heads/main"]);

  gitSync(root, ["clone", bareRemote, winClone]);
  gitSync(winClone, ["config", "user.name", "Win Runner"]);
  gitSync(winClone, ["config", "user.email", "win@gamestudio.local"]);
  gitSync(winClone, ["checkout", "-b", "main"]);

  fs.writeFileSync(path.join(winClone, "README.md"), "# FrostTD\n", "utf8");
  fs.writeFileSync(
    path.join(winClone, "shared-config.json"),
    JSON.stringify({ version: 1, towers: ["arrow"] }, null, 2) + "\n",
    "utf8",
  );
  gitSync(winClone, ["add", "."]);
  gitSync(winClone, ["commit", "-m", "chore: initial main"]);
  gitSync(winClone, ["push", "-u", "origin", "main"]);

  const initialMainSha = gitSync(winClone, ["rev-parse", "HEAD"]);

  gitSync(root, ["clone", bareRemote, macClone]);
  gitSync(macClone, ["config", "user.name", "Mac Runner"]);
  gitSync(macClone, ["config", "user.email", "mac@gamestudio.local"]);

  return { bareRemote, winClone, macClone, initialMainSha };
}

async function createAgentMember(
  httpBase: string,
  cookie: string,
  options: {
    displayName: string;
    roleProfileId: string;
    agentId: string;
    projectIds: string[];
    preferredRunnerId?: string | null;
  },
): Promise<string> {
  const { status, body } = await apiJson<{ member: { id: string } }>(
    httpBase,
    cookie,
    "/api/members",
    {
      method: "POST",
      body: JSON.stringify({
        kind: "agent",
        displayName: options.displayName,
        roleProfileId: options.roleProfileId,
        preferredRunnerId: options.preferredRunnerId ?? null,
        agentOverride: { agentId: options.agentId },
      }),
    },
  );
  expect(status).toBe(201);

  for (const projectId of options.projectIds) {
    const assignRes = await apiJson(
      httpBase,
      cookie,
      `/api/projects/${projectId}/members`,
      {
        method: "PUT",
        body: JSON.stringify({ memberId: body.member.id, enabled: true }),
      },
    );
    expect(assignRes.status).toBe(200);
  }

  return body.member.id;
}

beforeAll(() => {
  if (!fs.existsSync(studioCliDist) || !fs.existsSync(studioMcpDist)) {
    execFileSync(
      "npx",
      ["tsc", "-b", "packages/protocol", "packages/studio-mcp"],
      { cwd: repoRoot, stdio: "pipe" },
    );
  }
  if (!fs.existsSync(path.join(webDistDir, "index.html"))) {
    execFileSync("npm", ["run", "build", "-w", "@gamestudio/web"], {
      cwd: repoRoot,
      stdio: "pipe",
    });
  }
});

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    if (fn) {
      await fn();
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Spec §10.2 Full-Stack Acceptance Suite (Phase 1 E2E)", () => {
  it("Scenario 1: hosts real compiled apps/web/dist PWA securely, enforces boundaries, and boots zero-Docker gamestudio up with persistence", async () => {
    const { httpBase, webDistDir: detectedWebDist } = await startRealServer();
    expect(detectedWebDist).toBe(path.resolve(webDistDir));

    const realIndexHtml = fs.readFileSync(
      path.join(webDistDir, "index.html"),
      "utf8",
    );
    const assetFiles = fs.readdirSync(path.join(webDistDir, "assets"));
    const compiledJsAsset = assetFiles.find((name) => name.endsWith(".js"));
    expect(compiledJsAsset).toBeTruthy();

    // 1. Real built PWA shell & manifest & Service Worker
    const rootRes = await fetch(`${httpBase}/`);
    expect(rootRes.status).toBe(200);
    expect(rootRes.headers.get("content-type")).toContain("text/html");
    expect(rootRes.headers.get("cache-control")).toBe("no-cache");
    expect(rootRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(rootRes.headers.get("set-cookie")).toBeNull();
    const rootHtml = await rootRes.text();
    expect(rootHtml).toBe(realIndexHtml);
    expect(rootHtml).toContain("GameStudio");

    const manifestRes = await fetch(`${httpBase}/manifest.webmanifest`);
    expect(manifestRes.status).toBe(200);
    expect(manifestRes.headers.get("content-type")).toContain(
      "application/manifest+json",
    );
    expect(manifestRes.headers.get("cache-control")).toBe("no-cache");
    expect(manifestRes.headers.get("set-cookie")).toBeNull();
    const manifestJson = (await manifestRes.json()) as { short_name: string };
    expect(manifestJson.short_name).toBe("GameStudio");

    const swRes = await fetch(`${httpBase}/sw.js`);
    expect(swRes.status).toBe(200);
    expect(swRes.headers.get("cache-control")).toBe("no-cache");
    expect(swRes.headers.get("set-cookie")).toBeNull();
    const swText = await swRes.text();
    expect(swText).toContain("isBypassedPath");
    expect(swText).toContain('"/api/"');
    expect(swText).toContain('"/ws/"');
    expect(swText).toContain('"/sandbox/"');
    expect(swText).toContain('"/healthz"');

    // 2. Compiled hashed JS asset -> immutable long cache, no Set-Cookie
    const jsRes = await fetch(`${httpBase}/assets/${compiledJsAsset!}`);
    expect(jsRes.status).toBe(200);
    expect(jsRes.headers.get("content-type")).toContain("javascript");
    expect(jsRes.headers.get("cache-control")).toBe(
      "public, max-age=31536000, immutable",
    );
    expect(jsRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(jsRes.headers.get("set-cookie")).toBeNull();
    const jsBody = await jsRes.text();
    expect(jsBody.length).toBeGreaterThan(100);

    // 3. SPA client route fallback (/board) returns index.html with NO Set-Cookie
    const spaRes = await fetch(`${httpBase}/board`);
    expect(spaRes.status).toBe(200);
    expect(spaRes.headers.get("content-type")).toContain("text/html");
    expect(spaRes.headers.get("cache-control")).toBe("no-cache");
    expect(spaRes.headers.get("set-cookie")).toBeNull();
    expect(await spaRes.text()).toBe(realIndexHtml);

    // 4. Healthz + reserved prefix JSON 404 boundaries + path traversal defense
    const healthRes = await fetch(`${httpBase}/healthz`);
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toMatchObject({
      status: "ok",
      runnersOnline: 0,
    });

    const apiMissingRes = await fetch(`${httpBase}/api/nonexistent`);
    expect(apiMissingRes.status).toBe(404);
    expect(apiMissingRes.headers.get("content-type")).toContain(
      "application/json",
    );
    expect(await apiMissingRes.json()).toMatchObject({
      error: { code: "NOT_FOUND" },
    });

    const missingAssetRes = await fetch(`${httpBase}/assets/nonexistent.js`);
    expect(missingAssetRes.status).toBe(404);
    expect(missingAssetRes.headers.get("content-type")).toContain(
      "application/json",
    );
    await missingAssetRes.text();

    const rawTrav = await sendRawHttpRequest(httpBase, "/../etc/passwd");
    expect(rawTrav.status).toBe(400);
    expect(rawTrav.headers["set-cookie"]).toBeUndefined();
    expect(JSON.parse(rawTrav.body)).toMatchObject({
      error: { code: "INVALID_PATH" },
    });
    expect(rawTrav.body).not.toContain("GameStudio");

    const rawEncodedTrav = await sendRawHttpRequest(
      httpBase,
      "/%2e%2e/package.json",
    );
    expect(rawEncodedTrav.status).toBe(400);
    expect(rawEncodedTrav.headers["set-cookie"]).toBeUndefined();
    expect(JSON.parse(rawEncodedTrav.body)).toMatchObject({
      error: { code: "INVALID_PATH" },
    });

    const encodedTrav = await fetch(`${httpBase}/..%2fpackage.json`);
    expect([400, 404]).toContain(encodedTrav.status);
    expect(encodedTrav.headers.get("set-cookie")).toBeNull();
    const encodedTravBody = await encodedTrav.text();
    expect(encodedTravBody).not.toContain("gamestudio");
    expect(encodedTravBody).not.toContain("GameStudio");

    // 5. Zero-Docker `gamestudio up` (`startLocalStudioUp`) + restart persistence
    const prevStudioWebDistDir = process.env.STUDIO_WEB_DIST_DIR;
    delete process.env.STUDIO_WEB_DIST_DIR;
    cleanups.push(async () => {
      if (prevStudioWebDistDir === undefined) {
        delete process.env.STUDIO_WEB_DIST_DIR;
      } else {
        process.env.STUDIO_WEB_DIST_DIR = prevStudioWebDistDir;
      }
    });
    const upDataDir = makeTempDir("gs-acc-up-data-");
    const upProjDir = makeTempDir("gs-acc-up-proj-");

    const up1 = await startLocalStudioUp({
      dataDir: upDataDir,
      host: "127.0.0.1",
      port: 0,
      bridgePort: 0,
      runnerName: "AcceptanceUpRunner",
      adminPassword: ADMIN_PASSWORD,
      minFreeDiskBytes: 0,
      projects: [
        {
          slug: "up-persist-game",
          name: "Up Persist Game",
          localPath: upProjDir,
          repoKind: "folder",
        },
      ],
    });
    cleanups.push(async () => {
      await up1.close();
    });

    const upHealth1 = await fetch(`${up1.url}/healthz`);
    expect(upHealth1.status).toBe(200);
    expect(await upHealth1.json()).toMatchObject({
      status: "ok",
      runnersOnline: 1,
    });

    const upRoot1 = await fetch(`${up1.url}/`);
    expect(upRoot1.status).toBe(200);
    expect(await upRoot1.text()).toBe(realIndexHtml);

    const upSession1 = await loginSession(
      up1.url,
      up1.adminUsername,
      up1.adminPassword,
    );
    const { body: upProjs1 } = await apiJson<{
      projects: Array<{ id: string; slug: string }>;
    }>(up1.url, upSession1.cookie, "/api/projects");
    const upProjId = upProjs1.projects.find(
      (p) => p.slug === "up-persist-game",
    )!.id;

    const { status: upTaskStatus, body: upTaskCreate } = await apiJson<{
      task: { id: string };
    }>(up1.url, upSession1.cookie, `/api/projects/${upProjId}/tasks`, {
      method: "POST",
      body: JSON.stringify({
        title: "Persist Across Restart",
        taskType: "design",
        creatorMemberId: upSession1.producerMemberId,
      }),
    });
    expect(upTaskStatus).toBe(201);

    await apiJson(
      up1.url,
      upSession1.cookie,
      `/api/tasks/${upTaskCreate.task.id}/chat`,
      {
        method: "POST",
        body: JSON.stringify({
          mode: "queue",
          messageMd: "Persisted producer note",
        }),
      },
    );
    await up1.close();

    const up2 = await startLocalStudioUp({
      dataDir: upDataDir,
      host: "127.0.0.1",
      port: 0,
      bridgePort: 0,
      runnerName: "AcceptanceUpRunner",
      adminPassword: ADMIN_PASSWORD,
      minFreeDiskBytes: 0,
      projects: [
        {
          slug: "up-persist-game",
          name: "Up Persist Game",
          localPath: upProjDir,
          repoKind: "folder",
        },
      ],
    });
    cleanups.push(async () => {
      await up2.close();
    });

    const upHealth2 = await fetch(`${up2.url}/healthz`);
    expect(upHealth2.status).toBe(200);
    expect(await upHealth2.json()).toMatchObject({
      status: "ok",
      runnersOnline: 1,
    });

    const upSession2 = await loginSession(
      up2.url,
      up2.adminUsername,
      up2.adminPassword,
    );
    const { body: persistedTask } = await apiJson<{
      task: { id: string; title: string };
    }>(up2.url, upSession2.cookie, `/api/tasks/${upTaskCreate.task.id}`);
    expect(persistedTask.task.title).toBe("Persist Across Restart");

    const { body: persistedMsgs } = await apiJson<{
      items: Array<{ bodyMd: string }>;
    }>(up2.url, upSession2.cookie, `/api/tasks/${upTaskCreate.task.id}/messages`);
    expect(
      persistedMsgs.items.some((m) => m.bodyMd === "Persisted producer note"),
    ).toBe(true);

    await up2.close();
  }, 45_000);

  it("Scenario 2: enforces multi-project lock isolation (FrostTD P80 vs StarDrifter P50), host:build-slot priority serialization, studio/frost-tower cross-machine Git handoff, dirty-tree protection & merge conflict spec_conflict blocker", async () => {
    const { server, httpBase, cookie, producerMemberId } =
      await startRealServer();
    const { bareRemote, winClone, macClone, initialMainSha } =
      setupBareAndTwoClones();
    const bubbleDir = makeTempDir("gs-acc-bubble-");
    const stateDir = makeTempDir("gs-acc-s2-state-");
    const binDir = makeTempDir("gs-acc-s2-bin-");

    const fakeCodexS2 = writeExecutableScript(
      binDir,
      "fake-codex-s2",
      `
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const studioCli = ${JSON.stringify(studioCliDist)};
const stateDir = ${JSON.stringify(stateDir)};
const runId = process.env.STUDIO_RUN_ID;
const brief = fs.readFileSync(process.env.STUDIO_BRIEF_PATH, "utf8");
const taskHeading = brief.split("\\n")[0] || "";
const argv = process.argv.slice(2);
const isResume = argv[0] === "exec" && argv[1] === "resume";

function callCli(toolName, args) {
  const out = execFileSync(
    process.execPath,
    [studioCli, toolName, "--json", JSON.stringify(args)],
    { encoding: "utf8", env: process.env },
  );
  return JSON.parse(out);
}

function waitForFlag(flagName, fn) {
  const flagPath = path.join(stateDir, flagName);
  const timer = setInterval(() => {
    if (fs.existsSync(flagPath)) {
      clearInterval(timer);
      fn();
    }
  }, 25);
}

console.log(JSON.stringify({ type: "thread.started", thread_id: "sess-s2-" + runId.slice(0, 8) }));

// 1. Concurrent project:unity-editor across FrostTD and StarDrifter
if (taskHeading.includes("S2_UNITY_ART") || taskHeading.includes("S2_UNITY_BUBBLE")) {
  const tag = taskHeading.includes("S2_UNITY_ART") ? "art" : "bubble";
  const acq = callCli("studio_acquire_lock", {
    scope: "project",
    resourceName: "unity-editor",
    inlineWaitSec: 0,
    reason: tag + " unity check",
  });
  fs.writeFileSync(
    path.join(stateDir, "unity-" + tag + ".json"),
    JSON.stringify({ status: acq.status, lockKey: acq.lockKey, leaseToken: acq.leaseToken, runId, pid: process.pid }),
  );
  waitForFlag("release-unity-" + tag + ".flag", () => {
    callCli("studio_release_lock", {
      scope: "project",
      resourceName: "unity-editor",
      leaseToken: acq.leaseToken,
    });
    callCli("studio_complete_task", { summaryMd: tag + " unity lock completed" });
    console.log(JSON.stringify({ type: "turn.completed" }));
    process.exit(0);
  });
}

// 2a. host:build-slot holder
else if (taskHeading.includes("S2_BUILD_HOLDER")) {
  const acq = callCli("studio_acquire_lock", {
    scope: "host",
    resourceName: "build-slot",
    inlineWaitSec: 0,
    reason: "holder build",
  });
  fs.appendFileSync(path.join(stateDir, "build-order.log"), "holder\\n");
  fs.writeFileSync(path.join(stateDir, "build-holder.json"), JSON.stringify({ acq, runId }));
  waitForFlag("release-build-holder.flag", () => {
    callCli("studio_release_lock", {
      scope: "host",
      resourceName: "build-slot",
      leaseToken: acq.leaseToken,
    });
    callCli("studio_complete_task", { summaryMd: "Build holder released" });
    console.log(JSON.stringify({ type: "turn.completed" }));
    process.exit(0);
  });
}

// 2b. host:build-slot high priority waiter (FrostTD P80)
else if (taskHeading.includes("S2_BUILD_WAITER_HIGH")) {
  if (!isResume) {
    const acq = callCli("studio_acquire_lock", {
      scope: "host",
      resourceName: "build-slot",
      inlineWaitSec: 0,
      reason: "FrostTD P80 build",
    });
    fs.writeFileSync(path.join(stateDir, "build-high-queued.json"), JSON.stringify(acq));
    console.log(JSON.stringify({ type: "turn.completed" }));
    process.exit(0);
  } else {
    const prompt = argv[3] || "";
    const m = /leaseToken:\\s*([^\\s]+)/.exec(prompt);
    if (!m) throw new Error("Missing leaseToken in high waiter wakeup: " + prompt);
    fs.appendFileSync(path.join(stateDir, "build-order.log"), "art_p80_granted\\n");
    fs.writeFileSync(path.join(stateDir, "build-high-running.json"), JSON.stringify({ leaseToken: m[1], runId }));
    waitForFlag("release-build-high.flag", () => {
      callCli("studio_release_lock", {
        scope: "host",
        resourceName: "build-slot",
        leaseToken: m[1],
      });
      callCli("studio_complete_task", { summaryMd: "FrostTD P80 build complete" });
      console.log(JSON.stringify({ type: "turn.completed" }));
      process.exit(0);
    });
  }
}

// 2c. host:build-slot low priority waiter (StarDrifter P50)
else if (taskHeading.includes("S2_BUILD_WAITER_LOW")) {
  if (!isResume) {
    const acq = callCli("studio_acquire_lock", {
      scope: "host",
      resourceName: "build-slot",
      inlineWaitSec: 0,
      reason: "StarDrifter P50 build",
    });
    fs.writeFileSync(path.join(stateDir, "build-low-queued.json"), JSON.stringify(acq));
    console.log(JSON.stringify({ type: "turn.completed" }));
    process.exit(0);
  } else {
    const prompt = argv[3] || "";
    const m = /leaseToken:\\s*([^\\s]+)/.exec(prompt);
    if (!m) throw new Error("Missing leaseToken in low waiter wakeup: " + prompt);
    fs.appendFileSync(path.join(stateDir, "build-order.log"), "bubble_p50_granted\\n");
    fs.writeFileSync(path.join(stateDir, "build-low-running.json"), JSON.stringify({ leaseToken: m[1], runId }));
    callCli("studio_release_lock", {
      scope: "host",
      resourceName: "build-slot",
      leaseToken: m[1],
    });
    callCli("studio_complete_task", { summaryMd: "StarDrifter P50 build complete" });
    console.log(JSON.stringify({ type: "turn.completed" }));
    process.exit(0);
  }
}

// 3a. Git WinRunner task (turn 1 yields waiting_input; resume completes)
else if (taskHeading.includes("S2_GIT_WIN_TASK")) {
  if (!isResume) {
    fs.writeFileSync(path.join(stateDir, "win-ready.flag"), runId);
  } else {
    callCli("studio_complete_task", { summaryMd: "WinRunner committed and pushed studio/frost-tower" });
  }
  console.log(JSON.stringify({ type: "turn.completed" }));
  process.exit(0);
}

// 3b. Git MacRunner task (yields waiting_input so git.sync tests can target it)
else if (taskHeading.includes("S2_GIT_MAC_TASK")) {
  fs.writeFileSync(path.join(stateDir, "mac-ready.flag"), runId);
  console.log(JSON.stringify({ type: "turn.completed" }));
  process.exit(0);
}

// 3c. Worktree conflict branches A & B modifying shared-config.json
else if (taskHeading.includes("S2_WT_CONFLICT_A") || taskHeading.includes("S2_WT_CONFLICT_B")) {
  const variant = taskHeading.includes("S2_WT_CONFLICT_A") ? "a" : "b";
  fs.writeFileSync(
    path.join(process.cwd(), "shared-config.json"),
    JSON.stringify({ version: 2, tower: "frost-" + variant }, null, 2) + "\\n",
    "utf8",
  );
  execFileSync("git", ["add", "shared-config.json"], { cwd: process.cwd(), stdio: "pipe" });
  execFileSync(
    "git",
    ["-c", "user.email=wt@gamestudio.local", "-c", "user.name=WT", "commit", "-m", "feat: conflict " + variant],
    { cwd: process.cwd(), stdio: "pipe" },
  );
  callCli("studio_complete_task", { summaryMd: "Worktree " + variant + " committed" });
  fs.writeFileSync(path.join(stateDir, "wt-conflict-" + variant + ".flag"), process.cwd());
  console.log(JSON.stringify({ type: "turn.completed" }));
  process.exit(0);
}

// 3d. Merge host task on WinRunner (stays in_progress / waiting_input for git.merge test)
else if (taskHeading.includes("S2_GIT_MERGE_HOST")) {
  fs.writeFileSync(path.join(stateDir, "merge-host-ready.flag"), runId);
  console.log(JSON.stringify({ type: "turn.completed" }));
  process.exit(0);
}
      `,
    );

    const { body: artProjBody } = await apiJson<{ project: { id: string } }>(
      httpBase,
      cookie,
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({
          slug: "frost-td",
          name: "FrostTD",
          engineType: "unity",
          priority: 80,
          defaultWorkspaceMode: "shared_locked",
          baseBranch: "main",
          gitRemote: "origin",
        }),
      },
    );
    const artProjectId = artProjBody.project.id;

    const { body: bubbleProjBody } = await apiJson<{ project: { id: string } }>(
      httpBase,
      cookie,
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({
          slug: "star-drifter-shoter",
          name: "StarDrifter",
          engineType: "unity",
          priority: 50,
          defaultWorkspaceMode: "shared_locked",
        }),
      },
    );
    const bubbleProjectId = bubbleProjBody.project.id;

    // Bind BOTH FrostTD (git) and StarDrifter on MacRunner with host pools = 1
    const { runnerId: macRunnerId } = await createRunnerWithToken(
      httpBase,
      cookie,
      {
        name: "MacAcceptanceRunner",
        cliPaths: { codex: fakeCodexS2 },
        maxConcurrentRuns: 4,
        resourcePools: { "host:build-slot": 1, "host:unity-slot": 1 },
        projects: [
          {
            projectId: artProjectId,
            projectSlug: "frost-td",
            localPath: macClone,
            repoKind: "git",
          },
          {
            projectId: bubbleProjectId,
            projectSlug: "star-drifter-shoter",
            localPath: bubbleDir,
            repoKind: "folder",
          },
        ],
      },
    );

    // Bind WinRunner to FrostTD for cross-machine handoff & worktree merge conflict
    const { runnerId: winRunnerId } = await createRunnerWithToken(
      httpBase,
      cookie,
      {
        name: "WinAcceptanceRunner",
        cliPaths: { codex: fakeCodexS2 },
        maxConcurrentRuns: 4,
        resourcePools: { "host:build-slot": 1, "host:unity-slot": 1 },
        projects: [
          {
            projectId: artProjectId,
            projectSlug: "frost-td",
            localPath: winClone,
            repoKind: "git",
          },
        ],
      },
    );

    const { body: rolesBody } = await apiJson<{
      roles: Array<{ id: string; slug: string }>;
    }>(httpBase, cookie, "/api/roles");
    const devRoleId = rolesBody.roles.find((r) => r.slug === "client-dev")!.id;

    const artMacMember = await createAgentMember(httpBase, cookie, {
      displayName: "FrostTD Mac Agent",
      roleProfileId: devRoleId,
      agentId: "codex",
      projectIds: [artProjectId],
      preferredRunnerId: macRunnerId,
    });
    const bubbleMacMember = await createAgentMember(httpBase, cookie, {
      displayName: "Bubble Mac Agent",
      roleProfileId: devRoleId,
      agentId: "codex",
      projectIds: [bubbleProjectId],
      preferredRunnerId: macRunnerId,
    });
    const bubbleMacMember2 = await createAgentMember(httpBase, cookie, {
      displayName: "Bubble Mac Agent 2",
      roleProfileId: devRoleId,
      agentId: "codex",
      projectIds: [bubbleProjectId],
      preferredRunnerId: macRunnerId,
    });
    const artWinMember = await createAgentMember(httpBase, cookie, {
      displayName: "FrostTD Win Agent",
      roleProfileId: devRoleId,
      agentId: "codex",
      projectIds: [artProjectId],
      preferredRunnerId: winRunnerId,
    });

    // Part A: Concurrent project:unity-editor across FrostTD and StarDrifter on SAME MacRunner
    const { body: unityArtTask } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${artProjectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "S2_UNITY_ART",
          description: "S2_UNITY_ART",
          taskType: "code",
          assigneeMemberId: artMacMember,
          creatorMemberId: producerMemberId,
        }),
      },
    );
    const { body: unityBubbleTask } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${bubbleProjectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "S2_UNITY_BUBBLE",
          description: "S2_UNITY_BUBBLE",
          taskType: "code",
          assigneeMemberId: bubbleMacMember,
          creatorMemberId: producerMemberId,
        }),
      },
    );

    await waitFor(async () => {
      if (
        !fs.existsSync(path.join(stateDir, "unity-art.json")) ||
        !fs.existsSync(path.join(stateDir, "unity-bubble.json"))
      ) {
        return false;
      }
      const { body: lockSnap } = await apiJson<{
        locks: Array<{
          scope: string;
          projectId: string | null;
          resourceName: string;
        }>;
      }>(httpBase, cookie, `/api/locks?runnerId=${encodeURIComponent(macRunnerId)}`);
      const projectUnityLocks = lockSnap.locks.filter(
        (l) => l.scope === "project" && l.resourceName === "unity-editor",
      );
      return (
        projectUnityLocks.some((l) => l.projectId === artProjectId) &&
        projectUnityLocks.some((l) => l.projectId === bubbleProjectId)
      );
    });

    const [artDuring, bubbleDuring] = await Promise.all([
      apiJson<{ task: { status: string }; runs: Array<{ status: string }> }>(
        httpBase,
        cookie,
        `/api/tasks/${unityArtTask.task.id}`,
      ),
      apiJson<{ task: { status: string }; runs: Array<{ status: string }> }>(
        httpBase,
        cookie,
        `/api/tasks/${unityBubbleTask.task.id}`,
      ),
    ]);
    expect(artDuring.body.task.status).toBe("in_progress");
    expect(artDuring.body.runs[0]!.status).toBe("running");
    expect(bubbleDuring.body.task.status).toBe("in_progress");
    expect(bubbleDuring.body.runs[0]!.status).toBe("running");

    fs.writeFileSync(path.join(stateDir, "release-unity-art.flag"), "1");
    fs.writeFileSync(path.join(stateDir, "release-unity-bubble.flag"), "1");
    await waitFor(async () => {
      const [a, b] = await Promise.all([
        apiJson<{ task: { status: string } }>(
          httpBase,
          cookie,
          `/api/tasks/${unityArtTask.task.id}`,
        ),
        apiJson<{ task: { status: string } }>(
          httpBase,
          cookie,
          `/api/tasks/${unityBubbleTask.task.id}`,
        ),
      ]);
      return a.body.task.status === "done" && b.body.task.status === "done";
    });

    // Part B: host:build-slot priority serialization (StarDrifter P50 queues first, FrostTD P80 jumps ahead)
    const { status: bhStatus, body: buildHolderTask } = await apiJson<{
      task: { id: string };
    }>(
      httpBase,
      cookie,
      `/api/projects/${bubbleProjectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "S2_BUILD_HOLDER",
          description: "S2_BUILD_HOLDER",
          taskType: "ops",
          assigneeMemberId: bubbleMacMember,
          creatorMemberId: producerMemberId,
        }),
      },
    );
    expect(bhStatus).toBe(201);
    await waitFor(async () => {
      if (!fs.existsSync(path.join(stateDir, "build-holder.json"))) {
        return false;
      }
      const { body: snap } = await apiJson<{
        locks: Array<{ scope: string; resourceName: string; holderTaskId: string }>;
      }>(httpBase, cookie, `/api/locks?runnerId=${encodeURIComponent(macRunnerId)}`);
      return snap.locks.some(
        (l) =>
          l.scope === "host" &&
          l.resourceName === "build-slot" &&
          l.holderTaskId === buildHolderTask.task.id,
      );
    });

    const { status: blStatus, body: buildLowTask } = await apiJson<{
      task: { id: string };
    }>(
      httpBase,
      cookie,
      `/api/projects/${bubbleProjectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "S2_BUILD_WAITER_LOW",
          description: "S2_BUILD_WAITER_LOW",
          taskType: "ops",
          assigneeMemberId: bubbleMacMember2,
          creatorMemberId: producerMemberId,
        }),
      },
    );
    expect(blStatus).toBe(201);
    await waitFor(async () => {
      if (!fs.existsSync(path.join(stateDir, "build-low-queued.json"))) {
        return false;
      }
      const { body } = await apiJson<{ runs: Array<{ status: string }> }>(
        httpBase,
        cookie,
        `/api/tasks/${buildLowTask.task.id}`,
      );
      return body.runs[0]?.status === "waiting_lock";
    });

    const { status: bhighStatus, body: buildHighTask } = await apiJson<{
      task: { id: string };
    }>(
      httpBase,
      cookie,
      `/api/projects/${artProjectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "S2_BUILD_WAITER_HIGH",
          description: "S2_BUILD_WAITER_HIGH",
          taskType: "ops",
          assigneeMemberId: artMacMember,
          creatorMemberId: producerMemberId,
        }),
      },
    );
    expect(bhighStatus).toBe(201);
    await waitFor(async () => {
      if (!fs.existsSync(path.join(stateDir, "build-high-queued.json"))) {
        return false;
      }
      const { body } = await apiJson<{ runs: Array<{ status: string }> }>(
        httpBase,
        cookie,
        `/api/tasks/${buildHighTask.task.id}`,
      );
      return body.runs[0]?.status === "waiting_lock";
    });

    const { body: queuedSnap } = await apiJson<{
      locks: Array<{ scope: string; resourceName: string }>;
      waitQueue: Array<{ projectId: string; taskId: string }>;
    }>(httpBase, cookie, `/api/locks?runnerId=${encodeURIComponent(macRunnerId)}`);
    expect(
      queuedSnap.locks.filter(
        (l) => l.scope === "host" && l.resourceName === "build-slot",
      ).length,
    ).toBe(1);
    expect(queuedSnap.waitQueue.length).toBe(2);
    expect(queuedSnap.waitQueue[0]!.taskId).toBe(buildHighTask.task.id);
    expect(queuedSnap.waitQueue[1]!.taskId).toBe(buildLowTask.task.id);

    // Release holder -> FrostTD P80 must acquire host:build-slot while StarDrifter P50 remains waiting_lock
    fs.writeFileSync(path.join(stateDir, "release-build-holder.flag"), "1");
    await waitFor(async () => {
      if (!fs.existsSync(path.join(stateDir, "build-high-running.json"))) {
        return false;
      }
      const { body } = await apiJson<{ task: { status: string } }>(
        httpBase,
        cookie,
        `/api/tasks/${buildHolderTask.task.id}`,
      );
      return body.task.status === "done";
    });

    const { body: lowWhileHighRuns } = await apiJson<{
      runs: Array<{ status: string }>;
    }>(httpBase, cookie, `/api/tasks/${buildLowTask.task.id}`);
    expect(lowWhileHighRuns.runs[0]!.status).toBe("waiting_lock");
    expect(fs.existsSync(path.join(stateDir, "build-low-running.json"))).toBe(
      false,
    );

    fs.writeFileSync(path.join(stateDir, "release-build-high.flag"), "1");
    await waitFor(async () => {
      if (!fs.existsSync(path.join(stateDir, "build-low-running.json"))) {
        return false;
      }
      const [hRes, lRes] = await Promise.all([
        apiJson<{ task: { status: string } }>(
          httpBase,
          cookie,
          `/api/tasks/${buildHighTask.task.id}`,
        ),
        apiJson<{ task: { status: string } }>(
          httpBase,
          cookie,
          `/api/tasks/${buildLowTask.task.id}`,
        ),
      ]);
      return hRes.body.task.status === "done" && lRes.body.task.status === "done";
    });

    const buildOrderLines = fs
      .readFileSync(path.join(stateDir, "build-order.log"), "utf8")
      .trim()
      .split("\n");
    expect(buildOrderLines).toEqual([
      "holder",
      "art_p80_granted",
      "bubble_p50_granted",
    ]);

    // Part C: Cross-machine studio/frost-tower handoff, dirty-tree guard, and git_worktree merge conflict
    const { body: winGitTask } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${artProjectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "S2_GIT_WIN_TASK",
          description: "S2_GIT_WIN_TASK",
          taskType: "code",
          workspaceMode: "shared_locked",
          assigneeMemberId: artWinMember,
          creatorMemberId: producerMemberId,
        }),
      },
    );
    await waitFor(async () => {
      if (!fs.existsSync(path.join(stateDir, "win-ready.flag"))) {
        return false;
      }
      const { body } = await apiJson<{ runs: Array<{ status: string }> }>(
        httpBase,
        cookie,
        `/api/tasks/${winGitTask.task.id}`,
      );
      return body.runs[0]?.status === "waiting_input";
    });

    server.wsHub.sendToRunner(winRunnerId, {
      type: "git.sync",
      requestId: "acc-prep-win",
      projectId: artProjectId,
      taskId: winGitTask.task.id,
      localPath: winClone,
      branchName: "studio/frost-tower",
      baseBranch: "main",
      gitRemote: "origin",
      action: "prepare_branch",
    });
    await waitFor(
      () => gitSync(winClone, ["branch", "--show-current"]) === "studio/frost-tower",
    );

    fs.mkdirSync(path.join(winClone, "Assets"), { recursive: true });
    fs.writeFileSync(
      path.join(winClone, "Assets", "FrostTower.cs"),
      "public class FrostTower {}\n",
      "utf8",
    );
    gitSync(winClone, ["add", "."]);
    gitSync(winClone, ["commit", "-m", "feat: add FrostTower.cs"]);
    const winHeadSha = gitSync(winClone, ["rev-parse", "HEAD"]);

    server.wsHub.sendToRunner(winRunnerId, {
      type: "git.sync",
      requestId: "acc-push-win",
      projectId: artProjectId,
      taskId: winGitTask.task.id,
      localPath: winClone,
      branchName: "studio/frost-tower",
      baseBranch: "main",
      gitRemote: "origin",
      action: "push",
    });
    await waitFor(async () => {
      let remoteSha = "";
      try {
        remoteSha = gitSync(bareRemote, [
          "rev-parse",
          "refs/heads/studio/frost-tower",
        ]);
      } catch {
        return false;
      }
      if (remoteSha !== winHeadSha) {
        return false;
      }
      const { body } = await apiJson<{
        runs: Array<{ headCommitSha: string | null }>;
      }>(httpBase, cookie, `/api/tasks/${winGitTask.task.id}`);
      return body.runs[0]?.headCommitSha === winHeadSha;
    });

    // Complete Win task so Mac downstream task gets baseCommitSha = winHeadSha
    await apiJson(httpBase, cookie, `/api/tasks/${winGitTask.task.id}/chat`, {
      method: "POST",
      body: JSON.stringify({ mode: "queue", messageMd: "Finish win task" }),
    });
    await waitFor(async () => {
      const { body } = await apiJson<{ task: { status: string } }>(
        httpBase,
        cookie,
        `/api/tasks/${winGitTask.task.id}`,
      );
      return body.task.status === "done";
    });

    const { body: macGitTask } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${artProjectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "S2_GIT_MAC_TASK",
          description: "S2_GIT_MAC_TASK",
          taskType: "code",
          workspaceMode: "shared_locked",
          dependsOnTaskIds: [winGitTask.task.id],
          assigneeMemberId: artMacMember,
          creatorMemberId: producerMemberId,
        }),
      },
    );
    await waitFor(async () => {
      if (!fs.existsSync(path.join(stateDir, "mac-ready.flag"))) {
        return false;
      }
      const { body } = await apiJson<{
        runs: Array<{ status: string; baseCommitSha: string | null }>;
      }>(httpBase, cookie, `/api/tasks/${macGitTask.task.id}`);
      return (
        body.runs[0]?.status === "waiting_input" &&
        body.runs[0]?.baseCommitSha === winHeadSha
      );
    });

    server.wsHub.sendToRunner(macRunnerId, {
      type: "git.sync",
      requestId: "acc-ff-mac",
      projectId: artProjectId,
      taskId: macGitTask.task.id,
      localPath: macClone,
      branchName: "studio/frost-tower",
      baseBranch: "main",
      gitRemote: "origin",
      action: "fetch_and_ff",
      targetCommitSha: winHeadSha,
    });
    await waitFor(
      () =>
        gitSync(macClone, ["branch", "--show-current"]) === "studio/frost-tower" &&
        gitSync(macClone, ["rev-parse", "HEAD"]) === winHeadSha &&
        fs.existsSync(path.join(macClone, "Assets", "FrostTower.cs")),
    );

    // Dirty-tree protection on macClone: uncommitted files must NOT be overwritten
    const dirtyReadmeContent = "# FrostTD\nUNCOMMITTED_DIRTY_KEEP_ME\n";
    fs.writeFileSync(path.join(macClone, "README.md"), dirtyReadmeContent, "utf8");
    fs.writeFileSync(
      path.join(macClone, "wip-notes.txt"),
      "producer local notes\n",
      "utf8",
    );

    server.wsHub.sendToRunner(macRunnerId, {
      type: "git.sync",
      requestId: "acc-dirty-mac",
      projectId: artProjectId,
      taskId: macGitTask.task.id,
      localPath: macClone,
      branchName: "studio/frost-tower",
      baseBranch: "main",
      gitRemote: "origin",
      action: "fetch_and_ff",
      targetCommitSha: winHeadSha,
    });
    await waitFor(async () => {
      const { body } = await apiJson<{
        task: { status: string };
        blockers: Array<{ category: string; status: string; detailMd: string }>;
      }>(httpBase, cookie, `/api/tasks/${macGitTask.task.id}`);
      return (
        body.task.status === "blocked" &&
        body.blockers.some(
          (b) =>
            b.status === "open" &&
            b.category === "tool_or_env_error" &&
            b.detailMd.includes("DIRTY_WORKTREE") &&
            b.detailMd.includes("README.md") &&
            b.detailMd.includes("wip-notes.txt"),
        )
      );
    });
    expect(fs.readFileSync(path.join(macClone, "README.md"), "utf8")).toBe(
      dirtyReadmeContent,
    );
    expect(fs.readFileSync(path.join(macClone, "wip-notes.txt"), "utf8")).toBe(
      "producer local notes\n",
    );

    // Parallel git_worktree conflict -> git merge --abort leaves clean tree + spec_conflict blocker
    const { body: wtTaskA } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${artProjectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "S2_WT_CONFLICT_A",
          description: "S2_WT_CONFLICT_A",
          taskType: "code",
          workspaceMode: "git_worktree",
          epicBranch: "studio/frost-tower",
          assigneeMemberId: artWinMember,
          creatorMemberId: producerMemberId,
        }),
      },
    );
    await waitFor(async () => {
      if (!fs.existsSync(path.join(stateDir, "wt-conflict-a.flag"))) {
        return false;
      }
      const { body } = await apiJson<{ task: { status: string } }>(
        httpBase,
        cookie,
        `/api/tasks/${wtTaskA.task.id}`,
      );
      return body.task.status === "done";
    });

    const { body: wtTaskB } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${artProjectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "S2_WT_CONFLICT_B",
          description: "S2_WT_CONFLICT_B",
          taskType: "code",
          workspaceMode: "git_worktree",
          epicBranch: "studio/frost-tower",
          assigneeMemberId: artWinMember,
          creatorMemberId: producerMemberId,
        }),
      },
    );
    await waitFor(async () => {
      if (!fs.existsSync(path.join(stateDir, "wt-conflict-b.flag"))) {
        return false;
      }
      const { body } = await apiJson<{ task: { status: string } }>(
        httpBase,
        cookie,
        `/api/tasks/${wtTaskB.task.id}`,
      );
      return body.task.status === "done";
    });

    const [wtADetail, wtBDetail] = await Promise.all([
      apiJson<{ runs: Array<{ branchName: string | null }> }>(
        httpBase,
        cookie,
        `/api/tasks/${wtTaskA.task.id}`,
      ),
      apiJson<{ runs: Array<{ branchName: string | null }> }>(
        httpBase,
        cookie,
        `/api/tasks/${wtTaskB.task.id}`,
      ),
    ]);
    const branchA = wtADetail.body.runs[0]!.branchName!;
    const branchB = wtBDetail.body.runs[0]!.branchName!;
    expect(branchA).toContain("studio/frost-tower");
    expect(branchB).toContain("studio/frost-tower");

    const { body: mergeHostTask } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${artProjectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "S2_GIT_MERGE_HOST",
          description: "S2_GIT_MERGE_HOST",
          taskType: "code",
          workspaceMode: "shared_locked",
          assigneeMemberId: artWinMember,
          creatorMemberId: producerMemberId,
        }),
      },
    );
    await waitFor(async () => {
      if (!fs.existsSync(path.join(stateDir, "merge-host-ready.flag"))) {
        return false;
      }
      const { body } = await apiJson<{ runs: Array<{ status: string }> }>(
        httpBase,
        cookie,
        `/api/tasks/${mergeHostTask.task.id}`,
      );
      return body.runs[0]?.status === "waiting_input";
    });

    server.wsHub.sendToRunner(winRunnerId, {
      type: "git.merge",
      requestId: "acc-merge-conflict",
      projectId: artProjectId,
      taskId: mergeHostTask.task.id,
      localPath: winClone,
      targetBranch: "studio/frost-tower",
      sourceBranches: [branchA, branchB],
    });
    await waitFor(async () => {
      const { body } = await apiJson<{
        task: { status: string };
        blockers: Array<{ category: string; status: string; detailMd: string }>;
      }>(httpBase, cookie, `/api/tasks/${mergeHostTask.task.id}`);
      return (
        body.task.status === "blocked" &&
        body.blockers.some(
          (b) =>
            b.status === "open" &&
            b.category === "spec_conflict" &&
            b.detailMd.includes("shared-config.json"),
        )
      );
    });

    expect(await getDirtyFiles(winClone)).toEqual([]);
    expect(fs.existsSync(path.join(winClone, ".git", "MERGE_HEAD"))).toBe(false);

    // Protected main branch remained completely untouched across remote + both clones
    expect(gitSync(bareRemote, ["rev-parse", "refs/heads/main"])).toBe(
      initialMainSha,
    );
    expect(gitSync(winClone, ["rev-parse", "refs/heads/main"])).toBe(
      initialMainSha,
    );
    expect(gitSync(macClone, ["rev-parse", "refs/heads/main"])).toBe(
      initialMainSha,
    );
  }, 60_000);

  it("Scenario 3: verifies DAG edges API, Cross-CLI (codex <-> opencode) ask/reply Turn-Yield collaboration, 3-round anti-loop spec_conflict escalation, and multi-project GET /api/chats", async () => {
    const { httpBase, cookie, producerMemberId } = await startRealServer();
    const alphaDir = makeTempDir("gs-acc-s3-alpha-");
    const betaDir = makeTempDir("gs-acc-s3-beta-");
    const stateDir = makeTempDir("gs-acc-s3-state-");
    const binDir = makeTempDir("gs-acc-s3-bin-");

    const fakeCodexS3 = writeExecutableScript(
      binDir,
      "fake-codex-s3",
      `
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const studioCli = ${JSON.stringify(studioCliDist)};
const stateDir = ${JSON.stringify(stateDir)};
const runId = process.env.STUDIO_RUN_ID;
const brief = fs.readFileSync(process.env.STUDIO_BRIEF_PATH, "utf8");
const taskHeading = brief.split("\\n")[0] || "";
const argv = process.argv.slice(2);
const isResume = argv[0] === "exec" && argv[1] === "resume";
const prompt = isResume ? (argv[3] || "") : argv[argv.length - 1] || "";

function callCli(toolName, args) {
  const out = execFileSync(
    process.execPath,
    [studioCli, toolName, "--json", JSON.stringify(args)],
    { encoding: "utf8", env: process.env },
  );
  return JSON.parse(out);
}

console.log(JSON.stringify({ type: "thread.started", thread_id: "codex-s3-" + runId.slice(0, 8) }));

if (taskHeading.includes("S3_CODEX_HELPER")) {
  if (prompt.includes("[STUDIO_QUESTION]")) {
    const m = /- Message ID:\\s*([^\\s]+)/.exec(prompt);
    if (!m) throw new Error("Missing Message ID in codex helper prompt: " + prompt);
    callCli("studio_reply_message", {
      messageId: m[1],
      replyMd: "Use fixed-point 3500 bps for Frost slow.",
    });
    fs.writeFileSync(path.join(stateDir, "codex-replied.flag"), m[1]);
    callCli("studio_complete_task", { summaryMd: "Codex helper answered OpenCode question" });
  } else {
    fs.writeFileSync(path.join(stateDir, "helper-ready.flag"), runId);
  }
  console.log(JSON.stringify({ type: "turn.completed" }));
  process.exit(0);
}

if (taskHeading.includes("S3_EPIC_DECOMPOSE")) {
  const meta = JSON.parse(fs.readFileSync(path.join(stateDir, "s3-meta.json"), "utf8"));
  const design = callCli("studio_create_subtask", {
    title: "S3_DESIGN_OPENCODE",
    description: "S3_DESIGN_OPENCODE",
    taskType: "design",
    assigneeMemberId: meta.opencodeMemberId,
  });
  const code = callCli("studio_create_subtask", {
    title: "S3_CODE_CODEX",
    description: "S3_CODE_CODEX",
    taskType: "code",
    assigneeMemberId: meta.codexMemberId,
    dependsOnTaskIds: [design.taskId],
  });
  const qa = callCli("studio_create_subtask", {
    title: "S3_QA_CODEX",
    description: "S3_QA_CODEX",
    taskType: "qa",
    assigneeMemberId: meta.qaCodexMemberId,
    dependsOnTaskIds: [code.taskId],
  });
  fs.writeFileSync(
    path.join(stateDir, "s3-dag-ids.json"),
    JSON.stringify({ designId: design.taskId, codeId: code.taskId, qaId: qa.taskId }),
  );
  callCli("studio_complete_task", {
    summaryMd: "Decomposed Epic into Design -> Code -> QA",
    handoffToChildren: true,
  });
  console.log(JSON.stringify({ type: "turn.completed" }));
  process.exit(0);
}

if (taskHeading.includes("S3_CODE_CODEX") || taskHeading.includes("S3_QA_CODEX") || taskHeading.includes("S3_BETA_TASK")) {
  callCli("studio_complete_task", { summaryMd: "Completed " + taskHeading });
  console.log(JSON.stringify({ type: "turn.completed" }));
  process.exit(0);
}

if (taskHeading.includes("S3_LOOP_ASKER")) {
  const meta = JSON.parse(fs.readFileSync(path.join(stateDir, "s3-loop-meta.json"), "utf8"));
  const roundPath = path.join(stateDir, "s3-loop-round.txt");
  const round = (fs.existsSync(roundPath) ? Number(fs.readFileSync(roundPath, "utf8")) : 0) + 1;
  fs.writeFileSync(roundPath, String(round));
  const res = callCli("studio_ask_member", {
    targetMemberId: meta.replierMemberId,
    targetTaskId: meta.replierTaskId,
    subject: "Frost Tower mana cost",
    questionMd: "Cross-CLI question round " + round,
    blocking: true,
    turnPairId: "cross-cli-loop-pair",
  });
  fs.appendFileSync(
    path.join(stateDir, "s3-loop-asker.log"),
    JSON.stringify({ round, res }) + "\\n",
  );
  console.log(JSON.stringify({ type: "turn.completed" }));
  process.exit(0);
}
      `,
    );

    const fakeOpencodeS3 = writeExecutableScript(
      binDir,
      "fake-opencode-s3",
      `
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const studioCli = ${JSON.stringify(studioCliDist)};
const stateDir = ${JSON.stringify(stateDir)};
const runId = process.env.STUDIO_RUN_ID;
const brief = fs.readFileSync(process.env.STUDIO_BRIEF_PATH, "utf8");
const taskHeading = brief.split("\\n")[0] || "";
const argv = process.argv.slice(2);
const isResume = argv.includes("--session");
const prompt = argv[argv.length - 1] || "";
const ocSessionId = "oc-s3-" + runId.slice(0, 8);

function callCli(toolName, args) {
  const out = execFileSync(
    process.execPath,
    [studioCli, toolName, "--json", JSON.stringify(args)],
    { encoding: "utf8", env: process.env },
  );
  return JSON.parse(out);
}

console.log(JSON.stringify({ type: "session.created", id: ocSessionId }));

if (taskHeading.includes("S3_DESIGN_OPENCODE")) {
  if (!isResume) {
    const meta = JSON.parse(fs.readFileSync(path.join(stateDir, "s3-meta.json"), "utf8"));
    const askRes = callCli("studio_ask_member", {
      targetMemberId: meta.codexMemberId,
      targetTaskId: meta.helperTaskId,
      subject: "Frost slow numeric contract",
      questionMd: "Should Frost slow use fixed-point bps or float?",
      blocking: true,
    });
    fs.writeFileSync(path.join(stateDir, "opencode-ask.json"), JSON.stringify({ askRes, argv }));
    console.log(JSON.stringify({ type: "text", text: "Waiting for Codex helper reply." }));
    console.log(JSON.stringify({ type: "turn_done" }));
    process.exit(0);
  } else {
    fs.writeFileSync(path.join(stateDir, "opencode-reply.json"), JSON.stringify({ argv, prompt }));
    callCli("studio_complete_task", { summaryMd: "Design finalized using Codex answer" });
    console.log(JSON.stringify({ type: "text", text: "Design completed." }));
    console.log(JSON.stringify({ type: "turn_done" }));
    process.exit(0);
  }
}

if (taskHeading.includes("S3_LOOP_REPLIER")) {
  if (prompt.includes("[STUDIO_QUESTION]")) {
    const m = /- Message ID:\\s*([^\\s]+)/.exec(prompt);
    if (!m) throw new Error("Missing Message ID in opencode loop prompt: " + prompt);
    callCli("studio_reply_message", {
      messageId: m[1],
      replyMd: "Disagree on mana cost from OpenCode.",
    });
  } else {
    fs.writeFileSync(path.join(stateDir, "loop-replier-ready.flag"), runId);
  }
  console.log(JSON.stringify({ type: "turn_done" }));
  process.exit(0);
}
      `,
    );

    const { body: alphaProj } = await apiJson<{ project: { id: string } }>(
      httpBase,
      cookie,
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({
          slug: "s3-alpha",
          name: "Alpha Project",
          engineType: "unity",
          priority: 70,
        }),
      },
    );
    const alphaId = alphaProj.project.id;

    const { body: betaProj } = await apiJson<{ project: { id: string } }>(
      httpBase,
      cookie,
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({
          slug: "s3-beta",
          name: "Beta Project",
          engineType: "unity",
          priority: 40,
        }),
      },
    );
    const betaId = betaProj.project.id;

    await createRunnerWithToken(httpBase, cookie, {
      name: "CrossCliRunner",
      cliPaths: { codex: fakeCodexS3, opencode: fakeOpencodeS3 },
      maxConcurrentRuns: 4,
      projects: [
        { projectId: alphaId, projectSlug: "s3-alpha", localPath: alphaDir },
        { projectId: betaId, projectSlug: "s3-beta", localPath: betaDir },
      ],
    });

    const { body: rolesBody } = await apiJson<{
      roles: Array<{ id: string; slug: string }>;
    }>(httpBase, cookie, "/api/roles");
    const techLeadId = rolesBody.roles.find((r) => r.slug === "tech-lead")!.id;
    const designRoleId = rolesBody.roles.find(
      (r) => r.slug === "design-specialist",
    )!.id;
    const devRoleId = rolesBody.roles.find((r) => r.slug === "client-dev")!.id;
    const qaRoleId = rolesBody.roles.find((r) => r.slug === "qa-lead")!.id;

    const leadCodexMember = await createAgentMember(httpBase, cookie, {
      displayName: "Lead Codex",
      roleProfileId: techLeadId,
      agentId: "codex",
      projectIds: [alphaId],
    });
    const codexMember = await createAgentMember(httpBase, cookie, {
      displayName: "Dev Codex",
      roleProfileId: devRoleId,
      agentId: "codex",
      projectIds: [alphaId, betaId],
    });
    const opencodeMember = await createAgentMember(httpBase, cookie, {
      displayName: "Design OpenCode",
      roleProfileId: designRoleId,
      agentId: "opencode",
      projectIds: [alphaId],
    });
    const qaCodexMember = await createAgentMember(httpBase, cookie, {
      displayName: "QA Codex",
      roleProfileId: qaRoleId,
      agentId: "codex",
      projectIds: [alphaId],
    });

    // 1. Start Codex helper waiting in waiting_input
    const { body: helperTask } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${alphaId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "S3_CODEX_HELPER",
          description: "S3_CODEX_HELPER",
          taskType: "code",
          assigneeMemberId: codexMember,
          creatorMemberId: producerMemberId,
        }),
      },
    );
    await waitFor(async () => {
      if (!fs.existsSync(path.join(stateDir, "helper-ready.flag"))) {
        return false;
      }
      const { body } = await apiJson<{ runs: Array<{ status: string }> }>(
        httpBase,
        cookie,
        `/api/tasks/${helperTask.task.id}`,
      );
      return body.runs[0]?.status === "waiting_input";
    });

    fs.writeFileSync(
      path.join(stateDir, "s3-meta.json"),
      JSON.stringify({
        codexMemberId: codexMember,
        opencodeMemberId: opencodeMember,
        qaCodexMemberId: qaCodexMember,
        helperTaskId: helperTask.task.id,
      }),
    );

    // 2. Create Epic -> creates Design (opencode) -> Code (codex) -> QA (codex) DAG + executes Cross-CLI Q&A
    const { body: epicTask } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${alphaId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "S3_EPIC_DECOMPOSE",
          description: "S3_EPIC_DECOMPOSE",
          taskType: "epic",
          assigneeMemberId: leadCodexMember,
          creatorMemberId: producerMemberId,
        }),
      },
    );

    await waitFor(async () => {
      if (!fs.existsSync(path.join(stateDir, "s3-dag-ids.json"))) {
        return false;
      }
      const { body: epicDetail } = await apiJson<{ task: { status: string } }>(
        httpBase,
        cookie,
        `/api/tasks/${epicTask.task.id}`,
      );
      return epicDetail.task.status === "done";
    });

    const dagIds = JSON.parse(
      fs.readFileSync(path.join(stateDir, "s3-dag-ids.json"), "utf8"),
    ) as { designId: string; codeId: string; qaId: string };

    // Verify OpenCode woke up via --session with Codex's answer
    expect(fs.existsSync(path.join(stateDir, "codex-replied.flag"))).toBe(true);
    const opencodeReply = JSON.parse(
      fs.readFileSync(path.join(stateDir, "opencode-reply.json"), "utf8"),
    ) as { argv: string[]; prompt: string };
    expect(opencodeReply.argv).toContain("--session");
    expect(opencodeReply.prompt).toContain("[STUDIO_REPLY]");
    expect(opencodeReply.prompt).toContain("Use fixed-point 3500 bps for Frost slow.");

    // Verify GET /api/projects/:id/dag returns real tasks & dependency edges
    const { status: dagStatus, body: dagBody } = await apiJson<{
      tasks: Array<{ id: string; parentTaskId: string | null; status: string }>;
      dependencies: Array<{
        taskId: string;
        dependsOnTaskId: string;
        condition: string;
      }>;
    }>(httpBase, cookie, `/api/projects/${alphaId}/dag`);
    expect(dagStatus).toBe(200);
    expect(dagBody.tasks.length).toBeGreaterThanOrEqual(4);
    expect(dagBody.tasks.find((t) => t.id === epicTask.task.id)?.status).toBe(
      "done",
    );
    expect(dagBody.tasks.find((t) => t.id === dagIds.designId)?.parentTaskId).toBe(
      epicTask.task.id,
    );
    expect(dagBody.dependencies).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          taskId: dagIds.codeId,
          dependsOnTaskId: dagIds.designId,
          condition: "done",
        }),
        expect.objectContaining({
          taskId: dagIds.qaId,
          dependsOnTaskId: dagIds.codeId,
          condition: "done",
        }),
      ]),
    );

    // 3. Create task in Beta Project + chat message -> verify GET /api/chats multi-project feed
    const { body: betaTask } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${betaId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "S3_BETA_TASK",
          description: "S3_BETA_TASK",
          taskType: "code",
          assigneeMemberId: codexMember,
          creatorMemberId: producerMemberId,
        }),
      },
    );
    await waitFor(async () => {
      const { body } = await apiJson<{ task: { status: string } }>(
        httpBase,
        cookie,
        `/api/tasks/${betaTask.task.id}`,
      );
      return body.task.status === "done";
    });
    await apiJson(httpBase, cookie, `/api/tasks/${betaTask.task.id}/chat`, {
      method: "POST",
      body: JSON.stringify({ mode: "queue", messageMd: "Beta review ping" }),
    });

    const { status: chatsStatus, body: chatsBody } = await apiJson<{
      chats: Array<{
        conversationId: string;
        project: { id: string; slug: string; name: string };
        task: { id: string; title: string; status: string };
        assignee: { id: string; agentId: string; roleSlug: string } | null;
        latestRun: {
          id: string;
          agentId: string;
          externalSessionId: string | null;
        } | null;
        lastMessage: { bodyMd: string; msgType: string } | null;
      }>;
    }>(httpBase, cookie, "/api/chats");
    expect(chatsStatus).toBe(200);
    const alphaDesignChat = chatsBody.chats.find(
      (c) => c.task.id === dagIds.designId,
    );
    const betaChat = chatsBody.chats.find((c) => c.task.id === betaTask.task.id);
    expect(alphaDesignChat).toBeDefined();
    expect(alphaDesignChat!.project.id).toBe(alphaId);
    expect(alphaDesignChat!.assignee?.agentId).toBe("opencode");
    expect(alphaDesignChat!.latestRun?.agentId).toBe("opencode");
    expect(alphaDesignChat!.latestRun?.externalSessionId).toMatch(/^oc-s3-/);
    expect(alphaDesignChat!.lastMessage?.bodyMd).toBeTruthy();

    const { body: designMsgs } = await apiJson<{
      items: Array<{ msgType: string; bodyMd: string }>;
    }>(
      httpBase,
      cookie,
      `/api/tasks/${dagIds.designId}/messages?kind=structured_thread`,
    );
    expect(
      designMsgs.items.some(
        (m) =>
          m.msgType === "reply" &&
          m.bodyMd.includes("Use fixed-point 3500 bps for Frost slow."),
      ),
    ).toBe(true);

    expect(betaChat).toBeDefined();
    expect(betaChat!.project.id).toBe(betaId);
    expect(betaChat!.lastMessage?.bodyMd).toBe("Beta review ping");

    const { body: betaOnlyChats } = await apiJson<{
      chats: Array<{ project: { id: string } }>;
    }>(httpBase, cookie, `/api/chats?projectId=${encodeURIComponent(betaId)}`);
    expect(betaOnlyChats.chats.length).toBe(1);
    expect(betaOnlyChats.chats[0]!.project.id).toBe(betaId);

    // 4. Cross-CLI 3-round anti-loop guard -> spec_conflict blocker
    const { body: loopReplier } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${alphaId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "S3_LOOP_REPLIER",
          description: "S3_LOOP_REPLIER",
          taskType: "design",
          assigneeMemberId: opencodeMember,
          creatorMemberId: producerMemberId,
        }),
      },
    );
    await waitFor(async () => {
      if (!fs.existsSync(path.join(stateDir, "loop-replier-ready.flag"))) {
        return false;
      }
      const { body } = await apiJson<{ runs: Array<{ status: string }> }>(
        httpBase,
        cookie,
        `/api/tasks/${loopReplier.task.id}`,
      );
      return body.runs[0]?.status === "waiting_input";
    });

    fs.writeFileSync(
      path.join(stateDir, "s3-loop-meta.json"),
      JSON.stringify({
        replierMemberId: opencodeMember,
        replierTaskId: loopReplier.task.id,
      }),
    );

    const { body: loopAsker } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${alphaId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "S3_LOOP_ASKER",
          description: "S3_LOOP_ASKER",
          taskType: "code",
          assigneeMemberId: codexMember,
          creatorMemberId: producerMemberId,
        }),
      },
    );

    const loopLogPath = path.join(stateDir, "s3-loop-asker.log");
    await waitFor(async () => {
      const { body } = await apiJson<{
        task: { status: string };
        blockers: Array<{ category: string; status: string }>;
      }>(httpBase, cookie, `/api/tasks/${loopAsker.task.id}`);
      if (
        body.task.status !== "blocked" ||
        !body.blockers.some(
          (b) => b.category === "spec_conflict" && b.status === "open",
        ) ||
        !fs.existsSync(loopLogPath)
      ) {
        return false;
      }
      const lines = fs
        .readFileSync(loopLogPath, "utf8")
        .trim()
        .split("\n")
        .filter(Boolean);
      if (lines.length < 4) {
        return false;
      }
      try {
        for (const l of lines) {
          JSON.parse(l);
        }
        return true;
      } catch {
        return false;
      }
    });

    const loopEntries = fs
      .readFileSync(loopLogPath, "utf8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map(
        (l) =>
          JSON.parse(l) as {
            round: number;
            res: { status: string; turnCount: number; blockerId?: string };
          },
      );
    expect(loopEntries.length).toBe(4);
    expect(loopEntries[0]!.res.status).toBe("dispatched");
    expect(loopEntries[1]!.res.status).toBe("dispatched");
    expect(loopEntries[2]!.res.status).toBe("dispatched");
    expect(loopEntries[3]!.res.status).toBe("escalated");
    expect(loopEntries[3]!.res.turnCount).toBe(4);
    expect(loopEntries[3]!.res.blockerId).toBeTruthy();
  }, 50_000);

  it("Scenario 4: streams PNG + html_bundle uploads, validates WebP ETag/304 & raw attachment & strict sandbox CSP, executes resume_task + changes_requested + complete_task gates, pins artifacts & rolls up Epic", async () => {
    const { httpBase, cookie, producerMemberId } = await startRealServer();
    const projectDir = makeTempDir("gs-acc-s4-proj-");
    const stagingDir = makeTempDir("gs-acc-s4-stage-");
    const stateDir = makeTempDir("gs-acc-s4-state-");
    const binDir = makeTempDir("gs-acc-s4-bin-");

    const pngPath = path.join(stagingDir, "frost-tower-ui.png");
    const pngBuffer = await sharp({
      create: {
        width: 32,
        height: 32,
        channels: 4,
        background: { r: 40, g: 180, b: 250, alpha: 1 },
      },
    })
      .png()
      .toBuffer();
    fs.writeFileSync(pngPath, pngBuffer);

    const htmlDir = path.join(stagingDir, "bbox-bundle");
    fs.mkdirSync(htmlDir, { recursive: true });
    fs.writeFileSync(
      path.join(htmlDir, "index.html"),
      `<!doctype html><html><head><link rel="stylesheet" href="style.css"></head><body><h1>BBox Review</h1><script src="app.js"></script></body></html>`,
      "utf8",
    );
    fs.writeFileSync(
      path.join(htmlDir, "style.css"),
      `body { background: #0f172a; color: #7fd8ff; }`,
      "utf8",
    );
    fs.writeFileSync(
      path.join(htmlDir, "app.js"),
      `window.__S4_BBOX_READY = true;`,
      "utf8",
    );

    const fakeCodexS4 = writeExecutableScript(
      binDir,
      "fake-codex-s4",
      `
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const studioCli = ${JSON.stringify(studioCliDist)};
const stateDir = ${JSON.stringify(stateDir)};
const pngPath = ${JSON.stringify(pngPath)};
const htmlDir = ${JSON.stringify(htmlDir)};
const brief = fs.readFileSync(process.env.STUDIO_BRIEF_PATH, "utf8");
const taskHeading = brief.split("\\n")[0] || "";
const argv = process.argv.slice(2);
const isResume = argv[0] === "exec" && argv[1] === "resume";
const prompt = isResume ? (argv[3] || "") : argv[argv.length - 1] || "";

function callCli(toolName, args) {
  const out = execFileSync(
    process.execPath,
    [studioCli, toolName, "--json", JSON.stringify(args)],
    { encoding: "utf8", env: process.env },
  );
  return JSON.parse(out);
}

if (taskHeading.includes("S4_EPIC_TASK")) {
  console.log(JSON.stringify({ type: "thread.started", thread_id: "sess-s4-epic" }));
  const meta = JSON.parse(fs.readFileSync(path.join(stateDir, "s4-meta.json"), "utf8"));
  const sub1 = callCli("studio_create_subtask", {
    title: "S4_UI_RESUME",
    description: "S4_UI_RESUME",
    taskType: "art",
    assigneeMemberId: meta.memberId,
  });
  const sub2 = callCli("studio_create_subtask", {
    title: "S4_BALANCE_COMPLETE",
    description: "S4_BALANCE_COMPLETE",
    taskType: "design",
    assigneeMemberId: meta.memberId,
    dependsOnTaskIds: [sub1.taskId],
  });
  fs.writeFileSync(
    path.join(stateDir, "s4-subtasks.json"),
    JSON.stringify({ sub1Id: sub1.taskId, sub2Id: sub2.taskId }),
  );
  callCli("studio_complete_task", {
    summaryMd: "Epic decomposed into UI and Balance subtasks",
    handoffToChildren: true,
  });
  console.log(JSON.stringify({ type: "turn.completed" }));
  process.exit(0);
}

if (taskHeading.includes("S4_UI_RESUME")) {
  console.log(JSON.stringify({ type: "thread.started", thread_id: "sess-s4-sub1" }));
  fs.appendFileSync(path.join(stateDir, "s4-sub1-invocations.log"), JSON.stringify(argv) + "\\n");
  if (!isResume) {
    const imgArt = callCli("studio_upload_artifact", {
      name: "frost-ui-png",
      kind: "image",
      localPath: pngPath,
      pin: false,
    });
    const htmlArt = callCli("studio_upload_artifact", {
      name: "frost-ui-bbox",
      kind: "html_bundle",
      localPath: htmlDir,
      entryFile: "index.html",
      pin: false,
    });
    fs.writeFileSync(path.join(stateDir, "s4-arts.json"), JSON.stringify({ imgArt, htmlArt }));
    callCli("studio_request_gate", {
      gateType: "art_style_review",
      onApprove: "resume_task",
      title: "Review Frost UI Preview",
      summaryMd: "Verify PNG & HTML BBox",
      artifactIds: [imgArt.artifactId, htmlArt.artifactId],
    });
    console.log(JSON.stringify({ type: "turn.completed" }));
    process.exit(0);
  } else {
    fs.writeFileSync(path.join(stateDir, "s4-sub1-resume.txt"), prompt);
    const saved = JSON.parse(fs.readFileSync(path.join(stateDir, "s4-arts.json"), "utf8"));
    callCli("studio_complete_task", {
      summaryMd: "UI finalized after resume_task approval",
      artifactIds: [saved.imgArt.artifactId, saved.htmlArt.artifactId],
    });
    console.log(JSON.stringify({ type: "turn.completed" }));
    process.exit(0);
  }
}

if (taskHeading.includes("S4_BALANCE_COMPLETE")) {
  console.log(JSON.stringify({ type: "thread.started", thread_id: "sess-s4-sub2" }));
  const countPath = path.join(stateDir, "s4-sub2-attempt.txt");
  const attempt = (fs.existsSync(countPath) ? Number(fs.readFileSync(countPath, "utf8")) : 0) + 1;
  fs.writeFileSync(countPath, String(attempt));

  if (attempt === 1) {
    const bal1 = callCli("studio_upload_artifact", {
      name: "frost-balance-v1",
      kind: "json",
      pin: false,
      metadata: { slowPct: 25 },
    });
    callCli("studio_request_gate", {
      gateType: "design_approval",
      onApprove: "complete_task",
      title: "Balance Draft v1",
      summaryMd: "Review frost slow 25%",
      artifactIds: [bal1.artifactId],
    });
    fs.writeFileSync(path.join(stateDir, "s4-sub2-attempt-1.json"), JSON.stringify({ bal1 }));
  } else {
    const ctx2 = callCli("studio_get_task_context", {
      includeParent: true,
      includeArtifacts: true,
    });
    fs.writeFileSync(
      path.join(stateDir, "s4-sub2-attempt-2-feedback.json"),
      JSON.stringify(ctx2.openFeedback),
    );
    const bal2 = callCli("studio_upload_artifact", {
      name: "frost-balance-v2",
      kind: "json",
      pin: false,
      metadata: { slowPct: 35 },
    });
    callCli("studio_request_gate", {
      gateType: "design_approval",
      onApprove: "complete_task",
      title: "Balance Draft v2",
      summaryMd: "Review frost slow 35%",
      artifactIds: [bal2.artifactId],
    });
    fs.writeFileSync(path.join(stateDir, "s4-sub2-attempt-2.json"), JSON.stringify({ bal2, argv }));
  }
  console.log(JSON.stringify({ type: "turn.completed" }));
  process.exit(0);
}
      `,
    );

    const { body: projBody } = await apiJson<{ project: { id: string } }>(
      httpBase,
      cookie,
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({
          slug: "frost-td-s4",
          name: "FrostTD S4",
          engineType: "unity",
        }),
      },
    );
    const projectId = projBody.project.id;

    await createRunnerWithToken(httpBase, cookie, {
      name: "S4Runner",
      cliPaths: { codex: fakeCodexS4 },
      projects: [
        { projectId, projectSlug: "frost-td-s4", localPath: projectDir },
      ],
    });

    const { body: rolesBody } = await apiJson<{
      roles: Array<{ id: string; slug: string }>;
    }>(httpBase, cookie, "/api/roles");
    const techLeadId = rolesBody.roles.find((r) => r.slug === "tech-lead")!.id;
    const uiRoleId = rolesBody.roles.find((r) => r.slug === "ui-artist")!.id;

    const leadMemberId = await createAgentMember(httpBase, cookie, {
      displayName: "S4 Codex Lead",
      roleProfileId: techLeadId,
      agentId: "codex",
      projectIds: [projectId],
    });
    const memberId = await createAgentMember(httpBase, cookie, {
      displayName: "S4 Codex Artist",
      roleProfileId: uiRoleId,
      agentId: "codex",
      projectIds: [projectId],
    });
    fs.writeFileSync(
      path.join(stateDir, "s4-meta.json"),
      JSON.stringify({ memberId }),
    );

    const { status: epicCreateStatus, body: epicBody } = await apiJson<{
      task: { id: string };
    }>(
      httpBase,
      cookie,
      `/api/projects/${projectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "S4_EPIC_TASK",
          description: "S4_EPIC_TASK",
          taskType: "epic",
          requireFinalGate: true,
          assigneeMemberId: leadMemberId,
          creatorMemberId: producerMemberId,
        }),
      },
    );
    expect(epicCreateStatus).toBe(201);
    const epicId = epicBody.task.id;

    await waitFor(() =>
      fs.existsSync(path.join(stateDir, "s4-subtasks.json")),
    );
    const { sub1Id, sub2Id } = JSON.parse(
      fs.readFileSync(path.join(stateDir, "s4-subtasks.json"), "utf8"),
    ) as { sub1Id: string; sub2Id: string };

    // Wait for Subtask 1 gate (onApprove: resume_task) & artifacts on disk
    let gate1Id = "";
    await waitFor(async () => {
      if (!fs.existsSync(path.join(stateDir, "s4-arts.json"))) {
        return false;
      }
      const { body: inbox } = await apiJson<{
        gates: Array<{ id: string; taskId: string; status: string }>;
      }>(httpBase, cookie, `/api/inbox?projectId=${encodeURIComponent(projectId)}`);
      const g = inbox.gates.find((item) => item.taskId === sub1Id);
      if (g) {
        gate1Id = g.id;
        return true;
      }
      return false;
    });

    const savedArts = JSON.parse(
      fs.readFileSync(path.join(stateDir, "s4-arts.json"), "utf8"),
    ) as {
      imgArt: { artifactId: string; thumbnailReady: boolean };
      htmlArt: { artifactId: string };
    };
    expect(savedArts.imgArt.thumbnailReady).toBe(true);

    // Verify WebP thumbnail + ETag + 304 If-None-Match
    const thumbRes = await fetch(
      `${httpBase}/api/artifacts/${savedArts.imgArt.artifactId}/thumbnail`,
      { headers: { cookie } },
    );
    expect(thumbRes.status).toBe(200);
    expect(thumbRes.headers.get("content-type")).toBe("image/webp");
    expect(thumbRes.headers.get("x-content-type-options")).toBe("nosniff");
    const etag = thumbRes.headers.get("etag");
    expect(etag).toBeTruthy();
    await thumbRes.arrayBuffer();

    const thumb304Res = await fetch(
      `${httpBase}/api/artifacts/${savedArts.imgArt.artifactId}/thumbnail`,
      {
        headers: {
          cookie,
          "if-none-match": etag!,
        },
      },
    );
    expect(thumb304Res.status).toBe(304);

    // Verify /api/artifacts/:id/raw enforces Content-Disposition: attachment + nosniff
    const rawRes = await fetch(
      `${httpBase}/api/artifacts/${savedArts.imgArt.artifactId}/raw`,
      { headers: { cookie } },
    );
    expect(rawRes.status).toBe(200);
    expect(rawRes.headers.get("content-disposition")).toMatch(/^attachment;/);
    expect(rawRes.headers.get("x-content-type-options")).toBe("nosniff");
    const downloadedPng = Buffer.from(await rawRes.arrayBuffer());
    expect(downloadedPng.equals(pngBuffer)).toBe(true);

    // Verify /sandbox/artifacts/:id/ trailing slash & sub-asset enforce strict CSP + zero Cookie
    const sandboxSlashRes = await fetch(
      `${httpBase}/sandbox/artifacts/${savedArts.htmlArt.artifactId}/`,
      { headers: { cookie } },
    );
    expect(sandboxSlashRes.status).toBe(200);
    expect(sandboxSlashRes.headers.get("set-cookie")).toBeNull();
    const sandboxCsp = sandboxSlashRes.headers.get("content-security-policy") ?? "";
    expect(sandboxCsp).toContain("default-src 'self'");
    expect(sandboxCsp).toContain("connect-src 'none'");
    expect(sandboxCsp).not.toContain("allow-same-origin");
    expect(await sandboxSlashRes.text()).toContain("BBox Review");

    const sandboxJsRes = await fetch(
      `${httpBase}/sandbox/artifacts/${savedArts.htmlArt.artifactId}/app.js`,
      { headers: { cookie } },
    );
    expect(sandboxJsRes.status).toBe(200);
    expect(sandboxJsRes.headers.get("set-cookie")).toBeNull();
    expect(await sandboxJsRes.text()).toContain("__S4_BBOX_READY");

    // Approve Subtask 1 resume_task gate -> wakes via run.message with externalSessionId -> studio_complete_task
    const { status: approve1Status, body: approve1Body } = await apiJson<{
      gate: { status: string };
      wakeRunId: string | null;
    }>(httpBase, cookie, `/api/gates/${gate1Id}/decide`, {
      method: "POST",
      body: JSON.stringify({
        decision: "approved",
        comment: "Approved S4 UI, add frost highlight",
        responsePayload: { highlightHex: "#7fd8ff" },
      }),
    });
    expect(approve1Status).toBe(200);
    expect(approve1Body.gate.status).toBe("approved");
    expect(approve1Body.wakeRunId).toBeTruthy();

    await waitFor(async () => {
      if (!fs.existsSync(path.join(stateDir, "s4-sub1-resume.txt"))) {
        return false;
      }
      const { body } = await apiJson<{ task: { status: string } }>(
        httpBase,
        cookie,
        `/api/tasks/${sub1Id}`,
      );
      return body.task.status === "done";
    });
    const sub1ResumePrompt = fs.readFileSync(
      path.join(stateDir, "s4-sub1-resume.txt"),
      "utf8",
    );
    expect(sub1ResumePrompt).toContain("Approved S4 UI, add frost highlight");
    expect(sub1ResumePrompt).toContain("#7fd8ff");
    const sub1Invocations = fs
      .readFileSync(path.join(stateDir, "s4-sub1-invocations.log"), "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as string[]);
    expect(sub1Invocations[1]!.slice(0, 3)).toEqual([
      "exec",
      "resume",
      "sess-s4-sub1",
    ]);

    const { body: sub1Done } = await apiJson<{
      artifacts: Array<{ id: string; pinned: boolean }>;
    }>(httpBase, cookie, `/api/tasks/${sub1Id}`);
    expect(sub1Done.artifacts.length).toBe(2);
    for (const art of sub1Done.artifacts) {
      expect(art.pinned).toBe(true);
    }

    // Subtask 2 unlocks automatically -> Attempt 1 gate -> changes_requested -> Attempt 2 complete_task gate
    let balGate1Id = "";
    await waitFor(async () => {
      if (!fs.existsSync(path.join(stateDir, "s4-sub2-attempt-1.json"))) {
        return false;
      }
      const { body: inbox } = await apiJson<{
        gates: Array<{ id: string; taskId: string }>;
      }>(httpBase, cookie, `/api/inbox?projectId=${encodeURIComponent(projectId)}`);
      const g = inbox.gates.find((item) => item.taskId === sub2Id);
      if (g) {
        balGate1Id = g.id;
        return true;
      }
      return false;
    });

    const { status: crStatus } = await apiJson(
      httpBase,
      cookie,
      `/api/gates/${balGate1Id}/decide`,
      {
        method: "POST",
        body: JSON.stringify({
          decision: "changes_requested",
          comment: "Increase frost slow to 35%",
        }),
      },
    );
    expect(crStatus).toBe(200);

    let balGate2Id = "";
    await waitFor(async () => {
      if (!fs.existsSync(path.join(stateDir, "s4-sub2-attempt-2.json"))) {
        return false;
      }
      const { body: inbox } = await apiJson<{
        gates: Array<{ id: string; taskId: string }>;
      }>(httpBase, cookie, `/api/inbox?projectId=${encodeURIComponent(projectId)}`);
      const g = inbox.gates.find(
        (item) => item.taskId === sub2Id && item.id !== balGate1Id,
      );
      if (g) {
        balGate2Id = g.id;
        return true;
      }
      return false;
    });
    const attempt2Info = JSON.parse(
      fs.readFileSync(path.join(stateDir, "s4-sub2-attempt-2.json"), "utf8"),
    ) as { argv: string[] };
    expect(attempt2Info.argv.slice(0, 3)).toEqual([
      "exec",
      "resume",
      "sess-s4-sub2",
    ]);
    const attempt2Feedback = JSON.parse(
      fs.readFileSync(
        path.join(stateDir, "s4-sub2-attempt-2-feedback.json"),
        "utf8",
      ),
    ) as Array<{
      source: string;
      status: string;
      responseComment: string | null;
    }>;
    expect(attempt2Feedback).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: "gate",
          status: "changes_requested",
          responseComment: "Increase frost slow to 35%",
        }),
      ]),
    );

    // Approve Subtask 2 complete_task gate -> Subtask 2 becomes done, artifact pinned, Epic rolls up to Final Gate
    const { status: approve2Status, body: approve2Body } = await apiJson<{
      gate: { status: string };
      task: { status: string };
      createdFinalGate: { id: string; taskId: string; status: string } | null;
    }>(httpBase, cookie, `/api/gates/${balGate2Id}/decide`, {
      method: "POST",
      body: JSON.stringify({
        decision: "approved",
        comment: "Balance 35% approved",
      }),
    });
    expect(approve2Status).toBe(200);
    expect(approve2Body.task.status).toBe("done");

    let epicFinalGateId = approve2Body.createdFinalGate?.id ?? "";
    await waitFor(async () => {
      const { body: inbox } = await apiJson<{
        gates: Array<{ id: string; taskId: string; gateType: string }>;
      }>(httpBase, cookie, `/api/inbox?projectId=${encodeURIComponent(projectId)}`);
      const finalG = inbox.gates.find((g) => g.taskId === epicId);
      if (finalG) {
        epicFinalGateId = finalG.id;
        return true;
      }
      return false;
    });

    const { body: sub2Detail } = await apiJson<{
      artifacts: Array<{ id: string; pinned: boolean }>;
    }>(httpBase, cookie, `/api/tasks/${sub2Id}`);
    expect(
      sub2Detail.artifacts.some((a) => a.pinned),
    ).toBe(true);

    // Approve Epic Final Gate -> Epic rolls up cleanly to done (progressPct: 100)
    const { status: epicApproveStatus } = await apiJson(
      httpBase,
      cookie,
      `/api/gates/${epicFinalGateId}/decide`,
      {
        method: "POST",
        body: JSON.stringify({
          decision: "approved",
          comment: "Ship Frost Tower Epic!",
        }),
      },
    );
    expect(epicApproveStatus).toBe(200);

    const { body: epicDone } = await apiJson<{
      task: { status: string; progressPct: number };
      gates: Array<{ status: string }>;
    }>(httpBase, cookie, `/api/tasks/${epicId}`);
    expect(epicDone.task.status).toBe("done");
    expect(epicDone.task.progressPct).toBe(100);
    expect(epicDone.gates.some((g) => g.status === "approved")).toBe(true);
  }, 50_000);

  it("Scenario 5: streams live transcript.delta over /ws/client, supports chat queue/interrupt (tree kill + session resume), <24h post-completion consultation resume, and OS process-tree cancel (403 bridge + lock release)", async () => {
    const { httpBase, wsBase, cookie, producerMemberId } =
      await startRealServer();
    const projectDir = makeTempDir("gs-acc-s5-proj-");
    const stateDir = makeTempDir("gs-acc-s5-state-");
    const binDir = makeTempDir("gs-acc-s5-bin-");

    // Verify unauthenticated /ws/client is rejected with 401
    await expect(openClientWs(wsBase, "")).rejects.toThrow(/401/);

    const fakeCodexS5 = writeExecutableScript(
      binDir,
      "fake-codex-s5",
      `
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const studioCli = ${JSON.stringify(studioCliDist)};
const stateDir = ${JSON.stringify(stateDir)};
const runId = process.env.STUDIO_RUN_ID;
const brief = fs.readFileSync(process.env.STUDIO_BRIEF_PATH, "utf8");
const argv = process.argv.slice(2);
const isResume = argv[0] === "exec" && argv[1] === "resume";
const prompt = isResume ? (argv[3] || "") : argv[argv.length - 1] || "";

function callCli(toolName, args) {
  const out = execFileSync(
    process.execPath,
    [studioCli, toolName, "--json", JSON.stringify(args)],
    { encoding: "utf8", env: process.env },
  );
  return JSON.parse(out);
}

console.log(JSON.stringify({ type: "thread.started", thread_id: "sess-s5-live" }));

// Branch 1: <24h post-completion consultation run reusing sess-s5-live
if (prompt.includes("Post-completion consultation question")) {
  fs.writeFileSync(
    path.join(stateDir, "s5-consult-meta.json"),
    JSON.stringify({ runId, pid: process.pid, argv, prompt }),
  );
  console.log(JSON.stringify({
    type: "item.completed",
    item: { type: "agent_message", delta: "Consultation answer from sess-s5-live" },
  }));
  console.log(JSON.stringify({ type: "turn.completed" }));
  process.exit(0);
}

// Branch 2: Task 1 streaming + queue + interrupt -> complete
if (brief.includes("S5_STREAM_AND_CHAT")) {
  const turnFile = path.join(stateDir, "s5-task1-turns.txt");
  const turnNo = (fs.existsSync(turnFile) ? Number(fs.readFileSync(turnFile, "utf8")) : 0) + 1;
  fs.writeFileSync(turnFile, String(turnNo));

  fs.writeFileSync(
    path.join(stateDir, "s5-turn-" + turnNo + "-meta.json"),
    JSON.stringify({ runId, pid: process.pid, argv, prompt }),
  );

  if (turnNo === 1) {
    console.log(JSON.stringify({ type: "reasoning", text: "Planning live delta stream" }));
    console.log(JSON.stringify({ type: "item.started", item: { type: "mcp_tool_call", tool: "studio_get_task_context", call_id: "c-live-1" } }));
    console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", delta: "Live chunk alpha" } }));

    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000);"], { stdio: "ignore" });
    fs.writeFileSync(path.join(stateDir, "s5-turn-1-child.pid"), String(child.pid));

    const timer = setInterval(() => {
      if (fs.existsSync(path.join(stateDir, "s5-release-turn-1.flag"))) {
        clearInterval(timer);
        try { child.kill("SIGTERM"); } catch {}
        console.log(JSON.stringify({ type: "turn.completed" }));
        process.exit(0);
      }
    }, 25);
  } else if (turnNo === 2) {
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000);"], { stdio: "ignore" });
    fs.writeFileSync(path.join(stateDir, "s5-turn-2-child.pid"), String(child.pid));
    setInterval(() => {}, 1000);
  } else {
    callCli("studio_complete_task", { summaryMd: "Completed after interrupt steering" });
    fs.writeFileSync(path.join(stateDir, "s5-turn-3-done.flag"), "done");
    console.log(JSON.stringify({ type: "turn.completed" }));
    process.exit(0);
  }
}

// Branch 3: Task 2 lock + descendant child for cancel test
if (brief.includes("S5_CANCEL_ME")) {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000);"], { stdio: "ignore" });
  fs.writeFileSync(path.join(stateDir, "s5-cancel-child.pid"), String(child.pid));
  fs.writeFileSync(
    path.join(stateDir, "s5-cancel-meta.json"),
    JSON.stringify({ runId, pid: process.pid }),
  );
  callCli("studio_acquire_lock", {
    scope: "project",
    resourceName: "unity-editor",
    inlineWaitSec: 0,
    reason: "cancel test lock",
  });
  fs.writeFileSync(path.join(stateDir, "s5-cancel-locked.flag"), "locked");
  setInterval(() => {}, 1000);
}
      `,
    );

    const { body: projBody } = await apiJson<{ project: { id: string } }>(
      httpBase,
      cookie,
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({
          slug: "s5-live-proj",
          name: "S5 Live Project",
          engineType: "unity",
        }),
      },
    );
    const projectId = projBody.project.id;

    const { agent: runner } = await createRunnerWithToken(httpBase, cookie, {
      name: "S5Runner",
      cliPaths: { codex: fakeCodexS5 },
      projects: [
        { projectId, projectSlug: "s5-live-proj", localPath: projectDir },
      ],
    });

    const { body: rolesBody } = await apiJson<{
      roles: Array<{ id: string; slug: string }>;
    }>(httpBase, cookie, "/api/roles");
    const devRoleId = rolesBody.roles.find((r) => r.slug === "client-dev")!.id;
    const memberId = await createAgentMember(httpBase, cookie, {
      displayName: "S5 Live Agent",
      roleProfileId: devRoleId,
      agentId: "codex",
      projectIds: [projectId],
    });

    // Connect authenticated /ws/client subscribed to projectId
    const clientWs = await openClientWs(wsBase, cookie, projectId);

    // 1. Start Task 1 -> verify real-time transcript.delta events stream BEFORE turn finishes
    const { body: task1Body } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${projectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "S5_STREAM_AND_CHAT",
          description: "S5_STREAM_AND_CHAT",
          taskType: "code",
          assigneeMemberId: memberId,
          creatorMemberId: producerMemberId,
        }),
      },
    );
    const task1Id = task1Body.task.id;

    await waitFor(() =>
      fs.existsSync(path.join(stateDir, "s5-turn-1-child.pid")),
    );
    const turn1Meta = JSON.parse(
      fs.readFileSync(path.join(stateDir, "s5-turn-1-meta.json"), "utf8"),
    ) as { runId: string; pid: number };
    const turn1ChildPid = Number(
      fs.readFileSync(path.join(stateDir, "s5-turn-1-child.pid"), "utf8"),
    );

    await clientWs.waitForEvent(
      (ev) =>
        ev.type === "transcript.delta" &&
        ev.taskId === task1Id &&
        ev.eventKind === "thinking_summary" &&
        ev.text === "Planning live delta stream",
    );
    await clientWs.waitForEvent(
      (ev) =>
        ev.type === "transcript.delta" &&
        ev.taskId === task1Id &&
        ev.eventKind === "tool_use" &&
        ev.toolName === "studio_get_task_context",
    );
    await clientWs.waitForEvent(
      (ev) =>
        ev.type === "transcript.delta" &&
        ev.taskId === task1Id &&
        ev.eventKind === "assistant_delta" &&
        ev.text === "Live chunk alpha",
    );

    const { body: liveTaskState } = await apiJson<{
      task: { status: string };
      runs: Array<{ status: string }>;
    }>(httpBase, cookie, `/api/tasks/${task1Id}`);
    expect(liveTaskState.task.status).toBe("in_progress");
    expect(liveTaskState.runs[0]!.status).toBe("running");

    // 2. Send queued chat (mode: 'queue') -> must NOT kill Turn 1
    const { status: queueStatus, body: queueBody } = await apiJson<{
      ok: boolean;
      delivered: boolean;
      mode: string;
    }>(httpBase, cookie, `/api/tasks/${task1Id}/chat`, {
      method: "POST",
      body: JSON.stringify({
        mode: "queue",
        messageMd: "Queued turn 2 guidance",
      }),
    });
    expect(queueStatus).toBe(200);
    expect(queueBody.ok).toBe(true);
    expect(queueBody.delivered).toBe(true);
    expect(queueBody.mode).toBe("queue");

    await new Promise((r) => setTimeout(r, 150));
    expect(isProcessAlive(turn1Meta.pid)).toBe(true);
    expect(isProcessAlive(turn1ChildPid)).toBe(true);
    expect(fs.existsSync(path.join(stateDir, "s5-turn-2-meta.json"))).toBe(
      false,
    );

    // Finish Turn 1 -> Turn 2 drains queue and spawns with grandchild PID
    fs.writeFileSync(path.join(stateDir, "s5-release-turn-1.flag"), "1");
    await waitFor(() =>
      fs.existsSync(path.join(stateDir, "s5-turn-2-child.pid")),
    );
    const turn2Meta = JSON.parse(
      fs.readFileSync(path.join(stateDir, "s5-turn-2-meta.json"), "utf8"),
    ) as { pid: number; argv: string[]; prompt: string };
    const turn2ChildPid = Number(
      fs.readFileSync(path.join(stateDir, "s5-turn-2-child.pid"), "utf8"),
    );
    expect(turn2Meta.argv.slice(0, 3)).toEqual([
      "exec",
      "resume",
      "sess-s5-live",
    ]);
    expect(turn2Meta.prompt).toContain("Queued turn 2 guidance");
    expect(isProcessAlive(turn2Meta.pid)).toBe(true);
    expect(isProcessAlive(turn2ChildPid)).toBe(true);

    // 3. Send interrupt chat (mode: 'interrupt') -> hard-kills Turn 2 tree (incl grandchild) and completes Turn 3
    const { status: intStatus, body: intBody } = await apiJson<{
      ok: boolean;
      delivered: boolean;
      mode: string;
    }>(httpBase, cookie, `/api/tasks/${task1Id}/chat`, {
      method: "POST",
      body: JSON.stringify({
        mode: "interrupt",
        messageMd: "Interrupt and finish task1",
      }),
    });
    expect(intStatus).toBe(200);
    expect(intBody.ok).toBe(true);
    expect(intBody.delivered).toBe(true);
    expect(intBody.mode).toBe("interrupt");

    await waitFor(
      () => !isProcessAlive(turn2Meta.pid) && !isProcessAlive(turn2ChildPid),
    );
    await waitFor(async () => {
      if (!fs.existsSync(path.join(stateDir, "s5-turn-3-done.flag"))) {
        return false;
      }
      const { body } = await apiJson<{ task: { status: string } }>(
        httpBase,
        cookie,
        `/api/tasks/${task1Id}`,
      );
      return body.task.status === "done";
    });
    const turn3Meta = JSON.parse(
      fs.readFileSync(path.join(stateDir, "s5-turn-3-meta.json"), "utf8"),
    ) as { argv: string[]; prompt: string };
    expect(turn3Meta.argv.slice(0, 3)).toEqual([
      "exec",
      "resume",
      "sess-s5-live",
    ]);
    expect(turn3Meta.prompt).toContain("Interrupt and finish task1");

    // 4. <24h post-completion follow-up chat -> spawns consultation run reusing externalSessionId
    await waitFor(() => runner.getActiveRunIds().length === 0);
    const wsFromIdx = clientWs.events.length;

    const { status: followStatus, body: followBody } = await apiJson<{
      ok: boolean;
      delivered: boolean;
      queuedOffline: boolean;
      runId: string | null;
    }>(httpBase, cookie, `/api/tasks/${task1Id}/chat`, {
      method: "POST",
      body: JSON.stringify({
        mode: "queue",
        messageMd: "Post-completion consultation question",
      }),
    });
    expect(followStatus).toBe(200);
    expect(followBody.ok).toBe(true);
    expect(followBody.delivered).toBe(true);
    expect(followBody.queuedOffline).toBe(false);
    expect(followBody.runId).toBeTruthy();

    await waitFor(async () => {
      if (!fs.existsSync(path.join(stateDir, "s5-consult-meta.json"))) {
        return false;
      }
      const { body } = await apiJson<{
        task: { status: string; activeRunId: string | null };
        runs: Array<{
          id: string;
          runKind: string;
          externalSessionId: string | null;
        }>;
      }>(httpBase, cookie, `/api/tasks/${task1Id}`);
      return (
        body.task.status === "done" &&
        body.task.activeRunId === null &&
        body.runs.some(
          (r) =>
            r.id === followBody.runId &&
            r.runKind === "consultation" &&
            r.externalSessionId === "sess-s5-live",
        )
      );
    });

    const consultMeta = JSON.parse(
      fs.readFileSync(path.join(stateDir, "s5-consult-meta.json"), "utf8"),
    ) as { runId: string; argv: string[]; prompt: string };
    expect(consultMeta.runId).toBe(followBody.runId);
    expect(consultMeta.argv.slice(0, 3)).toEqual([
      "exec",
      "resume",
      "sess-s5-live",
    ]);
    expect(consultMeta.prompt).toContain("Post-completion consultation question");

    await clientWs.waitForEvent(
      (ev) =>
        ev.type === "transcript.delta" &&
        ev.runId === followBody.runId &&
        ev.eventKind === "assistant_delta" &&
        ev.text === "Consultation answer from sess-s5-live",
      15_000,
      wsFromIdx,
    );

    // 5. Task cancel: kills OS process tree, revokes LoopbackBridge (403), releases locks
    await waitFor(async () => {
      const { body } = await apiJson<{
        runs: Array<{ id: string; status: string }>;
      }>(httpBase, cookie, `/api/tasks/${task1Id}`);
      return (
        body.runs.find((r) => r.id === followBody.runId)?.status ===
        "waiting_input"
      );
    });
    const { body: task2Body } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${projectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "S5_CANCEL_ME",
          description: "S5_CANCEL_ME",
          taskType: "code",
          assigneeMemberId: memberId,
          creatorMemberId: producerMemberId,
        }),
      },
    );
    const task2Id = task2Body.task.id;

    await waitFor(async () => {
      if (!fs.existsSync(path.join(stateDir, "s5-cancel-locked.flag"))) {
        return false;
      }
      const { body: lockSnap } = await apiJson<{
        locks: Array<{ holderTaskId: string }>;
      }>(httpBase, cookie, "/api/locks");
      return lockSnap.locks.some((l) => l.holderTaskId === task2Id);
    });

    const cancelMeta = JSON.parse(
      fs.readFileSync(path.join(stateDir, "s5-cancel-meta.json"), "utf8"),
    ) as { runId: string; pid: number };
    const cancelChildPid = Number(
      fs.readFileSync(path.join(stateDir, "s5-cancel-child.pid"), "utf8"),
    );
    expect(isProcessAlive(cancelMeta.pid)).toBe(true);
    expect(isProcessAlive(cancelChildPid)).toBe(true);

    const { status: cancelStatus, body: cancelBody } = await apiJson<{
      task: { status: string };
    }>(httpBase, cookie, `/api/tasks/${task2Id}/cancel`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    expect(cancelStatus).toBe(200);
    expect(cancelBody.task.status).toBe("cancelled");

    await waitFor(
      () => !isProcessAlive(cancelMeta.pid) && !isProcessAlive(cancelChildPid),
    );

    const bridgeRes = await fetch(`${runner.getBridgeUrl()}/mcp/invoke`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        toolName: "studio_get_task_context",
        runId: cancelMeta.runId,
        args: {},
      }),
    });
    expect(bridgeRes.status).toBe(403);

    const { body: locksAfterCancel } = await apiJson<{
      locks: Array<{ holderRunId: string }>;
    }>(httpBase, cookie, "/api/locks");
    expect(locksAfterCancel.locks.length).toBe(0);
  }, 50_000);
});
