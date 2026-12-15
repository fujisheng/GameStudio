#!/usr/bin/env node
/**
 * GitHub Actions 发版清单组装与签名自检脚本
 *
 * 职责：
 * 1. 为 tag push（v*.*.* / ota-*）与 workflow_dispatch（branch=main）解析确定性合法 Release Tag；
 * 2. 校验 full / web-only 所需产物完整性，严禁发布未签名 APK；
 * 3. 在 web-only 模式下支持继承上一版本的 androidApk 元数据；
 * 4. 复用 scripts/release-lan.mjs 的同构签名逻辑产出 latest.json、mobile-manifest.json 与 SHA256SUMS.txt，
 *    并就地用 Ed25519 公钥自验签，确保发往 GitHub Releases 的清单 100% 可被客户端校验通过。
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { publishReleaseArtifactsToSlot } from "./release-lan.mjs";

const DEFAULT_PUBLIC_KEY_B64 = "h4uM4wAS2eQrTJ8354nsxWNAvWGHJShW5wEsqiIE7cA=";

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

function verifyEd25519Node(payloadUtf8, signatureBase64, publicKeyBase64) {
  const pubBytes = Buffer.from(publicKeyBase64.trim(), "base64");
  const raw32 = pubBytes.length === 32 ? pubBytes : pubBytes.subarray(pubBytes.length - 32);
  const spkiPrefix = Buffer.from("302a300506032b6570032100", "hex");
  const keyObj = crypto.createPublicKey({
    key: Buffer.concat([spkiPrefix, raw32]),
    format: "der",
    type: "spki",
  });
  return crypto.verify(
    null,
    Buffer.from(payloadUtf8, "utf8"),
    keyObj,
    Buffer.from(signatureBase64.trim(), "base64"),
  );
}

/**
 * 解析发版 Tag：
 * - 显式传入 explicitTag 时直接使用；
 * - Tag Push（githubRefType === "tag"）时使用 githubRefName；
 * - workflow_dispatch（分支如 main）在 full 模式下使用 `v<version>`，web-only 模式下使用 `ota-<version>-r<runNumber>`。
 */
export function resolveReleaseTag(input) {
  const explicit = String(input.explicitTag || "").trim();
  if (explicit) {
    return explicit;
  }
  const refType = String(input.githubRefType || "").trim().toLowerCase();
  const refName = String(input.githubRefName || "").trim();
  if (refType === "tag" && refName) {
    return refName;
  }
  const version = String(input.version || "0.4.0").trim().replace(/^v/i, "");
  const mode = input.mode === "web-only" ? "web-only" : "full";
  if (mode === "web-only") {
    const runNum = String(input.runNumber || Date.now()).replace(/[^0-9A-Za-z_-]/g, "");
    return `ota-${version}-r${runNum}`;
  }
  return `v${version}`;
}

/**
 * 组装 GitHub Release 产物清单（latest.json / mobile-manifest.json / SHA256SUMS.txt）并执行 Ed25519 自验签。
 */
export async function assembleGithubRelease(options) {
  const assembledDir = path.resolve(options.assembledDir);
  if (!fs.existsSync(assembledDir)) {
    throw new Error(`assembledDir 不存在: ${assembledDir}`);
  }
  const files = fs.readdirSync(assembledDir);

  const unsignedApks = files.filter((f) => /unsigned.*\.apk$/i.test(f));
  if (unsignedApks.length > 0) {
    throw new Error(
      `检测到未签名 Android APK（${unsignedApks.join(", ")}），已阻止发布（请检查 ANDROID_KEYSTORE_BASE64 等 Secrets）`,
    );
  }

  const mode = options.mode === "web-only" ? "web-only" : "full";
  const channel = options.channel === "lan-dev" ? "lan-dev" : "stable";
  const version = String(options.version || "").trim().replace(/^v/i, "");
  if (!version) {
    throw new Error("缺少有效版本号 version");
  }
  const versionCode = Number(options.versionCode);
  if (!Number.isInteger(versionCode) || versionCode <= 0) {
    throw new Error(`非法 versionCode: ${options.versionCode}`);
  }

  const tag = String(options.tag || "").trim();
  if (!tag) {
    throw new Error("缺少有效的 Release Tag");
  }
  const repo = String(options.repo || "").trim();
  if (!repo || !repo.includes("/")) {
    throw new Error(`无效 GitHub 仓库: ${repo}`);
  }

  const baseUrl = `https://github.com/${repo}/releases/download/${tag}`;
  const webZip = files.find((f) => f.startsWith("gamestudio-web-") && f.endsWith(".zip"));
  if (!webZip) {
    throw new Error(`未在 ${assembledDir} 找到 Web OTA 产物 gamestudio-web-*.zip`);
  }
  const buildId = webZip
    .replace(new RegExp(`^gamestudio-web-${version.replace(/\./g, "\\.")}-`), "")
    .replace(/\.zip$/, "");

  const apkFile = files.find((f) => f === `GameStudio-android-v${version}-b${versionCode}.apk`);
  const tarFile = files.find((f) => f.endsWith("_aarch64.app.tar.gz"));
  const sigFile = files.find((f) => f.endsWith("_aarch64.app.tar.gz.sig"));

  if (mode === "full" && !apkFile) {
    throw new Error(
      `full 模式缺少已签名 Android Direct APK: GameStudio-android-v${version}-b${versionCode}.apk`,
    );
  }
  if (mode === "full" && (!tarFile || !sigFile)) {
    throw new Error(
      `full 模式缺少已签名 macOS Tauri 更新包 (.app.tar.gz 与 .sig)`,
    );
  }

  const workDir = path.resolve(
    options.workDir || path.join(process.env.RUNNER_TEMP || process.env.TMPDIR || assembledDir, "release-work"),
  );
  fs.mkdirSync(workDir, { recursive: true });

  // 在 web-only 模式下，如提供了上一版本 mobile-manifest.json，则预填到槽位以保留其 androidApk 元数据
  const releasesDir = path.join(workDir, "release-output");
  if (
    mode === "web-only" &&
    options.previousMobileManifestPath &&
    fs.existsSync(options.previousMobileManifestPath)
  ) {
    const slotDir = path.join(releasesDir, channel);
    fs.mkdirSync(slotDir, { recursive: true });
    fs.copyFileSync(
      options.previousMobileManifestPath,
      path.join(slotDir, "mobile-manifest.json"),
    );
  }

  const pemContent = String(options.ed25519PrivateKeyPem || "").trim();
  if (!pemContent) {
    throw new Error("缺少 UPDATE_MANIFEST_ED25519_PRIVATE_KEY 私钥");
  }
  const keyPath = path.join(workDir, `ed25519-${process.pid}.pem`);
  fs.writeFileSync(keyPath, `${pemContent}\n`, { mode: 0o600 });

  let out;
  try {
    out = publishReleaseArtifactsToSlot({
      releasesDir,
      channel,
      version,
      versionCode,
      gitCommit: String(options.gitCommit || "unknown").slice(0, 7),
      notes: options.notes || `GameStudio ${tag}`,
      ed25519PrivateKeyPath: keyPath,
      baseUrl,
      webBundle: {
        zipPath: path.join(assembledDir, webZip),
        buildId,
        minNativeVersion: options.minNativeVersion || "0.4.0",
        minServerApiVersion: options.minServerApiVersion || "0.4.0",
      },
      androidApk: apkFile
        ? { apkPath: path.join(assembledDir, apkFile), minSdkVersion: 23 }
        : undefined,
      desktopArtifact:
        tarFile && sigFile
          ? {
              platformKey: "darwin-aarch64",
              tarGzPath: path.join(assembledDir, tarFile),
              signature: fs.readFileSync(path.join(assembledDir, sigFile), "utf8").trim(),
            }
          : undefined,
    });
  } finally {
    if (fs.existsSync(keyPath)) {
      fs.rmSync(keyPath, { force: true });
    }
  }

  // 自验签检查：确保发往 GitHub Releases 的签名与固化公钥 100% 匹配
  const pubKeyB64 = String(options.ed25519PublicKeyBase64 || DEFAULT_PUBLIC_KEY_B64).trim();
  const mobileManifest = out.mobileManifest;
  if (mobileManifest.webBundle) {
    const validWeb = verifyEd25519Node(
      buildWebSigningPayload(mobileManifest.webBundle),
      mobileManifest.webBundle.signature,
      pubKeyB64,
    );
    if (!validWeb) {
      throw new Error(
        "生成的 mobile-manifest.json webBundle Ed25519 签名与固化公钥不匹配，请核对 UPDATE_MANIFEST_ED25519_PRIVATE_KEY Secret",
      );
    }
  }
  if (apkFile && mobileManifest.androidApk?.signature) {
    const validApk = verifyEd25519Node(
      buildApkSigningPayload(mobileManifest.androidApk),
      mobileManifest.androidApk.signature,
      pubKeyB64,
    );
    if (!validApk) {
      throw new Error(
        "生成的 mobile-manifest.json androidApk Ed25519 签名与固化公钥不匹配，请核对 UPDATE_MANIFEST_ED25519_PRIVATE_KEY Secret",
      );
    }
  }

  fs.copyFileSync(out.mobileManifestPath, path.join(assembledDir, "mobile-manifest.json"));
  if (out.desktopManifestPath) {
    fs.copyFileSync(out.desktopManifestPath, path.join(assembledDir, "latest.json"));
  }
  fs.copyFileSync(out.checksumPath, path.join(assembledDir, "SHA256SUMS.txt"));

  return {
    tag,
    repo,
    channel,
    mode,
    version,
    versionCode,
    buildId,
    baseUrl,
    hasWebBundle: Boolean(mobileManifest.webBundle),
    hasAndroidApk: Boolean(apkFile),
    hasDesktop: Boolean(out.desktopManifestPath),
    mobileManifestPath: path.join(assembledDir, "mobile-manifest.json"),
    desktopManifestPath: out.desktopManifestPath
      ? path.join(assembledDir, "latest.json")
      : null,
    checksumPath: path.join(assembledDir, "SHA256SUMS.txt"),
  };
}

function parseCliArgs(argv) {
  const opts = {
    assembledDir: "assembled",
    workDir: "",
    repo: process.env.GITHUB_REPOSITORY || "",
    tag: process.env.RELEASE_TAG || "",
    channel: process.env.RELEASE_CHANNEL || "stable",
    mode: process.env.RELEASE_MODE || "full",
    minNativeVersion: process.env.MIN_NATIVE_VERSION || "0.4.0",
    minServerApiVersion: process.env.MIN_SERVER_API_VERSION || "0.4.0",
    previousMobileManifestPath: process.env.PREVIOUS_MOBILE_MANIFEST_PATH || "",
    resolveTagOnly: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--assembled-dir" && argv[i + 1]) opts.assembledDir = argv[++i];
    else if (arg === "--work-dir" && argv[i + 1]) opts.workDir = argv[++i];
    else if (arg === "--repo" && argv[i + 1]) opts.repo = argv[++i];
    else if (arg === "--tag" && argv[i + 1]) opts.tag = argv[++i];
    else if (arg === "--channel" && argv[i + 1]) opts.channel = argv[++i];
    else if (arg === "--mode" && argv[i + 1]) opts.mode = argv[++i];
    else if (arg === "--min-native-version" && argv[i + 1]) opts.minNativeVersion = argv[++i];
    else if (arg === "--min-server-version" && argv[i + 1]) opts.minServerApiVersion = argv[++i];
    else if (arg === "--previous-mobile-manifest" && argv[i + 1])
      opts.previousMobileManifestPath = argv[++i];
    else if (arg === "--resolve-tag") opts.resolveTagOnly = true;
  }
  return opts;
}

const isDirectEntry =
  typeof process.argv[1] === "string" &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectEntry) {
  const opts = parseCliArgs(process.argv.slice(2));
  const pkg = JSON.parse(fs.readFileSync(path.resolve("apps/mobile/package.json"), "utf8"));
  const resolvedTag = resolveReleaseTag({
    explicitTag: opts.tag,
    githubRefType: process.env.GITHUB_REF_TYPE || "",
    githubRefName: process.env.GITHUB_REF_NAME || "",
    version: pkg.version,
    mode: opts.mode,
    runNumber: process.env.GITHUB_RUN_NUMBER || "1",
  });

  if (opts.resolveTagOnly) {
    process.stdout.write(`${resolvedTag}\n`);
    process.exit(0);
  }

  const summary = await assembleGithubRelease({
    assembledDir: opts.assembledDir,
    workDir: opts.workDir || undefined,
    repo: opts.repo,
    tag: resolvedTag,
    channel: opts.channel,
    mode: opts.mode,
    version: pkg.version,
    versionCode: pkg.androidVersionCode,
    gitCommit: process.env.GITHUB_SHA || "unknown",
    ed25519PrivateKeyPem: process.env.UPDATE_MANIFEST_ED25519_PRIVATE_KEY || "",
    minNativeVersion: opts.minNativeVersion,
    minServerApiVersion: opts.minServerApiVersion,
    previousMobileManifestPath: opts.previousMobileManifestPath || undefined,
  });

  console.log(JSON.stringify(summary, null, 2));
}
