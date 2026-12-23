import { render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UpdateDistributionSettingsCard } from "../src/components/UpdateDistributionSettingsCard";
import {
  attachUnityNativeSurface,
  bootstrapDesktopRuntime,
  detachUnityNativeSurface,
  ensureDesktopLocalServer,
  getAppPlatformLabel,
  getDesktopPlatform,
  getServerBaseUrl,
  getUnityNativeSurfaceCapabilities,
  isConnectedToLocalDesktopServer,
  isDesktopRuntime,
  isElectronRuntime,
  isMacDesktopPlatform,
  isNativeAppRuntime,
  isTauriRuntime,
  isWindowsDesktopPlatform,
  isWindowsElectronRuntime,
  relaunchDesktopClientOnly,
  reloadClientUiOnly,
  restartDesktopLocalServer,
  sendNativeNotification,
  stopStaleDesktopServerAndRetry,
  subscribeDesktopServerRecovered,
  subscribeDesktopUpdateProgress,
  syncNativeBadge,
  syncWindowAppearance,
  updateUnityNativeSurfaceRect,
} from "../src/lib/runtime";
import { registerStudioServiceWorker } from "../src/lib/web-build";

describe("Electron window.gsDesktop runtime bridge compatibility", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    window.localStorage.clear();
    delete (window as unknown as Record<string, unknown>).gsDesktop;
    delete (window as unknown as Record<string, unknown>).__TAURI__;
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete (window as unknown as Record<string, unknown>).gsDesktop;
    delete (window as unknown as Record<string, unknown>).__TAURI__;
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    vi.restoreAllMocks();
  });

  it("detects Electron runtime distinctly from Tauri while sharing desktop helpers", () => {
    expect(isElectronRuntime()).toBe(false);
    expect(isTauriRuntime()).toBe(false);
    expect(isDesktopRuntime()).toBe(false);
    expect(getAppPlatformLabel()).toBe("web");

    (window as unknown as Record<string, unknown>).gsDesktop = {
      runtime: "electron",
      platform: "darwin",
      invoke: vi.fn(),
      listen: vi.fn(() => () => {}),
    };

    expect(isElectronRuntime()).toBe(true);
    expect(isTauriRuntime()).toBe(false);
    expect(isDesktopRuntime()).toBe(true);
    expect(isNativeAppRuntime()).toBe(true);
    expect(isMacDesktopPlatform()).toBe(true);
    expect(getAppPlatformLabel()).toBe("desktop");
    expect(getServerBaseUrl()).toBe("http://127.0.0.1:3900");
    expect(isConnectedToLocalDesktopServer()).toBe(true);

    // Non-macOS Electron reports isMacDesktopPlatform() === false
    expect(getDesktopPlatform()).toBe("darwin");
    expect(isWindowsDesktopPlatform()).toBe(false);
    expect(isWindowsElectronRuntime()).toBe(false);

    (window as unknown as { gsDesktop: { platform: string } }).gsDesktop.platform = "win32";
    expect(isMacDesktopPlatform()).toBe(false);
    expect(getDesktopPlatform()).toBe("win32");
    expect(isWindowsDesktopPlatform()).toBe(true);
    expect(isWindowsElectronRuntime()).toBe(true);

    // Clear Electron and test Tauri fallback platform detection
    delete (window as unknown as Record<string, unknown>).gsDesktop;
    expect(getDesktopPlatform()).toBe("none");
    expect(isWindowsDesktopPlatform()).toBe(false);
    expect(isWindowsElectronRuntime()).toBe(false);
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = { invoke: vi.fn() };
    const origPlatform = Object.getOwnPropertyDescriptor(navigator, "platform");
    Object.defineProperty(navigator, "platform", { configurable: true, value: "Win32" });
    try {
      expect(getDesktopPlatform()).toBe("win32");
      expect(isWindowsDesktopPlatform()).toBe(true);
      expect(isWindowsElectronRuntime()).toBe(false);
    } finally {
      if (origPlatform) Object.defineProperty(navigator, "platform", origPlatform);
    }
  });

  it("routes desktop commands and event listeners through window.gsDesktop", async () => {
    const listeners = new Map<string, Array<(ev: unknown) => void>>();
    const invokeSpy = vi.fn(async (cmd: string) => {
      if (
        cmd === "get_desktop_runtime_info" ||
        cmd === "ensure_local_server" ||
        cmd === "restart_local_server" ||
        cmd === "stop_stale_server_and_retry"
      ) {
        return {
          serverUrl: "http://127.0.0.1:4190",
          managedServer: true,
          appVersion: "0.4.20",
          localServerAvailable: true,
          localServerRunning: true,
          canLaunchLocalServer: true,
        };
      }
      if (cmd === "unity_native_surface_capabilities") {
        return { supported: true, platform: "macos", backend: "iosurface" };
      }
      if (cmd === "unity_native_surface_attach") {
        return { ok: true, backend: "iosurface", generation: 1, hotUpdated: false, message: null };
      }
      if (cmd === "unity_native_surface_update_rect" || cmd === "unity_native_surface_detach") {
        return true;
      }
      return undefined;
    });
    const unlistenSpy = vi.fn();
    (window as unknown as Record<string, unknown>).gsDesktop = {
      runtime: "electron",
      platform: "darwin",
      invoke: invokeSpy,
      listen: vi.fn((event: string, cb: (ev: unknown) => void) => {
        const arr = listeners.get(event) ?? [];
        arr.push(cb);
        listeners.set(event, arr);
        return unlistenSpy;
      }),
    };

    const info = await bootstrapDesktopRuntime();
    expect(info?.serverUrl).toBe("http://127.0.0.1:4190");
    await ensureDesktopLocalServer();
    await restartDesktopLocalServer();
    await stopStaleDesktopServerAndRetry(4321);
    await relaunchDesktopClientOnly();
    await reloadClientUiOnly({ reload: vi.fn() });
    await syncNativeBadge(3);
    await sendNativeNotification("Title", "Body");
    await syncWindowAppearance("dark", "#1f1f1f");
    await syncWindowAppearance("dark", "#1f1f1f", "#181818");
    expect(await getUnityNativeSurfaceCapabilities()).toEqual({
      supported: true,
      platform: "macos",
      backend: "iosurface",
    });
    await attachUnityNativeSurface(
      {
        kind: "macos_iosurface",
        surfaceId: 10,
        sharedName: null,
        width: 320,
        height: 180,
        pixelFormat: "bgra8",
        flippedY: true,
        generation: 1,
        pid: 1,
      },
      { x: 0, y: 0, width: 320, height: 180, dpr: 2, visible: true },
    );
    await updateUnityNativeSurfaceRect({ x: 1, y: 2, width: 300, height: 160, dpr: 2, visible: true });
    await detachUnityNativeSurface();

    expect(invokeSpy).toHaveBeenCalledWith("get_desktop_runtime_info", undefined);
    expect(invokeSpy).toHaveBeenCalledWith("ensure_local_server", undefined);
    expect(invokeSpy).toHaveBeenCalledWith("restart_local_server", undefined);
    expect(invokeSpy).toHaveBeenCalledWith("stop_stale_server_and_retry", { pid: 4321 });
    expect(invokeSpy).toHaveBeenCalledWith("relaunch_client_only", undefined);
    expect(invokeSpy).toHaveBeenCalledWith("reload_client_ui", undefined);
    expect(invokeSpy).toHaveBeenCalledWith("set_tray_badge", { count: 3 });
    expect(invokeSpy).toHaveBeenCalledWith("send_native_notification", { title: "Title", body: "Body" });
    expect(invokeSpy).toHaveBeenCalledWith("set_window_appearance", { theme: "dark", bgHex: "#1f1f1f" });
    expect(invokeSpy).toHaveBeenCalledWith("set_window_appearance", {
      theme: "dark",
      bgHex: "#1f1f1f",
      titleBarBgHex: "#181818",
    });
    expect(invokeSpy).toHaveBeenCalledWith("unity_native_surface_attach", expect.any(Object));
    expect(invokeSpy).toHaveBeenCalledWith("unity_native_surface_update_rect", expect.any(Object));
    expect(invokeSpy).toHaveBeenCalledWith("unity_native_surface_detach", undefined);

    const progressEvents: unknown[] = [];
    let recovered = 0;
    const unsubProgress = subscribeDesktopUpdateProgress((p) => progressEvents.push(p));
    const unsubRecovered = subscribeDesktopServerRecovered(() => {
      recovered += 1;
    });

    for (const cb of listeners.get("desktop-update-progress") ?? []) {
      cb({ event: "desktop-update-progress", payload: { phase: "downloading", downloadedBytes: 10, totalBytes: 20, version: "0.4.21", message: null } });
    }
    for (const cb of listeners.get("local-server-recovered") ?? []) {
      cb({ event: "local-server-recovered", payload: { port: 4190 } });
    }
    expect(progressEvents).toHaveLength(1);
    expect(recovered).toBe(1);
    unsubProgress();
    unsubRecovered();
    expect(unlistenSpy).toHaveBeenCalledTimes(2);
  });

  it("renders 桌面端（Electron） badge and skips SW registration inside Electron", async () => {
    const registerSpy = vi.fn(async () => ({ unregister: vi.fn() }));
    const getRegistrationsSpy = vi.fn(async () => []);
    Object.defineProperty(window.navigator, "serviceWorker", {
      configurable: true,
      value: { register: registerSpy, getRegistrations: getRegistrationsSpy },
    });
    (window as unknown as Record<string, unknown>).gsDesktop = {
      runtime: "electron",
      platform: "darwin",
      invoke: vi.fn(async () => null),
      listen: vi.fn(() => () => {}),
    };

    registerStudioServiceWorker();
    window.dispatchEvent(new Event("load"));
    await waitFor(() => expect(getRegistrationsSpy).toHaveBeenCalled());
    expect(registerSpy).not.toHaveBeenCalled();

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/updates/status")) {
        return new Response(
          JSON.stringify({
            serverVersion: "0.4.20",
            channel: "stable",
            hasDesktopLatest: false,
            hasMobileManifest: false,
            desktopLatest: null,
            mobileManifest: null,
            history: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as unknown as typeof fetch;

    render(<UpdateDistributionSettingsCard canManage={true} />);
    const card = await screen.findByTestId("update-settings-card");
    expect(within(card).getByTestId("update-platform-badge")).toHaveTextContent(
      "桌面端（Electron）",
    );
  });
});
