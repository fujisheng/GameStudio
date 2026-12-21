#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { stageDesktopServerRuntime } from "../../../scripts/stage-desktop-server.mjs";

const require = createRequire(import.meta.url);
const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(APP_DIR, "../..");
const DEFAULT_OUT_DIR = path.join(REPO_ROOT, "artifacts", "desktop-electron");

function parseArgs(argv) {
  const opts = {
    outputDir: DEFAULT_OUT_DIR,
    skipServerRuntime: false,
    tarball: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if ((arg === "--output" || arg === "-o") && argv[i + 1]) {
      opts.outputDir = path.resolve(argv[++i]);
    } else if (arg === "--skip-server-runtime") {
      opts.skipServerRuntime = true;
    } else if (arg === "--tarball") {
      opts.tarball = true;
    }
  }
  return opts;
}

function plistSetOrAdd(plistPath, key, value) {
  try {
    execFileSync("/usr/libexec/PlistBuddy", ["-c", `Set :${key} "${value}"`, plistPath], {
      stdio: "ignore",
    });
  } catch {
    execFileSync("/usr/libexec/PlistBuddy", ["-c", `Add :${key} string "${value}"`, plistPath], {
      stdio: "inherit",
    });
  }
}

function main() {
  if (process.platform !== "darwin") {
    throw new Error(`package-mac.mjs must run on macOS (got ${process.platform})`);
  }
  const opts = parseArgs(process.argv.slice(2));
  const pkg = JSON.parse(fs.readFileSync(path.join(APP_DIR, "package.json"), "utf8"));
  const version = String(pkg.version || "0.4.20");

  // Ensure Electron binary, TS build, native addon, and web dist exist.
  execFileSync(process.execPath, [path.join(APP_DIR, "scripts", "ensure-electron-binary.mjs")], {
    stdio: "inherit",
  });
  execFileSync("npm", ["run", "build", "-w", "@gamestudio/desktop-electron"], {
    cwd: REPO_ROOT,
    stdio: "inherit",
  });
  execFileSync(process.execPath, [path.join(APP_DIR, "native", "build-addon.mjs")], {
    stdio: "inherit",
  });

  const webDistSrc = path.join(REPO_ROOT, "apps", "web", "dist");
  if (!fs.existsSync(path.join(webDistSrc, "index.html"))) {
    throw new Error(
      `Missing web dist at ${webDistSrc}/index.html. Run 'npm run build' in repo root first.`,
    );
  }

  const electronPkgPath = require.resolve("electron/package.json", {
    paths: [APP_DIR, REPO_ROOT],
  });
  const electronAppSrc = path.join(path.dirname(electronPkgPath), "dist", "Electron.app");
  if (!fs.existsSync(electronAppSrc)) {
    throw new Error(`Electron.app not found at ${electronAppSrc}`);
  }

  fs.mkdirSync(opts.outputDir, { recursive: true });
  const targetApp = path.join(opts.outputDir, "GameStudio.app");
  fs.rmSync(targetApp, { recursive: true, force: true });

  console.log(`[package-mac] Cloning Electron.app -> ${targetApp}`);
  execFileSync("ditto", [electronAppSrc, targetApp], { stdio: "inherit" });

  const contentsDir = path.join(targetApp, "Contents");
  const macosDir = path.join(contentsDir, "MacOS");
  const resourcesDir = path.join(contentsDir, "Resources");

  // Rename main executable to GameStudio
  fs.renameSync(path.join(macosDir, "Electron"), path.join(macosDir, "GameStudio"));

  // Patch Info.plist
  const plistPath = path.join(contentsDir, "Info.plist");
  plistSetOrAdd(plistPath, "CFBundleName", "GameStudio");
  plistSetOrAdd(plistPath, "CFBundleDisplayName", "GameStudio");
  plistSetOrAdd(plistPath, "CFBundleExecutable", "GameStudio");
  plistSetOrAdd(plistPath, "CFBundleIdentifier", "com.gamestudio.workbench");
  plistSetOrAdd(plistPath, "CFBundleShortVersionString", version);
  plistSetOrAdd(plistPath, "CFBundleVersion", version);
  plistSetOrAdd(plistPath, "CFBundleIconFile", "icon.icns");

  // Icons
  const tauriIconsDir = path.join(REPO_ROOT, "apps", "desktop", "src-tauri", "icons");
  const icnsSrc = path.join(tauriIconsDir, "icon.icns");
  const traySrc = path.join(tauriIconsDir, "32x32.png");
  if (fs.existsSync(icnsSrc)) {
    fs.copyFileSync(icnsSrc, path.join(resourcesDir, "icon.icns"));
  }
  if (fs.existsSync(traySrc)) {
    fs.copyFileSync(traySrc, path.join(resourcesDir, "tray.png"));
  }

  // Replace default_app.asar with app payload
  fs.rmSync(path.join(resourcesDir, "default_app.asar"), { force: true });
  const appPayloadDir = path.join(resourcesDir, "app");
  fs.mkdirSync(path.join(appPayloadDir, "native"), { recursive: true });
  fs.cpSync(path.join(APP_DIR, "dist"), path.join(appPayloadDir, "dist"), {
    recursive: true,
    dereference: true,
  });
  fs.writeFileSync(
    path.join(appPayloadDir, "package.json"),
    `${JSON.stringify(
      {
        name: pkg.name,
        version: pkg.version,
        private: true,
        type: "module",
        main: "./dist/main.js",
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
  fs.copyFileSync(
    path.join(APP_DIR, "native", "gs_unity_surface.node"),
    path.join(appPayloadDir, "native", "gs_unity_surface.node"),
  );

  // Copy compiled web dist
  fs.cpSync(webDistSrc, path.join(resourcesDir, "web-dist"), {
    recursive: true,
    dereference: true,
  });

  // Optionally stage detached server runtime
  let serverRuntimeStaged = false;
  if (!opts.skipServerRuntime) {
    const serverRuntimeOut = path.join(resourcesDir, "server-runtime");
    stageDesktopServerRuntime({
      repoRoot: REPO_ROOT,
      outputDir: serverRuntimeOut,
      includeNode: true,
    });
    serverRuntimeStaged = true;
  }

  // Ad-hoc sign so arm64 Mach-O integrity checks pass without Developer ID
  execFileSync("codesign", ["--force", "--deep", "--sign", "-", targetApp], {
    stdio: "inherit",
  });

  let tarballPath = null;
  if (opts.tarball) {
    const archTag = process.arch === "arm64" ? "aarch64" : "x64";
    tarballPath = path.join(opts.outputDir, `GameStudio_${version}_${archTag}.app.tar.gz`);
    fs.rmSync(tarballPath, { force: true });
    execFileSync("tar", ["-czf", tarballPath, "-C", opts.outputDir, "GameStudio.app"], {
      stdio: "inherit",
    });
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        version,
        arch: process.arch,
        appPath: targetApp,
        serverRuntimeStaged,
        tarballPath,
      },
      null,
      2,
    ),
  );
}

main();
