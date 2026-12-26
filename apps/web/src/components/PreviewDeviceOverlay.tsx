import type { GamePreviewViewport } from "../lib/plugins/types";
import { resolveScaledDeviceOverlayGeometry } from "../lib/plugins/builtin/preview-device-profiles";

export interface PreviewDeviceOverlayProps {
  viewport: GamePreviewViewport;
  width: number;
  height: number;
  /** When true, native macOS CALayer already renders cutout/safe-area above IOSurface; DOM renders accessible test markers & labels only. */
  nativeLayerHandlesCutout?: boolean;
}

/**
 * 异形屏缺口（灵动岛 / 刘海 / 居中挖孔）、Home Indicator 与安全区（Safe Area）参考线叠层。
 * 严格 pointer-events-none，确保所有点击/拖拽 100% 穿透至底层游戏画布。
 */
export function PreviewDeviceOverlay({
  viewport,
  width,
  height,
  nativeLayerHandlesCutout = false,
}: PreviewDeviceOverlayProps) {
  if (viewport.profileId === "responsive" && !viewport.showSafeArea) {
    return null;
  }
  const ov = resolveScaledDeviceOverlayGeometry(viewport, width, height);
  const hasCutout = ov.cutoutType !== "none" && ov.cutoutW > 0 && ov.cutoutH > 0;
  const hasInsets =
    ov.safeTop > 0 || ov.safeBottom > 0 || ov.safeLeft > 0 || ov.safeRight > 0;

  if (!hasCutout && !ov.showSafeArea && !ov.hasHomeIndicator) {
    return null;
  }

  return (
    <div
      data-testid="preview-device-overlay"
      className="pointer-events-none absolute inset-0 overflow-hidden"
      style={{ borderRadius: `${ov.cornerRadius}px` }}
    >
      {/* Safe Area Guide */}
      {ov.showSafeArea && (
        <div
          data-testid="preview-safe-area-guide"
          className="absolute inset-0"
        >
          {!nativeLayerHandlesCutout && hasInsets && (
            <>
              {ov.safeTop > 0 && (
                <div
                  className="absolute left-0 right-0 top-0 bg-[var(--info-soft,var(--gs-info-soft))]"
                  style={{ height: `${ov.safeTop}px` }}
                />
              )}
              {ov.safeBottom > 0 && (
                <div
                  className="absolute bottom-0 left-0 right-0 bg-[var(--info-soft,var(--gs-info-soft))]"
                  style={{ height: `${ov.safeBottom}px` }}
                />
              )}
              {ov.safeLeft > 0 && (
                <div
                  className="absolute bottom-0 left-0 top-0 bg-[var(--info-soft,var(--gs-info-soft))]"
                  style={{ width: `${ov.safeLeft}px` }}
                />
              )}
              {ov.safeRight > 0 && (
                <div
                  className="absolute bottom-0 right-0 top-0 bg-[var(--info-soft,var(--gs-info-soft))]"
                  style={{ width: `${ov.safeRight}px` }}
                />
              )}
            </>
          )}
          <div
            className={
              nativeLayerHandlesCutout
                ? "absolute border border-transparent"
                : "absolute border border-dashed border-[var(--info,var(--gs-info))]"
            }
            style={{
              top: `${ov.safeTop}px`,
              bottom: `${ov.safeBottom}px`,
              left: `${ov.safeLeft}px`,
              right: `${ov.safeRight}px`,
            }}
          >
            <span
              className={`absolute right-2 rounded-[6px] border border-[var(--border,var(--gs-border))] bg-[var(--card,var(--gs-surface))]/90 px-1.5 py-0.5 font-mono text-[11px] leading-none text-[var(--foreground,var(--gs-text))] shadow-xs tabular-nums ${
                ov.safeTop > 0 ? "top-2" : "top-10"
              }`}
            >
              Safe {ov.insetTopLogical}/{ov.insetBottomLogical}/
              {ov.insetLeftLogical}/{ov.insetRightLogical}
            </span>
          </div>
        </div>
      )}

      {/* Hardware Cutout (Dynamic Island / Notch / Punch-Hole) */}
      {hasCutout && (
        <div
          data-testid="preview-device-cutout"
          data-cutout-type={ov.cutoutType}
          className={
            nativeLayerHandlesCutout
              ? "absolute opacity-0"
              : "absolute bg-[var(--gs-terminal-bg)] ring-1 ring-[var(--gs-terminal-border)]"
          }
          style={{
            left: `${ov.cutoutX}px`,
            top: `${ov.cutoutY}px`,
            width: `${ov.cutoutW}px`,
            height: `${ov.cutoutH}px`,
            borderRadius:
              ov.cutoutType === "notch"
                ? ov.isLandscape
                  ? `0 ${ov.cutoutRadius}px ${ov.cutoutRadius}px 0`
                  : `0 0 ${ov.cutoutRadius}px ${ov.cutoutRadius}px`
                : `${ov.cutoutRadius}px`,
          }}
        >
          {!nativeLayerHandlesCutout && ov.cutoutType === "dynamic_island" && (
            <span
              className="absolute rounded-full bg-[var(--gs-terminal-border)] ring-1 ring-[var(--gs-border-strong)]"
              style={{
                width: `${Math.max(4, Math.min(ov.cutoutW, ov.cutoutH) * 0.36)}px`,
                height: `${Math.max(4, Math.min(ov.cutoutW, ov.cutoutH) * 0.36)}px`,
                ...(ov.isLandscape
                  ? {
                      left: "50%",
                      bottom: "18%",
                      transform: "translateX(-50%)",
                    }
                  : {
                      top: "50%",
                      right: "14%",
                      transform: "translateY(-50%)",
                    }),
              }}
            />
          )}
        </div>
      )}

      {/* Home Indicator Bar */}
      {ov.hasHomeIndicator && !nativeLayerHandlesCutout && (
        <div
          className="absolute bottom-1.5 left-1/2 -translate-x-1/2 rounded-full bg-[var(--border-strong,var(--gs-border-strong))]"
          style={{
            width: `${Math.max(40, Math.min(134, width * 0.34))}px`,
            height: `${Math.max(2.5, Math.min(5, height * 0.006))}px`,
          }}
        />
      )}
    </div>
  );
}
