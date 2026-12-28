import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  inspectRepoVersions,
  syncRepoVersions,
} from "../../../scripts/sync-versions.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

describe("sync-versions lockfile sync, release.yml native macOS matrix, and desktop Rust contracts (TDD)", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
  });

  function makeRepoWithLockfiles(): string {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const root = fs.mkdtempSync(path.join(TEMP_BASE, "gs-sync-lock-"));
    cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }));

    const write = (rel: string, content: string) => {
      const full = path.join(root, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content, "utf8");
    };

    write("package.json", JSON.stringify({ name: "gamestudio", version: "0.4.18" }, null, 2));
    write("apps/server/package.json", JSON.stringify({ name: "@gamestudio/server", version: "0.4.18" }, null, 2));
    write("apps/web/package.json", JSON.stringify({ name: "@gamestudio/web", version: "0.4.18" }, null, 2));
    write("apps/desktop/package.json", JSON.stringify({ name: "@gamestudio/desktop", version: "0.4.18" }, null, 2));
    write("apps/desktop-electron/package.json", JSON.stringify({ name: "@gamestudio/desktop-electron", version: "0.4.11" }, null, 2));
    write("packages/browser-cli/package.json", JSON.stringify({ name: "@gamestudio/browser-cli", version: "0.4.20" }, null, 2));
    write(
      "apps/desktop/src-tauri/tauri.conf.json",
      JSON.stringify({ productName: "GameStudio", version: "0.4.18" }, null, 2),
    );
    write(
      "apps/desktop/src-tauri/Cargo.toml",
      '[package]\nname = "gamestudio-desktop"\nversion = "0.4.18"\nedition = "2021"\n',
    );
    write(
      "apps/desktop/src-tauri/Cargo.lock",
      [
        "[[package]]",
        'name = "other-crate"',
        'version = "1.0.0"',
        "",
        "[[package]]",
        'name = "gamestudio-desktop"',
        'version = "0.4.11"',
        'dependencies = ["tauri"]',
        "",
      ].join("\n"),
    );
    write(
      "package-lock.json",
      JSON.stringify(
        {
          name: "gamestudio",
          version: "0.4.11",
          lockfileVersion: 3,
          packages: {
            "": { name: "gamestudio", version: "0.4.11" },
            "apps/server": { name: "@gamestudio/server", version: "0.4.11" },
            "apps/web": { name: "@gamestudio/web", version: "0.4.11" },
            "apps/desktop": { name: "@gamestudio/desktop", version: "0.4.11" },
            "apps/desktop-electron": { name: "@gamestudio/desktop-electron", version: "0.4.11" },
            "apps/mobile": { name: "@gamestudio/mobile", version: "0.4.11" },
            "packages/browser-cli": { name: "@gamestudio/browser-cli", version: "0.4.20" },
          },
        },
        null,
        2,
      ),
    );
    write(
      "apps/mobile/package.json",
      JSON.stringify({ name: "@gamestudio/mobile", version: "0.4.18", androidVersionCode: 24 }, null, 2),
    );
    write(
      "apps/mobile/ios/App/App.xcodeproj/project.pbxproj",
      [
        "\t\t\t\tCURRENT_PROJECT_VERSION = 24;",
        "\t\t\t\tMARKETING_VERSION = 0.4.18;",
      ].join("\n"),
    );
    return root;
  }

  it("1. detects Cargo.lock and package-lock.json version drift and syncs them cleanly", () => {
    const repo = makeRepoWithLockfiles();
    const before = inspectRepoVersions(repo);
    expect(before.inSync).toBe(false);
    expect(before.versions.desktopCargoLock).toBe("0.4.11");
    expect(before.versions.desktopElectronPackage).toBe("0.4.11");
    expect(before.versions.browserCliPackage).toBe("0.4.20");
    expect(before.versions.packageLockRoot).toBe("0.4.11");

    const synced = syncRepoVersions({
      repoRoot: repo,
      version: "0.4.19",
      buildNumber: 25,
    });
    expect(synced.after.inSync).toBe(true);
    expect(synced.after.versions.desktopCargoLock).toBe("0.4.19");
    expect(synced.after.versions.desktopElectronPackage).toBe("0.4.19");
    expect(synced.after.versions.browserCliPackage).toBe("0.4.19");
    expect(synced.after.versions.packageLockRoot).toBe("0.4.19");

    const cargoLock = fs.readFileSync(
      path.join(repo, "apps/desktop/src-tauri/Cargo.lock"),
      "utf8",
    );
    expect(cargoLock).toContain('name = "other-crate"\nversion = "1.0.0"');
    expect(cargoLock).toContain('name = "gamestudio-desktop"\nversion = "0.4.19"');

    const pkgLock = JSON.parse(
      fs.readFileSync(path.join(repo, "package-lock.json"), "utf8"),
    ) as { version: string; packages: Record<string, { version?: string }> };
    expect(pkgLock.version).toBe("0.4.19");
    expect(pkgLock.packages[""]?.version).toBe("0.4.19");
    expect(pkgLock.packages["apps/server"]?.version).toBe("0.4.19");
    expect(pkgLock.packages["apps/web"]?.version).toBe("0.4.19");
    expect(pkgLock.packages["apps/desktop"]?.version).toBe("0.4.19");
    expect(pkgLock.packages["apps/desktop-electron"]?.version).toBe("0.4.19");
    expect(pkgLock.packages["apps/mobile"]?.version).toBe("0.4.19");
    expect(pkgLock.packages["packages/browser-cli"]?.version).toBe("0.4.19");
  });

  it("2. release.yml builds macOS aarch64 and x64 on native runners so Apple Silicon server-runtime is never empty", () => {
    const releaseYml = fs.readFileSync(
      path.join(REPO_ROOT, ".github/workflows/release.yml"),
      "utf8",
    );
    expect(releaseYml).toContain("runner: macos-15");
    expect(releaseYml).toContain("runner: macos-15-intel");
    expect(releaseYml).toContain("verify-desktop-server-smoke.mjs");
    expect(releaseYml).not.toMatch(/stage-desktop-server\.mjs[^\n]*--skip-if-arch-mismatch/);
  });

  it("3. syncs Electron-only repos without apps/desktop and preserves Electron anti-downgrade & webBuiltAtMs contracts", () => {
    const liveStatus = inspectRepoVersions(REPO_ROOT);
    expect(liveStatus.inSync).toBe(true);
    expect(liveStatus.versions.desktopTauri).toBeUndefined();
    expect(liveStatus.versions.desktopPackage).toBeUndefined();

    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const electronRepo = fs.mkdtempSync(path.join(TEMP_BASE, "gs-sync-electron-only-"));
    cleanups.push(() => fs.rmSync(electronRepo, { recursive: true, force: true }));
    const write = (rel: string, content: string) => {
      const full = path.join(electronRepo, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content, "utf8");
    };
    write("package.json", JSON.stringify({ name: "gamestudio", version: "0.8.1" }, null, 2));
    write("apps/server/package.json", JSON.stringify({ name: "@gamestudio/server", version: "0.8.1" }, null, 2));
    write("apps/web/package.json", JSON.stringify({ name: "@gamestudio/web", version: "0.8.1" }, null, 2));
    write("apps/desktop-electron/package.json", JSON.stringify({ name: "@gamestudio/desktop-electron", version: "0.8.1" }, null, 2));
    write("packages/browser-cli/package.json", JSON.stringify({ name: "@gamestudio/browser-cli", version: "0.8.1" }, null, 2));
    write(
      "apps/mobile/package.json",
      JSON.stringify({ name: "@gamestudio/mobile", version: "0.8.1", androidVersionCode: 38 }, null, 2),
    );
    write(
      "apps/mobile/ios/App/App.xcodeproj/project.pbxproj",
      "\t\t\t\tCURRENT_PROJECT_VERSION = 38;\n\t\t\t\tMARKETING_VERSION = 0.8.1;\n",
    );
    const synced = syncRepoVersions({
      repoRoot: electronRepo,
      version: "0.8.2",
      buildNumber: 39,
    });
    expect(synced.after.inSync).toBe(true);
    expect(synced.after.versions.desktopElectronPackage).toBe("0.8.2");
    expect(synced.after.versions.desktopTauri).toBeUndefined();

    const pathsSrc = fs.readFileSync(
      path.join(REPO_ROOT, "apps/desktop-electron/src/paths.ts"),
      "utf8",
    );
    const serverManagerSrc = fs.readFileSync(
      path.join(REPO_ROOT, "apps/desktop-electron/src/server-manager.ts"),
      "utf8",
    );
    expect(pathsSrc).toContain("webBuiltAtMs");
    expect(serverManagerSrc).toContain("isServerVersionNewerThanApp");
    expect(serverManagerSrc).toContain("serverCodeStale");
    expect(serverManagerSrc).toContain("serverSourceAhead");
    expect(serverManagerSrc).toContain("webBuiltAtMs");
    expect(serverManagerSrc).toContain("GAMESTUDIO_DEV_KEEP_LAUNCHD");
  });
});
