/**
 * Focus on one network (View → Focus): what is on a VLAN or subnet, so the rest of the page can fade. A cable is on
 * it when its VLAN field carries it ("20", "10,20,30", "10-30", "trunk" / "all") or a port at either end does; a
 * device is on it when its IP is in the subnet, a port of it is on the VLAN, or a focused cable plugs into it.
 * View only: nothing is saved.
 */
import { vlanOfIp, type VlanDef } from './ipam';
import { vlansInUse } from './ipam';
import type { AppNode, CableEdge, Project } from './types';

export interface FocusOption {
  /** "vlan:20" or "net:<VlanDef id>" for a subnet without a VLAN number. */
  key: string;
  label: string;
  vlan?: string;
  def?: VlanDef;
}

/** The networks to focus on: the IP plan's, then VLAN numbers used on cables and ports but not in the plan. */
export function focusOptions(p: Project): FocusOption[] {
  const plan = p.vlans ?? [];
  const out: FocusOption[] = [];
  const seen = new Set<string>();
  for (const v of plan) {
    const n = v.vlan.trim();
    if (n) {
      if (seen.has(n)) continue;
      seen.add(n);
      out.push({ key: `vlan:${n}`, label: `VLAN ${n}${v.name ? ` ${v.name}` : ''}${v.subnet ? ` (${v.subnet})` : ''}`, vlan: n, def: v });
    } else if (v.subnet) {
      out.push({ key: `net:${v.id}`, label: `${v.name || 'Subnet'} (${v.subnet})`, def: v });
    }
  }
  for (const n of vlansInUse(p)) if (!seen.has(n)) { seen.add(n); out.push({ key: `vlan:${n}`, label: `VLAN ${n}`, vlan: n }); }
  return out.sort((a, b) => (Number(a.vlan ?? Infinity) - Number(b.vlan ?? Infinity)) || a.label.localeCompare(b.label));
}

/** Whether a VLAN field ("20", "10,20", "10-30", "trunk", "all") carries VLAN `n`. */
export function carries(field: string | undefined, n: string): boolean {
  if (!field || !n) return false;
  const num = Number(n);
  for (const raw of field.split(/[,;\s]+/)) {
    const t = raw.trim().toLowerCase();
    if (!t) continue;
    if (t === 'all' || t === 'trunk' || t === 'any') return true;
    const r = /^(\d+)-(\d+)$/.exec(t);
    if (r ? num >= Math.min(+r[1], +r[2]) && num <= Math.max(+r[1], +r[2]) : t === n) return true;
  }
  return false;
}

/** The devices and cables of one page that are on a network. */
export function focusSet(nodes: AppNode[], edges: CableEdge[], opt: FocusOption, plan: VlanDef[]): { nodes: Set<string>; edges: Set<string> } {
  const inNodes = new Set<string>();
  const inEdges = new Set<string>();
  const port = (nodeId: string, handle?: string | null) => {
    const n = nodes.find((x) => x.id === nodeId);
    return n?.type === 'device' && handle ? n.data.ports?.[handle] : undefined;
  };
  if (opt.vlan) {
    for (const e of edges) {
      if (carries(e.data?.vlan, opt.vlan) || carries(port(e.source, e.sourceHandle)?.vlan, opt.vlan) || carries(port(e.target, e.targetHandle)?.vlan, opt.vlan)) {
        inEdges.add(e.id);
        inNodes.add(e.source);
        inNodes.add(e.target);
      }
    }
  }
  for (const n of nodes) {
    if (n.type !== 'device') continue;
    if (opt.vlan && Object.values(n.data.ports ?? {}).some((pd) => carries(pd.vlan, opt.vlan!))) inNodes.add(n.id);
    if (opt.def?.subnet && vlanOfIp(n.data.ip, plan)?.id === opt.def.id) inNodes.add(n.id);
  }
  return { nodes: inNodes, edges: inEdges };
}

/** CSS that fades everything on the canvas except the focused items (ids are quoted for the attribute selector). */
export function focusCss(set: { nodes: Set<string>; edges: Set<string> }): string {
  const q = (s: string) => JSON.stringify(s);
  const keep = [
    '.react-flow__node-zone', '.react-flow__node-backdrop',
    ...[...set.nodes].map((id) => `.react-flow__node[data-id=${q(id)}]`),
    ...[...set.edges].flatMap((id) => [`.react-flow__edge[data-id=${q(id)}]`, `[data-edge-label=${q(id)}]`]),
  ].map((s) => `body:not(.nc-exporting) .react-flow ${s}`);
  return [
    // Not while a page is captured for a report or picture: exports always show everything.
    ['.react-flow__node', '.react-flow__edge', '.react-flow__edgelabel-renderer > *'].map((s) => `body:not(.nc-exporting) .react-flow ${s}`).join(', ') + ' { opacity: 0.12; transition: opacity 0.15s; }',
    keep.length ? `${keep.join(',\n')} { opacity: 1; }` : '',
  ].join('\n');
}
