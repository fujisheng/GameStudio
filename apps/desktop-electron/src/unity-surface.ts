import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  WINDOWS_SHARED_NAME_PREFIX,
  type AttachNativeSurfaceParams,
  type NativeSurfaceAttachResult,
  type NativeSurfaceCapabilities,
  type NativeSurfaceOverlay,
  type NativeSurfaceRect,
  type UnityNativeSurfaceInfo,
} from "./contracts.js";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

export type NativeSurfacePhase = "idle" | "attached" | "hidden" | "detached";

export interface MacosFrame {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowsPhysicalRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowsHiddenProcessSpawnOptions {
  exePath: string;
  args?: string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  logPath?: string;
}

export interface WindowsHiddenProcessSpawnResult {
  ok: boolean;
  pid?: number;
  err?: string;
}

export type WindowsHiddenProcessSpawner = (
  opts: WindowsHiddenProcessSpawnOptions,
) => WindowsHiddenProcessSpawnResult;

export interface WindowsProcessInspectResult {
  ok: boolean;
  executablePath?: string;
  accessDenied?: boolean;
  win32Error?: number;
  err?: string;
}

export type WindowsProcessInspector = (pid: number) => WindowsProcessInspectResult;

export interface UnityNativeSurfaceAddon {
  attachSurface: (
    nativeHandle: Buffer,
    ...args: unknown[]
  ) => { ok: boolean; handle?: number; err?: string };
  updateSurface?: (handle: number, ...args: unknown[]) => number;
  updateRect: (handle: number, ...args: unknown[]) => number;
  setOverlay?: (handle: number, overlay: Record<string, number> | null) => number;
  detachSurface: (handle: number) => boolean;
  runSelfTests?: () => {
    noBlankWipe: { rc: number; err: string };
    aspectGravity: { rc: number; err: string };
    deviceOverlay: { rc: number; err: string };
  };
  createOverlayChildWindow?: (nativeHandle: Buffer) => {
    overlayHandle: number;
    contentViewBuf: Buffer;
    overlayWindowNumber: number;
  };
  syncOverlayChildWindow?: (overlayHandle: number, nativeHandle: Buffer) => boolean;
  destroyOverlayChildWindow?: (overlayHandle: number) => boolean;
  bringUnityViewToFront?: (nativeHandle: Buffer) => boolean;
  inspectWindow?: (nativeHandle: Buffer) => Record<string, unknown>;
  testNativeHitTest?: (nativeHandle: Buffer, x: number, y: number) => Record<string, unknown>;
  createTestProducer?: (w?: number, h?: number) => {
    handle: number;
    primarySurfaceId: number;
    secondarySurfaceId: number;
    width: number;
    height: number;
  };
  getProducerStats?: (handle: number) => Record<string, unknown> | null;
  destroyTestProducer?: (handle: number) => boolean;
  spawnHiddenDetachedProcess?: WindowsHiddenProcessSpawner;
  inspectProcess?: WindowsProcessInspector;
}

function sanitizeFinite(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

export function rectShouldShow(rect: NativeSurfaceRect): boolean {
  return (
    rect.visible &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height) &&
    rect.width > 0 &&
    rect.height > 0
  );
}

export function validateRect(rect: NativeSurfaceRect): void {
  if (
    !Number.isFinite(rect.x) ||
    !Number.isFinite(rect.y) ||
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height)
  ) {
    throw new Error("native surface rect contains non-finite coordinates");
  }
  if (!Number.isFinite(rect.dpr)) {
    throw new Error("native surface rect dpr must be finite");
  }
}

export function computeMacosFlippedFrame(
  contentH: number,
  rect: NativeSurfaceRect,
): MacosFrame {
  const safeContentH = Math.max(0, sanitizeFinite(contentH));
  const x = sanitizeFinite(rect.x);
  const yTop = sanitizeFinite(rect.y);
  const width = Math.max(0, sanitizeFinite(rect.width));
  const height = Math.max(0, sanitizeFinite(rect.height));
  return { x, y: safeContentH - yTop - height, width, height };
}

export function computeWindowsPhysicalRect(
  rect: NativeSurfaceRect,
): WindowsPhysicalRect {
  const dpr = Number.isFinite(rect.dpr) && rect.dpr > 0 ? rect.dpr : 1;
  const clamp = (n: number, min: number, max: number) =>
    Math.min(max, Math.max(min, n));
  return {
    x: clamp(Math.round(sanitizeFinite(rect.x) * dpr), -65_536, 65_536),
    y: clamp(Math.round(sanitizeFinite(rect.y) * dpr), -65_536, 65_536),
    width: clamp(Math.round(sanitizeFinite(rect.width) * dpr), 1, 16_384),
    height: clamp(Math.round(sanitizeFinite(rect.height) * dpr), 1, 16_384),
  };
}

export function resolveActiveIosurfaceId(info: UnityNativeSurfaceInfo): number | null {
  const valid = (v: number | null | undefined) =>
    typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null;
  if (info.activeSlot === 1) {
    return valid(info.secondarySurfaceId) ?? valid(info.surfaceId);
  }
  return valid(info.surfaceId);
}

export function resolveMacosIosurfaceSlots(
  info: UnityNativeSurfaceInfo,
): { primaryId: number; secondaryId: number; activeSlot: number } | null {
  const valid = (v: number | null | undefined) =>
    typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null;
  const primaryId = valid(info.surfaceId) ?? resolveActiveIosurfaceId(info);
  if (!primaryId) return null;
  const sec = valid(info.secondarySurfaceId);
  const secondaryId = sec && sec !== primaryId ? sec : 0;
  const activeSlot = info.activeSlot === 1 && secondaryId > 0 ? 1 : 0;
  return { primaryId, secondaryId, activeSlot };
}

export function isValidWindowsSharedName(name: string): boolean {
  if (!name || name.includes("\0")) return false;
  if (!name.startsWith(WINDOWS_SHARED_NAME_PREFIX)) return false;
  const suffix = name.slice(WINDOWS_SHARED_NAME_PREFIX.length);
  return suffix.length > 0 && /^[A-Za-z0-9_-]+$/.test(suffix);
}

export function validateSurfaceInfo(
  info: UnityNativeSurfaceInfo,
  expectedKind: string,
): void {
  if (info.kind !== expectedKind) {
    throw new Error(`surface kind mismatch: expected ${expectedKind}, got ${info.kind}`);
  }
  if (!Number.isInteger(info.width) || !Number.isInteger(info.height) || info.width <= 0 || info.height <= 0) {
    throw new Error("native surface dimensions must be > 0");
  }
  if (info.pixelFormat !== "bgra8" && info.pixelFormat !== "rgba8") {
    throw new Error(`unsupported pixel format: ${info.pixelFormat}`);
  }
  if (info.activeSlot !== undefined && info.activeSlot !== null && info.activeSlot > 1) {
    throw new Error(`invalid double-buffer activeSlot: ${info.activeSlot}`);
  }
  if (expectedKind === "macos_iosurface") {
    if (resolveActiveIosurfaceId(info) === null) {
      throw new Error("macOS IOSurface ID must be non-zero");
    }
    return;
  }
  if (expectedKind === "windows_dxgi_named") {
    if (!info.sharedName || !isValidWindowsSharedName(info.sharedName)) {
      throw new Error(`invalid Windows DXGI sharedName: ${info.sharedName ?? ""}`);
    }
    return;
  }
  throw new Error(`unsupported native surface kind: ${expectedKind}`);
}

export class NativeSurfaceState {
  private currentPhase: NativeSurfacePhase = "idle";

  phase(): NativeSurfacePhase {
    return this.currentPhase;
  }

  applyAttach(
    surface: UnityNativeSurfaceInfo,
    rect: NativeSurfaceRect,
    expectedKind: string,
  ): boolean {
    validateSurfaceInfo(surface, expectedKind);
    validateRect(rect);
    const hotUpdated =
      this.currentPhase === "attached" || this.currentPhase === "hidden";
    this.currentPhase = rectShouldShow(rect) ? "attached" : "hidden";
    return hotUpdated;
  }

  applyUpdateRect(rect: NativeSurfaceRect): boolean {
    validateRect(rect);
    if (this.currentPhase !== "attached" && this.currentPhase !== "hidden") {
      return false;
    }
    this.currentPhase = rectShouldShow(rect) ? "attached" : "hidden";
    return true;
  }

  applyDetach(): boolean {
    if (this.currentPhase !== "attached" && this.currentPhase !== "hidden") {
      return false;
    }
    this.currentPhase = "detached";
    return true;
  }
}

export function platformCapabilities(
  platform: NodeJS.Platform = process.platform,
): NativeSurfaceCapabilities {
  if (platform === "darwin") {
    return { supported: true, platform: "macos", backend: "iosurface" };
  }
  if (platform === "win32") {
    return { supported: true, platform: "windows", backend: "dxgi_named" };
  }
  return { supported: false, platform: "other", backend: "none" };
}

function expectedKindForPlatform(platform: NodeJS.Platform): string | null {
  if (platform === "darwin") return "macos_iosurface";
  if (platform === "win32") return "windows_dxgi_named";
  return null;
}

function toAddonOverlay(overlay?: NativeSurfaceOverlay): Record<string, number> | null {
  if (!overlay) return null;
  return {
    cornerRadius: overlay.cornerRadius,
    cutoutKind: overlay.cutoutKind,
    cutoutX: overlay.cutoutX,
    cutoutY: overlay.cutoutY,
    cutoutW: overlay.cutoutW,
    cutoutH: overlay.cutoutH,
    cutoutRadius: overlay.cutoutRadius,
    showSafeArea: overlay.showSafeArea ? 1 : 0,
    safeTop: overlay.safeTop,
    safeBottom: overlay.safeBottom,
    safeLeft: overlay.safeLeft,
    safeRight: overlay.safeRight,
  };
}

export function resolveUnityAddonCandidates(opts: {
  resourceDir?: string | null;
  appDir?: string | null;
  exePath?: string | null;
} = {}): string[] {
  const candidates: string[] = [];
  if (opts.appDir) {
    candidates.push(path.join(opts.appDir, "native", "gs_unity_surface.node"));
  }
  if (opts.exePath) {
    const exeDir = path.dirname(opts.exePath);
    candidates.push(path.join(exeDir, "resources", "app", "native", "gs_unity_surface.node"));
    candidates.push(path.join(exeDir, "resources", "native", "gs_unity_surface.node"));
  }
  if (opts.resourceDir) {
    candidates.push(path.join(opts.resourceDir, "app", "native", "gs_unity_surface.node"));
    candidates.push(path.join(opts.resourceDir, "native", "gs_unity_surface.node"));
  }
  candidates.push(path.resolve(__dirname, "../native/gs_unity_surface.node"));
  return Array.from(new Set(candidates));
}

export function tryLoadWindowsProcessSpawner(opts: {
  resourceDir?: string | null;
  appDir?: string | null;
  exePath?: string | null;
} = {}): {
  spawner: WindowsHiddenProcessSpawner | null;
  addonPath: string | null;
  error: string | null;
} {
  let lastError: string | null = null;
  for (const candidate of resolveUnityAddonCandidates(opts)) {
    if (!fs.existsSync(candidate)) continue;
    try {
      const mod = require(candidate) as UnityNativeSurfaceAddon | null;
      if (mod && typeof mod.spawnHiddenDetachedProcess === "function") {
        return {
          spawner: mod.spawnHiddenDetachedProcess,
          addonPath: candidate,
          error: null,
        };
      }
      lastError = `addon at ${candidate} does not export spawnHiddenDetachedProcess`;
    } catch (err) {
      lastError = `failed to load ${candidate}: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
  return { spawner: null, addonPath: null, error: lastError };
}

export function tryLoadWindowsProcessInspector(opts: {
  resourceDir?: string | null;
  appDir?: string | null;
  exePath?: string | null;
} = {}): {
  inspector: WindowsProcessInspector | null;
  addonPath: string | null;
  error: string | null;
} {
  let lastError: string | null = null;
  for (const candidate of resolveUnityAddonCandidates(opts)) {
    if (!fs.existsSync(candidate)) continue;
    try {
      const mod = require(candidate) as UnityNativeSurfaceAddon | null;
      if (mod && typeof mod.inspectProcess === "function") {
        return {
          inspector: mod.inspectProcess,
          addonPath: candidate,
          error: null,
        };
      }
      lastError = `addon at ${candidate} does not export inspectProcess`;
    } catch (err) {
      lastError = `failed to load ${candidate}: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
  return { inspector: null, addonPath: null, error: lastError };
}

export function loadUnityNativeSurfaceAddon(opts: {
  resourceDir?: string | null;
  appDir?: string | null;
  exePath?: string | null;
} = {}): UnityNativeSurfaceAddon | null {
  for (const candidate of resolveUnityAddonCandidates(opts)) {
    if (fs.existsSync(candidate)) {
      return require(candidate) as UnityNativeSurfaceAddon;
    }
  }
  return null;
}

export class UnityNativeSurfaceController {
  private readonly platform: NodeJS.Platform;
  private readonly state = new NativeSurfaceState();
  private addon: UnityNativeSurfaceAddon | null;
  private hostHandle: number | null = null;
  private overlayHandle: number | null = null;

  constructor(opts: {
    platform?: NodeJS.Platform;
    addon?: UnityNativeSurfaceAddon | null;
    resourceDir?: string | null;
    appDir?: string | null;
  } = {}) {
    this.platform = opts.platform ?? process.platform;
    if ("addon" in opts) {
      this.addon = opts.addon ?? null;
    } else if (this.platform === "darwin" || this.platform === "win32") {
      try {
        this.addon = loadUnityNativeSurfaceAddon(opts);
      } catch {
        this.addon = null;
      }
    } else {
      this.addon = null;
    }
  }

  getAddon(): UnityNativeSurfaceAddon | null {
    return this.addon;
  }

  capabilities(): NativeSurfaceCapabilities {
    const base = platformCapabilities(this.platform);
    if (!base.supported) return base;
    if (!this.addon) {
      return {
        supported: false,
        platform: base.platform,
        backend: "none",
      };
    }
    return base;
  }

  attach(
    params: AttachNativeSurfaceParams,
    nativeWindowHandle: Buffer | null,
  ): NativeSurfaceAttachResult {
    const expectedKind = expectedKindForPlatform(this.platform);
    if (!expectedKind || !this.addon) {
      throw new Error("native zero-copy Unity surface host is not supported on this platform");
    }
    validateSurfaceInfo(params.surface, expectedKind);
    validateRect(params.rect);
    if (!nativeWindowHandle) {
      throw new Error("main window native handle is unavailable");
    }

    const visible = rectShouldShow(params.rect) ? 1 : 0;

    if (this.platform === "darwin") {
      const slots = resolveMacosIosurfaceSlots(params.surface);
      if (!slots) throw new Error("macOS IOSurface ID must be non-zero");
      const flippedY = params.surface.flippedY ? 1 : 0;

      if (this.hostHandle !== null) {
        if (!this.addon.updateSurface) {
          throw new Error("macOS addon missing updateSurface export");
        }
        const rc = this.addon.updateSurface(
          this.hostHandle,
          slots.primaryId,
          slots.secondaryId,
          slots.activeSlot,
          flippedY,
          params.rect.x,
          params.rect.y,
          params.rect.width,
          params.rect.height,
          params.rect.dpr,
          visible,
        );
        if (rc !== 0) {
          throw new Error(`macOS IOSurface hot-update failed (code ${rc})`);
        }
        this.addon.setOverlay?.(this.hostHandle, toAddonOverlay(params.rect.overlay));
        const hotUpdated = this.state.applyAttach(params.surface, params.rect, expectedKind);
        return {
          ok: true,
          backend: "iosurface",
          generation: params.surface.generation,
          hotUpdated,
          message: null,
        };
      }

      const preferChild = process.env.GAMESTUDIO_UNITY_SURFACE_MODE === "child_window";
      const tryAttach = (targetBuf: Buffer) =>
        this.addon!.attachSurface(
          targetBuf,
          slots.primaryId,
          slots.secondaryId,
          slots.activeSlot,
          flippedY,
          params.rect.x,
          params.rect.y,
          params.rect.width,
          params.rect.height,
          params.rect.dpr,
          visible,
        );

      let attachRes: { ok: boolean; handle?: number; err?: string };
      let createdOverlay: number | null = null;
      if (preferChild && this.addon.createOverlayChildWindow) {
        const ov = this.addon.createOverlayChildWindow(nativeWindowHandle);
        createdOverlay = ov.overlayHandle;
        attachRes = tryAttach(ov.contentViewBuf);
      } else {
        attachRes = tryAttach(nativeWindowHandle);
        if (!attachRes.ok && this.addon.createOverlayChildWindow) {
          const ov = this.addon.createOverlayChildWindow(nativeWindowHandle);
          createdOverlay = ov.overlayHandle;
          attachRes = tryAttach(ov.contentViewBuf);
        }
      }

      if (!attachRes.ok || typeof attachRes.handle !== "number") {
        if (createdOverlay !== null) {
          this.addon.destroyOverlayChildWindow?.(createdOverlay);
        }
        throw new Error(attachRes.err || "macOS IOSurface attach failed");
      }

      this.hostHandle = attachRes.handle;
      this.overlayHandle = createdOverlay;
      this.addon.setOverlay?.(this.hostHandle, toAddonOverlay(params.rect.overlay));
      const hotUpdated = this.state.applyAttach(params.surface, params.rect, expectedKind);
      return {
        ok: true,
        backend: "iosurface",
        generation: params.surface.generation,
        hotUpdated,
        message: null,
      };
    }

    // Windows DXGI shared named texture path
    const sharedName = params.surface.sharedName!;
    const phys = computeWindowsPhysicalRect(params.rect);
    if (this.hostHandle !== null) {
      if (!this.addon.updateSurface) {
        throw new Error("Windows addon missing updateSurface export");
      }
      const rc = this.addon.updateSurface(
        this.hostHandle,
        sharedName,
        phys.x,
        phys.y,
        phys.width,
        phys.height,
        visible,
      );
      if (rc !== 0) {
        throw new Error(`Windows DXGI surface hot-update failed (code ${rc})`);
      }
      const hotUpdated = this.state.applyAttach(params.surface, params.rect, expectedKind);
      return {
        ok: true,
        backend: "dxgi_named",
        generation: params.surface.generation,
        hotUpdated,
        message: null,
      };
    }

    const attachRes = this.addon.attachSurface(
      nativeWindowHandle,
      sharedName,
      phys.x,
      phys.y,
      phys.width,
      phys.height,
      visible,
    );
    if (!attachRes.ok || typeof attachRes.handle !== "number") {
      throw new Error(attachRes.err || "Windows DXGI surface attach failed");
    }
    this.hostHandle = attachRes.handle;
    const hotUpdated = this.state.applyAttach(params.surface, params.rect, expectedKind);
    return {
      ok: true,
      backend: "dxgi_named",
      generation: params.surface.generation,
      hotUpdated,
      message: null,
    };
  }

  updateRect(
    rect: NativeSurfaceRect,
    nativeWindowHandle?: Buffer | null,
  ): boolean {
    validateRect(rect);
    if (!this.addon || this.hostHandle === null) {
      return false;
    }
    const visible = rectShouldShow(rect) ? 1 : 0;
    if (this.platform === "darwin") {
      const rc = this.addon.updateRect(
        this.hostHandle,
        rect.x,
        rect.y,
        rect.width,
        rect.height,
        rect.dpr,
        visible,
      );
      if (rc !== 0) {
        throw new Error(`macOS IOSurface update_rect failed (code ${rc})`);
      }
      this.addon.setOverlay?.(this.hostHandle, toAddonOverlay(rect.overlay));
      if (this.overlayHandle !== null && nativeWindowHandle) {
        this.addon.syncOverlayChildWindow?.(this.overlayHandle, nativeWindowHandle);
      }
      return this.state.applyUpdateRect(rect);
    }
    if (this.platform === "win32") {
      const phys = computeWindowsPhysicalRect(rect);
      const rc = this.addon.updateRect(
        this.hostHandle,
        phys.x,
        phys.y,
        phys.width,
        phys.height,
        visible,
      );
      if (rc !== 0) {
        throw new Error(`Windows DXGI update_rect failed (code ${rc})`);
      }
      return this.state.applyUpdateRect(rect);
    }
    return false;
  }

  syncOverlayWindow(nativeWindowHandle: Buffer | null): void {
    if (this.addon && this.overlayHandle !== null && nativeWindowHandle) {
      this.addon.syncOverlayChildWindow?.(this.overlayHandle, nativeWindowHandle);
    }
  }

  bringToFront(nativeWindowHandle: Buffer | null): boolean {
    if (this.addon && this.hostHandle !== null && this.overlayHandle === null && nativeWindowHandle) {
      return Boolean(this.addon.bringUnityViewToFront?.(nativeWindowHandle));
    }
    return false;
  }

  detach(): boolean {
    const hadHandle = this.hostHandle !== null;
    if (this.addon && this.hostHandle !== null) {
      this.addon.detachSurface(this.hostHandle);
    }
    this.hostHandle = null;
    if (this.addon && this.overlayHandle !== null) {
      this.addon.destroyOverlayChildWindow?.(this.overlayHandle);
    }
    this.overlayHandle = null;
    const stateChanged = this.state.applyDetach();
    return hadHandle || stateChanged;
  }
}
