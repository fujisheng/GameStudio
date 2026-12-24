import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  computeUnityBridgeRuntimeSha256,
  detectUnityProjectHasUgui,
  ensureUnityLiveBridgeInstalled,
  injectCSharpDefine,
  renderUnityLiveBridgeRuntimeCs,
} from "../src/plugins/unity-preview/bridge-generator.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

const UGUI_SYMBOLS = [
  "UnityEngine.EventSystems",
  "UnityEngine.UI",
  "PointerEventData",
  "StandaloneInputModule",
  "EventSystem",
  "ExecuteEvents",
  "RaycastResult",
  "BaseEventData",
  "AxisEventData",
  "MoveDirection",
  "UguiEventSystemInputAdapter",
] as const;

/**
 * Evaluates file-local `#define` directives (specifically `GAMESTUDIO_DISABLE_UGUI`)
 * across nested `#if` / `#else` / `#endif` blocks, while keeping unrelated engine
 * symbols (`UNITY_EDITOR`, `ENABLE_INPUT_SYSTEM`, etc.) active so both branches remain audited.
 */
function stripInactiveCSharpPreprocessorBlocks(cs: string): string {
  const defines = new Set<string>();
  const lines = cs.split(/\r?\n/);
  for (const line of lines) {
    const defMatch = /^\s*#define\s+([A-Za-z_]\w*)\b/.exec(line);
    if (defMatch?.[1]) {
      defines.add(defMatch[1]);
    }
  }

  type Frame = {
    parentActive: boolean;
    conditionMatched: boolean;
    currentActive: boolean;
    evaluated: boolean;
  };
  const stack: Frame[] = [];
  const out: string[] = [];

  const evalExpr = (expr: string): boolean | null => {
    const trimmed = expr.trim();
    if (trimmed === "GAMESTUDIO_DISABLE_UGUI") {
      return defines.has("GAMESTUDIO_DISABLE_UGUI");
    }
    if (trimmed === "!GAMESTUDIO_DISABLE_UGUI") {
      return !defines.has("GAMESTUDIO_DISABLE_UGUI");
    }
    return null;
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("#if ")) {
      const parentActive = stack.length === 0 ? true : stack[stack.length - 1]!.currentActive;
      const result = evalExpr(trimmed.slice(4));
      if (result === null) {
        stack.push({
          parentActive,
          conditionMatched: true,
          currentActive: parentActive,
          evaluated: false,
        });
      } else {
        stack.push({
          parentActive,
          conditionMatched: result,
          currentActive: parentActive && result,
          evaluated: true,
        });
      }
      continue;
    }
    if (trimmed === "#else" && stack.length > 0) {
      const top = stack[stack.length - 1]!;
      if (top.evaluated) {
        top.currentActive = top.parentActive && !top.conditionMatched;
        top.conditionMatched = true;
      } else {
        top.currentActive = top.parentActive;
      }
      continue;
    }
    if (trimmed.startsWith("#elif ") && stack.length > 0) {
      const top = stack[stack.length - 1]!;
      if (top.evaluated) {
        const result = evalExpr(trimmed.slice(6));
        const active = !top.conditionMatched && (result ?? true);
        top.currentActive = top.parentActive && active;
        if (active) top.conditionMatched = true;
      } else {
        top.currentActive = top.parentActive;
      }
      continue;
    }
    if (trimmed === "#endif" && stack.length > 0) {
      stack.pop();
      continue;
    }
    const isActive = stack.length === 0 ? true : stack[stack.length - 1]!.currentActive;
    if (isActive) {
      out.push(line);
    }
  }

  return out.join("\n");
}

function sha256Hex(content: string): string {
  return crypto.createHash("sha256").update(content, "utf8").digest("hex");
}

describe("Unity live bridge com.unity.ugui auto-detection & GAMESTUDIO_DISABLE_UGUI guard", () => {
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

  it("keeps UGUI EventSystem adapter enabled when Packages/manifest.json declares com.unity.ugui", () => {
    const unityDir = makeUnityProject("gs-ugui-present-");
    fs.mkdirSync(path.join(unityDir, "Packages"), { recursive: true });
    fs.writeFileSync(
      path.join(unityDir, "Packages", "manifest.json"),
      JSON.stringify({ dependencies: { "com.unity.ugui": "2.0.0" } }, null, 2),
      "utf8",
    );

    expect(detectUnityProjectHasUgui(unityDir)).toBe(true);
    const installed = ensureUnityLiveBridgeInstalled(unityDir);
    expect(installed.uguiAvailable).toBe(true);

    const cs = fs.readFileSync(installed.runtimeBridgePath, "utf8");
    expect(cs).not.toMatch(/^\s*#define\s+GAMESTUDIO_DISABLE_UGUI\b/m);
    const active = stripInactiveCSharpPreprocessorBlocks(cs);
    expect(active).toContain("using UnityEngine.EventSystems;");
    expect(active).toContain("UguiEventSystemInputAdapter");
    expect(active).toContain("PointerEventData");
    expect(active).toContain("EventSystem.current");
  });

  it("injects #define GAMESTUDIO_DISABLE_UGUI before using statements and strips all UGUI references when manifest omits com.unity.ugui", () => {
    const unityDir = makeUnityProject("gs-ugui-absent-");
    fs.mkdirSync(path.join(unityDir, "Packages"), { recursive: true });
    fs.writeFileSync(
      path.join(unityDir, "Packages", "manifest.json"),
      JSON.stringify({ dependencies: { "com.unity.modules.physics": "1.0.0" } }, null, 2),
      "utf8",
    );

    expect(detectUnityProjectHasUgui(unityDir)).toBe(false);
    const installed = ensureUnityLiveBridgeInstalled(unityDir);
    expect(installed.uguiAvailable).toBe(false);

    const cs = fs.readFileSync(installed.runtimeBridgePath, "utf8");
    const defineIdx = cs.search(/^\s*#define\s+GAMESTUDIO_DISABLE_UGUI\b/m);
    const firstUsingIdx = cs.search(/^\s*using\s+/m);
    expect(defineIdx).toBeGreaterThanOrEqual(0);
    expect(firstUsingIdx).toBeGreaterThan(defineIdx);

    const active = stripInactiveCSharpPreprocessorBlocks(cs);
    for (const sym of UGUI_SYMBOLS) {
      expect(active, `active C# must not reference ${sym}`).not.toContain(sym);
    }
  });

  it("treats missing Packages/ directory and malformed manifest.json as no-UGUI without throwing", () => {
    const bareDir = makeUnityProject("gs-ugui-bare-");
    expect(detectUnityProjectHasUgui(bareDir)).toBe(false);
    const bareInstalled = ensureUnityLiveBridgeInstalled(bareDir);
    expect(bareInstalled.uguiAvailable).toBe(false);
    const bareCs = fs.readFileSync(bareInstalled.runtimeBridgePath, "utf8");
    expect(bareCs).toMatch(/^\s*#define\s+GAMESTUDIO_DISABLE_UGUI\b/m);

    const badJsonDir = makeUnityProject("gs-ugui-badjson-");
    fs.mkdirSync(path.join(badJsonDir, "Packages"), { recursive: true });
    fs.writeFileSync(
      path.join(badJsonDir, "Packages", "manifest.json"),
      "{ invalid json",
      "utf8",
    );
    expect(detectUnityProjectHasUgui(badJsonDir)).toBe(false);
    const badInstalled = ensureUnityLiveBridgeInstalled(badJsonDir);
    expect(badInstalled.uguiAvailable).toBe(false);
    const badCs = fs.readFileSync(badInstalled.runtimeBridgePath, "utf8");
    expect(badCs).toMatch(/^\s*#define\s+GAMESTUDIO_DISABLE_UGUI\b/m);
    const active = stripInactiveCSharpPreprocessorBlocks(badCs);
    expect(active).not.toContain("UnityEngine.EventSystems");
    expect(active).not.toContain("PointerEventData");
  });

  it("detects com.unity.ugui via packages-lock.json or Library/PackageCache and guards against prefix collisions", () => {
    const lockDir = makeUnityProject("gs-ugui-lock-");
    fs.mkdirSync(path.join(lockDir, "Packages"), { recursive: true });
    fs.writeFileSync(
      path.join(lockDir, "Packages", "manifest.json"),
      JSON.stringify({ dependencies: {} }),
      "utf8",
    );
    fs.writeFileSync(
      path.join(lockDir, "Packages", "packages-lock.json"),
      JSON.stringify({ dependencies: { "com.unity.ugui": { version: "2.0.0" } } }),
      "utf8",
    );
    expect(detectUnityProjectHasUgui(lockDir)).toBe(true);
    const lockInstalled = ensureUnityLiveBridgeInstalled(lockDir);
    expect(lockInstalled.uguiAvailable).toBe(true);
    expect(fs.readFileSync(lockInstalled.runtimeBridgePath, "utf8")).not.toMatch(
      /^\s*#define\s+GAMESTUDIO_DISABLE_UGUI\b/m,
    );

    const cacheDir = makeUnityProject("gs-ugui-cache-");
    fs.mkdirSync(path.join(cacheDir, "Library", "PackageCache", "com.unity.ugui@2.0.0"), {
      recursive: true,
    });
    expect(detectUnityProjectHasUgui(cacheDir)).toBe(true);
    const cacheInstalled = ensureUnityLiveBridgeInstalled(cacheDir);
    expect(cacheInstalled.uguiAvailable).toBe(true);
    expect(fs.readFileSync(cacheInstalled.runtimeBridgePath, "utf8")).not.toMatch(
      /^\s*#define\s+GAMESTUDIO_DISABLE_UGUI\b/m,
    );

    const collisionDir = makeUnityProject("gs-ugui-collision-");
    fs.mkdirSync(path.join(collisionDir, "Library", "PackageCache", "com.unity.uguifoo@1.0.0"), {
      recursive: true,
    });
    expect(detectUnityProjectHasUgui(collisionDir)).toBe(false);
    const collisionInstalled = ensureUnityLiveBridgeInstalled(collisionDir);
    expect(collisionInstalled.uguiAvailable).toBe(false);
    expect(fs.readFileSync(collisionInstalled.runtimeBridgePath, "utf8")).toMatch(
      /^\s*#define\s+GAMESTUDIO_DISABLE_UGUI\b/m,
    );
  });

  it("avoids duplicate #define lines and keeps installed file and SHA-256 synchronized across UGUI toggles", () => {
    const disabledOnce = renderUnityLiveBridgeRuntimeCs({ disableUgui: true });
    const disabledTwice = injectCSharpDefine(disabledOnce, "GAMESTUDIO_DISABLE_UGUI");
    expect(disabledTwice).toBe(disabledOnce);
    const defineMatches = disabledTwice.match(/^\s*#define\s+GAMESTUDIO_DISABLE_UGUI\b/gm) ?? [];
    expect(defineMatches).toHaveLength(1);
    expect(disabledTwice.indexOf("#define GAMESTUDIO_DISABLE_UGUI")).toBeLessThan(
      disabledTwice.search(/^\s*using\s+/m),
    );

    const unityDir = makeUnityProject("gs-ugui-toggle-");
    fs.mkdirSync(path.join(unityDir, "Packages"), { recursive: true });
    const manifestPath = path.join(unityDir, "Packages", "manifest.json");

    // Start without UGUI
    fs.writeFileSync(manifestPath, JSON.stringify({ dependencies: {} }), "utf8");
    const first = ensureUnityLiveBridgeInstalled(unityDir);
    const firstCs = fs.readFileSync(first.runtimeBridgePath, "utf8");
    const hashWithoutUgui = computeUnityBridgeRuntimeSha256(unityDir);
    expect(hashWithoutUgui).toBe(sha256Hex(firstCs));
    expect(firstCs).toMatch(/^\s*#define\s+GAMESTUDIO_DISABLE_UGUI\b/m);

    // Enable UGUI and reinstall
    fs.writeFileSync(
      manifestPath,
      JSON.stringify({ dependencies: { "com.unity.ugui": "2.0.0" } }),
      "utf8",
    );
    const second = ensureUnityLiveBridgeInstalled(unityDir);
    const secondCs = fs.readFileSync(second.runtimeBridgePath, "utf8");
    const hashWithUgui = computeUnityBridgeRuntimeSha256(unityDir);
    expect(second.uguiAvailable).toBe(true);
    expect(hashWithUgui).toBe(sha256Hex(secondCs));
    expect(hashWithUgui).not.toBe(hashWithoutUgui);
    expect(secondCs).not.toMatch(/^\s*#define\s+GAMESTUDIO_DISABLE_UGUI\b/m);

    // Disable UGUI again and reinstall
    fs.writeFileSync(manifestPath, JSON.stringify({ dependencies: {} }), "utf8");
    const third = ensureUnityLiveBridgeInstalled(unityDir);
    const thirdCs = fs.readFileSync(third.runtimeBridgePath, "utf8");
    expect(third.uguiAvailable).toBe(false);
    expect(computeUnityBridgeRuntimeSha256(unityDir)).toBe(hashWithoutUgui);
    expect(thirdCs).toMatch(/^\s*#define\s+GAMESTUDIO_DISABLE_UGUI\b/m);
  });
});
