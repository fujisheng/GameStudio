import crypto from "node:crypto";
import { TaskTokenPayloadSchema, type TaskTokenPayload } from "@gamestudio/protocol";

/** 鉴权与令牌错误（携带 HTTP 状态码 401/403） */
export class AuthError extends Error {
  readonly statusCode: 401 | 403;
  readonly code: string;

  constructor(message: string, statusCode: 401 | 403 = 401, code = "UNAUTHORIZED") {
    super(message);
    this.name = "AuthError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

/** 计算 Session / Runner Token 的 SHA-256 持久化摘要 */
export function hashToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

/** 生成高熵随机不透明令牌 */
export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

/** 内存态 runId 吊销集合（带过期自动清理，防止长期运行内存增长） */
export class TaskTokenRevocationSet {
  private readonly revoked = new Map<string, number>();
  private readonly defaultTtlSec: number;

  constructor(defaultTtlSec = 24 * 3600) {
    this.defaultTtlSec =
      Number.isFinite(defaultTtlSec) && defaultTtlSec > 0
        ? Math.trunc(defaultTtlSec)
        : 24 * 3600;
  }

  revoke(runId: string, expiresAtEpochSec?: number): void {
    const nowSec = Math.floor(Date.now() / 1000);
    this.prune(nowSec);
    // 默认保留吊销记录覆盖完整 task_token 生命周期
    const expiry = expiresAtEpochSec ?? nowSec + this.defaultTtlSec;
    this.revoked.set(runId, expiry);
  }

  isRevoked(runId: string): boolean {
    const nowSec = Math.floor(Date.now() / 1000);
    const expiry = this.revoked.get(runId);
    if (expiry === undefined) {
      return false;
    }
    if (expiry <= nowSec) {
      this.revoked.delete(runId);
      return false;
    }
    return true;
  }

  private prune(nowSec: number): void {
    for (const [runId, expiry] of this.revoked.entries()) {
      if (expiry <= nowSec) {
        this.revoked.delete(runId);
      }
    }
  }
}

function computeHmacSignature(encodedPayload: string, secret: string): string {
  return crypto
    .createHmac("sha256", secret)
    .update(encodedPayload)
    .digest("base64url");
}

/** 签发无状态 HMAC-SHA256 作用域任务令牌（base64url(payload).hmacSha256） */
export function signTaskToken(payload: TaskTokenPayload, secret: string): string {
  const validated = TaskTokenPayloadSchema.parse(payload);
  const encodedPayload = Buffer.from(JSON.stringify(validated), "utf8").toString(
    "base64url",
  );
  const signature = computeHmacSignature(encodedPayload, secret);
  return `${encodedPayload}.${signature}`;
}

/** 校验任务令牌签名、结构、吊销状态与有效期 */
export function verifyTaskToken(
  token: string,
  secret: string,
  revocationSet: TaskTokenRevocationSet,
): TaskTokenPayload {
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new AuthError("Malformed task token", 401, "INVALID_TOKEN");
  }

  const [encodedPayload, providedSig] = parts;
  const expectedSig = computeHmacSignature(encodedPayload, secret);
  const providedBuf = Buffer.from(providedSig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");

  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    throw new AuthError("Invalid task token signature", 401, "INVALID_TOKEN");
  }

  let rawJson: unknown;
  try {
    rawJson = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8"));
  } catch {
    throw new AuthError("Corrupted task token payload", 401, "INVALID_TOKEN");
  }

  const parsed = TaskTokenPayloadSchema.safeParse(rawJson);
  if (!parsed.success) {
    throw new AuthError("Invalid task token schema", 401, "INVALID_TOKEN");
  }

  const payload = parsed.data;
  if (revocationSet.isRevoked(payload.runId)) {
    throw new AuthError("Task token has been revoked", 403, "TOKEN_REVOKED");
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.exp <= nowSec) {
    throw new AuthError("Task token has expired", 401, "TOKEN_EXPIRED");
  }

  return payload;
}
