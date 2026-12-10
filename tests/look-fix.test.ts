/*
 * Look of a drawing (f13) and Align / Distribute with groups (f01): Tidy keeps devices in their zones and boxes each
 * rack, keeps clear of what stays put, moves the page's notes; Auto-arrange's rows clear page breaks; "Colour by"
 * never gives two values one colour; line jumps never overlap; a theme for one page stays on that page.
 */
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { alignPositions, distributePositions, settleRows } from '../src/lib/arrange';
import { displayColors, distinctColors } from '../src/lib/display';
import { findJumps } from '../src/lib/jumps';
import { pageLegend } from '../src/lib/pageLegend';
import { activePage } from '../src/lib/project';
import { STENCIL_MAP } from '../src/lib/stencils';
import { fixedDevices, moveZones, placeZones, tidyDevices, tidyLayout, tidyPrepare, TIDY_DEFAULTS, type TidyItem } from '../src/lib/tidy';
import { searchCommands, type Command } from '../src/components/ribbon/commands';
import type { AppNode, CableEdge, Page, Project, Rack, StencilDef } from '../src/lib/types';
import { useDiagram } from '../src/store/useDiagramStore';

const stencil = (id: string): StencilDef | undefined => STENCIL_MAP[id];
const dev = (id: string, stencilId: string, x = 0, y = 0, extra: Record<string, unknown> = {}): AppNode =>
  ({ id, type: 'device', position: { x, y }, data: { stencilId, name: id, ...extra } }) as AppNode;
const cable = (id: string, a: string, ah: string, b: string, bh: string, extra: Record<string, unknown> = {}): CableEdge =>
  ({ id, type: 'cable', source: a, sourceHandle: ah, target: b, targetHandle: bh, data: { cable: 'Cat6', ...extra } }) as CableEdge;
const zone = (id: string, title: string, x: number, y: number, w: number, h: number): AppNode =>
  ({ id, type: 'zone', position: { x, y }, style: { width: w, height: h }, data: { title, color: '#2563eb', style: 'header' } }) as AppNode;
const box = (n: AppNode) => ({ x: n.position.x, y: n.position.y, w: Number((n.style as { width: number }).width), h: Number((n.style as { height: number }).height) });
const within = (p: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
  p.x >= b.x && p.y >= b.y && p.x + p.w <= b.x + b.w && p.y + p.h <= b.y + b.h;
const SHEET = { w: 1056, h: 816 };

describe('Align and Distribute keep groups together (f01)', () => {
  const n = (id: string, x: number, y: number, group?: string): AppNode =>
    ({ id, type: 'device', position: { x, y }, width: 100, height: 50, data: { stencilId: 'server', name: id, ...(group ? { group } : {}) } }) as AppNode;
  it('a group lines up as one box: its members keep their layout', () => {
    const pos = alignPositions([n('a', 0, 300, 'g'), n('b', 0, 500, 'g'), n('c', 400, 100)], 'top');
    assert.deepEqual(pos.get('a'), { x: 0, y: 100 });
    assert.deepEqual(pos.get('b'), { x: 0, y: 300 }, 'B stays 200 px below A');
    assert.deepEqual(pos.get('c'), { x: 400, y: 100 });
  });
  it('Distribute spaces groups as single boxes', () => {
    const pos = distributePositions([n('a', 0, 0), n('g1', 150, 0, 'g'), n('g2', 260, 0, 'g'), n('z', 1000, 0)], 'h');
    // Boxes: a 0–100, group 150–360, z 1000–1100: gaps (1100 - 0 - 100 - 210 - 100) / 2 = 345.
    assert.equal(pos.get('g1')!.x, 445);
    assert.equal(pos.get('g2')!.x - pos.get('g1')!.x, 110, 'the group keeps its own spacing');
  });
  it('only one group selected: its members are lined up', () => {
    const pos = alignPositions([n('a', 0, 300, 'g'), n('b', 50, 500, 'g')], 'left');
    assert.deepEqual([pos.get('a')!.x, pos.get('b')!.x], [0, 0]);
  });
});

describe('Tidy', () => {
  const item = (id: string, w = 120, h = 80, category = 'Servers'): TidyItem => ({ id, w, h, category, name: id });

  it('keeps the devices in their room zones and moves the zones round them; boxes each rack inside its room', () => {
    // Two rooms, each with a rack (panel + switch) and two endpoints; the firewall is outside both.
    const nodes: AppNode[] = [
      zone('zA', 'MDF', 0, 0, 900, 600), zone('zB', 'IDF', 0, 800, 900, 600),
      dev('fw', 'sonicwall-tz570-670', 300, -300),
      dev('swA', 'switch-48-poe', 40, 60), dev('ppA', 'patch-panel-24', 40, 160), dev('a1', 'workstation', 40, 400), dev('a2', 'workstation', 300, 400),
      dev('swB', 'switch-48-poe', 40, 860), dev('ppB', 'patch-panel-24', 40, 960), dev('b1', 'workstation', 40, 1200), dev('b2', 'workstation', 300, 1200),
    ];
    const edges = [
      cable('1', 'fw', 'X0', 'swA', 'SFP1'), cable('2', 'swA', 'SFP2', 'swB', 'SFP1'),
      cable('3', 'swA', 'P1', 'ppA', 'PP1'), cable('4', 'ppA', 'PP1', 'a1', 'NIC'), cable('5', 'swA', 'P2', 'a2', 'NIC'),
      cable('6', 'swB', 'P1', 'ppB', 'PP1'), cable('7', 'ppB', 'PP1', 'b1', 'NIC'), cable('8', 'swB', 'P2', 'b2', 'NIC'),
    ];
    const page: Page = { id: 'pg', name: 'N', kind: 'network', nodes, edges };
    const racks = [
      { id: 'rA', name: 'Rack A', units: 42, items: ['swA', 'ppA'].map((nodeId, i) => ({ id: `a${i}`, kind: 'device', nodeId, u: 40 - i, height: 1, depth: 'full' })) },
      { id: 'rB', name: 'Rack B', units: 42, items: ['swB', 'ppB'].map((nodeId, i) => ({ id: `b${i}`, kind: 'device', nodeId, u: 40 - i, height: 1, depth: 'full' })) },
    ] as Rack[];
    const items = ['fw', 'swA', 'ppA', 'a1', 'a2', 'swB', 'ppB', 'b1', 'b2'].map((id) => item(id, id.startsWith('sw') || id.startsWith('pp') ? 300 : 120, id.startsWith('sw') || id.startsWith('pp') ? 60 : 80));
    const plan = tidyLayout(page, items, racks, SHEET, stencil, TIDY_DEFAULTS);
    const at = (id: string) => ({ ...plan.positions.get(id)!, w: items.find((i) => i.id === id)!.w, h: items.find((i) => i.id === id)!.h });
    const zA = plan.moved.get('zA')!, zB = plan.moved.get('zB')!;
    assert.ok(zA && zB, 'both rooms are moved round their devices');
    for (const id of ['swA', 'ppA', 'a1', 'a2']) assert.ok(within(at(id), zA), `${id} stays in the MDF`);
    for (const id of ['swB', 'ppB', 'b1', 'b2']) assert.ok(within(at(id), zB), `${id} stays in the IDF`);
    assert.ok(!within(at('fw'), zA) && !within(at('fw'), zB), 'the firewall stays outside the rooms');
    assert.ok(zA.y + zA.h <= zB.y || zB.y + zB.h <= zA.y, 'the rooms don\'t overlap');
    // Box each rack: one box per rack, inside its room, round just its devices.
    assert.deepEqual(plan.zones.map((z) => z.title).sort(), ['Rack A', 'Rack B']);
    const rA = plan.zones.find((z) => z.title === 'Rack A')!.box;
    assert.ok(within(rA, zA) && within(at('swA'), rA) && within(at('ppA'), rA));
    assert.ok(!within(at('a1'), rA) && !within(at('a2'), rA), 'endpoints are outside the rack box');
    // The page gets the new boxes; rack boxes in the colour asked for.
    const after = placeZones(moveZones(nodes, plan.moved), plan.zones, '#0284c7');
    assert.deepEqual(box(after.find((x) => x.id === 'zA')!), { x: Math.round(zA.x), y: Math.round(zA.y), w: Math.round(zA.w), h: Math.round(zA.h) });
    assert.equal(after.filter((x) => x.type === 'zone' && x.data.color === '#0284c7').length, 2);
    // Nothing lands across a page break.
    for (const it of items) { const p = at(it.id); assert.equal(Math.floor(p.y / SHEET.h), Math.floor((p.y + p.h) / SHEET.h), `${it.id} doesn't straddle a page break`); }
  });

  it('keeps clear of what stays put, and moves the page note with the drawing', () => {
    const nodes = [dev('fw', 'sonicwall-tz570-670', 0, 0), dev('sw', 'switch-48-poe', 0, 200), dev('h', 'server', 0, 400),
      { id: 'note', type: 'note', position: { x: 0, y: -400 }, style: { width: 400, height: 60 }, data: { text: 'Page note' } } as AppNode];
    const page: Page = { id: 'pg', name: 'N', kind: 'network', nodes, edges: [cable('1', 'fw', 'X0', 'sw', 'SFP1'), cable('2', 'sw', 'P1', 'h', 'NIC1')] };
    const items = [item('fw'), item('sw', 300, 60), item('h')];
    const free = tidyLayout(page, items, [], SHEET, stencil, TIDY_DEFAULTS);
    const sw = free.positions.get('sw')!;
    const locked = { x: sw.x, y: sw.y, w: 300, h: 60 };
    const plan = tidyLayout(page, items, [], SHEET, stencil, TIDY_DEFAULTS, { obstacles: [locked], notes: [item('note', 400, 60)] });
    for (const it of items) {
      const p = plan.positions.get(it.id)!;
      assert.ok(!(p.x < locked.x + locked.w && locked.x < p.x + it.w && p.y < locked.y + locked.h && locked.y < p.y + it.h), `${it.id} is not on the locked device`);
    }
    const note = plan.positions.get('note');
    assert.ok(note, 'the note is laid out too');
    assert.ok(note.y + 60 <= Math.min(...items.map((i) => plan.positions.get(i.id)!.y)), 'a note above the drawing stays above it');
  });

  it('lays out only what can be moved: not locked, not on a hidden or locked layer, not rack-only', () => {
    const page: Page = { id: 'pg', name: 'N', kind: 'network', edges: [], nodes: [
      dev('a', 'server'), dev('b', 'server', 0, 0, { layer: 'lk' }), dev('c', 'server', 0, 0, { layer: 'hid' }),
      dev('d', 'server', 0, 0, { locked: true }), dev('e', 'server', 0, 0, { showOn: 'rack' }),
    ] };
    const layers = [{ id: 'lk', name: 'Locked', visible: true, locked: true }, { id: 'hid', name: 'Hidden', visible: false }];
    assert.deepEqual(tidyDevices(page, layers).map((n) => n.id), ['a']);
    assert.deepEqual(fixedDevices(page, layers).map((n) => n.id), ['b', 'd'], 'what stays put and is drawn: kept clear of');
  });

  it('an icon cabled on its left keeps its name below (clear of the cable and its port tag)', () => {
    const page: Page = { id: 'pg', name: 'N', kind: 'network', nodes: [dev('bt', 'bt-adapter'), dev('hs', 'headset'), dev('lap', 'laptop')],
      edges: [cable('1', 'bt', 'BT', 'hs', 'BT', { cable: 'Bluetooth' })] };
    const r = tidyPrepare(page, stencil, TIDY_DEFAULTS, false);
    const side = (id: string) => (r.nodes.find((n) => n.id === id)!.data as { labelSide?: string }).labelSide;
    assert.equal(side('hs'), undefined);
    assert.equal(side('bt'), undefined);
    assert.equal(side('lap'), 'left', 'an icon cabled only at the top still has its name beside it');
  });
});

describe('Auto-arrange rows', () => {
  it('never straddle a page break and never land on a locked device', () => {
    const pos = new Map([['a', { x: 0, y: 760 }], ['b', { x: 200, y: 760 }], ['c', { x: 0, y: 960 }]]);
    const out = settleRows(pos, () => ({ w: 100, h: 80 }), { sheetH: 816 });
    assert.ok(out.get('a')!.y >= 816 && out.get('b')!.y === out.get('a')!.y, 'the row moves to the next sheet together');
    assert.ok(out.get('c')!.y - out.get('a')!.y >= 200, 'rows below move with it');
    const out2 = settleRows(new Map([['a', { x: 0, y: 100 }]]), () => ({ w: 100, h: 80 }), { sheetH: 816, obstacles: [{ x: 50, y: 120, w: 100, h: 60 }] });
    assert.ok(out2.get('a')!.y >= 180);
  });
});

describe('Colour by', () => {
  const project = (devices: AppNode[], edges: CableEdge[] = [], extra: Partial<Project> = {}): Project =>
    ({ id: 'p', name: 'P', activePageId: 'pg', createdAt: 0, updatedAt: 0, pages: [{ id: 'pg', name: 'N', kind: 'network', nodes: devices, edges }], ...extra }) as unknown as Project;

  it('gives 13 locations 13 colours', () => {
    const devs = Array.from({ length: 13 }, (_, i) => dev(`d${i}`, 'server', 0, 0, { location: `Room ${String.fromCharCode(65 + i)}` }));
    const c = displayColors(project(devs, [], { display: { deviceColor: 'location', cableColor: 'type', showLegend: true } }));
    assert.equal(new Set(c.deviceLegend.map((l) => l.color)).size, 13);
    assert.equal(new Set(distinctColors(60)).size, 60);
  });

  it('a VLAN\'s IP-plan colour is never given to another VLAN, and the legend lists only VLANs on the page', () => {
    const devs = [dev('a', 'server'), dev('b', 'server')];
    const edges = [cable('1', 'a', 'NIC1', 'b', 'NIC1', { vlan: '10' }), cable('2', 'a', 'NIC2', 'b', 'NIC2', { vlan: '20' })];
    const other = { id: 'pg2', name: 'Other', kind: 'network', nodes: [], edges: [cable('3', 'x', 'P', 'y', 'P', { vlan: '30' })] };
    const p = project(devs, edges, { vlans: [{ id: 'v', vlan: '20', name: 'Voice', subnet: '', gateway: '', color: '#2563eb' }], display: { deviceColor: 'none', cableColor: 'vlan', showLegend: true } } as Partial<Project>);
    p.pages.push(other as Page);
    const c = displayColors(p);
    const col = (v: string) => c.cable({ cable: 'Cat6', vlan: v } as CableEdge['data']).color;
    assert.equal(col('20'), '#2563eb');
    assert.notEqual(col('10'), '#2563eb');
    assert.equal(new Set([col('10'), col('20'), col('30')]).size, 3);
    const legend = pageLegend(p, p.pages[0], stencil).find((g) => g.title === 'VLAN')!;
    assert.deepEqual(legend.items.map((i) => i.label), ['VLAN 10', 'VLAN 20 Voice']);
  });
});

describe('line jumps', () => {
  it('big hops keep clear of rounded corners and of each other', () => {
    const h = [{ x: 0, y: 100 }, { x: 0, y: 150 }, { x: 400, y: 150 }, { x: 400, y: 100 }];
    const vs = [100, 108, 116, 200, 390].map((x) => [{ x, y: 0 }, { x, y: 300 }]);
    const small = findJumps(h, vs).get(2)!;
    const big = findJumps(h, vs, 8, 18).get(2)!;
    assert.ok(!big.includes(390), 'no hop running into the corner');
    for (let i = 1; i < big.length; i++) assert.ok(Math.abs(big[i] - big[i - 1]) >= 16, 'hops never overlap');
    assert.ok(small.length >= big.length);
  });
});

describe('themes', () => {
  const S = () => useDiagram.getState();
  const load = () => {
    const pg = (id: string): Page => ({ id, name: id, kind: 'network', edges: [], nodes: [
      { id: `${id}-l`, type: 'measure', position: { x: 0, y: 0 }, data: { dx: 100, dy: 0, variant: 'line', color: '#374151' } } as AppNode,
      { id: `${id}-w`, type: 'measure', position: { x: 0, y: 0 }, data: { dx: 100, dy: 0, variant: 'wall', color: '#111111' } } as AppNode,
    ] });
    const p = { id: 'p1', name: 'T', activePageId: 'a', createdAt: 0, updatedAt: 0, racks: [], pages: [pg('a'), pg('b')], theme: 'office' } as unknown as Project;
    useDiagram.setState({ projects: { p1: p }, currentId: 'p1', past: [], future: [] });
  };
  const proj = () => S().projects.p1;
  const color = (pageId: string, id: string) => (proj().pages.find((x) => x.id === pageId)!.nodes.find((n) => n.id === id)!.data as { color?: string }).color;

  it('"this page" keeps the theme on this page; Line-tool lines take the theme\'s line colour', () => {
    load();
    S().applyTheme('ocean', false);
    assert.equal(proj().theme, 'office', 'the client\'s theme is unchanged');
    assert.equal(activePage(proj()).theme, 'ocean');
    assert.equal(proj().pages[1].theme, undefined);
    assert.equal(color('a', 'a-l'), '#0369a1');
    assert.equal(color('a', 'a-w'), '#111111', 'walls keep their colour');
    assert.equal(color('b', 'b-l'), '#374151', 'the other page is untouched');
    S().undo();
    assert.equal(activePage(proj()).theme, undefined);
    S().applyTheme('forest', true);
    assert.equal(proj().theme, 'forest');
    assert.ok(proj().pages.every((x) => x.theme === undefined));
    assert.equal(color('b', 'b-l'), '#047857');
  });
});

describe('command search', () => {
  it('finds themes and "apply theme to every page" among the extra commands', () => {
    const t = (label: string, title: string): Command => ({ where: 'design', tabLabel: 'Design', group: 'Themes', label, title, kind: 'button', disabled: false, run: () => {} });
    const all = [t('Sunset theme', 'Apply the theme to this page'), t('Sunset theme on every page', 'Apply the theme to every page'), t('Office theme', 'Apply the theme to this page')];
    assert.deepEqual(searchCommands(all, 'sunset').map((c) => c.label), ['Sunset theme', 'Sunset theme on every page']);
    assert.deepEqual(searchCommands(all, 'apply theme to every page').map((c) => c.label)[0], 'Sunset theme on every page');
  });
});
