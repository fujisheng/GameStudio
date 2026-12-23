#!/usr/bin/env node
/**
 * Builds the cross-platform Unity native bridge plugin without requiring Unity Editor:
 * - macOS: compiles native/unity-bridge/macos/gs_unity_bridge_macos.mm into GameStudioUnityBridge.bundle
 * - Windows: compiles native/unity-bridge/windows/gs_unity_bridge_win.cpp into GameStudioUnityBridge.dll
 * - Linux/other: exits 0 cleanly when --optional is passed
 *
 * Emits apps/server/dist/native-plugins/unity-bridge/manifest.json.
 */
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "..");
const DEFAULT_OUTPUT_ROOT = path.join(
  REPO_ROOT,
  "apps/server/dist/native-plugins/unity-bridge",
);

function parseArgs(argv) {
  const opts = {
    arch: process.arch === "arm64" ? "arm64" : "x64",
    optional: false,
    outputRoot: DEFAULT_OUTPUT_ROOT,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--arch" && argv[i + 1]) {
      const raw = argv[++i].trim().toLowerCase();
      if (raw === "aarch64" || raw === "arm64") opts.arch = "arm64";
      else if (raw === "x86_64" || raw === "amd64" || raw === "x64") opts.arch = "x64";
      else if (raw === "universal") opts.arch = "universal";
      else throw new Error(`Unsupported --arch value: ${raw}`);
    } else if (arg === "--optional") {
      opts.optional = true;
    } else if ((arg === "--output" || arg === "-o") && argv[i + 1]) {
      opts.outputRoot = path.resolve(argv[++i]);
    }
  }
  return opts;
}

function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

function writeManifest(outputRoot, manifest) {
  fs.mkdirSync(outputRoot, { recursive: true });
  const manifestPath = path.join(outputRoot, "manifest.json");
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  return manifestPath;
}

function runCompiler(cmd, args, options) {
  try {
    return execFileSync(cmd, args, { ...options, encoding: "utf8" });
  } catch (err) {
    const stdout =
      err && typeof err === "object" && "stdout" in err && err.stdout
        ? String(err.stdout).trim()
        : "";
    const stderr =
      err && typeof err === "object" && "stderr" in err && err.stderr
        ? String(err.stderr).trim()
        : "";
    const detail = [stdout, stderr].filter(Boolean).join("\n");
    const baseMsg = err instanceof Error ? err.message : String(err);
    throw new Error(detail ? `${baseMsg}\n${detail}` : baseMsg);
  }
}

function buildMacOsBundle(opts) {
  const compiler = fs.existsSync("/usr/bin/clang++") ? "/usr/bin/clang++" : "clang++";
  const srcPath = path.join(REPO_ROOT, "native/unity-bridge/macos/gs_unity_bridge_macos.mm");
  const includeDir = path.join(REPO_ROOT, "native/unity-bridge/include");
  const commonDir = path.join(REPO_ROOT, "native/unity-bridge/common");

  const bundleDir = path.join(opts.outputRoot, "macos", "GameStudioUnityBridge.bundle");
  const contentsDir = path.join(bundleDir, "Contents");
  const macOsDir = path.join(contentsDir, "MacOS");
  const binaryPath = path.join(macOsDir, "GameStudioUnityBridge");

  fs.rmSync(bundleDir, { recursive: true, force: true });
  fs.mkdirSync(macOsDir, { recursive: true });

  const archFlags =
    opts.arch === "universal"
      ? ["-arch", "arm64", "-arch", "x86_64"]
      : opts.arch === "arm64"
        ? ["-arch", "arm64"]
        : ["-arch", "x86_64"];

  const args = [
    "-std=c++17",
    "-O2",
    "-fobjc-arc",
    "-dynamiclib",
    "-install_name", "@loader_path/GameStudioUnityBridge",
    "-fvisibility=hidden",
    "-mmacosx-version-min=12.0",
    ...archFlags,
    `-I${includeDir}`,
    `-I${commonDir}`,
    srcPath,
    "-framework", "Metal",
    "-framework", "IOSurface",
    "-framework", "CoreVideo",
    "-framework", "CoreMedia",
    "-framework", "VideoToolbox",
    "-framework", "AppKit",
    "-framework", "Foundation",
    "-framework", "CoreGraphics",
    "-o", binaryPath,
  ];

  runCompiler(compiler, args, {
    cwd: REPO_ROOT,
    stdio: "pipe",
    windowsHide: true,
  });

  const infoPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleExecutable</key>
  <string>GameStudioUnityBridge</string>
  <key>CFBundleIdentifier</key>
  <string>com.gamestudio.unity-bridge</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>GameStudioUnityBridge</string>
  <key>CFBundlePackageType</key>
  <string>BNDL</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0.0</string>
  <key>CFBundleVersion</key>
  <string>1.0.0</string>
  <key>LSMinimumSystemVersion</key>
  <string>12.0</string>
</dict>
</plist>
`;
  fs.writeFileSync(path.join(contentsDir, "Info.plist"), infoPlist, "utf8");

  // Ad-hoc sign so macOS Gatekeeper / library validation accepts the bundle locally
  try {
    execFileSync("codesign", ["--force", "--sign", "-", bundleDir], {
      cwd: REPO_ROOT,
      stdio: "pipe",
      windowsHide: true,
    });
  } catch {
    // Non-fatal if codesign is unavailable in minimal environments
  }

  const manifest = {
    platform: "darwin",
    arch: opts.arch,
    sha256: sha256File(binaryPath),
    relativePath: "macos/GameStudioUnityBridge.bundle",
  };
  const manifestPath = writeManifest(opts.outputRoot, manifest);
  return { skipped: false, manifest, manifestPath, binaryPath };
}

function buildWindowsDll(opts) {
  const srcPath = path.join(REPO_ROOT, "native/unity-bridge/windows/gs_unity_bridge_win.cpp");
  const includeDir = path.join(REPO_ROOT, "native/unity-bridge/include");
  const commonDir = path.join(REPO_ROOT, "native/unity-bridge/common");
  const outDir = path.join(opts.outputRoot, "windows");
  const dllPath = path.join(outDir, "GameStudioUnityBridge.dll");

  fs.mkdirSync(outDir, { recursive: true });
  const args = [
    "/nologo",
    "/std:c++17",
    "/O2",
    "/MD",
    "/EHsc",
    "/LD",
    "/DUNICODE",
    "/D_UNICODE",
    `/I${includeDir}`,
    `/I${commonDir}`,
    srcPath,
    `/Fo${path.join(outDir, "gs_unity_bridge_win.obj")}`,
    `/Fe${dllPath}`,
    "/link",
    "d3d11.lib",
    "dxgi.lib",
    "mfplat.lib",
    "mfuuid.lib",
    "wmcodecdspuuid.lib",
    "ole32.lib",
    "oleaut32.lib",
    "uuid.lib",
    "user32.lib",
  ];

  runCompiler("cl.exe", args, {
    cwd: outDir,
    stdio: "pipe",
    windowsHide: true,
  });

  // Clean intermediate MSVC build artifacts
  for (const tempExt of [".obj", ".lib", ".exp"]) {
    fs.rmSync(path.join(outDir, `gs_unity_bridge_win${tempExt}`), { force: true });
    fs.rmSync(path.join(outDir, `GameStudioUnityBridge${tempExt}`), { force: true });
  }

  const manifest = {
    platform: "win32",
    arch: opts.arch,
    sha256: sha256File(dllPath),
    relativePath: "windows/GameStudioUnityBridge.dll",
  };
  const manifestPath = writeManifest(opts.outputRoot, manifest);
  return { skipped: false, manifest, manifestPath, binaryPath: dllPath };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (process.platform === "darwin") {
    const res = buildMacOsBundle(opts);
    console.log(JSON.stringify(res, null, 2));
    return;
  }
  if (process.platform === "win32") {
    try {
      const res = buildWindowsDll(opts);
      console.log(JSON.stringify(res, null, 2));
    } catch (err) {
      if (opts.optional) {
        console.log(
          JSON.stringify({
            skipped: true,
            reason: "windows_compiler_unavailable",
            error: err instanceof Error ? err.message : String(err),
          }),
        );
        return;
      }
      throw err;
    }
    return;
  }
  if (opts.optional) {
    console.log(
      JSON.stringify({
        skipped: true,
        reason: "unsupported_platform",
        platform: process.platform,
      }),
    );
    return;
  }
  throw new Error(
    `Unsupported platform for building Unity native bridge: ${process.platform} (pass --optional to skip)`,
  );
}

main();
