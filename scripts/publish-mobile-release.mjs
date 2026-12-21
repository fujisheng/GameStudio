#!/usr/bin/env node
/**
 * GameStudio 手机端构建产物归档与 NAS 挂载盘发布脚本（完全参数化，无硬编码 NAS 路径或凭据）
 *
 * 用法示例：
 *   node scripts/publish-mobile-release.mjs --detect-nas
 *   node scripts/publish-mobile-release.mjs --source apps/mobile/android/app/build/outputs/apk/direct/debug/app-direct-debug.apk
 *   node scripts/publish-mobile-release.mjs --nas-dir /Volumes/<你的NAS卷>/<目标目录>
 *
 * 环境变量覆盖：
 *   MOBILE_ARTIFACT_SOURCE  源安装包路径
 *   MOBILE_ARCHIVE_DIR      本地归档目录（默认 artifacts/releases/mobile）
 *   MOBILE_NAS_TARGET_DIR   目标 NAS 挂载目录（可选；未传时仅本地归档，绝不猜测写入）
 */
import crypto from "node:crypto";
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "..");

const NETWORK_FS_TYPES = new Set([
  "smbfs",
  "afpfs",
  "nfs",
  "webdav",
  "cifs",
  "fuse.sshfs",
  "osxfuse",
  "macfuse",
]);

/**
 * 解析 macOS `mount` 输出，仅返回挂载在 `/Volumes/` 下的网络文件系统（SMB/AFP/NFS/WebDAV）。
 * 本地磁盘（apfs / hfs）不会被误判为 NAS 卷。
 */
export function detectMountedNasVolumes(mountOutput) {
  const results = [];
  const seen = new Set();
  for (const rawLine of String(mountOutput || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = /\son\s(\/Volumes\/.+?)\s\(([^,)]+)/.exec(line);
    if (!match) continue;
    const mountPoint = match[1].trim();
    const fsType = match[2].trim().toLowerCase();
    if (!NETWORK_FS_TYPES.has(fsType)) continue;
    if (seen.has(mountPoint)) continue;
    seen.add(mountPoint);
    results.push({ mountPoint, fsType });
  }
  return results;
}

/** 计算文件 SHA-256 摘要（十六进制小写） */
export function computeFileSha256(filePath) {
  const hash = crypto.createHash("sha256");
  const data = fs.readFileSync(filePath);
  hash.update(data);
  return hash.digest("hex");
}

function parsePositiveIntOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const num = Number(value);
  if (!Number.isInteger(num) || num <= 0) return null;
  return num;
}

function readDefaultMobileMeta() {
  try {
    const pkgPath = path.join(REPO_ROOT, "apps/mobile/package.json");
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    const version =
      typeof pkg.version === "string" && pkg.version.trim()
        ? pkg.version.trim()
        : "0.1.0";
    const versionCode = parsePositiveIntOrNull(pkg.androidVersionCode);
    return { version, versionCode };
  } catch {
    return { version: "0.1.0", versionCode: null };
  }
}

function readDefaultMobileVersion() {
  return readDefaultMobileMeta().version;
}

function readCurrentGitCommit() {
  try {
    return execSync("git rev-parse --short HEAD", {
      cwd: REPO_ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "unknown";
  }
}

function formatBuildStamp(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}-${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
}

/** 解析命令行参数与环境变量（不硬编码任何 NAS 路径或凭据） */
export function parseCliArgs(argv = [], env = process.env) {
  const defaultMeta = readDefaultMobileMeta();
  const options = {
    source:
      env.MOBILE_ARTIFACT_SOURCE?.trim() ||
      path.join(
        REPO_ROOT,
        "apps/mobile/android/app/build/outputs/apk/direct/debug/app-direct-debug.apk",
      ),
    archiveDir:
      env.MOBILE_ARCHIVE_DIR?.trim() ||
      path.join(REPO_ROOT, "artifacts/releases/mobile"),
    latestArchivePath: path.join(
      REPO_ROOT,
      "artifacts/releases/GameStudio-android-debug.apk",
    ),
    nasDir: env.MOBILE_NAS_TARGET_DIR?.trim() || null,
    version: env.MOBILE_RELEASE_VERSION?.trim() || defaultMeta.version,
    versionCode:
      env.MOBILE_RELEASE_VERSION_CODE !== undefined
        ? parsePositiveIntOrNull(env.MOBILE_RELEASE_VERSION_CODE.trim())
        : defaultMeta.versionCode,
    platform: "android",
    detectNas: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--source" && argv[i + 1]) {
      options.source = argv[++i];
    } else if (arg === "--archive-dir" && argv[i + 1]) {
      options.archiveDir = argv[++i];
    } else if (arg === "--latest-path" && argv[i + 1]) {
      options.latestArchivePath = argv[++i];
    } else if (arg === "--nas-dir" && argv[i + 1]) {
      options.nasDir = argv[++i];
    } else if (arg === "--version" && argv[i + 1]) {
      options.version = argv[++i];
    } else if (arg === "--version-code" && argv[i + 1]) {
      options.versionCode = parsePositiveIntOrNull(argv[++i]);
    } else if (arg === "--platform" && argv[i + 1]) {
      options.platform = argv[++i];
    } else if (arg === "--detect-nas") {
      options.detectNas = true;
    } else if (arg === "-h" || arg === "--help") {
      options.help = true;
    }
  }

  return options;
}

function buildInstallReadme(manifest) {
  const versionCodeLine =
    manifest.versionCode !== null
      ? `\n- **Android versionCode**：\`${manifest.versionCode}\`（支持在旧版上直接覆盖升级）`
      : "";
  const topLevelHint = manifest.nasVersionedFile
    ? `\`${path.basename(manifest.nasVersionedFile)}\`、`
    : "";
  return `# GameStudio 手机端安装包说明（${manifest.versionTag}）

- **版本号（versionName）**：\`${manifest.version}\`（构建标识 \`${manifest.versionTag}\`）${versionCodeLine}
- **构建时间**：\`${manifest.buildTimeIso}\`
- **Git 提交**：\`${manifest.gitCommit}\`
- **安装包文件**：\`${manifest.artifactFileName}\`
- **文件大小**：\`${manifest.sizeBytes}\` bytes
- **SHA-256 校验和**：\`${manifest.sha256}\`

## 一、安装步骤（Android）

1. 在手机上通过内网 NAS 文件管理 / 浏览器下载 ${topLevelHint}\`${manifest.artifactFileName}\`（或同目录最新指针 \`GameStudio-android-latest.apk\`）。
2. 点击安装包并允许「安装来自此来源的应用」，完成安装后打开 **GameStudio**。

## 二、内网自发现自动连接（无需手动输入 IP / 端口）

1. 确保手机与运行 GameStudio 桌面服务端的电脑连接在**同一局域网 Wi-Fi**。
2. 打开手机端 **GameStudio App**，应用会自动通过 UDP 局域网广播（端口 \`39010\`）与 Bonjour/mDNS（\`_gamestudio._tcp\`）发现本机服务端并弹出 **6 位核对码**。
3. 在电脑桌面端核对手机与桌面显示的 **6 位核对码** 一致后，点击**「允许并记住设备」**。
4. 授权完成后手机自动进入工作台并记住设备，下次打开即自动直连；如需撤销授权，可在桌面端**「设置 → 多端与远程」**一键撤销。
5. 若离开局域网（切换 5G/外网）且已在设置中心配置自建中转服务器，App 会自动切换至外网中转通道；回到局域网后自动优先切回内网直连。

## 三、常见问题排查

- 若未自动发现服务：请确认电脑端 GameStudio 服务已启动、与手机处于同一 Wi-Fi 子网，且 macOS 防火墙允许局域网访问端口 \`3900\`（TCP）与 \`39010\`（UDP）。
- 页面下方始终保留「手动输入局域网地址 / 外网中转配对」兜底入口。
`;
}

/**
 * 归档移动端构建产物，并在显式提供可写 `nasDir` 时同步发布到 NAS 挂载盘并校验 SHA-256。
 */
export function publishMobileRelease(rawOptions) {
  const sourcePath = path.resolve(rawOptions.source);
  if (!fs.existsSync(sourcePath) || !fs.statSync(sourcePath).isFile()) {
    throw new Error(`源构建产物不存在或不是文件: ${sourcePath}`);
  }

  const now = rawOptions.now instanceof Date ? rawOptions.now : new Date();
  const version = (rawOptions.version || readDefaultMobileVersion()).trim();
  const versionCode = parsePositiveIntOrNull(rawOptions.versionCode);
  const platform = (rawOptions.platform || "android").trim();
  const gitCommit = (rawOptions.gitCommit || readCurrentGitCommit()).trim();
  const versionCore = versionCode !== null ? `v${version}-b${versionCode}` : `v${version}`;
  const versionTag = `${versionCore}-${formatBuildStamp(now)}`;
  const ext = path.extname(sourcePath) || ".apk";
  const artifactFileName = `GameStudio-${platform}-${versionTag}${ext}`;
  const versionedShortFileName = `GameStudio-${platform}-${versionCore}${ext}`;

  const stat = fs.statSync(sourcePath);
  const sha256 = computeFileSha256(sourcePath);

  const archiveDir = path.resolve(rawOptions.archiveDir);
  const archiveReleaseDir = path.join(archiveDir, versionTag);
  fs.mkdirSync(archiveReleaseDir, { recursive: true });

  const archiveArtifactFile = path.join(archiveReleaseDir, artifactFileName);
  fs.copyFileSync(sourcePath, archiveArtifactFile);
  if (computeFileSha256(archiveArtifactFile) !== sha256) {
    throw new Error("本地归档产物 SHA-256 校验不一致");
  }

  if (rawOptions.latestArchivePath) {
    const latestAbs = path.resolve(rawOptions.latestArchivePath);
    fs.mkdirSync(path.dirname(latestAbs), { recursive: true });
    fs.copyFileSync(sourcePath, latestAbs);
  }

  let nasPublished = false;
  let nasTargetDir = null;
  let nasReleaseDir = null;
  let nasArtifactFile = null;
  let nasVersionedFile = null;
  let nasLatestFile = null;

  if (rawOptions.nasDir) {
    nasTargetDir = path.resolve(rawOptions.nasDir);
    if (!fs.existsSync(nasTargetDir)) {
      throw new Error(`指定的 NAS 目标目录不存在: ${nasTargetDir}`);
    }
    if (!fs.statSync(nasTargetDir).isDirectory()) {
      throw new Error(`指定的 NAS 目标路径不是目录: ${nasTargetDir}`);
    }
    try {
      fs.accessSync(nasTargetDir, fs.constants.W_OK);
    } catch {
      throw new Error(`指定的 NAS 目标目录不可写: ${nasTargetDir}`);
    }

    const nasAppRoot = path.join(nasTargetDir, "GameStudio-Mobile");
    nasReleaseDir = path.join(nasAppRoot, versionTag);
    fs.mkdirSync(nasReleaseDir, { recursive: true });

    nasArtifactFile = path.join(nasReleaseDir, artifactFileName);
    fs.copyFileSync(sourcePath, nasArtifactFile);
    if (computeFileSha256(nasArtifactFile) !== sha256) {
      throw new Error(`NAS 产物校验失败（SHA-256 不匹配）: ${nasArtifactFile}`);
    }

    nasVersionedFile = path.join(nasAppRoot, versionedShortFileName);
    fs.copyFileSync(sourcePath, nasVersionedFile);
    if (computeFileSha256(nasVersionedFile) !== sha256) {
      throw new Error(`NAS 带版本号顶层产物校验失败: ${nasVersionedFile}`);
    }

    nasLatestFile = path.join(nasAppRoot, `GameStudio-${platform}-latest${ext}`);
    fs.copyFileSync(sourcePath, nasLatestFile);
    if (computeFileSha256(nasLatestFile) !== sha256) {
      throw new Error(`NAS 最新指针产物校验失败: ${nasLatestFile}`);
    }
    nasPublished = true;
  }

  const manifest = {
    schemaVersion: 1,
    version,
    versionCode,
    versionTag,
    platform,
    buildTimeIso: now.toISOString(),
    gitCommit,
    artifactFileName,
    sizeBytes: stat.size,
    sha256,
    sourceFile: sourcePath,
    archiveReleaseDir,
    archiveArtifactFile,
    nasPublished,
    nasTargetDir,
    nasReleaseDir,
    nasArtifactFile,
    nasVersionedFile,
    nasLatestFile,
  };

  const manifestJson = `${JSON.stringify(manifest, null, 2)}\n`;
  const checksumText = `${sha256}  ${artifactFileName}\n`;
  const installReadme = buildInstallReadme(manifest);

  const archiveManifestFile = path.join(archiveReleaseDir, "release-manifest.json");
  fs.writeFileSync(archiveManifestFile, manifestJson, "utf8");
  fs.writeFileSync(path.join(archiveReleaseDir, "SHA256SUMS.txt"), checksumText, "utf8");
  fs.writeFileSync(path.join(archiveReleaseDir, "INSTALL-README.md"), installReadme, "utf8");

  if (nasPublished && nasReleaseDir) {
    fs.writeFileSync(path.join(nasReleaseDir, "release-manifest.json"), manifestJson, "utf8");
    fs.writeFileSync(path.join(nasReleaseDir, "SHA256SUMS.txt"), checksumText, "utf8");
    fs.writeFileSync(path.join(nasReleaseDir, "INSTALL-README.md"), installReadme, "utf8");
  }

  return {
    ...manifest,
    archiveManifestFile,
  };
}

const isDirectEntry =
  typeof process.argv[1] === "string" &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectEntry) {
  const opts = parseCliArgs(process.argv.slice(2), process.env);
  if (opts.help) {
    console.log(
      [
        "Usage: node scripts/publish-mobile-release.mjs [options]",
        "  --detect-nas            检测当前 /Volumes 下已挂载的网络 NAS 卷（只读不写入）",
        "  --source <path>         源安装包路径（或 env MOBILE_ARTIFACT_SOURCE）",
        "  --archive-dir <path>    本地归档目录（或 env MOBILE_ARCHIVE_DIR）",
        "  --nas-dir <path>        目标 NAS 挂载目录（或 env MOBILE_NAS_TARGET_DIR）",
        "  --version <semver>      版本号（默认读取 apps/mobile/package.json）",
        "  --version-code <int>    Android versionCode（默认读取 apps/mobile/package.json）",
        "  --platform <name>       平台标签（默认 android）",
      ].join("\n"),
    );
    process.exit(0);
  }

  if (opts.detectNas) {
    let mountOutput = "";
    try {
      mountOutput = execSync("mount", { encoding: "utf8" });
    } catch (err) {
      console.error("读取系统挂载表失败:", err instanceof Error ? err.message : err);
      process.exit(1);
    }
    const candidates = detectMountedNasVolumes(mountOutput);
    console.log(
      JSON.stringify(
        {
          status:
            candidates.length === 0
              ? "not_mounted"
              : candidates.length === 1
                ? "single_candidate"
                : "multiple_candidates",
          candidates,
        },
        null,
        2,
      ),
    );
    process.exit(0);
  }

  try {
    const result = publishMobileRelease(opts);
    console.log(JSON.stringify(result, null, 2));
  } catch (err) {
    console.error(
      "[publish-mobile-release] 发布失败:",
      err instanceof Error ? err.message : err,
    );
    process.exit(1);
  }
}
