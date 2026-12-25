import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MODEL_FALLBACK_POLICY,
  createDefaultOnboardingSteps,
  type OnboardingState,
  type PatchOnboardingBody,
  type Project,
} from "@gamestudio/protocol";
import { App } from "../src/App";
import {
  registerOnboardingSlot,
  resetOnboardingRegistryForTests,
} from "../src/components/onboarding/registry";
import { ensureBuiltinOnboardingSlotsRegistered } from "../src/components/onboarding/registerBuiltinSlots";
import { searchSettingsCatalog } from "../src/lib/settings-catalog";
import { selectStudioOption } from "./helpers/select-helper";

function createJsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

interface MockBackendOptions {
  onboarding?: Partial<OnboardingState> | "empty";
  mustChangePassword?: boolean;
  providers?: Array<Record<string, unknown>>;
  projects?: Project[];
}

function makeFreshOnboarding(overrides: Partial<OnboardingState> = {}): OnboardingState {
  return {
    version: 1,
    required: true,
    legacyDetected: false,
    startedAt: null,
    completedAt: null,
    skippedAt: null,
    reopenedAt: null,
    currentStep: "welcome",
    steps: createDefaultOnboardingSteps(),
    summary: {},
    updatedAt: null,
    ...overrides,
  };
}

function installMockBackend(options: MockBackendOptions = {}) {
  let currentUser = {
    id: "u-admin",
    username: "admin",
    displayName: "制作人",
    role: "admin",
    isActive: true,
    mustChangePassword: options.mustChangePassword ?? true,
    allProjects: true,
    permissions: [
      "view",
      "discuss",
      "task_manage",
      "project_manage",
      "governance_manage",
      "user_manage",
    ],
    createdAt: 1_765_000_000_000,
    updatedAt: 1_765_000_000_000,
  };

  let onboarding: OnboardingState =
    options.onboarding && options.onboarding !== "empty"
      ? makeFreshOnboarding(options.onboarding)
      : makeFreshOnboarding();

  let settings = {
    dispatcherAgent: "opencode2",
    dispatcherModel: "google-ai-plan/gemini-4-hydrogen",
    workerAgent: "opencode2",
    workerModel: "google-ai-plan/gemini-4-neon",
    outputLanguage: "zh-CN",
    trustLevel: "key_decisions" as const,
    maxAutoHealRounds: 2,
    fastPathEnabled: true,
    tierT1Model: "",
    tierT2Model: "",
    tierT3Model: "",
    dailyBudgetUsd: 12,
    workerStallTimeoutSec: 900,
    evolutionMode: "approval_required" as const,
    maxConcurrentWorkers: 3,
    mergeAutoL0: true,
    mergeStrategy: "no_ff" as const,
    dispatchPreset: "balanced",
    modelFallbackPolicy: { ...DEFAULT_MODEL_FALLBACK_POLICY },
    updatedAt: 1_765_000_000_000,
  };

  const providers = options.providers ?? [
    {
      id: "opencode2",
      displayName: "OpenCode ACP",
      available: true,
      resolvedPath: "/usr/local/bin/opencode",
      version: "2.5.1",
      supportsHttpMcp: true,
      supportsStdioMcp: true,
      defaultModelId: "google-ai-plan/gemini-4-hydrogen",
      models: [
        { id: "google-ai-plan/gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
        { id: "google-ai-plan/gemini-4-neon", name: "Gemini 4 Neon" },
      ],
    },
    {
      id: "antigravity",
      displayName: "Antigravity ACP",
      available: true,
      resolvedPath: "/usr/local/bin/agy",
      version: "1.5.25",
      supportsHttpMcp: false,
      supportsStdioMcp: true,
      defaultModelId: "gemini-4-neon",
      models: [
        { id: "gemini-4-neon", name: "Gemini 4 Neon" },
      ],
    },
    {
      id: "codex",
      displayName: "Codex CLI",
      available: false,
      resolvedPath: null,
      version: null,
      supportsHttpMcp: false,
      supportsStdioMcp: false,
      defaultModelId: null,
      models: [],
      error: "未检测到 codex 可执行文件",
    },
  ];

  const projects: Project[] = [...(options.projects ?? [])];
  const onboardingPatches: PatchOnboardingBody[] = [];
  const settingsPatches: Array<Record<string, unknown>> = [];
  const profilePatches: Array<Record<string, unknown>> = [];
  const passwordCalls: Array<Record<string, unknown>> = [];

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(
        typeof input === "string" ? input : input.toString(),
        "http://127.0.0.1:3900",
      );
      const method = (init?.method ?? "GET").toUpperCase();
      const p = url.pathname;

      if (p === "/api/auth/me" && method === "GET") {
        return createJsonRes({ user: currentUser, producerMemberId: "m-admin" });
      }
      if (p === "/api/auth/me" && method === "PATCH") {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        profilePatches.push(body);
        currentUser = {
          ...currentUser,
          displayName: String(body.displayName ?? currentUser.displayName),
          updatedAt: Date.now(),
        };
        return createJsonRes({ user: currentUser, producerMemberId: "m-admin" });
      }
      if (p === "/api/auth/change-password" && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        passwordCalls.push(body);
        currentUser = {
          ...currentUser,
          mustChangePassword: false,
          updatedAt: Date.now(),
        };
        return createJsonRes({ ok: true, user: currentUser });
      }
      if (p === "/api/onboarding" && method === "GET") {
        if (options.onboarding === "empty") {
          return createJsonRes({});
        }
        return createJsonRes(structuredClone(onboarding));
      }
      if (p === "/api/onboarding" && method === "PATCH") {
        const patch = JSON.parse(String(init?.body ?? "{}")) as PatchOnboardingBody;
        onboardingPatches.push(patch);
        const now = Date.now();
        if (patch.action === "reopen") {
          onboarding = makeFreshOnboarding({
            startedAt: now,
            reopenedAt: now,
            currentStep: patch.currentStep ?? "welcome",
            summary: { ...onboarding.summary, ...patch.summary },
            updatedAt: now,
          });
        } else if (patch.action === "complete") {
          onboarding = {
            ...onboarding,
            required: false,
            completedAt: now,
            reopenedAt: null,
            currentStep: patch.currentStep ?? "finish",
            steps: { ...onboarding.steps, ...patch.steps, finish: "completed" },
            summary: { ...onboarding.summary, ...patch.summary },
            updatedAt: now,
          };
        } else if (patch.action === "skip") {
          onboarding = {
            ...onboarding,
            required: false,
            skippedAt: now,
            completedAt: now,
            reopenedAt: null,
            currentStep: patch.currentStep ?? onboarding.currentStep,
            steps: { ...onboarding.steps, ...patch.steps },
            summary: { ...onboarding.summary, ...patch.summary },
            updatedAt: now,
          };
        } else {
          onboarding = {
            ...onboarding,
            startedAt: onboarding.startedAt ?? now,
            currentStep: patch.currentStep ?? onboarding.currentStep,
            steps: { ...onboarding.steps, ...patch.steps },
            summary: { ...onboarding.summary, ...patch.summary },
            updatedAt: now,
          };
        }
        return createJsonRes(structuredClone(onboarding));
      }
      if (p === "/api/studio/settings" && method === "GET") {
        return createJsonRes({ settings: structuredClone(settings) });
      }
      if (p === "/api/studio/settings" && method === "PATCH") {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        settingsPatches.push(body);
        settings = { ...settings, ...body, updatedAt: Date.now() };
        return createJsonRes({ settings: structuredClone(settings) });
      }
      if (p === "/api/runtime/providers") {
        return createJsonRes({ driverName: "acp", providers });
      }
      if (p === "/api/runtime/model-catalog") {
        const models = providers
          .filter((pr) => Boolean(pr.available))
          .flatMap((pr) =>
            ((pr.models as Array<{ id: string; name: string }>) ?? []).map((m) => ({
              providerId: String(pr.id),
              modelId: m.id,
              displayName: m.name,
              enabled: true,
              capabilities: ["coding"],
              defaultTier: "medium",
              effectiveImageGen: "none",
              overridden: false,
            })),
          );
        return createJsonRes({
          providers,
          models,
          overrides: {},
          dispatchSchemaVersion: 2,
          dispatchPreset: settings.dispatchPreset,
          capabilityPools: {},
          activityRouting: {},
        });
      }
      if (p === "/api/runtime/status") {
        return createJsonRes({
          status: {
            available: true,
            appRunning: true,
            reachable: true,
            driverName: "acp",
            runtimeId: "self-hosted-acp",
            appVersion: "2.5.1",
            hosts: [],
            agents: [],
            providers,
            error: null,
          },
        });
      }
      if (p === "/api/dispatch/projects" && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        const now = Date.now();
        const created: Project = {
          id: "proj-new-1",
          slug: "star-quest",
          name: String(body.name || "星际探索"),
          description: String(body.idea || ""),
          engineType: (body.engineType as Project["engineType"]) || "web",
          priority: 80,
          status: "active",
          defaultWorkspaceMode: "git_worktree",
          baseBranch: "main",
          gitRemote: "origin",
          artifactRetentionDays: 30,
          settings: {},
          createdAt: now,
          updatedAt: now,
        };
        projects.push(created);
        return createJsonRes({
          project: created,
          thread: {
            projectId: created.id,
            status: "idle",
            activeGoal: "",
            latestDigest: "",
            updatedAt: now,
          },
          userMessage: null,
        });
      }
      if (p === "/api/projects") return createJsonRes({ projects });
      if (p === "/api/dispatch/overview") {
        return createJsonRes({ projects: [], pendingDecisions: [] });
      }
      if (p === "/api/inbox") return createJsonRes({ blockers: [], gates: [] });
      if (p === "/api/chats") return createJsonRes({ chats: [] });
      if (p === "/api/skills") return createJsonRes({ skills: [] });
      if (p === "/api/workflows/templates") return createJsonRes({ templates: [] });
      if (p === "/api/workflows/runs") return createJsonRes({ runs: [] });
      if (p === "/api/runners") return createJsonRes({ runners: [] });
      return createJsonRes({});
    }),
  );

  return {
    onboardingPatches,
    settingsPatches,
    profilePatches,
    passwordCalls,
    getOnboarding: () => onboarding,
  };
}

describe("First-Run Onboarding Wizard", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetOnboardingRegistryForTests();
  });

  afterEach(() => {
    cleanup();
    resetOnboardingRegistryForTests();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("opens automatically when required=true and stays closed when required=false or empty payload", async () => {
    installMockBackend({ onboarding: { required: false, legacyDetected: true } });
    const first = render(<App />);
    await screen.findByTestId("account-menu-trigger");
    expect(screen.queryByTestId("onboarding-wizard")).toBeNull();
    first.unmount();

    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    installMockBackend({ onboarding: "empty" });
    const second = render(<App />);
    await screen.findByTestId("account-menu-trigger");
    expect(screen.queryByTestId("onboarding-wizard")).toBeNull();
    second.unmount();

    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    installMockBackend({ onboarding: { required: true, currentStep: "welcome" } });
    render(<App />);
    const wizard = await screen.findByTestId("onboarding-wizard");
    expect(wizard).toHaveAttribute("data-active-step", "welcome");
    expect(screen.getByTestId("onboarding-brand-mark")).toBeInTheDocument();
    expect(screen.getByTestId("onboarding-brand-mark")).not.toHaveClass("gs-brand-mark");
  });

  it("resumes mid-wizard at persisted currentStep", async () => {
    installMockBackend({ onboarding: { required: true, currentStep: "appearance" } });
    render(<App />);
    const wizard = await screen.findByTestId("onboarding-wizard");
    expect(wizard).toHaveAttribute("data-active-step", "appearance");
    expect(screen.getByTestId("onboarding-step-appearance")).toBeInTheDocument();
  });

  it("validates account display name, password length/match, default warning, and modular avatar slot", async () => {
    const mock = installMockBackend({
      onboarding: { required: true, currentStep: "welcome" },
      mustChangePassword: true,
    });
    registerOnboardingSlot("account.avatar", () => (
      <div data-testid="custom-avatar-slot-content">Avatar Ext</div>
    ));

    const user = userEvent.setup();
    render(<App />);
    await screen.findByTestId("onboarding-wizard");

    await user.click(screen.getByTestId("onboarding-next-button"));
    await screen.findByTestId("onboarding-step-account");
    expect(screen.getByTestId("custom-avatar-slot-content")).toBeInTheDocument();
    expect(screen.getByTestId("onboarding-default-password-warning")).toBeInTheDocument();
    expect(screen.getByTestId("onboarding-display-name-input")).toHaveValue("制作人");

    // Edit display name
    const nameInput = screen.getByTestId("onboarding-display-name-input");
    await user.clear(nameInput);
    await user.type(nameInput, "独立游戏人");

    // Short password rejected
    await user.type(screen.getByTestId("onboarding-current-password-input"), "gamestudio");
    await user.type(screen.getByTestId("onboarding-new-password-input"), "123");
    await user.type(screen.getByTestId("onboarding-confirm-password-input"), "123");
    await user.click(screen.getByTestId("onboarding-save-password-button"));
    expect(screen.getByTestId("onboarding-password-error")).toHaveTextContent("至少 6 位");
    expect(mock.passwordCalls).toHaveLength(0);

    // Mismatched password rejected
    await user.clear(screen.getByTestId("onboarding-new-password-input"));
    await user.type(screen.getByTestId("onboarding-new-password-input"), "abcdef");
    await user.clear(screen.getByTestId("onboarding-confirm-password-input"));
    await user.type(screen.getByTestId("onboarding-confirm-password-input"), "abcdeg");
    await user.click(screen.getByTestId("onboarding-save-password-button"));
    expect(screen.getByTestId("onboarding-password-error")).toHaveTextContent("不一致");
    expect(mock.passwordCalls).toHaveLength(0);

    // Valid password succeeds and clears warning
    await user.clear(screen.getByTestId("onboarding-confirm-password-input"));
    await user.type(screen.getByTestId("onboarding-confirm-password-input"), "abcdef");
    await user.click(screen.getByTestId("onboarding-save-password-button"));
    await screen.findByTestId("onboarding-password-success");
    expect(mock.passwordCalls).toHaveLength(1);
    expect(screen.queryByTestId("onboarding-default-password-warning")).toBeNull();

    // Advance saves display name
    await user.click(screen.getByTestId("onboarding-next-button"));
    await screen.findByTestId("onboarding-step-runtime");
    expect(mock.profilePatches).toEqual([{ displayName: "独立游戏人" }]);
  });

  it("walks runtime detection, theme/language, project skip, finish persistence, and settings rerun", async () => {
    const mock = installMockBackend({
      onboarding: { required: true, currentStep: "runtime" },
      mustChangePassword: false,
    });
    const user = userEvent.setup();
    render(<App />);

    // Step 3: Runtime
    await screen.findByTestId("onboarding-step-runtime");
    await screen.findByTestId("onboarding-provider-card-opencode2");
    expect(screen.getByTestId("onboarding-provider-card-codex")).toBeDisabled();
    expect(screen.getByTestId("onboarding-runtime-summary")).toHaveTextContent("2 个可用 CLI");

    await user.click(screen.getByTestId("onboarding-provider-card-antigravity"));
    await user.click(screen.getByTestId("onboarding-next-button"));
    await waitFor(() => {
      expect(mock.settingsPatches).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            dispatchSchemaVersion: 3,
            modelPool: expect.objectContaining({
              entries: expect.arrayContaining([
                expect.objectContaining({
                  providerId: "antigravity",
                  modelId: "gemini-4-neon",
                }),
              ]),
            }),
          }),
        ]),
      );
    });

    // Step 4: Appearance
    await screen.findByTestId("onboarding-step-appearance");
    expect(screen.getByTestId("settings-theme-preview")).toBeInTheDocument();
    await user.click(screen.getByTestId("settings-theme-select"));
    const themeListbox = await screen.findByTestId("settings-theme-listbox");
    await user.click(within(themeListbox).getByTestId("settings-theme-option-nord"));
    await waitFor(() => {
      expect(document.documentElement.dataset.studioTheme).toBe("nord");
    });
    await selectStudioOption(
      user,
      screen.getByTestId("onboarding-language-select"),
      "en",
    );
    await waitFor(() => {
      expect(mock.settingsPatches).toEqual(
        expect.arrayContaining([{ outputLanguage: "en" }]),
      );
    });
    await user.click(screen.getByTestId("onboarding-next-button"));

    // Step 5: Project
    await screen.findByTestId("onboarding-step-project");
    expect(screen.getByTestId("onboarding-create-project-button")).toBeInTheDocument();
    expect(screen.getByTestId("onboarding-import-project-button")).toBeInTheDocument();
    await user.click(screen.getByTestId("onboarding-create-project-button"));
    await screen.findByTestId("create-project-modal");
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByTestId("create-project-modal")).toBeNull();
    });
    await user.click(screen.getByTestId("onboarding-skip-project-button"));

    // Step 6: Finish
    await screen.findByTestId("onboarding-step-finish");
    expect(screen.getByTestId("onboarding-summary-card")).toHaveTextContent("antigravity");
    await user.click(screen.getByTestId("onboarding-finish-button"));
    await waitFor(() => {
      expect(screen.queryByTestId("onboarding-wizard")).toBeNull();
    });
    expect(mock.onboardingPatches.some((p) => p.action === "complete")).toBe(true);

    // Search catalog & Settings rerun entry
    const catalogHits = searchSettingsCatalog("启动引导");
    expect(
      catalogHits.some(
        (h) =>
          h.sectionId === "general" &&
          h.anchorId === "settings-onboarding-section",
      ),
    ).toBe(true);

    await user.click(await screen.findByTestId("account-menu-trigger"));
    const menu = await screen.findByTestId("account-menu-popover");
    await user.click(within(menu).getByTestId("nav-settings"));
    await screen.findByTestId("studio-settings-view");
    await user.click(screen.getByTestId("settings-rerun-onboarding-button"));

    const reopenedWizard = await screen.findByTestId("onboarding-wizard");
    expect(reopenedWizard).toHaveAttribute("data-active-step", "welcome");
    expect(mock.onboardingPatches.some((p) => p.action === "reopen")).toBe(true);
  });

  it("shows static install guide when 0 CLI providers are detected and supports skipping anytime with Escape", async () => {
    const mock = installMockBackend({
      onboarding: { required: true, currentStep: "runtime" },
      providers: [
        {
          id: "opencode2",
          displayName: "OpenCode ACP",
          available: false,
          resolvedPath: null,
          version: null,
          supportsHttpMcp: false,
          supportsStdioMcp: false,
          defaultModelId: null,
          models: [],
          error: "missing",
        },
      ],
    });
    const user = userEvent.setup();
    render(<App />);

    await screen.findByTestId("onboarding-step-runtime");
    await screen.findByTestId("onboarding-runtime-install-guide");
    expect(screen.getByTestId("onboarding-runtime-summary")).toHaveTextContent(
      "暂未检测到可用的本地 ACP CLI",
    );

    // Escape toggles skip confirm
    fireEvent.keyDown(window, { key: "Escape" });
    await screen.findByTestId("onboarding-skip-confirm");
    await user.click(screen.getByTestId("onboarding-skip-confirm-button"));
    await waitFor(() => {
      expect(screen.queryByTestId("onboarding-wizard")).toBeNull();
    });
    expect(mock.onboardingPatches.some((p) => p.action === "skip")).toBe(true);
  });

  it("supports collapsed optional password form when password already updated and back navigation", async () => {
    installMockBackend({
      onboarding: { required: true, currentStep: "account" },
      mustChangePassword: false,
    });
    const user = userEvent.setup();
    render(<App />);

    await screen.findByTestId("onboarding-step-account");
    expect(screen.queryByTestId("onboarding-default-password-warning")).toBeNull();
    expect(screen.queryByTestId("onboarding-current-password-input")).toBeNull();
    await user.click(screen.getByTestId("onboarding-toggle-optional-password"));
    expect(screen.getByTestId("onboarding-current-password-input")).toBeInTheDocument();

    // Back button returns to Welcome
    await user.click(screen.getByTestId("onboarding-back-button"));
    expect(screen.getByTestId("onboarding-wizard")).toHaveAttribute(
      "data-active-step",
      "welcome",
    );
  });

  it("allows skipping default password update while showing reminder and renders cleanly at mobile 390x844", async () => {
    const prevWidth = window.innerWidth;
    const prevHeight = window.innerHeight;
    Object.defineProperty(window, "innerWidth", { value: 390, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 844, configurable: true });
    try {
      const mock = installMockBackend({
        onboarding: { required: true, currentStep: "account" },
        mustChangePassword: true,
      });
      const user = userEvent.setup();
      render(<App />);

      await screen.findByTestId("onboarding-step-account");
      expect(screen.getByTestId("onboarding-default-password-warning")).toBeInTheDocument();
      await user.click(screen.getByTestId("onboarding-step-skip-button"));
      await screen.findByTestId("onboarding-step-runtime");
      expect(
        mock.onboardingPatches.some(
          (p) => p.steps?.account === "skipped",
        ),
      ).toBe(true);
    } finally {
      Object.defineProperty(window, "innerWidth", { value: prevWidth, configurable: true });
      Object.defineProperty(window, "innerHeight", { value: prevHeight, configurable: true });
    }
  });

  it("shows created project card and persists project summary when creating a project in step 5", async () => {
    const mock = installMockBackend({
      onboarding: { required: true, currentStep: "project" },
      mustChangePassword: false,
    });
    const user = userEvent.setup();
    render(<App />);

    await screen.findByTestId("onboarding-step-project");
    await user.click(screen.getByTestId("onboarding-create-project-button"));
    const modal = await screen.findByTestId("create-project-modal");
    const textarea = modal.querySelector("textarea")!;
    await user.type(textarea, "做一个横版像素动作冒险游戏");
    await user.click(within(modal).getByRole("button", { name: "创建游戏并进入总控对话" }));

    const createdCard = await screen.findByTestId("onboarding-created-project-card");
    expect(createdCard).toHaveTextContent("星际探索");

    await user.click(screen.getByTestId("onboarding-next-button"));
    await screen.findByTestId("onboarding-step-finish");
    expect(screen.getByTestId("onboarding-summary-card")).toHaveTextContent("星际探索");
    await waitFor(() => {
      expect(
        mock.onboardingPatches.some(
          (p) =>
            p.summary?.createdProjectId === "proj-new-1" &&
            p.summary?.createdProjectName === "星际探索",
        ),
      ).toBe(true);
    });
  });

  it("wires built-in account.avatar and project.orgTemplate slots cleanly", async () => {
    installMockBackend({
      onboarding: { required: true, currentStep: "account" },
      mustChangePassword: false,
    });
    ensureBuiltinOnboardingSlotsRegistered();
    const user = userEvent.setup();
    render(<App />);

    await screen.findByTestId("onboarding-step-account");
    expect(await screen.findByTestId("avatar-picker")).toBeInTheDocument();

    await user.click(screen.getByTestId("onboarding-next-button"));
    await screen.findByTestId("onboarding-step-runtime");
    await user.click(screen.getByTestId("onboarding-next-button"));
    await screen.findByTestId("onboarding-step-appearance");
    await user.click(screen.getByTestId("onboarding-next-button"));
    await screen.findByTestId("onboarding-step-project");
    expect(await screen.findByTestId("onboarding-org-template-picker")).toBeInTheDocument();
    expect(screen.getByTestId("onboarding-org-template-select")).toBeInTheDocument();
  });
});
