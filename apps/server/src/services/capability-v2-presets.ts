import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CapabilityCategorySchema,
  CapabilityCliSpecSchema,
  CapabilityCuiSpecSchema,
  CapabilityEngineRoleSchema,
  CapabilityOwnerRoleSchema,
  CapabilityPromptLayersSchema,
  CapabilityUiSpecSchema,
  ProjectEngineTypeSchema,
  SchedulingTaskTypeSchema,
  SkillExternalToolSpecSchema,
  type CapabilityCategory,
  type CapabilityCliSpec,
  type CapabilityCuiSpec,
  type CapabilityEngineRole,
  type CapabilityOwnerRole,
  type CapabilityPromptLayers,
  type CapabilityUiSpec,
  type ProjectEngineType,
  type SchedulingTaskType,
  type SkillExternalToolSpec,
  type SkillToolScript,
  type WorkflowStageDef,
} from "@gamestudio/protocol";

export interface BuiltInCapabilityV2Def {
  id: string;
  slug: string;
  name: string;
  category: CapabilityCategory;
  description: string;
  contentMd: string;
  preferredAgentId: string | null;
  requiredLocks: string[];
  requiredTools: string[];
  checklist: string[];
  expectedOutputs: string[];
  tags: string[];
  engines?: ProjectEngineType[];
  taskTypes?: SchedulingTaskType[];
  genres?: string[];
  license?: string | null;
  upstream?: string | null;
  toolScripts?: SkillToolScript[];
  externalTools?: SkillExternalToolSpec[];
  engineRole?: CapabilityEngineRole | null;
  ownerRole?: CapabilityOwnerRole | null;
  cliSpec?: CapabilityCliSpec | null;
  cuiSpec?: CapabilityCuiSpec | null;
  uiSpec?: CapabilityUiSpec | null;
  promptLayers?: CapabilityPromptLayers | null;
}

function resolveRepoRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "../../../.."),
    path.resolve(here, "../../../../.."),
    process.cwd(),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, ".agents", "skills", "gs-vfx-unity-authoring", "capability.manifest.json"))) {
      return dir;
    }
  }
  return candidates[0];
}

let cachedV2Packs: ReadonlyArray<BuiltInCapabilityV2Def> | null = null;

/**
 * Loads all 21 Capability Pack v2 presets from `.agents/skills/<slug>/capability.manifest.json` + `SKILL.md`
 * (Single Source of Truth shared with `gs-cap` CLI and local skill scanner).
 */
export function loadBuiltInCapabilityV2Packs(): ReadonlyArray<BuiltInCapabilityV2Def> {
  if (cachedV2Packs) {
    return cachedV2Packs;
  }
  const repoRoot = resolveRepoRoot();
  const skillsDir = path.join(repoRoot, ".agents", "skills");
  if (!fs.existsSync(skillsDir)) {
    return [];
  }

  const loaded: BuiltInCapabilityV2Def[] = [];
  const entries = fs
    .readdirSync(skillsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    const manifestPath = path.join(skillsDir, entry.name, "capability.manifest.json");
    const skillMdPath = path.join(skillsDir, entry.name, "SKILL.md");
    if (!fs.existsSync(manifestPath)) continue;

    try {
      const raw = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
      const slug = typeof raw.slug === "string" ? raw.slug.trim() : entry.name;
      const name = typeof raw.name === "string" ? raw.name.trim() : slug;
      const catParsed = CapabilityCategorySchema.safeParse(raw.category ?? "general");
      const engineRoleParsed = CapabilityEngineRoleSchema.safeParse(raw.engineRole);
      const ownerRoleParsed = CapabilityOwnerRoleSchema.safeParse(raw.ownerRole);
      const cliSpecParsed = raw.cliSpec ? CapabilityCliSpecSchema.safeParse(raw.cliSpec) : null;
      const cuiSpecParsed = raw.cuiSpec ? CapabilityCuiSpecSchema.safeParse(raw.cuiSpec) : null;
      const uiSpecParsed = raw.uiSpec ? CapabilityUiSpecSchema.safeParse(raw.uiSpec) : null;
      const promptLayersParsed = raw.promptLayers
        ? CapabilityPromptLayersSchema.safeParse(raw.promptLayers)
        : null;

      const engines = Array.isArray(raw.engines)
        ? raw.engines
            .map((e) => ProjectEngineTypeSchema.safeParse(e))
            .filter((r): r is { success: true; data: ProjectEngineType } => r.success)
            .map((r) => r.data)
        : [];
      const taskTypes = Array.isArray(raw.taskTypes)
        ? raw.taskTypes
            .map((t) => SchedulingTaskTypeSchema.safeParse(t))
            .filter((r): r is { success: true; data: SchedulingTaskType } => r.success)
            .map((r) => r.data)
        : [];
      const externalTools = Array.isArray(raw.externalTools)
        ? raw.externalTools
            .map((t) => SkillExternalToolSpecSchema.safeParse(t))
            .filter((r): r is { success: true; data: SkillExternalToolSpec } => r.success)
            .map((r) => r.data)
        : [];

      const cliSpec = cliSpecParsed?.success ? cliSpecParsed.data : null;
      const toolScripts: SkillToolScript[] = (cliSpec?.actions ?? []).map((a) => ({
        name: a.id,
        command: a.command,
        description: a.description || a.label,
        scriptPath: "scripts/capabilities/gs-cap.mjs",
      }));

      let contentMd = `# ${name}\n\n${typeof raw.description === "string" ? raw.description : ""}`;
      if (fs.existsSync(skillMdPath)) {
        const mdRaw = fs.readFileSync(skillMdPath, "utf8").replace(/\r\n/g, "\n");
        if (mdRaw.startsWith("---\n")) {
          const endIdx = mdRaw.indexOf("\n---\n", 4);
          contentMd = endIdx > 0 ? mdRaw.slice(endIdx + 5).trimStart() : mdRaw;
        } else {
          contentMd = mdRaw;
        }
      }

      loaded.push({
        id: `cap-${slug}`,
        slug,
        name,
        category: catParsed.success ? catParsed.data : "general",
        description: typeof raw.description === "string" ? raw.description : "",
        contentMd,
        preferredAgentId: null,
        requiredLocks: Array.isArray(raw.requiredLocks)
          ? raw.requiredLocks.map(String)
          : [],
        requiredTools: Array.isArray(raw.requiredTools)
          ? raw.requiredTools.map(String)
          : [],
        checklist: Array.isArray(raw.checklist) ? raw.checklist.map(String) : [],
        expectedOutputs: Array.isArray(raw.expectedOutputs)
          ? raw.expectedOutputs.map(String)
          : [],
        tags: Array.isArray(raw.tags) ? raw.tags.map(String) : ["builtin", "v2"],
        engines,
        taskTypes,
        genres: Array.isArray(raw.genres) ? raw.genres.map(String) : [],
        license: typeof raw.license === "string" ? raw.license : null,
        upstream: typeof raw.upstream === "string" ? raw.upstream : null,
        toolScripts,
        externalTools,
        engineRole: engineRoleParsed.success ? engineRoleParsed.data : null,
        ownerRole: ownerRoleParsed.success ? ownerRoleParsed.data : null,
        cliSpec,
        cuiSpec: cuiSpecParsed?.success ? cuiSpecParsed.data : null,
        uiSpec: uiSpecParsed?.success ? uiSpecParsed.data : null,
        promptLayers: promptLayersParsed?.success ? promptLayersParsed.data : null,
      });
    } catch {
      // skip malformed manifest
    }
  }

  cachedV2Packs = loaded;
  return loaded;
}

export interface BuiltInWorkflowV2Def {
  id: string;
  slug: string;
  name: string;
  category: CapabilityCategory;
  description: string;
  stages: WorkflowStageDef[];
}

export const BUILT_IN_V2_WORKFLOW_TEMPLATES: ReadonlyArray<BuiltInWorkflowV2Def> = [
  {
    id: "wf-unity-game-v2-e2e",
    slug: "unity-game-v2-e2e",
    name: "Unity 6 主力研发全链路闭环（能力包 v2）",
    category: "workflow",
    description:
      "市场调研与方向决策室 → 完整策划案/商业化与心流仿真 → 美术风格/单图切图/VFX 6 宫格 → Unity Pure Core C# 实现与 5 级测试 → 独立盲审 QA。",
    stages: [
      {
        key: "research_and_eval",
        name: "1. 产品调研、证据账本与方向决策室",
        descriptionTemplate: "完成竞品四层拆解、DESIGN.md 合约与 5 维方向评估交互决策室。",
        taskType: "design",
        capabilitySlugs: [
          "gs-research-market-and-competitor",
          "gs-research-direction-evaluation",
        ],
        capabilityIds: [],
        dependsOn: [],
        preferredAgentId: null,
        requireGate: true,
        gateType: "design_approval",
        workspaceMode: "inherit",
      },
      {
        key: "design_and_sim",
        name: "2. 策划详案、商业化建模与心流仿真",
        descriptionTemplate: "产出 L1/L2 策划案、经济/抽卡/战令仿真与心流曲线验收。",
        taskType: "design",
        capabilitySlugs: [
          "gs-design-full-gdd-and-spec",
          "gs-design-systems-and-monetization",
          "gs-gameplay-mechanics-and-flow",
        ],
        capabilityIds: [],
        dependsOn: ["research_and_eval"],
        preferredAgentId: null,
        requireGate: true,
        gateType: "design_approval",
        workspaceMode: "inherit",
      },
      {
        key: "art_and_vfx",
        name: "3a. 美术风格定调、单图切图与 Unity VFX 编排",
        descriptionTemplate: "编译 Style DNA 提示词，完成单图切图/9-Slice、Unity Shuriken VFX 与 6 宫格胶片质检。",
        taskType: "art",
        capabilitySlugs: [
          "gs-art-style-prompt-bible",
          "gs-art-image-slicing-and-2d-pipeline",
          "gs-vfx-unity-authoring",
          "gs-vfx-shader-and-textures",
        ],
        capabilityIds: [],
        dependsOn: ["design_and_sim"],
        preferredAgentId: null,
        requireGate: true,
        gateType: "art_style_review",
        workspaceMode: "inherit",
      },
      {
        key: "unity_engineering",
        name: "3b. Unity Pure Core C# 工程与 L0-L3 分级测试",
        descriptionTemplate: "搭建 Pure Core/Engine Shell Asmdef 隔离，遵循游戏版 Superpowers TDD 与 Unity CLI 无头编译验证。",
        taskType: "code",
        capabilitySlugs: [
          "gs-eng-game-superpowers",
          "gs-eng-test-and-verification",
          "gs-unity-gameplay-arch",
          "gs-unity-editor-bridge",
        ],
        capabilityIds: [],
        dependsOn: ["design_and_sim"],
        preferredAgentId: null,
        requireGate: false,
        gateType: "custom",
        workspaceMode: "inherit",
      },
      {
        key: "qa_blind_review",
        name: "4. 独立上下文盲审与防篡改回执",
        descriptionTemplate: "独立上下文执行 PlayMode/VFX 胶片盲审并签发带 SHA-256 的 Session Receipt。",
        taskType: "qa",
        capabilitySlugs: ["gs-qa-blind-review-and-playtest"],
        capabilityIds: [],
        dependsOn: ["art_and_vfx", "unity_engineering"],
        preferredAgentId: null,
        requireGate: true,
        gateType: "playable_qa_review",
        workspaceMode: "inherit",
      },
    ],
  },
  {
    id: "wf-web-proto-to-unity-e2e",
    slug: "web-proto-to-unity-e2e",
    name: "Web 极速原型 → Unity 6 无损交接闭环",
    category: "workflow",
    description:
      "先用 Web 原型 1-3 天验证 Core Loop 与心流手感，再经交接桥梁一键导出 3C/配表/叙事/GLB/音频至 Unity 6 正式生产。",
    stages: [
      {
        key: "web_proto",
        name: "1. Web 极速可玩原型与心流验证",
        descriptionTemplate: "搭建 Pure Core 隔离 + window.__gsGame Web 原型并跑通心流仿真与 Playwright 冒烟。",
        taskType: "code",
        capabilitySlugs: ["gs-web-rapid-prototype", "gs-gameplay-mechanics-and-flow"],
        capabilityIds: [],
        dependsOn: [],
        preferredAgentId: null,
        requireGate: true,
        gateType: "interactive_review",
        workspaceMode: "inherit",
      },
      {
        key: "handoff_to_unity",
        name: "2. 跨引擎交接打包与 Unity 6 导入编译",
        descriptionTemplate: "导出 HANDOFF_CONTRACT.md、FeelConfigDto.cs、Luban C# DTO 并经 Unity CLI 校验 0 Error。",
        taskType: "code",
        capabilitySlugs: ["gs-proto-to-unity-handoff", "gs-unity-editor-bridge"],
        capabilityIds: [],
        dependsOn: ["web_proto"],
        preferredAgentId: null,
        requireGate: true,
        gateType: "playable_qa_review",
        workspaceMode: "inherit",
      },
    ],
  },
];
