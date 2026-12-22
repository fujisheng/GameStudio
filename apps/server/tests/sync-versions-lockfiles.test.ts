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

  it("3. desktop Rust lib.rs enforces anti-downgrade guard, monotonic webBuiltAtMs, and non-fatal updater endpoint fallback", () => {
    const libRs = fs.readFileSync(
      path.join(REPO_ROOT, "apps/desktop/src-tauri/src/lib.rs"),
      "utf8",
    );
    expect(libRs).toContain("is_server_version_newer_than_app");
    expect(libRs).toContain("server_dist_stale");
    expect(libRs).toContain("server_source_ahead");
    expect(libRs).toContain("web_built_at_ms");
    expect(libRs).toContain("GAMESTUDIO_DEV_KEEP_LAUNCHD");
    // Must NOT early-return with `?` on `.endpoints(vec![url])` inside endpoint fallback loops
    expect(libRs).not.toContain('.endpoints(vec![url])\n            .map_err(|e| format!("配置更新源失败: {e}"))?;');
  });
});
