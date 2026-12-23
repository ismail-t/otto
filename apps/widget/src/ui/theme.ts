/**
 * Otto's palette. The widget always looks like Otto, whatever site it is on
 * (decided 2026-12-23): no client colours. Contrast meets WCAG 2.2 AA
 * (4.5:1 for text, 3:1 for UI parts), checked in the tests.
 */

/** Light only: Otto has no dark mode (decided 2026-12-22). */
export const PALETTE = {
  panel: '#FFFFFF',
  fg: '#16201C',
  muted: '#56635E',
  line: '#E3E7E4',
  tint: '#F2F5F3',
  field: '#FFFFFF',
  fieldLine: '#7D8A85',
  errBg: '#FDF1EF',
  errLine: '#D9988C',
  errFg: '#8A2416',
} as const;

function rgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Otto green: the send button, selected chips, the pinned element and focus rings. */
export const ACCENT = {
  accent: '#17785A',
  /** Text on an accent fill. */
  onAccent: '#FFFFFF',
  /** Accent used as text or an icon on the panel. */
  accentText: '#17785A',
  /** Focus ring colour. */
  ring: '#17785A',
} as const;
