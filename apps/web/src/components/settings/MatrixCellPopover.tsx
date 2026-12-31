import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { EntrySupportedCapabilities } from "@gamestudio/protocol";
import { StudioIcon } from "../icons";
import { ActionSheet } from "../ui/ActionSheet";
import { useIsCompactViewport } from "../ui/Sheet";
import { SettingsSwitch } from "./SettingsControls";

export type BinaryCapKey = "vision" | "imageGeneration" | "videoGeneration";

export interface MatrixCellPopoverProps {
  open: boolean;
  anchorRect: DOMRect | null;
  modelLabel: string;
  supported: EntrySupportedCapabilities;
  hasOverride: boolean;
  disabled?: boolean;
  onToggleCap: (capKey: BinaryCapKey, nextEnabled: boolean) => void;
  onResetAuto: () => void;
  onClose: () => void;
}

const POPOVER_MARGIN = 10;

export function MatrixCellPopover({
  open,
  anchorRect,
  modelLabel,
  supported,
  hasOverride,
  disabled = false,
  onToggleCap,
  onResetAuto,
  onClose,
}: MatrixCellPopoverProps) {
  const isCompact = useIsCompactViewport();
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState<{ top: number; left: number }>({
    top: 0,
    left: 0,
  });

  useLayoutEffect(() => {
    if (!open || isCompact || !anchorRect || typeof window === "undefined") return;
    const popEl = popoverRef.current;
    const popWidth = popEl?.offsetWidth || 276;
    const popHeight = popEl?.offsetHeight || 228;
    const vw = window.innerWidth || 1440;
    const vh = window.innerHeight || 900;
    let left = anchorRect.left;
    left = Math.max(POPOVER_MARGIN, Math.min(left, vw - popWidth - POPOVER_MARGIN));
    let top = anchorRect.bottom + 6;
    if (
      top + popHeight > vh - POPOVER_MARGIN &&
      anchorRect.top - popHeight - 6 >= POPOVER_MARGIN
    ) {
      top = anchorRect.top - popHeight - 6;
    }
    top = Math.max(POPOVER_MARGIN, Math.min(top, vh - popHeight - POPOVER_MARGIN));
    setCoords({ top, left });
  }, [open, isCompact, anchorRect]);

  useEffect(() => {
    if (!open || isCompact) return;
    const onMouseDown = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      if (target && popoverRef.current?.contains(target)) return;
      onClose();
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        onClose();
      }
    };
    const onScrollOrResize = () => onClose();
    document.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", onScrollOrResize);
    window.addEventListener("scroll", onScrollOrResize, true);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("scroll", onScrollOrResize, true);
    };
  }, [open, isCompact, onClose]);

  if (!open) return null;

  const visionEnabled = supported.vision !== "none";
  const imageEnabled = supported.imageGeneration !== "none";
  const videoEnabled = supported.videoGeneration !== "none";

  const rows: ReadonlyArray<{
    key: BinaryCapKey;
    label: string;
    sub: string;
    checked: boolean;
  }> = [
    {
      key: "vision",
      label: "视觉",
      sub:
        supported.vision === "native"
          ? "原生传图（带截图或盲审时选用）"
          : supported.vision === "file_fallback"
            ? "路径读图（带截图或盲审时选用）"
            : "开启后允许承接带图任务",
      checked: visionEnabled,
    },
    {
      key: "imageGeneration",
      label: "图像生成",
      sub:
        supported.imageGeneration === "native_model"
          ? "原生图像生成"
          : supported.imageGeneration === "cli_tool"
            ? "通过所属 CLI 工具生成"
            : "开启后允许承接立绘与原画任务",
      checked: imageEnabled,
    },
    {
      key: "videoGeneration",
      label: "视频生成",
      sub:
        supported.videoGeneration === "native_model"
          ? "原生视频生成"
          : supported.videoGeneration === "cli_tool"
            ? "通过所属 CLI 工具生成"
            : "开启后允许承接宣传与过场视频",
      checked: videoEnabled,
    },
  ];

  if (isCompact) {
    return (
      <ActionSheet
        open={open}
        onClose={onClose}
        title={`${modelLabel} · 支持能力`}
        description="仅多模态任务会按此开关筛选，通用文本与代码不受限制"
        testId="pool-caps-action-sheet"
        items={[
          ...rows.map((r) => ({
            id: r.key,
            label: r.label,
            description: r.sub,
            checked: r.checked,
            disabled,
            testId: `pool-cap-option-${r.key}`,
            onSelect: () => {
              if (!disabled) onToggleCap(r.key, !r.checked);
            },
          })),
          {
            id: "reset",
            label: "恢复自动探测",
            description: "清除手动纠偏并回到自动识别结果",
            disabled,
            testId: "pool-cap-reset-auto",
            onSelect: () => {
              if (!disabled) onResetAuto();
            },
          },
        ]}
      />
    );
  }

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={popoverRef}
      role="dialog"
      aria-label={`编辑 ${modelLabel} 的支持能力`}
      data-testid="pool-caps-popover"
      className="gs-pool-popover gs-squircle"
      style={{ top: coords.top, left: coords.left }}
    >
      <div className="gs-pool-popover-head">
        <div className="min-w-0">
          <div className="text-[12px] font-semibold text-[var(--gs-text-strong)] truncate">
            支持能力
          </div>
          <div className="text-[11px] text-[var(--gs-text-muted)] truncate">
            {modelLabel}
          </div>
        </div>
        <button
          type="button"
          aria-label="关闭"
          onClick={onClose}
          className="gs-pool-icon-btn"
        >
          <StudioIcon name="close" size="xs" />
        </button>
      </div>

      <div className="divide-y divide-[var(--gs-hairline)]">
        {rows.map((r) => (
          <div key={r.key} className="gs-pool-popover-row">
            <div className="min-w-0 flex-1 pr-2">
              <div className="text-[12px] font-medium text-[var(--gs-text-strong)]">
                {r.label}
              </div>
              <div className="text-[11px] text-[var(--gs-text-muted)] leading-snug">
                {r.sub}
              </div>
            </div>
            <SettingsSwitch
              testId={`pool-cap-switch-${r.key}`}
              ariaLabel={`${modelLabel} 支持${r.label}`}
              checked={r.checked}
              disabled={disabled}
              onChange={(nextChecked) => onToggleCap(r.key, nextChecked)}
            />
          </div>
        ))}
      </div>

      <div className="gs-pool-popover-foot">
        <span className="text-[11px] text-[var(--gs-text-muted)]">
          {hasOverride ? "已手动纠偏" : "来自自动探测"}
        </span>
        <button
          type="button"
          data-testid="pool-cap-reset-auto"
          disabled={disabled}
          onClick={() => {
            onResetAuto();
            onClose();
          }}
          className="text-[11px] font-medium text-[var(--brand,var(--gs-accent-text))] hover:underline underline-offset-2 disabled:opacity-50"
        >
          恢复自动探测
        </button>
      </div>
    </div>,
    document.body,
  );
}
