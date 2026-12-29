import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase, runMigrations } from "../src/db/database.js";
import {
  AcpClient,
  AcpProviderStreamError,
  AcpRpcError,
  evaluatePermissionRequest,
} from "../src/scheduling/acp-client.js";
import {
  AcpProviderRegistry,
  annotateProviderModelsAuthStatus,
  detectOpenCodeLocalAuthAndConfig,
  extractUserOpenCodeProviderConfig,
  resolveProviderReadOnlySandboxLevel,
  selectPreferredDefaultModel,
  writeOpenCodeCoordinatorConfig,
  writeOpenCodeReadOnlyWorkerConfig,
} from "../src/scheduling/acp-provider-registry.js";
import { AcpRuntimeDriver } from "../src/scheduling/acp-runtime-driver.js";
import { WORKER_READONLY_SANDBOX_POLICY } from "../src/scheduling/runtime-driver.js";
import { SchedulingMcpGateway } from "../src/scheduling/scheduling-mcp-gateway.js";
import { WorkspaceManager } from "../src/scheduling/workspace/index.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

describe("Wave 2B: 5-Layer Real Read-Only Sandbox, Windows OpenCode Auth Parity & AcpRpcError Redaction", () => {
  let tmpRoot: string;
  let dataDir: string;
  let repoDir: string;
  let db: Database.Database;

  beforeEach(() => {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-w2b-ro-"));
    dataDir = path.join(tmpRoot, "data");
    repoDir = path.join(tmpRoot, "repo");
    fs.mkdirSync(repoDir, { recursive: true });
    git(repoDir, ["init", "-q", "-b", "main"]);
    git(repoDir, ["config", "user.email", "test@gamestudio.local"]);
    git(repoDir, ["config", "user.name", "GameStudio Test"]);
    fs.writeFileSync(path.join(repoDir, "README.md"), "# ReadOnly Test\n", "utf8");
    fs.writeFileSync(path.join(repoDir, ".env"), "API_KEY=sk-ant-secret1234567890\n", "utf8");
    git(repoDir, ["add", "."]);
    git(repoDir, ["commit", "-q", "-m", "init"]);

    db = openDatabase(dataDir);
    runMigrations(db);
    const now = Date.now();
    db.prepare(
      `INSERT INTO projects (id, slug, name, description, engine_type, settings_json, created_at, updated_at)
       VALUES ('proj-ro', 'proj-ro', 'ProjRO', 'Readonly test', 'web', ?, ?, ?)`,
    ).run(JSON.stringify({ localPath: repoDir }), now, now);
  });

  afterEach(() => {
    db?.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("1. enforces strict Default-Deny allowlist for WORKER_READONLY_SANDBOX_POLICY", () => {
    const skillsDir = path.join(tmpRoot, "skills");
    fs.mkdirSync(skillsDir, { recursive: true });
    const policy = {
      ...WORKER_READONLY_SANDBOX_POLICY,
      allowedWorkspaceRoot: repoDir,
      allowedReadOnlyPaths: [skillsDir],
    };

    const opts = [
      { optionId: "allow_once", kind: "allow_once" },
      { optionId: "reject_once", kind: "reject_once" },
    ];

    // Safe read inside projectRoot and skillsDir allowed
    expect(
      evaluatePermissionRequest(policy, {
        toolCall: { kind: "read", rawInput: { path: "README.md" } },
        options: opts,
      }).allowed,
    ).toBe(true);
    expect(
      evaluatePermissionRequest(policy, {
        toolCall: { kind: "read", rawInput: { path: path.join(skillsDir, "guide.md") } },
        options: opts,
      }).allowed,
    ).toBe(true);

    // Allowlisted readonly MCP tools allowed
    for (const toolName of [
      "worker_read_context",
      "worker_search_session",
      "worker_report",
      "worker_check_inputs",
      "worker_handback",
      "gs-worker:workspace_list_repo_tree",
      "mcp__gs-worker__workspace_read_repo_file",
      "workspace_search_repo",
      "workspace_git_info",
      "workspace_request_upgrade",
    ]) {
      expect(
        evaluatePermissionRequest(policy, {
          toolCall: { kind: "other", name: toolName },
          options: opts,
        }).allowed,
      ).toBe(true);
    }

    // Write, shell, web, subagent, secret paths, .git/, escapes, and UNKNOWN tools DENIED
    for (const denied of [
      { kind: "write", rawInput: { path: "README.md" } },
      { kind: "edit", rawInput: { path: "README.md" } },
      { kind: "patch", rawInput: { path: "README.md" } },
      { kind: "bash", rawInput: { command: "rm -rf /" } },
      { kind: "execute", rawInput: { command: "ls" } },
      { kind: "webfetch", rawInput: { url: "https://example.com" } },
      { kind: "task", name: "spawn_subagent" },
      { kind: "read", rawInput: { path: ".env" } },
      { kind: "read", rawInput: { path: ".git/config" } },
      { kind: "read", rawInput: { path: "../outside.txt" } },
      { kind: "other", name: "worker_request_merge" },
      { kind: "other", name: "workspace_expand_paths" },
      { kind: "other", name: "unknown_custom_mutator" },
    ]) {
      expect(
        evaluatePermissionRequest(policy, { toolCall: denied, options: opts }).allowed,
      ).toBe(false);
    }
  });

  it("2. AcpClient tightens clientCapabilities in readonly mode, preserves AcpRpcError.data, and redacts secrets everywhere", async () => {
    const capturePath = path.join(tmpRoot, "init-caps.json");
    const fakeCli = path.join(tmpRoot, "fake-acp.cjs");
    fs.writeFileSync(
      fakeCli,
      `const fs = require("node:fs");
let buf = "";
process.stdin.on("data", (chunk) => {
  buf += chunk.toString("utf8");
  for (;;) {
    const idx = buf.indexOf("\\n");
    if (idx < 0) break;
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      fs.writeFileSync(${JSON.stringify(capturePath)}, JSON.stringify(msg.params.clientCapabilities));
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } }) + "\\n");
    } else if (msg.method === "session/new") {
      process.stdout.write(JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        error: {
          code: -32000,
          message: "provider authentication required for sk-ant-1234567890abcdef",
          data: {
            providerID: "opencode",
            apiKey: "sk-proj-secretsecretsecret",
            detail: "Bearer abcdefghijklmnopqrstuvwxyz",
          },
        },
      }) + "\\n");
    }
  }
});
process.stdin.resume();
`,
      "utf8",
    );

    const client = new AcpClient({
      command: process.execPath,
      args: [fakeCli],
      cwd: repoDir,
      sandboxPolicy: {
        ...WORKER_READONLY_SANDBOX_POLICY,
        allowedWorkspaceRoot: repoDir,
      },
    });
    try {
      await client.initialize(5_000);
      const caps = JSON.parse(fs.readFileSync(capturePath, "utf8")) as {
        fs: { readTextFile: boolean; writeTextFile: boolean };
        terminal: boolean;
      };
      expect(caps.fs.readTextFile).toBe(true);
      expect(caps.fs.writeTextFile).toBe(false);
      expect(caps.terminal).toBe(false);

      let caught: unknown;
      try {
        await client.newSession({ cwd: repoDir, mcpServers: [] }, 5_000);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(AcpRpcError);
      const rpcErr = caught as AcpRpcError;
      expect(rpcErr.code).toBe(-32000);
      expect(rpcErr.message).toContain("provider authentication required");
      expect(rpcErr.message).not.toContain("sk-ant-1234567890abcdef");
      const dataObj = rpcErr.data as Record<string, unknown>;
      expect(dataObj.providerID).toBe("opencode");
      expect(dataObj.apiKey).toBe("[REDACTED]");
      expect(String(dataObj.detail)).not.toContain("abcdefghijklmnopqrstuvwxyz");
    } finally {
      await client.close();
    }

    const streamErr = new AcpProviderStreamError({
      category: "auth_failed",
      rawMessage: "token=sk-live-secret1234567890",
      providerId: "opencode",
      modelId: "opencode/x",
      source: "stderr",
    });
    expect(streamErr.message).not.toContain("sk-live-secret1234567890");
    expect(streamErr.rawMessage).not.toContain("sk-live-secret1234567890");

    // Verify stderr secret redaction on AcpClient close error
    const stderrCli = path.join(tmpRoot, "fake-stderr-acp.cjs");
    fs.writeFileSync(
      stderrCli,
      `process.stderr.write("fatal auth header Bearer superSecretBearerToken12345 and sk-ant-leakedkey999999\\n");
setTimeout(() => process.exit(1), 20);
`,
      "utf8",
    );
    const stderrClient = new AcpClient({
      command: process.execPath,
      args: [stderrCli],
      cwd: repoDir,
      sandboxPolicy: {
        ...WORKER_READONLY_SANDBOX_POLICY,
        allowedWorkspaceRoot: repoDir,
      },
    });
    let closeErrMsg = "";
    try {
      await stderrClient.initialize(5_000);
    } catch (err) {
      closeErrMsg = err instanceof Error ? err.message : String(err);
    } finally {
      await stderrClient.close();
    }
    expect(closeErrMsg).toContain("exited");
    expect(closeErrMsg).not.toContain("superSecretBearerToken12345");
    expect(closeErrMsg).not.toContain("sk-ant-leakedkey999999");
  });

  it("3. Windows OpenCode auth parity: %USERPROFILE%\\.opencode\\auth.json, no blind opencode/* auth, no unauthenticated non_free_fallback, and custom provider preservation", () => {
    const winHome = path.join(tmpRoot, "win-home");
    fs.mkdirSync(path.join(winHome, ".opencode"), { recursive: true });
    fs.writeFileSync(
      path.join(winHome, ".opencode", "auth.json"),
      JSON.stringify({ deepseek: { type: "api", key: "ds-win-key" } }),
      "utf8",
    );
    fs.mkdirSync(path.join(winHome, ".config", "opencode"), { recursive: true });
    fs.writeFileSync(
      path.join(winHome, ".config", "opencode", "opencode.json"),
      JSON.stringify({
        plugin: ["bad-plugin"],
        lsp: true,
        mcp: { leak: {} },
        provider: {
          "custom-deepseek": {
            options: { baseURL: "https://api.example.local/v1", apiKey: "k-custom" },
          },
        },
      }),
      "utf8",
    );

    const detected = detectOpenCodeLocalAuthAndConfig({
      platform: "win32",
      homeDir: winHome,
      env: { USERPROFILE: winHome },
    });
    expect(detected.authenticatedProviders.has("deepseek")).toBe(true);
    expect(detected.authenticatedProviders.has("custom-deepseek")).toBe(true);
    expect(detected.authenticatedProviders.has("opencode")).toBe(false);

    // Blind prefix === "opencode" must NOT be marked authenticated (unless free tier)
    const annotated = annotateProviderModelsAuthStatus(
      "opencode2",
      [
        { id: "opencode/paid-model", name: "Paid OpenCode" },
        { id: "opencode/big-pickle", name: "Big Pickle" },
        { id: "deepseek/deepseek-chat", name: "DeepSeek" },
      ],
      { authenticatedProviders: new Set(["deepseek"]) },
    );
    expect(annotated[0]?.authStatus).toBe("unauthenticated");
    expect(annotated[1]?.authStatus).toBe("authenticated");
    expect(annotated[2]?.authStatus).toBe("authenticated");

    // selectPreferredDefaultModel NEVER picks unauthenticated non_free_fallback when auth context is known
    const noAuth = selectPreferredDefaultModel(
      "unauth-provider/model-x",
      [
        { value: "unauth-provider/model-x", name: "Unauth X" },
        { value: "other-paid/model-y", name: "Other Paid" },
      ],
      {
        providerId: "opencode2",
        authenticatedProviders: ["deepseek"],
      },
    );
    expect(noAuth.modelId).toBeNull();
    expect(noAuth.reason).toBe("no_authenticated_model");

    // Custom provider block preserved symmetrically WITHOUT leaking plugins/lsp/mcp
    const providers = extractUserOpenCodeProviderConfig({
      platform: "win32",
      homeDir: winHome,
      env: { USERPROFILE: winHome },
    });
    expect(providers).toHaveProperty("custom-deepseek");

    const roDir = path.join(tmpRoot, "ro-cfg");
    const roCfg = writeOpenCodeReadOnlyWorkerConfig(roDir, "gs-worker", {
      platform: "win32",
      homeDir: winHome,
      env: { USERPROFILE: winHome },
    });
    expect(roCfg.modeId).toBe("gs-readonly-worker");
    const parsedRo = JSON.parse(roCfg.extraEnv.OPENCODE_CONFIG_CONTENT!) as {
      plugin: unknown[];
      lsp: boolean;
      mcp: Record<string, unknown>;
      provider: Record<string, unknown>;
      agent: { "gs-readonly-worker": { permission: Record<string, string> } };
    };
    expect(parsedRo.plugin).toEqual([]);
    expect(parsedRo.lsp).toBe(false);
    expect(parsedRo.mcp).toEqual({});
    expect(parsedRo.provider).toHaveProperty("custom-deepseek");
    expect(parsedRo.agent["gs-readonly-worker"].permission).toMatchObject({
      read: "allow",
      glob: "allow",
      grep: "allow",
      edit: "deny",
      write: "deny",
      bash: "deny",
      shell: "deny",
      webfetch: "deny",
      worktree: "deny",
    });

    const coordDir = path.join(tmpRoot, "coord-cfg");
    const coordCfg = writeOpenCodeCoordinatorConfig(coordDir, "gs-coord", {
      platform: "win32",
      homeDir: winHome,
      env: { USERPROFILE: winHome },
    });
    const parsedCoord = JSON.parse(coordCfg.extraEnv.OPENCODE_CONFIG_CONTENT!) as {
      provider: Record<string, unknown>;
    };
    expect(parsedCoord.provider).toHaveProperty("custom-deepseek");
  });

  it("4. AcpRuntimeDriver injects readonly config + TMPDIR, strips write plugin CLI env, forbids auto/build switch, and falls back for unverified providers", async () => {
    const capturedEnvPath = path.join(tmpRoot, "worker-env.json");
    const capturedModePath = path.join(tmpRoot, "worker-modes.json");
    const fakeCli = path.join(tmpRoot, "fake-ro-worker.cjs");
    fs.writeFileSync(
      fakeCli,
      `const fs = require("node:fs");
const modeChanges = [];
fs.writeFileSync(${JSON.stringify(capturedEnvPath)}, JSON.stringify({
  TMPDIR: process.env.TMPDIR || "",
  TEMP: process.env.TEMP || "",
  TMP: process.env.TMP || "",
  OPENCODE_CONFIG: process.env.OPENCODE_CONFIG || "",
  GS_PREVIEW_ENDPOINT: process.env.GS_PREVIEW_ENDPOINT || "",
  GS_BROWSER_ENDPOINT: process.env.GS_BROWSER_ENDPOINT || "",
}));
let buf = "";
process.stdin.on("data", (chunk) => {
  buf += chunk.toString("utf8");
  for (;;) {
    const idx = buf.indexOf("\\n");
    if (idx < 0) break;
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } }) + "\\n");
    } else if (msg.method === "session/new") {
      process.stdout.write(JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          sessionId: "ro-sess-1",
          configOptions: [
            {
              id: "mode",
              category: "mode",
              currentValue: "build",
              options: [
                { value: "auto", name: "Auto" },
                { value: "build", name: "Build" },
                { value: "gs-readonly-worker", name: "ReadOnly" },
                { value: "plan", name: "Plan" },
              ],
            },
          ],
        },
      }) + "\\n");
    } else if (msg.method === "session/set_config_option") {
      modeChanges.push(msg.params);
      fs.writeFileSync(${JSON.stringify(capturedModePath)}, JSON.stringify(modeChanges));
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { configOptions: [] } }) + "\\n");
    } else if (msg.method === "session/prompt") {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } }) + "\\n");
    }
  }
});
process.stdin.resume();
`,
      "utf8",
    );

    const registry = new AcpProviderRegistry({ skipDefaultBuiltins: true });
    registry.registerProvider({
      id: "opencode2",
      displayName: "OpenCode ACP",
      command: process.execPath,
      args: [fakeCli],
      readOnlySandboxLevel: "strict",
      readOnlyModeId: "gs-readonly-worker",
      configureReadOnlyWorkerWorkspace: (cfgDir, prefix) =>
        writeOpenCodeReadOnlyWorkerConfig(cfgDir, prefix, { homeDir: tmpRoot }),
    });
    registry.registerProvider({
      id: "custom-unverified",
      displayName: "Custom Unverified",
      command: process.execPath,
      args: [fakeCli],
    });
    expect(resolveProviderReadOnlySandboxLevel(registry.getProvider("opencode2"))).toBe("strict");
    expect(resolveProviderReadOnlySandboxLevel(registry.getProvider("custom-unverified"))).toBe("unverified");

    const wsMgr = new WorkspaceManager({
      db,
      dataDir,
      hasGitLfsOverride: async () => false,
      minFreeDiskGbOverride: 0,
    });
    const runtimeEnv = wsMgr.resolveWorkerRuntimeEnv("proj-ro", "tkt-ro-drv", 1);

    const gateway = new SchedulingMcpGateway({
      engine: {} as never,
      mergeQueue: {} as never,
      dataDir,
    });
    await gateway.start();
    const driver = new AcpRuntimeDriver({
      dataDir,
      registry,
      mcpGateway: gateway,
      env: {
        ...process.env,
        GS_PREVIEW_ENDPOINT: "http://127.0.0.1:9999",
        GS_BROWSER_ENDPOINT: "http://127.0.0.1:9998",
      },
    });

    try {
      const handle = await driver.startSession({
        projectId: "proj-ro",
        role: "worker",
        providerId: "opencode2",
        cwd: repoDir,
        ticketId: "tkt-ro-drv",
        accessMode: "readonly",
        runtimeEnv,
        sandboxPolicy: {
          ...WORKER_READONLY_SANDBOX_POLICY,
          allowedWorkspaceRoot: repoDir,
        },
        initialPrompt: "Summarize architecture",
      });
      expect(handle.sessionId).toBe("ro-sess-1");
      const env = JSON.parse(fs.readFileSync(capturedEnvPath, "utf8")) as Record<string, string>;
      expect(env.TMPDIR).toBe(runtimeEnv.tmpDir);
      expect(env.TEMP).toBe(runtimeEnv.tmpDir);
      expect(env.TMP).toBe(runtimeEnv.tmpDir);
      expect(env.OPENCODE_CONFIG).toBe(path.join(runtimeEnv.configDir, "opencode.json"));
      expect(env.GS_PREVIEW_ENDPOINT).toBe("");
      expect(env.GS_BROWSER_ENDPOINT).toBe("");

      const modes = JSON.parse(fs.readFileSync(capturedModePath, "utf8")) as Array<{
        configId: string;
        value: string;
      }>;
      expect(modes).toEqual([
        { sessionId: "ro-sess-1", configId: "mode", value: "gs-readonly-worker" },
      ]);

      // Layer 5: unverified provider auto-falls back to minimal sparse_worktree
      const now = Date.now();
      db.prepare(
        `INSERT OR IGNORE INTO scheduling_tickets (
           id, project_id, title, mandate, role_label, status, workspace_mode, created_at, updated_at
         ) VALUES ('tkt-unverified-1', 'proj-ro', 'Unverified RO', 'Analyze', 'Developer', 'queued', 'isolated_worktree', ?, ?)`,
      ).run(now, now);
      const fallbackLease = await wsMgr.prepareWorkspace({
        projectId: "proj-ro",
        projectRoot: repoDir,
        ticketId: "tkt-unverified-1",
        requestedMode: "shared_readonly",
        readOnlySandboxLevel: resolveProviderReadOnlySandboxLevel(
          registry.getProvider("custom-unverified"),
        ),
      });
      expect(fallbackLease.mode).toBe("sparse_worktree");
      expect(fallbackLease.accessMode).toBe("readonly");
      expect(fallbackLease.fallbackReason).toBe("provider_readonly_unverified");
      expect(fallbackLease.rootPath).not.toBe(fs.realpathSync(repoDir));
    } finally {
      await driver.close();
      await gateway.stop();
    }
  });
});
