/**
 * Review → Cutover Plan: the job written out as a work order, from Current vs Proposed (lib/scenario.ts). Planned
 * equipment is mounted and powered, cables marked New are run, cables marked Remove are taken out, retired equipment
 * goes; and where a removed cable and a new one share a port, that's one step: move the cable at that port from the
 * old device to the new one ("At Patch panel A 7: move from Old switch 14 to New switch 3"). Then checks, and the
 * same steps backwards to undo the job if it has to be rolled back.
 */
import { endPortName, kindOf } from './cableRole';
import { accessLines, firstContact } from './clientInfo';
import { fittingCords, inletsOf, sourceOf } from './powerCords';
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
  const cmp = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
  const where = (id: string) => {
    const m = mount.get(id);
    if (m) return `${m.rack} ${m.label}`;
    return dev(id)?.data.location?.trim() || pageName.get(id) || '';
  };
  const baseName = (id: string) => {
    const n = byId.get(id);
    if (n?.type === 'device') return n.data.name?.trim() || stencil(n.data.stencilId)?.name || 'Device';
    const t = (n?.data as { text?: string; label?: string } | undefined);
    return (t?.text || t?.label || '').replace(/\s+/g, ' ').trim().slice(0, 40) || 'Shape';
  };
  // Two pieces of equipment the job touches with one name (two unnamed "Wireless access point"s): told apart by where
  // they are, else numbered, so every step says which one.
  const sortKey = (id: string) => { const m = mount.get(id); return m ? `0 ${m.rack} ${String(999 - m.u).padStart(3, '0')}` : `1 ${where(id)} ${baseName(id)}`; };
  const shownName = new Map<string, string>();
  {
    const byName = new Map<string, string[]>();
    for (const n of byId.values()) if (n.type === 'device') byName.set(baseName(n.id).toLowerCase(), [...(byName.get(baseName(n.id).toLowerCase()) ?? []), n.id]);
    for (const ids of byName.values()) {
      if (ids.length < 2) continue;
      const withWhere = ids.map((id) => (where(id) ? `${baseName(id)} (${where(id)})` : baseName(id)));
      const clash = withWhere.length !== new Set(withWhere.map((x) => x.toLowerCase())).size;
      [...ids].sort((a, b) => cmp(sortKey(a), sortKey(b))).forEach((id, i) => shownName.set(id, clash ? `${baseName(id)} #${i + 1}` : withWhere[ids.indexOf(id)]));
    }
  }
  const name = (id: string) => shownName.get(id) ?? baseName(id);
  // Each end worked out once (a 48-port switch swap has thousands of comparisons).
  const endCache = new Map<string, End>();
  const end = (id: string, handle?: string | null): End => {
    const k = `${id}\u0000${handle ?? ''}`;
    const hit = endCache.get(k);
    if (hit) return hit;
    const d = dev(id);
    const st = d ? stencil(d.data.stencilId) : undefined;
    const port = endPortName(d, st, handle);
    const e = { id, handle: handle ?? undefined, text: [name(id), port && (/^\d+$/.test(port) ? `port ${port}` : port)].filter(Boolean).join(' '), device: d, passive: isPassThrough(d, st) };
    endCache.set(k, e);
    return e;
  };
  const endsCache = new Map<string, [End, End]>();
  const ends = (e: CableEdge): [End, End] => {
    let x = endsCache.get(e.id);
    if (!x) { x = [end(e.source, e.sourceHandle), end(e.target, e.targetHandle)]; endsCache.set(e.id, x); }
    return x;
  };
  const cableDetail = (e: CableEdge) => [e.data?.cable, e.data?.length, e.data?.label && `label ${e.data.label}`, e.data?.vlan && `VLAN ${e.data.vlan}`].filter(Boolean).join(' · ');
  const keyOf = new Map<string, string>();
  const edgeKey = (e: CableEdge) => {
    let k = keyOf.get(e.id);
    if (!k) { k = `${sortKey(e.source)}\u0000${ends(e).map((x) => x.text).join(' ')}`; keyOf.set(e.id, k); }
    return k;
  };
  /** Rack top-down, then port by port (1, 2, 10, not 1, 10, 2). */
  const byEnds = (a: CableEdge, b: CableEdge) => cmp(edgeKey(a), edgeKey(b));

  const added = [...byId.values()].filter((n): n is DeviceNode => n.type === 'device' && deviceChange(n) === 'new').sort((a, b) => cmp(sortKey(a.id), sortKey(b.id)));
  const retired = [...byId.values()].filter((n): n is DeviceNode => n.type === 'device' && deviceChange(n) === 'remove').sort((a, b) => cmp(sortKey(a.id), sortKey(b.id)));
  const edges = p.pages.flatMap((pg) => pg.edges);
  const newCables = edges.filter((e) => cableChange(e, byId) === 'new');
  const goneCables = edges.filter((e) => cableChange(e, byId) === 'remove');
  const stayCables = edges.filter((e) => !cableChange(e, byId));

  // The same new cable drawn twice (either way round, with or without ports): one cable, flagged.
  const pairKey = (e: CableEdge) => [`${e.source}\u0000${e.sourceHandle ?? ''}`, `${e.target}\u0000${e.targetHandle ?? ''}`].sort().join('\u0001');
  const seenPair = new Set<string>();
  const extra = new Set<string>();
  for (const e of newCables) { const k = pairKey(e); if (seenPair.has(k)) extra.add(e.id); else seenPair.add(k); }
  const realNew = newCables.filter((e) => !extra.has(e.id));

  // Moves: a cable going and a cable coming at the same port of equipment that stays. At a patch panel port only like
  // for like: a cord from the old switch to the new switch; the punch-down behind the port is another cable.
  const moves: { at: End; from: End; to: End; gone: CableEdge; made: CableEdge }[] = [];
  const usedNew = new Set<string>(), usedGone = new Set<string>();
  const stays = (x: End) => !!x.device && !deviceChange(x.device);
  const kindOfEnd = (x: End) => (x.passive ? 'cabling' : x.device ? kindOf(x.device, stencil(x.device.data.stencilId)) : 'other');
  const network = (k: string) => ['switch', 'core', 'edge', 'server', 'storage', 'wan'].includes(k);
  const alike = (a: End, b: End) => { const ka = kindOfEnd(a), kb = kindOfEnd(b); return ka === kb || (network(ka) && network(kb)); };
  const newAt = new Map<string, CableEdge[]>();
  for (const n of realNew) for (const x of ends(n)) if (x.handle) {
    const k = `${x.id}\u0000${x.handle}`;
    const list = newAt.get(k);
    if (list) list.push(n); else newAt.set(k, [n]);
  }
  const candidates: { g: CableEdge; n: CableEdge; at: End; from: End; to: End }[] = [];
  for (const g of goneCables) {
    const [ga, gb] = ends(g);
    for (const [x, other] of [[ga, gb], [gb, ga]] as const) {
      if (!x.handle || !stays(x)) continue;
      for (const n of newAt.get(`${x.id}\u0000${x.handle}`) ?? []) {
        const [na, nb] = ends(n);
        const next = na.id === x.id && na.handle === x.handle ? nb : na;
        if (other.id === next.id && other.handle === next.handle) continue;
        if (x.passive && !alike(other, next)) continue;
        candidates.push({ g, n, at: x, from: other, to: next });
      }
    }
  }
  // Patch panel ports first: that's where a patch cord is moved from the old switch to the new one.
  candidates.sort((a, b) => Number(b.at.passive) - Number(a.at.passive));
  for (const c of candidates) {
    if (usedNew.has(c.n.id) || usedGone.has(c.g.id)) continue;
    usedNew.add(c.n.id); usedGone.add(c.g.id);
    moves.push({ at: c.at, from: c.from, to: c.to, gone: c.g, made: c.n });
  }
  // In the order they can be done: a move whose new port another move frees comes after that one. Moves that free
  // each other's ports (two cords swapped, three rotated) can't: unplug them all first.
  const same = (x: End, y: End) => x.id === y.id && x.handle === y.handle;
  moves.sort((a, b) => cmp(sortKey(a.at.id), sortKey(b.at.id)) || cmp(a.at.text, b.at.text));
  type Move = (typeof moves)[number];
  const portKey = (x: End) => `${x.id}\u0000${x.handle ?? ''}`;
  // The move that frees a port (its cable leaves that port).
  const freer = new Map<string, Move>();
  for (const mv of moves) freer.set(portKey(mv.from), mv);
  const blocker = (mv: Move) => { const o = freer.get(portKey(mv.to)); return o && o !== mv && same(o.from, mv.to) ? o : undefined; };
  const ordered: Move[] = [];
  const waiting = new Set(moves);
  const cycle = new Set<Move>();
  while (waiting.size) {
    const ready = [...waiting].filter((mv) => { const b = blocker(mv); return !b || !waiting.has(b); });
    if (!ready.length) { for (const mv of waiting) { cycle.add(mv); ordered.push(mv); } break; }
    for (const mv of ready) { waiting.delete(mv); ordered.push(mv); }
  }
  // Only the moves really in a loop stay flagged (those merely waiting behind one are not).
  for (const mv of [...cycle]) {
    let at: Move | undefined = mv, loop = false;
    for (let i = 0; i <= cycle.size && at; i++) {
      at = blocker(at);
      if (at === mv) { loop = true; break; }
    }
    if (!loop) cycle.delete(mv);
  }
  // Each loop on its own: two separate swaps are two pairs, not four cables to unplug at once.
  const loopSize = new Map<Move, number>();
  for (const mv of cycle) {
    if (loopSize.has(mv)) continue;
    const members: Move[] = [];
    for (let at: Move | undefined = mv; at && !members.includes(at); at = blocker(at)) members.push(at);
    for (const m of members) loopSize.set(m, members.length);
  }

  const steps: CutoverStep[] = [];
  const add = (section: CutoverSection, text: string, whereText: string, detail = '', undo = '') => steps.push({ section, text, where: whereText, detail, undo });

  // Before you start.
  const touched = new Set<string>();
  for (const e of [...newCables, ...goneCables]) { touched.add(e.source); touched.add(e.target); }
  // Network equipment the job touches, the one coming out too (its VLANs and settings go to the new one; it's the
  // way back). Not the ISP's modem: not ours to back up.
  for (const d of retired) touched.add(d.id);
  const backups = [...touched].map(dev).filter((d): d is DeviceNode => !!d && deviceChange(d) !== 'new' && ['edge', 'switch', 'core'].includes(kindOf(d, stencil(d.data.stencilId))))
    .sort((a, b) => cmp(name(a.id), name(b.id)));
  if (backups.length) add('prep', `Back up the configuration of ${backups.map((d) => name(d.id)).join(', ')}`, '', 'Before any cable is moved, so the job can be undone.');
  const contact = firstContact(p);
  if (contact) add('prep', `Confirm the work window with ${contact}`, p.site ?? '', 'Users on the moved ports lose their connection for a moment.');
  const access = accessLines(p.access);
  if (access.length) add('prep', 'Site access', p.site ?? '', access.map(([k, v]) => `${k}: ${v}`).join(' · '));
  // A port that ends up with more cables than it takes: new cables, and cables that stay (a patch panel port takes
  // one in front and one behind). The drawing needs a look first.
  const onPort = new Map<string, number>();
  const count = (id: string, h?: string | null) => { if (!h) return; const k = `${id}\u0000${h}`; onPort.set(k, (onPort.get(k) ?? 0) + 1); };
  const newPorts = new Set<string>();
  for (const e of realNew) { count(e.source, e.sourceHandle); count(e.target, e.targetHandle); for (const x of ends(e)) if (x.handle) newPorts.add(`${x.id}\u0000${x.handle}`); }
  for (const e of stayCables) { count(e.source, e.sourceHandle); count(e.target, e.targetHandle); }
  const crowded = [...onPort].filter(([k, n]) => newPorts.has(k) && n > (end(k.split('\u0000')[0]).passive ? 2 : 1))
    .map(([k]) => { const [id, h] = k.split('\u0000'); return end(id, h).text; }).sort(cmp);
  if (crowded.length || extra.size) add('prep', `Check the drawing first: ${[crowded.length && `more cables than the port takes on ${crowded.join(', ')}`, extra.size && `${extra.size} new cable${extra.size === 1 ? ' is' : 's are'} drawn twice`].filter(Boolean).join('; ')}`, '', 'One port takes one cable: fix the drawing so the steps below are right.');
  const labelled = realNew.filter((e) => e.data?.label).length;
  if (labelled) add('prep', `Print ${labelled} cable label${labelled === 1 ? '' : 's'} (Data → Labels)`, '', 'Both ends of each new cable.');

  // Mount and power.
  const supplyName = (rack: { items: { id: string; nodeId?: string; label?: string }[] }, itemId: string) => {
    const x = rack.items.find((i) => i.id === itemId);
    const xd = x?.nodeId ? dev(x.nodeId) : undefined;
    return (x && sourceOf(x as never, xd, xd ? stencil(xd.data.stencilId) : undefined)?.label) ?? (xd ? name(xd.id) : x?.label) ?? 'PDU';
  };
  const inletName = (it: { nodeId?: string }, inlet: string) => {
    const d = it.nodeId ? dev(it.nodeId) : undefined;
    return inletsOf(it as never, d, d ? stencil(d.data.stencilId) : undefined).find((i) => i.id === inlet)?.label ?? inlet;
  };
  // Only cords that still fit (a supply or outlet since removed leaves its cord ignored, as everywhere else).
  const deviceMap = new Map([...byId.values()].filter((n): n is DeviceNode => n.type === 'device').map((n) => [n.id, n]));
  const cordsCache = new Map<string, ReturnType<typeof fittingCords>>();
  const cordsOf = (rack: NonNullable<Project['racks']>[number]) => {
    if (!cordsCache.has(rack.id)) cordsCache.set(rack.id, fittingCords(rack, deviceMap, stencil));
    return cordsCache.get(rack.id)!;
  };
  for (const d of added) {
    const m = mount.get(d.id);
    let power = '';
    if (m) {
      const rack = (p.racks ?? []).find((r) => r.id === m.rackId)!;
      const it = rack.items.find((x) => x.id === m.itemId)!;
      power = cordsOf(rack).filter((c) => c.from === it.id).map((c) => `${inletName(it, c.inlet)} → ${supplyName(rack, c.to)} outlet ${c.outlet}`).join('; ');
    }
    add('install', `${m ? 'Mount' : 'Install'} ${name(d.id)}${d.data.model ? ` (${d.data.model})` : ''}`, where(d.id), [power && `Power: ${power}`, d.data.ip && `IP ${d.data.ip}`].filter(Boolean).join(' · '), `Remove ${name(d.id)}`);
  }
  // Equipment that stays but is plugged into a new UPS or PDU: re-plug it. And equipment still plugged into a UPS or
  // PDU that comes out, with nothing new drawn for it: it would go dark.
  const stillOnRetired = new Map<string, string[]>();
  for (const r of p.racks ?? []) {
    const item = new Map(r.items.map((x) => [x.id, x]));
    const devOf = (itemId: string) => { const x = item.get(itemId); return x?.nodeId ? dev(x.nodeId) : undefined; };
    for (const c of cordsOf(r)) {
      const fromIt = item.get(c.from), toIt = item.get(c.to);
      const fromDev = devOf(c.from), toDev = devOf(c.to);
      if (!fromIt || !toIt || (fromDev && deviceChange(fromDev))) continue;
      const who = fromDev ? name(fromDev.id) : fromIt.label || 'Equipment';
      const inlet = inletName(fromIt, c.inlet);
      const toChange = toDev ? deviceChange(toDev) : undefined;
      // The old cord on the same supply, to a UPS or PDU that comes out (or any other).
      const old = cordsOf(r).find((o) => o !== c && o.from === c.from && o.inlet === c.inlet);
      if (toChange === 'new') {
        const supplies = inletsOf(fromIt, fromDev, fromDev ? stencil(fromDev.data.stencilId) : undefined).length;
        // A PDU (or UPS) being re-plugged takes everything plugged into it down with it.
        const fed = cordsOf(r).filter((o) => o.to === c.from).length;
        add('install', `Re-plug ${who} ${inlet} into ${supplyName(r, c.to)} outlet ${c.outlet}`, `${r.name} ${rackLabel(fromIt)}`,
          supplies > 1 ? 'One supply at a time, so it stays on'
            : fed ? `It has one input: it and the ${fed} cord${fed === 1 ? '' : 's'} plugged into it go off while it is re-plugged (in the work window)`
            : 'It has one power supply: it goes off while it is re-plugged (in the work window)',
          old ? `Plug ${who} ${inlet} back into ${supplyName(r, old.to)} outlet ${old.outlet}` : `Plug ${who} ${inlet} back into its old supply`);
      } else if (toChange === 'remove') {
        const replaced = cordsOf(r).some((o) => o !== c && o.from === c.from && o.inlet === c.inlet && deviceChange(devOf(o.to)) !== 'remove');
        if (!replaced) stillOnRetired.set(c.to, [...(stillOnRetired.get(c.to) ?? []), `${who} ${inlet}`]);
      }
    }
  }
  if (stillOnRetired.size) {
    const list = [...stillOnRetired.values()].flat();
    add('prep', `Check the power first: ${list.join(', ')} ${list.length === 1 ? 'is' : 'are'} plugged into equipment that comes out, with no new supply drawn`, '', 'Draw where each one is plugged in after the job (Racks → power cords), or it goes dark when the old UPS or PDU is unplugged.');
  }

  // Removed cables come out first, so the ports are free for the moves and the new cables.
  for (const e of goneCables.filter((x) => !usedGone.has(x.id)).sort(byEnds)) {
    const [a, b] = ends(e);
    add('disconnect', `Disconnect and remove the cable ${a.text} – ${b.text}`, where(e.source), cableDetail(e), `Plug ${a.text} back into ${b.text}`);
  }

  // Moves, in the order they can be done.
  const loopNote = (mv: Move) => `These ${loopSize.get(mv) ?? cycle.size} cables take each other's ports: unplug them all first, then plug each into its new port`;
  for (const mv of ordered) {
    add('move', `At ${mv.at.text}: move the cable from ${mv.from.text} to ${mv.to.text}`, where(mv.at.id), [cableDetail(mv.made), cycle.has(mv) && loopNote(mv)].filter(Boolean).join(' · '),
      `At ${mv.at.text}: move it back to ${mv.from.text}${cycle.has(mv) ? ' (unplug the swapped cables first)' : ''}`);
  }

  // New cables: those to new equipment first (it's just been mounted), in rack order.
  const fresh = realNew.filter((e) => !usedNew.has(e.id)).sort((a, b) => {
    const na = Number(!(deviceChange(byId.get(a.source)) || deviceChange(byId.get(a.target)))), nb = Number(!(deviceChange(byId.get(b.source)) || deviceChange(byId.get(b.target))));
    return na - nb || byEnds(a, b);
  });
  for (const e of fresh) {
    const [a, b] = ends(e);
    add('connect', `Connect ${a.text} to ${b.text}`, where(e.source), cableDetail(e), `Unplug ${a.text} – ${b.text}`);
  }
  for (const d of retired) {
    const feeds = stillOnRetired.get(mount.get(d.id)?.itemId ?? '') ?? [];
    add('remove', `Remove ${name(d.id)}${d.data.model ? ` (${d.data.model})` : ''}`, where(d.id),
      [feeds.length ? `Still powers ${feeds.join(', ')}: move them first` : 'Unplug its power', d.data.serial && `serial ${d.data.serial}: note it for disposal`].filter(Boolean).join(' · '), `Put ${name(d.id)} back`);
  }

  // Checks: every device at the end of a moved or new cable, and the new equipment.
  const check = new Map<string, DeviceNode>();
  for (const d of added) check.set(d.id, d);
  for (const e of realNew) for (const id of [e.source, e.target]) { const d = dev(id); if (d && !deviceChange(d) && !isPassThrough(d, stencil(d.data.stencilId))) check.set(id, d); }
  for (const mv of moves) if (mv.to.device && !mv.to.passive) check.set(mv.to.id, mv.to.device);
  for (const d of [...check.values()].sort((a, b) => cmp(sortKey(a.id), sortKey(b.id)) || cmp(name(a.id), name(b.id)))) {
    add('verify', `${name(d.id)} is online`, where(d.id), d.data.ip ? `ping ${d.data.ip}` : 'link light on, reachable');
  }
  if (steps.some((s) => s.section !== 'prep')) add('verify', 'Update the documentation: mark the planned equipment Active, delete the retired equipment and removed cables', '', 'Review → Scenario shows what is still marked');

  // Steps in the order the work is done (a check found late, like the power one, still comes first).
  steps.sort((a, b) => CUTOVER_ORDER.indexOf(a.section) - CUTOVER_ORDER.indexOf(b.section));
  return { steps, counts: { install: added.length, move: moves.length, connect: fresh.length, disconnect: goneCables.length - usedGone.size, remove: retired.length } };
}

/** The steps to undo the job, last first. */
export const rollbackSteps = (plan: CutoverPlan) => plan.steps.filter((s) => s.undo).reverse();
