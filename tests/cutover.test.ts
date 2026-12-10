/*
 * 1.25: the cutover plan from Current vs Proposed.
 */
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { cutoverPlan, rollbackSteps } from '../src/lib/cutover';
import { STENCIL_MAP } from '../src/lib/stencils';
import type { CableEdge, DeviceNode, Project, Rack } from '../src/lib/types';

const st = (id: string) => STENCIL_MAP[id];
const dev = (id: string, stencilId: string, extra: Record<string, unknown> = {}): DeviceNode =>
  ({ id, type: 'device', position: { x: 0, y: 0 }, data: { stencilId, name: id, ...extra } }) as DeviceNode;
let k = 0;
const cab = (a: string, ah: string, b: string, bh: string, data: Record<string, unknown> = {}): CableEdge =>
  ({ id: `e${k++}`, type: 'cable', source: a, sourceHandle: ah, target: b, targetHandle: bh, data: { cable: 'Cat6', ...data } }) as CableEdge;

describe('cutover plan', () => {
  // The old switch goes, a new one comes: patch panel port 7's cord moves; the PC's cable is new; the printer's goes.
  const p = (): Project => ({
    id: 'p', name: 'Acme', site: 'HQ', activePageId: 'pg', createdAt: 0, updatedAt: 0,
    contacts: [{ id: 'c', name: 'Dana', role: 'Office manager' }],
    access: { hours: 'Mon–Fri 8–6' },
    racks: [{
      id: 'r', name: 'Rack 1', units: 24,
      items: [
        { id: 'i-new', kind: 'device', nodeId: 'new', u: 20, height: 1, depth: 'full' },
        { id: 'i-old', kind: 'device', nodeId: 'old', u: 18, height: 1, depth: 'full' },
        { id: 'pdu', kind: 'pdu', u: 2, height: 1, depth: 'rear', label: 'PDU A' },
      ],
      power: [{ id: 'pc', from: 'i-new', inlet: 'PSU', to: 'pdu', outlet: 3 }],
    } as Rack],
    pages: [{
      id: 'pg', name: 'Network', kind: 'network',
      nodes: [
        dev('fw', 'firewall', { name: 'FW01' }), dev('old', 'switch-24-poe', { name: 'Old switch', status: 'retired', serial: 'X1' }),
        dev('new', 'switch-24-poe', { name: 'New switch', status: 'planned', model: 'USW-24' }), dev('pp', 'patch-panel-24', { name: 'Panel A' }),
        dev('pc', 'workstation', { name: 'Front desk', ip: '10.0.0.20' }), dev('prn', 'printer', { name: 'Printer' }),
      ],
      edges: [
        cab('pp', 'PP7', 'old', 'P14'), cab('pp', 'PP7', 'new', 'P3', { label: 'C-07' }),
        cab('fw', 'LAN', 'old', 'P24'), cab('fw', 'LAN', 'new', 'P24'),
        cab('pc', 'NIC', 'pp', 'PP8', { change: 'new', label: 'C-08', length: '40 ft' }),
        cab('prn', 'NIC', 'pp', 'PP9', { change: 'remove' }),
      ],
    }],
  }) as unknown as Project;

  it('pairs a removed and a new cable at one port into a move, patch panel first', () => {
    const plan = cutoverPlan(p(), st);
    assert.deepEqual(plan.counts, { install: 1, move: 2, connect: 1, disconnect: 1, remove: 1 });
    const moves = plan.steps.filter((s) => s.section === 'move').map((s) => s.text);
    assert.ok(moves.includes('At Panel A port 7: move the cable from Old switch port 14 to New switch port 3'), moves.join('\n'));
    assert.ok(moves.some((m) => m.startsWith('At FW01')), moves.join('\n'));
  });

  it('mounts with power cords, then connects, disconnects, removes and checks', () => {
    const plan = cutoverPlan(p(), st);
    const install = plan.steps.find((s) => s.section === 'install')!;
    assert.equal(install.text, 'Mount New switch (USW-24)');
    assert.equal(install.where, 'Rack 1 U20');
    assert.match(install.detail, /Power: .*PDU A.* outlet 3/);
    assert.equal(plan.steps.find((s) => s.section === 'connect')!.detail, 'Cat6 · 40 ft · label C-08');
    assert.match(plan.steps.find((s) => s.section === 'remove')!.detail, /Serial X1/);
    const prep = plan.steps.filter((s) => s.section === 'prep').map((s) => s.text);
    assert.ok(prep.some((t) => t.includes('Back up the configuration of') && t.includes('FW01')), prep.join('\n'));
    assert.ok(prep.some((t) => t.includes('Dana')));
    assert.ok(prep.includes('Print 2 cable labels (Data → Labels)'));
    const checks = plan.steps.filter((s) => s.section === 'verify').map((s) => s.text);
    assert.ok(checks.includes('Front desk is online') && checks.includes('New switch is online'));
    // Order of sections as a tech works.
    const order = [...new Set(plan.steps.map((s) => s.section))];
    assert.deepEqual(order, ['prep', 'install', 'move', 'connect', 'disconnect', 'remove', 'verify']);
    const back = rollbackSteps(plan);
    assert.match(back[0].undo, /Put Old switch back/);
    assert.match(back[back.length - 1].undo, /Remove New switch/);
  });

  it('nothing planned: no steps', () => {
    const q = p();
    q.pages[0].nodes = q.pages[0].nodes.map((n) => ({ ...n, data: { ...n.data, status: undefined } })) as DeviceNode[];
    q.pages[0].edges = q.pages[0].edges.map((e) => ({ ...e, data: { ...e.data!, change: undefined } }));
    const plan = cutoverPlan(q, st);
    assert.ok(plan.steps.every((s) => s.section === 'prep'));
  });
});
