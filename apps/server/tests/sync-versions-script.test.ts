import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  bumpSemver,
  inspectRepoVersions,
  syncRepoVersions,
} from "../../../scripts/sync-versions.mjs";

const tempDirs: string[] = [];

function createFixtureRepo(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gs-sync-versions-"));
  tempDirs.push(root);

  const write = (rel: string, content: string) => {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, "utf8");
  };

  write("package.json", JSON.stringify({ name: "gamestudio", version: "0.3.2" }, null, 2));
  write("apps/server/package.json", JSON.stringify({ name: "@gamestudio/server", version: "0.1.0" }, null, 2));
  write("apps/web/package.json", JSON.stringify({ name: "@gamestudio/web", version: "0.1.0" }, null, 2));
  write("apps/desktop/package.json", JSON.stringify({ name: "@gamestudio/desktop", version: "0.3.2" }, null, 2));
  write(
    "apps/desktop/src-tauri/tauri.conf.json",
    JSON.stringify({ productName: "GameStudio", version: "0.3.2" }, null, 2),
  );
  write(
    "apps/desktop/src-tauri/Cargo.toml",
    '[package]\nname = "gamestudio-desktop"\nversion = "0.3.2"\nedition = "2021"\n',
  );
  write(
    "apps/mobile/package.json",
    JSON.stringify({ name: "@gamestudio/mobile", version: "0.3.2", androidVersionCode: 5 }, null, 2),
  );
  write(
    "apps/mobile/ios/App/App.xcodeproj/project.pbxproj",
    [
      "/* Debug */",
      "\t\t\t\tCURRENT_PROJECT_VERSION = 1;",
      "\t\t\t\tMARKETING_VERSION = 1.0;",
      "/* Release */",
      "\t\t\t\tCURRENT_PROJECT_VERSION = 1;",
      "\t\t\t\tMARKETING_VERSION = 1.0;",
    ].join("\n"),
  );

  return root;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Single-source version synchronization script (Phase 0)", () => {
  it("bumps SemVer patch/minor/major cleanly", () => {
    expect(bumpSemver("0.3.2", "patch")).toBe("0.3.3");
    expect(bumpSemver("0.3.2", "minor")).toBe("0.4.0");
    expect(bumpSemver("0.3.2", "major")).toBe("1.0.0");
  });

  it("detects cross-platform version drift including iOS pbxproj", () => {
    const repo = createFixtureRepo();
    const before = inspectRepoVersions(repo);
    expect(before.inSync).toBe(false);
    expect(before.versions.iosMarketingVersion).toBe("1.0");
    expect(before.versions.iosProjectVersion).toBe(1);
    expect(before.versions.server).toBe("0.1.0");
  });

  it("synchronizes desktop, mobile, iOS, web, server, and root versions monotonically", () => {
    const repo = createFixtureRepo();
    const result = syncRepoVersions({
      repoRoot: repo,
      version: "0.4.0",
      buildNumber: 6,
    });

    expect(result.version).toBe("0.4.0");
    expect(result.buildNumber).toBe(6);

    const after = inspectRepoVersions(repo);
    expect(after.inSync).toBe(true);
    expect(after.versions.root).toBe("0.4.0");
    expect(after.versions.server).toBe("0.4.0");
    expect(after.versions.web).toBe("0.4.0");
    expect(after.versions.desktopPackage).toBe("0.4.0");
    expect(after.versions.desktopTauri).toBe("0.4.0");
    expect(after.versions.desktopCargo).toBe("0.4.0");
    expect(after.versions.mobilePackage).toBe("0.4.0");
    expect(after.versions.mobileAndroidVersionCode).toBe(6);
    expect(after.versions.iosMarketingVersion).toBe("0.4.0");
    expect(after.versions.iosProjectVersion).toBe(6);

    const pbxproj = fs.readFileSync(
      path.join(repo, "apps/mobile/ios/App/App.xcodeproj/project.pbxproj"),
      "utf8",
    );
    expect(pbxproj.match(/MARKETING_VERSION = 0\.4\.0;/g)?.length).toBe(2);
    expect(pbxproj.match(/CURRENT_PROJECT_VERSION = 6;/g)?.length).toBe(2);
  });

  it("rejects non-monotonic buildNumber downgrade unless explicitly allowed", () => {
    const repo = createFixtureRepo();
    expect(() =>
      syncRepoVersions({
        repoRoot: repo,
        version: "0.4.0",
        buildNumber: 4,
      }),
    ).toThrow(/单调递增|monotonic|versionCode/i);
  });
});
