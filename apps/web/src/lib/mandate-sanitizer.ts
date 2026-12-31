/**
 * 提取面向人类的任务目标与验收要求，剥离内部调度提示词、CLI 指令模板与会话元信息。
 * 绝不向制作人暴露原始内部派单脚本或重复渲染与执行摘要完全相同的正文。
 */

const INTERNAL_PREAMBLE_MARKERS = [
  /you are working inside orca/i,
  /you are a dispatched worker/i,
  /===\s*CLI COMMANDS\s*===/i,
  /===\s*AFTER YOU SEND worker_done\s*===/i,
  /===\s*SUB-DISPATCH\s*===/i,
  /orca orchestration\s+(?:send|ask|check|reply|task-update|worker-start)/i,
  /--dispatch-id\s+/i,
  /\bBypassSandbox\s*:/i,
];

const INTERNAL_LINE_RE =
  /^\s*(?:Your\s+(?:coordinator|task|Orca)\b|Configured\s+model\s*=|orca_session_id:|--\s*(?:dispatch-id|task-id|body-file|note-file|from|report-path)\b|orca\s+orchestration\b|worker_done\b|SYSTEM_PROMPT\b|<!--\s*gs-|【(?:内部调度|系统提示|调度指令)|===\s*(?:CLI COMMANDS|AFTER YOU SEND|SUB-DISPATCH|TASK)\s*===)/i;

const INTERNAL_HEADING_RE =
  /^\s*#{1,4}\s*(?:硬性约束|硬性禁令|内部调度约束|执行规范|CLI\s*命令|汇报格式)\b/i;

const OPERATIONAL_LINE_RE =
  /(?:BypassSandbox|worker_done|orca\s+orchestration|orca_session_id|--dispatch-id|--task-id|git\s+stash\s+(?:pop|drop|clear)|return\s+to\s+(?:an\s+)?idle\s+prompt|do\s+not\s+start\s+other\s+work)/i;

function normalizeForComparison(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

export function looksLikeInternalDispatchPrompt(raw: string): boolean {
  if (!raw) return false;
  let hits = 0;
  for (const re of INTERNAL_PREAMBLE_MARKERS) {
    if (re.test(raw)) hits += 1;
  }
  return hits >= 2 || /you are a dispatched worker/i.test(raw) || /===\s*CLI COMMANDS\s*===/i.test(raw);
}

export interface ExtractHumanReadableMandateOptions {
  excludeText?: string | null;
}

export function extractHumanReadableMandate(
  rawText: string | null | undefined,
  options?: ExtractHumanReadableMandateOptions,
): string {
  if (!rawText) return "";
  const trimmed = rawText.trim();
  if (!trimmed) return "";

  const isInternalBoilerplate = looksLikeInternalDispatchPrompt(trimmed);
  let body = trimmed;

  if (isInternalBoilerplate) {
    const taskMarkerMatch = /===\s*TASK\s*===/i.exec(body);
    if (!taskMarkerMatch) {
      // Pure internal dispatch boilerplate with no separated human task body
      return "";
    }
    body = body.slice(taskMarkerMatch.index + taskMarkerMatch[0].length).trim();
  }

  // Strip fenced code blocks containing internal orchestration commands
  body = body.replace(/```[\s\S]*?```/g, (block) =>
    /(?:orca\s+orchestration|BypassSandbox|--dispatch-id|worker_done)/i.test(block)
      ? ""
      : block,
  );

  const lines = body.split(/\r?\n/);
  const kept: string[] = [];
  let skipOperationalSection = false;

  for (const line of lines) {
    const isHeading = /^\s*#{1,4}\s+/.test(line);
    if (isHeading) {
      skipOperationalSection = INTERNAL_HEADING_RE.test(line);
      if (skipOperationalSection) continue;
    }
    if (skipOperationalSection) continue;
    if (INTERNAL_LINE_RE.test(line)) continue;
    if (isInternalBoilerplate && OPERATIONAL_LINE_RE.test(line)) continue;
    kept.push(line);
  }

  const cleaned = kept
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  if (!cleaned) return "";

  if (options?.excludeText) {
    const normClean = normalizeForComparison(cleaned);
    const normExclude = normalizeForComparison(options.excludeText);
    if (normExclude && normClean === normExclude) {
      return "";
    }
  }

  return cleaned;
}
