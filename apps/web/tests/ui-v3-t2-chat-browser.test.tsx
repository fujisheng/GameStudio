import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BUILTIN_BROWSER_API_PREFIX,
  BUILTIN_BROWSER_PLUGIN_ID,
  BUILTIN_BROWSER_USER_SPACE_ID,
  type BuiltinBrowserStatusResponse,
  type OrgMessage,
  type ProjectOrgMember,
} from "@gamestudio/protocol";
import { ComposerAttachmentBar } from "../src/components/chat/ComposerAttachmentBar";
import { UnifiedChatComposer } from "../src/components/chat/UnifiedChatComposer";
import { UnifiedChatHeader } from "../src/components/chat/UnifiedChatHeader";
import { OrgThreadsPanel } from "../src/components/team/OrgThreadsPanel";
import { GroupChatView } from "../src/components/v3/comm/GroupChatView";
import { MemberChatView } from "../src/components/v3/comm/MemberChatView";
import { ThreadRepliesPane } from "../src/components/v3/comm/ThreadRepliesPane";
import type { OrgThreadV3 } from "../src/lib/api-v3/threads";
import { builtinBrowserToolPlugin } from "../src/lib/plugins/browser";
import { BrowserWorkspace } from "../src/lib/plugins/browser/BrowserWorkspace";
import { RightDockActionsContext, type RightDockActionsContextValue } from "../src/lib/right-dock";
import { StudioContext, type StudioContextValue } from "../src/lib/store";

let mockIsCapacitor = false;
const mockSetCommSelection = vi.fn();
const mockSetWorkspaceMode = vi.fn();

vi.mock("../src/lib/runtime", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/runtime")>();
  return {
    ...actual,
    isCapacitorRuntime: () => mockIsCapacitor,
  };
});

vi.mock("../src/lib/v3/workspace-context", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/v3/workspace-context")>();
  return {
    ...actual,
    useOptionalWorkspaceV3: () => ({
      workspaceMode: "team",
      commSelection: { kind: "supervisor" },
      setCommSelection: mockSetCommSelection,
      setWorkspaceMode: mockSetWorkspaceMode,
    }),
  };
});

class MockWebSocket {
  readyState = 1;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;

  constructor(_url: string) {
    queueMicrotask(() => this.onopen?.(new Event("open")));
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

function makeBrowserStatus(
  overrides: Partial<BuiltinBrowserStatusResponse> = {},
): BuiltinBrowserStatusResponse {
  return {
    pluginId: BUILTIN_BROWSER_PLUGIN_ID,
    pluginInstalled: true,
    pluginEnabled: true,
    running: true,
    status: "running",
    error: null,
    instanceId: "inst-t2",
    cdpWsUrl: null,
    profileDir: "/tmp/gs-browser-profile",
    profileSizeBytes: 2048,
    mode: "headless",
    watchedSpaceId: BUILTIN_BROWSER_USER_SPACE_ID,
    runtime: {
      status: "ready",
      ready: true,
      engine: "chrome",
      managedDir: "/tmp/gs-browser-runtime",
      executablePath: "/tmp/chrome",
      version: "130.0",
      platform: "mac-arm64",
      channel: "Stable",
      source: "official",
      progressPercent: 100,
      downloadedBytes: 0,
      totalBytes: 0,
      error: null,
      isolationNote: "isolated",
    },
    activeTabId: "tab-1",
    tabs: [
      {
        id: "tab-1",
        title: "GameStudio",
        url: "https://gamestudio.dev",
        active: true,
        loading: false,
        canGoBack: false,
        canGoForward: false,
      },
    ],
    viewport: {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      preset: "desktop",
    },
    screencastActive: false,
    connectedClients: 0,
    consoleCount: 0,
    cli: {
      enabled: true,
      autoInjectWorkerCli: true,
      commandName: "gs-browser",
      agentEndpointPath: "/agent/browser/rpc",
      shareUserSessionByDefault: true,
    },
    ...overrides,
  };
}

function makeMember(overrides: Partial<ProjectOrgMember> = {}): ProjectOrgMember {
  return {
    id: "pm-1",
    projectId: "proj-1",
    memberId: "member-alice",
    kind: "ai_bot",
    displayName: "林晓",
    slug: "alice",
    orgRole: "developer",
    title: "核心程序",
    department: "工程",
    avatarSeed: "seed-alice",
    enabled: true,
    reportsToMemberId: null,
    budgetUsdDaily: 0,
    settings: {},
    createdAt: 1_765_500_000_000,
    updatedAt: 1_765_500_000_000,
    ...overrides,
  } as ProjectOrgMember;
}

function makeThread(overrides: Partial<OrgThreadV3> = {}): OrgThreadV3 {
  return {
    id: "thread-grp-1",
    projectId: "proj-1",
    kind: "channel",
    title: "核心开发群",
    isPrivate: false,
    participants: ["member-me", "member-alice"],
    ownerMemberId: "member-me",
    archivedAt: null,
    unreadCount: 0,
    createdAt: 1_765_500_000_000,
    updatedAt: 1_765_500_000_000,
    ...overrides,
  } as OrgThreadV3;
}

function makeMessage(overrides: Partial<OrgMessage> = {}): OrgMessage {
  return {
    id: "msg-1",
    projectId: "proj-1",
    threadId: "thread-grp-1",
    msgType: "chat",
    subject: "",
    bodyMd: "参考文档 https://example.com/t2-doc 请 @林晓 帮忙看一下。",
    authorMemberId: "member-alice",
    authorDisplayName: "林晓",
    authorKind: "ai_bot",
    replyToMessageId: null,
    workItemId: null,
    payload: {},
    createdAt: 1_765_500_000_000,
    ...overrides,
  } as OrgMessage;
}

function makeStudioValue(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
  return {
    currentMemberId: "member-me",
    user: {
      id: "user-me",
      username: "producer",
      displayName: "制作人",
      role: "producer",
      isActive: true,
      mustChangePassword: false,
      allProjects: true,
      permissions: ["view", "discuss", "task_manage", "review_approve"],
      projectAccess: [],
      createdAt: 1_765_500_000_000,
    },
    members: [],
    projects: [],
    selectedProjectId: "proj-1",
    orgMessagesVersionByProject: {},
    orgMembersVersionByProject: {},
    userPreferences: { sendShortcut: "enter" },
    ...overrides,
  } as unknown as StudioContextValue;
}

function makeRightDockActions(
  overrides: Partial<RightDockActionsContextValue> = {},
): RightDockActionsContextValue {
  return {
    isOpen: false,
    openRightDockPane: vi.fn(),
    canHandleExternalLink: vi.fn(() => true),
    openExternalLink: vi.fn(() => true),
    closeDock: vi.fn(),
    toggleDock: vi.fn(),
    ...overrides,
  } as unknown as RightDockActionsContextValue;
}

beforeEach(() => {
  mockIsCapacitor = false;
  mockSetCommSelection.mockReset();
  mockSetWorkspaceMode.mockReset();
  vi.stubGlobal("WebSocket", MockWebSocket);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Unified UI v3 Track 2: Unified Chat & Builtin Browser", () => {
  it("UnifiedChatComposer renders canvas/drawer/compact geometry, guards IME, honors sendShortcut, and supports stop/dual states", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    const onStop = vi.fn();
    const onChange = vi.fn();
    const onPickFiles = vi.fn();
    const onAddLink = vi.fn();
    const onMention = vi.fn();
    const onCommands = vi.fn();

    const { rerender } = render(
      <UnifiedChatComposer
        variant="canvas"
        value="你好"
        onChange={onChange}
        placeholder="输入消息"
        testIdPrefix="t2-test"
        onSend={onSend}
        onStop={onStop}
        action={{
          sending: false,
          canSubmit: true,
          sendShortcut: "enter",
        }}
        slots={{
          attachments: {
            enabled: true,
            accept: "image+file",
            allowLinks: true,
            imageCount: 0,
            maxImages: 4,
            linkCount: 0,
            onPickFiles,
            onAddLink,
          },
          mention: {
            label: "提及成员",
            onTrigger: onMention,
          },
          commands: {
            label: "能力指令",
            onToggle: onCommands,
          },
        }}
      />,
    );

    const shell = screen.getByTestId("t2-test-composer-shell");
    expect(shell.className).toContain("mx-auto");
    expect(shell.className).toContain("max-w-[760px]");
    expect(shell.className).toContain("gs-unified-composer");
    expect(shell.className).toContain("rounded-xl");
    expect(shell.className).not.toContain("border-t");

    const bar = screen.getByTestId("t2-test-composer-bar");
    expect(bar.className).toContain("h-[32px]");

    const sendBtn = screen.getByTestId("t2-test-send-btn");
    expect(sendBtn).toHaveAttribute("data-unified-primary-action", "true");
    expect(sendBtn.className).toContain("gs-unified-send-btn");

    const textarea = screen.getByTestId("t2-test-input");
    textarea.focus();

    // IME compositionStart -> Enter must NOT trigger send
    fireEvent.compositionStart(textarea);
    fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.compositionEnd(textarea);

    // keyCode 229 must NOT trigger send
    fireEvent.keyDown(textarea, { key: "Enter", keyCode: 229 });
    expect(onSend).not.toHaveBeenCalled();

    // Shift+Enter must NOT trigger send
    fireEvent.keyDown(textarea, { key: "Enter", shiftKey: true });
    expect(onSend).not.toHaveBeenCalled();

    // Normal Enter sends
    fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
    expect(onSend).toHaveBeenCalledTimes(1);

    // Resting bar has strictly 1 [+] trigger; attachments, mention & commands open from [+]
    expect(bar.querySelectorAll('[data-unified-plus-trigger="true"]')).toHaveLength(1);
    const plusBtn = screen.getByTestId("t2-test-plus-trigger-btn");
    await user.click(plusBtn);
    await user.click(await screen.findByTestId("t2-test-attach-link-item"));
    const linkForm = await screen.findByTestId("t2-test-link-form");
    await user.type(within(linkForm).getByTestId("dispatch-link-url-input"), "example.com/a");
    await user.click(within(linkForm).getByTestId("dispatch-link-submit-btn"));
    expect(onAddLink).toHaveBeenCalledWith(
      expect.objectContaining({ url: "https://example.com/a" }),
    );

    await user.click(plusBtn);
    await user.click(await screen.findByTestId("t2-test-mention-menu-item"));
    expect(onMention).toHaveBeenCalledTimes(1);

    await user.click(plusBtn);
    await user.click(await screen.findByTestId("t2-test-slash-menu-item"));
    expect(onCommands).toHaveBeenCalledTimes(1);

    // mod_enter shortcut ignores bare Enter
    rerender(
      <UnifiedChatComposer
        variant="drawer"
        value="追发内容"
        onChange={onChange}
        placeholder="输入消息"
        testIdPrefix="t2-test"
        onSend={onSend}
        onStop={onStop}
        action={{
          sending: false,
          canSubmit: true,
          sendShortcut: "mod_enter",
        }}
      />,
    );
    expect(screen.getByTestId("t2-test-composer-shell")).toHaveAttribute(
      "data-chat-composer-variant",
      "drawer",
    );
    fireEvent.keyDown(screen.getByTestId("t2-test-input"), { key: "Enter" });
    expect(onSend).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByTestId("t2-test-input"), { key: "Enter", metaKey: true });
    expect(onSend).toHaveBeenCalledTimes(2);

    // Generating with empty draft -> single stop button
    rerender(
      <UnifiedChatComposer
        variant="compact"
        value=""
        onChange={onChange}
        placeholder="输入消息"
        testIdPrefix="t2-test"
        onSend={onSend}
        onStop={onStop}
        action={{
          sending: false,
          isGenerating: true,
          canSubmit: false,
          canSendWhileGenerating: false,
        }}
      />,
    );
    expect(screen.getByTestId("t2-test-composer-shell")).toHaveAttribute(
      "data-chat-composer-variant",
      "compact",
    );
    const stopBtn = screen.getByTestId("t2-test-stop-btn");
    expect(stopBtn).toHaveAttribute("data-unified-primary-action", "true");
    await user.click(stopBtn);
    expect(onStop).toHaveBeenCalledTimes(1);

    // Generating with draft & canSendWhileGenerating -> dual [stop] + [send]
    rerender(
      <UnifiedChatComposer
        variant="canvas"
        value="补充一条"
        onChange={onChange}
        placeholder="输入消息"
        testIdPrefix="t2-test"
        onSend={onSend}
        onStop={onStop}
        action={{
          sending: false,
          isGenerating: true,
          canSubmit: true,
          canSendWhileGenerating: true,
        }}
      />,
    );
    expect(screen.getByTestId("t2-test-stop-btn")).toBeInTheDocument();
    expect(screen.getByTestId("t2-test-send-btn")).toHaveAttribute(
      "data-unified-primary-action",
      "true",
    );
  });

  it("ComposerAttachmentBar renders image/file entries and handles retry and remove", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    const onRemove = vi.fn();

    render(
      <ComposerAttachmentBar
        files={[
          {
            id: "att-err",
            name: "broken.png",
            sizeBytes: 1024,
            status: "error",
            errorMessage: "上传超时",
            canRetry: true,
          },
          {
            id: "att-doc",
            name: "spec.md",
            sizeBytes: 2048,
            status: "ready",
          },
        ]}
        onRetryFile={onRetry}
        onRemoveFile={onRemove}
      />,
    );

    expect(screen.getByText("broken.png")).toBeInTheDocument();
    expect(screen.getByText("spec.md")).toBeInTheDocument();
    await user.click(screen.getByTestId("retry-pending-attachment"));
    expect(onRetry).toHaveBeenCalledWith("att-err");
    await user.click(screen.getAllByTestId("remove-pending-attachment")[0]!);
    expect(onRemove).toHaveBeenCalledWith("att-err");
  });

  it("UnifiedChatHeader renders single-line header with back action and RightDockUtilityCluster", async () => {
    const user = userEvent.setup();
    const onBack = vi.fn();
    render(
      <RightDockActionsContext.Provider value={makeRightDockActions()}>
        <UnifiedChatHeader
          testId="t2-header"
          title="核心开发群"
          breadcrumbParent="沟通"
          subtitle="2 名成员"
          onBack={onBack}
        />
      </RightDockActionsContext.Provider>,
    );

    const header = screen.getByTestId("t2-header");
    expect(header).toHaveAttribute("data-v2-page-header", "true");
    expect(header.className).toContain("gs-unified-chat-header");
    expect(within(header).getByTestId("right-dock-utility-cluster")).toBeInTheDocument();
    await user.click(within(header).getByTestId("unified-chat-header-back"));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("GroupChatView & MemberChatView eliminate 820px width, route external links via openExternalLink, and support V-17 member_profile & onBack", async () => {
    const user = userEvent.setup();
    const openRightDockPane = vi.fn();
    const openExternalLink = vi.fn(() => true);
    const onBack = vi.fn();
    const alice = makeMember();
    const thread = makeThread();
    const msg = makeMessage();

    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      jsonResponse({ thread, messages: [msg] }),
    );

    const { container, rerender } = render(
      <StudioContext.Provider value={makeStudioValue()}>
        <RightDockActionsContext.Provider value={makeRightDockActions({ openRightDockPane, openExternalLink })}>
          <GroupChatView
            projectId="proj-1"
            thread={thread}
            members={[alice]}
            onBack={onBack}
          />
        </RightDockActionsContext.Provider>
      </StudioContext.Provider>,
    );

    await screen.findByTestId("group-msg-msg-1");
    expect(container.innerHTML).not.toContain("max-w-[820px]");

    await user.click(screen.getByTestId("unified-chat-header-back"));
    expect(onBack).toHaveBeenCalledTimes(1);

    // V-17: clicking avatar opens member_profile in right dock
    await user.click(screen.getByTestId("group-msg-avatar-msg-1"));
    expect(openRightDockPane).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "member_profile",
        payload: expect.objectContaining({ projectId: "proj-1", memberId: "member-alice" }),
      }),
    );

    // External link click routes through openExternalLink
    const link = screen.getByRole("link", { name: /example\.com\/t2-doc/ });
    await user.click(link);
    expect(openExternalLink).toHaveBeenCalledWith("https://example.com/t2-doc", "chat");

    // MemberChatView
    const dmThread = makeThread({ id: "thread-dm-1", kind: "dm", title: "林晓私聊" });
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      jsonResponse({ thread: dmThread, messages: [makeMessage({ id: "dm-1", threadId: dmThread.id })] }),
    );

    rerender(
      <StudioContext.Provider value={makeStudioValue()}>
        <RightDockActionsContext.Provider value={makeRightDockActions({ openRightDockPane, openExternalLink })}>
          <MemberChatView
            projectId="proj-1"
            member={alice}
            sessions={[dmThread]}
            activeThreadId={dmThread.id}
            onBack={onBack}
          />
        </RightDockActionsContext.Provider>
      </StudioContext.Provider>,
    );

    await screen.findByTestId("dm-msg-dm-1");
    expect(container.innerHTML).not.toContain("max-w-[820px]");
    expect(screen.getByTestId("member-chat-composer-shell").className).toContain("max-w-[760px]");
    const dmLink = screen.getByRole("link", { name: /example\.com\/t2-doc/ });
    await user.click(dmLink);
    expect(openExternalLink).toHaveBeenCalledTimes(2);
  });

  it("OrgThreadsPanel preserves selectedThreadId in commSelection when opening in comm mode (V-15)", async () => {
    const user = userEvent.setup();
    const thread = makeThread({ id: "thread-v15", kind: "channel", title: "设计评审群" });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/messages")) {
        return jsonResponse({ messages: [] });
      }
      return jsonResponse({ threads: [thread] });
    });

    render(
      <StudioContext.Provider value={makeStudioValue()}>
        <RightDockActionsContext.Provider value={makeRightDockActions()}>
          <OrgThreadsPanel projectId="proj-1" members={[makeMember()]} />
        </RightDockActionsContext.Provider>
      </StudioContext.Provider>,
    );

    await screen.findByTestId("org-threads-panel");
    await waitFor(() => {
      expect(screen.getByTestId("org-threads-open-comm-btn")).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(globalThis.fetch).toHaveBeenCalledWith(
        expect.stringContaining("/threads/thread-v15/messages"),
        expect.anything(),
      );
    });

    await user.click(screen.getByTestId("org-threads-open-comm-btn"));
    expect(mockSetCommSelection).toHaveBeenCalledWith({
      kind: "group",
      threadId: "thread-v15",
    });
    expect(mockSetWorkspaceMode).toHaveBeenCalledWith("comm");
  });

  it("ThreadRepliesPane opens file_diff right-dock pane on root diff link (V-31) and uses compact UnifiedChatComposer", async () => {
    const user = userEvent.setup();
    const openPane = vi.fn();
    const updateTab = vi.fn();
    const rootMsg = makeMessage({
      id: "root-v31",
      payload: { filePath: "apps/web/src/App.tsx", taskId: "task-99" },
      bodyMd: "请审阅改动",
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/messages")) {
        return jsonResponse({ thread: makeThread(), messages: [rootMsg] });
      }
      if (url.includes("/members")) {
        return jsonResponse({ members: [makeMember()] });
      }
      return jsonResponse({ items: [] });
    });

    render(
      <StudioContext.Provider value={makeStudioValue()}>
        <ThreadRepliesPane
          tab={{
            id: "tab-thread",
            kind: "org_thread",
            singletonKey: "thread:thread-grp-1",
            payload: { projectId: "proj-1", threadId: "thread-grp-1", rootMessageId: "root-v31" },
            openedAt: 1_765_500_000_000,
          }}
          payload={{ projectId: "proj-1", threadId: "thread-grp-1", rootMessageId: "root-v31" }}
          active={true}
          wide={false}
          isMobileViewport={false}
          openPane={openPane}
          updateTab={updateTab}
          closeTab={vi.fn()}
          closeDock={vi.fn()}
          toggleWide={vi.fn()}
        />
      </StudioContext.Provider>,
    );

    const diffBtn = await screen.findByTestId("thread-root-diff-link");
    await user.click(diffBtn);
    expect(openPane).toHaveBeenCalledWith({
      kind: "file_diff",
      payload: {
        projectId: "proj-1",
        taskId: "task-99",
        filePath: "apps/web/src/App.tsx",
      },
    });
    expect(screen.getByTestId("thread-reply-composer-shell")).toHaveAttribute(
      "data-chat-composer-variant",
      "compact",
    );
  });

  it("builtinBrowserToolPlugin removes desktopOnly flags and sets openInNewTab: true", () => {
    const serialized = JSON.stringify(builtinBrowserToolPlugin);
    expect(serialized).not.toContain('"desktopOnly":true');
    expect(builtinBrowserToolPlugin.linkHandler?.buildOpenPaneInput("https://example.com/x")).toMatchObject({
      kind: "browser",
      singletonKey: "browser",
      payload: {
        url: "https://example.com/x",
        openInNewTab: true,
      },
    });
  });

  it("BrowserWorkspace creates new tab when running & non-blank, navigates when blank, allows mobile rendering, and guards disabled fallback URLs", async () => {
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    const runningNonBlank = makeBrowserStatus();

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ url, method, body });
      if (url.endsWith(`${BUILTIN_BROWSER_API_PREFIX}/status`)) {
        return jsonResponse(runningNonBlank);
      }
      if (url.endsWith(`${BUILTIN_BROWSER_API_PREFIX}/tabs`) && method === "POST") {
        return jsonResponse(
          makeBrowserStatus({
            activeTabId: "tab-2",
            tabs: [
              ...runningNonBlank.tabs,
              {
                id: "tab-2",
                title: "Example",
                url: String(body?.url ?? ""),
                active: true,
                loading: false,
                canGoBack: false,
                canGoForward: false,
              },
            ],
          }),
        );
      }
      if (url.endsWith(`${BUILTIN_BROWSER_API_PREFIX}/navigate`) && method === "POST") {
        return jsonResponse(runningNonBlank);
      }
      return jsonResponse({});
    });

    const { rerender } = render(
      <BrowserWorkspace
        variant="docked"
        initialUrl="https://example.com/new-tab"
        navigationNonce={1}
        openInNewTab={true}
      />,
    );

    await waitFor(() => {
      const createCall = calls.find(
        (c) => c.method === "POST" && c.url.endsWith(`${BUILTIN_BROWSER_API_PREFIX}/tabs`),
      );
      expect(createCall?.body).toEqual({
        url: "https://example.com/new-tab",
        spaceId: BUILTIN_BROWSER_USER_SPACE_ID,
      });
    });

    // Blank active tab -> navigates instead of creating a duplicate tab
    calls.length = 0;
    const blankStatus = makeBrowserStatus({
      tabs: [
        {
          id: "tab-blank",
          title: "New Tab",
          url: "about:blank",
          active: true,
          loading: false,
          canGoBack: false,
          canGoForward: false,
        },
      ],
      activeTabId: "tab-blank",
    });
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ url, method, body });
      return jsonResponse(blankStatus);
    });

    rerender(
      <BrowserWorkspace
        key="blank-case"
        variant="docked"
        initialUrl="https://example.com/in-blank"
        navigationNonce={2}
        openInNewTab={true}
      />,
    );

    await waitFor(() => {
      const navCall = calls.find(
        (c) => c.method === "POST" && c.url.endsWith(`${BUILTIN_BROWSER_API_PREFIX}/navigate`),
      );
      expect(navCall?.body).toEqual({
        url: "https://example.com/in-blank",
        spaceId: BUILTIN_BROWSER_USER_SPACE_ID,
      });
    });

    // Capacitor runtime is NOT blocked by desktop-only fallback
    mockIsCapacitor = true;
    rerender(
      <BrowserWorkspace
        key="capacitor-case"
        variant="full"
        initialUrl="https://example.com/mobile"
        openInNewTab={true}
      />,
    );
    expect(await screen.findByTestId("browser-workspace")).toBeInTheDocument();
    expect(screen.queryByTestId("browser-desktop-only-fallback")).toBeNull();
    expect(screen.getByTestId("browser-toolbar").className).toContain("h-11");

    // Disabled plugin allows safe https link and blocks javascript: URL
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      jsonResponse(makeBrowserStatus({ pluginEnabled: false, running: false, status: "stopped" })),
    );
    rerender(
      <BrowserWorkspace
        key="disabled-safe"
        variant="docked"
        initialUrl="https://example.com/safe"
      />,
    );
    const safeLink = await screen.findByTestId("browser-fallback-open-external");
    expect(safeLink).toHaveAttribute("href", "https://example.com/safe");

    rerender(
      <BrowserWorkspace
        key="disabled-unsafe"
        variant="docked"
        initialUrl="javascript:alert(1)"
      />,
    );
    await screen.findByTestId("browser-plugin-disabled");
    expect(screen.queryByTestId("browser-fallback-open-external")).toBeNull();
  });
});
