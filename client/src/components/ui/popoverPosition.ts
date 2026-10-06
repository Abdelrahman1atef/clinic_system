/** Logical sides: `start`/`end` follow the reading direction (left/right swap in Arabic). */
export type PopoverPlacement = 'bottom' | 'top' | 'start' | 'end';

export interface PopoverBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface PopoverPositionInput {
  /** The anchor in viewport coordinates (a point is a box with no size). */
  anchor: PopoverBox;
  size: { width: number; height: number };
  viewport: { width: number; height: number };
  placement: PopoverPlacement;
  rtl: boolean;
  /** Space between the anchor and the panel. */
  gap?: number;
  /** Smallest distance kept from the viewport edge. */
  margin?: number;
}

const OPPOSITE: Record<PopoverPlacement, PopoverPlacement> = { bottom: 'top', top: 'bottom', start: 'end', end: 'start' };

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, Math.max(min, max)));

/**
 * 021 research R17: where a popover goes, in viewport coordinates. The panel opens on the asked side with its start
 * edge on the anchor's start edge, flips to the opposite side when the asked one has no room and the other has, and
 * is then kept inside the viewport.
 */
export const popoverPosition = ({ anchor, size, viewport, placement, rtl, gap = 4, margin = 8 }: PopoverPositionInput) => {
  const place = (side: PopoverPlacement) => {
    // The physical side a logical one maps to.
    const onRight = side === 'end' ? !rtl : side === 'start' ? rtl : null;
    if (onRight === null) {
      return {
        left: rtl ? anchor.right - size.width : anchor.left,
        top: side === 'bottom' ? anchor.bottom + gap : anchor.top - gap - size.height,
      };
    }
    return { left: onRight ? anchor.right + gap : anchor.left - gap - size.width, top: anchor.top };
  };

  const fits = ({ left, top }: { left: number; top: number }) =>
    left >= margin && top >= margin && left + size.width <= viewport.width - margin && top + size.height <= viewport.height - margin;

  let side = placement;
  let at = place(side);
  if (!fits(at) && fits(place(OPPOSITE[side]))) {
    side = OPPOSITE[side];
    at = place(side);
  }

  return {
    left: clamp(at.left, margin, viewport.width - size.width - margin),
    top: clamp(at.top, margin, viewport.height - size.height - margin),
    placement: side,
  };
};
