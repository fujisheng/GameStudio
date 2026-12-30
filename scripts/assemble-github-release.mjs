#!/usr/bin/env node
/**
 * GitHub Actions 多平台/多架构发版清单组装与签名自检脚本（Electron 桌面端主路径，保留 Tauri 产物兼容命名）
 *
 * 支持平台与架构矩阵：
 * - macOS: darwin-aarch64 (Apple Silicon) + darwin-x86_64 (Intel) -> Electron .app.tar.gz + .sig + .dmg
 * - Windows: windows-x86_64 (+ 可选 windows-aarch64) -> Electron NSIS -setup.exe + .sig
 * - Android: Universal + arm64-v8a / armeabi-v7a / x86_64 + play flavor -> .apk
 * - Web OTA: gamestudio-web-<ver>-<buildId>.zip
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { publishReleaseArtifactsToSlot } from "./release-lan.mjs";

const DEFAULT_PUBLIC_KEY_B64 = "h4uM4wAS2eQrTJ8354nsxWNAvWGHJShW5wEsqiIE7cA=";
export const DEFAULT_DESKTOP_MINISIGN_PUBLIC_KEY_B64 =
  "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEVEQ0EzQjU5Mjc1QzQ5RUEKUldUcVNWd25XVHZLN2JqZkxMbVdPTW9zTlVQWm1BcHgxK0htd2hFbkM3azJsQ2tEZWh5ZkJzOVIK";
const SPKI_ED25519_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
const ANDROID_ABI_ORDER = ["arm64-v8a", "armeabi-v7a", "x86_64"];

const DESKTOP_PLATFORM_PATTERNS = [
  {
    platformKey: "darwin-aarch64",
    matchFile: (f) => f.endsWith("_aarch64.app.tar.gz"),
  },
  {
    platformKey: "darwin-x86_64",
    matchFile: (f) => f.endsWith("_x64.app.tar.gz") || f.endsWith("_x86_64.app.tar.gz"),
  },
  {
    platformKey: "windows-x86_64",
    matchFile: (f) => f.endsWith("_x64-setup.exe") || f.endsWith("_x86_64-setup.exe"),
  },
  {
    platformKey: "windows-aarch64",
    matchFile: (f) => f.endsWith("_arm64-setup.exe") || f.endsWith("_aarch64-setup.exe"),
  },
];

function computeSha256(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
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

function verifyEd25519Node(payloadUtf8, signatureBase64, publicKeyBase64) {
  const pubBytes = Buffer.from(publicKeyBase64.trim(), "base64");
  const raw32 = pubBytes.length === 32 ? pubBytes : pubBytes.subarray(pubBytes.length - 32);
  const keyObj = crypto.createPublicKey({
    key: Buffer.concat([SPKI_ED25519_PREFIX, raw32]),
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

function decodeMinisignText(input, label) {
  const trimmed = String(input || "").trim();
  if (!trimmed) throw new Error(`Empty ${label}`);
  if (trimmed.startsWith("untrusted comment:")) return trimmed;
  const decoded = Buffer.from(trimmed, "base64").toString("utf8").trim();
  if (!decoded.startsWith("untrusted comment:")) {
    throw new Error(`Invalid ${label}: missing 'untrusted comment:' header`);
  }
  return decoded;
}

export function verifyMinisignSignatureNode(
  filePath,
  sigInput,
  pubkeyInput = DEFAULT_DESKTOP_MINISIGN_PUBLIC_KEY_B64,
) {
  try {
    const pubText = decodeMinisignText(pubkeyInput, "minisign public key");
    const pubLines = pubText.split(/\r?\n/);
    if (pubLines.length < 2) throw new Error("Minisign public key must have 2 lines");
    const pubRaw = Buffer.from(pubLines[1].trim(), "base64");
    if (pubRaw.length !== 42) throw new Error(`Unexpected public key length: ${pubRaw.length}`);
    if (pubRaw.subarray(0, 2).toString("ascii") !== "Ed") {
      throw new Error("Unsupported Minisign public key algorithm");
    }
    const pubKeyId = pubRaw.subarray(2, 10);
    const keyObj = crypto.createPublicKey({
      key: Buffer.concat([SPKI_ED25519_PREFIX, pubRaw.subarray(10, 42)]),
      format: "der",
      type: "spki",
    });

    const sigText = decodeMinisignText(sigInput, "minisign signature");
    const sigLines = sigText.split(/\r?\n/);
    if (sigLines.length < 4) throw new Error(`Minisign signature must have 4 lines, got ${sigLines.length}`);
    const sigBin = Buffer.from(sigLines[1].trim(), "base64");
    if (sigBin.length !== 74) throw new Error(`Unexpected signature length: ${sigBin.length}`);
    const algo = sigBin.subarray(0, 2).toString("ascii");
    if (algo !== "ED" && algo !== "Ed") {
      throw new Error(`Unsupported Minisign signature algorithm: ${algo}`);
    }
    const sigKeyId = sigBin.subarray(2, 10);
    if (!pubKeyId.equals(sigKeyId)) {
      return { valid: false, reason: `keyId mismatch (${sigKeyId.toString("hex")} !== ${pubKeyId.toString("hex")})` };
    }
    const sig64 = sigBin.subarray(10, 74);
    if (!sigLines[2].startsWith("trusted comment: ")) {
      throw new Error("Minisign line 3 missing 'trusted comment: ' prefix");
    }
    const trustedComment = sigLines[2].slice("trusted comment: ".length);
    const globalSig64 = Buffer.from(sigLines[3].trim(), "base64");
    if (globalSig64.length !== 64) {
      throw new Error(`Unexpected global signature length: ${globalSig64.length}`);
    }
    const fileBuf = fs.readFileSync(filePath);
    const msg = algo === "ED" ? crypto.createHash("blake2b512").update(fileBuf).digest() : fileBuf;
    if (!crypto.verify(null, msg, keyObj, sig64)) {
      return { valid: false, reason: "primary Ed25519 signature verification failed" };
    }
    const globalPayload = Buffer.concat([sig64, Buffer.from(trustedComment, "utf8")]);
    if (!crypto.verify(null, globalPayload, keyObj, globalSig64)) {
      return { valid: false, reason: "trusted comment global signature verification failed" };
    }
    return { valid: true, algo, keyIdHex: sigKeyId.toString("hex"), trustedComment };
  } catch (err) {
    return { valid: false, reason: err instanceof Error ? err.message : String(err) };
  }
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
 * 解析 Web OTA 最低原生壳 / 服务端 API 版本门禁：
 * - 显式传入的值始终优先；
 * - 未显式指定时不再回退至陈旧硬编码 "0.4.0"，而是默认使用当前发版版本 version；
 * - web-only 快车道未显式指定 minNativeVersion 时，优先继承上一版清单的原生版本门禁。
 */
export function resolveMinVersionGates(input) {
  const version = String(input.version || "").trim().replace(/^v/i, "");
  const explicitNative = String(input.minNativeVersion || "").trim();
  const explicitServer = String(input.minServerApiVersion || "").trim();
  const mode = input.mode === "web-only" ? "web-only" : "full";
  const prev = input.previousMobileManifest;
  const inheritedNative =
    prev?.webBundle?.minNativeVersion?.trim() ||
    prev?.androidApk?.version?.trim() ||
    "";

  const minServerApiVersion = explicitServer || version;
  const minNativeVersion =
    explicitNative || (mode === "web-only" ? inheritedNative || version : version);

  return { minNativeVersion, minServerApiVersion };
}

/**
 * 组装多平台 GitHub Release 产物清单（latest.json / mobile-manifest.json / SHA256SUMS.txt）并执行 Ed25519 自验签。
 */
export async function assembleGithubRelease(options) {
  const assembledDir = path.resolve(options.assembledDir);
  if (!fs.existsSync(assembledDir)) {
    throw new Error(`assembledDir 不存在: ${assembledDir}`);
  }
  const files = fs.readdirSync(assembledDir).sort();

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
  const abiApks = ANDROID_ABI_ORDER.map((abi) => {
    const fileName = `GameStudio-android-v${version}-b${versionCode}-${abi}.apk`;
    return files.includes(fileName)
      ? { abi, apkPath: path.join(assembledDir, fileName) }
      : null;
  }).filter(Boolean);

  // 自动收集所有桌面平台/架构的 Tauri 更新包 + Minisign .sig
  const desktopArtifacts = [];
  for (const spec of DESKTOP_PLATFORM_PATTERNS) {
    const bundleFile = files.find((f) => spec.matchFile(f));
    if (!bundleFile) continue;
    const sigFile = `${bundleFile}.sig`;
    if (!files.includes(sigFile)) {
      throw new Error(`桌面端更新包 ${bundleFile} 缺少对应的 Minisign 签名文件 ${sigFile}`);
    }
    desktopArtifacts.push({
      platformKey: spec.platformKey,
      filePath: path.join(assembledDir, bundleFile),
      fileName: bundleFile,
      signature: fs.readFileSync(path.join(assembledDir, sigFile), "utf8").trim(),
    });
  }

  if (mode === "full" && !apkFile) {
    throw new Error(
      `full 模式缺少已签名 Android Universal Direct APK: GameStudio-android-v${version}-b${versionCode}.apk`,
    );
  }
  if (mode === "full" && desktopArtifacts.length === 0) {
    throw new Error(
      "full 模式缺少已签名桌面端更新包（macOS .app.tar.gz+.sig / Windows -setup.exe+.sig）",
    );
  }

  const workDir = path.resolve(
    options.workDir || path.join(process.env.RUNNER_TEMP || process.env.TMPDIR || assembledDir, "release-work"),
  );
  fs.mkdirSync(workDir, { recursive: true });

  const releasesDir = path.join(workDir, "release-output");
  let previousMobileManifest = null;
  if (
    mode === "web-only" &&
    options.previousMobileManifestPath &&
    fs.existsSync(options.previousMobileManifestPath)
  ) {
    try {
      previousMobileManifest = JSON.parse(
        fs.readFileSync(options.previousMobileManifestPath, "utf8"),
      );
    } catch {
      previousMobileManifest = null;
    }
    const slotDir = path.join(releasesDir, channel);
    fs.mkdirSync(slotDir, { recursive: true });
    fs.copyFileSync(
      options.previousMobileManifestPath,
      path.join(slotDir, "mobile-manifest.json"),
    );
  }

  const versionGates = resolveMinVersionGates({
    mode,
    version,
    minNativeVersion: options.minNativeVersion,
    minServerApiVersion: options.minServerApiVersion,
    previousMobileManifest,
  });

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
        minNativeVersion: versionGates.minNativeVersion,
        minServerApiVersion: versionGates.minServerApiVersion,
      },
      androidApk: apkFile
        ? {
            apkPath: path.join(assembledDir, apkFile),
            minSdkVersion: 23,
            ...(abiApks.length > 0 ? { abiApks } : {}),
          }
        : undefined,
      desktopArtifacts: desktopArtifacts.length > 0 ? desktopArtifacts : undefined,
    });
  } finally {
    if (fs.existsSync(keyPath)) {
      fs.rmSync(keyPath, { force: true });
    }
  }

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
    if (mobileManifest.androidApk.abis && typeof mobileManifest.androidApk.abis === "object") {
      for (const [abi, variant] of Object.entries(mobileManifest.androidApk.abis)) {
        const validAbi = verifyEd25519Node(
          buildApkSigningPayload({
            version: mobileManifest.androidApk.version,
            versionCode: mobileManifest.androidApk.versionCode,
            sha256: variant.sha256,
            sizeBytes: variant.sizeBytes,
            minSdkVersion: mobileManifest.androidApk.minSdkVersion,
          }),
          variant.signature,
          pubKeyB64,
        );
        if (!validAbi) {
          throw new Error(
            `生成的 mobile-manifest.json androidApk.abis[${abi}] Ed25519 签名与固化公钥不匹配`,
          );
        }
      }
    }
  }

  const shouldVerifyDesktopSigs =
    options.verifyDesktopSignatures === true ||
    Boolean(options.desktopMinisignPublicKeyBase64);
  if (shouldVerifyDesktopSigs && desktopArtifacts.length > 0) {
    const minisignPubKey = String(
      options.desktopMinisignPublicKeyBase64 ||
        process.env.DESKTOP_MINISIGN_PUBLIC_KEY ||
        DEFAULT_DESKTOP_MINISIGN_PUBLIC_KEY_B64,
    ).trim();
    for (const art of desktopArtifacts) {
      const check = verifyMinisignSignatureNode(art.filePath, art.signature, minisignPubKey);
      if (!check.valid) {
        throw new Error(
          `桌面端产物 ${art.fileName} Minisign 签名自检失败: ${check.reason || "invalid signature"}`,
        );
      }
    }
  }

  fs.copyFileSync(out.mobileManifestPath, path.join(assembledDir, "mobile-manifest.json"));
  if (out.desktopManifestPath) {
    fs.copyFileSync(out.desktopManifestPath, path.join(assembledDir, "latest.json"));
  }

  // 生成覆盖全部可分发二进制产物（含 .dmg、各 ABI .apk、.exe、.app.tar.gz、.zip）的完整 SHA256SUMS.txt
  const checksumMap = new Map();
  for (const file of files) {
    if (
      file === "SHA256SUMS.txt" ||
      file === "latest.json" ||
      file === "mobile-manifest.json" ||
      file.endsWith(".sig")
    ) {
      continue;
    }
    const fullPath = path.join(assembledDir, file);
    if (fs.statSync(fullPath).isFile()) {
      checksumMap.set(file, computeSha256(fullPath));
    }
  }
  const fullChecksums = Array.from(checksumMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([file, sha]) => `${sha}  ${file}`)
    .join("\n") + "\n";
  fs.writeFileSync(path.join(assembledDir, "SHA256SUMS.txt"), fullChecksums, "utf8");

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
    desktopPlatforms: desktopArtifacts.map((d) => d.platformKey),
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
    minNativeVersion: process.env.MIN_NATIVE_VERSION?.trim() || "",
    minServerApiVersion: process.env.MIN_SERVER_API_VERSION?.trim() || "",
    previousMobileManifestPath: process.env.PREVIOUS_MOBILE_MANIFEST_PATH || "",
    verifyDesktopSignatures: true,
    desktopMinisignPublicKeyBase64: process.env.DESKTOP_MINISIGN_PUBLIC_KEY || "",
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
    else if (arg === "--verify-desktop-signatures") opts.verifyDesktopSignatures = true;
    else if (arg === "--skip-desktop-sig-verify") opts.verifyDesktopSignatures = false;
    else if (arg === "--desktop-minisign-pubkey" && argv[i + 1])
      opts.desktopMinisignPublicKeyBase64 = argv[++i];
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
    verifyDesktopSignatures: opts.verifyDesktopSignatures,
    desktopMinisignPublicKeyBase64: opts.desktopMinisignPublicKeyBase64 || undefined,
  });

  console.log(JSON.stringify(summary, null, 2));
}
