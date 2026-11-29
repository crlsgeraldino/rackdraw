/** The Logical network page: networks from the IP Plan / device IPs, who is in each, routers, zones, layout. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { guessZone, logicalLayout, logicalModel } from '../src/lib/logicalView';
import { STENCIL_MAP } from '../src/lib/stencils';
import type { AppNode, CableEdge, Project } from '../src/lib/types';

const stencil = (id: string) => STENCIL_MAP[id];
const dev = (id: string, stencilId: string, extra: Record<string, unknown> = {}): AppNode => ({ id, type: 'device', position: { x: 0, y: 0 }, data: { stencilId, name: id, ...extra } }) as AppNode;
const cable = (id: string, a: string, ah: string, b: string, bh: string): CableEdge => ({ id, type: 'cable', source: a, sourceHandle: ah, target: b, targetHandle: bh, data: { cable: 'Cat6' } }) as CableEdge;
const project = (nodes: AppNode[], edges: CableEdge[] = [], vlans?: Project['vlans']): Project =>
  ({ id: 'p', name: 'P', activePageId: 'pg', createdAt: 0, updatedAt: 0, vlans, pages: [{ id: 'pg', name: 'N', kind: 'network', nodes, edges }] }) as Project;

test('zones are guessed from VLAN names, and a zone set in the plan wins', () => {
  assert.equal(guessZone({ name: 'Guest Wi-Fi', vlan: '40' }), 'guest');
  assert.equal(guessZone({ name: 'Cameras', vlan: '30' }), 'iot');
  assert.equal(guessZone({ name: 'VoIP', vlan: '20' }), 'voice');
  assert.equal(guessZone({ name: 'Mgmt', vlan: '1' }), 'mgmt');
  assert.equal(guessZone({ name: 'Staff', vlan: '10' }), 'lan');
  assert.equal(guessZone({ name: 'Staff', vlan: '10', zone: 'dmz' }), 'dmz');
});

test('devices land in their network by IP, or by the VLAN of the switch port they are plugged into', () => {
  const p = project(
    [dev('isp', 'internet'), dev('modem', 'modem'), dev('fw', 'sonicwall-tz570-670', { ip: '10.0.1.1' }), dev('sw', 'switch-24-poe', { ip: '10.0.1.2', ports: { P5: { vlan: '20' } } }),
      dev('pc', 'workstation', { ip: '10.0.10.21' }), dev('phone', 'phone'), dev('loose', 'printer')],
    [cable('c1', 'sw', 'P5', 'phone', 'LAN')],
    [{ id: 'v1', vlan: '1', name: 'Management', subnet: '10.0.1.0/24', gateway: '10.0.1.1' },
      { id: 'v10', vlan: '10', name: 'Staff', subnet: '10.0.10.0/24', gateway: '10.0.10.1', dhcpStart: '10.0.10.100', dhcpEnd: '10.0.10.200' },
      { id: 'v20', vlan: '20', name: 'Voice', subnet: '10.0.20.0/24' }],
  );
  const m = logicalModel(p, stencil);
  const members = (key: string) => m.subnets.find((s) => s.key === key)!.members.map((x) => x.id);
  assert.deepEqual(m.internet.map((x) => x.id), ['isp', 'modem']); // the cloud first
  assert.deepEqual(m.routers.map((x) => x.id), ['fw']);
  assert.deepEqual(members('v1'), ['sw']);
  assert.deepEqual(members('v10'), ['pc']);
  assert.deepEqual(members('v20'), ['phone']);
  assert.equal(m.subnets.find((s) => s.key === 'v10')!.dhcp, '.100–.200');
  // The only router is every network's gateway.
  assert.deepEqual(m.routers[0].links.map((l) => l.subnet).sort(), ['v1', 'v10', 'v20']);
});

test('without an IP Plan, networks come from the private /24s of the device IPs', () => {
  const m = logicalModel(project([dev('a', 'server', { ip: '192.168.5.10' }), dev('b', 'nas', { ip: '192.168.5.20' }), dev('c', 'printer', { ip: '8.8.8.8' })]), stencil);
  assert.deepEqual(m.subnets.map((s) => [s.cidr, s.members.length, s.inferred]), [['192.168.5.0/24', 2, true]]);
});

test('layout: ISP side above the routers, routers above the networks, zones side by side without overlapping', () => {
  const p = project(
    [dev('modem', 'modem'), dev('fw', 'firewall', { ip: '10.0.1.1' }), dev('pc', 'workstation', { ip: '10.0.10.5' }), dev('cam', 'camera', { ip: '10.0.30.5' })],
    [],
    [{ id: 'v1', vlan: '1', name: 'Management', subnet: '10.0.1.0/24' }, { id: 'v10', vlan: '10', name: 'Staff', subnet: '10.0.10.0/24' }, { id: 'v30', vlan: '30', name: 'Cameras', subnet: '10.0.30.0/24' }],
  );
  const lay = logicalLayout(logicalModel(p, stencil));
  const dy = (id: string) => lay.devices.find((d) => d.id === id)!.box.y;
  assert.ok(dy('modem') < dy('fw'));
  for (const z of lay.zones) assert.ok(z.box.y > dy('fw'), `${z.id} is below the firewall`);
  for (const a of lay.zones) for (const b of lay.zones) {
    if (a === b) continue;
    assert.ok(a.box.x + a.box.w <= b.box.x || b.box.x + b.box.w <= a.box.x || a.box.y + a.box.h <= b.box.y || b.box.y + b.box.h <= a.box.y, `${a.id} and ${b.id} overlap`);
  }
  // Each network sits inside its zone.
  for (const s of lay.subnets) assert.ok(lay.zones.some((z) => s.box.x >= z.box.x && s.box.x + s.box.w <= z.box.x + z.box.w && s.box.y >= z.box.y));
  assert.ok(lay.links.some((l) => l.from === 'lv:dev:modem' && l.to === 'lv:dev:fw'));
  assert.equal(lay.links.filter((l) => l.from === 'lv:dev:fw').length, 3);
  // A dragged network keeps its place.
  const moved = logicalLayout(logicalModel(p, stencil), { 'lv:net:v10': { x: 5, y: 7 } });
  assert.deepEqual(moved.subnets.find((s) => s.key === 'v10')!.box.x, 5);
});
