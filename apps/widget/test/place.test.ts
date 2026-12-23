import { describe, expect, it } from 'vitest';
import { placeNear } from '../src/ui/place';

const view = { width: 1200, height: 800 };
const panel = { width: 368, height: 300 };
const at = (top: number, left: number, height = 40, width = 120) => ({
  top,
  left,
  bottom: top + height,
  right: left + width,
});

describe('placing the panel next to the pinned element', () => {
  it('goes below the element, lined up with its left edge', () => {
    expect(placeNear(at(100, 200), panel, view)).toEqual({ top: 152, left: 200 });
  });

  it('goes above when there is no room below', () => {
    expect(placeNear(at(600, 200), panel, view)).toEqual({ top: 288, left: 200 });
  });

  it('stays inside the screen at the right edge', () => {
    expect(placeNear(at(100, 1150, 40, 40), panel, view)?.left).toBe(1200 - 368 - 16);
  });

  it('goes beside a tall element when neither above nor below fits', () => {
    expect(placeNear(at(50, 100, 700, 300), panel, view)).toEqual({ top: 50, left: 412 });
  });

  it('stays in its corner when the element is off screen or nothing fits', () => {
    expect(placeNear(at(-200, 100), panel, view)).toBeNull();
    expect(placeNear(at(900, 100), panel, view)).toBeNull();
    expect(placeNear(at(10, 10), panel, { width: 380, height: 320 })).toBeNull();
  });
});
