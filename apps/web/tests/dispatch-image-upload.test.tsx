import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, Skill, User } from "@gamestudio/protocol";
import { ProjectDispatcherChatView } from "../src/components/ProjectDispatcherChatView";
import {
  ensureBuiltinRightDockPanesRegistered,
  RightDockHost,
} from "../src/components/right-dock";
import type {
  DispatchMessage,
  ProjectDispatchState,
  ProjectDispatchThread,
} from "../src/lib/api";
import { StudioProvider } from "../src/lib/store";

class MockWebSocket {
  readyState = 1;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;

  constructor(public readonly url: string) {
    queueMicrotask(() => this.onopen?.(new Event("open")));
  }

  send(): void {}
  close(): void {
    this.readyState = 3;
    this.onclose?.(new CloseEvent("close"));
  }
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function createProject(): Project {
  const now = 1_765_000_000_000;
  return {
    id: "proj-img-ui",
    slug: "img-ui-game",
    name: "ImageUiGame",
    description: "会话传图 UI 测试项目",
    engineType: "web",
    priority: 90,
    status: "active",
    defaultWorkspaceMode: "shared_locked",
    baseBranch: "main",
    gitRemote: "origin",
    artifactRetentionDays: 30,
    settings: {},
    createdAt: now,
    updatedAt: now,
  };
}

function createThread(): ProjectDispatchThread {
  const now = 1_765_000_000_000;
  return {
    projectId: "proj-img-ui",
    orcaEnvironment: "local",
    orcaRepoId: "repo-1",
    orcaRepoPath: "/Volumes/FData/ImageUiGame",
    orcaRunId: "run-1",
    dispatcherAgent: "opencode2",
    dispatcherModel: "",
    effectiveDispatcherAgent: "opencode2",
    effectiveDispatcherModelLabel: "默认模型",
    status: "idle",
    activeGoal: "",
    latestDigest: "",
    lastError: null,
    interruptedTurn: null,
    compactionCount: 0,
    createdAt: now,
    updatedAt: now,
  };
}

const adminUser: User = {
  id: "user-admin",
  username: "admin",
  displayName: "制作人",
  role: "admin",
  isActive: true,
  allProjects: true,
  permissions: [
    "view",
    "discuss",
    "task_manage",
    "review_approve",
    "project_manage",
    "capability_manage",
    "governance_manage",
    "user_manage",
  ],
  createdAt: 1_765_000_000_000,
  updatedAt: 1_765_000_000_000,
};

function setupEnv(options?: {
  failUploadOnce?: boolean;
}) {
  const project = createProject();
  const thread = createThread();
  const messages: DispatchMessage[] = [];
  const uploadedPayloads: Array<{ fileName: string }> = [];
  const sentBodies: Array<{ text: string; attachmentIds?: string[] }> = [];
  let uploadCalls = 0;

  const dispatchState = (): ProjectDispatchState => ({
    thread,
    messages: [...messages],
    jobs: [],
    skills: [] as Skill[],
    userMessageOutline: messages
      .filter((m) => m.role === "user")
      .map((m, idx) => ({
        id: m.id,
        turnIndex: idx + 1,
        preview: m.contentMd || "[图片]",
        createdAt: m.createdAt,
      })),
    messagePagination: {
      totalCount: messages.length,
      hasMoreOlder: false,
      hasMoreNewer: false,
      oldestCursor: messages[0]?.id ?? null,
      newestCursor: messages[messages.length - 1]?.id ?? null,
    },
  });

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = (init?.method ?? "GET").toUpperCase();

    if (url.includes("/api/auth/me")) {
      return jsonResponse({ authenticated: true, user: adminUser, producerMemberId: "mem-1" });
    }
    if (url.includes("/api/projects") && !url.includes(`/api/projects/${project.id}/`)) {
      return jsonResponse({ projects: [project] });
    }
    if (url.includes("/api/runtime/status")) {
      return jsonResponse({
        status: {
          available: true,
          appRunning: true,
          reachable: true,
          driverName: "acp",
          runtimeId: "acp-local",
          appVersion: "1.0.0",
          hosts: [],
          agents: [{ id: "opencode2", name: "OpenCode", default: true }],
          providers: [],
          error: null,
        },
      });
    }
    if (url.includes("/api/studio/settings")) {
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
    if (url.includes("/api/dispatch/overview")) {
      return jsonResponse({ threads: [thread], activeJobsCount: 0 });
    }
    if (url.includes("/api/inbox")) return jsonResponse({ items: [] });
    if (url.includes("/api/discussions")) return jsonResponse({ discussions: [] });
    if (url.includes("/api/workflows")) return jsonResponse({ workflows: [] });
    if (url.includes("/api/skills")) return jsonResponse({ skills: [] });
    if (url.includes("/api/roles")) return jsonResponse({ roles: [] });
    if (url.includes("/api/runners")) return jsonResponse({ runners: [] });
    if (url.includes("/api/chats")) return jsonResponse({ chats: [] });
    if (url.includes("/api/runtime/usage")) {
      return jsonResponse({
        usage: { overallLevel: "comfortable", providers: [], updatedAt: Date.now() },
      });
    }

    if (
      url.includes(`/api/projects/${project.id}/dispatch/attachments`) &&
      method === "POST"
    ) {
      uploadCalls += 1;
      if (options?.failUploadOnce && uploadCalls === 1) {
        return jsonResponse(
          { error: { code: "NETWORK_ERROR", message: "上传服务暂时不可用" } },
          503,
        );
      }
      const fd = init?.body as FormData;
      const file = fd?.get("file") as File | null;
      const fileName = file?.name || "pasted.png";
      uploadedPayloads.push({ fileName });
      const id = `datt-${uploadCalls}`;
      return jsonResponse(
        {
          attachment: {
            id,
            projectId: project.id,
            messageId: null,
            name: fileName,
            mimeType: file?.type || "image/png",
            sizeBytes: file?.size || 128,
            isImage: true,
            url: `/api/projects/${project.id}/dispatch/attachments/${id}`,
            createdAt: Date.now(),
          },
        },
        201,
      );
    }

    if (
      url.includes(`/api/projects/${project.id}/dispatch/messages`) &&
      method === "POST"
    ) {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        text?: string;
        attachmentIds?: string[];
      };
      sentBodies.push({
        text: body.text ?? "",
        attachmentIds: body.attachmentIds,
      });
      const userMessage: DispatchMessage = {
        id: `msg-${messages.length + 1}`,
        projectId: project.id,
        role: "user",
        kind: "text",
        contentMd: body.text ?? "",
        payload:
          body.attachmentIds && body.attachmentIds.length > 0
            ? {
                attachments: body.attachmentIds.map((attId) => ({
                  id: attId,
                  projectId: project.id,
                  messageId: `msg-${messages.length + 1}`,
                  name: uploadedPayloads[0]?.fileName ?? "shot.png",
                  mimeType: "image/png",
                  sizeBytes: 128,
                  isImage: true,
                  url: `/api/projects/${project.id}/dispatch/attachments/${attId}`,
                  createdAt: Date.now(),
                })),
              }
            : {},
        status: "sent",
        decisionChoice: null,
        createdAt: Date.now(),
        resolvedAt: null,
      };
      messages.push(userMessage);
      return jsonResponse({ userMessage, thread }, 202);
    }

    if (url.includes(`/api/projects/${project.id}/dispatch`)) {
      return jsonResponse(dispatchState());
    }

    return jsonResponse({});
  });

  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("WebSocket", MockWebSocket as unknown as typeof WebSocket);
  if (!URL.createObjectURL) {
    URL.createObjectURL = vi.fn(() => "blob:mock-preview");
  } else {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:mock-preview");
  }
  if (!URL.revokeObjectURL) {
    URL.revokeObjectURL = vi.fn();
  } else {
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  }

  return { fetchMock, uploadedPayloads, sentBodies };
}

describe("ProjectDispatcherChatView image sending flow", () => {
  beforeEach(() => {
    window.localStorage.clear();
    ensureBuiltinRightDockPanesRegistered();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("uploads selected image, enables image-only send, renders image in chat bubble, and opens lightbox on click", async () => {
    const { sentBodies } = setupEnv();
    const user = userEvent.setup();

    render(
      <StudioProvider>
        <div className="flex h-full w-full">
          <ProjectDispatcherChatView />
          <RightDockHost />
        </div>
      </StudioProvider>,
    );

    const fileInput = (await screen.findByTestId(
      "dispatch-image-input",
    )) as HTMLInputElement;
    const pngFile = new File([new Uint8Array([137, 80, 78, 71])], "hud.png", {
      type: "image/png",
    });

    await user.upload(fileInput, pngFile);

    expect(
      await screen.findByTestId("dispatch-pending-attachments"),
    ).toBeInTheDocument();

    const sendBtn = screen.getByTestId("dispatch-chat-send");
    await waitFor(() => expect(sendBtn).not.toBeDisabled());

    await user.click(sendBtn);

    await waitFor(() => {
      expect(sentBodies.length).toBe(1);
    });
    expect(sentBodies[0]).toEqual({ text: "", attachmentIds: ["datt-1"] });

    // Rendered inside persisted user message bubble
    const msgAttachments = await screen.findByTestId(
      "dispatch-message-attachments",
    );
    const thumbImg = msgAttachments.querySelector("img");
    expect(thumbImg).not.toBeNull();
    expect(thumbImg!.getAttribute("alt")).toBe("hud.png");

    // Click to open right-dock image viewer tab, close tab to dismiss
    await user.click(thumbImg!);
    const viewer = await screen.findByTestId("right-dock-image-viewer");
    expect(viewer).toBeInTheDocument();
    expect(viewer.querySelector("img")?.getAttribute("src")).toBe(
      thumbImg!.getAttribute("src"),
    );
    const closeTabBtn = screen.getByRole("button", { name: /关闭标签页/ });
    await user.click(closeTabBtn);
    await waitFor(() => {
      expect(screen.queryByTestId("right-dock-image-viewer")).toBeNull();
    });
  });

  it("supports clipboard image paste and shows clear recoverable feedback on invalid type or upload failure", async () => {
    const { sentBodies } = setupEnv({ failUploadOnce: true });
    const user = userEvent.setup();

    render(
      <StudioProvider>
        <ProjectDispatcherChatView />
      </StudioProvider>,
    );

    const textarea = await screen.findByTestId("dispatch-chat-input");
    const fileInput = screen.getByTestId("dispatch-image-input") as HTMLInputElement;

    // 1. Unsupported format shows inline error without uploading
    const badFile = new File(["hello"], "notes.pdf", { type: "application/pdf" });
    fireEvent.change(fileInput, { target: { files: [badFile] } });
    expect(
      await screen.findByTestId("dispatch-attachment-error"),
    ).toHaveTextContent(/格式|PNG|JPEG/i);

    // 2. Paste valid PNG -> first upload fails (503) -> shows retry button -> retry succeeds
    const pastedPng = new File([new Uint8Array([137, 80, 78, 71])], "paste.png", {
      type: "image/png",
    });
    fireEvent.paste(textarea, {
      clipboardData: {
        items: [
          {
            kind: "file",
            type: "image/png",
            getAsFile: () => pastedPng,
          },
        ],
      },
    });

    const retryBtn = await screen.findByTestId("retry-pending-attachment");
    await user.click(retryBtn);

    const sendBtn = screen.getByTestId("dispatch-chat-send");
    await waitFor(() => expect(sendBtn).not.toBeDisabled());
    await user.type(textarea, "请帮我看下粘贴的截图");
    await user.click(sendBtn);

    await waitFor(() => {
      expect(sentBodies.length).toBe(1);
    });
    expect(sentBodies[0]).toEqual({
      text: "请帮我看下粘贴的截图",
      attachmentIds: ["datt-2"],
    });
  });

  it("rejects oversized images (>10MB), supports drag-and-drop upload, and allows removing pending image", async () => {
    const { uploadedPayloads } = setupEnv();
    const user = userEvent.setup();

    render(
      <StudioProvider>
        <ProjectDispatcherChatView />
      </StudioProvider>,
    );

    const textarea = await screen.findByTestId("dispatch-chat-input");
    const fileInput = screen.getByTestId("dispatch-image-input") as HTMLInputElement;

    // Oversized (>10MB) file rejected before upload
    const oversized = new File([new Uint8Array(16)], "huge.png", {
      type: "image/png",
    });
    Object.defineProperty(oversized, "size", { value: 11 * 1024 * 1024 });
    fireEvent.change(fileInput, { target: { files: [oversized] } });
    expect(
      await screen.findByTestId("dispatch-attachment-error"),
    ).toHaveTextContent(/10MB/);
    expect(uploadedPayloads.length).toBe(0);

    // Drag & drop valid image into composer
    const droppedPng = new File([new Uint8Array([137, 80, 78, 71])], "drop.png", {
      type: "image/png",
    });
    fireEvent.drop(textarea.closest(".gs-composer")!, {
      dataTransfer: {
        files: [droppedPng],
        types: ["Files"],
      },
    });
    expect(
      await screen.findByTestId("dispatch-pending-attachments"),
    ).toBeInTheDocument();
    const sendBtn = screen.getByTestId("dispatch-chat-send");
    await waitFor(() => expect(sendBtn).not.toBeDisabled());

    // Remove pending image -> send disabled again since text is empty
    await user.click(screen.getByTestId("remove-pending-attachment"));
    await waitFor(() => {
      expect(screen.queryByTestId("dispatch-pending-attachments")).toBeNull();
    });
    expect(sendBtn).toBeDisabled();
  });
});
