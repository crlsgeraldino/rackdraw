/*
 * The 1.24 quick wins: cable schedule import, renewals, contacts and site access, camera views, and rack types with
 * zero-U items.
 */
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { billOfMaterials } from '../src/lib/bom';
import { autoMapCables, cableTypeOf, guessStencil, planCableImport } from '../src/lib/cableImport';
import { conePath, isCamera, viewOf } from '../src/lib/cameraView';
import { checkProject } from '../src/lib/check';
import { accessLines, cleanAccess, cleanContacts, cleanRenewals, renewalProblems, renewalRows } from '../src/lib/clientInfo';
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
    assert.ok(rows.includes('12U relay rack (2-post), 30 in deep'), rows.join(' | '));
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
