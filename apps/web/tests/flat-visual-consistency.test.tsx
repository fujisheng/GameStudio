import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { STUDIO_PALETTES } from "../src/lib/palettes";
import {
  applyStudioThemeAttributes,
  getFlatButtonClass,
  getFlatControlSizeClass,
  type StudioThemeMode,
} from "../src/lib/theme-tokens";
import {
  computeSelectPopoverPosition,
  findNextEnabledOptionIndex,
  findTypeaheadOptionIndex,
  normalizeSelectOptions,
  resolveSelectedOptionLabel,
  type StudioSelectOptionOrGroup,
} from "../src/lib/select-controls";
import { StudioSelect } from "../src/components/ui/StudioSelect";

const WEB_ROOT = path.resolve(__dirname, "..");
const COMPONENTS_DIR = path.join(WEB_ROOT, "src/components");
const PLUGINS_DIR = path.join(WEB_ROOT, "src/lib/plugins");

function walkTsxFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkTsxFiles(full));
    } else if (entry.name.endsWith(".tsx")) {
      results.push(full);
    }
  }
  return results.sort();
}

function extractCssBlock(css: string, selector: string): string {
  const idx = css.indexOf(selector);
  if (idx < 0) return "";
  const openIdx = css.indexOf("{", idx);
  if (openIdx < 0) return "";
  let depth = 0;
  for (let i = openIdx; i < css.length; i += 1) {
    if (css[i] === "{") depth += 1;
    else if (css[i] === "}") {
      depth -= 1;
      if (depth === 0) {
        return css.slice(openIdx + 1, i);
      }
    }
  }
  return "";
}

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.palette;
  document.documentElement.classList.remove("dark");
});

describe("1. Select Pure Logic (Normalization, Navigation, Typeahead, Viewport Flip)", () => {
  it("normalizes flat & grouped options, deduplicates values, and preserves unknown saved values", () => {
    const items: StudioSelectOptionOrGroup[] = [
      { value: "", label: "CLI 默认" },
      {
        label: "Google AI Plan",
        options: [
          { value: "google-ai-plan/gemini-4-neon", label: "Gemini 4 Neon" },
          { value: "google-ai-plan/gemini-4-neon", label: "Duplicate Neon" },
        ],
      },
      {
        label: "OpenCode Go",
        options: [
          { value: "opencode-go/qwen3.8-max", label: "Qwen3.8 Max" },
        ],
      },
    ];

    const normalized = normalizeSelectOptions(items, {
      currentValue: "offline-custom/my-saved-model",
      preserveUnknownValue: true,
    });

    expect(normalized.flatOptions.map((o) => o.value)).toEqual([
      "",
      "offline-custom/my-saved-model",
      "google-ai-plan/gemini-4-neon",
      "opencode-go/qwen3.8-max",
    ]);
    expect(normalized.groups).toHaveLength(2);
    expect(normalized.groups[0]!.options).toHaveLength(1);
    expect(
      resolveSelectedOptionLabel(normalized.flatOptions, "offline-custom/my-saved-model", "请选择"),
    ).toBe("offline-custom/my-saved-model");
    expect(
      resolveSelectedOptionLabel(normalized.flatOptions, "google-ai-plan/gemini-4-neon", "请选择"),
    ).toBe("Gemini 4 Neon");
  });

  it("navigates enabled options cleanly while skipping disabled ones", () => {
    const opts = [
      { value: "a", label: "A", disabled: true },
      { value: "b", label: "B" },
      { value: "c", label: "C", disabled: true },
      { value: "d", label: "D" },
    ];

    expect(findNextEnabledOptionIndex(opts, -1, "next")).toBe(1);
    expect(findNextEnabledOptionIndex(opts, 1, "next")).toBe(3);
    expect(findNextEnabledOptionIndex(opts, 3, "next")).toBe(1);
    expect(findNextEnabledOptionIndex(opts, 1, "prev")).toBe(3);
    expect(findNextEnabledOptionIndex(opts, -1, "first")).toBe(1);
    expect(findNextEnabledOptionIndex(opts, -1, "last")).toBe(3);

    expect(
      findNextEnabledOptionIndex([{ value: "x", label: "X", disabled: true }], 0, "next"),
    ).toBe(-1);
  });

  it("matches typeahead by prefix first and falls back to substring", () => {
    const opts = [
      { value: "1", label: "OpenCode ACP" },
      { value: "2", label: "Antigravity ACP" },
      { value: "3", label: "Claude Code", disabled: true },
      { value: "4", label: "Codex CLI" },
    ];

    expect(findTypeaheadOptionIndex(opts, "an", 0)).toBe(1);
    expect(findTypeaheadOptionIndex(opts, "acp", 2)).toBe(0);
    expect(findTypeaheadOptionIndex(opts, "cl", 0)).toBe(3);
  });

  it("flips popover upward when bottom viewport space is tight and clamps horizontally", () => {
    const downPos = computeSelectPopoverPosition({
      triggerRect: { left: 100, right: 260, top: 120, bottom: 152, width: 160, height: 32 },
      viewportWidth: 1360,
      viewportHeight: 860,
      optionCount: 5,
    });
    expect(downPos.placement).toBe("bottom");
    expect(downPos.top).toBeGreaterThanOrEqual(156);
    expect(downPos.width).toBeGreaterThanOrEqual(160);

    const upPos = computeSelectPopoverPosition({
      triggerRect: { left: 1220, right: 1350, top: 760, bottom: 792, width: 130, height: 32 },
      viewportWidth: 1360,
      viewportHeight: 860,
      optionCount: 8,
    });
    expect(upPos.placement).toBe("top");
    expect(upPos.bottom).toBeGreaterThan(0);
    expect(upPos.left + upPos.width).toBeLessThanOrEqual(1360 - 8);
    expect(upPos.maxHeight).toBeLessThanOrEqual(320);
  });
});

describe("2. <StudioSelect /> Rendering, Portal Listbox, Keyboard & A11y", () => {
  it("renders a flat combobox trigger with StudioIcon chevron-down and grouped portal listbox", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    render(
      <StudioSelect
        testId="demo-select"
        ariaLabel="模型选择"
        value="google-ai-plan/gemini-4-neon"
        onChange={onChange}
        options={[
          { value: "", label: "CLI 默认" },
          {
            label: "Google AI Plan",
            options: [
              { value: "google-ai-plan/gemini-4-neon", label: "Gemini 4 Neon" },
              { value: "google-ai-plan/gemini-4-hydrogen", label: "Gemini 4 Hydrogen" },
            ],
          },
        ]}
      />,
    );

    const trigger = screen.getByTestId("demo-select");
    expect(trigger.tagName).toBe("BUTTON");
    expect(trigger).toHaveAttribute("role", "combobox");
    expect(trigger).toHaveAttribute("data-value", "google-ai-plan/gemini-4-neon");
    expect(trigger.querySelector('svg[data-studio-icon="chevron-down"]')).toBeTruthy();

    await user.click(trigger);

    const listbox = await screen.findByRole("listbox", { name: "模型选择" });
    expect(listbox).toBeInTheDocument();
    expect(within(listbox).getByRole("group", { name: "Google AI Plan" })).toBeInTheDocument();

    const selectedOpt = within(listbox).getByRole("option", { name: "Gemini 4 Neon" });
    expect(selectedOpt).toHaveAttribute("aria-selected", "true");
    expect(selectedOpt.querySelector('svg[data-studio-icon="check"]')).toBeTruthy();

    await user.click(within(listbox).getByRole("option", { name: "Gemini 4 Hydrogen" }));
    expect(onChange).toHaveBeenCalledWith("google-ai-plan/gemini-4-hydrogen");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("supports keyboard Arrow/Home/End/Enter/Escape and stops Escape propagation", async () => {
    const onChange = vi.fn();
    const parentKeyDown = vi.fn();

    render(
      <div onKeyDown={parentKeyDown}>
        <StudioSelect
          testId="kbd-select"
          ariaLabel="快捷键"
          value="enter"
          onChange={onChange}
          options={[
            { value: "enter", label: "Enter 发送" },
            { value: "mod_enter", label: "⌘/Ctrl + Enter 发送" },
          ]}
        />
      </div>,
    );

    const trigger = screen.getByTestId("kbd-select");
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "ArrowDown" });

    const listbox = await screen.findByRole("listbox");
    expect(listbox).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(parentKeyDown).not.toHaveBeenCalled();

    fireEvent.keyDown(trigger, { key: "Enter" });
    await screen.findByRole("listbox");
    fireEvent.keyDown(window, { key: "End" });
    fireEvent.keyDown(window, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("mod_enter");
  });

  it("blocks opening when disabled", async () => {
    const user = userEvent.setup();
    render(
      <StudioSelect
        testId="disabled-select"
        ariaLabel="禁用选择器"
        value="a"
        disabled
        onChange={vi.fn()}
        options={[{ value: "a", label: "A" }]}
      />,
    );
    const trigger = screen.getByTestId("disabled-select");
    expect(trigger).toBeDisabled();
    await user.click(trigger);
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("maintains theme and palette DOM attributes and flat control helper tokens across all 12 combinations", () => {
    const themes: StudioThemeMode[] = ["light", "dark"];
    for (const theme of themes) {
      for (const preset of STUDIO_PALETTES) {
        applyStudioThemeAttributes(document.documentElement, theme, preset.id);
        expect(document.documentElement.dataset.theme).toBe(theme);
        expect(document.documentElement.dataset.palette).toBe(preset.id);
      }
    }
    expect(getFlatButtonClass("primary")).toBe("gs-btn-primary");
    expect(getFlatButtonClass("danger")).toBe("gs-btn-danger");
    expect(getFlatButtonClass("warning")).toBe("gs-btn-warning");
    expect(getFlatButtonClass("success")).toBe("gs-btn-success");
    expect(getFlatControlSizeClass("sm")).toContain("h-7");
    expect(getFlatControlSizeClass("md")).toContain("h-8");
  });
});

describe("3. Flat CSS Token & Control Contract (index.css & mobile-app.css)", () => {
  const indexCss = fs.readFileSync(path.join(WEB_ROOT, "src/index.css"), "utf8");
  const mobileCss = fs.readFileSync(path.join(WEB_ROOT, "src/styles/mobile-app.css"), "utf8");

  it("defines unified flat select, checkbox, range, button, and scrim classes", () => {
    for (const cls of [
      ".gs-select-trigger",
      ".gs-select-popover",
      ".gs-select-option",
      ".gs-select-group-label",
      ".gs-checkbox",
      ".gs-range",
      ".gs-btn-danger",
      ".gs-btn-warning",
      ".gs-btn-success",
      ".gs-modal-scrim",
    ]) {
      expect(indexCss, `index.css should define ${cls}`).toContain(cls);
    }
  });

  it("eliminates heavy card/composer shadows, inner highlights, decorative gradients, and backdrop-filter blur", () => {
    const lightBlock = extractCssBlock(indexCss, 'html[data-theme="light"]');
    const darkBlock = extractCssBlock(indexCss, 'html[data-theme="dark"]');

    for (const block of [lightBlock, darkBlock]) {
      expect(block).toMatch(/--gs-shadow-card:\s*none;/);
      expect(block).toMatch(/--gs-shadow-card-hover:\s*none;/);
      expect(block).toMatch(/--gs-shadow-composer:\s*none;/);
      expect(block).toMatch(/--gs-inner-highlight:\s*transparent;/);
    }

    for (const cls of [".gs-topbar", ".gs-mobile-header", ".gs-mobile-tabbar"]) {
      const blk = extractCssBlock(indexCss, cls);
      expect(blk, `${cls} must not use backdrop-filter`).not.toContain("backdrop-filter");
    }

    const brandMarkBlock = extractCssBlock(indexCss, ".gs-brand-mark");
    expect(brandMarkBlock).not.toContain("linear-gradient");

    const loginStageBlock = extractCssBlock(indexCss, ".gs-login-stage");
    expect(loginStageBlock).not.toContain("radial-gradient");

    const coverBlock = extractCssBlock(indexCss, ".gs-cover-surface");
    expect(coverBlock).not.toContain("linear-gradient");

    const previewStageBlock = extractCssBlock(indexCss, ".gs-preview-stage");
    expect(previewStageBlock).not.toContain("radial-gradient");

    expect(mobileCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  it("disables horizontal feather mask on desktop vertical settings nav and uses gs-select-popover for device dropdown", () => {
    expect(indexCss).toMatch(
      /@media\s*\(min-width:\s*768px\)\s*\{[\s\S]*?\.gs-settings-nav\.gs-scroll-feather-x\s*\{[\s\S]*?mask-image:\s*none;/,
    );
    const previewView = fs.readFileSync(
      path.join(COMPONENTS_DIR, "ProjectPreviewView.tsx"),
      "utf8",
    );
    const dropdownIdx = previewView.indexOf('data-testid="preview-device-dropdown-menu"');
    expect(dropdownIdx).toBeGreaterThan(-1);
    const dropdownSnippet = previewView.slice(dropdownIdx, dropdownIdx + 320);
    expect(dropdownSnippet).toContain("gs-select-popover");
    expect(dropdownSnippet).not.toMatch(/\bgs-popover\b/);
  });
});

describe("4. Full-Site Zero Native <select>, Zero Hardcoded Colors, Zero Heavy Shadows Guard", () => {
  const tsxFiles = [
    ...walkTsxFiles(COMPONENTS_DIR),
    ...walkTsxFiles(PLUGINS_DIR),
  ].sort();

  it("has zero native <select> tags across every component in apps/web/src/components", () => {
    const violations: string[] = [];
    for (const file of tsxFiles) {
      const content = fs.readFileSync(file, "utf8");
      if (/<select\b/.test(content)) {
        violations.push(path.relative(WEB_ROOT, file));
      }
    }
    expect(violations).toEqual([]);
  });

  it("has zero hardcoded Tailwind palette color classes across every component", () => {
    const re =
      /\b(?:bg|text|border)-(?:slate|gray|zinc|indigo|cyan|sky|blue|violet|purple|emerald|green|amber|yellow|rose|red|orange|teal|pink)-\d{2,3}\b/;
    const violations: string[] = [];
    for (const file of tsxFiles) {
      const content = fs.readFileSync(file, "utf8");
      if (re.test(content)) {
        violations.push(path.relative(WEB_ROOT, file));
      }
    }
    expect(violations).toEqual([]);
  });

  it("has zero hardcoded hex colors in component TSX files", () => {
    const violations: string[] = [];
    for (const file of tsxFiles) {
      const content = fs.readFileSync(file, "utf8");
      const scrubbed = content.replace(/&#[0-9]+;/g, "").replace(/&#x[0-9a-fA-F]+;/g, "");
      if (/#[0-9a-fA-F]{3,8}\b/.test(scrubbed)) {
        violations.push(path.relative(WEB_ROOT, file));
      }
    }
    expect(violations).toEqual([]);
  });

  it("has zero backdrop-blur or heavy drop-shadow utilities across component TSX files", () => {
    const re = /\b(?:backdrop-blur(?:-[a-z0-9\[\]]+)?|shadow-(?:2xs|xs|sm|md|lg|xl|2xl))\b/;
    const violations: string[] = [];
    for (const file of tsxFiles) {
      const content = fs.readFileSync(file, "utf8");
      if (re.test(content)) {
        violations.push(path.relative(WEB_ROOT, file));
      }
    }
    expect(violations).toEqual([]);
  });
});
