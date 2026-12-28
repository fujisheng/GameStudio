import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ExternalChannelBinding,
  OrgBridgeTokenSummary,
  OrgGraphResponse,
  OrgMemberAutomation,
  ProjectOrgMember,
  StudioDirectoryMember,
} from "@gamestudio/protocol";

const openRightDockPaneMock = vi.fn();

const mockStudioState = {
  orgMembersVersionByProject: { "p-1": 0 },
  orgMessagesVersionByProject: { "p-1": 0 },
  orgTurnsVersionByProject: { "p-1": 0 },
};

vi.mock("../src/lib/store", () => ({
  useStudio: () => mockStudioState,
  useOptionalStudio: () => mockStudioState,
}));

vi.mock("../src/lib/right-dock", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/right-dock")>();
  return {
    ...actual,
    useOptionalRightDockActions: () => ({
      openRightDockPane: openRightDockPaneMock,
    }),
  };
});

import { api } from "../src/lib/api";
import { OrgAutomationsPanel } from "../src/components/team/OrgAutomationsPanel";
import { OrgExternalChannelsPanel } from "../src/components/team/OrgExternalChannelsPanel";
import { OrgGraphPanel } from "../src/components/team/OrgGraphPanel";
import { ProjectTeamPanel } from "../src/components/team/ProjectTeamPanel";
import { StudioMembersPanel } from "../src/components/team/StudioMembersPanel";

const NOW = Date.UTC(2026, 11, 23, 10, 0, 0);

const SAMPLE_STUDIO_MEMBER: StudioDirectoryMember = {
  memberId: "sbot-qa-1",
  kind: "bot",
  slug: "shared-qa",
  displayName: "Shared QA Lead",
  userId: null,
  avatar: {},
  studioShared: true,
  studioMemberNote: "Persona shared across projects",
  isActive: true,
  personaSummary: {
    behaviorProfile: "reviewer",
    charterExcerpt: "Verify strictly with evidence.",
    neverRulesCount: 1,
    sharedPreferencesCount: 2,
  },
  bindings: [
    {
      projectId: "p-1",
      projectName: "Alpha",
      projectSlug: "alpha",
      orgRole: "lead",
      title: "QA Lead",
      reportsToMemberId: null,
      permissions: { message: true, edit_items: true },
      budgetOverride: {},
      readScopeOverride: {},
      enabled: true,
      joinedAt: NOW,
    },
  ],
  createdAt: NOW,
  updatedAt: NOW,
};

const SAMPLE_PROJECT_MEMBER: ProjectOrgMember = {
  id: "pm-1",
  projectId: "p-1",
  memberId: "bot-dir",
  kind: "bot",
  slug: "director",
  displayName: "项目总管",
  userId: null,
  orgRole: "director",
  title: "总管",
  reportsToMemberId: null,
  permissions: {
    message: true,
    edit_items: true,
    claim: true,
    plan_schedule: true,
    manage_timeline: true,
    assign: true,
    dispatch: true,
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
  notifyPrefs: {},
  avatar: {},
  sourceTemplateId: null,
  sourceTemplateVersion: null,
  templateSnapshot: {},
  overrides: {},
  enabled: true,
  isActive: true,
  joinedAt: NOW,
  studioShared: false,
  budgetOverride: {},
  readScopeOverride: {},
};

const SAMPLE_AUTOMATION: OrgMemberAutomation = {
  id: "auto-1",
  projectId: "p-1",
  memberId: "bot-dir",
  name: "PR Merge Watcher",
  description: "",
  triggerKind: "watch_merge",
  triggerConfig: { watchMergeMaxFixAttempts: 2 },
  precheck: { skipIfMemberPaused: true },
  actionKind: "wake_member",
  actionConfig: {},
  enabled: true,
  status: "active",
  dueAt: null,
  nextRunAt: NOW + 60_000,
  lastRunAt: null,
  lastStatus: null,
  lastError: null,
  attempts: 1,
  maxAttempts: 10,
  cooldownSeconds: 60,
  maxRunsPerHour: 12,
  maxRunsPerDay: 48,
  createdByMemberId: null,
  createdByUserId: null,
  version: 1,
  createdAt: NOW,
  updatedAt: NOW,
};

const SAMPLE_CHANNEL: ExternalChannelBinding = {
  id: "chb-1",
  projectId: "p-1",
  memberId: null,
  name: "Ops Webhook",
  channelKind: "generic_webhook",
  direction: "both",
  endpointUrl: "https://example.invalid/hook",
  hasSecret: true,
  secretHint: "••••1234",
  routingConfig: {},
  enabled: true,
  status: "ready",
  lastError: null,
  lastDeliveryAt: NOW,
  createdByUserId: "u-1",
  createdAt: NOW,
  updatedAt: NOW,
};

const SAMPLE_TOKEN: OrgBridgeTokenSummary = {
  id: "btok-1",
  name: "Orca Worker",
  tokenPrefix: "gsb_abcd1234…",
  projectId: "p-1",
  actorMemberId: "m-owner",
  actorUserId: "u-1",
  scopes: ["org:read", "org:bridge"],
  externalPeerId: null,
  enabled: true,
  expiresAt: null,
  lastUsedAt: null,
  createdAt: NOW,
};

const SAMPLE_GRAPH: OrgGraphResponse = {
  projectId: "p-1",
  orgMode: "team",
  multiBotEnabled: true,
  limits: {
    maxOrgDepth: 2,
    maxBots: 6,
    currentDepth: 1,
    currentBots: 1,
    dailyBudgetUsd: null,
    allowR2CodeSummary: false,
  },
  roots: ["m-owner"],
  escalationPaths: {},
  nodes: [
    {
      memberId: "m-owner",
      slug: "owner",
      displayName: "Owner",
      kind: "human",
      orgRole: "owner",
      title: "制作人",
      avatar: {},
      enabled: true,
      reportsToMemberId: null,
      depth: 0,
      childrenIds: [],
      botStatus: "human",
      pausedReason: null,
      readScopeTier: null,
      autonomy: null,
      activeWorkItemsCount: 0,
      activeTicketsCount: 0,
      todayTurns: 0,
      todayTokens: 0,
      todayCostUsd: 0,
      dailyTurnsLimit: null,
      dailyTokensLimit: null,
      dailyUsdLimit: null,
    },
  ],
  edges: [],
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Phase 3 Org UI components", () => {
  it("renders StudioMembersPanel, creates a shared member, and toggles studioShared", async () => {
    const listSpy = vi
      .spyOn(api, "listStudioMembers")
      .mockResolvedValue({ members: [SAMPLE_STUDIO_MEMBER] });
    const createSpy = vi
      .spyOn(api, "createStudioMember")
      .mockResolvedValue({ member: SAMPLE_STUDIO_MEMBER });
    const updateSpy = vi
      .spyOn(api, "updateStudioMember")
      .mockResolvedValue({ member: { ...SAMPLE_STUDIO_MEMBER, studioShared: false } });

    render(<StudioMembersPanel />);
    expect(await screen.findByText("Shared QA Lead")).toBeTruthy();
    expect(screen.getByText(/Alpha · lead/)).toBeTruthy();

    fireEvent.click(screen.getByTestId("studio-member-open-create-btn"));
    fireEvent.change(await screen.findByTestId("studio-member-name-input"), {
      target: { value: "Design Reviewer" },
    });
    fireEvent.click(screen.getByTestId("studio-member-create-btn"));
    await waitFor(() => expect(createSpy).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByTestId("studio-member-toggle-shared-sbot-qa-1"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "取消跨项目共享" }));
    await waitFor(() =>
      expect(updateSpy).toHaveBeenCalledWith("sbot-qa-1", { studioShared: false }),
    );
    expect(listSpy).toHaveBeenCalled();
  });

  it("renders OrgAutomationsPanel, creates, pauses, triggers, and displays run logs", async () => {
    vi.spyOn(api, "listProjectAutomations").mockResolvedValue({
      automations: [SAMPLE_AUTOMATION],
    });
    const createSpy = vi
      .spyOn(api, "createProjectAutomation")
      .mockResolvedValue({ automation: SAMPLE_AUTOMATION });
    const updateSpy = vi
      .spyOn(api, "updateProjectAutomation")
      .mockResolvedValue({ automation: { ...SAMPLE_AUTOMATION, enabled: false, status: "paused" } });
    const triggerSpy = vi
      .spyOn(api, "triggerProjectAutomation")
      .mockResolvedValue({ run: null });
    vi.spyOn(api, "listProjectAutomationRuns").mockResolvedValue({
      runs: [
        {
          id: "arun-1",
          automationId: "auto-1",
          projectId: "p-1",
          triggerEvent: "manual",
          idempotencyKey: "k1",
          status: "executed",
          summary: "手动触发成功",
          detail: {},
          createdAt: NOW,
        },
      ],
    });

    render(<OrgAutomationsPanel projectId="p-1" members={[SAMPLE_PROJECT_MEMBER]} />);
    expect(await screen.findByText("PR Merge Watcher")).toBeTruthy();

    fireEvent.change(screen.getByTestId("automation-name-input"), {
      target: { value: "Daily Checkback" },
    });
    fireEvent.click(screen.getByTestId("automation-create-btn"));
    await waitFor(() => expect(createSpy).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByTestId("automation-more-auto-1"));
    fireEvent.click(await screen.findByTestId("automation-toggle-auto-1"));
    await waitFor(() =>
      expect(updateSpy).toHaveBeenCalledWith("p-1", "auto-1", { enabled: false }),
    );

    fireEvent.click(screen.getByTestId("automation-trigger-auto-1"));
    await waitFor(() => expect(triggerSpy).toHaveBeenCalledWith("p-1", "auto-1"));

    fireEvent.click(screen.getByTestId("automation-more-auto-1"));
    fireEvent.click(await screen.findByTestId("automation-runs-auto-1"));
    expect(await screen.findByText(/手动触发成功/)).toBeTruthy();
  });

  it("renders OrgExternalChannelsPanel with redacted secrets, tests channel, mints and revokes bridge tokens", async () => {
    vi.spyOn(api, "listExternalChannels").mockResolvedValue({ bindings: [SAMPLE_CHANNEL] });
    vi.spyOn(api, "listOrgBridgeTokens").mockResolvedValue({ tokens: [SAMPLE_TOKEN] });
    const createChSpy = vi
      .spyOn(api, "createExternalChannel")
      .mockResolvedValue({ binding: SAMPLE_CHANNEL });
    const testSpy = vi.spyOn(api, "testExternalChannel").mockResolvedValue({
      delivery: {
        id: "del-1",
        bindingId: "chb-1",
        projectId: "p-1",
        direction: "outbound",
        eventType: "test",
        idempotencyKey: "k-test",
        status: "delivered",
        httpStatus: 200,
        errorMessage: null,
        payloadSummary: {},
        createdAt: NOW,
      },
    });
    const createTokSpy = vi.spyOn(api, "createOrgBridgeToken").mockResolvedValue({
      token: "gsb_onetime_secret_token_9999",
      summary: SAMPLE_TOKEN,
    });
    const revokeSpy = vi.spyOn(api, "revokeOrgBridgeToken").mockResolvedValue({ ok: true });

    const { container } = render(<OrgExternalChannelsPanel projectId="p-1" />);
    expect(await screen.findByText("Ops Webhook")).toBeTruthy();
    expect(screen.getByText(/••••1234/)).toBeTruthy();
    expect(container.textContent).not.toContain("whsec_");

    fireEvent.click(screen.getByTestId("channel-open-create-btn"));
    fireEvent.change(await screen.findByTestId("channel-name-input"), {
      target: { value: "Slack Alerts" },
    });
    fireEvent.click(screen.getByTestId("channel-create-btn"));
    await waitFor(() => expect(createChSpy).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByTestId("channel-test-chb-1"));
    await waitFor(() => expect(testSpy).toHaveBeenCalledWith("chb-1"));

    fireEvent.click(screen.getByTestId("bridge-token-open-create-btn"));
    fireEvent.change(await screen.findByTestId("bridge-token-name-input"), {
      target: { value: "CLI Bot" },
    });
    fireEvent.click(screen.getByTestId("bridge-token-create-btn"));
    await waitFor(() => expect(createTokSpy).toHaveBeenCalledTimes(1));
    expect(await screen.findByTestId("bridge-token-created-banner")).toBeTruthy();
    expect(screen.getByText("gsb_onetime_secret_token_9999")).toBeTruthy();

    fireEvent.click(screen.getByTestId("bridge-token-revoke-btok-1"));
    await waitFor(() => expect(revokeSpy).toHaveBeenCalledWith("btok-1"));
  });

  it("renders OrgGraphPanel maxOrgDepth selector up to 4 when canManageOrg is true", async () => {
    vi.spyOn(api, "getProjectOrgGraph").mockResolvedValue(SAMPLE_GRAPH);
    const updateSettingsSpy = vi
      .spyOn(api, "updateProjectOrgSettings")
      .mockResolvedValue({
        orgSettings: {
          orgMode: "team",
          autoCreateItemForL1Tickets: false,
          maxOrgDepth: 4,
        },
      });

    render(<OrgGraphPanel projectId="p-1" canManageOrg={true} />);
    const selectTrigger = await screen.findByTestId("org-graph-max-depth-select");
    fireEvent.click(selectTrigger);
    const opt4 = await screen.findByText("上限 4 层");
    fireEvent.click(opt4);
    await waitFor(() =>
      expect(updateSettingsSpy).toHaveBeenCalledWith("p-1", { maxOrgDepth: 4 }),
    );
  });

  it("shows studio-member attach picker and switches to automations and channels tabs in ProjectTeamPanel", async () => {
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: [SAMPLE_PROJECT_MEMBER],
      orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
      effectivePermissions: SAMPLE_PROJECT_MEMBER.permissions,
    });
    vi.spyOn(api, "listMemberTemplates").mockResolvedValue({ templates: [] });
    vi.spyOn(api, "listOrgTemplates").mockResolvedValue({ templates: [] });
    vi.spyOn(api, "listOrgMemberProposals").mockResolvedValue({ proposals: [] });
    vi.spyOn(api, "listStudioMembers").mockResolvedValue({
      members: [SAMPLE_STUDIO_MEMBER],
    });
    vi.spyOn(api, "getProjectOrgGraph").mockResolvedValue(SAMPLE_GRAPH);
    vi.spyOn(api, "listProjectAutomations").mockResolvedValue({ automations: [SAMPLE_AUTOMATION] });
    vi.spyOn(api, "listExternalChannels").mockResolvedValue({ bindings: [SAMPLE_CHANNEL] });
    vi.spyOn(api, "listOrgBridgeTokens").mockResolvedValue({ tokens: [SAMPLE_TOKEN] });

    render(<ProjectTeamPanel projectId="p-1" />);
    fireEvent.click(await screen.findByTestId("team-open-add-member-btn"));
    fireEvent.click(await screen.findByTestId("add-member-tab-reuse"));
    expect(await screen.findByTestId("team-attach-studio-member-btn")).toBeTruthy();
    fireEvent.click(screen.getByTestId("add-member-modal-close"));

    fireEvent.click(screen.getByTestId("team-tab-automations"));
    expect(await screen.findByTestId("org-automations-panel")).toBeTruthy();
    expect(await screen.findByText("PR Merge Watcher")).toBeTruthy();

    fireEvent.click(screen.getByTestId("team-tab-channels"));
    expect(await screen.findByTestId("org-external-channels-panel")).toBeTruthy();
    expect(await screen.findByText("Ops Webhook")).toBeTruthy();
  });
});
