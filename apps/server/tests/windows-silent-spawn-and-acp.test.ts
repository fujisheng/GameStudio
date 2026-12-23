import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import {
  AcpProviderRegistry,
  getBuiltinProviderCandidatePaths,
  resolveExecutablePath,
  shouldDeferLiveAcpProbeOnPassiveDiscovery,
  writeOpenCodeCoordinatorConfig,
} from "../src/scheduling/acp-provider-registry.js";
import { AcpRuntimeDriver } from "../src/scheduling/acp-runtime-driver.js";
import { WORKER_SANDBOX_POLICY } from "../src/scheduling/runtime-driver.js";
import { shouldEnableStartupWarmup } from "../src/scheduling/scheduling-orchestrator.js";
import {
  createAntigravityQuotaProbe,
  createCachedQuotaProbe,
} from "../src/services/subscription-quota-probes.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const tmpRoots: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpRoots.push(dir);
  return dir;
}

/** Builds a minimal valid Windows PE64 binary header with the requested Subsystem (2=GUI, 3=CUI). */
function makeMinimalPeBinary(subsystem: 2 | 3): Buffer {
  const buf = Buffer.alloc(0x140, 0);
  // DOS header magic "MZ"
  buf[0] = 0x4d;
  buf[1] = 0x5a;
  // e_lfanew at 0x3c -> 0x80
  buf.writeUInt32LE(0x80, 0x3c);
  // PE signature "PE\0\0" at 0x80
  buf.write("PE\0\0", 0x80, "ascii");
  // COFF FileHeader (20 bytes at 0x84..0x98): Machine AMD64, SizeOfOptionalHeader = 0xF0
  buf.writeUInt16LE(0x8664, 0x84);
  buf.writeUInt16LE(0x00f0, 0x94);
  // OptionalHeader starts at 0x98: Magic = PE32+ (0x20b)
  buf.writeUInt16LE(0x020b, 0x98);
  // Subsystem field is at OptionalHeader + 68 (0x44) -> 0x98 + 0x44 = 0xDC
  buf.writeUInt16LE(subsystem, 0xdc);
  return buf;
}

function collectSourceFiles(dir: string, exts: Set<string>): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "dist") continue;
      out.push(...collectSourceFiles(full, exts));
    } else if (exts.has(path.extname(entry.name))) {
      out.push(full);
    }
  }
  return out;
}

afterEach(() => {
  while (tmpRoots.length > 0) {
    const dir = tmpRoots.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Windows Silent Subprocess, GUI PE Filtering & Backoff Hygiene (TDD)", () => {
  it("skips Windows GUI PE executables (Subsystem=2) during ACP binary resolution and accepts CUI (Subsystem=3)", () => {
    const root = makeTempDir("gs-win-pe-");
    const guiDir = path.join(root, "gui-app");
    const cliDir = path.join(root, "cli-bin");
    fs.mkdirSync(guiDir, { recursive: true });
    fs.mkdirSync(cliDir, { recursive: true });

    const guiExe = path.join(guiDir, "opencode.exe");
    const cliExe = path.join(cliDir, "opencode.exe");
    fs.writeFileSync(guiExe, makeMinimalPeBinary(2));
    fs.writeFileSync(cliExe, makeMinimalPeBinary(3));

    // When GUI exe appears first in PATH, resolver MUST skip it and select the CUI CLI exe
    const resolved = resolveExecutablePath("opencode", [], `${guiDir};${cliDir}`, {
      platform: "win32",
      pathDelimiter: ";",
      env: { PATHEXT: ".EXE;.CMD;.BAT" },
      whereFallback: () => [],
    });
    expect(resolved).toBe(cliExe);

    // When ONLY a GUI exe exists, resolver MUST return null instead of launching a GUI desktop app as ACP CLI
    const guiOnly = resolveExecutablePath("opencode", [guiExe], "", {
      platform: "win32",
      pathDelimiter: ";",
      env: { PATHEXT: ".EXE;.CMD;.BAT" },
      whereFallback: () => [guiExe],
    });
    expect(guiOnly).toBeNull();

    // Builtin Windows candidate paths for opencode must not prioritize Programs\opencode\opencode ahead of bin\opencode
    const candidates = getBuiltinProviderCandidatePaths("opencode", {
      platform: "win32",
      homeDir: "C:\\Users\\dev",
      env: {
        USERPROFILE: "C:\\Users\\dev",
        LOCALAPPDATA: "C:\\Users\\dev\\AppData\\Local",
        APPDATA: "C:\\Users\\dev\\AppData\\Roaming",
      },
    });
    const norm = (p: string) => p.replace(/\\/g, "/").toLowerCase();
    const binIdx = candidates.findIndex((p) =>
      norm(p).endsWith("/programs/opencode/bin/opencode"),
    );
    const rootGuiIdx = candidates.findIndex((p) =>
      norm(p).endsWith("/programs/opencode/opencode"),
    );
    expect(binIdx).toBeGreaterThanOrEqual(0);
    expect(rootGuiIdx).toBe(-1);
  });

  it("isolates OpenCode config cross-platform (OPENCODE_CONFIG + disable plugins/LSP/autoupdate) in coordinator & probeOne", async () => {
    const root = makeTempDir("gs-oc-iso-");
    const coordDir = path.join(root, "coord");
    const { extraEnv } = writeOpenCodeCoordinatorConfig(coordDir, "gs-coord");

    expect(extraEnv.XDG_CONFIG_HOME).toBeTruthy();
    expect(extraEnv.OPENCODE_CONFIG).toBe(path.join(coordDir, "opencode.json"));
    expect(extraEnv.OPENCODE_DISABLE_DEFAULT_PLUGINS).toBe("true");
    expect(extraEnv.OPENCODE_DISABLE_LSP_DOWNLOAD).toBe("true");
    expect(extraEnv.OPENCODE_DISABLE_AUTOUPDATE).toBe("true");

    // Verify probeOne also passes these isolation vars to opencode2 subprocesses (prevents Windows Python MCP/LSP popups)
    const envCaptureFile = path.join(root, "probe-env.json");
    const fakeOcScript = path.join(root, "fake-opencode.mjs");
    fs.writeFileSync(
      fakeOcScript,
      `#!/usr/bin/env node
import fs from "node:fs";
import readline from "node:readline";
fs.writeFileSync(${JSON.stringify(envCaptureFile)}, JSON.stringify({
  XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME || "",
  OPENCODE_CONFIG: process.env.OPENCODE_CONFIG || "",
  OPENCODE_DISABLE_DEFAULT_PLUGINS: process.env.OPENCODE_DISABLE_DEFAULT_PLUGINS || "",
  OPENCODE_DISABLE_LSP_DOWNLOAD: process.env.OPENCODE_DISABLE_LSP_DOWNLOAD || "",
  OPENCODE_DISABLE_AUTOUPDATE: process.env.OPENCODE_DISABLE_AUTOUPDATE || "",
}));
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const req = JSON.parse(line);
  if (req.method === "initialize") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { protocolVersion: 1, agentInfo: { name: "opencode", version: "1.0.0" }, agentCapabilities: {} } }) + "\\n");
  } else if (req.method === "session/new") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { sessionId: "s1", configOptions: [] } }) + "\\n");
  }
});
`,
      { mode: 0o755 },
    );

    const registry = new AcpProviderRegistry({ skipDefaultBuiltins: true });
    registry.registerProvider({
      id: "opencode2",
      displayName: "OpenCode ACP",
      command: process.execPath,
      args: [fakeOcScript],
      probeTimeoutMs: 5000,
    });

    const list = await registry.discoverAll({ forceRefresh: true });
    expect(list[0]?.available).toBe(true);
    const captured = JSON.parse(fs.readFileSync(envCaptureFile, "utf8")) as Record<string, string>;
    expect(captured.OPENCODE_CONFIG).toContain("opencode.json");
    expect(captured.OPENCODE_DISABLE_DEFAULT_PLUGINS).toBe("true");
    expect(captured.OPENCODE_DISABLE_LSP_DOWNLOAD).toBe("true");
    expect(captured.OPENCODE_DISABLE_AUTOUPDATE).toBe("true");
  });

  it("applies exponential backoff on repeated ACP probe failures and resets immediately on forceRefresh", async () => {
    const root = makeTempDir("gs-acp-backoff-");
    const countFile = path.join(root, "runs.txt");
    const failScript = path.join(root, "fail-acp.mjs");
    fs.writeFileSync(
      failScript,
      `import fs from "node:fs";
fs.appendFileSync(${JSON.stringify(countFile)}, "1\\n");
process.exit(1);
`,
      "utf8",
    );

    let nowMs = 1_000_000;
    const registry = new AcpProviderRegistry({
      skipDefaultBuiltins: true,
      failureCacheTtlMs: 1_000,
      cacheTtlMs: 60_000,
      now: () => nowMs,
    });
    registry.registerProvider({
      id: "failing-cli",
      displayName: "Failing CLI",
      command: process.execPath,
      args: [failScript],
      probeTimeoutMs: 3000,
    });

    const readCount = () =>
      fs.existsSync(countFile)
        ? fs.readFileSync(countFile, "utf8").trim().split(/\r?\n/).filter(Boolean).length
        : 0;

    // 1st failure -> caches for 1x (1000ms)
    await registry.discoverAll();
    expect(readCount()).toBe(1);

    // Advance 1100ms -> 2nd failure -> backs off to >= 4x (4000ms)
    nowMs += 1100;
    await registry.discoverAll();
    expect(readCount()).toBe(2);

    // Advance 2000ms (< 4000ms backoff) -> MUST serve cache, NOT respawn subprocess!
    nowMs += 2000;
    await registry.discoverAll();
    expect(readCount()).toBe(2);

    // Explicit forceRefresh MUST bypass backoff immediately
    await registry.discoverAll({ forceRefresh: true });
    expect(readCount()).toBe(3);
  });

  it("applies exponential backoff in createCachedQuotaProbe on consecutive errors to stop 10s polling popup storms", async () => {
    let nowMs = 5_000_000;
    let calls = 0;
    const probe = createCachedQuotaProbe({
      id: "test-backoff",
      providerId: "antigravity",
      cacheTtlMs: 60_000,
      errorCacheTtlMs: 1_000,
      now: () => nowMs,
      fetcher: async () => {
        calls += 1;
        throw new Error("cli failed");
      },
    });

    await expect(probe.probe({})).rejects.toThrow("cli failed");
    expect(calls).toBe(1);

    // After 1st failure (1000ms), retry triggers 2nd failure -> backs off >= 4000ms
    nowMs += 1100;
    await expect(probe.probe({})).rejects.toThrow("cli failed");
    expect(calls).toBe(2);

    // After 2000ms (< 4000ms backoff), cached error returned WITHOUT re-executing CLI
    nowMs += 2000;
    await expect(probe.probe({})).rejects.toThrow("cli failed");
    expect(calls).toBe(2);

    // Explicit forceRefresh bypasses backoff
    await expect(probe.probe({ forceRefresh: true })).rejects.toThrow("cli failed");
    expect(calls).toBe(3);
  });

  it("static guard: every child_process spawn/execFile/execFileSync call across server, runner, desktop-electron, and capability scripts sets windowsHide", () => {
    const repoRoot = path.resolve(import.meta.dirname, "../../..");
    const scanDirs = [
      path.join(repoRoot, "apps/server/src"),
      path.join(repoRoot, "apps/runner/src"),
      path.join(repoRoot, "apps/desktop-electron/src"),
      path.join(repoRoot, "scripts/capabilities"),
    ];
    const files = scanDirs.flatMap((d) =>
      collectSourceFiles(d, new Set([".ts", ".mjs", ".js"])),
    );

    const violations: string[] = [];
    const callRe = /\b(spawn|execFile|execFileSync|execFileAsync|execSync|spawnSync)\s*\(/g;

    for (const filePath of files) {
      const src = fs.readFileSync(filePath, "utf8");
      if (!src.includes("child_process")) continue;
      // Ignore pure helper wrappers that delegate options or are POSIX-only guarded (dns-sd on darwin)
      const relPath = path.relative(repoRoot, filePath);
      if (relPath.endsWith("lan-discovery-service.ts")) continue;

      let match: RegExpExecArray | null;
      callRe.lastIndex = 0;
      while ((match = callRe.exec(src)) !== null) {
        const startIdx = match.index;
        // Skip import statements and function definitions
        const lineStart = src.lastIndexOf("\n", startIdx) + 1;
        const prefixOnLine = src.slice(lineStart, startIdx);
        if (/\b(?:import|function|async\s+function|export)\b/.test(prefixOnLine)) {
          continue;
        }
        // Skip POSIX-only branches explicitly guarded by process.platform === "darwin" / !== "win32"
        const prevBlock = src.slice(Math.max(0, startIdx - 420), startIdx);
        if (
          /if\s*\(\s*process\.platform\s*===\s*"darwin"/.test(prevBlock) ||
          /if\s*\(\s*platform\s*===\s*"darwin"/.test(prevBlock) ||
          /spawnSync\s*\(\s*"(?:ps|lsof|id|launchctl)"/.test(src.slice(startIdx, startIdx + 40)) ||
          /execFileSync\s*\(\s*"(?:security|ditto|tar)"/.test(src.slice(startIdx, startIdx + 40)) &&
            relPath.endsWith("updater.ts") ||
          /execFileSync\s*\(\s*"security"/.test(src.slice(startIdx, startIdx + 40)) ||
          /spawn\s*\(\s*"\/bin\/sh"/.test(src.slice(startIdx, startIdx + 40))
        ) {
          continue;
        }
        // Inspect the call expression window (up to 900 chars) for windowsHide
        const windowText = src.slice(startIdx, startIdx + 900);
        if (!windowText.includes("windowsHide")) {
          const lineNum = src.slice(0, startIdx).split("\n").length;
          violations.push(`${relPath}:${lineNum} (${match[1]}) missing windowsHide`);
        }
      }
    }

    expect(violations).toEqual([]);

    // Ensure desktop-electron server-manager prefers the native Win32 CREATE_NO_WINDOW detached spawner
    // (avoiding libuv's kill-on-job-close limit and detached-console popup flags).
    const stripComments = (src: string) =>
      src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    const serverManagerSrc = stripComments(
      fs.readFileSync(
        path.join(repoRoot, "apps/desktop-electron/src/server-manager.ts"),
        "utf8",
      ),
    );
    expect(serverManagerSrc).toContain("tryLoadWindowsProcessSpawner");
    expect(serverManagerSrc).toContain("win32_native_create_no_window");

    const winAddonSrc = stripComments(
      fs.readFileSync(
        path.join(repoRoot, "apps/desktop-electron/native/gs_unity_surface_win_napi.cpp"),
        "utf8",
      ),
    );
    expect(winAddonSrc).toContain("SpawnHiddenDetachedProcess");
    expect(winAddonSrc).toContain('"spawnHiddenDetachedProcess"');
    expect(winAddonSrc).toContain("CREATE_NO_WINDOW");
    expect(winAddonSrc).toContain("CREATE_NEW_PROCESS_GROUP");
    expect(winAddonSrc).not.toContain("DETACHED_PROCESS");
  });

  it("unwraps npm opencode.cmd and Scoop CUI shims directly to native .exe, and rejects GUI/start shims and 0-byte aliases", () => {
    const root = makeTempDir("gs-win-shim-");

    // 1. npm-style opencode.cmd with native opencode-windows-x64/bin/opencode.exe (CUI)
    const npmDir = path.join(root, "npm");
    const nativeExe = path.join(
      npmDir,
      "node_modules",
      "opencode-ai",
      "node_modules",
      "opencode-windows-x64",
      "bin",
      "opencode.exe",
    );
    fs.mkdirSync(path.dirname(nativeExe), { recursive: true });
    fs.writeFileSync(path.join(npmDir, "opencode.cmd"), "@echo off\r\nnode \"%dp0%\\node_modules\\opencode-ai\\bin\\opencode\" %*\r\n");
    fs.writeFileSync(nativeExe, makeMinimalPeBinary(3));

    expect(
      resolveExecutablePath("opencode", [], npmDir, {
        platform: "win32",
        pathDelimiter: ";",
        env: { PATHEXT: ".EXE;.CMD;.BAT" },
        whereFallback: () => [],
      }),
    ).toBe(nativeExe);

    // 2. .cmd wrapper invoking `start ` or referencing a GUI PE .exe must be rejected
    const badStartDir = path.join(root, "bad-start");
    fs.mkdirSync(badStartDir, { recursive: true });
    fs.writeFileSync(
      path.join(badStartDir, "opencode.cmd"),
      "@echo off\r\nstart \"\" \"opencode-desktop.exe\" %*\r\n",
    );
    expect(
      resolveExecutablePath("opencode", [], badStartDir, {
        platform: "win32",
        pathDelimiter: ";",
        env: { PATHEXT: ".EXE;.CMD;.BAT" },
        whereFallback: () => [],
      }),
    ).toBeNull();

    const badGuiCmdDir = path.join(root, "bad-gui-cmd");
    fs.mkdirSync(badGuiCmdDir, { recursive: true });
    fs.writeFileSync(path.join(badGuiCmdDir, "opencode-desktop.exe"), makeMinimalPeBinary(2));
    fs.writeFileSync(
      path.join(badGuiCmdDir, "opencode.cmd"),
      "@echo off\r\n\"%~dp0\\opencode-desktop.exe\" %*\r\n",
    );
    expect(
      resolveExecutablePath("opencode", [], badGuiCmdDir, {
        platform: "win32",
        pathDelimiter: ";",
        env: { PATHEXT: ".EXE;.CMD;.BAT" },
        whereFallback: () => [],
      }),
    ).toBeNull();

    // 3. Scoop shim targeting GUI PE must be rejected; Scoop shim targeting CUI PE unwraps cleanly
    const scoopGuiDir = path.join(root, "scoop-gui");
    const realGui = path.join(root, "apps-gui", "opencode.exe");
    fs.mkdirSync(scoopGuiDir, { recursive: true });
    fs.mkdirSync(path.dirname(realGui), { recursive: true });
    fs.writeFileSync(realGui, makeMinimalPeBinary(2));
    fs.writeFileSync(path.join(scoopGuiDir, "opencode.exe"), makeMinimalPeBinary(3));
    fs.writeFileSync(path.join(scoopGuiDir, "opencode.shim"), `path = "${realGui}"\r\n`);
    expect(
      resolveExecutablePath("opencode", [], scoopGuiDir, {
        platform: "win32",
        pathDelimiter: ";",
        env: { PATHEXT: ".EXE;.CMD;.BAT" },
        whereFallback: () => [],
      }),
    ).toBeNull();

    const scoopCuiDir = path.join(root, "scoop-cui");
    const realCui = path.join(root, "apps-cui", "opencode.exe");
    fs.mkdirSync(scoopCuiDir, { recursive: true });
    fs.mkdirSync(path.dirname(realCui), { recursive: true });
    fs.writeFileSync(realCui, makeMinimalPeBinary(3));
    fs.writeFileSync(path.join(scoopCuiDir, "opencode.exe"), makeMinimalPeBinary(3));
    fs.writeFileSync(path.join(scoopCuiDir, "opencode.shim"), `path = "${realCui}"\r\n`);
    expect(
      resolveExecutablePath("opencode", [], scoopCuiDir, {
        platform: "win32",
        pathDelimiter: ";",
        env: { PATHEXT: ".EXE;.CMD;.BAT" },
        whereFallback: () => [],
      }),
    ).toBe(realCui);

    // 4. 0-byte / non-MZ WindowsApps alias must be rejected
    const aliasDir = path.join(root, "windows-apps");
    fs.mkdirSync(aliasDir, { recursive: true });
    fs.writeFileSync(path.join(aliasDir, "opencode.exe"), Buffer.alloc(0));
    expect(
      resolveExecutablePath("opencode", [], aliasDir, {
        platform: "win32",
        pathDelimiter: ";",
        env: { PATHEXT: ".EXE;.CMD;.BAT" },
        whereFallback: () => [],
      }),
    ).toBeNull();
  });

  it("gates startup warmup off by default on Windows unless STUDIO_ENABLE_STARTUP_WARMUP=1", () => {
    expect(
      shouldEnableStartupWarmup({ platform: "win32", env: {} }),
    ).toBe(false);
    expect(
      shouldEnableStartupWarmup({
        platform: "win32",
        env: { STUDIO_ENABLE_STARTUP_WARMUP: "1" },
      }),
    ).toBe(true);
    expect(
      shouldEnableStartupWarmup({ platform: "darwin", env: {} }),
    ).toBe(true);
    expect(
      shouldEnableStartupWarmup({ platform: "darwin", env: { VITEST: "true" } }),
    ).toBe(false);
    expect(
      shouldEnableStartupWarmup({
        explicit: true,
        platform: "win32",
        env: { VITEST: "true" },
      }),
    ).toBe(true);
    expect(
      shouldEnableStartupWarmup({ explicit: false, platform: "darwin", env: {} }),
    ).toBe(false);
  });

  it("never unwraps npm opencode.cmd to sibling node.exe or shell runtimes, and rejects Start-Process launchers", () => {
    const root = makeTempDir("gs-win-npm-node-");

    // 1. Standard npm opencode.cmd containing `IF EXIST "%dp0%\node.exe"` WITH sibling node.exe AND native opencode.exe
    const npmWithNative = path.join(root, "npm-native");
    const nativeExe = path.join(
      npmWithNative,
      "node_modules",
      "opencode-ai",
      "node_modules",
      "opencode-windows-x64-avx2",
      "bin",
      "opencode.exe",
    );
    fs.mkdirSync(path.dirname(nativeExe), { recursive: true });
    fs.writeFileSync(path.join(npmWithNative, "node.exe"), makeMinimalPeBinary(3));
    fs.writeFileSync(nativeExe, makeMinimalPeBinary(3));
    fs.writeFileSync(
      path.join(npmWithNative, "opencode.cmd"),
      [
        "@ECHO off",
        "GOTO start",
        ":find_dp0",
        "SET dp0=%~dp0",
        "EXIT /b",
        ":start",
        "SETLOCAL",
        "CALL :find_dp0",
        'IF EXIST "%dp0%\\node.exe" (',
        '  SET "_prog=%dp0%\\node.exe"',
        ") ELSE (",
        '  SET "_prog=node"',
        ")",
        'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%" "%dp0%\\node_modules\\opencode-ai\\bin\\opencode" %*',
        "",
      ].join("\r\n"),
    );

    expect(
      resolveExecutablePath("opencode", [], npmWithNative, {
        platform: "win32",
        pathDelimiter: ";",
        env: { PATHEXT: ".EXE;.CMD;.BAT" },
        whereFallback: () => [],
      }),
    ).toBe(nativeExe);

    // 2. Standard npm opencode.cmd with sibling node.exe and NO native opencode.exe -> MUST keep opencode.cmd (NEVER node.exe)
    const npmNoNative = path.join(root, "npm-no-native");
    fs.mkdirSync(npmNoNative, { recursive: true });
    const cmdPath = path.join(npmNoNative, "opencode.cmd");
    fs.writeFileSync(path.join(npmNoNative, "node.exe"), makeMinimalPeBinary(3));
    fs.writeFileSync(
      cmdPath,
      [
        "@ECHO off",
        'IF EXIST "%dp0%\\node.exe" (',
        '  "%dp0%\\node.exe" "%dp0%\\node_modules\\opencode-ai\\bin\\opencode" %*',
        ")",
        "",
      ].join("\r\n"),
    );

    expect(
      resolveExecutablePath("opencode", [], npmNoNative, {
        platform: "win32",
        pathDelimiter: ";",
        env: { PATHEXT: ".EXE;.CMD;.BAT" },
        whereFallback: () => [],
      }),
    ).toBe(cmdPath);

    // 3. Batch shim calling PowerShell Start-Process without -NoNewWindow/-WindowStyle Hidden must be rejected
    const badPsDir = path.join(root, "bad-ps-start");
    fs.mkdirSync(badPsDir, { recursive: true });
    fs.writeFileSync(
      path.join(badPsDir, "opencode.cmd"),
      '@echo off\r\npowershell -Command "Start-Process opencode-gui.exe"\r\n',
    );
    expect(
      resolveExecutablePath("opencode", [], badPsDir, {
        platform: "win32",
        pathDelimiter: ";",
        env: { PATHEXT: ".EXE;.CMD;.BAT" },
        whereFallback: () => [],
      }),
    ).toBeNull();
  });

  it("emits Access-Control-Allow-Private-Network: true for Electron gamestudio://localhost CORS and PNA preflights", async () => {
    const dataDir = makeTempDir("gs-cors-pna-");
    const server = await buildServer(
      loadServerConfig({
        STUDIO_DATA_DIR: dataDir,
        STUDIO_ADMIN_PASSWORD: "pna-test-password",
        STUDIO_DISCOVERY_ENABLED: "false",
      }),
      {
        runtimeDriver: new FakeAcpDriver(),
        enableStartupWarmup: false,
      },
    );
    try {
      const preflight = await server.app.inject({
        method: "OPTIONS",
        url: "/api/auth/login",
        headers: {
          origin: "gamestudio://localhost",
          "access-control-request-method": "POST",
          "access-control-request-headers": "content-type,x-gamestudio-client",
          "access-control-request-private-network": "true",
        },
      });
      expect(preflight.statusCode).toBe(204);
      expect(preflight.headers["access-control-allow-origin"]).toBe("gamestudio://localhost");
      expect(preflight.headers["access-control-allow-private-network"]).toBe("true");

      const healthz = await server.app.inject({
        method: "GET",
        url: "/healthz",
        headers: { origin: "gamestudio://localhost" },
      });
      expect(healthz.statusCode).toBe(200);
      expect(healthz.headers["access-control-allow-origin"]).toBe("gamestudio://localhost");
      expect(healthz.headers["access-control-allow-private-network"]).toBe("true");
    } finally {
      await server.close();
    }
  });

  it("defers live ACP subprocess probes on passive discovery by default on Windows", () => {
    expect(
      shouldDeferLiveAcpProbeOnPassiveDiscovery({ platform: "win32", env: {} }),
    ).toBe(true);
    expect(
      shouldDeferLiveAcpProbeOnPassiveDiscovery({
        platform: "win32",
        env: { STUDIO_ENABLE_PASSIVE_ACP_PROBE: "1" },
      }),
    ).toBe(false);
    expect(
      shouldDeferLiveAcpProbeOnPassiveDiscovery({
        platform: "win32",
        env: { STUDIO_ENABLE_STARTUP_WARMUP: "1" },
      }),
    ).toBe(false);
    expect(
      shouldDeferLiveAcpProbeOnPassiveDiscovery({ platform: "darwin", env: {} }),
    ).toBe(false);
    expect(
      shouldDeferLiveAcpProbeOnPassiveDiscovery({
        platform: "darwin",
        env: { STUDIO_DEFER_PASSIVE_ACP_PROBE: "1" },
      }),
    ).toBe(true);
    expect(
      shouldDeferLiveAcpProbeOnPassiveDiscovery({
        explicit: true,
        platform: "darwin",
        env: {},
      }),
    ).toBe(true);
    expect(
      shouldDeferLiveAcpProbeOnPassiveDiscovery({
        explicit: false,
        platform: "win32",
        env: {},
      }),
    ).toBe(false);
  });

  it("spawns zero opencode ACP probes during Windows passive startup/HTTP polling while preserving explicit refresh & on-demand sessions", async () => {
    const root = makeTempDir("gs-win-defer-acp-");
    const spawnLog = path.join(root, "spawns.jsonl");
    const fakeOcScript = path.join(root, "canary-opencode.mjs");
    fs.writeFileSync(
      fakeOcScript,
      `import fs from "node:fs";
import readline from "node:readline";
fs.appendFileSync(${JSON.stringify(spawnLog)}, JSON.stringify({
  args: process.argv.slice(2),
  OPENCODE_CONFIG_CONTENT: process.env.OPENCODE_CONFIG_CONTENT || "",
  OPENCODE_DISABLE_PROJECT_CONFIG: process.env.OPENCODE_DISABLE_PROJECT_CONFIG || "",
  OPENCODE_DISABLE_DEFAULT_PLUGINS: process.env.OPENCODE_DISABLE_DEFAULT_PLUGINS || "",
  OPENCODE_DISABLE_LSP_DOWNLOAD: process.env.OPENCODE_DISABLE_LSP_DOWNLOAD || "",
  OPENCODE_DISABLE_AUTOUPDATE: process.env.OPENCODE_DISABLE_AUTOUPDATE || "",
}) + "\\n");
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  if (req.method === "initialize") {
    process.stdout.write(JSON.stringify({
      jsonrpc: "2.0",
      id: req.id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: "opencode", version: "2.1.0" },
        agentCapabilities: {},
      },
    }) + "\\n");
  } else if (req.method === "session/new") {
    process.stdout.write(JSON.stringify({
      jsonrpc: "2.0",
      id: req.id,
      result: {
        sessionId: "sess-win-1",
        configOptions: [
          {
            id: "model",
            category: "model",
            currentValue: "opencode-go/glm-5.3-flash",
            options: [{ value: "opencode-go/glm-5.3-flash", name: "GLM 5.3 Flash" }],
          },
        ],
      },
    }) + "\\n");
  } else if (req.method === "session/prompt") {
    process.stdout.write(JSON.stringify({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: req.params.sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "on-demand-ok" },
        },
      },
    }) + "\\n");
    process.stdout.write(JSON.stringify({
      jsonrpc: "2.0",
      id: req.id,
      result: { stopReason: "end_turn" },
    }) + "\\n");
  } else if (req.id !== undefined) {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: {} }) + "\\n");
  }
});
`,
      "utf8",
    );

    const readSpawns = () =>
      fs.existsSync(spawnLog)
        ? fs
            .readFileSync(spawnLog, "utf8")
            .trim()
            .split(/\r?\n/)
            .filter(Boolean)
            .map((line) => JSON.parse(line) as Record<string, unknown>)
        : [];

    const registry = new AcpProviderRegistry({ skipDefaultBuiltins: true });
    registry.registerProvider({
      id: "opencode2",
      displayName: "OpenCode ACP",
      command: process.execPath,
      args: [fakeOcScript],
      preferredMcpTransport: "stdio",
      probeTimeoutMs: 5000,
    });

    const stubGateway = {
      getHttpMcpUrl: () => "http://127.0.0.1:0/mcp",
      issueToken: () => "tok-defer",
      revokeToken: () => {},
      waitForToolsListed: async () => false,
    };
    const driver = new AcpRuntimeDriver({
      dataDir: path.join(root, "driver-data"),
      registry,
      mcpGateway: stubGateway as never,
      platform: "win32",
      env: {},
    });

    // Passive driver checks & full server HTTP idle endpoints must trigger 0 spawns
    const passiveHealth = await driver.checkHealth(false);
    expect(passiveHealth.reachable).toBe(true);
    expect(passiveHealth.providers[0]?.available).toBe(true);
    const passiveList = await driver.listProviders(false);
    expect(passiveList[0]?.available).toBe(true);
    expect(driver.getCachedProviders()?.[0]?.available).toBe(true);
    expect(readSpawns()).toHaveLength(0);

    const server = await buildServer(
      loadServerConfig({
        STUDIO_DATA_DIR: path.join(root, "server-data"),
        STUDIO_ADMIN_PASSWORD: "defer-test-password",
        STUDIO_DISCOVERY_ENABLED: "false",
      }),
      {
        runtimeDriver: driver,
        enableStartupWarmup: false,
      },
    );
    try {
      const loginRes = await server.app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { username: "admin", password: "defer-test-password" },
      });
      expect(loginRes.statusCode).toBe(200);
      const rawSetCookie = loginRes.headers["set-cookie"];
      const cookie = (Array.isArray(rawSetCookie) ? rawSetCookie[0] : rawSetCookie)?.split(";")[0] ?? "";
      expect(cookie).not.toBe("");
      const headers = { Cookie: cookie };

      const statusRes = await server.app.inject({
        method: "GET",
        url: "/api/runtime/status",
        headers,
      });
      expect(statusRes.statusCode).toBe(200);
      expect((statusRes.json() as { status: { reachable: boolean } }).status.reachable).toBe(
        true,
      );

      const provRes = await server.app.inject({
        method: "GET",
        url: "/api/runtime/providers",
        headers,
      });
      expect(provRes.statusCode).toBe(200);
      expect(
        (provRes.json() as { providers: Array<{ available: boolean }> }).providers[0]?.available,
      ).toBe(true);

      const catRes = await server.app.inject({
        method: "GET",
        url: "/api/runtime/model-catalog",
        headers,
      });
      expect(catRes.statusCode).toBe(200);

      const usageRes = await server.app.inject({
        method: "GET",
        url: "/api/runtime/usage",
        headers,
      });
      expect(usageRes.statusCode).toBe(200);

      // Still ZERO opencode spawns across startup + login + all passive endpoints
      expect(readSpawns()).toHaveLength(0);

      // Explicit ?refresh=1 triggers a live probe once with strict OpenCode isolation env vars
      const refreshRes = await server.app.inject({
        method: "GET",
        url: "/api/runtime/status?refresh=1",
        headers,
      });
      expect(refreshRes.statusCode).toBe(200);
      const spawnsAfterRefresh = readSpawns();
      expect(spawnsAfterRefresh).toHaveLength(1);
      expect(spawnsAfterRefresh[0]?.OPENCODE_DISABLE_PROJECT_CONFIG).toBe("true");
      expect(String(spawnsAfterRefresh[0]?.OPENCODE_CONFIG_CONTENT || "")).toContain('"lsp":false');
      expect(String(spawnsAfterRefresh[0]?.OPENCODE_CONFIG_CONTENT || "")).toContain('"plugin":[]');

      const refreshedStatus = refreshRes.json() as {
        status: { providers: Array<{ version?: string | null; models?: Array<{ id: string }> }> };
      };
      expect(refreshedStatus.status.providers[0]?.version).toBe("2.1.0");
      expect(refreshedStatus.status.providers[0]?.models?.[0]?.id).toBe(
        "opencode-go/glm-5.3-flash",
      );

      // Subsequent passive calls preserve discovered metadata without spawning again
      const afterPassive = await driver.listProviders(false);
      expect(afterPassive[0]?.version).toBe("2.1.0");
      expect(afterPassive[0]?.models?.[0]?.id).toBe("opencode-go/glm-5.3-flash");
      expect(readSpawns()).toHaveLength(1);
    } finally {
      await server.close();
    }

    // Fresh driver with deferLiveProbeOnPassive=true still supports on-demand session launch and backfills live discovery
    const freshRegistry = new AcpProviderRegistry({ skipDefaultBuiltins: true });
    freshRegistry.registerProvider({
      id: "opencode2",
      displayName: "OpenCode ACP",
      command: process.execPath,
      args: [fakeOcScript],
      preferredMcpTransport: "stdio",
      probeTimeoutMs: 5000,
    });
    const freshDriver = new AcpRuntimeDriver({
      dataDir: path.join(root, "fresh-driver-data"),
      registry: freshRegistry,
      mcpGateway: stubGateway as never,
      deferLiveProbeOnPassive: true,
    });
    const spawnsBeforeSession = readSpawns().length;
    const handle = await freshDriver.startSession({
      projectId: "proj-1",
      ticketId: "t-1",
      assignmentId: "a-1",
      role: "worker",
      providerId: "opencode2",
      cwd: root,
      sandboxPolicy: { ...WORKER_SANDBOX_POLICY, allowedWorkspaceRoot: root },
      initialPrompt: "hello",
    });
    expect(handle.sessionId).toBe("sess-win-1");
    expect(readSpawns().length).toBe(spawnsBeforeSession + 1);
    await freshDriver.stopSession(handle.sessionId);

    const backfilled = await freshDriver.listProviders(false);
    expect(backfilled[0]?.version).toBe("2.1.0");
    expect(backfilled[0]?.models?.[0]?.id).toBe("opencode-go/glm-5.3-flash");
    expect(readSpawns().length).toBe(spawnsBeforeSession + 1);

    // Coordinator config also sets plugin: [] and OPENCODE_DISABLE_PROJECT_CONFIG=true
    const coordDir = path.join(root, "coord-cfg");
    const coordCfg = writeOpenCodeCoordinatorConfig(coordDir, "gs-coord");
    expect(coordCfg.extraEnv.OPENCODE_DISABLE_PROJECT_CONFIG).toBe("true");
    const coordJson = JSON.parse(
      fs.readFileSync(path.join(coordDir, "opencode.json"), "utf8"),
    ) as { plugin?: unknown[]; plugins?: unknown[] };
    expect(coordJson.plugin).toEqual([]);
    expect(coordJson.plugins).toEqual([]);
  });

  it("defers Antigravity CLI quota subprocess probe on passive Windows calls and executes on forceRefresh", async () => {
    const execSpy = vi.fn(async () => ({
      code: 0,
      stdout: JSON.stringify({
        status: "SUCCESS",
        command: {
          name: "usage",
          data: {
            groups: [
              {
                name: "Gemini Models",
                buckets: [
                  {
                    id: "gemini-5h",
                    name: "Five Hour Limit Remaining",
                    window: "5h",
                    remaining_fraction: 0.75,
                    reset_time: "2026-12-23T12:00:00Z",
                  },
                ],
              },
            ],
          },
        },
      }),
      stderr: "",
    }));

    const probe = createAntigravityQuotaProbe({
      resolveBinary: () => "C:\\bin\\agy.exe",
      execCli: execSpy,
      platform: "win32",
      deferOnPassive: true,
      cacheTtlMs: 60_000,
    });

    expect(await probe.probe({ forceRefresh: false })).toBeNull();
    expect(execSpy).not.toHaveBeenCalled();

    const refreshed = await probe.probe({ forceRefresh: true });
    expect(refreshed?.used).toBe(25);
    expect(execSpy).toHaveBeenCalledTimes(1);

    // Cached value is returned on subsequent passive calls without re-executing
    const cached = await probe.probe({ forceRefresh: false });
    expect(cached?.used).toBe(25);
    expect(execSpy).toHaveBeenCalledTimes(1);
  });

  it("writes lsp:false and OPENCODE_CONFIG_CONTENT in coordinator config and resolves Bun/pnpm/avx2/arm64 Windows OpenCode binaries", () => {
    const root = makeTempDir("gs-oc-win-paths-");
    const coordDir = path.join(root, "coord");
    const { extraEnv } = writeOpenCodeCoordinatorConfig(coordDir, "gs-coord");

    const coordJson = JSON.parse(
      fs.readFileSync(path.join(coordDir, "opencode.json"), "utf8"),
    ) as { plugin?: unknown[]; plugins?: unknown[]; lsp?: unknown };
    const xdgJson = JSON.parse(
      fs.readFileSync(
        path.join(coordDir, ".xdg-config", "opencode", "opencode.json"),
        "utf8",
      ),
    ) as { plugin?: unknown[]; plugins?: unknown[]; lsp?: unknown };

    expect(coordJson.lsp).toBe(false);
    expect(coordJson.plugin).toEqual([]);
    expect(coordJson.plugins).toEqual([]);
    expect(xdgJson.lsp).toBe(false);
    expect(xdgJson.plugin).toEqual([]);
    expect(xdgJson.plugins).toEqual([]);
    expect(extraEnv.OPENCODE_CONFIG_CONTENT).toBeTruthy();
    expect(JSON.parse(extraEnv.OPENCODE_CONFIG_CONTENT!).lsp).toBe(false);

    const candidates = getBuiltinProviderCandidatePaths("opencode", {
      platform: "win32",
      homeDir: "C:\\Users\\dev",
      env: {
        USERPROFILE: "C:\\Users\\dev",
        APPDATA: "C:\\Users\\dev\\AppData\\Roaming",
        LOCALAPPDATA: "C:\\Users\\dev\\AppData\\Local",
        BUN_INSTALL: "C:\\Users\\dev\\.bun",
        PNPM_HOME: "C:\\Users\\dev\\AppData\\Local\\pnpm",
      },
    }).map((p) => p.replace(/\\/g, "/").toLowerCase());

    const npmShimIdx = candidates.findIndex((p) => p.endsWith("/appdata/roaming/npm/opencode"));
    const avx2Idx = candidates.findIndex((p) =>
      p.endsWith("/opencode-ai/node_modules/opencode-windows-x64-avx2/bin/opencode.exe"),
    );
    const arm64Idx = candidates.findIndex((p) =>
      p.endsWith("/opencode-ai/node_modules/opencode-windows-arm64/bin/opencode.exe"),
    );
    const scopedAiIdx = candidates.findIndex((p) =>
      p.endsWith("/@opencode-ai/cli/node_modules/opencode-windows-x64/bin/opencode.exe"),
    );
    const bunGlobalIdx = candidates.findIndex((p) =>
      p.includes("/.bun/install/global/node_modules/") && p.endsWith("/opencode.exe"),
    );
    const pnpmGlobalIdx = candidates.findIndex((p) =>
      p.includes("/pnpm/global/5/node_modules/") && p.endsWith("/opencode.exe"),
    );

    expect(avx2Idx).toBeGreaterThanOrEqual(0);
    expect(arm64Idx).toBeGreaterThanOrEqual(0);
    expect(scopedAiIdx).toBeGreaterThanOrEqual(0);
    expect(bunGlobalIdx).toBeGreaterThanOrEqual(0);
    expect(pnpmGlobalIdx).toBeGreaterThanOrEqual(0);
    expect(npmShimIdx).toBeGreaterThan(avx2Idx);

    // Unwrap Bun global cmd shim to native CUI PE exe
    const bunRoot = path.join(root, "bun");
    const bunBin = path.join(bunRoot, "bin");
    const bunExe = path.join(
      bunRoot,
      "install",
      "global",
      "node_modules",
      "opencode-ai",
      "node_modules",
      "opencode-windows-x64-avx2",
      "bin",
      "opencode.exe",
    );
    fs.mkdirSync(bunBin, { recursive: true });
    fs.mkdirSync(path.dirname(bunExe), { recursive: true });
    fs.writeFileSync(path.join(bunBin, "opencode.cmd"), "@echo off\r\nnode \"%~dp0\\shim.js\" %*\r\n");
    fs.writeFileSync(bunExe, makeMinimalPeBinary(3));
    expect(
      resolveExecutablePath("opencode", [], bunBin, {
        platform: "win32",
        pathDelimiter: ";",
        env: { PATHEXT: ".EXE;.CMD;.BAT" },
        whereFallback: () => [],
      }),
    ).toBe(bunExe);

    // Unwrap pnpm global cmd shim to native CUI PE exe (baseline)
    const pnpmRoot = path.join(root, "pnpm");
    const pnpmExe = path.join(
      pnpmRoot,
      "global",
      "5",
      "node_modules",
      "opencode-ai",
      "node_modules",
      "opencode-windows-x64-baseline",
      "bin",
      "opencode.exe",
    );
    fs.mkdirSync(pnpmRoot, { recursive: true });
    fs.mkdirSync(path.dirname(pnpmExe), { recursive: true });
    fs.writeFileSync(path.join(pnpmRoot, "opencode.cmd"), "@echo off\r\nnode \"%~dp0\\shim.js\" %*\r\n");
    fs.writeFileSync(pnpmExe, makeMinimalPeBinary(3));
    expect(
      resolveExecutablePath("opencode", [], pnpmRoot, {
        platform: "win32",
        pathDelimiter: ";",
        env: { PATHEXT: ".EXE;.CMD;.BAT" },
        whereFallback: () => [],
      }),
    ).toBe(pnpmExe);

    // GUI PE binary referenced by shim must still be rejected
    const guiOnlyRoot = path.join(root, "pnpm-gui");
    const guiExe = path.join(
      guiOnlyRoot,
      "global",
      "5",
      "node_modules",
      "opencode-ai",
      "node_modules",
      "opencode-windows-x64",
      "bin",
      "opencode.exe",
    );
    fs.mkdirSync(guiOnlyRoot, { recursive: true });
    fs.mkdirSync(path.dirname(guiExe), { recursive: true });
    fs.writeFileSync(guiExe, makeMinimalPeBinary(2));
    fs.writeFileSync(
      path.join(guiOnlyRoot, "opencode.cmd"),
      `@echo off\r\n"%~dp0\\global\\5\\node_modules\\opencode-ai\\node_modules\\opencode-windows-x64\\bin\\opencode.exe" %*\r\n`,
    );
    expect(
      resolveExecutablePath("opencode", [], guiOnlyRoot, {
        platform: "win32",
        pathDelimiter: ";",
        env: { PATHEXT: ".EXE;.CMD;.BAT" },
        whereFallback: () => [],
      }),
    ).toBeNull();
  });

  it("falls back passively from timed-out coordinator provider to available CLI and surfaces actionable Chinese error when all fail", async () => {
    const dataDir = makeTempDir("gs-coord-fallback-");
    const usedProviders: Array<{ providerId: string; modelId: string | null }> = [];
    const listProvidersCalls: boolean[] = [];

    const fallbackDriver = new FakeAcpDriver();
    const origListProviders = fallbackDriver.listProviders.bind(fallbackDriver);
    fallbackDriver.listProviders = async (forceRefresh?: boolean) => {
      listProvidersCalls.push(Boolean(forceRefresh));
      return [
        {
          id: "opencode2",
          displayName: "OpenCode ACP",
          command: "opencode",
          available: true,
          resolvedPath: "C:\\bin\\opencode.exe",
          version: "2.6.7",
          supportsHttpMcp: true,
          models: [{ id: "opencode-go/glm-5.3-flash", name: "GLM" }],
        },
        {
          id: "antigravity",
          displayName: "Antigravity CLI",
          command: "agy",
          available: true,
          resolvedPath: "C:\\bin\\agy.exe",
          version: "1.0.0",
          supportsHttpMcp: true,
          models: [{ id: "gemini-3-pro", name: "Gemini" }],
        },
      ];
    };
    fallbackDriver.getCachedProviders = () => [
      {
        id: "opencode2",
        displayName: "OpenCode ACP",
        command: "opencode",
        available: true,
        resolvedPath: "C:\\bin\\opencode.exe",
        version: "2.6.7",
        supportsHttpMcp: true,
        models: [{ id: "opencode-go/glm-5.3-flash", name: "GLM" }],
      },
      {
        id: "antigravity",
        displayName: "Antigravity CLI",
        command: "agy",
        available: true,
        resolvedPath: "C:\\bin\\agy.exe",
        version: "1.0.0",
        supportsHttpMcp: true,
        models: [{ id: "gemini-3-pro", name: "Gemini" }],
      },
    ];
    void origListProviders;
    const origStartCoord = fallbackDriver.startCoordinatorTurn.bind(fallbackDriver);
    let failAll = false;
    fallbackDriver.startCoordinatorTurn = async (spec) => {
      usedProviders.push({ providerId: spec.providerId, modelId: spec.modelId ?? null });
      if (failAll || spec.providerId === "opencode2") {
        throw new Error("ACP request 'initialize' timed out after 25000ms");
      }
      return origStartCoord(spec);
    };

    const server = await buildServer(
      loadServerConfig({
        STUDIO_DATA_DIR: dataDir,
        STUDIO_ADMIN_PASSWORD: "test-password",
        STUDIO_DISCOVERY_ENABLED: "false",
      }),
      {
        runtimeDriver: fallbackDriver,
        enableStartupWarmup: false,
      },
    );
    try {
      const login = await server.app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { username: "admin", password: "test-password" },
      });
      const cookie = String(login.headers["set-cookie"] ?? "").split(";")[0]!;
      const createRes = await server.app.inject({
        method: "POST",
        url: "/api/dispatch/projects",
        headers: { cookie },
        payload: {
          name: "Fallback Test",
          idea: "验证总控超时自动回退",
          engineType: "web",
          parentDir: path.join(dataDir, "games"),
          autoStart: false,
        },
      });
      expect(createRes.statusCode).toBe(201);
      const projectId = createRes.json().project.id as string;

      // 1) opencode2 times out -> automatically falls back to antigravity with cleared modelId, zero forceRefresh calls
      server.ctx.dispatcherService.updateSettings({
        dispatcherAgent: "opencode2",
        dispatcherModel: "opencode-go/glm-5.3-flash",
      });
      server.ctx.dispatcherService.sendUserMessage(projectId, "你好");

      const deadline = Date.now() + 4_000;
      while (Date.now() < deadline && usedProviders.length < 2) {
        await new Promise((r) => setTimeout(r, 40));
      }
      expect(usedProviders[0]?.providerId).toBe("opencode2");
      expect(usedProviders[1]).toEqual({ providerId: "antigravity", modelId: null });
      expect(listProvidersCalls.some(Boolean)).toBe(false);

      // 2) All providers fail -> actionable Chinese error message
      failAll = true;
      usedProviders.length = 0;
      server.ctx.dispatcherService.sendUserMessage(projectId, "再次测试");
      const errDeadline = Date.now() + 4_000;
      let lastErr = "";
      while (Date.now() < errDeadline) {
        const row = server.ctx.db
          .prepare("SELECT last_error FROM project_dispatch_threads WHERE project_id = ?")
          .get(projectId) as { last_error: string | null } | undefined;
        if (row?.last_error?.includes("opencode2")) {
          lastErr = row.last_error;
          break;
        }
        await new Promise((r) => setTimeout(r, 40));
      }
      expect(lastErr).toContain("opencode2");
      expect(lastErr).toContain("STUDIO_ACP_INITIALIZE_TIMEOUT_MS");
      expect(lastErr).toContain("设置");
    } finally {
      await server.close();
    }
  });
});
