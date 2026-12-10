/*
 * 1.25: the contractor copy and the IT Glue export.
 */
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { unzipSync, strFromU8 } from 'fflate';
import { configType, itGlueCsv, itGlueRows, itGlueZip, manufacturerOf } from '../src/lib/itglue';
import { ALL_REDACT, redactProject, scrubAddresses } from '../src/lib/redact';
import { STENCIL_MAP } from '../src/lib/stencils';
import type { CableEdge, DeviceNode, Project } from '../src/lib/types';

const st = (id: string) => STENCIL_MAP[id];
const dev = (id: string, stencilId: string, extra: Record<string, unknown> = {}): DeviceNode =>
  ({ id, type: 'device', position: { x: 0, y: 0 }, data: { stencilId, name: id, ...extra } }) as DeviceNode;

const client = (): Project => ({
  id: 'p', name: 'Acme Dental', site: 'Main St', address: '1 Main St, Springfield', contact: 'Dana', notes: 'gate code in vault', activePageId: 'pg', createdAt: 0, updatedAt: 0,
  contacts: [{ id: 'c1', name: 'Dana Q. Smith', role: 'Office manager', phone: '+1 555 0100', email: 'dana@example.com', afterHours: true }],
  access: { hours: 'Mon–Fri 8–5', alarm: 'Code with the office manager' },
  renewals: [{ id: 'r', kind: 'Domain', name: 'acme.example' }],
  quote: { laborRate: 120 } as unknown as Project['quote'],
  vlans: [{ id: 'v', vlan: '10', name: 'Data', subnet: '10.0.10.0/24', gateway: '10.0.10.1', notes: 'x' }],
  racks: [{ id: 'r1', name: 'Rack 1', units: 12, notes: 'key under mat', items: [{ id: 'i', kind: 'device', nodeId: 'sw', u: 10, height: 1, depth: 'full' }] }],
  pages: [{
    id: 'pg', name: 'Network', kind: 'network',
    nodes: [
      dev('fw', 'firewall', { name: 'FW01', model: 'TZ470', ip: '10.0.10.1', serial: 'SN1', notes: 'admin at https://10.0.10.1', extraFields: [{ label: 'WAN IP', value: '203.0.113.9' }], circuit: { carrier: 'ISP', circuitId: 'C-9', staticIps: '203.0.113.8/29', monthlyCost: 99 } }),
      dev('sw', 'switch-24-poe', { name: 'Core SW', model: 'USW-24-PoE', ip: '10.0.10.2', mac: '00:11:22:33:44:55', purchaseDate: '2024-01-05', warrantyEnd: '2027-01-05', status: 'active', ports: { P1: { ip: '10.0.10.50', notes: 'cam', description: 'Cam 10.0.10.50' } } }),
      dev('pc', 'workstation', { name: 'Front Desk', ip: '10.0.10.20' }),
      dev('pp', 'patch-panel-24', { name: 'Panel A' }),
      dev('old', 'switch-8', { name: 'Old', status: 'retired' }),
      { id: 't', type: 'shape', position: { x: 0, y: 0 }, data: { kind: 'table', text: '', fill: '', stroke: '', textColor: '', fontSize: 12, cells: [['VLAN', 'Subnet'], ['10', '10.0.10.0/24']] } },
      { id: 'n', type: 'note', position: { x: 0, y: 0 }, data: { text: 'Printer at 10.0.10.30, MAC aa-bb-cc-dd-ee-ff', comments: [{ id: 'c', text: 'hi', at: 0 }] } },
    ] as Project['pages'][0]['nodes'],
    edges: [{ id: 'e', type: 'cable', source: 'fw', target: 'sw', data: { cable: 'Cat6', label: 'to 10.0.10.2' } } as CableEdge],
  }],
}) as unknown as Project;

describe('contractor copy', () => {
  it('takes out addresses, identifiers, people, money, notes and my fields; keeps the drawing', () => {
    const p = client();
    const c = redactProject(p, ALL_REDACT);
    const json = JSON.stringify(c);
    for (const secret of ['10.0.10', '203.0.113', '00:11:22', 'aa-bb-cc', 'SN1', 'C-9', 'Dana', 'vault', 'key under mat', 'acme.example', 'laborRate', '2027-01-05', 'admin at', '"hi"']) {
      assert.ok(!json.includes(secret), `${secret} is still in the copy`);
    }
    assert.equal(c.name, 'Acme Dental (contractor copy)');
    assert.equal(c.address, '1 Main St, Springfield', 'the contractor needs the address');
    assert.equal(c.pages[0].nodes.length, p.pages[0].nodes.length);
    assert.equal(c.pages[0].edges.length, 1);
    assert.equal(c.vlans?.[0].vlan, '10');
    const sw = c.pages[0].nodes.find((n) => n.id === 'sw') as DeviceNode;
    assert.equal(sw.data.model, 'USW-24-PoE');
    assert.deepEqual(sw.data.labelFields, ['name']);
    assert.equal(sw.data.ports?.P1.description, 'Cam x.x.x.x');
    assert.equal(scrubAddresses('net 10.1.2.0/24 gw 10.1.2.1'), 'net x.x.x.x/24 gw x.x.x.x');
    // The original is untouched.
    assert.equal((p.pages[0].nodes[0] as DeviceNode).data.ip, '10.0.10.1');
  });

  it('only what is ticked', () => {
    const c = redactProject(client(), { ...ALL_REDACT, addresses: false, people: false });
    assert.equal((c.pages[0].nodes[1] as DeviceNode).data.ip, '10.0.10.2');
    assert.equal(c.contacts?.length, 1);
    assert.equal((c.pages[0].nodes[1] as DeviceNode).data.serial, undefined);
  });
});

describe('IT Glue export', () => {
  it('types and manufacturers', () => {
    const p = client();
    const [fw, sw, pc] = p.pages[0].nodes as DeviceNode[];
    assert.equal(configType(fw, st('firewall')), 'Firewall');
    assert.equal(configType(sw, st('switch-24-poe')), 'Switch');
    assert.equal(configType(pc, st('workstation')), 'Workstation');
    assert.equal(manufacturerOf(sw, st('switch-24-poe')), 'Ubiquiti');
  });

  it('configurations, contacts and the location, as IT Glue reads them', () => {
    const x = itGlueRows(client(), st, { organization: 'Acme Dental, Inc.', endpoints: true, retired: false });
    assert.deepEqual(x.skipped, { passive: 1, endpoints: 0, retired: 1 });
    const names = x.configurations.map((r) => r[1]);
    assert.deepEqual(names, ['FW01', 'Core SW', 'Front Desk']);
    const sw = x.configurations[1];
    // organization, name, type, status, hostname, ip, gateway, mac, serial, asset, make, model, os notes, position, notes, purchased, warranty, location
    assert.deepEqual([sw[2], sw[3], sw[4], sw[5], sw[6], sw[7], sw[10], sw[11], sw[13], sw[15], sw[16], sw[17]],
      ['Switch', 'Active', '', '10.0.10.2', '10.0.10.1', '00:11:22:33:44:55', 'Ubiquiti', 'USW-24-PoE', 'Rack 1 U10', '2024-01-05', '2027-01-05', 'Main St']);
    assert.equal(x.configurations[0][4], 'FW01', 'a name without spaces is its hostname');
    assert.match(x.configurations[0][14], /WAN IP: 203\.0\.113\.9/);
    assert.deepEqual(x.contacts[0].slice(0, 7), ['Acme Dental, Inc.', 'Dana Q.', 'Smith', 'Office manager', 'Main St', 'dana@example.com', '+1 555 0100']);
    assert.deepEqual(x.locations[0].slice(0, 4), ['Acme Dental, Inc.', 'Main St', 'TRUE', '1 Main St, Springfield']);
    const csv = itGlueCsv(['organization', 'primary_phone'], [['Acme Dental, Inc.', '+1 555 0100'], ['=cmd', 'x']]);
    assert.equal(csv, 'organization,primary_phone\r\n"Acme Dental, Inc.",+1 555 0100\r\n\'=cmd,x\r\n');
    const files = unzipSync(itGlueZip(x, { organization: 'Acme Dental, Inc.', endpoints: true, retired: false }));
    assert.deepEqual(Object.keys(files).sort(), ['README - import into IT Glue.txt', 'configurations.csv', 'contacts.csv', 'locations.csv']);
    assert.ok(strFromU8(files['configurations.csv']).startsWith('organization,name,configuration_type,'));
    assert.ok(!strFromU8(files['configurations.csv']).startsWith('\ufeff'));
  });
});
