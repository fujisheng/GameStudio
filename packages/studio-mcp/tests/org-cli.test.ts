import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  GSORG_MCP_TOOL_SPECS,
  OrgHttpClient,
  runOrgCli,
  runStudioCli,
  startMcpStdioServer,
  BridgeClient,
} from "../src/index.js";

describe("gs org CLI, OrgHttpClient, and optional gsorg MCP tools", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
  });

  function makeMockClient() {
    const calls: Array<{ method: string; url: string; headers: Record<string, string>; body?: unknown }> = [];
    const fetchImpl: typeof fetch = vi.fn(async (input, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const rawBody = typeof init?.body === "string" ? init.body : undefined;
      const body = rawBody ? JSON.parse(rawBody) : undefined;
      calls.push({
        method: init?.method ?? "GET",
        url: String(input),
        headers,
        body,
      });
      return new Response(
        JSON.stringify({
          ok: true,
          url: String(input),
          method: init?.method ?? "GET",
          echoBody: body,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    const client = new OrgHttpClient({
      serverUrl: "http://127.0.0.1:3900",
      token: "gsb_testtoken_1234",
      defaultProjectId: "p-default",
      fetchImpl,
    });
    return { client, calls };
  }

  it("prints help text for `gs org --help` via runStudioCli dispatcher", async () => {
    let out = "";
    let err = "";
    const code = await runStudioCli(["org", "--help"], {
      stdout: (s) => (out += s),
      stderr: (s) => (err += s),
    });
    expect(code).toBe(0);
    expect(err).toBe("");
    expect(out).toContain("gs org <group>");
    expect(out).toContain("automations");
    expect(out).toContain("channels");
    expect(out).toContain("bridge");
  });

  it("parses flags, --body-file, and routes all gs org command groups with auth headers", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gs-org-cli-"));
    cleanups.push(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
    const bodyFile = path.join(tmpDir, "msg.txt");
    fs.writeFileSync(bodyFile, "Hello from body file");
    const cfgPath = path.join(tmpDir, "cli.json");

    const { client, calls } = makeMockClient();
    const run = async (args: string[]) => {
      let out = "";
      let err = "";
      const code = await runOrgCli(args, {
        orgClient: client,
        configPath: cfgPath,
        stdout: (s) => (out += s),
        stderr: (s) => (err += s),
      });
      return { code, out, err };
    };

    // config set/show
    expect((await run(["config", "set", "--server", "http://127.0.0.1:3999", "--token", "gsb_x", "--project", "p-1"])).code).toBe(0);
    const showCfg = await run(["config", "show"]);
    expect(showCfg.code).toBe(0);
    expect(JSON.parse(showCfg.out).hasToken).toBe(true);
    expect(showCfg.out).not.toContain("gsb_x");

    // send with --body-file and multiple --to
    const sendRes = await run([
      "send",
      "--to",
      "@director",
      "--to",
      "@qa",
      "--type",
      "question",
      "--subject",
      "Need review",
      "--body-file",
      bodyFile,
    ]);
    expect(sendRes.code).toBe(0);
    const lastSend = calls.at(-1)!;
    expect(lastSend.method).toBe("POST");
    expect(lastSend.url).toContain("/api/org/bridge/send");
    expect(lastSend.headers.Authorization).toBe("Bearer gsb_testtoken_1234");
    expect((lastSend.body as Record<string, unknown>).bodyMd).toBe("Hello from body file");
    expect((lastSend.body as Record<string, unknown>).to).toEqual(["@director", "@qa"]);

    // inbox, members, items, item, persona, templates, automations, channels, bridge
    expect((await run(["inbox", "--include-read"])).code).toBe(0);
    expect((await run(["members", "studio", "--shared-only"])).code).toBe(0);
    expect((await run(["items", "add", "--title", "Fix HUD", "--done-means", "0 errors"])).code).toBe(0);
    expect((await run(["item", "done", "--id", "wi-1", "--expected-version", "2"])).code).toBe(0);
    expect((await run(["persona", "show", "--member", "bot-1"])).code).toBe(0);
    expect((await run(["templates", "list"])).code).toBe(0);
    expect((await run(["automations", "list"])).code).toBe(0);
    expect((await run(["automations", "pause", "--id", "auto-1"])).code).toBe(0);
    expect((await run(["channels", "list"])).code).toBe(0);
    expect((await run(["channels", "test", "--id", "chb-1"])).code).toBe(0);
    expect((await run(["bridge", "whoami"])).code).toBe(0);
    expect((await run(["bridge", "poll", "--since", "100"])).code).toBe(0);
    expect((await run(["bridge", "ack", "--id", "del-1"])).code).toBe(0);
    expect((await run(["bridge", "tokens", "create", "--name", "CI", "--scope", "org:read"])).code).toBe(0);
  });

  it("handles HTTP auth failure cleanly with exit code 1", async () => {
    const fetchImpl: typeof fetch = vi.fn(async () =>
      new Response(JSON.stringify({ error: { code: "BRIDGE_TOKEN_INVALID", message: "bad token" } }), {
        status: 401,
      }),
    );
    const client = new OrgHttpClient({
      serverUrl: "http://127.0.0.1:3900",
      token: "gsb_bad",
      fetchImpl,
    });
    let err = "";
    const code = await runOrgCli(["bridge", "whoami"], {
      orgClient: client,
      stderr: (s) => (err += s),
    });
    expect(code).toBe(1);
    expect(err).toContain("BRIDGE_TOKEN_INVALID");
  });

  it("exposes optional gsorg MCP tools when enableOrgTools is true without altering default 13-tool mode", async () => {
    const { client: orgClient, calls } = makeMockClient();
    const bridgeClient = new BridgeClient({
      bridgeUrl: "http://127.0.0.1:3910",
      defaultRunId: "run-1",
      fetchImpl: vi.fn(async () => new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 })),
    });

    const input = new PassThrough();
    const output = new PassThrough();
    let collected = "";
    output.on("data", (d: Buffer) => (collected += d.toString("utf8")));

    const server = startMcpStdioServer(input, output, bridgeClient, {
      enableOrgTools: true,
      orgClient,
    });

    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })}\n`);
    input.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "org_bridge_poll", arguments: { projectId: "p-default" } },
      })}\n`,
    );
    input.end();
    await server.closed;

    const lines = collected.trim().split("\n").map((l) => JSON.parse(l));
    const listRes = lines.find((l) => l.id === 1);
    expect(listRes.result.tools.length).toBe(13 + GSORG_MCP_TOOL_SPECS.length);
    expect(listRes.result.tools.some((t: { name: string }) => t.name === "org_bridge_send")).toBe(true);

    const callRes = lines.find((l) => l.id === 2);
    expect(callRes.result.isError).toBe(false);
    expect(calls[0]?.url).toContain("/api/org/bridge/poll");
  });
});
