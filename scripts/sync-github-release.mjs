#!/usr/bin/env node
/**
 * 将 GitHub Releases（兼容私有仓库与公开仓库）上的最新版本包同步至本机外置盘热更槽位：
 * `$STUDIO_DATA_DIR/releases/<channel>/`
 *
 * 用法示例：
 *   TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run release:sync-github
 *   TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run release:sync-github -- --repo fujisheng/gamestudio --tag v0.4.12 --channel stable
 *
 * 鉴权说明（绝不落盘明文凭据）：
 *   自动按 STUDIO_GITHUB_TOKEN -> GITHUB_TOKEN -> GH_TOKEN -> 本机 `gh auth token` 顺序获取鉴权令牌。
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "..");

function parseArgs(argv) {
  const opts = {
    repo: process.env.STUDIO_GITHUB_UPDATE_REPO || "fujisheng/GameStudio",
    tag: "",
    channel: "stable",
    releasesDir: "",
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--repo" && argv[i + 1]) opts.repo = argv[++i];
    else if (arg === "--tag" && argv[i + 1]) opts.tag = argv[++i];
    else if (arg === "--channel" && argv[i + 1]) opts.channel = argv[++i];
    else if (arg === "--releases-dir" && argv[i + 1]) opts.releasesDir = argv[++i];
    else if (arg === "-h" || arg === "--help") opts.help = true;
  }
  return opts;
}

const opts = parseArgs(process.argv.slice(2));
if (opts.help) {
  console.log(
    [
      "Usage: node scripts/sync-github-release.mjs [options]",
      "  --repo <owner/repo>          GitHub 仓库（默认 fujisheng/GameStudio）",
      "  --tag <tag>                  指定 Release Tag（默认拉取最新 Release）",
      "  --channel <stable|lan-dev>   写入本机热更通道（默认 stable）",
      "  --releases-dir <path>        覆盖发布槽位目录（默认 $STUDIO_DATA_DIR/releases）",
    ].join("\n"),
  );
  process.exit(0);
}

const dataDir =
  process.env.STUDIO_DATA_DIR?.trim() || "/Volumes/FData/MacStorage/GameStudioData";
const releasesDir =
  opts.releasesDir.trim() ||
  process.env.STUDIO_RELEASES_DIR?.trim() ||
  path.join(dataDir, "releases");

const syncModulePath = path.join(
  REPO_ROOT,
  "apps/server/dist/services/github-release-sync.js",
);

let syncReleaseFromGitHub;
try {
  ({ syncReleaseFromGitHub } = await import(syncModulePath));
} catch (err) {
  console.error(
    `[sync-github-release] 未找到已编译模块 ${syncModulePath}，请先运行 npm run build。`,
    err instanceof Error ? err.message : err,
  );
  process.exit(1);
}

try {
  const result = await syncReleaseFromGitHub({
    repo: opts.repo,
    tag: opts.tag || undefined,
    channel: opts.channel,
    releasesDir,
  });
  console.log(JSON.stringify(result, null, 2));
} catch (err) {
  console.error(
    "[sync-github-release] 同步失败:",
    err instanceof Error ? err.message : err,
  );
  process.exit(1);
}
