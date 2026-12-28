import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MobileSettingsHome } from "../src/components/v3/mobile/MobileSettingsHome";
import { api } from "../src/lib/api";

function renderMobileSettings(avatarId = "studio-a-producer-1-otter-headset") {
  return render(
    <MobileSettingsHome
      displayName="林制作人"
      username="producer"
      roleLabel="管理员"
      avatarId={avatarId}
      connectionLabel="已连接"
      serverVersion="0.8.1"
      usage={null}
      onOpenQuota={vi.fn()}
      onOpenSettings={vi.fn()}
      onOpenAccountModal={vi.fn()}
      onRefreshAll={vi.fn()}
      onLogout={vi.fn()}
    />,
  );
}

describe("MobileSettingsHome R6 unified 36 avatars & non-clickable header avatar", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders a non-clickable header avatar that does not open AvatarPickerModal", () => {
    renderMobileSettings();

    const headerAvatar = screen.getByTestId("mobile-me-header-avatar");
    expect(headerAvatar).toBeTruthy();
    expect(headerAvatar.tagName).not.toBe("BUTTON");
    expect(headerAvatar.getAttribute("role")).not.toBe("button");
    expect(headerAvatar.closest('button, [role="button"]')).toBeNull();

    fireEvent.click(headerAvatar);
    const circular = headerAvatar.querySelector('[data-avatar-shape="circle"]');
    if (circular) fireEvent.click(circular);
    const img = headerAvatar.querySelector("img");
    if (img) fireEvent.click(img);

    expect(screen.queryByTestId("avatar-picker-modal")).toBeNull();
  });

  it("persists Style A 36-avatar presetId studio-a-art2d-1-fox-brush via explicit 头像设置 button", async () => {
    const updateMeSpy = vi
      .spyOn(api, "updateMe")
      .mockResolvedValue({ user: {} as never, producerMemberId: "m-1" });

    renderMobileSettings();

    const headerAvatar = screen.getByTestId("mobile-me-header-avatar");
    const explicitBtn = screen.getByTestId("mobile-me-avatar-btn");
    expect(explicitBtn.textContent).toContain("头像设置");
    expect(explicitBtn.contains(headerAvatar)).toBe(false);
    expect(explicitBtn.className).not.toContain("gs-ring-hairline");
    expect(explicitBtn.className).not.toMatch(/\bborder\b/);

    fireEvent.click(explicitBtn);
    await screen.findByTestId("avatar-picker-modal");

    fireEvent.click(
      screen.getByTestId("avatar-modal-preset-studio-a-art2d-1-fox-brush"),
    );
    fireEvent.click(screen.getByTestId("avatar-modal-apply-button"));

    await waitFor(() => expect(updateMeSpy).toHaveBeenCalledTimes(1));
    expect(updateMeSpy.mock.calls[0]?.[0]?.avatarId).toBe(
      "studio-a-art2d-1-fox-brush",
    );
    await waitFor(() => {
      expect(screen.queryByTestId("avatar-picker-modal")).toBeNull();
    });
  });

  it("persists Style A 36-avatar presetId studio-a-engineer-3-penguin-laptop", async () => {
    const updateMeSpy = vi
      .spyOn(api, "updateMe")
      .mockResolvedValue({ user: {} as never, producerMemberId: "m-1" });

    renderMobileSettings();

    fireEvent.click(screen.getByTestId("mobile-me-avatar-btn"));
    await screen.findByTestId("avatar-picker-modal");

    fireEvent.click(
      screen.getByTestId("avatar-modal-preset-studio-a-engineer-3-penguin-laptop"),
    );
    fireEvent.click(screen.getByTestId("avatar-modal-apply-button"));

    await waitFor(() => expect(updateMeSpy).toHaveBeenCalledTimes(1));
    expect(updateMeSpy.mock.calls[0]?.[0]?.avatarId).toBe(
      "studio-a-engineer-3-penguin-laptop",
    );
    await waitFor(() => {
      expect(screen.queryByTestId("avatar-picker-modal")).toBeNull();
    });
  });
});
