import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  BotProfile,
  DirectorDailyDigest,
  Member,
  OrgProjectPermissionsMap,
  ProjectOrgMember,
} from "@gamestudio/protocol";
import { SupervisorReportView } from "../src/components/v3/comm/SupervisorReportView";
import { MemberProfileRightDockPane } from "../src/components/right-dock/MemberProfileRightDockPane";
import { api } from "../src/lib/api";
import type {
  MemberProfilePanePayload,
  RightDockPaneRenderContext,
} from "../src/lib/right-dock";
import type { NeedsYouItem } from "../src/lib/v3/needs-you";

const NOW = 1_766_500_000_000;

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
};

const DIRECTOR: ProjectOrgMember = {
  id: "pm-dir",
  projectId: "p-star",
  memberId: "m-dir",
  kind: "bot",
  slug: "director-star",
  displayName: "星领",
  userId: null,
  orgRole: "director",
  title: "项目总管",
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
  joinedAt: NOW,
};

const DIGEST: DirectorDailyDigest = {
  projectId: "p-star",
  dateKey: "2026-12-24",
  generatedAt: NOW,
  windowHours: 24,
  directorMemberId: "m-dir",
  directorName: "星领",
  needsYou: [{ itemId: "wi-204", number: 204, title: "武器合成公式", status: "needs_you" }],
  completed: [{ itemId: "wi-198", number: 198, title: "冲刺无敌帧修复", status: "done" }],
  risksAndBlocked: [{ itemId: "wi-214", number: 214, title: "Android 签名证书", status: "blocked", note: "缺失" }],
  inProgressCount: 3,
  slowestInProgress: null,
  budgetSummary: { dailyBudgetUsd: 25, ticketsDispatchedInWindow: 5 },
  markdownSummary: "",
};

describe("SupervisorReportView, SupervisorBriefCard & MemberProfileRightDockPane avatar modal", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders clean title row with zero legacy chips, deterministic digest KPIs, hides USD when null, and submits inline decision", async () => {
    const respondMock = vi.fn().mockResolvedValue(undefined);
    const items: NeedsYouItem[] = [
      {
        id: "work_item:wi-204",
        source: "work_item",
        projectId: "p-star",
        projectName: "星际幸存者",
        itemKey: "WI-204",
        title: "武器合成公式二选一",
        summary: "方案 B 续航留存更高",
        avatarPresetId: "b01",
        options: [
          { label: "采用方案 B（推荐）", value: "B", tone: "primary" },
          { label: "采用方案 A", value: "A", tone: "neutral" },
        ],
        createdAt: NOW,
        respond: respondMock,
      },
    ];

    render(
      <SupervisorReportView
        projectId="p-star"
        directorMember={DIRECTOR}
        initialDigest={DIGEST}
        needsYouItems={items}
        todaySpendUsd={null}
        chatSlot={<div data-testid="mock-chat-slot">chat</div>}
      />,
    );

    const header = screen.getByTestId("supervisor-report-header");
    const leafTexts = Array.from(header.querySelectorAll("*"))
      .filter((el) => el.children.length === 0)
      .map((el) => (el.textContent ?? "").trim());
    expect(leafTexts).not.toContain("项目总管");
    expect(leafTexts).not.toContain("添加");
    expect(leafTexts).not.toContain("143/144");
    expect(document.body.textContent).not.toContain("团队与机器人");

    // Collapsed by default to a 1-line progress bar; expand to verify deterministic digest KPIs
    const toggle = screen.getByTestId("supervisor-brief-toggle");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");

    // No fabricated dollar amount when todaySpendUsd is null
    const briefCard = screen.getByTestId("supervisor-brief-card");
    expect(briefCard.textContent).not.toContain("$6.40");
    expect(briefCard.textContent).toContain("5 张");
    expect(briefCard.textContent).toContain("WI-198 冲刺无敌帧修复");
    expect(briefCard.textContent).toContain("WI-214 Android 签名证书");

    // Inline decisions collapsed by default (top occupancy <= 12%); expand to reply
    expect(screen.queryByTestId("supervisor-needs-you-queue")).toBeNull();
    const decisionsToggle = screen.getByTestId("supervisor-needs-you-toggle");
    expect(decisionsToggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(decisionsToggle);
    expect(decisionsToggle).toHaveAttribute("aria-expanded", "true");
    fireEvent.change(screen.getByTestId("supervisor-decision-note-work_item:wi-204"), {
      target: { value: "按留存优先" },
    });
    fireEvent.click(
      screen.getByTestId("supervisor-decision-opt-work_item:wi-204-B"),
    );
    await waitFor(() => {
      expect(respondMock).toHaveBeenCalledWith("B", "按留存优先");
    });
  });

  it("opens v3 AvatarPickerModal from MemberProfileRightDockPane and saves preset + tone", async () => {
    const member: Member = {
      id: "m-dir",
      kind: "bot",
      slug: "director-star",
      displayName: "星领",
      roleProfileId: "role-producer-orchestrator",
      userId: null,
      preferredRunnerId: null,
      agentOverride: {},
      avatar: { presetId: "b01" },
      sourceTemplateId: "tpl-starter-director",
      sourceTemplateVersion: 1,
      isActive: true,
    };
    const profile: BotProfile = {
      memberId: "m-dir",
      behaviorProfile: "coordinator",
      charterMd: "负责项目协调",
      neverRules: [],
      readScope: { tier: "R1", allowedDocGlobs: [] },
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

    vi.spyOn(api, "getMemberProfile").mockResolvedValue({
      member,
      projectMember: DIRECTOR,
      profile,
      isDirector: true,
      latestRevision: null,
    });
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: [DIRECTOR],
      orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
      effectivePermissions: PERMS,
    });
    vi.spyOn(api, "listMemberProfileRevisions").mockResolvedValue({ revisions: [] });
    vi.spyOn(api, "listMemberBotTurns").mockResolvedValue({ turns: [] });
    vi.spyOn(api, "listMemberMemoryAudit").mockResolvedValue({ entries: [] });
    vi.spyOn(api, "listWorkItems").mockResolvedValue({ items: [] });
    const updateSpy = vi.spyOn(api, "updateProjectOrgMember").mockResolvedValue({
      member: DIRECTOR,
    });

    const ctx: RightDockPaneRenderContext<MemberProfilePanePayload> = {
      tab: {
        id: "t-prof",
        kind: "member_profile",
        singletonKey: "mprof:p-star:m-dir",
        payload: { projectId: "p-star", memberId: "m-dir" },
        openedAt: NOW,
      },
      payload: { projectId: "p-star", memberId: "m-dir" },
      active: true,
      wide: false,
      isMobileViewport: false,
      openPane: () => "t-prof",
      updateTab: vi.fn(),
      closeTab: vi.fn(),
      closeDock: vi.fn(),
      toggleWide: vi.fn(),
    };

    render(<MemberProfileRightDockPane {...ctx} />);
    expect(screen.queryByTestId("profile-avatar-toggle-btn")).toBeNull();
    fireEvent.click(await screen.findByTestId("profile-avatar-settings-btn"));
    expect(await screen.findByTestId("avatar-picker-modal")).toBeTruthy();

    fireEvent.click(screen.getByTestId("avatar-modal-preset-studio-a-designer-2-redpanda-blueprint"));
    fireEvent.click(screen.getByTestId("avatar-modal-apply-button"));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith("p-star", "m-dir", {
        avatar: expect.objectContaining({
          presetId: "studio-a-designer-2-redpanda-blueprint",
          avatarId: "studio-a-designer-2-redpanda-blueprint",
          icon: "bot",
        }),
      });
    });
  });
});
