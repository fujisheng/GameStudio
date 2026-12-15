import { describe, expect, it } from "vitest";
import {
  CreateLanPairingRequestSchema,
  LAN_DISCOVERY_MDNS_TYPE,
  LAN_DISCOVERY_PROTOCOL,
  LAN_DISCOVERY_UDP_PORT,
  LanDiscoveryBeaconSchema,
  LanDiscoveryProbePacketSchema,
  LanPairingRequestPublicSchema,
  LanServerInfoSchema,
  PairedDeviceSchema,
  PollLanPairingStatusInputSchema,
  ServerToWebEventSchema,
  isSafeLanDiscoveryUrl,
} from "../src/index.js";

describe("@gamestudio/protocol LAN discovery & pairing schemas", () => {
  it("exports discovery protocol constants", () => {
    expect(LAN_DISCOVERY_PROTOCOL).toBe("gamestudio-lan-v1");
    expect(LAN_DISCOVERY_UDP_PORT).toBe(39010);
    expect(LAN_DISCOVERY_MDNS_TYPE).toBe("_gamestudio._tcp");
  });

  it("validates UDP discovery probe packets and rejects invalid frames", () => {
    const valid = LanDiscoveryProbePacketSchema.parse({
      proto: "gamestudio-lan-v1",
      kind: "probe",
      nonce: "abc12345",
    });
    expect(valid.nonce).toBe("abc12345");

    expect(() =>
      LanDiscoveryProbePacketSchema.parse({
        proto: "unknown",
        kind: "probe",
        nonce: "abc12345",
      }),
    ).toThrow();
  });

  it("strictly validates minimal discovery beacons and rejects sensitive extra fields", () => {
    const beacon = LanDiscoveryBeaconSchema.parse({
      proto: "gamestudio-lan-v1",
      kind: "announce",
      instanceId: "mac-mini-a1b2c3",
      serverName: "GameStudio Mac mini",
      httpPort: 3900,
      lanUrls: ["http://192.168.1.8:3900"],
      version: "0.1.0",
      pairingRequired: true,
    });
    expect(beacon.instanceId).toBe("mac-mini-a1b2c3");
    expect(beacon.pairingRequired).toBe(true);

    // Must reject any attempt to embed secrets into discovery broadcasts
    expect(() =>
      LanDiscoveryBeaconSchema.parse({
        proto: "gamestudio-lan-v1",
        kind: "announce",
        instanceId: "mac-mini-a1b2c3",
        serverName: "GameStudio Mac mini",
        httpPort: 3900,
        lanUrls: ["http://192.168.1.8:3900"],
        version: "0.1.0",
        pairingRequired: true,
        sessionToken: "leaked-secret",
      }),
    ).toThrow();
  });

  it("validates HTTP /api/lan/discover server info and pairing request/poll schemas", () => {
    const info = LanServerInfoSchema.parse({
      proto: "gamestudio-lan-v1",
      instanceId: "studio-123456",
      serverName: "Producer MacBook",
      httpPort: 3900,
      lanUrls: ["http://192.168.31.10:3900"],
      version: "0.1.0",
      pairingRequired: true,
    });
    expect(info.httpPort).toBe(3900);

    const createReq = CreateLanPairingRequestSchema.parse({
      deviceId: "dev-pixel-8-001",
      deviceName: "Pixel 8",
      devicePlatform: "android",
      deviceModel: "Google Pixel 8",
      appVersion: "0.1.0",
    });
    expect(createReq.devicePlatform).toBe("android");

    expect(() =>
      CreateLanPairingRequestSchema.parse({
        deviceId: "",
        deviceName: "Pixel 8",
        devicePlatform: "android",
      }),
    ).toThrow();

    const poll = PollLanPairingStatusInputSchema.parse({
      pollSecret: "gsps_1234567890abcdef",
    });
    expect(poll.pollSecret).toBe("gsps_1234567890abcdef");
  });

  it("validates public pairing request, paired device, and WS events", () => {
    const now = Date.now();
    const reqPub = LanPairingRequestPublicSchema.parse({
      id: "pair-1",
      deviceId: "dev-1",
      deviceName: "Xiaomi 14",
      devicePlatform: "android",
      deviceModel: "Xiaomi 23127PN0CC",
      appVersion: "0.1.0",
      clientIp: "192.168.1.42",
      verificationCode: "482-915",
      status: "pending",
      expiresAt: now + 120_000,
      decidedAt: null,
      createdAt: now,
    });
    expect(reqPub.verificationCode).toBe("482-915");

    const device = PairedDeviceSchema.parse({
      id: "pdev-1",
      deviceId: "dev-1",
      deviceName: "Xiaomi 14",
      devicePlatform: "android",
      deviceModel: "Xiaomi 23127PN0CC",
      appVersion: "0.1.0",
      userId: "user-admin",
      lastIp: "192.168.1.42",
      lastSeenAt: now,
      approvedAt: now,
      revokedAt: null,
      createdAt: now,
    });
    expect(device.revokedAt).toBeNull();

    const ev1 = ServerToWebEventSchema.parse({
      type: "lan.pairing_updated",
      requestId: "pair-1",
      status: "pending",
      ts: now,
    });
    expect(ev1.type).toBe("lan.pairing_updated");

    const ev2 = ServerToWebEventSchema.parse({
      type: "lan.device_revoked",
      deviceRecordId: "pdev-1",
      ts: now,
    });
    expect(ev2.type).toBe("lan.device_revoked");
  });

  it("only accepts safe private LAN or loopback HTTP(S) URLs for LAN discovery", () => {
    expect(isSafeLanDiscoveryUrl("http://192.168.1.10:3900")).toBe(true);
    expect(isSafeLanDiscoveryUrl("http://10.0.0.5:3900")).toBe(true);
    expect(isSafeLanDiscoveryUrl("http://172.16.8.2:3900")).toBe(true);
    expect(isSafeLanDiscoveryUrl("http://127.0.0.1:3900")).toBe(true);
    expect(isSafeLanDiscoveryUrl("http://mac-mini.local:3900")).toBe(true);
    expect(isSafeLanDiscoveryUrl("http://8.8.8.8:3900")).toBe(false);
    expect(isSafeLanDiscoveryUrl("http://user:pass@192.168.1.10:3900")).toBe(false);
    expect(isSafeLanDiscoveryUrl("javascript:alert(1)")).toBe(false);
  });
});
