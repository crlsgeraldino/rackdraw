/** View → Focus: what is on a VLAN or subnet. */
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { carries, focusCss, focusOptions, focusSet } from '../src/lib/vlanFocus';
import type { AppNode, CableEdge, Project } from '../src/lib/types';

const dev = (id: string, ip?: string, ports?: Record<string, { vlan?: string }>) =>
  ({ id, type: 'device', position: { x: 0, y: 0 }, data: { stencilId: 'switch', name: id, ip, ports } }) as unknown as AppNode;
const cab = (id: string, source: string, target: string, vlan?: string, sourceHandle?: string) =>
  ({ id, source, target, sourceHandle, data: { cable: 'cat6', vlan } }) as unknown as CableEdge;
const plan = [
  { id: 'v10', vlan: '10', name: 'Users', subnet: '10.0.10.0/24' },
  { id: 'v20', vlan: '20', name: 'Voice', subnet: '10.0.20.0/24' },
  { id: 'mgmt', vlan: '', name: 'Management', subnet: '10.0.99.0/24' },
];

describe('focus on a network', () => {
  it('reads VLAN fields: single, lists, ranges, trunks', () => {
    assert.equal(carries('20', '20'), true);
    assert.equal(carries('10, 20,30', '20'), true);
    assert.equal(carries('10-30', '20'), true);
    assert.equal(carries('Trunk', '20'), true);
    assert.equal(carries('200', '20'), false);
    assert.equal(carries('', '20'), false);
  });
  it('lists the plan first, then VLANs only used on cables and ports', () => {
    const p = { vlans: plan, pages: [{ nodes: [dev('sw', undefined, { p1: { vlan: '30' } })], edges: [cab('c', 'a', 'b', '10,40')] }] } as unknown as Project;
    assert.deepEqual(focusOptions(p).map((o) => o.key), ['vlan:10', 'vlan:20', 'vlan:30', 'vlan:40', 'net:mgmt']);
    assert.equal(focusOptions(p)[0].label, 'VLAN 10 Users (10.0.10.0/24)');
  });
  it('a VLAN: its cables, what they plug into, ports on it and IPs in its subnet', () => {
    const nodes = [dev('sw'), dev('pc', '10.0.10.5'), dev('phone'), dev('cam', undefined, { eth: { vlan: '10' } }), dev('srv', '10.0.20.9')];
    const edges = [cab('a', 'sw', 'phone', '20'), cab('b', 'sw', 'pc'), cab('t', 'sw', 'srv', 'trunk')];
    const v20 = focusOptions({ vlans: plan, pages: [] } as unknown as Project).find((o) => o.key === 'vlan:20')!;
    const s = focusSet(nodes, edges, v20, plan);
    assert.deepEqual([...s.edges].sort(), ['a', 't']);
    assert.deepEqual([...s.nodes].sort(), ['phone', 'srv', 'sw']);
    const v10 = focusOptions({ vlans: plan, pages: [] } as unknown as Project).find((o) => o.key === 'vlan:10')!;
    assert.deepEqual([...focusSet(nodes, edges, v10, plan).nodes].sort(), ['cam', 'pc', 'srv', 'sw'], 'IP in subnet, port on the VLAN, trunk ends');
  });
  it('a subnet without a VLAN number: devices by IP', () => {
    const mgmt = focusOptions({ vlans: plan, pages: [] } as unknown as Project).find((o) => o.key === 'net:mgmt')!;
    const s = focusSet([dev('sw', '10.0.99.2'), dev('pc', '10.0.10.5')], [], mgmt, plan);
    assert.deepEqual([...s.nodes], ['sw']);
  });
  it('the stylesheet keeps the focused items and cable labels, and never fades an export', () => {
    const css = focusCss({ nodes: new Set(['n"1']), edges: new Set(['e1']) });
    assert.match(css, /opacity: 0\.12/);
    assert.ok(css.includes('[data-id="n\\"1"]'), 'ids are quoted');
    assert.ok(css.includes('[data-edge-label="e1"]'));
    for (const line of css.split('\n').filter(Boolean)) assert.match(line, /body:not\(\.nc-exporting\)/);
  });
});
