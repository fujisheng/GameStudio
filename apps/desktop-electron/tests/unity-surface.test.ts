import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  NativeSurfaceState,
  UnityNativeSurfaceController,
  computeMacosFlippedFrame,
  computeWindowsPhysicalRect,
  isValidWindowsSharedName,
  loadUnityNativeSurfaceAddon,
  resolveActiveIosurfaceId,
  resolveMacosIosurfaceSlots,
  validateSurfaceInfo,
  type UnityNativeSurfaceAddon,
} from "../src/unity-surface.js";
import type { NativeSurfaceRect, UnityNativeSurfaceInfo } from "../src/contracts.js";

function sampleMacSurface(overrides: Partial<UnityNativeSurfaceInfo> = {}): UnityNativeSurfaceInfo {
  return {
    kind: "macos_iosurface",
    surfaceId: 1001,
    secondarySurfaceId: 2002,
    activeSlot: 0,
    sharedName: null,
    width: 1280,
    height: 720,
    pixelFormat: "bgra8",
    flippedY: true,
    generation: 1,
    pid: 4242,
    ...overrides,
  };
}

function sampleRect(overrides: Partial<NativeSurfaceRect> = {}): NativeSurfaceRect {
  return {
    x: 10,
    y: 20,
    width: 400,
    height: 225,
    dpr: 2,
    visible: true,
    ...overrides,
  };
}

const require = createRequire(import.meta.url);
const APP_DIR = path.resolve(import.meta.dirname, "..");
const BUILD_ADDON_SCRIPT = path.join(APP_DIR, "native", "build-addon.mjs");
const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir());
const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  fs.mkdirSync(TEMP_BASE, { recursive: true });
  const dir = fs.mkdtempSync(path.join(TEMP_BASE, prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  }
});

describe("Unity native surface state machine, math & addon", () => {
  it("computes flipped macOS frame and clamped Windows physical rect", () => {
    expect(computeMacosFlippedFrame(800, sampleRect())).toEqual({
      x: 10,
      y: 555,
      width: 400,
      height: 225,
    });
    expect(computeWindowsPhysicalRect(sampleRect({ dpr: 1.5 }))).toEqual({
      x: 15,
      y: 30,
      width: 600,
      height: 338,
    });
  });

  it("validates IOSurface slots and Windows DXGI sharedName rules", () => {
    expect(resolveActiveIosurfaceId(sampleMacSurface({ activeSlot: 1 }))).toBe(2002);
    expect(resolveMacosIosurfaceSlots(sampleMacSurface({ activeSlot: 1 }))).toEqual({
      primaryId: 1001,
      secondaryId: 2002,
      activeSlot: 1,
    });
    expect(isValidWindowsSharedName("Local\\GameStudioUnitySurface_proj_1")).toBe(true);
    expect(isValidWindowsSharedName("Global\\Other_1")).toBe(false);
    expect(isValidWindowsSharedName("Local\\GameStudioUnitySurface_bad/name")).toBe(false);

    expect(() =>
      validateSurfaceInfo(sampleMacSurface({ width: 0 }), "macos_iosurface"),
    ).toThrow(/dimensions/);
    expect(() =>
      validateSurfaceInfo(sampleMacSurface({ pixelFormat: "yuv" }), "macos_iosurface"),
    ).toThrow(/pixel format/);
    expect(() =>
      validateSurfaceInfo(sampleMacSurface({ surfaceId: 0, secondarySurfaceId: 0 }), "macos_iosurface"),
    ).toThrow(/non-zero/);
  });

  it("runs attach -> hot-update -> updateRect -> detach controller lifecycle via mock addon", () => {
    const state = new NativeSurfaceState();
    expect(state.applyAttach(sampleMacSurface(), sampleRect(), "macos_iosurface")).toBe(false);
    expect(state.phase()).toBe("attached");
    expect(state.applyUpdateRect(sampleRect({ visible: false }))).toBe(true);
    expect(state.phase()).toBe("hidden");
    expect(state.applyDetach()).toBe(true);
    expect(state.phase()).toBe("detached");

    const addon: UnityNativeSurfaceAddon = {
      attachSurface: vi.fn(() => ({ ok: true, handle: 7 })),
      updateSurface: vi.fn(() => 0),
      updateRect: vi.fn(() => 0),
      setOverlay: vi.fn(() => 0),
      detachSurface: vi.fn(() => true),
    };
    const ctrl = new UnityNativeSurfaceController({ platform: "darwin", addon });
    expect(ctrl.capabilities()).toEqual({
      supported: true,
      platform: "macos",
      backend: "iosurface",
    });
    const fakeHandle = Buffer.alloc(8, 1);
    const first = ctrl.attach({ surface: sampleMacSurface(), rect: sampleRect() }, fakeHandle);
    expect(first).toEqual({
      ok: true,
      backend: "iosurface",
      generation: 1,
      hotUpdated: false,
      message: null,
    });
    const second = ctrl.attach(
      { surface: sampleMacSurface({ generation: 2, activeSlot: 1 }), rect: sampleRect() },
      fakeHandle,
    );
    expect(second.hotUpdated).toBe(true);
    expect(second.generation).toBe(2);
    expect(addon.updateSurface).toHaveBeenCalledTimes(1);
    expect(ctrl.updateRect(sampleRect({ x: 50 }))).toBe(true);
    expect(ctrl.detach()).toBe(true);
    expect(ctrl.detach()).toBe(false);
  });

  it("loads compiled macOS N-API addon and passes all 3 native self-tests", () => {
    if (process.platform !== "darwin") return;
    let addon = loadUnityNativeSurfaceAddon();
    if (!addon || typeof addon.runSelfTests !== "function") {
      const tmp = createTempDir("gs-napi-selftest-");
      const outPath = path.join(tmp, "gs_unity_surface_test.node");
      execFileSync(
        process.execPath,
        [BUILD_ADDON_SCRIPT, "--enable-test-exports", "--output", outPath],
        { stdio: "pipe" },
      );
      addon = require(outPath) as UnityNativeSurfaceAddon;
    }
    expect(addon).not.toBeNull();
    expect(typeof addon!.attachSurface).toBe("function");
    expect(typeof addon!.updateSurface).toBe("function");
    expect(typeof addon!.updateRect).toBe("function");
    expect(typeof addon!.setOverlay).toBe("function");
    expect(typeof addon!.detachSurface).toBe("function");
    expect(typeof addon!.runSelfTests).toBe("function");

    const results = addon!.runSelfTests!();
    expect(results.noBlankWipe.rc).toBe(0);
    expect(results.aspectGravity.rc).toBe(0);
    expect(results.deviceOverlay.rc).toBe(0);
  });

  it("loads compiled Windows N-API addon exports cleanly", () => {
    if (process.platform !== "win32") return;
    const addon = loadUnityNativeSurfaceAddon();
    expect(addon).not.toBeNull();
    expect(typeof addon!.attachSurface).toBe("function");
    expect(typeof addon!.updateSurface).toBe("function");
    expect(typeof addon!.updateRect).toBe("function");
    expect(typeof addon!.detachSurface).toBe("function");
  });

  it("omits test/probe exports in --release builds while keeping production exports", () => {
    if (process.platform !== "darwin") return;
    const tmp = createTempDir("gs-napi-release-");
    const outPath = path.join(tmp, "gs_unity_surface_release.node");
    execFileSync(
      process.execPath,
      [BUILD_ADDON_SCRIPT, "--release", "--output", outPath],
      { stdio: "pipe" },
    );
    const releaseAddon = require(outPath) as Record<string, unknown>;
    for (const prodExport of [
      "attachSurface",
      "updateSurface",
      "updateRect",
      "setOverlay",
      "detachSurface",
      "bringUnityViewToFront",
      "createOverlayChildWindow",
      "syncOverlayChildWindow",
      "destroyOverlayChildWindow",
    ]) {
      expect(typeof releaseAddon[prodExport], `missing prod export ${prodExport}`).toBe("function");
    }
    for (const testExport of [
      "runSelfTests",
      "createTestProducer",
      "getProducerStats",
      "destroyTestProducer",
      "inspectWindow",
      "testNativeHitTest",
      "getActiveResourceCounts",
    ]) {
      expect(releaseAddon[testExport], `unexpected test export ${testExport}`).toBeUndefined();
    }
  }, 30_000);

  it("cleans up leaked macOS test producers via napi_add_env_cleanup_hook on Worker exit", async () => {
    if (process.platform !== "darwin") return;
    const tmp = createTempDir("gs-napi-cleanup-");
    const outPath = path.join(tmp, "gs_unity_surface_test.node");
    execFileSync(
      process.execPath,
      [BUILD_ADDON_SCRIPT, "--enable-test-exports", "--output", outPath],
      { stdio: "pipe" },
    );
    const testAddon = require(outPath) as UnityNativeSurfaceAddon & {
      getActiveResourceCounts: () => { hosts: number; producers: number; overlays: number };
    };
    expect(typeof testAddon.getActiveResourceCounts).toBe("function");
    expect(testAddon.getActiveResourceCounts()).toEqual({
      hosts: 0,
      producers: 0,
      overlays: 0,
    });

    const handle = await new Promise<number>((resolve, reject) => {
      let capturedHandle: number | null = null;
      const worker = new Worker(
        `
          const { parentPort, workerData } = require("node:worker_threads");
          const addon = require(workerData.addonPath);
          const prod = addon.createTestProducer(128, 128);
          parentPort.postMessage({ handle: prod.handle });
        `,
        {
          eval: true,
          workerData: { addonPath: outPath },
        },
      );
      worker.on("message", (msg: { handle?: number }) => {
        if (typeof msg.handle === "number") {
          capturedHandle = msg.handle;
        }
      });
      worker.on("error", reject);
      worker.on("exit", (code) => {
        if (code !== 0) {
          reject(new Error(`Worker exited with code ${code}`));
          return;
        }
        if (capturedHandle === null) {
          reject(new Error("Worker exited without posting producer handle"));
          return;
        }
        resolve(capturedHandle);
      });
    });

    expect(testAddon.getProducerStats!(handle)).toBeNull();
    expect(testAddon.getActiveResourceCounts().producers).toBe(0);
  }, 30_000);

  it("enforces napi_add_env_cleanup_hook and shared_ptr locking in Windows N-API wrapper", () => {
    const winSrc = fs.readFileSync(
      path.join(APP_DIR, "native", "gs_unity_surface_win_napi.cpp"),
      "utf8",
    );
    const codeOnly = winSrc
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");
    expect(winSrc).toContain("native/surface-host/windows_surface_host.cpp");
    expect(codeOnly).toContain("napi_add_env_cleanup_hook");
    expect(codeOnly).toContain("CleanupEnvResources");
    expect(codeOnly).toContain("std::shared_ptr<HostEntry>");
    expect(codeOnly).toContain("op_mutex");
    expect(codeOnly).toContain("SpawnHiddenDetachedProcess");
    expect(codeOnly).toContain("CREATE_NO_WINDOW");
    expect(codeOnly).toContain("CREATE_NEW_PROCESS_GROUP");
    expect(codeOnly).not.toContain("DETACHED_PROCESS");
  });
});
