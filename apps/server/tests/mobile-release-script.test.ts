import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  computeFileSha256,
  detectMountedNasVolumes,
  parseCliArgs,
  publishMobileRelease,
} from "../../../scripts/publish-mobile-release.mjs";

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

describe("Parameterized mobile release & NAS publish script", () => {
  it("detects mounted network NAS volumes without guessing local APFS disks", () => {
    const localOnly = [
      "/dev/disk3s1s1 on / (apfs, sealed, local, read-only, journaled)",
      "/dev/disk5s1 on /Volumes/FData (apfs, local, nodev, nosuid, journaled)",
    ].join("\n");
    expect(detectMountedNasVolumes(localOnly)).toEqual([]);

    const withSmbNas = [
      "/dev/disk5s1 on /Volumes/FData (apfs, local, nodev, nosuid, journaled)",
      "//producer@nas.local/Share on /Volumes/ProducerNAS (smbfs, nodev, nosuid, mounted by producer)",
      "192.168.1.99:/exports/apps on /Volumes/StudioNFS (nfs, nodev, nosuid)",
    ].join("\n");
    expect(detectMountedNasVolumes(withSmbNas)).toEqual([
      { mountPoint: "/Volumes/ProducerNAS", fsType: "smbfs" },
      { mountPoint: "/Volumes/StudioNFS", fsType: "nfs" },
    ]);
  });

  it("parses parameterized CLI flags and env vars without hardcoded NAS paths", () => {
    const parsed = parseCliArgs(
      [
        "--source",
        "/custom/app.apk",
        "--archive-dir",
        "/custom/archive",
        "--nas-dir",
        "/custom/nas",
        "--version",
        "0.2.0",
      ],
      {},
    );
    expect(parsed.source).toBe("/custom/app.apk");
    expect(parsed.archiveDir).toBe("/custom/archive");
    expect(parsed.nasDir).toBe("/custom/nas");
    expect(parsed.version).toBe("0.2.0");

    const fromEnv = parseCliArgs([], {
      MOBILE_NAS_TARGET_DIR: "/env/nas",
    });
    expect(fromEnv.nasDir).toBe("/env/nas");

    const defaultNoNas = parseCliArgs([], {});
    expect(defaultNoNas.nasDir).toBeNull();
    expect(defaultNoNas.source.replace(/\\/g, "/")).toMatch(
      /apps\/mobile\/android\/app\/build\/outputs\/apk\/direct\/debug\/app-direct-debug\.apk$/,
    );
  });

  it("archives APK with manifest, SHA256SUMS, install guide, and publishes + verifies byte-for-byte on NAS target dir", () => {
    const root = createTempDir("gs-mobile-release-test-");
    const fakeApk = path.join(root, "app-debug.apk");
    const archiveDir = path.join(root, "artifacts/releases/mobile");
    const latestPointerPath = path.join(root, "artifacts/releases/GameStudio-android-debug.apk");
    const mockNasDir = path.join(root, "mock-nas");
    fs.mkdirSync(mockNasDir, { recursive: true });
    fs.writeFileSync(fakeApk, Buffer.from("PK\x03\x04fake-android-apk-payload-2026"));

    const expectedSha = computeFileSha256(fakeApk);
    const result = publishMobileRelease({
      source: fakeApk,
      archiveDir,
      latestArchivePath: latestPointerPath,
      nasDir: mockNasDir,
      version: "0.1.0",
      gitCommit: "abc1234",
      now: new Date("2026-12-10T01:00:00Z"),
    });

    expect(result.sha256).toBe(expectedSha);
    expect(result.nasPublished).toBe(true);
    expect(fs.existsSync(result.archiveArtifactFile)).toBe(true);
    expect(fs.existsSync(result.archiveManifestFile)).toBe(true);
    expect(fs.existsSync(path.join(result.archiveReleaseDir, "INSTALL-README.md"))).toBe(true);
    expect(fs.existsSync(path.join(result.archiveReleaseDir, "SHA256SUMS.txt"))).toBe(true);
    expect(fs.existsSync(latestPointerPath)).toBe(true);
    expect(computeFileSha256(latestPointerPath)).toBe(expectedSha);

    // NAS target directory received verified APK + manifest + install guide + latest copy
    expect(result.nasArtifactFile).toBeTruthy();
    expect(computeFileSha256(result.nasArtifactFile!)).toBe(expectedSha);
    const nasLatest = path.join(mockNasDir, "GameStudio-Mobile", "GameStudio-android-latest.apk");
    expect(fs.existsSync(nasLatest)).toBe(true);
    expect(computeFileSha256(nasLatest)).toBe(expectedSha);

    const manifest = JSON.parse(
      fs.readFileSync(result.archiveManifestFile, "utf8"),
    ) as { sha256: string; nasPublished: boolean; version: string; versionCode: number | null };
    expect(manifest.sha256).toBe(expectedSha);
    expect(manifest.nasPublished).toBe(true);
    expect(manifest.version).toBe("0.1.0");
    expect(manifest.versionCode).toBeNull();
  });

  it("embeds versionCode into versionTag, writes top-level versioned NAS APK, and records versionCode in manifest", () => {
    const root = createTempDir("gs-mobile-release-versioned-");
    const fakeApk = path.join(root, "app-debug.apk");
    const archiveDir = path.join(root, "artifacts/releases/mobile");
    const latestPointerPath = path.join(root, "artifacts/releases/GameStudio-android-debug.apk");
    const mockNasDir = path.join(root, "mock-nas");
    fs.mkdirSync(mockNasDir, { recursive: true });
    fs.writeFileSync(fakeApk, Buffer.from("PK\x03\x04versioned-apk-payload-0.2.0-b2"));

    const expectedSha = computeFileSha256(fakeApk);
    const result = publishMobileRelease({
      source: fakeApk,
      archiveDir,
      latestArchivePath: latestPointerPath,
      nasDir: mockNasDir,
      version: "0.2.0",
      versionCode: 2,
      gitCommit: "4e31d9f",
      now: new Date("2026-12-10T18:20:00Z"),
    });

    expect(result.version).toBe("0.2.0");
    expect(result.versionCode).toBe(2);
    expect(result.versionTag).toBe("v0.2.0-b2-20261210-182000Z");
    expect(result.artifactFileName).toBe("GameStudio-android-v0.2.0-b2-20261210-182000Z.apk");
    expect(result.nasVersionedFile).toBe(
      path.join(mockNasDir, "GameStudio-Mobile", "GameStudio-android-v0.2.0-b2.apk"),
    );
    expect(fs.existsSync(result.nasVersionedFile!)).toBe(true);
    expect(computeFileSha256(result.nasVersionedFile!)).toBe(expectedSha);

    const manifest = JSON.parse(
      fs.readFileSync(result.archiveManifestFile, "utf8"),
    ) as { version: string; versionCode: number; versionTag: string; nasVersionedFile: string };
    expect(manifest.version).toBe("0.2.0");
    expect(manifest.versionCode).toBe(2);
    expect(manifest.versionTag).toBe("v0.2.0-b2-20261210-182000Z");
    expect(manifest.nasVersionedFile).toBe(result.nasVersionedFile);

    const readme = fs.readFileSync(path.join(result.archiveReleaseDir, "INSTALL-README.md"), "utf8");
    expect(readme).toContain("0.2.0");
    expect(readme).toContain("versionCode");
    expect(readme).toContain("GameStudio-android-v0.2.0-b2.apk");
  });

  it("keeps apps/mobile/package.json and Android build.gradle synchronized with monotonic versionCode >= 2", () => {
    const repoRoot = path.resolve(__dirname, "../../..");
    const pkg = JSON.parse(
      fs.readFileSync(path.join(repoRoot, "apps/mobile/package.json"), "utf8"),
    ) as { version?: string; androidVersionCode?: number };
    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(pkg.version).not.toBe("0.1.0");
    expect(typeof pkg.androidVersionCode).toBe("number");
    expect(Number.isInteger(pkg.androidVersionCode)).toBe(true);
    expect(pkg.androidVersionCode!).toBeGreaterThanOrEqual(2);

    const gradle = fs.readFileSync(
      path.join(repoRoot, "apps/mobile/android/app/build.gradle"),
      "utf8",
    );
    expect(gradle).toContain("package.json");
    expect(gradle).toContain("androidVersionCode");
    expect(gradle).not.toMatch(/^\s*versionCode\s+1\s*$/m);
    expect(gradle).not.toMatch(/^\s*versionName\s+"1\.0"\s*$/m);

    const parsedDefaults = parseCliArgs([], {});
    expect(parsedDefaults.version).toBe(pkg.version);
    expect(parsedDefaults.versionCode).toBe(pkg.androidVersionCode);
  });

  it("refuses to write when supplied NAS target directory does not exist", () => {
    const root = createTempDir("gs-mobile-release-missing-nas-");
    const fakeApk = path.join(root, "app-debug.apk");
    fs.writeFileSync(fakeApk, Buffer.from("PK\x03\x04fake"));

    expect(() =>
      publishMobileRelease({
        source: fakeApk,
        archiveDir: path.join(root, "archive"),
        nasDir: path.join(root, "non-existent-nas-mount"),
        version: "0.1.0",
      }),
    ).toThrow(/不存在|not exist/i);
  });
});
