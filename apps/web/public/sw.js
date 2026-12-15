const BUILD_ID = "__GS_SW_CACHE_VERSION__";
const CACHE_NAME = `gamestudio-shell-${BUILD_ID}`;
const SHELL_URLS = ["/", "/index.html", "/manifest.webmanifest", "/icon.svg"];

function isBypassedPath(pathname) {
  return (
    pathname === "/api" ||
    pathname.startsWith("/api/") ||
    pathname === "/ws" ||
    pathname.startsWith("/ws/") ||
    pathname === "/sandbox" ||
    pathname.startsWith("/sandbox/") ||
    pathname === "/healthz" ||
    pathname.startsWith("/healthz/") ||
    pathname === "/build-meta.json" ||
    pathname === "/sw.js"
  );
}

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim())
      .then(() => self.clients.matchAll({ type: "window" }))
      .then((clients) => {
        for (const client of clients) {
          client.postMessage({ type: "GS_SW_ACTIVATED", buildId: BUILD_ID });
        }
      })
      .catch(() => undefined),
  );
});

self.addEventListener("message", (event) => {
  const type = event.data && typeof event.data === "object" ? event.data.type : null;
  if (type === "SKIP_WAITING") {
    self.skipWaiting();
  } else if (type === "CLEAR_ALL_CACHES") {
    event.waitUntil(
      caches
        .keys()
        .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
        .catch(() => undefined),
    );
  }
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") {
    return;
  }

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    return;
  }

  // Strictly bypass API, WebSocket, sandboxed artifacts, health, build-meta, and sw.js
  if (isBypassedPath(url.pathname)) {
    return;
  }

  // Network-first (no-store) for HTML navigations and unhashed shell files so UI/icon upgrades apply immediately
  if (request.mode === "navigate" || SHELL_URLS.includes(url.pathname)) {
    const cacheKey = request.mode === "navigate" ? "/" : request;
    event.respondWith(
      fetch(request, { cache: "no-store" })
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(cacheKey, copy))
              .catch(() => undefined);
          }
          return response;
        })
        .catch(() =>
          caches.match(cacheKey).then((cached) => cached ?? caches.match("/")),
        ),
    );
    return;
  }

  // Content-hashed Vite /assets/* bundles are immutable per build and purged on SW activate
  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) {
          return cached;
        }
        return fetch(request).then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(request, copy))
              .catch(() => undefined);
          }
          return response;
        });
      }),
    );
  }
});
