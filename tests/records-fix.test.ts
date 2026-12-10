/** Records fixes (f11): Number Shapes, Sites currency, unreadable lifecycle dates, change log scope, label skip. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { diffProjects } from '../src/lib/changeLog';
import { LABEL_SHEETS, labelSheetsHtml } from '../src/lib/labels';
import { lifecycleRows, unreadableDates } from '../src/lib/lifecycle';
import { canNumber, numberText, type NumberOptions } from '../src/lib/numbering';
import { siteTableRows, type SiteSummary } from '../src/lib/sites';
import type { AppNode, Project } from '../src/lib/types';

const opts = (o: Partial<NumberOptions>): NumberOptions => ({ start: 1, step: 1, digits: 2, prefix: '', place: 'after', renumber: true, ...o });

test('Number Shapes: renumbering with a prefix replaces the old number and its prefix', () => {
  const after = opts({ prefix: 'AP-', start: 2 });
  assert.equal(numberText('Lobby AP-01', 0, after), 'Lobby AP-02');
  // Run again: still one prefix.
  assert.equal(numberText(numberText('Lobby AP-01', 0, after), 0, after), 'Lobby AP-02');
  const before = opts({ prefix: 'AP-', place: 'before', start: 2 });
  assert.equal(numberText('AP-01 Lobby', 0, before), 'AP-02 Lobby');
  assert.equal(numberText(numberText('AP-01 Lobby', 0, before), 0, before), 'AP-02 Lobby');
  // Plain renumbering is unchanged.
  assert.equal(numberText('Camera 7', 0, opts({})), 'Camera 01');
  assert.equal(numberText('Camera07', 0, opts({})), 'Camera 01');
  assert.equal(numberText('3. Lobby', 0, opts({ place: 'before' })), '01 Lobby');
  // Only a whole number is replaced: an IP's last octet or "2nd" isn't one.
  assert.equal(numberText('Cam 10.0.0.5', 0, opts({})), 'Cam 10.0.0.5 01');
  assert.equal(numberText('10.0.0.5 Cam', 0, opts({ place: 'before' })), '01 10.0.0.5 Cam');
  assert.equal(numberText('2nd floor AP', 0, opts({ place: 'before' })), '01 2nd floor AP');
  // A prefix with regex characters.
  assert.equal(numberText('Port (P)3', 0, opts({ prefix: '(P)' })), 'Port (P)01');
});

test('Number Shapes skips locked items, hidden / locked layers and rack-only devices', () => {
  const blocked = new Set(['hidden']);
  assert.equal(canNumber({ data: {} }, blocked), true);
  assert.equal(canNumber({ data: { locked: true } }, blocked), false);
  assert.equal(canNumber({ data: { layer: 'hidden' } }, blocked), false);
  assert.equal(canNumber({ data: { layer: 'shown' } }, blocked), true);
  assert.equal(canNumber({ data: { showOn: 'rack' } }, blocked), false);
});

test('Sites show money in the client\'s quote currency', () => {
  const site = { site: 'HQ', devices: 1, groups: { network: 1, servers: 0, endpoints: 0 }, racks: [], ports: { total: 0, used: 0, free: 0, poe: 0 }, powerW: 0,
    circuits: [], monthlyCost: 100, warranty: { expired: 0, soon: 0 } } as unknown as SiteSummary;
  const eur = siteTableRows([site], 'EUR')[0][10];
  assert.match(eur, /€/);
  assert.doesNotMatch(eur, /\$/);
  assert.match(siteTableRows([site])[0][10], /\$/);
});

test('an unreadable lifecycle date is flagged, not silently dropped from the filters', () => {
  const dev = (id: string, data: Record<string, unknown>): AppNode => ({ id, type: 'device', position: { x: 0, y: 0 }, data: { stencilId: 'server', name: id, ...data } }) as AppNode;
  const p = { id: 'p', name: 'P', activePageId: 'pg', createdAt: 0, updatedAt: 0, pages: [{ id: 'pg', name: 'N', kind: 'network', edges: [],
    nodes: [dev('a', { warrantyEnd: 'TBD' }), dev('b', { endOfLife: '2027-02-29' }), dev('c', { warrantyEnd: '2027-06-01' }), dev('d', {})] }] } as unknown as Project;
  const rows = lifecycleRows(p, new Date('2026-12-10T12:00:00'));
  const bad = Object.fromEntries(rows.map((r) => [r.deviceId, unreadableDates(r)]));
  assert.deepEqual(bad, { a: ['warranty'], b: ['end of life'], c: [], d: [] });
});

test('the change log records circuit type, support phone and notes, and renewals, contacts and site access', () => {
  const dev = (circuit: Record<string, unknown>): AppNode => ({ id: 'isp', type: 'device', position: { x: 0, y: 0 }, data: { stencilId: 'internet', name: 'ISP 1', circuit } }) as AppNode;
  const proj = (circuit: Record<string, unknown>, extra: Partial<Project> = {}): Project =>
    ({ id: 'p', name: 'P', activePageId: 'pg', createdAt: 0, updatedAt: 0, pages: [{ id: 'pg', name: 'N', kind: 'network', nodes: [dev(circuit)], edges: [] }], ...extra }) as Project;
  const a = proj({ kind: 'DIA', supportPhone: '555-0100', notes: 'old' }, {
    renewals: [{ id: 'r1', kind: 'Domain', name: 'acme.com', expires: '2027-01-01' }, { id: 'r2', kind: 'SSL certificate', name: 'www' }],
    contacts: [{ id: 'c1', name: 'Pat', phone: '555-0101' }],
    access: { alarm: 'Panel by the back door' },
  });
  const b = proj({ kind: 'Broadband', supportPhone: '555-0199', notes: 'new' }, {
    renewals: [{ id: 'r1', kind: 'Domain', name: 'acme.com', expires: '2028-01-01' }],
    contacts: [{ id: 'c1', name: 'Pat', phone: '555-0102' }, { id: 'c2', name: 'Sam' }],
    access: { alarm: 'Alarm code 4471' },
  });
  const log = diffProjects(a, b, 1).map((e) => `${e.kind}|${e.action}|${e.target}|${e.detail}`);
  for (const want of [
    'device|changed|ISP 1|Circuit type: DIA → Broadband',
    'device|changed|ISP 1|Support phone: 555-0100 → 555-0199',
    'device|changed|ISP 1|Circuit notes edited',
    'client|changed|Renewal acme.com|Expires: 2027-01-01 → 2028-01-01',
    'client|removed|Renewal www|Deleted',
    'client|changed|Contact Pat|Phone: 555-0101 → 555-0102',
    'client|added|Contact Sam|Added',
    'client|changed|Site access|Alarm edited',
  ]) assert.ok(log.includes(want), `${want}\n in ${log.join('\n')}`);
  // Site access text (codes) is never copied into the log.
  assert.ok(!log.some((l) => /4471|back door/.test(l)));
});

test('a negative or fractional label skip is clamped instead of throwing', () => {
  const sheet = LABEL_SHEETS[0];
  const label = { title: 'A', lines: [] } as never;
  assert.doesNotThrow(() => labelSheetsHtml([label], sheet, { skip: -2 }));
  assert.equal(labelSheetsHtml([label], sheet, { skip: -2 }), labelSheetsHtml([label], sheet, { skip: 0 }));
  assert.doesNotThrow(() => labelSheetsHtml([label], sheet, { skip: 1.5 }));
});
