import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function findBrowserCliEntry(): string | null {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(currentDir, "../../../../packages/browser-cli/dist/cli.js"),
    path.resolve(currentDir, "../../../../../packages/browser-cli/dist/cli.js"),
    path.resolve(currentDir, "../../../packages/browser-cli/dist/cli.js"),
    path.resolve(process.cwd(), "packages/browser-cli/dist/cli.js"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

function findPackagedBinDir(cliEntryPath: string): string | null {
  // Packaged server-runtime layout: <runtimeRoot>/packages/browser-cli/dist/cli.js + <runtimeRoot>/bin/gs-browser
  const runtimeRoot = path.resolve(cliEntryPath, "../../../..");
  const binDir = path.join(runtimeRoot, "bin");
  const expectedWrapper =
    process.platform === "win32"
      ? path.join(binDir, "gs-browser.cmd")
      : path.join(binDir, "gs-browser");
  if (fs.existsSync(expectedWrapper) && fs.statSync(expectedWrapper).isFile()) {
    return binDir;
  }
  return null;
}

/**
 * 解析并按需物化 `gs-browser` CLI 可执行包装脚本目录，供 ACP Worker/Integrator 预置进 PATH。
 * 优先复用桌面端 server-runtime 预打包的 `bin/`，开发态写入 `${dataDir}/run/bin/`。
 */
export function resolveBrowserCliBinDir(options: {
  dataDir: string;
}): string | null {
  const cliEntryPath = findBrowserCliEntry();
  if (!cliEntryPath) {
    return null;
  }
  const packagedBinDir = findPackagedBinDir(cliEntryPath);
  if (packagedBinDir) {
    return packagedBinDir;
  }

  const runBinDir = path.join(options.dataDir, "run", "bin");
  fs.mkdirSync(runBinDir, { recursive: true, mode: 0o700 });

  const nodeExec = process.execPath;
  const posixWrapper = path.join(runBinDir, "gs-browser");
  const posixContent = [
    "#!/bin/sh",
    `NODE_BIN=${JSON.stringify(nodeExec)}`,
    'if [ ! -x "$NODE_BIN" ]; then NODE_BIN="node"; fi',
    `exec "$NODE_BIN" ${JSON.stringify(cliEntryPath)} "$@"`,
    "",
  ].join("\n");
  fs.writeFileSync(posixWrapper, posixContent, { encoding: "utf8", mode: 0o755 });
  if (process.platform !== "win32") {
    try {
      fs.chmodSync(posixWrapper, 0o755);
    } catch {
      // ignore chmod failures on filesystems that disallow it
    }
  }

  const winWrapper = path.join(runBinDir, "gs-browser.cmd");
  const winContent = [
    "@echo off",
    `set "GS_NODE=${nodeExec}"`,
    'if not exist "%GS_NODE%" set "GS_NODE=node"',
    `"%GS_NODE%" "${cliEntryPath}" %*`,
    "",
  ].join("\r\n");
  fs.writeFileSync(winWrapper, winContent, "utf8");

  return runBinDir;
}
