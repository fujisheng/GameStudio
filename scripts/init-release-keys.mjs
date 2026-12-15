#!/usr/bin/env node
/**
 * GameStudio 发布签名密钥初始化与指纹核对脚本（Phase 0 基础设施）
 *
 * 严格遵循红线 7：所有私钥与 Keystore 一律落盘于外置盘受控目录
 * （默认 $STUDIO_DATA_DIR/signing 或 /Volumes/FData/MacStorage/GameStudioData/signing），
 * 绝不写入 Git 仓库。
 *
 * 生成/复用以下三类密钥：
 * 1. Tauri Minisign 公私钥（tauri-updater.key / tauri-updater.key.pub），通过 `npx tauri signer generate` 生成
 * 2. Web OTA / Android 清单 Ed25519 公私钥（update-manifest-ed25519.pem / update-manifest-ed25519.pub.b64）
 * 3. Android 长期专用 Release Keystore（gamestudio-android-release.jks + keystore.env，chmod 600）
 */
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "..");

export function resolveSigningDir(env = process.env) {
  if (env.GS_SIGNING_DIR?.trim()) {
    return path.resolve(env.GS_SIGNING_DIR.trim());
  }
  const dataDir =
    env.STUDIO_DATA_DIR?.trim() || "/Volumes/FData/MacStorage/GameStudioData";
  return path.join(path.resolve(dataDir), "signing");
}

export function ensureManifestEd25519Keypair(signingDir) {
  fs.mkdirSync(signingDir, { recursive: true, mode: 0o700 });
  const privPath = path.join(signingDir, "update-manifest-ed25519.pem");
  const pubB64Path = path.join(signingDir, "update-manifest-ed25519.pub.b64");

  if (!fs.existsSync(privPath) || !fs.existsSync(pubB64Path)) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    const privPem = privateKey.export({ format: "pem", type: "pkcs8" });
    const spkiDer = publicKey.export({ format: "der", type: "spki" });
    const rawPub32 = spkiDer.subarray(spkiDer.length - 32);
    fs.writeFileSync(privPath, privPem, { mode: 0o600 });
    fs.writeFileSync(pubB64Path, `${rawPub32.toString("base64")}\n`, {
      mode: 0o644,
    });
  }

  const publicKeyBase64 = fs.readFileSync(pubB64Path, "utf8").trim();
  const sha256Fingerprint = crypto
    .createHash("sha256")
    .update(Buffer.from(publicKeyBase64, "base64"))
    .digest("hex");

  return {
    privateKeyPath: privPath,
    publicKeyPath: pubB64Path,
    publicKeyBase64,
    sha256Fingerprint,
  };
}

export function ensureTauriMinisignKeypair(signingDir) {
  fs.mkdirSync(signingDir, { recursive: true, mode: 0o700 });
  const keyPath = path.join(signingDir, "tauri-updater.key");
  const pubPath = `${keyPath}.pub`;

  if (!fs.existsSync(keyPath) || !fs.existsSync(pubPath)) {
    execFileSync(
      "npx",
      ["tauri", "signer", "generate", "-w", keyPath, "--ci", "--force"],
      {
        cwd: REPO_ROOT,
        stdio: "pipe",
        env: {
          ...process.env,
          TAURI_SIGNING_PRIVATE_KEY_PASSWORD:
            process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? "",
        },
      },
    );
    fs.chmodSync(keyPath, 0o600);
  }

  const publicKey = fs.readFileSync(pubPath, "utf8").trim();
  return {
    privateKeyPath: keyPath,
    publicKeyPath: pubPath,
    publicKey,
  };
}

export function ensureAndroidReleaseKeystore(signingDir) {
  fs.mkdirSync(signingDir, { recursive: true, mode: 0o700 });
  const keystorePath = path.join(signingDir, "gamestudio-android-release.jks");
  const metaPath = path.join(signingDir, "android-keystore.json");

  let storePassword = "";
  let keyPassword = "";
  const keyAlias = "gamestudio-release";

  if (fs.existsSync(keystorePath) && fs.existsSync(metaPath)) {
    const existing = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    storePassword = existing.storePassword;
    keyPassword = existing.keyPassword;
  } else {
    storePassword = crypto.randomBytes(18).toString("base64url");
    keyPassword = storePassword;
    const javaHome =
      process.env.JAVA_HOME ||
      (fs.existsSync("/Volumes/FData/MacStorage/Toolchains/jdk-21/Contents/Home")
        ? "/Volumes/FData/MacStorage/Toolchains/jdk-21/Contents/Home"
        : "");
    const keytoolBin = javaHome
      ? path.join(javaHome, "bin", "keytool")
      : "keytool";

    execFileSync(
      keytoolBin,
      [
        "-genkeypair",
        "-v",
        "-keystore",
        keystorePath,
        "-storetype",
        "PKCS12",
        "-alias",
        keyAlias,
        "-keyalg",
        "RSA",
        "-keysize",
        "2048",
        "-validity",
        "10000",
        "-storepass",
        storePassword,
        "-keypass",
        keyPassword,
        "-dname",
        "CN=GameStudio Workbench, OU=Release, O=GameStudio, L=Local, ST=Local, C=CN",
      ],
      { stdio: "pipe" },
    );
    fs.chmodSync(keystorePath, 0o600);
    fs.writeFileSync(
      metaPath,
      `${JSON.stringify(
        {
          keystorePath,
          keyAlias,
          storePassword,
          keyPassword,
          createdAt: new Date().toISOString(),
        },
        null,
        2,
      )}\n`,
      { mode: 0o600 },
    );
  }

  const sha256 = crypto
    .createHash("sha256")
    .update(fs.readFileSync(keystorePath))
    .digest("hex");

  return {
    keystorePath,
    metaPath,
    keyAlias,
    sha256,
  };
}

const isDirectEntry =
  typeof process.argv[1] === "string" &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectEntry) {
  const signingDir = resolveSigningDir(process.env);
  const manifestEd25519 = ensureManifestEd25519Keypair(signingDir);
  const tauri = ensureTauriMinisignKeypair(signingDir);
  const android = ensureAndroidReleaseKeystore(signingDir);
  console.log(
    JSON.stringify(
      {
        signingDir,
        manifestEd25519: {
          publicKeyPath: manifestEd25519.publicKeyPath,
          publicKeyBase64: manifestEd25519.publicKeyBase64,
          sha256Fingerprint: manifestEd25519.sha256Fingerprint,
        },
        tauriMinisign: {
          publicKeyPath: tauri.publicKeyPath,
          publicKey: tauri.publicKey,
        },
        androidKeystore: {
          keystorePath: android.keystorePath,
          keyAlias: android.keyAlias,
          sha256: android.sha256,
        },
      },
      null,
      2,
    ),
  );
}
