import { describe, expect, it } from "vitest";
import {
  DEFAULT_WORKSPACE_POLICY_CONFIG,
  FileAccessModeSchema,
  FullCheckoutReasonCodeSchema,
  GENERAL_ALWAYS_INCLUDE_PRESET,
  ReadOnlySandboxLevelSchema,
  ReadonlyAnalysisTargetModeSchema,
  UNITY_ALWAYS_INCLUDE_PRESET,
  WEB_ALWAYS_INCLUDE_PRESET,
  WorkspaceLeaseSummarySchema,
  WorkspaceModeV2Schema,
  WorkspacePolicyConfigSchema,
  WorkspaceUpgradeEventSchema,
  getAlwaysIncludePathsForPreset,
  mapLegacyWorkspaceMode,
  mapWorkspaceModeV2ToLegacy,
  normalizeWorkspacePolicyConfig,
} from "../src/workspace-policy.js";

describe("workspace policy protocol contracts", () => {
  it("exports exact v2 enums", () => {
    expect(WorkspaceModeV2Schema.options).toEqual([
      "shared_readonly",
      "sparse_worktree",
      "adaptive_worktree",
      "full_worktree",
    ]);
    expect(FileAccessModeSchema.options).toEqual([
      "readonly",
      "scoped_write",
      "full_write",
    ]);
    expect(ReadonlyAnalysisTargetModeSchema.options).toEqual([
      "working_tree",
      "pinned_commit",
    ]);
    expect(ReadOnlySandboxLevelSchema.options).toEqual([
      "strict",
      "acp_permission_only",
      "unverified",
    ]);
    expect(FullCheckoutReasonCodeSchema.options).toEqual([
      "unity_editor_verification",
      "full_project_build",
      "full_integration_test",
      "broad_asset_refactor",
      "indeterminate_dependencies",
      "user_explicit",
      "provider_sandbox_fallback",
      "default_full_worktree",
    ]);
  });

  it("provides default workspace policy with fresh non-shared arrays", () => {
    expect(DEFAULT_WORKSPACE_POLICY_CONFIG.defaultMode).toBe("full_worktree");
    expect(DEFAULT_WORKSPACE_POLICY_CONFIG.setupPolicy).toBe("run");
    expect(DEFAULT_WORKSPACE_POLICY_CONFIG.setupTimeoutSec).toBe(60);
    expect(DEFAULT_WORKSPACE_POLICY_CONFIG.readonlyMode).toBe("shared_readonly");
    expect(DEFAULT_WORKSPACE_POLICY_CONFIG.readonlyTarget).toBe("working_tree");
    expect(DEFAULT_WORKSPACE_POLICY_CONFIG.autoExpand).toBe(true);
    expect(DEFAULT_WORKSPACE_POLICY_CONFIG.alwaysIncludePreset).toBe("auto");
    expect(DEFAULT_WORKSPACE_POLICY_CONFIG.gitLfs.mode).toBe("skip");
    expect(DEFAULT_WORKSPACE_POLICY_CONFIG.submodules.mode).toBe("skip");
    expect(DEFAULT_WORKSPACE_POLICY_CONFIG.resourcePolicy.minFreeDiskGb).toBe(10);
    expect(DEFAULT_WORKSPACE_POLICY_CONFIG.resourcePolicy.preferSparseCheckout).toBe(false);
    expect(
      DEFAULT_WORKSPACE_POLICY_CONFIG.resourcePolicy.workspacePrepConcurrency,
    ).toBe(1);
    expect(DEFAULT_WORKSPACE_POLICY_CONFIG.unity.autoIncludeMetaCompanions).toBe(true);

    const a = WorkspacePolicyConfigSchema.parse({});
    const b = WorkspacePolicyConfigSchema.parse({});
    a.alwaysInclude.push("Assets/UI");
    expect(b.alwaysInclude).toEqual([]);
    expect(a.gitLfs.neverAutoPullExtensions).not.toBe(b.gitLfs.neverAutoPullExtensions);
    expect(normalizeWorkspacePolicyConfig(null).defaultMode).toBe("full_worktree");
    expect(normalizeWorkspacePolicyConfig({ defaultMode: "invalid" }).defaultMode).toBe(
      "full_worktree",
    );
    expect(normalizeWorkspacePolicyConfig({ setupPolicy: "skip" }).setupPolicy).toBe("skip");
    expect(normalizeWorkspacePolicyConfig({ setupPolicy: "inherit" }).setupPolicy).toBe("inherit");
    expect(normalizeWorkspacePolicyConfig({ setupTimeoutSec: 90 }).setupTimeoutSec).toBe(90);
  });

  it("exports Unity, Web, and General always-include presets", () => {
    expect(UNITY_ALWAYS_INCLUDE_PRESET).toEqual([
      "Assets/Scripts",
      "ProjectSettings",
      "Packages",
      "docs",
    ]);
    expect(WEB_ALWAYS_INCLUDE_PRESET).toEqual([
      "src",
      "packages",
      "apps",
      "docs",
      "package.json",
    ]);
    expect(GENERAL_ALWAYS_INCLUDE_PRESET).toEqual(["docs", "src", "README.md"]);

    expect(getAlwaysIncludePathsForPreset("unity")).toEqual([
      "Assets/Scripts",
      "ProjectSettings",
      "Packages",
      "docs",
    ]);
    expect(getAlwaysIncludePathsForPreset("web")).toEqual([
      "src",
      "packages",
      "apps",
      "docs",
      "package.json",
    ]);
    expect(getAlwaysIncludePathsForPreset("general")).toEqual([
      "docs",
      "src",
      "README.md",
    ]);
    expect(getAlwaysIncludePathsForPreset("auto", "unity")).toEqual([
      ...UNITY_ALWAYS_INCLUDE_PRESET,
    ]);
    expect(getAlwaysIncludePathsForPreset("auto", "web")).toEqual([
      ...WEB_ALWAYS_INCLUDE_PRESET,
    ]);
    expect(getAlwaysIncludePathsForPreset("auto", "custom")).toEqual([
      ...GENERAL_ALWAYS_INCLUDE_PRESET,
    ]);
    expect(getAlwaysIncludePathsForPreset("custom")).toEqual([]);
  });

  it("maps legacy workspace modes bidirectionally", () => {
    expect(mapLegacyWorkspaceMode("shared_readonly")).toBe("shared_readonly");
    expect(mapLegacyWorkspaceMode("sparse_worktree")).toBe("sparse_worktree");
    expect(mapLegacyWorkspaceMode("adaptive_worktree")).toBe("adaptive_worktree");
    expect(mapLegacyWorkspaceMode("full_worktree")).toBe("full_worktree");
    expect(mapLegacyWorkspaceMode("serial_shared")).toBe("shared_readonly");
    expect(mapLegacyWorkspaceMode("shared_locked")).toBe("shared_readonly");
    expect(mapLegacyWorkspaceMode("isolated_worktree")).toBe("full_worktree");
    expect(mapLegacyWorkspaceMode("git_worktree")).toBe("full_worktree");
    expect(mapLegacyWorkspaceMode("path:/foo/bar")).toBe("full_worktree");
    expect(mapLegacyWorkspaceMode("unknown_mode")).toBeNull();
    expect(mapLegacyWorkspaceMode(null)).toBeNull();
    expect(mapLegacyWorkspaceMode(undefined)).toBeNull();

    expect(mapWorkspaceModeV2ToLegacy("shared_readonly")).toBe("serial_shared");
    expect(mapWorkspaceModeV2ToLegacy("sparse_worktree")).toBe("isolated_worktree");
    expect(mapWorkspaceModeV2ToLegacy("adaptive_worktree")).toBe("isolated_worktree");
    expect(mapWorkspaceModeV2ToLegacy("full_worktree")).toBe("isolated_worktree");
  });

  it("validates workspace lease summary and upgrade event schemas with integer timestamps", () => {
    const now = 1_760_000_000_000;
    const lease = WorkspaceLeaseSummarySchema.parse({
      workspaceId: "ws-1",
      projectId: "proj-1",
      ticketId: "tkt-1",
      mode: "sparse_worktree",
      accessMode: "scoped_write",
      rootPath: "/repo/.gamestudio/worktrees/ws-1",
      runtimeDir: "/data/worker-runtime/proj-1/tkt-1/attempt-1",
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    expect(lease.lfsMode).toBe("skip");
    expect(lease.lockMode).toBe("shared_read");
    expect(
      WorkspaceLeaseSummarySchema.safeParse({ ...lease, mode: "bad_mode" }).success,
    ).toBe(false);
    expect(
      WorkspaceLeaseSummarySchema.safeParse({ ...lease, createdAt: 12.34 }).success,
    ).toBe(false);

    const ev = WorkspaceUpgradeEventSchema.parse({
      id: "wue-1",
      projectId: "proj-1",
      ticketId: "tkt-1",
      fromWorkspaceId: "ws-ro",
      toWorkspaceId: "ws-1",
      fromMode: "shared_readonly",
      toMode: "sparse_worktree",
      triggerSource: "user_approved",
      reason: "User authorized editing UI scripts",
      diffTransferMethod: "none",
      status: "completed",
      createdAt: now,
      resolvedAt: now + 50,
    });
    expect(ev.addedPaths).toEqual([]);
    expect(
      WorkspaceUpgradeEventSchema.safeParse({ ...ev, createdAt: "2026-12-29T00:00:00Z" })
        .success,
    ).toBe(false);
  });
});
