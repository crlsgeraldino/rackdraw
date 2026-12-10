/**
 * Review → Cutover Plan: the job written out as a work order, from Current vs Proposed (lib/scenario.ts). Planned
 * equipment is mounted and powered, cables marked New are run, cables marked Remove are taken out, retired equipment
 * goes; and where a removed cable and a new one share a port, that's one step: move the cable at that port from the
 * old device to the new one ("At Patch panel A 7: move from Old switch 14 to New switch 3"). Then checks, and the
 * same steps backwards to undo the job if it has to be rolled back.
 */
import { endPortName, kindOf } from './cableRole';
import { accessLines, firstContact } from './clientInfo';
import { inletsOf, sourceOf } from './powerCords';
import { rackLabel } from './rack';
import { cableChange, deviceChange } from './scenario';
import { isPassThrough } from './trace';
import type { AppNode, CableEdge, DeviceNode, Project, StencilDef } from './types';

type Stencils = (id: string) => StencilDef | undefined;

export type CutoverSection = 'prep' | 'install' | 'move' | 'connect' | 'disconnect' | 'remove' | 'verify';

/** The order of the work: a removed cable comes out before anything is plugged into its port. */
export const CUTOVER_ORDER: CutoverSection[] = ['prep', 'install', 'disconnect', 'move', 'connect', 'remove', 'verify'];

export const SECTION_TITLES: Record<CutoverSection, string> = {
  prep: 'Before you start',
  install: 'Mount and power the new equipment',
  disconnect: 'Disconnect cables being removed',
  move: 'Move cables',
  connect: 'Run and connect new cables',
  remove: 'Remove retired equipment',
  verify: 'Check',
};

export interface CutoverStep {
  section: CutoverSection;
  /** What to do. */
  text: string;
  /** Where: rack and U, or the device's location, or the page. */
  where: string;
  /** Cable type, length, label, VLAN; the power cords to plug in. */
  detail: string;
  /** How to put it back (rollback); empty for steps with nothing to undo. */
  undo: string;
}

export interface CutoverPlan {
  steps: CutoverStep[];
  counts: { install: number; move: number; connect: number; disconnect: number; remove: number };
}

interface End { id: string; handle?: string; text: string; device?: DeviceNode; passive: boolean }

export function cutoverPlan(p: Project, stencil: Stencils): CutoverPlan {
  const byId = new Map<string, AppNode>(p.pages.flatMap((pg) => pg.nodes).map((n) => [n.id, n]));
  const pageName = new Map<string, string>();
  for (const pg of p.pages) for (const n of pg.nodes) pageName.set(n.id, pg.name);
  const mount = new Map<string, { rack: string; label: string; u: number; itemId: string; rackId: string }>();
  for (const r of p.racks ?? []) for (const it of r.items) if (it.nodeId) mount.set(it.nodeId, { rack: r.name, label: rackLabel(it), u: it.u, itemId: it.id, rackId: r.id });
  const dev = (id: string) => { const n = byId.get(id); return n?.type === 'device' ? n : undefined; };
  const name = (id: string) => {
    const n = byId.get(id);
    if (n?.type === 'device') return n.data.name?.trim() || stencil(n.data.stencilId)?.name || 'Device';
    const t = (n?.data as { text?: string; label?: string } | undefined);
    return (t?.text || t?.label || '').replace(/\s+/g, ' ').trim().slice(0, 40) || 'Shape';
  };
  const cmp = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
  const where = (id: string) => {
    const m = mount.get(id);
    if (m) return `${m.rack} ${m.label}`;
    return dev(id)?.data.location?.trim() || pageName.get(id) || '';
  };
  const end = (id: string, handle?: string | null): End => {
    const d = dev(id);
    const st = d ? stencil(d.data.stencilId) : undefined;
    const port = endPortName(d, st, handle);
    return { id, handle: handle ?? undefined, text: [name(id), port && (/^\d+$/.test(port) ? `port ${port}` : port)].filter(Boolean).join(' '), device: d, passive: isPassThrough(d, st) };
  };
  const cableDetail = (e: CableEdge) => [e.data?.cable, e.data?.length, e.data?.label && `label ${e.data.label}`, e.data?.vlan && `VLAN ${e.data.vlan}`].filter(Boolean).join(' · ');
  const sortKey = (id: string) => { const m = mount.get(id); return m ? `0 ${m.rack} ${String(999 - m.u).padStart(3, '0')}` : `1 ${where(id)} ${name(id)}`; };
  /** Rack top-down, then port by port (1, 2, 10, not 1, 10, 2). */
  const byEnds = (a: CableEdge, b: CableEdge) => cmp(sortKey(a.source), sortKey(b.source)) || cmp(ends(a).map((x) => x.text).join(' '), ends(b).map((x) => x.text).join(' '));

  const added = [...byId.values()].filter((n): n is DeviceNode => n.type === 'device' && deviceChange(n) === 'new').sort((a, b) => cmp(sortKey(a.id), sortKey(b.id)));
  const retired = [...byId.values()].filter((n): n is DeviceNode => n.type === 'device' && deviceChange(n) === 'remove').sort((a, b) => cmp(sortKey(a.id), sortKey(b.id)));
  const edges = p.pages.flatMap((pg) => pg.edges);
  const newCables = edges.filter((e) => cableChange(e, byId) === 'new');
  const goneCables = edges.filter((e) => cableChange(e, byId) === 'remove');

  // Moves: a cable going and a cable coming at the same port of equipment that stays.
  const moves: { at: End; from: End; to: End; gone: CableEdge; made: CableEdge }[] = [];
  const usedNew = new Set<string>(), usedGone = new Set<string>();
  const ends = (e: CableEdge): [End, End] => [end(e.source, e.sourceHandle), end(e.target, e.targetHandle)];
  const stays = (x: End) => !!x.device && !deviceChange(x.device);
  // Patch panel ports first: that's where a patch cord is moved from the old switch to the new one.
  const candidates = goneCables.flatMap((g) => newCables.map((n) => ({ g, n }))).map(({ g, n }) => {
    const [ga, gb] = ends(g), [na, nb] = ends(n);
    for (const [x, y, other, next] of [[ga, na, gb, nb], [ga, nb, gb, na], [gb, na, ga, nb], [gb, nb, ga, na]] as const) {
      if (x.id === y.id && x.handle === y.handle && x.handle && stays(x) && !(other.id === next.id && other.handle === next.handle)) return { g, n, at: x, from: other, to: next };
    }
    return null;
  }).filter((x): x is NonNullable<typeof x> => !!x).sort((a, b) => Number(b.at.passive) - Number(a.at.passive));
  for (const c of candidates) {
    if (usedNew.has(c.n.id) || usedGone.has(c.g.id)) continue;
    usedNew.add(c.n.id); usedGone.add(c.g.id);
    moves.push({ at: c.at, from: c.from, to: c.to, gone: c.g, made: c.n });
  }
  moves.sort((a, b) => cmp(sortKey(a.at.id), sortKey(b.at.id)) || cmp(a.at.text, b.at.text));

  const steps: CutoverStep[] = [];
  const add = (section: CutoverSection, text: string, whereText: string, detail = '', undo = '') => steps.push({ section, text, where: whereText, detail, undo });

  // Before you start.
  const touched = new Set<string>();
  for (const e of [...newCables, ...goneCables]) { touched.add(e.source); touched.add(e.target); }
  // Network equipment the job touches, the one coming out too (its VLANs and settings go to the new one; it's the
  // way back). Not the ISP's modem: not ours to back up.
  for (const d of retired) touched.add(d.id);
  const network = [...touched].map(dev).filter((d): d is DeviceNode => !!d && deviceChange(d) !== 'new' && ['edge', 'switch', 'core'].includes(kindOf(d, stencil(d.data.stencilId))))
    .sort((a, b) => cmp(name(a.id), name(b.id)));
  if (network.length) add('prep', `Back up the configuration of ${network.map((d) => name(d.id)).join(', ')}`, '', 'Before any cable is moved, so the job can be undone.');
  const contact = firstContact(p);
  if (contact) add('prep', `Confirm the work window with ${contact}`, p.site ?? '', 'Users on the moved ports lose their connection for a moment.');
  const access = accessLines(p.access);
  if (access.length) add('prep', 'Site access', p.site ?? '', access.map(([k, v]) => `${k}: ${v}`).join(' · '));
  // Two new cables drawn on one port (one on a patch panel's front and back is fine): the drawing needs a look first.
  const onPort = new Map<string, number>();
  for (const e of newCables) for (const [id, h] of [[e.source, e.sourceHandle], [e.target, e.targetHandle]] as const) {
    if (!h) continue;
    const k = `${id}\u0000${h}`;
    onPort.set(k, (onPort.get(k) ?? 0) + 1);
  }
  const crowded = [...onPort].filter(([k, n]) => { const [id] = k.split('\u0000'); return n > (end(id).passive ? 2 : 1); })
    .map(([k]) => { const [id, h] = k.split('\u0000'); return end(id, h).text; });
  const dupes = newCables.filter((e, i) => newCables.findIndex((x) => x.source === e.source && x.target === e.target && x.sourceHandle === e.sourceHandle && x.targetHandle === e.targetHandle) !== i).length;
  if (crowded.length || dupes) add('prep', `Check the drawing first: ${[crowded.length && `two new cables on ${crowded.join(', ')}`, dupes && `${dupes} new cable${dupes === 1 ? ' is' : 's are'} drawn twice`].filter(Boolean).join('; ')}`, '', 'One port takes one cable: fix the drawing so the steps below are right.');
  const labelled = newCables.filter((e) => e.data?.label).length;
  if (labelled) add('prep', `Print ${labelled} cable label${labelled === 1 ? '' : 's'} (Data → Labels)`, '', 'Both ends of each new cable.');

  // Mount and power.
  for (const d of added) {
    const m = mount.get(d.id);
    const st = stencil(d.data.stencilId);
    let power = '';
    if (m) {
      const rack = (p.racks ?? []).find((r) => r.id === m.rackId)!;
      const it = rack.items.find((x) => x.id === m.itemId)!;
      const names = new Map(rack.items.map((x) => {
        const xd = x.nodeId ? dev(x.nodeId) : undefined;
        return [x.id, sourceOf(x, xd, xd ? stencil(xd.data.stencilId) : undefined)?.label ?? xd?.data.name ?? x.label ?? 'PDU'];
      }));
      const inlets = new Map(inletsOf(it, d, st).map((i) => [i.id, i.label]));
      power = (rack.power ?? []).filter((c) => c.from === it.id).map((c) => `${inlets.get(c.inlet) ?? c.inlet} → ${names.get(c.to) ?? 'PDU'} outlet ${c.outlet}`).join('; ');
    }
    add('install', `${m ? 'Mount' : 'Install'} ${name(d.id)}${d.data.model ? ` (${d.data.model})` : ''}`, where(d.id), [power && `Power: ${power}`, d.data.ip && `IP ${d.data.ip}`].filter(Boolean).join(' · '), `Remove ${name(d.id)}`);
  }
  // Equipment that stays but is plugged into a new UPS or PDU: re-plug it (one at a time if it has two supplies).
  for (const r of p.racks ?? []) {
    const item = new Map(r.items.map((x) => [x.id, x]));
    for (const c of r.power ?? []) {
      const fromIt = item.get(c.from), toIt = item.get(c.to);
      const fromDev = fromIt?.nodeId ? dev(fromIt.nodeId) : undefined, toDev = toIt?.nodeId ? dev(toIt.nodeId) : undefined;
      const supplyNew = toDev ? deviceChange(toDev) === 'new' : false;
      if (!fromIt || !toIt || !supplyNew || (fromDev && deviceChange(fromDev))) continue;
      const who = fromDev ? name(fromDev.id) : fromIt.label || 'Equipment';
      const inlet = fromDev ? inletsOf(fromIt, fromDev, stencil(fromDev.data.stencilId)).find((i) => i.id === c.inlet)?.label ?? c.inlet : c.inlet;
      const to = sourceOf(toIt, toDev, toDev ? stencil(toDev.data.stencilId) : undefined)?.label ?? (toDev ? name(toDev.id) : 'PDU');
      add('install', `Re-plug ${who} ${inlet} into ${to} outlet ${c.outlet}`, `${r.name} ${rackLabel(fromIt)}`, 'One supply at a time on equipment with two, so it stays on', `Plug ${who} ${inlet} back into its old supply`);
    }
  }

  // Removed cables come out first, so the ports are free for the moves and the new cables.
  for (const e of goneCables.filter((x) => !usedGone.has(x.id)).sort(byEnds)) {
    const [a, b] = ends(e);
    add('disconnect', `Disconnect and remove the cable ${a.text} – ${b.text}`, where(e.source), cableDetail(e), `Plug ${a.text} back into ${b.text}`);
  }

  // Moves. A move onto a port another move frees (two cords swapped) can't be done as written: say so.
  const same = (x: End, y: End) => x.id === y.id && x.handle === y.handle;
  for (const mv of moves) {
    const freedBy = moves.find((o) => o !== mv && same(o.from, mv.to));
    const swap = freedBy ? `${mv.to.text} is still in use until the cable at ${freedBy.at.text} is moved: unplug both first, then plug each into its new port` : '';
    add('move', `At ${mv.at.text}: move the cable from ${mv.from.text} to ${mv.to.text}`, where(mv.at.id), [cableDetail(mv.made), swap].filter(Boolean).join(' · '), `At ${mv.at.text}: move it back to ${mv.from.text}`);
  }

  // New cables: those to new equipment first (it's just been mounted), in rack order.
  const fresh = newCables.filter((e) => !usedNew.has(e.id)).sort((a, b) => {
    const na = Number(!(deviceChange(byId.get(a.source)) || deviceChange(byId.get(a.target)))), nb = Number(!(deviceChange(byId.get(b.source)) || deviceChange(byId.get(b.target))));
    return na - nb || byEnds(a, b);
  });
  for (const e of fresh) {
    const [a, b] = ends(e);
    add('connect', `Connect ${a.text} to ${b.text}`, where(e.source), cableDetail(e), `Unplug ${a.text} – ${b.text}`);
  }
  for (const d of retired) add('remove', `Remove ${name(d.id)}${d.data.model ? ` (${d.data.model})` : ''}`, where(d.id), [`Unplug its power`, d.data.serial && `serial ${d.data.serial}: note it for disposal`].filter(Boolean).join(' · '), `Put ${name(d.id)} back`);

  // Checks: every device at the end of a moved or new cable, and the new equipment.
  const check = new Map<string, DeviceNode>();
  for (const d of added) check.set(d.id, d);
  for (const e of [...newCables]) for (const id of [e.source, e.target]) { const d = dev(id); if (d && !deviceChange(d) && !isPassThrough(d, stencil(d.data.stencilId))) check.set(id, d); }
  for (const mv of moves) if (mv.to.device && !mv.to.passive) check.set(mv.to.id, mv.to.device);
  for (const d of [...check.values()].sort((a, b) => cmp(sortKey(a.id), sortKey(b.id)) || cmp(name(a.id), name(b.id)))) {
    add('verify', `${name(d.id)} is online`, where(d.id), d.data.ip ? `ping ${d.data.ip}` : 'link light on, reachable');
  }
  if (steps.some((s) => s.section !== 'prep')) add('verify', 'Update the documentation: mark the planned equipment Active, delete the retired equipment and removed cables', '', 'Review → Scenario shows what is still marked');

  return { steps, counts: { install: added.length, move: moves.length, connect: fresh.length, disconnect: goneCables.length - usedGone.size, remove: retired.length } };
}

/** The steps to undo the job, last first. */
export const rollbackSteps = (plan: CutoverPlan) => plan.steps.filter((s) => s.undo).reverse();
