import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DecisionCardReplyControls } from "../src/components/DecisionCardReplyControls";
import { ProjectKnowledgeBaseView } from "../src/components/ProjectKnowledgeBaseView";
import { api } from "../src/lib/api";

const mockStudioState = {
  selectedKnowledgePath: null,
  setSelectedKnowledgePath: vi.fn(),
  setProjectKnowledgeCount: vi.fn(),
  openExecutionDrawer: vi.fn(),
  dispatchVersionByProject: {},
};

vi.mock("../src/lib/store", () => ({
  useStudio: () => mockStudioState,
  useOptionalStudio: () => mockStudioState,
}));

describe("Mobile UI sync gap fixes (Wiki mobile pane & DecisionCard mobile input)", () => {
  const originalWidth = window.innerWidth;

  beforeEach(() => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 390,
    });
  });

  afterEach(() => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: originalWidth,
    });
    vi.restoreAllMocks();
  });

  it("uses full-height mobile list/reader pane switching in Wiki without trapping sidebar in max-h-[44dvh]", async () => {
    vi.spyOn(api, "getProjectKnowledge").mockResolvedValue({
      workspaceRoot: "/tmp/proj",
      counts: { all: 1, design: 1, tech: 0, art: 0, qa: 0, general: 0 },
      items: [
        {
          path: "docs/design/plan.md",
          name: "plan.md",
          title: "移动端产品方案",
          category: "design",
          kind: "markdown",
          docStatus: "canonical",
          sourceGroup: "docs",
          sizeBytes: 120,
          updatedAt: 1_765_200_000_000,
          excerpt: "方案正文",
        },
      ],
    });
    vi.spyOn(api, "getProjectKnowledgeFile").mockResolvedValue({
      item: {
        path: "docs/design/plan.md",
        name: "plan.md",
        title: "移动端产品方案",
        category: "design",
        kind: "markdown",
        docStatus: "canonical",
        sourceGroup: "docs",
        sizeBytes: 120,
        updatedAt: 1_765_200_000_000,
        excerpt: "方案正文",
      },
      content: "# 移动端产品方案\n\n正文内容",
    });

    const u = userEvent.setup();
    render(<ProjectKnowledgeBaseView projectId="proj-m" projectName="DemoMobile" />);

    const root = await screen.findByTestId("project-knowledge-base-view");
    expect(root).toHaveAttribute("data-mobile-pane", "list");

    const aside = root.querySelector("aside");
    expect(aside).toBeTruthy();
    expect(aside!.className).not.toContain("max-h-[44dvh]");
    expect(aside!.className).not.toContain("max-h-[42dvh]");
    // Full-height mobile list pane stays isolated below lg breakpoint
    expect(aside!.className).toContain("lg:hidden");

    // Clicking a doc switches mobile pane to reader
    const docBtn = await screen.findByTestId("kb-doc-item");
    await u.click(docBtn);
    await waitFor(() => {
      expect(root).toHaveAttribute("data-mobile-pane", "reader");
    });

    // Clicking mobile back-to-list button returns to full-height list pane
    const backBtn = screen.getByTestId("wiki-mobile-back-to-list");
    expect(backBtn.className).toContain("lg:hidden");
    await u.click(backBtn);
    expect(root).toHaveAttribute("data-mobile-pane", "list");
  });

  it("uses >=16px (text-base) font size on mobile for DecisionCardReplyControls input while preserving sm:text-xs on desktop", () => {
    render(
      <DecisionCardReplyControls
        cardId="card-mobile"
        options={[]}
        value=""
        onChange={() => {}}
        onSubmit={() => {}}
      />,
    );
    const input = screen.getByTestId("decision-input-card-mobile");
    expect(input.className).toContain("text-base");
    expect(input.className).toMatch(/sm:text-(?:xs|\[12px\])/);
  });
});
