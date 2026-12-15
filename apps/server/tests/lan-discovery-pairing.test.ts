import dgram from "node:dgram";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import {
  LAN_DISCOVERY_PROTOCOL,
  LanDiscoveryBeaconSchema,
  LanServerInfoSchema,
  type LanDiscoveryStatusResponse,
} from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import {
  LanDiscoveryResponder,
  rankLanInterfaces,
} from "../src/services/lan-discovery-service.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!;
    await fn();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Server LAN Discovery (UDP + multi-NIC) & Device Pairing/Revocation", () => {
  it("ranks physical RFC1918 LAN interfaces ahead of VPN/virtual adapters", () => {
    const ranked = rankLanInterfaces(
      {
        utun3: [
          {
            address: "10.8.0.2",
            netmask: "255.255.255.0",
            family: "IPv4",
            mac: "00:00:00:00:00:00",
            internal: false,
            cidr: "10.8.0.2/24",
          },
        ],
        docker0: [
          {
            address: "172.17.0.1",
            netmask: "255.255.0.0",
            family: "IPv4",
            mac: "02:42:ac:11:00:01",
            internal: false,
            cidr: "172.17.0.1/16",
          },
        ],
        en0: [
          {
            address: "192.168.1.25",
            netmask: "255.255.255.0",
            family: "IPv4",
            mac: "aa:bb:cc:dd:ee:ff",
            internal: false,
            cidr: "192.168.1.25/24",
          },
        ],
        lo0: [
          {
            address: "127.0.0.1",
            netmask: "255.0.0.0",
            family: "IPv4",
            mac: "00:00:00:00:00:00",
            internal: true,
            cidr: "127.0.0.1/8",
          },
        ],
      },
      3900,
    );

    expect(ranked[0]).toBe("http://192.168.1.25:3900");
    expect(ranked).not.toContain("http://127.0.0.1:3900");
    expect(ranked.indexOf("http://192.168.1.25:3900")).toBeLessThan(
      ranked.indexOf("http://10.8.0.2:3900"),
    );
  });

  it("responds to valid UDP LAN probes with minimal non-sensitive beacon and ignores garbage packets", async () => {
    const responder = new LanDiscoveryResponder({
      udpPort: 0,
      enableMdns: false,
      getBeacon: () => ({
        proto: LAN_DISCOVERY_PROTOCOL,
        kind: "announce",
        instanceId: "studio-test-01",
        serverName: "Producer Mac",
        httpPort: 3900,
        lanUrls: ["http://192.168.1.25:3900"],
        version: "0.1.0",
        pairingRequired: true,
      }),
    });
    await responder.start();
    cleanups.push(() => responder.close());

    const boundPort = responder.getUdpPort();
    expect(boundPort).toBeGreaterThan(0);

    const client = dgram.createSocket("udp4");
    cleanups.push(
      () =>
        new Promise<void>((resolve) => {
          try {
            client.close(() => resolve());
          } catch {
            resolve();
          }
        }),
    );

    const replyBuf = await new Promise<Buffer>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("UDP probe timed out")),
        2000,
      );
      client.once("message", (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      client.bind(0, "127.0.0.1", () => {
        // Send malformed packet first — must be ignored safely
        client.send(Buffer.from("not-json"), boundPort, "127.0.0.1");
        // Send valid probe packet
        const probe = JSON.stringify({
          proto: LAN_DISCOVERY_PROTOCOL,
          kind: "probe",
          nonce: "probe-nonce-001",
        });
        client.send(Buffer.from(probe), boundPort, "127.0.0.1");
      });
    });

    const rawText = replyBuf.toString("utf8");
    expect(rawText).not.toContain("sessionToken");
    expect(rawText).not.toContain("password");
    expect(rawText).not.toContain("Secret");

    const parsed = LanDiscoveryBeaconSchema.parse(JSON.parse(rawText));
    expect(parsed.instanceId).toBe("studio-test-01");
    expect(parsed.httpPort).toBe(3900);
    expect(parsed.pairingRequired).toBe(true);
  });

  it("enforces full LAN pairing lifecycle: discover -> request -> desktop approve -> WS + /knowledge/raw -> revoke immediately cuts session & WS", async () => {
    const dataDir = createTempDir("gs-lan-pair-data-");
    const repoDir = createTempDir("gs-lan-pair-repo-");
    fs.mkdirSync(path.join(repoDir, "docs/art"), { recursive: true });
    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    ]);
    fs.writeFileSync(path.join(repoDir, "docs/art/hero.png"), pngBytes);

    const config = loadServerConfig({
      STUDIO_DATA_DIR: dataDir,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "desktop-password-123",
      STUDIO_TOKEN_SECRET: "lan-test-token-secret-0123456789abcdef",
      STUDIO_DISCOVERY_ENABLED: "false",
    });

    const server = await buildServer(config, {
      runtimeDriver: new FakeAcpDriver(),
    });
    const baseUrl = await server.app.listen({ port: 0, host: "127.0.0.1" });
    cleanups.push(() => server.close());

    // 1. Unauthenticated /api/lan/discover exposes minimal non-sensitive server info
    const discoverRes = await fetch(`${baseUrl}/api/lan/discover`);
    expect(discoverRes.status).toBe(200);
    const discoverJson = LanServerInfoSchema.parse(await discoverRes.json());
    expect(discoverJson.pairingRequired).toBe(true);
    expect(discoverJson.httpPort).toBeGreaterThan(0);

    // 2. Desktop admin logs in and creates a project with a knowledge image
    const adminLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        username: "admin",
        password: "desktop-password-123",
        clientMode: "app",
      }),
    });
    expect(adminLoginRes.status).toBe(200);
    const adminLogin = (await adminLoginRes.json()) as {
      sessionToken: string;
    };
    const adminHeaders = {
      Authorization: `Bearer ${adminLogin.sessionToken}`,
      "content-type": "application/json",
    };

    const projRes = await fetch(`${baseUrl}/api/dispatch/projects`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({
        name: "LanTestGame",
        idea: "测试局域网配对项目",
        localPath: repoDir,
        autoStart: false,
      }),
    });
    expect(projRes.status).toBe(201);
    const projBody = (await projRes.json()) as { project: { id: string } };
    const projectId = projBody.project.id;

    // 3. Unpaired mobile cannot access protected routes
    const deniedBefore = await fetch(`${baseUrl}/api/auth/me`);
    expect(deniedBefore.status).toBe(401);

    // 4. Mobile initiates pairing request (no password required)
    const createPairRes = await fetch(`${baseUrl}/api/lan/pair/request`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        deviceId: "android-pixel-8-001",
        deviceName: "Pixel 8",
        devicePlatform: "android",
        deviceModel: "Google Pixel 8",
        appVersion: "0.1.0",
      }),
    });
    expect(createPairRes.status).toBe(201);
    const pairCreated = (await createPairRes.json()) as {
      request: { id: string; verificationCode: string; status: string };
      pollSecret: string;
    };
    expect(pairCreated.request.status).toBe("pending");
    expect(pairCreated.request.verificationCode).toMatch(/^\d{3}-\d{3}$/);
    expect(pairCreated.pollSecret.length).toBeGreaterThanOrEqual(16);

    // 5. Wrong pollSecret must be rejected with 403
    const badPollRes = await fetch(
      `${baseUrl}/api/lan/pair/requests/${pairCreated.request.id}/status`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pollSecret: "wrong-secret-00000000" }),
      },
    );
    expect(badPollRes.status).toBe(403);

    // 6. Desktop sees pending request in GET /api/lan/status (without pollSecret)
    const statusBeforeRes = await fetch(`${baseUrl}/api/lan/status`, {
      headers: adminHeaders,
    });
    expect(statusBeforeRes.status).toBe(200);
    const statusBefore = (await statusBeforeRes.json()) as LanDiscoveryStatusResponse;
    expect(statusBefore.pendingRequests).toHaveLength(1);
    expect(statusBefore.pendingRequests[0]!.verificationCode).toBe(
      pairCreated.request.verificationCode,
    );
    expect(JSON.stringify(statusBefore)).not.toContain(pairCreated.pollSecret);

    // 7. Desktop approves the request
    const approveRes = await fetch(
      `${baseUrl}/api/lan/pair/requests/${pairCreated.request.id}/approve`,
      {
        method: "POST",
        headers: adminHeaders,
        body: "{}",
      },
    );
    expect(approveRes.status).toBe(200);

    // 8. Mobile polls and receives one-time sessionToken
    const pollApprovedRes = await fetch(
      `${baseUrl}/api/lan/pair/requests/${pairCreated.request.id}/status`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pollSecret: pairCreated.pollSecret }),
      },
    );
    expect(pollApprovedRes.status).toBe(200);
    const approvedData = (await pollApprovedRes.json()) as {
      status: string;
      sessionToken?: string;
      deviceRecordId?: string;
      user?: { username: string };
    };
    expect(approvedData.status).toBe("approved");
    expect(approvedData.sessionToken).toBeTruthy();
    expect(approvedData.deviceRecordId).toBeTruthy();
    expect(approvedData.user?.username).toBe("admin");

    // 9. Second poll does NOT re-expose sessionToken (one-time delivery)
    const secondPollRes = await fetch(
      `${baseUrl}/api/lan/pair/requests/${pairCreated.request.id}/status`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pollSecret: pairCreated.pollSecret }),
      },
    );
    expect(secondPollRes.status).toBe(200);
    const secondPollData = (await secondPollRes.json()) as {
      status: string;
      sessionToken?: string;
      claimed?: boolean;
    };
    expect(secondPollData.status).toBe("approved");
    expect(secondPollData.sessionToken).toBeUndefined();
    expect(secondPollData.claimed).toBe(true);

    const mobileToken = approvedData.sessionToken!;
    const deviceRecordId = approvedData.deviceRecordId!;

    // 10. Mobile accesses /api/auth/me, /knowledge/raw?sessionToken=, and /ws/client?token=
    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${mobileToken}` },
    });
    expect(meRes.status).toBe(200);

    const rawImgRes = await fetch(
      `${baseUrl}/api/projects/${projectId}/knowledge/raw?path=${encodeURIComponent("docs/art/hero.png")}&sessionToken=${encodeURIComponent(mobileToken)}`,
    );
    expect(rawImgRes.status).toBe(200);
    expect(rawImgRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(rawImgRes.headers.get("content-security-policy")).toBeTruthy();

    const wsUrl = `${baseUrl.replace(/^http/, "ws")}/ws/client?token=${encodeURIComponent(mobileToken)}`;
    const mobileWs = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      mobileWs.once("open", () => resolve());
      mobileWs.once("error", reject);
    });

    const wsClosedPromise = new Promise<{ code: number; reason: string }>((resolve) => {
      mobileWs.once("close", (code, reason) =>
        resolve({ code, reason: reason.toString("utf8") }),
      );
    });

    // 11. Desktop revokes the paired device -> WS immediately closes & token immediately fails
    const revokeRes = await fetch(`${baseUrl}/api/lan/devices/${deviceRecordId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${adminLogin.sessionToken}` },
    });
    expect(revokeRes.status).toBe(200);

    const wsClosed = await wsClosedPromise;
    expect(wsClosed.code).toBe(4401);

    const meAfterRevoke = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${mobileToken}` },
    });
    expect(meAfterRevoke.status).toBe(401);

    const rawAfterRevoke = await fetch(
      `${baseUrl}/api/projects/${projectId}/knowledge/raw?path=${encodeURIComponent("docs/art/hero.png")}&sessionToken=${encodeURIComponent(mobileToken)}`,
    );
    expect(rawAfterRevoke.status).toBe(401);
  });

  it("denies access when desktop rejects a pairing request and prevents re-approval", async () => {
    const dataDir = createTempDir("gs-lan-reject-data-");
    const config = loadServerConfig({
      STUDIO_DATA_DIR: dataDir,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "desktop-password-123",
      STUDIO_TOKEN_SECRET: "lan-reject-secret-0123456789abcdef",
      STUDIO_DISCOVERY_ENABLED: "false",
    });

    const server = await buildServer(config, {
      runtimeDriver: new FakeAcpDriver(),
    });
    const baseUrl = await server.app.listen({ port: 0, host: "127.0.0.1" });
    cleanups.push(() => server.close());

    const adminLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        username: "admin",
        password: "desktop-password-123",
        clientMode: "app",
      }),
    });
    const adminLogin = (await adminLoginRes.json()) as { sessionToken: string };
    const adminHeaders = {
      Authorization: `Bearer ${adminLogin.sessionToken}`,
      "content-type": "application/json",
    };

    const createRes = await fetch(`${baseUrl}/api/lan/pair/request`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        deviceId: "unknown-phone-999",
        deviceName: "Unknown Device",
        devicePlatform: "ios",
        deviceModel: "iPhone",
        appVersion: "0.1.0",
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      request: { id: string };
      pollSecret: string;
    };

    const rejectRes = await fetch(
      `${baseUrl}/api/lan/pair/requests/${created.request.id}/reject`,
      {
        method: "POST",
        headers: adminHeaders,
        body: "{}",
      },
    );
    expect(rejectRes.status).toBe(200);

    const pollRes = await fetch(
      `${baseUrl}/api/lan/pair/requests/${created.request.id}/status`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pollSecret: created.pollSecret }),
      },
    );
    expect(pollRes.status).toBe(200);
    const pollJson = (await pollRes.json()) as {
      status: string;
      sessionToken?: string;
    };
    expect(pollJson.status).toBe("rejected");
    expect(pollJson.sessionToken).toBeUndefined();

    // Approving an already rejected request must fail with 409
    const approveAfterReject = await fetch(
      `${baseUrl}/api/lan/pair/requests/${created.request.id}/approve`,
      {
        method: "POST",
        headers: adminHeaders,
        body: "{}",
      },
    );
    expect(approveAfterReject.status).toBe(409);
  });
});
