/**
 * Insert → Cable Schedule: a cable list from Excel or CSV (the one a cabling contractor hands over, or a switch
 * port export) becomes cables on the drawing. Each row names both ends ("Core switch" port "Gi1/0/14" →
 * "Patch panel A" port "14"); devices are found by name and ports by their label, so the schedule doesn't need
 * RackDraw's ids. Devices the drawing doesn't have yet can be added. Pure planning: the store applies the plan.
 */
import { kindOf } from './cableRole';
import type { Table } from './dataImport';
import { allDevices } from './project';
import { isPassThrough } from './trace';
import { CABLE_STYLES, type CableData, type CableType, type DeviceNode, type Project, type StencilDef } from './types';

type Stencils = (id: string) => StencilDef | undefined;

export type CableField = 'fromDevice' | 'fromPort' | 'toDevice' | 'toPort' | 'cable' | 'label' | 'length' | 'vlan' | 'toIp' | 'toMac' | 'toModel' | 'toKind' | 'fromKind';

export const CABLE_FIELDS: { key: CableField; label: string; aliases: string[]; required?: boolean }[] = [
  { key: 'fromDevice', label: 'From device', aliases: ['from device', 'from', 'source', 'source device', 'device a', 'a end', 'a end device', 'side a', 'local device', 'switch', 'device', 'origin', 'origin device'], required: true },
  { key: 'fromPort', label: 'From port', aliases: ['from port', 'source port', 'port a', 'a port', 'a end port', 'local port', 'origin port', 'switch port', 'port', 'interface', 'from interface', 'local interface'] },
  { key: 'toDevice', label: 'To device', aliases: ['to device', 'to', 'destination', 'destination device', 'dest', 'dest device', 'target', 'device b', 'b end', 'b end device', 'side b', 'connected to', 'remote device', 'neighbor', 'neighbour', 'neighbor device', 'far end', 'device'], required: true },
  // A second "Port" column (after "Device", "Port", "Connected To") is the far end's.
  { key: 'toPort', label: 'To port', aliases: ['to port', 'destination port', 'dest port', 'target port', 'port b', 'b port', 'b end port', 'remote port', 'remote interface', 'neighbor port', 'neighbour port', 'far end port', 'to interface', 'jack', 'outlet', 'port'] },
  { key: 'cable', label: 'Cable type', aliases: ['cable', 'cable type', 'type', 'media', 'medium'] },
  { key: 'label', label: 'Cable label', aliases: ['label', 'cable label', 'cable id', 'cable number', 'cable #', 'tag', 'id'] },
  { key: 'length', label: 'Length', aliases: ['length', 'cable length', 'run length', 'distance'] },
  { key: 'vlan', label: 'VLAN', aliases: ['vlan', 'vlans', 'vlan id'] },
  // Details of a device the import adds (never changed on a device already drawn).
  // Only headers that say they are about the far end: in a contractor's schedule a plain "IP" or "Model" column is
  // usually the From device's.
  { key: 'toIp', label: 'New device IP', aliases: ['to ip', 'to device ip', 'remote ip', 'neighbor ip', 'neighbour ip'] },
  { key: 'toMac', label: 'New device MAC', aliases: ['to mac', 'to device mac', 'remote mac'] },
  { key: 'toModel', label: 'New device model', aliases: ['to model', 'to device model', 'remote model', 'remote platform'] },
  { key: 'toKind', label: 'New device kind', aliases: ['to kind', 'to device kind', 'remote kind', 'remote capabilities'] },
  { key: 'fromKind', label: 'New From device kind', aliases: ['from kind', 'from device kind'] },
];

export type CableMapping = Record<CableField, number>;

/** Interface names of fiber / uplink ports: 10G and faster, SFP, or a Cisco uplink module (Gi1/1/1, not Gi1/0/1). */
export const FIBER_NAME = /^(te|tengig|xe|xg|fo|forty|hu|hundred|twe|twentyfive|sfp|qsfp)|sfp|\b(10|25|40|100)g|^[a-z]+ ?\d+\/[1-9]\d*\/\d+$/;

const norm = (s: string) => s.trim().toLowerCase().replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ');

/** Columns matched to fields by their headers (each column used once; "From port" before "Port"). */
export function autoMapCables(headers: string[]): CableMapping {
  const h = headers.map(norm);
  const used = new Set<number>();
  const out = {} as CableMapping;
  for (const f of CABLE_FIELDS) {
    let at = -1;
    for (const a of f.aliases) {
      at = h.findIndex((x, i) => !used.has(i) && x === a);
      if (at >= 0) break;
    }
    if (at >= 0) used.add(at);
    out[f.key] = at;
  }
  return out;
}

/** "cat 6a", "OM4", "single-mode", "LC/LC SM", "twinax", "AOC" → the cable type; undefined when it isn't one. */
export function cableTypeOf(text: string): CableType | undefined {
  const t = norm(text).replace(/[\s/]/g, '');
  if (!t) return undefined;
  const exact = (Object.keys(CABLE_STYLES) as CableType[]).find((k) => k.toLowerCase().replace(/\s/g, '') === t);
  if (exact) return exact;
  if (/cat?6a/.test(t)) return 'Cat6a';
  if (/cat?6/.test(t)) return 'Cat6';
  if (/cat?5/.test(t)) return 'Cat5e';
  if (/os[12]|singlemode|^sm|smf|(lc|sc|st)(upc|apc)?sm$|sm$/.test(t)) return 'Fiber SM';
  if (/om[1-5]|multimode|^mm|mmf|(lc|sc|st)(upc|apc)?mm$|mm$/.test(t)) return 'Fiber MM';
  if (/fib(er|re)|^(lc|sc)(upc|apc)?$|(lc|sc|st)-?(lc|sc|st)|^aoc|activeoptical/.test(t)) return 'Fiber';
  if (/dac|twinax|directattach/.test(t)) return 'DAC';
  if (/coax|rg6|rg59/.test(t)) return 'Coax';
  if (/console|rollover/.test(t)) return 'Console';
  return undefined;
}

/** A built-in stencil for a device the drawing doesn't have yet, from words in its name. */
export function guessStencil(name: string, fallback: string): string {
  const n = norm(name);
  const rules: [RegExp, string][] = [
    [/fib(er|re) ?(patch ?)?(panel|tray|enclosure|pp\b)/, 'patch-panel-fiber-24'], [/patch ?panel|\bpp\b|\bppl?\d/, 'patch-panel-24'],
    [/firewall|\bfw\b|\bfw\d|fortigate|sonicwall|palo alto|\bpa \d|\basa\b|\basa ?\d|meraki mx|\bmx\d{2,3}\b/, 'firewall'],
    // What a name says it is beats a model number in it ("Room EX1234 PC", "Cambridge printer", "Gateway PC").
    [/printer|\bmfp\b|copier/, 'printer'], [/camera|\bcam\b|\bcam\d/, 'camera'], [/phone|\bvoip\b/, 'phone'], [/laptop/, 'laptop'],
    [/\bpc\b|desktop|workstation/, 'workstation'], [/router|\brtr\b|gateway/, 'router'], [/\bjack\b|wall ?plate/, 'wall-jack'], [/\bwap\b|\bap\b|access point/, 'access-point'],
    [/\bcore\b/, 'switch-core-24sfp'],
    [/switch|\bsw\b|\bsw\d|\bidf\b|\bmdf\b|\bws c\d|catalyst|\bc9[2-5]00|\b9[23]00\b|\bstack\b|\busw\b|aruba \d{4}|procurve|\bex\d{4}|meraki ms|\bms\d{3}\b|\bcbs\d{3}/, 'switch-24-poe'],
    [/\bwap\b|\bap\b|\bap\d|access point|unifi ap/, 'access-point'], [/server|\bsrv\b|esx|hyper ?v|\bdc\d*\b/, 'server'],
    [/\bnas\b|synology|qnap/, 'nas'], [/\bups\b/, 'ups'], [/\bnvr\b/, 'nvr'], [/modem|\bont\b/, 'modem'],
    [/\bws\d?\b/, 'workstation'], [/jack|wall ?plate|drop|outlet/, 'wall-jack'],
  ];
  return rules.find(([re]) => re.test(n))?.[1] ?? fallback;
}

/** Switches by size: a new switch is sized for the highest port a schedule or a switch's output names. */
const SWITCH_SIZES = { poe: ['switch-16-poe', 'switch-24-poe', 'switch-48-poe'], plain: ['switch-8', 'switch-24', 'switch-48'] };
/** The switch a new device should be: the one guessed if its ports reach `need`, else the smallest that does (PoE
 *  kept, and preferred when the guess has none and only a PoE one is big enough). Not a switch: as guessed. */
export function sizeSwitch(stencilId: string, need: number, stencil: Stencils): string {
  const st = stencil(stencilId);
  if (!st || !/^switch-(\d|\d\d)/.test(stencilId) || !need) return stencilId;
  const room = (s?: StencilDef) => (s ? s.ports.filter((q) => q.kind === 'rj45' || q.kind === 'sfp').length : 0);
  if (room(st) >= need) return stencilId;
  const poe = /poe/.test(stencilId);
  const order = poe ? [...SWITCH_SIZES.poe, ...SWITCH_SIZES.plain] : [...SWITCH_SIZES.plain, ...SWITCH_SIZES.poe];
  return order.find((id) => room(stencil(id)) >= need) ?? stencilId;
}

/** What a port name says: its number (1-based), stack member, fiber or copper, and the word before the number. */
export interface PortRef { want: string; num?: number; member?: number; fiber: boolean; prefix?: string; mgmt: boolean }
/** "07" is port 7: leading zeros of each number go. */
const unpad = (s: string) => s.replace(/(^|\D)0+(?=\d)/g, '$1');
export function portRef(text: string): PortRef {
  const raw = text.trim().toLowerCase();
  const mgmt = /^(mgmt|management|oob|ipmi|idrac|ilo|bmc|me0|fxp0|em0)\b|^mgmt\d/.test(raw);
  // Junos counts from 0 and its first number is the member: "ge-1/0/0.0" is port 1 of the second switch.
  const junos = /^(ge|xe|et|mge|fe)-(\d+)\/(\d+)\/(\d+)(?:\.\d+)?$/.exec(raw);
  if (junos) return { want: unpad(norm(raw.replace(/\.\d+$/, ''))), num: +junos[4] + 1, member: +junos[2] + 1, fiber: junos[1] !== 'ge' && junos[1] !== 'fe' && junos[1] !== 'mge', prefix: junos[1], mgmt };
  // ESXi counts NICs from 0.
  const vmnic = /^vmnic(\d+)$/.exec(raw);
  if (vmnic) return { want: raw, num: +vmnic[1] + 1, fiber: false, prefix: 'nic', mgmt };
  const want = unpad(norm(text));
  // Extreme EXOS stacks: "1:49" is port 49 of slot 1.
  const exos = /^(\d+):(\d+)$/.exec(raw);
  if (exos) return { want, num: +exos[2], member: +exos[1], fiber: false, mgmt };
  // Dell OS10 "ethernet1/1/5" (and "1/1/5:1" breakouts): member 1, port 5, copper unless it says otherwise.
  const os10 = /^ethernet ?(\d+)\/(\d+)\/(\d+)(?::\d+)?$/.exec(raw);
  if (os10) return { want, num: +os10[3], member: +os10[1], fiber: false, prefix: 'ethernet', mgmt };
  const num = /(\d+)\s*$/.exec(want)?.[1];
  const member = /(\d+)\/\d+\/\d+\s*$/.exec(want)?.[1];
  const prefix = /([a-z]+)[\s#]*(?:\d+\/)*\d+\s*$/.exec(want)?.[1];
  return { want, num: num ? +num : undefined, member: member ? +member : undefined, fiber: FIBER_NAME.test(want), prefix, mgmt };
}
/** Words before a port number that don't say which port ("Port 5", "Gi1/0/5", "eth5" are all port 5). */
const GENERIC_PREFIX = /^(port|ports|p|prt|interface|int|if|gi|g|ge|gigabitethernet|gigabit|fa|f|fastethernet|te|ten|tengigabitethernet|tengig|xe|xg|ethernet|eth|et|e|sfp|twe|hu|fo|nic|lan port|no)$/;

export interface PlannedCable {
  row: number;
  pageId: string;
  source: string;
  sourceHandle?: string;
  target: string;
  targetHandle?: string;
  data: CableData;
  /** "Core switch Gi1/0/14 → Patch panel A 14", for the preview. */
  text: string;
}

export interface PlannedDevice {
  /** A temporary id the planned cables use; the store keeps it. */
  id: string;
  name: string;
  stencilId: string;
  pageId: string;
  /** What the source knew about it (a switch's neighbour table: its IP, MAC, platform). */
  ip?: string;
  mac?: string;
  model?: string;
}

export interface CableImportPlan {
  cables: PlannedCable[];
  devices: PlannedDevice[];
  skipped: { row: number; reason: string }[];
}

interface End {
  id: string;
  name: string;
  pageId: string;
  stencil?: StencilDef;
  device?: DeviceNode;
  /** A device this row would add: kept only if the row becomes a cable. */
  pending?: PlannedDevice;
}

/**
 * The cables a schedule adds. Rows are skipped (with the reason) when an end is missing, a name matches more than
 * one device, a port can't be found or is already cabled, the cable is already drawn, or the ends are on
 * different pages.
 */
export function planCableImport(p: Project, t: Table, m: CableMapping, stencil: Stencils, o: { createMissing: boolean; newStencilId: string; activePageId: string; newId: () => string }): CableImportPlan {
  const cell = (r: string[], f: CableField) => (m[f] >= 0 ? (r[m[f]] ?? '').trim() : '');
  const pageOf = new Map<string, string>();
  for (const pg of p.pages) for (const n of pg.nodes) pageOf.set(n.id, pg.id);
  const rackOf = new Map<string, string>();
  for (const rk of p.racks ?? []) for (const it of rk.items) if (it.nodeId) rackOf.set(it.nodeId, rk.id);
  const byName = new Map<string, DeviceNode[]>();
  for (const d of allDevices(p)) {
    const k = norm(d.data.name ?? '');
    const list = k ? byName.get(k) : undefined;
    if (list) list.push(d); else if (k) byName.set(k, [d]);
  }
  // Cables on each port: those drawn, then those this import adds.
  const onPort = new Map<string, number>();
  const portKey = (id: string, h?: string) => `${id}|${h ?? ''}`;
  const pairKey = (a: string, ah: string | undefined, b: string, bh: string | undefined) => [portKey(a, ah), portKey(b, bh)].sort().join('~');
  const pairs = new Set<string>();
  // Device pairs already joined by a cable, and the port names the import gave (a repeat import reads the same rows).
  const joined = new Set<string>();
  // And those this import joins (a row repeated with no ports is the same cable).
  const joinedNow = new Set<string>();
  const devKey = (a: string, b: string) => [a, b].sort().join('~');
  for (const pg of p.pages) for (const e of pg.edges) {
    joined.add(devKey(e.source, e.target));
    onPort.set(portKey(e.source, e.sourceHandle ?? undefined), (onPort.get(portKey(e.source, e.sourceHandle ?? undefined)) ?? 0) + 1);
    onPort.set(portKey(e.target, e.targetHandle ?? undefined), (onPort.get(portKey(e.target, e.targetHandle ?? undefined)) ?? 0) + 1);
    pairs.add(pairKey(e.source, e.sourceHandle ?? undefined, e.target, e.targetHandle ?? undefined));
  }
  const created = new Map<string, PlannedDevice>();
  // Patch panels and wall jacks take a cable in and one out per port, those the import adds too.
  const asNode = (end: End) => end.device ?? ({ id: end.id, type: 'device', position: { x: 0, y: 0 }, data: { stencilId: end.stencil?.id ?? '', name: end.name } } as DeviceNode);
  const through = (end: End) => isPassThrough(asNode(end), end.stencil);
  const limit = (end: End) => (through(end) ? 2 : 1);
  // Which side of a patch panel port a cable is on: the switch side (network gear) or the outlet side (a jack, a PC).
  // One cable each: two cables from switches into one panel port is a mistake in the schedule.
  const NET = new Set(['edge', 'switch', 'core', 'server', 'storage', 'wan']);
  const sideOf = (far: End) => (through(far) ? 'pass' : NET.has(kindOf(asNode(far), far.stencil)) ? 'net' : 'field');
  const sideAt = new Map<string, string[]>();
  {
    const nodes = new Map(allDevices(p).map((d) => [d.id, d]));
    const endOf = (id: string): End | undefined => { const d = nodes.get(id); return d ? { id, name: d.data.name, pageId: pageOf.get(id) ?? '', stencil: stencil(d.data.stencilId), device: d } : undefined; };
    for (const pg of p.pages) for (const e of pg.edges) {
      const a = endOf(e.source), b = endOf(e.target);
      if (!a || !b) continue;
      for (const [x, h, far] of [[a, e.sourceHandle, b], [b, e.targetHandle, a]] as const) {
        if (h && through(x)) sideAt.set(portKey(x.id, h), [...(sideAt.get(portKey(x.id, h)) ?? []), sideOf(far)]);
      }
    }
  }
  const plan: CableImportPlan = { cables: [], devices: [], skipped: [] };

  // Before the rows: for each device the import would add, the highest port the schedule gives it (so a switch with
  // port 48 is a 48-port one) and the page of any drawn device it's cabled to (not only the first row's).
  const need = new Map<string, number>();
  const homeNew = new Map<string, string>();
  const drawnPage = (name: string) => { const h = byName.get(norm(name)) ?? []; return h.length ? pageOf.get(h[0].id) : undefined; };
  for (const r of t.rows) {
    for (const [dn, pt, other] of [[cell(r, 'fromDevice'), cell(r, 'fromPort'), cell(r, 'toDevice')], [cell(r, 'toDevice'), cell(r, 'toPort'), cell(r, 'fromDevice')]] as const) {
      const k = norm(dn);
      if (!k || byName.has(k)) continue;
      const ref = pt ? portRef(pt) : undefined;
      if (ref?.num && !ref.mgmt && (ref.member ?? 1) === 1) need.set(k, Math.max(need.get(k) ?? 0, ref.num));
      const pg = other ? drawnPage(other) : undefined;
      if (pg && !homeNew.has(k)) homeNew.set(k, pg);
    }
  }

  const findEnd = (name: string, otherPage?: string, r?: string[], side: 'from' | 'to' = 'to', prefer?: string): End | string => {
    let hits = byName.get(norm(name)) ?? [];
    // One name on two pages (each site has its "Core switch"): the one on the other end's page.
    if (hits.length > 1 && prefer) { const here = hits.filter((d) => pageOf.get(d.id) === prefer); if (here.length === 1) hits = here; }
    if (hits.length > 1) return `"${name}" matches ${hits.length} devices; give them different names`;
    if (hits.length === 1) {
      const d = hits[0];
      return { id: d.id, name: d.data.name, pageId: pageOf.get(d.id)!, stencil: stencil(d.data.stencilId), device: d };
    }
    const made = created.get(norm(name));
    if (made) return { id: made.id, name: made.name, pageId: made.pageId, stencil: stencil(made.stencilId) };
    if (!o.createMissing) return `no device named "${name}"`;
    const model = r && side === 'to' ? cell(r, 'toModel') : '', kind = r ? cell(r, side === 'to' ? 'toKind' : 'fromKind') : '';
    // A kind that is a shape's id (the switch the output came from: sized for its ports) is that shape. Otherwise
    // words in its name first ("Lobby camera" reports itself as a host), then the kind a neighbour table reports
    // (phone, access point, switch…), then its model.
    const asId = side === 'from' && kind && stencil(kind) ? kind : '';
    const fromKind = kind && !asId ? guessStencil(kind, '') : '';
    const guessed = asId || guessStencil(name, '') || fromKind || guessStencil(model, o.newStencilId);
    const nd: PlannedDevice = { id: o.newId(), name, stencilId: sizeSwitch(guessed, need.get(norm(name)) ?? 0, stencil), pageId: otherPage ?? homeNew.get(norm(name)) ?? o.activePageId };
    if (r && side === 'to') {
      if (cell(r, 'toIp')) nd.ip = cell(r, 'toIp');
      if (cell(r, 'toMac')) nd.mac = cell(r, 'toMac');
      if (model) nd.model = model;
    }
    return { id: nd.id, name, pageId: nd.pageId, stencil: stencil(nd.stencilId), pending: nd };
  };

  /** The port a label means: its own label, the stencil's label or id, or (failing those) the one numbered alike. */
  // A port name says the same thing every time it is read: read each once (thousands of rows × every port).
  const refCache = new Map<string, PortRef>();
  const refOf1 = (t: string) => { let x = refCache.get(t); if (!x) { x = portRef(t); refCache.set(t, x); } return x; };
  const findPort = (end: End, text: string, isMember = false): { id?: string; label: string } | string => {
    const ports = end.stencil?.ports ?? [];
    const labelOf = (id: string) => end.device?.data.ports?.[id]?.label || ports.find((q) => q.id === id)?.label || id;
    const free = (id: string) => (onPort.get(portKey(end.id, id)) ?? 0) < limit(end);
    // A cable is drawn between two ports: a shape without any (a plain picture) can't take one.
    if (!ports.length) return `${end.name} has no ports on its shape to plug a cable into`;
    if (!text) {
      // No port given: its first free network port (never the console, power or a wireless link).
      const q = ports.find((x) => (x.kind === 'rj45' || x.kind === 'sfp') && free(x.id));
      return q ? { id: q.id, label: labelOf(q.id) } : `${end.name} has no free network port`;
    }
    let ref = refOf1(text);
    // Linux and EdgeOS count from 0: "eth0" on a server is its first NIC.
    if (/^eth\d+$/i.test(text.trim()) && ports.some((q) => /^nic/i.test(q.id))) ref = { ...ref, num: (ref.num ?? 0) + 1 };
    const want = ref.want;
    const exact = ports.find((q) => unpad(norm(labelOf(q.id))) === want || unpad(norm(q.label ?? '')) === want || unpad(norm(q.id)) === want);
    if (exact) return { id: exact.id, label: labelOf(exact.id) };
    const net = ports.filter((q) => q.kind === 'rj45' || q.kind === 'sfp');
    // A management port ("mgmt0", "iDRAC", Dell's "mgmt1/1/1"): the shape's, never a data port of that number.
    if (ref.mgmt) {
      const mg = ports.find((q) => /mgmt|management|idrac|ilo|bmc|ipmi|oob/i.test(`${q.id} ${labelOf(q.id)}`));
      return mg ? { id: mg.id, label: labelOf(mg.id) } : `${end.name} has no management port for "${text}"`;
    }
    // "Gi2/0/14" is port 14 of the second switch in a stack: not port 14 of the one switch drawn.
    const member = ref.member;
    // A switch already named for its member ("Stack-2", "Core 2") is that member.
    if (member && new RegExp(String.raw`[\s_-]${member}$`).test(end.name)) isMember = true;
    if (!isMember && member && member > 1 && !ports.some((q) => refOf1(labelOf(q.id)).member === member)) {
      return `${end.name} is drawn as one switch; "${text}" is on stack member ${member} (draw it as a switch of its own, named "${end.name} ${member}")`;
    }
    // A phone (LAN + PC): its network port, or its PC port when the schedule says so ("PC", "Port 2").
    if (net.length === 2 && /phone/.test(end.stencil?.id ?? '')) {
      const pc = /\bpc\b|computer|pass ?through/.test(want) || ref.num === 2;
      return { id: net[pc ? 1 : 0].id, label: labelOf(net[pc ? 1 : 0].id) };
    }
    // A port with a name and no number ("LAN" on a router): "lan1", "LAN 1" or "lan" is that one.
    if (ref.prefix && !GENERIC_PREFIX.test(ref.prefix) && (ref.num === undefined || ref.num === 1)) {
      const word = net.filter((q) => norm(labelOf(q.id)) === ref.prefix);
      if (word.length === 1) return { id: word[0].id, label: labelOf(word[0].id) };
    }
    if (ref.num !== undefined) {
      const refOf = (q: { id: string }) => [refOf1(labelOf(q.id)), refOf1(q.id)];
      let same = ports.filter((q) => refOf(q).some((x) => x.num === ref.num && !x.member));
      if (!same.length) same = ports.filter((q) => refOf(q).some((x) => x.num === ref.num));
      // The word before the number counts when it names a port: "WAN 1" isn't "lan1", "Q1" isn't "port 1".
      const generic = (x?: string) => !x || GENERIC_PREFIX.test(x);
      const named = (q: { id: string }) => refOf1(labelOf(q.id)).prefix;
      // A word that names some of this shape's ports picks among them; any other ("Gig", "Port") picks the plain ones.
      // QSFP, 40G and 100G names ("QSFP 1", "Hu1/0/1", "Fo1/1/1") are the shape's "Q" ports.
      const prefix = ref.prefix && /^(qsfp\w*|hu|fo|hundredgig\w*|fortygig\w*)$/.test(ref.prefix) && ports.some((q) => named(q) === 'q') ? 'q' : ref.prefix;
      const own = !!prefix && ports.some((q) => named(q) === prefix);
      const fit = own ? same.filter((q) => named(q) === prefix) : same.filter((q) => generic(named(q)));
      const pool = fit.length ? fit : same;
      // Ports of that number on copper and fiber: "Gi1/0/14" or "14" is the copper one; "Te1/1/1", "Gi1/1/1" (an
      // uplink module) or "SFP+ 1" the fiber one.
      const kind = ref.fiber ? 'sfp' : 'rj45';
      const pick = pool.length === 1 ? pool[0] : pool.filter((q) => q.kind === kind).length === 1 ? pool.find((q) => q.kind === kind) : undefined;
      if (pick) return { id: pick.id, label: labelOf(pick.id) };
      // Past the copper ports: the uplinks ("Eth1/49" on a 48-port switch is its first SFP).
      const copper = ports.filter((q) => q.kind === 'rj45'), sfp = ports.filter((q) => q.kind === 'sfp');
      if (!pool.length && copper.length && ref.num > copper.length && ref.num - copper.length <= sfp.length && !through(end)) {
        const q = sfp[ref.num - copper.length - 1];
        return { id: q.id, label: labelOf(q.id) };
      }
    }
    // A device with a single network port (a PC, a camera, an AP): that one, whatever the schedule calls it.
    // (Taken already: still that port, so the row is skipped as drawn already or as a port in use, not as "no port".)
    if (net.length === 1) return { id: net[0].id, label: labelOf(net[0].id) };
    return `${end.name} has no port "${text}"`;
  };
  /** The switch drawn for a stack member ("Core SW 2" for "Core SW" port Gi2/0/14), if the drawing has one. */
  const memberOf = (end: End, text: string): End | undefined => {
    const m = text ? refOf1(text).member : undefined;
    if (!m || m < 2 || !end.device) return undefined;
    const ports = end.stencil?.ports ?? [];
    if (ports.some((q) => refOf1(q.label ?? q.id).member === m)) return undefined;
    for (const n of [`${end.name} ${m}`, `${end.name}${m}`, `${end.name} member ${m}`, `${end.name} stack ${m}`, `${end.name} sw${m}`]) {
      const hits = byName.get(norm(n)) ?? [];
      if (hits.length === 1) return { id: hits[0].id, name: hits[0].data.name, pageId: pageOf.get(hits[0].id)!, stencil: stencil(hits[0].data.stencilId), device: hits[0] };
    }
    return undefined;
  };

  t.rows.forEach((r, i) => {
    const row = t.rowNumbers?.[i] ?? i + 2; // as Excel numbers it: the header is row 1
    const skip = (reason: string) => plan.skipped.push({ row, reason });
    const fromName = cell(r, 'fromDevice'), toName = cell(r, 'toDevice');
    if (!fromName || !toName) return skip('a device name is missing');
    // A loopback between two ports of one device is a cable; the same device with no ports given is a typo.
    if (norm(fromName) === norm(toName) && (!cell(r, 'fromPort') || !cell(r, 'toPort') || unpad(norm(cell(r, 'fromPort'))) === unpad(norm(cell(r, 'toPort'))))) return skip('both ends are the same port');
    // A new device goes on the page of the device it plugs into (one already drawn, or one this import adds).
    const homeOf = (name: string) => { const d = (byName.get(norm(name)) ?? []); return d.length === 1 ? pageOf.get(d[0].id) : created.get(norm(name))?.pageId; };
    const home = homeOf(fromName) ?? homeOf(toName);
    let a = findEnd(fromName, home, r, 'from', homeOf(toName));
    if (typeof a === 'string') return skip(a);
    const am = memberOf(a, cell(r, 'fromPort'));
    a = am ?? a;
    let b = norm(toName) === norm(fromName) ? a : findEnd(toName, a.pageId, r, 'to', a.pageId);
    if (typeof b === 'string') return skip(b);
    const bm = memberOf(b, cell(r, 'toPort'));
    b = bm ?? b;
    if (a.pageId !== b.pageId) return skip(`${a.name} and ${b.name} are on different pages`);
    // A port that can't be matched (or isn't given) between two devices already cabled together: this cable, drawn
    // already (the schedule imported twice, or the same row twice).
    const drawn = joined.has(devKey(a.id, b.id));
    if ((drawn || joinedNow.has(devKey(a.id, b.id))) && (!cell(r, 'fromPort') || !cell(r, 'toPort'))) return skip('this cable is already drawn');
    const ap = findPort(a, cell(r, 'fromPort'), !!am);
    if (typeof ap === 'string') return skip(drawn ? 'this cable is already drawn' : ap);
    const bp = findPort(b, cell(r, 'toPort'), !!bm);
    if (typeof bp === 'string') return skip(drawn ? 'this cable is already drawn' : bp);
    if (a.id === b.id && ap.id === bp.id) return skip('both ends are the same port');
    if (pairs.has(pairKey(a.id, ap.id, b.id, bp.id))) return skip('this cable is already drawn');
    for (const [end, port, far] of [[a, ap, b], [b, bp, a]] as const) {
      if (port.id && (onPort.get(portKey(end.id, port.id)) ?? 0) >= limit(end)) return skip(drawn ? 'this cable is already drawn' : `${end.name} ${port.label} already has a cable`);
      if (port.id && through(end)) {
        const s = sideOf(far), there = sideAt.get(portKey(end.id, port.id)) ?? [];
        if (s !== 'pass' && there.includes(s)) return skip(drawn ? 'this cable is already drawn' : `${end.name} ${port.label} already has a cable on its ${s === 'net' ? 'switch' : 'outlet'} side`);
      }
    }
    const typeText = cell(r, 'cable');
    // No type given: between SFP ports a DAC in one rack (never into a fiber panel), fiber between racks or rooms;
    // else copper.
    const portKind = (end: End, id?: string) => end.stencil?.ports.find((q) => q.id === id)?.kind;
    const sameRack = !!rackOf.get(a.id) && rackOf.get(a.id) === rackOf.get(b.id) && !through(a) && !through(b);
    const data: CableData = { cable: cableTypeOf(typeText) ?? (portKind(a, ap.id) === 'sfp' && portKind(b, bp.id) === 'sfp' ? (sameRack ? 'DAC' : 'Fiber') : 'Cat6') };
    if (cell(r, 'label')) data.label = cell(r, 'label');
    if (cell(r, 'length')) data.length = cell(r, 'length');
    if (cell(r, 'vlan')) data.vlan = cell(r, 'vlan');
    plan.cables.push({
      row, pageId: a.pageId, source: a.id, sourceHandle: ap.id, target: b.id, targetHandle: bp.id, data,
      text: `${[a.name, ap.label].filter(Boolean).join(' ')} → ${[b.name, bp.label].filter(Boolean).join(' ')}`,
    });
    pairs.add(pairKey(a.id, ap.id, b.id, bp.id));
    joinedNow.add(devKey(a.id, b.id));
    for (const end of [a, b]) if (end.pending && !created.has(norm(end.name))) { created.set(norm(end.name), end.pending); plan.devices.push(end.pending); }
    for (const [end, port, far] of [[a, ap, b], [b, bp, a]] as const) {
      onPort.set(portKey(end.id, port.id), (onPort.get(portKey(end.id, port.id)) ?? 0) + 1);
      if (port.id && through(end)) sideAt.set(portKey(end.id, port.id), [...(sideAt.get(portKey(end.id, port.id)) ?? []), sideOf(far)]);
    }
  });
  return plan;
}
