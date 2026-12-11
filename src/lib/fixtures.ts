/*
 * Floor-plan fixtures: stairs, an elevator, cubicles, desks, chairs and tables. Each is drawn from a list of simple
 * outlines (lines and closed outlines in the item's own box), so the canvas, the PDF and the Visio export draw the
 * same thing, at any size and any angle.
 */
import type { LengthUnit, PageScale } from './types';
import { sizeAtScale } from './units';

export type FixtureKind =
  | 'stairs' | 'stairs-l' | 'stairs-u' | 'stairs-spiral' | 'landing' | 'ramp' | 'elevator' | 'escalator'
  | 'door-sliding' | 'door-pocket' | 'door-bifold' | 'door-overhead' | 'door-revolving' | 'opening' | 'column-square' | 'column-round'
  | 'cubicle' | 'cubicle-2' | 'cubicle-4' | 'cubicle-6' | 'workstation' | 'workstation-u' | 'panel' | 'pedestal'
  | 'desk' | 'desk-l' | 'chair' | 'guest-chair' | 'stool' | 'conference' | 'reception'
  | 'table' | 'table-round' | 'table-racetrack' | 'table-boat' | 'table-training'
  | 'credenza' | 'file-cabinet' | 'file-lateral' | 'bookshelf' | 'storage' | 'sofa' | 'sofa-2' | 'lounge-chair'
  | 'copier' | 'projector' | 'screen' | 'whiteboard' | 'plant' | 'coat-rack' | 'waste-bin' | 'outlet' | 'data-jack'
  | 'toilet' | 'urinal' | 'toilet-stall' | 'sink-counter' | 'kitchen-sink' | 'fridge' | 'microwave' | 'water-cooler' | 'coffee' | 'vending';

export type FixtureGroup = 'Walls' | 'Building' | 'Cubicles' | 'Furniture' | 'Equipment' | 'Restrooms';

/** The Shapes window's headings for the groups, in order (Visio's stencil names, near enough). */
export const FIXTURE_GROUPS: { group: FixtureGroup; title: string }[] = [
  { group: 'Walls', title: 'Doors, Openings and Columns' },
  { group: 'Building', title: 'Building Core' },
  { group: 'Cubicles', title: 'Cubicles' },
  { group: 'Furniture', title: 'Office Furniture' },
  { group: 'Equipment', title: 'Office Equipment' },
  { group: 'Restrooms', title: 'Restrooms and Break Room' },
];

export interface FixtureDef {
  kind: FixtureKind;
  label: string;
  /** Real size, feet (width × depth as drawn at 0°). */
  ft: [number, number];
  title: string;
  group: FixtureGroup;
  /**
   * Set into a wall, like a window: it snaps onto the wall's line (along its width, centred on its depth) and cuts the
   * wall away across `gap` (fractions of its width; all of it by default). At 0° its room side is the top.
   */
  wall?: boolean;
  gap?: [number, number];
}

export const FIXTURES: FixtureDef[] = [
  { kind: 'door-sliding', label: 'Sliding door', ft: [6, 1], title: 'Sliding glass door, two panels; drop it on a wall', group: 'Walls', wall: true },
  { kind: 'door-pocket', label: 'Pocket door', ft: [6, 1], title: 'Pocket door: the left half opens, the leaf slides into the wall on the right; drop it on a wall', group: 'Walls', wall: true, gap: [0, 0.5] },
  { kind: 'door-bifold', label: 'Bi-fold door', ft: [4, 1.5], title: 'Bi-fold (closet) door, folding into the room; drop it on a wall', group: 'Walls', wall: true },
  { kind: 'door-overhead', label: 'Overhead door', ft: [10, 2], title: 'Overhead (garage or loading-dock) door, shown raised; drop it on a wall', group: 'Walls', wall: true },
  { kind: 'door-revolving', label: 'Revolving door', ft: [7, 7], title: 'Revolving door; drop it on a wall', group: 'Walls', wall: true },
  { kind: 'opening', label: 'Opening', ft: [3, 0.75], title: 'A doorway with no door: a gap in the wall; drop it on a wall', group: 'Walls', wall: true },
  { kind: 'column-square', label: 'Column', ft: [2, 2], title: 'Square (rectangular) column', group: 'Walls' },
  { kind: 'column-round', label: 'Round column', ft: [2, 2], title: 'Round column', group: 'Walls' },
  { kind: 'stairs', label: 'Stairs', ft: [4, 10], title: 'Straight stairs; the arrow points up', group: 'Building' },
  { kind: 'stairs-l', label: 'L stairs', ft: [8, 8], title: 'L-shaped stairs with a landing', group: 'Building' },
  { kind: 'stairs-u', label: 'U stairs', ft: [8, 10], title: 'U-shaped (switchback) stairs with a landing', group: 'Building' },
  { kind: 'stairs-spiral', label: 'Spiral stairs', ft: [6, 6], title: 'Spiral staircase; the arrow points up', group: 'Building' },
  { kind: 'landing', label: 'Landing', ft: [4, 4], title: 'Stair landing', group: 'Building' },
  { kind: 'ramp', label: 'Ramp', ft: [4, 12], title: 'Ramp; the arrow points up', group: 'Building' },
  { kind: 'elevator', label: 'Elevator', ft: [7, 7], title: 'Elevator shaft and car', group: 'Building' },
  { kind: 'escalator', label: 'Escalator', ft: [4, 14], title: 'Escalator; the arrow points the way it runs', group: 'Building' },
  { kind: 'cubicle', label: 'Cubicle', ft: [6, 6], title: 'One cubicle (6 × 6 ft); type a seat label like C-12', group: 'Cubicles' },
  { kind: 'cubicle-2', label: '2 cubicles', ft: [12, 6], title: 'Two cubicles side by side', group: 'Cubicles' },
  { kind: 'cubicle-4', label: '4-pod', ft: [12, 12], title: 'Four cubicles back to back', group: 'Cubicles' },
  { kind: 'cubicle-6', label: '6-pod', ft: [18, 12], title: 'Six cubicles back to back', group: 'Cubicles' },
  { kind: 'workstation', label: 'Workstation', ft: [6, 4], title: 'Straight workstation: a desk against a panel, with its chair', group: 'Cubicles' },
  { kind: 'workstation-u', label: 'U workstation', ft: [8, 7], title: 'U-shaped workstation with panels on three sides', group: 'Cubicles' },
  { kind: 'panel', label: 'Panel', ft: [6, 0.25], title: 'Cubicle panel (partition); stretch it to any length', group: 'Cubicles' },
  { kind: 'pedestal', label: 'Pedestal', ft: [1.25, 2], title: 'Pedestal (drawer unit) under a desk', group: 'Cubicles' },
  { kind: 'desk', label: 'Desk', ft: [5, 2.5], title: 'Straight desk', group: 'Furniture' },
  { kind: 'desk-l', label: 'L desk', ft: [6, 6], title: 'L-shaped (corner) desk', group: 'Furniture' },
  { kind: 'chair', label: 'Chair', ft: [2, 2], title: 'Office chair', group: 'Furniture' },
  { kind: 'guest-chair', label: 'Guest chair', ft: [2, 2], title: 'Guest (side) chair', group: 'Furniture' },
  { kind: 'stool', label: 'Stool', ft: [1.5, 1.5], title: 'Stool', group: 'Furniture' },
  { kind: 'conference', label: 'Meeting table', ft: [12, 7], title: 'Conference table with 10 seats', group: 'Furniture' },
  { kind: 'table-racetrack', label: 'Racetrack table', ft: [14, 7], title: 'Racetrack conference table with 10 seats', group: 'Furniture' },
  { kind: 'table-boat', label: 'Boat table', ft: [16, 7], title: 'Boat-shaped conference table with 12 seats', group: 'Furniture' },
  { kind: 'table-round', label: 'Round table', ft: [6, 6], title: 'Round table with 4 seats', group: 'Furniture' },
  { kind: 'table-training', label: 'Training table', ft: [6, 4], title: 'Training (classroom) table with 2 seats', group: 'Furniture' },
  { kind: 'table', label: 'Table', ft: [6, 3], title: 'Plain table', group: 'Furniture' },
  { kind: 'reception', label: 'Reception', ft: [8, 4], title: 'Curved reception desk', group: 'Furniture' },
  { kind: 'credenza', label: 'Credenza', ft: [6, 1.75], title: 'Credenza (low cabinet behind a desk)', group: 'Furniture' },
  { kind: 'file-cabinet', label: 'File cabinet', ft: [1.25, 2.25], title: 'Vertical file cabinet; the drawers face down', group: 'Furniture' },
  { kind: 'file-lateral', label: 'Lateral file', ft: [3, 1.5], title: 'Lateral file cabinet; the drawers face down', group: 'Furniture' },
  { kind: 'bookshelf', label: 'Bookshelf', ft: [3, 1], title: 'Bookshelf', group: 'Furniture' },
  { kind: 'storage', label: 'Storage', ft: [3, 2], title: 'Storage unit (cabinet)', group: 'Furniture' },
  { kind: 'sofa', label: 'Sofa', ft: [7, 3], title: 'Three-seat sofa', group: 'Furniture' },
  { kind: 'sofa-2', label: '2-seat sofa', ft: [5, 3], title: 'Two-seat sofa (love seat)', group: 'Furniture' },
  { kind: 'lounge-chair', label: 'Lounge chair', ft: [3, 3], title: 'Lounge (arm) chair', group: 'Furniture' },
  { kind: 'copier', label: 'Copier', ft: [4, 2.5], title: 'Copier with its output tray', group: 'Equipment' },
  { kind: 'projector', label: 'Projector', ft: [1.5, 1.25], title: 'Projector; the lens faces up', group: 'Equipment' },
  { kind: 'screen', label: 'Screen', ft: [8, 0.75], title: 'Projection screen', group: 'Equipment' },
  { kind: 'whiteboard', label: 'Whiteboard', ft: [6, 0.5], title: 'Whiteboard (marker board) on a wall', group: 'Equipment' },
  { kind: 'plant', label: 'Plant', ft: [2, 2], title: 'Potted plant', group: 'Equipment' },
  { kind: 'coat-rack', label: 'Coat rack', ft: [1.5, 1.5], title: 'Coat rack', group: 'Equipment' },
  { kind: 'waste-bin', label: 'Waste bin', ft: [1.25, 1.25], title: 'Waste can', group: 'Equipment' },
  { kind: 'outlet', label: 'Power outlet', ft: [1, 1], title: 'Power outlet (duplex receptacle symbol)', group: 'Equipment' },
  { kind: 'data-jack', label: 'Data jack', ft: [1, 1], title: 'Data or phone jack (wall outlet symbol)', group: 'Equipment' },
  { kind: 'toilet', label: 'Toilet', ft: [1.75, 2.5], title: 'Toilet; the tank is at the top', group: 'Restrooms' },
  { kind: 'urinal', label: 'Urinal', ft: [1.5, 1.25], title: 'Urinal; the wall is at the top', group: 'Restrooms' },
  { kind: 'toilet-stall', label: 'Toilet stall', ft: [3, 5], title: 'Toilet stall with its partitions and door', group: 'Restrooms' },
  { kind: 'sink-counter', label: 'Sink counter', ft: [6, 2], title: 'Washroom counter with two sinks', group: 'Restrooms' },
  { kind: 'kitchen-sink', label: 'Kitchen sink', ft: [3, 2], title: 'Double kitchen sink in a counter', group: 'Restrooms' },
  { kind: 'fridge', label: 'Refrigerator', ft: [3, 2.5], title: 'Refrigerator; the door faces down', group: 'Restrooms' },
  { kind: 'microwave', label: 'Microwave', ft: [2, 1.5], title: 'Microwave', group: 'Restrooms' },
  { kind: 'water-cooler', label: 'Water cooler', ft: [1.25, 1.25], title: 'Water cooler', group: 'Restrooms' },
  { kind: 'coffee', label: 'Coffee maker', ft: [1.5, 1.5], title: 'Coffee maker', group: 'Restrooms' },
  { kind: 'vending', label: 'Vending', ft: [3, 3], title: 'Vending machine; the front faces down', group: 'Restrooms' },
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
  /** Drawn dashed (things overhead, hidden or out of sight, as on an architect's plan). */
  dashed?: boolean;
}

/** The part of a wall item's box (at 0°) cut out of the wall it is set into: `thickness` deep about its middle line. */
export function wallGapBox(def: FixtureDef, w: number, h: number, thickness: number): { x: number; y: number; w: number; h: number } {
  const [a, b] = def.gap ?? [0, 1];
  return { x: a * w, y: h / 2 - thickness / 2, w: (b - a) * w, h: thickness };
}

const rect = (x: number, y: number, w: number, h: number, fill: FixturePart['fill'] = 'shape', weight?: number): FixturePart =>
  ({ pts: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], closed: true, fill, weight });
const line = (pts: [number, number][], weight?: number): FixturePart => ({ pts, closed: false, fill: 'none', weight });
const dashed = (p: FixturePart): FixturePart => ({ ...p, dashed: true });
function ellipse(cx: number, cy: number, rx: number, ry: number, fill: FixturePart['fill'] = 'shape', n = 20): FixturePart {
  const pts: [number, number][] = [];
  for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; pts.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]); }
  return { pts, closed: true, fill };
}
/** Points along an elliptical arc from angle a0 to a1 (radians, the screen's way: clockwise from +x). */
function arcPts(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, n = 12): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i <= n; i++) { const a = a0 + ((a1 - a0) * i) / n; out.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]); }
  return out;
}
/** Seats (round, the shape's fill) at the given centres. */
const seats = (at: [number, number][], r: number): FixturePart[] => at.map(([x, y]) => ellipse(x, y, r, r, 'shape', 14));

/** A sofa or armchair, back at the top: the back and arms shaded, `n` seat cushions. */
function sofa(w: number, h: number, n: number): FixturePart[] {
  const arm = Math.min(w * 0.12, h * 0.25), back = h * 0.3;
  const out: FixturePart[] = [rect(0, 0, w, back, 'tint'), rect(0, 0, arm, h, 'tint'), rect(w - arm, 0, arm, h, 'tint')];
  const cw = (w - arm * 2) / n;
  for (let i = 0; i < n; i++) out.push(rect(arm + cw * i, back, cw, h * 0.92 - back));
  return out;
}

/** A conference table of the given outline (its top and bottom edges, left to right) with seats along both sides and one at each end. */
function seatedTable(w: number, h: number, perSide: number, kind: 'stadium' | 'boat'): FixturePart[] {
  const r = Math.min(w / (perSide * 2 + 4), h * 0.1);
  const sx = r * 2.8, sy = r * 2.8;
  const tw = w - sx * 2, th = h - sy * 2, cy = h / 2;
  // The table's half-height at t (0..1 along it), as a fraction of the full: a stadium rounds off at its ends, a boat
  // bulges in the middle.
  const rr = Math.min(th / 2, tw / 2);
  const edge = (t: number) => {
    if (kind === 'boat') return 0.6 + 0.4 * Math.sin(Math.PI * t);
    const x = tw * t, d = x < rr ? rr - x : x > tw - rr ? x - (tw - rr) : 0;
    return Math.sqrt(Math.max(0, rr * rr - d * d)) / (th / 2);
  };
  // Top edge left to right, then the bottom edge back.
  const top: [number, number][] = [], bottom: [number, number][] = [];
  const n = 24;
  if (kind === 'stadium') {
    top.push(...arcPts(sx + rr, cy, rr, rr, Math.PI, Math.PI * 1.5, 8), ...arcPts(w - sx - rr, cy, rr, rr, Math.PI * 1.5, Math.PI * 2, 8));
    bottom.push(...arcPts(w - sx - rr, cy, rr, rr, 0, Math.PI / 2, 8), ...arcPts(sx + rr, cy, rr, rr, Math.PI / 2, Math.PI, 8));
  } else {
    for (let i = 0; i <= n; i++) top.push([sx + (tw * i) / n, cy - (th / 2) * edge(i / n)]);
    for (let i = n; i >= 0; i--) bottom.push([sx + (tw * i) / n, cy + (th / 2) * edge(i / n)]);
  }
  const out: FixturePart[] = [{ pts: [...top, ...bottom], closed: true, fill: 'tint' }];
  const at: [number, number][] = [];
  for (let i = 0; i < perSide; i++) {
    const t = (i + 0.5) / perSide;
    const half = (th / 2) * edge(t);
    at.push([sx + tw * t, cy - half - r * 1.3], [sx + tw * t, cy + half + r * 1.3]);
  }
  at.push([sx - r * 1.4, cy], [w - sx + r * 1.4, cy]);
  return [...out, ...seats(at, r)];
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

    // Building core.
    case 'stairs-spiral': {
      const cx = w / 2, cy = h / 2, rx = w / 2, ry = h / 2;
      const out: FixturePart[] = [ellipse(cx, cy, rx, ry, 'shape', 32), ellipse(cx, cy, rx * 0.14, ry * 0.14, 'tint', 12)];
      for (let i = 0; i < 12; i++) {
        const a = -Math.PI / 2 + (i / 12) * Math.PI * 2;
        out.push(line([[cx + rx * 0.14 * Math.cos(a), cy + ry * 0.14 * Math.sin(a)], [cx + rx * Math.cos(a), cy + ry * Math.sin(a)]]));
      }
      // Up the treads clockwise, most of the way round.
      return [...out, ...arrow(arcPts(cx, cy, rx * 0.62, ry * 0.62, Math.PI * 0.5, Math.PI * 2.2, 16), head)];
    }
    case 'landing': return [rect(0, 0, w, h)];
    case 'ramp':
      return [rect(0, 0, w, h), line([[0, h], [w / 2, 0]]), line([[w, h], [w / 2, 0]]), ...arrow([[w / 2, h * 0.92], [w / 2, h * 0.12]], head)];
    case 'escalator': {
      const ix = w * 0.18, iy = h * 0.1;
      return [rect(0, 0, w, h), rect(ix, iy, w - ix * 2, h - iy * 2, 'tint'), ...treads(ix, iy, w - ix * 2, h - iy * 2, 'y', treadCount(h - iy * 2, w - ix * 2)),
        ...arrow([[w / 2, h - iy * 1.5], [w / 2, iy * 1.5]], head)];
    }

    // Doors and openings set into walls: at 0° the wall runs across the middle, the room is at the top.
    case 'door-sliding': {
      const m = h / 2, ph = h * 0.18;
      return [line([[0, h * 0.05], [0, h * 0.95]]), line([[w, h * 0.05], [w, h * 0.95]]),
        rect(w * 0.03, m - ph - h * 0.02, w * 0.52, ph), rect(w * 0.45, m + h * 0.02, w * 0.52, ph)];
    }
    case 'door-pocket': {
      const m = h / 2, ph = h * 0.16;
      return [line([[0, h * 0.05], [0, h * 0.95]]), dashed(rect(w * 0.5, m - h * 0.3, w * 0.48, h * 0.6, 'none')), rect(w * 0.2, m - ph / 2, w * 0.76, ph)];
    }
    case 'door-bifold': {
      const m = h / 2, up = h * 0.44;
      return [line([[0, h * 0.25], [0, h * 0.75]]), line([[w, h * 0.25], [w, h * 0.75]]),
        line([[0, m], [w / 4, m - up], [w / 2, m]], 1.6), line([[w, m], [w * 0.75, m - up], [w / 2, m]], 1.6)];
    }
    case 'door-overhead': {
      const m = h / 2;
      return [line([[0, h * 0.3], [0, h * 0.7]]), line([[w, h * 0.3], [w, h * 0.7]]), line([[0, m], [w, m]], 1.6), dashed(rect(0, h * 0.04, w, m - h * 0.04, 'none'))];
    }
    case 'door-revolving': {
      const cx = w / 2, cy = h / 2, rx = w / 2, ry = h / 2;
      const out: FixturePart[] = [{ ...ellipse(cx, cy, rx, ry, 'none', 32) }];
      for (const a of [Math.PI / 4, (Math.PI * 3) / 4]) {
        out.push(line([[cx - rx * 0.96 * Math.cos(a), cy - ry * 0.96 * Math.sin(a)], [cx + rx * 0.96 * Math.cos(a), cy + ry * 0.96 * Math.sin(a)]], 1.6));
      }
      return out;
    }
    case 'opening': return [line([[0, 0], [0, h]]), line([[w, 0], [w, h]])];
    case 'column-square': return [rect(0, 0, w, h, 'tint', 1.4), line([[0, 0], [w, h]]), line([[w, 0], [0, h]])];
    case 'column-round': return [ellipse(w / 2, h / 2, w / 2, h / 2, 'tint', 24)];

    // Cubicle parts.
    case 'workstation': {
      const d = h * 0.45;
      return [rect(0, 0, w, d, 'tint'), line([[0, 0], [w, 0]], 2.4), ...seats([[w / 2, d + (h - d) * 0.45]], Math.min(w * 0.12, (h - d) * 0.4))];
    }
    case 'workstation-u': {
      const d = Math.min(w, h) * 0.3;
      return [
        { pts: [[0, 0], [w, 0], [w, h], [w - d, h], [w - d, d], [d, d], [d, h], [0, h]], closed: true, fill: 'tint' },
        line([[0, h], [0, 0], [w, 0], [w, h]], 2.4),
        ...seats([[w / 2, d + (h - d) * 0.5]], Math.min(w - d * 2, h - d) * 0.22),
      ];
    }
    case 'panel': return [rect(0, 0, w, h, 'tint')];
    case 'pedestal': return [rect(0, 0, w, h), line([[0, h / 3], [w, h / 3]]), line([[0, (h * 2) / 3], [w, (h * 2) / 3]]), line([[w * 0.35, h * 0.92], [w * 0.65, h * 0.92]])];

    // Office furniture.
    case 'guest-chair': return [rect(w * 0.1, h * 0.25, w * 0.8, h * 0.7), rect(w * 0.1, h * 0.05, w * 0.8, h * 0.2, 'tint')];
    case 'stool': return [ellipse(w / 2, h / 2, w * 0.45, h * 0.45), ellipse(w / 2, h / 2, w * 0.15, h * 0.15, 'none', 12)];
    case 'table': return [rect(0, 0, w, h, 'tint')];
    case 'table-round': {
      const r = Math.min(w, h) * 0.1, cx = w / 2, cy = h / 2;
      return [ellipse(cx, cy, w * 0.3, h * 0.3, 'tint', 28), ...seats([[cx, cy - h * 0.39], [cx, cy + h * 0.39], [cx - w * 0.39, cy], [cx + w * 0.39, cy]], r)];
    }
    case 'table-racetrack': return seatedTable(w, h, 4, 'stadium');
    case 'table-boat': return seatedTable(w, h, 5, 'boat');
    case 'table-training': {
      const d = h * 0.42, r = Math.min(w * 0.1, (h - d) * 0.3);
      return [rect(0, 0, w, d, 'tint'), ...seats([[w * 0.28, d + (h - d) * 0.5], [w * 0.72, d + (h - d) * 0.5]], r)];
    }
    case 'credenza': return [rect(0, 0, w, h, 'tint'), line([[w * 0.03, h * 0.82], [w * 0.97, h * 0.82]]), line([[w / 2, h * 0.82], [w / 2, h]])];
    case 'file-cabinet':
    case 'file-lateral':
      return [rect(0, 0, w, h), rect(0, h * 0.82, w, h * 0.18, 'tint'), line([[w * 0.35, h * 0.91], [w * 0.65, h * 0.91]], 1.6)];
    case 'bookshelf': {
      const out: FixturePart[] = [rect(0, 0, w, h), rect(w * 0.04, h * 0.15, w * 0.92, h * 0.7, 'tint')];
      for (let i = 1; i < 8; i++) out.push(line([[w * 0.04 + (w * 0.92 * i) / 8, h * 0.15], [w * 0.04 + (w * 0.92 * i) / 8, h * 0.85]]));
      return out;
    }
    case 'storage': return [rect(0, 0, w, h), line([[0, 0], [w, h]]), line([[w, 0], [0, h]])];
    case 'sofa': return sofa(w, h, 3);
    case 'sofa-2': return sofa(w, h, 2);
    case 'lounge-chair': return sofa(w, h, 1);

    // Office equipment and accessories.
    case 'copier':
      return [rect(0, 0, w * 0.8, h), rect(w * 0.07, h * 0.12, w * 0.66, h * 0.6, 'tint'), rect(w * 0.8, h * 0.25, w * 0.2, h * 0.5)];
    case 'projector': return [rect(0, h * 0.2, w, h * 0.8), ellipse(w * 0.7, h * 0.2, w * 0.16, h * 0.16, 'tint', 14)];
    case 'screen': return [rect(0, h * 0.3, w, h * 0.4, 'tint'), rect(0, 0, w * 0.04, h), rect(w * 0.96, 0, w * 0.04, h)];
    case 'whiteboard': return [rect(0, 0, w, h * 0.6), line([[w * 0.1, h * 0.9], [w * 0.9, h * 0.9]], 1.6)];
    case 'plant': {
      const cx = w / 2, cy = h / 2, out: FixturePart[] = [ellipse(cx, cy, w * 0.22, h * 0.22, 'tint', 16)];
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + 0.2, c = Math.cos(a), s = Math.sin(a);
        const px = -s * 0.09, py = c * 0.09;
        out.push({ pts: [[cx + w * 0.1 * c, cy + h * 0.1 * s], [cx + w * (0.28 * c + px), cy + h * (0.28 * s + py)], [cx + w * 0.48 * c, cy + h * 0.48 * s], [cx + w * (0.28 * c - px), cy + h * (0.28 * s - py)]], closed: true, fill: 'none' });
      }
      return out;
    }
    case 'coat-rack': {
      const cx = w / 2, cy = h / 2, out: FixturePart[] = [ellipse(cx, cy, w * 0.14, h * 0.14, 'tint', 12)];
      for (let i = 0; i < 4; i++) {
        const a = Math.PI / 4 + (i * Math.PI) / 2;
        out.push(line([[cx + w * 0.14 * Math.cos(a), cy + h * 0.14 * Math.sin(a)], [cx + w * 0.46 * Math.cos(a), cy + h * 0.46 * Math.sin(a)]], 1.4));
      }
      return out;
    }
    case 'waste-bin': return [ellipse(w / 2, h / 2, w * 0.45, h * 0.45), ellipse(w / 2, h / 2, w * 0.34, h * 0.34, 'none', 16)];
    case 'outlet': return [ellipse(w / 2, h / 2, w * 0.3, h * 0.3), line([[w * 0.05, h * 0.4], [w * 0.95, h * 0.4]]), line([[w * 0.05, h * 0.6], [w * 0.95, h * 0.6]])];
    case 'data-jack': return [{ pts: [[w / 2, h * 0.1], [w * 0.92, h * 0.88], [w * 0.08, h * 0.88]], closed: true, fill: 'shape' }];

    // Restrooms and the break room.
    case 'toilet': return [rect(w * 0.08, 0, w * 0.84, h * 0.26, 'tint'), ellipse(w / 2, h * 0.6, w * 0.4, h * 0.35), ellipse(w / 2, h * 0.63, w * 0.24, h * 0.22, 'none', 16)];
    case 'urinal':
      return [rect(0, 0, w, h * 0.2, 'tint'), { pts: arcPts(w / 2, h * 0.2, w * 0.4, h * 0.72, 0, Math.PI, 12), closed: true, fill: 'shape' }];
    case 'toilet-stall': {
      const hinge: [number, number] = [w * 0.1, h], leaf = Math.min(w * 0.8, h * 0.45);
      return [
        line([[0, h], [0, 0], [w, 0], [w, h]], 2.4),
        rect(w * 0.35, 0, w * 0.3, h * 0.07, 'tint'), ellipse(w / 2, h * 0.2, w * 0.15, h * 0.12),
        line([hinge, [hinge[0], h - leaf]], 2), line(arcPts(hinge[0], h, leaf, leaf, -Math.PI / 2, 0, 10)),
      ];
    }
    case 'sink-counter': {
      const out: FixturePart[] = [rect(0, 0, w, h, 'tint')];
      for (const x of [w / 4, (w * 3) / 4]) out.push(ellipse(x, h * 0.55, w * 0.13, h * 0.3, 'shape', 16), line([[x, h * 0.06], [x, h * 0.22]], 1.4));
      return out;
    }
    case 'kitchen-sink':
      return [rect(0, 0, w, h, 'tint'), rect(w * 0.07, h * 0.22, w * 0.4, h * 0.64), rect(w * 0.53, h * 0.22, w * 0.4, h * 0.64), line([[w / 2, h * 0.04], [w / 2, h * 0.18]], 1.4)];
    case 'fridge': return [rect(0, 0, w, h), rect(0, h * 0.84, w, h * 0.16, 'tint'), line([[w * 0.62, h * 0.84], [w * 0.62, h]])];
    case 'microwave': return [rect(0, 0, w, h), rect(w * 0.07, h * 0.15, w * 0.6, h * 0.7, 'tint'), line([[w * 0.78, h * 0.2], [w * 0.78, h * 0.8]])];
    case 'water-cooler': return [rect(0, 0, w, h), ellipse(w / 2, h / 2, w * 0.34, h * 0.34, 'tint', 16)];
    case 'coffee': return [rect(0, 0, w, h * 0.62), ellipse(w / 2, h * 0.8, w * 0.18, h * 0.16, 'shape', 12)];
    case 'vending':
      return [rect(0, 0, w, h), rect(w * 0.07, h * 0.08, w * 0.6, h * 0.72, 'tint'), rect(w * 0.74, h * 0.08, w * 0.18, h * 0.4, 'none'), line([[0, h * 0.9], [w, h * 0.9]])];
  }
}

/** A point of a box turned `deg` degrees clockwise (the screen's way) about the box's centre. */
export function turnPoint(p: [number, number], w: number, h: number, deg: number): [number, number] {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const x = p[0] - w / 2, y = p[1] - h / 2;
  return [w / 2 + x * c - y * s, h / 2 + x * s + y * c];
}
