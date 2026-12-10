/*
 * 1.25: import from switch output (CDP / LLDP neighbours, MAC and ARP tables).
 */
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { autoMapCables, planCableImport } from '../src/lib/cableImport';
import { STENCIL_MAP } from '../src/lib/stencils';
import { canonPort, findLocal, normMac, parseSwitchOutput, switchRows } from '../src/lib/switchImport';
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
