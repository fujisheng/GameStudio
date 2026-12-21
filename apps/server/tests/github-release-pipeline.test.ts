import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DesktopUpdateManifestSchema,
  MobileUpdateManifestSchema,
  buildAndroidApkSigningPayload,
  buildWebBundleSigningPayload,
  verifyEd25519Signature,
} from "@gamestudio/protocol";
import {
  assembleGithubRelease,
  resolveReleaseTag,
} from "../../../scripts/assemble-github-release.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("GitHub Release Assembly & Workflow Contracts", () => {
  it("resolves release tag safely for tag push, workflow_dispatch on main, and web-only OTA runs", () => {
    expect(
      resolveReleaseTag({
        explicitTag: "",
        githubRefType: "tag",
        githubRefName: "v0.4.12",
        version: "0.4.12",
        mode: "full",
        runNumber: "42",
      }),
    ).toBe("v0.4.12");

    // workflow_dispatch on main MUST NOT emit tag "main"
    expect(
      resolveReleaseTag({
        explicitTag: "",
        githubRefType: "branch",
        githubRefName: "main",
        version: "0.4.12",
        mode: "full",
        runNumber: "42",
      }),
    ).toBe("v0.4.12");

    // web-only workflow_dispatch without explicit tag gets unique ota tag
    expect(
      resolveReleaseTag({
        explicitTag: "",
        githubRefType: "branch",
        githubRefName: "main",
        version: "0.4.12",
        mode: "web-only",
        runNumber: "42",
      }),
    ).toBe("ota-0.4.12-r42");

    // explicit tag input wins
    expect(
      resolveReleaseTag({
        explicitTag: "v0.4.13-rc.1",
        githubRefType: "branch",
        githubRefName: "main",
        version: "0.4.12",
        mode: "full",
        runNumber: "42",
      }),
    ).toBe("v0.4.13-rc.1");
  });

  it("assembles full GitHub release manifests with valid Ed25519 signatures and rejects unsigned APKs", async () => {
    const root = createTempDir("gs-gh-assemble-");
    const assembledDir = path.join(root, "assembled");
    const outputDir = path.join(root, "out");
    fs.mkdirSync(assembledDir, { recursive: true });

    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    const privPem = privateKey.export({ format: "pem", type: "pkcs8" }).toString();
    const spki = publicKey.export({ format: "der", type: "spki" });
    const pubBase64 = spki.subarray(spki.length - 32).toString("base64");

    fs.writeFileSync(
      path.join(assembledDir, "gamestudio-web-0.4.12-build0412.zip"),
      Buffer.from("PK\x03\x04web-ota-0412"),
    );
    fs.writeFileSync(
      path.join(assembledDir, "GameStudio-android-v0.4.12-b18.apk"),
      Buffer.from("PK\x03\x04signed-apk-0412"),
    );
    fs.writeFileSync(
      path.join(assembledDir, "GameStudio_0.4.12_aarch64.app.tar.gz"),
      Buffer.from("fake-macos-arm64-tar-0412"),
    );
    fs.writeFileSync(
      path.join(assembledDir, "GameStudio_0.4.12_aarch64.app.tar.gz.sig"),
      "dW50cnVzdGVkIGNvbW1lbnQ6IGZha2Utc2lnLWFybTY0Cg==",
      "utf8",
    );
    fs.writeFileSync(
      path.join(assembledDir, "GameStudio_0.4.12_x64.app.tar.gz"),
      Buffer.from("fake-macos-x64-tar-0412"),
    );
    fs.writeFileSync(
      path.join(assembledDir, "GameStudio_0.4.12_x64.app.tar.gz.sig"),
      "dW50cnVzdGVkIGNvbW1lbnQ6IGZha2Utc2lnLXg2NAo==",
      "utf8",
    );
    fs.writeFileSync(
      path.join(assembledDir, "GameStudio_0.4.12_x64-setup.exe"),
      Buffer.from("MZfake-windows-x64-nsis-0412"),
    );
    fs.writeFileSync(
      path.join(assembledDir, "GameStudio_0.4.12_x64-setup.exe.sig"),
      "dW50cnVzdGVkIGNvbW1lbnQ6IGZha2Utc2lnLXdpbjY0Cg==",
      "utf8",
    );
    fs.writeFileSync(
      path.join(assembledDir, "GameStudio-android-v0.4.12-b18-arm64-v8a.apk"),
      Buffer.from("PK\x03\x04signed-apk-arm64-0412"),
    );

    const result = await assembleGithubRelease({
      assembledDir,
      workDir: outputDir,
      repo: "fujisheng/GameStudio",
      tag: "v0.4.12",
      channel: "stable",
      mode: "full",
      version: "0.4.12",
      versionCode: 18,
      gitCommit: "abcdef1",
      ed25519PrivateKeyPem: privPem,
      ed25519PublicKeyBase64: pubBase64,
      minNativeVersion: "0.4.0",
      minServerApiVersion: "0.4.0",
    });

    expect(result.tag).toBe("v0.4.12");
    expect(result.hasDesktop).toBe(true);
    expect(result.hasAndroidApk).toBe(true);
    expect(result.hasWebBundle).toBe(true);
    expect(result.desktopPlatforms).toEqual([
      "darwin-aarch64",
      "darwin-x86_64",
      "windows-x86_64",
    ]);

    const desktopManifest = DesktopUpdateManifestSchema.parse(
      JSON.parse(fs.readFileSync(path.join(assembledDir, "latest.json"), "utf8")),
    );
    expect(desktopManifest.version).toBe("0.4.12");
    expect(desktopManifest.platforms["darwin-aarch64"]?.url).toBe(
      "https://github.com/fujisheng/GameStudio/releases/download/v0.4.12/GameStudio_0.4.12_aarch64.app.tar.gz",
    );
    expect(desktopManifest.platforms["darwin-x86_64"]?.url).toBe(
      "https://github.com/fujisheng/GameStudio/releases/download/v0.4.12/GameStudio_0.4.12_x64.app.tar.gz",
    );
    expect(desktopManifest.platforms["windows-x86_64"]?.url).toBe(
      "https://github.com/fujisheng/GameStudio/releases/download/v0.4.12/GameStudio_0.4.12_x64-setup.exe",
    );

    const mobileManifest = MobileUpdateManifestSchema.parse(
      JSON.parse(fs.readFileSync(path.join(assembledDir, "mobile-manifest.json"), "utf8")),
    );
    expect(mobileManifest.webBundle?.buildId).toBe("build0412");
    expect(mobileManifest.webBundle?.minNativeVersion).toBe("0.4.0");
    expect(mobileManifest.androidApk?.versionCode).toBe(18);
    expect(
      await verifyEd25519Signature(
        buildWebBundleSigningPayload(mobileManifest.webBundle!),
        mobileManifest.webBundle!.signature,
        pubBase64,
      ),
    ).toBe(true);
    expect(
      await verifyEd25519Signature(
        buildAndroidApkSigningPayload(mobileManifest.androidApk!),
        mobileManifest.androidApk!.signature,
        pubBase64,
      ),
    ).toBe(true);

    const checksums = fs.readFileSync(path.join(assembledDir, "SHA256SUMS.txt"), "utf8");
    expect(checksums).toContain("gamestudio-web-0.4.12-build0412.zip");
    expect(checksums).toContain("GameStudio-android-v0.4.12-b18.apk");
    expect(checksums).toContain("GameStudio-android-v0.4.12-b18-arm64-v8a.apk");
    expect(checksums).toContain("GameStudio_0.4.12_aarch64.app.tar.gz");
    expect(checksums).toContain("GameStudio_0.4.12_x64.app.tar.gz");
    expect(checksums).toContain("GameStudio_0.4.12_x64-setup.exe");

    // Rejects unsigned APK presence in full mode
    fs.writeFileSync(
      path.join(assembledDir, "app-direct-release-unsigned.apk"),
      Buffer.from("unsigned"),
    );
    await expect(
      assembleGithubRelease({
        assembledDir,
        workDir: outputDir,
        repo: "fujisheng/GameStudio",
        tag: "v0.4.12",
        channel: "stable",
        mode: "full",
        version: "0.4.12",
        versionCode: 18,
        gitCommit: "abcdef1",
        ed25519PrivateKeyPem: privPem,
        ed25519PublicKeyBase64: pubBase64,
      }),
    ).rejects.toThrow(/unsigned/i);
  });

  it("supports web-only fast-lane assembly while preserving previous Android APK metadata", async () => {
    const root = createTempDir("gs-gh-webonly-");
    const assembledDir = path.join(root, "assembled");
    const outputDir = path.join(root, "out");
    fs.mkdirSync(assembledDir, { recursive: true });

    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    const privPem = privateKey.export({ format: "pem", type: "pkcs8" }).toString();
    const spki = publicKey.export({ format: "der", type: "spki" });
    const pubBase64 = spki.subarray(spki.length - 32).toString("base64");

    fs.writeFileSync(
      path.join(assembledDir, "gamestudio-web-0.4.12-ota99.zip"),
      Buffer.from("PK\x03\x04web-ota-99"),
    );

    const prevManifestPath = path.join(root, "prev-mobile-manifest.json");
    fs.writeFileSync(
      prevManifestPath,
      JSON.stringify({
        schemaVersion: 1,
        channel: "stable",
        publishedAt: "2026-12-14T00:00:00Z",
        gitCommit: "1111111",
        androidApk: {
          version: "0.4.12",
          versionCode: 18,
          url: "https://github.com/fujisheng/GameStudio/releases/download/v0.4.12/GameStudio-android-v0.4.12-b18.apk",
          sha256: "a".repeat(64),
          signature: "prev-sig",
          sizeBytes: 5000000,
          minSdkVersion: 23,
          notes: "Previous release APK",
        },
      }),
    );

    const res = await assembleGithubRelease({
      assembledDir,
      workDir: outputDir,
      repo: "fujisheng/GameStudio",
      tag: "ota-0.4.12-r7",
      channel: "stable",
      mode: "web-only",
      version: "0.4.12",
      versionCode: 18,
      gitCommit: "2222222",
      ed25519PrivateKeyPem: privPem,
      ed25519PublicKeyBase64: pubBase64,
      previousMobileManifestPath: prevManifestPath,
    });

    expect(res.hasWebBundle).toBe(true);
    expect(res.hasDesktop).toBe(false);
    const mobileManifest = MobileUpdateManifestSchema.parse(
      JSON.parse(fs.readFileSync(path.join(assembledDir, "mobile-manifest.json"), "utf8")),
    );
    expect(mobileManifest.webBundle?.buildId).toBe("ota99");
    expect(mobileManifest.webBundle?.minNativeVersion).toBe("0.4.12");
    expect(mobileManifest.webBundle?.minServerApiVersion).toBe("0.4.12");
    expect(mobileManifest.androidApk?.versionCode).toBe(18);
    expect(mobileManifest.androidApk?.url).toContain("v0.4.12/GameStudio-android-v0.4.12-b18.apk");
  });

  it("defaults minNativeVersion and minServerApiVersion to release version in full mode instead of stale 0.4.0", async () => {
    const root = createTempDir("gs-gh-version-gates-");
    const assembledDir = path.join(root, "assembled");
    const outputDir = path.join(root, "out");
    fs.mkdirSync(assembledDir, { recursive: true });

    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    const privPem = privateKey.export({ format: "pem", type: "pkcs8" }).toString();
    const spki = publicKey.export({ format: "der", type: "spki" });
    const pubBase64 = spki.subarray(spki.length - 32).toString("base64");

    fs.writeFileSync(
      path.join(assembledDir, "gamestudio-web-0.5.0-b0500.zip"),
      Buffer.from("PK\x03\x04web-ota-0500"),
    );
    fs.writeFileSync(
      path.join(assembledDir, "GameStudio-android-v0.5.0-b27.apk"),
      Buffer.from("PK\x03\x04signed-apk-0500"),
    );
    fs.writeFileSync(
      path.join(assembledDir, "GameStudio_0.5.0_aarch64.app.tar.gz"),
      Buffer.from("fake-mac-0500"),
    );
    fs.writeFileSync(
      path.join(assembledDir, "GameStudio_0.5.0_aarch64.app.tar.gz.sig"),
      "fake-sig",
      "utf8",
    );

    await assembleGithubRelease({
      assembledDir,
      workDir: outputDir,
      repo: "fujisheng/GameStudio",
      tag: "v0.5.0",
      channel: "stable",
      mode: "full",
      version: "0.5.0",
      versionCode: 27,
      gitCommit: "abcdef1",
      ed25519PrivateKeyPem: privPem,
      ed25519PublicKeyBase64: pubBase64,
    });

    const manifest = MobileUpdateManifestSchema.parse(
      JSON.parse(fs.readFileSync(path.join(assembledDir, "mobile-manifest.json"), "utf8")),
    );
    expect(manifest.webBundle?.minNativeVersion).toBe("0.5.0");
    expect(manifest.webBundle?.minServerApiVersion).toBe("0.5.0");
  });

  it("enforces static config contracts across tauri.github.conf.json, release.yml, and ci.yml", () => {
    const tauriGithub = JSON.parse(
      fs.readFileSync(
        path.join(REPO_ROOT, "apps/desktop/src-tauri/tauri.github.conf.json"),
        "utf8",
      ),
    ) as {
      plugins?: {
        updater?: {
          dangerousInsecureTransportProtocol?: boolean;
          endpoints?: string[];
        };
      };
    };
    expect(tauriGithub.plugins?.updater?.dangerousInsecureTransportProtocol).toBe(false);
    expect(tauriGithub.plugins?.updater?.endpoints?.[0]).toBe(
      "https://github.com/fujisheng/GameStudio/releases/latest/download/latest.json",
    );

    const releaseYml = fs.readFileSync(
      path.join(REPO_ROOT, ".github/workflows/release.yml"),
      "utf8",
    );
    expect(releaseYml).toContain("npm run build -w @gamestudio/protocol");
    expect(releaseYml).toContain("npm run build -w @gamestudio/browser-cli");
    expect(releaseYml).toContain("scripts/assemble-github-release.mjs");
    expect(releaseYml).toContain("MIN_NATIVE_VERSION");
    expect(releaseYml).toContain("MIN_SERVER_API_VERSION");
    expect(releaseYml).toContain("tag_name:");
    expect(releaseYml).toContain("release_mode:");
    expect(releaseYml).toContain("aarch64-apple-darwin");
    expect(releaseYml).toContain("x86_64-apple-darwin");
    expect(releaseYml).toContain("x86_64-pc-windows-msvc");
    expect(releaseYml).toContain("-PgsAbiSplits=true");
    expect(releaseYml).toContain("desktop:electron:install");
    expect(releaseYml).toContain("apps/desktop-electron/scripts/package-mac.mjs");
    expect(releaseYml).toContain("apps/desktop-electron/scripts/package-win.mjs");
    expect(releaseYml).not.toContain("npx tauri build");
    expect(releaseYml).not.toContain("GameStudio/GameStudio");

    const ciYmlPath = path.join(REPO_ROOT, ".github/workflows/ci.yml");
    expect(fs.existsSync(ciYmlPath)).toBe(true);
    const ciYml = fs.readFileSync(ciYmlPath, "utf8");
    expect(ciYml).toContain("node scripts/check-migrations.mjs");
    expect(ciYml).toContain("node scripts/sync-versions.mjs --check");
    expect(ciYml).toContain("npm run build -w @gamestudio/desktop-electron");
    expect(ciYml).toContain("npm run desktop:electron:build");
    expect(ciYml).toContain("npm test");
  });
});
