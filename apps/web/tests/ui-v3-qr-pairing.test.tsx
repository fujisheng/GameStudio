import fs from "node:fs";
import path from "node:path";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import QRCode from "qrcode";
import type { Project, RelayPublicConfig, User } from "@gamestudio/protocol";
import { encodeRelayPairingString } from "@gamestudio/protocol";
import { App } from "../src/App";
import { LoginView } from "../src/components/LoginView";
import { PairingQrCodeCard } from "../src/components/v3/pairing/PairingQrCodeCard";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import {
  buildQrSvgModel,
  decodeQrFromImageData,
  validateDecodedPairingText,
} from "../src/lib/v3/qr-pairing";
import * as qrPairing from "../src/lib/v3/qr-pairing";
import * as lanDiscovery from "../src/lib/lan-discovery";

const REPO_ROOT = path.resolve(__dirname, "../../..");
const VALID_PAIRING_STRING = encodeRelayPairingString({
  relayUrl: "https://relay.example.com",
  nodeId: "mac-studio-home",
  relayToken: "gsrt_secret_token_123456",
  nodeName: "MacStudio",
});

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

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
