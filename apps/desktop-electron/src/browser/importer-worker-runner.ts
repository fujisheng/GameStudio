import fs from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";
import type {
  ElectronImportExecuteArgs,
  ElectronImportPhase,
  ElectronImportProgressPayload,
} from "../contracts.js";
import {
  copySqliteWithSidecarsAsync,
  pathExistsAsync,
  resolveCookiesPathAsync,
} from "./importer-discovery.js";
import {
  dbHasV10EncryptedValues,
  parseChromiumBookmarksJson,
  parseChromiumCookiesDb,
  parseChromiumHistoryDb,
  parseChromiumLoginDataDb,
} from "./importer-parsers.js";
import {
  MAX_IMPORT_HISTORY_ROWS,
  yieldEventLoop,
  type ActiveImportJob,
  type ChromiumBrowserDescriptor,
  type ChromiumBrowserId,
  type DetectedChromiumBrowser,
  type ExtractedProfileData,
} from "./importer-types.js";

export function resolveImporterWorkerUrl(useWorker?: boolean): URL | null {
  if (useWorker === false) return null;
  try {
    const candidate = new URL("../browser-importer-worker.js", import.meta.url);
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  } catch {
    // ignore in non-file URL environments (Vitest TS transform)
  }
  return null;
}

export function runDetectInWorker(params: {
  workerUrl: URL;
  jobId: string;
  job: ActiveImportJob;
  platform: NodeJS.Platform;
  overrideRoots?: Partial<Record<ChromiumBrowserId, string>>;
  emitProgress: (event: ElectronImportProgressPayload) => void;
}): Promise<DetectedChromiumBrowser[]> {
  return new Promise<DetectedChromiumBrowser[]>((resolve, reject) => {
    const worker = new Worker(params.workerUrl, {
      workerData: {
        kind: "detect",
        platform: params.platform,
        overrideRoots: params.overrideRoots,
      },
    });
    params.job.worker = worker;
    let settled = false;
    const finishResolve = (val: DetectedChromiumBrowser[]) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    const finishReject = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    params.job.controller.signal.addEventListener(
      "abort",
      () => {
        void worker.terminate().catch(() => undefined);
        finishResolve([]);
      },
      { once: true },
    );
    worker.on("message", (msg: Record<string, unknown>) => {
      if (msg.type === "progress") {
        const idx = Number(msg.index ?? 0);
        const total = Math.max(1, Number(msg.total ?? 3));
        params.emitProgress({
          jobId: params.jobId,
          phase: "detecting",
          browserId: msg.browserId as ChromiumBrowserId | undefined,
          browserName: typeof msg.displayName === "string" ? msg.displayName : undefined,
          targetIndex: idx,
          targetCount: total,
          processed: idx,
          total,
          percent: Math.round(((idx + 0.5) / total) * 100),
          message: `正在检测 ${String(msg.displayName ?? "")}…`,
        });
      } else if (msg.type === "detect_result") {
        void worker.terminate().catch(() => undefined);
        finishResolve(
          Array.isArray(msg.browsers) ? (msg.browsers as DetectedChromiumBrowser[]) : [],
        );
      } else if (msg.type === "error") {
        void worker.terminate().catch(() => undefined);
        finishReject(new Error(String(msg.error ?? "探测失败")));
      }
    });
    worker.on("error", finishReject);
    worker.on("exit", (code) => {
      if (!settled) {
        if (params.job.controller.signal.aborted) finishResolve([]);
        else finishReject(new Error(`Browser detect worker exited with code ${code}`));
      }
    });
  });
}

export async function extractProfileInProcess(params: {
  platform: NodeJS.Platform;
  desc: ChromiumBrowserDescriptor;
  profilePath: string;
  stageDir: string;
  opts: ElectronImportExecuteArgs;
  getMacKey: () => Promise<Buffer | null>;
  getWinKey: () => Promise<Buffer | null>;
  signal: AbortSignal;
  onSubProgress: (phase: ElectronImportPhase, processed: number, total: number, message: string) => void;
}): Promise<ExtractedProfileData> {
  const out: ExtractedProfileData = {
    bookmarks: [],
    history: [],
    cookies: [],
    cookiesSkipped: 0,
    cookiesExpiredSkipped: 0,
    cookiesPartitionedSkipped: 0,
    cookiesKeyMissing: false,
    logins: [],
    passwordsSkipped: 0,
    passwordsKeyMissing: false,
    v20BlockedCount: 0,
  };
  const sourceTag = `import:${params.desc.id}`;

  if (params.opts.includeBookmarks && !params.signal.aborted) {
    const bmSrc = path.join(params.profilePath, "Bookmarks");
    if (await pathExistsAsync(bmSrc)) {
      params.onSubProgress("reading", 0, 1, `正在读取 ${params.desc.displayName} 书签…`);
      const bmCopy = path.join(params.stageDir, "Bookmarks");
      await fs.promises.copyFile(bmSrc, bmCopy);
      out.bookmarks = parseChromiumBookmarksJson(
        await fs.promises.readFile(bmCopy, "utf8"),
        sourceTag,
      );
      await yieldEventLoop();
    }
  }

  if (params.opts.includeHistory && !params.signal.aborted) {
    const hisSrc = path.join(params.profilePath, "History");
    if (await pathExistsAsync(hisSrc)) {
      params.onSubProgress("reading", 0, 1, `正在复制并读取 ${params.desc.displayName} 历史记录…`);
      const hisCopy = path.join(params.stageDir, "History");
      await copySqliteWithSidecarsAsync(hisSrc, hisCopy);
      out.history = parseChromiumHistoryDb(hisCopy, sourceTag, MAX_IMPORT_HISTORY_ROWS);
      await yieldEventLoop();
    }
  }

  let cachedMacKey: Buffer | null = null;
  let cachedWinKey: Buffer | null = null;
  let macKeyFetched = false;
  let winKeyFetched = false;

  const ensureKeyIfNeeded = async (
    copiedDbPath: string,
    table: "cookies" | "logins",
    column: "encrypted_value" | "password_value",
  ) => {
    if (!dbHasV10EncryptedValues(copiedDbPath, table, column)) return;
    if (params.platform === "win32") {
      if (!winKeyFetched) {
        winKeyFetched = true;
        params.onSubProgress("keychain", 0, 1, `正在读取 ${params.desc.displayName} 系统解密密钥…`);
        cachedWinKey = await params.getWinKey();
      }
    } else {
      if (!macKeyFetched) {
        macKeyFetched = true;
        params.onSubProgress("keychain", 0, 1, `请在系统弹窗中允许读取 ${params.desc.displayName} 钥匙串…`);
        cachedMacKey = await params.getMacKey();
      }
    }
  };

  if (params.opts.includeCookies && !params.signal.aborted) {
    const cookieSrc = await resolveCookiesPathAsync(params.profilePath);
    if (cookieSrc) {
      params.onSubProgress("reading", 0, 1, `正在复制 ${params.desc.displayName} Cookies 数据库…`);
      const cookieCopy = path.join(params.stageDir, "Cookies");
      await copySqliteWithSidecarsAsync(cookieSrc, cookieCopy);
      await ensureKeyIfNeeded(cookieCopy, "cookies", "encrypted_value");
      if (!params.signal.aborted) {
        const parsedCookies = parseChromiumCookiesDb(cookieCopy, {
          platform: params.platform,
          domainFilter: params.opts.domainFilter,
          getMacKey: () => cachedMacKey,
          getWindowsMasterKey: () => cachedWinKey,
          shouldCancel: () => params.signal.aborted,
          onProgress: (processed, total) => {
            params.onSubProgress(
              "reading",
              processed,
              total,
              `正在解密 ${params.desc.displayName} Cookies (${processed}/${total})…`,
            );
          },
        });
        out.cookies = parsedCookies.cookies;
        out.cookiesSkipped = parsedCookies.skipped;
        out.cookiesExpiredSkipped = parsedCookies.expiredSkipped;
        out.cookiesPartitionedSkipped = parsedCookies.partitionedSkipped;
        out.cookiesKeyMissing = parsedCookies.keyMissing;
        out.v20BlockedCount += parsedCookies.v20BlockedCount;
      }
      await yieldEventLoop();
    }
  }

  if (params.opts.includePasswords && !params.signal.aborted) {
    const loginSrc = path.join(params.profilePath, "Login Data");
    if (await pathExistsAsync(loginSrc)) {
      params.onSubProgress("reading", 0, 1, `正在复制 ${params.desc.displayName} 登录凭据数据库…`);
      const loginCopy = path.join(params.stageDir, "Login Data");
      await copySqliteWithSidecarsAsync(loginSrc, loginCopy);
      await ensureKeyIfNeeded(loginCopy, "logins", "password_value");
      if (!params.signal.aborted) {
        const parsedLogins = parseChromiumLoginDataDb(loginCopy, {
          platform: params.platform,
          domainFilter: params.opts.domainFilter,
          getMacKey: () => cachedMacKey,
          getWindowsMasterKey: () => cachedWinKey,
          shouldCancel: () => params.signal.aborted,
          onProgress: (processed, total) => {
            params.onSubProgress(
              "reading",
              processed,
              total,
              `正在解密 ${params.desc.displayName} 密码 (${processed}/${total})…`,
            );
          },
        });
        out.logins = parsedLogins.entries;
        out.passwordsSkipped = parsedLogins.skipped;
        out.passwordsKeyMissing = parsedLogins.keyMissing;
        out.v20BlockedCount += parsedLogins.v20BlockedCount;
      }
      await yieldEventLoop();
    }
  }

  return out;
}

export function runExtractInWorker(params: {
  workerUrl: URL;
  platform: NodeJS.Platform;
  job: ActiveImportJob;
  desc: ChromiumBrowserDescriptor;
  profilePath: string;
  stageDir: string;
  opts: ElectronImportExecuteArgs;
  getMacKey: () => Promise<Buffer | null>;
  getWinKey: () => Promise<Buffer | null>;
  onSubProgress: (phase: ElectronImportPhase, processed: number, total: number, message: string) => void;
}): Promise<ExtractedProfileData> {
  return new Promise<ExtractedProfileData>((resolve, reject) => {
    const worker = new Worker(params.workerUrl, {
      workerData: {
        kind: "extract_profile",
        platform: params.platform,
        browserId: params.desc.id,
        displayName: params.desc.displayName,
        profilePath: params.profilePath,
        stageDir: params.stageDir,
        includeBookmarks: Boolean(params.opts.includeBookmarks),
        includeHistory: Boolean(params.opts.includeHistory),
        includeCookies: Boolean(params.opts.includeCookies),
        includePasswords: Boolean(params.opts.includePasswords),
        domainFilter: params.opts.domainFilter ?? [],
        historyLimit: MAX_IMPORT_HISTORY_ROWS,
      },
    });
    params.job.worker = worker;
    let settled = false;
    const doneResolve = (val: ExtractedProfileData) => {
      if (settled) return;
      settled = true;
      if (params.job.worker === worker) params.job.worker = undefined;
      resolve(val);
    };
    const doneReject = (err: unknown) => {
      if (settled) return;
      settled = true;
      if (params.job.worker === worker) params.job.worker = undefined;
      reject(err);
    };
    const onAbort = () => {
      void worker.terminate().catch(() => undefined);
      doneReject(new Error("IMPORT_CANCELLED"));
    };
    params.job.controller.signal.addEventListener("abort", onAbort, { once: true });

    worker.on("message", (msg: Record<string, unknown>) => {
      if (msg.type === "progress") {
        params.onSubProgress(
          (msg.phase as ElectronImportPhase) || "reading",
          Number(msg.processed ?? 0),
          Number(msg.total ?? 0),
          String(msg.message ?? ""),
        );
        return;
      }
      if (msg.type === "request_key") {
        const reqId = Number(msg.reqId ?? 0);
        const keyKind = msg.keyKind === "win" ? "win" : "mac";
        void (async () => {
          try {
            params.onSubProgress(
              "keychain",
              0,
              1,
              keyKind === "mac"
                ? `请在系统弹窗中允许读取 ${params.desc.displayName} 钥匙串…`
                : `正在读取 ${params.desc.displayName} 系统解密密钥…`,
            );
            const keyBuf =
              keyKind === "win" ? await params.getWinKey() : await params.getMacKey();
            worker.postMessage({
              type: "key_response",
              reqId,
              keyHex: keyBuf ? keyBuf.toString("hex") : null,
            });
          } catch {
            worker.postMessage({ type: "key_response", reqId, keyHex: null });
          }
        })();
        return;
      }
      if (msg.type === "extract_result") {
        params.job.controller.signal.removeEventListener("abort", onAbort);
        void worker.terminate().catch(() => undefined);
        doneResolve(msg.data as ExtractedProfileData);
        return;
      }
      if (msg.type === "error") {
        params.job.controller.signal.removeEventListener("abort", onAbort);
        void worker.terminate().catch(() => undefined);
        doneReject(new Error(String(msg.error ?? "读取浏览器配置失败")));
      }
    });
    worker.on("error", (err) => {
      params.job.controller.signal.removeEventListener("abort", onAbort);
      doneReject(err);
    });
    worker.on("exit", (code) => {
      params.job.controller.signal.removeEventListener("abort", onAbort);
      if (!settled) {
        if (params.job.controller.signal.aborted) {
          doneReject(new Error("IMPORT_CANCELLED"));
        } else {
          doneReject(new Error(`Browser import worker exited with code ${code}`));
        }
      }
    });
  });
}
