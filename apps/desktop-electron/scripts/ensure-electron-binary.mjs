#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function resolveElectronDir() {
  const pkgJsonPath = require.resolve("electron/package.json", {
    paths: [APP_DIR, path.resolve(APP_DIR, "../..")],
  });
  return path.dirname(pkgJsonPath);
}

function getExpectedBinaryPath(electronDir) {
  const distDir = path.join(electronDir, "dist");
  if (process.platform === "darwin") {
    return path.join(distDir, "Electron.app", "Contents", "MacOS", "Electron");
  }
  if (process.platform === "win32") {
    return path.join(distDir, "electron.exe");
  }
  return path.join(distDir, "electron");
}

function main() {
  const electronDir = resolveElectronDir();
  const binaryPath = getExpectedBinaryPath(electronDir);
  if (fs.existsSync(binaryPath)) {
    console.log(`[ensure-electron] Electron binary ready: ${binaryPath}`);
    return;
  }

  const installScript = path.join(electronDir, "install.js");
  if (!fs.existsSync(installScript)) {
    throw new Error(`Electron install script not found: ${installScript}`);
  }

  console.log(
    `[ensure-electron] Electron binary missing (npm 11 may skip postinstall); running ${installScript}`,
  );
  const env = { ...process.env };
  if (
    !env.TMPDIR &&
    fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
  ) {
    env.TMPDIR = "/Volumes/FData/MacStorage/Temporary/gamestudio";
  }

  execFileSync(process.execPath, [installScript], {
    cwd: electronDir,
    env,
    stdio: "inherit",
  });

  if (!fs.existsSync(binaryPath)) {
    throw new Error(
      `Electron binary still missing after running install.js: ${binaryPath}`,
    );
  }
  console.log(`[ensure-electron] Installed Electron binary: ${binaryPath}`);
}

main();
