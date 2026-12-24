import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@gamestudio/protocol";
import { NativeUpdateToast } from "../src/components/NativeUpdateToast";
import { MobileNavDrawer } from "../src/components/MobileNavDrawer";
import { UpdateDistributionSettingsCard } from "../src/components/UpdateDistributionSettingsCard";
import * as runtime from "../src/lib/runtime";
import * as updateManager from "../src/lib/update-manager";
import { api } from "../src/lib/api";

function makeProject(overrides: Partial<Project> = {}): Project {
  const now = 1_765_000_000_000;
  return {
    id: overrides.id ?? "proj-1",
    name: overrides.name ?? "FrostTD",
    slug: overrides.slug ?? "frost-td",
    description: overrides.description ?? "塔防策略游戏",
    engineType: overrides.engineType ?? "unity",
    priority: overrides.priority ?? 50,
    status: overrides.status ?? "active",
    defaultWorkspaceMode: overrides.defaultWorkspaceMode ?? "shared_locked",
    baseBranch: overrides.baseBranch ?? "main",
    gitRemote: overrides.gitRemote ?? "origin",
    artifactRetentionDays: overrides.artifactRetentionDays ?? 30,
    settings: overrides.settings ?? {},
    createdAt: now,
    updatedAt: now,
  };
}

describe("Mobile Parity & Update UX", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("UpdateDistributionSettingsCard displays installed native APK version and clear native_apk_required guidance", async () => {
    vi.spyOn(runtime, "getAppPlatformLabel").mockReturnValue("mobile");
    vi.spyOn(runtime, "isCapacitorRuntime").mockReturnValue(true);
    vi.spyOn(runtime, "isDesktopRuntime").mockReturnValue(false);
    vi.spyOn(runtime, "isMacDesktopPlatform").mockReturnValue(false);
    vi.spyOn(runtime, "isElectronRuntime").mockReturnValue(false);
    vi.spyOn(updateManager, "getInstalledMobileAppInfo").mockResolvedValue({
      platform: "android",
      versionName: "0.4.17",
      versionCode: 23,
      canRequestPackageInstalls: true,
      isDirectFlavor: true,
    });
    vi.spyOn(api, "getUpdateStatus").mockResolvedValue({
      channel: "stable",
      current: null,
      history: [],
    } as never);
    vi.spyOn(api, "getHealthz").mockResolvedValue({
      status: "ok",
      version: "0.6.4",
      webBuildId: "latest-b35",
      buildMismatch: false,
      serverCodeStale: false,
      pendingMigrationsCount: 0,
    } as never);
    vi.spyOn(updateManager, "checkForUpdates").mockResolvedValue({
      status: "update_available",
      platform: "mobile",
      checkedAt: Date.now(),
      sourceLabel: "GitHub Releases",
      message: "检测到新版 Android 安装包 v0.6.4，需升级原生壳后恢复界面热更新",
      mobilePlan: {
        action: "native_apk_required",
        reason: "installed_below_min_native",
        androidApk: {
          version: "0.6.4",
          versionCode: 35,
          minNativeVersion: "0.5.0",
          url: "https://example.com/app.apk",
          sha256: "abc",
          sizeBytes: 8_000_000,
          flavor: "direct",
          abi: "arm64-v8a",
        },
        webBundle: {
          version: "0.6.4",
          buildId: "latest-b35",
          minNativeVersion: "0.5.0",
          minServerApiVersion: "0.5.0",
          url: "https://example.com/web.zip",
          sha256: "def",
          sizeBytes: 3_500_000,
        },
      },
      requiresMeteredConfirm: false,
    } as never);

    render(<UpdateDistributionSettingsCard canManage={true} />);

    await waitFor(() => {
      expect(screen.getByTestId("update-version-summary").textContent).toContain("v0.4.17 (b23)");
    });

    await userEvent.click(screen.getByTestId("update-check-button"));

    await waitFor(() => {
      const banner = screen.getByTestId("update-native-apk-required-banner");
      expect(banner.textContent).toContain("0.5.0");
      expect(banner.textContent).toContain("APK");
    });
  });

  it("NativeUpdateToast uses responsive mobile-safe horizontal insets", async () => {
    vi.spyOn(runtime, "isNativeAppRuntime").mockReturnValue(true);
    vi.spyOn(updateManager, "loadUpdatePreferences").mockReturnValue({
      channel: "stable",
      autoCheck: true,
      promptOnMeteredLargePackage: true,
      mirrorBaseUrl: "",
      githubRepo: "owner/repo",
    } as never);
    vi.spyOn(updateManager, "checkForUpdates").mockResolvedValue({
      status: "update_available",
      platform: "mobile",
      checkedAt: Date.now(),
      message: "发现新版界面",
      mobilePlan: {
        action: "web_ota",
        reason: "newer_web_bundle",
        webBundle: {
          version: "0.6.4",
          buildId: "b35-web",
          minNativeVersion: "0.5.0",
          minServerApiVersion: "0.5.0",
          url: "https://example.com/web.zip",
          sha256: "abc",
          sizeBytes: 1024,
        },
      },
      requiresMeteredConfirm: false,
    } as never);

    vi.useFakeTimers();
    render(<NativeUpdateToast serverVersion="0.6.4" />);
    await vi.advanceTimersByTimeAsync(2600);
    vi.useRealTimers();

    const toast = await screen.findByTestId("native-update-toast");
    expect(toast.className).toContain("left-3");
    expect(toast.className).toContain("right-3");
    expect(toast.className).toContain("sm:left-auto");
    expect(toast.className).toContain("sm:right-4");
  });

  it("MobileNavDrawer provides studio-global parity shortcuts, conditional project team leaf, and preserves minimalist footer", async () => {
    const onSelectGlobalTab = vi.fn();
    const onOpenProjectView = vi.fn();
    const proj = makeProject({ id: "p1", slug: "frost-td" });

    render(
      <MobileNavDrawer
        open={true}
        onClose={vi.fn()}
        activeTab="chat"
        projectViewMode="chat"
        effectiveProjectId="p1"
        projects={[proj]}
        overviewByProjectId={new Map()}
        dagByProject={{}}
        knowledgeCountByProject={{}}
        triageCount={3}
        connectionLabel="局域网"
        canManageProjects={true}
        refreshingRuntime={false}
        isProjectSubviewUnread={() => false}
        markProjectSubviewSeen={vi.fn()}
        onOpenGlobalHome={vi.fn()}
        onSelectGlobalTab={onSelectGlobalTab}
        showMemberTemplates={true}
        teamVisibleByProject={{ p1: true }}
        onSelectProjectChat={vi.fn()}
        onOpenProjectView={onOpenProjectView}
        onRefreshRuntime={vi.fn()}
        onCreateProject={vi.fn()}
        displayName="Owner"
        username="admin"
        roleLabel="管理员"
        mustChangePassword={false}
        loadingData={false}
        accountMenuOpen={false}
        onAccountMenuOpenChange={vi.fn()}
        quotaPopoverOpen={false}
        onQuotaPopoverOpenChange={vi.fn()}
        subscriptionUsage={null}
        subscriptionUsageLoading={false}
        subscriptionUsageError={null}
        onRefreshSubscriptionUsage={vi.fn()}
        onOpenSettings={vi.fn()}
        onOpenAccountModal={vi.fn()}
        onRefreshAll={vi.fn()}
        onLogout={vi.fn()}
      />,
    );

    // P1-08 simplified drawer keeps global overview, member templates, global settings, and omits legacy global nav tree
    expect(screen.getByTestId("drawer-global-home")).toHaveTextContent("全局总览");
    expect(screen.queryByTestId("mobile-drawer-nav-global_board")).toBeNull();
    expect(screen.queryByTestId("mobile-drawer-nav-global_chat")).toBeNull();
    expect(screen.queryByTestId("mobile-drawer-nav-triage")).toBeNull();
    expect(screen.queryByTestId("mobile-drawer-nav-capabilities")).toBeNull();
    expect(screen.getByTestId("drawer-global-member-templates")).toBeTruthy();
    expect(screen.getByTestId("drawer-global-settings")).toBeTruthy();

    await userEvent.click(screen.getByTestId("drawer-global-member-templates"));
    expect(onSelectGlobalTab).toHaveBeenCalledWith("member_templates");

    const commLeaf = screen.getByTestId("drawer-project-frost-td-comm");
    await userEvent.click(commLeaf);
    expect(onOpenProjectView).toHaveBeenCalledWith("p1", "comm");

    const footer = screen.getByTestId("mobile-drawer-footer");
    expect(within(footer).queryByTestId("mobile-drawer-nav-settings")).toBeNull();
    expect(within(footer).queryByTestId("mobile-drawer-logout")).toBeNull();
  });
});
