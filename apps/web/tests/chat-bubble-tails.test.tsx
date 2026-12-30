/**
 * @vitest-environment jsdom
 */
import fs from "node:fs";
import path from "node:path";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  OrgMessage,
  OrgProjectPermissionsMap,
  Project,
  ProjectOrgMember,
  User,
  WorkerStreamEntry,
} from "@gamestudio/protocol";
import { api } from "../src/lib/api";
import type {
  DispatchMessage,
  ProjectDispatchState,
  StudioGlobalDispatchMessage,
  StudioGlobalDispatchState,
} from "../src/lib/api";
import type { OrgThreadV3 } from "../src/lib/api-v3/threads";
import { StudioContext, StudioProvider, type StudioContextValue } from "../src/lib/store";
import { BotLiveTurnRow } from "../src/components/v3/comm/BotLiveTurnRow";
import { GroupChatView } from "../src/components/v3/comm/GroupChatView";
import { MemberChatView } from "../src/components/v3/comm/MemberChatView";
import { UnifiedSupervisorChatBody } from "../src/components/v3/comm/UnifiedSupervisorChatBody";
import { ProjectDispatcherChatView } from "../src/components/ProjectDispatcherChatView";
import { StudioGlobalDispatcherChatView } from "../src/components/StudioGlobalDispatcherChatView";
import { TaskChatPanel } from "../src/components/TaskChatPanel";
import { WorkerLiveChatPanel } from "../src/components/WorkerLiveChatPanel";

const WEB_ROOT = path.resolve(__dirname, "..");
const SRC_ROOT = path.join(WEB_ROOT, "src");
const NOW = 1_767_000_000_000;

const PERMS: OrgProjectPermissionsMap = {
  message: true,
  edit_items: true,
  claim: true,
  plan_schedule: true,
  manage_timeline: true,
  assign: true,
  dispatch: true,
  approve_merge: true,
  approve_gate: true,
  manage_org: true,
  edit_charter: true,
  memory_review: true,
  memory_admin: true,
  budget: true,
  template_manage: true,
  template_use: true,
  create_group: true,
};

const TEST_USER: User = {
  id: "u-owner",
  username: "owner",
  displayName: "林川",
  role: "admin",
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
  createdAt: NOW,
  updatedAt: NOW,
};

const TEST_PROJECT: Project = {
  id: "p-tail",
  slug: "tail-qa",
  name: "尖角核验",
  description: "聊天框气泡尖角修复测试项目",
  engineType: "web",
  priority: 100,
  status: "active",
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: NOW,
  updatedAt: NOW,
};

const HUMAN_MEMBER: ProjectOrgMember = {
  id: "pm-owner",
  projectId: TEST_PROJECT.id,
  memberId: "m-owner",
  kind: "human",
  slug: "owner",
  displayName: "林川",
  userId: TEST_USER.id,
  orgRole: "owner",
  title: "制作人",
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
  joinedAt: NOW - 20_000,
};

const BOT_MEMBER: ProjectOrgMember = {
  id: "pm-dir",
  projectId: TEST_PROJECT.id,
  memberId: "m-dir",
  kind: "bot",
  slug: "director",
  displayName: "星领主管",
  userId: null,
  orgRole: "director",
  title: "项目主管",
  reportsToMemberId: null,
  permissions: PERMS,
  notifyPrefs: {},
  avatar: { presetId: "b01" },
  sourceTemplateId: null,
  sourceTemplateVersion: null,
  templateSnapshot: {},
  overrides: {},
  enabled: true,
  isActive: true,
  joinedAt: NOW - 10_000,
};

const HOME_THREAD: OrgThreadV3 = {
  id: "th-home-tail",
  projectId: TEST_PROJECT.id,
  kind: "home",
  title: "项目主管对话",
  description: "",
  settings: { mentionOnly: false },
  ownerMemberId: BOT_MEMBER.memberId,
  workItemId: null,
  isPrivate: false,
  participants: [HUMAN_MEMBER.memberId, BOT_MEMBER.memberId],
  version: 1,
  createdByMemberId: BOT_MEMBER.memberId,
  archivedAt: null,
  createdAt: NOW - 60_000,
  updatedAt: NOW - 1_000,
};

const GROUP_THREAD: OrgThreadV3 = {
  ...HOME_THREAD,
  id: "th-group-tail",
  kind: "channel",
  title: "尖角协作群",
};

const DM_THREAD: OrgThreadV3 = {
  ...HOME_THREAD,
  id: "th-dm-tail",
  kind: "dm",
  isPrivate: true,
  title: "与星领主管私聊",
};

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
  }
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeOrgMsg(overrides: Partial<OrgMessage> & { id: string }): OrgMessage {
  return {
    projectId: TEST_PROJECT.id,
    threadId: HOME_THREAD.id,
    authorMemberId: HUMAN_MEMBER.memberId,
    authorUserId: TEST_USER.id,
    authorKind: "human",
    msgType: "chat",
    subject: "",
    bodyMd: "",
    payload: {},
    replyToMessageId: null,
    workItemId: null,
    idempotencyKey: null,
    hopCount: 0,
    version: 1,
    createdAt: NOW,
    ...overrides,
  };
}

function makeStudioContext(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
  return {
    user: TEST_USER,
    currentMemberId: HUMAN_MEMBER.memberId,
    projects: [TEST_PROJECT],
    selectedProjectId: TEST_PROJECT.id,
    selectedProject: TEST_PROJECT,
    activeProject: TEST_PROJECT,
    studioMembers: [],
    projectMembers: [HUMAN_MEMBER, BOT_MEMBER],
    orgMessagesVersionByProject: {},
    activeBotTurnsByThreadId: {},
    latestTurnOutcomeByThreadId: {},
    taskVersionById: {},
    transcriptDeltasByRun: {},
    sendShortcut: "enter",
    subscribeBotTurnStream: () => () => undefined,
    openSettings: vi.fn(),
    refreshProjects: vi.fn(async () => undefined),
    ...overrides,
  } as unknown as StudioContextValue;
}

function walkSourceFiles(dir: string, out: string[] = []): string[] {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walkSourceFiles(full, out);
    else if (/\.(?:tsx?|css)$/.test(ent.name)) out.push(full);
  }
  return out;
}

function extractCssBlock(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, "g");
  const blocks: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(css)) !== null) {
    blocks.push(m[1] ?? "");
  }
  return blocks.join("\n");
}

describe("聊天框消息气泡尖角契约（Red -> Green）", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    vi.stubGlobal("WebSocket", MockWebSocket);
    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.scrollTo = vi.fn();
    vi.spyOn(api, "markOrgThreadRead").mockResolvedValue({ ok: true } as never);
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: [HUMAN_MEMBER, BOT_MEMBER],
      orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
      effectivePermissions: PERMS,
    } as never);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  describe("1. CSS 样式契约与门禁安全", () => {
    it("comm.css 正确定义用户右尖角与机器人左尖角，且零 border-left / 硬编码 hex / 非法 z-index", () => {
      const commCss = fs.readFileSync(path.join(SRC_ROOT, "styles/v3/comm.css"), "utf8");
      const userBlock = extractCssBlock(commCss, ".gs-unified-user-bubble");
      const botBlock = extractCssBlock(commCss, ".gs-unified-bot-bubble");
      const userTailBlock = extractCssBlock(commCss, ".gs-unified-user-bubble::before");
      const botTailBlock = extractCssBlock(commCss, ".gs-unified-bot-bubble::before");
      const sharedTailBlock = extractCssBlock(
        commCss,
        ".gs-unified-user-bubble::before,\n.gs-unified-bot-bubble::before",
      );

      expect(userBlock).toContain("border-top-right-radius: 4px;");
      expect(userBlock).not.toContain("border-bottom-right-radius: 4px;");
      expect(botBlock).toContain("border-top-left-radius: 4px;");
      expect(sharedTailBlock).toContain("border-right: 1px solid var(--gs-bubble-border);");
      expect(sharedTailBlock).toContain("border-bottom: 1px solid var(--gs-bubble-border);");
      expect(userTailBlock).toMatch(/right:\s*-4\.5px;/);
      expect(userTailBlock).toContain("rotate(-45deg)");
      expect(botTailBlock).toMatch(/left:\s*-4\.5px;/);
      expect(botTailBlock).toContain("rotate(135deg)");

      const bubbleRulesCombined = [userBlock, botBlock, sharedTailBlock, userTailBlock, botTailBlock].join("\n");
      expect(bubbleRulesCombined).not.toMatch(/\bborder-left\s*:/i);
      expect(bubbleRulesCombined).not.toMatch(/\bz-index\s*:/i);
      expect(bubbleRulesCombined).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    });

    it("index.css 让 .gs-user-bubble 复用 --gs-bubble-bg，并为机器人气泡联动引用高亮边框", () => {
      const indexCss = fs.readFileSync(path.join(SRC_ROOT, "index.css"), "utf8");
      const userBubbleBlock = extractCssBlock(indexCss, ".gs-user-bubble");
      expect(userBubbleBlock).toContain("--gs-bubble-bg");
      expect(indexCss).toContain(".gs-unified-bot-bubble.gs-quoted-target-draft");
      expect(indexCss).toContain(".gs-unified-bot-bubble.gs-quoted-target-referenced");
      expect(indexCss).toContain(":not(.gs-unified-bot-bubble)");
      expect(indexCss).toContain("--gs-bubble-border: var(--gs-warning-border);");
      expect(indexCss).toContain("--gs-bubble-border: var(--gs-border-strong);");
    });

    it("apps/web/src 全量源码不再残留旧右下尖角 rounded-br-[4px]", () => {
      const offenders: string[] = [];
      for (const file of walkSourceFiles(SRC_ROOT)) {
        const text = fs.readFileSync(file, "utf8");
        if (text.includes("rounded-br-[4px]")) {
          offenders.push(path.relative(WEB_ROOT, file));
        }
      }
      expect(offenders).toEqual([]);
    });
  });

  describe("2. 全站聊天视图气泡 DOM 契约", () => {
    it("UnifiedSupervisorChatBody：用户右尖角、机器人左尖角、系统消息无机器人气泡", async () => {
      const messages: OrgMessage[] = [
        makeOrgMsg({ id: "u-1", bodyMd: "确认右上角尖角", createdAt: NOW + 1000 }),
        makeOrgMsg({
          id: "b-1",
          authorMemberId: BOT_MEMBER.memberId,
          authorUserId: null,
          authorKind: "bot",
          bodyMd: "收到，左侧尖角已恢复。",
          payload: { botTurnId: "turn-1" },
          createdAt: NOW + 2000,
        }),
        makeOrgMsg({
          id: "s-1",
          authorMemberId: null,
          authorUserId: null,
          msgType: "system",
          payload: { legacyRole: "system" },
          bodyMd: "系统记录提示",
          createdAt: NOW + 3000,
        }),
      ];
      vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
        thread: HOME_THREAD,
        messages,
      });

      render(
        <StudioContext.Provider value={makeStudioContext()}>
          <UnifiedSupervisorChatBody
            projectId={TEST_PROJECT.id}
            directorMember={BOT_MEMBER}
            homeThread={HOME_THREAD}
            members={[HUMAN_MEMBER, BOT_MEMBER]}
          />
        </StudioContext.Provider>,
      );

      const userRow = await screen.findByTestId("supervisor-msg-u-1");
      const userBubble = within(userRow).getByText("确认右上角尖角").closest('[data-bubble-tail="right"]');
      expect(userBubble).not.toBeNull();
      expect(userBubble).toHaveClass("gs-unified-user-bubble", "rounded-tr-[4px]");
      expect(userBubble?.className).not.toContain("rounded-br-[4px]");

      const botRow = screen.getByTestId("supervisor-msg-b-1");
      const botBubble = within(botRow).getByText("收到，左侧尖角已恢复。").closest('[data-bubble-tail="left"]');
      expect(botBubble).not.toBeNull();
      expect(botBubble).toHaveClass("gs-unified-bot-bubble", "mt-1", "min-w-0", "break-words", "rounded-tl-[4px]");
      const botHeaderActionWrap = screen.getByTestId("msg-replay-turn-b-1").closest("div.h-\\[18px\\]");
      expect(botHeaderActionWrap).not.toBeNull();
      expect(botHeaderActionWrap?.parentElement?.className).toContain("min-h-[18px]");

      const sysRow = screen.getByTestId("supervisor-msg-s-1");
      expect(sysRow.querySelector(".gs-unified-bot-bubble")).toBeNull();
    });

    it("GroupChatView 与 MemberChatView：用户右尖角与回复方左尖角一致", async () => {
      const grpMsgs: OrgMessage[] = [
        makeOrgMsg({ id: "g-u", threadId: GROUP_THREAD.id, bodyMd: "群聊用户消息", createdAt: NOW + 1000 }),
        makeOrgMsg({
          id: "g-b",
          threadId: GROUP_THREAD.id,
          authorMemberId: BOT_MEMBER.memberId,
          authorUserId: null,
          authorKind: "bot",
          bodyMd: "群聊机器人回复",
          createdAt: NOW + 2000,
        }),
      ];
      vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
        thread: GROUP_THREAD,
        messages: grpMsgs,
      });

      const grp = render(
        <StudioContext.Provider value={makeStudioContext()}>
          <GroupChatView
            projectId={TEST_PROJECT.id}
            thread={GROUP_THREAD}
            members={[HUMAN_MEMBER, BOT_MEMBER]}
          />
        </StudioContext.Provider>,
      );

      const grpUserBubble = (await within(await screen.findByTestId("group-msg-g-u")).findByText("群聊用户消息")).closest(
        '[data-bubble-tail="right"]',
      );
      expect(grpUserBubble).toHaveClass("gs-unified-user-bubble", "rounded-tr-[4px]");
      const grpUserActionWrap = screen.getByTestId("group-msg-reply-btn-g-u").closest("div.h-\\[18px\\]");
      expect(grpUserActionWrap).not.toBeNull();
      expect(grpUserActionWrap?.parentElement?.className).toContain("min-h-[18px]");
      const grpBotBubble = within(screen.getByTestId("group-msg-g-b"))
        .getByText("群聊机器人回复")
        .closest('[data-bubble-tail="left"]');
      expect(grpBotBubble).toHaveClass("gs-unified-bot-bubble", "mt-1", "rounded-tl-[4px]");
      const grpBotActionWrap = screen.getByTestId("group-msg-reply-btn-g-b").closest("div.h-\\[18px\\]");
      expect(grpBotActionWrap).not.toBeNull();
      expect(grpBotActionWrap?.parentElement?.className).toContain("min-h-[18px]");
      grp.unmount();

      const dmMsgs: OrgMessage[] = [
        makeOrgMsg({ id: "d-u", threadId: DM_THREAD.id, bodyMd: "私聊用户消息", createdAt: NOW + 1000 }),
        makeOrgMsg({
          id: "d-b",
          threadId: DM_THREAD.id,
          authorMemberId: BOT_MEMBER.memberId,
          authorUserId: null,
          authorKind: "bot",
          bodyMd: "私聊机器人回复",
          createdAt: NOW + 2000,
        }),
      ];
      vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
        thread: DM_THREAD,
        messages: dmMsgs,
      });

      render(
        <StudioContext.Provider value={makeStudioContext()}>
          <MemberChatView
            projectId={TEST_PROJECT.id}
            member={BOT_MEMBER}
            sessions={[DM_THREAD]}
            activeThreadId={DM_THREAD.id}
          />
        </StudioContext.Provider>,
      );

      const dmUserBubble = (await within(await screen.findByTestId("dm-msg-d-u")).findByText("私聊用户消息")).closest(
        '[data-bubble-tail="right"]',
      );
      expect(dmUserBubble).toHaveClass("gs-unified-user-bubble", "rounded-tr-[4px]");
      const dmBotBubble = within(screen.getByTestId("dm-msg-d-b"))
        .getByText("私聊机器人回复")
        .closest("div.mt-1");
      expect(dmBotBubble).toHaveAttribute("data-bubble-tail", "left");
      expect(dmBotBubble).toHaveClass("gs-unified-bot-bubble", "min-w-0", "break-words", "rounded-tl-[4px]");
    });

    it("BotLiveTurnRow：流式回复与正在输入指示器均使用左尖角机器人气泡", () => {
      const identity = { kind: "bot" as const, displayName: "星领主管", roleTitle: "项目主管" };
      const { rerender } = render(
        <BotLiveTurnRow
          projectId={TEST_PROJECT.id}
          identity={identity}
          statusLabel="正在输入…"
          draftText=""
        />,
      );
      const typing = screen.getByTestId("bot-typing-indicator");
      expect(typing).toHaveAttribute("data-bubble-tail", "left");
      expect(typing).toHaveClass("gs-unified-bot-bubble", "rounded-tl-[4px]");

      rerender(
        <BotLiveTurnRow
          projectId={TEST_PROJECT.id}
          identity={identity}
          statusLabel="正在输出…"
          draftText="流式回复内容"
        />,
      );
      const draft = screen.getByTestId("bot-streaming-draft");
      expect(draft).toHaveAttribute("data-bubble-tail", "left");
      expect(draft).toHaveClass("gs-unified-bot-bubble", "rounded-tl-[4px]");
    });

    it("ProjectDispatcherChatView 与 StudioGlobalDispatcherChatView：用户右尖角、助手左尖角且无 .gs-card", async () => {
      const dispatchMessages: DispatchMessage[] = [
        {
          id: "pd-u-1",
          projectId: TEST_PROJECT.id,
          role: "user",
          kind: "text",
          contentMd: "项目调度用户消息",
          payload: {},
          status: "sent",
          decisionChoice: null,
          createdAt: NOW + 1000,
          resolvedAt: null,
        },
        {
          id: "pd-b-1",
          projectId: TEST_PROJECT.id,
          role: "dispatcher",
          kind: "text",
          contentMd: "项目调度助手回复",
          payload: {},
          status: "sent",
          decisionChoice: null,
          createdAt: NOW + 2000,
          resolvedAt: null,
        },
      ];
      const globalMessages: StudioGlobalDispatchMessage[] = [
        {
          id: "gd-u-1",
          role: "user",
          kind: "text",
          contentMd: "全局调度用户消息",
          payload: {},
          targetProjectIds: [],
          linkedProjectId: null,
          linkedProjectMessageId: null,
          status: "sent",
          decisionChoice: null,
          createdAt: NOW + 1000,
          resolvedAt: null,
        },
        {
          id: "gd-b-1",
          role: "dispatcher",
          kind: "text",
          contentMd: "全局调度助手回复",
          payload: {},
          targetProjectIds: [],
          linkedProjectId: null,
          linkedProjectMessageId: null,
          status: "sent",
          decisionChoice: null,
          createdAt: NOW + 2000,
          resolvedAt: null,
        },
      ];
      const dispatchState: ProjectDispatchState = {
        thread: {
          projectId: TEST_PROJECT.id,
          orcaEnvironment: "local",
          orcaRepoId: null,
          orcaRepoPath: "/Volumes/FData/GameStudio",
          orcaRunId: null,
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          effectiveDispatcherAgent: "opencode2",
          effectiveDispatcherModel: null,
          effectiveDispatcherModelLabel: "默认模型",
          status: "idle",
          activeGoal: "",
          latestDigest: "",
          lastError: null,
          createdAt: NOW,
          updatedAt: NOW,
        },
        messages: dispatchMessages,
        messagePagination: {
          totalCount: dispatchMessages.length,
          hasMoreOlder: false,
          hasMoreNewer: false,
          oldestCursor: "pd-u-1",
          newestCursor: "pd-b-1",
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
          status: "idle",
          activeGoal: "",
          latestDigest: "",
          lastError: null,
          createdAt: NOW,
          updatedAt: NOW,
        },
        messages: globalMessages,
        messagePagination: {
          totalCount: globalMessages.length,
          hasMoreOlder: false,
          hasMoreNewer: false,
          oldestCursor: "gd-u-1",
          newestCursor: "gd-b-1",
        },
        userMessageOutline: [],
        activeTickets: [],
      };

      vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes("/api/auth/me")) return jsonResponse({ user: TEST_USER });
        if (url.includes("/api/projects") && url.includes("/dispatch")) return jsonResponse(dispatchState);
        if (url.includes("/api/dispatch/global")) return jsonResponse(globalState);
        if (url.includes("/api/projects")) return jsonResponse({ projects: [TEST_PROJECT] });
        if (url.includes("/org/members")) return jsonResponse({ members: [HUMAN_MEMBER, BOT_MEMBER], effectivePermissions: PERMS });
        if (url.includes("/api/settings")) return jsonResponse({ settings: {} });
        return jsonResponse({});
      });
      localStorage.setItem("gamestudio_selected_project_id", TEST_PROJECT.id);

      const pd = render(
        <StudioProvider>
          <ProjectDispatcherChatView />
        </StudioProvider>,
      );
      const pdUserBubble = (await screen.findByText("项目调度用户消息")).closest('[data-bubble-tail="right"]');
      expect(pdUserBubble).toHaveClass("gs-unified-user-bubble", "rounded-tr-[4px]");
      const pdBotBubble = screen.getByText("项目调度助手回复").closest('[data-bubble-tail="left"]');
      expect(pdBotBubble).toHaveClass("gs-unified-bot-bubble", "rounded-tl-[4px]");
      expect(pdBotBubble?.closest(".gs-card")).toBeNull();
      pd.unmount();

      render(
        <StudioProvider>
          <StudioGlobalDispatcherChatView />
        </StudioProvider>,
      );
      const gdUserBubble = (await screen.findByText("全局调度用户消息")).closest('[data-bubble-tail="right"]');
      expect(gdUserBubble).toHaveClass("gs-unified-user-bubble", "rounded-tr-[4px]");
      const gdBotBubble = screen.getByText("全局调度助手回复").closest('[data-bubble-tail="left"]');
      expect(gdBotBubble).toHaveClass("gs-unified-bot-bubble", "rounded-tl-[4px]");
      expect(gdBotBubble?.closest(".gs-card")).toBeNull();
    });

    it("TaskChatPanel 与 WorkerLiveChatPanel：气泡尖角方向准确", async () => {
      vi.spyOn(api, "listTaskMessages").mockResolvedValue({
        items: [
          {
            id: "tc-u",
            taskId: "task-1",
            senderKind: "human",
            msgType: "comment",
            bodyMd: "任务用户提问",
            payload: {},
            createdAt: NOW,
          },
          {
            id: "tc-b",
            taskId: "task-1",
            senderKind: "agent",
            msgType: "comment",
            bodyMd: "任务助手回答",
            payload: {},
            createdAt: NOW + 1000,
          },
        ],
        nextCursor: null,
      } as never);

      const tc = render(
        <StudioContext.Provider
          value={makeStudioContext()}
        >
          <TaskChatPanel taskId="task-1" taskTitle="气泡核验任务" />
        </StudioContext.Provider>,
      );
      await waitFor(() => expect(screen.getByText("任务用户提问")).toBeTruthy());
      const tcUser = screen.getByText("任务用户提问").closest('[data-bubble-tail="right"]');
      expect(tcUser).toHaveClass("gs-unified-user-bubble", "rounded-tr-[4px]");
      const tcBot = screen.getByText("任务助手回答").closest('[data-bubble-tail="left"]');
      expect(tcBot).toHaveClass("gs-unified-bot-bubble", "rounded-tl-[4px]");
      tc.unmount();

      const workerEntries: WorkerStreamEntry[] = [
        {
          id: "we-u-1",
          ticketId: "job-1",
          assignmentId: "asg-1",
          seq: 1,
          role: "user",
          kind: "user_prompt",
          subject: "message",
          body: "Worker 直发用户消息",
          streaming: false,
          deliveryStatus: "delivered",
          createdAt: NOW,
          updatedAt: NOW,
        } as unknown as WorkerStreamEntry,
      ];

      render(
        <StudioContext.Provider value={makeStudioContext()}>
          <WorkerLiveChatPanel
            projectId={TEST_PROJECT.id}
            variant="canvas"
            hideHeaderContext
            taskTitle="核验 Worker"
            roleLabel="前端"
            jobStatus="running"
            entries={workerEntries}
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
          />
        </StudioContext.Provider>,
      );
      const wRow = await screen.findByTestId("worker-user-msg-we-u-1");
      const wUser = within(wRow).getByText("Worker 直发用户消息").closest('[data-bubble-tail="right"]');
      expect(wUser).toHaveClass("gs-unified-user-bubble", "rounded-tr-[4px]");
      expect(wUser?.className).not.toContain("rounded-br-[4px]");
    });
  });
});
