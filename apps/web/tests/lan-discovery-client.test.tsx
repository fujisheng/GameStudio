import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearSavedLanProfile,
  discoverLanServers,
  getActiveConnectionChannel,
  getOrCreateMobileDeviceId,
  getSavedLanProfile,
  getSavedRelayBackup,
  resolvePreferredConnection,
  saveLanProfile,
  saveRelayBackup,
} from "../src/lib/lan-discovery";
import {
  getRelayAccessToken,
  getServerBaseUrl,
  setRelayConnectionConfig,
} from "../src/lib/runtime";

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Mobile LAN Auto-Discovery & LAN-First / Relay-Fallback Channel Manager", () => {
  beforeEach(() => {
    window.localStorage.clear();
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  });

  it("generates and persists a stable mobile deviceId", () => {
    const first = getOrCreateMobileDeviceId();
    const second = getOrCreateMobileDeviceId();
    expect(first).toBe(second);
    expect(first.length).toBeGreaterThanOrEqual(8);
  });

  it("discovers LAN servers via native Capacitor LanDiscovery plugin, probes /api/lan/discover, and filters unsafe URLs", async () => {
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => "android",
      Plugins: {
        LanDiscovery: {
          scan: vi.fn().mockResolvedValue({
            servers: [
              {
                proto: "gamestudio-lan-v1",
                instanceId: "mac-studio-01",
                serverName: "Producer Mac",
                httpPort: 3900,
                lanUrls: [
                  "http://8.8.8.8:3900", // unsafe public IP -> must be ignored
                  "http://192.168.1.18:3900",
                ],
                version: "0.1.0",
                pairingRequired: true,
              },
            ],
            diagnostics: {
              wifiConnected: true,
              udpSentCount: 2,
              mdnsFoundCount: 1,
              interfacesCount: 1,
              errors: [],
            },
          }),
        },
      },
    };

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url === "http://192.168.1.18:3900/api/lan/discover") {
        return jsonResponse({
          proto: "gamestudio-lan-v1",
          instanceId: "mac-studio-01",
          serverName: "Producer Mac",
          httpPort: 3900,
          lanUrls: ["http://192.168.1.18:3900"],
          version: "0.1.0",
          pairingRequired: true,
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const result = await discoverLanServers({ timeoutMs: 500 });
    expect(result.servers).toHaveLength(1);
    expect(result.servers[0]!.reachableUrl).toBe("http://192.168.1.18:3900");
    expect(result.servers[0]!.instanceId).toBe("mac-studio-01");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("prefers LAN Direct when reachable while preserving saved Relay config for later failover", async () => {
    saveLanProfile({
      instanceId: "mac-studio-01",
      serverName: "Producer Mac",
      url: "http://192.168.1.18:3900",
      lanUrls: ["http://192.168.1.18:3900"],
      deviceRecordId: "dev-rec-1",
    });
    saveRelayBackup({
      relayUrl: "https://relay.example.com",
      nodeId: "mac-studio-01",
      relayToken: "gsrt_saved_relay_token_9999",
      nodeName: "Producer Mac",
      allowInsecureLan: false,
    });
    // Simulate previously being on Relay outside LAN
    setRelayConnectionConfig({
      relayUrl: "https://relay.example.com",
      nodeId: "mac-studio-01",
      relayToken: "gsrt_saved_relay_token_9999",
      nodeName: "Producer Mac",
      allowInsecureLan: false,
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url === "http://192.168.1.18:3900/api/lan/discover") {
        return jsonResponse({
          proto: "gamestudio-lan-v1",
          instanceId: "mac-studio-01",
          serverName: "Producer Mac",
          httpPort: 3900,
          lanUrls: ["http://192.168.1.18:3900"],
          version: "0.1.0",
          pairingRequired: true,
        });
      }
      return new Response("Not found", { status: 404 });
    });

    const resolution = await resolvePreferredConnection({ timeoutMs: 400 });
    expect(resolution.channel).toBe("lan_direct");
    expect(getActiveConnectionChannel()).toBe("lan_direct");
    expect(getServerBaseUrl()).toBe("http://192.168.1.18:3900");
    // Direct LAN mode must NOT append relayToken to LAN requests
    expect(getRelayAccessToken()).toBe("");
    // Saved Relay backup MUST remain intact for future outside-LAN failover
    expect(getSavedRelayBackup()?.relayToken).toBe("gsrt_saved_relay_token_9999");
  });

  it("automatically falls back to Relay when LAN is unreachable", async () => {
    saveLanProfile({
      instanceId: "mac-studio-01",
      serverName: "Producer Mac",
      url: "http://192.168.1.18:3900",
      lanUrls: ["http://192.168.1.18:3900"],
      deviceRecordId: "dev-rec-1",
    });
    saveRelayBackup({
      relayUrl: "https://relay.example.com",
      nodeId: "mac-studio-01",
      relayToken: "gsrt_saved_relay_token_9999",
      nodeName: "Producer Mac",
      allowInsecureLan: false,
    });

    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Network unreachable"));

    const resolution = await resolvePreferredConnection({ timeoutMs: 300 });
    expect(resolution.channel).toBe("relay");
    expect(getActiveConnectionChannel()).toBe("relay");
    expect(getServerBaseUrl()).toBe("https://relay.example.com/r/mac-studio-01");
    expect(getRelayAccessToken()).toBe("gsrt_saved_relay_token_9999");
    expect(getSavedLanProfile()?.instanceId).toBe("mac-studio-01");

    clearSavedLanProfile();
    expect(getSavedLanProfile()).toBeNull();
  });
});
