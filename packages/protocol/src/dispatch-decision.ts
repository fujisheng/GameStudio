import { z } from "zod";

/** POST /api/projects/:projectId/dispatch/decisions/:messageId/resolve 请求体 */
export const ResolveDispatchDecisionSchema = z
  .object({
    choice: z.string().trim().max(400).optional(),
    freeText: z.string().trim().max(4000).optional(),
    customNote: z.string().trim().max(4000).optional(),
  })
  .refine(
    (data) => {
      const choice = data.choice?.trim() ?? "";
      const note = (data.freeText ?? data.customNote ?? "").trim();
      return choice.length > 0 || note.length > 0;
    },
    {
      message: "请至少选择一个选项或输入回复内容",
      path: ["freeText"],
    },
  );

export type ResolveDispatchDecisionInput = z.infer<
  typeof ResolveDispatchDecisionSchema
>;

export interface NormalizedDispatchDecisionReply {
  choice?: string;
  freeText?: string;
  summary: string;
}

/** 归一化决策卡片答复（支持纯选项、纯自由文本或选项 + 自由补充组合） */
export function normalizeDispatchDecisionReply(
  input:
    | string
    | {
        choice?: string;
        freeText?: string;
        customNote?: string;
      },
  legacyCustomNote?: string,
): NormalizedDispatchDecisionReply {
  const rawChoice = typeof input === "string" ? input : (input.choice ?? "");
  const rawFreeText =
    typeof input === "string"
      ? (legacyCustomNote ?? "")
      : (input.freeText ?? input.customNote ?? legacyCustomNote ?? "");

  const choice = rawChoice.trim() || undefined;
  const freeText = rawFreeText.trim() || undefined;
  const summary =
    choice && freeText ? `${choice}（${freeText}）` : (choice ?? freeText ?? "");

  return { choice, freeText, summary };
}

export interface MergeConflictRelatedTicket {
  ticketId: string;
  title: string;
  summary: string;
  overlapCount: number;
  isLikelyDuplicate: boolean;
}

export interface MergeConflictFeaturePoint {
  id: string;
  featureArea: string;
  incomingChange: string;
  mainlineChange: string;
  files: string[];
  relatedTickets?: MergeConflictRelatedTicket[];
}

export interface MergeConflictCodeDetail {
  path: string;
  featureArea: string;
  stat?: string | null;
  diffPreview?: string | null;
}

export type MergeConflictCategory =
  | "non_functional"
  | "functional_conflict"
  | "gate_failure"
  | "environment_or_policy";

export type MergeEscalationDecision =
  | "functional_conflict"
  | "unresolved_after_escalation"
  | "locked_constraint_conflict"
  | "producer_approval_required"
  | "environment_blocked";

export type MergeResolutionStage =
  | "l0_deterministic"
  | "l1_standard"
  | "l1_escalated"
  | "gate_fix_standard"
  | "gate_fix_escalated";

export interface FunctionalConflictPoint {
  featureArea: string;
  incomingBehavior: string;
  mainlineBehavior: string;
  tradeOff?: string;
}

export interface MergeResolutionAttemptRecord {
  attempt: number;
  stage: MergeResolutionStage;
  escalated: boolean;
  providerId?: string | null;
  modelId?: string | null;
  modelEffort?: string | null;
  modelTier?: "t1" | "t2" | "t3" | null;
  escalationBasis?: string | null;
  classification?: MergeConflictCategory | null;
  outcome:
    | "resolved"
    | "functional_conflict"
    | "needs_escalation"
    | "unresolved"
    | "gate_failed";
  summary: string;
  conflictingFiles?: string[];
  attemptedSteps?: string;
  recommendedAction?: string;
  functionalConflictPoints?: FunctionalConflictPoint[];
  createdAt: number;
}

export interface MergeConflictBrief {
  headline: string;
  recommendation: string;
  incomingFeature: {
    ticketId: string;
    title: string;
    summary: string;
  };
  overlappingMergedTickets: MergeConflictRelatedTicket[];
  featurePoints: MergeConflictFeaturePoint[];
  codeDetails: MergeConflictCodeDetail[];
  worktreePath?: string | null;
  branchName?: string | null;
  escalationReason?: MergeEscalationDecision;
  conflictCategory?: MergeConflictCategory;
  escalationHistory?: MergeResolutionAttemptRecord[];
  functionalConflictAnalysis?: string | null;
  functionalConflictPoints?: FunctionalConflictPoint[];
  escalationFailureDetail?: string | null;
  canResumeInSession?: boolean;
}

const CONFLICT_AREA_RULES: ReadonlyArray<{
  test: (normLower: string) => boolean;
  label: string;
}> = [
  {
    test: (p) =>
      p.includes("constraints.md") ||
      p.startsWith("docs/_ledger/") ||
      p.startsWith(".gamestudio/ledger/"),
    label: "架构约束账本与规划文档",
  },
  {
    test: (p) =>
      p.includes("markdowncontent") ||
      p.includes("/markdown/") ||
      p.includes("/markdown-plugins/") ||
      p.includes("mermaid") ||
      p.includes("syntax-highlighter") ||
      p.includes("math-renderer") ||
      p.includes("resource-resolver") ||
      p.includes("plugin-registry") ||
      p.includes("remark-extensions") ||
      p.includes("content-plugins") ||
      p.includes("markdown"),
    label: "Markdown 富内容渲染与插件扩展",
  },
  {
    test: (p) => p.includes("studiosettings") || p.includes("/settings/"),
    label: "设置中心与交互偏好",
  },
  {
    test: (p) =>
      p.includes("knowledgebase") ||
      p.includes("project-knowledge") ||
      p.includes("wiki-filters"),
    label: "Wiki 知识库与项目文档视图",
  },
  {
    test: (p) =>
      p.includes("dispatcherchat") ||
      p.includes("workerlive") ||
      p.includes("discussion") ||
      p.includes("global-dispatch") ||
      p.includes("/scheduling/"),
    label: "总控与协同对话流界面",
  },
  {
    test: (p) =>
      p.includes("range-stream") ||
      p.includes("artifacts.routes") ||
      p.includes("dispatch.routes") ||
      p.includes("dispatcher-service") ||
      p.startsWith("apps/server/src/"),
    label: "服务端接口与媒体流服务",
  },
  {
    test: (p) =>
      p.endsWith("/index.css") ||
      p.endsWith("index.css") ||
      p.includes("palettes") ||
      p.includes("theme-tokens"),
    label: "全站样式系统与响应式布局",
  },
  {
    test: (p) =>
      p.includes("gamecreator") ||
      p.includes("projectpreview") ||
      p.includes("capabilities"),
    label: "游戏创作台、预览与能力库",
  },
  {
    test: (p) =>
      p.includes("board") ||
      p.includes("kanban") ||
      p.includes("report") ||
      p.includes("inspector") ||
      p.includes("execution"),
    label: "任务看板、报告与执行检查器",
  },
  {
    test: (p) => p.includes("apps/web/src/components/icons/"),
    label: "全局图标与视觉资源",
  },
  {
    test: (p) => p.startsWith("packages/protocol/"),
    label: "前后端协议模型与校验",
  },
  {
    test: (p) => p.startsWith("apps/runner/"),
    label: "本地执行器与 Runner 代理",
  },
  {
    test: (p) =>
      p.startsWith("apps/desktop/") || p.startsWith("apps/mobile/"),
    label: "桌面端与移动端壳工程",
  },
  {
    test: (p) => p.startsWith("docs/"),
    label: "项目文档与规范记录",
  },
  {
    test: (p) => p.includes("tests/") || p.includes(".test."),
    label: "自动化测试与回归用例",
  },
  {
    test: (p) =>
      p.includes("/config/") ||
      p.includes("excel") ||
      p.includes("assets/resources") ||
      /\.(xlsx|xls|csv|prefab|mat|shader|unitypackage|png|jpg|webp|glb|gltf)$/i.test(
        p,
      ),
    label: "游戏数值配表与资产",
  },
  {
    test: (p) =>
      p.includes("assets/scripts/") ||
      p.startsWith("client/") ||
      /\.(cs|gd|lua|cpp|h)$/i.test(p),
    label: "游戏前端与客户端玩法逻辑",
  },
];

/** 将冲突文件路径映射为可读的功能模块名称 */
export function classifyConflictFeatureArea(filePath: string): string {
  const norm = filePath.replace(/\\/g, "/").trim().toLowerCase();
  if (!norm) return "其他模块调整";
  for (const rule of CONFLICT_AREA_RULES) {
    if (rule.test(norm)) {
      return rule.label;
    }
  }
  const parts = norm.split("/").filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]}/${parts[1]} 模块逻辑`;
  }
  return "核心工程模块逻辑";
}

/** 清理历史冲突文案中括号内附带的原始文件路径列表，只保留自然语言摘要 */
export function stripRawFileListFromConflictText(text: string): string {
  const raw = String(text || "").trim();
  if (!raw) return "";

  const cleaned = raw
    .replace(
      /L1(?: 升档|能力升档)?\s*Integrator\s*(?:在\s*(\d+)\s*轮内|升档后仍)?未能解决冲突\s*(?:\([^)]*(?:\/|\.[a-z0-9]{1,8})[^)]*\))?/gi,
      (_m, rounds) =>
        rounds
          ? `L1 自动合并器经过 ${rounds} 轮尝试仍未能自动解决冲突`
          : "L1 自动合并器升档后仍未能自动解决冲突",
    )
    .replace(
      /L1\s*自动整合(?:（[^）]*）)?(?:在\s*(\d+)\s*轮内|升档后仍)?未能解决冲突\s*(?:\([^)]*(?:\/|\.[a-z0-9]{1,8})[^)]*\))?/gi,
      (_m, rounds) =>
        rounds
          ? `L1 自动合并器经过 ${rounds} 轮尝试仍未能自动解决冲突`
          : "L1 自动合并器升档后仍未能自动解决冲突",
    )
    .replace(
      /冲突涉及锁定约束文件\s*(?:\([^)]*(?:\/|\.[a-z0-9]{1,8})[^)]*\))?/gi,
      "冲突涉及锁定约束文件，需要人工确认",
    )
    .replace(
      /自动变基冲突\s*(?:\([^)]*(?:\/|\.[a-z0-9]{1,8})[^)]*\))?/gi,
      "自动变基时发生代码功能冲突",
    )
    .replace(
      /自动三方合并冲突\s*(?:\([^)]*(?:\/|\.[a-z0-9]{1,8})[^)]*\))?/gi,
      "与当前工作区存在三方合并冲突",
    )
    .replace(
      /\s*[(（][^()（）]*(?:\/|\.(?:ts|tsx|js|jsx|css|json|md|cs|xlsx|py|sql))[^()（）]*[)）]\s*$/gi,
      "",
    )
    .trim();

  return cleaned || "当前分支与主干存在多处功能点重叠或冲突，请确认合并方式。";
}

export function isMergeConflictBrief(value: unknown): value is MergeConflictBrief {
  if (!value || typeof value !== "object") return false;
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.headline === "string" &&
    Array.isArray(obj.featurePoints) &&
    Array.isArray(obj.codeDetails)
  );
}

function extractFilePathsFromLegacyText(text: string): string[] {
  const m = /[(（]([^()（）]+)[)）]\s*$/.exec(text.trim());
  if (!m) return [];
  return m[1]!
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.includes("/") || /\.[a-z0-9]{1,8}$/i.test(s));
}

function cleanMergeTitle(rawTitle?: string): string {
  if (!rawTitle) return "当前待合并分支";
  const cleaned = rawTitle
    .replace(/^合并审批\s*\/\s*冲突裁决[:：]\s*/i, "")
    .trim();
  return cleaned || "当前待合并分支";
}

/** 为历史未携带结构化 brief 的合并冲突卡片派生按功能点分组的摘要 */
export function deriveLegacyMergeConflictBrief(
  payload: Record<string, unknown>,
  opts?: { title?: string; question?: string },
): MergeConflictBrief | null {
  if (payload.mergeQueueDecision !== true) return null;

  const rawFiles = Array.isArray(payload.conflictingFiles)
    ? payload.conflictingFiles.filter((f): f is string => typeof f === "string" && f.trim().length > 0)
    : extractFilePathsFromLegacyText(opts?.question ?? "");

  const featureTitle = cleanMergeTitle(
    typeof payload.title === "string" ? payload.title : opts?.title,
  );
  const ticketId =
    typeof payload.ticketId === "string" ? payload.ticketId : "pending-ticket";
  const worktreePath =
    typeof payload.worktreePath === "string" ? payload.worktreePath : null;

  const areaBuckets = new Map<string, string[]>();
  for (const file of rawFiles) {
    const area = classifyConflictFeatureArea(file);
    const list = areaBuckets.get(area) ?? [];
    list.push(file);
    areaBuckets.set(area, list);
  }

  if (areaBuckets.size === 0) {
    areaBuckets.set(classifyConflictFeatureArea(featureTitle), []);
  }

  const featurePoints: MergeConflictFeaturePoint[] = Array.from(
    areaBuckets.entries(),
  ).map(([featureArea, files], idx) => ({
    id: `legacy-fp-${idx + 1}`,
    featureArea,
    incomingChange:
      files.length > 0
        ? `分支「${featureTitle}」对本模块实施了 ${files.length} 处改动`
        : `分支「${featureTitle}」对该功能点做了变更`,
    mainlineChange: "主干已存在较新的同区域改动，需确认以主干或当前分支为准",
    files,
  }));

  const codeDetails: MergeConflictCodeDetail[] = rawFiles.map((filePath) => ({
    path: filePath,
    featureArea: classifyConflictFeatureArea(filePath),
    stat: null,
    diffPreview: null,
  }));

  const baseHeadline = stripRawFileListFromConflictText(opts?.question ?? "");
  const headline = `待合入分支与主干在 ${featurePoints.length} 个功能点存在重叠（共涉及 ${Math.max(rawFiles.length, 1)} 处文件）：${baseHeadline}`;

  return {
    headline,
    recommendation:
      "建议先对照上方冲突功能点决定保留主干或合并本分支；如需核对具体改动行，可展开下方代码详情。",
    incomingFeature: {
      ticketId,
      title: featureTitle,
      summary: featureTitle,
    },
    overlappingMergedTickets: [],
    featurePoints,
    codeDetails,
    worktreePath,
    branchName: null,
  };
}
