/*
 * Floor-plan fixtures: stairs, an elevator, cubicles, desks, chairs and tables. Each is drawn from a list of simple
 * outlines (lines and closed outlines in the item's own box), so the canvas, the PDF and the Visio export draw the
 * same thing, at any size and any angle.
 */
import type { LengthUnit, PageScale } from './types';
import { sizeAtScale } from './units';

export type FixtureKind =
  | 'stairs' | 'stairs-l' | 'stairs-u' | 'elevator'
  | 'cubicle' | 'cubicle-2' | 'cubicle-4' | 'cubicle-6'
  | 'desk' | 'desk-l' | 'chair' | 'conference' | 'reception';

export interface FixtureDef {
  kind: FixtureKind;
  label: string;
  /** Real size, feet (width × depth as drawn at 0°). */
  ft: [number, number];
  title: string;
  group: 'Stairs' | 'Furniture';
}

export const FIXTURES: FixtureDef[] = [
  { kind: 'stairs', label: 'Stairs', ft: [4, 10], title: 'Straight stairs; the arrow points up', group: 'Stairs' },
  { kind: 'stairs-l', label: 'L stairs', ft: [8, 8], title: 'L-shaped stairs with a landing', group: 'Stairs' },
  { kind: 'stairs-u', label: 'U stairs', ft: [8, 10], title: 'U-shaped (switchback) stairs with a landing', group: 'Stairs' },
  { kind: 'elevator', label: 'Elevator', ft: [7, 7], title: 'Elevator shaft and car', group: 'Stairs' },
  { kind: 'cubicle', label: 'Cubicle', ft: [6, 6], title: 'One cubicle (6 × 6 ft); type a seat label like C-12', group: 'Furniture' },
  { kind: 'cubicle-2', label: '2 cubicles', ft: [12, 6], title: 'Two cubicles side by side', group: 'Furniture' },
  { kind: 'cubicle-4', label: '4-pod', ft: [12, 12], title: 'Four cubicles back to back', group: 'Furniture' },
  { kind: 'cubicle-6', label: '6-pod', ft: [18, 12], title: 'Six cubicles back to back', group: 'Furniture' },
  { kind: 'desk', label: 'Desk', ft: [5, 2.5], title: 'Straight desk', group: 'Furniture' },
  { kind: 'desk-l', label: 'L desk', ft: [6, 6], title: 'L-shaped (corner) desk', group: 'Furniture' },
  { kind: 'chair', label: 'Chair', ft: [2, 2], title: 'Office chair', group: 'Furniture' },
  { kind: 'conference', label: 'Meeting table', ft: [12, 7], title: 'Conference table with 10 seats', group: 'Furniture' },
  { kind: 'reception', label: 'Reception', ft: [8, 4], title: 'Curved reception desk', group: 'Furniture' },
];

export const fixtureDef = (k?: string) => FIXTURES.find((f) => f.kind === k);

/** Diagram px per foot on a page without a drawing scale. */
export const PX_PER_FT = 16;

/** The size a fixture is placed at: true to the page's drawing scale, else at 16 px per foot. */
export function fixtureSize(kind: FixtureKind, scale?: PageScale): { width: number; height: number } {
  const def = fixtureDef(kind)!;
  const [w, h] = def.ft;
  const at = scale ? sizeAtScale(w, h, 'ft' as LengthUnit, scale) : null;
  return at ? { width: Math.round(at.width * 10) / 10, height: Math.round(at.height * 10) / 10 } : { width: w * PX_PER_FT, height: h * PX_PER_FT };
}

/**
 * One outline of a fixture, in px of its own box (0,0 top-left). `fill`: 'shape' takes the shape's fill colour,
 * 'tint' a light shade of its line colour (desk tops), 'none' is a line. `weight`: line weight in multiples of the
 * normal one (cubicle partitions are thicker).
 */
export interface FixturePart {
  pts: [number, number][];
  closed: boolean;
  fill: 'shape' | 'tint' | 'none';
  weight?: number;
}

const rect = (x: number, y: number, w: number, h: number, fill: FixturePart['fill'] = 'shape', weight?: number): FixturePart =>
  ({ pts: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], closed: true, fill, weight });
const line = (pts: [number, number][], weight?: number): FixturePart => ({ pts, closed: false, fill: 'none', weight });
function ellipse(cx: number, cy: number, rx: number, ry: number, fill: FixturePart['fill'] = 'shape', n = 20): FixturePart {
  const pts: [number, number][] = [];
  for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; pts.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]); }
  return { pts, closed: true, fill };
}
/** An arrow along a path, its head at the last point. */
function arrow(pts: [number, number][], head: number): FixturePart[] {
  const [ax, ay] = pts[pts.length - 2], [bx, by] = pts[pts.length - 1];
  const a = Math.atan2(by - ay, bx - ax);
  const side = (d: number): [number, number] => [bx - head * Math.cos(a + d), by - head * Math.sin(a + d)];
  return [line(pts), line([side(0.5), [bx, by], side(-0.5)])];
}
/** Treads across a flight: `n` lines across the box, square to the direction of travel. */
function treads(x: number, y: number, w: number, h: number, along: 'x' | 'y', n: number): FixturePart[] {
  const out: FixturePart[] = [];
  for (let i = 1; i < n; i++) {
    out.push(along === 'y' ? line([[x, y + (h * i) / n], [x + w, y + (h * i) / n]]) : line([[x + (w * i) / n, y], [x + (w * i) / n, y + h]]));
  }
  return out;
}
const treadCount = (run: number, width: number) => Math.max(4, Math.min(16, Math.round(run / Math.max(1, width * 0.28))));

/** Cubicles in `cols` × `rows` (1 or 2): partitions on three sides, a corner desk and a chair; two rows back to back. */
function cubicles(w: number, h: number, cols: number, rows: 1 | 2): FixturePart[] {
  const out: FixturePart[] = [];
  const cw = w / cols, ch = h / rows;
  const d = Math.min(cw, ch) * 0.38; // desk depth
  for (let r = 0; r < rows; r++) {
    const y = r * ch;
    // The bottom row of a pod (and a single row) has its back wall at the top and opens downward; the top row of a
    // pod is the same turned over (back to back along the middle).
    const flip = rows === 2 && r === 0;
    const at = ([px, py]: [number, number]): [number, number] => [px, flip ? y + ch - (py - y) : py];
    for (let c = 0; c < cols; c++) {
      const x = c * cw;
      // Desk along the back and down the right-hand partition, as an L.
      out.push({ pts: ([[x, y], [x + cw, y], [x + cw, y + ch * 0.65], [x + cw - d, y + ch * 0.65], [x + cw - d, y + d], [x, y + d]] as [number, number][]).map(at), closed: true, fill: 'tint' });
      const chair = at([x + cw * 0.42, y + d * 1.6]);
      out.push(ellipse(chair[0], chair[1], d * 0.32, d * 0.32));
    }
    // Partitions: the back wall and the side panels; the front is open.
    out.push(line([at([0, y]), at([w, y])], 2.4));
    for (let c = 0; c <= cols; c++) out.push(line([at([c * cw, y]), at([c * cw, y + ch * 0.92])], 2.4));
  }
  return out;
}

/** The outlines that draw a fixture in a `w` × `h` box. */
export function fixtureParts(kind: FixtureKind, w: number, h: number): FixturePart[] {
  const head = Math.max(4, Math.min(w, h) * 0.12);
  switch (kind) {
    case 'stairs': {
      const n = treadCount(h, w);
      return [rect(0, 0, w, h), ...treads(0, 0, w, h, 'y', n), ...arrow([[w / 2, h - h / n / 2], [w / 2, h / n / 2]], head)];
    }
    case 'stairs-l': {
      // Up the left flight, across the landing (top left), along the top flight to the right.
      const fw = w * 0.45, fh = h * 0.45;
      const n = treadCount(h - fh, fw);
      return [
        rect(0, fh, fw, h - fh), ...treads(0, fh, fw, h - fh, 'y', n),
        rect(0, 0, fw, fh),
        rect(fw, 0, w - fw, fh), ...treads(fw, 0, w - fw, fh, 'x', treadCount(w - fw, fh)),
        ...arrow([[fw / 2, h - (h - fh) / n / 2], [fw / 2, fh / 2], [w - (w - fw) / n / 2, fh / 2]], head),
      ];
    }
    case 'stairs-u': {
      // Up the left flight, across the landing at the top, down the right flight.
      const fw = w * 0.47, lh = h * 0.3, well = w - fw * 2;
      const n = treadCount(h - lh, fw);
      return [
        rect(0, 0, w, lh),
        rect(0, lh, fw, h - lh), ...treads(0, lh, fw, h - lh, 'y', n),
        rect(fw + well, lh, fw, h - lh), ...treads(fw + well, lh, fw, h - lh, 'y', n),
        ...arrow([[fw / 2, h - (h - lh) / n / 2], [fw / 2, lh / 2], [w - fw / 2, lh / 2], [w - fw / 2, h - (h - lh) / n / 2]], head),
      ];
    }
    case 'elevator': {
      const i = Math.min(w, h) * 0.12;
      return [
        rect(0, 0, w, h),
        rect(i, i, w - i * 2, h - i * 2, 'tint'),
        line([[i, i], [w - i, h - i]]), line([[w - i, i], [i, h - i]]),
        line([[w * 0.25, h], [w * 0.75, h]], 3),
      ];
    }
    case 'cubicle': return cubicles(w, h, 1, 1);
    case 'cubicle-2': return cubicles(w, h, 2, 1);
    case 'cubicle-4': return cubicles(w, h, 2, 2);
    case 'cubicle-6': return cubicles(w, h, 3, 2);
    case 'desk': return [rect(0, 0, w, h, 'tint'), line([[w * 0.3, h * 0.82], [w * 0.7, h * 0.82]])];
    case 'desk-l': {
      const d = Math.min(w, h) * 0.42;
      return [{ pts: [[0, 0], [w, 0], [w, h], [w - d, h], [w - d, d], [0, d]], closed: true, fill: 'tint' }];
    }
    case 'chair':
      return [
        ellipse(w / 2, h * 0.56, w * 0.4, h * 0.38),
        { pts: [[w * 0.12, h * 0.12], [w * 0.88, h * 0.12], [w * 0.88, h * 0.26], [w * 0.12, h * 0.26]], closed: true, fill: 'tint' },
      ];
    case 'conference': {
      // The table, with seats round it: four along each long side, one at each end.
      const r = Math.min(w, h) * 0.08, sx = Math.max(w * 0.13, r * 2.5), sy = Math.max(h * 0.22, r * 2.5);
      const out: FixturePart[] = [ellipse(w / 2, h / 2, w / 2 - sx, h / 2 - sy, 'tint', 28)];
      for (let i = 0; i < 4; i++) {
        const cx = sx + ((w - sx * 2) * (i + 0.5)) / 4;
        out.push(ellipse(cx, sy - r * 1.3, r, r), ellipse(cx, h - sy + r * 1.3, r, r));
      }
      out.push(ellipse(sx - r * 1.4, h / 2, r, r), ellipse(w - sx + r * 1.4, h / 2, r, r));
      return out;
    }
    case 'reception': {
      // A curved counter: an arc band, open toward the bottom (the staff side).
      const outer: [number, number][] = [], inner: [number, number][] = [];
      const cx = w / 2, cy = h, t = Math.min(w, h) * 0.32;
      for (let i = 0; i <= 16; i++) {
        const a = Math.PI + (i / 16) * Math.PI;
        outer.push([cx + (w / 2) * Math.cos(a), cy + h * Math.sin(a)]);
        inner.push([cx + (w / 2 - t) * Math.cos(a), cy + (h - t) * Math.sin(a)]);
      }
      return [{ pts: [...outer, ...inner.reverse()], closed: true, fill: 'tint' }];
    }
  }
}

/** A point of a box turned `deg` degrees clockwise (the screen's way) about the box's centre. */
export function turnPoint(p: [number, number], w: number, h: number, deg: number): [number, number] {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const x = p[0] - w / 2, y = p[1] - h / 2;
  return [w / 2 + x * c - y * s, h / 2 + x * s + y * c];
}
