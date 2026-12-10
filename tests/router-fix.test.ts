/**
 * Cable routing got faster (obstacles are drawn onto the grid once instead of tested at every grid point and step):
 * the routes must be exactly the ones the old router found. tests/router-ref.ts is the router as it was (1.25.0).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { routeOrthogonal, type Obstacle, type Side } from '../src/lib/router';
import { routeOrthogonal as routeBefore } from './router-ref';
import { BUILT_IN_TEMPLATES } from '../src/lib/templates';
import { STENCIL_MAP } from '../src/lib/stencils';
import type { DeviceData } from '../src/lib/types';
import { ObstacleIndex, type ObstacleBox } from '../src/lib/obstacleIndex';

const SIDES: Side[] = ['top', 'right', 'bottom', 'left'];

/** A small deterministic random generator, so a failure can be reproduced. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

type B = { id: string; x: number; y: number; w: number; h: number };
const portOn = (b: B, side: Side, t: number) => {
  if (side === 'top') return { x: b.x + b.w * t, y: b.y, side };
  if (side === 'bottom') return { x: b.x + b.w * t, y: b.y + b.h, side };
  if (side === 'left') return { x: b.x, y: b.y + b.h * t, side };
  return { x: b.x + b.w, y: b.y + b.h * t, side };
};

/** Obstacles as the canvas makes them: items, plus device labels (with the smaller label gap) under devices. */
function obstaclesOf(boxes: B[]): Obstacle[] {
  const out: Obstacle[] = [];
  for (const b of boxes) {
    out.push({ id: b.id, left: b.x, top: b.y, right: b.x + b.w, bottom: b.y + b.h });
    out.push({ id: `${b.id}#label`, left: b.x, top: b.y + b.h + 4, right: b.x + Math.max(40, b.w * 0.8), bottom: b.y + b.h + 18, clearance: 6 });
  }
  return out;
}

function compare(boxes: B[], pairs: [B, B][], rand: () => number) {
  const obstacles = obstaclesOf(boxes);
  let routed = 0;
  for (const [a, b] of pairs) {
    const sa = SIDES[Math.floor(rand() * 4)], sb = SIDES[Math.floor(rand() * 4)];
    const pa = portOn(a, sa, 0.1 + rand() * 0.8), pb = portOn(b, sb, 0.1 + rand() * 0.8);
    const before = routeBefore(pa, pb, obstacles, a.id, b.id);
    const after = routeOrthogonal(pa, pb, obstacles, a.id, b.id);
    assert.deepEqual(after, before, `route ${a.id} → ${b.id} (${sa} → ${sb})`);
    if (after) routed++;
  }
  return routed;
}

test('routes on every built-in template page are the same as before', () => {
  const rand = rng(7);
  let routed = 0;
  for (const t of BUILT_IN_TEMPLATES) {
    for (const pg of t.project.pages) {
      const boxes: B[] = [];
      for (const n of pg.nodes) {
        if (n.type !== 'device' && n.type !== 'note' && n.type !== 'shape') continue;
        const st = n.type === 'device' ? STENCIL_MAP[(n.data as DeviceData).stencilId] : undefined;
        const w = Number(n.width ?? (n.style as { width?: number } | undefined)?.width ?? st?.width ?? 120);
        const h = Number(n.height ?? (n.style as { height?: number } | undefined)?.height ?? st?.height ?? 60);
        boxes.push({ id: n.id, x: n.position.x, y: n.position.y, w, h });
      }
      const byId = new Map(boxes.map((b) => [b.id, b]));
      const pairs = pg.edges.flatMap((e) => (byId.has(e.source) && byId.has(e.target) ? [[byId.get(e.source)!, byId.get(e.target)!] as [B, B]] : []));
      routed += compare(boxes, pairs, rand);
    }
  }
  assert.ok(routed > 50, `routed ${routed} cables`);
});

test('routes on random crowded pages are the same as before', () => {
  const rand = rng(42);
  let routed = 0;
  for (let scene = 0; scene < 25; scene++) {
    const boxes: B[] = [];
    const n = 5 + Math.floor(rand() * 40);
    for (let k = 0; k < n; k++) {
      // Snap some positions to a grid so edges line up exactly (the cases where strict "inside" tests matter).
      const snap = rand() < 0.5 ? 20 : 0.5;
      const q = (v: number) => Math.round(v / snap) * snap;
      boxes.push({ id: `d${k}`, x: q(rand() * 1400), y: q(rand() * 900), w: q(40 + rand() * 160), h: q(20 + rand() * 80) });
    }
    const pairs: [B, B][] = [];
    for (let k = 0; k < 25; k++) {
      const a = boxes[Math.floor(rand() * n)], b = boxes[Math.floor(rand() * n)];
      if (a !== b) pairs.push([a, b]);
    }
    routed += compare(boxes, pairs, rand);
  }
  assert.ok(routed > 150, `routed ${routed} cables`);
});

test('the obstacle index finds exactly the boxes a walk over every box finds, in the same order', () => {
  const rand = rng(99);
  const boxes: ObstacleBox[] = [];
  for (let k = 0; k < 3000; k++) {
    const x = (rand() - 0.3) * 20000, y = (rand() - 0.3) * 12000, w = k % 500 === 0 ? 30000 : 10 + rand() * 300, h = 10 + rand() * 120;
    boxes.push({ id: `b${k}`, x, y, w, h, text: `b${k},${Math.round(x)},${Math.round(y)},${Math.round(w)},${Math.round(h)};` });
  }
  boxes.push({ id: 'odd', x: NaN, y: 0, w: 10, h: 10, text: 'odd;' });
  const index = new ObstacleIndex(boxes);
  for (let q = 0; q < 400; q++) {
    const l = (rand() - 0.3) * 20000, t = (rand() - 0.3) * 12000;
    const win = { left: l, top: t, right: l + rand() * (q % 10 === 0 ? 30000 : 1500), bottom: t + rand() * 1500 };
    let walk = '';
    for (const b of boxes) if (!(b.x > win.right || b.x + b.w < win.left || b.y > win.bottom || b.y + b.h < win.top)) walk += b.text;
    assert.equal(index.keyFor(win), walk);
  }
  assert.ok(new ObstacleIndex(boxes.map((b) => ({ ...b }))).sameAs(index));
  assert.ok(!new ObstacleIndex(boxes.slice(1)).sameAs(index));
});
