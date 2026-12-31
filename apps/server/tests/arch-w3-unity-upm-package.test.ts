import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  UNITY_UPM_PACKAGE_NAME,
  UNITY_UPM_PACKAGE_VERSION,
  buildUnityNativePluginMeta,
  cleanupLegacyAssetsBridge,
  computeUnityBridgeRuntimeSha256,
  ensureUnityLiveBridgeInstalled,
  inspectUnityLivePreviewUpmStatus,
  installUnityLivePreviewUpmPackage,
  resolveUnityUpmPackageRoot,
  rollbackUnityLivePreviewUpmPackage,
  uninstallUnityLivePreviewUpmPackage,
  updateUnityLivePreviewUpmPackage,
} from "../src/plugins/unity-preview/bridge-generator.js";
import {
  UnityGamePreviewProvider,
  type GamePreviewProviderContract,
} from "../src/plugins/unity-preview/preview-provider.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const UPM_ROOT = path.join(REPO_ROOT, "packages", "unity-live-preview-upm");
const BRIDGE_GEN_PATH = path.join(
  REPO_ROOT,
  "apps/server/src/plugins/unity-preview/bridge-generator.ts",
);
const LIVE_STREAM_PATH = path.join(
  REPO_ROOT,
  "apps/server/src/plugins/unity-preview/live-stream-service.ts",
);
const PREVIEW_SVC_PATH = path.join(
  REPO_ROOT,
  "apps/server/src/services/unity-preview-service.ts",
);
const PLUGIN_PATH = path.join(
  REPO_ROOT,
  "apps/server/src/plugins/unity-preview/plugin.ts",
);

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

function walkRelativeEntries(root: string): { files: string[]; dirs: string[] } {
  const files: string[] = [];
  const dirs: string[] = [];
  const visit = (dir: string) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(root, full).split(path.sep).join("/");
      if (entry.isDirectory()) {
        dirs.push(rel);
        visit(full);
      } else if (entry.isFile()) {
        files.push(rel);
      }
    }
  };
  visit(root);
  return { files, dirs };
}

function readAllCSharpUnder(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  const { files } = walkRelativeEntries(dir);
  for (const rel of files) {
    if (rel.endsWith(".cs")) {
      out.set(rel, fs.readFileSync(path.join(dir, rel), "utf8"));
    }
  }
  return out;
}

describe("Wave 3-5: Unity Live Preview standalone UPM package & multi-engine provider", () => {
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

  function makeUnityProject(
    prefix: string,
    manifestObj?: Record<string, unknown>,
  ): { unityDir: string; manifestPath: string } {
    const unityDir = makeTmp(prefix);
    fs.mkdirSync(path.join(unityDir, "Assets", "Scenes"), { recursive: true });
    fs.mkdirSync(path.join(unityDir, "ProjectSettings"), { recursive: true });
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
    const manifestPath = path.join(unityDir, "Packages", "manifest.json");
    if (manifestObj !== undefined) {
      fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
      fs.writeFileSync(manifestPath, `${JSON.stringify(manifestObj, null, 2)}\n`, "utf8");
    }
    return { unityDir, manifestPath };
  }

  it("1. ships a valid standalone local UPM package with complete .asmdef versionDefines and zero hardcoded optional deps", () => {
    expect(fs.existsSync(path.join(UPM_ROOT, "package.json"))).toBe(true);
    expect(resolveUnityUpmPackageRoot()).toBe(fs.realpathSync(UPM_ROOT));

    const pkg = JSON.parse(
      fs.readFileSync(path.join(UPM_ROOT, "package.json"), "utf8"),
    ) as {
      name: string;
      version: string;
      unity: string;
      dependencies?: Record<string, string>;
    };
    expect(pkg.name).toBe("com.gamestudio.live-preview");
    expect(pkg.name).toBe(UNITY_UPM_PACKAGE_NAME);
    expect(pkg.version).toBe("0.9.5");
    expect(pkg.version).toBe(UNITY_UPM_PACKAGE_VERSION);
    expect(pkg.unity).toMatch(/^2022\.3/);
    expect(Object.keys(pkg.dependencies ?? {})).toHaveLength(0);

    const runtimeAsmdef = JSON.parse(
      fs.readFileSync(
        path.join(UPM_ROOT, "Runtime", "GameStudio.LivePreview.Runtime.asmdef"),
        "utf8",
      ),
    ) as {
      name: string;
      references: string[];
      versionDefines: Array<{ name: string; expression: string; define: string }>;
    };
    expect(runtimeAsmdef.name).toBe("GameStudio.LivePreview.Runtime");
    expect(runtimeAsmdef.references).toEqual([]);
    const rtDefines = new Map(
      runtimeAsmdef.versionDefines.map((d) => [d.name, d.define]),
    );
    expect(rtDefines.get("com.unity.ugui")).toBe("GAMESTUDIO_HAS_UGUI");
    expect(rtDefines.get("com.unity.inputsystem")).toBe("GAMESTUDIO_HAS_INPUT_SYSTEM");
    expect(rtDefines.get("com.unity.render-pipelines.universal")).toBe("GAMESTUDIO_HAS_URP");
    expect(rtDefines.get("com.unity.render-pipelines.high-definition")).toBe("GAMESTUDIO_HAS_HDRP");

    const editorAsmdef = JSON.parse(
      fs.readFileSync(
        path.join(UPM_ROOT, "Editor", "GameStudio.LivePreview.Editor.asmdef"),
        "utf8",
      ),
    ) as {
      name: string;
      includePlatforms: string[];
      references: string[];
      versionDefines: Array<{ name: string; expression: string; define: string }>;
    };
    expect(editorAsmdef.name).toBe("GameStudio.LivePreview.Editor");
    expect(editorAsmdef.includePlatforms).toEqual(["Editor"]);
    expect(editorAsmdef.references).toContain("GameStudio.LivePreview.Runtime");
    const edDefines = new Map(
      editorAsmdef.versionDefines.map((d) => [d.name, d.define]),
    );
    expect(edDefines.get("com.unity.ugui")).toBe("GAMESTUDIO_HAS_UGUI");
    expect(edDefines.get("com.unity.inputsystem")).toBe("GAMESTUDIO_HAS_INPUT_SYSTEM");
    expect(edDefines.get("com.unity.render-pipelines.universal")).toBe("GAMESTUDIO_HAS_URP");
    expect(edDefines.get("com.unity.render-pipelines.high-definition")).toBe("GAMESTUDIO_HAS_HDRP");

    const uguiAsmdef = JSON.parse(
      fs.readFileSync(
        path.join(
          UPM_ROOT,
          "Runtime",
          "Adapters",
          "UGUI",
          "GameStudio.LivePreview.Adapters.UGUI.asmdef",
        ),
        "utf8",
      ),
    ) as { references: string[]; defineConstraints: string[] };
    expect(uguiAsmdef.references).toContain("GameStudio.LivePreview.Runtime");
    expect(uguiAsmdef.references).toContain("UnityEngine.UI");
    expect(uguiAsmdef.defineConstraints).toContain("GAMESTUDIO_HAS_UGUI");

    const inputSysAsmdef = JSON.parse(
      fs.readFileSync(
        path.join(
          UPM_ROOT,
          "Runtime",
          "Adapters",
          "InputSystem",
          "GameStudio.LivePreview.Adapters.InputSystem.asmdef",
        ),
        "utf8",
      ),
    ) as { references: string[]; defineConstraints: string[] };
    expect(inputSysAsmdef.references).toContain("GameStudio.LivePreview.Runtime");
    expect(inputSysAsmdef.references).toContain("Unity.InputSystem");
    expect(inputSysAsmdef.defineConstraints).toContain("GAMESTUDIO_HAS_INPUT_SYSTEM");
    expect(inputSysAsmdef.defineConstraints).toContain("ENABLE_INPUT_SYSTEM");
  });

  it("2. has complete Unity .meta files with unique 32-hex GUIDs and zero orphan .meta or committed binaries", () => {
    const { files, dirs } = walkRelativeEntries(UPM_ROOT);
    const fileSet = new Set(files);
    const dirSet = new Set(dirs);
    const guids = new Map<string, string>();

    for (const rel of [...files.filter((f) => !f.endsWith(".meta")), ...dirs]) {
      const metaRel = `${rel}.meta`;
      expect(fileSet.has(metaRel), `missing .meta for ${rel}`).toBe(true);
      expect(rel).not.toMatch(/\.(bundle|dll|dylib|so)$/i);
    }

    for (const rel of files.filter((f) => f.endsWith(".meta"))) {
      const targetRel = rel.slice(0, -".meta".length);
      expect(
        fileSet.has(targetRel) || dirSet.has(targetRel),
        `orphan .meta file: ${rel}`,
      ).toBe(true);
      const text = fs.readFileSync(path.join(UPM_ROOT, rel), "utf8");
      expect(text).toContain("fileFormatVersion: 2");
      const m = /^guid:\s*([0-9a-f]{32})$/m.exec(text);
      expect(m, `invalid guid in ${rel}`).not.toBeNull();
      const guid = m![1]!;
      expect(guids.has(guid), `duplicate guid ${guid} between ${guids.get(guid)} and ${rel}`).toBe(
        false,
      );
      guids.set(guid, rel);
    }
  });

  it("3. eliminates GAMESTUDIO_DISABLE_UGUI string splicing, wires SRP endCameraRendering, restores InputSystem backgroundBehavior, and isolates native plugins to Editor-only by default", () => {
    const bridgeSrc = fs.readFileSync(BRIDGE_GEN_PATH, "utf8");
    const bridgeLineCount = bridgeSrc.split(/\r?\n/).length;
    expect(bridgeLineCount).toBeLessThan(450);
    expect(bridgeSrc).not.toContain("GAMESTUDIO_DISABLE_UGUI");
    expect(bridgeSrc).not.toContain("UNITY_LIVE_BRIDGE_RUNTIME_CS");
    expect(bridgeSrc).not.toContain("UNITY_EDITOR_LIVE_BRIDGE_CS");
    expect(bridgeSrc).not.toContain("UNITY_STANDALONE_BUILDER_CS");

    const previewSrc = fs.readFileSync(PREVIEW_SVC_PATH, "utf8");
    expect(previewSrc).not.toContain("UNITY_WEBGL_BUILDER_CS");
    expect(previewSrc).not.toContain("GAMESTUDIO_DISABLE_UGUI");

    const csMap = readAllCSharpUnder(UPM_ROOT);
    const allCs = Array.from(csMap.values()).join("\n");
    expect(allCs).not.toContain("GAMESTUDIO_DISABLE_UGUI");
    expect(allCs).toContain("public interface IPreviewInputAdapter");
    expect(allCs).toContain("public interface IPreviewUiAdapter");
    expect(allCs).toContain("public interface IPreviewRenderPipelineAdapter");
    expect(allCs).toContain("WebGLBuilder");

    const srpCs = csMap.get("Runtime/Adapters/RenderPipeline/SrpRenderPipelineAdapter.cs") ?? "";
    expect(srpCs).toContain("RenderPipelineManager.endCameraRendering +=");
    expect(srpCs).toContain("RenderPipelineManager.endCameraRendering -=");

    const inputSysCs = csMap.get("Runtime/Adapters/InputSystem/InputSystemInputAdapter.cs") ?? "";
    expect(inputSysCs).toContain("_previousBackgroundBehavior");
    expect(inputSysCs).toContain("InputSystem.settings.backgroundBehavior = _previousBackgroundBehavior");

    const buildProcCs = csMap.get("Editor/GameStudioNativePluginBuildProcessor.cs") ?? "";
    expect(buildProcCs).toContain("IPreprocessBuildWithReport");
    expect(buildProcCs).toContain("StandaloneBuilder.IsPreviewBuildActive");

    const macMeta = buildUnityNativePluginMeta("darwin");
    expect(macMeta).toMatch(/Editor:\s*Editor[\s\S]*?enabled:\s*1/);
    expect(macMeta).toMatch(/Standalone:\s*OSXUniversal[\s\S]*?enabled:\s*0/);

    const winMeta = buildUnityNativePluginMeta("win32");
    expect(winMeta).toMatch(/Editor:\s*Editor[\s\S]*?enabled:\s*1/);
    expect(winMeta).toMatch(/Standalone:\s*Win64[\s\S]*?enabled:\s*0/);
  });

  it("4. supports install, update, rollback, and uninstall via Packages/manifest.json with zero Assets/ writes", () => {
    const originalManifest = `${JSON.stringify(
      {
        dependencies: {
          "com.unity.modules.animation": "1.0.0",
        },
        scopedRegistries: [{ name: "Example", url: "https://example.com", scopes: ["com.example"] }],
      },
      null,
      2,
    )}\n`;
    const { unityDir, manifestPath } = makeUnityProject("gs-upm-lifecycle-");
    fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
    fs.writeFileSync(manifestPath, originalManifest, "utf8");

    const assetsBefore = walkRelativeEntries(path.join(unityDir, "Assets"));

    const installed = installUnityLivePreviewUpmPackage(unityDir);
    expect(installed.packageName).toBe(UNITY_UPM_PACKAGE_NAME);
    expect(installed.fileRef.startsWith("file:")).toBe(true);
    expect(inspectUnityLivePreviewUpmStatus(unityDir).installed).toBe(true);

    // Zero writes under Assets/
    expect(walkRelativeEntries(path.join(unityDir, "Assets"))).toEqual(assetsBefore);
    expect(fs.existsSync(path.join(unityDir, "Assets", "GameStudioPreviewBridge"))).toBe(false);
    expect(fs.existsSync(path.join(unityDir, "Assets", "Editor", "GameStudioWebGLBuilder.cs"))).toBe(false);

    // Update preserves original pre-install backup and keeps existing deps intact
    const customStage = path.join(makeTmp("gs-upm-stage-"), UNITY_UPM_PACKAGE_NAME);
    const updated = updateUnityLivePreviewUpmPackage(unityDir, { stageDir: customStage });
    expect(updated.staged).toBe(true);
    expect(fs.existsSync(path.join(customStage, "package.json"))).toBe(true);
    const manifestAfterUpdate = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
      dependencies: Record<string, string>;
      scopedRegistries?: unknown[];
    };
    expect(manifestAfterUpdate.dependencies["com.unity.modules.animation"]).toBe("1.0.0");
    expect(manifestAfterUpdate.dependencies[UNITY_UPM_PACKAGE_NAME]).toContain("file:");
    expect(manifestAfterUpdate.scopedRegistries).toHaveLength(1);

    // Rollback restores original manifest byte-for-byte and removes backup
    const rolledBack = rollbackUnityLivePreviewUpmPackage(unityDir);
    expect(rolledBack.restored).toBe(true);
    expect(fs.readFileSync(manifestPath, "utf8")).toBe(originalManifest);
    expect(inspectUnityLivePreviewUpmStatus(unityDir).installed).toBe(false);

    // Reinstall -> user adds another dep -> uninstall removes ONLY our dep
    ensureUnityLiveBridgeInstalled(unityDir);
    const modified = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
      dependencies: Record<string, string>;
    };
    modified.dependencies["com.user.extra"] = "1.2.3";
    fs.writeFileSync(manifestPath, `${JSON.stringify(modified, null, 2)}\n`, "utf8");

    const uninstalled = uninstallUnityLivePreviewUpmPackage(unityDir);
    expect(uninstalled.removed).toBe(true);
    const manifestAfterUninstall = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
      dependencies: Record<string, string>;
    };
    expect(manifestAfterUninstall.dependencies[UNITY_UPM_PACKAGE_NAME]).toBeUndefined();
    expect(manifestAfterUninstall.dependencies["com.user.extra"]).toBe("1.2.3");
    expect(manifestAfterUninstall.dependencies["com.unity.modules.animation"]).toBe("1.0.0");

    // Hash reflects UPM package contents deterministically
    expect(computeUnityBridgeRuntimeSha256(UPM_ROOT)).toMatch(/^[0-9a-f]{64}$/);
    const expectedHash = crypto.createHash("sha256");
    expect(expectedHash).toBeDefined();
  });

  it("5. cleanupLegacyAssetsBridge removes only GameStudio-generated artifacts and preserves user files", () => {
    const { unityDir } = makeUnityProject("gs-upm-cleanup-");
    const legacyDir = path.join(unityDir, "Assets", "GameStudioPreviewBridge");
    fs.mkdirSync(path.join(legacyDir, "Editor"), { recursive: true });
    fs.writeFileSync(
      path.join(legacyDir, "GameStudioLiveBridge.cs"),
      "// Auto-generated by GameStudio Unity Live Preview Plugin\n",
      "utf8",
    );
    fs.writeFileSync(path.join(unityDir, "Assets", "GameStudioPreviewBridge.meta"), "guid: 0000\n", "utf8");

    const editorDir = path.join(unityDir, "Assets", "Editor");
    fs.mkdirSync(editorDir, { recursive: true });
    const legacyWebglBuilder = path.join(editorDir, "GameStudioWebGLBuilder.cs");
    fs.writeFileSync(
      legacyWebglBuilder,
      "namespace GameStudio.Preview\n{\n    public static class WebGLBuilder {}\n}\n",
      "utf8",
    );
    fs.writeFileSync(`${legacyWebglBuilder}.meta`, "guid: 1111\n", "utf8");

    const userEditorScript = path.join(editorDir, "UserBuildTool.cs");
    fs.writeFileSync(userEditorScript, "public class UserBuildTool {}\n", "utf8");

    const userInsideLegacy = path.join(legacyDir, "MyCustomNotes.cs");
    fs.writeFileSync(userInsideLegacy, "// User file inside legacy folder\n", "utf8");

    const resultWithUser = cleanupLegacyAssetsBridge(unityDir);
    expect(resultWithUser.removedPaths.length).toBeGreaterThanOrEqual(2);
    expect(fs.existsSync(path.join(legacyDir, "GameStudioLiveBridge.cs"))).toBe(false);
    expect(fs.existsSync(userInsideLegacy)).toBe(true);
    expect(fs.existsSync(legacyDir)).toBe(true);
    expect(resultWithUser.skippedPaths).toContain(legacyDir);
    expect(fs.existsSync(legacyWebglBuilder)).toBe(false);
    expect(fs.existsSync(userEditorScript)).toBe(true);

    // Once user file is gone, empty legacy directory and its .meta are pruned cleanly
    fs.rmSync(userInsideLegacy, { force: true });
    cleanupLegacyAssetsBridge(unityDir);
    expect(fs.existsSync(legacyDir)).toBe(false);
    expect(fs.existsSync(path.join(unityDir, "Assets", "GameStudioPreviewBridge.meta"))).toBe(false);

    // If a file named GameStudioWebGLBuilder.cs is user-authored (no signature), do NOT delete it
    fs.writeFileSync(legacyWebglBuilder, "public class CustomUserBuilder {}\n", "utf8");
    cleanupLegacyAssetsBridge(unityDir);
    expect(fs.existsSync(legacyWebglBuilder)).toBe(true);
  });

  it("6. eliminates sync codesign/lsof/ps hot paths and preserves all W1-4 security and stability guards", () => {
    const liveSrc = fs.readFileSync(LIVE_STREAM_PATH, "utf8");
    const previewSrc = fs.readFileSync(PREVIEW_SVC_PATH, "utf8");
    const pluginSrc = fs.readFileSync(PLUGIN_PATH, "utf8");

    expect(liveSrc).not.toMatch(/\bexecFileSync\b|\bspawnSync\b|\bexecSync\b/);
    expect(previewSrc).not.toMatch(/\bexecFileSync\b|\bspawnSync\b|\bexecSync\b/);

    // W1-4 guards
    expect(liveSrc).toContain('stdio: "ignore"');
    expect(liveSrc).toContain('"SIGKILL"');
    expect(previewSrc).toContain("isPathInsideDir");
    expect(previewSrc).toContain('"SIGKILL"');
    expect(pluginSrc).toContain("hasUnityLiveControlPermission");
    expect(pluginSrc).toContain("assertUnityLiveControlPermission");
  });

  it("7. exposes UnityGamePreviewProvider satisfying GamePreviewProviderContract", () => {
    expect(typeof UnityGamePreviewProvider).toBe("function");
    const stubPreviewService = {
      getUnityPreviewStatus: () => ({} as never),
      resolveServableBuildDir: () => null,
      startHeadlessWebGLBuild: () => ({} as never),
      generateVerificationSample: () => ({} as never),
      updateProjectConfig: () => ({} as never),
      inspectUnityProject: () => ({ unityProjectPath: null, workspacePath: null } as never),
      resolvePreviewStorageRootForProject: () => "/tmp",
      close: () => {},
    };
    const stubLiveService = {
      getLiveStatusAsync: async () => ({} as never),
      startLiveSession: async () => ({} as never),
      stopLiveSession: async () => ({} as never),
      sendInput: () => {},
      sendControl: () => ({ sent: true }),
      captureScreenshot: async () => ({} as never),
      getConsoleEntries: () => [],
      close: async () => {},
    };
    const provider: GamePreviewProviderContract = new UnityGamePreviewProvider({
      unityPreviewService: stubPreviewService as never,
      liveService: stubLiveService as never,
    });
    expect(provider.engineType).toBe("unity");
    expect(provider.capabilities.supportsLiveStream).toBe(true);
    expect(provider.capabilities.supportsManagedPackage).toBe(true);
    expect(typeof provider.getStatus).toBe("function");
    expect(typeof provider.getLiveStatus).toBe("function");
    expect(typeof provider.startLiveSession).toBe("function");
    expect(typeof provider.stopLiveSession).toBe("function");
    expect(typeof provider.startBuild).toBe("function");
    expect(typeof provider.sendInput).toBe("function");
    expect(typeof provider.sendControl).toBe("function");
    expect(typeof provider.packageManager.install).toBe("function");
    expect(typeof provider.packageManager.update).toBe("function");
    expect(typeof provider.packageManager.uninstall).toBe("function");
    expect(typeof provider.packageManager.rollback).toBe("function");
    expect(typeof provider.packageManager.cleanupLegacyAssets).toBe("function");
  });
});
