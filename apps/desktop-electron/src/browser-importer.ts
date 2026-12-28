import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { BUILTIN_ELECTRON_BROWSER_PLUGIN_ID } from "./browser-data-migration.js";
import type {
  ElectronImportExecuteArgs,
  ElectronImportExecuteResult,
  ElectronImportPhase,
  ElectronImportProfileResult,
  ElectronImportProgressPayload,
  ElectronImportTargetProfile,
} from "./contracts.js";
import { redactVaultError } from "./password-vault.js";
import {
  decryptChromiumSecret,
  defaultReadMacKeychainPassword,
  defaultReadMacKeychainPasswordAsync,
  defaultWindowsDpapiUnwrapAsync,
  deriveMacV10Key,
  readWindowsMasterKeyAsync,
  type DecryptSecretResult,
} from "./browser/importer-crypto.js";
import {
  copySqliteWithSidecarsAsync,
  detectChromiumProfilesWithAsyncFs,
  listProfilesInRoot,
  listProfilesInRootAsync,
  pathExistsAsync,
  readEnvTestOverrides,
  resolveBrowserRoot,
  resolveBrowserRootAsync,
} from "./browser/importer-discovery.js";
import {
  dbHasV10EncryptedValues,
  parseChromiumBookmarksJson,
  parseChromiumCookiesDb,
  parseChromiumHistoryDb,
  parseChromiumLoginDataDb,
  parseNetscapeBookmarksHtml,
  parsePasswordsCsv,
} from "./browser/importer-parsers.js";
import {
  getChromiumBrowserDescriptors,
  makeEmptyResult,
  type ActiveImportJob,
  type BrowserImporterDeps,
  type ChromiumBrowserDescriptor,
  type ChromiumBrowserId,
  type DetectedChromiumBrowser,
  type DetectedChromiumProfile,
  type DetectedProfileDataAvailability,
  type FallbackFileImportResult,
  type ImportExecutionResult,
  type ImportRequestOptions,
} from "./browser/importer-types.js";
import { persistExtractedProfileData } from "./browser/importer-persistence.js";
import {
  extractProfileInProcess,
  resolveImporterWorkerUrl,
  runDetectInWorker,
  runExtractInWorker,
} from "./browser/importer-worker-runner.js";

export {
  copySqliteWithSidecarsAsync,
  dbHasV10EncryptedValues,
  decryptChromiumSecret,
  defaultReadMacKeychainPassword,
  defaultReadMacKeychainPasswordAsync,
  defaultWindowsDpapiUnwrapAsync,
  deriveMacV10Key,
  detectChromiumProfilesWithAsyncFs,
  getChromiumBrowserDescriptors,
  listProfilesInRootAsync,
  parseChromiumBookmarksJson,
  parseChromiumCookiesDb,
  parseChromiumHistoryDb,
  parseChromiumLoginDataDb,
  parseNetscapeBookmarksHtml,
  parsePasswordsCsv,
  type BrowserImporterDeps,
  type ChromiumBrowserDescriptor,
  type ChromiumBrowserId,
  type DecryptSecretResult,
  type DetectedChromiumBrowser,
  type DetectedChromiumProfile,
  type DetectedProfileDataAvailability,
  type FallbackFileImportResult,
  type ImportExecutionResult,
  type ImportRequestOptions,
};

/**
 * 共享 Chromium 系本地浏览器数据导入器（仅支持 Google Chrome、Microsoft Edge、Arc）。
 * 严格用户触发：探测阶段零 Keychain 弹窗、零敏感库读取；异步 worker_thread / fs.promises 执行并支持随时取消；
 * 导入阶段复制至 0700 临时目录并在 finally 彻底清除。
 */
export class ChromiumBrowserImporter {
  private readonly platform: NodeJS.Platform;
  private readonly tmpRoot: string;
  private readonly activeJobs = new Map<string, ActiveImportJob>();

  constructor(private readonly deps: BrowserImporterDeps) {
    this.platform = deps.platform ?? process.platform;
    this.tmpRoot = path.join(
      deps.userDataDir,
      "plugins",
      BUILTIN_ELECTRON_BROWSER_PLUGIN_ID,
      "tmp",
    );
  }

  private emitProgress(event: ElectronImportProgressPayload): void {
    try {
      this.deps.onProgress?.(event);
    } catch {
      // ignore listener errors
    }
  }

  private resolveEffectiveOverrides(): {
    roots: Partial<Record<ChromiumBrowserId, string>> | undefined;
    keychain: Partial<Record<ChromiumBrowserId, string>> | null;
  } {
    const envTest = readEnvTestOverrides(process.env);
    return {
      roots: this.deps.overrideRoots ?? envTest.roots ?? undefined,
      keychain: envTest.keychain,
    };
  }

  private cleanupJob(job: ActiveImportJob): void {
    job.controller.abort();
    if (job.worker) {
      void job.worker.terminate().catch(() => undefined);
    }
    for (const dir of job.stageDirs) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
    job.stageDirs.clear();
  }

  cancelJob(jobId?: string): boolean {
    if (jobId) {
      const job = this.activeJobs.get(jobId);
      if (!job) return false;
      this.cleanupJob(job);
      return true;
    }
    if (this.activeJobs.size === 0) return false;
    for (const job of this.activeJobs.values()) {
      this.cleanupJob(job);
    }
    return true;
  }

  /** Step 1 (sync legacy helper): 只读枚举本机 Chrome / Edge / Arc 可用配置文件与数据存在性。 */
  detectChromiumProfiles(): DetectedChromiumBrowser[] {
    const { roots } = this.resolveEffectiveOverrides();
    const descriptors = getChromiumBrowserDescriptors();
    return descriptors.map((desc) => {
      const rootPath = resolveBrowserRoot(desc, this.platform, roots);
      if (!rootPath) {
        return {
          browserId: desc.id,
          displayName: desc.displayName,
          installed: false,
          rootPath: null,
          profiles: [],
        };
      }
      return {
        browserId: desc.id,
        displayName: desc.displayName,
        installed: true,
        rootPath,
        profiles: listProfilesInRoot(desc, rootPath),
      };
    });
  }

  /** Step 1 (non-blocking async / worker_thread): 只读扫描 Chrome / Edge / Arc，零主线程阻塞、零钥匙串读取、支持取消。 */
  async detectChromiumProfilesAsync(opts?: {
    jobId?: string;
    signal?: AbortSignal;
  }): Promise<DetectedChromiumBrowser[]> {
    const jobId = opts?.jobId?.trim() || `detect-${crypto.randomUUID().slice(0, 8)}`;
    const controller = new AbortController();
    const job: ActiveImportJob = { controller, stageDirs: new Set() };
    this.activeJobs.set(jobId, job);
    const onExternalAbort = () => controller.abort();
    opts?.signal?.addEventListener("abort", onExternalAbort, { once: true });

    const { roots } = this.resolveEffectiveOverrides();
    const workerUrl = resolveImporterWorkerUrl(this.deps.useWorker);
    try {
      this.emitProgress({
        jobId,
        phase: "detecting",
        targetIndex: 0,
        targetCount: 3,
        processed: 0,
        total: 3,
        percent: 5,
        message: "正在扫描本机 Chrome / Edge / Arc 配置文件…",
      });
      const browsers = workerUrl
        ? await runDetectInWorker({
            workerUrl,
            jobId,
            job,
            platform: this.platform,
            overrideRoots: roots,
            emitProgress: (ev) => this.emitProgress(ev),
          })
        : await detectChromiumProfilesWithAsyncFs({
            platform: this.platform,
            overrideRoots: roots,
            signal: controller.signal,
            onBrowserProgress: (browserId, displayName, idx, total) => {
              this.emitProgress({
                jobId,
                phase: "detecting",
                browserId,
                browserName: displayName,
                targetIndex: idx,
                targetCount: total,
                processed: idx,
                total,
                percent: Math.round(((idx + 0.5) / Math.max(1, total)) * 100),
                message: `正在检测 ${displayName}…`,
              });
            },
          });
      this.emitProgress({
        jobId,
        phase: controller.signal.aborted ? "cancelled" : "done",
        targetIndex: browsers.length,
        targetCount: browsers.length,
        processed: browsers.length,
        total: browsers.length,
        percent: 100,
        message: controller.signal.aborted ? "已取消扫描" : "扫描完成",
      });
      return browsers;
    } finally {
      opts?.signal?.removeEventListener("abort", onExternalAbort);
      this.activeJobs.delete(jobId);
    }
  }

  /** Step 2 (multi-browser / multi-profile, non-blocking, cancellable): 执行导入并实时推送进度。 */
  async importFromChromiumProfiles(
    opts: ElectronImportExecuteArgs,
  ): Promise<ElectronImportExecuteResult> {
    const rawTargets: ElectronImportTargetProfile[] =
      Array.isArray(opts.targets) && opts.targets.length > 0
        ? opts.targets
        : opts.browserId && opts.profileDirName
          ? [{ browserId: opts.browserId, profileDirName: opts.profileDirName }]
          : [];
    if (rawTargets.length === 0) {
      throw new Error("请至少选择一个要导入的浏览器配置文件。");
    }
    const targets: ElectronImportTargetProfile[] = rawTargets.map((t) => ({
      browserId: t.browserId,
      profileDirName: path.basename(t.profileDirName),
    }));
    const jobId = opts.jobId?.trim() || `import-${crypto.randomUUID().slice(0, 8)}`;
    const controller = new AbortController();
    const job: ActiveImportJob = { controller, stageDirs: new Set() };
    this.activeJobs.set(jobId, job);

    const agg = makeEmptyResult(jobId, targets[0]!, false);
    const { roots, keychain } = this.resolveEffectiveOverrides();
    const descriptors = getChromiumBrowserDescriptors();
    const macKeyCache = new Map<ChromiumBrowserId, Buffer | null>();
    const winKeyCache = new Map<ChromiumBrowserId, Buffer | null>();
    const workerUrl = resolveImporterWorkerUrl(this.deps.useWorker);
    const totalTargets = targets.length;

    const getMacKeyForBrowser = async (desc: ChromiumBrowserDescriptor): Promise<Buffer | null> => {
      if (macKeyCache.has(desc.id)) return macKeyCache.get(desc.id)!;
      const rawPwd = this.deps.keychainProvider
        ? await this.deps.keychainProvider(desc)
        : keychain && typeof keychain[desc.id] === "string"
          ? keychain[desc.id]!
          : await defaultReadMacKeychainPasswordAsync(desc, controller.signal);
      const derived = rawPwd ? deriveMacV10Key(rawPwd) : null;
      macKeyCache.set(desc.id, derived);
      return derived;
    };

    const getWinKeyForBrowser = async (
      desc: ChromiumBrowserDescriptor,
      rootPath: string,
    ): Promise<Buffer | null> => {
      if (winKeyCache.has(desc.id)) return winKeyCache.get(desc.id)!;
      const key =
        this.deps.overrideWindowsMasterKey !== undefined
          ? this.deps.overrideWindowsMasterKey
          : await readWindowsMasterKeyAsync(
              path.join(rootPath, "Local State"),
              this.deps.windowsDpapiUnwrap ??
                ((buf) => defaultWindowsDpapiUnwrapAsync(buf, controller.signal)),
            );
      winKeyCache.set(desc.id, key);
      return key;
    };

    try {
      await fs.promises.mkdir(this.tmpRoot, { recursive: true, mode: 0o700 });

      for (let tIdx = 0; tIdx < totalTargets; tIdx += 1) {
        if (controller.signal.aborted) {
          agg.cancelled = true;
          break;
        }
        const target = targets[tIdx]!;
        const desc = descriptors.find((d) => d.id === target.browserId);
        const profileResult: ElectronImportProfileResult = {
          ok: false,
          browserId: target.browserId,
          browserName: desc?.displayName ?? target.browserId,
          profileDirName: target.profileDirName,
          bookmarksImported: 0,
          bookmarksSkipped: 0,
          historyImported: 0,
          historySkipped: 0,
          cookiesImported: 0,
          cookiesSkipped: 0,
          cookiesExpiredSkipped: 0,
          cookiesPartitionedSkipped: 0,
          passwordsImported: 0,
          passwordsUpdated: 0,
          passwordsSkipped: 0,
          v20BlockedCount: 0,
          warnings: [],
          error: null,
        };

        const emitTargetProgress = (
          phase: ElectronImportPhase,
          subPct: number,
          processed: number,
          total: number,
          message: string,
        ) => {
          const overall = ((tIdx + Math.max(0, Math.min(1, subPct))) / totalTargets) * 95;
          this.emitProgress({
            jobId,
            phase,
            browserId: target.browserId,
            browserName: profileResult.browserName,
            profileDirName: target.profileDirName,
            targetIndex: tIdx,
            targetCount: totalTargets,
            processed,
            total,
            percent: Math.round(overall),
            message,
          });
        };

        if (!desc) {
          profileResult.error = `不支持的浏览器类型: ${String(target.browserId)}`;
          profileResult.warnings.push(profileResult.error);
          agg.profileResults!.push(profileResult);
          agg.warnings.push(profileResult.error);
          continue;
        }

        const rootPath = await resolveBrowserRootAsync(desc, this.platform, roots);
        if (!rootPath) {
          profileResult.error = `未检测到 ${desc.displayName} 数据目录。`;
          profileResult.warnings.push(profileResult.error);
          agg.profileResults!.push(profileResult);
          agg.warnings.push(profileResult.error);
          agg.needsFallback = true;
          continue;
        }

        const profilePath = path.join(rootPath, target.profileDirName);
        if (!(await pathExistsAsync(profilePath))) {
          profileResult.error = `未找到配置文件 '${target.profileDirName}'。`;
          profileResult.warnings.push(profileResult.error);
          agg.profileResults!.push(profileResult);
          agg.warnings.push(profileResult.error);
          agg.needsFallback = true;
          continue;
        }

        const stageDir = path.join(this.tmpRoot, `import-${crypto.randomUUID().slice(0, 12)}`);
        await fs.promises.mkdir(stageDir, { recursive: true, mode: 0o700 });
        if (process.platform !== "win32") {
          try {
            await fs.promises.chmod(stageDir, 0o700);
          } catch {
            // ignore
          }
        }
        job.stageDirs.add(stageDir);

        try {
          emitTargetProgress(
            "preparing",
            0.05,
            0,
            1,
            `正在准备 ${desc.displayName} (${target.profileDirName})…`,
          );

          const onSubProgress = (
            phase: ElectronImportPhase,
            processed: number,
            total: number,
            message: string,
          ) => {
            const frac = total > 0 ? processed / total : 0;
            emitTargetProgress(phase, 0.08 + frac * 0.42, processed, total, message);
          };

          const extracted = workerUrl
            ? await runExtractInWorker({
                workerUrl,
                platform: this.platform,
                job,
                desc,
                profilePath,
                stageDir,
                opts,
                getMacKey: () => getMacKeyForBrowser(desc),
                getWinKey: () => getWinKeyForBrowser(desc, rootPath),
                onSubProgress,
              })
            : await extractProfileInProcess({
                platform: this.platform,
                desc,
                profilePath,
                stageDir,
                opts,
                getMacKey: () => getMacKeyForBrowser(desc),
                getWinKey: () => getWinKeyForBrowser(desc, rootPath),
                signal: controller.signal,
                onSubProgress,
              });

          if (controller.signal.aborted) {
            agg.cancelled = true;
            break;
          }

          await persistExtractedProfileData({
            deps: this.deps,
            desc,
            extracted,
            profileResult,
            signal: controller.signal,
            emitTargetProgress,
          });

          if (controller.signal.aborted) {
            agg.cancelled = true;
            break;
          }

          if (profileResult.v20BlockedCount > 0) {
            profileResult.warnings.push(
              `检测到 ${profileResult.v20BlockedCount} 条 v20 App-Bound 加密数据，受操作系统保护无法直接读取。请改用「文件导入（CSV 密码 / HTML 书签 / storageState.json）」完成迁移。`,
            );
          }
          if (extracted.cookiesExpiredSkipped > 0) {
            profileResult.warnings.push(
              `${desc.displayName} 已跳过 ${extracted.cookiesExpiredSkipped} 条过期 Cookie。`,
            );
          }

          profileResult.ok = true;
        } catch (err) {
          if (controller.signal.aborted || (err instanceof Error && err.message === "IMPORT_CANCELLED")) {
            agg.cancelled = true;
            break;
          }
          const msg = err instanceof Error ? err.message : String(err);
          profileResult.ok = false;
          profileResult.error = `${desc.displayName} (${target.profileDirName}) 导入失败：${msg}`;
          profileResult.warnings.push(profileResult.error);
          agg.needsFallback = true;
        } finally {
          job.stageDirs.delete(stageDir);
          try {
            await fs.promises.rm(stageDir, { recursive: true, force: true });
          } catch {
            // ignore cleanup error
          }
        }

        agg.bookmarksImported += profileResult.bookmarksImported;
        agg.bookmarksSkipped += profileResult.bookmarksSkipped;
        agg.historyImported += profileResult.historyImported;
        agg.historySkipped += profileResult.historySkipped;
        agg.cookiesImported += profileResult.cookiesImported;
        agg.cookiesSkipped += profileResult.cookiesSkipped;
        agg.cookiesExpiredSkipped =
          (agg.cookiesExpiredSkipped ?? 0) + (profileResult.cookiesExpiredSkipped ?? 0);
        agg.cookiesPartitionedSkipped =
          (agg.cookiesPartitionedSkipped ?? 0) + (profileResult.cookiesPartitionedSkipped ?? 0);
        agg.passwordsImported += profileResult.passwordsImported;
        agg.passwordsUpdated += profileResult.passwordsUpdated;
        agg.passwordsSkipped += profileResult.passwordsSkipped;
        agg.v20BlockedCount += profileResult.v20BlockedCount;
        agg.warnings.push(...profileResult.warnings);
        if (profileResult.v20BlockedCount > 0) {
          agg.needsFallback = true;
        }
        agg.profileResults!.push(profileResult);
      }

      if (
        !agg.cancelled &&
        agg.cookiesImported > 0 &&
        opts.reloadActiveTabAfterCookieImport !== false &&
        this.deps.onCookiesImported
      ) {
        this.emitProgress({
          jobId,
          phase: "reloading",
          targetIndex: totalTargets,
          targetCount: totalTargets,
          processed: 0,
          total: 1,
          percent: 97,
          message: "正在刷新已打开的网页以应用新导入的登录态…",
        });
        try {
          agg.reloadedTabs = await this.deps.onCookiesImported();
        } catch {
          agg.reloadedTabs = 0;
        }
      }

      agg.warnings = Array.from(new Set(agg.warnings));
      const anySuccess = agg.profileResults!.some((p) => p.ok);
      agg.ok = !agg.cancelled && (anySuccess || agg.profileResults!.length === 0);

      this.emitProgress({
        jobId,
        phase: agg.cancelled ? "cancelled" : "done",
        targetIndex: totalTargets,
        targetCount: totalTargets,
        processed: totalTargets,
        total: totalTargets,
        percent: agg.cancelled ? Math.min(99, Math.round((agg.profileResults!.length / totalTargets) * 100)) : 100,
        message: agg.cancelled ? "已取消导入" : "导入完成",
      });
      return agg;
    } finally {
      this.activeJobs.delete(jobId);
    }
  }

  /** Legacy single-profile entrypoint delegating to importFromChromiumProfiles. */
  async importFromChromiumProfile(
    opts: ImportRequestOptions,
  ): Promise<ImportExecutionResult> {
    return this.importFromChromiumProfiles({
      ...opts,
      targets: [{ browserId: opts.browserId, profileDirName: opts.profileDirName }],
    });
  }

  /** CSV 密码 / Netscape HTML 书签零权限兜底导入 */
  importFallbackFiles(input: {
    passwordsCsv?: string;
    bookmarksHtml?: string;
  }): FallbackFileImportResult {
    let bookmarksImported = 0;
    let bookmarksSkipped = 0;
    let passwordsImported = 0;
    let passwordsUpdated = 0;
    let passwordsSkipped = 0;
    const warnings: string[] = [];

    if (input.bookmarksHtml && input.bookmarksHtml.trim()) {
      const bmItems = parseNetscapeBookmarksHtml(input.bookmarksHtml, "import:html");
      const bmRes = this.deps.vault.upsertBookmarks(bmItems);
      bookmarksImported = bmRes.imported;
      bookmarksSkipped = bmRes.skipped;
    }

    if (input.passwordsCsv && input.passwordsCsv.trim()) {
      const pwdItems = parsePasswordsCsv(input.passwordsCsv);
      if (pwdItems.length === 0) {
        warnings.push("未在 CSV 文件中识别到有效的 url/password 列。");
      }
      for (const entry of pwdItems) {
        try {
          const saved = this.deps.vault.saveOrUpdateCredential({
            origin: entry.origin,
            username: entry.username,
            password: entry.password,
            note: entry.note,
            source: "import:csv",
          });
          if (saved.action === "created") passwordsImported += 1;
          else if (saved.action === "updated") passwordsUpdated += 1;
          else passwordsSkipped += 1;
        } catch (err) {
          passwordsSkipped += 1;
          warnings.push(redactVaultError(err, [entry.password]));
        }
      }
    }

    return {
      ok: true,
      bookmarksImported,
      bookmarksSkipped,
      passwordsImported,
      passwordsUpdated,
      passwordsSkipped,
      warnings: Array.from(new Set(warnings)),
    };
  }
}
