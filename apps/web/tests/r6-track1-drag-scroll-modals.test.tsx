import fs from "node:fs";
import path from "node:path";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MemberTemplate, OrgTemplate, ProjectOrgMember } from "@gamestudio/protocol";
import { ContextualMasterListShell } from "../src/components/v3/shell/ContextualMasterListShell";
import { AddMemberModal } from "../src/components/team/AddMemberModal";
import { api } from "../src/lib/api";

const WEB_ROOT = path.resolve(__dirname, "..");

function readWebFile(relPath: string): string {
  return fs.readFileSync(path.join(WEB_ROOT, relPath), "utf8");
}

function createTemplate(index: number): MemberTemplate {
  return {
    id: `tpl-${index}`,
    slug: `tpl-role-${index}`,
    name: `测试角色 ${index}`,
    kind: index % 2 === 0 ? "bot" : "human",
    category: "engineering",
    source: "system",
    defaultTitle: `工程师 ${index}`,
    description: "用于验证固定高度弹框内部滚动行为的角色模板",
    behaviorProfile: "specialist",
    readScope: { tier: "R1" },
    isArchived: false,
    avatar: { presetId: "b01", tone: "slate" },
  } as unknown as MemberTemplate;
}

const SAMPLE_TEMPLATES: MemberTemplate[] = Array.from({ length: 10 }, (_, idx) =>
  createTemplate(idx + 1),
);

const SAMPLE_ORG_TEMPLATES: OrgTemplate[] = [
  {
    id: "ot-1",
    slug: "core-indie-squad",
    name: "核心独立小队",
    description: "标准研发小组",
    slots: [
      { roleKey: "dir", title: "总控" },
      { roleKey: "eng", title: "程序" },
    ],
    isArchived: false,
  } as unknown as OrgTemplate,
];

const SAMPLE_MEMBERS: ProjectOrgMember[] = [
  {
    memberId: "m-owner",
    projectId: "proj-r6",
    kind: "human",
    orgRole: "owner",
    displayName: "林川",
    title: "制作人",
    enabled: true,
  } as ProjectOrgMember,
];

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.documentElement.removeAttribute("data-gs-scrolling");
});

describe("R6 Track 1: Desktop topbar full-width drag regions", () => {
  it("enables -webkit-app-region: drag across Col 1/2/3/4 topbars on desktop only and protects interactive controls with no-drag", () => {
    const layoutCss = readWebFile("src/styles/layout-3plus1.css");
    const shellCss = readWebFile("src/styles/v3/shell.css");

    expect(layoutCss).toContain("@media (min-width: 1024px)");
    const desktopBlockStart = layoutCss.indexOf("@media (min-width: 1024px)");
    const desktopBlock = layoutCss.slice(desktopBlockStart);

    // Drag targets spanning Col 1, Col 2, Col 3, and Col 4
    for (const selector of [
      '[data-testid="mac-traffic-light-inset"]',
      '[data-testid="primary-rail-zone-a"]',
      '[data-testid="col2-mac-traffic-light-inset"]',
      ".gs-v5-master-header",
      ".gs-v5-col3-header",
      ".gs-v2-page-header",
      '[data-v2-page-header="true"]',
      ".gs-unified-chat-header",
      ".gs-v2-team-header",
      ".gs-v2-inbox-header",
      ".gs-v2-preview-toolbar",
      ".gs-v3-dock-header",
      ".gs-v5-col4-header",
    ]) {
      expect(desktopBlock).toContain(selector);
    }
    expect(desktopBlock).toContain("-webkit-app-region: drag;");
    expect(desktopBlock).toContain("html :where(");

    // No-drag protections for all interactive controls and resize handles
    for (const selector of [
      "button",
      "a",
      "input",
      "textarea",
      "select",
      '[role="button"]',
      '[role="tab"]',
      '[role="menuitem"]',
      "[aria-haspopup]",
      '[draggable="true"]',
      '[data-tauri-drag-region="false"]',
      "[data-resize-handle]",
      '[data-testid="col1-resize-handle"]',
      '[data-testid="panel-resize-handle"]',
      '[data-testid="left-sidebar-resize-handle"]',
      '[data-testid="right-panel-resize-handle"]',
      ".gs-col1-resize-handle",
    ]) {
      expect(desktopBlock).toContain(selector);
    }
    expect(desktopBlock).toContain("-webkit-app-region: no-drag;");

    // TitleBar and Windows titlebar remain draggable with no-drag descendants
    expect(shellCss).toContain(".gs-v3-titlebar");
    expect(shellCss).toContain(".gs-v2-win-titlebar");
    expect(shellCss).toContain("-webkit-app-region: drag;");
    expect(shellCss).toContain("-webkit-app-region: no-drag;");
  });

  it("marks ContextualMasterListShell header as drag region and header actions as no-drag", () => {
    const { container } = render(
      <ContextualMasterListShell
        title="团队"
        count={4}
        headerActions={[
          {
            id: "add",
            icon: "plus",
            label: "添加成员",
            testId: "test-col2-add",
            onClick: vi.fn(),
          },
        ]}
        searchPlaceholder="搜索成员"
        searchValue=""
        onSearchChange={vi.fn()}
      >
        <div>内容</div>
      </ContextualMasterListShell>,
    );

    const header = container.querySelector(".gs-v5-master-header");
    expect(header).not.toBeNull();
    expect(header).toHaveAttribute("data-tauri-drag-region");

    const actionButton = screen.getByTestId("test-col2-add");
    const actionsWrapper = actionButton.closest('[data-tauri-drag-region="false"]');
    expect(actionsWrapper).not.toBeNull();
  });
});

describe("R6 Track 1: Global 5px auto-hide scrollbars", () => {
  it("sets data-gs-scrolling on scroll, retains at 1999ms, removes at 2000ms, resets timer on repeated scrolls, handles document/window, and cleans up on destroy", async () => {
    vi.useFakeTimers();
    const mod = await import("../src/lib/auto-hide-scrollbars");
    expect(mod.AUTO_HIDE_SCROLLBAR_ATTR).toBe("data-gs-scrolling");
    expect(mod.AUTO_HIDE_SCROLLBAR_HIDE_DELAY_MS).toBe(2000);

    const handle = mod.installAutoHideScrollbars();
    const pane = document.createElement("div");
    document.body.appendChild(pane);

    try {
      // Inner scrollable element
      act(() => {
        pane.dispatchEvent(new Event("scroll", { bubbles: false }));
      });
      expect(pane.getAttribute("data-gs-scrolling")).toBe("true");

      act(() => {
        vi.advanceTimersByTime(1999);
      });
      expect(pane.getAttribute("data-gs-scrolling")).toBe("true");

      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(pane.getAttribute("data-gs-scrolling")).toBeNull();

      // Continuous scrolling resets the 2000ms timer
      act(() => {
        pane.dispatchEvent(new Event("scroll", { bubbles: false }));
      });
      act(() => {
        vi.advanceTimersByTime(1500);
      });
      expect(pane.getAttribute("data-gs-scrolling")).toBe("true");

      act(() => {
        pane.dispatchEvent(new Event("scroll", { bubbles: false }));
      });
      act(() => {
        vi.advanceTimersByTime(1999);
      });
      expect(pane.getAttribute("data-gs-scrolling")).toBe("true");

      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(pane.getAttribute("data-gs-scrolling")).toBeNull();

      // Document scroll sets attribute on document.documentElement
      act(() => {
        document.dispatchEvent(new Event("scroll", { bubbles: true }));
      });
      expect(document.documentElement.getAttribute("data-gs-scrolling")).toBe("true");
      act(() => {
        vi.advanceTimersByTime(2000);
      });
      expect(document.documentElement.getAttribute("data-gs-scrolling")).toBeNull();

      // Window scroll sets attribute on document.documentElement
      act(() => {
        window.dispatchEvent(new Event("scroll"));
      });
      expect(document.documentElement.getAttribute("data-gs-scrolling")).toBe("true");

      // destroy() immediately removes active flags and ignores future events
      act(() => {
        pane.dispatchEvent(new Event("scroll", { bubbles: false }));
      });
      expect(pane.getAttribute("data-gs-scrolling")).toBe("true");

      handle.destroy();
      expect(pane.getAttribute("data-gs-scrolling")).toBeNull();
      expect(document.documentElement.getAttribute("data-gs-scrolling")).toBeNull();

      act(() => {
        pane.dispatchEvent(new Event("scroll", { bubbles: false }));
      });
      expect(pane.getAttribute("data-gs-scrolling")).toBeNull();
    } finally {
      handle.destroy();
      pane.remove();
    }
  });

  it("defines 5px transparent-at-rest scrollbar CSS with Firefox fallback and wires it in main.tsx without backdrop-filter or hex", () => {
    const css = readWebFile("src/styles/v3/auto-hide-scrollbars.css");
    const mainTsx = readWebFile("src/main.tsx");
    const shellCss = readWebFile("src/styles/v3/shell.css");

    expect(css).toContain("width: 5px;");
    expect(css).toContain("height: 5px;");
    expect(css).toContain("border: 0;");
    expect(css).toContain("background: transparent;");
    expect(css).toContain("background-color: transparent;");
    expect(css).toContain('[data-gs-scrolling="true"]');
    expect(css).toContain("@supports selector(::-webkit-scrollbar)");
    expect(css).toContain("@supports not selector(::-webkit-scrollbar)");
    expect(css).toContain("scrollbar-width: thin;");
    expect(css).toContain("scrollbar-color: transparent transparent;");
    expect(css).toContain("[data-gs-embedded-scroll-viewport]");
    expect(css).toContain(".gs-v3-no-scrollbar");
    expect(css).toContain("html .gs-v2-diff-code-scroll");
    expect(css).toContain(":where(:not([data-gs-embedded-scroll-viewport])");
    expect(css).not.toMatch(/backdrop-filter/i);
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);

    expect(mainTsx).toContain('./styles/v3/auto-hide-scrollbars.css');
    expect(mainTsx).toContain("installAutoHideScrollbars()");

    // Shell CSS no longer sets bare scrollbar-width on .gs-v2-sb-scroll that overrides WebKit rules in Chromium
    const sbScrollIdx = shellCss.indexOf(".gs-v2-sb-scroll");
    const sbScrollSnippet = sbScrollIdx >= 0 ? shellCss.slice(sbScrollIdx, sbScrollIdx + 240) : "";
    expect(sbScrollSnippet).not.toContain("scrollbar-width:");
  });
});

describe("R6 Track 1: Fixed-height internal-scroll modals", () => {
  beforeEach(() => {
    vi.spyOn(api, "listMemberTemplates").mockResolvedValue({ templates: SAMPLE_TEMPLATES });
    vi.spyOn(api, "listOrgTemplates").mockResolvedValue({ templates: SAMPLE_ORG_TEMPLATES });
    vi.spyOn(api, "listStudioMembers").mockResolvedValue({ members: [] });
  });

  it("defines .gs-modal-fixed-height with desktop and mobile viewport-clamped flex layout", () => {
    const overlaysCss = readWebFile("src/styles/v3/overlays.css");
    expect(overlaysCss).toContain(".gs-modal-fixed-height");
    expect(overlaysCss).toContain("height: min(var(--gs-modal-fixed-h, 640px), calc(100vh - 64px));");
    expect(overlaysCss).toContain("display: flex;");
    expect(overlaysCss).toContain("flex-direction: column;");
    expect(overlaysCss).toContain("overflow: hidden;");
    expect(overlaysCss).toContain("@media (max-width: 1023px)");
    expect(overlaysCss).toContain("calc(100dvh - 32px)");
  });

  it("keeps AddMemberModal fixed-height with pinned header/tabs/footer and scrollable body across all tabs", async () => {
    const user = userEvent.setup();
    render(
      <AddMemberModal
        open
        projectId="proj-r6"
        projectName="测试项目"
        existingMembers={SAMPLE_MEMBERS}
        onClose={vi.fn()}
      />,
    );

    const dialog = await screen.findByTestId("add-member-modal");
    expect(dialog).toHaveClass("gs-modal-fixed-height");

    const body = screen.getByTestId("add-member-modal-body");
    expect(body).toHaveClass("flex-1", "min-h-0", "overflow-y-auto");

    const footer = screen.getByTestId("add-member-modal-footer");
    expect(footer).toHaveClass("shrink-0");

    // Wait for templates to load
    await waitFor(() => {
      expect(screen.getByTestId("add-member-template-card-tpl-role-1")).toBeInTheDocument();
    });

    // Selecting a template keeps fixed height class, scrollable body, and pinned footer
    await user.click(screen.getByTestId("add-member-template-card-tpl-role-1"));
    expect(screen.getByTestId("add-member-confirm-template-btn")).toBeInTheDocument();
    expect(dialog).toHaveClass("gs-modal-fixed-height");
    expect(body).toHaveClass("flex-1", "min-h-0", "overflow-y-auto");
    expect(footer).toHaveClass("shrink-0");

    // Switch to blank tab and toggle bot <-> human
    await user.click(screen.getByTestId("add-member-tab-blank"));
    expect(dialog).toHaveClass("gs-modal-fixed-height");
    expect(footer.contains(screen.getByTestId("add-member-blank-submit"))).toBe(true);
    expect(body).toHaveClass("flex-1", "min-h-0", "overflow-y-auto");

    await user.click(screen.getByTestId("add-member-blank-kind-human"));
    expect(dialog).toHaveClass("gs-modal-fixed-height");
    expect(footer.contains(screen.getByTestId("add-member-blank-submit"))).toBe(true);

    // Switch to reuse tab
    await user.click(screen.getByTestId("add-member-tab-reuse"));
    expect(dialog).toHaveClass("gs-modal-fixed-height");
    expect(footer).toHaveClass("shrink-0");

    // Switch back to template tab
    await user.click(screen.getByTestId("add-member-tab-template"));
    expect(dialog).toHaveClass("gs-modal-fixed-height");
    expect(body).toHaveClass("flex-1", "min-h-0", "overflow-y-auto");
    expect(footer).toHaveClass("shrink-0");
  });

  it("applies fixed-height class to multi-tab/multi-step/filterable-list modals and keeps compact confirm dialogs auto-height", () => {
    const fixedHeightModals = [
      "src/components/CreateProjectModal.tsx",
      "src/components/WorkspaceDirectoryPicker.tsx",
      "src/components/settings/ModelPickerModal.tsx",
      "src/components/v3/overlays/CommandPalette.tsx",
      "src/components/team/MemberTemplateEditorModal.tsx",
      "src/components/onboarding/OnboardingWizard.tsx",
      "src/lib/plugins/browser/BrowserImportDialog.tsx",
      "src/lib/plugins/browser/BrowserVaultDialog.tsx",
      "src/components/settings/DispatchSimulatorDialog.tsx",
    ];
    for (const relPath of fixedHeightModals) {
      expect(readWebFile(relPath), relPath).toContain("gs-modal-fixed-height");
    }

    const compactDialogs = [
      "src/components/ui/ConfirmDialog.tsx",
      "src/components/v3/projects/DeleteProjectConfirmDialog.tsx",
    ];
    for (const relPath of compactDialogs) {
      expect(readWebFile(relPath), relPath).not.toContain("gs-modal-fixed-height");
    }
  });
});
