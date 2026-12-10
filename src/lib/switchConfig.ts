import { big6ToIp, intToIp, ip6Num, ipNum, ipToInt, ipv6Of, vlanOfIp, parseCidr, parseCidr6, type VlanDef } from './ipam';
import { portMap, type PortMapRow } from './portMap';
import { allDevices } from './project';
import { isPassThrough, tracePath } from './trace';
import type { DeviceNode, PortDef, Project, StencilDef } from './types';

/*
 * Switch configuration starter: the parts of a switch's configuration RackDraw knows from the documentation —
 * VLANs (from the IP plan), port descriptions (where each port leads), access / trunk ports, PoE, ports turned off,
 * and the management address. Text to review and paste, never sent to a switch; no passwords or other secrets.
 */

type Stencils = (id: string) => StencilDef | undefined;
export type ConfigStyle = 'ios' | 'aoscx' | 'table';
export const CONFIG_STYLES: { value: ConfigStyle; label: string }[] = [
  { value: 'ios', label: 'Cisco IOS / IOS-XE' },
  { value: 'aoscx', label: 'Aruba AOS-CX' },
  { value: 'table', label: 'Port table (UniFi and other web-managed switches)' },
];

export interface ConfigOptions {
  style: ConfigStyle;
  /** Turn off ports with nothing documented on them. */
  shutUnused?: boolean;
  /** Printed in the header. */
  date?: string;
}

/** Switches RackDraw can write a starter for (not patch panels). */
export function configurableSwitches(p: Project, stencil: Stencils): DeviceNode[] {
  return allDevices(p).filter((d) => isConfigurable(d, stencil(d.data.stencilId)))
    .sort((a, b) => a.data.name.localeCompare(b.data.name, undefined, { numeric: true }));
}

function isConfigurable(d: DeviceNode, st: StencilDef | undefined): st is StencilDef {
  if (!st || isPassThrough(d, st)) return false;
  const isSwitch = st.category === 'Switching' || (!!st.custom && /\bswitch\b/i.test(`${st.name} ${d.data.model ?? ''}`));
  return isSwitch && st.ports.filter((q) => q.kind === 'rj45' || q.kind === 'sfp').length >= 4;
}

const looksLikeInterface = (s: string) => /^[a-z][a-z-]*\s*\d+(\/\d+)+$/i.test(s.trim()) || /^\d+\/\d+\/\d+$/.test(s.trim());

/**
 * The IOS interface type of an SFP cage, from what the port, the shape and the model say about it: QSFP28 (100G)
 * HundredGigE, QSFP (40G) FortyGigabitEthernet, SFP28 TwentyFiveGigE, SFP+ TenGigabitEthernet, plain SFP
 * GigabitEthernet ("Switch 24-port PoE + 4 SFP" has 1G cages).
 */
function sfpType(d: DeviceNode, st: StencilDef, q: PortDef): string {
  const text = `${q.label} ${st.name} ${d.data.model ?? st.defaults?.model ?? ''}`;
  if (/^q/i.test(q.label.trim())) return /qsfp28|100\s*g/i.test(text) ? 'HundredGigE' : 'FortyGigabitEthernet';
  // An SFP port's own class: what the shape says about its SFP cages, not about its QSFP ones.
  const own = text.replace(/\S*qsfp\S*/gi, '').replace(/\d+\/(?=\d+\s*g)/gi, '');
  if (/sfp28|\b25\s*g/i.test(own)) return 'TwentyFiveGigE';
  if (/sfp\+|\b10\s*g/i.test(own)) return 'TenGigabitEthernet';
  return 'GigabitEthernet';
}

/** The interface name of each data port, by style (a port named like an interface in Shape Data keeps that name). */
export function interfaceNames(d: DeviceNode, st: StencilDef, style: ConfigStyle): Map<string, string> {
  const data = st.ports.filter((q) => q.kind === 'rj45' || q.kind === 'sfp');
  const out = new Map<string, string>();
  let slot = 0, qsfp = 0;
  data.forEach((q: PortDef, i) => {
    const own = d.data.ports?.[q.id]?.label?.trim();
    if (own && looksLikeInterface(own)) { out.set(q.id, own); return; }
    const n = /^\d+$/.test(q.label.trim()) ? Number(q.label) : null;
    if (style === 'aoscx') { out.set(q.id, `1/1/${i + 1}`); return; }
    if (style === 'table') { out.set(q.id, q.label); return; }
    if (n !== null) out.set(q.id, `${q.kind === 'sfp' ? sfpType(d, st, q) : 'GigabitEthernet'}1/0/${n}`);
    else if (/^q/i.test(q.label)) out.set(q.id, `${sfpType(d, st, q)}1/1/${++qsfp}`);
    else out.set(q.id, `${q.kind === 'sfp' ? sfpType(d, st, q) : 'GigabitEthernet'}1/1/${++slot}`);
  });
  return out;
}

/** VLAN numbers in a field ("10", "VLAN 20", "10,20,30", "10-12"). */
export function vlanNumbers(text?: string): number[] {
  const out: number[] = [];
  for (const part of (text ?? '').replace(/vlan/gi, '').split(/[,;\s]+/)) {
    const m = /^(\d{1,4})(?:-(\d{1,4}))?$/.exec(part.trim());
    if (!m) continue;
    const a = Number(m[1]), b = m[2] ? Number(m[2]) : a;
    for (let v = Math.min(a, b); v <= Math.max(a, b) && v <= 4094; v++) if (v >= 1) out.push(v);
  }
  return [...new Set(out)];
}

/** Text that is safe in a description line: plain characters, no quotes, at most 60 long. */
const describe = (s: string) => s.normalize('NFKD').replace(/[^\x20-\x7e]/g, '').replace(/["'!?#]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
const hostname = (s: string) => s.normalize('NFKD').replace(/[^A-Za-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 63) || 'switch';
const used = (r: PortMapRow) => r.cabled || !!r.note || !!r.vlan || r.status === 'up';

const NETWORK_IDS = new Set(['firewall', 'router', 'sdwan', 'vpn-concentrator', 'lte-router', 'wifi-router', 'load-balancer', 'wlc']);
const isNetwork = (n: DeviceNode, st: StencilDef) => st.category === 'Switching' || st.category === 'Firewalls' || NETWORK_IDS.has(n.data.stencilId);
const MGMT_PORT = /mgmt|manage|console|oob|idrac|ilo\b|ipmi|bmc/i;

/** The real equipment at the far end of a port's cable (through patch panels), if it is cabled to any. */
function farEnd(p: Project, nodeId: string, port: string, stencil: Stencils): DeviceNode | undefined {
  const t = tracePath(p, nodeId, port, stencil);
  const i = t.hops.findIndex((h) => h.nodeId === nodeId && h.port === port);
  const end = i === 0 ? t.hops[t.hops.length - 1] : i === t.hops.length - 1 ? t.hops[0] : undefined;
  if (!end || end.nodeId === nodeId || end.passThrough) return undefined;
  return allDevices(p).find((n) => n.id === end.nodeId);
}

/** Whether a device leads traffic on (another switch, a firewall or a router): then a port to it carries VLANs tagged. */
function networkDevice(n: DeviceNode | undefined, stencil: Stencils): boolean {
  const st = n ? stencil(n.data.stencilId) : undefined;
  return !!n && !!st && !isPassThrough(n, st) && isNetwork(n, st);
}

/** The VLAN number of the IP plan subnet an IP sits in, if it has one. */
function vlanOfAddress(p: Project, ip?: string): number | undefined {
  const v = vlanOfIp(ip, p.vlans ?? []);
  const n = v?.vlan ? Number(v.vlan) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= 4094 ? n : undefined;
}

const planVlans = (p: Project) => [...new Set((p.vlans ?? []).flatMap((v) => vlanNumbers(v.vlan)))].sort((a, b) => a - b);

/** What one switch knows about itself: its ports, the VLANs it needs, the trunks it has to other network gear. */
interface SwitchFacts {
  rows: PortMapRow[];
  far: Map<string, DeviceNode | undefined>;
  /** Access VLAN read from the IP of the device on an undocumented port (a server whose IP is in a plan subnet). */
  fromIp: Map<string, number>;
  trunk: Set<string>;
  /** VLANs the switch has on its own ports (access, written lists) and its management VLAN. */
  needs: Set<number>;
  /** A switch with no access ports of its own (a core), or the gateway of a VLAN: it has every VLAN. */
  all: boolean;
  mgmt?: number;
}

const factsCache = new WeakMap<Project, { stencil: Stencils; facts: Map<string, SwitchFacts | null> }>();

function switchFacts(p: Project, d: DeviceNode, stencil: Stencils): SwitchFacts | null {
  let c = factsCache.get(p);
  if (!c || c.stencil !== stencil) { c = { stencil, facts: new Map() }; factsCache.set(p, c); }
  if (c.facts.has(d.id)) return c.facts.get(d.id)!;
  const map = portMap(p, d.id, stencil);
  let out: SwitchFacts | null = null;
  if (map) {
    const rows = map.rows.filter((r) => r.kind === 'rj45' || r.kind === 'sfp');
    const far = new Map(rows.map((r) => [r.id, r.cabled ? farEnd(p, d.id, r.id, stencil) : undefined] as const));
    const trunk = new Set<string>();
    const fromIp = new Map<string, number>();
    const needs = new Set<number>();
    let access = 0;
    for (const r of rows) {
      const v = vlanNumbers(r.vlan);
      v.forEach((n) => needs.add(n));
      const f = far.get(r.id);
      if (r.uplink || v.length > 1 || (r.cabled && networkDevice(f, stencil))) { trunk.add(r.id); continue; }
      if (v.length === 1) { access++; continue; }
      // Nothing written on the port, but the device on it has an IP in a plan subnet: that's its VLAN.
      const n = r.status !== 'disabled' ? vlanOfAddress(p, f?.data.ip ?? r.ip) : undefined;
      if (n !== undefined) { fromIp.set(r.id, n); needs.add(n); access++; }
    }
    const mgmt = management(p, d)?.vlan;
    if (mgmt) needs.add(mgmt);
    const own = ipNum(d.data.ip);
    const gateway = own !== undefined && (p.vlans ?? []).some((v) => ipNum(v.gateway) === own);
    out = { rows, far, fromIp, trunk, needs, all: access === 0 || gateway, mgmt };
  }
  c.facts.set(d.id, out);
  return out;
}

/**
 * The VLANs a trunk between switch `d` and the network device `peer` has to carry. The switches form a graph (trunk
 * links, through patch panels); cutting the link between the two splits it in two sides, and a VLAN crosses only if
 * both sides use it. A firewall / router, a core switch with no access ports, or a VLAN's gateway has every VLAN; when
 * no side has one (the gateway isn't drawn) every VLAN used on either side crosses. The management VLANs of both
 * switches always cross (nobody is locked out), and both ends of a link work out the same list.
 */
function trunkVlans(p: Project, d: DeviceNode, peer: DeviceNode, stencil: Stencils): number[] {
  const plan = planVlans(p);
  type Side = { all: boolean; vlans: Set<number> };
  const side = (from: DeviceNode, cut: DeviceNode): Side => {
    const acc: Side = { all: false, vlans: new Set() };
    const seen = new Set([from.id]);
    const stack = [from];
    while (stack.length) {
      const n = stack.pop()!;
      const st = stencil(n.data.stencilId);
      const f = isConfigurable(n, st) ? switchFacts(p, n, stencil) : null;
      if (!f) { acc.all = true; continue; } // a firewall / router: routes every VLAN, bridges none on to others
      f.needs.forEach((v) => acc.vlans.add(v));
      if (f.all) acc.all = true;
      for (const id of f.trunk) {
        const next = f.far.get(id);
        if (!next || seen.has(next.id) || (n.id === from.id && next.id === cut.id)) continue;
        seen.add(next.id);
        stack.push(next);
      }
    }
    return acc;
  };
  const a = side(d, peer), b = side(peer, d);
  const union = new Set([...a.vlans, ...b.vlans]);
  const out = a.all && b.all ? new Set([...union, ...plan])
    : a.all ? new Set(b.vlans)
    : b.all ? new Set(a.vlans)
    : union;
  for (const n of [d, peer]) {
    const st = stencil(n.data.stencilId);
    const m = isConfigurable(n, st) ? switchFacts(p, n, stencil)?.mgmt : undefined;
    if (m) out.add(m);
  }
  return [...out].sort((x, y) => x - y);
}

export interface PortPlan {
  id: string;
  name: string;
  label: string;
  description: string;
  mode: 'access' | 'trunk' | 'unknown' | 'off' | 'unused';
  vlans: number[];
  poe: boolean;
  /** Port-channel / LAG number: two or more trunks to the same switch, firewall or router are bundled. */
  lag?: number;
  /** The access VLAN was read from the IP of the device on the port (no VLAN written on it). */
  vlanFromIp?: boolean;
}

/** What each data port of the switch should be, from the documentation. */
export function portPlans(p: Project, d: DeviceNode, stencil: Stencils, style: ConfigStyle, shutUnused = false): PortPlan[] {
  const st = stencil(d.data.stencilId);
  const facts = st ? switchFacts(p, d, stencil) : null;
  if (!st || !facts) return [];
  const names = interfaceNames(d, st, style);
  const plan = planVlans(p);
  // A trunk whose far end isn't drawn (an uplink noted by hand): the switch's own VLANs and the whole plan.
  const unknownFar = [...new Set([...facts.needs, ...plan])].sort((a, b) => a - b);
  // Bundles: trunks of this switch that lead to the same network device (not management ports).
  const lagOf = new Map<string, number>();
  const byPeer = new Map<string, string[]>();
  for (const r of facts.rows) {
    const f = facts.far.get(r.id);
    if (!facts.trunk.has(r.id) || !f || !networkDevice(f, stencil) || r.status === 'disabled' || MGMT_PORT.test(`${r.id} ${r.label}`)) continue;
    byPeer.set(f.id, [...(byPeer.get(f.id) ?? []), r.id]);
  }
  let lags = 0;
  for (const ids of byPeer.values()) if (ids.length > 1) { lags++; ids.forEach((id) => lagOf.set(id, lags)); }
  const peerVlans = new Map<string, number[]>();
  return facts.rows.map((r) => {
    const v = vlanNumbers(r.vlan);
    const trunk = facts.trunk.has(r.id);
    const ipVlan = facts.fromIp.get(r.id);
    const mode: PortPlan['mode'] = r.status === 'disabled' ? 'off'
      : trunk ? 'trunk'
      : v.length === 1 || ipVlan !== undefined ? 'access'
      : used(r) ? 'unknown'
      : shutUnused ? 'off' : 'unused';
    const far = facts.far.get(r.id);
    let vlans = v;
    if (mode === 'access' && !v.length && ipVlan !== undefined) vlans = [ipVlan];
    // A trunk carries the VLANs written on it, else what both sides of the link use (always the management VLAN).
    if (mode === 'trunk' && !v.length) {
      if (far && networkDevice(far, stencil)) {
        if (!peerVlans.has(far.id)) peerVlans.set(far.id, trunkVlans(p, d, far, stencil));
        vlans = peerVlans.get(far.id)!;
      } else vlans = unknownFar;
    }
    return {
      id: r.id, name: names.get(r.id) ?? r.label, label: r.label,
      description: describe([r.to || r.note, r.via && `via ${r.via}`].filter(Boolean).join(' ')),
      mode, vlans,
      poe: !!r.poe,
      ...(mode === 'trunk' && lagOf.has(r.id) ? { lag: lagOf.get(r.id) } : {}),
      ...(mode === 'access' && !v.length && ipVlan !== undefined ? { vlanFromIp: true } : {}),
    };
  });
}

/** The switch's management address and its subnet (from the IP plan), if known. */
function management(p: Project, d: DeviceNode) {
  const own = ipNum(d.data.ip);
  // An IPv6 address in the IP field (alone, or beside the IPv4 one): its length from the plan's IPv6 subnet, else
  // as written ("2001:db8:99::5/64"). Written back as a plain address, so nothing else from the field gets in.
  const own6 = ip6Num(d.data.ip);
  const v6 = own6 !== undefined ? vlanOfIp(big6ToIp(own6), p.vlans ?? []) : undefined;
  const a6 = ipv6Of(d.data.ip);
  const text = d.data.ip ?? '';
  const written6 = a6 ? /^\s*\/\s*(\d{1,3})\b/.exec(text.slice(text.indexOf(a6) + a6.length))?.[1] : undefined;
  const len6 = parseCidr6(v6?.subnet)?.prefix ?? (written6 !== undefined && Number(written6) <= 128 ? Number(written6) : undefined);
  const ip6 = own6 !== undefined ? { addr: big6ToIp(own6), prefix: len6 } : undefined;
  if (own === undefined && !ip6) return null;
  const ip = own !== undefined ? intToIp(own) : undefined;
  const v = (ip ? vlanOfIp(ip, p.vlans ?? []) : undefined) ?? v6;
  const net = parseCidr(v?.subnet);
  // Only a real VLAN number and a plain IPv4 gateway go into the commands (text from the IP plan could hold anything).
  const vlan = v?.vlan ? Number(v.vlan) : NaN;
  // "10.0.99.1/24" (an SVI written as CIDR) is the address 10.0.99.1; anything else around it and it's left out.
  const gw = ipToInt(/^\s*(\d{1,3}(?:\.\d{1,3}){3})(?:\s*\/\s*\d{1,2})?\s*$/.exec(v?.gateway ?? '')?.[1]);
  const gateway = gw !== undefined ? intToIp(gw) : undefined;
  return { ip, ip6, vlan: Number.isInteger(vlan) && vlan >= 1 && vlan <= 4094 ? vlan : undefined, prefix: ip ? net?.prefix : undefined, gateway: ip ? gateway : undefined };
}

/** Which management addresses go on the VLAN interface (both need a VLAN and a known length), and which are left over. */
function mgmtSvi(m: ReturnType<typeof management>) {
  const v4 = m?.vlan && m.ip && m.prefix !== undefined ? 1 : 0;
  const v6 = m?.vlan && m.ip6 && m.ip6.prefix !== undefined ? 1 : 0;
  const left = [!v4 && m?.ip, !v6 && m?.ip6?.addr].filter((x): x is string => !!x);
  return { v4, v6, left };
}

/** Each LAG's number and its first member (the bundle takes that member's description and VLANs). */
function lagHeads(plans: PortPlan[]): [number, PortPlan][] {
  const out = new Map<number, PortPlan>();
  for (const x of plans) if (x.lag && !out.has(x.lag)) out.set(x.lag, x);
  return [...out.entries()];
}

/** Text for a comment line: on one line, whatever the names hold, so it can't start a command of its own. */
const oneLine = (s: string) => s.replace(/[\x00-\x1f\x7f\u2028\u2029]+/g, ' ');

// A shift by 32 is a shift by 0 in JavaScript, so /0 is spelled out.
const maskOf = (prefix: number) => (prefix <= 0 ? '0.0.0.0' : [24, 16, 8, 0].map((s) => ((0xffffffff << (32 - prefix)) >>> s) & 255).join('.'));

/** The starter configuration of one switch, as text. */
export function switchConfig(p: Project, d: DeviceNode, stencil: Stencils, o: ConfigOptions): string {
  const st = stencil(d.data.stencilId);
  const plans = portPlans(p, d, stencil, o.style, o.shutUnused);
  const mgmt = management(p, d);
  const vlanIds = [...new Set([...plans.flatMap((x) => x.vlans), ...(mgmt?.vlan ? [mgmt.vlan] : [])])].sort((a, b) => a - b);
  const vlanName = (n: number) => describe((p.vlans ?? []).find((v: VlanDef) => Number(v.vlan) === n)?.name ?? '').replace(/\s+/g, '_');
  const date = o.date ?? new Date().toISOString().slice(0, 10);
  const head = [
    oneLine(`RackDraw configuration starter for ${d.data.name}${d.data.model ? ` (${d.data.model})` : st ? ` (${st.name})` : ''}, ${p.name}, ${date}.`),
    'Covers what the documentation says: VLANs, port descriptions, access / trunk ports, PoE, ports turned off and the',
    'management address. Review it, add the rest (passwords, SNMP, NTP, logging, spanning tree) and test before applying.',
  ];
  const fromIp = plans.filter((x) => x.vlanFromIp).map((x) => x.label);
  if (fromIp.length) head.push(oneLine(`VLAN of port${fromIp.length === 1 ? '' : 's'} ${fromIp.join(', ')} read from the IP of the device on ${fromIp.length === 1 ? 'it' : 'them'} (nothing written on the port).`));
  // The management VLAN must reach the switch over a trunk (or a port on it), or pasting this locks you out.
  if (mgmt?.vlan && !plans.some((x) => x.mode !== 'off' && x.mode !== 'unused' && (x.vlans.includes(mgmt.vlan!) || (x.mode === 'trunk' && !x.vlans.length)))) {
    head.push(`WARNING: management VLAN ${mgmt.vlan} is on no port or trunk here. Add it to the uplink before applying, or the switch can't be reached.`);
  }
  const unknown = plans.filter((x) => x.mode === 'unknown').map((x) => x.label);
  if (unknown.length) head.push(oneLine(`No VLAN documented for port${unknown.length === 1 ? '' : 's'} ${unknown.join(', ')}: left as ${unknown.length === 1 ? 'it is' : 'they are'}.`));

  if (o.style === 'table') {
    const lines = ['Port\tDescription\tMode\tVLAN(s)\tPoE\tEnabled'];
    for (const x of plans) {
      if (x.mode === 'unused') continue;
      lines.push([x.label, x.description, x.mode === 'off' ? 'Off' : x.mode === 'trunk' ? `Trunk (tagged)${x.lag ? `, LAG ${x.lag}` : ''}` : x.mode === 'access' ? 'Access (untagged)' : 'Not documented', x.vlans.join(','), x.poe ? 'Yes' : '', x.mode === 'off' ? 'No' : 'Yes'].join('\t'));
    }
    return [...head.map((h) => `# ${h}`), '', `VLANs: ${vlanIds.map((n) => `${n}${vlanName(n) ? ` ${vlanName(n)}` : ''}`).join(', ') || 'none documented'}`,
      ...(mgmt ? [`Management: ${[mgmt.ip && `${mgmt.ip}${mgmt.prefix !== undefined ? `/${mgmt.prefix}` : ''}`, mgmt.ip6 && `${mgmt.ip6.addr}${mgmt.ip6.prefix !== undefined ? `/${mgmt.ip6.prefix}` : ''}`].filter(Boolean).join(' and ')}${mgmt.vlan ? ` on VLAN ${mgmt.vlan}` : ''}${mgmt.gateway ? `, gateway ${mgmt.gateway}` : ''}`] : []), '', ...lines].join('\n') + '\n';
  }

  const out: string[] = [];
  if (o.style === 'ios') {
    out.push(...head.map((h) => `! ${h}`), '!', `hostname ${hostname(d.data.name)}`, '!');
    // IOS can't rename VLAN 1 (or the reserved 1002-1005): those keep their number only.
    for (const n of vlanIds) out.push(`vlan ${n}`, ...(vlanName(n) && n !== 1 && (n < 1002 || n > 1005) ? [` name ${vlanName(n)}`] : []), '!');
    const trunkLines = (x: PortPlan) => [' switchport mode trunk', ...(x.vlans.length ? [` switchport trunk allowed vlan ${x.vlans.join(',')}`] : [])];
    for (const [n, x] of lagHeads(plans)) out.push(`interface Port-channel${n}`, ...(x.description ? [` description ${x.description}`] : []), ...trunkLines(x), ' no shutdown', '!');
    for (const x of plans) {
      if (x.mode === 'unused') continue;
      out.push(`interface ${x.name}`);
      if (x.description) out.push(` description ${x.description}`);
      if (x.mode === 'access') out.push(' switchport mode access', ` switchport access vlan ${x.vlans[0]}`, ' spanning-tree portfast');
      if (x.mode === 'trunk') out.push(...trunkLines(x), ...(x.lag ? [` channel-group ${x.lag} mode active`] : []));
      if (x.mode === 'unknown') out.push(' ! VLAN not documented');
      if (x.poe && x.mode !== 'off') out.push(' power inline auto');
      out.push(x.mode === 'off' ? ' shutdown' : ' no shutdown', '!');
    }
    const svi = mgmtSvi(mgmt);
    if (mgmt?.vlan && svi.v4 + svi.v6) {
      out.push(`interface Vlan${mgmt.vlan}`);
      if (svi.v4) out.push(` ip address ${mgmt.ip} ${maskOf(mgmt.prefix!)}`);
      if (svi.v6) out.push(' ipv6 enable', ` ipv6 address ${mgmt.ip6!.addr}/${mgmt.ip6!.prefix}`);
      out.push(' no shutdown', '!');
    }
    for (const a of svi.left) out.push(`! Management address ${a}: put it on its VLAN (the IP plan has no subnet for it).`, '!');
    if (mgmt?.gateway) out.push(`ip default-gateway ${mgmt.gateway}`, '!');
    out.push('end');
  } else {
    out.push(...head.map((h) => `! ${h}`), `hostname ${hostname(d.data.name)}`);
    for (const n of vlanIds) out.push(`vlan ${n}`, ...(vlanName(n) ? [`    name ${vlanName(n)}`] : []));
    const trunkLines = (x: PortPlan) => ['    vlan trunk native 1', `    vlan trunk allowed ${x.vlans.length ? x.vlans.join(',') : 'all'}`];
    for (const [n, x] of lagHeads(plans)) out.push(`interface lag ${n}`, ...(x.description ? [`    description ${x.description}`] : []), '    no shutdown', '    no routing', ...trunkLines(x), '    lacp mode active');
    for (const x of plans) {
      if (x.mode === 'unused') continue;
      out.push(`interface ${x.name}`);
      if (x.description) out.push(`    description ${x.description}`);
      out.push(x.mode === 'off' ? '    shutdown' : '    no shutdown');
      // A LAG member takes its VLANs from the LAG.
      if (x.mode === 'trunk' && x.lag) { out.push(`    lag ${x.lag}`); continue; }
      if (x.mode !== 'off') out.push('    no routing');
      if (x.mode === 'access') out.push(`    vlan access ${x.vlans[0]}`, '    spanning-tree port-type admin-edge');
      if (x.mode === 'trunk') out.push(...trunkLines(x));
      if (x.mode === 'unknown') out.push('    ! VLAN not documented');
      if (x.poe && x.mode !== 'off') out.push('    power-over-ethernet');
    }
    const svi = mgmtSvi(mgmt);
    if (mgmt?.vlan && svi.v4 + svi.v6) {
      out.push(`interface vlan ${mgmt.vlan}`);
      if (svi.v4) out.push(`    ip address ${mgmt.ip}/${mgmt.prefix}`);
      if (svi.v6) out.push(`    ipv6 address ${mgmt.ip6!.addr}/${mgmt.ip6!.prefix}`);
    }
    for (const a of svi.left) out.push(`! Management address ${a}: put it on its VLAN (the IP plan has no subnet for it).`);
    if (mgmt?.gateway) out.push(`ip route 0.0.0.0/0 ${mgmt.gateway}`);
  }
  return out.join('\n') + '\n';
}

/** A file name for a switch's config. */
export const configFileName = (d: DeviceNode, style: ConfigStyle) => `${hostname(d.data.name)}-${style === 'table' ? 'ports.txt' : `${style}.txt`}`;

/**
 * A file name for each switch, none the same (Windows ignores case): two switches called "HQ core", or "SW 1" and
 * "SW-1", get "-2", "-3" before the ending, so Save all writes every switch.
 */
export function configFileNames(list: DeviceNode[], style: ConfigStyle): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Set<string>();
  for (const d of list) {
    const base = configFileName(d, style);
    let name = base;
    for (let k = 2; taken.has(name.toLowerCase()); k++) name = base.replace(/(\.txt)$/, `-${k}$1`);
    taken.add(name.toLowerCase());
    out.set(d.id, name);
  }
  return out;
}
