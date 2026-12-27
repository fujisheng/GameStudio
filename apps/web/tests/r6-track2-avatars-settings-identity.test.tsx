import fs from "node:fs";
import path from "node:path";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  USER_AVATAR_MAX_BYTES,
  type BotProfile,
  type Member,
  type OrgProjectPermissionsMap,
  type ProjectOrgMember,
  type User,
} from "@gamestudio/protocol";
import {
  STUDIO_AVATAR_PRESETS,
  STUDIO_AVATAR_ROLES,
  V3_AVATAR_PRESETS,
  V3_BOT_AVATAR_PRESETS,
  V3_HUMAN_AVATAR_PRESETS,
  getV3AvatarPreset,
  resolveAvatarAssetPath,
  resolveAvatarPresetUrl,
} from "../src/lib/v3/avatar-presets";
import {
  resolveCurrentUserIdentity,
  useCurrentUserIdentity,
} from "../src/lib/user-identity";
import { AvatarPickerModal } from "../src/components/v3/avatar/AvatarPickerModal";
import { MemberAvatar } from "../src/components/MemberAvatar";
import { ChatMemberAvatar } from "../src/components/v3/comm/ChatMemberAvatar";
import { MemberProfileRightDockPane } from "../src/components/right-dock/MemberProfileRightDockPane";
import { ProjectTeamPanel } from "../src/components/team/ProjectTeamPanel";
import { StudioSettingsView } from "../src/components/StudioSettingsView";
import { RightDockActionsContext, type RightDockPaneRenderContext, type MemberProfilePanePayload } from "../src/lib/right-dock";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import { api } from "../src/lib/api";

const WEB_ROOT = path.resolve(__dirname, "..");
const NOW = 1_766_500_000_000;

const FULL_PERMS: OrgProjectPermissionsMap = {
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

function makeBotMember(): ProjectOrgMember {
  return {
    id: "pm-bot-1",
    projectId: "p-star",
    memberId: "m-bot-1",
    kind: "bot",
    slug: "eng-bot",
    displayName: "引擎小猫",
    userId: null,
    orgRole: "member",
    title: "程序工程师",
    reportsToMemberId: null,
    permissions: FULL_PERMS,
    notifyPrefs: {},
    avatar: { presetId: "b04" },
    sourceTemplateId: null,
    sourceTemplateVersion: null,
    templateSnapshot: {},
    overrides: {},
    enabled: true,
    isActive: true,
    joinedAt: NOW,
  };
}

function makeBotEntity(): Member {
  return {
    id: "m-bot-1",
    kind: "bot",
    slug: "eng-bot",
    displayName: "引擎小猫",
    roleProfileId: "role-client-dev",
    userId: null,
    preferredRunnerId: null,
    agentOverride: {},
    avatar: { presetId: "b04" },
    sourceTemplateId: null,
    sourceTemplateVersion: null,
    isActive: true,
  };
}

function makeBotProfile(): BotProfile {
  return {
    memberId: "m-bot-1",
    behaviorProfile: "specialist",
    charterMd: "负责核心玩法与渲染优化",
    neverRules: ["不要跳过单测"],
    readScope: { tier: "R2", allowedDocGlobs: [] },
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
    profileVersion: 1,
    isPaused: false,
    pausedReason: null,
    createdByMemberId: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: "u-owner",
    username: "owner",
    displayName: "林策",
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
    avatarId: "h01",
    avatarTone: "slate",
    avatarUrl: null,
    createdAt: NOW,
    ...overrides,
  };
}

function makeStudioContext(user: User, setUser: (u: User) => void): StudioContextValue {
  return {
    authStatus: "authenticated",
    user,
    setUser,
    currentMemberId: "m-owner",
    projects: [],
    selectedProjectId: "all",
    projectViewMode: "overview",
    activeTab: "settings",
    settingsSection: "account",
    setSettingsSection: vi.fn(),
    settingsAnchorId: null,
    clearSettingsAnchorId: vi.fn(),
    openSettings: vi.fn(),
    can: () => true,
    loadingData: false,
    refreshAll: vi.fn().mockResolvedValue(undefined),
    logout: vi.fn().mockResolvedValue(undefined),
    theme: "dark",
    setTheme: vi.fn(),
    toggleTheme: vi.fn(),
    runtimeStatus: { providers: [], runners: [] },
    studioSettings: {
      modelPool: { entries: [] },
      dispatchSchemaVersion: 2,
    },
    applyStudioSettingsIfChanged: vi.fn(),
    subscriptionUsage: null,
    subscriptionUsageLoading: false,
    subscriptionUsageError: null,
    refreshSubscriptionUsage: vi.fn().mockResolvedValue(undefined),
    refreshLanDiscoveryStatus: vi.fn().mockResolvedValue(undefined),
    refreshOrgFeatureFlags: vi.fn().mockResolvedValue(undefined),
    refreshStudioPlugins: vi.fn().mockResolvedValue(undefined),
    wsStatus: "connected",
    dispatchOverview: { projects: [], pendingDecisions: [], pendingEvolutions: [] },
    inbox: { blockers: [], gates: [] },
    globalBoardVersion: 0,
    orgMembersVersionByProject: {},
    bumpOrgMembersVersion: vi.fn(),
    workItemsVersionByProject: {},
    orgInboxVersion: 0,
    members: [],
    setActiveTab: vi.fn(),
  } as unknown as StudioContextValue;
}

describe("R6 Track 2: 36 Style A avatars, bot explicit avatar settings, and user identity", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("registers all 36 Style A WebP occupational avatars (9 roles x 4) as unified human/bot assets", () => {
    expect(STUDIO_AVATAR_PRESETS).toHaveLength(36);
    expect(V3_AVATAR_PRESETS).toHaveLength(36);
    expect(V3_BOT_AVATAR_PRESETS).toHaveLength(36);
    expect(V3_HUMAN_AVATAR_PRESETS).toHaveLength(36);
    expect(STUDIO_AVATAR_ROLES).toHaveLength(9);

    expect(new Set(STUDIO_AVATAR_PRESETS.map((p) => p.id)).size).toBe(36);
    expect(new Set(STUDIO_AVATAR_PRESETS.map((p) => p.file)).size).toBe(36);
    expect(new Set(STUDIO_AVATAR_PRESETS.map((p) => p.label)).size).toBe(36);

    for (const role of STUDIO_AVATAR_ROLES) {
      const items = STUDIO_AVATAR_PRESETS.filter((p) => p.roleKey === role.key);
      expect(items, `role ${role.key} must have 4 avatars`).toHaveLength(4);
    }

    const avatarDir = path.join(WEB_ROOT, "public/avatars/studio-a");
    for (const preset of STUDIO_AVATAR_PRESETS) {
      const absPath = path.join(avatarDir, preset.file);
      expect(fs.existsSync(absPath), `missing ${preset.file}`).toBe(true);
      expect(resolveAvatarAssetPath(preset.file)).toContain(`/avatars/studio-a/${preset.file}`);
    }
  });

  it("maps all 24 v3 IDs, 16 legacy IDs, and unknown IDs deterministically to valid Style A URLs", () => {
    const validIds = new Set(STUDIO_AVATAR_PRESETS.map((p) => p.id));
    for (let i = 1; i <= 12; i += 1) {
      const p = String(i).padStart(2, "0");
      const h = getV3AvatarPreset(`h${p}`, "human");
      const b = getV3AvatarPreset(`b${p}`, "bot");
      expect(validIds.has(h.id)).toBe(true);
      expect(validIds.has(b.id)).toBe(true);
      expect(resolveAvatarPresetUrl(`h${p}`, "human")).toContain(`/avatars/studio-a/${h.file}`);
      expect(resolveAvatarPresetUrl(`b${p}`, "bot")).toContain(`/avatars/studio-a/${b.file}`);
    }
    for (let i = 1; i <= 8; i += 1) {
      expect(resolveAvatarPresetUrl(`preset-${i}`, "human")).toMatch(/avatars\/studio-a\/.+\.webp$/);
      expect(resolveAvatarPresetUrl(`bot-${i}`, "bot")).toMatch(/avatars\/studio-a\/.+\.webp$/);
    }
    expect(resolveAvatarPresetUrl("non-existent-id", "human")).toMatch(/avatars\/studio-a\/.+\.webp$/);
    expect(resolveAvatarPresetUrl(null, "bot")).toMatch(/avatars\/studio-a\/.+\.webp$/);
  });

  it("renders unified 36-avatar picker with 9 role filters, zero human/bot split, upload validation, and reset", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onUpload = vi.fn();
    const onReset = vi.fn();

    render(
      <AvatarPickerModal
        open={true}
        subjectKind="human"
        restrictToSubjectKind={true}
        value={{ presetId: "h01" }}
        onChange={onChange}
        onUpload={onUpload}
        onReset={onReset}
        onClose={vi.fn()}
      />,
    );

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByTestId("avatar-grid-bot")).toBeNull();
    expect(within(dialog).queryByTestId("avatar-grid-human")).toBeNull();

    const unifiedGrid = within(dialog).getByTestId("avatar-grid-unified");
    expect(unifiedGrid.querySelectorAll("button")).toHaveLength(36);

    // Filter to engineer role -> 4 items, back to all -> 36 items
    await user.click(within(dialog).getByTestId("avatar-role-filter-engineer"));
    expect(unifiedGrid.querySelectorAll("button")).toHaveLength(4);
    await user.click(within(dialog).getByTestId("avatar-role-filter-all"));
    expect(unifiedGrid.querySelectorAll("button")).toHaveLength(36);

    // Select a bot-themed occupational avatar for human user (no restriction!)
    await user.click(within(dialog).getByTestId("avatar-modal-preset-studio-a-engineer-1-robocat-code"));
    await user.click(within(dialog).getByTestId("avatar-modal-apply-button"));
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ presetId: "studio-a-engineer-1-robocat-code" }),
    );

    // Upload validation (>2MB rejected, valid png accepted)
    const input = within(dialog).getByTestId("avatar-modal-upload-input") as HTMLInputElement;
    const tooBig = new File([new Uint8Array(USER_AVATAR_MAX_BYTES + 1)], "big.png", { type: "image/png" });
    fireEvent.change(input, { target: { files: [tooBig] } });
    expect(screen.getByRole("alert")).toHaveTextContent("2MB");
    expect(onUpload).not.toHaveBeenCalled();

    const okPng = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "ok.png", { type: "image/png" });
    fireEvent.change(input, { target: { files: [okPng] } });
    expect(onUpload).toHaveBeenCalledWith(okPng);

    await user.click(within(dialog).getByTestId("avatar-modal-reset-button"));
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it("supports 36px and 38px circular avatar sizes on MemberAvatar and ChatMemberAvatar", () => {
    render(
      <>
        <MemberAvatar kind="bot" avatarId="b04" size={36} displayName="代码猫" testId="ma-36" />
        <MemberAvatar kind="human" avatarId="h01" size={38} displayName="水獭" testId="ma-38" />
        <MemberAvatar kind="bot" avatarId="b01" size="chat" displayName="柴犬" testId="ma-chat" />
        <MemberAvatar kind="bot" avatarId="b02" size="chat-lg" displayName="小熊猫" testId="ma-chat-lg" />
        <ChatMemberAvatar kind="bot" avatarId="b04" isBot={true} size={36} botBadgeTestId="cma-36-badge" />
        <ChatMemberAvatar kind="human" avatarId="h01" isBot={false} size={38} />
      </>,
    );

    const ma36 = screen.getByTestId("ma-36");
    expect(ma36).toHaveAttribute("data-avatar-shape", "circle");
    expect(ma36.className).toContain("rounded-full");
    expect(ma36.className).toContain("h-[36px]");
    expect(ma36.className).toContain("w-[36px]");

    const ma38 = screen.getByTestId("ma-38");
    expect(ma38).toHaveAttribute("data-avatar-shape", "circle");
    expect(ma38.className).toContain("h-[38px]");
    expect(ma38.className).toContain("w-[38px]");

    expect(screen.getByTestId("ma-chat").className).toContain("h-[36px]");
    expect(screen.getByTestId("ma-chat-lg").className).toContain("h-[38px]");
    expect(screen.getByTestId("cma-36-badge")).toBeInTheDocument();
  });

  it("does NOT open avatar picker on clicking header avatar in MemberProfileRightDockPane, and opens via explicit section button", async () => {
    const bot = makeBotMember();
    vi.spyOn(api, "getMemberProfile").mockResolvedValue({
      member: makeBotEntity(),
      projectMember: bot,
      profile: makeBotProfile(),
      isDirector: false,
      latestRevision: null,
    });
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: [bot],
      orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
      effectivePermissions: FULL_PERMS,
    });
    vi.spyOn(api, "listMemberProfileRevisions").mockResolvedValue({ revisions: [] });
    vi.spyOn(api, "listMemberBotTurns").mockResolvedValue({ turns: [] });
    vi.spyOn(api, "listMemberMemoryAudit").mockResolvedValue({ entries: [] });
    vi.spyOn(api, "listWorkItems").mockResolvedValue({ items: [] });
    const updateSpy = vi.spyOn(api, "updateProjectOrgMember").mockResolvedValue({ member: bot });

    const ctx: RightDockPaneRenderContext<MemberProfilePanePayload> = {
      tab: {
        id: "t-bot",
        kind: "member_profile",
        singletonKey: "mprof:p-star:m-bot-1",
        payload: { projectId: "p-star", memberId: "m-bot-1" },
        openedAt: NOW,
      },
      payload: { projectId: "p-star", memberId: "m-bot-1" },
      active: true,
      wide: false,
      isMobileViewport: false,
      openPane: () => "t-bot",
      updateTab: vi.fn(),
      closeTab: vi.fn(),
      closeDock: vi.fn(),
      toggleWide: vi.fn(),
    };

    render(<MemberProfileRightDockPane {...ctx} />);
    const headerAvatar = await screen.findByTestId("profile-header-avatar");
    expect(screen.queryByTestId("profile-avatar-toggle-btn")).toBeNull();

    // Clicking the avatar itself must NOT open the picker
    fireEvent.click(headerAvatar);
    const imgOrSpan = headerAvatar.querySelector("[data-avatar-kind]");
    if (imgOrSpan) fireEvent.click(imgOrSpan);
    expect(screen.queryByTestId("avatar-picker-modal")).toBeNull();

    // All consolidated bot setting tabs are present
    expect(screen.getByTestId("profile-tab-profile")).toBeInTheDocument();
    expect(screen.getByTestId("profile-tab-config")).toBeInTheDocument();
    expect(screen.getByTestId("profile-tab-memory")).toBeInTheDocument();
    expect(screen.getByTestId("profile-tab-turns")).toBeInTheDocument();
    expect(screen.getByTestId("profile-tab-revisions")).toBeInTheDocument();

    // Explicit avatar settings section opens picker & saves Style A preset
    const avatarSection = screen.getByTestId("profile-avatar-settings-section");
    expect(avatarSection).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("profile-avatar-settings-btn"));
    const modal = await screen.findByTestId("avatar-picker-modal");
    fireEvent.click(within(modal).getByTestId("avatar-modal-preset-studio-a-qa-1-beagle-magnifier"));
    fireEvent.click(within(modal).getByTestId("avatar-modal-apply-button"));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith(
        "p-star",
        "m-bot-1",
        expect.objectContaining({
          avatar: expect.objectContaining({
            presetId: "studio-a-qa-1-beagle-magnifier",
            avatarId: "studio-a-qa-1-beagle-magnifier",
          }),
        }),
      );
    });
  });

  it("consolidates bot dropdown menu in ProjectTeamPanel to a single unified 设置 entry", async () => {
    const bot = makeBotMember();
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: [bot],
      orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
      effectivePermissions: FULL_PERMS,
    });
    vi.spyOn(api, "listOrgMemberProposals").mockResolvedValue({ proposals: [] });
    const openRightDockPane = vi.fn();

    function TeamHarness() {
      const [u, setU] = useState(makeUser());
      return (
        <StudioContext.Provider value={makeStudioContext(u, setU)}>
          <RightDockActionsContext.Provider
            value={{
              openRightDockPane,
              activateRightDockTab: vi.fn(),
              closeRightDockTab: vi.fn(),
              closeRightDock: vi.fn(),
              canHandleExternalLink: () => false,
              openExternalLink: vi.fn(),
            }}
          >
            <ProjectTeamPanel projectId="p-star" />
          </RightDockActionsContext.Provider>
        </StudioContext.Provider>
      );
    }

    render(<TeamHarness />);
    fireEvent.click(await screen.findByTestId("member-card-more-m-bot-1"));
    const menu = await screen.findByTestId("member-card-menu-m-bot-1");
    expect(within(menu).queryByText(/更换头像/)).toBeNull();
    expect(within(menu).queryByText(/偏好模型/)).toBeNull();
    expect(within(menu).queryByText(/权限与预算/)).toBeNull();

    fireEvent.click(within(menu).getByTestId("member-card-settings-m-bot-1"));
    expect(openRightDockPane).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "member_profile",
        payload: expect.objectContaining({ projectId: "p-star", memberId: "m-bot-1", initialTab: "profile" }),
      }),
    );
  });

  it("resolves unified user identity without forcing displayName to 制作人 and persists edits from StudioSettingsView", async () => {
    const emptyIdentity = resolveCurrentUserIdentity(null);
    expect(emptyIdentity.displayName).toBe("创作者");
    expect(emptyIdentity.displayName).not.toBe("制作人");
    expect(emptyIdentity.roleTitle).toBe("制作人");
    expect(emptyIdentity.avatar.url).toMatch(/avatars\/studio-a\/.+\.webp$/);

    const user = userEvent.setup();
    const updateMeSpy = vi.spyOn(api, "updateMe").mockImplementation(async (patch) => {
      return {
        user: makeUser({
          displayName: patch.displayName ?? "林策",
          roleTitle: patch.roleTitle !== undefined ? patch.roleTitle : null,
          avatarId: (patch.avatarId ?? "studio-a-producer-1-otter-headset") as User["avatarId"],
        }),
        producerMemberId: "m-owner",
      };
    });

    function IdentityProbe() {
      const id = useCurrentUserIdentity();
      return (
        <div data-testid="identity-probe">
          <span data-testid="probe-name">{id.displayName}</span>
          <span data-testid="probe-title">{id.roleTitle}</span>
          <span data-testid="probe-avatar">{id.avatar.presetId}</span>
        </div>
      );
    }

    function SettingsHarness() {
      const [u, setU] = useState(makeUser({ displayName: "林策", roleTitle: "制作人" }));
      return (
        <StudioContext.Provider value={makeStudioContext(u, setU)}>
          <IdentityProbe />
          <StudioSettingsView />
        </StudioContext.Provider>
      );
    }

    render(<SettingsHarness />);

    const nameInput = await screen.findByTestId("settings-profile-display-name-input");
    const titleInput = screen.getByTestId("settings-profile-role-title-input");
    await user.clear(nameInput);
    await user.type(nameInput, "叶导演");
    await user.clear(titleInput);
    await user.type(titleInput, "主策划");
    await user.click(screen.getByTestId("settings-profile-save-btn"));

    await waitFor(() => {
      expect(updateMeSpy).toHaveBeenCalledWith(
        expect.objectContaining({ displayName: "叶导演", roleTitle: "主策划" }),
      );
    });
    expect(screen.getByTestId("probe-name")).toHaveTextContent("叶导演");
    expect(screen.getByTestId("probe-title")).toHaveTextContent("主策划");
    expect(screen.getByTestId("settings-account-display-name")).toHaveTextContent("叶导演");
    expect(screen.getByTestId("settings-account-role-title")).toHaveTextContent("主策划");
  });
});
