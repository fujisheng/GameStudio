#!/usr/bin/env node
/**
 * Matrix A: macOS real .app.tar.gz atomic swap + real Electron net.fetch IPC E2E verifier.
 *
 * Usage:
 *   node scripts/verify-auto-update-e2e-mac.mjs
 *   node scripts/verify-auto-update-e2e-mac.mjs --baseline-dir /path/to/baseline-v093
 *
 * Safety invariants:
 * - Never modifies /Applications/GameStudio.app (read-only CoW copy of bundled node).
 * - Never touches or restarts the live :3900 server.
 * - Never calls tccutil.
 * - Isolates all temporary apps, data, auth, HOME, and Electron userData under TMPDIR.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createRequire, registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  generateMinisignKeypair,
  signFileWithMinisign,
} from "../apps/desktop-electron/scripts/sign-minisign.mjs";

const require = createRequire(import.meta.url);
if (typeof registerHooks === "function") {
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "electron") {
        return { url: "data:text/javascript,export const app={};export const BaseWindow=class{};export const WebContentsView=class{};export const Menu={};export const Tray=class{};export const nativeImage={};export const nativeTheme={};export const screen={};export const session={};export const shell={};export const dialog={};export default {};", shortCircuit: true };
      }
      return nextResolve(specifier, context);
    },
  });
}
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const APP_DIR = path.join(REPO_ROOT, "apps", "desktop-electron");
const DEFAULT_TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir());
const SCRATCH_PARENT = path.join(DEFAULT_TEMP_BASE, "auto-update-e2e-red-green");
const AUDIT_V093_DIR = "/Volumes/FData/MacStorage/Temporary/gamestudio/auto-update-audit/v0.9.3";
const REF_BUNDLED_NODE = "/Applications/GameStudio.app/Contents/Resources/server-runtime/bin/node";
function deriveMacTestVersions() {
  const pkg = JSON.parse(fs.readFileSync(path.join(APP_DIR, "package.json"), "utf8"));
  const cleaned = String(pkg?.version || "0.9.6").trim().replace(/^v/i, "");
  const core = cleaned.split(/[-+]/)[0] || "0.9.6";
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(core);
  if (!match) return { target: "0.9.7-test", negBase: "0.9.8" };
  const patch = Number.parseInt(match[3], 10);
  return {
    target: `${match[1]}.${match[2]}.${patch + 1}-test`,
    negBase: `${match[1]}.${match[2]}.${patch + 2}`,
  };
}
const MAC_TEST_VERSIONS = deriveMacTestVersions();
const TEST_TARGET_VERSION = MAC_TEST_VERSIONS.target;
const TEST_NEG_VERSION_BASE = MAC_TEST_VERSIONS.negBase;

function parseArgs(argv) {
  const opts = {
    baselineDir: null,
    keepTmp: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--baseline-dir" && argv[i + 1]) {
      opts.baselineDir = path.resolve(argv[++i]);
    } else if (arg === "--keep-tmp") {
      opts.keepTmp = true;
    }
  }
  return opts;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      srv.close(() => resolve(addr && typeof addr === "object" ? addr.port : 0));
    });
  });
}

function findListeningPid(port) {
  if (process.platform === "win32") return null;
  const res = spawnSync("lsof", ["-nP", `-tiTCP:${port}`, "-sTCP:LISTEN"], {
    encoding: "utf8",
  });
  if (res.status !== 0 || !res.stdout) return null;
  const first = res.stdout.trim().split(/\r?\n/)[0];
  const pid = Number.parseInt(first || "", 10);
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}

function isInsideDir(candidatePath, dirPath) {
  const cand = path.resolve(candidatePath);
  const dir = path.resolve(dirPath);
  return cand === dir || cand.startsWith(`${dir}${path.sep}`);
}

function assert(cond, message) {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

function getCodesignTeamId(binaryPath) {
  const res = spawnSync("codesign", ["-dv", binaryPath], { encoding: "utf8" });
  const combined = `${res.stdout || ""}\n${res.stderr || ""}`;
  const match = /TeamIdentifier=([^\s\n]+)/.exec(combined);
  return {
    status: res.status,
    teamId: match ? match[1] : null,
    raw: combined.trim(),
  };
}

function createTestAppBundle(appPath, version, nodeSourcePath) {
  const contentsDir = path.join(appPath, "Contents");
  const macosDir = path.join(contentsDir, "MacOS");
  const fwVersionADir = path.join(contentsDir, "Frameworks", "Helper.framework", "Versions", "A");
  const nodeDir = path.join(contentsDir, "Resources", "server-runtime", "bin");
  fs.mkdirSync(macosDir, { recursive: true });
  fs.mkdirSync(fwVersionADir, { recursive: true });
  fs.mkdirSync(nodeDir, { recursive: true });

  fs.writeFileSync(
    path.join(contentsDir, "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key>
  <string>GameStudio</string>
  <key>CFBundleIdentifier</key>
  <string>com.gamestudio.workbench</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>LSUIElement</key>
  <true/>
  <key>CFBundleName</key>
  <string>GameStudio</string>
  <key>CFBundleShortVersionString</key>
  <string>${version}</string>
  <key>CFBundleVersion</key>
  <string>${version}</string>
</dict>
</plist>
`,
    "utf8",
  );
  const exeFile = path.join(macosDir, "GameStudio");
  fs.writeFileSync(exeFile, `#!/bin/sh\necho "GameStudio ${version}"\n`, { mode: 0o755 });
  fs.symlinkSync("GameStudio", path.join(macosDir, "GameStudioLink"));
  fs.writeFileSync(path.join(fwVersionADir, "Helper"), "helper-binary\n", { mode: 0o755 });
  fs.symlinkSync(
    "A",
    path.join(contentsDir, "Frameworks", "Helper.framework", "Versions", "Current"),
  );
  const targetNode = path.join(nodeDir, "node");
  fs.copyFileSync(nodeSourcePath, targetNode, fs.constants.COPYFILE_FICLONE);
  fs.chmodSync(targetNode, 0o755);
}

function verifySwappedBundle(appPath, expectedVersion, expectNodeTeamId) {
  const plist = fs.readFileSync(path.join(appPath, "Contents", "Info.plist"), "utf8");
  assert(plist.includes(`<string>${expectedVersion}</string>`), `Info.plist expected ${expectedVersion}`);
  const exeLink = path.join(appPath, "Contents", "MacOS", "GameStudioLink");
  assert(fs.lstatSync(exeLink).isSymbolicLink(), "GameStudioLink must remain a symlink");
  assert(fs.readlinkSync(exeLink) === "GameStudio", `GameStudioLink target mismatch: ${fs.readlinkSync(exeLink)}`);
  const fwLink = path.join(
    appPath,
    "Contents",
    "Frameworks",
    "Helper.framework",
    "Versions",
    "Current",
  );
  assert(fs.lstatSync(fwLink).isSymbolicLink(), "Framework Current must remain a symlink");
  assert(fs.readlinkSync(fwLink) === "A", `Framework Current target mismatch: ${fs.readlinkSync(fwLink)}`);
  const bundledNode = path.join(appPath, "Contents", "Resources", "server-runtime", "bin", "node");
  assert(fs.existsSync(bundledNode), "Bundled node must exist after swap");
  const cs = getCodesignTeamId(bundledNode);
  if (expectNodeTeamId) {
    assert(
      cs.teamId === expectNodeTeamId,
      `Bundled node TeamIdentifier mismatch: expected=${expectNodeTeamId}, actual=${cs.teamId}`,
    );
  }
  return { version: expectedVersion, nodeTeamId: cs.teamId, symlinksIntact: true };
}

function resolveElectronBinary() {
  const pkgPath = require.resolve("electron/package.json", { paths: [APP_DIR, REPO_ROOT] });
  const dir = path.dirname(pkgPath);
  if (process.platform === "darwin") {
    return path.join(dir, "dist", "Electron.app", "Contents", "MacOS", "Electron");
  }
  return path.join(dir, "dist", process.platform === "win32" ? "electron.exe" : "electron");
}

async function waitForHealthz(port, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/healthz`);
      if (res.ok) {
        const json = await res.json();
        if (json?.status === "ok") return json;
      }
    } catch {
      // retry
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for isolated server /healthz on :${port}`);
}

async function connectCdp(cdpPort, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  let target = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
      if (res.ok) {
        const list = await res.json();
        target =
          list.find((t) => t.type === "page" && String(t.url).startsWith("gamestudio://")) ||
          list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
        if (target?.webSocketDebuggerUrl) break;
      }
    } catch {
      // retry
    }
    await sleep(150);
  }
  if (!target?.webSocketDebuggerUrl) {
    throw new Error(`No Electron CDP page target found on port ${cdpPort}`);
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("CDP WS open timeout")), 6000);
    ws.addEventListener("open", () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
    ws.addEventListener("error", (err) => {
      clearTimeout(timer);
      reject(new Error(`CDP WS error: ${err?.message || "unknown"}`));
    }, { once: true });
  });
  let nextId = 0;
  const pending = new Map();
  ws.addEventListener("message", (evt) => {
    const msg = JSON.parse(String(evt.data));
    if (typeof msg.id === "number" && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(`${msg.error.message} (${msg.error.code})`));
      else p.resolve(msg.result ?? {});
    }
  });
  const cdp = (method, params = {}, timeout = 30_000) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, timeout);
      pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      ws.send(JSON.stringify({ id, method, params }));
    });
  const evalJson = async (expression, awaitPromise = true, timeout = 30_000) => {
    const res = await cdp(
      "Runtime.evaluate",
      { expression, returnByValue: true, awaitPromise },
      timeout,
    );
    if (res.exceptionDetails) {
      throw new Error(
        `Renderer eval error: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`,
      );
    }
    return res.result?.value;
  };
  await cdp("Page.enable");
  await cdp("Runtime.enable");
  return { ws, cdp, evalJson };
}

function killPidSafe(pid) {
  if (!pid || pid <= 0) return;
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    // ignore
  }
}

async function waitPidExit(pid, timeoutMs = 4000) {
  if (!pid) return true;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    await sleep(100);
  }
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // ignore
  }
  return false;
}

async function startDualMockServers(fixtures) {
  const ghHeaders = [];
  const assetsHeaders = [];
  let assetsPort = 0;
  let ghPort = 0;

  const assetsServer = http.createServer((req, res) => {
    assetsHeaders.push({
      url: req.url,
      authorization: req.headers.authorization ?? null,
      cookie: req.headers.cookie ?? null,
    });
    if (req.url === "/release-assets/latest.json") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          version: fixtures.targetVersion,
          notes: "macOS E2E release",
          pub_date: "2026-12-30T14:00:00Z",
          platforms: {
            "darwin-aarch64": {
              url: `http://127.0.0.1:${ghPort}/releases/latest/download/GameStudio.app.tar.gz`,
              signature: fixtures.validSig,
            },
            "darwin-x86_64": {
              url: `http://127.0.0.1:${ghPort}/releases/latest/download/GameStudio.app.tar.gz`,
              signature: fixtures.validSig,
            },
          },
        }),
      );
      return;
    }
    if (req.url === "/release-assets/slow-chunked.app.tar.gz") {
      const data = fixtures.validArchiveBytes;
      res.writeHead(200, {
        "Content-Type": "application/gzip",
        "Content-Length": String(data.length),
      });
      const chunks = 7;
      const chunkSize = Math.max(1, Math.ceil(data.length / chunks));
      let offset = 0;
      const sendNext = () => {
        if (res.writableEnded || res.destroyed) return;
        if (offset >= data.length) {
          res.end();
          return;
        }
        const slice = data.subarray(offset, offset + chunkSize);
        offset += chunkSize;
        res.write(slice);
        if (offset < data.length) {
          setTimeout(sendNext, 110);
        } else {
          res.end();
        }
      };
      sendNext();
      return;
    }
    if (req.url === "/release-assets/stall-latest.json") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          version: `${TEST_NEG_VERSION_BASE}-stall`,
          pub_date: "2026-12-30T14:00:00Z",
          platforms: {
            "darwin-aarch64": {
              url: `http://127.0.0.1:${assetsPort}/release-assets/stall.app.tar.gz`,
              signature: fixtures.validSig,
            },
          },
        }),
      );
      return;
    }
    if (req.url === "/release-assets/stall.app.tar.gz") {
      res.writeHead(200, { "Content-Type": "application/gzip", "Content-Length": "100000" });
      res.write(Buffer.alloc(64, 0x41));
      const killer = setTimeout(() => {
        try {
          res.destroy();
        } catch {
          // ignore
        }
      }, 2000);
      res.on("close", () => clearTimeout(killer));
      return;
    }
    if (req.url === "/release-assets/tampered-latest.json") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          version: `${TEST_NEG_VERSION_BASE}-tampered`,
          pub_date: "2026-12-30T14:00:00Z",
          platforms: {
            "darwin-aarch64": {
              url: `http://127.0.0.1:${assetsPort}/release-assets/tampered.app.tar.gz`,
              signature: fixtures.validSig,
            },
          },
        }),
      );
      return;
    }
    if (req.url === "/release-assets/tampered.app.tar.gz") {
      res.writeHead(200, {
        "Content-Type": "application/gzip",
        "Content-Length": String(fixtures.tamperedArchiveBytes.length),
      });
      res.end(fixtures.tamperedArchiveBytes);
      return;
    }
    if (req.url === "/release-assets/corrupt-latest.json") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          version: `${TEST_NEG_VERSION_BASE}-corrupt`,
          pub_date: "2026-12-30T14:00:00Z",
          platforms: {
            "darwin-aarch64": {
              url: `http://127.0.0.1:${assetsPort}/release-assets/corrupt.app.tar.gz`,
              signature: fixtures.corruptSig,
            },
          },
        }),
      );
      return;
    }
    if (req.url === "/release-assets/corrupt.app.tar.gz") {
      res.writeHead(200, {
        "Content-Type": "application/gzip",
        "Content-Length": String(fixtures.corruptArchiveBytes.length),
      });
      res.end(fixtures.corruptArchiveBytes);
      return;
    }
    res.writeHead(404).end();
  });

  const ghServer = http.createServer((req, res) => {
    ghHeaders.push({
      url: req.url,
      authorization: req.headers.authorization ?? null,
      cookie: req.headers.cookie ?? null,
    });
    if (req.url === "/releases/latest/download/latest.json") {
      res.writeHead(302, {
        Location: `http://127.0.0.1:${ghPort}/releases/download/v${fixtures.targetVersion}/latest.json`,
      }).end();
      return;
    }
    if (req.url === `/releases/download/v${fixtures.targetVersion}/latest.json`) {
      res.writeHead(302, {
        Location: `http://127.0.0.1:${assetsPort}/release-assets/latest.json`,
      }).end();
      return;
    }
    if (req.url === "/releases/latest/download/GameStudio.app.tar.gz") {
      res.writeHead(302, {
        Location: `http://127.0.0.1:${ghPort}/releases/download/v${fixtures.targetVersion}/GameStudio.app.tar.gz`,
      }).end();
      return;
    }
    if (req.url === `/releases/download/v${fixtures.targetVersion}/GameStudio.app.tar.gz`) {
      res.writeHead(302, {
        Location: `http://127.0.0.1:${assetsPort}/release-assets/slow-chunked.app.tar.gz`,
      }).end();
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise((r) => assetsServer.listen(0, "127.0.0.1", r));
  assetsPort = assetsServer.address().port;
  await new Promise((r) => ghServer.listen(0, "127.0.0.1", r));
  ghPort = ghServer.address().port;

  return {
    ghServer,
    assetsServer,
    ghPort,
    assetsPort,
    ghHeaders,
    assetsHeaders,
    close: async () => {
      assetsServer.closeAllConnections?.();
      ghServer.closeAllConnections?.();
      await Promise.all([
        new Promise((r) => assetsServer.close(() => r())),
        new Promise((r) => ghServer.close(() => r())),
      ]);
    },
  };
}

async function withCrossVolumeRenameGuard(stagingDir, fn) {
  const originalRenameSync = fs.renameSync;
  fs.renameSync = function patchedRenameSync(src, dst) {
    const srcInStaging = isInsideDir(String(src), stagingDir);
    const dstInStaging = isInsideDir(String(dst), stagingDir);
    if (srcInStaging !== dstInStaging) {
      const err = new Error(`EXDEV: cross-device link not permitted, rename '${src}' -> '${dst}'`);
      err.code = "EXDEV";
      throw err;
    }
    return originalRenameSync.call(fs, src, dst);
  };
  try {
    return await fn();
  } finally {
    fs.renameSync = originalRenameSync;
  }
}

async function runElectronCheckAndSwap({
  scratchRoot,
  ghPort,
  assetsPort,
  kp,
  nodeSourcePath,
  expectNodeTeamId,
}) {
  const serverPort = await getFreePort();
  const dataDir = path.join(scratchRoot, "electron-server-data");
  const localAuthDir = path.join(scratchRoot, "electron-local-auth");
  const fakeHome = path.join(scratchRoot, "electron-home");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(localAuthDir, { recursive: true });
  fs.mkdirSync(fakeHome, { recursive: true });

  const serverProc = spawn(
    process.execPath,
    [path.join(REPO_ROOT, "apps", "server", "dist", "index.js")],
    {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        STUDIO_DATA_DIR: dataDir,
        STUDIO_LOCAL_AUTH_DIR: localAuthDir,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: String(serverPort),
        STUDIO_ADMIN_PASSWORD: "e2e-mac-verify-secret",
        STUDIO_WEB_DIST_DIR: path.join(REPO_ROOT, "apps", "web", "dist"),
        TMPDIR: DEFAULT_TEMP_BASE,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  await waitForHealthz(serverPort);

  const launchAndConnect = async (tag, extraEnv) => {
    const cdpPort = await getFreePort();
    const userDataDir = path.join(scratchRoot, `electron-ud-${tag}`);
    fs.mkdirSync(userDataDir, { recursive: true });
    let stderr = "";
    const proc = spawn(
      resolveElectronBinary(),
      [`--remote-debugging-port=${cdpPort}`, path.join(APP_DIR, "dist", "main.js")],
      {
        cwd: REPO_ROOT,
        env: {
          ...process.env,
          STUDIO_DATA_DIR: dataDir,
          STUDIO_LOCAL_AUTH_DIR: localAuthDir,
          HOME: fakeHome,
          GAMESTUDIO_ELECTRON_USER_DATA_DIR: userDataDir,
          GAMESTUDIO_SUPPRESS_STARTUP_DIALOGS: "1",
          GAMESTUDIO_ELECTRON_START_HIDDEN: "1",
          GAMESTUDIO_PORT: String(serverPort),
          GAMESTUDIO_DISABLE_LAUNCH_AGENT: "1",
          GAMESTUDIO_DISABLE_LEGACY_ROOT: "1",
          GAMESTUDIO_ROOT: REPO_ROOT,
          TMPDIR: DEFAULT_TEMP_BASE,
          ...extraEnv,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    proc.stderr.on("data", (d) => {
      stderr += d.toString();
    });
    const session = await connectCdp(cdpPort);
    const deadline = Date.now() + 15_000;
    let ready = false;
    while (Date.now() < deadline) {
      const info = await session
        .evalJson(`({
          runtime: window.gsDesktop?.runtime ?? null,
          href: location.href,
        })`)
        .catch(() => null);
      if (info?.runtime === "electron" && String(info.href).startsWith("gamestudio://")) {
        ready = true;
        break;
      }
      await sleep(150);
    }
    if (!ready) {
      throw new Error(`Electron bridge not ready (${tag}). stderr=${stderr}`);
    }
    return {
      proc,
      session,
      close: async () => {
        try {
          session.ws.close();
        } catch {
          // ignore
        }
        killPidSafe(proc.pid);
        await waitPidExit(proc.pid, 4000);
      },
    };
  };

  try {
    // Run 1: Pure production config (ZERO override env vars)
    const run1 = await launchAndConnect("prod", {});
    let prodCheck;
    let prodInsecureCheck;
    let prodInstallErr = "";
    try {
      const manifestUrl = `http://127.0.0.1:${ghPort}/releases/latest/download/latest.json`;
      prodCheck = await run1.session.evalJson(
        `window.gsDesktop.invoke("check_desktop_update", { endpoints: [${JSON.stringify(manifestUrl)}] })`,
      );
      assert(prodCheck?.available === true, `Run 1 check available expected true, got ${JSON.stringify(prodCheck)}`);
      assert(prodCheck?.version === TEST_TARGET_VERSION, `Run 1 version mismatch: ${JSON.stringify(prodCheck)}`);

      prodInsecureCheck = await run1.session.evalJson(
        `window.gsDesktop.invoke("check_desktop_update", { endpoints: ["http://example.com/latest.json"] })`,
      );
      assert(
        prodInsecureCheck?.available === false &&
          /HTTPS/i.test((prodInsecureCheck?.errors || []).join(" ")),
        `Run 1 insecure HTTP must be rejected: ${JSON.stringify(prodInsecureCheck)}`,
      );

      prodInstallErr = await run1.session.evalJson(
        `(async () => {
          try {
            await window.gsDesktop.invoke("install_desktop_update", {
              endpoints: [${JSON.stringify(manifestUrl)}],
              relaunch: false,
            });
            return "UNEXPECTED_SUCCESS";
          } catch (err) {
            return err && err.message ? err.message : String(err);
          }
        })()`,
      );
      assert(
        prodInstallErr !== "UNEXPECTED_SUCCESS" && /keyId mismatch|验签失败/i.test(prodInstallErr),
        `Run 1 production pubkey must reject synthetic key: ${prodInstallErr}`,
      );
    } finally {
      await run1.close();
    }

    // Run 2: Controlled loopback-only test override env vars -> real net.fetch + IPC progress + .app swap
    const electronTargetParent = path.join(scratchRoot, "electron-install-dir");
    const electronTargetApp = path.join(electronTargetParent, "GameStudio.app");
    fs.mkdirSync(electronTargetParent, { recursive: true });
    createTestAppBundle(electronTargetApp, "0.9.3", nodeSourcePath);

    const run2 = await launchAndConnect("override", {
      GAMESTUDIO_TEST_UPDATER_ALLOW_OVERRIDES: "1",
      GAMESTUDIO_TEST_UPDATER_PUBKEY_B64: kp.publicKeyBase64,
      GAMESTUDIO_TEST_UPDATER_TARGET_APP_PATH: electronTargetApp,
      GAMESTUDIO_TEST_UPDATER_IDLE_TIMEOUT_MS: "400",
    });
    let swapResult;
    try {
      const manifestUrl = `http://127.0.0.1:${ghPort}/releases/latest/download/latest.json`;
      swapResult = await run2.session.evalJson(
        `(async () => {
          const events = [];
          const unsub = window.gsDesktop.listen("desktop-update-progress", (ev) => {
            const p = ev && ev.payload && typeof ev.payload === "object" ? ev.payload : ev;
            events.push({
              phase: p.phase,
              downloadedBytes: p.downloadedBytes,
              totalBytes: p.totalBytes,
              version: p.version,
              message: p.message,
            });
          });
          try {
            const version = await window.gsDesktop.invoke("install_desktop_update", {
              endpoints: [${JSON.stringify(manifestUrl)}],
              relaunch: false,
            });
            return { version, events };
          } finally {
            unsub();
          }
        })()`,
        true,
        45_000,
      );
    } finally {
      await run2.close();
    }

    const phases = swapResult.events.map((e) => e.phase);
    const dlBytes = swapResult.events
      .filter((e) => e.phase === "downloading" && e.downloadedBytes > 0)
      .map((e) => e.downloadedBytes);
    assert(swapResult.version === TEST_TARGET_VERSION, `Run 2 version mismatch: ${JSON.stringify(swapResult)}`);
    assert(phases.includes("downloading"), `Run 2 missing downloading phase: ${JSON.stringify(phases)}`);
    assert(phases.includes("verifying"), `Run 2 missing verifying phase: ${JSON.stringify(phases)}`);
    assert(phases.includes("installing"), `Run 2 missing installing phase: ${JSON.stringify(phases)}`);
    assert(phases[phases.length - 1] === "installed", `Run 2 last phase must be installed: ${JSON.stringify(phases)}`);
    assert(dlBytes.length >= 2 && dlBytes[dlBytes.length - 1] > dlBytes[0], `Run 2 downloadedBytes did not grow: ${JSON.stringify(dlBytes)}`);
    const verified = verifySwappedBundle(electronTargetApp, TEST_TARGET_VERSION, expectNodeTeamId);

    // Run 3: Stalled stream over real Electron net.request IPC triggers idle timeout abort cleanly
    const run3 = await launchAndConnect("stall", {
      GAMESTUDIO_TEST_UPDATER_ALLOW_OVERRIDES: "1",
      GAMESTUDIO_TEST_UPDATER_PUBKEY_B64: kp.publicKeyBase64,
      GAMESTUDIO_TEST_UPDATER_TARGET_APP_PATH: electronTargetApp,
      GAMESTUDIO_TEST_UPDATER_IDLE_TIMEOUT_MS: "200",
      GAMESTUDIO_TEST_UPDATER_MAX_RETRIES: "0",
    });
    let stallIpcErr = "";
    try {
      const stallManifestUrl = `http://127.0.0.1:${assetsPort}/release-assets/stall-latest.json`;
      stallIpcErr = await run3.session.evalJson(
        `(async () => {
          try {
            await window.gsDesktop.invoke("install_desktop_update", {
              endpoints: [${JSON.stringify(stallManifestUrl)}],
              relaunch: false,
            });
            return "UNEXPECTED_SUCCESS";
          } catch (err) {
            return err && err.message ? err.message : String(err);
          }
        })()`,
        true,
        15_000,
      );
    } finally {
      await run3.close();
    }
    assert(/空闲超时/.test(stallIpcErr), `Run 3 real Electron stall expected 空闲超时, got: ${stallIpcErr}`);
    verifySwappedBundle(electronTargetApp, TEST_TARGET_VERSION, expectNodeTeamId);

    // Run 4 (GREEN-A5): Real relaunch: true handoff (helper_ready -> waiting_parent -> relaunching -> succeeded)
    // Put ONLY the relaunch target .app & receipt on internal os.tmpdir() so macOS LaunchServices `open -n`
    // is not silently blocked by Removable Volume TCC when launching a freshly created bundle on /Volumes/FData.
    const relaunchScratch = fs.mkdtempSync(path.join("/tmp", "gs-mac-relaunch-"));
    const relaunchReceiptPath = path.join(relaunchScratch, "mac-relaunch-receipt.json");
    const relaunchBuildParent = path.join(scratchRoot, "build-target-relaunch");
    const relaunchBuiltApp = path.join(relaunchBuildParent, "GameStudio.app");
    createTestAppBundle(relaunchBuiltApp, TEST_TARGET_VERSION, nodeSourcePath);
    const relaunchPlistPath = path.join(relaunchBuiltApp, "Contents", "Info.plist");
    fs.writeFileSync(
      relaunchPlistPath,
      fs
        .readFileSync(relaunchPlistPath, "utf8")
        .replace(
          "<string>com.gamestudio.workbench</string>",
          "<string>com.gamestudio.workbench.e2e-relaunch</string>",
        ),
      "utf8",
    );
    const relaunchExePath = path.join(relaunchBuiltApp, "Contents", "MacOS", "GameStudio");
    const relaunchProbeC = path.join(scratchRoot, "relaunch-probe.c");
    const escCStr = (v) => String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    fs.writeFileSync(
      relaunchProbeC,
      `#include <stdio.h>
#include <unistd.h>
int main(int argc, char **argv) {
  FILE *f = fopen("${escCStr(relaunchReceiptPath)}", "w");
  if (f) {
    fprintf(f, "{\\"pid\\":%d,\\"version\\":\\"${escCStr(TEST_TARGET_VERSION)}\\",\\"args\\":\\"", (int)getpid());
    for (int i = 1; i < argc; i++) {
      if (i > 1) fputc(' ', f);
      fputs(argv[i], f);
    }
    fprintf(f, "\\"}\\n");
    fclose(f);
  }
  return 0;
}
`,
      "utf8",
    );
    const ccRes = spawnSync("cc", [relaunchProbeC, "-o", relaunchExePath], {
      encoding: "utf8",
    });
    if (ccRes.status === 0) {
      fs.chmodSync(relaunchExePath, 0o755);
      spawnSync("codesign", ["-f", "-s", "-", relaunchExePath], { encoding: "utf8" });
    } else {
      fs.writeFileSync(
        relaunchExePath,
        `#!/bin/sh
printf '{"pid":%s,"version":"${TEST_TARGET_VERSION}","args":"%s"}\\n' "$$" "$*" > "${relaunchReceiptPath}"
exit 0
`,
        { mode: 0o755 },
      );
    }
    const relaunchTarPath = path.join(scratchRoot, `GameStudio_${TEST_TARGET_VERSION}_relaunch.app.tar.gz`);
    execFileSync("tar", ["-czpf", relaunchTarPath, "-C", relaunchBuildParent, "GameStudio.app"], {
      windowsHide: true,
    });
    const relaunchTarBytes = fs.readFileSync(relaunchTarPath);
    const relaunchKeyFile = path.join(scratchRoot, "test-minisign.key");
    const { signature: relaunchSig } = await signFileWithMinisign(relaunchTarPath, {
      keyFile: relaunchKeyFile,
      verifyPubkey: kp.publicKeyBase64,
    });
    const relaunchSrv = http.createServer((req, res) => {
      if (req.url === "/latest.json") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            version: TEST_TARGET_VERSION,
            notes: "relaunch handoff E2E",
            pub_date: new Date().toISOString(),
            platforms: {
              "darwin-aarch64": {
                url: `http://127.0.0.1:${relaunchSrvPort}/relaunch.app.tar.gz`,
                signature: relaunchSig,
              },
              "darwin-x86_64": {
                url: `http://127.0.0.1:${relaunchSrvPort}/relaunch.app.tar.gz`,
                signature: relaunchSig,
              },
            },
          }),
        );
      } else if (req.url === "/relaunch.app.tar.gz") {
        res.writeHead(200, { "Content-Type": "application/gzip" });
        res.end(relaunchTarBytes);
      } else {
        res.writeHead(404).end();
      }
    });
    await new Promise((r) => relaunchSrv.listen(0, "127.0.0.1", r));
    const relaunchSrvPort = relaunchSrv.address().port;

    let realRelaunchResult;
    try {
      const relaunchTargetParent = path.join(relaunchScratch, "electron-relaunch-install-dir");
      const relaunchTargetApp = path.join(relaunchTargetParent, "GameStudio.app");
      fs.mkdirSync(relaunchTargetParent, { recursive: true });
      createTestAppBundle(relaunchTargetApp, "0.9.3", nodeSourcePath);

      const run4 = await launchAndConnect("relaunch", {
        GAMESTUDIO_TEST_UPDATER_ALLOW_OVERRIDES: "1",
        GAMESTUDIO_TEST_UPDATER_PUBKEY_B64: kp.publicKeyBase64,
        GAMESTUDIO_TEST_UPDATER_TARGET_APP_PATH: relaunchTargetApp,
      });
      const oldPid = run4.proc.pid;
      const run4UserDataDir = path.join(scratchRoot, "electron-ud-relaunch");
      const run4StatePath = path.join(run4UserDataDir, "updater-handoff-state.json");
      let installedVer4 = "";
      try {
        installedVer4 = await run4.session.evalJson(
          `window.gsDesktop.invoke("install_desktop_update", {
            endpoints: [${JSON.stringify(`http://127.0.0.1:${relaunchSrvPort}/latest.json`)}],
            relaunch: true,
          })`,
          true,
          45_000,
        );
      } finally {
        try {
          run4.session.ws.close();
        } catch {
          // ignore
        }
      }
      assert(installedVer4 === TEST_TARGET_VERSION, `Run 4 expected ${TEST_TARGET_VERSION}, got ${installedVer4}`);
      const exited = await waitPidExit(oldPid, 15_000);
      assert(exited, `Run 4 old Electron PID ${oldPid} did not exit after relaunch: true`);

      const receiptDeadline = Date.now() + 15_000;
      let receipt = null;
      while (Date.now() < receiptDeadline) {
        if (fs.existsSync(relaunchReceiptPath)) {
          try {
            receipt = JSON.parse(fs.readFileSync(relaunchReceiptPath, "utf8"));
            break;
          } catch {
            // retry
          }
        }
        await sleep(100);
      }
      assert(receipt, "Run 4 relaunch receipt was not written by swapped GameStudio.app");
      assert(receipt.pid !== oldPid, `Run 4 relaunched PID must differ from old PID ${oldPid}`);
      assert(receipt.version === TEST_TARGET_VERSION, `Run 4 receipt version mismatch: ${JSON.stringify(receipt)}`);
      assert(
        String(receipt.args || "").includes("--replace-existing"),
        `Run 4 receipt missing --replace-existing: ${JSON.stringify(receipt)}`,
      );

      let finalState4 = null;
      const stDeadline = Date.now() + 5_000;
      while (Date.now() < stDeadline) {
        if (fs.existsSync(run4StatePath)) {
          try {
            const parsed = JSON.parse(fs.readFileSync(run4StatePath, "utf8"));
            if (parsed.phase === "succeeded") {
              finalState4 = parsed;
              break;
            }
          } catch {
            // ignore
          }
        }
        await sleep(80);
      }
      assert(finalState4, "Run 4 updater-handoff-state.json never reached succeeded");
      assert(finalState4.helperPid > 0, `Run 4 invalid helperPid: ${JSON.stringify(finalState4)}`);
      for (const reqPhase of ["helper_ready", "waiting_parent", "relaunching", "succeeded"]) {
        assert(
          Array.isArray(finalState4.phaseHistory) && finalState4.phaseHistory.includes(reqPhase),
          `Run 4 missing phase ${reqPhase} in ${JSON.stringify(finalState4.phaseHistory)}`,
        );
      }
      const relaunchBundleCheck = verifySwappedBundle(relaunchTargetApp, TEST_TARGET_VERSION, expectNodeTeamId);
      realRelaunchResult = {
        ok: true,
        oldPid,
        newPid: receipt.pid,
        helperPid: finalState4.helperPid,
        phaseHistory: finalState4.phaseHistory,
        bundleCheck: relaunchBundleCheck,
      };
    } finally {
      relaunchSrv.closeAllConnections?.();
      await new Promise((r) => relaunchSrv.close(() => r()));
      fs.rmSync(relaunchScratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
    }

    // Run 5 (GREEN-A6): Forced handoff spawn failure aborts quit, logs Item-129 error, persists state & dismisses via IPC
    const failTargetParent = path.join(scratchRoot, "electron-fail-install-dir");
    const failTargetApp = path.join(failTargetParent, "GameStudio.app");
    fs.mkdirSync(failTargetParent, { recursive: true });
    createTestAppBundle(failTargetApp, "0.9.3", nodeSourcePath);
    const run5 = await launchAndConnect("handoff-fail", {
      GAMESTUDIO_TEST_UPDATER_ALLOW_OVERRIDES: "1",
      GAMESTUDIO_TEST_UPDATER_PUBKEY_B64: kp.publicKeyBase64,
      GAMESTUDIO_TEST_UPDATER_TARGET_APP_PATH: failTargetApp,
      GAMESTUDIO_TEST_UPDATER_FORCE_HANDOFF_SPAWN_FAIL: "1",
      GAMESTUDIO_TEST_UPDATER_HANDOFF_TIMEOUT_MS: "600",
    });
    let handoffFailResult;
    try {
      const failPid = run5.proc.pid;
      const manifestUrl = `http://127.0.0.1:${ghPort}/releases/latest/download/latest.json`;
      const failErr = await run5.session.evalJson(
        `(async () => {
          try {
            await window.gsDesktop.invoke("install_desktop_update", {
              endpoints: [${JSON.stringify(manifestUrl)}],
              relaunch: true,
            });
            return "UNEXPECTED_SUCCESS";
          } catch (err) {
            return err && err.message ? err.message : String(err);
          }
        })()`,
        true,
        30_000,
      );
      assert(
        /HANDOFF_SPAWN_FAILED|交接/.test(String(failErr)),
        `Run 5 expected HANDOFF_SPAWN_FAILED, got: ${failErr}`,
      );
      await sleep(1200);
      assert(
        run5.proc.exitCode === null && !run5.proc.killed,
        `Run 5 parent PID ${failPid} unexpectedly exited after handoff spawn failure`,
      );
      const st5 = await run5.session.evalJson(
        `window.gsDesktop.invoke("get_desktop_update_handoff_state")`,
      );
      assert(st5?.phase === "failed" && st5?.acknowledged === false, `Run 5 invalid handoff state: ${JSON.stringify(st5)}`);
      assert(st5?.errorLogPath && fs.existsSync(st5.errorLogPath), `Run 5 missing Item-129 error log: ${JSON.stringify(st5)}`);
      const logLines = fs
        .readFileSync(st5.errorLogPath, "utf8")
        .trim()
        .split(/\r?\n/)
        .map((l) => JSON.parse(l));
      assert(
        logLines.some((r) => r.level === "error" && r.event === "desktop.updater.handoff_failed"),
        `Run 5 error log missing desktop.updater.handoff_failed: ${JSON.stringify(logLines)}`,
      );
      const dismissRes = await run5.session.evalJson(
        `window.gsDesktop.invoke("dismiss_desktop_update_handoff_state")`,
      );
      assert(dismissRes?.ok === true, `Run 5 dismiss failed: ${JSON.stringify(dismissRes)}`);
      const st5After = await run5.session.evalJson(
        `window.gsDesktop.invoke("get_desktop_update_handoff_state")`,
      );
      assert(st5After?.acknowledged === true, `Run 5 expected acknowledged=true: ${JSON.stringify(st5After)}`);
      handoffFailResult = {
        ok: true,
        parentStayedAlive: true,
        errorCode: st5.errorCode,
        errorLogPath: st5.errorLogPath,
        dismissed: true,
      };
    } finally {
      await run5.close();
    }

    return {
      ok: true,
      prodRun: {
        checkAvailable: prodCheck.available,
        checkVersion: prodCheck.version,
        insecureHttpRejected: true,
        prodPubkeyRejectedError: prodInstallErr,
      },
      overrideRun: {
        installedVersion: swapResult.version,
        phases,
        downloadProgressSamples: dlBytes.length,
        finalDownloadedBytes: dlBytes[dlBytes.length - 1],
        swappedBundle: verified,
      },
      stallRun: {
        idleTimeoutRejected: true,
        error: stallIpcErr,
      },
      realRelaunchHandoff: realRelaunchResult,
      handoffFailureAndAbortQuit: handoffFailResult,
    };
  } finally {
    killPidSafe(serverProc.pid);
    await waitPidExit(serverProc.pid, 4000);
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  fs.mkdirSync(SCRATCH_PARENT, { recursive: true });
  const scratchRoot = fs.mkdtempSync(path.join(SCRATCH_PARENT, `mac-e2e-${Date.now()}-`));
  const live3900Before = findListeningPid(3900);
  const startAll = Date.now();
  const report = {
    startedAt: new Date().toISOString(),
    platform: process.platform,
    arch: process.arch,
    baselineDir: opts.baselineDir,
    live3900Before,
    red: {},
    green: {},
  };

  let mockServers = null;
  try {
    const nodeSourcePath = fs.existsSync(REF_BUNDLED_NODE) ? REF_BUNDLED_NODE : process.execPath;
    const refCs = getCodesignTeamId(nodeSourcePath);
    const expectNodeTeamId = nodeSourcePath === REF_BUNDLED_NODE ? "HX7739G8FX" : refCs.teamId;
    console.log(`[setup] nodeSource=${nodeSourcePath} TeamIdentifier=${refCs.teamId ?? "none"}`);

    // Build test target app bundle & tarball + real Minisign keypair/signatures
    const buildParent = path.join(scratchRoot, "build-target");
    const builtApp = path.join(buildParent, "GameStudio.app");
    createTestAppBundle(builtApp, TEST_TARGET_VERSION, nodeSourcePath);

    const archivePath = path.join(scratchRoot, `GameStudio_${TEST_TARGET_VERSION}_aarch64.app.tar.gz`);
    execFileSync("tar", ["-czpf", archivePath, "-C", buildParent, "GameStudio.app"], {
      windowsHide: true,
    });
    const validArchiveBytes = fs.readFileSync(archivePath);
    const tamperedArchiveBytes = Buffer.from(validArchiveBytes);
    tamperedArchiveBytes[Math.floor(tamperedArchiveBytes.length / 2)] ^= 0x01;

    const corruptArchivePath = path.join(scratchRoot, "corrupt.app.tar.gz");
    const corruptArchiveBytes = Buffer.from("NOT-A-VALID-GZIP-TARBALL-PAYLOAD-FOR-ROLLBACK-TEST");
    fs.writeFileSync(corruptArchivePath, corruptArchiveBytes);

    const kp = generateMinisignKeypair({ encrypted: false });
    const keyFile = path.join(scratchRoot, "test-minisign.key");
    fs.writeFileSync(keyFile, kp.secretKeyText, { mode: 0o600 });
    const { signature: validSig } = await signFileWithMinisign(archivePath, {
      keyFile,
      verifyPubkey: kp.publicKeyBase64,
    });
    const { signature: corruptSig } = await signFileWithMinisign(corruptArchivePath, {
      keyFile,
      verifyPubkey: kp.publicKeyBase64,
    });

    mockServers = await startDualMockServers({
      targetVersion: TEST_TARGET_VERSION,
      validArchiveBytes,
      validSig,
      tamperedArchiveBytes,
      corruptArchiveBytes,
      corruptSig,
    });
    const ghManifestUrl = `http://127.0.0.1:${mockServers.ghPort}/releases/latest/download/latest.json`;
    console.log(
      `[setup] mockGithub=127.0.0.1:${mockServers.ghPort} mockAssets=127.0.0.1:${mockServers.assetsPort} archiveBytes=${validArchiveBytes.length}`,
    );

    // ==================== RED (baseline 521819d) ====================
    if (opts.baselineDir) {
      const baseDist = path.join(opts.baselineDir, "apps", "desktop-electron", "dist");
      const baseUpdater = await import(pathToFileURL(path.join(baseDist, "updater.js")).href);
      const basePaths = await import(pathToFileURL(path.join(baseDist, "paths.js")).href);
      const baseServerMgr = await import(pathToFileURL(path.join(baseDist, "server-manager.js")).href);
      const baseWinCtrl = await import(pathToFileURL(path.join(baseDist, "window-controller.js")).href);
      const baseMainSrc = fs.readFileSync(
        path.join(opts.baselineDir, "apps", "desktop-electron", "src", "main.ts"),
        "utf8",
      );

      // RED-A1: Slow chunked stream exceeds fixed 350ms total timeout -> AbortError
      // Baseline 521819d also lacks out.on("error") before writing, causing a real
      // delayed ERR_STREAM_DESTROYED uncaughtException after out.destroy() on Node 24.
      const redUncaught = [];
      const redUncaughtHandler = (err) => {
        redUncaught.push(err instanceof Error ? `${err.code ?? ""} ${err.message}`.trim() : String(err));
      };
      process.on("uncaughtException", redUncaughtHandler);
      const tRedA1 = Date.now();
      const redA1Dir = path.join(scratchRoot, "red-a1");
      const redA1App = path.join(redA1Dir, "GameStudio.app");
      const redA1Staging = path.join(scratchRoot, "red-a1-staging");
      createTestAppBundle(redA1App, "0.9.3", nodeSourcePath);
      let redA1Err = "";
      try {
        await baseUpdater.installDesktopUpdate(
          { endpoints: [ghManifestUrl], relaunch: false },
          {
            currentVersion: "0.9.3",
            publicKey: kp.publicKeyBase64,
            stagingDir: redA1Staging,
            targetAppPath: redA1App,
            platform: "darwin",
            arch: "arm64",
            installDirWritable: true,
            timeoutMs: 350,
          },
        );
      } catch (err) {
        redA1Err = err instanceof Error ? err.message : String(err);
      }
      assert(/aborted|AbortError/i.test(redA1Err), `RED-A1 expected AbortError, got: ${redA1Err}`);
      report.red.slowChunkedTimeout = {
        ok: true,
        durationMs: Date.now() - tRedA1,
        error: redA1Err,
      };
      console.log(`[RED-A1] slow chunked download failed as expected (${report.red.slowChunkedTimeout.durationMs}ms): ${redA1Err}`);

      // RED-A2: Cross-volume EXDEV in applyMacosAppSwap
      const tRedA2 = Date.now();
      const redA2Dir = path.join(scratchRoot, "red-a2");
      const redA2App = path.join(redA2Dir, "GameStudio.app");
      const redA2Staging = path.join(scratchRoot, "red-a2-staging");
      fs.mkdirSync(redA2Staging, { recursive: true });
      createTestAppBundle(redA2App, "0.9.3", nodeSourcePath);
      const redA2Archive = path.join(redA2Staging, "update.app.tar.gz");
      fs.copyFileSync(archivePath, redA2Archive);
      let redA2Err = "";
      await withCrossVolumeRenameGuard(redA2Staging, async () => {
        try {
          baseUpdater.applyMacosAppSwap({
            archivePath: redA2Archive,
            targetAppPath: redA2App,
            stagingDir: redA2Staging,
          });
        } catch (err) {
          redA2Err = err instanceof Error ? `${err.code ?? ""} ${err.message}`.trim() : String(err);
        }
      });
      assert(/EXDEV/i.test(redA2Err), `RED-A2 expected EXDEV, got: ${redA2Err}`);
      report.red.crossVolumeExdev = {
        ok: true,
        durationMs: Date.now() - tRedA2,
        error: redA2Err,
      };
      console.log(`[RED-A2] cross-volume rename threw EXDEV as expected (${report.red.crossVolumeExdev.durationMs}ms): ${redA2Err}`);

      // RED-A3: LaunchAgent unconditional stop
      const hasPreserveFn = typeof baseServerMgr.shouldPreserveLaunchAgentOnMacUpdate === "function";
      const hasStopBeforeUpdate =
        typeof baseServerMgr.ServerManager?.prototype?.stopLocalServerBeforeDesktopUpdate === "function";
      const mainCallsUnconditionalStop = baseMainSrc.includes(
        "stopLocalServerBeforeInstall: () => serverManager.stopDaemonServerGracefully()",
      );
      assert(!hasPreserveFn && !hasStopBeforeUpdate && mainCallsUnconditionalStop, "RED-A3 expected baseline to unconditionally stop LaunchAgent");
      report.red.launchAgentUnconditionalStop = {
        ok: true,
        hasShouldPreserveFn: hasPreserveFn,
        hasStopLocalServerBeforeDesktopUpdate: hasStopBeforeUpdate,
        mainCallsUnconditionalStop,
      };
      console.log(`[RED-A3] baseline unconditionally calls stopDaemonServerGracefully (hasPreserve=${hasPreserveFn}, hasStopMethod=${hasStopBeforeUpdate})`);

      // RED-A4: Leftover archive + missing AppTranslocation / clean relaunch guards
      const redA4Dir = path.join(scratchRoot, "red-a4");
      const redA4App = path.join(redA4Dir, "GameStudio.app");
      const redA4Staging = path.join(scratchRoot, "red-a4-staging");
      fs.mkdirSync(redA4Staging, { recursive: true });
      createTestAppBundle(redA4App, "0.9.3", nodeSourcePath);
      const redA4Archive = path.join(redA4Staging, "leftover.app.tar.gz");
      fs.copyFileSync(archivePath, redA4Archive);
      baseUpdater.applyMacosAppSwap({
        archivePath: redA4Archive,
        targetAppPath: redA4App,
        stagingDir: redA4Staging,
      });
      const archiveLeftBehind = fs.existsSync(redA4Archive);
      const hasTranslocation = typeof basePaths.isMacAppTranslocated === "function";
      const hasCleanEnv = typeof baseWinCtrl.buildCleanRelaunchEnv === "function";
      assert(archiveLeftBehind && !hasTranslocation && !hasCleanEnv, "RED-A4 baseline guards unexpectedly present");
      report.red.missingGuardsAndLeftoverArchive = {
        ok: true,
        archiveLeftBehind,
        hasIsMacAppTranslocated: hasTranslocation,
        hasBuildCleanRelaunchEnv: hasCleanEnv,
      };
      console.log(`[RED-A4] archiveLeftBehind=${archiveLeftBehind} hasIsMacAppTranslocated=${hasTranslocation} hasBuildCleanRelaunchEnv=${hasCleanEnv}`);

      // Give Node a tick to flush any delayed ERR_STREAM_DESTROYED from baseline 521819d before GREEN begins.
      await sleep(150);
      process.off("uncaughtException", redUncaughtHandler);
      if (redUncaught.length > 0) {
        report.red.baselineWriteStreamCrash = {
          ok: true,
          errors: redUncaught,
        };
        console.log(`[RED-A1b] baseline 521819d ALSO emitted unhandled WriteStream error: ${redUncaught.join(" | ")}`);
      }
    }

    // ==================== GREEN (HEAD) ====================
    const headDist = path.join(APP_DIR, "dist");
    const headUpdater = await import(pathToFileURL(path.join(headDist, "updater.js")).href);
    const headPaths = await import(pathToFileURL(path.join(headDist, "paths.js")).href);
    const headServerMgr = await import(pathToFileURL(path.join(headDist, "server-manager.js")).href);
    const headWinCtrl = await import(pathToFileURL(path.join(headDist, "window-controller.js")).href);
    const headContracts = await import(pathToFileURL(path.join(headDist, "contracts.js")).href);

    // GREEN-A1a: Cross-origin redirect strips Authorization & Cookie headers
    const tGreenA1 = Date.now();
    mockServers.ghHeaders.length = 0;
    mockServers.assetsHeaders.length = 0;
    const hdrRes = await headUpdater.fetchFollowingSafeRedirects({
      url: ghManifestUrl,
      init: {
        method: "GET",
        headers: {
          Authorization: "Bearer super-secret-token",
          Cookie: "studio_session=abc123",
        },
      },
    });
    await hdrRes.response.text();
    assert(mockServers.ghHeaders[0]?.authorization === "Bearer super-secret-token", "mockGithub should receive initial Authorization header");
    assert(mockServers.ghHeaders[0]?.cookie === "studio_session=abc123", "mockGithub should receive initial Cookie header");
    assert(mockServers.assetsHeaders.length >= 1, "mockAssets should receive redirected request");
    assert(
      mockServers.assetsHeaders.every((h) => h.authorization === null && h.cookie === null),
      `mockAssets must NOT receive Authorization/Cookie: ${JSON.stringify(mockServers.assetsHeaders)}`,
    );

    // GREEN-A1b: 2-hop 302 + slow chunked stream + Minisign + same-volume atomic swap under EXDEV guard
    const greenDir = path.join(scratchRoot, "green-a1");
    const greenApp = path.join(greenDir, "GameStudio.app");
    const greenStaging = path.join(scratchRoot, "green-a1-staging");
    createTestAppBundle(greenApp, "0.9.3", nodeSourcePath);

    const swappedVersion = await withCrossVolumeRenameGuard(greenStaging, async () => {
      return headUpdater.installDesktopUpdate(
        { endpoints: [ghManifestUrl], relaunch: false },
        {
          currentVersion: "0.9.3",
          publicKey: kp.publicKeyBase64,
          stagingDir: greenStaging,
          targetAppPath: greenApp,
          platform: "darwin",
          arch: "arm64",
          installDirWritable: true,
          idleTimeoutMs: 350,
          maxTotalTimeoutMs: 30_000,
        },
      );
    });
    assert(swappedVersion === TEST_TARGET_VERSION, `GREEN-A1 expected ${TEST_TARGET_VERSION}, got ${swappedVersion}`);
    const bundleCheck = verifySwappedBundle(greenApp, TEST_TARGET_VERSION, expectNodeTeamId);
    const remainingTars = fs.readdirSync(greenStaging).filter((f) => f.endsWith(".app.tar.gz"));
    assert(remainingTars.length === 0, `GREEN-A1 expected temp tarballs cleaned, found: ${remainingTars.join(",")}`);
    const preserveLaunchAgent = headServerMgr.shouldPreserveLaunchAgentOnMacUpdate({
      platform: "darwin",
      launchAgentLoaded: true,
      distinctDataDir: null,
      devKeepLaunchAgent: false,
    });
    assert(preserveLaunchAgent === true, "GREEN-A1 shouldPreserveLaunchAgentOnMacUpdate must return true");
    const cleanEnv = headWinCtrl.buildCleanRelaunchEnv({
      PATH: "/usr/bin:/bin",
      ELECTRON_RUN_AS_NODE: "1",
      NODE_OPTIONS: "--inspect",
      GAMESTUDIO_WEB_DEV_URL: "http://127.0.0.1:5173",
      ELECTRON_ENABLE_LOGGING: "1",
      NODE_INSPECT_RESUME_ON_START: "1",
    });
    assert(
      !("ELECTRON_RUN_AS_NODE" in cleanEnv) &&
        !("NODE_OPTIONS" in cleanEnv) &&
        !("GAMESTUDIO_WEB_DEV_URL" in cleanEnv) &&
        !("ELECTRON_ENABLE_LOGGING" in cleanEnv) &&
        !("NODE_INSPECT_RESUME_ON_START" in cleanEnv),
      `GREEN-A1 cleanEnv leaked dirty vars: ${JSON.stringify(cleanEnv)}`,
    );
    const translocPath = "/private/var/folders/xx/T/AppTranslocation/ABC/d/GameStudio.app";
    assert(
      headPaths.isMacAppTranslocated(translocPath) === true &&
        headPaths.isInstallDirWritable(translocPath) === false,
      "GREEN-A1 AppTranslocation guard failed",
    );
    report.green.slowStreamExdevSwapAndGuards = {
      ok: true,
      durationMs: Date.now() - tGreenA1,
      swappedVersion,
      headersStrippedCrossOrigin: true,
      remainingTarballs: remainingTars.length,
      preserveLaunchAgent,
      cleanEnvStrippedAllDirtyVars: true,
      appTranslocationBlocked: true,
      bundleCheck,
    };
    console.log(`[GREEN-A1] 2-hop 302 slow chunked swap PASSED (${report.green.slowStreamExdevSwapAndGuards.durationMs}ms), TeamId=${bundleCheck.nodeTeamId}, headersStripped=true, exdevAvoided=true`);

    // GREEN-A2: All 4 negative cases
    const tGreenA2 = Date.now();
    // 1. Stalled stream
    let stallErr = "";
    try {
      await headUpdater.installDesktopUpdate(
        {
          endpoints: [`http://127.0.0.1:${mockServers.assetsPort}/release-assets/stall-latest.json`],
          relaunch: false,
        },
        {
          currentVersion: "0.9.4-test",
          publicKey: kp.publicKeyBase64,
          stagingDir: greenStaging,
          targetAppPath: greenApp,
          platform: "darwin",
          arch: "arm64",
          installDirWritable: true,
          idleTimeoutMs: 180,
          maxRetries: 0,
        },
      );
    } catch (err) {
      stallErr = err instanceof Error ? err.message : String(err);
    }
    assert(/空闲超时/.test(stallErr), `GREEN-A2 stall expected 空闲超时, got: ${stallErr}`);
    verifySwappedBundle(greenApp, TEST_TARGET_VERSION, expectNodeTeamId);

    // 2. 1-byte tampered archive
    let tamperErr = "";
    try {
      await headUpdater.installDesktopUpdate(
        {
          endpoints: [`http://127.0.0.1:${mockServers.assetsPort}/release-assets/tampered-latest.json`],
          relaunch: false,
        },
        {
          currentVersion: "0.9.4-test",
          publicKey: kp.publicKeyBase64,
          stagingDir: greenStaging,
          targetAppPath: greenApp,
          platform: "darwin",
          arch: "arm64",
          installDirWritable: true,
          maxRetries: 0,
        },
      );
    } catch (err) {
      tamperErr = err instanceof Error ? err.message : String(err);
    }
    assert(/Minisign Ed25519 验签失败/.test(tamperErr), `GREEN-A2 tamper expected Minisign rejection, got: ${tamperErr}`);
    verifySwappedBundle(greenApp, TEST_TARGET_VERSION, expectNodeTeamId);

    // 3. HTTPS -> HTTP redirect downgrade
    const downgradeCheck = await headUpdater.checkDesktopUpdate(
      ["https://github.com/fujisheng/GameStudio/releases/latest/download/latest.json"],
      {
        currentVersion: "0.9.3",
        platform: "darwin",
        arch: "arm64",
        installDirWritable: true,
        fetchImpl: async () =>
          new Response(null, {
            status: 302,
            headers: {
              Location: `http://127.0.0.1:${mockServers.assetsPort}/release-assets/latest.json`,
            },
          }),
      },
    );
    assert(
      downgradeCheck.available === false &&
        /HTTPS|降级/.test(downgradeCheck.errors.join(" ")),
      `GREEN-A2 HTTPS downgrade must be blocked: ${JSON.stringify(downgradeCheck)}`,
    );

    // 4. Corrupt tarball (validly signed) triggers rollback & leaves zero leftover extract dir
    let corruptErr = "";
    try {
      await headUpdater.installDesktopUpdate(
        {
          endpoints: [`http://127.0.0.1:${mockServers.assetsPort}/release-assets/corrupt-latest.json`],
          relaunch: false,
        },
        {
          currentVersion: "0.9.4-test",
          publicKey: kp.publicKeyBase64,
          stagingDir: greenStaging,
          targetAppPath: greenApp,
          platform: "darwin",
          arch: "arm64",
          installDirWritable: true,
          maxRetries: 0,
        },
      );
    } catch (err) {
      corruptErr = err instanceof Error ? err.message : String(err);
    }
    assert(corruptErr.length > 0, "GREEN-A2 corrupt tarball must throw");
    verifySwappedBundle(greenApp, TEST_TARGET_VERSION, expectNodeTeamId);
    const leftoverExtract = fs
      .readdirSync(greenDir)
      .filter((f) => f.startsWith(".GameStudio-update-extract-"));
    assert(leftoverExtract.length === 0, `GREEN-A2 leftover extract dirs: ${leftoverExtract.join(",")}`);
    assert(
      fs.readdirSync(greenStaging).filter((f) => f.endsWith(".app.tar.gz")).length === 0,
      "GREEN-A2 staging must have zero leftover tarballs after failures",
    );

    report.green.negativeSecurityCases = {
      ok: true,
      durationMs: Date.now() - tGreenA2,
      stallError: stallErr,
      tamperError: tamperErr,
      httpsDowngradeError: downgradeCheck.errors[0],
      corruptRollbackError: corruptErr,
      leftoverExtractDirs: leftoverExtract.length,
    };
    console.log(`[GREEN-A2] all 4 negative cases intercepted cleanly (${report.green.negativeSecurityCases.durationMs}ms)`);

    // GREEN-A3: Production v0.9.3 macOS tarball Minisign check
    const v093Tar = path.join(AUDIT_V093_DIR, "GameStudio_0.9.3_aarch64.app.tar.gz");
    const v093Latest = path.join(AUDIT_V093_DIR, "latest.json");
    if (fs.existsSync(v093Tar) && fs.existsSync(v093Latest)) {
      const tGreenA3 = Date.now();
      const latestJson = JSON.parse(fs.readFileSync(v093Latest, "utf8"));
      const sig = latestJson.platforms["darwin-aarch64"].signature;
      const prodVerify = await headUpdater.verifyMinisignSignature(
        v093Tar,
        sig,
        headContracts.DEFAULT_MINISIGN_PUBKEY_B64,
      );
      assert(prodVerify.valid === true && prodVerify.keyIdHex === "ea495c27593bcaed", `GREEN-A3 prod verify failed: ${JSON.stringify(prodVerify)}`);
      report.green.prodV093TarMinisign = {
        ok: true,
        durationMs: Date.now() - tGreenA3,
        ...prodVerify,
      };
      console.log(`[GREEN-A3] real v0.9.3 macOS .app.tar.gz Minisign VALID (${report.green.prodV093TarMinisign.durationMs}ms, keyId=${prodVerify.keyIdHex})`);
    } else {
      report.green.prodV093TarMinisign = { ok: true, skipped: "audit fixture absent" };
    }

    // GREEN-A4: Real Electron process + net.request redirect adapter + IPC + stall abort
    const tGreenA4 = Date.now();
    const electronRes = await runElectronCheckAndSwap({
      scratchRoot,
      ghPort: mockServers.ghPort,
      assetsPort: mockServers.assetsPort,
      kp,
      nodeSourcePath,
      expectNodeTeamId,
    });
    report.green.realElectronProcessIpc = {
      ...electronRes,
      durationMs: Date.now() - tGreenA4,
    };
    console.log(`[GREEN-A4] real Electron net.request + IPC PASSED (${report.green.realElectronProcessIpc.durationMs}ms), prodPubkeyRejected=true, overrideSwap=${TEST_TARGET_VERSION}, stallAborted=true`);

    const live3900After = findListeningPid(3900);
    assert(live3900Before === live3900After, `SAFETY VIOLATION: live :3900 PID changed ${live3900Before} -> ${live3900After}`);
    report.live3900After = live3900After;
    report.totalDurationMs = Date.now() - startAll;
    report.ok = true;
    console.log("MAC_E2E_SUMMARY_JSON=" + JSON.stringify(report));
  } finally {
    if (mockServers) {
      await mockServers.close();
    }
    if (!opts.keepTmp) {
      fs.rmSync(scratchRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
    }
  }
}

main().catch((err) => {
  console.error("[verify-auto-update-e2e-mac] FAILED:", err);
  process.exit(1);
});
