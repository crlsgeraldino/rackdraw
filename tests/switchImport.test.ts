/*
 * 1.25: import from switch output (CDP / LLDP neighbours, MAC and ARP tables).
 */
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { autoMapCables, planCableImport } from '../src/lib/cableImport';
import { STENCIL_MAP } from '../src/lib/stencils';
import { canonPort, findLocal, normMac, parseSwitchOutput, splitByHost, switchRows } from '../src/lib/switchImport';
import type { DeviceNode, Project } from '../src/lib/types';

const st = (id: string) => STENCIL_MAP[id];
const dev = (id: string, stencilId: string, extra: Record<string, unknown> = {}): DeviceNode =>
  ({ id, type: 'device', position: { x: 0, y: 0 }, data: { stencilId, name: id, ...extra } }) as DeviceNode;
const project = (nodes: DeviceNode[]): Project =>
  ({ id: 'p', name: 'T', activePageId: 'pg', createdAt: 0, updatedAt: 0, pages: [{ id: 'pg', name: 'N', kind: 'network', nodes, edges: [] }] }) as unknown as Project;

const CDP = `IDF1-SW#show cdp neighbors
Capability Codes: R - Router, T - Trans Bridge, B - Source Route Bridge
                  S - Switch, H - Host, I - IGMP, r - Repeater, P - Phone,
                  D - Remote, C - CVTA, M - Two-port Mac Relay

Device ID        Local Intrfce     Holdtme    Capability  Platform  Port ID
Core-SW.corp.local
                 Gig 1/1/1         155             R S I  WS-C3850  Ten 1/0/12
SEP00AABBCCDDEE  Gig 1/0/5         170              H P M  IP Phone  Port 1
AP-Lobby         Gig 1/0/10        140              T B I  AIR-AP2802 Gig 0

Total cdp entries displayed : 3
`;

const LLDP = `IDF1-SW#sh lldp neighbors
Capability codes:
    (R) Router, (B) Bridge, (T) Telephone, (C) DOCSIS Cable Device
    (W) WLAN Access Point, (P) Repeater, (S) Station, (O) Other

Device ID           Local Intf     Hold-time  Capability      Port ID
Core-SW             Gi1/1/1        120        B,R             Te1/0/12
printer-2f          Gi1/0/20       120                        0011.2233.4455

Total entries displayed: 2
`;

const CDP_DETAIL = `-------------------------
Device ID: SEP00AABBCCDDEE
Entry address(es):
  IP address: 10.1.20.51
Platform: Cisco IP Phone 8845,  Capabilities: Host Phone Two-port Mac Relay
Interface: GigabitEthernet1/0/5,  Port ID (outgoing port): Port 1
Holdtime : 150 sec
-------------------------
Device ID: FW01
Entry address(es):
  IP address: 10.1.1.1
Platform: cisco ISR4331/K9,  Capabilities: Router Switch IGMP
Interface: GigabitEthernet1/0/48,  Port ID (outgoing port): GigabitEthernet0/0/1
Holdtime : 160 sec
`;

const LLDP_DETAIL = `------------------------------------------------
Local Intf: Gi1/0/48
Chassis id: 0011.2233.4499
Port id: Gi0/0/1
Port Description: GigabitEthernet0/0/1
System Name: FW01.corp.local

System Description:
Cisco IOS Software [Gibraltar], ISR Software (X86_64_LINUX_IOSD-UNIVERSALK9-M), Version 16.12.4

Time remaining: 99 seconds
System Capabilities: B,R
Enabled Capabilities: R
Management Addresses:
    IP: 10.1.1.1
`;

const ARUBA = `  Local Port   : 25
  ChassisType  : mac-address
  ChassisId    : 00 1a 1e 00 11 22
  PortType     : local
  PortId       : 49
  SysName      : Aruba-Core
  System Descr : Aruba JL256A 2930F-48G-PoE+-4SFP+ Switch, WC.16.10
  PortDescr    : 49

  System Capabilities Supported  : bridge, router
  System Capabilities Enabled    : bridge, router

  Remote Management Address
     Type    : ipv4
     Address : 10.0.0.2
`;

const JUNIPER = `Local Interface    Parent Interface    Chassis Id          Port info          System Name
ge-0/0/1           -                   00:11:22:33:44:66   ge-0/0/0           ex-dist-1
`;

const MAC = `IDF1-SW#show mac address-table
          Mac Address Table
-------------------------------------------

Vlan    Mac Address       Type        Ports
----    -----------       --------    -----
 All    0100.0ccc.cccc    STATIC      CPU
  20    00aa.bbcc.ddee    DYNAMIC     Gi1/0/5
  10    0011.2233.4455    DYNAMIC     Gi1/0/7
  10    0011.2233.4456    DYNAMIC     Gi1/0/8
  10    0011.2233.4457    DYNAMIC     Gi1/0/8
  10    0011.2233.4458    DYNAMIC     Gi1/0/9
   1    0011.2233.4499    DYNAMIC     Po1
Total Mac Addresses for this criterion: 7
IDF1-SW#show ip arp
Protocol  Address          Age (min)  Hardware Addr   Type   Interface
Internet  10.1.10.40              3   0011.2233.4455  ARPA   Vlan10
Internet  10.1.10.41              3   0011.2233.4458  ARPA   Vlan10
`;

describe('switch output import', () => {
  it('reads MACs in every notation', () => {
    for (const m of ['0011.2233.4455', '00-11-22-33-44-55', '00:11:22:33:44:55', '001122-334455', '00 11 22 33 44 55']) assert.equal(normMac(m), '001122334455');
    assert.equal(normMac('Gi1/0/5'), '');
    assert.equal(canonPort('Gig 1/0/5'), canonPort('GigabitEthernet1/0/5'));
    assert.equal(canonPort('Ten 1/0/12'), canonPort('Te1/0/12'));
  });

  it('reads a CDP table, wrapped device ids, phones and APs', () => {
    const o = parseSwitchOutput(CDP);
    assert.equal(o.hostname, 'IDF1-SW');
    assert.deepEqual(o.found, ['CDP']);
    assert.equal(o.neighbors.length, 3);
    const [core, phone, ap] = o.neighbors;
    assert.deepEqual([core.remote, core.localPort, core.remotePort, core.platform, core.kind], ['Core-SW.corp.local', 'Gig 1/1/1', 'Ten 1/0/12', 'WS-C3850', 'switch']);
    assert.deepEqual([phone.remote, phone.localPort, phone.remotePort, phone.platform, phone.kind], ['SEP00AABBCCDDEE', 'Gig 1/0/5', 'Port 1', 'IP Phone', 'phone']);
    assert.deepEqual([ap.remote, ap.remotePort, ap.platform], ['AP-Lobby', 'Gig 0', 'AIR-AP2802']);
  });

  it('reads an LLDP table, with and without capabilities', () => {
    const o = parseSwitchOutput(LLDP);
    assert.deepEqual(o.neighbors.map((n) => [n.remote, n.localPort, n.remotePort, n.kind]), [
      ['Core-SW', 'Gi1/1/1', 'Te1/0/12', 'switch'],
      ['printer-2f', 'Gi1/0/20', '0011.2233.4455', undefined],
    ]);
  });

  it('reads CDP and LLDP detail, Aruba and Juniper', () => {
    const c = parseSwitchOutput(CDP_DETAIL).neighbors;
    assert.deepEqual(c.map((n) => [n.remote, n.localPort, n.remotePort, n.ip, n.kind]), [
      ['SEP00AABBCCDDEE', 'GigabitEthernet1/0/5', 'Port 1', '10.1.20.51', 'phone'],
      ['FW01', 'GigabitEthernet1/0/48', 'GigabitEthernet0/0/1', '10.1.1.1', 'switch'],
    ]);
    assert.equal(c[0].platform, 'Cisco IP Phone 8845');
    const l = parseSwitchOutput(LLDP_DETAIL).neighbors;
    assert.deepEqual(l.map((n) => [n.remote, n.localPort, n.remotePort, n.ip, n.mac]), [['FW01.corp.local', 'Gi1/0/48', 'Gi0/0/1', '10.1.1.1', '001122334499']]);
    assert.match(l[0].platform ?? '', /^Cisco IOS Software/);
    const a = parseSwitchOutput(ARUBA).neighbors;
    assert.deepEqual(a.map((n) => [n.remote, n.localPort, n.remotePort, n.ip, n.kind]), [['Aruba-Core', '25', '49', '10.0.0.2', 'switch']]);
    const j = parseSwitchOutput(JUNIPER).neighbors;
    assert.deepEqual(j.map((n) => [n.remote, n.localPort, n.remotePort]), [['ex-dist-1', 'ge-0/0/1', 'ge-0/0/0']]);
  });

  it('reads the MAC and ARP tables, leaving out the CPU', () => {
    const o = parseSwitchOutput(MAC);
    assert.deepEqual(o.found.sort(), ['ARP', 'MAC table']);
    assert.equal(o.macs.length, 6);
    assert.deepEqual(o.arps, [{ ip: '10.1.10.40', mac: '001122334455' }, { ip: '10.1.10.41', mac: '001122334458' }]);
  });

  it('turns it all into cables for the switch, matching drawn devices by name, IP and MAC', () => {
    const p = project([
      dev('sw', 'switch-48-poe', { name: 'IDF1-SW' }), dev('core', 'switch-core-24sfp', { name: 'Core-SW' }),
      dev('pc', 'workstation', { name: 'Reception PC', ip: '10.1.10.40' }), dev('nas', 'nas', { name: 'NAS', mac: '00:11:22:33:44:58' }),
    ]);
    const o = parseSwitchOutput(CDP + LLDP + MAC);
    assert.equal(findLocal(p, o.hostname)?.id, 'sw');
    const { table, busyPorts } = switchRows(p, o, 'IDF1-SW');
    assert.deepEqual(busyPorts, ['Gi1/0/8']);
    const to = table.rows.map((r) => [r[1], r[2]]);
    // CDP and LLDP name the core link both: it is listed once. The phone's port is a CDP neighbour, not a MAC row.
    assert.deepEqual(to, [
      ['Gig 1/1/1', 'Core-SW'], ['Gig 1/0/5', 'SEP00AABBCCDDEE'], ['Gig 1/0/10', 'AP-Lobby'], ['Gi1/0/20', 'printer-2f'],
      ['Gi1/0/7', 'Reception PC'], ['Gi1/0/9', 'NAS'],
    ]);

    const m = autoMapCables(table.headers);
    for (const k of ['fromDevice', 'fromPort', 'toDevice', 'toPort', 'vlan', 'toIp', 'toMac', 'toModel', 'toKind'] as const) assert.ok(m[k] >= 0, k);
    let n = 0;
    const plan = planCableImport(p, table, m, st, { createMissing: true, newStencilId: 'workstation', activePageId: 'pg', newId: () => `n${n++}` });
    const byName = Object.fromEntries(plan.devices.map((d) => [d.name, d]));
    assert.equal(byName['SEP00AABBCCDDEE'].stencilId, 'phone');
    assert.equal(byName['AP-Lobby'].stencilId, 'access-point');
    assert.equal(byName['AP-Lobby'].model, 'AIR-AP2802');
    assert.ok(!byName['Core-SW'], 'the drawn core switch is used, not added');
    assert.equal(plan.cables.find((c) => c.target === 'core')?.data.cable, 'Fiber', 'SFP to SFP is fiber');
    assert.equal(plan.cables.find((c) => c.target === 'pc')?.data.vlan, '10');
  });
});

describe('switch output: what the testers pasted', () => {
  it('Junos: several commands in one paste, ports with spaces, no system name', () => {
    const o = parseSwitchOutput([
      'admin@EX4300> show lldp neighbors',
      'Local Interface    Parent Interface    Chassis Id          Port info          System Name',
      'ge-0/0/1           -                   00:11:22:33:44:01   ge-0/0/0           ex-dist-1',
      'ge-0/0/2           -                   00:04:f2:aa:bb:cc   Port 1             Polycom-VVX',
      'ge-0/0/5           -                   00:11:22:33:44:05   eth0               -',
      '',
      'admin@EX4300> show ethernet-switching table',
      'MAC flags (S - static MAC, D - dynamic MAC, L - locally learned)',
      'Ethernet switching table : 3 entries, 3 learned',
      'Routing instance : default-switch',
      '   Vlan                MAC                 MAC      Age    Logical',
      '   name                address             flags           interface',
      '   default             00:aa:bb:cc:dd:ee   D        -      ge-0/0/3.0',
    ].join('\n'));
    assert.equal(o.hostname, 'EX4300');
    assert.deepEqual(o.neighbors.map((n) => [n.localPort, n.remote, n.remotePort]), [
      ['ge-0/0/1', 'ex-dist-1', 'ge-0/0/0'], ['ge-0/0/2', 'Polycom-VVX', 'Port 1'], ['ge-0/0/5', '00:11:22:33:44:05', 'eth0'],
    ]);
  });

  it('Aruba / HPE summary and AOS-CX, IPv4 after IPv6, Comware MACs', () => {
    const aos = parseSwitchOutput([
      'HP-2930# show lldp info remote-device',
      '  LocalPort | ChassisId                 PortId PortDescr SysName',
      '  --------- + ------------------------- ------ --------- ----------------------',
      '  1         | 00 11 22 33 44 55         1      1         sw2',
    ].join('\n'));
    assert.deepEqual(aos.neighbors.map((n) => [n.localPort, n.remote]), [['1', 'sw2']]);
    const cx = parseSwitchOutput([
      'CX6300# show lldp neighbor-info',
      'LOCAL-PORT  CHASSIS-ID         PORT-ID      PORT-DESC    TTL   SYS-NAME',
      '------------------------------------------------------------------------',
      '1/1/1       00:11:22:33:44:66  1/1/49       1/1/49       120   core-cx',
    ].join('\n'));
    assert.deepEqual(cx.neighbors.map((n) => [n.localPort, n.remote, n.remotePort]), [['1/1/1', 'core-cx', '1/1/49']]);
    const ap = parseSwitchOutput([
      'sw# show lldp info remote-device 24',
      '  Local Port   : 24',
      '  ChassisType  : mac-address',
      '  ChassisId    : 20 4c 03 11 22 33',
      '  SysName      : ',
      '  Remote Management Address',
      '     Type    : ipv6',
      '     Address : fe80::224c:3ff:fe11:2233',
      '     Type    : ipv4',
      '     Address : 10.1.1.50',
    ].join('\n'));
    assert.equal(ap.neighbors[0]?.ip, '10.1.1.50');
    assert.equal(normMac('0011-2233-4455'), '001122334455');
  });

  it('Cisco: NX-OS flags in the MAC table, NX-OS LLDP and CDP detail, AP capabilities, serials, pager, prompts', () => {
    const mac = parseSwitchOutput([
      'N9K# show mac address-table',
      '   VLAN     MAC Address      Type      age     Secure NTFY Ports',
      '---------+-----------------+--------+---------+------+----+------------------',
      '*   10     0050.5689.1234   dynamic  0         F      F    Eth1/5',
      'G    -     0011.2233.4455   static   -         F      F    sup-eth1(R)',
    ].join('\n'));
    assert.deepEqual(mac.macs.map((m) => ({ mac: m.mac, port: m.port, vlan: m.vlan })), [{ mac: '005056891234', port: 'Eth1/5', vlan: '10' }]);
    const lldp = parseSwitchOutput([
      'N9K# show lldp neighbors detail',
      'Chassis id: 0011.2233.4401',
      'Port id: Ethernet1/49',
      'Local Port id: Eth1/1',
      'System Name: N9K-2(FDO21120U5D)',
      'Enabled Capabilities: B, R',
      'Management Address: 10.0.0.2',
      '',
      'Chassis id: 0004.f2aa.bbcc',
      'Port id: 0004.f2aa.bbcc',
      'Local Port id: Eth1/2',
      'System Name: SEP0004F2AABBCC',
      'Enabled Capabilities: B,T',
    ].join('\n'));
    assert.deepEqual(lldp.neighbors.map((n) => [n.localPort, n.remote, n.kind]), [['Eth1/1', 'N9K-2', 'switch'], ['Eth1/2', 'SEP0004F2AABBCC', 'phone']]);
    const cdp = parseSwitchOutput([
      'N9K# show cdp neighbors detail',
      'Device ID:FL2-NORTH',
      'Interface: Ethernet1/49, Port ID (outgoing port): GigabitEthernet0',
      'Platform: cisco AIR-AP2802I-B-K9, Capabilities: Trans-Bridge Source-Route-Bridge IGMP',
      'IPv4 Address: 10.0.0.9',
    ].join('\n'));
    assert.deepEqual(cdp.neighbors.map((n) => [n.localPort, n.remotePort, n.ip, n.kind]), [['Ethernet1/49', 'GigabitEthernet0', '10.0.0.9', 'access point']]);
    const paged = parseSwitchOutput([
      'SW1(config)#do show cdp neighbors',
      'Device ID        Local Intrfce     Holdtme    Capability  Platform  Port ID',
      ' --More-- \x08\x08\x08\x08\x08\x08\x08\x08\x08   \x08\x08\x08\x08\x08\x08\x08\x08\x08SEP001122334455  Gig 1/0/6  150  H P M  IP Phone  Port 1',
      'AP-1             Gig 1/0/7         120        T B I       C9120AXI- Gig 0',
      'Total cdp entries displayed : 2',
      'Last login: Tue Dec 9 10:12:44 2026 from 10.9.9.9',
    ].join('\n'));
    assert.equal(paged.hostname, 'SW1');
    assert.deepEqual(paged.neighbors.map((n) => [n.remote, n.kind]), [['SEP001122334455', 'phone'], ['AP-1', 'access point']]);
    assert.equal(canonPort('Two 1/0/3'), canonPort('Tw1/0/3'));
    assert.notEqual(canonPort('Tw1/0/3'), canonPort('Twe1/0/3'));
    assert.equal(canonPort('ge-0/0/3.0'), canonPort('ge-0/0/3'));
    assert.equal(findLocal(project([dev('s', 'switch-24', { name: 'sw1.corp.local' })]), 'SW1')?.id, 's');
    assert.equal(parseSwitchOutput('console#show mac address-table').hostname, undefined);
  });

  it('cable schedules: no guessed ports on routers, plain IP / Model columns left alone, names beat models and kinds', () => {
    const p = project([dev('sw', 'switch-24-poe', { name: 'SW' }), dev('rt', 'wifi-router', { name: 'Home router' }), dev('ph', 'phone', { name: 'Desk phone' })]);
    const opts = { activePageId: 'pg', createMissing: true, newStencilId: 'workstation', newId: (() => { let i = 0; return () => `n${i++}`; })() };
    const headers = ['From', 'Port', 'To', 'Jack', 'IP', 'MAC', 'Model'];
    const m = autoMapCables(headers);
    assert.equal(m.toIp, -1); assert.equal(m.toModel, -1);
    const plan = planCableImport(p, { headers, rows: [
      ['SW', '5', 'Home router', 'LAN 3', '', '', ''], ['SW', '6', 'Desk phone', 'LAN', '', '', ''], ['SW', '7', 'Desk phone', 'Port 1', '', '', ''],
      ['SW', '8', 'Front desk PC', '', '10.0.0.2', '', 'Catalyst 9300'], ['SW', 'Gi2/0/14', 'Bridge St office PC', '', '', '', ''],
    ] }, m, st, opts);
    assert.ok(plan.skipped.some((x) => /Home router has no port/.test(x.reason)), JSON.stringify(plan.skipped));
    assert.ok(plan.skipped.some((x) => x.row === 4), 'the phone has one network port: the second cable is not put on its PC port');
    assert.equal(plan.devices.find((d) => d.name === 'Front desk PC')?.stencilId, 'workstation');
    assert.ok(plan.skipped.some((x) => /stack member 2/.test(x.reason)), JSON.stringify(plan.skipped));
    const t = { headers: ['From device', 'From port', 'To device', 'To port', 'To kind'], rows: [['SW', '9', 'Lobby camera', 'eth0', 'workstation']] };
    assert.equal(planCableImport(p, t, autoMapCables(t.headers), st, opts).devices[0]?.stencilId, 'camera');
  });

  it('a switch that is not drawn yet is added as a switch with enough ports', () => {
    const lines = ['BIG2#show cdp neighbors', 'Device ID        Local Intrfce     Holdtme    Capability  Platform  Port ID'];
    for (let i = 1; i <= 30; i++) lines.push(`PC-${i}           Gig 1/0/${i}        150        H           Dell      eth0`);
    const p = project([]);
    const { table } = switchRows(p, parseSwitchOutput(lines.join('\n')), 'BIG2');
    const opts = { activePageId: 'pg', createMissing: true, newStencilId: 'workstation', newId: (() => { let i = 0; return () => `n${i++}`; })() };
    const plan = planCableImport(p, table, autoMapCables(table.headers), st, opts);
    assert.equal(plan.cables.length, 30, JSON.stringify(plan.skipped.slice(0, 2)));
    assert.equal(plan.devices.find((d) => d.name === 'BIG2')?.stencilId, 'switch-48-poe', 'PoE: phones, APs and cameras');
  });

  it('Dell, UniFi / Netgear, Cisco SB, Extreme, FortiSwitch, Comware, MikroTik, Junos detail and tables, Linux', () => {
    const n = (txt: string[]) => parseSwitchOutput(txt.join('\n')).neighbors.map((x) => [x.localPort, x.remote, x.remotePort ?? '']);
    assert.deepEqual(n([
      'OS10# show lldp neighbors',
      'Loc PortID          Rem Host Name        Rem Port Id                 Rem Chassis Id',
      '--------------------------------------------------------------------------------------',
      'ethernet1/1/1       S4148-2              ethernet1/1/1               90:b1:1c:f4:a5:23',
    ]), [['ethernet1/1/1', 'S4148-2', 'ethernet1/1/1']]);
    assert.deepEqual(n([
      '(UBNT EdgeSwitch) #show lldp remote-device all',
      'Interface RemID   Chassis ID          Port ID           System Name',
      '--------- ------- ------------------- ----------------- -----------------',
      '0/1       1       00:11:22:33:44:55   0/24              core-sw',
    ]), [['0/1', 'core-sw', '0/24']]);
    const sb = parseSwitchOutput(['SG350#show lldp neighbors',
      '  Port        Device ID          Port ID          System Name    Capabilities  TTL',
      '--------- ----------------- ----------------- ----------------- ------------ -----',
      'gi1/0/1    00:11:22:33:44:55  gi1/0/24          switch2          B, R         98'].join('\n')).neighbors;
    assert.deepEqual(sb.map((x) => [x.localPort, x.remote, x.remotePort, x.kind]), [['gi1/0/1', 'switch2', 'gi1/0/24', 'switch']]);
    assert.deepEqual(n([
      'X460.1 # show lldp neighbors',
      'Port     Chassis ID           Port ID              TTL  Age  System Name',
      '===============================================================================',
      '1:1      00:04:96:1F:A5:43    1:1                  120   23  X460-48t',
    ]), [['1:1', 'X460-48t', '1:1']]);
    const fs = parseSwitchOutput(['FS224D # get switch lldp neighbors-summary',
      '  Portname    Status   Device-name               TTL   Capability  MED-type  Port-ID',
      '  __________  _______  ________________________  ____  __________  ________  _______',
      '  port1       Up       FS224D3W00000001          120   BR          -         port1'].join('\n')).neighbors;
    assert.deepEqual(fs.map((x) => [x.localPort, x.remote, x.remotePort]), [['port1', 'FS224D3W00000001', 'port1']]);
    assert.deepEqual(n([
      '<HPE>display lldp neighbor-information list',
      'System Name         Local Interface Chassis ID      Port ID',
      'Sysname-2           GE1/0/1         3822-d666-ba00  GigabitEthernet1/0/2',
    ]), [['GE1/0/1', 'Sysname-2', 'GigabitEthernet1/0/2']]);
    assert.deepEqual(n([
      '<HPE>display lldp neighbor-information',
      'LLDP neighbor-information of port 1[GigabitEthernet1/0/1]:',
      ' Chassis ID              : 3822-d666-ba00',
      ' Port ID                 : GigabitEthernet1/0/2',
      ' System name             : Sysname-2',
      ' Management address      : 10.0.0.2',
    ]), [['GigabitEthernet1/0/1', 'Sysname-2', 'GigabitEthernet1/0/2']]);
    assert.deepEqual(n([
      '[admin@MikroTik] > /ip neighbor print',
      ' # INTERFACE ADDRESS          MAC-ADDRESS       IDENTITY   VERSION    BOARD',
      ' 0 ether1    192.168.88.2     00:0C:42:00:00:01 hAP-office 6.48.6     RB951',
    ]), [['ether1', 'hAP-office', '']]);
    assert.deepEqual(n([
      'admin@EX> show lldp neighbors interface ge-0/0/1',
      'LLDP Neighbor Information:',
      'Local Information:',
      'Index: 2 Time to live: 120 Time mark: Tue Dec  9 10:00:00 2026 Age: 20 secs',
      'Local Interface    : ge-0/0/1',
      'Chassis ID         : 00:11:22:33:44:01',
      'Port ID            : ge-0/0/0',
      'System name        : ex-dist-1',
    ]), [['ge-0/0/1', 'ex-dist-1', 'ge-0/0/0']]);
    const tables = parseSwitchOutput([
      'admin@EX> show ethernet-switching table',
      '   Vlan                MAC                 MAC      Age    Logical',
      '   name                address             flags           interface',
      '   default             00:aa:bb:cc:dd:ee   D        -      ge-0/0/3.0',
      'admin@EX> show arp no-resolve',
      'MAC Address       Address         Interface         Flags',
      '00:aa:bb:cc:dd:ee 10.0.0.30       irb.0             none',
      'X460.1 # show fdb',
      'MAC                     VLAN Name( Tag)  Age  Flags         Port / Virtual Port List',
      '00:04:96:1f:a5:44       Default(0001) 0000  d m           1:7',
      '[admin@MikroTik] > /interface bridge host print',
      ' #       MAC-ADDRESS        VID ON-INTERFACE            BRIDGE',
      ' 0   D   B8:69:F4:11:22:33      ether2                  bridge',
      ' 1   DL  B8:69:F4:00:00:01      bridge                  bridge',
      'OS10# show mac address-table',
      'VlanId        Mac Address           Type          Interface',
      '1             00:00:15:c6:ca:49     dynamic       ethernet1/1/5',
      'FS224D # diagnose switch mac-address list',
      'MAC: 00:0c:29:aa:bb:cc  VLAN: 10 Port: port3(port-id 3)',
      '$ ip neigh',
      '192.168.1.50 dev eth0 lladdr 00:11:22:33:44:99 REACHABLE',
    ].join('\n'));
    assert.deepEqual(tables.macs.map((x) => [x.mac, x.port]), [
      ['00aabbccddee', 'ge-0/0/3.0'], ['000496 1fa544'.replace(' ', ''), '1:7'], ['b869f4112233', 'ether2'], ['000015c6ca49', 'ethernet1/1/5'], ['000c29aabbcc', 'port3'],
    ]);
    assert.deepEqual(tables.arps.map((x) => x.ip), ['10.0.0.30', '192.168.1.50']);
  });

  it('the ARP tables the dialog lists', () => {
    const o = parseSwitchOutput([
      'X460.1 # show iparp',
      'VR       Destination      Mac                Age  Static  VLAN     VID   Port',
      'VR-Default 10.0.0.1       00:04:96:aa:bb:01  1    NO      Default  1     1:1',
      '[admin@MikroTik] > /ip arp print',
      ' #   ADDRESS         MAC-ADDRESS       INTERFACE',
      ' 0 D 192.168.88.10   00:11:22:33:44:02 bridge',
      'SG350#show arp',
      'VLAN    Interface     IP address        HW address          status',
      'vlan 1  gi1/0/1       10.0.0.5          00:11:22:33:44:03   dynamic',
      'OS10# show ip arp',
      'Address        Hardware Address    Interface       Egress Interface',
      '10.0.0.6       00:11:22:33:44:04   vlan1           ethernet1/1/1',
      'OS6#show arp',
      'IP Address       MAC Address        Interface  Type   Age',
      '10.0.0.7         0011.2233.4405     Vl1        Dynamic 0h 1m',
    ].join('\n'));
    assert.deepEqual(o.arps.map((x) => x.ip), ['10.0.0.1', '192.168.88.10', '10.0.0.5', '10.0.0.6', '10.0.0.7']);
  });

  it('more prompts, a log of several switches, MikroTik 7, Extreme fdb, FortiSwitch, Dell "Not Advertised"', () => {
    const log = `[admin@MikroTik] > /interface bridge host print
Flags: D - DYNAMIC; L - LOCAL
Columns: MAC-ADDRESS, VID, ON-INTERFACE, BRIDGE
 #    MAC-ADDRESS        VID  ON-INTERFACE  BRIDGE
 0 D  B8:69:F4:11:22:33   10  ether2,bridge bridge
(GS728TP) #show mac-addr-table
VLAN ID  MAC Address         Interface  IfIndex  Status
-------  -----------------  ---------  -------  --------
1        00:11:22:33:44:01  g5         5        Learned
* X460.5 # show fdb
Mac                     Vlan       Age  Flags         Port / Virtual Port List
------------------------------------------------------------------------------
00:11:22:33:44:02    Default(0001) 0000  d m           1:7
FS1D24 # diagnose switch mac-address list
MAC: 00:11:22:33:44:03  VLAN: 10 Port: port4(port-id 4)
MAC: 01:00:5e:00:00:fb  VLAN: 10 Port: port4(port-id 4)
MAC: 00:11:22:33:44:04  VLAN: 1 Port: internal(port-id 29)
`;
    const o = parseSwitchOutput(log);
    assert.deepEqual(o.hosts, ['MikroTik', 'GS728TP', 'X460', 'FS1D24']);
    assert.deepEqual(o.macs.map((m) => [m.host, m.port]), [['MikroTik', 'ether2'], ['GS728TP', 'g5'], ['X460', '1:7'], ['FS1D24', 'port4']]);
    const parts = splitByHost(o);
    assert.equal(parts.length, 4);
    assert.deepEqual(parts.map((x) => x.macs.length), [1, 1, 1, 1]);
    const dell = parseSwitchOutput(`OS10# show lldp neighbors
Loc PortID          Rem Host Name     Rem Port Id                    Rem Chassis Id
--------------------------------------------------------------------------------------
ethernet1/1/1       Not Advertised    00:11:22:33:44:aa              00:11:22:33:44:aa
`);
    assert.equal(dell.neighbors[0].remote, '00:11:22:33:44:aa');
  });

  it('Junos ELS MAC table and LLDP detail, Comware, Aruba per port, Nexus, Cisco SB', () => {
    const junos = parseSwitchOutput(`admin@EX2300> show ethernet-switching table
MAC flags (S - static MAC, D - dynamic MAC)
Vlan                MAC                 MAC      Age    Logical                NH        RTR
name                address             flags           interface              Index     ID
default             00:aa:bb:cc:dd:ee   D        -      ge-0/0/3.0             0         0
admin@EX2300> show lldp neighbors interface ge-0/0/1
Local Interface    : ge-0/0/1
Chassis ID         : 00:11:22:33:44:55
Port ID            : 514
Port ID subtype    : Locally assigned
Port description   : ge-0/0/12
System name        : EX-CORE
`);
    assert.equal(junos.macs[0].port, 'ge-0/0/3.0');
    assert.deepEqual([junos.neighbors[0].localPort, junos.neighbors[0].remotePort], ['ge-0/0/1', 'ge-0/0/12']);
    const cw = parseSwitchOutput(`<HPE>display mac-address
MAC ADDR       VLAN ID  STATE          PORT INDEX                AGING TIME(s)
0011-2233-4455  1        Learned        GigabitEthernet1/0/5      AGING
`);
    assert.equal(cw.macs[0].port, 'GigabitEthernet1/0/5');
    assert.equal(canonPort('GE1/0/5'), canonPort('GigabitEthernet1/0/5'));
    assert.equal(canonPort('XGE1/0/49'), canonPort('Ten-GigabitEthernet1/0/49'));
    const aruba = parseSwitchOutput(`SW# show mac-address 5
 Status and Counters - Port Address Table - Port 5
  MAC Address   VLANs
  ------------- ------
  001122-334455 1
`);
    assert.deepEqual(aruba.macs.map((m) => [m.mac, m.port]), [['001122334455', '5']]);
    const nx = parseSwitchOutput(`N9K# show mac address-table
   VLAN     MAC Address      Type      age     Secure NTFY Ports/SWID.SSID.LID
---------+-----------------+--------+---------+------+----+------------------
*   10     0050.5689.1234   dynamic  0         F      F    Eth1/5
*   10     0050.5689.9999   dynamic  0         F      F    vPC Peer-Link
`);
    assert.deepEqual(nx.macs.map((m) => m.port), ['Eth1/5']);
    const sb = parseSwitchOutput(`SG350#show cdp neighbors
Device ID        Local      Adv  Time To Capability   Platform     Port ID
                 Interface  Ver. Live
---------------- ---------- ---- ------- ----------- ------------ -----------
SEP00AABBCCDDEE  gi1/0/5    2    157     H P         IP Phone 7960 Port 1
SG350#show mac address-table
  Vlan        Mac Address         Port       Type
-------- --------------------- ---------- ----------
   1       00:11:22:33:44:66        0         self
   1       00:11:22:33:44:77     gi1/0/9    dynamic
More: <space>,  Quit: q or CTRL+Z, One line: <return>
`);
    assert.deepEqual([sb.neighbors[0].remote, sb.neighbors[0].localPort, sb.neighbors[0].kind], ['SEP00AABBCCDDEE', 'gi1/0/5', 'phone']);
    assert.deepEqual(sb.macs.map((m) => m.port), ['gi1/0/9']);
  });

  it('a long line without a colon, or of dashes, is read quickly', () => {
    const t0 = performance.now();
    parseSwitchOutput(`SW#show lldp neighbors detail\n${'a '.repeat(20000)}x\n${'-'.repeat(50000)}x\n`);
    // Long runs of spaces, in any mode.
    parseSwitchOutput(`SW#show lldp neighbors detail\n${' '.repeat(100000)}a\n${' '.repeat(100000)}a\nSW#show mac address-table\n${' '.repeat(50000)}a\n`);
    assert.ok(performance.now() - t0 < 800, `${Math.round(performance.now() - t0)} ms`);
  });

  it('a Cisco AP in LLDP detail, Comware 7 "Port/NNI", older EXOS LLDP and slot:port, a 24-port switch with uplinks 25-28', () => {
    const ap = parseSwitchOutput(['SW#show lldp neighbors detail', 'Local Intf: Gi1/0/5', 'Chassis id: 00aa.bb11.2233', 'Port id: Gi0', 'System Name: Lobby-9120',
      'System Description:', 'Cisco AP Software, C9120AXI-B, 17.9', 'Enabled Capabilities: B', ''].join('\n'));
    assert.equal(ap.neighbors[0]?.kind, 'access point', JSON.stringify(ap.neighbors));
    const cw = parseSwitchOutput(['<HPE>display mac-address', 'MAC Address    VLAN ID  State          Port/NNI                 Aging', '0011-2233-4455 10       Learned        GE1/0/7                  Y', ''].join('\n'));
    assert.deepEqual(cw.macs.map((m) => m.port), ['GE1/0/7']);
    const ex = parseSwitchOutput(['X670-Core.1 # show lldp neighbors', 'Port  Neighbor Chassis ID    Neighbor Port ID  TTL  Age  NumNeighbors', '1:5   00:04:96:11:22:33     1:49              120  10   1', ''].join('\n'));
    assert.deepEqual(ex.neighbors.map((n) => [n.localPort, n.remotePort]), [['1:5', '1:49']], JSON.stringify(ex));
    const sb = parseSwitchOutput(['SW#show cdp neighbors', 'Device ID  Local Intrfce  Holdtme  Capability  Platform  Port ID', 'CORE  Gig 1/0/26  150  R S I  WS-C3850  Ten 1/1/1', ''].join('\n'));
    const { table } = switchRows(project([]), sb, 'IDF3');
    assert.ok(table.rows.length && table.rows.every((r) => r[9] !== undefined), JSON.stringify(table));
    const p = project([dev('IDF3', 'switch-24-poe'), dev('CORE', 'switch-core-24sfp')]);
    const n = { i: 0 };
    const x = planCableImport(p, table, autoMapCables(table.headers), st, { createMissing: true, newStencilId: 'workstation', activePageId: 'pg', newId: () => `n${n.i++}` });
    assert.deepEqual(x.cables.map((c) => c.sourceHandle), ['SFP2'], JSON.stringify(x.skipped));
  });
});

