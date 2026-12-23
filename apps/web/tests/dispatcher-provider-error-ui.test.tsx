import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Project, ServerToWebEvent, User } from "@gamestudio/protocol";
import { ProjectDispatcherChatView } from "../src/components/ProjectDispatcherChatView";
import { StudioGlobalDispatcherChatView } from "../src/components/StudioGlobalDispatcherChatView";
import type {
  DispatchMessage,
  ProjectDispatchState,
  StudioGlobalDispatchMessage,
  StudioGlobalDispatchState,
} from "../src/lib/api";
import { StudioProvider, useStudio } from "../src/lib/store";

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  readyState = 0;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;

  constructor(public readonly url: string) {
    MockWebSocket.instances.push(this);
    queueMicrotask(() => {
      this.readyState = 1;
      this.onopen?.(new Event("open"));
    });
  }
  send(): void {}
  close(): void {
    this.readyState = 3;
    this.onclose?.(new CloseEvent("close"));
  }
  emitEvent(event: ServerToWebEvent): void {
    this.onmessage?.(new MessageEvent("message", { data: JSON.stringify(event) }));
  }
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function SettingsProbe() {
  const { activeTab, settingsSection } = useStudio();
  return (
    <div data-testid="settings-probe">
      {activeTab}:{settingsSection}
    </div>
  );
}

function makeUser(now = 1_765_500_000_000): User {
  return {
    id: "user-producer",
    username: "producer",
    displayName: "制作人",
    role: "producer",
    isActive: true,
    mustChangePassword: false,
    allProjects: true,
    permissions: [
      "view",
      "discuss",
      "task_manage",
      "review_approve",
      "capability_manage",
      "project_manage",
      "governance_manage",
      "user_manage",
    ],
    projectAccess: [],
    createdAt: now,
    updatedAt: now,
  };
}

function makeProject(now = 1_765_500_000_000): Project {
  return {
    id: "proj-err",
    slug: "proj-err",
    name: "Error UI QA",
    description: "Error card UI test project",
    engineType: "web",
    priority: 1,
    status: "active",
    defaultWorkspaceMode: "git_worktree",
    baseBranch: "main",
    gitRemote: "origin",
    artifactRetentionDays: 30,
    settings: {},
    createdAt: now,
    updatedAt: now,
  };
}

function installHarness(options: {
  projectMessages: DispatchMessage[];
  globalMessages: StudioGlobalDispatchMessage[];
}) {
  const now = 1_765_500_000_000;
  const user = makeUser(now);
  const project = makeProject(now);
  const projectState: ProjectDispatchState = {
    thread: {
      projectId: project.id,
      orcaEnvironment: "local",
      orcaRepoId: null,
      orcaRepoPath: "/tmp/proj-err",
      orcaRunId: null,
      dispatcherAgent: "opencode2",
      dispatcherModel: "",
      effectiveDispatcherAgent: "opencode2",
      effectiveDispatcherModel: null,
      effectiveDispatcherModelLabel: "默认模型",
      status: "error",
      activeGoal: "",
      latestDigest: "",
      lastError: "当前免费模型额度已用完",
      createdAt: now,
      updatedAt: now,
    },
    messages: options.projectMessages,
    messagePagination: {
      totalCount: options.projectMessages.length,
      hasMoreOlder: false,
      hasMoreNewer: false,
      oldestCursor: options.projectMessages[0]?.id ?? null,
      newestCursor: options.projectMessages[options.projectMessages.length - 1]?.id ?? null,
    },
    userMessageOutline: [],
    jobs: [],
    skills: [],
    pendingDecisionIds: [],
  };
  const globalState: StudioGlobalDispatchState = {
    thread: {
      id: "global",
      dispatcherAgent: "opencode2",
      dispatcherModel: "",
      effectiveDispatcherAgent: "opencode2",
      effectiveDispatcherModel: null,
      effectiveDispatcherModelLabel: "默认模型",
      status: "error",
      activeGoal: "",
      latestDigest: "",
      lastError: "当前免费模型额度已用完",
      createdAt: now,
      updatedAt: now,
    },
    messages: options.globalMessages,
    messagePagination: {
      totalCount: options.globalMessages.length,
      hasMoreOlder: false,
      hasMoreNewer: false,
      oldestCursor: options.globalMessages[0]?.id ?? null,
      newestCursor: options.globalMessages[options.globalMessages.length - 1]?.id ?? null,
    },
    userMessageOutline: [],
    activeTickets: [],
  };

  vi.stubGlobal("WebSocket", MockWebSocket);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const rawUrl = typeof input === "string" ? input : input.toString();
    const url = new URL(rawUrl, "http://127.0.0.1:3900");
    const pathname = url.pathname;
    if (pathname === "/api/auth/me") return jsonResponse({ user, producerMemberId: "m-1" });
    if (pathname === "/api/projects") return jsonResponse({ projects: [project] });
    if (pathname === "/api/dispatch/overview") {
      return jsonResponse({
        projects: [],
        pendingDecisions: [],
        pendingEvolutionCount: 0,
        pendingEvolutions: [],
      });
    }
    if (pathname === `/api/projects/${project.id}/dispatch`) return jsonResponse(projectState);
    if (pathname === `/api/projects/${project.id}/skills`) return jsonResponse({ skills: [] });
    if (pathname === "/api/dispatch/global") return jsonResponse(globalState);
    if (pathname === "/api/studio/settings") {
      return jsonResponse({
        settings: {
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          workerAgent: "opencode2",
          workerModel: "",
          trustLevel: "key_decisions",
          maxAutoHealRounds: 2,
        },
      });
    }
    if (pathname === "/api/runtime/status") {
      return jsonResponse({
        available: true,
        appRunning: true,
        reachable: true,
        driverName: "acp",
        runtimeId: "local",
        appVersion: "0.6.2",
        hosts: [],
        agents: [],
        providers: [],
      });
    }
    if (pathname.endsWith("/org/members")) return jsonResponse({ members: [] });
    if (pathname.endsWith("/work-items")) return jsonResponse({ items: [] });
    if (pathname.endsWith("/dag")) return jsonResponse({ tasks: [] });
    return jsonResponse({});
  });
}

describe("Dispatcher provider quota/auth error card UI (TDD)", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("renders switch-model action button on project quota/auth errors and hides it on generic errors", async () => {
    const now = 1_765_500_000_000;
    installHarness({
      projectMessages: [
        {
          id: "pm-quota",
          projectId: "proj-err",
          role: "system",
          kind: "error",
          contentMd:
            "总控调度异常：当前免费模型（opencode/big-pickle）额度已用完，无法继续调度。请在「设置 → CLI 与模型」中切换至已认证模型/订阅后重试。",
          payload: { category: "free_quota_exhausted", actionHint: "switch_model" },
          status: "sent",
          decisionChoice: null,
          createdAt: now,
          resolvedAt: null,
        },
        {
          id: "pm-generic",
          projectId: "proj-err",
          role: "system",
          kind: "error",
          contentMd: "总控调度异常：普通未知错误",
          payload: { category: "execution_failed" },
          status: "sent",
          decisionChoice: null,
          createdAt: now + 1000,
          resolvedAt: null,
        },
      ],
      globalMessages: [],
    });

    const user = userEvent.setup();
    render(
      <StudioProvider>
        <SettingsProbe />
        <ProjectDispatcherChatView />
      </StudioProvider>,
    );

    const quotaCard = await screen.findByText(/当前免费模型（opencode\/big-pickle）额度已用完/);
    const quotaRow = quotaCard.closest("[data-message-id='pm-quota']")!;
    const btn = within(quotaRow as HTMLElement).getByTestId("error-open-model-settings-button");
    expect(btn).toHaveTextContent("前往模型设置");

    const genericText = screen.getByText(/普通未知错误/);
    const genericRow = genericText.closest("[data-message-id='pm-generic']")!;
    expect(
      within(genericRow as HTMLElement).queryByTestId("error-open-model-settings-button"),
    ).toBeNull();

    await user.click(btn);
    expect(screen.getByTestId("settings-probe").textContent).toBe("settings:models");
  });

  it("renders switch-model action button on global coordinator quota/auth errors and opens models settings", async () => {
    const now = 1_765_500_000_000;
    installHarness({
      projectMessages: [],
      globalMessages: [
        {
          id: "gm-auth",
          role: "system",
          kind: "error",
          contentMd: "通用总控调度异常：当前模型认证失败（API Key 无效或登录已过期）。",
          payload: { category: "fatal_auth", actionHint: "switch_model" },
          targetProjectIds: [],
          linkedProjectId: null,
          linkedProjectMessageId: null,
          status: "sent",
          decisionChoice: null,
          createdAt: now,
          resolvedAt: null,
        },
        {
          id: "gm-guard",
          role: "system",
          kind: "error",
          contentMd: "系统守卫拦截提示",
          payload: { boundaryBlocked: true },
          targetProjectIds: [],
          linkedProjectId: null,
          linkedProjectMessageId: null,
          status: "sent",
          decisionChoice: null,
          createdAt: now + 1000,
          resolvedAt: null,
        },
      ],
    });

    const user = userEvent.setup();
    render(
      <StudioProvider>
        <SettingsProbe />
        <StudioGlobalDispatcherChatView />
      </StudioProvider>,
    );

    const authCard = await screen.findByTestId("global-msg-gm-auth");
    const btn = within(authCard).getByTestId("error-open-model-settings-button");
    expect(btn).toHaveTextContent("前往模型设置");

    const guardCard = screen.getByTestId("global-msg-gm-guard");
    expect(within(guardCard).queryByTestId("error-open-model-settings-button")).toBeNull();

    await user.click(btn);
    expect(screen.getByTestId("settings-probe").textContent).toBe("settings:models");
  });
});
