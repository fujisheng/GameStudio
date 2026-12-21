#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const NATIVE_DIR = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(NATIVE_DIR, "..");
const TAURI_NATIVE_DIR = path.resolve(APP_DIR, "../desktop/src-tauri/native");
const OUT_FILE = path.join(NATIVE_DIR, "gs_unity_surface.node");

function resolveNodeIncludeDir() {
  const candidates = [
    path.resolve(path.dirname(process.execPath), "../include/node"),
    path.resolve(path.dirname(process.execPath), "include/node"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, "node_api.h"))) {
      return candidate;
    }
  }
  throw new Error(
    `Could not locate node_api.h near ${process.execPath}. Tried: ${candidates.join(", ")}`,
  );
}

function buildMacos() {
  const sharedSrc = path.join(TAURI_NATIVE_DIR, "macos_surface_host.mm");
  const napiSrc = path.join(NATIVE_DIR, "gs_unity_surface_napi.mm");
  if (!fs.existsSync(sharedSrc)) {
    throw new Error(`Shared macOS surface host source missing: ${sharedSrc}`);
  }
  const nodeInclude = resolveNodeIncludeDir();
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
      sourceUnmodified: sharedSrc,
      napiWrapper: napiSrc,
      output: OUT_FILE,
      compileSeconds: Number(elapsedSec),
      sizeBytes,
    }),
  );
}

function buildWindows() {
  const sharedSrc = path.join(TAURI_NATIVE_DIR, "windows_surface_host.cpp");
  const napiSrc = path.join(NATIVE_DIR, "gs_unity_surface_win_napi.cpp");
  if (!fs.existsSync(sharedSrc)) {
    throw new Error(`Shared Windows surface host source missing: ${sharedSrc}`);
  }
  const nodeInclude = resolveNodeIncludeDir();
  const buildDir = path.join(NATIVE_DIR, "build");
  fs.mkdirSync(buildDir, { recursive: true });
  try {
    execFileSync(
      "cl.exe",
      [
        "/nologo",
        "/std:c++17",
        "/O2",
        "/LD",
        "/EHsc",
        "/DNAPI_VERSION=8",
        `/I${nodeInclude}`,
        sharedSrc,
        napiSrc,
        `/Fo${buildDir}\\`,
        `/Fe${OUT_FILE}`,
        "/link",
        "user32.lib",
        "d3d11.lib",
        "dxgi.lib",
      ],
      { stdio: "inherit" },
    );
    console.log(
      JSON.stringify({
        platform: "win32",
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

function main() {
  if (process.platform === "darwin") {
    buildMacos();
    return;
  }
  if (process.platform === "win32") {
    buildWindows();
    return;
  }
  console.log(
    `[build-addon] Native Unity surface addon is not supported on platform '${process.platform}'; skipping.`,
  );
}

main();
