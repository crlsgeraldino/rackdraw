/**
 * Cable advice for the quote: the cable type, jacket colour and patch-cord length each cable should have, worked out
 * from what it connects (the ports' speed and PoE, the job each cable does, how far apart its ends sit in a rack, how
 * long the run is). The Bill of Materials lists cords and cable by type, colour and length using it; Data → Bill of
 * Materials → Cable advice lists what to change and applies it in one step.
 */
import { edgeRole, kindOf, type CableRole } from './cableRole';
import { lengthFt } from './length';
import { linkSpeed, SPEEDS, type LinkSpeed } from './redundancy';
import type { AppNode, CableData, CableEdge, CableType, DeviceNode, Project, StencilDef } from './types';

export type Jacket = 'blue' | 'yellow' | 'red' | 'green' | 'orange' | 'purple' | 'gray' | 'white' | 'black' | 'aqua';

export const JACKETS: { value: Jacket; label: string; hex: string }[] = [
  { value: 'blue', label: 'Blue', hex: '#2563eb' },
  { value: 'yellow', label: 'Yellow', hex: '#eab308' },
  { value: 'red', label: 'Red', hex: '#dc2626' },
  { value: 'green', label: 'Green', hex: '#16a34a' },
  { value: 'orange', label: 'Orange', hex: '#ea580c' },
  { value: 'purple', label: 'Purple', hex: '#9333ea' },
  { value: 'gray', label: 'Gray', hex: '#6b7280' },
  { value: 'white', label: 'White', hex: '#e5e7eb' },
  { value: 'black', label: 'Black', hex: '#111827' },
  { value: 'aqua', label: 'Aqua', hex: '#06b6d4' },
];
export const jacketLabel = (j?: string) => JACKETS.find((x) => x.value === j)?.label;

/** What a copper cable is used for, as far as its colour goes. */
export type JacketUse = 'data' | 'poe' | 'uplink' | 'wan' | 'ha' | 'mgmt' | 'server' | 'storage';

export const JACKET_USES: { value: JacketUse; label: string }[] = [
  { value: 'data', label: 'Data (desks, printers, patching)' },
  { value: 'poe', label: 'PoE (access points, cameras, phones)' },
  { value: 'uplink', label: 'Uplinks and backbone' },
  { value: 'wan', label: 'WAN / Internet' },
  { value: 'ha', label: 'HA and stacking' },
  { value: 'mgmt', label: 'Management (UPS, PDU, iDRAC…)' },
  { value: 'server', label: 'Servers' },
  { value: 'storage', label: 'Storage' },
];

/** A common colour scheme; each client can have its own (Project.cableColors). */
export const DEFAULT_JACKETS: Record<JacketUse, Jacket> = {
  data: 'blue', poe: 'yellow', uplink: 'red', wan: 'green', ha: 'purple', mgmt: 'gray', server: 'white', storage: 'orange',
};

const COPPER = new Set<CableType>(['Cat5e', 'Cat6', 'Cat6a']);
const FIBER = new Set<CableType>(['Fiber', 'Fiber SM', 'Fiber MM']);
/** Cable types advice is given for: what you buy by the foot or as a cord. */
export const isPhysical = (t: CableType) => COPPER.has(t) || FIBER.has(t) || t === 'DAC';

/** Standard patch-cord lengths, feet. */
export const CORD_FT = [1, 2, 3, 5, 7, 10, 14, 25];

const FT = { copper: 328, dac: 23, mm10g: 1312, mm: 1804 };
const rank = (s?: LinkSpeed) => (s ? SPEEDS.indexOf(s) : -1);
const atLeast = (s: LinkSpeed | undefined, min: LinkSpeed) => rank(s) >= rank(min);

/** Where each device is in the racks: the rack and the middle of its height (units from the bottom). */
export function rackSpots(p: Project): Map<string, { rack: string; mid: number }> {
  const out = new Map<string, { rack: string; mid: number }>();
  for (const r of p.racks ?? []) {
    const byId = new Map(r.items.map((it) => [it.id, it] as const));
    for (const it of r.items) {
      if (it.kind !== 'device' || !it.nodeId) continue;
      // On a shelf: at the shelf.
      const at = it.shelf ? byId.get(it.shelf.id) ?? it : it;
      out.set(it.nodeId, { rack: r.id, mid: at.u + at.height / 2 });
    }
  }
  return out;
}

/** The standard cord for two devices in the same rack: the height between them plus a foot for dressing. */
export function cordBetween(midA: number, midB: number): number {
  const inches = Math.abs(midA - midB) * 1.75 + 12;
  return CORD_FT.find((c) => c * 12 >= inches) ?? CORD_FT[CORD_FT.length - 1];
}

export interface Advice {
  /** The type the cable should be; undefined when its own type is fine. */
  type?: CableType;
  /** The jacket colour it should have (its own when set). */
  jacket?: Jacket;
  /** The cord length for a cable inside one rack (feet), when it has none written. */
  cordFt?: number;
  /** Why the type should change. */
  why?: string;
}

const POE_END = /camera|phone|doorbell|intercom|badge|reader/i;

/** What a cable is used for, for its colour. */
function jacketUse(role: CableRole | undefined, poe: boolean): JacketUse {
  if (poe && (!role || role === 'access' || role === 'patch')) return 'poe';
  switch (role) {
    case 'wan': return 'wan';
    case 'uplink': case 'backbone': return 'uplink';
    case 'ha': case 'stack': return 'ha';
    case 'mgmt': return 'mgmt';
    case 'server': return 'server';
    case 'storage': return 'storage';
    default: return 'data';
  }
}

/**
 * The advice for one cable on a page. `spots` is where devices sit in racks (rackSpots), `scheme` the client's colours.
 */
export function adviseCable(
  e: Pick<CableEdge, 'source' | 'target' | 'sourceHandle' | 'targetHandle' | 'data'>,
  nodes: AppNode[],
  stencil: (id: string) => StencilDef | undefined,
  spots: Map<string, { rack: string; mid: number }>,
  scheme: Partial<Record<JacketUse, Jacket>> = {},
): Advice {
  const data = (e.data ?? {}) as CableData;
  const t = data.cable ?? 'Cat6';
  if (!isPhysical(t)) return {};
  const byId = new Map(nodes.map((n) => [n.id, n] as const));
  const a = byId.get(e.source), b = byId.get(e.target);
  const da = a?.type === 'device' ? a : undefined, db = b?.type === 'device' ? b : undefined;
  const sa = da ? stencil(da.data.stencilId) : undefined, sb = db ? stencil(db.data.stencilId) : undefined;
  const speed = linkSpeed(e, byId, stencil);
  const ft = lengthFt(data.length);
  const portData = (d: DeviceNode | undefined, h?: string | null) => (d && h ? d.data.ports?.[h] : undefined);
  const poeClass = portData(da, e.sourceHandle)?.poe ?? portData(db, e.targetHandle)?.poe;
  const endKind = (d: DeviceNode | undefined, s: StencilDef | undefined) => (d ? kindOf(d, s) : 'other');
  const poe = !!poeClass || [[da, sa], [db, sb]].some(([d, s]) => d && (endKind(d as DeviceNode, s as StencilDef) === 'ap' || POE_END.test((d as DeviceNode).data.stencilId)));
  const sfp = (d: DeviceNode | undefined, s: StencilDef | undefined, h?: string | null) => !!d && !!h && s?.ports.find((p) => p.id === h)?.kind === 'sfp';
  const pa = spots.get(e.source), pb = spots.get(e.target);
  const sameRack = !!pa && !!pb && pa.rack === pb.rack;
  const cordFt = sameRack && ft === undefined ? cordBetween(pa.mid, pb.mid) : undefined;
  const len = ft ?? cordFt;

  let type: CableType | undefined, why: string | undefined;
  const want = (next: CableType, reason: string) => { if (next !== t && !type) { type = next; why = reason; } };
  if (COPPER.has(t)) {
    if (len !== undefined && len > FT.mm) want('Fiber SM', 'longer than 550 m: single-mode fiber');
    else if (len !== undefined && len > FT.copper) want(atLeast(speed, '10G') && len > FT.mm10g ? 'Fiber SM' : 'Fiber MM', 'longer than copper can run (100 m / 328 ft)');
    else if (sameRack && atLeast(speed, '10G') && sfp(da, sa, e.sourceHandle) && sfp(db, sb, e.targetHandle)) want('DAC', `${speed} between SFP ports in one rack: a DAC cable needs no transceivers`);
    else if (atLeast(speed, '25G')) want('Fiber MM', `${speed} doesn't run on copper cabling`);
    else if (atLeast(speed, '10G') && t !== 'Cat6a') want('Cat6a', '10G over copper needs Cat6a (Cat6 only to 55 m)');
    else if (poeClass === 'PoE++ 90W' && t !== 'Cat6a') want('Cat6a', '90 W PoE: Cat6a stays cooler in bundles');
  } else if (t === 'DAC') {
    if (len !== undefined && len > FT.dac) want('Fiber MM', 'DAC cables only reach 7 m (23 ft)');
  } else if (t === 'Fiber MM' || t === 'Fiber') {
    if (len !== undefined && (len > FT.mm || (atLeast(speed, '10G') && len > FT.mm10g))) want('Fiber SM', 'too long for multimode at this speed');
  }

  // Colour: chosen on the cable, else fiber by its type (OS2 yellow, OM3/OM4 aqua), DAC black, copper by use.
  const kind = type ?? t;
  const role = edgeRole(nodes, e as CableEdge, stencil);
  const jacket: Jacket = (data.jacket as Jacket | undefined)
    ?? (kind === 'Fiber SM' ? 'yellow' : FIBER.has(kind) ? 'aqua' : kind === 'DAC' ? 'black' : { ...DEFAULT_JACKETS, ...scheme }[jacketUse(role, poe)]);
  return { ...(type ? { type, why } : {}), jacket, ...(cordFt !== undefined ? { cordFt } : {}) };
}

/** One cable's advice as a row of the Cable advice list. */
export interface AdviceRow {
  pageId: string;
  id: string;
  from: string;
  to: string;
  cable: CableType;
  length?: string;
  jacket?: Jacket;
  advice: Advice;
  /** The changes applying the advice makes (empty = nothing to change). The colour stays automatic: it follows the client's scheme. */
  patch: Partial<CableData>;
}

/** Every physical cable of the client with its advice; `patch` is what applying it changes. */
export function cableAdvice(p: Project, stencil: (id: string) => StencilDef | undefined): AdviceRow[] {
  const spots = rackSpots(p);
  const out: AdviceRow[] = [];
  for (const pg of p.pages) {
    const byId = new Map(pg.nodes.map((n) => [n.id, n] as const));
    const end = (id: string, h?: string | null) => {
      const n = byId.get(id);
      return `${n?.type === 'device' ? n.data.name : '?'}${h ? ` : ${h}` : ''}`;
    };
    for (const e of pg.edges) {
      const data = (e.data ?? {}) as CableData;
      if (!isPhysical(data.cable ?? 'Cat6') || data.change === 'remove') continue;
      const advice = adviseCable(e, pg.nodes, stencil, spots, p.cableColors);
      const patch: Partial<CableData> = {};
      if (advice.type) patch.cable = advice.type;
      if (advice.cordFt !== undefined) patch.length = `${advice.cordFt} ft`;
      out.push({ pageId: pg.id, id: e.id, from: end(e.source, e.sourceHandle), to: end(e.target, e.targetHandle), cable: data.cable ?? 'Cat6', length: data.length, jacket: data.jacket as Jacket | undefined, advice, patch });
    }
  }
  return out;
}
