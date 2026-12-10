/*
 * 1.25: failure impact and single points of failure.
 */
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { failureImpact, singlePoints } from '../src/lib/impact';
import { STENCIL_MAP } from '../src/lib/stencils';
import type { CableEdge, DeviceNode, Project, Rack } from '../src/lib/types';

const st = (id: string) => STENCIL_MAP[id];
const dev = (id: string, stencilId: string, extra: Record<string, unknown> = {}): DeviceNode =>
  ({ id, type: 'device', position: { x: 0, y: 0 }, data: { stencilId, name: id, ...extra } }) as DeviceNode;
let k = 0;
const cab = (a: string, b: string, data: Record<string, unknown> = {}): CableEdge =>
  ({ id: `e${k++}`, type: 'cable', source: a, target: b, data: { cable: 'Cat6', ...data } }) as CableEdge;
const project = (nodes: DeviceNode[], edges: CableEdge[], racks: Rack[] = []): Project =>
  ({ id: 'p', name: 'T', activePageId: 'pg', createdAt: 0, updatedAt: 0, racks, pages: [{ id: 'pg', name: 'N', kind: 'network', nodes, edges }] }) as unknown as Project;

// Internet → FW → core → (sw1 → pc1, ap1), (sw2 → pc2); sw2 also uplinks to fw directly (a second path).
const net = () => project(
  [dev('inet', 'internet'), dev('fw', 'firewall'), dev('core', 'switch-core-24sfp', { name: 'Core' }), dev('sw1', 'switch-24-poe'), dev('sw2', 'switch-24-poe'),
    dev('pc1', 'workstation'), dev('ap1', 'access-point'), dev('pc2', 'workstation'), dev('old', 'workstation', { status: 'retired' }), dev('pp', 'patch-panel-24'), dev('pc3', 'workstation')],
  [cab('inet', 'fw'), cab('fw', 'core'), cab('core', 'sw1'), cab('core', 'sw2'), cab('fw', 'sw2'), cab('sw1', 'pc1'), cab('sw1', 'ap1'), cab('sw2', 'pc2'), cab('sw1', 'old'),
    cab('sw1', 'pp'), cab('pp', 'pc3'), cab('core', 'pc1', { cable: 'Console' })],
);

describe('failure impact', () => {
  it('a switch takes down what hangs off it, through patch panels', () => {
    const i = failureImpact(net(), { nodeId: 'sw1' }, st);
    assert.deepEqual(i.down.map((h) => h.id), ['ap1', 'pc1', 'pc3']);
    assert.ok(i.down.every((h) => h.why === 'network'));
    assert.match(i.down[0].detail, /Internet/);
  });

  it('a second path keeps a device up, on its backup', () => {
    const i = failureImpact(net(), { nodeId: 'core' }, st);
    assert.deepEqual(i.down.map((h) => h.id), ['ap1', 'pc1', 'pc3', 'sw1']);
    assert.deepEqual(i.backup.map((h) => h.id), ['sw2']);
  });

  it('the only firewall takes everything down; retired gear and console cables do not count', () => {
    const i = failureImpact(net(), { nodeId: 'fw' }, st);
    assert.equal(i.down.length, 7);
    assert.ok(!i.down.some((h) => h.id === 'old' || h.id === 'pp'));
  });

  it('power: a PDU fed by a UPS, dual supplies on two PDUs', () => {
    const p = net();
    p.racks = [{
      id: 'r', name: 'Rack 1', units: 42, items: [
        { id: 'ups', kind: 'device', nodeId: 'upsdev', u: 1, height: 2, depth: 'full' },
        { id: 'pa', kind: 'pdu', u: 3, height: 1, depth: 'rear', label: 'PDU A' },
        { id: 'pb', kind: 'pdu', u: 4, height: 1, depth: 'rear', label: 'PDU B' },
        { id: 'icore', kind: 'device', nodeId: 'core', u: 10, height: 1, depth: 'full' },
        { id: 'isw1', kind: 'device', nodeId: 'sw1', u: 11, height: 1, depth: 'full' },
      ],
      power: [
        { id: 'c1', from: 'pa', inlet: 'IN', to: 'ups', outlet: 1 },
        { id: 'c2', from: 'icore', inlet: 'PSU1', to: 'pa', outlet: 1 },
        { id: 'c3', from: 'icore', inlet: 'PSU2', to: 'pb', outlet: 1 },
        { id: 'c4', from: 'isw1', inlet: 'PSU', to: 'pa', outlet: 2 },
      ],
    } as Rack];
    p.pages[0].nodes.push(dev('upsdev', 'ups'));
    const a = failureImpact(p, { rackId: 'r', itemId: 'pa' }, st);
    assert.equal(a.name, 'PDU A (U3) in Rack 1');
    assert.deepEqual(a.down.map((h) => [h.id, h.why]), [['ap1', 'network'], ['pc1', 'network'], ['pc3', 'network'], ['sw1', 'power']]);
    assert.deepEqual(a.backup.map((h) => h.id), ['core']);
    // The UPS feeds PDU A: losing it is losing PDU A too.
    const u = failureImpact(p, { nodeId: 'upsdev' }, st);
    assert.ok(u.down.some((h) => h.id === 'sw1' && h.why === 'power'));
    const sp = singlePoints(p, st);
    assert.equal(sp[0].name, 'fw');
    assert.ok(sp.some((x) => x.name === 'PDU A (U3) in Rack 1'));
    assert.ok(!sp.some((x) => x.name === 'pc1'), 'an end device takes nothing down');
  });
});

describe('failure impact: the way out', () => {
  it('a microwave link, a remote user and a cloud service are not ways out', () => {
    const p = project(
      [dev('inet', 'internet'), dev('m', 'modem'), dev('fw', 'firewall'), dev('swA', 'switch-24-poe'), dev('mwA', 'microwave'), dev('mwB', 'microwave'), dev('swB', 'switch-24-poe'),
        dev('pcB', 'workstation'), dev('ru', 'remote-user'), dev('cs', 'cloud-service'), dev('srv', 'server-1u')],
      [cab('inet', 'm'), cab('m', 'fw'), cab('fw', 'swA'), cab('swA', 'mwA'), cab('mwA', 'mwB'), cab('mwB', 'swB'), cab('swB', 'pcB'), cab('ru', 'fw'), cab('cs', 'srv'), cab('srv', 'swA')],
    );
    const fw = failureImpact(p, { nodeId: 'fw' }, st).down.map((h) => h.id);
    for (const id of ['swA', 'swB', 'pcB', 'srv']) assert.ok(fw.includes(id), `${id} in ${fw}`);
    assert.ok(!fw.includes('ru') && !fw.includes('cs'), 'clouds and remote users are not listed as going down');
    assert.ok(failureImpact(p, { nodeId: 'swA' }, st).down.some((h) => h.id === 'pcB'));
    assert.ok(failureImpact(p, { nodeId: 'm' }, st).down.length > 0);
  });

  it('with no Internet drawn, a load balancer inside is not a way out; a branch on its own has its own', () => {
    const p = project(
      [dev('fw', 'firewall'), dev('sw', 'switch-24-poe'), dev('lb', 'load-balancer'), dev('s1', 'server-1u'), dev('fwB', 'firewall'), dev('swB', 'switch-24-poe'), dev('pcB', 'workstation')],
      [cab('fw', 'sw'), cab('sw', 'lb'), cab('lb', 's1'), cab('fwB', 'swB'), cab('swB', 'pcB')],
    );
    assert.ok(failureImpact(p, { nodeId: 'fw' }, st).down.some((h) => h.id === 's1'));
    assert.deepEqual(failureImpact(p, { nodeId: 'swB' }, st).down.map((h) => h.id), ['pcB']);
  });

  it('an offline second modem is no backup; a port label saying "mgmt" does not hide an uplink', () => {
    const p = project(
      [dev('inet', 'internet'), dev('m1', 'modem'), dev('m2', 'modem', { status: 'offline' }), dev('fw', 'firewall'), dev('sw', 'switch-24-poe'), dev('pc', 'workstation')],
      [cab('inet', 'm1'), cab('inet', 'm2'), cab('m1', 'fw'), cab('m2', 'fw'), cab('fw', 'sw'), cab('sw', 'pc')],
    );
    (p.pages[0].nodes[4].data as Record<string, unknown>).ports = { P1: { label: 'Trunk incl. mgmt VLAN' } };
    p.pages[0].edges[4].targetHandle = 'P1';
    assert.ok(failureImpact(p, { nodeId: 'm1' }, st).down.some((h) => h.id === 'pc'));
    assert.ok(singlePoints(p, st).some((x) => 'nodeId' in x.ref && x.ref.nodeId === 'fw'));
  });

  it('power: PDUs with the same id in two racks are two PDUs; PDUs plugged into each other feed nothing', () => {
    const p = net();
    const rack = (id: string, node: string): Rack => ({
      id, name: id, units: 42, items: [{ id: 'p1', kind: 'pdu', u: 3, height: 1, depth: 'rear', label: 'PDU A' }, { id: 'd', kind: 'device', nodeId: node, u: 10, height: 1, depth: 'full' }],
      power: [{ id: 'c', from: 'd', inlet: 'PSU', to: 'p1', outlet: 1 }],
    } as Rack);
    p.racks = [rack('r1', 'sw1'), rack('r2', 'sw2')];
    const i = failureImpact(p, { rackId: 'r1', itemId: 'p1' }, st);
    assert.ok(i.down.some((h) => h.id === 'sw1') && !i.down.some((h) => h.id === 'sw2'), i.down.map((h) => h.id).join());
    assert.equal(i.name, 'PDU A (U3) in r1');
    const q = net();
    q.racks = [{ id: 'r', name: 'R', units: 42, items: [
      { id: 'l1', kind: 'pdu', u: 3, height: 1, depth: 'rear', label: 'L1' }, { id: 'l2', kind: 'pdu', u: 4, height: 1, depth: 'rear', label: 'L2' },
      { id: 'd', kind: 'device', nodeId: 'sw1', u: 10, height: 1, depth: 'full' }],
    power: [{ id: 'a', from: 'l1', inlet: 'IN', to: 'l2', outlet: 1 }, { id: 'b', from: 'l2', inlet: 'IN', to: 'l1', outlet: 1 }, { id: 'c', from: 'd', inlet: 'PSU', to: 'l1', outlet: 2 }] } as Rack];
    assert.ok(!failureImpact(q, { rackId: 'r', itemId: 'l2' }, st).down.some((h) => h.id === 'sw1'));
  });

  it('a device the scenario hides is still named', () => {
    assert.equal(failureImpact(net(), { nodeId: 'old' }, st).name, 'old');
  });

  it('off-page connectors and a device repeated on two pages join the pages', () => {
    const shape = (id: string, link: string, text = 'To floor 2') => ({ id, type: 'shape', position: { x: 0, y: 0 }, data: { kind: 'offpage', link, text } });
    const p = project([dev('inet', 'internet'), dev('fw', 'firewall'), dev('core', 'switch-core-24sfp', { name: 'Core' })], [cab('inet', 'fw'), cab('fw', 'core')]);
    p.pages[0].nodes.push(shape('o1', 'page:pg2') as unknown as DeviceNode);
    p.pages[0].edges.push(cab('core', 'o1'));
    p.pages.push({ id: 'pg2', name: 'Floor 2', kind: 'network', nodes: [shape('o2', 'page:pg', 'To floor 2') as unknown as DeviceNode, dev('sw2', 'switch-24-poe'), dev('pc2', 'workstation')], edges: [cab('o2', 'sw2'), cab('sw2', 'pc2')] } as Project['pages'][0]);
    // The detail page repeats "Core" and is joined to the main page by a connector pair: the same switch.
    p.pages[0].nodes.push({ ...shape('o5', 'page:pg3', 'Detail'), data: { kind: 'offpage', link: 'page:pg3', text: '', pair: 'o6' } } as unknown as DeviceNode);
    p.pages.push({ id: 'pg3', name: 'Detail', kind: 'network', nodes: [dev('core2', 'switch-core-24sfp', { name: 'Core' }), dev('sw3', 'switch-24-poe'),
      { ...shape('o6', 'page:pg', ''), data: { kind: 'offpage', link: 'page:pg', text: '', pair: 'o5' } } as unknown as DeviceNode], edges: [cab('core2', 'sw3')] } as Project['pages'][0]);
    const i = failureImpact(p, { nodeId: 'core' }, st);
    assert.deepEqual(i.down.map((h) => h.id).sort(), ['pc2', 'sw2', 'sw3'].sort());
    // Listed once, not once per page.
    assert.equal(singlePoints(p, st).filter((x) => x.name === 'Core').length, 1);
  });

  it('an HA sync link is not a way out; planned or offline gear changes nothing', () => {
    const p = project([dev('inet', 'internet'), dev('fw', 'firewall'), dev('fw2', 'firewall', { status: 'offline' }), dev('sw', 'switch-24-poe')],
      [cab('inet', 'fw'), cab('fw', 'sw'), cab('fw2', 'sw', { role: 'ha' })]);
    const i = failureImpact(p, { nodeId: 'fw' }, st);
    assert.deepEqual(i.down.map((h) => h.id), ['sw']);
    const off = failureImpact(p, { nodeId: 'fw2' }, st);
    assert.equal(off.hidden, 'offline');
    assert.equal(off.down.length, 0);
  });

  it('two sites with the same names are two networks', () => {
    const site = (pg: string, x: string) => ({ id: pg, name: pg, kind: 'network', nodes: [dev(`i${x}`, 'internet'), dev(`f${x}`, 'firewall', { name: 'Firewall' }), dev(`s${x}`, 'switch-24-poe', { name: 'Switch' }), dev(`c${x}`, 'workstation')],
      edges: [cab(`i${x}`, `f${x}`), cab(`f${x}`, `s${x}`), cab(`s${x}`, `c${x}`)] });
    const p = { ...project([], []), pages: [site('A', 'a'), site('B', 'b')] } as unknown as Project;
    assert.deepEqual(failureImpact(p, { nodeId: 'fa' }, st).down.map((h) => h.id).sort(), ['ca', 'sa']);
    assert.equal(singlePoints(p, st).filter((x) => x.name === 'Firewall').length, 2);
  });

  it('a patch panel is a port-to-port path, not a hub', () => {
    const port = (a: string, ah: string, b: string, bh: string) => ({ ...cab(a, b), sourceHandle: ah, targetHandle: bh });
    // core1 → panel port 1 → access switch; core2 → panel port 2 → another switch. The panel doesn't join them.
    const p = project([dev('inet', 'internet'), dev('fw', 'firewall'), dev('c1', 'switch-core-24sfp'), dev('c2', 'switch-core-24sfp'), dev('pp', 'patch-panel-24'), dev('a1', 'switch-24-poe'), dev('a2', 'switch-24-poe')],
      [cab('inet', 'fw'), cab('fw', 'c1'), cab('fw', 'c2'), port('c1', 'X1', 'pp', 'P1'), port('pp', 'P1', 'a1', 'X1'), port('c2', 'X1', 'pp', 'P2'), port('pp', 'P2', 'a2', 'X1')]);
    assert.deepEqual(failureImpact(p, { nodeId: 'c1' }, st).down.map((h) => h.id), ['a1']);
    assert.deepEqual(failureImpact(p, { nodeId: 'c1' }, st).backup.map((h) => h.id), []);
    assert.deepEqual(failureImpact(p, { nodeId: 'pp' }, st).down.map((h) => h.id).sort(), ['a1', 'a2']);
  });

  it('edge devices in series, a vendor firewall as the way out, LTE backup, VPN and UPS cards', () => {
    // Router LAN to firewall LAN is a path, not an HA pair.
    const a = project([dev('inet', 'internet'), dev('rt', 'router'), dev('fw', 'firewall'), dev('sw', 'switch-24-poe'), dev('pc', 'workstation')],
      [cab('inet', 'rt'), { ...cab('rt', 'fw'), sourceHandle: 'LAN', targetHandle: 'LAN' }, cab('fw', 'sw'), cab('sw', 'pc')]);
    assert.deepEqual(failureImpact(a, { nodeId: 'rt' }, st).down.map((h) => h.id).sort(), ['fw', 'pc', 'sw']);
    // No modem or Internet drawn: the SonicWall is the way out, the core going down doesn't take it down.
    const b = project([dev('fw', 'sonicwall-tz570-670'), dev('core', 'switch-core-24sfp'), dev('srv', 'server-1u'), dev('ups', 'ups')],
      [cab('fw', 'core'), cab('core', 'srv'), { ...cab('ups', 'core'), sourceHandle: 'NMC' }]);
    const bi = failureImpact(b, { nodeId: 'core' }, st);
    assert.deepEqual(bi.down.map((h) => h.id), ['srv'], 'the UPS only loses its network card');
    // A modem and an LTE router: the modem failing leaves the firewall on its backup.
    const c = project([dev('m', 'modem'), dev('lte', 'lte-router'), dev('fw', 'firewall'), dev('sw', 'switch-24-poe')],
      [cab('m', 'fw'), cab('lte', 'fw'), cab('fw', 'sw')]);
    assert.equal(failureImpact(c, { nodeId: 'm' }, st).down.length, 0);
    // A VPN tunnel is no second path: it rides the branch's circuit.
    const d = project([dev('mb', 'modem'), dev('fwb', 'firewall'), dev('fwa', 'firewall'), dev('sw', 'switch-24-poe')],
      [cab('mb', 'fwb'), cab('fwb', 'fwa', { cable: 'VPN' }), cab('fwb', 'sw')]);
    assert.deepEqual(failureImpact(d, { nodeId: 'mb' }, st).down.map((h) => h.id).sort(), ['fwb', 'sw']);
  });

  it('planned gear is no backup in the default view; a lab of two is no single point', () => {
    const p = project([dev('inet', 'internet'), dev('fw1', 'firewall'), dev('fw2', 'firewall', { status: 'planned' }), dev('sw', 'switch-24-poe')],
      [cab('inet', 'fw1'), cab('inet', 'fw2'), cab('fw1', 'sw'), cab('fw2', 'sw')]);
    assert.deepEqual(failureImpact(p, { nodeId: 'fw1' }, st).down.map((h) => h.id), ['sw']);
    assert.deepEqual(failureImpact(p, { nodeId: 'fw1' }, st, 'proposed').down.map((h) => h.id), []);
    const lab = project([dev('s', 'server-1u'), dev('w', 'workstation')], [cab('s', 'w')]);
    assert.equal(singlePoints(lab, st).length, 0);
  });

  it('power: a PDU on an offline UPS feeds nothing; a device in two racks is listed once; two "Rack 1"s are told apart', () => {
    const p = net();
    p.pages[0].nodes.push(dev('ups1', 'ups', { status: 'offline' }));
    const rk = (id: string, items: Rack['items'], power: Rack['power']): Rack => ({ id, name: 'Rack 1', units: 42, items, power } as Rack);
    p.racks = [
      rk('r1', [{ id: 'u', kind: 'device', nodeId: 'ups1', u: 1, height: 2, depth: 'full' }, { id: 'pa', kind: 'pdu', u: 3, height: 1, depth: 'rear', label: 'PDU A' }, { id: 'd', kind: 'device', nodeId: 'sw1', u: 10, height: 1, depth: 'full' }],
        [{ id: 'c1', from: 'pa', inlet: 'IN', to: 'u', outlet: 1 }, { id: 'c2', from: 'd', inlet: 'PSU', to: 'pa', outlet: 1 }]),
      rk('r2', [{ id: 'pa', kind: 'pdu', u: 3, height: 1, depth: 'rear', label: 'PDU A' }, { id: 'd', kind: 'device', nodeId: 'sw2', u: 10, height: 1, depth: 'full' }],
        [{ id: 'c3', from: 'd', inlet: 'PSU', to: 'pa', outlet: 1 }]),
    ];
    // PDU A in r1 has no power (its UPS is off): failing it changes nothing.
    assert.equal(failureImpact(p, { rackId: 'r1', itemId: 'pa' }, st).down.length, 0);
    const names = singlePoints(p, st).filter((x) => !('nodeId' in x.ref)).map((x) => x.name);
    assert.equal(new Set(names).size, names.length, names.join());
    const two = failureImpact(p, { rackId: 'r2', itemId: 'pa' }, st);
    assert.ok(two.name.endsWith('in Rack 1'));
  });

  it('a 1:1 swap (old firewall retired, new one planned) keeps the single points in the default view', () => {
    const p = project([dev('inet', 'internet'), dev('modem', 'modem', { name: 'Modem' }), dev('old', 'firewall', { name: 'Old FW', status: 'retired' }),
      dev('new', 'firewall', { name: 'New FW', status: 'planned' }), dev('core', 'switch-core-24sfp', { name: 'Core' }), dev('sw', 'switch-24-poe'), dev('pc', 'workstation'), dev('pc2', 'workstation')],
    [cab('inet', 'modem'), cab('modem', 'old'), cab('old', 'core'), cab('modem', 'new'), cab('new', 'core'), cab('core', 'sw'), cab('sw', 'pc'), cab('core', 'pc2')]);
    for (const sc of [undefined, 'changes', 'current'] as const) {
      const names = singlePoints(p, st, sc).map((x) => x.name);
      assert.ok(names.includes('Modem') && names.includes('Old FW'), `${sc}: ${names.join()}`);
      assert.ok(failureImpact(p, { nodeId: 'modem' }, st, sc).down.length >= 4, String(sc));
    }
    const prop = singlePoints(p, st, 'proposed').map((x) => x.name);
    assert.ok(prop.includes('New FW') && !prop.includes('Old FW'), prop.join());
  });
});

