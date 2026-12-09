/**
 * The picture of a template in File → New (like the thumbnails in Visio's or Lucidchart's gallery): its first page
 * drawn simply (equipment as boxes, cables as lines, zones as tinted areas, walls as thick lines), worked out from
 * the template itself so it is always right, for the built-in templates and the user's own. Pure.
 */
import { CABLE_STYLES, type AppNode, type CableType, type Project, type StencilDef } from './types';

export type PreviewItem =
  | { kind: 'rect'; x: number; y: number; w: number; h: number; fill: string; stroke: string; dash?: boolean; rx?: number }
  | { kind: 'line'; x1: number; y1: number; x2: number; y2: number; color: string; width: number; dash?: boolean };

export interface TemplatePreview {
  viewBox: [number, number, number, number];
  items: PreviewItem[];
  pages: number;
  racks: number;
}

type Box = { x: number; y: number; w: number; h: number };
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

function boxOf(n: AppNode, stencil: (id: string) => StencilDef | undefined): Box | undefined {
  const style = (n.style ?? {}) as Record<string, unknown>;
  const st = n.type === 'device' ? stencil(n.data.stencilId) : undefined;
  const w = num(n.width) ?? num(style.width) ?? st?.width ?? (n.type === 'note' ? 160 : 80);
  const h = num(n.height) ?? num(style.height) ?? st?.height ?? (n.type === 'note' ? 80 : 60);
  return { x: n.position.x, y: n.position.y, w, h };
}

/** The preview of a template's first page; a drawing with racks only shows a rack. */
export function templatePreview(p: Pick<Project, 'pages' | 'racks'>, stencil: (id: string) => StencilDef | undefined): TemplatePreview {
  const page = p.pages[0];
  const items: PreviewItem[] = [];
  const boxes = new Map<string, Box>();
  const grow: Box[] = [];
  for (const n of page?.nodes ?? []) {
    if (n.type === 'backdrop') continue;
    if (n.type === 'measure') {
      const d = n.data as unknown as { dx?: number; dy?: number; variant?: string; thickness?: number };
      const x2 = n.position.x + (d.dx ?? 0), y2 = n.position.y + (d.dy ?? 0);
      if (d.variant !== 'wall') continue;
      items.push({ kind: 'line', x1: n.position.x, y1: n.position.y, x2, y2, color: '#374151', width: Math.max(4, d.thickness ?? 8) });
      grow.push({ x: Math.min(n.position.x, x2), y: Math.min(n.position.y, y2), w: Math.abs(d.dx ?? 0), h: Math.abs(d.dy ?? 0) });
      continue;
    }
    const b = boxOf(n, stencil);
    if (!b) continue;
    boxes.set(n.id, b);
    grow.push(b);
    if (n.type === 'zone') {
      const c = typeof n.data.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(n.data.color) ? n.data.color : '#94a3b8';
      items.unshift({ kind: 'rect', ...b, fill: `${c.slice(0, 7)}1f`, stroke: c.slice(0, 7), dash: true, rx: 6 });
    } else if (n.type === 'note') {
      items.push({ kind: 'rect', ...b, fill: '#fef9c3', stroke: '#eab308', rx: 2 });
    } else if (n.type === 'shape') {
      items.push({ kind: 'rect', ...b, fill: '#ffffff', stroke: '#64748b', rx: 2 });
    } else if (n.type === 'device') {
      const st = stencil(n.data.stencilId);
      const face = st && st.style !== 'icon' && !!st.rackUnits;
      items.push(face ? { kind: 'rect', ...b, fill: '#475569', stroke: '#1e293b', rx: 2 } : { kind: 'rect', ...b, fill: '#dbeafe', stroke: '#2563eb', rx: 4 });
    }
  }
  // Cables first in the picture (under the equipment), straight from centre to centre.
  const lines: PreviewItem[] = [];
  for (const e of page?.edges ?? []) {
    const a = boxes.get(e.source), b = boxes.get(e.target);
    if (!a || !b) continue;
    const s = CABLE_STYLES[(e.data?.cable ?? 'Cat6') as CableType] ?? CABLE_STYLES.Cat6;
    lines.push({ kind: 'line', x1: a.x + a.w / 2, y1: a.y + a.h / 2, x2: b.x + b.w / 2, y2: b.y + b.h / 2, color: s.color, width: 3, dash: !!s.dash });
  }
  const firstThing = items.findIndex((i) => i.kind === 'rect' && !i.dash);
  items.splice(firstThing < 0 ? items.length : firstThing, 0, ...lines);

  const racks = p.racks?.length ?? 0;
  if (!grow.length && racks) {
    // A rack-only drawing: a rack outline with its equipment.
    const r = p.racks![0];
    const u = 12;
    items.push({ kind: 'rect', x: 0, y: 0, w: 220, h: r.units * u + 20, fill: '#f8fafc', stroke: '#334155', rx: 3 });
    for (const it of r.items) if (!it.zeroU) items.push({ kind: 'rect', x: 20, y: 10 + (r.units - it.u - it.height + 1) * u, w: 180, h: it.height * u - 1, fill: '#475569', stroke: '#1e293b' });
    grow.push({ x: 0, y: 0, w: 220, h: r.units * u + 20 });
  }
  if (!grow.length) return { viewBox: [0, 0, 160, 100], items: [], pages: p.pages.length, racks };
  const x0 = Math.min(...grow.map((b) => b.x)), y0 = Math.min(...grow.map((b) => b.y));
  const x1 = Math.max(...grow.map((b) => b.x + b.w)), y1 = Math.max(...grow.map((b) => b.y + b.h));
  const pad = Math.max(x1 - x0, y1 - y0) * 0.05 + 4;
  return { viewBox: [x0 - pad, y0 - pad, x1 - x0 + pad * 2, y1 - y0 + pad * 2], items, pages: p.pages.length, racks };
}
