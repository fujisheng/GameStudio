import fs from "node:fs";
import path from "node:path";
import { isMainThread, parentPort, workerData } from "node:worker_threads";
import {
  copySqliteWithSidecarsAsync,
  dbHasV10EncryptedValues,
  detectChromiumProfilesWithAsyncFs,
  parseChromiumBookmarksJson,
  parseChromiumCookiesDb,
  parseChromiumHistoryDb,
  parseChromiumLoginDataDb,
  type ChromiumBrowserId,
} from "./browser-importer.js";

type DetectWorkerData = {
  kind: "detect";
  platform: NodeJS.Platform;
  overrideRoots?: Partial<Record<ChromiumBrowserId, string>>;
};

type ExtractProfileWorkerData = {
  kind: "extract_profile";
  platform: NodeJS.Platform;
  browserId: ChromiumBrowserId;
  displayName: string;
  profilePath: string;
  stageDir: string;
  includeBookmarks: boolean;
  includeHistory: boolean;
  includeCookies: boolean;
  includePasswords: boolean;
  domainFilter: string[];
  historyLimit: number;
};

type WorkerInput = DetectWorkerData | ExtractProfileWorkerData;

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.promises.access(p);
    return true;
  } catch {
    return false;
  }
}

async function resolveCookiesPath(profileDir: string): Promise<string | null> {
  const nested = path.join(profileDir, "Network", "Cookies");
  if (await pathExists(nested)) return nested;
  const legacy = path.join(profileDir, "Cookies");
  if (await pathExists(legacy)) return legacy;
  return null;
}

let nextReqId = 1;
const pendingKeyRequests = new Map<number, (keyBuf: Buffer | null) => void>();

function requestKeyFromParent(keyKind: "mac" | "win"): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const reqId = nextReqId++;
    pendingKeyRequests.set(reqId, resolve);
    parentPort?.postMessage({ type: "request_key", reqId, keyKind });
  });
}

async function runDetect(data: DetectWorkerData): Promise<void> {
  const browsers = await detectChromiumProfilesWithAsyncFs({
    platform: data.platform,
    overrideRoots: data.overrideRoots,
    onBrowserProgress: (browserId, displayName, index, total) => {
      parentPort?.postMessage({
        type: "progress",
        browserId,
        displayName,
        index,
        total,
      });
    },
  });
  parentPort?.postMessage({ type: "detect_result", browsers });
}

async function runExtractProfile(data: ExtractProfileWorkerData): Promise<void> {
  const sourceTag = `import:${data.browserId}`;
  const out = {
    bookmarks: [] as ReturnType<typeof parseChromiumBookmarksJson>,
    history: [] as ReturnType<typeof parseChromiumHistoryDb>,
    cookies: [] as ReturnType<typeof parseChromiumCookiesDb>["cookies"],
    cookiesSkipped: 0,
    cookiesExpiredSkipped: 0,
    cookiesPartitionedSkipped: 0,
    cookiesKeyMissing: false,
    logins: [] as ReturnType<typeof parseChromiumLoginDataDb>["entries"],
    passwordsSkipped: 0,
    passwordsKeyMissing: false,
    v20BlockedCount: 0,
  };

  let macKeyFetched = false;
  let winKeyFetched = false;
  let cachedMacKey: Buffer | null = null;
  let cachedWinKey: Buffer | null = null;

  const ensureKey = async (
    copiedDbPath: string,
    table: "cookies" | "logins",
    column: "encrypted_value" | "password_value",
  ) => {
    if (!dbHasV10EncryptedValues(copiedDbPath, table, column)) return;
    if (data.platform === "win32") {
      if (!winKeyFetched) {
        winKeyFetched = true;
        cachedWinKey = await requestKeyFromParent("win");
      }
    } else {
      if (!macKeyFetched) {
        macKeyFetched = true;
        cachedMacKey = await requestKeyFromParent("mac");
      }
    }
  };

  const postProgress = (phase: string, processed: number, total: number, message: string) => {
    parentPort?.postMessage({ type: "progress", phase, processed, total, message });
  };

  try {
    if (data.includeBookmarks) {
      const bmSrc = path.join(data.profilePath, "Bookmarks");
      if (await pathExists(bmSrc)) {
        postProgress("reading", 0, 1, `正在读取 ${data.displayName} 书签…`);
        const bmCopy = path.join(data.stageDir, "Bookmarks");
        await fs.promises.copyFile(bmSrc, bmCopy);
        out.bookmarks = parseChromiumBookmarksJson(
          await fs.promises.readFile(bmCopy, "utf8"),
          sourceTag,
        );
      }
    }

    if (data.includeHistory) {
      const hisSrc = path.join(data.profilePath, "History");
      if (await pathExists(hisSrc)) {
        postProgress("reading", 0, 1, `正在复制并读取 ${data.displayName} 历史记录…`);
        const hisCopy = path.join(data.stageDir, "History");
        await copySqliteWithSidecarsAsync(hisSrc, hisCopy);
        out.history = parseChromiumHistoryDb(hisCopy, sourceTag, data.historyLimit);
      }
    }

    if (data.includeCookies) {
      const cookieSrc = await resolveCookiesPath(data.profilePath);
      if (cookieSrc) {
        postProgress("reading", 0, 1, `正在复制 ${data.displayName} Cookies 数据库…`);
        const cookieCopy = path.join(data.stageDir, "Cookies");
        await copySqliteWithSidecarsAsync(cookieSrc, cookieCopy);
        await ensureKey(cookieCopy, "cookies", "encrypted_value");
        const parsedCookies = parseChromiumCookiesDb(cookieCopy, {
          platform: data.platform,
          domainFilter: data.domainFilter,
          getMacKey: () => cachedMacKey,
          getWindowsMasterKey: () => cachedWinKey,
          onProgress: (processed, total) => {
            postProgress(
              "reading",
              processed,
              total,
              `正在解密 ${data.displayName} Cookies (${processed}/${total})…`,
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
    }

    if (data.includePasswords) {
      const loginSrc = path.join(data.profilePath, "Login Data");
      if (await pathExists(loginSrc)) {
        postProgress("reading", 0, 1, `正在复制 ${data.displayName} 登录凭据数据库…`);
        const loginCopy = path.join(data.stageDir, "Login Data");
        await copySqliteWithSidecarsAsync(loginSrc, loginCopy);
        await ensureKey(loginCopy, "logins", "password_value");
        const parsedLogins = parseChromiumLoginDataDb(loginCopy, {
          platform: data.platform,
          domainFilter: data.domainFilter,
          getMacKey: () => cachedMacKey,
          getWindowsMasterKey: () => cachedWinKey,
          onProgress: (processed, total) => {
            postProgress(
              "reading",
              processed,
              total,
              `正在解密 ${data.displayName} 密码 (${processed}/${total})…`,
            );
          },
        });
        out.logins = parsedLogins.entries;
        out.passwordsSkipped = parsedLogins.skipped;
        out.passwordsKeyMissing = parsedLogins.keyMissing;
        out.v20BlockedCount += parsedLogins.v20BlockedCount;
      }
    }

    parentPort?.postMessage({ type: "extract_result", data: out });
  } finally {
    try {
      await fs.promises.rm(data.stageDir, { recursive: true, force: true });
    } catch {
      // parent also cleans up in finally
    }
  }
}

if (!isMainThread && parentPort && workerData) {
  parentPort.on("message", (msg: Record<string, unknown>) => {
    if (msg.type === "key_response") {
      const reqId = Number(msg.reqId ?? 0);
      const resolve = pendingKeyRequests.get(reqId);
      if (resolve) {
        pendingKeyRequests.delete(reqId);
        const hex = typeof msg.keyHex === "string" && msg.keyHex ? msg.keyHex : null;
        resolve(hex ? Buffer.from(hex, "hex") : null);
      }
    }
  });

  const input = workerData as WorkerInput;
  const task =
    input.kind === "detect" ? runDetect(input) : runExtractProfile(input);
  void task
    .catch((err) => {
      parentPort?.postMessage({
        type: "error",
        error: err instanceof Error ? err.message : String(err),
      });
    })
    .finally(() => {
      parentPort?.close();
    });
}
