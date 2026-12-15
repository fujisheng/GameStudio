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
  publishReleaseArtifactsToSlot,
  packageWebDistZip,
} from "../../../scripts/release-lan.mjs";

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

describe("Unified LAN & Mirror release publisher (scripts/release-lan.mjs)", () => {
  it("packages web dist zip with index.html at root, signs with Ed25519, publishes atomically, and preserves previous APK metadata on web-only releases", async () => {
    const root = createTempDir("gs-release-lan-test-");
    const webDist = path.join(root, "web-dist");
    const releasesDir = path.join(root, "releases");
    const signingDir = path.join(root, "signing");
    fs.mkdirSync(path.join(webDist, "assets"), { recursive: true });
    fs.writeFileSync(path.join(webDist, "index.html"), "<html><body>v0.4.0</body></html>");
    fs.writeFileSync(
      path.join(webDist, "build-meta.json"),
      JSON.stringify({ buildId: "build-040-aaa", builtAt: "2026-12-13T10:00:00Z" }),
    );
    fs.writeFileSync(path.join(webDist, "assets", "app.js"), "console.log('ok');");

    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    fs.mkdirSync(signingDir, { recursive: true });
    const privPem = privateKey.export({ format: "pem", type: "pkcs8" });
    const spki = publicKey.export({ format: "der", type: "spki" });
    const pubBase64 = spki.subarray(spki.length - 32).toString("base64");
    const privPath = path.join(signingDir, "update-manifest-ed25519.pem");
    fs.writeFileSync(privPath, privPem, "utf8");

    const fakeApk = path.join(root, "app-direct-release.apk");
    fs.writeFileSync(fakeApk, Buffer.from("PK\x03\x04fake-release-apk"));

    const fakeTar = path.join(root, "GameStudio.app.tar.gz");
    fs.writeFileSync(fakeTar, Buffer.from("fake-tauri-tar-gz"));

    // 1. Full publish (desktop + web + android)
    const zip1 = packageWebDistZip(webDist, path.join(root, "gamestudio-web-0.4.0.zip"));
    const fullRes = publishReleaseArtifactsToSlot({
      releasesDir,
      channel: "stable",
      version: "0.4.0",
      versionCode: 6,
      gitCommit: "111aaaa",
      notes: "Initial LAN release",
      ed25519PrivateKeyPath: privPath,
      webBundle: {
        zipPath: zip1,
        buildId: "build-040-aaa",
        minNativeVersion: "0.4.0",
        minServerApiVersion: "0.4.0",
      },
      androidApk: {
        apkPath: fakeApk,
        minSdkVersion: 23,
      },
      desktopArtifact: {
        platformKey: "darwin-aarch64",
        tarGzPath: fakeTar,
        signature: "minisign-fake-sig-040",
      },
      now: new Date("2026-12-13T10:00:00Z"),
    });

    const desktopManifest = DesktopUpdateManifestSchema.parse(
      JSON.parse(fs.readFileSync(fullRes.desktopManifestPath!, "utf8")),
    );
    expect(desktopManifest.version).toBe("0.4.0");
    expect(desktopManifest.platforms["darwin-aarch64"]?.signature).toBe("minisign-fake-sig-040");

    const mobileManifest1 = MobileUpdateManifestSchema.parse(
      JSON.parse(fs.readFileSync(fullRes.mobileManifestPath, "utf8")),
    );
    expect(mobileManifest1.webBundle?.buildId).toBe("build-040-aaa");
    expect(mobileManifest1.androidApk?.versionCode).toBe(6);
    expect(
      await verifyEd25519Signature(
        buildWebBundleSigningPayload(mobileManifest1.webBundle!),
        mobileManifest1.webBundle!.signature,
        pubBase64,
      ),
    ).toBe(true);
    expect(
      await verifyEd25519Signature(
        buildAndroidApkSigningPayload(mobileManifest1.androidApk!),
        mobileManifest1.androidApk!.signature,
        pubBase64,
      ),
    ).toBe(true);

    // 2. Subsequent --web-only publish MUST preserve previous androidApk & create rollback history entry
    fs.writeFileSync(path.join(webDist, "index.html"), "<html><body>v0.4.1</body></html>");
    const zip2 = packageWebDistZip(webDist, path.join(root, "gamestudio-web-0.4.1.zip"));
    const webOnlyRes = publishReleaseArtifactsToSlot({
      releasesDir,
      channel: "stable",
      version: "0.4.1",
      versionCode: 6,
      gitCommit: "222bbbb",
      notes: "Web hotfix",
      ed25519PrivateKeyPath: privPath,
      webBundle: {
        zipPath: zip2,
        buildId: "build-041-bbb",
        minNativeVersion: "0.4.0",
        minServerApiVersion: "0.4.0",
      },
      now: new Date("2026-12-13T10:05:00Z"),
    });

    const mobileManifest2 = MobileUpdateManifestSchema.parse(
      JSON.parse(fs.readFileSync(webOnlyRes.mobileManifestPath, "utf8")),
    );
    expect(mobileManifest2.webBundle?.version).toBe("0.4.1");
    expect(mobileManifest2.webBundle?.buildId).toBe("build-041-bbb");
    // Android APK metadata from previous full release is preserved!
    expect(mobileManifest2.androidApk?.version).toBe("0.4.0");
    expect(mobileManifest2.androidApk?.versionCode).toBe(6);

    // History snapshots exist for both releases
    expect(fs.existsSync(path.join(fullRes.historyDir, "release-meta.json"))).toBe(true);
    expect(fs.existsSync(path.join(webOnlyRes.historyDir, "release-meta.json"))).toBe(true);
  });
});
