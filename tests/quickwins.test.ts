/*
 * The 1.24 quick wins: cable schedule import, renewals, contacts and site access, camera views, and rack types with
 * zero-U items.
 */
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { billOfMaterials } from '../src/lib/bom';
import { autoMapCables, cableTypeOf, guessStencil, planCableImport } from '../src/lib/cableImport';
import { cleanCameraView, conePath, conePoints, isCamera, viewOf } from '../src/lib/cameraView';
import { checkProject } from '../src/lib/check';
import { accessLines, cleanAccess, cleanContacts, cleanRenewals, contactTable, renewalProblems, renewalRows } from '../src/lib/clientInfo';
import { fits, freeSide, rackLabel, usedUnits } from '../src/lib/rack';
import { sanitizeProject } from '../src/lib/sanitize';
import { STENCIL_MAP } from '../src/lib/stencils';
import type { CableEdge, DeviceNode, Project, Rack } from '../src/lib/types';

const st = (id: string) => STENCIL_MAP[id];
const dev = (id: string, stencilId: string, extra: Record<string, unknown> = {}): DeviceNode =>
  ({ id, type: 'device', position: { x: 0, y: 0 }, data: { stencilId, name: id, ...extra } }) as DeviceNode;
const project = (nodes: DeviceNode[], edges: CableEdge[] = [], extra: Partial<Project> = {}): Project =>
  ({ id: 'p', name: 'T', activePageId: 'pg', createdAt: 0, updatedAt: 0, pages: [{ id: 'pg', name: 'N', kind: 'network', nodes, edges }], ...extra }) as unknown as Project;
let n = 0;
const opts = (createMissing = false) => ({ createMissing, newStencilId: 'workstation', activePageId: 'pg', newId: () => `new${n++}` });

describe('cable schedule import', () => {
  it('a repeat import says "already drawn"; SFP to SFP in one rack is a DAC, between racks fiber', () => {
    const h = ['From device', 'From port', 'To device', 'To port'];
    const q = project([dev('a', 'switch-core-24sfp', { name: 'Core A' }), dev('b', 'switch-core-24sfp', { name: 'Core B' }), dev('c', 'switch-core-24sfp', { name: 'Core C' }), dev('ap', 'access-point', { name: 'AP-Hall' })],
      [{ id: 'x', type: 'cable', source: 'a', target: 'ap', sourceHandle: 'Q4', targetHandle: 'ETH', data: { cable: 'Cat6' } } as unknown as CableEdge],
      { racks: [{ id: 'r1', name: 'R1', units: 42, items: [{ id: 'i1', kind: 'device', nodeId: 'a', u: 40, height: 1, depth: 'full' }, { id: 'i2', kind: 'device', nodeId: 'b', u: 38, height: 1, depth: 'full' }] },
        { id: 'r2', name: 'R2', units: 42, items: [{ id: 'i3', kind: 'device', nodeId: 'c', u: 40, height: 1, depth: 'full' }] }] as Rack[] });
    const plan = planCableImport(q, { headers: h, rows: [['Core A', '1', 'Core B', '1'], ['Core A', '2', 'Core C', '1'], ['Core A', 'Q4', 'AP-Hall', 'Gig 0']] }, autoMapCables(h), st, opts());
    assert.deepEqual(plan.cables.map((c) => c.data?.cable), ['DAC', 'Fiber']);
    assert.deepEqual(plan.skipped.map((x) => x.reason), ['this cable is already drawn']);
  });
  const headers = ['Source Device', 'Source Port', 'Destination', 'Destination Port', 'Media', 'Cable ID', 'Length'];
  const p = () => project([dev('sw', 'switch-24-poe', { name: 'Core SW' }), dev('pp', 'patch-panel-24', { name: 'Panel A' })]);

  it('maps columns by their headers', () => {
    const m = autoMapCables(headers);
    assert.deepEqual([m.fromDevice, m.fromPort, m.toDevice, m.toPort, m.cable, m.label, m.length], [0, 1, 2, 3, 4, 5, 6]);
  });

  it('finds devices by name and ports by label or number', () => {
    const plan = planCableImport(p(), { headers, rows: [['core sw', 'Gi1/0/3', 'Panel A', '3', 'Cat 6a', 'C-003', '3 ft']] }, autoMapCables(headers), st, opts());
    assert.equal(plan.skipped.length, 0, JSON.stringify(plan.skipped));
    const [c] = plan.cables;
    assert.equal(c.source, 'sw');
    assert.equal(c.target, 'pp');
    assert.ok(c.sourceHandle && c.targetHandle);
    assert.equal(c.data.cable, 'Cat6a');
    assert.equal(c.data.label, 'C-003');
  });

  it('skips with a reason: unknown devices, ports in use, duplicates, missing names', () => {
    const plan = planCableImport(p(), { headers, rows: [
      ['Core SW', '5', 'Panel A', '5', '', '', ''],
      ['Core SW', '5', 'Panel A', '6', '', '', ''], // port 5 now taken
      ['Core SW', '7', 'Ghost', '', '', '', ''],
      ['', '1', 'Panel A', '1', '', '', ''],
    ] }, autoMapCables(headers), st, opts());
    assert.equal(plan.cables.length, 1);
    assert.deepEqual(plan.skipped.map((s) => s.row), [3, 4, 5]);
    assert.match(plan.skipped[0].reason, /already has a cable/);
    assert.match(plan.skipped[1].reason, /no device named "Ghost"/);
  });

  it('adds devices the drawing lacks, guessing the shape from the name', () => {
    const plan = planCableImport(p(), { headers, rows: [['Core SW', '9', 'AP-2 Lobby', '', '', '', ''], ['Core SW', '10', 'Front desk PC', '', '', '', '']] }, autoMapCables(headers), st, opts(true));
    assert.equal(plan.cables.length, 2);
    assert.deepEqual(plan.devices.map((d) => d.stencilId), ['access-point', 'workstation']);
  });

  it('reads cable types and guesses shapes', () => {
    assert.equal(cableTypeOf('OM4'), 'Fiber MM');
    assert.equal(cableTypeOf('single-mode'), 'Fiber SM');
    assert.equal(cableTypeOf('twinax'), 'DAC');
    assert.equal(cableTypeOf('banana'), undefined);
    assert.equal(guessStencil('IDF2-SW1', 'workstation'), 'switch-24-poe');
    assert.equal(guessStencil('Fortigate 60F', 'workstation'), 'firewall');
  });
});

describe('renewals, contacts and site access', () => {
  const today = new Date(2026, 11, 9);
  const p = project([], [], {
    renewals: [
      { id: 'a', kind: 'Domain', name: 'acme.com', expires: '2026-12-20' },
      { id: 'b', kind: 'SSL certificate', name: '*.acme.com', expires: '2026-11-01' },
      { id: 'c', kind: 'Subscription', name: 'M365', expires: '2026-12-15', autoRenew: true },
      { id: 'd', kind: 'Software licence', name: 'Backup', expires: '2028-01-01' },
    ],
  } as Partial<Project>);

  it('lists the most urgent first and warns about lapsed and due ones (not auto-renewing)', () => {
    assert.deepEqual(renewalRows(p, today).map((r) => r.id), ['b', 'a', 'c', 'd']);
    const probs = renewalProblems(p, today);
    assert.deepEqual(probs.map((x) => x.rule), ['Renewal lapsed', 'Renewal due']);
    assert.match(probs[1].message, /Domain acme\.com expires in 11 days/);
  });

  it('shows in Check Diagram', () => {
    assert.ok(checkProject(p, st).some((i) => i.rule === 'Renewal lapsed'));
  });

  it('files: only well-formed entries; unknown kinds become Other; duplicate ids are renewed', () => {
    const r = cleanRenewals([{ id: 'x', kind: 'Bogus', name: 'A', seats: -3 }, { id: 'x', name: 'B' }, 'junk'])!;
    assert.equal(r.length, 2);
    assert.equal(r[0].kind, 'Other');
    assert.equal(r[0].seats, undefined);
    assert.notEqual(r[0].id, r[1].id);
    assert.equal(cleanContacts({}), undefined);
    assert.deepEqual(cleanAccess({ hours: '9-5', alarm: 42, junk: 'x' }), { hours: '9-5', alarm: '42' });
    assert.deepEqual(accessLines({ keys: 'Front desk', hours: ' ' }), [['Keys / badge', 'Front desk']]);
  });

  it('survive opening a file', () => {
    const { project: q } = sanitizeProject({ ...p, contacts: [{ name: 'Jane', afterHours: 'yes' }], access: { parking: 'Rear lot' } });
    assert.equal(q.renewals?.length, 4);
    assert.equal(q.contacts?.[0].name, 'Jane');
    assert.equal(q.contacts?.[0].afterHours, undefined);
    assert.equal(q.access?.parking, 'Rear lot');
  });
});

describe('camera views', () => {
  it('knows cameras and draws the cone to scale', () => {
    const cam = dev('c', 'camera', { cameraView: { direction: 90, angle: 60, range: 20 } });
    assert.ok(isCamera(cam, st('camera')));
    assert.ok(!isCamera(dev('s', 'server'), st('server')));
    const v = viewOf(cam, { perPx: 0.1, unit: 'ft' });
    assert.equal(v.px, 200);
    assert.equal(viewOf(dev('c2', 'camera'), undefined).direction, 180);
    // Facing right, 60° wide: from the centre to two points right of it, symmetric about the centre line.
    assert.equal(conePath(0, 0, 90, 60, 100), 'M0,0L86.6,-50A100,100 0 0,1 86.6,50Z');
  });
});

describe('rack types and zero-U items', () => {
  const rack = (): Rack => ({
    id: 'r', name: 'R', units: 12, type: '2-post', items: [
      { id: 'sw', kind: 'device', nodeId: 'sw', u: 10, height: 1, depth: 'full' },
      { id: 'vp', kind: 'pdu', label: 'Vertical PDU', u: 1, height: 12, depth: 'rear', zeroU: 'right' },
    ],
  });

  it('zero-U items take no units and meet only items in their own side channel', () => {
    const r = rack();
    assert.equal(usedUnits(r), 1);
    assert.ok(fits(r, 1, 2, 'full'));
    assert.ok(!fits(r, 1, 12, 'rear', undefined, 'right'));
    assert.equal(freeSide(r, 'rear', 'right'), 'left');
    assert.equal(rackLabel(r.items[1]), '0U right');
  });

  it('the bill of materials names the rack kind and the vertical PDU', () => {
    const p = project([dev('sw', 'switch-24-poe')], [], { racks: [{ ...rack(), depthIn: 30 }] } as Partial<Project>);
    const rows = billOfMaterials(p, st).sections.flatMap((s) => s.rows.map((r) => r.item));
    assert.ok(rows.includes('12U relay rack (2-post)'), rows.join(' | ')); // a relay rack has no depth (a stored one isn't printed)
    assert.ok(rows.includes('Vertical rack PDU (0U)'), rows.join(' | '));
  });

  it('files: an unknown rack type or side is dropped', () => {
    const p = project([dev('sw', 'switch-24-poe')], [], { racks: [{ ...rack(), type: 'tower', depthIn: -4, items: [{ ...rack().items[1], zeroU: 'middle' }] }] } as unknown as Partial<Project>);
    const { project: q } = sanitizeProject(JSON.parse(JSON.stringify(p)));
    assert.equal(q.racks![0].type, undefined);
    assert.equal(q.racks![0].depthIn, undefined);
    assert.equal(q.racks![0].items[0].zeroU, undefined);
  });
});

describe('audit fixes (1.24)', () => {
  const headers = ['From device', 'From port', 'To device', 'To port'];
  const map = autoMapCables(headers);
  const base = () => project([dev('sw', 'switch-24-poe', { name: 'Core SW' }), dev('pc', 'workstation', { name: 'PC1' })]);

  it('a patch panel the import adds takes a cable in and one out per port', () => {
    const plan = planCableImport(base(), { headers, rows: [['Core SW', '1', 'PP-A', '1'], ['PP-A', '1', 'Desk 101', '']] }, map, st, opts(true));
    assert.equal(plan.skipped.length, 0, JSON.stringify(plan.skipped));
    assert.equal(plan.cables.length, 2);
    assert.equal(plan.devices.filter((d) => d.name === 'PP-A').length, 1);
  });

  it('uplink interface names go to the fiber port of that number', () => {
    const plan = planCableImport(base(), { headers, rows: [['Core SW', 'Te1/1/1', 'PC1', ''], ['Core SW', 'Gi1/0/1', 'Server X', '']] }, map, st, opts(true));
    assert.equal(plan.skipped.length, 0, JSON.stringify(plan.skipped));
    assert.match(plan.cables[0].sourceHandle ?? '', /^SFP/);
    assert.match(plan.cables[1].sourceHandle ?? '', /^P\d/);
  });

  it('a new device goes on the page of the new device it plugs into; loopbacks between two ports are cables', () => {
    const p = project([dev('sw', 'switch-24-poe', { name: 'Core SW' })]);
    p.pages.push({ id: 'pg2', name: 'Two', kind: 'network', nodes: [dev('sw2', 'switch-24-poe', { name: 'Edge SW' })], edges: [] } as never);
    const rows = [['Edge SW', '1', 'PP-B', '1'], ['PC2', '', 'PP-B', '2'], ['PC9', '', 'PP-B', 'zz'], ['Core SW', '1', 'Core SW', '2']];
    const plan = planCableImport(p, { headers, rows, rowNumbers: [2, 5, 9, 12] }, map, st, opts(true));
    assert.deepEqual(plan.devices.map((d) => [d.name, d.pageId]), [['PP-B', 'pg2'], ['PC2', 'pg2']]);
    assert.equal(plan.cables.length, 3);
    assert.deepEqual(plan.skipped.map((s) => s.row), [9]); // reported with the sheet's own row number
  });

  it('a blank port never picks the console or power', () => {
    const p = project([dev('pc', 'workstation', { name: 'PC1' }), dev('pc2', 'workstation', { name: 'PC2' }), dev('pc3', 'workstation', { name: 'PC3' })]);
    const plan = planCableImport(p, { headers, rows: [['PC1', '', 'PC2', ''], ['PC1', '', 'PC3', '']] }, map, st, opts());
    assert.equal(plan.cables.length, 1);
    assert.match(plan.skipped[0].reason, /no free network port/);
  });

  it('racks that grow keep full-height zero-U strips full height', async () => {
    const { resizeRack, MIN_ZERO_U } = await import('../src/lib/rack');
    const r: Rack = { id: 'r', name: 'R', units: 24, items: [{ id: 'v', kind: 'pdu', u: 1, height: 24, depth: 'rear', zeroU: 'left' }, { id: 'h', kind: 'pdu', u: 1, height: 10, depth: 'rear', zeroU: 'right' }] };
    const g = resizeRack(r, 42);
    assert.deepEqual(g.items.map((i) => i.height), [42, 10]);
    assert.ok(MIN_ZERO_U >= 4);
  });

  it('dates from a file become YYYY-MM-DD; contacts with only a role still print', () => {
    const r = cleanRenewals([{ name: 'a', expires: '12/31/2026' }, { name: 'b', expires: '2026-02-30' }, { name: 'c', expires: 'soon' }])!;
    assert.deepEqual(r.map((x) => x.expires), ['2026-12-31', undefined, undefined]);
    assert.equal(contactTable([{ id: 'x', name: '', role: 'Building security', notes: 'Call the desk' }]).length, 1);
  });

  it('camera views from a file are numbers; ranges keep their real distance across units; accessories are not cameras', () => {
    assert.deepEqual(cleanCameraView({ direction: -90, angle: 'x', range: Infinity, unit: 'm' }), { direction: 270, unit: 'm' });
    assert.equal(cleanCameraView('x'), undefined);
    const cam = dev('c', 'camera', { cameraView: { range: 10, unit: 'm' } });
    assert.equal(viewOf(cam, { perPx: 0.1, unit: 'ft' }).range, 32.8);
    assert.ok(!isCamera(dev('m', 'x'), { id: 'x', name: 'Camera wall mount', custom: true } as never));
    assert.equal(conePoints(0, 0, 90, 90, 10)[0].join(), '0,0');
    assert.ok(conePath(0, 0, 0, 359.9, 10).includes('a10,10'));
  });
});
