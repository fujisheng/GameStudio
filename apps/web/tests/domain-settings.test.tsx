import fs from "node:fs";
import path from "node:path";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeJsonResponse as jsonResponse, makeUser as makeSharedUser } from "./helpers/studio-fixtures";
import { DEFAULT_MODEL_FALLBACK_POLICY, encodeRelayPairingString, type OrgMemberAutomation, type Project, type ProjectOrgMember, type RelayPublicConfig, type SubscriptionUsageSummary, type User } from "@gamestudio/protocol";
import { App } from "../src/App";
import { SubscriptionQuotaEntry } from "../src/components/SubscriptionQuotaEntry";
import { ToastProvider } from "../src/components/ui/Toast";
import { resetAllProjectsSubViewForTests, resetInboxCategoryFilterForTests } from "../src/components/v3/shell/Col2DomainHost";
import { api } from "../src/lib/api";
import { formatSidebarFooterQuotaLabel } from "../src/lib/subscription-usage-ui";
import { StudioSettingsView } from "../src/components/StudioSettingsView";
import { filterAccessibleAutomationProjects } from "../src/components/v3/settings/SettingsProjectAutomationsSection";
import { AUTOMATION_PROJECT_KEY, readStartupPreference, resolveStartupLocation, STARTUP_PREF_KEY } from "../src/lib/v3/workspace-state";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import { selectStudioOption } from "./helpers/select-helper";
import { AccountSecurityModal } from "../src/components/AccountSecurityModal";
import { CURATED_THEME_CHOICES, ThemePickerSection } from "../src/components/settings/ThemePickerSection";
import { SystemThemeSync } from "../src/components/v3/settings/SystemThemeSync";
import { MemberTemplateEditorModal } from "../src/components/team/MemberTemplateEditorModal";
import { STUDIO_THEMES } from "../src/lib/themes";
import { normalizeSettingsSection, resolveSettingsSectionForAnchor, searchSettingsCatalog, SETTINGS_GROUPS, SETTINGS_SECTIONS } from "../src/lib/settings-catalog";
import { applySystemThemeModeBeforeBoot, readThemeModePreference, THEME_MODE_KEY, writeThemeModePreference } from "../src/lib/v3/theme-mode";
import QRCode from "qrcode";
import { LoginView } from "../src/components/LoginView";
import { PairingQrCodeCard } from "../src/components/v3/pairing/PairingQrCodeCard";
import * as qrPairing from "../src/lib/v3/qr-pairing";
import { buildQrSvgModel, decodeQrFromImageData, validateDecodedPairingText } from "../src/lib/v3/qr-pairing";
import * as lanDiscovery from "../src/lib/lan-discovery";

describe("[multica-v2-settings-global]", () => {
  const NOW = 1_766_500_000_000;

  const WEB_ROOT = path.resolve(__dirname, "..");

  const ADMIN_USER: User = {
    id: "u-tc",
    username: "admin",
    displayName: "制作人",
    role: "admin",
    permissions: [
      "view",
      "discuss",
      "task_manage",
      "project_manage",
      "governance_manage",
      "user_manage",
    ],
    allProjects: true,
    projectAccess: [],
    isActive: true,
    mustChangePassword: false,
    createdAt: NOW,
    updatedAt: NOW,
  };

  const PROJECT_A: Project = {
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

  const PROJECT_B: Project = {
    id: "p-abyss",
    name: "深渊棋局",
    slug: "abyss-chess",
    description: "暗黑战棋策略",
    engineType: "godot",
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


  function makeUsageSummary(
    overrides?: Partial<SubscriptionUsageSummary["overall"]>,
  ): SubscriptionUsageSummary {
    return {
      generatedAt: NOW,
      dailyBudgetUsd: 0,
      overall: {
        level: "unknown",
        label: "未知",
        ratio: null,
        percent: null,
        enabledCount: 0,
        measurableCount: 0,
        unavailableCount: 0,
        bottleneckId: null,
        bottleneckName: null,
        totalTodayRuns: 0,
        totalActiveRuns: 0,
        totalTodayTokens: 0,
        totalTodayCostUsd: 0,
        ...overrides,
      },
      items: [],
    };
  }

  function installTrackCMockFetch(usage: SubscriptionUsageSummary = makeUsageSummary()) {
    return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const rawUrl =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const pathname = new URL(rawUrl, "http://127.0.0.1:3961").pathname;

      if (pathname === "/api/auth/me") {
        return jsonResponse({ user: ADMIN_USER, producerMemberId: "m-owner" });
      }
      if (pathname === "/healthz") {
        return jsonResponse({ status: "ok", serverVersion: "0.8.1" });
      }
      if (pathname === "/api/projects") {
        return jsonResponse({ projects: [PROJECT_A, PROJECT_B] });
      }
      if (pathname === "/api/runtime/usage") {
        return jsonResponse(usage);
      }
      if (pathname === "/api/studio/settings") {
        return jsonResponse({
          settings: {
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            workerAgent: "opencode2",
            workerModel: "",
            outputLanguage: "zh-CN",
            trustLevel: "key_decisions",
            maxAutoHealRounds: 2,
            fastPathEnabled: true,
            tierT1Model: "",
            tierT2Model: "",
            tierT3Model: "",
            dailyBudgetUsd: 0,
            workerStallTimeoutSec: 900,
            evolutionMode: "approval_required",
            maxConcurrentWorkers: 3,
            mergeAutoL0: true,
            mergeStrategy: "no_ff",
            taskRouting: {},
            orgSettings: {
              orgMode: "solo",
              autoCreateItemForL1Tickets: false,
            },
            updatedAt: NOW,
          },
        });
      }
      if (pathname === "/api/studio/overview") {
        return jsonResponse({
          generatedAt: NOW,
          filter: "all",
          totals: {
            totalProjects: 2,
            activeProjects: 2,
            attentionProjects: 1,
            runningProjects: 1,
            runningAgents: 2,
            needsYou: 1,
            todaySpendUsd: 3.4,
            budgetRemainingPct: 80,
          },
          projects: [
            {
              pulse: {
                id: PROJECT_A.id,
                projectId: PROJECT_A.id,
                name: PROJECT_A.name,
                projectName: PROJECT_A.name,
                slug: PROJECT_A.slug,
                engineType: PROJECT_A.engineType,
                status: "active",
                runningCount: 2,
                doneCount: 4,
                totalCount: 6,
                latestDigest: "正在推进核心波次",
                updatedAt: NOW,
              },
              milestone: { id: "m1", title: "M1 垂直切片", progressPct: 67, dueAt: NOW + 86_400_000 },
              keyItem: null,
              directorSnippet: { text: "核心战斗已可试玩。", at: NOW },
              runningMembers: [],
              needsYouCount: 0,
              todaySpendUsd: 2.1,
              health: "normal",
            },
            {
              pulse: {
                id: PROJECT_B.id,
                projectId: PROJECT_B.id,
                name: PROJECT_B.name,
                projectName: PROJECT_B.name,
                slug: PROJECT_B.slug,
                engineType: PROJECT_B.engineType,
                status: "active",
                runningCount: 0,
                doneCount: 1,
                totalCount: 4,
                latestDigest: "等待拍板",
                updatedAt: NOW,
              },
              milestone: { id: "m2", title: "M2 棋盘原型", progressPct: 25, dueAt: NOW + 86_400_000 },
              keyItem: null,
              directorSnippet: { text: "等待规则拍板。", at: NOW },
              runningMembers: [],
              needsYouCount: 1,
              todaySpendUsd: 1.3,
              health: "attention",
            },
          ],
          needsYouWorkItems: [],
        });
      }
      if (pathname === "/api/dispatch/overview") {
        return jsonResponse({
          projects: [
            {
              projectId: PROJECT_A.id,
              projectName: PROJECT_A.name,
              runningCount: 2,
              pendingDecisionCount: 0,
            },
            {
              projectId: PROJECT_B.id,
              projectName: PROJECT_B.name,
              runningCount: 0,
              pendingDecisionCount: 1,
            },
          ],
          pendingDecisions: [],
        });
      }
      if (pathname === "/api/org/inbox") {
        return jsonResponse({
          memberId: "m-owner",
          needsYouItems: [
            {
              id: "ny-b-1",
              source: "work_item",
              projectId: PROJECT_B.id,
              projectName: PROJECT_B.name,
              title: "确认棋盘尺寸",
              summary: "等待 Owner 拍板",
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
      if (pathname.endsWith("/org/members")) {
        return jsonResponse({
          members: [],
          orgSettings: { orgMode: "solo", autoCreateItemForL1Tickets: false },
        });
      }
      if (pathname.endsWith("/org/threads")) {
        return jsonResponse({ threads: [] });
      }
      if (pathname.endsWith("/automations")) {
        return jsonResponse({ automations: [] });
      }
      if (pathname.endsWith("/org/costs")) {
        return jsonResponse({
          projectId: PROJECT_B.id,
          windowDays: 7,
          coordinationCostUsd: 0,
          coordinationTurns: 0,
          coordinationTokens: 0,
          executionCostUsd: 0,
          executionTokens: 0,
          totalCostUsd: 0,
          overheadRatioPct: 0,
          heldTurns: 0,
          heldByReason: {},
          dailyBudgetUsd: 0,
          byMember: [],
          byItem: [],
        });
      }
      if (pathname.endsWith("/org/bot-turns")) {
        return jsonResponse({ turns: [], pool: null });
      }
      if (pathname.endsWith("/org/guardrails")) {
        return jsonResponse({
          config: {
            maxHopCount: 4,
            maxConsecutiveBotMessagesInThread: 6,
            maxTurnsPerBotPerHour: 30,
            maxTurnsPerBotPerDay: 300,
            defaultBotDailyTokens: 200000,
            defaultBotDailyUsd: 5,
            projectDailyBudgetUsd: 10,
            maxConsecutiveEmptyTurns: 3,
            ticketFailureCircuitBreakerThreshold: 3,
            suppressBotAckOnlyMessages: true,
            botPoolProjectConcurrency: 2,
            botPoolStudioConcurrency: 4,
            defaultAllowR2CodeSummary: false,
          },
          events: [],
        });
      }
      if (pathname.endsWith("/dispatch")) {
        const pid = pathname.includes(PROJECT_B.id) ? PROJECT_B.id : PROJECT_A.id;
        return jsonResponse({
          thread: {
            projectId: pid,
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
        templates: [],
        runs: [],
        discussions: [],
        users: [],
        plugins: [],
        items: [],
      });
    });
  }

  function renderApp() {
    return render(
      <ToastProvider>
        <App />
      </ToastProvider>,
    );
  }

  describe("Multica UI v2 Track C: Global Overview, Settings handoff, Project Settings & Zero Quota", () => {
    const originalWs = globalThis.WebSocket;
    const originalWidth = window.innerWidth;

    beforeEach(() => {
      window.localStorage.clear();
      resetAllProjectsSubViewForTests();
      resetInboxCategoryFilterForTests();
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

    it("renders 48px Global Overview header, 4 neutral KPI cards, studio tools, zero cold-start RightDock, and sync-switches project on pulse card click", async () => {
      installTrackCMockFetch();
      renderApp();

      fireEvent.click(await screen.findByTestId("project-switcher-trigger"));
      fireEvent.click(await screen.findByTestId("project-switcher-all-projects"));
      fireEvent.click(await screen.findByTestId("project-view-tab-board"));
      const overview = await screen.findByTestId("global-overview-view");

      // 48px desktop PageHeader
      expect(within(overview).getByTestId("global-page-header")).toBeInTheDocument();

      // Filter pills
      expect(within(overview).getByTestId("global-filter-tab-all")).toBeInTheDocument();
      expect(within(overview).getByTestId("global-filter-tab-attention")).toBeInTheDocument();
      expect(within(overview).getByTestId("global-filter-tab-running")).toBeInTheDocument();
      expect(within(overview).getByTestId("global-filter-tab-needs_you")).toBeInTheDocument();

      // Exactly 4 neutral KPI cards
      const kpis = await within(overview).findByTestId("global-overview-kpis");
      expect(kpis).toHaveAttribute("data-kpi-count", "4");
      expect(kpis.querySelectorAll(".gs-v3-global-kpi-card")).toHaveLength(4);

      // Buried 工作室工具 dropdown removed from GlobalOverviewView header; 5 governance tools live in Col 2 团队与治理 (All Projects) with zero collab duplicates
      expect(within(overview).queryByTestId("global-studio-tools-trigger")).toBeNull();
      fireEvent.click(screen.getByTestId("project-view-tab-team"));
      const studioCol2 = await screen.findByTestId("col2-global-team-panel");
      expect(within(studioCol2).queryByTestId("col2-studio-group-collab")).toBeNull();
      expect(within(studioCol2).getByTestId("col2-studio-group-platform")).toBeInTheDocument();
      expect(within(studioCol2).queryByTestId("col2-studio-tool-overview")).toBeNull();
      expect(within(studioCol2).queryByTestId("col2-studio-tool-global_chat")).toBeNull();
      expect(within(studioCol2).queryByTestId("col2-studio-tool-studio")).toBeNull();
      expect(within(studioCol2).queryByTestId("col2-studio-tool-discussions")).toBeNull();
      expect(within(studioCol2).getByTestId("col2-studio-tool-workflows")).toBeInTheDocument();
      expect(within(studioCol2).getByTestId("col2-studio-tool-capabilities")).toHaveTextContent("通用能力库");
      expect(within(studioCol2).getByTestId("col2-studio-tool-member_templates")).toBeInTheDocument();
      expect(within(studioCol2).getByTestId("col2-studio-tool-nodes")).toBeInTheDocument();
      expect(within(studioCol2).getByTestId("col2-studio-tool-users")).toBeInTheDocument();
      fireEvent.click(screen.getByTestId("project-view-tab-board"));
      await screen.findByTestId("global-overview-view");

      // Zero cold-start RightDock popup
      expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();

      // Clicking 「进入沟通」 on card B stays in All Projects scope and opens project supervisor chat inline
      const overviewAfterReturn = await screen.findByTestId("global-overview-view");
      const cardB = await within(overviewAfterReturn).findByTestId(
        `project-pulse-card-${PROJECT_B.id}`,
      );
      fireEvent.click(within(cardB).getByRole("button", { name: "进入沟通" }));
      await waitFor(() => {
        const trigger = screen.getByTestId("project-switcher-trigger");
        expect(trigger).toHaveAttribute("data-scope", "all");
        expect(trigger).toHaveAttribute("aria-label", expect.stringContaining("全部项目"));
        expect(trigger).toHaveAttribute("title", expect.stringContaining("全部项目"));
        expect(screen.getByTestId("supervisor-report-view")).toBeInTheDocument();
      });

      // R5: Expanding Col 1 (52px -> 180px) via double-click on drag handle reveals full scope label text inside trigger
      expect(screen.queryByTestId("rail-expand-toggle")).toBeNull();
      fireEvent.doubleClick(screen.getByTestId("col1-resize-handle"));
      await waitFor(() => {
        expect(screen.getByTestId("primary-icon-rail")).toHaveAttribute("data-col1-mode", "expanded");
        expect(screen.getByTestId("project-switcher-trigger")).toHaveTextContent("全部项目");
      });
      fireEvent.doubleClick(screen.getByTestId("col1-resize-handle"));

      // Return to global overview, click pulse card body -> stays in All Projects scope and opens cross-project board inline
      fireEvent.click(screen.getByTestId("project-view-tab-board"));
      fireEvent.click(await screen.findByTestId("col2-studio-tool-overview"));
      const cardA = await screen.findByTestId(`project-pulse-card-${PROJECT_A.id}`);
      fireEvent.click(cardA);
      await waitFor(() => {
        const trigger = screen.getByTestId("project-switcher-trigger");
        expect(trigger).toHaveAttribute("data-scope", "all");
        expect(trigger).toHaveAttribute("aria-label", expect.stringContaining("全部项目"));
        expect(trigger).toHaveAttribute("title", expect.stringContaining("全部项目"));
        expect(screen.getByTestId("board-page-header")).toBeInTheDocument();
        expect(screen.getByTestId("v3-project-board-home")).toHaveAttribute("data-board-scope", "all");
      });
    });

    it("hides redundant topbar-back-button when activeTab is settings and returns via V1SettingsSidebar", async () => {
      installTrackCMockFetch();
      renderApp();

      // Navigate from board into settings via ⌘, shortcut (records drill navigation target)
      await screen.findByTestId("project-switcher-trigger");
      fireEvent.keyDown(window, { key: ",", code: "Comma", metaKey: true });

      const settingsSidebar = await screen.findByTestId("v1-settings-sidebar");
      expect(screen.getByTestId("primary-icon-rail")).toBeInTheDocument();
      expect(await screen.findByTestId("studio-settings-view")).toBeInTheDocument();
      expect(within(settingsSidebar).getByTestId("settings-back-to-workspace")).toBeInTheDocument();
      expect(screen.queryByTestId("topbar-back-button")).toBeNull();

      fireEvent.click(within(settingsSidebar).getByTestId("settings-back-to-workspace"));
      await waitFor(() => {
        expect(screen.queryByTestId("v1-settings-sidebar")).toBeNull();
        expect(screen.getByTestId("project-switcher-trigger")).toBeInTheDocument();
      });
    });

    it("keeps 项目设置 in-project via ProjectSwitcherPopover and links global dispatch settings back with DeleteProjectConfirmDialog", async () => {
      const user = userEvent.setup();
      const deleteSpy = vi.spyOn(api, "deleteProject").mockResolvedValue({ ok: true } as never);
      installTrackCMockFetch();
      renderApp();

      // Switch to Project B via top switcher
      await user.click(await screen.findByTestId("project-switcher-trigger"));
      await user.click(await screen.findByTestId(`project-switcher-item-${PROJECT_B.id}`));
      await waitFor(() => {
        const trigger = screen.getByTestId("project-switcher-trigger");
        expect(trigger).toHaveAttribute("aria-label", expect.stringContaining("深渊棋局"));
        expect(trigger).toHaveAttribute("title", expect.stringContaining("深渊棋局"));
      });

      // ProjectSwitcherPopover 项目设置 stays inside the active project's 团队 → 项目配置 (no kick-out to global settings)
      await user.click(await screen.findByTestId("project-switcher-trigger"));
      await user.click(await screen.findByTestId("project-switcher-project-settings"));
      await waitFor(() => {
        expect(screen.getByTestId("col2-team-panel")).toBeInTheDocument();
        expect(screen.getByTestId("col2-team-project-settings")).toHaveAttribute("data-active", "true");
        expect(screen.queryByTestId("v1-settings-sidebar")).toBeNull();
      });

      // Open global settings -> dispatch via Codex avatar menu -> verify scope clarification + 1-click jump back to in-project config
      await user.click(screen.getByTestId("account-menu-trigger"));
      await user.click(within(await screen.findByTestId("account-menu-popover")).getByTestId("nav-settings"));
      const settingsSidebar = await screen.findByTestId("v1-settings-sidebar");
      expect(screen.getByTestId("primary-icon-rail")).toBeInTheDocument();
      await user.click(within(settingsSidebar).getByTestId("settings-nav-dispatch"));
      expect(within(settingsSidebar).getByTestId("settings-nav-dispatch")).toHaveAttribute(
        "data-active",
        "true",
      );
      expect(screen.queryByTestId("topbar-back-button")).toBeNull();
      expect(await screen.findByTestId("settings-jump-project-config")).toBeInTheDocument();

      // Jump link returns straight to active project's 团队 → 项目配置
      await user.click(screen.getByTestId("settings-jump-project-config"));
      await waitFor(() => {
        expect(screen.getByTestId("col2-team-panel")).toBeInTheDocument();
        expect(screen.getByTestId("col2-team-project-settings")).toHaveAttribute("data-active", "true");
      });

      // Return to global dispatch settings and confirm DeleteProjectConfirmDialog requires exact project name
      await user.click(screen.getByTestId("account-menu-trigger"));
      await user.click(within(await screen.findByTestId("account-menu-popover")).getByTestId("nav-settings"));
      await user.click(await screen.findByTestId("settings-nav-dispatch"));
      const settingsDeleteBtn = await screen.findByTestId("settings-project-delete-btn");
      await user.click(settingsDeleteBtn);
      const settingsDialog = await screen.findByTestId("delete-project-confirm-dialog");
      expect(settingsDialog).toHaveAttribute("role", "dialog");
      const confirmBtn = screen.getByTestId(
        "delete-project-confirm-dialog-confirm",
      ) as HTMLButtonElement;
      expect(confirmBtn.disabled).toBe(true);
      await user.type(within(settingsDialog).getByRole("textbox"), "深渊棋局");
      expect(confirmBtn.disabled).toBe(false);
      await user.click(confirmBtn);

      await waitFor(() => {
        expect(deleteSpy).toHaveBeenCalledWith(PROJECT_B.id);
      });
    });

    it("displays calm neutral labels instead of misleading 0% for zero/unconfigured quota and opens 额度与订阅", async () => {
      expect(formatSidebarFooterQuotaLabel(null, false).label).toBe("额度与订阅");
      expect(formatSidebarFooterQuotaLabel(makeUsageSummary(), false).label).toBe("未配置额度");
      expect(
        formatSidebarFooterQuotaLabel(
          makeUsageSummary({
            level: "critical",
            label: "已达上限",
            ratio: 1,
            percent: 100,
            measurableCount: 1,
            totalTodayCostUsd: 0,
          }),
          false,
        ).label,
      ).not.toContain("0%");
      expect(
        formatSidebarFooterQuotaLabel(
          makeUsageSummary({
            level: "plenty",
            label: "充裕",
            ratio: 0.32,
            percent: 32,
            measurableCount: 1,
          }),
          false,
        ).label,
      ).toBe("剩 68%");

      const onOpenQuotaSettings = vi.fn();
      const { rerender } = render(
        <SubscriptionQuotaEntry
          variant="sidebar-footer"
          usage={makeUsageSummary()}
          loading={false}
          error={null}
          open={false}
          onOpenChange={vi.fn()}
          onRefresh={vi.fn()}
          onOpenQuotaSettings={onOpenQuotaSettings}
        />,
      );
      const trigger = screen.getByTestId("subscription-quota-trigger");
      expect(trigger.textContent?.trim()).toBe("未配置额度");
      expect(trigger.textContent).not.toContain("0%");
      expect(trigger).toHaveAttribute("data-quota-state", "unconfigured");

      rerender(
        <SubscriptionQuotaEntry
          variant="sidebar-footer"
          usage={makeUsageSummary()}
          loading={false}
          error={null}
          open
          onOpenChange={vi.fn()}
          onRefresh={vi.fn()}
          onOpenQuotaSettings={onOpenQuotaSettings}
        />,
      );
      const popover = await screen.findByTestId("subscription-quota-popover");
      fireEvent.click(within(popover).getByTestId("quota-popover-settings-button"));
      expect(onOpenQuotaSettings).toHaveBeenCalledTimes(1);
    });

    it("keeps zero hardcoded hex and zero backdrop-filter across Track C files and preserves 1fe9316 switch invariant", () => {
      const files = [
        "src/components/v3/projects/DeleteProjectConfirmDialog.tsx",
        "src/components/v3/global/GlobalOverviewView.tsx",
        "src/components/v3/global/ProjectPulseCard.tsx",
        "src/components/v3/shell/col2/StudioCenterCol2Panel.tsx",
        "src/components/v3/shell/col2/SettingsCol2Panel.tsx",
        "src/lib/v3/studio-col2-store.ts",
        "src/components/v3/shell/ProjectSwitcherPopover.tsx",
        "src/components/v3/settings/SettingsProjectAutomationsSection.tsx",
        "src/components/SubscriptionQuotaEntry.tsx",
        "src/components/settings/SettingsControls.tsx",
        "src/styles/v3/shell.css",
        "src/styles/v3/settings.css",
      ];
      for (const rel of files) {
        const content = fs.readFileSync(path.join(WEB_ROOT, rel), "utf8");
        expect(content, `${rel} must have zero hardcoded hex`).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
        expect(content, `${rel} must have zero backdrop-filter`).not.toMatch(/backdrop-filter/i);
      }

      const controlsSrc = fs.readFileSync(
        path.join(WEB_ROOT, "src/components/settings/SettingsControls.tsx"),
        "utf8",
      );
      expect(controlsSrc).toMatch(/gs-switch-control relative/);
      expect(controlsSrc).toMatch(/sr-only top-0 left-0/);
    });

    it("routes v1-nav-preview strictly to center view without opening right dock (V-01)", async () => {
      const user = userEvent.setup();
      installTrackCMockFetch();
      renderApp();

      const previewBtn = await screen.findByTestId("v1-nav-preview");
      expect(previewBtn).toHaveAttribute("data-active", "false");
      expect(previewBtn).not.toHaveAttribute("data-dock-open", "true");

      await user.click(previewBtn);
      await waitFor(() => {
        expect(screen.getByTestId("v1-nav-preview")).toHaveAttribute("data-active", "true");
      });
      expect(screen.getByTestId("v1-nav-preview")).not.toHaveAttribute("data-dock-open", "true");
      expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();
    });
  });
});

describe("[ui-v3-g23-settings-project-scope]", () => {
  const NOW = 1_766_500_000_000;

  function makeProject(id: string, name: string, status: Project["status"] = "active"): Project {
    return {
      id,
      slug: id,
      name,
      description: "",
      engineType: "unity",
      priority: 50,
      status,
      defaultWorkspaceMode: "git_worktree",
      baseBranch: "main",
      gitRemote: "origin",
      artifactRetentionDays: 30,
      settings: {},
      createdAt: NOW,
      updatedAt: NOW,
    };
  }

  function makeMember(projectId: string, memberId: string, displayName: string): ProjectOrgMember {
    return {
      id: `pm-${projectId}-${memberId}`,
      projectId,
      memberId,
      kind: "bot",
      slug: memberId,
      displayName,
      userId: null,
      orgRole: "specialist",
      title: "机器人",
      reportsToMemberId: null,
      permissions: {} as ProjectOrgMember["permissions"],
      notifyPrefs: {},
      avatar: {},
      sourceTemplateId: null,
      sourceTemplateVersion: null,
      templateSnapshot: {},
      overrides: {},
      enabled: true,
      isActive: true,
      joinedAt: NOW,
    };
  }

  function makeAutomation(projectId: string, id: string, memberId: string, name: string): OrgMemberAutomation {
    return {
      id,
      projectId,
      memberId,
      name,
      description: "",
      triggerKind: "once",
      triggerConfig: { watchMergeMaxFixAttempts: 2 },
      precheck: { skipIfMemberPaused: true },
      actionKind: "post_message",
      actionConfig: {},
      enabled: true,
      status: "active",
      attempts: 0,
      maxAttempts: 100,
      cooldownSeconds: 60,
      maxRunsPerHour: 12,
      maxRunsPerDay: 48,
      lastRunAt: null,
      lastStatus: null,
      nextRunAt: null,
      createdAt: NOW,
      updatedAt: NOW,
    } as OrgMemberAutomation;
  }

  function makeUser(overrides: Partial<User> = {}): User {
    return makeSharedUser({ createdAt: NOW, updatedAt: NOW, ...overrides });
  }

  function makeStudioContext(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
    return {
      authStatus: "authenticated",
      user: makeUser(),
      setUser: vi.fn(),
      projects: [
        makeProject("p-star", "星际幸存者"),
        makeProject("p-mist", "雾岛侦探社"),
      ],
      selectedProjectId: "p-star",
      activeTab: "settings",
      setActiveTab: vi.fn(),
      theme: "dark",
      toggleTheme: vi.fn(),
      studioThemeId: "studio-quiet-dark",
      studioTheme: {} as StudioContextValue["studioTheme"],
      setStudioTheme: vi.fn(),
      resetStudioTheme: vi.fn(),
      notificationsEnabled: true,
      setNotificationsEnabled: vi.fn(),
      sendShortcut: "enter",
      setSendShortcut: vi.fn(),
      runtimeStatus: null,
      studioSettings: {
        dispatcherAgent: "opencode2",
        dispatcherModel: "",
        workerAgent: "opencode2",
        workerModel: "",
        outputLanguage: "zh-CN",
        trustLevel: "key_decisions",
        maxAutoHealRounds: 2,
        fastPathEnabled: true,
        tierT1Model: "",
        tierT2Model: "",
        tierT3Model: "",
        dailyBudgetUsd: 12,
        workerStallTimeoutSec: 900,
        evolutionMode: "approval_required",
        maxConcurrentWorkers: 3,
        mergeAutoL0: true,
        mergeStrategy: "no_ff",
        taskRouting: {} as NonNullable<StudioContextValue["studioSettings"]>["taskRouting"],
        modelFallbackPolicy: { ...DEFAULT_MODEL_FALLBACK_POLICY },
        updatedAt: NOW,
      },
      orgFeatureFlags: { org_member_templates_v1: true } as StudioContextValue["orgFeatureFlags"],
      refreshOrgFeatureFlags: vi.fn().mockResolvedValue(undefined),
      setStudioSettingsSnapshot: vi.fn(),
      studioPlugins: [],
      refreshStudioPlugins: vi.fn().mockResolvedValue(undefined),
      setStudioPluginsSnapshot: vi.fn(),
      subscriptionUsage: null,
      setSubscriptionUsageSnapshot: vi.fn(),
      settingsSection: "dispatch",
      setSettingsSection: vi.fn(),
      settingsAnchorId: null,
      clearSettingsAnchorId: vi.fn(),
      can: () => true,
      loadingData: false,
      refreshAll: vi.fn().mockResolvedValue(undefined),
      refreshRuntimeAndDispatch: vi.fn().mockResolvedValue(undefined),
      triggerServerRestart: vi.fn().mockResolvedValue(undefined),
      triggerSelfRebuildAndRestart: vi.fn().mockResolvedValue(undefined),
      triggerClientUiReload: vi.fn(),
      accountModalOpen: false,
      setAccountModalOpen: vi.fn(),
      reopenOnboarding: vi.fn().mockResolvedValue(undefined),
      logout: vi.fn().mockResolvedValue(undefined),
      connectionChannel: "local",
      connectionSwitching: false,
      switchConnectionChannel: vi.fn().mockResolvedValue(undefined),
      lanDiscoveryStatus: null,
      refreshLanDiscoveryStatus: vi.fn().mockResolvedValue(undefined),
      approveLanPairing: vi.fn().mockResolvedValue(undefined),
      rejectLanPairing: vi.fn().mockResolvedValue(undefined),
      revokePairedDevice: vi.fn().mockResolvedValue(undefined),
      canGoBackNavigation: false,
      goBackNavigation: vi.fn(),
      members: [],
      orgTurnsVersionByProject: {},
      ...overrides,
    } as StudioContextValue;
  }

  describe("G-23 Settings project-scoped automations & cost guardrails", () => {
    beforeEach(() => {
      window.localStorage.clear();
      vi.restoreAllMocks();
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    function mockProjectApis() {
      const membersSpy = vi
        .spyOn(api, "listProjectOrgMembers")
        .mockImplementation(
          async (projectId) =>
            ({
              members:
                projectId === "p-mist"
                  ? [makeMember("p-mist", "bot-mist", "苏策划")]
                  : [makeMember("p-star", "bot-star", "周程序")],
            }) as never,
        );
      const listAutoSpy = vi
        .spyOn(api, "listProjectAutomations")
        .mockImplementation(async (projectId) => ({
          automations:
            projectId === "p-mist"
              ? [makeAutomation("p-mist", "auto-mist", "bot-mist", "雾岛对话死路巡检")]
              : [makeAutomation("p-star", "auto-star", "bot-star", "星际合入监视")],
        }));
      const costsSpy = vi
        .spyOn(api, "getProjectOrgCosts")
        .mockImplementation(async (projectId) => ({
          projectId,
          windowDays: 7,
          coordinationCostUsd: projectId === "p-mist" ? 1.25 : 0.45,
          coordinationTurns: 2,
          coordinationTokens: 500,
          executionCostUsd: 0,
          executionTokens: 0,
          totalCostUsd: projectId === "p-mist" ? 1.25 : 0.45,
          overheadRatioPct: 100,
          heldTurns: 0,
          heldByReason: {},
          dailyBudgetUsd: 10,
          byMember: [],
          byItem: [],
        }) as never);
      const turnsSpy = vi
        .spyOn(api, "listProjectBotTurns")
        .mockResolvedValue({ turns: [], pool: null } as never);
      const guardrailsSpy = vi
        .spyOn(api, "getProjectOrgGuardrails")
        .mockImplementation(async (projectId) => ({
          config: {
            maxHopCount: 4,
            maxConsecutiveBotMessagesInThread: 6,
            maxTurnsPerBotPerHour: 30,
            maxTurnsPerBotPerDay: 300,
            defaultBotDailyTokens: 200000,
            defaultBotDailyUsd: 5,
            projectDailyBudgetUsd: projectId === "p-mist" ? 20 : 10,
            maxConsecutiveEmptyTurns: 3,
            ticketFailureCircuitBreakerThreshold: 3,
            suppressBotAckOnlyMessages: true,
            botPoolProjectConcurrency: 2,
            botPoolStudioConcurrency: 4,
            defaultAllowR2CodeSummary: false,
          },
          events:
            projectId === "p-mist"
              ? [
                  {
                    id: "ev-mist",
                    projectId,
                    guardrailCode: "budget_warn",
                    severity: "warning",
                    summary: "雾岛预算接近阈值",
                    detail: {},
                    createdAt: NOW,
                  },
                ]
              : [],
        }) as never);

      return { membersSpy, listAutoSpy, costsSpy, turnsSpy, guardrailsSpy };
    }

    it("switches projects, reloads automations/costs/guardrails without leaking previous project, and persists selection", async () => {
      const user = userEvent.setup();
      const spies = mockProjectApis();

      const { unmount } = render(
        <StudioContext.Provider value={makeStudioContext()}>
          <StudioSettingsView />
        </StudioContext.Provider>,
      );

      expect(screen.getByText("项目级自动化与成本护栏 · 选择项目")).toBeInTheDocument();
      expect(screen.getByTestId("settings-org-automations-scope-note")).toHaveTextContent(
        "按所选单个项目生效",
      );
      expect(await screen.findByText("星际合入监视")).toBeInTheDocument();
      expect(screen.getByTestId("org-automations-scope-badge")).toHaveTextContent("项目级 · 星际幸存者");
      expect(screen.getByTestId("org-cost-guardrails-scope-badge")).toHaveTextContent("项目级 · 星际幸存者");

      const selector = screen.getByTestId("settings-automation-project-select");
      await selectStudioOption(user, selector, "p-mist");

      expect(window.localStorage.getItem(AUTOMATION_PROJECT_KEY)).toBe("p-mist");
      expect(await screen.findByText("雾岛对话死路巡检")).toBeInTheDocument();
      expect(screen.queryByText("星际合入监视")).toBeNull();
      expect(await screen.findByText("雾岛预算接近阈值")).toBeInTheDocument();
      expect(spies.membersSpy).toHaveBeenCalledWith("p-mist");
      expect(spies.listAutoSpy).toHaveBeenCalledWith("p-mist");
      expect(spies.costsSpy).toHaveBeenCalledWith("p-mist", 7);
      expect(spies.turnsSpy).toHaveBeenCalledWith("p-mist", 30);
      expect(spies.guardrailsSpy).toHaveBeenCalledWith("p-mist", 30);

      // Remount restores persisted p-mist even though selectedProjectId is p-star
      unmount();
      spies.listAutoSpy.mockClear();
      render(
        <StudioContext.Provider value={makeStudioContext({ selectedProjectId: "p-star" })}>
          <StudioSettingsView />
        </StudioContext.Provider>,
      );
      expect(await screen.findByText("雾岛对话死路巡检")).toBeInTheDocument();
      expect(spies.listAutoSpy).toHaveBeenCalledWith("p-mist");
    });

    it("wires create, pause/resume, trigger, run history, and delete callbacks to existing APIs", async () => {
      mockProjectApis();
      const createSpy = vi
        .spyOn(api, "createProjectAutomation")
        .mockResolvedValue({ automation: makeAutomation("p-star", "auto-new", "bot-star", "每日检查") });
      const updateSpy = vi
        .spyOn(api, "updateProjectAutomation")
        .mockResolvedValue({ automation: { ...makeAutomation("p-star", "auto-star", "bot-star", "星际合入监视"), enabled: false } });
      const triggerSpy = vi
        .spyOn(api, "triggerProjectAutomation")
        .mockResolvedValue({ run: null });
      const runsSpy = vi
        .spyOn(api, "listProjectAutomationRuns")
        .mockResolvedValue({
          runs: [
            {
              id: "r-1",
              automationId: "auto-star",
              projectId: "p-star",
              triggerEvent: "manual",
              idempotencyKey: "k-1",
              status: "executed",
              summary: "触发完成",
              detail: {},
              createdAt: NOW,
            },
          ],
        } as never);
      const deleteSpy = vi
        .spyOn(api, "deleteProjectAutomation")
        .mockResolvedValue({ ok: true });

      render(
        <StudioContext.Provider value={makeStudioContext()}>
          <StudioSettingsView />
        </StudioContext.Provider>,
      );

      const row = await screen.findByTestId("automation-row-auto-star");
      fireEvent.change(screen.getByTestId("automation-name-input"), {
        target: { value: "每日检查" },
      });
      await waitFor(() => {
        expect(screen.getByTestId("automation-create-btn")).not.toBeDisabled();
      });
      fireEvent.click(screen.getByTestId("automation-create-btn"));
      await waitFor(() => {
        expect(createSpy).toHaveBeenCalledWith(
          "p-star",
          expect.objectContaining({ memberId: "bot-star", name: "每日检查" }),
        );
      });

      fireEvent.click(within(row).getByTestId("automation-more-auto-star"));
      fireEvent.click(await screen.findByTestId("automation-toggle-auto-star"));
      await waitFor(() => {
        expect(updateSpy).toHaveBeenCalledWith("p-star", "auto-star", { enabled: false });
      });

      fireEvent.click(within(row).getByTestId("automation-trigger-auto-star"));
      await waitFor(() => {
        expect(triggerSpy).toHaveBeenCalledWith("p-star", "auto-star");
      });

      fireEvent.click(within(row).getByTestId("automation-more-auto-star"));
      fireEvent.click(await screen.findByTestId("automation-runs-auto-star"));
      await waitFor(() => {
        expect(runsSpy).toHaveBeenCalledWith("p-star", "auto-star", 20);
        expect(screen.getByText(/触发完成/)).toBeInTheDocument();
      });

      fireEvent.click(within(row).getByTestId("automation-more-auto-star"));
      fireEvent.click(await screen.findByTestId("automation-delete-auto-star"));
      await waitFor(() => {
        expect(deleteSpy).toHaveBeenCalledWith("p-star", "auto-star");
      });
    });

    it("renders empty state when there are no active projects and skips API calls", () => {
      const spies = mockProjectApis();
      render(
        <StudioContext.Provider
          value={makeStudioContext({ projects: [makeProject("p-arch", "已归档", "archived")] })}
        >
          <StudioSettingsView />
        </StudioContext.Provider>,
      );

      expect(screen.getByTestId("settings-org-automations-empty")).toBeInTheDocument();
      expect(spies.membersSpy).not.toHaveBeenCalled();
      expect(spies.listAutoSpy).not.toHaveBeenCalled();
    });

    it("filters inaccessible projects via RBAC, ignores unauthorized persisted id, and shows no-permission state", async () => {
      const user = userEvent.setup();
      const spies = mockProjectApis();
      const allProjects = [
        makeProject("p-star", "星际幸存者"),
        makeProject("p-secret", "机密项目"),
      ];
      const limitedUser = makeUser({
        role: "member",
        allProjects: false,
        permissions: ["view"],
        projectAccess: [
          {
            id: "pa-1",
            userId: "u-admin",
            projectId: "p-star",
            permissionsOverride: null,
            createdAt: NOW,
          },
        ],
      });
      expect(
        filterAccessibleAutomationProjects(allProjects, limitedUser).map((p) => p.id),
      ).toEqual(["p-star"]);

      // Persisted unauthorized project id must fall back to p-star and never call p-secret
      window.localStorage.setItem(AUTOMATION_PROJECT_KEY, "p-secret");
      const { unmount } = render(
        <StudioContext.Provider
          value={makeStudioContext({
            user: limitedUser,
            projects: allProjects,
            can: (perm, projectId) =>
              perm === "view" && (!projectId || projectId === "p-star"),
          })}
        >
          <StudioSettingsView />
        </StudioContext.Provider>,
      );

      expect(await screen.findByText("星际合入监视")).toBeInTheDocument();
      expect(spies.listAutoSpy).toHaveBeenCalledWith("p-star");
      expect(spies.listAutoSpy).not.toHaveBeenCalledWith("p-secret");

      await user.click(screen.getByTestId("settings-automation-project-select"));
      const listbox = await screen.findByRole("listbox");
      expect(within(listbox).queryByText("机密项目")).toBeNull();
      expect(within(listbox).getByText("星际幸存者")).toBeInTheDocument();
      unmount();

      spies.listAutoSpy.mockClear();
      render(
        <StudioContext.Provider
          value={makeStudioContext({
            user: makeUser({ role: "member", allProjects: false, projectAccess: [] }),
            projects: allProjects,
            can: () => false,
          })}
        >
          <StudioSettingsView />
        </StudioContext.Provider>,
      );
      expect(screen.getByTestId("settings-org-automations-no-permission")).toBeInTheDocument();
      expect(spies.listAutoSpy).not.toHaveBeenCalled();
    });

    it("surfaces retryable error banner when loading project members fails", async () => {
      mockProjectApis();
      const membersSpy = vi
        .spyOn(api, "listProjectOrgMembers")
        .mockRejectedValueOnce(new Error("权限校验失败"))
        .mockResolvedValueOnce({
          members: [makeMember("p-star", "bot-star", "周程序")],
        } as never);

      render(
        <StudioContext.Provider value={makeStudioContext()}>
          <StudioSettingsView />
        </StudioContext.Provider>,
      );

      const errBanner = await screen.findByTestId("settings-org-automations-error");
      expect(errBanner).toHaveTextContent("权限校验失败");
      fireEvent.click(screen.getByTestId("settings-org-automations-retry"));
      await waitFor(() => {
        expect(screen.queryByTestId("settings-org-automations-error")).toBeNull();
      });
      expect(membersSpy).toHaveBeenCalledTimes(2);
    });
  });
});

describe("[ui-v3-settings-ia]", () => {
  function createJsonRes(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }

  function makeAdminUser() {
    return {
      id: "u-admin",
      username: "admin",
      displayName: "制作人",
      role: "admin" as const,
      isActive: true,
      allProjects: true,
      mustChangePassword: false,
      permissions: [
        "view" as const,
        "discuss" as const,
        "task_manage" as const,
        "project_manage" as const,
        "governance_manage" as const,
        "user_manage" as const,
      ],
      createdAt: 1_765_000_000_000,
    };
  }

  function makeMockStudioContext(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
    return {
      authStatus: "authenticated",
      user: makeAdminUser(),
      setUser: vi.fn(),
      projects: [{ id: "p-1", name: "StarRunner", status: "active" } as StudioContextValue["projects"][number]],
      selectedProjectId: "p-1",
      activeTab: "settings",
      setActiveTab: vi.fn(),
      theme: "dark",
      toggleTheme: vi.fn(),
      studioThemeId: "studio-quiet-dark",
      studioTheme: {} as StudioContextValue["studioTheme"],
      setStudioTheme: vi.fn(),
      resetStudioTheme: vi.fn(),
      notificationsEnabled: true,
      setNotificationsEnabled: vi.fn(),
      sendShortcut: "enter",
      setSendShortcut: vi.fn(),
      runtimeStatus: null,
      studioSettings: {
        dispatcherAgent: "opencode2",
        dispatcherModel: "",
        workerAgent: "opencode2",
        workerModel: "",
        outputLanguage: "zh-CN",
        trustLevel: "key_decisions",
        maxAutoHealRounds: 2,
        fastPathEnabled: true,
        tierT1Model: "",
        tierT2Model: "",
        tierT3Model: "",
        dailyBudgetUsd: 12,
        workerStallTimeoutSec: 900,
        evolutionMode: "approval_required",
        maxConcurrentWorkers: 3,
        mergeAutoL0: true,
        mergeStrategy: "no_ff",
        taskRouting: {} as NonNullable<StudioContextValue["studioSettings"]>["taskRouting"],
        modelFallbackPolicy: { ...DEFAULT_MODEL_FALLBACK_POLICY },
        updatedAt: 1_765_000_000_000,
      },
      orgFeatureFlags: { org_member_templates_v1: true } as StudioContextValue["orgFeatureFlags"],
      refreshOrgFeatureFlags: vi.fn().mockResolvedValue(undefined),
      setStudioSettingsSnapshot: vi.fn(),
      studioPlugins: [],
      refreshStudioPlugins: vi.fn().mockResolvedValue(undefined),
      setStudioPluginsSnapshot: vi.fn(),
      subscriptionUsage: null,
      setSubscriptionUsageSnapshot: vi.fn(),
      settingsSection: "general",
      setSettingsSection: vi.fn(),
      settingsAnchorId: null,
      clearSettingsAnchorId: vi.fn(),
      can: () => true,
      loadingData: false,
      refreshAll: vi.fn().mockResolvedValue(undefined),
      refreshRuntimeAndDispatch: vi.fn().mockResolvedValue(undefined),
      triggerServerRestart: vi.fn().mockResolvedValue(undefined),
      triggerSelfRebuildAndRestart: vi.fn().mockResolvedValue(undefined),
      triggerClientUiReload: vi.fn(),
      accountModalOpen: false,
      setAccountModalOpen: vi.fn(),
      reopenOnboarding: vi.fn().mockResolvedValue(undefined),
      logout: vi.fn().mockResolvedValue(undefined),
      connectionChannel: "local",
      connectionSwitching: false,
      switchConnectionChannel: vi.fn().mockResolvedValue(undefined),
      lanDiscoveryStatus: null,
      refreshLanDiscoveryStatus: vi.fn().mockResolvedValue(undefined),
      approveLanPairing: vi.fn().mockResolvedValue(undefined),
      rejectLanPairing: vi.fn().mockResolvedValue(undefined),
      revokePairedDevice: vi.fn().mockResolvedValue(undefined),
      canGoBackNavigation: false,
      goBackNavigation: vi.fn(),
      ...overrides,
    } as StudioContextValue;
  }

  describe("UI v3 P5-A Settings Center IA, Theme Mode, Startup, Security & Studio Panels", () => {
    beforeEach(() => {
      window.localStorage.clear();
    });

    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    it("defines 3 groups / 12 sections and keeps backward-compatible aliases", () => {
      expect(SETTINGS_GROUPS.map((g) => g.id)).toEqual([
        "preferences",
        "agents",
        "connections",
      ]);
      expect(SETTINGS_SECTIONS).toHaveLength(12);
      expect(normalizeSettingsSection("members")).toBe("templates");
      expect(normalizeSettingsSection("member_templates")).toBe("templates");
      expect(normalizeSettingsSection("efficiency")).toBe("quotas");
      expect(normalizeSettingsSection("studio-members")).toBe("studio_members");
      expect(normalizeSettingsSection("org-channels")).toBe("channels");
      expect(resolveSettingsSectionForAnchor("settings-member-templates-section")).toBe("templates");
      expect(searchSettingsCatalog("预算").some((e) => e.sectionId === "quotas")).toBe(true);
      expect(searchSettingsCatalog("no-such-setting-xyz-123")).toEqual([]);
    });

    it("supports theme mode (light/dark/system), 6 curated palettes with SVG swatches, all 34 themes, and hover preview", async () => {
      const user = userEvent.setup();
      const onSelectTheme = vi.fn();
      const onToggleMode = vi.fn();
      const onResetTheme = vi.fn();

      render(
        <ThemePickerSection
          studioThemeId="studio-quiet-dark"
          onSelectTheme={onSelectTheme}
          onToggleMode={onToggleMode}
          onResetTheme={onResetTheme}
        />,
      );

      expect(CURATED_THEME_CHOICES).toHaveLength(6);
      const curatedGrid = screen.getByTestId("settings-theme-curated");
      expect(curatedGrid.querySelectorAll("svg.gs-v3-theme-curated-swatch-svg")).toHaveLength(6);
      expect(screen.getByTestId("settings-theme-more-hint")).toHaveTextContent(
        `共 ${STUDIO_THEMES.length} 套`,
      );
      expect(STUDIO_THEMES.length).toBe(34);

      // Hover preview on Nord card updates preview stage
      await user.hover(screen.getByTestId("settings-theme-curated-nord"));
      expect(screen.getByTestId("settings-theme-preview-stage")).toHaveAttribute(
        "data-preview-theme-id",
        "nord",
      );
      await user.unhover(screen.getByTestId("settings-theme-curated-nord"));
      expect(screen.getByTestId("settings-theme-preview-stage")).toHaveAttribute(
        "data-preview-theme-id",
        "studio-quiet-dark",
      );

      // Switch to Follow System mode -> persists preference and enables reset even on default dark theme
      await user.click(screen.getByTestId("settings-theme-mode-system"));
      expect(readThemeModePreference()).toBe("system");
      const resetBtn = screen.getByTestId("settings-theme-reset-button");
      expect(resetBtn).not.toBeDisabled();
      await user.click(resetBtn);
      expect(readThemeModePreference()).toBe("dark");
      expect(onResetTheme).toHaveBeenCalledTimes(1);

      // Opening「更多主题」shows all 34 theme options
      await user.click(screen.getByTestId("settings-theme-select"));
      const listbox = await screen.findByTestId("settings-theme-listbox");
      expect(within(listbox).getAllByRole("option")).toHaveLength(STUDIO_THEMES.length);
    });

    it("pre-applies system theme before boot and reacts to prefers-color-scheme changes", () => {
      window.localStorage.setItem(THEME_MODE_KEY, "system");
      expect(applySystemThemeModeBeforeBoot(window.localStorage, "light")).toBe("studio-quiet-light");
      expect(applySystemThemeModeBeforeBoot(window.localStorage, "dark")).toBe("studio-quiet-dark");

      const handlerRef: { current: ((e: { matches: boolean }) => void) | null } = {
        current: null,
      };
      vi.stubGlobal("matchMedia", () => ({
        matches: false, // light
        media: "(prefers-color-scheme: dark)",
        onchange: null,
        addEventListener: (_: string, cb: (e: { matches: boolean }) => void) => {
          handlerRef.current = cb;
        },
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }));

      const toggleTheme = vi.fn();
      writeThemeModePreference("system");
      render(
        <StudioContext.Provider value={makeMockStudioContext({ theme: "dark", toggleTheme })}>
          <SystemThemeSync />
        </StudioContext.Provider>,
      );
      expect(toggleTheme).toHaveBeenCalledTimes(1);
      handlerRef.current?.({ matches: true });
      // Current mock prop is still dark, so matches=true matches dark
      expect(toggleTheme).toHaveBeenCalledTimes(1);
    });

    it("persists gamestudio_v3_startup and aligns with resolveStartupLocation", async () => {
      const user = userEvent.setup();
      render(
        <StudioContext.Provider value={makeMockStudioContext({ settingsSection: "general" })}>
          <StudioSettingsView />
        </StudioContext.Provider>,
      );

      const startupSelect = screen.getByTestId("settings-startup-select");
      await selectStudioOption(user, startupSelect, "global_overview");
      expect(readStartupPreference()).toBe("global_overview");
      expect(window.localStorage.getItem(STARTUP_PREF_KEY)).toBe("global_overview");

      expect(
        resolveStartupLocation({
          pref: "global_overview",
          lastProjectId: "p-1",
          projects: [{ id: "p-1", status: "active" }],
        }).activeTab,
      ).toBe("global_board");
      expect(
        resolveStartupLocation({
          pref: "last_project_board",
          lastProjectId: "p-1",
          projects: [{ id: "p-1", status: "active" }],
        }),
      ).toMatchObject({ activeTab: "chat", projectId: "p-1", viewMode: "overview" });
    });

    it("handles anchor redirect without snapping back, loading skeleton, and save error banner + retry (ext-settings-error-loading)", async () => {
      const user = userEvent.setup();
      let settingsPatchFail = true;
      let mockSettings = {
        dispatcherAgent: "opencode2",
        dispatcherModel: "",
        workerAgent: "opencode2",
        workerModel: "",
        outputLanguage: "zh-CN",
        trustLevel: "key_decisions" as const,
        maxAutoHealRounds: 2,
        fastPathEnabled: true,
        tierT1Model: "",
        tierT2Model: "",
        tierT3Model: "",
        dailyBudgetUsd: 12,
        workerStallTimeoutSec: 900,
        evolutionMode: "approval_required" as const,
        maxConcurrentWorkers: 3,
        mergeAutoL0: true,
        mergeStrategy: "no_ff" as const,
        taskRouting: {
          design: { enabled: true, providerId: "", modelId: "" },
          coding: { enabled: true, providerId: "", modelId: "" },
          frontend_ui: { enabled: true, providerId: "", modelId: "" },
          art_audio: { enabled: true, providerId: "", modelId: "" },
          qa_verify: { enabled: true, providerId: "", modelId: "" },
          docs_ops: { enabled: true, providerId: "", modelId: "" },
          integration: { enabled: true, providerId: "", modelId: "" },
        },
        modelFallbackPolicy: { ...DEFAULT_MODEL_FALLBACK_POLICY },
        updatedAt: 1_765_000_000_000,
      };
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = new URL(typeof input === "string" ? input : input.toString(), "http://127.0.0.1:3900");
          const method = (init?.method ?? "GET").toUpperCase();
          if (url.pathname === "/api/auth/me") {
            return createJsonRes({ user: makeAdminUser(), producerMemberId: "m-admin" });
          }
          if (url.pathname === "/api/studio/settings" && method === "GET") {
            return createJsonRes({ settings: structuredClone(mockSettings) });
          }
          if (url.pathname === "/api/studio/settings" && method === "PATCH") {
            if (settingsPatchFail) {
              return createJsonRes({ error: "Simulated save failure" }, 500);
            }
            const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
            mockSettings = {
              ...mockSettings,
              ...body,
              updatedAt: mockSettings.updatedAt + 1000,
            };
            return createJsonRes({ settings: structuredClone(mockSettings) });
          }
          if (url.pathname === "/api/runtime/providers") return createJsonRes({ driverName: "acp", providers: [] });
          if (url.pathname === "/api/runtime/status") return createJsonRes({ status: { available: true, appRunning: true, reachable: true, driverName: "acp", hosts: [], agents: [], providers: [] } });
          if (url.pathname === "/api/projects") return createJsonRes({ projects: [] });
          if (url.pathname === "/api/dispatch/overview") return createJsonRes({ projects: [], pendingDecisions: [] });
          if (url.pathname === "/api/inbox") return createJsonRes({ blockers: [], gates: [] });
          return createJsonRes({});
        }),
      );

      // Loading skeleton when loadingData=true and studioSettings=null on a server-config section
      const { unmount } = render(
        <StudioContext.Provider
          value={makeMockStudioContext({
            settingsSection: "dispatch",
            loadingData: true,
            studioSettings: null,
          })}
        >
          <StudioSettingsView />
        </StudioContext.Provider>,
      );
      expect(screen.getByTestId("settings-loading-skeleton")).toBeInTheDocument();
      unmount();

      // Error banner + retry + no anchor snap-back inside full App
      render(<App />);
      await user.click(await screen.findByTestId("account-menu-trigger"));
      await user.click(await screen.findByTestId("subscription-quota-trigger"));
      const popover = await screen.findByTestId("subscription-quota-popover");
      await user.click(within(popover).getByTestId("quota-popover-settings-button"));

      const settingsView = await screen.findByTestId("studio-settings-view");
      expect(screen.getByTestId("settings-nav-quotas")).toHaveAttribute("data-active", "true");
      await user.click(screen.getByTestId("settings-nav-updates"));
      expect(screen.getByTestId("settings-nav-updates")).toHaveAttribute("data-active", "true");

      await user.click(screen.getByTestId("settings-nav-dispatch"));
      expect(within(settingsView).getByTestId("dispatch-open-simulator-button")).toBeInTheDocument();
      await user.click(within(settingsView).getByTestId("settings-merge-auto-l0"));
      const banner = await within(settingsView).findByTestId("settings-save-error-banner");
      expect(banner).toHaveTextContent("保存失败");

      settingsPatchFail = false;
      await user.click(within(banner).getByTestId("settings-save-error-retry"));
      await waitFor(() => {
        expect(within(settingsView).queryByTestId("settings-save-error-banner")).toBeNull();
      });
    });

    it("renders AccountSecurityModal password strength, Escape close, and MemberTemplateEditorModal 12 v3 bots + 6 tones", async () => {
      const user = userEvent.setup();
      const setAccountModalOpen = vi.fn();
      render(
        <StudioContext.Provider
          value={makeMockStudioContext({ accountModalOpen: true, setAccountModalOpen })}
        >
          <AccountSecurityModal />
        </StudioContext.Provider>,
      );

      expect(screen.getByTestId("account-security-sessions")).toBeInTheDocument();
      const newPwd = screen.getByLabelText("新密码（≥6位）");
      await user.type(newPwd, "Str0ng!Pass#99");
      expect(screen.getByTestId("account-security-password-strength")).toHaveAttribute(
        "data-strength",
        "strong",
      );
      fireEvent.keyDown(window, { key: "Escape" });
      expect(setAccountModalOpen).toHaveBeenCalledWith(false);

      // MemberTemplateEditorModal: compact preview trigger opens AvatarPickerModal (no inline chip wall)
      render(
        <MemberTemplateEditorModal
          template={null}
          archetypes={[]}
          onClose={vi.fn()}
          onSaved={vi.fn()}
        />,
      );
      expect(screen.queryAllByTestId(/^tpl-editor-avatar-b\d+$/)).toHaveLength(0);
      expect(screen.queryAllByTestId(/^tpl-editor-tone-/)).toHaveLength(0);
      await user.click(screen.getByTestId("tpl-editor-open-avatar-modal"));
      expect(await screen.findByTestId("avatar-picker-modal")).toBeInTheDocument();
      expect(screen.getAllByTestId(/^avatar-modal-preset-studio-a-/)).toHaveLength(36);
      expect(screen.getAllByTestId(/^avatar-role-filter-/)).toHaveLength(10);
    });
  });
});

describe("[ui-v3-qr-pairing]", () => {
  const REPO_ROOT = path.resolve(__dirname, "../../..");

  const VALID_PAIRING_STRING = encodeRelayPairingString({
    relayUrl: "https://relay.example.com",
    nodeId: "mac-studio-home",
    relayToken: "gsrt_secret_token_123456",
    nodeName: "MacStudio",
  });

  function makeStudioStub(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
    return {
      theme: "dark",
      toggleTheme: vi.fn(),
      authStatus: "unauthenticated",
      authNotice: null,
      clearAuthNotice: vi.fn(),
      login: vi.fn().mockResolvedValue(undefined),
      loginWithSessionToken: vi.fn().mockResolvedValue(undefined),
      desktopServerStatusNotice: null,
      desktopServerError: null,
      desktopServerLogPath: null,
      desktopLaunchLogPath: null,
      desktopStaleServer: null,
      desktopServerCorsBlocked: false,
      localServerRecoveredSeq: 0,
      retryDesktopLocalServer: vi.fn().mockResolvedValue(undefined),
      stopStaleDesktopServerAndRetry: vi.fn().mockResolvedValue(undefined),
      ...overrides,
    } as unknown as StudioContextValue;
  }

  function renderQrMatrixToRgba(payload: string, scale = 4, margin = 4) {
    const qr = QRCode.create(payload, { errorCorrectionLevel: "M" });
    const size = (qr.modules.size + margin * 2) * scale;
    const rgba = new Uint8ClampedArray(size * size * 4);
    for (let i = 0; i < rgba.length; i += 4) {
      rgba[i] = 255;
      rgba[i + 1] = 255;
      rgba[i + 2] = 255;
      rgba[i + 3] = 255;
    }
    for (let r = 0; r < qr.modules.size; r += 1) {
      for (let c = 0; c < qr.modules.size; c += 1) {
        if (!qr.modules.data[r * qr.modules.size + c]) continue;
        for (let sy = 0; sy < scale; sy += 1) {
          for (let sx = 0; sx < scale; sx += 1) {
            const px = (c + margin) * scale + sx;
            const py = (r + margin) * scale + sy;
            const idx = (py * size + px) * 4;
            rgba[idx] = 0;
            rgba[idx + 1] = 0;
            rgba[idx + 2] = 0;
            rgba[idx + 3] = 255;
          }
        }
      }
    }
    return { data: rgba, width: size, height: size };
  }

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

  describe("G-15 · Pure-Web QR pairing generation, local decoding & native gate guard", () => {
    const originalClipboard = navigator.clipboard;
    const originalMediaDevices = navigator.mediaDevices;

    beforeEach(() => {
      window.localStorage.clear();
      vi.restoreAllMocks();
      vi.stubGlobal("WebSocket", QuietWebSocket as unknown as typeof WebSocket);
    });

    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: originalClipboard,
      });
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: originalMediaDevices,
      });
    });

    it("round-trips a gsrelay://pair bundle through qrcode SVG generation and local jsQR decoding with zero network calls", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      const svgModel = await buildQrSvgModel(VALID_PAIRING_STRING);
      expect(svgModel.moduleCount).toBeGreaterThan(20);
      expect(svgModel.viewBoxSize).toBe(svgModel.moduleCount + svgModel.margin * 2);
      expect(svgModel.pathData).toContain("M");
      expect(svgModel.errorCorrectionLevel).toBe("M");

      const rgba = renderQrMatrixToRgba(VALID_PAIRING_STRING);
      const decoded = await decodeQrFromImageData(rgba);
      expect(decoded).toBe(VALID_PAIRING_STRING);
      const validated = validateDecodedPairingText(decoded!);
      expect(validated.ok).toBe(true);
      if (validated.ok) {
        expect(validated.bundle.nodeId).toBe("mac-studio-home");
        expect(validated.bundle.nodeName).toBe("MacStudio");
      }
      expect(fetchSpy).not.toHaveBeenCalled();

      const longString = `${VALID_PAIRING_STRING}&pad=${"a".repeat(320)}`;
      const longModel = await buildQrSvgModel(longString);
      expect(longModel.errorCorrectionLevel).toBe("L");
    });

    it("renders PairingQrCodeCard SVG with exact pairing payload, copy button, and collapsible toggle", async () => {
      const user = userEvent.setup();
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText },
      });
      render(
        <PairingQrCodeCard
          pairingString={VALID_PAIRING_STRING}
          collapsible
          defaultExpanded={false}
          toggleLabel="显示配对二维码"
          testIdPrefix="test-qr"
        />,
      );

      expect(screen.queryByTestId("pairing-qr-code")).toBeNull();
      await user.click(screen.getByTestId("test-qr-toggle"));

      const svg = await screen.findByTestId("pairing-qr-code");
      expect(svg.tagName.toLowerCase()).toBe("svg");
      expect(svg.getAttribute("data-pairing-value")).toBe(VALID_PAIRING_STRING);
      expect(svg.innerHTML).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);

      await user.click(screen.getByTestId("test-qr-copy"));
      expect(writeText).toHaveBeenCalledWith(VALID_PAIRING_STRING);
      await user.click(screen.getByTestId("test-qr-collapse"));
      expect(screen.queryByTestId("pairing-qr-code")).toBeNull();
    });

    it("renders QR code alongside code and copy buttons in StudioSettingsView network relay panel", async () => {
      const now = 1_766_500_000_000;
      const userObj: User = {
        id: "u-admin",
        username: "admin",
        displayName: "制作人",
        role: "admin",
        isActive: true,
        mustChangePassword: false,
        allProjects: true,
        permissions: [
          "view",
          "discuss",
          "task_manage",
          "project_manage",
          "governance_manage",
          "user_manage",
        ],
        projectAccess: [],
        createdAt: now,
      };
      const project: Project = {
        id: "p-1",
        slug: "demo",
        name: "DemoGame",
        description: "",
        engineType: "web",
        priority: 80,
        status: "active",
        defaultWorkspaceMode: "shared_locked",
        baseBranch: "main",
        gitRemote: "origin",
        artifactRetentionDays: 30,
        settings: {},
        createdAt: now,
        updatedAt: now,
      };
      const relayConfig: RelayPublicConfig = {
        enabled: true,
        relayUrl: "https://relay.example.com",
        nodeId: "mac-studio-home",
        nodeName: "MacStudio",
        hasRelaySecret: true,
        allowInsecureLan: false,
        endpointUrl: "https://relay.example.com/r/mac-studio-home",
        clientAccessToken: "gsrt_secret_token_123456",
        updatedAt: now,
        status: {
          state: "connected",
          connectedAt: now,
          lastError: null,
          reconnectAttempts: 0,
          latencyMs: 24,
          activeHttpRequests: 0,
          activeWsConnections: 1,
        },
      };

      vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const rawUrl =
          typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        const pathname = new URL(rawUrl, "http://127.0.0.1:3920").pathname;
        if (pathname === "/api/auth/me") return jsonResponse({ user: userObj, producerMemberId: "m-1" });
        if (pathname === "/healthz") return jsonResponse({ status: "ok", serverVersion: "0.8.0" });
        if (pathname === "/api/projects") return jsonResponse({ projects: [project] });
        if (pathname === "/api/relay/config") return jsonResponse({ config: relayConfig });
        if (pathname === "/api/relay/pairing-code" && init?.method === "POST") {
          return jsonResponse(
            {
              code: "QRCD-5566",
              expiresAt: now + 300_000,
              relayUrl: relayConfig.relayUrl,
              nodeId: relayConfig.nodeId,
              endpointUrl: relayConfig.endpointUrl,
              pairingString: VALID_PAIRING_STRING,
            },
            201,
          );
        }
        return jsonResponse({
          items: [],
          projects: [],
          pendingDecisions: [],
          pendingEvolutions: [],
          blockers: [],
          gates: [],
          members: [],
          roles: [],
          templates: [],
          runs: [],
          skills: [],
          discussions: [],
          users: [userObj],
        });
      });

      const user = userEvent.setup();
      render(<App />);

      await user.click(await screen.findByTestId("account-menu-trigger"));
      await user.click(await screen.findByTestId("nav-settings"));
      await user.click(await screen.findByTestId("settings-nav-network"));
      await screen.findByTestId("relay-settings-card");

      // Existing relay config provides a collapsible QR toggle before generating a one-time code
      const cfgToggle = await screen.findByTestId("relay-config-qr-toggle");
      await user.click(cfgToggle);
      const cfgSvg = await screen.findByTestId("pairing-qr-code");
      expect(cfgSvg.getAttribute("data-pairing-value")).toBe(VALID_PAIRING_STRING);

      // Generating a one-time pairing code displays code, copy actions, AND QR SVG
      await user.click(screen.getByTestId("relay-generate-pairing-button"));
      expect(await screen.findByTestId("relay-pairing-code-value")).toHaveTextContent("QRCD-5566");
      expect(screen.getByRole("button", { name: "复制码" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "复制串" })).toBeInTheDocument();
      const pairSvg = await screen.findByTestId("pairing-qr-code");
      expect(pairSvg.getAttribute("data-pairing-value")).toBe(VALID_PAIRING_STRING);
    });

    it("decodes a valid QR image in LoginView pairing tab without uploading and hands off to relay login flow", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      const decodeSpy = vi
        .spyOn(qrPairing, "decodePairingQrFromFile")
        .mockResolvedValue({
          ok: true,
          rawText: VALID_PAIRING_STRING,
          bundle: {
            relayUrl: "https://relay.example.com",
            nodeId: "mac-studio-home",
            relayToken: "gsrt_secret_token_123456",
            nodeName: "MacStudio",
          },
          endpointUrl: "https://relay.example.com/r/mac-studio-home",
        });

      const user = userEvent.setup();
      render(
        <StudioContext.Provider value={makeStudioStub()}>
          <LoginView />
        </StudioContext.Provider>,
      );

      await user.click(screen.getByTestId("login-mode-pairing"));
      expect(await screen.findByTestId("login-pairing-qr-section")).toBeInTheDocument();
      expect(screen.queryByTestId("login-pairing-qr-degraded-notice")).toBeNull();
      expect(screen.getByTestId("login-pairing-desktop-qr-hint")).toBeInTheDocument();
      fetchSpy.mockClear();

      const fileInput = screen.getByTestId("login-pairing-qr-file-input") as HTMLInputElement;
      const file = new File(["fake-png-bytes"], "pair.png", { type: "image/png" });
      fireEvent.change(fileInput, { target: { files: [file] } });

      await waitFor(() => expect(decodeSpy).toHaveBeenCalledWith(file));
      await waitFor(() => {
        expect(screen.getByTestId("login-mode-relay")).toHaveAttribute("data-selected", "true");
      });
      expect(screen.getByTestId("login-relay-node-input")).toHaveValue("mac-studio-home");
      expect(screen.getByText(/已解析配对配置：MacStudio/)).toBeInTheDocument();
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("shows clear errors for invalid QR content, ignores cancel, and falls back gracefully when live camera is denied", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      vi.spyOn(qrPairing, "decodePairingQrFromFile").mockResolvedValue({
        ok: false,
        code: "INVALID_PAIRING_PAYLOAD",
        rawText: "https://example.com",
        message: "识别到二维码内容，但不是有效的 GameStudio 配对码。",
      });
      const getUserMedia = vi.fn().mockRejectedValue(new DOMException("Denied", "NotAllowedError"));
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: { getUserMedia },
      });

      const user = userEvent.setup();
      render(
        <StudioContext.Provider value={makeStudioStub()}>
          <LoginView />
        </StudioContext.Provider>,
      );

      await user.click(screen.getByTestId("login-mode-pairing"));
      const albumInput = await screen.findByTestId("login-pairing-qr-album-input");
      fetchSpy.mockClear();

      // Cancelling file picker (no files) produces no error
      fireEvent.change(albumInput, { target: { files: [] } });
      expect(screen.queryByTestId("login-pairing-qr-error")).toBeNull();

      // Invalid QR payload displays error and does not upload or leave pairing tab
      const badFile = new File(["bytes"], "bad.png", { type: "image/png" });
      fireEvent.change(albumInput, { target: { files: [badFile] } });
      expect(await screen.findByTestId("login-pairing-qr-error")).toHaveTextContent(
        "不是有效的 GameStudio 配对码",
      );
      expect(screen.getByTestId("login-mode-pairing")).toHaveAttribute("data-selected", "true");
      expect(fetchSpy).not.toHaveBeenCalled();

      // Invalid manual paste string shows error right inside pairing tab
      fireEvent.change(screen.getByTestId("login-pairing-manual-string-input"), {
        target: { value: "not-a-pairing-link" },
      });
      expect(await screen.findByTestId("login-pairing-input-error")).toBeInTheDocument();

      // Live camera permission denied degrades cleanly
      await user.click(screen.getByTestId("login-pairing-qr-camera-btn"));
      expect(await screen.findByTestId("login-pairing-qr-error")).toHaveTextContent(
        "无法打开实时相机",
      );
      expect(getUserMedia).toHaveBeenCalledTimes(1);
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("keeps LAN discovery and desktop current-config QR toggle working without regression", async () => {
      window.localStorage.setItem(
        "gamestudio_relay_meta",
        JSON.stringify({
          relayUrl: "https://relay.example.com",
          nodeId: "mac-studio-home",
          nodeName: "MacStudio",
          allowInsecureLan: false,
        }),
      );
      window.localStorage.setItem("gamestudio_relay_token", "gsrt_secret_token_123456");

      const discoverSpy = vi.spyOn(lanDiscovery, "discoverLanServers").mockResolvedValue({
        servers: [
          {
            proto: "gamestudio-lan-v1",
            instanceId: "srv-1",
            serverName: "Mac Studio Desk",
            httpPort: 3900,
            lanUrls: ["http://192.168.1.20:3900"],
            version: "0.8.0",
            pairingRequired: true,
            reachableUrl: "http://192.168.1.20:3900",
            latencyMs: 12,
          },
        ],
        diagnostics: {
          nativeScanAvailable: false,
          wifiConnected: true,
          udpSentCount: 0,
          mdnsFoundCount: 0,
          interfacesCount: 1,
          probedUrlsCount: 1,
          errors: [],
          hint: null,
        },
      });

      const user = userEvent.setup();
      render(
        <StudioContext.Provider value={makeStudioStub()}>
          <LoginView />
        </StudioContext.Provider>,
      );

      await user.click(screen.getByTestId("login-mode-pairing"));
      await waitFor(() => expect(discoverSpy).toHaveBeenCalled());
      await user.click(await screen.findByTestId("login-pairing-qr-toggle"));
      const qrSvg = await screen.findByTestId("pairing-qr-code");
      expect(qrSvg.getAttribute("data-pairing-value")).toContain("gsrelay://pair?");
    });

    it("keeps minNativeVersion=0.5.0 and adds zero native camera/QR Capacitor plugins", () => {
      const mobilePkg = JSON.parse(
        fs.readFileSync(path.join(REPO_ROOT, "apps/mobile/package.json"), "utf8"),
      ) as { dependencies?: Record<string, string> };
      const depNames = Object.keys(mobilePkg.dependencies ?? {});
      expect(depNames.some((n) => /camera|barcode|qr|scanner/i.test(n))).toBe(false);

      const constraintsDoc = fs.readFileSync(
        path.join(REPO_ROOT, "docs/_ledger/CONSTRAINTS.md"),
        "utf8",
      );
      expect(constraintsDoc).toContain("minNativeVersion=0.5.0");
    });
  });
});
