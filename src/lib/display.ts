/**
 * Data-driven colors ("data graphics"): devices colored by status, location, model or layer, cables by type or VLAN,
 * with a legend. Colors for free-text values come from a fixed palette in sorted order, so they are stable; past the
 * palette, more distinct colours are made, so no two values ever share a colour (the legend maps each to one).
 */
import { LIFE_STATES, warrantyState } from './lifecycle';
import { allDevices } from './project';
import { CABLE_STYLES, DEVICE_STATUSES, type CableData, type CableType, type DeviceNode, type DisplaySettings, type Project } from './types';

export const DEFAULT_DISPLAY: DisplaySettings = { deviceColor: 'none', cableColor: 'type', showLegend: true };

const PALETTE = ['#2563eb', '#16a34a', '#ea580c', '#9333ea', '#db2777', '#0891b2', '#ca8a04', '#4f46e5', '#059669', '#dc2626', '#7c3aed', '#65a30d'];
const NONE = '#9ca3af';

export interface LegendEntry {
  label: string;
  color: string;
  dashed?: boolean;
}

export interface DisplayColors {
  device: (n: DeviceNode) => string | null;
  cable: (d: CableData | undefined) => { color: string; dash?: string; width: number };
  /** The legend row a device's colour belongs to (its label), or null when devices aren't coloured. */
  deviceLabel: (n: DeviceNode) => string | null;
  /** The VLAN legend row a cable's colour belongs to, or null when cables aren't coloured by VLAN. */
  cableLabel: (d: CableData | undefined) => string | null;
  deviceLegend: LegendEntry[];
  cableLegend: LegendEntry[];
  deviceTitle: string;
  cableTitle: string;
}

const hex2 = (v: number) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0');
/** An HSL colour (h in degrees, s and l 0–1) as #rrggbb. */
function hsl(h: number, s: number, l: number) {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => { const k = (n + h / 30) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return `#${hex2(f(0) * 255)}${hex2(f(8) * 255)}${hex2(f(4) * 255)}`;
}

/**
 * `n` colours, none of them in `taken` (lower-case #rrggbb) or repeated: the palette first, then hues spread by the
 * golden angle at a few lightnesses (dark enough to read on white).
 */
export function distinctColors(n: number, taken: Set<string> = new Set()): string[] {
  const out: string[] = [];
  const seen = new Set(taken);
  const take = (c: string) => { if (out.length < n && !seen.has(c)) { seen.add(c); out.push(c); } };
  for (const c of PALETTE) take(c);
  for (let i = 0; out.length < n && i < 10000; i++) take(hsl((i * 137.508 + 20) % 360, 0.7 - (Math.floor(i / 12) % 3) * 0.12, [0.42, 0.32, 0.52][Math.floor(i / 36) % 3]));
  return out;
}

/** Each value (sorted) gets its own colour; `fixed` values keep theirs and no other value gets one of them. */
function paletteFor(values: string[], fixed: Map<string, string> = new Map()) {
  const sorted = [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const own = sorted.filter((v) => fixed.has(v));
  const rest = sorted.filter((v) => !fixed.has(v));
  const cols = distinctColors(rest.length, new Set(own.map((v) => fixed.get(v)!.toLowerCase())));
  const free = new Map(rest.map((v, i) => [v, cols[i]]));
  return new Map(sorted.map((v) => [v, fixed.get(v) ?? free.get(v)!]));
}

export function displayColors(p: Project): DisplayColors {
  const s = p.display ?? DEFAULT_DISPLAY;
  const devices = allDevices(p);
  const layerName = new Map((p.layers ?? []).map((l) => [l.id, l.name]));

  // Devices
  let device: DisplayColors['device'] = () => null;
  let deviceLabel: DisplayColors['deviceLabel'] = () => null;
  let deviceLegend: LegendEntry[] = [];
  let deviceTitle = '';
  if (s.deviceColor === 'status') {
    deviceTitle = 'Status';
    const by = new Map(DEVICE_STATUSES.map((x) => [x.value, x.color]));
    device = (n) => by.get(n.data.status ?? 'active') ?? NONE;
    deviceLabel = (n) => DEVICE_STATUSES.find((x) => x.value === (n.data.status ?? 'active'))?.label ?? null;
    const used = new Set(devices.map((n) => n.data.status ?? 'active'));
    deviceLegend = DEVICE_STATUSES.filter((x) => used.has(x.value)).map((x) => ({ label: x.label, color: x.color, dashed: x.value === 'planned' }));
  } else if (s.deviceColor === 'warranty') {
    deviceTitle = 'Warranty';
    const by = new Map(LIFE_STATES.map((x) => [x.value, x.color]));
    const today = new Date();
    device = (n) => by.get(warrantyState(n.data, today)) ?? NONE;
    deviceLabel = (n) => { const w = warrantyState(n.data, today); return w === 'unknown' ? 'No warranty date' : LIFE_STATES.find((x) => x.value === w)?.label ?? null; };
    const used = new Set(devices.map((n) => warrantyState(n.data, today)));
    deviceLegend = LIFE_STATES.filter((x) => used.has(x.value)).map((x) => ({ label: x.value === 'unknown' ? 'No warranty date' : x.label, color: x.color }));
  } else if (s.deviceColor !== 'none') {
    const field = s.deviceColor;
    deviceTitle = field === 'layer' ? 'Layer' : field === 'location' ? 'Location' : 'Model';
    const value = (n: DeviceNode) => (field === 'layer' ? layerName.get(n.data.layer ?? '') ?? '' : String(n.data[field] ?? '').trim());
    const pal = paletteFor(devices.map(value));
    device = (n) => pal.get(value(n)) ?? NONE;
    const noValue = field === 'layer' ? 'No layer' : `No ${deviceTitle.toLowerCase()}`;
    deviceLabel = (n) => (pal.has(value(n)) ? value(n) : noValue);
    deviceLegend = [...pal.entries()].map(([label, color]) => ({ label, color }));
    if (devices.some((n) => !value(n))) deviceLegend.push({ label: noValue, color: NONE });
  }

  // Cables
  let cable: DisplayColors['cable'] = (d) => CABLE_STYLES[(d?.cable ?? 'Cat6') as CableType];
  let cableLegend: LegendEntry[] = [];
  let cableLabel: DisplayColors['cableLabel'] = () => null;
  let cableTitle = 'Cable';
  const edges = p.pages.flatMap((pg) => pg.edges);
  if (s.cableColor === 'vlan') {
    cableTitle = 'VLAN';
    // A VLAN with its own colour in the IP plan uses it (and no other VLAN gets that colour); its name goes in the
    // legend.
    const plan = new Map((p.vlans ?? []).map((v) => [v.vlan.trim(), v]));
    const fixed = new Map([...plan].filter(([, v]) => v.color).map(([k, v]) => [k, v.color!]));
    const pal = paletteFor(edges.map((e) => (e.data?.vlan ?? '').trim()), fixed);
    cable = (d) => {
      const base = CABLE_STYLES[(d?.cable ?? 'Cat6') as CableType];
      return { ...base, color: pal.get((d?.vlan ?? '').trim()) ?? NONE };
    };
    const vlanLabel = (v: string) => `VLAN ${v}${plan.get(v)?.name ? ` ${plan.get(v)!.name}` : ''}`;
    cableLabel = (d) => { const v = (d?.vlan ?? '').trim(); return v && pal.has(v) ? vlanLabel(v) : 'No VLAN'; };
    cableLegend = [...pal.entries()].map(([label, color]) => ({ label: vlanLabel(label), color }));
    if (edges.some((e) => !(e.data?.vlan ?? '').trim())) cableLegend.push({ label: 'No VLAN', color: NONE });
  } else {
    const used = new Set(edges.map((e) => (e.data?.cable ?? 'Cat6') as CableType));
    cableLegend = (Object.keys(CABLE_STYLES) as CableType[]).filter((t) => used.has(t)).map((t) => ({ label: t, color: CABLE_STYLES[t].color, dashed: !!CABLE_STYLES[t].dash }));
  }

  // A color picked for one cable wins over the type/VLAN color.
  const byData = cable;
  const withOverride: DisplayColors['cable'] = (d) => ({ ...byData(d), ...(d?.color ? { color: d.color } : {}), ...(d?.weight ? { width: d.weight } : {}) });

  return { device, cable: withOverride, deviceLabel, cableLabel, deviceLegend, cableLegend, deviceTitle, cableTitle };
}

/** Is this device or cable on a hidden layer? */
export function hiddenLayers(p: Project): Set<string> {
  return new Set((p.layers ?? []).filter((l) => !l.visible).map((l) => l.id));
}
