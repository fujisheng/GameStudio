import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_MINISIGN_PUBKEY_B64 } from "../src/contracts.js";
import {
  checkDesktopUpdate,
  classifyUpdateEndpoint,
  expandUpdateEndpointTemplate,
  generateSyntheticMinisignKeypair,
  installDesktopUpdate,
  parseDesktopUpdateResponse,
  pickBestDesktopUpdateIndex,
  signMinisignSynthetic,
  verifyMinisignSignature,
} from "../src/updater.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir());

const tempDirs: string[] = [];
const servers: http.Server[] = [];

function mkTempDir(prefix: string): string {
  fs.mkdirSync(TEMP_BASE, { recursive: true });
  const d = fs.mkdtempSync(path.join(TEMP_BASE, prefix));
  tempDirs.push(d);
  return d;
}

function createDummyApp(appPath: string, version: string): void {
  const macosDir = path.join(appPath, "Contents", "MacOS");
  fs.mkdirSync(macosDir, { recursive: true });
  fs.writeFileSync(
    path.join(appPath, "Contents", "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>DummyGameStudio</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
</dict></plist>\n`,
    "utf8",
  );
  fs.writeFileSync(path.join(macosDir, "DummyGameStudio"), "#!/bin/sh\nexit 0\n", {
    mode: 0o755,
  });
}

afterEach(async () => {
  while (servers.length > 0) {
    const srv = servers.pop()!;
    await new Promise<void>((r) => srv.close(() => r()));
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  }
});

describe("Minisign Ed25519 updater & transport security", () => {
  it("classifies endpoints accurately and rejects public HTTP and embedded credentials", () => {
    expect(classifyUpdateEndpoint("http://127.0.0.1:3900/api/updates/desktop/latest.json")).toBe(
      "LanHttp",
    );
    expect(classifyUpdateEndpoint("http://192.168.1.50:3900/latest.json")).toBe("LanHttp");
    expect(classifyUpdateEndpoint("http://10.0.0.5:3900/latest.json")).toBe("LanHttp");
    expect(classifyUpdateEndpoint("http://mac-studio.local:3900/latest.json")).toBe("LanHttp");
    expect(classifyUpdateEndpoint("http://[::1]:3900/latest.json")).toBe("LanHttp");
    expect(
      classifyUpdateEndpoint("https://github.com/fujisheng/GameStudio/releases/latest/download/latest.json"),
    ).toBe("StrictHttps");
    expect(() => classifyUpdateEndpoint("http://example.com/latest.json")).toThrow(/HTTPS/);
    expect(() => classifyUpdateEndpoint("https://user:pass@github.com/latest.json")).toThrow(/凭据/);
    expect(() => classifyUpdateEndpoint("ftp://127.0.0.1/latest.json")).toThrow(/协议/);
  });

  it("expands templates and picks highest semver candidate", () => {
    expect(
      expandUpdateEndpointTemplate(
        "http://127.0.0.1:3900/api/updates/desktop/{{target}}/{{arch}}/{{current_version}}",
        { target: "darwin", arch: "aarch64", currentVersion: "0.4.20" },
      ),
    ).toBe("http://127.0.0.1:3900/api/updates/desktop/darwin/aarch64/0.4.20");

    const best = pickBestDesktopUpdateIndex(
      [
        { endpointIndex: 0, version: "0.4.21", endpoint: "http://lan/a" },
        { endpointIndex: 1, version: "0.4.22", endpoint: "https://mirror/b" },
        { endpointIndex: 2, version: "0.4.22", endpoint: "https://github/c" },
      ],
      "https://github/c",
    );
    expect(best).toBe(2);
  });

  it("verifies ED/Ed Minisign signatures and rejects every tamper vector", async () => {
    const kp = generateSyntheticMinisignKeypair();
    const other = generateSyntheticMinisignKeypair();
    const payload = Buffer.from("gamestudio-payload-v1", "utf8");
    const sigED = signMinisignSynthetic(payload, kp, {
      prehashed: true,
      trustedComment: "file:app.tar.gz\tversion:0.4.21",
    });
    const sigEd = signMinisignSynthetic(payload, kp, {
      prehashed: false,
      trustedComment: "file:app.tar.gz\tversion:0.4.21",
    });

    expect((await verifyMinisignSignature(payload, sigED, kp.publicKeyBase64)).valid).toBe(true);
    expect((await verifyMinisignSignature(payload, sigEd, kp.publicKeyBase64)).valid).toBe(true);

    const badPayload = Buffer.from(payload);
    badPayload[0] ^= 0xff;
    expect((await verifyMinisignSignature(badPayload, sigED, kp.publicKeyBase64)).valid).toBe(false);

    const lines = Buffer.from(sigED, "base64").toString("utf8").split("\n");
    const sigBin = Buffer.from(lines[1]!, "base64");
    sigBin[12] ^= 1;
    const tamperedSig = Buffer.from(
      [lines[0], sigBin.toString("base64"), lines[2], lines[3], ""].join("\n"),
    ).toString("base64");
    expect((await verifyMinisignSignature(payload, tamperedSig, kp.publicKeyBase64)).valid).toBe(false);

    const tamperedComment = Buffer.from(
      [lines[0], lines[1], "trusted comment: file:evil.tar.gz", lines[3], ""].join("\n"),
    ).toString("base64");
    expect((await verifyMinisignSignature(payload, tamperedComment, kp.publicKeyBase64)).valid).toBe(
      false,
    );

    expect((await verifyMinisignSignature(payload, sigED, other.publicKeyBase64)).valid).toBe(false);
  });

  it("verifies real production GameStudio artifact when present (read-only)", async () => {
    const latestPath = "/Volumes/FData/MacStorage/GameStudioData/releases/stable/latest.json";
    if (!fs.existsSync(latestPath)) {
      return;
    }
    const latest = JSON.parse(fs.readFileSync(latestPath, "utf8")) as {
      platforms: Record<string, { url?: string; signature?: string }>;
    };
    const entry = latest.platforms?.["darwin-aarch64"];
    const sig = entry?.signature;
    const urlPath = entry?.url?.split("?")[0];
    if (!sig || !urlPath) return;
    const archivePath = path.join(
      path.dirname(latestPath),
      "artifacts",
      path.basename(urlPath),
    );
    if (!fs.existsSync(archivePath)) {
      return;
    }
    const res = await verifyMinisignSignature(archivePath, sig, DEFAULT_MINISIGN_PUBKEY_B64);
    expect(res.valid).toBe(true);
    expect(res.algo).toBe("ED");
  });

  it("parses dynamic single-target and static latest.json responses and rejects insecure downloadUrl", () => {
    expect(
      parseDesktopUpdateResponse({
        status: 204,
        bodyJson: null,
        endpointUrl: "http://127.0.0.1:3900/api/updates/desktop/darwin/aarch64/0.4.20",
        endpointIndex: 0,
        platformKey: "darwin-aarch64",
        currentVersion: "0.4.20",
      }),
    ).toBeNull();

    const dynamic = parseDesktopUpdateResponse({
      status: 200,
      bodyJson: {
        version: "0.4.21",
        notes: "New release",
        url: "/artifacts/app.tar.gz",
        signature: "abc",
      },
      endpointUrl: "http://127.0.0.1:3900/api/updates/desktop/darwin/aarch64/0.4.20",
      endpointIndex: 0,
      platformKey: "darwin-aarch64",
      currentVersion: "0.4.20",
    });
    expect(dynamic?.downloadUrl).toBe("http://127.0.0.1:3900/artifacts/app.tar.gz");

    expect(() =>
      parseDesktopUpdateResponse({
        status: 200,
        bodyJson: {
          version: "0.4.21",
          url: "http://evil.example.com/app.tar.gz",
          signature: "abc",
        },
        endpointUrl: "https://github.com/org/repo/releases/latest/download/latest.json",
        endpointIndex: 0,
        platformKey: "darwin-aarch64",
        currentVersion: "0.4.20",
      }),
    ).toThrow(/HTTPS/);
  });

  it("performs check + tamper rejection + atomic macOS .app swap end-to-end", async () => {
    const work = mkTempDir("gs-updater-e2e-");
    const kp = generateSyntheticMinisignKeypair();
    const targetApp = path.join(work, "DummyGameStudio.app");
    const buildDir = path.join(work, "build-new");
    const newApp = path.join(buildDir, "DummyGameStudio.app");
    const archivePath = path.join(work, "DummyGameStudio_0.4.21_aarch64.app.tar.gz");
    const badArchivePath = path.join(work, "bad.app.tar.gz");

    createDummyApp(targetApp, "0.4.20");
    createDummyApp(newApp, "0.4.21");
    execFileSync("tar", ["-czf", archivePath, "-C", buildDir, "DummyGameStudio.app"]);
    const sig = signMinisignSynthetic(archivePath, kp, { prehashed: true });

    const badBuf = fs.readFileSync(archivePath);
    badBuf[Math.floor(badBuf.length / 2)] ^= 0x55;
    fs.writeFileSync(badArchivePath, badBuf);

    const srv = http.createServer((req, res) => {
      if (req.url === "/v204") {
        res.writeHead(204).end();
      } else if (req.url === "/latest.json") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            version: "0.4.21",
            notes: "Atomic swap test",
            pub_date: new Date().toISOString(),
            platforms: {
              "darwin-aarch64": { url: "/good.app.tar.gz", signature: sig },
            },
          }),
        );
      } else if (req.url === "/tampered.json") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            version: "0.4.21",
            platforms: {
              "darwin-aarch64": { url: "/bad.app.tar.gz", signature: sig },
            },
          }),
        );
      } else if (req.url === "/good.app.tar.gz") {
        res.writeHead(200, { "Content-Type": "application/gzip" });
        res.end(fs.readFileSync(archivePath));
      } else if (req.url === "/bad.app.tar.gz") {
        res.writeHead(200, { "Content-Type": "application/gzip" });
        res.end(fs.readFileSync(badArchivePath));
      } else {
        res.writeHead(404).end();
      }
    });
    servers.push(srv);
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const port = (srv.address() as { port: number }).port;

    const checkRes = await checkDesktopUpdate(
      [`http://127.0.0.1:${port}/v204`, `http://127.0.0.1:${port}/latest.json`],
      { currentVersion: "0.4.20", platform: "darwin", arch: "arm64", installDirWritable: true },
    );
    expect(checkRes.available).toBe(true);
    expect(checkRes.version).toBe("0.4.21");
    expect(checkRes.checkedEndpoints).toHaveLength(2);

    // Tampered download MUST reject and leave target app untouched at 0.4.20
    const phasesBad: string[] = [];
    await expect(
      installDesktopUpdate(
        { endpoints: [`http://127.0.0.1:${port}/tampered.json`], relaunch: false },
        {
          currentVersion: "0.4.20",
          publicKey: kp.publicKeyBase64,
          stagingDir: path.join(work, "staging"),
          targetAppPath: targetApp,
          platform: "darwin",
          arch: "arm64",
          installDirWritable: true,
          onProgress: (ev) => phasesBad.push(ev.phase),
        },
      ),
    ).rejects.toThrow(/验签/);
    expect(fs.readFileSync(path.join(targetApp, "Contents", "Info.plist"), "utf8")).toContain(
      "0.4.20",
    );
    expect(phasesBad).not.toContain("installed");

    // Valid download swaps atomically to 0.4.21 and emits downloading -> installing -> installed
    const phasesGood: string[] = [];
    let relaunched = false;
    let stoppedServer = false;
    const upgraded = await installDesktopUpdate(
      { endpoints: [`http://127.0.0.1:${port}/latest.json`], relaunch: true },
      {
        currentVersion: "0.4.20",
        publicKey: kp.publicKeyBase64,
        stagingDir: path.join(work, "staging"),
        targetAppPath: targetApp,
        platform: "darwin",
        arch: "arm64",
        installDirWritable: true,
        onProgress: (ev) => phasesGood.push(ev.phase),
        stopLocalServerBeforeInstall: async () => {
          stoppedServer = true;
        },
        relaunch: () => {
          relaunched = true;
        },
      },
    );
    expect(upgraded).toBe("0.4.21");
    expect(stoppedServer).toBe(true);
    expect(relaunched).toBe(true);
    expect(phasesGood[0]).toBe("downloading");
    expect(phasesGood).toContain("installing");
    expect(phasesGood[phasesGood.length - 1]).toBe("installed");
    expect(fs.readFileSync(path.join(targetApp, "Contents", "Info.plist"), "utf8")).toContain(
      "0.4.21",
    );
  });
});
