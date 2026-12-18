import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import type Database from "better-sqlite3";
import {
  buildOutputLanguageReminder,
  normalizeOutputLanguage,
  type ModelSwitchMode,
  type OutputLanguage,
  type SchedulingInteraction,
  type SchedulingInteractionKind,
  type WorkerStreamEntry,
} from "@gamestudio/protocol";
import type { SchedulingInput } from "./types.js";
import type { WorkerStreamStore } from "./worker-stream-store.js";

export const COORDINATOR_INTERACTION_TICKET_ID = "__coordinator__";

const SHORT_CONVERSATION_VERBATIM_CHARS = 14_000;
const MAX_HANDOFF_CONVERSATION_CHARS = 18_000;
const MAX_TOOL_DIGEST_CHARS = 2_000;

interface InteractionRow {
  id: string;
  project_id: string;
  ticket_id: string;
  kind: SchedulingInteractionKind;
  from_assignment_id: string | null;
  to_assignment_id: string | null;
  from_provider_id: string;
  from_model_id: string | null;
  to_provider_id: string;
  to_model_id: string | null;
  from_seq: number;
  to_seq: number;
  git_sha: string | null;
  reason: string;
  summary_json: string;
  created_at: number;
}

function mapInteractionRow(row: InteractionRow): SchedulingInteraction {
  return {
    id: row.id,
    projectId: row.project_id,
    ticketId: row.ticket_id,
    kind: row.kind,
    fromAssignmentId: row.from_assignment_id,
    toAssignmentId: row.to_assignment_id,
    fromProviderId: row.from_provider_id,
    fromModelId: row.from_model_id,
    toProviderId: row.to_provider_id,
    toModelId: row.to_model_id,
    fromSeq: row.from_seq,
    toSeq: row.to_seq,
    gitSha: row.git_sha,
    reason: row.reason,
    summaryJson: row.summary_json,
    createdAt: row.created_at,
  };
}

export function recordSchedulingInteraction(
  db: Database.Database,
  input: {
    projectId: string;
    ticketId: string;
    kind: SchedulingInteractionKind;
    fromAssignmentId?: string | null;
    toAssignmentId?: string | null;
    fromProviderId: string;
    fromModelId?: string | null;
    toProviderId: string;
    toModelId?: string | null;
    fromSeq?: number;
    toSeq?: number;
    gitSha?: string | null;
    reason: string;
    summary?: Record<string, unknown>;
    now?: number;
  },
): SchedulingInteraction {
  const id = `int-${crypto.randomUUID().slice(0, 12)}`;
  const now = input.now ?? Date.now();
  const summaryJson = JSON.stringify(input.summary ?? {});
  db.prepare(
    `INSERT INTO scheduling_interactions (
       id, project_id, ticket_id, kind,
       from_assignment_id, to_assignment_id,
       from_provider_id, from_model_id,
       to_provider_id, to_model_id,
       from_seq, to_seq, git_sha, reason, summary_json, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.projectId,
    input.ticketId,
    input.kind,
    input.fromAssignmentId ?? null,
    input.toAssignmentId ?? null,
    input.fromProviderId,
    input.fromModelId ?? null,
    input.toProviderId,
    input.toModelId ?? null,
    input.fromSeq ?? 0,
    input.toSeq ?? 0,
    input.gitSha ?? null,
    input.reason,
    summaryJson,
    now,
  );
  const row = db
    .prepare("SELECT * FROM scheduling_interactions WHERE id = ?")
    .get(id) as InteractionRow;
  return mapInteractionRow(row);
}

export function attachTargetAssignmentToInteraction(
  db: Database.Database,
  interactionId: string,
  input: {
    toAssignmentId: string;
    toSeq?: number;
    gitSha?: string | null;
  },
): void {
  db.prepare(
    `UPDATE scheduling_interactions
     SET to_assignment_id = ?,
         to_seq = COALESCE(?, to_seq),
         git_sha = COALESCE(?, git_sha)
     WHERE id = ?`,
  ).run(
    input.toAssignmentId,
    input.toSeq ?? null,
    input.gitSha ?? null,
    interactionId,
  );
}

export function listTicketInteractions(
  db: Database.Database,
  ticketId: string,
): SchedulingInteraction[] {
  const rows = db
    .prepare(
      `SELECT * FROM scheduling_interactions
       WHERE ticket_id = ?
       ORDER BY created_at ASC`,
    )
    .all(ticketId) as InteractionRow[];
  return rows.map(mapInteractionRow);
}

function runGitReadOnly(cwd: string, args: string[]): string | null {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      timeout: 3_000,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    }).trim();
  } catch {
    return null;
  }
}

export interface WorktreeGitSnapshot {
  headSha: string | null;
  branch: string | null;
  commitLog: string[];
  statusShort: string[];
  diffStat: string;
}

/**
 * Inspects live worktree Git state purely read-only without creating any handoff artifacts on disk.
 */
export function collectWorktreeGitSnapshot(
  worktreeCwd: string,
  baseRef?: string | null,
): WorktreeGitSnapshot {
  if (!worktreeCwd || !fs.existsSync(worktreeCwd)) {
    return { headSha: null, branch: null, commitLog: [], statusShort: [], diffStat: "" };
  }
  const headSha = runGitReadOnly(worktreeCwd, ["rev-parse", "HEAD"]);
  if (!headSha) {
    return { headSha: null, branch: null, commitLog: [], statusShort: [], diffStat: "" };
  }
  const branch = runGitReadOnly(worktreeCwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const rangeArg =
    baseRef && baseRef.trim() ? `${baseRef.trim()}..HEAD` : "-n10";
  const logRaw =
    baseRef && baseRef.trim()
      ? runGitReadOnly(worktreeCwd, ["log", "--oneline", "-n", "12", rangeArg])
      : runGitReadOnly(worktreeCwd, ["log", "--oneline", "-n", "10"]);
  const statusRaw = runGitReadOnly(worktreeCwd, ["status", "--short"]);
  const diffRaw = runGitReadOnly(worktreeCwd, ["diff", "--stat"]);

  return {
    headSha,
    branch,
    commitLog: logRaw ? logRaw.split("\n").slice(0, 12) : [],
    statusShort: statusRaw ? statusRaw.split("\n").slice(0, 30) : [],
    diffStat: diffRaw ? diffRaw.split("\n").slice(0, 30).join("\n") : "",
  };
}

function formatConversationEntryLine(entry: WorkerStreamEntry): string {
  const roleLabel =
    entry.role === "user"
      ? "USER/HUMAN"
      : entry.role === "system"
        ? `SYSTEM(${entry.subject})`
        : entry.kind === "progress_report"
          ? `REPORT(${entry.subject})`
          : "ASSISTANT";
  return `[seq=#${entry.seq} ${roleLabel}]\n${entry.body.trim()}`;
}

interface HandoffConversationItem {
  seq: number;
  isHuman: boolean;
  formatted: string;
}

/**
 * Shared Orca-style high-fidelity conversation window selector: keeps short conversations
 * verbatim and preserves earliest 2 turns + all human messages + last 8 turns when long.
 */
function selectHighFidelityConversationChunks(
  items: HandoffConversationItem[],
  buildOmittedDetailHint?: (seq: number) => string,
  buildMiddleSummary?: (omittedCount: number, omitFrom: number, omitTo: number) => string,
): string[] {
  const totalConvChars = items.reduce((sum, item) => sum + item.formatted.length, 0);
  if (totalConvChars <= SHORT_CONVERSATION_VERBATIM_CHARS) {
    return items.map((item) => item.formatted);
  }

  const total = items.length;
  const headCutoff = Math.min(2, total);
  const tailStart = Math.max(headCutoff, total - 8);
  const selectedTurnLines: string[] = [];
  let currentChars = 0;

  for (let i = 0; i < total; i++) {
    const item = items[i]!;
    const isHead = i < headCutoff;
    const isTail = i >= tailStart;
    if (!isHead && !isTail && !item.isHuman) {
      continue;
    }
    let chunk = item.formatted;
    if (!isTail && chunk.length > 2_000) {
      const hint = buildOmittedDetailHint ? buildOmittedDetailHint(item.seq) : "…";
      chunk = `${chunk.slice(0, 2_000)}${hint}`;
    }
    if (
      currentChars + chunk.length > MAX_HANDOFF_CONVERSATION_CHARS &&
      isTail &&
      selectedTurnLines.length > 0
    ) {
      chunk = chunk.slice(0, Math.max(400, MAX_HANDOFF_CONVERSATION_CHARS - currentChars));
    }
    selectedTurnLines.push(chunk);
    currentChars += chunk.length;
  }

  if (tailStart > headCutoff) {
    const omittedCount = items
      .slice(headCutoff, tailStart)
      .filter((item) => !item.isHuman).length;
    if (omittedCount > 0) {
      const omitFrom = items[headCutoff]!.seq;
      const omitTo = items[tailStart - 1]!.seq;
      const summary = buildMiddleSummary
        ? buildMiddleSummary(omittedCount, omitFrom, omitTo)
        : `[已省略中间 ${omittedCount} 条记录]`;
      selectedTurnLines.splice(
        Math.min(headCutoff, selectedTurnLines.length),
        0,
        summary,
      );
    }
  }

  return selectedTurnLines;
}

/**
 * Builds an Orca-inspired high-fidelity handoff block strictly from SQLite stream turns +
 * live Git state, keeping short/medium conversations verbatim, preserving all human prompts,
 * stripping noisy tool stdout, and never writing temporary files into the worktree.
 */
export function buildHighFidelityHandoffContext(input: {
  db: Database.Database;
  streamStore: WorkerStreamStore;
  ticket: {
    id: string;
    projectId: string;
    title: string;
    mandate: string;
    roleLabel: string;
    baseGitRef?: string | null;
    worktreePath?: string | null;
    branchName?: string | null;
  };
  pendingInputs: SchedulingInput[];
  fromProviderId: string;
  fromModelId: string | null;
  toProviderId: string;
  toModelId: string | null;
  reason: string;
  worktreeCwd: string;
  outputLanguage?: OutputLanguage;
}): {
  markdown: string;
  fromSeq: number;
  toSeq: number;
  gitSha: string | null;
  summary: Record<string, unknown>;
} {
  const allEntries = input.streamStore.listEntries(input.ticket.id, {
    limit: 400,
    fallbackInputs: input.pendingInputs,
  });

  const conversationEntries = allEntries.filter(
    (e) =>
      e.kind === "user_prompt" ||
      e.kind === "assistant_message" ||
      e.kind === "progress_report" ||
      (e.kind === "system_event" && e.subject === "handoff"),
  );
  const toolEntries = allEntries.filter((e) => e.kind === "tool_call");

  const maxSeq =
    allEntries.length > 0 ? allEntries[allEntries.length - 1]!.seq : 0;
  const minSeq = allEntries.length > 0 ? allEntries[0]!.seq : 0;

  const selectedTurnLines = selectHighFidelityConversationChunks(
    conversationEntries.map((entry) => ({
      seq: entry.seq,
      isHuman: entry.role === "user",
      formatted: formatConversationEntryLine(entry),
    })),
    (seq) =>
      `…（可通过 worker_read_session(afterSeq=${Math.max(0, seq - 1)}) 查看完整记录）`,
    (omittedCount, omitFrom, omitTo) =>
      `[已压缩中间 ${omittedCount} 轮助手输出（seq ${omitFrom}..${omitTo}），需要回看请调用 worker_read_session(afterSeq=${omitFrom - 1}) 或 worker_search_session]`,
  );

  // Tool digest: titles + status only (zero bulky read_file/build stdout)
  const toolLines: string[] = [];
  let toolChars = 0;
  for (const tc of toolEntries.slice(-24)) {
    const title = tc.toolTitle || tc.body.slice(0, 120) || tc.subject;
    const status = tc.toolStatus || "completed";
    const line = `- [seq=#${tc.seq}] ${title} (${status})`;
    if (toolChars + line.length > MAX_TOOL_DIGEST_CHARS) break;
    toolLines.push(line);
    toolChars += line.length + 1;
  }

  const gitSnap = collectWorktreeGitSnapshot(
    input.worktreeCwd,
    input.ticket.baseGitRef,
  );

  const sections: string[] = [
    "## 跨 CLI / 模型交接高保真上下文（Orca 会话接力）",
    `- 上一执行器：\`${input.fromProviderId}${input.fromModelId ? ` / ${input.fromModelId}` : ""}\` -> 当前接管：\`${input.toProviderId}${input.toModelId ? ` / ${input.toModelId}` : ""}\``,
    `- 交接原因：${input.reason}`,
    "- 接力原则：**严禁从零推翻重写**；请直接在当前工作区现有改动与前序上下文的基础上继续推进并验证收口。",
  ];

  if (gitSnap.headSha || gitSnap.statusShort.length > 0 || gitSnap.diffStat) {
    sections.push("", "### 实时 Git 现场快照");
    if (gitSnap.branch || gitSnap.headSha) {
      sections.push(
        `- 当前分支：\`${gitSnap.branch ?? input.ticket.branchName ?? "unknown"}\` @ \`${gitSnap.headSha?.slice(0, 12) ?? "none"}\``,
      );
    }
    if (gitSnap.commitLog.length > 0) {
      sections.push("- 已有提交：", ...gitSnap.commitLog.map((c) => `  - ${c}`));
    }
    if (gitSnap.statusShort.length > 0) {
      sections.push(
        "- 未提交变更 (`git status --short`)：",
        "```",
        ...gitSnap.statusShort,
        "```",
      );
    }
    if (gitSnap.diffStat) {
      sections.push("- 变更统计 (`git diff --stat`)：", "```", gitSnap.diffStat, "```");
    }
  }

  if (selectedTurnLines.length > 0) {
    sections.push(
      "",
      `### 前序对话与汇报全貌（共 ${conversationEntries.length} 条记录，seq ${minSeq}..${maxSeq}）`,
      selectedTurnLines.join("\n\n---\n\n"),
    );
  }

  if (toolLines.length > 0) {
    sections.push(
      "",
      `### 已执行工具轨迹索引（最近 ${toolLines.length}/${toolEntries.length} 次，仅保留索引）`,
      ...toolLines,
    );
  }

  sections.push(
    "",
    "### 按需深查历史会话（只读 MCP 工具）",
    "- 若需要查阅更早期推理、完整长消息或特定工具执行详情，请调用：`worker_read_session(afterSeq?, limit?, scope='conversation'|'tools'|'all')` 或 `worker_search_session(query, scope?)`。",
    ...(input.outputLanguage
      ? [
          "",
          buildOutputLanguageReminder(
            normalizeOutputLanguage(input.outputLanguage),
          ),
        ]
      : []),
  );

  return {
    markdown: sections.join("\n"),
    fromSeq: minSeq,
    toSeq: maxSeq,
    gitSha: gitSnap.headSha,
    summary: {
      conversationCount: conversationEntries.length,
      toolCount: toolEntries.length,
      gitHeadSha: gitSnap.headSha,
      dirtyFilesCount: gitSnap.statusShort.length,
      commitsCount: gitSnap.commitLog.length,
    },
  };
}

export interface CoordinatorHandoffMessage {
  id: string;
  role: string;
  kind: string;
  contentMd: string;
  payload?: Record<string, unknown>;
  decisionChoice?: string | null;
  createdAt: number;
}

function extractCoordinatorDecisionReply(msg: CoordinatorHandoffMessage): string {
  const direct = msg.decisionChoice?.trim();
  if (direct) return direct;
  const rawRes = msg.payload?.resolution;
  if (!rawRes || typeof rawRes !== "object") return "";
  const resObj = rawRes as Record<string, unknown>;
  const choice = typeof resObj.choice === "string" ? resObj.choice.trim() : "";
  const freeText =
    typeof resObj.freeText === "string" ? resObj.freeText.trim() : "";
  if (choice && freeText) {
    return choice === freeText ? choice : `${choice}（${freeText}）`;
  }
  return choice || freeText;
}

function formatCreatedProjectSuffix(msg: CoordinatorHandoffMessage): string {
  const rawCreated = msg.payload?.createdProject;
  if (!rawCreated || typeof rawCreated !== "object") return "";
  const obj = rawCreated as Record<string, unknown>;
  const id = typeof obj.id === "string" ? obj.id.trim() : "";
  const name = typeof obj.name === "string" ? obj.name.trim() : "";
  if (!id || !name) return "";
  const slug = typeof obj.slug === "string" ? obj.slug.trim() : "";
  const engineType =
    typeof obj.engineType === "string" ? obj.engineType.trim() : "";
  return `\n[已创建项目：${name} (projectId=${id}${slug ? `, slug=${slug}` : ""}${engineType ? `, engine=${engineType}` : ""})]`;
}

function formatCoordinatorHandoffMessage(
  msg: CoordinatorHandoffMessage,
  idx: number,
): string {
  const body = msg.contentMd.trim();
  const createdSuffix = formatCreatedProjectSuffix(msg);
  if (msg.role === "user") {
    return `[#${idx + 1} USER]\n${body || "（附件消息）"}`;
  }
  if (msg.kind === "progress_capsule") {
    const rawJobs = Array.isArray(msg.payload?.jobs)
      ? (msg.payload!.jobs as Array<Record<string, unknown>>)
      : [];
    const jobTitles = rawJobs
      .slice(0, 6)
      .map((j) => {
        const title = typeof j.taskTitle === "string" ? j.taskTitle.trim() : "";
        const status = typeof j.status === "string" ? j.status.trim() : "";
        return title ? `${title}${status ? `(${status})` : ""}` : "";
      })
      .filter(Boolean);
    const summaryText =
      jobTitles.length > 0
        ? `已派发/推进工单：${jobTitles.join("、")}`
        : body.slice(0, 240);
    return `[#${idx + 1} PROGRESS_CAPSULE]\n${summaryText || "调度进度胶囊"}${createdSuffix}`;
  }
  if (msg.kind === "decision_card") {
    const reply = extractCoordinatorDecisionReply(msg);
    if (reply) {
      return `[#${idx + 1} DECISION_CARD]\n（总控提问）：${body}\n（制作人回复）：${reply}${createdSuffix}`;
    }
    return `[#${idx + 1} DECISION_CARD (待确认)]\n${body}${createdSuffix}`;
  }
  if (msg.kind === "outcome_card") {
    return `[#${idx + 1} OUTCOME_CARD]\n${body}${createdSuffix}`;
  }
  return `[#${idx + 1} COORDINATOR]\n${body}${createdSuffix}`;
}

function selectCoordinatorMessageWindow(input: {
  scope: "project" | "global";
  messages: CoordinatorHandoffMessage[];
  excludeMessageId?: string | null;
}): {
  filteredCount: number;
  selectedTurnLines: string[];
} {
  const filtered = input.messages.filter(
    (m) =>
      m.id !== input.excludeMessageId &&
      m.kind !== "error" &&
      !m.payload?.boundaryBlocked,
  );
  const items: HandoffConversationItem[] = filtered.map((m, idx) => ({
    seq: idx + 1,
    isHuman:
      m.role === "user" ||
      (m.kind === "decision_card" && Boolean(extractCoordinatorDecisionReply(m))),
    formatted: formatCoordinatorHandoffMessage(m, idx),
  }));
  const isGlobal = input.scope === "global";
  const selectedTurnLines = selectHighFidelityConversationChunks(
    items,
    () =>
      isGlobal
        ? "…（较长历史记录已截断，可调用 global_coord_read_history({ query?, beforeMessageId?, limit? }) 查看更早完整记录）"
        : "…（较长历史记录已截断）",
    (omittedCount) =>
      isGlobal
        ? `[已压缩中间 ${omittedCount} 条总控历史消息；可调用 global_coord_read_history({ query?, beforeMessageId?, limit? }) 查看更早完整记录]`
        : `[已压缩中间 ${omittedCount} 条总控历史消息]`,
  );
  return {
    filteredCount: filtered.length,
    selectedTurnLines,
  };
}

/**
 * Builds high-fidelity recent history context for cold-started or rotated Coordinator
 * sessions so multi-turn producer context and decision card replies persist seamlessly.
 */
export function buildCoordinatorHistoryContext(input: {
  scope: "project" | "global";
  messages: CoordinatorHandoffMessage[];
  excludeMessageId?: string | null;
  outputLanguage?: OutputLanguage;
}): {
  markdown: string;
  messageCount: number;
} {
  const { filteredCount, selectedTurnLines } = selectCoordinatorMessageWindow(input);
  if (filteredCount === 0 || selectedTurnLines.length === 0) {
    return { markdown: "", messageCount: 0 };
  }

  const sections: string[] = [
    `## 近期会话历史上下文（用于多轮延续，共 ${filteredCount} 条记录）`,
  ];

  if (input.scope === "global") {
    sections.push(
      "- 必须结合历史上下文还原制作人已提供的项目名称、游戏定位/想法、引擎/技术栈偏好与未完成诉求，**切勿要求制作人重复输入历史中已说清的信息**。",
      "- 历史记录中若曾出现「工具不可用 / Unknown tool / 无新建项目能力」等旧回复均属过时状态，当前可用工具与权限**一律以本轮最新工具目录与系统状态为准**，请直接调用 `global_coord_create_project` / `global_coord_route` 等工具推进诉求；如需查更早细节可调用 `global_coord_read_history`。",
    );
  } else {
    sections.push(
      "- 请在既有会话历史与已推进工单上下文的基础上继续衔接后续轮次，严禁丢失前序已确认需求或越界产出技术方案。",
    );
  }

  sections.push("", selectedTurnLines.join("\n\n---\n\n"));

  if (input.outputLanguage) {
    sections.push(
      "",
      buildOutputLanguageReminder(
        normalizeOutputLanguage(input.outputLanguage),
      ),
    );
  }

  return {
    markdown: sections.join("\n"),
    messageCount: filteredCount,
  };
}

/**
 * Builds a unified high-fidelity handoff context for Coordinator model/CLI switches
 * (cross-CLI or session restart), sharing the same conversation compaction budget
 * as Worker handoffs while preserving role boundary discipline.
 */
export function buildCoordinatorHandoffContext(input: {
  scope: "project" | "global";
  messages: CoordinatorHandoffMessage[];
  fromProviderId: string;
  fromModelId: string | null;
  toProviderId: string;
  toModelId: string | null;
  mode: ModelSwitchMode;
  reason: string;
  excludeMessageId?: string | null;
  outputLanguage?: OutputLanguage;
}): {
  markdown: string;
  messageCount: number;
} {
  const { filteredCount, selectedTurnLines } = selectCoordinatorMessageWindow(input);

  const scopeLabel =
    input.scope === "global" ? "工作室通用总控" : "项目总控";
  const fromLabel = `${input.fromProviderId}${input.fromModelId ? ` / ${input.fromModelId}` : ""}`;
  const toLabel = `${input.toProviderId}${input.toModelId ? ` / ${input.toModelId}` : " / 默认模型"}`;

  const sections: string[] = [
    "## 总控模型 / CLI 交接高保真上下文（统一交接协议）",
    `- 交接范围：${scopeLabel}`,
    `- 上一执行器：\`${fromLabel}\` -> 当前接管：\`${toLabel}\` (${input.mode})`,
    `- 交接原因：${input.reason}`,
    "- 角色边界提醒：仅负责调度分配与信息中转，请在既定上下文基础上继续衔接后续轮次，严禁推翻前序决策或越界产出技术方案。",
  ];

  if (input.scope === "global") {
    sections.push(
      "- 历史工具声明：历史记录中若曾出现「工具不可用 / Unknown tool / 无新建项目能力」等旧回复均属过时状态，当前可用工具**一律以本轮最新工具目录与系统状态为准**。",
    );
  }

  if (selectedTurnLines.length > 0) {
    sections.push(
      "",
      `### 最近总控会话上下文（共 ${filteredCount} 条记录）`,
      selectedTurnLines.join("\n\n---\n\n"),
    );
  }

  if (input.outputLanguage) {
    sections.push(
      "",
      buildOutputLanguageReminder(
        normalizeOutputLanguage(input.outputLanguage),
      ),
    );
  }

  return {
    markdown: sections.join("\n"),
    messageCount: filteredCount,
  };
}
