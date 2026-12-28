import fs from "node:fs";
import path from "node:path";
import {
  WEBKIT_EPOCH_OFFSET_US,
  getChromiumBrowserDescriptors,
  type ChromiumBrowserDescriptor,
  type ChromiumBrowserId,
  type DetectedChromiumBrowser,
  type DetectedChromiumProfile,
  type DetectedProfileDataAvailability,
} from "./importer-types.js";

export function readEnvTestOverrides(env: NodeJS.ProcessEnv = process.env): {
  roots: Partial<Record<ChromiumBrowserId, string>> | null;
  keychain: Partial<Record<ChromiumBrowserId, string>> | null;
} {
  const rawRoots = env.GS_BROWSER_IMPORT_TEST_ROOTS?.trim();
  if (!rawRoots) return { roots: null, keychain: null };
  try {
    const roots = JSON.parse(rawRoots) as Partial<Record<ChromiumBrowserId, string>>;
    let keychain: Partial<Record<ChromiumBrowserId, string>> | null = null;
    const rawKc = env.GS_BROWSER_IMPORT_TEST_KEYCHAIN_JSON?.trim();
    if (rawKc) {
      keychain = JSON.parse(rawKc) as Partial<Record<ChromiumBrowserId, string>>;
    }
    return { roots, keychain };
  } catch {
    return { roots: null, keychain: null };
  }
}

export function resolveBrowserRoot(
  desc: ChromiumBrowserDescriptor,
  platform: NodeJS.Platform,
  overrideRoots?: Partial<Record<ChromiumBrowserId, string>>,
): string | null {
  const explicit = overrideRoots?.[desc.id];
  if (explicit) {
    return fs.existsSync(explicit) ? explicit : null;
  }
  const candidates =
    platform === "darwin"
      ? desc.rootsByPlatform.darwin
      : platform === "win32"
        ? desc.rootsByPlatform.win32
        : desc.rootsByPlatform.linux;
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function resolveCookiesPath(profileDir: string): string | null {
  const nested = path.join(profileDir, "Network", "Cookies");
  if (fs.existsSync(nested)) return nested;
  const legacy = path.join(profileDir, "Cookies");
  if (fs.existsSync(legacy)) return legacy;
  return null;
}

export function normalizeDomainFilters(raw?: string[]): string[] {
  if (!raw || raw.length === 0) return [];
  return raw
    .map((d) => d.trim().toLowerCase().replace(/^\./, ""))
    .filter(Boolean);
}

export function hostMatchesFilters(hostOrUrl: string, filters: string[]): boolean {
  if (filters.length === 0) return true;
  let host = hostOrUrl.toLowerCase().replace(/^\./, "");
  try {
    if (hostOrUrl.includes("://")) {
      host = new URL(hostOrUrl).hostname.toLowerCase();
    }
  } catch {
    // keep raw string
  }
  return filters.some((f) => host === f || host.endsWith(`.${f}`));
}

export function webkitTimestampToUnixMs(raw: unknown): number {
  try {
    const val = typeof raw === "bigint" ? raw : BigInt(Math.trunc(Number(raw ?? 0)));
    if (val <= WEBKIT_EPOCH_OFFSET_US) return Date.now();
    return Number((val - WEBKIT_EPOCH_OFFSET_US) / 1000n);
  } catch {
    return Date.now();
  }
}

export function webkitTimestampToUnixSec(raw: unknown): number | undefined {
  try {
    const val = typeof raw === "bigint" ? raw : BigInt(Math.trunc(Number(raw ?? 0)));
    if (val <= WEBKIT_EPOCH_OFFSET_US) return undefined;
    const sec = Number((val - WEBKIT_EPOCH_OFFSET_US) / 1_000_000n);
    return Number.isFinite(sec) && sec > 0 ? sec : undefined;
  } catch {
    return undefined;
  }
}

export function mapChromiumSameSite(raw: unknown): "Strict" | "Lax" | "None" | undefined {
  const num = Number(raw);
  if (num === 0) return "None";
  if (num === 1) return "Lax";
  if (num === 2) return "Strict";
  return undefined;
}

export function copySqliteWithSidecars(srcPath: string, destPath: string): void {
  fs.copyFileSync(srcPath, destPath);
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    const srcSidecar = `${srcPath}${suffix}`;
    if (fs.existsSync(srcSidecar)) {
      fs.copyFileSync(srcSidecar, `${destPath}${suffix}`);
    }
  }
}

export function listProfilesInRoot(
  desc: ChromiumBrowserDescriptor,
  rootPath: string,
): DetectedChromiumProfile[] {
  const infoCache: Record<string, { name?: string; gaia_name?: string }> = {};
  const localStatePath = path.join(rootPath, "Local State");
  if (fs.existsSync(localStatePath)) {
    try {
      const ls = JSON.parse(fs.readFileSync(localStatePath, "utf8")) as {
        profile?: { info_cache?: Record<string, { name?: string; gaia_name?: string }> };
      };
      if (ls.profile?.info_cache && typeof ls.profile.info_cache === "object") {
        Object.assign(infoCache, ls.profile.info_cache);
      }
    } catch {
      // ignore invalid Local State JSON
    }
  }

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(rootPath, { withFileTypes: true });
  } catch {
    return [];
  }

  const profileNames = new Set<string>();
  for (const key of Object.keys(infoCache)) {
    if (fs.existsSync(path.join(rootPath, key))) {
      profileNames.add(key);
    }
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name === "Default" || /^Profile \d+$/i.test(entry.name)) {
      profileNames.add(entry.name);
    }
  }

  const profiles: DetectedChromiumProfile[] = [];
  for (const dirName of Array.from(profileNames).sort()) {
    const profilePath = path.join(rootPath, dirName);
    const available: DetectedProfileDataAvailability = {
      bookmarks: fs.existsSync(path.join(profilePath, "Bookmarks")),
      history: fs.existsSync(path.join(profilePath, "History")),
      cookies: resolveCookiesPath(profilePath) !== null,
      passwords: fs.existsSync(path.join(profilePath, "Login Data")),
    };
    const meta = infoCache[dirName];
    const displayName =
      (typeof meta?.name === "string" && meta.name.trim()) ||
      (typeof meta?.gaia_name === "string" && meta.gaia_name.trim()) ||
      dirName;
    profiles.push({
      browserId: desc.id,
      browserName: desc.displayName,
      profileDirName: dirName,
      displayName,
      profilePath,
      available,
    });
  }
  return profiles;
}

export async function pathExistsAsync(p: string): Promise<boolean> {
  try {
    await fs.promises.access(p);
    return true;
  } catch {
    return false;
  }
}

export async function resolveBrowserRootAsync(
  desc: ChromiumBrowserDescriptor,
  platform: NodeJS.Platform,
  overrideRoots?: Partial<Record<ChromiumBrowserId, string>>,
): Promise<string | null> {
  const explicit = overrideRoots?.[desc.id];
  if (explicit) {
    return (await pathExistsAsync(explicit)) ? explicit : null;
  }
  const candidates =
    platform === "darwin"
      ? desc.rootsByPlatform.darwin
      : platform === "win32"
        ? desc.rootsByPlatform.win32
        : desc.rootsByPlatform.linux;
  for (const candidate of candidates) {
    if (await pathExistsAsync(candidate)) {
      return candidate;
    }
  }
  return null;
}

export async function resolveCookiesPathAsync(profileDir: string): Promise<string | null> {
  const nested = path.join(profileDir, "Network", "Cookies");
  if (await pathExistsAsync(nested)) return nested;
  const legacy = path.join(profileDir, "Cookies");
  if (await pathExistsAsync(legacy)) return legacy;
  return null;
}

export async function copySqliteWithSidecarsAsync(
  srcPath: string,
  destPath: string,
): Promise<void> {
  await fs.promises.copyFile(srcPath, destPath);
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    const srcSidecar = `${srcPath}${suffix}`;
    if (await pathExistsAsync(srcSidecar)) {
      await fs.promises.copyFile(srcSidecar, `${destPath}${suffix}`);
    }
  }
}

export async function listProfilesInRootAsync(
  desc: ChromiumBrowserDescriptor,
  rootPath: string,
): Promise<DetectedChromiumProfile[]> {
  const infoCache: Record<string, { name?: string; gaia_name?: string }> = {};
  const localStatePath = path.join(rootPath, "Local State");
  if (await pathExistsAsync(localStatePath)) {
    try {
      const ls = JSON.parse(await fs.promises.readFile(localStatePath, "utf8")) as {
        profile?: { info_cache?: Record<string, { name?: string; gaia_name?: string }> };
      };
      if (ls.profile?.info_cache && typeof ls.profile.info_cache === "object") {
        Object.assign(infoCache, ls.profile.info_cache);
      }
    } catch {
      // ignore invalid Local State JSON
    }
  }

  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(rootPath, { withFileTypes: true });
  } catch {
    return [];
  }

  const profileNames = new Set<string>();
  for (const key of Object.keys(infoCache)) {
    if (await pathExistsAsync(path.join(rootPath, key))) {
      profileNames.add(key);
    }
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name === "Default" || /^Profile \d+$/i.test(entry.name)) {
      profileNames.add(entry.name);
    }
  }

  const profiles: DetectedChromiumProfile[] = [];
  for (const dirName of Array.from(profileNames).sort()) {
    const profilePath = path.join(rootPath, dirName);
    const [bookmarks, history, cookiesPath, passwords] = await Promise.all([
      pathExistsAsync(path.join(profilePath, "Bookmarks")),
      pathExistsAsync(path.join(profilePath, "History")),
      resolveCookiesPathAsync(profilePath),
      pathExistsAsync(path.join(profilePath, "Login Data")),
    ]);
    const meta = infoCache[dirName];
    const displayName =
      (typeof meta?.name === "string" && meta.name.trim()) ||
      (typeof meta?.gaia_name === "string" && meta.gaia_name.trim()) ||
      dirName;
    profiles.push({
      browserId: desc.id,
      browserName: desc.displayName,
      profileDirName: dirName,
      displayName,
      profilePath,
      available: {
        bookmarks,
        history,
        cookies: cookiesPath !== null,
        passwords,
      },
    });
  }
  return profiles;
}

export async function detectChromiumProfilesWithAsyncFs(opts: {
  platform: NodeJS.Platform;
  overrideRoots?: Partial<Record<ChromiumBrowserId, string>>;
  signal?: AbortSignal;
  onBrowserProgress?: (
    browserId: ChromiumBrowserId,
    displayName: string,
    index: number,
    total: number,
  ) => void;
}): Promise<DetectedChromiumBrowser[]> {
  const descriptors = getChromiumBrowserDescriptors();
  const out: DetectedChromiumBrowser[] = [];
  for (let i = 0; i < descriptors.length; i += 1) {
    if (opts.signal?.aborted) break;
    const desc = descriptors[i]!;
    opts.onBrowserProgress?.(desc.id, desc.displayName, i, descriptors.length);
    const rootPath = await resolveBrowserRootAsync(desc, opts.platform, opts.overrideRoots);
    if (!rootPath) {
      out.push({
        browserId: desc.id,
        displayName: desc.displayName,
        installed: false,
        rootPath: null,
        profiles: [],
      });
      continue;
    }
    const profiles = await listProfilesInRootAsync(desc, rootPath);
    out.push({
      browserId: desc.id,
      displayName: desc.displayName,
      installed: true,
      rootPath,
      profiles,
    });
  }
  return out;
}
