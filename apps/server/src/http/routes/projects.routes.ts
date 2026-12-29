import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  ApplyProjectStandardizationBodySchema,
  BindProjectWorkspaceBodySchema,
  CreateWorkspaceDirBodySchema,
  PreviewProjectStandardizationBodySchema,
  ProjectEngineTypeSchema,
  ProjectMemberSchema,
  ProjectSchema,
  ProjectStatusSchema,
  ProjectWorkspaceModeSchema,
  RepoKindSchema,
  RollbackProjectStandardizationBodySchema,
  RunnerProjectBindingSchema,
  StandardizationModeSchema,
  type RunnerProjectBinding,
  type Skill,
  type StandardizationApplyResult,
} from "@gamestudio/protocol";
import { ServiceError, assertFound } from "../../services/json-helpers.js";
import { scanLocalProject } from "../../services/local-skill-scanner.js";
import {
  applyProjectStandardization as applyWorkspaceStandardization,
  auditProjectStructure,
} from "../../services/project-standardization-service.js";
import {
  StarterGameGenreSchema,
  STARTER_GAME_GENRES,
  scaffoldStarterWebGame,
  type StarterGameGenre,
} from "../../services/starter-game-generator.js";
import {
  browseWorkspaceDirectoriesAsync,
  createWorkspaceSubdirectory,
  normalizeUserWorkspacePath,
  resolveValidatedParentDir,
} from "../../services/workspace-browser-service.js";
import type {
  CreateProjectInput,
  DeleteProjectResult,
  UpdateProjectInput,
  UpsertRunnerBindingInput,
} from "../../services/project-service.js";
import type { AssignMemberToProjectInput } from "../../services/member-service.js";
import {
  assertUserPermission,
  filterVisibleByProject,
  requireUserSession,
  validateInput,
  type AppContext,
} from "../middleware.js";

const SetProjectStatusBodySchema = z.object({
  status: ProjectStatusSchema,
});

const CreateProjectBodySchema = ProjectSchema.omit({
  id: true,
  createdAt: true,
  updatedAt: true,
}).extend({
  orgTemplateSlug: z.string().trim().min(1).max(80).nullable().optional(),
});

const UpdateProjectBodySchema = ProjectSchema.omit({
  id: true,
  createdAt: true,
  updatedAt: true,
}).partial();

const UpsertProjectBindingBodySchema = RunnerProjectBindingSchema.omit({
  id: true,
  projectId: true,
});

const AssignProjectMemberBodySchema = ProjectMemberSchema.omit({
  id: true,
  projectId: true,
});

const QuickSetupProjectBodySchema = z.object({
  slug: z.string().trim().min(1),
  name: z.string().trim().min(1),
  description: z.string().default(""),
  engineType: ProjectEngineTypeSchema.default("unity"),
  priority: z.number().int().min(1).max(100).default(70),
  defaultWorkspaceMode: ProjectWorkspaceModeSchema.default("shared_locked"),
  baseBranch: z.string().trim().min(1).default("main"),
  gitRemote: z.string().trim().min(1).default("origin"),
  runnerId: z.string().trim().min(1).optional(),
  localPath: z.string().trim().min(1).optional(),
  repoKind: RepoKindSchema.default("git"),
  projectLocks: z.array(z.string()).default([]),
  syncLocalSkills: z.boolean().default(true),
  standardizeOnImport: z.boolean().default(true),
  standardizationMode: StandardizationModeSchema.default("non_destructive"),
  standardizationOptions: ApplyProjectStandardizationBodySchema.partial().optional(),
  orgTemplateSlug: z.string().trim().min(1).max(80).nullable().optional(),
});

const SyncLocalSkillsBodySchema = z.object({
  runnerId: z.string().trim().min(1).optional(),
  localPath: z.string().trim().min(1).optional(),
});

const CreateFromIdeaBodySchema = z.object({
  name: z.string().trim().optional(),
  idea: z.string().trim().min(1),
  genre: StarterGameGenreSchema.default("tower_defense"),
  artStyle: z.string().trim().optional(),
  runnerId: z.string().trim().min(1).optional(),
  parentDir: z.string().trim().min(1).optional(),
  autoStartResearch: z.boolean().default(true),
  orgTemplateSlug: z.string().trim().min(1).max(80).nullable().optional(),
});

function buildUniqueGameSlug(
  rawName: string,
  genre: StarterGameGenre,
  exists: (slug: string) => boolean,
): string {
  const ascii = rawName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  const genrePrefix = genre.replace(/_/g, "-");
  const base = ascii || genrePrefix;
  if (!exists(base)) {
    return base;
  }
  for (let i = 0; i < 6; i += 1) {
    const suffix = crypto.randomBytes(2).toString("hex");
    const candidate = `${base}-${suffix}`;
    if (!exists(candidate)) {
      return candidate;
    }
  }
  return `${base}-${Date.now().toString(36).slice(-5)}`;
}

function deriveFriendlyGameName(
  rawName: string | undefined,
  idea: string,
  genre: StarterGameGenre,
): string {
  if (rawName?.trim()) {
    return rawName.trim().slice(0, 48);
  }
  const firstClause = idea
    .trim()
    .split(/[\n。！？!?,，；;]/)[0]
    ?.replace(/^(我想做|帮我做|做一个|我要做|想要一个|设计一个)\s*/i, "")
    .trim();
  if (firstClause && firstClause.length >= 2) {
    return firstClause.slice(0, 20);
  }
  return `${STARTER_GAME_GENRES[genre].shortLabel}创意新作`;
}

/** 注册多项目 CRUD、状态切换、Runner 本地路径绑定与项目成员路由 */
export async function registerProjectRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): Promise<void> {
  const userGuard = requireUserSession(ctx);

  app.get("/api/projects", { preHandler: userGuard }, async (req) => {
    assertUserPermission(ctx, req.authUser!, "view");
    return {
      projects: filterVisibleByProject(
        ctx,
        req.authUser!,
        ctx.projectService.listProjects(),
        (p) => p.id,
      ),
    };
  });

  app.post("/api/projects", { preHandler: userGuard }, async (req, reply) => {
    assertUserPermission(ctx, req.authUser!, "project_manage");
    const body = validateInput(
      CreateProjectBodySchema,
      req.body ?? {},
      "INVALID_PROJECT_INPUT",
    );
    const { orgTemplateSlug: explicitSlug, ...createPayload } = body;
    const project = ctx.projectService.createProject(createPayload as CreateProjectInput);
    ctx.authService.grantProjectAccessIfScoped(req.authUser!.id, project.id);
    const targetSlug =
      explicitSlug === null
        ? "starter-blank"
        : explicitSlug?.trim() ||
          ctx.orgSettingsService.getOrgSettings().defaultNewProjectOrgTemplateSlug ||
          "starter-solo";
    if (explicitSlug !== undefined) {
      ctx.memberTemplateService.applyOrgTemplate(project.id, targetSlug, {
        ownerUserId: req.authUser!.id,
      });
    } else {
      try {
        ctx.memberTemplateService.applyOrgTemplate(project.id, targetSlug, {
          ownerUserId: req.authUser!.id,
        });
      } catch {
        // Fallback safely if studio default template was archived/removed
      }
    }
    return reply.status(201).send({ project });
  });

  app.post(
    "/api/projects/create-from-idea",
    { preHandler: userGuard },
    async (req, reply) => {
      assertUserPermission(ctx, req.authUser!, "project_manage");
      const body = validateInput(
        CreateFromIdeaBodySchema,
        req.body ?? {},
        "INVALID_IDEA_PROJECT_INPUT",
      );

      const gameName = deriveFriendlyGameName(body.name, body.idea, body.genre);
      const gamesRoot = body.parentDir?.trim()
        ? resolveValidatedParentDir(body.parentDir)
        : path.join(ctx.config.dataDir, "games");
      const slug = buildUniqueGameSlug(
        body.name?.trim() || gameName,
        body.genre,
        (candidate) =>
          Boolean(ctx.projectService.getProjectBySlug(candidate)) ||
          fs.existsSync(path.join(gamesRoot, candidate)),
      );
      const artStyle = body.artStyle?.trim() || "明快现代风";

      const scaffold = scaffoldStarterWebGame({
        gamesRoot,
        slug,
        name: gameName,
        idea: body.idea,
        genre: body.genre,
        artStyle,
      });

      const project = ctx.projectService.createProject({
        slug,
        name: gameName,
        description: body.idea,
        engineType: "web",
        priority: 80,
        defaultWorkspaceMode: "shared_locked",
        settings: {
          genre: body.genre,
          artStyle,
          starterIdea: body.idea,
          starterWebDir: scaffold.dirPath,
          workspaceParentDir: gamesRoot,
          coverPalette: scaffold.coverPalette,
        },
      });
      ctx.authService.grantProjectAccessIfScoped(req.authUser!.id, project.id);
      {
        const targetSlug =
          body.orgTemplateSlug === null
            ? "starter-blank"
            : body.orgTemplateSlug?.trim() ||
              ctx.orgSettingsService.getOrgSettings().defaultNewProjectOrgTemplateSlug ||
              "starter-solo";
        if (body.orgTemplateSlug !== undefined) {
          ctx.memberTemplateService.applyOrgTemplate(project.id, targetSlug, {
            ownerUserId: req.authUser!.id,
          });
        } else {
          try {
            ctx.memberTemplateService.applyOrgTemplate(project.id, targetSlug, {
              ownerUserId: req.authUser!.id,
            });
          } catch {}
        }
      }
      await ctx.dispatcherService.bindLocalWorkspace(
        project.id,
        scaffold.dirPath,
        body.idea,
      );

      const allRunners = ctx.runnerService.listRunners();
      const chosenRunner =
        (body.runnerId
          ? allRunners.find((r) => r.id === body.runnerId)
          : undefined) ??
        allRunners.find(
          (r) =>
            ctx.wsHub.isRunnerConnected(r.id) && r.installedAgents.length > 0,
        ) ??
        allRunners.find((r) => ctx.wsHub.isRunnerConnected(r.id)) ??
        allRunners[0];

      let binding: RunnerProjectBinding | null = null;
      if (chosenRunner) {
        binding = ctx.projectService.upsertRunnerBinding({
          projectId: project.id,
          runnerId: chosenRunner.id,
          localPath: scaffold.dirPath,
          repoKind: "folder",
          projectLocks: [],
          isPrimary: true,
          enabled: true,
        });
      }

      let blueprint = ctx.blueprintService.getOrCreateBlueprint(
        project.id,
        req.authUser!.id,
      );
      const discussionId = blueprint.discussionId!;
      ctx.discussionService.appendAssistantMessage(
        discussionId,
        [
          `🎉 欢迎来到《${project.name}》专属创作工作台！`,
          "",
          `- 右侧 **「试玩与预览」** 已经为你准备好第 1 版可直接体验的网页原型；`,
          `- 下方 **「总概念方案」** 已梳理好初步定位与范围，你可以直接在左侧继续聊需求修改，或者点击 **「确认总方案 → 细化技术/美术/玩法/QA」** 进入下一步！`,
        ].join("\n"),
        "创作助手",
      );

      let aiDispatched = false;
      let warning: string | null = null;
      if (
        body.autoStartResearch &&
        chosenRunner &&
        ctx.wsHub.isRunnerConnected(chosenRunner.id) &&
        chosenRunner.installedAgents.length > 0
      ) {
        try {
          const research = ctx.blueprintService.startConceptResearch({
            projectId: project.id,
            user: req.authUser!,
            idea: body.idea,
            runnerId: chosenRunner.id,
            isRunnerOnline: (rid) => ctx.wsHub.isRunnerConnected(rid),
          });
          if (research.runnerId && research.runStart && research.agentId) {
            aiDispatched = ctx.wsHub.startDiscussionRun({
              discussionId: research.blueprint.discussionId!,
              projectId: project.id,
              runnerId: research.runnerId,
              agentId: research.agentId,
              startMessage: research.runStart,
            });
            if (!aiDispatched) {
              ctx.blueprintService.updateBlueprint(project.id, {
                pendingAiAction: null,
              });
            }
          }
          warning = research.warning;
        } catch (err) {
          warning =
            err instanceof Error ? err.message : "自动发起调研失败，已保留基线方案";
          ctx.blueprintService.updateBlueprint(project.id, {
            pendingAiAction: null,
          });
        }
      }

      blueprint = ctx.blueprintService.getOrCreateBlueprint(
        project.id,
        req.authUser!.id,
      );
      const discussion = ctx.discussionService.requireDiscussionById(discussionId);

      return reply.status(201).send({
        project,
        binding,
        discussion,
        blueprint,
        workspacePath: scaffold.dirPath,
        previewUrl: `/sandbox/projects/${encodeURIComponent(project.id)}/preview`,
        aiDispatched,
        warning,
      });
    },
  );

  app.post(
    "/api/projects/quick-setup",
    { preHandler: userGuard },
    async (req, reply) => {
      assertUserPermission(ctx, req.authUser!, "project_manage");
      const body = validateInput(
        QuickSetupProjectBodySchema,
        req.body ?? {},
        "INVALID_PROJECT_INPUT",
      );

      const project = ctx.projectService.createProject({
        slug: body.slug,
        name: body.name,
        description: body.description,
        engineType: body.engineType,
        priority: body.priority,
        defaultWorkspaceMode: body.defaultWorkspaceMode,
        baseBranch: body.baseBranch,
        gitRemote: body.gitRemote,
      });
      ctx.authService.grantProjectAccessIfScoped(req.authUser!.id, project.id);
      {
        const targetSlug =
          body.orgTemplateSlug === null
            ? "starter-blank"
            : body.orgTemplateSlug?.trim() ||
              ctx.orgSettingsService.getOrgSettings().defaultNewProjectOrgTemplateSlug ||
              "starter-solo";
        if (body.orgTemplateSlug !== undefined) {
          ctx.memberTemplateService.applyOrgTemplate(project.id, targetSlug, {
            ownerUserId: req.authUser!.id,
          });
        } else {
          try {
            ctx.memberTemplateService.applyOrgTemplate(project.id, targetSlug, {
              ownerUserId: req.authUser!.id,
            });
          } catch {}
        }
      }

      let binding: RunnerProjectBinding | null = null;
      let syncedSkills: Skill[] = [];
      let syncWarning: string | null = null;
      let standardization: StandardizationApplyResult | null = null;

      const normalizedLocalPath = body.localPath?.trim()
        ? normalizeUserWorkspacePath(body.localPath.trim())
        : undefined;

      if (normalizedLocalPath) {
        await ctx.dispatcherService.bindLocalWorkspace(
          project.id,
          normalizedLocalPath,
          body.description,
        );

        if (
          body.standardizeOnImport &&
          body.standardizationMode !== "audit_only"
        ) {
          const resolvedLocal = path.resolve(normalizedLocalPath);
          if (
            fs.existsSync(resolvedLocal) &&
            fs.statSync(resolvedLocal).isDirectory()
          ) {
            try {
              standardization = applyWorkspaceStandardization(resolvedLocal, {
                ...body.standardizationOptions,
                mode: body.standardizationMode,
                projectName: project.name,
                engineType: project.engineType,
              });
            } catch (err) {
              syncWarning =
                syncWarning ??
                (err instanceof Error
                  ? `项目结构规范化失败：${err.message}`
                  : "项目结构规范化失败");
            }
          }
        }
      }

      if (body.runnerId && normalizedLocalPath) {
        binding = ctx.projectService.upsertRunnerBinding({
          projectId: project.id,
          runnerId: body.runnerId,
          localPath: normalizedLocalPath,
          repoKind: body.repoKind,
          projectLocks: body.projectLocks,
          isPrimary: true,
          enabled: true,
        });

        if (body.syncLocalSkills && ctx.wsHub.isRunnerConnected(body.runnerId)) {
          try {
            const inspected = await ctx.wsHub.inspectRunnerPath(
              body.runnerId,
              normalizedLocalPath,
              true,
            );
            if (inspected.exists && inspected.isDirectory && inspected.discoveredSkills.length > 0) {
              const res = ctx.skillService.upsertLocalSyncedSkills(
                project.id,
                inspected.discoveredSkills,
              );
              syncedSkills = res.skills;
              ctx.wsHub.broadcastSkillsSync();
            }
          } catch (err) {
            syncWarning =
              err instanceof Error ? err.message : "Failed to inspect local skills";
          }
        }
      }

      ctx.wsHub.dispatchReadyRuns();
      return reply.status(201).send({
        project,
        binding,
        syncedSkills,
        syncWarning,
        standardization,
      });
    },
  );

  app.get(
    "/api/filesystem/directories",
    { preHandler: userGuard },
    async (req) => {
      assertUserPermission(ctx, req.authUser!, "project_manage");
      const query = (req.query ?? {}) as {
        path?: string;
        showHidden?: string;
      };
      const visibleProjects = filterVisibleByProject(
        ctx,
        req.authUser!,
        ctx.projectService.listProjects(),
        (p) => p.id,
      );
      const visibleSet = new Set(visibleProjects.map((p) => p.id));
      const threadRows = ctx.db
        .prepare(
          "SELECT project_id, orca_repo_path FROM project_dispatch_threads WHERE orca_repo_path IS NOT NULL",
        )
        .all() as Array<{ project_id: string; orca_repo_path: string }>;
      const existingProjectPaths = threadRows
        .filter((r) => visibleSet.has(r.project_id))
        .map((r) => r.orca_repo_path);

      return browseWorkspaceDirectoriesAsync({
        dirPath: query.path,
        showHidden: query.showHidden === "true" || query.showHidden === "1",
        dataDir: ctx.config.dataDir,
        existingProjectPaths,
      });
    },
  );

  app.post(
    "/api/filesystem/directories",
    { preHandler: userGuard },
    async (req, reply) => {
      assertUserPermission(ctx, req.authUser!, "project_manage");
      const body = validateInput(
        CreateWorkspaceDirBodySchema,
        req.body ?? {},
        "INVALID_CREATE_DIRECTORY_INPUT",
      );
      const created = createWorkspaceSubdirectory(body.parentPath, body.name);
      return reply.status(201).send(created);
    },
  );

  app.patch(
    "/api/projects/:id/workspace",
    { preHandler: userGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      assertUserPermission(ctx, req.authUser!, "project_manage", id);
      ctx.projectService.requireProjectById(id);
      const body = validateInput(
        BindProjectWorkspaceBodySchema,
        req.body ?? {},
        "INVALID_WORKSPACE_BINDING_INPUT",
      );

      const expanded = normalizeUserWorkspacePath(body.localPath);
      if (!path.isAbsolute(expanded)) {
        throw new ServiceError(
          `工作区路径必须为绝对路径：${body.localPath}`,
          400,
          "WORKSPACE_NOT_FOUND",
        );
      }
      const resolved = path.resolve(expanded);
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
        throw new ServiceError(
          `工作区目录不存在或不是有效文件夹：${resolved}`,
          400,
          "WORKSPACE_NOT_FOUND",
        );
      }
      let realPath = resolved;
      try {
        realPath = fs.realpathSync(resolved);
      } catch {
        realPath = resolved;
      }
      const thread = await ctx.dispatcherService.bindLocalWorkspace(id, realPath);

      let standardization: StandardizationApplyResult | null = null;
      if (body.standardize && body.standardizationMode !== "audit_only") {
        standardization = ctx.dispatcherService.applyProjectStandardization(
          id,
          { mode: body.standardizationMode },
        ).result;
      }

      const { audit } = ctx.dispatcherService.getProjectStandardizationAudit(id);
      return {
        thread,
        audit,
        standardization,
      };
    },
  );

  app.post(
    "/api/projects/standardization/preview",
    { preHandler: userGuard },
    async (req) => {
      assertUserPermission(ctx, req.authUser!, "project_manage");
      const body = validateInput(
        PreviewProjectStandardizationBodySchema,
        req.body ?? {},
        "INVALID_STANDARDIZATION_PREVIEW_INPUT",
      );
      const normalizedPath = normalizeUserWorkspacePath(body.localPath);
      const inspection = scanLocalProject(normalizedPath, true);
      const audit = auditProjectStructure(normalizedPath, {
        engineType: body.engineType,
      });

      const existingProjects: Array<{ id: string; name: string; slug: string }> =
        [];
      if (inspection.exists && inspection.isDirectory) {
        try {
          const targetReal = fs.realpathSync(inspection.localPath);
          const normKey = (p: string) =>
            process.platform === "darwin" || process.platform === "win32"
              ? p.toLowerCase()
              : p;
          const targetKey = normKey(targetReal);
          const visibleProjects = filterVisibleByProject(
            ctx,
            req.authUser!,
            ctx.projectService.listProjects(),
            (p) => p.id,
          );
          const projectMap = new Map(visibleProjects.map((p) => [p.id, p]));
          const threadRows = ctx.db
            .prepare(
              "SELECT project_id, orca_repo_path FROM project_dispatch_threads WHERE orca_repo_path IS NOT NULL",
            )
            .all() as Array<{ project_id: string; orca_repo_path: string }>;
          for (const row of threadRows) {
            const proj = projectMap.get(row.project_id);
            if (!proj || !row.orca_repo_path.trim()) continue;
            try {
              if (fs.existsSync(row.orca_repo_path)) {
                const rowReal = fs.realpathSync(row.orca_repo_path);
                if (normKey(rowReal) === targetKey) {
                  existingProjects.push({
                    id: proj.id,
                    name: proj.name,
                    slug: proj.slug,
                  });
                }
              }
            } catch {
              // ignore unreadable project path
            }
          }
        } catch {
          // ignore
        }
      }

      return {
        inspection: {
          ok: inspection.exists && inspection.isDirectory,
          ...inspection,
        },
        audit,
        existingProjects,
      };
    },
  );

  app.get(
    "/api/projects/:id/standardization",
    { preHandler: userGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      assertUserPermission(ctx, req.authUser!, "view", id);
      return ctx.dispatcherService.getProjectStandardizationAudit(id);
    },
  );

  app.post(
    "/api/projects/:id/standardization/apply",
    { preHandler: userGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      assertUserPermission(ctx, req.authUser!, "project_manage", id);
      const body = validateInput(
        ApplyProjectStandardizationBodySchema,
        req.body ?? {},
        "INVALID_STANDARDIZATION_APPLY_INPUT",
      );
      return ctx.dispatcherService.applyProjectStandardization(id, body);
    },
  );

  app.post(
    "/api/projects/:id/standardization/rollback",
    { preHandler: userGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      assertUserPermission(ctx, req.authUser!, "project_manage", id);
      const body = validateInput(
        RollbackProjectStandardizationBodySchema,
        req.body ?? {},
        "INVALID_STANDARDIZATION_ROLLBACK_INPUT",
      );
      return ctx.dispatcherService.rollbackProjectStandardization(id, body.runId);
    },
  );

  app.post(
    "/api/projects/:id/sync-local-skills",
    { preHandler: userGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      assertUserPermission(ctx, req.authUser!, "capability_manage", id);
      assertFound(
        ctx.projectService.getProjectById(id) ?? undefined,
        `Project '${id}' not found`,
        "PROJECT_NOT_FOUND",
      );
      const body = validateInput(
        SyncLocalSkillsBodySchema,
        req.body ?? {},
        "INVALID_SYNC_SKILLS_INPUT",
      );

      const bindings = ctx.projectService.listBindings(id).filter((b) => b.enabled);
      const targetBinding =
        (body.runnerId
          ? bindings.find((b) => b.runnerId === body.runnerId)
          : undefined) ??
        bindings.find(
          (b) => b.isPrimary && ctx.wsHub.isRunnerConnected(b.runnerId),
        ) ??
        bindings.find((b) => ctx.wsHub.isRunnerConnected(b.runnerId)) ??
        bindings[0];

      const threadRow = ctx.db
        .prepare(
          "SELECT orca_repo_path FROM project_dispatch_threads WHERE project_id = ? LIMIT 1",
        )
        .get(id) as { orca_repo_path: string | null } | undefined;

      const runnerId = body.runnerId ?? targetBinding?.runnerId;
      const localPath =
        body.localPath ??
        targetBinding?.localPath ??
        threadRow?.orca_repo_path?.trim() ??
        undefined;

      if (!localPath) {
        throw new ServiceError(
          "No active Runner binding or local workspace path configured for this project",
          400,
          "MISSING_RUNNER_BINDING",
        );
      }

      const useRemoteRunner = Boolean(
        runnerId && ctx.wsHub.isRunnerConnected(runnerId),
      );
      const effectiveRunnerId = useRemoteRunner ? runnerId! : "local-acp";
      const inspected = useRemoteRunner
        ? await ctx.wsHub.inspectRunnerPath(runnerId!, localPath, true)
        : scanLocalProject(localPath, true);
      if (!inspected.exists || !inspected.isDirectory) {
        throw new ServiceError(
          `Path '${inspected.localPath}' does not exist or is not a directory on runner '${effectiveRunnerId}'`,
          400,
          "LOCAL_PATH_UNAVAILABLE",
        );
      }

      const synced = ctx.skillService.upsertLocalSyncedSkills(
        id,
        inspected.discoveredSkills,
      );
      if (synced.skills.length > 0) {
        ctx.wsHub.broadcastSkillsSync();
      }
      return {
        runnerId: effectiveRunnerId,
        inspection: inspected,
        ...synced,
      };
    },
  );

  app.get("/api/projects/:id", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    assertUserPermission(ctx, req.authUser!, "view", id);
    const project = assertFound(
      ctx.projectService.getProjectById(id) ?? undefined,
      `Project '${id}' not found`,
      "PROJECT_NOT_FOUND",
    );
    const bindings = ctx.projectService.listBindings(project.id);
    return { project, bindings };
  });

  app.patch("/api/projects/:id", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    assertUserPermission(ctx, req.authUser!, "project_manage", id);
    const body = validateInput(
      UpdateProjectBodySchema,
      req.body ?? {},
      "INVALID_PROJECT_PATCH",
    ) as UpdateProjectInput;
    const project = ctx.projectService.updateProject(id, body);
    if (project.status === "active") {
      ctx.wsHub.dispatchReadyRuns();
    }
    return { project };
  });

  app.delete("/api/projects/:id", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    assertUserPermission(ctx, req.authUser!, "project_manage", id);
    ctx.projectService.assertCanDeleteProject(id);
    const preSnapshot = ctx.projectService.captureDeletionSnapshot(id);
    const backupsDir = path.join(ctx.config.dataDir, "backups", "deleted-projects");
    fs.mkdirSync(backupsDir, { recursive: true });
    const safeSlug =
      preSnapshot.project.slug.replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 48) ||
      "project";
    const backupPath = path.join(
      backupsDir,
      `${safeSlug}-${Date.now()}-${id.slice(0, 8)}.json`,
    );
    fs.writeFileSync(
      backupPath,
      `${JSON.stringify(preSnapshot, null, 2)}\n`,
      "utf8",
    );

    let result: DeleteProjectResult;
    try {
      result = ctx.projectService.deleteProject(id);
    } catch (err) {
      fs.rmSync(backupPath, { force: true });
      throw err;
    }

    ctx.wsHub.broadcastToWeb(null, {
      type: "dispatch.updated",
      projectId: id,
      ts: result.deletedAt,
    });
    return {
      deleted: true,
      project: result.project,
      backupPath,
    };
  });

  app.post(
    "/api/projects/:id/status",
    { preHandler: userGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      assertUserPermission(ctx, req.authUser!, "project_manage", id);
      const body = validateInput(
        SetProjectStatusBodySchema,
        req.body,
        "INVALID_PROJECT_STATUS",
      );
      const project = ctx.projectService.setStatus(id, body.status);
      if (project.status === "active") {
        ctx.wsHub.dispatchReadyRuns();
      }
      return { project };
    },
  );

  app.get(
    "/api/projects/:id/bindings",
    { preHandler: userGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      assertUserPermission(ctx, req.authUser!, "view", id);
      assertFound(
        ctx.projectService.getProjectById(id) ?? undefined,
        `Project '${id}' not found`,
        "PROJECT_NOT_FOUND",
      );
      return {
        bindings: ctx.projectService.listBindings(id),
      };
    },
  );

  app.put(
    "/api/projects/:id/bindings",
    { preHandler: userGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      assertUserPermission(ctx, req.authUser!, "project_manage", id);
      const raw = validateInput(
        UpsertProjectBindingBodySchema,
        req.body ?? {},
        "INVALID_BINDING_INPUT",
      ) as Omit<UpsertRunnerBindingInput, "projectId">;
      const binding = ctx.projectService.upsertRunnerBinding({
        ...raw,
        projectId: id,
      });
      ctx.wsHub.dispatchReadyRuns();
      return { binding };
    },
  );

  app.get(
    "/api/projects/:id/members",
    { preHandler: userGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      assertUserPermission(ctx, req.authUser!, "view", id);
      assertFound(
        ctx.projectService.getProjectById(id) ?? undefined,
        `Project '${id}' not found`,
        "PROJECT_NOT_FOUND",
      );
      return {
        members: ctx.memberService.listProjectMembers(id),
      };
    },
  );

  app.put(
    "/api/projects/:id/members",
    { preHandler: userGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      assertUserPermission(ctx, req.authUser!, "project_manage", id);
      const raw = validateInput(
        AssignProjectMemberBodySchema,
        req.body ?? {},
        "INVALID_PROJECT_MEMBER_INPUT",
      ) as Omit<AssignMemberToProjectInput, "projectId">;
      const projectMember = ctx.memberService.assignMemberToProject({
        ...raw,
        projectId: id,
      });
      ctx.wsHub.dispatchReadyRuns();
      return { projectMember };
    },
  );
}
