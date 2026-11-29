/** A page's legend lists the line styles and colours actually used on that page, and nothing else. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { pageLegend } from '../src/lib/pageLegend';
import { STENCIL_MAP } from '../src/lib/stencils';
import type { AppNode, CableEdge, Page, Project } from '../src/lib/types';

const stencil = (id: string) => STENCIL_MAP[id];
const dev = (id: string, stencilId: string, extra: Record<string, unknown> = {}): AppNode => ({ id, type: 'device', position: { x: 0, y: 0 }, data: { stencilId, name: id, ...extra } }) as AppNode;
const cable = (id: string, a: string, b: string, data: Record<string, unknown>): CableEdge => ({ id, type: 'cable', source: a, sourceHandle: 'P1', target: b, targetHandle: 'NIC1', data }) as CableEdge;
const page = (nodes: AppNode[], edges: CableEdge[] = [], extra: Partial<Page> = {}): Page => ({ id: 'pg', name: 'N', kind: 'network', nodes, edges, ...extra });
const project = (pages: Page[], extra: Partial<Project> = {}): Project => ({ id: 'p', name: 'P', activePageId: pages[0].id, createdAt: 0, updatedAt: 0, pages, ...extra }) as Project;

test('cable types on this page, in the cable styles (dashes kept)', () => {
  const pg = page([dev('sw', 'switch-24-poe'), dev('a', 'server'), dev('b', 'access-point')], [cable('1', 'sw', 'a', { cable: 'Fiber' }), cable('2', 'sw', 'b', { cable: 'Wireless' })]);
  const other = page([dev('x', 'server'), dev('y', 'server')], [cable('3', 'x', 'y', { cable: 'Coax' })], { id: 'pg2' });
  const g = pageLegend(project([pg, other]), pg, stencil);
  assert.deepEqual(g.map((x) => x.title), ['Cables']);
  assert.deepEqual(g[0].items.map((i) => i.label), ['Fiber', 'Wireless']); // not Coax, which is on another page
  assert.ok(g[0].items.find((i) => i.label === 'Wireless')!.dash);
});

test('cables by VLAN show the VLANs used, with their plan names; planned devices get a key', () => {
  const pg = page([dev('sw', 'switch-24-poe'), dev('a', 'server', { status: 'planned' })], [cable('1', 'sw', 'a', { cable: 'Cat6', vlan: '10' })]);
  const p = project([pg], { display: { deviceColor: 'none', cableColor: 'vlan', showLegend: true }, vlans: [{ id: 'v', vlan: '10', name: 'Staff' }] });
  const g = pageLegend(p, pg, stencil);
  assert.deepEqual(g.map((x) => x.title), ['VLAN', 'Status']);
  assert.equal(g[0].items[0].label, 'VLAN 10 Staff');
  assert.equal(g[1].items[0].kind, 'outline');
});

test('a Logical network page lists its zones and link kinds', () => {
  const net = page([dev('modem', 'modem'), dev('fw', 'firewall', { ip: '10.0.1.1' }), dev('pc', 'workstation', { ip: '10.0.10.5' })]);
  const lg: Page = { id: 'lg', name: 'Logical', kind: 'logical', nodes: [], edges: [] };
  const p = project([net, lg], { vlans: [{ id: 'v1', vlan: '1', name: 'Management', subnet: '10.0.1.0/24' }, { id: 'v10', vlan: '10', name: 'Guest Wi-Fi', subnet: '10.0.10.0/24' }] });
  const g = pageLegend(p, lg, stencil);
  assert.deepEqual(g.map((x) => x.title), ['Zones', 'Links']);
  assert.deepEqual(g[0].items.map((i) => i.label), ['Management', 'Guest']);
  assert.deepEqual(g[1].items.map((i) => i.label), ['Internet / WAN', 'Gateway for the network']);
});
