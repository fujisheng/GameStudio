import type Database from "better-sqlite3";
import type {
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
  preHandlerHookHandler,
} from "fastify";
import { ZodError, type ZodType, type ZodTypeDef } from "zod";
import type { AuthService, AuthUser } from "../auth/auth-service.js";
import { AuthError, type TaskTokenRevocationSet } from "../auth/tokens.js";
import type { ServerConfig } from "../config.js";
import type { TranscriptCoalescer } from "../realtime/transcript-buffer.js";
import type { WsHub } from "../realtime/ws-hub.js";
import type { ArtifactService } from "../services/artifact-service.js";
import type { BlockerService } from "../services/blocker-service.js";
import type { ConversationService } from "../services/conversation-service.js";
import type { DagService } from "../services/dag-service.js";
import type { GateService } from "../services/gate-service.js";
import { ServiceError } from "../services/json-helpers.js";
import type { LockService } from "../services/lock-service.js";
import type { McpDispatcher } from "../services/mcp-dispatcher.js";
import type { MemberService } from "../services/member-service.js";
import type { ProjectService } from "../services/project-service.js";
import type { RunnerService } from "../services/runner-service.js";
import type { SchedulerService } from "../services/scheduler-service.js";
import type { SkillService } from "../services/skill-service.js";
import type { TaskService } from "../services/task-service.js";

export interface RunnerAuthInfo {
  tokenId: string;
  runnerId: string | null;
}

declare module "fastify" {
  interface FastifyRequest {
    authUser?: AuthUser;
    runnerAuth?: RunnerAuthInfo;
  }
}

/** 严格 HTML 沙箱响应安全策略头，禁止跨源访问及内嵌脚本越权 */
export const SANDBOX_CSP_HEADER =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'none'; frame-ancestors 'self'";

/** 全量注入 HTTP 路由共享的应用依赖上下文 */
export interface AppContext {
  config: ServerConfig;
  db: Database.Database;
  producerMemberId: string;
  authService: AuthService;
  revocationSet: TaskTokenRevocationSet;
  projectService: ProjectService;
  runnerService: RunnerService;
  skillService: SkillService;
  memberService: MemberService;
  dagService: DagService;
  taskService: TaskService;
  schedulerService: SchedulerService;
  lockService: LockService;
  blockerService: BlockerService;
  gateService: GateService;
  artifactService: ArtifactService;
  conversationService: ConversationService;
  mcpDispatcher: McpDispatcher;
  transcriptCoalescer: TranscriptCoalescer;
  wsHub: WsHub;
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

/** 人类制作人 / Web 客户端 Session Cookie 鉴权守卫 */
export function requireUserSession(ctx: AppContext): preHandlerHookHandler {
  return async (req: FastifyRequest) => {
    const rawToken = req.cookies?.[ctx.config.cookieName] ?? "";
    const user = ctx.authService.verifySessionToken(rawToken);
    if (!user) {
      throw new AuthError("Authentication required", 401, "UNAUTHORIZED");
    }
    req.authUser = user;
  };
}

/** Runner Bearer Token 鉴权守卫 */
export function requireRunnerAuth(ctx: AppContext): preHandlerHookHandler {
  return async (req: FastifyRequest) => {
    const token = extractBearerToken(req);
    const verified = ctx.authService.verifyRunnerToken(token);
    if (!verified) {
      throw new AuthError("Valid runner token required", 401, "UNAUTHORIZED");
    }
    req.runnerAuth = {
      tokenId: verified.id,
      runnerId: verified.runnerId,
    };
  };
}

/** 统一输出沙箱页面安全响应头并禁止透传 Cookie */
export function applySandboxSecurityHeaders(reply: FastifyReply): void {
  reply.removeHeader("set-cookie");
  reply.header("Content-Security-Policy", SANDBOX_CSP_HEADER);
  reply.header("X-Content-Type-Options", "nosniff");
  reply.header("Referrer-Policy", "no-referrer");
}

/** 统一注册全局 HTTP 异常映射，避免各路由文件重复编写 try/catch 样板 */
export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((err: unknown, _req, reply) => {
    if (err instanceof AuthError || err instanceof ServiceError) {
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
      return reply.status(status).send({
        error: fastifyErr.code ?? "HTTP_ERROR",
        message: fastifyErr.message ?? "Request failed",
      });
    }

    return reply.status(500).send({
      error: "INTERNAL_ERROR",
      message: "Internal server error",
    });
  });
}
