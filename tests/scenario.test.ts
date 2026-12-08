/** Current vs proposed: what is new / going, what each view hides, and quoting only the new work. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { billOfMaterials } from '../src/lib/bom';
import { cableChange, deviceChange, hiddenIn, onSiteFromCurrent } from '../src/lib/scenario';
import { STENCIL_MAP } from '../src/lib/stencils';
import type { AppNode, CableEdge, Project } from '../src/lib/types';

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
  const p = { id: 'p', name: 'P', activePageId: 'pg', createdAt: 0, updatedAt: 0, pages: [{ id: 'pg', name: 'N', kind: 'network', nodes, edges: [cable('a', 'fw', 'LAN', 'sw1', 'P1'), cable('b', 'fw', 'HA', 'sw2', 'P1')] }] } as unknown as Project;
  const on = onSiteFromCurrent(p, stencil);
  const rows = billOfMaterials(p, stencil).sections.flatMap((s) => s.rows);
  const sw = rows.find((r) => /24/.test(r.item) && /switch/i.test(r.item))!;
  // Three 24-port switches drawn: one stays (on site), one is new, one goes (not counted as on site).
  assert.equal(sw.qty, 3);
  assert.equal(on[sw.key], 1);
  const fw = rows.find((r) => /firewall/i.test(r.item))!;
  assert.equal(on[fw.key], fw.qty);
});
