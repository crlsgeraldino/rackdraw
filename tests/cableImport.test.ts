/*
 * 1.25: cable schedules from contractors and switch exports, as the testers wrote them.
 */
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { autoMapCables, cableTypeOf, guessStencil, planCableImport, portRef, sizeSwitch } from '../src/lib/cableImport';
import { STENCIL_MAP } from '../src/lib/stencils';
import type { CableEdge, DeviceNode, Project, Rack } from '../src/lib/types';

const st = (id: string) => STENCIL_MAP[id];
const dev = (id: string, stencilId: string, extra: Record<string, unknown> = {}): DeviceNode =>
  ({ id, type: 'device', position: { x: 0, y: 0 }, data: { stencilId, name: id, ...extra } }) as DeviceNode;
const project = (pages: { id: string; nodes: DeviceNode[]; edges?: CableEdge[] }[], racks: Rack[] = []): Project =>
  ({ id: 'p', name: 'T', activePageId: pages[0].id, createdAt: 0, updatedAt: 0, racks, pages: pages.map((pg) => ({ name: pg.id, kind: 'network', edges: [], ...pg })) }) as unknown as Project;
const HEAD = ['From device', 'From port', 'To device', 'To port'];
const plan = (p: Project, rows: string[][], headers = HEAD) => {
  let n = 0;
  return planCableImport(p, { headers, rows }, autoMapCables(headers), st, { createMissing: true, newStencilId: 'workstation', activePageId: p.pages[0].id, newId: () => `n${n++}` });
};
const ends = (x: ReturnType<typeof plan>) => x.cables.map((c) => `${c.source}:${c.sourceHandle}>${c.target}:${c.targetHandle}`);

describe('cable schedules', () => {
  it('ports: zero padding, the word before the number, Junos, Dell OS10, ESXi, management, uplinks past the copper', () => {
    const p = project([{ id: 'pg', nodes: [dev('sw', 'switch-48-poe'), dev('pp', 'patch-panel-48'), dev('core', 'switch-core-24sfp'), dev('fw', 'sonicwall-tz570-670'), dev('srv', 'server'), dev('ph', 'phone')] }]);
    const x = plan(p, [['sw', 'Gi1/0/07', 'pp', 'A-01'], ['sw', 'Port 05', 'pp', '05'], ['core', 'port 1', 'sw', 'Eth1/49'], ['srv', 'vmnic0', 'sw', 'ge-0/0/9.0'],
      ['srv', 'iDRAC', 'sw', 'ethernet1/1/12'], ['ph', 'PC port', 'pp', '3']]);
    assert.deepEqual(ends(x), ['sw:P7>pp:PP1', 'sw:P5>pp:PP5', 'core:X1>sw:SFP1', 'srv:NIC1>sw:P10', 'srv:MGMT>sw:P12', 'ph:PC>pp:PP3'], JSON.stringify(x.skipped));
    assert.deepEqual([portRef('ge-1/0/0.0').member, portRef('ge-1/0/0.0').num, portRef('xe-0/1/2').fiber], [2, 1, true]);
    assert.equal(portRef('ethernet1/1/5').fiber, false);
    const fw = plan(project([{ id: 'pg', nodes: [dev('fw', 'sonicwall-tz570-670'), dev('pc', 'workstation')] }]), [['fw', 'lan1', 'pc', '']]);
    assert.ok(!fw.cables.length || !/WAN/i.test(String(st('sonicwall-tz570-670').ports.find((q) => q.id === fw.cables[0].sourceHandle)?.label)), JSON.stringify(fw));
  });

  it('a named port with no number, QSFP / 100G names, Linux eth0, a switch named for its stack member, "Fiber PP-1"', () => {
    const p = project([{ id: 'pg', nodes: [dev('rtr', 'router'), dev('sd', 'sdwan'), dev('core', 'switch-core-24sfp'), dev('srv', 'server'), dev('sw', 'switch-48-poe'), dev('Stack-2', 'switch-48-poe'), dev('pc', 'workstation'), dev('pc2', 'workstation')] }]);
    const x = plan(p, [['rtr', 'lan1', 'pc', ''], ['sd', 'lan1', 'pc2', ''], ['core', 'QSFP 1', 'sw', 'Hu1/0/1'], ['srv', 'eth0', 'sw', '5'], ['srv', 'eth1', 'sw', '6'], ['Stack-2', 'Gi2/0/7', 'sw', '8']]);
    assert.deepEqual(ends(x), ['rtr:LAN>pc:NIC', 'sd:LAN>pc2:NIC', 'core:Q1>sw:SFP1', 'srv:NIC1>sw:P5', 'srv:NIC2>sw:P6', 'Stack-2:P7>sw:P8'], JSON.stringify(x.skipped));
    assert.equal(guessStencil('Fiber PP-1', 'x'), 'patch-panel-fiber-24');
  });

  it('a loopback onto the same port, blank or repeated rows between devices already joined, two switches on one panel port', () => {
    const p = project([{ id: 'pg', nodes: [dev('sw', 'switch-24-poe'), dev('sw2', 'switch-24-poe'), dev('pp', 'patch-panel-24'), dev('pc', 'workstation')],
      edges: [{ id: 'e', type: 'cable', source: 'sw', sourceHandle: 'P1', target: 'pp', targetHandle: 'PP1', data: {} } as CableEdge] }]);
    const x = plan(p, [['sw', '', 'pp', ''], ['pc', '', 'sw', ''], ['pc', '', 'sw', ''], ['sw2', '2', 'pp', '1'], ['sw', '3', 'sw', '03']]);
    assert.deepEqual(x.skipped.map((s) => s.reason), ['this cable is already drawn', 'this cable is already drawn', 'pp 1 already has a cable on its switch side', 'both ends are the same port']);
    assert.equal(x.cables.length, 1);
  });

  it('headers: a second Port column, Device / Connected To, A/B end, Local / Neighbor', () => {
    const m = autoMapCables(['Device', 'Port', 'Connected To', 'Port']);
    assert.deepEqual([m.fromDevice, m.fromPort, m.toDevice, m.toPort], [0, 1, 2, 3]);
    const m2 = autoMapCables(['Local Device', 'Local Port', 'Neighbor Device', 'Neighbor Port']);
    assert.deepEqual([m2.fromDevice, m2.fromPort, m2.toDevice, m2.toPort], [0, 1, 2, 3]);
    const m3 = autoMapCables(['A End Device', 'A End Port', 'B End Device', 'B End Port']);
    assert.deepEqual([m3.fromDevice, m3.fromPort, m3.toDevice, m3.toPort], [0, 1, 2, 3]);
  });

  it('one name on two pages: the one beside the other end; a stack member drawn as its own switch', () => {
    const p = project([{ id: 'a', nodes: [dev('c1', 'switch-24-poe', { name: 'Core' }), dev('pa', 'workstation', { name: 'PC A' })] },
      { id: 'b', nodes: [dev('c2', 'switch-24-poe', { name: 'Core' }), dev('pb', 'workstation', { name: 'PC B' }), dev('s2', 'switch-24-poe', { name: 'Core 2' })] }]);
    const x = plan(p, [['PC B', '', 'Core', '4'], ['Core', '5', 'PC A', '']]);
    assert.deepEqual(ends(x), ['pb:NIC>c2:P4', 'c1:P5>pa:NIC'], JSON.stringify(x.skipped));
    const y = plan(project([{ id: 'pg', nodes: [dev('c', 'switch-24-poe', { name: 'Core' }), dev('c2', 'switch-24-poe', { name: 'Core 2' }), dev('pc', 'workstation', { name: 'PC' })] }]), [['Core', 'Gi2/0/7', 'PC', '']]);
    assert.deepEqual(ends(y), ['c2:P7>pc:NIC']);
  });

  it('new devices: named sensibly, sized for their ports, on the page of any drawn device they meet', () => {
    assert.deepEqual(['Fiber Patch Panel 2', 'Score board', 'Gateway PC', 'DC01', 'ASA5506', 'Meraki MS225', '9300 Stack', 'Core'].map((n) => guessStencil(n, 'x')),
      ['patch-panel-fiber-24', 'x', 'workstation', 'server', 'firewall', 'switch-24-poe', 'switch-24-poe', 'switch-core-24sfp']);
    assert.equal(sizeSwitch('switch-24-poe', 40, st), 'switch-48-poe');
    assert.equal(sizeSwitch('switch-24', 40, st), 'switch-48');
    assert.equal(sizeSwitch('switch-24-poe', 10, st), 'switch-24-poe');
    const p = project([{ id: 'a', nodes: [dev('x', 'workstation')] }, { id: 'b', nodes: [dev('pp', 'patch-panel-48', { name: 'Panel' })] }]);
    const x = plan(p, [['IDF switch', 'Gi1/0/1', 'New PC', ''], ['IDF switch', 'Gi1/0/40', 'Panel', '40']]);
    const sw = x.devices.find((d) => d.name === 'IDF switch')!;
    assert.equal(sw.stencilId, 'switch-48-poe');
    assert.equal(sw.pageId, 'b');
    assert.equal(x.cables.length, 2, JSON.stringify(x.skipped));
  });

  it('cable types and no DAC into a fiber panel', () => {
    assert.deepEqual(['LC/LC SM', 'LC-LC OM4', 'AOC 10G', 'SC/APC'].map(cableTypeOf), ['Fiber SM', 'Fiber MM', 'Fiber', 'Fiber']);
    const rack = { id: 'r', name: 'R', units: 42, items: [{ id: 'i1', kind: 'device', nodeId: 'core', u: 10, height: 1, depth: 'full' }, { id: 'i2', kind: 'device', nodeId: 'fp', u: 11, height: 1, depth: 'full' }] } as Rack;
    const x = plan(project([{ id: 'pg', nodes: [dev('core', 'switch-core-24sfp'), dev('fp', 'patch-panel-fiber-24')] }], [rack]), [['core', '1', 'fp', '1']]);
    assert.equal(x.cables[0].data.cable, 'Fiber');
  });
});
