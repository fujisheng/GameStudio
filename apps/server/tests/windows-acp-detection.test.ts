import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import {
  buildSanitizedAcpEnv,
  evaluatePermissionRequest,
} from "../src/scheduling/acp-client.js";
import {
  AcpProviderRegistry,
  getBuiltinProviderCandidatePaths,
  resolveExecutablePath,
} from "../src/scheduling/acp-provider-registry.js";
import {
  buildWindowsCmdCommandLine,
  isDirectEntryPoint,
  resolvePlatformSpawnSpec,
} from "../src/scheduling/process-spawn.js";
import { WORKER_SANDBOX_POLICY } from "../src/scheduling/runtime-driver.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir());

const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix = "gs-win-acp-"): string {
  fs.mkdirSync(TEMP_BASE, { recursive: true });
  const dir = fs.mkdtempSync(path.join(TEMP_BASE, prefix));
  cleanups.push(async () => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

function writeDummyFile(filePath: string, content: string | Buffer = ""): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
}

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
});

describe("Windows ACP Binary Detection, Spawn Wrapper & Startup Resilience (TDD)", () => {
  it("resolves .exe, .cmd, and .bat from Windows semicolon PATH and skips POSIX shims / .ps1", () => {
    const tmp = createTempDir();
    const binDir1 = path.join(tmp, "npm");
    const binDir2 = path.join(tmp, "native");

    // 1. npm-style directory has extensionless POSIX shell shim + .ps1 + .cmd
    writeDummyFile(path.join(binDir1, "opencode"), "#!/bin/sh\nexec node opencode.js\n");
    writeDummyFile(path.join(binDir1, "opencode.ps1"), "Write-Host hi\n");
    writeDummyFile(path.join(binDir1, "opencode.cmd"), "@echo off\r\n");

    const envCmd: NodeJS.ProcessEnv = {
      PATH: `${binDir1}`,
      PATHEXT: ".COM;.EXE;.BAT;.CMD;.PS1",
    };
    const resolvedCmd = resolveExecutablePath("opencode", [], undefined, {
      platform: "win32",
      env: envCmd,
      pathDelimiter: ";",
    });
    expect(resolvedCmd).toBe(path.join(binDir1, "opencode.cmd"));

    // 2. .bat resolves when neither .exe nor .cmd exists
    writeDummyFile(path.join(binDir1, "mytool.bat"), "@echo off\r\n");
    expect(
      resolveExecutablePath("mytool", [], undefined, {
        platform: "win32",
        env: envCmd,
        pathDelimiter: ";",
      }),
    ).toBe(path.join(binDir1, "mytool.bat"));

    // 3. Prefers .exe over .cmd in the same folder even if .cmd appears earlier in PATHEXT
    writeDummyFile(path.join(binDir1, "agy.cmd"), "@echo off\r\n");
    writeDummyFile(path.join(binDir1, "agy.exe"), Buffer.from([0x4d, 0x5a, 0x90, 0x00]));
    expect(
      resolveExecutablePath("agy", [], undefined, {
        platform: "win32",
        env: { PATH: binDir1, PATHEXT: ".CMD;.BAT;.EXE" },
        pathDelimiter: ";",
      }),
    ).toBe(path.join(binDir1, "agy.exe"));

    // 4. Skips earlier directory containing only .ps1 and extensionless shebang shim, finds later .exe
    const shimOnlyDir = path.join(tmp, "shim-only");
    writeDummyFile(path.join(shimOnlyDir, "clix"), "#!/usr/bin/env node\n");
    writeDummyFile(path.join(shimOnlyDir, "clix.ps1"), "# ps1");
    writeDummyFile(path.join(binDir2, "clix.exe"), Buffer.from([0x4d, 0x5a, 0x00]));
    expect(
      resolveExecutablePath("clix", [], undefined, {
        platform: "win32",
        env: { PATH: `${shimOnlyDir};${binDir2}`, PATHEXT: ".EXE;.CMD" },
        pathDelimiter: ";",
      }),
    ).toBe(path.join(binDir2, "clix.exe"));
  });

  it("reads mixed-case Path env var, strips quotes, expands extensions on candidates/absolute commands, and uses whereFallback", () => {
    const tmp = createTempDir();
    const quotedDir = path.join(tmp, "Quoted Bin Dir");
    const candDir = path.join(tmp, "cand");
    const absBase = path.join(tmp, "abs", "agy");

    writeDummyFile(path.join(quotedDir, "opencode.cmd"), "@echo off\r\n");
    writeDummyFile(path.join(candDir, "fallbacktool.exe"), Buffer.from([0x4d, 0x5a]));
    writeDummyFile(`${absBase}.cmd`, "@echo off\r\n");

    // Mixed-case `Path` + quoted PATH entry
    expect(
      resolveExecutablePath("opencode", [], undefined, {
        platform: "win32",
        env: { Path: `"${quotedDir}";;` },
        pathDelimiter: ";",
      }),
    ).toBe(path.join(quotedDir, "opencode.cmd"));

    // Extensionless candidatePath expanded to .exe
    expect(
      resolveExecutablePath(
        "fallbacktool",
        [path.join(candDir, "fallbacktool")],
        "",
        {
          platform: "win32",
          env: { Path: "" },
          pathDelimiter: ";",
        },
      ),
    ).toBe(path.join(candDir, "fallbacktool.exe"));

    // Extensionless absolute command expanded to .cmd
    expect(
      resolveExecutablePath(absBase, [], "", {
        platform: "win32",
        env: { PATH: "" },
        pathDelimiter: ";",
      }),
    ).toBe(`${absBase}.cmd`);

    // whereFallback filters out .ps1 / shebang shims and ranks .exe above .cmd
    const whereDir = path.join(tmp, "where");
    const badShim = path.join(whereDir, "agy");
    const ps1File = path.join(whereDir, "agy.ps1");
    const cmdFile = path.join(whereDir, "agy.cmd");
    const exeFile = path.join(whereDir, "agy.exe");
    writeDummyFile(badShim, "#!/bin/sh\n");
    writeDummyFile(ps1File, "# ps1\n");
    writeDummyFile(cmdFile, "@echo off\r\n");
    writeDummyFile(exeFile, Buffer.from([0x4d, 0x5a]));

    expect(
      resolveExecutablePath("agy", [], "", {
        platform: "win32",
        env: { PATH: "" },
        pathDelimiter: ";",
        whereFallback: () => [badShim, ps1File, cmdFile, exeFile],
      }),
    ).toBe(exeFile);
  });

  it("generates Windows builtin candidatePaths for opencode and agy across standard install dirs", () => {
    const tmp = createTempDir();
    const homeDir = path.join(tmp, "Users", "Dev");
    const appData = path.join(homeDir, "AppData", "Roaming");
    const localAppData = path.join(homeDir, "AppData", "Local");
    const winEnv: NodeJS.ProcessEnv = {
      USERPROFILE: homeDir,
      APPDATA: appData,
      LOCALAPPDATA: localAppData,
      ProgramFiles: path.join(tmp, "Program Files"),
      "ProgramFiles(x86)": path.join(tmp, "Program Files (x86)"),
      SCOOP: path.join(homeDir, "scoop"),
      PNPM_HOME: path.join(localAppData, "pnpm"),
      BUN_INSTALL: path.join(homeDir, ".bun"),
    };

    const ocCandidates = getBuiltinProviderCandidatePaths("opencode", {
      platform: "win32",
      env: winEnv,
      homeDir,
    });
    expect(ocCandidates).toEqual(
      expect.arrayContaining([
        path.join(homeDir, ".opencode", "bin", "opencode"),
        path.join(appData, "npm", "opencode"),
        path.join(localAppData, "pnpm", "opencode"),
        path.join(homeDir, "scoop", "shims", "opencode"),
        path.join(homeDir, ".bun", "bin", "opencode"),
      ]),
    );

    const agyCandidates = getBuiltinProviderCandidatePaths("agy", {
      platform: "win32",
      env: winEnv,
      homeDir,
    });
    expect(agyCandidates).toEqual(
      expect.arrayContaining([
        path.join(localAppData, "Programs", "Antigravity", "bin", "agy"),
        path.join(homeDir, ".antigravity", "bin", "agy"),
        path.join(homeDir, ".gemini", "antigravity-cli", "bin", "agy"),
        path.join(appData, "npm", "agy"),
      ]),
    );

    // Real resolution against empty PATH hits candidatePaths automatically
    const ocRealBin = path.join(appData, "npm", "opencode.cmd");
    const agyRealBin = path.join(
      localAppData,
      "Programs",
      "Antigravity",
      "bin",
      "agy.exe",
    );
    writeDummyFile(path.join(appData, "npm", "opencode"), "#!/bin/sh\n");
    writeDummyFile(ocRealBin, "@echo off\r\n");
    writeDummyFile(agyRealBin, Buffer.from([0x4d, 0x5a]));

    expect(
      resolveExecutablePath("opencode", ocCandidates, "", {
        platform: "win32",
        env: { ...winEnv, PATH: "" },
        pathDelimiter: ";",
      }),
    ).toBe(ocRealBin);
    expect(
      resolveExecutablePath("agy", agyCandidates, "", {
        platform: "win32",
        env: { ...winEnv, PATH: "" },
        pathDelimiter: ";",
      }),
    ).toBe(agyRealBin);
  });

  it("wraps .cmd/.bat spawns via ComSpec with verbatim quoting, spawns .exe directly, and leaves POSIX untouched", () => {
    const cmdLine = buildWindowsCmdCommandLine(
      "C:\\Users\\Alice & Bob\\AppData\\Roaming\\npm\\opencode.cmd",
      ["acp", "--label", "a b&c"],
    );
    expect(cmdLine).toBe(
      '""C:\\Users\\Alice & Bob\\AppData\\Roaming\\npm\\opencode.cmd" acp --label "a b&c""',
    );

    const batchSpec = resolvePlatformSpawnSpec(
      "C:\\Users\\Alice Smith\\AppData\\Roaming\\npm\\agy.cmd",
      ["acp", "--flag", "foo bar"],
      {
        platform: "win32",
        env: { ComSpec: "C:\\Windows\\System32\\cmd.exe" },
      },
    );
    expect(batchSpec).toEqual({
      command: "C:\\Windows\\System32\\cmd.exe",
      args: [
        "/d",
        "/s",
        "/c",
        '""C:\\Users\\Alice Smith\\AppData\\Roaming\\npm\\agy.cmd" acp --flag "foo bar""',
      ],
      windowsHide: true,
      windowsVerbatimArguments: true,
      usesCmdWrapper: true,
    });

    const exeSpec = resolvePlatformSpawnSpec(
      "C:\\Program Files\\Antigravity\\bin\\agy.exe",
      ["acp"],
      { platform: "win32", env: {} },
    );
    expect(exeSpec).toEqual({
      command: "C:\\Program Files\\Antigravity\\bin\\agy.exe",
      args: ["acp"],
      windowsHide: true,
      windowsVerbatimArguments: false,
      usesCmdWrapper: false,
    });

    const posixSpec = resolvePlatformSpawnSpec("/usr/local/bin/agy", ["acp"], {
      platform: "darwin",
      env: {},
    });
    expect(posixSpec).toEqual({
      command: "/usr/local/bin/agy",
      args: ["acp"],
      windowsHide: false,
      windowsVerbatimArguments: false,
      usesCmdWrapper: false,
    });

    expect(() =>
      buildWindowsCmdCommandLine("C:\\npm\\opencode.cmd", ["acp\r\ncalc.exe"]),
    ).toThrow(/invalid/i);
  });

  it("handles case-insensitive env sanitization, workspace containment, and direct entry check on Windows", () => {
    const sanitized = buildSanitizedAcpEnv(
      {
        Path: "C:\\Windows\\System32",
        orca_agent_session_id: "leak-1",
        ANTIGRAVITY_SOURCE_METADATA: "leak-2",
        ComSpec: "C:\\Windows\\System32\\cmd.exe",
      },
      { PATH: "C:\\Users\\Dev\\bin;C:\\Windows\\System32", XDG_CONFIG_HOME: "C:\\cfg" },
      "win32",
    );
    expect(sanitized.orca_agent_session_id).toBeUndefined();
    expect(sanitized.ANTIGRAVITY_SOURCE_METADATA).toBeUndefined();
    expect(sanitized.Path).toBeUndefined();
    expect(sanitized.PATH).toBe("C:\\Users\\Dev\\bin;C:\\Windows\\System32");
    expect(sanitized.ComSpec).toBe("C:\\Windows\\System32\\cmd.exe");

    // Case-insensitive workspace containment check
    const tmp = createTempDir();
    const rootLower = path.join(tmp, "MyRepo");
    fs.mkdirSync(path.join(rootLower, "src"), { recursive: true });
    const policy = {
      ...WORKER_SANDBOX_POLICY,
      allowedWorkspaceRoot: rootLower,
    };
    const mixedCaseTarget = path.join(rootLower.toUpperCase(), "src", "main.ts");
    const winPerm = evaluatePermissionRequest(
      policy,
      {
        toolCall: { kind: "edit", rawInput: { filePath: mixedCaseTarget } },
        options: [{ optionId: "allow_1", kind: "allow_once" }],
      },
      "win32",
    );
    expect(winPerm.allowed).toBe(true);

    // Direct entry check ignores drive-letter case differences on Windows
    const scriptPath = path.join(tmp, "dist", "mcp-stdio-bridge.js");
    const upperUrl = pathToFileURL(scriptPath).href;
    const altCaseArgv =
      scriptPath === scriptPath.toUpperCase()
        ? scriptPath.toLowerCase()
        : scriptPath.toUpperCase();
    expect(isDirectEntryPoint(upperUrl, altCaseArgv, "win32")).toBe(true);
  });

  it("isolates probeOne failures, treats partial session/new timeout after initialize as available, recovers quickly via short failure TTL, and uses isolated probe cwd", async () => {
    const tmp = createTempDir();
    const cwdLog = path.join(tmp, "probe-cwd.log");
    const healthyScript = path.join(tmp, "healthy-acp.cjs");
    const degradedScript = path.join(tmp, "degraded-acp.cjs");
    const flakyFlag = path.join(tmp, "flaky-ready.flag");
    const flakyScript = path.join(tmp, "flaky-acp.cjs");

    fs.writeFileSync(
      healthyScript,
      `
const fs = require("node:fs");
let buf = "";
function send(o) { process.stdout.write(JSON.stringify(o) + "\\n"); }
process.stdin.on("data", (chunk) => {
  buf += chunk.toString();
  for (;;) {
    const idx = buf.indexOf("\\n");
    if (idx < 0) break;
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentCapabilities: {}, agentInfo: { name: "Healthy", version: "2.0.0" } } });
    } else if (msg.method === "session/new") {
      fs.appendFileSync(${JSON.stringify(cwdLog)}, String(msg.params?.cwd || "") + "\\n");
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          sessionId: "s-ok",
          configOptions: [{ id: "model", category: "model", currentValue: "m1", options: [{ value: "m1", name: "M1" }] }]
        }
      });
    }
  }
});
`,
      "utf8",
    );

    // Initialize succeeds, session/new errors once -> provider should STILL be available: true
    fs.writeFileSync(
      degradedScript,
      `
let buf = "";
function send(o) { process.stdout.write(JSON.stringify(o) + "\\n"); }
process.stdin.on("data", (chunk) => {
  buf += chunk.toString();
  for (;;) {
    const idx = buf.indexOf("\\n");
    if (idx < 0) break;
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentCapabilities: {}, agentInfo: { name: "DegradedInitOk", version: "1.9.0" } } });
    } else if (msg.method === "session/new") {
      send({ jsonrpc: "2.0", id: msg.id, error: { code: -32000, message: "temporary model discovery error" } });
    }
  }
});
`,
      "utf8",
    );

    // Initially exits with code 1 until flakyFlag exists
    fs.writeFileSync(
      flakyScript,
      `
const fs = require("node:fs");
if (!fs.existsSync(${JSON.stringify(flakyFlag)})) {
  process.stderr.write("cold start transient failure\\n");
  process.exit(1);
}
let buf = "";
function send(o) { process.stdout.write(JSON.stringify(o) + "\\n"); }
process.stdin.on("data", (chunk) => {
  buf += chunk.toString();
  for (;;) {
    const idx = buf.indexOf("\\n");
    if (idx < 0) break;
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentCapabilities: {}, agentInfo: { name: "FlakyRecovered", version: "3.0.0" } } });
    } else if (msg.method === "session/new") {
      send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "s-rec", configOptions: [] } });
    }
  }
});
`,
      "utf8",
    );

    // 1. Synchronous spawn failure on one provider does NOT fail discoverAll() for healthy siblings
    const regMixed = new AcpProviderRegistry({
      skipDefaultBuiltins: true,
      cacheTtlMs: 300_000,
      failureCacheTtlMs: 50,
    });
    const fakeNonRunnable = path.join(tmp, "broken-spawn-target");
    writeDummyFile(fakeNonRunnable, "not executable");
    fs.chmodSync(fakeNonRunnable, 0o755);

    regMixed.registerProvider({
      id: "broken-target",
      displayName: "Broken Target",
      command: fakeNonRunnable,
      args: [],
    });
    regMixed.registerProvider({
      id: "healthy-cli",
      displayName: "Healthy CLI",
      command: process.execPath,
      args: [healthyScript],
    });
    regMixed.registerProvider({
      id: "degraded-cli",
      displayName: "Degraded CLI",
      command: process.execPath,
      args: [degradedScript],
    });

    const mixedRes = await regMixed.discoverAll({ forceRefresh: true });
    const healthyInfo = mixedRes.find((p) => p.id === "healthy-cli");
    const degradedInfo = mixedRes.find((p) => p.id === "degraded-cli");
    const brokenInfo = mixedRes.find((p) => p.id === "broken-target");

    expect(brokenInfo?.available).toBe(false);
    expect(healthyInfo?.available).toBe(true);
    expect(healthyInfo?.models).toEqual([
      { id: "m1", name: "M1", authStatus: "unknown" },
    ]);
    // Degraded model enumeration after successful initialize must STILL be available: true
    expect(degradedInfo?.available).toBe(true);
    expect(degradedInfo?.version).toBe("1.9.0");

    // Verify probeOne created an isolated temp directory (not shared os.tmpdir()) and cleaned it up
    const recordedCwd = fs.readFileSync(cwdLog, "utf8").trim().split(/\r?\n/)[0]!;
    expect(path.basename(recordedCwd)).toMatch(/^gs-acp-probe-cwd-/);
    expect(fs.existsSync(recordedCwd)).toBe(false);

    // 2. Short failureCacheTtlMs allows quick automatic recovery without waiting 5 minutes
    const regRecover = new AcpProviderRegistry({
      skipDefaultBuiltins: true,
      cacheTtlMs: 300_000,
      failureCacheTtlMs: 40,
    });
    regRecover.registerProvider({
      id: "flaky-cli",
      displayName: "Flaky CLI",
      command: process.execPath,
      args: [flakyScript],
    });

    const firstAttempt = await regRecover.discoverAll();
    expect(firstAttempt[0]?.available).toBe(false);

    // Flip flag and wait > failureCacheTtlMs (40ms) -> non-forced discoverAll() must re-probe!
    fs.writeFileSync(flakyFlag, "ready", "utf8");
    await new Promise((r) => setTimeout(r, 80));

    const secondAttempt = await regRecover.discoverAll();
    expect(secondAttempt[0]?.available).toBe(true);
    expect(secondAttempt[0]?.version).toBe("3.0.0");
  });

  it("forwards ?refresh=1 on GET /api/runtime/status to driver.checkHealth(true)", async () => {
    const tmp = createTempDir();
    const fakeDriver = new FakeAcpDriver();
    const checkHealthSpy = vi.spyOn(fakeDriver, "checkHealth");

    const config = loadServerConfig({
      ...process.env,
      STUDIO_DATA_DIR: path.join(tmp, "data"),
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "test-password-123",
      STUDIO_TOKEN_SECRET: "win-acp-route-secret-0123456789ab",
    });

    const server = await buildServer(config, { runtimeDriver: fakeDriver });
    const httpBase = await server.app.listen({ port: 0, host: "127.0.0.1" });
    cleanups.push(async () => {
      await server.close();
    });

    const loginRes = await fetch(`${httpBase}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "test-password-123" }),
    });
    const cookie = loginRes.headers.get("set-cookie")?.split(";")[0] ?? "";

    const normalRes = await fetch(`${httpBase}/api/runtime/status`, {
      headers: { Cookie: cookie },
    });
    expect(normalRes.status).toBe(200);
    expect(checkHealthSpy).toHaveBeenLastCalledWith(false);

    const refreshRes = await fetch(`${httpBase}/api/runtime/status?refresh=1`, {
      headers: { Cookie: cookie },
    });
    expect(refreshRes.status).toBe(200);
    expect(checkHealthSpy).toHaveBeenLastCalledWith(true);
  });
});
