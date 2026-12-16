import { z } from "zod";

export const MANDATE_PRODUCER_VERBATIM_HEADING =
  "### 制作人原话（权威原文 · 不可偏离）";
export const MANDATE_COORDINATOR_UNDERSTANDING_HEADING =
  "### 总控调度理解（辅助整理 · 冲突时以原话为准）";
export const MANDATE_AUTHORITY_RULE =
  "> 权威准则：如「总控调度理解」与「制作人原话」在需求范围、硬约束或表述上存在任何偏差，一律以制作人原话为准。";

export const ATTACH_PRODUCER_VERBATIM_HEADING =
  "### 制作人补充原话（权威原文）";
export const ATTACH_COORDINATOR_NOTE_HEADING =
  "### 总控调度备注（辅助整理 · 冲突时以原话为准）";

/** 注入总控与全局总控提示词的工单目标保真规范 */
export const MANDATE_FIDELITY_PROMPT_RULES: ReadonlyArray<string> = [
  "新建工单（accept）或追加追单（attach）时，系统会自动读取并锁定制作人原始消息的逐字原文作为权威锚点，再附上总控的调度理解。",
  "撰写 mandate / attach.note 时必须忠实体现制作人原始意图：完整保留硬约束（如「不要/不用/禁止/必须保留」）、关键路径/接口/尺寸参数，严禁反向改写、跨语种擅自翻译或把总控猜测冒充制作人原话。",
  "如在 mandate 中自行标出「制作人原话」，必须做到逐字原样引用；系统将自动拦截原话篡改（verbatim_tampered）与否定反转偏差（contradictory_negation）。",
];

export const ProducerUtteranceSourceSchema = z.enum([
  "user_message",
  "decision_reply",
  "handback_origin",
]);
export type ProducerUtteranceSource = z.infer<
  typeof ProducerUtteranceSourceSchema
>;

export const ProducerUtteranceSchema = z.object({
  triggerId: z.string().min(1),
  source: ProducerUtteranceSourceSchema,
  text: z.string(),
  questionContext: z.string().optional(),
  createdAt: z.number().int().optional(),
});
export type ProducerUtterance = z.infer<typeof ProducerUtteranceSchema>;

export const MandateFidelitySeveritySchema = z.enum(["block", "warn"]);
export type MandateFidelitySeverity = z.infer<
  typeof MandateFidelitySeveritySchema
>;

export const MandateFidelityIssueCodeSchema = z.enum([
  "verbatim_tampered",
  "contradictory_negation",
  "missing_hard_constraint",
  "missing_critical_identifier",
  "language_translation_drift",
]);
export type MandateFidelityIssueCode = z.infer<
  typeof MandateFidelityIssueCodeSchema
>;

export const MandateFidelityIssueSchema = z.object({
  code: MandateFidelityIssueCodeSchema,
  severity: MandateFidelitySeveritySchema,
  reason: z.string().min(1),
  producerSnippet: z.string().optional(),
  coordinatorSnippet: z.string().optional(),
});
export type MandateFidelityIssue = z.infer<typeof MandateFidelityIssueSchema>;

export const MandateFidelityAuditResultSchema = z.object({
  status: z.enum(["pass", "warn", "blocked"]),
  allowed: z.boolean(),
  score: z.number().int().min(0).max(100),
  issues: z.array(MandateFidelityIssueSchema),
});
export type MandateFidelityAuditResult = z.infer<
  typeof MandateFidelityAuditResultSchema
>;

export const MandateFidelityMetadataSchema = z.object({
  version: z.literal(1),
  status: z.enum(["pass", "warn"]),
  score: z.number().int().min(0).max(100),
  verbatimAnchored: z.boolean(),
  issues: z.array(MandateFidelityIssueSchema),
  utterances: z.array(ProducerUtteranceSchema),
  composedAt: z.number().int(),
});
export type MandateFidelityMetadata = z.infer<
  typeof MandateFidelityMetadataSchema
>;

export interface ParsedFidelityMandate {
  isStructured: boolean;
  kind: "mandate" | "attach" | "unstructured";
  producerVerbatim: string | null;
  coordinatorSummary: string | null;
  authorityRule: string | null;
  fidelityNotices: string[];
  rawText: string;
}

/** 将一次或多次制作人原始发言序列格式化为逐字原文片段（单条保持原样不增前缀） */
export function formatProducerUtterancesVerbatim(
  utterances: readonly ProducerUtterance[],
): string {
  const valid = utterances
    .map((u) => ({ ...u, text: u.text.trim() }))
    .filter((u) => u.text.length > 0);
  if (valid.length === 0) return "";
  if (valid.length === 1) {
    return valid[0]!.text;
  }
  return valid
    .map((u, idx) => {
      if (u.source === "decision_reply") {
        const q = u.questionContext?.replace(/\s+/g, " ").trim();
        return q
          ? `[确认回复｜针对提问「${q}」]\n${u.text}`
          : `[确认回复]\n${u.text}`;
      }
      if (u.source === "handback_origin") {
        return `[原始诉求（退回重派）]\n${u.text}`;
      }
      return `[第 ${idx + 1} 条原话]\n${u.text}`;
    })
    .join("\n\n");
}

const VERBATIM_HEADING_BLOCK_RE =
  /(?:^|\n)#{1,4}\s*(?:制作人(?:补充)?原话|用户原话|原始原话|Producer\s+verbatim)[^\n]*\n([\s\S]*?)(?=\n#{1,4}\s|\n>\s*(?:权威准则|保真提醒)|(?![\s\S]))/gi;

const INLINE_VERBATIM_LABEL_RE =
  /(?:^|\n)\s*(?:制作人(?:补充)?原话|用户原话|原始原话|Producer\s+verbatim)\s*[：:]\s*([^\n]+)/gi;

const COORDINATOR_SECTION_HEADING_RE =
  /(?:^|\n)#{1,4}\s*(?:总控调度理解|总控调度备注|总控理解)[^\n]*\n([\s\S]*?)(?=\n#{1,4}\s|\n>\s*(?:权威准则|保真提醒)|(?![\s\S]))/gi;

function normalizeQuotedBlock(raw: string): string {
  return raw
    .replace(/^>\s?/gm, "")
    .trim()
    .replace(/^[「『"“'`]([\s\S]*)[」』"”'`]$/, "$1")
    .trim();
}

function extractClaimedVerbatimSegments(text: string): string[] {
  const segments: string[] = [];
  VERBATIM_HEADING_BLOCK_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = VERBATIM_HEADING_BLOCK_RE.exec(text)) !== null) {
    const body = normalizeQuotedBlock(m[1] ?? "");
    if (body) segments.push(body);
  }
  if (segments.length > 0) {
    return segments;
  }
  INLINE_VERBATIM_LABEL_RE.lastIndex = 0;
  while ((m = INLINE_VERBATIM_LABEL_RE.exec(text)) !== null) {
    const body = normalizeQuotedBlock(m[1] ?? "");
    if (body) segments.push(body);
  }
  return segments;
}

/** 剥离总控文本中合法的制作人原话块与结构标题，提取总控自身总结片段 */
function extractCoordinatorSummaryRegion(
  coordinatorText: string,
  validUtterances: readonly ProducerUtterance[],
  formattedVerbatim: string,
): string {
  const trimmed = coordinatorText.trim();
  if (!trimmed) return "";

  if (
    trimmed === formattedVerbatim ||
    (validUtterances.length === 1 && trimmed === validUtterances[0]!.text)
  ) {
    return "";
  }

  // If explicit coordinator section exists, combine all such sections
  const explicitCoordinatorSections: string[] = [];
  COORDINATOR_SECTION_HEADING_RE.lastIndex = 0;
  let cm: RegExpExecArray | null;
  while ((cm = COORDINATOR_SECTION_HEADING_RE.exec(trimmed)) !== null) {
    const body = (cm[1] ?? "").trim();
    if (body) explicitCoordinatorSections.push(body);
  }
  if (explicitCoordinatorSections.length > 0) {
    const joined = explicitCoordinatorSections.join("\n\n").trim();
    return joined === formattedVerbatim ? "" : joined;
  }

  let cleaned = trimmed;
  cleaned = cleaned.replace(VERBATIM_HEADING_BLOCK_RE, "\n");
  cleaned = cleaned.replace(
    /^#{1,4}\s*(?:总控调度理解|总控调度备注|总控理解)[^\n]*\n?/gim,
    "",
  );
  cleaned = cleaned.replace(/^>\s*权威准则：[^\n]*$/gm, "");
  cleaned = cleaned.replace(/^>\s*保真提醒：[^\n]*$/gm, "");

  // Remove exact inline verbatim labels ONLY if they contain the true verbatim text
  cleaned = cleaned.replace(
    /(?:^|\n)\s*(?:制作人(?:补充)?原话|用户原话|原始原话|Producer\s+verbatim)\s*[：:]\s*([^\n]+)/gi,
    (full, body: string) => {
      const norm = normalizeQuotedBlock(body);
      const hasAll = validUtterances.every(
        (u) => norm.includes(u.text) || body.includes(u.text),
      );
      return hasAll ? "\n" : full;
    },
  );

  cleaned = cleaned.replace(/\n{3,}/g, "\n\n").trim();
  if (
    !cleaned ||
    cleaned === formattedVerbatim ||
    (validUtterances.length === 1 && cleaned === validUtterances[0]!.text)
  ) {
    return "";
  }
  return cleaned;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const ZH_CLAUSE_STOP_RE = /[，,。；;！？!?\n]/;
const ZH_NEGATION_LOOKBACK_RE =
  /(?:不要|千万不要|绝不要|别|勿|切勿|严禁|禁止|不能|不可|无需|不用|不得|不准|不许|绝不|不再|避免|防止|杜绝|免去|免除|取消|去除|去掉|移除|无须|不采用|不使用|不启用|不依赖|不经过|不走|没有|未|非|不)$/;

const ZH_DELETE_VERBS = [
  "删掉",
  "删除",
  "去掉",
  "移除掉",
  "移除",
  "去除",
  "清除",
  "丢弃",
  "取消",
  "隐藏",
  "禁用",
  "关闭",
  "干掉",
  "清理",
];
const ZH_MODIFY_VERBS = ["修改", "改动", "更改", "重构", "替换", "覆盖", "改"];
const ZH_ENABLE_VERBS = ["启用", "开启", "使用", "采用", "接入", "走", "用"];

function buildZhAffirmativeCandidates(rawTarget: string): string[] {
  const clean = rawTarget
    .trim()
    .replace(/[了掉的吧啊吗呢和与及后时等]+$/g, "")
    .trim();
  if (clean.length < 2) return [];

  const candidates = new Set<string>([clean]);

  // If rawTarget starts with a deletion verb, match any sibling deletion verb + same object
  for (const v of ZH_DELETE_VERBS) {
    if (clean.startsWith(v) && clean.length > v.length + 1) {
      const rawObj = clean.slice(v.length).trim();
      const strippedObj = rawObj.replace(/^(?:原有的|原来的|当前的|现有的|旧的|该)\s*/, "").trim();
      for (const obj of new Set([rawObj, strippedObj])) {
        if (obj.length >= 2) {
          for (const alt of ZH_DELETE_VERBS) {
            candidates.add(`${alt}${obj}`);
          }
        }
      }
    }
  }

  for (const v of ZH_MODIFY_VERBS) {
    if (clean.startsWith(v) && clean.length > v.length + 1) {
      const obj = clean.slice(v.length).trim();
      if (obj.length >= 2) {
        for (const alt of ZH_MODIFY_VERBS) {
          candidates.add(`${alt}${obj}`);
        }
      }
    }
  }

  for (const v of ZH_ENABLE_VERBS) {
    if (clean.startsWith(v) && clean.length > v.length + 1) {
      const obj = clean.slice(v.length).trim();
      if (obj.length >= 2) {
        for (const alt of ZH_ENABLE_VERBS) {
          candidates.add(`${alt}${obj}`);
        }
      }
    }
  }

  return Array.from(candidates);
}

function getClausePrefix(text: string, matchIndex: number, maxLookback = 24): string {
  const start = Math.max(0, matchIndex - maxLookback);
  const slice = text.slice(start, matchIndex);
  const parts = slice.split(ZH_CLAUSE_STOP_RE);
  return (parts[parts.length - 1] ?? "").trim();
}

function hasZhNegationBefore(text: string, matchIndex: number): boolean {
  const prefix = getClausePrefix(text, matchIndex, 24);
  if (!prefix) return false;
  if (ZH_NEGATION_LOOKBACK_RE.test(prefix)) return true;
  // Also match negation followed by 1..6 connector chars (e.g. "不要再", "禁止直接", "不能再")
  return /(?:不要|别|勿|切勿|严禁|禁止|不能|不可|无需|不用|不得|不准|不许|不再|避免|防止|杜绝|无须)[^\n，,。；;]{0,6}$/.test(
    prefix,
  );
}

const EN_NEGATION_LOOKBACK_RE =
  /\b(?:do\s+not|don't|does\s+not|doesn't|did\s+not|didn't|never|avoid|must\s+not|mustn't|should\s+not|shouldn't|cannot|can't|without|no|not|forbid|prohibit|prevent)\b[^.!?\n]{0,16}$/i;

function hasEnNegationBefore(text: string, matchIndex: number): boolean {
  const start = Math.max(0, matchIndex - 36);
  const slice = text.slice(start, matchIndex);
  const clause = slice.split(/[.!?\n;]/).pop() ?? "";
  return EN_NEGATION_LOOKBACK_RE.test(clause);
}

interface ExtractedHardConstraint {
  kind: "prohibition" | "retention";
  producerSnippet: string;
  coreObject: string;
  zhTargets: string[];
  enTargets: string[];
}

function extractProducerHardConstraints(
  verbatim: string,
): ExtractedHardConstraint[] {
  const out: ExtractedHardConstraint[] = [];
  const seen = new Set<string>();

  // 1) Chinese explicit prohibition clauses
  const zhProhibRe =
    /(?:不要|千万不要|绝不要|别|切勿|严禁|禁止|不能|不可|无需|不用|不得|不准|不许|不再|避免)\s*([^\n，,。；;！？!?、]{2,48})/g;
  let m: RegExpExecArray | null;
  while ((m = zhProhibRe.exec(verbatim)) !== null) {
    const rawTarget = (m[1] ?? "")
      .replace(/^(?:再|去|把|将|直接)/, "")
      .replace(/[了掉的吧啊吗呢后时等]+$/, "")
      .trim();
    if (rawTarget.length < 2) continue;
    // Strip trailing clause tail after "并/且/而/来/以/让"
    const concise = rawTarget.split(/(?:并且|而且|或者|否则|以便|以防)/)[0]!.trim();
    if (concise.length < 2) continue;
    const key = `zh_prohib::${concise}`;
    if (seen.has(key)) continue;
    seen.add(key);

    let coreObject = concise;
    for (const v of [...ZH_DELETE_VERBS, ...ZH_MODIFY_VERBS, ...ZH_ENABLE_VERBS]) {
      if (concise.startsWith(v) && concise.length > v.length + 1) {
        coreObject = concise.slice(v.length).trim();
        break;
      }
    }
    coreObject = coreObject.replace(/`/g, "").trim();

    out.push({
      kind: "prohibition",
      producerSnippet: m[0].trim(),
      coreObject,
      zhTargets: buildZhAffirmativeCandidates(concise),
      enTargets: [],
    });
  }

  // 2) Chinese explicit retention clauses
  const zhRetainRe =
    /(?:必须|务必|需要|要|始终|一直)\s*(?:保留|保持|留着|维持|沿用)\s*([^\n，,。；;！？!?、]{2,48})/g;
  while ((m = zhRetainRe.exec(verbatim)) !== null) {
    const target = (m[1] ?? "")
      .replace(/^(?:原有的?|原来的?|当前的?|现有)\s*/, "")
      .replace(/[的吧啊吗呢等]+$/, "")
      .trim();
    if (target.length < 2) continue;
    const key = `zh_retain::${target}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const shortObj = target.replace(/(?:区域|功能|按钮|组件|布局|样式|配置|以及.*)$/, "").trim();
    const roots = Array.from(
      new Set([target, ...(shortObj.length >= 2 ? [shortObj] : [])]),
    );
    const deleteTargets: string[] = [];
    for (const r of roots) {
      for (const dv of ZH_DELETE_VERBS) {
        deleteTargets.push(`${dv}${r}`);
      }
    }
    const coreObj = (shortObj.length >= 2 ? shortObj : target)
      .replace(/`/g, "")
      .trim();
    out.push({
      kind: "retention",
      producerSnippet: m[0].trim(),
      coreObject: coreObj,
      zhTargets: deleteTargets,
      enTargets: [],
    });
  }

  // 3) English prohibition clauses
  const enProhibRe =
    /\b(?:do\s+not|don't|never|avoid|must\s+not|should\s+not|without)\s+([a-z0-9_`-]+(?:\s+[a-z0-9_`-]+){0,4})/gi;
  while ((m = enProhibRe.exec(verbatim)) !== null) {
    const raw = (m[1] ?? "")
      .split(/\b(?:during|when|while|before|after|because|since|if|unless|and|or)\b/i)[0]!
      .trim();
    if (raw.length < 4) continue;
    const key = `en_prohib::${raw.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const words = raw.split(/\s+/).filter(Boolean);
    const enTargets = [raw];
    const coreObj = words.length > 1 ? words.slice(1).join(" ") : raw;
    if (words.length >= 2 && /^(?:delete|remove|drop|erase)$/i.test(words[0]!)) {
      for (const verb of ["delete", "remove", "drop", "erase"]) {
        enTargets.push(`${verb} ${coreObj}`);
      }
    }
    out.push({
      kind: "prohibition",
      producerSnippet: m[0].trim(),
      coreObject: coreObj,
      zhTargets: [],
      enTargets: Array.from(new Set(enTargets)),
    });
  }

  // 4) English retention clauses
  const enRetainRe =
    /\b(?:must\s+keep|always\s+keep|keep|preserve|retain)\s+(?:the\s+|existing\s+)?([a-z0-9_`-]+(?:\s+[a-z0-9_`-]+){0,3})/gi;
  while ((m = enRetainRe.exec(verbatim)) !== null) {
    const raw = (m[1] ?? "")
      .split(/\b(?:during|when|while|before|after|because|if|and|or)\b/i)[0]!
      .trim();
    if (raw.length < 3) continue;
    const key = `en_retain::${raw.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const deleteTargets = ["delete", "remove", "drop", "hide", "disable"].map(
      (v) => `${v} ${raw}`,
    );
    out.push({
      kind: "retention",
      producerSnippet: m[0].trim(),
      coreObject: raw,
      zhTargets: [],
      enTargets: deleteTargets,
    });
  }

  return out;
}

function extractCriticalIdentifiers(verbatim: string): string[] {
  const found = new Set<string>();
  const pathRe = /(?:[a-zA-Z0-9_.-]+\/)+[a-zA-Z0-9_.-]+\.[a-zA-Z0-9]{1,8}/g;
  const apiRe = /\/api\/[a-zA-Z0-9_:\/-]+/g;
  const backtickRe = /`([a-zA-Z0-9_.:\/-]{3,64})`/g;
  const specRe = /\b\d+(?:px|rem|em|ms|kb|mb|gb|%|x\d+)\b/gi;

  for (const re of [pathRe, apiRe, specRe]) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(verbatim)) !== null) {
      found.add(m[0]);
      if (found.size >= 12) return Array.from(found);
    }
  }
  let bm: RegExpExecArray | null;
  while ((bm = backtickRe.exec(verbatim)) !== null) {
    const token = (bm[1] ?? "").trim();
    if (token.length >= 3) {
      found.add(token);
      if (found.size >= 12) return Array.from(found);
    }
  }
  return Array.from(found);
}

function detectLanguageTranslationDrift(
  verbatim: string,
  summaryRegion: string,
): { drifted: boolean; reason: string } {
  const vNonSpace = verbatim.replace(/\s+/g, "");
  if (vNonSpace.length === 0) return { drifted: false, reason: "" };

  const vCjk = (verbatim.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const vCjkRatio = vCjk / vNonSpace.length;
  const sCjk = (summaryRegion.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const sLatinWords = (summaryRegion.match(/\b[a-zA-Z]{2,}\b/g) ?? []).length;

  if (vCjk >= 8 && vCjkRatio >= 0.25 && sCjk === 0 && sLatinWords >= 6) {
    return {
      drifted: true,
      reason: "制作人使用中文诉求，但总控调度理解被整段转译为纯英文，存在跨语种转述失真风险",
    };
  }

  const vLatinWords = (verbatim.match(/\b[a-zA-Z]{2,}\b/g) ?? []).length;
  if (vCjk === 0 && vLatinWords >= 8 && sCjk >= 8 && sLatinWords < 2) {
    return {
      drifted: true,
      reason: "制作人使用英文诉求，但总控调度理解被整段转译为纯中文且未保留英文核心术语",
    };
  }

  return { drifted: false, reason: "" };
}

/**
 * 确定性审计总控撰写的 mandate / attach.note 相对于制作人原话的保真度：
 * - 硬拦截（blocked）：捏造/篡改「制作人原话」（verbatim_tampered）或对明确禁止/保留项做否定反转（contradictory_negation）。
 * - 温和告警（warn）：遗漏关键硬约束、关键路径/标识符或跨语种转译漂移（仍自动锚定原文并附保真提醒）。
 */
export function auditMandateFidelity(input: {
  coordinatorText: string;
  producerUtterances: readonly ProducerUtterance[];
}): MandateFidelityAuditResult {
  const validUtterances = input.producerUtterances
    .map((u) => ({ ...u, text: u.text.trim() }))
    .filter((u) => u.text.length > 0);
  const formattedVerbatim = formatProducerUtterancesVerbatim(validUtterances);
  if (!formattedVerbatim) {
    return { status: "pass", allowed: true, score: 100, issues: [] };
  }

  const coordinatorText = input.coordinatorText.trim();
  const issues: MandateFidelityIssue[] = [];
  const seenIssueKeys = new Set<string>();

  const pushIssue = (issue: MandateFidelityIssue, penalty: number) => {
    const key = `${issue.code}::${issue.producerSnippet ?? ""}::${issue.coordinatorSnippet ?? ""}`;
    if (seenIssueKeys.has(key)) return;
    seenIssueKeys.add(key);
    issues.push(issue);
    score = Math.max(0, score - penalty);
  };

  let score = 100;

  // 1) Verbatim tampering check when coordinator explicitly tags a verbatim section
  const claimedSegments = extractClaimedVerbatimSegments(coordinatorText);
  if (claimedSegments.length > 0) {
    const joinedClaims = claimedSegments.join("\n");
    const allPresent = validUtterances.every((u) =>
      joinedClaims.includes(u.text),
    );
    if (!allPresent) {
      pushIssue(
        {
          code: "verbatim_tampered",
          severity: "block",
          reason:
            "总控显式标注了「制作人原话」区块，但内容与制作人真实原话不一致或存在篡改/截断",
          producerSnippet: formattedVerbatim.slice(0, 120),
          coordinatorSnippet: joinedClaims.slice(0, 120),
        },
        45,
      );
    }
  }

  // 2) Extract coordinator summary region for semantic drift & contradiction checks
  const summaryRegion = extractCoordinatorSummaryRegion(
    coordinatorText,
    validUtterances,
    formattedVerbatim,
  );

  if (summaryRegion.length > 0) {
    const constraints = extractProducerHardConstraints(formattedVerbatim);

    // 2a) Contradictory negation check (blocking)
    for (const c of constraints) {
      let inverted = false;
      for (const zt of c.zhTargets) {
        const re = new RegExp(escapeRegExp(zt), "g");
        let zm: RegExpExecArray | null;
        while ((zm = re.exec(summaryRegion)) !== null) {
          if (!hasZhNegationBefore(summaryRegion, zm.index)) {
            pushIssue(
              {
                code: "contradictory_negation",
                severity: "block",
                reason: `总控描述与制作人原话「${c.producerSnippet}」存在否定反转冲突`,
                producerSnippet: c.producerSnippet,
                coordinatorSnippet: summaryRegion
                  .slice(Math.max(0, zm.index - 8), zm.index + zt.length + 8)
                  .trim(),
              },
              45,
            );
            inverted = true;
            break;
          }
        }
        if (inverted) break;
      }
      if (inverted) continue;

      for (const et of c.enTargets) {
        const re = new RegExp(`\\b${escapeRegExp(et)}\\b`, "gi");
        let em: RegExpExecArray | null;
        while ((em = re.exec(summaryRegion)) !== null) {
          if (!hasEnNegationBefore(summaryRegion, em.index)) {
            pushIssue(
              {
                code: "contradictory_negation",
                severity: "block",
                reason: `Coordinator text contradicts producer constraint "${c.producerSnippet}"`,
                producerSnippet: c.producerSnippet,
                coordinatorSnippet: em[0],
              },
              45,
            );
            inverted = true;
            break;
          }
        }
        if (inverted) break;
      }
    }

    // 2b) Missing hard constraint warning (non-blocking)
    const missingConstraints: string[] = [];
    const summaryLower = summaryRegion.toLowerCase();
    for (const c of constraints) {
      if (c.coreObject.length < 2) continue;
      if (!summaryLower.includes(c.coreObject.toLowerCase())) {
        missingConstraints.push(c.producerSnippet);
      }
    }
    if (missingConstraints.length > 0) {
      pushIssue(
        {
          code: "missing_hard_constraint",
          severity: "warn",
          reason: `总控调度理解未显式复述制作人硬约束（${missingConstraints.slice(0, 3).join("、")}），执行时务必以制作人原话为准`,
          producerSnippet: missingConstraints.slice(0, 3).join("；"),
        },
        15,
      );
    }

    // 2c) Missing critical identifier warning (non-blocking)
    const criticalIds = extractCriticalIdentifiers(formattedVerbatim);
    const missingIds = criticalIds.filter(
      (id) => !summaryLower.includes(id.toLowerCase()),
    );
    if (missingIds.length > 0) {
      pushIssue(
        {
          code: "missing_critical_identifier",
          severity: "warn",
          reason: `总控调度理解未完整保留关键路径/接口/参数（${missingIds.slice(0, 4).join("、")}），已由制作人原话自动兜底锚定`,
          producerSnippet: missingIds.slice(0, 4).join(", "),
        },
        12,
      );
    }

    // 2d) Cross-language translation drift warning (non-blocking)
    const langDrift = detectLanguageTranslationDrift(
      formattedVerbatim,
      summaryRegion,
    );
    if (langDrift.drifted) {
      pushIssue(
        {
          code: "language_translation_drift",
          severity: "warn",
          reason: langDrift.reason,
        },
        15,
      );
    }
  }

  const hasBlock = issues.some((i) => i.severity === "block");
  const hasWarn = issues.some((i) => i.severity === "warn");

  return {
    status: hasBlock ? "blocked" : hasWarn ? "warn" : "pass",
    allowed: !hasBlock,
    score,
    issues,
  };
}

export function formatMandateFidelityRejection(
  result: MandateFidelityAuditResult,
): string {
  const details = result.issues
    .filter((i) => i.severity === "block")
    .map(
      (i) =>
        `[${i.code}] ${i.reason}${
          i.producerSnippet ? `（原话：「${i.producerSnippet}」）` : ""
        }`,
    )
    .join("; ");
  return `MANDATE_FIDELITY_VIOLATION: ${details}。请修正转述偏差或移除篡改的「制作人原话」标签（系统会自动锚定真实逐字原文）后重试。`;
}

function buildFidelityNotices(issues: readonly MandateFidelityIssue[]): string[] {
  return issues
    .filter((i) => i.severity === "warn")
    .map((i) => `> 保真提醒：${i.reason}`);
}

export interface ComposeFidelityMandateResult {
  allowed: boolean;
  mandate: string;
  producerVerbatim: string | null;
  coordinatorSummary: string | null;
  audit: MandateFidelityAuditResult;
  metadata: MandateFidelityMetadata | null;
  rejectionReason?: string;
}

/**
 * 服务端确定性合成双段保真 mandate：
 * - 第一段固定锚定从数据库查询到的制作人逐字原文（权威原文）；
 * - 第二段附带总控调度理解（若与原话完全一致则省略空段）；
 * - 结尾附加权威冲突裁决准则与可选保真提醒。
 */
export function composeFidelityMandate(input: {
  coordinatorText: string;
  producerUtterances: readonly ProducerUtterance[];
  now?: number;
}): ComposeFidelityMandateResult {
  const validUtterances = input.producerUtterances
    .map((u) => ({ ...u, text: u.text.trim() }))
    .filter((u) => u.text.length > 0);
  const producerVerbatim = formatProducerUtterancesVerbatim(validUtterances);
  const rawCoord = input.coordinatorText.trim();

  if (!producerVerbatim) {
    return {
      allowed: true,
      mandate: rawCoord,
      producerVerbatim: null,
      coordinatorSummary: rawCoord || null,
      audit: { status: "pass", allowed: true, score: 100, issues: [] },
      metadata: null,
    };
  }

  const audit = auditMandateFidelity({
    coordinatorText: rawCoord,
    producerUtterances: validUtterances,
  });
  if (!audit.allowed) {
    return {
      allowed: false,
      mandate: rawCoord,
      producerVerbatim,
      coordinatorSummary: null,
      audit,
      metadata: null,
      rejectionReason: formatMandateFidelityRejection(audit),
    };
  }

  const coordinatorSummary =
    extractCoordinatorSummaryRegion(
      rawCoord,
      validUtterances,
      producerVerbatim,
    ) || null;

  const lines: string[] = [MANDATE_PRODUCER_VERBATIM_HEADING, producerVerbatim];
  if (coordinatorSummary) {
    lines.push("", MANDATE_COORDINATOR_UNDERSTANDING_HEADING, coordinatorSummary);
  }
  lines.push("", MANDATE_AUTHORITY_RULE);
  const notices = buildFidelityNotices(audit.issues);
  if (notices.length > 0) {
    lines.push(...notices);
  }

  const metadata: MandateFidelityMetadata = {
    version: 1,
    status: audit.status === "warn" ? "warn" : "pass",
    score: audit.score,
    verbatimAnchored: true,
    issues: audit.issues,
    utterances: validUtterances,
    composedAt: input.now ?? Date.now(),
  };

  return {
    allowed: true,
    mandate: lines.join("\n"),
    producerVerbatim,
    coordinatorSummary,
    audit,
    metadata,
  };
}

export interface ComposeFidelityAttachResult {
  allowed: boolean;
  text: string;
  producerVerbatim: string | null;
  coordinatorNote: string | null;
  audit: MandateFidelityAuditResult;
  rejectionReason?: string;
}

/** 服务端确定性合成双段保真追单（attach.note），同时锚定制作人追加原话与总控备注 */
export function composeFidelityAttachmentNote(input: {
  coordinatorNote: string;
  producerUtterances: readonly ProducerUtterance[];
  now?: number;
}): ComposeFidelityAttachResult {
  const validUtterances = input.producerUtterances
    .map((u) => ({ ...u, text: u.text.trim() }))
    .filter((u) => u.text.length > 0);
  const producerVerbatim = formatProducerUtterancesVerbatim(validUtterances);
  const rawNote = input.coordinatorNote.trim();

  if (!producerVerbatim) {
    return {
      allowed: true,
      text: rawNote,
      producerVerbatim: null,
      coordinatorNote: rawNote || null,
      audit: { status: "pass", allowed: true, score: 100, issues: [] },
    };
  }

  const audit = auditMandateFidelity({
    coordinatorText: rawNote,
    producerUtterances: validUtterances,
  });
  if (!audit.allowed) {
    return {
      allowed: false,
      text: rawNote,
      producerVerbatim,
      coordinatorNote: null,
      audit,
      rejectionReason: formatMandateFidelityRejection(audit),
    };
  }

  const coordinatorNote =
    extractCoordinatorSummaryRegion(
      rawNote,
      validUtterances,
      producerVerbatim,
    ) || null;

  const lines: string[] = [ATTACH_PRODUCER_VERBATIM_HEADING, producerVerbatim];
  if (coordinatorNote) {
    lines.push("", ATTACH_COORDINATOR_NOTE_HEADING, coordinatorNote);
  }
  lines.push("", MANDATE_AUTHORITY_RULE);
  const notices = buildFidelityNotices(audit.issues);
  if (notices.length > 0) {
    lines.push(...notices);
  }

  return {
    allowed: true,
    text: lines.join("\n"),
    producerVerbatim,
    coordinatorNote,
    audit,
  };
}

/** 解析结构化保真 mandate / attach 文本，支持旧格式工单无损降级 */
export function parseFidelityMandate(rawText: string): ParsedFidelityMandate {
  const normalized = rawText.replace(/\r\n/g, "\n").trim();
  if (!normalized) {
    return {
      isStructured: false,
      kind: "unstructured",
      producerVerbatim: null,
      coordinatorSummary: null,
      authorityRule: null,
      fidelityNotices: [],
      rawText,
    };
  }

  const isMandate = normalized.includes(MANDATE_PRODUCER_VERBATIM_HEADING);
  const isAttach = !isMandate && normalized.includes(ATTACH_PRODUCER_VERBATIM_HEADING);

  if (!isMandate && !isAttach) {
    return {
      isStructured: false,
      kind: "unstructured",
      producerVerbatim: null,
      coordinatorSummary: null,
      authorityRule: null,
      fidelityNotices: [],
      rawText,
    };
  }

  const verbatimHeading = isMandate
    ? MANDATE_PRODUCER_VERBATIM_HEADING
    : ATTACH_PRODUCER_VERBATIM_HEADING;
  const summaryHeading = isMandate
    ? MANDATE_COORDINATOR_UNDERSTANDING_HEADING
    : ATTACH_COORDINATOR_NOTE_HEADING;

  const verbatimStart = normalized.indexOf(verbatimHeading);
  const bodyAfterVerbatimHeading = normalized.slice(
    verbatimStart + verbatimHeading.length,
  );

  const summaryHeadingIdx = bodyAfterVerbatimHeading.indexOf(
    `\n${summaryHeading}`,
  );
  const authorityIdx = bodyAfterVerbatimHeading.indexOf(
    `\n${MANDATE_AUTHORITY_RULE}`,
  );

  let verbatimEnd = bodyAfterVerbatimHeading.length;
  if (summaryHeadingIdx >= 0) {
    verbatimEnd = summaryHeadingIdx;
  } else if (authorityIdx >= 0) {
    verbatimEnd = authorityIdx;
  }

  const producerVerbatim =
    bodyAfterVerbatimHeading.slice(0, verbatimEnd).trim() || null;

  let coordinatorSummary: string | null = null;
  let tailSection = "";
  if (summaryHeadingIdx >= 0) {
    const afterSummaryHeading = bodyAfterVerbatimHeading.slice(
      summaryHeadingIdx + 1 + summaryHeading.length,
    );
    const tailAuthorityIdx = afterSummaryHeading.indexOf(
      `\n${MANDATE_AUTHORITY_RULE}`,
    );
    if (tailAuthorityIdx >= 0) {
      coordinatorSummary =
        afterSummaryHeading.slice(0, tailAuthorityIdx).trim() || null;
      tailSection = afterSummaryHeading.slice(tailAuthorityIdx + 1).trim();
    } else {
      coordinatorSummary = afterSummaryHeading.trim() || null;
    }
  } else if (authorityIdx >= 0) {
    tailSection = bodyAfterVerbatimHeading.slice(authorityIdx + 1).trim();
  }

  let authorityRule: string | null = null;
  const fidelityNotices: string[] = [];
  if (tailSection) {
    for (const line of tailSection.split("\n")) {
      const trimmedLine = line.trim();
      if (trimmedLine === MANDATE_AUTHORITY_RULE) {
        authorityRule = trimmedLine;
      } else if (trimmedLine.startsWith("> 保真提醒：")) {
        fidelityNotices.push(trimmedLine.replace(/^>\s*保真提醒：/, "").trim());
      }
    }
  }

  return {
    isStructured: true,
    kind: isMandate ? "mandate" : "attach",
    producerVerbatim,
    coordinatorSummary,
    authorityRule,
    fidelityNotices,
    rawText,
  };
}
