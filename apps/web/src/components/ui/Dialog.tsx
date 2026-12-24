import { ModalLayer, useIsCompactViewport, type ModalLayerBaseProps } from "./Sheet";

/**
 * UI v3 通用对话框。
 *
 * - `presentation="auto"`（默认）：视口 ≥1024 渲染居中 Dialog，<1024 自动渲染底部 Sheet。
 * - 焦点陷阱、Esc（仅最上层）、遮罩关闭、`back-overlay-registry` 集成均由 ModalLayer 提供。
 */
export type DialogSize = "sm" | "md" | "lg" | "xl";
export type DialogPresentation = "auto" | "dialog" | "sheet";

export const DIALOG_WIDTHS: Record<DialogSize, number> = {
  sm: 400,
  md: 520,
  lg: 680,
  xl: 860,
};

export interface DialogProps extends ModalLayerBaseProps {
  size?: DialogSize;
  presentation?: DialogPresentation;
}

export function Dialog({ size = "md", presentation = "auto", ...rest }: DialogProps) {
  const compact = useIsCompactViewport();
  const resolved = presentation === "auto" ? (compact ? "sheet" : "dialog") : presentation;
  return <ModalLayer presentation={resolved} width={DIALOG_WIDTHS[size]} {...rest} />;
}
