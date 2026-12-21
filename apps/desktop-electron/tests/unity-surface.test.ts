import { describe, expect, it, vi } from "vitest";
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
    const addon = loadUnityNativeSurfaceAddon();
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
});
