import fs from "node:fs";
import path from "node:path";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MODEL_FALLBACK_POLICY,
  type ModelPoolConfig,
} from "@gamestudio/protocol";
import { CapabilityMatrixPanel } from "../src/components/settings/CapabilityMatrixPanel";
import { GlobalDispatchPreferencesSection } from "../src/components/settings/GlobalDispatchPreferencesSection";
import { SettingsSwitch } from "../src/components/settings/SettingsControls";
import { SkeletonGroup } from "../src/components/ui/Skeleton";

const WEB_ROOT = path.resolve(__dirname, "..");

afterEach(() => {
  cleanup();
});

describe("Settings viewport scroll-up collapse regression (sr-only containing block)", () => {
  it("keeps SettingsSwitch sr-only checkbox anchored inside a relative label", () => {
    render(
      <SettingsSwitch
        checked
        onChange={vi.fn()}
        testId="test-switch-input"
        ariaLabel="测试开关"
      />,
    );

    const input = screen.getByTestId("test-switch-input");
    const label = input.closest("label");

    expect(label).not.toBeNull();
    expect(label).toHaveClass("gs-switch-control");
    expect(label).toHaveClass("relative");
    expect(input).toHaveClass("sr-only");
    expect(input).toHaveClass("top-0");
    expect(input).toHaveClass("left-0");
  });

  it("contains all GlobalDispatchPreferencesSection switch inputs inside relative labels", async () => {
    const user = userEvent.setup();
    const emptyPool: ModelPoolConfig = {
      entries: [],
      preferredFamilies: [],
      customTags: [],
      dispatchBias: "balanced",
      pinnedCoordinator: null,
      newModelPolicy: "catalog_only",
    };
    render(
      <GlobalDispatchPreferencesSection
        modelPool={emptyPool}
        modelFallbackPolicy={{ ...DEFAULT_MODEL_FALLBACK_POLICY }}
        providers={[]}
        canManage
        onChangeModelPool={vi.fn()}
        onChangeFallbackPolicy={vi.fn()}
      />,
    );

    await user.click(screen.getByTestId("settings-global-dispatch-prefs-toggle"));
    for (const id of [
      "settings-failover-strict-floor",
      "settings-failover-upward-borrow",
      "settings-failover-prefer-same-cli",
      "settings-failover-cross-cli",
      "settings-failover-429-cooldown",
    ]) {
      const input = await screen.findByTestId(id);
      const label = input.closest("label");
      expect(label).not.toBeNull();
      expect(label).toHaveClass("gs-switch-control");
      expect(label).toHaveClass("relative");
      expect(input).toHaveClass("sr-only");
      expect(input).toHaveClass("top-0");
      expect(input).toHaveClass("left-0");
    }
  });

  it("keeps CapabilityMatrixPanel clean of bare sr-only checkboxes when sandbox bar is open", () => {
    const pool: ModelPoolConfig = {
      entries: [
        {
          providerId: "antigravity",
          modelId: "gemini-2.5-pro",
          cells: { text: "high", coding: "high" },
        },
      ],
      preferredFamilies: [],
      customTags: [],
      dispatchBias: "balanced",
      pinnedCoordinator: null,
      newModelPolicy: "catalog_only",
    };
    const { container } = render(
      <CapabilityMatrixPanel
        modelPool={pool}
        providers={[
          {
            id: "antigravity",
            displayName: "Antigravity",
            available: true,
            resolvedPath: null,
            version: "1.0.0",
            supportsHttpMcp: true,
            supportsStdioMcp: true,
            models: [{ id: "gemini-2.5-pro", name: "Gemini 2.5 Pro" }],
          },
        ]}
        modelFallbackPolicy={{ ...DEFAULT_MODEL_FALLBACK_POLICY }}
        canManage
        sandboxOpen
        onChangeModelPool={vi.fn()}
        onOpenPicker={vi.fn()}
      />,
    );
    const srCheckboxes = Array.from(
      container.querySelectorAll<HTMLInputElement>('input[type="checkbox"].sr-only'),
    );
    for (const input of srCheckboxes) {
      expect(input.closest("label")).toHaveClass("relative");
    }
  });

  it("declares position: relative on .gs-switch-control and .gs-main-canvas while keeping root overflow: hidden", () => {
    const indexCss = fs.readFileSync(path.join(WEB_ROOT, "src/index.css"), "utf8");

    expect(indexCss).toMatch(/\.gs-switch-control\s*\{[^}]*position:\s*relative\s*;/s);
    expect(indexCss).toMatch(/\.gs-main-canvas\s*\{[^}]*position:\s*relative\s*;/s);
    expect(indexCss).toMatch(/html,\s*body,\s*#root\s*\{[^}]*overflow:\s*hidden\s*;/s);
  });

  it("ensures global sr-only wrappers in QrPairingScanner, BoardView, and SkeletonGroup establish a relative containing block", () => {
    const qrSrc = fs.readFileSync(
      path.join(WEB_ROOT, "src/components/v3/pairing/QrPairingScanner.tsx"),
      "utf8",
    );
    expect(qrSrc).toMatch(
      /data-testid="login-pairing-qr-section"[\s\S]{0,160}className="[^"]*\brelative\b[^"]*"/,
    );

    const boardSrc = fs.readFileSync(
      path.join(WEB_ROOT, "src/components/BoardView.tsx"),
      "utf8",
    );
    expect(boardSrc).toMatch(
      /<div className="[^"]*\brelative\b[^"]*">\s*<label htmlFor="board-project-select" className="sr-only">/,
    );

    render(
      <SkeletonGroup testId="skeleton-group-test">
        <div>loading</div>
      </SkeletonGroup>,
    );
    expect(screen.getByTestId("skeleton-group-test")).toHaveClass("relative");
  });
});
