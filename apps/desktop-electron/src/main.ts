import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  Notification,
  app,
  dialog,
  ipcMain,
  net,
  protocol,
  session,
  shell,
} from "electron";
import { ElectronBrowserBridgeServer } from "./browser-bridge-server.js";
import {
  BUILTIN_ELECTRON_BROWSER_PLUGIN_ID,
  migrateLegacyElectronBrowserDataDir,
} from "./browser-data-migration.js";
import { ChromiumBrowserImporter } from "./browser-importer.js";
import { ElectronBrowserManager } from "./browser-manager.js";
import { IPC_INVOKE_CHANNEL, WINDOWS_APP_USER_MODEL_ID } from "./contracts.js";
import {
  createDesktopCommandDispatcher,
  isTrustedMainUiIpcSender,
} from "./ipc-handlers.js";
import { createGracefulQuitCoordinator } from "./lifecycle.js";
import { bootstrapLocalDesktopSession } from "./local-desktop-auth.js";
import { PasswordVaultService } from "./password-vault.js";
import {
  formatFatalBootstrapErrorMessage,
  normalizeWindowsVerbatimPath,
  resolveAccessibleStoragePathsAsync,
  resolveBootstrapStoragePaths,
  resolveCurrentAppBundlePath,
  resolveLocalFallbackDataDir,
  resolveLocalFallbackUserDataDir,
  resolveStudioRoot,
  resolveWebDistDir,
} from "./paths.js";
import {
  ServerManager,
  appendDesktopLaunchLog,
  clearPendingServerUpgradeMarker,
  writePendingServerUpgradeMarker,
} from "./server-manager.js";
import {
  acquireOrHandoffSingleInstance,
  notifyExistingInstanceAt,
  type DesktopInstanceGuard,
} from "./single-instance.js";
import { handleGameStudioProtocolRequest } from "./static-protocol.js";
import { TrayController, installApplicationMenu } from "./tray-and-menu.js";
import {
  UnityNativeSurfaceController,
  tryLoadWindowsProcessSpawner,
} from "./unity-surface.js";
import {
  dismissUpdateHandoffState,
  readUpdateHandoffState,
  reconcileUpdateHandoffStateOnStartup,
} from "./updater-handoff.js";
import {
  checkDesktopUpdate,
  cleanupStaleStagingFiles,
  createElectronNetFetchAdapter,
  installDesktopUpdate,
  resolveControlledTestUpdaterOptions,
} from "./updater.js";
import { WindowController } from "./window-controller.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dirname, "..");

function readAppVersion(): string {
  try {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(APP_DIR, "package.json"), "utf8"),
    ) as { version?: unknown };
    if (typeof pkg.version === "string" && pkg.version.trim()) {
      return pkg.version.trim();
    }
  } catch {
    // ignore
  }
  return app.getVersion() || "0.4.20";
}

// Configure isolated internal-disk userData & plugin profile directory BEFORE app.whenReady()
// (required by Electron 45 / Chromium 156 macOS NetworkService Seatbelt).
// Never synchronously probe /Volumes/... during ESM top-level evaluation; any explicit
// external volume directory is verified asynchronously AFTER app.whenReady().
const BOOTSTRAP_STORAGE = resolveBootstrapStoragePaths({ env: process.env });
const GUI_DATA_DIR = BOOTSTRAP_STORAGE.guiDataDir;
const INITIAL_USER_DATA_DIR = BOOTSTRAP_STORAGE.userDataDir;
try {
  fs.mkdirSync(GUI_DATA_DIR, { recursive: true });
} catch {
  // best-effort
}
if (!BOOTSTRAP_STORAGE.pendingExternalUserDataDir) {
  try {
    fs.mkdirSync(INITIAL_USER_DATA_DIR, { recursive: true });
    migrateLegacyElectronBrowserDataDir(INITIAL_USER_DATA_DIR);
    fs.mkdirSync(
      path.join(INITIAL_USER_DATA_DIR, "plugins", BUILTIN_ELECTRON_BROWSER_PLUGIN_ID, "profiles"),
      {
        recursive: true,
      },
    );
  } catch {
    // best-effort
  }
}
app.setPath("userData", INITIAL_USER_DATA_DIR);
app.setPath("crashDumps", path.join(INITIAL_USER_DATA_DIR, "crash-dumps"));
if (process.platform === "win32" && typeof app.setAppUserModelId === "function") {
  app.setAppUserModelId(WINDOWS_APP_USER_MODEL_ID);
}

// Critical flags for unthrottled background AI Spaces (Phase 2 ready)
app.commandLine.appendSwitch("disable-background-timer-throttling");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");

// Ensure loopback control-plane traffic bypasses env-level HTTP proxies.
for (const key of ["NO_PROXY", "no_proxy"] as const) {
  const existing = (process.env[key] ?? "").trim();
  const parts = existing
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  for (const host of ["127.0.0.1", "localhost", "::1"]) {
    if (!parts.some((p) => p.toLowerCase() === host)) {
      parts.push(host);
    }
  }
  process.env[key] = parts.join(",");
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: "gamestudio",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

app.on("window-all-closed", () => {
  // Keep detached desktop tray app running until user chooses Quit.
});

async function bootstrap(): Promise<void> {
  const appVersion = readAppVersion();
  const forceReplace = process.argv.includes("--replace-existing");
  const startHidden = process.env.GAMESTUDIO_ELECTRON_START_HIDDEN === "1";

  // Single-instance preflight on internal GUI data directory before creating any window.
  const preflight = await notifyExistingInstanceAt(GUI_DATA_DIR, appVersion, forceReplace);
  if (preflight === "FocusExistingAndExit") {
    app.exit(0);
    return;
  }

  await app.whenReady();

  // Probe any explicitly configured external /Volumes/... directories asynchronously after ready.
  const STORAGE = await resolveAccessibleStoragePathsAsync({ env: process.env });
  const DATA_DIR = STORAGE.dataDir;
  const USER_DATA_DIR = STORAGE.userDataDir;
  if (BOOTSTRAP_STORAGE.pendingExternalUserDataDir) {
    try {
      await fs.promises.mkdir(USER_DATA_DIR, { recursive: true });
      migrateLegacyElectronBrowserDataDir(USER_DATA_DIR);
      await fs.promises.mkdir(
        path.join(USER_DATA_DIR, "plugins", BUILTIN_ELECTRON_BROWSER_PLUGIN_ID, "profiles"),
        { recursive: true },
      );
    } catch {
      // best-effort
    }
  }
  if (STORAGE.fallbackNotice) {
    console.warn("[gamestudio-electron] storage fallback:", STORAGE.fallbackNotice);
  }
  if (BOOTSTRAP_STORAGE.migrationHint) {
    appendDesktopLaunchLog(GUI_DATA_DIR, BOOTSTRAP_STORAGE.migrationHint);
  }
  const updaterStagingDir = path.join(USER_DATA_DIR, "updater-staging");
  try {
    const reconciled = reconcileUpdateHandoffStateOnStartup({
      userDataDir: USER_DATA_DIR,
      dataDir: DATA_DIR,
      stagingDir: updaterStagingDir,
      currentVersion: appVersion,
    });
    cleanupStaleStagingFiles(updaterStagingDir, {
      preservePaths: reconciled.preservePaths,
    });
  } catch {
    // best-effort staging reconciliation & cleanup
  }

  const resourceDir = app.isPackaged ? process.resourcesPath : null;
  const effectiveCwd = app.isPackaged ? path.dirname(process.execPath) : process.cwd();
  const resolvedRoot = resolveStudioRoot({
    resourceDir,
    cwd: effectiveCwd,
    exePath: process.execPath,
    isPackaged: app.isPackaged,
    env: process.env,
  });
  const webDevUrl = process.env.GAMESTUDIO_WEB_DEV_URL?.trim() || "";
  const webDistDir = resolveWebDistDir({
    explicitEnv: process.env.GAMESTUDIO_WEB_DIST_DIR ?? null,
    resourceDir,
    studioRoot: resolvedRoot?.root ?? null,
    appDir: APP_DIR,
    exePath: process.execPath,
    isPackaged: app.isPackaged,
  });

  if (!webDevUrl && webDistDir) {
    protocol.handle("gamestudio", (req) =>
      handleGameStudioProtocolRequest(webDistDir, req.url),
    );
  }

  const serverManager = new ServerManager({
    appVersion,
    resourceDir,
    dataDir: DATA_DIR,
    webDistDir,
    env: process.env,
    execPath: process.execPath,
    cwd: effectiveCwd,
    isPackaged: app.isPackaged,
  });
  if (STORAGE.fallbackNotice) {
    const flatNotice = STORAGE.fallbackNotice.replace(/\n/g, " | ");
    appendDesktopLaunchLog(GUI_DATA_DIR, `storage fallback active: ${flatNotice}`);
    if (DATA_DIR !== GUI_DATA_DIR) {
      appendDesktopLaunchLog(DATA_DIR, `storage fallback active: ${flatNotice}`);
    }
  }

  const resolveLoopbackProxy = async (): Promise<string> => {
    try {
      return await session.defaultSession.resolveProxy(
        `http://127.0.0.1:${serverManager.getPort()}`,
      );
    } catch {
      return "unknown";
    }
  };
  serverManager.logStartupEnvironment({
    isPackaged: app.isPackaged,
    proxyForLocalServer: await resolveLoopbackProxy(),
  });
  const unitySurface = new UnityNativeSurfaceController({
    resourceDir,
    appDir: APP_DIR,
  });
  const windowController = new WindowController({
    unitySurface,
    preloadPath: path.join(__dirname, "preload.cjs"),
    startHidden,
    resourceDir,
    appDir: APP_DIR,
  });
  const passwordVault = new PasswordVaultService({
    userDataDir: USER_DATA_DIR,
    fallbackUserDataDir: resolveLocalFallbackUserDataDir(process.env),
  });
  if (passwordVault.getFallbackNotice()) {
    appendDesktopLaunchLog(
      DATA_DIR,
      `password vault fallback: ${passwordVault.getFallbackNotice()!.replace(/\n/g, " | ")}`,
    );
  }
  if (passwordVault.getInitError()) {
    appendDesktopLaunchLog(
      DATA_DIR,
      `password vault degraded: ${passwordVault.getInitError()!.replace(/\n/g, " | ")}`,
    );
  }
  const browserManager = new ElectronBrowserManager({
    userDataDir: USER_DATA_DIR,
    vault: passwordVault,
    userPreloadPath: path.join(__dirname, "browser-user-preload.cjs"),
    host: {
      getMainWindow: () =>
        windowController.getMainWindow() as unknown as ReturnType<
          ConstructorParameters<typeof ElectronBrowserManager>[0]["host"]["getMainWindow"]
        >,
      getNativeWindowHandle: () => windowController.getNativeWindowHandle(),
      bringUnitySurfaceToFront: (nativeHandle) =>
        unitySurface.bringToFront(nativeHandle),
      onUiEvent: (event) => {
        windowController.emitEvent("browser-event", event);
      },
    },
  });
  browserManager.bindPreloadIpc(ipcMain);
  const browserImporter = new ChromiumBrowserImporter({
    userDataDir: USER_DATA_DIR,
    vault: passwordVault,
    setCookies: (cookies, opts) => browserManager.setCookies(cookies, opts),
    onCookiesImported: () => browserManager.reloadUserTabsAfterCookieImport(),
    onProgress: (ev) => {
      windowController.emitEvent("browser-event", {
        kind: "import_progress",
        payload: ev as unknown as Record<string, unknown>,
      });
    },
  });
  const browserBridgeServer = new ElectronBrowserBridgeServer(browserManager);
  windowController.setLifecycleHooks({
    onWindowHide: () => browserManager.setWindowHidden(true),
    onWindowShow: () => browserManager.setWindowHidden(false),
    onWindowMinimize: () => browserManager.setWindowHidden(true),
    onWindowRestore: () => browserManager.setWindowHidden(false),
    onWindowFocus: () => browserManager.setWindowHidden(false),
    onUiReloaded: () => browserManager.resetOverlayState(),
  });
  const bridgeInfo = await browserBridgeServer.start();
  const bridgeInfoFile = process.env.GAMESTUDIO_ELECTRON_BRIDGE_INFO_FILE?.trim();
  if (bridgeInfoFile) {
    fs.mkdirSync(path.dirname(bridgeInfoFile), { recursive: true });
    fs.writeFileSync(bridgeInfoFile, JSON.stringify(bridgeInfo, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
  }

  let instanceGuard: DesktopInstanceGuard | null = null;
  const releaseLock = async () => {
    const g = instanceGuard;
    instanceGuard = null;
    if (g) await g.release();
  };

  const quitKeepServer = () => {
    windowController.setExiting(true);
    app.quit();
  };

  const quitStopServer = () => {
    windowController.setExiting(true);
    serverManager.markUserStopped(true);
    serverManager.stopWatchdog();
    void (async () => {
      await serverManager.tryBootoutLaunchAgent({ explicit: true });
      await serverManager.stopDaemonServerGracefully();
      await releaseLock();
      app.quit();
    })();
  };

  const triggerRestartServer = async () => {
    const info = await serverManager.restartLocalServer();
    if (info.localServerRunning && !info.lastServerError) {
      windowController.emitEvent("local-server-recovered", {
        port: serverManager.getPort(),
      });
    }
    return info;
  };

  // Declare & construct trayController before quitCoordinator so early onQuitForUpdate
  // signals never hit a TDZ ReferenceError inside onBeforeCleanup.
  let trayController: TrayController | null = null;
  trayController = new TrayController({
    onOpenWindow: () => windowController.focus(),
    onReloadUi: () => {
      windowController.focus();
      try {
        windowController.reloadClientUi();
      } catch {
        // ignore if window closed
      }
    },
    onRestartServer: () => {
      void triggerRestartServer().catch(() => undefined);
    },
    onQuitKeepServer: quitKeepServer,
    onQuitStopServer: quitStopServer,
  });

  const quitCoordinator = createGracefulQuitCoordinator({
    timeoutMs: 4000,
    onBeforeCleanup: () => {
      windowController.setExiting(true);
      serverManager.stopWatchdog();
      unitySurface.detach();
      passwordVault.close();
      trayController?.destroy();
    },
    stopBrowserManager: () => browserManager.stopAll(),
    flushMainCookies: () => windowController.flushCookies(),
    stopBrowserBridge: () => browserBridgeServer.stop(),
    releaseInstanceLock: releaseLock,
    exitApp: (code) => app.exit(code),
  });

  const singleInstance = await acquireOrHandoffSingleInstance({
    dataDir: GUI_DATA_DIR,
    appVersion,
    forceReplace,
    onFocus: () => windowController.focus(),
    onQuitForUpdate: () => {
      windowController.hide();
      void quitCoordinator.shutdownAndExit(0);
    },
  });
  if (singleInstance.outcome === "handed_off") {
    windowController.setExiting(true);
    app.exit(0);
    return;
  }
  instanceGuard = singleInstance.guard;

  const dispatchCommand = createDesktopCommandDispatcher({
    getRuntimeInfo: () => serverManager.buildRuntimeInfo(),
    ensureLocalServer: async () => {
      const res = await serverManager.ensureLocalServer();
      if (
        res.started &&
        res.runtimeInfo.localServerRunning &&
        !res.runtimeInfo.lastServerError
      ) {
        windowController.emitEvent("local-server-recovered", {
          port: serverManager.getPort(),
        });
      }
      return res.runtimeInfo;
    },
    restartLocalServer: triggerRestartServer,
    stopStaleServerAndRetry: async (args) => {
      const res = await serverManager.stopStaleServerAndRetry(args);
      if (res.runtimeInfo.localServerRunning && !res.runtimeInfo.lastServerError) {
        windowController.emitEvent("local-server-recovered", {
          port: serverManager.getPort(),
        });
      }
      return res.runtimeInfo;
    },
    relaunchClientOnly: async () => {
      await browserManager.flushCookies();
      await windowController.relaunchInPlace({
        dataDir: GUI_DATA_DIR,
        userDataDir: USER_DATA_DIR,
        stagingDir: updaterStagingDir,
        resourceDir,
        studioRoot: resolvedRoot?.root ?? null,
        nativeSpawner:
          process.platform === "win32"
            ? tryLoadWindowsProcessSpawner({ resourceDir, appDir: APP_DIR }).spawner
            : null,
        releaseInstanceLock: releaseLock,
        shutdownAndExit: (code) => {
          void quitCoordinator.shutdownAndExit(code);
        },
      });
    },
    bootstrapLocalDesktopSession: (args) =>
      bootstrapLocalDesktopSession(args, {
        getPort: () => serverManager.getPort(),
        guiDataDir: GUI_DATA_DIR,
        getDataDir: () => serverManager.getDataDir(),
        env: process.env,
        ensureLocalServer: () => serverManager.ensureLocalServer(),
      }),
    getDesktopDiagnostics: async () =>
      serverManager.collectDiagnostics({
        isPackaged: app.isPackaged,
        electronVersion: process.versions.electron || "",
        chromeVersion: process.versions.chrome || "",
        proxyForLocalServer: await resolveLoopbackProxy(),
      }),
    openLogDirectory: async () => {
      try {
        fs.mkdirSync(DATA_DIR, { recursive: true });
        const errMsg = await shell.openPath(DATA_DIR);
        return { ok: !errMsg, path: DATA_DIR, error: errMsg || null };
      } catch (err) {
        return {
          ok: false,
          path: DATA_DIR,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
    pickDirectory: async (args) => {
      const properties: Array<"openDirectory" | "createDirectory"> = [
        "openDirectory",
        "createDirectory",
      ];
      let validDefaultPath: string | undefined;
      if (args.defaultPath) {
        const candidate = normalizeWindowsVerbatimPath(args.defaultPath.trim());
        try {
          if (candidate && fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
            validDefaultPath = candidate;
          }
        } catch {
          validDefaultPath = undefined;
        }
      }
      const options: Electron.OpenDialogOptions = {
        properties,
        ...(args.title ? { title: args.title } : {}),
        ...(args.buttonLabel ? { buttonLabel: args.buttonLabel } : {}),
        ...(validDefaultPath ? { defaultPath: validDefaultPath } : {}),
      };
      const parentWin = windowController.getMainWindow();
      const result =
        parentWin && !parentWin.isDestroyed()
          ? await dialog.showOpenDialog(parentWin, options)
          : await dialog.showOpenDialog(options);
      if (result.canceled || !result.filePaths[0]) {
        return { canceled: true, path: null };
      }
      return {
        canceled: false,
        path: normalizeWindowsVerbatimPath(result.filePaths[0]),
      };
    },
    checkDesktopUpdate: (endpoints) =>
      checkDesktopUpdate(endpoints, {
        currentVersion: appVersion,
        fetchImpl: createElectronNetFetchAdapter(net),
      }),
    installDesktopUpdate: (args) => {
      const testOverrides = resolveControlledTestUpdaterOptions(process.env, args.endpoints);
      return installDesktopUpdate(args, {
        currentVersion: appVersion,
        ...(testOverrides.allowed && testOverrides.publicKeyOverride
          ? {
              publicKey: testOverrides.publicKeyOverride,
              publicKeyOnlyForLoopbackDownload: true,
            }
          : {}),
        ...(testOverrides.allowed && testOverrides.idleTimeoutMsOverride !== undefined
          ? { idleTimeoutMs: testOverrides.idleTimeoutMsOverride }
          : {}),
        ...(testOverrides.allowed && testOverrides.maxRetriesOverride !== undefined
          ? { maxRetries: testOverrides.maxRetriesOverride }
          : {}),
        ...(testOverrides.allowed && testOverrides.handoffTimeoutMsOverride !== undefined
          ? { handoffTimeoutMs: testOverrides.handoffTimeoutMsOverride }
          : {}),
        ...(testOverrides.allowed && testOverrides.forceHandoffSpawnFail
          ? { forceHandoffSpawnFail: true }
          : {}),
        userDataDir: USER_DATA_DIR,
        dataDir: DATA_DIR,
        resourceDir,
        studioRoot: resolvedRoot?.root ?? null,
        nativeSpawner:
          process.platform === "win32"
            ? tryLoadWindowsProcessSpawner({ resourceDir, appDir: APP_DIR }).spawner
            : null,
        stagingDir: updaterStagingDir,
        targetAppPath:
          testOverrides.allowed && testOverrides.targetAppPathOverride
            ? testOverrides.targetAppPathOverride
            : resolveCurrentAppBundlePath(process.execPath),
        fetchImpl: createElectronNetFetchAdapter(net),
        onProgress: (ev) => windowController.emitEvent("desktop-update-progress", ev),
        setUpdating: (val) => serverManager.setUpdating(val),
        writeUpgradeMarker: (ver) => writePendingServerUpgradeMarker(DATA_DIR, ver),
        clearUpgradeMarker: () => clearPendingServerUpgradeMarker(DATA_DIR),
        stopLocalServerBeforeInstall: async () => {
          await serverManager.stopLocalServerBeforeDesktopUpdate();
        },
        ...(testOverrides.allowed && testOverrides.captureInstallerFile
          ? {
              runWindowsInstaller: async (installerPath: string) => {
                const capturePath = testOverrides.captureInstallerFile!;
                fs.mkdirSync(path.dirname(capturePath), { recursive: true });
                const buf = fs.readFileSync(installerPath);
                const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
                fs.writeFileSync(
                  capturePath,
                  JSON.stringify(
                    {
                      installerPath,
                      exists: true,
                      sizeBytes: buf.length,
                      sha256,
                      capturedAt: new Date().toISOString(),
                    },
                    null,
                    2,
                  ),
                  "utf8",
                );
              },
            }
          : {}),
        prepareBeforeExternalInstaller: async () => {
          await browserManager.flushCookies().catch(() => undefined);
          await releaseLock().catch(() => undefined);
        },
        quitForExternalInstaller: () => {
          setTimeout(() => {
            void quitCoordinator.shutdownAndExit(0);
          }, 30);
        },
      });
    },
    getDesktopUpdateHandoffState: () => readUpdateHandoffState(USER_DATA_DIR),
    dismissDesktopUpdateHandoffState: () => {
      const res = dismissUpdateHandoffState(USER_DATA_DIR);
      try {
        cleanupStaleStagingFiles(updaterStagingDir, { maxAgeMs: 60 * 60 * 1000 });
      } catch {
        // best-effort
      }
      return res;
    },
    openDesktopUpdateErrorLogDir: async () => {
      const logsDir = path.join(DATA_DIR, "logs");
      try {
        fs.mkdirSync(logsDir, { recursive: true });
        const errMsg = await shell.openPath(logsDir);
        return { ok: !errMsg, path: logsDir, error: errMsg || null };
      } catch (err) {
        return {
          ok: false,
          path: logsDir,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
    setTrayBadge: (count) => trayController?.setBadge(count),
    sendNativeNotification: (title, body) => {
      try {
        if (Notification.isSupported()) {
          new Notification({ title, body }).show();
        }
      } catch {
        // ignore notification errors on headless/restricted sessions
      }
    },
    reloadClientUi: async () => {
      windowController.reloadClientUi();
    },
    setWindowAppearance: (theme, bgHex, titleBarBgHex, titleBarHeight) => {
      windowController.setWindowAppearance(theme, bgHex, titleBarBgHex, titleBarHeight);
    },
    unityCapabilities: () => unitySurface.capabilities(),
    unityAttach: (params) =>
      unitySurface.attach(params, windowController.getNativeWindowHandle()),
    unityUpdateRect: (rect) =>
      unitySurface.updateRect(rect, windowController.getNativeWindowHandle()),
    unityDetach: () => unitySurface.detach(),
    browserGetBridgeInfo: () => browserBridgeServer.getBridgeInfo(),
    browserSetSlotBounds: (bounds) => browserManager.setSlotBounds(bounds),
    browserFreezeForOverlay: (seq) => browserManager.freezeForOverlay(seq),
    browserRestoreFromOverlay: (seq, bounds) =>
      browserManager.restoreFromOverlay(seq, bounds),
    browserSetDevTools: (args) => browserManager.setDevTools(args),
    browserDirectAction: (args) => browserManager.directAction(args),
    browserSubmitHttpAuth: (args) => browserManager.submitHttpAuth(args),
    browserVaultStatus: () => passwordVault.getStatus(),
    browserVaultList: (query) => ({
      credentials: passwordVault.listSummaries(query),
      neverSaveOrigins: passwordVault.listNeverSaveOrigins(),
      status: passwordVault.getStatus(),
    }),
    browserVaultOriginMatches: (tabId) => browserManager.getOriginMatchesForTab(tabId),
    browserVaultSaveOfferRespond: (args) => browserManager.respondToSaveOffer(args),
    browserVaultAutofill: (args) => browserManager.autofillCredential(args),
    browserVaultReveal: (args) => passwordVault.revealCredential(args.id, args),
    browserVaultUpsert: (args) => {
      const res = passwordVault.saveOrUpdateCredential({
        ...(args.id ? { id: args.id } : {}),
        origin: args.origin,
        username: args.username,
        password: args.password,
        note: args.note,
        source: "manual",
      });
      windowController.emitEvent("browser-event", { kind: "vault_state_changed" });
      return res;
    },
    browserVaultDelete: (id) => {
      const deleted = passwordVault.deleteCredential(id);
      if (deleted) {
        windowController.emitEvent("browser-event", { kind: "vault_state_changed" });
      }
      return { deleted };
    },
    browserVaultRemoveNeverSave: (origin) => {
      const removed = passwordVault.removeNeverSaveOrigin(origin);
      if (removed) {
        windowController.emitEvent("browser-event", { kind: "vault_state_changed" });
      }
      return { removed };
    },
    browserVaultLock: () => {
      const st = passwordVault.lock();
      windowController.emitEvent("browser-event", { kind: "vault_state_changed" });
      return st;
    },
    browserVaultUnlock: () => {
      const st = passwordVault.unlock();
      windowController.emitEvent("browser-event", { kind: "vault_state_changed" });
      return st;
    },
    browserVaultSetLockTimeout: (minutes) => passwordVault.setLockTimeoutMin(minutes),
    browserOmniboxSuggest: (args) => ({
      suggestions: passwordVault.queryOmniboxSuggestions(args.query, args.limit),
    }),
    browserImportDetect: async (args) => ({
      browsers: await browserImporter.detectChromiumProfilesAsync({ jobId: args?.jobId }),
    }),
    browserImportExecute: (args) => browserImporter.importFromChromiumProfiles(args),
    browserImportCancel: (args) => ({
      cancelled: browserImporter.cancelJob(args?.jobId),
    }),
    browserImportFiles: (args) => browserImporter.importFallbackFiles(args),
  });

  ipcMain.handle(IPC_INVOKE_CHANNEL, (event, command: unknown, args?: unknown) => {
    const cmdName = String(command ?? "");
    if (
      cmdName === "bootstrap_local_desktop_session" ||
      cmdName === "refresh_local_desktop_session"
    ) {
      const mainWc = windowController.getUiView()?.webContents;
      if (!isTrustedMainUiIpcSender(event.sender, mainWc, webDevUrl)) {
        throw new Error(`Forbidden IPC sender for ${cmdName}`);
      }
    }
    return dispatchCommand(cmdName, args);
  });

  installApplicationMenu({
    onOpenWindow: () => windowController.focus(),
    onReloadUi: () => {
      try {
        windowController.reloadClientUi();
      } catch {
        // ignore
      }
    },
    onRestartServer: () => {
      void triggerRestartServer().catch(() => undefined);
    },
    onQuitKeepServer: quitKeepServer,
    onQuitStopServer: quitStopServer,
  });

  trayController.init({ resourceDir, appDir: APP_DIR });

  const initialUrl = webDevUrl || "gamestudio://localhost/";
  windowController.createMainWindow(initialUrl);

  const startupStorageWarning = [
    STORAGE.fallbackNotice,
    passwordVault.getFallbackNotice(),
    passwordVault.getInitError(),
  ]
    .filter(Boolean)
    .join("\n\n");
  if (
    startupStorageWarning &&
    !startHidden &&
    process.env.GAMESTUDIO_SUPPRESS_STARTUP_DIALOGS !== "1"
  ) {
    const launchLogPath = path.join(DATA_DIR, "desktop-launch.log");
    const canOpenPrivacy = process.platform === "darwin";
    void dialog
      .showMessageBox({
        type: "warning",
        title: "GameStudio 数据目录访问受限",
        message: "检测到默认数据目录暂不可写，应用已降级或切换至本地目录继续运行。",
        detail: `${startupStorageWarning}\n\n诊断日志：${launchLogPath}`,
        buttons: canOpenPrivacy ? ["打开系统隐私设置", "继续使用"] : ["知道了"],
        defaultId: canOpenPrivacy ? 1 : 0,
        cancelId: canOpenPrivacy ? 1 : 0,
      })
      .then((choice) => {
        if (canOpenPrivacy && choice.response === 0) {
          void shell.openExternal(
            "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders",
          );
        }
      })
      .catch(() => undefined);
  }

  // Kick off local server bootstrap and watchdog asynchronously without blocking window paint.
  void serverManager
    .ensureLocalServer()
    .then((res) => {
      if (res.runtimeInfo.localServerRunning && !res.runtimeInfo.lastServerError) {
        windowController.emitEvent("local-server-recovered", {
          port: serverManager.getPort(),
        });
      }
    })
    .catch(() => undefined);

  serverManager.startWatchdog((port) => {
    windowController.emitEvent("local-server-recovered", { port });
  }, 5000);

  app.on("activate", () => {
    windowController.focus();
  });

  app.on("before-quit", (ev) => {
    quitCoordinator.handleBeforeQuit(ev);
  });
  for (const sig of ["SIGTERM", "SIGINT"] as const) {
    process.on(sig, () => {
      void quitCoordinator.shutdownAndExit(0);
    });
  }
}

void bootstrap().catch((err) => {
  const stack = err instanceof Error ? err.stack || err.message : String(err);
  let logPath = path.join(GUI_DATA_DIR, "desktop-launch.log");
  try {
    appendDesktopLaunchLog(GUI_DATA_DIR, `fatal bootstrap error: ${stack}`);
  } catch {
    try {
      const fbDir = resolveLocalFallbackDataDir(process.env);
      appendDesktopLaunchLog(fbDir, `fatal bootstrap error: ${stack}`);
      logPath = path.join(fbDir, "desktop-launch.log");
    } catch {
      // ignore
    }
  }
  console.error("[gamestudio-electron] fatal bootstrap error:", err);
  if (
    process.env.GAMESTUDIO_ELECTRON_START_HIDDEN !== "1" &&
    process.env.GAMESTUDIO_SUPPRESS_STARTUP_DIALOGS !== "1"
  ) {
    try {
      const formatted = formatFatalBootstrapErrorMessage(err, logPath);
      dialog.showErrorBox(formatted.title, formatted.detail);
    } catch {
      // ignore dialog errors
    }
  }
  app.exit(1);
});
