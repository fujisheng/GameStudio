import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CapabilityDoctorReport,
  CapabilityRunResult,
  Project,
  Skill,
  SkillReadinessReport,
} from "@gamestudio/protocol";
import { ProjectCapabilitiesView } from "../src/components/ProjectCapabilitiesView";
import { CapabilityResultViewer } from "../src/components/CapabilityResultViewer";
import { CapabilityCuiPalette } from "../src/components/CapabilityCuiPalette";
import { api } from "../src/lib/api";

const mockRefreshCatalog = vi.fn().mockResolvedValue(undefined);
const mockSetActiveCapabilityRun = vi.fn();
const mockOpenExecutionDrawer = vi.fn();

const UNITY_PROJECT: Project = {
  id: "proj-unity-1",
  slug: "ember-blade-unity",
  name: "灰烬之刃 Unity 6",
  description: "Unity 6 URP 主力研发项目",
  engineType: "unity",
  status: "active",
  priority: 80,
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
};

const V2_SKILLS: Skill[] = [
  {
    id: "cap-gs-vfx-unity-authoring",
    slug: "gs-vfx-unity-authoring",
    scope: "studio",
    projectId: null,
    name: "Unity 特效实操编排与 6 宫格盲审闭环",
    description: "工具驱动 VFX 生产：生成 Unity 6 URP Shuriken Prefab 构建脚本与 6 宫格胶片。",
    version: 1,
    contentMd: "# Unity VFX\n\n五层实时特效结构。",
    bundlePath: null,
    contentHash: "hash-vfx",
    requiredTools: [],
    requiredLocks: [],
    category: "art",
    preferredAgentId: null,
    checklist: ["具备暗部衬烟与地面印记", "通过过曝像素质检"],
    expectedOutputs: ["BuildFireSlashVfxPrefab.cs", "filmstrip.png"],
    sourceKind: "builtin",
    sourcePath: null,
    tags: ["builtin", "v2", "art", "vfx", "unity"],
    engines: ["unity", "web"],
    taskTypes: ["art_audio", "coding"],
    genres: [],
    license: "MIT",
    upstream: "Unity-AI-ParticleSystem, effekseer-vfx-skill",
    status: "active",
    ownerRole: "art_vfx",
    engineRole: "unity_primary",
    cliSpec: {
      namespace: "vfx",
      actions: [
        {
          id: "build-shuriken",
          label: "生成 Shuriken Prefab 构建脚本与 6 宫格胶片",
          description: "输出 Unity 6 URP Shuriken C# 构建器与 6 帧暗/亮底连拍胶片 PNG",
          command: "node scripts/capabilities/gs-cap.mjs run gs-vfx-unity-authoring:build-shuriken --json",
          params: [
            {
              name: "preset",
              label: "特效类型预设",
              type: "enum",
              required: true,
              defaultValue: "fire_slash",
              options: ["fire_slash", "arcane_nova", "ice_shatter"],
            },
            {
              name: "duration",
              label: "持续时长(秒)",
              type: "number",
              required: false,
              defaultValue: 1.2,
            },
          ],
          outputs: [{ kind: "image", pathHint: "filmstrip.png" }],
          requiresApproval: null,
        },
      ],
    },
    cuiSpec: {
      slashCommand: "/vfx",
      aliases: ["/fx"],
      intakeCard: {
        title: "Unity VFX 特效参数快选",
        maxQuestions: 3,
        fields: [
          {
            name: "preset",
            label: "特效原型",
            type: "enum",
            required: true,
            defaultValue: "fire_slash",
            options: ["fire_slash", "arcane_nova"],
          },
        ],
      },
      approvalCards: ["vfx_filmstrip"],
    },
    uiSpec: {
      workshopPanel: "runner_and_doctor",
      inspectorViewer: "vfx_filmstrip",
      mcpAppEntry: null,
    },
    promptLayers: {
      l0Summary: "Unity Shuriken 特效编排与 6 宫格胶片质检",
      l1ContractPath: "SKILL.md",
      l2References: ["references/urp-vfx-recipes.md"],
    },
    toolScripts: [],
    externalTools: [],
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
  },
  {
    id: "cap-gs-design-systems-and-monetization",
    slug: "gs-design-systems-and-monetization",
    scope: "studio",
    projectId: null,
    name: "游戏系统设计与商业化建模仿真",
    description: "内置 90 天经济水龙头-回收槽仿真与万次抽卡保底蒙特卡洛。",
    version: 1,
    contentMd: "# 商业化与经济建模",
    bundlePath: null,
    contentHash: "hash-monetize",
    requiredTools: [],
    requiredLocks: [],
    category: "design",
    preferredAgentId: null,
    checklist: ["通过 90 天经济仿真"],
    expectedOutputs: ["economy-sim.json"],
    sourceKind: "builtin",
    sourcePath: null,
    tags: ["builtin", "v2", "designer", "monetization"],
    engines: ["unity", "web"],
    taskTypes: ["design"],
    genres: [],
    license: "MIT",
    upstream: "Machinations, F2P Monetization Craft",
    status: "active",
    ownerRole: "designer",
    engineRole: "dual_engine",
    cliSpec: {
      namespace: "monetize",
      actions: [
        {
          id: "sim-gacha",
          label: "抽卡保底蒙特卡洛仿真",
          description: "固定种子跑万次抽卡保底模拟",
          command: "node scripts/capabilities/gs-cap.mjs run gs-design-systems-and-monetization:sim-gacha --json",
          params: [
            { name: "runs", label: "模拟次数", type: "number", required: false, defaultValue: 20000 },
          ],
          outputs: [{ kind: "json", pathHint: "gacha-sim.json" }],
          requiresApproval: null,
        },
      ],
    },
    cuiSpec: {
      slashCommand: "/monetize",
      aliases: ["/sim-gacha"],
      intakeCard: {
        title: "经济与抽卡仿真",
        maxQuestions: 2,
        fields: [{ name: "runs", label: "模拟次数", type: "number", required: false, defaultValue: 20000 }],
      },
      approvalCards: [],
    },
    uiSpec: {
      workshopPanel: "runner_and_doctor",
      inspectorViewer: "economy_charts",
      mcpAppEntry: null,
    },
    promptLayers: {
      l0Summary: "商业化建模与经济/抽卡/战令无头仿真",
      l1ContractPath: "SKILL.md",
      l2References: ["references/f2p-monetization-and-systems.md"],
    },
    toolScripts: [],
    externalTools: [],
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
  },
];

const SAMPLE_DOCTOR: CapabilityDoctorReport = {
  checkedAt: 1_700_000_000_000,
  hostTools: [
    { id: "node", name: "Node.js", tier: "L0", available: true, version: "v24.22.2", resolvedPath: "/usr/local/bin/node", installHint: "" },
    { id: "unity", name: "Unity 官方 CLI", tier: "L1", available: true, version: "1.0.0-beta.14", resolvedPath: "/usr/local/bin/unity", installHint: "" },
  ],
  packs: [
    { slug: "gs-vfx-unity-authoring", ownerRole: "art_vfx", engineRole: "unity_primary", status: "ready", summary: "L0/L1 工具已就绪" },
  ],
};

const SAMPLE_VFX_RUN: CapabilityRunResult = {
  runId: "caprun-aabbccddeeff",
  slug: "gs-vfx-unity-authoring",
  actionId: "build-shuriken",
  ok: true,
  exitCode: 0,
  summary: "已生成 Unity Shuriken VFX 构建脚本与 6 宫格连拍胶片，像素质检=PASS（过曝 0%）",
  command: "node scripts/capabilities/gs-cap.mjs run gs-vfx-unity-authoring:build-shuriken --preset fire_slash --json",
  durationMs: 48,
  viewerHint: "vfx_filmstrip",
  data: {
    recipe: { displayName: "火焰重击斩波", style: "dark_fantasy", duration: 1.2, layers: [{ id: "01_CoreBurst" }] },
    qa: {
      verdict: "PASS",
      overexposurePct: 0,
      edgeClipPixels: 0,
      peakCoveragePct: 24.5,
      panels: [
        { tPct: 0, activeCoveragePct: 4.1, overexposurePct: 0, peakLuminance: 180 },
        { tPct: 35, activeCoveragePct: 24.5, overexposurePct: 0, peakLuminance: 226 },
      ],
    },
  },
  artifacts: [
    {
      name: "filmstrip.png",
      kind: "image",
      mimeType: "image/png",
      relPath: "filmstrip.png",
      url: "/api/capabilities/runs/caprun-aabbccddeeff/files/filmstrip.png",
    },
  ],
};

vi.mock("../src/lib/store", () => ({
  useOptionalStudio: () => null,
  useStudio: () => ({
    skills: V2_SKILLS,
    projects: [UNITY_PROJECT],
    selectedProjectId: UNITY_PROJECT.id,
    can: () => true,
    refreshCatalog: mockRefreshCatalog,
    activeCapabilityRun: null,
    setActiveCapabilityRun: mockSetActiveCapabilityRun,
    openExecutionDrawer: mockOpenExecutionDrawer,
  }),
}));

describe("Capability Pack v2 UI Workshop Quick Runner, Domain Viewers, and CUI Slash Palette", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(api, "listSkillsReadiness").mockResolvedValue({
      items: [] as SkillReadinessReport[],
    });
    vi.spyOn(api, "getCapabilityDoctor").mockResolvedValue(SAMPLE_DOCTOR);
    vi.spyOn(api, "runCapabilityAction").mockResolvedValue({
      result: SAMPLE_VFX_RUN,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. supports role filtering, shows Doctor host tools, and executes Quick Runner with inline VFX Filmstrip preview", async () => {
    const user = userEvent.setup();
    render(
      <ProjectCapabilitiesView
        projectId={UNITY_PROJECT.id}
        projectName={UNITY_PROJECT.name}
      />,
    );

    // Role filter pills present behind compact filter trigger
    await user.click(screen.getByTestId("capabilities-filter-trigger"));
    await user.click(screen.getByTestId("cap-role-filter-art_vfx"));
    expect(screen.getByTestId("capability-card-gs-vfx-unity-authoring")).toBeTruthy();
    expect(screen.queryByTestId("capability-card-gs-design-systems-and-monetization")).toBeNull();

    // Doctor host tools surfaced on demand via header ⋯ menu (no duplicate pill)
    expect(screen.queryByTestId("capabilities-doctor-pill")).toBeNull();
    await user.click(screen.getByTestId("capabilities-header-more"));
    await user.click(await screen.findByTestId("capabilities-doctor-menu-item"));
    await waitFor(() => {
      expect(screen.getByTestId("capability-doctor-strip")).toBeTruthy();
    });
    expect(screen.getByText(/Unity 官方 CLI/)).toBeTruthy();

    // Quick Runner present and executes real action
    const runner = screen.getByTestId("capability-quick-runner");
    expect(within(runner).getByText(/生成 Shuriken Prefab 构建脚本与 6 宫格胶片/)).toBeTruthy();
    await user.click(screen.getByTestId("capability-run-action-btn"));

    await waitFor(() => {
      expect(api.runCapabilityAction).toHaveBeenCalledWith(
        "gs-vfx-unity-authoring",
        expect.objectContaining({ actionId: "build-shuriken" }),
      );
    });
    expect(screen.getByTestId("capability-result-viewer")).toBeTruthy();
    expect(screen.getByText(/像素质检=PASS/)).toBeTruthy();
  });

  it("2. renders domain visual previews (VFX Filmstrip, Sprite Slicer, Economy/Flow Charts) cleanly", () => {
    const { rerender } = render(<CapabilityResultViewer result={SAMPLE_VFX_RUN} />);
    expect(screen.getByTestId("viewer-vfx-filmstrip")).toBeTruthy();

    rerender(
      <CapabilityResultViewer
        result={{
          ...SAMPLE_VFX_RUN,
          slug: "gs-art-image-slicing-and-2d-pipeline",
          actionId: "slice",
          viewerHint: "sprite_slicer",
          data: {
            width: 256,
            height: 128,
            count: 2,
            slices: [
              { id: "sprite_01", rect: { x: 10, y: 10, w: 60, h: 30 }, pivot: [0.5, 0], nineSlice: [4, 4, 4, 4] },
            ],
          },
        }}
      />,
    );
    expect(screen.getByTestId("viewer-sprite-slicer")).toBeTruthy();
    expect(screen.getByText("sprite_01")).toBeTruthy();

    rerender(
      <CapabilityResultViewer
        result={{
          ...SAMPLE_VFX_RUN,
          slug: "gs-design-systems-and-monetization",
          actionId: "sim-gacha",
          viewerHint: "economy_charts",
          data: {
            chartKind: "gacha",
            runs: 20000,
            meanPulls: 62.3,
            p50: 74,
            p90: 81,
            p99: 86,
            consolidatedRatePct: 1.605,
            histogram: [{ range: "71-80", count: 12000 }],
          },
        }}
      />,
    );
    expect(screen.getByTestId("viewer-economy-charts")).toBeTruthy();
    expect(screen.getByText(/62\.3/)).toBeTruthy();
  });

  it("3. CUI slash command palette filters commands and submits structured tool parameters", async () => {
    const user = userEvent.setup();
    const onInsertPrompt = vi.fn();
    const onRunResult = vi.fn();

    render(
      <CapabilityCuiPalette
        skills={V2_SKILLS}
        query="/vfx"
        projectId={UNITY_PROJECT.id}
        projectEngine="unity"
        onClose={() => {}}
        onInsertPrompt={onInsertPrompt}
        onRunResult={onRunResult}
      />,
    );

    expect(screen.getByTestId("cui-slash-palette")).toBeTruthy();
    await user.click(screen.getByTestId("cui-slash-item-gs-vfx-unity-authoring"));

    // Intake card opens with parameter fields
    expect(screen.getByTestId("cui-intake-card")).toBeTruthy();
    await user.click(screen.getByTestId("cui-intake-run-btn"));

    await waitFor(() => {
      expect(api.runCapabilityAction).toHaveBeenCalled();
      expect(onRunResult).toHaveBeenCalledWith(SAMPLE_VFX_RUN);
    });
  });
});
