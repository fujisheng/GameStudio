#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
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

export const DEFAULT_LOCAL_SIGNING_IDENTITY = "GameStudio Local Dev";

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
    signIdentity: "",
    localIdentity: DEFAULT_LOCAL_SIGNING_IDENTITY,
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
    } else if (arg === "--sign-identity" && argv[i + 1]) {
      opts.signIdentity = argv[++i];
    } else if (arg === "--local-identity" && argv[i + 1]) {
      opts.localIdentity = argv[++i];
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

function defaultExec(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    encoding: "utf8",
    timeout: opts.timeout ?? 60_000,
    stdio: ["ignore", "pipe", "pipe"],
  });
  return {
    status: res.status ?? (res.error ? 1 : 0),
    stdout: String(res.stdout || ""),
    stderr: String(res.stderr || (res.error ? res.error.message : "")),
  };
}

/**
 * Prefer Electron-owned icon assets (`apps/desktop-electron/assets/`) and fall back
 * to legacy Tauri icon paths until Wave 2 retires `apps/desktop/`.
 */
export function resolveMacIconAssetPaths(repoRoot = REPO_ROOT, appDir = APP_DIR) {
  const electronAssetsDir = path.join(appDir, "assets");
  const tauriIconsDir = path.join(repoRoot, "apps", "desktop", "src-tauri", "icons");
  const pickFirst = (candidates) => candidates.find((p) => fs.existsSync(p)) ?? null;
  return {
    icnsPath: pickFirst([
      path.join(electronAssetsDir, "icon.icns"),
      path.join(tauriIconsDir, "icon.icns"),
    ]),
    trayPath: pickFirst([
      path.join(electronAssetsDir, "tray.png"),
      path.join(tauriIconsDir, "32x32.png"),
      path.join(electronAssetsDir, "icon.png"),
    ]),
  };
}

export function parseCodesignIdentities(stdout) {
  const out = [];
  for (const rawLine of String(stdout || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    const match = /^\d+\)\s+([0-9A-Fa-f]{40})\s+"([^"]+)"(.*)$/.exec(line);
    if (!match) continue;
    const trailing = (match[3] || "").trim();
    if (/CSSMERR_|REVOKED|EXPIRED|NOT_TRUSTED|INVALID/i.test(trailing)) continue;
    out.push({ sha1: match[1].toUpperCase(), name: match[2] });
  }
  return out;
}

function classifySigningMode(identityLabel) {
  const label = String(identityLabel || "").trim();
  if (!label || label === "-") return "adhoc";
  if (/^(Developer ID Application|Apple Distribution):/i.test(label)) {
    return "developer_id";
  }
  return "local_dev";
}

export function resolveMacSigningIdentity(opts = {}) {
  const env = opts.env ?? process.env;
  const preferredLocalIdentity =
    String(opts.preferredLocalIdentity || DEFAULT_LOCAL_SIGNING_IDENTITY).trim() ||
    DEFAULT_LOCAL_SIGNING_IDENTITY;
  const cliIdentity = String(opts.explicitIdentity || "").trim();
  if (cliIdentity) {
    const mode = classifySigningMode(cliIdentity);
    return {
      identity: cliIdentity,
      displayName: cliIdentity,
      sha1: /^[0-9A-Fa-f]{40}$/.test(cliIdentity) ? cliIdentity.toUpperCase() : null,
      source: "cli",
      mode,
      warning:
        mode === "adhoc"
          ? "显式使用了 ad-hoc (-) 签名；重打包后 cdhash 会变化并导致 macOS 可移除宗卷 TCC 授权失效。"
          : null,
    };
  }

  const envIdentity = String(env.APPLE_SIGNING_IDENTITY || "").trim();
  if (envIdentity) {
    const mode = classifySigningMode(envIdentity);
    return {
      identity: envIdentity,
      displayName: envIdentity,
      sha1: /^[0-9A-Fa-f]{40}$/.test(envIdentity) ? envIdentity.toUpperCase() : null,
      source: "env",
      mode,
      warning:
        mode === "adhoc"
          ? "APPLE_SIGNING_IDENTITY 设为 ad-hoc (-)，重打包后 cdhash 会变化。"
          : null,
    };
  }

  const listIdentitiesFn =
    opts.listIdentitiesFn ??
    (() => {
      const res = defaultExec("security", ["find-identity", "-v", "-p", "codesigning"], {
        timeout: 5000,
      });
      if (res.status !== 0) {
        throw new Error(res.stderr || "security find-identity failed");
      }
      return res.stdout;
    });

  let listError = null;
  try {
    const identities = parseCodesignIdentities(listIdentitiesFn());
    const match = identities.find((item) => item.name === preferredLocalIdentity);
    if (match) {
      return {
        identity: match.sha1,
        displayName: match.name,
        sha1: match.sha1,
        source: "keychain",
        mode: classifySigningMode(match.name),
        warning: null,
      };
    }
  } catch (err) {
    listError = err instanceof Error ? err.message : String(err);
  }

  const errNote = listError ? `（检测 Keychain 失败：${listError}）` : "";
  return {
    identity: "-",
    displayName: "-",
    sha1: null,
    source: "adhoc_fallback",
    mode: "adhoc",
    warning: `未检测到 APPLE_SIGNING_IDENTITY 或本机持久证书「${preferredLocalIdentity}」${errNote}，本次打包优雅回退至 ad-hoc (-) 签名。重打包后 cdhash 将变化并可能重置 macOS 可移除宗卷授权；建议运行 node scripts/sign-local-dev.mjs setup 或配置 APPLE_SIGNING_IDENTITY。`,
  };
}

export function isPreservedBundledNodePath(targetPath, appPath) {
  const rel = path.relative(path.resolve(appPath), path.resolve(targetPath)).replace(/\\/g, "/");
  return (
    rel === "Contents/Resources/server-runtime/bin/node" ||
    rel === "Contents/Resources/resources/server-runtime/bin/node"
  );
}

function sortDeepestFirst(paths) {
  return [...new Set(paths)].sort((a, b) => {
    const depthDiff = b.split(path.sep).length - a.split(path.sep).length;
    if (depthDiff !== 0) return depthDiff;
    return a.localeCompare(b);
  });
}

/**
 * Collect signable targets strictly inside-out while skipping symlinks and
 * strictly preserving `Contents/Resources/server-runtime/bin/node`.
 */
export function collectInsideOutSignTargets(appPath) {
  const resolvedApp = path.resolve(appPath);
  const contentsDir = path.join(resolvedApp, "Contents");
  const nativeLibrariesAndHelpers = [];
  const nestedBundles = [];
  const frameworks = [];
  const helperApps = [];

  let preservedNodePath = null;
  for (const relCandidate of [
    path.join("Contents", "Resources", "server-runtime", "bin", "node"),
    path.join("Contents", "Resources", "resources", "server-runtime", "bin", "node"),
  ]) {
    const absCandidate = path.join(resolvedApp, relCandidate);
    try {
      const st = fs.lstatSync(absCandidate);
      if (st.isFile() && !st.isSymbolicLink()) {
        preservedNodePath = absCandidate;
        break;
      }
    } catch {
      // absent
    }
  }

  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      // Never follow or re-sign symlinks (e.g. .framework/Versions/Current -> A)
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.join(dir, entry.name);
      if (isPreservedBundledNodePath(fullPath, resolvedApp)) continue;
      const relPosix = path.relative(resolvedApp, fullPath).replace(/\\/g, "/");

      if (entry.isDirectory()) {
        if (entry.name.endsWith(".framework")) {
          frameworks.push(fullPath);
          walk(fullPath);
        } else if (entry.name.endsWith(".app")) {
          helperApps.push(fullPath);
          walk(fullPath);
        } else if (
          entry.name.endsWith(".bundle") ||
          entry.name.endsWith(".xpc") ||
          entry.name.endsWith(".appex")
        ) {
          nestedBundles.push(fullPath);
          walk(fullPath);
        } else {
          walk(fullPath);
        }
        continue;
      }

      if (!entry.isFile()) continue;
      const isNativeLib =
        entry.name.endsWith(".node") ||
        entry.name.endsWith(".dylib") ||
        entry.name.endsWith(".so");
      const isFrameworkHelperExec =
        /^Contents\/Frameworks\/.+\.framework\/Versions\/[^/]+\/Helpers\/[^/]+$/.test(relPosix) ||
        /^Contents\/Frameworks\/.+\.framework\/Versions\/[^/]+\/Resources\/ShipIt$/.test(relPosix);
      if (isNativeLib || isFrameworkHelperExec) {
        nativeLibrariesAndHelpers.push(fullPath);
      }
    }
  };

  if (fs.existsSync(contentsDir)) {
    walk(contentsDir);
  }

  const phases = {
    nativeLibrariesAndHelpers: sortDeepestFirst(nativeLibrariesAndHelpers),
    nestedBundles: sortDeepestFirst(nestedBundles),
    frameworks: sortDeepestFirst(frameworks),
    helperApps: sortDeepestFirst(helperApps),
    topLevelApp: [resolvedApp],
  };

  return {
    preservedNodePath,
    phases,
    targets: [
      ...phases.nativeLibrariesAndHelpers,
      ...phases.nestedBundles,
      ...phases.frameworks,
      ...phases.helperApps,
      ...phases.topLevelApp,
    ],
  };
}

export function buildCodesignArgs(targetPath, resolvedIdentity, opts = {}) {
  const identity = resolvedIdentity?.identity || "-";
  const mode = resolvedIdentity?.mode || classifySigningMode(identity);
  const args = ["--force"];
  if (mode === "developer_id" || opts.hardenedRuntime === true) {
    args.push("--options", "runtime", "--timestamp");
  } else if (identity !== "-") {
    // Self-signed local dev certs must not request remote TSA timestamps or enable
    // hardened runtime without JIT entitlements (which breaks Electron V8 / native addons).
    args.push("--timestamp=none");
  }
  if (opts.entitlementsPath) {
    args.push("--entitlements", opts.entitlementsPath);
  }
  args.push("--sign", identity, targetPath);
  return args;
}

export function inspectCodesignMetadata(targetPath, opts = {}) {
  const execFn = opts.execFn ?? defaultExec;
  const res = execFn("codesign", ["-dvvv", targetPath], { timeout: 10_000 });
  const combined = `${res.stderr || ""}\n${res.stdout || ""}`;
  const authorities = [];
  let teamIdentifier = null;
  let signature = null;
  let cdHash = null;
  for (const rawLine of combined.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith("Authority=")) {
      authorities.push(line.slice("Authority=".length));
    } else if (line.startsWith("TeamIdentifier=")) {
      teamIdentifier = line.slice("TeamIdentifier=".length);
    } else if (line.startsWith("Signature=")) {
      signature = line.slice("Signature=".length);
    } else if (line.startsWith("CDHash=")) {
      cdHash = line.slice("CDHash=".length);
    }
  }
  return {
    ok: res.status === 0,
    teamIdentifier,
    authorities,
    signature,
    cdHash,
    raw: combined.trim(),
  };
}

export function signMacAppInsideOut(appPath, opts = {}) {
  const execFn = opts.execFn ?? defaultExec;
  const resolvedIdentity =
    opts.resolvedIdentity ??
    resolveMacSigningIdentity({
      env: opts.env,
      explicitIdentity: opts.explicitIdentity,
      preferredLocalIdentity: opts.preferredLocalIdentity,
      listIdentitiesFn: opts.listIdentitiesFn,
    });
  const plan = collectInsideOutSignTargets(appPath);
  const beforeNodeMeta = plan.preservedNodePath
    ? inspectCodesignMetadata(plan.preservedNodePath, { execFn })
    : null;

  for (const target of plan.targets) {
    if (isPreservedBundledNodePath(target, appPath)) {
      throw new Error(`Refusing to re-sign preserved bundled Node binary: ${target}`);
    }
    const args = buildCodesignArgs(target, resolvedIdentity, opts);
    const res = execFn("codesign", args, { timeout: 60_000 });
    if (res.status !== 0) {
      throw new Error(
        `codesign failed for ${target} (exit ${res.status}): ${res.stderr || res.stdout}`,
      );
    }
  }

  const verifyRes = execFn("codesign", ["--verify", "--strict", path.resolve(appPath)], {
    timeout: 60_000,
  });
  if (verifyRes.status !== 0) {
    throw new Error(
      `codesign --verify --strict failed for ${appPath}: ${verifyRes.stderr || verifyRes.stdout}`,
    );
  }

  let afterNodeMeta = null;
  if (plan.preservedNodePath) {
    afterNodeMeta = inspectCodesignMetadata(plan.preservedNodePath, { execFn });
    const teamChanged = beforeNodeMeta?.teamIdentifier !== afterNodeMeta.teamIdentifier;
    const authChanged =
      (beforeNodeMeta?.authorities ?? []).join("|") !== afterNodeMeta.authorities.join("|");
    const hashChanged = beforeNodeMeta?.cdHash !== afterNodeMeta.cdHash;
    if (teamChanged || authChanged || hashChanged) {
      throw new Error(
        `Preserved bundled Node signature changed for ${plan.preservedNodePath} (Contents/Resources/server-runtime/bin/node)`,
      );
    }
  }

  return {
    identity: resolvedIdentity.identity,
    displayName: resolvedIdentity.displayName,
    source: resolvedIdentity.source,
    mode: resolvedIdentity.mode,
    warning: resolvedIdentity.warning,
    signedCount: plan.targets.length,
    targets: plan.targets,
    preservedNode: afterNodeMeta
      ? {
          path: plan.preservedNodePath,
          teamIdentifier: afterNodeMeta.teamIdentifier,
          authorities: afterNodeMeta.authorities,
          cdHash: afterNodeMeta.cdHash,
        }
      : null,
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

  // Icons: prefer apps/desktop-electron/assets/, fall back to Tauri icons dir for compatibility
  const { icnsPath, trayPath } = resolveMacIconAssetPaths(REPO_ROOT, APP_DIR);
  if (icnsPath) {
    fs.copyFileSync(icnsPath, path.join(resourcesDir, "icon.icns"));
  }
  if (trayPath) {
    fs.copyFileSync(trayPath, path.join(resourcesDir, "tray.png"));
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
  let releaseLogLock = false;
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
    const manifestPath = path.join(serverRuntimeOut, "runtime-manifest.json");
    if (!fs.existsSync(manifestPath)) {
      throw new Error(`Missing runtime-manifest.json in staged server runtime: ${manifestPath}`);
    }
    const runtimeManifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    if (runtimeManifest.releaseBuild !== true || runtimeManifest.buildLogMode !== "release") {
      throw new Error(
        `Staged server runtime must lock release error-only logging (releaseBuild=true, buildLogMode="release")`,
      );
    }
    releaseLogLock = true;
    serverRuntimeStaged = true;
  }

  // Code sign (.app) inside-out without --deep, strictly preserving bundled Node signature.
  let codeSignMode = "skipped";
  let codeSignResult = null;
  if (!opts.skipCodesign) {
    const resolvedIdentity = resolveMacSigningIdentity({
      env: process.env,
      explicitIdentity: opts.signIdentity,
      preferredLocalIdentity: opts.localIdentity,
    });
    if (resolvedIdentity.warning) {
      console.warn(`[package-mac] ${resolvedIdentity.warning}`);
    } else {
      console.log(
        `[package-mac] Signing inside-out with ${resolvedIdentity.displayName} (source=${resolvedIdentity.source}, mode=${resolvedIdentity.mode})`,
      );
    }
    codeSignResult = signMacAppInsideOut(targetApp, { resolvedIdentity });
    codeSignMode = codeSignResult.mode;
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
        codeSignIdentity: codeSignResult?.displayName ?? null,
        codeSignSource: codeSignResult?.source ?? null,
        signedTargetsCount: codeSignResult?.signedCount ?? 0,
        preservedNode: codeSignResult?.preservedNode ?? null,
        appPath: targetApp,
        serverRuntimeStaged,
        releaseLogLock,
        dmg: dmgInfo,
        tarball: tarballInfo,
        signature: signatureInfo,
      },
      null,
      2,
    ),
  );
}

const isDirectEntry =
  typeof process.argv[1] === "string" &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectEntry) {
  main().catch((err) => {
    console.error("[package-mac] failed:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
