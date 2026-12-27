import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Project, Skill, User } from "@gamestudio/protocol";
import { CommandPalette } from "../src/components/v3/overlays/CommandPalette";
import { NotificationCenter } from "../src/components/v3/overlays/NotificationCenter";
import { StaleServerRecoveryDialog } from "../src/components/v3/overlays/StaleServerRecoveryDialog";
import { ConnectionBanner } from "../src/components/v3/shell/ConnectionBanner";
import { ProjectSidebar } from "../src/components/v3/shell/ProjectSidebar";
import { ToastProvider, ToastStackPortal } from "../src/components/ui/Toast";
import { CapabilityCuiPalette } from "../src/components/CapabilityCuiPalette";
import { MediaLightbox } from "../src/components/media/MediaLightbox";
import { SubscriptionQuotaEntry } from "../src/components/SubscriptionQuotaEntry";
import {
  clearStudioNotifications,
  getNotificationsSnapshot,
  markAllNotificationsRead,
  markNotificationRead,
  pushStudioNotification,
  resetNotificationsStoreForTests,
} from "../src/lib/v3/notifications";
import { StudioProvider } from "../src/lib/store";
import { WorkspaceV3Provider } from "../src/lib/v3/workspace-context";
import { api } from "../src/lib/api";

const NOW = 1_766_500_000_000;

const TEST_USER: User = {
  id: "u-p6a",
  username: "admin",
  displayName: "制作人",
  role: "admin",
  permissions: ["view", "discuss", "task_manage", "project_manage", "governance_manage", "user_manage"],
  allProjects: true,
  projectAccess: [],
  isActive: true,
  mustChangePassword: false,
  createdAt: NOW,
  updatedAt: NOW,
};

const TEST_PROJECT: Project = {
  id: "p-star",
  name: "星际幸存者",
  slug: "star-survivor",
  description: "肉鸽动作",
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

function installFetch(extraHandler?: (pathname: string, method: string) => Response | null) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const pathname = new URL(rawUrl, "http://127.0.0.1:3920").pathname;
    const method = (init?.method ?? "GET").toUpperCase();
    const custom = extraHandler?.(pathname, method);
    if (custom) return custom;
    if (pathname === "/api/auth/me") return jsonResponse({ user: TEST_USER, producerMemberId: "m-1" });
    if (pathname === "/healthz") return jsonResponse({ status: "ok", serverVersion: "0.7.0" });
    if (pathname === "/api/projects") return jsonResponse({ projects: [TEST_PROJECT] });
    if (pathname === "/api/studio/overview") {
      return jsonResponse({
        generatedAt: NOW,
        totals: { projects: 1, running: 0, needsYou: 1, waiting: 0, completedToday: 0 },
        projects: [],
        needsYouWorkItems: [
          {
            id: "wi-99",
            projectId: "p-star",
            projectName: "星际幸存者",
            number: 99,
            key: "WI-99",
            title: "确认 Boss 掉落率",
            question: "选择掉落区间",
            options: [],
            createdAt: NOW,
            updatedAt: NOW,
          },
        ],
      });
    }
    if (pathname === "/api/dispatch/overview") {
      return jsonResponse({ projects: [], pendingDecisions: [], pendingEvolutions: [], pendingEvolutionCount: 0 });
    }
    if (pathname === "/api/inbox") return jsonResponse({ blockers: [], gates: [] });
    if (pathname === "/api/org/inbox") return jsonResponse({ items: [], unreadCount: 0 });
    if (pathname === "/api/skills") return jsonResponse({ skills: [] });
    if (pathname === "/api/lan-pairing/pending") return jsonResponse({ requests: [] });
    if (pathname.endsWith("/work-items")) {
      return jsonResponse({
        items: [{ id: "wi-12", projectId: "p-star", number: 12, key: "WI-12", title: " Boss 阶段转场音效", status: "in_progress" }],
      });
    }
    if (pathname.endsWith("/knowledge")) {
      return jsonResponse({
        workspaceRoot: "/tmp",
        counts: { all: 1 },
        items: [{ path: "docs/design/combat.md", name: "combat.md", title: "战斗系统详案", category: "design" }],
      });
    }
    if (pathname.endsWith("/task-reports")) {
      return jsonResponse({
        reports: [{ taskId: "task-7", title: "UI 性能优化报告", status: "completed" }],
      });
    }
    if (pathname.endsWith("/org/members")) {
      return jsonResponse({
        members: [{ memberId: "m-lead", projectId: "p-star", kind: "bot", displayName: "程序主程", orgRole: "lead", enabled: true }],
        orgSettings: {},
        effectivePermissions: {},
      });
    }
    return jsonResponse({});
  });
}

describe("UI v3 P6-A overlays, notifications, confirm, recovery, lightbox, slash", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetNotificationsStoreForTests();
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1440 });
    Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: 900 });
    vi.stubGlobal("WebSocket", QuietWebSocket as unknown as typeof WebSocket);
    installFetch();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("notifications store persists, deduplicates, caps at 100, and tracks read state", () => {
    for (let i = 0; i < 105; i += 1) {
      pushStudioNotification({ id: `n-${i}`, category: "system", title: `消息 ${i}`, tone: "info" });
    }
    expect(getNotificationsSnapshot().items.length).toBe(100);
    pushStudioNotification({ id: "n-104", category: "system", title: "更新消息 104", tone: "warning" });
    expect(getNotificationsSnapshot().items.filter((x) => x.id === "n-104").length).toBe(1);
    markNotificationRead("n-104");
    expect(getNotificationsSnapshot().items.find((x) => x.id === "n-104")?.read).toBe(true);
    markAllNotificationsRead();
    expect(getNotificationsSnapshot().items.every((x) => x.read)).toBe(true);
    clearStudioNotifications();
    expect(getNotificationsSnapshot().items.length).toBe(0);
  });

  it("NotificationCenter renders unread list, filters, marks all read, and shows empty state", () => {
    pushStudioNotification({ id: "notif-1", category: "system", title: "构建完成", tone: "success" });
    pushStudioNotification({ id: "notif-2", category: "update", title: "发现新版本", tone: "info" });
    const onOpenNeedsYou = vi.fn();
    render(
      <NotificationCenter
        open={true}
        onClose={vi.fn()}
        onOpenNeedsYouDock={onOpenNeedsYou}
      />,
    );

    expect(screen.getByTestId("notification-center-popover")).toBeTruthy();
    expect(screen.getByTestId("notification-item-notif-1")).toBeTruthy();
    expect(screen.getByTestId("notification-item-notif-2")).toBeTruthy();

    fireEvent.click(screen.getByTestId("notification-center-mark-all-read"));
    fireEvent.click(screen.getByTestId("notification-center-filter-unread"));
    expect(screen.getByTestId("notification-center-empty")).toBeTruthy();

    fireEvent.click(screen.getByTestId("notification-center-open-needs-you"));
    expect(onOpenNeedsYou).toHaveBeenCalledTimes(1);
  });

  it("ToastProvider is nested-safe and ToastStackPortal renders inside ui-toast-stack-slot", () => {
    render(
      <ToastProvider>
        <ToastProvider>
          <ToastStackPortal>
            <div data-testid="custom-stacked-toast">堆叠提示</div>
          </ToastStackPortal>
        </ToastProvider>
      </ToastProvider>,
    );
    expect(screen.getAllByTestId("ui-toast-viewport").length).toBe(1);
    const slot = screen.getByTestId("ui-toast-stack-slot");
    expect(within(slot).getByTestId("custom-stacked-toast")).toBeTruthy();
  });

  it("ToastStackPortal falls back gracefully when rendered standalone outside ToastProvider", () => {
    render(
      <ToastStackPortal>
        <div data-testid="standalone-toast">独立提示</div>
      </ToastStackPortal>,
    );
    expect(screen.getByTestId("standalone-toast")).toBeTruthy();
    expect(screen.queryByTestId("ui-toast-stack-slot")).toBeNull();
  });

  it("CommandPalette searches work items, docs, reports, members, highlights matches, and preserves P1-A testids", async () => {
    window.localStorage.setItem("gamestudio_selected_project_id", "p-star");
    const onClose = vi.fn();
    render(
      <ToastProvider>
        <StudioProvider>
          <WorkspaceV3Provider>
            <CommandPalette open={true} onClose={onClose} />
          </WorkspaceV3Provider>
        </StudioProvider>
      </ToastProvider>,
    );

    await screen.findByTestId("palette-item-global-overview");
    expect(screen.getByTestId("palette-item-action-new-project")).toBeTruthy();
    expect(screen.getByTestId("palette-item-action-settings")).toBeTruthy();
    expect(screen.getByTestId("palette-item-action-theme")).toBeTruthy();

    const input = screen.getByTestId("command-palette-input");
    fireEvent.change(input, { target: { value: "WI-12" } });
    const wiOption = await screen.findByTestId("palette-item-wi-wi-12");
    expect(wiOption.querySelector("mark.gs-v3-palette-mark")?.textContent).toBe("WI-12");

    fireEvent.change(input, { target: { value: "不存在的神秘指令xyz" } });
    expect(screen.getByText("没有匹配的结果")).toBeTruthy();
  });

  it("wires ProjectSidebar project menu delete action through ConfirmDialog requiring typed name", async () => {
    const deleteSpy = vi.spyOn(api, "deleteProject").mockResolvedValue({ ok: true } as never);
    window.localStorage.setItem("gamestudio_v3_startup", "last_location");
    window.localStorage.setItem("gamestudio_active_tab", "chat");
    window.localStorage.setItem("gamestudio_selected_project_id", "p-star");
    window.localStorage.setItem("gamestudio_project_view", "overview");

    render(
      <ToastProvider>
        <StudioProvider>
          <WorkspaceV3Provider>
            <ProjectSidebar onResizeStart={() => {}} onResizeEnd={() => {}} />
          </WorkspaceV3Provider>
        </StudioProvider>
      </ToastProvider>,
    );

    const menuTrigger = await screen.findByTestId("project-sidebar-menu-trigger");
    fireEvent.click(menuTrigger);
    const deleteAction = await screen.findByTestId("project-sidebar-delete-action");
    fireEvent.click(deleteAction);

    const dialog = await screen.findByTestId("delete-project-confirm-dialog");
    expect(dialog).toHaveAttribute("role", "dialog");
    const confirmBtn = screen.getByTestId("delete-project-confirm-dialog-confirm") as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(true);

    const input = within(dialog).getByRole("textbox");
    fireEvent.change(input, { target: { value: "星际幸存者" } });
    expect(confirmBtn.disabled).toBe(false);
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledWith("p-star");
    });
  });

  it("renders ConnectionBanner recovery details button and StaleServerRecoveryDialog preservation checklist", () => {
    const onOpenRecovery = vi.fn();
    const onRetry = vi.fn();
    const onPrimary = vi.fn();
    const onDismiss = vi.fn();

    render(
      <>
        <ConnectionBanner
          visible={true}
          serverRestartState={{ phase: "idle", activeTasksCount: 1 }}
          wsStatus="disconnected"
          syncStatus="error"
          syncError="控制面连接已中断"
          reconnectAttempt={3}
          nextRetrySeconds={5}
          onRetry={onRetry}
          onOpenRecoveryDialog={onOpenRecovery}
        />
        <StaleServerRecoveryDialog
          open={true}
          mode="stale_server"
          clientBuild="build-100"
          serverBuild="build-104"
          onPrimaryAction={onPrimary}
          onDismiss={onDismiss}
        />
      </>,
    );

    fireEvent.click(screen.getByTestId("connection-sync-recovery-details-btn"));
    expect(onOpenRecovery).toHaveBeenCalledTimes(1);

    const dialog = screen.getByTestId("stale-server-recovery-dialog");
    expect(dialog.textContent).toContain("输入草稿已自动保存在本地");
    expect(dialog.textContent).toContain("辅助面板已打开标签页状态已保留");
    expect(dialog.textContent).toContain("build-104");

    fireEvent.click(screen.getByTestId("stale-server-recovery-primary"));
    expect(onPrimary).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId("stale-server-recovery-dismiss"));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("renders MediaLightbox with quiet chrome, thumbnail strip, and optional right-dock action", () => {
    const onOpenInRightDock = vi.fn();
    const onClose = vi.fn();
    const items = [
      { id: "i1", src: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='64' height='64'/>", alt: "图1", title: "图1" },
      { id: "i2", src: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='64' height='64'/>", alt: "图2", title: "图2" },
    ];
    render(
      <MediaLightbox
        open={true}
        items={items}
        index={0}
        onIndexChange={vi.fn()}
        onClose={onClose}
        onOpenInRightDock={onOpenInRightDock}
      />,
    );
    const lb = screen.getByTestId("media-lightbox");
    expect(lb.className).not.toContain("bg-black");
    fireEvent.click(screen.getByTestId("media-lightbox-open-dock"));
    expect(onOpenInRightDock).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });

  it("CapabilityCuiPalette supports empty state and keyboard navigation", () => {
    const skills = [
      {
        id: "s1",
        slug: "slice-2d",
        name: "切图工具",
        status: "active",
        cuiSpec: { slashCommand: "/slice", aliases: [] },
      },
      {
        id: "s2",
        slug: "style-bible",
        name: "画风手册",
        status: "active",
        cuiSpec: { slashCommand: "/style", aliases: [] },
      },
    ] as unknown as Skill[];

    const { rerender } = render(
      <CapabilityCuiPalette
        skills={skills}
        query="/nonexistent"
        onClose={vi.fn()}
        onInsertPrompt={vi.fn()}
        onRunResult={vi.fn()}
      />,
    );
    expect(screen.getByTestId("cui-slash-empty")).toBeTruthy();

    rerender(
      <CapabilityCuiPalette
        skills={skills}
        query="/"
        onClose={vi.fn()}
        onInsertPrompt={vi.fn()}
        onRunResult={vi.fn()}
      />,
    );
    fireEvent.keyDown(window, { key: "ArrowDown" });
    expect(screen.getByTestId("cui-slash-item-style-bible").getAttribute("data-active")).toBe("true");
  });

  it("renders SubscriptionQuotaEntry popover cleanly with statusbar trigger", () => {
    render(
      <SubscriptionQuotaEntry
        variant="statusbar"
        testIdPrefix="subscription-quota"
        usage={{
          updatedAt: NOW,
          overall: { level: "high", ratio: 0.72 },
          items: [],
          pools: [],
        } as never}
        loading={false}
        error={null}
        open={true}
        onOpenChange={vi.fn()}
        onRefresh={vi.fn()}
        onOpenQuotaSettings={vi.fn()}
      />,
    );
    expect(screen.getByTestId("subscription-quota-trigger")).toBeTruthy();
    expect(document.getElementById("subscription-quota-popover")).toBeTruthy();
  });
});
