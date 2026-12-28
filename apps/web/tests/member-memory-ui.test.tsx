import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  BotProfile,
  BotProfileRevision,
  Member,
  MemberMemoryFact,
  MemoryCompactionProposal,
  MemoryFreshnessSummary,
} from "@gamestudio/protocol";
import { api } from "../src/lib/api";
import { MemberMemoryPanel } from "../src/components/team/MemberMemoryPanel";
import { MemberProfileRightDockPane } from "../src/components/right-dock/MemberProfileRightDockPane";
import { MobileHyperlinkSheet } from "../src/components/v3/mobile/MobileHyperlinkSheet";
import {
  createRightDockPaneRegistry,
  resolveRightDockTabIcon,
  type MemberProfilePanePayload,
  type RightDockPaneRenderContext,
  type RightDockTab,
} from "../src/lib/right-dock";

const NOW = Date.UTC(2026, 11, 23, 8, 0, 0);

function makeFact(overrides: Partial<MemberMemoryFact> = {}): MemberMemoryFact {
  return {
    id: "mfact-1",
    memberId: "bot-dir",
    projectId: "p-1",
    scope: "project",
    kind: "preference",
    topicKey: "style.reply",
    text: "沟通时偏好结论先行且语言简洁",
    normalizedHash: "hash-1",
    sourceKind: "owner_direct",
    sourceRef: "message:m1",
    authorMemberId: "m-owner",
    confidence: 1,
    authorityWeight: 1,
    pinned: false,
    ttlDays: 180,
    freshnessState: "fresh",
    computedFreshnessState: "fresh",
    ageDays: 2,
    rankScore: 0.98,
    excludeFromPrompt: false,
    observedAt: NOW,
    lastVerifiedAt: NOW - 2 * 86_400_000,
    expiresAt: NOW + 178 * 86_400_000,
    supersededByFactId: null,
    forgottenAt: null,
    forgottenByUserId: null,
    forgetReason: null,
    lastUsedAt: null,
    useCount: 0,
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

const SUMMARY: MemoryFreshnessSummary = {
  fresh: 1,
  aging: 0,
  stale: 1,
  needsReview: 0,
  superseded: 0,
  forgotten: 0,
  pinned: 0,
  totalActive: 2,
  lastVerifiedAt: NOW,
};

const PROPOSAL: MemoryCompactionProposal = {
  id: "mprop-1",
  memberId: "bot-dir",
  projectId: "p-1",
  proposalKind: "forget_stale",
  title: "建议遗忘 1 条超期记忆",
  rationale: "超过有效期两倍",
  sourceFactIds: ["mfact-old"],
  proposedPayload: {},
  status: "pending",
  resolvedByUserId: null,
  resolvedAt: null,
  createdAt: NOW,
};

const BASE_PROFILE: BotProfile = {
  memberId: "bot-dir",
  behaviorProfile: "coordinator",
  charterMd: "你是项目总管。",
  neverRules: ["不直接修改源码"],
  readScope: { tier: "R0", allowedDocGlobs: [] },
  memoryPolicy: {
    maxActiveFacts: 50,
    maxStudioSharedFacts: 50,
    maxProjectFacts: 200,
    loadTokenBudget: 1500,
    ttlDaysByKind: { preference: 180, decision: 90, convention: 90, fact: 30, entity_ref: 21 },
    autoCompactionIntervalDays: 14,
    t1CompactionRequiresConfirm: true,
    privateDmIngestion: "never",
    exportMirrorToWorkspace: false,
  },
  turnModelPrefs: {},
  dispatchPrefs: {},
  recommendedSkillIds: [],
  sandboxPolicy: { allowWriteFiles: false, allowShell: false, allowDirectAssetGen: false },
  autonomy: "key_decisions",
  budget: {},
  profileVersion: 2,
  isPaused: false,
  pausedReason: null,
  createdByMemberId: null,
  createdAt: NOW,
  updatedAt: NOW,
};

const BASE_MEMBER: Member = {
  id: "bot-dir",
  kind: "bot",
  slug: "director-p1",
  displayName: "项目总管",
  roleProfileId: "role-producer-orchestrator",
  userId: null,
  preferredRunnerId: null,
  agentOverride: {},
  avatar: {},
  sourceTemplateId: "tpl-starter-director",
  sourceTemplateVersion: 1,
  isActive: true,
};

const REVISIONS: BotProfileRevision[] = [
  {
    id: "rev-2",
    memberId: "bot-dir",
    version: 2,
    charterMd: "你是项目总管。",
    neverRules: ["不直接修改源码"],
    policySnapshot: {},
    changedByUserId: "u-admin",
    changeReason: "更新职责",
    createdAt: NOW,
  },
  {
    id: "rev-1",
    memberId: "bot-dir",
    version: 1,
    charterMd: "初始章程。",
    neverRules: [],
    policySnapshot: {},
    changedByUserId: null,
    changeReason: "初始化",
    createdAt: NOW - 86_400_000,
  },
];

describe("MemberMemoryPanel & MemberProfileRightDockPane", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders freshness bar, handles write-guard error, verify/pin/forget/restore, OD-7 proposal & export", async () => {
    const activeFact = makeFact();
    const forgottenFact = makeFact({
      id: "mfact-f",
      text: "旧版 ego-lite 记忆",
      freshnessState: "forgotten",
      computedFreshnessState: "forgotten",
    });

    const listSpy = vi
      .spyOn(api, "listMemberMemoryFacts")
      .mockImplementation(async (_pid, _mid, params) => {
        if (params?.state === "forgotten") {
          return { facts: [forgottenFact], summary: { ...SUMMARY, forgotten: 1 } };
        }
        return { facts: [activeFact], summary: SUMMARY };
      });
    vi.spyOn(api, "listMemberMemoryProposals").mockResolvedValue({ proposals: [PROPOSAL] });
    const createSpy = vi
      .spyOn(api, "createMemberMemoryFact")
      .mockRejectedValueOnce(new Error("检测到疑似密钥或凭证 (openai_key)"));
    const verifySpy = vi.spyOn(api, "verifyMemberMemoryFact").mockResolvedValue({ fact: activeFact });
    const pinSpy = vi.spyOn(api, "pinMemberMemoryFact").mockResolvedValue({ fact: { ...activeFact, pinned: true } });
    const forgetSpy = vi.spyOn(api, "forgetMemberMemoryFact").mockResolvedValue({ fact: forgottenFact });
    const restoreSpy = vi.spyOn(api, "restoreMemberMemoryFact").mockResolvedValue({ fact: activeFact });
    const decideSpy = vi
      .spyOn(api, "decideMemberMemoryProposal")
      .mockResolvedValue({ proposal: { ...PROPOSAL, status: "approved" } });
    const exportSpy = vi.spyOn(api, "exportMemberMemory").mockResolvedValue({
      format: "gamestudio.member-memory.v1",
      schemaVersion: 1,
      exportedAt: new Date(NOW).toISOString(),
      memberSlug: "director-p1",
      facts: [],
      topics: [],
    });

    render(<MemberMemoryPanel projectId="p-1" memberId="bot-dir" canReview canAdmin />);

    await waitFor(() => {
      expect(screen.getByTestId("memory-freshness-bar")).toBeTruthy();
      expect(screen.getByTestId("memory-fact-mfact-1")).toBeTruthy();
      expect(screen.getByText(/活跃交互偏好/)).toBeTruthy();
      expect(screen.getByText(/严禁写入记忆/)).toBeTruthy();
    });

    // Write-guard error display & fixed kind='preference'
    fireEvent.change(screen.getByTestId("memory-add-input"), { target: { value: "sk-1234567890" } });
    fireEvent.click(screen.getByTestId("memory-add-submit"));
    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith(
        "p-1",
        "bot-dir",
        expect.objectContaining({ kind: "preference", text: "sk-1234567890" }),
      );
      expect(screen.getByTestId("memory-error-banner").textContent).toContain("密钥");
    });

    // Verify, pin, forget (pin & forget live inside per-row ⋯ menu)
    fireEvent.click(screen.getByTestId("memory-verify-mfact-1"));
    await waitFor(() => expect(verifySpy).toHaveBeenCalledWith("p-1", "bot-dir", "mfact-1"));

    expect(screen.queryByTestId("memory-pin-mfact-1")).toBeNull();
    expect(screen.queryByTestId("memory-forget-mfact-1")).toBeNull();
    fireEvent.click(screen.getByTestId("memory-fact-more-mfact-1"));
    fireEvent.click(await screen.findByTestId("memory-pin-mfact-1"));
    await waitFor(() => expect(pinSpy).toHaveBeenCalledWith("p-1", "bot-dir", "mfact-1", true));

    fireEvent.click(screen.getByTestId("memory-fact-more-mfact-1"));
    fireEvent.click(await screen.findByTestId("memory-forget-mfact-1"));
    await waitFor(() => expect(forgetSpy).toHaveBeenCalledWith("p-1", "bot-dir", "mfact-1"));

    // Approve OD-7 compaction proposal
    fireEvent.click(screen.getByTestId("memory-proposal-approve-mprop-1"));
    await waitFor(() =>
      expect(decideSpy).toHaveBeenCalledWith("p-1", "bot-dir", "mprop-1", "approved"),
    );

    // Export (inside toolbar ⋯ menu)
    expect(screen.queryByTestId("memory-export-btn")).toBeNull();
    fireEvent.click(screen.getByTestId("memory-actions-more"));
    fireEvent.click(await screen.findByTestId("memory-export-btn"));
    await waitFor(() => expect(exportSpy).toHaveBeenCalledWith("p-1", "bot-dir"));

    // Switch to forgotten filter via grouped FilterTrigger dropdown (no QuietTabs wall)
    expect(screen.getByTestId("member-memory-panel").querySelectorAll('[role="tab"]')).toHaveLength(0);
    expect(screen.getByTestId("member-memory-panel").querySelectorAll('button.border-\\[var\\(--gs-border\\)\\]')).toHaveLength(0);
    fireEvent.click(screen.getByTestId("memory-filter-trigger"));
    const forgottenItem = await screen.findByTestId("memory-filter-forgotten");
    expect(forgottenItem.getAttribute("role")).toBe("menuitem");
    fireEvent.click(forgottenItem);
    await waitFor(() => {
      expect(listSpy).toHaveBeenCalledWith("p-1", "bot-dir", expect.objectContaining({ state: "forgotten" }));
      expect(screen.getByTestId("memory-restore-mfact-f")).toBeTruthy();
    });
    fireEvent.click(screen.getByTestId("memory-restore-mfact-f"));
    await waitFor(() => expect(restoreSpy).toHaveBeenCalledWith("p-1", "bot-dir", "mfact-f"));
  });

  it("gates charter editing by edit_charter permission and supports revision rollback", async () => {
    vi.spyOn(api, "getMemberProfile").mockResolvedValue({
      member: BASE_MEMBER,
      projectMember: null,
      profile: BASE_PROFILE,
      isDirector: true,
      latestRevision: REVISIONS[0]!,
    });
    vi.spyOn(api, "listMemberProfileRevisions").mockResolvedValue({ revisions: REVISIONS });
    vi.spyOn(api, "listMemberBotTurns").mockResolvedValue({ turns: [] });
    vi.spyOn(api, "listMemberMemoryAudit").mockResolvedValue({ entries: [] });
    vi.spyOn(api, "listMemberMemoryFacts").mockResolvedValue({ facts: [], summary: SUMMARY });
    vi.spyOn(api, "listMemberMemoryProposals").mockResolvedValue({ proposals: [] });

    const listMembersSpy = vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: [],
      orgSettings: { orgMode: "solo", autoCreateItemForL1Tickets: false },
      effectivePermissions: {
        message: true,
        edit_items: true,
        claim: true,
        plan_schedule: false,
        manage_timeline: false,
        assign: false,
        dispatch: false,
        approve_merge: false,
        approve_gate: false,
        manage_org: false,
        edit_charter: false,
        memory_review: false,
        memory_admin: false,
        budget: false,
        template_manage: false,
        template_use: true,
        create_group: false,
      },
    });
    const rollbackSpy = vi
      .spyOn(api, "rollbackMemberProfile")
      .mockResolvedValue({ profile: { ...BASE_PROFILE, profileVersion: 3 }, revision: REVISIONS[0]! });

    const makeCtx = (initialTab?: MemberProfilePanePayload["initialTab"]): RightDockPaneRenderContext<MemberProfilePanePayload> => ({
      tab: {
        id: "t-1",
        kind: "member_profile",
        singletonKey: "mprof:p-1:bot-dir",
        payload: { projectId: "p-1", memberId: "bot-dir", initialTab },
        openedAt: NOW,
      },
      payload: { projectId: "p-1", memberId: "bot-dir", initialTab },
      active: true,
      wide: false,
      isMobileViewport: false,
      openPane: () => "t-1",
      updateTab: vi.fn(),
      closeTab: vi.fn(),
      closeDock: vi.fn(),
      toggleWide: vi.fn(),
    });

    const { unmount } = render(<MemberProfileRightDockPane {...makeCtx()} />);
    await waitFor(() => {
      const textarea = screen.getByTestId("charter-editor-textarea") as HTMLTextAreaElement;
      expect(textarea.disabled).toBe(true);
    });
    // Default tab is persona/profile; journal tab removed; turns tab present
    expect(screen.queryByTestId("profile-tab-journal")).toBeNull();
    expect(screen.getByTestId("profile-tab-turns")).toBeTruthy();
    expect(screen.getByTestId("profile-tab-profile").textContent).toContain("人设");
    expect(screen.getByTestId("profile-tab-memory").textContent).toContain("偏好");
    expect(screen.queryByTestId("charter-save-btn")).toBeNull();
    unmount();

    // Now grant edit_charter and verify editing + rollback work
    listMembersSpy.mockResolvedValue({
      members: [],
      orgSettings: { orgMode: "solo", autoCreateItemForL1Tickets: false },
      effectivePermissions: {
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
      },
    });
    render(<MemberProfileRightDockPane {...makeCtx()} />);
    await waitFor(() => {
      const textarea = screen.getByTestId("charter-editor-textarea") as HTMLTextAreaElement;
      expect(textarea.disabled).toBe(false);
    });
    expect(screen.getByTestId("charter-save-btn")).toBeTruthy();

    fireEvent.click(screen.getByTestId("profile-tab-revisions"));
    await waitFor(() => {
      expect(screen.getByTestId("charter-rollback-v1")).toBeTruthy();
    });
    fireEvent.click(screen.getByTestId("charter-rollback-v1"));
    await waitFor(() => {
      expect(rollbackSpy).toHaveBeenCalledWith("p-1", "bot-dir", 1, "回滚至 v1");
    });
  });

  it("avoids infinite /profile fetch storm inside MobileHyperlinkSheet and hides bot tabs for human members (HF-R2-1, P1-R2-3)", async () => {
    const humanMember: Member = {
      ...BASE_MEMBER,
      id: "m-owner",
      kind: "human",
      displayName: "制作人",
      avatar: { icon: "user" },
    };
    const profileSpy = vi.spyOn(api, "getMemberProfile").mockResolvedValue({
      member: humanMember,
      projectMember: {
        projectId: "p-1",
        memberId: "m-owner",
        orgRole: "owner",
        title: "项目制作人",
        reportsToMemberId: null,
        permissions: {},
        enabled: true,
        joinedAt: NOW,
        displayName: "制作人",
        kind: "human",
        avatar: { icon: "user" },
      },
      profile: null,
      isDirector: false,
      defaultReadScope: { tier: "R2" },
    } as never);
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: [],
      orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
      effectivePermissions: {},
    } as never);
    vi.spyOn(api, "listMemberProfileRevisions").mockResolvedValue({ revisions: [] });
    vi.spyOn(api, "listMemberBotTurns").mockResolvedValue({ turns: [] });
    vi.spyOn(api, "listMemberMemoryAudit").mockResolvedValue({ entries: [] });
    vi.spyOn(api, "listWorkItems").mockResolvedValue({ items: [] } as never);

    const registry = createRightDockPaneRegistry();
    registry.register<MemberProfilePanePayload>({
      kind: "member_profile",
      scope: "project",
      defaultTitle: "成员档案",
      icon: "bot",
      ariaLabel: "成员档案与人设",
      resolveIcon: (tab) => (tab.payload.memberKind === "human" ? "user" : "bot"),
      render: (ctx) => <MemberProfileRightDockPane {...ctx} />,
    });

    function StatefulMobileSheetHarness() {
      const [tabs, setTabs] = useState<RightDockTab[]>([
        {
          id: "tab-human",
          kind: "member_profile",
          singletonKey: "member:p-1:m-owner",
          title: "成员档案",
          payload: { projectId: "p-1", memberId: "m-owner", initialTab: "turns" },
          openedAt: NOW,
        },
      ]);
      const activeTab = tabs[0]!;
      const resolvedIcon = resolveRightDockTabIcon(activeTab, registry.get("member_profile"));
      return (
        <>
          <span data-testid="resolved-member-icon">{resolvedIcon}</span>
          <MobileHyperlinkSheet
            open={true}
            tabs={tabs}
            activeTabId={activeTab.id}
            registry={registry}
            onUpdateTab={(tabId, patch) => {
              setTabs((prev) =>
                prev.map((t) =>
                  t.id === tabId
                    ? {
                        ...t,
                        ...(patch.title !== undefined ? { title: patch.title } : {}),
                        ...(patch.payloadPatch
                          ? { payload: { ...(t.payload as object), ...patch.payloadPatch } }
                          : {}),
                      }
                    : t,
                ),
              );
            }}
          />
        </>
      );
    }

    render(<StatefulMobileSheetHarness />);

    await waitFor(() => {
      expect(screen.getByTestId("profile-header-display-name")).toHaveTextContent("制作人");
      expect(screen.getByTestId("resolved-member-icon")).toHaveTextContent("user");
    });

    // Wait multiple frames to guarantee zero re-fetch loop after tab title/memberKind updates
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(profileSpy.mock.calls.length).toBeLessThanOrEqual(2);

    // Human member hides all bot-only tabs
    expect(screen.getByTestId("profile-tab-profile")).toHaveTextContent("资料");
    expect(screen.queryByTestId("profile-tab-config")).toBeNull();
    expect(screen.queryByTestId("profile-tab-memory")).toBeNull();
    expect(screen.queryByTestId("profile-tab-turns")).toBeNull();
    expect(screen.queryByTestId("profile-tab-revisions")).toBeNull();
    // P6: human owner role select uses soft locked styling with hidden chevron, and note avoids orphan wrap
    const roleSelect = screen.getByTestId("profile-role-select");
    expect(roleSelect).toBeDisabled();
    expect(roleSelect.className).toContain("[&_.gs-chevron-flip]:!hidden");
    expect(screen.queryByText(/关系。/)).toBeNull();
    expect(screen.getByText(/汇报对象。/)).toBeInTheDocument();
  });

  it("caches /profile across (1/1)->(2/2)->(1/1) pop-back, invalidates on save, and pins sticky footer with dirty state", async () => {
    const memberA: Member = { ...BASE_MEMBER, id: "m-a", displayName: "甲成员" };
    const memberB: Member = { ...BASE_MEMBER, id: "m-b", displayName: "乙成员" };
    const makeProfileRes = (m: Member) => ({
      member: m,
      projectMember: {
        projectId: "p-1",
        memberId: m.id,
        orgRole: "member",
        title: "程序员",
        reportsToMemberId: null,
        permissions: {},
        enabled: true,
        joinedAt: NOW,
        displayName: m.displayName,
        kind: "bot",
        avatar: m.avatar,
      },
      profile: {
        ...BASE_PROFILE,
        memberId: m.id,
        charterMd: "初始章程",
      },
      isDirector: false,
      defaultReadScope: { tier: "R1" },
    });

    const profileSpy = vi
      .spyOn(api, "getMemberProfile")
      .mockImplementation(async (_pid, mid) =>
        makeProfileRes(mid === "m-b" ? memberB : memberA) as never,
      );
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: [],
      orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
      effectivePermissions: {
        edit_charter: true,
        manage_org: true,
      },
    } as never);
    vi.spyOn(api, "listMemberProfileRevisions").mockResolvedValue({ revisions: [] });
    vi.spyOn(api, "listMemberBotTurns").mockResolvedValue({ turns: [] });
    vi.spyOn(api, "listMemberMemoryAudit").mockResolvedValue({ entries: [] });
    vi.spyOn(api, "listWorkItems").mockResolvedValue({ items: [] } as never);
    vi.spyOn(api, "updateProjectOrgMember").mockResolvedValue({} as never);
    vi.spyOn(api, "updateMemberProfile").mockImplementation(async (_pid, mid, body) => ({
      profile: {
        ...BASE_PROFILE,
        memberId: mid,
        profileVersion: 2,
        charterMd: body.charterMd ?? "初始章程",
      },
    }) as never);

    const makeCtx = (mid: string) => ({
      tab: {
        id: `t-${mid}`,
        kind: "member_profile",
        singletonKey: `member:p-1:${mid}`,
        title: "成员档案",
        payload: { projectId: "p-1", memberId: mid, initialTab: "profile" as const },
        openedAt: NOW,
      },
      payload: { projectId: "p-1", memberId: mid, initialTab: "profile" as const },
      active: true,
      isActive: true,
      wide: false,
      isMobileViewport: true,
      openPane: () => "t-x",
      updateTab: vi.fn(),
      closeTab: vi.fn(),
      closeDock: vi.fn(),
      toggleWide: vi.fn(),
    });

    // (1/1) A -> (2/2) B -> back (1/1) A should call /profile <= 2 times total
    const viewA1 = render(<MemberProfileRightDockPane {...makeCtx("m-a")} />);
    await waitFor(() => expect(screen.getByTestId("member-profile-sticky-footer")).toBeInTheDocument());
    expect(screen.getByTestId("charter-save-btn")).toHaveAttribute("data-dirty", "false");
    viewA1.unmount();

    const viewB = render(<MemberProfileRightDockPane {...makeCtx("m-b")} />);
    await waitFor(() => expect(screen.getByTestId("profile-header-display-name")).toHaveTextContent("乙成员"));
    viewB.unmount();

    render(<MemberProfileRightDockPane {...makeCtx("m-a")} />);
    await waitFor(() => expect(screen.getByTestId("profile-header-display-name")).toHaveTextContent("甲成员"));
    expect(profileSpy.mock.calls.length).toBeLessThanOrEqual(2);

    // Dirty toggle & save invalidates cache
    fireEvent.change(screen.getByTestId("charter-editor-textarea"), { target: { value: "更新后的章程" } });
    expect(screen.getByTestId("charter-save-btn")).toHaveAttribute("data-dirty", "true");
    fireEvent.click(screen.getByTestId("charter-save-btn"));
    await waitFor(() => expect(profileSpy.mock.calls.length).toBe(3));
  });
});
