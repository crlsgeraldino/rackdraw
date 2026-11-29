/**
 * The legend of one page, from what is actually drawn on it: every line style used (cable types, or VLAN colours when
 * cables are coloured by VLAN), device colours in use, planned equipment, and on a Logical network page its zones and
 * link kinds. A finished drawing's legend explains every colour and line style on the sheet, and nothing else.
 */
import { displayColors } from './display';
import { DEFAULT_DISPLAY } from './display';
import { drawingCables } from './rackOnly';
import { logicalModel, zoneOf } from './logicalView';
import { CABLE_STYLES, type CableType, type DeviceNode, type Page, type Project, type StencilDef } from './types';

export interface LegendItem {
  label: string;
  color: string;
  /** How the swatch is drawn: a line (cables, links), a filled square (colours), a dashed outline (planned). */
  kind: 'line' | 'swatch' | 'outline';
  dash?: string;
  width?: number;
}
export interface LegendGroup { title: string; items: LegendItem[] }

export function pageLegend(p: Project, page: Page, stencil: (id: string) => StencilDef | undefined): LegendGroup[] {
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
    return groups;
  }

  const devices = page.nodes.filter((n): n is DeviceNode => n.type === 'device' && n.data.showOn !== 'rack');
  // Device colours in use on this page.
  if (colors.deviceTitle && devices.length) {
    const used = new Set(devices.map((n) => colors.device(n)).filter(Boolean));
    const items = colors.deviceLegend.filter((i) => used.has(i.color)).map((i) => ({ label: i.label, color: i.color, kind: (i.dashed ? 'outline' : 'swatch') as LegendItem['kind'] }));
    if (items.length) groups.push({ title: colors.deviceTitle, items });
  }
  // Cables as drawn (runs through rack-only panels count once).
  const d = drawingCables(page.nodes, page.edges, stencil);
  const edges = [...page.edges.filter((e) => !d.hidden.has(e.id)), ...d.via];
  if (edges.length) {
    if (s.cableColor === 'vlan') {
      const used = new Set(edges.map((e) => colors.cable(e.data).color));
      const items = colors.cableLegend.filter((i) => used.has(i.color)).map((i) => ({ label: i.label, color: i.color, kind: 'line' as const, width: 2.5 }));
      if (items.length) groups.push({ title: 'VLAN', items });
    } else {
      const used = new Set(edges.map((e) => (e.data?.cable ?? 'Cat6') as CableType));
      const items = (Object.keys(CABLE_STYLES) as CableType[]).filter((t) => used.has(t))
        .map((t) => ({ label: t === 'Line' ? 'Line (not a cable)' : t, color: CABLE_STYLES[t].color, kind: 'line' as const, dash: CABLE_STYLES[t].dash, width: CABLE_STYLES[t].width }));
      if (items.length) groups.push({ title: 'Cables', items });
    }
  }
  // Planned equipment is drawn with a dashed outline (when devices aren't already coloured by status).
  if (s.deviceColor !== 'status' && devices.some((n) => n.data.status === 'planned')) {
    groups.push({ title: 'Status', items: [{ label: 'Planned (not installed yet)', color: '#2563eb', kind: 'outline' }] });
  }
  return groups;
}
