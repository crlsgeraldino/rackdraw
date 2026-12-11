/** Planning fixes (f09): quoting only the planned work (cable runs, new racks), bulk slack, flows on the Logical page. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { billOfMaterials, scopeBom, withSlack } from '../src/lib/bom';
import { complianceIssues, type Compliance } from '../src/lib/compliance';
import { logicalLayout, logicalModel } from '../src/lib/logicalView';
import { priceQuote, projectQuote, quoteScopeNote, quoteTableRows } from '../src/lib/quote';
import { onSiteFromCurrent, rackIsNew } from '../src/lib/scenario';
import { STENCIL_MAP } from '../src/lib/stencils';
import type { AppNode, CableEdge, Project, Rack } from '../src/lib/types';

const stencil = (id: string) => STENCIL_MAP[id];
const dev = (id: string, stencilId: string, extra: Record<string, unknown> = {}): AppNode =>
  ({ id, type: 'device', position: { x: 0, y: 0 }, data: { stencilId, name: id, ...extra } }) as AppNode;
const cable = (id: string, a: string, ah: string, b: string, bh: string, data: Record<string, unknown> = {}): CableEdge =>
  ({ id, type: 'cable', source: a, sourceHandle: ah, target: b, targetHandle: bh, data: { cable: 'Cat6', ...data } }) as CableEdge;
const project = (nodes: AppNode[], edges: CableEdge[], extra: Partial<Project> = {}): Project =>
  ({ id: 'p', name: 'P', activePageId: 'pg', createdAt: 0, updatedAt: 0, pages: [{ id: 'pg', name: 'N', kind: 'network', nodes, edges }], ...extra }) as Project;

/** A patch panel with `old` existing drops of `oldFt` and one new drop of `newFt` to a planned desk (the same blue cable). */
function drops(old: number, oldFt: number, newFt: number) {
  const nodes = [dev('pp', 'patch-panel-24'), dev('ap', 'workstation', { status: 'planned' })];
  const edges: CableEdge[] = [];
  for (let i = 0; i < old; i++) { nodes.push(dev(`pc${i}`, 'workstation')); edges.push(cable(`e${i}`, 'pp', `P${i + 1}`, `pc${i}`, 'NIC1', { length: `${oldFt} ft` })); }
  edges.push(cable('new', 'pp', 'P24', 'ap', 'NIC1', { length: `${newFt} ft` }));
  return project(nodes, edges);
}

test('Quote what\'s planned: labor for new cable runs counts runs, not a share of the feet', () => {
  for (const [old, oldFt, newFt] of [[10, 50, 300], [10, 300, 30]]) {
    const p = drops(old, oldFt, newFt);
    const b = billOfMaterials(p, stencil);
    const on = onSiteFromCurrent(p, stencil);
    const sc = scopeBom(b.sections, b.work, on);
    assert.equal(sc.work.copperRuns, 1, `${old} × ${oldFt} ft + 1 × ${newFt} ft: one new drop`);
    const line = sc.sections.flatMap((s) => s.rows).find((r) => r.key.startsWith('bulk|'))!;
    // The supplied line describes what is supplied, not the whole bill.
    assert.match(line.detail, /^1 run, /);
    assert.match(line.detail, new RegExp(`${line.qty.toLocaleString()} ft`));
    const there = sc.onSite.find((r) => r.key === line.key)!;
    assert.match(there.detail, new RegExp(`${old} runs`));
    // The quote (Excel / CSV / Word) uses the same scoped lines.
    const q = priceQuote(b.sections, b.work, {}, { onSite: on });
    assert.equal(q.labor.find((l) => l.key === 'copperRuns')!.qty, 1);
  }
});

test('feet of cable the client has on hand (typed by hand) leave the labor of every run', () => {
  const p = drops(10, 50, 300);
  const b = billOfMaterials(p, stencil);
  const bulk = b.sections.flatMap((s) => s.rows).find((r) => r.key.startsWith('bulk|'))!;
  assert.equal(scopeBom(b.sections, b.work, { [bulk.key]: 200 }).work.copperRuns, 11);
  assert.equal(scopeBom(b.sections, b.work, { [bulk.key]: 'all' }).work.copperRuns, 0);
});

test('bulk cable slack has no floating-point foot extra', () => {
  assert.deepEqual([800, 1730, 400, 1550, 210, 12.5].map(withSlack), [880, 1903, 440, 1705, 231, 14]);
  const p = project([dev('pp', 'patch-panel-24'), dev('pc', 'workstation')], [cable('a', 'pp', 'P1', 'pc', 'NIC1', { length: '800 ft' })]);
  const bulk = billOfMaterials(p, stencil).sections.flatMap((s) => s.rows).find((r) => r.key.startsWith('bulk|'))!;
  assert.equal(bulk.qty, 880);
  assert.match(bulk.detail, /^1 run, 800 ft .*\+ 10% slack ≈ 1 × 1000 ft box$/);
});

test('a rack whose devices are all planned is quoted with its accessories and rack labor', () => {
  const nodes = [dev('sw', 'switch-24-poe', { status: 'planned' }), dev('fw', 'firewall', { status: 'planned' }), dev('old', 'switch-24-poe')];
  const item = (id: string, u: number) => ({ id: `i-${id}`, kind: 'device', u, height: 1, nodeId: id, depth: 'full' });
  const acc = (id: string, kind: string, u: number) => ({ id, kind, u, height: 1, depth: 'full' });
  const newRack = { id: 'r1', name: 'IDF', units: 12, items: [item('sw', 1), item('fw', 2), acc('cm', 'cable-manager', 3), acc('sh', 'shelf', 4), acc('bl', 'blank', 5)] } as unknown as Rack;
  const oldRack = { id: 'r2', name: 'MDF', units: 12, items: [item('old', 1), acc('cm2', 'cable-manager', 2)] } as unknown as Rack;
  const p = project(nodes, [], { racks: [newRack, oldRack] });
  const byId = new Map(nodes.map((n) => [n.id, n]));
  assert.equal(rackIsNew(newRack, byId), true);
  assert.equal(rackIsNew(oldRack, byId), false);
  assert.equal(rackIsNew({ ...oldRack, items: [] }, byId), false, 'an empty rack says nothing about the job');
  const b = billOfMaterials(p, stencil);
  const sc = scopeBom(b.sections, b.work, onSiteFromCurrent(p, stencil));
  const supplied = sc.sections.flatMap((s) => s.rows);
  const rackRow = supplied.find((r) => /12U/.test(r.item))!;
  assert.equal(rackRow.qty, 1, 'the new rack is quoted, the existing one is not');
  for (const re of [/Rack shelf/, /Blanking panel/, /Horizontal cable manager/, /Cage nuts/]) assert.ok(supplied.some((r) => re.test(r.item)), `${re} quoted`);
  assert.equal(supplied.find((r) => /Horizontal cable manager/.test(r.item))!.qty, 1, 'only the new rack\'s cable manager');
  assert.equal(sc.work.racks, 1);
});

test('data flows that the Logical page can\'t draw are flagged by Check Diagram', () => {
  const vlans = [{ id: 'pos', vlan: '60', name: 'POS', subnet: '10.0.60.0/24', scope: 'in' as const }, { id: 'srv', vlan: '50', name: 'Servers', subnet: '10.0.50.0/24' }];
  const nodes = [dev('fw', 'firewall', { ip: '10.0.60.1' }), dev('db', 'server', { ip: '10.0.50.10' }), dev('pp', 'patch-panel-24'), dev('till', 'workstation', { ip: '10.0.60.20' }),
    dev('vault', 'server', { ip: '10.0.50.11', showOn: 'rack' })];
  const flows = [
    { id: 'a', name: 'Blank', from: '', to: '', encrypted: true },
    { id: 'b', name: 'Via panel', from: 'dev:pp', to: 'net:srv', encrypted: true },
    { id: 'c', name: 'Inside', from: 'net:pos', to: 'dev:till', encrypted: true },
    { id: 'd', name: 'Drawn', from: 'net:pos', to: 'dev:db', encrypted: true },
    { id: 'e', name: 'Rack only', from: 'net:pos', to: 'dev:vault', encrypted: true },
  ];
  const c: Compliance = { framework: 'pci', flows };
  const p = project(nodes, [], { vlans, compliance: c });
  const m = logicalModel(p, stencil);
  const names = new Map(nodes.map((n) => [n.id, n.type === 'device' ? n.data.name : '']));
  const msgs = complianceIssues(c, vlans, m, new Set(nodes.map((n) => n.id)), (id) => names.get(id)).filter((i) => i.rule === 'Data flows');
  const text = msgs.map((i) => i.message).join('\n');
  assert.match(text, /"Blank" has no From or To yet/);
  assert.match(text, /"Via panel" isn't drawn on the Logical network page: pp is not on it/);
  assert.match(text, /"Inside" stays inside one network box/);
  assert.doesNotMatch(text, /"Drawn"|"Rack only"/);
  assert.ok(msgs.every((i) => i.severity === 'warning'), 'shown by default, not hidden as info');
  // What is flagged is exactly what the Logical page leaves out.
  const drawn = logicalLayout(m, {}, undefined, flows).flows.map((f) => f.id);
  assert.deepEqual(drawn, ['lv:f:d', 'lv:f:e']);
});

test('the proposal can print prices: the project\'s quote, its rows, and a note when nothing is scoped', () => {
  const p = drops(2, 50, 300);
  const q = projectQuote(p, stencil, { 'term|keystone': 9 });
  assert.equal(q.lines.find((l) => l.key === 'term|keystone')!.amount, 9 * q.lines.find((l) => l.key === 'term|keystone')!.qty);
  const rows = quoteTableRows(q, 'Equipment', 'EUR');
  assert.ok(rows.length && rows.every((r) => r.length === 5));
  assert.match(quoteScopeNote(p) ?? '', /Quote what's planned/);
  assert.equal(quoteScopeNote({ ...p, quote: { onSite: onSiteFromCurrent(p, stencil) } }), undefined);
  assert.equal(quoteScopeNote(project([dev('a', 'server')], [])), undefined);
});
