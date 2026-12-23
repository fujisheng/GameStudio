import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseMinisignPrivateKey, signFileWithMinisign } from "../scripts/sign-minisign.mjs";
import { WINDOWS_ICON_SIZES, parseIcoDirectory } from "../scripts/generate-icons.mjs";
import {
  WINDOWS_APP_USER_MODEL_ID,
  formatWindowsNumericVersion,
  generateWindowsNsisScript,
  patchWindowsExecutableResources,
  resolveWindowsCleanupHelperPath,
  resolveWindowsIconAssetPath,
  resolveWindowsShortcutHelperPath,
} from "../scripts/package-win.mjs";
import { verifyMinisignSignature } from "../src/updater.js";

const require = createRequire(import.meta.url);
const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir());
const tempDirs: string[] = [];
const DESKTOP_TAURI_DIR = path.resolve(import.meta.dirname, "../../desktop");
const TAURI_CLI_ENTRY = require.resolve("@tauri-apps/cli/tauri.js", {
  paths: [DESKTOP_TAURI_DIR],
});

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

describe("Minisign Ed25519 signer (scripts/sign-minisign.mjs)", () => {
  it("decrypts and signs using an unencrypted tauri signer keypair and verifies with updater.ts", async () => {
    const dir = createTempDir("gs-ms-unenc-");
    const keyPath = path.join(dir, "test.key");
    const payloadPath = path.join(dir, "GameStudio_0.4.20_aarch64.app.tar.gz");
    fs.writeFileSync(payloadPath, Buffer.from("gamestudio-electron-archive-payload-v1"));

    execFileSync(
      process.execPath,
      [TAURI_CLI_ENTRY, "signer", "generate", "-w", keyPath, "--ci", "--force"],
      {
        cwd: DESKTOP_TAURI_DIR,
        env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "" },
        stdio: "pipe",
        windowsHide: true,
      },
    );

    const pubB64 = fs.readFileSync(`${keyPath}.pub`, "utf8").trim();
    const res = await signFileWithMinisign(payloadPath, {
      keyFile: keyPath,
      password: "",
      verifyPubkey: pubB64,
    });

    expect(fs.existsSync(res.sigPath)).toBe(true);
    const verified = await verifyMinisignSignature(payloadPath, res.signature, pubB64);
    expect(verified.valid).toBe(true);
    expect(verified.algo).toBe("ED");

    // Tampered payload must be rejected
    const tamperedPath = path.join(dir, "tampered.tar.gz");
    fs.writeFileSync(tamperedPath, Buffer.from("gamestudio-electron-archive-payload-v2"));
    const tampered = await verifyMinisignSignature(tamperedPath, res.signature, pubB64);
    expect(tampered.valid).toBe(false);
  });

  it("decrypts password-protected tauri signer keys and rejects wrong passwords without leaking key material", async () => {
    const dir = createTempDir("gs-ms-enc-");
    const keyPath = path.join(dir, "enc.key");
    const payloadPath = path.join(dir, "GameStudio_0.4.20_x64-setup.exe");
    const pw = "Phase3-Test-Passphrase!";
    fs.writeFileSync(payloadPath, Buffer.from("MZ-fake-windows-installer"));

    execFileSync(
      process.execPath,
      [TAURI_CLI_ENTRY, "signer", "generate", "-w", keyPath, "-p", pw, "--ci", "--force"],
      {
        cwd: DESKTOP_TAURI_DIR,
        stdio: "pipe",
        windowsHide: true,
      },
    );

    const keyContent = fs.readFileSync(keyPath, "utf8");
    const pubB64 = fs.readFileSync(`${keyPath}.pub`, "utf8").trim();

    expect(() => parseMinisignPrivateKey(keyContent, "wrong-password")).toThrow(
      /decryption failed/i,
    );

    const res = await signFileWithMinisign(payloadPath, {
      privateKey: keyContent,
      password: pw,
      verifyPubkey: pubB64,
    });
    const verified = await verifyMinisignSignature(payloadPath, res.signature, pubB64);
    expect(verified.valid).toBe(true);
  });
});

describe("Windows NSIS script generator (scripts/package-win.mjs)", () => {
  it("generates per-user Unicode NSIS installer script supporting silent /S upgrade & relaunch", () => {
    const script = generateWindowsNsisScript({
      version: "0.4.20",
      archTag: "x64",
      stageDir: "C:\\work\\win-unpacked",
      outExe: "C:\\work\\GameStudio_0.4.20_x64-setup.exe",
      iconPath: "C:\\work\\icon.ico",
    });
    expect(script.startsWith("Unicode true\n")).toBe(true);
    expect(script.indexOf("Unicode true")).toBeLessThan(script.indexOf('!include "MUI2.nsh"'));
    expect(script).toContain("GameStudio_0.4.20_x64-setup.exe");
    expect(script).toContain("$LOCALAPPDATA\\Programs\\GameStudio");
    expect(script).toContain("GameStudio.exe");
    expect(script).toContain("Uninstall.exe");
    expect(script).toContain("IfSilent 0 skip_silent_launch");
    expect(script).toContain("/NORUN");
    expect(script).toContain("--replace-existing");

    // Must stop detached bundled node.exe and legacy server-runtime processes via gs-cleanup-servers.ps1 in both Install and Uninstall sections
    const cleanupHelperPath = resolveWindowsCleanupHelperPath();
    expect(fs.existsSync(cleanupHelperPath)).toBe(true);
    const cleanupHelperSrc = fs.readFileSync(cleanupHelperPath, "utf8");
    expect(cleanupHelperSrc).toContain("LOCALAPPDATA");
    expect(cleanupHelperSrc).toContain("server-runtime");
    expect(cleanupHelperSrc).toContain("apps/server/dist/index.js");
    expect(cleanupHelperSrc).toContain(".gamestudio");
    expect(cleanupHelperSrc).toContain("gamestudio-server.pid");
    expect(cleanupHelperSrc).toContain("server.lock");
    expect(cleanupHelperSrc).toContain("Get-AncestorPidSet");
    expect(cleanupHelperSrc).toContain("Test-GameStudioHealthz");
    expect(cleanupHelperSrc).toContain("Test-IsAccessDeniedText");
    expect(cleanupHelperSrc).toContain("Test-PidIsAlive");
    expect(cleanupHelperSrc).toContain("exit 0");
    expect(cleanupHelperSrc).not.toContain('$$\\"');

    const installSection = script.slice(
      script.indexOf('Section "Install"'),
      script.indexOf('Section "Uninstall"'),
    );
    const uninstallSection = script.slice(script.indexOf('Section "Uninstall"'));
    for (const sec of [installSection, uninstallSection]) {
      expect(sec).toContain('taskkill /IM "gamestudio-desktop.exe" /F /T');
      expect(sec).toContain('File "/oname=$PLUGINSDIR\\gs-cleanup-servers.ps1"');
      expect(sec).toContain("-ExecutionPolicy Bypass -WindowStyle Hidden");
      expect(sec).toContain('-File "$PLUGINSDIR\\gs-cleanup-servers.ps1"');
      expect(sec).toContain('-InstDir "$INSTDIR"');
      const execLines = sec
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.startsWith("nsExec::ExecToLog"));
      expect(execLines.length).toBeGreaterThanOrEqual(3);
      for (const line of execLines) {
        // Leave headroom for long $INSTDIR values under NSIS_MAX_STRLEN=1024
        expect(line.length).toBeLessThan(700);
        // Avoid NSIS $$ + \" lexer warning 6000
        expect(line).not.toContain('$$\\"');
      }
    }
    expect(installSection).toContain('-LegacyDir "$LEGACY_TAURI_DIR"');
    expect(installSection.indexOf('gs-cleanup-servers.ps1')).toBeLessThan(
      installSection.indexOf('File /r "'),
    );
    expect(installSection.indexOf('legacy_reg_strip_done:')).toBeLessThan(
      installSection.indexOf('gs-cleanup-servers.ps1'),
    );

    // Legacy Tauri 0.4.x directory & HKCU Uninstall registry cleanup with safety guards
    expect(script).toContain("Var LEGACY_TAURI_DIR");
    expect(script).toContain("!macro CleanupLegacyTauriDir LEGACY_DIR UID");
    expect(script).toContain('IfFileExists "$INSTDIR\\${APP_EXE}"');
    expect(script).toContain('IfFileExists "$INSTDIR\\Uninstall.exe"');
    expect(script).toContain('IfFileExists "$R4\\gamestudio-desktop.exe"');
    expect(script).toContain('IfFileExists "$R4\\${APP_EXE}"');
    expect(script).toContain("$PROFILE\\.gamestudio");
    expect(script).toContain("$LOCALAPPDATA");
    expect(script).toContain('RMDir /r "$R4"');

    const readLegacyIdx = installSection.indexOf(
      'ReadRegStr $LEGACY_TAURI_DIR HKCU "${UNINSTALL_KEY}" "InstallLocation"',
    );
    const writeInstallLocIdx = installSection.indexOf(
      'WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"',
    );
    const deleteMainBinIdx = installSection.indexOf(
      'DeleteRegValue HKCU "${UNINSTALL_KEY}" "MainBinaryName"',
    );
    const getSizeIdx = installSection.indexOf('${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2');
    const writeEstSizeIdx = installSection.indexOf(
      'WriteRegDWORD HKCU "${UNINSTALL_KEY}" "EstimatedSize" $0',
    );
    const writeUninstIdx = installSection.indexOf('WriteUninstaller "$INSTDIR\\Uninstall.exe"');
    const cleanupDefaultIdx = installSection.indexOf(
      '!insertmacro CleanupLegacyTauriDir "$LOCALAPPDATA\\GameStudio" "default"',
    );
    const cleanupRegIdx = installSection.indexOf(
      '!insertmacro CleanupLegacyTauriDir "$LEGACY_TAURI_DIR" "reg"',
    );
    expect(readLegacyIdx).toBeGreaterThan(-1);
    expect(writeInstallLocIdx).toBeGreaterThan(readLegacyIdx);
    expect(deleteMainBinIdx).toBeGreaterThan(writeUninstIdx);
    expect(getSizeIdx).toBeGreaterThan(writeUninstIdx);
    expect(writeEstSizeIdx).toBeGreaterThan(getSizeIdx);
    expect(cleanupDefaultIdx).toBeGreaterThan(writeUninstIdx);
    expect(cleanupRegIdx).toBeGreaterThan(cleanupDefaultIdx);

    // Explicit installer/uninstaller/registry/shortcut icon bindings
    expect(script).toContain('!define MUI_ICON "C:\\work\\icon.ico"');
    expect(script).toContain('!define MUI_UNICON "C:\\work\\icon.ico"');
    expect(script).toContain(
      'WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" \'"$INSTDIR\\${APP_EXE}",0\'',
    );
    expect(script).toContain(
      'CreateShortcut "$SMPROGRAMS\\GameStudio\\GameStudio.lnk" "$INSTDIR\\${APP_EXE}" "" "$INSTDIR\\${APP_EXE}" 0',
    );
    expect(script).toContain(
      'CreateShortcut "$DESKTOP\\GameStudio.lnk" "$INSTDIR\\${APP_EXE}" "" "$INSTDIR\\${APP_EXE}" 0',
    );

    // Explicit AppUserModelID, legacy flat Start Menu shortcut removal, and COM shortcut helper
    expect(WINDOWS_APP_USER_MODEL_ID).toBe("com.gamestudio.workbench");
    expect(script).toContain('!define APP_USER_MODEL_ID "com.gamestudio.workbench"');
    expect(installSection).toContain('Delete "$SMPROGRAMS\\GameStudio.lnk"');
    expect(uninstallSection).toContain('Delete "$SMPROGRAMS\\GameStudio.lnk"');

    const helperPath = resolveWindowsShortcutHelperPath();
    expect(fs.existsSync(helperPath)).toBe(true);
    const helperSrc = fs.readFileSync(helperPath, "utf8");
    expect(helperSrc).toContain("IShellLinkW");
    expect(helperSrc).toContain("IPropertyStore");
    expect(helperSrc).toContain("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3");
    expect(helperSrc).toContain("SHChangeNotify");
    expect(helperSrc).toContain("gamestudio-desktop.exe");
    expect(helperSrc).toContain("TaskBar");

    expect(installSection).toContain('File "/oname=$PLUGINSDIR\\gs-shortcuts.ps1"');
    expect(installSection).toContain('-Action install -InstDir "$INSTDIR"');
    expect(installSection).toContain('-AppId "com.gamestudio.workbench"');
    expect(installSection).toContain('-LegacyDir "$LEGACY_TAURI_DIR"');
    expect(uninstallSection).toContain('File "/oname=$PLUGINSDIR\\gs-shortcuts.ps1"');
    expect(uninstallSection).toContain('-Action uninstall -InstDir "$INSTDIR"');
    expect(uninstallSection).toContain('-AppId "com.gamestudio.workbench"');

    // Quote stripping of $LEGACY_TAURI_DIR happens before passing to gs-shortcuts.ps1
    const stripBeforeHelperIdx = installSection.indexOf('legacy_reg_strip_done:');
    const helperInstallIdx = installSection.indexOf('-Action install -InstDir "$INSTDIR"');
    expect(stripBeforeHelperIdx).toBeGreaterThan(readLegacyIdx);
    expect(helperInstallIdx).toBeGreaterThan(stripBeforeHelperIdx);

    // Re-check all nsExec::ExecToLog lines stay well under NSIS_MAX_STRLEN and avoid $$\\"
    for (const sec of [installSection, uninstallSection]) {
      const execLines = sec
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.startsWith("nsExec::ExecToLog"));
      for (const line of execLines) {
        expect(line.length).toBeLessThan(700);
        expect(line).not.toContain('$$\\"');
      }
    }
  });

  it("ships official multi-size icon assets and patches Windows executable PE resources", async () => {
    const iconPath = resolveWindowsIconAssetPath();
    expect(iconPath).toContain(path.join("apps", "desktop-electron", "assets", "icon.ico"));
    expect(fs.existsSync(iconPath)).toBe(true);
    const entries = parseIcoDirectory(fs.readFileSync(iconPath));
    expect(entries.map((e) => e.width)).toEqual(WINDOWS_ICON_SIZES);
    expect(entries.every((e) => e.bpp === 32 && e.size > 0)).toBe(true);

    const assetsDir = path.dirname(iconPath);
    expect(fs.existsSync(path.join(assetsDir, "icon.png"))).toBe(true);
    expect(fs.existsSync(path.join(assetsDir, "tray.png"))).toBe(true);

    expect(formatWindowsNumericVersion("0.5.1")).toBe("0.5.1.0");
    expect(formatWindowsNumericVersion("1.2.3-beta.4")).toBe("1.2.3.0");
    expect(formatWindowsNumericVersion("0.5.1.2")).toBe("0.5.1.2");

    const rceditSpy = vi.fn(async () => undefined);
    await patchWindowsExecutableResources("C:\\stage\\GameStudio.exe", {
      iconPath,
      version: "0.5.1",
      productName: "GameStudio",
      rceditFn: rceditSpy,
    });
    expect(rceditSpy).toHaveBeenCalledWith("C:\\stage\\GameStudio.exe", {
      icon: iconPath,
      "file-version": "0.5.1.0",
      "product-version": "0.5.1.0",
      "version-string": {
        CompanyName: "GameStudio",
        FileDescription: "GameStudio",
        InternalName: "GameStudio",
        OriginalFilename: "GameStudio.exe",
        ProductName: "GameStudio",
      },
    });
  });
});
