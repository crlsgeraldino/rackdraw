/** Regression tests for the f10 (addressing and checks) and f11 (expiry in Check Diagram) findings. */
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { checkProject } from '../src/lib/check';
import { renewalProblems, renewalRows } from '../src/lib/clientInfo';
import { big6ToIp, deviceAddresses, ip6Num, ipKey, ipPlanProblems, nextFreeIp, parseCidr6, subnetUsage } from '../src/lib/ipam';
import { lifecycleProblems } from '../src/lib/lifecycle';
import { portMap, portMapCells } from '../src/lib/portMap';
import { configFileNames, configurableSwitches, interfaceNames, portPlans, switchConfig } from '../src/lib/switchConfig';
import { BUILT_IN_TEMPLATES, projectFromTemplate } from '../src/lib/templates';
import { STENCIL_MAP } from '../src/lib/stencils';
import type { AppNode, CableEdge, DeviceNode, Project } from '../src/lib/types';

const st = (id: string) => STENCIL_MAP[id];
const dev = (id: string, stencilId: string, extra: Record<string, unknown> = {}): DeviceNode =>
  ({ id, type: 'device', position: { x: 0, y: 0 }, data: { stencilId, name: id, ...extra } }) as DeviceNode;
const cable = (id: string, s: string, sh: string, t: string, th?: string, data: Record<string, unknown> = {}): CableEdge =>
  ({ id, source: s, sourceHandle: sh, target: t, targetHandle: th, type: 'cable', data: { cable: 'Cat6', ...data } }) as CableEdge;
const project = (nodes: AppNode[], edges: CableEdge[] = [], extra: Partial<Project> = {}): Project =>
  ({ id: 'p', name: 'Acme', activePageId: 'pg', createdAt: 0, updatedAt: 0, pages: [{ id: 'pg', name: 'N', kind: 'network', nodes, edges }], ...extra }) as unknown as Project;
const template = (id: string) => projectFromTemplate(BUILT_IN_TEMPLATES.find((t) => t.id === id)!.project, 'x');
const find = (p: Project, name: string) => p.pages.flatMap((pg) => pg.nodes).find((n) => n.type === 'device' && n.data.name === name) as DeviceNode;
const lines = (s: string) => s.split('\n');

describe('f10 #1: trunks carry the management VLAN and the VLANs used beyond them', () => {
  it('every switch of every template reaches its management VLAN over a trunk or a port', () => {
    for (const t of BUILT_IN_TEMPLATES) {
      const p = template(t.id);
      for (const d of configurableSwitches(p, st)) {
        for (const style of ['ios', 'aoscx'] as const) {
          const text = switchConfig(p, d, st, { style, date: 'x' });
          assert.ok(!text.includes('WARNING: management VLAN'), `${t.id} ${d.data.name} ${style}:\n${text}`);
        }
      }
    }
    const p = template('tpl-net-large');
    const ios = switchConfig(p, find(p, 'BA-SW1'), st, { style: 'ios', date: 'x' });
    const allowed = lines(ios).filter((l) => l.startsWith(' switchport trunk allowed vlan'));
    assert.ok(allowed.length >= 2);
    for (const l of allowed) assert.ok(l.split(' ').pop()!.split(',').includes('100'), l);
  });

  it('a daisy chain: each link carries what both sides use, both ends agree, and the management VLAN is everywhere', () => {
    const vlans = [
      { id: 'a', vlan: '10', name: 'Data', subnet: '10.0.10.0/24' }, { id: 'b', vlan: '30', name: 'Cams', subnet: '10.0.30.0/24' },
      { id: 'c', vlan: '50', name: 'Other', subnet: '10.0.50.0/24' }, { id: 'm', vlan: '99', name: 'Mgmt', subnet: '10.0.99.0/24', gateway: '10.0.99.1' },
    ];
    const p = project([
      dev('core', 'switch-core-24sfp', { name: 'Core', ip: '10.0.99.1' }),
      dev('sw1', 'switch-24-poe', { name: 'SW1', ip: '10.0.99.11', ports: { P1: { vlan: '10' } } }),
      dev('sw2', 'switch-24-poe', { name: 'SW2', ip: '10.0.99.12', ports: { P1: { vlan: '30' } } }),
    ], [cable('c1', 'core', 'X1', 'sw1', 'SFP1'), cable('c2', 'sw1', 'SFP2', 'sw2', 'SFP1')], { vlans } as Partial<Project>);
    const plans = (id: string) => new Map(portPlans(p, find(p, id), st, 'ios').map((x) => [x.id, x]));
    const sw1 = plans('SW1'), sw2 = plans('SW2'), core = plans('Core');
    assert.deepEqual(sw1.get('SFP1')!.vlans, [10, 30, 99], 'uplink: SW1 and SW2 VLANs plus management');
    assert.deepEqual(core.get('X1')!.vlans, [10, 30, 99], 'the core end agrees');
    assert.deepEqual(sw1.get('SFP2')!.vlans, [30, 99], 'to SW2: what SW2 uses');
    assert.deepEqual(sw2.get('SFP1')!.vlans, [30, 99], 'the SW2 end agrees');
  });

  it('a written trunk list that leaves out the management VLAN is called out at the top', () => {
    const p = project([dev('sw', 'switch-24-poe', { ip: '10.0.99.5', ports: { SFP1: { uplink: true, vlan: '10,20' } } })], [],
      { vlans: [{ id: 'm', vlan: '99', name: 'Mgmt', subnet: '10.0.99.0/24' }] } as Partial<Project>);
    assert.match(switchConfig(p, find(p, 'sw'), st, { style: 'ios' }), /WARNING: management VLAN 99 is on no port or trunk/);
  });
});

describe('f10 #2: gateways and DHCP bounds written as CIDR', () => {
  const vlans = [{ id: 'v', vlan: '20', name: 'Voice', subnet: '10.1.20.0/24', gateway: '10.1.20.1/24', dhcpStart: '10.1.20.100/24', dhcpEnd: '10.1.20.200' }];
  it('next free, usage and the checks read the address', () => {
    assert.equal(nextFreeIp(vlans[0], new Set()), '10.1.20.2');
    const p = project([dev('phone', 'ip-phone', { ip: '10.1.20.1' }), dev('pc', 'workstation', { ip: '10.1.20.150' })], [], { vlans } as Partial<Project>);
    const [u] = subnetUsage(p);
    assert.equal(u.next, '10.1.20.2');
    assert.equal(u.used, 2, 'the phone (on the gateway, counted once) and the PC');
    const probs = ipPlanProblems(p);
    assert.ok(!probs.some((x) => x.rule === 'IP plan'), JSON.stringify(probs));
    assert.ok(probs.some((x) => x.rule === 'Gateway IP' && x.deviceId === 'phone'));
    assert.ok(probs.some((x) => x.rule === 'IP in DHCP range' && x.deviceId === 'pc'));
  });
  it('the switch config writes the gateway as an address', () => {
    const p = project([dev('sw', 'switch-24-poe', { ip: '10.1.20.5' })], [], { vlans } as Partial<Project>);
    assert.ok(lines(switchConfig(p, find(p, 'sw'), st, { style: 'ios' })).includes('ip default-gateway 10.1.20.1'));
  });
});

describe('f10 #3: a port IP is the IP of what is plugged in', () => {
  it('a port noting its printer\'s IP, and a dual-homed server noted on two switches, are not duplicates', () => {
    const p = project([
      dev('sw1', 'switch-24-poe', { name: 'SW1', ports: { P5: { description: 'Printer', ip: '10.0.10.20' }, P1: { ip: '10.0.10.5' } } }),
      dev('sw2', 'switch-24-poe', { name: 'SW2', ports: { P1: { ip: '10.0.10.5' } } }),
      dev('prn', 'printer', { name: 'Printer', ip: '10.0.10.20' }),
      dev('srv', 'server', { name: 'Server', ip: '10.0.10.5' }),
    ], [cable('a', 'sw1', 'P1', 'srv', 'NIC1'), cable('b', 'sw2', 'P1', 'srv', 'NIC2')]);
    assert.deepEqual(checkProject(p, st).filter((x) => x.rule === 'Duplicate IP'), []);
  });
  it('a port whose cable leads to another device than the IP\'s owner is flagged', () => {
    const p = project([
      dev('sw1', 'switch-24-poe', { name: 'SW1', ports: { P5: { ip: '10.0.10.20' } } }),
      dev('prn', 'printer', { name: 'Printer', ip: '10.0.10.20' }),
      dev('pc', 'workstation', { name: 'PC' }),
    ], [cable('a', 'sw1', 'P5', 'pc')]);
    const dup = checkProject(p, st).filter((x) => x.rule === 'Duplicate IP');
    assert.equal(dup.length, 1);
    assert.match(dup[0].message, /Printer's, but the cable leads to PC/);
  });
});

describe('f10 #4: Check Diagram follows the scenario (Planned / Retired, cables marked Remove)', () => {
  it('a like-for-like switch swap raises no conflicts', () => {
    const p = project([
      { ...dev('fw', 'firewall', { name: 'FW' }), position: { x: 0, y: -400 } },
      dev('old', 'switch-24-poe', { name: 'SW1', ip: '10.0.0.2', status: 'retired' }),
      dev('new', 'switch-24-poe', { name: 'SW1', ip: '10.0.0.2', status: 'planned' }),
    ], [cable('a', 'fw', 'LAN', 'old', 'SFP1'), cable('b', 'fw', 'LAN', 'new', 'SFP1')]);
    const bad = checkProject(p, st).filter((x) => x.severity !== 'info');
    assert.deepEqual(bad.map((x) => x.rule), []);
  });
  it('two devices that are both on site still clash, and a cable marked Remove makes room for one marked New', () => {
    const p = project([
      dev('a', 'server', { name: 'A', ip: '10.0.0.9' }), dev('b', 'server', { name: 'A', ip: '10.0.0.9', status: 'planned' }),
      dev('sw', 'switch-24-poe', { name: 'SW' }), dev('x', 'workstation'), dev('y', 'workstation'),
    ], [cable('c1', 'sw', 'P1', 'x', undefined, { change: 'remove' }), cable('c2', 'sw', 'P1', 'y', undefined, { change: 'new' })]);
    const issues = checkProject(p, st);
    assert.equal(issues.filter((x) => x.rule === 'Duplicate IP').length, 2, 'existing A and planned A are both there after the job');
    assert.ok(!issues.some((x) => x.rule === 'Port used twice'));
  });
});

describe('f10 #5: VLANs through patch panels and port VLANs outside the plan', () => {
  it('a switch port VLAN against the run behind the panel, and a port VLAN the plan lacks', () => {
    const p = template('tpl-office-rack');
    const core = find(p, 'Core switch');
    core.data.ports = { ...core.data.ports, P2: { ...core.data.ports?.P2, vlan: '99' } };
    const issues = checkProject(p, st);
    assert.ok(issues.some((x) => x.rule === 'VLAN mismatch' && /Core switch port 2 says VLAN 99/.test(x.message)), JSON.stringify(issues.filter((x) => x.severity !== 'info')));
    assert.ok(issues.some((x) => x.rule === 'VLAN not in plan' && /Core switch port 2 is on VLAN 99/.test(x.message)));
  });
  it('"trunk" / "all" on a port agrees with a list on the cable (9c)', () => {
    const p = project([dev('sw', 'switch-24-poe', { ports: { P1: { vlan: 'trunk' } } }), dev('ap', 'access-point')], [cable('a', 'sw', 'P1', 'ap', undefined, { vlan: '10,20,30' })]);
    assert.ok(!checkProject(p, st).some((x) => x.rule === 'VLAN mismatch'));
  });
});

describe('f10 #6: Save all gives every switch its own file', () => {
  it('same names and names that clean up the same get a suffix', () => {
    const list = [dev('a', 'switch-24', { name: 'HQ core' }), dev('b', 'switch-24', { name: 'HQ core' }), dev('c', 'switch-24', { name: 'SW 1' }), dev('d', 'switch-24', { name: 'sw-1' })];
    const names = [...configFileNames(list, 'ios').values()];
    assert.deepEqual(names, ['HQ-core-ios.txt', 'HQ-core-ios-2.txt', 'SW-1-ios.txt', 'sw-1-ios-2.txt']);
    const p = template('tpl-net-types');
    const sw = configurableSwitches(p, st);
    assert.equal(new Set([...configFileNames(sw, 'ios').values()].map((x) => x.toLowerCase())).size, sw.length);
  });
});

describe('f10 #7: link bundles (LAG)', () => {
  const lag = (speed2 = '10G') => project([
    dev('core', 'switch-core-24sfp', { name: 'CORE' }),
    dev('sw', 'switch-48-poe', { name: 'SW1', ports: { P1: { vlan: '10' }, SFP2: { speed: speed2 } } }),
  ], [cable('a', 'core', 'X1', 'sw', 'SFP1'), cable('b', 'core', 'X2', 'sw', 'SFP2')]);
  it('Switch Config bundles two trunks to the same switch into a port-channel / LAG', () => {
    const p = lag();
    const ios = switchConfig(p, find(p, 'SW1'), st, { style: 'ios' });
    assert.ok(lines(ios).includes('interface Port-channel1'), ios);
    assert.equal(lines(ios).filter((l) => l === ' channel-group 1 mode active').length, 2);
    const cx = switchConfig(p, find(p, 'SW1'), st, { style: 'aoscx' });
    assert.ok(lines(cx).includes('interface lag 1') && lines(cx).includes('    lacp mode active'));
    assert.equal(lines(cx).filter((l) => l === '    lag 1').length, 2);
  });
  it('the Port Map marks the bundled ports', () => {
    const m = portMap(lag(), 'sw', st)!;
    assert.deepEqual(m.lags.map((l) => [l.n, l.ports]), [[1, ['SFP 1', 'SFP 2']]]);
    assert.match(portMapCells(m.rows.find((r) => r.id === 'SFP1')!)[0], /\(LAG 1\)/);
  });
  it('Check Diagram warns about a bundle with members at different speeds', () => {
    assert.ok(!checkProject(lag(), st).some((x) => x.rule === 'LAG speed mismatch'));
    assert.ok(checkProject(lag('1G'), st).some((x) => x.rule === 'LAG speed mismatch' && /10G, 1G|1G, 10G/.test(x.message)));
  });
});

describe('f10 #9, #10: false warnings and IP plan rough edges', () => {
  it('a layer-3 switch on the gateway address is fine (9a)', () => {
    const p = project([dev('idf', 'switch-48-poe', { name: 'IDF-SW', ip: '10.0.10.1' })], [], { vlans: [{ id: 'v', vlan: '10', name: 'Data', subnet: '10.0.10.0/24', gateway: '10.0.10.1' }] } as Partial<Project>);
    assert.ok(!ipPlanProblems(p).some((x) => x.rule === 'Gateway IP'));
  });
  it('duplicate names: per page, once per name; the Network types template is clean (9b)', () => {
    assert.ok(!checkProject(template('tpl-net-types'), st).some((x) => x.rule === 'Duplicate name'));
    const p = project([dev('a', 'server', { name: 'Srv' }), dev('b', 'server', { name: 'srv' })]);
    assert.equal(checkProject(p, st).filter((x) => x.rule === 'Duplicate name').length, 1);
  });
  it('nested subnets: the outer one skips the inner one in Next free and in its free count', () => {
    const vlans = [{ id: 'o', vlan: '1', name: 'All', subnet: '10.0.0.0/16' }, { id: 'i', vlan: '10', name: 'Data', subnet: '10.0.0.0/24', gateway: '10.0.0.1' }];
    const [outer] = subnetUsage(project([], [], { vlans } as Partial<Project>));
    assert.equal(outer.next, '10.0.1.0');
    assert.equal(outer.free, 65534 - 256);
  });
  it('the same address written two ways is one address', () => {
    assert.equal(ipKey('10.0.0.05'), ipKey('10.0.0.5'));
    const p = project([dev('a', 'server', { ip: '10.0.0.05' }), dev('b', 'server', { ip: '10.0.0.5' })]);
    assert.equal(checkProject(p, st).filter((x) => x.rule === 'Duplicate IP').length, 2);
  });
  it('IPv6: a device with only an IPv6 address has an IP, and IPv6 duplicates are found', () => {
    const p = project([dev('a', 'server', { ip: '2001:db8::10' }), dev('b', 'server', { ip: '2001:DB8:0:0::10' }), dev('c', 'switch-24', { ip: 'fe80::1' })]);
    const issues = checkProject(p, st);
    assert.ok(!issues.some((x) => x.rule === 'No IP'));
    assert.equal(issues.filter((x) => x.rule === 'Duplicate IP').length, 2);
    assert.equal(ipKey('aa:bb:cc:dd:ee:ff'), undefined, 'a MAC address is not an IPv6 address');
  });
});

describe('f10 #11: switch config output', () => {
  it('IOS never renames VLAN 1; SFP / QSFP names follow the cage', () => {
    const p = template('tpl-office-rack');
    const ios = switchConfig(p, find(p, 'Core switch'), st, { style: 'ios' });
    assert.ok(/vlan 1\n!/.test(ios), 'vlan 1 without a name');
    const core = interfaceNames(dev('c', 'switch-core-24sfp'), st('switch-core-24sfp'), 'ios');
    assert.equal(core.get('X1'), 'TenGigabitEthernet1/0/1');
    assert.equal(core.get('Q1'), 'HundredGigE1/1/1', 'QSFP28 40/100G cages');
    const plus = interfaceNames(dev('s', 'switch-48-poe'), st('switch-48-poe'), 'ios');
    assert.equal(plus.get('SFP1'), 'TenGigabitEthernet1/1/1');
    assert.equal(interfaceNames(dev('s', 'switch-24-poe'), st('switch-24-poe'), 'ios').get('SFP1'), 'GigabitEthernet1/1/1');
  });
  it('a port to a server whose IP is in a plan subnet gets that VLAN', () => {
    const p = template('tpl-office-rack');
    const ios = switchConfig(p, find(p, 'Core switch'), st, { style: 'ios' });
    assert.ok(!ios.includes('VLAN not documented'), ios);
    assert.match(ios, /VLAN of ports 18, 20, 22 read from the IP/);
  });
});

describe('f11: what is about to expire shows in Check Diagram by default', () => {
  const today = new Date(2026, 11, 10);
  it('due-soon warranties, end of life, contracts and renewals are warnings, not hidden details', () => {
    const p = project([dev('fw', 'firewall', { warrantyEnd: '2027-02-08', endOfLife: '2027-01-20' }), dev('isp', 'internet', { circuit: { carrier: 'ISP 2', contractEnd: '2027-01-24' } })],
      [], { renewals: [{ id: 'r', kind: 'SSL certificate', name: 'acme.com', expires: '2026-12-15' }] } as Partial<Project>);
    assert.deepEqual(lifecycleProblems(p, today).map((x) => x.severity), ['warning', 'warning', 'warning']);
    assert.deepEqual(renewalProblems(p, today).map((x) => [x.rule, x.severity]), [['Renewal due', 'warning']]);
  });
  it('an auto-renewing renewal past its date warns', () => {
    const p = project([], [], { renewals: [{ id: 'r', kind: 'Domain', name: 'acme.com', expires: '2026-12-01', autoRenew: true }, { id: 's', kind: 'Domain', name: 'ok.com', expires: '2026-12-20', autoRenew: true }] } as Partial<Project>);
    assert.deepEqual(renewalRows(p, today).map((r) => [r.id, r.state]), [['r', 'expired'], ['s', 'ok']]);
    const probs = renewalProblems(p, today);
    assert.deepEqual(probs.map((x) => [x.rule, x.severity]), [['Auto-renewal overdue', 'warning']]);
    assert.match(probs[0].message, /acme\.com should have renewed automatically 9 days ago/);
  });
});

describe('f10 #10: IPv6 in the IP plan, the checks and the switch config', () => {
  const vlans = [
    { id: 'm', vlan: '99', name: 'Mgmt', subnet: '2001:db8:99::/64', gateway: '2001:db8:99::1' },
    { id: 'n', vlan: '30', name: 'Small', subnet: '2001:db8:30::/120', gateway: '2001:db8:30::1', dhcpStart: '2001:db8:30::80', dhcpEnd: '2001:db8:30::ff' },
  ];
  it('parses and writes addresses', () => {
    assert.equal(big6ToIp(ip6Num('2001:0DB8:0000:0000:0000:0000:0000:0010')!), '2001:db8::10');
    assert.equal(parseCidr6('2001:db8:99::5/64')!.network, ip6Num('2001:db8:99::'));
    assert.equal(parseCidr6('2001:db8::/129'), undefined);
  });
  it('usage, a capped free count, and next free after the gateway', () => {
    const p = project([dev('sw', 'switch-24', { ip: '2001:db8:99::2' }), dev('ap', 'access-point', { ip: '2001:db8:30::3' })], [], { vlans } as Partial<Project>);
    const [big, small] = subnetUsage(p);
    assert.ok(big.subnet6 && !big.subnet);
    assert.equal(big.used, 2, 'the switch and the gateway');
    assert.equal(big.freeText, 'plenty (/64)');
    assert.equal(big.next, '2001:db8:99::3');
    assert.equal(small.dhcp, 128);
    assert.equal(small.free, 255 - 2 - 128);
    assert.equal(small.freeText, '125');
    assert.equal(small.next, '2001:db8:30::2');
  });
  it('the plan checks: outside the plan, in the DHCP range, gateway outside its subnet, overlapping subnets', () => {
    const plan = [...vlans, { id: 'o', vlan: '31', name: 'Over', subnet: '2001:db8:30::/64', gateway: '2001:db8:31::1' }];
    const p = project([
      dev('a', 'server', { ip: '2001:db8:77::5' }), dev('b', 'server', { ip: '2001:db8:30::90' }), dev('c', 'server', { ip: 'fe80::1' }),
    ], [], { vlans: plan } as Partial<Project>);
    const rules = ipPlanProblems(p).map((x) => `${x.deviceId ?? ''}:${x.rule}`).sort();
    assert.deepEqual(rules, [':IP plan', ':Overlapping subnets', 'a:IP outside plan', 'b:IP in DHCP range']);
  });
  it('the IP addresses list has the IPv6 addresses', () => {
    const p = project([dev('a', 'server', { ip: '10.0.0.5' }), dev('b', 'server', { ip: '2001:db8::2' }), dev('c', 'server', { ip: '2001:db8::1' })]);
    assert.deepEqual(deviceAddresses(p).map((x) => x.ip), ['10.0.0.5', '2001:db8::1', '2001:db8::2']);
  });
  it('the switch config puts the IPv6 address on the management VLAN', () => {
    const p = project([dev('sw', 'switch-24-poe', { ip: '10.0.99.5, 2001:db8:99::5' })], [],
      { vlans: [{ id: 'v4', vlan: '99', name: 'Mgmt', subnet: '10.0.99.0/24', gateway: '10.0.99.1' }, vlans[0]] } as Partial<Project>);
    const ios = lines(switchConfig(p, find(p, 'sw'), st, { style: 'ios' }));
    for (const l of ['interface Vlan99', ' ip address 10.0.99.5 255.255.255.0', ' ipv6 address 2001:db8:99::5/64']) assert.ok(ios.includes(l), l);
    assert.ok(lines(switchConfig(p, find(p, 'sw'), st, { style: 'aoscx' })).includes('    ipv6 address 2001:db8:99::5/64'));
    const only6 = project([dev('sw', 'switch-24-poe', { ip: '2001:db8:aa::5/64' })]);
    const text = switchConfig(only6, find(only6, 'sw'), st, { style: 'ios' });
    assert.match(text, /Management address 2001:db8:aa::5: put it on its VLAN/, 'no VLAN known: left as a note');
  });
});
