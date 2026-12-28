import type {
  ElectronImportPhase,
  ElectronImportProfileResult,
} from "../contracts.js";
import type { BrowserImporterDeps } from "./importer-types.js";
import {
  BOOKMARK_CHUNK_SIZE,
  HISTORY_CHUNK_SIZE,
  PASSWORD_CHUNK_SIZE,
  yieldEventLoop,
  type ChromiumBrowserDescriptor,
  type ExtractedProfileData,
} from "./importer-types.js";

/**
 * Persist extracted Chromium profile artifacts (bookmarks, history, cookies,
 * encrypted passwords) into PasswordVaultService and browser session in chunks.
 */
export async function persistExtractedProfileData(params: {
  deps: BrowserImporterDeps;
  desc: ChromiumBrowserDescriptor;
  extracted: ExtractedProfileData;
  profileResult: ElectronImportProfileResult;
  signal: AbortSignal;
  emitTargetProgress: (
    phase: ElectronImportPhase,
    subPct: number,
    processed: number,
    total: number,
    message: string,
  ) => void;
}): Promise<void> {
  const { deps, desc, extracted, profileResult, signal, emitTargetProgress } = params;

  profileResult.v20BlockedCount += extracted.v20BlockedCount;
  profileResult.cookiesSkipped += extracted.cookiesSkipped;
  profileResult.cookiesExpiredSkipped = extracted.cookiesExpiredSkipped;
  profileResult.cookiesPartitionedSkipped = extracted.cookiesPartitionedSkipped;
  profileResult.passwordsSkipped += extracted.passwordsSkipped;

  if (extracted.cookiesKeyMissing) {
    profileResult.warnings.push(
      `无法获取 ${desc.displayName} 钥匙串解密密钥，部分 Cookie 未导入。`,
    );
  }
  if (extracted.passwordsKeyMissing) {
    profileResult.warnings.push(
      `无法获取 ${desc.displayName} 钥匙串解密密钥，部分密码未导入。`,
    );
  }

  if (extracted.bookmarks.length > 0 && !signal.aborted) {
    const total = extracted.bookmarks.length;
    for (let i = 0; i < total; i += BOOKMARK_CHUNK_SIZE) {
      if (signal.aborted) break;
      const chunk = extracted.bookmarks.slice(i, i + BOOKMARK_CHUNK_SIZE);
      const res = deps.vault.upsertBookmarks(chunk);
      profileResult.bookmarksImported += res.imported;
      profileResult.bookmarksSkipped += res.skipped;
      const processed = Math.min(total, i + chunk.length);
      emitTargetProgress(
        "bookmarks",
        0.5 + (processed / total) * 0.1,
        processed,
        total,
        `正在导入 ${desc.displayName} 书签 (${processed}/${total})…`,
      );
      await yieldEventLoop();
    }
  }

  if (extracted.history.length > 0 && !signal.aborted) {
    const total = extracted.history.length;
    for (let i = 0; i < total; i += HISTORY_CHUNK_SIZE) {
      if (signal.aborted) break;
      const chunk = extracted.history.slice(i, i + HISTORY_CHUNK_SIZE);
      const res = deps.vault.upsertHistory(chunk);
      profileResult.historyImported += res.imported;
      profileResult.historySkipped += res.skipped;
      const processed = Math.min(total, i + chunk.length);
      emitTargetProgress(
        "history",
        0.6 + (processed / total) * 0.1,
        processed,
        total,
        `正在导入 ${desc.displayName} 历史记录 (${processed}/${total})…`,
      );
      await yieldEventLoop();
    }
  }

  if (extracted.cookies.length > 0 && !signal.aborted) {
    const total = extracted.cookies.length;
    emitTargetProgress(
      "cookies",
      0.7,
      0,
      total,
      `正在写入 ${desc.displayName} 登录态 Cookies (0/${total})…`,
    );
    const setRes = await deps.setCookies(extracted.cookies, {
      signal,
      onProgress: (processed, tot) => {
        emitTargetProgress(
          "cookies",
          0.7 + (tot > 0 ? (processed / tot) * 0.18 : 0.18),
          processed,
          tot,
          `正在写入 ${desc.displayName} 登录态 Cookies (${processed}/${tot})…`,
        );
      },
    });
    profileResult.cookiesImported += setRes.imported;
    profileResult.cookiesSkipped += setRes.skipped;
    profileResult.warnings.push(...setRes.warnings);
  }

  if (extracted.logins.length > 0 && !signal.aborted) {
    const sourceTag = `import:${desc.id}`;
    const total = extracted.logins.length;
    for (let i = 0; i < total; i += PASSWORD_CHUNK_SIZE) {
      if (signal.aborted) break;
      const chunk = extracted.logins
        .slice(i, i + PASSWORD_CHUNK_SIZE)
        .map((e) => ({ ...e, source: sourceTag }));
      const res = deps.vault.upsertCredentialsBatch(chunk);
      profileResult.passwordsImported += res.imported;
      profileResult.passwordsUpdated += res.updated;
      profileResult.passwordsSkipped += res.skipped;
      profileResult.warnings.push(...res.warnings);
      const processed = Math.min(total, i + chunk.length);
      emitTargetProgress(
        "passwords",
        0.88 + (processed / total) * 0.12,
        processed,
        total,
        `正在加密导入 ${desc.displayName} 已保存密码 (${processed}/${total})…`,
      );
      await yieldEventLoop();
    }
  }
}
