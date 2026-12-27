import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UpdateDistributionSettingsCard } from "../src/components/UpdateDistributionSettingsCard";

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Update & restart silky UX (rebuild vs restart + drain mode) (TDD)", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete (window as unknown as Record<string, unknown>).__GS_WEB_BUILD_ID__;
    vi.restoreAllMocks();
  });

  it("1. shows one-click self-rebuild-and-restart in repo_dev when serverSourceAhead=true", async () => {
    (window as unknown as Record<string, unknown>).__GS_WEB_BUILD_ID__ = "b1";
    const rebuildCalls: unknown[] = [];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/updates/status")) {
        return jsonRes({
          serverVersion: "0.4.18",
          channel: "stable",
          githubRepo: "owner/repo",
          activeRelease: null,
          availableReleases: [],
        });
      }
      if (url.includes("/healthz")) {
        return jsonRes({
          status: "ok",
          serverVersion: "0.4.18",
          uptimeSec: 120,
          runnersOnline: 0,
          serverStartedAt: 1000,
          loadedWebBuildId: "b1",
          webBuildId: "b1",
          buildMismatch: false,
          serverCodeStale: true,
          serverSourceAhead: true,
          serverDistStale: false,
          webSourceAhead: false,
          webDistChanged: false,
          serverRuntimeMode: "repo_dev",
          pendingMigrationsCount: 0,
          continuity: {
            activeTasksCount: 0,
            runningWorkersCount: 0,
            queuedTicketsCount: 0,
            mergingTicketsCount: 0,
            willAutoResume: true,
          },
        });
      }
      if (url.includes("/api/updates/self-rebuild-and-restart")) {
        rebuildCalls.push(init?.body ? JSON.parse(String(init.body)) : {});
        return jsonRes({
          ok: true,
          phase: "restarting",
          mode: "self_respawn",
          serverStartedAt: 1000,
          serverVersion: "0.4.18",
          durationMs: 200,
          message: "本地构建通过，服务端正在平滑重启",
        });
      }
      return jsonRes({});
    }) as unknown as typeof fetch;

    const notices: string[] = [];
    const user = userEvent.setup();
    render(
      <UpdateDistributionSettingsCard
        canManage={true}
        onNotice={(msg) => notices.push(msg)}
      />,
    );

    const card = await screen.findByTestId("update-settings-card");
    const banner = await within(card).findByTestId("update-server-stale-banner");
    expect(banner).toHaveTextContent("未构建");

    const rebuildBtns = within(card).getAllByTestId("self-rebuild-restart-button");
    expect(rebuildBtns).toHaveLength(1);
    expect(within(card).queryByTestId("update-restart-server-highlight-button")).toBeNull();
    expect(within(card).getByTestId("update-restart-more-button")).toBeInTheDocument();
    await user.click(rebuildBtns[0]!);

    await waitFor(() => {
      expect(rebuildCalls).toHaveLength(1);
    });
    expect(notices.some((n) => n.includes("构建"))).toBe(true);
  });

  it("2. offers drain-mode restart when active workers are running and sends mode='drain'", async () => {
    (window as unknown as Record<string, unknown>).__GS_WEB_BUILD_ID__ = "b1";
    const restartPayloads: Array<Record<string, unknown>> = [];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/updates/status")) {
        return jsonRes({
          serverVersion: "0.4.18",
          channel: "stable",
          githubRepo: "owner/repo",
          activeRelease: null,
          availableReleases: [],
        });
      }
      if (url.includes("/healthz")) {
        return jsonRes({
          status: "ok",
          serverVersion: "0.4.18",
          uptimeSec: 120,
          runnersOnline: 0,
          serverStartedAt: 1000,
          loadedWebBuildId: "b1",
          webBuildId: "b1",
          buildMismatch: false,
          serverCodeStale: true,
          serverSourceAhead: false,
          serverDistStale: true,
          webSourceAhead: false,
          webDistChanged: false,
          serverRuntimeMode: "repo_dev",
          pendingMigrationsCount: 0,
          continuity: {
            activeTasksCount: 2,
            runningWorkersCount: 1,
            queuedTicketsCount: 1,
            mergingTicketsCount: 0,
            willAutoResume: true,
          },
        });
      }
      if (url.includes("/api/updates/restart-server")) {
        restartPayloads.push(
          init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {},
        );
        return jsonRes({
          ok: true,
          mode: "self_respawn",
          restartStrategy: "drain",
          drained: true,
          scheduledAt: Date.now(),
          serverStartedAt: 1000,
          serverVersion: "0.4.18",
          message: "已完成当前任务排空，服务端正在平滑重启",
        });
      }
      return jsonRes({});
    }) as unknown as typeof fetch;

    const user = userEvent.setup();
    render(<UpdateDistributionSettingsCard canManage={true} />);

    const card = await screen.findByTestId("update-settings-card");
    const moreBtn = await within(card).findByTestId("update-restart-more-button");
    await user.click(moreBtn);
    const overflowMenu = await screen.findByTestId("update-restart-more-menu");
    const drainBtn = within(overflowMenu).getByTestId("update-drain-restart-server-button");
    await user.click(drainBtn);

    await waitFor(() => {
      expect(restartPayloads).toHaveLength(1);
    });
    expect(restartPayloads[0]?.mode).toBe("drain");
  });
});
