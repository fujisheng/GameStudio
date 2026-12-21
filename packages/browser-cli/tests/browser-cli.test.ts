import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  EXIT_CODES,
  buildSkillGuide,
  executeCli,
  formatSpacesSummaryLine,
  parseCliArgs,
  resolveBrowserCliConfig,
  type SpaceSummary,
} from "../src/index.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix: string): string {
  const base = process.env.TMPDIR?.trim() || os.tmpdir();
  fs.mkdirSync(base, { recursive: true });
  const dir = fs.mkdtempSync(path.join(base, prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!;
    await fn().catch(() => undefined);
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("@gamestudio/browser-cli (gs-browser)", () => {
  it("prints skill guide ending with canonical sentinel and parses args", () => {
    const guide = buildSkillGuide();
    expect(guide).toContain("gs-browser run");
    expect(guide.trimEnd().endsWith("[gs-browser:skill] end of guide")).toBe(true);

    const parsed = parseCliArgs(["run", "--space", "qa-1", "--timeout", "15000", "--json", "-e", "return 1;"]);
    expect(parsed.command).toBe("run");
    expect(parsed.flags.space).toBe("qa-1");
    expect(parsed.flags.timeout).toBe("15000");
    expect(parsed.flags.json).toBe(true);
    expect(parsed.flags.e).toBe("return 1;");
  });

  it("formats spaces summary line with page labels and opener info", () => {
    const spaces: SpaceSummary[] = [
      {
        id: "space-user",
        name: "我的空间",
        kind: "user",
        status: "active",
        ownership: "user",
        isolated: false,
        pages: [{ label: "p1", tabId: "t-u", title: "Home", url: "https://a.test", active: true }],
      },
      {
        id: "space-agent-1",
        name: "qa-login",
        kind: "agent",
        status: "active",
        ownership: "agent",
        isolated: false,
        pages: [
          { label: "p1", tabId: "t-1", title: "Dashboard", url: "https://app.test", active: true },
          { label: "p2", tabId: "t-2", title: "OAuth", url: "https://oauth.test", active: false, openerLabel: "p1" },
        ],
      },
    ];
    expect(formatSpacesSummaryLine(spaces)).toBe(
      '[space-agent-1 "qa-login" ready: p1 "Dashboard", p2 "OAuth" (from p1)]',
    );
    expect(formatSpacesSummaryLine([])).toBe("[no active agent spaces]");
  });

  it("resolves config from env first, then local browser-cli.json fallback, without leaking token", () => {
    const dir = createTempDir("gs-cli-cfg-");
    const runDir = path.join(dir, "run");
    fs.mkdirSync(runDir, { recursive: true });
    fs.writeFileSync(
      path.join(runDir, "browser-cli.json"),
      JSON.stringify({
        endpoint: "http://127.0.0.1:41234/agent/browser/rpc",
        socketPath: null,
        token: "file-secret-token",
      }),
      "utf8",
    );

    const fromFile = resolveBrowserCliConfig({ STUDIO_DATA_DIR: dir });
    expect(fromFile.source).toBe("file");
    expect(fromFile.token).toBe("file-secret-token");

    const fromEnv = resolveBrowserCliConfig({
      STUDIO_DATA_DIR: dir,
      GS_BROWSER_ENDPOINT: "http://127.0.0.1:49999/agent/browser/rpc",
      GS_BROWSER_TOKEN: "env-secret-token",
      GS_BROWSER_SPACE: "worker-qa",
    });
    expect(fromEnv.source).toBe("env");
    expect(fromEnv.endpoint).toBe("http://127.0.0.1:49999/agent/browser/rpc");
    expect(fromEnv.defaultSpace).toBe("worker-qa");

    expect(() => resolveBrowserCliConfig({ STUDIO_DATA_DIR: path.join(dir, "missing") })).toThrow(
      /未找到内置浏览器 CLI 配置文件/,
    );
  });

  it("executes run (-e, stdin, file), quick commands, full Space/Page API, exit codes 0/1/2/3/4/5, and redacts token", async () => {
    const calls: Array<{ op: string; params: Record<string, unknown>; auth: string }> = [];
    const sampleSummary: SpaceSummary[] = [
      {
        id: "space-agent-9",
        name: "qa-flow",
        kind: "agent",
        status: "active",
        ownership: "agent",
        isolated: false,
        pages: [{ label: "p1", tabId: "tab-9", title: "Fixture", url: "http://127.0.0.1:5173", active: true }],
      },
    ];

    const srv = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += String(c)));
      req.on("end", () => {
        const parsed = JSON.parse(body) as { op: string; params: Record<string, unknown> };
        calls.push({ op: parsed.op, params: parsed.params, auth: String(req.headers.authorization ?? "") });
        const send = (status: number, payload: unknown) => {
          res.writeHead(status, { "Content-Type": "application/json" });
          res.end(JSON.stringify(payload));
        };
        switch (parsed.op) {
          case "status":
            return send(200, { ok: true, data: { status: "running", engineMode: "standalone-chromium", running: true }, spacesSummary: sampleSummary });
          case "spaces.list":
            return send(200, { ok: true, data: { spaces: sampleSummary }, spacesSummary: sampleSummary });
          case "spaces.open":
            return send(200, { ok: true, data: { spaceId: "space-agent-9", tabId: "tab-9", pageLabel: "p1", space: { id: "space-agent-9", name: String(parsed.params.name ?? "qa-flow") } }, spacesSummary: sampleSummary });
          case "spaces.use":
            return send(200, { ok: true, data: { spaceId: "space-agent-9", space: { id: "space-agent-9", name: "qa-flow" } }, spacesSummary: sampleSummary });
          case "pages.list":
            return send(200, { ok: true, data: { tabs: [{ id: "tab-9", label: "p1" }] }, spacesSummary: sampleSummary });
          case "pages.create":
            return send(200, { ok: true, data: { tabId: "tab-10", label: "p2" }, spacesSummary: sampleSummary });
          case "page.info":
            return send(200, { ok: true, data: { url: "http://127.0.0.1:5173/ok", title: "Fixture" }, spacesSummary: sampleSummary });
          case "page.goto":
          case "page.reload":
          case "page.click":
          case "page.fill":
          case "page.press":
          case "page.hover":
          case "page.selectOption":
          case "page.mouse":
          case "page.keyboard":
          case "page.dialog":
          case "page.snapshot":
          case "page.screenshot":
          case "page.console":
          case "page.waitForSelector":
          case "page.waitForURL":
          case "page.waitForFunction":
          case "page.fetch":
          case "spaces.handoff":
          case "spaces.finish":
            return send(200, { ok: true, data: { ok: true, text: "[@e1] button \"Go\"", savedPath: "/tmp/s.png" }, spacesSummary: sampleSummary });
          case "page.waitForEvent":
            return send(200, { ok: true, data: parsed.params.event === "popup" ? { event: "popup", label: "p2" } : { event: parsed.params.event }, spacesSummary: sampleSummary });
          case "page.evaluate":
            return send(200, { ok: true, data: { value: 42, exception: null }, spacesSummary: sampleSummary });
          case "page.cdp":
            if (parsed.params.method === "Network.getAllCookies") {
              return send(403, { ok: false, error: { code: "AGENT_CDP_METHOD_BLOCKED", message: "blocked secret-tok-123", status: 403 }, spacesSummary: sampleSummary });
            }
            return send(200, { ok: true, data: { result: {} }, spacesSummary: sampleSummary });
          case "spaces.waitForControl":
            return send(409, { ok: false, error: { code: "SPACE_DELEGATED_TO_USER", message: "still waiting for user", status: 409 }, spacesSummary: sampleSummary });
          default:
            return send(503, { ok: false, error: { code: "PLUGIN_DISABLED", message: "disabled", status: 503 }, spacesSummary: sampleSummary });
        }
      });
    });

    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => new Promise((resolve) => srv.close(() => resolve())));
    const addr = srv.address() as { port: number };
    const env = {
      GS_BROWSER_ENDPOINT: `http://127.0.0.1:${addr.port}/agent/browser/rpc`,
      GS_BROWSER_TOKEN: "secret-tok-123",
    };

    const run = async (args: string[], stdinText?: string) => {
      const out: string[] = [];
      const err: string[] = [];
      const code = await executeCli(args, {
        env,
        stdinText,
        stdout: (s) => out.push(s),
        stderr: (s) => err.push(s),
      });
      return { code, out, err };
    };

    // skill exit 0
    const sk = await run(["skill"]);
    expect(sk.code).toBe(EXIT_CODES.OK);
    expect(sk.out.join("\n")).toContain("[gs-browser:skill] end of guide");

    // status --json exit 0
    const st = await run(["status", "--json"]);
    expect(st.code).toBe(EXIT_CODES.OK);
    const stJson = JSON.parse(st.out[0]!) as { ok: boolean; summary: string; result: { status: string } };
    expect(stJson.ok).toBe(true);
    expect(stJson.result.status).toBe("running");
    expect(stJson.summary).toContain('space-agent-9 "qa-flow" ready');

    // run via stdin exercising full API surface
    const scriptRes = await run(
      ["run"],
      `
      const spaces = await listSpaces();
      const s = await openSpace("qa-flow", { url: "http://127.0.0.1:5173" });
      const s2 = await useSpace("qa-flow");
      const p = s.page("p1");
      await p.goto("http://127.0.0.1:5173/ok");
      await p.reload();
      await p.waitForSelector("#go");
      await p.waitForURL(/ok/);
      await p.waitForFunction(() => true);
      const popup = await p.waitForEvent("popup");
      await p.click("@e1");
      await p.fill("#name", "Alice");
      await p.press("Enter");
      await p.hover("#go");
      await p.selectOption("#mode", "fast");
      await p.mouse.move(10, 20);
      await p.mouse.click(10, 20);
      await p.mouse.wheel(0, 120);
      await p.keyboard.press("Tab");
      await p.keyboard.type("hi");
      await p.acceptDialog("yes");
      await p.dismissDialog();
      const v = await p.evaluate(() => 42);
      await p.fetch("/api/ping");
      await p.cdp("Runtime.evaluate", { expression: "1" });
      await p.snapshot({ scope: "interactive" });
      await p.screenshot({ path: "shot.png" });
      await p.console({ limit: 10 });
      const p2 = await s2.newPage("about:blank");
      const pages = await s2.pages();
      const tabs = await s2.tabs();
      await s.handOff("need login");
      await s.finish({ keep: ["p1"] });
      console.log("val=" + v + " popup=" + popup.label + " p2=" + p2.label + " pages=" + pages.length + " tabs=" + tabs.length + " h=" + help("locators"));
      return { v, spacesCount: spaces.spaces.length };
      `,
    );
    expect(scriptRes.code).toBe(EXIT_CODES.OK);
    expect(scriptRes.out[0]).toContain("val=42 popup=p2 p2=p2 pages=1 tabs=1");
    expect(scriptRes.out[scriptRes.out.length - 1]).toContain('space-agent-9 "qa-flow" ready');
    expect(calls.every((c) => c.auth === "Bearer secret-tok-123")).toBe(true);

    // run via file
    const dir = createTempDir("gs-cli-script-");
    const scriptFile = path.join(dir, "job.mjs");
    fs.writeFileSync(scriptFile, `console.log("from-file"); return await page.title();`, "utf8");
    const fileRes = await run(["run", scriptFile, "--space", "qa-flow"]);
    expect(fileRes.code).toBe(EXIT_CODES.OK);
    expect(fileRes.out).toContain("from-file");
    expect(fileRes.out).toContain("Fixture");

    // Exit code 1: script error
    const errRes = await run(["run", "-e", 'throw new Error("boom")']);
    expect(errRes.code).toBe(EXIT_CODES.ERROR);
    expect(errRes.err.join("\n")).toContain("boom");

    // Exit code 2: usage error
    const usageRes = await run(["run"], "");
    expect(usageRes.code).toBe(EXIT_CODES.USAGE);

    // Exit code 3: unavailable (missing config)
    const unavailOut: string[] = [];
    const unavailErr: string[] = [];
    const unavailCode = await executeCli(["status"], {
      env: { STUDIO_DATA_DIR: path.join(dir, "nope") },
      stdout: (s) => unavailOut.push(s),
      stderr: (s) => unavailErr.push(s),
    });
    expect(unavailCode).toBe(EXIT_CODES.UNAVAILABLE);

    // Exit code 4: forbidden + token redacted
    const forbidRes = await run(["run", "-e", 'const s = await useSpace("qa-flow"); await s.page("p1").cdp("Network.getAllCookies");']);
    expect(forbidRes.code).toBe(EXIT_CODES.FORBIDDEN);
    expect(forbidRes.err.join("\n")).toContain("[REDACTED]");
    expect(forbidRes.err.join("\n")).not.toContain("secret-tok-123");

    // Exit code 5: user_control waiting for takeover
    const waitCtrlRes = await run(["run", "-e", 'const s = await useSpace("qa-flow"); await s.waitForControl({ timeoutMs: 200 });']);
    expect(waitCtrlRes.code).toBe(EXIT_CODES.USER_CONTROL);
  });
});
