import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, RelayPublicConfig, User } from "@gamestudio/protocol";
import { App } from "../src/App";
import {
  clearRelayConnectionConfig,
  getRelayAccessToken,
  getRelayConnectionMeta,
  resolveApiUrl,
  resolveMediaUrl,
  resolveWsUrl,
  setAppSessionToken,
  setRelayConnectionConfig,
  setServerBaseUrl,
} from "../src/lib/runtime";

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
  close(): void {
    this.readyState = 3;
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

describe("Relay client runtime URL resolution", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    window.localStorage.clear();
  });

  it("preserves /r/<nodeId> path prefix across API, WS, and /knowledge/raw media URLs with sessionToken + relayToken", () => {
    setRelayConnectionConfig({
      relayUrl: "https://relay.example.com/",
      nodeId: "mac-mini-home",
      relayToken: "gsrt_secret_token_123456",
      nodeName: "Mac mini",
    });
    setAppSessionToken("sess_abc_999");

    expect(getRelayAccessToken()).toBe("gsrt_secret_token_123456");
    expect(getRelayConnectionMeta()).toEqual({
      relayUrl: "https://relay.example.com",
      nodeId: "mac-mini-home",
      nodeName: "Mac mini",
      allowInsecureLan: false,
    });

    expect(resolveApiUrl("/api/auth/me")).toBe(
      "https://relay.example.com/r/mac-mini-home/api/auth/me",
    );

    const mediaUrl = resolveMediaUrl(
      "/api/projects/p1/knowledge/raw?path=docs%2Fhero.png",
    );
    expect(mediaUrl).toBe(
      "https://relay.example.com/r/mac-mini-home/api/projects/p1/knowledge/raw?path=docs%2Fhero.png&sessionToken=sess_abc_999&relayToken=gsrt_secret_token_123456",
    );

    const wsUrl = resolveWsUrl();
    expect(wsUrl).toBe(
      "wss://relay.example.com/r/mac-mini-home/ws/client?token=sess_abc_999&relayToken=gsrt_secret_token_123456",
    );

    clearRelayConnectionConfig();
    expect(getRelayAccessToken()).toBe("");
    expect(getRelayConnectionMeta()).toBeNull();
    setServerBaseUrl("http://192.168.1.8:3900");
    expect(resolveWsUrl()).toBe(
      "ws://192.168.1.8:3900/ws/client?token=sess_abc_999",
    );
  });
});

describe("LoginView mobile relay pairing & StudioSettingsView network relay config", () => {
  beforeEach(() => {
    MockWebSocket.instances = [];
    window.localStorage.clear();
    vi.stubGlobal("WebSocket", MockWebSocket);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("allows redeeming a relay pairing code and logging in via relay in LoginView", async () => {
    const user = makeAdminUser();
    let loggedIn = false;
    let capturedRelayHeader = "";
    let capturedLoginUrl = "";

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const rawUrl = typeof input === "string" ? input : input.toString();
      if (rawUrl === "https://relay.example.com/relay/pair/redeem") {
        return jsonResponse({
          nodeId: "mac-home",
          nodeName: "工作室 Mac",
          relayToken: "gsrt_redeemed_token_12345",
          endpointUrl: "https://relay.example.com/r/mac-home",
        });
      }
      if (rawUrl.endsWith("/api/auth/login")) {
        capturedLoginUrl = rawUrl;
        const headers = new Headers(init?.headers);
        capturedRelayHeader = headers.get("x-relay-token") ?? "";
        loggedIn = true;
        return jsonResponse({
          user,
          producerMemberId: "m-1",
          sessionToken: "sess_mobile_001",
        });
      }
      if (rawUrl.endsWith("/api/auth/me")) {
        return loggedIn
          ? jsonResponse({ user, producerMemberId: "m-1" })
          : jsonResponse({ error: "UNAUTHORIZED" }, 401);
      }
      if (rawUrl.endsWith("/api/projects")) {
        return jsonResponse({ projects: [makeProject()] });
      }
      if (rawUrl.endsWith("/api/dispatch/overview")) {
        return jsonResponse({
          projects: [],
          pendingDecisions: [],
          pendingEvolutionCount: 0,
          pendingEvolutions: [],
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
        providers: [],
      });
    });

    const u = userEvent.setup();
    render(<App />);

    // Open server connection section and switch to relay mode
    await u.click(await screen.findByTestId("toggle-server-url-button"));
    await u.click(screen.getByTestId("login-mode-relay"));

    // Reject insecure external http:// relay URL when redeeming
    await u.type(
      screen.getByTestId("login-relay-url-input"),
      "http://relay.example.com",
    );
    await u.type(screen.getByTestId("login-relay-pairing-code-input"), "ABCD-1234");
    await u.click(screen.getByTestId("login-relay-redeem-button"));
    expect(await screen.findByRole("alert")).toHaveTextContent(/HTTPS|WSS/i);

    // Fix to https:// and redeem pairing code
    await u.clear(screen.getByTestId("login-relay-url-input"));
    await u.type(
      screen.getByTestId("login-relay-url-input"),
      "https://relay.example.com",
    );
    await u.click(screen.getByTestId("login-relay-redeem-button"));

    await waitFor(() => {
      expect(screen.getByTestId("login-relay-node-input")).toHaveValue("mac-home");
    });
    expect(screen.getByTestId("login-relay-token-input")).toHaveValue(
      "gsrt_redeemed_token_12345",
    );

    // Login with password -> sends POST to relay endpoint with X-Relay-Token header
    await u.type(screen.getByLabelText("登录口令"), "gamestudio");
    await u.click(screen.getByRole("button", { name: "进入创作台" }));

    await waitFor(() => {
      expect(capturedLoginUrl).toBe(
        "https://relay.example.com/r/mac-home/api/auth/login",
      );
    });
    expect(capturedRelayHeader).toBe("gsrt_redeemed_token_12345");
  });

  it("renders relay server configuration in StudioSettingsView '多端与远程' and saves + generates pairing code", async () => {
    const user = makeAdminUser();
    const project = makeProject();
    let relayConfig: RelayPublicConfig = {
      enabled: false,
      relayUrl: "",
      nodeId: "studio-mac-01",
      nodeName: "Mac mini",
      hasRelaySecret: false,
      allowInsecureLan: false,
      endpointUrl: null,
      clientAccessToken: "gsrt_initial_token_12345",
      updatedAt: 1_765_200_000_000,
      status: {
        state: "disabled",
        connectedAt: null,
        lastError: null,
        reconnectAttempts: 0,
        latencyMs: null,
        activeHttpRequests: 0,
        activeWsConnections: 0,
      },
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const rawUrl = typeof input === "string" ? input : input.toString();
      const url = new URL(rawUrl, "http://localhost");
      if (url.pathname === "/api/auth/me") {
        return jsonResponse({ user, producerMemberId: "m-1" });
      }
      if (url.pathname === "/api/projects") {
        return jsonResponse({ projects: [project] });
      }
      if (url.pathname === "/api/client/connect-info") {
        return jsonResponse({
          port: 3900,
          localUrl: "http://127.0.0.1:3900",
          lanUrls: ["http://192.168.1.8:3900"],
          recommendedMobileUrl: "http://192.168.1.8:3900",
          relay: {
            enabled: relayConfig.enabled,
            state: relayConfig.status.state,
            nodeId: relayConfig.nodeId,
            nodeName: relayConfig.nodeName,
            endpointUrl: relayConfig.endpointUrl,
          },
        });
      }
      if (url.pathname === "/api/relay/config" && (!init?.method || init.method === "GET")) {
        return jsonResponse({ config: relayConfig });
      }
      if (url.pathname === "/api/relay/config" && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>;
        relayConfig = {
          ...relayConfig,
          enabled: Boolean(body.enabled),
          relayUrl: String(body.relayUrl ?? relayConfig.relayUrl),
          nodeId: String(body.nodeId ?? relayConfig.nodeId),
          hasRelaySecret: Boolean(body.relaySecret || relayConfig.hasRelaySecret),
          endpointUrl: body.relayUrl
            ? `${String(body.relayUrl).replace(/\/+$/, "")}/r/${String(body.nodeId ?? relayConfig.nodeId)}`
            : null,
          status: {
            ...relayConfig.status,
            state: body.enabled ? "connected" : "disabled",
            connectedAt: body.enabled ? Date.now() : null,
          },
        };
        return jsonResponse({ config: relayConfig });
      }
      if (url.pathname === "/api/relay/pairing-code" && init?.method === "POST") {
        return jsonResponse(
          {
            code: "WXYZ-7788",
            expiresAt: Date.now() + 300_000,
            relayUrl: relayConfig.relayUrl,
            nodeId: relayConfig.nodeId,
            endpointUrl: relayConfig.endpointUrl,
            pairingString: `gsrelay://pair?relayUrl=${encodeURIComponent(relayConfig.relayUrl)}&nodeId=${relayConfig.nodeId}&token=${relayConfig.clientAccessToken}`,
          },
          201,
        );
      }
      if (url.pathname === "/api/dispatch/overview") {
        return jsonResponse({
          projects: [],
          pendingDecisions: [],
          pendingEvolutionCount: 0,
          pendingEvolutions: [],
        });
      }
      if (url.pathname === `/api/projects/${project.id}/dispatch`) {
        return jsonResponse({
          thread: {
            projectId: project.id,
            orcaEnvironment: "local",
            orcaRepoId: null,
            orcaRepoPath: null,
            orcaRunId: null,
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            status: "idle",
            activeGoal: "",
            latestDigest: "",
            lastError: null,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          },
          messages: [],
          jobs: [],
          skills: [],
        });
      }
      if (url.pathname === "/api/runtime/status") {
        return jsonResponse({
          status: {
            available: true,
            appRunning: true,
            reachable: true,
            driverName: "acp",
            runtimeId: "self-hosted-acp",
            appVersion: "2.1.0",
            hosts: [],
            agents: [],
            providers: [],
            error: null,
          },
        });
      }
      if (url.pathname === "/api/studio/settings") {
        return jsonResponse({
          settings: {
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            workerAgent: "antigravity",
            workerModel: "",
            trustLevel: "key_decisions",
            maxAutoHealRounds: 2,
            updatedAt: Date.now(),
          },
        });
      }
      return jsonResponse({
        items: [],
        ledgers: [],
        tasks: [],
        dependencies: [],
        tickets: [],
        mergeQueue: [],
        providers: [],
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
      });
    });

    const u = userEvent.setup();
    render(<App />);

    // Open Settings via Codex account menu
    await u.click(await screen.findByTestId("account-menu-trigger"));
    await u.click(await screen.findByTestId("nav-settings"));
    await u.click(await screen.findByTestId("settings-nav-network"));

    // Relay config card exists in "多端与远程"
    expect(await screen.findByTestId("relay-settings-card")).toBeInTheDocument();

    await u.click(screen.getByTestId("relay-enabled-toggle"));
    await u.type(
      screen.getByTestId("relay-url-input"),
      "https://relay.example.com",
    );
    await u.type(
      screen.getByTestId("relay-secret-input"),
      "super-secret-relay-key",
    );
    await u.click(screen.getByTestId("relay-save-button"));

    await waitFor(() => {
      expect(screen.getByTestId("relay-status-badge")).toHaveTextContent("已连接");
    });

    // Generate pairing code
    await u.click(screen.getByTestId("relay-generate-pairing-button"));
    expect(await screen.findByTestId("relay-pairing-code-value")).toHaveTextContent(
      "WXYZ-7788",
    );
  });
});
