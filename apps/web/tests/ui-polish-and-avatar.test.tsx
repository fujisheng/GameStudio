import fs from "node:fs";
import path from "node:path";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  USER_AVATAR_PRESET_IDS,
  V3_HUMAN_AVATAR_PRESET_IDS,
  type User,
} from "@gamestudio/protocol";
import { App } from "../src/App";
import { UserAvatar } from "../src/components/UserAvatar";
import { AvatarPicker } from "../src/components/AvatarPicker";
import { MobileNavDrawer } from "../src/components/MobileNavDrawer";
import { api } from "../src/lib/api";
import { V3_HUMAN_AVATAR_PRESETS } from "../src/lib/v3/avatar-presets";

const WEB_ROOT = path.resolve(__dirname, "..");

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: "user-admin",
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
      "review_approve",
      "capability_manage",
      "project_manage",
      "governance_manage",
      "user_manage",
    ],
    projectAccess: [],
    avatarId: "preset-1",
    avatarUrl: null,
    createdAt: 1_700_000_000_000,
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function installEmptyAppFetchMock(initialUser: User) {
  let currentUser = initialUser;
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];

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
  vi.stubGlobal("WebSocket", StubWebSocket);

  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(rawUrl, "http://127.0.0.1:3900");
    const method = (init?.method ?? "GET").toUpperCase();
    const pathname = url.pathname;
    let parsedBody: unknown = undefined;
    if (typeof init?.body === "string") {
      try {
        parsedBody = JSON.parse(init.body);
      } catch {
        parsedBody = init.body;
      }
    }
    calls.push({ method, path: pathname, body: parsedBody });

    if (pathname === "/api/auth/me" && method === "GET") {
      return jsonResponse({ user: currentUser, producerMemberId: "m-1" });
    }
    if (pathname === "/api/auth/me" && method === "PATCH") {
      const patch = (parsedBody ?? {}) as {
        avatarId?: string | null;
        avatarTone?: User["avatarTone"];
      };
      currentUser = {
        ...currentUser,
        ...(patch.avatarId
          ? { avatarId: patch.avatarId as User["avatarId"], avatarUrl: null }
          : {}),
        ...(patch.avatarTone !== undefined
          ? { avatarTone: patch.avatarTone }
          : {}),
      };
      return jsonResponse({ user: currentUser, producerMemberId: "m-1" });
    }
    if (pathname === "/api/auth/me/avatar" && method === "POST") {
      currentUser = {
        ...currentUser,
        avatarUrl: `/api/users/${currentUser.id}/avatar?v=123`,
      };
      return jsonResponse({ user: currentUser, producerMemberId: "m-1" });
    }
    if (pathname === "/api/auth/me/avatar" && method === "DELETE") {
      currentUser = {
        ...currentUser,
        avatarId: "preset-1",
        avatarUrl: null,
      };
      return jsonResponse({ user: currentUser, producerMemberId: "m-1" });
    }
    if (pathname === "/api/healthz") {
      return jsonResponse({ ok: true, serverVersion: "0.5.2", pendingMigrationsCount: 0 });
    }
    if (pathname === "/api/projects") return jsonResponse({ projects: [] });
    if (pathname === "/api/runners") return jsonResponse({ runners: [] });
    if (pathname === "/api/skills") return jsonResponse({ skills: [] });
    if (pathname === "/api/workflows") return jsonResponse({ templates: [] });
    if (pathname === "/api/workflow-runs") return jsonResponse({ runs: [] });
    if (pathname === "/api/discussions") return jsonResponse({ discussions: [] });
    if (pathname === "/api/chats") return jsonResponse({ chats: [] });
    if (pathname === "/api/roles") return jsonResponse({ roles: [] });
    if (pathname === "/api/members") return jsonResponse({ members: [] });
    if (pathname === "/api/users") return jsonResponse({ users: [currentUser], presets: {} });
    if (pathname === "/api/inbox") return jsonResponse({ blockers: [], gates: [] });
    if (pathname === "/api/plugins") return jsonResponse({ plugins: [] });
    if (pathname === "/api/dispatch/overview") {
      return jsonResponse({
        projects: [],
        pendingDecisions: [],
        pendingEvolutions: [],
        pendingEvolutionCount: 0,
        runningCount: 0,
      });
    }
    if (pathname === "/api/dispatch/global/board") {
      return jsonResponse({
        projects: [],
        tasks: [],
        recentReports: [],
        totals: { runningCount: 0, attentionCount: 0, doneCount: 0 },
        capacity: { used: 0, max: 3, queued: 0 },
      });
    }
    if (pathname === "/api/dispatch/runtime") {
      return jsonResponse({ reachable: true, agents: [] });
    }
    if (pathname === "/api/dispatch/settings") {
      return jsonResponse({ settings: {} });
    }
    if (pathname === "/api/subscription-usage") {
      return jsonResponse({ usage: null });
    }
    return jsonResponse({});
  });

  return { calls, getUser: () => currentUser };
}

describe("Owner UI polish & avatar system", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("1. renders .gs-brand-mark with transparent background and no box-shadow across CSS and components", () => {
    const indexCss = fs.readFileSync(path.join(WEB_ROOT, "src/index.css"), "utf8");
    const match = indexCss.match(/\.gs-brand-mark\s*\{([^}]*)\}/);
    expect(match).not.toBeNull();
    const block = match![1]!;
    expect(block).toContain("background-color: transparent");
    expect(block).toContain("box-shadow: none");
    expect(block).not.toContain("var(--gs-accent)");
    expect(indexCss).not.toContain(".gs-sidebar-runtime-pill");

    for (const rel of [
      "src/components/v3/shell/TitleBar.tsx",
      "src/components/LoginView.tsx",
      "src/components/MobileNavDrawer.tsx",
      "src/components/ProjectDispatcherChatView.tsx",
      "src/components/StudioGlobalDispatcherChatView.tsx",
    ]) {
      const src = fs.readFileSync(path.join(WEB_ROOT, rel), "utf8");
      expect(src, rel).toContain("gs-brand-mark");
      expect(src, `${rel} should use foreground bold glyph without rounded colored badge`).not.toMatch(
        /gs-brand-mark[^"]*rounded-/,
      );
      expect(src, `${rel} should not put bg surface behind gs-brand-mark`).not.toMatch(
        /gs-brand-mark[^"]*bg-\[/,
      );
    }
  });

  it("2. UserAvatar renders 36 unified Style A presets (56 total protocol IDs), defaults to studio-a-producer-1-otter-headset, displays custom image, and falls back on error", () => {
    expect(V3_HUMAN_AVATAR_PRESETS).toHaveLength(36);
    expect(USER_AVATAR_PRESET_IDS).toHaveLength(56);
    expect(V3_HUMAN_AVATAR_PRESET_IDS).toHaveLength(12);

    const { rerender } = render(
      <UserAvatar displayName="测试" testId="test-avatar" />,
    );
    const el = screen.getByTestId("test-avatar");
    expect(el).toHaveAttribute("data-avatar-kind", "preset");
    expect(el).toHaveAttribute("data-avatar-preset", "studio-a-producer-1-otter-headset");
    expect(el.querySelector("img")).not.toBeNull();

    rerender(
      <UserAvatar
        avatarId="preset-4"
        avatarUrl="/api/users/u1/avatar?v=99"
        displayName="测试"
        testId="test-avatar"
      />,
    );
    const img = el.querySelector("img");
    expect(el).toHaveAttribute("data-avatar-kind", "custom");
    expect(img).not.toBeNull();
    expect(img!.getAttribute("src")).toContain("/api/users/u1/avatar?v=99");

    // Simulate broken custom image -> falls back to mapped Style A WebP portrait
    fireEvent.error(img!);
    expect(el).toHaveAttribute("data-avatar-kind", "preset");
    expect(el).toHaveAttribute("data-avatar-preset", "studio-a-art2d-1-fox-brush");
    expect(el.querySelector("img")).not.toBeNull();
  });

  it("3. AvatarPicker auto-saves presets immediately, uploads custom PNG, and resets to default", async () => {
    const user = userEvent.setup();
    let current = makeUser({ avatarId: "preset-1", avatarTone: null, avatarUrl: null });
    const updateSpy = vi.spyOn(api, "updateMe").mockImplementation(async (patch) => {
      current = {
        ...current,
        avatarId: patch.avatarId ?? "preset-1",
        avatarTone: patch.avatarTone !== undefined ? patch.avatarTone : current.avatarTone,
        avatarUrl: null,
      };
      return { user: current, producerMemberId: "m-1" };
    });
    const uploadSpy = vi.spyOn(api, "uploadMyAvatar").mockImplementation(async () => {
      current = { ...current, avatarUrl: "/api/users/user-admin/avatar?v=555" };
      return { user: current, producerMemberId: "m-1" };
    });
    const resetSpy = vi.spyOn(api, "resetMyAvatar").mockImplementation(async () => {
      current = { ...current, avatarId: "preset-1", avatarTone: null, avatarUrl: null };
      return { user: current, producerMemberId: "m-1" };
    });

    function Wrapper() {
      const [u, setU] = useState(current);
      return <AvatarPicker user={u} onUserUpdated={setU} />;
    }
    render(<Wrapper />);

    expect(screen.queryByTestId("avatar-preset-grid")).toBeNull();
    expect(screen.queryByTestId("avatar-picker-tone-palette")).toBeNull();
    expect(screen.queryByRole("button", { name: "保存" })).toBeNull();

    await user.click(screen.getByTestId("avatar-open-modal-button"));
    const avatarModal = await screen.findByTestId("avatar-picker-modal");
    await user.click(within(avatarModal).getByTestId("avatar-modal-preset-studio-a-art3d-1-koala-cube"));
    await user.click(within(avatarModal).getByTestId("avatar-modal-apply-button"));
    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith(
        expect.objectContaining({ avatarId: "studio-a-art3d-1-koala-cube" }),
      );
    });
    expect(screen.getByTestId("avatar-picker-preview")).toHaveAttribute(
      "data-avatar-preset",
      "studio-a-art3d-1-koala-cube",
    );

    const fileInput = screen.getByTestId("avatar-upload-input") as HTMLInputElement;
    const pngFile = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "me.png", {
      type: "image/png",
    });
    await user.upload(fileInput, pngFile);
    await waitFor(() => {
      expect(uploadSpy).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByTestId("avatar-picker-preview")).toHaveAttribute(
      "data-avatar-kind",
      "custom",
    );

    await user.click(screen.getByTestId("avatar-reset-button"));
    await waitFor(() => {
      expect(resetSpy).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByTestId("avatar-picker-preview")).toHaveAttribute(
      "data-avatar-preset",
      "studio-a-producer-1-otter-headset",
    );
  });

  it("4. AppShell removes ACP status & chevrons-up-down, renames 我的项目 with clean empty state, and updates sidebar avatar live from Settings", async () => {
    const user = userEvent.setup();
    Element.prototype.scrollIntoView = vi.fn();
    const mock = installEmptyAppFetchMock(makeUser());

    render(<App />);

    // Global overview empty state (v3): no legacy 我的项目 (0) / 我的游戏 / onboarding box
    const empty = await screen.findByTestId("global-overview-empty");
    expect(within(empty).getByText("暂无项目")).toBeInTheDocument();
    expect(screen.queryByText(/我的游戏/)).toBeNull();
    expect(screen.queryByTestId("sidebar-empty-onboarding")).toBeNull();
    expect(await screen.findByTestId("col2-studio-create-project")).toBeInTheDocument();

    // No ACP status pill anywhere
    expect(screen.queryByTestId("sidebar-runtime-status")).toBeNull();
    expect(screen.queryByText("ACP 已就绪")).toBeNull();

    // Account trigger shows default SVG avatar and NO chevrons-up-down arrow
    const trigger = screen.getByTestId("account-menu-trigger");
    expect(trigger.querySelector('[data-studio-icon="chevrons-up-down"]')).toBeNull();
    expect(within(trigger).getByTestId("sidebar-user-avatar")).toHaveAttribute(
      "data-avatar-preset",
      "studio-a-producer-1-otter-headset",
    );

    // Open account menu -> navigate to Settings -> 账户与安全
    await user.click(trigger);
    await user.click(await screen.findByTestId("nav-settings"));
    await user.click(await screen.findByRole("button", { name: /账户与安全/ }));

    expect(await screen.findByTestId("settings-avatar-card")).toBeInTheDocument();
    await user.click(screen.getByTestId("avatar-open-modal-button"));
    const avatarModal = await screen.findByTestId("avatar-picker-modal");
    await user.click(within(avatarModal).getByTestId("avatar-modal-preset-studio-a-art2d-1-fox-brush"));
    await user.click(within(avatarModal).getByTestId("avatar-modal-apply-button"));

    await waitFor(() => {
      expect(mock.calls.some((c) => c.method === "PATCH" && c.path === "/api/auth/me")).toBe(true);
    });
    expect(screen.getByTestId("settings-account-avatar")).toHaveAttribute(
      "data-avatar-preset",
      "studio-a-art2d-1-fox-brush",
    );
    await user.click(screen.getByTestId("settings-back-to-workspace"));
    expect(await screen.findByTestId("sidebar-user-avatar")).toHaveAttribute(
      "data-avatar-preset",
      "studio-a-art2d-1-fox-brush",
    );
  });

  it("5. MobileNavDrawer shows 我的项目 (0) with no empty placeholder, no chevrons-up-down, and UserAvatar", () => {
    render(
      <MobileNavDrawer
        open={true}
        onClose={vi.fn()}
        activeTab="global_home"
        projectViewMode="chat"
        effectiveProjectId={null}
        projects={[]}
        overviewByProjectId={new Map()}
        dagByProject={{}}
        knowledgeCountByProject={{}}
        triageCount={0}
        connectionLabel="在线"
        canManageProjects={true}
        refreshingRuntime={false}
        isProjectSubviewUnread={() => false}
        markProjectSubviewSeen={vi.fn()}
        onOpenGlobalHome={vi.fn()}
        onSelectProjectChat={vi.fn()}
        onOpenProjectView={vi.fn()}
        onRefreshRuntime={vi.fn()}
        onCreateProject={vi.fn()}
        displayName="制作人"
        avatarId="preset-3"
        avatarUrl={null}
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

    const drawer = screen.getByTestId("mobile-nav-drawer");
    expect(within(drawer).getByText("我的项目 (0)")).toBeInTheDocument();
    expect(within(drawer).queryByText(/暂无游戏项目/)).toBeNull();
    expect(within(drawer).queryByText(/我的游戏/)).toBeNull();

    const trigger = within(drawer).getByTestId("mobile-drawer-account-trigger");
    expect(trigger.querySelector('[data-studio-icon="chevrons-up-down"]')).toBeNull();
    expect(within(trigger).getByTestId("mobile-drawer-user-avatar")).toHaveAttribute(
      "data-avatar-preset",
      "studio-a-engineer-3-penguin-laptop",
    );
  });
});
