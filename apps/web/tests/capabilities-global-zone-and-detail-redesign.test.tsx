import fs from "node:fs";
import path from "node:path";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CapabilityDoctorReport,
  Project,
  Skill,
  SkillDetailResponse,
  SkillReadinessReport,
} from "@gamestudio/protocol";
import { buildCapabilityToolInventory, computeSkillContentStats } from "../src/lib/capability-tools";
import { ProjectCapabilitiesView } from "../src/components/ProjectCapabilitiesView";
import { api } from "../src/lib/api";

const mockRefreshCatalog = vi.fn().mockResolvedValue(undefined);
const mockSetActiveTab = vi.fn();
const mockSetActiveCapabilityRun = vi.fn();
const mockOpenExecutionDrawer = vi.fn();

const DEMO_PROJECT: Project = {
  id: "proj-demo-1",
  slug: "neon-rogue",
  name: "霓虹肉鸽",
  description: "Web 肉鸽动作原型",
  engineType: "web",
  status: "active",
  priority: 75,
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
};

const STUDIO_EXECUTABLE_SKILL: Skill = {
  id: "cap-gs-vfx-unity-authoring",
  slug: "gs-vfx-unity-authoring",
  scope: "studio",
  projectId: null,
  name: "Unity 特效实操编排与 6 宫格盲审闭环",
  description: "生成 Unity 6 URP Shuriken Prefab 构建脚本与 6 宫格胶片质检。",
  version: 1,
  contentMd: [
    "# Unity 特效实操编排与 6 宫格盲审闭环",
    "",
    "## 核心流程",
    "1. 构建 5 层结构化特效配方，确保暗部衬烟与地面印记齐全。",
    "2. 通过内置 CLI 自动渲染 6 宫格连拍胶片并完成过曝率扫描。",
    "",
    "## 验收标准",
    "- 过曝像素比例必须小于 12%，边缘无裁切截断。",
  ].join("\n"),
  bundlePath: null,
  contentHash: "hash-vfx-1",
  requiredTools: [],
  requiredLocks: [],
  category: "art",
  preferredAgentId: null,
  checklist: ["五层特效结构完整", "通过 6 宫格过曝率质检"],
  expectedOutputs: ["BuildFireSlashVfxPrefab.cs", "filmstrip.png"],
  sourceKind: "builtin",
  sourcePath: null,
  tags: ["builtin", "v2", "art", "vfx"],
  engines: ["unity", "web"],
  taskTypes: ["art_audio", "coding"],
  genres: [],
  license: "MIT",
  upstream: "Unity-AI-ParticleSystem",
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
            label: "特效预设",
            type: "enum",
            required: true,
            defaultValue: "fire_slash",
            options: ["fire_slash", "arcane_nova"],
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
  toolScripts: [
    // Mirrors cliSpec action — unified inventory should deduplicate it!
    {
      name: "build-shuriken",
      command: "node scripts/capabilities/gs-cap.mjs run gs-vfx-unity-authoring:build-shuriken --json",
      description: "输出 Unity 6 URP Shuriken C# 构建器与 6 帧暗/亮底连拍胶片 PNG",
      scriptPath: "scripts/capabilities/gs-cap.mjs",
    },
  ],
  externalTools: [
    {
      id: "ffmpeg",
      name: "FFmpeg (录屏抽帧合成胶片)",
      kind: "cli",
      optional: true,
      binary: "ffmpeg",
      envVars: [],
      setupHint: "brew install ffmpeg",
      fallbackHint: "未安装时自动使用内置纯 Node 6 宫格渲染器",
    },
  ],
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
};

const STUDIO_GUIDANCE_ONLY_SKILL: Skill = {
  id: "cap-game-design-spec",
  slug: "game-design-spec",
  scope: "studio",
  projectId: null,
  name: "玩法与系统方案策划",
  description: "梳理核心玩法循环、系统边界与状态流转。",
  version: 1,
  contentMd: "# 玩法与系统方案策划\n\n## 工作流\n1. 对齐玩家体验目标。\n2. 明确状态流转和边界兜底。",
  bundlePath: null,
  contentHash: "hash-design-1",
  requiredTools: [],
  requiredLocks: [],
  category: "design",
  preferredAgentId: null,
  checklist: ["明确核心玩法循环"],
  expectedOutputs: ["docs/design/spec.md"],
  sourceKind: "builtin",
  sourcePath: null,
  tags: ["builtin", "design"],
  engines: ["web", "unity"],
  taskTypes: ["design"],
  genres: [],
  license: "GameStudio Built-in",
  upstream: "GameStudio Core",
  status: "active",
  toolScripts: [],
  externalTools: [],
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
};

const PROJECT_PRIVATE_SKILL: Skill = {
  id: "proj-neon-combat",
  slug: "neon-combat-rules",
  scope: "project",
  projectId: DEMO_PROJECT.id,
  name: "霓虹肉鸽战斗手感约定",
  description: "仅适用于霓虹肉鸽项目的专属连招与顿帧参数约定。",
  version: 1,
  contentMd: "# 霓虹肉鸽战斗手感约定\n\n## 专属参数\n- 轻击顿帧 45ms，重击顿帧 75ms。",
  bundlePath: null,
  contentHash: "hash-neon-1",
  requiredTools: ["unitycli"],
  requiredLocks: [],
  category: "engineering",
  preferredAgentId: null,
  checklist: ["核对轻重击顿帧配置"],
  expectedOutputs: ["src/core/combat-feel.ts"],
  sourceKind: "local_sync",
  sourcePath: ".agents/skills/neon-combat-rules/SKILL.md",
  tags: ["local-sync", "engineering"],
  engines: ["web"],
  taskTypes: ["coding"],
  genres: [],
  license: null,
  upstream: null,
  status: "active",
  toolScripts: [],
  externalTools: [],
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
};

const SAMPLE_READINESS: SkillReadinessReport[] = [
  {
    skillId: STUDIO_EXECUTABLE_SKILL.id,
    slug: STUDIO_EXECUTABLE_SKILL.slug,
    overallStatus: "fallback",
    summary: "0/1 项可选外部工具已就绪，其余自动降级",
    tools: [
      {
        id: "ffmpeg",
        name: "FFmpeg (录屏抽帧合成胶片)",
        kind: "cli",
        optional: true,
        available: false,
        detectedVia: null,
        setupHint: "brew install ffmpeg",
        fallbackHint: "未安装时自动使用内置纯 Node 6 宫格渲染器",
      },
    ],
  },
  {
    skillId: STUDIO_GUIDANCE_ONLY_SKILL.id,
    slug: STUDIO_GUIDANCE_ONLY_SKILL.slug,
    overallStatus: "ready",
    summary: "零外部依赖，开箱立即可用",
    tools: [],
  },
];

const SAMPLE_DETAIL: SkillDetailResponse = {
  skill: STUDIO_EXECUTABLE_SKILL,
  readiness: SAMPLE_READINESS[0],
  references: [
    {
      path: "references/urp-vfx-recipes.md",
      title: "Unity 6 URP VFX 编排与反过曝配方手册（L2 参考）",
      contentMd: "# Unity 6 URP VFX 编排与反过曝配方手册\n\n## 五层结构\n1. **01_CoreBurst**：极短高能核心。",
      charCount: 168,
    },
  ],
};

vi.mock("../src/lib/store", () => ({
  useOptionalStudio: () => null,
  useStudio: () => ({
    skills: [STUDIO_EXECUTABLE_SKILL, STUDIO_GUIDANCE_ONLY_SKILL, PROJECT_PRIVATE_SKILL],
    projects: [DEMO_PROJECT],
    selectedProjectId: DEMO_PROJECT.id,
    can: () => true,
    refreshCatalog: mockRefreshCatalog,
    setActiveTab: mockSetActiveTab,
    setActiveCapabilityRun: mockSetActiveCapabilityRun,
    openExecutionDrawer: mockOpenExecutionDrawer,
  }),
}));

describe("Capability Tool Inventory Helper & Complete Detail + Scope Separation Redesign", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(api, "listSkillsReadiness").mockResolvedValue({ items: SAMPLE_READINESS });
    vi.spyOn(api, "getCapabilityDoctor").mockResolvedValue({
      checkedAt: 1_700_000_000_000,
      hostTools: [
        { id: "node", name: "Node.js", tier: "L0", available: true, version: "v24.0.0", resolvedPath: "/usr/local/bin/node", installHint: "" },
      ],
      packs: [],
    } satisfies CapabilityDoctorReport);
    vi.spyOn(api, "getSkillDetail").mockImplementation(async (id: string) => {
      if (id === STUDIO_EXECUTABLE_SKILL.id) return SAMPLE_DETAIL;
      return {
        skill: STUDIO_GUIDANCE_ONLY_SKILL,
        readiness: SAMPLE_READINESS[1],
        references: [],
      };
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. buildCapabilityToolInventory deduplicates overlapping cliSpec/toolScripts, explains legacy requiredTools, and detects pure-guidance skills", () => {
    // Executable + optional external tool (deduplicating mirror toolScript)
    const vfxInv = buildCapabilityToolInventory(STUDIO_EXECUTABLE_SKILL, SAMPLE_READINESS[0]);
    expect(vfxInv.mode).toBe("executable");
    expect(vfxInv.executableCount).toBe(1);
    expect(vfxInv.scriptCount).toBe(0);
    expect(vfxInv.externalCount).toBe(1);
    expect(vfxInv.items.map((t) => t.id)).toEqual(["cli:build-shuriken", "ext:ffmpeg"]);
    expect(vfxInv.items[0].purpose).toContain("Shuriken");
    expect(vfxInv.items[1].statusLabel).toContain("降级");

    // Pure methodology skill
    const designInv = buildCapabilityToolInventory(STUDIO_GUIDANCE_ONLY_SKILL, SAMPLE_READINESS[1]);
    expect(designInv.mode).toBe("guidance_only");
    expect(designInv.totalCount).toBe(0);
    expect(designInv.summary).toContain("纯规范");

    // Legacy declared requiredTools gets human-readable explanation
    const projInv = buildCapabilityToolInventory(PROJECT_PRIVATE_SKILL, null);
    expect(projInv.mode).toBe("external_assisted");
    expect(projInv.declaredCount).toBe(1);
    expect(projInv.items[0].name).toContain("unitycli");
    expect(projInv.items[0].purpose.length).toBeGreaterThan(8);

    // Content stats
    const stats = computeSkillContentStats(STUDIO_EXECUTABLE_SKILL.contentMd, SAMPLE_DETAIL.references);
    expect(stats.sectionCount).toBeGreaterThanOrEqual(2);
    expect(stats.referenceCount).toBe(1);
    expect(stats.totalCharCount).toBeGreaterThan(stats.charCount);
  });

  it("2. renders unified tool inventory, honest pure-guidance indicator, and expandable L2 reference manuals in detail pane", async () => {
    const user = userEvent.setup();
    render(<ProjectCapabilitiesView viewMode="studio" />);

    // Global studio view must show ONLY studio skills (never project-private skills)
    expect(screen.getByTestId("capability-card-gs-vfx-unity-authoring")).toBeInTheDocument();
    expect(screen.getByTestId("capability-card-game-design-spec")).toBeInTheDocument();
    expect(screen.queryByTestId("capability-card-neon-combat-rules")).toBeNull();

    // Select executable VFX capability and verify unified tool inventory + L2 reference full content
    await user.click(screen.getByTestId("capability-card-gs-vfx-unity-authoring"));
    const inv = await screen.findByTestId("capability-tools-inventory");
    const cliToolCard = within(inv).getByTestId("capability-tool-item-cli:build-shuriken");
    expect(within(cliToolCard).getByText("生成 Shuriken Prefab 构建脚本与 6 宫格胶片")).toBeInTheDocument();
    expect(within(cliToolCard).getByText(/开箱就绪/)).toBeInTheDocument();
    expect(within(inv).getByText(/FFmpeg/)).toBeInTheDocument();
    expect(within(inv).getByText(/未安装时自动使用内置纯 Node 6 宫格渲染器/)).toBeInTheDocument();

    // L2 reference manual fetched and rendered
    const refsSection = await screen.findByTestId("capability-l2-references");
    expect(within(refsSection).getByText(/Unity 6 URP VFX 编排与反过曝配方手册/)).toBeInTheDocument();
    await user.click(within(refsSection).getByTestId("l2-ref-toggle-0"));
    expect(within(refsSection).getByText(/01_CoreBurst/)).toBeInTheDocument();

    // Select pure-guidance capability -> explicitly clarifies zero external/script tools
    await user.click(screen.getByTestId("capability-card-game-design-spec"));
    const designInv = await screen.findByTestId("capability-tools-inventory");
    expect(within(designInv).getByText("当前能力无绑定外部或脚本工具")).toBeInTheDocument();
  });

  it("3. viewMode='project' isolates project-specific capabilities by default and provides one-click jump to global studio capabilities", async () => {
    const user = userEvent.setup();
    render(
      <ProjectCapabilitiesView
        projectId={DEMO_PROJECT.id}
        projectName={DEMO_PROJECT.name}
        viewMode="project"
      />,
    );

    // By default in project mode, ONLY project-private skill is shown (not studio skills)
    expect(screen.getByTestId("capability-card-neon-combat-rules")).toBeInTheDocument();
    expect(screen.queryByTestId("capability-card-gs-vfx-unity-authoring")).toBeNull();

    // Shows clear CTA to jump to global 通用能力库 inside header ⋯ menu
    await user.click(screen.getByTestId("capabilities-header-more"));
    const jumpBtn = await screen.findByTestId("jump-to-global-capabilities-btn");
    await user.click(jumpBtn);
    expect(mockSetActiveTab).toHaveBeenCalledWith("capabilities", {
      navigationMode: "drill",
    });
  });

  it("4. enforces strict --gs-* token hygiene (zero hardcoded hex colors) in new capability-tools module", () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, "../src/lib/capability-tools.ts"),
      "utf8",
    );
    expect(/#[0-9a-fA-F]{3,8}\b/.test(src)).toBe(false);
  });
});
