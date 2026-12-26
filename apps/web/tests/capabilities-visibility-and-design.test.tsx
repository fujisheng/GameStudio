import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, Skill } from "@gamestudio/protocol";
import { ProjectCapabilitiesView } from "../src/components/ProjectCapabilitiesView";
import { api } from "../src/lib/api";

const mockRefreshCatalog = vi.fn().mockResolvedValue(undefined);

const PROJECT_GS: Project = {
  id: "proj-gs",
  slug: "gamestudio",
  name: "GameStudio",
  description: "Self-hosted AI workbench",
  engineType: "web",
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

function makeSkill(partial: Partial<Skill> & Pick<Skill, "id" | "slug" | "name">): Skill {
  return {
    scope: "studio",
    projectId: null,
    description: "",
    version: 1,
    contentMd: `# ${partial.name}`,
    bundlePath: null,
    contentHash: `hash-${partial.id}`,
    requiredTools: [],
    requiredLocks: [],
    category: "general",
    preferredAgentId: null,
    checklist: [],
    expectedOutputs: [],
    sourceKind: "builtin",
    sourcePath: null,
    tags: [],
    engines: ["web", "unity", "godot", "custom"],
    taskTypes: [],
    genres: [],
    license: "Apache-2.0",
    upstream: null,
    status: "active",
    toolScripts: [],
    externalTools: [],
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    ...partial,
  };
}

const FULL_SKILLS: Skill[] = [
  // Project-scoped skill in another project (must be hidden in proj-gs)
  makeSkill({
    id: "proj-other-skill",
    slug: "other-project-only",
    scope: "project",
    projectId: "proj-other",
    name: "其他项目私有技能",
    category: "engineering",
    sourceKind: "local_sync",
  }),
  // Project-scoped skill in GameStudio (must be visible in proj-gs)
  makeSkill({
    id: "proj-gs-ui",
    slug: "gamestudio-ui-design",
    scope: "project",
    projectId: "proj-gs",
    name: "GameStudio UI 设计规范",
    description: "极简三栏桌面流与双主题规范",
    category: "art",
    sourceKind: "local_sync",
    tags: ["ui", "design-system"],
  }),
  // Art P0 packs
  makeSkill({
    id: "cap-gs-web-game-ui-and-anti-slop",
    slug: "gs-web-game-ui-and-anti-slop",
    name: "Web 游戏 UI 规范与反廉价感校验",
    description: "事件驱动 HUD 与 Anti-AI-Slop 七项红线",
    category: "art",
    engines: ["web"],
    taskTypes: ["frontend_ui", "art_audio"],
    tags: ["builtin", "p0", "ui", "hud"],
  }),
  makeSkill({
    id: "cap-gs-web-asset-pipeline-starter",
    slug: "gs-web-asset-pipeline-starter",
    name: "Web 游戏资产起步管线（场景/角色/绑定/3D/VFX/音频）",
    description: "覆盖场景、角色、3D GLB、纯 Shader VFX 与 Web Audio 音效",
    category: "art",
    engines: ["web"],
    taskTypes: ["art_audio", "coding"],
    tags: ["builtin", "p0", "vfx", "audio", "3d"],
  }),
  // Game design packs (legacy + 3 P0)
  makeSkill({
    id: "cap-game-design-spec",
    slug: "game-design-spec",
    name: "玩法与系统方案策划",
    description: "梳理核心玩法循环与系统边界",
    category: "design",
    taskTypes: ["design"],
    tags: ["builtin", "design"],
  }),
  makeSkill({
    id: "cap-gs-game-brief-and-gdd",
    slug: "gs-game-brief-and-gdd",
    name: "游戏策划简报与活文档规范",
    description: "3 题内立项拷问、1 页紧凑 GDD 简报与三态需求标注",
    category: "design",
    taskTypes: ["design"],
    tags: ["builtin", "p0", "design", "gdd"],
  }),
  makeSkill({
    id: "cap-gs-gameplay-systems-and-balance",
    slug: "gs-gameplay-systems-and-balance",
    name: "玩法系统设计与无头数值平衡",
    description: "9 大游戏品类正宗性锚点、3C 手感量化与无头平衡仿真",
    category: "design",
    taskTypes: ["design", "coding"],
    tags: ["builtin", "p0", "design", "gameplay", "balance"],
  }),
  makeSkill({
    id: "cap-gs-product-research-and-ref-contract",
    slug: "gs-product-research-and-ref-contract",
    name: "产品竞品调研与参考转设计合约",
    description: "证据驱动竞品调研、参考转 DESIGN.md 设计合约与决策室",
    category: "design",
    taskTypes: ["design", "docs_ops"],
    tags: ["builtin", "p0", "research", "design-contract"],
  }),
  // QA pack
  makeSkill({
    id: "cap-gs-game-qa-blind-review-and-gate",
    slug: "gs-game-qa-blind-review-and-gate",
    name: "游戏可玩性独立盲审与工程门禁",
    description: "作者不自评独立盲审与 window.__gsGame 无头试玩契约",
    category: "qa",
    taskTypes: ["qa_verify"],
    tags: ["builtin", "p0", "qa", "blind-review"],
  }),
];

vi.mock("../src/lib/store", () => ({
  useOptionalStudio: () => null,
  useStudio: () => ({
    skills: FULL_SKILLS,
    projects: [PROJECT_GS],
    selectedProjectId: PROJECT_GS.id,
    can: () => true,
    refreshCatalog: mockRefreshCatalog,
  }),
}));

describe("ProjectCapabilitiesView game design visibility, category counts, ordering, and search", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(api, "listSkillsReadiness").mockResolvedValue({ items: [] });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. prominently displays 游戏设计 category with live count badge and orders game design packs first", async () => {
    const user = userEvent.setup();
    render(
      <ProjectCapabilitiesView
        projectId={PROJECT_GS.id}
        projectName={PROJECT_GS.name}
      />,
    );

    // Open filter popover to inspect category pill ("游戏设计") and count = 4
    await user.click(screen.getByTestId("capabilities-filter-trigger"));
    const designPill = await screen.findByTestId("cap-category-filter-design");
    expect(within(designPill).getByText(/游戏设计/)).toBeTruthy();
    expect(within(designPill).getByText(/4/)).toBeTruthy();

    // All 3 P0 game design packs + project-scoped skill visible; other project's private skill hidden
    expect(screen.getByTestId("capability-card-gs-game-brief-and-gdd")).toBeTruthy();
    expect(
      screen.getByTestId("capability-card-gs-gameplay-systems-and-balance"),
    ).toBeTruthy();
    expect(
      screen.getByTestId("capability-card-gs-product-research-and-ref-contract"),
    ).toBeTruthy();
    expect(screen.getByTestId("capability-card-gamestudio-ui-design")).toBeTruthy();
    expect(screen.queryByTestId("capability-card-other-project-only")).toBeNull();

    // Game design packs appear at the top of the list (first rendered card is a design capability)
    const allCards = screen.getAllByTestId(/^capability-card-/);
    expect(allCards[0].getAttribute("data-testid")).toMatch(
      /^capability-card-(gs-game-brief-and-gdd|gs-gameplay-systems-and-balance|gs-product-research-and-ref-contract|game-design-spec)$/,
    );
  });

  it("2. supports searching by Chinese category name ('游戏设计') and tags ('vfx' / 'p0')", async () => {
    const user = userEvent.setup();
    render(
      <ProjectCapabilitiesView
        projectId={PROJECT_GS.id}
        projectName={PROJECT_GS.name}
      />,
    );

    const searchInput = screen.getByTestId("capabilities-search-input");

    await user.type(searchInput, "游戏设计");
    expect(screen.getByTestId("capability-card-gs-game-brief-and-gdd")).toBeTruthy();
    expect(
      screen.getByTestId("capability-card-gs-gameplay-systems-and-balance"),
    ).toBeTruthy();
    expect(
      screen.queryByTestId("capability-card-gs-web-game-ui-and-anti-slop"),
    ).toBeNull();

    await user.clear(searchInput);
    await user.type(searchInput, "p0");
    expect(screen.getByTestId("capability-card-gs-game-brief-and-gdd")).toBeTruthy();
    expect(
      screen.getByTestId("capability-card-gs-web-asset-pipeline-starter"),
    ).toBeTruthy();
    expect(screen.queryByTestId("capability-card-gamestudio-ui-design")).toBeNull();
  });

  it("3. filters accurately when clicking the 游戏设计 category pill and displays detail content", async () => {
    const user = userEvent.setup();
    render(
      <ProjectCapabilitiesView
        projectId={PROJECT_GS.id}
        projectName={PROJECT_GS.name}
      />,
    );

    await user.click(screen.getByTestId("capabilities-filter-trigger"));
    await user.click(await screen.findByTestId("cap-category-filter-design"));
    const cards = screen.getAllByTestId(/^capability-card-/);
    expect(cards.length).toBe(4);
    expect(screen.getByTestId("capability-card-gs-game-brief-and-gdd")).toBeTruthy();
    expect(
      screen.getByTestId("capability-card-gs-gameplay-systems-and-balance"),
    ).toBeTruthy();
    expect(
      screen.getByTestId("capability-card-gs-product-research-and-ref-contract"),
    ).toBeTruthy();
    expect(screen.getByTestId("capability-card-game-design-spec")).toBeTruthy();

    await user.click(screen.getByTestId("capability-card-gs-gameplay-systems-and-balance"));
    const detail = screen.getByTestId("capability-detail-pane");
    expect(
      within(detail).getByRole("heading", {
        level: 2,
        name: "玩法系统设计与无头数值平衡",
      }),
    ).toBeTruthy();
  });
});
