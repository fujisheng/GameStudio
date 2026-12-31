import type Database from "better-sqlite3";
import type {
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
  preHandlerHookHandler,
} from "fastify";
import { ZodError, type ZodType, type ZodTypeDef } from "zod";
import type { UserPermission } from "@gamestudio/protocol";
import type { AuthService, AuthSessionKind, AuthUser } from "../auth/auth-service.js";
import type { LocalDesktopAuthManager } from "../auth/local-desktop-auth.js";
import { AuthError, type TaskTokenRevocationSet } from "../auth/tokens.js";
import type { ServerConfig } from "../config.js";
import type { LocalDiagnosticLogger } from "../diagnostics/index.js";
import type { TranscriptCoalescer } from "../realtime/transcript-buffer.js";
import type { WsHub } from "../realtime/ws-hub.js";
import type { RelayService } from "../relay/relay-service.js";
import type { ArtifactService } from "../services/artifact-service.js";
import type { BlockerService } from "../services/blocker-service.js";
import type { BlueprintService } from "../services/blueprint-service.js";
import type { ConversationService } from "../services/conversation-service.js";
import type { DagService } from "../services/dag-service.js";
import type { DiscussionService } from "../services/discussion-service.js";
import type { DispatcherService } from "../services/dispatcher-service.js";
import type { EvolutionService } from "../services/evolution-service.js";
import type { GateService } from "../services/gate-service.js";
import type { InboxReadStateService } from "../services/inbox-read-state-service.js";
import { ServiceError } from "../services/json-helpers.js";
import { logRuntimeEvent, sanitizeLogPath } from "../lib/runtime-log.js";
import type { LockService } from "../services/lock-service.js";
import type { McpDispatcher } from "../services/mcp-dispatcher.js";
import type { MemberService } from "../services/member-service.js";
import type { MemberIdentityService } from "../org/member-identity-service.js";
import type { OrgSettingsService } from "../org/org-settings-service.js";
import type { MemberOrgAclService } from "../org/member-org-acl.js";
import type { MemberTemplateService } from "../org/member-template-service.js";
import type { WorkItemService } from "../org/work-item-service.js";
import type { BoardTimelineService } from "../org/board-timeline-service.js";
import type { MemberProfileService } from "../org/member-profile-service.js";
import type { MemoryFreshnessService } from "../org/memory-freshness-service.js";
import type { OrgGraphService } from "../org/org-graph-service.js";
import type { OrgGuardrailService } from "../org/org-guardrail-service.js";
import type { MemberReadContextGateway } from "../org/member-read-context-gateway.js";
import type { BotTurnRunner } from "../org/bot-turn-runner.js";
import type { OrgMessageBus } from "../org/org-message-bus.js";
import type { DirectorDigestService } from "../org/director-digest-service.js";
import type { StudioMemberService } from "../org/studio-member-service.js";
import type { OrgAutomationService } from "../org/org-automation-service.js";
import type { OrgExternalChannelService } from "../org/org-external-channel-service.js";
import type { OrgBridgeService, AuthenticatedBridgeContext } from "../org/org-bridge-service.js";
import type { SchedulingOrchestrator } from "../scheduling/scheduling-orchestrator.js";
import type { ProjectService } from "../services/project-service.js";
import type { RunnerService } from "../services/runner-service.js";
import type { SchedulerService } from "../services/scheduler-service.js";
import type { SkillService } from "../services/skill-service.js";
import type { CapabilityRunnerService } from "../services/capability-runner-service.js";
import type { SubscriptionUsageService } from "../services/subscription-usage-service.js";
import type { LanPairingService } from "../services/lan-pairing-service.js";
import type { TaskService } from "../services/task-service.js";
import type { StudioPluginService } from "../services/studio-plugin-service.js";
import type { UnityPreviewService } from "../services/unity-preview-service.js";
import type { StudioPluginHost } from "../plugins/host.js";
import type { UpdateDistributionService } from "../services/update-distribution-service.js";
import type { SystemFontsService } from "../services/system-fonts-service.js";
import type { OnboardingService } from "../services/onboarding-service.js";
import type { WorkflowService } from "../services/workflow-service.js";

export interface RunnerAuthInfo {
  tokenId: string;
  runnerId: string | null;
}

declare module "fastify" {
  interface FastifyRequest {
    authUser?: AuthUser;
    authSessionKind?: AuthSessionKind;
    runnerAuth?: RunnerAuthInfo;
    bridgeAuth?: AuthenticatedBridgeContext;
  }
}

/** 严格 HTML 沙箱响应安全策略头，禁止跨源访问及内嵌脚本越权 */
export const SANDBOX_CSP_HEADER =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'none'; frame-ancestors 'self'";

/** 原生桌面 / 手机壳（Tauri / Electron / Capacitor）与本地开发显式允许的跨源列表 */
export const ALLOWED_NATIVE_APP_ORIGINS: ReadonlySet<string> = new Set([
  "tauri://localhost",
  "http://tauri.localhost",
  "https://tauri.localhost",
  "gamestudio://localhost",
  "capacitor://localhost",
  "http://localhost",
  "https://localhost",
]);

function extractOriginFromHeader(value: string | undefined): string | null {
  if (!value) {
    return null;
  }
  try {
    const parsed = new URL(value);
    if (!parsed.protocol || !parsed.host) {
      return null;
    }
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

export function resolveAllowedCorsOrigin(
  originHeader: string | undefined,
  extraOriginsCsv?: string,
): string | null {
  if (!originHeader) {
    return null;
  }
  const normalized = originHeader.trim();
  if (ALLOWED_NATIVE_APP_ORIGINS.has(normalized)) {
    return normalized;
  }
  if (/^http:\/\/localhost:\d+$/i.test(normalized) || /^http:\/\/127\.0\.0\.1:\d+$/i.test(normalized)) {
    return normalized;
  }
  if (extraOriginsCsv) {
    const extra = extraOriginsCsv
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    if (extra.includes(normalized)) {
      return normalized;
    }
  }
  return null;
}

export function resolveSandboxCspHeader(req?: FastifyRequest): string {
  if (!req) {
    return SANDBOX_CSP_HEADER;
  }
  const originHeader =
    typeof req.headers.origin === "string"
      ? req.headers.origin
      : extractOriginFromHeader(
          typeof req.headers.referer === "string"
            ? req.headers.referer
            : undefined,
        );
  const allowedOrigin = resolveAllowedCorsOrigin(
    originHeader ?? undefined,
    process.env.STUDIO_ALLOWED_ORIGINS,
  );
  if (!allowedOrigin) {
    return SANDBOX_CSP_HEADER;
  }
  return SANDBOX_CSP_HEADER.replace(
    "frame-ancestors 'self'",
    `frame-ancestors 'self' ${allowedOrigin}`,
  );
}

/** 构造适用于 WebGL/WASM 游戏沙箱的路径隔离 CSP 响应头（不放开无关接口与 Cookie） */
export function resolveWebGlSandboxCspHeader(
  req: FastifyRequest | undefined,
  sandboxPathPrefix: string,
): string {
  const cleanPrefix = sandboxPathPrefix.startsWith("/")
    ? sandboxPathPrefix.endsWith("/")
      ? sandboxPathPrefix
      : `${sandboxPathPrefix}/`
    : `/${sandboxPathPrefix.replace(/\/+$/, "")}/`;

  let originPrefix = cleanPrefix;
  if (req) {
    const rawHost =
      typeof req.headers.host === "string" ? req.headers.host.trim() : "";
    const safeHost = /^[a-zA-Z0-9.:\[\]-]+$/.test(rawHost) ? rawHost : "";
    const rawProto =
      typeof req.headers["x-forwarded-proto"] === "string"
        ? req.headers["x-forwarded-proto"].split(",")[0]?.trim()
        : req.protocol;
    const safeProto = rawProto === "https" ? "https" : "http";
    if (safeHost) {
      originPrefix = `${safeProto}://${safeHost}${cleanPrefix}`;
    }
  }

  let frameAncestors = "frame-ancestors 'self'";
  if (req) {
    const originHeader =
      typeof req.headers.origin === "string"
        ? req.headers.origin
        : extractOriginFromHeader(
            typeof req.headers.referer === "string"
              ? req.headers.referer
              : undefined,
          );
    const allowedOrigin = resolveAllowedCorsOrigin(
      originHeader ?? undefined,
      process.env.STUDIO_ALLOWED_ORIGINS,
    );
    if (allowedOrigin) {
      frameAncestors = `frame-ancestors 'self' ${allowedOrigin}`;
    }
  }

  return [
    `default-src 'self' ${originPrefix}`,
    `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob: ${originPrefix}`,
    `style-src 'self' 'unsafe-inline' ${originPrefix}`,
    `img-src 'self' data: blob: ${originPrefix}`,
    `media-src 'self' data: blob: ${originPrefix}`,
    `font-src 'self' data: blob: ${originPrefix}`,
    `connect-src 'self' blob: data: ${originPrefix}`,
    `worker-src 'self' blob: ${originPrefix}`,
    frameAncestors,
  ].join("; ");
}

/** 全量注入 HTTP 路由共享的应用依赖上下文 */
export interface ServerRestartResponse {
  mode: "daemon_restart" | "self_respawn" | "unsupported";
  message: string;
}

export type ServerRestartHook = (input: {
  reason?: string;
}) => Promise<ServerRestartResponse> | ServerRestartResponse;

export interface SelfRebuildResult {
  ok: boolean;
  output: string;
  durationMs: number;
}

export type SelfRebuildHook = () => Promise<SelfRebuildResult> | SelfRebuildResult;

export interface AppContext {
  config: ServerConfig;
  db: Database.Database;
  producerMemberId: string;
  authService: AuthService;
  localDesktopAuth?: LocalDesktopAuthManager;
  revocationSet: TaskTokenRevocationSet;
  projectService: ProjectService;
  runnerService: RunnerService;
  skillService: SkillService;
  capabilityRunnerService: CapabilityRunnerService;
  memberService: MemberService;
  memberIdentityService: MemberIdentityService;
  orgSettingsService: OrgSettingsService;
  memberOrgAclService: MemberOrgAclService;
  memberTemplateService: MemberTemplateService;
  workItemService: WorkItemService;
  boardTimelineService: BoardTimelineService;
  memberProfileService: MemberProfileService;
  memoryFreshnessService: MemoryFreshnessService;
  orgMessageBus: OrgMessageBus;
  directorDigestService: DirectorDigestService;
  orgGraphService: OrgGraphService;
  orgGuardrailService: OrgGuardrailService;
  memberReadContextGateway: MemberReadContextGateway;
  botTurnRunner: BotTurnRunner;
  studioMemberService: StudioMemberService;
  orgAutomationService: OrgAutomationService;
  orgExternalChannelService: OrgExternalChannelService;
  orgBridgeService: OrgBridgeService;
  dagService: DagService;
  taskService: TaskService;
  schedulerService: SchedulerService;
  lockService: LockService;
  blockerService: BlockerService;
  gateService: GateService;
  inboxReadStateService?: InboxReadStateService;
  emitInboxUpdatedForUser?: (userId: string) => void;
  artifactService: ArtifactService;
  conversationService: ConversationService;
  workflowService: WorkflowService;
  discussionService: DiscussionService;
  blueprintService: BlueprintService;
  schedulingOrchestrator: SchedulingOrchestrator;
  dispatcherService: DispatcherService;
  evolutionService: EvolutionService;
  mcpDispatcher: McpDispatcher;
  transcriptCoalescer: TranscriptCoalescer;
  wsHub: WsHub;
  relayService: RelayService;
  subscriptionUsageService: SubscriptionUsageService;
  lanPairingService: LanPairingService;
  updateDistributionService: UpdateDistributionService;
  studioPluginService: StudioPluginService;
  unityPreviewService: UnityPreviewService;
  systemFontsService: SystemFontsService;
  onboardingService: OnboardingService;
  pluginHost: StudioPluginHost;
  serverStartedAt: number;
  serverRuntimeMode?: "repo_dev" | "bundled_desktop" | "standalone";
  localDiagnosticLogger?: LocalDiagnosticLogger;
  monorepoRoot?: string;
  onRequestServerRestart?: ServerRestartHook;
  runSelfRebuild?: SelfRebuildHook;
}

export interface AuthMiddlewareContext {
  config: Pick<ServerConfig, "cookieName" | "sessionTtlSec" | "cookieSecure">;
  authService: Pick<
    AuthService,
    | "verifySessionTokenWithMeta"
    | "hasPermission"
    | "canUserAccessProject"
    | "getAccessibleProjectIds"
    | "verifyRunnerToken"
  >;
}

/** 统一校验请求体或查询参数并抛出 400 ServiceError */
export function validateInput<T>(
  schema: ZodType<T, ZodTypeDef, unknown>,
  input: unknown,
  code = "VALIDATION_ERROR",
): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new ServiceError(
      result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") ||
        "Validation failed",
      400,
      code,
    );
  }
  return result.data;
}

/** 从 Authorization Bearer 头解析原始令牌 */
export function extractBearerToken(req: FastifyRequest): string {
  const header = req.headers.authorization;
  if (typeof header !== "string" || !header.startsWith("Bearer ")) {
    return "";
  }
  return header.slice(7).trim();
}

export interface CandidateSessionToken {
  token: string;
  source: "cookie" | "bearer" | "query";
}

/** 按优先级提取请求中携带的所有候选会话令牌，避免过期 Cookie 遮蔽有效 Bearer Token */
export function extractCandidateSessionTokens(
  ctx: Pick<AuthMiddlewareContext, "config">,
  req: FastifyRequest,
): CandidateSessionToken[] {
  const candidates: CandidateSessionToken[] = [];
  const seen = new Set<string>();
  const pushUnique = (token: string, source: CandidateSessionToken["source"]) => {
    const clean = token.trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    candidates.push({ token: clean, source });
  };

  const cookieToken = req.cookies?.[ctx.config.cookieName];
  if (typeof cookieToken === "string" && cookieToken.trim()) {
    pushUnique(cookieToken, "cookie");
  }
  const bearer = extractBearerToken(req);
  if (bearer) {
    pushUnique(bearer, "bearer");
  }
  if (req.method === "GET") {
    const pathname = (req.url ?? "").split("?")[0] ?? "";
    if (
      pathname.startsWith("/api/artifacts/") ||
      pathname.startsWith("/api/capabilities/runs/") ||
      /^\/api\/discussions\/[^/]+\/attachments\//.test(pathname) ||
      /^\/api\/dispatch\/global\/attachments\/[^/]+$/.test(pathname) ||
      /^\/api\/projects\/[^/]+\/dispatch\/attachments\/[^/]+$/.test(pathname) ||
      /^\/api\/projects\/[^/]+\/knowledge\/raw$/.test(pathname) ||
      /^\/api\/projects\/[^/]+\/task-reports\/[^/]+\/diff-raw$/.test(pathname) ||
      /^\/api\/projects\/[^/]+\/task-reports\/[^/]+\/media\/[^/]+$/.test(pathname) ||
      /^\/api\/users\/[^/]+\/avatar$/.test(pathname)
    ) {
      const query = req.query as Record<string, unknown> | undefined;
      const queryToken = query?.sessionToken;
      if (typeof queryToken === "string" && queryToken.trim()) {
        pushUnique(queryToken, "query");
      }
    }
  }
  return candidates;
}

/** 统一提取用户会话令牌：Cookie 优先，其次 Bearer Token，文件直链 GET 允许 ?sessionToken */
export function extractUserSessionToken(
  ctx: Pick<AuthMiddlewareContext, "config">,
  req: FastifyRequest,
): string {
  return extractCandidateSessionTokens(ctx, req)[0]?.token ?? "";
}

function resolveSessionUser(
  ctx: Pick<AuthMiddlewareContext, "config" | "authService">,
  req: FastifyRequest,
  reply: FastifyReply,
): { user: AuthUser; sessionKind: AuthSessionKind } | null {
  const candidates = extractCandidateSessionTokens(ctx, req);
  for (const cand of candidates) {
    const verified = ctx.authService.verifySessionTokenWithMeta(cand.token);
    if (!verified) continue;
    if (cand.source === "cookie" && verified.renewed) {
      reply.setCookie(ctx.config.cookieName, cand.token, {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        maxAge: ctx.config.sessionTtlSec,
        secure: ctx.config.cookieSecure,
      });
    }
    return {
      user: verified.user,
      sessionKind: verified.sessionKind,
    };
  }
  return null;
}

function logAuthRejection(
  ctx: Pick<AuthMiddlewareContext, "config">,
  req: FastifyRequest,
  code: string,
  statusCode: number,
): void {
  const candidates = extractCandidateSessionTokens(ctx, req);
  logRuntimeEvent("warn", "http.auth", "auth.rejected", {
    statusCode,
    code,
    method: req.method,
    path: sanitizeLogPath(req.url),
    remoteAddress: req.socket?.remoteAddress ?? null,
    hadCookie: candidates.some((c) => c.source === "cookie"),
    hadBearer: candidates.some((c) => c.source === "bearer"),
    hadQueryToken: candidates.some((c) => c.source === "query"),
  });
}

/** 人类制作人 / Web 客户端 Session Cookie / Bearer 鉴权守卫 */
export function requireUserSession(
  ctx: Pick<AuthMiddlewareContext, "config" | "authService">,
): preHandlerHookHandler {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const resolved = resolveSessionUser(ctx, req, reply);
    if (!resolved) {
      logAuthRejection(ctx, req, "UNAUTHORIZED", 401);
      throw new AuthError("Authentication required", 401, "UNAUTHORIZED");
    }
    req.authUser = resolved.user;
    req.authSessionKind = resolved.sessionKind;
  };
}

/** 校验当前登录用户是否具备目标权限及项目访问范围 */
export function assertUserPermission(
  ctx: Pick<AuthMiddlewareContext, "authService">,
  user: AuthUser,
  permission: UserPermission,
  projectId?: string | null,
): void {
  const scopedProjectId = projectId ?? undefined;
  if (!ctx.authService.hasPermission(user, permission, scopedProjectId)) {
    throw new AuthError(
      `Permission '${permission}' denied`,
      403,
      "FORBIDDEN",
    );
  }
}

/** 校验当前登录用户是否有权查看指定项目 */
export function assertProjectVisible(
  ctx: Pick<AuthMiddlewareContext, "authService">,
  user: AuthUser,
  projectId: string,
): void {
  if (!ctx.authService.canUserAccessProject(user, projectId)) {
    throw new AuthError(
      `Project '${projectId}' access denied`,
      403,
      "FORBIDDEN",
    );
  }
}

/** 按当前用户可见项目集合过滤列表 */
export function filterVisibleByProject<T>(
  ctx: Pick<AuthMiddlewareContext, "authService">,
  user: AuthUser,
  items: readonly T[],
  getProjectId: (item: T) => string | null | undefined,
): T[] {
  const allowed = ctx.authService.getAccessibleProjectIds(user);
  if (allowed === null) {
    return [...items];
  }
  return items.filter((item) => {
    const pid = getProjectId(item);
    return !pid || allowed.has(pid);
  });
}

/** 带权限校验的用户鉴权 preHandler 守卫 */
export function requirePermission(
  ctx: Pick<AuthMiddlewareContext, "config" | "authService">,
  permission: UserPermission,
  resolveProjectId?: (req: FastifyRequest) => string | undefined,
): preHandlerHookHandler {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const resolved = resolveSessionUser(ctx, req, reply);
    if (!resolved) {
      logAuthRejection(ctx, req, "UNAUTHORIZED", 401);
      throw new AuthError("Authentication required", 401, "UNAUTHORIZED");
    }
    req.authUser = resolved.user;
    req.authSessionKind = resolved.sessionKind;
    const projectId = resolveProjectId ? resolveProjectId(req) : undefined;
    try {
      assertUserPermission(ctx, resolved.user, permission, projectId);
    } catch (err) {
      logAuthRejection(ctx, req, "FORBIDDEN", 403);
      throw err;
    }
  };
}

/** Runner Bearer Token 鉴权守卫 */
export function requireRunnerAuth(
  ctx: Pick<AuthMiddlewareContext, "authService">,
): preHandlerHookHandler {
  return async (req: FastifyRequest) => {
    const token = extractBearerToken(req);
    const verified = ctx.authService.verifyRunnerToken(token);
    if (!verified) {
      logRuntimeEvent("warn", "http.auth", "runner_auth_rejected", {
        statusCode: 401,
        code: "UNAUTHORIZED",
        method: req.method,
        path: sanitizeLogPath(req.url),
        remoteAddress: req.socket?.remoteAddress ?? null,
        hadBearer: Boolean(token),
      });
      throw new AuthError("Valid runner token required", 401, "UNAUTHORIZED");
    }
    req.runnerAuth = {
      tokenId: verified.id,
      runnerId: verified.runnerId,
    };
  };
}

/** 统一输出沙箱页面安全响应头并禁止透传 Cookie */
export function applySandboxSecurityHeaders(
  reply: FastifyReply,
  req?: FastifyRequest,
): void {
  reply.removeHeader("set-cookie");
  reply.header("Content-Security-Policy", resolveSandboxCspHeader(req));
  reply.header("X-Content-Type-Options", "nosniff");
  reply.header("Referrer-Policy", "no-referrer");
}

/** 输出 Unity WebGL / WASM 游戏沙箱专用安全响应头（严格限定前缀来源 + 剥离 Cookie） */
export function applyWebGlSandboxSecurityHeaders(
  reply: FastifyReply,
  req: FastifyRequest | undefined,
  sandboxPathPrefix: string,
): void {
  reply.removeHeader("set-cookie");
  reply.header(
    "Content-Security-Policy",
    resolveWebGlSandboxCspHeader(req, sandboxPathPrefix),
  );
  reply.header("Access-Control-Allow-Origin", "*");
  reply.header("Cross-Origin-Resource-Policy", "cross-origin");
  reply.header("X-Content-Type-Options", "nosniff");
  reply.header("Referrer-Policy", "no-referrer");
}

/** 统一注册全局 HTTP 异常映射，避免各路由文件重复编写 try/catch 样板 */
export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((err: unknown, req, reply) => {
    if (err instanceof AuthError || err instanceof ServiceError) {
      if (
        err.statusCode === 401 ||
        err.statusCode === 403 ||
        err.statusCode === 429 ||
        err.statusCode >= 500
      ) {
        logRuntimeEvent(
          err.statusCode >= 500 ? "error" : "warn",
          err.statusCode >= 500 ? "http.error" : "http.auth",
          err.statusCode >= 500 ? "system.http_error" : "auth.rejected",
          {
            statusCode: err.statusCode,
            code: err.code,
            method: req.method,
            path: sanitizeLogPath(req.url),
            message: err.message,
            ...(err.statusCode >= 500 ? { error: err } : {}),
          },
        );
      }
      return reply.status(err.statusCode).send({
        error: err.code,
        message: err.message,
      });
    }

    if (err instanceof ZodError) {
      return reply.status(400).send({
        error: "VALIDATION_ERROR",
        message: err.issues.map((i) => i.message).join("; "),
      });
    }

    if (
      typeof err === "object" &&
      err !== null &&
      "statusCode" in err &&
      typeof (err as { statusCode?: unknown }).statusCode === "number"
    ) {
      const fastifyErr = err as {
        statusCode: number;
        code?: string;
        message?: string;
      };
      const status =
        fastifyErr.statusCode >= 400 && fastifyErr.statusCode < 600
          ? fastifyErr.statusCode
          : 500;
      if (
        status === 401 ||
        status === 403 ||
        status === 429 ||
        status >= 500
      ) {
        logRuntimeEvent(
          status >= 500 ? "error" : "warn",
          status >= 500 ? "http.error" : "http.auth",
          status >= 500 ? "system.http_error" : "auth.rejected",
          {
            statusCode: status,
            code: fastifyErr.code ?? "HTTP_ERROR",
            method: req.method,
            path: sanitizeLogPath(req.url),
            message: fastifyErr.message ?? "Request failed",
            ...(status >= 500 ? { error: err } : {}),
          },
        );
      }
      return reply.status(status).send({
        error: fastifyErr.code ?? "HTTP_ERROR",
        message: fastifyErr.message ?? "Request failed",
      });
    }

    logRuntimeEvent("error", "http.error", "system.unhandled_error", {
      statusCode: 500,
      method: req.method,
      path: sanitizeLogPath(req.url),
      message: err instanceof Error ? err.message : String(err),
      error: err,
    });
    return reply.status(500).send({
      error: "INTERNAL_ERROR",
      message: "Internal server error",
    });
  });
}
