import type { HealthzStatus } from "./api";
import { isCapacitorRuntime, isDesktopRuntime } from "./runtime";

declare const __GS_WEB_BUILD_ID__: string | undefined;
declare const __GS_APP_VERSION__: string | undefined;

export const SW_CACHE_VERSION_PLACEHOLDER = "__GS_SW_CACHE_VERSION__";
export const SW_CACHE_PREFIX = "gamestudio-shell-";
export const GS_WEB_UPDATE_READY_EVENT = "gs:web-update-ready";
export const QA_SUPPRESS_UPDATE_TOAST_KEY = "gamestudio_qa_suppress_update_toast";

export function isQaUpdateToastSuppressed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(QA_SUPPRESS_UPDATE_TOAST_KEY) === "1";
  } catch {
    return false;
  }
}

export interface FrontendFreshnessState {
  /** Current browser tab is executing an older JS/CSS bundle than server's webBuildId */
  clientBundleStale: boolean;
  /** Server process has not been restarted after backend code changes or pending DB migrations */
  serverRestartRecommended: boolean;
  /** Server's boot-time webBuildId differs from the latest dist/build-meta.json on disk */
  serverWebBuildMismatch: boolean;
  /** Unbuilt server source files are newer than compiled dist (needs rebuild before restart) */
  serverSourceAhead: boolean;
  /** Compiled server dist changed on disk since current process started (ready to restart) */
  serverDistStale: boolean;
  /** Unbuilt web source files are newer than dist/build-meta.json (needs rebuild first) */
  webSourceAhead: boolean;
  /** Newly built web dist differs from server boot-time buildId */
  webDistChanged: boolean;
  /** True when repo source is ahead of compiled dist and needs a build before restart */
  needsRebuild: boolean;
  /** True when any frontend or backend drift exists */
  hasAnyDrift: boolean;
  clientBuildId: string | null;
  latestWebBuildId: string | null;
}

export function stampServiceWorkerSource(source: string, buildId: string): string {
  const safeId = buildId.trim();
  if (!safeId) {
    return source;
  }
  return source.split(SW_CACHE_VERSION_PLACEHOLDER).join(safeId);
}

export function getClientWebBuildId(): string | null {
  if (typeof window !== "undefined") {
    const override = (window as unknown as { __GS_WEB_BUILD_ID__?: unknown }).__GS_WEB_BUILD_ID__;
    if (typeof override === "string" && override.trim()) {
      return override.trim();
    }
  }
  if (typeof __GS_WEB_BUILD_ID__ === "string" && __GS_WEB_BUILD_ID__.trim()) {
    return __GS_WEB_BUILD_ID__.trim();
  }
  return null;
}

export function getClientAppVersion(): string | null {
  if (typeof window !== "undefined") {
    const override = (window as unknown as { __GS_APP_VERSION__?: unknown }).__GS_APP_VERSION__;
    if (typeof override === "string" && override.trim()) {
      return override.trim();
    }
  }
  if (typeof __GS_APP_VERSION__ === "string" && __GS_APP_VERSION__.trim()) {
    return __GS_APP_VERSION__.trim();
  }
  return null;
}

export function evaluateFrontendFreshness(input: {
  clientBuildId: string | null;
  healthz: HealthzStatus | null;
}): FrontendFreshnessState {
  const clientBuildId = input.clientBuildId?.trim() || null;
  const latestWebBuildId = input.healthz?.webBuildId?.trim() || null;
  const clientBundleStale = Boolean(
    clientBuildId && latestWebBuildId && clientBuildId !== latestWebBuildId,
  );
  const serverSourceAhead = Boolean(input.healthz?.serverSourceAhead);
  const serverDistStale = Boolean(input.healthz?.serverDistStale);
  const webSourceAhead = Boolean(input.healthz?.webSourceAhead);
  const webDistChanged = Boolean(
    input.healthz?.webDistChanged ??
      (input.healthz?.loadedWebBuildId &&
        latestWebBuildId &&
        input.healthz.loadedWebBuildId !== latestWebBuildId),
  );
  const needsRebuild = serverSourceAhead || webSourceAhead;
  const serverRestartRecommended = Boolean(
    input.healthz &&
      (input.healthz.serverCodeStale || input.healthz.pendingMigrationsCount > 0),
  );
  const serverWebBuildMismatch = Boolean(input.healthz?.buildMismatch);

  return {
    clientBundleStale,
    serverRestartRecommended,
    serverWebBuildMismatch,
    serverSourceAhead,
    serverDistStale,
    webSourceAhead,
    webDistChanged,
    needsRebuild,
    hasAnyDrift: clientBundleStale || serverRestartRecommended || serverWebBuildMismatch,
    clientBuildId,
    latestWebBuildId,
  };
}

export async function purgeCachesAndReloadLatestWeb(deps?: {
  cachesApi?: CacheStorage | null;
  serviceWorker?: ServiceWorkerContainer | null;
  reload?: () => void;
}): Promise<void> {
  const cachesApi =
    deps && "cachesApi" in deps
      ? deps.cachesApi
      : typeof caches !== "undefined"
        ? caches
        : null;
  const serviceWorker =
    deps && "serviceWorker" in deps
      ? deps.serviceWorker
      : typeof navigator !== "undefined" && "serviceWorker" in navigator
        ? navigator.serviceWorker
        : null;
  const reload =
    deps?.reload ??
    (() => {
      if (typeof window !== "undefined") {
        window.location.reload();
      }
    });

  if (cachesApi) {
    try {
      const keys = await cachesApi.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(SW_CACHE_PREFIX))
          .map((key) => cachesApi.delete(key)),
      );
    } catch {
      // Ignore storage errors in restricted WebViews
    }
  }

  if (serviceWorker && typeof serviceWorker.getRegistrations === "function") {
    try {
      const regs = await serviceWorker.getRegistrations();
      await Promise.all(
        regs.map(async (reg) => {
          try {
            reg.waiting?.postMessage({ type: "SKIP_WAITING" });
          } catch {
            // ignore
          }
          try {
            await reg.update();
          } catch {
            // ignore
          }
        }),
      );
    } catch {
      // ignore
    }
  }

  reload();
}

export function registerStudioServiceWorker(): void {
  const clientBuildId = getClientWebBuildId();
  if (typeof document !== "undefined" && clientBuildId) {
    document.documentElement.dataset.webBuildId = clientBuildId;
  }

  if (
    typeof window === "undefined" ||
    typeof navigator === "undefined" ||
    !("serviceWorker" in navigator)
  ) {
    return;
  }

  // 原生壳（Electron / Windows WebView2 / macOS WKWebView / Capacitor）加载自带离线资源包，禁止注册 SW 以免升级后命中旧缓存
  if (isDesktopRuntime() || isCapacitorRuntime()) {
    const cleanupNativeSw = () => {
      if (typeof navigator.serviceWorker.getRegistrations === "function") {
        void navigator.serviceWorker
          .getRegistrations()
          .then((regs) => Promise.all(regs.map((reg) => reg.unregister().catch(() => false))))
          .catch(() => undefined);
      }
      if (typeof caches !== "undefined") {
        void caches
          .keys()
          .then((keys) =>
            Promise.all(
              keys
                .filter((key) => key.startsWith(SW_CACHE_PREFIX))
                .map((key) => caches.delete(key)),
            ),
          )
          .catch(() => undefined);
      }
    };
    if (document.readyState === "complete") {
      cleanupNativeSw();
    } else {
      window.addEventListener("load", cleanupNativeSw, { once: true });
    }
    return;
  }

  if (!import.meta.env.PROD) {
    return;
  }

  navigator.serviceWorker.addEventListener("message", (event) => {
    const data = event.data as { type?: unknown; buildId?: unknown } | null;
    if (
      data &&
      data.type === "GS_SW_ACTIVATED" &&
      typeof data.buildId === "string" &&
      data.buildId.trim() &&
      (!clientBuildId || data.buildId.trim() !== clientBuildId)
    ) {
      window.dispatchEvent(
        new CustomEvent(GS_WEB_UPDATE_READY_EVENT, {
          detail: { buildId: data.buildId.trim() },
        }),
      );
    }
  });

  window.addEventListener("load", () => {
    void navigator.serviceWorker
      .register("/sw.js", { updateViaCache: "none" })
      .then((registration) => {
        void registration.update().catch(() => undefined);

        let lastUpdateAt = Date.now();
        const triggerUpdate = () => {
          const now = Date.now();
          if (now - lastUpdateAt < 15_000) return;
          lastUpdateAt = now;
          void registration.update().catch(() => undefined);
        };

        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "visible") {
            triggerUpdate();
          }
        });
        window.addEventListener("focus", triggerUpdate);
      })
      .catch(() => undefined);
  });
}
