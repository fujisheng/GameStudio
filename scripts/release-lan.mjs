#!/usr/bin/env node
/**
 * GameStudio 统一局域网 / 自有镜像 / GitHub 发版脚本（Phase 1e + Phase 2 + Phase 3）
 *
 * 双模式发版：
 * - 快车道（`npm run release:lan -- --web-only`，5-10 秒）：
 *   构建 apps/web/dist -> 打包签名 gamestudio-web-*.zip -> 原子刷新 $STUDIO_DATA_DIR/releases/<channel>/mobile-manifest.json（保留已有 APK 信息）与历史回滚快照。
 * - 全量道（`npm run release:lan -- --full`）：
 *   可选递增单源版本 -> 构建 Web + 桌面端 Tauri (.app + .app.tar.gz + .sig) + Android Release APK (assembleDirectRelease)
 *   -> 生成同构 latest.json + mobile-manifest.json + SHA256SUMS.txt -> 原子发布至局域网槽位并归档至 artifacts/releases/（兼容 --nas-dir）。
 */
import crypto from "node:crypto";
import { execFileSync, execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ensureAndroidReleaseKeystore,
  ensureManifestEd25519Keypair,
  ensureTauriMinisignKeypair,
  resolveSigningDir,
} from "./init-release-keys.mjs";
import { publishMobileRelease } from "./publish-mobile-release.mjs";
import { inspectRepoVersions, syncRepoVersions } from "./sync-versions.mjs";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "..");

function computeSha256(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function atomicWrite(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, content, "utf8");
  fs.renameSync(tmpPath, filePath);
}

function buildWebSigningPayload(bundle) {
  return [
    "gamestudio-web-v1",
    bundle.version.trim(),
    bundle.buildId.trim(),
    bundle.sha256.trim().toLowerCase(),
    String(bundle.sizeBytes),
    bundle.minNativeVersion.trim(),
    bundle.minServerApiVersion.trim(),
  ].join(":");
}

function buildApkSigningPayload(apk) {
  return [
    "gamestudio-android-apk-v1",
    apk.version.trim(),
    String(apk.versionCode),
    apk.sha256.trim().toLowerCase(),
    String(apk.sizeBytes),
    String(apk.minSdkVersion),
  ].join(":");
}

function signEd25519Payload(payloadUtf8, privateKeyPath) {
  const pem = fs.readFileSync(privateKeyPath, "utf8");
  const key = crypto.createPrivateKey(pem);
  return crypto.sign(null, Buffer.from(payloadUtf8, "utf8"), key).toString("base64");
}

function readGitShortCommit(cwd = REPO_ROOT) {
  try {
    return execSync("git rev-parse --short HEAD", {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "unknown";
  }
}

function formatStamp(date) {
  const p = (n) => String(n).padStart(2, "0");
  return `${date.getUTCFullYear()}${p(date.getUTCMonth() + 1)}${p(date.getUTCDate())}-${p(date.getUTCHours())}${p(date.getUTCMinutes())}${p(date.getUTCSeconds())}Z`;
}

/** 将 apps/web/dist 打包为 CapacitorUpdater 兼容的扁平根目录 zip（index.html 位于 zip 根） */
export function packageWebDistZip(webDistDir, outputZipPath) {
  const absDist = path.resolve(webDistDir);
  if (!fs.existsSync(path.join(absDist, "index.html"))) {
    throw new Error(`未在 ${absDist} 找到 index.html，请先构建前端`);
  }
  const absOut = path.resolve(outputZipPath);
  fs.mkdirSync(path.dirname(absOut), { recursive: true });
  if (fs.existsSync(absOut)) {
    fs.unlinkSync(absOut);
  }
  execFileSync("zip", ["-qr", absOut, "."], {
    cwd: absDist,
    stdio: "pipe",
  });
  return absOut;
}

/**
 * 原子化发布构建产物至发布槽位（支持局域网、镜像目录与 GitHub 清单基址），并生成回滚历史快照。
 */
export function publishReleaseArtifactsToSlot(options) {
  const channel = options.channel === "lan-dev" ? "lan-dev" : "stable";
  const now = options.now instanceof Date ? options.now : new Date();
  const releasesDir = path.resolve(options.releasesDir);
  const slotDir = path.join(releasesDir, channel);
  const artifactsDir = path.join(slotDir, "artifacts");
  fs.mkdirSync(artifactsDir, { recursive: true });

  const baseUrlPrefix = options.baseUrl
    ? `${options.baseUrl.replace(/\/+$/, "")}/`
    : "artifacts/";

  const prevMobilePath = path.join(slotDir, "mobile-manifest.json");
  let prevMobile = null;
  if (fs.existsSync(prevMobilePath)) {
    try {
      prevMobile = JSON.parse(fs.readFileSync(prevMobilePath, "utf8"));
    } catch {
      prevMobile = null;
    }
  }

  const prevDesktopPath = path.join(slotDir, "latest.json");
  let prevDesktop = null;
  if (fs.existsSync(prevDesktopPath)) {
    try {
      prevDesktop = JSON.parse(fs.readFileSync(prevDesktopPath, "utf8"));
    } catch {
      prevDesktop = null;
    }
  }

  const checksumLines = [];
  let webBundleEntry = prevMobile?.webBundle;
  let androidApkEntry = prevMobile?.androidApk;
  let desktopManifest = prevDesktop;

  if (options.webBundle) {
    const srcZip = path.resolve(options.webBundle.zipPath);
    const safeBuild = String(options.webBundle.buildId).replace(/[^A-Za-z0-9._-]/g, "");
    const zipFileName = `gamestudio-web-${options.version}-${safeBuild}.zip`;
    const destZip = path.join(artifactsDir, zipFileName);
    fs.copyFileSync(srcZip, destZip);

    const sha256 = computeSha256(destZip);
    const sizeBytes = fs.statSync(destZip).size;
    const minNativeVersion = options.webBundle.minNativeVersion || options.version;
    const minServerApiVersion = options.webBundle.minServerApiVersion || options.version;

    const unsignedBundle = {
      version: options.version,
      buildId: options.webBundle.buildId,
      url: `${baseUrlPrefix}${zipFileName}`,
      sha256,
      sizeBytes,
      minNativeVersion,
      minServerApiVersion,
      notes: options.notes || "",
    };
    const signature = signEd25519Payload(
      buildWebSigningPayload(unsignedBundle),
      options.ed25519PrivateKeyPath,
    );
    webBundleEntry = { ...unsignedBundle, signature };
    checksumLines.push(`${sha256}  ${zipFileName}`);
  }

  if (options.androidApk) {
    const srcApk = path.resolve(options.androidApk.apkPath);
    const apkFileName = `GameStudio-android-v${options.version}-b${options.versionCode}.apk`;
    const destApk = path.join(artifactsDir, apkFileName);
    fs.copyFileSync(srcApk, destApk);

    const sha256 = computeSha256(destApk);
    const sizeBytes = fs.statSync(destApk).size;
    const minSdkVersion = options.androidApk.minSdkVersion ?? 23;
    const unsignedApk = {
      version: options.version,
      versionCode: options.versionCode,
      url: `${baseUrlPrefix}${apkFileName}`,
      sha256,
      sizeBytes,
      minSdkVersion,
      notes: options.notes || "",
    };
    const signature = signEd25519Payload(
      buildApkSigningPayload(unsignedApk),
      options.ed25519PrivateKeyPath,
    );
    const abiEntries = {};
    if (Array.isArray(options.androidApk.abiApks) && options.androidApk.abiApks.length > 0) {
      for (const abiItem of options.androidApk.abiApks) {
        const abiName = String(abiItem?.abi || "").trim();
        if (!abiName || !abiItem?.apkPath) continue;
        const srcAbiApk = path.resolve(abiItem.apkPath);
        if (!fs.existsSync(srcAbiApk)) continue;
        const abiFileName = `GameStudio-android-v${options.version}-b${options.versionCode}-${abiName}.apk`;
        const destAbiApk = path.join(artifactsDir, abiFileName);
        fs.copyFileSync(srcAbiApk, destAbiApk);
        const abiSha256 = computeSha256(destAbiApk);
        const abiSizeBytes = fs.statSync(destAbiApk).size;
        const abiSig = signEd25519Payload(
          buildApkSigningPayload({
            version: options.version,
            versionCode: options.versionCode,
            sha256: abiSha256,
            sizeBytes: abiSizeBytes,
            minSdkVersion,
          }),
          options.ed25519PrivateKeyPath,
        );
        abiEntries[abiName] = {
          url: `${baseUrlPrefix}${abiFileName}`,
          sha256: abiSha256,
          signature: abiSig,
          sizeBytes: abiSizeBytes,
        };
        checksumLines.push(`${abiSha256}  ${abiFileName}`);
      }
    }
    androidApkEntry = {
      ...unsignedApk,
      signature,
      ...(Object.keys(abiEntries).length > 0 ? { abis: abiEntries } : {}),
    };
    checksumLines.push(`${sha256}  ${apkFileName}`);
  }

  let desktopManifestPath = null;
  const desktopEntries = Array.isArray(options.desktopArtifacts) && options.desktopArtifacts.length > 0
    ? options.desktopArtifacts
    : options.desktopArtifact
      ? [options.desktopArtifact]
      : [];

  if (desktopEntries.length > 0) {
    const platforms = {
      ...(prevDesktop?.version === options.version ? prevDesktop.platforms : {}),
    };
    for (const item of desktopEntries) {
      const srcPath = path.resolve(item.filePath || item.tarGzPath);
      const archSuffix = item.platformKey.replace(/^darwin-/, "");
      const fileName =
        item.fileName ||
        (item.platformKey.startsWith("darwin-")
          ? `GameStudio_${options.version}_${archSuffix}.app.tar.gz`
          : path.basename(srcPath));
      const destFile = path.join(artifactsDir, fileName);
      fs.copyFileSync(srcPath, destFile);
      const sha256 = computeSha256(destFile);
      checksumLines.push(`${sha256}  ${fileName}`);
      platforms[item.platformKey] = {
        signature: item.signature.trim(),
        url: `${baseUrlPrefix}${fileName}`,
      };
    }
    desktopManifest = {
      version: options.version,
      notes: options.notes || `GameStudio v${options.version}`,
      pub_date: now.toISOString(),
      platforms,
    };
    desktopManifestPath = path.join(slotDir, "latest.json");
    atomicWrite(desktopManifestPath, `${JSON.stringify(desktopManifest, null, 2)}\n`);
  }

  const mobileManifest = {
    schemaVersion: 1,
    channel,
    publishedAt: now.toISOString(),
    gitCommit: options.gitCommit || readGitShortCommit(),
    ...(webBundleEntry ? { webBundle: webBundleEntry } : {}),
    ...(androidApkEntry ? { androidApk: androidApkEntry } : {}),
    ios: {
      minVersion: webBundleEntry?.minNativeVersion || options.version,
      testflightUrl: options.iosTestflightUrl || prevMobile?.ios?.testflightUrl || "",
    },
  };
  const mobileManifestPath = path.join(slotDir, "mobile-manifest.json");
  atomicWrite(mobileManifestPath, `${JSON.stringify(mobileManifest, null, 2)}\n`);

  const checksumPath = path.join(slotDir, "SHA256SUMS.txt");
  if (checksumLines.length > 0) {
    atomicWrite(checksumPath, `${checksumLines.join("\n")}\n`);
  }

  const hasDesktopEntry = desktopEntries.length > 0;
  const kind =
    hasDesktopEntry && options.androidApk
      ? "full"
      : hasDesktopEntry
        ? "desktop"
        : options.androidApk
          ? "android"
          : "web-only";

  const releaseId = `rel-v${options.version}-${kind}-${formatStamp(now)}`;
  const historyDir = path.join(releasesDir, "history", channel, releaseId);
  fs.mkdirSync(historyDir, { recursive: true });
  atomicWrite(
    path.join(historyDir, "mobile-manifest.json"),
    `${JSON.stringify(mobileManifest, null, 2)}\n`,
  );
  if (desktopManifest) {
    atomicWrite(
      path.join(historyDir, "latest.json"),
      `${JSON.stringify(desktopManifest, null, 2)}\n`,
    );
  }
  atomicWrite(
    path.join(historyDir, "release-meta.json"),
    `${JSON.stringify(
      {
        releaseId,
        channel,
        publishedAt: now.toISOString(),
        version: options.version,
        kind,
        gitCommit: mobileManifest.gitCommit,
        hasDesktop: Boolean(desktopManifest),
        hasMobile: true,
      },
      null,
      2,
    )}\n`,
  );

  return {
    releaseId,
    channel,
    kind,
    slotDir,
    historyDir,
    mobileManifestPath,
    desktopManifestPath,
    checksumPath,
    mobileManifest,
    desktopManifest,
  };
}

function parseCliArgs(argv) {
  const opts = {
    webOnly: false,
    full: false,
    channel: "stable",
    bump: null,
    notes: "",
    minNativeVersion: null,
    minServerVersion: null,
    nasDir: process.env.MOBILE_NAS_TARGET_DIR?.trim() || null,
    mirrorDir: null,
    baseUrl: null,
    skipBuild: false,
    skipDesktop: false,
    skipAndroid: false,
    useTauri: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--web-only") opts.webOnly = true;
    else if (arg === "--full") opts.full = true;
    else if (arg === "--tauri") opts.useTauri = true;
    else if (arg === "--channel" && argv[i + 1]) opts.channel = argv[++i];
    else if (arg === "--bump" && argv[i + 1]) opts.bump = argv[++i];
    else if (arg === "--notes" && argv[i + 1]) opts.notes = argv[++i];
    else if (arg === "--min-native-version" && argv[i + 1])
      opts.minNativeVersion = argv[++i];
    else if (arg === "--min-server-version" && argv[i + 1])
      opts.minServerVersion = argv[++i];
    else if (arg === "--nas-dir" && argv[i + 1]) opts.nasDir = argv[++i];
    else if (arg === "--mirror-dir" && argv[i + 1]) opts.mirrorDir = argv[++i];
    else if (arg === "--base-url" && argv[i + 1]) opts.baseUrl = argv[++i];
    else if (arg === "--skip-build") opts.skipBuild = true;
    else if (arg === "--skip-desktop") opts.skipDesktop = true;
    else if (arg === "--skip-android") opts.skipAndroid = true;
    else if (arg === "-h" || arg === "--help") opts.help = true;
  }
  if (!opts.webOnly && !opts.full) {
    opts.webOnly = true;
  }
  return opts;
}

function runCli() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(
      [
        "Usage: node scripts/release-lan.mjs [options]",
        "  --web-only                    快车道（默认）：仅构建并签名发布 Web OTA 包，手机秒级热更",
        "  --full                        全量道：同步构建桌面端 (.app.tar.gz+.sig) + Android Release APK + Web OTA",
        "  --channel <stable|lan-dev>    目标发布通道（默认 stable）",
        "  --bump <patch|minor|major>    发布前自动递增单源版本号与构建号",
        "  --notes <text>                更新说明",
        "  --min-native-version <ver>    Web OTA 要求的最低原生壳版本（默认当前版本）",
        "  --min-server-version <ver>    Web OTA 要求的最低服务端版本（默认当前版本）",
        "  --nas-dir <path>              可选：同步冷归档 Android APK 至 NAS SMB 挂载目录",
        "  --mirror-dir <path>           可选：同步镜像槽位至本地或挂载的自有 HTTPS 静态目录",
        "  --skip-build                  复用已构建产物（调试用）",
        "  --skip-desktop                全量道中跳过桌面端构建",
        "  --skip-android                全量道中跳过 Android 构建",
        "  --tauri                       回滚开关：使用旧版 Tauri 桌面端打包（默认 Electron）",
      ].join("\n"),
    );
    return;
  }

  const dataDir =
    process.env.STUDIO_DATA_DIR?.trim() || "/Volumes/FData/MacStorage/GameStudioData";
  const tmpDir =
    process.env.TMPDIR?.trim() || path.join(dataDir, "tmp");
  const releasesDir =
    process.env.STUDIO_RELEASES_DIR?.trim() || path.join(dataDir, "releases");
  const signingDir = resolveSigningDir(process.env);
  fs.mkdirSync(tmpDir, { recursive: true });

  if (opts.bump) {
    syncRepoVersions({ repoRoot: REPO_ROOT, bump: opts.bump });
  }
  const versionInfo = inspectRepoVersions(REPO_ROOT).versions;
  const version = versionInfo.desktopTauri || versionInfo.mobilePackage || "0.4.0";
  const versionCode = versionInfo.mobileAndroidVersionCode || 6;

  const ed25519 = ensureManifestEd25519Keypair(signingDir);
  const envBase = {
    ...process.env,
    TMPDIR: tmpDir,
    STUDIO_DATA_DIR: dataDir,
  };

  if (!opts.skipBuild) {
    execFileSync("npm", ["run", "build", "-w", "@gamestudio/web"], {
      cwd: REPO_ROOT,
      stdio: "inherit",
      env: envBase,
    });
  }

  const webDistDir = path.join(REPO_ROOT, "apps/web/dist");
  const buildMeta = JSON.parse(
    fs.readFileSync(path.join(webDistDir, "build-meta.json"), "utf8"),
  );
  const buildId = String(buildMeta.buildId || Date.now().toString(36));
  const stagingZip = path.join(tmpDir, `gamestudio-web-${version}-${buildId}.zip`);
  packageWebDistZip(webDistDir, stagingZip);

  let desktopArtifact = undefined;
  let androidApk = undefined;

  if (opts.full && !opts.skipDesktop) {
    const signingKeys = ensureTauriMinisignKeypair(signingDir);
    const archTag = process.arch === "arm64" ? "aarch64" : "x64";
    const archKey = process.arch === "arm64" ? "darwin-aarch64" : "darwin-x86_64";

    if (opts.useTauri) {
      const cargoTargetDir =
        process.env.CARGO_TARGET_DIR ||
        "/Volumes/FData/MacStorage/Caches/gamestudio-tauri-target";
      const tauriEnv = {
        ...envBase,
        CARGO_HOME: process.env.CARGO_HOME || "/Volumes/FData/MacStorage/Toolchains/cargo",
        RUSTUP_HOME:
          process.env.RUSTUP_HOME || "/Volumes/FData/MacStorage/Toolchains/rustup",
        CARGO_TARGET_DIR: cargoTargetDir,
        PATH: `/Volumes/FData/MacStorage/Toolchains/cargo/bin:${process.env.PATH || ""}`,
        TAURI_SIGNING_PRIVATE_KEY: fs.readFileSync(signingKeys.privateKeyPath, "utf8"),
        TAURI_SIGNING_PRIVATE_KEY_PASSWORD:
          process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? "",
      };

      if (!opts.skipBuild) {
        execFileSync("npm", ["run", "build", "-w", "@gamestudio/protocol"], {
          cwd: REPO_ROOT,
          stdio: "inherit",
          env: envBase,
        });
        execFileSync("npm", ["run", "build", "-w", "@gamestudio/server"], {
          cwd: REPO_ROOT,
          stdio: "inherit",
          env: envBase,
        });
        execFileSync("npm", ["run", "build:mac", "-w", "@gamestudio/desktop"], {
          cwd: REPO_ROOT,
          stdio: "inherit",
          env: tauriEnv,
        });
      }

      const macosBundleDir = path.join(cargoTargetDir, "release/bundle/macos");
      const tarPath = path.join(macosBundleDir, "GameStudio.app.tar.gz");
      const sigPath = path.join(macosBundleDir, "GameStudio.app.tar.gz.sig");
      const appPath = path.join(macosBundleDir, "GameStudio.app");
      if (!fs.existsSync(tarPath) || !fs.existsSync(sigPath)) {
        throw new Error(`未找到 Tauri 更新产物: ${tarPath} 或 ${sigPath}`);
      }

      desktopArtifact = {
        platformKey: archKey,
        tarGzPath: tarPath,
        signature: fs.readFileSync(sigPath, "utf8").trim(),
      };

      const desktopArchiveApp = path.join(
        "/Volumes/FData/GameStudio/artifacts/releases/GameStudio.app",
      );
      if (fs.existsSync(appPath) && fs.existsSync("/Volumes/FData/GameStudio")) {
        fs.rmSync(desktopArchiveApp, { recursive: true, force: true });
        fs.cpSync(appPath, desktopArchiveApp, { recursive: true });
      }
    } else {
      const electronOutDir = path.join(tmpDir, "desktop-electron-release");
      const electronEnv = {
        ...envBase,
        TAURI_SIGNING_PRIVATE_KEY: fs.readFileSync(signingKeys.privateKeyPath, "utf8"),
        TAURI_SIGNING_PRIVATE_KEY_PASSWORD:
          process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? "",
      };

      if (!opts.skipBuild) {
        execFileSync("npm", ["run", "build", "-w", "@gamestudio/protocol"], {
          cwd: REPO_ROOT,
          stdio: "inherit",
          env: envBase,
        });
        execFileSync("npm", ["run", "build", "-w", "@gamestudio/studio-mcp"], {
          cwd: REPO_ROOT,
          stdio: "inherit",
          env: envBase,
        });
        execFileSync("npm", ["run", "build", "-w", "@gamestudio/browser-cli"], {
          cwd: REPO_ROOT,
          stdio: "inherit",
          env: envBase,
        });
        execFileSync("npm", ["run", "build", "-w", "@gamestudio/server"], {
          cwd: REPO_ROOT,
          stdio: "inherit",
          env: envBase,
        });
        execFileSync(
          process.execPath,
          [
            path.join(REPO_ROOT, "apps/desktop-electron/scripts/package-mac.mjs"),
            "--arch",
            process.arch,
            "--output",
            electronOutDir,
            "--dmg",
            "--tarball",
            "--sign",
          ],
          { cwd: REPO_ROOT, stdio: "inherit", env: electronEnv },
        );
      }

      const tarPath = path.join(electronOutDir, `GameStudio_${version}_${archTag}.app.tar.gz`);
      const sigPath = `${tarPath}.sig`;
      const appPath = path.join(electronOutDir, "GameStudio.app");
      if (!fs.existsSync(tarPath) || !fs.existsSync(sigPath)) {
        throw new Error(`未找到 Electron 更新产物: ${tarPath} 或 ${sigPath}`);
      }

      desktopArtifact = {
        platformKey: archKey,
        tarGzPath: tarPath,
        signature: fs.readFileSync(sigPath, "utf8").trim(),
      };

      const desktopArchiveApp = path.join(
        "/Volumes/FData/GameStudio/artifacts/releases/GameStudio.app",
      );
      if (fs.existsSync(appPath) && fs.existsSync("/Volumes/FData/GameStudio")) {
        fs.rmSync(desktopArchiveApp, { recursive: true, force: true });
        fs.cpSync(appPath, desktopArchiveApp, { recursive: true });
      }
    }
  }

  if (opts.full && !opts.skipAndroid) {
    const androidKeys = ensureAndroidReleaseKeystore(signingDir);
    const meta = JSON.parse(fs.readFileSync(androidKeys.metaPath, "utf8"));
    const androidEnv = {
      ...envBase,
      JAVA_HOME:
        process.env.JAVA_HOME ||
        "/Volumes/FData/MacStorage/Toolchains/jdk-21/Contents/Home",
      ANDROID_HOME:
        process.env.ANDROID_HOME ||
        "/Volumes/FData/MacStorage/Toolchains/android-sdk",
      ANDROID_SDK_ROOT:
        process.env.ANDROID_SDK_ROOT ||
        "/Volumes/FData/MacStorage/Toolchains/android-sdk",
      GRADLE_USER_HOME:
        process.env.GRADLE_USER_HOME || "/Volumes/FData/MacStorage/Caches/Gradle",
      GS_ANDROID_KEYSTORE_PATH: meta.keystorePath,
      GS_ANDROID_KEYSTORE_PASSWORD: meta.storePassword,
      GS_ANDROID_KEY_ALIAS: meta.keyAlias,
      GS_ANDROID_KEY_PASSWORD: meta.keyPassword,
    };

    if (!opts.skipBuild) {
      execFileSync("npm", ["run", "sync", "-w", "@gamestudio/mobile"], {
        cwd: REPO_ROOT,
        stdio: "inherit",
        env: androidEnv,
      });
      execFileSync("./gradlew", ["assembleDirectRelease"], {
        cwd: path.join(REPO_ROOT, "apps/mobile/android"),
        stdio: "inherit",
        env: androidEnv,
      });
    }

    const apkPath = path.join(
      REPO_ROOT,
      "apps/mobile/android/app/build/outputs/apk/direct/release/app-direct-release.apk",
    );
    if (!fs.existsSync(apkPath)) {
      throw new Error(`未找到 Android Release APK: ${apkPath}`);
    }
    androidApk = {
      apkPath,
      minSdkVersion: 23,
    };

    // 保留归档与可选 NAS SMB 冷备份兼容
    const archiveBase = fs.existsSync("/Volumes/FData/GameStudio")
      ? "/Volumes/FData/GameStudio/artifacts/releases"
      : path.join(REPO_ROOT, "artifacts/releases");
    publishMobileRelease({
      source: apkPath,
      archiveDir: path.join(archiveBase, "mobile"),
      latestArchivePath: path.join(archiveBase, "GameStudio-android-release.apk"),
      nasDir: opts.nasDir,
      version,
      versionCode,
      platform: "android",
    });
  }

  const published = publishReleaseArtifactsToSlot({
    releasesDir,
    channel: opts.channel,
    version,
    versionCode,
    gitCommit: readGitShortCommit(),
    notes:
      opts.notes ||
      (opts.webOnly
        ? `局域网前端热更 v${version} (${buildId})`
        : `GameStudio 全端发布 v${version} (b${versionCode})`),
    ed25519PrivateKeyPath: ed25519.privateKeyPath,
    baseUrl: opts.baseUrl,
    webBundle: {
      zipPath: stagingZip,
      buildId,
      minNativeVersion: opts.minNativeVersion || version,
      minServerApiVersion: opts.minServerVersion || version,
    },
    androidApk,
    desktopArtifact,
  });

  if (opts.mirrorDir) {
    const mirrorChannelDir = path.join(path.resolve(opts.mirrorDir), opts.channel);
    fs.mkdirSync(mirrorChannelDir, { recursive: true });
    fs.cpSync(published.slotDir, mirrorChannelDir, { recursive: true });
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        releaseId: published.releaseId,
        channel: published.channel,
        kind: published.kind,
        version,
        versionCode,
        buildId,
        slotDir: published.slotDir,
        historyDir: published.historyDir,
        mobileManifestPath: published.mobileManifestPath,
        desktopManifestPath: published.desktopManifestPath,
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
  runCli();
}
