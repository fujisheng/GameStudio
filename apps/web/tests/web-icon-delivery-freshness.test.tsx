import fs from "node:fs";
import path from "node:path";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import {
  evaluateFrontendFreshness,
  purgeCachesAndReloadLatestWeb,
  stampServiceWorkerSource,
} from "../src/lib/web-build";

const WEB_ROOT = path.resolve(__dirname, "..");

function createFreshnessMockFetch(healthz: Record<string, unknown>) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const pathname = new URL(url, "http://127.0.0.1:3900").pathname;

    const json = (payload: unknown, status = 200) =>
      new Response(JSON.stringify(payload), {
        status,
        headers: { "Content-Type": "application/json" },
      });

    if (pathname === "/healthz") {
      return json(healthz);
    }
    if (pathname === "/api/auth/me") {
      return json({
        user: {
          id: "u-admin",
          username: "admin",
          displayName: "制作人",
          role: "producer",
          permissions: ["governance_manage", "project_manage", "task_manage"],
          mustChangePassword: false,
        },
        producerMemberId: "mem-producer",
      });
    }
    if (pathname === "/api/projects") {
      return json({
        projects: [
          {
            id: "proj-1",
            name: "GameStudio",
            slug: "gamestudio",
            description: "Self-hosted AI workbench",
            engineType: "web",
            repoPath: "/Volumes/FData/GameStudio",
            status: "active",
            createdAt: Date.now(),
            updatedAt: Date.now(),
          },
        ],
      });
    }
    if (pathname === "/api/runtime/status") {
      return json({
        mode: "acp",
        orcaInstalled: true,
        orcaRunning: true,
        providers: [],
        runnersOnline: 0,
      });
    }
    if (pathname === "/api/dispatch/overview") {
      return json({
        projects: [],
        pendingDecisions: [],
      });
    }
    if (pathname === "/api/subscription-usage/summary") {
      return json({
        overallBand: "unknown",
        overallLabel: "未知",
        providers: [],
        updatedAt: Date.now(),
      });
    }
    if (pathname === "/api/lan/pairings/pending") {
      return json({ pairings: [] });
    }
    if (pathname === "/api/inbox") {
      return json({ blockers: [], gates: [] });
    }
    if (pathname === "/api/runners") {
      return json({ runners: [] });
    }
    if (pathname === "/api/skills") {
      return json({ skills: [] });
    }
    if (pathname === "/api/roles") {
      return json({ roles: [] });
    }
    if (pathname === "/api/members") {
      return json({ members: [] });
    }
    if (pathname === "/api/workflows") {
      return json({ workflows: [] });
    }
    if (pathname === "/api/chats") {
      return json({ chats: [] });
    }
    if (pathname === "/api/discussions") {
      return json({ discussions: [] });
    }
    if (pathname === "/api/users") {
      return json({ users: [] });
    }
    if (pathname === "/api/blueprints") {
      return json({ blueprints: [] });
    }
    if (pathname.includes("/dispatch/thread")) {
      return json({
        thread: { id: "th-1", projectId: "proj-1", status: "idle" },
        messages: [],
        hasMore: false,
      });
    }
    if (pathname.includes("/tasks")) {
      return json({ tasks: [] });
    }
    return json({});
  });
}

describe("Web Icon Upgrade Delivery & Cache Freshness (tkt-f9a87e6d)", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    delete (window as unknown as Record<string, unknown>).__GS_WEB_BUILD_ID__;
    window.localStorage.clear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete (window as unknown as Record<string, unknown>).__GS_WEB_BUILD_ID__;
    vi.restoreAllMocks();
  });

  it("1. uses a build-stamped SW cache key, bypasses build-meta/sw.js, and uses network-first no-store for shell files", () => {
    const swSource = fs.readFileSync(path.join(WEB_ROOT, "public/sw.js"), "utf8");

    expect(swSource).toContain("__GS_SW_CACHE_VERSION__");
    expect(swSource).not.toContain('const CACHE_NAME = "gamestudio-shell-v2"');
    expect(swSource).toContain('"/build-meta.json"');
    expect(swSource).toContain('"/sw.js"');
    expect(swSource).toMatch(/cache:\s*["']no-store["']/);

    // Non-hashed SHELL_URLS must NOT be served from the /assets/ cache-first branch
    expect(swSource).not.toMatch(/url\.pathname\.startsWith\(["']\/assets\/["']\)\s*\|\|\s*SHELL_URLS\.includes/);

    const stampedA = stampServiceWorkerSource(swSource, "build-old-lucide");
    const stampedB = stampServiceWorkerSource(swSource, "build-new-phosphor");
    expect(stampedA).toContain("build-old-lucide");
    expect(stampedB).toContain("build-new-phosphor");
    expect(stampedA).not.toContain("__GS_SW_CACHE_VERSION__");
    expect(stampedA).not.toBe(stampedB);
  });

  it("2. injects __GS_WEB_BUILD_ID__ in vite.config.ts and stamps sw.js with the same buildId as build-meta.json", () => {
    const viteConfig = fs.readFileSync(path.join(WEB_ROOT, "vite.config.ts"), "utf8");
    expect(viteConfig).toContain("__GS_WEB_BUILD_ID__");
    expect(viteConfig).toContain("sw.js");
    expect(viteConfig).toContain("__GS_SW_CACHE_VERSION__");
  });

  it("3. detects stale open browser tabs even when server restarted and healthz.buildMismatch is false", () => {
    const staleAfterServerRestart = evaluateFrontendFreshness({
      clientBuildId: "build-old-lucide",
      healthz: {
        status: "ok",
        uptimeSec: 120,
        runnersOnline: 0,
        serverStartedAt: Date.now() - 120_000,
        loadedWebBuildId: "build-new-phosphor",
        webBuildId: "build-new-phosphor",
        buildMismatch: false,
        serverCodeStale: false,
        pendingMigrationsCount: 0,
      },
    });

    expect(staleAfterServerRestart.clientBundleStale).toBe(true);
    expect(staleAfterServerRestart.serverRestartRecommended).toBe(false);
    expect(staleAfterServerRestart.hasAnyDrift).toBe(true);

    const freshTab = evaluateFrontendFreshness({
      clientBuildId: "build-new-phosphor",
      healthz: {
        status: "ok",
        uptimeSec: 120,
        runnersOnline: 0,
        serverStartedAt: Date.now() - 120_000,
        loadedWebBuildId: "build-new-phosphor",
        webBuildId: "build-new-phosphor",
        buildMismatch: false,
        serverCodeStale: false,
        pendingMigrationsCount: 0,
      },
    });

    expect(freshTab.clientBundleStale).toBe(false);
    expect(freshTab.hasAnyDrift).toBe(false);
  });

  it("4. purges stale gamestudio-shell-* Service Worker caches and reloads the page on update action", async () => {
    const deletedKeys: string[] = [];
    const fakeCaches = {
      keys: vi.fn(async () => ["gamestudio-shell-v1", "gamestudio-shell-v2", "gamestudio-shell-old", "other-cache"]),
      delete: vi.fn(async (k: string) => {
        deletedKeys.push(k);
        return true;
      }),
    };
    const updateMock = vi.fn(async () => undefined);
    const reloadMock = vi.fn();

    await purgeCachesAndReloadLatestWeb({
      cachesApi: fakeCaches as unknown as CacheStorage,
      serviceWorker: {
        getRegistrations: vi.fn(async () => [{ update: updateMock, waiting: null }]),
      } as unknown as ServiceWorkerContainer,
      reload: reloadMock,
    });

    expect(deletedKeys).toEqual(["gamestudio-shell-v1", "gamestudio-shell-v2", "gamestudio-shell-old"]);
    expect(updateMock).toHaveBeenCalledTimes(1);
    expect(reloadMock).toHaveBeenCalledTimes(1);
  });

  it("5. surfaces non-blocking frontend update prompt and avatar reload action when tab buildId lags behind server webBuildId", async () => {
    (window as unknown as Record<string, unknown>).__GS_WEB_BUILD_ID__ = "build-old-lucide";
    globalThis.fetch = createFreshnessMockFetch({
      status: "ok",
      uptimeSec: 300,
      runnersOnline: 0,
      serverStartedAt: Date.now() - 300_000,
      loadedWebBuildId: "build-new-phosphor",
      webBuildId: "build-new-phosphor",
      buildMismatch: false,
      serverCodeStale: false,
      pendingMigrationsCount: 0,
    }) as unknown as typeof fetch;

    const user = userEvent.setup();
    const { container } = render(<App />);

    const updateToast = await screen.findByTestId("frontend-update-toast");
    expect(updateToast).toBeInTheDocument();
    expect(within(updateToast).getByTestId("frontend-update-reload-btn")).toBeInTheDocument();

    // Open bottom-left account popover and verify one-click reload action is also surfaced
    const avatarTrigger = await screen.findByTestId("account-menu-trigger");
    await waitFor(() => {
      expect(within(avatarTrigger).getByTestId("avatar-security-dot")).toBeInTheDocument();
    });
    await user.click(avatarTrigger);
    const popover = await screen.findByTestId("account-menu-popover");
    expect(within(popover).getByTestId("server-stale-warning")).toBeInTheDocument();
    expect(within(popover).getByTestId("reload-latest-web-button")).toBeInTheDocument();

    // Verify rendered icons in the shell use the upgraded 256x256 StudioIcon system
    const studioIcons = container.querySelectorAll("svg[data-studio-icon]");
    expect(studioIcons.length).toBeGreaterThan(5);
    for (const svg of Array.from(studioIcons)) {
      expect(svg.getAttribute("viewBox")).toBe("0 0 256 256");
    }
  });

  it("6. keeps chrome completely clean (no update toast) when tab buildId matches server webBuildId", async () => {
    (window as unknown as Record<string, unknown>).__GS_WEB_BUILD_ID__ = "build-new-phosphor";
    globalThis.fetch = createFreshnessMockFetch({
      status: "ok",
      uptimeSec: 300,
      runnersOnline: 0,
      serverStartedAt: Date.now() - 300_000,
      loadedWebBuildId: "build-new-phosphor",
      webBuildId: "build-new-phosphor",
      buildMismatch: false,
      serverCodeStale: false,
      pendingMigrationsCount: 0,
    }) as unknown as typeof fetch;

    render(<App />);
    await screen.findByTestId("account-menu-trigger");
    await waitFor(() => {
      expect(screen.queryByTestId("frontend-update-toast")).toBeNull();
    });
  });
});
