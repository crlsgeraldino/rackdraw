import type { AppNode } from './types';

export type AlignMode = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';
export type DistributeAxis = 'h' | 'v';

/** Size of a node on the canvas (measured by React Flow, else its set size). */
export function nodeSize(n: AppNode) {
  return { width: n.measured?.width ?? n.width ?? 0, height: n.measured?.height ?? n.height ?? 0 };
}

export const isLocked = (n: AppNode) => n.type !== 'backdrop' && !!n.data.locked;

/** Items the Arrange commands may move: selected, not the page backdrop, not locked. */
export const movable = (nodes: AppNode[]) => nodes.filter((n) => n.selected && n.type !== 'backdrop' && !isLocked(n));

type Unit = { members: AppNode[]; x: number; y: number; width: number; height: number };

/**
 * The boxes Align and Distribute move: a group (items sharing `data.group`) is one box, like Visio, so its own
 * layout is kept; everything else is a box of its own. With a single group selected and nothing else, its members
 * are the boxes (the only useful thing aligning "one item" can mean).
 */
function units(nodes: AppNode[]): Unit[] {
  const byGroup = new Map<string, AppNode[]>();
  const loose: AppNode[][] = [];
  for (const n of nodes) {
    const g = n.type !== 'backdrop' && typeof n.data.group === 'string' ? n.data.group : undefined;
    if (g) byGroup.set(g, [...(byGroup.get(g) ?? []), n]);
    else loose.push([n]);
  }
  let sets = [...byGroup.values(), ...loose];
  if (sets.length < 2) sets = nodes.map((n) => [n]);
  return sets.map((members) => {
    const x = Math.min(...members.map((m) => m.position.x));
    const y = Math.min(...members.map((m) => m.position.y));
    const width = Math.max(...members.map((m) => m.position.x + nodeSize(m).width)) - x;
    const height = Math.max(...members.map((m) => m.position.y + nodeSize(m).height)) - y;
    return { members, x, y, width, height };
  });
}

/** Moves every member of a unit by the unit's shift. */
function shift(out: Map<string, { x: number; y: number }>, u: Unit, x: number, y: number) {
  const dx = Math.round(x) - u.x, dy = Math.round(y) - u.y;
  for (const m of u.members) out.set(m.id, { x: Math.round(m.position.x + dx), y: Math.round(m.position.y + dy) });
}

/**
 * Returns new positions (by node id) lining the nodes up on the selection's edge or centre line,
 * like Visio's Align commands. Needs at least two nodes. A group moves as one box.
 */
export function alignPositions(nodes: AppNode[], mode: AlignMode): Map<string, { x: number; y: number }> {
  const out = new Map<string, { x: number; y: number }>();
  if (nodes.length < 2) return out;
  const boxes = units(nodes);
  const left = Math.min(...boxes.map((b) => b.x));
  const right = Math.max(...boxes.map((b) => b.x + b.width));
  const top = Math.min(...boxes.map((b) => b.y));
  const bottom = Math.max(...boxes.map((b) => b.y + b.height));
  for (const b of boxes) {
    let { x, y } = b;
    if (mode === 'left') x = left;
    else if (mode === 'right') x = right - b.width;
    else if (mode === 'center') x = (left + right) / 2 - b.width / 2;
    else if (mode === 'top') y = top;
    else if (mode === 'bottom') y = bottom - b.height;
    else y = (top + bottom) / 2 - b.height / 2;
    shift(out, b, x, y);
  }
  return out;
}

/**
 * Spaces nodes so the gaps between them are equal, keeping the first and last in place
 * (Visio's Distribute Horizontally/Vertically). Needs at least three boxes; a group is one box.
 */
export function distributePositions(nodes: AppNode[], axis: DistributeAxis): Map<string, { x: number; y: number }> {
  const out = new Map<string, { x: number; y: number }>();
  if (nodes.length < 3) return out;
  const key = axis === 'h' ? 'x' : 'y';
  const dim = axis === 'h' ? 'width' : 'height';
  const boxes = units(nodes).map((u) => ({ u, size: u[dim], at: u[key] })).sort((a, b) => a.at - b.at);
  if (boxes.length < 3) return out;
  const start = boxes[0].at;
  const end = Math.max(...boxes.map((b) => b.at + b.size));
  const gap = (end - start - boxes.reduce((s, b) => s + b.size, 0)) / (boxes.length - 1);
  let at = start;
  for (const b of boxes) {
    shift(out, b.u, key === 'x' ? at : b.u.x, key === 'y' ? at : b.u.y);
    at += b.size + gap;
  }
  return out;
}

const BACKDROP_Z = -10;

/** zIndex that puts the selection above (front) or below (back) everything else, staying above a page backdrop. */
export function orderZ(nodes: AppNode[], to: 'front' | 'back') {
  const others = nodes.filter((n) => !n.selected && n.type !== 'backdrop').map((n) => n.zIndex ?? 0);
  if (to === 'front') return Math.max(0, ...others) + 1;
  return Math.max(BACKDROP_Z + 1, Math.min(0, ...others) - 1);
}

type Rect = { x: number; y: number; w: number; h: number };

/**
 * Auto-arrange's last step: moves rows down (a row = items at the same y; everything below moves with it, so nothing
 * comes to overlap) so that no item straddles a page break (sheets `sheetH` tall from y = 0, `margin` kept clear at
 * each break) and none lands on an obstacle (something that stays put, like a locked device).
 */
export function settleRows(pos: Map<string, { x: number; y: number }>, size: (id: string) => { w: number; h: number }, o: { sheetH: number; margin?: number; obstacles?: Rect[] }) {
  const margin = o.margin ?? 48;
  const out = new Map(pos);
  const ys = [...new Set([...pos.values()].map((p) => p.y))].sort((a, b) => a - b);
  let shift = 0;
  const hits = (a: Rect, b: Rect) => a.x < b.x + b.w + 16 && b.x - 16 < a.x + a.w && a.y < b.y + b.h + 16 && b.y - 16 < a.y + a.h;
  for (const y0 of ys) {
    const row = [...pos.entries()].filter(([, p]) => p.y === y0).map(([id, p]) => ({ id, x: p.x, ...size(id) }));
    for (let guard = 0; guard < 100; guard++) {
      const y = y0 + shift;
      const h = Math.max(...row.map((r) => r.h));
      let need = 0;
      // A row that fits on a sheet starts on the next one rather than straddle a break.
      const sheetEnd = (Math.floor(y / o.sheetH) + 1) * o.sheetH - margin / 2;
      if (y + h > sheetEnd && h <= o.sheetH - margin) need = sheetEnd + margin - y;
      for (const ob of o.obstacles ?? []) if (row.some((r) => hits({ x: r.x, y, w: r.w, h: r.h }, ob))) need = Math.max(need, ob.y + ob.h + 16 - y);
      if (need <= 0) break;
      shift += need;
    }
    for (const r of row) out.set(r.id, { x: r.x, y: Math.round(y0 + shift) });
  }
  return out;
}
