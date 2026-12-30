import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, User } from "@gamestudio/protocol";
import { App } from "../src/App";

const TEST_USER: User = {
  id: "u-win-1",
  username: "admin",
  displayName: "制作人",
  role: "admin",
  permissions: [],
  allProjects: true,
  projectAccess: [],
  isActive: true,
  mustChangePassword: false,
  createdAt: 1_765_000_000_000,
  updatedAt: 1_765_000_000_000,
};

const TEST_PROJECT: Project = {
  id: "proj-win-1",
  name: "StarRogue",
  slug: "star-rogue",
  description: "Windows 标题栏融合测试项目",
  engineType: "unity",
  priority: 90,
  status: "active",
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: 1_765_000_000_000,
  updatedAt: 1_765_000_000_000,
};

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

class QuietWebSocket {
  readyState = 1;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  constructor() {
    queueMicrotask(() => this.onopen?.(new Event("open")));
  }
  send() {}
  close() {
    this.readyState = 3;
  }
}

function installFetch(authenticated: boolean) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const rawUrl =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const pathname = new URL(rawUrl, "http://127.0.0.1:3900").pathname;

    if (pathname === "/api/auth/me") {
      return authenticated
        ? jsonResponse({ user: TEST_USER, producerMemberId: "mem-1" })
        : jsonResponse({ error: "unauthorized" }, 401);
    }
    if (pathname === "/healthz") {
      return jsonResponse({ status: "ok", serverVersion: "0.5.1" });
    }
    if (pathname === "/api/projects") {
      return jsonResponse({ projects: [TEST_PROJECT] });
    }
    if (pathname.endsWith("/dispatch")) {
      return jsonResponse({
        thread: {
          projectId: TEST_PROJECT.id,
          orcaRepoPath: "/repo",
          status: "idle",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          activeGoal: "",
          latestDigest: "",
          lastError: null,
          interruptedTurn: null,
          createdAt: 1_765_000_000_000,
          updatedAt: 1_765_000_000_000,
        },
        messages: [],
        messagePagination: {
          totalCount: 0,
          hasMoreOlder: false,
          hasMoreNewer: false,
          oldestCursor: null,
          newestCursor: null,
        },
      });
    }
    if (pathname.endsWith("/overview") || pathname.endsWith("/tasks") || pathname.endsWith("/dag")) {
      return jsonResponse({ tasks: [], nodes: [], edges: [], artifacts: [] });
    }
    return jsonResponse({});
  });
}

describe("Windows Electron integrated titlebar fusion", () => {
  const originalWebSocket = globalThis.WebSocket;

  beforeEach(() => {
    window.localStorage.clear();
    delete document.documentElement.dataset.desktop;
    delete document.documentElement.dataset.desktopShell;
    delete document.documentElement.dataset.desktopPlatform;
    delete document.documentElement.dataset.desktopFrameless;
    document.documentElement.style.removeProperty("--gs-win-caption-w");
    delete (window as unknown as Record<string, unknown>).gsDesktop;
    delete (window as unknown as Record<string, unknown>).__TAURI__;
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    delete (window.navigator as unknown as Record<string, unknown>).windowControlsOverlay;
    globalThis.WebSocket = QuietWebSocket as unknown as typeof WebSocket;
  });

  afterEach(() => {
    globalThis.WebSocket = originalWebSocket;
    delete (window as unknown as Record<string, unknown>).gsDesktop;
    delete (window.navigator as unknown as Record<string, unknown>).windowControlsOverlay;
    document.documentElement.style.removeProperty("--gs-win-caption-w");
    delete document.documentElement.dataset.desktopFrameless;
    vi.restoreAllMocks();
  });

  it("clears Windows caption overlay on LoginView and syncs theme bgHex as titleBarBgHex", async () => {
    const invokeSpy = vi.fn(async (cmd: string) => {
      if (cmd === "get_desktop_runtime_info") {
        return {
          serverUrl: "http://127.0.0.1:3900",
          managedServer: true,
          appVersion: "0.5.1",
          localServerAvailable: true,
          localServerRunning: true,
          canLaunchLocalServer: true,
        };
      }
      return null;
    });
    (window as unknown as Record<string, unknown>).gsDesktop = {
      runtime: "electron",
      platform: "win32",
      invoke: invokeSpy,
      listen: vi.fn(() => () => {}),
    };
    installFetch(false);
    const user = userEvent.setup();
    render(<App />);

    const dragBar = await screen.findByTestId("login-drag-region");
    const themeToggle = screen.getByTestId("login-theme-toggle");

    expect(document.documentElement.dataset.desktopShell).toBe("electron");
    expect(document.documentElement.dataset.desktopPlatform).toBe("win32");
    expect(document.documentElement.dataset.desktopFrameless).toBe("true");
    expect(dragBar).toHaveAttribute("data-tauri-drag-region");
    expect(dragBar.className).toContain("h-[var(--gs-win-caption-h,48px)]");
    expect(themeToggle).toHaveAttribute("data-tauri-drag-region", "false");
    expect(themeToggle.className).toContain("top-2.5");
    expect(themeToggle.className).toContain("right-[calc(var(--gs-win-caption-w,138px)+12px)]");

    await waitFor(() => {
      expect(invokeSpy).toHaveBeenCalledWith("set_window_appearance", {
        theme: "dark",
        bgHex: "#08080a",
        titleBarBgHex: "#08080a",
      });
    });

    await user.click(themeToggle);
    await waitFor(() => {
      expect(invokeSpy).toHaveBeenCalledWith("set_window_appearance", {
        theme: "light",
        bgHex: "#efeff0",
        titleBarBgHex: "#efeff0",
      });
    });
  });

  it("removes legacy windows-titlebar in AppShell on win32 and syncs exact --page-canvas hex", async () => {
    const invokeSpy = vi.fn(async (cmd: string) => {
      if (cmd === "get_desktop_runtime_info") {
        return {
          serverUrl: "http://127.0.0.1:3900",
          managedServer: true,
          appVersion: "0.5.1",
          localServerAvailable: true,
          localServerRunning: true,
          canLaunchLocalServer: true,
        };
      }
      return null;
    });
    (window as unknown as Record<string, unknown>).gsDesktop = {
      runtime: "electron",
      platform: "win32",
      invoke: invokeSpy,
      listen: vi.fn(() => () => {}),
    };
    installFetch(true);
    render(<App />);

    const shell = await screen.findByTestId("spatial-shell-v5");
    expect(screen.queryByTestId("windows-titlebar")).toBeNull();
    expect(shell).toHaveAttribute("data-col4-open", "false");
    expect(shell).toHaveAttribute("data-mac-inset", "false");
    expect(document.documentElement.dataset.desktopFrameless).toBe("true");
    expect(screen.queryByTestId("sidebar-runtime-status")).toBeNull();

    await waitFor(() => {
      expect(invokeSpy).toHaveBeenCalledWith("set_window_appearance", {
        theme: "dark",
        bgHex: "#08080a",
        titleBarBgHex: "#0f0f11",
      });
    });
  });

  it("syncs studio-quiet-light page canvas (#fcfcfc) and non-quiet theme bg (#1a1b26) to titleBarBgHex", async () => {
    const invokeSpy = vi.fn(async (cmd: string) => {
      if (cmd === "get_desktop_runtime_info") {
        return {
          serverUrl: "http://127.0.0.1:3900",
          managedServer: true,
          appVersion: "0.5.1",
          localServerAvailable: true,
          localServerRunning: true,
          canLaunchLocalServer: true,
        };
      }
      return null;
    });
    (window as unknown as Record<string, unknown>).gsDesktop = {
      runtime: "electron",
      platform: "win32",
      invoke: invokeSpy,
      listen: vi.fn(() => () => {}),
    };
    window.localStorage.setItem("gamestudio_theme_version", "4");
    window.localStorage.setItem("gamestudio_studio_theme_id", "studio-quiet-light");
    installFetch(true);
    const { unmount } = render(<App />);

    await screen.findByTestId("spatial-shell-v5");
    await waitFor(() => {
      expect(invokeSpy).toHaveBeenCalledWith("set_window_appearance", {
        theme: "light",
        bgHex: "#efeff0",
        titleBarBgHex: "#fcfcfc",
      });
    });
    unmount();

    invokeSpy.mockClear();
    window.localStorage.setItem("gamestudio_theme_version", "4");
    window.localStorage.setItem("gamestudio_studio_theme_id", "tokyo-night");
    render(<App />);
    await screen.findByTestId("spatial-shell-v5");
    await waitFor(() => {
      expect(invokeSpy).toHaveBeenCalledWith("set_window_appearance", {
        theme: "dark",
        bgHex: "#1a1b26",
        titleBarBgHex: "#1a1b26",
      });
    });
  });

  it("dynamically tracks navigator.windowControlsOverlay width into --gs-win-caption-w and cleans up on unmount", async () => {
    const listeners = new Map<string, Set<() => void>>();
    let areaWidth = 1288;
    const overlay = {
      visible: true,
      getTitlebarAreaRect: () => ({ x: 0, y: 0, width: areaWidth, height: 47 }),
      addEventListener: vi.fn((ev: string, cb: () => void) => {
        const set = listeners.get(ev) ?? new Set();
        set.add(cb);
        listeners.set(ev, set);
      }),
      removeEventListener: vi.fn((ev: string, cb: () => void) => {
        listeners.get(ev)?.delete(cb);
      }),
    };
    Object.defineProperty(window.navigator, "windowControlsOverlay", {
      configurable: true,
      value: overlay,
    });
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1440,
    });
    (window as unknown as Record<string, unknown>).gsDesktop = {
      runtime: "electron",
      platform: "win32",
      invoke: vi.fn(async (cmd: string) =>
        cmd === "get_desktop_runtime_info"
          ? {
              serverUrl: "http://127.0.0.1:3900",
              managedServer: true,
              appVersion: "0.5.1",
              localServerAvailable: true,
              localServerRunning: true,
              canLaunchLocalServer: true,
            }
          : null,
      ),
      listen: vi.fn(() => () => {}),
    };
    installFetch(true);
    const { unmount } = render(<App />);
    await screen.findByTestId("spatial-shell-v5");

    await waitFor(() => {
      expect(document.documentElement.style.getPropertyValue("--gs-win-caption-w")).toBe("152px");
    });

    // Smaller overlay area clamps to minimum 138px
    areaWidth = 1360;
    for (const cb of listeners.get("geometrychange") ?? []) cb();
    expect(document.documentElement.style.getPropertyValue("--gs-win-caption-w")).toBe("138px");

    unmount();
    expect(document.documentElement.style.getPropertyValue("--gs-win-caption-w")).toBe("");
    expect(overlay.removeEventListener).toHaveBeenCalledWith("geometrychange", expect.any(Function));
  });

  it("preserves macOS traffic-light safe area without Windows inset override or titleBarBgHex", async () => {
    const invokeSpy = vi.fn(async (cmd: string) => {
      if (cmd === "get_desktop_runtime_info") {
        return {
          serverUrl: "http://127.0.0.1:3900",
          managedServer: true,
          appVersion: "0.5.1",
          localServerAvailable: true,
          localServerRunning: true,
          canLaunchLocalServer: true,
        };
      }
      return null;
    });
    (window as unknown as Record<string, unknown>).gsDesktop = {
      runtime: "electron",
      platform: "darwin",
      invoke: invokeSpy,
      listen: vi.fn(() => () => {}),
    };
    installFetch(true);
    render(<App />);

    const macInset = await screen.findByTestId("mac-traffic-light-inset");
    expect(macInset).toHaveAttribute("data-tauri-drag-region");
    expect(macInset.className).toContain("h-[36px]");
    expect(screen.queryByTestId("titlebar")).toBeNull();
    expect(screen.queryByTestId("windows-titlebar")).toBeNull();
    expect(document.documentElement.dataset.desktopPlatform).toBe("darwin");
    expect(document.documentElement.dataset.desktopFrameless).toBe("true");
    expect(document.documentElement.style.getPropertyValue("--gs-win-caption-w")).toBe("");
    await waitFor(() => {
      expect(invokeSpy).toHaveBeenCalledWith("set_window_appearance", {
        theme: "dark",
        bgHex: "#08080a",
      });
    });
  });

  it("sets desktopFrameless=false and omits Windows caption inset on plain web runtime", async () => {
    installFetch(true);
    render(<App />);

    await screen.findByTestId("spatial-shell-v5");
    expect(document.documentElement.dataset.desktopShell).toBe("none");
    expect(document.documentElement.dataset.desktopPlatform).toBe("none");
    expect(document.documentElement.dataset.desktopFrameless).toBe("false");
    expect(screen.queryByTestId("windows-titlebar")).toBeNull();
    expect(document.documentElement.style.getPropertyValue("--gs-win-caption-w")).toBe("");
  });
});
