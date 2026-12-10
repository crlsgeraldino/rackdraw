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
