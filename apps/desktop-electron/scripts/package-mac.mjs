#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { stageDesktopServerRuntime } from "../../../scripts/stage-desktop-server.mjs";
import { signFileWithMinisign } from "./sign-minisign.mjs";

const require = createRequire(import.meta.url);
const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(APP_DIR, "../..");
const DEFAULT_OUT_DIR = path.join(REPO_ROOT, "artifacts", "desktop-electron");

function normalizeArch(raw) {
  const v = String(raw || process.arch).trim().toLowerCase();
  if (v === "arm64" || v === "aarch64") {
    return { nodeArch: "arm64", artifactArch: "aarch64", target: "aarch64-apple-darwin" };
  }
  if (v === "x64" || v === "x86_64" || v === "amd64") {
    return { nodeArch: "x64", artifactArch: "x64", target: "x86_64-apple-darwin" };
  }
  throw new Error(`Unsupported macOS arch: ${raw}`);
}

function parseArgs(argv) {
  const opts = {
    outputDir: DEFAULT_OUT_DIR,
    arch: process.arch,
    serverRuntimeDir: "",
    skipServerRuntime: false,
    skipBuild: false,
    skipCodesign: false,
    dmg: false,
    tarball: false,
    sign: false,
    keyFile: "",
    publicKey: "",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if ((arg === "--output" || arg === "-o") && argv[i + 1]) {
      opts.outputDir = path.resolve(argv[++i]);
    } else if (arg === "--arch" && argv[i + 1]) {
      opts.arch = argv[++i];
    } else if (arg === "--server-runtime" && argv[i + 1]) {
      opts.serverRuntimeDir = path.resolve(argv[++i]);
    } else if (arg === "--skip-server-runtime") {
      opts.skipServerRuntime = true;
    } else if (arg === "--skip-build") {
      opts.skipBuild = true;
    } else if (arg === "--skip-codesign") {
      opts.skipCodesign = true;
    } else if (arg === "--dmg") {
      opts.dmg = true;
    } else if (arg === "--tarball") {
      opts.tarball = true;
    } else if (arg === "--sign") {
      opts.sign = true;
      opts.tarball = true;
    } else if (arg === "--key-file" && argv[i + 1]) {
      opts.keyFile = path.resolve(argv[++i]);
    } else if (arg === "--public-key" && argv[i + 1]) {
      opts.publicKey = argv[++i];
    }
  }
  return opts;
}

function plistSetOrAdd(plistPath, key, value, type = "string") {
  const formatted = type === "bool" ? String(Boolean(value)) : `"${String(value).replace(/"/g, '\\"')}"`;
  try {
    execFileSync("/usr/libexec/PlistBuddy", ["-c", `Set :${key} ${formatted}`, plistPath], {
      stdio: "ignore",
    });
  } catch {
    execFileSync("/usr/libexec/PlistBuddy", ["-c", `Add :${key} ${type} ${formatted}`, plistPath], {
      stdio: "inherit",
    });
  }
}

function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

function describeArtifact(filePath) {
  const stat = fs.statSync(filePath);
  return {
    path: filePath,
    sizeBytes: stat.size,
    sha256: sha256File(filePath),
  };
}

async function main() {
  if (process.platform !== "darwin") {
    throw new Error(`package-mac.mjs must run on macOS (got ${process.platform})`);
  }
  const opts = parseArgs(process.argv.slice(2));
  const { nodeArch, artifactArch, target } = normalizeArch(opts.arch);
  const pkg = JSON.parse(fs.readFileSync(path.join(APP_DIR, "package.json"), "utf8"));
  const version = String(pkg.version || "0.4.20");

  // Ensure Electron binary, TS build, and native addon exist.
  execFileSync(process.execPath, [path.join(APP_DIR, "scripts", "ensure-electron-binary.mjs")], {
    stdio: "inherit",
  });
  if (!opts.skipBuild) {
    execFileSync("npm", ["run", "build", "-w", "@gamestudio/desktop-electron"], {
      cwd: REPO_ROOT,
      stdio: "inherit",
    });
    execFileSync(
      process.execPath,
      [path.join(APP_DIR, "native", "build-addon.mjs"), "--arch", nodeArch],
      { stdio: "inherit" },
    );
  }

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
  plistSetOrAdd(plistPath, "LSMinimumSystemVersion", "12.0");
  plistSetOrAdd(plistPath, "NSHighResolutionCapable", true, "bool");
  plistSetOrAdd(plistPath, "NSSupportsAutomaticGraphicsSwitching", true, "bool");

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
  const addonSrc = path.join(APP_DIR, "native", "gs_unity_surface.node");
  if (!fs.existsSync(addonSrc)) {
    throw new Error(`Missing compiled native addon: ${addonSrc}`);
  }
  fs.copyFileSync(addonSrc, path.join(appPayloadDir, "native", "gs_unity_surface.node"));

  // Copy compiled web dist
  fs.cpSync(webDistSrc, path.join(resourcesDir, "web-dist"), {
    recursive: true,
    dereference: true,
  });

  // Copy pre-staged or freshly staged detached server runtime
  let serverRuntimeStaged = false;
  if (!opts.skipServerRuntime) {
    const serverRuntimeOut = path.join(resourcesDir, "server-runtime");
    if (opts.serverRuntimeDir) {
      if (!fs.existsSync(path.join(opts.serverRuntimeDir, "apps", "server", "dist", "index.js"))) {
        throw new Error(`Invalid --server-runtime directory: ${opts.serverRuntimeDir}`);
      }
      fs.cpSync(opts.serverRuntimeDir, serverRuntimeOut, {
        recursive: true,
        dereference: true,
      });
    } else {
      stageDesktopServerRuntime({
        repoRoot: REPO_ROOT,
        target,
        outputDir: serverRuntimeOut,
        includeNode: true,
      });
    }
    serverRuntimeStaged = true;
  }

  // Code sign (.app): use APPLE_SIGNING_IDENTITY if provided, otherwise ad-hoc sign.
  let codeSignMode = "skipped";
  if (!opts.skipCodesign) {
    const identity = process.env.APPLE_SIGNING_IDENTITY?.trim() || "-";
    const signArgs = ["--force", "--deep", "--sign", identity];
    if (identity !== "-") {
      signArgs.push("--options", "runtime", "--timestamp");
      codeSignMode = "identity";
    } else {
      codeSignMode = "adhoc";
    }
    signArgs.push(targetApp);
    execFileSync("codesign", signArgs, { stdio: "inherit" });
  }

  let dmgInfo = null;
  if (opts.dmg) {
    const tmpBase = process.env.TMPDIR?.trim() || os.tmpdir();
    fs.mkdirSync(tmpBase, { recursive: true });
    const dmgStage = fs.mkdtempSync(path.join(tmpBase, `gs-dmg-stage-${artifactArch}-`));
    const dmgPath = path.join(opts.outputDir, `GameStudio_${version}_${artifactArch}.dmg`);
    try {
      fs.rmSync(dmgPath, { force: true });
      execFileSync("ditto", [targetApp, path.join(dmgStage, "GameStudio.app")], {
        stdio: "inherit",
      });
      fs.symlinkSync("/Applications", path.join(dmgStage, "Applications"));
      execFileSync(
        "hdiutil",
        [
          "create",
          "-volname",
          `GameStudio ${version} (${artifactArch})`,
          "-srcfolder",
          dmgStage,
          "-ov",
          "-format",
          "UDZO",
          dmgPath,
        ],
        { stdio: "inherit" },
      );
      dmgInfo = describeArtifact(dmgPath);
    } finally {
      fs.rmSync(dmgStage, { recursive: true, force: true });
    }
  }

  let tarballInfo = null;
  if (opts.tarball) {
    const tarballPath = path.join(
      opts.outputDir,
      `GameStudio_${version}_${artifactArch}.app.tar.gz`,
    );
    fs.rmSync(tarballPath, { force: true });
    execFileSync("tar", ["-czf", tarballPath, "-C", opts.outputDir, "GameStudio.app"], {
      stdio: "inherit",
      env: { ...process.env, COPYFILE_DISABLE: "1" },
    });
    tarballInfo = describeArtifact(tarballPath);
  }

  let signatureInfo = null;
  if (opts.sign) {
    if (!tarballInfo) {
      throw new Error("--sign requires tarball output");
    }
    const sigRes = await signFileWithMinisign(tarballInfo.path, {
      keyFile: opts.keyFile || undefined,
      verifyPubkey: opts.publicKey || undefined,
    });
    signatureInfo = {
      ...describeArtifact(sigRes.sigPath),
      keyIdHex: sigRes.keyIdHex,
      algo: sigRes.algo,
    };
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        version,
        arch: nodeArch,
        artifactArch,
        target,
        codeSignMode,
        appPath: targetApp,
        serverRuntimeStaged,
        dmg: dmgInfo,
        tarball: tarballInfo,
        signature: signatureInfo,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error("[package-mac] failed:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
