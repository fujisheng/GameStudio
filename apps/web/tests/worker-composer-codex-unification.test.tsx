import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  DispatchAttachment,
  Skill,
  WorkerStreamEntry,
} from "@gamestudio/protocol";
import { ProjectWorkerLiveSessionView } from "../src/components/ProjectWorkerLiveSessionView";
import { WorkerLiveChatPanel } from "../src/components/WorkerLiveChatPanel";
import type { DiscoveredProviderInfo, WorkerJob } from "../src/lib/api";
import { StudioProvider } from "../src/lib/store";

function makeSampleEntries(
  attachments?: DispatchAttachment[],
): WorkerStreamEntry[] {
  const now = 1_765_500_000_000;
  return [
    {
      id: "wse-msg-1",
      ticketId: "tkt-ui",
      assignmentId: "asg-1",
      seq: 1,
      role: "assistant",
      kind: "assistant_message",
      subject: "message",
      body: "请确认当前按钮圆角与模型切换体验。",
      streaming: false,
      createdAt: now,
      updatedAt: now,
    },
    ...(attachments
      ? [
          {
            id: "wse-usr-img",
            ticketId: "tkt-ui",
            assignmentId: "asg-1",
            seq: 2,
            role: "user" as const,
            kind: "user_prompt" as const,
            subject: "human_reply",
            body: "按这张图统一输入框",
            attachments,
            deliveryStatus: "delivered" as const,
            streaming: false,
            createdAt: now + 1000,
            updatedAt: now + 1000,
          },
        ]
      : []),
  ];
}

function makeSampleSkill(): Skill {
  const now = 1_765_500_000_000;
  return {
    id: "sk-proto",
    slug: "gs-web-rapid-prototype",
    scope: "studio",
    projectId: null,
    name: "Web 极速原型",
    description: "生成可玩 Web 原型",
    version: 1,
    contentMd: "# proto",
    bundlePath: null,
    contentHash: "h1",
    requiredTools: [],
    requiredLocks: [],
    category: "engineering",
    preferredAgentId: null,
    status: "active",
    cuiSpec: {
      slashCommand: "/proto-web",
      aliases: [],
      approvalCards: [],
    },
    createdAt: now,
    updatedAt: now,
  };
}

function makeProviders(): DiscoveredProviderInfo[] {
  return [
    {
      id: "opencode2",
      displayName: "OpenCode ACP",
      available: true,
      resolvedPath: "/usr/local/bin/opencode",
      version: "2.1.0",
      supportsHttpMcp: true,
      supportsStdioMcp: true,
      models: [
        {
          id: "opencode-go/deepseek-r2",
          name: "DeepSeek R2",
          group: "OpenCode Go",
          displayName: "DeepSeek R2",
          defaultEffort: "medium",
          supportedEfforts: [
            { value: "low", name: "Low" },
            { value: "medium", name: "Medium" },
            { value: "high", name: "High" },
          ],
        },
        ...Array.from({ length: 8 }, (_, idx) => ({
          id: `openai/gpt-5.${idx}`,
          name: `GPT 5.${idx}`,
          group: "OpenAI",
          displayName: `GPT 5.${idx}`,
        })),
      ],
    },
    {
      id: "antigravity",
      displayName: "Antigravity ACP",
      available: true,
      resolvedPath: "/usr/local/bin/agy",
      version: "1.5.0",
      supportsHttpMcp: false,
      supportsStdioMcp: true,
      models: [
        {
          id: "gemini-4-neon",
          name: "Gemini 4 Neon",
          group: "Gemini",
          displayName: "Gemini 4 Neon",
          defaultEffort: "high",
          supportedEfforts: [
            { value: "low", name: "Low" },
            { value: "high", name: "High" },
          ],
        },
      ],
    },
  ];
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("子 Worker 会话输入框与总控输入框 Codex 风格统一 (TDD)", () => {
  it("canvas 与 drawer 双态均采用与总控一致的圆形纯图标发送按钮（arrow-up，无常驻文字）", () => {
    const { rerender } = render(
      <WorkerLiveChatPanel
        projectId="proj-1"
        variant="canvas"
        hideHeaderContext
        taskTitle="统一输入框"
        roleLabel="开发"
        jobStatus="running"
        entries={makeSampleEntries()}
        rawLogs={[]}
        loading={false}
        liveActivity={null}
        canSendMessage={true}
        cannotSendReason={null}
        showComposer={true}
        draftText="你好"
        onDraftChange={vi.fn()}
        sending={false}
        onSend={vi.fn()}
      />,
    );

    const canvasSend = screen.getByTestId("drawer-steer-send");
    expect(canvasSend.className.split(/\s+/)).toContain("rounded-full");
    expect(canvasSend.className.split(/\s+/)).toContain("h-8");
    expect(canvasSend.className.split(/\s+/)).toContain("w-8");
    expect(canvasSend.textContent?.trim()).toBe("");
    expect(canvasSend.querySelector('svg[data-studio-icon="arrow-up"]')).not.toBeNull();

    rerender(
      <WorkerLiveChatPanel
        projectId="proj-1"
        variant="drawer"
        compact
        hideHeaderContext
        taskTitle="统一输入框"
        roleLabel="开发"
        jobStatus="running"
        entries={makeSampleEntries()}
        rawLogs={[]}
        loading={false}
        liveActivity={null}
        canSendMessage={true}
        cannotSendReason={null}
        showComposer={true}
        draftText="你好"
        onDraftChange={vi.fn()}
        sending={false}
        onSend={vi.fn()}
      />,
    );

    const drawerSend = screen.getByTestId("drawer-steer-send");
    expect(drawerSend.className.split(/\s+/)).toContain("rounded-full");
    expect(drawerSend.className.split(/\s+/)).toContain("h-8");
    expect(drawerSend.className.split(/\s+/)).toContain("w-8");
    expect(drawerSend.textContent?.trim()).toBe("");
    expect(drawerSend.querySelector('svg[data-studio-icon="arrow-up"]')).not.toBeNull();
  });

  it("补齐加号附件菜单：上传图片纯图发送、添加链接纯链接发送、粘贴图片与 / 能力指令回填", async () => {
    const user = userEvent.setup();
    const onSendWithQuotes = vi.fn().mockResolvedValue(undefined);
    const onDraftChange = vi.fn();

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/dispatch/attachments")) {
        return jsonResponse(
          {
            attachment: {
              id: "datt-worker-1",
              projectId: "proj-1",
              messageId: null,
              name: "ref.png",
              mimeType: "image/png",
              sizeBytes: 128,
              isImage: true,
              url: "/api/projects/proj-1/dispatch/attachments/datt-worker-1",
              createdAt: 1_765_500_000_000,
            },
          },
          201,
        );
      }
      return jsonResponse({});
    });

    render(
      <WorkerLiveChatPanel
        projectId="proj-1"
        variant="canvas"
        hideHeaderContext
        taskTitle="统一输入框"
        roleLabel="开发"
        jobStatus="running"
        entries={makeSampleEntries()}
        rawLogs={[]}
        loading={false}
        liveActivity={null}
        canSendMessage={true}
        cannotSendReason={null}
        showComposer={true}
        draftText=""
        onDraftChange={onDraftChange}
        sending={false}
        onSend={vi.fn()}
        onSendWithQuotes={onSendWithQuotes}
        skills={[makeSampleSkill()]}
        projectEngine="web"
      />,
    );

    const shell = screen.getByTestId("worker-chat-composer-shell");
    const plusBtn = within(shell).getByTestId("worker-attach-trigger-btn");
    await user.click(plusBtn);

    const menu = await screen.findByTestId("worker-attach-menu");
    expect(within(menu).getByTestId("worker-attach-image-item")).toHaveTextContent("上传图片");
    expect(within(menu).getByTestId("worker-attach-link-item")).toHaveTextContent("添加链接");
    expect(within(menu).getByTestId("worker-slash-trigger-btn")).toHaveTextContent("能力指令");

    // 1. 添加链接并仅附带链接发送
    await user.click(within(menu).getByTestId("worker-attach-link-item"));
    const linkForm = await screen.findByTestId("worker-link-form");
    await user.type(within(linkForm).getByTestId("dispatch-link-url-input"), "example.com/codex");
    await user.type(within(linkForm).getByTestId("dispatch-link-title-input"), "Codex 参考");
    await user.click(within(linkForm).getByTestId("dispatch-link-submit-btn"));

    expect(await within(shell).findByTestId("worker-pending-links")).toHaveTextContent("Codex 参考");
    const sendBtn = within(shell).getByTestId("drawer-steer-send");
    await waitFor(() => expect(sendBtn).not.toBeDisabled());
    await user.click(sendBtn);

    await waitFor(() => expect(onSendWithQuotes).toHaveBeenCalledTimes(1));
    expect(onSendWithQuotes.mock.calls[0]?.[0]?.text).toContain("https://example.com/codex");

    // 2. 通过隐藏 file input 上传图片并纯图片发送
    const fileInput = within(shell).getByTestId("worker-image-input") as HTMLInputElement;
    const file = new File([new Uint8Array([137, 80, 78, 71])], "ref.png", {
      type: "image/png",
    });
    fireEvent.change(fileInput, { target: { files: [file] } });

    await waitFor(() => {
      expect(within(shell).getByTestId("worker-pending-attachments")).toHaveTextContent("ref.png");
    });
    await waitFor(() => expect(sendBtn).not.toBeDisabled());
    await user.click(sendBtn);

    await waitFor(() => expect(onSendWithQuotes).toHaveBeenCalledTimes(2));
    expect(onSendWithQuotes.mock.calls[1]?.[0]?.attachmentIds).toEqual(["datt-worker-1"]);

    // 3. 能力指令菜单打开斜杠面板并填入指令
    await user.click(plusBtn);
    await user.click(await screen.findByTestId("worker-slash-trigger-btn"));
    const palette = await within(shell).findByTestId("cui-slash-palette");
    await user.click(within(palette).getByTestId("cui-slash-item-gs-web-rapid-prototype"));
    await user.click(within(shell).getByRole("button", { name: "填入对话指令" }));
    expect(onDraftChange).toHaveBeenCalledWith(expect.stringContaining("/proto-web"));
  });

  it("提供 Codex 风格模型与推理档位切换器：支持 Portal 浮层、多 CLI 标签、搜索、热切换反馈与合入禁用态", async () => {
    const user = userEvent.setup();
    const onSwitch = vi.fn().mockResolvedValue({
      switchMode: "same_cli_hot_switch",
      sessionPreserved: true,
    });

    const { rerender } = render(
      <WorkerLiveChatPanel
        projectId="proj-1"
        variant="drawer"
        compact
        hideHeaderContext
        taskTitle="统一输入框"
        roleLabel="开发"
        jobStatus="running"
        elapsedLabel="18s"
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
        modelSwitcher={{
          providerId: "opencode2",
          modelId: "opencode-go/deepseek-r2",
          modelLabel: "DeepSeek R2",
          modelEffort: "medium",
          providers: makeProviders(),
          canSwitch: true,
          isLiveSession: true,
          onSwitch,
        }}
      />,
    );

    const modelTrigger = screen.getByTestId("worker-model-switcher-trigger");
    expect(modelTrigger).toHaveTextContent("DeepSeek R2");
    expect(modelTrigger.className).not.toContain("gs-badge");

    const effortTrigger = screen.getByTestId("worker-effort-switcher-trigger");
    expect(effortTrigger).toBeInTheDocument();

    // 点击展开 Portal 浮层（位于 document.body，不被抽屉 overflow-hidden 裁切）
    await user.click(modelTrigger);
    const modelMenu = await screen.findByTestId("worker-model-switcher-menu");
    expect(modelMenu.parentElement).toBe(document.body);

    // 模型数 >= 8 自动出现搜索框
    const searchInput = within(modelMenu).getByTestId("worker-model-search-input");
    await user.type(searchInput, "GPT 5.3");
    expect(within(modelMenu).getByText("GPT 5.3")).toBeInTheDocument();

    // 切换至另一个 CLI 标签并选择模型
    await user.clear(searchInput);
    await user.click(within(modelMenu).getByTestId("worker-model-cli-antigravity"));
    await user.click(within(modelMenu).getByText("Gemini 4 Neon"));

    await waitFor(() => {
      expect(onSwitch).toHaveBeenCalledWith({
        providerId: "antigravity",
        modelId: "gemini-4-neon",
        modelEffort: expect.any(String),
      });
    });
    expect(await screen.findByTestId("worker-model-switch-feedback")).toHaveTextContent(
      "已无损热切换",
    );

    // 点击推理档位触发器切换档位
    await user.click(effortTrigger);
    const effortMenu = await screen.findByTestId("worker-effort-switcher-menu");
    expect(effortMenu.parentElement).toBe(document.body);
    await user.click(within(effortMenu).getByRole("option", { name: /High/i }));
    await waitFor(() => {
      expect(onSwitch).toHaveBeenLastCalledWith({
        providerId: "opencode2",
        modelId: "opencode-go/deepseek-r2",
        modelEffort: "high",
      });
    });

    // 合入中 / 已合入禁止切换
    rerender(
      <WorkerLiveChatPanel
        projectId="proj-1"
        variant="canvas"
        hideHeaderContext
        taskTitle="统一输入框"
        roleLabel="开发"
        jobStatus="merged"
        entries={makeSampleEntries()}
        rawLogs={[]}
        loading={false}
        liveActivity={null}
        canSendMessage={false}
        cannotSendReason="任务已合入"
        showComposer={true}
        draftText=""
        onDraftChange={vi.fn()}
        sending={false}
        onSend={vi.fn()}
        modelSwitcher={{
          providerId: "opencode2",
          modelId: "opencode-go/deepseek-r2",
          modelLabel: "DeepSeek R2",
          modelEffort: "medium",
          providers: makeProviders(),
          canSwitch: false,
          disabledReason: "当前工单处于合入中或已合入阶段，暂不支持切换模型或 CLI",
          isLiveSession: false,
          onSwitch,
        }}
      />,
    );
    expect(screen.getByTestId("worker-model-switcher-trigger")).toBeDisabled();
  });

  it("在用户消息气泡中回显附带图片缩略图并支持点击灯箱预览", async () => {
    const user = userEvent.setup();
    const att: DispatchAttachment = {
      id: "datt-echo-1",
      projectId: "proj-1",
      messageId: null,
      name: "mockup.png",
      mimeType: "image/png",
      sizeBytes: 2048,
      isImage: true,
      url: "/api/projects/proj-1/dispatch/attachments/datt-echo-1",
      createdAt: 1_765_500_000_000,
    };

    render(
      <WorkerLiveChatPanel
        projectId="proj-1"
        variant="canvas"
        hideHeaderContext
        taskTitle="统一输入框"
        roleLabel="开发"
        jobStatus="running"
        entries={makeSampleEntries([att])}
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

    const gallery = await screen.findByTestId("worker-message-attachments");
    const img = within(gallery).getByAltText("mockup.png");
    expect(img).toBeInTheDocument();
    await user.click(img);
    expect(await screen.findByTestId("media-lightbox")).toBeInTheDocument();
  });

  it("ProjectWorkerLiveSessionView 切换模型后优先采纳较新的 fetchedJob 并立即刷新触发器文案", async () => {
    const user = userEvent.setup();
    const now = 1_765_500_000_000;
    const staleJob: WorkerJob = {
      id: "tkt-fresh",
      projectId: "proj-1",
      dispatchMessageId: "cap-1",
      orcaDispatchId: "sess-1",
      taskTitle: "验证新鲜度",
      roleLabel: "前端开发",
      agentId: "opencode2",
      modelId: "opencode-go/deepseek-r2",
      modelEffort: "medium",
      effectiveModelLabel: "DeepSeek R2",
      modelTier: "t2",
      worktreeMode: "isolated_worktree",
      skillIds: [],
      specMd: "测试切换模型后 UI 刷新",
      dependsOnJobIds: [],
      attemptNo: 1,
      maxAutoHealRounds: 2,
      status: "running",
      lastError: null,
      resultSummary: null,
      previewUrl: null,
      finishedAt: null,
      createdAt: now,
      updatedAt: now + 1000,
    };
    let latestJob: WorkerJob = { ...staleJob };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const rawUrl = typeof input === "string" ? input : input.toString();
      const url = new URL(rawUrl, "http://127.0.0.1:3900");
      const pathname = url.pathname;
      const method = (init?.method ?? "GET").toUpperCase();

      if (pathname === "/api/auth/me") {
        return jsonResponse({
          user: {
            id: "u1",
            username: "admin",
            displayName: "制作人",
            role: "producer",
            isActive: true,
            mustChangePassword: false,
            allProjects: true,
            permissions: ["view", "discuss", "task_manage"],
            projectAccess: [],
            createdAt: now,
          },
        });
      }
      if (pathname === "/api/projects") {
        return jsonResponse({ projects: [] });
      }
      if (pathname === "/api/runtime/providers") {
        return jsonResponse({ providers: makeProviders() });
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
            providers: makeProviders(),
          },
        });
      }
      if (pathname === `/api/projects/proj-1/dispatch/workers/tkt-fresh/logs`) {
        return jsonResponse({
          job: latestJob,
          workers: [],
          activeWorkersCount: 1,
          canSendMessage: true,
          cannotSendReason: null,
          liveActivity: null,
          entries: makeSampleEntries(),
          messages: [],
        });
      }
      if (
        pathname === `/api/projects/proj-1/scheduling/tickets/tkt-fresh/handoff` &&
        method === "POST"
      ) {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          providerId?: string;
          modelId?: string;
          modelEffort?: string;
        };
        latestJob = {
          ...latestJob,
          agentId: body.providerId ?? latestJob.agentId,
          modelId: body.modelId ?? latestJob.modelId,
          modelEffort: body.modelEffort ?? "",
          effectiveModelLabel: "GPT 5.3",
          updatedAt: now + 9000,
        };
        return jsonResponse({
          ticket: {
            id: "tkt-fresh",
            providerId: latestJob.agentId,
            modelId: latestJob.modelId,
            modelEffort: latestJob.modelEffort,
          },
          switchMode: "same_cli_hot_switch",
          sessionPreserved: true,
        });
      }
      return jsonResponse({});
    });

    render(
      <StudioProvider>
        <ProjectWorkerLiveSessionView
          projectId="proj-1"
          projectName="Demo"
          jobId="tkt-fresh"
          jobs={[staleJob]}
        />
      </StudioProvider>,
    );

    const trigger = await screen.findByTestId("worker-model-switcher-trigger");
    expect(trigger).toHaveTextContent("DeepSeek R2");

    await user.click(trigger);
    const menu = await screen.findByTestId("worker-model-switcher-menu");
    await user.click(within(menu).getByText("GPT 5.3"));

    await waitFor(() => {
      expect(screen.getByTestId("worker-model-switcher-trigger")).toHaveTextContent(
        "GPT 5.3",
      );
    });
  });

  it("视觉复检回归：精简 CLI 标签与离线禁用态、无孤立换行圆点、同 CLI 热切换文案为模型切换", async () => {
    const user = userEvent.setup();
    const now = 1_765_500_000_000;
    const entries: WorkerStreamEntry[] = [
      ...makeSampleEntries(),
      {
        id: "wse-hot-switch",
        ticketId: "tkt-ui",
        assignmentId: "asg-1",
        seq: 3,
        role: "system",
        kind: "system_event",
        subject: "handoff",
        body: "同 CLI 会话内无损热切换: opencode2 / deepseek-r2 -> opencode2 / gpt-5.4",
        streaming: false,
        createdAt: now + 2000,
        updatedAt: now + 2000,
      },
    ];
    const providersWithOffline: DiscoveredProviderInfo[] = [
      ...makeProviders(),
      {
        id: "claude",
        displayName: "Claude Code",
        available: false,
        resolvedPath: null,
        version: null,
        supportsHttpMcp: false,
        supportsStdioMcp: true,
        models: [
          {
            id: "claude-sonnet-4",
            name: "Claude Sonnet 4",
            group: "Anthropic",
            displayName: "Claude Sonnet 4",
          },
        ],
      },
    ];

    render(
      <WorkerLiveChatPanel
        projectId="proj-1"
        variant="canvas"
        hideHeaderContext
        taskTitle="统一输入框"
        roleLabel="开发"
        jobStatus="running"
        elapsedLabel="8m 10s"
        entries={entries}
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
        modelSwitcher={{
          providerId: "opencode2",
          modelId: "opencode-go/deepseek-r2",
          modelLabel: "DeepSeek R2",
          modelEffort: "medium",
          providers: providersWithOffline,
          canSwitch: true,
          isLiveSession: true,
          onSwitch: vi.fn(),
        }}
      />,
    );

    // 1. 元信息栏不再渲染独立分隔圆点元素，杜绝移动端换行出现行首孤立圆点
    const metaFooter = screen.getByTestId("worker-session-meta-footer");
    const standaloneDots = Array.from(metaFooter.querySelectorAll("span")).filter(
      (s) => s.textContent?.trim() === "·",
    );
    expect(standaloneDots).toHaveLength(0);

    // 2. 同 CLI 热切换时间线标签为「模型切换」
    expect(screen.getByTestId("worker-handoff-event-wse-hot-switch")).toHaveTextContent(
      "模型切换",
    );

    // 3. CLI 标签精简展示且未就绪标签显示「离线」并禁用模型项
    await user.click(screen.getByTestId("worker-model-switcher-trigger"));
    const menu = await screen.findByTestId("worker-model-switcher-menu");
    expect(within(menu).getByTestId("worker-model-cli-opencode2")).toHaveTextContent("OpenCode");
    expect(within(menu).getByTestId("worker-model-cli-opencode2")).not.toHaveTextContent("ACP");
    const claudeTab = within(menu).getByTestId("worker-model-cli-claude");
    expect(claudeTab).toHaveTextContent("Claude Code");
    expect(claudeTab).toHaveTextContent("离线");

    await user.click(claudeTab);
    const offlineOption = within(menu).getByRole("option", { name: /Claude Sonnet 4/i });
    expect(offlineOption).toBeDisabled();
    expect(menu).toHaveTextContent("当前 CLI 未就绪，请先在设置中心检查");
  });
});
