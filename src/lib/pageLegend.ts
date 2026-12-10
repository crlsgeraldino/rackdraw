/**
 * The legend of one page, from what is actually drawn on it: every line style used (cable types, or VLAN colours when
 * cables are coloured by VLAN), device colours in use, planned equipment, and on a Logical network page its zones and
 * link kinds. A finished drawing's legend explains every colour and line style on the sheet, and nothing else.
 */
import { displayColors } from './display';
import { DEFAULT_DISPLAY } from './display';
import { drawingCables } from './rackOnly';
import { logicalModel, zoneOf } from './logicalView';
import { GROUP_LABEL, groupOutline, linkBundles, linkSpeed, redundancyGroups, SPEED_WIDTH, SPEEDS, type LinkSpeed } from './redundancy';
import { nodeBox } from './logicalIcon';
import { CHANGE_COLOR } from './scenario';
import { FRAMEWORKS, SCOPE_STYLE } from './compliance';
import { CABLE_STYLES, type CableType, type DeviceNode, type Page, type Project, type StencilDef } from './types';

export interface LegendItem {
  label: string;
  color: string;
  /**
   * How the swatch is drawn: a line (cables, links), a filled square (colours), a dashed outline (planned), a dashed
   * rounded box (HA pair / stack), or an oval across lines (link bundle).
   */
  kind: 'line' | 'swatch' | 'outline' | 'group' | 'ring';
  dash?: string;
  width?: number;
}
export interface LegendGroup { title: string; items: LegendItem[] }

/**
 * The page as drawn: items on hidden layers (Data → Layers) aren't on it, nor, in print and exports (`print`), items on
 * layers that don't print. A cable to a device that isn't drawn isn't drawn either.
 */
export function drawnPage(p: Project, page: Page, o: { print?: boolean } = {}): Page {
  const off = new Set((p.layers ?? []).filter((l) => !l.visible || (o.print && l.print === false)).map((l) => l.id));
  if (!off.size) return page;
  const layerOf = (n: Page['nodes'][number]) => (n.type === 'device' || n.type === 'shape' || n.type === 'measure' ? n.data.layer : undefined);
  const nodes = page.nodes.filter((n) => { const l = layerOf(n); return !l || !off.has(l); });
  const kept = new Set(nodes.map((n) => n.id));
  const edges = page.edges.filter((e) => !(e.data?.layer && off.has(e.data.layer)) && kept.has(e.source) && kept.has(e.target));
  return { ...page, nodes, edges };
}

export function pageLegend(p: Project, shown: Page, stencil: (id: string) => StencilDef | undefined, o: { print?: boolean } = {}): LegendGroup[] {
  const page = drawnPage(p, shown, o);
  const s = p.display ?? DEFAULT_DISPLAY;
  const colors = displayColors(p);
  const groups: LegendGroup[] = [];

  if (page.kind === 'logical') {
    const m = logicalModel(p, stencil);
    const zones = [...new Set(m.subnets.map((x) => x.zone))].map(zoneOf);
    if (zones.length) groups.push({ title: 'Zones', items: zones.map((z) => ({ label: z.label, color: z.color, kind: 'swatch' as const })) });
    const links: LegendItem[] = [];
    if (m.internet.length && m.routers.length) links.push({ label: 'Internet / WAN', color: '#ea580c', kind: 'line', width: 2.5 });
    if (m.routers.some((r) => r.links.length)) links.push({ label: 'Gateway for the network', color: '#334155', kind: 'line', width: 2.5 });
    if (links.length) groups.push({ title: 'Links', items: links });
    // Data → Compliance: the scopes used, and the data flows.
    const c = p.compliance;
    if (c) {
      const used = new Set(m.subnets.map((x) => x.scope).filter(Boolean));
      const items: LegendItem[] = (['in', 'connected', 'out'] as const).filter((k) => used.has(k))
        .map((k) => ({ label: k === 'in' ? `In scope: ${FRAMEWORKS[c.framework].scope}${c.framework === 'custom' && c.name ? ` (${c.name})` : ''}` : SCOPE_STYLE[k].label, color: SCOPE_STYLE[k].color, kind: 'swatch' as const }));
      if (c.flows?.length) items.push({ label: 'Data flow (numbered)', color: '#7c3aed', kind: 'line', width: 2.2 });
      if (c.flows?.some((f) => f.encrypted === false)) items.push({ label: 'Data flow, not encrypted', color: '#dc2626', kind: 'line', width: 2.2, dash: '7 4' });
      if (items.length) groups.push({ title: FRAMEWORKS[c.framework].label === 'Custom' ? 'Compliance' : FRAMEWORKS[c.framework].label, items });
    }
    return groups;
  }

  const devices = page.nodes.filter((n): n is DeviceNode => n.type === 'device' && n.data.showOn !== 'rack');
  // Device colours in use on this page.
  if (colors.deviceTitle && devices.length) {
    // Matched by value, not by colour: a value that isn't on this page is never listed.
    const used = new Set(devices.map((n) => colors.deviceLabel(n)).filter(Boolean));
    const items = colors.deviceLegend.filter((i) => used.has(i.label)).map((i) => ({ label: i.label, color: i.color, kind: (i.dashed ? 'outline' : 'swatch') as LegendItem['kind'] }));
    if (items.length) groups.push({ title: colors.deviceTitle, items });
  }
  // Cables as drawn (runs through rack-only panels count once).
  const d = drawingCables(page.nodes, page.edges, stencil);
  const edges = [...page.edges.filter((e) => !d.hidden.has(e.id)), ...d.via];
  if (edges.length) {
    if (s.cableColor === 'vlan') {
      // By VLAN (a cable given its own colour doesn't show its VLAN's colour, so it doesn't count).
      const used = new Set(edges.filter((e) => !e.data?.color).map((e) => colors.cableLabel(e.data)).filter(Boolean));
      const items = colors.cableLegend.filter((i) => used.has(i.label)).map((i) => ({ label: i.label, color: i.color, kind: 'line' as const, width: 2.5 }));
      if (items.length) groups.push({ title: 'VLAN', items });
    } else {
      const used = new Set(edges.map((e) => (e.data?.cable ?? 'Cat6') as CableType));
      const items = (Object.keys(CABLE_STYLES) as CableType[]).filter((t) => used.has(t))
        .map((t) => ({ label: t === 'Line' ? 'Line (not a cable)' : t, color: CABLE_STYLES[t].color, kind: 'line' as const, dash: CABLE_STYLES[t].dash, width: CABLE_STYLES[t].width }));
      if (items.length) groups.push({ title: 'Cables', items });
    }
  }
  // Line weight by link speed, for the speeds on this page.
  const byId = new Map(page.nodes.map((n) => [n.id, n]));
  const speeds = new Set(edges.map((e) => linkSpeed(e, byId, stencil)).filter((x): x is LinkSpeed => !!x));
  if (speeds.size) groups.push({ title: 'Speed', items: SPEEDS.filter((v) => speeds.has(v)).map((v) => ({ label: v === '100M' ? '100 Mb/s' : `${v.replace('G', '')} Gb/s`, color: '#374151', kind: 'line' as const, width: SPEED_WIDTH[v] })) });
  // HA pairs / stacks and link bundles, when shown and present.
  if (s.showRedundancy !== false) {
    // Only groups drawn: their members sit together (as the canvas decides).
    const boxes = new Map(page.nodes.filter((n) => n.type === 'device' && !n.hidden && n.data.showOn !== 'rack').map((n) => [n.id, nodeBox(n)!]));
    const rg = redundancyGroups(page.nodes, edges, stencil, page.redundancy).filter((g) => groupOutline(g.members, boxes));
    const items: LegendItem[] = [...new Set(rg.map((g) => g.kind))].map((k) => ({ label: `${GROUP_LABEL[k]} (works as one)`, color: '#475569', kind: 'group' as const }));
    if (linkBundles(page.nodes, edges, stencil).length) items.push({ label: 'Link bundle (LAG)', color: '#111827', kind: 'ring' });
    if (items.length) groups.push({ title: 'Redundancy', items });
  }
  // Review → Scenario: what this view shows.
  if (s.scenario === 'changes') {
    groups.push({ title: 'Changes', items: [
      { label: 'New equipment', color: CHANGE_COLOR.new, kind: 'outline' },
      { label: 'Equipment removed', color: CHANGE_COLOR.remove, kind: 'outline' },
      { label: 'New cable', color: CHANGE_COLOR.new, kind: 'line', width: 2.5 },
      { label: 'Cable removed', color: CHANGE_COLOR.remove, kind: 'line', width: 2.5, dash: '7 4' },
    ] });
    return groups;
  }
  if (s.scenario) {
    groups.push({ title: 'Showing', items: [{ label: s.scenario === 'current' ? 'Current network (as it is today)' : 'Proposed network (after the job)', color: '#374151', kind: 'swatch' }] });
    return groups;
  }
  // Planned equipment is drawn with a dashed outline (when devices aren't already coloured by status).
  if (s.deviceColor !== 'status' && devices.some((n) => n.data.status === 'planned')) {
    groups.push({ title: 'Status', items: [{ label: 'Planned (not installed yet)', color: '#2563eb', kind: 'outline' }] });
  }
  return groups;
}
