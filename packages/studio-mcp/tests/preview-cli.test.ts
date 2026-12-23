import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildDragEvents,
  parsePreviewCliArgs,
  resolvePreviewCliConfig,
  runPreviewCli,
} from "../src/preview-cli.js";
import { PreviewRpcClient } from "../src/preview-client.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir());

describe("gs preview / gs-preview CLI (TDD)", () => {
  const cleanups: Array<() => void | Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  function makeTmp(prefix: string): string {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const dir = fs.mkdtempSync(path.join(TEMP_BASE, prefix));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
  }

  it("prints help for --help without requiring config or token", async () => {
    let out = "";
    let err = "";
    const code = await runPreviewCli(["--help"], {
      stdout: (s) => {
        out += s;
      },
      stderr: (s) => {
        err += s;
      },
      env: {},
    });
    expect(code).toBe(0);
    expect(err).toBe("");
    expect(out).toContain("projects");
    expect(out).toContain("start");
    expect(out).toContain("wait");
    expect(out).toContain("stop");
    expect(out).toContain("interact");
    expect(out).toContain("click");
    expect(out).toContain("drag");
    expect(out).toContain("key");
    expect(out).toContain("type");
    expect(out).toContain("wheel");
    expect(out).toContain("control");
    expect(out).toContain("screenshot");
    expect(out).toContain("console");
  });

  it("parses flags and ergonomic macro commands into RPC payloads", () => {
    expect(parsePreviewCliArgs(["projects"])).toEqual({
      globalOpts: {},
      method: "projects",
      params: {},
    });

    const startParsed = parsePreviewCliArgs([
      "start",
      "--project",
      "3dbubbleshoter",
      "--carrier",
      "standalone_player",
      "--width",
      "1080",
      "--height",
      "1920",
      "--scene",
      "Main",
      "--rebuild",
      "--visible",
      "--wait",
      "--timeout-ms",
      "90000",
    ]);
    expect(startParsed.method).toBe("start");
    expect(startParsed.params).toMatchObject({
      project: "3dbubbleshoter",
      carrier: "standalone_player",
      width: 1080,
      height: 1920,
      sceneName: "Main",
      rebuildPlayer: true,
      backgroundEditor: false,
      wait: true,
      timeoutMs: 90000,
    });

    const waitParsed = parsePreviewCliArgs([
      "wait",
      "--project",
      "p1",
      "--timeout-ms",
      "45000",
      "--require-frame",
    ]);
    expect(waitParsed).toMatchObject({
      method: "wait",
      params: { project: "p1", timeoutMs: 45000, requireFrame: true },
    });

    const clickParsed = parsePreviewCliArgs([
      "click",
      "--project",
      "p1",
      "0.5",
      "0.25",
      "--button",
      "1",
    ]);
    expect(clickParsed.method).toBe("interact");
    expect(clickParsed.params.events).toHaveLength(2);
    expect(clickParsed.params.events[0]).toMatchObject({
      type: "pointer_down",
      x: 0.5,
      y: 0.25,
      button: 1,
      buttons: 2,
    });
    expect(clickParsed.params.events[1]).toMatchObject({
      type: "pointer_up",
      x: 0.5,
      y: 0.25,
      button: 1,
      buttons: 0,
    });

    const dragParsed = parsePreviewCliArgs([
      "drag",
      "--project",
      "p1",
      "0.5",
      "0.8",
      "0.3",
      "0.4",
      "--steps",
      "4",
      "--duration-ms",
      "200",
    ]);
    expect(dragParsed.method).toBe("interact");
    expect(dragParsed.params.events).toHaveLength(6); // down + 4 moves + up
    expect(dragParsed.params.events[0]).toMatchObject({
      type: "pointer_down",
      x: 0.5,
      y: 0.8,
      buttons: 1,
    });
    expect(dragParsed.params.events[5]).toMatchObject({
      type: "pointer_up",
      x: 0.3,
      y: 0.4,
      buttons: 0,
    });
    expect(buildDragEvents(0, 0, 1, 1, { steps: 2, durationMs: 100 })).toHaveLength(4);

    const keyParsed = parsePreviewCliArgs([
      "key",
      "--project",
      "p1",
      "Space",
      "--code",
      "Space",
      "--hold-ms",
      "80",
    ]);
    expect(keyParsed.params.events).toEqual([
      { type: "key_down", key: "Space", code: "Space" },
      { type: "key_up", key: "Space", code: "Space", delayMs: 80 },
    ]);

    const typeParsed = parsePreviewCliArgs(["type", "--project", "p1", "hello"]);
    expect(typeParsed.params.events).toEqual([{ type: "text_input", text: "hello" }]);

    const wheelParsed = parsePreviewCliArgs([
      "wheel",
      "--project",
      "p1",
      "0.5",
      "0.5",
      "-120",
      "--dx",
      "10",
    ]);
    expect(wheelParsed.params.events).toEqual([
      { type: "wheel", x: 0.5, y: 0.5, deltaX: 10, deltaY: -120 },
    ]);

    const interactBatch = parsePreviewCliArgs([
      "interact",
      "--project",
      "p1",
      "--events",
      JSON.stringify([{ type: "pointer_move", x: 0.2, y: 0.3 }]),
    ]);
    expect(interactBatch.params.events).toEqual([
      { type: "pointer_move", x: 0.2, y: 0.3 },
    ]);

    const interactSingle = parsePreviewCliArgs([
      "interact",
      "--project",
      "p1",
      "--type",
      "pointer_move",
      "--x",
      "0.4",
      "--y",
      "0.6",
      "--buttons",
      "1",
    ]);
    expect(interactSingle.params.event).toMatchObject({
      type: "pointer_move",
      x: 0.4,
      y: 0.6,
      buttons: 1,
    });

    const controlParsed = parsePreviewCliArgs([
      "control",
      "--project",
      "p1",
      "--action",
      "set_resolution",
      "--width",
      "720",
      "--height",
      "1280",
    ]);
    expect(controlParsed).toMatchObject({
      method: "control",
      params: { project: "p1", action: "set_resolution", width: 720, height: 1280 },
    });

    const shotParsed = parsePreviewCliArgs([
      "screenshot",
      "--project",
      "p1",
      "--out",
      "/tmp/out.jpg",
      "--fresh",
      "--base64",
    ]);
    expect(shotParsed.params).toMatchObject({
      project: "p1",
      fresh: true,
      includeBase64: true,
    });
    expect(shotParsed.globalOpts.outPath).toBe("/tmp/out.jpg");

    const consoleParsed = parsePreviewCliArgs([
      "console",
      "--project",
      "p1",
      "--limit",
      "25",
      "--level",
      "error",
    ]);
    expect(consoleParsed.params).toMatchObject({
      project: "p1",
      limit: 25,
      level: "error",
    });
  });

  it("discovers config in priority order and never leaks tokens in error messages", () => {
    const tmp = makeTmp("gs-preview-cfg-");
    const runDir = path.join(tmp, "run");
    fs.mkdirSync(runDir, { recursive: true });
    const cfgPath = path.join(runDir, "preview-cli.json");
    const secretFileToken = "secret-file-token-xyz-999";
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({
        endpoint: "http://127.0.0.1:4123/agent/preview/rpc",
        socketPath: null,
        token: secretFileToken,
      }),
      { mode: 0o600 },
    );

    const fromFile = resolvePreviewCliConfig({ STUDIO_DATA_DIR: tmp });
    expect(fromFile.source).toBe("file");
    expect(fromFile.token).toBe(secretFileToken);

    const envToken = "secret-env-token-abc-123";
    const fromEnv = resolvePreviewCliConfig({
      STUDIO_DATA_DIR: tmp,
      GS_PREVIEW_ENDPOINT: "http://127.0.0.1:5000/agent/preview/rpc",
      GS_PREVIEW_TOKEN: envToken,
      GS_PREVIEW_PROJECT_ID: "proj-from-env",
    });
    expect(fromEnv.source).toBe("env");
    expect(fromEnv.token).toBe(envToken);
    expect(fromEnv.defaultProjectId).toBe("proj-from-env");

    // Missing endpoint when token set must not echo token
    try {
      resolvePreviewCliConfig({ GS_PREVIEW_TOKEN: "super-secret-leak-check" });
      expect.fail("should throw");
    } catch (err) {
      expect(String(err)).not.toContain("super-secret-leak-check");
    }

    // Explicit --config overrides env
    const explicitCfg = path.join(tmp, "custom.json");
    fs.writeFileSync(
      explicitCfg,
      JSON.stringify({
        endpoint: "http://127.0.0.1:6123/agent/preview/rpc",
        token: "custom-cfg-tok",
      }),
    );
    const fromExplicit = resolvePreviewCliConfig(
      { GS_PREVIEW_ENDPOINT: "http://127.0.0.1:5000/agent/preview/rpc", GS_PREVIEW_TOKEN: envToken },
      { configPath: explicitCfg },
    );
    expect(fromExplicit.endpoint).toBe("http://127.0.0.1:6123/agent/preview/rpc");
    expect(fromExplicit.token).toBe("custom-cfg-tok");
  });

  it("calls loopback HTTP RPC, writes screenshot --out, and redacts token on errors", async () => {
    const tmp = makeTmp("gs-preview-rpc-");
    const secretToken = "tok-preview-secret-777";
    const received: Array<{ auth: string; headerTok: string; body: Record<string, unknown> }> = [];
    const server = http.createServer((req, res) => {
      let raw = "";
      req.setEncoding("utf8");
      req.on("data", (c) => {
        raw += c;
      });
      req.on("end", () => {
        const body = JSON.parse(raw) as Record<string, unknown>;
        received.push({
          auth: String(req.headers.authorization ?? ""),
          headerTok: String(req.headers["x-gs-preview-token"] ?? ""),
          body,
        });
        if (body.method === "screenshot") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              ok: true,
              data: {
                filePath: "/server/shot.jpg",
                width: 640,
                height: 360,
                codec: "jpeg",
                ts: 12345,
                dataBase64: Buffer.from("FAKEJPEG").toString("base64"),
              },
            }),
          );
          return;
        }
        if (body.method === "fail_leak") {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              ok: false,
              error: { code: "BOOM", message: `bad token ${secretToken}` },
            }),
          );
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, data: { projects: [{ slug: "demo" }] } }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    cleanups.push(
      () =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
        }),
    );
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("expected tcp address");
    const endpoint = `http://127.0.0.1:${addr.port}/agent/preview/rpc`;

    const outShot = path.join(tmp, "local-shot.jpg");
    let stdout = "";
    const code = await runPreviewCli(
      ["screenshot", "--project", "demo", "--fresh", "--out", outShot],
      {
        env: {
          GS_PREVIEW_ENDPOINT: endpoint,
          GS_PREVIEW_TOKEN: secretToken,
        },
        stdout: (s) => {
          stdout += s;
        },
        stderr: () => {},
      },
    );
    expect(code).toBe(0);
    expect(received[0]?.auth).toBe(`Bearer ${secretToken}`);
    expect(received[0]?.headerTok).toBe(secretToken);
    expect(fs.readFileSync(outShot, "utf8")).toBe("FAKEJPEG");
    const parsedOut = JSON.parse(stdout) as { ok: boolean; data: Record<string, unknown> };
    expect(parsedOut.ok).toBe(true);
    expect(parsedOut.data.savedTo).toBe(outShot);
    expect(parsedOut.data.dataBase64).toBeUndefined();
    expect(stdout).not.toContain(secretToken);

    const client = new PreviewRpcClient({
      endpoint,
      socketPath: null,
      token: secretToken,
      defaultProjectId: null,
      source: "env",
    });
    try {
      await client.call("fail_leak", {});
      expect.fail("should throw");
    } catch (err) {
      expect(String(err)).not.toContain(secretToken);
    }
  });
});
