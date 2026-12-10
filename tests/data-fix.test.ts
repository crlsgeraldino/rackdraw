/** Regression tests for the device-data findings (f08) and the date-import part of f11. */
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { strToU8, zipSync } from 'fflate';
import {
  applyImportChanges, autoMap, autoMapCustom, detectDateOrder, deviceListRows, excelSerialDate, missingColumns, normalizeCell,
  parseDateText, planImport, readXlsx, stencilForType, unguardCell, xlsxDateStyles, type Table,
} from '../src/lib/dataImport';
import { csvText } from '../src/lib/csv';
import { parseMeasureText, parseNumberText } from '../src/lib/numberText';
import { matchHost, movedIp, parseScan, applyScanRows, type ScanRow } from '../src/lib/scanImport';
import { writeXlsx } from '../src/lib/xlsx';
import { STENCILS } from '../src/lib/stencils';
import type { DeviceNode, Project } from '../src/lib/types';
import { useDiagram } from '../src/store/useDiagramStore';

const dev = (id: string, extra: Record<string, unknown> = {}, stencilId = 'server'): DeviceNode =>
  ({ id, type: 'device', position: { x: 0, y: 0 }, data: { stencilId, name: id, ...extra } }) as DeviceNode;
const proj = (nodes: DeviceNode[], extra: Partial<Project> = {}): Project =>
  ({ id: 'p', name: 'Client', activePageId: 'p1', createdAt: 0, updatedAt: 0, pages: [{ id: 'p1', name: 'Main', kind: 'network', nodes, edges: [] }], ...extra }) as unknown as Project;
const table = (rows: string[][], rowNumbers?: number[]): Table => ({ headers: rows[0], rows: rows.slice(1), rowNumbers });

/** The exported device list, as the import reads it back (CSV cells, with the formula guard). */
function exportedTable(p: Project): Table {
  const rows = deviceListRows(p, () => 'Server').map((r) => r.map((c) => csvText(c)));
  return table(rows);
}

describe('f08/f11 dates', () => {
  it('reads Excel serials, ISO dates with a time zone, and rejects impossible days', () => {
    assert.equal(normalizeCell('purchaseDate', '45366'), '2024-03-15');
    assert.equal(normalizeCell('warrantyEnd', '46461'), '2027-03-15');
    assert.equal(normalizeCell('warrantyEnd', '45658'), '2025-01-01');
    assert.equal(excelSerialDate(45366.5), '2024-03-15');
    assert.equal(excelSerialDate(44197, true), '2025-01-02');
    assert.equal(normalizeCell('warrantyEnd', '2026-12-10T00:00:00Z'), '2026-12-10');
    assert.equal(normalizeCell('warrantyEnd', '2026-12-10T23:30:00-08:00'), '2026-12-10');
    assert.equal(normalizeCell('warrantyEnd', '2026-02-30'), '');
    assert.equal(normalizeCell('warrantyEnd', '2027-02-29'), '');
    assert.equal(normalizeCell('warrantyEnd', '2028-02-29'), '2028-02-29');
    assert.equal(normalizeCell('warrantyEnd', '2026'), '');
  });
  it('reads day-first and month-first dates, and asks the order only when it could be either', () => {
    assert.equal(parseDateText('31/12/2026'), '2026-12-31');
    assert.equal(parseDateText('13/04/2025', 'mdy'), '2025-04-13');
    assert.equal(parseDateText('12/31/2026', 'dmy'), '2026-12-31');
    assert.equal(parseDateText('04/03/2025', 'dmy'), '2025-03-04');
    assert.equal(parseDateText('04/03/2025', 'mdy'), '2025-04-03');
    assert.equal(parseDateText('02.03.26', 'dmy'), '2026-03-02');
    assert.equal(parseDateText('31/02/2026'), '');
    assert.equal(parseDateText('15 Mar 2025'), '2025-03-15');
    assert.equal(parseDateText('March 1st, 2027'), '2027-03-01');
    assert.equal(parseDateText('15-Mar-25'), '2025-03-15');
    assert.equal(parseDateText('Tue Mar 15 2025 10:00'), '2025-03-15');
    assert.equal(parseDateText('soon'), '');
    assert.deepEqual(detectDateOrder(['13/04/2025', '02/03/2026', '']), { order: 'dmy', ambiguous: 1 });
    assert.deepEqual(detectDateOrder(['04/13/2025', '02/03/2026']), { order: 'mdy', ambiguous: 1 });
    assert.deepEqual(detectDateOrder(['02/03/2026', '2026-01-01']), { order: undefined, ambiguous: 1 });
  });
  it('the plan uses the chosen order and lists dates it cannot read', () => {
    const p = proj([dev('a'), dev('b')]);
    const t = table([['Name', 'Warranty ends'], ['a', '02/03/2026'], ['b', 'next year']]);
    const dmy = planImport(p, t, autoMap(t.headers), 'name', false, { dateOrder: 'dmy' });
    assert.equal(dmy.updates[0].changes[0].to, '2026-03-02');
    assert.deepEqual(dmy.unreadable, [{ row: 3, field: 'Warranty ends', value: 'next year' }]);
    const mdy = planImport(p, t, autoMap(t.headers), 'name', false, { dateOrder: 'mdy' });
    assert.equal(mdy.updates[0].changes[0].to, '2026-02-03');
  });
  it('a date cell in a real .xlsx (number + date style) is read as a date', async () => {
    const styles = '<styleSheet><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy;@"/><numFmt numFmtId="165" formatCode="&quot;Day&quot; 0"/></numFmts>' +
      '<cellXfs count="4"><xf numFmtId="0"/><xf numFmtId="14" applyNumberFormat="1"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs></styleSheet>';
    assert.deepEqual([...xlsxDateStyles(styles)], [1, 2]);
    const { DOMParser } = await import('@xmldom/xmldom').catch(() => ({ DOMParser: undefined }));
    if (!DOMParser) return; // no XML parser in this Node
    (globalThis as { DOMParser?: unknown }).DOMParser ??= DOMParser;
    const sheet = '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Name</t></is></c><c r="B1" t="inlineStr"><is><t>Purchased</t></is></c><c r="C1" t="inlineStr"><is><t>Power</t></is></c></row>' +
      '<row r="2"><c r="A2" t="inlineStr"><is><t>a</t></is></c><c r="B2" s="1"><v>45366</v></c><c r="C2" s="0"><v>45366</v></c></row>' +
      '<row r="3"><c r="A3" t="inlineStr"><is><t>b</t></is></c><c r="B3" s="2"><v>46461</v></c></row></sheetData></worksheet>';
    const bytes = zipSync({ 'xl/worksheets/sheet1.xml': strToU8(sheet), 'xl/styles.xml': strToU8(styles) });
    assert.deepEqual(readXlsx(bytes), [['Name', 'Purchased', 'Power'], ['a', '2024-03-15', '45366'], ['b', '2027-03-15']]);
  });
});

describe('f08 round trip', () => {
  const p = proj([
    dev('d1', { name: '@home', notes: '- replaced PSU 2024', model: '+48V DC model', serial: '1234567890123456', assetTag: '00123', powerW: 1200, ip: '10.0.0.2/24' }),
    dev('d2', { name: 'b', notes: "'=already quoted", status: 'active' }),
    dev('d3', { name: 'c', extraFields: [{ label: 'ISP', value: 'Verizon' }] }),
  ], { fieldDefs: [{ id: 'f1', label: 'Rack unit', type: 'number' }] });

  it('re-importing an unchanged export changes nothing', () => {
    const t = exportedTable(p);
    const m = autoMap(t.headers);
    const plan = planImport(p, t, m, 'id', false, { custom: autoMapCustom(p, t.headers, m) });
    assert.deepEqual(plan.updates, []);
    assert.equal(plan.unchanged, 3);
    assert.deepEqual(plan.unreadable, []);
  });
  it('the formula guard comes off on import, once', () => {
    assert.equal(unguardCell(csvText('- replaced')), '- replaced');
    assert.equal(unguardCell(csvText('@home')), '@home');
    assert.equal(unguardCell(csvText("'=x")), "'=x");
    assert.equal(unguardCell("'plain"), "'plain");
  });
  it('the export has a column per own field, and they import back', () => {
    const rows = deviceListRows(p, () => 'Server');
    assert.deepEqual(rows[0].slice(-2), ['Rack unit', 'ISP']);
    const t = table([['RackDraw ID', 'ISP', 'Rack unit'], ['d1', 'Spectrum', '4'], ['d3', 'Verizon', '']]);
    const m = autoMap(t.headers);
    const custom = autoMapCustom(p, t.headers, m);
    const plan = planImport(p, t, m, 'id', false, { custom });
    assert.deepEqual(plan.updates.map((u) => u.changes), [[{ field: 'extra', label: 'Rack unit', from: '', to: '4' }, { field: 'extra', label: 'ISP', from: '', to: 'Spectrum' }]]);
    const data = applyImportChanges(p.pages[0].nodes[0].data as DeviceNode['data'], plan.updates[0].changes);
    assert.deepEqual(data.extraFields, [{ label: 'Rack unit', value: '4' }, { label: 'ISP', value: 'Spectrum' }]);
  });
  it('an .xlsx export keeps serials and asset tags as text', async () => {
    const [head, ...rows] = deviceListRows(p, () => 'Server');
    const bytes = writeXlsx('Devices', head, rows, true);
    const { DOMParser } = await import('@xmldom/xmldom').catch(() => ({ DOMParser: undefined }));
    if (!DOMParser) return;
    (globalThis as { DOMParser?: unknown }).DOMParser ??= DOMParser;
    const back = readXlsx(bytes);
    assert.ok(back[1].includes('1234567890123456') && back[1].includes('00123'));
  });
});

describe('f08 import plan', () => {
  it('names skipped rows by their sheet row, after blank rows', () => {
    const p = proj([dev('a')]);
    const t = table([['Name'], ['a'], ['zz'], ['a']], [2, 5, 7]);
    const plan = planImport(p, t, autoMap(t.headers), 'name', false);
    assert.deepEqual(plan.skipped.map((s) => s.row), [5, 7]);
  });
  it('a missing status is "active", so it is not a change', () => {
    const p = proj([dev('a')]);
    const t = table([['Name', 'Status'], ['a', 'active']]);
    assert.equal(planImport(p, t, autoMap(t.headers), 'name', false).unchanged, 1);
  });
  it('reads "1,200", "350 W", "350W", "0.4 kW" and "5 kg"', () => {
    assert.equal(normalizeCell('powerW', '1,200'), '1200');
    assert.equal(normalizeCell('powerW', '350 W'), '350');
    assert.equal(normalizeCell('powerW', '350W'), '350');
    assert.equal(normalizeCell('powerW', '0.4 kW'), '400');
    assert.equal(normalizeCell('powerW', '1.234,5'), '1234.5');
    assert.equal(normalizeCell('weightLb', '12,5'), '12.5');
    assert.equal(normalizeCell('weightLb', '5 kg'), '11.02');
    assert.equal(normalizeCell('weightLb', '12 lbs'), '12');
    assert.equal(normalizeCell('powerW', '350 V'), '');
    assert.equal(parseNumberText('1 200'), 1200);
    assert.equal(parseNumberText('1,2,3'), undefined);
    assert.equal(parseMeasureText('-5', 'W'), undefined);
  });
  it('the same new device twice in the sheet is added once', () => {
    const p = proj([dev('a')]);
    const t = table([['Name', 'IP'], ['NEW', '10.0.0.9'], ['NEW', '10.0.0.9'], ['other', '10.0.0.10']]);
    const plan = planImport(p, t, autoMap(t.headers), 'name', true);
    assert.deepEqual(plan.creates.map((c) => c.data.name), ['NEW', 'other']);
    assert.equal(plan.skipped.length, 1);
  });
  it('matches by IP when the device has a prefix or two IPs, and keeps the prefix', () => {
    const p = proj([dev('a', { ip: '10.0.0.2/24' }), dev('b', { ip: '10.0.0.5, 192.168.50.5' })]);
    const t = table([['IP', 'Model'], ['10.0.0.2', 'X'], ['192.168.50.5', 'Y']]);
    const plan = planImport(p, t, autoMap(t.headers), 'ip', false);
    assert.deepEqual(plan.updates.map((u) => [u.nodeId, u.changes.map((c) => c.field)]), [['a', ['model']], ['b', ['model']]]);
  });
  it('says which linked columns the sheet no longer has', () => {
    assert.deepEqual(missingColumns({ name: 'Name', ip: 'IP', 'field:ISP': 'ISP', serial: '' }, ['Hostname', 'IP']), [
      { field: 'Name / hostname', column: 'Name' }, { field: 'ISP', column: 'ISP' },
    ]);
  });
  it('a Type picks the stencil by whole words ("AP" is not a Laptop)', () => {
    const pick = (t: string) => stencilForType(t, STENCILS, 'fallback');
    assert.equal(pick('AP'), 'access-point');
    assert.equal(pick('Wireless AP'), 'access-point');
    assert.equal(pick('Core Switch'), 'switch-core-24sfp');
    assert.equal(pick('Desktop'), 'workstation');
    assert.equal(pick('PC'), 'workstation');
    assert.equal(pick('Network Printer'), 'printer');
    assert.equal(pick('Laptop'), 'laptop');
    assert.equal(pick('Firewall'), 'firewall');
    assert.equal(pick('Wi-Fi router'), 'wifi-router');
    assert.equal(pick('Server'), 'server');
    assert.equal(pick('Gizmo'), 'fallback');
  });
});

describe('f08 network scan', () => {
  it('leaves out dead addresses from Angry IP Scanner and Advanced IP Scanner', () => {
    const angry = 'IP,Ping,Hostname,Ports,MAC Address\n10.0.0.1,2 ms,gw,80,[n/a]\n' +
      Array.from({ length: 29 }, (_, i) => `10.0.0.${i + 2},[n/a],[n/s],[n/s],[n/a]`).join('\n') + '\n10.0.0.99,[n/a],[n/s],443,[n/a]';
    const a = parseScan(angry);
    assert.deepEqual(a.hosts.map((h) => h.ip), ['10.0.0.1', '10.0.0.99']);
    assert.equal(a.skipped, 29);
    const adv = '"Status";"Name";"IP";"MAC address"\n"On";"NAS";"10.0.0.5";""\n"Off";"";"10.0.0.6";""\n"Dead";"";"10.0.0.7";""';
    assert.deepEqual(parseScan(adv).hosts.map((h) => h.ip), ['10.0.0.5']);
  });
  it('reads a Windows DHCP lease export (#TYPE line, ClientId / Unique ID)', () => {
    const ps = '#TYPE Microsoft.Management.Infrastructure.CimInstance#root/Microsoft/Windows/DHCP/DhcpServerv4Lease\n' +
      '"IPAddress","ScopeId","ClientId","HostName","AddressState"\n"192.168.1.20","192.168.1.0","aa-bb-cc-dd-ee-ff","pc20.corp.local","Active"';
    const h = parseScan(ps).hosts;
    assert.deepEqual(h.map((x) => [x.ip, x.name, x.mac]), [['192.168.1.20', 'pc20.corp.local', 'AA:BB:CC:DD:EE:FF']]);
    const mmc = 'Client IP Address\tName\tLease Expiration\tType\tUnique ID\tDescription\n192.168.1.21\tpc21\t12/31/2026\tDHCP\taabbccddee01\t';
    assert.equal(parseScan(mmc).hosts[0].mac, 'AA:BB:CC:DD:EE:01');
  });
  it('matches a device named with its full name, and keeps a second IP', () => {
    const full = dev('x', { name: 'pc20.corp.local' }, 'workstation');
    assert.equal(matchHost({ ip: '10.0.0.9', name: 'pc20.corp.local', ports: [] }, [full])?.node.id, 'x');
    assert.equal(matchHost({ ip: '10.0.0.9', name: 'PC20', ports: [] }, [full])?.node.id, 'x');
    assert.equal(movedIp('10.0.0.5, 192.168.50.5', '10.0.0.9'), '10.0.0.9, 192.168.50.5');
    assert.equal(movedIp('10.0.0.5, 192.168.50.5', '192.168.50.5'), '10.0.0.5, 192.168.50.5');
    assert.equal(movedIp('10.0.0.5/24', '10.0.0.9'), '10.0.0.9/24');
    const d = dev('m', { name: 'm', mac: 'AA:BB:CC:DD:EE:FF', ip: '10.0.0.5, 192.168.50.5' });
    const p = proj([d]);
    const rows: ScanRow[] = [{ host: { ip: '10.0.0.9', mac: 'AA:BB:CC:DD:EE:FF', ports: [] }, stencilId: 'server', why: '', match: { node: d, by: 'MAC' }, action: 'update' }];
    const out = applyScanRows(p, rows, { target: 'active-page', pageName: '', date: '2026-12-10', id: () => 'n' }, () => undefined);
    assert.equal((out.pages[0].nodes[0] as DeviceNode).data.ip, '10.0.0.9, 192.168.50.5');
  });
});

describe('f08 store wiring', () => {
  const load = (p: Project) => useDiagram.setState({ projects: { [p.id]: p }, currentId: p.id, past: [], future: [] });
  const devices = () => useDiagram.getState().projects.p.pages[0].nodes as DeviceNode[];

  it('a Define Shape Data rename is one undo step that gives the values back', () => {
    load(proj([dev('a', { extraFields: [{ label: 'ISP', value: 'Verizon' }] })], { fieldDefs: [{ id: 'f1', label: 'ISP', type: 'text' }] }));
    useDiagram.getState().setFieldDefs([{ id: 'f1', label: 'Carrier', type: 'text' }], { from: 'ISP', to: 'Carrier' });
    assert.deepEqual(devices()[0].data.extraFields, [{ label: 'Carrier', value: 'Verizon' }]);
    assert.equal(useDiagram.getState().past.length, 1);
    useDiagram.getState().undo();
    assert.deepEqual(devices()[0].data.extraFields, [{ label: 'ISP', value: 'Verizon' }]);
  });
  it('an import adds an "AP" row as an access point, with its own fields', () => {
    load(proj([dev('a')], { fieldDefs: [{ id: 'f1', label: 'ISP', type: 'list', options: ['Verizon'] }] }));
    const p = useDiagram.getState().projects.p;
    const t = table([['Name', 'Type', 'Power', 'ISP'], ['a', '', '1,200', 'verizon'], ['lobby-ap', 'AP', '', '']]);
    const m = autoMap(t.headers);
    const plan = planImport(p, t, m, 'name', true, { custom: autoMapCustom(p, t.headers, m) });
    useDiagram.getState().applyImport(plan, 'workstation', { fileName: 'x.csv', columns: {}, matchKey: 'name', createMissing: true, lastApplied: 0 });
    const [a, ap] = devices();
    assert.equal(a.data.powerW, 1200);
    assert.deepEqual(a.data.extraFields, [{ label: 'ISP', value: 'Verizon' }]);
    assert.equal(ap.data.stencilId, 'access-point');
  });
});
