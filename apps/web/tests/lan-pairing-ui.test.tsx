import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  LanDiscoveryStatusResponse,
  Project,
  User,
} from "@gamestudio/protocol";
import { App } from "../src/App";

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  readyState = 1;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;

  constructor(public readonly url: string) {
    MockWebSocket.instances.push(this);
    queueMicrotask(() => {
      this.onopen?.(new Event("open"));
    });
  }

  send(): void {}
  close(code = 1000, reason = ""): void {
    this.readyState = 3;
    this.onclose?.({ code, reason } as CloseEvent);
  }
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeAdminUser(): User {
  const now = 1_765_200_000_000;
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
    createdAt: now,
  };
}

function makeProject(): Project {
  const now = 1_765_200_000_000;
  return {
    id: "proj-1",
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
}

function createCommonAuthedMock(
  user: User,
  project: Project,
  lanStatus: LanDiscoveryStatusResponse,
  extraHandler?: (url: string, init?: RequestInit) => Response | null,
) {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;

    const extra = extraHandler?.(url, init);
    if (extra) {
      return extra;
    }

    if (url.endsWith("/api/auth/me")) {
      return jsonResponse({ user, producerMemberId: "mem-1" });
    }
    if (url.endsWith("/api/lan/status")) {
      return jsonResponse(lanStatus);
    }
    if (url.endsWith("/api/projects")) {
      return jsonResponse({ projects: [project] });
    }
    if (url.endsWith("/api/inbox")) {
      return jsonResponse({ blockers: [], gates: [] });
    }
    if (url.endsWith("/api/chats")) {
      return jsonResponse({ chats: [] });
    }
    if (url.endsWith("/api/runners")) {
      return jsonResponse({ runners: [] });
    }
    if (url.endsWith("/api/locks")) {
      return jsonResponse({ locks: [], waitQueue: [] });
    }
    if (url.endsWith("/api/runner-tokens")) {
      return jsonResponse({ tokens: [] });
    }
    if (url.endsWith("/api/skills")) {
      return jsonResponse({ skills: [] });
    }
    if (url.endsWith("/api/roles")) {
      return jsonResponse({ roles: [] });
    }
    if (url.endsWith("/api/members")) {
      return jsonResponse({ members: [] });
    }
    if (url.endsWith("/api/users")) {
      return jsonResponse({ users: [user] });
    }
    if (url.endsWith("/api/workflows/templates")) {
      return jsonResponse({ templates: [] });
    }
    if (url.endsWith("/api/workflows/runs")) {
      return jsonResponse({ runs: [] });
    }
    if (url.endsWith("/api/discussions")) {
      return jsonResponse({ discussions: [] });
    }
    if (url.endsWith("/api/runtime/status")) {
      return jsonResponse({
        orcaInstalled: true,
        orcaVersion: "1.0.0",
        running: true,
        providers: [],
        settings: {},
      });
    }
    if (url.endsWith("/api/dispatch/overview")) {
      return jsonResponse({
        pendingDecisions: [],
        projects: [],
        recentJobs: [],
      });
    }
    if (url.endsWith("/api/dispatch/settings")) {
      return jsonResponse({ settings: {} });
    }
    if (url.endsWith("/api/dispatch/providers")) {
      return jsonResponse({ providers: [] });
    }
    if (url.endsWith("/api/subscription-usage")) {
      return jsonResponse({
        overallBand: "plenty",
        overallLabel: "充裕",
        providers: [],
        updatedAt: Date.now(),
      });
    }
    if (url.endsWith("/api/relay/config")) {
      return jsonResponse({
        config: {
          enabled: false,
          relayUrl: "",
          nodeId: "mac-studio-01",
          nodeName: "Producer Mac",
          hasRelaySecret: false,
          allowInsecureLan: false,
          endpointUrl: null,
          updatedAt: Date.now(),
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
    if (url.endsWith("/api/client/connect-info")) {
      return jsonResponse({
        port: 3900,
        localUrl: "http://127.0.0.1:3900",
        lanUrls: ["http://192.168.1.25:3900"],
        recommendedMobileUrl: "http://192.168.1.25:3900",
      });
    }
    if (url.includes("/dag")) {
      return jsonResponse({ tasks: [], dependencies: [] });
    }
    if (url.includes("/knowledge")) {
      return jsonResponse({ items: [], tree: [], totalCount: 0 });
    }
    if (url.includes("/dispatch/projects/")) {
      return jsonResponse({
        project,
        thread: { id: "thr-1", status: "idle", updatedAt: Date.now() },
        messages: [],
        hasMore: false,
        jobs: [],
        decisions: [],
      });
    }
    return jsonResponse({});
  };
}

describe("LAN Auto-Discovery Mobile Pairing UI & Desktop Approval / Revocation UI", () => {
  beforeEach(() => {
    MockWebSocket.instances = [];
    window.localStorage.clear();
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
    vi.stubGlobal("WebSocket", MockWebSocket);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.localStorage.clear();
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  });

  it("auto-discovers LAN server on mobile LoginView, displays 6-digit code, and logs in automatically after desktop approval", async () => {
    const user = makeAdminUser();
    const project = makeProject();
    let pollCalls = 0;

    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => "android",
      Plugins: {
        LanDiscovery: {
          getDeviceInfo: vi.fn().mockResolvedValue({
            platform: "android",
            model: "Pixel 8",
            deviceName: "Pixel 8 (Android 15)",
            osVersion: "15",
            appVersion: "0.1.0",
          }),
          scan: vi.fn().mockResolvedValue({
            servers: [
              {
                proto: "gamestudio-lan-v1",
                instanceId: "mac-studio-01",
                serverName: "Producer Mac",
                httpPort: 3900,
                lanUrls: ["http://192.168.1.25:3900"],
                version: "0.1.0",
                pairingRequired: true,
              },
            ],
            diagnostics: {
              wifiConnected: true,
              udpSentCount: 2,
              mdnsFoundCount: 0,
              interfacesCount: 1,
              errors: [],
            },
          }),
        },
      },
    };

    const lanStatus: LanDiscoveryStatusResponse = {
      enabled: true,
      udpPort: 39010,
      mdnsActive: true,
      mdnsServiceType: "_gamestudio._tcp",
      instanceId: "mac-studio-01",
      serverName: "Producer Mac",
      httpPort: 3900,
      lanUrls: ["http://192.168.1.25:3900"],
      pendingRequests: [],
      pairedDevices: [],
    };
    const authedMock = createCommonAuthedMock(user, project, lanStatus);

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;

      if (url.endsWith("/api/auth/me") && !init?.headers) {
        return jsonResponse({ error: "UNAUTHORIZED" }, 401);
      }
      if (
        url.endsWith("/api/auth/me") &&
        !(
          init?.headers instanceof Headers
            ? init.headers.get("Authorization")
            : (init?.headers as Record<string, string> | undefined)?.Authorization
        )
      ) {
        return jsonResponse({ error: "UNAUTHORIZED" }, 401);
      }
      if (url === "http://192.168.1.25:3900/api/lan/discover") {
        return jsonResponse({
          proto: "gamestudio-lan-v1",
          instanceId: "mac-studio-01",
          serverName: "Producer Mac",
          httpPort: 3900,
          lanUrls: ["http://192.168.1.25:3900"],
          version: "0.1.0",
          pairingRequired: true,
        });
      }
      if (url === "http://192.168.1.25:3900/api/lan/pair/request") {
        return jsonResponse(
          {
            request: {
              id: "req-1",
              deviceId: "dev-1",
              deviceName: "Pixel 8 (Android 15)",
              devicePlatform: "android",
              deviceModel: "Pixel 8",
              appVersion: "0.1.0",
              clientIp: "192.168.1.40",
              verificationCode: "482-915",
              status: "pending",
              expiresAt: Date.now() + 120_000,
              decidedAt: null,
              createdAt: Date.now(),
            },
            pollSecret: "gsps_poll_secret_123456",
          },
          201,
        );
      }
      if (url === "http://192.168.1.25:3900/api/lan/pair/requests/req-1/status") {
        pollCalls += 1;
        if (pollCalls === 1) {
          return jsonResponse({
            status: "pending",
            expiresAt: Date.now() + 120_000,
          });
        }
        return jsonResponse({
          status: "approved",
          expiresAt: Date.now() + 120_000,
          sessionToken: "sess_lan_approved_token_xyz",
          deviceRecordId: "pdev-1",
          user,
          producerMemberId: "mem-1",
        });
      }
      return authedMock(input, init);
    });

    render(<App />);

    // Automatically displays discovered LAN server & 6-digit code with ZERO manual typing
    expect(await screen.findByTestId("lan-pairing-code-display")).toHaveTextContent(
      "482-915",
    );

    // After poll receives approval, enters authenticated AppShell automatically
    await waitFor(
      () => {
        expect(screen.getByTestId("account-menu-trigger")).toBeInTheDocument();
      },
      { timeout: 4000 },
    );
  });

  it("shows desktop approval card for pending LAN pairing and allows revoking remembered device in Settings -> 多端与远程", async () => {
    const user = makeAdminUser();
    const project = makeProject();
    const now = Date.now();
    let approved = false;
    let revoked = false;

    const getLanStatus = (): LanDiscoveryStatusResponse => ({
      enabled: true,
      udpPort: 39010,
      mdnsActive: true,
      mdnsServiceType: "_gamestudio._tcp",
      instanceId: "mac-studio-01",
      serverName: "Producer Mac",
      httpPort: 3900,
      lanUrls: ["http://192.168.1.25:3900"],
      pendingRequests: approved
        ? []
        : [
            {
              id: "req-99",
              deviceId: "dev-pixel-99",
              deviceName: "Xiaomi 14 (Android 15)",
              devicePlatform: "android",
              deviceModel: "Xiaomi 14",
              appVersion: "0.1.0",
              clientIp: "192.168.1.55",
              verificationCode: "731-204",
              status: "pending",
              expiresAt: now + 120_000,
              decidedAt: null,
              createdAt: now,
            },
          ],
      pairedDevices:
        approved && !revoked
          ? [
              {
                id: "pdev-99",
                deviceId: "dev-pixel-99",
                deviceName: "Xiaomi 14 (Android 15)",
                devicePlatform: "android",
                deviceModel: "Xiaomi 14",
                appVersion: "0.1.0",
                userId: user.id,
                lastIp: "192.168.1.55",
                lastSeenAt: now,
                approvedAt: now,
                revokedAt: null,
                createdAt: now,
              },
            ]
          : [],
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;

      if (url.endsWith("/api/lan/status")) {
        return jsonResponse(getLanStatus());
      }
      if (url.endsWith("/api/lan/pair/requests/req-99/approve")) {
        approved = true;
        return jsonResponse({
          request: { id: "req-99", status: "approved" },
          device: getLanStatus().pairedDevices[0],
        });
      }
      if (url.endsWith("/api/lan/devices/pdev-99") && init?.method === "DELETE") {
        revoked = true;
        return jsonResponse({ ok: true, disconnectedSockets: 1 });
      }
      return createCommonAuthedMock(user, project, getLanStatus())(input, init);
    });

    const ue = userEvent.setup();
    render(<App />);

    // Desktop floating pairing approval card appears with 6-digit code
    const approvalCard = await screen.findByTestId("lan-pairing-approval-toast");
    expect(approvalCard).toHaveTextContent("Xiaomi 14");
    expect(approvalCard).toHaveTextContent("731-204");

    await ue.click(screen.getByTestId("lan-pairing-approve-req-99"));

    await waitFor(() => {
      expect(screen.queryByTestId("lan-pairing-approval-toast")).not.toBeInTheDocument();
    });

    // Open Settings -> 多端与远程 and revoke the remembered device
    await ue.click(screen.getByTestId("account-menu-trigger"));
    await ue.click(screen.getByTestId("nav-settings"));
    await ue.click(await screen.findByTestId("settings-nav-network"));

    const revokeBtn = await screen.findByTestId("revoke-paired-device-pdev-99");
    await ue.click(revokeBtn);

    await waitFor(() => {
      expect(
        screen.queryByTestId("revoke-paired-device-pdev-99"),
      ).not.toBeInTheDocument();
    });
  });
});
