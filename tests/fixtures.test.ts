/*
 * 1.27.0 floor plans: stairs, an elevator, cubicles and furniture drawn true to the page's scale; doors, windows and
 * fixtures turning to any angle (15° steps by hand, Shift free); several items turning together; doors and windows
 * snapping into walls drawn at an angle; turned items still counted by the Wi-Fi estimate.
 */
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { FIXTURES, fixtureParts, fixtureSize, PX_PER_FT, turnPoint } from '../src/lib/fixtures';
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
  it('the handle snaps to 15° steps; Shift turns to the degree', () => {
    assert.equal(snapAngle(37, false), 30);
    assert.equal(snapAngle(38, false), 45);
    assert.equal(snapAngle(37.4, true), 37);
    assert.equal(snapAngle(-10, false), 345);
    assert.equal(snapAngle(359, false), 0);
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

