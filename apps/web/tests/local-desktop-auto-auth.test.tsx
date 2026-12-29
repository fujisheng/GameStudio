import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { User, UserPermission } from "@gamestudio/protocol";
import { App } from "../src/App";
import { AccountSecurityModal } from "../src/components/AccountSecurityModal";
import { AccountSettingsSection } from "../src/components/settings/sections/AccountSettingsSection";
import { NetworkSettingsSection } from "../src/components/settings/sections/NetworkSettingsSection";
import {
  StudioContext,
  StudioProvider,
  useStudio,
  type StudioContextValue,
} from "../src/lib/store";
import * as runtime from "../src/lib/runtime";
import {
  getAppSessionToken,
  getServerBaseUrl,
  setAppSessionToken,
  setRelayAccessToken,
  setServerBaseUrl,
} from "../src/lib/runtime";
import {
  createMockState,
  createWebAppHarness,
  installFetchMock,
  openAccountMenu,
} from "./helpers/web-app-harness";

function makeBaseUser(overrides: Partial<User> = {}): User {
  return {
    id: "user-owner",
    username: "Fujisheng",
    displayName: "Jason",
    role: "admin",
    isActive: true,
    mustChangePassword: false,
    allProjects: true,
    permissions: [
      "view",
      "discuss",
      "task_manage",
      "governance_manage",
      "user_manage",
    ],
    projectAccess: [],
    createdAt: 1_765_000_000_000,
    ...overrides,
  };
}

function makeStudioSectionContext(
  overrides: Partial<StudioContextValue> = {},
): StudioContextValue {
  const user = overrides.user ?? makeBaseUser();
  return {
    authStatus: "authenticated",
    user,
    setUser: vi.fn(),
    can: (perm: UserPermission) => (user.permissions ?? []).includes(perm),
    producerMemberId: "mem-owner",
    currentMemberId: "mem-owner",
    login: vi.fn().mockResolvedValue(undefined),
    loginWithSessionToken: vi.fn().mockResolvedValue(undefined),
    logout: vi.fn().mockResolvedValue(undefined),
    authNotice: null,
    clearAuthNotice: vi.fn(),
    isLocalDesktopAutoSession: false,
    localDesktopBootState: { status: "idle" },
    enterRemoteServerSwitchMode: vi.fn(),
    returnToLocalWorkbench: vi.fn().mockResolvedValue(undefined),
    retryLocalDesktopBootstrap: vi.fn().mockResolvedValue(undefined),
    projects: [],
    loadingData: false,
    refreshAll: vi.fn().mockResolvedValue(undefined),
    setAccountModalOpen: vi.fn(),
    setActiveTab: vi.fn(),
    accountModalOpen: false,
    connectionChannel: "local",
    connectionSwitching: false,
    switchConnectionChannel: vi.fn().mockResolvedValue({
      channel: "local",
      serverUrl: "http://127.0.0.1:3900",
      reachable: true,
    }),
    lanDiscoveryStatus: null,
    refreshLanDiscoveryStatus: vi.fn().mockResolvedValue(undefined),
    approveLanPairing: vi.fn().mockResolvedValue(undefined),
    rejectLanPairing: vi.fn().mockResolvedValue(undefined),
    revokePairedDevice: vi.fn().mockResolvedValue(undefined),
    theme: "light",
    toggleTheme: vi.fn(),
    studioThemeId: "multica-light",
    studioTheme: {} as StudioContextValue["studioTheme"],
    setStudioTheme: vi.fn(),
    resetStudioTheme: vi.fn(),
    palette: "multica-light",
    setPalette: vi.fn(),
    resetPalette: vi.fn(),
    typography: {} as StudioContextValue["typography"],
    setTypography: vi.fn(),
    resetTypography: vi.fn(),
    notificationsEnabled: true,
    setNotificationsEnabled: vi.fn(),
    sendShortcut: "enter",
    setSendShortcut: vi.fn(),
    ...overrides,
  } as unknown as StudioContextValue;
}

function installElectronBridge(options: {
  invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
  onListen?: (event: string, cb: (ev: { event: string; payload?: unknown }) => void) => void;
}) {
  const listeners = new Map<string, Array<(ev: { event: string; payload?: unknown }) => void>>();
  (window as unknown as { gsDesktop?: unknown }).gsDesktop = {
    runtime: "electron",
    platform: "darwin",
    invoke: vi.fn(options.invoke),
    listen: vi.fn(
      (event: string, cb: (ev: { event: string; payload?: unknown }) => void) => {
        const list = listeners.get(event) ?? [];
        list.push(cb);
        listeners.set(event, list);
        options.onListen?.(event, cb);
        return () => {
          listeners.set(
            event,
            (listeners.get(event) ?? []).filter((fn) => fn !== cb),
          );
        };
      },
    ),
  };
  return {
    emit(event: string, payload?: unknown) {
      for (const cb of listeners.get(event) ?? []) {
        cb({ event, payload });
      }
    },
  };
}

describe("Local desktop auto-auth, zero-flash bootstrap & remote credentials UX (TDD)", () => {
  const { setupLifecycle } = createWebAppHarness();
  setupLifecycle();

  beforeEach(() => {
    delete (window as unknown as { gsDesktop?: unknown }).gsDesktop;
    delete (window as unknown as { __TAURI__?: unknown }).__TAURI__;
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    runtime.setLocalAutoAuthPausedForSwitch(false);
    setRelayAccessToken(null);
    setAppSessionToken(null);
    setServerBaseUrl("http://127.0.0.1:3900");
  });

  afterEach(() => {
    delete (window as unknown as { gsDesktop?: unknown }).gsDesktop;
    delete (window as unknown as { __TAURI__?: unknown }).__TAURI__;
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    runtime.setLocalAutoAuthPausedForSwitch(false);
  });

  it("1. runtime helpers detect local loopback URLs, relay exclusion, switch pause flag, and non-Electron null bootstrap", async () => {
    const rt = runtime as Record<string, unknown>;
    expect(typeof rt.isLocalDesktopServerUrl).toBe("function");
    expect(typeof rt.setLocalAutoAuthPausedForSwitch).toBe("function");
    expect(typeof rt.isLocalAutoAuthPausedForSwitch).toBe("function");
    expect(typeof rt.bootstrapLocalDesktopSession).toBe("function");

    const isLocalDesktopServerUrl = rt.isLocalDesktopServerUrl as (
      url?: string,
      localPort?: number | null,
    ) => boolean;
    const setPaused = rt.setLocalAutoAuthPausedForSwitch as (paused: boolean) => void;
    const isPaused = rt.isLocalAutoAuthPausedForSwitch as () => boolean;
    const bootstrapLocalDesktopSession = rt.bootstrapLocalDesktopSession as (
      serverUrl?: string,
    ) => Promise<unknown>;

    expect(isLocalDesktopServerUrl("http://127.0.0.1:3900")).toBe(true);
    expect(isLocalDesktopServerUrl("http://localhost:3900")).toBe(true);
    expect(isLocalDesktopServerUrl("http://[::1]:3900")).toBe(true);
    expect(isLocalDesktopServerUrl("http://127.0.0.1:3912", 3912)).toBe(true);
    expect(isLocalDesktopServerUrl("http://127.0.0.1:3912", 3900)).toBe(false);
    expect(isLocalDesktopServerUrl("http://192.168.1.20:3900")).toBe(false);
    expect(isLocalDesktopServerUrl("https://relay.example.com")).toBe(false);

    setRelayAccessToken("relay-secret-token");
    expect(isLocalDesktopServerUrl("http://127.0.0.1:3900")).toBe(false);
    setRelayAccessToken(null);

    expect(isPaused()).toBe(false);
    setPaused(true);
    expect(isPaused()).toBe(true);
    setPaused(false);
    expect(isPaused()).toBe(false);

    expect(await bootstrapLocalDesktopSession("http://127.0.0.1:3900")).toBeNull();
  });

  it("2. Electron + loopback cold start with empty localStorage calls bootstrap_local_desktop_session and never renders login-view", async () => {
    const state = createMockState(true);
    state.user = makeBaseUser();
    installFetchMock(state);

    let sawLoginView = false;
    const observer = new MutationObserver(() => {
      if (document.querySelector('[data-testid="login-view"]')) {
        sawLoginView = true;
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });

    let bootstrapCalls = 0;
    installElectronBridge({
      invoke: async (cmd) => {
        if (cmd === "get_desktop_runtime_info") {
          return {
            serverUrl: "http://127.0.0.1:3900",
            managedServer: true,
            appVersion: "0.9.1",
            localServerAvailable: true,
            localServerRunning: true,
            activePort: 3900,
            corsAllowsElectron: true,
          };
        }
        if (cmd === "bootstrap_local_desktop_session") {
          bootstrapCalls += 1;
          return {
            ok: true,
            sessionToken: "local-auto-tok-1",
            user: state.user,
            memberId: state.producerMemberId,
            producerMemberId: state.producerMemberId,
            authMode: "local_desktop_auto",
            sessionKind: "local_desktop_auto",
            serverUrl: "http://127.0.0.1:3900",
          };
        }
        return null;
      },
    });

    try {
      render(<App />);
      await screen.findByTestId("account-menu-trigger");
      expect(bootstrapCalls).toBe(1);
      expect(getAppSessionToken()).toBe("local-auto-tok-1");
      expect(sawLoginView).toBe(false);
      expect(screen.queryByTestId("login-view")).toBeNull();
    } finally {
      observer.disconnect();
    }
  });

  it("3. renders local-desktop-connecting-view on LOCAL_SERVER_STARTING/UNREACHABLE and auto-enters workbench on local-server-recovered", async () => {
    const state = createMockState(true);
    state.user = makeBaseUser();
    installFetchMock(state);

    let ready = false;
    const bridge = installElectronBridge({
      invoke: async (cmd) => {
        if (cmd === "get_desktop_runtime_info" || cmd === "ensure_local_server") {
          return {
            serverUrl: "http://127.0.0.1:3900",
            managedServer: false,
            appVersion: "0.9.1",
            localServerAvailable: ready,
            localServerRunning: ready,
            activePort: 3900,
            corsAllowsElectron: true,
          };
        }
        if (cmd === "bootstrap_local_desktop_session") {
          if (!ready) {
            return {
              ok: false,
              code: "LOCAL_SERVER_STARTING",
              message: "本机服务正在启动，请稍候…",
            };
          }
          return {
            ok: true,
            sessionToken: "local-auto-tok-recovered",
            user: state.user,
            memberId: state.producerMemberId,
            producerMemberId: state.producerMemberId,
            authMode: "local_desktop_auto",
            sessionKind: "local_desktop_auto",
            serverUrl: "http://127.0.0.1:3900",
          };
        }
        return null;
      },
    });

    render(<App />);

    const view = await screen.findByTestId("local-desktop-connecting-view");
    expect(view).toBeInTheDocument();
    expect(screen.queryByTestId("login-view")).toBeNull();
    expect(screen.getByTestId("local-desktop-retry-button")).toBeInTheDocument();
    expect(screen.getByTestId("local-desktop-restart-button")).toBeInTheDocument();
    expect(screen.getByTestId("local-desktop-copy-diagnostics-button")).toBeInTheDocument();
    expect(screen.getByTestId("local-desktop-open-logs-button")).toBeInTheDocument();
    expect(screen.getByTestId("local-desktop-switch-remote-button")).toBeInTheDocument();

    ready = true;
    act(() => {
      bridge.emit("local-server-recovered", { port: 3900 });
    });

    await screen.findByTestId("account-menu-trigger");
    expect(getAppSessionToken()).toBe("local-auto-tok-recovered");
    expect(screen.queryByTestId("login-view")).toBeNull();
  });

  it("4. silently re-handshakes on mid-session 401 in local desktop mode without kicking user to login-view", async () => {
    const state = createMockState(true);
    state.user = makeBaseUser();
    setAppSessionToken("token-1");

    let currentValidToken = "token-1";
    const baseFetch = installFetchMock(state).getMockImplementation()!;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const headers = new Headers(init?.headers);
      const authHeader = headers.get("Authorization") ?? "";
      const rawUrl =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const pathname = new URL(rawUrl, "http://127.0.0.1:3900").pathname;
      if (
        pathname.startsWith("/api/") &&
        pathname !== "/api/auth/logout" &&
        authHeader !== `Bearer ${currentValidToken}`
      ) {
        return new Response(
          JSON.stringify({ error: { code: "UNAUTHORIZED", message: "Expired" } }),
          { status: 401, headers: { "Content-Type": "application/json" } },
        );
      }
      return baseFetch(input, init);
    });

    let bootstrapCalls = 0;
    installElectronBridge({
      invoke: async (cmd) => {
        if (cmd === "get_desktop_runtime_info") {
          return {
            serverUrl: "http://127.0.0.1:3900",
            managedServer: true,
            appVersion: "0.9.1",
            localServerAvailable: true,
            localServerRunning: true,
            activePort: 3900,
            corsAllowsElectron: true,
          };
        }
        if (cmd === "bootstrap_local_desktop_session") {
          bootstrapCalls += 1;
          currentValidToken = "token-2";
          return {
            ok: true,
            sessionToken: "token-2",
            user: state.user,
            memberId: state.producerMemberId,
            producerMemberId: state.producerMemberId,
            authMode: "local_desktop_auto",
            sessionKind: "local_desktop_auto",
            serverUrl: "http://127.0.0.1:3900",
          };
        }
        return null;
      },
    });

    const apiMod = await import("../src/lib/api");
    function Probe() {
      const { authStatus } = useStudio();
      return <span data-testid="probe-status">{authStatus}</span>;
    }

    render(
      <StudioProvider>
        <Probe />
      </StudioProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("probe-status")).toHaveTextContent("authenticated");
    });

    // Expire token-1 and fire two concurrent 401s to assert single-flight re-handshake
    currentValidToken = "expired-other";
    await act(async () => {
      await Promise.allSettled([
        apiMod.api.getDispatchWorkerLogs("proj-frosttd", "job-1"),
        apiMod.api.getDispatchWorkerLogs("proj-frosttd", "job-2"),
      ]);
    });

    await waitFor(() => {
      expect(bootstrapCalls).toBe(1);
      expect(getAppSessionToken()).toBe("token-2");
      expect(screen.getByTestId("probe-status")).toHaveTextContent("authenticated");
    });
  });

  it("5. local desktop auto-auth replaces logout with switch server and round-trips through LoginView back to local workbench", async () => {
    const state = createMockState(true);
    state.user = makeBaseUser();
    installFetchMock(state);

    installElectronBridge({
      invoke: async (cmd) => {
        if (cmd === "get_desktop_runtime_info") {
          return {
            serverUrl: "http://127.0.0.1:3900",
            managedServer: true,
            appVersion: "0.9.1",
            localServerAvailable: true,
            localServerRunning: true,
            activePort: 3900,
            corsAllowsElectron: true,
          };
        }
        if (cmd === "bootstrap_local_desktop_session") {
          return {
            ok: true,
            sessionToken: "local-auto-tok-roundtrip",
            user: state.user,
            memberId: state.producerMemberId,
            producerMemberId: state.producerMemberId,
            authMode: "local_desktop_auto",
            sessionKind: "local_desktop_auto",
            serverUrl: "http://127.0.0.1:3900",
          };
        }
        return null;
      },
    });

    const user = userEvent.setup();
    render(<App />);

    await screen.findByTestId("account-menu-trigger");
    await openAccountMenu(user);
    expect(screen.queryByTestId("menu-logout-button")).toBeNull();
    const switchBtn = await screen.findByTestId("menu-switch-server-button");
    expect(switchBtn).toHaveTextContent("连接其他服务端…");

    await user.click(switchBtn);
    await screen.findByTestId("login-view");
    const returnBtn = await screen.findByTestId("return-local-workbench-button");
    expect(returnBtn).toHaveTextContent("返回本机工作台");

    await user.click(returnBtn);
    await screen.findByTestId("account-menu-trigger");
    expect(screen.queryByTestId("login-view")).toBeNull();
    expect(getServerBaseUrl()).toBe("http://127.0.0.1:3900");

    // Verify AccountSettingsSection and AccountSecurityModal also hide logout in local auto-auth mode
    const enterSwitch = vi.fn();
    const localCtx = makeStudioSectionContext({
      user: state.user,
      isLocalDesktopAutoSession: true,
      enterRemoteServerSwitchMode: enterSwitch,
      accountModalOpen: true,
    });

    const { unmount } = render(
      <StudioContext.Provider value={localCtx}>
        <AccountSettingsSection
          highlightedAnchor={null}
          onNavigateSection={vi.fn()}
          onNotice={vi.fn()}
          onError={vi.fn()}
        />
        <AccountSecurityModal />
      </StudioContext.Provider>,
    );

    expect(screen.getByTestId("settings-local-session-row")).toBeInTheDocument();
    expect(screen.getByTestId("settings-switch-server-button")).toBeInTheDocument();
    expect(screen.getByTestId("account-security-switch-server")).toBeInTheDocument();
    expect(screen.queryByTestId("account-security-logout")).toBeNull();
    expect(screen.queryByRole("button", { name: "退出登录" })).toBeNull();
    unmount();
  });

  it("6. non-local mode (normal Web & Electron remote server) preserves login-view and logout buttons", async () => {
    const state = createMockState(false);
    installFetchMock(state);

    // Normal Web unauthenticated renders login-view without return-local-workbench-button
    const { unmount: u1 } = render(<App />);
    await screen.findByTestId("login-view");
    expect(screen.queryByTestId("return-local-workbench-button")).toBeNull();
    u1();

    // Authenticated normal Web preserves menu-logout-button
    state.authenticated = true;
    state.user = makeBaseUser();
    const user = userEvent.setup();
    const { unmount: u2 } = render(<App />);
    await screen.findByTestId("account-menu-trigger");
    await openAccountMenu(user);
    expect(screen.getByTestId("menu-logout-button")).toBeInTheDocument();
    expect(screen.queryByTestId("menu-switch-server-button")).toBeNull();
    u2();

    // Electron connected to remote server keeps logout in AccountSettingsSection & AccountSecurityModal
    setServerBaseUrl("http://192.168.1.88:3900");
    installElectronBridge({ invoke: async () => null });
    render(
      <StudioContext.Provider
        value={makeStudioSectionContext({
          user: state.user,
          isLocalDesktopAutoSession: false,
          accountModalOpen: true,
        })}
      >
        <AccountSettingsSection
          highlightedAnchor={null}
          onNavigateSection={vi.fn()}
          onNotice={vi.fn()}
          onError={vi.fn()}
        />
        <AccountSecurityModal />
      </StudioContext.Provider>,
    );
    expect(screen.getByTestId("account-security-logout")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "退出登录" }).length).toBeGreaterThanOrEqual(2);
  });

  it("7. AccountSettingsSection exposes editable username input and saves via PATCH /api/auth/me", async () => {
    const state = createMockState(true);
    state.user = makeBaseUser({ username: "oldname" });
    const fetchSpy = installFetchMock(state);
    const user = userEvent.setup();
    const setUser = vi.fn();

    render(
      <StudioContext.Provider
        value={makeStudioSectionContext({ user: state.user, setUser })}
      >
        <AccountSettingsSection
          highlightedAnchor={null}
          onNavigateSection={vi.fn()}
          onNotice={vi.fn()}
          onError={vi.fn()}
        />
      </StudioContext.Provider>,
    );

    const usernameInput = screen.getByTestId("settings-profile-username-input");
    expect(usernameInput).toHaveValue("oldname");
    expect(
      within(screen.getByTestId("settings-user-profile-form")).getByText(
        "供手机及其他设备登录使用",
      ),
    ).toBeInTheDocument();

    await user.clear(usernameInput);
    await user.type(usernameInput, "newowner");
    await user.click(screen.getByTestId("settings-profile-save-btn"));

    await waitFor(() => {
      const patchCall = fetchSpy.mock.calls.find(([input, init]) => {
        const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        return new URL(rawUrl, "http://127.0.0.1:3900").pathname === "/api/auth/me" && init?.method === "PATCH";
      });
      expect(patchCall).toBeDefined();
      const body = JSON.parse(String(patchCall?.[1]?.body ?? "{}"));
      expect(body.username).toBe("newowner");
    });
  });

  it("8. AccountSecurityModal skips currentPassword only when mustChangePassword=true in local desktop auto session", async () => {
    const state = createMockState(true);
    state.user = makeBaseUser({ mustChangePassword: true });
    const fetchSpy = installFetchMock(state);
    const user = userEvent.setup();

    const { unmount } = render(
      <StudioContext.Provider
        value={makeStudioSectionContext({
          user: state.user,
          isLocalDesktopAutoSession: true,
          accountModalOpen: true,
        })}
      >
        <AccountSecurityModal />
      </StudioContext.Provider>,
    );

    const modal = await screen.findByTestId("account-security-modal");
    expect(within(modal).queryByTestId("account-current-password-input")).toBeNull();
    expect(within(modal).getByRole("button", { name: "设置其他设备登录密码" })).toBeInTheDocument();

    await user.type(within(modal).getByTestId("account-new-password-input"), "StrongPass!9");
    await user.type(within(modal).getByTestId("account-confirm-password-input"), "StrongPass!9");
    await user.click(within(modal).getByRole("button", { name: "设置其他设备登录密码" }));

    await waitFor(() => {
      const pwdCall = fetchSpy.mock.calls.find(([input, init]) => {
        const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        return new URL(rawUrl, "http://127.0.0.1:3900").pathname === "/api/auth/change-password" && init?.method === "POST";
      });
      expect(pwdCall).toBeDefined();
      const payload = JSON.parse(String(pwdCall?.[1]?.body ?? "{}"));
      expect(payload).toEqual({ newPassword: "StrongPass!9" });
      expect("currentPassword" in payload).toBe(false);
    });
    unmount();

    // When mustChangePassword=false, currentPassword is still required even in local desktop auto session
    render(
      <StudioContext.Provider
        value={makeStudioSectionContext({
          user: makeBaseUser({ mustChangePassword: false }),
          isLocalDesktopAutoSession: true,
          accountModalOpen: true,
        })}
      >
        <AccountSecurityModal />
      </StudioContext.Provider>,
    );
    const modal2 = await screen.findByTestId("account-security-modal");
    expect(within(modal2).getByTestId("account-current-password-input")).toBeRequired();
    expect(within(modal2).getByRole("button", { name: "更新密码" })).toBeInTheDocument();
  });

  it("9. NetworkSettingsSection shows remote credentials warning when mustChangePassword=true and status row when false", async () => {
    const state = createMockState(true);
    installFetchMock(state);
    const user = userEvent.setup();
    const setAccountModalOpen = vi.fn();
    const setActiveTab = vi.fn();

    const { unmount } = render(
      <StudioContext.Provider
        value={makeStudioSectionContext({
          user: makeBaseUser({ username: "Fujisheng", mustChangePassword: true }),
          setAccountModalOpen,
          setActiveTab,
        })}
      >
        <NetworkSettingsSection
          highlightedAnchor={null}
          onNavigateSection={vi.fn()}
          onNotice={vi.fn()}
          onError={vi.fn()}
        />
      </StudioContext.Provider>,
    );

    const warnBanner = await screen.findByTestId("remote-access-credentials-banner");
    expect(warnBanner).toHaveTextContent("gamestudio");
    await user.click(screen.getByTestId("remote-access-setup-credentials-button"));
    expect(setAccountModalOpen).toHaveBeenCalledWith(true);
    unmount();

    // Custom password set + user_manage granted
    const { unmount: u2 } = render(
      <StudioContext.Provider
        value={makeStudioSectionContext({
          user: makeBaseUser({ username: "Fujisheng", mustChangePassword: false }),
          setAccountModalOpen,
          setActiveTab,
        })}
      >
        <NetworkSettingsSection
          highlightedAnchor={null}
          onNavigateSection={vi.fn()}
          onNotice={vi.fn()}
          onError={vi.fn()}
        />
      </StudioContext.Provider>,
    );
    const okBanner = await screen.findByTestId("remote-access-credentials-banner");
    expect(okBanner).toHaveTextContent("@Fujisheng");
    expect(okBanner).toHaveTextContent("已设置自定义密码");
    await user.click(screen.getByTestId("remote-access-edit-credentials-button"));
    expect(setAccountModalOpen).toHaveBeenCalledTimes(2);
    await user.click(screen.getByTestId("remote-access-manage-users-button"));
    expect(setActiveTab).toHaveBeenCalledWith("users");
    u2();

    // Custom password set without user_manage hides manage users action
    render(
      <StudioContext.Provider
        value={makeStudioSectionContext({
          user: makeBaseUser({
            username: "member1",
            role: "member",
            permissions: ["view"],
            mustChangePassword: false,
          }),
          setAccountModalOpen,
          setActiveTab,
        })}
      >
        <NetworkSettingsSection
          highlightedAnchor={null}
          onNavigateSection={vi.fn()}
          onNotice={vi.fn()}
          onError={vi.fn()}
        />
      </StudioContext.Provider>,
    );
    expect(screen.queryByTestId("remote-access-manage-users-button")).toBeNull();
  });

  it("10. upgrades cached standard session to local_desktop_auto when enabled and preserves logout when disabled", async () => {
    const state = createMockState(true);
    state.user = makeBaseUser();
    setAppSessionToken("old-std-tok");

    const baseFetch = installFetchMock(state).getMockImplementation()!;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const rawUrl =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const pathname = new URL(rawUrl, "http://127.0.0.1:3900").pathname;
      if (pathname === "/api/auth/me") {
        return new Response(
          JSON.stringify({
            user: state.user,
            producerMemberId: state.producerMemberId,
            memberId: state.producerMemberId,
            sessionKind: "standard",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return baseFetch(input, init);
    });

    // Sub-case A: bootstrap succeeds -> upgrades token and switches menu to switch-server
    let bootstrapCalls = 0;
    installElectronBridge({
      invoke: async (cmd) => {
        if (cmd === "get_desktop_runtime_info") {
          return {
            serverUrl: "http://127.0.0.1:3900",
            managedServer: true,
            appVersion: "0.9.1",
            localServerAvailable: true,
            localServerRunning: true,
            activePort: 3900,
            corsAllowsElectron: true,
          };
        }
        if (cmd === "bootstrap_local_desktop_session") {
          bootstrapCalls += 1;
          return {
            ok: true,
            sessionToken: "upgraded-local-tok",
            user: state.user,
            memberId: state.producerMemberId,
            producerMemberId: state.producerMemberId,
            authMode: "local_desktop_auto",
            sessionKind: "local_desktop_auto",
            serverUrl: "http://127.0.0.1:3900",
          };
        }
        return null;
      },
    });

    const user = userEvent.setup();
    const { unmount: u1 } = render(<App />);
    await screen.findByTestId("account-menu-trigger");
    await waitFor(() => {
      expect(bootstrapCalls).toBe(1);
      expect(getAppSessionToken()).toBe("upgraded-local-tok");
    });
    await openAccountMenu(user);
    expect(screen.getByTestId("menu-switch-server-button")).toBeInTheDocument();
    expect(screen.queryByTestId("menu-logout-button")).toBeNull();
    u1();

    // Sub-case B: bootstrap disabled -> stays authenticated with standard token and preserves logout
    setAppSessionToken("old-std-tok");
    bootstrapCalls = 0;
    installElectronBridge({
      invoke: async (cmd) => {
        if (cmd === "get_desktop_runtime_info") {
          return {
            serverUrl: "http://127.0.0.1:3900",
            managedServer: true,
            appVersion: "0.9.1",
            localServerAvailable: true,
            localServerRunning: true,
            activePort: 3900,
            corsAllowsElectron: true,
          };
        }
        if (cmd === "bootstrap_local_desktop_session") {
          bootstrapCalls += 1;
          return {
            ok: false,
            code: "LOCAL_AUTO_AUTH_DISABLED",
            message: "disabled",
          };
        }
        return null;
      },
    });

    render(<App />);
    await screen.findByTestId("account-menu-trigger");
    expect(bootstrapCalls).toBe(1);
    expect(getAppSessionToken()).toBe("old-std-tok");
    await openAccountMenu(user);
    expect(screen.getByTestId("menu-logout-button")).toBeInTheDocument();
    expect(screen.queryByTestId("menu-switch-server-button")).toBeNull();
  });
});
