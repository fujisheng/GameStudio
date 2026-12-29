import { z } from "zod";
import { redactSensitiveText } from "./redaction.js";

/**
 * Pure leaf module defining the canonical 12-category scheduling error taxonomy
 * and deterministic error classifier.
 *
 * Imports ONLY `zod` and `./redaction.js`.
 */

export const SchedulingErrorCategorySchema = z.enum([
  "network_error",
  "auth_failed",
  "credential_expired",
  "model_unavailable",
  "model_capability_mismatch",
  "rate_limited",
  "quota_exhausted",
  "cli_not_installed",
  "workspace_create_failed",
  "disk_space_low",
  "permission_denied",
  "execution_timeout",
]);
export type SchedulingErrorCategory = z.infer<typeof SchedulingErrorCategorySchema>;

export interface SchedulingErrorMeta {
  labelZh: string;
  defaultRetryable: boolean;
  requiresUserAction: boolean;
  defaultRecoveryHintZh: string;
}

export const SCHEDULING_ERROR_META: Readonly<
  Record<SchedulingErrorCategory, SchedulingErrorMeta>
> = {
  network_error: {
    labelZh: "网络连接异常",
    defaultRetryable: true,
    requiresUserAction: false,
    defaultRecoveryHintZh: "检查本机网络或代理，网络恢复后自动重试。",
  },
  auth_failed: {
    labelZh: "认证失败",
    defaultRetryable: false,
    requiresUserAction: true,
    defaultRecoveryHintZh:
      "所选模型 Provider 未登录或密钥无效，请在「设置 → 模型与执行器」完成认证后原地恢复。",
  },
  credential_expired: {
    labelZh: "凭证已过期",
    defaultRetryable: false,
    requiresUserAction: true,
    defaultRecoveryHintZh: "凭证已过期，请重新登录或更新 API Key 后原地恢复。",
  },
  model_unavailable: {
    labelZh: "模型不可用",
    defaultRetryable: true,
    requiresUserAction: false,
    defaultRecoveryHintZh: "当前模型不可用或已下线，请切换模型或启用备选池。",
  },
  model_capability_mismatch: {
    labelZh: "模型能力不匹配",
    defaultRetryable: false,
    requiresUserAction: true,
    defaultRecoveryHintZh:
      "模型池中无满足任务能力标签或难度的模型，请补充模型或降低任务要求。",
  },
  rate_limited: {
    labelZh: "触发限流",
    defaultRetryable: true,
    requiresUserAction: false,
    defaultRecoveryHintZh: "触发限流，已按冷却策略调度或切换备选模型。",
  },
  quota_exhausted: {
    labelZh: "额度已耗尽",
    defaultRetryable: true,
    requiresUserAction: true,
    defaultRecoveryHintZh: "额度已耗尽，请充值、切换账号或配置备用模型后恢复。",
  },
  cli_not_installed: {
    labelZh: "CLI 未安装",
    defaultRetryable: false,
    requiresUserAction: true,
    defaultRecoveryHintZh: "未检测到对应 CLI 可执行文件，请安装或配置路径后重试。",
  },
  workspace_create_failed: {
    labelZh: "工作区创建失败",
    defaultRetryable: false,
    requiresUserAction: true,
    defaultRecoveryHintZh:
      "工作区创建失败，请检查 Git 仓库状态或清理锁文件后重试。",
  },
  disk_space_low: {
    labelZh: "磁盘空间不足",
    defaultRetryable: false,
    requiresUserAction: true,
    defaultRecoveryHintZh:
      "目标磁盘剩余空间不足（隔离模式需 >=512MB，共享 >=100MB），请清理空间后重试。",
  },
  permission_denied: {
    labelZh: "权限不足",
    defaultRetryable: false,
    requiresUserAction: true,
    defaultRecoveryHintZh: "文件或目录权限不足，请检查工作目录权限与安全软件拦截。",
  },
  execution_timeout: {
    labelZh: "执行超时",
    defaultRetryable: true,
    requiresUserAction: false,
    defaultRecoveryHintZh: "执行超时，请缩小任务范围或检查子进程是否卡住。",
  },
};

export const ClassifiedSchedulingErrorSchema = z.object({
  category: SchedulingErrorCategorySchema,
  retryable: z.boolean(),
  requiresUserAction: z.boolean(),
  summary: z.string().min(1).max(500),
  recoveryHint: z.string().min(1).max(500),
  providerId: z.string().min(1).optional(),
  modelId: z.string().min(1).optional(),
  rpcCode: z.union([z.number().int(), z.string().min(1)]).optional(),
});
export type ClassifiedSchedulingError = z.infer<
  typeof ClassifiedSchedulingErrorSchema
>;

export interface ClassifySchedulingErrorInput {
  message: string;
  code?: number | string | null;
  data?: unknown;
  providerId?: string | null;
  modelId?: string | null;
}

const CREDENTIAL_EXPIRED_RE =
  /\b(?:expired\s+(?:api[\s_-]?key|token|credential|session)|(?:oauth\s+)?token\s+expired|invalid_grant|token\s+refresh\s+failed|auth(?:entication)?\s+expired|credential\s+expired|jwt\s+expired)\b/i;

const AUTH_FAILED_RE =
  /ACP\s+error\s*\(\s*-32000\s*\)|provider\s+authentication\s+required|authentication\s+required|authentication_error|invalid_api_key|no_authenticated_model|auth_required|auth_failed|\bunauthorized\b|\bhttp\s*401\b|\b401\s+unauthorized\b/i;

const QUOTA_EXHAUSTED_RE =
  /\b(?:402\s+payment\s+required|payment\s+required|insufficient_quota|quota_exceeded|quota[\s_-]+exhausted|credits?\s+exhausted|balance\s+exhausted|out\s+of\s+credits?|http\s*402)\b/i;

const RATE_LIMITED_RE =
  /\b(?:429\s+too\s+many\s+requests|too\s+many\s+requests|rate[\s_-]?limit(?:ed)?|overloaded_error|http\s*429)\b/i;

const MODEL_CAPABILITY_MISMATCH_RE =
  /strictCapabilityFloor|no\s+model\s+matches|missing_required_capability|below_difficulty_floor|stopped_matrix_empty|stopped_no_qualified|does\s+not\s+support\s+(?:vision|tools?|tool_calling|reasoning|image|video)|context_window_too_small|model_capability_mismatch/i;

const MODEL_UNAVAILABLE_RE =
  /model\s+not\s+found|model_unavailable|deprecated\s+model|unknown\s+model|invalid\s+model|unsupported\s+model|\b404\b.*\bmodel\b|\bmodel\b.*\b(?:404|does\s+not\s+exist|unavailable)\b/i;

const CLI_NOT_INSTALLED_RE =
  /\bspawn\b.*\bENOENT\b|\bENOENT\b.*\b(?:spawn|cli|bin|executable)\b|executable\b.*\bnot\s+found|command\s+not\s+found|is\s+not\s+registered|cli\b.*\bnot\s+installed|cli_not_installed/i;

const DISK_SPACE_LOW_RE =
  /\bENOSPC\b|INSUFFICIENT_DISK_SPACE|no\s+space\s+left\s+on\s+device|disk\s+(?:is\s+)?full|disk_space_low/i;

const WORKSPACE_CREATE_FAILED_RE =
  /git\s+worktree\s+add\s+failed|escapes\s+project\s+root|missing\s+worktree|index\.lock|sparse-checkout.*failed|workspace_create_failed/i;

const PERMISSION_DENIED_RE =
  /\bEACCES\b|\bEPERM\b|permission\s+denied|access\s+is\s+denied|READONLY_WORKSPACE_MODIFICATION_DENIED|permission_denied/i;

const NETWORK_ERROR_RE =
  /\bECONNRESET\b|\bETIMEDOUT\b|\bENOTFOUND\b|\bEAI_AGAIN\b|\bECONNREFUSED\b|\bENETUNREACH\b|\bEHOSTUNREACH\b|fetch\s+failed|network\s+unreachable|socket\s+hang\s+up|dns\s+lookup|network_error/i;

const EXECUTION_TIMEOUT_RE =
  /execution_timeout|turn\s+timed\s+out|aborted\s+due\s+to\s+inactivity|session_init_timeout|timed\s+out|\btimeout\b|deadline\s+exceeded/i;

function safeDataSnippet(data: unknown): string {
  if (data === undefined || data === null) return "";
  if (typeof data === "string") return redactSensitiveText(data).slice(0, 600);
  try {
    return redactSensitiveText(JSON.stringify(data)).slice(0, 600);
  } catch {
    return "";
  }
}

function normalizeRpcCode(
  code: number | string | null | undefined,
): number | string | undefined {
  if (typeof code === "number" && Number.isFinite(code) && Number.isInteger(code)) {
    return code;
  }
  if (typeof code === "string" && code.trim().length > 0) {
    return code.trim();
  }
  return undefined;
}

function clampSummary(text: string, fallback: string): string {
  const cleaned = redactSensitiveText(text).replace(/\s+/g, " ").trim();
  const base = cleaned || fallback;
  return base.length > 500 ? `${base.slice(0, 499)}…` : base;
}

function buildResult(
  category: SchedulingErrorCategory,
  rawMessage: string,
  input: ClassifySchedulingErrorInput,
): ClassifiedSchedulingError {
  const meta = SCHEDULING_ERROR_META[category];
  const rpcCode = normalizeRpcCode(input.code);
  const providerId = input.providerId?.trim() || undefined;
  const modelId = input.modelId?.trim() || undefined;

  return {
    category,
    retryable: meta.defaultRetryable,
    requiresUserAction: meta.requiresUserAction,
    summary: clampSummary(rawMessage, meta.labelZh),
    recoveryHint: meta.defaultRecoveryHintZh,
    ...(providerId ? { providerId } : {}),
    ...(modelId ? { modelId } : {}),
    ...(rpcCode !== undefined ? { rpcCode } : {}),
  };
}

/**
 * Deterministically classifies a scheduling/provider/ACP error into one of the
 * 12 canonical categories with redacted summaries. ACP `-32000` and auth errors
 * ALWAYS map to `auth_failed` (never `network_error`).
 */
export function classifySchedulingError(
  input: ClassifySchedulingErrorInput,
): ClassifiedSchedulingError {
  const rawMessage = typeof input.message === "string" ? input.message : "";
  const dataSnippet = safeDataSnippet(input.data);
  const numericCode =
    typeof input.code === "number"
      ? input.code
      : typeof input.code === "string" && /^-?\d+$/.test(input.code.trim())
        ? Number(input.code.trim())
        : null;
  const stringCode =
    typeof input.code === "string" ? input.code.trim().toUpperCase() : "";

  const haystack = [rawMessage, dataSnippet, stringCode].filter(Boolean).join(" ");

  if (CREDENTIAL_EXPIRED_RE.test(haystack)) {
    return buildResult("credential_expired", rawMessage, input);
  }
  if (AUTH_FAILED_RE.test(haystack)) {
    return buildResult("auth_failed", rawMessage, input);
  }
  if (numericCode === 402 || QUOTA_EXHAUSTED_RE.test(haystack)) {
    return buildResult("quota_exhausted", rawMessage, input);
  }
  if (numericCode === 429 || RATE_LIMITED_RE.test(haystack)) {
    return buildResult("rate_limited", rawMessage, input);
  }
  if (MODEL_CAPABILITY_MISMATCH_RE.test(haystack)) {
    return buildResult("model_capability_mismatch", rawMessage, input);
  }
  if (MODEL_UNAVAILABLE_RE.test(haystack)) {
    return buildResult("model_unavailable", rawMessage, input);
  }
  if (stringCode === "ENOENT" || CLI_NOT_INSTALLED_RE.test(haystack)) {
    return buildResult("cli_not_installed", rawMessage, input);
  }
  if (stringCode === "ENOSPC" || DISK_SPACE_LOW_RE.test(haystack)) {
    return buildResult("disk_space_low", rawMessage, input);
  }
  if (WORKSPACE_CREATE_FAILED_RE.test(haystack)) {
    return buildResult("workspace_create_failed", rawMessage, input);
  }
  if (
    stringCode === "EACCES" ||
    stringCode === "EPERM" ||
    PERMISSION_DENIED_RE.test(haystack)
  ) {
    return buildResult("permission_denied", rawMessage, input);
  }
  if (NETWORK_ERROR_RE.test(haystack)) {
    return buildResult("network_error", rawMessage, input);
  }
  if (EXECUTION_TIMEOUT_RE.test(haystack)) {
    return buildResult("execution_timeout", rawMessage, input);
  }
  if (numericCode === -32000) {
    return buildResult("auth_failed", rawMessage, input);
  }
  return buildResult("network_error", rawMessage, input);
}
