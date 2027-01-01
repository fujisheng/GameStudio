#!/usr/bin/env node
/**
 * Windows x64 Electron packager + NSIS installer builder + Minisign signer.
 * Uses the exact same staged payload layout as `package-mac.mjs` and emits
 * `GameStudio_<version>_x64-setup.exe` (+ `.sig`), matching
 * `scripts/assemble-github-release.mjs` and `src/updater.ts`.
 *
 * NOTE: Runtime execution requires Windows x64 (`makensis.exe` + Electron win32 dist);
 * `generateWindowsNsisScript` is exported for unit testing on macOS/Linux.
 */
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { stageDesktopServerRuntime } from "../../../scripts/stage-desktop-server.mjs";
import { WINDOWS_ICON_SIZES, parseIcoDirectory } from "./generate-icons.mjs";
import { signFileWithMinisign } from "./sign-minisign.mjs";

export { WINDOWS_ICON_SIZES, parseIcoDirectory };

const require = createRequire(import.meta.url);
const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(APP_DIR, "../..");
const DEFAULT_OUT_DIR = path.join(REPO_ROOT, "artifacts", "desktop-electron");

export const WINDOWS_APP_USER_MODEL_ID = "com.gamestudio.workbench";

export function resolveWindowsShortcutHelperPath(appDir = APP_DIR) {
  return path.join(appDir, "scripts", "windows-shortcuts.ps1");
}

export function resolveWindowsCleanupHelperPath(appDir = APP_DIR) {
  return path.join(appDir, "scripts", "windows-cleanup-servers.ps1");
}

export function resolveWindowsIconAssetPath(_repoRoot = REPO_ROOT, appDir = APP_DIR) {
  return path.join(appDir, "assets", "icon.ico");
}

export function formatWindowsNumericVersion(version) {
  const cleaned = String(version || "0.0.0").trim().split("-")[0] || "0.0.0";
  const parts = cleaned
    .split(".")
    .map((seg) => {
      const n = Number.parseInt(seg, 10);
      return Number.isFinite(n) && n >= 0 ? Math.min(65535, n) : 0;
    });
  while (parts.length < 4) parts.push(0);
  return parts.slice(0, 4).join(".");
}

export async function patchWindowsExecutableResources(exePath, opts = {}) {
  const productName = String(opts.productName || "GameStudio");
  const version = String(opts.version || "0.5.1");
  const numericVersion = formatWindowsNumericVersion(version);
  const iconPath = opts.iconPath || "";
  if (!iconPath) {
    throw new Error("patchWindowsExecutableResources requires iconPath");
  }
  const rceditFn = opts.rceditFn ?? (await import("rcedit")).rcedit;
  if (typeof rceditFn !== "function") {
    throw new Error("rcedit function unavailable");
  }
  await rceditFn(exePath, {
    icon: iconPath,
    "file-version": numericVersion,
    "product-version": numericVersion,
    "version-string": {
      CompanyName: productName,
      FileDescription: productName,
      InternalName: productName,
      OriginalFilename: `${productName}.exe`,
      ProductName: productName,
    },
  });
}

export function resolveWindowsElectronDir(searchPaths = [APP_DIR, REPO_ROOT]) {
  const electronPkgPath = require.resolve("electron/package.json", { paths: searchPaths });
  return path.join(path.dirname(electronPkgPath), "dist");
}

function escapeNsis(value) {
  return String(value).replace(/\$/g, "$$").replace(/"/g, "$\\\"");
}

function buildWindowsCleanupStaleServersNsisLine(
  productName,
  cleanupHelperPath,
  includeLegacyDir,
) {
  const invokeWithLegacy = [
    `StrCmp $LEGACY_TAURI_DIR "" gs_cleanup_no_legacy`,
    `    nsExec::ExecToLog 'powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "$PLUGINSDIR\\gs-cleanup-servers.ps1" -InstDir "$INSTDIR" -ProductName "${escapeNsis(productName)}" -LegacyDir "$LEGACY_TAURI_DIR"'`,
    `    Goto gs_cleanup_done`,
    `  gs_cleanup_no_legacy:`,
    `    nsExec::ExecToLog 'powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "$PLUGINSDIR\\gs-cleanup-servers.ps1" -InstDir "$INSTDIR" -ProductName "${escapeNsis(productName)}"'`,
    `  gs_cleanup_done:`,
  ].join("\n  ");
  const invokeWithoutLegacy = `nsExec::ExecToLog 'powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "$PLUGINSDIR\\gs-cleanup-servers.ps1" -InstDir "$INSTDIR" -ProductName "${escapeNsis(productName)}"'`;
  return [
    `nsExec::ExecToLog 'taskkill /IM "${escapeNsis(productName)}.exe" /F'`,
    `nsExec::ExecToLog 'taskkill /IM "gamestudio-desktop.exe" /F /T'`,
    `InitPluginsDir`,
    `File "/oname=$PLUGINSDIR\\gs-cleanup-servers.ps1" "${escapeNsis(cleanupHelperPath)}"`,
    includeLegacyDir ? invokeWithLegacy : invokeWithoutLegacy,
  ].join("\n  ");
}

export function generateWindowsNsisScript(opts) {
  const version = String(opts.version || "0.4.20");
  const archTag = opts.archTag || "x64";
  const stageDir = opts.stageDir;
  const outExe = opts.outExe;
  const iconPath = opts.iconPath || "";
  const productName = opts.productName || "GameStudio";
  const appUserModelId = String(opts.appUserModelId || WINDOWS_APP_USER_MODEL_ID);
  const shortcutHelperPath = String(
    opts.shortcutHelperPath || resolveWindowsShortcutHelperPath(),
  );
  const cleanupHelperPath = String(
    opts.cleanupHelperPath || resolveWindowsCleanupHelperPath(),
  );

  const iconLines = iconPath
    ? [
        `!define MUI_ICON "${escapeNsis(iconPath)}"`,
        `!define MUI_UNICON "${escapeNsis(iconPath)}"`,
      ].join("\n")
    : "";

  const installCleanupLines = buildWindowsCleanupStaleServersNsisLine(
    productName,
    cleanupHelperPath,
    true,
  );
  const uninstallCleanupLines = buildWindowsCleanupStaleServersNsisLine(
    productName,
    cleanupHelperPath,
    false,
  );

  return `Unicode true
!include "MUI2.nsh"
!include "FileFunc.nsh"
Name "${escapeNsis(productName)} ${escapeNsis(version)}"
OutFile "${escapeNsis(outExe)}"
InstallDir "$LOCALAPPDATA\\Programs\\${escapeNsis(productName)}"
InstallDirRegKey HKCU "Software\\${escapeNsis(productName)}" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma
${iconLines}

!define APP_EXE "${escapeNsis(productName)}.exe"
!define APP_USER_MODEL_ID "${escapeNsis(appUserModelId)}"
!define UNINSTALL_KEY "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${escapeNsis(productName)}"
Var LEGACY_TAURI_DIR

!macro CleanupLegacyTauriDir LEGACY_DIR UID
  Push $R4
  Push $R5
  Push $R6
  StrCpy $R4 "$\{LEGACY_DIR}"
  ; Strip optional surrounding quotes
  StrLen $R5 $R4
  IntCmp $R5 2 legacy_strip_done_$\{UID} legacy_strip_done_$\{UID} 0
  StrCpy $R6 $R4 1
  StrCmp $R6 '"' 0 legacy_strip_done_$\{UID}
  StrCpy $R4 $R4 "" 1
  StrCpy $R6 $R4 1 -1
  StrCmp $R6 '"' 0 legacy_strip_done_$\{UID}
  StrCpy $R4 $R4 -1
  legacy_strip_done_$\{UID}:
  ; Normalize trailing backslashes
  StrLen $R5 $R4
  IntCmp $R5 0 legacy_skip_$\{UID} legacy_skip_$\{UID}
  legacy_trim_$\{UID}:
    StrCpy $R6 $R4 1 -1
    StrCmp $R6 "\\" 0 legacy_trimmed_$\{UID}
    StrCpy $R4 $R4 -1
    StrLen $R5 $R4
    IntCmp $R5 0 legacy_skip_$\{UID} legacy_skip_$\{UID} legacy_trim_$\{UID}
  legacy_trimmed_$\{UID}:
  ; Only remove legacy dir AFTER new install succeeds and both marker checks pass
  IfFileExists "$INSTDIR\\$\{APP_EXE}" 0 legacy_skip_$\{UID}
  IfFileExists "$INSTDIR\\Uninstall.exe" 0 legacy_skip_$\{UID}
  IfFileExists "$R4\\gamestudio-desktop.exe" 0 legacy_skip_$\{UID}
  IfFileExists "$R4\\$\{APP_EXE}" legacy_skip_$\{UID} 0
  ; Guard against deleting new $INSTDIR, user data, profile root, localappdata root, or ancestor of $INSTDIR
  StrCmp $R4 "$INSTDIR" legacy_skip_$\{UID}
  StrCmp $R4 "$PROFILE\\.gamestudio" legacy_skip_$\{UID}
  StrCmp $R4 "$PROFILE" legacy_skip_$\{UID}
  StrCmp $R4 "$LOCALAPPDATA" legacy_skip_$\{UID}
  StrLen $R5 $R4
  IntCmp $R5 3 legacy_skip_$\{UID} legacy_skip_$\{UID} 0
  StrCpy $R6 "$INSTDIR" $R5
  StrCmp $R6 "$R4" 0 legacy_safe_$\{UID}
    StrCpy $R6 "$INSTDIR" 1 $R5
    StrCmp $R6 "\\" legacy_skip_$\{UID}
  legacy_safe_$\{UID}:
  RMDir /r "$R4"
  legacy_skip_$\{UID}:
  Pop $R6
  Pop $R5
  Pop $R4
!macroend

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\\$\{APP_EXE}"
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "SimpChinese"

Section "Install"
  ; Capture legacy Tauri 0.4.x InstallLocation BEFORE overwriting HKCU Uninstall keys.
  ReadRegStr $LEGACY_TAURI_DIR HKCU "$\{UNINSTALL_KEY}" "InstallLocation"
  ; Strip optional surrounding quotes from legacy InstallLocation before passing to helpers
  Push $R5
  Push $R6
  StrLen $R5 $LEGACY_TAURI_DIR
  IntCmp $R5 2 legacy_reg_strip_done legacy_reg_strip_done 0
  StrCpy $R6 $LEGACY_TAURI_DIR 1
  StrCmp $R6 '"' 0 legacy_reg_strip_done
  StrCpy $LEGACY_TAURI_DIR $LEGACY_TAURI_DIR "" 1
  StrCpy $R6 $LEGACY_TAURI_DIR 1 -1
  StrCmp $R6 '"' 0 legacy_reg_strip_done
  StrCpy $LEGACY_TAURI_DIR $LEGACY_TAURI_DIR -1
  legacy_reg_strip_done:
  StrLen $R5 $LEGACY_TAURI_DIR
  IntCmp $R5 0 legacy_reg_trim_done legacy_reg_trim_done
  legacy_reg_trim_loop:
    StrCpy $R6 $LEGACY_TAURI_DIR 1 -1
    StrCmp $R6 "\\" 0 legacy_reg_trim_done
    StrCpy $LEGACY_TAURI_DIR $LEGACY_TAURI_DIR -1
    StrLen $R5 $LEGACY_TAURI_DIR
    IntCmp $R5 0 legacy_reg_trim_done legacy_reg_trim_done legacy_reg_trim_loop
  legacy_reg_trim_done:
  Pop $R6
  Pop $R5

  ; Ensure any running GameStudio.exe, legacy gamestudio-desktop.exe, bundled node.exe, and legacy Tauri/server-runtime node.exe exit before overwriting files.
  ${installCleanupLines}
  Sleep 500

  SetOutPath "$INSTDIR"
  File /r "${escapeNsis(stageDir)}\\*.*"

  WriteUninstaller "$INSTDIR\\Uninstall.exe"
  WriteRegStr HKCU "Software\\${escapeNsis(productName)}" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "$\{UNINSTALL_KEY}" "DisplayName" "${escapeNsis(productName)}"
  WriteRegStr HKCU "$\{UNINSTALL_KEY}" "DisplayVersion" "${escapeNsis(version)}"
  WriteRegStr HKCU "$\{UNINSTALL_KEY}" "Publisher" "${escapeNsis(productName)}"
  WriteRegStr HKCU "$\{UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\\Uninstall.exe"'
  WriteRegStr HKCU "$\{UNINSTALL_KEY}" "DisplayIcon" '"$INSTDIR\\$\{APP_EXE}",0'
  WriteRegStr HKCU "$\{UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  DeleteRegValue HKCU "$\{UNINSTALL_KEY}" "MainBinaryName"
  $\{GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  WriteRegDWORD HKCU "$\{UNINSTALL_KEY}" "EstimatedSize" $0
  WriteRegDWORD HKCU "$\{UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "$\{UNINSTALL_KEY}" "NoRepair" 1

  Delete "$SMPROGRAMS\\${escapeNsis(productName)}.lnk"
  CreateDirectory "$SMPROGRAMS\\${escapeNsis(productName)}"
  CreateShortcut "$SMPROGRAMS\\${escapeNsis(productName)}\\${escapeNsis(productName)}.lnk" "$INSTDIR\\$\{APP_EXE}" "" "$INSTDIR\\$\{APP_EXE}" 0
  CreateShortcut "$DESKTOP\\${escapeNsis(productName)}.lnk" "$INSTDIR\\$\{APP_EXE}" "" "$INSTDIR\\$\{APP_EXE}" 0

  ; Clean legacy Tauri 0.4.x install directory only after the new install & uninstaller exist.
  !insertmacro CleanupLegacyTauriDir "$LOCALAPPDATA\\${escapeNsis(productName)}" "default"
  !insertmacro CleanupLegacyTauriDir "$LEGACY_TAURI_DIR" "reg"
  IfFileExists "$INSTDIR\\$\{APP_EXE}" 0 +2
    Delete "$INSTDIR\\gamestudio-desktop.exe"

  ; Remove legacy/conflicting shortcuts, repair taskbar pin, and stamp System.AppUserModel.ID via COM helper.
  InitPluginsDir
  File "/oname=$PLUGINSDIR\\gs-shortcuts.ps1" "${escapeNsis(shortcutHelperPath)}"
  StrCmp $LEGACY_TAURI_DIR "" shortcuts_no_legacy
    nsExec::ExecToLog 'powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "$PLUGINSDIR\\gs-shortcuts.ps1" -Action install -InstDir "$INSTDIR" -ProductName "${escapeNsis(productName)}" -AppExe "${escapeNsis(productName)}.exe" -AppId "${escapeNsis(appUserModelId)}" -LegacyDir "$LEGACY_TAURI_DIR"'
    Goto shortcuts_done
  shortcuts_no_legacy:
    nsExec::ExecToLog 'powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "$PLUGINSDIR\\gs-shortcuts.ps1" -Action install -InstDir "$INSTDIR" -ProductName "${escapeNsis(productName)}" -AppExe "${escapeNsis(productName)}.exe" -AppId "${escapeNsis(appUserModelId)}"'
  shortcuts_done:

  ; In passive silent upgrade (/S), relaunch the updated app automatically unless /NORUN was passed.
  IfSilent 0 skip_silent_launch
    ClearErrors
    Push $R0
    Push $R1
    $\{GetParameters} $R0
    $\{GetOptions} $R0 "/NORUN" $R1
    IfErrors 0 skip_exec_after_silent
      Exec '"$INSTDIR\\$\{APP_EXE}" --replace-existing'
    skip_exec_after_silent:
    Pop $R1
    Pop $R0
  skip_silent_launch:
SectionEnd

Section "Uninstall"
  ${uninstallCleanupLines}
  Sleep 500
  Delete "$SMPROGRAMS\\${escapeNsis(productName)}.lnk"
  Delete "$DESKTOP\\${escapeNsis(productName)}.lnk"
  RMDir /r "$SMPROGRAMS\\${escapeNsis(productName)}"
  InitPluginsDir
  File "/oname=$PLUGINSDIR\\gs-shortcuts.ps1" "${escapeNsis(shortcutHelperPath)}"
  nsExec::ExecToLog 'powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "$PLUGINSDIR\\gs-shortcuts.ps1" -Action uninstall -InstDir "$INSTDIR" -ProductName "${escapeNsis(productName)}" -AppExe "${escapeNsis(productName)}.exe" -AppId "${escapeNsis(appUserModelId)}"'
  DeleteRegKey HKCU "$\{UNINSTALL_KEY}"
  DeleteRegKey HKCU "Software\\${escapeNsis(productName)}"
  RMDir /r "$INSTDIR"
SectionEnd
; arch=${escapeNsis(archTag)}
`;
}

function findMakensis() {
  const candidates = [
    process.env.MAKENSIS_PATH?.trim() || "",
    "makensis",
    "C:\\Program Files (x86)\\NSIS\\makensis.exe",
    "C:\\Program Files\\NSIS\\makensis.exe",
  ].filter(Boolean);
  for (const bin of candidates) {
    try {
      execFileSync(bin, ["/VERSION"], { stdio: "ignore", windowsHide: true });
      return bin;
    } catch {
      // try next
    }
  }
  throw new Error("Could not find makensis.exe (install NSIS or set MAKENSIS_PATH)");
}

function parseArgs(argv) {
  const opts = {
    outputDir: DEFAULT_OUT_DIR,
    serverRuntimeDir: "",
    skipServerRuntime: false,
    skipBuild: false,
    sign: false,
    keyFile: "",
    publicKey: "",
    dryRunNsi: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if ((arg === "--output" || arg === "-o") && argv[i + 1]) {
      opts.outputDir = path.resolve(argv[++i]);
    } else if (arg === "--server-runtime" && argv[i + 1]) {
      opts.serverRuntimeDir = path.resolve(argv[++i]);
    } else if (arg === "--skip-server-runtime") {
      opts.skipServerRuntime = true;
    } else if (arg === "--skip-build") {
      opts.skipBuild = true;
    } else if (arg === "--sign") {
      opts.sign = true;
    } else if (arg === "--key-file" && argv[i + 1]) {
      opts.keyFile = path.resolve(argv[++i]);
    } else if (arg === "--public-key" && argv[i + 1]) {
      opts.publicKey = argv[++i];
    } else if (arg === "--dry-run-nsi") {
      opts.dryRunNsi = true;
    }
  }
  return opts;
}

function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const pkg = JSON.parse(fs.readFileSync(path.join(APP_DIR, "package.json"), "utf8"));
  const version = String(pkg.version || "0.4.20");
  const archTag = "x64";

  fs.mkdirSync(opts.outputDir, { recursive: true });
  const stageDir = path.join(opts.outputDir, "win-unpacked");
  const outExe = path.join(opts.outputDir, `GameStudio_${version}_${archTag}-setup.exe`);
  const nsiPath = path.join(opts.outputDir, "GameStudio.nsi");
  const iconSrc = resolveWindowsIconAssetPath(REPO_ROOT, APP_DIR);
  const shortcutHelperPath = resolveWindowsShortcutHelperPath(APP_DIR);
  if (!fs.existsSync(shortcutHelperPath)) {
    throw new Error(`Missing Windows shortcut helper: ${shortcutHelperPath}`);
  }
  const cleanupHelperPath = resolveWindowsCleanupHelperPath(APP_DIR);
  if (!fs.existsSync(cleanupHelperPath)) {
    throw new Error(`Missing Windows cleanup helper: ${cleanupHelperPath}`);
  }

  if (opts.dryRunNsi) {
    const script = generateWindowsNsisScript({
      version,
      archTag,
      stageDir,
      outExe,
      iconPath: fs.existsSync(iconSrc) ? iconSrc : "",
      appUserModelId: WINDOWS_APP_USER_MODEL_ID,
      shortcutHelperPath,
      cleanupHelperPath,
    });
    fs.writeFileSync(nsiPath, script, "utf8");
    console.log(JSON.stringify({ ok: true, dryRun: true, nsiPath, outExe }, null, 2));
    return;
  }

  if (process.platform !== "win32") {
    throw new Error(`package-win.mjs must run on Windows (got ${process.platform}; pass --dry-run-nsi to render NSI only)`);
  }

  execFileSync(process.execPath, [path.join(APP_DIR, "scripts", "ensure-electron-binary.mjs")], {
    stdio: "inherit",
  });
  if (!opts.skipBuild) {
    execFileSync("npm", ["run", "build", "-w", "@gamestudio/desktop-electron"], {
      cwd: REPO_ROOT,
      stdio: "inherit",
      shell: true,
    });
    execFileSync(
      process.execPath,
      [path.join(APP_DIR, "native", "build-addon.mjs"), "--arch", "x64", "--release"],
      { stdio: "inherit" },
    );
  }

  const webDistSrc = path.join(REPO_ROOT, "apps", "web", "dist");
  if (!fs.existsSync(path.join(webDistSrc, "index.html"))) {
    throw new Error(`Missing web dist at ${webDistSrc}/index.html`);
  }

  const electronDist = resolveWindowsElectronDir();
  if (!fs.existsSync(path.join(electronDist, "electron.exe"))) {
    throw new Error(`electron.exe not found under ${electronDist}`);
  }

  fs.rmSync(stageDir, { recursive: true, force: true });
  fs.cpSync(electronDist, stageDir, { recursive: true, dereference: true });
  const stagedExe = path.join(stageDir, "GameStudio.exe");
  fs.renameSync(path.join(stageDir, "electron.exe"), stagedExe);

  if (!fs.existsSync(iconSrc)) {
    throw new Error(`Missing Windows brand icon: ${iconSrc}`);
  }
  const icoEntries = parseIcoDirectory(fs.readFileSync(iconSrc));
  const icoSizes = icoEntries.map((e) => e.width);
  for (const requiredSize of WINDOWS_ICON_SIZES) {
    if (!icoSizes.includes(requiredSize)) {
      throw new Error(
        `Windows icon ${iconSrc} missing required size ${requiredSize} (found: ${icoSizes.join(",")})`,
      );
    }
  }
  await patchWindowsExecutableResources(stagedExe, {
    iconPath: iconSrc,
    version,
    productName: "GameStudio",
  });

  const resourcesDir = path.join(stageDir, "resources");
  fs.rmSync(path.join(resourcesDir, "default_app.asar"), { force: true });

  const appPayloadDir = path.join(resourcesDir, "app");
  fs.mkdirSync(path.join(appPayloadDir, "native"), { recursive: true });
  fs.cpSync(path.join(APP_DIR, "dist"), path.join(appPayloadDir, "dist"), {
    recursive: true,
    dereference: true,
  });
  fs.writeFileSync(
    path.join(appPayloadDir, "package.json"),
    `${JSON.stringify(
      {
        name: pkg.name,
        version: pkg.version,
        private: true,
        type: "module",
        main: "./dist/main.js",
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
  const addonSrc = path.join(APP_DIR, "native", "gs_unity_surface.node");
  if (!fs.existsSync(addonSrc)) {
    throw new Error(`Missing compiled Windows native addon: ${addonSrc}`);
  }
  fs.copyFileSync(addonSrc, path.join(appPayloadDir, "native", "gs_unity_surface.node"));

  fs.cpSync(webDistSrc, path.join(resourcesDir, "web-dist"), {
    recursive: true,
    dereference: true,
  });

  const assetsDir = path.join(APP_DIR, "assets");
  const traySrc = fs.existsSync(path.join(assetsDir, "tray.png"))
    ? path.join(assetsDir, "tray.png")
    : path.join(assetsDir, "32x32.png");
  if (fs.existsSync(traySrc)) {
    fs.copyFileSync(traySrc, path.join(resourcesDir, "tray.png"));
  }
  const iconPngSrc = path.join(assetsDir, "icon.png");
  if (fs.existsSync(iconPngSrc)) {
    fs.copyFileSync(iconPngSrc, path.join(resourcesDir, "icon.png"));
  }
  if (fs.existsSync(iconSrc)) {
    fs.copyFileSync(iconSrc, path.join(resourcesDir, "icon.ico"));
  }

  let serverRuntimeStaged = false;
  let releaseLogLock = false;
  if (!opts.skipServerRuntime) {
    const serverRuntimeOut = path.join(resourcesDir, "server-runtime");
    if (opts.serverRuntimeDir) {
      fs.cpSync(opts.serverRuntimeDir, serverRuntimeOut, {
        recursive: true,
        dereference: true,
      });
    } else {
      stageDesktopServerRuntime({
        repoRoot: REPO_ROOT,
        target: "x86_64-pc-windows-msvc",
        outputDir: serverRuntimeOut,
        includeNode: true,
      });
    }
    const manifestPath = path.join(serverRuntimeOut, "runtime-manifest.json");
    if (!fs.existsSync(manifestPath)) {
      throw new Error(`Missing runtime-manifest.json in staged server runtime: ${manifestPath}`);
    }
    const runtimeManifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    if (runtimeManifest.releaseBuild !== true || runtimeManifest.buildLogMode !== "release") {
      throw new Error(
        `Staged server runtime must lock release error-only logging (releaseBuild=true, buildLogMode="release")`,
      );
    }
    releaseLogLock = true;
    serverRuntimeStaged = true;
  }

  const nsiScript = generateWindowsNsisScript({
    version,
    archTag,
    stageDir,
    outExe,
    iconPath: fs.existsSync(iconSrc) ? iconSrc : "",
    appUserModelId: WINDOWS_APP_USER_MODEL_ID,
    shortcutHelperPath,
    cleanupHelperPath,
  });
  fs.writeFileSync(nsiPath, nsiScript, "utf8");

  const makensis = findMakensis();
  execFileSync(makensis, ["/V2", nsiPath], { stdio: "inherit", windowsHide: true });

  let signatureInfo = null;
  if (opts.sign) {
    const sigRes = await signFileWithMinisign(outExe, {
      keyFile: opts.keyFile || undefined,
      verifyPubkey: opts.publicKey || undefined,
    });
    const stat = fs.statSync(sigRes.sigPath);
    signatureInfo = {
      path: sigRes.sigPath,
      sizeBytes: stat.size,
      sha256: sha256File(sigRes.sigPath),
      keyIdHex: sigRes.keyIdHex,
      algo: sigRes.algo,
    };
  }

  const exeStat = fs.statSync(outExe);
  console.log(
    JSON.stringify(
      {
        ok: true,
        version,
        arch: "x64",
        serverRuntimeStaged,
        releaseLogLock,
        installer: {
          path: outExe,
          sizeBytes: exeStat.size,
          sha256: sha256File(outExe),
        },
        signature: signatureInfo,
      },
      null,
      2,
    ),
  );
}

const isCli =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCli) {
  main().catch((err) => {
    console.error("[package-win] failed:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
