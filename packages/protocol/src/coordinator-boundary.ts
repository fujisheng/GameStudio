import { z } from "zod";

/** 总控消息与指令出口通道 */
export const CoordinatorMessageChannelSchema = z.enum([
  "coord_reply",
  "coord_route_mandate",
  "coord_route_attach",
  "coord_ask_user",
  "coord_note",
  "coord_raw_fallback",
]);
export type CoordinatorMessageChannel = z.infer<
  typeof CoordinatorMessageChannelSchema
>;

/** 工作室全局总控消息与指令出口通道 */
export const GlobalCoordinatorMessageChannelSchema = z.enum([
  "global_coord_reply",
  "global_coord_route_mandate",
  "global_coord_route_attach",
  "global_coord_ask_user",
  "global_coord_note",
  "global_coord_raw_fallback",
]);
export type GlobalCoordinatorMessageChannel = z.infer<
  typeof GlobalCoordinatorMessageChannelSchema
>;

/** 多成员组织协调者消息与指令出口通道 */
export const OrgCoordinatorMessageChannelSchema = z.enum([
  "org_send",
  "org_item_description",
  "org_ask_human",
  "org_route_ticket_mandate",
]);
export type OrgCoordinatorMessageChannel = z.infer<
  typeof OrgCoordinatorMessageChannelSchema
>;

export const AnyCoordinatorMessageChannelSchema = z.union([
  CoordinatorMessageChannelSchema,
  GlobalCoordinatorMessageChannelSchema,
  OrgCoordinatorMessageChannelSchema,
]);
export type AnyCoordinatorMessageChannel = z.infer<
  typeof AnyCoordinatorMessageChannelSchema
>;

/** 总控越界违规分类码 */
export const CoordinatorBoundaryViolationCodeSchema = z.enum([
  "solution_proposal_preview",
  "topology_or_architecture_diagram",
  "prescriptive_implementation_plan",
  "unverified_solution_teaser",
]);
export type CoordinatorBoundaryViolationCode = z.infer<
  typeof CoordinatorBoundaryViolationCodeSchema
>;

export const CoordinatorBoundaryViolationSchema = z.object({
  code: CoordinatorBoundaryViolationCodeSchema,
  matchedText: z.string().min(1),
  reason: z.string().min(1),
});
export type CoordinatorBoundaryViolation = z.infer<
  typeof CoordinatorBoundaryViolationSchema
>;

export const CoordinatorBoundaryAuditInputSchema = z.object({
  channel: AnyCoordinatorMessageChannelSchema,
  text: z.string(),
  producerTexts: z.array(z.string()).optional(),
});
export type CoordinatorBoundaryAuditInput = z.infer<
  typeof CoordinatorBoundaryAuditInputSchema
>;

export const CoordinatorBoundaryAuditResultSchema = z.object({
  allowed: z.boolean(),
  channel: AnyCoordinatorMessageChannelSchema,
  violations: z.array(CoordinatorBoundaryViolationSchema),
});
export type CoordinatorBoundaryAuditResult = z.infer<
  typeof CoordinatorBoundaryAuditResultSchema
>;

/** Superintend（总控调度器）单一来源角色边界声明，供提示词与文档共用 */
export const COORDINATOR_ROLE_BOUNDARY_RULES = {
  allowed: [
    "接收制作人消息并判定调度动作（accept / attach / stop / ignore）",
    "撰写工单 mandate：必须锚定制作人原话（逐字原文）并仅在此基础上整理调度理解、已拍板硬性选择、项目硬约束与验收要求，明确授权方案由 Worker 自主设计",
    "状态与信息中转：回报工单状态、转呈 Worker 已产出的进度/结果，或就缺失业务信息/模糊约束向制作人提问（coord_ask_user）",
  ],
  forbidden: [
    "严禁产出任何技术方案、架构思路、拓扑概述或实现路径预览（含示例性方案概述、伪代码/代码块或组件链路图）",
    "严禁替 Worker 做技术选型、接口/表结构设计或分步实现决策",
    "严禁在面向制作人的回复（coord_reply / coord_ask_user / 兜底文本）中夹带未经工单产出验证的「方案预告」",
  ],
  exceptionClarification:
    "在 mandate 中如实传递「方案由 Worker 自主设计」的授权及制作人已拍板的硬性选择（如「不用内网穿透、用自有服务器」）属于合法转述，但严禁在其之上附加总控自己的技术解读、拓扑设计或实现步骤。",
} as const;

const SAFE_DELEGATION_OR_NEGATION_PATTERNS: ReadonlyArray<RegExp> = [
  /(?:具体|技术|架构|实现)?方案(?:与(?:架构|技术)?决策)?(?:均|完全)?(?:由|交由|归属|完全归属)(?:你|研发|开发|下游|该)?(?:Worker|子代理|研发|开发|工单)?(?:自主|自行|内部)[^\n。；;]*/gi,
  /(?:禁止|严禁|不得|不要|勿|不)(?:产出|输出|给出|提供|夹带|拟定|编写|附带)(?:任何)?(?:技术|架构|实现|初步|示例性)?(?:方案|架构|拓扑|实现路径|设计)[^\n。；;]*/gi,
];

interface ViolationRule {
  code: CoordinatorBoundaryViolationCode;
  pattern: RegExp;
  reason: string;
}

const SOLUTION_PREVIEW_RULES: ReadonlyArray<ViolationRule> = [
  {
    code: "solution_proposal_preview",
    pattern:
      /(?:初步|整体|总体|核心|具体|技术|架构|中转|中继|推荐|建议)?(?:方案思路|方案概述|设计思路|架构思路|架构方案|架构概述|拓扑设计|拓扑概述|拓扑结构|技术方案|实现方案|实现思路|改造方案|解决方案|选型建议|技术选型)\s*[：:]/i,
    reason: "总控严禁输出技术方案思路、架构概述或拓扑设计",
  },
  {
    code: "solution_proposal_preview",
    pattern:
      /(?:建议采用|推荐采用|可以采用|可采用|拟采用|采用如下|采用以下)[^\n。；;]{0,36}(?:方案|架构|拓扑|中转|中继|网关|长连接|反向代理|WebSocket|gRPC|Redis|Nginx|SSE|双工|隧道)/i,
    reason: "总控严禁提出技术选型或架构实现建议",
  },
  {
    code: "solution_proposal_preview",
    pattern:
      /(?:下面|以下)?(?:先)?(?:给你|为您|附上|提供|整理)(?:一份)?[^\n。；;]{0,20}(?:复刻方案|调研结论|竞争力分析|实现方案|架构方案|改造方案|技术方案)/i,
    reason: "总控严禁在未经工单产出的情况下直接输出方案、复刻计划或分析长文",
  },
  {
    code: "solution_proposal_preview",
    pattern:
      /(?:复刻方案|竞品分析|竞争力分析|选型方案|落地计划)\s*[：:]/i,
    reason: "总控严禁直接产出复刻方案、竞品分析或落地计划，须派发给目标项目 Worker 调研",
  },
  {
    code: "solution_proposal_preview",
    pattern:
      /\b(?:proposed\s+architecture|architecture\s+overview|solution\s+outline|implementation\s+approach|relay\s+topology)\s*[:：]/i,
    reason: "Coordinator must not output solution or architecture previews",
  },
];

const PRESCRIPTIVE_PLAN_RULES: ReadonlyArray<ViolationRule> = [
  {
    code: "prescriptive_implementation_plan",
    pattern:
      /(?:实现路径|实施步骤|核心实现步骤|改造步骤|落地步骤|接口设计|API\s*设计|表结构设计|数据流设计|协议设计)(?:如下|为|包括|分[为成])?\s*[：:]/i,
    reason: "总控严禁替 Worker 拟定分步实现路径、接口或表结构设计",
  },
  {
    code: "prescriptive_implementation_plan",
    pattern:
      /(?:步骤\s*[1一]|第一步)[^\n。]{0,36}(?:搭建|新增|实现|改造|部署|接入|编写)[^\n]{0,70}(?:步骤\s*[2二]|第二步)/i,
    reason: "总控严禁替 Worker 编写分步技术实施计划",
  },
  {
    code: "prescriptive_implementation_plan",
    pattern:
      /(?:新增|创建|定义)\s*(?:`?\/api\/[a-z0-9_/-]+`?|[^\n。]{0,12}(?:接口|表结构|数据表|Schema))[^\n。]{0,24}(?:与|和|并)[^\n。]{0,24}(?:接口|表结构|数据表|Schema|模块|服务)/i,
    reason: "总控严禁替 Worker 规定具体 API 或数据表结构设计",
  },
];

const UNVERIFIED_TEASER_RULES: ReadonlyArray<ViolationRule> = [
  {
    code: "unverified_solution_teaser",
    pattern:
      /(?:Worker|子代理|研发|后续|接下来)[^\n。]{0,16}(?:将|会|拟)(?:按以下|按如下|采用|通过|使用)[^\n。]{0,40}(?:方案|架构|拓扑|中转|中继|实现路径|长连接|反向代理|改造)/i,
    reason: "总控严禁在回复中夹带未经工单产出验证的方案预告",
  },
];

const INFRA_COMPONENT_NODE_RE =
  /(?:客户端|前端|Web前端|App端|移动端|服务端|后端|Server|控制面|Agent|Worker|Relay|中转|中继|网关|Gateway|代理|Proxy|节点|数据库|DB|SQLite|Postgres|MySQL|Redis|Nginx|MQ|消息队列|队列|隧道|Daemon|微服务|API|RPC|HTTP|WebSocket|WS|gRPC|SSE|CDN|Runner|IPC|Socket)/i;
const ARROW_HOP_RE = /(?:<->|-->|──>|->|→|⟶|⇄)/g;
const FENCED_CODE_BLOCK_RE = /```[\s\S]*?```/;

function hasInfraTopologyArrowChain(segment: string): boolean {
  const arrows = segment.match(ARROW_HOP_RE);
  if (!arrows || arrows.length < 2) {
    return false;
  }
  const nodes = segment
    .split(ARROW_HOP_RE)
    .map((node, idx) => {
      const trimmed = node.trim();
      if (idx === 0) {
        const colonIdx = Math.max(trimmed.lastIndexOf(":"), trimmed.lastIndexOf("："));
        return colonIdx >= 0 ? trimmed.slice(colonIdx + 1).trim() : trimmed;
      }
      return trimmed;
    })
    .filter(Boolean);
  let matchedInfraNodes = 0;
  for (const node of nodes) {
    if (INFRA_COMPONENT_NODE_RE.test(node)) {
      matchedInfraNodes += 1;
      if (matchedInfraNodes >= 2) {
        return true;
      }
    }
  }
  return false;
}

function isArchitectureTopologyArrowLine(line: string): boolean {
  const clauses = line.split(/[；;。]/);
  for (const clause of clauses) {
    const trimmed = clause.trim();
    if (!trimmed) continue;
    // Inspect parenthesized sub-expressions independently so outer labels never bleed into UI state cycles.
    const parenMatches = trimmed.match(/[（(][^）)]*[）)]/g) ?? [];
    for (const paren of parenMatches) {
      const inner = paren.slice(1, -1);
      if (hasInfraTopologyArrowChain(inner)) {
        return true;
      }
    }
    const withoutParens = trimmed.replace(/[（(][^）)]*[）)]/g, " ");
    if (hasInfraTopologyArrowChain(withoutParens)) {
      return true;
    }
  }
  return false;
}

function stripVerbatimProducerTexts(
  text: string,
  channel: AnyCoordinatorMessageChannel,
  producerTexts?: string[],
): string {
  if (
    !producerTexts ||
    producerTexts.length === 0 ||
    (channel !== "coord_route_mandate" &&
      channel !== "coord_route_attach" &&
      channel !== "coord_note" &&
      channel !== "global_coord_route_mandate" &&
      channel !== "global_coord_route_attach" &&
      channel !== "global_coord_note" &&
      channel !== "org_route_ticket_mandate" &&
      channel !== "org_item_description")
  ) {
    return text;
  }
  let cleaned = text;
  const sorted = [...producerTexts]
    .map((s) => s.trim())
    .filter((s) => s.length >= 6)
    .sort((a, b) => b.length - a.length);
  for (const snippet of sorted) {
    if (cleaned.includes(snippet)) {
      cleaned = cleaned.split(snippet).join(" ");
    }
  }
  return cleaned;
}

function maskSafeMetaClauses(text: string): string {
  let masked = text;
  for (const pat of SAFE_DELEGATION_OR_NEGATION_PATTERNS) {
    masked = masked.replace(pat, " ");
  }
  return masked;
}

/**
 * 审计总控输出文本是否越界（产出方案思路、架构拓扑、分步实现计划或未验证方案预告）。
 * - 合法转述制作人已拍板硬约束（如「不用内网穿透、用自有服务器」）及「方案由 Worker 自主设计」授权均放行。
 * - 在 mandate / attach / note 通道中，原样引用的制作人原话片段会自动豁免，但总控额外附加的方案解读仍会被拦截。
 */
export function auditCoordinatorBoundary(
  rawInput: CoordinatorBoundaryAuditInput,
): CoordinatorBoundaryAuditResult {
  const input = CoordinatorBoundaryAuditInputSchema.parse(rawInput);
  const violations: CoordinatorBoundaryViolation[] = [];
  const seen = new Set<string>();

  const addViolation = (
    code: CoordinatorBoundaryViolationCode,
    matchedText: string,
    reason: string,
  ) => {
    const cleanMatch = matchedText.trim().slice(0, 120);
    const key = `${code}::${cleanMatch}`;
    if (seen.has(key)) return;
    seen.add(key);
    violations.push({ code, matchedText: cleanMatch, reason });
  };

  const withoutProducerVerbatim = stripVerbatimProducerTexts(
    input.text,
    input.channel,
    input.producerTexts,
  );
  const candidate = maskSafeMetaClauses(withoutProducerVerbatim);

  // 1. Fenced code block / ASCII diagram check
  const fencedMatch = FENCED_CODE_BLOCK_RE.exec(candidate);
  if (fencedMatch) {
    addViolation(
      "topology_or_architecture_diagram",
      fencedMatch[0],
      "总控输出严禁夹带代码块、配置示例或架构示意图",
    );
  }

  // 2. Multi-hop component/network topology chain check (clause-scoped; requires >=2 infra nodes)
  for (const line of candidate.split(/\r?\n/)) {
    if (isArchitectureTopologyArrowLine(line)) {
      addViolation(
        "topology_or_architecture_diagram",
        line,
        "总控输出严禁描绘系统拓扑、数据流或组件通信链路图",
      );
    }
  }

  // 3. Pattern rules across solution preview / prescriptive plan / teaser
  for (const rule of [
    ...SOLUTION_PREVIEW_RULES,
    ...PRESCRIPTIVE_PLAN_RULES,
    ...UNVERIFIED_TEASER_RULES,
  ]) {
    const m = rule.pattern.exec(candidate);
    if (m) {
      addViolation(rule.code, m[0], rule.reason);
    }
  }

  return {
    allowed: violations.length === 0,
    channel: input.channel,
    violations,
  };
}

export function formatCoordinatorBoundaryRejection(
  result: CoordinatorBoundaryAuditResult,
): string {
  const detail = result.violations
    .map((v) => `[${v.code}] ${v.reason}（命中：「${v.matchedText}」）`)
    .join("; ");
  return `COORDINATOR_BOUNDARY_VIOLATION (${result.channel}): ${detail}。总控仅负责调度分配（accept/attach/stop/ignore）、意图转述与状态回报，严禁产出任何技术方案、架构拓扑或实现路径预览。请移除方案内容，仅保留调度信息、制作人诉求/已拍板硬约束及「由 Worker 自主设计」授权后重试。`;
}
