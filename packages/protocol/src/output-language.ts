import { z } from "zod";

/** 全局受控的输出语言枚举（约束总控、Worker、会诊/盲审、合并整合者与讨论输出） */
export const OutputLanguageSchema = z.enum([
  "zh-CN",
  "zh-TW",
  "en",
  "ja",
  "ko",
  "auto",
]);
export type OutputLanguage = z.infer<typeof OutputLanguageSchema>;

export const DEFAULT_OUTPUT_LANGUAGE: OutputLanguage = "zh-CN";

export const OUTPUT_LANGUAGES: ReadonlyArray<OutputLanguage> = [
  "zh-CN",
  "zh-TW",
  "en",
  "ja",
  "ko",
  "auto",
];

export interface OutputLanguageMeta {
  id: OutputLanguage;
  label: string;
  nativeLabel: string;
  englishName: string;
  hint: string;
}

export const OUTPUT_LANGUAGE_META: ReadonlyArray<OutputLanguageMeta> = [
  {
    id: "zh-CN",
    label: "简体中文",
    nativeLabel: "简体中文",
    englishName: "Simplified Chinese (zh-CN)",
    hint: "默认 · zh-CN",
  },
  {
    id: "zh-TW",
    label: "繁體中文",
    nativeLabel: "繁體中文",
    englishName: "Traditional Chinese (zh-TW)",
    hint: "zh-TW",
  },
  {
    id: "en",
    label: "English",
    nativeLabel: "English",
    englishName: "English",
    hint: "en",
  },
  {
    id: "ja",
    label: "日本語",
    nativeLabel: "日本語",
    englishName: "Japanese (ja)",
    hint: "ja",
  },
  {
    id: "ko",
    label: "한국어",
    nativeLabel: "한국어",
    englishName: "Korean (ko)",
    hint: "ko",
  },
  {
    id: "auto",
    label: "跟随用户输入",
    nativeLabel: "Auto",
    englishName: "Match user's input language",
    hint: "auto",
  },
];

export function getOutputLanguageMeta(
  language: OutputLanguage,
): OutputLanguageMeta {
  return (
    OUTPUT_LANGUAGE_META.find((item) => item.id === language) ??
    OUTPUT_LANGUAGE_META[0]!
  );
}

/** 规范化任意语言字符串或旧别名，缺失或未知值回落默认 zh-CN */
export function normalizeOutputLanguage(raw: unknown): OutputLanguage {
  if (typeof raw !== "string") {
    return DEFAULT_OUTPUT_LANGUAGE;
  }
  const normalized = raw.trim().replace(/_/g, "-").toLowerCase();
  if (!normalized) {
    return DEFAULT_OUTPUT_LANGUAGE;
  }
  if (
    normalized === "zh-cn" ||
    normalized === "zh-hans" ||
    normalized === "zh-sg" ||
    normalized === "zh"
  ) {
    return "zh-CN";
  }
  if (
    normalized === "zh-tw" ||
    normalized === "zh-hant" ||
    normalized === "zh-hk" ||
    normalized === "zh-mo"
  ) {
    return "zh-TW";
  }
  if (normalized === "en" || normalized.startsWith("en-")) {
    return "en";
  }
  if (normalized === "ja" || normalized === "jp" || normalized.startsWith("ja-")) {
    return "ja";
  }
  if (normalized === "ko" || normalized === "kr" || normalized.startsWith("ko-")) {
    return "ko";
  }
  if (normalized === "auto") {
    return "auto";
  }
  return DEFAULT_OUTPUT_LANGUAGE;
}

export type OutputLanguagePromptRole =
  | "worker"
  | "coordinator"
  | "global_coordinator"
  | "integrator"
  | "peer_consult"
  | "peer_review"
  | "discussion"
  | "task_runner";

function getRoleOutputScopeNote(
  role: OutputLanguagePromptRole,
  language: OutputLanguage,
): string {
  const targetDesc =
    language === "auto"
      ? "the user's input language"
      : `${getOutputLanguageMeta(language).nativeLabel} (${getOutputLanguageMeta(language).englishName})`;

  switch (role) {
    case "worker":
      return `Scope: ALL assistant messages, thinking summaries, MCP tool outputs (\`worker_report\`, \`worker_request_merge\`, \`worker_handback\`, \`taskReport\` fields \`executiveSummary\` / \`decisions\` / \`technicalChoices\` / \`architecture\` / \`implementation\` / \`outcome\` / \`typedData\`), and any newly written documentation must use ${targetDesc}.`;
    case "coordinator":
      return `Scope: ALL \`coord_reply\`, \`coord_ask_user\`, \`coord_note\`, and \`coord_route\` natural-language fields (\`title\`, \`mandate\`, \`note\`, \`replyText\`, \`reason\`) must use ${targetDesc}.`;
    case "global_coordinator":
      return `Scope: ALL \`global_coord_reply\`, \`global_coord_ask_user\`, \`global_coord_note\`, and \`global_coord_route\` natural-language fields (\`title\`, \`mandate\`, \`note\`, \`replyText\`, \`reason\`) must use ${targetDesc}.`;
    case "integrator":
      return `Scope: ALL progress notes and MCP tool parameters (\`integrator_report_resolved(summary)\`, \`integrator_escalate(reason, functionalConflictPoints, attemptedSteps, recommendedAction)\`) must use ${targetDesc}.`;
    case "peer_consult":
      return `Scope: ALL consultation analysis, explanations, and actionable recommendations must use ${targetDesc}.`;
    case "peer_review":
      return `Scope: Keep JSON keys (\`verdict\`, \`severity\`, \`summary\`, \`findings\`, \`file\`, \`issue\`, \`suggestion\`) and enum values (\`approve\` / \`request_changes\` / \`block\`, \`none\` / \`p2\` / \`p1\` / \`hard_fail\`) verbatim in English; write ALL natural-language text in \`summary\`, \`issue\`, and \`suggestion\` using ${targetDesc}.`;
    case "discussion":
      return `Scope: ALL discussion replies, headings, comparison tables, and recommendations must use ${targetDesc}.`;
    case "task_runner":
      return `Scope: ALL task execution responses, status updates, explanations, and completion reports must use ${targetDesc}.`;
  }
}

/** 生成用于注入 Agent 提示词的强输出语言指令（含防中途漂移约束） */
export function buildOutputLanguageDirective(
  language: OutputLanguage,
  role: OutputLanguagePromptRole = "worker",
): string {
  const normalized = normalizeOutputLanguage(language);
  const meta = getOutputLanguageMeta(normalized);
  const scopeNote = getRoleOutputScopeNote(role, normalized);

  if (normalized === "auto") {
    return [
      "## 输出语言规范（Output Language Policy: auto）",
      `- [LANGUAGE POLICY: MATCH USER INPUT LANGUAGE] Match the primary language of the user's request or latest input consistently across the entire session; do NOT switch languages mid-task even when reading English code, logs, or tool outputs.`,
      `- ${scopeNote}`,
      "- Preserve code identifiers, symbol names, file paths, CLI commands, URLs, and protocol/API enum keys verbatim.",
    ].join("\n");
  }

  return [
    `## 输出语言硬约束（Output Language Policy: ${normalized}）`,
    `- [HARD LANGUAGE REQUIREMENT] You MUST write ALL natural-language output strictly in ${meta.nativeLabel} (${meta.englishName}) throughout the ENTIRE turn and all subsequent turns.`,
    `- Do NOT drift or switch into English (or any other language) mid-response or mid-task, even after reading English source files, terminal logs, test output, or English mandates.`,
    `- ${scopeNote}`,
    "- 保持一致性：代码标识符、符号名、文件路径、CLI 命令、URL 与协议枚举键名保留原文，所有面向制作人/下游的说明、汇报与摘要一律使用指定语言。",
  ].join("\n");
}

/** 生成用于追单、恢复、热会话与 MCP 返回上下文的单段精简输出语言提醒 */
export function buildOutputLanguageReminder(language: OutputLanguage): string {
  const normalized = normalizeOutputLanguage(language);
  const meta = getOutputLanguageMeta(normalized);
  if (normalized === "auto") {
    return "[OUTPUT LANGUAGE REMINDER: auto] Continue matching the user's primary input language consistently across all replies and MCP report summaries without drifting languages mid-task; preserve code identifiers, file paths, commands, and enum keys verbatim.";
  }
  return `[OUTPUT LANGUAGE REMINDER: ${normalized}] Strictly continue outputting ALL natural-language replies and MCP report/summary fields in ${meta.nativeLabel} (${meta.englishName}) — do NOT switch or drift to another language mid-task; preserve code identifiers, file paths, CLI commands, and enum keys verbatim.`;
}
