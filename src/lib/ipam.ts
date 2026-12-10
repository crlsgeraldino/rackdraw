/**
 * VLAN / IP plan (IP address management) for a client: VLANs with their subnet, gateway and DHCP range, which device
 * IPs fall in which subnet, how full each subnet is, the next free address, and the mistakes worth flagging.
 * IPv4 subnets only: IPv6 addresses are recognised (a device with one has an IP, duplicates are found) but IPv6
 * subnets are not planned or checked yet. Pure functions, so they're easy to test.
 */
import { allDevices } from './project';
import type { DeviceNode, Project } from './types';

export interface VlanDef {
  id: string;
  /** VLAN number as typed ("10"); a subnet without a VLAN (e.g. a routed link) may leave it empty. */
  vlan: string;
  name: string;
  /** CIDR, e.g. "10.10.10.0/24". */
  subnet?: string;
  gateway?: string;
  dhcpStart?: string;
  dhcpEnd?: string;
  /** Colour for cables on this VLAN (Design → Cables by VLAN). */
  color?: string;
  /** Security zone on the logical page (lib/logicalView.ts ZONES); missing = guessed from the name. */
  zone?: import('./logicalView').ZoneKind;
  /** Compliance scope (Data → Compliance): in scope, connected to it, or out of scope; missing = not assessed. */
  scope?: import('./compliance').Scope;
  notes?: string;
}

/** The IPv4 address in a field, if any ("https://10.0.0.1:8443/" → "10.0.0.1"). */
export function ipOf(v?: string) {
  const m = v?.match(/\b(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}\b/);
  return m?.[0];
}

export function ipToInt(ip?: string): number | undefined {
  const m = ip?.trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return undefined;
  const parts = m.slice(1).map(Number);
  if (parts.some((x) => x > 255)) return undefined;
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}

export const intToIp = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');

/**
 * The IPv4 address in a field as a number, however it is written: "10.1.20.1", "10.1.20.1/24" (the usual way to
 * write an SVI), "https://10.1.20.1:8443", "10.1.20.01". Gateways and DHCP bounds go through this, like device IPs.
 */
export const ipNum = (v?: string) => ipToInt(ipOf(v));

/** The same address written one way ("10.0.0.05" and "10.0.0.5" are one address), for grouping; undefined if none. */
export function ipKey(v?: string): string | undefined {
  const n = ipNum(v);
  if (n !== undefined) return intToIp(n);
  return ipv6Key(v);
}

/** An IPv6 address in a field ("2001:db8::10", "fe80::1%eth0", "2001:db8::1/64"), if any. */
export function ipv6Of(v?: string): string | undefined {
  const m = v?.match(/(?:^|[^0-9a-f:])((?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4})(?=$|[^0-9a-f:])/i);
  const a = m?.[1];
  if (!a || !/[0-9a-f]/i.test(a) || (a.match(/::/g)?.length ?? 0) > 1) return undefined;
  const groups = a.split(':');
  if (!a.includes('::') && groups.length !== 8) return undefined;
  return a;
}

/** An IPv6 address written out in full, lower case ("2001:DB8::1" → "2001:0db8:0000:…:0001"), for grouping. */
function ipv6Key(v?: string): string | undefined {
  const a = ipv6Of(v);
  if (!a) return undefined;
  const [head, tail] = a.includes('::') ? a.split('::') : [a, undefined];
  const h = head ? head.split(':') : [];
  const t = tail !== undefined ? (tail ? tail.split(':') : []) : [];
  const fill = tail !== undefined ? 8 - h.length - t.length : 0;
  if (fill < 0) return undefined;
  return [...h, ...Array(fill).fill('0'), ...t].map((g) => g.toLowerCase().padStart(4, '0')).join(':');
}

export interface Subnet {
  network: number;
  broadcast: number;
  prefix: number;
  /** Usable host addresses (a /31 and /32 count their own addresses). */
  hosts: number;
}

/** "10.10.10.0/24" (or "10.10.10.5/24": the network is worked out) → its range; undefined when not a CIDR. */
export function parseCidr(cidr?: string): Subnet | undefined {
  const m = cidr?.trim().match(/^(\d{1,3}(?:\.\d{1,3}){3})\s*\/\s*(\d{1,2})$/);
  if (!m) return undefined;
  const ip = ipToInt(m[1]);
  const prefix = Number(m[2]);
  if (ip === undefined || prefix > 32) return undefined;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const network = (ip & mask) >>> 0;
  const broadcast = (network | (~mask >>> 0)) >>> 0;
  const size = broadcast - network + 1;
  return { network, broadcast, prefix, hosts: prefix >= 31 ? size : size - 2 };
}

export const inSubnet = (ip: number, s: Subnet) => ip >= s.network && ip <= s.broadcast;

/** The VLAN whose subnet holds this IP (the most specific one when subnets nest). */
export function vlanOfIp(ip: string | undefined, vlans: VlanDef[]): VlanDef | undefined {
  const n = ipToInt(ipOf(ip));
  if (n === undefined) return undefined;
  let best: { v: VlanDef; prefix: number } | undefined;
  for (const v of vlans) {
    const s = parseCidr(v.subnet);
    if (s && inSubnet(n, s) && (!best || s.prefix > best.prefix)) best = { v, prefix: s.prefix };
  }
  return best?.v;
}

const inDhcp = (n: number, v: VlanDef) => {
  const a = ipNum(v.dhcpStart), b = ipNum(v.dhcpEnd);
  return a !== undefined && b !== undefined && n >= Math.min(a, b) && n <= Math.max(a, b);
};

/** Device IPs in the client, as numbers (devices with an IP only). */
export function deviceIps(p: Project): { ip: string; n: number; device: DeviceNode }[] {
  return allDevices(p)
    .map((device) => ({ device, ip: ipOf(device.data.ip) }))
    .filter((x): x is { device: DeviceNode; ip: string } => !!x.ip)
    .map((x) => ({ ...x, n: ipToInt(x.ip)! }));
}

export interface SubnetUsage {
  vlan: VlanDef;
  subnet?: Subnet;
  /** Static addresses in use: devices, plus the gateway. */
  used: number;
  /** Addresses in the DHCP pool. */
  dhcp: number;
  free: number;
  next?: string;
}

/**
 * The first address that is free for a new static device: not the network / broadcast address, not the gateway,
 * not in the DHCP pool, not used by any device, and not inside a smaller subnet nested in this one (`skip`: ranges
 * that belong to other VLANs).
 */
export function nextFreeIp(v: VlanDef, taken: Set<number>, skip: [number, number][] = []): string | undefined {
  const s = parseCidr(v.subnet);
  if (!s) return undefined;
  const gw = ipNum(v.gateway);
  const a = ipNum(v.dhcpStart), b = ipNum(v.dhcpEnd);
  const ranges = [...skip];
  if (a !== undefined && b !== undefined) ranges.push([Math.min(a, b), Math.max(a, b)]);
  const first = s.prefix >= 31 ? s.network : s.network + 1;
  const last = s.prefix >= 31 ? s.broadcast : s.broadcast - 1;
  for (let n = first; n <= last; n++) {
    const r = ranges.find(([lo, hi]) => n >= lo && n <= hi);
    if (r) { n = r[1]; continue; } // skip the whole pool / nested subnet
    if (n === gw || taken.has(n)) continue;
    return intToIp(n);
  }
  return undefined;
}

/** Subnets of other VLANs that sit inside this one (VLAN 10's 10.0.0.0/24 inside VLAN 1's 10.0.0.0/16), merged. */
function nestedRanges(v: VlanDef, s: Subnet, vlans: VlanDef[]): [number, number][] {
  const inner = vlans.filter((o) => o !== v).map((o) => parseCidr(o.subnet))
    .filter((o): o is Subnet => !!o && o.prefix > s.prefix && o.network >= s.network && o.broadcast <= s.broadcast)
    .sort((x, y) => x.network - y.network);
  const out: [number, number][] = [];
  for (const o of inner) {
    const last = out[out.length - 1];
    if (last && o.network <= last[1] + 1) last[1] = Math.max(last[1], o.broadcast);
    else out.push([o.network, o.broadcast]);
  }
  return out;
}

export function subnetUsage(p: Project): SubnetUsage[] {
  const vlans = p.vlans ?? [];
  const ips = deviceIps(p);
  // Next free never suggests an address already written on a port (a firewall's X0, a server's second NIC).
  const portIps = allDevices(p).flatMap((d) => Object.values(d.data.ports ?? {}).map((q) => ipToInt(ipOf(q.ip)))).filter((n): n is number => n !== undefined);
  // Every VLAN's gateway is taken too (a nested subnet's gateway sits inside the outer one).
  const gateways = vlans.map((v) => ipNum(v.gateway)).filter((n): n is number => n !== undefined);
  const taken = new Set([...ips.map((x) => x.n), ...portIps, ...gateways]);
  return vlans.map((v) => {
    const s = parseCidr(v.subnet);
    if (!s) return { vlan: v, used: 0, dhcp: 0, free: 0 };
    const gw = ipNum(v.gateway);
    const nested = nestedRanges(v, s, vlans);
    const nestedSize = nested.reduce((t, [lo, hi]) => t + hi - lo + 1, 0);
    // Devices on the network or broadcast address are errors (Check Diagram), not used addresses.
    const usable = (n: number) => s.prefix >= 31 || (n !== s.network && n !== s.broadcast);
    const inside = new Set(ips.filter((x) => inSubnet(x.n, s) && usable(x.n) && vlanOfIp(x.ip, vlans) === v).map((x) => x.n));
    if (gw !== undefined && inSubnet(gw, s)) inside.add(gw);
    // The pool's usable addresses, less any static address already counted inside it.
    const a = ipNum(v.dhcpStart), b = ipNum(v.dhcpEnd);
    let dhcp = 0;
    if (a !== undefined && b !== undefined) {
      const lo = Math.max(Math.min(a, b), s.prefix >= 31 ? s.network : s.network + 1);
      const hi = Math.min(Math.max(a, b), s.prefix >= 31 ? s.broadcast : s.broadcast - 1);
      if (hi >= lo) dhcp = hi - lo + 1 - [...inside].filter((n) => n >= lo && n <= hi).length;
    }
    // Addresses of a nested subnet belong to its own VLAN: not free here.
    return { vlan: v, subnet: s, used: inside.size, dhcp, free: Math.max(0, s.hosts - inside.size - dhcp - nestedSize), next: nextFreeIp(v, taken, nested) };
  });
}

export interface IpProblem {
  /** Device the problem is about, if any. */
  deviceId?: string;
  severity: 'error' | 'warning';
  rule: string;
  message: string;
}

/** IP-plan mistakes: IPs outside every subnet, in a DHCP pool, on the network / broadcast address; subnet clashes. */
export function ipPlanProblems(p: Project): IpProblem[] {
  const vlans = (p.vlans ?? []).filter((v) => parseCidr(v.subnet));
  if (!vlans.length) return [];
  const out: IpProblem[] = [];
  for (const { device, ip, n } of deviceIps(p)) {
    const v = vlanOfIp(ip, vlans);
    const name = device.data.name;
    if (!v) {
      out.push({ deviceId: device.id, severity: 'warning', rule: 'IP outside plan', message: `${name}: ${ip} is not in any subnet of the IP plan` });
      continue;
    }
    const s = parseCidr(v.subnet)!;
    const label = `VLAN ${v.vlan || '–'} ${v.name}`.trim();
    if (s.prefix < 31 && (n === s.network || n === s.broadcast)) out.push({ deviceId: device.id, severity: 'error', rule: 'Network / broadcast IP', message: `${name}: ${ip} is the ${n === s.network ? 'network' : 'broadcast'} address of ${v.subnet} (${label})` });
    else if (inDhcp(n, v)) out.push({ deviceId: device.id, severity: 'warning', rule: 'IP in DHCP range', message: `${name}: static IP ${ip} is inside the DHCP range ${v.dhcpStart}–${v.dhcpEnd} of ${label}` });
    // Firewalls, routers and layer-3 switches are gateways; anything else on the gateway's address is a mistake.
    else if (ipNum(v.gateway) === n && !/firewall|router|gateway|core|sonicwall|fortigate|sdwan|switch|wlc|l3/i.test(`${device.data.stencilId} ${name} ${device.data.model ?? ''}`)) {
      out.push({ deviceId: device.id, severity: 'warning', rule: 'Gateway IP', message: `${name}: ${ip} is the gateway of ${label}` });
    }
  }
  // Subnets that overlap (other than one nested in another on purpose? still worth a look).
  for (let i = 0; i < vlans.length; i++) for (let j = i + 1; j < vlans.length; j++) {
    const a = parseCidr(vlans[i].subnet)!, b = parseCidr(vlans[j].subnet)!;
    if (a.network <= b.broadcast && b.network <= a.broadcast) {
      out.push({ severity: 'warning', rule: 'Overlapping subnets', message: `${vlans[i].subnet} (VLAN ${vlans[i].vlan} ${vlans[i].name}) overlaps ${vlans[j].subnet} (VLAN ${vlans[j].vlan} ${vlans[j].name})` });
    }
  }
  // Gateway or DHCP range outside its own subnet.
  for (const v of vlans) {
    const s = parseCidr(v.subnet)!;
    for (const [what, ip] of [['Gateway', v.gateway], ['DHCP start', v.dhcpStart], ['DHCP end', v.dhcpEnd]] as const) {
      const n = ipNum(ip);
      if (ip?.trim() && (n === undefined || !inSubnet(n, s))) out.push({ severity: 'warning', rule: 'IP plan', message: `VLAN ${v.vlan} ${v.name}: ${what} ${ip} is not in ${v.subnet}` });
    }
  }
  return out;
}

/** VLAN numbers used on cables and ports that the plan doesn't define. */
export function undefinedVlans(p: Project): string[] {
  const defined = new Set((p.vlans ?? []).map((v) => v.vlan.trim()).filter(Boolean));
  if (!defined.size) return [];
  const used = new Set<string>();
  const add = (s?: string) => s?.split(/[,;\s]+/).map((x) => x.trim()).filter((x) => /^\d+(-\d+)?$/.test(x)).forEach((x) => used.add(x));
  for (const pg of p.pages) {
    for (const e of pg.edges) add(e.data?.vlan);
    for (const n of pg.nodes) if (n.type === 'device') for (const pd of Object.values(n.data.ports ?? {})) add(pd.vlan);
  }
  return [...used].filter((x) => !x.includes('-') && !defined.has(x)).sort((a, b) => Number(a) - Number(b));
}

/** VLAN numbers used on cables and ports, for "add the VLANs the diagram already uses". */
export function vlansInUse(p: Project): string[] {
  const used = new Set<string>();
  for (const pg of p.pages) {
    for (const e of pg.edges) e.data?.vlan?.split(/[,;\s]+/).forEach((x) => /^\d+$/.test(x.trim()) && used.add(x.trim()));
    for (const n of pg.nodes) if (n.type === 'device') for (const pd of Object.values(n.data.ports ?? {})) pd.vlan?.split(/[,;\s]+/).forEach((x) => /^\d+$/.test(x.trim()) && used.add(x.trim()));
  }
  return [...used].sort((a, b) => Number(a) - Number(b));
}
