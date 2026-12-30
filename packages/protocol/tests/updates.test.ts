import crypto from "node:crypto";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DesktopUpdateManifestSchema,
  MobileUpdateManifestSchema,
  UPDATE_MANIFEST_PUBLIC_KEY_B64,
  UpdateChannelSchema,
  buildAndroidApkSigningPayload,
  buildWebBundleSigningPayload,
  compareSemver,
  evaluateMobileUpdatePlan,
  isAllowedUpdateEndpointUrl,
  isSemverGreater,
  isSemverGte,
  selectAndroidApkForAbis,
  verifyEd25519Signature,
} from "../src/index.js";

describe("@gamestudio/protocol update distribution schemas & logic", () => {
  it("compares SemVer strings accurately including prerelease and v-prefix", () => {
    expect(compareSemver("0.4.0", "0.3.2")).toBe(1);
    expect(compareSemver("v0.4.0", "0.4.0")).toBe(0);
    expect(compareSemver("0.3.9", "0.3.10")).toBe(-1);
    expect(compareSemver("0.4.0", "0.4.0-rc.1")).toBe(1);
    expect(compareSemver("0.4.0-rc.1", "0.4.0-rc.2")).toBe(-1);
    expect(isSemverGreater("0.4.0", "0.3.2")).toBe(true);
    expect(isSemverGreater("0.3.2", "0.3.2")).toBe(false);
    expect(isSemverGte("0.4.0", "0.4.0")).toBe(true);
    expect(isSemverGte("0.3.9", "0.4.0")).toBe(false);
  });

  it("validates Tauri latest.json and mobile-manifest.json schemas", () => {
    expect(UpdateChannelSchema.parse("stable")).toBe("stable");
    expect(UpdateChannelSchema.parse("lan-dev")).toBe("lan-dev");

    const desktop = DesktopUpdateManifestSchema.parse({
      version: "0.4.0",
      notes: "LAN + GitHub auto-update",
      pub_date: "2026-12-15T10:00:00Z",
      platforms: {
        "darwin-aarch64": {
          signature: "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWdu",
          url: "http://192.168.1.10:3900/api/updates/artifacts/stable/GameStudio_0.4.0_aarch64.app.tar.gz",
        },
      },
    });
    expect(desktop.version).toBe("0.4.0");

    const sha = "a".repeat(64);
    const mobile = MobileUpdateManifestSchema.parse({
      schemaVersion: 1,
      channel: "stable",
      publishedAt: "2026-12-15T10:00:00Z",
      gitCommit: "a1b2c3d",
      webBundle: {
        version: "0.4.1",
        buildId: "mxyz12ab-9k4p2q",
        url: "http://192.168.1.10:3900/api/updates/artifacts/stable/gamestudio-web-0.4.1.zip",
        sha256: sha,
        signature: "ZmFrZS1zaWduYXR1cmU=",
        sizeBytes: 1624800,
        minNativeVersion: "0.4.0",
        minServerApiVersion: "0.4.0",
      },
      androidApk: {
        version: "0.4.0",
        versionCode: 6,
        url: "http://192.168.1.10:3900/api/updates/artifacts/stable/GameStudio-android-v0.4.0-b6.apk",
        sha256: sha,
        signature: "ZmFrZS1hcGstc2ln",
        sizeBytes: 4720000,
        minSdkVersion: 23,
        notes: "Includes AppUpdaterPlugin and long-term Release signing",
      },
      ios: {
        minVersion: "0.4.0",
        testflightUrl: "",
      },
    });
    expect(mobile.webBundle?.sha256).toBe(sha);
    expect(mobile.androidApk?.versionCode).toBe(6);

    // Rejects malformed SHA-256
    expect(() =>
      MobileUpdateManifestSchema.parse({
        schemaVersion: 1,
        channel: "stable",
        publishedAt: "2026-12-15T10:00:00Z",
        gitCommit: "a1b2c3d",
        webBundle: {
          version: "0.4.1",
          buildId: "b1",
          url: "http://192.168.1.10:3900/a.zip",
          sha256: "not-a-sha",
          signature: "sig",
          sizeBytes: 10,
          minNativeVersion: "0.4.0",
          minServerApiVersion: "0.4.0",
        },
      }),
    ).toThrow();
  });

  it("enforces LAN-only HTTP vs strict HTTPS for public mirror and GitHub endpoints", () => {
    expect(isAllowedUpdateEndpointUrl("http://192.168.1.8:3900/api/updates/mobile/manifest.json", "lan")).toBe(true);
    expect(isAllowedUpdateEndpointUrl("http://127.0.0.1:3900/api/updates/mobile/manifest.json", "lan")).toBe(true);
    expect(isAllowedUpdateEndpointUrl("http://10.0.0.2:3900/api/updates/desktop/latest.json", "lan")).toBe(true);
    expect(isAllowedUpdateEndpointUrl("http://example.com/api/updates/latest.json", "lan")).toBe(false);

    expect(isAllowedUpdateEndpointUrl("https://updates.example.com/stable/latest.json", "mirror")).toBe(true);
    expect(isAllowedUpdateEndpointUrl("http://updates.example.com/stable/latest.json", "mirror")).toBe(false);
    expect(isAllowedUpdateEndpointUrl("https://github.com/owner/repo/releases/latest/download/latest.json", "github")).toBe(true);
    expect(isAllowedUpdateEndpointUrl("http://github.com/owner/repo/releases/latest/download/latest.json", "github")).toBe(false);
    expect(isAllowedUpdateEndpointUrl("https://user:pass@updates.example.com/latest.json", "mirror")).toBe(false);
  });

  it("enforces three-way compatibility gate: blocks L1 Web OTA when native shell < minNativeVersion and routes to L2 APK", () => {
    const sha = "b".repeat(64);
    const manifest = MobileUpdateManifestSchema.parse({
      schemaVersion: 1,
      channel: "stable",
      publishedAt: "2026-12-15T10:00:00Z",
      gitCommit: "abc1234",
      webBundle: {
        version: "0.4.2",
        buildId: "build-new",
        url: "http://192.168.1.8:3900/api/updates/artifacts/stable/web.zip",
        sha256: sha,
        signature: "sig",
        sizeBytes: 1500000,
        minNativeVersion: "0.4.0",
        minServerApiVersion: "0.4.0",
      },
      androidApk: {
        version: "0.4.0",
        versionCode: 6,
        url: "http://192.168.1.8:3900/api/updates/artifacts/stable/app.apk",
        sha256: sha,
        signature: "sig",
        sizeBytes: 4700000,
        minSdkVersion: 23,
        notes: "Native shell required",
      },
      ios: {
        minVersion: "0.4.0",
        testflightUrl: "",
      },
    });

    // Old native shell 0.3.2 < minNativeVersion 0.4.0 -> MUST block Web OTA and require APK
    const blockedAndroid = evaluateMobileUpdatePlan({
      manifest,
      platform: "android",
      installedNativeVersion: "0.3.2",
      installedVersionCode: 5,
      currentWebBuildId: "build-old",
      currentWebVersion: "0.3.2",
      serverVersion: "0.4.0",
      blacklistedVersions: [],
    });
    expect(blockedAndroid.action).toBe("native_apk_required");
    expect(blockedAndroid.androidApk?.versionCode).toBe(6);

    // Compatible native shell 0.4.0 + compatible server 0.4.0 -> L1 Web OTA allowed
    const webOta = evaluateMobileUpdatePlan({
      manifest,
      platform: "android",
      installedNativeVersion: "0.4.0",
      installedVersionCode: 6,
      currentWebBuildId: "build-old",
      currentWebVersion: "0.4.0",
      serverVersion: "0.4.0",
      blacklistedVersions: [],
    });
    expect(webOta.action).toBe("web_ota");
    expect(webOta.webBundle?.buildId).toBe("build-new");

    // Server version too old -> blocks blind Web OTA hot-switch
    const serverOld = evaluateMobileUpdatePlan({
      manifest,
      platform: "android",
      installedNativeVersion: "0.4.0",
      installedVersionCode: 6,
      currentWebBuildId: "build-old",
      currentWebVersion: "0.4.0",
      serverVersion: "0.3.2",
      blacklistedVersions: [],
    });
    expect(serverOld.action).toBe("server_upgrade_required");

    // Blacklisted bad version -> refuses to re-apply
    const blacklisted = evaluateMobileUpdatePlan({
      manifest,
      platform: "android",
      installedNativeVersion: "0.4.0",
      installedVersionCode: 6,
      currentWebBuildId: "build-old",
      currentWebVersion: "0.4.0",
      serverVersion: "0.4.0",
      blacklistedVersions: ["0.4.2"],
    });
    expect(blacklisted.action).toBe("blocked_blacklisted");

    // Already on latest buildId & versionCode -> up_to_date
    const upToDate = evaluateMobileUpdatePlan({
      manifest,
      platform: "android",
      installedNativeVersion: "0.4.0",
      installedVersionCode: 6,
      currentWebBuildId: "build-new",
      currentWebVersion: "0.4.2",
      serverVersion: "0.4.0",
      blacklistedVersions: [],
    });
    expect(upToDate.action).toBe("up_to_date");

    // Already applied L1 Web OTA (buildId matches), while native APK shell is older (0.4.0 b6 < 0.4.5 b11):
    // MUST NOT loop web_ota even when currentWebVersion falls back to native shell version; should offer native_apk_available
    const manifestWithNewerApk = MobileUpdateManifestSchema.parse({
      ...manifest,
      webBundle: {
        ...manifest.webBundle!,
        version: "0.4.5",
        buildId: "build-045",
        minNativeVersion: "0.4.2",
        minServerApiVersion: "0.4.0",
      },
      androidApk: {
        ...manifest.androidApk!,
        version: "0.4.5",
        versionCode: 11,
      },
    });
    const postOtaWithNewerApk = evaluateMobileUpdatePlan({
      manifest: manifestWithNewerApk,
      platform: "android",
      installedNativeVersion: "0.4.4",
      installedVersionCode: 10,
      currentWebBuildId: "build-045",
      currentWebVersion: "0.4.4",
      serverVersion: "0.4.4",
      blacklistedVersions: [],
    });
    expect(postOtaWithNewerApk.action).toBe("native_apk_available");
    expect(postOtaWithNewerApk.androidApk?.versionCode).toBe(11);

    // Already applied L1 Web OTA (buildId matches) and no newer native APK -> up_to_date (never loops web_ota)
    const postOtaNoNewerApk = evaluateMobileUpdatePlan({
      manifest,
      platform: "android",
      installedNativeVersion: "0.4.0",
      installedVersionCode: 6,
      currentWebBuildId: "build-new",
      currentWebVersion: "0.4.0",
      serverVersion: "0.4.0",
      blacklistedVersions: [],
    });
    expect(postOtaNoNewerApk.action).toBe("up_to_date");

    // Stale LAN manifest with OLDER SemVer (0.4.2 < currentWebVersion 0.4.15) MUST NOT downgrade
    // even though buildId differs!
    const staleLanNoDowngrade = evaluateMobileUpdatePlan({
      manifest,
      platform: "android",
      installedNativeVersion: "0.4.0",
      installedVersionCode: 6,
      currentWebBuildId: "build-0415-latest",
      currentWebVersion: "0.4.15",
      serverVersion: "0.4.15",
      blacklistedVersions: [],
    });
    expect(staleLanNoDowngrade.action).toBe("up_to_date");

    // Same SemVer (0.4.2 === 0.4.2) with a different buildId (web-only hotfix) still allows web_ota
    const sameSemverHotfix = evaluateMobileUpdatePlan({
      manifest,
      platform: "android",
      installedNativeVersion: "0.4.0",
      installedVersionCode: 6,
      currentWebBuildId: "build-042-old",
      currentWebVersion: "0.4.2",
      serverVersion: "0.4.2",
      blacklistedVersions: [],
    });
    expect(sameSemverHotfix.action).toBe("web_ota");
  });

  it("verifies real Ed25519 signatures for webBundle and androidApk payloads and rejects tampered payloads", async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    const rawPubSpki = publicKey.export({ format: "der", type: "spki" });
    // Raw 32-byte Ed25519 public key is the last 32 bytes of SPKI DER
    const rawPub32 = rawPubSpki.subarray(rawPubSpki.length - 32);
    const pubBase64 = rawPub32.toString("base64");

    const webPayload = buildWebBundleSigningPayload({
      version: "0.4.1",
      buildId: "mxyz-1234",
      sha256: "c".repeat(64),
      sizeBytes: 123456,
      minNativeVersion: "0.4.0",
      minServerApiVersion: "0.4.0",
    });
    const webSig = crypto.sign(null, Buffer.from(webPayload, "utf8"), privateKey).toString("base64");

    expect(await verifyEd25519Signature(webPayload, webSig, pubBase64)).toBe(true);
    expect(await verifyEd25519Signature(`${webPayload}-tampered`, webSig, pubBase64)).toBe(false);

    const apkPayload = buildAndroidApkSigningPayload({
      version: "0.4.0",
      versionCode: 6,
      sha256: "d".repeat(64),
      sizeBytes: 4700000,
      minSdkVersion: 23,
    });
    const apkSig = crypto.sign(null, Buffer.from(apkPayload, "utf8"), privateKey).toString("base64");
    expect(await verifyEd25519Signature(apkPayload, apkSig, pubBase64)).toBe(true);
    expect(await verifyEd25519Signature(apkPayload, webSig, pubBase64)).toBe(false);
  });

  it("supports backwards-compatible androidApk.abis variants and selects best ABI with universal fallback", async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    const rawPubSpki = publicKey.export({ format: "der", type: "spki" });
    const pubBase64 = rawPubSpki.subarray(rawPubSpki.length - 32).toString("base64");

    const universalSha = "1".repeat(64);
    const arm64Sha = "2".repeat(64);
    const x86Sha = "3".repeat(64);
    const signApk = (sha256: string, sizeBytes: number) =>
      crypto
        .sign(
          null,
          Buffer.from(
            buildAndroidApkSigningPayload({
              version: "0.9.3",
              versionCode: 42,
              sha256,
              sizeBytes,
              minSdkVersion: 23,
            }),
            "utf8",
          ),
          privateKey,
        )
        .toString("base64");

    const manifest = MobileUpdateManifestSchema.parse({
      schemaVersion: 1,
      channel: "stable",
      publishedAt: "2026-12-30T10:00:00Z",
      gitCommit: "abcdef1",
      androidApk: {
        version: "0.9.3",
        versionCode: 42,
        url: "https://github.com/fujisheng/GameStudio/releases/download/v0.9.3/GameStudio-android-v0.9.3-b42.apk",
        sha256: universalSha,
        signature: signApk(universalSha, 9189566),
        sizeBytes: 9189566,
        minSdkVersion: 23,
        notes: "ABI test",
        abis: {
          "arm64-v8a": {
            url: "https://github.com/fujisheng/GameStudio/releases/download/v0.9.3/GameStudio-android-v0.9.3-b42-arm64-v8a.apk",
            sha256: arm64Sha,
            signature: signApk(arm64Sha, 6100000),
            sizeBytes: 6100000,
          },
          x86_64: {
            url: "https://github.com/fujisheng/GameStudio/releases/download/v0.9.3/GameStudio-android-v0.9.3-b42-x86_64.apk",
            sha256: x86Sha,
            signature: signApk(x86Sha, 6500000),
            sizeBytes: 6500000,
          },
        },
      },
    });

    const arm64Choice = selectAndroidApkForAbis(manifest.androidApk!, ["arm64-v8a", "armeabi-v7a"]);
    expect(arm64Choice.abi).toBe("arm64-v8a");
    expect(arm64Choice.sha256).toBe(arm64Sha);
    expect(
      await verifyEd25519Signature(
        buildAndroidApkSigningPayload(arm64Choice),
        arm64Choice.signature,
        pubBase64,
      ),
    ).toBe(true);

    const x86Choice = selectAndroidApkForAbis(manifest.androidApk!, ["x86_64"]);
    expect(x86Choice.abi).toBe("x86_64");
    expect(x86Choice.sha256).toBe(x86Sha);

    const fallbackChoice = selectAndroidApkForAbis(manifest.androidApk!, ["armeabi-v7a"]);
    expect(fallbackChoice.abi).toBe("universal");
    expect(fallbackChoice.sha256).toBe(universalSha);

    const emptyChoice = selectAndroidApkForAbis(manifest.androidApk!, null);
    expect(emptyChoice.abi).toBe("universal");
  });

  it("parses and verifies real v0.9.3 mobile-manifest.json fixture when present (read-only)", async () => {
    const manifestPath =
      "/Volumes/FData/MacStorage/Temporary/gamestudio/auto-update-audit/v0.9.3/mobile-manifest.json";
    if (!fs.existsSync(manifestPath)) return;
    const raw = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as unknown;
    const manifest = MobileUpdateManifestSchema.parse(raw);
    expect(manifest.webBundle).toBeTruthy();
    expect(manifest.androidApk).toBeTruthy();
    expect(
      await verifyEd25519Signature(
        buildWebBundleSigningPayload(manifest.webBundle!),
        manifest.webBundle!.signature,
        UPDATE_MANIFEST_PUBLIC_KEY_B64,
      ),
    ).toBe(true);
    expect(
      await verifyEd25519Signature(
        buildAndroidApkSigningPayload(manifest.androidApk!),
        manifest.androidApk!.signature,
        UPDATE_MANIFEST_PUBLIC_KEY_B64,
      ),
    ).toBe(true);
    expect(selectAndroidApkForAbis(manifest.androidApk!, ["arm64-v8a"]).abi).toBe("universal");
  });
});
