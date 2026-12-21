import { describe, expect, it, vi } from "vitest";
import {
  CURATED_SYSTEM_FONT_FALLBACK,
  SystemFontsService,
  isLikelyMonospaceFamily,
  parseFcListOutput,
  parseMacOsJxaFontsOutput,
  parseWindowsFontLinesOutput,
  sanitizeAndDedupeSystemFonts,
} from "../src/services/system-fonts-service.js";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

describe("SystemFontsService", () => {
  it("parses macOS JXA output, merges Apple SF UI fonts, filters dot-prefixed entries, and fixes CJK mono false positives", () => {
    const out = JSON.stringify({
      families: [
        ".SF NS Text",
        "#GungSeo",
        "PingFang SC",
        "Hiragino Sans GB",
        "Lantinghei SC",
        "Menlo",
        "Monaco",
        "Arial",
      ],
      monoFamilies: ["Menlo", "Monaco", "Lantinghei SC"],
    });
    const parsed = parseMacOsJxaFontsOutput(out);
    const byName = new Map(parsed.map((f) => [f.family, f.monospace]));

    expect(byName.has(".SF NS Text")).toBe(false);
    expect(byName.has("#GungSeo")).toBe(false);
    expect(byName.get("PingFang SC")).toBe(false);
    expect(byName.get("SF Pro Text")).toBe(false);
    expect(byName.get("SF Mono")).toBe(true);
    expect(byName.get("Menlo")).toBe(true);
    expect(byName.get("Monaco")).toBe(true);
    expect(byName.get("Lantinghei SC")).toBe(false);
  });

  it("parses Windows font lines and strips registry suffixes and @ vertical variants", () => {
    const stdout = [
      "Segoe UI",
      "Microsoft YaHei UI (TrueType)",
      "@SimSun",
      "Consolas (TrueType)",
      "SimSun & NSimSun (TrueType)",
    ].join("\r\n");

    const parsed = parseWindowsFontLinesOutput(stdout);
    const byName = new Map(parsed.map((f) => [f.family, f.monospace]));
    expect(byName.has("@SimSun")).toBe(false);
    expect(byName.get("Segoe UI")).toBe(false);
    expect(byName.get("Microsoft YaHei UI")).toBe(false);
    expect(byName.get("SimSun")).toBe(false);
    expect(byName.get("Consolas")).toBe(true);
  });

  it("parses Linux fc-list output and detects spacing=100 monospace families", () => {
    const stdout = [
      "DejaVu Sans:spacing=0",
      "DejaVu Sans Mono:spacing=100",
      "Noto Sans CJK SC,Noto Sans CJK SC Regular:",
      "Ubuntu Mono:spacing=100",
    ].join("\n");

    const parsed = parseFcListOutput(stdout);
    const byName = new Map(parsed.map((f) => [f.family, f.monospace]));
    expect(byName.get("DejaVu Sans")).toBe(false);
    expect(byName.get("DejaVu Sans Mono")).toBe(true);
    expect(byName.get("Ubuntu Mono")).toBe(true);
    expect(byName.get("Noto Sans CJK SC")).toBe(false);
  });

  it("sanitizes dangerous characters and deduplicates case-insensitively", () => {
    const parsed = sanitizeAndDedupeSystemFonts([
      { family: "Inter", monospace: false },
      { family: "inter", monospace: false },
      { family: 'Bad";color:red', monospace: false },
      { family: ".HiddenFont", monospace: false },
    ]);
    expect(parsed).toEqual([{ family: "Inter", monospace: false }]);
    expect(isLikelyMonospaceFamily("JetBrains Mono", false)).toBe(true);
    expect(isLikelyMonospaceFamily("NSimSun", true)).toBe(false);
  });

  it("caches results within TTL and refreshes on forceRefresh", async () => {
    let clock = 1_000_000;
    const execMock = vi.fn(async () => ({
      stdout: JSON.stringify({ families: ["PingFang SC", "Menlo"], monoFamilies: ["Menlo"] }),
    }));
    const svc = new SystemFontsService({
      platform: "darwin",
      execFileAsync: execMock,
      now: () => clock,
      cacheTtlMs: 60_000,
    });

    const first = await svc.listSystemFonts(false);
    expect(first.source).toBe("os_native");
    expect(execMock).toHaveBeenCalledTimes(1);

    clock += 10_000;
    const second = await svc.listSystemFonts(false);
    expect(second.cachedAt).toBe(first.cachedAt);
    expect(execMock).toHaveBeenCalledTimes(1);

    clock += 10_000;
    const third = await svc.listSystemFonts(true);
    expect(third.cachedAt).toBe(clock);
    expect(execMock).toHaveBeenCalledTimes(2);
  });

  it("falls back to curated system font list when OS enumeration fails", async () => {
    const execMock = vi.fn(async () => {
      throw new Error("command failed");
    });
    const svc = new SystemFontsService({
      platform: "darwin",
      execFileAsync: execMock,
      now: () => 1_700_000_000_000,
    });

    const res = await svc.listSystemFonts();
    expect(res.source).toBe("fallback");
    expect(res.fonts.length).toBeGreaterThanOrEqual(CURATED_SYSTEM_FONT_FALLBACK.length - 5);
    expect(res.fonts.some((f) => f.family === "PingFang SC")).toBe(true);
    expect(res.fonts.some((f) => f.family === "Menlo" && f.monospace)).toBe(true);
  });

  it("serves GET /api/system/fonts behind user authentication", async () => {
    const tmpBase = process.env.TMPDIR?.trim() || os.tmpdir();
    fs.mkdirSync(tmpBase, { recursive: true });
    const dataDir = fs.mkdtempSync(path.join(tmpBase, "gs-sys-fonts-test-"));
    const config = loadServerConfig({
      ...process.env,
      STUDIO_DATA_DIR: dataDir,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "secret-password-123",
      STUDIO_TOKEN_SECRET: "test-secret-0123456789abcdef0123456789abcdef",
      STUDIO_DISCOVERY_ENABLED: "false",
    });
    const server = await buildServer(config);
    try {
      const unauth = await server.app.inject({
        method: "GET",
        url: "/api/system/fonts",
      });
      expect(unauth.statusCode).toBe(401);

      const login = await server.app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { username: "admin", password: "secret-password-123" },
      });
      expect(login.statusCode).toBe(200);
      const setCookie = String(login.headers["set-cookie"] ?? "").split(";")[0]!;

      const res = await server.app.inject({
        method: "GET",
        url: "/api/system/fonts",
        headers: { cookie: setCookie },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as {
        platform: string;
        source: string;
        fonts: Array<{ family: string; monospace: boolean }>;
        cachedAt: number;
      };
      expect(body.platform).toBeTruthy();
      expect(["os_native", "fallback"]).toContain(body.source);
      expect(body.fonts.length).toBeGreaterThan(body.source === "fallback" ? 20 : 0);
      expect(body.fonts.every((f) => !f.family.startsWith("."))).toBe(true);
    } finally {
      await server.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
