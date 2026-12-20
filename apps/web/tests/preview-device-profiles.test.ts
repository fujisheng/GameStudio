import { describe, expect, it } from "vitest";
import {
  PREVIEW_CUSTOM_MAX_DIMENSION,
  PREVIEW_DEVICE_GROUPS,
  PREVIEW_DEVICE_PROFILES,
  PREVIEW_RENDER_CAP_MAX_HEIGHT,
  PREVIEW_RENDER_CAP_MAX_WIDTH,
  createCustomViewport,
  createViewportForProfile,
  flipPreviewViewportOrientation,
  formatProfileOptionLabel,
  formatViewportSummaryLabel,
  getPreviewDeviceProfile,
  resolveDefaultViewportFromInspection,
  resolveEffectiveLogicalSize,
  resolveEffectiveSafeAreaInsets,
  resolveNormalizedSafeAreaPayload,
  resolveRenderScaleDescription,
  resolveScaledDeviceOverlayGeometry,
  resolveTargetUnityResolution,
} from "../src/lib/plugins/builtin/preview-device-profiles";

describe("preview-device-profiles (high-resolution real screen presets)", () => {
  it("orders groups as phone -> tablet -> desktop with distinct non-duplicate real resolutions per group", () => {
    expect(PREVIEW_DEVICE_GROUPS.map((g) => g.id)).toEqual([
      "phone",
      "tablet",
      "desktop",
    ]);
    expect(PREVIEW_DEVICE_GROUPS.map((g) => g.label)).toEqual([
      "手机（含超宽/异形屏）",
      "平板",
      "桌面显示器",
    ]);

    const phone = PREVIEW_DEVICE_PROFILES.filter((p) => p.group === "phone");
    const tablet = PREVIEW_DEVICE_PROFILES.filter((p) => p.group === "tablet");
    const desktop = PREVIEW_DEVICE_PROFILES.filter((p) => p.group === "desktop");

    expect(phone).toHaveLength(14);
    expect(tablet).toHaveLength(7);
    expect(desktop).toHaveLength(11);

    for (const [groupName, items] of [
      ["phone", phone],
      ["tablet", tablet],
      ["desktop", desktop],
    ] as const) {
      const seen = new Set<string>();
      for (const item of items) {
        if (item.width === null || item.height === null) continue;
        const key = `${item.width}x${item.height}`;
        expect(seen.has(key), `duplicate ${key} in ${groupName}`).toBe(false);
        seen.add(key);
      }
    }

    // Spot-check canonical real physical resolutions
    expect(getPreviewDeviceProfile("phone-iphone-16-pro")).toMatchObject({
      width: 1206,
      height: 2622,
      cutoutType: "dynamic_island",
      ratioLabel: "19.5:9",
      cornerRadius: 165,
      cutoutWidth: 378,
      cutoutHeight: 111,
      cutoutTopOffset: 33,
      safeArea: { top: 186, bottom: 102, left: 0, right: 0 },
    });
    expect(getPreviewDeviceProfile("phone-iphone-16-pro-max")).toMatchObject({
      width: 1320,
      height: 2868,
      cutoutType: "dynamic_island",
    });
    expect(getPreviewDeviceProfile("phone-iphone-14")).toMatchObject({
      width: 1170,
      height: 2532,
      cutoutType: "notch",
    });
    expect(getPreviewDeviceProfile("phone-galaxy-s24-ultra")).toMatchObject({
      width: 1440,
      height: 3120,
      cutoutType: "punch_hole",
    });
    expect(getPreviewDeviceProfile("phone-21-9-tall")).toMatchObject({
      width: 1644,
      height: 3840,
      ratioLabel: "21:9",
      cutoutType: "none",
    });
    expect(getPreviewDeviceProfile("phone-16-9-legacy")).toMatchObject({
      width: 1080,
      height: 1920,
      ratioLabel: "16:9",
      cutoutType: "none",
    });
    expect(getPreviewDeviceProfile("tablet-ipad-pro-13")).toMatchObject({
      width: 2064,
      height: 2752,
    });
    expect(getPreviewDeviceProfile("tablet-ipad-pro-11")).toMatchObject({
      width: 1668,
      height: 2420,
    });
    expect(getPreviewDeviceProfile("tablet-ipad-air-11")).toMatchObject({
      width: 1640,
      height: 2360,
    });
    expect(getPreviewDeviceProfile("tablet-ipad-mini-6")).toMatchObject({
      width: 1488,
      height: 2266,
    });
    expect(getPreviewDeviceProfile("tablet-ipad-4-3")).toMatchObject({
      width: 1620,
      height: 2160,
    });
    expect(getPreviewDeviceProfile("tablet-android-16-10")).toMatchObject({
      width: 1600,
      height: 2560,
    });
    expect(getPreviewDeviceProfile("tablet-surface-3-2")).toMatchObject({
      width: 2880,
      height: 1920,
      defaultOrientation: "landscape",
    });
    expect(getPreviewDeviceProfile("desktop-32-9-dqhd")).toMatchObject({
      width: 5120,
      height: 1440,
      ratioLabel: "32:9",
    });
    expect(getPreviewDeviceProfile("desktop-16-9-4k")).toMatchObject({
      width: 3840,
      height: 2160,
      ratioLabel: "16:9",
    });
    expect(getPreviewDeviceProfile("responsive")).toMatchObject({
      width: null,
      height: null,
      ratioLabel: "自适应",
    });
  });

  it("exports 5120 custom max and 1920x1920 render cap and scales all high-res presets preserving exact aspect", () => {
    expect(PREVIEW_CUSTOM_MAX_DIMENSION).toBe(5120);
    expect(PREVIEW_RENDER_CAP_MAX_WIDTH).toBe(1920);
    expect(PREVIEW_RENDER_CAP_MAX_HEIGHT).toBe(1920);

    expect(
      resolveTargetUnityResolution(createViewportForProfile("phone-iphone-16-pro"), null),
    ).toEqual({ width: 884, height: 1920 });
    expect(
      resolveTargetUnityResolution(
        flipPreviewViewportOrientation(createViewportForProfile("phone-iphone-16-pro")),
        null,
      ),
    ).toEqual({ width: 1920, height: 884 });
    expect(
      resolveTargetUnityResolution(createViewportForProfile("phone-16-9-legacy"), null),
    ).toEqual({ width: 1080, height: 1920 });
    expect(
      resolveTargetUnityResolution(createViewportForProfile("phone-21-9-tall"), null),
    ).toEqual({ width: 822, height: 1920 });
    expect(
      resolveTargetUnityResolution(createViewportForProfile("tablet-ipad-pro-13"), null),
    ).toEqual({ width: 1440, height: 1920 });
    expect(
      resolveTargetUnityResolution(createViewportForProfile("desktop-21-9-uwqhd"), null),
    ).toEqual({ width: 1920, height: 804 });
    expect(
      resolveTargetUnityResolution(createViewportForProfile("desktop-32-9"), null),
    ).toEqual({ width: 1920, height: 540 });
    expect(
      resolveTargetUnityResolution(createViewportForProfile("desktop-32-9-dqhd"), null),
    ).toEqual({ width: 1920, height: 540 });
    expect(
      resolveTargetUnityResolution(createViewportForProfile("desktop-16-9-fhd"), null),
    ).toEqual({ width: 1920, height: 1080 });

    // Responsive keeps 1280x900 fit behavior
    expect(
      resolveTargetUnityResolution(
        { profileId: "responsive", orientation: "landscape", showSafeArea: false },
        { width: 1000, height: 600 },
        1,
      ),
    ).toEqual({ width: 1000, height: 600 });

    // Every non-responsive preset keeps aspect ratio within 0.005 when scaled
    for (const profile of PREVIEW_DEVICE_PROFILES) {
      if (!profile.width || !profile.height) continue;
      const vp = createViewportForProfile(profile.id);
      const target = resolveTargetUnityResolution(vp, null);
      const origAspect = profile.width / profile.height;
      const targetAspect = target.width / target.height;
      expect(Math.abs(origAspect - targetAspect)).toBeLessThan(0.005);
      expect(target.width % 2).toBe(0);
      expect(target.height % 2).toBe(0);
      expect(target.width).toBeLessThanOrEqual(1920);
      expect(target.height).toBeLessThanOrEqual(1920);
    }
  });

  it("supports custom high-resolution portrait and super-ultrawide up to 5120x5120", () => {
    const tall = createCustomViewport(1206, 2622, true);
    expect(tall).toEqual({
      profileId: "custom",
      orientation: "portrait",
      customWidth: 1206,
      customHeight: 2622,
      showSafeArea: true,
    });
    expect(resolveTargetUnityResolution(tall, null)).toEqual({
      width: 884,
      height: 1920,
    });

    const dqhd = createCustomViewport(6000, 1440);
    expect(dqhd.customWidth).toBe(5120);
    expect(dqhd.customHeight).toBe(1440);
    expect(resolveTargetUnityResolution(dqhd, null)).toEqual({
      width: 1920,
      height: 540,
    });

    const flipped = flipPreviewViewportOrientation(tall);
    expect(flipped.customWidth).toBe(2622);
    expect(flipped.customHeight).toBe(1206);
    expect(flipped.orientation).toBe("landscape");
  });

  it("scales safe-area insets, cutout geometry, and normalized payload accurately in portrait and landscape", () => {
    const iphone = createViewportForProfile("phone-iphone-16-pro", true);
    expect(resolveEffectiveLogicalSize(iphone)).toEqual({
      width: 1206,
      height: 2622,
    });
    const normPortrait = resolveNormalizedSafeAreaPayload(iphone);
    expect(normPortrait).toMatchObject({
      cutoutType: "dynamic_island",
      profileId: "phone-iphone-16-pro",
      left: 0,
      right: 0,
    });
    expect(normPortrait!.top).toBeCloseTo(186 / 2622, 4);
    expect(normPortrait!.bottom).toBeCloseTo(102 / 2622, 4);

    // Proportional overlay geometry inside a 300x652 box
    const ov = resolveScaledDeviceOverlayGeometry(iphone, 300, 652);
    const scale = Math.min(300 / 1206, 652 / 2622);
    expect(ov.cornerRadius).toBeCloseTo(165 * scale, 2);
    expect(ov.cutoutW).toBeCloseTo(378 * scale, 2);
    expect(ov.cutoutH).toBeCloseTo(111 * scale, 2);
    expect(ov.cutoutY).toBeCloseTo(33 * scale, 2);
    expect(ov.safeTop).toBeCloseTo(186 * (652 / 2622), 2);
    expect(ov.safeBottom).toBeCloseTo(102 * (652 / 2622), 2);

    // Landscape flip scales cutout insets proportionally (no hardcoded 21/20)
    const iphoneLand = flipPreviewViewportOrientation(iphone);
    expect(resolveEffectiveSafeAreaInsets(iphoneLand)).toEqual({
      top: 0,
      bottom: Math.round(102 * 0.62),
      left: 186,
      right: Math.round(186 * 0.6),
    });

    // Portrait tablet without cutout keeps original safe area when rotated
    const ipad = createViewportForProfile("tablet-ipad-pro-13", true);
    const ipadLand = flipPreviewViewportOrientation(ipad);
    expect(resolveEffectiveSafeAreaInsets(ipadLand)).toEqual({
      top: 48,
      bottom: 40,
      left: 0,
      right: 0,
    });
  });

  it("formats option labels, summary labels, scale notes, and matches Unity inspection sizes", () => {
    const iphoneProfile = getPreviewDeviceProfile("phone-iphone-16-pro")!;
    expect(formatProfileOptionLabel(iphoneProfile)).toBe(
      "iPhone 16 Pro · 1206×2622 · 19.5:9",
    );
    expect(formatProfileOptionLabel(getPreviewDeviceProfile("responsive")!)).toBe(
      "自适应窗口",
    );
    expect(formatViewportSummaryLabel(createViewportForProfile("phone-iphone-16-pro"))).toBe(
      "iPhone 16 Pro · 1206×2622 · 19.5:9",
    );
    expect(formatViewportSummaryLabel(createViewportForProfile("phone-16-9-legacy"))).toBe(
      "经典 16:9 · 1080×1920",
    );
    expect(resolveRenderScaleDescription(createViewportForProfile("phone-iphone-16-pro"))).toBe(
      "渲染等比缩放至 884×1920（保持原始比例）",
    );
    expect(resolveRenderScaleDescription(createViewportForProfile("phone-16-9-legacy"))).toBeNull();
    expect(resolveRenderScaleDescription(createViewportForProfile("desktop-16-9-fhd"))).toBeNull();
    expect(
      resolveRenderScaleDescription(createViewportForProfile("desktop-32-9-dqhd")),
    ).toBe("渲染等比缩放至 1920×540（保持原始比例）");

    // Exact match in base and swapped orientation
    expect(
      resolveDefaultViewportFromInspection({
        defaultScreenWidth: 1206,
        defaultScreenHeight: 2622,
      } as never).profileId,
    ).toBe("phone-iphone-16-pro");
    expect(
      resolveDefaultViewportFromInspection({
        defaultScreenWidth: 2622,
        defaultScreenHeight: 1206,
      } as never),
    ).toMatchObject({ profileId: "phone-iphone-16-pro", orientation: "landscape" });
    expect(
      resolveDefaultViewportFromInspection({
        defaultScreenWidth: 1080,
        defaultScreenHeight: 1920,
      } as never),
    ).toMatchObject({ profileId: "phone-16-9-legacy", orientation: "portrait" });
    expect(
      resolveDefaultViewportFromInspection({
        defaultScreenWidth: 1920,
        defaultScreenHeight: 1080,
      } as never),
    ).toMatchObject({ profileId: "desktop-16-9-fhd", orientation: "landscape" });
    expect(
      resolveDefaultViewportFromInspection({
        defaultScreenWidth: 2560,
        defaultScreenHeight: 1600,
      } as never),
    ).toMatchObject({ profileId: "desktop-16-10-wqxga", orientation: "landscape" });
    expect(
      resolveDefaultViewportFromInspection({
        defaultScreenWidth: 1600,
        defaultScreenHeight: 2560,
      } as never),
    ).toMatchObject({ profileId: "tablet-android-16-10", orientation: "portrait" });
    expect(
      resolveDefaultViewportFromInspection({
        defaultScreenWidth: 2048,
        defaultScreenHeight: 2732,
      } as never).profileId,
    ).toBe("tablet-ipad-pro-13");
  });
});
