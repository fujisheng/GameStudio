import fastifyCookie from "@fastify/cookie";
import fastifyMultipart from "@fastify/multipart";
import type Database from "better-sqlite3";
import fastify, { type FastifyInstance } from "fastify";
import { AuthService } from "./auth/auth-service.js";
import { TaskTokenRevocationSet } from "./auth/tokens.js";
import type { ServerConfig } from "./config.js";
import { openDatabase, runMigrations } from "./db/database.js";
import { registerErrorHandler, type AppContext } from "./http/middleware.js";
import { registerArtifactRoutes } from "./http/routes/artifacts.routes.js";
import { registerAuthRoutes } from "./http/routes/auth.routes.js";
import { registerCatalogRoutes } from "./http/routes/catalog.routes.js";
import { registerInboxRoutes } from "./http/routes/inbox.routes.js";
import { registerProjectRoutes } from "./http/routes/projects.routes.js";
import { registerTaskRoutes } from "./http/routes/tasks.routes.js";
import { TranscriptCoalescer } from "./realtime/transcript-buffer.js";
import { WsHub } from "./realtime/ws-hub.js";
import { ArtifactService } from "./services/artifact-service.js";
import { BlockerService } from "./services/blocker-service.js";
import { ConversationService } from "./services/conversation-service.js";
import { DagService } from "./services/dag-service.js";
import { GateService } from "./services/gate-service.js";
import { LockService } from "./services/lock-service.js";
import { McpDispatcher } from "./services/mcp-dispatcher.js";
import { MemberService } from "./services/member-service.js";
import { ProjectService } from "./services/project-service.js";
import { RunnerService } from "./services/runner-service.js";
import { SchedulerService } from "./services/scheduler-service.js";
import { seedBuiltInStudioPresets } from "./services/seed-presets.js";
import { SkillService } from "./services/skill-service.js";
import { TaskService } from "./services/task-service.js";

const MAX_ARTIFACT_UPLOAD_BYTES = 256 * 1024 * 1024;

export interface BuiltServer {
  app: FastifyInstance;
  wsHub: WsHub;
  db: Database.Database;
  transcriptCoalescer: TranscriptCoalescer;
  close: () => Promise<void>;
}

/** 组装完整 GameStudio NAS 控制面服务（SQLite WAL + 全套领域服务 + Fastify HTTP + WebSocket Hub） */
export async function buildServer(config: ServerConfig): Promise<BuiltServer> {
  const db = openDatabase(config.dataDir);
  try {
    runMigrations(db);

    const authService = new AuthService(db, config);
    const adminUserId = authService.ensureDefaultAdmin();
    const { producerMemberId } = seedBuiltInStudioPresets(db, adminUserId);

    const revocationSet = new TaskTokenRevocationSet(config.taskTokenTtlSec);
    const projectService = new ProjectService(db);
    const runnerService = new RunnerService(db);
    const skillService = new SkillService(db);
    const memberService = new MemberService(db);
    const dagService = new DagService(db);

    const wsHubRef: { current: WsHub | null } = { current: null };

    const lockService = new LockService(db, {
      config,
      onLockRevoked: (revoked) => {
        wsHubRef.current?.handleLockRevoked(revoked);
      },
    });

    const taskService = new TaskService(db, {
      dagService,
      memberService,
      revocationSet,
      onEpicNeedsFinalGate: (info) => {
        wsHubRef.current?.handleEpicNeedsFinalGate(info);
      },
    });

    const schedulerService = new SchedulerService(db, {
      taskService,
      dagService,
      projectService,
      runnerService,
      skillService,
      memberService,
      revocationSet,
      config,
      acquireStaticLocks: ({
        runnerId,
        projectId,
        taskId,
        runId,
        requiredLocks,
        projectPriority,
        taskPriority,
      }) => {
        let allAcquired = true;
        for (const lockSpec of requiredLocks) {
          const scope = lockSpec.startsWith("host:") ? "host" : "project";
          const res = lockService.acquireLock({
            runnerId,
            projectId,
            taskId,
            runId,
            scope,
            resourceName: lockSpec,
            projectPriority,
            taskPriority,
          });
          if (res.status !== "acquired") {
            allAcquired = false;
          }
        }
        return allAcquired;
      },
    });

    const blockerService = new BlockerService(db, { taskService });

    const gateService = new GateService(db, {
      taskService,
      dagService,
      lockService,
      revocationSet,
      onEpicNeedsFinalGate: (info) => {
        wsHubRef.current?.handleEpicNeedsFinalGate(info);
      },
    });

    const artifactService = new ArtifactService(db, { config });

    const conversationService = new ConversationService(db, {
      taskService,
      memberService,
      projectService,
      runnerService,
      skillService,
      blockerService,
      revocationSet,
      config,
    });

    const mcpDispatcher = new McpDispatcher(db, {
      taskService,
      dagService,
      schedulerService,
      lockService,
      blockerService,
      gateService,
      artifactService,
      conversationService,
      memberService,
      projectService,
      revocationSet,
      config,
    });

    const transcriptCoalescer = new TranscriptCoalescer(
      db,
      config.transcriptFlushIntervalMs,
    );

    const wsHub = new WsHub({
      config,
      db,
      authService,
      projectService,
      runnerService,
      skillService,
      taskService,
      schedulerService,
      lockService,
      blockerService,
      gateService,
      artifactService,
      conversationService,
      mcpDispatcher,
      revocationSet,
      transcriptCoalescer,
    });
    wsHubRef.current = wsHub;

    const app = fastify({ logger: false });
    await app.register(fastifyCookie);
    await app.register(fastifyMultipart, {
      limits: {
        fileSize: config.maxArtifactUploadBytes ?? MAX_ARTIFACT_UPLOAD_BYTES,
        files: 20,
        fields: 50,
      },
    });

    registerErrorHandler(app);

    const ctx: AppContext = {
      config,
      db,
      producerMemberId,
      authService,
      revocationSet,
      projectService,
      runnerService,
      skillService,
      memberService,
      dagService,
      taskService,
      schedulerService,
      lockService,
      blockerService,
      gateService,
      artifactService,
      conversationService,
      mcpDispatcher,
      transcriptCoalescer,
      wsHub,
    };

    app.get("/healthz", async () => {
      db.prepare("SELECT 1").get();
      const onlineCount = (
        db
          .prepare("SELECT COUNT(*) AS count FROM runners WHERE status = 'online'")
          .get() as { count: number }
      ).count;

      return {
        status: "ok",
        uptimeSec: Math.floor(process.uptime()),
        runnersOnline: onlineCount,
      };
    });

    await registerAuthRoutes(app, ctx);
    await registerProjectRoutes(app, ctx);
    await registerCatalogRoutes(app, ctx);
    await registerTaskRoutes(app, ctx);
    await registerInboxRoutes(app, ctx);
    await registerArtifactRoutes(app, ctx);

    wsHub.attachToServer(app.server);

    let closePromise: Promise<void> | null = null;
    const close = (): Promise<void> => {
      if (!closePromise) {
        closePromise = (async () => {
          await wsHub.close();
          await app.close();
          if (db.open) {
            db.close();
          }
        })();
      }
      return closePromise;
    };

    return {
      app,
      wsHub,
      db,
      transcriptCoalescer,
      close,
    };
  } catch (err) {
    if (db.open) {
      db.close();
    }
    throw err;
  }
}
