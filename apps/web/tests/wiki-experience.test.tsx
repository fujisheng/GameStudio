import fs from "node:fs";
import path from "node:path";
import { createContext, useContext, useState, type ReactNode } from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectKnowledgeItem } from "../src/lib/api";
import {
  buildActiveWikiFilterChips,
  countActiveWikiFilters,
  DEFAULT_WIKI_FILTERS,
  filterAndSortPurifiedDocs,
  filterAndSortWikiItems,
  hasActiveWikiFilters,
  isHistoricalWikiDoc,
  normalizeWikiFilterState,
  partitionWikiItems,
  pickPreferredWikiDoc,
  readPersistedDocsBucketFilter,
  readPersistedWikiFilters,
  resolvePurifiedDocBucket,
  resolveWikiDocStatus,
  resolveWikiSourceGroup,
  stripMarkdownFrontmatter,
  writePersistedDocsBucketFilter,
  writePersistedWikiFilters,
} from "../src/lib/wiki-filters";
import { ProjectKnowledgeBaseView } from "../src/components/ProjectKnowledgeBaseView";
import { DocsCol2Panel } from "../src/components/v3/shell/col2/DocsCol2Panel";
import { resetDocsCol2StoreForTest } from "../src/lib/v3/docs-col2-store";
import { api } from "../src/lib/api";

const mockSetSelectedKnowledgePath = vi.fn();
const mockSetProjectKnowledgeCount = vi.fn();
const mockOpenExecutionDrawer = vi.fn();

interface MockStudioState {
  selectedKnowledgePath: string | null;
  setSelectedKnowledgePath: (next: string | null) => void;
  setProjectKnowledgeCount: (projectId: string, count: number) => void;
  openExecutionDrawer: typeof mockOpenExecutionDrawer;
  activeTab?: string;
  projectViewMode?: string;
  dispatchVersionByProject: Record<string, number>;
}

const MockStudioContext = createContext<MockStudioState | null>(null);

function ReactiveStudioHarness({
  children,
  initialSelectedPath = null,
  dispatchVersionByProject = {},
}: {
  children: ReactNode;
  initialSelectedPath?: string | null;
  dispatchVersionByProject?: Record<string, number>;
}) {
  const [selectedKnowledgePath, setSelectedKnowledgePathState] = useState<
    string | null
  >(initialSelectedPath);

  const setSelectedKnowledgePath = (next: string | null) => {
    mockSetSelectedKnowledgePath(next);
    setSelectedKnowledgePathState(next);
  };

  return (
    <MockStudioContext.Provider
      value={{
        selectedKnowledgePath,
        setSelectedKnowledgePath,
        setProjectKnowledgeCount: mockSetProjectKnowledgeCount,
        openExecutionDrawer: mockOpenExecutionDrawer,
        activeTab: "chat",
        projectViewMode: "knowledge",
        dispatchVersionByProject,
      }}
    >
      {children}
    </MockStudioContext.Provider>
  );
}

vi.mock("../src/lib/store", () => ({
  useStudio: () => {
    const ctx = useContext(MockStudioContext);
    if (ctx) {
      return ctx;
    }
    return {
      selectedKnowledgePath: null,
      setSelectedKnowledgePath: mockSetSelectedKnowledgePath,
      setProjectKnowledgeCount: mockSetProjectKnowledgeCount,
      openExecutionDrawer: mockOpenExecutionDrawer,
      activeTab: "chat",
      projectViewMode: "knowledge",
      dispatchVersionByProject: {},
    };
  },
  useOptionalStudio: () => {
    const ctx = useContext(MockStudioContext);
    if (ctx) {
      return ctx;
    }
    return {
      selectedKnowledgePath: null,
      setSelectedKnowledgePath: mockSetSelectedKnowledgePath,
      setProjectKnowledgeCount: mockSetProjectKnowledgeCount,
      openExecutionDrawer: mockOpenExecutionDrawer,
      activeTab: "chat",
      projectViewMode: "knowledge",
      dispatchVersionByProject: {},
    };
  },
}));

const WEB_ROOT = path.resolve(__dirname, "..");

const SAMPLE_ITEMS: ProjectKnowledgeItem[] = [
  {
    path: "docs/superpowers/specs/2026-12-05-gamestudio-design.md",
    name: "2026-12-05-gamestudio-design.md",
    title: "Phase 1 旧版架构规划",
    category: "design",
    kind: "markdown",
    docStatus: "superseded",
    sourceGroup: "superpowers",
    docVersion: "1.0",
    supersededBy: "docs/design/gamestudio-product-plan.md",
    sizeBytes: 2400,
    updatedAt: 1_700_000_500_000,
    excerpt: "历史阶段规划，已被 v2 产品方案替代",
  },
  {
    path: "docs/superpowers/plans/unmarked-legacy.md",
    name: "unmarked-legacy.md",
    title: "未标状态的历史计划",
    category: "tech",
    kind: "markdown",
    sizeBytes: 1200,
    updatedAt: 1_700_000_400_000,
    excerpt: "superpowers 历史计划",
  },
  {
    path: "docs/design/gamestudio-product-plan.md",
    name: "gamestudio-product-plan.md",
    title: "GameStudio 产品方案 v2",
    category: "design",
    kind: "markdown",
    docStatus: "canonical",
    sourceGroup: "docs",
    docVersion: "2.0",
    sizeBytes: 5120,
    updatedAt: 1_700_000_900_000,
    excerpt: "现行唯一产品规划与核心里程碑",
    producedByRole: "策划",
    producedByJobId: "job-design-1",
  },
  {
    path: "docs/_ledger/CONSTRAINTS.md",
    name: "CONSTRAINTS.md",
    title: "不可压缩硬约束账本",
    category: "general",
    kind: "markdown",
    docStatus: "canonical",
    sourceGroup: "ledger",
    isLedger: true,
    sizeBytes: 1800,
    updatedAt: 1_700_000_950_000,
    excerpt: "极简三栏与外置盘约束",
  },
  {
    path: "docs/tech/draft-sync.md",
    name: "draft-sync.md",
    title: "实时同步技术草案",
    category: "tech",
    kind: "markdown",
    docStatus: "draft",
    sourceGroup: "docs",
    sizeBytes: 2100,
    updatedAt: 1_700_000_800_000,
    excerpt: "草稿讨论稿",
  },
  {
    path: "docs/art/hero-preview.png",
    name: "hero-preview.png",
    title: "hero-preview.png",
    category: "art",
    kind: "image",
    docStatus: "canonical",
    sourceGroup: "docs",
    rawUrl: "/api/projects/p1/knowledge/raw?path=docs/art/hero-preview.png",
    sizeBytes: 42000,
    updatedAt: 1_700_000_700_000,
    excerpt: "docs/art/hero-preview.png",
  },
  {
    path: "AGENTS.md",
    name: "AGENTS.md",
    title: "项目开发指南",
    category: "general",
    kind: "markdown",
    docStatus: "canonical",
    sourceGroup: "root",
    docVersion: "2.0",
    sizeBytes: 3100,
    updatedAt: 1_700_000_850_000,
    excerpt: "工作区与 TDD 规则",
  },
];

describe("1. Wiki Filter, Isolation & Frontmatter Pure Logic", () => {
  it("classifies sourceGroup and isolates docs/superpowers/* from canonical docs even without explicit docStatus", () => {
    expect(resolveWikiSourceGroup(SAMPLE_ITEMS[3]!)).toBe("ledger");
    expect(resolveWikiSourceGroup(SAMPLE_ITEMS[0]!)).toBe("superpowers");
    expect(resolveWikiSourceGroup(SAMPLE_ITEMS[2]!)).toBe("docs");
    expect(resolveWikiSourceGroup(SAMPLE_ITEMS[6]!)).toBe("root");

    // 未标状态的 docs/superpowers/* 文档仍须视为 superseded / historical
    expect(resolveWikiDocStatus(SAMPLE_ITEMS[1]!)).toBe("superseded");
    expect(isHistoricalWikiDoc(SAMPLE_ITEMS[1]!)).toBe(true);
    expect(isHistoricalWikiDoc(SAMPLE_ITEMS[0]!)).toBe(true);
    expect(isHistoricalWikiDoc(SAMPLE_ITEMS[2]!)).toBe(false);
  });

  it("prioritizes canonical docs in default recommended view, partitions active vs historical, and picks canonical markdown first", () => {
    const sorted = filterAndSortWikiItems(SAMPLE_ITEMS, DEFAULT_WIKI_FILTERS);
    expect(resolveWikiDocStatus(sorted[0]!)).toBe("canonical");

    const { active, historical } = partitionWikiItems(sorted);
    expect(active.every((i) => !isHistoricalWikiDoc(i))).toBe(true);
    expect(historical.every((i) => isHistoricalWikiDoc(i))).toBe(true);
    expect(historical.map((i) => i.path)).toContain(
      "docs/superpowers/specs/2026-12-05-gamestudio-design.md",
    );
    expect(historical.map((i) => i.path)).toContain(
      "docs/superpowers/plans/unmarked-legacy.md",
    );

    const preferred = pickPreferredWikiDoc(sorted);
    expect(preferred?.path).not.toContain("superpowers");
    expect(resolveWikiDocStatus(preferred!)).toBe("canonical");
    expect(preferred?.kind).toBe("markdown");
  });

  it("composes category, status, source, kind, keyword query, and sort filters accurately", () => {
    const combined = filterAndSortWikiItems(SAMPLE_ITEMS, {
      ...DEFAULT_WIKI_FILTERS,
      category: "design",
      status: "canonical",
      source: "docs",
      kind: "markdown",
      query: "产品",
    });
    expect(combined.map((i) => i.path)).toEqual([
      "docs/design/gamestudio-product-plan.md",
    ]);

    const byTitle = filterAndSortWikiItems(SAMPLE_ITEMS, {
      ...DEFAULT_WIKI_FILTERS,
      status: "canonical",
      sortBy: "path_asc",
    });
    expect(byTitle[0]?.path).toBe("AGENTS.md");

    const onlyHistorical = filterAndSortWikiItems(SAMPLE_ITEMS, {
      ...DEFAULT_WIKI_FILTERS,
      status: "historical",
    });
    expect(onlyHistorical).toHaveLength(2);

    expect(hasActiveWikiFilters(DEFAULT_WIKI_FILTERS)).toBe(false);
    expect(countActiveWikiFilters(DEFAULT_WIKI_FILTERS)).toBe(0);
    expect(
      countActiveWikiFilters({
        ...DEFAULT_WIKI_FILTERS,
        category: "design",
        status: "canonical",
        source: "docs",
        query: "v2",
      }),
    ).toBe(4);
  });

  it("strips leading YAML frontmatter cleanly while preserving markdown horizontal rules", () => {
    const withFm = "---\nstatus: canonical\nversion: 2.0\n---\n\n# 标题\n\n---\n\n正文";
    expect(stripMarkdownFrontmatter(withFm)).toBe("# 标题\n\n---\n\n正文");

    const withoutFm = "# 标题\n\n---\n\n正文";
    expect(stripMarkdownFrontmatter(withoutFm)).toBe(withoutFm);
  });

  it("normalizes corrupted persistence inputs, round-trips per-project filters with URL sync, and builds active filter chips", () => {
    window.localStorage.clear();
    window.history.replaceState(null, "", "/");

    expect(
      normalizeWikiFilterState({
        category: "invalid-cat",
        status: "bogus",
        kind: 123,
        source: null,
        sortBy: "unknown",
        query: "ok",
      }),
    ).toEqual({
      ...DEFAULT_WIKI_FILTERS,
      query: "ok",
    });

    const saved = {
      category: "tech" as const,
      docType: "all" as const,
      status: "draft" as const,
      source: "docs" as const,
      kind: "markdown" as const,
      sortBy: "title_asc" as const,
      query: "同步",
    };
    writePersistedWikiFilters("proj-alpha", saved);
    expect(readPersistedWikiFilters("proj-alpha")).toEqual(saved);
    expect(readPersistedWikiFilters("proj-beta")).toEqual(DEFAULT_WIKI_FILTERS);

    // 显式深链 URL 参数同样支持读取恢复
    window.history.replaceState(
      null,
      "",
      "/?wiki_project=proj-gamma&wiki_cat=art&wiki_sort=updated_desc",
    );
    expect(readPersistedWikiFilters("proj-gamma")).toEqual({
      ...DEFAULT_WIKI_FILTERS,
      category: "art",
      sortBy: "updated_desc",
    });
    window.history.replaceState(null, "", "/");

    const chips = buildActiveWikiFilterChips(saved);
    expect(chips.map((c) => c.id)).toEqual([
      "category",
      "status",
      "source",
      "kind",
      "sortBy",
      "query",
    ]);

    writePersistedWikiFilters("proj-alpha", DEFAULT_WIKI_FILTERS);
    expect(readPersistedWikiFilters("proj-alpha")).toEqual(DEFAULT_WIKI_FILTERS);
  });

  it("classifies purified 5+1 semantic buckets accurately including root and docs/art DESIGN.md", () => {
    const mk = (overrides: Partial<ProjectKnowledgeItem>): ProjectKnowledgeItem => ({
      path: "docs/general.md",
      name: "general.md",
      title: "General",
      category: "general",
      kind: "markdown",
      docStatus: "canonical",
      sourceGroup: "docs",
      sizeBytes: 100,
      updatedAt: 1_700_000_000_000,
      excerpt: "",
      ...overrides,
    });

    // ① Core ledgers
    expect(resolvePurifiedDocBucket(mk({ path: "docs/_ledger/CONSTRAINTS.md", isLedger: true }))).toBe("ledgers");
    expect(resolvePurifiedDocBucket(mk({ path: ".gamestudio/ledger/REPO_MAP.md", category: "tech" }))).toBe("ledgers");

    // ② Standards & Constraints
    expect(resolvePurifiedDocBucket(mk({ path: "AGENTS.md", name: "AGENTS.md", docType: "baseline" }))).toBe("standards");
    expect(resolvePurifiedDocBucket(mk({ path: "README.md", name: "README.md", docType: "baseline" }))).toBe("standards");
    expect(resolvePurifiedDocBucket(mk({ path: "docs/qa/verification-baseline.md", category: "qa", docType: "baseline" }))).toBe("standards");
    expect(resolvePurifiedDocBucket(mk({ path: "docs/tech/adr-001.md", category: "tech", docType: "decision" }))).toBe("standards");
    expect(resolvePurifiedDocBucket(mk({ path: "docs/misc-notes.md", category: "general", docType: "reference" }))).toBe("standards");

    // ③ Architecture
    expect(resolvePurifiedDocBucket(mk({ path: "ARCHITECTURE.md", name: "ARCHITECTURE.md", category: "tech" }))).toBe("architecture");
    expect(resolvePurifiedDocBucket(mk({ path: "docs/tech/gamestudio-architecture-v2.md", category: "tech", docType: "architecture" }))).toBe("architecture");

    // ④ Art & Visual Style (root DESIGN.md and docs/art/DESIGN.md MUST land in art)
    expect(resolvePurifiedDocBucket(mk({ path: "DESIGN.md", name: "DESIGN.md", category: "art", docType: "design_system" }))).toBe("art");
    expect(resolvePurifiedDocBucket(mk({ path: "DESIGN.md", name: "DESIGN.md", category: "design", docType: "gdd" }))).toBe("art");
    expect(resolvePurifiedDocBucket(mk({ path: "docs/art/DESIGN.md", name: "DESIGN.md", category: "art", docType: "design_system" }))).toBe("art");
    expect(resolvePurifiedDocBucket(mk({ path: "docs/art/ui-design-system.md", name: "ui-design-system.md", category: "art", docType: "design_system" }))).toBe("art");
    expect(resolvePurifiedDocBucket(mk({ path: "docs/art/palette.png", name: "palette.png", category: "art", kind: "image" }))).toBe("art");

    // ⑤ Gameplay & Design
    expect(resolvePurifiedDocBucket(mk({ path: "GDD.md", name: "GDD.md", category: "design", docType: "gdd" }))).toBe("design");
    expect(resolvePurifiedDocBucket(mk({ path: "GAME_DESIGN.md", name: "GAME_DESIGN.md", category: "design", docType: "gdd" }))).toBe("design");
    expect(resolvePurifiedDocBucket(mk({ path: "docs/design/gamestudio-product-plan.md", category: "design", docType: "gdd" }))).toBe("design");
    expect(resolvePurifiedDocBucket(mk({ path: "docs/product/roadmap.md", category: "general", docType: "reference" }))).toBe("design");

    // ⑥ Historical / Superseded / Archived
    expect(resolvePurifiedDocBucket(mk({ path: "docs/superpowers/specs/old.md", sourceGroup: "superpowers" }))).toBe("historical");
    expect(resolvePurifiedDocBucket(mk({ path: "docs/archive/old-gdd.md", category: "design" }))).toBe("historical");
    expect(resolvePurifiedDocBucket(mk({ path: "DESIGN.md", name: "DESIGN.md", category: "art", docStatus: "superseded" }))).toBe("historical");

    // Bucket filter persistence & pure filtering
    window.localStorage.clear();
    writePersistedDocsBucketFilter("proj-art", "art");
    expect(readPersistedDocsBucketFilter("proj-art")).toBe("art");
    expect(readPersistedDocsBucketFilter("proj-other")).toBe("active");
    writePersistedDocsBucketFilter("proj-art", "active");
    expect(readPersistedDocsBucketFilter("proj-art")).toBe("active");

    const artOnly = filterAndSortPurifiedDocs(SAMPLE_ITEMS, {
      bucketFilter: "art",
      sortBy: "recommended",
      query: "",
    });
    expect(artOnly.map((i) => i.path)).toEqual(["docs/art/hero-preview.png"]);
  });
});

describe("2. Wiki Naming Consistency & Design Token Hygiene", () => {
  it("replaces all user-facing '项目知识库' / '知识库' copy with 'Wiki' across frontend UI components", () => {
    const uiFiles = [
      "src/components/AppShell.tsx",
      "src/components/ProjectKnowledgeBaseView.tsx",
      "src/components/ExecutionInspectorDrawer.tsx",
      "src/components/ProjectTaskKanbanBoard.tsx",
    ];
    for (const rel of uiFiles) {
      const content = fs.readFileSync(path.join(WEB_ROOT, rel), "utf8");
      // 去除单行注释和 JSX 注释后校验用户可见字符串
      const withoutComments = content
        .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
        .replace(/\/\/.*$/gm, "");
      expect(
        withoutComments,
        `${rel} should not expose legacy '知识库' wording in user-facing UI`,
      ).not.toContain("知识库");
    }
  });

  it("keeps Wiki view free of hardcoded discordant Tailwind or raw hex colors", () => {
    const wikiViewSource = fs.readFileSync(
      path.join(WEB_ROOT, "src/components/ProjectKnowledgeBaseView.tsx"),
      "utf8",
    );
    expect(wikiViewSource).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(wikiViewSource).not.toMatch(/\bbg-(?:slate|indigo|cyan|blue|purple|amber|emerald|rose)-\d+\b/);
    expect(wikiViewSource).not.toMatch(/\btext-(?:slate|indigo|cyan|blue|purple|amber|emerald|rose)-\d+\b/);
  });

  it("centralizes paired Light & Dark --gs-wiki-* design tokens and reduced-motion rules in index.css", () => {
    const css = fs.readFileSync(path.join(WEB_ROOT, "src/index.css"), "utf8");
    const requiredTokens = [
      "--gs-wiki-pane-bg",
      "--gs-wiki-paper-bg",
      "--gs-wiki-hairline",
      "--gs-wiki-chip-active-bg",
      "--gs-wiki-row-hover",
      "--gs-wiki-row-active",
      "--gs-wiki-dur-fast",
    ];
    for (const token of requiredTokens) {
      const occurrences = css.match(new RegExp(`${token}\\s*:`, "g")) ?? [];
      expect(
        occurrences.length,
        `${token} should be defined for both light and dark themes in index.css`,
      ).toBeGreaterThanOrEqual(2);
    }
  });
});

function mockWikiApi(items: ProjectKnowledgeItem[] = SAMPLE_ITEMS) {
  vi.spyOn(api, "getProjectKnowledge").mockResolvedValue({
    workspaceRoot: "/mock/workspace",
    counts: {
      all: items.length,
      design: items.filter((i) => i.category === "design").length,
      tech: items.filter((i) => i.category === "tech").length,
      art: items.filter((i) => i.category === "art").length,
      qa: items.filter((i) => i.category === "qa").length,
      general: items.filter((i) => i.category === "general").length,
    },
    lifecycleCounts: {
      canonical: items.filter((i) => resolveWikiDocStatus(i) === "canonical").length,
      draft: items.filter((i) => resolveWikiDocStatus(i) === "draft").length,
      superseded: items.filter((i) => resolveWikiDocStatus(i) === "superseded").length,
      archived: items.filter((i) => resolveWikiDocStatus(i) === "archived").length,
    },
    sourceCounts: {
      ledger: items.filter((i) => resolveWikiSourceGroup(i) === "ledger").length,
      docs: items.filter((i) => resolveWikiSourceGroup(i) === "docs").length,
      superpowers: items.filter((i) => resolveWikiSourceGroup(i) === "superpowers").length,
      root: items.filter((i) => resolveWikiSourceGroup(i) === "root").length,
    },
    kindCounts: {
      markdown: items.filter((i) => i.kind === "markdown").length,
      json: items.filter((i) => i.kind === "json").length,
      text: items.filter((i) => i.kind === "text").length,
      image: items.filter((i) => i.kind === "image").length,
    },
    items,
  });

  vi.spyOn(api, "getProjectKnowledgeFile").mockImplementation(
    async (_projectId, filePath) => {
      const item = items.find((i) => i.path === filePath) ?? items[0]!;
      return {
        item,
        content:
          filePath === "docs/superpowers/specs/2026-12-05-gamestudio-design.md"
            ? "---\nstatus: superseded\nsuperseded_by: docs/design/gamestudio-product-plan.md\n---\n\n# Phase 1 旧版架构规划\n\n已替代内容。"
            : filePath === "docs/tech/draft-sync.md"
              ? "---\nstatus: draft\n---\n\n# 实时同步技术草案\n\n实时同步草案正文。"
              : filePath === "docs/_ledger/CONSTRAINTS.md"
                ? "# 不可压缩硬约束账本\n\n硬约束正文内容。"
                : "---\nstatus: canonical\nversion: 2.0\n---\n\n# GameStudio 产品方案 v2\n\n这是现行产品约束正文。",
      };
    },
  );
}

describe("3. Wiki Interactive Component Experience", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetDocsCol2StoreForTest();
    window.history.replaceState(null, "", "/");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    mockSetSelectedKnowledgePath.mockReset();
    mockSetProjectKnowledgeCount.mockReset();
    mockOpenExecutionDrawer.mockReset();
    window.localStorage.clear();
    window.history.replaceState(null, "", "/");
  });

  it("renders purified semantic groups, partitions canonical vs historical, supports single bucket dropdown + sort cycle, and shows superseded warning with jump link", async () => {
    mockWikiApi();

    const user = userEvent.setup();
    render(
      <ReactiveStudioHarness>
        <div className="flex">
          <DocsCol2Panel projectId="proj-1" project={null} onCollapse={vi.fn()} />
          <ProjectKnowledgeBaseView projectId="proj-1" projectName="GameStudio" />
        </div>
      </ReactiveStudioHarness>,
    );

    const view = await screen.findByTestId("project-knowledge-base-view");
    const col2 = await screen.findByTestId("col2-docs-panel");
    expect(within(col2).getByTestId("col2-docs-group-ledgers")).toBeInTheDocument();
    expect(within(col2).getByTestId("col2-docs-group-standards")).toBeInTheDocument();
    expect(within(col2).getByTestId("col2-docs-group-architecture")).toBeInTheDocument();
    expect(within(col2).getByTestId("col2-docs-group-art")).toBeInTheDocument();
    expect(within(col2).getByTestId("col2-docs-group-design")).toBeInTheDocument();

    // 默认自动选中现行 canonical 文档，且自动剥离 frontmatter 文本
    await waitFor(() => {
      expect(within(view).getByTestId("kb-doc-viewer")).toHaveTextContent(
        "这是现行产品约束正文。",
      );
    });
    expect(within(view).getByTestId("kb-doc-viewer")).not.toHaveTextContent(
      "status: canonical",
    );

    // 存在现行与历史隔离分区（历史默认折叠，展开后可见）
    expect(
      within(col2).getByTestId("col2-docs-wiki-historical-toggle"),
    ).toHaveAttribute("aria-expanded", "false");
    await user.click(within(col2).getByTestId("col2-docs-wiki-historical-toggle"));

    // 点击历史已替代文档 -> 展示醒目历史隔离警示横幅，并可跳转现行替代文档
    await user.click(within(col2).getByText("Phase 1 旧版架构规划"));
    const banner = await within(view).findByTestId("wiki-historical-warning");
    expect(banner.className).not.toContain("gs-v3-compare-bar-accent");
    expect(banner).toHaveTextContent(/历史参考/);
    const jumpBtn = within(banner).getByTestId("wiki-jump-superseded-by");
    await user.click(jumpBtn);
    await waitFor(() => {
      expect(within(view).getByTestId("kb-doc-viewer")).toHaveTextContent(
        "这是现行产品约束正文。",
      );
    });

    // 单一下拉筛选：切换到「美术与视觉风格」仅保留 art 文档
    await user.click(within(col2).getByTestId("col2-docs-filter-toggle"));
    await user.click(await screen.findByTestId("col2-docs-filter-opt-art"));
    await waitFor(() => {
      const visible = within(col2).getAllByTestId("col2-docs-wiki-item");
      expect(visible).toHaveLength(1);
      expect(visible[0]).toHaveAttribute("data-path", "docs/art/hero-preview.png");
    });

    // 切换到「全部含历史」自动展开历史分组，显示全部非账本 Wiki 文档
    await user.click(within(col2).getByTestId("col2-docs-filter-toggle"));
    await user.click(await screen.findByTestId("col2-docs-filter-opt-all"));
    await waitFor(() => {
      expect(within(col2).getAllByTestId("col2-docs-wiki-item")).toHaveLength(
        SAMPLE_ITEMS.length - 1,
      );
      expect(within(col2).getByTestId("col2-docs-wiki-historical-toggle")).toHaveAttribute(
        "aria-expanded",
        "true",
      );
    });

    // 排序循环恢复推荐排序：推荐排序 -> 最近更新 -> 标题 A-Z -> 推荐排序
    const sortToggle = within(col2).getByTestId("col2-docs-sort-toggle");
    expect(sortToggle).toHaveTextContent("推荐排序");
    await user.click(sortToggle);
    expect(sortToggle).toHaveTextContent("最近更新");
    await user.click(sortToggle);
    expect(sortToggle).toHaveTextContent("标题 A-Z");
    await user.click(sortToggle);
    expect(sortToggle).toHaveTextContent("推荐排序");
  });

  it("preserves selected bucket filter when clicking any document item below (producer repro regression)", async () => {
    mockWikiApi();
    const user = userEvent.setup();

    render(
      <ReactiveStudioHarness>
        <div className="flex">
          <DocsCol2Panel projectId="proj-1" project={null} onCollapse={vi.fn()} />
          <ProjectKnowledgeBaseView projectId="proj-1" projectName="GameStudio" />
        </div>
      </ReactiveStudioHarness>,
    );

    const view = await screen.findByTestId("project-knowledge-base-view");
    const col2 = await screen.findByTestId("col2-docs-panel");
    await waitFor(() => {
      expect(within(col2).getAllByTestId("col2-docs-wiki-item").length).toBeGreaterThan(0);
    });

    // 1. 切换单一下拉筛选到「玩法与策划」
    await user.click(within(col2).getByTestId("col2-docs-filter-toggle"));
    await user.click(await screen.findByTestId("col2-docs-filter-opt-design"));
    expect(within(col2).getByTestId("col2-docs-filter-toggle")).toHaveTextContent("玩法与策划");
    expect(within(col2).getAllByTestId("col2-docs-wiki-item")).toHaveLength(1);

    // 2. 点击该文档项 -> 筛选保持「玩法与策划」
    await user.click(within(col2).getByText("GameStudio 产品方案 v2"));
    await waitFor(() => {
      expect(within(view).getByTestId("kb-doc-viewer")).toHaveTextContent(
        "这是现行产品约束正文。",
      );
    });
    expect(within(col2).getByTestId("col2-docs-filter-toggle")).toHaveTextContent("玩法与策划");
    expect(within(col2).getAllByTestId("col2-docs-wiki-item")).toHaveLength(1);

    // 3. 在「玩法与策划」筛选下账本分组被隐藏；切至「核心三账本」点击硬约束 -> 正文切至硬约束、显示受保护轻提示且筛选仍保持
    expect(within(col2).queryByTestId("col2-docs-ledger-CONSTRAINTS.md")).toBeNull();
    await user.click(within(col2).getByTestId("col2-docs-filter-toggle"));
    await user.click(await screen.findByTestId("col2-docs-filter-opt-ledgers"));
    await user.click(await within(col2).findByTestId("col2-docs-ledger-CONSTRAINTS.md"));
    await waitFor(() => {
      expect(within(view).getByTestId("kb-doc-viewer")).toHaveTextContent(
        "硬约束正文内容。",
      );
    });
    expect(within(view).getByTestId("kb-ledger-protected-hint")).toBeInTheDocument();
    expect(within(col2).getByTestId("col2-docs-filter-toggle")).toHaveTextContent("核心三账本");
  });

  it("persists purified bucket filter, search query, and sort across unmount/remount and isolates per project", async () => {
    mockWikiApi();
    const user = userEvent.setup();

    const first = render(
      <ReactiveStudioHarness dispatchVersionByProject={{ "proj-1": 1 }}>
        <div className="flex">
          <DocsCol2Panel projectId="proj-1" project={null} onCollapse={vi.fn()} />
          <ProjectKnowledgeBaseView projectId="proj-1" projectName="GameStudio" />
        </div>
      </ReactiveStudioHarness>,
    );

    const col2First = await screen.findByTestId("col2-docs-panel");
    await waitFor(() => {
      expect(within(col2First).getAllByTestId("col2-docs-wiki-item").length).toBeGreaterThan(0);
    });

    await user.click(within(col2First).getByTestId("col2-docs-filter-toggle"));
    await user.click(await screen.findByTestId("col2-docs-filter-opt-architecture"));
    await user.click(within(col2First).getByTestId("col2-docs-sort-toggle"));
    await user.type(within(col2First).getByTestId("col2-search-input"), "草案");
    expect(within(col2First).getAllByTestId("col2-docs-wiki-item")).toHaveLength(1);
    expect(within(col2First).getByTestId("col2-docs-filter-toggle")).toHaveTextContent("架构设计");
    expect(within(col2First).getByTestId("col2-docs-sort-toggle")).toHaveTextContent("最近更新");

    // 模拟切走（卸载）再切回（重新挂载）
    first.unmount();

    const second = render(
      <ReactiveStudioHarness dispatchVersionByProject={{ "proj-1": 2 }}>
        <div className="flex">
          <DocsCol2Panel projectId="proj-1" project={null} onCollapse={vi.fn()} />
          <ProjectKnowledgeBaseView projectId="proj-1" projectName="GameStudio" />
        </div>
      </ReactiveStudioHarness>,
    );

    const col2Second = await screen.findByTestId("col2-docs-panel");
    await waitFor(() => {
      expect(within(col2Second).getAllByTestId("col2-docs-wiki-item")).toHaveLength(1);
    });
    expect(within(col2Second).getByTestId("col2-docs-filter-toggle")).toHaveTextContent("架构设计");
    expect(within(col2Second).getByTestId("col2-docs-sort-toggle")).toHaveTextContent("最近更新");
    expect(within(col2Second).getByTestId("col2-search-input")).toHaveValue("草案");

    // 切到 proj-2 不串联 proj-1 状态
    second.rerender(
      <ReactiveStudioHarness>
        <div className="flex">
          <DocsCol2Panel projectId="proj-2" project={null} onCollapse={vi.fn()} />
          <ProjectKnowledgeBaseView projectId="proj-2" projectName="OtherGame" />
        </div>
      </ReactiveStudioHarness>,
    );
    await waitFor(() => {
      expect(within(col2Second).getByTestId("col2-docs-filter-toggle")).toHaveTextContent("全部现行");
    });
    expect(within(col2Second).getByTestId("col2-docs-sort-toggle")).toHaveTextContent("推荐排序");
    expect(within(col2Second).getByTestId("col2-search-input")).toHaveValue("");

    // 切回 proj-1 完整恢复
    second.rerender(
      <ReactiveStudioHarness>
        <div className="flex">
          <DocsCol2Panel projectId="proj-1" project={null} onCollapse={vi.fn()} />
          <ProjectKnowledgeBaseView projectId="proj-1" projectName="GameStudio" />
        </div>
      </ReactiveStudioHarness>,
    );
    await waitFor(() => {
      expect(within(col2Second).getByTestId("col2-docs-filter-toggle")).toHaveTextContent("架构设计");
    });
    expect(within(col2Second).getByTestId("col2-search-input")).toHaveValue("草案");
    second.unmount();
  });

  it("shows outside-filter badge on superseded jump and keeps meta line free of standalone dot separators", async () => {
    mockWikiApi();
    const user = userEvent.setup();

    render(
      <ReactiveStudioHarness>
        <div className="flex">
          <DocsCol2Panel projectId="proj-1" project={null} onCollapse={vi.fn()} />
          <ProjectKnowledgeBaseView projectId="proj-1" projectName="GameStudio" />
        </div>
      </ReactiveStudioHarness>,
    );

    const view = await screen.findByTestId("project-knowledge-base-view");
    const col2 = await screen.findByTestId("col2-docs-panel");
    await waitFor(() => {
      expect(within(col2).getAllByTestId("col2-docs-wiki-item").length).toBeGreaterThan(0);
    });

    await user.click(within(col2).getByTestId("col2-docs-filter-toggle"));
    await user.click(await screen.findByTestId("col2-docs-filter-opt-all"));
    await user.type(within(col2).getByTestId("col2-search-input"), "旧版架构");
    await waitFor(() => {
      expect(within(col2).getAllByTestId("col2-docs-wiki-item")).toHaveLength(1);
    });

    await user.click(within(col2).getAllByTestId("col2-docs-wiki-item")[0]!);
    const jumpBtn = await within(view).findByTestId("wiki-jump-superseded-by");
    await user.click(jumpBtn);

    await waitFor(() => {
      expect(within(view).getByTestId("kb-doc-viewer")).toHaveTextContent(
        "这是现行产品约束正文。",
      );
    });
    expect(within(view).getByTestId("wiki-outside-filter-badge")).toBeInTheDocument();

    // 元数据行不包含独立孤立中点分隔符（避免移动端折行悬空 ·）
    const metaLine = within(view).getByTestId("wiki-doc-meta-line");
    const standaloneDots = Array.from(metaLine.children).filter(
      (el) => (el.textContent ?? "").trim() === "·",
    );
    expect(standaloneDots).toHaveLength(0);
  });
});
