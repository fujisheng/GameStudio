import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { WebSocketServer } from "ws";
import type {
  RunnerToServerMessage,
  ServerToRunnerMessage,
} from "@gamestudio/protocol";
import {
  buildServer,
  loadServerConfig,
  type BuiltServer,
} from "@gamestudio/server";
import {
  RunnerAgent,
  createDefaultRunnerConfig,
  isProcessAlive,
  runRunnerCli,
  startLocalStudioUp,
} from "../src/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../..");
const studioCliDist = path.join(repoRoot, "packages/studio-mcp/dist/cli.js");
const studioMcpDist = path.join(
  repoRoot,
  "packages/studio-mcp/dist/mcp-server.js",
);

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
  timeoutMs = 15000,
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

async function startRealServer(): Promise<{
  server: BuiltServer;
  httpBase: string;
  cookie: string;
  producerMemberId: string;
  dataDir: string;
}> {
  const dataDir = makeTempDir("gamestudio-e2e-srv-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: "e2e-secret-password",
    STUDIO_TOKEN_SECRET: "e2e-hmac-secret-0123456789abcdef0123456789",
    STUDIO_TRANSCRIPT_FLUSH_MS: "100",
  });

  const server = await buildServer(config);
  const address = await server.app.listen({ port: 0, host: "127.0.0.1" });
  const httpBase = address.replace("0.0.0.0", "127.0.0.1");

  cleanups.push(async () => {
    await server.close();
  });

  const loginRes = await fetch(`${httpBase}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      username: "admin",
      password: "e2e-secret-password",
    }),
  });
  expect(loginRes.status).toBe(200);
  const setCookie = loginRes.headers.get("set-cookie");
  if (!setCookie) {
    throw new Error("Missing Set-Cookie header");
  }
  const cookie = setCookie.split(";")[0]!;
  const loginBody = (await loginRes.json()) as { producerMemberId: string };

  return {
    server,
    httpBase,
    cookie,
    producerMemberId: loginBody.producerMemberId,
    dataDir,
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
    }>;
    heartbeatIntervalMs?: number;
  },
): Promise<RunnerAgent> {
  const artifactsRoot = makeTempDir("gamestudio-e2e-art-");
  const cacheRoot = makeTempDir("gamestudio-e2e-cache-");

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
    artifactsRoot,
    cacheRoot,
    minFreeDiskBytes: 0,
    projects: options.projects.map((p) => ({
      projectId: p.projectId,
      projectSlug: p.projectSlug,
      localPath: p.localPath,
      repoKind: p.repoKind ?? "folder",
      locks: ["unity-editor"],
    })),
  });

  const agent = new RunnerAgent({
    config: runnerConfig,
    heartbeatIntervalMs: options.heartbeatIntervalMs ?? 500,
    cleanupIntervalMs: 60_000,
  });
  cleanups.push(async () => {
    await agent.stop();
  });

  await agent.start();
  await agent.waitForRegistered(10_000);
  return agent;
}

beforeAll(() => {
  if (!fs.existsSync(studioCliDist) || !fs.existsSync(studioMcpDist)) {
    execFileSync(
      "npx",
      ["tsc", "-b", "packages/protocol", "packages/studio-mcp"],
      {
        cwd: repoRoot,
        stdio: "pipe",
      },
    );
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

describe("Runner E2E Suite (Real Server + RunnerAgent + LoopbackBridge + studio-mcp/cli)", () => {
  it("completes full workflow: register -> run.start -> studio-mcp/cli -> artifacts + gate approval -> resume -> done + sandbox CSP", async () => {
    const { httpBase, cookie, producerMemberId } = await startRealServer();
    const projectDir = makeTempDir("gamestudio-e2e-proj-");
    const assetStagingDir = makeTempDir("gamestudio-e2e-staging-");
    const stateDir = makeTempDir("gamestudio-e2e-state-");
    const binDir = makeTempDir("gamestudio-e2e-bin-");

    // Create real PNG image and multi-file html_bundle
    const pngPath = path.join(assetStagingDir, "frost-tower.png");
    const pngBuf = await sharp({
      create: {
        width: 24,
        height: 24,
        channels: 4,
        background: { r: 60, g: 170, b: 255, alpha: 1 },
      },
    })
      .png()
      .toBuffer();
    fs.writeFileSync(pngPath, pngBuf);

    const htmlDir = path.join(assetStagingDir, "bbox-bundle");
    fs.mkdirSync(htmlDir, { recursive: true });
    fs.writeFileSync(
      path.join(htmlDir, "index.html"),
      `<!doctype html><html><head><link rel="stylesheet" href="style.css"></head><body><h1>BBox Review</h1><script src="app.js"></script></body></html>`,
      "utf8",
    );
    fs.writeFileSync(
      path.join(htmlDir, "style.css"),
      `body { background: #101828; color: #7fd8ff; }`,
      "utf8",
    );
    fs.writeFileSync(
      path.join(htmlDir, "app.js"),
      `window.__BBOX_READY = true;`,
      "utf8",
    );

    const fakeCodexBin = writeExecutableScript(
      binDir,
      "fake-codex",
      `
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const studioCli = ${JSON.stringify(studioCliDist)};
const studioMcp = ${JSON.stringify(studioMcpDist)};
const pngFile = ${JSON.stringify(pngPath)};
const htmlBundleDir = ${JSON.stringify(htmlDir)};
const stateDir = ${JSON.stringify(stateDir)};

const runId = process.env.STUDIO_RUN_ID;
const bridgeUrl = process.env.STUDIO_BRIDGE_URL;
const skillsDir = process.env.STUDIO_SKILLS_DIR;
const briefPath = process.env.STUDIO_BRIEF_PATH;

if (!runId || !bridgeUrl || !skillsDir || !briefPath) {
  throw new Error("Missing required STUDIO_* sandbox env vars");
}
if (process.env.STUDIO_TASK_TOKEN || process.env.TASK_TOKEN) {
  throw new Error("SECURITY VIOLATION: taskToken leaked into child env");
}
const sandboxDir = path.dirname(briefPath);
const briefContent = fs.readFileSync(briefPath, "utf8");
const mcpConfigContent = fs.readFileSync(path.join(sandboxDir, "mcp-config.json"), "utf8");
if (briefContent.includes("eyJ") || mcpConfigContent.includes("taskToken")) {
  throw new Error("SECURITY VIOLATION: taskToken leaked into sandbox files");
}

function callCli(toolName, args) {
  const out = execFileSync(
    process.execPath,
    [studioCli, toolName, "--json", JSON.stringify(args)],
    { encoding: "utf8", env: process.env },
  );
  return JSON.parse(out);
}

async function callMcpGetContext() {
  return await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [studioMcp], {
      env: process.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const responses = new Map();
    child.stderr.on("data", (d) => { stderr += d.toString("utf8"); });
    child.stdout.on("data", (d) => {
      stdout += d.toString("utf8");
      const lines = stdout.split("\\n");
      stdout = lines.pop() || "";
      for (const line of lines) {
        if (!line.trim()) continue;
        const msg = JSON.parse(line);
        if (msg.id !== undefined) {
          responses.set(msg.id, msg);
        }
      }
      if (responses.has(2)) {
        child.stdin.end();
        const res2 = responses.get(2);
        if (res2.error) {
          reject(new Error(res2.error.message));
        } else {
          const text = res2.result.content[0].text;
          resolve(JSON.parse(text));
        }
      }
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (!responses.has(2)) {
        reject(new Error("studio-mcp exited early (" + code + "): " + stderr));
      }
    });
    child.stdin.write(JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "fake-codex", version: "1.0.0" } },
    }) + "\\n");
    child.stdin.write(JSON.stringify({
      jsonrpc: "2.0",
      method: "notifications/initialized",
    }) + "\\n");
    child.stdin.write(JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "studio_get_task_context", arguments: { includeParent: true, includeArtifacts: true } },
    }) + "\\n");
  });
}

(async () => {
  const argv = process.argv.slice(2);
  fs.appendFileSync(path.join(stateDir, "invocations.log"), JSON.stringify(argv) + "\\n");
  const isResume = argv[0] === "exec" && argv[1] === "resume";

  console.log(JSON.stringify({ type: "thread.started", thread_id: "sess-e2e-ui-1" }));

  if (!isResume) {
    const skillFiles = fs.readdirSync(skillsDir);
    fs.writeFileSync(path.join(stateDir, "skills.json"), JSON.stringify(skillFiles));

    console.log(JSON.stringify({ type: "tool_use", tool: "studio_get_task_context", call_id: "c1" }));
    const ctx = await callMcpGetContext();
    fs.writeFileSync(path.join(stateDir, "ctx.json"), JSON.stringify(ctx));

    callCli("studio_update_progress", {
      progressPct: 45,
      summary: "Uploaded UI draft and bbox bundle",
      phase: "art_review",
    });

    const imgArt = callCli("studio_upload_artifact", {
      name: "frost-tower-ui",
      kind: "image",
      localPath: pngFile,
      pin: false,
    });
    const htmlArt = callCli("studio_upload_artifact", {
      name: "bbox-review",
      kind: "html_bundle",
      localPath: htmlBundleDir,
      entryFile: "index.html",
      pin: false,
    });
    fs.writeFileSync(path.join(stateDir, "artifacts.json"), JSON.stringify({ imgArt, htmlArt }));

    callCli("studio_request_gate", {
      gateType: "art_style_review",
      onApprove: "resume_task",
      title: "Review Frost Tower UI",
      summaryMd: "Check PNG & BBox HTML",
      artifactIds: [imgArt.artifactId, htmlArt.artifactId],
    });

    console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "Waiting for gate approval." } }));
    console.log(JSON.stringify({ type: "turn.completed" }));
    process.exit(0);
  } else {
    const promptText = argv[3] || "";
    fs.writeFileSync(path.join(stateDir, "resume-prompt.txt"), promptText);
    const savedArts = JSON.parse(fs.readFileSync(path.join(stateDir, "artifacts.json"), "utf8"));
    callCli("studio_complete_task", {
      summaryMd: "Applied gate feedback and completed Frost Tower UI",
      artifactIds: [savedArts.imgArt.artifactId, savedArts.htmlArt.artifactId],
    });
    console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "Task finalized." } }));
    console.log(JSON.stringify({ type: "turn.completed" }));
    process.exit(0);
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
      `,
    );

    // Create project, skill, role/member
    const { body: projBody } = await apiJson<{ project: { id: string; slug: string } }>(
      httpBase,
      cookie,
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({
          slug: "frost-td-e2e",
          name: "FrostTD E2E",
          engineType: "unity",
          priority: 80,
        }),
      },
    );
    const projectId = projBody.project.id;

    const { body: skillBody } = await apiJson<{ skill: { id: string } }>(
      httpBase,
      cookie,
      "/api/skills",
      {
        method: "POST",
        body: JSON.stringify({
          slug: "ui-art-guide",
          name: "UI Art Guide",
          scope: "studio",
          contentMd: "# UI Art Guidelines\nUse cool cyan rim light.",
        }),
      },
    );

    const { body: roleBody } = await apiJson<{ role: { id: string } }>(
      httpBase,
      cookie,
      "/api/roles",
      {
        method: "POST",
        body: JSON.stringify({
          slug: "e2e-ui-artist",
          name: "E2E UI Artist",
          department: "art",
          tier: "specialist",
          systemPrompt: "Create UI art and request style gate.",
          skillIds: [skillBody.skill.id],
          defaultAgentId: "codex",
          defaultWorkspaceMode: "shared_locked",
        }),
      },
    );

    const { body: memberBody } = await apiJson<{ member: { id: string } }>(
      httpBase,
      cookie,
      "/api/members",
      {
        method: "POST",
        body: JSON.stringify({
          kind: "agent",
          displayName: "UI Codex Agent",
          roleProfileId: roleBody.role.id,
        }),
      },
    );
    await apiJson(httpBase, cookie, `/api/projects/${projectId}/members`, {
      method: "PUT",
      body: JSON.stringify({ memberId: memberBody.member.id, enabled: true }),
    });

    await createRunnerWithToken(httpBase, cookie, {
      name: "E2E-Mac-Runner",
      cliPaths: { codex: fakeCodexBin },
      projects: [{ projectId, projectSlug: "frost-td-e2e", localPath: projectDir }],
    });

    // Verify runner registered online
    const { body: runnersList } = await apiJson<{
      runners: Array<{ id: string; status: string; installedAgents: string[] }>;
    }>(httpBase, cookie, "/api/runners");
    expect(runnersList.runners.length).toBe(1);
    expect(runnersList.runners[0]!.status).toBe("online");
    expect(runnersList.runners[0]!.installedAgents).toContain("codex");

    // Create task -> automatically dispatched to RunnerAgent
    const { status: taskStatus, body: taskCreateBody } = await apiJson<{
      task: { id: string };
    }>(httpBase, cookie, `/api/projects/${projectId}/tasks`, {
      method: "POST",
      body: JSON.stringify({
        title: "Build Frost Tower UI",
        description: "Render UI icon and interactive bbox preview",
        taskType: "art",
        assigneeMemberId: memberBody.member.id,
        creatorMemberId: producerMemberId,
      }),
    });
    expect(taskStatus).toBe(201);
    const taskId = taskCreateBody.task.id;

    // Wait for gate in inbox & task in_review
    let pendingGateId = "";
    await waitFor(async () => {
      const { body: inbox } = await apiJson<{
        gates: Array<{ id: string; taskId: string; status: string }>;
      }>(httpBase, cookie, `/api/inbox?projectId=${encodeURIComponent(projectId)}`);
      const g = inbox.gates.find((item) => item.taskId === taskId);
      if (g) {
        pendingGateId = g.id;
        return true;
      }
      return false;
    });

    const { body: midTask } = await apiJson<{
      task: { status: string; progressPct: number };
      runs: Array<{ status: string; externalSessionId: string | null }>;
    }>(httpBase, cookie, `/api/tasks/${taskId}`);
    expect(midTask.task.status).toBe("in_review");
    expect(midTask.task.progressPct).toBe(45);
    expect(midTask.runs[0]!.status).toBe("paused_gate");
    expect(midTask.runs[0]!.externalSessionId).toBe("sess-e2e-ui-1");

    // Verify materialized skill and task context
    const materializedSkills = JSON.parse(
      fs.readFileSync(path.join(stateDir, "skills.json"), "utf8"),
    ) as string[];
    expect(materializedSkills).toContain("ui-art-guide");

    const savedArts = JSON.parse(
      fs.readFileSync(path.join(stateDir, "artifacts.json"), "utf8"),
    ) as {
      imgArt: { artifactId: string; thumbnailReady: boolean };
      htmlArt: { artifactId: string };
    };
    expect(savedArts.imgArt.thumbnailReady).toBe(true);

    // Verify WebP thumbnail endpoint
    const thumbRes = await fetch(
      `${httpBase}/api/artifacts/${savedArts.imgArt.artifactId}/thumbnail`,
      { headers: { cookie } },
    );
    expect(thumbRes.status).toBe(200);
    expect(thumbRes.headers.get("content-type")).toBe("image/webp");

    // Verify sandbox HTML isolation (CSP header + zero cookie)
    const sandboxRes = await fetch(
      `${httpBase}/sandbox/artifacts/${savedArts.htmlArt.artifactId}`,
      { headers: { cookie } },
    );
    expect(sandboxRes.status).toBe(200);
    expect(sandboxRes.headers.get("set-cookie")).toBeNull();
    const csp = sandboxRes.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("connect-src 'none'");
    expect(await sandboxRes.text()).toContain("BBox Review");

    const sandboxAssetRes = await fetch(
      `${httpBase}/sandbox/artifacts/${savedArts.htmlArt.artifactId}/app.js`,
      { headers: { cookie } },
    );
    expect(sandboxAssetRes.status).toBe(200);
    expect(await sandboxAssetRes.text()).toContain("__BBOX_READY");

    // Approve gate -> Runner wakes agent via run.message with externalSessionId -> completes task
    const { status: decideStatus, body: decideBody } = await apiJson<{
      gate: { status: string };
      wakeRunId: string | null;
    }>(httpBase, cookie, `/api/gates/${pendingGateId}/decide`, {
      method: "POST",
      body: JSON.stringify({
        decision: "approved",
        comment: "Approved with icy rim highlight",
        responsePayload: { rimHex: "#7fd8ff" },
      }),
    });
    expect(decideStatus).toBe(200);
    expect(decideBody.gate.status).toBe("approved");
    expect(decideBody.wakeRunId).toBeTruthy();

    await waitFor(async () => {
      const { body } = await apiJson<{ task: { status: string } }>(
        httpBase,
        cookie,
        `/api/tasks/${taskId}`,
      );
      return body.task.status === "done";
    });

    const { body: doneDetail } = await apiJson<{
      task: { status: string; progressPct: number };
      runs: Array<{ status: string }>;
      artifacts: Array<{ id: string; pinned: boolean }>;
    }>(httpBase, cookie, `/api/tasks/${taskId}`);
    expect(doneDetail.task.status).toBe("done");
    expect(doneDetail.task.progressPct).toBe(100);
    expect(doneDetail.runs[0]!.status).toBe("succeeded");
    for (const art of doneDetail.artifacts) {
      expect(art.pinned).toBe(true);
    }

    const invocations = fs
      .readFileSync(path.join(stateDir, "invocations.log"), "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as string[]);
    expect(invocations.length).toBe(2);
    expect(invocations[1]!.slice(0, 3)).toEqual([
      "exec",
      "resume",
      "sess-e2e-ui-1",
    ]);
    expect(fs.readFileSync(path.join(stateDir, "resume-prompt.txt"), "utf8")).toContain(
      "Approved with icy rim highlight",
    );
  }, 30000);

  it("handles lock contention + turn-yield wakeup and cross-run Q&A with 3-round spec_conflict escalation", async () => {
    const { httpBase, cookie, producerMemberId } = await startRealServer();
    const projectDir = makeTempDir("gamestudio-e2e-lockproj-");
    const stateDir = makeTempDir("gamestudio-e2e-lockstate-");
    const binDir = makeTempDir("gamestudio-e2e-lockbin-");

    // Fake CLI supporting both lock contention tasks and Q&A tasks based on prompt / env
    const fakeAgentBin = writeExecutableScript(
      binDir,
      "fake-codex-multi",
      `
const { execFileSync } = require("node:child_process");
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

const sessionId = "sess-" + runId.slice(0, 8);
console.log(JSON.stringify({ type: "thread.started", thread_id: sessionId }));

// Branch 1: Lock Holder A
if (brief.includes("LOCK_HOLDER_A")) {
  if (!isResume) {
    const acq = callCli("studio_acquire_lock", {
      scope: "project",
      resourceName: "unity-editor",
      inlineWaitSec: 0,
      reason: "compile check",
    });
    fs.writeFileSync(path.join(stateDir, "lockA.json"), JSON.stringify(acq));
    console.log(JSON.stringify({ type: "turn.completed" }));
    process.exit(0);
  } else {
    const saved = JSON.parse(fs.readFileSync(path.join(stateDir, "lockA.json"), "utf8"));
    callCli("studio_release_lock", {
      scope: "project",
      resourceName: "unity-editor",
      leaseToken: saved.leaseToken,
    });
    callCli("studio_complete_task", { summaryMd: "Lock A finished" });
    console.log(JSON.stringify({ type: "turn.completed" }));
    process.exit(0);
  }
}

// Branch 2: Lock Waiter B
if (brief.includes("LOCK_WAITER_B")) {
  if (!isResume) {
    const acq = callCli("studio_acquire_lock", {
      scope: "project",
      resourceName: "unity-editor",
      inlineWaitSec: 0,
      reason: "qa test",
    });
    fs.writeFileSync(path.join(stateDir, "lockB-turn1.json"), JSON.stringify(acq));
    console.log(JSON.stringify({ type: "turn.completed" }));
    process.exit(0);
  } else {
    fs.writeFileSync(path.join(stateDir, "lockB-wakeup.txt"), prompt);
    const match = /leaseToken:\\s*([^\\s]+)/.exec(prompt);
    if (!match) {
      throw new Error("Expected leaseToken in lock.granted wakeup prompt: " + prompt);
    }
    callCli("studio_release_lock", {
      scope: "project",
      resourceName: "unity-editor",
      leaseToken: match[1],
    });
    callCli("studio_complete_task", { summaryMd: "Lock B completed after wakeup" });
    console.log(JSON.stringify({ type: "turn.completed" }));
    process.exit(0);
  }
}

// Branch 3: Q&A Asker C (asks up to 4 rounds until escalated)
if (brief.includes("QA_ASKER_C")) {
  const meta = JSON.parse(fs.readFileSync(path.join(stateDir, "qa-meta.json"), "utf8"));
  const roundFile = path.join(stateDir, "qa-round.txt");
  const prevRound = fs.existsSync(roundFile) ? Number(fs.readFileSync(roundFile, "utf8")) : 0;
  const nextRound = prevRound + 1;
  fs.writeFileSync(roundFile, String(nextRound));

  const res = callCli("studio_ask_member", {
    targetMemberId: meta.replierMemberId,
    targetTaskId: meta.replierTaskId,
    subject: "New currency design",
    questionMd: "Question round " + nextRound,
    blocking: true,
    turnPairId: "qa-loop-pair",
  });
  fs.appendFileSync(path.join(stateDir, "qa-asker-results.log"), JSON.stringify({ round: nextRound, res }) + "\\n");
  console.log(JSON.stringify({ type: "turn.completed" }));
  process.exit(0);
}

// Branch 4: Q&A Replier D
if (brief.includes("QA_REPLIER_D")) {
  if (prompt.includes("[STUDIO_QUESTION]")) {
    const m = /- Message ID:\\s*([^\\s]+)/.exec(prompt);
    if (!m) {
      throw new Error("Missing Message ID in question prompt: " + prompt);
    }
    callCli("studio_reply_message", {
      messageId: m[1],
      replyMd: "Still debating currency spec",
    });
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
          slug: "lock-qa-e2e",
          name: "Lock & QA E2E",
          engineType: "unity",
        }),
      },
    );
    const projectId = projBody.project.id;

    const { body: rolesBody } = await apiJson<{
      roles: Array<{ id: string; slug: string }>;
    }>(httpBase, cookie, "/api/roles");
    const uiRole = rolesBody.roles.find((r) => r.slug === "ui-artist")!;

    const createMember = async (name: string) => {
      const { body } = await apiJson<{ member: { id: string } }>(
        httpBase,
        cookie,
        "/api/members",
        {
          method: "POST",
          body: JSON.stringify({
            kind: "agent",
            displayName: name,
            roleProfileId: uiRole.id,
            agentOverride: { agentId: "codex" },
          }),
        },
      );
      await apiJson(httpBase, cookie, `/api/projects/${projectId}/members`, {
        method: "PUT",
        body: JSON.stringify({ memberId: body.member.id, enabled: true }),
      });
      return body.member.id;
    };

    const memberA = await createMember("Agent A");
    const memberB = await createMember("Agent B");

    const runner = await createRunnerWithToken(httpBase, cookie, {
      name: "LockQaRunner",
      cliPaths: { codex: fakeAgentBin },
      projects: [{ projectId, projectSlug: "lock-qa-e2e", localPath: projectDir }],
    });

    // Part A: Lock contention + Turn-Yield wakeup
    const { body: taskABody } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${projectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "LOCK_HOLDER_A",
          description: "LOCK_HOLDER_A acquires unity-editor",
          taskType: "code",
          assigneeMemberId: memberA,
          creatorMemberId: producerMemberId,
        }),
      },
    );

    await waitFor(async () => {
      const { body } = await apiJson<{
        runs: Array<{ status: string }>;
      }>(httpBase, cookie, `/api/tasks/${taskABody.task.id}`);
      return (
        body.runs[0]?.status === "waiting_input" &&
        runner.getHeldLeaseTokens().length === 1
      );
    });

    const lockAData = JSON.parse(
      fs.readFileSync(path.join(stateDir, "lockA.json"), "utf8"),
    ) as { status: string; leaseToken: string };
    expect(lockAData.status).toBe("acquired");
    expect(runner.getHeldLeaseTokens()).toContain(lockAData.leaseToken);

    const { body: taskBBody } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${projectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "LOCK_WAITER_B",
          description: "LOCK_WAITER_B queues and yields turn",
          taskType: "qa",
          assigneeMemberId: memberB,
          creatorMemberId: producerMemberId,
        }),
      },
    );

    await waitFor(async () => {
      const { body } = await apiJson<{
        runs: Array<{ status: string; pid: number | null }>;
      }>(httpBase, cookie, `/api/tasks/${taskBBody.task.id}`);
      return (
        body.runs[0]?.status === "waiting_lock" &&
        body.runs[0]?.pid === null &&
        fs.existsSync(path.join(stateDir, "lockB-turn1.json"))
      );
    });
    const lockBData = JSON.parse(
      fs.readFileSync(path.join(stateDir, "lockB-turn1.json"), "utf8"),
    ) as { status: string };
    expect(lockBData.status).toBe("queued");

    // Wake Task A to release the lock -> Runner receives lock.granted and wakes Task B
    await apiJson(httpBase, cookie, `/api/tasks/${taskABody.task.id}/chat`, {
      method: "POST",
      body: JSON.stringify({ messageMd: "Release unity-editor now", mode: "queue" }),
    });

    await waitFor(async () => {
      const [aRes, bRes] = await Promise.all([
        apiJson<{ task: { status: string } }>(
          httpBase,
          cookie,
          `/api/tasks/${taskABody.task.id}`,
        ),
        apiJson<{ task: { status: string } }>(
          httpBase,
          cookie,
          `/api/tasks/${taskBBody.task.id}`,
        ),
      ]);
      return aRes.body.task.status === "done" && bRes.body.task.status === "done";
    });

    expect(fs.readFileSync(path.join(stateDir, "lockB-wakeup.txt"), "utf8")).toContain(
      "[STUDIO_LOCK_GRANTED]",
    );
    expect(runner.getHeldLeaseTokens()).toEqual([]);

    // Part B: Agent Q&A across runs + 3-round anti-loop -> spec_conflict blocker
    const { body: taskDBody } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${projectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "QA_REPLIER_D",
          description: "QA_REPLIER_D answers questions",
          taskType: "design",
          assigneeMemberId: memberB,
          creatorMemberId: producerMemberId,
        }),
      },
    );
    await waitFor(async () => {
      const { body } = await apiJson<{ runs: Array<{ status: string }> }>(
        httpBase,
        cookie,
        `/api/tasks/${taskDBody.task.id}`,
      );
      return body.runs[0]?.status === "waiting_input";
    });

    fs.writeFileSync(
      path.join(stateDir, "qa-meta.json"),
      JSON.stringify({
        replierMemberId: memberB,
        replierTaskId: taskDBody.task.id,
      }),
    );

    const { body: taskCBody } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${projectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "QA_ASKER_C",
          description: "QA_ASKER_C asks repeated questions",
          taskType: "art",
          assigneeMemberId: memberA,
          creatorMemberId: producerMemberId,
        }),
      },
    );

    const askerLogPath = path.join(stateDir, "qa-asker-results.log");
    await waitFor(async () => {
      const { body } = await apiJson<{
        task: { status: string };
        blockers: Array<{ category: string; status: string }>;
      }>(httpBase, cookie, `/api/tasks/${taskCBody.task.id}`);
      if (
        body.task.status !== "blocked" ||
        !body.blockers.some(
          (b) => b.category === "spec_conflict" && b.status === "open",
        ) ||
        !fs.existsSync(askerLogPath)
      ) {
        return false;
      }
      const lines = fs
        .readFileSync(askerLogPath, "utf8")
        .trim()
        .split("\n")
        .filter(Boolean);
      if (lines.length < 4) {
        return false;
      }
      try {
        for (const line of lines) {
          JSON.parse(line);
        }
        return true;
      } catch {
        return false;
      }
    }, 20000);

    const askerLogLines = fs
      .readFileSync(askerLogPath, "utf8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { round: number; res: { status: string; turnCount: number } });
    expect(askerLogLines.length).toBe(4);
    expect(askerLogLines[3]!.res.status).toBe("escalated");
    expect(askerLogLines[3]!.res.turnCount).toBe(4);
  }, 35000);

  it("supports chat queue vs interrupt (hard-killing process tree and resuming externalSessionId) and task cancel (revoking bridge 403 + releasing locks)", async () => {
    const { httpBase, cookie, producerMemberId } = await startRealServer();
    const projectDir = makeTempDir("gamestudio-e2e-chatproj-");
    const stateDir = makeTempDir("gamestudio-e2e-chatstate-");
    const binDir = makeTempDir("gamestudio-e2e-chatbin-");

    const fakeCodexChat = writeExecutableScript(
      binDir,
      "fake-codex-chat",
      `
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const studioCli = ${JSON.stringify(studioCliDist)};
const stateDir = ${JSON.stringify(stateDir)};
const runId = process.env.STUDIO_RUN_ID;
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

const countPath = path.join(stateDir, "turn-count.txt");
const turnNo = (fs.existsSync(countPath) ? Number(fs.readFileSync(countPath, "utf8")) : 0) + 1;
fs.writeFileSync(countPath, String(turnNo));

console.log(JSON.stringify({ type: "thread.started", thread_id: "sess-chat-e2e" }));
fs.writeFileSync(
  path.join(stateDir, "turn-" + turnNo + "-meta.json"),
  JSON.stringify({ runId, pid: process.pid, argv, prompt }),
);

const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000);"], {
  stdio: "ignore",
});
fs.writeFileSync(path.join(stateDir, "turn-" + turnNo + "-child.pid"), String(child.pid));

if (turnNo === 1) {
  // Poll until test signals turn 1 to finish cleanly so queue mode can drain
  const releaseFlag = path.join(stateDir, "release-turn-1");
  const timer = setInterval(() => {
    if (fs.existsSync(releaseFlag)) {
      clearInterval(timer);
      try { child.kill("SIGTERM"); } catch {}
      console.log(JSON.stringify({ type: "turn.completed" }));
      process.exit(0);
    }
  }, 25);
} else if (turnNo === 2) {
  // Stay alive with descendant child until interrupted
  setInterval(() => {}, 1000);
} else if (turnNo === 3) {
  // Acquire lock and stay alive with descendant child until task cancelled
  callCli("studio_acquire_lock", {
    scope: "project",
    resourceName: "unity-editor",
    inlineWaitSec: 0,
    reason: "cancel test",
  });
  fs.writeFileSync(path.join(stateDir, "turn-3-locked.flag"), "locked");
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
          slug: "chat-cancel-e2e",
          name: "Chat Cancel E2E",
          engineType: "unity",
        }),
      },
    );
    const projectId = projBody.project.id;

    const { body: rolesBody } = await apiJson<{
      roles: Array<{ id: string; slug: string }>;
    }>(httpBase, cookie, "/api/roles");
    const uiRole = rolesBody.roles.find((r) => r.slug === "ui-artist")!;

    const { body: memberBody } = await apiJson<{ member: { id: string } }>(
      httpBase,
      cookie,
      "/api/members",
      {
        method: "POST",
        body: JSON.stringify({
          kind: "agent",
          displayName: "Chat Agent",
          roleProfileId: uiRole.id,
          agentOverride: { agentId: "codex" },
        }),
      },
    );
    await apiJson(httpBase, cookie, `/api/projects/${projectId}/members`, {
      method: "PUT",
      body: JSON.stringify({ memberId: memberBody.member.id, enabled: true }),
    });

    const runner = await createRunnerWithToken(httpBase, cookie, {
      name: "ChatCancelRunner",
      cliPaths: { codex: fakeCodexChat },
      projects: [
        { projectId, projectSlug: "chat-cancel-e2e", localPath: projectDir },
      ],
    });

    const { body: taskBody } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${projectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "Interactive Chat & Cancel",
          taskType: "code",
          assigneeMemberId: memberBody.member.id,
          creatorMemberId: producerMemberId,
        }),
      },
    );
    const taskId = taskBody.task.id;

    // Wait for Turn 1 + descendant child alive
    await waitFor(() =>
      fs.existsSync(path.join(stateDir, "turn-1-child.pid")),
    );
    const turn1Meta = JSON.parse(
      fs.readFileSync(path.join(stateDir, "turn-1-meta.json"), "utf8"),
    ) as { runId: string; pid: number };
    const turn1ChildPid = Number(
      fs.readFileSync(path.join(stateDir, "turn-1-child.pid"), "utf8"),
    );
    expect(isProcessAlive(turn1Meta.pid)).toBe(true);
    expect(isProcessAlive(turn1ChildPid)).toBe(true);

    // 1. Send queued chat -> must NOT kill Turn 1
    const { status: queueStatus } = await apiJson(
      httpBase,
      cookie,
      `/api/tasks/${taskId}/chat`,
      {
        method: "POST",
        body: JSON.stringify({
          mode: "queue",
          messageMd: "Queued follow-up turn 2",
        }),
      },
    );
    expect(queueStatus).toBe(200);
    await new Promise((r) => setTimeout(r, 150));
    expect(isProcessAlive(turn1Meta.pid)).toBe(true);
    expect(fs.existsSync(path.join(stateDir, "turn-2-meta.json"))).toBe(false);

    // Release Turn 1 -> Turn 2 starts cleanly
    fs.writeFileSync(path.join(stateDir, "release-turn-1"), "1");
    await waitFor(() =>
      fs.existsSync(path.join(stateDir, "turn-2-child.pid")),
    );
    const turn2Meta = JSON.parse(
      fs.readFileSync(path.join(stateDir, "turn-2-meta.json"), "utf8"),
    ) as { pid: number; argv: string[]; prompt: string };
    const turn2ChildPid = Number(
      fs.readFileSync(path.join(stateDir, "turn-2-child.pid"), "utf8"),
    );
    expect(turn2Meta.argv.slice(0, 3)).toEqual([
      "exec",
      "resume",
      "sess-chat-e2e",
    ]);
    expect(turn2Meta.prompt).toContain("Queued follow-up turn 2");
    expect(isProcessAlive(turn2Meta.pid)).toBe(true);
    expect(isProcessAlive(turn2ChildPid)).toBe(true);

    // 2. Send interrupt chat -> hard-kills Turn 2 process tree and immediately resumes same externalSessionId
    const { status: intStatus } = await apiJson(
      httpBase,
      cookie,
      `/api/tasks/${taskId}/chat`,
      {
        method: "POST",
        body: JSON.stringify({
          mode: "interrupt",
          messageMd: "Interrupt now and use ChainBeamModule",
        }),
      },
    );
    expect(intStatus).toBe(200);

    await waitFor(() =>
      fs.existsSync(path.join(stateDir, "turn-3-locked.flag")),
    );
    await waitFor(
      () => !isProcessAlive(turn2Meta.pid) && !isProcessAlive(turn2ChildPid),
    );

    const turn3Meta = JSON.parse(
      fs.readFileSync(path.join(stateDir, "turn-3-meta.json"), "utf8"),
    ) as { pid: number; argv: string[]; prompt: string };
    const turn3ChildPid = Number(
      fs.readFileSync(path.join(stateDir, "turn-3-child.pid"), "utf8"),
    );
    expect(turn3Meta.argv.slice(0, 3)).toEqual([
      "exec",
      "resume",
      "sess-chat-e2e",
    ]);
    expect(turn3Meta.prompt).toContain("ChainBeamModule");
    expect(isProcessAlive(turn3Meta.pid)).toBe(true);
    expect(isProcessAlive(turn3ChildPid)).toBe(true);

    const { body: locksBeforeCancel } = await apiJson<{
      locks: Array<{ holderRunId: string }>;
    }>(httpBase, cookie, "/api/locks");
    expect(
      locksBeforeCancel.locks.some((l) => l.holderRunId === turn1Meta.runId),
    ).toBe(true);

    // 3. Cancel task -> hard-kills Turn 3 process tree, revokes LoopbackBridge (403), releases locks
    const { status: cancelStatus, body: cancelBody } = await apiJson<{
      task: { status: string };
    }>(httpBase, cookie, `/api/tasks/${taskId}/cancel`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    expect(cancelStatus).toBe(200);
    expect(cancelBody.task.status).toBe("cancelled");

    await waitFor(
      () => !isProcessAlive(turn3Meta.pid) && !isProcessAlive(turn3ChildPid),
    );

    const bridgeRevokeRes = await fetch(
      `${runner.getBridgeUrl()}/mcp/invoke`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-studio-run-id": turn1Meta.runId,
        },
        body: JSON.stringify({
          toolName: "studio_get_task_context",
          runId: turn1Meta.runId,
          args: {},
        }),
      },
    );
    expect(bridgeRevokeRes.status).toBe(403);

    const { body: locksAfterCancel } = await apiJson<{
      locks: Array<{ holderRunId: string }>;
    }>(httpBase, cookie, "/api/locks");
    expect(locksAfterCancel.locks.length).toBe(0);
  }, 30000);

  it("boots startLocalStudioUp (gamestudio up) on port 0, pairs local runner (/healthz runnersOnline: 1), and shuts down cleanly", async () => {
    const dataDir = makeTempDir("gamestudio-up-data-");
    const localProjDir = makeTempDir("gamestudio-up-proj-");

    const handle = await startLocalStudioUp({
      dataDir,
      host: "127.0.0.1",
      port: 0,
      bridgePort: 0,
      runnerName: "UpSmokeRunner",
      adminPassword: "smoke-password-123",
      minFreeDiskBytes: 0,
      projects: [
        {
          slug: "smoke-game",
          name: "Smoke Game",
          localPath: localProjDir,
          repoKind: "folder",
        },
      ],
    });
    cleanups.push(async () => {
      await handle.close();
    });

    const healthRes = await fetch(`${handle.url}/healthz`);
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as {
      status: string;
      runnersOnline: number;
    };
    expect(healthJson.status).toBe("ok");
    expect(healthJson.runnersOnline).toBe(1);

    const loginRes = await fetch(`${handle.url}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        username: handle.adminUsername,
        password: handle.adminPassword,
      }),
    });
    expect(loginRes.status).toBe(200);
    const cookie = loginRes.headers.get("set-cookie")!.split(";")[0]!;

    const { body: projList } = await apiJson<{
      projects: Array<{ id: string; slug: string }>;
    }>(handle.url, cookie, "/api/projects");
    expect(projList.projects.some((p) => p.slug === "smoke-game")).toBe(true);

    const projId = projList.projects.find((p) => p.slug === "smoke-game")!.id;
    const { body: bindingsBody } = await apiJson<{
      bindings: Array<{ localPath: string; enabled: boolean }>;
    }>(handle.url, cookie, `/api/projects/${projId}/bindings`);
    expect(bindingsBody.bindings.length).toBe(1);
    expect(bindingsBody.bindings[0]!.enabled).toBe(true);
    expect(bindingsBody.bindings[0]!.localPath).toBe(path.resolve(localProjDir));

    await handle.close();
  }, 20000);

  it("handles RunnerAgent disk guard, skills.sync, git.sync/git.merge, cleanup.report, WS reconnect, and unified CLI subcommands", async () => {
    const { server, httpBase, cookie, producerMemberId } =
      await startRealServer();
    const repoDir = makeTempDir("gamestudio-e2e-gitrepo-");
    const remoteDir = makeTempDir("gamestudio-e2e-gitremote-");
    const artifactsRoot = makeTempDir("gamestudio-e2e-gitart-");
    const cacheRoot = makeTempDir("gamestudio-e2e-gitcache-");
    const binDir = makeTempDir("gamestudio-e2e-cli-bin-");

    // Initialize real git repo + bare remote
    execFileSync("git", ["init", "--bare", remoteDir], { stdio: "pipe" });
    execFileSync("git", ["init", "-b", "main", repoDir], { stdio: "pipe" });
    execFileSync("git", ["config", "user.email", "e2e@gamestudio.local"], {
      cwd: repoDir,
      stdio: "pipe",
    });
    execFileSync("git", ["config", "user.name", "E2E Bot"], {
      cwd: repoDir,
      stdio: "pipe",
    });
    fs.writeFileSync(path.join(repoDir, "README.md"), "# E2E Repo\n", "utf8");
    execFileSync("git", ["add", "README.md"], { cwd: repoDir, stdio: "pipe" });
    execFileSync("git", ["commit", "-m", "init"], {
      cwd: repoDir,
      stdio: "pipe",
    });
    execFileSync("git", ["remote", "add", "origin", remoteDir], {
      cwd: repoDir,
      stdio: "pipe",
    });
    execFileSync("git", ["push", "-u", "origin", "main"], {
      cwd: repoDir,
      stdio: "pipe",
    });

    const fakeCodexBin = writeExecutableScript(
      binDir,
      "codex-probe",
      `console.log(JSON.stringify({ type: "turn.completed" }));`,
    );

    // 1. Test CLI subcommands: --help, discover-agents, install-mcp, install-service
    let outBuf = "";
    const helpCode = await runRunnerCli(["--help"], {
      stdout: (s) => {
        outBuf += s;
      },
    });
    expect(helpCode).toBe(0);
    expect(outBuf).toContain("gamestudio up");
    expect(outBuf).toContain("install-mcp");

    const tmpCfgPath = path.join(makeTempDir("gamestudio-cli-cfg-"), "config.json");
    fs.writeFileSync(
      tmpCfgPath,
      JSON.stringify({
        runnerName: "CliTest",
        serverUrl: httpBase,
        cliPaths: { codex: fakeCodexBin },
      }),
    );

    let discoverOut = "";
    const discoverCode = await runRunnerCli(
      ["discover-agents", "--config", tmpCfgPath, "--json"],
      {
        stdout: (s) => {
          discoverOut += s;
        },
      },
    );
    expect(discoverCode).toBe(0);
    const discovered = JSON.parse(discoverOut) as {
      agents: Array<{ agentId: string; available: boolean }>;
    };
    expect(
      discovered.agents.find((a) => a.agentId === "codex")?.available,
    ).toBe(true);

    const mcpOutDir = makeTempDir("gamestudio-cli-mcp-");
    const claudeCfg = path.join(mcpOutDir, "claude.json");
    const codexCfg = path.join(mcpOutDir, "codex.toml");
    const opencodeCfg = path.join(mcpOutDir, "opencode.json");
    const mcpCode = await runRunnerCli(
      [
        "install-mcp",
        "--targets",
        "claude,codex,opencode",
        "--bridge-url",
        "http://127.0.0.1:3919",
        "--claude-config",
        claudeCfg,
        "--codex-config",
        codexCfg,
        "--opencode-config",
        opencodeCfg,
      ],
      { stdout: () => {} },
    );
    expect(mcpCode).toBe(0);
    expect(fs.readFileSync(claudeCfg, "utf8")).toContain("http://127.0.0.1:3919");
    expect(fs.readFileSync(codexCfg, "utf8")).toContain("http://127.0.0.1:3919");
    expect(fs.readFileSync(opencodeCfg, "utf8")).toContain("http://127.0.0.1:3919");

    const plistPath = path.join(mcpOutDir, "com.gamestudio.runner.plist");
    const svcCode = await runRunnerCli(
      [
        "install-service",
        "--platform",
        "darwin",
        "--config",
        tmpCfgPath,
        "--out",
        plistPath,
      ],
      { stdout: () => {} },
    );
    expect(svcCode).toBe(0);
    expect(fs.readFileSync(plistPath, "utf8")).toContain("com.gamestudio.runner");

    // 2. Test RunnerAgent disk guard, skills.sync, cleanup.report, git.sync/git.merge, and reconnect
    const { body: projBody } = await apiJson<{ project: { id: string } }>(
      httpBase,
      cookie,
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({
          slug: "git-guard-e2e",
          name: "Git Guard E2E",
          engineType: "unity",
        }),
      },
    );
    const projectId = projBody.project.id;

    const { body: rolesBody } = await apiJson<{
      roles: Array<{ id: string; slug: string }>;
    }>(httpBase, cookie, "/api/roles");
    const uiRole = rolesBody.roles.find((r) => r.slug === "ui-artist")!;

    const { body: memberBody } = await apiJson<{ member: { id: string } }>(
      httpBase,
      cookie,
      "/api/members",
      {
        method: "POST",
        body: JSON.stringify({
          kind: "agent",
          displayName: "Guard Agent",
          roleProfileId: uiRole.id,
          agentOverride: { agentId: "codex" },
        }),
      },
    );
    await apiJson(httpBase, cookie, `/api/projects/${projectId}/members`, {
      method: "PUT",
      body: JSON.stringify({ memberId: memberBody.member.id, enabled: true }),
    });

    const { body: tokBody } = await apiJson<{ plainToken: string }>(
      httpBase,
      cookie,
      "/api/runner-tokens",
      { method: "POST", body: JSON.stringify({ name: "GuardRunner" }) },
    );

    const runner = new RunnerAgent({
      config: createDefaultRunnerConfig({
        runnerName: "GuardRunner",
        serverUrl: httpBase,
        runnerToken: tokBody.plainToken,
        bridgePort: 0,
        cliPaths: { codex: fakeCodexBin },
        artifactsRoot,
        cacheRoot,
        // Impossibly huge free disk threshold so disk guard triggers INSUFFICIENT_DISK_SPACE
        minFreeDiskBytes: 1024 ** 6,
        projects: [
          {
            projectId,
            projectSlug: "git-guard-e2e",
            localPath: repoDir,
            repoKind: "git",
          },
        ],
      }),
      heartbeatIntervalMs: 300,
      cleanupIntervalMs: 60_000,
      staleSandboxMaxAgeMs: 1_000,
      reconnectDelaysMs: [50, 100],
    });
    cleanups.push(async () => {
      await runner.stop();
    });

    await runner.start();
    await runner.waitForRegistered(10_000);

    // Trigger skills.sync via POST /api/skills
    const skillMd = "# Synced Skill\nStay deterministic.";
    const { body: skillCreateBody } = await apiJson<{
      skill: { contentHash: string };
    }>(httpBase, cookie, "/api/skills", {
      method: "POST",
      body: JSON.stringify({
        slug: "synced-e2e-skill",
        name: "Synced E2E Skill",
        scope: "studio",
        contentMd: skillMd,
      }),
    });
    const skillHash = skillCreateBody.skill.contentHash;
    await waitFor(() =>
      fs.existsSync(
        path.join(cacheRoot, "skills", "synced-e2e-skill", `1-${skillHash}.md`),
      ),
    );

    // Create stale sandbox and run cleanup cycle
    const staleDir = path.join(artifactsRoot, "runs", "stale-run-old");
    fs.mkdirSync(staleDir, { recursive: true });
    fs.writeFileSync(path.join(staleDir, "junk.txt"), "old data");
    const pastTime = new Date(Date.now() - 60_000);
    fs.utimesSync(staleDir, pastTime, pastTime);
    const cleanupRes = runner.runCleanupCycle();
    expect(cleanupRes.cleanedPaths).toContain(staleDir);
    expect(cleanupRes.freedBytes).toBeGreaterThan(0);

    // Create task -> RunnerAgent rejects due to disk guard -> task blocked
    const { body: diskTaskBody } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${projectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "Disk Guard Task",
          taskType: "code",
          assigneeMemberId: memberBody.member.id,
          creatorMemberId: producerMemberId,
        }),
      },
    );

    await waitFor(async () => {
      const { body } = await apiJson<{
        task: { status: string };
        blockers: Array<{ detailMd: string }>;
      }>(httpBase, cookie, `/api/tasks/${diskTaskBody.task.id}`);
      return (
        body.task.status === "blocked" &&
        body.blockers.some((b) =>
          b.detailMd.includes("INSUFFICIENT_DISK_SPACE"),
        )
      );
    });

    // Test git.sync and git.merge via server.wsHub
    const runners = (
      await apiJson<{ runners: Array<{ id: string }> }>(
        httpBase,
        cookie,
        "/api/runners",
      )
    ).body.runners;
    const runnerId = runners[0]!.id;

    server.wsHub.sendToRunner(runnerId, {
      type: "git.sync",
      requestId: "git-sync-1",
      projectId,
      taskId: diskTaskBody.task.id,
      localPath: repoDir,
      branchName: "studio/e2e-branch",
      baseBranch: "main",
      gitRemote: "origin",
      action: "prepare_branch",
    });

    await waitFor(() => {
      const branch = execFileSync(
        "git",
        ["rev-parse", "--abbrev-ref", "HEAD"],
        { cwd: repoDir, encoding: "utf8" },
      ).trim();
      return branch === "studio/e2e-branch";
    });

    // Create feature branch with commit and merge via git.merge
    execFileSync("git", ["checkout", "-b", "studio/e2e-branch--sub"], {
      cwd: repoDir,
      stdio: "pipe",
    });
    fs.writeFileSync(path.join(repoDir, "feature.txt"), "hello\n", "utf8");
    execFileSync("git", ["add", "feature.txt"], { cwd: repoDir, stdio: "pipe" });
    execFileSync("git", ["commit", "-m", "feat sub"], {
      cwd: repoDir,
      stdio: "pipe",
    });
    execFileSync("git", ["checkout", "studio/e2e-branch"], {
      cwd: repoDir,
      stdio: "pipe",
    });

    server.wsHub.sendToRunner(runnerId, {
      type: "git.merge",
      requestId: "git-merge-1",
      projectId,
      taskId: diskTaskBody.task.id,
      localPath: repoDir,
      targetBranch: "studio/e2e-branch",
      sourceBranches: ["studio/e2e-branch/sub"],
    });

    await waitFor(() => fs.existsSync(path.join(repoDir, "feature.txt")));

    // Force-disconnect runner socket from server side and verify RunnerAgent reconnects automatically
    const activeSocket = (
      server.wsHub as unknown as {
        runnerSockets: Map<string, { close: () => void }>;
      }
    ).runnerSockets.get(runnerId);
    expect(activeSocket).toBeDefined();
    activeSocket!.close();

    await waitFor(() => !runner.isRegistered());
    await runner.waitForRegistered(10_000);
    expect(runner.isRegistered()).toBe(true);

    // 3. Test git_worktree mode via RunnerAgent with a real git worktree task
    const worktreeRunnerTokenRes = await apiJson<{ plainToken: string }>(
      httpBase,
      cookie,
      "/api/runner-tokens",
      { method: "POST", body: JSON.stringify({ name: "WtRunner" }) },
    );
    const wtArtifactsRoot = makeTempDir("gamestudio-e2e-wt-art-");
    const wtCacheRoot = makeTempDir("gamestudio-e2e-wt-cache-");
    const wtStateDir = makeTempDir("gamestudio-e2e-wt-state-");
    const wtFakeCodex = writeExecutableScript(
      binDir,
      "codex-wt",
      `
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const studioCli = ${JSON.stringify(studioCliDist)};
fs.writeFileSync(path.join(${JSON.stringify(wtStateDir)}, "cwd.txt"), process.cwd());
execFileSync(process.execPath, [studioCli, "studio_complete_task", "--json", JSON.stringify({ summaryMd: "worktree ok" })], { env: process.env });
console.log(JSON.stringify({ type: "turn.completed" }));
      `,
    );
    const wtRunner = new RunnerAgent({
      config: createDefaultRunnerConfig({
        runnerName: "WtRunner",
        serverUrl: httpBase,
        runnerToken: worktreeRunnerTokenRes.body.plainToken,
        bridgePort: 0,
        cliPaths: { codex: wtFakeCodex },
        artifactsRoot: wtArtifactsRoot,
        cacheRoot: wtCacheRoot,
        minFreeDiskBytes: 0,
        projects: [
          {
            projectId,
            projectSlug: "git-guard-e2e",
            localPath: repoDir,
            repoKind: "git",
          },
        ],
      }),
    });
    cleanups.push(async () => {
      await wtRunner.stop();
    });
    await wtRunner.start();
    await wtRunner.waitForRegistered(10_000);

    const { body: wtMemberBody } = await apiJson<{ member: { id: string } }>(
      httpBase,
      cookie,
      "/api/members",
      {
        method: "POST",
        body: JSON.stringify({
          kind: "agent",
          displayName: "Worktree Agent",
          roleProfileId: uiRole.id,
          preferredRunnerId: (
            await apiJson<{ runners: Array<{ id: string; name: string }> }>(
              httpBase,
              cookie,
              "/api/runners",
            )
          ).body.runners.find((r) => r.name === "WtRunner")!.id,
          agentOverride: { agentId: "codex" },
        }),
      },
    );
    await apiJson(httpBase, cookie, `/api/projects/${projectId}/members`, {
      method: "PUT",
      body: JSON.stringify({ memberId: wtMemberBody.member.id, enabled: true }),
    });

    const { body: wtTaskBody } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${projectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "Worktree Task",
          taskType: "code",
          workspaceMode: "git_worktree",
          epicBranch: "studio/wt-epic",
          assigneeMemberId: wtMemberBody.member.id,
          creatorMemberId: producerMemberId,
        }),
      },
    );

    await waitFor(async () => {
      const { body } = await apiJson<{
        task: { status: string };
        runs: Array<{ worktreePath: string | null }>;
      }>(httpBase, cookie, `/api/tasks/${wtTaskBody.task.id}`);
      return body.task.status === "done" && Boolean(body.runs[0]?.worktreePath);
    });
    const usedCwd = fs.readFileSync(path.join(wtStateDir, "cwd.txt"), "utf8");
    expect(usedCwd).toContain(path.join(wtArtifactsRoot, "worktrees"));
    expect(usedCwd.startsWith(repoDir)).toBe(false);

    // 4. Test CLI connect and up subcommands with AbortSignal
    const connectAbort = new AbortController();
    const { body: cliTokBody } = await apiJson<{ plainToken: string }>(
      httpBase,
      cookie,
      "/api/runner-tokens",
      { method: "POST", body: JSON.stringify({ name: "CliConnectRunner" }) },
    );
    let cliConnectOut = "";
    const connectPromise = runRunnerCli(
      [
        "connect",
        "--server",
        httpBase,
        "--token",
        cliTokBody.plainToken,
        "--name",
        "CliConnectRunner",
        "--bridge-port",
        "0",
        "--artifacts-root",
        makeTempDir("gamestudio-cli-conn-art-"),
        "--cache-root",
        makeTempDir("gamestudio-cli-conn-cache-"),
      ],
      {
        signal: connectAbort.signal,
        stdout: (s) => {
          cliConnectOut += s;
        },
      },
    );
    await waitFor(() => cliConnectOut.includes("已上线注册"));
    connectAbort.abort();
    expect(await connectPromise).toBe(0);

    const upAbort = new AbortController();
    let upOut = "";
    const upPromise = runRunnerCli(
      [
        "up",
        "--data-dir",
        makeTempDir("gamestudio-cli-up-data-"),
        "--port",
        "0",
        "--bridge-port",
        "0",
      ],
      {
        signal: upAbort.signal,
        stdout: (s) => {
          upOut += s;
        },
      },
    );
    await waitFor(() => upOut.includes("本地一体模式已就绪"));
    upAbort.abort();
    expect(await upPromise).toBe(0);
  }, 30000);

  it("handles Plan 2 fixes: lock.granted after cancel, consultation reply cleanup, terminal decideGate teardown + worktree changes_requested retry, start/cancel race, token reuse, and Docker config", async () => {
    // 0. Verify .dockerignore & Dockerfile hardening
    const dockerignore = fs.readFileSync(
      path.join(repoRoot, ".dockerignore"),
      "utf8",
    );
    expect(dockerignore).toContain("*.tsbuildinfo");
    expect(dockerignore).toContain("**/*.tsbuildinfo");

    const dockerfile = fs.readFileSync(
      path.join(repoRoot, "Dockerfile"),
      "utf8",
    );
    expect(dockerfile).toContain(
      "npx tsc -b --force packages/protocol packages/studio-mcp apps/server",
    );
    expect(dockerfile).toContain("COPY --from=builder --chown=node:node");
    expect(dockerfile).toContain("mkdir -p /data && chown node:node /data");
    expect(dockerfile).not.toContain("chown -R");

    // 1. startLocalStudioUp invoked twice against same dataDir reuses persisted token & keeps runner count = 1
    const upDataDir = makeTempDir("gamestudio-up-reuse-data-");
    const up1 = await startLocalStudioUp({
      dataDir: upDataDir,
      host: "127.0.0.1",
      port: 0,
      bridgePort: 0,
      runnerName: "ReuseRunner",
      adminPassword: "reuse-password-123",
      minFreeDiskBytes: 0,
    });
    cleanups.push(async () => {
      await up1.close();
    });
    const tokenFilePath = path.join(upDataDir, "local-runner-token.json");
    expect(fs.existsSync(tokenFilePath)).toBe(true);
    expect(fs.statSync(tokenFilePath).mode & 0o777).toBe(0o600);
    await up1.close();

    const up2 = await startLocalStudioUp({
      dataDir: upDataDir,
      host: "127.0.0.1",
      port: 0,
      bridgePort: 0,
      runnerName: "ReuseRunner",
      adminPassword: "reuse-password-123",
      minFreeDiskBytes: 0,
    });
    cleanups.push(async () => {
      await up2.close();
    });
    expect(up2.runnerToken).toBe(up1.runnerToken);
    const runnerCountRow = up2.server.db
      .prepare("SELECT COUNT(*) AS cnt FROM runners")
      .get() as { cnt: number };
    expect(runnerCountRow.cnt).toBe(1);

    // Revoking the persisted token forces a fresh token on next startup
    up2.server.db
      .prepare("UPDATE runner_tokens SET revoked_at = ? WHERE revoked_at IS NULL")
      .run(Date.now());
    await up2.close();

    const up3 = await startLocalStudioUp({
      dataDir: upDataDir,
      host: "127.0.0.1",
      port: 0,
      bridgePort: 0,
      runnerName: "ReuseRunner",
      adminPassword: "reuse-password-123",
      minFreeDiskBytes: 0,
    });
    cleanups.push(async () => {
      await up3.close();
    });
    expect(up3.runnerToken).not.toBe(up1.runnerToken);
    await up3.close();

    // 2. Real Server + RunnerAgent tests:
    //    (a) handleLockGranted after run.cancel does NOT pollute runner.heartbeat
    //    (b) consultation run calling studio_reply_message exits active tracking cleanly
    //    (c) terminal decideGate tears down warm Claude process & revokes bridge;
    //        git_worktree without branchName derives studio/task-<id8> & succeeds on changes_requested retry
    const { server, httpBase, cookie, producerMemberId } =
      await startRealServer();

    const repoDir = makeTempDir("gamestudio-p2-repo-");
    const remoteDir = makeTempDir("gamestudio-p2-remote-");
    const stateDir = makeTempDir("gamestudio-p2-state-");
    const binDir = makeTempDir("gamestudio-p2-bin-");

    execFileSync("git", ["init", "--bare", remoteDir], { stdio: "pipe" });
    execFileSync("git", ["init", "-b", "main", repoDir], { stdio: "pipe" });
    execFileSync("git", ["config", "user.email", "p2@gamestudio.local"], {
      cwd: repoDir,
      stdio: "pipe",
    });
    execFileSync("git", ["config", "user.name", "P2 Bot"], {
      cwd: repoDir,
      stdio: "pipe",
    });
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Plan2 Repo\n", "utf8");
    execFileSync("git", ["add", "README.md"], { cwd: repoDir, stdio: "pipe" });
    execFileSync("git", ["commit", "-m", "init main"], {
      cwd: repoDir,
      stdio: "pipe",
    });
    execFileSync("git", ["remote", "add", "origin", remoteDir], {
      cwd: repoDir,
      stdio: "pipe",
    });
    execFileSync("git", ["push", "-u", "origin", "main"], {
      cwd: repoDir,
      stdio: "pipe",
    });

    const fakeClaudeWarm = writeExecutableScript(
      binDir,
      "fake-claude-p2.mjs",
      `
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

const studioCli = ${JSON.stringify(studioCliDist)};
const stateDir = ${JSON.stringify(stateDir)};
const runId = process.env.STUDIO_RUN_ID;
const brief = fs.readFileSync(process.env.STUDIO_BRIEF_PATH, "utf8");
const sid = "p2-sess-" + runId.slice(0, 8);

function callCli(toolName, args) {
  const out = execFileSync(
    process.execPath,
    [studioCli, toolName, "--json", JSON.stringify(args)],
    { encoding: "utf8", env: process.env },
  );
  return JSON.parse(out);
}

console.log(JSON.stringify({ type: "system", subtype: "init", session_id: sid }));
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  const prompt = msg?.message?.content ?? msg?.prompt ?? "";

  if (brief.includes("CANCEL_LOCK_RACE")) {
    // Stay idle until cancelled by server
    fs.writeFileSync(path.join(stateDir, "cancel-race-pid.txt"), String(process.pid));
    return;
  }

  if (prompt.includes("[STUDIO_CONSULTATION]")) {
    const m = /- Question Message ID:\\s*([^\\s]+)/.exec(prompt);
    if (!m) throw new Error("Missing Question Message ID in consultation prompt: " + prompt);
    fs.writeFileSync(path.join(stateDir, "consult-run-id.txt"), runId);
    callCli("studio_reply_message", {
      messageId: m[1],
      replyMd: "Yes, use URP.",
    });
    console.log(JSON.stringify({ type: "result", subtype: "success", session_id: sid, result: "consult-replied" }));
    return;
  }

  if (brief.includes("CONSULT_ASKER")) {
    if (!prompt.includes("[STUDIO_REPLY]")) {
      const meta = JSON.parse(fs.readFileSync(path.join(stateDir, "consult-meta.json"), "utf8"));
      callCli("studio_ask_member", {
        targetMemberId: meta.consultantMemberId,
        subject: "Render pipeline question",
        questionMd: "Should we use URP?",
        blocking: true,
      });
      console.log(JSON.stringify({ type: "result", subtype: "success", session_id: sid, result: "asker-waiting" }));
      return;
    }
    fs.writeFileSync(path.join(stateDir, "asker-got-reply.txt"), prompt);
    callCli("studio_complete_task", { summaryMd: "Asker done" });
    console.log(JSON.stringify({ type: "result", subtype: "success", session_id: sid, result: "asker-done" }));
    return;
  }

  if (brief.includes("WT_GATE_RETRY")) {
    const currentBranch = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
      cwd: process.cwd(),
      encoding: "utf8",
    }).trim();
    const attemptCountPath = path.join(stateDir, "wt-attempt-count.txt");
    const attempt = fs.existsSync(attemptCountPath)
      ? Number(fs.readFileSync(attemptCountPath, "utf8")) + 1
      : 1;
    fs.writeFileSync(attemptCountPath, String(attempt));

    fs.writeFileSync(
      path.join(stateDir, "wt-attempt-" + attempt + ".json"),
      JSON.stringify({
        runId,
        pid: process.pid,
        cwd: process.cwd(),
        branch: currentBranch,
        hasAttempt1File: fs.existsSync(path.join(process.cwd(), "attempt1.txt")),
      }),
    );

    fs.writeFileSync(path.join(process.cwd(), "attempt" + attempt + ".txt"), "attempt " + attempt + "\\n");
    execFileSync("git", ["add", "attempt" + attempt + ".txt"], { cwd: process.cwd(), stdio: "pipe" });
    execFileSync("git", ["-c", "user.email=p2@gamestudio.local", "-c", "user.name=P2", "commit", "-m", "attempt " + attempt], {
      cwd: process.cwd(),
      stdio: "pipe",
    });

    callCli("studio_request_gate", {
      gateType: "release_approval",
      title: "Gate Attempt " + attempt,
      summaryMd: "Review attempt " + attempt,
      artifactIds: [],
      onApprove: "complete_task",
    });
    console.log(JSON.stringify({ type: "result", subtype: "success", session_id: sid, result: "gate-" + attempt }));
    return;
  }

  if (brief.includes("WT_REJECT_TEST")) {
    fs.writeFileSync(path.join(stateDir, "reject-pid.json"), JSON.stringify({ runId, pid: process.pid }));
    callCli("studio_request_gate", {
      gateType: "release_approval",
      title: "Gate To Reject",
      summaryMd: "Check reject cleanup",
      artifactIds: [],
      onApprove: "complete_task",
    });
    console.log(JSON.stringify({ type: "result", subtype: "success", session_id: sid, result: "gate-reject" }));
  }
});
      `.trim(),
    );

    const { body: projBody } = await apiJson<{ project: { id: string } }>(
      httpBase,
      cookie,
      "/api/projects",
      {
        method: "POST",
        body: JSON.stringify({
          slug: "plan2-e2e",
          name: "Plan 2 E2E",
          engineType: "unity",
        }),
      },
    );
    const projectId = projBody.project.id;

    const { body: rolesBody } = await apiJson<{
      roles: Array<{ id: string; slug: string }>;
    }>(httpBase, cookie, "/api/roles");
    const devRole = rolesBody.roles.find((r) => r.slug === "client-dev")!;

    const createMember = async (name: string) => {
      const { body } = await apiJson<{ member: { id: string } }>(
        httpBase,
        cookie,
        "/api/members",
        {
          method: "POST",
          body: JSON.stringify({
            kind: "agent",
            displayName: name,
            roleProfileId: devRole.id,
            agentOverride: { agentId: "claude" },
          }),
        },
      );
      await apiJson(httpBase, cookie, `/api/projects/${projectId}/members`, {
        method: "PUT",
        body: JSON.stringify({ memberId: body.member.id, enabled: true }),
      });
      return body.member.id;
    };

    const member1 = await createMember("P2 Agent 1");
    const member2 = await createMember("P2 Consultant");

    const runner = await createRunnerWithToken(httpBase, cookie, {
      name: "P2Runner",
      cliPaths: { claude: fakeClaudeWarm },
      projects: [
        {
          projectId,
          projectSlug: "plan2-e2e",
          localPath: repoDir,
          repoKind: "git",
        },
      ],
      heartbeatIntervalMs: 80,
    });

    const runnerId = (
      await apiJson<{ runners: Array<{ id: string; name: string }> }>(
        httpBase,
        cookie,
        "/api/runners",
      )
    ).body.runners.find((r) => r.name === "P2Runner")!.id;

    // Observe real runner.heartbeat frames arriving on the server WebSocket
    const observedHeartbeats: Array<{
      activeRunIds: string[];
      heldLeaseTokens: string[];
    }> = [];
    const runnerSocket = (
      server.wsHub as unknown as {
        runnerSockets: Map<
          string,
          { on: (ev: string, fn: (data: Buffer) => void) => void }
        >;
      }
    ).runnerSockets.get(runnerId)!;
    runnerSocket.on("message", (raw: Buffer) => {
      const parsed = JSON.parse(raw.toString("utf8")) as RunnerToServerMessage;
      if (parsed.type === "runner.heartbeat") {
        observedHeartbeats.push({
          activeRunIds: parsed.activeRunIds,
          heldLeaseTokens: parsed.heldLeaseTokens,
        });
      }
    });

    // (a) handleLockGranted after run.cancel does NOT pollute runner.heartbeat
    const { body: cancelTaskBody } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${projectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "CANCEL_LOCK_RACE",
          description: "CANCEL_LOCK_RACE",
          taskType: "code",
          workspaceMode: "shared_locked",
          assigneeMemberId: member1,
          creatorMemberId: producerMemberId,
        }),
      },
    );
    await waitFor(() =>
      fs.existsSync(path.join(stateDir, "cancel-race-pid.txt")),
    );
    const cancelledRunId = (
      await apiJson<{ runs: Array<{ id: string }> }>(
        httpBase,
        cookie,
        `/api/tasks/${cancelTaskBody.task.id}`,
      )
    ).body.runs[0]!.id;
    expect(runner.getActiveRunIds()).toContain(cancelledRunId);

    await apiJson(
      httpBase,
      cookie,
      `/api/tasks/${cancelTaskBody.task.id}/cancel`,
      { method: "POST" },
    );
    await waitFor(() => runner.getActiveRunIds().length === 0);

    server.wsHub.sendToRunner(runnerId, {
      type: "lock.granted",
      lockKey: "project:stale-lock",
      runId: cancelledRunId,
      taskId: cancelTaskBody.task.id,
      leaseToken: "stale-lease-after-cancel",
      leaseExpiresAt: Date.now() + 60_000,
    });

    const hbCountBefore = observedHeartbeats.length;
    await waitFor(() => observedHeartbeats.length >= hbCountBefore + 2);
    const latestHb = observedHeartbeats.at(-1)!;
    expect(latestHb.activeRunIds).toEqual([]);
    expect(latestHb.heldLeaseTokens).toEqual([]);
    expect(runner.getActiveRunIds()).toEqual([]);
    expect(runner.getHeldLeaseTokens()).toEqual([]);

    // (b) consultation run calling studio_reply_message exits active tracking cleanly
    fs.writeFileSync(
      path.join(stateDir, "consult-meta.json"),
      JSON.stringify({ consultantMemberId: member2 }),
    );
    const { body: consultTaskBody } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${projectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "CONSULT_ASKER",
          description: "CONSULT_ASKER",
          taskType: "code",
          workspaceMode: "shared_locked",
          assigneeMemberId: member1,
          creatorMemberId: producerMemberId,
        }),
      },
    );

    await waitFor(async () => {
      const { body } = await apiJson<{ task: { status: string } }>(
        httpBase,
        cookie,
        `/api/tasks/${consultTaskBody.task.id}`,
      );
      return body.task.status === "done";
    });

    const consultRunId = fs
      .readFileSync(path.join(stateDir, "consult-run-id.txt"), "utf8")
      .trim();
    const consultRow = server.db
      .prepare("SELECT run_kind, status FROM task_runs WHERE id = ?")
      .get(consultRunId) as { run_kind: string; status: string };
    expect(consultRow.run_kind).toBe("consultation");
    expect(consultRow.status).toBe("succeeded");
    expect(
      fs.readFileSync(path.join(stateDir, "asker-got-reply.txt"), "utf8"),
    ).toContain("Yes, use URP.");
    await waitFor(() => runner.getActiveRunIds().length === 0);

    const consultBridgeRes = await fetch(`${runner.getBridgeUrl()}/mcp/invoke`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        toolName: "studio_update_progress",
        runId: consultRunId,
        args: { progressPct: 10 },
      }),
    });
    expect(consultBridgeRes.status).toBe(403);

    // (c) git_worktree without branchName derives studio/task-<id8>, terminal decideGate kills warm process,
    //     and changes_requested retry re-attaches existing branch cleanly
    const { body: wtTaskBody } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${projectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "WT_GATE_RETRY",
          description: "WT_GATE_RETRY",
          taskType: "code",
          workspaceMode: "git_worktree",
          assigneeMemberId: member1,
          creatorMemberId: producerMemberId,
        }),
      },
    );
    const expectedFallbackBranch = `studio/task-${wtTaskBody.task.id.slice(0, 8)}`;

    let gate1Id = "";
    await waitFor(async () => {
      const { body: inbox } = await apiJson<{
        gates: Array<{ id: string; taskId: string }>;
      }>(httpBase, cookie, `/api/inbox?projectId=${encodeURIComponent(projectId)}`);
      const g = inbox.gates.find((x) => x.taskId === wtTaskBody.task.id);
      if (g) {
        gate1Id = g.id;
        return true;
      }
      return false;
    });

    const attempt1Meta = JSON.parse(
      fs.readFileSync(path.join(stateDir, "wt-attempt-1.json"), "utf8"),
    ) as {
      runId: string;
      pid: number;
      cwd: string;
      branch: string;
      hasAttempt1File: boolean;
    };
    expect(attempt1Meta.branch).toBe(expectedFallbackBranch);
    expect(attempt1Meta.cwd.startsWith(repoDir)).toBe(false);
    expect(isProcessAlive(attempt1Meta.pid)).toBe(true);

    // Decide changes_requested -> tears down warm pid1, revokes bridge, dispatches retry run2 on SAME branch
    const { status: crStatus } = await apiJson(
      httpBase,
      cookie,
      `/api/gates/${gate1Id}/decide`,
      {
        method: "POST",
        body: JSON.stringify({
          decision: "changes_requested",
          comment: "Add attempt2.txt",
        }),
      },
    );
    expect(crStatus).toBe(200);

    await waitFor(() => !isProcessAlive(attempt1Meta.pid));
    const revokedAttempt1Bridge = await fetch(
      `${runner.getBridgeUrl()}/mcp/invoke`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          toolName: "studio_update_progress",
          runId: attempt1Meta.runId,
          args: { progressPct: 50 },
        }),
      },
    );
    expect(revokedAttempt1Bridge.status).toBe(403);

    // Wait for attempt 2's gate
    let gate2Id = "";
    await waitFor(async () => {
      const { body: inbox } = await apiJson<{
        gates: Array<{ id: string; taskId: string }>;
      }>(httpBase, cookie, `/api/inbox?projectId=${encodeURIComponent(projectId)}`);
      const g = inbox.gates.find(
        (x) => x.taskId === wtTaskBody.task.id && x.id !== gate1Id,
      );
      if (g) {
        gate2Id = g.id;
        return true;
      }
      return false;
    });

    const attempt2Meta = JSON.parse(
      fs.readFileSync(path.join(stateDir, "wt-attempt-2.json"), "utf8"),
    ) as {
      runId: string;
      pid: number;
      cwd: string;
      branch: string;
      hasAttempt1File: boolean;
    };
    expect(attempt2Meta.branch).toBe(expectedFallbackBranch);
    expect(attempt2Meta.hasAttempt1File).toBe(true);
    expect(attempt2Meta.pid).not.toBe(attempt1Meta.pid);
    expect(isProcessAlive(attempt2Meta.pid)).toBe(true);

    // Approve gate 2 (complete_task) -> tears down warm pid2 & completes task
    const { status: approve2Status } = await apiJson(
      httpBase,
      cookie,
      `/api/gates/${gate2Id}/decide`,
      {
        method: "POST",
        body: JSON.stringify({
          decision: "approved",
          comment: "Looks solid",
        }),
      },
    );
    expect(approve2Status).toBe(200);
    await waitFor(() => !isProcessAlive(attempt2Meta.pid));
    await waitFor(() => runner.getActiveRunIds().length === 0);

    const { body: wtDone } = await apiJson<{ task: { status: string } }>(
      httpBase,
      cookie,
      `/api/tasks/${wtTaskBody.task.id}`,
    );
    expect(wtDone.task.status).toBe("done");

    // (d) rejected gate also tears down warm process & revokes bridge
    const { body: rejectTaskBody } = await apiJson<{ task: { id: string } }>(
      httpBase,
      cookie,
      `/api/projects/${projectId}/tasks`,
      {
        method: "POST",
        body: JSON.stringify({
          title: "WT_REJECT_TEST",
          description: "WT_REJECT_TEST",
          taskType: "code",
          workspaceMode: "shared_locked",
          assigneeMemberId: member1,
          creatorMemberId: producerMemberId,
        }),
      },
    );
    let rejectGateId = "";
    await waitFor(async () => {
      const { body: inbox } = await apiJson<{
        gates: Array<{ id: string; taskId: string }>;
      }>(httpBase, cookie, `/api/inbox?projectId=${encodeURIComponent(projectId)}`);
      const g = inbox.gates.find((x) => x.taskId === rejectTaskBody.task.id);
      if (g) {
        rejectGateId = g.id;
        return true;
      }
      return false;
    });
    const rejectMeta = JSON.parse(
      fs.readFileSync(path.join(stateDir, "reject-pid.json"), "utf8"),
    ) as { runId: string; pid: number };
    expect(isProcessAlive(rejectMeta.pid)).toBe(true);

    const { status: rejectStatus } = await apiJson(
      httpBase,
      cookie,
      `/api/gates/${rejectGateId}/decide`,
      {
        method: "POST",
        body: JSON.stringify({
          decision: "rejected",
          comment: "Rejected cleanly",
        }),
      },
    );
    expect(rejectStatus).toBe(200);
    await waitFor(() => !isProcessAlive(rejectMeta.pid));
    await waitFor(() => runner.getActiveRunIds().length === 0);
    const revokedRejectBridge = await fetch(
      `${runner.getBridgeUrl()}/mcp/invoke`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          toolName: "studio_update_progress",
          runId: rejectMeta.runId,
          args: { progressPct: 50 },
        }),
      },
    );
    expect(revokedRejectBridge.status).toBe(403);
  }, 45000);

  it("aborts cleanly when run.cancel races with async run.start createWorktree without spawning CLI or leaving active worktree", async () => {
    const raceRepoDir = makeTempDir("gamestudio-race-repo-");
    const raceArtDir = makeTempDir("gamestudio-race-art-");
    const raceCacheDir = makeTempDir("gamestudio-race-cache-");
    const raceBinDir = makeTempDir("gamestudio-race-bin-");
    const raceMarker = path.join(raceArtDir, "cli-spawned.marker");

    execFileSync("git", ["init", "-b", "main", raceRepoDir], { stdio: "pipe" });
    execFileSync("git", ["config", "user.email", "race@gamestudio.local"], {
      cwd: raceRepoDir,
      stdio: "pipe",
    });
    execFileSync("git", ["config", "user.name", "Race Bot"], {
      cwd: raceRepoDir,
      stdio: "pipe",
    });
    fs.writeFileSync(path.join(raceRepoDir, "README.md"), "# Race\n", "utf8");
    execFileSync("git", ["add", "README.md"], { cwd: raceRepoDir, stdio: "pipe" });
    execFileSync("git", ["commit", "-m", "init"], { cwd: raceRepoDir, stdio: "pipe" });

    const markerCli = writeExecutableScript(
      raceBinDir,
      "codex-marker",
      `
const fs = require("node:fs");
fs.writeFileSync(${JSON.stringify(raceMarker)}, "spawned");
console.log(JSON.stringify({ type: "turn.completed" }));
      `,
    );

    const receivedFromRunner: RunnerToServerMessage[] = [];
    const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await new Promise<void>((resolve) => wss.once("listening", resolve));
    cleanups.push(
      () =>
        new Promise<void>((resolve) => {
          wss.close(() => resolve());
        }),
    );

    const wssAddr = wss.address() as { port: number };
    const raceRunId = "race-run-1";
    let sentCancel = false;

    wss.on("connection", (ws) => {
      ws.on("message", (raw) => {
        const msg = JSON.parse(raw.toString("utf8")) as RunnerToServerMessage;
        receivedFromRunner.push(msg);
        if (msg.type === "runner.register" && !sentCancel) {
          sentCancel = true;
          const startMsg: ServerToRunnerMessage = {
            type: "run.start",
            runId: raceRunId,
            taskToken: "race-task-token",
            projectId: "proj-race",
            taskId: "task-race-1234",
            agentId: "codex",
            localPath: raceRepoDir,
            workspaceMode: "git_worktree",
            branchName: "studio/race-cancel-branch",
            briefMd: "Should be aborted before CLI spawn",
            skills: [],
          };
          ws.send(JSON.stringify(startMsg));
          // Send run.cancel immediately on the next tick while async createWorktree is in flight
          setImmediate(() => {
            const cancelMsg: ServerToRunnerMessage = {
              type: "run.cancel",
              runId: raceRunId,
              reason: "Cancelled during createWorktree",
            };
            ws.send(JSON.stringify(cancelMsg));
          });
        }
      });
    });

    const raceRunner = new RunnerAgent({
      config: createDefaultRunnerConfig({
        runnerName: "RaceRunner",
        serverUrl: `http://127.0.0.1:${wssAddr.port}`,
        runnerToken: "race-token",
        bridgePort: 0,
        cliPaths: { codex: markerCli },
        artifactsRoot: raceArtDir,
        cacheRoot: raceCacheDir,
        minFreeDiskBytes: 0,
        projects: [
          {
            projectId: "proj-race",
            projectSlug: "race-proj",
            localPath: raceRepoDir,
            repoKind: "git",
          },
        ],
      }),
    });
    cleanups.push(async () => {
      await raceRunner.stop();
    });

    await raceRunner.start();
    await raceRunner.waitForRegistered(5000);
    await new Promise((resolve) => setTimeout(resolve, 400));

    expect(fs.existsSync(raceMarker)).toBe(false);
    expect(
      receivedFromRunner.some(
        (m) => m.type === "run.started" || m.type === "run.failed",
      ),
    ).toBe(false);
    expect(raceRunner.getActiveRunIds()).toEqual([]);

    const wtRoot = path.join(raceArtDir, "worktrees");
    if (fs.existsSync(wtRoot)) {
      expect(fs.readdirSync(wtRoot)).toEqual([]);
    }
    const wtList = execFileSync("git", ["worktree", "list", "--porcelain"], {
      cwd: raceRepoDir,
      encoding: "utf8",
    });
    expect(wtList.match(/^worktree /gm)?.length ?? 0).toBe(1);
  }, 20000);

  it("inspects local game repo paths, scans .agents/skills, and syncs them into project capabilities", async () => {
    const { httpBase, cookie } = await startRealServer();

    const localGameDir = makeTempDir("gamestudio-inspect-repo-");
    fs.mkdirSync(path.join(localGameDir, ".git"), { recursive: true });
    fs.mkdirSync(path.join(localGameDir, "ProjectSettings"), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(localGameDir, "ProjectSettings", "ProjectVersion.txt"),
      "m_EditorVersion: 2022.3.10f1\n",
    );
    fs.writeFileSync(
      path.join(localGameDir, "AGENTS.md"),
      "# MyTD Rules\nUse unitycli verify.",
    );

    const skill1Dir = path.join(localGameDir, ".agents", "skills", "fui-cli");
    const skill2Dir = path.join(
      localGameDir,
      ".agents",
      "skills",
      "combat-sim-report",
    );
    fs.mkdirSync(skill1Dir, { recursive: true });
    fs.mkdirSync(skill2Dir, { recursive: true });
    fs.writeFileSync(
      path.join(skill1Dir, "SKILL.md"),
      `---\nname: fui-cli\ndescription: UI 界面原型到 UGUI Prefab 自动化\n---\n# FUI\n使用 unitycli 执行 ui.web_to_ugui_prefab。`,
    );
    fs.writeFileSync(
      path.join(skill2Dir, "SKILL.md"),
      `---\nname: combat-sim-report\ndescription: 战斗心流模拟回归\n---\n# Sim\n调用 battle_sim 并校验 excel-config 数据。`,
    );

    const runner = await createRunnerWithToken(httpBase, cookie, {
      name: "InspectRunner",
      cliPaths: { codex: process.execPath },
      projects: [],
    });

    const runnersList = await apiJson<{
      runners: Array<{ id: string; name: string }>;
    }>(httpBase, cookie, "/api/runners");
    const runnerId = runnersList.body.runners.find(
      (r) => r.name === "InspectRunner",
    )!.id;

    // 1. 直接调用路径探测接口验证识别 Unity + Git + AGENTS.md + 2 个本地 Skill
    const inspectRes = await apiJson<{
      inspection: {
        exists: boolean;
        isDirectory: boolean;
        isGitRepo: boolean;
        detectedEngine: string;
        hasAgentsMd: boolean;
        discoveredSkills: Array<{
          slug: string;
          category: string;
          requiredLocks: string[];
        }>;
      };
    }>(httpBase, cookie, `/api/runners/${runnerId}/inspect-path`, {
      method: "POST",
      body: JSON.stringify({ localPath: localGameDir, scanSkills: true }),
    });
    expect(inspectRes.status).toBe(200);
    expect(inspectRes.body.inspection.exists).toBe(true);
    expect(inspectRes.body.inspection.isGitRepo).toBe(true);
    expect(inspectRes.body.inspection.detectedEngine).toBe("unity");
    expect(inspectRes.body.inspection.hasAgentsMd).toBe(true);
    expect(inspectRes.body.inspection.discoveredSkills).toHaveLength(2);
    const fuiSkill = inspectRes.body.inspection.discoveredSkills.find(
      (s) => s.slug === "fui-cli",
    )!;
    expect(fuiSkill.category).toBe("art");
    expect(fuiSkill.requiredLocks).toContain("unity-editor");

    // 2. 通过 quick-setup 一步建项目 + 绑目录 + 导入能力包
    const quickRes = await apiJson<{
      project: { id: string; slug: string };
      syncedSkills: Array<{ slug: string; sourceKind: string }>;
    }>(httpBase, cookie, "/api/projects/quick-setup", {
      method: "POST",
      body: JSON.stringify({
        name: "MyUnityTD",
        slug: "my-unity-td",
        engineType: "unity",
        runnerId,
        localPath: localGameDir,
        syncLocalSkills: true,
      }),
    });
    expect(quickRes.status).toBe(201);
    expect(quickRes.body.syncedSkills).toHaveLength(2);
    expect(quickRes.body.syncedSkills.every((s) => s.sourceKind === "local_sync")).toBe(true);

    // 3. 幂等再次触发项目级 sync-local-skills 不重复新增
    const resyncRes = await apiJson<{
      createdCount: number;
      updatedCount: number;
    }>(
      httpBase,
      cookie,
      `/api/projects/${quickRes.body.project.id}/sync-local-skills`,
      { method: "POST", body: "{}" },
    );
    expect(resyncRes.status).toBe(200);
    expect(resyncRes.body.createdCount).toBe(0);
    expect(resyncRes.body.updatedCount).toBe(2);

    await runner.stop();
  }, 20000);
});
