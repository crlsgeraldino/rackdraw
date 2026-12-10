/*
 * The 1.23 audit: power cords that loop, chained PDU loads, switch configs that can't be steered by names, files and
 * pastes that can't break a client, duplicated pages, the IP and VLAN checks, the lengths and dates both readers
 * agree on, and undo steps only for fields that really change something.
 */
import { strict as assert } from 'node:assert';
import { beforeEach, describe, it } from 'node:test';
import { checkProject } from '../src/lib/check';
import { subnetUsage } from '../src/lib/ipam';
import { parseLength } from '../src/lib/units';
import { powerLoads } from '../src/lib/powerCords';
import { activePage } from '../src/lib/project';
import { sanitizeClip, sanitizeProject } from '../src/lib/sanitize';
import { STENCIL_MAP } from '../src/lib/stencils';
import { switchConfig } from '../src/lib/switchConfig';
import type { AppNode, CableEdge, DeviceNode, Project, Rack, RackItem } from '../src/lib/types';
import { useDiagram } from '../src/store/useDiagramStore';

const st = (id: string) => STENCIL_MAP[id];
const dev = (id: string, stencilId: string, extra: Record<string, unknown> = {}): DeviceNode =>
  ({ id, type: 'device', position: { x: 0, y: 0 }, data: { stencilId, name: id, ...extra } }) as DeviceNode;
const item = (id: string, u: number, extra: Partial<RackItem> = {}): RackItem => ({ id, kind: 'device', nodeId: id, u, height: 1, depth: 'full', ...extra });
const pdu = (id: string, u: number): RackItem => ({ id, kind: 'pdu', label: id, u, height: 1, depth: 'rear' });
const project = (nodes: AppNode[], extra: Partial<Project> = {}, edges: CableEdge[] = []): Project =>
  ({ id: 'p', name: 'T', activePageId: 'pg', createdAt: 0, updatedAt: 0, pages: [{ id: 'pg', name: 'N', kind: 'network', nodes, edges }], ...extra }) as unknown as Project;

describe('power cords', () => {
  const nodes = [dev('srv', 'server'), dev('ups', 'ups', { ups: { capacityW: 3000 } })];
  const devices = new Map(nodes.map((n) => [n.id, n]));
  const watts = (id: string) => (id === 'srv' ? 500 : 0);

  it('a loop of PDUs feeding each other ends instead of hanging', () => {
    const r: Rack = { id: 'r', name: 'R', units: 12, items: [item('srv', 5), pdu('A', 1), pdu('B', 2)], power: [
      { id: '1', from: 'A', inlet: 'IN', to: 'B', outlet: 1 },
      { id: '2', from: 'B', inlet: 'IN', to: 'A', outlet: 1 },
      { id: '3', from: 'srv', inlet: 'PSU1', to: 'A', outlet: 2 },
    ] };
    const { sources } = powerLoads(r, devices, st, watts);
    assert.ok(sources.every((s) => Number.isFinite(s.loadW)));
  });

  it('a UPS feeding a PDU feeding a PDU carries the load once', () => {
    const r: Rack = { id: 'r', name: 'R', units: 12, items: [item('srv', 8), item('ups', 2, { height: 2 }), pdu('A', 1), pdu('B', 4)], power: [
      { id: '1', from: 'A', inlet: 'IN', to: 'ups', outlet: 1 },
      { id: '2', from: 'B', inlet: 'IN', to: 'A', outlet: 1 },
      { id: '3', from: 'srv', inlet: 'PSU1', to: 'B', outlet: 1 },
      { id: '4', from: 'srv', inlet: 'PSU2', to: 'B', outlet: 2 },
    ] };
    const by = Object.fromEntries(powerLoads(r, devices, st, watts).sources.map((s) => [s.itemId, s.loadW]));
    assert.equal(by.B, 500);
    assert.equal(by.A, 500);
    assert.equal(by.ups, 500);
  });
});

describe('switch configuration', () => {
  it('names and IP-plan text cannot add commands', () => {
    const sw = dev('sw', 'switch-24-poe', { name: 'SW\nusername evil privilege 15', ip: '10.0.99.5' });
    const p = project([sw], { name: 'Acme\u2028enable secret x', vlans: [{ id: 'm', vlan: '99; reload', name: 'Mgmt', subnet: '10.0.99.0/24', gateway: '10.0.99.1\nreload' }] } as Partial<Project>);
    const text = switchConfig(p, sw, st, { style: 'ios', date: '2026-12-09' });
    const lines = text.split(/\r?\n|\u2028|\u2029/);
    assert.ok(!lines.some((l) => /^\s*(username|enable|reload)\b/.test(l)), text);
    assert.ok(!text.includes('ip default-gateway 10.0.99.1'), 'a gateway with extra text is left out');
  });
});

describe('files and pastes', () => {
  it('keeps node ids unique across pages and drops cables that cross to another page', () => {
    const raw = {
      id: 'p', name: 'T', activePageId: 'a',
      pages: [
        { id: 'a', name: 'A', kind: 'network', nodes: [dev('x', 'server'), dev('y', 'server')], edges: [{ id: 'e1', source: 'x', target: 'y' }] },
        { id: 'a', name: 'B', kind: 'network', nodes: [dev('x', 'server'), dev('z', 'server')], edges: [{ id: 'e2', source: 'z', target: 'y' }] },
      ],
    };
    const { project: p } = sanitizeProject(raw);
    const ids = p.pages.flatMap((pg) => pg.nodes.map((n) => n.id));
    assert.equal(new Set(ids).size, ids.length);
    assert.equal(new Set(p.pages.map((pg) => pg.id)).size, p.pages.length);
    assert.deepEqual(p.pages[1].edges, []);
  });

  it('repairs a bad drawing scale and racks that mount a device twice', () => {
    const raw = project([dev('s', 'server')], {
      racks: [{ id: 'r', name: 'R', units: 42, items: [item('s', 10), { ...item('s', 20), id: 's2' }], power: [{ id: 'c', from: 's2', inlet: 'PSU', to: 'gone', outlet: 1 }] }],
    } as Partial<Project>);
    (raw.pages[0] as unknown as Record<string, unknown>).scale = { perPx: -1, unit: 'ft' };
    const { project: p } = sanitizeProject(JSON.parse(JSON.stringify(raw)));
    assert.equal(p.pages[0].scale, undefined);
    assert.equal(p.racks![0].items.length, 1);
    assert.deepEqual(p.racks![0].power ?? [], []);
  });

  it('a paste that is not a diagram is refused', () => {
    assert.equal(sanitizeClip('hello'), null);
    const ok = sanitizeClip({ nodes: [dev('a', 'server')], edges: [{ id: 'e', source: 'a', target: 'missing' }] });
    assert.ok(ok);
    assert.equal(ok!.nodes.length, 1);
    assert.equal(ok!.edges.length, 0);
  });
});

describe('IP and VLAN checks', () => {
  it('an IP written on a port that another device uses is a duplicate', () => {
    const p = project([dev('fw', 'firewall', { ports: { X0: { ip: '10.0.0.1' } } }), dev('srv', 'server', { ip: '10.0.0.1' })]);
    assert.ok(checkProject(p, st).some((x) => x.rule === 'Duplicate IP' && /port .*10\.0\.0\.1 is also used by srv/.test(x.message)));
  });

  it('Next free skips addresses written on ports, and the network address is not counted as used', () => {
    const p = project([dev('fw', 'firewall', { ports: { X0: { ip: '10.0.0.1' } } }), dev('bad', 'server', { ip: '10.0.0.0' })], {
      vlans: [{ id: 'v', vlan: '1', name: 'LAN', subnet: '10.0.0.0/24' }],
    } as Partial<Project>);
    const [u] = subnetUsage(p);
    assert.equal(u.next, '10.0.0.2');
    assert.equal(u.used, 0);
  });

  it('VLAN lists written differently are the same', () => {
    const sw = dev('sw', 'switch-24-poe', { ports: { P1: { vlan: '10,20' } } });
    const sw2 = dev('sw2', 'switch-24-poe', { ports: { P1: { vlan: 'VLAN 20, 10' } } });
    const p = project([sw, sw2], {}, [{ id: 'c', source: 'sw', sourceHandle: 'P1', target: 'sw2', targetHandle: 'P1', data: { cable: 'Cat6' } } as CableEdge]);
    assert.ok(!checkProject(p, st).some((x) => x.rule === 'VLAN mismatch'));
  });
});

describe('lengths', () => {
  it('reads thousands separators and decimal commas like the cable lengths do', () => {
    assert.deepEqual(parseLength('1,200 ft'), { value: 1200, unit: 'ft' });
    assert.deepEqual(parseLength('1,5 m'), { value: 1.5, unit: 'm' });
  });
});

describe('undo steps from fields', () => {
  const S = () => useDiagram.getState();
  beforeEach(() => {
    const p = project([dev('a', 'server')], { racks: [], layers: [] } as Partial<Project>);
    useDiagram.setState({ projects: { p: p }, currentId: 'p', past: [], future: [] });
  });

  it('clicking into a field and leaving makes no step and keeps Redo', () => {
    S().snapshot();
    S().updateNodeData('a', { name: 'b' });
    S().undo();
    assert.equal(S().future.length, 1);
    S().armSnapshot();
    assert.equal(S().past.length, 0);
    assert.equal(S().future.length, 1);
  });

  it('the first change made in the field makes one step', () => {
    S().armSnapshot();
    S().updateNodeData('a', { name: 'b' });
    S().updateNodeData('a', { name: 'bc' });
    assert.equal(S().past.length, 1);
    S().undo();
    assert.equal((activePage(S().projects.p).nodes[0] as DeviceNode).data.name, 'a');
  });
});
