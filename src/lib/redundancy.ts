/**
 * What finished network drawings show about links beyond "a cable": how fast it is (line weight), which cables are
 * bundled into one logical link (LAG / port-channel: an oval across them), and which devices work as one (HA pairs,
 * stacks, clusters: a dashed outline round them). Pure functions over a page's devices and cables.
 */
import { edgeRole } from './cableRole';
import type { AppNode, CableEdge, DeviceNode, StencilDef } from './types';

export const SPEEDS = ['100M', '1G', '2.5G', '5G', '10G', '25G', '40G', '100G'] as const;
export type LinkSpeed = (typeof SPEEDS)[number];

/** Line weight (px) for a link speed: faster links are drawn heavier. */
export const SPEED_WIDTH: Record<LinkSpeed, number> = { '100M': 1.5, '1G': 2, '2.5G': 2.5, '5G': 2.8, '10G': 3.6, '25G': 4.2, '40G': 4.8, '100G': 5.6 };

/** "10 Gbps", "10g", "SFP+ 10G" … → "10G"; undefined when it names no speed. */
export function parseSpeed(v?: string): LinkSpeed | undefined {
  if (!v) return undefined;
  const m = v.replace(/\s+/g, '').match(/(100|40|25|10|5|2\.5|1)(?:g|gb|gbe|gbps|gig)|(100)m(?:b|bps)?/i);
  if (!m) return undefined;
  if (m[2]) return '100M';
  return `${m[1]}G` as LinkSpeed;
}

const speedRank = (s: LinkSpeed) => SPEEDS.indexOf(s);

/** A port's speed: what was written on it, else what its name or its device's name says about it. */
function portSpeed(d: DeviceNode | undefined, st: StencilDef | undefined, port?: string | null): LinkSpeed | undefined {
  if (!d || !port) return undefined;
  const written = parseSpeed(d.data.ports?.[port]?.speed);
  if (written) return written;
  const def = st?.ports.find((p) => p.id === port);
  const label = `${def?.label ?? ''} ${port}`;
  const named = parseSpeed(label);
  if (named) return named;
  if (/qsfp28/i.test(label)) return '100G';
  if (/qsfp/i.test(label)) return '40G';
  if (/sfp28/i.test(label)) return '25G';
  if (/sfp\+/i.test(label)) return '10G';
  // A plain "SFP 1" on a shape whose name says its SFP ports are SFP+ / SFP28.
  if (def?.kind === 'sfp' && st) {
    if (/sfp28/i.test(st.name)) return '25G';
    if (/sfp\+|10g/i.test(st.name)) return '10G';
  }
  return undefined;
}

/** A cable's speed: set on the cable, else the slower of its two ports' speeds when known. */
export function linkSpeed(e: Pick<CableEdge, 'source' | 'target' | 'sourceHandle' | 'targetHandle' | 'data'>, byId: Map<string, AppNode>, stencil: (id: string) => StencilDef | undefined): LinkSpeed | undefined {
  const own = parseSpeed(e.data?.speed as string | undefined);
  if (own) return own;
  const end = (id: string, h?: string | null) => {
    const n = byId.get(id);
    return n?.type === 'device' ? portSpeed(n, stencil(n.data.stencilId), h) : undefined;
  };
  const a = end(e.source, e.sourceHandle), b = end(e.target, e.targetHandle);
  if (a && b) return speedRank(a) <= speedRank(b) ? a : b;
  return a ?? b;
}

const MGMT = /mgmt|manage|idrac|ilo\b|ipmi|bmc|console|oob|cimc|xclarity/i;
const isMgmtPort = (d: AppNode | undefined, st: StencilDef | undefined, port?: string | null) => {
  if (!port || d?.type !== 'device') return false;
  const def = st?.ports.find((p) => p.id === port);
  return MGMT.test(`${port} ${def?.label ?? ''} ${d.data.ports?.[port]?.label ?? ''}`) || def?.kind === 'console' || def?.kind === 'power';
};

export interface Bundle { key: string; edges: string[]; ends: [string, string]; label: string }

/**
 * Link bundles: two or more data cables between the same two devices (management, console and power ports aside):
 * drawn as one logical link with an oval across them, "LAG 2× 10G".
 */
export function linkBundles(nodes: AppNode[], edges: CableEdge[], stencil: (id: string) => StencilDef | undefined): Bundle[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const groups = new Map<string, CableEdge[]>();
  for (const e of edges) {
    if (e.source === e.target) continue;
    const a = byId.get(e.source), b = byId.get(e.target);
    if (a?.type !== 'device' || b?.type !== 'device') continue;
    if (['Console', 'USB', 'Line', 'Wireless', 'Bluetooth', 'VPN'].includes(String(e.data?.cable))) continue;
    if (isMgmtPort(a, stencil(a.data.stencilId), e.sourceHandle) || isMgmtPort(b, stencil(b.data.stencilId), e.targetHandle)) continue;
    const key = [e.source, e.target].sort().join('|');
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  const out: Bundle[] = [];
  for (const [key, list] of groups) {
    if (list.length < 2) continue;
    const speeds = [...new Set(list.map((e) => linkSpeed(e, byId, stencil)).filter(Boolean))];
    out.push({ key, edges: list.map((e) => e.id), ends: key.split('|') as [string, string], label: `LAG ${list.length}×${speeds.length === 1 ? ` ${speeds[0]}` : ''}` });
  }
  return out;
}

type Box = { x: number; y: number; w: number; h: number };

/**
 * The outline round a group's members (padded), or null when they don't sit together: fewer than two of them drawn,
 * or another device's middle inside it. The canvas, the legend and the exports all use this, so they agree.
 */
export function groupOutline(members: string[], boxes: Map<string, Box>, pad = 16): Box | null {
  const bs = members.map((m) => boxes.get(m)).filter((b): b is Box => !!b);
  if (bs.length < 2) return null;
  const x = Math.min(...bs.map((b) => b.x)) - pad, y = Math.min(...bs.map((b) => b.y)) - pad;
  const w = Math.max(...bs.map((b) => b.x + b.w)) + pad - x, h = Math.max(...bs.map((b) => b.y + b.h)) + pad - y;
  for (const [id, b] of boxes) {
    if (members.includes(id)) continue;
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    if (cx > x && cx < x + w && cy > y && cy < y + h) return null;
  }
  return { x, y, w, h };
}

export type GroupKind = 'ha' | 'stack' | 'cluster';
export const GROUP_LABEL: Record<GroupKind, string> = { ha: 'HA pair', stack: 'Stack', cluster: 'Cluster' };
export interface RedundancyGroup { id: string; kind: GroupKind; members: string[]; label?: string; auto?: boolean }

const PAIR_LINK = /\b(ha|sync|heartbeat|stack(ing)?|vpc|mlag|peer|isl|interconnect|vsx|irf|vss)\b/i;

/**
 * Devices that work as one: the groups marked by hand on the page, plus pairs found from the cable joining two
 * devices of the same kind when its ports or label say so ("HA", "sync", "stack", "vPC", "MLAG", "peer link"…).
 * Firewalls and routers make an HA pair, switches a stack, servers a cluster. Linked pairs chain (a 3-switch stack).
 */
export function redundancyGroups(nodes: AppNode[], edges: CableEdge[], stencil: (id: string) => StencilDef | undefined, manual: RedundancyGroup[] = []): RedundancyGroup[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const taken = new Set(manual.flatMap((g) => g.members));
  const link = new Map<string, Set<string>>();
  for (const e of edges) {
    const a = byId.get(e.source), b = byId.get(e.target);
    if (a?.type !== 'device' || b?.type !== 'device' || a.id === b.id || taken.has(a.id) || taken.has(b.id)) continue;
    const sa = stencil(a.data.stencilId), sb = stencil(b.data.stencilId);
    if (!sa || !sb || sa.category !== sb.category) continue;
    const words = [e.sourceHandle, e.targetHandle, e.data?.label, e.data?.role, sa.ports.find((p) => p.id === e.sourceHandle)?.label, sb.ports.find((p) => p.id === e.targetHandle)?.label].filter(Boolean).join(' ');
    const role = e.data?.role && e.data.role !== 'none' ? e.data.role : edgeRole(nodes, e, stencil);
    if (!PAIR_LINK.test(words) && role !== 'stack' && role !== 'ha') continue;
    link.set(a.id, (link.get(a.id) ?? new Set()).add(b.id));
    link.set(b.id, (link.get(b.id) ?? new Set()).add(a.id));
  }
  const auto: RedundancyGroup[] = [];
  const seen = new Set<string>();
  for (const id of link.keys()) {
    if (seen.has(id)) continue;
    const members: string[] = [];
    const stack = [id];
    seen.add(id);
    while (stack.length) {
      const v = stack.pop()!;
      members.push(v);
      for (const w of link.get(v) ?? []) if (!seen.has(w)) { seen.add(w); stack.push(w); }
    }
    const st = stencil((byId.get(id) as DeviceNode).data.stencilId);
    const kind: GroupKind = st?.category === 'Firewalls' || st?.category === 'WAN' ? 'ha' : st?.category === 'Servers' ? 'cluster' : 'stack';
    auto.push({ id: `auto:${[...members].sort().join('+')}`, kind, members: members.sort(), auto: true });
  }
  const present = (g: RedundancyGroup) => g.members.filter((m) => byId.get(m)?.type === 'device').length >= 2;
  return [...manual.filter(present), ...auto];
}
