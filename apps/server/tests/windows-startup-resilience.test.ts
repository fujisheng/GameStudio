import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { loadServerConfig } from "../src/config.js";
import {
  isDirectEntryPoint,
  stripWindowsExtendedPathPrefix,
} from "../src/scheduling/process-spawn.js";

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(THIS_DIR, "../../..");

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir());

const cleanupDirs: string[] = [];

afterEach(() => {
  while (cleanupDirs.length > 0) {
    const dir = cleanupDirs.pop();
    if (dir) {
      fs.rmSync(dir, {
        recursive: true,
        force: true,
        maxRetries: 8,
        retryDelay: 150,
      });
    }
  }
});

describe("Windows desktop server startup resilience & CI verification closure (TDD)", () => {
  it("strips Win32 verbatim (\\\\?\\) and UNC (\\\\?\\UNC\\) prefixes and normalizes mixed slashes safely", () => {
    expect(
      stripWindowsExtendedPathPrefix(
        "\\\\?\\C:\\Users\\Alice\\AppData\\Local\\GameStudio\\server-runtime\\apps/server/dist/index.js",
      ),
    ).toBe(
      "C:\\Users\\Alice\\AppData\\Local\\GameStudio\\server-runtime\\apps\\server\\dist\\index.js",
    );

    expect(
      stripWindowsExtendedPathPrefix(
        "\\\\?\\d:/GameStudio/server-runtime/apps/web/dist",
      ),
    ).toBe("d:\\GameStudio\\server-runtime\\apps\\web\\dist");

    expect(
      stripWindowsExtendedPathPrefix(
        "\\\\?\\UNC\\fileserver\\share\\GameStudio\\apps/server/dist/index.js",
      ),
    ).toBe("\\\\fileserver\\share\\GameStudio\\apps\\server\\dist\\index.js");

    // Non-verbatim paths pass through cleanly
    expect(stripWindowsExtendedPathPrefix("/Volumes/FData/GameStudio")).toBe(
      "/Volumes/FData/GameStudio",
    );
    expect(stripWindowsExtendedPathPrefix("C:\\Users\\Alice\\GameStudio")).toBe(
      "C:\\Users\\Alice\\GameStudio",
    );

    // Preserve verbatim prefix for reserved device names or paths exceeding legacy MAX_PATH boundary
    const reserved = "\\\\?\\C:\\Users\\Alice\\CON\\file.js";
    expect(stripWindowsExtendedPathPrefix(reserved)).toBe(reserved);

    const longPath = `\\\\?\\C:\\${"a".repeat(250)}\\index.js`;
    expect(stripWindowsExtendedPathPrefix(longPath)).toBe(longPath);
  });

  it("recognizes direct entrypoint on Windows even when argv1 carries \\\\?\\ prefix, mixed slashes, or lowercase drive", () => {
    const metaUrl =
      "file:///C:/Users/Alice/AppData/Local/GameStudio/server-runtime/apps/server/dist/index.js";

    expect(
      isDirectEntryPoint(
        metaUrl,
        "\\\\?\\C:\\Users\\Alice\\AppData\\Local\\GameStudio\\server-runtime\\apps/server/dist/index.js",
        "win32",
      ),
    ).toBe(true);

    expect(
      isDirectEntryPoint(
        metaUrl,
        "\\\\?\\c:\\Users\\Alice\\AppData\\Local\\GameStudio\\server-runtime\\apps\\server\\dist\\index.js",
        "win32",
      ),
    ).toBe(true);

    expect(
      isDirectEntryPoint(
        metaUrl,
        "C:\\Users\\Alice\\AppData\\Local\\GameStudio\\server-runtime\\apps\\server\\dist\\other.js",
        "win32",
      ),
    ).toBe(false);
  });

  it("sanitizes \\\\?\\ prefixes in STUDIO_DATA_DIR and STUDIO_WEB_DIST_DIR via loadServerConfig", () => {
    const cfg = loadServerConfig({
      STUDIO_DATA_DIR: "\\\\?\\C:\\Users\\Alice\\.gamestudio",
      STUDIO_WEB_DIST_DIR:
        "\\\\?\\C:\\Users\\Alice\\AppData\\Local\\GameStudio\\server-runtime\\apps/web/dist",
      STUDIO_PORT: "3911",
    });

    expect(cfg.dataDir).not.toContain("\\\\?\\");
    expect(cfg.webDistDir).not.toContain("\\\\?\\");
    expect(cfg.dataDir).toBe("C:\\Users\\Alice\\.gamestudio");
    expect(cfg.webDistDir).toBe(
      "C:\\Users\\Alice\\AppData\\Local\\GameStudio\\server-runtime\\apps\\web\\dist",
    );
  });

  it("enforces automated cloud Windows verification gates in CI and Release workflows", () => {
    const ciYml = fs.readFileSync(
      path.join(REPO_ROOT, ".github/workflows/ci.yml"),
      "utf8",
    );
    const releaseYml = fs.readFileSync(
      path.join(REPO_ROOT, ".github/workflows/release.yml"),
      "utf8",
    );

    // CI must include a real windows-latest verification job covering Electron build, staging, smoke launch, and NSIS dry-run
    expect(ciYml).toContain("windows-latest");
    expect(ciYml).toContain("npm run desktop:electron:build");
    expect(ciYml).toContain("stage-desktop-server.mjs");
    expect(ciYml).toContain("verify-desktop-server-smoke.mjs");
    expect(ciYml).toContain("package-win.mjs --dry-run-nsi");

    const winSectionStart = ciYml.indexOf("verify-windows:");
    const macSectionStart = ciYml.indexOf("verify-macos-electron-native:");
    expect(winSectionStart).toBeGreaterThan(-1);
    expect(macSectionStart).toBeGreaterThan(winSectionStart);
    const verifyWinSection = ciYml.slice(winSectionStart, macSectionStart);
    expect(verifyWinSection).not.toContain("rm -rf");
    expect(verifyWinSection).toContain("scripts/build-unity-native-bridge.mjs");
    expect(verifyWinSection).toContain("verify-desktop-electron-windows-packaged.mjs");

    // Release build-desktop-windows must run Electron build and bundled server smoke BEFORE package-win.mjs,
    // and packaged E2E verification AFTER package-win.mjs.
    const winJobIdx = releaseYml.indexOf("build-desktop-windows:");
    expect(winJobIdx).toBeGreaterThan(-1);
    const winJobSection = releaseYml.slice(winJobIdx);
    const electronBuildIdx = winJobSection.indexOf("npm run desktop:electron:build");
    const smokeIdx = winJobSection.indexOf("verify-desktop-server-smoke.mjs");
    const packageWinIdx = winJobSection.indexOf("apps/desktop-electron/scripts/package-win.mjs");
    const packagedVerifyIdx = winJobSection.indexOf("verify-desktop-electron-windows-packaged.mjs");

    expect(electronBuildIdx).toBeGreaterThan(-1);
    expect(smokeIdx).toBeGreaterThan(-1);
    expect(packageWinIdx).toBeGreaterThan(-1);
    expect(packagedVerifyIdx).toBeGreaterThan(-1);
    expect(electronBuildIdx).toBeLessThan(packageWinIdx);
    expect(smokeIdx).toBeLessThan(packageWinIdx);
    expect(packagedVerifyIdx).toBeGreaterThan(packageWinIdx);
  });

  it("runs scripts/verify-desktop-server-smoke.mjs successfully against a freshly staged standalone runtime", async () => {
    const smokeModulePath = path.join(
      REPO_ROOT,
      "scripts/verify-desktop-server-smoke.mjs",
    );
    expect(fs.existsSync(smokeModulePath)).toBe(true);

    const { runDesktopServerSmoke } = (await import(
      smokeModulePath
    )) as {
      runDesktopServerSmoke: (opts: {
        repoRoot: string;
        workDir: string;
        timeoutMs?: number;
      }) => Promise<{
        ok: boolean;
        port: number;
        healthzStatus: string;
        webHtmlOk: boolean;
        loginOk: boolean;
        projectsOk: boolean;
      }>;
    };

    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const workDir = fs.mkdtempSync(path.join(TEMP_BASE, "gs-smoke-verify-"));
    cleanupDirs.push(workDir);

    const report = await runDesktopServerSmoke({
      repoRoot: REPO_ROOT,
      workDir,
      timeoutMs: 20_000,
    });
    expect(report.ok).toBe(true);
    expect(report.healthzStatus).toBe("ok");
    expect(report.webHtmlOk).toBe(true);
    expect(report.loginOk).toBe(true);
    expect(report.projectsOk).toBe(true);
  }, 45_000);
});
