import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_MAX_FILE_BYTES,
  DEFAULT_RETENTION_DAYS,
  LocalDiagnosticLogger,
  createLocalDiagnosticLogger,
  createSpanId,
  createTraceId,
  getDefaultLocalDiagnosticLogger,
  redactSensitiveValue,
  resetDefaultLocalDiagnosticLogger,
  resolveBuildLogMode,
  resolveDefaultLogsDir,
  type DiagDomain,
  type LocalDiagEntry,
} from "../src/diagnostics/index.js";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(TEST_DIR, "../../..");
const DIAGNOSTICS_SRC_DIR = path.join(REPO_ROOT, "apps/server/src/diagnostics");
const RUNTIME_LOG_PATH = path.join(REPO_ROOT, "apps/server/src/lib/runtime-log.ts");
const ANALYZER_SCRIPT_PATH = path.join(REPO_ROOT, "scripts/analyze-local-diag.mjs");

const tempDirs: string[] = [];

function makeTempDir(prefix = "gs-local-diag-"): string {
  const configuredBase =
    process.env.TMPDIR && process.env.TMPDIR.trim().length > 0
      ? process.env.TMPDIR.trim()
      : "/Volumes/FData/MacStorage/Temporary/gamestudio";
  const base = fs.existsSync(configuredBase) ? configuredBase : os.tmpdir();
  fs.mkdirSync(base, { recursive: true });
  const dir = fs.mkdtempSync(path.join(base, prefix));
  tempDirs.push(dir);
  return dir;
}

function readAllNdjsonEntries(dir: string): LocalDiagEntry[] {
  if (!fs.existsSync(dir)) return [];
  const entries: LocalDiagEntry[] = [];
  for (const name of fs.readdirSync(dir).sort()) {
    if (!name.endsWith(".ndjson")) continue;
    const raw = fs.readFileSync(path.join(dir, name), "utf8");
    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      entries.push(JSON.parse(trimmed) as LocalDiagEntry);
    }
  }
  return entries;
}

function collectObjectKeys(value: unknown, out = new Set<string>()): Set<string> {
  if (!value || typeof value !== "object") return out;
  if (Array.isArray(value)) {
    for (const item of value) collectObjectKeys(item, out);
    return out;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out.add(k);
    collectObjectKeys(v, out);
  }
  return out;
}

afterEach(() => {
  resetDefaultLocalDiagnosticLogger();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("LocalDiagnosticLogger — release lock, privacy guards, redaction & rotation", () => {
  it("1. detects release mode strictly and hard-locks release builds to error-only local logs", () => {
    expect(
      resolveBuildLogMode({ env: { GAMESTUDIO_RELEASE_BUILD: "1" }, existsSync: () => true }),
    ).toBe("release");
    expect(
      resolveBuildLogMode({ env: { GAMESTUDIO_BUILD_MODE: "release" }, existsSync: () => true }),
    ).toBe("release");
    expect(
      resolveBuildLogMode({ env: { GAMESTUDIO_PACKAGED: "1" }, existsSync: () => true }),
    ).toBe("release");
    expect(
      resolveBuildLogMode({ serverRuntimeMode: "packaged", env: {}, existsSync: () => true }),
    ).toBe("release");
    expect(
      resolveBuildLogMode({
        serverRuntimeMode: "bundled_desktop",
        env: {},
        existsSync: () => true,
      }),
    ).toBe("release");
    expect(
      resolveBuildLogMode({
        env: {},
        moduleFilePath:
          "/Applications/GameStudio.app/Contents/Resources/server-runtime/dist/diagnostics/local-diagnostic-logger.js",
        existsSync: () => true,
      }),
    ).toBe("release");
    // Unconditional lock: dev/debug/trace env vars must NOT bypass packaged or release modes
    expect(
      resolveBuildLogMode({
        env: {
          GAMESTUDIO_PACKAGED: "1",
          GAMESTUDIO_LOCAL_DEBUG_LOG: "1",
          GAMESTUDIO_BUILD_MODE: "dev",
          GAMESTUDIO_SERVER_RUNTIME_MODE: "repo_dev",
          GAMESTUDIO_LOG_LEVEL: "trace",
        },
        existsSync: () => true,
      }),
    ).toBe("release");
    expect(
      resolveBuildLogMode({
        serverRuntimeMode: "bundled_desktop",
        env: {
          GAMESTUDIO_LOCAL_DEBUG_LOG: "1",
          GAMESTUDIO_BUILD_MODE: "dev",
          GAMESTUDIO_LOG_LEVEL: "trace",
        },
        existsSync: () => true,
      }),
    ).toBe("release");
    expect(
      resolveBuildLogMode({
        serverRuntimeMode: "packaged",
        env: {
          GAMESTUDIO_LOCAL_DEBUG_LOG: "1",
          GAMESTUDIO_BUILD_MODE: "dev",
          GAMESTUDIO_LOG_LEVEL: "trace",
        },
        existsSync: () => true,
      }),
    ).toBe("release");
    expect(
      resolveBuildLogMode({
        env: {
          GAMESTUDIO_LOCAL_DEBUG_LOG: "1",
          GAMESTUDIO_BUILD_MODE: "dev",
          GAMESTUDIO_SERVER_RUNTIME_MODE: "repo_dev",
          GAMESTUDIO_LOG_LEVEL: "trace",
        },
        moduleFilePath:
          "/Applications/GameStudio.app/Contents/Resources/server-runtime/apps/server/dist/diagnostics/local-diagnostic-logger.js",
        existsSync: () => true,
      }),
    ).toBe("release");
    expect(
      resolveBuildLogMode({
        env: {
          GAMESTUDIO_LOCAL_DEBUG_LOG: "1",
          GAMESTUDIO_BUILD_MODE: "dev",
          GAMESTUDIO_SERVER_RUNTIME_MODE: "repo_dev",
          GAMESTUDIO_LOG_LEVEL: "trace",
        },
        moduleFilePath:
          "C:\\Users\\Alice\\AppData\\Local\\Programs\\GameStudio\\resources\\server-runtime\\apps\\server\\dist\\diagnostics\\local-diagnostic-logger.js",
        existsSync: () => true,
      }),
    ).toBe("release");
    // Runtime manifest marker locks even non-standard install paths to release mode
    const customRuntimeRoot = makeTempDir("gs-custom-release-runtime-");
    const customDiagDir = path.join(customRuntimeRoot, "apps", "server", "dist", "diagnostics");
    fs.mkdirSync(customDiagDir, { recursive: true });
    fs.writeFileSync(
      path.join(customRuntimeRoot, "runtime-manifest.json"),
      JSON.stringify({ releaseBuild: true, buildLogMode: "release" }),
      "utf8",
    );
    expect(
      resolveBuildLogMode({
        env: {
          GAMESTUDIO_LOCAL_DEBUG_LOG: "1",
          GAMESTUDIO_BUILD_MODE: "dev",
          GAMESTUDIO_SERVER_RUNTIME_MODE: "repo_dev",
          GAMESTUDIO_LOG_LEVEL: "trace",
        },
        moduleFilePath: path.join(customDiagDir, "local-diagnostic-logger.js"),
      }),
    ).toBe("release");
    expect(
      resolveBuildLogMode({
        env: { NODE_ENV: "production" },
        existsSync: () => false,
      }),
    ).toBe("release");
    expect(
      resolveBuildLogMode({
        env: { GAMESTUDIO_SERVER_RUNTIME_MODE: "standalone" },
        existsSync: () => false,
      }),
    ).toBe("release");

    const dataDir = makeTempDir("gs-release-");
    const releaseLogsDir = resolveDefaultLogsDir({ mode: "release", dataDir });
    expect(releaseLogsDir).toBe(path.join(dataDir, "logs"));

    const fixedNow = () => new Date("2027-02-03T04:05:06.789Z");
    const logger = createLocalDiagnosticLogger({
      mode: "release",
      logsDir: releaseLogsDir,
      level: "trace",
      env: { GAMESTUDIO_LOG_LEVEL: "trace" },
      now: fixedNow,
    });

    expect(logger.getMode()).toBe("release");
    expect(logger.getLevel()).toBe("error");
    expect(logger.isDebugDiagnosticEnabled()).toBe(false);

    // Attempting to raise level in release mode must stay clamped to error
    expect(logger.setRuntimeLogLevel("trace")).toBe("error");
    expect(logger.setRuntimeLogLevel("debug")).toBe("error");
    expect(logger.setRuntimeLogLevel("info")).toBe("error");
    expect(logger.setRuntimeLogLevel("warn")).toBe("error");

    expect(
      logger.logWarn({ domain: "orchestrator", event: "turn.warn", message: "drop warn" }),
    ).toBeNull();
    expect(
      logger.logInfo({ domain: "work_item", event: "work_item.created", message: "drop info" }),
    ).toBeNull();
    expect(
      logger.logDebug({ domain: "worker", event: "worker.tool_call", message: "drop debug" }),
    ).toBeNull();
    expect(
      logger.logTrace({ domain: "routing", event: "routing.selected", message: "drop trace" }),
    ).toBeNull();

    const okSpan = logger.startSpan({
      domain: "orchestrator",
      event: "turn.start",
      level: "info",
      emitStart: true,
    });
    expect(okSpan.end({ message: "must be dropped" })).toBeNull();
    expect(fs.existsSync(releaseLogsDir)).toBe(false);

    // Only errors persist in release mode, into error-YYYY-MM-DD.ndjson
    const errEntry = logger.logError({
      domain: "system",
      event: "auth.rejected",
      message: "fatal auth failure",
      error: new Error("invalid credentials"),
    });
    expect(errEntry).not.toBeNull();

    const failSpan = logger.startSpan({
      domain: "worker",
      event: "worker.tool_call",
      level: "debug",
      emitStart: true,
    });
    const failEntry = failSpan.fail(new Error("boom inside span"));
    expect(failEntry).not.toBeNull();

    const files = fs.readdirSync(releaseLogsDir).sort();
    expect(files).toEqual(["error-2027-02-03.ndjson"]);
    const entries = readAllNdjsonEntries(releaseLogsDir);
    expect(entries).toHaveLength(2);
    expect(entries.every((e) => e.level === "error")).toBe(true);
    expect(entries[1].error?.message).toBe("boom inside span");

    // Off is allowed in release mode, raising back to debug clamps to error
    expect(logger.setRuntimeLogLevel("off")).toBe("off");
    expect(
      logger.logError({ domain: "system", event: "system.error", message: "muted" }),
    ).toBeNull();
    expect(logger.setRuntimeLogLevel("debug")).toBe("error");
    expect(logger.getLevel()).toBe("error");
  });

  it("2. enforces zero network egress statically across diagnostics module and analyzer script", () => {
    const sourceFiles = fs
      .readdirSync(DIAGNOSTICS_SRC_DIR)
      .filter((name) => name.endsWith(".ts"))
      .map((name) => path.join(DIAGNOSTICS_SRC_DIR, name));
    sourceFiles.push(RUNTIME_LOG_PATH, ANALYZER_SCRIPT_PATH);

    const forbiddenPatterns: ReadonlyArray<{ label: string; regex: RegExp }> = [
      { label: "fetch()", regex: /\bfetch\s*\(/ },
      { label: "http/https request or get", regex: /\bhttps?\.(?:request|get)\b/ },
      { label: "node network module import", regex: /node:(?:http|https|net|tls|dgram|dns)\b/ },
      { label: "net.connect/createConnection", regex: /\bnet\.(?:connect|createConnection)\b/ },
      { label: "WebSocket", regex: /\bWebSocket\b/ },
      { label: "XMLHttpRequest", regex: /\bXMLHttpRequest\b/ },
      { label: "sendBeacon", regex: /\bsendBeacon\b/ },
      { label: "external URL literal", regex: /https?:\/\/|wss?:\/\//i },
    ];

    for (const filePath of sourceFiles) {
      const content = fs.readFileSync(filePath, "utf8");
      for (const rule of forbiddenPatterns) {
        expect(content, `${path.basename(filePath)} must not contain ${rule.label}`).not.toMatch(
          rule.regex,
        );
      }
    }
  });

  it("3. recursively redacts sensitive keys, credential strings, errors and circular refs while preserving token metrics", () => {
    const circular: Record<string, unknown> = { label: "root", secret: "top-secret-value" };
    circular.self = circular;

    const rawError = new Error(
      "Request failed with Bearer eyJhbGciOi.payload.sig and studio_session=sess_abc123; HttpOnly",
    );
    rawError.stack =
      "Error: sk-proj-1234567890abcdef\n    at ftp://alice:s3cr3t@example.local/file";

    const payload: Record<string, unknown> = {
      secret: "my-secret",
      token_hash: "hash-001",
      tokenHash: "hash-002",
      cookie: "studio_session=cookie-val-999; path=/",
      "set-cookie": "studio_session=set-cookie-val-888; HttpOnly",
      password: "super-password",
      passwd: "alt-password",
      authorization: "Bearer secret-auth-token",
      apiKey: "api-key-camel",
      api_key: "api-key-snake",
      credential: { nested: "cred-val" },
      private_key: "pem-raw-secret",
      nested: [
        {
          note: "Header Bearer xxx and sk-proj-1234567890abcdef",
          session: "studio_session=xxx; HttpOnly",
          pem: "-----BEGIN PRIVATE KEY-----\nABCDEF123456\n-----END PRIVATE KEY-----",
          url: "ftp://alice:s3cr3t@example.local/archive",
        },
      ],
      err: rawError,
      circular,
      inputTokens: 120,
      outputTokens: 45,
      cachedTokens: 10,
      totalTokens: 175,
      prompt_tokens: 120,
      completion_tokens: 45,
    };

    const redacted = redactSensitiveValue(payload) as Record<string, unknown>;
    const serialized = JSON.stringify(redacted);

    const leakedValues = [
      "my-secret",
      "hash-001",
      "hash-002",
      "cookie-val-999",
      "set-cookie-val-888",
      "super-password",
      "alt-password",
      "secret-auth-token",
      "api-key-camel",
      "api-key-snake",
      "cred-val",
      "pem-raw-secret",
      "top-secret-value",
      "eyJhbGciOi.payload.sig",
      "sess_abc123",
      "sk-proj-1234567890abcdef",
      "ABCDEF123456",
      "s3cr3t",
      "Bearer xxx",
      "studio_session=xxx",
    ];
    for (const secret of leakedValues) {
      expect(serialized, `secret value '${secret}' must be redacted`).not.toContain(secret);
    }
    expect(serialized).toContain("[REDACTED]");
    expect(serialized).toContain("[CIRCULAR]");

    // Token usage metrics must stay intact
    expect(redacted.inputTokens).toBe(120);
    expect(redacted.outputTokens).toBe(45);
    expect(redacted.cachedTokens).toBe(10);
    expect(redacted.totalTokens).toBe(175);
    expect(redacted.prompt_tokens).toBe(120);
    expect(redacted.completion_tokens).toBe(45);

    // Also verify disk write path redacts everything including entry.tokens
    const logsDir = makeTempDir("gs-redact-disk-");
    const logger = new LocalDiagnosticLogger({
      mode: "dev",
      logsDir,
      now: () => new Date("2027-02-04T00:00:00.000Z"),
    });
    logger.logError({
      domain: "system",
      event: "auth.rejected",
      message: "Bearer secret-msg-token studio_session=msg-cookie-123",
      error: rawError,
      tokens: { input: 120, output: 45, cached: 10, total: 175, costUsd: 0.002 },
      payload,
    });
    const rawDisk = fs.readFileSync(path.join(logsDir, "diag-2027-02-04.ndjson"), "utf8");
    expect(rawDisk).not.toContain("secret-msg-token");
    expect(rawDisk).not.toContain("msg-cookie-123");
    expect(rawDisk).not.toContain("hash-001");
    expect(rawDisk).not.toContain("super-password");
    const [parsed] = readAllNdjsonEntries(logsDir);
    expect(parsed.tokens).toEqual({
      input: 120,
      output: 45,
      cached: 10,
      total: 175,
      costUsd: 0.002,
    });
  });

  it("4. enables full trace logging in dev mode, supports dynamic level updates, and propagates spans", () => {
    expect(resolveBuildLogMode({ env: {} })).toBe("dev");

    const dataDir = makeTempDir("gs-dev-");
    const logsDir = resolveDefaultLogsDir({ mode: "dev", dataDir });
    expect(logsDir).toBe(path.join(dataDir, "logs", "diagnostics"));

    let clockMs = Date.parse("2027-02-05T10:00:00.000Z");
    const now = () => new Date(clockMs);
    const logger = new LocalDiagnosticLogger({
      mode: "dev",
      logsDir,
      env: {},
      now,
    });

    expect(logger.getLevel()).toBe("trace");
    expect(logger.isDebugDiagnosticEnabled()).toBe(true);
    expect(createTraceId()).toMatch(/^trc_[0-9a-f]{16}$/);
    expect(createSpanId()).toMatch(/^spn_[0-9a-f]{12}$/);

    const domains: DiagDomain[] = [
      "orchestrator",
      "work_item",
      "worker",
      "routing",
      "tokens",
      "system",
    ];
    for (const domain of domains) {
      logger.logTrace({ domain, event: "turn.start", message: `trace-${domain}` });
    }
    logger.logDebug({ domain: "worker", event: "worker.tools_injected" });
    logger.logInfo({ domain: "work_item", event: "work_item.created" });
    logger.logWarn({ domain: "routing", event: "routing.selected" });
    logger.logError({ domain: "system", event: "auth.rejected" });

    // Dynamic level switch to warn
    expect(logger.setRuntimeLogLevel("warn")).toBe("warn");
    expect(logger.logInfo({ domain: "system", event: "system.info" })).toBeNull();
    expect(logger.logDebug({ domain: "system", event: "system.debug" })).toBeNull();
    expect(logger.logTrace({ domain: "system", event: "system.trace" })).toBeNull();
    expect(logger.logWarn({ domain: "system", event: "system.warn" })).not.toBeNull();
    expect(logger.logError({ domain: "system", event: "system.error" })).not.toBeNull();

    // Off suppresses all
    expect(logger.setRuntimeLogLevel("off")).toBe("off");
    expect(logger.logError({ domain: "system", event: "system.muted" })).toBeNull();

    // Restore to trace and test parent/child span timing
    expect(logger.setRuntimeLogLevel("trace")).toBe("trace");
    const rootSpan = logger.startSpan({
      domain: "orchestrator",
      event: "turn.start",
      level: "info",
      workItemId: "wi-42",
      payload: { turn: 1 },
    });
    clockMs += 25;
    const childSpan = rootSpan.child({
      domain: "worker",
      event: "worker.tool_call",
      level: "debug",
      payload: { tool: "read_file" },
    });
    clockMs += 15;
    const childEnd = childSpan.end({ payload: { ok: true } });
    clockMs += 10;
    const rootEnd = rootSpan.end({ message: "turn done" });

    expect(childEnd?.traceId).toBe(rootSpan.traceId);
    expect(childEnd?.parentSpanId).toBe(rootSpan.spanId);
    expect(childEnd?.durationMs).toBe(15);
    expect(childEnd?.payload).toEqual({ tool: "read_file", ok: true });
    expect(rootEnd?.durationMs).toBe(50);

    // Default singleton helper works cleanly
    const singleton = getDefaultLocalDiagnosticLogger({ mode: "dev", logsDir, now });
    expect(singleton).toBe(getDefaultLocalDiagnosticLogger());

    const entries = readAllNdjsonEntries(logsDir);
    expect(entries).toHaveLength(6 + 4 + 2 + 2);
    expect(new Set(entries.map((e) => e.domain))).toEqual(new Set(domains));
    expect(fs.readdirSync(logsDir)).toEqual(["diag-2027-02-05.ndjson"]);
  });

  it("5. rotates shards by maxFileBytes, cleans files older than retentionDays, and survives disk errors", () => {
    expect(DEFAULT_MAX_FILE_BYTES).toBe(50 * 1024 * 1024);
    expect(DEFAULT_RETENTION_DAYS).toBe(14);

    const logsDir = makeTempDir("gs-rotate-");
    const nowDate = new Date("2027-03-20T12:00:00.000Z");

    // Seed expired & retained files + unrelated file
    const expiredDiag = path.join(logsDir, "diag-2027-03-01.ndjson");
    const expiredShard = path.join(logsDir, "diag-2027-03-01.1.ndjson");
    const expiredErr = path.join(logsDir, "error-2027-03-05.ndjson");
    const boundaryKeep = path.join(logsDir, "diag-2027-03-06.ndjson"); // exactly 14 days old
    const recentKeep = path.join(logsDir, "error-2027-03-19.ndjson");
    const unrelatedKeep = path.join(logsDir, "keep.txt");
    for (const file of [
      expiredDiag,
      expiredShard,
      expiredErr,
      boundaryKeep,
      recentKeep,
      unrelatedKeep,
    ]) {
      fs.writeFileSync(file, "seed\n", "utf8");
    }

    const logger = new LocalDiagnosticLogger({
      mode: "dev",
      logsDir,
      maxFileBytes: 512,
      retentionDays: 14,
      now: () => nowDate,
    });

    for (let i = 0; i < 8; i += 1) {
      logger.logInfo({
        domain: "worker",
        event: "worker.tool_call",
        message: `entry-${i}-${"x".repeat(160)}`,
        workItemId: `wi-${i}`,
      });
    }

    const files = fs.readdirSync(logsDir).sort();
    expect(files).toContain("diag-2027-03-20.1.ndjson");
    expect(files).toContain("diag-2027-03-20.2.ndjson");
    expect(files).toContain("diag-2027-03-20.ndjson");
    expect(files).not.toContain("diag-2027-03-01.ndjson");
    expect(files).not.toContain("diag-2027-03-01.1.ndjson");
    expect(files).not.toContain("error-2027-03-05.ndjson");
    expect(files).toContain("diag-2027-03-06.ndjson");
    expect(files).toContain("error-2027-03-19.ndjson");
    expect(files).toContain("keep.txt");

    const rotatedTodayEntries: LocalDiagEntry[] = [];
    for (const name of files.filter((f) => f.startsWith("diag-2027-03-20"))) {
      for (const line of fs.readFileSync(path.join(logsDir, name), "utf8").split("\n")) {
        if (line.trim()) rotatedTodayEntries.push(JSON.parse(line) as LocalDiagEntry);
      }
    }
    expect(rotatedTodayEntries).toHaveLength(8);

    // Disk failure safety: logsDir points to a regular file
    const blockerFile = path.join(makeTempDir("gs-disk-fail-"), "not-a-dir");
    fs.writeFileSync(blockerFile, "blocked", "utf8");
    const brokenLogger = new LocalDiagnosticLogger({
      mode: "dev",
      logsDir: blockerFile,
      now: () => nowDate,
    });
    expect(() =>
      brokenLogger.logError({ domain: "system", event: "system.error", message: "safe fail" }),
    ).not.toThrow();
    expect(
      brokenLogger.logInfo({ domain: "system", event: "system.info", message: "safe fail" }),
    ).toBeNull();
    expect(brokenLogger.getStats().writeErrorCount).toBe(2);
  });

  it("6. forbids any telemetry naming pollution in sources, filenames, and serialized keys", () => {
    const sourceFiles = fs
      .readdirSync(DIAGNOSTICS_SRC_DIR)
      .filter((name) => name.endsWith(".ts"))
      .map((name) => path.join(DIAGNOSTICS_SRC_DIR, name));
    sourceFiles.push(RUNTIME_LOG_PATH, ANALYZER_SCRIPT_PATH);

    for (const filePath of sourceFiles) {
      expect(path.basename(filePath)).not.toMatch(/telemetry/i);
      const content = fs.readFileSync(filePath, "utf8");
      expect(content, `${path.basename(filePath)} must not mention telemetry`).not.toMatch(
        /telemetry/i,
      );
      expect(content, `${path.basename(filePath)} must not mention Chinese term`).not.toContain(
        "遥测",
      );
    }

    const logsDir = makeTempDir("gs-naming-");
    const logger = new LocalDiagnosticLogger({
      mode: "dev",
      logsDir,
      now: () => new Date("2027-02-06T00:00:00.000Z"),
    });
    const entry = logger.logInfo({
      domain: "tokens",
      event: "tokens.usage",
      workItemId: "wi-1",
      tokens: { input: 10, output: 20, cached: 5, total: 35, costUsd: 0.001 },
    });
    expect(entry).not.toBeNull();
    for (const fileName of fs.readdirSync(logsDir)) {
      expect(fileName).not.toMatch(/telemetry/i);
    }
    const keys = collectObjectKeys(entry);
    for (const key of keys) {
      expect(key).not.toMatch(/telemetry/i);
      expect(key).not.toContain("遥测");
    }
  });
});
