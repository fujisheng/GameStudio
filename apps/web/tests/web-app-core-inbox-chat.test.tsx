import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { App } from "../src/App";
import {
  MockWebSocket,
  createMockState,
  createWebAppHarness,
  installFetchMock,
  type MockBackendState,
} from "./helpers/web-app-harness";

describe("@gamestudio/web PWA & Workbench — Core, Inbox & Chat (1-8)", () => {
  const { setupLifecycle, renderAppWithTabBridge, openViaCommandPalette } = createWebAppHarness();
  setupLifecycle();

  it("1. handles login flow and renders 4-Tab navigation & Desktop sidebar project list", async () => {
    const state = createMockState(false);
    installFetchMock(state);
    const user = userEvent.setup();

    render(<App />);

    const passwordInput = await screen.findByLabelText("登录密码");
    await user.type(passwordInput, "super-secret-pass");
    await user.click(screen.getByRole("button", { name: "登录并进入工作台" }));

    // 1) UI v3 外壳：ProjectRail (56px) + GlobalSidebar (268px) + GlobalOverviewView + 左下角头像收口
    const sidebar = await screen.findByTestId("desktop-sidebar");
    const rail = sidebar;
    expect(within(sidebar).getByTestId("v1-nav-inbox")).toBeInTheDocument();
    expect(within(rail).getByTestId("account-menu-trigger")).toBeInTheDocument();
    // footer holds v1-footer-settings-btn
    
    expect(within(sidebar).queryByTestId("palette-picker-button")).toBeNull();
    expect(within(sidebar).queryByTestId("pro-mode-toggle")).toBeNull();
    expect(await screen.findByText("FrostTD")).toBeInTheDocument();
    expect(await screen.findByText("3DBubble")).toBeInTheDocument();

    // 2) 移动端无底部导航且左滑抽屉保持纯项目维度，全局侧栏可直达工作室与管理入口

    expect(screen.queryByTestId("mobile-bottom-nav")).toBeNull();
    const origWidth = window.innerWidth;
    try {
      act(() => {
        Object.defineProperty(window, "innerWidth", {
          configurable: true,
          writable: true,
          value: 390,
        });
        window.dispatchEvent(new Event("resize"));
      });
      const tabBar = await screen.findByTestId("mobile-tab-bar");
      expect(within(tabBar).getByTestId("mobile-tab-comm")).toBeInTheDocument();
      expect(within(tabBar).getByTestId("mobile-tab-inbox")).toBeInTheDocument();
      expect(within(tabBar).getByTestId("mobile-tab-projects")).toBeInTheDocument();
      expect(within(tabBar).getByTestId("mobile-tab-me")).toBeInTheDocument();
      await user.click(within(tabBar).getByTestId("mobile-tab-comm"));
      await user.click(await screen.findByTestId("mobile-project-pill"));
      const mobileSheet = await screen.findByTestId("mobile-project-sheet");
      expect(within(mobileSheet).getByTestId("mobile-project-sheet-all-projects")).toBeInTheDocument();
      expect(within(mobileSheet).queryByText("游戏大厅")).toBeNull();
      expect(within(mobileSheet).queryByText("创作工作台")).toBeNull();
      await user.click(screen.getByTestId("mobile-project-sheet-scrim"));
      await waitFor(() => {
        expect(screen.queryByTestId("mobile-project-sheet")).toBeNull();
      });
    } finally {
      act(() => {
        Object.defineProperty(window, "innerWidth", {
          configurable: true,
          writable: true,
          value: origWidth,
        });
        window.dispatchEvent(new Event("resize"));
      });
    }

    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-all-projects"));
    await user.click(await screen.findByTestId("project-view-tab-team"));
    const globalToolsBar = await screen.findByTestId("col2-global-team-panel");
    expect(within(globalToolsBar).queryByText("全局调度")).toBeNull();
    expect(within(globalToolsBar).queryByText("方案讨论室")).toBeNull();
    expect(within(globalToolsBar).queryByText("创作工作室")).toBeNull();
    expect(within(globalToolsBar).queryByText("创意工作室")).toBeNull();
    expect(within(globalToolsBar).getByText("工作流编排")).toBeInTheDocument();
    expect(within(globalToolsBar).getByText("通用能力库")).toBeInTheDocument();
    expect(within(globalToolsBar).getByText("角色模板库")).toBeInTheDocument();
    expect(within(globalToolsBar).getByText("用户与权限")).toBeInTheDocument();
    expect(within(globalToolsBar).getByText("节点与治理")).toBeInTheDocument();
  });

  it("2. Inbox renders WebP thumbnail, strict sandbox iframe without allow-same-origin, approves/rejects gates, and resolves blockers", async () => {
    const state = createMockState(true);
    installFetchMock(state);
    const user = userEvent.setup();

    render(<App />);
    await openViaCommandPalette(user, "triage");
    await screen.findByTestId("turn-based-inbox-view");
    const backBtn2 = await screen.findByRole("button", { name: "返回收件箱列表" }).catch(() => null);
    if (backBtn2) {
      await user.click(backBtn2);
    }

    // Image thumbnail & zoom modal
    const thumbImg = await screen.findByAltText("frost-tower-ui.png");
    expect(thumbImg).toHaveAttribute("src", "/api/artifacts/art-img-1/thumbnail");

    await user.click(screen.getByRole("button", { name: "放大细看" }));
    const rawDialog = await screen.findByRole("dialog", {
      name: "原图查看: frost-tower-ui.png",
    });
    const rawImg = within(rawDialog).getByAltText("frost-tower-ui.png");
    expect(rawImg).toHaveAttribute("src", "/api/artifacts/art-img-1/raw");
    await user.click(screen.getByRole("button", { name: "关闭原图弹窗" }));

    // Strict HTML sandbox iframe check (CRITICAL: NO allow-same-origin!)
    const sandboxFrame = screen.getByTitle("沙箱预览: bbox-review.html");
    const sandboxSrc = sandboxFrame.getAttribute("src") ?? "";
    expect(sandboxSrc.startsWith("/sandbox/artifacts/art-html-1/?gsEmbedScroll=1&gsEmbedChannel=")).toBe(true);
    const sandboxAttr = sandboxFrame.getAttribute("sandbox") ?? "";
    expect(sandboxAttr).toContain("allow-scripts");
    expect(sandboxAttr).toContain("allow-forms");
    expect(sandboxAttr).not.toContain("allow-same-origin");

    // Reject untrusted origin & unknown event.source before accepting matching iframe contentWindow
    const iframeEl = sandboxFrame as HTMLIFrameElement;
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://evil.example",
          source: iframeEl.contentWindow,
          data: {
            type: "studio.gate.submit",
            payload: { hacked: true },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "null",
          source: window,
          data: {
            type: "studio.gate.submit",
            payload: { spoofedSource: true },
          },
        }),
      );
    });
    expect(
      screen.queryByText(/已捕获沙箱交互回传数据/),
    ).not.toBeInTheDocument();

    // Capture postMessage from authenticated sandboxed iframe and approve gate
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "null",
          source: iframeEl.contentWindow,
          data: {
            type: "studio.gate.submit",
            payload: { bboxes: [[12, 24, 128, 64]] },
          },
        }),
      );
    });
    expect(
      await screen.findByText(/已捕获沙箱交互回传数据/),
    ).toBeInTheDocument();

    const gateCard = screen.getByTestId("gate-card-gate-ui-1");
    await user.type(
      within(gateCard).getByLabelText("审批意见-gate-ui-1"),
      "冰霜质感很棒，通过",
    );
    await user.click(within(gateCard).getByRole("button", { name: "通过" }));

    await waitFor(() => {
      const decideCall = state.calls.find(
        (c) => c.path === "/api/gates/gate-ui-1/decide",
      );
      expect(decideCall?.body).toEqual({
        decision: "approved",
        comment: "冰霜质感很棒，通过",
        responsePayload: { bboxes: [[12, 24, 128, 64]] },
      });
    });

    // Resolve blocker
    const blockerCard = screen.getByTestId("blocker-card-blk-1");
    await user.click(
      within(blockerCard).getByRole("button", {
        name: "建议：恢复 BattleConfig 引用并重新编译",
      }),
    );
    await user.click(
      within(blockerCard).getByRole("button", { name: "标记解决" }),
    );

    await waitFor(() => {
      const resolveCall = state.calls.find(
        (c) => c.path === "/api/blockers/blk-1/resolve",
      );
      expect(resolveCall?.body).toMatchObject({
        resolutionNote: "恢复 BattleConfig 引用并重新编译",
      });
    });
  });

  it("2b. Inbox supports rejecting / requesting changes on a gate", async () => {
    const state = createMockState(true);
    installFetchMock(state);
    const user = userEvent.setup();

    render(<App />);
    await openViaCommandPalette(user, "triage");
    await screen.findByTestId("turn-based-inbox-view");
    const backBtn2b = await screen.findByRole("button", { name: "返回收件箱列表" }).catch(() => null);
    if (backBtn2b) {
      await user.click(backBtn2b);
    }
    const gateCard = await screen.findByTestId("gate-card-gate-ui-1");
    await user.type(
      within(gateCard).getByLabelText("审批意见-gate-ui-1"),
      "按钮对比度不够，请调亮",
    );
    await user.click(within(gateCard).getByRole("button", { name: "打回修改" }));

    await waitFor(() => {
      const decideCall = state.calls.find(
        (c) => c.path === "/api/gates/gate-ui-1/decide",
      );
      expect(decideCall?.body).toEqual({
        decision: "changes_requested",
        comment: "按钮对比度不够，请调亮",
        responsePayload: null,
      });
    });
  });

  it("3. Board and DAG views render tasks, SVG dependency edges, and create new tasks via modal", async () => {
    const state = createMockState(true);
    installFetchMock(state);
    const user = userEvent.setup();

    renderAppWithTabBridge();
    await openViaCommandPalette(user, "board");

    // Board renders tasks
    expect(
      await screen.findByText("T3 客户端战斗 HUD 联调"),
    ).toBeInTheDocument();

    // Switch to DAG view and verify SVG dependency edges
    await user.click(await screen.findByRole("button", { name: "任务 DAG" }));
    const svg = await screen.findByRole("img", { name: "项目任务 DAG 依赖图" });
    expect(svg.querySelector('[data-edge="t-design->t-ui"]')).not.toBeNull();
    expect(svg.querySelector('[data-edge="t-ui->t-client"]')).not.toBeNull();

    // Create new task via modal
    await user.click(screen.getByRole("button", { name: "+ 新建任务" }));
    const dialog = await screen.findByRole("dialog", { name: "新建任务" });
    await user.type(
      within(dialog).getByLabelText("任务标题 *"),
      "T4 冰霜塔 QA 自动化验收",
    );
    await user.click(within(dialog).getByRole("button", { name: "创建任务" }));

    await waitFor(() => {
      const createCall = state.calls.find(
        (c) =>
          c.method === "POST" &&
          c.path === "/api/projects/proj-frosttd/tasks",
      );
      expect(createCall?.body).toMatchObject({
        title: "T4 冰霜塔 QA 自动化验收",
      });
    });
    expect(
      await screen.findByText("T4 冰霜塔 QA 自动化验收"),
    ).toBeInTheDocument();
  });

  it("4. Chats view collapses tool blocks, streams live WS transcript.delta, sends queue/interrupt chat, and cancels task", async () => {
    const state = createMockState(true);
    installFetchMock(state);
    const user = userEvent.setup();

    renderAppWithTabBridge();
    await openViaCommandPalette(user, "chats");

    // Collapsed tool block hides full output until clicked
    const toolBlock = await screen.findByTestId("tool-block-msg-tool-1");
    expect(
      within(toolBlock).queryByText(/FULL_TOOL_OUTPUT_SECRET_DETAIL/),
    ).not.toBeInTheDocument();

    await user.click(within(toolBlock).getByRole("button"));
    expect(
      within(toolBlock).getByText(/FULL_TOOL_OUTPUT_SECRET_DETAIL/),
    ).toBeInTheDocument();

    // Live WS transcript.delta streaming
    await waitFor(() => {
      expect(MockWebSocket.instances.length).toBeGreaterThan(0);
    });
    act(() => {
      MockWebSocket.instances[0]!.emitEvent({
        type: "transcript.delta",
        projectId: "proj-frosttd",
        taskId: "t-client",
        runId: "run-1",
        seq: 1,
        eventKind: "assistant_delta",
        text: "正在自动修复 FrostTowerConfig 引用...",
        ts: Date.now(),
      });
    });
    expect(
      await screen.findByText(/正在自动修复 FrostTowerConfig 引用\.\.\./),
    ).toBeInTheDocument();

    // Send queue mode message
    const composer = screen.getByLabelText("发送指令给 Agent");
    await user.type(composer, "先跑单元测试再继续");
    await user.click(screen.getByRole("button", { name: "排队发送" }));

    await waitFor(() => {
      const queueCall = state.calls.find(
        (c) =>
          c.path === "/api/tasks/t-client/chat" &&
          (c.body as { mode?: string })?.mode === "queue",
      );
      expect(queueCall?.body).toMatchObject({
        messageMd: "先跑单元测试再继续",
        mode: "queue",
      });
    });

    // Send interrupt mode message
    await user.type(composer, "立刻停止当前改动，改用方案 B");
    await user.click(screen.getByTestId("task-chat-plus-trigger-btn"));
    await user.click(await screen.findByRole("menuitemcheckbox", { name: /立即中断转向/ }));
    await user.click(screen.getByRole("button", { name: "立即中断转向" }));

    await waitFor(() => {
      const interruptCall = state.calls.find(
        (c) =>
          c.path === "/api/tasks/t-client/chat" &&
          (c.body as { mode?: string })?.mode === "interrupt",
      );
      expect(interruptCall?.body).toMatchObject({
        messageMd: "立刻停止当前改动，改用方案 B",
        mode: "interrupt",
      });
    });

    // Cancel task
    await user.click(
      screen.getByRole("button", { name: "强制停止/取消任务" }),
    );
    await waitFor(() => {
      expect(
        state.calls.some(
          (c) => c.method === "POST" && c.path === "/api/tasks/t-client/cancel",
        ),
      ).toBe(true);
    });
  });

  it("5. NodesAndGovernanceView creates Runner pairing token and force-releases active locks", async () => {
    const state = createMockState(true);
    installFetchMock(state);
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-all-projects"));
    await user.click(await screen.findByTestId("project-view-tab-team"));
    await user.click(await screen.findByTestId("col2-studio-tool-nodes"));

    // Create pairing token via modal
    await user.click(await screen.findByTestId("nodes-open-token-modal-btn"));
    const tokenInput = await screen.findByLabelText("Runner 令牌名称");
    await user.type(tokenInput, "MacStudio-Node");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "生成令牌" }));

    const createdBanner = await screen.findByTestId("created-runner-token");
    expect(
      within(createdBanner).getByText("gst_runner_plain_secret_token_999"),
    ).toBeInTheDocument();

    // Force-release active lock
    const lockRow = screen.getByTestId(
      "lock-row-runner-mac:project:proj-frosttd:unity-editor",
    );
    await user.click(
      within(lockRow).getByRole("button", { name: /管理锁/ }),
    );
    await user.click(
      await screen.findByRole("menuitem", { name: "强制释放锁" }),
    );

    await waitFor(() => {
      const releaseCall = state.calls.find(
        (c) => c.method === "POST" && c.path === "/api/locks/force-release",
      );
      expect(releaseCall?.body).toMatchObject({
        lockKey: "runner-mac:project:proj-frosttd:unity-editor",
      });
    });
  });

  it("6. InboxView attributes multi-gate postMessage strictly by iframe contentWindow and rejects mismatched gateId", async () => {
    const state = createMockState(true);
    const now = 1_765_000_000_000;
    state.artifacts["art-html-2"] = {
      id: "art-html-2",
      projectId: "proj-frosttd",
      taskId: "t-client",
      runId: "run-1",
      uploadedByMemberId: "member-dev",
      kind: "html_bundle",
      name: "gate2-review.html",
      storageRelPath: "proj-frosttd/t-client/art-html-2/gate2-review.html",
      entryFile: "index.html",
      mimeType: "text/html",
      sizeBytes: 4096,
      metadata: {},
      pinned: false,
      createdAt: now,
      thumbnailReady: false,
    };
    state.gates.push({
      id: "gate-ui-2",
      projectId: "proj-frosttd",
      taskId: "t-client",
      runId: "run-1",
      gateType: "interactive_review",
      onApprove: "resume_task",
      title: "第二个沙箱审批闸门",
      summaryMd: "验证多闸门并发提交归属",
      reviewerMemberId: "member-producer",
      artifactIds: ["art-html-2"],
      interactiveSchema: null,
      status: "pending",
      responseComment: null,
      responsePayload: null,
      decidedAt: null,
      createdAt: now + 1000,
      projectName: "FrostTD",
      projectSlug: "frost-td",
      taskTitle: "T3 客户端战斗 HUD 联调",
      taskPriority: "p0",
      taskStatus: "in_review",
    });

    installFetchMock(state);
    const user = userEvent.setup();
    render(<App />);
    await openViaCommandPalette(user, "triage");
    await screen.findByTestId("turn-based-inbox-view");
    const backBtn6 = await screen.findByRole("button", { name: "返回收件箱列表" }).catch(() => null);
    if (backBtn6) {
      await user.click(backBtn6);
    }

    const frame1 = (await screen.findByTitle(
      "沙箱预览: bbox-review.html",
    )) as HTMLIFrameElement;
    const frame2 = (await screen.findByTitle(
      "沙箱预览: gate2-review.html",
    )) as HTMLIFrameElement;

    // Cross-gate spoofing (frame1 claiming gate-ui-2) must be rejected
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "null",
          source: frame1.contentWindow,
          data: {
            type: "studio.gate.submit",
            gateId: "gate-ui-2",
            payload: { spoofed: true },
          },
        }),
      );
    });
    expect(
      screen.queryByText(/已捕获沙箱交互回传数据/),
    ).not.toBeInTheDocument();

    // Legitimate submission from frame2 without explicit gateId must bind ONLY to gate-ui-2
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "null",
          source: frame2.contentWindow,
          data: {
            type: "studio.gate.submit",
            payload: { choice: "variant-b" },
          },
        }),
      );
    });

    const gate1Card = screen.getByTestId("gate-card-gate-ui-1");
    const gate2Card = screen.getByTestId("gate-card-gate-ui-2");
    expect(
      await within(gate2Card).findByText(/"choice":"variant-b"/),
    ).toBeInTheDocument();
    expect(
      within(gate1Card).queryByText(/已捕获沙箱交互回传数据/),
    ).not.toBeInTheDocument();
  });

  it("7. TaskChatPanel loads latest tail with direction=desc, prepends older pages, preserves state across unrelated WS events, dedupes live deltas on turn_done, and switches to structured_thread with reply error handling", async () => {
    const state = createMockState(true);
    const baseTs = 1_765_000_000_000;
    const sixtyMessages: MockBackendState["messagesByTask"][string] = [];
    for (let i = 1; i <= 60; i++) {
      if (i === 55) {
        sixtyMessages.push({
          id: `msg-${i}`,
          conversationId: "conv-client",
          senderMemberId: "member-dev",
          senderKind: "agent",
          msgType: "tool_event",
          bodyMd: "TOOL_OUTPUT_EXPAND_PRESERVED_55",
          payload: { eventKind: "tool_use", toolName: "unity_compile" },
          sourceExternalId: null,
          turnPairId: null,
          replyToMessageId: null,
          createdAt: baseTs + i * 1000,
        });
      } else {
        sixtyMessages.push({
          id: `msg-${i}`,
          conversationId: "conv-client",
          senderMemberId: "member-dev",
          senderKind: "agent",
          msgType: "chat",
          bodyMd: `历史消息文本 #${i}`,
          payload: {},
          sourceExternalId: null,
          turnPairId: null,
          replyToMessageId: null,
          createdAt: baseTs + i * 1000,
        });
      }
    }
    state.messagesByTask["t-client"] = sixtyMessages;
    state.structuredMessagesByTask = {
      "t-client": [
        {
          id: "q-struct-1",
          conversationId: "conv-client-structured",
          senderMemberId: "member-dev",
          senderKind: "agent",
          msgType: "question",
          bodyMd: "跨成员协商提问：冰霜塔是否启用定点小数？",
          payload: { targetMemberId: "member-producer" },
          sourceExternalId: null,
          turnPairId: "pair-1",
          replyToMessageId: null,
          createdAt: baseTs + 70_000,
        },
      ],
    };
    state.failNextReply = true;

    installFetchMock(state);
    const user = userEvent.setup();
    renderAppWithTabBridge();
    await openViaCommandPalette(user, "chats");

    // Initial load uses direction=desc and renders newest message #60 immediately
    expect(await screen.findByText("历史消息文本 #60")).toBeInTheDocument();
    expect(screen.queryByText("历史消息文本 #1")).not.toBeInTheDocument();
    const initialMsgCall = state.calls.find(
      (c) =>
        c.method === "GET" &&
        c.path === "/api/tasks/t-client/messages" &&
        c.search.includes("direction=desc"),
    );
    expect(initialMsgCall).toBeDefined();

    // Expand tool #55 and send a chat message to set feedbackBanner
    const tool55 = screen.getByTestId("tool-block-msg-55");
    await user.click(within(tool55).getByRole("button"));
    expect(
      within(tool55).getByText(/TOOL_OUTPUT_EXPAND_PRESERVED_55/),
    ).toBeInTheDocument();

    const composer = screen.getByLabelText("发送指令给 Agent");
    await user.type(composer, "请保留当前窗口状态");
    await user.click(screen.getByRole("button", { name: "排队发送" }));
    expect(
      await screen.findByText("已排队发送给运行中的 Agent"),
    ).toBeInTheDocument();

    const msgFetchCountBeforeUnrelatedWs = state.calls.filter(
      (c) => c.method === "GET" && c.path === "/api/tasks/t-client/messages",
    ).length;

    // Emit unrelated task WS event -> must NOT wipe expanded tool or feedbackBanner or refetch t-client messages
    await waitFor(() => {
      expect(MockWebSocket.instances.length).toBeGreaterThan(0);
    });
    act(() => {
      MockWebSocket.instances[0]!.emitEvent({
        type: "task.updated",
        projectId: "proj-frosttd",
        taskId: "t-unrelated-other",
        status: "in_progress",
        progressPct: 50,
        ts: Date.now(),
      });
    });
    await new Promise((r) => setTimeout(r, 30));
    expect(
      within(screen.getByTestId("tool-block-msg-55")).getByText(
        /TOOL_OUTPUT_EXPAND_PRESERVED_55/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("已排队发送给运行中的 Agent"),
    ).toBeInTheDocument();
    expect(
      state.calls.filter(
        (c) => c.method === "GET" && c.path === "/api/tasks/t-client/messages",
      ).length,
    ).toBe(msgFetchCountBeforeUnrelatedWs);

    // Load more twice -> reveals local #11..#30 then fetches & prepends #1..#10 chronologically
    await user.click(screen.getByRole("button", { name: /加载更早消息/ }));
    expect(await screen.findByText("历史消息文本 #11")).toBeInTheDocument();
    expect(screen.queryByText("历史消息文本 #1")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /加载更早消息/ }));
    const oldestEl = await screen.findByText("历史消息文本 #1");
    const newerEl = screen.getByText("历史消息文本 #11");
    expect(
      Boolean(
        oldestEl.compareDocumentPosition(newerEl) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);

    // Live delta + turn_done -> persisted tail reload clears live deltas without duplication
    act(() => {
      MockWebSocket.instances[0]!.emitEvent({
        type: "transcript.delta",
        projectId: "proj-frosttd",
        taskId: "t-client",
        runId: "run-1",
        seq: 1,
        eventKind: "assistant_delta",
        text: "TURN_DEDUP_STREAM_TEXT",
        ts: Date.now(),
      });
    });
    expect(
      await screen.findByText(/TURN_DEDUP_STREAM_TEXT/),
    ).toBeInTheDocument();

    state.messagesByTask["t-client"]!.push({
      id: "msg-persisted-turn-1",
      conversationId: "conv-client",
      senderMemberId: "member-dev",
      senderKind: "agent",
      msgType: "chat",
      bodyMd: "TURN_DEDUP_STREAM_TEXT",
      payload: { runId: "run-1", eventKind: "assistant_delta", firstSeq: 1, lastSeq: 1 },
      sourceExternalId: "transcript:run-1:turn:0:seg:0:assistant",
      turnPairId: null,
      replyToMessageId: null,
      createdAt: baseTs + 80_000,
    });
    act(() => {
      MockWebSocket.instances[0]!.emitEvent({
        type: "transcript.delta",
        projectId: "proj-frosttd",
        taskId: "t-client",
        runId: "run-1",
        seq: 2,
        eventKind: "turn_done",
        ts: Date.now(),
      });
    });

    await waitFor(() => {
      expect(
        screen.queryByTestId("live-transcript-stream"),
      ).not.toBeInTheDocument();
      expect(screen.getAllByText("TURN_DEDUP_STREAM_TEXT")).toHaveLength(1);
    });

    // Switch to structured_thread tab & test handleReplyQuestion error handling + retry
    await user.click(
      screen.getByRole("tab", { name: "跨成员协商 (structured_thread)" }),
    );
    expect(
      await screen.findByText("跨成员协商提问：冰霜塔是否启用定点小数？"),
    ).toBeInTheDocument();

    const replyInput = screen.getByLabelText("回复提问-q-struct-1");
    await user.type(replyInput, "启用 3500 bps 定点小数");
    await user.click(screen.getByRole("button", { name: "回复" }));

    expect(
      await screen.findByRole("alert"),
    ).toHaveTextContent("回复投递失败：模拟网络异常");
    expect(replyInput).toHaveValue("启用 3500 bps 定点小数");

    // Retry succeeds cleanly
    await user.click(screen.getByRole("button", { name: "回复" }));
    expect(
      await screen.findByText("启用 3500 bps 定点小数"),
    ).toBeInTheDocument();
  });

  it("8. NodesAndGovernanceView renders skill requiredTools input, ArtifactPreview falls back to raw when thumbnailReady=false, WS bursts coalesce /api/chats, and WS reconnect resynchronizes state", async () => {
    const state = createMockState(true);
    state.artifacts["art-img-1"] = {
      ...state.artifacts["art-img-1"]!,
      thumbnailReady: false,
    };
    installFetchMock(state);
    const user = userEvent.setup();

    renderAppWithTabBridge();
    await openViaCommandPalette(user, "triage");

    // ArtifactPreview falls back to raw URL when thumbnailReady is false
    const img = await screen.findByAltText("frost-tower-ui.png");
    expect(img).toHaveAttribute("src", "/api/artifacts/art-img-1/raw");

    await waitFor(() => {
      expect(MockWebSocket.instances.length).toBeGreaterThan(0);
    });
    const firstWs = MockWebSocket.instances[0]!;
    await waitFor(() => {
      expect(firstWs.readyState).toBe(1);
    });

    // Burst 5 task.updated events -> coalesced into a single GET /api/chats request
    const chatsBeforeBurst = state.calls.filter(
      (c) => c.method === "GET" && c.path === "/api/chats",
    ).length;
    act(() => {
      for (let i = 0; i < 5; i++) {
        firstWs.emitEvent({
          type: "task.updated",
          projectId: "proj-frosttd",
          taskId: "t-client",
          status: "in_progress",
          progressPct: 60 + i,
          ts: Date.now() + i,
        });
      }
    });
    await new Promise((r) => setTimeout(r, 250));
    const chatsAfterBurst = state.calls.filter(
      (c) => c.method === "GET" && c.path === "/api/chats",
    ).length;
    expect(chatsAfterBurst - chatsBeforeBurst).toBe(1);

    // WS disconnect & reconnect triggers refreshAll() resynchronization
    const projectsCallsBeforeReconnect = state.calls.filter(
      (c) => c.method === "GET" && c.path === "/api/projects",
    ).length;
    act(() => {
      firstWs.close();
    });
    await waitFor(
      () => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(1);
        const projectsCallsAfterReconnect = state.calls.filter(
          (c) => c.method === "GET" && c.path === "/api/projects",
        ).length;
        expect(projectsCallsAfterReconnect).toBeGreaterThan(
          projectsCallsBeforeReconnect,
        );
      },
      { timeout: 3000 },
    );

    // Skill requiredTools input via NodesAndGovernanceView -> 通用能力库 (ProjectCapabilitiesView)
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-all-projects"));
    await user.click(await screen.findByTestId("project-view-tab-team"));
    await user.click(await screen.findByTestId("col2-studio-tool-nodes"));
    await user.click(await screen.findByTestId("nodes-more-menu-trigger"));
    await user.click(await screen.findByRole("menuitem", { name: "通用能力库" }));
    await user.click(await screen.findByTestId("new-capability-button"));
    await user.type(
      await screen.findByPlaceholderText("unity-compile-verify"),
      "shader-validator",
    );
    await user.type(
      screen.getByPlaceholderText("例如：Unity 编译与验证"),
      "Shader 校验器",
    );
    await user.type(
      screen.getByLabelText("声明依赖工具（逗号分隔）"),
      "unity-cli, shader-lint",
    );
    const mdArea = screen.getByLabelText(/能力包完整指令规范/);
    await user.clear(mdArea);
    await user.type(mdArea, "# Check shader variants");
    await user.click(screen.getByRole("button", { name: "保存能力包" }));

    await waitFor(() => {
      const skillCall = state.calls.find(
        (c) => c.method === "POST" && c.path === "/api/skills",
      );
      expect(skillCall?.body).toMatchObject({
        slug: "shader-validator",
        name: "Shader 校验器",
        requiredTools: ["unity-cli", "shader-lint"],
      });
    });

    // Clicking a specific project in ProjectRail navigates into project workspace; CommandPalette opens Board
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-item-proj-bubble"));
    await openViaCommandPalette(user, "board");
    const boardSelect = await screen.findByLabelText("看板当前项目");
    expect(boardSelect).toHaveAttribute("data-value", "proj-bubble");
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-item-proj-frosttd"));
    await openViaCommandPalette(user, "board");
    expect(screen.getByLabelText("看板当前项目")).toHaveAttribute(
      "data-value",
      "proj-frosttd",
    );
  });
});
