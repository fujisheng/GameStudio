import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import { resolveLedgerFileCandidates } from "../../services/gamestudio-paths.js";
import type { DriverUpdateEvent } from "../runtime-driver.js";
import type { TicketStatus } from "../types.js";

function execGitStdoutAsync(
  cwd: string,
  args: string[],
  timeoutMs = 3_000,
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      args,
      {
        cwd,
        encoding: "utf8",
        timeout: timeoutMs,
        windowsHide: true,
        maxBuffer: 8 * 1024 * 1024,
      },
      (err, stdout) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(stdout);
      },
    );
  });
}

export function shouldEnableStartupWarmup(opts: {
  explicit?: boolean;
  hasCustomDriver?: boolean;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
} = {}): boolean {
  if (opts.explicit !== undefined) {
    return Boolean(opts.explicit);
  }
  if (opts.hasCustomDriver) {
    return false;
  }
  const env = opts.env ?? process.env;
  if (env.VITEST) {
    return false;
  }
  const platform = opts.platform ?? process.platform;
  if (platform === "win32") {
    return env.STUDIO_ENABLE_STARTUP_WARMUP === "1";
  }
  return true;
}

const COORDINATOR_FALLBACK_PRIORITY = [
  "opencode2",
  "antigravity",
  "codex",
  "claude-code",
] as const;

export function isCoordinatorStartupFailure(errorMessage: string): boolean {
  const msg = String(errorMessage ?? "");
  return (
    /ACP request '(?:initialize|session\/new|session\/load)' timed out/i.test(msg) ||
    /ACP subprocess exited .* while awaiting response/i.test(msg) ||
    /ACP stdin unavailable/i.test(msg) ||
    /is not registered/i.test(msg) ||
    /executable .* not found/i.test(msg) ||
    /\bENOENT\b/i.test(msg)
  );
}

export function pickFallbackCoordinatorProvider(
  providers: ReadonlyArray<{ id: string; available?: boolean }>,
  currentProviderId: string,
  triedProviderIds: ReadonlySet<string>,
): string | null {
  const candidates = providers.filter(
    (p) =>
      p.available === true &&
      p.id !== currentProviderId &&
      !triedProviderIds.has(p.id),
  );
  if (candidates.length === 0) return null;
  for (const preferredId of COORDINATOR_FALLBACK_PRIORITY) {
    if (candidates.some((c) => c.id === preferredId)) {
      return preferredId;
    }
  }
  return candidates[0]!.id;
}

export function formatActionableCoordinatorStartupError(opts: {
  primaryProviderId: string;
  attemptedProviders: ReadonlyArray<string>;
  rawError: string;
}): string {
  const triedList = Array.from(
    new Set([opts.primaryProviderId, ...opts.attemptedProviders].filter(Boolean)),
  ).join(" -> ");
  const cliHint =
    opts.primaryProviderId === "opencode2"
      ? "请在终端执行 `opencode acp` / `opencode auth` 检查冷启动耗时与登录状态"
      : `请在终端检查 ${opts.primaryProviderId} CLI 的安装路径、冷启动耗时与登录状态`;
  return `总控引擎启动失败（已尝试：${triedList}）：${opts.rawError}。建议：${cliHint}；如冷启动较慢，可配置环境变量 STUDIO_ACP_INITIALIZE_TIMEOUT_MS（如 45000）；也可在「设置 → 模型与执行引擎」中切换默认总控 CLI。`;
}

/** Asynchronous replacement for sync countChangedFilesForTicketMerge (zero event-loop blocking). */
export async function countChangedFilesForTicketMergeAsync(
  projectRoot: string,
  baseGitRef?: string | null,
  mergedCommitSha?: string | null,
): Promise<number> {
  const files = new Set<string>();
  if (mergedCommitSha) {
    try {
      const out = await execGitStdoutAsync(projectRoot, [
        "show",
        "--pretty=",
        "--name-only",
        mergedCommitSha,
      ]);
      for (const line of out.split(/\r?\n/)) {
        const clean = line.trim();
        if (clean) files.add(clean);
      }
    } catch {}
  }
  if (baseGitRef?.trim()) {
    try {
      const out = await execGitStdoutAsync(projectRoot, [
        "diff",
        "--name-only",
        `${baseGitRef.trim()}..HEAD`,
      ]);
      for (const line of out.split(/\r?\n/)) {
        const clean = line.trim();
        if (clean) files.add(clean);
      }
    } catch {}
  }
  try {
    const raw = await execGitStdoutAsync(projectRoot, [
      "status",
      "--porcelain",
      "-z",
    ]);
    for (const token of raw.split("\0")) {
      if (token.length > 3) {
        const rel = token.slice(3).trim();
        if (rel) files.add(rel);
      }
    }
  } catch {}
  return files.size;
}

export function mapTicketStatusToJobStatus(
  status: TicketStatus,
): "queued" | "starting" | "running" | "needs_input" | "done" | "failed" | "stopped" {
  switch (status) {
    case "waiting_deps":
    case "queued":
      return "queued";
    case "running":
    case "ready_to_merge":
    case "merging":
      return "running";
    case "waiting_human":
    case "merge_blocked":
      return "needs_input";
    case "merged":
      return "done";
    case "blocked":
    case "failed":
      return "failed";
    case "stopped":
      return "stopped";
  }
}

export function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 10)}`;
}

export function readConstraintsReadOnly(projectRoot: string | null): string {
  if (!projectRoot || !fs.existsSync(projectRoot)) return "";
  const candidates = resolveLedgerFileCandidates(projectRoot, "CONSTRAINTS.md");
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      try {
        return fs.readFileSync(candidate, "utf8").slice(0, 4000);
      } catch {
        return "";
      }
    }
  }
  return "";
}

export function describeCoordinatorLiveUpdate(
  event: DriverUpdateEvent,
  scope: "global" | "project",
): string | null {
  const rawUpdate =
    event.raw && typeof event.raw === "object" && "update" in event.raw
      ? ((event.raw as { update?: Record<string, unknown> }).update ?? {})
      : {};
  const updateType = String(rawUpdate.sessionUpdate ?? event.type ?? "");
  if (updateType === "agent_thought_chunk") {
    return scope === "global"
      ? "通用总控正在分析意图与目标项目…"
      : "总控正在理解需求并评估路由…";
  }
  if (updateType === "tool_call" || updateType === "tool_call_update") {
    const hint = `${String(rawUpdate.title ?? "")} ${JSON.stringify(rawUpdate.rawInput ?? "")}`.toLowerCase();
    if (hint.includes("create_project")) {
      return "通用总控正在创建或准备游戏项目…";
    }
    if (hint.includes("update_project_status")) {
      return "通用总控正在更新项目生命周期状态…";
    }
    if (hint.includes("get_studio_health") || hint.includes("list_capabilities")) {
      return "通用总控正在查询工作室态势与可用能力…";
    }
    if (hint.includes("get_ticket_report")) {
      return "通用总控正在读取目标工单任务报告…";
    }
    if (hint.includes("retry_ticket")) {
      return "通用总控正在重新排队重试工单…";
    }
    if (hint.includes("request_status")) {
      return "总控正在向执行中 Worker 请求进展汇报…";
    }
    if (hint.includes("get_project_digest")) {
      return "通用总控正在查阅目标项目账本…";
    }
    if (hint.includes("list_projects") || hint.includes("list_tickets")) {
      return scope === "global"
        ? "通用总控正在核对跨项目工单状态…"
        : "总控正在核对当前项目工单状态…";
    }
    if (hint.includes("global_coord_route") || hint.includes("coord_route")) {
      return scope === "global"
        ? "通用总控正在派发跨项目工单…"
        : "总控正在派发工单并整理回复…";
    }
    if (hint.includes("ask_user")) {
      return "总控正在生成确认问题…";
    }
    if (hint.includes("coord_reply") || hint.includes("global_coord_reply")) {
      return "总控正在整理回复内容…";
    }
    if (hint.includes("search")) {
      return "总控正在连接调度工具…";
    }
    return scope === "global"
      ? "通用总控正在执行跨项目调度…"
      : "总控正在执行调度操作…";
  }
  if (updateType === "agent_message_chunk") {
    return "总控正在整理回复…";
  }
  return null;
}

export function isCoordinatorToolErrorUpdate(event: DriverUpdateEvent): boolean {
  const rawUpdate =
    event.raw && typeof event.raw === "object" && "update" in event.raw
      ? ((event.raw as { update?: Record<string, unknown> }).update ?? {})
      : {};
  const sessionUpdate = String(rawUpdate.sessionUpdate ?? event.type ?? "");
  if (sessionUpdate !== "tool_call_update") return false;
  const text = `${String(rawUpdate.title ?? "")} ${JSON.stringify(rawUpdate.content ?? "")} ${JSON.stringify(rawUpdate.error ?? "")} ${JSON.stringify(rawUpdate.rawOutput ?? "")}`;
  return /unknown tool/i.test(text);
}

export function parseJsonObjectSafe(raw?: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function parseJsonStringArraySafe(raw?: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((v): v is string => typeof v === "string")
      .map((s) => s.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

export function extractGlobalDecisionReplyFromRow(r: {
  payload_json?: string;
  decision_choice?: string | null;
  content_md?: string;
}): {
  replyText: string;
  questionContext?: string;
  ticketId?: string;
  payload: Record<string, unknown>;
} {
  const payload = parseJsonObjectSafe(r.payload_json);
  const ticketId =
    typeof payload.ticketId === "string" && payload.ticketId.trim()
      ? payload.ticketId.trim()
      : undefined;
  const resObj =
    payload.resolution && typeof payload.resolution === "object"
      ? (payload.resolution as Record<string, unknown>)
      : null;
  const choice =
    typeof resObj?.choice === "string" ? resObj.choice.trim() : "";
  const freeText =
    typeof resObj?.freeText === "string" ? resObj.freeText.trim() : "";
  const combined =
    choice && freeText
      ? choice === freeText
        ? choice
        : `${choice}（${freeText}）`
      : choice || freeText;
  const replyText = r.decision_choice?.trim() || combined || "";
  const questionContext =
    (typeof payload.question === "string" && payload.question.trim()) ||
    r.content_md?.trim() ||
    undefined;
  return {
    replyText,
    ...(questionContext ? { questionContext } : {}),
    ...(ticketId ? { ticketId } : {}),
    payload,
  };
}
