import {
  buildNormalizedCookieDetails,
  fromElectronSameSite,
  isAbortedNavigationError,
  tryParseHttpOrigin,
} from "./manager-helpers.js";
import type {
  BrowserCookieInput,
  BrowserCookieRecord,
  BrowserSessionLike,
  BrowserWindowLike,
  ElectronBrowserRuntimeFactory,
  ManagedTab,
} from "./manager-types.js";

export async function getAllSessionCookies(
  sess: BrowserSessionLike,
): Promise<{ cookies: BrowserCookieRecord[] }> {
  const rawCookies = await sess.cookies.get({});
  const cookies: BrowserCookieRecord[] = rawCookies
    .filter((c) => typeof c.name === "string" && c.name.length > 0)
    .map((c) => {
      const sameSite = fromElectronSameSite(c.sameSite);
      const exp =
        typeof c.expirationDate === "number" && Number.isFinite(c.expirationDate)
          ? c.expirationDate
          : undefined;
      return {
        name: String(c.name),
        value: typeof c.value === "string" ? c.value : "",
        ...(typeof c.domain === "string" ? { domain: c.domain } : {}),
        path: typeof c.path === "string" && c.path ? c.path : "/",
        ...(exp !== undefined ? { expires: exp } : {}),
        ...(typeof c.httpOnly === "boolean" ? { httpOnly: c.httpOnly } : {}),
        ...(typeof c.secure === "boolean" ? { secure: c.secure } : {}),
        ...(sameSite ? { sameSite } : {}),
      };
    });
  return { cookies };
}

export async function clearAllSessionCookies(
  sess: BrowserSessionLike,
): Promise<{ ok: true }> {
  const existing = await sess.cookies.get({});
  for (const c of existing) {
    const name = typeof c.name === "string" ? c.name : "";
    const domain = typeof c.domain === "string" ? c.domain.replace(/^\./, "") : "";
    const cookiePath = typeof c.path === "string" && c.path ? c.path : "/";
    if (!name || !domain) continue;
    const scheme = c.secure ? "https" : "http";
    await sess.cookies.remove(`${scheme}://${domain}${cookiePath}`, name).catch(() => undefined);
  }
  await sess.cookies.flushStore().catch(() => undefined);
  return { ok: true };
}

export async function setSessionCookies(
  sess: BrowserSessionLike,
  cookies: ReadonlyArray<BrowserCookieInput>,
  opts?: {
    signal?: AbortSignal;
    onProgress?: (processed: number, total: number) => void;
  },
): Promise<{ imported: number; skipped: number; warnings: string[] }> {
  let imported = 0;
  let skipped = 0;
  let failedCount = 0;
  const warnings: string[] = [];
  const total = cookies.length;
  const CHUNK_SIZE = 25;
  const MAX_DETAIL_WARNINGS = 5;

  for (let offset = 0; offset < total; offset += CHUNK_SIZE) {
    if (opts?.signal?.aborted) {
      break;
    }
    const chunk = cookies.slice(offset, offset + CHUNK_SIZE);
    const settled = await Promise.allSettled(
      chunk.map(async (cookie) => {
        const details = buildNormalizedCookieDetails(cookie);
        if (!details) {
          return { status: "skipped" as const };
        }
        await sess.cookies.set(details);
        return { status: "imported" as const };
      }),
    );
    for (let i = 0; i < settled.length; i += 1) {
      const result = settled[i]!;
      if (result.status === "fulfilled") {
        if (result.value.status === "imported") imported += 1;
        else skipped += 1;
      } else {
        skipped += 1;
        failedCount += 1;
        if (warnings.length < MAX_DETAIL_WARNINGS) {
          const cookie = chunk[i]!;
          const msg = result.reason instanceof Error ? result.reason.message : String(result.reason);
          warnings.push(`Cookie '${cookie.name}' 导入失败: ${msg}`);
        }
      }
    }
    const processed = Math.min(total, offset + chunk.length);
    opts?.onProgress?.(processed, total);
  }
  if (failedCount > MAX_DETAIL_WARNINGS) {
    warnings.push(`另有 ${failedCount - MAX_DETAIL_WARNINGS} 条 Cookie 因校验或站点策略被跳过。`);
  }
  await sess.cookies.flushStore().catch(() => undefined);
  return { imported, skipped, warnings };
}

export function reloadUserTabsAfterCookieImport(tabs: Iterable<ManagedTab>): number {
  let reloaded = 0;
  for (const tab of tabs) {
    if (tab.spaceKind !== "user") continue;
    const wc = tab.view.webContents;
    if (wc.isDestroyed()) continue;
    const currentUrl = wc.getURL() || tab.url;
    if (!/^https?:\/\//i.test(currentUrl)) continue;
    try {
      wc.reload();
      reloaded += 1;
    } catch {
      // ignore reload failure on individual tab
    }
  }
  return reloaded;
}

export async function importOriginLocalStorageToSession(params: {
  input: { origin: string; items: Array<{ name: string; value: string }> };
  tabs: Iterable<ManagedTab>;
  ensureBrowserSession: () => BrowserSessionLike;
  ensureAiHostWindow: () => BrowserWindowLike;
  factory: ElectronBrowserRuntimeFactory;
}): Promise<{ ok: boolean }> {
  const origin = tryParseHttpOrigin(params.input.origin);
  if (!origin || params.input.items.length === 0) return { ok: false };
  const expr = `(() => {
    const pairs = ${JSON.stringify(params.input.items)};
    for (const item of pairs) {
      window.localStorage.setItem(item.name, item.value);
    }
    return pairs.length;
  })()`;

  for (const tab of params.tabs) {
    if (tab.browserContextId !== null) continue;
    if (tryParseHttpOrigin(tab.url) === origin) {
      await tab.view.webContents.executeJavaScript(expr, false);
      return { ok: true };
    }
  }

  // Create a short-lived parked view on the shared session to write origin localStorage.
  const sess = params.ensureBrowserSession();
  const hostWin = params.ensureAiHostWindow();
  const tempView = params.factory.createWebContentsView({
    session: sess,
    backgroundThrottling: false,
  });
  hostWin.contentView.addChildView(tempView);
  tempView.setBounds({ x: 0, y: 0, width: 640, height: 480 });
  try {
    try {
      await tempView.webContents.loadURL(origin);
    } catch (err) {
      if (!isAbortedNavigationError(err)) throw err;
    }
    await tempView.webContents.executeJavaScript(expr, false);
    return { ok: true };
  } finally {
    try {
      hostWin.contentView.removeChildView(tempView);
    } catch {
      // ignore
    }
    try {
      if (!tempView.webContents.isDestroyed()) {
        tempView.webContents.close();
      }
    } catch {
      // ignore
    }
  }
}
