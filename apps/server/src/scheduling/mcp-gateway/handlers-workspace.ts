import type { WorkspaceManager } from "../workspace/workspace-manager.js";
import {
  WorkspaceExpandPathsArgsSchema,
  WorkspaceGitInfoArgsSchema,
  WorkspaceListRepoTreeArgsSchema,
  WorkspaceReadRepoFileArgsSchema,
  WorkspaceRequestUpgradeArgsSchema,
  WorkspaceSearchRepoArgsSchema,
  stripNullOptionalProps,
} from "./arg-parsers.js";
import type { McpToolHandler, ScopedMcpTokenRecord } from "./types.js";

export const WORKSPACE_READONLY_TOOL_NAMES = [
  "workspace_list_repo_tree",
  "workspace_read_repo_file",
  "workspace_search_repo",
  "workspace_git_info",
] as const;

export const WORKSPACE_WRITE_TOOL_NAMES = [
  "workspace_expand_paths",
] as const;

export const WORKSPACE_UPGRADE_TOOL_NAMES = [
  "workspace_request_upgrade",
] as const;

export const WORKSPACE_TOOL_NAMES = [
  ...WORKSPACE_READONLY_TOOL_NAMES,
  ...WORKSPACE_WRITE_TOOL_NAMES,
  ...WORKSPACE_UPGRADE_TOOL_NAMES,
] as const;

export interface WorkspaceToolHandlerDeps {
  workspaceManager: WorkspaceManager;
  resolveProjectRoot?: (projectId: string) => string | null;
  onUpgradeApprovalRequired?: (input: {
    projectId: string;
    ticketId: string | null;
    upgradeEventId: string;
    fromWorkspaceId: string;
    fromMode: string;
    toMode: string;
    estimatedDeltaBytes: number;
    estimatedDeltaFiles: number;
    reason: string;
    fullCheckoutReason: string | null;
  }) => Promise<void> | void;
}

function resolveSessionLeaseAndRoot(
  deps: WorkspaceToolHandlerDeps,
  session: ScopedMcpTokenRecord,
  explicitWorkspaceId?: string,
): { workspaceId?: string; repoRoot?: string } {
  if (explicitWorkspaceId) {
    const lease = deps.workspaceManager.getLease(explicitWorkspaceId);
    if (!lease || lease.projectId !== session.projectId) {
      throw new Error(
        `Workspace lease '${explicitWorkspaceId}' not found for project '${session.projectId}'`,
      );
    }
    return { workspaceId: lease.workspaceId, repoRoot: lease.rootPath };
  }
  if (session.ticketId) {
    const activeLease = deps.workspaceManager.getActiveLeaseForTicket(
      session.ticketId,
    );
    if (activeLease && activeLease.projectId === session.projectId) {
      return { workspaceId: activeLease.workspaceId, repoRoot: activeLease.rootPath };
    }
  }
  const fallbackRoot =
    session.allowedWorkspaceRoot ??
    deps.resolveProjectRoot?.(session.projectId) ??
    undefined;
  return { repoRoot: fallbackRoot };
}

/**
 * Creates MCP handlers for the 6 decoupled workspace tools:
 * - `workspace_list_repo_tree`
 * - `workspace_read_repo_file`
 * - `workspace_search_repo`
 * - `workspace_git_info`
 * - `workspace_expand_paths`
 * - `workspace_request_upgrade`
 */
export function createWorkspaceToolHandlers(
  deps: WorkspaceToolHandlerDeps,
): Record<string, McpToolHandler> {
  return {
    workspace_list_repo_tree: async (ctx, session, rawArgs) => {
      ctx.assertProjectAllowed(session, session.projectId);
      const parsed = WorkspaceListRepoTreeArgsSchema.parse(
        stripNullOptionalProps(rawArgs),
      );
      const resolved = resolveSessionLeaseAndRoot(deps, session, parsed.workspaceId);
      return deps.workspaceManager.listRepoTree({
        workspaceId: resolved.workspaceId,
        repoRoot: resolved.repoRoot,
        prefix: parsed.prefix,
        maxDepth: parsed.maxDepth,
        includeMeta: parsed.includeMeta,
        limit: parsed.limit,
      });
    },

    workspace_read_repo_file: async (ctx, session, rawArgs) => {
      ctx.assertProjectAllowed(session, session.projectId);
      const parsed = WorkspaceReadRepoFileArgsSchema.parse(
        stripNullOptionalProps(rawArgs),
      );
      const resolved = resolveSessionLeaseAndRoot(deps, session, parsed.workspaceId);
      return deps.workspaceManager.readRepoFile({
        workspaceId: resolved.workspaceId,
        repoRoot: resolved.repoRoot,
        path: parsed.path,
        startLine: parsed.startLine,
        endLine: parsed.endLine,
      });
    },

    workspace_search_repo: async (ctx, session, rawArgs) => {
      ctx.assertProjectAllowed(session, session.projectId);
      const parsed = WorkspaceSearchRepoArgsSchema.parse(
        stripNullOptionalProps(rawArgs),
      );
      const resolved = resolveSessionLeaseAndRoot(deps, session, parsed.workspaceId);
      return deps.workspaceManager.searchRepo({
        workspaceId: resolved.workspaceId,
        repoRoot: resolved.repoRoot,
        query: parsed.query,
        pathPrefix: parsed.pathPrefix,
        caseSensitive: parsed.caseSensitive,
        limit: parsed.limit,
      });
    },

    workspace_git_info: async (ctx, session, rawArgs) => {
      ctx.assertProjectAllowed(session, session.projectId);
      const parsed = WorkspaceGitInfoArgsSchema.parse(
        stripNullOptionalProps(rawArgs),
      );
      const resolved = resolveSessionLeaseAndRoot(deps, session, parsed.workspaceId);
      return deps.workspaceManager.getGitInfo({
        workspaceId: resolved.workspaceId,
        repoRoot: resolved.repoRoot,
      });
    },

    workspace_expand_paths: async (ctx, session, rawArgs) => {
      ctx.assertProjectAllowed(session, session.projectId);
      const parsed = WorkspaceExpandPathsArgsSchema.parse(
        stripNullOptionalProps(rawArgs),
      );
      const resolved = resolveSessionLeaseAndRoot(deps, session, parsed.workspaceId);
      if (!resolved.workspaceId) {
        throw new Error(
          "workspace_expand_paths requires an active sparse_worktree or adaptive_worktree lease",
        );
      }
      return deps.workspaceManager.expandPaths(
        resolved.workspaceId,
        parsed.paths,
        {
          includeMeta: parsed.includeMeta,
          resolveAsmdef: parsed.resolveAsmdef,
          pullLfs: parsed.pullLfs,
          reason: parsed.reason,
        },
      );
    },

    workspace_request_upgrade: async (ctx, session, rawArgs) => {
      ctx.assertProjectAllowed(session, session.projectId);
      const parsed = WorkspaceRequestUpgradeArgsSchema.parse(
        stripNullOptionalProps(rawArgs),
      );
      const resolved = resolveSessionLeaseAndRoot(deps, session, parsed.workspaceId);
      if (!resolved.workspaceId) {
        throw new Error(
          "workspace_request_upgrade requires an active workspace lease",
        );
      }
      // Agent calls can NEVER self-set userAuthorizedWrite=true or approvedByUserId
      const result = await deps.workspaceManager.upgradeWorkspace({
        workspaceId: resolved.workspaceId,
        targetMode: parsed.targetMode,
        reason: parsed.reason,
        targetPaths: parsed.targetPaths,
        fullCheckoutReason: parsed.fullCheckoutReason,
        userAuthorizedWrite: false,
        approvedByUserId: null,
      });
      if (result.status === "approval_required") {
        await deps.onUpgradeApprovalRequired?.({
          projectId: session.projectId,
          ticketId: session.ticketId ?? null,
          upgradeEventId: result.upgradeEventId,
          fromWorkspaceId: result.fromWorkspaceId,
          fromMode: result.fromMode,
          toMode: result.toMode,
          estimatedDeltaBytes: result.estimatedDeltaBytes,
          estimatedDeltaFiles: result.estimatedDeltaFiles,
          reason: result.reason,
          fullCheckoutReason: result.fullCheckoutReason,
        });
      }
      return result;
    },
  };
}
