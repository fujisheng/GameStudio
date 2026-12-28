import os from "node:os";
import path from "node:path";
import type { Worker } from "node:worker_threads";
import type { BrowserCookieInput } from "../browser-manager.js";
import type {
  ElectronImportExecuteArgs,
  ElectronImportExecuteResult,
  ElectronImportProgressPayload,
  ElectronImportTargetProfile,
} from "../contracts.js";
import type {
  PasswordVaultService,
  VaultBookmarkItem,
  VaultHistoryItem,
} from "../password-vault.js";

export type ChromiumBrowserId = "chrome" | "edge" | "arc";

export interface ChromiumBrowserDescriptor {
  id: ChromiumBrowserId;
  displayName: string;
  keychainService: string;
  keychainAccount: string;
  rootsByPlatform: {
    darwin: string[];
    win32: string[];
    linux: string[];
  };
}

export interface DetectedProfileDataAvailability {
  bookmarks: boolean;
  history: boolean;
  cookies: boolean;
  passwords: boolean;
}

export interface DetectedChromiumProfile {
  browserId: ChromiumBrowserId;
  browserName: string;
  profileDirName: string;
  displayName: string;
  profilePath: string;
  available: DetectedProfileDataAvailability;
}

export interface DetectedChromiumBrowser {
  browserId: ChromiumBrowserId;
  displayName: string;
  installed: boolean;
  rootPath: string | null;
  profiles: DetectedChromiumProfile[];
}

export interface ImportRequestOptions extends ElectronImportExecuteArgs {
  browserId: ChromiumBrowserId;
  profileDirName: string;
}

export type ImportExecutionResult = ElectronImportExecuteResult;

export interface FallbackFileImportResult {
  ok: boolean;
  bookmarksImported: number;
  bookmarksSkipped: number;
  passwordsImported: number;
  passwordsUpdated: number;
  passwordsSkipped: number;
  warnings: string[];
}

export interface BrowserImporterDeps {
  userDataDir: string;
  vault: PasswordVaultService;
  setCookies: (
    cookies: ReadonlyArray<BrowserCookieInput>,
    opts?: {
      signal?: AbortSignal;
      onProgress?: (processed: number, total: number) => void;
    },
  ) => Promise<{
    imported: number;
    skipped: number;
    warnings: string[];
  }>;
  onCookiesImported?: () => number | Promise<number>;
  onProgress?: (event: ElectronImportProgressPayload) => void;
  useWorker?: boolean;
  platform?: NodeJS.Platform;
  overrideRoots?: Partial<Record<ChromiumBrowserId, string>>;
  keychainProvider?: (
    desc: ChromiumBrowserDescriptor,
  ) => string | null | Promise<string | null>;
  windowsDpapiUnwrap?: (
    encryptedKey: Buffer,
  ) => Buffer | null | Promise<Buffer | null>;
  overrideWindowsMasterKey?: Buffer | null;
}

export interface ActiveImportJob {
  controller: AbortController;
  worker?: Worker;
  stageDirs: Set<string>;
}

export interface ExtractedProfileData {
  bookmarks: VaultBookmarkItem[];
  history: VaultHistoryItem[];
  cookies: BrowserCookieInput[];
  cookiesSkipped: number;
  cookiesExpiredSkipped: number;
  cookiesPartitionedSkipped: number;
  cookiesKeyMissing: boolean;
  logins: Array<{ origin: string; username: string; password: string }>;
  passwordsSkipped: number;
  passwordsKeyMissing: boolean;
  v20BlockedCount: number;
}

export const MAX_IMPORT_HISTORY_ROWS = 2000;
export const BOOKMARK_CHUNK_SIZE = 250;
export const HISTORY_CHUNK_SIZE = 250;
export const PASSWORD_CHUNK_SIZE = 50;

export const WEBKIT_EPOCH_OFFSET_US = 11_644_473_600_000_000n;

export function getChromiumBrowserDescriptors(
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir(),
): ChromiumBrowserDescriptor[] {
  const localAppData =
    env.LOCALAPPDATA?.trim() || path.join(homeDir, "AppData", "Local");
  return [
    {
      id: "chrome",
      displayName: "Google Chrome",
      keychainService: "Chrome Safe Storage",
      keychainAccount: "Chrome",
      rootsByPlatform: {
        darwin: [path.join(homeDir, "Library", "Application Support", "Google", "Chrome")],
        win32: [path.join(localAppData, "Google", "Chrome", "User Data")],
        linux: [path.join(homeDir, ".config", "google-chrome")],
      },
    },
    {
      id: "edge",
      displayName: "Microsoft Edge",
      keychainService: "Microsoft Edge Safe Storage",
      keychainAccount: "Microsoft Edge",
      rootsByPlatform: {
        darwin: [path.join(homeDir, "Library", "Application Support", "Microsoft Edge")],
        win32: [path.join(localAppData, "Microsoft", "Edge", "User Data")],
        linux: [path.join(homeDir, ".config", "microsoft-edge")],
      },
    },
    {
      id: "arc",
      displayName: "Arc",
      keychainService: "Arc Safe Storage",
      keychainAccount: "Arc",
      rootsByPlatform: {
        darwin: [path.join(homeDir, "Library", "Application Support", "Arc", "User Data")],
        win32: [
          path.join(
            localAppData,
            "Packages",
            "TheBrowserCompany.Arc_ttt1ap7aakyb4",
            "LocalCache",
            "Local",
            "Arc",
            "User Data",
          ),
          path.join(localAppData, "Arc", "User Data"),
        ],
        linux: [],
      },
    },
  ];
}

export function yieldEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

export function makeEmptyResult(
  jobId: string,
  primary: ElectronImportTargetProfile,
  cancelled: boolean,
): ElectronImportExecuteResult {
  return {
    ok: !cancelled,
    jobId,
    cancelled,
    browserId: primary.browserId,
    profileDirName: primary.profileDirName,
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
    reloadedTabs: 0,
    profileResults: [],
    warnings: [],
    needsFallback: false,
  };
}
