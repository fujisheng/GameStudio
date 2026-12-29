import fs from "node:fs";
import path from "node:path";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_MODEL_FALLBACK_POLICY } from "@gamestudio/protocol";
import { App } from "../src/App";
import { MarkdownContent } from "../src/components/MarkdownContent";
import {
  OPEN_SOURCE_FONT_CATALOG,
  buildGroupedFontOptions,
  resetRuntimeSystemFontsCacheForTests,
} from "../src/lib/font-catalog";
import {
  CHAT_FONT_SIZE_OPTIONS,
  CHAT_LINE_HEIGHT_OPTIONS,
  CODE_FONT_SIZE_OPTIONS,
  CODE_LINE_HEIGHT_OPTIONS,
  DEFAULT_STUDIO_TYPOGRAPHY,
  STUDIO_TYPOGRAPHY_STORAGE_KEY,
  UI_FONT_SIZE_OPTIONS,
  applyStudioTypographyAttributes,
  buildFontFamilyStack,
  isDefaultStudioTypography,
  migrateLegacyFontName,
  normalizeStudioTypography,
  persistStudioTypography,
  readInitialStudioTypography,
  resolveCodeFontFeatures,
  resolveStudioTypographyCssVars,
} from "../src/lib/typography";

const WEB_ROOT = path.resolve(__dirname, "..");

function createJsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeMemoryStorage(initial: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

class MockWebSocket {
  readyState = 1;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;

  constructor(public readonly url: string) {
    queueMicrotask(() => {
      this.onopen?.(new Event("open"));
    });
  }

  send(): void {}
  close(): void {
    this.readyState = 3;
  }
}

function installMockBackend() {
  const settings = {
    dispatcherAgent: "opencode2",
    dispatcherModel: "",
    workerAgent: "opencode2",
    workerModel: "",
    trustLevel: "key_decisions" as const,
    maxAutoHealRounds: 2,
    fastPathEnabled: true,
    tierT1Model: "",
    tierT2Model: "",
    tierT3Model: "",
    dailyBudgetUsd: 0,
    workerStallTimeoutSec: 900,
    evolutionMode: "approval_required" as const,
    maxConcurrentWorkers: 3,
    mergeAutoL0: true,
    mergeStrategy: "no_ff" as const,
    taskRouting: {
      design: { enabled: true, providerId: "opencode2", modelId: "" },
      coding: { enabled: true, providerId: "", modelId: "" },
      frontend_ui: { enabled: true, providerId: "", modelId: "" },
      art_audio: { enabled: true, providerId: "", modelId: "" },
      qa_verify: { enabled: true, providerId: "", modelId: "" },
      docs_ops: { enabled: true, providerId: "", modelId: "" },
      integration: { enabled: true, providerId: "", modelId: "" },
    },
    modelFallbackPolicy: { ...DEFAULT_MODEL_FALLBACK_POLICY },
    updatedAt: 1_765_000_000_000,
  };

  const systemFonts = [
    { family: "PingFang SC", monospace: false },
    { family: "Hiragino Sans GB", monospace: false },
    { family: "Songti SC", monospace: false },
    { family: "Kaiti SC", monospace: false },
    { family: "Helvetica Neue", monospace: false },
    { family: "Georgia", monospace: false },
    { family: "SF Mono", monospace: true },
    { family: "Menlo", monospace: true },
    { family: "Monaco", monospace: true },
    ...Array.from({ length: 120 }, (_, i) => ({
      family: `Custom OS Font ${String(i + 1).padStart(3, "0")}`,
      monospace: false,
    })),
  ];

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(
        typeof input === "string" ? input : input.toString(),
        "http://127.0.0.1:3900",
      );
      const p = url.pathname;
      if (p === "/api/auth/me") {
        return createJsonRes({
          user: {
            id: "u-admin",
            username: "admin",
            displayName: "制作人",
            role: "admin",
            isActive: true,
            allProjects: true,
            permissions: [
              "view",
              "discuss",
              "task_manage",
              "project_manage",
              "governance_manage",
              "user_manage",
            ],
            createdAt: 1_765_000_000_000,
          },
          producerMemberId: "m-admin",
        });
      }
      if (p === "/api/system/fonts") {
        return createJsonRes({
          platform: "darwin",
          source: "os_native",
          fonts: systemFonts,
          cachedAt: 1_765_000_000_000,
        });
      }
      if (p === "/api/studio/settings") {
        return createJsonRes({ settings: structuredClone(settings) });
      }
      if (p === "/api/runtime/providers") {
        return createJsonRes({ driverName: "acp", providers: [] });
      }
      if (p === "/api/runtime/status") {
        return createJsonRes({
          status: {
            available: true,
            appRunning: true,
            reachable: true,
            driverName: "acp",
            runtimeId: "self-hosted-acp",
            appVersion: "2.5.1",
            hosts: [],
            agents: [],
            providers: [],
            error: null,
          },
        });
      }
      if (p === "/api/runtime/usage") {
        return createJsonRes({
          usage: {
            generatedAt: 1_765_000_000_000,
            dailyBudgetUsd: 0,
            overall: {
              level: "plenty",
              label: "充裕",
              ratio: 0.16,
              percent: 16,
              enabledCount: 1,
              measurableCount: 1,
              unavailableCount: 0,
              bottleneckId: "opencode2",
              bottleneckName: "OpenCode ACP",
              totalTodayRuns: 1,
              totalActiveRuns: 0,
              totalTodayTokens: 0,
              totalTodayCostUsd: 0,
            },
            items: [],
            quotaCooldowns: [],
          },
        });
      }
      if (p === "/api/projects") return createJsonRes({ projects: [] });
      if (p === "/api/dispatch/overview") {
        return createJsonRes({ projects: [], pendingDecisions: [] });
      }
      if (p === "/api/inbox") return createJsonRes({ blockers: [], gates: [] });
      if (p === "/api/chats") return createJsonRes({ chats: [] });
      if (p === "/api/skills") return createJsonRes({ skills: [] });
      if (p === "/api/workflows/templates") return createJsonRes({ templates: [] });
      if (p === "/api/workflows/runs") return createJsonRes({ runs: [] });
      if (p === "/api/client/connect-info") {
        return createJsonRes({
          localUrl: "http://127.0.0.1:3900",
          lanUrls: [],
          recommendedMobileUrl: null,
          relay: null,
        });
      }
      if (p === "/api/relay/config") {
        return createJsonRes({
          config: {
            enabled: false,
            relayUrl: "",
            nodeId: "n1",
            nodeName: "GS",
            allowInsecureLan: false,
            hasRelaySecret: false,
            hasClientToken: false,
            endpointUrl: null,
            status: {
              state: "disabled",
              latencyMs: null,
              lastError: null,
              connectedAt: null,
            },
          },
        });
      }
      if (p === "/api/lan/status") {
        return createJsonRes({
          enabled: false,
          udpPort: 39010,
          mdnsActive: false,
          serverName: "GS",
          pendingRequests: [],
          pairedDevices: [],
        });
      }
      return createJsonRes({});
    }),
  );
}

describe("1. Typography Real Font Names, Legacy Migration & Sanitization (TDD)", () => {
  afterEach(() => {
    delete document.documentElement.dataset.uiFont;
    delete document.documentElement.dataset.uiFontSize;
    delete document.documentElement.dataset.chatFont;
    delete document.documentElement.dataset.codeFont;
    document.documentElement.removeAttribute("style");
  });

  it("uses exact real font names for defaults and ships >= 20 open-source catalog families with zero invented aliases", () => {
    expect(DEFAULT_STUDIO_TYPOGRAPHY).toEqual({
      uiFont: "Geist",
      uiFontSize: "default",
      chatFont: "Geist",
      chatFontSize: 14,
      chatLineHeight: "default",
      codeFont: "JetBrains Mono",
      codeFontSize: 13,
      codeLineHeight: "default",
    });
    expect(isDefaultStudioTypography(DEFAULT_STUDIO_TYPOGRAPHY)).toBe(true);

    expect(OPEN_SOURCE_FONT_CATALOG.length).toBeGreaterThanOrEqual(30);
    for (const entry of OPEN_SOURCE_FONT_CATALOG) {
      expect(entry.family).not.toMatch(/^GS\s+/i);
      expect(entry.family).not.toMatch(/studio\s+(sans|reading|mono|code)/i);
    }

    expect(UI_FONT_SIZE_OPTIONS.length).toBeGreaterThanOrEqual(3);
    expect(CHAT_FONT_SIZE_OPTIONS.length).toBeGreaterThanOrEqual(4);
    expect(CHAT_LINE_HEIGHT_OPTIONS.length).toBeGreaterThanOrEqual(3);
    expect(CODE_FONT_SIZE_OPTIONS.length).toBeGreaterThanOrEqual(4);
    expect(CODE_LINE_HEIGHT_OPTIONS.length).toBeGreaterThanOrEqual(3);
  });

  it("migrates all legacy preset IDs and GS aliases cleanly to real font family names", () => {
    expect(migrateLegacyFontName("studio-sans", "ui")).toBe("Geist");
    expect(migrateLegacyFontName("studio-reading", "chat")).toBe("Geist");
    expect(migrateLegacyFontName("studio-mono", "code")).toBe("JetBrains Mono");
    expect(migrateLegacyFontName("humanist-sans", "ui")).toBe("Plus Jakarta Sans");
    expect(migrateLegacyFontName("humanist-reading", "chat")).toBe("Plus Jakarta Sans");
    expect(migrateLegacyFontName("tech-plex", "ui")).toBe("IBM Plex Sans");
    expect(migrateLegacyFontName("editorial-serif", "chat")).toBe("Source Serif 4");
    expect(migrateLegacyFontName("calligraphic-kai", "chat")).toBe("Kaiti SC");
    expect(migrateLegacyFontName("system-native", "ui")).toBe("SF Pro Text");
    expect(migrateLegacyFontName("system-mono", "code")).toBe("SF Mono");
    expect(migrateLegacyFontName("classic-menlo", "code")).toBe("Menlo");
    expect(migrateLegacyFontName("jetbrains-mono", "code")).toBe("JetBrains Mono");
    expect(migrateLegacyFontName("fira-code", "code")).toBe("Fira Code");
    expect(migrateLegacyFontName("ibm-plex-mono", "code")).toBe("IBM Plex Mono");
    expect(migrateLegacyFontName("gs-geist", "ui")).toBe("Geist");
    expect(migrateLegacyFontName("GS Inter", "ui")).toBe("Inter");
    expect(migrateLegacyFontName("GS JetBrains Mono", "code")).toBe("JetBrains Mono");
    expect(migrateLegacyFontName("GS Space Grotesk", "ui")).toBe("Space Grotesk");
    // Arbitrary valid OS font family names pass through unmodified
    expect(migrateLegacyFontName("PingFang SC", "ui")).toBe("PingFang SC");
    expect(migrateLegacyFontName("Avenir Next", "chat")).toBe("Avenir Next");
    // Malicious/invalid inputs fall back cleanly
    expect(migrateLegacyFontName('Arial"; background:red', "ui")).toBe("Geist");
    expect(migrateLegacyFontName("", "code")).toBe("JetBrains Mono");
  });

  it("normalizes corrupt/legacy inputs, clamps sizes, persists and restores cleanly", () => {
    const storage = makeMemoryStorage();
    expect(readInitialStudioTypography(storage)).toEqual(DEFAULT_STUDIO_TYPOGRAPHY);

    const normalized = normalizeStudioTypography({
      uiFont: "GS Plus Jakarta Sans",
      uiFontSize: "giant",
      chatFont: "editorial-serif",
      chatFontSize: 99,
      chatLineHeight: "broken",
      codeFont: "fira-code",
      codeFontSize: 4,
      codeLineHeight: "relaxed",
    });

    expect(normalized).toEqual({
      uiFont: "Plus Jakarta Sans",
      uiFontSize: "default",
      chatFont: "Source Serif 4",
      chatFontSize: 18,
      chatLineHeight: "default",
      codeFont: "Fira Code",
      codeFontSize: 11,
      codeLineHeight: "relaxed",
    });

    persistStudioTypography(storage, normalized);
    expect(readInitialStudioTypography(storage)).toEqual(normalized);
    expect(isDefaultStudioTypography(normalized)).toBe(false);

    storage.setItem(STUDIO_TYPOGRAPHY_STORAGE_KEY, "{not-valid-json");
    expect(readInitialStudioTypography(storage)).toEqual(DEFAULT_STUDIO_TYPOGRAPHY);

    const brokenStorage = {
      getItem() {
        throw new Error("Quota/Privacy blocked");
      },
      setItem() {
        throw new Error("QuotaExceededError");
      },
    };
    expect(readInitialStudioTypography(brokenStorage)).toEqual(DEFAULT_STUDIO_TYPOGRAPHY);
    expect(() => persistStudioTypography(brokenStorage, normalized)).not.toThrow();
  });

  it("resolves CSS custom properties with real family names plus fallback stacks and ligature flags", () => {
    const settings = {
      ...DEFAULT_STUDIO_TYPOGRAPHY,
      uiFont: "IBM Plex Sans",
      uiFontSize: "compact" as const,
      chatFont: "Kaiti SC",
      chatFontSize: 17,
      chatLineHeight: "relaxed" as const,
      codeFont: "IBM Plex Mono",
      codeFontSize: 15,
      codeLineHeight: "compact" as const,
    };

    const vars = resolveStudioTypographyCssVars(settings);
    expect(vars["--gs-font-ui"]).toBe(buildFontFamilyStack("IBM Plex Sans", "ui"));
    expect(vars["--gs-font-ui"]).toMatch(/^"IBM Plex Sans"/);
    expect(vars["--gs-font-ui"]).not.toContain("GS ");
    expect(vars["--gs-font-chat"]).toMatch(/^"Kaiti SC"/);
    expect(vars["--gs-font-mono"]).toMatch(/^"IBM Plex Mono"/);
    expect(resolveCodeFontFeatures("JetBrains Mono").ligatures).toBe("contextual");
    expect(resolveCodeFontFeatures("IBM Plex Mono").ligatures).toBe("none");

    applyStudioTypographyAttributes(document.documentElement, settings);
    expect(document.documentElement.dataset.uiFont).toBe("IBM Plex Sans");
    expect(document.documentElement.dataset.chatFont).toBe("Kaiti SC");
    expect(document.documentElement.dataset.codeFont).toBe("IBM Plex Mono");
    expect(document.documentElement.style.getPropertyValue("--gs-ui-font-size")).toBe("13px");
    expect(document.documentElement.style.getPropertyValue("--gs-chat-font-size")).toBe("17px");
    expect(document.documentElement.style.getPropertyValue("--gs-code-font-size")).toBe("15px");
  });

  it("groups and deduplicates open-source vs system fonts across domains", () => {
    const sys = [
      { family: "Inter", source: "system" as const, category: "sans" as const, monospace: false },
      { family: "PingFang SC", source: "system" as const, category: "sans" as const, monospace: false },
      { family: "Menlo", source: "system" as const, category: "mono" as const, monospace: true },
    ];
    const uiGroups = buildGroupedFontOptions("ui", sys, "Geist");
    expect(uiGroups.map((g) => g.label)).toEqual(["开源字体", "系统字体"]);
    // Inter stays in open-source only (deduped out of system)
    expect(uiGroups[1]!.options.some((o) => o.family === "Inter")).toBe(false);
    expect(uiGroups[1]!.options.some((o) => o.family === "PingFang SC")).toBe(true);

    const codeGroups = buildGroupedFontOptions("code", sys, "JetBrains Mono");
    expect(codeGroups[0]!.label).toBe("开源等宽字体");
    expect(codeGroups[1]!.label).toBe("系统等宽字体");
    expect(codeGroups[1]!.options.some((o) => o.family === "Menlo")).toBe(true);
  });
});

describe("2. Offline Fonts & CSS Token Contracts (Zero GS Aliases)", () => {
  it("bundles 38 self-hosted real-name @font-face families in fonts.css with zero external URLs and zero GS aliases", () => {
    const fontsCss = fs.readFileSync(path.join(WEB_ROOT, "src/styles/fonts.css"), "utf8");

    expect(fontsCss).not.toMatch(/https?:\/\//i);
    expect(fontsCss).not.toMatch(/"GS\s+/);
    expect(fontsCss).toContain("font-display: swap");
    expect(fontsCss).toContain("unicode-range:");

    for (const entry of OPEN_SOURCE_FONT_CATALOG) {
      expect(
        fontsCss,
        `fonts.css must declare "${entry.family}"`,
      ).toContain(`font-family: "${entry.family}";`);
    }
  });

  it("uses real font names without GS prefixes in index.css tokens", () => {
    const indexCss = fs.readFileSync(path.join(WEB_ROOT, "src/index.css"), "utf8");
    expect(indexCss).not.toMatch(/"GS\s+(Geist|Inter|JetBrains Mono|Plus Jakarta Sans|IBM Plex|Source Serif|Fira Code)/);
    expect(indexCss).toContain('--gs-font-ui: "Geist", "Inter"');
    expect(indexCss).toContain('--gs-font-mono: "JetBrains Mono"');
    expect(indexCss).toContain("--font-sans: var(--gs-font-ui)");
    expect(indexCss).toContain("--font-mono: var(--gs-font-mono)");
  });
});

describe("3. Settings FontPickerSelect Search, Grouping, Preview, Persistence & Reset", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetRuntimeSystemFontsCacheForTests();
    vi.stubGlobal("WebSocket", MockWebSocket);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    resetRuntimeSystemFontsCacheForTests();
    delete document.documentElement.dataset.uiFont;
    delete document.documentElement.dataset.uiFontSize;
    delete document.documentElement.dataset.chatFont;
    delete document.documentElement.dataset.codeFont;
    document.documentElement.removeAttribute("style");
  });

  it("opens grouped searchable font dropdowns, renders options in own font, applies immediately, persists across remount, and resets cleanly", async () => {
    installMockBackend();
    const user = userEvent.setup();
    const view = render(<App />);

    await user.click(await screen.findByTestId("account-menu-trigger"));
    const menu = await screen.findByTestId("account-menu-popover");
    await user.click(within(menu).getByTestId("nav-settings"));

    const settingsView = await screen.findByTestId("studio-settings-view", {}, { timeout: 5000 });
    await user.click(await screen.findByTestId("settings-nav-appearance", {}, { timeout: 5000 }));
    const typoCard = await within(settingsView).findByTestId("settings-typography-card", {}, { timeout: 5000 });
    expect(typoCard).toBeInTheDocument();
    expect(settingsView.querySelectorAll("select")).toHaveLength(0);

    // 1) Open UI font dropdown -> verify groups, search, and own-font preview
    const uiFontTrigger = within(typoCard).getByTestId("settings-ui-font-select");
    await user.click(uiFontTrigger);
    const uiListbox = await screen.findByTestId("settings-ui-font-select-listbox");
    expect(within(uiListbox).getByRole("group", { name: /开源字体/ })).toBeInTheDocument();
    await waitFor(() => {
      expect(within(uiListbox).getByRole("group", { name: /系统字体/ })).toBeInTheDocument();
    });

    const uiSearch = within(uiListbox).getByTestId("settings-ui-font-select-search");
    await user.type(uiSearch, "PingFang");
    const pingFangOpt = await within(uiListbox).findByRole("option", { name: /PingFang SC/ });
    expect(pingFangOpt).toHaveAttribute("data-value", "PingFang SC");
    expect(pingFangOpt.querySelector("span")?.getAttribute("style")).toContain("PingFang SC");
    await user.click(pingFangOpt);

    expect(document.documentElement.dataset.uiFont).toBe("PingFang SC");
    expect(document.documentElement.style.getPropertyValue("--gs-font-ui")).toMatch(/^"PingFang SC"/);

    // 2) Open Chat font dropdown -> verify Escape closes without changing selection
    const chatFontTrigger = within(typoCard).getByTestId("settings-chat-font-select");
    await user.click(chatFontTrigger);
    const chatListbox = await screen.findByTestId("settings-chat-font-select-listbox");
    await user.keyboard("{Escape}");
    expect(screen.queryByTestId("settings-chat-font-select-listbox")).toBeNull();
    expect(document.documentElement.dataset.chatFont).toBe("Geist");

    await user.click(chatFontTrigger);
    const chatListbox2 = await screen.findByTestId("settings-chat-font-select-listbox");
    await user.type(within(chatListbox2).getByTestId("settings-chat-font-select-search"), "Lora");
    await user.click(await within(chatListbox2).findByRole("option", { name: /^Lora/ }));
    expect(document.documentElement.dataset.chatFont).toBe("Lora");

    // 3) Open Code font dropdown -> verify monospace grouping & select Menlo
    const codeFontTrigger = within(typoCard).getByTestId("settings-code-font-select");
    await user.click(codeFontTrigger);
    const codeListbox = await screen.findByTestId("settings-code-font-select-listbox");
    expect(within(codeListbox).getByRole("group", { name: /开源等宽字体/ })).toBeInTheDocument();
    expect(within(codeListbox).getByRole("group", { name: /系统等宽字体/ })).toBeInTheDocument();
    await user.type(within(codeListbox).getByTestId("settings-code-font-select-search"), "Menlo");
    await user.click(await within(codeListbox).findByRole("option", { name: /Menlo/ }));
    expect(document.documentElement.dataset.codeFont).toBe("Menlo");

    // 4) Persistence across remount
    const saved = JSON.parse(window.localStorage.getItem(STUDIO_TYPOGRAPHY_STORAGE_KEY)!);
    expect(saved).toMatchObject({
      uiFont: "PingFang SC",
      chatFont: "Lora",
      codeFont: "Menlo",
    });

    view.unmount();
    document.documentElement.removeAttribute("style");
    delete document.documentElement.dataset.uiFont;
    delete document.documentElement.dataset.chatFont;
    delete document.documentElement.dataset.codeFont;

    render(<App />);
    await waitFor(() => {
      expect(document.documentElement.dataset.uiFont).toBe("PingFang SC");
      expect(document.documentElement.dataset.chatFont).toBe("Lora");
      expect(document.documentElement.dataset.codeFont).toBe("Menlo");
    });

    // 5) Reset restores real default names
    await user.click(await screen.findByTestId("account-menu-trigger"));
    await user.click(within(await screen.findByTestId("account-menu-popover")).getByTestId("nav-settings"));
    const reopened = await screen.findByTestId("studio-settings-view", {}, { timeout: 5000 });
    await user.click(await screen.findByTestId("settings-nav-appearance", {}, { timeout: 5000 }));
    await user.click(await within(reopened).findByTestId("settings-typography-reset-button", {}, { timeout: 5000 }));

    await waitFor(() => {
      expect(document.documentElement.dataset.uiFont).toBe("Geist");
      expect(document.documentElement.dataset.chatFont).toBe("Geist");
      expect(document.documentElement.dataset.codeFont).toBe("JetBrains Mono");
    });

    void chatListbox;
  });
});

describe("4. Markdown & Chat Surface Font Scoping", () => {
  it("applies gs-chat-prose on chat surface and gs-code-block-pre on fenced code blocks", () => {
    const md = [
      "你好 **GameStudio**，这里测试中英文混排 `inlineToken`。",
      "",
      "```ts",
      "export function demo(x: number): number {",
      "  return x * 2;",
      "}",
      "```",
    ].join("\n");

    const { container } = render(
      <MarkdownContent content={md} context={{ surface: "chat", projectId: null }} />,
    );
    const root = container.querySelector(".studio-markdown") as HTMLElement;
    expect(root.className).toContain("gs-chat-prose");
    const pre = screen.getByTestId("markdown-code-block").querySelector("pre");
    expect(pre!.className).toContain("gs-code-block-pre");
  });
});
