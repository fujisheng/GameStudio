import fs from "node:fs";
import path from "node:path";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  AVATAR_TONE_IDS,
  USER_AVATAR_MAX_BYTES,
  type AvatarToneId,
  type User,
} from "@gamestudio/protocol";
import {
  V3_AVATAR_PRESETS,
  V3_BOT_AVATAR_PRESETS,
  V3_HUMAN_AVATAR_PRESETS,
} from "../src/lib/v3/avatar-presets";
import { PresetAvatar } from "../src/components/v3/avatar/PresetAvatar";
import { AvatarPickerModal } from "../src/components/v3/avatar/AvatarPickerModal";
import { ChatMemberAvatar } from "../src/components/v3/comm/ChatMemberAvatar";
import { UserAvatar } from "../src/components/UserAvatar";
import { MemberAvatar } from "../src/components/MemberAvatar";
import { AvatarPicker } from "../src/components/AvatarPicker";
import { api } from "../src/lib/api";

const WEB_ROOT = path.resolve(__dirname, "..");

const TEST_TONE_VARS: Record<AvatarToneId, [string, string, string]> = {
  slate: ["rgb(39, 45, 54)", "rgb(154, 181, 212)", "rgb(92, 127, 166)"],
  stone: ["rgb(42, 44, 49)", "rgb(197, 202, 212)", "rgb(110, 117, 130)"],
  sage: ["rgb(36, 45, 42)", "rgb(147, 186, 166)", "rgb(88, 133, 110)"],
  sand: ["rgb(47, 43, 37)", "rgb(203, 181, 148)", "rgb(143, 121, 88)"],
  dusk: ["rgb(44, 41, 50)", "rgb(183, 174, 201)", "rgb(120, 110, 142)"],
  iron: ["rgb(35, 37, 42)", "rgb(210, 214, 222)", "rgb(82, 88, 100)"],
};

function injectAvatarToneCssVars() {
  for (const tone of AVATAR_TONE_IDS) {
    const [bg, fg, mid] = TEST_TONE_VARS[tone];
    document.documentElement.style.setProperty(`--gs-avatar-${tone}-bg`, bg);
    document.documentElement.style.setProperty(`--gs-avatar-${tone}-fg`, fg);
    document.documentElement.style.setProperty(`--gs-avatar-${tone}-mid`, mid);
  }
}

function clearAvatarToneCssVars() {
  for (const tone of AVATAR_TONE_IDS) {
    document.documentElement.style.removeProperty(`--gs-avatar-${tone}-bg`);
    document.documentElement.style.removeProperty(`--gs-avatar-${tone}-fg`);
    document.documentElement.style.removeProperty(`--gs-avatar-${tone}-mid`);
  }
}

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: "user-1",
    username: "owner",
    displayName: "林策",
    role: "admin",
    isActive: true,
    avatarId: "h01",
    avatarTone: "slate",
    avatarUrl: null,
    createdAt: 1_700_000_000_000,
    ...overrides,
  };
}

describe("UI v3 24 geometric preset avatars", () => {
  beforeEach(() => {
    injectAvatarToneCssVars();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    clearAvatarToneCssVars();
  });

  it("defines 24 unique presets (12 bot + 12 human) and keeps source files free of hardcoded hex colors", () => {
    expect(V3_AVATAR_PRESETS).toHaveLength(24);
    expect(V3_BOT_AVATAR_PRESETS).toHaveLength(12);
    expect(V3_HUMAN_AVATAR_PRESETS).toHaveLength(12);

    expect(new Set(V3_AVATAR_PRESETS.map((p) => p.id)).size).toBe(24);
    expect(new Set(V3_AVATAR_PRESETS.map((p) => p.name)).size).toBe(24);
    expect(new Set(V3_AVATAR_PRESETS.map((p) => p.glyph.id)).size).toBe(24);

    for (const preset of V3_AVATAR_PRESETS) {
      expect(AVATAR_TONE_IDS).toContain(preset.defaultTone);
      expect(preset.glyph.shapes.length).toBeGreaterThan(0);
    }

    for (const rel of [
      "src/lib/v3/avatar-presets.ts",
      "src/components/v3/avatar/AvatarPickerModal.tsx",
    ]) {
      const content = fs.readFileSync(path.join(WEB_ROOT, rel), "utf8");
      expect(content, `${rel} must not contain hardcoded hex colors`).not.toMatch(
        /#[0-9a-fA-F]{3,8}\b/,
      );
      expect(content, `${rel} must reference --gs-avatar- variables`).toContain(
        "--gs-avatar-",
      );
    }
    const presetAvatarSrc = fs.readFileSync(
      path.join(WEB_ROOT, "src/components/v3/avatar/PresetAvatar.tsx"),
      "utf8",
    );
    expect(
      presetAvatarSrc,
      "src/components/v3/avatar/PresetAvatar.tsx must not contain hardcoded hex colors",
    ).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(presetAvatarSrc).toContain("getAvatarToneCssVars");
  });

  it("renders all 12 bot presets and all 12 human presets as circles with zero text glyphs", () => {
    for (const preset of V3_BOT_AVATAR_PRESETS) {
      const { unmount } = render(
        <PresetAvatar presetId={preset.id} size={36} testId={`avatar-${preset.id}`} />,
      );
      const el = screen.getByTestId(`avatar-${preset.id}`);
      expect(el.className, `${preset.id} rounded-full`).toContain("rounded-full");
      expect(el.className, `${preset.id} no rounded-[25%]`).not.toContain("rounded-[25%]");
      expect(el).toHaveAttribute("data-avatar-shape", "circle");
      const svg = el.querySelector("svg");
      expect(svg, preset.id).not.toBeNull();
      const frame = svg!.querySelector('[data-avatar-frame="bot"]');
      expect(frame, `${preset.id} bot frame circle`).not.toBeNull();
      expect(frame!.tagName.toLowerCase()).toBe("circle");
      expect(frame!.getAttribute("r")).toBe("19.5");
      expect(svg!.querySelector("rect[data-avatar-frame]")).toBeNull();
      expect(svg!.querySelector('[data-avatar-frame="human"]')).toBeNull();
      expect(svg!.querySelector("text")).toBeNull();
      expect(svg!.textContent).toBe("");
      expect(frame!.getAttribute("fill")).toContain("var(--gs-avatar-");
      unmount();
    }

    for (const preset of V3_HUMAN_AVATAR_PRESETS) {
      const { unmount } = render(
        <PresetAvatar presetId={preset.id} size={36} testId={`avatar-${preset.id}`} />,
      );
      const el = screen.getByTestId(`avatar-${preset.id}`);
      expect(el.className, `${preset.id} rounded-full`).toContain("rounded-full");
      expect(el).toHaveAttribute("data-avatar-shape", "circle");
      const svg = el.querySelector("svg");
      expect(svg, preset.id).not.toBeNull();
      const frame = svg!.querySelector('[data-avatar-frame="human"]');
      expect(frame, `${preset.id} human frame circle`).not.toBeNull();
      expect(frame!.tagName.toLowerCase()).toBe("circle");
      expect(svg!.querySelector('[data-avatar-frame="bot"]')).toBeNull();
      expect(svg!.querySelector("text")).toBeNull();
      expect(svg!.textContent).toBe("");
      expect(frame!.getAttribute("fill")).toContain("var(--gs-avatar-");
      unmount();
    }
  });

  it("supports tone override, lossless legacy ID mapping, and custom image fallback on error", () => {
    const { rerender } = render(
      <PresetAvatar presetId="b02" tone="sage" size={40} testId="override-avatar" />,
    );
    const el = screen.getByTestId("override-avatar");
    expect(el).toHaveAttribute("data-avatar-tone", "sage");
    expect(
      el.querySelector('[data-avatar-frame="bot"]')?.getAttribute("fill"),
    ).toContain("var(--gs-avatar-sage-bg");

    // Check legacy human preset-1..8 and bot-1..8 mappings
    for (let i = 1; i <= 8; i += 1) {
      const padded = String(i).padStart(2, "0");
      rerender(
        <PresetAvatar presetId={`preset-${i}`} size={36} testId="override-avatar" />,
      );
      expect(screen.getByTestId("override-avatar")).toHaveAttribute(
        "data-avatar-preset",
        `h${padded}`,
      );
      expect(
        screen.getByTestId("override-avatar").querySelector('[data-avatar-frame="human"]'),
      ).not.toBeNull();

      rerender(
        <PresetAvatar presetId={`bot-${i}`} size={36} testId="override-avatar" />,
      );
      expect(screen.getByTestId("override-avatar")).toHaveAttribute(
        "data-avatar-preset",
        `b${padded}`,
      );
      const botFrame = screen
        .getByTestId("override-avatar")
        .querySelector('[data-avatar-frame="bot"]');
      expect(botFrame).not.toBeNull();
      expect(botFrame?.tagName.toLowerCase()).toBe("circle");
      expect(botFrame?.getAttribute("r")).toBe("19.5");
    }

    // Custom image takes priority, falls back to geometric SVG on error
    rerender(
      <PresetAvatar
        presetId="h03"
        imageUrl="/api/users/u1/avatar?v=1"
        size={36}
        testId="override-avatar"
      />,
    );
    const img = screen.getByTestId("override-avatar").querySelector("img");
    expect(img).not.toBeNull();
    expect(screen.getByTestId("override-avatar")).toHaveAttribute("data-avatar-kind", "custom");

    fireEvent.error(img!);
    expect(screen.getByTestId("override-avatar")).toHaveAttribute("data-avatar-kind", "human");
    expect(screen.getByTestId("override-avatar")).toHaveAttribute("data-avatar-preset", "h03");
    expect(screen.getByTestId("override-avatar").querySelector("svg")).not.toBeNull();
  });

  it("delegates UserAvatar and MemberAvatar rendering to PresetAvatar with tone & customUrl support", () => {
    render(
      <>
        <UserAvatar
          user={makeUser({ avatarId: "h04", avatarTone: "sage" })}
          size="md"
          testId="ua-test"
        />
        <MemberAvatar
          kind="bot"
          avatar={{ presetId: "b08", tone: "dusk" }}
          displayName="星云"
          status="running"
          size="lg"
          testId="ma-bot-test"
        />
        <MemberAvatar
          kind="human"
          avatar={{ presetId: "h03", tone: "stone" }}
          displayName="林策"
          size="md"
          testId="ma-human-test"
        />
        <MemberAvatar
          kind="bot"
          avatar={{ presetId: "b02", customUrl: "/api/org/members/b2/avatar?v=9" }}
          displayName="周程序"
          size="md"
          testId="ma-custom-test"
        />
      </>,
    );

    const ua = screen.getByTestId("ua-test");
    expect(ua).toHaveAttribute("data-avatar-preset", "h04");
    expect(ua).toHaveAttribute("data-avatar-tone", "sage");
    expect(ua).toHaveAttribute("data-avatar-shape", "circle");
    expect(ua.className).toContain("rounded-full");
    expect(ua.querySelector('[data-avatar-frame="human"]')).not.toBeNull();

    const maBot = screen.getByTestId("ma-bot-test");
    expect(maBot).toHaveAttribute("data-avatar-kind", "bot");
    expect(maBot).toHaveAttribute("data-avatar-preset", "b08");
    expect(maBot).toHaveAttribute("data-avatar-tone", "dusk");
    expect(maBot).toHaveAttribute("data-avatar-shape", "circle");
    expect(maBot.className).toContain("rounded-full");
    expect(maBot.querySelector('[data-avatar-frame="bot"]')).not.toBeNull();
    expect(maBot.querySelector('[data-avatar-frame="bot"]')?.tagName.toLowerCase()).toBe("circle");
    expect(maBot.querySelector(".bg-\\[var\\(--gs-status-running\\)\\]")).not.toBeNull();

    const maHuman = screen.getByTestId("ma-human-test");
    expect(maHuman).toHaveAttribute("data-avatar-kind", "human");
    expect(maHuman).toHaveAttribute("data-avatar-preset", "h03");
    expect(maHuman).toHaveAttribute("data-avatar-shape", "circle");
    expect(maHuman.className).toContain("rounded-full");
    expect(maHuman.querySelector('[data-avatar-frame="human"]')).not.toBeNull();

    const maCustom = screen.getByTestId("ma-custom-test");
    expect(maCustom).toHaveAttribute("data-avatar-shape", "circle");
    expect(maCustom.className).toContain("rounded-full");
    expect(maCustom.querySelector("img")).not.toBeNull();
  });

  it("matches core-comm-avatar-picker-modal.svg structure and handles selection, >2MB upload error, MIME error, reset, and Escape", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onUpload = vi.fn();
    const onReset = vi.fn();
    const onClose = vi.fn();

    render(
      <AvatarPickerModal
        open={true}
        subjectKind="bot"
        subjectName="周程序"
        value={{ presetId: "b02", tone: "stone" }}
        onChange={onChange}
        onUpload={onUpload}
        onReset={onReset}
        onClose={onClose}
      />,
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByText("选择头像预设")).toBeInTheDocument();
    expect(within(dialog).getByText("当前预览")).toBeInTheDocument();
    expect(within(dialog).getByTestId("avatar-modal-preview")).toHaveStyle({
      width: "88px",
      height: "88px",
    });
    expect(within(dialog).getByText("脉冲（Bot · 正圆）")).toBeInTheDocument();
    expect(within(dialog).getByText("应用对象：周程序")).toBeInTheDocument();
    expect(within(dialog).getByText("底色基调（低饱和中性）")).toBeInTheDocument();
    expect(within(dialog).getByText("Bot 预设（12 款 · 正圆形）")).toBeInTheDocument();
    expect(within(dialog).getByText("人类成员预设（12 款 · 正圆形）")).toBeInTheDocument();
    expect(within(dialog).getByTestId("avatar-grid-bot").querySelectorAll("button")).toHaveLength(12);
    expect(within(dialog).getByTestId("avatar-grid-human").querySelectorAll("button")).toHaveLength(12);
    expect(within(dialog).getByTestId("avatar-tone-palette").querySelectorAll("button")).toHaveLength(6);
    expect(within(dialog).getByText("Bot 与人类头像统一采用正圆形")).toBeInTheDocument();
    expect(within(dialog).getByText(/已选中：脉冲（冷岩灰 · Bot）/)).toBeInTheDocument();

    // Select preset b09 + tone dusk -> preview updates -> Apply invokes onChange
    await user.click(screen.getByTestId("avatar-modal-preset-b09"));
    await user.click(screen.getByTestId("avatar-tone-dusk"));
    expect(screen.getByTestId("avatar-modal-preview")).toHaveAttribute("data-avatar-preset", "b09");
    expect(screen.getByTestId("avatar-modal-preview")).toHaveAttribute("data-avatar-tone", "dusk");
    expect(within(dialog).getByText(/已选中：护盾（暮烟紫 · Bot）/)).toBeInTheDocument();

    await user.click(screen.getByTestId("avatar-modal-apply-button"));
    expect(onChange).toHaveBeenCalledWith({ presetId: "b09", tone: "dusk" });

    // Oversized upload (>2MB) shows alert and does NOT call onUpload
    const fileInput = screen.getByTestId("avatar-modal-upload-input") as HTMLInputElement;
    const bigBytes = new Uint8Array(USER_AVATAR_MAX_BYTES + 1);
    const bigFile = new File([bigBytes], "too-big.png", { type: "image/png" });
    await user.upload(fileInput, bigFile);
    expect(screen.getByRole("alert")).toHaveTextContent("头像图片不能超过 2MB");
    expect(onUpload).not.toHaveBeenCalled();

    // Disallowed MIME (SVG) shows error and does NOT call onUpload
    const svgFile = new File(["<svg></svg>"], "icon.svg", { type: "image/svg+xml" });
    fireEvent.change(fileInput, { target: { files: [svgFile] } });
    expect(screen.getByRole("alert")).toHaveTextContent(/PNG|JPEG|WEBP/);
    expect(onUpload).not.toHaveBeenCalled();

    // Valid PNG (<=2MB) calls onUpload
    const okPng = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "ok.png", {
      type: "image/png",
    });
    fireEvent.change(fileInput, { target: { files: [okPng] } });
    expect(onUpload).toHaveBeenCalledWith(okPng);

    // Reset button resets preview to default bot preset (b01) and calls onReset
    await user.click(screen.getByTestId("avatar-modal-reset-button"));
    expect(screen.getByTestId("avatar-modal-preview")).toHaveAttribute("data-avatar-preset", "b01");
    expect(onReset).toHaveBeenCalledTimes(1);

    // Cancel and Escape invoke onClose
    await user.click(screen.getByTestId("avatar-modal-cancel-button"));
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("hides disabled opposite-kind avatar grid when restrictToSubjectKind=true", () => {
    const { rerender } = render(
      <AvatarPickerModal
        open={true}
        subjectKind="human"
        restrictToSubjectKind={true}
        value={{ presetId: "h01", tone: "slate" }}
        onChange={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("avatar-grid-bot")).toBeNull();
    expect(screen.getByTestId("avatar-grid-human").querySelectorAll("button")).toHaveLength(12);

    rerender(
      <AvatarPickerModal
        open={true}
        subjectKind="bot"
        restrictToSubjectKind={true}
        value={{ presetId: "b01", tone: "slate" }}
        onChange={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("avatar-grid-human")).toBeNull();
    expect(screen.getByTestId("avatar-grid-bot").querySelectorAll("button")).toHaveLength(12);
  });

  it("wires compact AvatarPicker wrapper to AvatarPickerModal with restricted human presets", async () => {
    const user = userEvent.setup();
    let current = makeUser({ avatarId: "h01", avatarTone: "slate" });
    const updateSpy = vi.spyOn(api, "updateMe").mockImplementation(async (patch) => {
      current = {
        ...current,
        ...(patch.avatarId ? { avatarId: patch.avatarId, avatarUrl: null } : {}),
        ...(patch.avatarTone !== undefined ? { avatarTone: patch.avatarTone } : {}),
      };
      return { user: current, producerMemberId: "m-1" };
    });

    function Wrapper() {
      const [u, setU] = useState(current);
      return <AvatarPicker user={u} onUserUpdated={setU} />;
    }
    render(<Wrapper />);

    // Compact preview omits inline tone palette & 12-preset grid
    expect(screen.queryByTestId("avatar-picker-tone-palette")).toBeNull();
    expect(screen.queryByTestId("avatar-preset-grid")).toBeNull();

    // Open modal (restricted to human presets), pick h07 + dusk, apply
    await user.click(screen.getByTestId("avatar-open-modal-button"));
    const modal = await screen.findByTestId("avatar-picker-modal");
    expect(within(modal).queryByTestId("avatar-grid-bot")).toBeNull();
    expect(within(modal).getByTestId("avatar-grid-human")).toBeInTheDocument();
    await user.click(within(modal).getByTestId("avatar-modal-preset-h07"));
    await user.click(within(modal).getByTestId("avatar-tone-dusk"));
    await user.click(within(modal).getByTestId("avatar-modal-apply-button"));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith({ avatarId: "h07", avatarTone: "dusk" });
    });
    expect(screen.queryByTestId("avatar-picker-modal")).toBeNull();
    expect(screen.getByTestId("avatar-picker-preview")).toHaveAttribute("data-avatar-preset", "h07");
    expect(screen.getByTestId("avatar-picker-preview")).toHaveAttribute("data-avatar-tone", "dusk");
  });

  it("renders ChatMemberAvatar at 40px as a pure circle with snug circular corner badge coordinates", () => {
    render(
      <ChatMemberAvatar
        kind="bot"
        avatarId="b01"
        displayName="星领"
        isBot={true}
        size="lg"
        hasRunningActivity={true}
        botBadgeTestId="chat-bot-badge"
        runningRingTestId="chat-run-ring"
      />,
    );

    const avatar = document.querySelector('[data-avatar-kind="bot"]') as HTMLElement;
    expect(avatar).not.toBeNull();
    expect(avatar.className).toContain("!h-[40px]");
    expect(avatar.className).toContain("!w-[40px]");
    expect(avatar.className).toContain("rounded-full");
    expect(avatar).toHaveAttribute("data-avatar-shape", "circle");
    expect(avatar.querySelector('circle[data-avatar-frame="bot"]')).not.toBeNull();

    const botBadge = screen.getByTestId("chat-bot-badge");
    expect(botBadge.className).toContain("rounded-full");
    expect(botBadge.className).toContain("-left-[2px]");
    expect(botBadge.className).toContain("-bottom-[2px]");
    expect(botBadge.className).toContain("h-[20px]");
    expect(botBadge.className).toContain("w-[20px]");
    const botInner = botBadge.querySelector("span") as HTMLElement;
    expect(botInner.className).toContain("h-[16px]");
    expect(botInner.className).toContain("w-[16px]");
    expect(botInner.className).toContain("rounded-full");

    const runRing = screen.getByTestId("chat-run-ring");
    expect(runRing.className).toContain("rounded-full");
    expect(runRing.className).toContain("-right-[2px]");
    expect(runRing.className).toContain("-bottom-[2px]");
    expect(runRing.className).toContain("h-[20px]");
    expect(runRing.className).toContain("w-[20px]");
    const runInner = runRing.querySelector("span") as HTMLElement;
    expect(runInner.className).toContain("h-[16px]");
    expect(runInner.className).toContain("w-[16px]");
    expect(runInner.className).toContain("rounded-full");
  });
});
