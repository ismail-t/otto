/**
 * Otto's palette, and how a client's brand colour is fitted into it. The
 * brand colour only ever fills the send button, selected chips, the pinned
 * element and focus rings, and is swapped for a safe colour wherever it would
 * fail contrast (WCAG 2.2 AA: 4.5:1 for text, 3:1 for UI parts).
 */

export const DEFAULT_ACCENT = '#17785A';
export const INK = '#0D1A16';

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

export function normaliseHex(value: string | undefined): string {
  if (!value) return DEFAULT_ACCENT;
  const v = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(v)) return v.toUpperCase();
  if (/^#[0-9a-f]{3}$/i.test(v)) {
    return `#${[...v.slice(1)].map((c) => c + c).join('')}`.toUpperCase();
  }
  return DEFAULT_ACCENT;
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

export interface AccentTokens {
  accent: string;
  /** Text on an accent fill. */
  onAccent: string;
  /** Accent used as text or an icon on the panel. */
  accentText: string;
  /** Focus ring colour. */
  ring: string;
}

export function accentTokens(brand: string | undefined): AccentTokens {
  const accent = normaliseHex(brand);
  const p = PALETTE;
  const onAccent = contrast('#FFFFFF', accent) >= contrast(INK, accent) ? '#FFFFFF' : INK;
  let accentText = accent;
  if (contrast(accentText, p.panel) < 4.5) accentText = p.fg;
  const ring = contrast(accent, p.panel) >= 3 ? accent : p.fg;
  return { accent, onAccent, accentText, ring };
}
