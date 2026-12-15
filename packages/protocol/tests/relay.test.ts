import { describe, expect, it } from "vitest";
import {
  buildRelayNodeEndpointUrl,
  buildRelayTunnelWsUrl,
  encodeRelayPairingString,
  parseRelayPairingString,
  RedeemRelayPairingCodeSchema,
  RelayNodeIdSchema,
  RelayTunnelMessageSchema,
  UpdateRelayConfigSchema,
  validateRelayUrl,
} from "../src/index.js";

describe("Relay protocol schemas & TLS/WSS URL validation", () => {
  it("enforces HTTPS/WSS for external domains and public IPs", () => {
    expect(validateRelayUrl("https://relay.example.com/")).toEqual({
      ok: true,
      normalizedUrl: "https://relay.example.com",
      isLoopback: false,
      isPrivateLan: false,
      isTls: true,
    });

    const httpExternal = validateRelayUrl("http://relay.example.com");
    expect(httpExternal.ok).toBe(false);
    if (!httpExternal.ok) {
      expect(httpExternal.code).toBe("RELAY_TLS_REQUIRED");
    }

    const httpPublicIp = validateRelayUrl("http://8.8.8.8:3910", {
      allowInsecureLan: true,
    });
    expect(httpPublicIp.ok).toBe(false);
    if (!httpPublicIp.ok) {
      expect(httpPublicIp.code).toBe("RELAY_TLS_REQUIRED");
    }
  });

  it("allows loopback HTTP for local testing and gates private LAN HTTP behind explicit opt-in", () => {
    const loopback = validateRelayUrl("http://127.0.0.1:3910/");
    expect(loopback).toEqual({
      ok: true,
      normalizedUrl: "http://127.0.0.1:3910",
      isLoopback: true,
      isPrivateLan: false,
      isTls: false,
    });

    const lanBlocked = validateRelayUrl("http://192.168.1.25:3910");
    expect(lanBlocked.ok).toBe(false);
    if (!lanBlocked.ok) {
      expect(lanBlocked.code).toBe("RELAY_TLS_REQUIRED");
    }

    const lanAllowed = validateRelayUrl("http://192.168.1.25:3910/", {
      allowInsecureLan: true,
    });
    expect(lanAllowed).toEqual({
      ok: true,
      normalizedUrl: "http://192.168.1.25:3910",
      isLoopback: false,
      isPrivateLan: true,
      isTls: false,
    });
  });

  it("rejects URLs with embedded credentials or invalid protocols", () => {
    const withCreds = validateRelayUrl("https://user:pass@relay.example.com");
    expect(withCreds.ok).toBe(false);

    const ftpUrl = validateRelayUrl("ftp://relay.example.com");
    expect(ftpUrl.ok).toBe(false);
  });

  it("builds tunnel WS URL and public node endpoint URL preserving base path", () => {
    expect(buildRelayTunnelWsUrl("https://relay.example.com/")).toBe(
      "wss://relay.example.com/relay/tunnel",
    );
    expect(buildRelayTunnelWsUrl("http://127.0.0.1:3910")).toBe(
      "ws://127.0.0.1:3910/relay/tunnel",
    );
    expect(
      buildRelayNodeEndpointUrl("https://relay.example.com/gs/", "mac-mini-01"),
    ).toBe("https://relay.example.com/gs/r/mac-mini-01");
  });

  it("validates nodeId format strictly against traversal and uppercase", () => {
    expect(RelayNodeIdSchema.safeParse("mac-mini-01").success).toBe(true);
    expect(RelayNodeIdSchema.safeParse("home_desktop").success).toBe(true);
    expect(RelayNodeIdSchema.safeParse("../etc").success).toBe(false);
    expect(RelayNodeIdSchema.safeParse("UPPER").success).toBe(false);
    expect(RelayNodeIdSchema.safeParse("a").success).toBe(false);
  });

  it("validates tunnel wire protocol frames", () => {
    const reg = RelayTunnelMessageSchema.safeParse({
      type: "tunnel.register",
      protocolVersion: 1,
      nodeId: "mac-mini-home",
      nodeName: "Mac mini",
      authSecret: "secret-12345678",
      clientAccessToken: "token-abcdefgh1234",
    });
    expect(reg.success).toBe(true);

    const reqStart = RelayTunnelMessageSchema.safeParse({
      type: "http.request.start",
      reqId: "req-1",
      method: "GET",
      path: "/api/projects/p1/knowledge/raw?path=docs/a.png&sessionToken=abc",
      headers: { accept: "image/png" },
    });
    expect(reqStart.success).toBe(true);

    const wsMsg = RelayTunnelMessageSchema.safeParse({
      type: "ws.message",
      connId: "ws-1",
      isBinary: false,
      data: JSON.stringify({ type: "subscribe", projectId: "p1" }),
    });
    expect(wsMsg.success).toBe(true);
  });

  it("validates UpdateRelayConfigSchema and rejects external HTTP URLs", () => {
    expect(
      UpdateRelayConfigSchema.safeParse({
        enabled: true,
        relayUrl: "https://relay.example.com",
        nodeId: "mac-mini",
        nodeName: "Home Mac",
        relaySecret: "my-super-secret",
      }).success,
    ).toBe(true);

    expect(
      UpdateRelayConfigSchema.safeParse({
        enabled: true,
        relayUrl: "http://relay.example.com",
      }).success,
    ).toBe(false);

    expect(
      RedeemRelayPairingCodeSchema.safeParse({ code: "ABCD-1234" }).success,
    ).toBe(true);
  });

  it("roundtrips gsrelay:// and JSON pairing strings while enforcing TLS", () => {
    const encoded = encodeRelayPairingString({
      relayUrl: "https://relay.example.com",
      nodeId: "mac-mini",
      relayToken: "tok_1234567890abcdef",
      nodeName: "工作室主机",
    });
    expect(encoded.startsWith("gsrelay://pair?")).toBe(true);

    const parsed = parseRelayPairingString(encoded);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.bundle.relayUrl).toBe("https://relay.example.com");
      expect(parsed.bundle.nodeId).toBe("mac-mini");
      expect(parsed.bundle.relayToken).toBe("tok_1234567890abcdef");
      expect(parsed.bundle.nodeName).toBe("工作室主机");
    }

    const insecure = parseRelayPairingString(
      JSON.stringify({
        relayUrl: "http://relay.example.com",
        nodeId: "mac-mini",
        relayToken: "tok_1234567890abcdef",
      }),
    );
    expect(insecure.ok).toBe(false);
  });
});
