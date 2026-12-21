import fs from "node:fs";
import path from "node:path";

export const LEGACY_ELECTRON_BROWSER_PLUGIN_ID = "gs.ego-browser";
export const BUILTIN_ELECTRON_BROWSER_PLUGIN_ID = "gs.browser";

export type ElectronBrowserDataDirMigrationResult =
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

export interface MigrateElectronBrowserDataDirOptions {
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
 * 将 Electron 客户端历史目录 `${userDataDir}/plugins/gs.ego-browser` 无损迁移至
 * `${userDataDir}/plugins/gs.browser`（必须在 app.whenReady 与 session.fromPath 之前执行）。
 */
export function migrateLegacyElectronBrowserDataDir(
  userDataDir: string,
  options: MigrateElectronBrowserDataDirOptions = {},
): ElectronBrowserDataDirMigrationResult {
  const pluginsRoot = path.join(userDataDir, "plugins");
  const legacyDir = path.join(pluginsRoot, LEGACY_ELECTRON_BROWSER_PLUGIN_ID);
  const targetDir = path.join(pluginsRoot, BUILTIN_ELECTRON_BROWSER_PLUGIN_ID);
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
        `[gs.browser] 检测到 Electron 历史浏览器目录且新目录已存在非空内容，跳过自动迁移。`,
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
      `[gs.browser] 已将 Electron 历史浏览器目录无损迁移至 ${BUILTIN_ELECTRON_BROWSER_PLUGIN_ID}。`,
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
          `[gs.browser] 已通过跨设备复制完成 Electron 历史浏览器目录迁移至 ${BUILTIN_ELECTRON_BROWSER_PLUGIN_ID}。`,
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
          `[gs.browser] 跨设备复制迁移 Electron 历史浏览器目录失败: ${msg}`,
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
    options.logger?.warn?.(`[gs.browser] 迁移 Electron 历史浏览器目录失败: ${msg}`);
    return {
      migrated: false,
      reason: "error",
      from: legacyDir,
      to: targetDir,
      error: msg,
    };
  }
}
