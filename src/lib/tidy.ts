/**
 * Design → Tidy Diagram: one click from "devices dropped wherever" (e.g. everything added from the rack view, which
 * lands in a column down the left) to a presentable network page:
 *  1. `tidyPrepare`: UPS / PDU / other rack-only gear that has network cables is shown on the diagram (patch panels
 *     stay rack-only: their runs are drawn "via" them), an Internet cloud goes above a modem whose uplink is free,
 *     and dragged info boxes go back beside their devices.
 *  2. `tidyLayout` (once the page is redrawn and measured): devices top-down by cabling, rows wrapped to the sheet
 *     width and never straddling a page break, and a box round each rack's devices.
 */
import { layoutPage, type LayoutItem, V_GAP } from './autolayout';
import { isPassThrough } from './trace';
import { drawingCables, isRackOnly } from './rackOnly';
import { redundancyGroups } from './redundancy';
import type { AppNode, CableEdge, DeviceNode, Layer, Page, Rack, StencilDef, ZoneNode } from './types';

export interface TidyOptions {
  /** Show rack-only devices that have network cables (UPS / PDU management ports). */
  showRackGear: boolean;
  /** Add an Internet cloud above a modem / router whose uplink is free. */
  internet: boolean;
  /** Put a box (zone) round each rack's devices. */
  rackZones: boolean;
}

export const TIDY_DEFAULTS: TidyOptions = { showRackGear: true, internet: true, rackZones: true };

const uid = () => Math.random().toString(36).slice(2, 10);

/**
 * Pass 1: what is shown and what is added. Returns the page's new nodes and edges, and what changed. `icons`: the
 * page will draw devices as symbols (their names then go beside them, clear of cables running up and down).
 */
export function tidyPrepare(page: Page, stencil: (id: string) => StencilDef | undefined, o: TidyOptions, icons = false) {
  let nodes = page.nodes;
  let edges = page.edges;
  const shown: string[] = [];
  if (o.showRackGear) {
    const visible = new Set(nodes.filter((n) => n.type === 'device' && !isRackOnly(n)).map((n) => n.id));
    nodes = nodes.map((n) => {
      if (!isRackOnly(n) || n.type !== 'device' || isPassThrough(n, stencil(n.data.stencilId))) return n;
      const linked = edges.some((e) => (e.source === n.id && visible.has(e.target)) || (e.target === n.id && visible.has(e.source)));
      if (!linked) return n;
      shown.push(n.data.name);
      const data = { ...n.data };
      delete data.showOn;
      return { ...n, data } as AppNode;
    });
  }
  let internet: string | null = null;
  if (o.internet && !nodes.some((n) => n.type === 'device' && n.data.stencilId === 'internet')) {
    const used = new Set(edges.flatMap((e) => [`${e.source}|${e.sourceHandle}`, `${e.target}|${e.targetHandle}`]));
    for (const n of nodes) {
      if (n.type !== 'device' || isRackOnly(n)) continue;
      const st = stencil(n.data.stencilId);
      if (!st || st.category !== 'WAN') continue;
      const up = st.ports.find((p) => /^(uplink|wan\d*)$/i.test(p.id) && p.side === 'top' && !used.has(`${n.id}|${p.id}`));
      if (!up) continue;
      internet = `n-${uid()}`;
      nodes = [...nodes, { id: internet, type: 'device', position: { x: n.position.x, y: n.position.y - 160 }, data: { stencilId: 'internet', name: 'Internet' } } as AppNode];
      edges = [...edges, { id: `e-${uid()}`, type: 'cable', source: internet, sourceHandle: 'WAN', target: n.id, targetHandle: up.id, data: { cable: 'WAN' } } as CableEdge];
      break;
    }
  }
  // Info boxes and labels dragged somewhere go back to their places, so the layout leaves room for them. Names of
  // icons go to their left: cables leave icons from the top and bottom, and the info box is on the right. An icon
  // cabled on its left side (a Bluetooth headset, a watch) keeps its name below, clear of the cable and its port tag.
  const cabled = new Set(edges.flatMap((e) => [`${e.source}|${e.sourceHandle}`, `${e.target}|${e.targetHandle}`]));
  nodes = nodes.map((n) => {
    if (n.type !== 'device') return n;
    const st = stencil(n.data.stencilId);
    const leftBusy = st?.style === 'icon' && st.ports.some((p) => p.side === 'left' && cabled.has(`${n.id}|${p.id}`));
    const icon = (st?.style === 'icon' || (icons && !!st)) && !leftBusy;
    const data = { ...n.data, labelOffset: undefined, ...(icon ? { labelSide: 'left' as const } : leftBusy ? { labelSide: undefined } : {}) };
    if (data.infoBox?.offset) data.infoBox = { ...data.infoBox, offset: undefined };
    return { ...n, data } as AppNode;
  });
  return { nodes, edges, shown, internet };
}

export interface TidyItem extends LayoutItem {
  /** How far the drawing sticks out left of the box's x (a label wider than its device). */
  left?: number;
}

export type Box = { x: number; y: number; w: number; h: number };
const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inside = (p: { x: number; y: number }, b: Box) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
const holds = (a: Box, b: Box) => b.x >= a.x - 1 && b.y >= a.y - 1 && b.x + b.w <= a.x + a.w + 1 && b.y + b.h <= a.y + a.h + 1 && a.w * a.h > b.w * b.h;

/** A zone's box on the page (its set size, else as measured). */
export function zoneBox(n: AppNode): Box {
  const st = (n.style ?? {}) as { width?: unknown; height?: unknown };
  const w = n.width ?? (typeof st.width === 'number' ? st.width : Number(st.width) || n.measured?.width || 0);
  const h = n.height ?? (typeof st.height === 'number' ? st.height : Number(st.height) || n.measured?.height || 0);
  return { x: n.position.x, y: n.position.y, w, h };
}

/** The title Tidy gives the box round a rack's devices. */
export const rackZoneTitle = (r: Rack) => (r.location ? `${r.name} · ${r.location}` : r.name);

/** What Tidy keeps clear of and lays out besides the devices (all optional). */
export interface TidyExtras {
  /** Things that stay where they are (locked devices, devices on a locked layer): nothing is put on top of them. */
  obstacles?: Box[];
  /** Page notes, moved with the drawing: above it when they were above the devices, else below it. */
  notes?: TidyItem[];
}

/** Room for a zone's title above its contents, and its padding at the sides and bottom. */
const ZONE_HEAD = 52;
const ZONE_PAD = 24;
const ZONE_FOOT = 20;

type Container = { id: string | null; title?: string; rack?: boolean; items: string[]; kids: Container[] };

/**
 * Pass 2: positions for the items (each with its measured size, label and info box included), laid out top-down
 * by the page's cables on sheets of `sheet` size. Zones already on the page (rooms, buildings) keep their devices:
 * each is laid out on its own, inside its zone, and the zone is moved and resized round them. With `rackZones`, the
 * devices of each rack are laid out together and get a box (when they are all in the same room, or in none).
 * Returns the item positions, the rack boxes (`zones`, see placeZones) and the new boxes of the zones on the page
 * (`moved`, see moveZones).
 */
export function tidyLayout(page: Page, items: TidyItem[], racks: Rack[], sheet: { w: number; h: number }, stencil: (id: string) => StencilDef | undefined, o: TidyOptions, extras: TidyExtras = {}) {
  const margin = 48;
  const hGap = 56;
  const vGap = Math.round(V_GAP * 0.8);
  const drawn = drawingCables(page.nodes, page.edges, stencil);
  const edges = [...page.edges.filter((e) => !drawn.hidden.has(e.id)), ...drawn.via];
  const raw = layoutPage('top-down', items, edges, { x: 0, y: 0 });
  const notes = extras.notes ?? [];
  const all = [...items, ...notes];
  const byId = new Map(all.map((i) => [i.id, i]));
  const nodeById = new Map(page.nodes.map((n) => [n.id, n]));
  // Where each item is now (its drawn box, label included), for working out which zone holds it.
  const nowBox = (id: string): Box | undefined => {
    const n = nodeById.get(id), it = byId.get(id)!;
    return n ? { x: n.position.x - (it.left ?? 0), y: n.position.y, w: it.w, h: it.h } : undefined;
  };
  const centre = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

  // Rows of the layered layout (by cable distance from the top), as ranks; notes go above or below everything.
  const ys = [...new Set([...raw.values()].map((p) => p.y))].sort((a, b) => a - b);
  const rank = new Map<string, number>();
  for (const [id, p] of raw) rank.set(id, ys.indexOf(p.y));
  const top = Math.min(...items.map((i) => nowBox(i.id)?.y ?? Infinity));
  for (const nt of notes) { const b = nowBox(nt.id); rank.set(nt.id, b && b.y <= top ? -1 : ys.length + 1); }
  const xOf = (id: string) => raw.get(id)?.x ?? nowBox(id)?.x ?? 0;

  // Zones already on the page that hold items (not the rack boxes Tidy draws itself). A locked zone stays put, with
  // what is in it, and is kept clear of.
  const rackTitles = new Set(racks.map(rackZoneTitle));
  const zoneNodes = page.nodes.filter((n): n is ZoneNode => n.type === 'zone' && !n.hidden && !rackTitles.has(n.data.title));
  const obstacles = [...(extras.obstacles ?? [])];
  const fixed = new Set<string>();
  const homeOf = new Map<string, string>(); // item → innermost zone holding it
  for (const it of all) {
    const b = nowBox(it.id);
    if (!b) continue;
    // The middle of the device itself (its name and info box can reach out of the room).
    const n = nodeById.get(it.id)!;
    const own = n.measured?.width ?? n.width;
    const ownH = n.measured?.height ?? n.height;
    const c = own && ownH ? { x: n.position.x + own / 2, y: n.position.y + ownH / 2 } : centre(b);
    const hits = zoneNodes.filter((z) => inside(c, zoneBox(z))).sort((a, q) => zoneBox(a).w * zoneBox(a).h - zoneBox(q).w * zoneBox(q).h);
    if (hits.some((z) => z.data.locked)) { fixed.add(it.id); continue; }
    if (hits.length) homeOf.set(it.id, hits[0].id);
  }
  for (const z of zoneNodes) if (z.data.locked) obstacles.push(zoneBox(z));
  // Each zone's parent: the smallest zone round it. Zones with nothing to lay out in them (or under them) stay put.
  const parentOf = new Map<string, string | null>();
  for (const z of zoneNodes) {
    const zb = zoneBox(z);
    const outer = zoneNodes.filter((q) => q !== z && !q.data.locked && holds(zoneBox(q), zb)).sort((a, q) => zoneBox(a).w * zoneBox(a).h - zoneBox(q).w * zoneBox(q).h);
    parentOf.set(z.id, outer[0]?.id ?? null);
  }
  const free = all.filter((i) => !fixed.has(i.id)).map((i) => i.id);

  // Containers: the page, its zones, and (Box each rack) a box per rack inside the zone its devices share.
  const containers = new Map<string | null, Container>([[null, { id: null, items: [], kids: [] }]]);
  const container = (id: string | null): Container => {
    let c = containers.get(id);
    if (c) return c;
    const z = zoneNodes.find((q) => q.id === id)!;
    c = { id, title: z.data.title, items: [], kids: [] };
    containers.set(id, c);
    container(parentOf.get(id!) ?? null).kids.push(c);
    return c;
  };
  const rackOf = new Map<string, string>();
  const unboxed: string[] = [];
  if (o.rackZones) {
    for (const r of racks) {
      const inRack = new Set(r.items.map((it) => it.nodeId).filter((x): x is string => !!x));
      const mine = items.filter((i) => inRack.has(i.id) && !fixed.has(i.id)).map((i) => i.id);
      if (mine.length < 2 || mine.some((id) => rackOf.has(id))) continue;
      const homes = new Set(mine.map((id) => homeOf.get(id) ?? null));
      if (homes.size !== 1) { unboxed.push(rackZoneTitle(r)); continue; } // spread over several zones: no single box
      const home = [...homes][0];
      const id = `rack:${r.id}`;
      const c: Container = { id, title: rackZoneTitle(r), rack: true, items: [], kids: [] };
      containers.set(id, c);
      container(home).kids.push(c);
      for (const m of mine) rackOf.set(m, id);
    }
  }
  for (const id of free) {
    const at = rackOf.get(id) ?? homeOf.get(id) ?? null;
    (containers.get(at) ?? container(at)).items.push(id);
  }
  const firstRank = (c: Container): number => Math.min(...c.items.map((id) => rank.get(id) ?? 0), ...c.kids.map(firstRank));
  const meanX = (c: Container): number => { const ids = c.items.length ? c.items : c.kids.flatMap((k) => k.items); return ids.reduce((s, id) => s + xOf(id), 0) / Math.max(1, ids.length); };
  const hasItems = (c: Container): boolean => c.items.length > 0 || c.kids.some(hasItems);

  // Rows of a container's own items, each left to right; HA pairs, stacks and clusters side by side in one row (the
  // row of their highest member), so their outline holds just them.
  const groups = redundancyGroups(page.nodes, edges, stencil, page.redundancy);
  const rowsOf = (ids: string[]) => {
    const at = new Map<number, string[]>();
    for (const id of ids) at.set(rank.get(id) ?? 0, [...(at.get(rank.get(id) ?? 0) ?? []), id]);
    const rows = [...at.entries()].sort((a, b) => a[0] - b[0]).map(([r, list]) => ({ rank: r, ids: list.sort((a, b) => xOf(a) - xOf(b)) }));
    const mineSet = new Set(ids);
    for (const g of groups) {
      const members = g.members.filter((m) => mineSet.has(m));
      if (members.length < 2) continue;
      const home = rows.findIndex((r) => members.some((m) => r.ids.includes(m)));
      if (home < 0) continue;
      for (const r of rows) for (const m of members) { const i = r.ids.indexOf(m); if (i >= 0) r.ids.splice(i, 1); }
      const row = rows[home].ids;
      const at2 = row.findIndex((id) => xOf(id) > xOf(members[0]));
      row.splice(at2 < 0 ? row.length : at2, 0, ...members);
    }
    return rows.filter((r) => r.ids.length);
  };

  // As many sheets across as the widest single item needs (usually one), with room for nested zones' sides.
  const depthOf = (c: Container, d = 0): number => Math.max(d, ...c.kids.map((k) => depthOf(k, d + 1)));
  const deepest = depthOf(containers.get(null)!);
  const widest = Math.max(0, ...all.map((i) => i.w));
  const cols = Math.max(1, Math.ceil((widest + 2 * margin + 2 * ZONE_PAD * deepest) / sheet.w));

  const out = new Map<string, { x: number; y: number }>();
  const placed = new Map<string, Box>(); // item / container id → box
  const boxAt = (id: string, x: number, y: number): Box => { const it = byId.get(id)!; return { x: x - (it.left ?? 0), y, w: it.w, h: it.h }; };
  /** Top of the next sheet when [y, y + h] would straddle a page break (and fits on one sheet), else y. */
  const clearBreak = (y: number, h: number) => {
    const sheetEnd = (Math.floor(y / sheet.h) + 1) * sheet.h - margin;
    return y + h > sheetEnd && h <= sheet.h - 2 * margin ? sheetEnd + 2 * margin : y;
  };

  const lay = (c: Container, depth: number, y0: number): number => {
    let y = y0;
    const inset = ZONE_PAD * depth;
    const usable = cols * sheet.w - 2 * margin - 2 * inset;
    const one = sheet.w - 2 * margin - 2 * inset;
    type Entry = { rank: number; x: number; row?: string[]; zone?: Container };
    const entries: Entry[] = [
      ...rowsOf(c.items).map((r): Entry => ({ rank: r.rank, x: 0, row: r.ids })),
      ...c.kids.filter(hasItems).map((k): Entry => ({ rank: firstRank(k), x: meanX(k), zone: k })),
    ].sort((a, b) => a.rank - b.rank || (a.row ? 0 : 1) - (b.row ? 0 : 1) || a.x - b.x);
    for (const e of entries) {
      if (e.row) {
        const lines: string[][] = [];
        let line: string[] = [], w = 0;
        for (const id of e.row) {
          const iw = byId.get(id)!.w;
          if (line.length && w + hGap + iw > usable) { lines.push(line); line = []; w = 0; }
          w += (line.length ? hGap : 0) + iw;
          line.push(id);
        }
        if (line.length) lines.push(line);
        for (const ln of lines) {
          const h = Math.max(...ln.map((id) => byId.get(id)!.h));
          const total = ln.reduce((s, id) => s + byId.get(id)!.w, 0) + hGap * (ln.length - 1);
          // Centred on the first sheet when it fits on one (so a vertical page break doesn't cut through it), else
          // across the sheets it needs.
          const span = total <= one ? one : usable;
          const x0 = margin + inset + Math.max(0, (span - total) / 2);
          const xs: number[] = [];
          let x = x0;
          for (const id of ln) { const it = byId.get(id)!; xs.push(x + (it.left ?? 0)); x += it.w + hGap; }
          // A row never straddles a page break, and never lands on something that stays put.
          for (let guard = 0; guard < 100; guard++) {
            const before = y;
            y = clearBreak(y, h);
            const hit = obstacles.filter((ob) => ln.some((id, i) => overlaps(boxAt(id, xs[i], y), { x: ob.x - 16, y: ob.y - 16, w: ob.w + 32, h: ob.h + 32 })));
            if (hit.length) y = Math.max(...hit.map((ob) => ob.y + ob.h + 16));
            if (y === before) break;
          }
          ln.forEach((id, i) => { const p = { x: Math.round(xs[i]), y: Math.round(y) }; out.set(id, p); placed.set(id, boxAt(id, p.x, p.y)); });
          y += h + vGap;
        }
      } else if (e.zone) {
        // The zone's title goes above its contents; a zone doesn't start in the last bit of a sheet.
        y = clearBreak(y, ZONE_HEAD + 80);
        const after = lay(e.zone, depth + 1, y + ZONE_HEAD);
        const inner = [...e.zone.items.map((id) => placed.get(id)), ...e.zone.kids.map((k) => placed.get(k.id!))].filter((b): b is Box => !!b);
        if (!inner.length) { y = after; continue; }
        const x0 = Math.min(...inner.map((b) => b.x)) - ZONE_PAD, top0 = Math.min(...inner.map((b) => b.y)) - ZONE_HEAD;
        const x1 = Math.max(...inner.map((b) => b.x + b.w)) + ZONE_PAD, y1 = Math.max(...inner.map((b) => b.y + b.h)) + ZONE_FOOT;
        placed.set(e.zone.id!, { x: x0, y: top0, w: x1 - x0, h: y1 - top0 });
        y = Math.max(after - vGap, y1) + vGap;
      }
    }
    return y;
  };
  lay(containers.get(null)!, 0, margin);

  const zones: { title: string; box: Box }[] = [];
  const moved = new Map<string, Box>();
  for (const c of containers.values()) {
    const b = c.id ? placed.get(c.id) : undefined;
    if (!b) continue;
    if (c.rack) zones.push({ title: c.title!, box: b });
    else moved.set(c.id!, b);
  }
  return { positions: out, zones, moved, unboxed };
}

/** Puts the zones on the page: an existing zone with the same title is moved / resized, else a new one is added. */
export function placeZones(nodes: AppNode[], zones: { title: string; box: Box }[], color = '#475569'): AppNode[] {
  let out = nodes;
  for (const z of zones) {
    const size = { width: Math.round(z.box.w), height: Math.round(z.box.h) };
    const position = { x: Math.round(z.box.x), y: Math.round(z.box.y) };
    const hit = out.find((n): n is ZoneNode => n.type === 'zone' && n.data.title === z.title);
    if (hit) {
      out = out.map((n) => (n === hit ? { ...n, position, width: size.width, height: size.height, style: { ...(n.style ?? {}), ...size } } as AppNode : n));
    } else {
      out = [...out, { id: `z-${uid()}`, type: 'zone', position, zIndex: -1, style: size, data: { title: z.title, color, style: 'header' } } as AppNode];
    }
  }
  return out;
}

/** Moves and resizes the page's zones to the boxes Tidy worked out for them (round their devices). */
export function moveZones(nodes: AppNode[], moved: Map<string, Box>): AppNode[] {
  return nodes.map((n) => {
    const b = n.type === 'zone' ? moved.get(n.id) : undefined;
    if (!b) return n;
    const size = { width: Math.round(b.w), height: Math.round(b.h) };
    return { ...n, position: { x: Math.round(b.x), y: Math.round(b.y) }, width: size.width, height: size.height, style: { ...(n.style ?? {}), ...size } } as AppNode;
  });
}

/** Layers whose items can't be reached: hidden or locked (as the store's Select All / Delete / Arrange see it). */
export const blockedLayers = (layers: Layer[] = []) => new Set(layers.filter((l) => !l.visible || l.locked).map((l) => l.id));

/**
 * The devices Tidy and Auto-arrange lay out: drawn on the diagram (not rack-only), not locked in place, and not on a
 * hidden or locked layer.
 */
export const tidyDevices = (page: Page, layers: Layer[] = []): DeviceNode[] => {
  const blocked = blockedLayers(layers);
  return page.nodes.filter((n): n is DeviceNode => n.type === 'device' && !isRackOnly(n) && !n.data.locked && !(n.data.layer && blocked.has(n.data.layer)));
};

/** Devices that are drawn but stay where they are (locked, or on a locked layer): the layout keeps clear of them. */
export const fixedDevices = (page: Page, layers: Layer[] = []): DeviceNode[] => {
  const hidden = new Set(layers.filter((l) => !l.visible).map((l) => l.id));
  const locked = new Set(layers.filter((l) => l.locked).map((l) => l.id));
  return page.nodes.filter((n): n is DeviceNode => n.type === 'device' && !isRackOnly(n) && !n.hidden
    && !(n.data.layer && hidden.has(n.data.layer)) && (!!n.data.locked || !!(n.data.layer && locked.has(n.data.layer))));
};
