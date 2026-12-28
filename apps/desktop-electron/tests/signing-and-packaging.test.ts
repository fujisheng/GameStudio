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
import {
  DEFAULT_LOCAL_SIGNING_IDENTITY,
  buildCodesignArgs,
  collectInsideOutSignTargets,
  inspectCodesignMetadata,
  parseCodesignIdentities,
  resolveMacIconAssetPaths,
  resolveMacSigningIdentity,
  signMacAppInsideOut,
} from "../scripts/package-mac.mjs";
import {
  DEFAULT_LOCAL_CERT_NAME,
  buildLocalCertOpensslConfig,
  buildSetupPlan,
  checkLocalSigningStatus,
  parseCodesignIdentitiesOutput,
  runSetup,
} from "../../../scripts/sign-local-dev.mjs";
import {
  ASSOCIATED_BUNDLE_IDENTIFIER,
  buildEnrichedPath,
  buildLaunchAgentPlist,
  formatHealthzTimeoutError,
  resolveDaemonConfig,
  sleepMs,
  waitForHealthzReady,
} from "../../../scripts/server-daemon.mjs";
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

describe("macOS inside-out signing & identity resolution (scripts/package-mac.mjs)", () => {
  it("resolves signing identity with precedence env -> Keychain local dev -> ad-hoc fallback", () => {
    const sampleIdentities = [
      '  1) AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA "GameStudio Local Dev"',
      '  2) BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB "Developer ID Application: Example Corp (TEAM123456)"',
      '  3) CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC "GameStudio Local Dev" (CSSMERR_TP_NOT_TRUSTED)',
      "     2 valid identities found",
    ].join("\n");

    const parsed = parseCodesignIdentities(sampleIdentities);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toEqual({
      sha1: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      name: "GameStudio Local Dev",
    });

    // 1. APPLE_SIGNING_IDENTITY env beats Keychain local dev cert
    const envChoice = resolveMacSigningIdentity({
      env: { APPLE_SIGNING_IDENTITY: "Developer ID Application: Example Corp (TEAM123456)" },
      listIdentitiesFn: () => sampleIdentities,
    });
    expect(envChoice.identity).toBe("Developer ID Application: Example Corp (TEAM123456)");
    expect(envChoice.source).toBe("env");
    expect(envChoice.mode).toBe("developer_id");
    expect(envChoice.warning).toBeNull();

    // 2. Keychain valid "GameStudio Local Dev" wins when env unset
    const localChoice = resolveMacSigningIdentity({
      env: {},
      listIdentitiesFn: () => sampleIdentities,
    });
    expect(localChoice.source).toBe("keychain");
    expect(localChoice.mode).toBe("local_dev");
    expect(localChoice.displayName).toBe(DEFAULT_LOCAL_SIGNING_IDENTITY);
    expect(localChoice.identity).toBe("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
    expect(localChoice.warning).toBeNull();

    // 3. Duplicate valid CNs pick SHA-1 to avoid codesign ambiguity
    const dupOutput = [
      '  1) 1111111111111111111111111111111111111111 "GameStudio Local Dev"',
      '  2) 2222222222222222222222222222222222222222 "GameStudio Local Dev"',
      "     2 valid identities found",
    ].join("\n");
    const dupChoice = resolveMacSigningIdentity({
      env: {},
      listIdentitiesFn: () => dupOutput,
    });
    expect(dupChoice.identity).toBe("1111111111111111111111111111111111111111");

    // 4. Falls back gracefully to ad-hoc "-" with warning when none found or security throws
    const adhocEmpty = resolveMacSigningIdentity({
      env: {},
      listIdentitiesFn: () => "     0 valid identities found",
    });
    expect(adhocEmpty.identity).toBe("-");
    expect(adhocEmpty.mode).toBe("adhoc");
    expect(adhocEmpty.source).toBe("adhoc_fallback");
    expect(adhocEmpty.warning).toContain("sign-local-dev.mjs");

    const adhocErr = resolveMacSigningIdentity({
      env: {},
      listIdentitiesFn: () => {
        throw new Error("security unavailable");
      },
    });
    expect(adhocErr.identity).toBe("-");
    expect(adhocErr.mode).toBe("adhoc");
    expect(adhocErr.warning).toBeTruthy();

    // Verify codesign flags never include --deep and respect cert kind
    const devArgs = buildCodesignArgs("/tmp/GameStudio.app", envChoice);
    expect(devArgs).not.toContain("--deep");
    expect(devArgs).toContain("--options");
    expect(devArgs).toContain("runtime");
    expect(devArgs).toContain("--timestamp");

    const localArgs = buildCodesignArgs("/tmp/GameStudio.app", localChoice);
    expect(localArgs).not.toContain("--deep");
    expect(localArgs).not.toContain("--options");
    expect(localArgs).toContain("--timestamp=none");

    const adhocArgs = buildCodesignArgs("/tmp/GameStudio.app", adhocEmpty);
    expect(adhocArgs).toEqual(["--force", "--sign", "-", "/tmp/GameStudio.app"]);
  });

  it("signs strictly inside-out without --deep, skips symlinks, and preserves bundled Node Developer ID signature", () => {
    const root = createTempDir("gs-mac-sign-");
    const appPath = path.join(root, "GameStudio.app");
    const touchFile = (rel: string, content = "bin") => {
      const p = path.join(appPath, rel);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, content, "utf8");
      return p;
    };

    const libffmpeg = touchFile(
      "Contents/Frameworks/Electron Framework.framework/Versions/A/Libraries/libffmpeg.dylib",
    );
    const libvk = touchFile(
      "Contents/Frameworks/Electron Framework.framework/Versions/A/Libraries/libvk_swiftshader.dylib",
    );
    const crashpad = touchFile(
      "Contents/Frameworks/Electron Framework.framework/Versions/A/Helpers/chrome_crashpad_handler",
    );
    const shipIt = touchFile(
      "Contents/Frameworks/Squirrel.framework/Versions/A/Resources/ShipIt",
    );
    fs.symlinkSync(
      "A",
      path.join(appPath, "Contents/Frameworks/Electron Framework.framework/Versions/Current"),
    );
    touchFile("Contents/Frameworks/Mantle.framework/Versions/A/Mantle");
    touchFile("Contents/Frameworks/Electron Helper.app/Contents/MacOS/Electron Helper");
    touchFile(
      "Contents/Frameworks/Electron Helper (Renderer).app/Contents/MacOS/Electron Helper (Renderer)",
    );
    const unityAddon = touchFile("Contents/Resources/app/native/gs_unity_surface.node");
    const sqliteAddon = touchFile(
      "Contents/Resources/server-runtime/node_modules/better-sqlite3/build/Release/better_sqlite3.node",
    );
    const unityBundle = path.join(
      appPath,
      "Contents/Resources/server-runtime/apps/server/dist/native-plugins/unity-bridge/macos/GameStudioUnityBridge.bundle",
    );
    touchFile(
      "Contents/Resources/server-runtime/apps/server/dist/native-plugins/unity-bridge/macos/GameStudioUnityBridge.bundle/Contents/MacOS/GameStudioUnityBridge",
    );
    const bundledNode = touchFile("Contents/Resources/server-runtime/bin/node", "node-bin");

    const plan = collectInsideOutSignTargets(appPath);
    expect(plan.preservedNodePath).toBe(bundledNode);
    expect(plan.targets).not.toContain(bundledNode);
    expect(plan.targets.some((t) => t.includes("/Versions/Current"))).toBe(false);

    const idx = (p: string) => plan.targets.indexOf(p);
    const electronFw = path.join(appPath, "Contents/Frameworks/Electron Framework.framework");
    const squirrelFw = path.join(appPath, "Contents/Frameworks/Squirrel.framework");
    const mantleFw = path.join(appPath, "Contents/Frameworks/Mantle.framework");
    const helperApp = path.join(appPath, "Contents/Frameworks/Electron Helper.app");
    const rendererApp = path.join(
      appPath,
      "Contents/Frameworks/Electron Helper (Renderer).app",
    );

    // Phase 1: native libs & inner helper executables before bundles/frameworks
    for (const leaf of [unityAddon, sqliteAddon, libffmpeg, libvk, crashpad, shipIt]) {
      expect(idx(leaf)).toBeGreaterThanOrEqual(0);
      expect(idx(leaf)).toBeLessThan(idx(unityBundle));
    }
    // Phase 2: bundles before frameworks
    expect(idx(unityBundle)).toBeLessThan(idx(electronFw));
    expect(idx(unityBundle)).toBeLessThan(idx(squirrelFw));
    expect(idx(unityBundle)).toBeLessThan(idx(mantleFw));
    // Phase 3: frameworks before helper apps
    expect(idx(electronFw)).toBeLessThan(idx(helperApp));
    expect(idx(squirrelFw)).toBeLessThan(idx(rendererApp));
    // Phase 4: helper apps before top-level app
    expect(idx(helperApp)).toBeLessThan(idx(appPath));
    expect(idx(rendererApp)).toBeLessThan(idx(appPath));
    expect(plan.targets[plan.targets.length - 1]).toBe(appPath);

    const origNodeStderr = [
      `Executable=${bundledNode}`,
      "Authority=Developer ID Application: Node.js Foundation (HX7739G8FX)",
      "Authority=Developer ID Certification Authority",
      "TeamIdentifier=HX7739G8FX",
      "CDHash=0176202689edbaeea82a736e9bae8f4d26eacc9f",
    ].join("\n");

    const calls: string[][] = [];
    const res = signMacAppInsideOut(appPath, {
      resolvedIdentity: {
        identity: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
        displayName: "GameStudio Local Dev",
        sha1: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
        source: "keychain",
        mode: "local_dev",
        warning: null,
      },
      execFn: (cmd: string, args: string[]) => {
        calls.push([cmd, ...args]);
        if (args[0] === "-dvvv") {
          return { status: 0, stdout: "", stderr: origNodeStderr };
        }
        return { status: 0, stdout: "", stderr: "" };
      },
    });

    const signCalls = calls.filter((c) => c[0] === "codesign" && c.includes("--sign"));
    expect(signCalls.length).toBe(plan.targets.length);
    for (const c of signCalls) {
      expect(c).not.toContain("--deep");
      expect(c).not.toContain(bundledNode);
    }
    expect(res.preservedNode?.teamIdentifier).toBe("HX7739G8FX");
    expect(res.preservedNode?.authorities[0]).toBe(
      "Developer ID Application: Node.js Foundation (HX7739G8FX)",
    );

    const meta = inspectCodesignMetadata(bundledNode, {
      execFn: () => ({ status: 0, stdout: "", stderr: origNodeStderr }),
    });
    expect(meta.teamIdentifier).toBe("HX7739G8FX");
    expect(meta.cdHash).toBe("0176202689edbaeea82a736e9bae8f4d26eacc9f");

    // Must throw if bundled Node signature was unexpectedly overwritten
    let inspectCount = 0;
    expect(() =>
      signMacAppInsideOut(appPath, {
        resolvedIdentity: {
          identity: "-",
          displayName: "-",
          sha1: null,
          source: "adhoc_fallback",
          mode: "adhoc",
          warning: "fallback",
        },
        execFn: (_cmd: string, args: string[]) => {
          if (args[0] === "-dvvv") {
            inspectCount += 1;
            return {
              status: 0,
              stdout: "",
              stderr:
                inspectCount === 1
                  ? origNodeStderr
                  : "Signature=adhoc\nTeamIdentifier=not set\nCDHash=deadbeef",
            };
          }
          return { status: 0, stdout: "", stderr: "" };
        },
      }),
    ).toThrow(/server-runtime\/bin\/node/i);
  });

  it("prefers apps/desktop-electron/assets icons and falls back to Tauri icons dir", () => {
    const root = createTempDir("gs-mac-icons-");
    const repoRoot = path.join(root, "repo");
    const appDir = path.join(repoRoot, "apps", "desktop-electron");
    const electronAssets = path.join(appDir, "assets");
    const tauriIcons = path.join(repoRoot, "apps", "desktop", "src-tauri", "icons");
    fs.mkdirSync(electronAssets, { recursive: true });
    fs.mkdirSync(tauriIcons, { recursive: true });

    const tauriIcns = path.join(tauriIcons, "icon.icns");
    const tauriTray = path.join(tauriIcons, "32x32.png");
    fs.writeFileSync(tauriIcns, "tauri-icns");
    fs.writeFileSync(tauriTray, "tauri-tray");

    // Fallback to Tauri icons when electron assets lack icon.icns / tray.png
    const fallbackIcons = resolveMacIconAssetPaths(repoRoot, appDir);
    expect(fallbackIcons.icnsPath).toBe(tauriIcns);
    expect(fallbackIcons.trayPath).toBe(tauriTray);

    // Prefer electron assets once present
    const electronIcns = path.join(electronAssets, "icon.icns");
    const electronTray = path.join(electronAssets, "tray.png");
    fs.writeFileSync(electronIcns, "electron-icns");
    fs.writeFileSync(electronTray, "electron-tray");

    const preferredIcons = resolveMacIconAssetPaths(repoRoot, appDir);
    expect(preferredIcons.icnsPath).toBe(electronIcns);
    expect(preferredIcons.trayPath).toBe(electronTray);
  });
});

describe("local dev codesign helper (scripts/sign-local-dev.mjs)", () => {
  it("parses valid codesign identities and reports read-only status cleanly", () => {
    const raw = [
      '  1) 1234567890ABCDEF1234567890ABCDEF12345678 "GameStudio Local Dev"',
      '  2) FEDCBA0987654321FEDCBA0987654321FEDCBA09 "Expired Cert" (CSSMERR_TP_CERT_EXPIRED)',
      "     1 valid identities found",
    ].join("\n");
    const ids = parseCodesignIdentitiesOutput(raw);
    expect(ids).toEqual([
      {
        sha1: "1234567890ABCDEF1234567890ABCDEF12345678",
        name: "GameStudio Local Dev",
      },
    ]);

    const adhocStatus = checkLocalSigningStatus({
      platform: "darwin",
      env: {},
      execFn: () => ({ status: 0, stdout: "     0 valid identities found\n", stderr: "" }),
    });
    expect(adhocStatus.effectiveMode).toBe("adhoc");
    expect(adhocStatus.persistentTccReady).toBe(false);
    expect(adhocStatus.recommendations.length).toBeGreaterThan(0);

    const localStatus = checkLocalSigningStatus({
      platform: "darwin",
      env: {},
      execFn: () => ({ status: 0, stdout: raw, stderr: "" }),
    });
    expect(localStatus.effectiveMode).toBe("local_dev");
    expect(localStatus.persistentTccReady).toBe(true);
    expect(localStatus.localDevMatches).toHaveLength(1);

    const envStatus = checkLocalSigningStatus({
      platform: "darwin",
      env: { APPLE_SIGNING_IDENTITY: "Developer ID Application: Studio (TEAMID1234)" },
      execFn: () => ({ status: 0, stdout: raw, stderr: "" }),
    });
    expect(envStatus.effectiveMode).toBe("env_identity");
    expect(envStatus.effectiveIdentity).toBe("Developer ID Application: Studio (TEAMID1234)");
  });

  it("generates codeSigning OpenSSL config, dry-runs setup without commands, and mocks execute safely", () => {
    const cfg = buildLocalCertOpensslConfig(DEFAULT_LOCAL_CERT_NAME);
    expect(cfg).toContain("CN = GameStudio Local Dev");
    expect(cfg).toContain("keyUsage = critical, digitalSignature");
    expect(cfg).toContain("extendedKeyUsage = critical, codeSigning");

    const plan = buildSetupPlan({ certName: DEFAULT_LOCAL_CERT_NAME, homeDir: "/Users/alice" });
    expect(plan.commands.some((c: string) => c.includes("openssl"))).toBe(true);
    expect(plan.commands.some((c: string) => c.includes("security import"))).toBe(true);
    expect(plan.commands.join("\n")).not.toContain("tccutil");
    expect(plan.commands.join("\n")).not.toContain("add-trusted-cert");

    // Dry-run executes ZERO commands
    const dryCalls: string[][] = [];
    const dryRes = runSetup({
      platform: "darwin",
      execute: false,
      homeDir: "/Users/alice",
      execFn: (cmd: string, args: string[]) => {
        dryCalls.push([cmd, ...args]);
        return { status: 0, stdout: "", stderr: "" };
      },
    });
    expect(dryRes.executed).toBe(false);
    expect(dryCalls).toHaveLength(0);

    // Mocked execute runs openssl + security import into user keychain and cleans up temp dir
    const tempBase = createTempDir("gs-sign-setup-");
    const execCalls: Array<{ cmd: string; args: string[] }> = [];
    let observedTempDir = "";
    const execRes = runSetup({
      platform: "darwin",
      execute: true,
      homeDir: "/Users/alice",
      tmpBase: tempBase,
      execFn: (cmd: string, args: string[]) => {
        execCalls.push({ cmd, args });
        if (cmd === "security" && args[0] === "find-identity") {
          return { status: 0, stdout: "     0 valid identities found\n", stderr: "" };
        }
        if (cmd === "openssl" && args[0] === "req") {
          const cfgIdx = args.indexOf("-config");
          if (cfgIdx >= 0 && args[cfgIdx + 1]) {
            observedTempDir = path.dirname(args[cfgIdx + 1]!);
          }
        }
        return { status: 0, stdout: "", stderr: "" };
      },
    });
    expect(execRes.executed).toBe(true);
    expect(execCalls.some((c) => c.cmd === "openssl" && c.args[0] === "req")).toBe(true);
    expect(execCalls.some((c) => c.cmd === "openssl" && c.args[0] === "pkcs12")).toBe(true);
    const importCall = execCalls.find((c) => c.cmd === "security" && c.args[0] === "import");
    expect(importCall).toBeDefined();
    expect(importCall!.args).toContain("-T");
    expect(importCall!.args).toContain("/usr/bin/codesign");
    expect(importCall!.args).toContain("/Users/alice/Library/Keychains/login.keychain-db");
    // Must NEVER touch TCC, sudo, or system trust settings
    for (const c of execCalls) {
      expect(["tccutil", "sudo"]).not.toContain(c.cmd);
      expect(c.args).not.toContain("add-trusted-cert");
    }
    expect(observedTempDir).toBeTruthy();
    expect(fs.existsSync(observedTempDir)).toBe(false);
  });
});

describe("macOS LaunchAgent daemon hygiene (scripts/server-daemon.mjs)", () => {
  it("sanitizes PATH entries, adds AssociatedBundleIdentifiers, removes Atomics.wait, and improves timeout guidance", async () => {
    const cleanedPath = buildEnrichedPath(
      "/Users/tester/.nvm/versions/node/v24.22.2/bin/node",
      "/Users/tester",
      [
        "/Users/tester/Library/Application Support/orca/agy-sessions/be5d3aec/bin",
        "opt/homebrew/bin",
        "./node_modules/.bin",
        "/Volumes/FData/GameStudio/node_modules/.bin",
        "/opt/homebrew/bin/",
        "/usr/local/bin",
        "/custom/tools/bin",
      ].join(":"),
    );
    const segments = cleanedPath.split(":");
    expect(segments).toContain("/Users/tester/.nvm/versions/node/v24.22.2/bin");
    expect(segments).toContain("/Users/tester/.local/bin");
    expect(segments).toContain("/opt/homebrew/bin");
    expect(segments).toContain("/custom/tools/bin");
    expect(segments).toContain("/usr/bin");
    expect(segments.filter((s) => s === "/opt/homebrew/bin")).toHaveLength(1);
    expect(segments.every((s) => s.startsWith("/"))).toBe(true);
    expect(cleanedPath).not.toContain("orca/agy-sessions");
    expect(cleanedPath).not.toContain("/Volumes/FData/GameStudio/node_modules/.bin");

    const cfg = resolveDaemonConfig(
      {
        PATH: "opt/homebrew/bin:/Users/tester/Library/Application Support/orca/agy-sessions/deadbeef/bin:/Volumes/FData/GameStudio/node_modules/.bin:/usr/bin",
        STUDIO_DATA_DIR: "/Volumes/FData/MacStorage/GameStudioData",
      },
      {
        repoRoot: "/Volumes/FData/GameStudio",
        nodeBin: "/Users/tester/.nvm/versions/node/v24.22.2/bin/node",
        homeDir: "/Users/tester",
      },
    );
    expect(ASSOCIATED_BUNDLE_IDENTIFIER).toBe("com.gamestudio.workbench");
    expect(cfg.associatedBundleIdentifiers).toEqual(["com.gamestudio.workbench"]);
    const plist = buildLaunchAgentPlist(cfg);
    expect(plist).toContain("<key>AssociatedBundleIdentifiers</key>");
    expect(plist).toContain("<string>com.gamestudio.workbench</string>");
    expect(plist).not.toContain("orca/agy-sessions");

    // sleepMs must be async Promise-based with zero Atomics.wait in source
    const sleepPromise = sleepMs(1);
    expect(sleepPromise).toBeInstanceOf(Promise);
    await sleepPromise;
    const daemonSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, "../../../scripts/server-daemon.mjs"),
      "utf8",
    );
    expect(daemonSrc).not.toContain("Atomics.wait");

    // Timeout guidance mentions macOS Files & Folders / Removable Volumes TCC permissions
    const msg = formatHealthzTimeoutError(3900, 10000, {
      entryPath: "/Volumes/FData/GameStudio/apps/server/dist/index.js",
      dataDir: "/Volumes/FData/MacStorage/GameStudioData",
      logPath: "/Users/tester/Library/Logs/GameStudio/server-daemon.log",
    });
    expect(msg).toContain("healthz");
    expect(msg).toContain("文件与文件夹");
    expect(msg).toContain("可移除宗卷");

    await expect(
      waitForHealthzReady(39999, 25, {
        fetchHealthzFn: async () => null,
        sleepFn: async () => undefined,
        entryPath: "/Volumes/FData/GameStudio/apps/server/dist/index.js",
        dataDir: "/Volumes/FData/MacStorage/GameStudioData",
        logPath: "/Users/tester/Library/Logs/GameStudio/server-daemon.log",
      }),
    ).rejects.toThrow(/可移除宗卷/);
  });
});
