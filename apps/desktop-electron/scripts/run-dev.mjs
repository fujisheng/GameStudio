#!/usr/bin/env node
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(APP_DIR, "../..");

function parseArgs(argv) {
  const opts = {
    port: null,
    dataDir: null,
    userDataDir: null,
    webDevUrl: null,
    remoteDebuggingPort: null,
    isolated: false,
    startHidden: false,
    replaceExisting: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--port" && argv[i + 1]) opts.port = argv[++i];
    else if (arg === "--data-dir" && argv[i + 1]) opts.dataDir = argv[++i];
    else if (arg === "--user-data-dir" && argv[i + 1]) opts.userDataDir = argv[++i];
    else if (arg === "--web-dev-url" && argv[i + 1]) opts.webDevUrl = argv[++i];
    else if (arg === "--remote-debugging-port" && argv[i + 1]) {
      opts.remoteDebuggingPort = argv[++i];
    } else if (arg === "--isolated") opts.isolated = true;
    else if (arg === "--hidden") opts.startHidden = true;
    else if (arg === "--replace-existing") opts.replaceExisting = true;
  }
  return opts;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = addr && typeof addr === "object" ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function resolveElectronBinary() {
  const electronPkgPath = require.resolve("electron/package.json", {
    paths: [APP_DIR, REPO_ROOT],
  });
  const electronDir = path.dirname(electronPkgPath);
  if (process.platform === "darwin") {
    return path.join(electronDir, "dist", "Electron.app", "Contents", "MacOS", "Electron");
  }
  if (process.platform === "win32") {
    return path.join(electronDir, "dist", "electron.exe");
  }
  return path.join(electronDir, "dist", "electron");
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const ensureScript = path.join(APP_DIR, "scripts", "ensure-electron-binary.mjs");
  execFileSync(process.execPath, [ensureScript], { stdio: "inherit" });

  if (
    process.platform === "darwin" &&
    !fs.existsSync(path.join(APP_DIR, "native", "gs_unity_surface.node"))
  ) {
    execFileSync(process.execPath, [path.join(APP_DIR, "native", "build-addon.mjs")], {
      stdio: "inherit",
    });
  }
  if (!fs.existsSync(path.join(APP_DIR, "dist", "main.js"))) {
    execFileSync("npm", ["run", "build", "-w", "@gamestudio/desktop-electron"], {
      cwd: REPO_ROOT,
      stdio: "inherit",
    });
  }

  const env = { ...process.env };
  const tmpBase =
    env.TMPDIR?.trim() ||
    (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
      ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
      : os.tmpdir());
  env.TMPDIR = tmpBase;

  let isolatedRoot = null;
  if (opts.isolated) {
    fs.mkdirSync(tmpBase, { recursive: true });
    isolatedRoot = fs.mkdtempSync(path.join(tmpBase, "gs-electron-dev-"));
    const freePort = opts.port ? Number(opts.port) : await getFreePort();
    env.GAMESTUDIO_PORT = String(freePort);
    env.STUDIO_DATA_DIR = opts.dataDir || path.join(isolatedRoot, "data");
    env.GAMESTUDIO_ELECTRON_USER_DATA_DIR =
      opts.userDataDir || path.join(isolatedRoot, "user-data");
    env.GAMESTUDIO_DISABLE_LAUNCH_AGENT = "1";
    env.GAMESTUDIO_DISABLE_LEGACY_ROOT = "1";
    env.GAMESTUDIO_ROOT = REPO_ROOT;
    console.log(
      `[run-dev] Isolated session: port=${freePort}, dataDir=${env.STUDIO_DATA_DIR}, userData=${env.GAMESTUDIO_ELECTRON_USER_DATA_DIR}`,
    );
  } else {
    if (opts.port) env.GAMESTUDIO_PORT = String(opts.port);
    if (opts.dataDir) env.STUDIO_DATA_DIR = path.resolve(opts.dataDir);
    if (opts.userDataDir) {
      env.GAMESTUDIO_ELECTRON_USER_DATA_DIR = path.resolve(opts.userDataDir);
    }
  }

  if (opts.webDevUrl) env.GAMESTUDIO_WEB_DEV_URL = opts.webDevUrl;
  if (opts.startHidden) env.GAMESTUDIO_ELECTRON_START_HIDDEN = "1";

  const electronArgs = [path.join(APP_DIR, "dist", "main.js")];
  if (opts.remoteDebuggingPort) {
    electronArgs.unshift(`--remote-debugging-port=${opts.remoteDebuggingPort}`);
  }
  if (opts.replaceExisting) {
    electronArgs.push("--replace-existing");
  }

  const electronBin = resolveElectronBinary();
  const child = spawn(electronBin, electronArgs, {
    cwd: REPO_ROOT,
    env,
    stdio: "inherit",
  });

  const cleanup = () => {
    if (isolatedRoot && fs.existsSync(isolatedRoot)) {
      fs.rmSync(isolatedRoot, { recursive: true, force: true });
    }
  };
  const forwardSignal = (sig) => {
    if (!child.killed) child.kill(sig);
  };
  process.on("SIGINT", () => forwardSignal("SIGINT"));
  process.on("SIGTERM", () => forwardSignal("SIGTERM"));

  child.on("exit", (code, signal) => {
    cleanup();
    if (signal) {
      process.kill(process.pid, signal);
      return;
    }
    process.exit(code ?? 0);
  });
}

main().catch((err) => {
  console.error("[run-dev] fatal:", err);
  process.exit(1);
});
