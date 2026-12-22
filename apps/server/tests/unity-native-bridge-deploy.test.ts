import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  UNITY_EDITOR_LIVE_BRIDGE_CS,
  UNITY_LIVE_BRIDGE_RUNTIME_CS,
  UNITY_STANDALONE_BUILDER_CS,
  ensureUnityLiveBridgeInstalled,
} from "../src/plugins/unity-preview/bridge-generator.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const BUILD_SCRIPT_PATH = path.join(REPO_ROOT, "scripts/build-unity-native-bridge.mjs");
const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

describe("Unity Native Bridge Plugin, Build Pipeline & Hidden Standalone Bridge (TDD)", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
  });

  function makeTmp(prefix: string): string {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const dir = fs.mkdtempSync(path.join(TEMP_BASE, prefix));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
  }

  function createUnityGitRepo(root: string): { unityDir: string } {
    fs.mkdirSync(root, { recursive: true });
    execFileSync("git", ["init", "-b", "main"], { cwd: root, stdio: "ignore" });
    const unityDir = path.join(root, "UnityClient");
    fs.mkdirSync(path.join(unityDir, "ProjectSettings"), { recursive: true });
    fs.mkdirSync(path.join(unityDir, "Assets", "Scenes"), { recursive: true });
    fs.writeFileSync(
      path.join(unityDir, "ProjectSettings", "ProjectVersion.txt"),
      "m_EditorVersion: 6000.3.22f1\n",
      "utf8",
    );
    fs.writeFileSync(
      path.join(unityDir, "Assets", "Scenes", "Main.unity"),
      "%YAML 1.1\n",
      "utf8",
    );
    execFileSync("git", ["add", "-A"], { cwd: root, stdio: "ignore" });
    execFileSync(
      "git",
      ["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-m", "init"],
      { cwd: root, stdio: "ignore" },
    );
    return { unityDir };
  }

  it("1. deploys macOS .bundle & Windows .dll with Unity .meta files incrementally by SHA-256 while keeping git status clean", () => {
    const tmp = makeTmp("gs-native-deploy-");
    const repoRoot = path.join(tmp, "GameRepo");
    const { unityDir } = createUnityGitRepo(repoRoot);
    const nativeRoot = path.join(tmp, "native-plugins", "unity-bridge");

    // Create mock macOS bundle directory
    const macBundleBin = path.join(
      nativeRoot,
      "macos",
      "GameStudioUnityBridge.bundle",
      "Contents",
      "MacOS",
      "GameStudioUnityBridge",
    );
    const macBundlePlist = path.join(
      nativeRoot,
      "macos",
      "GameStudioUnityBridge.bundle",
      "Contents",
      "Info.plist",
    );
    fs.mkdirSync(path.dirname(macBundleBin), { recursive: true });
    fs.writeFileSync(macBundleBin, Buffer.from("MAC_BUNDLE_V1"));
    fs.writeFileSync(macBundlePlist, "<plist></plist>\n", "utf8");

    // Create mock Windows dll
    const winDll = path.join(nativeRoot, "windows", "GameStudioUnityBridge.dll");
    fs.mkdirSync(path.dirname(winDll), { recursive: true });
    fs.writeFileSync(winDll, Buffer.from("WIN_DLL_V1"));

    // Deploy macOS
    const macInstall1 = ensureUnityLiveBridgeInstalled(unityDir, repoRoot, {
      nativePluginsRoot: nativeRoot,
      platform: "darwin",
    });
    const destMacBundle = path.join(
      macInstall1.bridgeDir,
      "Plugins",
      "macOS",
      "GameStudioUnityBridge.bundle",
    );
    const destMacBin = path.join(destMacBundle, "Contents", "MacOS", "GameStudioUnityBridge");
    const destMacMeta = `${destMacBundle}.meta`;
    expect(fs.existsSync(destMacBin)).toBe(true);
    expect(fs.readFileSync(destMacBin, "utf8")).toBe("MAC_BUNDLE_V1");
    expect(fs.existsSync(destMacMeta)).toBe(true);
    const macMetaText = fs.readFileSync(destMacMeta, "utf8");
    expect(macMetaText).toContain("PluginImporter:");
    expect(macMetaText).toContain("OSX");
    expect(macInstall1.nativePluginPath).toBe(destMacBundle);

    // Backdate mtime and verify identical SHA-256 skips copy
    const past = new Date(Date.now() - 120_000);
    fs.utimesSync(destMacBin, past, past);
    const mtimeBefore = fs.statSync(destMacBin).mtimeMs;
    const macInstall2 = ensureUnityLiveBridgeInstalled(unityDir, repoRoot, {
      nativePluginsRoot: nativeRoot,
      platform: "darwin",
    });
    expect(fs.statSync(destMacBin).mtimeMs).toBe(mtimeBefore);
    expect(macInstall2.nativePluginUpdated).toBe(false);

    // Modify source bytes -> must trigger incremental update
    fs.writeFileSync(macBundleBin, Buffer.from("MAC_BUNDLE_V2"));
    const macInstall3 = ensureUnityLiveBridgeInstalled(unityDir, repoRoot, {
      nativePluginsRoot: nativeRoot,
      platform: "darwin",
    });
    expect(macInstall3.nativePluginUpdated).toBe(true);
    expect(fs.readFileSync(destMacBin, "utf8")).toBe("MAC_BUNDLE_V2");

    // Deploy Windows
    const winInstall1 = ensureUnityLiveBridgeInstalled(unityDir, repoRoot, {
      nativePluginsRoot: nativeRoot,
      platform: "win32",
    });
    const destWinDll = path.join(
      winInstall1.bridgeDir,
      "Plugins",
      "x86_64",
      "GameStudioUnityBridge.dll",
    );
    const destWinMeta = `${destWinDll}.meta`;
    expect(fs.existsSync(destWinDll)).toBe(true);
    expect(fs.readFileSync(destWinDll, "utf8")).toBe("WIN_DLL_V1");
    expect(fs.existsSync(destWinMeta)).toBe(true);
    const winMetaText = fs.readFileSync(destWinMeta, "utf8");
    expect(winMetaText).toContain("PluginImporter:");
    expect(winMetaText).toContain("Win64");

    // Backdate and verify skip
    fs.utimesSync(destWinDll, past, past);
    const winMtimeBefore = fs.statSync(destWinDll).mtimeMs;
    const winInstall2 = ensureUnityLiveBridgeInstalled(unityDir, repoRoot, {
      nativePluginsRoot: nativeRoot,
      platform: "win32",
    });
    expect(fs.statSync(destWinDll).mtimeMs).toBe(winMtimeBefore);
    expect(winInstall2.nativePluginUpdated).toBe(false);

    // .git/info/exclude must keep git status 100% clean
    const excludePath = path.join(repoRoot, ".git", "info", "exclude");
    const excludeContent = fs.readFileSync(excludePath, "utf8");
    expect(excludeContent).toContain("UnityClient/Assets/GameStudioPreviewBridge/");
    const gitStatus = execFileSync("git", ["status", "--short"], {
      cwd: repoRoot,
      encoding: "utf8",
    }).trim();
    expect(gitStatus).toBe("");
  });

  it("2. patches macOS Info.plist with LSUIElement in GameStudioStandaloneBuilder.cs", () => {
    expect(UNITY_STANDALONE_BUILDER_CS).toContain("BuildStandaloneForPreview");
    expect(UNITY_STANDALONE_BUILDER_CS).toContain("Info.plist");
    expect(UNITY_STANDALONE_BUILDER_CS).toContain("LSUIElement");
    expect(UNITY_STANDALONE_BUILDER_CS).toContain("<true/>");
    expect(UNITY_STANDALONE_BUILDER_CS).toContain("BuildTarget.StandaloneOSX");
    expect(UNITY_STANDALONE_BUILDER_CS).toContain("ConfigureHostMacOsArchitecture");
    expect(UNITY_STANDALONE_BUILDER_CS).toContain("PlayerSettings.resizableWindow = true;");
    expect(UNITY_STANDALONE_BUILDER_CS).not.toContain(".Take(1)");
  });

  it("3. wires P/Invoke, DllNotFoundException fallback, v3 stream commands, snapshots & stall fallback in GameStudioLiveBridge.cs", () => {
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain('[DllImport("GameStudioUnityBridge")]');
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("DllNotFoundException");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("set_stream_mode");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("set_streaming");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("request_keyframe");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("request_snapshot");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("snapshot_result");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("surface_ready");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("Application.runInBackground = true");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("Camera.allCameras");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("GL.IssuePluginEvent");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("CaptureScreenshotIntoRenderTexture");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("AsyncGPUReadback");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("InputSystem.QueueStateEvent");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("BackgroundBehavior.IgnoreFocus");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("GameStudioVirtualMouse");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("DispatchUruiPointerEvent");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("gs_bridge_inject_pointer");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("_capturePendingSince");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("PollNativeCapabilitiesIfChanged");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("_lastObservedActiveSlot");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("public int buttons = -1;");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("EnsureAttachedInEditorPlayMode");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("beginDragHandler");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("dragHandler");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("endDragHandler");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("delta = delta,");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("_incomingInputs");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("Screen.SetResolution");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("FitWithinBoxPreservingAspect");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("GetDisplaySafeWindowBounds");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("RecloakBackgroundWindowIfNeeded");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("SyncActualScreenResolutionIfDiverged");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("syncStreamSize");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("StepOneFrameCoroutine");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("gs_bridge_inject_editor_pointer");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("ApplyEditorGameViewSize");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("TryGetEditorGameViewScreenRect");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("SimulatedSafeArea");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain('case "exit_play":');
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("gs_bridge_configure_background_window(2)");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("gs_bridge_configure_background_window(3)");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("public bool backgroundEditor;");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("GAMESTUDIO_BACKGROUND_EDITOR");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("Application.isBatchMode");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("QualitySettings.vSyncCount = 0;");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("Application.targetFrameRate");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("forceDirectUiDispatch");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain('if (_carrier != "editor_attach" || !_backgroundEditor)');
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain('case "refresh_assets":');
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("EditorApplication.QueuePlayerLoopUpdate()");
    expect(UNITY_EDITOR_LIVE_BRIDGE_CS).toContain("[InitializeOnLoad]");
    expect(UNITY_EDITOR_LIVE_BRIDGE_CS).toContain("EditorApplication.update");
    expect(UNITY_EDITOR_LIVE_BRIDGE_CS).toContain("EditorApplication.isPlaying");
    expect(UNITY_EDITOR_LIVE_BRIDGE_CS).toContain("HideFlags.HideAndDontSave");
    expect(UNITY_EDITOR_LIVE_BRIDGE_CS).toContain("live-attach.json");
    expect(UNITY_EDITOR_LIVE_BRIDGE_CS).toContain('cmd.action == "set_resolution"');
    expect(UNITY_EDITOR_LIVE_BRIDGE_CS).toContain('cmd.action == "refresh_assets"');
    expect(UNITY_EDITOR_LIVE_BRIDGE_CS).toContain("public bool backgroundEditor;");
    expect(UNITY_EDITOR_LIVE_BRIDGE_CS).toContain("GAMESTUDIO_BACKGROUND_EDITOR");
    expect(UNITY_EDITOR_LIVE_BRIDGE_CS).toContain("gs_bridge_configure_background_window(3)");
    expect(UNITY_EDITOR_LIVE_BRIDGE_CS).toContain("gs_bridge_configure_background_window(2)");
    expect(UNITY_EDITOR_LIVE_BRIDGE_CS).toContain("ApplyEditorBackgroundWindowModeIfNeeded");
    expect(UNITY_EDITOR_LIVE_BRIDGE_CS).toContain("attach.autoEnterPlay");
    expect(UNITY_EDITOR_LIVE_BRIDGE_CS).toContain("EditorUtility.scriptCompilationFailed");
    expect(UNITY_EDITOR_LIVE_BRIDGE_CS).toContain("AUTO_PLAY_SESSION_KEY");
    expect(UNITY_EDITOR_LIVE_BRIDGE_CS).toContain("SessionState.SetBool");
    expect(UNITY_EDITOR_LIVE_BRIDGE_CS).toContain("ApplyEditorGameViewSize");
    expect(UNITY_EDITOR_LIVE_BRIDGE_CS).toContain("bridge_error");
    expect(UNITY_EDITOR_LIVE_BRIDGE_CS).toContain("COMPILED_BRIDGE_VERSION = 5");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("#if ENABLE_LEGACY_INPUT_MANAGER");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("ResolveLegacyTouchSimulation");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("TryDispatchLegacySimulatedTouch");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("UpdateSimulatedTouchStationary");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("CleanupLegacySimulatedTouch");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("SimulateTouch");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("simulateTouchEnabled");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("simulateMouseWithTouches");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("TouchPhase.Stationary");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("legacyTouchInjected");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("if (isTransition && handledAnyInput)");

    // Verify Windows build script & C++ source hygiene (oleaut32.lib, async MFT events, AcquireSync == S_OK, COM init, window class filter)
    const buildScriptSrc = fs.readFileSync(BUILD_SCRIPT_PATH, "utf8");
    const winCppSrc = fs.readFileSync(
      path.join(REPO_ROOT, "native/unity-bridge/windows/gs_unity_bridge_win.cpp"),
      "utf8",
    );
    expect(buildScriptSrc).toContain('"oleaut32.lib"');
    expect(buildScriptSrc).toContain('"uuid.lib"');
    expect(buildScriptSrc).toContain("runCompiler");
    expect(winCppSrc).toContain("#include <cmath>");
    expect(winCppSrc).toContain("#include <cwchar>");
    expect(winCppSrc).toContain("#include <objbase.h>");
    expect(winCppSrc).not.toContain("#include <wmcodecdsp.h>");
    expect(winCppSrc).toContain("#include <oleauto.h>");
    expect(winCppSrc).toContain('#pragma comment(lib, "oleaut32.lib")');
    expect(winCppSrc).toContain('#pragma comment(lib, "uuid.lib")');
    expect(winCppSrc).toContain("IMFMediaEventGenerator");
    expect(winCppSrc).toContain("METransformNeedInput");
    expect(winCppSrc).toContain("METransformHaveOutput");
    expect(winCppSrc).toContain("AcquireSync(0, 16) == S_OK");
    expect(winCppSrc).toContain("CoInitializeEx");
    expect(winCppSrc).toContain("UnityWndClass");
    expect(winCppSrc).toContain("ResolveSubresource");
    expect(winCppSrc).toContain("IsBgraCompatibleSource");
    expect(winCppSrc).toMatch(
      /if\s*\(desc\.SampleDesc\.Count\s*>\s*1\)\s*\{\s*return\s+desc\.Format\s*==\s*DXGI_FORMAT_B8G8R8A8_UNORM;/,
    );
    expect(winCppSrc).toContain("CopySubresourceRegion");

    // Real-machine Unity 6 URP orientation fix: native GPU vertical flip (Metal fragment / D3D11 CS) + CPU RGBA row flip for JPEG
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("FlipRgbaRowsVertically");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain(
      "int flipY = (usedOffscreenCamera || !SystemInfo.graphicsUVStartsAtTop) ? 1 : 0;",
    );
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain(
      "bool flipCpuRows = !usedOffscreenCamera && SystemInfo.graphicsUVStartsAtTop;",
    );
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain(
      "gs_bridge_submit_texture(_captureRt.GetNativeTexturePtr(), (uint)w, (uint)h, flipY);",
    );
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain(
      "UnityEngine.ScreenCapture, UnityEngine.ScreenCaptureModule",
    );
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).not.toContain(
      "ScreenCapture.CaptureScreenshotIntoRenderTexture(",
    );
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("EnsureReadbackTarget");
    expect(UNITY_LIVE_BRIDGE_RUNTIME_CS).toContain("CaptureFrameIntoTarget(_captureRt, false)");
    expect(winCppSrc).toContain("std::to_string(GetCurrentProcessId())");
    expect(winCppSrc).toContain("out_info->flipped_y = 0;");
    expect(winCppSrc).toContain("d3dcompiler_47.dll");
    expect(winCppSrc).toContain("FlipTextureOnGpuLocked");
    expect(winCppSrc).toContain("subtype == MFVideoFormat_H264");
    expect(winCppSrc).toContain("GetOutputStreamInfo(0, &info)");
    expect(winCppSrc).toContain(
      "GS_FLAG_KEYFRAME | (has_sps_pps ? GS_FLAG_SPS_PPS : 0)",
    );
    const macMmSrc = fs.readFileSync(
      path.join(REPO_ROOT, "native/unity-bridge/macos/gs_unity_bridge_macos.mm"),
      "utf8",
    );
    expect(macMmSrc).toContain(
      "const bool is_metal = (g_state.renderer == kUnityGfxRendererMetal);",
    );
    expect(macMmSrc).toContain("encodeSrgb");
    expect(macMmSrc).toContain("GsHookedMouseLocationOutsideOfEventStream");
    expect(macMmSrc).toContain("[view mouseDragged:ev]");
    expect(macMmSrc).toContain("gs_bridge_macos_selftest_pointer_drag");
    expect(macMmSrc).toContain("editor_bg_cloaked");
    expect(macMmSrc).toContain("GsSwizzledMakeKeyAndOrderFront");
    expect(macMmSrc).toContain("GsSwizzledActivateIgnoringOtherApps");
    expect(macMmSrc).toContain("gs_bridge_macos_selftest_background_editor_mode");
    expect(winCppSrc).toContain("cloak_enabled == 1 || cloak_enabled == 3");
  });

  it.skipIf(process.platform !== "darwin")(
    "4. compiles real macOS Metal/IOSurface/VideoToolbox bundle and verifies IOSurfaceLookup + Annex-B SPS/PPS/IDR via selftest probe",
    () => {
      expect(fs.existsSync(BUILD_SCRIPT_PATH)).toBe(true);

      const arch = process.arch === "arm64" ? "arm64" : "x64";
      execFileSync(process.execPath, [BUILD_SCRIPT_PATH, "--arch", arch], {
        cwd: REPO_ROOT,
        stdio: "pipe",
        env: { ...process.env, TMPDIR: TEMP_BASE },
      });

      const pluginRoot = path.join(REPO_ROOT, "apps/server/dist/native-plugins/unity-bridge");
      const manifestPath = path.join(pluginRoot, "manifest.json");
      const bundlePath = path.join(pluginRoot, "macos", "GameStudioUnityBridge.bundle");
      const binaryPath = path.join(bundlePath, "Contents", "MacOS", "GameStudioUnityBridge");

      expect(fs.existsSync(manifestPath)).toBe(true);
      expect(fs.existsSync(binaryPath)).toBe(true);

      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
        platform: string;
        arch: string;
        sha256: string;
        relativePath: string;
      };
      expect(manifest.platform).toBe("darwin");
      expect(manifest.arch).toBe(arch);
      expect(manifest.relativePath).toContain("GameStudioUnityBridge.bundle");
      expect(manifest.sha256).toMatch(/^[0-9a-f]{64}$/);
      // For a single-binary bundle manifest hash, verify manifest sha256 matches actual file or dir hash cleanly
      expect(
        manifest.sha256.length === 64 &&
          fs.existsSync(path.join(pluginRoot, manifest.relativePath)),
      ).toBe(true);

      // Compile & run a native C++ probe that dlopens the built bundle and calls gs_bridge_macos_selftest_encode_frame
      const probeDir = makeTmp("gs-native-probe-");
      const probeCpp = path.join(probeDir, "probe.cpp");
      const probeBin = path.join(probeDir, "probe");
      const outAnnexB = path.join(probeDir, "out.h264");

      fs.writeFileSync(
        probeCpp,
        `#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <dlfcn.h>
#include <fstream>
#include <vector>

typedef int32_t (*SelfTestFn)(
    uint32_t width,
    uint32_t height,
    uint8_t* out_annexb,
    int32_t out_capacity,
    int32_t* out_size,
    uint32_t* out_surface_id,
    int32_t* out_lookup_ok,
    int32_t* out_flags
);

typedef int32_t (*DragSelfTestFn)(
    int32_t* out_down_count,
    int32_t* out_drag_count,
    int32_t* out_up_count,
    float* out_last_x,
    float* out_last_y
);

typedef int32_t (*BgEditorSelfTestFn)(
    int32_t* out_cloaked_ok,
    int32_t* out_swizzle_blocked,
    int32_t* out_restored_ok
);

int main(int argc, char** argv) {
    if (argc < 3) return 2;
    void* handle = dlopen(argv[1], RTLD_NOW | RTLD_LOCAL);
    if (!handle) {
        std::fprintf(stderr, "dlopen failed: %s\\n", dlerror());
        return 3;
    }
    auto fn = reinterpret_cast<SelfTestFn>(dlsym(handle, "gs_bridge_macos_selftest_encode_frame"));
    if (!fn) {
        std::fprintf(stderr, "dlsym failed: %s\\n", dlerror());
        return 4;
    }
    std::vector<uint8_t> buf(2 * 1024 * 1024, 0);
    int32_t out_size = 0;
    uint32_t surface_id = 0;
    int32_t lookup_ok = 0;
    int32_t flags = 0;
    int32_t rc = fn(640, 360, buf.data(), static_cast<int32_t>(buf.size()), &out_size, &surface_id, &lookup_ok, &flags);
    if (rc != 0) {
        std::fprintf(stderr, "selftest rc=%d\\n", rc);
        return 5;
    }
    if (surface_id == 0 || lookup_ok != 1 || out_size <= 16) {
        std::fprintf(stderr, "invalid output surface_id=%u lookup_ok=%d out_size=%d\\n", surface_id, lookup_ok, out_size);
        return 6;
    }
    std::ofstream ofs(argv[2], std::ios::binary);
    ofs.write(reinterpret_cast<const char*>(buf.data()), out_size);
    ofs.close();
    std::printf("OK surface_id=%u lookup_ok=%d bytes=%d flags=%d\\n", surface_id, lookup_ok, out_size, flags);
    auto drag_fn = reinterpret_cast<DragSelfTestFn>(dlsym(handle, "gs_bridge_macos_selftest_pointer_drag"));
    if (!drag_fn) {
        std::fprintf(stderr, "dlsym drag selftest failed: %s\\n", dlerror());
        return 7;
    }
    int32_t downs = 0, drags = 0, ups = 0;
    float lx = 0.0f, ly = 0.0f;
    int32_t drc = drag_fn(&downs, &drags, &ups, &lx, &ly);
    if (drc != 0) {
        std::fprintf(stderr, "drag selftest rc=%d downs=%d drags=%d ups=%d lx=%.1f ly=%.1f\\n", drc, downs, drags, ups, lx, ly);
        return 8;
    }
    std::printf("DRAG_OK downs=%d drags=%d ups=%d last=(%.1f,%.1f)\\n", downs, drags, ups, lx, ly);
    auto bg_fn = reinterpret_cast<BgEditorSelfTestFn>(dlsym(handle, "gs_bridge_macos_selftest_background_editor_mode"));
    if (!bg_fn) {
        std::fprintf(stderr, "dlsym bg editor selftest failed: %s\\n", dlerror());
        return 9;
    }
    int32_t cloaked_ok = 0, swizzle_blocked = 0, restored_ok = 0;
    int32_t brc = bg_fn(&cloaked_ok, &swizzle_blocked, &restored_ok);
    if (brc != 0) {
        std::fprintf(stderr, "bg editor selftest rc=%d cloaked=%d blocked=%d restored=%d\\n", brc, cloaked_ok, swizzle_blocked, restored_ok);
        return 10;
    }
    std::printf("BG_EDITOR_OK cloaked=%d blocked=%d restored=%d\\n", cloaked_ok, swizzle_blocked, restored_ok);
    dlclose(handle);
    return 0;
}
`,
        "utf8",
      );

      execFileSync(
        "/usr/bin/clang++",
        ["-std=c++17", "-arch", arch === "arm64" ? "arm64" : "x86_64", probeCpp, "-o", probeBin],
        { stdio: "pipe", env: { ...process.env, TMPDIR: TEMP_BASE } },
      );

      const probeOut = execFileSync(probeBin, [binaryPath, outAnnexB], {
        encoding: "utf8",
        env: { ...process.env, TMPDIR: TEMP_BASE },
      });
      expect(probeOut).toContain("OK surface_id=");
      expect(probeOut).toContain("lookup_ok=1");
      expect(probeOut).toContain("flags=3"); // keyframe (1) | sps_pps_prepended (2)
      expect(probeOut).toContain("DRAG_OK downs=1 drags=2 ups=1 last=(150.0,40.0)");
      expect(probeOut).toContain("BG_EDITOR_OK cloaked=1 blocked=1 restored=1");

      // Parse Annex-B NAL units and assert SPS (7), PPS (8), and IDR (5) are present, starting with 00 00 00 01!
      const annexb = fs.readFileSync(outAnnexB);
      expect(annexb.length).toBeGreaterThan(32);
      expect(annexb[0]).toBe(0);
      expect(annexb[1]).toBe(0);
      expect(annexb[2]).toBe(0);
      expect(annexb[3]).toBe(1);

      const nalTypes: number[] = [];
      for (let i = 0; i + 4 < annexb.length; i += 1) {
        if (annexb[i] === 0 && annexb[i + 1] === 0 && annexb[i + 2] === 0 && annexb[i + 3] === 1) {
          nalTypes.push(annexb[i + 4]! & 0x1f);
          i += 3;
        }
      }
      expect(nalTypes[0]).toBe(7); // SPS first
      expect(nalTypes).toContain(8); // PPS
      expect(nalTypes).toContain(5); // IDR

      // Verify manifest sha256 matches the actual built bundle binary hash exactly
      const actualBinHash = crypto
        .createHash("sha256")
        .update(fs.readFileSync(binaryPath))
        .digest("hex");
      expect(manifest.sha256).toBe(actualBinHash);
    },
    60_000,
  );

  it("4. exposes every GameStudioLiveBridge static member referenced by Editor/Standalone scripts as public static", () => {
    const referencedMembers = new Set<string>();
    const refRegex = /\bGameStudioLiveBridge\.([A-Za-z_][A-Za-z0-9_]*)\s*(?:\(|$|\b)/g;
    for (const src of [UNITY_EDITOR_LIVE_BRIDGE_CS, UNITY_STANDALONE_BUILDER_CS]) {
      const codeOnly = src
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/[^\n]*/g, "");
      for (const match of codeOnly.matchAll(refRegex)) {
        if (match[1]) referencedMembers.add(match[1]);
      }
    }

    expect(referencedMembers.size).toBeGreaterThanOrEqual(4);
    expect(referencedMembers.has("FitStreamResolution")).toBe(true);
    expect(referencedMembers.has("FitWithinBoxPreservingAspect")).toBe(true);

    for (const member of referencedMembers) {
      const publicDecl = new RegExp(
        `\\bpublic\\s+static\\s+(?:[\\w<>\\[\\],?]+\\s+)+${member}\\b`,
      );
      expect(
        UNITY_LIVE_BRIDGE_RUNTIME_CS,
        `GameStudioLiveBridge.${member} must be declared public static for cross-assembly access from Assembly-CSharp-Editor`,
      ).toMatch(publicDecl);
    }
  });
});
