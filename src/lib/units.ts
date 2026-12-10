import type { LengthUnit, PageScale } from './types';

/** Starts "Set scale" (click two points on the canvas). */
export const SET_SCALE_EVENT = 'netcraft:set-scale';

/**
 * Real-world lengths on scaled drawings (floor plans): parsing what people type ("30 ft", "12' 6\"", "9.5 m",
 * "250 cm") and formatting lengths back (feet and inches, or metres).
 */

/** Inches as plans write them: "6", "6.5", "1/2", "6 1/2" or "6-1/2" (0 when missing; null for a fraction over 0). */
export function inchesOf(s: string | undefined): number | null {
  if (!s) return 0;
  const m = s.trim().match(/^(?:(\d+(?:\.\d+)?)(?:\s+|\s*-\s*))?(\d+)\s*\/\s*(\d+)$/);
  if (!m) return Number(s);
  if (!Number(m[3])) return null;
  return Number(m[1] ?? 0) + Number(m[2]) / Number(m[3]);
}

/** Parses a typed distance into a value and unit; plain numbers use `fallback`. Returns null if unreadable. */
export function parseLength(text: string, fallback: LengthUnit = 'ft'): { value: number; unit: LengthUnit } | null {
  // Commas as cable lengths read them (length.ts): "1,200 ft" is twelve hundred, "1,5 m" is one and a half.
  const t = text.trim().toLowerCase().replace(/[“”″]/g, '"').replace(/[‘’′]/g, "'")
    .replace(/(\d),(\d{3})(?!\d)/g, '$1$2').replace(/,/g, '.');
  if (!t) return null;
  // Feet and inches: 12' 6", 12ft 6in, 12' , 6", and as plans write them: 12'-6", 12'-6 1/2", 1-1/2", 3/4"
  const fi = t.match(/^(?:(\d+(?:\.\d+)?)\s*(?:'|ft|feet|foot))?\s*-?\s*(?:(\d+(?:\.\d+)?(?:(?:\s+|\s*-\s*)\d+\s*\/\s*\d+)?|\d+\s*\/\s*\d+)\s*(?:"|in|inch|inches))?$/);
  if (fi && (fi[1] || fi[2])) {
    const inches = inchesOf(fi[2]);
    if (inches !== null) return { value: Number(fi[1] ?? 0) + inches / 12, unit: 'ft' };
  }
  const m = t.match(/^(\d+(?:\.\d+)?)\s*(m|meters?|metres?|cm|mm)?$/);
  if (!m) return null;
  const n = Number(m[1]);
  if (m[2] === 'cm') return { value: n / 100, unit: 'm' };
  if (m[2] === 'mm') return { value: n / 1000, unit: 'm' };
  if (m[2]) return { value: n, unit: 'm' };
  return { value: n, unit: fallback };
}

/** "42' 6"" for feet, "12.95 m" for metres. */
export function formatLength(value: number, unit: LengthUnit): string {
  if (unit === 'm') return `${value < 10 ? value.toFixed(2) : value.toFixed(1)} m`;
  let ft = Math.floor(value);
  let inch = Math.round((value - ft) * 12);
  if (inch === 12) { ft++; inch = 0; }
  return inch ? `${ft}' ${inch}"` : `${ft}'`;
}

/** Floor area of a w × h px box on a page with this scale: "120 sq ft" or "11.2 m²". */
export function realArea(w: number, h: number, scale: PageScale): string {
  const a = w * scale.perPx * h * scale.perPx;
  return scale.unit === 'm' ? `${a < 10 ? a.toFixed(1) : Math.round(a)} m²` : `${Math.round(a).toLocaleString()} sq ft`;
}

/** Page Setup → Drawing Scale presets (architectural and metric), as Visio offers them. 96 px = 1 paper inch. */
export const SCALE_PRESETS: { label: string; scale: PageScale }[] = [
  ...([['1/16" = 1\'', 1 / 16], ['1/8" = 1\'', 1 / 8], ['3/16" = 1\'', 3 / 16], ['1/4" = 1\'', 1 / 4], ['1/2" = 1\'', 1 / 2], ['1" = 1\'', 1]] as const)
    .map(([label, inPerFt]) => ({ label, scale: { perPx: 1 / (96 * inPerFt), unit: 'ft' as const } })),
  ...([20, 50, 100, 200, 500] as const).map((r) => ({ label: `1:${r}`, scale: { perPx: (0.0254 / 96) * r, unit: 'm' as const } })),
];

/** Real length of `px` diagram units on a page with this scale. */
export const realLength = (px: number, scale: PageScale) => formatLength(px * scale.perPx, scale.unit);

/**
 * Size (diagram px) at which a picture of a drawing that is really `w` × `h` (in `unit`) shows true to a page that
 * already has `scale`: a CAD or PDF plan inserted under walls already drawn lines up with them. Null when the result
 * would be unusable (under 20 px or over 200,000 px across).
 */
export function sizeAtScale(w: number, h: number, unit: LengthUnit, scale: PageScale): { width: number; height: number } | null {
  if (!(w > 0 && h > 0 && scale.perPx > 0)) return null;
  const k = (unit === scale.unit ? 1 : unit === 'ft' ? 0.3048 : 1 / 0.3048) / scale.perPx;
  const out = { width: w * k, height: h * k };
  return Math.max(out.width, out.height) < 20 || Math.max(out.width, out.height) > 200_000 ? null : out;
}

/** Scale from two points `px` apart that are really `distance` apart. */
export function scaleFrom(px: number, distance: { value: number; unit: LengthUnit }): PageScale | null {
  if (!(px > 0) || !(distance.value > 0)) return null;
  return { perPx: distance.value / px, unit: distance.unit };
}
