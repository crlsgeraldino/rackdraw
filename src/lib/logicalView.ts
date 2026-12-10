/**
 * The logical (Layer 3) view of a client: its networks rather than its cabling. A "Logical network" page draws
 * itself from the client's data every time (nothing is copied, so it is never out of date and nothing is counted
 * twice): the Internet at the top, the firewalls / routers below it, and each VLAN / subnet from Data → IP Plan as a
 * box with its VLAN, name, CIDR, gateway and DHCP range listing the devices in it, the networks grouped into zones
 * (Internet edge, DMZ, servers, LAN, voice, management, IoT, guest). Pure functions: model, then layout.
 */
import { allDevices } from './project';
import { ipOf, ipToInt, intToIp, parseCidr, vlanOfIp, type VlanDef } from './ipam';
import { isRackOnly } from './rackOnly';
import type { DataFlow, Scope } from './compliance';
import type { DeviceNode, Project, StencilDef } from './types';

export type ZoneKind = 'edge' | 'dmz' | 'servers' | 'lan' | 'voice' | 'mgmt' | 'iot' | 'guest';

/** Zones in the order they are drawn, with their colours (light fill, strong header). */
export const ZONES: { id: ZoneKind; label: string; color: string }[] = [
  { id: 'dmz', label: 'DMZ', color: '#dc2626' },
  { id: 'servers', label: 'Servers', color: '#7c3aed' },
  { id: 'lan', label: 'LAN', color: '#2563eb' },
  { id: 'voice', label: 'Voice', color: '#0891b2' },
  { id: 'mgmt', label: 'Management', color: '#475569' },
  { id: 'iot', label: 'IoT & cameras', color: '#ca8a04' },
  { id: 'guest', label: 'Guest', color: '#16a34a' },
  { id: 'edge', label: 'Internet edge', color: '#ea580c' },
];
export const zoneOf = (id?: string) => ZONES.find((z) => z.id === id) ?? ZONES.find((z) => z.id === 'lan')!;

/** A VLAN's zone: the one set in the IP Plan, else guessed from its name. */
export function guessZone(v: Pick<VlanDef, 'name' | 'vlan'> & { zone?: string }): ZoneKind {
  if (v.zone && ZONES.some((z) => z.id === v.zone)) return v.zone as ZoneKind;
  const n = v.name.toLowerCase();
  if (/guest|visitor|public|hotspot/.test(n)) return 'guest';
  if (/dmz|perimeter|public.?serv/.test(n)) return 'dmz';
  if (/mgmt|manage|infra|oob|admin|network dev/.test(n)) return 'mgmt';
  if (/voice|voip|phone|sip/.test(n)) return 'voice';
  if (/cam|cctv|security|iot|building|bms|hvac|access.?control|printer/.test(n)) return 'iot';
  if (/server|data ?center|storage|san|backup/.test(n)) return 'servers';
  if (/wan|isp|internet|outside|transit/.test(n)) return 'edge';
  return 'lan';
}

export interface LvMember { id: string; name: string; ip?: string; stencilId: string }
export interface LvSubnet {
  key: string;
  vlan: string;
  name: string;
  cidr?: string;
  gateway?: string;
  dhcp?: string;
  color: string;
  zone: ZoneKind;
  members: LvMember[];
  /** Worked out from device IPs (no IP Plan entry). */
  inferred?: boolean;
  /** Compliance scope (Data → Compliance). */
  scope?: Scope;
}
export interface LvRouter { id: string; name: string; ip?: string; stencilId: string; links: { subnet: string; ip?: string }[] }
export interface LvModel {
  /** ISP side, top first: the Internet cloud, then the modem / ONT. */
  internet: LvMember[];
  routers: LvRouter[];
  subnets: LvSubnet[];
}

const PRIVATE = [parseCidr('10.0.0.0/8')!, parseCidr('172.16.0.0/12')!, parseCidr('192.168.0.0/16')!];
const isPrivate = (n: number) => PRIVATE.some((s) => n >= s.network && n <= s.broadcast);
const lastOctet = (ip?: string) => (ip ? `.${ip.split('.').pop()}` : undefined);
const PALETTE = ['#2563eb', '#16a34a', '#d97706', '#9333ea', '#0891b2', '#dc2626', '#4f46e5', '#65a30d'];

const isInternetSide = (d: DeviceNode, st?: StencilDef) =>
  d.data.stencilId === 'internet' || d.data.stencilId === 'modem' || (st?.category === 'WAN' && /isp|modem|ont|internet|carrier|cloud/i.test(`${st.name} ${d.data.name}`));
const isRouterShape = (st?: StencilDef) => !!st && (st.category === 'Firewalls' || (st.category === 'WAN' && !/isp|modem|ont|internet|cloud|carrier/i.test(st.name)));

/** The client's networks, routers and ISP side, from the IP Plan and the devices' IPs, ports and cables. */
export function logicalModel(p: Project, stencil: (id: string) => StencilDef | undefined): LvModel {
  const devices = allDevices(p);
  // VLAN numbers each device is on through its cables: a VLAN on the cable, or on the switch port at its other end.
  const cableVlans = new Map<string, Set<string>>();
  const byId = new Map(devices.map((d) => [d.id, d]));
  for (const pg of p.pages) for (const e of pg.edges) {
    for (const [me, other, otherPort] of [[e.source, e.target, e.targetHandle], [e.target, e.source, e.sourceHandle]] as const) {
      const v = e.data?.vlan || (otherPort ? byId.get(other)?.data.ports?.[otherPort]?.vlan : undefined);
      if (v) cableVlans.set(me, (cableVlans.get(me) ?? new Set()).add(String(v).trim()));
    }
  }

  // Networks: the IP Plan's; without one, each private /24 the devices' IPs fall in.
  let plan: (VlanDef & { inferred?: boolean })[] = (p.vlans ?? []).filter((v) => v.subnet || v.vlan);
  if (!plan.length) {
    const nets = new Map<number, string>();
    for (const d of devices) {
      const n = ipToInt(ipOf(d.data.ip));
      if (n !== undefined && isPrivate(n)) nets.set((n & 0xffffff00) >>> 0, `${intToIp((n & 0xffffff00) >>> 0)}/24`);
    }
    plan = [...nets.entries()].sort((a, b) => a[0] - b[0]).map(([, cidr], i) => ({ id: `auto${i}`, vlan: '', name: cidr, subnet: cidr, inferred: true }));
  }
  const subnets: LvSubnet[] = plan.map((v, i) => ({
    key: v.id, vlan: v.vlan, name: v.name || (v.vlan ? `VLAN ${v.vlan}` : v.subnet ?? 'Network'), cidr: v.subnet, gateway: v.gateway,
    dhcp: v.dhcpStart && v.dhcpEnd ? `${lastOctet(v.dhcpStart)}–${lastOctet(v.dhcpEnd)}` : undefined,
    // The VLAN's own colour (Design → Cables by VLAN), else its zone's, so the box matches the band it sits in.
    color: v.color ?? (v.inferred ? PALETTE[i % PALETTE.length] : zoneOf(guessZone(v)).color), zone: guessZone(v), members: [], inferred: v.inferred, scope: v.scope,
  }));
  const subnetOfVlan = (n: string) => subnets.find((s) => s.vlan && s.vlan === n);

  const internet: LvMember[] = [];
  const routers: LvRouter[] = [];
  const gateways = new Map(plan.filter((v) => v.gateway).map((v) => [ipOf(v.gateway)!, v.id]));
  for (const d of devices) {
    const st = stencil(d.data.stencilId);
    const ip = ipOf(d.data.ip);
    const m: LvMember = { id: d.id, name: d.data.name, ip, stencilId: d.data.stencilId };
    if (isInternetSide(d, st)) { internet.push(m); continue; }
    if (isRouterShape(st) || (ip && gateways.has(ip))) { routers.push({ ...m, links: [] }); continue; }
    if (isRackOnly(d) && !ip) continue;
    const home = (ip ? subnets.find((s) => s.key === vlanOfIp(ip, plan)?.id) : undefined)
      ?? (() => { const vs = [...(cableVlans.get(d.id) ?? [])]; return vs.length === 1 ? subnetOfVlan(vs[0]) : undefined; })();
    home?.members.push(m);
  }
  internet.sort((a, b) => (a.stencilId === 'internet' ? -1 : 0) - (b.stencilId === 'internet' ? -1 : 0));
  for (const s of subnets) s.members.sort((a, b) => (ipToInt(a.ip) ?? Infinity) - (ipToInt(b.ip) ?? Infinity) || a.name.localeCompare(b.name));

  // Which router serves each network: the one whose IP is its gateway, or that has an IP in it; with only one
  // router, it serves them all (the usual small office: the firewall is every VLAN's gateway).
  for (const s of subnets) {
    const gw = ipOf(s.gateway);
    const net = parseCidr(s.cidr);
    const r = routers.find((x) => x.ip && x.ip === gw)
      ?? routers.find((x) => { const n = ipToInt(x.ip); return n !== undefined && !!net && n >= net.network && n <= net.broadcast; })
      ?? (routers.length === 1 ? routers[0] : undefined);
    r?.links.push({ subnet: s.key, ip: gw });
  }
  return { internet, routers, subnets };
}

export interface LvBox { x: number; y: number; w: number; h: number }
export interface LvLayout {
  zones: { id: string; label: string; color: string; box: LvBox }[];
  subnets: { key: string; box: LvBox }[];
  devices: { id: string; role: 'internet' | 'router'; box: LvBox }[];
  links: { id: string; from: string; to: string; label?: string; color: string }[];
  /** Outside parties the data flows to or from ("Payment processor"). */
  externals: { name: string; box: LvBox }[];
  /** Data flows, numbered, between canvas items (Data → Compliance). */
  flows: { id: string; n: number; from: string; to: string; encrypted?: boolean }[];
  /** Where the data-flow table goes (under everything), when there are flows. */
  flowTable?: LvBox;
}

/**
 * The Logical page item a data-flow end is drawn at: an outside party, a network, the ISP side or a router, or a
 * device's network (a device stands for the network it is in). Undefined when the end is blank or not on the page
 * (a device with no IP or network, a patch panel…), so the flow can't be drawn; Check Diagram says so.
 */
export function flowItem(m: LvModel, ref: string): string | undefined {
  if (ref.startsWith('ext:')) return ref.length > 4 ? `lv:ext:${ref.slice(4)}` : undefined;
  if (ref.startsWith('net:')) return m.subnets.some((x) => x.key === ref.slice(4)) ? `lv:net:${ref.slice(4)}` : undefined;
  if (ref.startsWith('dev:')) {
    const id = ref.slice(4);
    if (m.internet.some((d) => d.id === id) || m.routers.some((d) => d.id === id)) return `lv:dev:${id}`;
    const home = m.subnets.find((x) => x.members.some((d) => d.id === id));
    return home ? `lv:net:${home.key}` : undefined;
  }
  return undefined;
}

export const LV = { subnetW: 250, header: 68, row: 22, maxRows: 10, deviceW: 150, deviceH: 96, gap: 28, zonePad: 18, zoneHead: 30 };

/** Height of a network's box for its members (at most `maxRows` listed, then "+ n more"). */
export const subnetHeight = (s: LvSubnet) => LV.header + Math.max(1, Math.min(s.members.length, LV.maxRows) + (s.members.length > LV.maxRows ? 1 : 0)) * LV.row + 12;

/**
 * Where everything goes: the ISP side stacked at the top, the routers in a row below it, then the zones side by side
 * (wrapping at `maxWidth`), each holding its networks in a row. `moved` holds positions the user dragged things to.
 */
export function logicalLayout(m: LvModel, moved: Record<string, { x: number; y: number }> = {}, maxWidth = 2600, dataFlows: DataFlow[] = []): LvLayout {
  const out: LvLayout = { zones: [], subnets: [], devices: [], links: [], externals: [], flows: [] };
  // Zones and their networks, measured first so the routers can be centred over them.
  const groups = ZONES.map((z) => ({ z, nets: m.subnets.filter((s) => s.zone === z.id) })).filter((g) => g.nets.length);
  const sized = groups.map((g) => {
    const w = g.nets.length * LV.subnetW + (g.nets.length - 1) * LV.gap + 2 * LV.zonePad;
    const h = Math.max(...g.nets.map(subnetHeight)) + LV.zoneHead + 2 * LV.zonePad;
    return { ...g, w, h };
  });
  const rows: (typeof sized)[] = [];
  let line: typeof sized = [], lw = 0;
  for (const g of sized) {
    if (line.length && lw + LV.gap + g.w > maxWidth) { rows.push(line); line = []; lw = 0; }
    lw += (line.length ? LV.gap * 2 : 0) + g.w;
    line.push(g);
  }
  if (line.length) rows.push(line);
  const rowW = (r: typeof sized) => r.reduce((s, g) => s + g.w, 0) + LV.gap * 2 * (r.length - 1);
  const width = Math.max(rows.length ? Math.max(...rows.map(rowW)) : 0, m.routers.length * (LV.deviceW + LV.gap), LV.deviceW);
  // Laid out from a margin in from the page corner (content right on the edge would grow the page by a sheet).
  const M = 60;
  const at = (key: string, p: { x: number; y: number }) => moved[key] ?? { x: p.x + M, y: p.y + M };

  let y = 0;
  for (const d of m.internet) {
    const key = `lv:dev:${d.id}`;
    out.devices.push({ id: d.id, role: 'internet', box: { ...at(key, { x: width / 2 - LV.deviceW / 2, y }), w: LV.deviceW, h: LV.deviceH } });
    y += LV.deviceH + 40;
  }
  const rw = m.routers.length * LV.deviceW + Math.max(0, m.routers.length - 1) * LV.gap * 2;
  m.routers.forEach((r, i) => {
    const key = `lv:dev:${r.id}`;
    out.devices.push({ id: r.id, role: 'router', box: { ...at(key, { x: width / 2 - rw / 2 + i * (LV.deviceW + LV.gap * 2), y }), w: LV.deviceW, h: LV.deviceH } });
  });
  if (m.routers.length) y += LV.deviceH + 70;
  for (const r of rows) {
    let x = width / 2 - rowW(r) / 2;
    const h = Math.max(...r.map((g) => g.h));
    for (const g of r) {
      const zkey = `lv:zone:${g.z.id}`;
      const zp = at(zkey, { x, y });
      out.zones.push({ id: g.z.id, label: g.z.label, color: g.z.color, box: { ...zp, w: g.w, h: g.h } });
      g.nets.forEach((s, i) => {
        const key = `lv:net:${s.key}`;
        out.subnets.push({ key: s.key, box: { ...(moved[key] ?? { x: zp.x + LV.zonePad + i * (LV.subnetW + LV.gap), y: zp.y + LV.zoneHead + LV.zonePad }), w: LV.subnetW, h: subnetHeight(s) } });
      });
      x += g.w + LV.gap * 2;
    }
    y += h + LV.gap * 2;
  }

  // Outside parties, to the right of the ISP side; the data flows between canvas items; their table below.
  const extNames = [...new Set(dataFlows.flatMap((f) => [f.from, f.to]).filter((r) => r.startsWith('ext:')).map((r) => r.slice(4)))];
  extNames.forEach((name, i) => {
    out.externals.push({ name, box: { ...at(`lv:ext:${name}`, { x: width / 2 + LV.deviceW + 80 + i * (LV.deviceW + LV.gap), y: 0 }), w: LV.deviceW, h: 64 } });
  });
  const itemOf = (ref: string) => flowItem(m, ref);
  dataFlows.forEach((f, i) => {
    const from = itemOf(f.from), to = itemOf(f.to);
    if (from && to && from !== to) out.flows.push({ id: `lv:f:${f.id}`, n: i + 1, from, to, encrypted: f.encrypted });
  });
  if (dataFlows.length) out.flowTable = { ...at('lv:flows', { x: 0, y }), w: Math.max(560, Math.min(width, 900)), h: 40 + dataFlows.length * 22 };

  // ISP chain, router uplinks, and each router's link to the networks it is the gateway of.
  for (let i = 1; i < m.internet.length; i++) out.links.push({ id: `lv:l:i${i}`, from: `lv:dev:${m.internet[i - 1].id}`, to: `lv:dev:${m.internet[i].id}`, color: '#ea580c' });
  const top = m.internet[m.internet.length - 1];
  for (const r of m.routers) {
    if (top) out.links.push({ id: `lv:l:w:${r.id}`, from: `lv:dev:${top.id}`, to: `lv:dev:${r.id}`, color: '#ea580c', label: 'WAN' });
    for (const l of r.links) {
      const s = m.subnets.find((x) => x.key === l.subnet)!;
      // The gateway address is in the network's header, so the link itself carries no label (they stacked up).
      // One neutral colour: the links leave the router together and share a line, like a distribution bus.
      if (s) out.links.push({ id: `lv:l:${r.id}:${l.subnet}`, from: `lv:dev:${r.id}`, to: `lv:net:${l.subnet}`, color: '#334155' });
    }
  }
  return out;
}
