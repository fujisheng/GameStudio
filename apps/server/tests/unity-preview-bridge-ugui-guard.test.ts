import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  UNITY_UPM_PACKAGE_NAME,
  computeUnityBridgeRuntimeSha256,
  detectUnityProjectHasUgui,
  ensureUnityLiveBridgeInstalled,
  inspectUnityLivePreviewUpmStatus,
} from "../src/plugins/unity-preview/bridge-generator.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const UPM_ROOT = path.join(REPO_ROOT, "packages", "unity-live-preview-upm");
const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

function readCSharpRecursive(dir: string): string {
  const parts: string[] = [];
  const walk = (cur: string) => {
    for (const entry of fs.readdirSync(cur, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith(".cs")) parts.push(fs.readFileSync(full, "utf8"));
    }
  };
  walk(dir);
  return parts.join("\n");
}

function sha256Hex(content: string): string {
  return crypto.createHash("sha256").update(content, "utf8").digest("hex");
}

describe("Unity live bridge UPM native versionDefines com.unity.ugui guard (replaces GAMESTUDIO_DISABLE_UGUI)", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
  });

  function makeUnityProject(prefix: string): string {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const dir = fs.mkdtempSync(path.join(TEMP_BASE, prefix));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.mkdirSync(path.join(dir, "Assets"), { recursive: true });
    return dir;
  }

  it("isolates UGUI behind a dedicated UPM adapter asmdef with versionDefines + defineConstraints", () => {
    const runtimeAsmdef = JSON.parse(
      fs.readFileSync(path.join(UPM_ROOT, "Runtime", "GameStudio.LivePreview.Runtime.asmdef"), "utf8"),
    ) as {
      references: string[];
      versionDefines: Array<{ name: string; define: string }>;
    };
    expect(runtimeAsmdef.references).toEqual([]);
    expect(
      runtimeAsmdef.versionDefines.some(
        (d) => d.name === "com.unity.ugui" && d.define === "GAMESTUDIO_HAS_UGUI",
      ),
    ).toBe(true);

    const uguiAsmdef = JSON.parse(
      fs.readFileSync(
        path.join(UPM_ROOT, "Runtime", "Adapters", "UGUI", "GameStudio.LivePreview.Adapters.UGUI.asmdef"),
        "utf8",
      ),
    ) as {
      references: string[];
      defineConstraints: string[];
      versionDefines: Array<{ name: string; define: string }>;
    };
    expect(uguiAsmdef.references).toContain("UnityEngine.UI");
    expect(uguiAsmdef.defineConstraints).toContain("GAMESTUDIO_HAS_UGUI");
    expect(
      uguiAsmdef.versionDefines.some(
        (d) => d.name === "com.unity.ugui" && d.define === "GAMESTUDIO_HAS_UGUI",
      ),
    ).toBe(true);

    const coreCs = fs.readFileSync(path.join(UPM_ROOT, "Runtime", "GameStudioLiveBridge.cs"), "utf8");
    expect(coreCs).not.toContain("UnityEngine.EventSystems");
    expect(coreCs).not.toContain("UguiEventSystemInputAdapter");
    expect(coreCs).not.toContain("GAMESTUDIO_DISABLE_UGUI");

    const allCs = readCSharpRecursive(UPM_ROOT);
    expect(allCs).not.toContain("GAMESTUDIO_DISABLE_UGUI");
    expect(allCs).toContain("#if GAMESTUDIO_HAS_UGUI");
    expect(allCs).toContain("UguiEventSystemInputAdapter");
  });

  it("mounts UPM package via Packages/manifest.json without writing Assets/ regardless of UGUI presence", () => {
    const withUgui = makeUnityProject("gs-ugui-present-");
    fs.mkdirSync(path.join(withUgui, "Packages"), { recursive: true });
    fs.writeFileSync(
      path.join(withUgui, "Packages", "manifest.json"),
      JSON.stringify({ dependencies: { "com.unity.ugui": "2.0.0" } }, null, 2),
      "utf8",
    );
    expect(detectUnityProjectHasUgui(withUgui)).toBe(true);
    const installedWith = ensureUnityLiveBridgeInstalled(withUgui);
    expect(installedWith.uguiAvailable).toBe(true);
    expect(inspectUnityLivePreviewUpmStatus(withUgui).installed).toBe(true);
    expect(fs.existsSync(path.join(withUgui, "Assets", "GameStudioPreviewBridge"))).toBe(false);

    const withoutUgui = makeUnityProject("gs-ugui-absent-");
    fs.mkdirSync(path.join(withoutUgui, "Packages"), { recursive: true });
    fs.writeFileSync(
      path.join(withoutUgui, "Packages", "manifest.json"),
      JSON.stringify({ dependencies: { "com.unity.modules.physics": "1.0.0" } }, null, 2),
      "utf8",
    );
    expect(detectUnityProjectHasUgui(withoutUgui)).toBe(false);
    const installedWithout = ensureUnityLiveBridgeInstalled(withoutUgui);
    expect(installedWithout.uguiAvailable).toBe(false);
    expect(fs.existsSync(path.join(withoutUgui, "Assets", "GameStudioPreviewBridge"))).toBe(false);
    const manifestObj = JSON.parse(
      fs.readFileSync(path.join(withoutUgui, "Packages", "manifest.json"), "utf8"),
    ) as { dependencies: Record<string, string> };
    expect(manifestObj.dependencies[UNITY_UPM_PACKAGE_NAME]).toMatch(/^file:/);
    expect(manifestObj.dependencies["com.unity.modules.physics"]).toBe("1.0.0");
  });

  it("handles missing Packages/, malformed manifest.json, packages-lock.json, PackageCache, and prefix collisions safely", () => {
    const bareDir = makeUnityProject("gs-ugui-bare-");
    expect(detectUnityProjectHasUgui(bareDir)).toBe(false);
    expect(ensureUnityLiveBridgeInstalled(bareDir).uguiAvailable).toBe(false);
    expect(fs.existsSync(path.join(bareDir, "Assets", "GameStudioPreviewBridge"))).toBe(false);

    const badJsonDir = makeUnityProject("gs-ugui-badjson-");
    fs.mkdirSync(path.join(badJsonDir, "Packages"), { recursive: true });
    fs.writeFileSync(path.join(badJsonDir, "Packages", "manifest.json"), "{ invalid json", "utf8");
    expect(detectUnityProjectHasUgui(badJsonDir)).toBe(false);
    expect(ensureUnityLiveBridgeInstalled(badJsonDir).uguiAvailable).toBe(false);

    const lockDir = makeUnityProject("gs-ugui-lock-");
    fs.mkdirSync(path.join(lockDir, "Packages"), { recursive: true });
    fs.writeFileSync(path.join(lockDir, "Packages", "manifest.json"), JSON.stringify({ dependencies: {} }), "utf8");
    fs.writeFileSync(
      path.join(lockDir, "Packages", "packages-lock.json"),
      JSON.stringify({ dependencies: { "com.unity.ugui": { version: "2.0.0" } } }),
      "utf8",
    );
    expect(detectUnityProjectHasUgui(lockDir)).toBe(true);

    const cacheDir = makeUnityProject("gs-ugui-cache-");
    fs.mkdirSync(path.join(cacheDir, "Library", "PackageCache", "com.unity.ugui@2.0.0"), { recursive: true });
    expect(detectUnityProjectHasUgui(cacheDir)).toBe(true);

    const collisionDir = makeUnityProject("gs-ugui-collision-");
    fs.mkdirSync(path.join(collisionDir, "Library", "PackageCache", "com.unity.uguifoo@1.0.0"), { recursive: true });
    expect(detectUnityProjectHasUgui(collisionDir)).toBe(false);
  });

  it("keeps computeUnityBridgeRuntimeSha256 stable and UPM-sourced across UGUI toggles", () => {
    const hashA = computeUnityBridgeRuntimeSha256();
    const hashB = computeUnityBridgeRuntimeSha256(UPM_ROOT);
    expect(hashA).toMatch(/^[0-9a-f]{64}$/);
    expect(hashA).toBe(hashB);
    expect(hashA).not.toBe(sha256Hex(""));
  });
});
