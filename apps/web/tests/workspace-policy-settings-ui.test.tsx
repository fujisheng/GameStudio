import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_WORKSPACE_POLICY_CONFIG,
  type Project,
  type WorkspacePolicyConfig,
} from "@gamestudio/protocol";
import { api } from "../src/lib/api";
import { SETTINGS_GROUPS, SETTINGS_SECTIONS } from "../src/lib/settings-catalog";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import { ProjectRuntimePolicySection } from "../src/components/settings/sections/ProjectRuntimePolicySection";
import { ToastProvider } from "../src/components/ui/Toast";
import { MobileWorkbenchTeamTab } from "../src/components/v3/mobile/workbench/MobileWorkbenchTeamTab";
import { selectStudioOption } from "./helpers/select-helper";

const NOW = 1_767_000_000_000;

const PROJECT: Project = {
  id: "proj-ws",
  name: "工作区测试项目",
  slug: "ws-proj",
  description: "",
  engineType: "unity",
  priority: 80,
  status: "active",
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: NOW,
  updatedAt: NOW,
};

function makeRuntimeConfig(workspacePolicy?: WorkspacePolicyConfig) {
  return {
    projectId: PROJECT.id,
    tokenEconomyMode: "balanced" as const,
    delegationMode: "smart" as const,
    autoGroupMode: "allow_project_auto" as const,
    summaryCadence: "batch_closure" as const,
    workspacePolicy: workspacePolicy ?? DEFAULT_WORKSPACE_POLICY_CONFIG,
    overrides: {
      projectId: PROJECT.id,
      tokenEconomyMode: null,
      delegationMode: null,
      autoGroupMode: null,
      summaryCadence: null,
      workspacePolicy: workspacePolicy ?? null,
      updatedAt: NOW,
    },
    policy: {} as never,
    updatedAt: NOW,
  };
}

function makeStudioMock(): StudioContextValue {
  return {
    authStatus: "authenticated",
    user: {
      id: "u-owner",
      username: "producer",
      displayName: "林川",
      role: "admin",
      permissions: [],
      allProjects: true,
      projectAccess: [],
      isActive: true,
      mustChangePassword: false,
      createdAt: NOW,
      updatedAt: NOW,
    },
    producerMemberId: "m-owner",
    currentMemberId: "m-owner",
    can: () => true,
    projects: [PROJECT],
    selectedProjectId: PROJECT.id,
    members: [],
    skills: [],
  } as unknown as StudioContextValue;
}

describe("Wave 2C — Workspace Policy Settings UI (Desktop + Mobile)", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("keeps R7 settings catalog strictly at 3 groups and 12 items", () => {
    expect(SETTINGS_GROUPS).toHaveLength(3);
    expect(SETTINGS_SECTIONS).toHaveLength(12);
  });

  it("renders all 5 workspace policy controls with StudioSelect/SettingsSwitch (zero native <select>) and persists patches", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "getProjectRuntimeConfig").mockResolvedValue({
      runtimeConfig: makeRuntimeConfig(),
    });
    const updateSpy = vi
      .spyOn(api, "updateProjectRuntimeConfig")
      .mockImplementation(async (_projectId, patch) => ({
        runtimeConfig: makeRuntimeConfig(patch.workspacePolicy ?? DEFAULT_WORKSPACE_POLICY_CONFIG),
      }));

    const { container } = render(
      <StudioContext.Provider value={makeStudioMock()}>
        <ProjectRuntimePolicySection projectId={PROJECT.id} />
      </StudioContext.Provider>,
    );

    await screen.findByTestId("settings-workspace-strategy-section");
    expect(container.querySelectorAll("select")).toHaveLength(0);
    expect(screen.getByTestId("settings-ws-default-mode")).toBeInTheDocument();
    expect(screen.getByTestId("settings-ws-readonly-mode")).toBeInTheDocument();
    expect(screen.getByTestId("settings-ws-auto-expand")).toBeInTheDocument();
    expect(screen.getByTestId("settings-ws-lfs-mode")).toBeInTheDocument();
    expect(screen.getByTestId("settings-ws-always-include-preset")).toBeInTheDocument();

    await selectStudioOption(user, screen.getByTestId("settings-ws-default-mode"), "sparse_worktree");
    await waitFor(() =>
      expect(updateSpy).toHaveBeenCalledWith(
        PROJECT.id,
        expect.objectContaining({
          workspacePolicy: expect.objectContaining({ defaultMode: "sparse_worktree" }),
        }),
      ),
    );

    await selectStudioOption(user, screen.getByTestId("settings-ws-readonly-mode"), "full_worktree");
    await waitFor(() =>
      expect(updateSpy).toHaveBeenCalledWith(
        PROJECT.id,
        expect.objectContaining({
          workspacePolicy: expect.objectContaining({ readonlyMode: "full_worktree" }),
        }),
      ),
    );

    fireEvent.click(screen.getByTestId("settings-ws-auto-expand"));
    await waitFor(() =>
      expect(updateSpy).toHaveBeenCalledWith(
        PROJECT.id,
        expect.objectContaining({
          workspacePolicy: expect.objectContaining({ autoExpand: false }),
        }),
      ),
    );

    await selectStudioOption(user, screen.getByTestId("settings-ws-lfs-mode"), "on_demand");
    await waitFor(() =>
      expect(updateSpy).toHaveBeenCalledWith(
        PROJECT.id,
        expect.objectContaining({
          workspacePolicy: expect.objectContaining({
            gitLfs: expect.objectContaining({ mode: "on_demand" }),
          }),
        }),
      ),
    );

    await selectStudioOption(user, screen.getByTestId("settings-ws-always-include-preset"), "custom");
    const editor = await screen.findByTestId("settings-ws-always-include-editor");
    fireEvent.change(editor, { target: { value: "Assets/Scripts\ndocs\n" } });
    fireEvent.click(screen.getByTestId("settings-ws-always-include-save"));
    await waitFor(() =>
      expect(updateSpy).toHaveBeenCalledWith(
        PROJECT.id,
        expect.objectContaining({
          workspacePolicy: expect.objectContaining({
            alwaysIncludePreset: "custom",
            alwaysInclude: ["Assets/Scripts", "docs"],
          }),
        }),
      ),
    );
  });

  it("shows workspace policy summary in MobileWorkbenchTeamTab with >=44px advanced toggle", async () => {
    vi.spyOn(api, "listProjectOrgMembers").mockResolvedValue({
      members: [],
      orgSettings: { orgMode: "team", autoCreateItemForL1Tickets: false },
      effectivePermissions: {} as never,
    });
    vi.spyOn(api, "getProjectRuntimeConfig").mockResolvedValue({
      runtimeConfig: makeRuntimeConfig(),
    });
    vi.spyOn(api, "getProjectOrgCosts").mockResolvedValue({
      projectId: PROJECT.id,
      windowDays: 1,
      coordinationCostUsd: 0,
      coordinationTurns: 0,
      coordinationTokens: 0,
      executionCostUsd: 0,
      executionTokens: 0,
      totalCostUsd: 0,
      totalTokens: 0,
      byMember: [],
    } as never);

    render(
      <StudioContext.Provider value={makeStudioMock()}>
        <ToastProvider>
          <MobileWorkbenchTeamTab project={PROJECT} onOpenSupervisorChat={vi.fn()} />
        </ToastProvider>
      </StudioContext.Provider>,
    );

    const summary = await screen.findByTestId("mobile-team-workspace-policy-summary");
    expect(summary).toHaveTextContent("工作区：自适应 · 跳过 LFS");
    const toggle = screen.getByTestId("mobile-team-advanced-policy-toggle");
    expect(toggle.className).toContain("min-h-[44px]");
    fireEvent.click(toggle);
    expect(await screen.findByTestId("settings-workspace-strategy-section")).toBeInTheDocument();
  });
});
