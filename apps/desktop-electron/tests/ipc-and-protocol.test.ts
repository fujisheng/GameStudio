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
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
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

  it("dispatches all desktop commands (incl. diagnostics & log dir), unwraps Tauri/direct envelopes, and rejects unknown commands", async () => {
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
      stopStaleServerAndRetry: vi.fn(async () => ({
        serverUrl: "http://127.0.0.1:3900",
        managedServer: true,
        appVersion: "0.6.1",
        localServerAvailable: true,
        localServerRunning: true,
        canLaunchLocalServer: true,
        serverSource: "bundled",
        lastServerError: null,
        staleServer: null,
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
      getDesktopUpdateHandoffState: vi.fn(async () => ({
        handoffId: "h-1",
        platform: "win32",
        fromVersion: "0.9.4",
        targetVersion: "0.9.6",
        phase: "failed" as const,
        helperPid: 4321,
        stagedArtifactPath: "C:\\staging\\update-0.9.6-setup.exe",
        errorCode: "INSTALLER_EXIT_NONZERO",
        errorMessage: "exit 5",
        errorLogPath: "C:\\data\\logs\\error-2027-01-01.ndjson",
        updatedAt: "2027-01-01T00:00:00.000Z",
        acknowledged: false,
      })),
      dismissDesktopUpdateHandoffState: vi.fn(async () => ({ ok: true })),
      openDesktopUpdateErrorLogDir: vi.fn(async () => ({
        ok: true,
        path: "C:\\data\\logs",
        error: null,
      })),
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
      browserGetBridgeInfo: vi.fn(() => ({
        url: "http://127.0.0.1:41234",
        token: "tok-1234567890abcdef",
        bridgeId: "bridge-1",
        profileDir: "/tmp/profile",
        electronVersion: "45.8.2",
        chromiumVersion: "156.0.0.0",
      })),
      browserSetSlotBounds: vi.fn(() => true),
      browserFreezeForOverlay: vi.fn(async (seq) => ({
        ok: true,
        dataUrl: "data:image/png;base64,AAAA",
        width: 400,
        height: 300,
        seq,
      })),
      browserRestoreFromOverlay: vi.fn(() => true),
      browserSetDevTools: vi.fn(() => true),
      browserDirectAction: vi.fn(async () => ({ ok: true })),
      browserSubmitHttpAuth: vi.fn(() => ({ ok: true })),
      browserVaultStatus: vi.fn(() => ({
        available: true,
        initialized: true,
        locked: false,
        lockTimeoutMin: 30,
        credentialCount: 1,
        neverSaveCount: 0,
        bookmarkCount: 0,
        historyCount: 0,
        biometricAvailable: true,
        unavailableReason: null,
      })),
      browserVaultList: vi.fn(() => ({
        credentials: [],
        neverSaveOrigins: [],
        status: {
          available: true,
          initialized: true,
          locked: false,
          lockTimeoutMin: 30,
          credentialCount: 0,
          neverSaveCount: 0,
          bookmarkCount: 0,
          historyCount: 0,
          biometricAvailable: true,
          unavailableReason: null,
        },
      })),
      browserVaultOriginMatches: vi.fn(() => ({ origin: "https://example.com", matches: [] })),
      browserVaultSaveOfferRespond: vi.fn(() => ({ ok: true, action: "created" })),
      browserVaultAutofill: vi.fn(() => ({ ok: true })),
      browserVaultReveal: vi.fn(async () => ({
        id: "c1",
        origin: "https://example.com",
        host: "example.com",
        username: "u",
        password: "p",
        note: "",
        source: "manual",
        createdAt: 1,
        updatedAt: 1,
      })),
      browserVaultUpsert: vi.fn(() => ({
        action: "created" as const,
        summary: {
          id: "c1",
          origin: "https://example.com",
          host: "example.com",
          usernameHint: "u",
          source: "manual",
          createdAt: 1,
          updatedAt: 1,
          lastUsedAt: null,
        },
      })),
      browserVaultDelete: vi.fn(() => ({ deleted: true })),
      browserVaultRemoveNeverSave: vi.fn(() => ({ removed: true })),
      browserVaultLock: vi.fn(() => ({
        available: true,
        initialized: true,
        locked: true,
        lockTimeoutMin: 30,
        credentialCount: 0,
        neverSaveCount: 0,
        bookmarkCount: 0,
        historyCount: 0,
        biometricAvailable: true,
        unavailableReason: null,
      })),
      browserVaultUnlock: vi.fn(() => ({
        available: true,
        initialized: true,
        locked: false,
        lockTimeoutMin: 30,
        credentialCount: 0,
        neverSaveCount: 0,
        bookmarkCount: 0,
        historyCount: 0,
        biometricAvailable: true,
        unavailableReason: null,
      })),
      browserVaultSetLockTimeout: vi.fn((minutes) => ({
        available: true,
        initialized: true,
        locked: false,
        lockTimeoutMin: minutes,
        credentialCount: 0,
        neverSaveCount: 0,
        bookmarkCount: 0,
        historyCount: 0,
        biometricAvailable: true,
        unavailableReason: null,
      })),
      browserOmniboxSuggest: vi.fn(() => ({ suggestions: [] })),
      browserImportDetect: vi.fn(async () => ({ browsers: [] })),
      browserImportExecute: vi.fn(async () => ({
        ok: true,
        browserId: "chrome" as const,
        profileDirName: "Default",
        bookmarksImported: 0,
        bookmarksSkipped: 0,
        historyImported: 0,
        historySkipped: 0,
        cookiesImported: 0,
        cookiesSkipped: 0,
        passwordsImported: 0,
        passwordsUpdated: 0,
        passwordsSkipped: 0,
        v20BlockedCount: 0,
        warnings: [],
        needsFallback: false,
      })),
      browserImportCancel: vi.fn(() => ({ cancelled: true })),
      browserImportFiles: vi.fn(() => ({
        ok: true,
        bookmarksImported: 0,
        bookmarksSkipped: 0,
        passwordsImported: 0,
        passwordsUpdated: 0,
        passwordsSkipped: 0,
        warnings: [],
      })),
      getDesktopDiagnostics: vi.fn(async () => ({
        appVersion: "0.5.1",
        platform: "win32",
        arch: "x64",
        electronVersion: "45.8.2",
        chromeVersion: "156.0.0.0",
        nodeVersion: "22.24.0",
        isPackaged: true,
        execPath: "C:\\App\\GameStudio.exe",
        resourceDir: "C:\\App\\resources",
        resolvedStudioRoot: "C:\\App\\resources\\server-runtime",
        resolvedStudioSource: "bundled",
        nodeBin: "C:\\App\\resources\\server-runtime\\bin\\node.exe",
        webDistDir: "C:\\App\\resources\\web-dist",
        dataDir: "C:\\Users\\Alice\\.gamestudio",
        serverUrl: "http://127.0.0.1:3900",
        activePort: 3900,
        managedServer: true,
        localServerRunning: false,
        canLaunchLocalServer: true,
        serverSource: "bundled",
        spawnMode: "win32_native_create_no_window",
        nativeSpawnerAvailable: true,
        nativeSpawnerError: null,
        proxyForLocalServer: "DIRECT",
        probe: {
          probe: "down",
          serverVersion: null,
          serverPid: null,
          corsAllowsElectron: null,
          error: null,
        },
        lastServerError: "boom",
        serverLogPath: "C:\\Users\\Alice\\.gamestudio\\server-daemon.log",
        launchLogPath: "C:\\Users\\Alice\\.gamestudio\\desktop-launch.log",
        launchLogTail: "launch tail",
        serverLogTail: "server tail",
      })),
      openLogDirectory: vi.fn(async () => ({
        ok: true,
        path: "C:\\Users\\Alice\\.gamestudio",
        error: null,
      })),
      pickDirectory: vi.fn(async () => ({
        canceled: false,
        path: "D:\\Games\\Demo",
      })),
      bootstrapLocalDesktopSession: vi.fn(async (args) => ({
        ok: true as const,
        sessionToken: "tok-local-auto",
        user: { id: "u1", username: "Fujisheng", role: "admin" },
        memberId: "m1",
        producerMemberId: "m1",
        authMode: "local_desktop_auto" as const,
        sessionKind: "local_desktop_auto" as const,
        serverUrl: args.serverUrl ?? "http://127.0.0.1:3900",
      })),
    };

    const dispatch = createDesktopCommandDispatcher(handlers);
    await dispatch("get_desktop_runtime_info");
    await dispatch("ensure_local_server");
    await dispatch("restart_local_server");
    await dispatch("stop_stale_server_and_retry", { pid: 1234 });
    await dispatch("relaunch_client_only");
    await dispatch("bootstrap_local_desktop_session", { serverUrl: "http://127.0.0.1:3900" });
    expect(handlers.bootstrapLocalDesktopSession).toHaveBeenCalledWith({
      serverUrl: "http://127.0.0.1:3900",
    });
    await dispatch("check_desktop_update", { endpoints: ["https://example.com/latest.json"] });
    await dispatch("install_desktop_update", {
      endpoints: ["https://example.com/latest.json"],
      preferredEndpoint: "https://example.com/latest.json",
      expectedVersion: "0.4.21",
      relaunch: false,
      reuseStagedArtifact: true,
    });
    expect(handlers.installDesktopUpdate).toHaveBeenCalledWith({
      endpoints: ["https://example.com/latest.json"],
      preferredEndpoint: "https://example.com/latest.json",
      expectedVersion: "0.4.21",
      relaunch: false,
      reuseStagedArtifact: true,
    });
    const handoffState = await dispatch("get_desktop_update_handoff_state");
    expect((handoffState as { phase?: string })?.phase).toBe("failed");
    const dismissed = await dispatch("dismiss_desktop_update_handoff_state");
    expect(dismissed).toEqual({ ok: true });
    const openedErrLog = await dispatch("open_desktop_update_error_log_dir");
    expect(openedErrLog).toEqual({ ok: true, path: "C:\\data\\logs", error: null });
    await dispatch("set_tray_badge", { count: 4 });
    await dispatch("send_native_notification", { title: "Hi", body: "Ready" });
    await dispatch("reload_client_ui");
    await dispatch("set_window_appearance", { theme: "dark", bgHex: "#1f1f1f" });
    await dispatch("set_window_appearance", {
      theme: "light",
      bgHex: "#efeff0",
      titleBarBgHex: "#fcfcfc",
      titleBarHeight: 47,
    });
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
    await dispatch("browser_get_bridge_info");
    await dispatch("browser_set_slot_bounds", {
      bounds: { x: 10, y: 20, width: 400, height: 600, visible: true },
    });
    await dispatch("browser_freeze_for_overlay", { seq: 1 });
    await dispatch("browser_restore_from_overlay", {
      seq: 2,
      bounds: { x: 10, y: 20, width: 400, height: 600, visible: true },
    });
    await dispatch("browser_set_devtools", {
      open: true,
      bounds: { x: 10, y: 400, width: 400, height: 220, visible: true },
    });
    await dispatch("browser_direct_action", { action: "stop" });
    await dispatch("browser_submit_http_auth", { requestId: "r1", action: "submit", username: "u", password: "p" });
    await dispatch("browser_vault_status");
    await dispatch("browser_vault_list", { query: "ex" });
    await dispatch("browser_vault_origin_matches", { tabId: "t1" });
    await dispatch("browser_vault_save_offer_respond", { offerId: "o1", decision: "save" });
    await dispatch("browser_vault_autofill", { credentialId: "c1", tabId: "t1" });
    await dispatch("browser_vault_reveal", { id: "c1", fallbackConfirmed: true });
    await dispatch("browser_vault_upsert", { origin: "https://example.com", username: "u", password: "p" });
    await dispatch("browser_vault_delete", { id: "c1" });
    await dispatch("browser_vault_remove_never_save", { origin: "https://example.com" });
    await dispatch("browser_vault_lock");
    await dispatch("browser_vault_unlock");
    await dispatch("browser_vault_set_lock_timeout", { minutes: 15 });
    await dispatch("browser_omnibox_suggest", { query: "ex", limit: 5 });
    await dispatch("browser_import_detect", { jobId: "det-1" });
    await dispatch("browser_import_execute", { browserId: "chrome", profileDirName: "Default", includeBookmarks: true });
    await dispatch("browser_import_execute", {
      jobId: "imp-1",
      targets: [
        { browserId: "chrome", profileDirName: "Default" },
        { browserId: "edge", profileDirName: "Profile 1" },
      ],
      includeCookies: true,
    });
    await dispatch("browser_import_cancel", { jobId: "imp-1" });
    await dispatch("browser_import_files", { passwordsCsv: "url,username,password\n" });
    await dispatch("get_desktop_diagnostics");
    await dispatch("open_log_directory");
    const pickedDir = await dispatch("pick_directory", {
      title: "选择目录",
      defaultPath: "D:\\Games",
      buttonLabel: "选择",
    });

    expect(handlers.stopStaleServerAndRetry).toHaveBeenCalledWith({ pid: 1234 });
    expect(handlers.getDesktopDiagnostics).toHaveBeenCalledTimes(1);
    expect(handlers.openLogDirectory).toHaveBeenCalledTimes(1);
    expect(handlers.pickDirectory).toHaveBeenCalledWith({
      title: "选择目录",
      defaultPath: "D:\\Games",
      buttonLabel: "选择",
    });
    expect(pickedDir).toEqual({ canceled: false, path: "D:\\Games\\Demo" });

    // Omitted pickDirectory handler returns canceled safely
    const minimalDispatch = createDesktopCommandDispatcher({
      ...handlers,
      pickDirectory: undefined,
    });
    expect(await minimalDispatch("pick_directory", {})).toEqual({
      canceled: true,
      path: null,
    });

    expect(handlers.browserSubmitHttpAuth).toHaveBeenCalledTimes(1);
    expect(handlers.browserVaultSetLockTimeout).toHaveBeenCalledWith(15);
    expect(handlers.browserImportExecute).toHaveBeenCalledTimes(2);
    expect(handlers.browserImportCancel).toHaveBeenCalledWith({ jobId: "imp-1" });
    expect(handlers.browserImportFiles).toHaveBeenCalledTimes(1);

    expect(handlers.setTrayBadge).toHaveBeenCalledWith(4);
    expect(handlers.sendNativeNotification).toHaveBeenCalledWith("Hi", "Ready");
    expect(handlers.setWindowAppearance).toHaveBeenCalledWith("dark", "#1f1f1f");
    expect(handlers.setWindowAppearance).toHaveBeenCalledWith("light", "#efeff0", "#fcfcfc", 47);
    expect(handlers.unityAttach).toHaveBeenCalledTimes(2);
    expect(handlers.unityUpdateRect).toHaveBeenCalledWith(sampleRect);
    expect(handlers.browserSetSlotBounds).toHaveBeenCalledTimes(1);
    expect(handlers.browserFreezeForOverlay).toHaveBeenCalledWith(1);
    expect(handlers.browserRestoreFromOverlay).toHaveBeenCalledWith(2, {
      x: 10,
      y: 20,
      width: 400,
      height: 600,
      visible: true,
    });
    expect(handlers.browserSetDevTools).toHaveBeenCalledTimes(1);
    expect(handlers.browserDirectAction).toHaveBeenCalledWith({ action: "stop" });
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
    expect(normalizeHexBackgroundColor("light", "invalid")).toBe("#f1f3f6");
    expect(normalizeHexBackgroundColor("dark", null)).toBe("#141517");
    expect(shouldHideInsteadOfClose(false)).toBe(true);
    expect(shouldHideInsteadOfClose(true)).toBe(false);
  });

  it("aliases electron to the unit-test mock so Vitest never triggers binary downloads", async () => {
    const electronMod = await import("electron");
    expect((electronMod as Record<string, unknown>).__GS_ELECTRON_TEST_MOCK__).toBe(true);
  });
});
