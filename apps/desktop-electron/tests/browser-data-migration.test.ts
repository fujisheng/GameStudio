import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  BUILTIN_ELECTRON_BROWSER_PLUGIN_ID,
  LEGACY_ELECTRON_BROWSER_PLUGIN_ID,
  migrateLegacyElectronBrowserDataDir,
} from "../src/browser-data-migration.js";

const tempDirs: string[] = [];

function createTempDir(prefix = "gs-electron-mig-"): string {
  const baseTmp = process.env.TMPDIR?.trim() || os.tmpdir();
  fs.mkdirSync(baseTmp, { recursive: true });
  const dir = fs.mkdtempSync(path.join(baseTmp, prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  }
});

describe("Electron browser userData directory migration", () => {
  it("moves legacy gs.ego-browser cookies and downloads to gs.browser idempotently", () => {
    const userDataDir = createTempDir("gs-electron-move-");
    const legacyDir = path.join(userDataDir, "plugins", LEGACY_ELECTRON_BROWSER_PLUGIN_ID);
    const targetDir = path.join(userDataDir, "plugins", BUILTIN_ELECTRON_BROWSER_PLUGIN_ID);
    fs.mkdirSync(path.join(legacyDir, "profiles", "default"), { recursive: true });
    fs.mkdirSync(path.join(legacyDir, "downloads"), { recursive: true });
    fs.writeFileSync(path.join(legacyDir, "profiles", "default", "Cookies"), "session-cookie");
    fs.writeFileSync(path.join(legacyDir, "downloads", "file.zip"), "zip-bytes");

    const first = migrateLegacyElectronBrowserDataDir(userDataDir);
    expect(first).toEqual({
      migrated: true,
      method: "rename",
      from: legacyDir,
      to: targetDir,
    });
    expect(fs.existsSync(legacyDir)).toBe(false);
    expect(
      fs.readFileSync(path.join(targetDir, "profiles", "default", "Cookies"), "utf8"),
    ).toBe("session-cookie");
    expect(fs.readFileSync(path.join(targetDir, "downloads", "file.zip"), "utf8")).toBe(
      "zip-bytes",
    );

    const second = migrateLegacyElectronBrowserDataDir(userDataDir);
    expect(second.migrated).toBe(false);
    expect(second.reason).toBe("legacy_missing");
  });

  it("skips non-empty target, replaces empty target, and handles EXDEV via copy+remove", () => {
    // Non-empty target skipped
    const skipDir = createTempDir("gs-electron-skip-");
    const skipLegacy = path.join(skipDir, "plugins", LEGACY_ELECTRON_BROWSER_PLUGIN_ID);
    const skipTarget = path.join(skipDir, "plugins", BUILTIN_ELECTRON_BROWSER_PLUGIN_ID);
    fs.mkdirSync(skipLegacy, { recursive: true });
    fs.mkdirSync(skipTarget, { recursive: true });
    fs.writeFileSync(path.join(skipLegacy, "old"), "old");
    fs.writeFileSync(path.join(skipTarget, "new"), "new");
    expect(migrateLegacyElectronBrowserDataDir(skipDir)).toEqual({
      migrated: false,
      reason: "target_exists",
      from: skipLegacy,
      to: skipTarget,
    });

    // Empty target replaced
    const emptyDir = createTempDir("gs-electron-empty-");
    const emptyLegacy = path.join(emptyDir, "plugins", LEGACY_ELECTRON_BROWSER_PLUGIN_ID);
    const emptyTarget = path.join(emptyDir, "plugins", BUILTIN_ELECTRON_BROWSER_PLUGIN_ID);
    fs.mkdirSync(emptyLegacy, { recursive: true });
    fs.mkdirSync(emptyTarget, { recursive: true });
    fs.writeFileSync(path.join(emptyLegacy, "keep"), "kept");
    expect(migrateLegacyElectronBrowserDataDir(emptyDir).migrated).toBe(true);
    expect(fs.readFileSync(path.join(emptyTarget, "keep"), "utf8")).toBe("kept");

    // EXDEV fallback
    const exdevDir = createTempDir("gs-electron-exdev-");
    const exdevLegacy = path.join(exdevDir, "plugins", LEGACY_ELECTRON_BROWSER_PLUGIN_ID);
    const exdevTarget = path.join(exdevDir, "plugins", BUILTIN_ELECTRON_BROWSER_PLUGIN_ID);
    fs.mkdirSync(path.join(exdevLegacy, "profiles", "default"), { recursive: true });
    fs.writeFileSync(path.join(exdevLegacy, "profiles", "default", "Cookies"), "exdev");
    const exdevRes = migrateLegacyElectronBrowserDataDir(exdevDir, {
      renameSync: () => {
        const err = new Error("EXDEV") as NodeJS.ErrnoException;
        err.code = "EXDEV";
        throw err;
      },
    });
    expect(exdevRes).toEqual({
      migrated: true,
      method: "copy",
      from: exdevLegacy,
      to: exdevTarget,
    });
    expect(fs.existsSync(exdevLegacy)).toBe(false);
    expect(
      fs.readFileSync(path.join(exdevTarget, "profiles", "default", "Cookies"), "utf8"),
    ).toBe("exdev");
  });
});
