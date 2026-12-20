import fs from "node:fs";
import path from "node:path";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_MODEL_FALLBACK_POLICY } from "@gamestudio/protocol";
import { App } from "../src/App";
import { MarkdownContent } from "../src/components/MarkdownContent";
import {
  CHAT_FONT_PRESETS,
  CHAT_FONT_SIZE_OPTIONS,
  CHAT_LINE_HEIGHT_OPTIONS,
  CODE_FONT_PRESETS,
  CODE_FONT_SIZE_OPTIONS,
  CODE_LINE_HEIGHT_OPTIONS,
  DEFAULT_STUDIO_TYPOGRAPHY,
  STUDIO_TYPOGRAPHY_STORAGE_KEY,
  UI_FONT_PRESETS,
  UI_FONT_SIZE_OPTIONS,
  applyStudioTypographyAttributes,
  getChatFontPreset,
  getCodeFontPreset,
  getUiFontPreset,
  isDefaultStudioTypography,
  normalizeStudioTypography,
  persistStudioTypography,
  readInitialStudioTypography,
  resolveStudioTypographyCssVars,
} from "../src/lib/typography";
import { selectStudioOption } from "./helpers/select-helper";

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

describe("1. Typography Model, Presets, Fallback & Storage Persistence (TDD)", () => {
  afterEach(() => {
    delete document.documentElement.dataset.uiFont;
    delete document.documentElement.dataset.uiFontSize;
    delete document.documentElement.dataset.chatFont;
    delete document.documentElement.dataset.codeFont;
    document.documentElement.removeAttribute("style");
  });

  it("defines 5 UI, 6 Chat, and 5 Code presets with unique IDs, descriptions, and safe generic fallbacks", () => {
    expect(UI_FONT_PRESETS).toHaveLength(5);
    expect(CHAT_FONT_PRESETS).toHaveLength(6);
    expect(CODE_FONT_PRESETS).toHaveLength(5);

    expect(new Set(UI_FONT_PRESETS.map((p) => p.id)).size).toBe(5);
    expect(new Set(CHAT_FONT_PRESETS.map((p) => p.id)).size).toBe(6);
    expect(new Set(CODE_FONT_PRESETS.map((p) => p.id)).size).toBe(5);

    for (const preset of UI_FONT_PRESETS) {
      expect(preset.label.trim().length).toBeGreaterThan(0);
      expect(preset.hint.trim().length).toBeGreaterThan(0);
      expect(preset.fontFamily).toMatch(/\bsans-serif\s*$/);
    }
    for (const preset of CHAT_FONT_PRESETS) {
      expect(preset.label.trim().length).toBeGreaterThan(0);
      expect(preset.hint.trim().length).toBeGreaterThan(0);
      expect(preset.fontFamily).toMatch(/\b(sans-serif|serif)\s*$/);
    }
    for (const preset of CODE_FONT_PRESETS) {
      expect(preset.label.trim().length).toBeGreaterThan(0);
      expect(preset.hint.trim().length).toBeGreaterThan(0);
      expect(preset.fontFamily).toMatch(/\bmonospace\s*$/);
    }

    expect(DEFAULT_STUDIO_TYPOGRAPHY).toEqual({
      uiFont: "studio-sans",
      uiFontSize: "default",
      chatFont: "studio-reading",
      chatFontSize: 14,
      chatLineHeight: "default",
      codeFont: "jetbrains-mono",
      codeFontSize: 13,
      codeLineHeight: "default",
    });
    expect(isDefaultStudioTypography(DEFAULT_STUDIO_TYPOGRAPHY)).toBe(true);
    expect(UI_FONT_SIZE_OPTIONS.length).toBeGreaterThanOrEqual(3);
    expect(CHAT_FONT_SIZE_OPTIONS.length).toBeGreaterThanOrEqual(4);
    expect(CHAT_LINE_HEIGHT_OPTIONS.length).toBeGreaterThanOrEqual(3);
    expect(CODE_FONT_SIZE_OPTIONS.length).toBeGreaterThanOrEqual(4);
    expect(CODE_LINE_HEIGHT_OPTIONS.length).toBeGreaterThanOrEqual(3);
  });

  it("normalizes corrupt/unknown inputs and clamps font sizes safely", () => {
    expect(normalizeStudioTypography(null)).toEqual(DEFAULT_STUDIO_TYPOGRAPHY);
    expect(normalizeStudioTypography(undefined)).toEqual(DEFAULT_STUDIO_TYPOGRAPHY);
    expect(normalizeStudioTypography("bad")).toEqual(DEFAULT_STUDIO_TYPOGRAPHY);

    const normalized = normalizeStudioTypography({
      uiFont: "nonexistent-ui",
      uiFontSize: "giant",
      chatFont: "editorial-serif",
      chatFontSize: 99,
      chatLineHeight: "broken",
      codeFont: "fira-code",
      codeFontSize: 4,
      codeLineHeight: "relaxed",
    });

    expect(normalized).toEqual({
      uiFont: "studio-sans",
      uiFontSize: "default",
      chatFont: "editorial-serif",
      chatFontSize: 18,
      chatLineHeight: "default",
      codeFont: "fira-code",
      codeFontSize: 11,
      codeLineHeight: "relaxed",
    });

    expect(
      normalizeStudioTypography({
        chatFontSize: Number.NaN,
        codeFontSize: Number.POSITIVE_INFINITY,
      }),
    ).toEqual(DEFAULT_STUDIO_TYPOGRAPHY);
  });

  it("persists and restores typography settings cleanly with corrupt/throwing storage fallbacks", () => {
    const storage = makeMemoryStorage();
    expect(readInitialStudioTypography(storage)).toEqual(DEFAULT_STUDIO_TYPOGRAPHY);

    const custom = {
      ...DEFAULT_STUDIO_TYPOGRAPHY,
      uiFont: "humanist-sans" as const,
      uiFontSize: "comfortable" as const,
      chatFont: "editorial-serif" as const,
      chatFontSize: 16,
      chatLineHeight: "relaxed" as const,
      codeFont: "fira-code" as const,
      codeFontSize: 14,
      codeLineHeight: "compact" as const,
    };
    persistStudioTypography(storage, custom);
    expect(storage.getItem(STUDIO_TYPOGRAPHY_STORAGE_KEY)).toBeTruthy();
    expect(readInitialStudioTypography(storage)).toEqual(custom);
    expect(isDefaultStudioTypography(custom)).toBe(false);

    // Corrupt JSON falls back cleanly
    storage.setItem(STUDIO_TYPOGRAPHY_STORAGE_KEY, "{not-valid-json");
    expect(readInitialStudioTypography(storage)).toEqual(DEFAULT_STUDIO_TYPOGRAPHY);

    // Throwing storage never crashes
    const brokenStorage = {
      getItem() {
        throw new Error("Quota/Privacy blocked");
      },
      setItem() {
        throw new Error("QuotaExceededError");
      },
    };
    expect(readInitialStudioTypography(brokenStorage)).toEqual(DEFAULT_STUDIO_TYPOGRAPHY);
    expect(() => persistStudioTypography(brokenStorage, custom)).not.toThrow();
  });

  it("resolves independent CSS custom properties and applies DOM attributes cleanly", () => {
    const settings = {
      ...DEFAULT_STUDIO_TYPOGRAPHY,
      uiFont: "tech-plex" as const,
      uiFontSize: "compact" as const,
      chatFont: "calligraphic-kai" as const,
      chatFontSize: 17,
      chatLineHeight: "relaxed" as const,
      codeFont: "ibm-plex-mono" as const,
      codeFontSize: 15,
      codeLineHeight: "compact" as const,
    };

    const vars = resolveStudioTypographyCssVars(settings);
    expect(vars["--gs-font-ui"]).toBe(getUiFontPreset("tech-plex").fontFamily);
    expect(vars["--gs-font-chat"]).toBe(getChatFontPreset("calligraphic-kai").fontFamily);
    expect(vars["--gs-font-mono"]).toBe(getCodeFontPreset("ibm-plex-mono").fontFamily);
    expect(vars["--gs-ui-font-size"]).toBe("13px");
    expect(vars["--gs-chat-font-size"]).toBe("17px");
    expect(vars["--gs-chat-line-height"]).toBe("1.88");
    expect(vars["--gs-code-font-size"]).toBe("15px");
    expect(vars["--gs-code-line-height"]).toBe("1.48");

    applyStudioTypographyAttributes(document.documentElement, settings);
    expect(document.documentElement.dataset.uiFont).toBe("tech-plex");
    expect(document.documentElement.dataset.uiFontSize).toBe("compact");
    expect(document.documentElement.dataset.chatFont).toBe("calligraphic-kai");
    expect(document.documentElement.dataset.codeFont).toBe("ibm-plex-mono");
    expect(document.documentElement.style.getPropertyValue("--gs-font-ui")).toContain(
      "GS IBM Plex Sans",
    );
    expect(document.documentElement.style.getPropertyValue("--gs-font-chat")).toContain(
      "Kaiti",
    );
    expect(document.documentElement.style.getPropertyValue("--gs-font-mono")).toContain(
      "GS IBM Plex Mono",
    );
  });
});

describe("2. Offline Fonts & CSS Token Contracts", () => {
  it("bundles 7 self-hosted @font-face families in fonts.css with font-display swap, size-adjust, unicode-range, and zero external URLs", () => {
    const fontsCssPath = path.join(WEB_ROOT, "src/styles/fonts.css");
    expect(fs.existsSync(fontsCssPath)).toBe(true);
    const fontsCss = fs.readFileSync(fontsCssPath, "utf8");

    expect(fontsCss).not.toMatch(/https?:\/\//i);
    expect(fontsCss).toContain("font-display: swap");
    expect(fontsCss).toContain("unicode-range:");
    expect(fontsCss).toContain("size-adjust:");

    for (const family of [
      '"GS Geist"',
      '"GS Inter"',
      '"GS Plus Jakarta Sans"',
      '"GS IBM Plex Sans"',
      '"GS Source Serif 4"',
      '"GS JetBrains Mono"',
      '"GS Fira Code"',
      '"GS IBM Plex Mono"',
    ]) {
      expect(fontsCss, `fonts.css must declare ${family}`).toContain(family);
    }
  });

  it("wires --gs-font-* tokens, Tailwind font bridges, prose classes, and mobile optical scaling in index.css & mobile-app.css", () => {
    const indexCss = fs.readFileSync(path.join(WEB_ROOT, "src/index.css"), "utf8");
    const mobileCss = fs.readFileSync(path.join(WEB_ROOT, "src/styles/mobile-app.css"), "utf8");

    for (const token of [
      "--gs-font-ui",
      "--gs-font-chat",
      "--gs-font-mono",
      "--gs-ui-font-size",
      "--gs-ui-font-size-effective",
      "--gs-chat-font-size",
      "--gs-chat-font-size-effective",
      "--gs-chat-line-height",
      "--gs-code-font-size",
      "--gs-code-font-size-effective",
      "--gs-code-line-height",
      "--font-sans: var(--gs-font-ui)",
      "--font-mono: var(--gs-font-mono)",
      "--default-mono-font-family: var(--gs-font-mono)",
      ".gs-chat-prose",
      ".gs-chat-prose-compact",
      ".gs-chat-input",
      ".gs-code-block-pre",
    ]) {
      expect(indexCss, `index.css must contain ${token}`).toContain(token);
    }

    // Diff table should inherit --gs-font-mono instead of hardcoding a fixed monospace stack
    expect(indexCss).not.toMatch(/\.gs-diff-table\s*\{[^}]*ui-monospace/);

    // Mobile optical scaling block
    expect(indexCss).toMatch(/@media\s*\(max-width:\s*639px\)/);
    expect(indexCss).toContain("calc(var(--gs-ui-font-size, 14px) + 1px)");
    expect(indexCss).toContain("calc(var(--gs-chat-font-size, 14px) + 1px)");
    expect(indexCss).toContain("max(16px, var(--gs-chat-font-size-effective))");

    // Mobile stylesheet remains strictly token-based with zero hex codes
    expect(mobileCss).toContain("--gs-");
    expect(mobileCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});

describe("3. Settings UI Integration, Independent Switching, Persistence & Footer Hygiene", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.stubGlobal("WebSocket", MockWebSocket);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    delete document.documentElement.dataset.uiFont;
    delete document.documentElement.dataset.uiFontSize;
    delete document.documentElement.dataset.chatFont;
    delete document.documentElement.dataset.codeFont;
    document.documentElement.removeAttribute("style");
  });

  it("renders typography controls inside '外观与排版', switches UI/Chat/Code independently, persists across reload, and resets cleanly", async () => {
    installMockBackend();
    const user = userEvent.setup();
    const view = render(<App />);

    // Footer keeps strict收口: only account-menu-trigger + subscription-quota-trigger
    const sidebar = await screen.findByTestId("account-menu-trigger");
    const footerRoot = sidebar.closest("div")?.parentElement;
    expect(footerRoot).toBeTruthy();
    expect(
      within(footerRoot!).getByTestId("subscription-quota-trigger"),
    ).toBeInTheDocument();
    expect(within(footerRoot!).queryByTestId("settings-typography-card")).toBeNull();

    // Open settings via avatar menu
    await user.click(sidebar);
    const menu = await screen.findByTestId("account-menu-popover");
    await user.click(within(menu).getByTestId("nav-settings"));

    const settingsView = await screen.findByTestId("studio-settings-view");
    await user.click(within(settingsView).getByTestId("settings-nav-appearance"));
    const typoCard = within(settingsView).getByTestId("settings-typography-card");
    expect(typoCard).toBeInTheDocument();
    expect(settingsView.querySelectorAll("select")).toHaveLength(0);
    expect(within(typoCard).getByTestId("settings-typography-preview")).toBeInTheDocument();

    const uiFontSelect = within(typoCard).getByTestId("settings-ui-font-select");
    const uiSizeSelect = within(typoCard).getByTestId("settings-ui-font-size-select");
    const chatFontSelect = within(typoCard).getByTestId("settings-chat-font-select");
    const chatSizeSelect = within(typoCard).getByTestId("settings-chat-font-size-select");
    const chatLhSelect = within(typoCard).getByTestId("settings-chat-line-height-select");
    const codeFontSelect = within(typoCard).getByTestId("settings-code-font-select");
    const codeSizeSelect = within(typoCard).getByTestId("settings-code-font-size-select");
    const codeLhSelect = within(typoCard).getByTestId("settings-code-line-height-select");

    // 1) Change UI font only -> Chat & Code stay at defaults
    await selectStudioOption(user, uiFontSelect, "humanist-sans");
    await selectStudioOption(user, uiSizeSelect, "comfortable");
    expect(document.documentElement.style.getPropertyValue("--gs-font-ui")).toContain(
      "GS Plus Jakarta Sans",
    );
    expect(document.documentElement.style.getPropertyValue("--gs-ui-font-size")).toBe("15px");
    expect(document.documentElement.style.getPropertyValue("--gs-font-chat")).toContain(
      "GS Geist",
    );
    expect(document.documentElement.style.getPropertyValue("--gs-font-mono")).toContain(
      "GS JetBrains Mono",
    );

    // 2) Change Chat font only -> UI & Code stay untouched
    await selectStudioOption(user, chatFontSelect, "editorial-serif");
    await selectStudioOption(user, chatSizeSelect, "16");
    await selectStudioOption(user, chatLhSelect, "relaxed");
    expect(document.documentElement.style.getPropertyValue("--gs-font-ui")).toContain(
      "GS Plus Jakarta Sans",
    );
    expect(document.documentElement.style.getPropertyValue("--gs-font-chat")).toContain(
      "GS Source Serif 4",
    );
    expect(document.documentElement.style.getPropertyValue("--gs-chat-font-size")).toBe("16px");
    expect(document.documentElement.style.getPropertyValue("--gs-chat-line-height")).toBe("1.88");
    expect(document.documentElement.style.getPropertyValue("--gs-font-mono")).toContain(
      "GS JetBrains Mono",
    );

    // 3) Change Code font only -> UI & Chat stay untouched
    await selectStudioOption(user, codeFontSelect, "fira-code");
    await selectStudioOption(user, codeSizeSelect, "14");
    await selectStudioOption(user, codeLhSelect, "relaxed");
    expect(document.documentElement.style.getPropertyValue("--gs-font-mono")).toContain(
      "GS Fira Code",
    );
    expect(document.documentElement.style.getPropertyValue("--gs-code-font-size")).toBe("14px");
    expect(document.documentElement.style.getPropertyValue("--gs-code-line-height")).toBe("1.78");
    expect(document.documentElement.style.getPropertyValue("--gs-font-ui")).toContain(
      "GS Plus Jakarta Sans",
    );
    expect(document.documentElement.style.getPropertyValue("--gs-font-chat")).toContain(
      "GS Source Serif 4",
    );

    // Verify localStorage persistence
    const savedRaw = window.localStorage.getItem(STUDIO_TYPOGRAPHY_STORAGE_KEY);
    expect(savedRaw).toBeTruthy();
    expect(JSON.parse(savedRaw!)).toEqual({
      uiFont: "humanist-sans",
      uiFontSize: "comfortable",
      chatFont: "editorial-serif",
      chatFontSize: 16,
      chatLineHeight: "relaxed",
      codeFont: "fira-code",
      codeFontSize: 14,
      codeLineHeight: "relaxed",
    });

    // Simulate page reload by unmounting and remounting <App />
    view.unmount();
    document.documentElement.removeAttribute("style");
    delete document.documentElement.dataset.uiFont;
    delete document.documentElement.dataset.chatFont;
    delete document.documentElement.dataset.codeFont;

    render(<App />);
    await waitFor(() => {
      expect(document.documentElement.dataset.uiFont).toBe("humanist-sans");
      expect(document.documentElement.dataset.chatFont).toBe("editorial-serif");
      expect(document.documentElement.dataset.codeFont).toBe("fira-code");
    });
    expect(document.documentElement.style.getPropertyValue("--gs-font-ui")).toContain(
      "GS Plus Jakarta Sans",
    );
    expect(document.documentElement.style.getPropertyValue("--gs-font-chat")).toContain(
      "GS Source Serif 4",
    );
    expect(document.documentElement.style.getPropertyValue("--gs-font-mono")).toContain(
      "GS Fira Code",
    );

    // Reopen settings and verify reset restores defaults
    await user.click(await screen.findByTestId("account-menu-trigger"));
    const reopenedMenu = await screen.findByTestId("account-menu-popover");
    await user.click(within(reopenedMenu).getByTestId("nav-settings"));
    const reopenedSettings = await screen.findByTestId("studio-settings-view");
    await user.click(
      within(reopenedSettings).getByTestId("settings-nav-appearance"),
    );
    const resetBtn = within(reopenedSettings).getByTestId(
      "settings-typography-reset-button",
    );
    await user.click(resetBtn);

    await waitFor(() => {
      expect(document.documentElement.dataset.uiFont).toBe("studio-sans");
      expect(document.documentElement.dataset.chatFont).toBe("studio-reading");
      expect(document.documentElement.dataset.codeFont).toBe("jetbrains-mono");
    });
  });
});

describe("4. Markdown & Chat Surface Font Scoping", () => {
  it("applies gs-chat-prose on chat surface and gs-code-block-pre on fenced code blocks", () => {
    const md = [
      "你好 **GameStudio**，这里测试中英文混排 `inlineToken` 与长路径 `apps/server/src/http/routes/very-long-unbroken-module-name.ts`。",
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
    expect(root).toBeTruthy();
    expect(root).toHaveAttribute("data-markdown-surface", "chat");
    expect(root.className).toContain("gs-chat-prose");

    const inlineCode = screen.getByText("inlineToken");
    expect(inlineCode.tagName).toBe("CODE");
    expect(inlineCode.className).toContain("font-mono");
    expect(inlineCode.className).toContain("whitespace-nowrap");
    expect(inlineCode.className).not.toContain("break-all");

    const longInlineCode = screen.getByText(
      "apps/server/src/http/routes/very-long-unbroken-module-name.ts",
    );
    expect(longInlineCode.className).toContain("[overflow-wrap:anywhere]");

    const codeBlock = screen.getByTestId("markdown-code-block");
    const pre = codeBlock.querySelector("pre");
    expect(pre).toBeTruthy();
    expect(pre!.className).toContain("gs-code-block-pre");
    expect(pre!.className).toContain("font-mono");
  });
});
