#!/usr/bin/env node
/**
 * 将 @gamestudio/server 运行所需最小闭环物化到桌面端 Electron 资源目录（server-runtime）。
 *
 * 目标：让打包后的 GameStudio.app 无需依赖本机源码仓库或外部开发路径，
 * 即可在任意干净机器上独立自动拉起本地控制面服务端。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = path.resolve(SCRIPT_DIR, "..");
const DEFAULT_OUTPUT_DIR = path.join(
  DEFAULT_REPO_ROOT,
  "apps/desktop-electron/resources/server-runtime",
);
export const DEFAULT_STAGE_OUTPUT_DIR = DEFAULT_OUTPUT_DIR;

export function resolveTargetArch(targetTriple) {
  const raw = String(targetTriple || "").trim().toLowerCase();
  if (!raw) {
    return process.arch;
  }
  if (raw.startsWith("aarch64-") || raw.startsWith("arm64-") || raw === "arm64") {
    return "arm64";
  }
  if (raw.startsWith("x86_64-") || raw.startsWith("amd64-") || raw === "x64") {
    return "x64";
  }
  return raw.split("-")[0] || process.arch;
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function cleanDirPreservingGitkeep(dir) {
  fs.mkdirSync(dir, { recursive: true });
  for (const entry of fs.readdirSync(dir)) {
    if (entry === ".gitkeep") continue;
    fs.rmSync(path.join(dir, entry), { recursive: true, force: true });
  }
}

function resolveInstalledPackageDir(pkgName, searchRoots) {
  for (const base of searchRoots) {
    const candidate = path.join(base, "node_modules", pkgName);
    if (fs.existsSync(path.join(candidate, "package.json"))) {
      return candidate;
    }
  }
  return null;
}

/**
 * 从 @gamestudio/server 与 @gamestudio/protocol 的生产依赖树出发，
 * 离线解析所有需要拷贝到桌面端运行时目录的顶层 node_modules 包名。
 */
export function collectRuntimePackageNames(repoRoot = DEFAULT_REPO_ROOT) {
  const resolvedRoot = path.resolve(repoRoot);
  const serverPkgPath = path.join(resolvedRoot, "apps/server/package.json");
  const protocolPkgPath = path.join(resolvedRoot, "packages/protocol/package.json");
  const serverPkg = readJson(serverPkgPath);
  const protocolPkg = readJson(protocolPkgPath);

  const rootDependencies = new Set([
    ...Object.keys(serverPkg.dependencies || {}),
    ...Object.keys(protocolPkg.dependencies || {}),
    "zod",
  ]);
  rootDependencies.delete("@gamestudio/protocol");

  const topLevelPackages = new Set();
  const visitedDirs = new Set();
  const queue = [];

  for (const dep of rootDependencies) {
    queue.push({ name: dep, searchRoots: [resolvedRoot], topLevelHint: true });
  }

  while (queue.length > 0) {
    const item = queue.shift();
    if (!item || item.name === "@gamestudio/protocol") continue;

    const pkgDir = resolveInstalledPackageDir(item.name, item.searchRoots);
    if (!pkgDir) {
      throw new Error(
        `无法在 node_modules 中找到服务端运行时依赖 '${item.name}'，请先在仓库根目录执行 npm ci`,
      );
    }

    const realPkgDir = fs.realpathSync(pkgDir);
    const rootNodeModulesDir = path.join(resolvedRoot, "node_modules");
    const relFromRootNm = path.relative(rootNodeModulesDir, pkgDir);
    const isDirectRootPackage =
      !relFromRootNm.startsWith("..") && !path.isAbsolute(relFromRootNm);

    if (isDirectRootPackage && item.topLevelHint) {
      // Only add top-level package names when resolved directly from <repoRoot>/node_modules/<pkgName>
      const directCandidate = path.join(rootNodeModulesDir, item.name);
      if (path.resolve(pkgDir) === path.resolve(directCandidate)) {
        topLevelPackages.add(item.name);
      }
    }

    if (visitedDirs.has(realPkgDir)) {
      continue;
    }
    visitedDirs.add(realPkgDir);

    const pkgJson = readJson(path.join(realPkgDir, "package.json"));
    const nextRoots = [realPkgDir, resolvedRoot];

    for (const dep of Object.keys(pkgJson.dependencies || {})) {
      queue.push({ name: dep, searchRoots: nextRoots, topLevelHint: true });
    }
    for (const optDep of Object.keys(pkgJson.optionalDependencies || {})) {
      const optDir = resolveInstalledPackageDir(optDep, nextRoots);
      if (optDir) {
        queue.push({ name: optDep, searchRoots: nextRoots, topLevelHint: true });
      }
    }
  }

  return Array.from(topLevelPackages).sort();
}

function shouldCopyPackageEntry(pkgName, srcPath) {
  const normalized = srcPath.replace(/\\/g, "/");
  if (pkgName === "better-sqlite3") {
    const marker = "/node_modules/better-sqlite3/";
    const idx = normalized.lastIndexOf(marker);
    const rel = idx >= 0 ? normalized.slice(idx + marker.length) : "";
    if (!rel) return true;
    if (
      rel === "deps" ||
      rel.startsWith("deps/") ||
      rel === "src" ||
      rel.startsWith("src/") ||
      rel === "build/deps" ||
      rel.startsWith("build/deps/") ||
      rel === "build/Release/obj" ||
      rel.startsWith("build/Release/obj/") ||
      rel === "build/Release/obj.target" ||
      rel.startsWith("build/Release/obj.target/") ||
      rel === "build/Release/.deps" ||
      rel.startsWith("build/Release/.deps/") ||
      rel === "build/Release/sqlite3.a" ||
      rel === "build/Release/test_extension.node" ||
      rel === "build/Makefile" ||
      rel === "build/binding.Makefile" ||
      rel === "build/better_sqlite3.target.mk" ||
      rel === "build/test_extension.target.mk" ||
      rel === "build/config.gypi"
    ) {
      return false;
    }
  }
  return true;
}

export function stageDesktopServerRuntime(options = {}) {
  const repoRoot = path.resolve(options.repoRoot || DEFAULT_REPO_ROOT);
  const outputDir = path.resolve(options.outputDir || DEFAULT_OUTPUT_DIR);
  const targetArch = resolveTargetArch(options.target);
  const includeWebDist = options.includeWebDist !== false;
  const skipIfArchMismatch = Boolean(options.skipIfArchMismatch);

  if (skipIfArchMismatch && targetArch !== process.arch) {
    cleanDirPreservingGitkeep(outputDir);
    return {
      skipped: true,
      reason: "arch_mismatch",
      targetArch,
      hostArch: process.arch,
      outputDir,
      webDistStaged: false,
    };
  }

  const requiredFiles = [
    path.join(repoRoot, "apps/server/dist/index.js"),
    path.join(repoRoot, "apps/server/package.json"),
    ...(includeWebDist ? [path.join(repoRoot, "apps/web/dist/index.html")] : []),
    path.join(repoRoot, "packages/protocol/dist/index.js"),
    path.join(repoRoot, "packages/protocol/package.json"),
    path.join(repoRoot, "packages/browser-cli/dist/cli.js"),
    path.join(repoRoot, "packages/browser-cli/package.json"),
    path.join(repoRoot, "packages/studio-mcp/dist/preview-bin.js"),
    path.join(repoRoot, "packages/studio-mcp/package.json"),
    path.join(repoRoot, "packages/unity-live-preview-upm/package.json"),
  ];
  for (const required of requiredFiles) {
    if (!fs.existsSync(required)) {
      throw new Error(
        `缺少服务端或前端构建产物: ${required}，请先在仓库根目录运行 npm run build`,
      );
    }
  }

  cleanDirPreservingGitkeep(outputDir);

  // 1. Copy compiled server, migrations, and package.json
  const destServerDir = path.join(outputDir, "apps/server");
  fs.mkdirSync(destServerDir, { recursive: true });
  fs.copyFileSync(
    path.join(repoRoot, "apps/server/package.json"),
    path.join(destServerDir, "package.json"),
  );
  fs.cpSync(
    path.join(repoRoot, "apps/server/dist"),
    path.join(destServerDir, "dist"),
    { recursive: true, dereference: true },
  );
  // Explicitly copy built Unity native bridge binaries if present (macOS .bundle / Windows .dll)
  const srcNativePluginsDir = path.join(repoRoot, "apps/server/dist/native-plugins");
  const nativePluginsStaged = fs.existsSync(srcNativePluginsDir);
  if (nativePluginsStaged) {
    fs.cpSync(srcNativePluginsDir, path.join(destServerDir, "dist/native-plugins"), {
      recursive: true,
      dereference: true,
    });
  }

  // 2. Copy compiled web dist (for standalone server serving / and /build-meta.json)
  if (includeWebDist) {
    fs.cpSync(
      path.join(repoRoot, "apps/web/dist"),
      path.join(outputDir, "apps/web/dist"),
      { recursive: true, dereference: true },
    );
  }

  // 3. Copy @gamestudio/protocol from current repo/worktree (never via root symlink)
  const srcProtocolPkgJson = path.join(repoRoot, "packages/protocol/package.json");
  const srcProtocolDist = path.join(repoRoot, "packages/protocol/dist");
  for (const protocolDest of [
    path.join(outputDir, "packages/protocol"),
    path.join(outputDir, "node_modules/@gamestudio/protocol"),
  ]) {
    fs.mkdirSync(protocolDest, { recursive: true });
    fs.copyFileSync(srcProtocolPkgJson, path.join(protocolDest, "package.json"));
    fs.cpSync(srcProtocolDist, path.join(protocolDest, "dist"), {
      recursive: true,
      dereference: true,
    });
  }

  // 4. Copy production runtime node_modules dependency closure
  const runtimePackages = collectRuntimePackageNames(repoRoot);
  for (const pkgName of runtimePackages) {
    const srcPkgDir = path.join(repoRoot, "node_modules", pkgName);
    const destPkgDir = path.join(outputDir, "node_modules", pkgName);
    fs.mkdirSync(path.dirname(destPkgDir), { recursive: true });
    fs.cpSync(srcPkgDir, destPkgDir, {
      recursive: true,
      dereference: true,
      filter: (src) => shouldCopyPackageEntry(pkgName, src),
    });
  }

  // 5. Copy capability packs & skills for built-in presets and gs-cap doctor/run
  const srcCapsDir = path.join(repoRoot, "scripts/capabilities");
  if (fs.existsSync(srcCapsDir)) {
    fs.cpSync(srcCapsDir, path.join(outputDir, "scripts/capabilities"), {
      recursive: true,
      dereference: true,
    });
  }
  const srcSkillsDir = path.join(repoRoot, ".agents/skills");
  if (fs.existsSync(srcSkillsDir)) {
    fs.cpSync(srcSkillsDir, path.join(outputDir, ".agents/skills"), {
      recursive: true,
      dereference: true,
    });
  }
  const srcPluginsDir = path.join(repoRoot, "plugins");
  if (fs.existsSync(srcPluginsDir)) {
    fs.cpSync(srcPluginsDir, path.join(outputDir, "plugins"), {
      recursive: true,
      dereference: true,
    });
  }

  // 5b. Copy @gamestudio/browser-cli (gs-browser) and materialize executable wrappers in bin/
  const destBrowserCliDir = path.join(outputDir, "packages/browser-cli");
  fs.mkdirSync(destBrowserCliDir, { recursive: true });
  fs.copyFileSync(
    path.join(repoRoot, "packages/browser-cli/package.json"),
    path.join(destBrowserCliDir, "package.json"),
  );
  fs.cpSync(
    path.join(repoRoot, "packages/browser-cli/dist"),
    path.join(destBrowserCliDir, "dist"),
    { recursive: true, dereference: true },
  );
  const binDir = path.join(outputDir, "bin");
  fs.mkdirSync(binDir, { recursive: true });
  const posixBrowserBin = path.join(binDir, "gs-browser");
  fs.writeFileSync(
    posixBrowserBin,
    [
      "#!/bin/sh",
      'DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"',
      'if [ -x "$DIR/node" ]; then',
      '  NODE_BIN="$DIR/node"',
      "else",
      '  NODE_BIN="node"',
      "fi",
      'exec "$NODE_BIN" "$DIR/../packages/browser-cli/dist/cli.js" "$@"',
      "",
    ].join("\n"),
    { encoding: "utf8", mode: 0o755 },
  );
  if (process.platform !== "win32") {
    fs.chmodSync(posixBrowserBin, 0o755);
  }
  fs.writeFileSync(
    path.join(binDir, "gs-browser.cmd"),
    [
      "@echo off",
      'set "GS_BIN=%~dp0"',
      'if exist "%GS_BIN%node.exe" (',
      '  "%GS_BIN%node.exe" "%GS_BIN%..\\packages\\browser-cli\\dist\\cli.js" %*',
      ") else (",
      '  node "%GS_BIN%..\\packages\\browser-cli\\dist\\cli.js" %*',
      ")",
      "",
    ].join("\r\n"),
    "utf8",
  );

  // 5c. Copy @gamestudio/studio-mcp (gs-preview / gs) and materialize bin/gs-preview wrappers
  const destStudioMcpDir = path.join(outputDir, "packages/studio-mcp");
  fs.mkdirSync(destStudioMcpDir, { recursive: true });
  fs.copyFileSync(
    path.join(repoRoot, "packages/studio-mcp/package.json"),
    path.join(destStudioMcpDir, "package.json"),
  );
  fs.cpSync(
    path.join(repoRoot, "packages/studio-mcp/dist"),
    path.join(destStudioMcpDir, "dist"),
    { recursive: true, dereference: true },
  );
  const posixPreviewBin = path.join(binDir, "gs-preview");
  fs.writeFileSync(
    posixPreviewBin,
    [
      "#!/bin/sh",
      'DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"',
      'if [ -x "$DIR/node" ]; then',
      '  NODE_BIN="$DIR/node"',
      "else",
      '  NODE_BIN="node"',
      "fi",
      'exec "$NODE_BIN" "$DIR/../packages/studio-mcp/dist/preview-bin.js" "$@"',
      "",
    ].join("\n"),
    { encoding: "utf8", mode: 0o755 },
  );
  if (process.platform !== "win32") {
    fs.chmodSync(posixPreviewBin, 0o755);
  }
  fs.writeFileSync(
    path.join(binDir, "gs-preview.cmd"),
    [
      "@echo off",
      'set "GS_BIN=%~dp0"',
      'if exist "%GS_BIN%node.exe" (',
      '  "%GS_BIN%node.exe" "%GS_BIN%..\\packages\\studio-mcp\\dist\\preview-bin.js" %*',
      ") else (",
      '  node "%GS_BIN%..\\packages\\studio-mcp\\dist\\preview-bin.js" %*',
      ")",
      "",
    ].join("\r\n"),
    "utf8",
  );

  // 5d. Copy standalone Unity Live Preview UPM package (com.gamestudio.live-preview)
  const srcUnityUpmDir = path.join(repoRoot, "packages/unity-live-preview-upm");
  const destUnityUpmDir = path.join(outputDir, "packages/unity-live-preview-upm");
  fs.cpSync(srcUnityUpmDir, destUnityUpmDir, {
    recursive: true,
    dereference: true,
  });

  // 6. Bundle Node runtime binary when requested and host arch matches target arch
  const includeNode = options.includeNode !== false && targetArch === process.arch;
  let bundledNodePath = null;
  if (includeNode) {
    const nodeBinName = process.platform === "win32" ? "node.exe" : "node";
    bundledNodePath = path.join(outputDir, "bin", nodeBinName);
    fs.mkdirSync(path.dirname(bundledNodePath), { recursive: true });
    fs.copyFileSync(process.execPath, bundledNodePath);
    if (process.platform !== "win32") {
      fs.chmodSync(bundledNodePath, 0o755);
    }
  }

  const manifest = {
    schemaVersion: 1,
    stagedAt: new Date().toISOString(),
    platform: process.platform,
    arch: targetArch,
    nodeVersion: process.version,
    bundledNode: includeNode,
    webDistStaged: includeWebDist,
    browserCliStaged: true,
    unityUpmPackageStaged: true,
    nativePluginsStaged,
    releaseBuild: true,
    buildLogMode: "release",
    packageCount: runtimePackages.length,
  };
  fs.writeFileSync(
    path.join(outputDir, "runtime-manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );

  return {
    skipped: false,
    outputDir,
    targetArch,
    bundledNode: includeNode,
    bundledNodePath,
    webDistStaged: includeWebDist,
    packageCount: runtimePackages.length,
  };
}

function parseCliArgs(argv) {
  const opts = {
    outputDir: DEFAULT_OUTPUT_DIR,
    target: null,
    includeNode: true,
    includeWebDist: true,
    skipIfArchMismatch: false,
    cleanOnly: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if ((arg === "--output" || arg === "-o") && argv[i + 1]) {
      opts.outputDir = path.resolve(argv[++i]);
    } else if (arg === "--target" && argv[i + 1]) {
      opts.target = argv[++i];
    } else if (arg === "--skip-node") {
      opts.includeNode = false;
    } else if (arg === "--skip-web-dist") {
      opts.includeWebDist = false;
    } else if (arg === "--skip-if-arch-mismatch") {
      opts.skipIfArchMismatch = true;
    } else if (arg === "--clean") {
      opts.cleanOnly = true;
    }
  }
  return opts;
}

function normalizeEntryComparePath(rawPath) {
  const trimmed = String(rawPath || "").trim();
  const stripped = /^\\\\\?\\[A-Za-z]:[\\/]/.test(trimmed)
    ? trimmed.slice(4)
    : trimmed;
  const resolved = path.resolve(stripped);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

const isDirectEntry =
  typeof process.argv[1] === "string" &&
  normalizeEntryComparePath(process.argv[1]) ===
    normalizeEntryComparePath(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.cleanOnly) {
    cleanDirPreservingGitkeep(opts.outputDir);
    console.log(JSON.stringify({ cleaned: true, outputDir: opts.outputDir }));
  } else {
    const res = stageDesktopServerRuntime(opts);
    console.log(JSON.stringify(res, null, 2));
  }
}
