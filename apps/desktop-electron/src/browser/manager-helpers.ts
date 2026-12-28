import {
  CHROMIUM_ERR_ABORTED,
  type BrowserCookieInput,
  type BrowserTabDescriptor,
  type ManagedTab,
} from "./manager-types.js";

export function isChromiumErrorPageUrl(rawUrl: string): boolean {
  return /^chrome-error:\/\//i.test(rawUrl.trim());
}

export function isAbortedNavigationError(err: unknown): boolean {
  if (!err || typeof err !== "object") {
    return typeof err === "string" && /\bERR_ABORTED\b|\(-3\)/i.test(err);
  }
  const e = err as { errno?: unknown; code?: unknown; message?: unknown };
  if (e.errno === CHROMIUM_ERR_ABORTED) return true;
  if (typeof e.code === "string" && e.code.toUpperCase() === "ERR_ABORTED") return true;
  if (typeof e.message === "string" && /\bERR_ABORTED\b|\(-3\)/i.test(e.message)) return true;
  return false;
}

export function shouldReportDidFailLoad(params: {
  errorCode: number;
  errorDescription?: string;
  validatedURL?: string;
  isMainFrame?: boolean;
  currentUrl?: string;
  pendingUrl?: string;
}): boolean {
  if (params.isMainFrame === false) return false;
  if (params.errorCode === CHROMIUM_ERR_ABORTED) return false;
  if (
    typeof params.errorDescription === "string" &&
    /\bERR_ABORTED\b/i.test(params.errorDescription)
  ) {
    return false;
  }
  const failedUrl = (params.validatedURL ?? "").trim();
  if (!failedUrl || failedUrl === "about:blank") return false;
  const currentUrl = (params.currentUrl ?? "").trim();
  const pendingUrl = (params.pendingUrl ?? "").trim();
  const matchesCurrent = !currentUrl || currentUrl === "about:blank" || currentUrl === failedUrl;
  const matchesPending = Boolean(pendingUrl && pendingUrl === failedUrl);
  if (!matchesCurrent && !matchesPending) {
    return false;
  }
  return true;
}

export function stripElectronUserAgent(rawUa: string): string {
  return rawUa
    .replace(/\s*Electron\/[^\s]+/gi, "")
    .replace(/\s*GameStudio\/[^\s]+/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function normalizeNavigateUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "about:blank";
  if (/^(https?:|about:|data:|file:)/i.test(trimmed)) return trimmed;
  if (/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(\/|$)/i.test(trimmed)) {
    return `http://${trimmed}`;
  }
  return `https://${trimmed}`;
}

export function tryParseHttpOrigin(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.origin;
    }
    return null;
  } catch {
    return null;
  }
}

export function formatCdpRemoteObject(arg: Record<string, unknown>): string {
  if (arg.value !== undefined) {
    return typeof arg.value === "string" ? arg.value : JSON.stringify(arg.value);
  }
  if (typeof arg.description === "string") return arg.description;
  if (typeof arg.unserializableValue === "string") return arg.unserializableValue;
  return String(arg.type ?? "unknown");
}

export function toElectronSameSite(
  raw?: "Strict" | "Lax" | "None",
): "strict" | "lax" | "no_restriction" | undefined {
  if (raw === "Strict") return "strict";
  if (raw === "Lax") return "lax";
  if (raw === "None") return "no_restriction";
  return undefined;
}

export function fromElectronSameSite(
  raw: unknown,
): "Strict" | "Lax" | "None" | undefined {
  if (raw === "strict" || raw === "Strict") return "Strict";
  if (raw === "lax" || raw === "Lax") return "Lax";
  if (raw === "no_restriction" || raw === "None") return "None";
  return undefined;
}

export function isLocalOrIpHost(host: string): boolean {
  const clean = host.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!clean) return false;
  if (clean === "localhost" || clean.endsWith(".localhost")) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(clean)) return true;
  if (clean.includes(":")) return true; // IPv6
  return false;
}

export function buildNormalizedCookieDetails(
  cookie: BrowserCookieInput,
): Record<string, unknown> | null {
  const name = (cookie.name ?? "").trim();
  if (!name) return null;
  const isHostPrefix = name.startsWith("__Host-");
  const isSecurePrefix = name.startsWith("__Secure-");
  const effectiveSecure = isHostPrefix || isSecurePrefix ? true : Boolean(cookie.secure);
  const effectivePath = isHostPrefix
    ? "/"
    : cookie.path && cookie.path.startsWith("/")
      ? cookie.path
      : "/";

  const rawDomain = (cookie.domain ?? "").trim();
  let url = cookie.url && /^https?:\/\//i.test(cookie.url) ? cookie.url : "";
  if (!url) {
    if (!rawDomain) return null;
    const host = rawDomain.replace(/^\./, "");
    if (!host) return null;
    const scheme = effectiveSecure ? "https" : "http";
    url = `${scheme}://${host}${effectivePath}`;
  } else if (effectiveSecure && /^http:\/\//i.test(url)) {
    url = url.replace(/^http:\/\//i, "https://");
  }

  let effectiveHost = "";
  try {
    effectiveHost = new URL(url).hostname;
  } catch {
    return null;
  }
  const hasLeadingDot = rawDomain.startsWith(".");
  const omitDomain =
    isHostPrefix ||
    cookie.hostOnly === true ||
    !rawDomain ||
    (!hasLeadingDot && isLocalOrIpHost(rawDomain)) ||
    isLocalOrIpHost(effectiveHost);

  let sameSite = toElectronSameSite(cookie.sameSite);
  if (sameSite === "no_restriction" && !effectiveSecure) {
    sameSite = undefined;
  }

  const details: Record<string, unknown> = {
    url,
    name,
    value: cookie.value ?? "",
    path: effectivePath,
    ...(omitDomain ? {} : { domain: rawDomain }),
    ...(typeof cookie.expires === "number" && Number.isFinite(cookie.expires) && cookie.expires > 0
      ? { expirationDate: cookie.expires }
      : {}),
    ...(typeof cookie.httpOnly === "boolean" ? { httpOnly: cookie.httpOnly } : {}),
    ...(cookie.secure !== undefined || isHostPrefix || isSecurePrefix
      ? { secure: effectiveSecure }
      : {}),
    ...(sameSite ? { sameSite } : {}),
  };
  return details;
}

export function hasExplicitPopupFeatures(features?: string): boolean {
  if (!features || !features.trim()) return false;
  return /(^|,|\s)(width|height|left|top|popup)(\s*=|\s*,|\s*$)/i.test(features);
}

export function parsePopupSize(features?: string): { width: number; height: number } {
  const raw = features ?? "";
  const wMatch = /\bwidth\s*=\s*(\d+)/i.exec(raw);
  const hMatch = /\bheight\s*=\s*(\d+)/i.exec(raw);
  const width = wMatch ? Math.max(360, Math.min(1200, Number(wMatch[1]))) : 520;
  const height = hMatch ? Math.max(400, Math.min(900, Number(hMatch[1]))) : 640;
  return { width, height };
}

export function serializeTab(tab: ManagedTab): BrowserTabDescriptor {
  return {
    id: tab.id,
    spaceId: tab.spaceId,
    browserContextId: tab.browserContextId,
    title: tab.title,
    url: tab.url,
    loading: tab.loading,
    canGoBack: tab.canGoBack,
    canGoForward: tab.canGoForward,
    readOnly: tab.readOnly,
  };
}
