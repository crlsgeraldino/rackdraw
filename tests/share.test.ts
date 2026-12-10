/*
 * 1.25: the contractor copy and the IT Glue export.
 */
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { unzipSync, strFromU8 } from 'fflate';
import { configType, itGlueCsv, itGlueRows, itGlueZip, itgPhone, manufacturerOf, splitAddress, splitName } from '../src/lib/itglue';
import { ALL_REDACT, redactProject, scrubAddresses, scrubIds, scrubPeople, scrubSecrets } from '../src/lib/redact';
import { STENCIL_MAP } from '../src/lib/stencils';
import type { CableEdge, DeviceNode, Project, StencilDef } from '../src/lib/types';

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
    assert.deepEqual(x.skipped, { passive: 1, endpoints: 0, retired: 1, unnamed: 0, rackPdus: 0, contacts: 0 });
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

  it('IT Glue: no two configurations with the same match key, plain IPs, names split sensibly, safe cells', () => {
    const p = client();
    p.pages[0].nodes.push(dev('sw2', 'switch-48', { name: 'Core SW', ip: '10.0.10.3/24' }), dev('ph', 'smartphone', { name: 'Boss phone' }),
      dev('srv', 'my-img', { name: 'Dell PowerEdge R740 server' }), dev('sfp', 'sfp-module', { name: 'SFP1' }));
    p.site = 'S'.repeat(130);
    const custom = (id: string) => (id === 'my-img' ? ({ ...STENCIL_MAP['workstation'], id, name: 'R740', category: 'Imported', custom: true }) as unknown as StencilDef : st(id));
    const x = itGlueRows(p, custom, { organization: 'Acme', endpoints: false, retired: false });
    const names = x.configurations.map((r) => r[1]);
    assert.ok(names.includes('Core SW') && names.includes('Core SW (10.0.10.3)'), names.join('|'));
    assert.equal(x.configurations.find((r) => r[1] === 'Core SW (10.0.10.3)')?.[5], '10.0.10.3', 'no /24 on primary_ip');
    assert.equal(x.configurations.find((r) => r[1].startsWith('Dell'))?.[2], 'Server', 'an imported server shape is a Server, not an end device');
    assert.ok(!names.includes('SFP1'), 'a module is not a configuration');
    assert.equal(configType(dev('m', 'smartphone'), st('smartphone')), 'Mobile Device');
    assert.ok(x.locations[0][1].length <= 100);
    assert.equal(x.configurations[1][4], '', '"Core SW" is not a host name');
    assert.deepEqual(splitName('Dr. Jane van der Berg'), ['Jane', 'van der Berg']);
    assert.deepEqual(splitName('Smith, John'), ['John', 'Smith']);
    assert.deepEqual(splitName('Bob Jones Jr.'), ['Bob', 'Jones Jr.']);
    assert.deepEqual(splitName('Cher'), ['Cher', '']);
    assert.equal(itGlueCsv(['a'], [['-cmd|calc'], ['+SUM(1)'], ['+1 (555) 010-0100'], ['-5']]), "a\r\n'-cmd|calc\r\n'+SUM(1)\r\n+1 (555) 010-0100\r\n-5\r\n");
  });

  it('contractor copy: addresses go from every text field, the change log goes, off-page links stay', () => {
    const p = client();
    p.notes = 'core at 10.9.9.9';
    p.changeLog = [{ id: 'c', at: 0, kind: 'edit', summary: 'x', detail: 'Serial: SN1 → SN2' }] as unknown as Project['changeLog'];
    p.pages[0].name = 'VLAN 10.0.10.0/24';
    (p.pages[0].nodes[2].data as Record<string, unknown>).name = 'PC ip10.0.10.20';
    p.pages[0].nodes.push({ id: 'o', type: 'shape', position: { x: 0, y: 0 }, data: { kind: 'offpage', text: 'To IDF', link: 'page:pg2' } } as never);
    p.pages[0].nodes.push({ id: 'img', type: 'shape', position: { x: 0, y: 0 }, data: { kind: 'image', src: 'data:image/png;base64,AAAA' } } as never);
    p.compliance = { flows: [{ id: 'f', name: 'Backup to 203.0.113.77', from: 'ext:203.0.113.77', to: 'sw', notes: 'x' }] } as unknown as Project['compliance'];
    const only = redactProject(p, { ...ALL_REDACT, notes: false, people: false, money: false, identifiers: false, photos: false, myFields: false });
    const json = JSON.stringify(only);
    for (const leak of ['10.9.9.9', '10.0.10.0', 'ip10.0.10.20', '203.0.113.77', 'SN2']) assert.ok(!json.includes(leak), leak);
    const all = redactProject(p, ALL_REDACT);
    assert.equal((all.pages[0].nodes.find((n) => n.id === 'o')?.data as { link?: string }).link, 'page:pg2');
    assert.ok(!all.pages[0].nodes.some((n) => n.id === 'img'), 'pasted pictures go with photos');
    assert.equal(scrubAddresses('fe80::1 and 2001:db8::5 at 10:30, 001122334455'), 'x::x and x::x at 10:30, xx:xx:xx:xx:xx:xx');
  });

  it('IT Glue phones drop the +1 country code', () => {
    assert.equal(itgPhone('+1 (212) 555-0100'), '212-555-0100');
    assert.equal(itgPhone('212.555.0100 ext 22'), '212-555-0100 x22');
    assert.equal(itgPhone('+44 20 7946 0958'), '+44 20 7946 0958');
    assert.equal(itgPhone(''), '');
    assert.equal(itgPhone('x123'), 'x123');
    assert.deepEqual(splitName('dana.smith@example.com'), ['dana', 'smith']);
    assert.equal(manufacturerOf({ data: { model: 'Lexmark MS431' } } as DeviceNode, undefined), 'Lexmark');
    assert.equal(manufacturerOf({ data: { model: 'MS120-8LP' } } as DeviceNode, undefined), 'Cisco Meraki');
  });
  it('contractor copy scrubs typed secrets, labelled ids and known client values, keeps version numbers', () => {
    assert.equal(scrubAddresses('IOS 15.2.7.3 on 10.0.0.1'), 'IOS 15.2.7.3 on x.x.x.x');
    assert.equal(scrubAddresses('firmware v6.5.54.1'), 'firmware v6.5.54.1');
    assert.equal(scrubSecrets('Door code: 4471#, wifi password Summer2026!'), 'Door code: (removed), wifi password (removed)');
    assert.equal(scrubSecrets('door code with the manager'), 'door code with the manager');
    assert.equal(scrubIds('Circuit ID: CKT-998877 and serial cable'), 'Circuit ID: (removed) and serial cable');
  });

  it('text in note and table shapes loses the client values it repeats', () => {
    const p = client();
    const n = p.pages[0].nodes;
    (n.find((x) => x.id === 'n')!.data as { text: string }).text = 'Ask Dana Q. Smith. FW serial SN1234, circuit C-9001 · door code: 4471 · IOS 15.2.7.3';
    (n.find((x) => x.id === 'fw')!.data as { serial: string }).serial = 'SN1234';
    (n.find((x) => x.id === 't')!.data as { cells: string[][] }).cells = [['Contact', 'Phone'], ['Dana Q. Smith', '+1 555 0100']];
    const c = redactProject(p, { ...ALL_REDACT, notes: false });
    const all = JSON.stringify(c);
    assert.ok(all.includes('Ask (removed)'), all);
    for (const gone of ['Dana Q. Smith', 'SN1234', 'C-9001', '4471', '555 0100']) assert.ok(!all.includes(gone), gone);
    assert.ok(all.includes('IOS 15.2.7.3'));
  });

  it('secrets: more ways of writing them, and plain words after a label stay', () => {
    const t = (x: string) => scrubSecrets(x);
    assert.equal(t('enable secret 5 $1$abc$xyz'), 'enable secret 5 (removed)');
    assert.equal(t('password 0 Cisco123'), 'password 0 (removed)');
    assert.equal(t('snmp community Publ1c'), 'snmp community (removed)');
    assert.equal(t('alarm 4455 at the back door'), 'alarm (removed) at the back door');
    assert.equal(t('wifi password is "summer fun"'), 'wifi password is (removed)');
    assert.equal(t('login admin:pw'), 'login admin:(removed)');
    assert.equal(t('admin / P@ss'), 'admin / (removed)');
    assert.equal(t('https://admin:hunter2@10.0.0.1/'), 'https://admin:(removed)@10.0.0.1/');
    for (const keep of ['password policy enforced', 'Pin 12 rack', 'PSK rotated quarterly', 'Alarm: Panel by the back door; code in the password vault']) assert.equal(t(keep), keep);
  });
  it('secrets after a label go even when they are plain words; several on one line; a second label', () => {
    const S = (x: string) => scrubIds(scrubSecrets(x));
    const gone: [string, string][] = [
      ['Password: correct horse battery', 'Password: (removed)'], ['wifi password: letmein', 'wifi password: (removed)'],
      ['the password is purple', 'the password is (removed)'], ['password = monkey', 'password = (removed)'],
      ['user admin / pass Hunter2', 'user admin / pass (removed)'], ['root / toor', 'root / (removed)'],
      ['Garage door code: 1234', 'Garage door code: (removed)'], ['Alarm: Alarm code 4455#', 'Alarm: Alarm code (removed)'],
      ['Alarm: code 4471', 'Alarm: code (removed)'], ['wifi pw Summer2024', 'wifi pw (removed)'],
      ['Alarm: 4512 / gate #9911 / wifi pass: Summer2024', 'Alarm: (removed) / gate #(removed) / wifi pass: (removed)'],
      ['door code 4471 / alarm 1234', 'door code (removed) / alarm (removed)'], ['Alarm code: 4471 at the back door', 'Alarm code: (removed) at the back door'],
      ['creds admin / pw: X9', 'creds admin / pw: (removed)'], ['Password: hunter. Call Bob', 'Password: (removed) Call Bob'],
    ];
    for (const [x, want] of gone) assert.equal(S(x), want, x);
    for (const keep of ['Password: required', 'the password is set in the vault', 'Lock 12', 'Safe 3', 'Gate 4 loading dock', 'PDU on circuit 120V',
      'account 2026 growth', 'Asset 300 desks', 'license 2025 renewal']) assert.equal(S(keep), keep);
    // Long hostile text stays quick.
    const t0 = Date.now();
    scrubSecrets(`${'a.'.repeat(100000)}@`); scrubSecrets(`a@${'b-'.repeat(50000)}`); scrubSecrets(`password: ${'x '.repeat(50000)}`);
    assert.ok(Date.now() - t0 < 500, `${Date.now() - t0} ms`);
  });
  it('a key named like an Object method does not break the copy', () => {
    const p = client();
    const fw = p.pages[0].nodes.find((x) => x.id === 'fw') as DeviceNode;
    (fw.data as unknown as { ports: unknown }).ports = { toString: { description: 'uplink 10.0.0.1' }, hasOwnProperty: { x: 'a' } };
    const c = JSON.stringify(redactProject(p, ALL_REDACT));
    assert.ok(!c.includes('10.0.0.1'));
  });
  it('ids, addresses and phones: the right ones', () => {
    assert.equal(scrubIds('Serial0/0/0 to the ISP, circuit 20A breaker'), 'Serial0/0/0 to the ISP, circuit 20A breaker');
    assert.equal(scrubIds('Service tag 7XK2Q93, SN: FDO1234X'), 'Service tag (removed), SN: (removed)');
    assert.equal(scrubIds('SNMPv3 on'), 'SNMPv3 on');
    assert.equal(scrubAddresses('FW 192.168.1.1, POS 10.0.30.5, v6.5.54.1'), 'FW x.x.x.x, POS x.x.x.x, v6.5.54.1');
    assert.equal(scrubAddresses('IP:2001:db8::5 and ::ffff:10.0.0.1, MAC 0011:2233:4455'), 'IP:x::x and x::x, MAC xx:xx:xx:xx:xx:xx');
    assert.equal(scrubPeople('Call +44 20 7946 0958 or +49 30 12345678 or (212) 555-0100'), 'Call (phone) or (phone) or (phone)');
    assert.equal(scrubPeople('Port 555-0142, date 2024-01-05\n555 0100'), 'Port 555-0142, date 2024-01-05\n555 0100');
  });
  it('the copy leaves references, numbers and pictures alone and scrubs a circuit kind', () => {
    const p = client();
    const fw = p.pages[0].nodes.find((x) => x.id === 'fw')!.data as Record<string, unknown>;
    fw.serial = '12';
    fw.vlan = '12';
    fw.circuit = { kind: 'Fiber from 10.1.1.1' };
    fw.extraFields = JSON.parse('{"__proto__": "10.0.0.9"}');
    const c = redactProject(p, { ...ALL_REDACT, notes: false, myFields: false });
    const d = c.pages[0].nodes.find((x) => x.id === 'fw')!.data as Record<string, unknown>;
    assert.equal(d.vlan, '12');
    assert.equal((d.circuit as { kind: string }).kind, 'Fiber from x.x.x.x');
    assert.equal(Object.getPrototypeOf(d.extraFields), Object.prototype);
    assert.equal(JSON.stringify(d.extraFields), '{"__proto__":"x.x.x.x"}');
  });

  it('IT Glue: phones, dates, names, makers, types, addresses and formula cells done properly', () => {
    assert.equal(itgPhone('+1 212 555 0100x12'), '212-555-0100 x12');
    assert.equal(itgPhone('1 012 555 0100'), '1 012 555 0100', 'area codes start 2–9');
    assert.equal(itgPhone('+44 1234 567890'), '+44 1234 567890');
    assert.deepEqual(splitName('Dr.'), ['Dr.', '']);
    assert.deepEqual(splitName('Dr. Patel'), ['Dr.', 'Patel']);
    assert.deepEqual(splitName('Dana Smith (IT) <dana@example.com>'), ['Dana', 'Smith']);
    assert.deepEqual(splitAddress('1 Main St\nSuite 4\nSpringfield, IL 62701\nUSA'), { address1: '1 Main St', address2: 'Suite 4', city: 'Springfield', region: 'IL', postal: '62701', country: 'USA' });
    assert.deepEqual(splitAddress('9 King St W, Toronto ON M5V 2T6'), { address1: '9 King St W', address2: '', city: 'Toronto', region: 'ON', postal: 'M5V 2T6', country: '' });
    const mk = (model: string) => manufacturerOf(dev('x', 'workstation', { model }), undefined);
    assert.deepEqual(['MX68', 'CBS350-24P', 'FAP-231F', 'DS920+', 'ProLiant DL380', 'Axis Bank kiosk', 'Surface Pro 9', 'SIP-T54W'].map(mk), ['Cisco Meraki', 'Cisco', 'Fortinet', 'Synology', 'HPE', '', 'Microsoft', 'Yealink']);
    assert.equal(configType(dev('p', 'ip-pbx'), st('ip-pbx')), 'Phone System');
    assert.equal(configType(dev('n', 'nvr'), st('nvr')), 'Video Recorder');
    assert.equal(itGlueCsv(['organization', 'notes'], [['-Plus Corp', '- check the UPS'], ['=x', '-2+3']]), "organization,notes\r\n-Plus Corp,- check the UPS\r\n'=x,'-2+3\r\n");
    const p = client();
    const nodes = p.pages[0].nodes;
    nodes.push(dev('a', 'switch-48', { name: 'Core SW (2)' }), dev('b', 'switch-48', { name: 'Core SW' }), dev('c', 'switch-48', { name: 'Core SW' }),
      dev('d', 'router', { name: 'R1', ip: 'DHCP', purchaseDate: '2024-13-45', notes: 'wifi password: Summer2026!' }));
    p.contacts = [...(p.contacts ?? []), { id: 'z', name: '' }, { id: 'y', name: 'Lee Park', email: 'lee@x.com; lee2@x.com' }];
    p.racks![0].items.push({ id: 'pz', kind: 'pdu', u: 1, height: 1, depth: 'rear' } as never);
    const x = itGlueRows(p, st, { organization: 'Acme', endpoints: true, retired: true });
    const names = x.configurations.filter((r) => r[2] === 'Switch').map((r) => r[1].toLowerCase());
    assert.equal(new Set(names).size, names.length, names.join('|'));
    const r1 = x.configurations.find((r) => r[1] === 'R1')!;
    assert.equal(r1[5], '');
    assert.equal(r1[15], '');
    assert.match(r1[14], /IP: DHCP/);
    assert.match(r1[14], /Purchased: 2024-13-45/);
    assert.match(r1[14], /wifi password: \(removed\)/);
    assert.equal(x.contacts.find((c) => c[1] === 'Lee')?.[5], 'lee@x.com');
    assert.equal(x.skipped.contacts, 1);
    assert.equal(x.skipped.rackPdus, 1);
  });
});

