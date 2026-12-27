import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@gamestudio/protocol";
import { NodesAndGovernanceView } from "../src/components/NodesAndGovernanceView";
import { api, ApiError } from "../src/lib/api";

const mockRefreshAll = vi.fn(async () => undefined);
const mockRefreshNodesAndLocks = vi.fn(async () => undefined);
const mockRefreshCatalog = vi.fn(async () => undefined);
const mockSetGovernanceSection = vi.fn();

const SAMPLE_PROJECTS: Project[] = [
  {
    id: "proj-td-remnant",
    slug: "tower-defense-2",
    name: "tower-defense",
    description: "测试残留项目",
    engineType: "custom",
    priority: 50,
    status: "active",
    defaultWorkspaceMode: "shared_locked",
    baseBranch: "main",
    gitRemote: "origin",
    artifactRetentionDays: 30,
    settings: {},
    createdAt: 1_765_000_000_000,
    updatedAt: 1_765_000_000_000,
  },
  {
    id: "proj-gamestudio",
    slug: "gamestudio",
    name: "GameStudio",
    description: "主项目",
    engineType: "web",
    priority: 80,
    status: "active",
    defaultWorkspaceMode: "shared_locked",
    baseBranch: "main",
    gitRemote: "origin",
    artifactRetentionDays: 30,
    settings: {},
    createdAt: 1_765_000_000_000,
    updatedAt: 1_765_000_000_000,
  },
];

vi.mock("../src/lib/store", () => ({
  useOptionalStudio: () => null,
  useStudio: () => ({
    governanceSection: "projects",
    setGovernanceSection: mockSetGovernanceSection,
    runners: [],
    locks: [],
    runnerTokens: [],
    projects: SAMPLE_PROJECTS,
    skills: [],
    roles: [],
    members: [],
    refreshNodesAndLocks: mockRefreshNodesAndLocks,
    refreshAll: mockRefreshAll,
    refreshCatalog: mockRefreshCatalog,
  }),
}));

afterEach(() => {
  vi.restoreAllMocks();
  mockRefreshAll.mockClear();
});

describe("NodesAndGovernanceView safe project removal", () => {
  it("requires two-step inline confirmation before calling api.deleteProject, supports cancel, refreshes on confirm, and surfaces 409 errors", async () => {
    const deleteSpy = vi
      .spyOn(api, "deleteProject")
      .mockResolvedValueOnce({
        deleted: true,
        project: SAMPLE_PROJECTS[0]!,
        backupPath: "/data/backups/deleted-projects/tower-defense-2.json",
      })
      .mockRejectedValueOnce(
        new ApiError(
          409,
          "PROJECT_HAS_ACTIVE_WORK",
          "Project 'GameStudio' has active scheduling tickets",
        ),
      );

    const user = userEvent.setup();
    render(<NodesAndGovernanceView />);

    await user.click(await screen.findByTestId("project-more-tower-defense-2"));
    const triggerBtn = await screen.findByTestId("project-delete-trigger-tower-defense-2");
    await user.click(triggerBtn);

    // Inline confirmation must appear without calling API yet
    expect(deleteSpy).not.toHaveBeenCalled();
    expect(
      screen.getByText(/仅移除工作台登记并自动备份，不删本地文件/),
    ).toBeInTheDocument();

    // Cancel closes confirmation without deleting
    await user.click(screen.getByRole("button", { name: "取消" }));
    expect(deleteSpy).not.toHaveBeenCalled();
    expect(
      screen.queryByTestId("project-delete-confirm-tower-defense-2"),
    ).not.toBeInTheDocument();

    // Re-open and confirm removal
    await user.click(screen.getByTestId("project-more-tower-defense-2"));
    await user.click(await screen.findByTestId("project-delete-trigger-tower-defense-2"));
    await user.click(screen.getByTestId("project-delete-confirm-tower-defense-2"));

    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledTimes(1);
      expect(deleteSpy).toHaveBeenCalledWith("proj-td-remnant");
      expect(mockRefreshAll).toHaveBeenCalledTimes(1);
    });
    expect(
      await screen.findByText(/已从工作台移除项目「tower-defense」/),
    ).toBeInTheDocument();

    // Active project rejection surfaces readable error alert
    await user.click(screen.getByTestId("project-more-gamestudio"));
    await user.click(await screen.findByTestId("project-delete-trigger-gamestudio"));
    await user.click(screen.getByTestId("project-delete-confirm-gamestudio"));

    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText(/active scheduling tickets/i)).toBeInTheDocument();
  });
});
