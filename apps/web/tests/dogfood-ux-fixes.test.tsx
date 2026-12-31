import fs from "node:fs";
import path from "node:path";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OrgMessage, ProjectOrgMember, SupervisorMission, WorkerStreamEntry } from "@gamestudio/protocol";
import {
  describeToolCall,
  formatLiveActivityHeadline,
  groupWorkerStreamBlocks,
} from "../src/lib/worker-stream-presenter";
import { evolveOrgThreadMessages } from "../src/lib/v3/chat-message-evolution";
import { StudioWsClient } from "../src/lib/ws";
import { OrgMessageCard, shouldSuppressMessageBodyForCard } from "../src/components/v3/comm/OrgMessageCard";
import { SupervisorReportView } from "../src/components/v3/comm/SupervisorReportView";
import { UnifiedSupervisorChatBody } from "../src/components/v3/comm/UnifiedSupervisorChatBody";
import { WorkerSessionBreadcrumb } from "../src/components/WorkerSessionBreadcrumb";
import { ExecutionTelemetryStrip } from "../src/components/execution/ExecutionTelemetryStrip";
import { TaskProcessRecordsSection } from "../src/components/v3/board/TaskProcessRecordsSection";
import { TaskPublishedDocsSection } from "../src/components/v3/board/TaskPublishedDocsSection";
import { TaskSubtasksTreeSection } from "../src/components/v3/board/TaskSubtasksTreeSection";
import {
  ChatSenderHeaderLine,
  resolveOtherHumanOrBotIdentity,
} from "../src/components/chat/ChatSenderIdentity";
import { sanitizeSupervisorPreview } from "../src/lib/v3/chat-bot-tree";
import {
  requestJson,
  ApiError,
} from "../src/lib/api";
import { setAppSessionToken, setServerBaseUrl } from "../src/lib/runtime";
import * as apiModule from "../src/lib/api";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import { TurnBasedInboxView } from "../src/components/v3/inbox/TurnBasedInboxView";
import {
  registerInboxCol2Mount,
  resetInboxCol2StoreForTests,
  syncInboxRemoteData,
} from "../src/lib/v3/inbox-col2-store";

const WEB_ROOT = path.resolve(__dirname, "..");

function makeDirectorMember(overrides: Partial<ProjectOrgMember> = {}): ProjectOrgMember {
  return {
    memberId: "mem-director",
    projectId: "proj-1",
    kind: "bot",
    displayName: "项目总管",
    title: "项目总管",
    orgRole: "director",
    enabled: true,
    sortOrder: 0,
    avatar: { presetId: "b01" },
    slug: "director",
    userId: null,
    description: null,
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  } as ProjectOrgMember;
}

function makeOrgMsg(overrides: Partial<OrgMessage> = {}): OrgMessage {
  return {
    id: overrides.id ?? "omsg-1",
    projectId: "proj-1",
    threadId: "thr-home",
    version: overrides.version ?? 1,
    authorKind: overrides.authorKind ?? "bot",
    authorMemberId: overrides.authorMemberId ?? "mem-director",
    authorUserId: overrides.authorUserId ?? null,
    msgType: overrides.msgType ?? "chat",
    subject: overrides.subject ?? "",
    bodyMd: overrides.bodyMd ?? "正文",
    payload: overrides.payload ?? {},
    createdAt: overrides.createdAt ?? 1000,
    replyToMessageId: overrides.replyToMessageId ?? null,
    workItemId: overrides.workItemId ?? null,
    ...overrides,
  } as OrgMessage;
}

function makeStreamEntry(overrides: Partial<WorkerStreamEntry>): WorkerStreamEntry {
  return {
    id: overrides.id ?? "e-1",
    kind: overrides.kind ?? "tool_call",
    body: overrides.body ?? "",
    toolTitle: overrides.toolTitle ?? "tool",
    toolKind: overrides.toolKind ?? "",
    toolStatus: overrides.toolStatus ?? "completed",
    streaming: overrides.streaming ?? false,
    ...overrides,
  } as WorkerStreamEntry;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (window as unknown as Record<string, unknown>).gsDesktop;
  delete (window as unknown as Record<string, unknown>).gameStudioDesktop;
  setAppSessionToken(null);
  setServerBaseUrl("");
  resetInboxCol2StoreForTests();
});

describe("Item 1: worker-stream-presenter categorization, step-count parity & env stripping", () => {
  it("routes mcp_gs-worker_* tools to fine-grained categories instead of collab", () => {
    expect(
      describeToolCall(makeStreamEntry({ toolTitle: "mcp_gs-worker_workspace_read_file src/a.ts" })).category,
    ).toBe("read");
    expect(
      describeToolCall(makeStreamEntry({ toolTitle: "mcp_gs-worker_workspace_list_dir src" })).category,
    ).toBe("read");
    expect(
      describeToolCall(makeStreamEntry({ toolTitle: "mcp_gs-worker_workspace_search_code foo" })).category,
    ).toBe("search");
    expect(
      describeToolCall(makeStreamEntry({ toolTitle: "mcp_gs-worker_workspace_expand_symbol bar" })).category,
    ).toBe("execute");
    expect(
      describeToolCall(makeStreamEntry({ toolTitle: "mcp_gs-worker_workspace_git_status" })).category,
    ).toBe("execute");
    expect(
      describeToolCall(makeStreamEntry({ toolTitle: "mcp_gs-worker_worker_consult 咨询主管" })).category,
    ).toBe("collab");
    expect(
      describeToolCall(makeStreamEntry({ toolTitle: "mcp_gs-worker_worker_report 完成报告" })).verb,
    ).toBe("汇报");
    expect(
      describeToolCall(makeStreamEntry({ toolTitle: "mcp_gs-worker_worker_request_merge 请求合入" })).verb,
    ).toBe("合入");
  });

  it("classifies shell test/build commands as execute even when path contains read, and strips leading env vars", () => {
    const desc = describeToolCall(
      makeStreamEntry({
        toolTitle: "Run STUDIO_PORT= TMPDIR=/Volumes/FData/tmp npx vitest run read-helper.test.ts",
      }),
    );
    expect(desc.category).toBe("execute");
    expect(desc.verb).toBe("执行");
    expect(desc.target).not.toMatch(/STUDIO_PORT=|TMPDIR=/);
    expect(desc.target).toContain("npx vitest run read-helper.test.ts");

    const liveHeadline = formatLiveActivityHeadline({
      phase: "tool_running",
      phaseStartedAt: Date.now(),
      toolCallCount: 1,
      currentToolTitle: "STUDIO_PORT= TMPDIR=/Volumes/FData/tmp npx tsc --noEmit",
      lastEventAt: Date.now(),
      consecutiveFailureStreak: 0,
    });
    expect(liveHeadline).not.toMatch(/STUDIO_PORT=|TMPDIR=/);
    expect(liveHeadline).toContain("npx tsc --noEmit");
  });

  it("keeps process step headline total strictly equal to sum of detailLine breakdown in live and done modes", () => {
    const entries: WorkerStreamEntry[] = [
      makeStreamEntry({ id: "t1", kind: "thinking", body: "先分析问题" }),
      makeStreamEntry({ id: "e1", toolTitle: "mcp_gs-worker_workspace_read_file a.ts", toolStatus: "completed" }),
      makeStreamEntry({ id: "e2", toolTitle: "mcp_gs-worker_workspace_search_code foo", toolStatus: "completed" }),
      makeStreamEntry({ id: "e3", toolTitle: "npx vitest run read-helper.test.ts", toolStatus: "running" }),
      makeStreamEntry({ id: "t2", kind: "thinking", body: "正在推导", streaming: true }),
    ];
    const [liveBlock] = groupWorkerStreamBlocks(entries, { jobStatus: "running" });
    expect(liveBlock?.type).toBe("process_run");
    if (liveBlock?.type === "process_run") {
      const headlineMatch = /(\d+)\s*步/.exec(liveBlock.summary.headline);
      const breakdownSum = [...liveBlock.summary.detailLine.matchAll(/(?:读取|编辑|执行|检索|协作|操作|思考)\s+(\d+)/g)].reduce(
        (acc, m) => acc + Number(m[1]),
        0,
      );
      expect(headlineMatch).not.toBeNull();
      expect(Number(headlineMatch![1])).toBe(breakdownSum);
    }
  });
});

describe("Item 2 & 3: single active tasks card, no brief/mission strip, clean outcome_card, WS org.message.updated", () => {
  it("deduplicates messages by id and keeps the latest updated version in evolveOrgThreadMessages", () => {
    const older = makeOrgMsg({ id: "omsg-dup", bodyMd: "旧版本", version: 1, createdAt: 1000 });
    const newer = makeOrgMsg({ id: "omsg-dup", bodyMd: "新版本", version: 2, createdAt: 1000 });
    const out = evolveOrgThreadMessages([older, newer]);
    expect(out).toHaveLength(1);
    expect(out[0]?.bodyMd).toBe("新版本");
  });

  it("StudioWsClient accepts org.message.updated without dropping it", () => {
    class FakeWs {
      static last: FakeWs | null = null;
      readyState = 1;
      onopen: ((e: Event) => void) | null = null;
      onmessage: ((e: MessageEvent) => void) | null = null;
      onerror: ((e: Event) => void) | null = null;
      onclose: ((e: CloseEvent) => void) | null = null;
      constructor() {
        FakeWs.last = this;
      }
      send() {}
      close() {}
    }
    vi.stubGlobal("WebSocket", FakeWs as unknown as typeof WebSocket);
    const client = new StudioWsClient();
    const received: unknown[] = [];
    client.onEvent((ev) => received.push(ev));
    client.connect();
    FakeWs.last?.onmessage?.(
      new MessageEvent("message", {
        data: JSON.stringify({
          type: "org.message.updated",
          projectId: "proj-1",
          threadId: "thr-home",
          messageId: "omsg-9",
          msgType: "report",
          ts: 12345,
        }),
      }),
    );
    expect(received).toHaveLength(1);
    expect((received[0] as { type: string }).type).toBe("org.message.updated");
    client.disconnect();
  });

  it("SupervisorReportView no longer injects bottom SupervisorBriefCard", () => {
    render(
      <SupervisorReportView
        projectId="proj-1"
        directorMember={makeDirectorMember()}
        chatSlot={<div data-testid="dummy-chat-slot">chat</div>}
      />,
    );
    expect(screen.queryByTestId("supervisor-brief-card")).toBeNull();
  });

  it("UnifiedSupervisorChatBody hides SupervisorMissionStrip and consolidates active tasks into one card", async () => {
    const cap1 = makeOrgMsg({
      id: "cap-1",
      msgType: "status",
      bodyMd: "正在推进任务 A",
      payload: {
        cardKind: "progress_capsule",
        status: "running",
        steps: [{ jobId: "job-a", title: "修复工具分类", status: "running" }],
      },
      createdAt: 2000,
    });
    const cap2 = makeOrgMsg({
      id: "cap-2",
      msgType: "status",
      bodyMd: "正在推进任务 B",
      payload: {
        cardKind: "progress_capsule",
        status: "queued",
        steps: [{ jobId: "job-b", title: "优化收件箱", status: "queued" }],
      },
      createdAt: 3000,
    });
    const doneOutcome = makeOrgMsg({
      id: "out-1",
      msgType: "report",
      bodyMd: "已完成历史任务",
      payload: {
        cardKind: "outcome_card",
        status: "completed",
        title: "历史合入",
        summary: "已合入历史改动",
      },
      createdAt: 1000,
    });
    vi.spyOn(apiModule.api, "listOrgThreadMessages").mockResolvedValue({
      messages: [doneOutcome, cap1, cap2],
    } as never);
    vi.spyOn(apiModule.api, "markOrgThreadRead").mockResolvedValue({ ok: true } as never);
    const activeMission = {
      id: "mis-1",
      title: "并行治理任务",
      status: "executing",
      projectId: "proj-1",
    } as unknown as SupervisorMission;

    const { rerender } = render(
      <UnifiedSupervisorChatBody
        projectId="proj-1"
        directorMember={makeDirectorMember()}
        homeThread={{
          id: "thr-home",
          projectId: "proj-1",
          kind: "home",
          ownerMemberId: "mem-director",
          title: "主页",
          createdAt: 1000,
          updatedAt: 3000,
        } as never}
        members={[makeDirectorMember()]}
        missions={[activeMission]}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("supervisor-active-tasks-card")).toBeTruthy();
    });
    expect(screen.queryByTestId("supervisor-mission-strip")).toBeNull();
    expect(screen.queryByTestId("supervisor-brief-card")).toBeNull();
    const card = screen.getByTestId("supervisor-active-tasks-card");
    expect(card.textContent).toContain("当前执行任务");
    expect(card.textContent).toContain("修复工具分类");
    expect(card.textContent).toContain("优化收件箱");
    expect(screen.queryByTestId("supervisor-msg-cap-1")).toBeNull();
    expect(screen.queryByTestId("supervisor-msg-cap-2")).toBeNull();
    expect(screen.getByTestId("supervisor-msg-out-1")).toBeTruthy();

    // Auto-collapses when active tasks drop to 0
    vi.spyOn(apiModule.api, "listOrgThreadMessages").mockResolvedValue({
      messages: [doneOutcome],
    } as never);
    rerender(
      <UnifiedSupervisorChatBody
        projectId="proj-1"
        directorMember={makeDirectorMember()}
        homeThread={{
          id: "thr-home",
          projectId: "proj-1",
          kind: "home",
          ownerMemberId: "mem-director",
          title: "主页",
          createdAt: 1000,
          updatedAt: 3000,
        } as never}
        members={[makeDirectorMember()]}
        missions={[]}
      />,
    );
    expect(screen.getByTestId("supervisor-msg-out-1")).toBeTruthy();
  });

  it("cleans outcome_card: hides preview on non-game project, drops duplicate single step, labels single merge commit SHA", () => {
    const customProjectStudio = {
      projects: [{ id: "proj-custom", name: "GameStudio", engineType: "custom" }],
    } as unknown as StudioContextValue;

    const msg = makeOrgMsg({
      id: "out-clean",
      projectId: "proj-custom",
      msgType: "report",
      bodyMd: "工单「修复工具栏文案」已合入主干（commit `fffd2bd123456`）",
      payload: {
        cardKind: "outcome_card",
        status: "completed",
        title: "已合入主干：修复工具栏文案",
        mergeCommitSha: "fffd2bd123456",
        detailMd: "已完成前端文案整理（分支提交 9f39b07）。",
        evolvedSteps: [
          {
            jobId: "tkt-1",
            title: "修复工具栏文案",
            status: "completed",
          },
        ],
      },
    });

    expect(shouldSuppressMessageBodyForCard(msg)).toBe(true);

    render(
      <StudioContext.Provider value={customProjectStudio}>
        <OrgMessageCard
          projectId="proj-custom"
          message={msg}
          onOpenPreview={() => {}}
        />
      </StudioContext.Provider>,
    );
    expect(screen.queryByTestId("org-msg-outcome-preview-out-clean")).toBeNull();
    expect(screen.queryByTestId("org-msg-progress-item-out-clean-tkt-1")).toBeNull();
    expect(screen.getByTestId("org-msg-commit-out-clean").textContent).toContain("主干合入 fffd2bd");
  });
});

describe("Item 4: worker breadcrumb elapsed time & recovery-only ExecutionTelemetryStrip", () => {
  it("renders inline tabular-nums elapsed time beside status badge in WorkerSessionBreadcrumb", () => {
    render(
      <WorkerSessionBreadcrumb
        projectId="proj-1"
        projectName="项目一"
        jobId="job-1"
        taskTitle="任务一"
        roleLabel="前端"
        status="running"
        elapsedLabel="04:12"
        onNavigateProject={() => {}}
        onNavigateTask={() => {}}
      />,
    );
    const el = screen.getByTestId("worker-breadcrumb-elapsed");
    expect(el.textContent).toBe("04:12");
    expect(el.className).toContain("tabular-nums");
  });

  it("hides verbose telemetry metadata row when recoveryOnly is true", () => {
    const { container } = render(
      <ExecutionTelemetryStrip
        variant="full"
        recoveryOnly
        recoveryState="waiting_auth_recovery"
        errorCategory="auth_failed"
        executorLabel="antigravity"
        modelLabel="gemini-pro"
        lastError="登录态已过期"
      />,
    );
    expect(screen.getByTestId("execution-recovery-bar")).toBeTruthy();
    expect(container.textContent).not.toContain("antigravity · gemini-pro");
  });
});

describe("Item 5: session list hover-only controls without :focus-within", () => {
  it("uses :focus-visible / :has(:focus-visible) instead of :focus-within on member rows", () => {
    const css = fs.readFileSync(path.join(WEB_ROOT, "src/styles/v3/comm.css"), "utf8");
    expect(css).not.toMatch(/\.gs-comm-member-row[^\n]*:focus-within/);
    expect(css).toContain(":focus-visible");
    expect(css).toContain("@media (hover: none), (max-width: 767px)");

    for (const rel of [
      "src/components/v3/shell/col2/ChatCol2Panel.tsx",
      "src/components/v3/comm/MemberSessionList.tsx",
      "src/components/v3/global/GlobalCommCol2Panel.tsx",
    ]) {
      const src = fs.readFileSync(path.join(WEB_ROOT, rel), "utf8");
      expect(src).not.toContain("group-focus-within:");
    }
  });
});

describe("Item 6: published docs guard & no stray 纯引用 copy", () => {
  it("returns null when publishedDocs is empty even if artThumbnails exist", () => {
    const { container } = render(
      <TaskPublishedDocsSection
        projectId="proj-1"
        itemId="wi-1"
        publishedDocs={[]}
        artThumbnails={[
          {
            id: "art-1",
            kind: "image",
            name: "shot.png",
            title: "截图",
            mediaUrl: "/api/projects/proj-1/task-reports/t1/media/shot.png",
          } as never,
        ]}
        linkPickerOpen={false}
        busy={false}
        onSetLinkPickerOpen={() => {}}
        onOpenTarget={() => {}}
        onChanged={async () => {}}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("removes stray 纯引用 copy from TaskConsolidatedSummaryRightDockPane", () => {
    const src = fs.readFileSync(
      path.join(WEB_ROOT, "src/components/right-dock/TaskConsolidatedSummaryRightDockPane.tsx"),
      "utf8",
    );
    expect(src).not.toContain("纯引用");
  });
});

describe("Item 7: TurnBasedInboxView desktop auto-selects topmost item", () => {
  it("auto-selects first visible inbox item on desktop mount", async () => {
    const now = Date.now();
    syncInboxRemoteData({
      loading: false,
      personalInbox: {
        needsYouItems: [],
        deliveries: [],
        pendingMemberProposals: [],
        directorDigests: [],
      } as never,
      runningJobs: [],
      recentReports: [
        {
          id: "rep-1",
          taskId: "tkt-1",
          projectId: "proj-1",
          title: "最新交付报告",
          roleLabel: "前端",
          taskType: "coding",
          reportType: "engineering_feature",
          status: "done",
          source: "structured",
          agentId: "antigravity",
          modelId: "gemini-pro",
          modelTier: "t2",
          attemptNo: 1,
          executiveSummary: "已验证通过",
          decisions: [],
          technicalChoices: [],
          architecture: { overview: "", modules: [], dataFlow: "", boundaries: [] },
          implementation: { approach: "", steps: [], changedFiles: [] },
          outcome: { achieved: "", metrics: [], verification: "", risksOrFollowups: [] },
          gateReport: { status: "passed", checks: [], ranAt: now },
          processArtifacts: [],
          wikiDocsUpdated: [],
          completeness: { score: 8, total: 8, missingSections: [] },
          markdownContent: "## 验证通过",
          createdAt: now,
          updatedAt: now,
          finishedAt: now,
        } as never,
      ],
      readState: { itemOverrides: {}, watermarkByScope: {} } as never,
    });
    const studioMock = {
      projects: [{ id: "proj-1", name: "测试项目", engineType: "custom" }],
      selectedProjectId: "all",
      orgInboxVersion: 0,
      globalBoardVersion: 0,
      inbox: { items: [] },
      dispatchOverview: { projects: [] },
      refreshInbox: vi.fn(),
      refreshChats: vi.fn(),
      refreshRuntimeAndDispatch: vi.fn(),
      openProjectView: vi.fn(),
      openTaskInspector: vi.fn(),
      openKnowledgeDoc: vi.fn(),
      bumpWorkItemsVersion: vi.fn(),
      markDecisionResolved: vi.fn(),
    } as unknown as StudioContextValue;

    const unregisterCol2 = registerInboxCol2Mount();
    try {
      render(
        <StudioContext.Provider value={studioMock}>
          <TurnBasedInboxView mobileMode={false} />
        </StudioContext.Provider>,
      );

      await waitFor(() => {
        const detail = screen.getByTestId("inbox-detail-canvas");
        expect(detail.getAttribute("data-selected-item-id")).toBe("report:tkt-1");
        expect(detail.textContent).toContain("最新交付报告");
      });
    } finally {
      unregisterCol2();
    }
  });
});

describe("Item 8: desktop 401 silent refresh, identity dedup, preview sanitization & subtask nowrap", () => {
  it("retries once transparently on 401 with single-flight desktop refresh", async () => {
    const refreshMock = vi.fn().mockResolvedValue({ ok: true, sessionToken: "new-token" });
    (window as unknown as Record<string, unknown>).gameStudioDesktop = {
      refreshLocalDesktopAuth: refreshMock,
    };
    setServerBaseUrl("http://127.0.0.1:3900");
    let callCount = 0;
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => {
      callCount += 1;
      if (callCount <= 2) {
        return new Response(
          JSON.stringify({ error: "UNAUTHORIZED", message: "Authentication required" }),
          { status: 401, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const [a, b] = await Promise.all([
      requestJson<{ ok: boolean }>("/api/projects"),
      requestJson<{ ok: boolean }>("/api/health-check-demo"),
    ]);
    expect(a.ok).toBe(true);
    expect(b.ok).toBe(true);
    expect(refreshMock).toHaveBeenCalledTimes(1);
  });

  it("localizes Authentication required errors into friendly Chinese copy", () => {
    const err = new ApiError(401, "UNAUTHORIZED", "Authentication required");
    expect(apiModule.formatFriendlyApiError(err)).toContain("本机连接凭证已失效");
  });

  it("deduplicates 项目总管 / 项目主管 duplicate header title", () => {
    const identity = resolveOtherHumanOrBotIdentity({
      kind: "bot",
      displayName: "项目总管",
      roleTitle: "项目主管",
    });
    expect(identity.roleTitle).toBeNull();

    const { container } = render(
      <ChatSenderHeaderLine displayName="项目总管" roleTitle="项目主管" />,
    );
    expect(container.textContent).toBe("项目总管");
  });

  it("sanitizes raw mcp tool invocations and internal omsg ids from sidebar preview", () => {
    const cleaned = sanitizeSupervisorPreview("Run mcp_gs-worker_workspace_read_file src/a.ts (omsg-abc123)");
    expect(cleaned).not.toContain("mcp_gs-worker");
    expect(cleaned).not.toContain("omsg-abc123");
  });

  it("keeps subtask code column non-wrapping", () => {
    render(
      <TaskSubtasksTreeSection
        projectId="proj-1"
        subtasks={[
          {
            id: "tkt-31f11f",
            kind: "ticket",
            code: "tkt-31f11f",
            title: "修复折行",
            discipline: "研发",
            status: "in_progress",
            progress: 50,
            outputCount: 0,
            openTarget: {
              kind: "worker_session",
              projectId: "proj-1",
              jobId: "tkt-31f11f",
              title: "修复折行",
            },
          } as never,
        ]}
        ticketLookup={
          new Map([
            [
              "tkt-31f11f",
              {
                id: "tkt-31f11f",
                title: "修复折行",
                status: "in_progress",
                roleLabel: "前端",
              },
            ],
          ])
        }
        checklists={[]}
        busy={false}
        onSelectChildWorkItem={() => {}}
        onOpenTicketSession={() => {}}
        onRetryTicket={() => {}}
        onToggleChecklist={() => {}}
        onDeleteChecklist={() => {}}
        onAddChecklist={async () => {}}
      />,
    );
    const codeEl = screen.getByText("tkt-31f11f");
    expect(codeEl.className).toContain("whitespace-nowrap");
  });

  it("recovers 401 transparently via window.gsDesktop.refreshLocalDesktopAuth and invoke fallback", async () => {
    const refreshMock = vi.fn().mockResolvedValue({ ok: true, sessionToken: "gs-fresh-token" });
    (window as unknown as Record<string, unknown>).gsDesktop = {
      refreshLocalDesktopAuth: refreshMock,
    };
    setServerBaseUrl("http://127.0.0.1:3900");
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        calls += 1;
        if (calls <= 2) {
          return new Response(
            JSON.stringify({ error: "UNAUTHORIZED", message: "Authentication required" }),
            { status: 401, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );

    const [r1, r2] = await Promise.all([
      requestJson<{ ok: boolean }>("/api/projects"),
      requestJson<{ ok: boolean }>("/api/users/me"),
    ]);
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(refreshMock).toHaveBeenCalledTimes(1);
    expect(refreshMock).toHaveBeenCalledWith("http://127.0.0.1:3900");

    // Also test invoke("refresh_local_desktop_session") fallback when direct helper is absent
    const invokeMock = vi.fn().mockResolvedValue({ ok: true, sessionToken: "invoked-token" });
    (window as unknown as Record<string, unknown>).gsDesktop = {
      invoke: invokeMock,
    };
    calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        calls += 1;
        if (calls === 1) {
          return new Response(
            JSON.stringify({ error: "UNAUTHORIZED", message: "Authentication required" }),
            { status: 401, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );
    const r3 = await requestJson<{ ok: boolean }>("/api/projects");
    expect(r3.ok).toBe(true);
    expect(invokeMock).toHaveBeenCalledWith("refresh_local_desktop_session", {
      serverUrl: "http://127.0.0.1:3900",
    });
  });

  it("renders persisted report media items inside TaskProcessRecordsSection and hides broken images", () => {
    const onOpenTarget = vi.fn();
    const { container } = render(
      <>
        <TaskPublishedDocsSection
          projectId="proj-1"
          itemId="wi-1"
          publishedDocs={[]}
          artThumbnails={[]}
          linkPickerOpen={false}
          onSetLinkPickerOpen={() => {}}
          busy={false}
          onOpenTarget={onOpenTarget}
          onChanged={() => {}}
        />
        <TaskProcessRecordsSection
          processRecords={[
            {
              id: "report:tkt-9",
              kind: "task_report",
              kindLabel: "交付报告",
              title: "验收报告",
              subtitle: null,
              status: "completed",
              updatedAt: 1000,
              staysInTask: true,
              openTarget: {
                kind: "task_report",
                projectId: "proj-1",
                taskId: "tkt-9",
                title: "验收报告",
              },
              mediaItems: [
                {
                  id: "m-inline-1",
                  src: "/api/projects/proj-1/task-reports/tkt-9/media/shot-1.png",
                  alt: "Shot 1",
                  title: "Shot 1",
                  sourcePath: "shot-1.png",
                },
              ],
            },
          ]}
          reportMediaItems={[
            {
              id: "m-inline-1-dup",
              src: "/api/projects/proj-1/task-reports/tkt-9/media/shot-1.png",
              alt: "Shot 1",
              title: "Shot 1",
              sourcePath: "shot-1.png",
            },
            {
              id: "m-extra-2",
              src: "/api/projects/proj-1/task-reports/tkt-9/media/shot-2.png",
              alt: "Shot 2",
              title: "Shot 2",
              sourcePath: "shot-2.png",
            },
          ]}
          onOpenTarget={onOpenTarget}
          onOpenSummary={() => {}}
        />
      </>,
    );

    expect(container.querySelector("[data-testid='work-detail-published-docs-section']")).toBeNull();
    const inlineImg = screen.getByAltText("Shot 1") as HTMLImageElement;
    const extraImg = screen.getByAltText("Shot 2") as HTMLImageElement;
    expect(inlineImg.getAttribute("src")).toContain("/task-reports/tkt-9/media/shot-1.png");
    expect(extraImg.getAttribute("src")).toContain("/task-reports/tkt-9/media/shot-2.png");
    fireEvent.error(extraImg);
    expect(screen.queryByAltText("Shot 2")).toBeNull();
  });

  it("hides preview CTA when outcome_card sets canPreview=false or isGamePreviewProject=false and shows branchCommitSha fallback", () => {
    const msg = makeOrgMsg({
      id: "omsg-outcome-seam3",
      msgType: "report",
      subject: "后端修复合入",
      bodyMd: "已合入分支",
      payload: {
        cardKind: "outcome_card",
        title: "修复本机鉴权",
        canPreview: false,
        isGamePreviewProject: false,
        branchCommitSha: "abcdef1234567890",
      },
    });
    const onOpenPreview = vi.fn();
    render(
      <OrgMessageCard
        message={msg}
        projectId="proj-1"
        onOpenPreview={onOpenPreview}
      />,
    );
    expect(screen.queryByText(/进入游戏预览/)).toBeNull();
    expect(screen.getByTestId("org-msg-commit-omsg-outcome-seam3").textContent).toContain(
      "分支提交 abcdef1",
    );
  });
});
