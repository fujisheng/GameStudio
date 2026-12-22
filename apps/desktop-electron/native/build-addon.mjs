#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const NATIVE_DIR = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(NATIVE_DIR, "..");
const TAURI_NATIVE_DIR = path.resolve(APP_DIR, "../desktop/src-tauri/native");
const OUT_FILE = path.join(NATIVE_DIR, "gs_unity_surface.node");

function parseArgs(argv) {
  const opts = {
    arch: process.arch === "arm64" ? "arm64" : "x64",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--arch" && argv[i + 1]) {
      const raw = argv[++i].trim().toLowerCase();
      if (raw === "aarch64" || raw === "arm64") opts.arch = "arm64";
      else if (raw === "x86_64" || raw === "amd64" || raw === "x64") opts.arch = "x64";
      else throw new Error(`Unsupported --arch value: ${raw}`);
    }
  }
  return opts;
}

function getCacheRoot() {
  return path.join(
    process.env.TMPDIR?.trim() || os.tmpdir(),
    "gamestudio-napi-headers",
    process.version,
  );
}

function resolveNodeIncludeDir() {
  const envDir = process.env.NODE_INCLUDE_DIR?.trim();
  if (envDir && fs.existsSync(path.join(envDir, "node_api.h"))) {
    return envDir;
  }
  const candidates = [
    path.resolve(path.dirname(process.execPath), "../include/node"),
    path.resolve(path.dirname(process.execPath), "include/node"),
    path.join(getCacheRoot(), `node-${process.version}`, "include", "node"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, "node_api.h"))) {
      return candidate;
    }
  }
  return null;
}

async function ensureWindowsNodeDevFiles(arch) {
  const cacheRoot = getCacheRoot();
  fs.mkdirSync(cacheRoot, { recursive: true });

  let includeDir = resolveNodeIncludeDir();
  if (!includeDir) {
    const tarball = path.join(cacheRoot, `node-${process.version}-headers.tar.gz`);
    if (!fs.existsSync(tarball)) {
      const url = `https://nodejs.org/dist/${process.version}/node-${process.version}-headers.tar.gz`;
      console.log(`[build-addon] Downloading Node headers from ${url}`);
      const res = await fetch(url);
      if (!res.ok) {
        throw new Error(`Failed to download Node headers (${res.status}): ${url}`);
      }
      fs.writeFileSync(tarball, Buffer.from(await res.arrayBuffer()));
    }
    execFileSync("tar", ["-xzf", tarball, "-C", cacheRoot], { stdio: "inherit" });
    includeDir = path.join(cacheRoot, `node-${process.version}`, "include", "node");
    if (!fs.existsSync(path.join(includeDir, "node_api.h"))) {
      throw new Error(`Extracted Node headers missing node_api.h at ${includeDir}`);
    }
  }

  let nodeLib = process.env.NODE_LIB_PATH?.trim() || "";
  if (!nodeLib || !fs.existsSync(nodeLib)) {
    const winArch = arch === "arm64" ? "win-arm64" : "win-x64";
    const candidates = [
      path.join(path.dirname(process.execPath), "node.lib"),
      path.join(cacheRoot, winArch, "node.lib"),
    ];
    nodeLib = candidates.find((p) => fs.existsSync(p)) || "";
    if (!nodeLib) {
      const libDir = path.join(cacheRoot, winArch);
      fs.mkdirSync(libDir, { recursive: true });
      nodeLib = path.join(libDir, "node.lib");
      const url = `https://nodejs.org/dist/${process.version}/${winArch}/node.lib`;
      console.log(`[build-addon] Downloading Windows node.lib from ${url}`);
      const res = await fetch(url);
      if (!res.ok) {
        throw new Error(`Failed to download Windows node.lib (${res.status}): ${url}`);
      }
      fs.writeFileSync(nodeLib, Buffer.from(await res.arrayBuffer()));
    }
  }

  return { includeDir, nodeLib };
}

function buildMacos(opts) {
  const sharedSrc = path.join(TAURI_NATIVE_DIR, "macos_surface_host.mm");
  const napiSrc = path.join(NATIVE_DIR, "gs_unity_surface_napi.mm");
  if (!fs.existsSync(sharedSrc)) {
    throw new Error(`Shared macOS surface host source missing: ${sharedSrc}`);
  }
  const nodeInclude = resolveNodeIncludeDir();
  if (!nodeInclude) {
    throw new Error(`Could not locate node_api.h near ${process.execPath}`);
  }
  const archFlag = opts.arch === "arm64" ? "arm64" : "x86_64";
  const startedAt = Date.now();
  execFileSync(
    "clang++",
    [
      "-std=c++17",
      "-ObjC++",
      "-fobjc-arc",
      "-O2",
      "-shared",
      "-undefined",
      "dynamic_lookup",
      "-arch",
      archFlag,
      "-DNAPI_VERSION=8",
      `-I${nodeInclude}`,
      sharedSrc,
      napiSrc,
      "-framework",
      "Cocoa",
      "-framework",
      "CoreVideo",
      "-framework",
      "IOSurface",
      "-framework",
      "QuartzCore",
      "-framework",
      "CoreGraphics",
      "-o",
      OUT_FILE,
    ],
    { stdio: "inherit" },
  );
  const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(3);
  const sizeBytes = fs.statSync(OUT_FILE).size;
  console.log(
    JSON.stringify({
      platform: "darwin",
      arch: opts.arch,
      sourceUnmodified: sharedSrc,
      napiWrapper: napiSrc,
      output: OUT_FILE,
      compileSeconds: Number(elapsedSec),
      sizeBytes,
    }),
  );
}

async function buildWindows(opts) {
  const sharedSrc = path.join(TAURI_NATIVE_DIR, "windows_surface_host.cpp");
  const napiSrc = path.join(NATIVE_DIR, "gs_unity_surface_win_napi.cpp");
  if (!fs.existsSync(sharedSrc)) {
    throw new Error(`Shared Windows surface host source missing: ${sharedSrc}`);
  }
  const { includeDir, nodeLib } = await ensureWindowsNodeDevFiles(opts.arch);
  const buildDir = path.join(NATIVE_DIR, "build");
  fs.mkdirSync(buildDir, { recursive: true });
  try {
    execFileSync(
      "cl.exe",
      [
        "/nologo",
        "/std:c++17",
        "/O2",
        "/MD",
        "/LD",
        "/EHsc",
        "/DUNICODE",
        "/D_UNICODE",
        "/DNAPI_VERSION=8",
        `/I${includeDir}`,
        sharedSrc,
        napiSrc,
        `/Fo${buildDir}\\`,
        `/Fe${OUT_FILE}`,
        "/link",
        nodeLib,
        "delayimp.lib",
        "/DELAYLOAD:node.exe",
        "user32.lib",
        "gdi32.lib",
        "d3d11.lib",
        "dxgi.lib",
        "ole32.lib",
        "kernel32.lib",
      ],
      { stdio: "inherit" },
    );
    // Clean intermediate MSVC artifacts next to the addon
    for (const ext of [".lib", ".exp"]) {
      fs.rmSync(OUT_FILE.replace(/\.node$/i, ext), { force: true });
    }
    fs.rmSync(buildDir, { recursive: true, force: true });
    console.log(
      JSON.stringify({
        platform: "win32",
        arch: opts.arch,
        sourceUnmodified: sharedSrc,
        napiWrapper: napiSrc,
        output: OUT_FILE,
        sizeBytes: fs.statSync(OUT_FILE).size,
      }),
    );
  } catch (err) {
    console.error(
      "[build-addon] MSVC cl.exe failed or is unavailable. Run inside Visual Studio Developer Command Prompt to compile gs_unity_surface.node on Windows.",
    );
    throw err;
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (process.platform === "darwin") {
    buildMacos(opts);
    return;
  }
  if (process.platform === "win32") {
    await buildWindows(opts);
    return;
  }
  console.log(
    `[build-addon] Native Unity surface addon is not supported on platform '${process.platform}'; skipping.`,
  );
}

main().catch((err) => {
  console.error("[build-addon] failed:", err);
  process.exit(1);
});
