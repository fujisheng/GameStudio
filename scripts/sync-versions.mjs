#!/usr/bin/env node
/**
 * GameStudio 单源版本号同步脚本（Phase 0 基础设施）
 *
 * 同步目标：
 * - package.json
 * - apps/server/package.json
 * - apps/web/package.json
 * - apps/desktop-electron/package.json
 * - packages/browser-cli/package.json
 * - packages/unity-live-preview-upm/package.json (when present)
 * - apps/desktop/* (optional legacy Tauri files, updated only when present)
 * - apps/mobile/package.json (version + androidVersionCode)
 * - apps/mobile/ios/App/App.xcodeproj/project.pbxproj (MARKETING_VERSION + CURRENT_PROJECT_VERSION)
 *
 * 用法：
 *   node scripts/sync-versions.mjs --check
 *   node scripts/sync-versions.mjs --version 0.4.0 --build 6
 *   node scripts/sync-versions.mjs --bump patch
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = path.resolve(SCRIPT_DIR, "..");

const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

export function bumpSemver(current, kind) {
  const cleaned = String(current || "").trim().replace(/^v/i, "");
  const [core] = cleaned.split("-");
  const parts = core.split(".").map((n) => Number.parseInt(n, 10));
  if (parts.length !== 3 || parts.some((n) => !Number.isInteger(n) || n < 0)) {
    throw new Error(`非法 SemVer 版本号: ${current}`);
  }
  const [major, minor, patch] = parts;
  if (kind === "major") return `${major + 1}.0.0`;
  if (kind === "minor") return `${major}.${minor + 1}.0`;
  if (kind === "patch") return `${major}.${minor}.${patch + 1}`;
  throw new Error(`不支持的递增类型: ${kind}（仅支持 patch / minor / major）`);
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function writeJson(filePath, value) {
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function readCargoVersion(cargoPath) {
  const content = fs.readFileSync(cargoPath, "utf8");
  const match = /^version\s*=\s*"([^"]+)"/m.exec(content);
  return match ? match[1] : null;
}

function writeCargoVersion(cargoPath, version) {
  const content = fs.readFileSync(cargoPath, "utf8");
  if (!/^version\s*=\s*"[^"]+"/m.test(content)) {
    throw new Error(`未在 ${cargoPath} 中找到 version 字段`);
  }
  const updated = content.replace(/^version\s*=\s*"[^"]+"/m, `version = "${version}"`);
  fs.writeFileSync(cargoPath, updated, "utf8");
}

const CARGO_LOCK_DESKTOP_RE =
  /(\[\[package\]\]\r?\nname\s*=\s*"gamestudio-desktop"\r?\nversion\s*=\s*")([^"]+)(")/;

function readCargoLockVersion(cargoLockPath) {
  if (!fs.existsSync(cargoLockPath)) return null;
  const content = fs.readFileSync(cargoLockPath, "utf8");
  const match = CARGO_LOCK_DESKTOP_RE.exec(content);
  return match ? match[2] : null;
}

function writeCargoLockVersion(cargoLockPath, version) {
  if (!fs.existsSync(cargoLockPath)) return;
  const content = fs.readFileSync(cargoLockPath, "utf8");
  if (!CARGO_LOCK_DESKTOP_RE.test(content)) {
    throw new Error(`未在 ${cargoLockPath} 中找到 gamestudio-desktop package 版本区块`);
  }
  const updated = content.replace(CARGO_LOCK_DESKTOP_RE, `$1${version}$3`);
  fs.writeFileSync(cargoLockPath, updated, "utf8");
}

const PACKAGE_LOCK_WORKSPACE_KEYS = [
  "",
  "apps/server",
  "apps/web",
  "apps/desktop",
  "apps/desktop-electron",
  "apps/mobile",
  "packages/browser-cli",
  "packages/unity-live-preview-upm",
];

function readPackageLockVersions(pkgLockPath) {
  if (!fs.existsSync(pkgLockPath)) {
    return { root: null, consistent: true, present: false };
  }
  const data = readJson(pkgLockPath);
  const rootVer = typeof data.version === "string" ? data.version : null;
  const pkgs = data.packages && typeof data.packages === "object" ? data.packages : {};
  const workspaceVers = [];
  for (const key of PACKAGE_LOCK_WORKSPACE_KEYS) {
    const entry = pkgs[key];
    if (entry && typeof entry === "object" && typeof entry.version === "string") {
      workspaceVers.push(entry.version);
    }
  }
  const consistent =
    Boolean(rootVer) && workspaceVers.every((v) => v === rootVer);
  return { root: rootVer, consistent, present: true };
}

function writePackageLockVersions(pkgLockPath, version) {
  if (!fs.existsSync(pkgLockPath)) return;
  const data = readJson(pkgLockPath);
  data.version = version;
  if (data.packages && typeof data.packages === "object") {
    for (const key of PACKAGE_LOCK_WORKSPACE_KEYS) {
      const entry = data.packages[key];
      if (entry && typeof entry === "object" && "version" in entry) {
        entry.version = version;
      }
    }
  }
  writeJson(pkgLockPath, data);
}

function readIosVersions(pbxprojPath) {
  const content = fs.readFileSync(pbxprojPath, "utf8");
  const marketingMatches = Array.from(
    content.matchAll(/MARKETING_VERSION\s*=\s*([^;\s]+);/g),
  ).map((m) => m[1]);
  const projectMatches = Array.from(
    content.matchAll(/CURRENT_PROJECT_VERSION\s*=\s*([^;\s]+);/g),
  ).map((m) => Number.parseInt(m[1], 10));
  return {
    iosMarketingVersion: marketingMatches[0] ?? null,
    iosProjectVersion: Number.isInteger(projectMatches[0]) ? projectMatches[0] : null,
    iosMarketingConsistent:
      marketingMatches.length > 0 &&
      marketingMatches.every((v) => v === marketingMatches[0]),
    iosProjectConsistent:
      projectMatches.length > 0 &&
      projectMatches.every((v) => v === projectMatches[0]),
  };
}

function writeIosVersions(pbxprojPath, version, buildNumber) {
  const content = fs.readFileSync(pbxprojPath, "utf8");
  const updated = content
    .replace(/MARKETING_VERSION\s*=\s*[^;\s]+;/g, `MARKETING_VERSION = ${version};`)
    .replace(
      /CURRENT_PROJECT_VERSION\s*=\s*[^;\s]+;/g,
      `CURRENT_PROJECT_VERSION = ${buildNumber};`,
    );
  fs.writeFileSync(pbxprojPath, updated, "utf8");
}

export function inspectRepoVersions(repoRoot = DEFAULT_REPO_ROOT) {
  const rootPkg = readJson(path.join(repoRoot, "package.json"));
  const serverPkg = readJson(path.join(repoRoot, "apps/server/package.json"));
  const webPkg = readJson(path.join(repoRoot, "apps/web/package.json"));
  const desktopPkgPath = path.join(repoRoot, "apps/desktop/package.json");
  const desktopPkg = fs.existsSync(desktopPkgPath) ? readJson(desktopPkgPath) : null;
  const desktopElectronPkgPath = path.join(repoRoot, "apps/desktop-electron/package.json");
  const desktopElectronPkg = fs.existsSync(desktopElectronPkgPath)
    ? readJson(desktopElectronPkgPath)
    : null;
  const browserCliPkgPath = path.join(repoRoot, "packages/browser-cli/package.json");
  const browserCliPkg = fs.existsSync(browserCliPkgPath)
    ? readJson(browserCliPkgPath)
    : null;
  const unityLivePreviewUpmPkgPath = path.join(
    repoRoot,
    "packages/unity-live-preview-upm/package.json",
  );
  const unityLivePreviewUpmPkg = fs.existsSync(unityLivePreviewUpmPkgPath)
    ? readJson(unityLivePreviewUpmPkgPath)
    : null;
  const desktopTauriPath = path.join(repoRoot, "apps/desktop/src-tauri/tauri.conf.json");
  const desktopTauri = fs.existsSync(desktopTauriPath) ? readJson(desktopTauriPath) : null;
  const desktopCargoPath = path.join(repoRoot, "apps/desktop/src-tauri/Cargo.toml");
  const desktopCargo = fs.existsSync(desktopCargoPath) ? readCargoVersion(desktopCargoPath) : null;
  const desktopCargoLock = readCargoLockVersion(
    path.join(repoRoot, "apps/desktop/src-tauri/Cargo.lock"),
  );
  const packageLock = readPackageLockVersions(path.join(repoRoot, "package-lock.json"));
  const mobilePkg = readJson(path.join(repoRoot, "apps/mobile/package.json"));
  const ios = readIosVersions(
    path.join(repoRoot, "apps/mobile/ios/App/App.xcodeproj/project.pbxproj"),
  );

  const versions = {
    root: rootPkg.version ?? null,
    server: serverPkg.version ?? null,
    web: webPkg.version ?? null,
    ...(desktopPkg ? { desktopPackage: desktopPkg.version ?? null } : {}),
    ...(desktopElectronPkg ? { desktopElectronPackage: desktopElectronPkg.version ?? null } : {}),
    ...(browserCliPkg ? { browserCliPackage: browserCliPkg.version ?? null } : {}),
    ...(unityLivePreviewUpmPkg
      ? { unityLivePreviewUpmPackage: unityLivePreviewUpmPkg.version ?? null }
      : {}),
    ...(desktopTauri ? { desktopTauri: desktopTauri.version ?? null } : {}),
    ...(desktopCargo !== null ? { desktopCargo } : {}),
    ...(desktopCargoLock !== null ? { desktopCargoLock } : {}),
    ...(packageLock.present ? { packageLockRoot: packageLock.root } : {}),
    mobilePackage: mobilePkg.version ?? null,
    mobileAndroidVersionCode:
      typeof mobilePkg.androidVersionCode === "number"
        ? mobilePkg.androidVersionCode
        : null,
    iosMarketingVersion: ios.iosMarketingVersion,
    iosProjectVersion: ios.iosProjectVersion,
  };

  const expectedVersion =
    versions.desktopElectronPackage ||
    versions.desktopTauri ||
    versions.mobilePackage ||
    versions.root;
  const semverValues = [
    versions.root,
    versions.server,
    versions.web,
    ...(desktopPkg ? [versions.desktopPackage] : []),
    ...(desktopElectronPkg ? [versions.desktopElectronPackage] : []),
    ...(browserCliPkg ? [versions.browserCliPackage] : []),
    ...(unityLivePreviewUpmPkg ? [versions.unityLivePreviewUpmPackage] : []),
    ...(desktopTauri ? [versions.desktopTauri] : []),
    ...(desktopCargo !== null ? [versions.desktopCargo] : []),
    ...(desktopCargoLock !== null ? [desktopCargoLock] : []),
    ...(packageLock.present ? [packageLock.root] : []),
    versions.mobilePackage,
    versions.iosMarketingVersion,
  ];
  const allVersionsMatch =
    Boolean(expectedVersion) &&
    semverValues.every((v) => v === expectedVersion) &&
    ios.iosMarketingConsistent &&
    packageLock.consistent;

  const buildCodesMatch =
    typeof versions.mobileAndroidVersionCode === "number" &&
    versions.mobileAndroidVersionCode === versions.iosProjectVersion &&
    ios.iosProjectConsistent;

  return {
    inSync: allVersionsMatch && buildCodesMatch,
    versions,
  };
}

export function syncRepoVersions(options) {
  const repoRoot = path.resolve(options.repoRoot || DEFAULT_REPO_ROOT);
  const before = inspectRepoVersions(repoRoot);
  const currentVersion =
    before.versions.desktopElectronPackage ||
    before.versions.desktopTauri ||
    before.versions.mobilePackage ||
    before.versions.root ||
    "0.3.2";
  const currentBuild = before.versions.mobileAndroidVersionCode ?? 1;

  const targetVersion = options.bump
    ? bumpSemver(currentVersion, options.bump)
    : String(options.version || currentVersion).trim().replace(/^v/i, "");

  if (!SEMVER_RE.test(targetVersion)) {
    throw new Error(`目标版本号不符合 SemVer 格式: ${targetVersion}`);
  }

  const targetBuild =
    options.buildNumber !== undefined && options.buildNumber !== null
      ? Number(options.buildNumber)
      : options.bump
        ? currentBuild + 1
        : currentBuild;

  if (!Number.isInteger(targetBuild) || targetBuild <= 0) {
    throw new Error(`非法构建号 (buildNumber/versionCode): ${targetBuild}`);
  }

  if (!options.allowDowngrade && targetBuild < currentBuild) {
    throw new Error(
      `buildNumber/versionCode 必须单调递增（当前 ${currentBuild}，目标 ${targetBuild}），否则 Android 无法覆盖安装`,
    );
  }

  const jsonTargets = [
    "package.json",
    "apps/server/package.json",
    "apps/web/package.json",
  ];
  if (fs.existsSync(path.join(repoRoot, "apps/desktop/package.json"))) {
    jsonTargets.push("apps/desktop/package.json");
  }
  if (fs.existsSync(path.join(repoRoot, "apps/desktop/src-tauri/tauri.conf.json"))) {
    jsonTargets.push("apps/desktop/src-tauri/tauri.conf.json");
  }
  if (fs.existsSync(path.join(repoRoot, "apps/desktop-electron/package.json"))) {
    jsonTargets.push("apps/desktop-electron/package.json");
  }
  if (fs.existsSync(path.join(repoRoot, "packages/browser-cli/package.json"))) {
    jsonTargets.push("packages/browser-cli/package.json");
  }
  if (fs.existsSync(path.join(repoRoot, "packages/unity-live-preview-upm/package.json"))) {
    jsonTargets.push("packages/unity-live-preview-upm/package.json");
  }
  for (const rel of jsonTargets) {
    const abs = path.join(repoRoot, rel);
    const data = readJson(abs);
    data.version = targetVersion;
    writeJson(abs, data);
  }

  const cargoTomlPath = path.join(repoRoot, "apps/desktop/src-tauri/Cargo.toml");
  if (fs.existsSync(cargoTomlPath)) {
    writeCargoVersion(cargoTomlPath, targetVersion);
  }
  writeCargoLockVersion(
    path.join(repoRoot, "apps/desktop/src-tauri/Cargo.lock"),
    targetVersion,
  );
  writePackageLockVersions(
    path.join(repoRoot, "package-lock.json"),
    targetVersion,
  );

  const mobilePkgPath = path.join(repoRoot, "apps/mobile/package.json");
  const mobilePkg = readJson(mobilePkgPath);
  mobilePkg.version = targetVersion;
  mobilePkg.androidVersionCode = targetBuild;
  writeJson(mobilePkgPath, mobilePkg);

  writeIosVersions(
    path.join(repoRoot, "apps/mobile/ios/App/App.xcodeproj/project.pbxproj"),
    targetVersion,
    targetBuild,
  );

  return {
    version: targetVersion,
    buildNumber: targetBuild,
    after: inspectRepoVersions(repoRoot),
  };
}

function parseCliArgs(argv) {
  const opts = {
    check: false,
    version: null,
    buildNumber: null,
    bump: null,
    allowDowngrade: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--check") opts.check = true;
    else if (arg === "--version" && argv[i + 1]) opts.version = argv[++i];
    else if (arg === "--build" && argv[i + 1]) opts.buildNumber = Number(argv[++i]);
    else if (arg === "--bump" && argv[i + 1]) opts.bump = argv[++i];
    else if (arg === "--allow-downgrade") opts.allowDowngrade = true;
  }
  return opts;
}

const isDirectEntry =
  typeof process.argv[1] === "string" &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectEntry) {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.check) {
    const status = inspectRepoVersions(DEFAULT_REPO_ROOT);
    console.log(JSON.stringify(status, null, 2));
    process.exit(status.inSync ? 0 : 1);
  }
  const result = syncRepoVersions({
    repoRoot: DEFAULT_REPO_ROOT,
    version: opts.version,
    buildNumber: opts.buildNumber,
    bump: opts.bump,
    allowDowngrade: opts.allowDowngrade,
  });
  console.log(JSON.stringify(result, null, 2));
}
