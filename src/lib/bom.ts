/**
 * Bill of materials: what to order for a client's network, counted from its diagrams and racks — equipment by model,
 * cable runs and patch cords by type and length, transceivers for fiber / copper SFP ports, wall-end terminations,
 * racks and rack accessories, and the circuits and services the sites need. Plus port capacity per switch.
 */
import { hasNoRear } from './rack';
import { rackKitFor } from './autoRack';
import { sourceOf, validCords } from './powerCords';
import { circuitName } from './lifecycle';
import { lengthFt } from './length';
import { allDevices } from './project';
import { portMap, type PortMapRow } from './portMap';
import { isPassThrough } from './trace';
import { adviseCable, jacketLabel, rackSpots } from './cableAdvice';
import type { CableData, CableEdge, DeviceNode, PortDef, Project, StencilDef } from './types';

export type Stencils = (id: string) => StencilDef | undefined;

export interface BomRow {
  /** Identifies the item in the price book (same item, same price, in every client). */
  key: string;
  /** A price that comes with the item itself (a circuit's monthly cost, a device's own price), instead of the price book. */
  price?: number;
  /** The price book's key for the item when it differs from `key` (cords of another colour cost the same). */
  priceKey?: string;
  item: string;
  detail: string;
  qty: number;
  unit: string;
  /** The installation work the whole line stands for (labor estimate), so a line the client already has adds none. */
  work?: Partial<WorkCounts>;
  /** Bulk cable: how many runs the line's feet are (labor counts runs, the line counts feet). */
  runs?: number;
}
export interface BomSection {
  title: string;
  rows: BomRow[];
}
export interface CapacityRow {
  device: string;
  model: string;
  ports: number;
  used: number;
  free: number;
  poePorts: number;
  poeW: number;
  poeBudgetW: number;
  warning: string;
}

/** Things drawn on diagrams that aren't bought as equipment: they are circuits, services or places. */
const SERVICES: Record<string, string> = {
  internet: 'Internet circuit',
  'mpls-cloud': 'MPLS / private WAN service',
  'carrier-cloud': 'Metro Ethernet service',
  'cloud-service': 'Cloud subscription (IaaS / SaaS)',
};
const NOT_EQUIPMENT = new Set(['building', 'remote-user', ...Object.keys(SERVICES)]);

/**
 * The price-book key of a piece of equipment ("eq|Switch 24-port PoE + 4 SFP|USW-Pro-24-PoE"), or undefined for what
 * isn't bought as equipment (Internet clouds and other services, buildings, remote users). Shared with the
 * replacement forecast, so a price typed in either place is the same price.
 */
export function equipmentKey(d: DeviceNode, s?: StencilDef): string | undefined {
  if (SERVICES[d.data.stencilId] || NOT_EQUIPMENT.has(d.data.stencilId)) return undefined;
  const model = d.data.model?.trim() || s?.defaults?.model || '';
  return `eq|${s?.name ?? d.data.stencilId}|${model}`;
}

/**
 * Links that are not a cable you buy. Those that are a recurring service get a line (unless the diagram already
 * shows the service itself, e.g. an MPLS cloud); Wi-Fi, Bluetooth and VPN tunnels cost nothing and get none.
 */
const AIR: Record<string, string> = {
  Wireless: '',
  Bluetooth: '',
  VPN: '',
  Cellular: 'Cellular data plan',
  Microwave: 'Microwave path (licensed / unlicensed)',
  Satellite: 'Satellite service',
  MPLS: 'MPLS circuits',
};
/** The service node that already stands for a link type's billing. */
const AIR_SERVICE: Record<string, string> = { MPLS: 'mpls-cloud' };
const COPPER = new Set(['Cat6', 'Cat6a', 'Cat5e']);
const FIBER = new Set(['Fiber', 'Fiber SM', 'Fiber MM']);
const FIBER_NAME: Record<string, string> = { Fiber: 'Fiber cable', 'Fiber SM': 'Single-mode fiber (OS2)', 'Fiber MM': 'Multimode fiber (OM3 / OM4)' };

/** Typical PoE budgets of the built-in PoE switches (W). */
const POE_BUDGET: Record<string, number> = { 'switch-16-poe': 240, 'switch-24-poe': 370, 'switch-48-poe': 740 };
export const POE_WATTS: Record<string, number> = { PoE: 15.4, 'PoE+': 30, 'PoE++': 60, 'PoE++ 90W': 90 };

export { lengthFt };
const fmtFt = (ft: number) => `${Math.round(ft).toLocaleString()} ft (${Math.round(ft / 3.28084).toLocaleString()} m)`;

/** Runs longer than this are permanent cabling (bulk cable); shorter ones are patch cords. */
const CORD_MAX_FT = 25;

/** Bulk cable to order for a length: 10% slack, rounded up to the foot (800 ft is 880, not 881 from 880.0000000000001). */
export const withSlack = (ft: number) => Math.ceil(Math.round(ft * 1.1 * 1000) / 1000);

/** A bulk cable line's detail: its runs, its length, the slack, and the 1000 ft boxes (copper) it comes to. */
function bulkDetail(name: string, runs: number | undefined, qty: number, ft?: number): string {
  const n = runs === undefined ? '' : `${runs} run${runs === 1 ? '' : 's'}, `;
  const len = ft === undefined ? `${qty.toLocaleString()} ft with 10% slack` : `${fmtFt(ft)} + 10% slack`;
  return `${n}${len}${COPPER.has(name.split(' ')[0]) ? ` ≈ ${Math.ceil(qty / 1000)} × 1000 ft box` : ''}`;
}

/** What the labor estimate counts (Bill of Materials → Labor & quote). */
export interface WorkCounts {
  copperRuns: number;
  fiberRuns: number;
  rackDevices: number;
  endpoints: number;
  racks: number;
  cords: number;
  /** Hours set on devices themselves (Shape Data → Quote → Install hours), instead of the hours per device. */
  deviceHours: number;
}

export function billOfMaterials(all: Project, stencil: Stencils): { sections: BomSection[]; capacity: CapacityRow[]; work: WorkCounts } {
  const p = withoutRemoved(all);
  const devices = allDevices(p);
  const byId = new Map(devices.map((d) => [d.id, d] as const));
  const edges: CableEdge[] = p.pages.flatMap((pg) => pg.edges).filter((e) => byId.has(e.source) && byId.has(e.target));
  // Each cable's page (its devices and roles) for the cable advice: colour, and cord length inside a rack.
  const pageNodes = new Map(p.pages.flatMap((pg) => pg.edges.map((e) => [e.id, pg.nodes] as const)));
  const spots = rackSpots(p);
  const st = (d?: DeviceNode) => (d ? stencil(d.data.stencilId) : undefined);
  const portOf = (d: DeviceNode | undefined, id?: string | null): PortDef | undefined => (d && id ? st(d)?.ports.find((x) => x.id === id) : undefined);
  const count = <K,>(m: Map<K, number>, k: K, n = 1) => m.set(k, (m.get(k) ?? 0) + n);

  /* Equipment, by type and model. */
  const equip = new Map<string, { key: string; priceKey?: string; price?: number; item: string; detail: string; qty: number; work: Partial<WorkCounts> }>();
  const work: WorkCounts = { copperRuns: 0, fiberRuns: 0, rackDevices: 0, endpoints: 0, racks: (p.racks ?? []).length, cords: 0, deviceHours: 0 };
  const services = new Map<string, number>();
  // Circuits recorded on devices (Shape Data → Circuit) are listed one by one with their own monthly cost; they
  // replace the generic "Internet circuit" lines of the Internet clouds they stand for.
  const circuits = devices.filter((d) => d.data.circuit && Object.values(d.data.circuit).some((v) => v !== undefined && v !== ''));
  let covered = circuits.filter((d) => !SERVICES[d.data.stencilId]).length;
  for (const d of devices) {
    const s = st(d);
    const sid = d.data.stencilId;
    if (SERVICES[sid]) {
      if (circuits.includes(d)) continue;
      if (sid === 'internet' && covered > 0) { covered--; continue; }
      count(services, SERVICES[sid]);
      continue;
    }
    if (NOT_EQUIPMENT.has(sid)) continue;
    const item = s?.name ?? sid;
    const model = d.data.model?.trim() || s?.defaults?.model || '';
    const units = s?.rackUnits ? `${s.rackUnits}U` : '';
    // A device with its own price is its own line (same model, another price); the price book keeps the model's.
    const own = typeof d.data.price === 'number' && Number.isFinite(d.data.price) ? d.data.price : undefined;
    const k = `${item}|${model}|${own ?? ''}`;
    const base = equipmentKey(d, s)!;
    const row = equip.get(k) ?? {
      key: own === undefined ? base : `${base}|@${own}`, ...(own === undefined ? {} : { priceKey: base, price: own }), item,
      detail: [model, units, own === undefined ? '' : 'price set on the device'].filter(Boolean).join(' · '), qty: 0, work: {},
    };
    row.qty++;
    const hours = typeof d.data.installHours === 'number' && Number.isFinite(d.data.installHours) ? Math.max(0, d.data.installHours) : undefined;
    const job: keyof WorkCounts | undefined = s?.rackUnits ? 'rackDevices' : s?.category !== 'Cabling' && !isPassThrough(d, s) ? 'endpoints' : undefined;
    if (hours !== undefined) {
      // Its own install time replaces the hours per device of its kind.
      work.deviceHours += hours;
      row.work.deviceHours = (row.work.deviceHours ?? 0) + hours;
    } else if (job) {
      work[job]++;
      row.work[job] = (row.work[job] ?? 0) + 1;
    }
    equip.set(k, row);
  }

  /* Cables: permanent runs (bulk length), patch cords by length, and the rest. */
  const bulkFt = new Map<string, number>();
  const runs = new Map<string, number>();
  const runWork = new Map<string, number>();
  const cords = new Map<string, number>();
  /** Item names with their colour → the same item without it (the price book's key). */
  const plain = new Map<string, string>();
  const unknown = new Map<string, number>();
  const air = new Map<string, number>();
  const transceivers = new Map<string, number>();
  let wallEnds = 0;
  let lcEnds = 0;
  const cordName = (t: string) =>
    t === 'DAC' ? 'DAC cable (direct-attach)' : FIBER.has(t) ? `${t === 'Fiber' ? 'Fiber' : FIBER_NAME[t]} patch cord, LC–LC` : COPPER.has(t) ? `${t} patch cord` : `${t} cable`;

  const speedOf = (d: DeviceNode, port: PortDef) => {
    const set = d.data.ports?.[port.id]?.speed;
    if (set) return set;
    if (/^Q/.test(port.id)) return '100G';
    if (/^X\d/.test(port.id) || /SFP\+|SFP28/i.test(st(d)?.name ?? '')) return '10G';
    return '1G';
  };
  const form = (speed: string) => {
    const g = parseFloat(speed) * (/M$/i.test(speed) ? 0.001 : 1);
    return g >= 40 ? 'QSFP28' : g >= 25 ? 'SFP28' : g >= 10 ? 'SFP+' : 'SFP';
  };

  const stencilsUsed = new Set(devices.map((d) => d.data.stencilId));
  for (const e of edges) {
    const data = (e.data ?? {}) as CableData;
    const t = data.cable ?? 'Cat6';
    if (t in AIR || t === 'Line') {
      if (AIR[t] && !(AIR_SERVICE[t] && stencilsUsed.has(AIR_SERVICE[t]))) count(air, AIR[t]);
      continue;
    }
    // A drawn SFP module plugged into a port: the module is listed as equipment; that "cable" is not a cable.
    const ends = [[e.source, e.sourceHandle], [e.target, e.targetHandle]] as const;
    if (ends.some(([nid, h]) => byId.get(nid)?.data.stencilId === 'sfp-module' && h === 'HOST')) continue;
    // Its colour (chosen, else the client's colour for what it does) and, inside one rack, the cord it needs.
    const adv = adviseCable(e, pageNodes.get(e.id) ?? [], stencil, spots, p.cableColors);
    const colour = jacketLabel(adv.jacket)?.toLowerCase();
    const tinted = (name: string) => { if (!colour) return name; const n = `${name}, ${colour}`; plain.set(n, name); return n; };
    const ft = lengthFt(data.length) ?? adv.cordFt;
    if (ft === undefined) count(unknown, FIBER.has(t) ? FIBER_NAME[t] : `${t} cable`);
    else if (ft > CORD_MAX_FT && t !== 'DAC') {
      const name = tinted(FIBER.has(t) ? FIBER_NAME[t] : COPPER.has(t) ? `${t} cable (bulk, plenum / riser)` : `${t} cable`);
      count(bulkFt, name, ft);
      count(runs, name);
      if (FIBER.has(t)) { work.fiberRuns++; count(runWork, `fiberRuns|${name}`); }
      else if (COPPER.has(t)) { work.copperRuns++; count(runWork, `copperRuns|${name}`); }
    } else {
      count(cords, `${tinted(cordName(t))}|${Math.round(ft * 10) / 10} ft`);
      work.cords++;
    }

    // Each end on an active SFP port needs a module (DAC cables have theirs built in).
    for (const [nid, h] of [[e.source, e.sourceHandle], [e.target, e.targetHandle]] as const) {
      const d = byId.get(nid);
      const port = portOf(d, h);
      if (!d || !port || port.kind !== 'sfp' || t === 'DAC' || isPassThrough(d, st(d)) || d.data.stencilId === 'sfp-module') continue;
      const sp = speedOf(d, port);
      const f = form(sp);
      const name = t === 'Fiber SM' ? `${sp} ${f} LR transceiver (single-mode, LC)`
        : FIBER.has(t) ? `${sp} ${f} SR transceiver (multimode, LC)`
        : COPPER.has(t) ? `${sp} ${f} copper module (RJ45)`
        : `${sp} ${f} module for ${t}`;
      count(transceivers, name);
    }
    // Terminations for permanent runs: the wall end of a copper run from a patch panel, fiber ends on fiber panels.
    if (ft !== undefined && ft > CORD_MAX_FT) {
      const a = byId.get(e.source), b = byId.get(e.target);
      const pa = isPassThrough(a, st(a)), pb = isPassThrough(b, st(b));
      if (COPPER.has(t) && pa !== pb) {
        const far = pa ? b : a;
        if (far && far.data.stencilId !== 'wall-jack') wallEnds++;
      }
      if (FIBER.has(t)) lcEnds += [a, b].filter((x) => x && st(x)?.id.startsWith('patch-panel-fiber')).length;
    }
  }

  /* Racks and accessories. */
  const racks = new Map<string, number>();
  const accessories = new Map<string, number>();
  const ACC: Record<string, string> = { 'cable-manager': 'Horizontal cable manager', blank: 'Blanking panel', shelf: 'Rack shelf', pdu: 'Rack PDU', other: 'Other rack item' };
  for (const r of p.racks ?? []) {
    // The kind of rack and its depth matter when ordering one.
    const kind = r.type === '2-post' ? 'relay rack (2-post)' : r.type === '4-post' ? 'open frame rack (4-post)' : r.type === 'wall' ? 'wall-mount cabinet' : 'rack / cabinet';
    count(racks, `${r.units}U ${kind}${r.depthIn && !hasNoRear(r) ? `, ${r.depthIn} in deep` : ''}`);
    for (const it of r.items) {
      if (it.kind === 'device') continue;
      if (it.zeroU) count(accessories, it.kind === 'pdu' ? 'Vertical rack PDU (0U)' : it.kind === 'cable-manager' ? 'Vertical cable manager (0U)' : `${ACC[it.kind] ?? it.kind} (0U)`);
      else count(accessories, `${ACC[it.kind] ?? it.kind} ${it.height}U`);
    }
    // Desktop units mounted in the rack (not on a shelf) need their rack-mount kit, bought separately.
    for (const it of r.items) {
      const d = it.kind === 'device' && it.nodeId ? byId.get(it.nodeId) : undefined;
      const kit = d ? rackKitFor(st(d), !!it.shelf) : undefined;
      if (kit) count(accessories, kit);
    }
    // Power cords drawn in the rack (a device's supply to a PDU / UPS outlet); a PDU, accessory or switched device,
    // comes with its own input cord.
    const cords = validCords(r, byId, stencil).filter((c) => {
      const it = r.items.find((x) => x.id === c.from);
      const d = it?.nodeId ? byId.get(it.nodeId) : undefined;
      return it?.kind === 'device' && !sourceOf(it, d, d ? stencil(d.data.stencilId) : undefined);
    });
    if (cords.length) count(accessories, 'Power cord C13–C14, 2 ft', cords.length);
    count(accessories, 'Cage nuts and screws (pack of 50)', Math.max(1, Math.ceil(r.items.filter((it) => !it.shelf).length * 4 / 50)));
  }

  const sections: BomSection[] = [
    { title: 'Equipment', rows: [...equip.values()].sort((a, b) => a.item.localeCompare(b.item)).map((r) => ({ ...r, unit: 'each' })) },
    {
      title: 'Cabling',
      rows: [
        ...[...bulkFt].map(([name, ft]) => ({
          key: `bulk|${name}`, ...(plain.has(name) ? { priceKey: `bulk|${plain.get(name)}` } : {}),
          item: name,
          detail: bulkDetail(name, runs.get(name), withSlack(ft), ft),
          qty: withSlack(ft), unit: 'ft', runs: runs.get(name),
          work: { copperRuns: runWork.get(`copperRuns|${name}`), fiberRuns: runWork.get(`fiberRuns|${name}`) },
        })),
        ...[...cords].sort().map(([k, n]) => {
          const [item, len] = k.split('|');
          return { key: `cord|${k}`, ...(plain.has(item) ? { priceKey: `cord|${plain.get(item)}|${len}` } : {}), item, detail: len, qty: n, unit: 'each', work: { cords: n } };
        }),
        ...[...unknown].map(([item, n]) => ({ key: `cable|${item}`, item, detail: 'length not set on the diagram', qty: n, unit: 'each' })),
      ],
    },
    { title: 'Transceivers', rows: [...transceivers].sort().map(([item, n]) => ({ key: `xcvr|${item}`, item, detail: 'one per active SFP port with a fiber / copper link', qty: n, unit: 'each' })) },
    {
      title: 'Terminations',
      rows: [
        ...(wallEnds ? [{ key: 'term|keystone', item: 'Cat6 keystone jack + faceplate', detail: 'wall end of each horizontal run from a patch panel', qty: wallEnds, unit: 'each' }] : []),
        ...(lcEnds ? [{ key: 'term|lc', item: 'LC duplex connector / pigtail (splice)', detail: 'each backbone fiber end on a fiber panel', qty: lcEnds, unit: 'each' }] : []),
      ],
    },
    {
      title: 'Racks & accessories',
      rows: [
        ...[...racks].map(([item, n]) => ({ key: `rack|${item}`, item, detail: '', qty: n, unit: 'each', work: { racks: n } })),
        ...[...accessories].map(([item, n]) => ({ key: `rack|${item}`, item, detail: '', qty: n, unit: 'each' })),
      ],
    },
    {
      title: 'Circuits & services',
      rows: [
        ...circuits.map((d) => ({
          key: `circuit|${d.id}`, item: circuitName(d.data.circuit!, d.data.name),
          detail: ['monthly', d.data.circuit!.contractEnd && `contract to ${d.data.circuit!.contractEnd}`, `on ${d.data.name}`].filter(Boolean).join(' · '),
          qty: 1, unit: 'each', ...(d.data.circuit!.monthlyCost !== undefined ? { price: d.data.circuit!.monthlyCost } : {}),
        })),
        ...[...services, ...air].map(([item, n]) => ({ key: `svc|${item}`, item, detail: 'monthly', qty: n, unit: 'each' })),
      ],
    },
  ].filter((s) => s.rows.length);

  /* Port capacity of switches, firewalls and panels: ports in use as the Port Map counts them (cabled, noted as
     connected or up; disabled ports aren't free), so the BOM, Port Maps, Sites and Racks Overview agree. */
  const capacity: CapacityRow[] = devices
    .filter((d) => {
      const s = st(d);
      if (!s) return false;
      return (s.style !== 'icon' && (s.category === 'Switching' || s.category === 'Firewalls')) || ['firewall', 'router', 'sdwan'].includes(s.id);
    })
    .map((d) => {
      const s = st(d)!;
      const pm = portMap(p, d.id, stencil);
      const rows = (pm?.rows ?? []).filter((r) => r.kind === 'rj45' || r.kind === 'sfp');
      const inUse = (r: PortMapRow) => (r.cabled || !!r.note || r.status === 'up') && r.status !== 'disabled';
      const u = new Set(rows.filter(inUse).map((r) => r.id));
      const ports = rows;
      const n = pm?.used ?? 0;
      const poe = Object.entries(d.data.ports ?? {}).filter(([id, pd]) => pd.poe && u.has(id));
      const poeW = Math.round(poe.reduce((w, [, pd]) => w + (POE_WATTS[pd.poe!] ?? 15.4), 0));
      const budget = POE_BUDGET[s.id] ?? 0;
      const warn = [
        n / Math.max(1, ports.length) >= 0.8 ? `${Math.round((n / ports.length) * 100)}% of ports used` : '',
        budget && poeW > budget ? `PoE over budget (${poeW} of ${budget} W)` : budget && poeW > budget * 0.8 ? 'PoE above 80% of budget' : '',
      ].filter(Boolean).join('; ');
      return { device: d.data.name, model: d.data.model ?? s.defaults?.model ?? s.name, ports: pm?.total ?? ports.length, used: n, free: pm?.free ?? ports.length - n, poePorts: poe.length, poeW, poeBudgetW: budget, warning: warn };
    })
    .sort((a, b) => a.device.localeCompare(b.device));
  return { sections, capacity, work };
}

/**
 * What the client already has on site, per bill-of-materials line (by its key): how many (feet for bulk cable), or
 * 'all' (the whole line, however many the diagram needs later). Kept with the client (Bill of Materials).
 * For bulk cable, `runs|<key>` says how many of the line's runs are already installed (Quote what's planned), so the
 * labor counts the new runs, not a share of the feet.
 */
export type OnSite = Record<string, number | 'all'>;

/** The section that lists what the client already has: shown on the quote, not priced. */
export const ON_SITE_SECTION = 'Already on site (not quoted)';

/** The key that holds how many of a bulk cable line's runs the client already has. */
export const onSiteRunsKey = (key: string) => `runs|${key}`;

/** How much of a line the client already has (0 … qty). */
export function onSiteQty(r: BomRow, on?: OnSite): number {
  const v = on?.[r.key];
  if (v === 'all') return r.qty;
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(r.qty, Math.max(0, Math.round(v))) : 0;
}

/**
 * Splits the bill into what is supplied (each line less what the client already has) and what is already on site,
 * and takes the work of what is already on site out of the labor counts: replacing the switch and the firewall
 * quotes those two and their mounting, not the rest of the network.
 */
export function scopeBom(sections: BomSection[], work: WorkCounts, on?: OnSite): { sections: BomSection[]; onSite: BomRow[]; work: WorkCounts } {
  const left: WorkCounts = { ...work };
  const onSite: BomRow[] = [];
  const supplied = sections.map((s) => ({
    title: s.title,
    rows: s.rows.flatMap((r) => {
      const have = onSiteQty(r, on);
      if (!have) return [r];
      if (r.runs !== undefined) {
        // Bulk cable: the line is feet, the labor is runs. Runs on site are as recorded (Quote what's planned), all of
        // them when the whole line is, else none: cable on hand still has to be pulled, so its labor stays.
        const rec = on?.[onSiteRunsKey(r.key)];
        const haveRuns = have >= r.qty ? r.runs : typeof rec === 'number' && Number.isFinite(rec) ? Math.min(r.runs, Math.max(0, Math.round(rec))) : 0;
        const known = have >= r.qty || typeof rec === 'number';
        onSite.push({ ...r, qty: have, runs: known ? haveRuns : undefined, detail: [s.title, bulkDetail(r.item, known ? haveRuns : undefined, have)].join(' · ') });
        for (const [k, n] of Object.entries(r.work ?? {}) as [keyof WorkCounts, number | undefined][]) {
          if (n) left[k] = Math.max(0, left[k] - Math.min(n, haveRuns));
        }
        const rest = r.qty - have;
        return rest > 0 ? [{ ...r, qty: rest, runs: known ? r.runs - haveRuns : undefined, detail: bulkDetail(r.item, known ? r.runs - haveRuns : undefined, rest) }] : [];
      }
      onSite.push({ ...r, qty: have, detail: [s.title, r.detail].filter(Boolean).join(' · ') });
      for (const [k, n] of Object.entries(r.work ?? {}) as [keyof WorkCounts, number | undefined][]) {
        if (n) left[k] = Math.max(0, left[k] - Math.round((n * have) / r.qty));
      }
      return have < r.qty ? [{ ...r, qty: r.qty - have }] : [];
    }),
  })).filter((s) => s.rows.length);
  return { sections: supplied, onSite, work: left };
}

/**
 * The client after the job: equipment being retired, and cables marked Remove or on retired equipment, are never
 * ordered or quoted (Review → Scenario; same rules as scenario.ts's cableChange).
 */
function withoutRemoved(p: Project): Project {
  const retired = new Set(p.pages.flatMap((pg) => pg.nodes).filter((n) => n.type === 'device' && n.data.status === 'retired').map((n) => n.id));
  const cut = (e: CableEdge) => e.data?.change === 'remove' || (e.data?.change !== 'new' && (retired.has(e.source) || retired.has(e.target)));
  if (!retired.size && !p.pages.some((pg) => pg.edges.some(cut))) return p;
  return {
    ...p,
    pages: p.pages.map((pg) => ({ ...pg, nodes: pg.nodes.filter((n) => !retired.has(n.id)), edges: pg.edges.filter((e) => !cut(e)) })),
    racks: (p.racks ?? []).map((r) => ({ ...r, items: r.items.filter((it) => !it.nodeId || !retired.has(it.nodeId)) })),
  };
}

/** The client's bill as it is quoted: what is supplied, then what is already on site. For reports and exports. */
export function quotedBom(p: Project, stencil: Stencils): { sections: BomSection[]; capacity: CapacityRow[]; work: WorkCounts } {
  const b = billOfMaterials(p, stencil);
  const sc = scopeBom(b.sections, b.work, p.quote?.onSite);
  return { sections: [...sc.sections, ...(sc.onSite.length ? [{ title: ON_SITE_SECTION, rows: sc.onSite }] : [])], capacity: b.capacity, work: sc.work };
}

/** The bill of materials as rows for a sheet / CSV: Section, Item, Detail, Qty, Unit. */
export function bomRows(sections: BomSection[]): (string | number)[][] {
  return sections.flatMap((s) => s.rows.map((r) => [s.title, r.item, r.detail, r.qty, r.unit]));
}
