/**
 * Current vs proposed: the same drawing shows the network as it is today, as it will be after the job, or the changes
 * between them (Review → Scenario). What is new is what is Planned (devices) or marked New (cables, or a cable to a
 * planned device); what goes is what is Retired (devices) or marked Remove (cables, or a cable to a retired device).
 * The quote can then cover just the new work: everything that stays counts as already on site.
 */
import { billOfMaterials, onSiteRunsKey, type OnSite, type Stencils } from './bom';
import type { AppNode, CableEdge, Project, Rack } from './types';

export type Scenario = 'current' | 'proposed' | 'changes';
export type Change = 'new' | 'remove';

export const SCENARIOS: { value: Scenario | undefined; label: string; sub: string }[] = [
  { value: undefined, label: 'As drawn', sub: 'Everything, planned equipment dashed' },
  { value: 'current', label: 'Current network', sub: 'As it is today: planned equipment and new cables hidden' },
  { value: 'proposed', label: 'Proposed network', sub: 'After the job: retired equipment and removed cables hidden' },
  { value: 'changes', label: 'Changes', sub: 'Everything: new in green, removed in red' },
];

export const CHANGE_COLOR: Record<Change, string> = { new: '#16a34a', remove: '#dc2626' };

/** A device's change: Planned is new, Retired goes. */
export function deviceChange(n: AppNode | undefined): Change | undefined {
  if (n?.type !== 'device') return undefined;
  return n.data.status === 'planned' ? 'new' : n.data.status === 'retired' ? 'remove' : undefined;
}

/** A cable's change: as marked, else new / removed with a device at either end. */
export function cableChange(e: Pick<CableEdge, 'source' | 'target' | 'data'>, byId: Map<string, AppNode>): Change | undefined {
  const own = e.data?.change;
  if (own === 'new' || own === 'remove') return own;
  const a = deviceChange(byId.get(e.source)), b = deviceChange(byId.get(e.target));
  if (a === 'remove' || b === 'remove') return 'remove';
  if (a === 'new' || b === 'new') return 'new';
  return undefined;
}

/** Whether an item with this change is left out of the scenario's view. */
export const hiddenIn = (s: Scenario | undefined, c: Change | undefined) => (s === 'current' && c === 'new') || (s === 'proposed' && c === 'remove');

/**
 * A rack as the scenario shows it: items the view hides are left out (with the power cords to them), and in Changes
 * each new / going item is named, for its outline and tag. `cableHidden` says which patch cords to leave out.
 */
export function rackInScenario(rack: Rack, byId: Map<string, AppNode>, s: Scenario | undefined): { rack: Rack; changes: Map<string, Change>; cableHidden: (edge: Pick<CableEdge, 'source' | 'target' | 'data'>) => boolean } {
  const changes = new Map<string, Change>();
  if (!s) return { rack, changes, cableHidden: () => false };
  const items = rack.items.filter((it) => {
    const c = it.nodeId ? deviceChange(byId.get(it.nodeId)) : undefined;
    if (c && s === 'changes') changes.set(it.id, c);
    return !hiddenIn(s, c);
  });
  const kept = new Set(items.map((it) => it.id));
  const power = rack.power?.filter((c) => kept.has(c.from) && kept.has(c.to));
  return {
    rack: items.length === rack.items.length && power?.length === rack.power?.length ? rack : { ...rack, items, ...(rack.power ? { power } : {}) },
    changes,
    cableHidden: (e) => hiddenIn(s, cableChange(e, byId)),
  };
}

/**
 * Whether a rack is new: racks have no Status of their own, so a rack is new when it holds devices and every one of
 * them is Planned (a new IDF rack). Its shelves, cable managers, PDUs, blanking panels and cage nuts are new with it.
 * A rack with any device that stays (or that is going), or an empty rack, counts as already on site: an empty rack
 * says nothing about the job, and quoting a rack the client has would over-quote by a whole rack.
 */
export function rackIsNew(r: Rack, byId: Map<string, AppNode>): boolean {
  const devs = r.items.filter((it) => it.kind === 'device' && it.nodeId);
  return devs.length > 0 && devs.every((it) => deviceChange(byId.get(it.nodeId!)) === 'new');
}

/**
 * What the client already has, for the quote: the bill of materials of the equipment, cables and racks that stay
 * (neither new nor going), as "already on site" quantities. Quoting with it prices only the new work. Bulk cable
 * also records how many runs stay, so the labor counts the new runs (not a share of the feet).
 */
export function onSiteFromCurrent(p: Project, stencil: Stencils): OnSite {
  const byId = new Map(p.pages.flatMap((pg) => pg.nodes).map((n) => [n.id, n]));
  const staying: Project = {
    ...p,
    pages: p.pages.map((pg) => ({
      ...pg,
      nodes: pg.nodes.filter((n) => !deviceChange(n)),
      edges: pg.edges.filter((e) => !cableChange(e, byId)),
    })),
    racks: (p.racks ?? []).filter((r) => !rackIsNew(r, byId)).map((r) => ({ ...r, items: r.items.filter((it) => !it.nodeId || !deviceChange(byId.get(it.nodeId))) })),
  };
  const out: OnSite = {};
  for (const s of billOfMaterials(staying, stencil).sections) {
    for (const r of s.rows) {
      out[r.key] = (typeof out[r.key] === 'number' ? (out[r.key] as number) : 0) + r.qty;
      if (r.runs !== undefined) out[onSiteRunsKey(r.key)] = r.runs;
    }
  }
  return out;
}
