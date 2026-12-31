import fs from "node:fs";
import path from "node:path";
import {
  isTargetAllowedByPool,
  type ChatInteractionMode,
  type ChatQuote,
  type IntentLane,
  type ProjectEngineType,
} from "@gamestudio/protocol";
import type { OrgMessageAuthor } from "../../org/org-hooks.js";
import { resolveCoordinatorRuntime } from "../execution-trace-service.js";
import { buildUpdateSet } from "../json-helpers.js";
import {
  bootstrapProjectWorkspace,
  detectWebPreviewDir,
  generateSafeProjectSlug,
  isEmptyOrNewDirectory,
} from "../project-bootstrap-service.js";
import { scanLocalProject } from "../local-skill-scanner.js";
import { applyProjectStandardization as applyWorkspaceStandardization } from "../project-standardization-service.js";
import {
  scaffoldStarterWebGame,
  type StarterGameGenre,
} from "../starter-game-generator.js";
import {
  normalizeUserWorkspacePath,
  resolveValidatedParentDir,
} from "../workspace-browser-service.js";
import {
  formatModelNotSelectedError,
  inferStarterGenre,
  mapThreadRow,
  slugifyName,
} from "./mappers.js";
import { getSettings } from "./settings-catalog.js";
import type {
  DispatcherContext,
  DispatchMessage,
  DispatchThreadStatus,
  ProjectDispatchThread,
  StudioSettings,
  ThreadRow,
} from "./types.js";

export function ensureThread(
  ctx: DispatcherContext,
  projectId: string,
): ProjectDispatchThread {
  ctx.projectService.requireProjectById(projectId);
  const row = ctx.db
    .prepare("SELECT * FROM project_dispatch_threads WHERE project_id = ?")
    .get(projectId) as ThreadRow | undefined;
  if (row) {
    return mapThreadRow(row);
  }
  const bindingRow = ctx.db
    .prepare(
      "SELECT local_path FROM runner_project_bindings WHERE project_id = ? AND enabled = 1 ORDER BY is_primary DESC LIMIT 1",
    )
    .get(projectId) as { local_path: string } | undefined;

  const now = Date.now();
  ctx.db
    .prepare(
      `INSERT INTO project_dispatch_threads (
        project_id, orca_environment, orca_repo_id, orca_repo_path, orca_run_id,
        dispatcher_agent, dispatcher_model, status, active_goal, latest_digest, last_error, created_at, updated_at
      ) VALUES (?, 'local', NULL, ?, NULL, NULL, NULL, 'idle', '', '', NULL, ?, ?)`,
    )
    .run(projectId, bindingRow?.local_path ?? null, now, now);

  return ensureThread(ctx, projectId);
}

export function enrichProjectThread(
  ctx: DispatcherContext,
  thread: ProjectDispatchThread,
  settings: StudioSettings,
): ProjectDispatchThread {
  const coordRuntime = resolveCoordinatorRuntime(thread, settings);
  const runtimeStatus =
    ctx.schedulingOrchestrator.getCoordinatorRuntimeStatus(thread.projectId);
  const activeRun = runtimeStatus.activeRun;
  const pendingSwitch = runtimeStatus.pendingSwitch;
  if (activeRun) {
    const runningModel = activeRun.modelId ?? activeRun.resolvedModelId;
    return {
      ...thread,
      effectiveDispatcherAgent: activeRun.providerId,
      effectiveDispatcherModel: runningModel,
      effectiveDispatcherModelLabel: runningModel || "默认模型",
      dispatcherModelSource: coordRuntime.modelSource,
      pendingCoordinatorSwitch: pendingSwitch,
    };
  }
  return {
    ...thread,
    effectiveDispatcherAgent: coordRuntime.agentId,
    effectiveDispatcherModel: coordRuntime.modelId,
    effectiveDispatcherModelLabel: coordRuntime.effectiveModelLabel,
    dispatcherModelSource: coordRuntime.modelSource,
    pendingCoordinatorSwitch: pendingSwitch,
  };
}

export function updateProjectThreadSettings(
  ctx: DispatcherContext,
  projectId: string,
  patch: Partial<{
    dispatcherAgent: string | null;
    dispatcherModel: string | null;
    status: DispatchThreadStatus;
  }>,
): ProjectDispatchThread {
  const settings = getSettings(ctx);
  const prevThread = ensureThread(ctx, projectId);
  if (
    settings.dispatchSchemaVersion === 3 &&
    (patch.dispatcherAgent !== undefined || patch.dispatcherModel !== undefined)
  ) {
    const nextAgent =
      patch.dispatcherAgent !== undefined
        ? patch.dispatcherAgent?.trim() ?? ""
        : prevThread.dispatcherAgent?.trim() ?? "";
    const nextModel =
      patch.dispatcherModel !== undefined
        ? patch.dispatcherModel?.trim() ?? ""
        : prevThread.dispatcherModel?.trim() ?? "";
    if (nextAgent || nextModel) {
      const effAgent = nextAgent || settings.dispatcherAgent;
      if (!isTargetAllowedByPool(settings.modelPool, effAgent, nextModel)) {
        throw formatModelNotSelectedError(
          settings.modelPool,
          effAgent,
          nextModel,
        );
      }
    }
  }
  const prevRuntime = resolveCoordinatorRuntime(prevThread, settings);
  const { clauses, values } = buildUpdateSet([
    ["dispatcher_agent", patch.dispatcherAgent],
    ["dispatcher_model", patch.dispatcherModel],
    ["status", patch.status],
    ["updated_at", Date.now()],
  ]);
  if (values.length > 1) {
    ctx.db
      .prepare(
        `UPDATE project_dispatch_threads SET ${clauses.join(", ")} WHERE project_id = ?`,
      )
      .run(...values, projectId);
    const updated = ensureThread(ctx, projectId);
    if (
      patch.dispatcherAgent !== undefined ||
      patch.dispatcherModel !== undefined
    ) {
      const nextRuntime = resolveCoordinatorRuntime(updated, settings);
      ctx.schedulingOrchestrator.onProjectThreadSettingsUpdated(projectId, {
        previousCoordinator: {
          providerId: prevRuntime.agentId,
          modelId: prevRuntime.modelId,
        },
        nextCoordinator: {
          providerId: nextRuntime.agentId,
          modelId: nextRuntime.modelId,
        },
      });
    }
    ctx.broadcastUpdate(projectId);
    return enrichProjectThread(ctx, updated, settings);
  }
  return enrichProjectThread(ctx, prevThread, settings);
}

export async function createCraftProject(
  ctx: DispatcherContext,
  input: {
    name?: string;
    idea: string;
    engineType?: ProjectEngineType;
    genre?: StarterGameGenre;
    artStyle?: string;
    localPath?: string;
    parentDir?: string;
    orgTemplateSlug?: string | null;
    autoStart?: boolean;
  },
  userId: string,
  sendUserMessageFn: (
    projectId: string,
    text: string,
    attachmentIds?: string[],
    options?: {
      mode?: ChatInteractionMode;
      quotes?: ChatQuote[];
      author?: OrgMessageAuthor;
    },
  ) => {
    userMessage: DispatchMessage;
    thread: ProjectDispatchThread;
    receipt: {
      messageId: string;
      routeTarget: "fast_command" | "explore" | "coordinator";
      lane: IntentLane;
      reason: string;
    };
  },
): Promise<{
  projectId: string;
  thread: ProjectDispatchThread;
  userMessage: DispatchMessage | null;
}> {
  const cleanName =
    input.name?.trim() || input.idea.trim().slice(0, 18) || "新游戏";
  const engineType: ProjectEngineType = input.engineType ?? "web";
  const gamesRoot = input.parentDir?.trim()
    ? resolveValidatedParentDir(input.parentDir)
    : path.join(ctx.config.dataDir, "games");
  const slug = generateSafeProjectSlug(
    cleanName,
    (candidate) =>
      Boolean(ctx.projectService.getProjectBySlug(candidate)) ||
      (!input.localPath?.trim() && fs.existsSync(path.join(gamesRoot, candidate))),
  );

  let resolvedDir = input.localPath?.trim()
    ? path.resolve(normalizeUserWorkspacePath(input.localPath.trim()))
    : path.join(gamesRoot, slug);
  let starterWebDir: string | undefined;

  const isEmptyOrNewDir = isEmptyOrNewDirectory(resolvedDir);

  if (engineType === "web" && !input.localPath?.trim()) {
    const scaffolded = scaffoldStarterWebGame({
      gamesRoot,
      slug,
      name: cleanName,
      idea: input.idea,
      genre: input.genre ?? inferStarterGenre(cleanName, input.idea),
      artStyle: input.artStyle,
    });
    resolvedDir = scaffolded.dirPath;
    starterWebDir = scaffolded.dirPath;
  } else if (!input.localPath?.trim() || isEmptyOrNewDir) {
    const boot = bootstrapProjectWorkspace({
      workspacePath: resolvedDir,
      projectName: cleanName,
      idea: input.idea,
      engineType,
      ensureGit: true,
    });
    resolvedDir = boot.workspacePath;
    starterWebDir = boot.starterWebDir;
  } else {
    fs.mkdirSync(resolvedDir, { recursive: true });
    const isExistingGitRepo = fs.existsSync(path.join(resolvedDir, ".git"));
    if (
      !isExistingGitRepo &&
      !fs.existsSync(path.join(resolvedDir, "README.md"))
    ) {
      fs.writeFileSync(
        path.join(resolvedDir, "README.md"),
        `# ${cleanName}\n\n${input.idea.trim()}\n`,
        "utf8",
      );
    }
    starterWebDir =
      engineType === "web"
        ? (detectWebPreviewDir(resolvedDir) ?? undefined)
        : undefined;
  }

  const projectSettings: Record<string, unknown> = {};
  if (starterWebDir) {
    projectSettings.starterWebDir = starterWebDir;
  }
  if (!input.localPath?.trim()) {
    projectSettings.workspaceParentDir = gamesRoot;
  }

  const inspection = scanLocalProject(resolvedDir, true);

  const { projectId, thread } = ctx.db.transaction(() => {
    const project = ctx.projectService.createProject({
      slug,
      name: cleanName,
      description: input.idea.trim().slice(0, 240),
      engineType,
      settings: projectSettings,
    });
    ctx.authService.grantProjectAccessIfScoped(userId, project.id);
    ctx.onProjectCreated?.(project.id, userId, input.orgTemplateSlug);

    ensureThread(ctx, project.id);
    ctx.db
      .prepare(
        `UPDATE project_dispatch_threads
         SET orca_repo_path = ?, active_goal = ?, updated_at = ?
         WHERE project_id = ?`,
      )
      .run(resolvedDir, input.idea.trim(), Date.now(), project.id);

    if (inspection.discoveredSkills.length > 0) {
      ctx.skillService.upsertLocalSyncedSkills(
        project.id,
        inspection.discoveredSkills,
      );
    }

    return {
      projectId: project.id,
      thread: ensureThread(ctx, project.id),
    };
  })();

  let userMessage: DispatchMessage | null = null;
  if (input.autoStart !== false && input.idea.trim()) {
    try {
      const sent = sendUserMessageFn(projectId, input.idea.trim());
      userMessage = sent.userMessage;
    } catch {
      userMessage = null;
    }
  }

  return {
    projectId,
    thread,
    userMessage,
  };
}

export async function bindLocalWorkspace(
  ctx: DispatcherContext,
  projectId: string,
  localPath: string,
  activeGoal?: string,
): Promise<ProjectDispatchThread> {
  const resolvedDir = path.resolve(normalizeUserWorkspacePath(localPath.trim()));
  const inspection = scanLocalProject(resolvedDir, true);
  const thread = ctx.db.transaction(() => {
    ensureThread(ctx, projectId);
    const now = Date.now();
    ctx.db
      .prepare(
        `UPDATE project_dispatch_threads
         SET orca_repo_path = ?,
             active_goal = COALESCE(?, active_goal),
             updated_at = ?
         WHERE project_id = ?`,
      )
      .run(resolvedDir, activeGoal?.trim() || null, now, projectId);

    if (inspection.discoveredSkills.length > 0) {
      ctx.skillService.upsertLocalSyncedSkills(
        projectId,
        inspection.discoveredSkills,
      );
    }

    return ensureThread(ctx, projectId);
  })();

  ctx.broadcastUpdate(projectId);
  return thread;
}
