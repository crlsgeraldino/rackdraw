/** 1.29.0: cable advice (type, jacket colour, cord length), device prices and install hours in the quote. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { billOfMaterials } from '../src/lib/bom';
import { adviseCable, cableAdvice, cordBetween, rackSpots } from '../src/lib/cableAdvice';
import { priceQuote } from '../src/lib/quote';
import { sanitizeProject } from '../src/lib/sanitize';
import { STENCIL_MAP } from '../src/lib/stencils';
import type { AppNode, CableEdge, Project, Rack } from '../src/lib/types';

const stencil = (id: string) => STENCIL_MAP[id];
const dev = (id: string, stencilId: string, extra: Record<string, unknown> = {}): AppNode =>
  ({ id, type: 'device', position: { x: 0, y: 0 }, data: { stencilId, name: id, ...extra } }) as AppNode;
const cable = (id: string, a: string, ah: string, b: string, bh: string, data: Record<string, unknown> = {}): CableEdge =>
  ({ id, type: 'cable', source: a, sourceHandle: ah, target: b, targetHandle: bh, data: { cable: 'Cat6', ...data } }) as CableEdge;
const project = (nodes: AppNode[], edges: CableEdge[], extra: Partial<Project> = {}): Project =>
  ({ id: 'p', name: 'P', activePageId: 'pg', createdAt: 0, updatedAt: 0, pages: [{ id: 'pg', name: 'N', kind: 'network', nodes, edges }], ...extra }) as Project;
const mount = (id: string, u: number, height = 1) => ({ id: `i-${id}`, kind: 'device', u, height, nodeId: id, depth: 'full' });
const rack = (items: ReturnType<typeof mount>[], id = 'r1'): Rack => ({ id, name: id, units: 42, items } as unknown as Rack);
const advise = (p: Project, e: CableEdge) => adviseCable(e, p.pages[0].nodes, stencil, rackSpots(p), p.cableColors);

test('cord length between two devices in one rack: rack units apart plus a foot, rounded up to a stock cord', () => {
  assert.equal(cordBetween(10.5, 11.5), 2); // 1.75 in + 12 in
  assert.equal(cordBetween(1, 20), 5); // 33 in + 12 in = 45 in: more than a 3 ft cord
  assert.equal(cordBetween(1, 41), 7);
  const nodes = [dev('sw', 'switch-24-poe'), dev('pp', 'patch-panel-24')];
  const e = cable('c', 'sw', 'P1', 'pp', 'P1');
  const p = project(nodes, [e], { racks: [rack([mount('sw', 10), mount('pp', 11)])] });
  assert.equal(advise(p, e).cordFt, 2);
  // A length written on the cable wins; in different racks there is no cord to work out.
  const e5 = cable('c', 'sw', 'P1', 'pp', 'P1', { length: '5 ft' });
  assert.equal(advise(project(nodes, [e5], { racks: p.racks }), e5).cordFt, undefined);
  const apart = project(nodes, [e], { racks: [rack([mount('sw', 10)]), rack([mount('pp', 11)], 'r2')] });
  assert.equal(advise(apart, e).cordFt, undefined);
});

test('cable type: too long for copper, 10G on Cat6, DAC between SFP ports in one rack, long DAC', () => {
  const nodes = [dev('a', 'switch-24-poe'), dev('b', 'switch-24-poe')];
  const at = (data: Record<string, unknown>, ah = 'P1', bh = 'P1', racks?: Rack[]) => {
    const e = cable('c', 'a', ah, 'b', bh, data);
    return advise(project(nodes, [e], { racks }), e);
  };
  assert.equal(at({ length: '120 m' }).type, 'Fiber MM');
  assert.equal(at({ length: '2000 ft' }).type, 'Fiber SM');
  assert.equal(at({ speed: '10G', length: '40 ft' }).type, 'Cat6a');
  assert.equal(at({ cable: 'Cat6a', speed: '10G', length: '40 ft' }).type, undefined);
  assert.equal(at({ speed: '1G', length: '40 ft' }).type, undefined);
  assert.equal(at({ speed: '10G' }, 'SFP1', 'SFP1', [rack([mount('a', 10), mount('b', 12)])]).type, 'DAC');
  assert.equal(at({ cable: 'DAC', length: '10 m' }).type, 'Fiber MM');
  // Not physical cables (a wireless link, a VPN): no advice.
  assert.deepEqual(at({ cable: 'Wireless' }), {});
});

test('jacket colour: by what the cable does, the client\'s own scheme, fiber by type, one chosen on the cable', () => {
  const nodes = [dev('sw', 'switch-24-poe'), dev('ap', 'access-point'), dev('pc', 'workstation'), dev('fw', 'firewall'), dev('rt', 'router')];
  const p = project(nodes, []);
  assert.equal(advise(p, cable('1', 'sw', 'P1', 'ap', 'ETH')).jacket, 'yellow');
  assert.equal(advise(p, cable('2', 'sw', 'P2', 'pc', 'NIC')).jacket, 'blue');
  assert.equal(advise(p, cable('3', 'sw', 'P3', 'pc', 'NIC', { cable: 'Fiber SM' })).jacket, 'yellow');
  assert.equal(advise(p, cable('4', 'sw', 'P3', 'pc', 'NIC', { cable: 'Fiber MM' })).jacket, 'aqua');
  assert.equal(advise(p, cable('5', 'sw', 'P2', 'pc', 'NIC', { jacket: 'orange' })).jacket, 'orange');
  const own = project(nodes, [], { cableColors: { data: 'gray' } });
  assert.equal(advise(own, cable('6', 'sw', 'P2', 'pc', 'NIC')).jacket, 'gray');
});

test('the Bill of Materials names cords and bulk cable by colour, and one price covers every colour', () => {
  const nodes = [dev('sw', 'switch-24-poe'), dev('pp', 'patch-panel-24'), dev('ap', 'access-point'), dev('pc', 'workstation')];
  const edges = [cable('c1', 'sw', 'P1', 'pp', 'P1'), cable('c2', 'sw', 'P2', 'pp', 'P2'), cable('d1', 'pp', 'P1', 'ap', 'ETH', { length: '120 ft' }), cable('d2', 'pp', 'P2', 'pc', 'NIC', { length: '80 ft' })];
  const p = project(nodes, edges, { racks: [rack([mount('sw', 10), mount('pp', 11)])] });
  const b = billOfMaterials(p, stencil);
  const rows = b.sections.flatMap((s) => s.rows);
  const cord = rows.find((r) => r.key.startsWith('cord|'))!;
  assert.match(cord.item, /, blue$/);
  assert.equal(cord.detail, '2 ft');
  assert.equal(cord.qty, 2);
  const bulk = rows.filter((r) => r.key.startsWith('bulk|'));
  assert.deepEqual(bulk.map((r) => r.item.split(', ').pop()).sort(), ['blue', 'yellow']);
  // The price book is keyed without the colour: one price for blue and yellow cable.
  assert.ok(bulk.every((r) => r.priceKey === 'bulk|Cat6 cable (bulk, plenum / riser)'));
  const q = priceQuote(b.sections, b.work, { [bulk[0].priceKey!]: 0.5, [cord.priceKey!]: 4 });
  assert.equal(q.lines.filter((l) => l.key.startsWith('bulk|')).every((l) => l.price === 0.5), true);
  assert.equal(q.lines.find((l) => l.key.startsWith('cord|'))!.price, 4);
});

test('a device\'s own price is its own line; its own install hours replace the hours per device', () => {
  const nodes = [dev('a', 'switch-24-poe', { model: 'X1' }), dev('b', 'switch-24-poe', { model: 'X1', price: 999, installHours: 3 }), dev('c', 'switch-24-poe', { model: 'X1' })];
  const b = billOfMaterials(project(nodes, []), stencil);
  const eq = b.sections.flatMap((s) => s.rows).filter((r) => r.key.startsWith('eq|'));
  assert.equal(eq.length, 2);
  const own = eq.find((r) => r.price === 999)!;
  assert.equal(own.qty, 1);
  const book = eq.find((r) => r.price === undefined)!;
  assert.equal(book.qty, 2);
  assert.equal(own.priceKey, book.key);
  assert.equal(b.work.rackDevices, 2);
  assert.equal(b.work.deviceHours, 3);
  const q = priceQuote(b.sections, b.work, { [book.key]: 500 }, { laborRate: 100 });
  assert.equal(q.materials, 999 + 1000);
  assert.equal(q.labor.find((l) => l.key === 'deviceHours')!.hours, 3);
});

test('Cable advice lists what to change; sanitize keeps the new fields only when valid', () => {
  const nodes = [dev('sw', 'switch-24-poe'), dev('pp', 'patch-panel-24')];
  const p = project(nodes, [cable('c', 'sw', 'P1', 'pp', 'P1', { speed: '10G', length: '3 ft' })], { racks: [rack([mount('sw', 10), mount('pp', 11)])] });
  const [row] = cableAdvice(p, stencil);
  assert.deepEqual(row.patch, { cable: 'Cat6a' });
  assert.equal(row.advice.jacket, 'blue');
  const raw = JSON.parse(JSON.stringify(project([dev('a', 'switch-24-poe', { price: 'lots', installHours: 2 })], [], { cableColors: { data: 'gray', poe: 'pink', nope: 'red' } as never })));
  raw.pages[0].edges = [];
  const { project: clean } = sanitizeProject(raw);
  const d = clean.pages[0].nodes[0].data as { price?: number; installHours?: number };
  assert.equal(d.price, undefined);
  assert.equal(d.installHours, 2);
  assert.deepEqual(clean.cableColors, { data: 'gray' });
});
