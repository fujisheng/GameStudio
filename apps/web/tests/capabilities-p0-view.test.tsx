import fs from "node:fs";
import path from "node:path";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, Skill, SkillReadinessReport } from "@gamestudio/protocol";
import { ProjectCapabilitiesView } from "../src/components/ProjectCapabilitiesView";
import { api } from "../src/lib/api";

const mockRefreshCatalog = vi.fn().mockResolvedValue(undefined);

const SAMPLE_PROJECT: Project = {
  id: "proj-web-1",
  slug: "demo-web-game",
  name: "星尘塔防 Web",
  description: "Web 塔防原型",
  engineType: "web",
  status: "active",
  priority: 70,
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
};

const SAMPLE_SKILLS: Skill[] = [
  {
    id: "cap-gs-web-asset-pipeline-starter",
    slug: "gs-web-asset-pipeline-starter",
    scope: "studio",
    projectId: null,
    name: "Web 游戏资产起步管线",
    description: "覆盖场景、角色精灵、绑定、3D 模型与 Web Audio 音效起步能力包。",
    version: 1,
    contentMd: "# Web 游戏资产起步管线\n\n遵循 Tier 0-3 采购铁律。",
    bundlePath: null,
    contentHash: "hash-asset",
    requiredTools: [],
    requiredLocks: [],
    category: "art",
    preferredAgentId: null,
    checklist: ["遵守 Tier 0-3 采购铁律", "维护 ASSET_MANIFEST.md"],
    expectedOutputs: ["docs/art/ASSET_MANIFEST.md"],
    sourceKind: "builtin",
    sourcePath: null,
    tags: ["builtin", "p0", "web"],
    engines: ["web"],
    taskTypes: ["art_audio", "coding", "frontend_ui"],
    genres: [],
    license: "Apache-2.0 / MIT",
    upstream: "awesome-gamedev-agent-skills, nexu-io/opengame",
    status: "active",
    toolScripts: [
      {
        name: "check-asset-manifest",
        command: "node scripts/capabilities/check-asset-manifest.mjs docs/art/ASSET_MANIFEST.md --probe-tools --json",
        description: "校验资产溯源台账并探测外部工具",
      },
    ],
    externalTools: [
      {
        id: "ashfox",
        name: "ashfox Assets-as-Code 编译器（可选）",
        kind: "cli",
        optional: true,
        binary: "ashfox",
        envVars: [],
        setupHint: "安装 sigee-hub/ashfox CLI",
        fallbackHint: "未安装时自动走 Tier 0 程序化降级",
      },
    ],
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
  },
  {
    id: "cap-unity-compile-verify",
    slug: "unity-compile-verify",
    scope: "studio",
    projectId: null,
    name: "Unity 编译与引擎刷新验证",
    description: "通过 Unity 编辑器桥接刷新资源与检查编译。",
    version: 1,
    contentMd: "# Unity 编译验证",
    bundlePath: null,
    contentHash: "hash-unity",
    requiredTools: ["unitycli"],
    requiredLocks: ["unity-editor"],
    category: "engineering",
    preferredAgentId: null,
    checklist: ["脚本编译通过"],
    expectedOutputs: ["编译报告"],
    sourceKind: "builtin",
    sourcePath: null,
    tags: ["builtin", "unity"],
    engines: ["unity"],
    taskTypes: ["coding", "qa_verify"],
    genres: [],
    license: "GameStudio Built-in",
    upstream: "GameStudio Core",
    status: "active",
    toolScripts: [],
    externalTools: [],
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
  },
];

const SAMPLE_READINESS: SkillReadinessReport[] = [
  {
    skillId: "cap-gs-web-asset-pipeline-starter",
    slug: "gs-web-asset-pipeline-starter",
    overallStatus: "fallback",
    summary: "0/1 项可选外部工具已就绪，其余自动走 Tier 0/内置方案平滑降级（开箱可用）",
    tools: [
      {
        id: "ashfox",
        name: "ashfox Assets-as-Code 编译器（可选）",
        kind: "cli",
        optional: true,
        available: false,
        detectedVia: null,
        setupHint: "安装 sigee-hub/ashfox CLI",
        fallbackHint: "未安装时自动走 Tier 0 程序化降级",
      },
    ],
  },
  {
    skillId: "cap-unity-compile-verify",
    slug: "unity-compile-verify",
    overallStatus: "ready",
    summary: "零外部依赖，开箱立即可用",
    tools: [],
  },
];

vi.mock("../src/lib/store", () => ({
  useOptionalStudio: () => null,
  useStudio: () => ({
    skills: SAMPLE_SKILLS,
    projects: [SAMPLE_PROJECT],
    selectedProjectId: SAMPLE_PROJECT.id,
    can: () => true,
    refreshCatalog: mockRefreshCatalog,
  }),
}));

describe("ProjectCapabilitiesView P0 metadata, readiness fallback, and status toggle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(api, "listSkillsReadiness").mockResolvedValue({
      items: SAMPLE_READINESS,
    });
    vi.spyOn(api, "setSkillStatus").mockResolvedValue({
      skill: { ...SAMPLE_SKILLS[0], status: "deprecated" },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. renders engine, taskType, license/upstream, status badge, toolScripts, and graceful fallback guidance", async () => {
    render(
      <ProjectCapabilitiesView
        projectId={SAMPLE_PROJECT.id}
        projectName={SAMPLE_PROJECT.name}
      />,
    );

    const card = screen.getByTestId("capability-card-gs-web-asset-pipeline-starter");
    expect(within(card).getByText("Web")).toBeTruthy();
    expect(within(card).getByText("已启用")).toBeTruthy();

    const detail = screen.getByTestId("capability-detail-pane");
    expect(within(detail).getByText("Apache-2.0 / MIT")).toBeTruthy();
    expect(within(detail).getByText(/awesome-gamedev-agent-skills/)).toBeTruthy();
    expect(within(detail).getByText("check-asset-manifest")).toBeTruthy();

    await waitFor(() => {
      expect(within(detail).getByText("平滑降级可用")).toBeTruthy();
    });
    expect(within(detail).getByText(/未安装时自动走 Tier 0 程序化降级/)).toBeTruthy();
  });

  it("2. supports engine filtering and toggling capability active/deprecated status", async () => {
    const user = userEvent.setup();
    render(
      <ProjectCapabilitiesView
        projectId={SAMPLE_PROJECT.id}
        projectName={SAMPLE_PROJECT.name}
      />,
    );

    // Filter to Web engine -> Unity pack hidden
    await user.click(screen.getByTestId("capabilities-filter-trigger"));
    await user.click(screen.getByTestId("cap-engine-filter-web"));
    expect(
      screen.getByTestId("capability-card-gs-web-asset-pipeline-starter"),
    ).toBeTruthy();
    expect(
      screen.queryByTestId("capability-card-unity-compile-verify"),
    ).toBeNull();

    // Toggle active -> deprecated via API inside detail ⋯ menu
    await user.click(screen.getByTestId("capability-detail-more"));
    const toggleBtn = await screen.findByTestId("toggle-skill-status-button");
    await user.click(toggleBtn);
    await waitFor(() => {
      expect(api.setSkillStatus).toHaveBeenCalledWith(
        "cap-gs-web-asset-pipeline-starter",
        "deprecated",
      );
    });
    expect(mockRefreshCatalog).toHaveBeenCalled();
  });

  it("3. strictly reuses --gs-* tokens with zero hardcoded hex colors in ProjectCapabilitiesView", () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, "../src/components/ProjectCapabilitiesView.tsx"),
      "utf8",
    );
    expect(/#[0-9a-fA-F]{3,8}\b/.test(src)).toBe(false);
  });
});
