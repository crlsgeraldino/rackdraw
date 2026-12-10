import type { Rack, RackDepth, RackItem, RackItemKind, RackType } from './types';

export const RACK_TYPES: { value: RackType; label: string }[] = [
  { value: 'cabinet', label: 'Enclosed cabinet' },
  { value: '4-post', label: 'Open frame, 4-post' },
  { value: '2-post', label: 'Relay rack, 2-post' },
  { value: 'wall', label: 'Wall-mount' },
];
export const rackTypeLabel = (r: Rack) => RACK_TYPES.find((t) => t.value === (r.type ?? 'cabinet'))!.label;

/** Do two depth settings compete for the same physical space? */
function sharesFace(a: RackDepth, b: RackDepth) {
  return a === 'full' || b === 'full' || a === b;
}

/**
 * True when an item of this size/depth can sit at `u` without leaving the rack or overlapping another item.
 * Zero-U items (side channel) only meet other zero-U items on the same side; they never take rack units.
 */
export function fits(rack: Rack, u: number, height: number, depth: RackDepth, ignoreId?: string, zeroU?: 'left' | 'right') {
  if (!Number.isInteger(u) || u < 1 || !Number.isInteger(height) || height < 1 || u + height - 1 > rack.units) return false;
  // Devices on a shelf stand within the shelf's units: the shelf is what takes the space.
  return !rack.items.some(
    (it) => it.id !== ignoreId && !it.shelf && (it.zeroU ?? null) === (zeroU ?? null) && sharesFace(it.depth, depth) && u <= it.u + it.height - 1 && it.u <= u + height - 1,
  );
}

/** A device's place in a job: planned (new) or retired (goes). */
export type ItemChange = 'new' | 'remove' | undefined;

/**
 * `fits`, where a planned device may take the units of a retired one (and the other way round): the usual proposal
 * "the old switch at U14 goes, the new one takes its place". Everything else still needs free units.
 */
export function fitsInJob(rack: Rack, u: number, height: number, depth: RackDepth, mine: ItemChange, changeOf: (it: RackItem) => ItemChange, ignoreId?: string, zeroU?: 'left' | 'right') {
  if (!mine) return fits(rack, u, height, depth, ignoreId, zeroU);
  const other = mine === 'new' ? 'remove' : 'new';
  return fits({ ...rack, items: rack.items.filter((it) => changeOf(it) !== other) }, u, height, depth, ignoreId, zeroU);
}

/** The next free rack name: "Rack A" … "Rack Z", then "Rack 27", "Rack 28"…; a given base name gets " 2", " 3"… */
export function nextRackName(racks: Pick<Rack, 'name'>[], base?: string) {
  const taken = new Set(racks.map((r) => r.name.trim().toLowerCase()));
  if (base?.trim()) {
    const b = base.trim();
    if (!taken.has(b.toLowerCase())) return b;
    for (let i = 2; ; i++) if (!taken.has(`${b} ${i}`.toLowerCase())) return `${b} ${i}`;
  }
  for (let i = 0; i < 26; i++) { const n = `Rack ${String.fromCharCode(65 + i)}`; if (!taken.has(n.toLowerCase())) return n; }
  for (let i = 27; ; i++) if (!taken.has(`rack ${i}`)) return `Rack ${i}`;
}

/** A side channel with room for a zero-U item spanning the whole rack: the preferred side, else the other. */
export function freeSide(rack: Rack, depth: RackDepth, prefer: 'left' | 'right'): 'left' | 'right' | null {
  for (const side of [prefer, prefer === 'left' ? 'right' : 'left'] as const) if (fits(rack, 1, rack.units, depth, undefined, side)) return side;
  return null;
}

/** Highest free position (racks are usually filled from the top), or null if there is no room. */
export function findFreeU(rack: Rack, height: number, depth: RackDepth): number | null {
  for (let u = rack.units - height + 1; u >= 1; u--) if (fits(rack, u, height, depth)) return u;
  return null;
}

/** Units equipment takes; blanking panels fill gaps that equipment can still go into (as the Racks Overview counts). */
export function equipmentUnits(rack: Rack) {
  return usedUnits({ ...rack, items: rack.items.filter((it) => it.kind !== 'blank') });
}

/** A rack with no rear to mount on (a 2-post relay rack, a wall-mount bracket). */
export const hasNoRear = (rack: Rack) => rack.type === '2-post' || rack.type === 'wall';

export function usedUnits(rack: Rack) {
  const taken = new Set<number>();
  for (const it of rack.items) if (!it.zeroU) for (let u = it.u; u < it.u + it.height; u++) taken.add(u);
  return taken.size;
}

export const ACCESSORIES: { kind: Exclude<RackItemKind, 'device'>; label: string; height: number; depth: RackDepth; zeroU?: 'left' | 'right' }[] = [
  { kind: 'blank', label: 'Blanking panel 1U', height: 1, depth: 'front' },
  { kind: 'blank', label: 'Blanking panel 2U', height: 2, depth: 'front' },
  { kind: 'cable-manager', label: 'Cable manager 1U', height: 1, depth: 'front' },
  { kind: 'shelf', label: 'Shelf 1U', height: 1, depth: 'full' },
  { kind: 'shelf', label: 'Shelf 2U', height: 2, depth: 'full' },
  { kind: 'pdu', label: 'PDU 1U', height: 1, depth: 'rear' },
  { kind: 'other', label: 'Other 1U', height: 1, depth: 'full' },
  // Zero-U: upright in the side channel, the full height of the rack (resize it in its properties).
  { kind: 'pdu', label: 'Vertical PDU 0U', height: 0, depth: 'rear', zeroU: 'right' },
  // On the front (where the patch cords run), so the side channels at the back stay free for A + B vertical PDUs.
  { kind: 'cable-manager', label: 'Vertical cable manager 0U', height: 0, depth: 'front', zeroU: 'left' },
];

export const RACK_SIZES = [6, 9, 12, 15, 18, 22, 24, 27, 32, 42, 45, 48];

/** Zero-U items span at least this many units (a strip of outlets needs the height). */
export const MIN_ZERO_U = 4;

/** Zero-U items running the whole height of the rack. */
export const isFullSpan = (r: Rack, it: RackItem) => !!it.zeroU && it.u === 1 && it.height === r.units;

/** The rack at a new height: zero-U items that ran its whole height still do. */
export function resizeRack(r: Rack, units: number): Rack {
  if (units === r.units) return r;
  return { ...r, units, items: r.items.map((it) => (isFullSpan(r, it) ? { ...it, height: units } : it)) };
}

/** Where an item is, short: "U12", "U3–U4", "0U left". */
export function rackLabel(it: RackItem) {
  if (it.zeroU) return `0U ${it.zeroU}`;
  return it.height > 1 ? `U${it.u}–U${it.u + it.height - 1}` : `U${it.u}`;
}
