/** Number Shapes (Visio add-on): give devices or shapes numbered names in a reading order. */

export type NumberOrder = 'rows' | 'columns' | 'selection';
export type NumberPlace = 'replace' | 'before' | 'after';

export interface NumberOptions {
  start: number;
  step: number;
  /** Pad with leading zeros to this many digits (1 = none). */
  digits: number;
  prefix: string;
  place: NumberPlace;
  /** Take off a number the name already has (renumbering), at the end for "after" or the start for "before". */
  renumber: boolean;
}

export interface NumberItem { id: string; x: number; y: number; w: number; h: number; text: string }

/**
 * Reading order: "rows" = top to bottom, left to right within a row (items whose centres are within half a typical
 * height count as one row); "columns" the same turned; "selection" keeps the given order.
 */
export function orderItems<T extends NumberItem>(items: T[], order: NumberOrder): T[] {
  if (order === 'selection' || items.length < 2) return [...items];
  const along = order === 'rows' ? (i: T) => i.y + i.h / 2 : (i: T) => i.x + i.w / 2;
  const across = order === 'rows' ? (i: T) => i.x + i.w / 2 : (i: T) => i.y + i.h / 2;
  const size = (i: T) => (order === 'rows' ? i.h : i.w);
  const sorted = [...items].sort((a, b) => along(a) - along(b));
  const tol = (sorted.reduce((s, i) => s + size(i), 0) / sorted.length) / 2;
  const bands: T[][] = [];
  for (const it of sorted) {
    const band = bands.at(-1);
    if (band && Math.abs(along(it) - along(band[0])) <= tol) band.push(it);
    else bands.push([it]);
  }
  return bands.flatMap((b) => b.sort((a, c) => across(a) - across(c)));
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The new text for the item at position `i` (0-based) in the order. Renumbering takes off the number the name already
 * has, with the prefix in front of it ("Lobby AP-01" with prefix "AP-" is "Lobby AP-02", not "Lobby AP AP-02"), and
 * only a whole number: the 5 of "Cam 10.0.0.5" or the 2 of "2nd floor" isn't a number to replace.
 */
export function numberText(old: string, i: number, o: NumberOptions): string {
  const n = `${o.prefix}${String(o.start + i * o.step).padStart(Math.max(1, o.digits), '0')}`;
  const t = old.trim();
  if (o.place === 'replace' || !t) return n;
  // The prefix as written before the number, with whatever separated them ("AP 01", "AP-01").
  const pre = o.prefix.trim() ? `(?:${escapeRe(o.prefix.trim())}[\\s#_-]*)?` : '';
  if (o.place === 'after') return `${o.renumber ? t.replace(new RegExp(`(?:^|[\\s#_-]+|(?<=[A-Za-z]))${pre}\\d+$`), '') : t} ${n}`.trim();
  return `${n} ${o.renumber ? t.replace(new RegExp(`^${pre}\\d+(?=$|[\\s#_-]|\\.\\s)[\\s.#_-]*`), '') : t}`.trim();
}

/**
 * Whether Number Shapes may rename an item: not locked, not on a hidden or locked layer, and not a rack-only device
 * (it isn't on the page), the same reach as Select All and Delete.
 */
export function canNumber(n: { data?: { locked?: boolean; layer?: unknown; showOn?: unknown } }, blockedLayers: Set<string>): boolean {
  const d = n.data ?? {};
  return !d.locked && d.showOn !== 'rack' && !(typeof d.layer === 'string' && blockedLayers.has(d.layer));
}
