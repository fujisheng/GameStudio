import fs from "node:fs";
import path from "node:path";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SubscriptionUsageSummary } from "@gamestudio/protocol";
import { App } from "../src/App";
import {
  formatItemRemainingShort,
  formatQuotaValue,
  formatResetCycleLabel,
  getIndicatorSummaryText,
  getRemainingPercent,
  getRemainingProgressTier,
  getUsageLevelTone,
  resolveSubscriptionIconName,
  selectTriggerSubscriptionItems,
} from "../src/lib/subscription-usage-ui";
import { STUDIO_ICON_REGISTRY } from "../src/components/icons";
import { SubscriptionQuotaEntry } from "../src/components/SubscriptionQuotaEntry";

function makeSummary(
  overrides?: Partial<SubscriptionUsageSummary>,
): SubscriptionUsageSummary {
  const now = 1_765_000_000_000;
  return {
    generatedAt: now,
    dailyBudgetUsd: 5,
    overall: {
      level: "elevated",
      label: "偏高",
      ratio: 0.72,
      percent: 72,
      enabledCount: 3,
      measurableCount: 2,
      unavailableCount: 1,
      bottleneckId: "studio-daily-budget",
      bottleneckName: "工作台每日预算",
      totalTodayRuns: 10,
      totalActiveRuns: 1,
      totalTodayTokens: 18500,
      totalTodayCostUsd: 3.6,
    },
    items: [
      {
        id: "opencode2",
        providerId: "opencode2",
        displayName: "OpenCode ACP",
        planLabel: "OpenCode Go",
        kind: "provider",
        enabled: true,
        available: true,
        roles: ["coordinator"],
        activeModel: "opencode-go/glm-5.3-flash",
        modelsCount: 4,
        version: "2.1.0",
        quota: {
          availability: "available",
          source: "provider_api",
          unit: "usd",
          used: 4.5,
          limit: 20,
          remaining: 15.5,
          ratio: 0.225,
          percent: 23,
          level: "plenty",
          levelLabel: "充裕",
          resetCycle: "monthly",
          resetAt: now + 10 * 24 * 3600 * 1000,
          note: null,
        },
        localUsage: {
          todayRuns: 4,
          cycleRuns: 12,
          activeRuns: 0,
          todayTokens: 6500,
          cycleTokens: 42000,
          todayCostUsd: 1.0,
          cycleCostUsd: 4.5,
          lastUsedAt: now - 120_000,
        },
        error: null,
      },
      {
        id: "antigravity",
        providerId: "antigravity",
        displayName: "Antigravity ACP",
        planLabel: "Antigravity ACP 订阅",
        kind: "provider",
        enabled: true,
        available: true,
        roles: ["worker"],
        activeModel: "gemini-3-pro",
        modelsCount: 2,
        version: "1.5.25",
        quota: {
          availability: "partial",
          source: "local_estimate",
          unit: null,
          used: null,
          limit: null,
          remaining: null,
          ratio: null,
          percent: null,
          level: "unknown",
          levelLabel: "未知",
          resetCycle: "unknown",
          resetAt: null,
          note: "该订阅暂未提供远端额度接口，当前仅展示本机统计",
        },
        localUsage: {
          todayRuns: 6,
          cycleRuns: 18,
          activeRuns: 1,
          todayTokens: 12000,
          cycleTokens: 54000,
          todayCostUsd: 2.6,
          cycleCostUsd: 6.4,
          lastUsedAt: now - 30_000,
        },
        error: null,
      },
      {
        id: "studio-daily-budget",
        providerId: "studio",
        displayName: "工作台每日预算",
        planLabel: "全局预算上限",
        kind: "studio_budget",
        enabled: true,
        available: true,
        roles: [],
        activeModel: null,
        modelsCount: 0,
        version: null,
        quota: {
          availability: "available",
          source: "local_budget",
          unit: "usd",
          used: 3.6,
          limit: 5,
          remaining: 1.4,
          ratio: 0.72,
          percent: 72,
          level: "elevated",
          levelLabel: "偏高",
          resetCycle: "daily",
          resetAt: now + 5 * 3600 * 1000,
          note: "按工作台今日估算成本与设置中心每日预算计算",
        },
        localUsage: {
          todayRuns: 10,
          cycleRuns: 10,
          activeRuns: 1,
          todayTokens: 18500,
          cycleTokens: 18500,
          todayCostUsd: 3.6,
          cycleCostUsd: 3.6,
          lastUsedAt: now - 30_000,
        },
        error: null,
      },
    ],
    ...overrides,
  };
}

describe("Subscription usage UI helpers & SubscriptionQuotaEntry component", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1. maps usage range levels to semantic tones and formats quota values & reset labels", () => {
    expect(getUsageLevelTone("plenty")).toBe("success");
    expect(getUsageLevelTone("elevated")).toBe("warning");
    expect(getUsageLevelTone("critical")).toBe("danger");
    expect(getUsageLevelTone("unknown")).toBe("neutral");

    expect(formatQuotaValue(4.5, "usd")).toBe("$4.50");
    expect(formatQuotaValue(12400, "tokens")).toBe("12.4k");
    expect(formatQuotaValue(1_500_000, "tokens")).toBe("1.50M");
    expect(formatQuotaValue(9, "requests")).toBe("9 次");
    expect(formatQuotaValue(72, "percent")).toBe("72%");
    expect(formatQuotaValue(null, "usd")).toBe("未知");

    const now = 1_765_000_000_000;
    expect(formatResetCycleLabel("daily", now + 3 * 3600 * 1000, now)).toContain("每日重置");
    expect(formatResetCycleLabel("daily", now + 3 * 3600 * 1000, now)).toContain("3小时后");
    expect(formatResetCycleLabel("monthly", null, now)).toBe("每月重置");
    expect(formatResetCycleLabel("unknown", null, now)).toBe("重置周期未知");

    const summary = makeSummary();
    expect(getIndicatorSummaryText(summary, false, null)).toBe("偏高");
    expect(
      getIndicatorSummaryText(
        makeSummary({
          overall: {
            ...summary.overall,
            level: "unknown",
            label: "未知",
            ratio: null,
            percent: null,
            measurableCount: 0,
            unavailableCount: 2,
            enabledCount: 2,
          },
        }),
        false,
        null,
      ),
    ).toBe("未知 · 2项");
    expect(getIndicatorSummaryText(null, true, null)).toBe("检测中…");
    expect(getIndicatorSummaryText(null, false, "网络异常")).toBe("待刷新");
  });

  it("2. renders calm CD-dial icon trigger, opens floating popover on hover and 1 click, shows measurable & honest unavailable items, and closes on leave/outside/Esc", async () => {
    const user = userEvent.setup();
    const onRefresh = vi.fn().mockResolvedValue(undefined);
    const onOpenSettings = vi.fn();

    const { rerender } = render(
      <div>
        <button type="button" data-testid="outside-target">
          外部区域
        </button>
        <SubscriptionQuotaEntry
          usage={makeSummary()}
          loading={false}
          error={null}
          open={false}
          onOpenChange={vi.fn()}
          onRefresh={onRefresh}
          onOpenQuotaSettings={onOpenSettings}
        />
      </div>,
    );

    const trigger = screen.getByTestId("subscription-quota-trigger");
    expect(trigger).toBeInTheDocument();
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger.textContent?.trim()).toBe("");

    // Minimalist CD-dial icon indicator: no text/chips inside trigger
    const dial = within(trigger).getByTestId("subscription-quota-dial");
    expect(dial).toHaveAttribute("data-level", "elevated");
    expect(dial).toHaveAttribute("data-remaining-ratio", "0.28");

    // Hovering opens popover immediately without requiring a click, and mouseLeave closes it
    fireEvent.mouseEnter(trigger);
    expect(await screen.findByTestId("subscription-quota-popover")).toBeInTheDocument();
    fireEvent.mouseLeave(trigger);
    await waitFor(
      () => {
        expect(screen.queryByTestId("subscription-quota-popover")).toBeNull();
      },
      { timeout: 1000 },
    );

    // Test controlled click opening, detail rendering, critical update, and closing
    let isOpen = false;
    const handleOpenChange = vi.fn((next: boolean) => {
      isOpen = next;
    });

    const renderControlled = (usageOverride?: SubscriptionUsageSummary) =>
      rerender(
        <div>
          <button type="button" data-testid="outside-target">
            外部区域
          </button>
          <SubscriptionQuotaEntry
            usage={usageOverride ?? makeSummary()}
            loading={false}
            error={null}
            open={isOpen}
            onOpenChange={handleOpenChange}
            onRefresh={onRefresh}
            onOpenQuotaSettings={onOpenSettings}
          />
        </div>,
      );

    renderControlled();
    await user.click(screen.getByTestId("subscription-quota-trigger"));
    expect(handleOpenChange).toHaveBeenCalledWith(true);

    renderControlled();
    const popover = await screen.findByTestId("subscription-quota-popover");
    expect(popover).toHaveAttribute("role", "dialog");
    expect(within(popover).getByText("OpenCode ACP")).toBeInTheDocument();
    expect(within(popover).getByText("Antigravity ACP")).toBeInTheDocument();
    expect(within(popover).getByText("工作台每日预算")).toBeInTheDocument();

    // Unavailable subscription honestly reports unknown/unavailable without fabricating progress
    const agyCard = within(popover).getByTestId("quota-item-antigravity");
    expect(within(agyCard).getByText(/额度未知|不可用/)).toBeInTheDocument();
    expect(within(agyCard).getByText(/今日 6 次/)).toBeInTheDocument();

    // Measurable subscription renders progress bar & remaining amount
    const ocCard = within(popover).getByTestId("quota-item-opencode2");
    expect(within(ocCard).getByTestId("quota-bar-opencode2")).toBeInTheDocument();
    expect(within(ocCard).getByText(/剩余 \$15\.50/)).toBeInTheDocument();

    // Click refresh button triggers forceRefresh=true
    await user.click(within(popover).getByTestId("quota-popover-refresh-button"));
    expect(onRefresh).toHaveBeenCalledWith(true);

    // Updating to critical updates CD dial ratio smoothly without red text inside trigger
    const criticalSummary = makeSummary({
      overall: {
        ...makeSummary().overall,
        level: "critical",
        label: "接近上限",
        ratio: 0.92,
        percent: 92,
      },
    });
    renderControlled(criticalSummary);
    const updatedTrigger = screen.getByTestId("subscription-quota-trigger");
    expect(updatedTrigger.textContent?.trim()).toBe("");
    const updatedDial = within(updatedTrigger).getByTestId("subscription-quota-dial");
    expect(updatedDial).toHaveAttribute("data-level", "critical");
    expect(updatedDial).toHaveAttribute("data-remaining-ratio", "0.08");

    // Pressing Escape closes the popover
    fireEvent.keyDown(window, { key: "Escape" });
    expect(handleOpenChange).toHaveBeenCalledWith(false);

    // Reopen and verify clicking outside closes it
    isOpen = true;
    handleOpenChange.mockClear();
    renderControlled();
    await act(async () => {
      fireEvent.mouseDown(screen.getByTestId("outside-target"));
    });
    expect(handleOpenChange).toHaveBeenCalledWith(false);
  });

  it("3. renders complete loading, error (with retry), and empty states inside the popover", async () => {
    const user = userEvent.setup();
    const onRefresh = vi.fn().mockResolvedValue(undefined);
    const onOpenSettings = vi.fn();

    // Loading state
    const { rerender } = render(
      <SubscriptionQuotaEntry
        usage={null}
        loading={true}
        error={null}
        open={true}
        onOpenChange={vi.fn()}
        onRefresh={onRefresh}
        onOpenQuotaSettings={onOpenSettings}
      />,
    );
    expect(screen.getByTestId("quota-popover-loading")).toBeInTheDocument();

    // Error state with retry
    rerender(
      <SubscriptionQuotaEntry
        usage={null}
        loading={false}
        error="控制面暂时不可达"
        open={true}
        onOpenChange={vi.fn()}
        onRefresh={onRefresh}
        onOpenQuotaSettings={onOpenSettings}
      />,
    );
    const errorBox = screen.getByTestId("quota-popover-error");
    expect(errorBox).toHaveTextContent("控制面暂时不可达");
    await user.click(within(errorBox).getByRole("button", { name: /重试/ }));
    expect(onRefresh).toHaveBeenCalledWith(true);

    // Empty state
    rerender(
      <SubscriptionQuotaEntry
        usage={makeSummary({
          items: [],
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
          },
        })}
        loading={false}
        error={null}
        open={true}
        onOpenChange={vi.fn()}
        onRefresh={onRefresh}
        onOpenQuotaSettings={onOpenSettings}
      />,
    );
    const emptyBox = screen.getByTestId("quota-popover-empty");
    expect(emptyBox).toBeInTheDocument();
    await user.click(within(emptyBox).getByRole("button", { name: /前往设置/ }));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it("4. integrates into AppShell bottom-left footer (outside secondary menu), preserves footer hygiene, and links to 5-category Settings -> Account", async () => {
    window.localStorage.clear();
    Element.prototype.scrollIntoView = vi.fn();
    class StubWebSocket {
      readyState = 1;
      onopen: ((ev: Event) => void) | null = null;
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onerror: ((ev: Event) => void) | null = null;
      onclose: ((ev: CloseEvent) => void) | null = null;
      constructor() {
        queueMicrotask(() => this.onopen?.(new Event("open")));
      }
      send() {}
      close() {}
    }
    vi.stubGlobal("WebSocket", StubWebSocket as unknown as typeof WebSocket);

    let currentUsage = makeSummary();
    const putCalls: Array<{ url: string; body: unknown }> = [];

    const jsonRes = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const rawUrl = typeof input === "string" ? input : input.toString();
        const url = new URL(rawUrl, "http://localhost");
        const method = (init?.method ?? "GET").toUpperCase();

        if (method === "GET" && url.pathname === "/api/auth/me") {
          return jsonRes({
            user: {
              id: "u-admin",
              username: "admin",
              displayName: "制作人 Admin",
              role: "admin",
              isActive: true,
              mustChangePassword: false,
              allProjects: true,
              permissions: [
                "view",
                "discuss",
                "task_manage",
                "review_approve",
                "capability_manage",
                "project_manage",
                "governance_manage",
                "user_manage",
              ],
              projectAccess: [],
              createdAt: 1_765_000_000_000,
            },
            producerMemberId: "m-prod",
          });
        }
        if (method === "GET" && url.pathname === "/api/runtime/usage") {
          return jsonRes({ usage: currentUsage });
        }
        if (
          method === "PUT" &&
          url.pathname.startsWith("/api/runtime/usage/providers/")
        ) {
          const parsedBody = init?.body ? JSON.parse(String(init.body)) : {};
          putCalls.push({ url: url.pathname, body: parsedBody });
          currentUsage = makeSummary({
            overall: {
              ...currentUsage.overall,
              level: "critical",
              label: "接近上限",
              ratio: 0.9,
              percent: 90,
              bottleneckId: "antigravity",
              bottleneckName: "Antigravity ACP",
            },
          });
          return jsonRes({ usage: currentUsage });
        }
        if (method === "GET" && url.pathname === "/api/runtime/status") {
          return jsonRes({
            status: {
              available: true,
              appRunning: true,
              reachable: true,
              driverName: "acp",
              runtimeId: "self-hosted-acp",
              appVersion: "1.0.0",
              hosts: [],
              agents: [],
              providers: [],
              error: null,
            },
          });
        }
        if (method === "GET" && url.pathname === "/api/runtime/providers") {
          return jsonRes({ driverName: "acp", providers: [] });
        }
        if (method === "GET" && url.pathname === "/api/studio/settings") {
          return jsonRes({
            settings: {
              dispatcherAgent: "opencode2",
              dispatcherModel: "opencode-go/glm-5.3-flash",
              workerAgent: "antigravity",
              workerModel: "",
              trustLevel: "key_decisions",
              maxAutoHealRounds: 2,
              fastPathEnabled: true,
              tierT1Model: "",
              tierT2Model: "",
              tierT3Model: "",
              dailyBudgetUsd: 5,
              workerStallTimeoutSec: 900,
              evolutionMode: "approval_required",
              maxConcurrentWorkers: 3,
              mergeAutoL0: true,
              mergeStrategy: "no_ff",
              updatedAt: 1_765_000_000_000,
            },
          });
        }
        if (method === "GET" && url.pathname === "/api/dispatch/overview") {
          return jsonRes({ projects: [], pendingDecisions: [] });
        }
        if (method === "GET" && url.pathname === "/api/projects") {
          return jsonRes({ projects: [] });
        }
        if (method === "GET" && url.pathname === "/api/inbox") {
          return jsonRes({ blockers: [], gates: [] });
        }
        if (method === "GET" && url.pathname === "/api/chats") {
          return jsonRes({ chats: [] });
        }
        if (method === "GET" && url.pathname === "/api/discussions") {
          return jsonRes({ discussions: [] });
        }
        if (method === "GET" && url.pathname === "/api/runners") {
          return jsonRes({ runners: [] });
        }
        if (method === "GET" && url.pathname === "/api/locks") {
          return jsonRes({ locks: [] });
        }
        if (method === "GET" && url.pathname === "/api/skills") {
          return jsonRes({ skills: [] });
        }
        if (method === "GET" && url.pathname === "/api/roles") {
          return jsonRes({ roles: [] });
        }
        if (method === "GET" && url.pathname === "/api/members") {
          return jsonRes({ members: [] });
        }
        if (method === "GET" && url.pathname === "/api/workflows") {
          return jsonRes({ templates: [], runs: [] });
        }
        if (method === "GET" && url.pathname === "/api/users") {
          return jsonRes({ users: [] });
        }
        if (method === "GET" && url.pathname === "/api/relay/config") {
          return jsonRes({
            config: {
              enabled: false,
              relayUrl: "",
              nodeId: "local-node",
              nodeName: "Local",
              hasRelaySecret: false,
              allowInsecureLan: false,
              endpointUrl: null,
              updatedAt: 1_765_000_000_000,
              status: {
                state: "disabled",
                connectedAt: null,
                lastError: null,
                reconnectAttempts: 0,
                latencyMs: null,
                activeHttpRequests: 0,
                activeWsConnections: 0,
              },
            },
          });
        }
        if (method === "GET" && url.pathname === "/api/client/connect-info") {
          return jsonRes({
            localUrl: "http://127.0.0.1:3900",
            lanUrls: [],
            recommendedMobileUrl: null,
          });
        }
        return jsonRes({});
      }),
    );

    const user = userEvent.setup();
    render(<App />);

    const sidebar = await screen.findByRole("complementary", {
      name: "桌面端侧边栏",
    });

    // Permanent usage-range indicator now lives in unified BottomStatusBar (NOT duplicated in sidebar footer)
    const statusBar = await screen.findByTestId("bottom-status-bar");
    const quotaTrigger = await within(statusBar).findByTestId(
      "subscription-quota-trigger",
    );
    const rail = await screen.findByTestId("project-rail");
    expect(within(sidebar).queryByTestId("subscription-quota-trigger")).toBeNull();
    expect(within(rail).getByTestId("account-menu-trigger")).toBeInTheDocument();
    expect(within(sidebar).queryByTestId("nav-settings")).toBeNull();
    expect(within(sidebar).queryByTestId("theme-toggle-button")).toBeNull();
    expect(within(sidebar).queryByTestId("palette-picker-button")).toBeNull();

    await waitFor(() => {
      expect(
        within(quotaTrigger).getByTestId("subscription-quota-dial"),
      ).toHaveAttribute("data-remaining-ratio", "0.28");
    });
    expect(quotaTrigger.textContent?.trim()).toBe("剩 28%");
    expect(quotaTrigger.getAttribute("aria-label")).toContain("偏高");

    // 1-click opens quota popover; clicking avatar closes quota popover & opens account menu
    await user.click(quotaTrigger);
    expect(await screen.findByTestId("subscription-quota-popover")).toBeInTheDocument();

    await user.click(within(rail).getByTestId("account-menu-trigger"));
    expect(await screen.findByTestId("account-menu-popover")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByTestId("subscription-quota-popover")).toBeNull();
    });

    // Reopen quota popover and navigate to 9-category Settings -> Quotas
    await user.click(quotaTrigger);
    const popover = await screen.findByTestId("subscription-quota-popover");
    await user.click(within(popover).getByTestId("quota-popover-settings-button"));

    const settingsView = await screen.findByTestId("studio-settings-view");
    expect(within(settingsView).getByTestId("settings-nav-general")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("settings-nav-appearance")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("settings-nav-models")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("settings-nav-templates")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("settings-nav-studio_members")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("settings-nav-channels")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("settings-nav-dispatch")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("settings-nav-quotas")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("settings-nav-plugins")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("settings-nav-network")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("settings-nav-updates")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("settings-nav-account")).toBeInTheDocument();
    expect(within(settingsView).getByTestId("settings-nav-quotas")).toHaveAttribute(
      "data-active",
      "true",
    );

    const quotaCard = await within(settingsView).findByTestId(
      "settings-subscription-quotas-card",
    );
    const limitInput = within(quotaCard).getByTestId(
      "settings-quota-limit-antigravity",
    );
    await user.clear(limitInput);
    await user.type(limitInput, "10");
    limitInput.blur();

    await waitFor(() => {
      expect(putCalls.length).toBe(1);
    });
    expect(putCalls[0]?.url).toBe("/api/runtime/usage/providers/antigravity");

    // Bottom-left CD-dial indicator smoothly updates without loud red text
    await waitFor(() => {
      expect(
        within(quotaTrigger).getByTestId("subscription-quota-dial"),
      ).toHaveAttribute("data-remaining-ratio", "0.10");
    });
    expect(quotaTrigger.getAttribute("aria-label")).toContain("接近上限");

    vi.unstubAllGlobals();
  });

  it("5. strictly uses calm --gs-* design tokens with zero hardcoded colors or red critical alarm styles", () => {
    const webRoot = path.resolve(__dirname, "..");
    const entrySource = fs.readFileSync(
      path.join(webRoot, "src/components/SubscriptionQuotaEntry.tsx"),
      "utf8",
    );
    const indexCss = fs.readFileSync(
      path.join(webRoot, "src/index.css"),
      "utf8",
    );

    // No hardcoded hex colors or Tailwind palette classes in SubscriptionQuotaEntry
    expect(entrySource).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(entrySource).not.toMatch(
      /\b(?:bg|text|border)-(?:slate|indigo|cyan|emerald|amber|rose|red|green|yellow|blue)-\d{2,3}\b/,
    );

    // Required token-driven quota classes present in index.css
    for (const cls of [
      ".gs-quota-trigger",
      ".gs-quota-dial",
      ".gs-quota-bar",
      ".gs-quota-bar-fill",
      ".gs-quota-bar-unknown",
      ".gs-quota-popover",
    ]) {
      expect(indexCss).toContain(cls);
    }

    // No alarming pulse or red border emphasis on quota trigger
    expect(indexCss).not.toContain(".gs-quota-critical-pulse");
    expect(indexCss).not.toContain('.gs-quota-trigger[data-level="critical"]');

    // Reduced-motion global clamping stays intact
    expect(indexCss).toContain("@media (prefers-reduced-motion: reduce)");
  });

  it("6. renders multi-window real quota breakdowns inside popover and shows range percent in mobile compact trigger", async () => {
    const now = 1_765_000_000_000;
    const multiWindowSummary = makeSummary({
      overall: {
        level: "elevated",
        label: "偏高",
        ratio: 0.72,
        percent: 72,
        enabledCount: 2,
        measurableCount: 2,
        unavailableCount: 0,
        bottleneckId: "antigravity",
        bottleneckName: "Antigravity ACP",
        totalTodayRuns: 6,
        totalActiveRuns: 1,
        totalTodayTokens: 12000,
        totalTodayCostUsd: 0.1,
      },
      items: [
        {
          id: "antigravity",
          providerId: "antigravity",
          displayName: "Antigravity ACP",
          planLabel: "Antigravity 订阅",
          kind: "provider",
          enabled: true,
          available: true,
          roles: ["worker"],
          activeModel: null,
          modelsCount: 4,
          version: "1.5.25",
          quota: {
            availability: "available",
            source: "cli_probe",
            unit: "percent",
            used: 72,
            limit: 100,
            remaining: 28,
            ratio: 0.72,
            percent: 72,
            level: "elevated",
            levelLabel: "偏高",
            resetCycle: "weekly",
            resetAt: now + 48 * 3600 * 1000,
            note: "实时采集自 agy usage（按最紧窗口计算）",
            windows: [
              {
                id: "gemini-weekly",
                label: "Gemini Models · 每周",
                group: "Gemini Models",
                resetCycle: "weekly",
                usedPercent: 72,
                remainingPercent: 28,
                level: "elevated",
                levelLabel: "偏高",
                resetAt: now + 48 * 3600 * 1000,
              },
              {
                id: "gemini-5h",
                label: "Gemini Models · 5小时",
                group: "Gemini Models",
                resetCycle: "rolling_5h",
                usedPercent: 1,
                remainingPercent: 99,
                level: "plenty",
                levelLabel: "充裕",
                resetAt: now + 4 * 3600 * 1000,
              },
            ],
          },
          localUsage: {
            todayRuns: 6,
            cycleRuns: 18,
            activeRuns: 1,
            todayTokens: 12000,
            cycleTokens: 54000,
            todayCostUsd: 0.1,
            cycleCostUsd: 0.5,
            lastUsedAt: now - 30_000,
          },
          error: null,
        },
        {
          id: "opencode2",
          providerId: "opencode2",
          displayName: "OpenCode ACP",
          planLabel: "OpenCode Go",
          kind: "provider",
          enabled: true,
          available: true,
          roles: ["coordinator"],
          activeModel: "opencode-go/glm-5.3-flash",
          modelsCount: 4,
          version: "2.1.0",
          quota: {
            availability: "available",
            source: "provider_api",
            unit: "percent",
            used: 16,
            limit: 100,
            remaining: 84,
            ratio: 0.16,
            percent: 16,
            level: "plenty",
            levelLabel: "充裕",
            resetCycle: "monthly",
            resetAt: now + 9 * 24 * 3600 * 1000,
            note: "实时采集自 OpenCode Go 额度接口",
            windows: [
              {
                id: "rolling",
                label: "5 小时滚动",
                group: null,
                resetCycle: "rolling_5h",
                usedPercent: 0,
                remainingPercent: 100,
                level: "plenty",
                levelLabel: "充裕",
                resetAt: now + 3 * 3600 * 1000,
              },
              {
                id: "weekly",
                label: "每周限额",
                group: null,
                resetCycle: "weekly",
                usedPercent: 11,
                remainingPercent: 89,
                level: "plenty",
                levelLabel: "充裕",
                resetAt: now + 3 * 24 * 3600 * 1000,
              },
              {
                id: "monthly",
                label: "每月限额",
                group: null,
                resetCycle: "monthly",
                usedPercent: 16,
                remainingPercent: 84,
                level: "plenty",
                levelLabel: "充裕",
                resetAt: now + 9 * 24 * 3600 * 1000,
              },
            ],
          },
          localUsage: {
            todayRuns: 0,
            cycleRuns: 0,
            activeRuns: 0,
            todayTokens: 0,
            cycleTokens: 0,
            todayCostUsd: 0,
            cycleCostUsd: 0,
            lastUsedAt: null,
          },
          error: null,
        },
      ],
    });

    render(
      <SubscriptionQuotaEntry
        variant="compact"
        testIdPrefix="mobile-subscription-quota"
        usage={multiWindowSummary}
        loading={false}
        error={null}
        open={true}
        onOpenChange={vi.fn()}
        onRefresh={vi.fn()}
        onOpenQuotaSettings={vi.fn()}
      />,
    );

    const mobileTrigger = screen.getByTestId("mobile-subscription-quota-trigger");
    expect(mobileTrigger.textContent?.trim()).toBe("");
    const mobileDial = within(mobileTrigger).getByTestId(
      "mobile-subscription-quota-dial",
    );
    expect(mobileDial).toHaveAttribute("data-level", "elevated");
    expect(mobileDial).toHaveAttribute("data-remaining-ratio", "0.28");

    const popover = screen.getByTestId("mobile-subscription-quota-popover");
    const agyCard = within(popover).getByTestId("quota-item-antigravity");
    expect(within(agyCard).getByTestId("quota-window-antigravity-gemini-weekly")).toBeInTheDocument();
    expect(within(agyCard).getByTestId("quota-window-antigravity-gemini-5h")).toBeInTheDocument();
    expect(within(agyCard).getByText("Gemini Models · 每周")).toBeInTheDocument();
    expect(within(agyCard).getByText("CLI 探测")).toBeInTheDocument();

    const ocCard = within(popover).getByTestId("quota-item-opencode2");
    expect(within(ocCard).getByTestId("quota-window-opencode2-rolling")).toBeInTheDocument();
    expect(within(ocCard).getByTestId("quota-window-opencode2-weekly")).toBeInTheDocument();
    expect(within(ocCard).getByTestId("quota-window-opencode2-monthly")).toBeInTheDocument();
    expect(within(ocCard).getByText("远端实时")).toBeInTheDocument();
  });

  it("7. computes remaining values, remaining-based color tiers, bespoke provider icons, and bottleneck-first trigger ordering", () => {
    // Bespoke 256x256 subscription brand icons registered in STUDIO_ICON_REGISTRY
    for (const iconName of [
      "provider-opencode",
      "provider-antigravity",
      "provider-claude",
      "provider-codex",
      "provider-budget",
    ] as const) {
      expect(STUDIO_ICON_REGISTRY[iconName]).toBeDefined();
    }

    expect(
      resolveSubscriptionIconName({ id: "opencode2", providerId: "opencode2", kind: "provider" }),
    ).toBe("provider-opencode");
    expect(
      resolveSubscriptionIconName({ id: "antigravity", providerId: "antigravity", kind: "provider" }),
    ).toBe("provider-antigravity");
    expect(
      resolveSubscriptionIconName({ id: "claude", providerId: "claude", kind: "provider" }),
    ).toBe("provider-claude");
    expect(
      resolveSubscriptionIconName({ id: "codex", providerId: "codex", kind: "provider" }),
    ).toBe("provider-codex");
    expect(
      resolveSubscriptionIconName({
        id: "studio-daily-budget",
        providerId: "studio",
        kind: "studio_budget",
      }),
    ).toBe("provider-budget");
    expect(
      resolveSubscriptionIconName({ id: "custom-llm", providerId: "custom-llm", kind: "provider" }),
    ).toBe("cpu");

    // Remaining-based semantic color tier thresholds (>40% plenty, 16..40% elevated, <=15% critical, null unknown)
    expect(getRemainingProgressTier(84)).toBe("plenty");
    expect(getRemainingProgressTier(41)).toBe("plenty");
    expect(getRemainingProgressTier(40)).toBe("elevated");
    expect(getRemainingProgressTier(16)).toBe("elevated");
    expect(getRemainingProgressTier(15)).toBe("critical");
    expect(getRemainingProgressTier(0)).toBe("critical");
    expect(getRemainingProgressTier(null)).toBe("unknown");
    expect(getRemainingProgressTier(50, "unknown")).toBe("unknown");

    const summary = makeSummary();
    const ocItem = summary.items[0]!; // $15.50 remaining, 23% used => 77% remaining
    const agyUnknown = summary.items[1]!; // unknown
    const budgetItem = summary.items[2]!; // $1.40 remaining, 72% used => 28% remaining

    expect(getRemainingPercent(ocItem.quota)).toBe(77);
    expect(getRemainingPercent(agyUnknown.quota)).toBeNull();
    expect(getRemainingPercent(budgetItem.quota)).toBe(28);

    expect(formatItemRemainingShort(ocItem)).toBe("$15.50");
    expect(formatItemRemainingShort(agyUnknown)).toBe("--");
    expect(formatItemRemainingShort(budgetItem)).toBe("$1.40");
    expect(
      formatItemRemainingShort({
        ...ocItem,
        quota: {
          ...ocItem.quota,
          unit: "percent",
          used: 92,
          limit: 100,
          remaining: 8,
          ratio: 0.92,
          percent: 92,
          level: "critical",
        },
      }),
    ).toBe("8%");
    expect(
      formatItemRemainingShort({
        ...ocItem,
        quota: {
          ...ocItem.quota,
          unit: "usd",
          used: 5,
          limit: 25,
          remaining: 20,
          ratio: 0.2,
          percent: 20,
        },
      }),
    ).toBe("$20");
    expect(
      formatItemRemainingShort({
        ...ocItem,
        quota: {
          ...ocItem.quota,
          unit: "tokens",
          used: 2000,
          limit: 50000,
          remaining: 48000,
          ratio: 0.04,
          percent: 4,
        },
      }),
    ).toBe("48.0k");
    expect(
      formatItemRemainingShort({
        ...ocItem,
        quota: {
          ...ocItem.quota,
          unit: "requests",
          used: 12,
          limit: 50,
          remaining: 38,
          ratio: 0.24,
          percent: 24,
        },
      }),
    ).toBe("38次");

    // Ordering prioritizes most constrained measurable subscriptions first and reports overflow
    const criticalClaude = {
      ...ocItem,
      id: "claude",
      providerId: "claude",
      displayName: "Claude Code",
      quota: {
        ...ocItem.quota,
        unit: "percent" as const,
        used: 92,
        limit: 100,
        remaining: 8,
        ratio: 0.92,
        percent: 92,
        level: "critical" as const,
        levelLabel: "接近上限",
      },
    };
    const ordered = selectTriggerSubscriptionItems(
      [agyUnknown, ocItem, budgetItem, criticalClaude],
      3,
    );
    expect(ordered.visible.map((i) => i.id)).toEqual([
      "claude",
      "studio-daily-budget",
      "opencode2",
    ]);
    expect(ordered.overflowCount).toBe(1);
  });

  it("8. renders calm CD-dial icon on both desktop & mobile triggers, orders detail cards bottleneck-first, and restores focus on Esc", async () => {
    const base = makeSummary();
    const fourItemSummary = makeSummary({
      overall: {
        ...base.overall,
        level: "critical",
        label: "接近上限",
        ratio: 0.92,
        percent: 92,
        enabledCount: 4,
        measurableCount: 3,
        unavailableCount: 1,
      },
      items: [
        base.items[0]!, // opencode2: plenty, $15.50
        base.items[1]!, // antigravity: unknown, --
        base.items[2]!, // studio-daily-budget: elevated, $1.40
        {
          ...base.items[0]!,
          id: "claude",
          providerId: "claude",
          displayName: "Claude Code",
          quota: {
            ...base.items[0]!.quota,
            unit: "percent",
            used: 92,
            limit: 100,
            remaining: 8,
            ratio: 0.92,
            percent: 92,
            level: "critical",
            levelLabel: "接近上限",
          },
        },
      ],
    });

    let open = false;
    const handleOpenChange = vi.fn((next: boolean) => {
      open = next;
    });

    const { rerender } = render(
      <SubscriptionQuotaEntry
        usage={fourItemSummary}
        loading={false}
        error={null}
        open={open}
        onOpenChange={handleOpenChange}
        onRefresh={vi.fn()}
        onOpenQuotaSettings={vi.fn()}
      />,
    );

    const trigger = screen.getByTestId("subscription-quota-trigger");
    // Desktop trigger is pure CD-dial icon without verbose multi-chip pill clutter
    expect(trigger.textContent?.trim()).toBe("");
    const dial = within(trigger).getByTestId("subscription-quota-dial");
    expect(dial).toHaveAttribute("data-level", "critical");
    expect(dial).toHaveAttribute("data-remaining-ratio", "0.08");
    expect(
      within(trigger).queryByTestId("subscription-quota-overflow-count"),
    ).toBeNull();

    // Open popover, verify summary strip & bottleneck-first card hierarchy, then Esc closes & restores focus
    open = true;
    rerender(
      <SubscriptionQuotaEntry
        usage={fourItemSummary}
        loading={false}
        error={null}
        open={open}
        onOpenChange={handleOpenChange}
        onRefresh={vi.fn()}
        onOpenQuotaSettings={vi.fn()}
      />,
    );

    const popover = screen.getByTestId("subscription-quota-popover");
    expect(within(popover).getByTestId("quota-popover-summary-strip")).toBeInTheDocument();
    const cardEls = Array.from(
      popover.querySelectorAll('[data-testid^="quota-item-"]'),
    ).filter(
      (el) => !el.getAttribute("data-testid")?.startsWith("quota-item-remaining-"),
    );
    expect(cardEls.map((el) => el.getAttribute("data-testid"))).toEqual([
      "quota-item-claude",
      "quota-item-studio-daily-budget",
      "quota-item-opencode2",
      "quota-item-antigravity",
    ]);
    expect(within(popover).getByTestId("quota-item-remaining-claude")).toHaveTextContent("8%");
    expect(within(popover).getByTestId("quota-item-remaining-opencode2")).toHaveTextContent("$15.50");
    expect(within(popover).getByTestId("quota-item-remaining-antigravity")).toHaveTextContent("未知");

    fireEvent.keyDown(window, { key: "Escape" });
    expect(handleOpenChange).toHaveBeenCalledWith(false);
    expect(document.activeElement).toBe(trigger);

    // Compact mobile trigger renders calm CD-dial icon cleanly
    rerender(
      <SubscriptionQuotaEntry
        variant="compact"
        testIdPrefix="mobile-subscription-quota"
        usage={fourItemSummary}
        loading={false}
        error={null}
        open={false}
        onOpenChange={vi.fn()}
        onRefresh={vi.fn()}
        onOpenQuotaSettings={vi.fn()}
      />,
    );
    const mobileTrigger = screen.getByTestId("mobile-subscription-quota-trigger");
    expect(mobileTrigger.textContent?.trim()).toBe("");
    const mobileDial = within(mobileTrigger).getByTestId(
      "mobile-subscription-quota-dial",
    );
    expect(mobileDial).toHaveAttribute("data-level", "critical");
    expect(mobileDial).toHaveAttribute("data-remaining-ratio", "0.08");
  });
});
