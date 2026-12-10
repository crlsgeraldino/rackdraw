/*
 * 1.25: the cutover plan from Current vs Proposed.
 */
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { CUTOVER_ORDER, cutoverPlan, rollbackSteps } from '../src/lib/cutover';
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
    assert.match(plan.steps.find((s) => s.section === 'remove')!.detail, /serial X1/);
    const prep = plan.steps.filter((s) => s.section === 'prep').map((s) => s.text);
    assert.ok(prep.some((t) => t.includes('Back up the configuration of') && t.includes('FW01')), prep.join('\n'));
    assert.ok(prep.some((t) => t.includes('Dana')));
    assert.ok(prep.includes('Print 2 cable labels (Data → Labels)'));
    const checks = plan.steps.filter((s) => s.section === 'verify').map((s) => s.text);
    assert.ok(checks.includes('Front desk is online') && checks.includes('New switch is online'));
    // Order of sections as a tech works.
    const order = [...new Set(plan.steps.map((s) => s.section))];
    assert.deepEqual(order, ['prep', 'install', 'disconnect', 'move', 'connect', 'remove', 'verify']);
    assert.ok(prep.some((t) => t.includes('Back up the configuration of') && t.includes('Old switch')), 'the switch coming out is backed up too');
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

  it('a cable replaced in place comes out before the new one goes in; ports in number order; re-plugs into a new UPS', () => {
    const q = p();
    q.pages[0].edges.push(cab('pp', 'PP10', 'fw', 'HA', { change: 'remove' }), cab('pp', 'PP10', 'fw', 'HA', { change: 'new', cable: 'Cat6A' }));
    for (const port of ['PP12', 'PP2', 'PP11']) q.pages[0].edges.push(cab('pc', 'NIC', 'pp', port, { change: 'new' }));
    q.pages[0].nodes.push(dev('ups', 'ups-1u', { name: 'New UPS', status: 'planned' }), dev('srv', 'server-1u', { name: 'File server' }));
    q.racks![0].items.push({ id: 'i-ups', kind: 'device', nodeId: 'ups', u: 1, height: 1, depth: 'full' }, { id: 'i-srv', kind: 'device', nodeId: 'srv', u: 10, height: 1, depth: 'full' });
    q.racks![0].power!.push({ id: 'c2', from: 'i-srv', inlet: 'PSU', to: 'i-ups', outlet: 2 });
    const plan = cutoverPlan(q, st);
    const texts = plan.steps.map((s) => s.text);
    const out = texts.findIndex((t) => t.startsWith('Disconnect') && t.includes('port 10'));
    const inn = texts.findIndex((t) => t.startsWith('Connect') && t.includes('port 10'));
    assert.ok(out >= 0 && inn > out, texts.join('\n'));
    const ports = plan.steps.filter((s) => s.section === 'connect' && s.text.startsWith('Connect Front desk')).map((s) => s.text.match(/port (\d+)/)![1]);
    assert.deepEqual(ports, ['2', '8', '11', '12']);
    assert.ok(texts.some((t) => t.startsWith('Re-plug File server') && t.includes('outlet 2')), texts.join('\n'));
  });

  it('a swap says to unplug both first; two new cables on one port are flagged', () => {
    const q = p();
    q.pages[0].nodes.push(dev('sw', 'switch-24-poe', { name: 'Access SW' }));
    q.pages[0].edges.push(cab('pp', 'PP1', 'sw', 'P1', { change: 'remove' }), cab('pp', 'PP2', 'sw', 'P2', { change: 'remove' }),
      cab('pp', 'PP1', 'sw', 'P2', { change: 'new' }), cab('pp', 'PP2', 'sw', 'P1', { change: 'new' }),
      cab('pc', 'NIC', 'fw', 'HA', { change: 'new' }), cab('prn', 'NIC', 'fw', 'HA', { change: 'new' }));
    const plan = cutoverPlan(q, st);
    const swaps = plan.steps.filter((s) => s.section === 'move' && /unplug them all first/.test(s.detail));
    assert.equal(swaps.length, 2, plan.steps.map((s) => `${s.text} | ${s.detail}`).join('\n'));
    assert.ok(plan.steps.some((s) => s.section === 'prep' && /more cables than the port takes on .*FW01 HA/.test(s.text)), plan.steps.map((s) => s.text).join('\n'));
  });

  const bare = (nodes: DeviceNode[], edges: CableEdge[], racks: Rack[] = []): Project =>
    ({ id: 'p', name: 'J', activePageId: 'pg', createdAt: 0, updatedAt: 0, racks, pages: [{ id: 'pg', name: 'Network', kind: 'network', nodes, edges }] }) as unknown as Project;

  it('a three-way rotation is flagged once each; a chain is put in order with no note', () => {
    const sw = dev('sw', 'switch-24-poe', { name: 'SW' }), pp = dev('pp', 'patch-panel-24', { name: 'PP' });
    const rot = cutoverPlan(bare([sw, pp], [
      cab('pp', 'PP1', 'sw', 'P1', { change: 'remove' }), cab('pp', 'PP1', 'sw', 'P2', { change: 'new' }),
      cab('pp', 'PP2', 'sw', 'P2', { change: 'remove' }), cab('pp', 'PP2', 'sw', 'P3', { change: 'new' }),
      cab('pp', 'PP3', 'sw', 'P3', { change: 'remove' }), cab('pp', 'PP3', 'sw', 'P1', { change: 'new' }),
    ]), st);
    assert.equal(rot.steps.filter((x) => /These 3 cables/.test(x.detail)).length, 3);
    const chain = cutoverPlan(bare([sw, pp], [
      cab('pp', 'PP1', 'sw', 'P1', { change: 'remove' }), cab('pp', 'PP1', 'sw', 'P2', { change: 'new' }),
      cab('pp', 'PP2', 'sw', 'P2', { change: 'remove' }), cab('pp', 'PP2', 'sw', 'P3', { change: 'new' }),
    ]), st);
    const moves = chain.steps.filter((x) => x.section === 'move');
    assert.deepEqual(moves.map((x) => x.text), ['At PP port 2: move the cable from SW port 2 to SW port 3', 'At PP port 1: move the cable from SW port 1 to SW port 2']);
    assert.ok(moves.every((x) => !/unplug/.test(x.detail)));
    // Two separate swaps: each pair is its own loop.
    const two = cutoverPlan(bare([sw, pp], [
      cab('pp', 'PP1', 'sw', 'P1', { change: 'remove' }), cab('pp', 'PP1', 'sw', 'P2', { change: 'new' }),
      cab('pp', 'PP2', 'sw', 'P2', { change: 'remove' }), cab('pp', 'PP2', 'sw', 'P1', { change: 'new' }),
      cab('pp', 'PP11', 'sw', 'P11', { change: 'remove' }), cab('pp', 'PP11', 'sw', 'P12', { change: 'new' }),
      cab('pp', 'PP12', 'sw', 'P12', { change: 'remove' }), cab('pp', 'PP12', 'sw', 'P11', { change: 'new' }),
    ]), st);
    assert.equal(two.steps.filter((x) => /These 2 cables/.test(x.detail)).length, 4, two.steps.map((x) => x.detail).join('\n'));
  });

  it("a panel's punch-down and patch cord aren't one move; unnamed look-alikes are told apart; reversed duplicates count", () => {
    const q = bare([dev('pp', 'patch-panel-24', { name: 'PP' }), dev('old', 'switch-24-poe', { name: 'Old', status: 'retired' }), dev('pc', 'workstation', { name: 'New PC', status: 'planned' }),
      dev('a1', 'access-point', { name: '', status: 'planned', location: 'Lobby' }), dev('a2', 'access-point', { name: '', status: 'planned', location: 'Hall' }), dev('sw', 'switch-24-poe', { name: 'SW' })], [
      cab('pp', 'PP7', 'old', 'P7', { change: 'remove' }), cab('pc', 'NIC', 'pp', 'PP7', { change: 'new' }),
      cab('sw', 'P5', 'a1', 'ETH', { change: 'new' }), cab('a1', 'ETH', 'sw', 'P5', { change: 'new' }), cab('sw', 'P6', 'a2', 'ETH', { change: 'new' }),
    ]);
    const plan = cutoverPlan(q, st);
    assert.ok(!plan.steps.some((x) => x.section === 'move'), plan.steps.map((x) => x.text).join('\n'));
    const names = plan.steps.filter((x) => x.section === 'install').map((x) => x.text);
    assert.equal(new Set(names).size, names.length, names.join(' | '));
    assert.ok(plan.steps.some((x) => /1 new cable is drawn twice/.test(x.text)));
    assert.equal(plan.steps.filter((x) => /^Connect .*SW port 5/.test(x.text)).length, 1);
  });

  it('a new cable on a port a staying cable uses is flagged; staying gear on a retired UPS is warned about; single-supply re-plugs say so', () => {
    const q = bare([dev('sw', 'switch-24-poe', { name: 'SW' }), dev('prn', 'printer', { name: 'Printer' }), dev('pc', 'workstation', { name: 'PC', status: 'planned' }),
      dev('oldups', 'ups', { name: 'Old UPS', status: 'retired' }), dev('newups', 'ups', { name: 'New UPS', status: 'planned' }), dev('srv', 'server-1u', { name: 'Srv' })],
    [cab('prn', 'NIC', 'sw', 'P5'), cab('pc', 'NIC', 'sw', 'P5', { change: 'new' })],
    [{ id: 'r', name: 'R1', units: 42, items: [
      { id: 'u1', kind: 'device', nodeId: 'oldups', u: 1, height: 2, depth: 'full' }, { id: 'u2', kind: 'device', nodeId: 'newups', u: 3, height: 2, depth: 'full' },
      { id: 'is', kind: 'device', nodeId: 'srv', u: 10, height: 1, depth: 'full' }, { id: 'iw', kind: 'device', nodeId: 'sw', u: 12, height: 1, depth: 'full' }],
    power: [{ id: 'c1', from: 'is', inlet: 'PSU', to: 'u1', outlet: 1 }, { id: 'c2', from: 'is', inlet: 'PSU', to: 'u2', outlet: 1 }, { id: 'c3', from: 'iw', inlet: 'PSU', to: 'u1', outlet: 2 }] } as Rack]);
    const plan = cutoverPlan(q, st);
    const t = plan.steps.map((x) => `${x.text} | ${x.detail} | ${x.undo}`).join('\n');
    assert.match(t, /more cables than the port takes on SW port 5/);
    assert.match(t, /Check the power first: SW .* plugged into equipment that comes out/);
    assert.match(t, /Re-plug Srv .*one power supply: it goes off/);
    assert.match(t, /back into Old UPS outlet 1/);
    assert.match(t, /Remove Old UPS .*Still powers SW/);
    // Steps come in working order: the power check is step 1, before any install.
    const order = plan.steps.map((x) => CUTOVER_ORDER.indexOf(x.section));
    assert.deepEqual(order, [...order].sort((a, b) => a - b));
  });

  it('a 1,000-port refresh is planned quickly', () => {
    const nodes = [dev('old', 'switch-48', { name: 'Old', status: 'retired' }), dev('new', 'switch-48', { name: 'New', status: 'planned' })];
    const edges: CableEdge[] = [];
    for (let i = 0; i < 1000; i++) {
      nodes.push(dev(`pp${i}`, 'patch-panel-24', { name: `PP${i}` }));
      edges.push(cab(`pp${i}`, 'PP1', 'old', `P${(i % 48) + 1}`, { change: 'remove' }), cab(`pp${i}`, 'PP1', 'new', `P${(i % 48) + 1}`, { change: 'new' }));
    }
    const t0 = performance.now();
    const plan = cutoverPlan(bare(nodes, edges), st);
    assert.equal(plan.counts.move, 1000);
    assert.ok(performance.now() - t0 < 1500, `${Math.round(performance.now() - t0)} ms`);
  });
});

