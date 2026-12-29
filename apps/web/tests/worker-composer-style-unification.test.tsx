import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Project, User, WorkerStreamEntry } from "@gamestudio/protocol";
import { WorkerLiveChatPanel } from "../src/components/WorkerLiveChatPanel";
import { TaskChatPanel } from "../src/components/TaskChatPanel";
import { StudioGlobalDispatcherChatView } from "../src/components/StudioGlobalDispatcherChatView";
import { StudioProvider } from "../src/lib/store";

class MockWebSocket {
  readyState = 1;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;

  constructor(public readonly url: string) {
    queueMicrotask(() => {
      this.onopen?.(new Event("open"));
    });
  }

  send(): void {}
  close(): void {
    this.readyState = 3;
  }
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeSampleEntries(): WorkerStreamEntry[] {
  const now = 1_765_500_000_000;
  return [
    {
      id: "wse-msg-1",
      ticketId: "tkt-art",
      assignmentId: "asg-1",
      seq: 1,
      role: "assistant",
      kind: "assistant_message",
      subject: "message",
      body: "已完成森林主视觉调整。",
      streaming: false,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

function installStudioProviderFetchMock() {
  const now = 1_765_500_000_000;
  const user: User = {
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
  };
  const project: Project = {
    id: "proj-gs",
    slug: "gamestudio",
    name: "GameStudio",
    description: "AI 工作台",
    engineType: "web",
    priority: 100,
    status: "active",
    defaultWorkspaceMode: "git_worktree",
    baseBranch: "main",
    gitRemote: "origin",
    artifactRetentionDays: 30,
    settings: {},
    createdAt: now,
    updatedAt: now,
  };

  vi.stubGlobal("WebSocket", MockWebSocket);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const rawUrl = typeof input === "string" ? input : input.toString();
    const url = new URL(rawUrl, "http://127.0.0.1:3900");
    const pathname = url.pathname;

    if (pathname === "/api/auth/me") {
      return jsonResponse({ user, producerMemberId: "member-producer" });
    }
    if (pathname === "/api/projects") {
      return jsonResponse({ projects: [project] });
    }
    if (pathname === "/api/dispatch/overview") {
      return jsonResponse({
        projects: [],
        pendingDecisions: [],
        pendingEvolutionCount: 0,
        pendingEvolutions: [],
      });
    }
    if (pathname === "/api/studio/settings") {
      return jsonResponse({
        settings: {
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          workerAgent: "opencode2",
          workerModel: "",
          trustLevel: "key_decisions",
          maxAutoHealRounds: 2,
          fastPathEnabled: true,
          tierT1Model: "",
          tierT2Model: "",
          tierT3Model: "",
          dailyBudgetUsd: 0,
          workerStallTimeoutSec: 900,
          evolutionMode: "approval_required",
          maxConcurrentWorkers: 3,
          mergeAutoL0: true,
          mergeStrategy: "no_ff",
          updatedAt: now,
        },
      });
    }
    if (pathname === "/api/runtime/status") {
      return jsonResponse({
        status: {
          available: true,
          appRunning: true,
          reachable: true,
          driverName: "acp",
          runtimeId: "acp",
          appVersion: "1.0.0",
          hosts: [],
          agents: [],
          providers: [],
        },
      });
    }
    if (pathname === "/api/runtime/usage") {
      return jsonResponse({ usage: null });
    }
    if (pathname === "/api/dispatch/global") {
      return jsonResponse({
        thread: {
          id: "global",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          effectiveDispatcherAgent: "opencode2",
          effectiveDispatcherModel: null,
          effectiveDispatcherModelLabel: "默认模型",
          status: "idle",
          activeGoal: "",
          latestDigest: "",
          lastError: null,
          createdAt: now,
          updatedAt: now,
        },
        messages: [],
        messagePagination: {
          totalCount: 0,
          hasMoreOlder: false,
          hasMoreNewer: false,
          oldestCursor: null,
          newestCursor: null,
        },
        userMessageOutline: [],
        activeTickets: [],
      });
    }
    if (pathname === "/api/tasks/task-1/messages") {
      return jsonResponse({ items: [], nextCursor: null });
    }
    return jsonResponse({
      skills: [],
      roles: [],
      members: [],
      runners: [],
      locks: [],
      templates: [],
      runs: [],
      discussions: [],
      blockers: [],
      gates: [],
      tasks: [],
    });
  });
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Worker & Secondary Chat Composer Style Unification (TDD)", () => {
  it("unifies WorkerLiveChatPanel canvas composer with floating .gs-composer card, borderless textarea, single send path, bottom-left meta footer, and sendShortcut support", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();

    const { rerender } = render(
      <WorkerLiveChatPanel
        projectId="proj-3db"
        variant="canvas"
        hideHeaderContext
        taskTitle="画面风格统一"
        roleLabel="美术视觉"
        jobStatus="running"
        runtimeMetaLabel="opencode2 · Gemini 4 Neon"
        elapsedLabel="12s"
        entries={makeSampleEntries()}
        rawLogs={[]}
        loading={false}
        liveActivity={null}
        canSendMessage={true}
        cannotSendReason={null}
        showComposer={true}
        draftText="请把下方风格统一"
        onDraftChange={vi.fn()}
        sending={false}
        onSend={onSend}
        sendShortcut="enter"
      />,
    );

    const panel = screen.getByTestId("worker-live-chat-panel");
    expect(panel.className).toContain("bg-[var(--page-canvas,var(--gs-bg))]");
    expect(panel.className.split(/\s+/)).not.toContain("bg-[var(--gs-bg)]");
    expect(screen.getByTestId("worker-chat-stream").className).toContain("sm:px-6");

    const composerWrapper = screen.getByTestId("worker-chat-composer");
    expect(composerWrapper.className).toContain("bg-transparent");
    expect(composerWrapper.className).not.toContain("border-t");
    expect(composerWrapper.className).not.toContain("bg-[var(--gs-composer)]");

    const shell = within(composerWrapper).getByTestId(
      "worker-chat-composer-shell",
    );
    expect(shell.className).toContain("gs-unified-composer");
    expect(shell.className).toContain("gs-composer");
    expect(shell.className).toContain("gs-mobile-composer-shell");
    expect(shell.className).toContain("max-w-[760px]");
    expect(shell.className).toContain("rounded-xl");

    const textarea = within(shell).getByTestId("drawer-steer-input");
    expect(textarea.className).toContain("bg-transparent");
    expect(textarea.className).not.toContain("gs-input");
    expect(textarea.className.split(/\s+/)).not.toContain("border");
    expect(textarea.getAttribute("placeholder") ?? "").not.toContain(
      "Shift+Enter",
    );

    expect(
      within(shell).queryByTestId("drawer-steer-interrupt-toggle"),
    ).toBeNull();
    const statusStrip = screen.getByTestId("worker-session-status-strip");
    expect(statusStrip).toHaveTextContent("opencode2 · Gemini 4 Neon");
    expect(statusStrip).toHaveTextContent("已用 12s");

    const sendBtn = within(shell).getByTestId("drawer-steer-send");
    expect(sendBtn.className).toContain("gs-unified-send-btn");
    expect(sendBtn.className).toContain("gs-btn-primary");
    expect(sendBtn.textContent?.trim()).toBe("");
    expect(sendBtn.querySelector('svg[data-studio-icon="arrow-up"]')).not.toBeNull();

    textarea.focus();
    await user.keyboard("{Enter}");
    expect(onSend).toHaveBeenCalledTimes(1);

    // Test mod_enter shortcut
    rerender(
      <WorkerLiveChatPanel
        projectId="proj-3db"
        variant="canvas"
        hideHeaderContext
        taskTitle="画面风格统一"
        roleLabel="美术视觉"
        jobStatus="running"
        runtimeMetaLabel="opencode2 · Gemini 4 Neon"
        elapsedLabel="15s"
        entries={makeSampleEntries()}
        rawLogs={[]}
        loading={false}
        liveActivity={null}
        canSendMessage={true}
        cannotSendReason={null}
        showComposer={true}
        draftText="使用快捷键发送"
        onDraftChange={vi.fn()}
        sending={false}
        onSend={onSend}
        sendShortcut="mod_enter"
      />,
    );

    const modTextarea = screen.getByTestId("drawer-steer-input");
    modTextarea.focus();
    await user.keyboard("{Enter}");
    expect(onSend).toHaveBeenCalledTimes(1);
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    expect(onSend).toHaveBeenCalledTimes(2);

    // Read-only state remains inside the unified floating composer shell
    rerender(
      <WorkerLiveChatPanel
        projectId="proj-3db"
        variant="canvas"
        hideHeaderContext
        taskTitle="画面风格统一"
        roleLabel="美术视觉"
        jobStatus="completed"
        runtimeMetaLabel="opencode2 · Gemini 4 Neon"
        elapsedLabel="20s"
        entries={makeSampleEntries()}
        rawLogs={[]}
        loading={false}
        liveActivity={null}
        canSendMessage={false}
        cannotSendReason="该 Worker 会话已结束，当前为只读回看"
        showComposer={true}
        draftText=""
        onDraftChange={vi.fn()}
        sending={false}
        onSend={vi.fn()}
      />,
    );

    const readOnlyShell = screen.getByTestId("worker-chat-composer-shell");
    expect(within(readOnlyShell).getByTestId("drawer-steer-input")).toBeDisabled();
    expect(within(readOnlyShell).getByTestId("drawer-steer-send")).toBeDisabled();
    expect(readOnlyShell).toHaveTextContent("该 Worker 会话已结束，当前为只读回看");
  });

  it("unifies WorkerLiveChatPanel drawer variant composer without outer border-t slab, nested input border, or redundant interrupt toggle", () => {
    render(
      <WorkerLiveChatPanel
        projectId="proj-3db"
        variant="drawer"
        hideHeaderContext
        taskTitle="画面风格统一"
        roleLabel="美术视觉"
        jobStatus="running"
        entries={makeSampleEntries()}
        rawLogs={[]}
        loading={false}
        liveActivity={null}
        canSendMessage={true}
        cannotSendReason={null}
        showComposer={true}
        draftText=""
        onDraftChange={vi.fn()}
        sending={false}
        onSend={vi.fn()}
      />,
    );

    const composerWrapper = screen.getByTestId("worker-chat-composer");
    expect(composerWrapper.className).toContain("bg-transparent");
    expect(composerWrapper.className).not.toContain("border-t");
    expect(composerWrapper.className).not.toContain("bg-[var(--gs-composer)]");

    const shell = within(composerWrapper).getByTestId(
      "worker-chat-composer-shell",
    );
    expect(shell.className).toContain("gs-unified-composer");
    expect(shell.className).toContain("gs-composer");
    expect(shell.className).toContain("rounded-xl");

    const textarea = within(shell).getByTestId("drawer-steer-input");
    expect(textarea.className).toContain("bg-transparent");
    expect(textarea.className).not.toContain("gs-input");

    expect(
      within(shell).queryByTestId("drawer-steer-interrupt-toggle"),
    ).toBeNull();
    expect(within(shell).getByTestId("drawer-steer-send")).toBeInTheDocument();
  });

  it("unifies TaskChatPanel composer into floating .gs-composer card without gs-input or gs-callout-warning", async () => {
    installStudioProviderFetchMock();
    render(
      <StudioProvider>
        <TaskChatPanel taskId="task-1" taskTitle="风格统一" />
      </StudioProvider>,
    );

    const shell = await screen.findByTestId("task-chat-composer-shell");
    expect(shell.className).toContain("gs-unified-composer");
    expect(shell.className).toContain("gs-composer");
    expect(shell.className).toContain("rounded-xl");

    const textarea = within(shell).getByLabelText("发送指令给 Agent");
    expect(textarea.className).toContain("bg-transparent");
    expect(textarea.className).not.toContain("gs-input");

    const plusBtn = within(shell).getByTestId("task-chat-plus-trigger-btn");
    expect(within(shell).queryByRole("button", { name: /立即中断转向/ })).toBeNull();
    await userEvent.click(plusBtn);
    const interruptItem = await screen.findByRole("menuitemcheckbox", {
      name: /立即中断转向/,
    });
    expect(interruptItem.className).not.toContain("gs-callout-warning");
    expect(interruptItem.tagName).toBe("BUTTON");
  });

  it("unifies StudioGlobalDispatcherChatView composer into borderless floating .gs-composer rounded-xl card", async () => {
    installStudioProviderFetchMock();
    render(
      <StudioProvider>
        <StudioGlobalDispatcherChatView />
      </StudioProvider>,
    );

    const shell = await screen.findByTestId("global-composer-shell");
    expect(shell.className).toContain("gs-composer");
    expect(shell.className).toContain("gs-mobile-composer-shell");
    expect(shell.className).toContain("rounded-xl");

    const outerWrapper = shell.parentElement?.parentElement;
    expect(outerWrapper?.className ?? "").not.toContain("border-t");
  });
});
