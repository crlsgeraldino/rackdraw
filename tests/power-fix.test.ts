/** Fixes to rack power (f04): cord loads in the checks, failover, templates, dragging plugs, the BOM, stale cords. */
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { billOfMaterials } from '../src/lib/bom';
import { checkProject } from '../src/lib/check';
import { cutoverPlan } from '../src/lib/cutover';
import { plugInAll, powerLoads, staleCords, validCords } from '../src/lib/powerCords';
import { rackOverview } from '../src/lib/rackOverview';
import { rackPower } from '../src/lib/rackPower';
import { STENCIL_MAP } from '../src/lib/stencils';
import { BUILT_IN_TEMPLATES, projectFromTemplate, templateFromProject } from '../src/lib/templates';
import type { DeviceNode, PowerCord, Project, Rack, RackItem } from '../src/lib/types';
import { useDiagram } from '../src/store/useDiagramStore';

const st = (id: string) => STENCIL_MAP[id];
const dev = (id: string, stencilId: string, extra: Record<string, unknown> = {}): DeviceNode =>
  ({ id, type: 'device', position: { x: 0, y: 0 }, data: { stencilId, name: id, ...extra } }) as DeviceNode;
const item = (id: string, u: number, extra: Partial<RackItem> = {}): RackItem => ({ id, kind: 'device', nodeId: id, u, height: 1, depth: 'full', ...extra });
const pdu = (id: string, u: number, extra: Partial<RackItem> = {}): RackItem => ({ id, kind: 'pdu', label: id, u, height: 1, depth: 'rear', ...extra });
const project = (nodes: DeviceNode[], rack: Rack): Project =>
  ({ id: 'p1', name: 'T', activePageId: 'pg', createdAt: 0, updatedAt: 0, racks: [rack], pages: [{ id: 'pg', name: 'N', kind: 'network', nodes, edges: [] }] }) as unknown as Project;
const devMap = (p: Project) => new Map(p.pages.flatMap((pg) => pg.nodes).filter((n): n is DeviceNode => n.type === 'device').map((n) => [n.id, n]));

/** The built-in "Small network + rack", every power supply plugged in. */
function smallRackPlugged() {
  const p = projectFromTemplate(BUILT_IN_TEMPLATES.find((t) => t.id === 'tpl-office-rack')!.project, 'C');
  const r = p.racks![0];
  const rack = { ...r, power: plugInAll(r, devMap(p), st) };
  return { p: { ...p, racks: [rack, ...p.racks!.slice(1)] } as Project, rack };
}

describe('f04 B1: with cords drawn, the UPS load, runtime and the cords\' warnings still reach the checks', () => {
  it('rackPower keeps the UPS row (load and runtime) from the cords', () => {
    const { p, rack } = smallRackPlugged();
    assert.ok(rack.power!.length > 0);
    const pw = rackPower(p, rack, st);
    assert.ok(pw.ups.length > 0, 'the UPS is still listed');
    const u = pw.ups[0];
    assert.ok(u.loadW > 0 && Number.isFinite(u.runtimeMin), JSON.stringify(u));
    assert.ok(pw.cords && pw.cords.sources.some((s) => s.kind === 'ups' && s.loadW === u.loadW));
  });

  it('an overloaded UPS through its cords is flagged in Check Diagram and Racks Overview', () => {
    const nodes = [dev('ups', 'ups', { ups: { capacityW: 500, runtimeHalfMin: 10 } }), dev('s1', 'server', { powerW: 400 }), dev('s2', 'server', { powerW: 400 })];
    const rack: Rack = { id: 'r', name: 'Rack A', units: 12, items: [item('ups', 1, { height: 2 }), item('s1', 4), item('s2', 6), pdu('pduA', 8), pdu('pduB', 9)] } as Rack;
    const p0 = project(nodes, rack);
    const plugged: Rack = { ...rack, power: plugInAll(rack, devMap(p0), st) };
    const p = { ...p0, racks: [plugged] } as Project;
    const issues = checkProject(p, st).filter((i) => i.rule === 'Rack power');
    assert.ok(issues.some((i) => /ups is overloaded/.test(i.message) && i.severity === 'warning'), issues.map((i) => i.message).join('\n'));
    const row = rackOverview(p, st)[0];
    assert.equal(row.level, 'bad');
    assert.ok(row.upsText.includes('ups'), row.upsText);
  });

  it('sends the cords\' own warnings (unplugged, single supply) to Check Diagram and Racks Overview', () => {
    const nodes = [dev('ups', 'ups', { ups: { capacityW: 1500 } }), dev('srv', 'server'), dev('sw', 'switch-24')];
    const rack: Rack = { id: 'r', name: 'Rack A', units: 12, items: [item('ups', 1, { height: 2 }), item('srv', 4), item('sw', 6), pdu('pduA', 8)],
      power: [{ id: 'a', from: 'pduA', inlet: 'IN', to: 'ups', outlet: 1 }, { id: 'b', from: 'srv', inlet: 'PSU1', to: 'pduA', outlet: 1 }] } as Rack;
    const p = project(nodes, rack);
    const msgs = checkProject(p, st).filter((i) => i.rule === 'Rack power').map((i) => i.message);
    assert.ok(msgs.some((m) => /only 1 of its 2 power supplies/.test(m)), msgs.join('\n'));
    assert.ok(msgs.some((m) => /Not plugged in: sw/.test(m)), msgs.join('\n'));
    const row = rackOverview(p, st)[0];
    assert.ok(row.checks.some((c) => /Not plugged in: sw/.test(c.text)));
  });
});

describe('f04 B2: failover counts each device once', () => {
  const watts = (id: string) => (id === 'srv' ? 800 : 0);
  it('two supplies on two PDUs on one UPS: the UPS failover is the server once', () => {
    const nodes = [dev('ups', 'ups', { ups: { capacityW: 1000 } }), dev('srv', 'server')];
    const rack: Rack = { id: 'r', name: 'R', units: 12, items: [item('ups', 1, { height: 2 }), item('srv', 4), pdu('A', 8), pdu('B', 9)],
      power: [{ id: '1', from: 'A', inlet: 'IN', to: 'ups', outlet: 1 }, { id: '2', from: 'B', inlet: 'IN', to: 'ups', outlet: 2 },
        { id: '3', from: 'srv', inlet: 'PSU1', to: 'A', outlet: 1 }, { id: '4', from: 'srv', inlet: 'PSU2', to: 'B', outlet: 1 }] } as Rack;
    const l = powerLoads(rack, new Map(nodes.map((n) => [n.id, n])), st, watts);
    const ups = l.sources.find((s) => s.itemId === 'ups')!;
    assert.equal(ups.loadW, 800);
    assert.equal(ups.failoverW, 800);
    assert.equal(l.sources.find((s) => s.itemId === 'A')!.failoverW, 800);
    assert.ok(!l.warnings.some((w) => /other feed fails/.test(w)), l.warnings.join('\n'));
  });
  it('both supplies on one PDU: no "other feed" warning past the real load', () => {
    const { p, rack } = smallRackPlugged();
    const pw = rackPower(p, rack, st);
    assert.ok(!pw.warnings.some((w) => /other feed fails/.test(w)), pw.warnings.join('\n'));
    const ups = pw.cords!.sources.find((s) => s.kind === 'ups')!;
    assert.equal(ups.failoverW, ups.loadW);
  });
});

describe('f04 gap: PDU amps and outlets used', () => {
  it('gives the current at the circuit voltage and the outlets in use', () => {
    const nodes = [dev('srv', 'server')];
    const rack: Rack = { id: 'r', name: 'R', units: 12, feedVolts: 208, items: [item('srv', 4), pdu('A', 8, { outlets: 12 })],
      power: [{ id: '1', from: 'srv', inlet: 'PSU1', to: 'A', outlet: 1 }, { id: '2', from: 'srv', inlet: 'PSU2', to: 'A', outlet: 5 }] } as Rack;
    const a = powerLoads(rack, new Map(nodes.map((n) => [n.id, n])), st, () => 416, undefined, 208).sources[0];
    assert.equal(a.amps, 2);
    assert.equal(a.volts, 208);
    assert.equal(a.outletsUsed, 2);
    assert.equal(a.outlets, 12);
  });
});

describe('f04 B3: a template keeps the rack\'s power cords and shelf links', () => {
  it('Save as template, then New client from it', () => {
    const { p } = smallRackPlugged();
    const r0 = p.racks![0];
    const shelf: RackItem = { id: 'shelf1', kind: 'shelf', label: 'Shelf', u: 20, height: 1, depth: 'full' };
    const onShelf = r0.items.find((it) => it.kind === 'device')!;
    const withShelf = { ...p, racks: [{ ...r0, items: [...r0.items.map((it) => (it.id === onShelf.id ? { ...it, shelf: { id: 'shelf1', x: 10 } } : it)), shelf] }] } as Project;
    const before = validCords(withShelf.racks![0], devMap(withShelf), st).length;
    assert.ok(before > 0);
    const q = projectFromTemplate(templateFromProject(withShelf, 'T', '').project, 'New');
    const r = q.racks![0];
    assert.equal(validCords(r, devMap(q), st).length, before);
    const ids = new Set(r.items.map((it) => it.id));
    for (const c of r.power!) assert.ok(ids.has(c.from) && ids.has(c.to));
    const sh = r.items.find((it) => it.kind === 'shelf' && it.u === 20)!;
    for (const it of r.items) if (it.shelf) assert.ok(ids.has(it.shelf.id), 'every shelf link points at a shelf in the new rack');
    assert.ok(r.items.some((it) => it.shelf?.id === sh.id));
    assert.ok(!ids.has('shelf1'));
  });
});

describe('f04 B4: dragging a plug cannot make a loop or a cord into itself', () => {
  const S = () => useDiagram.getState();
  const load = (power: PowerCord[]) => {
    const p = project([dev('ups', 'ups'), dev('srv', 'server-x', { psus: 1 })], {
      id: 'r', name: 'R', units: 12, power,
      items: [item('ups', 1, { height: 2 }), item('srv', 6), pdu('A', 4), pdu('B', 5)],
    } as Rack);
    useDiagram.setState({ projects: { p1: p }, currentId: 'p1', past: [], future: [] });
  };
  const rackNow = () => S().projects.p1.racks![0];
  it('refuses a move that plugs two PDUs into each other', () => {
    load([{ id: 'a', from: 'A', inlet: 'IN', to: 'ups', outlet: 1 }, { id: 'b', from: 'B', inlet: 'IN', to: 'A', outlet: 1 }]);
    assert.equal(S().movePowerCordEnd('r', 'a', 'to', { item: 'B', slot: 2 }), false);
    assert.equal(rackNow().power!.find((c) => c.id === 'a')!.to, 'ups');
    assert.equal(S().past.length, 0, 'no undo step for a refused move');
  });
  it('refuses a swap that would leave the other cord plugged into itself', () => {
    load([{ id: 'b', from: 'B', inlet: 'IN', to: 'A', outlet: 2 }, { id: 's', from: 'srv', inlet: 'PSU', to: 'B', outlet: 1 }]);
    assert.equal(S().movePowerCordEnd('r', 's', 'to', { item: 'A', slot: 2 }), false);
    assert.deepEqual(rackNow().power!.map((c) => `${c.from}>${c.to}#${c.outlet}`), ['B>A#2', 'srv>B#1']);
  });
  it('still allows an ordinary move and swap', () => {
    load([{ id: 'a', from: 'A', inlet: 'IN', to: 'ups', outlet: 1 }, { id: 's', from: 'srv', inlet: 'PSU', to: 'A', outlet: 1 }]);
    assert.equal(S().movePowerCordEnd('r', 's', 'to', { item: 'B', slot: 3 }), true);
    assert.equal(rackNow().power!.find((c) => c.id === 's')!.to, 'B');
  });
});

describe('f04 B5: a switched PDU\'s input lead is not a C13–C14 cord', () => {
  it('counts only the equipment\'s cords', () => {
    const nodes = [dev('ups', 'ups'), dev('npdu', 'pdu-network'), dev('srv', 'server')];
    const rack: Rack = { id: 'r', name: 'R', units: 12, items: [item('ups', 1, { height: 2 }), item('npdu', 4), item('srv', 6), pdu('A', 8)] } as Rack;
    const p0 = project(nodes, rack);
    const p = { ...p0, racks: [{ ...rack, power: plugInAll(rack, devMap(p0), st) }] } as Project;
    const cordsFromDevices = p.racks![0].power!.filter((c) => c.from === 'srv').length;
    const row = billOfMaterials(p, st).sections.flatMap((s) => s.rows).find((x) => /Power cord C13/.test(x.item));
    assert.equal(row?.qty, cordsFromDevices);
  });
});

describe('f04 B6: stale cords are ignored everywhere', () => {
  const nodes = [dev('ups', 'ups', { ups: { capacityW: 1000 } }), dev('srv', 'server', { psus: 1, name: 'File server', status: 'planned' })];
  const rack: Rack = { id: 'r', name: 'R', units: 12, items: [item('ups', 1, { height: 2 }), item('srv', 6), pdu('A', 4, { outlets: 2 })],
    power: [{ id: 'old1', from: 'srv', inlet: 'PSU1', to: 'A', outlet: 1 }, { id: 'old2', from: 'srv', inlet: 'PSU2', to: 'A', outlet: 5 }] } as Rack;
  const p = project(nodes, rack);
  it('rackPower does not switch to cord mode for stale cords alone', () => {
    const pw = rackPower(p, rack, st);
    assert.equal(pw.cords, undefined);
    assert.equal(pw.ups.length, 1);
    assert.ok(pw.ups[0].loadW > 0);
    assert.equal(staleCords(rack, devMap(p), st).length, 2);
  });
  it('the cutover plan does not list a stale cord under Power', () => {
    const steps = cutoverPlan(p, st).steps;
    const mount = steps.find((s) => /File server/.test(s.text))!;
    assert.ok(mount, steps.map((s) => s.text).join('\n'));
    assert.ok(!/Power:/.test(mount.detail), mount.detail);
  });
});

describe('f04 B4: a loop already in a file is reported', () => {
  it('says the PDUs plugged into each other have no power', () => {
    const rack: Rack = { id: 'r', name: 'R', units: 12, items: [pdu('A', 4), pdu('B', 5)],
      power: [{ id: 'a', from: 'A', inlet: 'IN', to: 'B', outlet: 1 }, { id: 'b', from: 'B', inlet: 'IN', to: 'A', outlet: 1 }] } as Rack;
    const l = powerLoads(rack, new Map(), st, () => 0);
    assert.ok(l.warnings.some((w) => /plugged into each other/.test(w)), l.warnings.join('\n'));
  });
});
