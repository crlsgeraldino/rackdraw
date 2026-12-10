/** Current vs proposed: what is new / going, what each view hides, and quoting only the new work. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { billOfMaterials } from '../src/lib/bom';
import { cableChange, deviceChange, hiddenIn, onSiteFromCurrent, rackInScenario } from '../src/lib/scenario';
import { STENCIL_MAP } from '../src/lib/stencils';
import type { AppNode, CableEdge, Project, Rack } from '../src/lib/types';

const stencil = (id: string) => STENCIL_MAP[id];
const dev = (id: string, stencilId: string, status?: string): AppNode => ({ id, type: 'device', position: { x: 0, y: 0 }, data: { stencilId, name: id, ...(status ? { status } : {}) } }) as AppNode;
const cable = (id: string, a: string, ah: string, b: string, bh: string, data: Record<string, unknown> = {}): CableEdge =>
  ({ id, type: 'cable', source: a, sourceHandle: ah, target: b, targetHandle: bh, data: { cable: 'Cat6', ...data } }) as CableEdge;

test('planned is new, retired goes, and cables follow their devices unless marked', () => {
  const nodes = [dev('fw', 'firewall'), dev('new', 'switch-24-poe', 'planned'), dev('old', 'switch-24-poe', 'retired'), dev('srv', 'server')];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  assert.equal(deviceChange(byId.get('new')), 'new');
  assert.equal(deviceChange(byId.get('old')), 'remove');
  assert.equal(deviceChange(byId.get('fw')), undefined);
  assert.equal(cableChange(cable('a', 'fw', 'LAN', 'new', 'P1'), byId), 'new');
  assert.equal(cableChange(cable('b', 'fw', 'LAN', 'old', 'P1'), byId), 'remove');
  assert.equal(cableChange(cable('c', 'fw', 'LAN', 'srv', 'NIC1'), byId), undefined);
  assert.equal(cableChange(cable('d', 'fw', 'LAN', 'srv', 'NIC1', { change: 'new' }), byId), 'new');
  // Current hides what's new; Proposed hides what goes; Changes and As drawn hide nothing.
  assert.deepEqual([hiddenIn('current', 'new'), hiddenIn('current', 'remove'), hiddenIn('proposed', 'remove'), hiddenIn('proposed', 'new'), hiddenIn('changes', 'new'), hiddenIn(undefined, 'remove')],
    [true, false, true, false, false, false]);
});

test('quoting what is planned counts everything that stays as already on site', () => {
  const nodes = [dev('fw', 'firewall'), dev('sw1', 'switch-24-poe'), dev('sw2', 'switch-24-poe', 'planned'), dev('old', 'switch-24-poe', 'retired')];
  const p = { id: 'p', name: 'P', activePageId: 'pg', createdAt: 0, updatedAt: 0, pages: [{ id: 'pg', name: 'N', kind: 'network', nodes, edges: [cable('a', 'fw', 'LAN', 'sw1', 'P1'), cable('b', 'fw', 'HA', 'sw2', 'P1'), cable('c', 'fw', 'X1', 'old', 'P1')] }] } as unknown as Project;
  const on = onSiteFromCurrent(p, stencil);
  const rows = billOfMaterials(p, stencil).sections.flatMap((s) => s.rows);
  const sw = rows.find((r) => /24/.test(r.item) && /switch/i.test(r.item))!;
  // Three 24-port switches drawn: one stays (on site), one is new, one goes. The one that goes is never ordered,
  // so the bill has two and the quote (bill less what's on site) one.
  assert.equal(sw.qty, 2);
  assert.equal(on[sw.key], 1);
  // The cable to the retired switch isn't ordered either: only the two to switches that stay or are new.
  const runs = rows.find((r) => /cat6/i.test(r.item))!;
  assert.equal(runs.qty, 2);
  const fw = rows.find((r) => /firewall/i.test(r.item))!;
  assert.equal(on[fw.key], fw.qty);
});

test('a rack in each scenario: what is hidden goes with its power cords, and Changes names what is new / going', () => {
  const nodes = [dev('sw', 'switch-24-poe'), dev('new', 'switch-24-poe', 'planned'), dev('old', 'switch-24-poe', 'retired'), dev('pdu', 'pdu')];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const item = (id: string, u: number) => ({ id: `i-${id}`, kind: 'device', u, height: 1, nodeId: id, depth: 'full' });
  const rack = {
    id: 'r', name: 'Rack', units: 12, items: [item('sw', 1), item('new', 2), item('old', 3), item('pdu', 4), { id: 'blank', kind: 'blank', u: 5, height: 1, depth: 'full' }],
    power: [{ id: 'p1', from: 'i-new', inlet: 'PSU', to: 'i-pdu', outlet: 1 }, { id: 'p2', from: 'i-old', inlet: 'PSU', to: 'i-pdu', outlet: 2 }, { id: 'p3', from: 'i-sw', inlet: 'PSU', to: 'i-pdu', outlet: 3 }],
  } as unknown as Rack;
  const ids = (r: Rack) => r.items.map((it) => it.id);
  assert.equal(rackInScenario(rack, byId, undefined).rack, rack);
  const cur = rackInScenario(rack, byId, 'current');
  assert.deepEqual(ids(cur.rack), ['i-sw', 'i-old', 'i-pdu', 'blank']);
  assert.deepEqual(cur.rack.power?.map((c) => c.id), ['p2', 'p3']);
  assert.equal(cur.cableHidden(cable('c', 'sw', 'P1', 'new', 'P1')), true);
  assert.equal(cur.cableHidden(cable('c', 'sw', 'P1', 'old', 'P1')), false);
  const pro = rackInScenario(rack, byId, 'proposed');
  assert.deepEqual(ids(pro.rack), ['i-sw', 'i-new', 'i-pdu', 'blank']);
  assert.deepEqual(pro.rack.power?.map((c) => c.id), ['p1', 'p3']);
  const chg = rackInScenario(rack, byId, 'changes');
  assert.equal(chg.rack, rack);
  assert.deepEqual([...chg.changes], [['i-new', 'new'], ['i-old', 'remove']]);
});
