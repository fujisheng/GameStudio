import { z } from "zod";

/** Capability Pack v2 双引擎定位 */
export const CapabilityEngineRoleSchema = z.enum([
  "unity_primary",
  "web_prototype",
  "dual_engine",
  "proto_to_unity",
]);
export type CapabilityEngineRole = z.infer<typeof CapabilityEngineRoleSchema>;

/** Capability Pack v2 所属研发核心角色 */
export const CapabilityOwnerRoleSchema = z.enum([
  "engineer",
  "art_vfx",
  "designer",
  "researcher",
  "gameplay",
  "qa",
]);
export type CapabilityOwnerRole = z.infer<typeof CapabilityOwnerRoleSchema>;

export const CAPABILITY_OWNER_ROLE_META: ReadonlyArray<{
  id: CapabilityOwnerRole;
  label: string;
  shortLabel: string;
  description: string;
}> = [
  {
    id: "engineer",
    label: "程序工程",
    shortLabel: "程序",
    description: "工程方法论、分级测试验证、Unity 桥接与双引擎交接",
  },
  {
    id: "art_vfx",
    label: "美术与特效",
    shortLabel: "美术/VFX",
    description: "多画风提示词、单图切图/2D 管线、Unity VFX/Shader、3D 与音频",
  },
  {
    id: "designer",
    label: "系统与商业化策划",
    shortLabel: "策划",
    description: "完整策划案、系统与商业化仿真、强类型配表与叙事管线",
  },
  {
    id: "researcher",
    label: "产品调研与立项",
    shortLabel: "产品调研",
    description: "市场竞品拆解、证据账本、设计合约与方向评估决策室",
  },
  {
    id: "gameplay",
    label: "玩法与心流设计",
    shortLabel: "玩法设计",
    description: "核心机制、9 大品类锚点、玩家心流曲线与关卡白盒",
  },
  {
    id: "qa",
    label: "独立盲审 QA",
    shortLabel: "盲审 QA",
    description: "作者不自评盲审、双端实机试玩与防篡改验收回执",
  },
];

export const CAPABILITY_ENGINE_ROLE_META: ReadonlyArray<{
  id: CapabilityEngineRole;
  label: string;
  shortLabel: string;
}> = [
  { id: "unity_primary", label: "Unity 主力", shortLabel: "Unity 主力" },
  { id: "web_prototype", label: "Web 原型", shortLabel: "Web 原型" },
  { id: "dual_engine", label: "双引擎通用", shortLabel: "双引擎" },
  { id: "proto_to_unity", label: "Web→Unity 交接", shortLabel: "交接桥梁" },
];

/** 参数定义（同时驱动 CLI 校验、CUI 快选向导卡、UI Quick Runner 表单） */
export const CapabilityActionParamTypeSchema = z.enum([
  "string",
  "number",
  "boolean",
  "enum",
  "json",
  "path",
]);
export type CapabilityActionParamType = z.infer<
  typeof CapabilityActionParamTypeSchema
>;

export const CapabilityActionParamSchema = z.object({
  name: z.string().min(1),
  label: z.string().min(1),
  type: CapabilityActionParamTypeSchema.default("string"),
  required: z.boolean().default(false),
  defaultValue: z.union([z.string(), z.number(), z.boolean()]).nullable().optional(),
  options: z.array(z.string()).optional(),
  placeholder: z.string().optional(),
  description: z.string().optional(),
});
export type CapabilityActionParam = z.infer<typeof CapabilityActionParamSchema>;

export const CapabilityActionOutputKindSchema = z.enum([
  "json",
  "file",
  "image",
  "glb",
  "html",
  "audio",
]);
export type CapabilityActionOutputKind = z.infer<
  typeof CapabilityActionOutputKindSchema
>;

export const CapabilityApprovalKindSchema = z.enum([
  "cost_estimate",
  "visual_gate",
  "destructive",
]);
export type CapabilityApprovalKind = z.infer<typeof CapabilityApprovalKindSchema>;

export const CapabilityCliActionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  description: z.string().default(""),
  command: z.string().min(1),
  params: z.array(CapabilityActionParamSchema).default([]),
  outputs: z
    .array(
      z.object({
        kind: CapabilityActionOutputKindSchema,
        pathHint: z.string().min(1),
      }),
    )
    .default([]),
  requiresApproval: CapabilityApprovalKindSchema.nullable().optional(),
  estimatedCostUsd: z.number().nonnegative().optional(),
});
export type CapabilityCliAction = z.infer<typeof CapabilityCliActionSchema>;

export const CapabilityCliSpecSchema = z.object({
  namespace: z.string().min(1),
  actions: z.array(CapabilityCliActionSchema).default([]),
});
export type CapabilityCliSpec = z.infer<typeof CapabilityCliSpecSchema>;

export const CapabilityCuiApprovalCardKindSchema = z.enum([
  "cost_estimate",
  "key_pose",
  "vfx_filmstrip",
  "direction_decision",
]);
export type CapabilityCuiApprovalCardKind = z.infer<
  typeof CapabilityCuiApprovalCardKindSchema
>;

export const CapabilityCuiSpecSchema = z.object({
  slashCommand: z.string().min(1),
  aliases: z.array(z.string()).default([]),
  intakeCard: z
    .object({
      title: z.string().min(1),
      description: z.string().optional(),
      maxQuestions: z.number().int().min(1).max(6).default(3),
      fields: z.array(CapabilityActionParamSchema).default([]),
    })
    .optional(),
  approvalCards: z.array(CapabilityCuiApprovalCardKindSchema).default([]),
});
export type CapabilityCuiSpec = z.infer<typeof CapabilityCuiSpecSchema>;

export const CapabilityInspectorViewerSchema = z.enum([
  "vfx_filmstrip",
  "economy_charts",
  "narrative_graph",
  "glb_turntable",
  "sprite_slicer",
  "unity_console",
  "decision_room",
]);
export type CapabilityInspectorViewer = z.infer<
  typeof CapabilityInspectorViewerSchema
>;

export const CapabilityUiSpecSchema = z.object({
  workshopPanel: z
    .enum(["runner_and_doctor", "preset_gallery", "matrix_editor"])
    .default("runner_and_doctor"),
  inspectorViewer: CapabilityInspectorViewerSchema.nullable().optional(),
  mcpAppEntry: z.string().nullable().optional(),
});
export type CapabilityUiSpec = z.infer<typeof CapabilityUiSpecSchema>;

export const CapabilityPromptLayersSchema = z.object({
  l0Summary: z.string().min(1),
  l1ContractPath: z.string().default("SKILL.md"),
  l2References: z.array(z.string()).default([]),
});
export type CapabilityPromptLayers = z.infer<
  typeof CapabilityPromptLayersSchema
>;

export const CapabilityRunRequestSchema = z.object({
  actionId: z.string().min(1),
  params: z.record(z.unknown()).default({}),
  projectId: z.string().optional(),
  approvedCost: z.boolean().default(false),
});
export type CapabilityRunRequest = z.infer<typeof CapabilityRunRequestSchema>;

export const CapabilityRunArtifactSchema = z.object({
  name: z.string().min(1),
  kind: CapabilityActionOutputKindSchema,
  mimeType: z.string().min(1),
  relPath: z.string().min(1),
  url: z.string().min(1),
  sizeBytes: z.number().int().nonnegative().optional(),
});
export type CapabilityRunArtifact = z.infer<typeof CapabilityRunArtifactSchema>;

export const CapabilityRunResultSchema = z.object({
  runId: z.string().min(1),
  slug: z.string().min(1),
  actionId: z.string().min(1),
  ok: z.boolean(),
  exitCode: z.number().int(),
  summary: z.string(),
  command: z.string(),
  durationMs: z.number().int().nonnegative(),
  viewerHint: CapabilityInspectorViewerSchema.nullable().optional(),
  approvalRequired: z
    .object({
      kind: CapabilityApprovalKindSchema,
      estimatedCostUsd: z.number().nonnegative(),
      message: z.string(),
    })
    .optional(),
  data: z.record(z.unknown()).default({}),
  artifacts: z.array(CapabilityRunArtifactSchema).default([]),
  stderr: z.string().optional(),
});
export type CapabilityRunResult = z.infer<typeof CapabilityRunResultSchema>;

export const CapabilityHostToolStatusSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  tier: z.enum(["L0", "L1", "L2", "L3"]),
  available: z.boolean(),
  version: z.string().nullable().default(null),
  resolvedPath: z.string().nullable().default(null),
  installHint: z.string().default(""),
});
export type CapabilityHostToolStatus = z.infer<
  typeof CapabilityHostToolStatusSchema
>;

export const CapabilityDoctorReportSchema = z.object({
  checkedAt: z.number().int(),
  hostTools: z.array(CapabilityHostToolStatusSchema).default([]),
  packs: z
    .array(
      z.object({
        slug: z.string().min(1),
        ownerRole: CapabilityOwnerRoleSchema.nullable().optional(),
        engineRole: CapabilityEngineRoleSchema.nullable().optional(),
        status: z.enum(["ready", "fallback", "missing_required"]),
        summary: z.string(),
      }),
    )
    .default([]),
});
export type CapabilityDoctorReport = z.infer<
  typeof CapabilityDoctorReportSchema
>;
