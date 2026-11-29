/** Link speed (line weight), link bundles (LAG) and HA pairs / stacks / clusters. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { linkBundles, linkSpeed, parseSpeed, redundancyGroups } from '../src/lib/redundancy';
import { tidyLayout, TIDY_DEFAULTS, type TidyItem } from '../src/lib/tidy';
import { STENCIL_MAP } from '../src/lib/stencils';
import type { AppNode, CableEdge, Page } from '../src/lib/types';

const stencil = (id: string) => STENCIL_MAP[id];
const dev = (id: string, stencilId: string, extra: Record<string, unknown> = {}): AppNode => ({ id, type: 'device', position: { x: 0, y: 0 }, data: { stencilId, name: id, ...extra } }) as AppNode;
const cable = (id: string, a: string, ah: string, b: string, bh: string, data: Record<string, unknown> = {}): CableEdge =>
  ({ id, type: 'cable', source: a, sourceHandle: ah, target: b, targetHandle: bh, data: { cable: 'Cat6', ...data } }) as CableEdge;

test('speeds are read from text, set on the cable, or worked out from the ports', () => {
  assert.equal(parseSpeed('10 Gbps'), '10G');
  assert.equal(parseSpeed('2.5GbE'), '2.5G');
  assert.equal(parseSpeed('100 Mb'), '100M');
  assert.equal(parseSpeed('fast'), undefined);
  const nodes = [dev('fw', 'sonicwall-tz570-670'), dev('sw', 'switch-48-poe', { ports: { P1: { speed: '1G' } } }), dev('srv', 'server')];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  // A plain "SFP 1" on a switch sold as "… 4 SFP+": 10G.
  assert.equal(linkSpeed(cable('a', 'fw', 'X9', 'sw', 'SFP1'), byId, stencil), '10G');
  assert.equal(linkSpeed(cable('b', 'sw', 'P1', 'srv', 'NIC1'), byId, stencil), '1G'); // written on the port
  assert.equal(linkSpeed(cable('c', 'sw', 'P1', 'srv', 'NIC1', { speed: '25G' }), byId, stencil), '25G'); // the cable's own
  assert.equal(linkSpeed(cable('d', 'sw', 'P2', 'srv', 'NIC1'), byId, stencil), undefined);
});

test('two or more data cables between the same devices are a bundle; management and console ports are not', () => {
  const nodes = [dev('sw', 'switch-48-poe'), dev('srv', 'server'), dev('nas', 'nas')];
  const edges = [cable('1', 'sw', 'P1', 'srv', 'NIC1'), cable('2', 'srv', 'NIC2', 'sw', 'P2'), cable('3', 'sw', 'P3', 'srv', 'MGMT'), cable('4', 'sw', 'P4', 'nas', 'NIC1')];
  const b = linkBundles(nodes, edges, stencil);
  assert.equal(b.length, 1);
  assert.deepEqual(b[0].edges.sort(), ['1', '2']);
  assert.match(b[0].label, /^LAG 2×/);
});

test('HA pairs and stacks are found from their joining cable, chained, and marked groups win', () => {
  const nodes = [dev('fw1', 'firewall'), dev('fw2', 'firewall'), dev('s1', 'switch-48'), dev('s2', 'switch-48'), dev('s3', 'switch-48'), dev('srv', 'server')];
  const edges = [
    cable('h', 'fw1', 'HA', 'fw2', 'HA', { label: 'HA sync' }),
    cable('k1', 's1', 'SFP4', 's2', 'SFP3', { cable: 'DAC', label: 'Stack' }),
    cable('k2', 's2', 'SFP4', 's3', 'SFP3', { cable: 'DAC', label: 'Stack' }),
    cable('u', 's1', 'P1', 'srv', 'NIC1'),
  ];
  const g = redundancyGroups(nodes, edges, stencil);
  const ha = g.find((x) => x.kind === 'ha')!, stack = g.find((x) => x.kind === 'stack')!;
  assert.deepEqual(ha.members, ['fw1', 'fw2']);
  assert.deepEqual(stack.members, ['s1', 's2', 's3']);
  // A group marked by hand takes its members out of the found ones.
  const marked = redundancyGroups(nodes, edges, stencil, [{ id: 'm', kind: 'cluster', members: ['s1', 's2'] }]);
  assert.ok(marked.some((x) => x.id === 'm'));
  assert.ok(!marked.some((x) => x.auto && x.members.includes('s1')));
});

test('Tidy puts an HA pair side by side in one row', () => {
  const nodes = [dev('isp', 'internet'), dev('fw1', 'firewall'), dev('fw2', 'firewall'), dev('sw', 'switch-48')];
  const edges = [cable('a', 'isp', 'WAN', 'fw1', 'WAN'), cable('h', 'fw1', 'HA', 'fw2', 'HA', { label: 'HA sync' }), cable('b', 'fw1', 'LAN', 'sw', 'P1'), cable('c', 'fw2', 'LAN', 'sw', 'P2')];
  const page: Page = { id: 'pg', name: 'N', kind: 'network', nodes, edges };
  const items: TidyItem[] = nodes.map((n) => ({ id: n.id, w: 100, h: 60, category: n.id === 'isp' ? 'Internet' : n.id === 'sw' ? 'Switching' : 'Firewalls', name: n.id }));
  const { positions } = tidyLayout(page, items, [], { w: 1056, h: 816 }, stencil, TIDY_DEFAULTS);
  assert.equal(positions.get('fw1')!.y, positions.get('fw2')!.y);
});
