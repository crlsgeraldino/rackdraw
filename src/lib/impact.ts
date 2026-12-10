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
  /** The device isn't in the network the scenario shows (planned, in Current; retired, after the changes). */
  hidden?: 'planned' | 'retired' | 'offline';
}

/** A management link: by hand, or to a port made for it. A port label that merely mentions "mgmt" isn't enough. */
const MGMT_PORT = /mgmt|\boob\b|ipmi|idrac|\bilo\b|\bbmc\b|\bnmc\b|network (management|card)/i;
/** HA / sync ports: a cable on one is the pair's heartbeat, not a path for the users' traffic. */
const HA_PORT = /\bha\d*\b|\bsync\b|heartbeat|\bhb\d*\b/i;
/** Not links that carry the network: a VPN tunnel rides a circuit drawn elsewhere, a line is only a drawing. */
const NOT_NETWORK_CABLE = new Set(['Console', 'USB', 'Bluetooth', 'VPN', 'Line']);

/** The Internet: the way out of every site. */
const OUT = new Set(['internet', 'carrier-cloud']);
/** The carrier's hand-off on the client's side: the way out when the Internet itself isn't drawn. */
const HANDOFF = new Set(['modem', 'metro-ntu', 'csu-dsu', 'satellite']);
/** The edge that can be the way out when nothing of the carrier is drawn (not a load balancer or a VPN box inside). */
const EDGE_OUT = new Set(['firewall', 'router', 'sdwan', 'lte-router', 'wifi-router']);
/** Equipment with an uplink of its own (cellular, satellite): a way out next to the carrier's hand-off. */
const OWN_UPLINK = new Set(['lte-router', 'satellite']);
/** A patch panel or jack port in the model: each port is a path of its own (front to back), not a hub. */
const SEP = '\u0001';
const isPort = (k: string) => k.includes(SEP);
/** Not equipment that fails on its own or goes down: the Internet, carrier clouds, cloud services, remote users. */
const CLOUDS = new Set(['internet', 'carrier-cloud', 'mpls-cloud', 'cloud-service', 'remote-user']);

interface Model {
  devices: Map<string, DeviceNode>;
  pageOf: Map<string, string>;
  adj: Map<string, Set<string>>;
  roots: string[];
  /** Per device: the names of the way out of its part of the network (a site on its own has its own). */
  outOf: Map<string, string[]>;
  outName: string;
  /** Power, by "rackId:itemId": its device (if any); a device's supplies plugged in → the items feeding each. */
  itemNode: Map<string, string | undefined>;
  nodeItem: Map<string, string[]>;
  feeds: Map<string, string[][]>;
  itemNames: Map<string, string>;
  passive: Set<string>;
  clouds: Set<string>;
  /** Every device's name, also those the scenario hides. */
  names: Map<string, string>;
  /** Why a device isn't in the model. */
  left: Map<string, 'planned' | 'retired' | 'offline'>;
  /** The same equipment drawn on other pages. */
  copies: Map<string, string[]>;
  /** A patch panel's or jack's ports in the model. */
  ports: Map<string, Set<string>>;
}

const models = new WeakMap<Project, Map<string, Model>>();
const ik = (rackId: string, itemId: string) => `${rackId}:${itemId}`;

function model(p: Project, stencil: Stencils, scenario?: Scenario): Model {
  let per = models.get(p);
  if (!per) { per = new Map(); models.set(p, per); }
  const key = scenario ?? '';
  const hit = per.get(key);
  if (hit) return hit;
  // Equipment as the scenario shows it: today's network leaves out what is only planned (no backup yet), after the
  // changes what is retired. As drawn (and Changes) is today's network too: equipment marked retired still runs until
  // the job is done (hiding it would hide the single points a 1:1 swap leaves upstream).
  const off = (c: 'new' | 'remove' | undefined) => hiddenIn(scenario === 'proposed' ? 'proposed' : 'current', c);
  const byId = new Map<string, AppNode>(p.pages.flatMap((pg) => pg.nodes).map((n) => [n.id, n]));
  const devices = new Map<string, DeviceNode>();
  const pageOf = new Map<string, string>();
  const passive = new Set<string>();
  const clouds = new Set<string>();
  const names = new Map<string, string>();
  const left = new Map<string, 'planned' | 'retired' | 'offline'>();
  const allDevices = new Map<string, DeviceNode>();
  for (const pg of p.pages) for (const n of pg.nodes) {
    if (n.type !== 'device') continue;
    allDevices.set(n.id, n);
    const st = stencil(n.data.stencilId);
    names.set(n.id, n.data.name?.trim() || st?.name || 'Device');
    // Already off: it carries nothing and backs nothing up.
    if (off(deviceChange(n))) { left.set(n.id, deviceChange(n) === 'new' ? 'planned' : 'retired'); continue; }
    if (n.data.status === 'offline') { left.set(n.id, 'offline'); continue; }
    devices.set(n.id, n);
    pageOf.set(n.id, pg.id);
    if (isPassThrough(n, st)) passive.add(n.id);
    if (CLOUDS.has(n.data.stencilId)) clouds.add(n.id);
  }
  const adj = new Map<string, Set<string>>();
  const link = (a: string, b: string) => {
    if (!adj.has(a)) adj.set(a, new Set());
    adj.get(a)!.add(b);
  };
  // A patch panel or jack takes part port by port: its front and back on one port are one path.
  const ports = new Map<string, Set<string>>();
  const at = (id: string, handle?: string | null) => {
    if (!passive.has(id)) return id;
    const k = `${id}${SEP}${handle ?? ''}`;
    if (!ports.has(id)) ports.set(id, new Set());
    ports.get(id)!.add(k);
    return k;
  };
  // Cables to an off-page connector: the equipment on each side, to join with its partner on the other page.
  const offpage = new Map<string, { page: string; to?: string; pair?: string; text: string; devs: Set<string> }>();
  for (const pg of p.pages) for (const n of pg.nodes) {
    const d = n.data as { kind?: string; link?: string; text?: string; pair?: string };
    if (n.type === 'shape' && d.kind === 'offpage') offpage.set(n.id, { page: pg.id, to: d.link?.startsWith('page:') ? d.link.slice(5) : undefined, pair: d.pair, text: (d.text ?? '').trim().toLowerCase(), devs: new Set() });
  }
  for (const pg of p.pages) for (const e of pg.edges) {
    if (e.source === e.target || off(cableChange(e, byId)) || NOT_NETWORK_CABLE.has(e.data?.cable ?? '')) continue;
    const op = offpage.get(e.source) ?? offpage.get(e.target);
    if (op) {
      const [other, h] = offpage.has(e.source) ? [e.target, e.targetHandle] : [e.source, e.sourceHandle];
      if (devices.has(other)) op.devs.add(at(other, h));
      continue;
    }
    if (!devices.has(e.source) || !devices.has(e.target)) continue;
    const role = edgeRole(pg.nodes, e, stencil);
    if (role === 'console') continue;
    // HA sync and management links don't carry the users' traffic: when set by hand, or on a port made for it (two
    // firewalls cabled LAN to LAN are in series, not a pair). A port label that merely mentions "mgmt" isn't enough.
    // The ports by their id and their built-in name ("NMC" / "Network card" on a UPS); not a label typed on a port.
    const portText = (id: string, h?: string | null) => (h ? `${h} ${stencil(devices.get(id)!.data.stencilId)?.ports.find((q) => q.id === h)?.label ?? ''}` : '');
    const handles = `${portText(e.source, e.sourceHandle)} ${portText(e.target, e.targetHandle)}`;
    if (e.data?.role === 'ha' || (role === 'ha' && HA_PORT.test(handles))) continue;
    if (e.data?.role === 'mgmt' || MGMT_PORT.test(handles) || /^\s*(mgmt|management|oob)\b/i.test(e.data?.label ?? '')) continue;
    const a = at(e.source, e.sourceHandle), b = at(e.target, e.targetHandle);
    link(a, b);
    link(b, a);
  }
  // An off-page connector and its partner on the other page (paired when made; older ones: the one pointing back, by
  // its text when there are several).
  const linkedPages = new Set<string>();
  for (const [id, a] of offpage) {
    let pair = a.pair ? offpage.get(a.pair) : undefined;
    if (!pair && a.to) {
      const back = [...offpage].filter(([oid, b]) => oid !== id && b.page === a.to && b.to === a.page);
      pair = back.length === 1 ? back[0][1] : back.find(([, b]) => b.text === a.text)?.[1];
    }
    if (!pair) continue;
    linkedPages.add([a.page, pair.page].sort().join(SEP));
    for (const x of a.devs) for (const y of pair.devs) { link(x, y); link(y, x); }
  }
  // The same equipment drawn on two pages (a detail page repeats the core switch): one device, when the pages are
  // joined by an off-page connector, the shape is the same and no serial or IP says otherwise. Two sites that both
  // have a "FW01" are two firewalls.
  const sameName = new Map<string, string[]>();
  const copies = new Map<string, string[]>();
  for (const [id, d] of devices) {
    const k = `${(d.data.name ?? '').trim().toLowerCase()}${SEP}${d.data.stencilId}`;
    if (d.data.name?.trim() && !passive.has(id)) sameName.set(k, [...(sameName.get(k) ?? []), id]);
  }
  const differs = (x?: string, y?: string) => !!x?.trim() && !!y?.trim() && x.trim().toLowerCase() !== y.trim().toLowerCase();
  for (const ids of sameName.values()) {
    if (ids.length < 2 || new Set(ids.map((id) => pageOf.get(id))).size !== ids.length) continue; // two of a name on one page: two devices
    for (const a of ids) {
      const da = devices.get(a)!.data;
      const same = ids.filter((b) => b !== a && linkedPages.has([pageOf.get(a)!, pageOf.get(b)!].sort().join(SEP))
        && !differs(da.serial, devices.get(b)!.data.serial) && !differs(da.ip, devices.get(b)!.data.ip));
      if (!same.length) continue;
      copies.set(a, same);
      for (const b of same) link(a, b);
    }
  }
  // The way out, part by part (a branch drawn on its own page with no link to HQ has its own): the Internet, else the
  // carrier's hand-off, else the firewall or router, else the core, else the best-connected device.
  const kinds = new Map([...devices].map(([id, d]) => [id, kindOf(d, stencil(d.data.stencilId))]));
  const idOf = (id: string) => devices.get(id)!.data.stencilId;
  // Firewalls of every make (a SonicWall or FortiGate stencil) and custom edge devices.
  const isEdgeOut = (id: string) => EDGE_OUT.has(idOf(id)) || stencil(idOf(id))?.category === 'Firewalls' || (!!stencil(idOf(id))?.custom && kinds.get(id) === 'edge');
  const roots: string[] = [];
  const outOf = new Map<string, string[]>();
  const done = new Set<string>();
  for (const start of adj.keys()) {
    if (done.has(start)) continue;
    const part: string[] = [];
    const queue = [start];
    done.add(start);
    while (queue.length) {
      const at = queue.shift()!;
      part.push(at);
      for (const n of adj.get(at) ?? []) if (!done.has(n)) { done.add(n); queue.push(n); }
    }
    const gear = part.filter((id) => !isPort(id) && !passive.has(id));
    const tiers = [
      gear.filter((id) => OUT.has(idOf(id))),
      // The carrier's hand-off, and equipment with an uplink of its own beside it (an LTE backup).
      gear.filter((id) => HANDOFF.has(idOf(id)) || OWN_UPLINK.has(idOf(id))),
      gear.filter(isEdgeOut),
      gear.filter((id) => kinds.get(id) === 'core'),
    ];
    let out = tiers.find((t) => t.length) ?? [];
    // Nothing says where the way out is: the best-connected device, in a network of a few devices at least (a server
    // and a PC on a bench have no "way out" to lose).
    if (!out.length) {
      const can = gear.filter((id) => !clouds.has(id));
      if (can.length >= 3) out = [can.reduce((a, b) => ((adj.get(b)?.size ?? 0) > (adj.get(a)?.size ?? 0) ? b : a))];
    }
    // A cellular or satellite link is a way out of its own, whatever else is drawn.
    roots.push(...new Set([...out, ...gear.filter((id) => OWN_UPLINK.has(idOf(id)))]));
    const label = out.some((id) => OUT.has(idOf(id))) ? ['the Internet'] : out.map((id) => names.get(id)!);
    for (const id of part) outOf.set(id, label);
  }
  const outName = [...new Set([...outOf.values()].flat())].join(' / ') || 'the way out';
  // Power, rack by rack. An item is keyed by its rack too (item ids are only unique within a rack).
  const itemNode = new Map<string, string | undefined>();
  const nodeItem = new Map<string, string[]>();
  let feeds = new Map<string, string[][]>();
  const itemNames = new Map<string, string>();
  // Items whose device isn't in the network shown (a retired UPS): no power comes from them.
  const dark = new Set<string>();
  const usedNames = new Map<string, number>();
  for (const r of p.racks ?? []) {
    const cords = validCords(r, allDevices, stencil);
    for (const it of r.items) {
      const k = ik(r.id, it.id);
      const d = it.nodeId ? devices.get(it.nodeId) : undefined;
      if (it.nodeId && !d) { if (allDevices.has(it.nodeId)) dark.add(k); continue; }
      itemNode.set(k, it.nodeId);
      if (it.nodeId) nodeItem.set(it.nodeId, [...(nodeItem.get(it.nodeId) ?? []), k]);
      const src = sourceOf(it, d, d ? stencil(d.data.stencilId) : undefined);
      // A PDU's name says which rack; two of a name (two "Rack 1"s at two sites) get a number.
      let nm = d ? names.get(d.id)! : `${src?.label ?? it.label ?? 'PDU'} in ${r.name}`;
      if (!d) {
        const n = (usedNames.get(nm) ?? 0) + 1;
        usedNames.set(nm, n);
        if (n > 1) nm = `${src?.label ?? it.label ?? 'PDU'} (${n}) in ${r.name}`;
      }
      itemNames.set(k, nm);
      const inlets = inletsOf(it, d, d ? stencil(d.data.stencilId) : undefined);
      // Each plugged-in supply and what feeds it. A supply that isn't plugged in doesn't power anything.
      const plugged = inlets.map((inl) => cords.filter((c) => c.from === it.id && c.inlet === inl.id).map((c) => ik(r.id, c.to))).filter((x) => x.length);
      if (plugged.length) feeds.set(k, plugged);
    }
  }
  // What has power at all: anything not plugged into another item is on the wall (or the drawing doesn't say). PDUs
  // plugged only into each other have none, so nothing behind them is "fed by" them.
  const live = new Set([...itemNode.keys()].filter((k) => !feeds.has(k) && !dark.has(k)));
  for (let changed = true; changed;) {
    changed = false;
    for (const [k, sup] of feeds) if (!live.has(k) && sup.some((srcs) => srcs.some((x) => live.has(x)))) { live.add(k); changed = true; }
  }
  feeds = new Map([...feeds].filter(([k]) => live.has(k)).map(([k, sup]) => [k, sup.map((srcs) => srcs.filter((x) => live.has(x))).filter((x) => x.length)] as [string, string[][]]).filter(([, sup]) => sup.length));
  const m: Model = { devices, pageOf, adj, roots, outOf, outName, itemNode, nodeItem, feeds, itemNames, passive, clouds, names, left, copies, ports };
  per.set(key, m);
  return m;
}

const nameOf = (m: Model, ref: FailRef) => ('nodeId' in ref ? m.names.get(ref.nodeId) ?? 'Device' : m.itemNames.get(ik(ref.rackId, ref.itemId)) ?? 'PDU');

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
  for (let i = 0; i < queue.length; i++) {
    const at = queue[i];
    for (const n of m.adj.get(at) ?? []) if (!seen.has(n) && !gone.has(n)) { seen.set(n, seen.get(at)! + 1); queue.push(n); }
  }
  return seen;
}

const baseReach = new WeakMap<Model, Map<string, number>>();

/** Equipment linked to `id`, looking through patch panels and jacks (a server patched to two switches). */
function neighbours(m: Model, id: string): Set<string> {
  const out = new Set<string>();
  const seen = new Set([id]);
  const queue = [...(m.adj.get(id) ?? [])];
  for (let i = 0; i < queue.length; i++) {
    const n = queue[i];
    if (seen.has(n)) continue;
    seen.add(n);
    if (isPort(n)) queue.push(...(m.adj.get(n) ?? []));
    else out.add(n);
  }
  return out;
}

/** What fails with `ref`. */
export function failureImpact(p: Project, ref: FailRef, stencil: Stencils, scenario?: Scenario): Impact {
  const m = model(p, stencil, scenario);
  const failedNode = 'nodeId' in ref ? ref.nodeId : m.itemNode.get(ik(ref.rackId, ref.itemId));
  const failedItems = 'nodeId' in ref ? m.nodeItem.get(ref.nodeId) ?? [] : [ik(ref.rackId, ref.itemId)];
  const name = nameOf(m, ref);
  if ('nodeId' in ref && m.left.has(ref.nodeId)) return { name, down: [], backup: [], outName: m.outName, hidden: m.left.get(ref.nodeId) };
  const { off, partial } = powerLoss(m, new Set(failedItems));
  const down: Hit[] = [];
  const backup: Hit[] = [];
  const hit = (id: string, why: Hit['why'], detail: string): Hit => ({ id, name: m.names.get(id)!, pageId: m.pageOf.get(id)!, why, detail });
  // What stops: a device with its drawings on other pages (one piece of equipment), a panel with all its ports.
  const gone = new Set<string>();
  const stop = (id: string) => {
    gone.add(id);
    for (const c of m.copies.get(id) ?? []) gone.add(c);
    for (const k of m.ports.get(id) ?? []) gone.add(k);
  };
  if (failedNode) stop(failedNode);
  for (const item of off) {
    const nid = m.itemNode.get(item);
    if (!nid || gone.has(nid)) continue;
    // Mounted in two racks: down when every place it is plugged in has lost power (a place with no cords drawn
    // doesn't say).
    const places = (m.nodeItem.get(nid) ?? []).filter((k) => m.feeds.has(k) || off.has(k));
    if (!places.every((k) => off.has(k))) continue;
    stop(nid);
    if (!m.passive.has(nid) && !m.clouds.has(nid)) down.push(hit(nid, 'power', `all its power comes through ${name}`));
  }
  const onBackup = new Set<string>();
  for (const [item, lost] of partial) {
    const nid = m.itemNode.get(item);
    if (!nid || gone.has(nid) || onBackup.has(nid)) continue;
    onBackup.add(nid);
    backup.push(hit(nid, 'power', `loses the supply on ${[...new Set(lost)].map((s) => m.itemNames.get(s)).join(', ')}, runs on the other`));
  }
  let before = baseReach.get(m);
  if (!before) { before = reach(m, new Set()); baseReach.set(m, before); }
  const after = reach(m, gone);
  const roots = new Set(m.roots);
  const listed = new Set<string>();
  const once = (id: string) => {
    // A device drawn on two pages is listed once.
    if (listed.has(id)) return false;
    listed.add(id);
    for (const c of m.copies.get(id) ?? []) listed.add(c);
    return true;
  };
  for (const h of down) once(h.id);
  for (const id of before.keys()) {
    if (isPort(id) || gone.has(id) || after.has(id) || m.passive.has(id) || m.clouds.has(id) || !once(id)) continue;
    const out = (m.outOf.get(id) ?? []).filter((x) => x !== name);
    down.push(hit(id, 'network', !out.length || (roots.has(failedNode ?? '') && (m.outOf.get(id) ?? []).length === 1) ? `no way out without ${name}` : `cut off from ${out.join(' / ')}`));
  }
  // Still up, but it was linked to what went (by a cable, or through a patch panel port) and no nearer the way out
  // (not upstream of it): on its other path now. For everything that went, also what lost its power.
  for (const g of gone) {
    const depth = before.get(g);
    if (depth === undefined || isPort(g)) continue;
    const gName = m.names.get(g)!;
    for (const id of neighbours(m, g)) {
      if (gone.has(id) || roots.has(id) || m.clouds.has(id) || (before.get(id) ?? -1) < depth || !after.has(id) || listed.has(id) || onBackup.has(id)) continue;
      onBackup.add(id);
      for (const c of m.copies.get(id) ?? []) onBackup.add(c);
      backup.push(hit(id, 'network', `loses its link to ${gName}, still connected another way`));
    }
  }
  const order = (a: Hit, b: Hit) => a.name.localeCompare(b.name);
  // As drawn (and Changes): retired equipment still carries today's network, but it is on its way out, so it isn't
  // listed among what goes down (Current lists it).
  const shown = (h: Hit) => scenario === 'current' || scenario === 'proposed' || deviceChange(m.devices.get(h.id)) !== 'remove';
  return { name, down: down.filter(shown).sort(order), backup: backup.filter((h) => !listed.has(h.id) && shown(h)).sort(order), outName: m.outName };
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
  const seen = new Set<string>();
  // Power sources (UPSes, PDUs with a device) and the way out can take things down with one link; any other device
  // needs two links to stand between something and the way out (a PC on one cable takes nothing down).
  const sources = new Set([...m.feeds.values()].flat(2).map((k) => m.itemNode.get(k)).filter((x): x is string => !!x));
  const roots = new Set(m.roots);
  const refs: FailRef[] = [...m.devices.keys()].filter((id) => {
    if (m.passive.has(id) || m.clouds.has(id) || seen.has(id)) return false;
    if ((m.adj.get(id)?.size ?? 0) < 2 && !roots.has(id) && !sources.has(id) && !m.copies.has(id)) return false;
    for (const c of m.copies.get(id) ?? []) seen.add(c); // listed once, not once per page
    return true;
  }).map((nodeId) => ({ nodeId }));
  const fed = new Set([...m.feeds.values()].flat(2));
  for (const r of p.racks ?? []) for (const it of r.items) if (it.kind === 'pdu' && !it.nodeId && fed.has(ik(r.id, it.id))) refs.push({ rackId: r.id, itemId: it.id });
  const out: SinglePoint[] = [];
  for (const ref of refs) {
    const impact = failureImpact(p, ref, stencil, scenario);
    if (impact.down.length) out.push({ ref, name: impact.name, pageId: 'nodeId' in ref ? m.pageOf.get(ref.nodeId) : undefined, impact });
  }
  return out.sort((a, b) => b.impact.down.length - a.impact.down.length || a.name.localeCompare(b.name));
}

export const refKey = (r: FailRef) => ('nodeId' in r ? r.nodeId : `${r.rackId}:${r.itemId}`);
