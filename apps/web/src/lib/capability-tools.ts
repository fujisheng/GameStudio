import type {
  CapabilityCliAction,
  CapabilityDoctorReport,
  Skill,
  SkillReadinessReport,
  SkillReferenceDoc,
} from "@gamestudio/protocol";

export type CapabilityToolCategory =
  | "cli_action"
  | "script"
  | "external"
  | "declared";

export type CapabilityToolStatusTone =
  | "warning"
  | "neutral";

export interface CapabilityToolEntry {
  id: string;
  name: string;
  category: CapabilityToolCategory;
  categoryLabel: string;
  purpose: string;
  statusLabel: string;
  statusTone: CapabilityToolStatusTone;
  runnable: boolean;
  actionId?: string;
  command?: string;
  paramsSummary?: string;
  outputsSummary?: string;
  setupHint?: string;
  fallbackHint?: string;
  optional?: boolean;
  requiresApproval?: CapabilityCliAction["requiresApproval"];
  estimatedCostUsd?: number;
}

export type CapabilityToolMode =
  | "executable"
  | "external_assisted"
  | "guidance_only";

export interface CapabilityToolInventory {
  mode: CapabilityToolMode;
  modeLabel: string;
  summary: string;
  badgeLabel: string;
  badgeTone: CapabilityToolStatusTone;
  executableCount: number;
  scriptCount: number;
  externalCount: number;
  declaredCount: number;
  totalCount: number;
  items: CapabilityToolEntry[];
}

export interface SkillContentStats {
  charCount: number;
  lineCount: number;
  sectionCount: number;
  referenceCount: number;
  totalCharCount: number;
}

const KNOWN_DECLARED_TOOL_PURPOSE: Readonly<
  Record<string, { label: string; purpose: string; fallbackHint?: string }>
> = {
  unitycli: {
    label: "Unity CLI 桥接器",
    purpose:
      "用于触发 Unity Editor 资产刷新、C# 编译检查、拉取 Console 报错与运行 EditMode/PlayMode 测试。",
    fallbackHint: "未安装时可在 Unity 编辑器内手动刷新编译并贴入 Console 日志排查。",
  },
  "xlsx-cli": {
    label: "Excel 配表读写工具",
    purpose:
      "用于安全读写 .xlsx 游戏配置表、导出结构化数据并校验主键与跨表引用完整性。",
    fallbackHint: "未安装时可由项目 JSON/CSV 配表脚本或 Node.js 脚本直接校验与生成。",
  },
  imagegen: {
    label: "AI 生图与视觉参考工具",
    purpose:
      "用于生成游戏原画、UI 概念图、图标或精灵关键帧；在工作台中可通过 image_create 活动自动调度原生生图模型或具备 native_image_gen 能力的 CLI/插件生图源。",
    fallbackHint: "当前无可用原生生图模型或 CLI/插件生图工具时，调度器会显式止损并建议降级为程序化 Canvas/SVG 原型或 CC0 开源资产占位。",
  },
  blender: {
    label: "Blender 3D 无头建模/减面工具",
    purpose:
      "用于执行 3D 网格减面、LOD 生成、脚底归零对齐、骨骼绑定检查与 GLB 无损导出。",
    fallbackHint: "未安装时自动使用 Three.js 程序化几何体与开源 CC0 模型降级。",
  },
  ffmpeg: {
    label: "FFmpeg 音视频处理工具",
    purpose:
      "用于音频 -14 LUFS 响度归一化、格式转码与实机录屏抽帧合成 6 宫格连拍胶片。",
    fallbackHint: "未安装时自动使用内置纯 Node 音频合成与 6 宫格胶片渲染器。",
  },
  rembg: {
    label: "rembg 智能抠图工具",
    purpose:
      "用于角色与道具原画自动去背景、透明通道软边缘归一化，便于后续自动切图打包。",
    fallbackHint: "未安装时自动使用透明背景程序化绘制或关键帧占位。",
  },
  dotnet: {
    label: ".NET SDK",
    purpose:
      "用于执行 Unity Pure Core 纯 C# 单元测试、NetArchTest 零引擎耦合守卫与 Luban 配表编译。",
    fallbackHint: "未安装时自动使用内置纯 Node 静态架构隔离扫描器与脚本校验。",
  },
  ashfox: {
    label: "ashfox Assets-as-Code 编译器",
    purpose:
      "用于将声明式源码编译为带骨骼 GLB、九宫格 UI 与立体声音效等游戏资产。",
    fallbackHint: "未安装时自动走 Tier 0 程序化资产管线，零依赖开箱可用。",
  },
};

const EXTERNAL_KIND_LABELS: Readonly<Record<string, string>> = {
  cli: "外部 CLI",
  mcp: "外部 MCP",
  api: "云端 API",
  dcc: "本地 DCC 工具",
};

function formatParamsSummary(action: CapabilityCliAction): string | undefined {
  if (!action.params || action.params.length === 0) return undefined;
  return action.params
    .map((p) => `${p.label}${p.required ? "*" : ""}`)
    .join(" / ");
}

function formatOutputsSummary(action: CapabilityCliAction): string | undefined {
  if (!action.outputs || action.outputs.length === 0) return undefined;
  return action.outputs.map((o) => o.pathHint).join("、");
}

function normalizeToolKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
}

/**
 * 将能力包分散在 cliSpec / toolScripts / externalTools / readiness / requiredTools 的工具定义
 * 归并、去重并翻译为统一、透明、可信的「工具清单与真实可用性」视图模型。
 */
export function buildCapabilityToolInventory(
  skill: Skill,
  readiness?: SkillReadinessReport | null,
  doctorReport?: CapabilityDoctorReport | null,
): CapabilityToolInventory {
  const items: CapabilityToolEntry[] = [];
  const seenActionKeys = new Set<string>();
  const seenExternalKeys = new Set<string>();

  const doctorById = new Map(
    (doctorReport?.hostTools ?? []).map((t) => [normalizeToolKey(t.id), t]),
  );

  // 1. 内置可一键直跑 CLI 动作（Capability Pack v2 cliSpec.actions）
  const cliActions = skill.cliSpec?.actions ?? [];
  for (const act of cliActions) {
    const needsCostApproval = act.requiresApproval === "cost_estimate";
    const costSuffix =
      typeof act.estimatedCostUsd === "number"
        ? ` (~$${act.estimatedCostUsd.toFixed(2)})`
        : "";
    seenActionKeys.add(normalizeToolKey(act.id));
    seenActionKeys.add(normalizeToolKey(act.command));

    items.push({
      id: `cli:${act.id}`,
      name: act.label,
      category: "cli_action",
      categoryLabel: needsCostApproval ? "付费云端动作" : "内置直跑 CLI",
      purpose:
        act.description.trim() ||
        `通过工作台直接运行「${act.label}」并返回结构化结果与可视化产物。`,
      statusLabel: needsCostApproval
        ? `需消费审批${costSuffix}`
        : "开箱就绪 · 可一键运行",
      statusTone: needsCostApproval ? "warning" : "neutral",
      runnable: true,
      actionId: act.id,
      command: act.command,
      paramsSummary: formatParamsSummary(act),
      outputsSummary: formatOutputsSummary(act),
      requiresApproval: act.requiresApproval ?? null,
      estimatedCostUsd: act.estimatedCostUsd,
    });
  }

  // 2. 内置确定性脚本（去除与 cliSpec.actions 镜像重复的条目）
  for (const ts of skill.toolScripts ?? []) {
    if (
      seenActionKeys.has(normalizeToolKey(ts.name)) ||
      seenActionKeys.has(normalizeToolKey(ts.command))
    ) {
      continue;
    }
    seenActionKeys.add(normalizeToolKey(ts.name));
    items.push({
      id: `script:${ts.name}`,
      name: ts.name,
      category: "script",
      categoryLabel: "确定性校验脚本",
      purpose:
        ts.description?.trim() ||
        "仓库内置的确定性 Node.js 校验/执行脚本，供 Agent 或终端直接调用。",
      statusLabel: "仓库内置 · 开箱就绪",
      statusTone: "neutral",
      runnable: false,
      command: ts.command,
    });
  }

  // 3. 外部工具接入（优先使用实时探测的 readiness.tools，缺失时回退到 skill.externalTools）
  const readinessTools = readiness?.tools ?? [];
  const externalSpecs = skill.externalTools ?? [];
  const readinessById = new Map(
    readinessTools.map((t) => [normalizeToolKey(t.id), t]),
  );

  const mergedExternals =
    readinessTools.length > 0
      ? readinessTools.map((rt) => ({
          id: rt.id,
          name: rt.name,
          kind: rt.kind,
          optional: rt.optional,
          available: rt.available,
          detectedVia: rt.detectedVia,
          setupHint: rt.setupHint,
          fallbackHint: rt.fallbackHint,
        }))
      : externalSpecs.map((spec) => {
          const docMatch = doctorById.get(normalizeToolKey(spec.id));
          return {
            id: spec.id,
            name: spec.name,
            kind: spec.kind,
            optional: spec.optional,
            available: docMatch ? docMatch.available : null,
            detectedVia: docMatch?.resolvedPath ?? null,
            setupHint: spec.setupHint,
            fallbackHint: spec.fallbackHint,
          };
        });

  for (const ext of mergedExternals) {
    const normId = normalizeToolKey(ext.id);
    const normName = normalizeToolKey(ext.name);
    seenExternalKeys.add(normId);
    seenExternalKeys.add(normName);

    const statusLabel =
      ext.available === true
        ? "本机已就绪"
        : ext.available === false
          ? ext.optional
            ? "未安装 · 自动平滑降级"
            : "缺少必需工具 · 待配置"
          : ext.optional
            ? "可选扩展 · 支持平滑降级"
            : "外部依赖 · 需配置";

    const statusTone: CapabilityToolStatusTone =
      ext.available === true
        ? "neutral"
        : ext.optional
          ? "neutral"
          : "warning";

    const kindLabel = EXTERNAL_KIND_LABELS[ext.kind] ?? "外部工具";
    const purpose =
      ext.setupHint?.trim() ||
      (ext.optional
        ? "可选增强工具；未安装时能力包自动走零外部依赖内置方案完成任务。"
        : "该能力执行时依赖此外部工具完成引擎或系统操作。");

    items.push({
      id: `ext:${ext.id}`,
      name: ext.name,
      category: "external",
      categoryLabel: ext.optional ? `可选${kindLabel}` : `必需${kindLabel}`,
      purpose,
      statusLabel,
      statusTone,
      runnable: false,
      setupHint: ext.setupHint || undefined,
      fallbackHint: ext.fallbackHint || undefined,
      optional: ext.optional,
    });
  }

  // 4. 声明的 requiredTools（补充尚未在 externalTools 中出现的工具，附带人话用途说明）
  for (const reqTool of skill.requiredTools ?? []) {
    const trimmed = reqTool.trim();
    if (!trimmed) continue;
    const norm = normalizeToolKey(trimmed);
    if (seenExternalKeys.has(norm) || readinessById.has(norm)) {
      continue;
    }
    seenExternalKeys.add(norm);
    const known = KNOWN_DECLARED_TOOL_PURPOSE[trimmed.toLowerCase()];
    const doctorMatch = doctorById.get(norm);

    items.push({
      id: `req:${trimmed}`,
      name: known ? `${trimmed}（${known.label}）` : trimmed,
      category: "declared",
      categoryLabel: "声明依赖工具",
      purpose:
        known?.purpose ??
        `任务执行时由 Agent 调度本机或工作区中的「${trimmed}」命令完成对应操作。`,
      statusLabel: doctorMatch
        ? doctorMatch.available
          ? "本机已就绪"
          : "未探测到 · 按需安装"
        : "运行时按需调用",
      statusTone: "neutral",
      runnable: false,
      fallbackHint: known?.fallbackHint,
    });
  }

  const executableCount = items.filter((i) => i.category === "cli_action").length;
  const scriptCount = items.filter((i) => i.category === "script").length;
  const externalCount = items.filter((i) => i.category === "external").length;
  const declaredCount = items.filter((i) => i.category === "declared").length;
  const totalCount = items.length;
  const builtinExecTotal = executableCount + scriptCount;

  if (builtinExecTotal > 0) {
    const parts: string[] = [];
    if (executableCount > 0) parts.push(`${executableCount} 个可一键直跑 CLI`);
    if (scriptCount > 0) parts.push(`${scriptCount} 个确定性校验脚本`);
    if (externalCount > 0) parts.push(`${externalCount} 个可选外部扩展`);
    if (declaredCount > 0) parts.push(`${declaredCount} 个声明依赖工具`);

    return {
      mode: "executable",
      modeLabel: "可执行工具驱动",
      summary: `已绑定 ${parts.join(" + ")}，Agent 与制作人均可通过确定性工具验证产出。`,
      badgeLabel:
        executableCount > 0
          ? `${executableCount} 个直跑工具`
          : `${scriptCount} 个校验脚本`,
      badgeTone: "neutral",
      executableCount,
      scriptCount,
      externalCount,
      declaredCount,
      totalCount,
      items,
    };
  }

  if (externalCount > 0 || declaredCount > 0) {
    const count = externalCount + declaredCount;
    const allOptional = items.every((i) => i.optional === true);
    return {
      mode: "external_assisted",
      modeLabel: "外部工具协同",
      summary: allOptional
        ? `关联 ${count} 个可选外部工具；未安装时自动走内置降级方案，开箱仍可完成闭环。`
        : `依赖 ${count} 个外部/运行时工具协同执行，具体用途与降级说明见下方清单。`,
      badgeLabel: `${count} 个协同工具`,
      badgeTone: "neutral",
      executableCount,
      scriptCount,
      externalCount,
      declaredCount,
      totalCount,
      items,
    };
  }

  return {
    mode: "guidance_only",
    modeLabel: "纯规范 / 方法论驱动",
    summary:
      "纯规范能力（无绑定外部或脚本工具）：通过完整执行规范、检查清单与预期交付物契约约束 AI Agent 行为。",
    badgeLabel: "纯规范",
    badgeTone: "neutral",
    executableCount: 0,
    scriptCount: 0,
    externalCount: 0,
    declaredCount: 0,
    totalCount: 0,
    items: [],
  };
}

export function computeSkillContentStats(
  contentMd: string,
  references: ReadonlyArray<SkillReferenceDoc> = [],
): SkillContentStats {
  const normalized = (contentMd ?? "").replace(/\r\n/g, "\n").trim();
  const charCount = normalized.length;
  const lineCount = normalized ? normalized.split("\n").length : 0;
  const sectionCount = (normalized.match(/^#{1,3}\s+/gm) ?? []).length;
  const refChars = references.reduce((sum, r) => sum + (r.charCount || r.contentMd.length), 0);
  return {
    charCount,
    lineCount,
    sectionCount,
    referenceCount: references.length,
    totalCharCount: charCount + refChars,
  };
}
