import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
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

    await waitFor(async () => {
      const { body } = await apiJson<{
        task: { status: string };
        blockers: Array<{ category: string; status: string }>;
      }>(httpBase, cookie, `/api/tasks/${taskCBody.task.id}`);
      return (
        body.task.status === "blocked" &&
        body.blockers.some(
          (b) => b.category === "spec_conflict" && b.status === "open",
        )
      );
    }, 20000);

    const askerLogLines = fs
      .readFileSync(path.join(stateDir, "qa-asker-results.log"), "utf8")
      .trim()
      .split("\n")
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
});
