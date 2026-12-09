/** Data → Racks Overview: space, power, free ports and what needs attention, per rack. */
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { RACK_TABLE, rackOverview, rackTableRows } from '../src/lib/rackOverview';
import { BUILT_IN_TEMPLATES, projectFromTemplate } from '../src/lib/templates';
import type { Project, Rack } from '../src/lib/types';
import { getStencil } from '../src/store/useDiagramStore';

const rack = (over: Partial<Rack>): Rack => ({ id: 'r', name: 'R1', units: 12, items: [], ...over });
const base = (racks: Rack[], nodes: unknown[] = [], edges: unknown[] = []) =>
  ({ id: 'p', name: 'P', createdAt: 1, pages: [{ id: 'pg', name: 'N', nodes, edges }], racks }) as unknown as Project;
/** Equipment (or, with kind 'blank', a blanking panel) taking `h` units from U`u`. */
const blank = (u: number, h: number, id = `b${u}`, kind: 'other' | 'blank' = 'other') => ({ id, kind, u, height: h, depth: 'front' as const, label: kind });

describe('racks overview', () => {
  it('space: used, largest free block, nearly full and full', () => {
    const [half] = rackOverview(base([rack({ items: [blank(1, 2), blank(5, 2)] })]), getStencil);
    assert.equal(half.usedU, 4);
    assert.equal(half.largestFreeU, 6, 'U7–U12');
    assert.equal(half.level, 'ok');
    const [nearly] = rackOverview(base([rack({ units: 10, items: [blank(1, 9)] })]), getStencil);
    assert.equal(nearly.level, 'warn');
    assert.match(nearly.checks[0].text, /Nearly full: 1U free/);
    const [full] = rackOverview(base([rack({ units: 4, items: [blank(1, 4)] })]), getStencil);
    assert.equal(full.level, 'bad');
    assert.equal(full.checks[0].text, 'Full');
  });
  it('blanking panels are free space, not used', () => {
    const [r] = rackOverview(base([rack({ units: 4, items: [blank(1, 4, 'b', 'blank')] })]), getStencil);
    assert.equal(r.usedU, 0);
    assert.equal(r.largestFreeU, 4);
    assert.equal(r.level, 'ok');
  });
  it('a circuit above 80% needs attention; over 100% is a problem', () => {
    const srv = (id: string, w: number) => ({ id, type: 'device', position: { x: 0, y: 0 }, data: { stencilId: 'server', name: id, powerW: w } });
    const item = (id: string, u: number) => ({ id: `i-${id}`, kind: 'device' as const, nodeId: id, u, height: 2, depth: 'full' as const, label: id });
    const p = base([rack({ feedVolts: 120, feedAmps: 15, items: [item('a', 1), item('b', 3)] })], [srv('a', 700), srv('b', 700)]);
    const [r] = rackOverview(p, getStencil);
    assert.equal(r.powerW, 1400);
    assert.ok(r.circuit! > 0.8 && r.circuit! <= 1, `${r.circuit}`);
    assert.equal(r.level, 'warn');
    const [over] = rackOverview(base([rack({ feedVolts: 120, feedAmps: 15, items: [item('a', 1), item('b', 3)] })], [srv('a', 1200), srv('b', 1200)]), getStencil);
    assert.equal(over.level, 'bad');
    assert.match(over.checks.map((c) => c.text).join(), /Circuit overloaded/);
  });
  it('counts free switch ports in each rack (patch panels are not switches)', () => {
    const p = projectFromTemplate(BUILT_IN_TEMPLATES.find((t) => t.id === 'tpl-office-rack')!.project, 'T');
    const [r] = rackOverview(p, getStencil);
    assert.ok(r.devices > 3);
    assert.ok(r.freePorts > 0 && r.freePorts < 28, `${r.freePorts}`);
  });
  it('report rows match the header, one per rack', () => {
    const p = projectFromTemplate(BUILT_IN_TEMPLATES.find((t) => t.id === 'tpl-net-medium')!.project, 'T');
    const rows = rackTableRows(rackOverview(p, getStencil));
    assert.equal(rows.length, p.racks!.length);
    for (const r of rows) assert.equal(r.length, RACK_TABLE.length);
  });
});

describe('Rack from Diagram', () => {
  it('a device with no location goes in the rack of what it is cabled to', async () => {
    const { BUILT_IN_TEMPLATES: T } = await import('../src/lib/templates');
    const med = T.find((t) => t.id === 'tpl-net-medium')!.project;
    assert.ok(!med.racks!.some((r) => r.name === 'Rack A'), med.racks!.map((r) => r.name).join());
    const names = new Map(med.pages.flatMap((pg) => pg.nodes).map((n) => [n.id, (n.data as { name?: string }).name]));
    const mdf = med.racks!.find((r) => r.name === 'MDF rack')!;
    assert.ok(mdf.items.some((it) => names.get(it.nodeId ?? '') === 'Cable modem'));
  });
});
