import fs from "node:fs";
import path from "node:path";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SubscriptionUsageSummary } from "@gamestudio/protocol";
import { resetBackOverlayRegistryForTests } from "../src/lib/back-overlay-registry";
import { resetMobileOverlaysForTests } from "../src/lib/mobile-navigation";
import { MobileMorePopover } from "../src/components/v3/mobile/MobileMorePopover";
import { MobileStudioPagesList } from "../src/components/v3/mobile/MobileStudioPagesList";
import { MobileTabBar } from "../src/components/v3/mobile/MobileTabBar";

const REPO_ROOT = path.resolve(__dirname, "../../..");
const NOW = 1_766_500_000_000;

const SAMPLE_USAGE: SubscriptionUsageSummary = {
  generatedAt: NOW,
  dailyBudgetUsd: 10,
  overall: {
    level: "plenty",
    label: "充裕",
    ratio: 0.2,
    percent: 20,
    enabledCount: 1,
    measurableCount: 1,
    unavailableCount: 0,
    bottleneckId: null,
    bottleneckName: null,
    totalTodayRuns: 1,
    totalActiveRuns: 1,
    totalTodayTokens: 2000,
    totalTodayCostUsd: 0.5,
  },
  items: [],
};

describe("3+1 Mobile 390×844 Alignment & Rescued Capabilities Hub", () => {
  const originalWidth = window.innerWidth;

  beforeEach(() => {
    window.localStorage.clear();
    resetBackOverlayRegistryForTests();
    resetMobileOverlaysForTests();
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 390,
    });
  });

  afterEach(() => {
    resetBackOverlayRegistryForTests();
    resetMobileOverlaysForTests();
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: originalWidth,
    });
    vi.restoreAllMocks();
  });

  it("aligns MobileTabBar 5 slots with 3+1 labels, keeps sole inbox numeric badge, and routes Work to board/tasks", async () => {
    const user = userEvent.setup();
    const onSelectTab = vi.fn();
    const onSelectMulticaTab = vi.fn();

    const { rerender } = render(
      <MobileTabBar
        activeTab="project"
        needsYouCount={7}
        runningAgentsCount={2}
        onSelectTab={onSelectTab}
        onSelectMulticaTab={onSelectMulticaTab}
        usage={SAMPLE_USAGE}
        usageLoading={false}
        usageError={null}
        quotaOpen={false}
        onQuotaOpenChange={vi.fn()}
        onRefreshUsage={vi.fn()}
        onOpenQuotaSettings={vi.fn()}
      />,
    );

    const bar = screen.getByTestId("mobile-tab-bar");
    const buttons = within(bar).getAllByRole("button");
    expect(buttons).toHaveLength(5);
    expect(buttons.map((b) => b.textContent?.replace(/99\+|\d+/g, "").trim())).toEqual([
      "收件箱",
      "工作",
      "会话",
      "预览",
      "更多",
    ]);

    const inboxBadge = within(bar).getByTestId("mobile-tab-inbox-badge");
    expect(inboxBadge).toHaveTextContent("7");
    expect(inboxBadge).toHaveAttribute("data-badge-role", "v1-nav-inbox-badge");

    for (const btn of buttons) {
      if (btn.getAttribute("data-testid") !== "mobile-tab-inbox") {
        expect(btn.textContent?.trim()).not.toMatch(/\d/);
      }
      expect(btn.className).not.toMatch(/\bborder-l-\d|\bborder\b/);
    }

    await user.click(within(bar).getByTestId("mobile-tab-board"));
    expect(onSelectTab).toHaveBeenCalledWith("project");
    expect(onSelectMulticaTab).toHaveBeenCalledWith("board");

    // 99+ cap
    rerender(
      <MobileTabBar
        activeTab="project"
        needsYouCount={142}
        runningAgentsCount={2}
        onSelectTab={onSelectTab}
        onSelectMulticaTab={onSelectMulticaTab}
        usage={SAMPLE_USAGE}
        usageLoading={false}
        usageError={null}
        quotaOpen={false}
        onQuotaOpenChange={vi.fn()}
        onRefreshUsage={vi.fn()}
        onOpenQuotaSettings={vi.fn()}
      />,
    );
    expect(within(bar).getByTestId("mobile-tab-inbox-badge")).toHaveTextContent("99+");

    // Hidden at zero
    rerender(
      <MobileTabBar
        activeTab="project"
        needsYouCount={0}
        runningAgentsCount={2}
        onSelectTab={onSelectTab}
        onSelectMulticaTab={onSelectMulticaTab}
        usage={SAMPLE_USAGE}
        usageLoading={false}
        usageError={null}
        quotaOpen={false}
        onQuotaOpenChange={vi.fn()}
        onRefreshUsage={vi.fn()}
        onOpenQuotaSettings={vi.fn()}
      />,
    );
    expect(within(bar).queryByTestId("mobile-tab-inbox-badge")).toBeNull();
  });

  it("renders 3-group MobileMorePopover aligned with 3+1, dot-only notifications, and unrestricted browser", async () => {
    const user = userEvent.setup();
    const onSelectItem = vi.fn();
    const onClose = vi.fn();

    const { rerender } = render(
      <MobileMorePopover
        open={true}
        onClose={onClose}
        hasProject={true}
        hasUnreadNotifications={true}
        onSelectItem={onSelectItem}
      />,
    );

    const pop = screen.getByTestId("mobile-more-popover");
    const projectGroup = within(pop).getByTestId("mobile-more-group-project");
    const toolsGroup = within(pop).getByTestId("mobile-more-group-tools");
    const globalGroup = within(pop).getByTestId("mobile-more-group-global");

    expect(projectGroup).toHaveAttribute("aria-label", "当前项目");
    expect(toolsGroup).toHaveAttribute("aria-label", "工具");
    expect(globalGroup).toHaveAttribute("aria-label", "全局与账户");

    expect(
      within(projectGroup)
        .getAllByRole("menuitem")
        .map((el) => [el.getAttribute("data-testid"), el.textContent?.trim()]),
    ).toEqual([
      ["mobile-more-item-reports", "任务报告"],
      ["mobile-more-item-wiki", "Wiki 文档"],
      ["mobile-more-item-team", "团队与能力"],
    ]);

    expect(
      within(toolsGroup)
        .getAllByRole("menuitem")
        .map((el) => [el.getAttribute("data-testid"), el.textContent?.trim()]),
    ).toEqual([
      ["mobile-more-item-browser", "内置浏览器"],
      ["mobile-more-item-trace", "协作轨迹"],
      ["mobile-more-item-connectors", "连接器"],
      ["mobile-more-item-notifications", "通知中心"],
    ]);

    expect(
      within(globalGroup)
        .getAllByRole("menuitem")
        .map((el) => [el.getAttribute("data-testid"), el.textContent?.trim()]),
    ).toEqual([
      ["mobile-more-item-overview", "全部项目总览"],
      ["mobile-more-item-studio_pages", "全部项目与工作室"],
      ["mobile-more-item-settings", "设置与模型矩阵"],
    ]);

    const notifItem = within(pop).getByTestId("mobile-more-item-notifications");
    const dot = within(notifItem).getByTestId("mobile-more-notifications-dot");
    expect(dot.className).toContain("gs-mob-more-dot");
    expect(notifItem.textContent?.trim()).toBe("通知中心");
    expect(pop.textContent || "").not.toMatch(/\d/);

    const browserItem = within(pop).getByTestId("mobile-more-item-browser");
    expect(browserItem).not.toBeDisabled();

    await user.click(browserItem);
    expect(onSelectItem).toHaveBeenCalledWith("browser");
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(
      <MobileMorePopover
        open={true}
        onClose={onClose}
        hasProject={true}
        hasUnreadNotifications={false}
        onSelectItem={onSelectItem}
      />,
    );
    expect(screen.queryByTestId("mobile-more-notifications-dot")).toBeNull();
  });

  it("renders MobileStudioPagesList with all 9 studio tools including rescued capabilities and gates users by permission", async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();

    const { rerender } = render(
      <MobileStudioPagesList
        canManageUsers={true}
        onNavigate={onNavigate}
        onBack={vi.fn()}
      />,
    );

    const list = screen.getByTestId("mobile-studio-pages-list");
    expect(within(list).getByText("9 项")).toBeInTheDocument();

    const collabGroup = within(list).getByTestId("mobile-studio-group-collab");
    const platformGroup = within(list).getByTestId("mobile-studio-group-platform");

    expect(
      within(collabGroup)
        .getAllByRole("button")
        .map((el) => [
          el.getAttribute("data-testid"),
          el.querySelector("div.font-medium")?.textContent?.trim(),
        ]),
    ).toEqual([
      ["mobile-studio-page-global_board", "全部项目总览"],
      ["mobile-studio-page-global_chat", "全局调度"],
      ["mobile-studio-page-studio", "创作工作室"],
      ["mobile-studio-page-discussions", "方案讨论室"],
    ]);

    expect(
      within(platformGroup)
        .getAllByRole("button")
        .map((el) => [
          el.getAttribute("data-testid"),
          el.querySelector("div.font-medium")?.textContent?.trim(),
        ]),
    ).toEqual([
      ["mobile-studio-page-workflows", "工作流编排"],
      ["mobile-studio-page-capabilities", "通用能力库"],
      ["mobile-studio-page-member_templates", "角色模板库"],
      ["mobile-studio-page-nodes", "节点与治理"],
      ["mobile-studio-page-users", "用户与权限"],
    ]);

    await user.click(within(list).getByTestId("mobile-studio-page-capabilities"));
    expect(onNavigate).toHaveBeenCalledWith("capabilities");

    await user.click(within(list).getByTestId("mobile-studio-page-global_board"));
    expect(onNavigate).toHaveBeenCalledWith("global_board");

    // Permission-gated: hide users when canManageUsers is false
    rerender(
      <MobileStudioPagesList
        canManageUsers={false}
        onNavigate={onNavigate}
        onBack={vi.fn()}
      />,
    );
    expect(within(list).getByText("8 项")).toBeInTheDocument();
    expect(within(list).queryByTestId("mobile-studio-page-users")).toBeNull();
    expect(within(list).getByTestId("mobile-studio-page-capabilities")).toBeInTheDocument();
  });

  it("navigates MobileTabBar -> More -> All Projects & Studio -> capabilities and unwinds via back", async () => {
    const user = userEvent.setup();
    const onSelectMoreItem = vi.fn();

    render(
      <MobileTabBar
        activeTab="project"
        needsYouCount={2}
        runningAgentsCount={0}
        onSelectTab={vi.fn()}
        onSelectMoreItem={onSelectMoreItem}
        usage={SAMPLE_USAGE}
        usageLoading={false}
        usageError={null}
        quotaOpen={false}
        onQuotaOpenChange={vi.fn()}
        onRefreshUsage={vi.fn()}
        onOpenQuotaSettings={vi.fn()}
      />,
    );

    await user.click(screen.getByTestId("mobile-tab-more"));
    const studioItem = await screen.findByTestId("mobile-more-item-studio_pages");
    expect(studioItem).toHaveTextContent("全部项目与工作室");
    await user.click(studioItem);
    expect(onSelectMoreItem).toHaveBeenCalledWith("studio_pages");

    const list = await screen.findByTestId("mobile-studio-pages-list");
    const capBtn = within(list).getByTestId("mobile-studio-page-capabilities");
    expect(capBtn).toHaveTextContent("通用能力库");
    await user.click(capBtn);

    await waitFor(() => {
      expect(screen.queryByTestId("mobile-studio-pages-list")).toBeNull();
    });

    // Re-open and close via back button
    await user.click(screen.getByTestId("mobile-tab-more"));
    await user.click(await screen.findByTestId("mobile-more-item-studio_pages"));
    const reopenedList = await screen.findByTestId("mobile-studio-pages-list");
    await user.click(within(reopenedList).getByTestId("mobile-studio-pages-back"));
    await waitFor(() => {
      expect(screen.queryByTestId("mobile-studio-pages-list")).toBeNull();
    });
  });

  it("keeps native Capacitor dependencies unchanged and minNativeVersion fallback at 0.5.0", () => {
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

    const updateCardSrc = fs.readFileSync(
      path.join(REPO_ROOT, "apps/web/src/components/UpdateDistributionSettingsCard.tsx"),
      "utf8",
    );
    expect(updateCardSrc).toContain('minNativeVersion ?? "0.5.0"');
  });
});
