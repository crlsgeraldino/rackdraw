/**
 * VLAN / IP plan (IP address management) for a client: VLANs with their subnet, gateway and DHCP range, which device
 * IPs fall in which subnet, how full each subnet is, the next free address, and the mistakes worth flagging.
 * IPv4 and IPv6 (IPv6 math in BigInt; the target has no BigInt literals, so BigInt(n) is spelled out). Pure
 * functions, so they're easy to test.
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
  if (!a || !/[0-9a-f]/i.test(a) || (a.match(/::/g)?.length ?? 0) > 1 || a.includes(':::')) return undefined;
  // "::ffff:10.0.0.1" (an IPv4 address written as IPv6): the IPv4 address is what counts, not "::ffff:10".
  if (v![(m!.index ?? 0) + m![0].length] === '.') return undefined;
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

const B0 = BigInt(0), B1 = BigInt(1), B16 = BigInt(16), B128 = BigInt(128), FFFF = BigInt(0xffff);
const ALL6 = (B1 << B128) - B1;

/** The IPv6 address in a field as a 128-bit number. */
export function ip6Num(v?: string): bigint | undefined {
  const k = ipv6Key(v);
  if (!k) return undefined;
  return k.split(':').reduce((n, g) => (n << B16) | BigInt(parseInt(g, 16)), B0);
}

/** A 128-bit number as an IPv6 address, shortened the usual way (RFC 5952: the longest run of zero groups is "::"). */
export function big6ToIp(n: bigint): string {
  const g: number[] = [];
  for (let i = 7; i >= 0; i--) g.push(Number((n >> BigInt(i * 16)) & FFFF));
  let best = -1, len = 0;
  for (let i = 0; i < 8;) {
    if (g[i] !== 0) { i++; continue; }
    let j = i;
    while (j < 8 && g[j] === 0) j++;
    if (j - i > len && j - i >= 2) { best = i; len = j - i; }
    i = j;
  }
  const hex = g.map((x) => x.toString(16));
  return best < 0 ? hex.join(':') : `${hex.slice(0, best).join(':')}::${hex.slice(best + len).join(':')}`;
}

export interface Subnet6 {
  network: bigint;
  last: bigint;
  prefix: number;
  size: bigint;
}

/** "2001:db8:10::/64" (or an address in it with its length) → its range; undefined when not an IPv6 CIDR. */
export function parseCidr6(cidr?: string): Subnet6 | undefined {
  const m = cidr?.trim().match(/^([0-9a-f:]+)\s*\/\s*(\d{1,3})$/i);
  if (!m || Number(m[2]) > 128) return undefined;
  const ip = ip6Num(m[1]);
  if (ip === undefined || ipv6Of(m[1]) !== m[1]) return undefined;
  const prefix = Number(m[2]);
  const host = (B1 << BigInt(128 - prefix)) - B1;
  const network = ip & (ALL6 ^ host);
  return { network, last: network | host, prefix, size: host + B1 };
}

const inSubnet6 = (n: bigint, s: Subnet6) => n >= s.network && n <= s.last;

/** A count that can be astronomically large, for people: "250", "65,536", "plenty (/64)". */
const countText = (n: bigint, prefix?: number) => (n > BigInt(1e9) ? `plenty${prefix !== undefined ? ` (/${prefix})` : ''}` : Number(n).toLocaleString('en-US'));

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
  let best: { v: VlanDef; prefix: number } | undefined;
  if (n === undefined) {
    const n6 = ip6Num(ip);
    if (n6 === undefined) return undefined;
    for (const v of vlans) {
      const s = parseCidr6(v.subnet);
      if (s && inSubnet6(n6, s) && (!best || s.prefix > best.prefix)) best = { v, prefix: s.prefix };
    }
    return best?.v;
  }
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

/** Device IPv6 addresses in the client, as 128-bit numbers (devices with one only). */
export function deviceIps6(p: Project): { ip: string; n: bigint; device: DeviceNode }[] {
  return allDevices(p)
    .map((device) => ({ device, ip: ipv6Of(device.data.ip) }))
    .filter((x): x is { device: DeviceNode; ip: string } => !!x.ip && ip6Num(x.ip) !== undefined)
    .map((x) => ({ ...x, n: ip6Num(x.ip)! }));
}

/** Every device address, IPv4 first (in order), then IPv6 (in order), for the IP addresses list. */
export function deviceAddresses(p: Project): { ip: string; device: DeviceNode; v6: boolean }[] {
  return [
    ...deviceIps(p).sort((a, b) => a.n - b.n).map((x) => ({ ip: x.ip, device: x.device, v6: false })),
    ...deviceIps6(p).sort((a, b) => (a.n < b.n ? -1 : a.n > b.n ? 1 : 0)).map((x) => ({ ip: x.ip, device: x.device, v6: true })),
  ];
}

export interface SubnetUsage {
  vlan: VlanDef;
  subnet?: Subnet;
  /** An IPv6 subnet (then `subnet` is missing; the counts are capped, `freeText` / `sizeText` say them). */
  subnet6?: Subnet6;
  /** Free static addresses and usable addresses in all, for people ("plenty (/64)" for an IPv6 subnet). */
  freeText: string;
  sizeText: string;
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

/**
 * IPv6: the lowest unused address after the network address (the subnet-router anycast) that isn't the gateway, in
 * the DHCP range or used by a device or port; the first 65,536 are looked at (a /64 never runs out).
 */
export function nextFreeIp6(v: VlanDef, taken: Set<bigint>): string | undefined {
  const s = parseCidr6(v.subnet);
  if (!s) return undefined;
  const gw = ip6Num(v.gateway);
  const a = ip6Num(v.dhcpStart), b = ip6Num(v.dhcpEnd);
  const [lo, hi] = a !== undefined && b !== undefined ? (a <= b ? [a, b] : [b, a]) : [undefined, undefined];
  let n = s.network + B1;
  for (let k = 0; k < 65536 && n <= s.last; k++, n += B1) {
    if (lo !== undefined && hi !== undefined && n >= lo && n <= hi) { n = hi; continue; }
    if (n === gw || taken.has(n)) continue;
    return big6ToIp(n);
  }
  return undefined;
}

function subnetUsage6(v: VlanDef, s: Subnet6, ips: { ip: string; n: bigint }[], vlans: VlanDef[], taken: Set<bigint>): SubnetUsage {
  const inside = new Set(ips.filter((x) => inSubnet6(x.n, s) && x.n !== s.network && vlanOfIp(x.ip, vlans) === v).map((x) => x.n));
  const gw = ip6Num(v.gateway);
  if (gw !== undefined && inSubnet6(gw, s)) inside.add(gw);
  const a = ip6Num(v.dhcpStart), b = ip6Num(v.dhcpEnd);
  let pool = B0;
  if (a !== undefined && b !== undefined) {
    const lo = a < b ? a : b, hi = a < b ? b : a;
    const l = lo > s.network ? lo : s.network + B1, h = hi < s.last ? hi : s.last;
    if (h >= l) pool = h - l + B1 - BigInt([...inside].filter((n) => n >= l && n <= h).length);
  }
  const hosts = s.size - B1;
  const free = hosts - BigInt(inside.size) - pool;
  const cap = (n: bigint) => Number(n > BigInt(Number.MAX_SAFE_INTEGER) ? BigInt(Number.MAX_SAFE_INTEGER) : n < B0 ? B0 : n);
  return {
    vlan: v, subnet6: s, used: inside.size, dhcp: cap(pool), free: cap(free),
    freeText: countText(free < B0 ? B0 : free, s.prefix), sizeText: countText(hosts, s.prefix), next: nextFreeIp6(v, taken),
  };
}

export function subnetUsage(p: Project): SubnetUsage[] {
  const vlans = p.vlans ?? [];
  const ips = deviceIps(p);
  const ips6 = deviceIps6(p);
  const taken6 = new Set([
    ...ips6.map((x) => x.n),
    ...allDevices(p).flatMap((d) => Object.values(d.data.ports ?? {}).map((q) => ip6Num(q.ip))).filter((n): n is bigint => n !== undefined),
    ...vlans.map((v) => ip6Num(v.gateway)).filter((n): n is bigint => n !== undefined),
  ]);
  // Next free never suggests an address already written on a port (a firewall's X0, a server's second NIC).
  const portIps = allDevices(p).flatMap((d) => Object.values(d.data.ports ?? {}).map((q) => ipToInt(ipOf(q.ip)))).filter((n): n is number => n !== undefined);
  // Every VLAN's gateway is taken too (a nested subnet's gateway sits inside the outer one).
  const gateways = vlans.map((v) => ipNum(v.gateway)).filter((n): n is number => n !== undefined);
  const taken = new Set([...ips.map((x) => x.n), ...portIps, ...gateways]);
  return vlans.map((v) => {
    const s = parseCidr(v.subnet);
    if (!s) {
      const s6 = parseCidr6(v.subnet);
      return s6 ? subnetUsage6(v, s6, ips6, vlans, taken6) : { vlan: v, used: 0, dhcp: 0, free: 0, freeText: '', sizeText: '' };
    }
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
    const free = Math.max(0, s.hosts - inside.size - dhcp - nestedSize);
    return { vlan: v, subnet: s, used: inside.size, dhcp, free, freeText: free.toLocaleString('en-US'), sizeText: s.hosts.toLocaleString('en-US'), next: nextFreeIp(v, taken, nested) };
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
  const out = ipPlanProblems6(p);
  const vlans = (p.vlans ?? []).filter((v) => parseCidr(v.subnet));
  if (!vlans.length) return out;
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

/** The same checks for IPv6 (only once the plan has an IPv6 subnet): outside the plan, the subnet-router address, in
 * the DHCP range, a gateway or DHCP bound outside its subnet, subnets that overlap. */
function ipPlanProblems6(p: Project): IpProblem[] {
  const vlans = (p.vlans ?? []).filter((v) => parseCidr6(v.subnet));
  if (!vlans.length) return [];
  const out: IpProblem[] = [];
  for (const { device, ip, n } of deviceIps6(p)) {
    const name = device.data.name;
    const v = vlanOfIp(ip, vlans);
    if (!v) {
      // Link-local addresses (fe80::/10) are on every interface and never in a plan.
      if ((n >> BigInt(118)) !== BigInt(0x3fa)) out.push({ deviceId: device.id, severity: 'warning', rule: 'IP outside plan', message: `${name}: ${ip} is not in any subnet of the IP plan` });
      continue;
    }
    const s = parseCidr6(v.subnet)!;
    const label = `VLAN ${v.vlan || '–'} ${v.name}`.trim();
    const a = ip6Num(v.dhcpStart), b = ip6Num(v.dhcpEnd);
    if (n === s.network && s.prefix < 127) out.push({ deviceId: device.id, severity: 'error', rule: 'Network / broadcast IP', message: `${name}: ${ip} is the subnet-router address of ${v.subnet} (${label})` });
    else if (a !== undefined && b !== undefined && n >= (a < b ? a : b) && n <= (a < b ? b : a)) out.push({ deviceId: device.id, severity: 'warning', rule: 'IP in DHCP range', message: `${name}: static IP ${ip} is inside the DHCP range ${v.dhcpStart}–${v.dhcpEnd} of ${label}` });
  }
  for (let i = 0; i < vlans.length; i++) for (let j = i + 1; j < vlans.length; j++) {
    const a = parseCidr6(vlans[i].subnet)!, b = parseCidr6(vlans[j].subnet)!;
    if (a.network <= b.last && b.network <= a.last) out.push({ severity: 'warning', rule: 'Overlapping subnets', message: `${vlans[i].subnet} (VLAN ${vlans[i].vlan} ${vlans[i].name}) overlaps ${vlans[j].subnet} (VLAN ${vlans[j].vlan} ${vlans[j].name})` });
  }
  for (const v of vlans) {
    const s = parseCidr6(v.subnet)!;
    for (const [what, ip] of [['Gateway', v.gateway], ['DHCP start', v.dhcpStart], ['DHCP end', v.dhcpEnd]] as const) {
      const n = ip6Num(ip);
      if (ip?.trim() && (n === undefined || !inSubnet6(n, s))) out.push({ severity: 'warning', rule: 'IP plan', message: `VLAN ${v.vlan} ${v.name}: ${what} ${ip} is not in ${v.subnet}` });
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
