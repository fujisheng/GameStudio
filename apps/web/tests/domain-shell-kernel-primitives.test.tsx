import fs from "node:fs";
import path from "node:path";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BUILTIN_BROWSER_PLUGIN_ID, type Project, StudioPluginManifestSchema, type StudioPluginRecord, type User } from "@gamestudio/protocol";
import { App } from "../src/App";
import { ICON_SIZE_PX, resolveIconPixelSize, resolveOpticalStrokeWidth, STUDIO_ICON_REGISTRY, StudioIcon, TOOLBAR_ICON_SIZE_PX, TOOLBAR_ICON_STROKE_WIDTH } from "../src/components/icons";
import { Button, IconButton } from "../src/components/ui/Button";
import { FilterTrigger } from "../src/components/ui/FilterTrigger";
import { HighlightedText } from "../src/components/ui/HighlightedText";
import { IconActionButton } from "../src/components/ui/IconActionButton";
import { QuietTabs } from "../src/components/ui/QuietTabs";
import { ToastProvider, useToast } from "../src/components/ui/Toast";
import { MarkdownContent } from "../src/components/MarkdownContent";
import { HeaderUtilityClusterProvider, RightDockUtilityCluster } from "../src/components/right-dock/RightDockUtilityCluster";
import { consumeTopBackOverlay, hasActiveBackOverlay, registerBackOverlay, resetBackOverlayRegistryForTests } from "../src/lib/back-overlay-registry";
import { formatBrowserShortcut, formatRightDockShortcut, matchesBrowserShortcut, matchesRightDockShortcut } from "../src/lib/platform-shortcuts";
import { clearPluginUtilityBadges, defaultStudioToolPluginRegistry, setPluginUtilityBadge } from "../src/lib/plugins";
import { handleRightDockEscape, INITIAL_RIGHT_DOCK_STATE, MAX_RIGHT_DOCK_TABS, openExternalLink, resolveCanonicalSingletonKey, resolveRightDockPaneScope, RightDockActionsContext, type RightDockActionsContextValue, rightDockReducer, type RightDockState } from "../src/lib/right-dock";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import { deriveActiveDomain, normalizeActiveDomainV5, useWorkspaceV3, WorkspaceV3Provider } from "../src/lib/v3/workspace-context";
import { useState } from "react";
import { Dialog } from "../src/components/ui/Dialog";
import { Sheet, SHEET_BREAKPOINT_PX } from "../src/components/ui/Sheet";
import { Menu, type MenuItem, useMenuTrigger } from "../src/components/ui/Menu";
import { ActionSheet } from "../src/components/ui/ActionSheet";
import { Card } from "../src/components/ui/Card";
import { Badge, CountBadge } from "../src/components/ui/Badge";
import { StatusDot } from "../src/components/ui/StatusDot";
import { ProgressBar } from "../src/components/ui/ProgressBar";
import { Skeleton, SkeletonText } from "../src/components/ui/Skeleton";
import { EmptyState } from "../src/components/ui/EmptyState";
import { ErrorState } from "../src/components/ui/ErrorState";
import { ConfirmDialog } from "../src/components/ui/ConfirmDialog";

describe("[ui-v3-t1-kernel]", () => {
  const WEB_ROOT = path.resolve(__dirname, "..");

  const NOW = 1_766_600_000_000;

  const TEST_USER: User = {
    id: "u-t1",
    username: "admin",
    displayName: "制作人",
    role: "admin",
    permissions: [],
    allProjects: true,
    projectAccess: [],
    isActive: true,
    mustChangePassword: false,
    createdAt: NOW,
    updatedAt: NOW,
  };

  const PROJECT_1: Project = {
    id: "proj-one",
    name: "苍穹计划",
    slug: "sky-plan",
    description: "Track 1 test project A",
    engineType: "web",
    priority: 90,
    status: "active",
    defaultWorkspaceMode: "git_worktree",
    baseBranch: "main",
    gitRemote: "origin",
    artifactRetentionDays: 30,
    settings: {},
    createdAt: NOW,
    updatedAt: NOW,
  };

  const PROJECT_2: Project = {
    id: "proj-two",
    name: "霜月迷宫",
    slug: "frost-maze",
    description: "Track 1 test project B",
    engineType: "unity",
    priority: 80,
    status: "active",
    defaultWorkspaceMode: "git_worktree",
    baseBranch: "main",
    gitRemote: "origin",
    artifactRetentionDays: 30,
    settings: {},
    createdAt: NOW,
    updatedAt: NOW,
  };

  class QuietWebSocket {
    readyState = 1;
    onopen: ((ev: Event) => void) | null = null;
    onmessage: ((ev: MessageEvent) => void) | null = null;
    onerror: ((ev: Event) => void) | null = null;
    onclose: ((ev: CloseEvent) => void) | null = null;
    constructor() {
      queueMicrotask(() => this.onopen?.(new Event("open")));
    }
    send() {}
    close() {
      this.readyState = 3;
    }
  }

  function jsonResponse(data: unknown, status = 200): Response {
    return new Response(JSON.stringify(data), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }

  function makeBrowserPluginRecord(enabled = true): StudioPluginRecord {
    return {
      manifest: StudioPluginManifestSchema.parse({
        id: BUILTIN_BROWSER_PLUGIN_ID,
        name: "内置浏览器",
        description: "独立隔离 Chromium 内核",
        version: "2.0.0",
        author: "GameStudio",
        icon: "globe",
        kind: "tool",
        source: "local",
        engineTypes: [],
        capabilities: ["embedded_browser"],
        tags: ["浏览器"],
        priority: 220,
        defaultInstalled: true,
        defaultEnabled: true,
        removable: true,
        previewSubdirs: [],
        contributes: {
          sidebarNav: false,
          rightDockPanel: true,
          rightDockUtility: {
            id: "browser",
            label: "内置浏览器",
            icon: "globe",
            priority: 220,
            paneKind: "browser",
            keepAlive: true,
          },
          linkHandler: {
            schemes: ["http", "https"],
            priority: 220,
            surfaces: ["chat", "report", "wiki", "composer"],
          },
          previewToolbarAction: true,
          wsChannels: ["stream"],
          managedRuntime: true,
        },
        settingsSchema: [],
      }),
      installed: enabled,
      enabled,
      status: enabled ? "active" : "not_installed",
      config: {},
      installedAt: NOW,
      updatedAt: NOW,
    };
  }

  function installShellMockFetch() {
    return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const rawUrl =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const pathname = new URL(rawUrl, "http://127.0.0.1:3900").pathname;

      if (pathname === "/api/auth/me") {
        return jsonResponse({ user: TEST_USER, producerMemberId: "m-owner" });
      }
      if (pathname === "/healthz") {
        return jsonResponse({ status: "ok", serverVersion: "0.8.1" });
      }
      if (pathname === "/api/projects") {
        return jsonResponse({ projects: [PROJECT_1, PROJECT_2] });
      }
      if (pathname === "/api/plugins") {
        return jsonResponse({ plugins: [makeBrowserPluginRecord(true)] });
      }
      if (pathname === "/api/studio/overview") {
        return jsonResponse({
          generatedAt: NOW,
          filter: "all",
          totals: {
            totalProjects: 2,
            activeProjects: 2,
            attentionProjects: 1,
            runningProjects: 0,
            runningAgents: 0,
            needsYou: 1,
            todaySpendUsd: 0,
            budgetRemainingPct: 100,
          },
          projects: [],
          needsYouWorkItems: [],
        });
      }
      if (pathname === "/api/dispatch/overview") {
        return jsonResponse({ projects: [], pendingDecisions: [] });
      }
      if (pathname === "/api/org/inbox") {
        return jsonResponse({
          memberId: "m-owner",
          needsYouItems: [
            {
              id: "ny-t1-1",
              source: "work_item",
              projectId: PROJECT_1.id,
              projectName: PROJECT_1.name,
              title: "待审批通知测试",
              summary: "验证铃铛未读红点",
              status: "waiting_for_user",
              createdAt: NOW,
            },
          ],
          assignedToMeItems: [],
          ownedByMeItems: [],
          unclaimedItems: [],
          unreadDecisions: 1,
          deliveries: [],
          directorDigests: [],
          pendingMemberProposals: [],
        });
      }
      if (pathname.endsWith("/dispatch")) {
        return jsonResponse({
          thread: {
            projectId: PROJECT_1.id,
            status: "idle",
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            activeGoal: "",
            latestDigest: "",
            lastError: null,
            createdAt: NOW,
            updatedAt: NOW,
          },
          messages: [],
          jobs: [],
          messagePagination: {
            totalCount: 0,
            hasMoreOlder: false,
            hasMoreNewer: false,
            oldestCursor: null,
            newestCursor: null,
          },
        });
      }
      return jsonResponse({
        orgSettings: { orgMode: "solo", autoCreateItemForL1Tickets: false },
        blockers: [],
        gates: [],
        chats: [],
        runners: [],
        locks: [],
        waitQueue: [],
        tokens: [],
        skills: [],
        roles: [],
        members: [],
        threads: [],
        templates: [],
        runs: [],
        discussions: [],
        users: [],
        plugins: [],
        items: [],
        tabs: [],
        spaces: [],
        running: false,
        pluginEnabled: true,
      });
    });
  }

  function makePartialStudio(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
    return {
      projects: [PROJECT_1, PROJECT_2],
      selectedProjectId: PROJECT_1.id,
      activeTab: "chat",
      projectViewMode: "overview",
      rightDockOpen: false,
      rightDockTabs: [],
      activeRightDockTab: null,
      activeRightDockTabId: null,
      rightDockWide: false,
      studioPlugins: [makeBrowserPluginRecord(true)],
      openRightDockPane: vi.fn(() => "rd-1"),
      openRightDock: vi.fn(),
      closeRightDock: vi.fn(),
      openSettings: vi.fn(),
      setActiveTab: vi.fn(),
      ...overrides,
    } as unknown as StudioContextValue;
  }

  describe("Track 1 · Icons, Integer Tokens & 1fe9316 CSS Invariants", () => {
    it("registers annotate, file-diff, at-sign, and layout-grid with toolbar 15px / 1.6 optical stroke", () => {
      for (const name of ["annotate", "file-diff", "at-sign", "layout-grid"] as const) {
        expect(STUDIO_ICON_REGISTRY[name], `icon ${name}`).toBeDefined();
        const { container, unmount } = render(<StudioIcon name={name} size="toolbar" />);
        const svg = container.querySelector("svg");
        expect(svg?.getAttribute("width")).toBe("15");
        expect(svg?.getAttribute("height")).toBe("15");
        expect(svg?.getAttribute("stroke-width")).toBe("1.6");
        unmount();
      }

      expect(ICON_SIZE_PX).toEqual({
        xs: 12,
        sm: 14,
        md: 16,
        lg: 20,
        xl: 24,
        "2xl": 32,
      });
      expect(TOOLBAR_ICON_SIZE_PX).toBe(15);
      expect(TOOLBAR_ICON_STROKE_WIDTH).toBe(1.6);
      expect(resolveIconPixelSize("toolbar")).toBe(15);
      expect(resolveOpticalStrokeWidth("regular", 15)).toBe(1.6);
    });

    it("keeps zero decimal/sub-11px font sizes, zero backdrop-filter, and 1fe9316 invariants across Track 1 files", () => {
      const trackedFiles = [
        "src/styles/multica-tokens.css",
        "src/index.css",
        "src/components/ui/Button.tsx",
        "src/components/ui/IconActionButton.tsx",
        "src/components/ui/FilterTrigger.tsx",
        "src/components/ui/QuietTabs.tsx",
        "src/components/ui/StudioTooltip.tsx",
        "src/components/ui/HighlightedText.tsx",
        "src/components/right-dock/RightDockUtilityCluster.tsx",
        "src/components/v3/shell/WorkspaceOutlet.tsx",
        "src/components/v3/overlays/CommandPalette.tsx",
        "src/components/MarkdownContent.tsx",
        "src/lib/markdown-plugins/builtin/MediaPlugin.tsx",
        "src/lib/markdown-plugins/builtin/AttachmentLinkPlugin.tsx",
      ];
      const decimalRe = /(?:text-\[|font-size\s*:\s*)\d+\.\d+px/;
      const sub11Re = /text-\[(?:[0-9]|10)px\]|font-size:\s*(?:[0-9]|10)px/;

      for (const rel of trackedFiles) {
        const content = fs.readFileSync(path.join(WEB_ROOT, rel), "utf8");
        expect(content, `${rel} decimal font`).not.toMatch(decimalRe);
        expect(content, `${rel} <11px font`).not.toMatch(sub11Re);
        expect(content, `${rel} backdrop-filter`).not.toMatch(/backdrop-filter\s*:/);
      }

      const pagesCss = fs.readFileSync(path.join(WEB_ROOT, "src/styles/v3/pages.css"), "utf8");
      const settingsCss = fs.readFileSync(path.join(WEB_ROOT, "src/styles/v3/settings.css"), "utf8");
      expect(pagesCss).toMatch(/\.gs-v3-page-tab\s*\{[^}]*font-size:\s*13px;/s);
      expect(settingsCss).toMatch(/\.gs-v3-login-tab\s*\{[^}]*font-size:\s*12px;/s);

      const indexCss = fs.readFileSync(path.join(WEB_ROOT, "src/index.css"), "utf8");
      expect(indexCss).toMatch(/html,\s*body,\s*#root\s*\{[^}]*overflow:\s*hidden\s*;/s);
      expect(indexCss).toMatch(/\.gs-main-canvas\s*\{[^}]*position:\s*relative\s*;/s);
      expect(indexCss).toMatch(/\.gs-switch-control\s*\{[^}]*position:\s*relative\s*;/s);
    });
  });

  describe("Track 1 · L1–L4 Icon-First Primitives", () => {
    it("renders IconActionButton in md (28×28 / 15px) & sm (24×24 / 14px) with aria-label, dotTone, and shortcut tooltip", async () => {
      const user = userEvent.setup();
      render(
        <div>
          <IconActionButton
            icon="globe"
            label="内置浏览器"
            shortcut="⌘⇧B"
            dotTone="success"
            dotTestId="iab-dot"
            tooltipDelayMs={0}
            testId="iab-md"
          />
          <IconActionButton
            icon="trash"
            label="删除"
            size="sm"
            tone="danger"
            testId="iab-sm"
          />
        </div>,
      );

      const mdBtn = screen.getByTestId("iab-md");
      expect(mdBtn).toHaveAttribute("aria-label", "内置浏览器");
      expect(mdBtn.className).toContain("h-[28px]");
      expect(mdBtn.className).toContain("w-[28px]");
      expect(mdBtn.querySelector("svg")?.getAttribute("width")).toBe("15");
      expect(screen.getByTestId("iab-dot")).toHaveAttribute("data-dot-tone", "success");

      await user.hover(mdBtn);
      const tip = await screen.findByRole("tooltip");
      expect(tip).toHaveTextContent("内置浏览器");
      expect(tip).toHaveTextContent("⌘⇧B");
      await user.unhover(mdBtn);

      const smBtn = screen.getByTestId("iab-sm");
      expect(smBtn.className).toContain("h-[24px]");
      expect(smBtn.className).toContain("w-[24px]");
      expect(smBtn.querySelector("svg")?.getAttribute("width")).toBe("14");
      expect(smBtn).toHaveAttribute("data-tone", "danger");
    });

    it("renders FilterTrigger with active dot, count, and non-nested sibling clear button", async () => {
      const user = userEvent.setup();
      const onClear = vi.fn();
      const { rerender } = render(
        <FilterTrigger label="筛选" testId="flt-btn" activeCount={0} onClear={onClear} />,
      );

      expect(screen.getByTestId("flt-btn")).toHaveAttribute("data-active", "false");
      expect(screen.queryByTestId("flt-btn-dot")).toBeNull();
      expect(screen.queryByTestId("flt-btn-clear")).toBeNull();

      rerender(<FilterTrigger label="筛选" testId="flt-btn" activeCount={2} onClear={onClear} />);
      const btn = screen.getByTestId("flt-btn");
      expect(btn).toHaveAttribute("data-active", "true");
      expect(btn).toHaveTextContent("筛选 · 2");
      expect(screen.getByTestId("flt-btn-dot")).toBeInTheDocument();
      const clearBtn = screen.getByTestId("flt-btn-clear");
      expect(btn.contains(clearBtn)).toBe(false);
      await user.click(clearBtn);
      expect(onClear).toHaveBeenCalledTimes(1);
    });

    it("renders QuietTabs underline & subtle variants with keyboard navigation", async () => {
      const onChange = vi.fn();
      const items = [
        { value: "overview" as const, label: "概览" },
        { value: "kanban" as const, label: "看板" },
        { value: "list" as const, label: "列表" },
      ];
      const { rerender } = render(
        <QuietTabs
          items={items}
          value="overview"
          onChange={onChange}
          ariaLabel="看板视图"
          testId="qt"
        />,
      );

      const overviewTab = screen.getByTestId("qt-overview");
      overviewTab.focus();
      fireEvent.keyDown(overviewTab, { key: "ArrowRight" });
      expect(onChange).toHaveBeenCalledWith("kanban");

      fireEvent.keyDown(overviewTab, { key: "End" });
      expect(onChange).toHaveBeenCalledWith("list");

      rerender(
        <QuietTabs
          variant="subtle"
          items={[
            { value: "chart", label: "图表" },
            { value: "source", label: "源码" },
          ]}
          value="source"
          onChange={onChange}
          ariaLabel="代码视图"
          testId="qt-sub"
        />,
      );
      expect(screen.getByTestId("qt-sub")).toHaveAttribute("data-variant", "subtle");
      expect(screen.getByTestId("qt-sub-source")).toHaveAttribute("aria-selected", "true");
    });

    it("keeps Button compatible with integer 12px sm size and dangerSolid opt-in", () => {
      render(
        <div>
          <Button variant="primary" size="md" testId="btn-pri">
            新建
          </Button>
          <Button variant="secondary" size="sm" testId="btn-sec">
            取消
          </Button>
          <Button variant="danger" dangerSolid size="lg" testId="btn-del">
            删除
          </Button>
        </div>,
      );
      expect(screen.getByTestId("btn-sec").className).toContain("text-[12px]");
      expect(screen.getByTestId("btn-sec").className).not.toContain("11.5px");
      expect(screen.getByTestId("btn-pri")).toHaveAttribute("data-variant", "primary");
      expect(screen.getByTestId("btn-del")).toHaveAttribute("data-danger-solid", "true");
    });

    it("highlights regex-special query substrings safely via HighlightedText", () => {
      render(<HighlightedText text="Price is (10+2) total" query="(10+2)" />);
      expect(screen.getByTestId("search-highlight")).toHaveTextContent("(10+2)");
    });
  });

  describe("Track 1 · RightDock Canonical Kernel, Scope Reconciliation, LRU-8 & LIFO Esc", () => {
    it("computes canonical singleton keys across all built-in pane kinds including knowledge_doc", () => {
      expect(resolveRightDockPaneScope("knowledge_doc")).toBe("project");
      expect(resolveRightDockPaneScope("game_preview")).toBe("project_synced");
      expect(resolveRightDockPaneScope("needs_you_queue")).toBe("global");
      expect(resolveRightDockPaneScope("browser")).toBe("utility");

      expect(
        resolveCanonicalSingletonKey("knowledge_doc", {
          projectId: "p1",
          path: "docs/design/GDD.md",
        }),
      ).toBe("kdoc:p1:docs/design/GDD.md");
      expect(
        resolveCanonicalSingletonKey("work_item", { projectId: "p1", itemId: "wi-9" }),
      ).toBe("wi:p1:wi-9");
      expect(
        resolveCanonicalSingletonKey("file_diff", {
          projectId: "p1",
          taskId: "t-1",
          filePath: "src/a.ts",
        }),
      ).toBe("diff:p1:t-1:src/a.ts");
      expect(
        resolveCanonicalSingletonKey("member_profile", { projectId: "p1", memberId: "m-2" }),
      ).toBe("member:p1:m-2");
      expect(
        resolveCanonicalSingletonKey("org_thread", { projectId: "p1", threadId: "th-1" }),
      ).toBe("thread:p1:th-1:root");
      expect(resolveCanonicalSingletonKey("browser", {})).toBe("browser:default");
      expect(resolveCanonicalSingletonKey("browser", { tabSlot: "docs" })).toBe("browser:docs");

      // Dedupes legacy caller singletonKey mismatches via canonical key
      const s1 = rightDockReducer(INITIAL_RIGHT_DOCK_STATE, {
        type: "open_pane",
        id: "t1",
        input: {
          kind: "work_item",
          singletonKey: "wi:wi-9",
          payload: { projectId: "p1", itemId: "wi-9" },
        },
        now: 1,
      });
      const s2 = rightDockReducer(s1, {
        type: "open_pane",
        id: "t2",
        input: {
          kind: "work_item",
          singletonKey: "legacy:other",
          payload: { projectId: "p1", itemId: "wi-9" },
        },
        now: 2,
      });
      expect(s2.tabs).toHaveLength(1);
      expect(s2.tabs[0]?.singletonKey).toBe("wi:p1:wi-9");
    });

    it("reconciles project scope on project switch: drops project tabs, keeps utility/global, syncs game_preview", () => {
      let state: RightDockState = INITIAL_RIGHT_DOCK_STATE;
      const opens: Array<{ id: string; kind: string; payload: Record<string, unknown>; title?: string }> = [
        { id: "k1", kind: "knowledge_doc", payload: { projectId: "p1", path: "docs/a.md" } },
        { id: "w1", kind: "work_item", payload: { projectId: "p1", itemId: "item-1" } },
        { id: "br", kind: "browser", payload: { url: "https://example.com" } },
        { id: "nq", kind: "needs_you_queue", payload: {} },
        { id: "gp", kind: "game_preview", payload: { projectId: "p1" }, title: "预览 · Alpha" },
      ];
      for (let i = 0; i < opens.length; i += 1) {
        const o = opens[i]!;
        state = rightDockReducer(state, {
          type: "open_pane",
          id: o.id,
          input: { kind: o.kind, payload: o.payload, title: o.title },
          now: i + 1,
        });
      }

      const switched = rightDockReducer(state, {
        type: "reconcile_project_scope",
        projectId: "p2",
        projectName: "Beta",
      });
      expect(switched.open).toBe(true);
      expect(switched.tabs.map((t) => t.id)).toEqual(["br", "nq", "gp"]);
      const previewTab = switched.tabs.find((t) => t.id === "gp");
      expect(previewTab?.payload.projectId).toBe("p2");
      expect(previewTab?.title).toBe("预览 · Beta");

      // Switching when ONLY project tabs exist closes the dock cleanly
      let onlyProj = rightDockReducer(INITIAL_RIGHT_DOCK_STATE, {
        type: "open_pane",
        id: "only-k",
        input: {
          kind: "knowledge_doc",
          payload: { projectId: "p1", path: "docs/spec.md" },
        },
        now: 1,
      });
      onlyProj = rightDockReducer(onlyProj, {
        type: "reconcile_project_scope",
        projectId: "p2",
        projectName: "Beta",
      });
      expect(onlyProj).toEqual(INITIAL_RIGHT_DOCK_STATE);
    });

    it("inserts chained child tabs right after active tab, enforces LRU cap of 8, and unwinds Escape in LIFO order", () => {
      let state = rightDockReducer(INITIAL_RIGHT_DOCK_STATE, {
        type: "open_pane",
        id: "tab-0",
        input: {
          kind: "task_report",
          payload: { projectId: "p1", taskId: "t0" },
        },
        now: 10,
      });
      state = rightDockReducer(state, {
        type: "open_pane",
        id: "tab-tail",
        input: {
          kind: "task_report",
          payload: { projectId: "p1", taskId: "tail" },
        },
        now: 11,
      });
      state = rightDockReducer(state, { type: "activate_tab", tabId: "tab-0", now: 12 });
      state = rightDockReducer(state, {
        type: "open_pane",
        id: "tab-child",
        input: {
          kind: "knowledge_doc",
          payload: { projectId: "p1", path: "docs/c.md" },
          fromRightDock: true,
        },
        now: 13,
      });
      expect(state.tabs.map((t) => t.id)).toEqual(["tab-0", "tab-child", "tab-tail"]);
      expect(state.tabs[1]?.parentTabId).toBe("tab-0");

      // Fill past MAX_RIGHT_DOCK_TABS (8) -> evicts oldest inactive project tab (tab-tail at ts=11)
      for (let i = 1; i <= 7; i += 1) {
        state = rightDockReducer(state, {
          type: "open_pane",
          id: `tab-fill-${i}`,
          input: {
            kind: "work_item",
            payload: { projectId: "p1", itemId: `w-${i}` },
          },
          now: 20 + i,
        });
      }
      expect(state.tabs.length).toBe(MAX_RIGHT_DOCK_TABS);
      expect(state.tabs.some((t) => t.id === "tab-tail")).toBe(false);
      expect(state.tabs.some((t) => t.id === "tab-fill-7")).toBe(true);

      // Full LIFO Escape order: overlay -> blur input -> pop chained child -> collapse dock
      resetBackOverlayRegistryForTests();
      const overlayClose = vi.fn();
      const unreg = registerBackOverlay("t1-overlay", overlayClose);

      expect(
        handleRightDockEscape({
          hasActiveOverlay: true,
          consumeOverlay: () => {
            overlayClose();
            unreg();
            return true;
          },
          dockOpen: true,
          popDockEscape: () => "collapse_dock",
        }),
      ).toBe("overlay");
      expect(overlayClose).toHaveBeenCalledTimes(1);

      const input = document.createElement("input");
      const blurSpy = vi.spyOn(input, "blur");
      expect(
        handleRightDockEscape({
          hasActiveOverlay: false,
          consumeOverlay: () => false,
          activeElement: input,
          dockOpen: true,
          popDockEscape: () => "collapse_dock",
        }),
      ).toBe("blur_input");
      expect(blurSpy).toHaveBeenCalledTimes(1);

      let stack = rightDockReducer(INITIAL_RIGHT_DOCK_STATE, {
        type: "open_pane",
        id: "parent",
        input: { kind: "work_item", payload: { projectId: "p1", itemId: "p" } },
        now: 1,
      });
      stack = rightDockReducer(stack, {
        type: "open_pane",
        id: "child",
        input: {
          kind: "knowledge_doc",
          payload: { projectId: "p1", path: "docs/p.md" },
          fromRightDock: true,
        },
        now: 2,
      });
      const afterPopChild = rightDockReducer(stack, { type: "pop_escape" });
      expect(afterPopChild.open).toBe(true);
      expect(afterPopChild.tabs.map((t) => t.id)).toEqual(["parent"]);
      expect(afterPopChild.activeTabId).toBe("parent");

      const afterCollapse = rightDockReducer(afterPopChild, { type: "pop_escape" });
      expect(afterCollapse.open).toBe(false);
      expect(afterCollapse.tabs).toHaveLength(1);
      expect(afterCollapse.lastCollapsedSnapshot?.activeTabId).toBe("parent");
    });

    it("routes external links via openExternalLink with openInNewTab and respects modifier/middle-click bypass", () => {
      const openPane = vi.fn(() => "tab-b");
      expect(
        openExternalLink("https://docs.example.com/a", "wiki", {
          event: { metaKey: true, button: 0 },
          openPane,
        }),
      ).toBe(false);
      expect(
        openExternalLink("https://docs.example.com/a", "wiki", {
          event: { ctrlKey: true, button: 0 },
          openPane,
        }),
      ).toBe(false);
      expect(
        openExternalLink("https://docs.example.com/a", "wiki", {
          event: { button: 1 },
          openPane,
        }),
      ).toBe(false);
      expect(openPane).not.toHaveBeenCalled();

      expect(
        openExternalLink("https://docs.example.com/a", "wiki", {
          event: { button: 0 },
          openPane,
        }),
      ).toBe(true);
      expect(openPane).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "browser",
          payload: expect.objectContaining({
            url: "https://docs.example.com/a",
            openInNewTab: true,
          }),
        }),
      );
    });

    it("formats and matches ⌘⇧B / Ctrl+Shift+B and ⌘. / Ctrl+. cross-platform shortcuts", () => {
      expect(formatBrowserShortcut({ isMac: true })).toBe("⌘⇧B");
      expect(formatBrowserShortcut({ isMac: false })).toBe("Ctrl+Shift+B");
      expect(formatRightDockShortcut({ isMac: true })).toBe("⌘.");
      expect(formatRightDockShortcut({ isMac: false })).toBe("Ctrl+.");
      expect(
        matchesBrowserShortcut({
          metaKey: true,
          ctrlKey: false,
          shiftKey: true,
          altKey: false,
          key: "B",
          code: "KeyB",
        }),
      ).toBe(true);
      expect(
        matchesRightDockShortcut({
          metaKey: false,
          ctrlKey: true,
          shiftKey: false,
          altKey: false,
          key: ".",
          code: "Period",
        }),
      ).toBe(true);
    });
  });

  describe("Track 1 · RightDockUtilityCluster & Markdown Interception", () => {
    afterEach(() => {
      clearPluginUtilityBadges();
      vi.restoreAllMocks();
    });

    it("renders collapsed single toggle with 5px neutral dot, hides when expanded, and exposes A-class + custom plugin tools on 36px RightDockToolRail", async () => {
      const user = userEvent.setup();
      defaultStudioToolPluginRegistry.register({
        id: "test.t1-utility",
        name: "测试插件工具",
        description: "验证动态插件入口",
        priority: 10,
        rightDockUtility: {
          id: "t1-custom",
          testId: "utility-custom",
          label: "自定义工具",
          icon: "wrench",
          paneKind: "t1_custom",
        },
      });
      const customPluginRecord: StudioPluginRecord = {
        manifest: StudioPluginManifestSchema.parse({
          id: "test.t1-utility",
          name: "测试插件工具",
          description: "验证动态插件入口",
          version: "1.0.0",
          author: "Test",
          icon: "wrench",
          kind: "tool",
          source: "local",
          engineTypes: [],
          capabilities: [],
          tags: [],
          priority: 10,
          defaultInstalled: true,
          defaultEnabled: true,
          removable: true,
          previewSubdirs: [],
          contributes: {
            sidebarNav: false,
            rightDockPanel: true,
            rightDockUtility: {
              id: "t1-custom",
              label: "自定义工具",
              icon: "wrench",
              priority: 10,
              paneKind: "t1_custom",
              keepAlive: false,
            },
            previewToolbarAction: false,
            wsChannels: [],
            managedRuntime: false,
          },
          settingsSchema: [],
        }),
        installed: true,
        enabled: true,
        status: "active",
        config: {},
        installedAt: NOW,
        updatedAt: NOW,
      };
      const studioPluginsWithCustom = [makeBrowserPluginRecord(true), customPluginRecord];
      const openRightDockPane = vi.fn(() => "rd-1");
      const openRightDock = vi.fn();
      const closeRightDock = vi.fn();

      try {
        const { rerender } = render(
          <StudioContext.Provider
            value={makePartialStudio({
              studioPlugins: studioPluginsWithCustom,
              openRightDockPane,
              openRightDock,
              closeRightDock,
            })}
          >
            <HeaderUtilityClusterProvider>
              <RightDockUtilityCluster />
              <RightDockUtilityCluster slotMode="shell-fallback" />
            </HeaderUtilityClusterProvider>
          </StudioContext.Provider>,
        );

        // Only inline cluster mounts; shell-fallback hides automatically; strictly 1 toggle button
        expect(screen.getAllByTestId("right-dock-utility-cluster")).toHaveLength(1);
        expect(screen.queryByTestId("header-tool-browser")).toBeNull();
        expect(screen.queryByTestId("header-tool-preview")).toBeNull();
        expect(screen.queryByTestId("header-tool-add-pane")).toBeNull();
        expect(screen.getByTestId("header-tool-dock-toggle")).toBeInTheDocument();
        await user.click(screen.getByTestId("header-tool-dock-toggle"));
        expect(openRightDock).toHaveBeenCalledTimes(1);

        // Expanded state with active browser + background preview -> hides Col 3 toggle and shows 36px tool rail with custom plugin
        act(() => {
          setPluginUtilityBadge(BUILTIN_BROWSER_PLUGIN_ID, { count: 1, tone: "warning" });
        });
        const { RightDockToolRail } = await import("../src/components/right-dock");
        rerender(
          <StudioContext.Provider
            value={makePartialStudio({
              studioPlugins: studioPluginsWithCustom,
              rightDockOpen: true,
              rightDockTabs: [
                {
                  id: "b1",
                  kind: "browser",
                  singletonKey: "browser:default",
                  payload: {},
                  openedAt: NOW,
                },
                {
                  id: "p1",
                  kind: "game_preview",
                  singletonKey: "game_preview",
                  payload: { projectId: PROJECT_1.id },
                  openedAt: NOW,
                },
              ],
              activeRightDockTab: {
                id: "b1",
                kind: "browser",
                singletonKey: "browser:default",
                payload: {},
                openedAt: NOW,
              },
              openRightDockPane,
              openRightDock,
              closeRightDock,
            })}
          >
            <HeaderUtilityClusterProvider>
              <RightDockUtilityCluster />
            </HeaderUtilityClusterProvider>
            <RightDockToolRail
              tabs={[
                {
                  id: "b1",
                  kind: "browser",
                  singletonKey: "browser:default",
                  payload: {},
                  openedAt: NOW,
                },
                {
                  id: "p1",
                  kind: "game_preview",
                  singletonKey: "game_preview",
                  payload: { projectId: PROJECT_1.id },
                  openedAt: NOW,
                },
              ]}
              activeTab={{
                id: "b1",
                kind: "browser",
                singletonKey: "browser:default",
                payload: {},
                openedAt: NOW,
              }}
              projectId={PROJECT_1.id}
              projectName={PROJECT_1.name}
              onOpenPane={openRightDockPane}
              onActivateTab={vi.fn()}
            />
          </StudioContext.Provider>,
        );

        expect(screen.queryByTestId("header-tool-dock-toggle")).toBeNull();
        const rail = screen.getByTestId("right-dock-tool-rail");
        expect(within(rail).getByTestId("right-dock-tool-rail-browser")).toHaveAttribute("data-active", "true");
        expect(within(rail).getByTestId("right-dock-tool-rail-preview")).toBeInTheDocument();
        expect(within(rail).getByTestId("right-dock-tool-rail-connectors")).toBeInTheDocument();
        expect(within(rail).getByTestId("right-dock-tool-rail-plugin-t1-custom")).toBeInTheDocument();
        expect(within(rail).queryByTestId("right-dock-tool-rail-trace")).toBeNull();
        await user.click(within(rail).getByTestId("right-dock-tool-rail-connectors"));
        expect(openRightDockPane).toHaveBeenCalledWith({
          kind: "connectors",
          payload: {},
        });
      } finally {
        defaultStudioToolPluginRegistry.unregister("test.t1-utility");
      }
    });

    it("intercepts external http(s) links, relative .md docs (knowledge_doc), and images on all surfaces while preserving Cmd/Ctrl+Click", () => {
      const openRightDockPane = vi.fn(() => "rd-x");
      const openExtSpy = vi.fn(() => true);
      const onOpenKnowledgeDoc = vi.fn();
      const dockCtx: RightDockActionsContextValue = {
        openRightDockPane,
        activateRightDockTab: vi.fn(),
        closeRightDockTab: vi.fn(),
        closeRightDock: vi.fn(),
        canHandleExternalLink: (url) => /^https?:\/\//i.test(url),
        openExternalLink: openExtSpy,
      };

      render(
        <RightDockActionsContext.Provider value={dockCtx}>
          <MarkdownContent
            content={[
              "[参考外链](https://example.org/spec)",
              "",
              "[设计规范](./arch.md)",
              "",
              "![预览图](https://example.org/shot.png)",
            ].join("\n")}
            context={{
              surface: "generic",
              projectId: "proj-one",
              docPath: "docs/design/index.md",
              onOpenKnowledgeDoc,
            }}
          />
        </RightDockActionsContext.Provider>,
      );

      const extLink = screen.getByRole("link", { name: "参考外链" });
      expect(extLink).toHaveAttribute("data-right-dock-browser-link", "true");
      fireEvent.click(extLink);
      expect(openExtSpy).toHaveBeenCalledWith("https://example.org/spec", "generic");

      openExtSpy.mockClear();
      const bypassed = fireEvent.click(extLink, { ctrlKey: true });
      expect(bypassed).toBe(true);
      expect(openExtSpy).not.toHaveBeenCalled();

      const mdLink = screen.getByTestId("markdown-wiki-doc-link");
      fireEvent.click(mdLink);
      expect(openRightDockPane).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "knowledge_doc",
          payload: expect.objectContaining({
            projectId: "proj-one",
            path: "docs/design/arch.md",
          }),
        }),
      );

      fireEvent.click(mdLink, { metaKey: true });
      expect(onOpenKnowledgeDoc).toHaveBeenCalledWith("docs/design/arch.md");

      const img = screen.getByAltText("预览图");
      fireEvent.click(img);
      expect(openRightDockPane).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "image_viewer",
          payload: expect.objectContaining({
            src: "https://example.org/shot.png",
          }),
        }),
      );
    });
  });

  describe("Track 1 · AppShell Integration: Footer Bell, Preview Center-Only, ⌘⇧B & CommandPalette", () => {
    const originalWs = globalThis.WebSocket;
    const originalWidth = window.innerWidth;

    beforeEach(() => {
      window.localStorage.clear();
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: 1440,
      });
      globalThis.WebSocket = QuietWebSocket as unknown as typeof WebSocket;
    });

    afterEach(() => {
      globalThis.WebSocket = originalWs;
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: originalWidth,
      });
      vi.restoreAllMocks();
    });

    it("renders footer bell with brand dot (no numeric badge) in expanded & collapsed rails, keeps sidebar preview center-only, and opens browser via ⌘⇧B", async () => {
      installShellMockFetch();
      const user = userEvent.setup();
      render(
        <ToastProvider>
          <App />
        </ToastProvider>,
      );

      const rail = await screen.findByTestId("primary-icon-rail");
      expect(within(rail).queryByTestId("v1-footer-notifications-btn")).toBeNull();
      expect(within(rail).queryByTestId("rail-tool-browser")).toBeNull();
      expect(within(rail).queryByTestId("rail-tool-trace")).toBeNull();
      expect(within(rail).queryByTestId("v1-footer-settings-btn")).toBeNull();
      expect(within(rail).queryByTestId("rail-expand-toggle")).toBeNull();
      expect(within(rail).getByTestId("col1-resize-handle")).toBeInTheDocument();

      // Left sidebar preview switches center ONLY (does NOT open right dock)
      const navPreview = screen.getByTestId("v1-nav-preview");
      await user.click(navPreview);
      await waitFor(() => {
        expect(navPreview).toHaveAttribute("data-active", "true");
      });
      expect(navPreview).not.toHaveAttribute("data-dock-open");
      expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();

      // Switch to single project so Team domain exposes project-view-tab-skills in Col 2; Col 2 stays pinned (R5 non-collapsible)
      await user.click(await screen.findByTestId("project-switcher-trigger"));
      await user.click(await screen.findByTestId("project-switcher-item-proj-one"));
      await user.click(screen.getByTestId("project-view-tab-team"));
      expect(await screen.findByTestId("project-view-tab-skills")).toBeInTheDocument();
      expect(screen.queryByTestId("sidebar-collapse-button")).toBeNull();
      expect(screen.getByTestId("account-menu-trigger")).toBeInTheDocument();
      expect(screen.getByTestId("col2-domain-host")).toBeInTheDocument();

      // ⌘⇧B opens RightDock browser pane
      fireEvent.keyDown(window, { key: "B", metaKey: true, shiftKey: true });
      const drawer = await screen.findByTestId("execution-inspector-drawer");
      expect(drawer).toHaveAttribute("data-active-pane-kind", "browser");

      // CommandPalette includes browser / notifications / connectors / trace and drops dead routes
      fireEvent.keyDown(window, { key: "k", metaKey: true });
      const palette = await screen.findByTestId("command-palette-dialog");
      expect(within(palette).getByTestId("palette-item-dock-browser")).toBeInTheDocument();
      expect(within(palette).getByTestId("palette-item-action-notifications")).toBeInTheDocument();
      expect(within(palette).getByTestId("palette-item-dock-connectors")).toBeInTheDocument();
      expect(within(palette).queryByTestId("palette-item-dock-trace")).toBeNull();
      expect(within(palette).queryByTestId("palette-item-board")).toBeNull();
      expect(within(palette).queryByTestId("palette-item-chats")).toBeNull();
      expect(within(palette).queryByTestId("palette-item-dashboard")).toBeNull();
    });
  });

  describe("v8 Wave 0 W4a · WorkspaceV3 routing & openBlocker fix", () => {
    it("routes reports to work domain, docs always to knowledge, consumes enterProjectBoard itemId+subTab, and opens dag_task for blockers", async () => {
      expect(deriveActiveDomain("chat", "reports")).toBe("work");
      expect(deriveActiveDomain("chat", "knowledge")).toBe("docs");

      const openProjectView = vi.fn();
      const openRightDockPane = vi.fn(() => "rd-blk");
      const mockStudio = makePartialStudio({
        openProjectView,
        openRightDockPane,
        inbox: {
          blockers: [
            {
              id: "blk-1",
              projectId: PROJECT_1.id,
              taskId: "dag-task-1",
              taskTitle: "DAG 阻塞",
              detailMd: "等待依赖",
              createdAt: NOW,
            },
          ],
          gates: [],
        } as unknown as StudioContextValue["inbox"],
      });

      let captured!: ReturnType<typeof useWorkspaceV3>;
      function Probe() {
        captured = useWorkspaceV3();
        return null;
      }

      render(
        <StudioContext.Provider value={mockStudio}>
          <WorkspaceV3Provider>
            <Probe />
          </WorkspaceV3Provider>
        </StudioContext.Provider>,
      );

      act(() => {
        captured.setActiveDomain("docs");
      });
      expect(openProjectView).toHaveBeenCalledWith(PROJECT_1.id, "knowledge", {
        navigationMode: "peer",
      });

      act(() => {
        captured.enterProjectBoard(PROJECT_1.id, {
          itemId: "wi-9",
          subTab: "report",
          view: "kanban",
        });
      });
      expect(captured.selectedWorkItemId).toBe("wi-9");
      expect(captured.selectedWorkDetailSubTab).toBe("report");
      expect(openProjectView).toHaveBeenCalledWith(PROJECT_1.id, "board", {
        navigationMode: "drill",
      });

      const blockerItem = captured.needsYouItems.find((i) => i.id === "blocker:blk-1");
      expect(blockerItem).toBeDefined();
      act(() => {
        blockerItem!.respond("open");
      });
      expect(openRightDockPane).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "dag_task",
          payload: { projectId: PROJECT_1.id, taskId: "dag-task-1" },
        }),
      );
    });
  });

  describe("v8 Wave 2A · Wave 2B thin state contract (tasks/board split & all-projects scope)", () => {
    beforeEach(() => {
      window.localStorage.clear();
    });

    it("supports tasks/board ActiveDomainV5 compat, enterProjectTasks/enterProjectBoard Col 2 auto-collapse/restore, and domain-preserving scope switching", () => {
      expect(normalizeActiveDomainV5("work")).toBe("tasks");
      expect(normalizeActiveDomainV5("board")).toBe("board");
      expect(normalizeActiveDomainV5("tasks")).toBe("tasks");
      expect(deriveActiveDomain("chat", "reports")).toBe("work");
      expect(deriveActiveDomain("chat", "board", "tasks")).toBe("tasks");
      expect(deriveActiveDomain("chat", "board", "board")).toBe("board");

      const openProjectView = vi.fn();
      const setSelectedProjectId = vi.fn();
      const setCol2Open = vi.fn();
      const switchProjectPreservingView = vi.fn();
      let currentTab: StudioContextValue["activeTab"] = "triage";
      let currentViewMode: StudioContextValue["projectViewMode"] = "overview";
      let currentCol2Open = true;

      const makeDynamicStudio = () =>
        makePartialStudio({
          activeTab: currentTab,
          projectViewMode: currentViewMode,
          col2Open: currentCol2Open,
          setCol2Open: (next: boolean | ((prev: boolean) => boolean)) => {
            const resolved = typeof next === "function" ? next(currentCol2Open) : next;
            currentCol2Open = resolved;
            setCol2Open(resolved);
          },
          openProjectView: (pid, mode, opts) => {
            currentTab = "chat";
            currentViewMode = mode;
            openProjectView(pid, mode, opts);
          },
          setSelectedProjectId,
          switchProjectPreservingView,
        });

      let captured!: ReturnType<typeof useWorkspaceV3>;
      function Probe() {
        captured = useWorkspaceV3();
        return null;
      }

      const { rerender } = render(
        <StudioContext.Provider value={makeDynamicStudio()}>
          <WorkspaceV3Provider>
            <Probe />
          </WorkspaceV3Provider>
        </StudioContext.Provider>,
      );

      const sync = () =>
        rerender(
          <StudioContext.Provider value={makeDynamicStudio()}>
            <WorkspaceV3Provider>
              <Probe />
            </WorkspaceV3Provider>
          </StudioContext.Provider>,
        );

      // 1. selectAllProjectsScope in inbox preserves inbox domain
      expect(captured.isAllProjectsScope).toBe(false);
      expect(captured.activeDomain).toBe("inbox");
      act(() => {
        captured.selectAllProjectsScope();
      });
      expect(captured.isAllProjectsScope).toBe(true);
      expect(captured.activeDomain).toBe("inbox");

      // 2. selectSingleProjectScope in inbox keeps inbox activeTab & updates selectedProjectId
      act(() => {
        captured.selectSingleProjectScope(PROJECT_2.id);
      });
      expect(captured.isAllProjectsScope).toBe(false);
      expect(captured.activeDomain).toBe("inbox");
      expect(setSelectedProjectId).toHaveBeenCalledWith(PROJECT_2.id);

      // 3. enterProjectBoard sets activeDomain = "board" without mutating col2Open (R5: full-width declaratively)
      act(() => {
        captured.enterProjectBoard(PROJECT_1.id, { view: "kanban" });
      });
      sync();
      expect(captured.activeDomain).toBe("board");
      expect(setCol2Open).not.toHaveBeenCalledWith(false);
      expect(currentCol2Open).toBe(true);

      // 4. selectAllProjectsScope while in board preserves board domain
      act(() => {
        captured.selectAllProjectsScope();
      });
      expect(captured.isAllProjectsScope).toBe(true);
      expect(captured.activeDomain).toBe("board");

      // 5. enterProjectTasks restores Col 2 and applies itemId + subTab
      act(() => {
        captured.enterProjectTasks(PROJECT_1.id, {
          itemId: "wi-2b",
          subTab: "report",
        });
      });
      sync();
      expect(captured.activeDomain).toBe("tasks");
      expect(captured.selectedWorkItemId).toBe("wi-2b");
      expect(captured.selectedWorkDetailSubTab).toBe("report");
      expect(currentCol2Open).toBe(true);
      expect(openProjectView).toHaveBeenCalledWith(PROJECT_1.id, "board", {
        navigationMode: "drill",
      });
      // R2: enterProjectTasks stays inline in All Projects scope until explicit switcher exit
      expect(captured.isAllProjectsScope).toBe(true);

      // 6. selectAllProjectsScope preserves comm and team domains too
      act(() => {
        captured.selectSingleProjectScope(PROJECT_1.id);
      });
      sync();
      expect(captured.isAllProjectsScope).toBe(false);
      act(() => {
        captured.setActiveDomain("comm", { projectId: PROJECT_1.id });
      });
      sync();
      expect(captured.activeDomain).toBe("comm");
      act(() => {
        captured.selectAllProjectsScope();
      });
      expect(captured.isAllProjectsScope).toBe(true);
      expect(captured.activeDomain).toBe("comm");

      act(() => {
        captured.setActiveDomain("team", { projectId: PROJECT_1.id });
      });
      sync();
      expect(captured.activeDomain).toBe("team");
      act(() => {
        captured.selectAllProjectsScope();
      });
      expect(captured.isAllProjectsScope).toBe(true);
      expect(captured.activeDomain).toBe("team");
    });
  });
});

describe("[ui-v3-primitives]", () => {
  const WEB_ROOT = path.resolve(__dirname, "..");

  const UI_DIR = path.join(WEB_ROOT, "src/components/ui");

  const V3_PRIMITIVE_FILES = [
    "Button",
    "Dialog",
    "Sheet",
    "Menu",
    "ActionSheet",
    "Card",
    "Badge",
    "StatusDot",
    "ProgressBar",
    "Skeleton",
    "EmptyState",
    "ErrorState",
    "Toast",
    "ConfirmDialog",
  ] as const;

  function setViewportWidth(width: number) {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: width,
    });
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
  }

  beforeEach(() => {
    resetBackOverlayRegistryForTests();
    setViewportWidth(1440);
  });

  afterEach(() => {
    vi.useRealTimers();
    resetBackOverlayRegistryForTests();
  });

  describe("Button / IconButton", () => {
    it("maps variants onto the shared flat button classes and fixed 24/28/32 heights", () => {
      render(
        <div>
          <Button variant="primary" size="sm">主要</Button>
          <Button variant="ghost" size="md">幽灵</Button>
          <Button variant="danger" size="lg">删除</Button>
          <Button variant="warning">警告</Button>
          <Button variant="success">成功</Button>
          <Button variant="secondary">次要</Button>
          <Button>默认</Button>
        </div>,
      );
      const primary = screen.getByRole("button", { name: "主要" });
      expect(primary).toHaveClass("gs-btn-primary", "h-[24px]");
      expect(primary).toHaveAttribute("data-size", "sm");
      expect(primary).toHaveAttribute("type", "button");
      expect(screen.getByRole("button", { name: "幽灵" })).toHaveClass("gs-btn-ghost", "h-[28px]");
      expect(screen.getByRole("button", { name: "删除" })).toHaveClass("gs-btn-danger", "h-[32px]");
      expect(screen.getByRole("button", { name: "警告" })).toHaveClass("gs-btn-warning");
      expect(screen.getByRole("button", { name: "成功" })).toHaveClass("gs-btn-success");
      const secondary = screen.getByRole("button", { name: "次要" });
      expect(secondary).toHaveAttribute("data-variant", "secondary");
      expect(secondary.className).not.toContain("gs-ring-hairline");
      expect(secondary.className).toContain("border-0");
      expect(screen.getByRole("button", { name: "默认" })).toHaveAttribute("data-variant", "ghost");
    });

    it("disables interaction and exposes aria-busy while loading", () => {
      const onClick = vi.fn();
      render(
        <Button loading onClick={onClick}>
          保存
        </Button>,
      );
      const btn = screen.getByRole("button", { name: /保存/ });
      expect(btn).toBeDisabled();
      expect(btn).toHaveAttribute("aria-busy", "true");
      fireEvent.click(btn);
      expect(onClick).not.toHaveBeenCalled();
    });

    it("renders a square IconButton with a required accessible label", () => {
      render(<IconButton icon="more-horizontal" label="更多操作" size="md" />);
      const btn = screen.getByRole("button", { name: "更多操作" });
      expect(btn).toHaveClass("w-[28px]", "h-[28px]");
      expect(btn.querySelector("svg[data-studio-icon]")).not.toBeNull();
    });
  });

  describe("Dialog", () => {
    function DialogHarness({ onClose }: { onClose?: () => void }) {
      const [open, setOpen] = useState(true);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            打开
          </button>
          <Dialog
            open={open}
            onClose={() => {
              setOpen(false);
              onClose?.();
            }}
            title="新建工作项"
            description="填写标题"
            testId="demo-dialog"
            footer={<Button>提交</Button>}
          >
            <input aria-label="标题" />
          </Dialog>
        </>
      );
    }

    it("renders an aria-modal dialog labelled by its title in desktop presentation", () => {
      render(<DialogHarness />);
      const dialog = screen.getByRole("dialog", { name: "新建工作项" });
      expect(dialog).toHaveAttribute("aria-modal", "true");
      expect(dialog).toHaveAttribute("data-presentation", "dialog");
      expect(dialog).toHaveAccessibleDescription("填写标题");
    });

    it("closes on Escape and releases its back-overlay registration", () => {
      const onClose = vi.fn();
      render(<DialogHarness onClose={onClose} />);
      expect(hasActiveBackOverlay()).toBe(true);
      fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(hasActiveBackOverlay()).toBe(false);
    });

    it("is consumed by hardware/browser back through the LIFO back-overlay registry", () => {
      const onClose = vi.fn();
      render(<DialogHarness onClose={onClose} />);
      let consumed = false;
      act(() => {
        consumed = consumeTopBackOverlay();
      });
      expect(consumed).toBe(true);
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(hasActiveBackOverlay()).toBe(false);
    });

    it("traps focus within the dialog and restores focus to the opener on close", () => {
      render(<DialogHarness />);
      const dialog = screen.getByRole("dialog");
      expect(dialog.contains(document.activeElement)).toBe(true);
      const focusables = within(dialog).getAllByRole("button");
      const last = focusables[focusables.length - 1];
      act(() => last.focus());
      fireEvent.keyDown(last, { key: "Tab" });
      expect(dialog.contains(document.activeElement)).toBe(true);
      expect(document.activeElement).not.toBe(last);
    });

    it("closes on scrim click unless dismissOnScrim is false", () => {
      const onClose = vi.fn();
      const { rerender } = render(
        <Dialog open onClose={onClose} title="T" dismissOnScrim={false}>
          x
        </Dialog>,
      );
      fireEvent.mouseDown(screen.getByTestId("ui-overlay-scrim"));
      expect(onClose).not.toHaveBeenCalled();
      rerender(
        <Dialog open onClose={onClose} title="T">
          x
        </Dialog>,
      );
      fireEvent.mouseDown(screen.getByTestId("ui-overlay-scrim"));
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("automatically presents as a bottom Sheet when innerWidth < 1024", () => {
      setViewportWidth(390);
      render(
        <Dialog open onClose={() => {}} title="移动弹层">
          内容
        </Dialog>,
      );
      const dialog = screen.getByRole("dialog", { name: "移动弹层" });
      expect(dialog).toHaveAttribute("data-presentation", "sheet");
    });

    it("only the top-most stacked dialog reacts to Escape", () => {
      const outerClose = vi.fn();
      const innerClose = vi.fn();
      render(
        <>
          <Dialog open onClose={outerClose} title="外层">
            a
          </Dialog>
          <Dialog open onClose={innerClose} title="内层">
            b
          </Dialog>
        </>,
      );
      fireEvent.keyDown(document.body, { key: "Escape" });
      expect(innerClose).toHaveBeenCalledTimes(1);
      expect(outerClose).not.toHaveBeenCalled();
    });
  });

  describe("Sheet", () => {
    it("exposes the 1024px breakpoint constant", () => {
      expect(SHEET_BREAKPOINT_PX).toBe(1024);
    });

    it("renders a bottom sheet with drag handle and registers a back overlay", () => {
      setViewportWidth(390);
      const onClose = vi.fn();
      render(
        <Sheet open onClose={onClose} title="额度" testId="quota-sheet">
          <p>本周 62%</p>
        </Sheet>,
      );
      const sheet = screen.getByRole("dialog", { name: "额度" });
      expect(sheet).toHaveAttribute("data-presentation", "sheet");
      expect(sheet).toHaveAttribute("data-testid", "quota-sheet");
      expect(screen.getByTestId("ui-sheet-handle")).toBeInTheDocument();
      expect(hasActiveBackOverlay()).toBe(true);
      fireEvent.keyDown(sheet, { key: "Escape" });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("supports a full-screen variant for mobile right-dock viewers", () => {
      render(
        <Sheet open onClose={() => {}} title="任务详情" variant="full">
          x
        </Sheet>,
      );
      expect(screen.getByRole("dialog")).toHaveAttribute("data-sheet-variant", "full");
    });

    it("renders nothing when closed", () => {
      render(
        <Sheet open={false} onClose={() => {}} title="x">
          y
        </Sheet>,
      );
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(hasActiveBackOverlay()).toBe(false);
    });
  });

  describe("Menu / ActionSheet (shared MenuItem[] source)", () => {
    const onPin = vi.fn();
    const onMute = vi.fn();
    const onRemove = vi.fn();
    const items: MenuItem[] = [
      { id: "pin", label: "置顶", icon: "bookmark-plus", onSelect: onPin },
      { id: "mute", label: "静音", disabled: true, onSelect: onMute },
      { id: "remove", label: "移出项目", tone: "danger", dividerBefore: true, onSelect: onRemove },
    ];

    beforeEach(() => {
      onPin.mockReset();
      onMute.mockReset();
      onRemove.mockReset();
    });

    it("renders a role=menu with menuitems and supports arrow-key navigation + Enter", () => {
      const onClose = vi.fn();
      render(<Menu open items={items} onClose={onClose} anchorPoint={{ x: 20, y: 20 }} ariaLabel="成员操作" />);
      const menu = screen.getByRole("menu", { name: "成员操作" });
      const menuItems = within(menu).getAllByRole("menuitem");
      expect(menuItems).toHaveLength(3);
      expect(menuItems[1]).toHaveAttribute("aria-disabled", "true");
      expect(document.activeElement).toBe(menuItems[0]);
      fireEvent.keyDown(menu, { key: "ArrowDown" });
      expect(document.activeElement).toBe(menuItems[2]);
      fireEvent.keyDown(menu, { key: "Enter" });
      expect(onRemove).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalled();
      expect(menuItems[2]).toHaveAttribute("data-tone", "danger");
    });

    it("closes on Escape and ignores clicks on disabled items", () => {
      const onClose = vi.fn();
      render(<Menu open items={items} onClose={onClose} anchorPoint={{ x: 0, y: 0 }} />);
      fireEvent.click(screen.getByRole("menuitem", { name: "静音" }));
      expect(onMute).not.toHaveBeenCalled();
      fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    function TriggerHarness() {
      const trigger = useMenuTrigger({ items, ariaLabel: "成员操作" });
      return (
        <div>
          <div data-testid="member-row" {...trigger.contextTriggerProps}>
            周程序
          </div>
          <button type="button" aria-label="更多" {...trigger.moreButtonProps}>
            ⋯
          </button>
          {trigger.menu}
        </div>
      );
    }

    it("opens the same menu from right-click and from the ⋯ button on desktop", () => {
      render(<TriggerHarness />);
      fireEvent.contextMenu(screen.getByTestId("member-row"), { clientX: 40, clientY: 60 });
      expect(screen.getByRole("menu", { name: "成员操作" })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("menuitem", { name: "置顶" }));
      expect(onPin).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("menu")).toBeNull();

      const more = screen.getByRole("button", { name: "更多" });
      expect(more).toHaveAttribute("aria-haspopup", "menu");
      fireEvent.click(more);
      expect(more).toHaveAttribute("aria-expanded", "true");
      expect(screen.getAllByRole("menuitem")).toHaveLength(3);
    });

    it("opens an ActionSheet with the same items on long-press in compact viewports", () => {
      vi.useFakeTimers();
      setViewportWidth(390);
      render(<TriggerHarness />);
      const row = screen.getByTestId("member-row");
      fireEvent.pointerDown(row, { clientX: 10, clientY: 10, pointerType: "touch" });
      act(() => {
        vi.advanceTimersByTime(600);
      });
      const sheet = screen.getByRole("dialog", { name: "成员操作" });
      expect(sheet).toHaveAttribute("data-presentation", "sheet");
      expect(within(sheet).getAllByRole("menuitem")).toHaveLength(3);
    });

    it("cancels long-press when the pointer is released early", () => {
      vi.useFakeTimers();
      setViewportWidth(390);
      render(<TriggerHarness />);
      const row = screen.getByTestId("member-row");
      fireEvent.pointerDown(row, { clientX: 10, clientY: 10, pointerType: "touch" });
      act(() => {
        vi.advanceTimersByTime(200);
      });
      fireEvent.pointerUp(row);
      act(() => {
        vi.advanceTimersByTime(800);
      });
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("ActionSheet renders items plus a cancel row and selects via click", () => {
      const onClose = vi.fn();
      render(<ActionSheet open title="成员操作" items={items} onClose={onClose} />);
      fireEvent.click(screen.getByRole("menuitem", { name: "移出项目" }));
      expect(onRemove).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "取消" }));
      expect(onClose).toHaveBeenCalledTimes(2);
    });
  });

  describe("Card / Badge / CountBadge / StatusDot / ProgressBar", () => {
    it("renders Card variants with token-only surfaces", () => {
      render(
        <Card testId="pulse-card" interactive selected padding="md">
          卡片
        </Card>,
      );
      const card = screen.getByTestId("pulse-card");
      expect(card).toHaveAttribute("data-selected", "true");
      expect(card).toHaveAttribute("data-interactive", "true");
      expect(card.className).toMatch(/var\(--gs-/);
    });

    it("renders Badge tones without info palette", () => {
      render(
        <div>
          <Badge tone="warning">待拍板</Badge>
          <Badge tone="accent">重点</Badge>
          <Badge>默认</Badge>
        </div>,
      );
      expect(screen.getByText("待拍板")).toHaveClass("gs-badge", "gs-badge-warning");
      expect(screen.getByText("默认")).toHaveClass("gs-badge-neutral");
      expect(screen.getByText("重点")).toHaveAttribute("data-tone", "accent");
    });

    it("caps CountBadge at 99+ and hides zero unless showZero", () => {
      const { rerender } = render(<CountBadge count={143} label="待拍板" />);
      expect(screen.getByText("99+")).toHaveAttribute("aria-label", "待拍板 143");
      rerender(<CountBadge count={0} label="待拍板" />);
      expect(screen.queryByText("0")).toBeNull();
      rerender(<CountBadge count={0} label="待拍板" showZero />);
      expect(screen.getByText("0")).toBeInTheDocument();
    });

    it("renders StatusDot via shared gs-dot classes, clamped to <= 8px", () => {
      render(<StatusDot tone="success" size={12} label="运行中" pulse />);
      const dot = screen.getByRole("img", { name: "运行中" });
      expect(dot).toHaveClass("gs-dot", "gs-dot-success", "gs-dot-breathe");
      expect(dot.style.width).toBe("8px");
      expect(dot.style.height).toBe("8px");
    });

    it("renders ProgressBar with progressbar semantics, clamped width, and theme-aware track contrast token", () => {
      render(<ProgressBar value={140} label="里程碑进度" tone="accent" />);
      const bar = screen.getByRole("progressbar", { name: "里程碑进度" });
      expect(bar).toHaveAttribute("aria-valuenow", "100");
      expect(bar).toHaveAttribute("aria-valuemin", "0");
      expect(bar).toHaveAttribute("aria-valuemax", "100");
      expect(bar.style.backgroundColor).toContain("--gs-progress-track-bg");
      expect(bar.style.backgroundColor).toContain("13%");
      expect(screen.getByTestId("ui-progress-fill").style.width).toBe("100%");

      const layoutCss = fs.readFileSync(
        path.join(WEB_ROOT, "src/styles/layout-3plus1.css"),
        "utf8",
      );
      expect(layoutCss).toContain("--gs-progress-track-bg:");
      expect(layoutCss).toMatch(/html\[data-theme="dark"\][\s\S]*?--gs-progress-track-bg:[^;]*17%/);
    });
  });

  describe("Skeleton / EmptyState / ErrorState", () => {
    it("renders aria-hidden skeleton lines", () => {
      render(
        <div data-testid="wrap">
          <Skeleton variant="circle" width={28} height={28} />
          <SkeletonText lines={3} />
        </div>,
      );
      const wrap = screen.getByTestId("wrap");
      const blocks = wrap.querySelectorAll("[data-skeleton]");
      expect(blocks.length).toBe(4);
      for (const b of Array.from(blocks)) {
        expect(b).toHaveAttribute("aria-hidden", "true");
      }
    });

    it("renders EmptyState with title, description and primary action", () => {
      const onCreate = vi.fn();
      render(
        <EmptyState
          testId="groups-empty"
          icon="users"
          title="还没有创建群聊"
          description="所有项目默认不建群，可随时新建"
          primaryAction={{ label: "+ 新建群聊", onClick: onCreate }}
        />,
      );
      expect(screen.getByTestId("groups-empty")).toBeInTheDocument();
      expect(screen.getByText("还没有创建群聊")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "+ 新建群聊" }));
      expect(onCreate).toHaveBeenCalledTimes(1);
    });

    it("renders ErrorState with alert role and retry callback", () => {
      const onRetry = vi.fn();
      render(<ErrorState message="服务端暂不可用" details="ECONNREFUSED" onRetry={onRetry} />);
      const alert = screen.getByRole("alert");
      expect(within(alert).getByText("加载失败")).toBeInTheDocument();
      expect(within(alert).getByText("服务端暂不可用")).toBeInTheDocument();
      fireEvent.click(within(alert).getByRole("button", { name: "重试" }));
      expect(onRetry).toHaveBeenCalledTimes(1);
    });
  });

  describe("Toast", () => {
    function Pusher({ label = "推送" }: { label?: string }) {
      const toast = useToast();
      return (
        <>
          <button
            type="button"
            onClick={() => {
              toast.show({ title: `消息 ${Date.now()}`, tone: "success" });
            }}
          >
            {label}
          </button>
          <button type="button" onClick={() => toast.show({ title: "常驻", durationMs: 0 })}>
            常驻
          </button>
          <button type="button" onClick={() => toast.error("出错了")}>
            错误
          </button>
        </>
      );
    }

    it("auto-dismisses after the configured duration", () => {
      vi.useFakeTimers();
      render(
        <ToastProvider defaultDurationMs={3000}>
          <Pusher />
        </ToastProvider>,
      );
      fireEvent.click(screen.getByRole("button", { name: "推送" }));
      expect(screen.getAllByTestId("ui-toast")).toHaveLength(1);
      act(() => {
        vi.advanceTimersByTime(2900);
      });
      expect(screen.getAllByTestId("ui-toast")).toHaveLength(1);
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(screen.queryAllByTestId("ui-toast")).toHaveLength(0);
    });

    it("keeps sticky toasts (durationMs: 0) until dismissed", () => {
      vi.useFakeTimers();
      render(
        <ToastProvider>
          <Pusher />
        </ToastProvider>,
      );
      fireEvent.click(screen.getByRole("button", { name: "常驻" }));
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      const toast = screen.getByTestId("ui-toast");
      fireEvent.click(within(toast).getByRole("button", { name: "关闭通知" }));
      expect(screen.queryAllByTestId("ui-toast")).toHaveLength(0);
    });

    it("enforces the stack limit by dropping the oldest toasts", () => {
      vi.useFakeTimers();
      render(
        <ToastProvider maxVisible={3}>
          <Pusher />
        </ToastProvider>,
      );
      const btn = screen.getByRole("button", { name: "推送" });
      for (let i = 0; i < 5; i += 1) {
        act(() => {
          vi.advanceTimersByTime(1);
        });
        fireEvent.click(btn);
      }
      expect(screen.getAllByTestId("ui-toast")).toHaveLength(3);
      expect(screen.getByTestId("ui-toast-viewport")).toHaveAttribute("data-max-visible", "3");
    });

    it("uses role=alert for error toasts and role=status otherwise", () => {
      render(
        <ToastProvider>
          <Pusher />
        </ToastProvider>,
      );
      fireEvent.click(screen.getByRole("button", { name: "错误" }));
      expect(screen.getByRole("alert")).toHaveTextContent("出错了");
    });

    it("degrades to a no-op API outside of ToastProvider instead of crashing", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      render(<Pusher />);
      fireEvent.click(screen.getByRole("button", { name: "推送" }));
      expect(screen.queryAllByTestId("ui-toast")).toHaveLength(0);
      warn.mockRestore();
    });
  });

  describe("ConfirmDialog", () => {
    it("keeps confirm disabled until the typed name matches exactly", () => {
      const onConfirm = vi.fn();
      render(
        <ConfirmDialog
          open
          title="删除项目"
          description="此操作不可撤销"
          confirmLabel="永久删除"
          tone="danger"
          requireTypedText="星际幸存者"
          onConfirm={onConfirm}
          onCancel={() => {}}
        />,
      );
      const dialog = screen.getByRole("alertdialog", { name: "删除项目" });
      const confirm = within(dialog).getByRole("button", { name: "永久删除" });
      expect(confirm).toBeDisabled();
      const input = within(dialog).getByRole("textbox");
      fireEvent.change(input, { target: { value: "星际" } });
      expect(confirm).toBeDisabled();
      fireEvent.change(input, { target: { value: "星际幸存者" } });
      expect(confirm).toBeEnabled();
      fireEvent.click(confirm);
      expect(onConfirm).toHaveBeenCalledTimes(1);
    });

    it("confirms immediately when no typed text is required and cancels via button", () => {
      const onConfirm = vi.fn();
      const onCancel = vi.fn();
      render(
        <ConfirmDialog open title="归档群聊" onConfirm={onConfirm} onCancel={onCancel} />,
      );
      fireEvent.click(screen.getByRole("button", { name: "取消" }));
      expect(onCancel).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole("button", { name: "确认" }));
      expect(onConfirm).toHaveBeenCalledTimes(1);
    });

    it("shows busy state while an async confirm is pending and surfaces errors", async () => {
      let reject: (e: Error) => void = () => {};
      const onConfirm = vi.fn(
        () =>
          new Promise<void>((_, rej) => {
            reject = rej;
          }),
      );
      render(<ConfirmDialog open title="删除成员" onConfirm={onConfirm} onCancel={() => {}} />);
      const confirm = screen.getByRole("button", { name: "确认" });
      fireEvent.click(confirm);
      expect(confirm).toHaveAttribute("aria-busy", "true");
      await act(async () => {
        reject(new Error("权限不足"));
      });
      expect(screen.getByText("权限不足")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "确认" })).not.toHaveAttribute("aria-busy", "true");
    });

    it("renders solid destructive confirmation button and warning icon when tone is danger", () => {
      render(
        <ConfirmDialog
          open
          tone="danger"
          title="删除项目"
          confirmLabel="彻底删除"
          onConfirm={() => {}}
          onCancel={() => {}}
          testId="danger-confirm"
        />,
      );
      const confirmBtn = screen.getByTestId("danger-confirm-confirm");
      expect(confirmBtn).toHaveAttribute("data-danger-solid", "true");
      expect(confirmBtn).toHaveTextContent("彻底删除");
    });
  });

  describe("Source guards for v3 primitives", () => {
    it("all 14 primitive files exist and use only var(--gs-*) colors (no hex / rgb literals / palette classes)", () => {
      for (const name of V3_PRIMITIVE_FILES) {
        const file = path.join(UI_DIR, `${name}.tsx`);
        expect(fs.existsSync(file), `${name}.tsx should exist`).toBe(true);
        const src = fs.readFileSync(file, "utf8");
        expect(src, `${name}.tsx hex`).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
        expect(src, `${name}.tsx rgb()`).not.toMatch(/\brgba?\(/);
        expect(src, `${name}.tsx hsl()`).not.toMatch(/\bhsla?\(/);
        expect(src, `${name}.tsx palette`).not.toMatch(
          /\b(?:bg|text|border|from|to|via)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/,
        );
        expect(src, `${name}.tsx gradient`).not.toMatch(/\bbg-gradient-|linear-gradient|radial-gradient/);
        expect(src, `${name}.tsx lucide`).not.toMatch(/from\s+["']lucide-react["']/);
      }
    });
  });
});
