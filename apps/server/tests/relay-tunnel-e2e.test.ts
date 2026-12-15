import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import {
  RELAY_TOKEN_HEADER,
  type RelayPairingCodeResponse,
  type RelayPublicConfig,
} from "@gamestudio/protocol";
import { RelayServer } from "../../relay/src/relay-server.js";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function waitUntil(
  check: () => Promise<boolean> | boolean,
  timeoutMs = 5000,
  intervalMs = 40,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) {
      return;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Condition not met within ${timeoutMs}ms`);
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

describe("3-Role E2E: Desktop Server <-> Self-Hosted Relay <-> Mobile Client", () => {
  it("runs full pairing, chat API, WS push, /knowledge/raw image auth, token rotation, and reconnect over self-hosted relay", async () => {
    const relaySecret = "e2e-relay-master-secret-998877";

    // 1. Start local Relay server instance
    let relay = new RelayServer({
      host: "127.0.0.1",
      port: 0,
      sharedSecret: relaySecret,
      requireTls: false,
      heartbeatIntervalMs: 2_000,
      heartbeatTimeoutMs: 6_000,
      requestTimeoutMs: 5_000,
    });
    await relay.start();
    const relayPort = relay.getAddress().port;
    const relayBaseUrl = `http://127.0.0.1:${relayPort}`;
    cleanups.push(async () => {
      await relay.close();
    });

    // 2. Start Desktop GameStudio server
    const dataDir = createTempDir("gs-relay-e2e-data-");
    const repoDir = createTempDir("gs-relay-e2e-repo-");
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
      STUDIO_TOKEN_SECRET: "desktop-token-secret-0123456789abcdef",
    });

    const server = await buildServer(config, {
      runtimeDriver: new FakeAcpDriver(),
    });
    const desktopBaseUrl = await server.app.listen({ port: 0, host: "127.0.0.1" });
    cleanups.push(async () => {
      await server.close();
    });

    // Login locally on Desktop as admin
    const desktopLoginRes = await fetch(`${desktopBaseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        username: "admin",
        password: "desktop-password-123",
        clientMode: "app",
      }),
    });
    expect(desktopLoginRes.status).toBe(200);
    const desktopLogin = (await desktopLoginRes.json()) as {
      sessionToken: string;
    };
    const desktopHeaders = {
      Authorization: `Bearer ${desktopLogin.sessionToken}`,
      "content-type": "application/json",
    };

    // Default relay config is disabled and has no hardcoded URL/secret
    const initialCfgRes = await fetch(`${desktopBaseUrl}/api/relay/config`, {
      headers: desktopHeaders,
    });
    expect(initialCfgRes.status).toBe(200);
    const initialCfg = (await initialCfgRes.json()) as {
      config: RelayPublicConfig;
    };
    expect(initialCfg.config.enabled).toBe(false);
    expect(initialCfg.config.relayUrl).toBe("");
    expect(initialCfg.config.hasRelaySecret).toBe(false);
    expect("relaySecret" in initialCfg.config).toBe(false);

    // Reject external non-HTTPS relay URL
    const badUrlRes = await fetch(`${desktopBaseUrl}/api/relay/config`, {
      method: "PATCH",
      headers: desktopHeaders,
      body: JSON.stringify({
        enabled: true,
        relayUrl: "http://relay.public-example.com",
        relaySecret,
      }),
    });
    expect(badUrlRes.status).toBe(400);

    // Configure & enable relay on Desktop -> outbound tunnel connects automatically
    const enableRes = await fetch(`${desktopBaseUrl}/api/relay/config`, {
      method: "PATCH",
      headers: desktopHeaders,
      body: JSON.stringify({
        enabled: true,
        relayUrl: relayBaseUrl,
        nodeId: "mac-studio-e2e",
        nodeName: "测试工作室 Mac",
        relaySecret,
      }),
    });
    expect(enableRes.status).toBe(200);

    await waitUntil(async () => {
      const r = await fetch(`${desktopBaseUrl}/api/relay/config`, {
        headers: desktopHeaders,
      });
      const data = (await r.json()) as { config: RelayPublicConfig };
      return data.config.status.state === "connected";
    });

    // Check connect-info includes relay metadata without leaking secrets
    const connectInfoRes = await fetch(
      `${desktopBaseUrl}/api/client/connect-info`,
      { headers: desktopHeaders },
    );
    expect(connectInfoRes.status).toBe(200);
    const connectInfo = (await connectInfoRes.json()) as {
      relay?: { enabled: boolean; state: string; endpointUrl: string | null };
    };
    expect(connectInfo.relay?.enabled).toBe(true);
    expect(connectInfo.relay?.state).toBe("connected");
    expect(connectInfo.relay?.endpointUrl).toBe(
      `${relayBaseUrl}/r/mac-studio-e2e`,
    );

    // 3. Pairing code: Desktop generates -> Mobile redeems on Relay
    const pairGenRes = await fetch(`${desktopBaseUrl}/api/relay/pairing-code`, {
      method: "POST",
      headers: desktopHeaders,
      body: "{}",
    });
    expect(pairGenRes.status).toBe(201);
    const pairGen = (await pairGenRes.json()) as RelayPairingCodeResponse;
    expect(pairGen.code).toBeTruthy();
    expect(pairGen.pairingString).toContain("gsrelay://pair?");

    // Brief yield so relay processes pairing.register frame
    await new Promise((r) => setTimeout(r, 30));

    const redeemRes = await fetch(`${relayBaseUrl}/relay/pair/redeem`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: pairGen.code }),
    });
    expect(redeemRes.status).toBe(200);
    const redeemed = (await redeemRes.json()) as {
      nodeId: string;
      nodeName: string;
      relayToken: string;
      endpointUrl: string;
    };
    expect(redeemed.nodeId).toBe("mac-studio-e2e");
    expect(redeemed.endpointUrl).toBe(`${relayBaseUrl}/r/mac-studio-e2e`);

    // 4. Mobile logs in through Relay using redeemed endpointUrl + relayToken
    const mobileLoginRes = await fetch(`${redeemed.endpointUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-gamestudio-client": "app",
        [RELAY_TOKEN_HEADER]: redeemed.relayToken,
      },
      body: JSON.stringify({
        username: "admin",
        password: "desktop-password-123",
        clientMode: "app",
      }),
    });
    expect(mobileLoginRes.status).toBe(200);
    const mobileLogin = (await mobileLoginRes.json()) as {
      sessionToken: string;
      user: { username: string };
    };
    expect(mobileLogin.user.username).toBe("admin");
    expect(mobileLogin.sessionToken).toBeTruthy();

    const mobileHeaders = {
      Authorization: `Bearer ${mobileLogin.sessionToken}`,
      [RELAY_TOKEN_HEADER]: redeemed.relayToken,
      "content-type": "application/json",
    };

    // Create a project via Relay with localPath pointing to repoDir
    const createProjRes = await fetch(
      `${redeemed.endpointUrl}/api/dispatch/projects`,
      {
        method: "POST",
        headers: mobileHeaders,
        body: JSON.stringify({
          name: "RelayTestGame",
          idea: "测试外网中转项目",
          localPath: repoDir,
          autoStart: false,
        }),
      },
    );
    expect(createProjRes.status).toBe(201);
    const createdProj = (await createProjRes.json()) as {
      project: { id: string };
    };
    const projectId = createdProj.project.id;

    // 5. Connect Mobile WebSocket through Relay and verify real-time push
    const mobileWsUrl = `${redeemed.endpointUrl.replace("http", "ws")}/ws/client?token=${encodeURIComponent(mobileLogin.sessionToken)}&relayToken=${encodeURIComponent(redeemed.relayToken)}`;
    const mobileWs = new WebSocket(mobileWsUrl);
    cleanups.push(async () => {
      try {
        mobileWs.terminate();
      } catch {
        // ignore
      }
    });
    await new Promise<void>((resolve, reject) => {
      mobileWs.once("open", () => resolve());
      mobileWs.once("error", reject);
    });
    mobileWs.send(JSON.stringify({ type: "subscribe", projectId }));
    // Allow subscribe frame to traverse relay -> desktop
    await new Promise((r) => setTimeout(r, 50));

    const wsEventPromise = new Promise<{ type: string; projectId?: string }>(
      (resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("Timed out waiting for relayed WS push")),
          3000,
        );
        mobileWs.on("message", (raw) => {
          const ev = JSON.parse(raw.toString("utf8")) as {
            type: string;
            projectId?: string;
          };
          if (ev.type === "dispatch.updated" && ev.projectId === projectId) {
            clearTimeout(timer);
            resolve(ev);
          }
        });
      },
    );

    // Send a chat message from Mobile through Relay -> triggers dispatch.updated push!
    const sendMsgRes = await fetch(
      `${redeemed.endpointUrl}/api/projects/${encodeURIComponent(projectId)}/dispatch/messages`,
      {
        method: "POST",
        headers: mobileHeaders,
        body: JSON.stringify({ text: "来自外网手机端的一条测试消息" }),
      },
    );
    expect(sendMsgRes.status).toBe(202);

    const pushedEvent = await wsEventPromise;
    expect(pushedEvent.type).toBe("dispatch.updated");
    expect(pushedEvent.projectId).toBe(projectId);

    // Read chat back via Relay HTTP
    const dispatchRes = await fetch(
      `${redeemed.endpointUrl}/api/projects/${encodeURIComponent(projectId)}/dispatch`,
      { headers: mobileHeaders },
    );
    expect(dispatchRes.status).toBe(200);
    const dispatchState = (await dispatchRes.json()) as {
      messages: Array<{ contentMd: string }>;
    };
    expect(
      dispatchState.messages.some((m) =>
        m.contentMd.includes("来自外网手机端的一条测试消息"),
      ),
    ).toBe(true);

    // 6. Verify /knowledge/raw image loading over Relay with ?sessionToken= & ?relayToken=
    const rawImgUrl = `${redeemed.endpointUrl}/api/projects/${encodeURIComponent(projectId)}/knowledge/raw?path=${encodeURIComponent("docs/art/hero.png")}&sessionToken=${encodeURIComponent(mobileLogin.sessionToken)}&relayToken=${encodeURIComponent(redeemed.relayToken)}`;
    const imgRes = await fetch(rawImgUrl);
    expect(imgRes.status).toBe(200);
    expect(imgRes.headers.get("content-type")).toBe("image/png");
    expect(imgRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(imgRes.headers.get("content-security-policy")).toBe(
      "sandbox; default-src 'none'",
    );
    const downloadedPng = Buffer.from(await imgRes.arrayBuffer());
    expect(downloadedPng.equals(pngBytes)).toBe(true);

    // Missing sessionToken still rejected by Desktop (401)
    const noSessImg = await fetch(
      `${redeemed.endpointUrl}/api/projects/${encodeURIComponent(projectId)}/knowledge/raw?path=${encodeURIComponent("docs/art/hero.png")}&relayToken=${encodeURIComponent(redeemed.relayToken)}`,
    );
    expect(noSessImg.status).toBe(401);

    // Missing relayToken rejected at Relay edge (401)
    const noRelayTokImg = await fetch(
      `${redeemed.endpointUrl}/api/projects/${encodeURIComponent(projectId)}/knowledge/raw?path=${encodeURIComponent("docs/art/hero.png")}&sessionToken=${encodeURIComponent(mobileLogin.sessionToken)}`,
    );
    expect(noRelayTokImg.status).toBe(401);

    // 7. Token rotation invalidates old token & activates new token
    const rotateRes = await fetch(`${desktopBaseUrl}/api/relay/rotate-token`, {
      method: "POST",
      headers: desktopHeaders,
      body: "{}",
    });
    expect(rotateRes.status).toBe(200);
    const rotated = (await rotateRes.json()) as { config: RelayPublicConfig };
    const newRelayToken = rotated.config.clientAccessToken!;
    expect(newRelayToken).toBeTruthy();
    expect(newRelayToken).not.toBe(redeemed.relayToken);

    await waitUntil(async () => {
      const check = await fetch(`${redeemed.endpointUrl}/api/auth/me`, {
        headers: {
          Authorization: `Bearer ${mobileLogin.sessionToken}`,
          [RELAY_TOKEN_HEADER]: newRelayToken,
        },
      });
      return check.status === 200;
    });

    const oldTokenRes = await fetch(`${redeemed.endpointUrl}/api/auth/me`, {
      headers: {
        Authorization: `Bearer ${mobileLogin.sessionToken}`,
        [RELAY_TOKEN_HEADER]: redeemed.relayToken,
      },
    });
    expect(oldTokenRes.status).toBe(401);

    // 8. Relay restart -> Desktop auto-reconnects and mobile traffic resumes!
    await relay.close();
    await waitUntil(async () => {
      const r = await fetch(`${desktopBaseUrl}/api/relay/config`, {
        headers: desktopHeaders,
      });
      const data = (await r.json()) as { config: RelayPublicConfig };
      return (
        data.config.status.state === "reconnecting" ||
        data.config.status.state === "disconnected"
      );
    });

    relay = new RelayServer({
      host: "127.0.0.1",
      port: relayPort,
      sharedSecret: relaySecret,
      requireTls: false,
      heartbeatIntervalMs: 2_000,
      heartbeatTimeoutMs: 6_000,
    });
    await relay.start();

    await waitUntil(async () => {
      const r = await fetch(`${desktopBaseUrl}/api/relay/config`, {
        headers: desktopHeaders,
      });
      const data = (await r.json()) as { config: RelayPublicConfig };
      return data.config.status.state === "connected";
    }, 6000);

    const afterReconnectRes = await fetch(`${redeemed.endpointUrl}/api/auth/me`, {
      headers: {
        Authorization: `Bearer ${mobileLogin.sessionToken}`,
        [RELAY_TOKEN_HEADER]: newRelayToken,
      },
    });
    expect(afterReconnectRes.status).toBe(200);
  });
});
