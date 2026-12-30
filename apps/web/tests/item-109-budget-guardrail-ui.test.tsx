/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  BotProfile,
  Member,
  OrgMessage,
  ProjectOrgMember,
  SupervisorMission,
} from "@gamestudio/protocol";
import { api } from "../src/lib/api";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import {
  MemberProfileRightDockPane,
  invalidateMemberProfileCache,
} from "../src/components/right-dock/MemberProfileRightDockPane";
import { MemberTemplateEditorModal } from "../src/components/team/MemberTemplateEditorModal";
import { TemplatesSettingsSection } from "../src/components/settings/sections/TemplatesSettingsSection";
import { QuotasSettingsSection } from "../src/components/settings/sections/QuotasSettingsSection";
import {
  OrgMessageCard,
  shouldSuppressMessageBodyForCard,
} from "../src/components/v3/comm/OrgMessageCard";
import {
  SupervisorBriefCard,
  selectPrimaryBriefMission,
} from "../src/components/v3/comm/SupervisorBriefCard";

const NOW = 1_798_611_200_000;

const DIRECTOR_MEMBER: Member = {
  id: "bot-director-2d55a1a6-6be1-4083-8d8f-17bf489dfcb7",
  kind: "bot",
  displayName: "项目总管",
  slug: "director",
  userId: null,
  avatar: { presetId: "b01" },
  createdAt: NOW - 100_000,
  updatedAt: NOW - 100_000,
} as unknown as Member;

const DIRECTOR_PM: ProjectOrgMember = {
  id: "pm-dir",
  projectId: "p-1",
  memberId: DIRECTOR_MEMBER.id,
  kind: "bot",
  slug: "director",
  displayName: "项目总管",
  userId: null,
  orgRole: "director",
  title: "项目主管",
  reportsToMemberId: null,
  permissions: { edit_charter: true, manage_org: true, message: true },
  notifyPrefs: {},
  avatar: { presetId: "b01" },
  enabled: true,
  isActive: true,
  joinedAt: NOW - 100_000,
} as unknown as ProjectOrgMember;

function makeStudio(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
  return {
    user: { id: "u-1", username: "admin", displayName: "Jason", role: "admin", isActive: true },
    can: () => true,
    currentMemberId: "m-owner",
    members: [DIRECTOR_PM],
    projects: [{ id: "p-1", slug: "p1", name: "W4Project", engineType: "web" }],
    selectedProjectId: "p-1",
    studioSettings: {
      dispatchSchemaVersion: 3,
      dailyBudgetUsd: 0,
      modelFallbackPolicy: { enabled: false, safetyBufferPercent: 5 },
      orgSettings: {
        maxBots: 8,
        maxOrgDepth: 2,
        guardrails: {
          maxHopCount: 4,
          maxConsecutiveBotMessagesInThread: 6,
          maxTurnsPerBotPerHour: 30,
          maxTurnsPerBotPerDay: 300,
          defaultBotDailyTokens: 0,
          defaultBotDailyUsd: 0,
          projectDailyBudgetUsd: 0,
          maxConsecutiveEmptyTurns: 3,
          ticketFailureCircuitBreakerThreshold: 3,
          suppressBotAckOnlyMessages: true,
          botPoolProjectConcurrency: 2,
          botPoolStudioConcurrency: 4,
          defaultAllowR2CodeSummary: false,
        },
      },
    },
    runtimeStatus: { providers: [] },
    subscriptionUsage: null,
    modelCatalog: null,
    openSettings: vi.fn(),
    setStudioSettingsSnapshot: vi.fn(),
    bumpOrgMembersVersion: vi.fn(),
    orgMembersVersionByProject: {},
    ...overrides,
  } as unknown as StudioContextValue;
}

describe("Item 109 UI: canonical budget keys, unlimited defaults, guardrail alert card & stale open mission filter", () => {
  beforeEach(() => {
    invalidateMemberProfileCache();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("MemberProfileRightDockPane hydrates legacy *Limit keys, allows 0 unlimited, and saves canonical keys without *Limit", async () => {
    const profile: BotProfile = {
      memberId: DIRECTOR_MEMBER.id,
      behaviorProfile: "coordinator",
      charterMd: "负责统筹",
      neverRules: [],
      readScope: { tier: "R1", allowedDocGlobs: [] },
      memoryPolicy: { autoCapture: true, maxFacts: 100, ttlDaysByKind: {} },
      turnModelPrefs: {},
      dispatchPrefs: {},
      recommendedSkillIds: [],
      autonomy: "key_decisions",
      budget: {
        dailyTurnsLimit: 100,
        dailyTokensLimit: 500_000,
        dailyUsdLimit: 5,
      },
      profileVersion: 1,
      isPaused: false,
      pausedReason: null,
      createdAt: NOW,
      updatedAt: NOW,
    } as unknown as BotProfile;

    vi.spyOn(api, "getMemberProfile").mockResolvedValue({
      member: DIRECTOR_MEMBER,
      projectMember: DIRECTOR_PM,
      profile,
      isDirector: true,
      latestRevision: null,
    } as never);
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: [DIRECTOR_PM],
      effectivePermissions: { edit_charter: true, manage_org: true },
    } as never);
    vi.spyOn(api, "listMemberProfileRevisions").mockResolvedValue({ revisions: [] });
    vi.spyOn(api, "listMemberBotTurns").mockResolvedValue({ turns: [] });
    vi.spyOn(api, "listMemberMemoryAudit").mockResolvedValue({ entries: [] });
    vi.spyOn(api, "listWorkItems").mockResolvedValue({ items: [] } as never);
    const updateProfileSpy = vi.spyOn(api, "updateMemberProfile").mockResolvedValue({
      profile,
      revision: {} as never,
    });
    vi.spyOn(api, "updateProjectOrgMember").mockResolvedValue({ member: DIRECTOR_PM } as never);

    render(
      <StudioContext.Provider value={makeStudio()}>
        <MemberProfileRightDockPane
          tab={{ id: "t-1", kind: "member_profile", title: "项目总管", payload: { projectId: "p-1", memberId: DIRECTOR_MEMBER.id, initialTab: "config" } } as never}
          payload={{ projectId: "p-1", memberId: DIRECTOR_MEMBER.id, initialTab: "config" }}
          active
          wide={false}
          isMobileViewport={false}
          openPane={vi.fn()}
          updateTab={vi.fn()}
          closeTab={vi.fn()}
          closeDock={vi.fn()}
          toggleWide={vi.fn()}
        />
      </StudioContext.Provider>,
    );

    const tokensInput = (await screen.findByTestId("profile-daily-tokens-input")) as HTMLInputElement;
    expect(tokensInput.value).toBe("500000");

    fireEvent.change(tokensInput, { target: { value: "0" } });
    fireEvent.change(screen.getByTestId("profile-daily-usd-input"), { target: { value: "0" } });
    fireEvent.click(screen.getByTestId("profile-config-save-btn"));

    await waitFor(() => expect(updateProfileSpy).toHaveBeenCalledTimes(1));
    const savedBudget = updateProfileSpy.mock.calls[0]![2].budget as Record<string, unknown>;
    expect(savedBudget.dailyTurns).toBe(100);
    expect(savedBudget.dailyTokens).toBe(0);
    expect(savedBudget.dailyUsd).toBe(0);
    expect("dailyTurnsLimit" in savedBudget).toBe(false);
    expect("dailyTokensLimit" in savedBudget).toBe(false);
    expect("dailyUsdLimit" in savedBudget).toBe(false);
  });

  it("MemberTemplateEditorModal includes dailyTokens input, hydrates legacy keys, supports 0, and saves canonical keys", async () => {
    const updateSpy = vi.spyOn(api, "updateMemberTemplate").mockResolvedValue({
      template: {} as never,
    });

    render(
      <StudioContext.Provider value={makeStudio()}>
        <MemberTemplateEditorModal
          template={{
            id: "tpl-1",
            slug: "director-tpl",
            name: "项目总管模板",
            description: "",
            category: "coordination",
            kind: "bot",
            archetypeId: "coordinator",
            defaultTitle: "项目主管",
            avatar: { presetId: "b01" },
            behaviorProfile: "coordinator",
            charterMd: "统筹",
            neverRules: [],
            readScope: { tier: "R1", allowedDocGlobs: [] },
            turnModelPrefs: {},
            dispatchPrefs: {},
            budget: { dailyTurnsLimit: 80, dailyTokensLimit: 300_000, dailyUsdLimit: 10 },
            autonomy: "key_decisions",
            defaultReportingHint: "",
          } as never}
          archetypes={[]}
          onSaved={vi.fn()}
          onClose={vi.fn()}
        />
      </StudioContext.Provider>,
    );

    const tokInput = screen.getByTestId("template-daily-tokens-input") as HTMLInputElement;
    expect(tokInput.value).toBe("300000");

    fireEvent.change(tokInput, { target: { value: "0" } });
    fireEvent.click(screen.getByTestId("tpl-editor-save-btn"));

    await waitFor(() => expect(updateSpy).toHaveBeenCalledTimes(1));
    const savedBudget = updateSpy.mock.calls[0]![1].budget as Record<string, unknown>;
    expect(savedBudget).toEqual({
      dailyTurns: 80,
      dailyTokens: 0,
      dailyUsd: 10,
    });
  });

  it("TemplatesSettingsSection defaults to unlimited (0) and QuotasSettingsSection links cleanly to guardrails", async () => {
    const updateStudioSpy = vi.spyOn(api, "updateStudioSettings").mockResolvedValue({
      settings: makeStudio().studioSettings as never,
      pendingCoordinatorSwitches: [],
    });
    const onNavigate = vi.fn();

    const { unmount } = render(
      <StudioContext.Provider value={makeStudio()}>
        <TemplatesSettingsSection
          highlightedAnchor={null}
          onNotice={vi.fn()}
          onError={vi.fn()}
          onNavigateSection={onNavigate}
        />
      </StudioContext.Provider>,
    );

    expect(screen.getByTestId("settings-org-bot-daily-tokens").textContent).toContain("不限制（默认）");
    expect(screen.getByTestId("settings-org-bot-daily-usd").textContent).toContain("不限制（默认）");
    unmount();

    // Custom token value renders inline custom input
    render(
      <StudioContext.Provider
        value={makeStudio({
          studioSettings: {
            ...makeStudio().studioSettings!,
            orgSettings: {
              ...makeStudio().studioSettings!.orgSettings!,
              guardrails: {
                ...makeStudio().studioSettings!.orgSettings!.guardrails,
                defaultBotDailyTokens: 1_500_000,
              },
            },
          } as never,
        })}
      >
        <TemplatesSettingsSection
          highlightedAnchor={null}
          onNotice={vi.fn()}
          onError={vi.fn()}
          onNavigateSection={onNavigate}
        />
      </StudioContext.Provider>,
    );
    const customTokInput = (await screen.findByTestId(
      "settings-org-bot-daily-tokens-custom",
    )) as HTMLInputElement;
    expect(customTokInput.value).toBe("1500000");
    fireEvent.change(customTokInput, { target: { value: "3000000" } });
    fireEvent.blur(customTokInput);
    await waitFor(() =>
      expect(updateStudioSpy).toHaveBeenCalledWith({
        orgSettings: { guardrails: { defaultBotDailyTokens: 3_000_000 } },
      }),
    );
    cleanup();

    const q = render(
      <StudioContext.Provider value={makeStudio()}>
        <QuotasSettingsSection
          highlightedAnchor={null}
          onNotice={vi.fn()}
          onError={vi.fn()}
          onNavigateSection={onNavigate}
        />
      </StudioContext.Provider>,
    );
    expect(q.container.querySelector("#settings-org-budget-link-section")).toBeNull();
    expect(q.container.querySelector('[data-testid="settings-org-budget-link-card"]')).toBeNull();
    fireEvent.click(screen.getByTestId("settings-goto-bot-guardrails"));
    expect(onNavigate).toHaveBeenCalledWith("templates", "settings-members-guardrails-section");
  });

  it("OrgMessageCard beautifies legacy guardrail_alert messages (zero UUID/JSON) and handles quick actions", async () => {
    const openSettings = vi.fn();
    const updateStudioSpy = vi.spyOn(api, "updateStudioSettings").mockResolvedValue({
      settings: makeStudio().studioSettings as never,
      pendingCoordinatorSwitches: [],
    });

    const legacyMsg: OrgMessage = {
      id: "omsg-legacy-guard",
      projectId: "p-1",
      threadId: "th-1",
      authorMemberId: null,
      authorUserId: null,
      authorKind: "pipeline",
      msgType: "escalation",
      subject: "护栏拦截升级 · budget_exceeded",
      bodyMd: `成员 ${DIRECTOR_MEMBER.id} 触发防失控护栏 \`budget_exceeded\`，已停止自动回合等待人工介入。\n详情: {"kind":"bot_daily_tokens","used":230801,"limit":200000,"cachedInputTokens":0}`,
      payload: {
        guardrailReason: "budget_exceeded",
        detail: {
          kind: "bot_daily_tokens",
          used: 230801,
          limit: 200000,
          cachedInputTokens: 0,
        },
      },
      replyToMessageId: null,
      workItemId: null,
      idempotencyKey: null,
      hopCount: 0,
      version: 1,
      createdAt: NOW,
    };

    expect(shouldSuppressMessageBodyForCard(legacyMsg)).toBe(true);

    render(
      <StudioContext.Provider value={makeStudio({ openSettings })}>
        <OrgMessageCard projectId="p-1" message={legacyMsg} members={[DIRECTOR_PM]} />
      </StudioContext.Provider>,
    );

    const card = screen.getByTestId("org-msg-guardrail-alert-omsg-legacy-guard");
    expect(card.textContent).toContain("项目总管");
    expect(card.textContent).toContain("23.1 万 / 20 万 Token");
    expect(card.textContent).not.toContain("2d55a1a6");
    expect(card.textContent).not.toContain('{"kind":');
    expect(card.className).not.toMatch(/border-l-/);

    fireEvent.click(screen.getByTestId("org-msg-guardrail-settings-omsg-legacy-guard"));
    expect(openSettings).toHaveBeenCalledWith("templates", "settings-members-guardrails-section");

    fireEvent.click(screen.getByTestId("org-msg-guardrail-unlimited-omsg-legacy-guard"));
    await waitFor(() =>
      expect(updateStudioSpy).toHaveBeenCalledWith({
        orgSettings: { guardrails: { defaultBotDailyTokens: 0 } },
      }),
    );
    expect(await screen.findByText("已设为不限制")).toBeInTheDocument();
  });

  it("SupervisorBriefCard filters stale hollow open missions and supports hideMissionSummary to avoid duplicate display", () => {
    const staleOpenMission: SupervisorMission = {
      id: "mis-stale-hello",
      projectId: "p-1",
      originThreadId: "th-1",
      originMessageId: "m-1",
      ownerMemberId: DIRECTOR_MEMBER.id,
      requestedByUserId: "u-1",
      title: "你好",
      originalRequestText: "你好",
      status: "open",
      delegationMode: "smart",
      summaryCadence: "batch_closure",
      tokenEconomyMode: "balanced",
      totalCoordTokens: 3900,
      totalWorkerTokens: 0,
      totalCachedTokens: 0,
      totalCostUsd: 0,
      summaryMessageId: null,
      completedAt: null,
      createdAt: NOW - 20 * 60_000,
      updatedAt: NOW - 15 * 60_000,
    } as unknown as SupervisorMission;

    const freshOpenMission: SupervisorMission = {
      ...staleOpenMission,
      id: "mis-fresh-hello",
      updatedAt: NOW - 60_000,
    };

    expect(selectPrimaryBriefMission([staleOpenMission], NOW)).toBeNull();
    expect(selectPrimaryBriefMission([freshOpenMission], NOW)?.id).toBe("mis-fresh-hello");

    const { container } = render(
      <SupervisorBriefCard
        projectId="p-1"
        directorMember={DIRECTOR_PM}
        initialDigest={null}
        needsYouItems={[]}
        missions={[freshOpenMission]}
        hideMissionSummary
      />,
    );
    expect(container.innerHTML).toBe("");
  });
});
