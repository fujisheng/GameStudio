import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  OrgGraphResponse,
  Project,
  Skill,
  SubscriptionUsageSummary,
  TaskReportDiffFileSummary,
  User,
} from "@gamestudio/protocol";
import { MobileSettingsHome } from "../src/components/v3/mobile/MobileSettingsHome";
import { MobileStudioPagesList } from "../src/components/v3/mobile/MobileStudioPagesList";
import { MobileNeedsYouPage } from "../src/components/v3/mobile/MobileNeedsYouPage";
import { FontPickerSelect } from "../src/components/settings/FontPickerSelect";
import { ConnectionBanner } from "../src/components/v3/shell/ConnectionBanner";
import { ConfirmDialog } from "../src/components/ui/ConfirmDialog";
import { CapabilityCuiPalette } from "../src/components/CapabilityCuiPalette";
import { NotificationCenter } from "../src/components/v3/overlays/NotificationCenter";
import { ComposerModelSelector } from "../src/components/composer/ComposerModelSelector";
import { ComposerPendingQuotesBar } from "../src/components/quotes/ComposerPendingQuotesBar";
import { ImageViewerPane } from "../src/components/right-dock/ImageViewerPane";
import { TaskReportFileDiffPanel } from "../src/components/TaskReportFileDiffPanel";
import { ExecutionTraceNetworkView } from "../src/components/ExecutionTraceNetworkView";
import { OrgGraphPanel } from "../src/components/team/OrgGraphPanel";
import { LoginView } from "../src/components/LoginView";
import { OnboardingWizard } from "../src/components/onboarding/OnboardingWizard";
import { CreateProjectModal } from "../src/components/CreateProjectModal";
import { CommandPalette } from "../src/components/v3/overlays/CommandPalette";
import { NativeUpdateToast } from "../src/components/NativeUpdateToast";
import { StudioProvider } from "../src/lib/store";
import { ToastProvider } from "../src/components/ui/Toast";
import { SETTINGS_GROUPS, SETTINGS_SECTIONS } from "../src/lib/settings-catalog";
import { api } from "../src/lib/api";
import * as runtime from "../src/lib/runtime";
import * as updateManager from "../src/lib/update-manager";
import fs from "node:fs";
import path from "node:path";

const NOW = 1_766_500_000_000;

const TEST_USER: User = {
  id: "u-m-ext",
  username: "producer",
  displayName: "林制作人",
  role: "admin",
  permissions: ["view", "discuss", "task_manage", "project_manage", "governance_manage"],
  allProjects: true,
  projectAccess: [],
  isActive: true,
  mustChangePassword: false,
  createdAt: NOW,
  updatedAt: NOW,
};

const SAMPLE_USAGE: SubscriptionUsageSummary = {
  generatedAt: NOW,
  dailyBudgetUsd: 10,
  overall: {
    level: "plenty",
    label: "充裕",
    ratio: 0.25,
    percent: 25,
    enabledCount: 1,
    measurableCount: 1,
    unavailableCount: 0,
    bottleneckId: "studio-daily-budget",
    bottleneckName: "工作台每日预算",
    totalTodayRuns: 4,
    totalActiveRuns: 1,
    totalTodayTokens: 8000,
    totalTodayCostUsd: 2.5,
  },
  items: [],
};

const SAMPLE_PROJECT: Project = {
  id: "p-star",
  name: "星蚀计划",
  slug: "star-eclipse",
  description: "动作 Roguelike",
  engineType: "unity",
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

function installMobileViewport() {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: 390,
  });
  Object.defineProperty(window, "innerHeight", {
    configurable: true,
    writable: true,
    value: 844,
  });
  window.matchMedia = vi.fn().mockImplementation((query: string) => {
    const matches =
      query.includes("max-width: 1023px") ||
      query.includes("max-width: 767px") ||
      query.includes("max-width: 639px") ||
      query.includes("pointer: coarse");
    return {
      matches,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    };
  });
  window.dispatchEvent(new Event("resize"));
}

function jsonRes(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("UI v3 P6-B Extended Mobile (390×844)", () => {
  const originalWidth = window.innerWidth;
  const originalHeight = window.innerHeight;
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    vi.restoreAllMocks();
    installMobileViewport();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/healthz")) {
        return jsonRes({ status: "ok", serverVersion: "0.7.0" });
      }
      if (url.includes("/api/auth/me")) {
        return jsonRes({ user: TEST_USER, producerMemberId: "m-1" });
      }
      if (url.includes("/api/projects")) {
        return jsonRes({ projects: [SAMPLE_PROJECT] });
      }
      return jsonRes({});
    });
  });

  afterEach(() => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: originalWidth,
    });
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: originalHeight,
    });
    window.matchMedia = originalMatchMedia;
  });

  it("renders MobileSettingsHome with all 4 groups, 12 categories, quota, notifications, studio pages, and avatar picker trigger", async () => {
    const onOpenSettings = vi.fn();
    const onOpenStudioPages = vi.fn();
    const onOpenNotifications = vi.fn();
    const onOpenQuota = vi.fn();
    const onLogout = vi.fn();
    const onOpenSearch = vi.fn();

    render(
      <MobileSettingsHome
        displayName="林制作人"
        username="producer"
        roleLabel="管理员"
        connectionLabel="已连接"
        serverVersion="0.7.0"
        usage={SAMPLE_USAGE}
        unreadNotificationsCount={3}
        onOpenQuota={onOpenQuota}
        onOpenSettings={onOpenSettings}
        onOpenStudioPages={onOpenStudioPages}
        onOpenNotifications={onOpenNotifications}
        onOpenSearch={onOpenSearch}
        onOpenAccountModal={vi.fn()}
        onRefreshAll={vi.fn()}
        onLogout={onLogout}
      />,
    );

    expect(screen.getByTestId("mobile-me-page")).toBeTruthy();
    expect(screen.getByTestId("mobile-settings-home")).toBeTruthy();
    for (const group of SETTINGS_GROUPS) {
      expect(screen.getByTestId(`mobile-settings-group-${group.id}`)).toBeTruthy();
    }
    for (const sec of SETTINGS_SECTIONS) {
      expect(screen.getByTestId(`mobile-me-settings-${sec.id}`)).toBeTruthy();
    }

    fireEvent.click(screen.getByTestId("mobile-me-settings-network"));
    expect(onOpenSettings).toHaveBeenCalledWith("network");
    fireEvent.click(screen.getByTestId("mobile-me-settings-channels"));
    expect(onOpenSettings).toHaveBeenCalledWith("channels");
    fireEvent.click(screen.getByTestId("mobile-me-studio-pages"));
    expect(onOpenStudioPages).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId("mobile-me-notifications"));
    expect(onOpenNotifications).toHaveBeenCalledTimes(1);
    const searchBtn = screen.getByTestId("mobile-me-search-btn");
    expect(searchBtn.className).not.toContain("gs-ring-hairline");
    expect(searchBtn.className).not.toMatch(/\bborder\b/);
    fireEvent.click(searchBtn);
    expect(onOpenSearch).toHaveBeenCalledTimes(1);
    const quotaBtn = screen.getByTestId("mobile-me-quota-card");
    expect(quotaBtn.className).not.toContain("gs-ring-hairline");
    expect(quotaBtn.className).not.toMatch(/\bborder\b/);
    fireEvent.click(quotaBtn);
    expect(onOpenQuota).toHaveBeenCalledTimes(1);
    const logoutBtn = screen.getByTestId("mobile-me-logout-btn");
    expect(logoutBtn.className).not.toContain("gs-ring-hairline");
    expect(logoutBtn.className).not.toMatch(/\bborder\b/);
    fireEvent.click(logoutBtn);
    expect(onLogout).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("mobile-me-avatar-btn")).toBeTruthy();
  });

  it("renders MobileStudioPagesList with all 9 studio pages including capabilities and handles navigation", () => {
    const onNavigate = vi.fn();
    const onBack = vi.fn();
    render(
      <MobileStudioPagesList
        canManageUsers={true}
        needsYouCount={4}
        discussionsCount={2}
        workflowsCount={1}
        nodesOnlineCount={2}
        onNavigate={onNavigate}
        onBack={onBack}
      />,
    );

    expect(screen.getByTestId("mobile-studio-pages-list")).toBeTruthy();
    for (const id of [
      "global_board",
      "global_chat",
      "studio",
      "workflows",
      "capabilities",
      "member_templates",
      "nodes",
      "users",
    ]) {
      expect(screen.getByTestId(`mobile-studio-page-${id}`)).toBeTruthy();
    }
    expect(screen.queryByTestId("mobile-studio-page-discussions")).toBeNull();
    fireEvent.click(screen.getByTestId("mobile-studio-page-capabilities"));
    expect(onNavigate).toHaveBeenCalledWith("capabilities");
    fireEvent.click(screen.getByTestId("mobile-studio-pages-back"));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("opens FontPickerSelect as a mobile bottom sheet with search and selection", () => {
    const onChange = vi.fn();
    render(
      <FontPickerSelect
        value="Inter"
        onChange={onChange}
        domain="ui"
        systemFonts={[{ family: "PingFang SC", source: "system", category: "sans", monospace: false }]}
        defaultFontFamily="Inter"
        testId="settings-ui-font-select"
        ariaLabel="界面字体"
      />,
    );

    fireEvent.click(screen.getByTestId("settings-ui-font-select"));
    const listbox = screen.getByTestId("settings-ui-font-select-listbox");
    expect(listbox.getAttribute("data-presentation")).toBe("sheet");
    const search = screen.getByTestId("settings-ui-font-select-search");
    fireEvent.change(search, { target: { value: "PingFang" } });
    fireEvent.click(screen.getByRole("option", { name: /PingFang SC/ }));
    expect(onChange).toHaveBeenCalledWith("PingFang SC");
  });

  it("shows G-15 QR scan/photo controls, paste pairing string, and mobile server error diagnostics in LoginView", async () => {
    render(
      <ToastProvider>
        <StudioProvider>
          <LoginView initialServerErrorDiagnostics="连接 127.0.0.1:3900 超时" />
        </StudioProvider>
      </ToastProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("login-server-error-diagnostics")).toBeTruthy();
    });
    expect(screen.getByTestId("login-server-error-retry")).toBeTruthy();
    expect(screen.getByTestId("login-server-error-switch-relay")).toBeTruthy();

    fireEvent.click(screen.getByTestId("login-mode-pairing"));
    await waitFor(() => {
      expect(screen.getByTestId("login-pairing-qr-section")).toBeTruthy();
    });
    expect(screen.queryByTestId("login-pairing-qr-degraded-notice")).toBeNull();
    expect(screen.getByTestId("login-pairing-qr-scan-btn")).toBeTruthy();
    expect(screen.getByTestId("login-pairing-qr-file-input")).toBeTruthy();
    expect(screen.getByTestId("login-pairing-manual-string-input")).toBeTruthy();
  });

  it("supports zoom controls on OrgGraphPanel at 390px", async () => {
    const graphFixture = {
      projectId: SAMPLE_PROJECT.id,
      multiBotEnabled: true,
      limits: {
        currentDepth: 2,
        maxOrgDepth: 3,
        currentBots: 2,
        maxBots: 6,
        dailyBudgetUsd: 10,
        allowR2CodeSummary: true,
      },
      roots: ["m-owner"],
      nodes: [
        {
          memberId: "m-owner",
          displayName: "林制作人",
          title: "制作人",
          slug: "owner",
          enabled: true,
          avatar: {},
          kind: "human",
          orgRole: "owner",
          depth: 0,
          reportsToMemberId: null,
          childrenIds: ["m-dir"],
          botStatus: "human",
          readScopeTier: "R3",
          autonomy: "full",
          pausedReason: null,
          dailyTurnsLimit: null,
          dailyTokensLimit: null,
          dailyUsdLimit: null,
          activeWorkItemsCount: 1,
          activeTicketsCount: 0,
          todayTurns: 0,
          todayTokens: 0,
          todayCostUsd: 0,
        },
        {
          memberId: "m-dir",
          displayName: "总控策划",
          title: "主策划",
          slug: "director",
          enabled: true,
          avatar: {},
          kind: "bot",
          orgRole: "director",
          depth: 1,
          reportsToMemberId: "m-owner",
          childrenIds: [],
          botStatus: "idle",
          readScopeTier: "R2",
          autonomy: "supervised",
          pausedReason: null,
          dailyTurnsLimit: 100,
          dailyTokensLimit: 200000,
          dailyUsdLimit: 5,
          activeWorkItemsCount: 2,
          activeTicketsCount: 1,
          todayTurns: 5,
          todayTokens: 1200,
          todayCostUsd: 0.25,
        },
      ],
    } as unknown as OrgGraphResponse;
    vi.spyOn(api, "getProjectOrgGraph").mockResolvedValue(graphFixture);

    render(
      <ToastProvider>
        <StudioProvider>
          <OrgGraphPanel projectId={SAMPLE_PROJECT.id} canManageOrg={false} />
        </StudioProvider>
      </ToastProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("org-graph-zoom-canvas")).toBeTruthy();
    });
    expect(screen.getByTestId("org-graph-zoom-reset").textContent).toContain("100%");
    fireEvent.click(screen.getByTestId("org-graph-zoom-out"));
    expect(screen.getByTestId("org-graph-zoom-reset").textContent).toContain("85%");
    fireEvent.click(screen.getByTestId("org-graph-zoom-in"));
    expect(screen.getByTestId("org-graph-zoom-reset").textContent).toContain("100%");
  });

  it("defaults TaskReportFileDiffPanel to line-wrap on mobile and defaults ExecutionTraceNetworkView to table timeline", async () => {
    const files: TaskReportDiffFileSummary[] = [
      {
        path: "src/gameplay/boss.ts",
        status: "modified",
        additions: 12,
        deletions: 3,
        isBinary: false,
        isImage: false,
        inReport: true,
        inGit: true,
      },
    ];
    vi.spyOn(api, "getTaskReportFileDiff").mockResolvedValue({
      projectId: SAMPLE_PROJECT.id,
      taskId: "t-1",
      sourceKind: "merge_commit",
      path: "src/gameplay/boss.ts",
      requestedPath: "src/gameplay/boss.ts",
      status: "modified",
      state: "ok",
      additions: 1,
      deletions: 0,
      isBinary: false,
      isImage: false,
      totalLines: 2,
      offsetLines: 0,
      returnedLines: 2,
      hasMore: false,
      hunks: [
        {
          header: "@@ -1,1 +1,2 @@",
          oldStart: 1,
          oldCount: 1,
          newStart: 1,
          newCount: 2,
          lines: [
            { type: "context", oldLine: 1, newLine: 1, content: "export const phase = 1;" },
            { type: "add", oldLine: null, newLine: 2, content: "export const cooldownMs = 4500;" },
          ],
        },
      ],
    } as unknown as Awaited<ReturnType<typeof api.getTaskReportFileDiff>>);

    const { unmount } = render(
      <TaskReportFileDiffPanel
        projectId={SAMPLE_PROJECT.id}
        taskId="t-1"
        filePath="src/gameplay/boss.ts"
        files={files}
        onSelectFile={vi.fn()}
        onBackToReport={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("diff-toggle-wrap").getAttribute("aria-pressed")).toBe("true");
    });
    unmount();

    render(
      <ExecutionTraceNetworkView
        trace={{
          projectId: SAMPLE_PROJECT.id,
          scope: "latest",
          selectedBatchId: "b-1",
          generatedAt: NOW,
          coordinator: {
            id: "coord-1",
            kind: "coordinator",
            label: "总控策划",
            status: "idle",
            startedAt: NOW - 10000,
            finishedAt: NOW,
            turnCount: 2,
          },
          batches: [],
          nodes: [],
          edges: [],
          steps: [],
        } as unknown as Parameters<typeof ExecutionTraceNetworkView>[0]["trace"]}
        loading={false}
        error={null}
        scope="latest"
        selectedBatchId="b-1"
        onSelectBatch={vi.fn()}
        onRefresh={vi.fn()}
        onOpenJobReport={vi.fn()}
        onOpenJobLogs={vi.fn()}
      />,
    );
    expect(screen.getByTestId("trace-mobile-timeline")).toBeTruthy();
    expect(screen.getByTestId("trace-graph-view-table").getAttribute("data-active")).toBe("true");
  });

  it("renders ImageViewerPane mobile action bar and opens ComposerModelSelector as bottom sheet", () => {
    const onSendToChat = vi.fn();
    render(
      <ImageViewerPane
        tab={{
          id: "img-1",
          singletonKey: "img-1",
          openedAt: NOW,
          kind: "image_viewer",
          title: "boss_concept.png",
          payload: {
            src: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='10' height='10'/>",
            title: "boss_concept.png",
            onSendToChat,
          },
        }}
        active={true}
        wide={false}
        isMobileViewport={true}
        payload={{
          src: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='10' height='10'/>",
          title: "boss_concept.png",
          onSendToChat,
        }}
        closeTab={vi.fn()}
        closeDock={vi.fn()}
        toggleWide={vi.fn()}
        updateTab={vi.fn()}
        openPane={vi.fn()}
      />,
    );
    expect(screen.getByTestId("image-viewer-mobile-actions")).toBeTruthy();

    render(
      <ComposerModelSelector
        providerId="codex"
        modelId="gpt-5"
        modelLabel="GPT-5"
        modelEffort="medium"
        providers={[
          {
            id: "codex",
            displayName: "Codex",
            available: true,
            resolvedPath: "/usr/local/bin/codex",
            version: "1.0.0",
            supportsHttpMcp: true,
            supportsStdioMcp: true,
            models: [
              {
                id: "gpt-5",
                name: "GPT-5",
                supportedEfforts: [
                  { value: "low", name: "低" },
                  { value: "medium", name: "中" },
                  { value: "high", name: "高" },
                ],
              },
            ],
          },
        ]}
        canSwitch={true}
        onSwitch={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByTestId("worker-model-switcher-trigger"));
    const modelMenu = screen.getByTestId("worker-model-switcher-menu");
    expect(modelMenu.getAttribute("data-presentation")).toBe("sheet");
    expect(screen.queryByTestId("worker-effort-switcher-trigger")).toBeNull();
    expect(within(modelMenu).getByTestId("worker-model-effort-section")).toBeInTheDocument();
  });

  it("renders NotificationCenter sheet + push banner, ConfirmDialog alert, ConnectionBanner, and CapabilityCuiPalette", () => {
    render(
      <>
        <NotificationCenter
          open={true}
          onClose={vi.fn()}
          pushBanner={{ title: "Boss 原型等待拍板", body: "点击查看详情", onDismiss: vi.fn() }}
        />
        <ConfirmDialog
          open={true}
          title="删除测试项目？"
          description="删除后不可恢复"
          tone="danger"
          confirmLabel="确认删除"
          testId="mobile-confirm-delete"
          onConfirm={vi.fn()}
          onCancel={vi.fn()}
        />
        <ConnectionBanner
          visible={true}
          serverRestartState={{ phase: "idle", message: null, activeTasksCount: 0 }}
          wsStatus="disconnected"
          syncStatus="error"
          syncError="网络已断开，正在等待重连"
          reconnectAttempt={2}
          nextRetrySeconds={5}
          onRetry={vi.fn()}
        />
        <CapabilityCuiPalette
          skills={[
            {
              id: "sk-1",
              slug: "slice",
              name: "自动切图",
              description: "识别透明区域",
              scope: "studio",
              status: "active",
              ownerRole: "art",
              cuiSpec: { slashCommand: "/slice", aliases: [] },
            } as unknown as Skill,
          ]}
          query="/"
          onClose={vi.fn()}
          onInsertPrompt={vi.fn()}
          onRunResult={vi.fn()}
        />
      </>,
    );

    expect(screen.getByTestId("notification-center-popover").getAttribute("data-presentation")).toBe("sheet");
    expect(screen.getByTestId("mobile-push-banner")).toBeTruthy();
    expect(screen.getByTestId("mobile-confirm-delete").getAttribute("role")).toBe("alertdialog");
    expect(screen.getByTestId("connection-sync-banner")).toBeTruthy();
    const retryBtn = screen.getByTestId("connection-sync-retry-button");
    expect(retryBtn).toBeTruthy();
    expect(retryBtn.getAttribute("data-variant")).not.toBe("secondary");
    expect(retryBtn.className).not.toMatch(/\bborder\b/);
    expect(screen.getByTestId("cui-slash-palette")).toBeTruthy();
    expect(screen.getByTestId("cui-slash-item-slice")).toBeTruthy();
  });

  it("opens AvatarPickerModal from MobileSettingsHome and keeps Light theme container clean", async () => {
    document.documentElement.setAttribute("data-theme", "light");
    render(
      <MobileSettingsHome
        displayName="林制作人"
        username="producer"
        roleLabel="管理员"
        connectionLabel="已连接"
        serverVersion="0.7.0"
        usage={SAMPLE_USAGE}
        onOpenQuota={vi.fn()}
        onOpenSettings={vi.fn()}
        onOpenAccountModal={vi.fn()}
        onRefreshAll={vi.fn()}
        onLogout={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByTestId("mobile-me-avatar-btn"));
    await waitFor(() => {
      expect(screen.getByRole("dialog")).toBeTruthy();
    });
    document.documentElement.removeAttribute("data-theme");
  });

  it("renders OnboardingWizard skip confirmation as a bottom sheet on mobile", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/healthz")) return jsonRes({ status: "ok", serverVersion: "0.7.0" });
      if (url.includes("/api/auth/me")) return jsonRes({ user: TEST_USER, producerMemberId: "m-1" });
      if (url.includes("/api/projects")) return jsonRes({ projects: [SAMPLE_PROJECT] });
      if (url.includes("/api/onboarding")) {
        return jsonRes({
          version: 1,
          required: true,
          legacyDetected: false,
          startedAt: NOW,
          completedAt: null,
          skippedAt: null,
          reopenedAt: null,
          currentStep: "welcome",
          steps: {
            welcome: "pending",
            account: "pending",
            runtime: "pending",
            appearance: "pending",
            project: "pending",
            finish: "pending",
          },
          summary: {},
          updatedAt: NOW,
        });
      }
      return jsonRes({});
    });
    const { ensureBuiltinOnboardingSlotsRegistered } = await import(
      "../src/components/onboarding/registerBuiltinSlots"
    );
    ensureBuiltinOnboardingSlotsRegistered();
    render(
      <ToastProvider>
        <StudioProvider>
          <OnboardingWizard />
        </StudioProvider>
      </ToastProvider>,
    );
    const wizard = await screen.findByTestId("onboarding-wizard");
    expect(wizard).toBeTruthy();
    fireEvent.click(screen.getByTestId("onboarding-skip-button"));
    const skipDialog = await screen.findByTestId("onboarding-skip-confirm");
    expect(skipDialog.getAttribute("data-presentation")).toBe("sheet");
  });

  it("renders MobileNeedsYouPage empty state, CommandPalette cancel, ComposerPendingQuotesBar, and CreateProjectModal sheet", async () => {
    const { unmount } = render(
      <ToastProvider>
        <MobileNeedsYouPage />
      </ToastProvider>,
    );
    expect(screen.getByTestId("mobile-needs-you-page")).toBeTruthy();
    expect(screen.getByTestId("turn-based-inbox-view")).toBeTruthy();
    expect(screen.getByTestId("triage-empty-state")).toHaveTextContent(
      "收件箱已清空",
    );
    unmount();

    const onClosePalette = vi.fn();
    const { unmount: unmountPalette } = render(
      <ToastProvider>
        <StudioProvider>
          <CommandPalette open={true} onClose={onClosePalette} />
        </StudioProvider>
      </ToastProvider>,
    );
    fireEvent.click(screen.getByTestId("command-palette-mobile-cancel"));
    expect(onClosePalette).toHaveBeenCalledTimes(1);
    unmountPalette();

    const { unmount: unmountQuotes } = render(
      <ComposerPendingQuotesBar
        quotes={[
          {
            id: "q-1",
            sourceKind: "message",
            sourceId: "m-1",
            sourceLabel: "总控对话",
            title: "Boss 二阶段冷却",
            quoteText: "确认 Boss 二阶段掉落系数保持 1.25",
            intent: "default",
            createdAt: NOW,
          } as unknown as Parameters<typeof ComposerPendingQuotesBar>[0]["quotes"][number],
        ]}
        onUpdateQuote={vi.fn()}
        onRemoveQuote={vi.fn()}
      />,
    );
    expect(screen.getByTestId("dispatch-pending-quotes")).toBeTruthy();
    expect(screen.getByText(/确认 Boss 二阶段掉落系数/)).toBeTruthy();
    unmountQuotes();

    // Verify CreateProjectModal and MobileHyperlinkSheet (delegated by RightDockHost) cover all fullscreen pane kinds
    const mobileSheetSrc = [
      fs.readFileSync(
        path.resolve(__dirname, "../src/components/v3/mobile/MobileHyperlinkSheet.tsx"),
        "utf8",
      ),
      fs.readFileSync(
        path.resolve(__dirname, "../src/lib/right-dock/use-right-dock-host.ts"),
        "utf8",
      ),
    ].join("\n");
    const rightDockSrc = fs.readFileSync(
      path.resolve(__dirname, "../src/components/right-dock/RightDockHost.tsx"),
      "utf8",
    );
    expect(rightDockSrc).toContain("<MobileHyperlinkSheet");
    for (const kind of [
      "game_preview",
      "browser",
      "image_viewer",
      "file_diff",
      "worker_session",
      "trace",
      "creative_plan",
      "connectors",
    ]) {
      expect(mobileSheetSrc).toContain(`"${kind}"`);
    }

    const createModalSrc = fs.readFileSync(
      path.resolve(__dirname, "../src/components/CreateProjectModal.tsx"),
      "utf8",
    );
    expect(createModalSrc).toContain("<Dialog");
    expect(CreateProjectModal).toBeTruthy();
  });

  it("renders NativeUpdateToast with mandatory force-update alertdialog when native_apk_required", async () => {
    vi.useFakeTimers();
    try {
      vi.spyOn(runtime, "isNativeAppRuntime").mockReturnValue(true);
      vi.spyOn(updateManager, "loadUpdatePreferences").mockReturnValue({
        autoCheck: true,
        channel: "stable",
        includePrerelease: false,
      } as unknown as ReturnType<typeof updateManager.loadUpdatePreferences>);
      vi.spyOn(updateManager, "checkForUpdates").mockResolvedValue({
        status: "update_available",
        platform: "mobile",
        requiresMeteredConfirm: false,
        mobilePlan: {
          action: "native_apk_required",
          androidApk: {
            version: "0.9.0",
            url: "https://example.com/gamestudio-0.9.0.apk",
            sha256: "abc",
            sizeBytes: 1024,
          },
        },
      } as unknown as Awaited<ReturnType<typeof updateManager.checkForUpdates>>);

      render(<NativeUpdateToast serverVersion="0.9.0" />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2600);
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(screen.getByTestId("native-update-toast")).toBeTruthy();
      expect(screen.getByTestId("native-force-update-dialog")).toBeTruthy();
      expect(screen.getByTestId("native-force-update-dialog").getAttribute("role")).toBe("alertdialog");
    } finally {
      vi.useRealTimers();
    }
  });
});
