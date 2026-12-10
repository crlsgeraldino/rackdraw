/*
 * Floor plans (f05): architectural lengths and scales, what a DXF really shows, the Wi-Fi estimate's floor area and
 * wall joints, a CAD plan sized to a page that already has a scale, doors and windows moving with their wall, and a
 * camera's cone turning with its icon.
 */
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { cleanText, parseDxf } from '../src/lib/dxf';
import { itemsInWall } from '../src/lib/floorplan';
import { parseLength as cableLength, totalLength } from '../src/lib/length';
import { parsePrintedScale } from '../src/lib/pdfImport';
import { activePage } from '../src/lib/project';
import { STENCIL_MAP } from '../src/lib/stencils';
import type { AppNode, DeviceNode, MeasureNode, Project } from '../src/lib/types';
import { parseLength, realLength, sizeAtScale } from '../src/lib/units';
import { coverageGrid, coverageStats, floorArea, rssiAt, wifiModel } from '../src/lib/wifi';
import { useDiagram } from '../src/store/useDiagramStore';

const close = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

describe('architectural lengths', () => {
  it('Measure two points reads 12\'-6", fractions and smart quotes', () => {
    for (const [t, ft] of [[`12'-6"`, 12.5], [`12' - 6"`, 12.5], [`12'-6 1/2"`, 12 + 6.5 / 12], [`1-1/2"`, 1.5 / 12], [`3/4"`, 0.75 / 12], [`12’-6”`, 12.5], [`12'-0"`, 12], [`42' 6"`, 42.5]] as const) {
      const r = parseLength(t);
      assert.ok(r, t);
      assert.equal(r.unit, 'ft');
      close(r.value, ft);
    }
    assert.equal(parseLength('12-6'), null, 'a bare dash without marks is not a length');
    assert.equal(parseLength(`1/0"`), null);
  });
  it('a cable Length in plan notation counts, and the path total stays', () => {
    close(cableLength(`12'-6"`)!.ft, 12.5);
    close(cableLength(`6 1/2"`)!.ft, 6.5 / 12);
    assert.equal(totalLength([`12'-6"`, '10 ft']), '22.5 ft');
  });
});

describe('printed scales', () => {
  const ft = (t: string) => { const s = parsePrintedScale(t); assert.ok(s, t); assert.equal(s.unit, 'ft'); return s.perPx * 96; }; // real feet per paper inch
  it('reads a scale as copied from a title block, mixed numbers, and a bare 1/8', () => {
    close(ft(`SCALE: 1/8" = 1'-0"`), 8);
    close(ft(`Scale 1/4" = 1'`), 4);
    close(ft(`1-1/2" = 1'-0"`), 1 / 1.5);
    close(ft(`1 1/2" = 1'-0"`), 1 / 1.5);
    close(ft('1/8'), 8);
    close(ft('3/16'), 16 / 3);
    close(ft(`1" = 20'-0"`), 20);
    close(ft(`1" = 10'`), 10);
    close(ft('0.25 in = 1 ft.'), 4);
    close(ft(`3/32" = 1'-0"`), 32 / 3);
  });
  it('keeps ratios metric', () => {
    for (const [t, r] of [['1:100', 100], ['1/100', 100], ['1:8', 8], ['1/50', 50]] as const) {
      const s = parsePrintedScale(t)!;
      assert.equal(s.unit, 'm', t);
      close(s.perPx, (0.0254 / 96) * r);
    }
    assert.equal(parsePrintedScale('1:0'), null);
    assert.equal(parsePrintedScale('fish'), null);
  });
});

describe('DXF shows only what the plan shows', () => {
  const doc = (ents: string, opts: { tables?: string; blocks?: string } = {}) =>
    `0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n2\n0\nENDSEC\n` +
    (opts.tables ? `0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nLAYER\n${opts.tables}0\nENDTAB\n0\nENDSEC\n` : '') +
    `0\nSECTION\n2\nBLOCKS\n${opts.blocks ?? ''}0\nENDSEC\n0\nSECTION\n2\nENTITIES\n${ents}0\nENDSEC\n0\nEOF\n`;
  const box = '0\nLWPOLYLINE\n8\nWALLS\n90\n4\n70\n1\n10\n0\n20\n0\n10\n100\n20\n0\n10\n100\n20\n50\n10\n0\n20\n50\n';
  const svg = (r: { dataUrl: string }) => decodeURIComponent(escape(atob(r.dataUrl.split(',')[1])));

  it('leaves paper-space items (title block, viewport frames) out of the plan and its bounds', () => {
    const plain = parseDxf(doc(box));
    const withPaper = parseDxf(doc(box + '0\nLINE\n67\n1\n8\nTITLE\n10\n-500\n20\n-500\n11\n900\n21\n900\n0\nVIEWPORT\n67\n1\n10\n0\n20\n0\n40\n900\n41\n900\n'));
    assert.deepEqual([withPaper.width, withPaper.height], [plain.width, plain.height]);
    close(withPaper.scale!.perPx, plain.scale!.perPx);
  });

  it('leaves out layers that are off or frozen', () => {
    const tables = '0\nLAYER\n2\nWALLS\n70\n0\n62\n7\n0\nLAYER\n2\nFURN\n70\n0\n62\n-3\n0\nLAYER\n2\nXREF\n70\n1\n62\n5\n';
    const plain = parseDxf(doc(box, { tables }));
    const r = parseDxf(doc(box + '0\nLINE\n8\nFURN\n10\n0\n20\n0\n11\n500\n21\n500\n0\nTEXT\n8\nXref\n10\n900\n20\n900\n40\n2\n1\nHIDDEN\n', { tables }));
    assert.deepEqual([r.width, r.height], [plain.width, plain.height]);
    assert.ok(!svg(r).includes('HIDDEN'));
  });

  it('draws block attributes (room numbers), but not invisible ones, and skips them with a hidden insert', () => {
    const blocks = '0\nBLOCK\n2\nTAG\n10\n0\n20\n0\n0\nCIRCLE\n8\n0\n10\n0\n20\n0\n40\n1\n0\nENDBLK\n';
    const ins = (layer: string) => `0\nINSERT\n8\n${layer}\n66\n1\n2\nTAG\n10\n50\n20\n25\n0\nATTRIB\n8\n${layer}\n10\n50\n20\n25\n40\n2\n1\nRM-101\n2\nROOM\n70\n0\n0\nATTRIB\n8\n${layer}\n10\n50\n20\n20\n40\n2\n1\nSECRET\n2\nID\n70\n1\n0\nSEQEND\n`;
    const r = parseDxf(doc(box + ins('WALLS'), { blocks }));
    assert.ok(svg(r).includes('RM-101'));
    assert.ok(!svg(r).includes('SECRET'));
    const off = parseDxf(doc(box + ins('OFF') + '0\nLINE\n8\nWALLS\n10\n0\n20\n0\n11\n10\n21\n10\n', { blocks, tables: '0\nLAYER\n2\nOFF\n70\n0\n62\n-1\n' }));
    assert.ok(!svg(off).includes('RM-101'));
    assert.ok(off.entities >= 2, 'what follows the skipped insert is still read');
  });

  it('cleans text codes: %%U, \\U+00B0, stacked fractions', () => {
    assert.equal(cleanText('%%UOFFICE%%U'), 'OFFICE');
    assert.equal(cleanText('90\\U+00B0 turn'), '90° turn');
    assert.equal(cleanText('3\\S1/2;" door'), '3 1/2" door');
    assert.equal(cleanText('\\S1#4;'), '1/4');
    assert.equal(cleanText('\\LUnder\\l line'), 'Under line');
    assert.equal(cleanText('a \\{b\\} c'), 'a {b} c');
    assert.equal(cleanText('%%127%%%'), '\u007f%');
  });
});

describe('Wi-Fi floor', () => {
  const st = (id: string) => STENCIL_MAP[id];
  const scale = { perPx: 0.1, unit: 'm' as const };
  const ap = (id: string, x: number, y: number): AppNode => ({ id, type: 'device', position: { x: x - 20, y: y - 20 }, width: 40, height: 40, data: { stencilId: 'access-point', name: id } }) as AppNode;
  const wall = (id: string, x: number, y: number, dx: number, dy: number): AppNode => ({ id, type: 'measure', position: { x, y }, data: { dx, dy, variant: 'wall', thickness: 4, material: 'concrete' } }) as AppNode;
  const zone = (id: string, x: number, y: number, w: number, h: number): AppNode => ({ id, type: 'zone', position: { x, y }, width: w, height: h, data: { title: id } }) as AppNode;
  const model = (nodes: AppNode[]) => wifiModel({ id: 'p', name: 'F', kind: 'floorplan', nodes, edges: [], scale } as never, st)!;

  it('counts a room inside the building outline once, and leaves a legend box off to the side out', () => {
    // 400 × 200 px building (40 × 20 m = 800 m²) with a 200 × 200 office inside, and a legend far away.
    const m = model([zone('building', 0, 0, 400, 200), zone('office', 0, 0, 200, 200), zone('legend', 2000, 2000, 300, 100), ap('a', 200, 100)]);
    close(floorArea(m), 800, 1e-6);
    const s = coverageStats(coverageGrid(m, 60)!);
    assert.ok(s.voice > 0.9, `legend not counted as uncovered floor: ${s.voice}`);
  });

  it('with walls, a zone that reaches them is floor and one far away is not', () => {
    const m = model([wall('w', 0, 0, 400, 0), zone('room', 0, 0, 400, 200), zone('legend', 3000, 0, 100, 100)]);
    assert.equal(m.rooms.length, 1);
  });

  it('no walls and no rooms: no floor to measure (not 0 %)', () => {
    const g = coverageGrid(model([ap('a', 0, 0)]), 40)!;
    assert.equal(coverageStats(g).floorCells, 0);
  });

  it('a ray through the joint of two wall segments takes the wall loss once', () => {
    const one = model([ap('a', 0, 100), wall('w', 100, 0, 0, 200)]);
    const split = model([ap('a', 0, 100), wall('w1', 100, 0, 0, 100), wall('w2', 100, 100, 0, 100)]);
    close(rssiAt(split, split.aps[0], 200, 100), rssiAt(one, one.aps[0], 200, 100));
    // Two separate walls still count twice.
    const two = model([ap('a', 0, 100), wall('w1', 100, 0, 0, 200), wall('w2', 150, 0, 0, 200)]);
    close(rssiAt(two, two.aps[0], 200, 100), rssiAt(one, one.aps[0], 200, 100) - 15);
  });
});

describe('a CAD or PDF plan on a page that already has a scale', () => {
  it('is sized to the page scale (a 40 ft room on a 100 px = 10 ft page is 400 px)', () => {
    const page = { perPx: 0.1, unit: 'ft' as const };
    const s = sizeAtScale(40, 30, 'ft', page)!;
    close(s.width, 400);
    close(s.height, 300);
    // Metres onto a page in feet.
    close(sizeAtScale(12.192, 9.144, 'm', page)!.width, 400, 1e-3);
    assert.equal(sizeAtScale(1e7, 1, 'ft', page), null, 'unusably large');
  });
});

describe('store: walls, cameras, inserts', () => {
  const S = () => useDiagram.getState();
  const page = () => activePage(S().projects[S().currentId]);
  const load = (nodes: AppNode[]) => {
    const p = { id: 'p1', name: 'T', activePageId: 'pg', createdAt: 0, updatedAt: 0, layers: [], racks: [], pages: [{ id: 'pg', name: 'F', kind: 'floorplan', nodes, edges: [], scale: { perPx: 0.1, unit: 'ft' } }] } as unknown as Project;
    useDiagram.setState({ projects: { p1: p }, currentId: 'p1', past: [], future: [] });
  };
  const wall: AppNode = { id: 'w', type: 'measure', position: { x: 0, y: 100 }, data: { dx: 400, dy: 0, variant: 'wall', thickness: 8 } } as AppNode;
  const door: AppNode = { id: 'd', type: 'shape', position: { x: 100, y: 20 }, width: 80, height: 80, data: { kind: 'door', text: '', rotation: 0, wallGap: 8 } } as AppNode;
  const win: AppNode = { id: 'win', type: 'shape', position: { x: 250, y: 96 }, width: 120, height: 8, data: { kind: 'window', text: '', rotation: 0 } } as AppNode;
  const loose: AppNode = { id: 'loose', type: 'shape', position: { x: 100, y: 300 }, width: 80, height: 80, data: { kind: 'door', text: '', rotation: 0 } } as AppNode;

  it('finds the doors and windows set into a wall', () => {
    assert.deepEqual(itemsInWall(wall as MeasureNode, [wall, door, win, loose]).sort(), ['d', 'win']);
  });

  it('moving a wall (drag or arrow keys) takes its doors and windows along', () => {
    load([{ ...wall, selected: true }, door, win, loose]);
    S().nudgeSelection(0, 10);
    const at = (id: string) => page().nodes.find((n) => n.id === id)!.position;
    assert.deepEqual([at('w').y, at('d').y, at('win').y, at('loose').y], [110, 30, 106, 300]);
    S().onNodesChange({
      toArray: () => [{ type: 'position' as const, id: 'w', position: { x: 50, y: 110 }, dragging: true }],
      applyTo: (list: AppNode[]) => list.map((n) => (n.id === 'w' ? { ...n, position: { x: 50, y: 110 } } : n)),
    } as never);
    assert.deepEqual([at('d').x, at('win').x, at('loose').x], [150, 300, 100]);
  });

  it('turning a camera icon turns its cone', () => {
    const cam = { id: 'c', type: 'device', position: { x: 0, y: 0 }, selected: true, data: { stencilId: 'camera', name: 'Cam', cameraView: { direction: 45, angle: 60, range: 20 } } } as AppNode;
    const plain = { id: 'c2', type: 'device', position: { x: 0, y: 0 }, selected: true, data: { stencilId: 'camera', name: 'Cam 2' } } as AppNode;
    const srv = { id: 's', type: 'device', position: { x: 0, y: 0 }, selected: true, data: { stencilId: 'server', name: 'S' } } as AppNode;
    load([cam, plain, srv]);
    S().rotateSelection(90);
    const view = (id: string) => (page().nodes.find((n) => n.id === id) as DeviceNode).data.cameraView;
    assert.deepEqual(view('c'), { direction: 135, angle: 60, range: 20 });
    assert.equal(view('c2')?.direction, 270, 'the default (facing down) turns too');
    assert.equal(view('s'), undefined, 'not a camera: no view added');
    S().setDeviceRotation('c', 0);
    assert.equal(view('c')?.direction, 45);
  });

  it('a background with the scale it brings is one undo step', () => {
    load([]);
    useDiagram.setState((st) => ({ projects: { p1: { ...st.projects.p1, pages: st.projects.p1.pages.map((p) => ({ ...p, scale: undefined })) } } }));
    S().setBackdrop('data:image/png;base64,', 100, 50);
    S().editPage((pg) => ({ ...pg, scale: { perPx: 0.5, unit: 'ft' } }), false);
    assert.equal(realLength(100, page().scale!), "50'");
    S().undo();
    assert.equal(page().scale, undefined);
    assert.equal(page().nodes.length, 0);
  });
});
