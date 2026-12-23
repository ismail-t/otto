/**
 * Where the panel goes when feedback is about an element: next to it, like a
 * comment on the page. Below if it fits, else above, else to the right or
 * left. Null means it doesn't fit anywhere (or the element is off screen):
 * the panel then stays in its corner.
 */

export interface Rect {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

export interface Size {
  width: number;
  height: number;
}

const GAP = 12;
const MARGIN = 16;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

export function placeNear(
  target: Rect,
  panel: Size,
  view: Size,
): { top: number; left: number } | null {
  if (
    target.bottom < 0 ||
    target.top > view.height ||
    target.right < 0 ||
    target.left > view.width
  ) {
    return null;
  }
  const maxLeft = view.width - panel.width - MARGIN;
  const maxTop = view.height - panel.height - MARGIN;
  if (maxLeft < MARGIN || maxTop < MARGIN) return null;

  const left = clamp(target.left, MARGIN, maxLeft);
  if (target.bottom + GAP + panel.height <= view.height - MARGIN) {
    return { top: Math.max(target.bottom + GAP, MARGIN), left };
  }
  if (target.top - GAP - panel.height >= MARGIN) {
    return { top: target.top - GAP - panel.height, left };
  }
  const top = clamp(target.top, MARGIN, maxTop);
  if (target.right + GAP + panel.width <= view.width - MARGIN) {
    return { top, left: target.right + GAP };
  }
  if (target.left - GAP - panel.width >= MARGIN) {
    return { top, left: target.left - GAP - panel.width };
  }
  return null;
}
