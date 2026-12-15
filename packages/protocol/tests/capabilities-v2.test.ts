import { describe, expect, it } from "vitest";
import {
  CapabilityCliSpecSchema,
  CapabilityCuiSpecSchema,
  CapabilityDoctorReportSchema,
  CapabilityEngineRoleSchema,
  CapabilityOwnerRoleSchema,
  CapabilityPromptLayersSchema,
  CapabilityRunRequestSchema,
  CapabilityRunResultSchema,
  CapabilityUiSpecSchema,
  SkillSchema,
} from "../src/index.js";

describe("Capability Pack v2 protocol schemas", () => {
  it("validates engineRole, ownerRole, cliSpec, cuiSpec, uiSpec, and promptLayers on SkillSchema", () => {
    expect(CapabilityEngineRoleSchema.parse("unity_primary")).toBe("unity_primary");
    expect(CapabilityEngineRoleSchema.parse("web_prototype")).toBe("web_prototype");
    expect(CapabilityEngineRoleSchema.parse("dual_engine")).toBe("dual_engine");
    expect(CapabilityEngineRoleSchema.parse("proto_to_unity")).toBe("proto_to_unity");

    expect(CapabilityOwnerRoleSchema.parse("engineer")).toBe("engineer");
    expect(CapabilityOwnerRoleSchema.parse("art_vfx")).toBe("art_vfx");
    expect(CapabilityOwnerRoleSchema.parse("designer")).toBe("designer");
    expect(CapabilityOwnerRoleSchema.parse("researcher")).toBe("researcher");
    expect(CapabilityOwnerRoleSchema.parse("gameplay")).toBe("gameplay");
    expect(CapabilityOwnerRoleSchema.parse("qa")).toBe("qa");

    const cliSpec = CapabilityCliSpecSchema.parse({
      namespace: "vfx",
      actions: [
        {
          id: "build-shuriken",
          label: "生成 Shuriken 特效与 6 宫格胶片",
          description: "从结构化配方生成 Unity C# Prefab 构建脚本与 6 帧胶片",
          command: "node scripts/capabilities/gs-cap.mjs run gs-vfx-unity-authoring:build-shuriken --json",
          params: [
            {
              name: "preset",
              label: "特效预设",
              type: "enum",
              required: false,
              defaultValue: "fire_slash",
              options: ["fire_slash", "arcane_nova", "ice_shatter", "hit_spark", "heal_aura"],
            },
            {
              name: "duration",
              label: "持续时长(秒)",
              type: "number",
              required: false,
              defaultValue: 1.2,
            },
          ],
          outputs: [
            { kind: "image", pathHint: "filmstrip.png" },
            { kind: "file", pathHint: "BuildVfxPrefab.cs" },
          ],
          requiresApproval: null,
        },
      ],
    });
    expect(cliSpec.actions).toHaveLength(1);

    const cuiSpec = CapabilityCuiSpecSchema.parse({
      slashCommand: "/vfx",
      aliases: ["/fx"],
      intakeCard: {
        title: "Unity VFX 特效参数快选",
        maxQuestions: 3,
        fields: cliSpec.actions[0].params,
      },
      approvalCards: ["vfx_filmstrip", "cost_estimate"],
    });
    expect(cuiSpec.slashCommand).toBe("/vfx");

    const uiSpec = CapabilityUiSpecSchema.parse({
      workshopPanel: "runner_and_doctor",
      inspectorViewer: "vfx_filmstrip",
      mcpAppEntry: null,
    });
    expect(uiSpec.inspectorViewer).toBe("vfx_filmstrip");

    const promptLayers = CapabilityPromptLayersSchema.parse({
      l0Summary: "Unity Shuriken/VFX Graph 特效编排与 6 宫格盲审闭环",
      l1ContractPath: "SKILL.md",
      l2References: ["references/urp-vfx-recipes.md"],
    });
    expect(promptLayers.l2References).toHaveLength(1);

    const skill = SkillSchema.parse({
      id: "cap-gs-vfx-unity-authoring",
      slug: "gs-vfx-unity-authoring",
      scope: "studio",
      projectId: null,
      name: "Unity 特效实操编排与盲审闭环",
      description: "Shuriken 24 模块编排与 6 宫格连拍胶片",
      version: 1,
      contentMd: "# Unity VFX",
      contentHash: "abc123",
      engineRole: "unity_primary",
      ownerRole: "art_vfx",
      cliSpec,
      cuiSpec,
      uiSpec,
      promptLayers,
      createdAt: 1700000000000,
      updatedAt: 1700000000000,
    });
    expect(skill.engineRole).toBe("unity_primary");
    expect(skill.ownerRole).toBe("art_vfx");
    expect(skill.cliSpec?.namespace).toBe("vfx");
    expect(skill.cuiSpec?.slashCommand).toBe("/vfx");
    expect(skill.uiSpec?.inspectorViewer).toBe("vfx_filmstrip");
  });

  it("validates CapabilityRunRequest, CapabilityRunResult, and CapabilityDoctorReport schemas", () => {
    const req = CapabilityRunRequestSchema.parse({
      actionId: "sim-gacha",
      params: { runs: 10000, seed: 42 },
      projectId: "proj-1",
      approvedCost: false,
    });
    expect(req.actionId).toBe("sim-gacha");

    const res = CapabilityRunResultSchema.parse({
      runId: "caprun-001",
      slug: "gs-design-systems-and-monetization",
      actionId: "sim-gacha",
      ok: true,
      exitCode: 0,
      summary: "10000 次蒙特卡洛抽卡仿真完成",
      command: "node scripts/capabilities/gs-cap.mjs run gs-design-systems-and-monetization:sim-gacha --runs 10000 --json",
      durationMs: 42,
      viewerHint: "economy_charts",
      data: { meanPulls: 62.4 },
      artifacts: [
        {
          name: "gacha-sim.json",
          kind: "json",
          mimeType: "application/json",
          relPath: "gacha-sim.json",
          url: "/api/capabilities/runs/caprun-001/files/gacha-sim.json",
        },
      ],
    });
    expect(res.ok).toBe(true);
    expect(res.artifacts).toHaveLength(1);

    const doctor = CapabilityDoctorReportSchema.parse({
      checkedAt: 1700000000000,
      hostTools: [
        {
          id: "node",
          name: "Node.js",
          tier: "L0",
          available: true,
          version: "v24.22.2",
          resolvedPath: "/usr/local/bin/node",
          installHint: "",
        },
      ],
      packs: [
        {
          slug: "gs-vfx-unity-authoring",
          ownerRole: "art_vfx",
          engineRole: "unity_primary",
          status: "fallback",
          summary: "L0/L1 工具可用，可选 L2 走降级",
        },
      ],
    });
    expect(doctor.hostTools).toHaveLength(1);
    expect(doctor.packs).toHaveLength(1);
  });
});
