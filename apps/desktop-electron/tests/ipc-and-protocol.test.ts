import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DESKTOP_COMMAND_NAMES,
  DESKTOP_EVENT_NAMES,
} from "../src/contracts.js";
import { createDesktopCommandDispatcher, type DesktopCommandHandlers } from "../src/ipc-handlers.js";
import { handleGameStudioProtocolRequest, resolveStaticAssetPath } from "../src/static-protocol.js";
import { formatTrayBadgeTitle } from "../src/tray-and-menu.js";
import { normalizeHexBackgroundColor, shouldHideInsteadOfClose } from "../src/window-controller.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir());

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("IPC dispatcher, preload allowlist sync, static protocol & UI helpers", () => {
  it("keeps preload.cts command/event allowlists strictly synchronized with contracts.ts", () => {
    const preloadSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, "../src/preload.cts"),
      "utf8",
    );
    for (const cmd of DESKTOP_COMMAND_NAMES) {
      expect(preloadSrc).toContain(`"${cmd}"`);
    }
    for (const ev of DESKTOP_EVENT_NAMES) {
      expect(preloadSrc).toContain(`"${ev}"`);
    }
  });

  it("dispatches all 20 commands, unwraps Tauri/direct envelopes, and rejects unknown commands", async () => {
    const handlers: DesktopCommandHandlers = {
      getRuntimeInfo: vi.fn(async () => ({
        serverUrl: "http://127.0.0.1:3900",
        managedServer: true,
        appVersion: "0.4.20",
        localServerAvailable: true,
        localServerRunning: true,
        canLaunchLocalServer: true,
        serverSource: "cwd",
        lastServerError: null,
        installDirWritable: true,
        installBundlePath: "/tmp/GameStudio.app",
      })),
      ensureLocalServer: vi.fn(async () => ({
        serverUrl: "http://127.0.0.1:3900",
        managedServer: true,
        appVersion: "0.4.20",
        localServerAvailable: true,
        localServerRunning: true,
        canLaunchLocalServer: true,
        serverSource: "cwd",
        lastServerError: null,
        installDirWritable: true,
        installBundlePath: "/tmp/GameStudio.app",
      })),
      restartLocalServer: vi.fn(async () => ({
        serverUrl: "http://127.0.0.1:3900",
        managedServer: true,
        appVersion: "0.4.20",
        localServerAvailable: true,
        localServerRunning: true,
        canLaunchLocalServer: true,
        serverSource: "cwd",
        lastServerError: null,
        installDirWritable: true,
        installBundlePath: "/tmp/GameStudio.app",
      })),
      relaunchClientOnly: vi.fn(async () => undefined),
      checkDesktopUpdate: vi.fn(async () => ({
        available: false,
        currentVersion: "0.4.20",
        version: null,
        notes: null,
        pubDate: null,
        sourceEndpoint: null,
        checkedEndpoints: [],
        errors: [],
        installDirWritable: true,
      })),
      installDesktopUpdate: vi.fn(async () => "0.4.21"),
      setTrayBadge: vi.fn(),
      sendNativeNotification: vi.fn(),
      reloadClientUi: vi.fn(async () => undefined),
      setWindowAppearance: vi.fn(),
      unityCapabilities: vi.fn(() => ({
        supported: true,
        platform: "macos",
        backend: "iosurface",
      })),
      unityAttach: vi.fn(() => ({
        ok: true,
        backend: "iosurface",
        generation: 1,
        hotUpdated: false,
        message: null,
      })),
      unityUpdateRect: vi.fn(() => true),
      unityDetach: vi.fn(() => true),
      egoBrowserGetBridgeInfo: vi.fn(() => ({
        url: "http://127.0.0.1:41234",
        token: "tok-1234567890abcdef",
        bridgeId: "bridge-1",
        profileDir: "/tmp/profile",
        electronVersion: "45.8.2",
        chromiumVersion: "156.0.0.0",
      })),
      egoBrowserSetSlotBounds: vi.fn(() => true),
      egoBrowserFreezeForOverlay: vi.fn(async (seq) => ({
        ok: true,
        dataUrl: "data:image/png;base64,AAAA",
        width: 400,
        height: 300,
        seq,
      })),
      egoBrowserRestoreFromOverlay: vi.fn(() => true),
      egoBrowserSetDevTools: vi.fn(() => true),
      egoBrowserDirectAction: vi.fn(async () => ({ ok: true })),
    };

    const dispatch = createDesktopCommandDispatcher(handlers);
    await dispatch("get_desktop_runtime_info");
    await dispatch("ensure_local_server");
    await dispatch("restart_local_server");
    await dispatch("relaunch_client_only");
    await dispatch("check_desktop_update", { endpoints: ["https://example.com/latest.json"] });
    await dispatch("install_desktop_update", {
      endpoints: ["https://example.com/latest.json"],
      preferredEndpoint: "https://example.com/latest.json",
      expectedVersion: "0.4.21",
      relaunch: false,
    });
    await dispatch("set_tray_badge", { count: 4 });
    await dispatch("send_native_notification", { title: "Hi", body: "Ready" });
    await dispatch("reload_client_ui");
    await dispatch("set_window_appearance", { theme: "dark", bgHex: "#1f1f1f" });
    await dispatch("unity_native_surface_capabilities");
    const sampleSurface = {
      kind: "macos_iosurface",
      surfaceId: 123,
      width: 640,
      height: 360,
      pixelFormat: "bgra8",
      flippedY: true,
      generation: 1,
      pid: 100,
    };
    const sampleRect = { x: 0, y: 0, width: 320, height: 180, dpr: 2, visible: true };
    await dispatch("unity_native_surface_attach", {
      params: { surface: sampleSurface, rect: sampleRect },
    });
    await dispatch("unity_native_surface_attach", {
      surface: sampleSurface,
      rect: sampleRect,
    });
    await dispatch("unity_native_surface_update_rect", { rect: sampleRect });
    await dispatch("unity_native_surface_detach");
    await dispatch("ego_browser_get_bridge_info");
    await dispatch("ego_browser_set_slot_bounds", {
      bounds: { x: 10, y: 20, width: 400, height: 600, visible: true },
    });
    await dispatch("ego_browser_freeze_for_overlay", { seq: 1 });
    await dispatch("ego_browser_restore_from_overlay", {
      seq: 2,
      bounds: { x: 10, y: 20, width: 400, height: 600, visible: true },
    });
    await dispatch("ego_browser_set_devtools", {
      open: true,
      bounds: { x: 10, y: 400, width: 400, height: 220, visible: true },
    });
    await dispatch("ego_browser_direct_action", { action: "stop" });

    expect(handlers.setTrayBadge).toHaveBeenCalledWith(4);
    expect(handlers.sendNativeNotification).toHaveBeenCalledWith("Hi", "Ready");
    expect(handlers.setWindowAppearance).toHaveBeenCalledWith("dark", "#1f1f1f");
    expect(handlers.unityAttach).toHaveBeenCalledTimes(2);
    expect(handlers.unityUpdateRect).toHaveBeenCalledWith(sampleRect);
    expect(handlers.egoBrowserSetSlotBounds).toHaveBeenCalledTimes(1);
    expect(handlers.egoBrowserFreezeForOverlay).toHaveBeenCalledWith(1);
    expect(handlers.egoBrowserRestoreFromOverlay).toHaveBeenCalledWith(2, {
      x: 10,
      y: 20,
      width: 400,
      height: 600,
      visible: true,
    });
    expect(handlers.egoBrowserSetDevTools).toHaveBeenCalledTimes(1);
    expect(handlers.egoBrowserDirectAction).toHaveBeenCalledWith({ action: "stop" });
    await expect(dispatch("exec_shell")).rejects.toThrow(/Disallowed/);
  });

  it("serves SPA assets safely and blocks path traversal on gamestudio:// protocol", async () => {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const dist = fs.mkdtempSync(path.join(TEMP_BASE, "gs-proto-"));
    tempDirs.push(dist);
    fs.mkdirSync(path.join(dist, "assets"), { recursive: true });
    fs.writeFileSync(path.join(dist, "index.html"), "<html>ok</html>", "utf8");
    fs.writeFileSync(path.join(dist, "assets", "app.abc.js"), "console.log(1);", "utf8");

    expect(resolveStaticAssetPath(dist, "/")?.contentType).toContain("text/html");
    expect(resolveStaticAssetPath(dist, "/projects/123")?.filePath).toBe(
      path.join(dist, "index.html"),
    );
    expect(resolveStaticAssetPath(dist, "/assets/app.abc.js")?.cacheControl).toContain("immutable");
    expect(resolveStaticAssetPath(dist, "/../secret")).toBeNull();
    expect(resolveStaticAssetPath(dist, "/%2e%2e/secret")).toBeNull();

    const okRes = await handleGameStudioProtocolRequest(dist, "gamestudio://localhost/");
    expect(okRes.status).toBe(200);
    expect(await okRes.text()).toBe("<html>ok</html>");
    const badHost = await handleGameStudioProtocolRequest(dist, "gamestudio://evil.com/");
    expect(badHost.status).toBe(403);
    const traversal = await handleGameStudioProtocolRequest(
      dist,
      "gamestudio://localhost/../etc/passwd",
    );
    expect(traversal.status).toBe(404);
  });

  it("caches immutable assets/* reads asynchronously while keeping index.html uncached", async () => {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const dist = fs.mkdtempSync(path.join(TEMP_BASE, "gs-proto-cache-"));
    tempDirs.push(dist);
    fs.mkdirSync(path.join(dist, "assets"), { recursive: true });
    const indexPath = path.join(dist, "index.html");
    const assetPath = path.join(dist, "assets", "chunk.xyz123.js");
    fs.writeFileSync(indexPath, "<html>v1</html>", "utf8");
    fs.writeFileSync(assetPath, "export const v = 1;", "utf8");

    const readSpy = vi.spyOn(fs.promises, "readFile");
    try {
      const a1 = await handleGameStudioProtocolRequest(dist, "gamestudio://localhost/assets/chunk.xyz123.js");
      expect(a1.status).toBe(200);
      expect(await a1.text()).toBe("export const v = 1;");
      expect(a1.headers.get("Cache-Control")).toContain("immutable");

      const callsAfterFirst = readSpy.mock.calls.length;
      expect(callsAfterFirst).toBeGreaterThan(0);

      // Second read of immutable asset hits in-memory cache (no disk read)
      const a2 = await handleGameStudioProtocolRequest(dist, "gamestudio://localhost/assets/chunk.xyz123.js");
      expect(a2.status).toBe(200);
      expect(await a2.text()).toBe("export const v = 1;");
      expect(readSpy.mock.calls.length).toBe(callsAfterFirst);

      // index.html stays uncached and reflects disk updates immediately
      const i1 = await handleGameStudioProtocolRequest(dist, "gamestudio://localhost/");
      expect(await i1.text()).toBe("<html>v1</html>");
      expect(i1.headers.get("Cache-Control")).toContain("no-store");
      fs.writeFileSync(indexPath, "<html>v2</html>", "utf8");
      const i2 = await handleGameStudioProtocolRequest(dist, "gamestudio://localhost/");
      expect(await i2.text()).toBe("<html>v2</html>");
    } finally {
      readSpy.mockRestore();
    }
  });

  it("formats tray badge, hex colors, and close behavior", () => {
    expect(formatTrayBadgeTitle(0)).toBe("");
    expect(formatTrayBadgeTitle(5)).toBe(" ⚡5");
    expect(normalizeHexBackgroundColor("dark", "#abc")).toBe("#aabbcc");
    expect(normalizeHexBackgroundColor("light", "invalid")).toBe("#fafafa");
    expect(normalizeHexBackgroundColor("dark", null)).toBe("#161616");
    expect(shouldHideInsteadOfClose(false)).toBe(true);
    expect(shouldHideInsteadOfClose(true)).toBe(false);
  });
});
