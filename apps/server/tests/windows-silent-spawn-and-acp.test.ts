import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  AcpProviderRegistry,
  getBuiltinProviderCandidatePaths,
  resolveExecutablePath,
  writeOpenCodeCoordinatorConfig,
} from "../src/scheduling/acp-provider-registry.js";
import { createCachedQuotaProbe } from "../src/services/subscription-quota-probes.js";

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

  it("static guard: every child_process spawn/execFile/execFileSync call across server, runner, and capability scripts sets windowsHide", () => {
    const repoRoot = path.resolve(import.meta.dirname, "../../..");
    const scanDirs = [
      path.join(repoRoot, "apps/server/src"),
      path.join(repoRoot, "apps/runner/src"),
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
        // Inspect the call expression window (up to 900 chars) for windowsHide
        const windowText = src.slice(startIdx, startIdx + 900);
        if (!windowText.includes("windowsHide")) {
          const lineNum = src.slice(0, startIdx).split("\n").length;
          violations.push(`${relPath}:${lineNum} (${match[1]}) missing windowsHide`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
