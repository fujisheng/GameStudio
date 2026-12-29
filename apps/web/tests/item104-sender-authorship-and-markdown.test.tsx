import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  OrgMessage,
  OrgProjectPermissionsMap,
  ProjectOrgMember,
  User,
} from "@gamestudio/protocol";
import { api } from "../src/lib/api";
import type { OrgThreadV3 } from "../src/lib/api-v3/threads";
import { fromOrgMessages } from "../src/lib/chat-outline";
import {
  isSelfOrgMessage,
  isSystemOrgMessage,
} from "../src/lib/org-message-authorship";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import { MarkdownContent } from "../src/components/MarkdownContent";
import { MemberChatView } from "../src/components/v3/comm/MemberChatView";
import { UnifiedSupervisorChatBody } from "../src/components/v3/comm/UnifiedSupervisorChatBody";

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
  id: "u-jason",
  username: "Fujisheng",
  displayName: "Jason",
  role: "admin",
  permissions: [],
  allProjects: true,
  projectAccess: [],
  isActive: true,
  mustChangePassword: false,
  createdAt: NOW,
  updatedAt: NOW,
};

const DIRECTOR: ProjectOrgMember = {
  id: "pm-dir",
  projectId: "p-bubble",
  memberId: "m-dir",
  kind: "bot",
  slug: "director-bubble",
  displayName: "泡泡龙负责人",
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
  id: "th-home-bubble",
  projectId: "p-bubble",
  kind: "home",
  title: "项目主管对话",
  description: "",
  settings: { mentionOnly: false },
  ownerMemberId: "m-dir",
  workItemId: null,
  isPrivate: false,
  participants: ["m-dir"],
  version: 1,
  createdByMemberId: "m-dir",
  archivedAt: null,
  createdAt: NOW - 60_000,
  updatedAt: NOW - 10_000,
};

function makeMsg(overrides: Partial<OrgMessage> & { id: string }): OrgMessage {
  return {
    projectId: "p-bubble",
    threadId: "th-home-bubble",
    msgType: "chat",
    authorMemberId: null,
    authorUserId: null,
    replyToMessageId: null,
    workItemId: null,
    subject: "",
    bodyMd: "",
    payload: {},
    hopCount: 0,
    idempotencyKey: null,
    version: 1,
    createdAt: NOW,
    ...overrides,
  };
}

function makeStudioContext(): StudioContextValue {
  return {
    authStatus: "authenticated",
    user: TEST_USER,
    currentMemberId: "m-jason",
    producerMemberId: "m-jason",
    projects: [],
    selectedProjectId: "p-bubble",
    activeTab: "projects",
    projectViewMode: "comm",
    members: [],
    skills: [],
    sendShortcut: "enter",
    loadingData: false,
    orgMessagesVersionByProject: {},
    orgTurnsVersionByProject: {},
    latestTurnOutcomeByThreadId: {},
    bumpOrgMessagesVersion: vi.fn(),
    openSettings: vi.fn(),
    can: () => true,
  } as unknown as StudioContextValue;
}

describe("Item 104: shared org message authorship, chat views, outline, and Markdown path wrapping", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("1. org-message-authorship accurately classifies self, legacy user, bot, other human, and system messages", () => {
    const actor = { currentMemberId: "m-jason", currentUserId: "u-jason" };

    expect(
      isSelfOrgMessage(makeMsg({ id: "1", authorMemberId: "m-jason" }), actor),
    ).toBe(true);
    expect(
      isSelfOrgMessage(makeMsg({ id: "2", authorUserId: "u-jason" }), actor),
    ).toBe(true);
    expect(
      isSelfOrgMessage(
        makeMsg({
          id: "3",
          authorMemberId: null,
          authorUserId: null,
          payload: { legacyRole: "user", backfilledFromDispatch: true },
        }),
        actor,
      ),
    ).toBe(true);
    expect(
      isSelfOrgMessage(
        makeMsg({ id: "4", authorMemberId: null, authorKind: "human" }),
        actor,
      ),
    ).toBe(true);

    expect(
      isSelfOrgMessage(
        makeMsg({ id: "5", authorMemberId: "m-other-human", authorKind: "human" }),
        actor,
      ),
    ).toBe(false);
    expect(
      isSelfOrgMessage(
        makeMsg({ id: "6", authorMemberId: "m-dir", authorKind: "bot" }),
        actor,
      ),
    ).toBe(false);
    expect(
      isSelfOrgMessage(
        makeMsg({ id: "7", msgType: "system", payload: { legacyRole: "system" } }),
        actor,
      ),
    ).toBe(false);

    expect(isSystemOrgMessage(makeMsg({ id: "s1", msgType: "system" }))).toBe(true);
    expect(
      isSystemOrgMessage(makeMsg({ id: "s2", payload: { legacyRole: "system" } })),
    ).toBe(true);
    expect(isSystemOrgMessage(makeMsg({ id: "s3", msgType: "chat" }))).toBe(false);
  });

  it("2. UnifiedSupervisorChatBody renders legacy null-author user messages as current user on right and never misattributes system messages to director", async () => {
    const messages: OrgMessage[] = [
      makeMsg({
        id: "m-legacy-user",
        authorMemberId: null,
        authorUserId: null,
        authorKind: undefined,
        payload: { legacyRole: "user", backfilledFromDispatch: true },
        bodyMd: "调整首页做成循环播放的动态视频",
        createdAt: NOW + 1000,
      }),
      makeMsg({
        id: "m-bot",
        authorMemberId: "m-dir",
        authorKind: "bot",
        bodyMd: "已收到需求",
        createdAt: NOW + 2000,
      }),
      makeMsg({
        id: "m-sys",
        msgType: "system",
        authorMemberId: null,
        authorUserId: null,
        payload: { legacyRole: "system" },
        bodyMd: "系统维护通知",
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
          projectId="p-bubble"
          directorMember={DIRECTOR}
          homeThread={HOME_THREAD}
          members={[DIRECTOR]}
          missions={[]}
        />
      </StudioContext.Provider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("supervisor-msg-m-legacy-user")).toBeTruthy();
    });

    const userRow = screen.getByTestId("supervisor-msg-m-legacy-user");
    expect(userRow.getAttribute("data-outline-role")).toBe("user");
    expect(within(userRow).getByText("Jason")).toBeTruthy();
    expect(within(userRow).queryByText("泡泡龙负责人")).toBeNull();

    const botRow = screen.getByTestId("supervisor-msg-m-bot");
    expect(botRow.getAttribute("data-outline-role")).toBe("assistant");
    expect(within(botRow).getByText("泡泡龙负责人")).toBeTruthy();

    const sysRow = screen.getByTestId("supervisor-msg-m-sys");
    expect(sysRow.getAttribute("data-sender-kind")).toBe("system");
    expect(within(sysRow).queryByText("泡泡龙负责人")).toBeNull();
    expect(within(sysRow).queryByText("项目主管")).toBeNull();
    expect(sysRow.querySelector('[data-chat-sender-name="true"]')?.textContent).toBe("系统");
  });

  it("3. MemberChatView and fromOrgMessages recognize legacyRole=user and MemberChatView wraps peer markdown", async () => {
    const messages: OrgMessage[] = [
      makeMsg({
        id: "dm-legacy-user",
        authorMemberId: null,
        authorUserId: null,
        payload: { legacyRole: "user" },
        bodyMd: "历史私聊用户需求",
        createdAt: NOW + 1000,
      }),
      makeMsg({
        id: "dm-bot",
        authorMemberId: "m-dir",
        authorKind: "bot",
        bodyMd: "收到，处理中",
        createdAt: NOW + 2000,
      }),
      makeMsg({
        id: "dm-sys",
        msgType: "system",
        payload: { legacyRole: "system" },
        bodyMd: "系统通知",
        createdAt: NOW + 3000,
      }),
    ];

    const outlineItems = fromOrgMessages(messages, {
      currentMemberId: "m-jason",
      currentUserId: "u-jason",
      mode: "dm",
    });
    expect(outlineItems.map((it) => it.id)).toEqual(["dm-legacy-user"]);
    expect(outlineItems[0]?.role).toBe("user");

    vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
      thread: HOME_THREAD,
      messages,
    });

    render(
      <StudioContext.Provider value={makeStudioContext()}>
        <MemberChatView
          projectId="p-bubble"
          member={DIRECTOR}
          sessions={[HOME_THREAD]}
          activeThreadId={HOME_THREAD.id}
          missions={[]}
        />
      </StudioContext.Provider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("dm-msg-dm-legacy-user")).toBeTruthy();
    });

    const userRow = screen.getByTestId("dm-msg-dm-legacy-user");
    expect(userRow.getAttribute("data-outline-role")).toBe("user");
    expect(within(userRow).queryByText("泡泡龙负责人")).toBeNull();

    const botRow = screen.getByTestId("dm-msg-dm-bot");
    const botText = within(botRow).getByText("收到，处理中");
    const botWrapper = botText.closest("div.mt-1");
    expect(botWrapper?.className).toContain("min-w-0");
    expect(botWrapper?.className).toContain("break-words");
  });

  it("4. MarkdownContent wraps list items and path-like inline code cleanly", () => {
    const md =
      "- NAS 下载路径：`/Volumes/Data/3DBubbleShootBuild/3DBubbleShoot_v1.0.0.apk`\n" +
      "- 短路径：`/a/b/c`\n" +
      "- 普通令牌：`OK`";

    const { container } = render(<MarkdownContent content={md} />);
    const items = Array.from(container.querySelectorAll("li"));
    expect(items.length).toBe(3);
    for (const li of items) {
      expect(li.className).toContain("min-w-0");
      expect(li.className).toContain("break-words");
      expect(li.className).toContain("[overflow-wrap:anywhere]");
    }

    const codes = Array.from(container.querySelectorAll("code"));
    const shortPathCode = codes.find((el) => el.textContent === "/a/b/c");
    expect(shortPathCode?.className).toContain("break-words");
    expect(shortPathCode?.className).toContain("[overflow-wrap:anywhere]");
    expect(shortPathCode?.className).not.toContain("whitespace-nowrap");

    const plainTokenCode = codes.find((el) => el.textContent === "OK");
    expect(plainTokenCode?.className).toContain("whitespace-nowrap");
  });
});
