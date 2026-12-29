import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, ProjectOrgMember } from "@gamestudio/protocol";
import {
  consumeTopBackOverlay,
  hasActiveBackOverlay,
  resetBackOverlayRegistryForTests,
} from "../src/lib/back-overlay-registry";
import type { OrgThreadV3 } from "../src/lib/api-v3/threads";
import {
  resetMobileOverlaysForTests,
  resolveMobileSheetStack,
} from "../src/lib/mobile-navigation";
import {
  createRightDockPaneRegistry,
  type RightDockTab,
} from "../src/lib/right-dock";
import { ToastProvider } from "../src/components/ui/Toast";
import { MobileCommPage } from "../src/components/v3/mobile/MobileCommPage";
import {
  MobileHyperlinkSheet,
  isMobileHyperlinkSheetActive,
} from "../src/components/v3/mobile/MobileHyperlinkSheet";
import { MobileGovernanceHubView } from "../src/components/v3/mobile/MobileGovernanceHubView";
import { MobileProjectHeader } from "../src/components/v3/mobile/MobileProjectHeader";
import { MobileTabBar } from "../src/components/v3/mobile/MobileTabBar";

function runVerifyGatesViaNode(): {
  scan: { ok: boolean; filesScanned: number; hits: Array<{ rule: string; match: string; filePath: string }> };
  badStatic: { ok: boolean; hits: Array<{ rule: string; match: string; filePath: string }> };
  badAudit: Array<{ id: string; status: string; detail: string }>;
  parityOk: { status: string; detail: string };
  parityBad: { status: string; detail: string };
} {
  const scriptUrl = pathToFileURL(path.join(REPO_ROOT, "scripts/verify-ui-v3-visual.mjs")).href;
  const code = `
    import {
      auditStaticSourceText,
      evaluateAudit,
      evaluateChatComposerParity,
      runStaticSourceGates,
    } from ${JSON.stringify(scriptUrl)};
    const scan = runStaticSourceGates({ rootDir: ${JSON.stringify(REPO_ROOT)} });
    const badStatic = auditStaticSourceText("font-size: 11.5px; text-[10px]; backdrop-filter: blur(4px); color: #38bdf8;");
    const badAudit = evaluateAudit(
      {
        scrollWidth: 1440,
        docScrollWidth: 1440,
        innerWidth: 1440,
        innerHeight: 900,
        geometry: {},
        colors: [{ prop: "background-color", color: "rgb(56, 189, 248)", count: 1, sample: "div" }],
        tokens: {},
        bannedCopyHits: [],
        countChips: [],
        titleRowChips: [],
        fractionalFontSizes: ["11.5px @ span"],
        subMinFontSizes: ["10px @ span"],
        backdropFilterHits: ["blur(8px) @ div"],
        headerButtons: [
          {
            header: "header",
            buttons: [
              { height: 28, centerY: 24, sample: "ok" },
              { height: 35, centerY: 32, sample: "bad" },
            ],
          },
        ],
        longBoxedButtons: ["6字 @ button"],
        unlabeledIconButtons: ["button"],
        numericBadges: [
          { testId: "v1-nav-inbox-badge", text: "2", sample: "span" },
          { testId: "extra-badge", text: "9", sample: "span" },
        ],
        rightDockVisible: true,
      },
      { platform: "desktop", expectColdStartDockClosed: true },
    );
    const parityOk = evaluateChatComposerParity([
      { scene: "supervisor", metrics: { shellWidth: 760, shellRadius: 12, actionBarHeight: 32, sendButtonSize: 28, textareaFontSize: 14 } },
      { scene: "group", metrics: { shellWidth: 760, shellRadius: 12, actionBarHeight: 32, sendButtonSize: 28, textareaFontSize: 14 } },
      { scene: "member", metrics: { shellWidth: 760, shellRadius: 12, actionBarHeight: 32, sendButtonSize: 28, textareaFontSize: 14 } },
      { scene: "worker", metrics: { shellWidth: 760, shellRadius: 12, actionBarHeight: 32, sendButtonSize: 28, textareaFontSize: 14 } },
    ]);
    const parityBad = evaluateChatComposerParity([
      { scene: "supervisor", metrics: { shellWidth: 760, shellRadius: 12, actionBarHeight: 32, sendButtonSize: 28, textareaFontSize: 14 } },
      { scene: "member", metrics: { shellWidth: 820, shellRadius: 12, actionBarHeight: 32, sendButtonSize: 28, textareaFontSize: 14 } },
    ]);
    process.stdout.write(JSON.stringify({ scan, badStatic, badAudit, parityOk, parityBad }));
  `;
  const raw = execFileSync(process.execPath, ["--input-type=module", "-e", code], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  return JSON.parse(raw);
}

const REPO_ROOT = path.resolve(__dirname, "../../..");
const NOW = 1_766_500_000_000;

const PROJECT_STAR: Project = {
  id: "p-star",
  name: "星际幸存者",
  slug: "star-survivor",
  description: "太空肉鸽动作",
  engineType: "unity",
  priority: 95,
  status: "active",
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: NOW,
  updatedAt: NOW,
};

const DIRECTOR: ProjectOrgMember = {
  id: "pm-dir",
  projectId: PROJECT_STAR.id,
  memberId: "m-dir",
  userId: null,
  slug: "director-chen",
  kind: "bot",
  orgRole: "director",
  displayName: "主管小陈",
  title: "项目主管",
  enabled: true,
  avatar: { presetId: "b01", tone: "slate" },
} as unknown as ProjectOrgMember;

const GROUP_THREAD: OrgThreadV3 = {
  id: "th-grp-1",
  projectId: PROJECT_STAR.id,
  kind: "channel",
  title: "核心战斗频道",
  description: "讨论战斗手感",
  participants: ["m-dir"],
  ownerMemberId: "m-dir",
  createdByMemberId: "m-dir",
  workItemId: null,
  isPrivate: false,
  version: 1,
  settings: { mentionOnly: true },
  unreadCount: 0,
  lastMessagePreview: "最新进度同步",
  createdAt: NOW,
  updatedAt: NOW,
  archivedAt: null,
};

describe("Unified UI v3 Track 6 — mobile 390×844, MobileHyperlinkSheet & 6 gates", () => {
  const originalWidth = window.innerWidth;

  beforeEach(() => {
    window.localStorage.clear();
    resetBackOverlayRegistryForTests();
    resetMobileOverlaysForTests();
    delete document.documentElement.dataset.mobileHyperlinkSheetOpen;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 390,
    });
  });

  afterEach(() => {
    resetBackOverlayRegistryForTests();
    resetMobileOverlaysForTests();
    delete document.documentElement.dataset.mobileHyperlinkSheetOpen;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: originalWidth,
    });
    vi.restoreAllMocks();
  });

  it("renders MobileProjectHeader with [🔍], contextual [+], [◧N] stack depth indicator, and aria-labels on every icon button", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn();
    const onSearch = vi.fn();
    const onToggleInspector = vi.fn();

    render(
      <MobileProjectHeader
        projectId={PROJECT_STAR.id}
        projectName={PROJECT_STAR.name}
        mode="comm"
        onModeChange={vi.fn()}
        onOpenDrawer={vi.fn()}
        onOpenSearch={onSearch}
        onCreateWorkItem={onCreate}
        createActionLabel="添加成员"
        dockStackDepth={3}
        onToggleInspector={onToggleInspector}
      />,
    );

    const header = screen.getByTestId("mobile-project-header");
    const createBtn = within(header).getByTestId("mobile-header-create-work-item");
    expect(createBtn).toHaveAttribute("aria-label", "添加成员");
    await user.click(createBtn);
    expect(onCreate).toHaveBeenCalledTimes(1);

    await user.click(within(header).getByTestId("mobile-header-search-btn"));
    expect(onSearch).toHaveBeenCalledTimes(1);

    const stackBtn = within(header).getByTestId("mobile-open-inspector-button");
    expect(stackBtn).toHaveAttribute("aria-label", "打开查看器栈（3 项）");
    expect(within(stackBtn).getByTestId("mobile-header-dock-stack-count")).toHaveTextContent("3");
    await user.click(stackBtn);
    expect(onToggleInspector).toHaveBeenCalledTimes(1);

    for (const btn of within(header).getAllByRole("button")) {
      const hasText = /[A-Za-z0-9\u4e00-\u9fff]/.test(btn.textContent || "");
      if (!hasText) {
        expect(btn.getAttribute("aria-label")?.trim()).toBeTruthy();
      }
    }
  });

  it("renders MobileGovernanceHubView with 5 global tools", async () => {
    const user = userEvent.setup();
    const onSelectTool = vi.fn();
    const onBack = vi.fn();

    render(
      <MobileGovernanceHubView
        canManageUsers={true}
        onBack={onBack}
        onSelectTool={onSelectTool}
      />,
    );

    const hub = screen.getByTestId("mobile-governance-hub-view");
    expect(within(hub).getByTestId("mobile-governance-tool-member_templates")).toBeInTheDocument();
    expect(within(hub).getByTestId("mobile-governance-tool-capabilities")).toBeInTheDocument();
    expect(within(hub).getByTestId("mobile-governance-tool-workflows")).toBeInTheDocument();
    expect(within(hub).getByTestId("mobile-governance-tool-nodes")).toBeInTheDocument();
    expect(within(hub).getByTestId("mobile-governance-tool-users")).toBeInTheDocument();

    await user.click(within(hub).getByTestId("mobile-governance-tool-workflows"));
    expect(onSelectTool).toHaveBeenCalledWith("workflows");
    await user.click(within(hub).getByTestId("mobile-governance-back"));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("hides inspector/collapse icon on mobile list-only views (W3 fix) unless dock stack is open", () => {
    const { rerender } = render(
      <MobileProjectHeader
        projectId={PROJECT_STAR.id}
        projectName={PROJECT_STAR.name}
        viewLabel="Wiki"
        mode="board"
        onModeChange={vi.fn()}
        onOpenDrawer={vi.fn()}
        dockStackDepth={0}
        onToggleInspector={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("mobile-open-inspector-button")).toBeNull();

    rerender(
      <MobileProjectHeader
        projectId={PROJECT_STAR.id}
        projectName={PROJECT_STAR.name}
        viewLabel="Wiki"
        mode="board"
        onModeChange={vi.fn()}
        onOpenDrawer={vi.fn()}
        dockStackDepth={1}
        onToggleInspector={vi.fn()}
      />,
    );
    expect(screen.getByTestId("mobile-open-inspector-button")).toBeInTheDocument();
  });

  it("keeps MobileTabBar 4 equal items (沟通/收件箱/项目/我) with unique inbox numeric badge", async () => {
    const user = userEvent.setup();
    const onSelectTab = vi.fn();

    render(
      <MobileTabBar
        activeTab="projects"
        needsYouCount={5}
        runningAgentsCount={1}
        onSelectTab={onSelectTab}
      />,
    );

    const bar = screen.getByTestId("mobile-tab-bar");
    expect(within(bar).getAllByRole("button")).toHaveLength(4);
    expect(within(bar).getByTestId("mobile-tab-inbox-badge")).toHaveTextContent("5");
    expect(within(bar).queryByTestId("mobile-tab-more")).toBeNull();

    await user.click(within(bar).getByTestId("mobile-tab-comm"));
    expect(onSelectTab).toHaveBeenCalledWith("comm");
  });

  it("resolves LIFO MobileHyperlinkSheet stack (2/2 -> 1/1 -> closed), supports stack jump, refresh, overflow menu, and close-all", async () => {
    const user = userEvent.setup();
    const registry = createRightDockPaneRegistry();
    const refreshSpy = vi.fn();
    const openInMainSpy = vi.fn();
    const popSpy = vi.fn();
    const activateSpy = vi.fn();
    const closeAllSpy = vi.fn();
    const collapseSpy = vi.fn();

    registry.register({
      kind: "work_item",
      defaultTitle: "任务详情",
      icon: "kanban",
      resolveShortTitle: (tab) => tab.title || "任务",
      resolveOpenInMain: () => ({ label: "在看板打开", onClick: openInMainSpy }),
      resolveRefresh: () => refreshSpy,
      render: ({ tab }) => <div data-testid="mock-pane-work-item">{tab.title}</div>,
    });
    registry.register({
      kind: "member_profile",
      defaultTitle: "成员档案",
      icon: "bot",
      resolveShortTitle: (tab) => tab.title || "成员",
      resolveRefresh: () => refreshSpy,
      render: ({ tab }) => <div data-testid="mock-pane-member">{tab.title}</div>,
    });

    const tab1: RightDockTab = {
      id: "t-1",
      kind: "work_item",
      title: "WI-1 战斗公式",
      singletonKey: "wi:p-star:1",
      payload: { projectId: "p-star", itemId: "1" },
      openedAt: NOW,
      parentTabId: null,
      scope: "project",
    };
    const tab2: RightDockTab = {
      id: "t-2",
      kind: "member_profile",
      title: "周程序",
      singletonKey: "member:p-star:dev",
      payload: { projectId: "p-star", memberId: "dev" },
      openedAt: NOW + 10,
      parentTabId: "t-1",
      scope: "project",
    };

    expect(resolveMobileSheetStack([tab1, tab2], "t-2").position).toBe(2);
    expect(resolveMobileSheetStack([tab1, tab2], "t-2").parentTab?.id).toBe("t-1");
    expect(resolveMobileSheetStack([tab1], "t-1").parentTab).toBeNull();

    const { rerender } = render(
      <MobileHyperlinkSheet
        open={true}
        tabs={[tab1, tab2]}
        activeTabId="t-2"
        registry={registry}
        onPopTab={popSpy}
        onActivateTab={activateSpy}
        onCloseAll={closeAllSpy}
        onCollapse={collapseSpy}
      />,
    );

    const sheet = screen.getByTestId("mobile-hyperlink-sheet");
    expect(sheet).toHaveAttribute("data-stack-depth", "2");
    expect(sheet).toHaveAttribute("data-stack-position", "2");
    expect(document.documentElement.dataset.mobileHyperlinkSheetOpen).toBe("true");
    expect(isMobileHyperlinkSheetActive()).toBe(true);
    expect(within(sheet).getByTestId("mobile-hyperlink-sheet-stack-pill")).toHaveTextContent("(2/2)");
    expect(within(sheet).getByTestId("mock-pane-member")).toHaveTextContent("周程序");

    // Open stack history menu & jump to level 1
    await user.click(within(sheet).getByTestId("mobile-hyperlink-sheet-stack-pill"));
    const stackMenu = await within(sheet).findByTestId("mobile-hyperlink-sheet-stack-menu");
    await user.click(within(stackMenu).getByTestId("mobile-hyperlink-stack-item-t-1"));
    expect(activateSpy).toHaveBeenCalledWith("t-1");

    // Pop 2/2 -> 1/1 via back button and via hardware back overlay
    await user.click(within(sheet).getByTestId("mobile-hyperlink-sheet-back"));
    expect(popSpy).toHaveBeenLastCalledWith("t-2");
    expect(hasActiveBackOverlay()).toBe(true);
    expect(consumeTopBackOverlay()).toBe(true);
    expect(popSpy).toHaveBeenCalledTimes(2);

    // Refresh & overflow collapse (keeping stack)
    await user.click(within(sheet).getByTestId("mobile-hyperlink-sheet-more"));
    const refreshMenu = await within(sheet).findByTestId("mobile-hyperlink-sheet-more-menu");
    await user.click(within(refreshMenu).getByTestId("mobile-hyperlink-sheet-refresh"));
    expect(refreshSpy).toHaveBeenCalledTimes(1);

    await user.click(within(sheet).getByTestId("mobile-hyperlink-sheet-more"));
    const moreMenu = await within(sheet).findByTestId("mobile-hyperlink-sheet-more-menu");
    await user.click(within(moreMenu).getByTestId("mobile-hyperlink-more-collapse"));
    expect(collapseSpy).toHaveBeenCalledTimes(1);

    // Rerender at level 1/1 -> verify ↗ promotes & closes ONLY this tab, then close-all in More menu closes all
    popSpy.mockClear();
    rerender(
      <MobileHyperlinkSheet
        open={true}
        tabs={[tab1]}
        activeTabId="t-1"
        registry={registry}
        onPopTab={popSpy}
        onActivateTab={activateSpy}
        onCloseAll={closeAllSpy}
        onCollapse={collapseSpy}
      />,
    );
    expect(screen.queryByTestId("mobile-hyperlink-sheet-stack-pill")).toBeNull();
    // Verify 44x44 touch targets and <=3 header triggers (back, more); refresh & close-all live inside More menu
    const header = screen.getByTestId("mobile-hyperlink-sheet-header");
    expect(within(header).getAllByRole("button").length).toBeLessThanOrEqual(3);
    expect(screen.getByTestId("mobile-hyperlink-sheet-back").className).toContain("!h-[44px]");
    expect(screen.getByTestId("mobile-hyperlink-sheet-more").className).toContain("!h-[44px]");
    expect(screen.queryByTestId("mobile-hyperlink-sheet-refresh")).toBeNull();
    expect(screen.queryByTestId("mobile-hyperlink-sheet-close-all")).toBeNull();
    expect(screen.queryByTestId("mobile-hyperlink-sheet-open-main")).toBeNull();
    await user.click(screen.getByTestId("mobile-hyperlink-sheet-more"));
    const promoteMenu = await screen.findByTestId("mobile-hyperlink-sheet-more-menu");
    await user.click(within(promoteMenu).getByTestId("mobile-hyperlink-sheet-open-main"));
    expect(openInMainSpy).toHaveBeenCalledTimes(1);
    expect(popSpy).toHaveBeenCalledWith("t-1");

    await user.click(screen.getByTestId("mobile-hyperlink-sheet-more"));
    const closeMenu = await screen.findByTestId("mobile-hyperlink-sheet-more-menu");
    await user.click(within(closeMenu).getByTestId("mobile-hyperlink-more-close-all"));
    expect(closeAllSpy).toHaveBeenCalledTimes(1);

    rerender(
      <MobileHyperlinkSheet
        open={false}
        tabs={[]}
        activeTabId={null}
        registry={registry}
      />,
    );
    expect(isMobileHyperlinkSheetActive()).toBe(false);
  });

  it("keeps MobileCommPage control bar compact at single 40px band with borderless profile icon", async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ messages: [], items: [], jobs: [] }), { status: 200 }));

    render(
      <ToastProvider>
        <MobileCommPage
          projectId={PROJECT_STAR.id}
          members={[DIRECTOR]}
          directorMember={DIRECTOR}
          threads={[GROUP_THREAD]}
          onThreadsChange={vi.fn()}
          onOpenCreateGroup={vi.fn()}
          supervisorChatSlot={<div data-testid="mock-sup">sup</div>}
        />
      </ToastProvider>,
    );

    const bar = screen.getByTestId("mobile-comm-control-bar");
    expect(bar.className).toContain("gs-mob-control-bar");
    await user.click(within(bar).getByTestId("mobile-comm-add-menu-trigger"));
    expect(await screen.findByTestId("mobile-comm-create-group-btn")).toHaveTextContent("新建群聊");
    expect(screen.getByTestId("mobile-comm-add-member-btn")).toHaveTextContent("添加成员");
  });

  it("passes all static hygiene gates on Track 6 files and validates the 6 new gates in verify-ui-v3-visual.mjs", () => {
    const { scan, badStatic, badAudit, parityOk, parityBad } = runVerifyGatesViaNode();
    expect(scan.hits).toEqual([]);
    expect(scan.ok).toBe(true);

    expect(badStatic.ok).toBe(false);
    expect(badStatic.hits.length).toBe(4);

    const failed = new Set(
      badAudit
        .filter((c) => c.status === "FAIL")
        .map((c) => c.id),
    );
    for (const id of [
      "typography:no-fractional-font-size",
      "typography:min-font-size",
      "style:no-backdrop-filter",
      "header:button-heights",
      "header:button-center-y-spread",
      "button:no-long-boxed-l4",
      "a11y:icon-button-aria-label",
      "badge:unique-numeric-inbox",
      "dock:cold-start-closed",
    ]) {
      expect(failed.has(id)).toBe(true);
    }

    expect(parityOk.status).toBe("PASS");
    expect(parityBad.status).toBe("FAIL");

    const mobilePkg = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "apps/mobile/package.json"), "utf8"),
    ) as { dependencies: Record<string, string> };
    expect(Object.keys(mobilePkg.dependencies).sort()).toEqual([
      "@capacitor/android",
      "@capacitor/app",
      "@capacitor/core",
      "@capacitor/haptics",
      "@capacitor/ios",
      "@capacitor/keyboard",
      "@capacitor/local-notifications",
      "@capacitor/status-bar",
      "@capgo/capacitor-updater",
    ]);
  });
});
