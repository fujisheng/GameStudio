import fs from "node:fs";
import path from "node:path";
import { BUILTIN_BROWSER_PLUGIN_ID } from "@gamestudio/protocol";

export const LEGACY_BROWSER_PLUGIN_ID = "gs.ego-browser";

export type BrowserDataDirMigrationResult =
  | {
      migrated: true;
      method: "rename" | "copy";
      from: string;
      to: string;
    }
  | {
      migrated: false;
      reason: "legacy_missing" | "target_exists" | "error";
      from: string;
      to: string;
      error?: string;
    };

export interface MigrateBrowserDataDirOptions {
  renameSync?: typeof fs.renameSync;
  logger?: Pick<Console, "info" | "warn">;
}

function isEmptyDirectory(dirPath: string): boolean {
  try {
    return fs.statSync(dirPath).isDirectory() && fs.readdirSync(dirPath).length === 0;
  } catch {
    return false;
  }
}

/**
 * 将历史插件数据目录 `${dataDir}/plugins/gs.ego-browser` 无损迁移至
 * `${dataDir}/plugins/gs.browser`，保留已下载的 Chromium 内核、Profile 与截图。
 */
export function migrateLegacyBrowserPluginDataDir(
  dataDir: string,
  options: MigrateBrowserDataDirOptions = {},
): BrowserDataDirMigrationResult {
  const pluginsRoot = path.join(dataDir, "plugins");
  const legacyDir = path.join(pluginsRoot, LEGACY_BROWSER_PLUGIN_ID);
  const targetDir = path.join(pluginsRoot, BUILTIN_BROWSER_PLUGIN_ID);
  const renameFn = options.renameSync ?? fs.renameSync;

  if (!fs.existsSync(legacyDir)) {
    return {
      migrated: false,
      reason: "legacy_missing",
      from: legacyDir,
      to: targetDir,
    };
  }

  if (fs.existsSync(targetDir)) {
    if (isEmptyDirectory(targetDir)) {
      fs.rmSync(targetDir, { recursive: true, force: true });
    } else {
      options.logger?.warn?.(
        `[gs.browser] 检测到历史数据目录且新目录已存在非空内容，跳过自动迁移。`,
      );
      return {
        migrated: false,
        reason: "target_exists",
        from: legacyDir,
        to: targetDir,
      };
    }
  }

  fs.mkdirSync(pluginsRoot, { recursive: true });
  try {
    renameFn(legacyDir, targetDir);
    options.logger?.info?.(
      `[gs.browser] 已将历史浏览器插件数据目录无损迁移至 ${BUILTIN_BROWSER_PLUGIN_ID}。`,
    );
    return {
      migrated: true,
      method: "rename",
      from: legacyDir,
      to: targetDir,
    };
  } catch (err) {
    const errno = err as NodeJS.ErrnoException;
    if (errno?.code === "EXDEV") {
      try {
        fs.cpSync(legacyDir, targetDir, {
          recursive: true,
          verbatimSymlinks: true,
        });
        fs.rmSync(legacyDir, { recursive: true, force: true });
        options.logger?.info?.(
          `[gs.browser] 已通过跨设备复制完成历史浏览器插件数据目录迁移至 ${BUILTIN_BROWSER_PLUGIN_ID}。`,
        );
        return {
          migrated: true,
          method: "copy",
          from: legacyDir,
          to: targetDir,
        };
      } catch (copyErr) {
        const msg = copyErr instanceof Error ? copyErr.message : String(copyErr);
        options.logger?.warn?.(
          `[gs.browser] 跨设备复制迁移历史数据目录失败: ${msg}`,
        );
        return {
          migrated: false,
          reason: "error",
          from: legacyDir,
          to: targetDir,
          error: msg,
        };
      }
    }
    const msg = err instanceof Error ? err.message : String(err);
    options.logger?.warn?.(`[gs.browser] 迁移历史数据目录失败: ${msg}`);
    return {
      migrated: false,
      reason: "error",
      from: legacyDir,
      to: targetDir,
      error: msg,
    };
  }
}
