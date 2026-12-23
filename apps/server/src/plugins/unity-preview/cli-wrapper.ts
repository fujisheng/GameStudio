import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function findPreviewCliEntry(): string | null {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(currentDir, "../../../../packages/studio-mcp/dist/preview-bin.js"),
    path.resolve(currentDir, "../../../../../packages/studio-mcp/dist/preview-bin.js"),
    path.resolve(currentDir, "../../../packages/studio-mcp/dist/preview-bin.js"),
    path.resolve(process.cwd(), "packages/studio-mcp/dist/preview-bin.js"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

function findPackagedBinDir(cliEntryPath: string): string | null {
  const runtimeRoot = path.resolve(cliEntryPath, "../../../..");
  const binDir = path.join(runtimeRoot, "bin");
  const expectedWrapper =
    process.platform === "win32"
      ? path.join(binDir, "gs-preview.cmd")
      : path.join(binDir, "gs-preview");
  if (fs.existsSync(expectedWrapper) && fs.statSync(expectedWrapper).isFile()) {
    return binDir;
  }
  return null;
}

/**
 * 解析并按需物化 `gs-preview` CLI 可执行包装脚本目录，供 ACP Worker/Integrator 预置进 PATH。
 * 优先复用桌面端 server-runtime 预打包的 `bin/`，开发态写入 `${dataDir}/run/bin/`。
 */
export function resolvePreviewCliBinDir(options: { dataDir: string }): string | null {
  const cliEntryPath = findPreviewCliEntry();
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
  const posixWrapper = path.join(runBinDir, "gs-preview");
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
      // ignore chmod failures on restricted filesystems
    }
  }

  const winWrapper = path.join(runBinDir, "gs-preview.cmd");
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
