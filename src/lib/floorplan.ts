/** Floor-plan helpers (Visio's Office Layout): doors and windows snapping into walls, rooms turned into walls. */
import { fixtureDef } from './fixtures';
import type { AppNode, MeasureNode, ShapeData } from './types';

type Box = { x: number; y: number; w: number; h: number };

/**
 * What snaps into a wall: a door (its opening on the wall line), a window (along it, as thick as it is), or a wall
 * fixture (a sliding, pocket, bi-fold, overhead or revolving door, an opening): along it, centred on it, as deep as it
 * is drawn, its room side (the top at 0°) on the side it was dropped on.
 */
export type WallItemKind = 'door' | 'window' | 'inwall';

/** How close (px) a door or window's edge must be dropped to a wall to snap into it. */
export const WALL_SNAP = 30;

/**
 * Where a door or window dropped at `box` goes when it lands near a straight (horizontal or vertical) wall: its
 * new box and rotation, or null when no wall is near. Windows lie along the wall, as thick as it is; doors sit with
 * their opening on the wall line, swinging into the side they were dropped on.
 */
export function snapIntoWall(kind: WallItemKind, box: Box, walls: MeasureNode[], double = false, rot = 0): { box: Box; rotation: number; thickness: number } | null {
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
  let best: { wall: MeasureNode; d: number; dc: number; horiz: boolean } | null = null;
  for (const w of walls) {
    const { dx, dy } = w.data;
    const horiz = Math.abs(dy) < 1e-6 && Math.abs(dx) > 1, vert = Math.abs(dx) < 1e-6 && Math.abs(dy) > 1;
    if (!horiz && !vert) continue; // only straight walls
    const x0 = Math.min(w.position.x, w.position.x + dx), x1 = Math.max(w.position.x, w.position.x + dx);
    const y0 = Math.min(w.position.y, w.position.y + dy), y1 = Math.max(w.position.y, w.position.y + dy);
    // Gap between the item and the wall line (0 when the item lies across it), counted only along the wall's length.
    const gap = (lo: number, hi: number, at: number) => (at >= lo && at <= hi ? 0 : Math.min(Math.abs(lo - at), Math.abs(hi - at)));
    const d = horiz ? (cx >= x0 && cx <= x1 ? gap(box.y, box.y + box.h, y0) : Infinity) : (cy >= y0 && cy <= y1 ? gap(box.x, box.x + box.w, x0) : Infinity);
    const dc = horiz ? Math.abs(cy - y0) : Math.abs(cx - x0);
    if (d <= WALL_SNAP && (!best || d < best.d || (d === best.d && dc < best.dc))) best = { wall: w, d, dc, horiz };
  }
  if (!best) return angledSnap(kind, box, walls, double, rot);
  const w = best.wall;
  const t = w.data.thickness ?? 8;
  const len = Math.max(box.w, box.h);
  const x0 = Math.min(w.position.x, w.position.x + w.data.dx), x1 = Math.max(w.position.x, w.position.x + w.data.dx);
  const y0 = Math.min(w.position.y, w.position.y + w.data.dy), y1 = Math.max(w.position.y, w.position.y + w.data.dy);
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  if (kind === 'inwall') {
    // Its box stays unturned (width along the wall, height its depth), turned 0/180 on a level wall, 90/270 on an
    // upright one; already on the line, it keeps the side it faces.
    const along = box.w, depth = box.h;
    const r = ((rot % 360) + 360) % 360;
    if (best.horiz) {
      const x = Math.round(clamp(cx - along / 2, x0, Math.max(x0, x1 - along)));
      const on = Math.abs(cy - y0) <= 1;
      const turn = on ? (r === 180 ? 180 : 0) : cy <= y0 ? 0 : 180;
      return { box: { x, y: Math.round(y0 - depth / 2), w: along, h: depth }, rotation: turn, thickness: t };
    }
    const yc = clamp(cy - along / 2, y0, Math.max(y0, y1 - along)) + along / 2;
    const on = Math.abs(cx - x0) <= 1;
    const turn = on ? (r === 270 ? 270 : 90) : cx >= x0 ? 90 : 270;
    return { box: { x: Math.round(x0 - along / 2), y: Math.round(yc - depth / 2), w: along, h: depth }, rotation: turn, thickness: t };
  }
  if (kind === 'window') {
    if (best.horiz) {
      const x = clamp(cx - len / 2, x0, Math.max(x0, x1 - len));
      return { box: { x: Math.round(x), y: Math.round(y0 - t / 2), w: len, h: t }, rotation: 0, thickness: t };
    }
    const y = clamp(cy - len / 2, y0, Math.max(y0, y1 - len));
    return { box: { x: Math.round(x0 - t / 2), y: Math.round(y), w: t, h: len }, rotation: 0, thickness: t };
  }
  // Door: a box with the opening along its bottom edge at rotation 0 (left edge at 90, top at 180, right at 270);
  // square, or twice as wide as deep for a double door. Its box is the unturned one, about the same centre.
  const along = Math.max(box.w, box.h), depth = double ? along / 2 : along;
  if (best.horiz) {
    const x = Math.round(clamp(cx - along / 2, x0, Math.max(x0, x1 - along)));
    return cy <= y0 ? { box: { x, y: Math.round(y0 - depth), w: along, h: depth }, rotation: 0, thickness: t } : { box: { x, y: Math.round(y0), w: along, h: depth }, rotation: 180, thickness: t };
  }
  const yc = clamp(cy - along / 2, y0, Math.max(y0, y1 - along)) + along / 2;
  const xc = cx >= x0 ? x0 + depth / 2 : x0 - depth / 2;
  return { box: { x: Math.round(xc - along / 2), y: Math.round(yc - depth / 2), w: along, h: depth }, rotation: cx >= x0 ? 90 : 270, thickness: t };
}

/**
 * snapIntoWall for walls at an angle: the item turned to the wall's angle and set on its line (a window along it, a
 * door with its opening on it, swinging into the side it was dropped on). Straight walls are handled above.
 */
function angledSnap(kind: WallItemKind, box: Box, walls: MeasureNode[], double = false, rot0 = 0): { box: Box; rotation: number; thickness: number } | null {
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
  let best: { wall: MeasureNode; d: number; t: number; len: number; ux: number; uy: number } | null = null;
  for (const w of walls) {
    const { dx, dy } = w.data;
    const len = Math.hypot(dx, dy);
    if (len < 2 || Math.abs(dx) < 1e-6 || Math.abs(dy) < 1e-6) continue; // straight ones are done above
    const ux = dx / len, uy = dy / len;
    const t = (cx - w.position.x) * ux + (cy - w.position.y) * uy;
    if (t < 0 || t > len) continue;
    // Distance from the item's centre to the wall line, less half the item (as for straight walls: its edge).
    const d = Math.max(0, Math.abs((cx - w.position.x) * -uy + (cy - w.position.y) * ux) - Math.min(box.w, box.h) / 2);
    if (d <= WALL_SNAP && (!best || d < best.d)) best = { wall: w, d, t, len, ux, uy };
  }
  if (!best) return null;
  const { wall, ux, uy, len } = best;
  const th = wall.data.thickness ?? 8;
  const deg = ((Math.atan2(uy, ux) * 180) / Math.PI + 360) % 360;
  const size = kind === 'inwall' ? box.w : Math.max(box.w, box.h);
  // Along the wall, kept inside its ends.
  const t = Math.max(Math.min(size / 2, len / 2), Math.min(len - Math.min(size / 2, len / 2), best.t));
  const px = wall.position.x + ux * t, py = wall.position.y + uy * t;
  if (kind === 'window') {
    return { box: { x: Math.round(px - size / 2), y: Math.round(py - th / 2), w: size, h: th }, rotation: Math.round(deg), thickness: th };
  }
  // Door: at rotation r its opening (the box's bottom edge) runs along the wall and the box sits on the side its
  // local "up" points to: up = (sin r, -cos r). It goes on the side the item was dropped on.
  const nx = -uy, ny = ux; // the wall's normal at rotation deg: local "down"
  const side = (cx - px) * nx + (cy - py) * ny;
  if (kind === 'inwall') {
    // Centred on the line; already on it, it keeps the side it faces.
    const r0 = ((rot0 % 360) + 360) % 360, flipped = Math.abs(((r0 - deg - 180) % 360 + 540) % 360 - 180) < 1;
    const turn = Math.abs(side) <= 1 ? (flipped ? (deg + 180) % 360 : deg) : side > 0 ? (deg + 180) % 360 : deg;
    return { box: { x: Math.round(px - size / 2), y: Math.round(py - box.h / 2), w: size, h: box.h }, rotation: Math.round(turn), thickness: th };
  }
  const rot = side > 0 ? (deg + 180) % 360 : deg;
  const k = side > 0 ? 1 : -1;
  const depth = double ? size / 2 : size;
  const ccx = px + nx * k * (depth / 2), ccy = py + ny * k * (depth / 2);
  return { box: { x: Math.round(ccx - size / 2), y: Math.round(ccy - depth / 2), w: size, h: depth }, rotation: Math.round(rot), thickness: th };
}

/** The four walls round a box (centre lines on its outline). */
export function wallsAround(b: Box): { x: number; y: number; dx: number; dy: number }[] {
  return [
    { x: b.x, y: b.y, dx: b.w, dy: 0 },
    { x: b.x + b.w, y: b.y, dx: 0, dy: b.h },
    { x: b.x + b.w, y: b.y + b.h, dx: -b.w, dy: 0 },
    { x: b.x, y: b.y + b.h, dx: 0, dy: -b.h },
  ];
}

export const isWall = (n: AppNode): n is MeasureNode => n.type === 'measure' && n.data.variant === 'wall';

/**
 * The doors and windows set into this wall (ids): those that snapping to the wall would leave where they are. They
 * move with the wall, as Visio glues them to it.
 */
export function itemsInWall(wall: MeasureNode, nodes: AppNode[]): string[] {
  const out: string[] = [];
  for (const n of nodes) {
    const kind = n.type === 'shape' ? wallItemKind(n.data) : null;
    if (n.type !== 'shape' || !kind || n.data.locked) continue;
    const st = (n.style ?? {}) as { width?: unknown; height?: unknown };
    const w = n.width ?? n.measured?.width ?? (typeof st.width === 'number' ? st.width : 0);
    const h = n.height ?? n.measured?.height ?? (typeof st.height === 'number' ? st.height : 0);
    if (!w || !h) continue;
    const hit = snapIntoWall(kind, { x: n.position.x, y: n.position.y, w, h }, [wall], !!n.data.double, n.data.rotation ?? 0);
    const near = (a: number, b: number) => Math.abs(a - b) <= 1;
    const per = kind === 'window' ? 180 : 360;
    const dr = (((hit?.rotation ?? 0) - (n.data.rotation ?? 0)) % per + per) % per;
    if (hit && near(hit.box.x, n.position.x) && near(hit.box.y, n.position.y) && near(hit.box.w, w) && near(hit.box.h, h) && (near(dr, 0) || near(dr, per))) out.push(n.id);
  }
  return out;
}

/** How a shape snaps into a wall, or null when it doesn't (doors, windows and the wall fixtures do). */
export function wallItemKind(d: ShapeData): WallItemKind | null {
  if (d.kind === 'door' || d.kind === 'window') return d.kind;
  return d.kind === 'fixture' && fixtureDef(d.fixture)?.wall ? 'inwall' : null;
}
