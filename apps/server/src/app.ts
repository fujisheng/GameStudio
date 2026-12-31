import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fastifyCookie from "@fastify/cookie";
import fastifyMultipart from "@fastify/multipart";
import type Database from "better-sqlite3";
import fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from "fastify";
import {
  DEFAULT_MEMBER_RUNTIME_POLICY,
  ModelDegradationNoticeSchema,
  TokenEconomyModeSchema,
  isBotMemberKind,
  mapLegacyBiasToDispatchStrategy,
  redactSensitiveText,
  resolveEntryRoleTier,
  resolveEntrySupportedCapabilities,
  resolveMemberRuntimePolicy,
  type BotReplyPolicy,
  type ServerToWebEvent,
} from "@gamestudio/protocol";
import { AuthService } from "./auth/auth-service.js";
import { LocalDesktopAuthManager } from "./auth/local-desktop-auth.js";
import { TaskTokenRevocationSet } from "./auth/tokens.js";
import type { ServerConfig } from "./config.js";
import { countPendingMigrations, openDatabase, runMigrations } from "./db/database.js";
import {
  configureDefaultLocalDiagnosticLogger,
  type LocalDiagnosticLogger,
  type LocalDiagnosticLoggerOptions,
} from "./diagnostics/index.js";
import {
  registerErrorHandler,
  resolveAllowedCorsOrigin,
  type AppContext,
} from "./http/middleware.js";
import { registerArtifactRoutes } from "./http/routes/artifacts.routes.js";
import { registerAuthRoutes } from "./http/routes/auth.routes.js";
import { registerBlueprintRoutes } from "./http/routes/blueprints.routes.js";
import { registerCatalogRoutes } from "./http/routes/catalog.routes.js";
import { registerDiscussionRoutes } from "./http/routes/discussions.routes.js";
import { registerInboxRoutes } from "./http/routes/inbox.routes.js";
import { registerDispatchRoutes } from "./http/routes/dispatch.routes.js";
import { registerLanDiscoveryRoutes } from "./http/routes/lan-discovery.routes.js";
import { registerRelayRoutes } from "./http/routes/relay.routes.js";
import { registerUpdateRoutes } from "./http/routes/updates.routes.js";
import { registerProjectRoutes } from "./http/routes/projects.routes.js";
import { registerPluginRoutes } from "./http/routes/plugins.routes.js";
import { registerOnboardingRoutes } from "./http/routes/onboarding.routes.js";
import { registerOrgRoutes } from "./http/routes/org.routes.js";
import { registerStudioRoutes } from "./http/routes/studio.routes.js";
import { registerSearchRoutes } from "./http/routes/search.routes.js";
import { registerTaskRoutes } from "./http/routes/tasks.routes.js";
import { registerUserRoutes } from "./http/routes/users.routes.js";
import { registerWorkflowRoutes } from "./http/routes/workflows.routes.js";
import { TranscriptCoalescer } from "./realtime/transcript-buffer.js";
import { WsHub } from "./realtime/ws-hub.js";
import { RelayService } from "./relay/relay-service.js";
import { ArtifactService } from "./services/artifact-service.js";
import { BlockerService } from "./services/blocker-service.js";
import { BlueprintService } from "./services/blueprint-service.js";
import { ConversationService } from "./services/conversation-service.js";
import { DagService } from "./services/dag-service.js";
import { DiscussionService } from "./services/discussion-service.js";
import { DispatcherService } from "./services/dispatcher-service.js";
import { GateService } from "./services/gate-service.js";
import { InboxReadStateService } from "./services/inbox-read-state-service.js";
import { LockService } from "./services/lock-service.js";
import { McpDispatcher } from "./services/mcp-dispatcher.js";
import { MemberService } from "./services/member-service.js";
import { MemberIdentityService } from "./org/member-identity-service.js";
import { OrgSettingsService } from "./org/org-settings-service.js";
import { MemberOrgAclService } from "./org/member-org-acl.js";
import { MemberTemplateService } from "./org/member-template-service.js";
import { WorkItemService } from "./org/work-item-service.js";
import { BoardTimelineService } from "./org/board-timeline-service.js";
import { MemberProfileService } from "./org/member-profile-service.js";
import { MemoryFreshnessService } from "./org/memory-freshness-service.js";
import { OrgMessageBus } from "./org/org-message-bus.js";
import { getOrgScopedTables, isGlobalOrgScopeId } from "./org/org-scope.js";
import { DirectorDigestService } from "./org/director-digest-service.js";
import { OrgGraphService } from "./org/org-graph-service.js";
import { OrgGuardrailService } from "./org/org-guardrail-service.js";
import { MemberReadContextGateway } from "./org/member-read-context-gateway.js";
import { GsorgToolExecutor } from "./org/gsorg-tool-executor.js";
import {
  AcpBotDriver,
  BotTurnRunner,
  type BotDriver,
} from "./org/bot-turn-runner.js";
import { StudioMemberService } from "./org/studio-member-service.js";
import { OrgAutomationService } from "./org/org-automation-service.js";
import { OrgExternalChannelService } from "./org/org-external-channel-service.js";
import { OrgBridgeService, type OrcaCommandRunner } from "./org/org-bridge-service.js";
import type { AgentRuntimeDriver } from "./scheduling/runtime-driver.js";
import type { SchedulingTicket } from "./scheduling/types.js";
import {
  SchedulingOrchestrator,
  shouldEnableStartupWarmup,
  type SchedulingResilienceOptions,
} from "./scheduling/scheduling-orchestrator.js";
import {
  createBatchTicketsForMember,
  createDirectTicketForMember,
  createExplorePlanForMember,
  messageTicketForMember,
  retryTicketForMember,
  stopTicketForMember,
} from "./scheduling/orchestrator/harness-workers.js";
import {
  reconcileChatAndTaskRuntimeState,
  type StateReconciliationResult,
} from "./scheduling/state-reconciler.js";
import { ProjectService } from "./services/project-service.js";
import { RunnerService } from "./services/runner-service.js";
import { SchedulerService } from "./services/scheduler-service.js";
import {
  seedBuiltInCapabilitiesAndWorkflows,
  seedBuiltInStudioPresets,
} from "./services/seed-presets.js";
import { SkillService } from "./services/skill-service.js";
import { CapabilityRunnerService } from "./services/capability-runner-service.js";
import {
  listAllBoundProjectWorkspaceRoots,
  resolveWorkspaceRootForProjectDb,
} from "./services/gamestudio-paths.js";
import { createBuiltinSubscriptionQuotaProbes } from "./services/subscription-quota-probes.js";
import {
  SubscriptionUsageService,
  type SubscriptionQuotaProbe,
} from "./services/subscription-usage-service.js";
import { LanDiscoveryResponder } from "./services/lan-discovery-service.js";
import { LanPairingService } from "./services/lan-pairing-service.js";
import { TaskService } from "./services/task-service.js";
import { StudioPluginService } from "./services/studio-plugin-service.js";
import { UnityPreviewService } from "./services/unity-preview-service.js";
import { StudioPluginHost } from "./plugins/host.js";
import { registerLocalServerPlugins } from "./plugins/index.js";
import { UpdateDistributionService } from "./services/update-distribution-service.js";
import { SystemFontsService } from "./services/system-fonts-service.js";
import { OnboardingService } from "./services/onboarding-service.js";
import { WorkflowService } from "./services/workflow-service.js";

const MAX_ARTIFACT_UPLOAD_BYTES = 256 * 1024 * 1024;
const RESIDENT_HIBERNATE_SWEEP_INTERVAL_MS = 5 * 60_000;

export interface PeriodicMaintenanceSweepResult {
  hibernatedSessionCount: number;
  evictedResidentDriver: boolean;
  cleanedWorktreeTicketIds: string[];
  skippedWorktreeCount: number;
  stateReconciliation?: StateReconciliationResult;
}

const STATIC_MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

const NO_CACHE_STATIC_FILES = new Set<string>([
  "index.html",
  "sw.js",
  "manifest.webmanifest",
  "build-meta.json",
  "icon.svg",
]);

interface WebBuildMetaInfo {
  buildId: string | null;
  builtAt: string | null;
  builtAtMs: number | null;
}

function readWebBuildMeta(webDistDir: string | null): WebBuildMetaInfo {
  if (!webDistDir) {
    return { buildId: null, builtAt: null, builtAtMs: null };
  }
  const metaPath = path.join(webDistDir, "build-meta.json");
  if (!fs.existsSync(metaPath)) {
    return { buildId: null, builtAt: null, builtAtMs: null };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(metaPath, "utf8")) as {
      buildId?: unknown;
      builtAt?: unknown;
    };
    const buildId =
      typeof raw.buildId === "string" && raw.buildId.trim()
        ? raw.buildId.trim()
        : null;
    const builtAt =
      typeof raw.builtAt === "string" && raw.builtAt.trim()
        ? raw.builtAt.trim()
        : null;
    const parsedMs = builtAt ? Date.parse(builtAt) : NaN;
    const builtAtMs = Number.isFinite(parsedMs) ? parsedMs : null;
    return { buildId, builtAt, builtAtMs };
  } catch {
    return { buildId: null, builtAt: null, builtAtMs: null };
  }
}

function detectServerRuntimeMode(
  serverDistDir: string,
  monorepoRoot: string,
): "repo_dev" | "bundled_desktop" | "standalone" {
  const explicit = process.env.GAMESTUDIO_SERVER_RUNTIME_MODE?.trim();
  if (
    explicit === "repo_dev" ||
    explicit === "bundled_desktop" ||
    explicit === "standalone"
  ) {
    return explicit;
  }
  if (
    fs.existsSync(path.join(monorepoRoot, "apps", "server", "src")) &&
    fs.existsSync(path.join(monorepoRoot, "package.json"))
  ) {
    return "repo_dev";
  }
  const normalized = serverDistDir.replace(/\\/g, "/");
  if (
    normalized.includes("/server-runtime") ||
    normalized.includes(".app/Contents/Resources")
  ) {
    return "bundled_desktop";
  }
  return "standalone";
}

function safeStatMtimeMs(filePath: string): number | null {
  try {
    return fs.statSync(filePath).mtimeMs;
  } catch {
    return null;
  }
}

const SOURCE_DRIFT_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".mjs",
  ".css",
  ".sql",
  ".json",
]);

function scanNewestSourceMtimeMs(dir: string, maxDepth = 5, depth = 0): number {
  if (depth > maxDepth || !fs.existsSync(dir)) {
    return 0;
  }
  let newest = 0;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    if (
      entry.name === "node_modules" ||
      entry.name === "dist" ||
      entry.name === ".git"
    ) {
      continue;
    }
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const childNewest = scanNewestSourceMtimeMs(fullPath, maxDepth, depth + 1);
      if (childNewest > newest) {
        newest = childNewest;
      }
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!SOURCE_DRIFT_EXTENSIONS.has(ext)) {
        continue;
      }
      const mtime = safeStatMtimeMs(fullPath) ?? 0;
      if (mtime > newest) {
        newest = mtime;
      }
    }
  }
  return newest;
}

export interface SourceAheadDriftResult {
  serverSourceAhead: boolean;
  webSourceAhead: boolean;
}

/** 检测源码目录是否已有比当前已加载 dist 产物更新的改动（用于自举合入后未重新构建的场景） */
export function detectSourceAheadOfDist(params: {
  loadedServerMtimeMs: number | null;
  serverSrcDirs: ReadonlyArray<string>;
  webSrcDir: string | null;
  webDistDir: string | null;
  toleranceMs?: number;
}): SourceAheadDriftResult {
  const tolerance = params.toleranceMs ?? 1500;
  let serverSourceAhead = false;
  if (params.loadedServerMtimeMs && params.serverSrcDirs.length > 0) {
    let newestServerSrc = 0;
    for (const dir of params.serverSrcDirs) {
      const m = scanNewestSourceMtimeMs(dir);
      if (m > newestServerSrc) {
        newestServerSrc = m;
      }
    }
    serverSourceAhead = newestServerSrc > params.loadedServerMtimeMs + tolerance;
  }

  let webSourceAhead = false;
  if (params.webSrcDir && params.webDistDir) {
    const webMetaMtime =
      safeStatMtimeMs(path.join(params.webDistDir, "build-meta.json")) ??
      safeStatMtimeMs(path.join(params.webDistDir, "index.html"));
    if (webMetaMtime) {
      const newestWebSrc = scanNewestSourceMtimeMs(params.webSrcDir);
      webSourceAhead = newestWebSrc > webMetaMtime + tolerance;
    }
  }

  return { serverSourceAhead, webSourceAhead };
}

function isReservedServerPath(pathname: string): boolean {
  return (
    pathname === "/api" ||
    pathname.startsWith("/api/") ||
    pathname === "/ws" ||
    pathname.startsWith("/ws/") ||
    pathname === "/sandbox" ||
    pathname.startsWith("/sandbox/") ||
    pathname === "/healthz" ||
    pathname.startsWith("/healthz/")
  );
}

function hasRawTraversalPattern(rawPathname: string): boolean {
  return (
    rawPathname.includes("\0") ||
    rawPathname.includes("..") ||
    /%2e%2e/i.test(rawPathname) ||
    rawPathname.includes("\\") ||
    /%5c/i.test(rawPathname)
  );
}

function hasUnsafeDecodedSegment(decodedPathname: string): boolean {
  if (
    decodedPathname.includes("\0") ||
    decodedPathname.includes("..") ||
    decodedPathname.includes("\\") ||
    /[\x00-\x1f]/.test(decodedPathname)
  ) {
    return true;
  }
  const segments = decodedPathname.split("/");
  return segments.some((seg) => seg === "." || seg === "..");
}

function resolveStaticMimeType(absPath: string): string {
  const ext = path.extname(absPath).toLowerCase();
  return STATIC_MIME_BY_EXT[ext] ?? "application/octet-stream";
}

function resolveStaticCacheControl(relPath: string, absPath: string): string {
  const ext = path.extname(absPath).toLowerCase();
  if (NO_CACHE_STATIC_FILES.has(relPath) || ext === ".html") {
    return "no-cache";
  }
  if (relPath.startsWith("assets/")) {
    return "public, max-age=31536000, immutable";
  }
  return "public, max-age=3600";
}

function sendStaticAssetFile(
  req: FastifyRequest,
  reply: FastifyReply,
  absPath: string,
  relPath: string,
  handleHeadDirectly = false,
): FastifyReply {
  const stat = fs.statSync(absPath);
  reply.removeHeader("set-cookie");
  reply.header("Content-Type", resolveStaticMimeType(absPath));
  reply.header("Content-Length", String(stat.size));
  reply.header("X-Content-Type-Options", "nosniff");
  reply.header("Cache-Control", resolveStaticCacheControl(relPath, absPath));
  if (handleHeadDirectly && req.method === "HEAD") {
    return reply.status(200).send(null);
  }
  return reply.status(200).send(fs.createReadStream(absPath));
}

function sendNotFoundJson(
  req: FastifyRequest,
  reply: FastifyReply,
  pathname: string,
  message = `Route ${req.method} ${pathname} not found`,
): FastifyReply {
  return reply.status(404).send({
    error: {
      code: "NOT_FOUND",
      message,
    },
  });
}

function resolveLiveWebDist(webDistDir: string | null): {
  realWebDistDir: string;
  realIndexHtmlPath: string;
} | null {
  if (!webDistDir) return null;
  const indexCandidate = path.join(webDistDir, "index.html");
  try {
    if (
      !fs.existsSync(webDistDir) ||
      !fs.existsSync(indexCandidate) ||
      !fs.statSync(indexCandidate).isFile()
    ) {
      return null;
    }
    const realWebDistDir = fs.realpathSync(webDistDir);
    const realIndexHtmlPath = fs.realpathSync(path.join(realWebDistDir, "index.html"));
    return { realWebDistDir, realIndexHtmlPath };
  } catch {
    return null;
  }
}

function registerStaticSpaAndNotFound(
  app: FastifyInstance,
  webDistDir: string | null,
): void {
  if (webDistDir) {
    app.get("/", async (req, reply) => {
      const live = resolveLiveWebDist(webDistDir);
      if (!live) {
        return sendNotFoundJson(req, reply, "/");
      }
      return sendStaticAssetFile(req, reply, live.realIndexHtmlPath, "index.html", false);
    });
  }

  app.setNotFoundHandler(async (req, reply) => {
    const rawUrl = req.raw.url ?? req.url;
    const rawPathname = rawUrl.split("?")[0]?.split("#")[0] ?? "/";

    if (isReservedServerPath(rawPathname)) {
      return sendNotFoundJson(req, reply, rawPathname);
    }

    const live = resolveLiveWebDist(webDistDir);
    if (!live) {
      return sendNotFoundJson(req, reply, rawPathname);
    }
    const { realWebDistDir, realIndexHtmlPath } = live;

    if (req.method !== "GET" && req.method !== "HEAD") {
      return sendNotFoundJson(req, reply, rawPathname);
    }

    if (hasRawTraversalPattern(rawPathname)) {
      reply.removeHeader("set-cookie");
      return reply.status(400).send({
        error: {
          code: "INVALID_PATH",
          message: "Path traversal rejected",
        },
      });
    }

    let decodedPathname: string;
    try {
      decodedPathname = decodeURIComponent(rawPathname);
    } catch {
      reply.removeHeader("set-cookie");
      return reply.status(400).send({
        error: {
          code: "INVALID_PATH",
          message: "Malformed request path",
        },
      });
    }

    if (isReservedServerPath(decodedPathname)) {
      return sendNotFoundJson(req, reply, rawPathname);
    }

    if (hasUnsafeDecodedSegment(decodedPathname)) {
      reply.removeHeader("set-cookie");
      return reply.status(400).send({
        error: {
          code: "INVALID_PATH",
          message: "Path traversal rejected",
        },
      });
    }

    const rel = decodedPathname.replace(/^\/+/, "");
    const targetAbs = path.resolve(realWebDistDir, rel);
    if (
      targetAbs !== realWebDistDir &&
      !targetAbs.startsWith(realWebDistDir + path.sep)
    ) {
      reply.removeHeader("set-cookie");
      return reply.status(400).send({
        error: {
          code: "INVALID_PATH",
          message: "Path escapes static root",
        },
      });
    }

    if (rel.length > 0 && fs.existsSync(targetAbs)) {
      const realTarget = fs.realpathSync(targetAbs);
      if (
        realTarget !== realWebDistDir &&
        !realTarget.startsWith(realWebDistDir + path.sep)
      ) {
        reply.removeHeader("set-cookie");
        return reply.status(400).send({
          error: {
            code: "INVALID_PATH",
            message: "Path escapes static root",
          },
        });
      }
      if (fs.statSync(realTarget).isFile()) {
        return sendStaticAssetFile(req, reply, realTarget, rel, true);
      }
    }

    if (rel === "assets" || rel.startsWith("assets/")) {
      return sendNotFoundJson(
        req,
        reply,
        rawPathname,
        `Asset '${rawPathname}' not found`,
      );
    }

    return sendStaticAssetFile(req, reply, realIndexHtmlPath, "index.html", true);
  });
}

export interface BuildServerOptions {
  runtimeDriver?: AgentRuntimeDriver;
  botDriver?: BotDriver;
  channelFetchImpl?: typeof fetch;
  orcaCommandRunner?: OrcaCommandRunner;
  schedulingOptions?: SchedulingResilienceOptions;
  subscriptionQuotaProbes?: SubscriptionQuotaProbe[];
  enableStartupWarmup?: boolean;
  onRequestServerRestart?: import("./http/middleware.js").ServerRestartHook;
  runSelfRebuild?: import("./http/middleware.js").SelfRebuildHook;
  serverRuntimeMode?: "repo_dev" | "bundled_desktop" | "standalone";
  localDiagnosticLoggerOptions?: LocalDiagnosticLoggerOptions;
  pluginOptions?: Record<string, unknown>;
  /** 延迟启动调度编排与后台恢复，供 CLI 入口在 `app.listen()` 成功绑端口后再启动（避免 EADDRINUSE 写脏活库） */
  deferBackgroundStart?: boolean;
  /** 可选覆盖常驻会话空闲休眠扫描周期（毫秒，默认 5 分钟），便于测试验证 */
  residentHibernateSweepIntervalMs?: number;
}

export interface BuiltServer {
  app: FastifyInstance;
  ctx: AppContext;
  wsHub: WsHub;
  db: Database.Database;
  localDesktopAuth: LocalDesktopAuthManager;
  localDiagnosticLogger: LocalDiagnosticLogger;
  transcriptCoalescer: TranscriptCoalescer;
  dispatcherService: DispatcherService;
  schedulingOrchestrator: SchedulingOrchestrator;
  relayService: RelayService;
  lanPairingService: LanPairingService;
  lanDiscoveryResponder: LanDiscoveryResponder | null;
  startBackgroundServices: () => Promise<void>;
  startLanDiscovery: () => Promise<void>;
  runPeriodicMaintenanceSweep: (options?: {
    now?: number;
  }) => Promise<PeriodicMaintenanceSweepResult>;
  close: () => Promise<void>;
}

/** 组装完整 GameStudio NAS 控制面服务（SQLite WAL + 全套领域服务 + Fastify HTTP + WebSocket Hub） */
export async function buildServer(
  config: ServerConfig,
  options?: BuildServerOptions,
): Promise<BuiltServer> {
  const serverModulePath = fileURLToPath(import.meta.url);
  const serverDistDir = path.dirname(serverModulePath);
  const monorepoRoot = path.resolve(serverDistDir, "../../..");
  const serverRuntimeMode =
    options?.serverRuntimeMode ??
    detectServerRuntimeMode(serverDistDir, monorepoRoot);
  const localDiagnosticLogger = configureDefaultLocalDiagnosticLogger({
    dataDir: config.dataDir,
    serverRuntimeMode,
    ...(options?.localDiagnosticLoggerOptions ?? {}),
  });
  const db = openDatabase(config.dataDir);
  let cleanupApp: FastifyInstance | null = null;
  let cleanupLocalDesktopAuth: LocalDesktopAuthManager | null = null;
  let cleanupLanDiscovery: LanDiscoveryResponder | null = null;
  let cleanupRelay: RelayService | null = null;
  let cleanupWsHub: WsHub | null = null;
  let cleanupOrchestrator: SchedulingOrchestrator | null = null;
  let cleanupDispatcher: DispatcherService | null = null;
  let cleanupUnityPreview: UnityPreviewService | null = null;
  let cleanupPluginHost: StudioPluginHost | null = null;
  let cleanupSubscriptionUsage: SubscriptionUsageService | null = null;
  let cleanupMemorySweepTimer: ReturnType<typeof setInterval> | null = null;
  let cleanupAutomationSweepTimer: ReturnType<typeof setInterval> | null = null;
  let cleanupResidentHibernateTimer: ReturnType<typeof setInterval> | null = null;
  let serverClosing = false;
  try {
    runMigrations(db);

    const authService = new AuthService(db, config);
    const localDesktopAuth = new LocalDesktopAuthManager({
      dataDir: config.dataDir,
    });
    cleanupLocalDesktopAuth = localDesktopAuth;
    const adminUserId = authService.ensureDefaultAdmin();
    const { producerMemberId } = seedBuiltInStudioPresets(db, adminUserId);

    const revocationSet = new TaskTokenRevocationSet(config.taskTokenTtlSec);
    const projectService = new ProjectService(db);
    const runnerService = new RunnerService(db);
    const skillService = new SkillService(db);
    const capabilityRunnerService = new CapabilityRunnerService(skillService, {
      runsRoot: path.join(config.dataDir, "capability-runs"),
      resolveProjectWorkspaceRoot: (projectId) =>
        resolveWorkspaceRootForProjectDb(db, projectId),
      listProjectWorkspaceRoots: () => listAllBoundProjectWorkspaceRoots(db),
    });
    const memberService = new MemberService(db);
    const memberIdentityService = new MemberIdentityService(db);
    const orgSettingsService = new OrgSettingsService(db);
    const memberOrgAclService = new MemberOrgAclService(db, authService, memberIdentityService);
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

    seedBuiltInCapabilitiesAndWorkflows(db);

    const workflowService = new WorkflowService(db, {
      skillService,
      taskService,
      dagService,
      gateService,
    });

    const discussionService = new DiscussionService(db, {
      config,
      skillService,
      taskService,
      workflowService,
    });

    const blueprintService = new BlueprintService(db, {
      config,
      projectService,
      skillService,
      taskService,
      workflowService,
      discussionService,
    });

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
      discussionService,
      blueprintService,
      mcpDispatcher,
      revocationSet,
      transcriptCoalescer,
    });
    wsHubRef.current = wsHub;
    cleanupWsHub = wsHub;

    const app = fastify({ logger: false, forceCloseConnections: true });
    cleanupApp = app;
    await app.register(fastifyCookie);
    await app.register(fastifyMultipart, {
      limits: {
        fileSize: config.maxArtifactUploadBytes ?? MAX_ARTIFACT_UPLOAD_BYTES,
        files: 200,
        fields: 50,
      },
    });

    registerErrorHandler(app);

    app.addHook("onRequest", async (req, reply) => {
      const origin =
        typeof req.headers.origin === "string" ? req.headers.origin : undefined;
      const allowedOrigin = resolveAllowedCorsOrigin(
        origin,
        process.env.STUDIO_ALLOWED_ORIGINS,
      );
      if (allowedOrigin) {
        reply.header("Access-Control-Allow-Origin", allowedOrigin);
        reply.header("Access-Control-Allow-Private-Network", "true");
        reply.header("Vary", "Origin");
        reply.header("Access-Control-Allow-Credentials", "true");
        reply.header(
          "Access-Control-Allow-Headers",
          "Content-Type, Authorization, X-GameStudio-Client, X-Relay-Token",
        );
        reply.header(
          "Access-Control-Allow-Methods",
          "GET, POST, PATCH, PUT, DELETE, OPTIONS",
        );
        reply.header("Access-Control-Max-Age", "7200");
        if (req.method === "OPTIONS") {
          return reply.status(204).send();
        }
      }
    });

    const broadcastDispatchUpdate = (projectId: string) => {
      wsHubRef.current?.broadcastToWeb(projectId, {
        type: "dispatch.updated",
        projectId,
        ts: Date.now(),
      });
    };

    const broadcastWorkerStream = (
      projectId: string,
      payload: {
        ticketId: string;
        assignmentId?: string | null;
        entry: Parameters<
          NonNullable<
            import("./scheduling/scheduling-orchestrator.js").SchedulingOrchestratorDeps["onBroadcastWorkerStream"]
          >
        >[1]["entry"];
        liveActivity?: Parameters<
          NonNullable<
            import("./scheduling/scheduling-orchestrator.js").SchedulingOrchestratorDeps["onBroadcastWorkerStream"]
          >
        >[1]["liveActivity"];
        telemetry?: Parameters<
          NonNullable<
            import("./scheduling/scheduling-orchestrator.js").SchedulingOrchestratorDeps["onBroadcastWorkerStream"]
          >
        >[1]["telemetry"];
      },
    ) => {
      wsHubRef.current?.broadcastToWeb(projectId, {
        type: "worker.stream",
        projectId,
        ticketId: payload.ticketId,
        assignmentId: payload.assignmentId ?? null,
        entry: payload.entry,
        liveActivity: payload.liveActivity ?? null,
        telemetry: payload.telemetry ?? null,
        ts: Date.now(),
      });
    };

    const broadcastStudioDispatchUpdate = (affectedProjectIds?: string[]) => {
      wsHubRef.current?.broadcastToWeb(null, {
        type: "studio_dispatch.updated",
        scope: "global",
        ...(affectedProjectIds && affectedProjectIds.length > 0
          ? { affectedProjectIds }
          : {}),
        ts: Date.now(),
      });
    };

    const broadcastOrgThreadEvent = (
      projectId: string,
      threadId: string | null | undefined,
      ev: ServerToWebEvent,
    ) => {
      const hub = wsHubRef.current;
      if (!hub) return;
      const orgTables = getOrgScopedTables(projectId);
      const normalizedThreadId = typeof threadId === "string" ? threadId.trim() : "";
      if (!normalizedThreadId) {
        hub.broadcastToWeb(orgTables.isGlobal ? null : projectId, ev);
        return;
      }
      let isPrivate = false;
      let participantIds: string[] = [];
      if (db.open) {
        try {
          const threadRow = db
            .prepare(
              `SELECT kind, is_private, participants_json FROM ${orgTables.orgThreads} WHERE id = ? LIMIT 1`,
            )
            .get(normalizedThreadId) as
            | { kind: string; is_private: number; participants_json: string }
            | undefined;
          if (threadRow && (threadRow.is_private === 1 || threadRow.kind === "dm")) {
            isPrivate = true;
            const parsed = JSON.parse(threadRow.participants_json);
            if (Array.isArray(parsed)) {
              participantIds = parsed.filter(
                (id): id is string => typeof id === "string" && id.trim().length > 0,
              );
            }
          }
        } catch {
          // Fall through to project broadcast on lookup error
        }
      }
      if (isPrivate) {
        if (participantIds.length === 0 || !db.open) return;
        const ph = participantIds.map(() => "?").join(", ");
        const userRows = db
          .prepare(
            `SELECT DISTINCT user_id FROM members
             WHERE id IN (${ph}) AND kind = 'human' AND user_id IS NOT NULL`,
          )
          .all(...participantIds) as Array<{ user_id: string }>;
        for (const u of userRows) {
          hub.broadcastToUser(u.user_id, ev);
        }
        return;
      }
      hub.broadcastToWeb(orgTables.isGlobal ? null : projectId, ev);
    };

    const broadcastOrgMessageCreated = (
      projectId: string,
      payload: {
        threadId: string;
        messageId: string;
        msgType: string;
        ts: number;
      },
    ) => {
      broadcastOrgThreadEvent(projectId, payload.threadId, {
        type: "org.message.created",
        projectId,
        threadId: payload.threadId,
        messageId: payload.messageId,
        msgType: payload.msgType,
        ts: Math.floor(payload.ts),
      });
    };

    const broadcastOrgMessageUpdated = (
      projectId: string,
      payload: {
        threadId: string;
        messageId: string;
        msgType: string;
        ts: number;
      },
    ) => {
      broadcastOrgThreadEvent(projectId, payload.threadId, {
        type: "org.message.updated",
        projectId,
        threadId: payload.threadId,
        messageId: payload.messageId,
        msgType: payload.msgType,
        ts: Math.floor(payload.ts),
      });
    };

    const enableStartupWarmup = shouldEnableStartupWarmup({
      explicit: options?.enableStartupWarmup,
      hasCustomDriver: Boolean(options?.runtimeDriver),
    });

    const schedulingOrchestrator = new SchedulingOrchestrator({
      config,
      db,
      projectService,
      skillService,
      driver: options?.runtimeDriver,
      onBroadcastDispatchUpdated: broadcastDispatchUpdate,
      onBroadcastStudioDispatchUpdated: broadcastStudioDispatchUpdate,
      onBroadcastOrgMessageCreated: broadcastOrgMessageCreated,
      onBroadcastOrgMessageUpdated: broadcastOrgMessageUpdated,
      onBroadcastWorkerStream: broadcastWorkerStream,
      onBroadcastExecutionTelemetry: (ev) => {
        wsHubRef.current?.broadcastToWeb(ev.projectId, ev);
      },
      enableStartupWarmup,
      ...options?.schedulingOptions,
    });
    cleanupOrchestrator = schedulingOrchestrator;
    let subscriptionUsageServiceRef: SubscriptionUsageService | null = null;
    let memberTemplateServiceRef: MemberTemplateService | null = null;
    let memberProfileServiceRef: MemberProfileService | null = null;
    let orgMessageBusRef: OrgMessageBus | null = null;
    let orgGraphServiceRef: OrgGraphService | null = null;
    let botTurnRunnerRef: BotTurnRunner | null = null;
    let orgAutomationServiceRef: OrgAutomationService | null = null;
    let orgExternalChannelServiceRef: OrgExternalChannelService | null = null;
    let memorySweepTimer: ReturnType<typeof setInterval> | null = null;
    let automationSweepTimer: ReturnType<typeof setInterval> | null = null;
    let residentHibernateTimer: ReturnType<typeof setInterval> | null = null;
    let residentHibernateSweepInFlight = false;
    let backgroundServicesStarted = false;

    const resolveResidentEvictIdleMs = (): number => {
      let minIdleMs = DEFAULT_MEMBER_RUNTIME_POLICY.residentIdleHibernateMs;
      if (!db.open) {
        return minIdleMs;
      }
      try {
        const rows = db
          .prepare(
            `SELECT DISTINCT token_economy_mode
             FROM project_org_configs
             WHERE token_economy_mode IS NOT NULL`,
          )
          .all() as Array<{ token_economy_mode: string | null }>;
        for (const row of rows) {
          const parsed = TokenEconomyModeSchema.safeParse(row.token_economy_mode);
          if (!parsed.success) continue;
          const idleMs = resolveMemberRuntimePolicy(parsed.data).residentIdleHibernateMs;
          if (idleMs < minIdleMs) {
            minIdleMs = idleMs;
          }
        }
      } catch {
        // Fallback safely to default balanced policy when config table is unavailable
      }
      return minIdleMs;
    };

    const runPeriodicMaintenanceSweep = async (sweepOptions?: {
      now?: number;
    }): Promise<PeriodicMaintenanceSweepResult> => {
      const result: PeriodicMaintenanceSweepResult = {
        hibernatedSessionCount: 0,
        evictedResidentDriver: false,
        cleanedWorktreeTicketIds: [],
        skippedWorktreeCount: 0,
      };
      if (serverClosing || !db.open || residentHibernateSweepInFlight) {
        return result;
      }
      const hasExplicitNow = typeof sweepOptions?.now === "number";
      const sweepNow = hasExplicitNow ? sweepOptions!.now! : Date.now();
      residentHibernateSweepInFlight = true;
      try {
        try {
          const residentSvc = botTurnRunnerRef?.getResidentSessionService();
          if (residentSvc) {
            const hibernated = hasExplicitNow
              ? residentSvc.hibernateIdleSessions(sweepNow)
              : residentSvc.hibernateIdleSessions();
            result.hibernatedSessionCount = hibernated.length;
          }
        } catch (err) {
          console.warn(
            "[app] Resident session DB hibernation sweep failed:",
            err instanceof Error ? err.message : String(err),
          );
        }
        const evictFn = schedulingOrchestrator.driver.evictIdleBotResidentSessions;
        if (typeof evictFn === "function") {
          try {
            const idleThresholdMs = resolveResidentEvictIdleMs();
            if (hasExplicitNow) {
              await evictFn.call(schedulingOrchestrator.driver, idleThresholdMs, sweepNow);
            } else {
              await evictFn.call(schedulingOrchestrator.driver, idleThresholdMs);
            }
            result.evictedResidentDriver = true;
          } catch (err) {
            console.warn(
              "[app] Resident ACP idle eviction sweep failed:",
              err instanceof Error ? err.message : String(err),
            );
          }
        }
        try {
          const expiredTickets =
            schedulingOrchestrator.engine.listExpiredWorktreeGcTickets(sweepNow);
          if (expiredTickets.length > 0) {
            const ticketsByProject = new Map<string, SchedulingTicket[]>();
            for (const ticket of expiredTickets) {
              const bucket = ticketsByProject.get(ticket.projectId);
              if (bucket) {
                bucket.push(ticket);
              } else {
                ticketsByProject.set(ticket.projectId, [ticket]);
              }
            }
            for (const [projectId, projectTickets] of ticketsByProject) {
              if (serverClosing || !db.open) break;
              try {
                const projectRoot = schedulingOrchestrator.resolveProjectRoot(projectId);
                if (!projectRoot || !fs.existsSync(projectRoot)) {
                  continue;
                }
                const gcRes =
                  await schedulingOrchestrator.worktrees.reconcileExpiredFailedWorktrees({
                    projectRoot,
                    tickets: projectTickets,
                    now: sweepNow,
                  });
                result.skippedWorktreeCount += gcRes.skipped.length;
                for (const ticketId of gcRes.removedTicketIds) {
                  schedulingOrchestrator.engine.markWorktreeCleaned(ticketId);
                  try {
                    schedulingOrchestrator.projectTicketState(ticketId);
                  } catch {
                    // Non-fatal projection refresh after worktree cleanup
                  }
                  result.cleanedWorktreeTicketIds.push(ticketId);
                }
              } catch (err) {
                console.warn(
                  `[app] Expired worktree TTL GC sweep failed for project ${projectId}:`,
                  err instanceof Error ? err.message : String(err),
                );
              }
            }
          }
        } catch (err) {
          console.warn(
            "[app] Expired worktree TTL GC listing failed:",
            err instanceof Error ? err.message : String(err),
          );
        }
        try {
          botTurnRunnerRef?.getMissionService().reconcileStaleUnboundOpenMissions({
            graceMs: 10 * 60_000,
            now: sweepNow,
          });
        } catch (err) {
          console.warn(
            "[app] Stale unbound open mission reconciliation sweep failed:",
            err instanceof Error ? err.message : String(err),
          );
        }
        try {
          result.stateReconciliation = reconcileChatAndTaskRuntimeState({
            db,
            telemetryTracker: schedulingOrchestrator.telemetryTracker,
            syncProjectThreadState: (pid) => schedulingOrchestrator.syncProjectThreadState(pid),
            syncGlobalThreadState: () => schedulingOrchestrator.syncGlobalThreadState(),
            now: sweepNow,
          });
        } catch (err) {
          console.warn(
            "[app] Chat/task canonical state reconciliation sweep failed:",
            err instanceof Error ? err.message : String(err),
          );
        }
      } finally {
        residentHibernateSweepInFlight = false;
      }
      return result;
    };

    const startBackgroundServices = async () => {
      if (backgroundServicesStarted) return;
      backgroundServicesStarted = true;
      botTurnRunnerRef?.recoverInterruptedBotTurns();
      try {
        botTurnRunnerRef?.getMissionService().reconcileStaleUnboundOpenMissions({
          graceMs: 60_000,
        });
      } catch (err) {
        console.warn(
          "[app] Startup stale unbound open mission cleanup failed:",
          err instanceof Error ? err.message : String(err),
        );
      }
      await schedulingOrchestrator.start();
      try {
        const reconciled = reconcileChatAndTaskRuntimeState({
          db,
          telemetryTracker: schedulingOrchestrator.telemetryTracker,
          syncProjectThreadState: (pid) => schedulingOrchestrator.syncProjectThreadState(pid),
          syncGlobalThreadState: () => schedulingOrchestrator.syncGlobalThreadState(),
        });
        if (reconciled.totalRepairedCount > 0) {
          console.info(
            `[app] Startup state reconciliation repaired ${reconciled.totalRepairedCount} record(s) (tickets=${reconciled.repairedTicketIds.length}, dispatch=${reconciled.repairedDispatchProjectIds.length}, requesters=${reconciled.repairedRequesterItemIds.length}, progress=${reconciled.repairedProgressItemIds.length})`,
          );
        }
      } catch (err) {
        console.warn(
          "[app] Startup chat/task state reconciliation failed:",
          err instanceof Error ? err.message : String(err),
        );
      }
      const hibernateIntervalMs = Math.max(
        10,
        Math.trunc(
          options?.residentHibernateSweepIntervalMs ??
            RESIDENT_HIBERNATE_SWEEP_INTERVAL_MS,
        ),
      );
      residentHibernateTimer = setInterval(() => {
        void runPeriodicMaintenanceSweep();
      }, hibernateIntervalMs);
      residentHibernateTimer.unref?.();
      cleanupResidentHibernateTimer = residentHibernateTimer;
      if (enableStartupWarmup) {
        subscriptionUsageServiceRef?.warmupInBackground();
        const sweepIntervalMs = Math.max(
          3600_000,
          orgSettingsService.getOrgSettings().memorySweepIntervalHours * 3600_000,
        );
        schedulingOrchestrator.enqueueOrgEffect(
          "memory_freshness_sweep",
          "studio:daily-sweep",
          { reason: "startup" },
          { delayMs: 60_000 },
        );
        memorySweepTimer = setInterval(() => {
          schedulingOrchestrator.enqueueOrgEffect(
            "memory_freshness_sweep",
            "studio:daily-sweep",
            { reason: "interval" },
          );
        }, sweepIntervalMs);
        memorySweepTimer.unref?.();
        cleanupMemorySweepTimer = memorySweepTimer;

        automationSweepTimer = setInterval(() => {
          schedulingOrchestrator.enqueueOrgEffect(
            "org_automation_tick",
            "studio:automation-sweep",
            { reason: "interval" },
          );
        }, 60_000);
        automationSweepTimer.unref?.();
        cleanupAutomationSweepTimer = automationSweepTimer;
      }
    };

    const dispatcherService = new DispatcherService({
      config,
      db,
      projectService,
      skillService,
      authService,
      schedulingOrchestrator,
      workflowService,
      onBroadcastDispatchUpdated: broadcastDispatchUpdate,
      onProjectCreated: (projectId, userId, orgTemplateSlug) => {
        const targetSlug =
          orgTemplateSlug === null
            ? "starter-blank"
            : orgTemplateSlug?.trim() ||
              orgSettingsService.getOrgSettings().defaultNewProjectOrgTemplateSlug ||
              "starter-solo";
        if (orgTemplateSlug !== undefined) {
          memberTemplateServiceRef?.applyOrgTemplate(projectId, targetSlug, {
            ownerUserId: userId,
          });
        } else {
          try {
            memberTemplateServiceRef?.applyOrgTemplate(projectId, targetSlug, {
              ownerUserId: userId,
            });
          } catch {
            // Fallback safely if studio default template was archived/removed
          }
        }
      },
    });
    schedulingOrchestrator.setProjectCreator((input, userId) =>
      dispatcherService.createCraftProject(input, userId),
    );
    const memberTemplateService = new MemberTemplateService(
      db,
      memberIdentityService,
      orgSettingsService,
      {
        onMemberUpdated: (projectId, memberId) => {
          wsHub.broadcastToWeb(isGlobalOrgScopeId(projectId) ? null : projectId, {
            type: "org.member.updated",
            projectId,
            memberId,
            ts: Date.now(),
          });
        },
        validateBotAddition: (projectId, additionalBots) => {
          orgGraphServiceRef?.validateBotAddition(projectId, additionalBots);
        },
        validateReportingChange: (projectId, memberId, reportsToMemberId) => {
          orgGraphServiceRef?.validateReportingChange(projectId, memberId, reportsToMemberId);
        },
        onBotMemberCreated: (projectId, memberId, template) => {
          memberProfileServiceRef?.ensureBotProfileForMember(memberId, template ? {
            behaviorProfile: template.behaviorProfile,
            charterMd: template.charterMd,
            neverRules: template.neverRules,
            readScope: template.readScope,
            memoryPolicy: template.memoryPolicy,
            turnModelPrefs: template.turnModelPrefs,
            dispatchPrefs: template.dispatchPrefs,
            recommendedSkillIds: template.recommendedSkillIds,
            autonomy: template.autonomy,
            budget: template.budget,
          } : undefined);
          if (template?.behaviorProfile === "coordinator") {
            orgMessageBusRef?.ensureHomeThread(projectId, memberId, "项目总管对话");
          }
        },
      },
    );
    memberTemplateServiceRef = memberTemplateService;
    schedulingOrchestrator.setProjectTeamOrchestrator({
      listTemplates: ({ projectId, kind, category }) => {
        const templates = memberTemplateService
          .listTemplates({
            ...(projectId ? { projectId } : {}),
            ...(kind ? { kind } : {}),
            ...(category ? { category } : {}),
          })
          .map((tpl) => ({
            id: tpl.id,
            slug: tpl.slug,
            name: tpl.name,
            kind: tpl.kind,
            category: tpl.category,
            description: tpl.description,
            defaultTitle: tpl.defaultTitle,
            behaviorProfile: tpl.behaviorProfile,
            avatar: tpl.avatar,
          }));
        const orgTemplates = memberTemplateService
          .listOrgTemplates(projectId ? { projectId } : undefined)
          .map((ot) => ({
            id: ot.id,
            slug: ot.slug,
            name: ot.name,
            description: ot.description,
            slots: ot.slots,
          }));
        return { templates, orgTemplates };
      },
      addProjectMember: (input) => {
        const tpl = memberTemplateService.getTemplate(
          input.templateIdOrSlug,
          input.projectId,
        );
        if (!tpl) {
          throw new Error(`Member template '${input.templateIdOrSlug}' not found`);
        }
        const existingMembers = memberTemplateService.listProjectOrgMembers(input.projectId);
        const targetDisplayName = (input.displayName?.trim() || tpl.name).toLowerCase();
        const duplicate = existingMembers.find(
          (m) =>
            m.enabled &&
            (m.sourceTemplateId === tpl.id ||
              (m.displayName ?? "").trim().toLowerCase() === targetDisplayName) &&
            (input.displayName
              ? (m.displayName ?? "").trim().toLowerCase() === targetDisplayName
              : m.sourceTemplateId === tpl.id),
        );
        if (duplicate) {
          return {
            created: false,
            alreadyExists: true,
            member: duplicate,
          };
        }
        const director = existingMembers.find((m) => m.orgRole === "director" && m.enabled);
        const owner = existingMembers.find((m) => m.orgRole === "owner" && m.enabled);
        const reportsToMemberId =
          input.reportsToMemberId ??
          (input.orgRole === "director" ? owner?.memberId : (director?.memberId ?? owner?.memberId));
        const created = memberTemplateService.instantiateMemberFromTemplate(input.projectId, {
          templateIdOrSlug: tpl.id,
          displayName: input.displayName,
          title: input.title,
          orgRole: input.orgRole,
          reportsToMemberId,
          avatar: input.avatar,
        });
        const updatedMembers = memberTemplateService.listProjectOrgMembers(input.projectId);
        const activeBotCount = updatedMembers.filter((m) => m.kind === "bot" && m.enabled).length;
        if (activeBotCount > 1) {
          orgSettingsService.updateProjectOrgConfig(input.projectId, { orgMode: "team" });
        }
        return {
          created: true,
          alreadyExists: false,
          member: created,
        };
      },
      bootstrapTeam: (input) => {
        const createdMembers: unknown[] = [];
        const skippedMembers: unknown[] = [];
        if (input.orgTemplateSlug?.trim()) {
          const fallbackOwner = input.authorUserId
            ? input.authorUserId
            : ((db
                .prepare("SELECT id FROM users ORDER BY created_at ASC LIMIT 1")
                .get() as { id: string } | undefined)?.id ?? "");
          if (!fallbackOwner) {
            throw new Error("No owner user available to apply org template");
          }
          const applied = memberTemplateService.applyOrgTemplate(
            input.projectId,
            input.orgTemplateSlug.trim(),
            { ownerUserId: fallbackOwner },
          );
          createdMembers.push(...applied.members);
        }
        if (Array.isArray(input.members)) {
          for (const spec of input.members) {
            const tpl = memberTemplateService.getTemplate(
              spec.templateIdOrSlug,
              input.projectId,
            );
            if (!tpl) {
              skippedMembers.push({
                templateIdOrSlug: spec.templateIdOrSlug,
                reason: "template_not_found",
              });
              continue;
            }
            const existingMembers = memberTemplateService.listProjectOrgMembers(input.projectId);
            const targetName = (spec.displayName?.trim() || tpl.name).toLowerCase();
            const duplicate = existingMembers.find(
              (m) =>
                m.enabled &&
                m.sourceTemplateId === tpl.id &&
                (!spec.displayName || (m.displayName ?? "").trim().toLowerCase() === targetName),
            );
            if (duplicate) {
              skippedMembers.push({
                templateIdOrSlug: spec.templateIdOrSlug,
                reason: "already_exists",
                memberId: duplicate.memberId,
              });
              continue;
            }
            const director = existingMembers.find((m) => m.orgRole === "director" && m.enabled);
            const owner = existingMembers.find((m) => m.orgRole === "owner" && m.enabled);
            const reportsToMemberId =
              spec.reportsToMemberId ??
              (spec.orgRole === "director" ? owner?.memberId : (director?.memberId ?? owner?.memberId));
            const created = memberTemplateService.instantiateMemberFromTemplate(input.projectId, {
              templateIdOrSlug: tpl.id,
              displayName: spec.displayName,
              title: spec.title,
              orgRole: spec.orgRole,
              reportsToMemberId,
              avatar: spec.avatar,
            });
            createdMembers.push(created);
          }
        }
        const finalMembers = memberTemplateService.listProjectOrgMembers(input.projectId);
        const activeBotCount = finalMembers.filter((m) => m.kind === "bot" && m.enabled).length;
        if (activeBotCount > 1) {
          orgSettingsService.updateProjectOrgConfig(input.projectId, { orgMode: "team" });
        }
        return {
          ok: true,
          createdCount: createdMembers.length,
          skippedCount: skippedMembers.length,
          createdMembers,
          skippedMembers,
          totalMembers: finalMembers.length,
        };
      },
    });
    const memberProfileService = new MemberProfileService(
      db,
      memberIdentityService,
      memberTemplateService,
      {
        onMemberUpdated: (projectId, memberId) => {
          wsHub.broadcastToWeb(isGlobalOrgScopeId(projectId) ? null : projectId, {
            type: "org.member.updated",
            projectId,
            memberId,
            ts: Date.now(),
          });
        },
      },
    );
    memberProfileServiceRef = memberProfileService;
    const memoryFreshnessService = new MemoryFreshnessService(
      db,
      memberProfileService,
      orgSettingsService,
    );
    const emitInboxUpdatedForUser = (userId: string) => {
      const user = authService.getUserById(userId);
      if (!user) return;
      const memberId = memberIdentityService.resolveMemberIdForUser(user, producerMemberId);
      const allowed = authService.getAccessibleProjectIds(user);
      const inbox = workItemService.listPersonalInbox(user, memberId, allowed);
      const unreadMentions = orgMessageBusRef?.countUnreadMentionsForUser(userId, memberId) ?? 0;
      wsHub.broadcastToUser(userId, {
        type: "org.inbox.updated",
        userId,
        unreadDecisions: inbox.unreadDecisions,
        unreadMentions,
        ts: Date.now(),
      });
    };
    const orgMessageBus = new OrgMessageBus(
      db,
      authService,
      memberIdentityService,
      memberTemplateService,
      memberProfileService,
      {
        onProjectMessageCreated: (projectId, payload) => {
          wsHub.broadcastToWeb(isGlobalOrgScopeId(projectId) ? null : projectId, {
            type: "org.message.created",
            projectId,
            threadId: payload.threadId,
            messageId: payload.messageId,
            msgType: payload.msgType,
            ts: payload.ts,
          });
        },
        onUserMessageCreated: (userId, payload) => {
          wsHub.broadcastToUser(userId, {
            type: "org.message.created",
            projectId: payload.projectId,
            threadId: payload.threadId,
            messageId: payload.messageId,
            msgType: payload.msgType,
            ts: payload.ts,
          });
        },
        onProjectMessageUpdated: (projectId, payload) => {
          wsHub.broadcastToWeb(isGlobalOrgScopeId(projectId) ? null : projectId, {
            type: "org.message.updated",
            projectId,
            threadId: payload.threadId,
            messageId: payload.messageId,
            msgType: payload.msgType,
            ts: payload.ts,
          });
        },
        onUserMessageUpdated: (userId, payload) => {
          wsHub.broadcastToUser(userId, {
            type: "org.message.updated",
            projectId: payload.projectId,
            threadId: payload.threadId,
            messageId: payload.messageId,
            msgType: payload.msgType,
            ts: payload.ts,
          });
        },
        onInboxUpdated: (userId) => {
          emitInboxUpdatedForUser(userId);
        },
        onBotWakeRequested: (payload) => {
          try {
            botTurnRunnerRef?.scheduleBotTurn({
              projectId: payload.projectId,
              memberId: payload.recipientMemberId,
              triggerKind: "message",
              triggerMessageId: payload.messageId,
              triggerDeliveryId: payload.deliveryId ?? null,
              triggerItemId: payload.workItemId ?? null,
              threadId: payload.threadId,
              onBehalfOfMemberId: payload.authorMemberId ?? null,
              onBehalfOfUserId: payload.authorUserId ?? null,
              hopCount: payload.hopCount ?? 0,
              triggerSenderKind: payload.senderKind ?? null,
              idempotencyKey: `msg:${payload.messageId}:${payload.recipientMemberId}`,
            });
          } catch {
            // Non-fatal: message delivery already committed
          }
        },
        onMessageCommitted: (payload) => {
          if (payload.isPrivateThread) return;
          const isExternalInbound = Boolean(
            payload.message.payload &&
              (payload.message.payload as Record<string, unknown>).untrustedExternal === true,
          );
          if (isExternalInbound) return;
          try {
            const msgType = payload.message.msgType;
            const proj = projectService.getProjectById(payload.projectId);
            const isDigest = Boolean(
              payload.message.payload &&
                (payload.message.payload as Record<string, unknown>).isDigest === true,
            );
            if (isDigest) {
              orgExternalChannelServiceRef?.dispatchOutboundEvent({
                eventType: "director_digest",
                projectId: payload.projectId,
                projectName: proj?.name ?? null,
                title: payload.message.subject || "项目总管日报",
                body: payload.message.bodyMd.slice(0, 2000),
                messageId: payload.message.id,
                ts: payload.message.createdAt,
              });
            } else if (msgType === "escalation") {
              orgExternalChannelServiceRef?.dispatchOutboundEvent({
                eventType: "escalation",
                projectId: payload.projectId,
                projectName: proj?.name ?? null,
                title: payload.message.subject || "组织升级告警",
                body: payload.message.bodyMd.slice(0, 2000),
                workItemId: payload.message.workItemId ?? null,
                messageId: payload.message.id,
                ts: payload.message.createdAt,
              });
            } else if (msgType === "decision") {
              orgExternalChannelServiceRef?.dispatchOutboundEvent({
                eventType: "needs_you",
                projectId: payload.projectId,
                projectName: proj?.name ?? null,
                title: payload.message.subject || "需要你拍板",
                body: payload.message.bodyMd.slice(0, 2000),
                workItemId: payload.message.workItemId ?? null,
                messageId: payload.message.id,
                ts: payload.message.createdAt,
              });
            } else if (payload.deliveries.some((d) => d.reason === "mention")) {
              orgExternalChannelServiceRef?.dispatchOutboundEvent({
                eventType: "mention",
                projectId: payload.projectId,
                projectName: proj?.name ?? null,
                title: payload.message.subject || "新 @ 提醒",
                body: payload.message.bodyMd.slice(0, 1200),
                workItemId: payload.message.workItemId ?? null,
                messageId: payload.message.id,
                ts: payload.message.createdAt,
              });
            }
          } catch {
            // Non-fatal: message already committed
          }
        },
      },
    );
    orgMessageBusRef = orgMessageBus;
    const directorDigestService = new DirectorDigestService(
      db,
      memberProfileService,
      memberTemplateService,
      orgMessageBus,
      orgSettingsService,
    );
    const workItemService = new WorkItemService(
      db,
      memberIdentityService,
      memberTemplateService,
      {
        onWorkItemUpdated: (item) => {
          wsHub.broadcastToWeb(item.projectId, {
            type: "work_item.updated",
            projectId: item.projectId,
            itemId: item.id,
            status: item.status,
            version: item.version,
            ts: Date.now(),
          });
          try {
            orgAutomationServiceRef?.handleDomainEvent({
              projectId: item.projectId,
              eventType:
                item.status === "needs_you" ? "work_item.needs_you" : "work_item.updated",
              workItemId: item.id,
              status: item.status,
              summary: `item:${item.number} [${item.status}] ${item.title}`,
            });
          } catch {
            // Non-fatal
          }
        },
        onWorkItemClosed: (item) => {
          try {
            orgAutomationServiceRef?.handleDomainEvent({
              projectId: item.projectId,
              eventType: "work_item.closed",
              workItemId: item.id,
              status: item.status,
              summary: `item:${item.number} 已关闭 (${item.status}): ${item.title}`,
            });
            const proj = projectService.getProjectById(item.projectId);
            orgExternalChannelServiceRef?.dispatchOutboundEvent({
              eventType: "work_item_done",
              projectId: item.projectId,
              projectName: proj?.name ?? null,
              title: `任务已结案 · item:${item.number}`,
              body: item.title,
              workItemId: item.id,
              ts: Date.now(),
            });
          } catch {
            // Non-fatal
          }
        },
        onInboxUpdated: (userId) => {
          emitInboxUpdatedForUser(userId);
        },
        onWorkItemSettled: (event) => {
          botTurnRunnerRef?.onWorkItemSettledForMission(event.workItemId);
        },
        onAssigneeWakeRequested: (event) => {
          try {
            const assignee = memberIdentityService.getMemberById(event.assigneeMemberId);
            if (!assignee || !isBotMemberKind(assignee.kind)) return;
            const actorMember = event.actorMemberId
              ? memberIdentityService.getMemberById(event.actorMemberId)
              : null;
            const thread = orgMessageBus.ensureHomeThread(
              event.projectId,
              event.assigneeMemberId,
              assignee.displayName || "任务指派",
            );
            const bodyMd =
              event.summary.length > 300 ? `${event.summary.slice(0, 299)}…` : event.summary;
            orgMessageBus.postMessage(
              event.projectId,
              thread.id,
              {
                msgType: "assign",
                subject: `任务指派 · ${event.title}`.slice(0, 160),
                bodyMd,
                workItemId: event.workItemId,
                recipientMemberIds: [event.assigneeMemberId],
                payload: {
                  workItemId: event.workItemId,
                  missionId: event.missionId,
                  source: "work_item_assign",
                },
                idempotencyKey: `wi-assign:${event.workItemId}:${event.assigneeMemberId}:${Date.now()}`,
              },
              actorMember
                ? {
                    memberId: actorMember.id,
                    userId: actorMember.userId ?? null,
                    isBot: isBotMemberKind(actorMember.kind),
                  }
                : { isSystem: true },
            );
          } catch {
            // Non-fatal: assignment already committed
          }
        },
        dispatchTicketForWorkItem: (input) =>
          schedulingOrchestrator.createDirectTicketForWorkItem({
            projectId: input.projectId,
            itemId: input.item.id,
            title: input.title,
            mandate: input.mandate,
            roleLabel: input.roleLabel,
            taskType: input.taskType,
            sessionPurpose: input.sessionPurpose,
            providerId: input.providerId,
            modelId: input.modelId,
            ownerMemberId: input.ownerMemberId,
            initiatorMemberId: input.initiatorMemberId ?? input.ownerMemberId,
          }),
        resolveDecisionCard: (input) =>
          schedulingOrchestrator.resolveDecision(
            input.projectId,
            input.messageId,
            {
              choice: input.choice ?? undefined,
              freeText: input.freeText ?? undefined,
            },
            undefined,
            {
              userId: input.actor.userId ?? null,
              memberId: input.actor.memberId ?? null,
            },
          ),
      },
    );
    const boardTimelineService = new BoardTimelineService(
      db,
      workItemService,
      dispatcherService,
      taskService,
      memberOrgAclService,
    );
    const orgGraphService = new OrgGraphService(
      db,
      orgSettingsService,
      memberTemplateService,
      memberProfileService,
      {
        onMemberUpdated: (projectId, memberId) => {
          wsHub.broadcastToWeb(projectId, {
            type: "org.member.updated",
            projectId,
            memberId,
            ts: Date.now(),
          });
        },
        onInboxUpdatedForProjectManagers: (projectId) => {
          const members = memberTemplateService.listProjectOrgMembers(projectId);
          for (const m of members) {
            if (m.enabled && m.kind === "human" && m.userId && (m.orgRole === "owner" || m.permissions.manage_org)) {
              emitInboxUpdatedForUser(m.userId);
            }
          }
        },
      },
    );
    orgGraphServiceRef = orgGraphService;
    const orgGuardrailService = new OrgGuardrailService(
      db,
      orgSettingsService,
      memberProfileService,
      orgGraphService,
    );
    orgMessageBus.setPhase2Hooks({
      checkMessageGuardrails: (input) => orgGuardrailService.checkMessageGuardrails(input),
      getLatestBotHopInThread: (projectId, threadId) =>
        orgGuardrailService.getLatestBotHopInThread(projectId, threadId),
      recordGuardrailEvent: (input) => orgGuardrailService.recordEvent(input),
      findNearestHumanEscalationTarget: (projectId, fromMemberId) =>
        orgGraphService.findNearestHumanEscalationTarget(projectId, fromMemberId)?.memberId ?? null,
    });
    const memberReadContextGateway = new MemberReadContextGateway(
      db,
      projectService,
      memberTemplateService,
      memberProfileService,
      memoryFreshnessService,
      workItemService,
      orgMessageBus,
      orgGraphService,
      schedulingOrchestrator.taskReports,
      orgSettingsService,
      artifactService,
    );
    const gsorgToolExecutor = new GsorgToolExecutor(
      memberReadContextGateway,
      memberOrgAclService,
      memberProfileService,
      orgGraphService,
      orgGuardrailService,
      orgMessageBus,
      workItemService,
      memoryFreshnessService,
      {
        createDirectTicketForWorkItem: (input) => {
          const created = createDirectTicketForMember(schedulingOrchestrator, input);
          if (input.workspaceMode || input.accessMode || input.fullCheckoutReason) {
            db.prepare(
              `UPDATE scheduling_tickets
               SET requested_workspace_mode = COALESCE(?, requested_workspace_mode),
                   access_mode = COALESCE(?, access_mode),
                   full_checkout_reason = COALESCE(?, full_checkout_reason),
                   updated_at = ?
               WHERE id = ?`,
            ).run(
              input.workspaceMode ?? null,
              input.accessMode ?? null,
              input.fullCheckoutReason ?? null,
              Date.now(),
              created.ticketId,
            );
          }
          return created;
        },
        createBatchTicketsForMember: (input) => {
          const created = createBatchTicketsForMember(schedulingOrchestrator, input);
          for (let i = 0; i < created.tickets.length; i += 1) {
            const meta = input.items[i];
            const tkt = created.tickets[i]!;
            if (meta && (meta.workspaceMode || meta.accessMode || meta.fullCheckoutReason)) {
              db.prepare(
                `UPDATE scheduling_tickets
                 SET requested_workspace_mode = COALESCE(?, requested_workspace_mode),
                     access_mode = COALESCE(?, access_mode),
                     full_checkout_reason = COALESCE(?, full_checkout_reason),
                     updated_at = ?
                 WHERE id = ?`,
              ).run(
                meta.workspaceMode ?? null,
                meta.accessMode ?? null,
                meta.fullCheckoutReason ?? null,
                Date.now(),
                tkt.ticketId,
              );
            }
          }
          return created;
        },
        createExplorePlan: (input) =>
          createExplorePlanForMember(schedulingOrchestrator, input),
        retryTicket: (input) =>
          retryTicketForMember(schedulingOrchestrator, input),
        stopTicket: (input) =>
          stopTicketForMember(schedulingOrchestrator, input),
        messageTicket: (input) =>
          messageTicketForMember(schedulingOrchestrator, input),
        getTicketForMember: (projectId, ticketId) => {
          const ticket = schedulingOrchestrator.engine.getTicket(ticketId);
          return ticket && ticket.projectId === projectId
            ? {
                id: ticket.id,
                projectId: ticket.projectId,
                ownerMemberId: ticket.ownerMemberId ?? null,
                taskType: ticket.taskType ?? null,
              }
            : null;
        },
        getSelectedModelPool: () => {
          const snap = schedulingOrchestrator.readSettingsSnapshot();
          const cachedProviders = schedulingOrchestrator.driver.getCachedProviders?.() ?? [];
          const strategy =
            snap.modelPool.dispatchStrategy ??
            mapLegacyBiasToDispatchStrategy(snap.modelPool.dispatchBias);
          return {
            schemaVersion: snap.dispatchSchemaVersion,
            mode: strategy,
            dispatchStrategy: strategy,
            entries: snap.modelPool.entries.map((entry, idx) => {
              const prov = cachedProviders.find((p) => p.id === entry.providerId);
              const provCaps = prov?.capabilities ?? [];
              const modelMeta = prov?.models?.find(
                (m) => m.id.toLowerCase() === entry.modelId.toLowerCase(),
              );
              const roleTier = resolveEntryRoleTier(entry);
              const supportedCapabilities = resolveEntrySupportedCapabilities(
                entry,
                provCaps,
                modelMeta ?? null,
              );
              return {
                priority: idx + 1,
                providerId: entry.providerId,
                modelId: entry.modelId,
                roleTier,
                freeTierLimited: Boolean(entry.freeTierLimited ?? entry.isFreeTierHint),
                supportedCapabilities,
                cells: { ...entry.cells },
                ...(entry.defaultEffort ? { defaultEffort: entry.defaultEffort } : {}),
              };
            }),
          };
        },
      },
    );
    const effectiveBotDriver: BotDriver =
      options?.botDriver ??
      new AcpBotDriver(schedulingOrchestrator.driver, () => {
        const s = dispatcherService.getSettings();
        if (s.dispatchSchemaVersion === 3) {
          return schedulingOrchestrator.resolveDynamicCoordinatorTarget();
        }
        return {
          providerId: s.dispatcherAgent || "opencode2",
          modelId: s.dispatcherModel || null,
          modelEffort: null,
        };
      });
    const botTurnRunner = new BotTurnRunner(
      db,
      orgSettingsService,
      memberTemplateService,
      memberProfileService,
      orgGraphService,
      orgGuardrailService,
      orgMessageBus,
      memberReadContextGateway,
      gsorgToolExecutor,
      workItemService,
      schedulingOrchestrator.mcpGateway,
      effectiveBotDriver,
      {
        enqueueBotTurnEffect: (turnId, projectId, memberId) => {
          schedulingOrchestrator.enqueueOrgEffect("bot_turn", `bot_turn:${turnId}`, {
            turnId,
            projectId,
            memberId,
          });
        },
        kickEffects: () => {
          schedulingOrchestrator.effects.kick();
        },
        onTurnUpdated: (turn) => {
          const snap = (turn.inputSnapshot ?? {}) as Record<string, unknown>;
          const rawReplyPolicy = snap.replyPolicy;
          const replyPolicy: BotReplyPolicy | undefined =
            rawReplyPolicy === "mandatory_reply" || rawReplyPolicy === "optional_no_reply"
              ? rawReplyPolicy
              : undefined;
          const reasonSummary =
            typeof snap.reasonSummary === "string" && snap.reasonSummary.trim()
              ? redactSensitiveText(snap.reasonSummary).slice(0, 300)
              : undefined;
          const errorSummary = turn.errorMessage
            ? redactSensitiveText(turn.errorMessage).slice(0, 500)
            : null;
          const degradedParsed =
            snap.degradedFrom && typeof snap.degradedFrom === "object"
              ? ModelDegradationNoticeSchema.safeParse(snap.degradedFrom)
              : null;
          broadcastOrgThreadEvent(turn.projectId, turn.threadId ?? null, {
            type: "bot_turn.updated",
            projectId: turn.projectId,
            memberId: turn.memberId,
            turnId: turn.id,
            status: turn.status,
            threadId: turn.threadId ?? null,
            triggerMessageId: turn.triggerMessageId ?? null,
            missionId: turn.missionId ?? null,
            outcome: turn.outcome,
            ...(replyPolicy ? { replyPolicy } : {}),
            heldReason: turn.heldReason ?? null,
            ...(reasonSummary !== undefined ? { reasonSummary } : {}),
            errorSummary,
            ...(degradedParsed?.success ? { degradedFrom: degradedParsed.data } : {}),
            ts: Date.now(),
          });
        },
        onTurnDelta: (ev) => {
          broadcastOrgThreadEvent(ev.projectId, ev.threadId ?? null, ev);
        },
        onMemberUpdated: (projectId, memberId) => {
          wsHub.broadcastToWeb(isGlobalOrgScopeId(projectId) ? null : projectId, {
            type: "org.member.updated",
            projectId,
            memberId,
            ts: Date.now(),
          });
        },
        resolveBotModelTarget: async (input) => {
          const res = await schedulingOrchestrator.resolveBotTurnModelTarget(input);
          localDiagnosticLogger.log(res.ok ? "debug" : "warn", {
            domain: "routing",
            event: "routing.selected",
            message: res.ok
              ? `Bot turn model selected: ${res.providerId}/${res.modelId}`
              : `Bot turn model held: ${res.heldReason}`,
            payload: {
              activity: "bot_turn",
              resolved: res.ok,
              modelTier: input.modelTier,
              preferredProviderId: input.preferredProviderId ?? null,
              preferredModelId: input.preferredModelId ?? null,
              ...(res.ok
                ? { providerId: res.providerId, modelId: res.modelId, reason: res.reason ?? null }
                : { heldReason: res.heldReason, detail: res.detail }),
            },
          });
          return res;
        },
      },
    );
    botTurnRunnerRef = botTurnRunner;
    schedulingOrchestrator.setBotTurnDeadLetterHandler(({ turnId, errorMessage }) => {
      botTurnRunner.markTurnDeadLetterFailed(turnId, errorMessage);
    });
    const studioMemberService = new StudioMemberService(
      db,
      orgSettingsService,
      memberTemplateService,
      memberProfileService,
      orgGraphService,
      orgMessageBus,
      {
        onMemberUpdated: (projectId, memberId) => {
          wsHub.broadcastToWeb(projectId, {
            type: "org.member.updated",
            projectId,
            memberId,
            ts: Date.now(),
          });
        },
      },
    );
    const orgExternalChannelService = new OrgExternalChannelService(
      db,
      orgSettingsService,
      memberTemplateService,
      orgMessageBus,
      {
        dataDir: config.dataDir,
        tokenSecret: config.tokenSecret,
        fetchImpl: options?.channelFetchImpl,
        enqueueOutboundDispatch: (bindingId, event, deliveryId) => {
          schedulingOrchestrator.enqueueOrgEffect(
            "org_external_dispatch",
            `ext:${bindingId}:${deliveryId}`,
            { bindingId, event, idempotencyKey: deliveryId },
          );
        },
        onChannelUpdated: (projectId, bindingId) => {
          if (projectId) {
            wsHub.broadcastToWeb(projectId, {
              type: "org.channel.updated",
              projectId,
              bindingId,
              ts: Date.now(),
            });
          }
        },
      },
    );
    orgExternalChannelServiceRef = orgExternalChannelService;
    const orgAutomationService = new OrgAutomationService(
      db,
      orgSettingsService,
      memberTemplateService,
      memberProfileService,
      orgGraphService,
      orgMessageBus,
      botTurnRunner,
      workItemService,
      {
        onAutomationUpdated: (automation) => {
          wsHub.broadcastToWeb(automation.projectId, {
            type: "org.automation.updated",
            projectId: automation.projectId,
            automationId: automation.id,
            status: automation.status,
            ts: Date.now(),
          });
        },
        onEscalationAlert: (payload) => {
          const proj = projectService.getProjectById(payload.projectId);
          orgExternalChannelService.dispatchOutboundEvent({
            eventType: "automation_alert",
            projectId: payload.projectId,
            projectName: proj?.name ?? null,
            title: payload.title,
            body: payload.body,
            workItemId: payload.workItemId ?? null,
            ts: Date.now(),
            metadata: payload.metadata,
          });
        },
      },
    );
    orgAutomationServiceRef = orgAutomationService;
    const orgBridgeService = new OrgBridgeService(
      db,
      authService,
      orgSettingsService,
      memberIdentityService,
      memberTemplateService,
      orgMessageBus,
      producerMemberId,
      { orcaCommandRunner: options?.orcaCommandRunner },
    );
    schedulingOrchestrator.mcpGateway.setBotToolHandler((session, toolName, args) =>
      botTurnRunner.handleMcpToolCall(session, toolName, args),
    );
    schedulingOrchestrator.setOrgLifecycleHooks({
      resolveDefaultOwnerMemberId: (projectId, onBehalfOfMemberId) =>
        memberTemplateService.resolveDefaultOwnerMemberId(
          projectId,
          onBehalfOfMemberId ?? producerMemberId,
        ),
      onTicketAccepted: (ticket, hookCtx) => {
        if (ticket.sessionPurpose === "ad_hoc" && !ticket.itemId) return;
        const projOrg = orgSettingsService.getProjectOrgConfig(ticket.projectId);
        if (
          !ticket.itemId &&
          projOrg.autoCreateItemForL1Tickets === false &&
          ticket.intentLane === "L1_fast"
        ) {
          return;
        }
        const resolvedOwner =
          ticket.ownerMemberId ??
          memberTemplateService.resolveDefaultOwnerMemberId(
            ticket.projectId,
            hookCtx.onBehalfOfMemberId ?? producerMemberId,
          ) ??
          producerMemberId;
        const ensured = workItemService.ensureWorkItemForBotDispatch({
          projectId: ticket.projectId,
          ticketId: ticket.id,
          title: ticket.title,
          mandate: ticket.mandate,
          ownerMemberId: resolvedOwner,
          initiatorMemberId: ticket.initiatorMemberId ?? resolvedOwner,
          requesterMemberId: hookCtx.requesterMemberId ?? null,
          originThreadId: hookCtx.originThreadId ?? null,
          originMessageId:
            hookCtx.originMessageId ??
            ticket.originGlobalMessageId ??
            ticket.originMessageId ??
            null,
          missionId: ticket.missionId ?? null,
          explorePlanId: ticket.explorePlanId ?? null,
          itemId: ticket.itemId ?? null,
          taskType: ticket.taskType ?? null,
          ticketStatus: ticket.status ?? null,
          source: hookCtx.source ?? "ticket_accepted",
        });
        ticket.itemId = ensured.id;
      },
      onTicketChanged: (ticketId) => {
        workItemService.onTicketChanged(ticketId);
        try {
          botTurnRunner.onTicketResultForBot(ticketId);
        } catch {
          // Non-fatal: ticket mutation already committed
        }
        try {
          const ticket = schedulingOrchestrator.engine.getTicket(ticketId);
          if (ticket) {
            const eventMap: Record<string, import("@gamestudio/protocol").OrgAutomationEventName | undefined> = {
              merged: "ticket.merged",
              merge_blocked: "ticket.merge_blocked",
              failed: "ticket.failed",
              ready_to_merge: "ticket.completed",
            };
            const mapped = eventMap[ticket.status];
            if (mapped) {
              orgAutomationService.handleDomainEvent({
                projectId: ticket.projectId,
                eventType: mapped,
                ticketId: ticket.id,
                workItemId: ticket.itemId ?? null,
                status: ticket.status,
                summary: `工单「${ticket.title}」状态变更为 ${ticket.status}`,
              });
            }
          }
        } catch {
          // Non-fatal
        }
      },
      onDecisionResolved: (event) => {
        workItemService.onDecisionResolved(event);
        try {
          orgAutomationService.handleDomainEvent({
            projectId: event.projectId,
            eventType: "decision.resolved",
            summary: `决策卡已拍板：${event.summary}`,
            idempotencyKey: `decision:${event.messageId}`,
          });
        } catch {
          // Non-fatal
        }
      },
      handleOrgEffect: async (effect) => {
        if (effect.kind === "bot_turn") {
          const turnId = typeof effect.payload.turnId === "string" ? effect.payload.turnId : null;
          if (turnId) {
            await botTurnRunner.executeQueuedTurn(turnId);
          }
          return;
        }
        if (effect.kind === "memory_freshness_sweep") {
          memoryFreshnessService.runFreshnessSweep({
            memberId: typeof effect.payload.memberId === "string" ? effect.payload.memberId : undefined,
            projectId: typeof effect.payload.projectId === "string" ? effect.payload.projectId : undefined,
          });
          if (orgSettingsService.getOrgSettings().directorDailyDigestEnabled) {
            directorDigestService.runScheduledDigests();
          }
          return;
        }
        if (effect.kind === "memory_compaction") {
          const memberId = typeof effect.payload.memberId === "string" ? effect.payload.memberId : null;
          const projectId = typeof effect.payload.projectId === "string" ? effect.payload.projectId : null;
          if (memberId && projectId) {
            memoryFreshnessService.runCompaction(memberId, projectId);
          }
          return;
        }
        if (effect.kind === "item_checkback") {
          const projectId = typeof effect.payload.projectId === "string" ? effect.payload.projectId : null;
          const itemId = typeof effect.payload.itemId === "string" ? effect.payload.itemId : null;
          if (!projectId || !itemId) return;
          const row = db
            .prepare(
              `SELECT id, number, title, status, checkback_at, owner_member_id, assignee_member_id, waiting_note
               FROM work_items
               WHERE id = ? AND project_id = ? AND archived_at IS NULL
               LIMIT 1`,
            )
            .get(itemId, projectId) as
            | {
                id: string;
                number: number;
                title: string;
                status: string;
                checkback_at: number | null;
                owner_member_id: string | null;
                assignee_member_id: string | null;
                waiting_note: string | null;
              }
            | undefined;
          if (!row || row.status !== "waiting" || !row.checkback_at || row.checkback_at > Date.now()) {
            return;
          }
          const recipients = Array.from(
            new Set([row.assignee_member_id, row.owner_member_id].filter((id): id is string => Boolean(id))),
          );
          if (recipients.length === 0) return;
          const thread = orgMessageBus.ensureItemThread(projectId, row.id, `item:${row.number} ${row.title}`);
          orgMessageBus.postMessage(
            projectId,
            thread.id,
            {
              msgType: "system",
              subject: `回查提醒 · item:${row.number}`,
              bodyMd: `等待项「${row.title}」已到回查时间${row.waiting_note ? `（${row.waiting_note}）` : ""}，请确认最新进展。`,
              workItemId: row.id,
              recipientMemberIds: recipients,
              payload: { isCheckback: true, hasNeedsYou: true },
              hasNeedsYou: true,
              idempotencyKey: `checkback:${row.id}:${row.checkback_at}`,
            },
            { isSystem: true },
          );
          return;
        }
        if (effect.kind === "org_automation_tick") {
          orgAutomationService.processDueAutomations();
          return;
        }
        if (effect.kind === "org_external_dispatch") {
          const bindingId = typeof effect.payload.bindingId === "string" ? effect.payload.bindingId : null;
          const event = effect.payload.event as import("@gamestudio/protocol").ExternalChannelOutboundEvent | undefined;
          const idempotencyKey =
            typeof effect.payload.idempotencyKey === "string" ? effect.payload.idempotencyKey : undefined;
          if (bindingId && event) {
            await orgExternalChannelService.executeOutboundDelivery(bindingId, event, idempotencyKey);
          }
          return;
        }
      },
      getCoordinatorPromptAppendix: (projectId) => {
        if (!orgSettingsService.isFeatureEnabled("org_memory_freshness_v1")) {
          return null;
        }
        const director = memberProfileService.getProjectDirectorMember(projectId);
        if (!director) {
          return null;
        }
        const profile = memberProfileService.getBotProfile(director.memberId);
        const sections: string[] = [];
        if (profile?.charterMd?.trim()) {
          sections.push(
            `## 项目总管档案（${director.displayName} · 只读协调角色）\n${profile.charterMd.trim()}`,
          );
          if (profile.neverRules.length > 0) {
            sections.push(`### Never 红线\n${profile.neverRules.map((r) => `- ${r}`).join("\n")}`);
          }
        }
        const mem = memoryFreshnessService.buildMemberPromptMemorySection(
          director.memberId,
          projectId,
        );
        if (mem.includedFactIds.length > 0) {
          sections.push(mem.text);
        }
        const activeItems = workItemService
          .listWorkItems(projectId, { includeArchived: false })
          .filter((w) => w.status === "needs_you" || w.status === "blocked")
          .slice(0, 8);
        if (activeItems.length > 0) {
          sections.push(
            `## 需关注的实时工作项（按需实时读取，不写入人设记忆）\n${activeItems.map((w) => `- item:${w.number} [${w.status}] ${w.title}`).join("\n")}`,
          );
        }
        return sections.length > 0 ? sections.join("\n\n") : null;
      },
    });
    cleanupDispatcher = dispatcherService;
    const evolutionService = dispatcherService.getEvolutionService();

    const resolveLocalPort = () => {
      const addr = app.server.address();
      if (addr && typeof addr === "object" && typeof addr.port === "number") {
        return addr.port;
      }
      return config.port;
    };

    const relayService = new RelayService(db, {
      resolveLocalPort,
    });
    cleanupRelay = relayService;

    let lanDiscoveryResponder: LanDiscoveryResponder | null = null;
    const lanPairingService = new LanPairingService({
      db,
      config,
      authService,
      relayService,
      wsHub,
      producerMemberId,
      resolveHttpPort: resolveLocalPort,
      getDiscoveryResponder: () => lanDiscoveryResponder,
    });

    if (config.lanDiscoveryEnabled) {
      lanDiscoveryResponder = new LanDiscoveryResponder({
        udpPort: config.lanDiscoveryPort,
        getBeacon: () => ({
          ...lanPairingService.getServerInfo(),
          kind: "announce",
        }),
      });
      cleanupLanDiscovery = lanDiscoveryResponder;
    }

    const startLanDiscovery = async () => {
      if (lanDiscoveryResponder) {
        await lanDiscoveryResponder.start();
      }
    };

    const subscriptionQuotaProbes =
      options?.subscriptionQuotaProbes ??
      (options?.runtimeDriver ? [] : createBuiltinSubscriptionQuotaProbes());

    const subscriptionUsageService = new SubscriptionUsageService({
      db,
      listProviders: async (forceRefresh = false) => {
        const res = await dispatcherService.listRuntimeProviders(forceRefresh);
        return res.providers;
      },
      getSettings: () => dispatcherService.getSettings(),
      listQuotaCooldowns: () => schedulingOrchestrator.listQuotaCooldowns(),
      probes: subscriptionQuotaProbes,
    });
    subscriptionUsageServiceRef = subscriptionUsageService;
    cleanupSubscriptionUsage = subscriptionUsageService;
    schedulingOrchestrator.setUsageSummaryProvider(() =>
      Promise.resolve(subscriptionUsageService.getCachedSummaryForHotPath()),
    );
    if (!options?.deferBackgroundStart) {
      await startBackgroundServices();
    }

    const updateDistributionService = new UpdateDistributionService({
      dataDir: config.dataDir,
      releasesDir: process.env.STUDIO_RELEASES_DIR,
    });

    const studioPluginService = new StudioPluginService(db);
    studioPluginService.ensureBuiltinPluginsSeeded();
    const unityPreviewService = new UnityPreviewService(
      config,
      db,
      projectService,
      studioPluginService,
    );
    unityPreviewService.setWorkspaceGuard((projectId, targetDir, opts) => {
      schedulingOrchestrator.workspaceManager.assertUnityEditorSafe(
        projectId,
        targetDir,
        opts,
      );
    });
    cleanupUnityPreview = unityPreviewService;
    const systemFontsService = new SystemFontsService();
    const onboardingService = new OnboardingService({ db, config });
    const pluginHost = new StudioPluginHost(config, studioPluginService);
    cleanupPluginHost = pluginHost;
    registerLocalServerPlugins(pluginHost, {
      config,
      authService,
      projectService,
      studioPluginService,
      unityPreviewService,
      pluginOptions: options?.pluginOptions,
    });
    pluginHost.syncManifestsToStore();
    pluginHost.attachWsChannels(wsHub);
    pluginHost.attachMcpProviders(schedulingOrchestrator.mcpGateway);
    pluginHost.attachAgentCliProviders(schedulingOrchestrator.mcpGateway);
    pluginHost.attachCapabilityProviders(schedulingOrchestrator);

    const serverStartedAt = Date.now();
    const ctx: AppContext = {
      config,
      db,
      producerMemberId,
      authService,
      localDesktopAuth,
      revocationSet,
      projectService,
      runnerService,
      skillService,
      capabilityRunnerService,
      memberService,
      memberIdentityService,
      orgSettingsService,
      memberOrgAclService,
      memberTemplateService,
      workItemService,
      boardTimelineService,
      memberProfileService,
      memoryFreshnessService,
      orgMessageBus,
      directorDigestService,
      orgGraphService,
      orgGuardrailService,
      memberReadContextGateway,
      botTurnRunner,
      studioMemberService,
      orgAutomationService,
      orgExternalChannelService,
      orgBridgeService,
      dagService,
      taskService,
      schedulerService,
      lockService,
      blockerService,
      gateService,
      inboxReadStateService: new InboxReadStateService(db),
      emitInboxUpdatedForUser,
      artifactService,
      conversationService,
      workflowService,
      discussionService,
      blueprintService,
      schedulingOrchestrator,
      dispatcherService,
      evolutionService,
      mcpDispatcher,
      transcriptCoalescer,
      wsHub,
      relayService,
      subscriptionUsageService,
      lanPairingService,
      updateDistributionService,
      studioPluginService,
      unityPreviewService,
      systemFontsService,
      onboardingService,
      pluginHost,
      serverStartedAt,
      serverRuntimeMode,
      localDiagnosticLogger,
      monorepoRoot,
      onRequestServerRestart: options?.onRequestServerRestart,
      runSelfRebuild: options?.runSelfRebuild,
    };

    const loadedWebBuildMeta = readWebBuildMeta(config.webDistDir);
    const loadedWebBuildId = loadedWebBuildMeta.buildId;
    const loadedServerMtimeMs = safeStatMtimeMs(serverModulePath);
    const isCompiledDistRuntime =
      path.basename(path.dirname(serverModulePath)) === "dist" &&
      serverModulePath.endsWith(".js");
    const serverDistDirs = isCompiledDistRuntime
      ? [
          serverDistDir,
          path.join(monorepoRoot, "packages", "protocol", "dist"),
        ]
      : [];
    const scanNewestDistMtime = (): number => {
      let newest = loadedServerMtimeMs ?? 0;
      for (const dir of serverDistDirs) {
        const m = scanNewestSourceMtimeMs(dir);
        if (m > newest) newest = m;
      }
      return newest;
    };
    const loadedServerDistMtimeMs = isCompiledDistRuntime
      ? scanNewestDistMtime()
      : loadedServerMtimeMs;
    const serverSrcDirs = isCompiledDistRuntime
      ? [
          path.resolve(serverDistDir, "../src"),
          path.join(monorepoRoot, "packages", "protocol", "src"),
          path.join(monorepoRoot, "plugins"),
        ]
      : [];
    const webSrcDir = isCompiledDistRuntime
      ? path.join(monorepoRoot, "apps", "web", "src")
      : null;
    let cachedDriftAt = 0;
    let cachedCurrentServerDistMtimeMs = loadedServerDistMtimeMs ?? 0;
    let cachedDrift: SourceAheadDriftResult = {
      serverSourceAhead: false,
      webSourceAhead: false,
    };

    app.get("/healthz", async () => {
      db.prepare("SELECT 1").get();
      const onlineCount = (
        db
          .prepare("SELECT COUNT(*) AS count FROM runners WHERE status = 'online'")
          .get() as { count: number }
      ).count;
      const webBuildMeta = readWebBuildMeta(config.webDistDir);
      const webBuildId = webBuildMeta.buildId;
      const nowMs = Date.now();
      if (isCompiledDistRuntime && nowMs - cachedDriftAt > 3_000) {
        cachedDriftAt = nowMs;
        cachedCurrentServerDistMtimeMs = scanNewestDistMtime();
        cachedDrift = detectSourceAheadOfDist({
          loadedServerMtimeMs: Math.max(
            loadedServerDistMtimeMs ?? 0,
            cachedCurrentServerDistMtimeMs,
          ),
          serverSrcDirs,
          webSrcDir,
          webDistDir: config.webDistDir,
        });
      }
      const webDistChanged = Boolean(
        loadedWebBuildId && webBuildId && loadedWebBuildId !== webBuildId,
      );
      const webSourceAhead = cachedDrift.webSourceAhead;
      const buildMismatch = Boolean(webDistChanged || webSourceAhead);
      const currentServerMtimeMs = safeStatMtimeMs(serverModulePath);
      const serverDistStale = Boolean(
        (loadedServerMtimeMs &&
          currentServerMtimeMs &&
          currentServerMtimeMs > loadedServerMtimeMs + 500) ||
          (isCompiledDistRuntime &&
            loadedServerDistMtimeMs &&
            cachedCurrentServerDistMtimeMs > loadedServerDistMtimeMs + 500),
      );
      const serverSourceAhead = cachedDrift.serverSourceAhead;
      const serverCodeStale = Boolean(serverDistStale || serverSourceAhead);
      const pendingMigrationsCount = countPendingMigrations(db);
      const continuity = schedulingOrchestrator.getContinuitySnapshot();

      return {
        status: "ok",
        pid: process.pid,
        serverVersion: updateDistributionService.serverVersion,
        uptimeSec: Math.floor(process.uptime()),
        runnersOnline: onlineCount,
        serverStartedAt,
        loadedWebBuildId,
        webBuildId,
        webBuiltAt: webBuildMeta.builtAt,
        webBuiltAtMs: webBuildMeta.builtAtMs,
        buildMismatch,
        serverCodeStale,
        serverSourceAhead,
        serverDistStale,
        webSourceAhead,
        webDistChanged,
        serverRuntimeMode,
        pendingMigrationsCount,
        continuity,
      };
    });

    await registerAuthRoutes(app, ctx);
    await registerUserRoutes(app, ctx);
    await registerProjectRoutes(app, ctx);
    await registerCatalogRoutes(app, ctx);
    await registerTaskRoutes(app, ctx);
    await registerInboxRoutes(app, ctx);
    await registerArtifactRoutes(app, ctx);
    await registerWorkflowRoutes(app, ctx);
    await registerDiscussionRoutes(app, ctx);
    await registerBlueprintRoutes(app, ctx);
    await registerDispatchRoutes(app, ctx);
    await registerRelayRoutes(app, ctx);
    await registerLanDiscoveryRoutes(app, ctx);
    await registerUpdateRoutes(app, ctx);
    await registerPluginRoutes(app, ctx);
    await registerOnboardingRoutes(app, ctx);
    await registerOrgRoutes(app, ctx);
    await registerStudioRoutes(app, ctx);
    await registerSearchRoutes(app, ctx);
    registerStaticSpaAndNotFound(app, config.webDistDir);

    wsHub.attachToServer(app.server);
    app.server.on("listening", () => {
      const addr = app.server.address();
      const boundPort =
        typeof addr === "object" && addr && typeof addr.port === "number"
          ? addr.port
          : config.port;
      localDesktopAuth.syncForPort(boundPort, serverStartedAt);
    });

    let closePromise: Promise<void> | null = null;
    const close = (): Promise<void> => {
      if (!closePromise) {
        closePromise = (async () => {
          serverClosing = true;
          if (memorySweepTimer) {
            clearInterval(memorySweepTimer);
            memorySweepTimer = null;
            cleanupMemorySweepTimer = null;
          }
          if (automationSweepTimer) {
            clearInterval(automationSweepTimer);
            automationSweepTimer = null;
            cleanupAutomationSweepTimer = null;
          }
          if (residentHibernateTimer) {
            clearInterval(residentHibernateTimer);
            residentHibernateTimer = null;
            cleanupResidentHibernateTimer = null;
          }
          subscriptionUsageService.markClosed();
          // Reversed shutdown order: stop accepting HTTP & WS connections first,
          // close active WS clients concurrently so app.close() never deadlocks waiting
          // on upgraded WS sockets, then tear down downstream services and DB.
          const appClosePromise = app.close().catch(() => undefined);
          await wsHub.close().catch(() => undefined);
          await appClosePromise;
          await lanDiscoveryResponder?.close().catch(() => undefined);
          await relayService.close().catch(() => undefined);
          await schedulingOrchestrator.close().catch(() => undefined);
          await dispatcherService.close().catch(() => undefined);
          try {
            unityPreviewService.close();
          } catch {
            // ignore
          }
          await pluginHost.closeAll().catch(() => undefined);
          try {
            localDesktopAuth.cleanup();
          } catch {
            // ignore
          }
          if (db.open) {
            db.close();
          }
        })();
      }
      return closePromise;
    };

    return {
      app,
      ctx,
      wsHub,
      db,
      localDesktopAuth,
      localDiagnosticLogger,
      transcriptCoalescer,
      dispatcherService,
      schedulingOrchestrator,
      relayService,
      lanPairingService,
      lanDiscoveryResponder,
      startBackgroundServices,
      startLanDiscovery,
      runPeriodicMaintenanceSweep,
      close,
    };
  } catch (err) {
    localDiagnosticLogger.logError({
      domain: "system",
      event: "system.startup_error",
      error: err,
      message: "Server initialization failed",
    });
    serverClosing = true;
    if (cleanupMemorySweepTimer) {
      clearInterval(cleanupMemorySweepTimer);
      cleanupMemorySweepTimer = null;
    }
    if (cleanupAutomationSweepTimer) {
      clearInterval(cleanupAutomationSweepTimer);
      cleanupAutomationSweepTimer = null;
    }
    if (cleanupResidentHibernateTimer) {
      clearInterval(cleanupResidentHibernateTimer);
      cleanupResidentHibernateTimer = null;
    }
    cleanupSubscriptionUsage?.markClosed();
    const cleanupAppClosePromise = cleanupApp?.close().catch(() => undefined);
    await cleanupWsHub?.close().catch(() => undefined);
    await cleanupAppClosePromise;
    await cleanupLanDiscovery?.close().catch(() => undefined);
    await cleanupRelay?.close().catch(() => undefined);
    await cleanupOrchestrator?.close().catch(() => undefined);
    await cleanupDispatcher?.close().catch(() => undefined);
    try {
      cleanupUnityPreview?.close();
    } catch {
      // ignore
    }
    await cleanupPluginHost?.closeAll().catch(() => undefined);
    try {
      cleanupLocalDesktopAuth?.cleanup();
    } catch {
      // ignore
    }
    if (db.open) {
      db.close();
    }
    throw err;
  }
}
