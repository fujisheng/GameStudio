import fs from "node:fs";
import path from "node:path";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MODEL_FALLBACK_POLICY,
  normalizeActivityRoutingConfig,
  normalizeCapabilityPoolsConfig,
} from "@gamestudio/protocol";
import { ActivityRoutingPanel } from "../src/components/settings/ActivityRoutingPanel";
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

  it("contains quick_assist custom-rule switch input inside a relative label in ActivityRoutingPanel", async () => {
    const user = userEvent.setup();
    render(
      <ActivityRoutingPanel
        providers={[]}
        providerSummaries={[]}
        catalogModels={[]}
        capabilityPools={normalizeCapabilityPoolsConfig({})}
        activityRouting={normalizeActivityRoutingConfig(
          {
            quick_assist: {
              enabled: true,
              defaultDifficulty: "low",
              allowedProviders: ["antigravity"],
            },
          },
          "custom",
        )}
        modelFallbackPolicy={{ ...DEFAULT_MODEL_FALLBACK_POLICY }}
        canManage
        onChangeActivityRouting={vi.fn()}
        onOpenSimulator={vi.fn()}
      />,
    );

    await user.click(screen.getByTestId("settings-activity-override-toggle-quick_assist"));
    const input = await screen.findByTestId("settings-activity-enabled-quick_assist");
    const label = input.closest("label");

    expect(label).not.toBeNull();
    expect(label).toHaveClass("gs-switch-control");
    expect(label).toHaveClass("relative");
    expect(input).toHaveClass("sr-only");
    expect(input).toHaveClass("top-0");
    expect(input).toHaveClass("left-0");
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
