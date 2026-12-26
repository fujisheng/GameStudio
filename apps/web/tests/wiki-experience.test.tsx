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
  filterAndSortWikiItems,
  hasActiveWikiFilters,
  isHistoricalWikiDoc,
  normalizeWikiFilterState,
  partitionWikiItems,
  pickPreferredWikiDoc,
  readPersistedWikiFilters,
  resolveWikiDocStatus,
  resolveWikiSourceGroup,
  stripMarkdownFrontmatter,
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

  it("renders Wiki heading, partitions canonical vs historical, supports composable filters + clear, and shows superseded warning with jump link", async () => {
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
    expect(within(col2).getByText("项目 Wiki")).toBeInTheDocument();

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
    expect(within(col2).getByTestId("col2-docs-group-wiki")).toBeInTheDocument();
    expect(
      within(col2).getByTestId("col2-docs-wiki-historical-toggle"),
    ).toBeInTheDocument();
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

    // 展开高阶筛选：组合来源筛选 -> 仅保留匹配项 -> 一键清空
    await user.click(within(col2).getByTestId("col2-docs-filter-toggle"));
    await user.click(await screen.findByTestId("col2-docs-open-wiki-popover"));
    await user.click(await screen.findByTestId("wiki-source-superpowers"));
    expect(within(col2).getAllByTestId("col2-docs-wiki-item")).toHaveLength(2);

    const clearBtn = screen.getByTestId("wiki-popover-clear-filters");
    await user.click(clearBtn);
    expect(within(col2).getAllByTestId("col2-docs-wiki-item")).toHaveLength(
      // 1 ledger item (CONSTRAINTS.md) renders under 核心三账本 rather than 项目 Wiki
      SAMPLE_ITEMS.length - 1,
    );

    // 仅看现行开关隐藏历史分区
    await user.click(screen.getByTestId("kb-canonical-only-toggle"));
    expect(
      within(col2).queryByTestId("col2-docs-wiki-historical-toggle"),
    ).not.toBeInTheDocument();
  });

  it("preserves selected category tag filter when clicking any document item below (producer repro regression)", async () => {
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
    await user.click(within(col2).getByTestId("col2-docs-wiki-historical-toggle"));
    expect(within(col2).getAllByTestId("col2-docs-wiki-item")).toHaveLength(
      // 1 ledger item (CONSTRAINTS.md) renders under 核心三账本 rather than 项目 Wiki
      SAMPLE_ITEMS.length - 1,
    );

    // 1. 打开筛选浮层并选中「策划」分类
    await user.click(within(col2).getByTestId("col2-docs-filter-toggle"));
    await user.click(await screen.findByTestId("col2-docs-open-wiki-popover"));
    const designTab = await screen.findByTestId("kb-filter-design");
    await user.click(designTab);
    expect(designTab).toHaveAttribute("data-active", "true");
    expect(screen.getByTestId("kb-filter-all")).toHaveAttribute(
      "data-active",
      "false",
    );
    expect(within(col2).getAllByTestId("col2-docs-wiki-item")).toHaveLength(2);

    // 2. 点击下方任一文档项（此前 Bug 会在此刻跳回「全部」）
    await user.click(within(col2).getByText("Phase 1 旧版架构规划"));

    // 3. 断言详情正确打开，且「策划」标签筛选与过滤列表均保持不变
    await waitFor(() => {
      expect(within(view).getByTestId("kb-doc-viewer")).toHaveTextContent(
        "已替代内容。",
      );
    });
    await user.click(within(col2).getByTestId("col2-docs-filter-toggle"));
    await user.click(await screen.findByTestId("col2-docs-open-wiki-popover"));
    expect(await screen.findByTestId("kb-filter-design")).toHaveAttribute(
      "data-active",
      "true",
    );
    expect(screen.getByTestId("kb-filter-all")).toHaveAttribute(
      "data-active",
      "false",
    );
    expect(within(col2).getAllByTestId("col2-docs-wiki-item")).toHaveLength(2);

    // 4. 再点击同筛选下的另一篇文档，依然保持
    await user.click(within(col2).getByText("GameStudio 产品方案 v2"));
    await waitFor(() => {
      expect(within(view).getByTestId("kb-doc-viewer")).toHaveTextContent(
        "这是现行产品约束正文。",
      );
    });
    await user.click(within(col2).getByTestId("col2-docs-filter-toggle"));
    await user.click(await screen.findByTestId("col2-docs-open-wiki-popover"));
    expect(await screen.findByTestId("kb-filter-design")).toHaveAttribute(
      "data-active",
      "true",
    );
    expect(within(col2).getAllByTestId("col2-docs-wiki-item")).toHaveLength(2);
  });

  it("preserves combined category, status, source, kind, search, and sort filters across doc clicks, ledger shortcuts, and data refresh", async () => {
    mockWikiApi();
    const user = userEvent.setup();

    const { rerender } = render(
      <ReactiveStudioHarness dispatchVersionByProject={{ "proj-1": 1 }}>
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
    await user.click(within(col2).getByTestId("col2-docs-wiki-historical-toggle"));
    expect(within(col2).getAllByTestId("col2-docs-wiki-item")).toHaveLength(
      // 1 ledger item (CONSTRAINTS.md) renders under 核心三账本 rather than 项目 Wiki
      SAMPLE_ITEMS.length - 1,
    );

    // 组合多维筛选：技术 + 草案 + 项目文档 + Markdown + 搜索关键词 + 排序
    await user.click(within(col2).getByTestId("col2-docs-filter-toggle"));
    await user.click(await screen.findByTestId("col2-docs-open-wiki-popover"));
    await user.click(await screen.findByTestId("kb-filter-tech"));
    await user.click(screen.getByTestId("wiki-status-draft"));
    await user.click(screen.getByTestId("wiki-source-docs"));
    await user.click(screen.getByTestId("wiki-kind-markdown"));
    await user.click(screen.getByTestId("wiki-sort-title_asc"));
    await user.type(within(col2).getByTestId("col2-search-input"), "同步");

    expect(within(col2).getAllByTestId("col2-docs-wiki-item")).toHaveLength(1);

    // 点击文档项
    await user.click(within(col2).getAllByTestId("col2-docs-wiki-item")[0]!);
    await waitFor(() => {
      expect(within(view).getByTestId("kb-doc-viewer")).toHaveTextContent(
        "实时同步草案正文。",
      );
    });

    // 触发手动刷新 + dispatchVersion 变更驱动数据重取
    await user.click(within(view).getByTestId("wiki-governance-menu-trigger"));
    await user.click(await screen.findByText("刷新目录"));
    rerender(
      <ReactiveStudioHarness dispatchVersionByProject={{ "proj-1": 2 }}>
        <div className="flex">
          <DocsCol2Panel projectId="proj-1" project={null} onCollapse={vi.fn()} />
          <ProjectKnowledgeBaseView projectId="proj-1" projectName="GameStudio" />
        </div>
      </ReactiveStudioHarness>,
    );

    await user.click(within(col2).getByTestId("col2-docs-filter-toggle"));
    await user.click(await screen.findByTestId("col2-docs-open-wiki-popover"));
    await waitFor(() => {
      expect(screen.getByTestId("kb-filter-tech")).toHaveAttribute(
        "data-active",
        "true",
      );
    });
    expect(screen.getByTestId("wiki-status-draft")).toHaveAttribute(
      "data-active",
      "true",
    );
    expect(screen.getByTestId("wiki-source-docs")).toHaveAttribute(
      "data-active",
      "true",
    );
    expect(screen.getByTestId("wiki-kind-markdown")).toHaveAttribute(
      "data-active",
      "true",
    );
    expect(screen.getByTestId("wiki-sort-title_asc")).toHaveAttribute(
      "data-active",
      "true",
    );
    expect(within(col2).getByTestId("col2-search-input")).toHaveValue("同步");
    expect(within(col2).getAllByTestId("col2-docs-wiki-item")).toHaveLength(1);

    // 点击核心三账本快捷按钮查看硬约束：详情打开硬约束，但筛选条件仍不被重置
    await user.click(within(col2).getByTestId("col2-docs-ledger-CONSTRAINTS.md"));
    await waitFor(() => {
      expect(within(view).getByTestId("kb-doc-viewer")).toHaveTextContent(
        "硬约束正文内容。",
      );
    });
    await user.click(within(col2).getByTestId("col2-docs-filter-toggle"));
    await user.click(await screen.findByTestId("col2-docs-open-wiki-popover"));
    expect(await screen.findByTestId("kb-filter-tech")).toHaveAttribute(
      "data-active",
      "true",
    );
    expect(within(col2).getByTestId("col2-search-input")).toHaveValue("同步");
    expect(within(col2).getAllByTestId("col2-docs-wiki-item")).toHaveLength(1);
  });

  it("persists all Wiki filter dimensions across unmount/remount (navigate away & return) and isolates per project", async () => {
    mockWikiApi();
    const user = userEvent.setup();

    const first = render(
      <ReactiveStudioHarness>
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
    await user.click(within(col2First).getByTestId("col2-docs-wiki-historical-toggle"));
    expect(within(col2First).getAllByTestId("col2-docs-wiki-item")).toHaveLength(
      // 1 ledger item (CONSTRAINTS.md) renders under 核心三账本 rather than 项目 Wiki
      SAMPLE_ITEMS.length - 1,
    );

    await user.click(within(col2First).getByTestId("col2-docs-filter-toggle"));
    await user.click(await screen.findByTestId("col2-docs-open-wiki-popover"));
    await user.click(await screen.findByTestId("kb-filter-tech"));
    await user.click(screen.getByTestId("wiki-status-draft"));
    await user.click(screen.getByTestId("wiki-sort-updated_desc"));
    await user.type(within(col2First).getByTestId("col2-search-input"), "草案");
    expect(within(col2First).getAllByTestId("col2-docs-wiki-item")).toHaveLength(1);

    // 模拟切走（卸载组件）再切回（重新挂载）
    first.unmount();

    const second = render(
      <ReactiveStudioHarness>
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
    await user.click(within(col2Second).getByTestId("col2-docs-filter-toggle"));
    await user.click(await screen.findByTestId("col2-docs-open-wiki-popover"));
    expect(await screen.findByTestId("kb-filter-tech")).toHaveAttribute(
      "data-active",
      "true",
    );
    expect(screen.getByTestId("wiki-sort-updated_desc")).toHaveAttribute(
      "data-active",
      "true",
    );
    expect(within(col2Second).getByTestId("col2-search-input")).toHaveValue("草案");

    // 切到另一项目 proj-2 不应串联 proj-1 的筛选
    second.rerender(
      <ReactiveStudioHarness>
        <div className="flex">
          <DocsCol2Panel projectId="proj-2" project={null} onCollapse={vi.fn()} />
          <ProjectKnowledgeBaseView projectId="proj-2" projectName="OtherGame" />
        </div>
      </ReactiveStudioHarness>,
    );
    await waitFor(() => {
      expect(screen.getByTestId("kb-filter-all")).toHaveAttribute(
        "data-active",
        "true",
      );
    });
    expect(within(col2Second).getByTestId("col2-search-input")).toHaveValue("");

    // 切回 proj-1 仍恢复 proj-1 的筛选
    second.rerender(
      <ReactiveStudioHarness>
        <div className="flex">
          <DocsCol2Panel projectId="proj-1" project={null} onCollapse={vi.fn()} />
          <ProjectKnowledgeBaseView projectId="proj-1" projectName="GameStudio" />
        </div>
      </ReactiveStudioHarness>,
    );
    if (!screen.queryByTestId("wiki-filter-popover")) {
      await user.click(within(col2Second).getByTestId("col2-docs-filter-toggle"));
      await user.click(await screen.findByTestId("col2-docs-open-wiki-popover"));
    }
    await waitFor(() => {
      expect(screen.getByTestId("kb-filter-tech")).toHaveAttribute(
        "data-active",
        "true",
      );
    });
    expect(within(col2Second).getByTestId("col2-search-input")).toHaveValue("草案");

    // 只有用户显式点击「清空筛选」才会重置并持久化
    await user.click(screen.getByTestId("wiki-popover-clear-filters"));
    expect(await screen.findByTestId("kb-filter-all")).toHaveAttribute(
      "data-active",
      "true",
    );
    expect(within(col2Second).getByTestId("col2-search-input")).toHaveValue("");
    await user.click(within(col2Second).getByTestId("col2-docs-wiki-historical-toggle"));
    expect(within(col2Second).getAllByTestId("col2-docs-wiki-item")).toHaveLength(
      // 1 ledger item (CONSTRAINTS.md) renders under 核心三账本 rather than 项目 Wiki
      SAMPLE_ITEMS.length - 1,
    );

    second.unmount();

    // 清空后再次挂载保持已清空状态
    render(
      <ReactiveStudioHarness>
        <div className="flex">
          <DocsCol2Panel projectId="proj-1" project={null} onCollapse={vi.fn()} />
          <ProjectKnowledgeBaseView projectId="proj-1" projectName="GameStudio" />
        </div>
      </ReactiveStudioHarness>,
    );
    const col2Third = await screen.findByTestId("col2-docs-panel");
    await waitFor(() => {
      expect(within(col2Third).getAllByTestId("col2-docs-wiki-item").length).toBeGreaterThan(0);
    });
    await user.click(within(col2Third).getByTestId("col2-docs-wiki-historical-toggle"));
    expect(within(col2Third).getAllByTestId("col2-docs-wiki-item")).toHaveLength(
      // 1 ledger item (CONSTRAINTS.md) renders under 核心三账本 rather than 项目 Wiki
      SAMPLE_ITEMS.length - 1,
    );
    await user.click(within(col2Third).getByTestId("col2-docs-filter-toggle"));
    await user.click(await screen.findByTestId("col2-docs-open-wiki-popover"));
    expect(await screen.findByTestId("kb-filter-all")).toHaveAttribute(
      "data-active",
      "true",
    );
  });

  it("supports single active-chip removal, explicit '全部' category reset without wiping other dimensions, and outside-filter badge on superseded jump", async () => {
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
    await user.click(within(col2).getByTestId("col2-docs-wiki-historical-toggle"));
    expect(within(col2).getAllByTestId("col2-docs-wiki-item")).toHaveLength(
      // 1 ledger item (CONSTRAINTS.md) renders under 核心三账本 rather than 项目 Wiki
      SAMPLE_ITEMS.length - 1,
    );

    // 1. 同时激活分类「策划」与状态「全部历史」
    await user.click(within(col2).getByTestId("col2-docs-filter-toggle"));
    await user.click(await screen.findByTestId("col2-docs-open-wiki-popover"));
    await user.click(await screen.findByTestId("kb-filter-design"));
    await user.click(screen.getByTestId("wiki-status-historical"));
    expect(within(col2).getAllByTestId("col2-docs-wiki-item")).toHaveLength(1);

    // 2. 点击该历史文档的「查看现行文档」跳转 -> 正文切换到现行文档且出现当前筛选外文档提示，但筛选条件仍全部保持
    await user.click(within(col2).getAllByTestId("col2-docs-wiki-item")[0]!);
    const jumpBtn = await within(view).findByTestId("wiki-jump-superseded-by");
    await user.click(jumpBtn);

    await waitFor(() => {
      expect(within(view).getByTestId("kb-doc-viewer")).toHaveTextContent(
        "这是现行产品约束正文。",
      );
    });
    expect(
      within(view).getByTestId("wiki-outside-filter-badge"),
    ).toBeInTheDocument();
    await user.click(within(col2).getByTestId("col2-docs-filter-toggle"));
    await user.click(await screen.findByTestId("col2-docs-open-wiki-popover"));
    expect(await screen.findByTestId("kb-filter-design")).toHaveAttribute(
      "data-active",
      "true",
    );
    expect(screen.getByTestId("wiki-status-historical")).toHaveAttribute(
      "data-active",
      "true",
    );

    // 3. 显式点「全部」仅重置分类，不误伤状态筛选
    await user.click(screen.getByTestId("kb-filter-all"));
    expect(screen.getByTestId("kb-filter-all")).toHaveAttribute(
      "data-active",
      "true",
    );
    expect(screen.getByTestId("wiki-status-historical")).toHaveAttribute(
      "data-active",
      "true",
    );
    expect(within(col2).getAllByTestId("col2-docs-wiki-item")).toHaveLength(2);

    // 4. 在筛选浮层中将「状态」重置回「全部」
    await user.click(screen.getByTestId("wiki-status-all"));
    expect(within(col2).getAllByTestId("col2-docs-wiki-item")).toHaveLength(
      // 1 ledger item (CONSTRAINTS.md) renders under 核心三账本 rather than 项目 Wiki
      SAMPLE_ITEMS.length - 1,
    );
    expect(
      within(view).queryByTestId("wiki-active-filters-bar"),
    ).not.toBeInTheDocument();

    // 元数据行不包含独立孤立中点分隔符（避免移动端折行悬空 ·）
    const metaLine = within(view).getByTestId("wiki-doc-meta-line");
    const standaloneDots = Array.from(metaLine.children).filter(
      (el) => (el.textContent ?? "").trim() === "·",
    );
    expect(standaloneDots).toHaveLength(0);
  });
});
