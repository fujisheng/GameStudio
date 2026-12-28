import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  OrgMessage,
  OrgProjectPermissionsMap,
  ProjectOrgMember,
  StructuredMention,
} from "@gamestudio/protocol";
import { api, type ReportAnnotation } from "../src/lib/api";
import {
  applyMentionInsertion,
  findActiveMentionTrigger,
  reconcileStructuredMentions,
  segmentTextWithMentions,
} from "../src/lib/mentions/parser";
import { GroupChatView } from "../src/components/v3/comm/GroupChatView";
import { OrgMessageCard } from "../src/components/v3/comm/OrgMessageCard";
import { ThreadRepliesPane } from "../src/components/v3/comm/ThreadRepliesPane";
import { ReportAnnotationsPanel } from "../src/components/ReportAnnotationsPanel";
import { ReportInlineAnnotationLayer } from "../src/components/ReportInlineAnnotationLayer";
import {
  RightDockActionsContext,
  type OrgThreadPanePayload,
  type RightDockPaneRenderContext,
} from "../src/lib/right-dock";
import type { TargetReportAnnotationsController } from "../src/lib/use-target-report-annotations";
import type { OrgThreadV3 } from "../src/lib/api-v3/threads";
import { useRef } from "react";

const NOW = 1_766_500_000_000;

const PERMS: OrgProjectPermissionsMap = {
  message: true,
  edit_items: true,
  claim: true,
  plan_schedule: false,
  manage_timeline: false,
  assign: false,
  dispatch: false,
  approve_merge: true,
  approve_gate: false,
  manage_org: true,
  edit_charter: true,
  memory_review: true,
  memory_admin: true,
  budget: false,
  template_manage: false,
  template_use: true,
  create_group: false,
};

const MEMBERS: ProjectOrgMember[] = [
  {
    id: "pm-dev",
    projectId: "p-1",
    memberId: "m-dev",
    kind: "bot",
    slug: "dev-zhou",
    displayName: "周程序",
    userId: null,
    orgRole: "member",
    title: "主程序 Bot",
    reportsToMemberId: null,
    permissions: PERMS,
    notifyPrefs: {},
    avatar: { presetId: "b02" },
    sourceTemplateId: null,
    sourceTemplateVersion: null,
    templateSnapshot: {},
    overrides: {},
    enabled: true,
    isActive: true,
    joinedAt: NOW,
  },
  {
    id: "pm-art",
    projectId: "p-1",
    memberId: "m-art",
    kind: "bot",
    slug: "art-lin",
    displayName: "林美术",
    userId: null,
    orgRole: "artist",
    title: "主美",
    reportsToMemberId: null,
    permissions: PERMS,
    notifyPrefs: {},
    avatar: { presetId: "b04" },
    sourceTemplateId: null,
    sourceTemplateVersion: null,
    templateSnapshot: {},
    overrides: {},
    enabled: true,
    isActive: true,
    joinedAt: NOW,
  },
  {
    id: "pm-dup-1",
    projectId: "p-1",
    memberId: "m-dup-1",
    kind: "human",
    slug: "dup-a",
    displayName: "重名同学",
    userId: "u-dup-1",
    orgRole: "member",
    title: "策划A",
    reportsToMemberId: null,
    permissions: PERMS,
    notifyPrefs: {},
    avatar: { presetId: "h01" },
    sourceTemplateId: null,
    sourceTemplateVersion: null,
    templateSnapshot: {},
    overrides: {},
    enabled: true,
    isActive: true,
    joinedAt: NOW,
  },
  {
    id: "pm-dup-2",
    projectId: "p-1",
    memberId: "m-dup-2",
    kind: "human",
    slug: "dup-b",
    displayName: "重名同学",
    userId: "u-dup-2",
    orgRole: "member",
    title: "策划B",
    reportsToMemberId: null,
    permissions: PERMS,
    notifyPrefs: {},
    avatar: { presetId: "h02" },
    sourceTemplateId: null,
    sourceTemplateVersion: null,
    templateSnapshot: {},
    overrides: {},
    enabled: true,
    isActive: true,
    joinedAt: NOW,
  },
];

const GROUP_THREAD: OrgThreadV3 = {
  id: "th-grp-1",
  projectId: "p-1",
  kind: "channel",
  title: "提及引擎协作群",
  description: "",
  settings: { mentionOnly: true },
  ownerMemberId: null,
  workItemId: null,
  isPrivate: false,
  participants: ["m-dev", "m-art", "m-dup-1", "m-dup-2"],
  version: 1,
  createdByMemberId: "m-dev",
  createdAt: NOW,
  updatedAt: NOW,
};

const mockStudio: Record<string, unknown> = {
  currentMemberId: "m-self",
  user: { id: "u-self", username: "producer", displayName: "我方制作人", role: "producer" },
  members: [],
  sendShortcut: "enter",
  selectedProjectId: "p-1",
  orgMessagesVersionByProject: {},
};

vi.mock("../src/lib/store", () => ({
  useOptionalStudio: () => mockStudio,
  useStudio: () => mockStudio,
}));

function makeDomRect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    toJSON: () => ({}),
  } as DOMRect;
}

describe("Wave 3-3: Unified cursor-aware @ mention engine (TDD)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("handles mid-sentence trigger, insertion, code skipping, reconciliation, and duplicate disambiguation", () => {
    const mid = "请 @dev 明天看看";
    const trig = findActiveMentionTrigger(mid, 6);
    expect(trig).toEqual({ start: 2, end: 6, query: "dev" });

    const applied = applyMentionInsertion(mid, trig!, "@dev-zhou");
    expect(applied.value).toBe("请 @dev-zhou 明天看看");
    expect(applied.nextCursor).toBe(12);

    // Code spans & emails suppressed
    expect(findActiveMentionTrigger("`@dev", 5)).toBeNull();
    expect(findActiveMentionTrigger("```ts\n@dev", 10)).toBeNull();
    expect(findActiveMentionTrigger("foo@dev", 7)).toBeNull();

    // Offset reconciliation across prefix edit and deletion
    const tracked: StructuredMention[] = [
      {
        id: "m-dev",
        kind: "member",
        handle: "@dev-zhou",
        displayLabel: "周程序",
        offset: 2,
        length: 9,
      },
    ];
    const shifted = reconcileStructuredMentions("新增前缀：请 @dev-zhou 明天看看", tracked);
    expect(shifted).toHaveLength(1);
    expect(shifted[0]!.offset).toBe(7);
    expect(reconcileStructuredMentions("已删除提及文本", tracked)).toEqual([]);
    expect(reconcileStructuredMentions("改为行内 `@dev-zhou` 代码", tracked)).toEqual([]);

    // Disambiguates duplicate displayName using structured mention ID, skips code/email/npm scopes
    const prose = "找 @重名同学 和 `@dev-zhou` 与 foo@example.com 以及 @gamestudio/protocol";
    const segments = segmentTextWithMentions(prose, {
      mentions: [
        {
          id: "m-dup-1",
          kind: "member",
          handle: "@重名同学",
          displayLabel: "重名同学",
          offset: prose.indexOf("@重名同学"),
          length: "@重名同学".length,
        },
      ],
      members: MEMBERS,
    });
    const mentionSegs = segments.filter((s) => s.type === "mention");
    expect(mentionSegs).toHaveLength(1);
    expect(mentionSegs[0]!.mention.id).toBe("m-dup-1");
  });

  it("GroupChatView supports mid-sentence @ autocomplete, Escape dismiss, structured payload, isSelf highlight, code exclusion, and single [+] trigger", async () => {
    const openRightDockPane = vi.fn();
    const selfMsg: OrgMessage = {
      id: "msg-self",
      projectId: "p-1",
      threadId: GROUP_THREAD.id,
      msgType: "chat",
      authorMemberId: "m-self",
      authorUserId: "u-self",
      replyToMessageId: null,
      workItemId: null,
      subject: "",
      bodyMd: "请 @dev-zhou 优先排查",
      payload: {
        mentions: [
          {
            id: "m-dev",
            kind: "member",
            handle: "@dev-zhou",
            displayLabel: "周程序",
            offset: 2,
            length: 9,
          },
        ],
      },
      hopCount: 0,
      idempotencyKey: null,
      version: 1,
      createdAt: NOW,
    };
    const botMsg: OrgMessage = {
      id: "msg-bot",
      projectId: "p-1",
      threadId: GROUP_THREAD.id,
      msgType: "chat",
      authorMemberId: "m-dev",
      authorUserId: null,
      authorDisplayName: "周程序",
      authorKind: "bot",
      replyToMessageId: null,
      workItemId: null,
      subject: "",
      bodyMd: "收到，已同步 @art-lin ；忽略 `@art-lin` 与\n```ts\nconst s = '@art-lin';\n```",
      payload: {},
      hopCount: 0,
      idempotencyKey: null,
      version: 1,
      createdAt: NOW + 1000,
    };

    vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
      thread: GROUP_THREAD,
      messages: [selfMsg, botMsg],
    });
    const postSpy = vi
      .spyOn(api, "postOrgThreadMessage")
      .mockResolvedValue({ message: selfMsg, deliveries: [], deduplicated: false });

    const { container } = render(
      <RightDockActionsContext.Provider
        value={{
          openRightDockPane,
          activateRightDockTab: vi.fn(),
          closeRightDockTab: vi.fn(),
          closeRightDock: vi.fn(),
          openExternalLink: vi.fn(),
        }}
      >
        <GroupChatView projectId="p-1" thread={GROUP_THREAD} members={MEMBERS} />
      </RightDockActionsContext.Provider>,
    );

    await waitFor(() => expect(screen.getByTestId("group-msg-msg-self")).toBeTruthy());

    // Strictly single [+] trigger (composer:single-plus-trigger invariant)
    expect(container.querySelectorAll('[data-unified-plus-trigger="true"]')).toHaveLength(1);

    // isSelf bubble renders inline mention token and opens member_profile on click
    const selfBubble = screen.getByTestId("group-msg-msg-self");
    const selfToken = selfBubble.querySelector('[data-mention-token="true"]') as HTMLElement | null;
    expect(selfToken).not.toBeNull();
    expect(selfToken!.textContent).toBe("@dev-zhou");
    fireEvent.click(selfToken!);
    expect(openRightDockPane).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "member_profile",
        payload: expect.objectContaining({ projectId: "p-1", memberId: "m-dev" }),
      }),
    );

    // Bot markdown message highlights prose @art-lin ONLY (skips inline code and fenced block)
    const botBubble = screen.getByTestId("group-msg-msg-bot");
    const botTokens = botBubble.querySelectorAll('[data-mention-token="true"]');
    expect(botTokens).toHaveLength(1);
    expect(botTokens[0]!.textContent).toBe("@art-lin");

    // Mid-sentence autocomplete, keyboard Escape dismiss, then Tab insert + structured send
    const input = screen.getByTestId("group-chat-input") as HTMLTextAreaElement;
    fireEvent.change(input, {
      target: { value: "先看 @dev 再继续", selectionStart: 7, selectionEnd: 7 },
    });
    input.setSelectionRange(7, 7);
    fireEvent.select(input);
    expect(await screen.findByTestId("org-mention-autocomplete")).toBeTruthy();

    // Escape closes popover without clearing draft
    fireEvent.keyDown(input, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("org-mention-autocomplete")).toBeNull());
    expect(input.value).toBe("先看 @dev 再继续");

    // Re-trigger mid-sentence with new text and pick via Enter
    fireEvent.change(input, {
      target: { value: "先看 @de 再继续", selectionStart: 6, selectionEnd: 6 },
    });
    input.setSelectionRange(6, 6);
    fireEvent.select(input);
    expect(await screen.findByTestId("org-mention-autocomplete")).toBeTruthy();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("先看 @dev-zhou 再继续");

    fireEvent.click(screen.getByTestId("group-chat-send-btn"));
    await waitFor(() =>
      expect(postSpy).toHaveBeenCalledWith(
        "p-1",
        GROUP_THREAD.id,
        expect.objectContaining({
          msgType: "chat",
          bodyMd: "先看 @dev-zhou 再继续",
          payload: {
            mentions: [
              expect.objectContaining({
                id: "m-dev",
                kind: "member",
                handle: "@dev-zhou",
                displayLabel: "周程序",
                offset: 3,
                length: 9,
              }),
            ],
          },
        }),
      ),
    );
  });

  it("ThreadRepliesPane supports mid-sentence @ autocomplete and inline mention rendering, OrgMessageCard highlights @ in summary", async () => {
    const rootMsg: OrgMessage = {
      id: "msg-r",
      projectId: "p-1",
      threadId: GROUP_THREAD.id,
      msgType: "chat",
      authorMemberId: "m-dev",
      authorUserId: null,
      authorDisplayName: "周程序",
      authorKind: "bot",
      replyToMessageId: null,
      workItemId: null,
      subject: "",
      bodyMd: "请 @art-lin 确认贴图",
      payload: {
        card: "ticket_merge",
        filePath: "Assets/Hero.cs",
        summary: "需要 @dev-zhou 复核合并",
      },
      hopCount: 0,
      idempotencyKey: null,
      version: 1,
      createdAt: NOW,
    };
    vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
      thread: GROUP_THREAD,
      messages: [rootMsg],
    });
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: MEMBERS,
      orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
      effectivePermissions: PERMS,
    });
    vi.spyOn(api, "listWorkItems").mockResolvedValue({ items: [] });

    const ctx: RightDockPaneRenderContext<OrgThreadPanePayload> = {
      tab: {
        id: "t-dock",
        kind: "org_thread",
        singletonKey: "org_thread:p-1:th-grp-1:msg-r",
        payload: { projectId: "p-1", threadId: GROUP_THREAD.id, rootMessageId: "msg-r" },
        openedAt: NOW,
      },
      payload: { projectId: "p-1", threadId: GROUP_THREAD.id, rootMessageId: "msg-r" },
      active: true,
      wide: false,
      isMobileViewport: false,
      openPane: () => "t-dock",
      updateTab: vi.fn(),
      closeTab: vi.fn(),
      closeDock: vi.fn(),
      toggleWide: vi.fn(),
    };

    render(
      <>
        <ThreadRepliesPane {...ctx} />
        <OrgMessageCard projectId="p-1" message={rootMsg} members={MEMBERS} />
      </>,
    );

    await waitFor(() => expect(screen.getByTestId("thread-replies-pane")).toBeTruthy());
    const cardToken = screen
      .getByTestId("org-msg-diff-card-msg-r")
      .querySelector('[data-mention-token="true"]');
    expect(cardToken?.textContent).toBe("@dev-zhou");

    const threadToken = screen
      .getByTestId("thread-replies-pane")
      .querySelector('[data-mention-token="true"]');
    expect(threadToken?.textContent).toBe("@art-lin");

    const replyInput = screen.getByTestId("thread-reply-input") as HTMLTextAreaElement;
    fireEvent.change(replyInput, {
      target: { value: "同步 @art 看看", selectionStart: 7, selectionEnd: 7 },
    });
    replyInput.setSelectionRange(7, 7);
    fireEvent.select(replyInput);
    expect(await screen.findByTestId("thread-mention-autocomplete")).toBeTruthy();
    fireEvent.keyDown(replyInput, { key: "Tab" });
    expect(replyInput.value).toBe("同步 @art-lin 看看");
  });

  it("ReportAnnotationsPanel and ReportInlineAnnotationLayer support @ mention autocomplete, Esc isolation, and inline highlight", async () => {
    const openRightDockPane = vi.fn();
    const ann: ReportAnnotation = {
      id: "ann-1",
      projectId: "p-1",
      targetKind: "task_report",
      targetKey: "tkt-1",
      targetTitle: "战斗手感报告",
      sourceTaskId: "tkt-1",
      kind: "issue",
      status: "open",
      anchor: { sectionKey: "summary", sectionLabel: "摘要", quoteText: "顿帧参数" },
      commentMd: "请 @dev-zhou 核对顿帧参数",
      authorName: "我方制作人",
      conversionId: null,
      createdAt: NOW,
      updatedAt: NOW,
      resolvedAt: null,
    };

    const controller: TargetReportAnnotationsController = {
      annotations: [ann],
      conversions: [],
      loading: false,
      error: null,
      clearError: vi.fn(),
      reload: vi.fn().mockResolvedValue(undefined),
      createAnnotation: vi.fn().mockResolvedValue(ann),
      updateAnnotation: vi.fn().mockResolvedValue(ann),
      deleteAnnotation: vi.fn().mockResolvedValue(true),
      convertAnnotations: vi.fn().mockResolvedValue(null),
    };

    // 1. ReportAnnotationsPanel inline mention highlight + edit autocomplete
    render(
      <RightDockActionsContext.Provider
        value={{
          openRightDockPane,
          activateRightDockTab: vi.fn(),
          closeRightDockTab: vi.fn(),
          closeRightDock: vi.fn(),
          openExternalLink: vi.fn(),
        }}
      >
        <ReportAnnotationsPanel
          projectId="p-1"
          targetKind="task_report"
          targetKey="tkt-1"
          targetTitle="战斗手感报告"
          controller={controller}
          members={MEMBERS}
        />
      </RightDockActionsContext.Provider>,
    );

    const annItem = screen.getByTestId("report-annotation-item-ann-1");
    const annToken = annItem.querySelector('[data-mention-token="true"]') as HTMLElement | null;
    expect(annToken).not.toBeNull();
    expect(annToken!.textContent).toBe("@dev-zhou");
    fireEvent.click(annToken!);
    expect(openRightDockPane).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "member_profile",
        payload: expect.objectContaining({ projectId: "p-1", memberId: "m-dev" }),
      }),
    );

    fireEvent.click(screen.getByTestId("annotation-card-more-ann-1"));
    fireEvent.click(await screen.findByTestId("annotation-card-menu-edit-ann-1"));
    const editArea = annItem.querySelector("textarea") as HTMLTextAreaElement;
    expect(editArea).toBeTruthy();
    fireEvent.change(editArea, {
      target: { value: "改请 @art 跟进", selectionStart: 7, selectionEnd: 7 },
    });
    editArea.setSelectionRange(7, 7);
    fireEvent.select(editArea);
    expect(await screen.findByTestId("annotation-mention-autocomplete")).toBeTruthy();
    fireEvent.keyDown(editArea, { key: "Enter" });
    expect(editArea.value).toBe("改请 @art-lin 跟进");

    cleanup();

    // 2. ReportInlineAnnotationLayer draft @ autocomplete + Escape closes only popover + popover inline highlight
    const origGetBoundingClientRect = Range.prototype.getBoundingClientRect;
    const origGetClientRects = Range.prototype.getClientRects;
    const rect = makeDomRect(20, 40, 120, 18);
    Object.defineProperty(Range.prototype, "getBoundingClientRect", {
      configurable: true,
      value: () => rect,
    });
    Object.defineProperty(Range.prototype, "getClientRects", {
      configurable: true,
      value: () => [rect] as unknown as DOMRectList,
    });

    function Harness() {
      const ref = useRef<HTMLDivElement | null>(null);
      return (
        <div ref={ref} style={{ position: "relative" }}>
          <section data-annotation-section-key="summary" data-annotation-section-label="摘要">
            <p>这里测试顿帧参数和批注浮层交互。</p>
          </section>
          <ReportInlineAnnotationLayer
            containerRef={ref}
            active
            projectId="p-1"
            members={MEMBERS}
            controller={controller}
          />
        </div>
      );
    }

    try {
      render(<Harness />);
      const pText = screen.getByText("这里测试顿帧参数和批注浮层交互。").firstChild as Text;
      const range = document.createRange();
      range.setStart(pText, 4);
      range.setEnd(pText, 8);
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);
      fireEvent.mouseUp(document);

      const annotateBtn = await screen.findByTestId("report-selection-annotate-btn");
      fireEvent.click(annotateBtn);

      const draftInput = await screen.findByTestId("inline-annotation-input") as HTMLTextAreaElement;
      fireEvent.change(draftInput, {
        target: { value: "请 @dev 确认", selectionStart: 6, selectionEnd: 6 },
      });
      draftInput.setSelectionRange(6, 6);
      fireEvent.select(draftInput);

      const draftPopover = await screen.findByTestId("inline-annotation-mention-autocomplete");
      expect(draftPopover).toBeTruthy();

      // Escape dismisses ONLY mention popover, keeping draft composer alive
      fireEvent.keyDown(draftInput, { key: "Escape" });
      await waitFor(() =>
        expect(screen.queryByTestId("inline-annotation-mention-autocomplete")).toBeNull(),
      );
      expect(screen.getByTestId("inline-annotation-composer")).toBeTruthy();

      // Re-open and click candidate option without dismissing draft composer
      fireEvent.change(draftInput, {
        target: { value: "请 @de 确认", selectionStart: 5, selectionEnd: 5 },
      });
      draftInput.setSelectionRange(5, 5);
      fireEvent.select(draftInput);
      const opt = await screen.findByTestId("mention-opt-mem:m-dev");
      fireEvent.click(opt);
      expect(screen.getByTestId("inline-annotation-composer")).toBeTruthy();
      expect(draftInput.value).toBe("请 @dev-zhou 确认");

      // Open existing annotation popover and verify inline mention highlight
      fireEvent.click(screen.getByTestId("annotation-margin-pin-ann-1"));
      const pop = await screen.findByTestId("inline-annotation-popover");
      const popToken = pop.querySelector('[data-mention-token="true"]');
      expect(popToken?.textContent).toBe("@dev-zhou");
    } finally {
      Object.defineProperty(Range.prototype, "getBoundingClientRect", {
        configurable: true,
        value: origGetBoundingClientRect,
      });
      Object.defineProperty(Range.prototype, "getClientRects", {
        configurable: true,
        value: origGetClientRects,
      });
    }
  });
});
