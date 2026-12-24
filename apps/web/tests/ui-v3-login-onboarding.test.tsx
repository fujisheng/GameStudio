import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LoginView } from "../src/components/LoginView";
import { OnboardingWizard } from "../src/components/onboarding/OnboardingWizard";
import { resetOnboardingRegistryForTests } from "../src/components/onboarding/registry";
import { ensureBuiltinOnboardingSlotsRegistered } from "../src/components/onboarding/registerBuiltinSlots";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import {
  readThemeModePreference,
  writeThemeModePreference,
} from "../src/lib/v3/theme-mode";
import * as workspaceContext from "../src/lib/v3/workspace-context";

vi.mock("../src/lib/lan-discovery", async () => {
  const actual = await vi.importActual<typeof import("../src/lib/lan-discovery")>(
    "../src/lib/lan-discovery",
  );
  return {
    ...actual,
    discoverLanServers: vi.fn().mockResolvedValue({
      servers: [],
      diagnostics: { hint: "" },
    }),
  };
});

function createJsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeStudioStub(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
  return {
    authStatus: "unauthenticated",
    user: {
      id: "u-admin",
      username: "admin",
      displayName: "制作人",
      role: "admin",
      isActive: true,
      allProjects: true,
      mustChangePassword: true,
      permissions: ["view", "discuss", "task_manage", "project_manage", "governance_manage", "user_manage"],
      createdAt: 1_765_000_000_000,
    },
    setUser: vi.fn(),
    login: vi.fn().mockResolvedValue(undefined),
    loginWithSessionToken: vi.fn().mockResolvedValue(undefined),
    authNotice: null,
    clearAuthNotice: vi.fn(),
    desktopServerStatusNotice: null,
    desktopServerError: null,
    desktopServerLogPath: null,
    desktopLaunchLogPath: null,
    desktopStaleServer: null,
    desktopServerCorsBlocked: false,
    localServerRecoveredSeq: 0,
    retryDesktopLocalServer: vi.fn().mockResolvedValue(undefined),
    stopStaleDesktopServerAndRetry: vi.fn().mockResolvedValue(undefined),
    theme: "dark",
    toggleTheme: vi.fn(),
    studioThemeId: "studio-quiet-dark",
    studioTheme: { id: "studio-quiet-dark", label: "Quiet 静谧 · 深色", mode: "dark" } as StudioContextValue["studioTheme"],
    setStudioTheme: vi.fn(),
    resetStudioTheme: vi.fn(),
    studioSettings: {
      dispatcherAgent: "opencode2",
      dispatcherModel: "",
      outputLanguage: "zh-CN",
      dispatchPreset: "balanced",
      orgSettings: { defaultNewProjectOrgTemplateSlug: "starter-solo" },
    } as StudioContextValue["studioSettings"],
    setStudioSettingsSnapshot: vi.fn(),
    projects: [],
    openCreateProjectModal: vi.fn(),
    createProjectModalOpen: false,
    openProjectChat: vi.fn(),
    onboardingOpen: true,
    onboardingState: {
      version: 1,
      required: true,
      legacyDetected: false,
      startedAt: 1_765_000_000_000,
      completedAt: null,
      skippedAt: null,
      reopenedAt: null,
      currentStep: "welcome",
      steps: {
        welcome: "pending",
        account: "pending",
        runtime: "pending",
        appearance: "pending",
        project: "pending",
        finish: "pending",
      },
      summary: {},
      updatedAt: 1_765_000_000_000,
    },
    updateOnboarding: vi.fn().mockResolvedValue(undefined),
    can: () => true,
    ...overrides,
  } as StudioContextValue;
}

describe("UI v3 P5-A LoginView & 6-Step OnboardingWizard", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetOnboardingRegistryForTests();
    ensureBuiltinOnboardingSlotsRegistered();
  });

  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI__;
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("switches across 3 login tabs, exits system theme mode on toggle, and hands off pairing string to relay tab", async () => {
    const user = userEvent.setup();
    const toggleTheme = vi.fn();
    const login = vi.fn().mockResolvedValue(undefined);
    writeThemeModePreference("system");

    render(
      <StudioContext.Provider value={makeStudioStub({ theme: "dark", toggleTheme, login })}>
        <LoginView />
      </StudioContext.Provider>,
    );

    expect(screen.getByTestId("login-mode-direct")).toHaveAttribute("data-selected", "true");
    expect(screen.getByTestId("login-mode-relay")).toBeInTheDocument();
    expect(screen.getByTestId("login-mode-pairing")).toBeInTheDocument();

    // Theme toggle exits 'system' mode so SystemThemeSync won't snap back
    await user.click(screen.getByTestId("login-theme-toggle"));
    expect(readThemeModePreference()).toBe("light");
    expect(toggleTheme).toHaveBeenCalledTimes(1);

    // Pairing tab empty state & manual gsrelay string handoff -> relay tab
    await user.click(screen.getByTestId("login-mode-pairing"));
    expect(await screen.findByTestId("login-pairing-empty")).toBeInTheDocument();
    const pairInput = screen.getByTestId("login-pairing-manual-string-input");
    fireEvent.change(pairInput, {
      target: {
        value:
          "gsrelay://pair?relayUrl=https%3A%2F%2Frelay.example.com&nodeId=mac-home&relayToken=gsrt_token_abc123&nodeName=MacStudio",
      },
    });
    expect(screen.getByTestId("login-mode-relay")).toHaveAttribute("data-selected", "true");
    expect(screen.getByTestId("login-relay-node-input")).toHaveValue("mac-home");

    // Submit login with updated v3 labels
    await user.type(screen.getByLabelText("登录密码"), "gamestudio");
    await user.click(screen.getByRole("button", { name: "登录并进入工作台" }));
    await waitFor(() => expect(login).toHaveBeenCalledTimes(1));
  });

  it("renders desktop server error diagnostics panel (ext-auth-server-error)", async () => {
    (window as unknown as Record<string, unknown>).__TAURI__ = {};
    const retryDesktopLocalServer = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();

    render(
      <StudioContext.Provider
        value={makeStudioStub({
          desktopServerError: "端口 3900 被占用，本地服务启动失败",
          desktopServerLogPath: "/Volumes/FData/logs/server.log",
          retryDesktopLocalServer,
        })}
      >
        <LoginView />
      </StudioContext.Provider>,
    );

    expect(screen.getByTestId("desktop-local-server-error")).toBeInTheDocument();
    expect(screen.getByTestId("login-server-error-title")).toHaveTextContent(
      "无法连接到 GameStudio 服务端",
    );
    expect(screen.getByTestId("desktop-copy-diagnostics")).toBeInTheDocument();
    expect(screen.getByTestId("desktop-open-logs")).toBeInTheDocument();
    await user.click(screen.getByTestId("desktop-local-server-retry"));
    expect(retryDesktopLocalServer).toHaveBeenCalledTimes(1);
  });

  it("walks all 6 onboarding steps with password strength, 3-state runtime badges, finish jump buttons, skip dialog, and board landing", async () => {
    const user = userEvent.setup();
    const updateOnboarding = vi.fn().mockResolvedValue(undefined);
    const enterProjectBoard = vi.fn();
    vi.spyOn(workspaceContext, "useOptionalWorkspaceV3").mockReturnValue({
      enterProjectBoard,
    } as unknown as workspaceContext.WorkspaceV3ContextValue);

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(typeof input === "string" ? input : input.toString(), "http://127.0.0.1:3900");
        if (url.pathname === "/api/runtime/providers") {
          return createJsonRes({
            driverName: "acp",
            providers: [
              {
                id: "opencode2",
                displayName: "OpenCode ACP",
                available: true,
                resolvedPath: "/usr/local/bin/opencode",
                version: "2.5.1",
                supportsHttpMcp: true,
                supportsStdioMcp: true,
                models: [{ id: "m1", name: "Model 1" }],
              },
              {
                id: "claude",
                displayName: "Claude CLI",
                available: false,
                resolvedPath: "/usr/local/bin/claude",
                version: "1.0.0",
                supportsHttpMcp: false,
                supportsStdioMcp: true,
                error: "尚未登录",
                models: [],
              },
              {
                id: "codex",
                displayName: "Codex CLI",
                available: false,
                resolvedPath: null,
                version: null,
                supportsHttpMcp: false,
                supportsStdioMcp: true,
                models: [],
              },
            ],
          });
        }
        if (url.pathname === "/api/runtime/model-catalog") {
          return createJsonRes({ dispatchPreset: "balanced", providers: [], models: [] });
        }
        if (url.pathname === "/api/org/templates") {
          return createJsonRes({ templates: [] });
        }
        return createJsonRes({});
      }),
    );

    render(
      <StudioContext.Provider
        value={makeStudioStub({
          updateOnboarding,
          onboardingState: {
            version: 1,
            required: true,
            legacyDetected: false,
            startedAt: 1_765_000_000_000,
            completedAt: null,
            skippedAt: null,
            reopenedAt: null,
            currentStep: "welcome",
            steps: {
              welcome: "pending",
              account: "pending",
              runtime: "pending",
              appearance: "pending",
              project: "pending",
              finish: "pending",
            },
            summary: { createdProjectId: "p-new", createdProjectName: "StarRunner" },
            updatedAt: 1_765_000_000_000,
          },
        })}
      >
        <OnboardingWizard />
      </StudioContext.Provider>,
    );

    // Step 1: Welcome
    expect(screen.getByTestId("onboarding-step-welcome")).toHaveTextContent("看板驱动");
    expect(screen.getByTestId("onboarding-step-welcome")).toHaveTextContent("AI 团队");
    expect(screen.getByTestId("onboarding-step-welcome")).toHaveTextContent("你只拍板");
    expect(screen.getByTestId("onboarding-brand-mark")).not.toHaveClass("gs-brand-mark");

    // Step 2: Account (password strength bar)
    await user.click(screen.getByTestId("onboarding-progress-step-account"));
    await user.type(screen.getByTestId("onboarding-new-password-input"), "Str0ng!Pass#99");
    expect(screen.getByTestId("onboarding-password-strength")).toHaveAttribute(
      "data-strength",
      "strong",
    );

    // Step 3: Runtime (3-state badges)
    await user.click(screen.getByTestId("onboarding-progress-step-runtime"));
    expect(await screen.findByTestId("onboarding-provider-status-opencode2")).toHaveTextContent("已就绪");
    expect(screen.getByTestId("onboarding-provider-status-claude")).toHaveTextContent("已安装 · 未登录");
    expect(screen.getByTestId("onboarding-provider-card-claude")).toBeDisabled();
    expect(screen.getByTestId("onboarding-provider-status-codex")).toHaveTextContent("未安装");

    // Step 4: Appearance (Quiet + Follow System)
    await user.click(screen.getByTestId("onboarding-progress-step-appearance"));
    expect(screen.getByTestId("settings-theme-mode-system")).toBeInTheDocument();

    // Step 5: Project
    await user.click(screen.getByTestId("onboarding-progress-step-project"));
    expect(screen.getByTestId("onboarding-created-project-card")).toHaveTextContent(
      "已就绪，点击「进入工作台」后将打开该项目看板",
    );

    // Skip confirmation alertdialog (cancel keeps wizard open)
    await user.click(screen.getByTestId("onboarding-skip-button"));
    const skipDialog = await screen.findByTestId("onboarding-skip-confirm");
    expect(skipDialog).toHaveAttribute("role", "alertdialog");
    await user.click(within(skipDialog).getByRole("button", { name: "继续引导" }));
    expect(screen.queryByTestId("onboarding-skip-confirm")).toBeNull();

    // Step 6: Finish + edit jump button + board landing
    await user.click(screen.getByTestId("onboarding-progress-step-finish"));
    await user.click(screen.getByTestId("onboarding-finish-edit-appearance"));
    expect(screen.getByTestId("onboarding-wizard")).toHaveAttribute(
      "data-active-step",
      "appearance",
    );
    await user.click(screen.getByTestId("onboarding-progress-step-finish"));
    await user.click(screen.getByTestId("onboarding-finish-button"));
    await waitFor(() => {
      expect(updateOnboarding).toHaveBeenCalledWith(
        expect.objectContaining({ action: "complete" }),
      );
      expect(enterProjectBoard).toHaveBeenCalledWith("p-new");
    });
  });
});
