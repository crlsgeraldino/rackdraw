/**
 * Review → Failure Impact: what stops working when one piece of equipment fails. Two ways a device goes down:
 *  - power: every power supply it has plugged in is fed (through PDUs and UPSes, rack power cords) by what failed;
 *  - network: it can no longer reach the way out (the Internet / carrier side, else the firewall or router, else the
 *    core) over the cables, because the only path ran through what failed or through something that lost power.
 * A device that keeps running on its second supply or another path is "still up, on its backup". Devices that were
 * never connected to the way out, and supplies that aren't plugged in, are left out: the drawing doesn't say.
 * Single points of failure are the devices (and rack PDUs) whose failure takes anything else down.
 */
import { edgeRole, kindOf } from './cableRole';
import { inletsOf, sourceOf, validCords } from './powerCords';
import { cableChange, deviceChange, hiddenIn, type Scenario } from './scenario';
import { isPassThrough } from './trace';
import type { AppNode, DeviceNode, Project, StencilDef } from './types';

type Stencils = (id: string) => StencilDef | undefined;

/** What fails: a device on the drawing, or a PDU accessory in a rack (it has no device). */
export type FailRef = { nodeId: string } | { rackId: string; itemId: string };

export interface Hit {
  id: string;
  name: string;
  pageId: string;
  why: 'power' | 'network';
  /** "fed only by PDU A", "cut off from FW01". */
  detail: string;
}

export interface Impact {
  name: string;
  /** Devices that stop working. */
  down: Hit[];
  /** Devices that lose a supply or a link but keep running on the other. */
  backup: Hit[];
  /** What "the way out" is on this drawing, for the explanation ("the Internet", "FW01"). */
  outName: string;
}

const NOT_DATA = new Set(['console', 'mgmt']);

interface Model {
  devices: Map<string, DeviceNode>;
  pageOf: Map<string, string>;
  adj: Map<string, Set<string>>;
  roots: string[];
  outName: string;
  /** Power: rack item id → its device (if any); a device's inlets plugged in → the item ids feeding them. */
  itemNode: Map<string, string | undefined>;
  nodeItem: Map<string, string>;
  feeds: Map<string, string[][]>;
  itemNames: Map<string, string>;
  passive: Set<string>;
}

const models = new WeakMap<Project, Map<string, Model>>();

function model(p: Project, stencil: Stencils, scenario?: Scenario): Model {
  let per = models.get(p);
  if (!per) { per = new Map(); models.set(p, per); }
  const key = scenario ?? '';
  const hit = per.get(key);
  if (hit) return hit;
  // Equipment as the scenario shows it: the current network leaves out what is planned, the others what is retired.
  const view: Scenario = scenario === 'current' ? 'current' : 'proposed';
  const byId = new Map<string, AppNode>(p.pages.flatMap((pg) => pg.nodes).map((n) => [n.id, n]));
  const devices = new Map<string, DeviceNode>();
  const pageOf = new Map<string, string>();
  const passive = new Set<string>();
  for (const pg of p.pages) for (const n of pg.nodes) {
    if (n.type !== 'device' || hiddenIn(view, deviceChange(n))) continue;
    devices.set(n.id, n);
    pageOf.set(n.id, pg.id);
    if (isPassThrough(n, stencil(n.data.stencilId))) passive.add(n.id);
  }
  const adj = new Map<string, Set<string>>();
  const link = (a: string, b: string) => {
    if (!adj.has(a)) adj.set(a, new Set());
    adj.get(a)!.add(b);
  };
  for (const pg of p.pages) for (const e of pg.edges) {
    if (!devices.has(e.source) || !devices.has(e.target) || e.source === e.target) continue;
    if (hiddenIn(view, cableChange(e, byId))) continue;
    const role = edgeRole(pg.nodes, e, stencil);
    if (role && NOT_DATA.has(role)) continue;
    if (e.data?.cable === 'Console') continue;
    link(e.source, e.target);
    link(e.target, e.source);
  }
  // The way out: the carrier side, else the edge (firewalls, routers), else the core, else the best-connected device.
  const kinds = new Map([...devices].map(([id, d]) => [id, kindOf(d, stencil(d.data.stencilId))]));
  const connected = [...devices.keys()].filter((id) => adj.has(id));
  const pick = (k: string[]) => connected.filter((id) => k.includes(kinds.get(id)!));
  let roots = pick(['wan']);
  let outName = 'the Internet / carrier';
  if (!roots.length) { roots = pick(['edge']); outName = roots.map((id) => devices.get(id)!.data.name).join(' / '); }
  if (!roots.length) { roots = pick(['core']); outName = roots.map((id) => devices.get(id)!.data.name).join(' / '); }
  if (!roots.length && connected.length) {
    const best = connected.reduce((a, b) => ((adj.get(b)?.size ?? 0) > (adj.get(a)?.size ?? 0) ? b : a));
    roots = [best];
    outName = devices.get(best)!.data.name;
  }
  // Power, rack by rack.
  const itemNode = new Map<string, string | undefined>();
  const nodeItem = new Map<string, string>();
  const feeds = new Map<string, string[][]>();
  const itemNames = new Map<string, string>();
  for (const r of p.racks ?? []) {
    const cords = validCords(r, devices, stencil);
    for (const it of r.items) {
      const d = it.nodeId ? devices.get(it.nodeId) : undefined;
      if (it.nodeId && !d) continue;
      itemNode.set(it.id, it.nodeId);
      if (it.nodeId) nodeItem.set(it.nodeId, it.id);
      const src = sourceOf(it, d, d ? stencil(d.data.stencilId) : undefined);
      itemNames.set(it.id, d?.data.name ?? `${src?.label ?? it.label ?? 'PDU'} in ${r.name}`);
      const inlets = inletsOf(it, d, d ? stencil(d.data.stencilId) : undefined);
      // Each plugged-in supply and what feeds it. A supply that isn't plugged in doesn't power anything.
      const plugged = inlets.map((inl) => cords.filter((c) => c.from === it.id && c.inlet === inl.id).map((c) => c.to)).filter((x) => x.length);
      if (plugged.length) feeds.set(it.id, plugged);
    }
  }
  const m: Model = { devices, pageOf, adj, roots, outName, itemNode, nodeItem, feeds, itemNames, passive };
  per.set(key, m);
  return m;
}

const nameOf = (m: Model, ref: FailRef) => ('nodeId' in ref ? m.devices.get(ref.nodeId)?.data.name ?? 'Device' : m.itemNames.get(ref.itemId) ?? 'PDU');

/** Rack items without power when `deadItems` fail (a PDU fed by a UPS that failed goes too), to a fixed point. */
function powerLoss(m: Model, dead: Set<string>): { off: Set<string>; partial: Map<string, string[]> } {
  const off = new Set(dead);
  const partial = new Map<string, string[]>();
  for (let changed = true; changed;) {
    changed = false;
    for (const [item, supplies] of m.feeds) {
      if (off.has(item)) continue;
      // A supply is lost when everything it is plugged into is off (one cord per supply in practice).
      const lost = supplies.filter((srcs) => srcs.every((s) => off.has(s)));
      if (lost.length === supplies.length) { off.add(item); changed = true; }
      else if (lost.length) partial.set(item, lost.flat());
    }
  }
  return { off, partial };
}

/** Devices that reach the way out, leaving out `gone`, with how many cables away they are. */
function reach(m: Model, gone: Set<string>): Map<string, number> {
  const seen = new Map<string, number>();
  const queue = m.roots.filter((r) => !gone.has(r));
  for (const r of queue) seen.set(r, 0);
  while (queue.length) {
    const at = queue.shift()!;
    for (const n of m.adj.get(at) ?? []) if (!seen.has(n) && !gone.has(n)) { seen.set(n, seen.get(at)! + 1); queue.push(n); }
  }
  return seen;
}

const baseReach = new WeakMap<Model, Map<string, number>>();
/** Not equipment that fails on its own: the Internet, a carrier's cloud, a cloud service, remote users. */
const CLOUDS = new Set(['internet', 'carrier-cloud', 'mpls-cloud', 'cloud-service', 'remote-user']);

/** What fails with `ref`. */
export function failureImpact(p: Project, ref: FailRef, stencil: Stencils, scenario?: Scenario): Impact {
  const m = model(p, stencil, scenario);
  const failedNode = 'nodeId' in ref ? ref.nodeId : m.itemNode.get(ref.itemId);
  const failedItem = 'nodeId' in ref ? m.nodeItem.get(ref.nodeId) : ref.itemId;
  const name = nameOf(m, ref);
  const { off, partial } = powerLoss(m, new Set(failedItem ? [failedItem] : []));
  const down: Hit[] = [];
  const backup: Hit[] = [];
  const hit = (id: string, why: Hit['why'], detail: string): Hit => ({ id, name: m.devices.get(id)!.data.name, pageId: m.pageOf.get(id)!, why, detail });
  const gone = new Set<string>(failedNode ? [failedNode] : []);
  for (const item of off) {
    const nid = m.itemNode.get(item);
    if (!nid || nid === failedNode) continue;
    gone.add(nid);
    if (!m.passive.has(nid)) down.push(hit(nid, 'power', `all its power comes through ${name}`));
  }
  for (const [item, lost] of partial) {
    const nid = m.itemNode.get(item);
    if (nid && !gone.has(nid)) backup.push(hit(nid, 'power', `loses the supply on ${[...new Set(lost)].map((s) => m.itemNames.get(s)).join(', ')}, runs on the other`));
  }
  let before = baseReach.get(m);
  if (!before) { before = reach(m, new Set()); baseReach.set(m, before); }
  const after = reach(m, gone);
  const roots = new Set(m.roots);
  for (const id of before.keys()) {
    if (gone.has(id) || after.has(id) || m.passive.has(id)) continue;
    down.push(hit(id, 'network', roots.has(failedNode ?? '') && m.roots.length === 1 ? `no way out without ${name}` : `cut off from ${m.outName}`));
  }
  // Still up, but it was linked to what went and no nearer the way out (not upstream of it): on its other path now.
  const depth = failedNode ? before.get(failedNode) : undefined;
  for (const id of failedNode ? m.adj.get(failedNode) ?? [] : []) {
    if (depth === undefined || (before.get(id) ?? -1) < depth) continue;
    if (after.has(id) && !m.passive.has(id) && !backup.some((b) => b.id === id)) backup.push(hit(id, 'network', `loses its link to ${name}, still connected another way`));
  }
  const order = (a: Hit, b: Hit) => a.name.localeCompare(b.name);
  const isDown = new Set(down.map((h) => h.id));
  return { name, down: down.sort(order), backup: backup.filter((h) => !isDown.has(h.id)).sort(order), outName: m.outName };
}

export interface SinglePoint {
  ref: FailRef;
  name: string;
  /** Page of the device; for a rack PDU, undefined. */
  pageId?: string;
  impact: Impact;
}

/** Every device and rack PDU whose failure takes something else down, the worst first. */
export function singlePoints(p: Project, stencil: Stencils, scenario?: Scenario): SinglePoint[] {
  const m = model(p, stencil, scenario);
  const refs: FailRef[] = [...m.devices.keys()].filter((id) => !m.passive.has(id) && !CLOUDS.has(m.devices.get(id)!.data.stencilId)).map((nodeId) => ({ nodeId }));
  for (const r of p.racks ?? []) for (const it of r.items) if (it.kind === 'pdu' && [...m.feeds.values()].some((s) => s.some((x) => x.includes(it.id)))) refs.push({ rackId: r.id, itemId: it.id });
  const out: SinglePoint[] = [];
  for (const ref of refs) {
    const impact = failureImpact(p, ref, stencil, scenario);
    if (impact.down.length) out.push({ ref, name: impact.name, pageId: 'nodeId' in ref ? m.pageOf.get(ref.nodeId) : undefined, impact });
  }
  return out.sort((a, b) => b.impact.down.length - a.impact.down.length || a.name.localeCompare(b.name));
}

export const refKey = (r: FailRef) => ('nodeId' in r ? r.nodeId : `${r.rackId}:${r.itemId}`);
