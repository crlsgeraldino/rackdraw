/*
 * 1.28.0: Visio's office floor-plan shapes (more doors set into walls, columns, building core, cubicle parts, tables
 * and storage, office equipment, restrooms and the break room).
 * 1.27.0 floor plans: stairs, an elevator, cubicles and furniture drawn true to the page's scale; doors, windows and
 * fixtures turning to any angle (smoothly by hand, Shift for 15° steps); double doors; several items turning together; doors and windows
 * snapping into walls drawn at an angle; turned items still counted by the Wi-Fi estimate.
 */
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { FIXTURE_GROUPS, FIXTURES, fixtureDef, fixtureParts, fixtureSize, PX_PER_FT, turnPoint, wallGapBox } from '../src/lib/fixtures';
import { itemsInWall, snapIntoWall } from '../src/lib/floorplan';
import { activePage } from '../src/lib/project';
import { snapAngle, turnedBox, unturnBox } from '../src/lib/rotation';
import type { AppNode, MeasureNode, Project, ShapeNode } from '../src/lib/types';
import { wifiModel } from '../src/lib/wifi';
import { useDiagram } from '../src/store/useDiagramStore';

const close = (a: number, b: number, eps = 0.01) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);
const S = () => useDiagram.getState();
const page = () => activePage(S().projects[S().currentId]);
function load(nodes: AppNode[], scale?: { perPx: number; unit: 'ft' | 'm' }) {
  const p = { id: 'p1', name: 'Test', activePageId: 'pg', createdAt: 0, updatedAt: 0, layers: [], racks: [], pages: [{ id: 'pg', name: 'Floor', kind: 'floorplan', nodes, edges: [], scale }] } as unknown as Project;
  useDiagram.setState({ projects: { p1: p }, currentId: 'p1', past: [], future: [] });
}
const wall = (id: string, x: number, y: number, dx: number, dy: number): MeasureNode =>
  ({ id, type: 'measure', position: { x, y }, data: { dx, dy, variant: 'wall', thickness: 8 } }) as unknown as MeasureNode;
const shape = (id: string, kind: string, x: number, y: number, w: number, h: number, extra: Record<string, unknown> = {}): AppNode =>
  ({ id, type: 'shape', position: { x, y }, width: w, height: h, data: { kind, text: '', fill: '#fff', stroke: '#374151', textColor: '#111', fontSize: 12, rotation: 0, ...extra } }) as unknown as AppNode;

describe('fixtures', () => {
  it('every one draws inside its box, at several sizes', () => {
    for (const f of FIXTURES) for (const [w, h] of [[64, 160], [200, 90], [30, 30]]) {
      const parts = fixtureParts(f.kind, w, h);
      assert.ok(parts.length > 0, f.kind);
      for (const p of parts) {
        assert.ok(p.pts.length >= 2, f.kind);
        for (const [x, y] of p.pts) {
          assert.ok(Number.isFinite(x) && Number.isFinite(y), f.kind);
          assert.ok(x >= -0.5 && x <= w + 0.5 && y >= -0.5 && y <= h + 0.5, `${f.kind} ${w}x${h}: ${x},${y}`);
        }
      }
    }
  });
  it('stairs have an up arrow and treads; pods have one chair per seat', () => {
    const stairs = fixtureParts('stairs', 64, 160);
    assert.ok(stairs.filter((p) => !p.closed).length >= 5, 'treads and arrow');
    const chairs = (k: 'cubicle' | 'cubicle-2' | 'cubicle-4' | 'cubicle-6') => fixtureParts(k, 200, 200).filter((p) => p.closed && p.fill === 'shape').length;
    assert.deepEqual([chairs('cubicle'), chairs('cubicle-2'), chairs('cubicle-4'), chairs('cubicle-6')], [1, 2, 4, 6]);
    assert.equal(fixtureParts('conference', 192, 112).filter((p) => p.fill === 'shape').length, 10, 'ten seats');
  });
  it('are placed true to the page scale, else at 16 px per foot', () => {
    assert.deepEqual(fixtureSize('cubicle'), { width: 6 * PX_PER_FT, height: 6 * PX_PER_FT });
    // 1/4" = 1': 96 px per inch of paper = 4 ft, so 24 px per foot.
    const s = fixtureSize('stairs', { perPx: 4 / 96, unit: 'ft' });
    close(s.width, 4 * 24, 0.1);
    close(s.height, 10 * 24, 0.1);
    // A metric page: 1:50 → 4 ft = 1.2192 m.
    const m = fixtureSize('stairs', { perPx: (0.0254 / 96) * 50, unit: 'm' });
    close(m.width, (1.2192 / 0.0254) * 96 / 50, 0.2);
  });
  it('Add puts one on the page, selected, sized to its scale and undoable', () => {
    load([shape('x', 'rect', 0, 0, 10, 10)], { perPx: 4 / 96, unit: 'ft' });
    S().addFixture('cubicle-4', { x: 500, y: 500 });
    const made = page().nodes.at(-1) as ShapeNode;
    assert.equal(made.data.kind, 'fixture');
    assert.equal(made.data.fixture, 'cubicle-4');
    assert.ok(made.selected);
    close(made.width!, 12 * 24, 0.2);
    close(made.position.x + made.width! / 2, 500, 1);
    S().undo();
    assert.equal(page().nodes.length, 1);
  });
});

describe('turning', () => {
  it('the handle turns smoothly all the way round; Shift snaps to 15° steps', () => {
    assert.equal(snapAngle(37.4, false), 37);
    assert.equal(snapAngle(193, false), 193);
    assert.equal(snapAngle(-10, false), 350);
    assert.equal(snapAngle(359.6, false), 0);
    assert.equal(snapAngle(37, true), 30);
    assert.equal(snapAngle(38, true), 45);
    assert.equal(snapAngle(-10, true), 345);
    assert.equal(snapAngle(359, true), 0);
  });
  it('a turned box comes back from the box round it', () => {
    for (const deg of [0, 30, 45, 90, 135, 200, 315]) {
      const t = turnedBox(120, 14, deg);
      const back = unturnBox({ x: 60 - t.w / 2, y: 7 - t.h / 2, w: t.w, h: t.h }, deg, 14 / 120);
      close(back.w, 120, 0.05);
      close(back.h, 14, 0.05);
      close(back.x, 0, 0.05);
      close(back.y, 0, 0.05);
    }
  });
  it('turnPoint turns clockwise about the centre', () => {
    const [x, y] = turnPoint([10, 5], 10, 10, 90);
    close(x, 5);
    close(y, 10);
  });
  it('Rotate Right turns windows and fixtures, not callouts', () => {
    load([shape('w', 'window', 0, 0, 120, 14, { selected: true }), shape('f', 'fixture', 0, 0, 64, 160, { fixture: 'stairs' }), shape('c', 'callout', 0, 0, 50, 20)]);
    useDiagram.setState((st) => ({ projects: { p1: { ...st.projects.p1, pages: st.projects.p1.pages.map((p) => ({ ...p, nodes: p.nodes.map((n) => ({ ...n, selected: true })) })) } } }));
    S().rotateSelection(90);
    const rot = (id: string) => (page().nodes.find((n) => n.id === id)!.data as { rotation?: number }).rotation;
    assert.deepEqual([rot('w'), rot('f'), rot('c')], [90, 90, 0]);
  });
  it('several items turn together about the middle of the selection', () => {
    load([shape('a', 'fixture', 0, 0, 20, 20, { fixture: 'chair' }), shape('b', 'fixture', 100, 0, 20, 20, { fixture: 'chair' })]);
    useDiagram.setState((st) => ({ projects: { p1: { ...st.projects.p1, pages: st.projects.p1.pages.map((p) => ({ ...p, nodes: p.nodes.map((n) => ({ ...n, selected: true })) })) } } }));
    S().rotateSelection(90);
    const at = (id: string) => page().nodes.find((n) => n.id === id)!.position;
    // Centres were (10,10) and (110,10) about (60,10): now (60,-40) and (60,60).
    assert.deepEqual(at('a'), { x: 50, y: -50 });
    assert.deepEqual(at('b'), { x: 50, y: 50 });
    S().rotateSelection(-90);
    assert.deepEqual([at('a'), at('b')], [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
  });
  it('with a wall in the selection, each item turns in place (doors stay in their walls)', () => {
    load([shape('a', 'fixture', 0, 0, 20, 20, { fixture: 'chair' }), shape('b', 'door', 100, 0, 40, 40), wall('w', 0, 40, 200, 0) as unknown as AppNode]);
    useDiagram.setState((st) => ({ projects: { p1: { ...st.projects.p1, pages: st.projects.p1.pages.map((p) => ({ ...p, nodes: p.nodes.map((n) => ({ ...n, selected: true })) })) } } }));
    S().rotateSelection(90);
    const at = (id: string) => page().nodes.find((n) => n.id === id)!.position;
    assert.deepEqual([at('a'), at('b')], [{ x: 0, y: 0 }, { x: 100, y: 0 }]);
  });
  it('a single item turns in place', () => {
    load([shape('a', 'fixture', 30, 40, 64, 160, { fixture: 'stairs', selected: true })]);
    useDiagram.setState((st) => ({ projects: { p1: { ...st.projects.p1, pages: st.projects.p1.pages.map((p) => ({ ...p, nodes: p.nodes.map((n) => ({ ...n, selected: true })) })) } } }));
    S().rotateSelection(45);
    const n = page().nodes[0];
    assert.deepEqual(n.position, { x: 30, y: 40 });
    assert.equal((n.data as { rotation?: number }).rotation, 45);
  });
});

describe('walls at an angle', () => {
  // A 45° wall from (0,0) to (200,200).
  const diag = wall('w', 0, 0, 200, 200);
  it('a window lies along it, turned to its angle, centred on its line', () => {
    const hit = snapIntoWall('window', { x: 90, y: 80, w: 60, h: 14 }, [diag]);
    assert.ok(hit);
    assert.equal(hit.rotation, 45);
    assert.equal(hit.box.w, 60);
    assert.equal(hit.box.h, 8);
    const cx = hit.box.x + hit.box.w / 2, cy = hit.box.y + hit.box.h / 2;
    close(cx, cy, 1.5); // on the line y = x
  });
  it('a door sits with its opening on the line, on the side it was dropped', () => {
    // Dropped above-right of the line (y < x).
    const a = snapIntoWall('door', { x: 110, y: 50, w: 40, h: 40 }, [diag]);
    assert.ok(a);
    // Its centre is off the line by half its size, on the same side.
    const cx = a.box.x + 20, cy = a.box.y + 20;
    assert.ok(cy < cx, 'same side');
    close(Math.abs(cx - cy) / Math.SQRT2, 20, 1.5);
    // The opening (the box's bottom edge, turned) lies on the wall: its middle is on y = x.
    const [ox, oy] = turnPoint([20, 40], 40, 40, a.rotation);
    close(a.box.x + ox, a.box.y + oy, 1.5);
    // Dropped on the other side, it turns round.
    const b = snapIntoWall('door', { x: 50, y: 110, w: 40, h: 40 }, [diag]);
    assert.ok(b);
    assert.equal((b.rotation - a.rotation + 360) % 360, 180);
  });
  it('one dropped far away does not snap', () => {
    assert.equal(snapIntoWall('window', { x: 300, y: 0, w: 60, h: 14 }, [diag]), null);
  });
  it('a door set into an angled wall moves with it', () => {
    const hit = snapIntoWall('door', { x: 110, y: 50, w: 40, h: 40 }, [diag])!;
    const d = shape('d', 'door', hit.box.x, hit.box.y, hit.box.w, hit.box.h, { rotation: hit.rotation });
    assert.deepEqual(itemsInWall(diag, [diag, d]), ['d']);
  });
  it('straight walls still snap as before', () => {
    const hit = snapIntoWall('window', { x: 40, y: 95, w: 60, h: 14 }, [wall('h', 0, 100, 200, 0)]);
    assert.deepEqual(hit, { box: { x: 40, y: 96, w: 60, h: 8 }, rotation: 0, thickness: 8 });
  });
});

describe('left and right doors', () => {
  it('a right door is hinged on the right (flipped); a left door is not', () => {
    load([]);
    S().addShape('door', { x: 100, y: 100 });
    S().addShape('door', { x: 300, y: 100 }, { flip: true });
    const [l, r] = page().nodes as ShapeNode[];
    assert.equal(l.data.flip, undefined);
    assert.equal(r.data.flip, true);
    assert.deepEqual([r.width, r.height], [80, 80]);
  });
  it('a right door still snaps into a wall and keeps its hinge side', () => {
    const h = wall('h', 0, 100, 400, 0);
    load([h, shape('d', 'door', 100, 30, 80, 80, { flip: true })]);
    assert.equal(S().snapDoorWindow('d'), true);
    const d = page().nodes.find((n) => n.id === 'd') as ShapeNode;
    assert.equal(d.data.flip, true);
    assert.deepEqual([d.position.y, d.data.rotation], [20, 0]);
  });
});

describe('double doors', () => {
  const h = wall('h', 0, 100, 400, 0), v = wall('v', 100, 0, 0, 400);
  it('go on the page twice as wide as deep, and undo', () => {
    load([]);
    S().addShape('door', { x: 200, y: 200 }, { double: true });
    const d = page().nodes[0] as ShapeNode;
    assert.equal(d.data.double, true);
    assert.deepEqual([d.width, d.height, d.position.x, d.position.y], [160, 80, 120, 160]);
    S().undo();
    assert.equal(page().nodes.length, 0);
  });
  it('snap into a straight wall with the whole opening on its line', () => {
    const above = snapIntoWall('door', { x: 100, y: 30, w: 160, h: 80 }, [h], true)!;
    assert.deepEqual(above, { box: { x: 100, y: 20, w: 160, h: 80 }, rotation: 0, thickness: 8 });
    const below = snapIntoWall('door', { x: 100, y: 110, w: 160, h: 80 }, [h], true)!;
    assert.deepEqual(below, { box: { x: 100, y: 100, w: 160, h: 80 }, rotation: 180, thickness: 8 });
    // A vertical wall: turned 90°, the opening (bottom edge turned) on x = 100 across 160 px of wall.
    const right = snapIntoWall('door', { x: 110, y: 100, w: 160, h: 80 }, [v], true)!;
    assert.equal(right.rotation, 90);
    const [ax, ay] = turnPoint([0, 80], 160, 80, 90), [bx, by] = turnPoint([160, 80], 160, 80, 90);
    close(right.box.x + ax, 100); close(right.box.x + bx, 100);
    close(Math.abs(by - ay), 160);
    // The turned door lies to the right of the wall.
    assert.ok(right.box.x + right.box.w / 2 > 100);
    const left = snapIntoWall('door', { x: -60, y: 100, w: 160, h: 80 }, [v], true)!;
    assert.equal(left.rotation, 270);
    assert.ok(left.box.x + left.box.w / 2 < 100);
  });
  it('snap into an angled wall, centred off its line by half their depth', () => {
    const diag = wall('d', 0, 0, 300, 300);
    const a = snapIntoWall('door', { x: 120, y: 80, w: 120, h: 60 }, [diag], true)!;
    assert.equal(a.box.w, 120); assert.equal(a.box.h, 60);
    const cx = a.box.x + 60, cy = a.box.y + 30;
    close(Math.abs(cx - cy) / Math.SQRT2, 30, 1.5);
    const [ox, oy] = turnPoint([60, 60], 120, 60, a.rotation);
    close(a.box.x + ox, a.box.y + oy, 1.5);
  });
  it('move with their wall', () => {
    for (const [w, drop] of [[h, { x: 100, y: 30 }], [v, { x: 110, y: 100 }]] as const) {
      const hit = snapIntoWall('door', { ...drop, w: 160, h: 80 }, [w], true)!;
      const d = shape('dd', 'door', hit.box.x, hit.box.y, hit.box.w, hit.box.h, { rotation: hit.rotation, double: true });
      assert.deepEqual(itemsInWall(w, [w, d]), ['dd']);
    }
  });
  it('a door turns double and back about its middle, staying in its wall', () => {
    const hit = snapIntoWall('door', { x: 100, y: 30, w: 80, h: 80 }, [h])!;
    load([h, shape('d', 'door', hit.box.x, hit.box.y, hit.box.w, hit.box.h, { rotation: hit.rotation, flip: true })]);
    S().setDoubleDoor('d', true);
    let d = page().nodes.find((n) => n.id === 'd') as ShapeNode;
    assert.equal(d.data.double, true);
    assert.equal(d.data.flip, undefined);
    assert.deepEqual([d.width, d.height], [160, 80]);
    close(d.position.x + 80, hit.box.x + 40);
    assert.deepEqual(itemsInWall(h, page().nodes), ['d']);
    S().setDoubleDoor('d', false);
    d = page().nodes.find((n) => n.id === 'd') as ShapeNode;
    assert.equal(d.data.double, undefined);
    assert.deepEqual([d.position.x, d.position.y, d.width, d.height], [hit.box.x, hit.box.y, 80, 80]);
    S().undo();
    assert.equal((page().nodes.find((n) => n.id === 'd') as ShapeNode).data.double, true);
  });
});

describe('Wi-Fi openings', () => {
  it('a turned window counts the box round its turned outline', () => {
    const p = { id: 'pg', name: 'F', kind: 'floorplan', edges: [], scale: { perPx: 0.05, unit: 'ft' },
      nodes: [shape('w', 'window', 0, 0, 100, 10, { rotation: 45 })] } as unknown as Parameters<typeof wifiModel>[0];
    const m = wifiModel(p, () => undefined)!;
    const t = turnedBox(100, 10, 45);
    close(m.openings[0].w, t.w);
    close(m.openings[0].x, 50 - t.w / 2);
  });
});

describe('1.28.0 floor-plan shapes', () => {
  it('every shape has its own kind and a Shapes window heading, and every heading has shapes', () => {
    assert.equal(new Set(FIXTURES.map((f) => f.kind)).size, FIXTURES.length);
    for (const f of FIXTURES) assert.ok(FIXTURE_GROUPS.some((g) => g.group === f.group), f.kind);
    for (const g of FIXTURE_GROUPS) assert.ok(FIXTURES.some((f) => f.group === g.group), g.title);
    assert.ok(FIXTURES.length >= 60);
  });
  it('the tables have their seats', () => {
    const seatsOf = (k: Parameters<typeof fixtureParts>[0], w: number, h: number) => fixtureParts(k, w, h).filter((p) => p.closed && p.fill === 'shape').length;
    assert.equal(seatsOf('table-racetrack', 224, 112), 10);
    assert.equal(seatsOf('table-boat', 256, 112), 12);
    assert.equal(seatsOf('table-round', 96, 96), 4);
    assert.equal(seatsOf('table-training', 96, 64), 2);
  });
  it('the overhead door and the pocket draw dashed; only the pocket door leaves part of the wall standing', () => {
    assert.ok(fixtureParts('door-overhead', 160, 32).some((p) => p.dashed));
    assert.ok(fixtureParts('door-pocket', 96, 16).some((p) => p.dashed));
    assert.deepEqual(wallGapBox(fixtureDef('door-pocket')!, 96, 16, 8), { x: 0, y: 4, w: 48, h: 8 });
    assert.deepEqual(wallGapBox(fixtureDef('door-sliding')!, 96, 16, 8), { x: 0, y: 4, w: 96, h: 8 });
    assert.deepEqual(FIXTURES.filter((f) => f.wall).map((f) => f.kind), ['door-sliding', 'door-pocket', 'door-bifold', 'door-overhead', 'door-revolving', 'opening']);
  });
});

describe('doors set into walls', () => {
  const h = wall('h', 0, 100, 400, 0), v = wall('v', 100, 0, 0, 400);
  it('centre on a level wall, the room side where they were dropped', () => {
    assert.deepEqual(snapIntoWall('inwall', { x: 50, y: 70, w: 96, h: 16 }, [h]), { box: { x: 50, y: 92, w: 96, h: 16 }, rotation: 0, thickness: 8 });
    assert.deepEqual(snapIntoWall('inwall', { x: 50, y: 105, w: 96, h: 16 }, [h]), { box: { x: 50, y: 92, w: 96, h: 16 }, rotation: 180, thickness: 8 });
  });
  it('turn 90 or 270 on an upright wall, centred on it', () => {
    const r = snapIntoWall('inwall', { x: 105, y: 150, w: 96, h: 16 }, [v])!;
    assert.equal(r.rotation, 90);
    assert.deepEqual(r.box, { x: 52, y: 150, w: 96, h: 16 });
    assert.equal(snapIntoWall('inwall', { x: -10, y: 150, w: 96, h: 16 }, [v])!.rotation, 270);
  });
  it('already on the wall, keep the side they face (so they move with it either way round)', () => {
    for (const rot of [0, 180]) {
      const d = shape('s', 'fixture', 50, 92, 96, 16, { fixture: 'door-overhead', rotation: rot });
      assert.deepEqual(itemsInWall(h, [h, d]), ['s'], `at ${rot}`);
    }
    for (const rot of [90, 270]) {
      const d = shape('s', 'fixture', 52, 150, 96, 16, { fixture: 'door-sliding', rotation: rot });
      assert.deepEqual(itemsInWall(v, [v, d]), ['s'], `at ${rot}`);
    }
    // Furniture is never in a wall.
    assert.deepEqual(itemsInWall(h, [h, shape('c', 'fixture', 50, 92, 96, 16, { fixture: 'desk' })]), []);
  });
  it('lie centred along a wall at an angle', () => {
    const diag = wall('d', 0, 0, 300, 300);
    const a = snapIntoWall('inwall', { x: 100, y: 100, w: 96, h: 16 }, [diag])!;
    assert.deepEqual([a.box.w, a.box.h], [96, 16]);
    close(a.box.x + 48, a.box.y + 8, 1.5); // centre on y = x
    assert.equal((a.rotation % 180 + 180) % 180, 45);
    const d = shape('s', 'fixture', a.box.x, a.box.y, 96, 16, { fixture: 'door-sliding', rotation: a.rotation });
    assert.deepEqual(itemsInWall(diag, [diag, d]), ['s']);
  });
  it('Add drops one into a wall nearby, cut into it; one dropped in the open stays put', () => {
    load([h]);
    S().addFixture('door-sliding', { x: 200, y: 90 });
    const s = page().nodes.at(-1) as ShapeNode;
    assert.equal(s.data.fixture, 'door-sliding');
    assert.equal(s.data.wallGap, 8);
    assert.equal(s.data.rotation, 0);
    close(s.position.y + (s.height ?? 0) / 2, 100, 0.6);
    S().undo();
    assert.equal(page().nodes.length, 1);
    S().addFixture('door-sliding', { x: 200, y: 400 });
    const t = page().nodes.at(-1) as ShapeNode;
    assert.equal(t.data.wallGap, undefined);
    // Moving it onto the wall later sets it in.
    useDiagram.setState((st) => ({ projects: { p1: { ...st.projects.p1, pages: st.projects.p1.pages.map((p) => ({ ...p, nodes: p.nodes.map((n) => (n.id === t.id ? { ...n, position: { x: 150, y: 95 } } : n)) })) } } }));
    assert.equal(S().snapDoorWindow(t.id), true);
    assert.equal((page().nodes.find((n) => n.id === t.id) as ShapeNode).data.wallGap, 8);
  });
});
