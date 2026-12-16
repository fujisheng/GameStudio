export type HelpTipPlacement = "top" | "bottom" | "right";

export interface HelpTipRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface HelpTipSize {
  width: number;
  height: number;
}

export interface HelpTipViewport {
  width: number;
  height: number;
}

export interface HelpTipPosition {
  top: number;
  left: number;
  placement: HelpTipPlacement;
}

const VIEWPORT_PADDING = 10;
const ANCHOR_GAP = 8;

/**
 * Computes fixed-viewport coordinates for `?` help tip popovers so they never
 * overflow desktop (1360x860) or mobile (390x844) edges or cover the trigger.
 */
export function computeHelpTipPosition(
  anchorRect: HelpTipRect,
  popoverSize: HelpTipSize,
  viewport: HelpTipViewport,
  preferredPlacement: HelpTipPlacement = "bottom",
): HelpTipPosition {
  const spaceBelow = viewport.height - anchorRect.bottom - VIEWPORT_PADDING;
  const spaceAbove = anchorRect.top - VIEWPORT_PADDING;
  const spaceRight = viewport.width - anchorRect.right - VIEWPORT_PADDING;
  const maxTop = Math.max(
    VIEWPORT_PADDING,
    viewport.height - popoverSize.height - VIEWPORT_PADDING,
  );
  const maxLeft = Math.max(
    VIEWPORT_PADDING,
    viewport.width - popoverSize.width - VIEWPORT_PADDING,
  );

  if (
    preferredPlacement === "right" &&
    spaceRight >= popoverSize.width + ANCHOR_GAP
  ) {
    const rightLeft = Math.min(anchorRect.right + ANCHOR_GAP, maxLeft);
    const rightTop = Math.min(Math.max(VIEWPORT_PADDING, anchorRect.top - 8), maxTop);
    return {
      top: Math.round(rightTop),
      left: Math.round(rightLeft),
      placement: "right",
    };
  }

  let placement: "top" | "bottom" =
    preferredPlacement === "top" ? "top" : "bottom";
  if (
    placement === "bottom" &&
    spaceBelow < popoverSize.height + ANCHOR_GAP &&
    spaceAbove > spaceBelow
  ) {
    placement = "top";
  } else if (
    placement === "top" &&
    spaceAbove < popoverSize.height + ANCHOR_GAP &&
    spaceBelow > spaceAbove
  ) {
    placement = "bottom";
  }

  let top =
    placement === "bottom"
      ? anchorRect.bottom + ANCHOR_GAP
      : anchorRect.top - popoverSize.height - ANCHOR_GAP;

  top = Math.min(Math.max(VIEWPORT_PADDING, top), maxTop);

  const anchorCenterX = anchorRect.left + anchorRect.width / 2;
  const idealLeft = anchorCenterX - popoverSize.width / 2;
  const left = Math.min(Math.max(VIEWPORT_PADDING, idealLeft), maxLeft);

  return {
    top: Math.round(top),
    left: Math.round(left),
    placement,
  };
}
